import re
from datetime import datetime, timezone
from typing import Any

from sqlalchemy.orm import Session

from app.data.evidence_rows import EVIDENCE_BY_COMPANY
from app.data.master_rows_part1 import MASTER_ROWS_PART1
from app.data.master_rows_part2 import MASTER_ROWS_PART2
from app.models.entities import Company
from app.services.discovery_service import analyze_text_locally
from app.services.scoring_service import compute_global_fit_score

CATEGORY_NAME_TO_CODE = {
    "스마트 침구·수면환경 개선": "SLEEP_ENVIRONMENT",
    "AI·뇌과학·수면 소프트웨어": "AI_SLEEP_ANALYSIS",
    "수면장애 진단·치료 의료기기": "MEDICAL_DEVICE",
    "수면 건기식·바이오·치유소재": "BIO_PHARMA_FOOD",
    "수면 측정·모니터링 센서/기기": "SLEEP_MONITORING",
    "기타 연관 산업": "OTHER_RELATED",
}

SIZE_FROM_COL_C = {
    "대기업": "LARGE",
    "중견/중소기업": "SME",
    "중견기업": "MID",
    "중소기업": "SME",
    "스타트업": "STARTUP",
}

SIDO_NORMALIZE = [
    ("서울", "서울"),
    ("경기", "경기"),
    ("인천", "인천"),
    ("부산", "부산"),
    ("대구", "대구"),
    ("대전", "대전"),
    ("광주", "광주"),
    ("울산", "울산"),
    ("세종", "세종"),
    ("강원", "강원"),
    ("충청남", "충남"),
    ("충남", "충남"),
    ("충청북", "충북"),
    ("충북", "충북"),
    ("전라남", "전남"),
    ("전남", "전남"),
    ("전라북", "전북"),
    ("전북", "전북"),
    ("경상남", "경남"),
    ("경남", "경남"),
    ("경상북", "경북"),
    ("경북", "경북"),
    ("제주", "제주"),
]


def clean_company_display_name(name: str) -> str:
    """기업명 표시용에서 '(주)', '㈜', '주식회사'를 제거하고 공백을 정리."""
    s = re.sub(r"\s+", " ", str(name or "")).strip()
    s = re.sub(r"\(\s*주\s*\)|㈜|주식회사", "", s)
    s = re.sub(r"\s{2,}", " ", s).strip()
    return s


def korean_company_sort_key(name: str) -> tuple[int, str]:
    """한글(가나다순) 우선 -> 영문(A-Z) -> 숫자/기호 순 정렬 키."""
    s = clean_company_display_name(name)
    if not s:
        return (3, "")
    first = s[0]
    if ("\uac00" <= first <= "\ud7a3") or ("\u3131" <= first <= "\u3163"):
        group = 0
    elif first.isascii() and first.isalpha():
        group = 1
    else:
        group = 2
    return (group, s.lower())


def normalize_company_name(name: str) -> str:
    s = re.sub(r"\([^)]*\)", "", name or "")
    s = re.sub(r"주식회사|유한회사|㈜|\(주\)|\(유\)", "", s)
    s = re.sub(r"[^0-9a-zA-Z가-힣]", "", s).lower()
    return s


def clean_brn(raw: str | None) -> str | None:
    val = (raw or "").strip()
    if not val or "미확인" in val or "비공개" in val or "~" in val:
        return None
    if re.fullmatch(r"\d{3}-\d{2}-\d{5}", val) or re.fullmatch(r"\d{6}-\d{4}", val):
        return val
    return None


def parse_region(raw: str) -> tuple[str, str, str]:
    text = (raw or "").strip()
    if not text or text in ("기타", "확인 필요", "-"):
        return ("미확인", "", text)

    sido = ""
    for prefix, norm in SIDO_NORMALIZE:
        if prefix in text:
            sido = norm
            break

    sigungu = ""
    m_paren = re.search(r"\(([^)]+)\)", text)
    if m_paren:
        sigungu = m_paren.group(1).strip()
    else:
        tokens = text.split()
        if len(tokens) >= 2:
            sigungu = tokens[1].strip()

    return (sido or text[:10], sigungu[:60], text)


def split_sources_outside_parens(source_raw: str) -> list[str]:
    parts: list[str] = []
    buf: list[str] = []
    depth = 0
    for ch in source_raw or "":
        if ch == "(":
            depth += 1
        elif ch == ")" and depth > 0:
            depth -= 1
        if ch == "/" and depth == 0:
            token = "".join(buf).strip()
            if token:
                parts.append(token)
            buf = []
        else:
            buf.append(ch)
    last = "".join(buf).strip()
    if last:
        parts.append(last)
    return parts


def classify_source_channel(label: str) -> str:
    low = label.lower()
    if any(k in label for k in ("협회", "회원사", "KoDHIA", "KMDIA")):
        return "협회"
    if any(k in low for k in ("박람회", "ces", "전시")):
        return "박람회"
    if "kipris" in low or "특허" in label:
        return "KIPRIS 특허"
    if "ntis" in low:
        return "NTIS R&D"
    if any(k in label for k in ("홈페이지", "앱스토어", "자사몰")):
        return "홈페이지"
    if any(k in label for k in ("보도", "식약처", "문헌", "백과", "뉴스", "사업자")):
        return "보도/문헌"
    return "기타"


def build_discovery_sources(source_raw: str, company_name: str, website: str) -> tuple[list[dict[str, Any]], list[str]]:
    records: list[dict[str, Any]] = []
    urls: list[str] = []
    if website and website.startswith("http"):
        urls.append(website)

    ev = EVIDENCE_BY_COMPANY.get(company_name)
    ev_url1 = ev[0] if ev else ""
    ev_url2 = ev[1] if ev else ""
    ev_note = ev[2] if ev else ""
    for u in (ev_url1, ev_url2):
        if u and u not in urls:
            urls.append(u)

    tokens = split_sources_outside_parens(source_raw)
    if not tokens:
        tokens = ["통합 마스터 DB"]

    for idx, tok in enumerate(tokens):
        ch = classify_source_channel(tok)
        rec_url = ""
        if ch == "홈페이지" and website:
            rec_url = website
        elif idx == 0 and ev_url1:
            rec_url = ev_url1
        elif idx == 1 and ev_url2:
            rec_url = ev_url2

        records.append(
            {
                "channel": ch,
                "label": tok,
                "url": rec_url,
                "note": ev_note if idx == 0 and ev_note else "",
            }
        )

    if ev_url2 and len(tokens) == 1:
        records.append(
            {
                "channel": "보도/문헌",
                "label": "추가 근거 자료",
                "url": ev_url2,
                "note": ev_note,
            }
        )

    return records, urls


def merge_discovery_sources(existing: list[dict[str, Any]], incoming: list[dict[str, Any]]) -> list[dict[str, Any]]:
    merged = list(existing or [])
    seen = {(r.get("channel", ""), r.get("label", "")) for r in merged}
    for r in incoming:
        key = (r.get("channel", ""), r.get("label", ""))
        if key not in seen:
            merged.append(r)
            seen.add(key)
    return merged


def _infer_category_from_text(features: str, core_tech: str) -> str:
    txt = f"{features} {core_tech}".lower()
    if any(k in txt for k in ("구강내장치", "양압기", "전자약", "미주신경", "의료기기", "수면무호흡증", "치료")):
        return "MEDICAL_DEVICE"
    if any(k in txt for k in ("매트리스", "베개", "조명", "침구", "모션필로우", "수면 환경")):
        return "SLEEP_ENVIRONMENT"
    if any(k in txt for k in ("센서", "모니터링", "레이더", "웨어러블", "이어셋")):
        return "SLEEP_MONITORING"
    if any(k in txt for k in ("ai", "알고리즘", "소프트웨어", "앱")):
        return "AI_SLEEP_ANALYSIS"
    return "SLEEP_ENVIRONMENT"


def _infer_stage_and_certs(features: str, core_tech: str, products: str) -> tuple[str, str, bool]:
    txt = f"{features} {core_tech} {products}"
    certs = []
    if "식약처" in txt:
        certs.append("식약처 허가/인증")
    if "FDA" in txt.upper():
        certs.append("미국 FDA")
    if "개별인정" in txt:
        certs.append("식약처 개별인정형")
    if "CES" in txt.upper():
        certs.append("CES 혁신상/전시")
    if "특허" in txt:
        certs.append("특허 보유")

    has_global = any(k in txt for k in ("수출", "미국", "유럽", "글로벌", "CES", "베트남", "일본", "FDA", "국제특허"))
    if has_global:
        stage = "GLOBAL"
    elif any(k in txt for k in ("출시", "판매", "공급", "운영", "렌탈", "유통", "제조")):
        stage = "COMMERCIAL"
    elif any(k in txt for k in ("임상", "실증", "PoC", "시험")):
        stage = "CLINICAL"
    elif any(k in txt for k in ("허가", "인증", "개별인정")):
        stage = "CERT"
    else:
        stage = "RND"
    return stage, ", ".join(certs), has_global


def import_master_rows(
    db: Session,
    rows: list[tuple],
    actor_name: str = "시스템 통합 적재",
) -> dict[str, Any]:
    """
    통합시트 행 목록을 DB에 등록합니다.
    - 동일 사업자등록번호 또는 정규화 기업명 중복 시 내용을 통합(병합)
    - 발굴처별 기록(discovery_sources)을 중복 없이 누적 기록
    """
    existing_all = db.query(Company).all()
    by_brn: dict[str, Company] = {c.business_reg_no: c for c in existing_all if c.business_reg_no}
    by_norm_name: dict[str, Company] = {normalize_company_name(c.name): c for c in existing_all}

    created_count = 0
    merged_count = 0
    merged_details: list[dict[str, str]] = []

    for row in rows:
        (
            seq_no,
            raw_name,
            category_raw,
            source_raw,
            website_raw,
            features_raw,
            region_raw,
            brn_raw,
            ceo_raw,
            phone_raw,
            email_raw,
            core_tech_raw,
            products_raw,
        ) = row

        raw_clean = re.sub(r"\s+", " ", str(raw_name or "")).strip()
        name = clean_company_display_name(raw_clean)
        if not name:
            continue

        website = str(website_raw or "").strip()
        if website in ("-", "미확인"):
            website = ""
        features = str(features_raw or "").strip()
        core_tech = str(core_tech_raw or "").strip() or features
        products = str(products_raw or "").strip()
        ceo = str(ceo_raw or "").strip()
        phone = str(phone_raw or "").strip()
        if phone in ("-", "미확인", "—"):
            phone = ""
        email = str(email_raw or "").strip()
        if email in ("-", "미확인", "—"):
            email = ""

        brn = clean_brn(str(brn_raw or ""))
        sido, sigungu, full_addr = parse_region(str(region_raw or ""))

        cat_str = str(category_raw or "").strip()
        company_size = SIZE_FROM_COL_C.get(cat_str, "SME")
        if cat_str in CATEGORY_NAME_TO_CODE:
            primary_cat = CATEGORY_NAME_TO_CODE[cat_str]
        else:
            primary_cat = _infer_category_from_text(features, core_tech)

        # 대기업 자동 추정
        if any(k in name for k in ("삼성", "LG전자", "한화", "KB라이프", "셀트리온", "SK바이오팜", "아모레퍼시픽", "호텔롯데", "종근당", "한샘", "코웨이", "경동나비엔")):
            company_size = "LARGE"

        disc_records, urls = build_discovery_sources(str(source_raw or ""), raw_clean, website)
        channels = {r["channel"] for r in disc_records}
        stage, certs, has_global = _infer_stage_and_certs(features, core_tech, products)

        # AI 도메인 요약·적합도 분석
        analysis = analyze_text_locally(
            company_name=name,
            raw_text=f"{features} {core_tech} {products}",
            source_type="PATENT" if "KIPRIS 특허" in channels else ("RND" if "NTIS R&D" in channels else "ASSOCIATION"),
            patent_count=1 if "KIPRIS 특허" in channels else 0,
            rnd_text=features if "NTIS R&D" in channels else "",
        )

        checklist = {
            "homepage_product": bool(website or products),
            "patent_recent_3y": bool("KIPRIS 특허" in channels or "특허" in features),
            "rnd_recent_3y": bool("NTIS R&D" in channels),
            "association_or_exhibition": bool("협회" in channels or "박람회" in channels),
            "active_business_status": True,
        }

        if primary_cat == "OTHER_RELATED" or "추가 확인 필요" in features:
            activity_status = "NEEDS_REVIEW"
            rel_score = max(45, min(69, int(analysis["relevance_score"])))
        else:
            activity_status = "ACTIVE_SLEEPTECH"
            rel_score = max(72, int(analysis["relevance_score"]))

        # 중복 기업 탐지 (사업자번호 우선, 그다음 정규화 기업명)
        norm_key = normalize_company_name(name)
        existing: Company | None = None
        if brn and brn in by_brn:
            existing = by_brn[brn]
        elif norm_key in by_norm_name:
            cand = by_norm_name[norm_key]
            # 사업자번호가 둘 다 있고 서로 명확히 다르면 별개 법인으로 유지
            if not (brn and cand.business_reg_no and brn != cand.business_reg_no):
                existing = cand

        if existing:
            # 중복 기업 통합(병합)
            existing.discovery_sources = merge_discovery_sources(existing.discovery_sources or [], disc_records)
            existing.data_source = " / ".join(r["label"] for r in existing.discovery_sources)
            merged_urls = list(existing.source_urls or [])
            for u in urls:
                if u not in merged_urls:
                    merged_urls.append(u)
            existing.source_urls = merged_urls

            if not existing.business_reg_no and brn:
                existing.business_reg_no = brn
                by_brn[brn] = existing
            if not existing.ceo_name and ceo:
                existing.ceo_name = ceo
            if not existing.company_phone and phone:
                existing.company_phone = phone
                existing.contact_phone = phone
            if not existing.company_email and email:
                existing.company_email = email
                existing.contact_email = email
            if not existing.website and website:
                existing.website = website
            if (not existing.region_sido or existing.region_sido == "미확인") and sido != "미확인":
                existing.region_sido = sido
                existing.region_sigungu = sigungu
                existing.address = full_addr
            if features and features not in (existing.business_features or ""):
                existing.business_features = f"{existing.business_features}\n[통합추가] {features}".strip()
            if core_tech and core_tech not in (existing.core_tech or ""):
                existing.core_tech = f"{existing.core_tech}\n{core_tech}".strip()
            if products and products not in (existing.main_products or ""):
                existing.main_products = f"{existing.main_products}\n{products}".strip()

            merged_chk = dict(existing.evidence_checklist or {})
            for k, v in checklist.items():
                merged_chk[k] = bool(merged_chk.get(k) or v)
            existing.evidence_checklist = merged_chk
            existing.global_fit_score = compute_global_fit_score(existing)

            merged_count += 1
            merged_details.append({"incoming": name, "merged_into": existing.name})
            continue

        # 신규 기업 생성
        comp = Company(
            seq_no=int(seq_no) if seq_no else None,
            name=name,
            business_reg_no=brn,
            ceo_name=ceo,
            region_sido=sido,
            region_sigungu=sigungu,
            address=full_addr,
            company_size=company_size,
            website=website,
            company_phone=phone,
            company_email=email,
            contact_name=ceo.split(",")[0].strip() if ceo else "",
            contact_phone=phone,
            contact_email=email,
            primary_category=primary_cat,
            business_features=features,
            core_tech=core_tech,
            main_products=products,
            business_stage=stage,
            patent_count=1 if "KIPRIS 특허" in channels else 0,
            rnd_track_record=features if "NTIS R&D" in channels else "",
            certifications=certs,
            has_global_exp=has_global,
            international_interest="HIGH" if (has_global or "CES" in str(source_raw or "")) else "MEDIUM",
            data_source=" / ".join(r["label"] for r in disc_records),
            discovery_sources=disc_records,
            source_urls=urls,
            ai_summary=analysis["ai_summary"],
            sleeptech_relevance_score=rel_score,
            activity_status=activity_status,
            evidence_checklist=checklist,
            activity_evidence_note=EVIDENCE_BY_COMPANY.get(name, ("", "", ""))[2]
            or f"통합 마스터 DB 확보 출처: {source_raw}",
            verify_status="VERIFIED" if activity_status == "ACTIVE_SLEEPTECH" else "DRAFT",
            verified_by=actor_name if activity_status == "ACTIVE_SLEEPTECH" else "",
            verified_at=datetime.now(timezone.utc) if activity_status == "ACTIVE_SLEEPTECH" else None,
        )
        comp.global_fit_score = compute_global_fit_score(comp)
        db.add(comp)
        db.flush()

        by_norm_name[norm_key] = comp
        if brn:
            by_brn[brn] = comp
        created_count += 1

    db.commit()
    return {
        "created": created_count,
        "merged_duplicates": merged_count,
        "merged_details": merged_details,
        "total_in_db": db.query(Company).count(),
    }


def load_bundled_master_companies(db: Session) -> dict[str, Any]:
    all_rows = list(MASTER_ROWS_PART1) + list(MASTER_ROWS_PART2)
    return import_master_rows(db, all_rows, actor_name="마스터DB 통합적재")


def cleanup_existing_company_names(db: Session) -> int:
    """기존 운영 DB에 저장된 기업명/발굴후보에서 '(주)', '㈜', '주식회사' 및 HTML 태그를 일괄 제거 (멱등 마이그레이션)."""
    import html as _html
    from app.models.entities import DiscoveryCandidate, SurveyResponse

    def _strip_tags(val: str) -> str:
        s = _html.unescape(str(val or ""))
        s = re.sub(r"<[^>]+>", "", s)
        return re.sub(r"\s+", " ", s).strip()

    changed = 0
    for comp in db.query(Company).all():
        cleaned = clean_company_display_name(_strip_tags(comp.name))
        if cleaned and cleaned != comp.name:
            comp.name = cleaned
            changed += 1

    # 기존 발굴 후보에 섞인 NTIS HTML 태그(<span class="search_word">) 및 '(주)' 일괄 정리
    for cand in db.query(DiscoveryCandidate).all():
        c_dirty = False
        new_name = clean_company_display_name(_strip_tags(cand.company_name))
        if new_name and new_name != cand.company_name:
            cand.company_name = new_name
            c_dirty = True
        for attr in ("raw_snippet", "ai_summary", "rnd_projects_found", "extracted_products"):
            old_v = getattr(cand, attr, "") or ""
            if "<" in old_v or "&lt;" in old_v:
                setattr(cand, attr, _strip_tags(old_v))
                c_dirty = True
        if c_dirty:
            changed += 1

    # 설문 응답 answers_json 내 q1_1_company_name 및 Q16 숫자/언더바 표기 함께 정리
    q16_migrate = {
        "1 적극참여희망": "적극참여희망",
        "2 조건부검토": "조건부검토",
        "3 참여의향낮음": "참여의향낮음",
        "1_적극참여희망": "적극참여희망",
        "2_조건부검토": "조건부검토",
        "3_참여의향낮음": "참여의향낮음",
    }
    for resp in db.query(SurveyResponse).all():
        ans = dict(resp.answers_json or {})
        dirty = False
        raw_q1 = ans.get("q1_1_company_name")
        if raw_q1:
            cleaned_q1 = clean_company_display_name(str(raw_q1))
            if cleaned_q1 and cleaned_q1 != raw_q1:
                ans["q1_1_company_name"] = cleaned_q1
                dirty = True
        raw_q16 = ans.get("q16_program_interest")
        if raw_q16 in q16_migrate:
            ans["q16_program_interest"] = q16_migrate[raw_q16]
            dirty = True
        if dirty:
            resp.answers_json = ans
            changed += 1

    if changed:
        db.commit()
    return changed
