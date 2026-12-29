"""최종 기업 DB 일괄 최신화 (국세청 휴·폐업 + OpenDART 공시 + 홈페이지 생존확인 + KIPRIS 특허 건별저장 + NTIS R&D 건별저장 + AI 재분석) 백그라운드 파이프라인."""

from __future__ import annotations

from datetime import datetime, timezone
import threading
import uuid
from typing import Any

from app.core.database import SessionLocal
from app.models.entities import Company, SurveyInvitation
from app.services.discovery_service import analyze_with_llm_if_configured, fetch_homepage_snippet
from app.services.kipris_service import verify_company_patents_via_kipris
from app.services.master_import_service import merge_discovery_sources, parse_region
from app.services.ntis_service import verify_company_rnd_via_ntis
from app.services.nts_service import (
    apply_nts_status_to_company,
    check_business_status_batch,
    normalize_brn_digits,
)
from app.services.opendart_service import apply_opendart_to_company, fetch_opendart_company_info
from app.services.public_data_service import (
    extract_address_from_homepage,
    fetch_fsc_corp_info,
    fetch_nps_workplace_info,
    is_detailed_address,
    merge_financial_history,
    sync_company_latest_metrics_from_history,
    sync_financials_from_survey_answers,
)
from app.services.scoring_service import compute_global_fit_score
from sqlalchemy.orm import selectinload

_jobs_lock = threading.Lock()
_enrichment_jobs: dict[str, dict[str, Any]] = {}
_latest_job_id: str | None = None


def get_enrichment_job(job_id: str) -> dict[str, Any] | None:
    with _jobs_lock:
        job = _enrichment_jobs.get(job_id)
        return dict(job) if job else None


def get_latest_enrichment_job() -> dict[str, Any] | None:
    with _jobs_lock:
        if not _latest_job_id:
            return None
        job = _enrichment_jobs.get(_latest_job_id)
        return dict(job) if job else None


def _update_job(job_id: str, **kwargs: Any) -> None:
    with _jobs_lock:
        if job_id in _enrichment_jobs:
            _enrichment_jobs[job_id].update(kwargs)


def start_batch_enrichment(
    scope: str = "ALL",
    company_ids: list[int] | None = None,
    run_nts_status: bool = True,
    run_opendart: bool = False,
    run_financials: bool = False,
    run_address: bool = False,
    run_homepage: bool = False,
    run_kipris: bool = False,
    run_ntis: bool = False,
    run_ai: bool = False,
    actor_email: str = "",
) -> dict[str, Any]:
    global _latest_job_id
    job_id = uuid.uuid4().hex[:12]

    job_state: dict[str, Any] = {
        "job_id": job_id,
        "status": "RUNNING",
        "scope": scope,
        "options": {
            "run_nts_status": run_nts_status,
            "run_opendart": run_opendart,
            "run_financials": run_financials,
            "run_address": run_address,
            "run_homepage": run_homepage,
            "run_kipris": run_kipris,
            "run_ntis": run_ntis,
            "run_ai": run_ai,
        },
        "actor_email": actor_email,
        "started_at": datetime.now(timezone.utc).isoformat(),
        "finished_at": None,
        "total": 0,
        "processed": 0,
        "current_company": "대상 기업 조회 중...",
        "stats": {
            "nts_checked": 0,
            "nts_active": 0,
            "nts_suspended": 0,
            "nts_closed": 0,
            "nts_unregistered": 0,
            "nts_skipped_no_brn": 0,
            "opendart_matched": 0,
            "opendart_not_listed": 0,
            "financials_updated": 0,
            "employees_updated": 0,
            "address_updated": 0,
            "homepage_ok": 0,
            "homepage_fail": 0,
            "kipris_updated": 0,
            "kipris_patents_saved": 0,
            "ntis_updated": 0,
            "ntis_projects_saved": 0,
            "ai_updated": 0,
        },
        "flagged": [],
        "error": None,
    }

    with _jobs_lock:
        _enrichment_jobs[job_id] = job_state
        _latest_job_id = job_id

    def _worker() -> None:
        db = SessionLocal()
        try:
            query = (
                db.query(Company)
                .options(selectinload(Company.invitations).selectinload(SurveyInvitation.response))
                .order_by(Company.seq_no.asc().nullslast(), Company.id.asc())
            )
            if scope == "SELECTED" and company_ids:
                query = query.filter(Company.id.in_(company_ids))
            elif scope == "NEEDS_REVIEW":
                query = query.filter(Company.activity_status.in_(["NEEDS_REVIEW", "UNVERIFIED"]))
            companies = query.all()

            stats = dict(job_state["stats"])
            flagged: list[dict[str, Any]] = []
            _update_job(job_id, total=len(companies), current_company="배치 준비 중...")

            # 공공데이터포털 국민연금 V2 / 금융위 V2 활용신청 미승인 시 첫 1회만 확인 후 즉시 생략
            nps_api_available = True
            fsc_api_available = True

            # 0) OpenDART가 먼저 실행되어 누락된 사업자등록번호를 채울 수 있으므로, 국세청 조회 전/후 순서를 고려
            # (먼저 OpenDART 미실행 시 국세청 100건 청크 조회를 즉시 수행)
            nts_map: dict[str, dict[str, Any]] = {}
            nts_err: str | None = None
            if run_nts_status and not run_opendart and companies:
                _update_job(job_id, current_company="국세청 사업자 상태 일괄 조회 중...")
                brns = [c.business_reg_no for c in companies if c.business_reg_no]
                nts_map, nts_err = check_business_status_batch(brns)
                if nts_err:
                    _update_job(job_id, error=nts_err)

            today = datetime.now().strftime("%Y-%m-%d")

            for idx, comp in enumerate(companies, start=1):
                _update_job(job_id, current_company=comp.name, processed=idx - 1)
                dirty = False

                # (A) 금융감독원 OpenDART 공시 조회 (대표자·사업자번호·주소·홈페이지·전화·3개년 매출/영업이익/직원수)
                dres: dict[str, Any] | None = None
                need_opendart = run_opendart or run_financials or (run_address and not is_detailed_address(comp.address))
                if need_opendart:
                    dres = fetch_opendart_company_info(comp.name)
                    if dres.get("success") and dres.get("found"):
                        prev_fin_len = len(comp.financial_history or [])
                        prev_emp = comp.employee_count
                        prev_addr_ok = is_detailed_address(comp.address)
                        apply_res = apply_opendart_to_company(comp, dres, db=db)
                        if run_opendart:
                            stats["opendart_matched"] += 1
                        if dres.get("financial_history"):
                            stats["financials_updated"] += 1
                        elif len(comp.financial_history or []) > prev_fin_len:
                            stats["financials_updated"] += 1
                        if comp.employee_count is not None and comp.employee_count != prev_emp:
                            stats["employees_updated"] += 1
                        if run_address and not prev_addr_ok and is_detailed_address(comp.address):
                            stats["address_updated"] += 1
                        dirty = True
                        dup_info = apply_res.get("duplicate_company")
                        if dup_info:
                            flagged.append({
                                "company_id": comp.id,
                                "company_name": comp.name,
                                "brn": dup_info["brn"],
                                "issue": f"중복 기업 의심 (사업자번호 {dup_info['brn']} → '{dup_info['name']}'와 동일)",
                            })
                    elif dres.get("success") and run_opendart:
                        stats["opendart_not_listed"] += 1
                    elif dres.get("error") and run_opendart and not job_state.get("error"):
                        _update_job(job_id, error=dres["error"])

                # (A-2) 3개년 매출액·영업이익·인원 별도 최신화 (공공데이터 금융위/국민연금 V2 + 제출 설문 Q2-5/Q2-6 반영)
                if run_financials:
                    fin_changed = False
                    if fsc_api_available and not (dres and dres.get("financial_history")):
                        fsc = fetch_fsc_corp_info(comp.name, comp.business_reg_no)
                        if not fsc.get("available"):
                            fsc_api_available = False
                        elif fsc.get("found"):
                            if fsc.get("financial_history"):
                                comp.financial_history = merge_financial_history(
                                    comp.financial_history, fsc["financial_history"]
                                )
                                fin_changed = True
                            if fsc.get("employee_count") is not None:
                                comp.employee_count = int(fsc["employee_count"])
                                stats["employees_updated"] += 1
                                fin_changed = True
                            if fsc.get("founded_year") and not comp.founded_year:
                                comp.founded_year = int(fsc["founded_year"])
                                fin_changed = True
                            if fsc.get("address") and not is_detailed_address(comp.address):
                                comp.address = fsc["address"]
                                sido, sigungu, _ = parse_region(fsc["address"])
                                if sido and sido != "미확인":
                                    comp.region_sido = sido
                                    if sigungu:
                                        comp.region_sigungu = sigungu
                                fin_changed = True

                    if nps_api_available and comp.employee_count is None:
                        nps = fetch_nps_workplace_info(comp.name, comp.business_reg_no)
                        if not nps.get("available"):
                            nps_api_available = False
                        elif nps.get("found"):
                            if nps.get("employee_count") is not None:
                                comp.financial_history = merge_financial_history(
                                    comp.financial_history,
                                    [{
                                        "year": nps.get("year") or datetime.now().year,
                                        "employee_count": nps["employee_count"],
                                        "source": "국민연금",
                                    }],
                                )
                                stats["employees_updated"] += 1
                                fin_changed = True
                            if nps.get("address") and not is_detailed_address(comp.address):
                                comp.address = nps["address"]
                                sido, sigungu, _ = parse_region(nps["address"])
                                if sido and sido != "미확인":
                                    comp.region_sido = sido
                                    if sigungu:
                                        comp.region_sigungu = sigungu
                                fin_changed = True

                    # 제출된 설문 응답(Q2-5 매출구간, Q2-6 총인원/슬립테크인원) 반영
                    for inv in comp.invitations or []:
                        if inv.response and inv.response.answers_json:
                            if sync_financials_from_survey_answers(comp, inv.response.answers_json):
                                fin_changed = True

                    if fin_changed:
                        sync_company_latest_metrics_from_history(comp)
                        stats["financials_updated"] += 1
                        dirty = True

                # (A-3) 전체주소 별도 일괄 최신화 (OpenDART 미충족 시 국민연금/금융위 -> 홈페이지 하단 주소 추출)
                if run_address and not is_detailed_address(comp.address):
                    addr_found = ""
                    addr_sido = ""
                    addr_sigungu = ""
                    if nps_api_available:
                        nps = fetch_nps_workplace_info(comp.name, comp.business_reg_no)
                        if not nps.get("available"):
                            nps_api_available = False
                        elif nps.get("found") and nps.get("address"):
                            addr_found = nps["address"]
                            addr_sido, addr_sigungu, _ = parse_region(addr_found)
                    if not addr_found and fsc_api_available:
                        fsc = fetch_fsc_corp_info(comp.name, comp.business_reg_no)
                        if not fsc.get("available"):
                            fsc_api_available = False
                        elif fsc.get("found") and fsc.get("address"):
                            addr_found = fsc["address"]
                            addr_sido, addr_sigungu, _ = parse_region(addr_found)
                    if not addr_found and comp.website:
                        hp_addr = extract_address_from_homepage(comp.website)
                        if hp_addr.get("found") and hp_addr.get("address"):
                            addr_found = hp_addr["address"]
                            addr_sido = hp_addr.get("region_sido", "")
                            addr_sigungu = hp_addr.get("region_sigungu", "")
                    if addr_found:
                        comp.address = addr_found
                        if addr_sido and addr_sido != "미확인":
                            comp.region_sido = addr_sido
                        if addr_sigungu:
                            comp.region_sigungu = addr_sigungu
                        stats["address_updated"] += 1
                        dirty = True

                # (B) 국세청 상태 반영 (OpenDART 미실행 시 사전 조회 맵 사용)
                if run_nts_status and not run_opendart and not nts_err:
                    digits = normalize_brn_digits(comp.business_reg_no)
                    if not digits:
                        stats["nts_skipped_no_brn"] += 1
                    elif digits in nts_map:
                        item = nts_map[digits]
                        cat = apply_nts_status_to_company(comp, item)
                        stats["nts_checked"] += 1
                        dirty = True
                        if cat == "ACTIVE":
                            stats["nts_active"] += 1
                        elif cat == "SUSPENDED":
                            stats["nts_suspended"] += 1
                            flagged.append({
                                "company_id": comp.id,
                                "company_name": comp.name,
                                "brn": comp.business_reg_no,
                                "issue": f"국세청 휴업자 ({item.get('end_dt') or '-'})",
                            })
                        elif cat == "CLOSED":
                            stats["nts_closed"] += 1
                            flagged.append({
                                "company_id": comp.id,
                                "company_name": comp.name,
                                "brn": comp.business_reg_no,
                                "issue": f"국세청 폐업자 ({item.get('end_dt') or '-'})",
                            })
                        else:
                            stats["nts_unregistered"] += 1
                            flagged.append({
                                "company_id": comp.id,
                                "company_name": comp.name,
                                "brn": comp.business_reg_no,
                                "issue": "국세청 미등록 사업자번호",
                            })

                # (C) 홈페이지 실시간 접속(HTTP) 확인 및 텍스트 수집
                hp_snippet = ""
                if run_homepage and comp.website:
                    _, snippet = fetch_homepage_snippet(comp.website)
                    if snippet and not snippet.startswith("홈페이지 접속 확인 실패"):
                        stats["homepage_ok"] += 1
                        hp_snippet = snippet
                        chk = dict(comp.evidence_checklist or {})
                        chk["homepage_product"] = True
                        comp.evidence_checklist = chk
                        note_line = f"[홈페이지 접속확인 {today}] 정상 접속 ({comp.website})"
                        prev_lines = [
                            ln for ln in (comp.activity_evidence_note or "").splitlines()
                            if not ln.strip().startswith("[홈페이지 접속확인")
                        ]
                        comp.activity_evidence_note = "\n".join([note_line, *prev_lines]).strip()
                        dirty = True
                    else:
                        stats["homepage_fail"] += 1
                        flagged.append({
                            "company_id": comp.id,
                            "company_name": comp.name,
                            "brn": comp.business_reg_no or "-",
                            "issue": f"홈페이지 접속 불가 ({comp.website})",
                        })

                # (D) KIPRIS Plus 실시간 특허 건별 저장 + 링크 추가
                if run_kipris:
                    kres = verify_company_patents_via_kipris(comp.name)
                    if kres.get("success"):
                        recs = kres.get("records") or []
                        if kres["total_patents"] > 0:
                            comp.patent_count = max(comp.patent_count or 0, kres["total_patents"])
                        if recs:
                            comp.patent_records = recs
                            comp.patent_highlights = " / ".join(
                                f"{r['title']}({r['application_date'][:4]})" for r in recs[:3]
                            )
                            stats["kipris_patents_saved"] += len(recs)
                            comp.discovery_sources = merge_discovery_sources(
                                comp.discovery_sources or [],
                                [
                                    {
                                        "channel": "KIPRIS 특허",
                                        "label": f"KIPRIS 특허 {kres['total_patents']}건 (슬립테크 {kres['sleeptech_patents']}건)",
                                        "url": recs[0].get("link", "https://plus.kipris.or.kr/"),
                                        "note": f"최근3년 슬립테크 {kres['recent_3y_sleeptech_patents']}건",
                                    }
                                ],
                            )
                        if kres["recent_3y_sleeptech_patents"] > 0:
                            chk = dict(comp.evidence_checklist or {})
                            chk["patent_recent_3y"] = True
                            comp.evidence_checklist = chk
                        stats["kipris_updated"] += 1
                        dirty = True

                # (E) NTIS OpenAPI 국가R&D 건별 저장 + 링크 추가
                if run_ntis:
                    nres = verify_company_rnd_via_ntis(comp.name)
                    if nres.get("success"):
                        recs = nres.get("records") or []
                        if recs:
                            comp.rnd_records = recs
                            comp.rnd_track_record = " / ".join(
                                f"[{r['year'] or '-'}] {r['title']}" for r in recs[:3]
                            )
                            stats["ntis_projects_saved"] += len(recs)
                            comp.discovery_sources = merge_discovery_sources(
                                comp.discovery_sources or [],
                                [
                                    {
                                        "channel": "NTIS R&D",
                                        "label": f"NTIS 국가R&D {nres['total_projects']}건 (슬립테크 {nres['sleeptech_projects']}건)",
                                        "url": recs[0].get("link", "https://www.ntis.go.kr/"),
                                        "note": f"최근3년 슬립테크 {nres['recent_3y_sleeptech_projects']}건",
                                    }
                                ],
                            )
                        if nres["recent_3y_sleeptech_projects"] > 0:
                            chk = dict(comp.evidence_checklist or {})
                            chk["rnd_recent_3y"] = True
                            comp.evidence_checklist = chk
                        stats["ntis_updated"] += 1
                        dirty = True

                # (F) AI 종합 재평가 (홈페이지 실시간 텍스트 + 특허 + R&D 반영, VERIFIED 확정 상태 보호)
                if run_ai:
                    raw_text = " ".join(
                        filter(
                            None,
                            [
                                comp.business_features,
                                comp.core_tech,
                                comp.main_products,
                                comp.patent_highlights,
                                comp.certifications,
                                hp_snippet,
                            ],
                        )
                    )
                    analysis = analyze_with_llm_if_configured(
                        company_name=comp.name,
                        raw_text=raw_text,
                        source_type="HOMEPAGE",
                        patent_count=comp.patent_count or 0,
                        rnd_text=comp.rnd_track_record or "",
                    )
                    comp.ai_summary = analysis["ai_summary"]
                    comp.sleeptech_relevance_score = int(analysis["relevance_score"])
                    if comp.verify_status != "VERIFIED":
                        comp.activity_status = analysis["predicted_activity"]
                    stats["ai_updated"] += 1
                    dirty = True

                if dirty:
                    comp.global_fit_score = compute_global_fit_score(comp)
                    try:
                        db.commit()
                    except Exception as row_exc:
                        db.rollback()
                        flagged.append({
                            "company_id": comp.id,
                            "company_name": comp.name,
                            "brn": comp.business_reg_no or "-",
                            "issue": f"저장 건너뜀 ({str(row_exc).splitlines()[0][:80]})",
                        })

                _update_job(
                    job_id,
                    processed=idx,
                    stats=dict(stats),
                    flagged=list(flagged[:100]),
                )

            # OpenDART와 국세청을 동시에 선택한 경우, OpenDART로 보강된 사업자번호까지 포함해 마지막에 일괄 국세청 조회
            if run_nts_status and run_opendart and companies:
                _update_job(job_id, current_company="OpenDART 보강분 포함 국세청 휴·폐업 일괄 조회 중...")
                brns = [c.business_reg_no for c in companies if c.business_reg_no]
                nts_map, nts_err = check_business_status_batch(brns)
                if nts_err:
                    _update_job(job_id, error=nts_err)
                else:
                    for comp in companies:
                        digits = normalize_brn_digits(comp.business_reg_no)
                        if not digits:
                            stats["nts_skipped_no_brn"] += 1
                        elif digits in nts_map:
                            item = nts_map[digits]
                            cat = apply_nts_status_to_company(comp, item)
                            stats["nts_checked"] += 1
                            if cat == "ACTIVE":
                                stats["nts_active"] += 1
                            elif cat == "SUSPENDED":
                                stats["nts_suspended"] += 1
                                flagged.append({
                                    "company_id": comp.id,
                                    "company_name": comp.name,
                                    "brn": comp.business_reg_no,
                                    "issue": f"국세청 휴업자 ({item.get('end_dt') or '-'})",
                                })
                            elif cat == "CLOSED":
                                stats["nts_closed"] += 1
                                flagged.append({
                                    "company_id": comp.id,
                                    "company_name": comp.name,
                                    "brn": comp.business_reg_no,
                                    "issue": f"국세청 폐업자 ({item.get('end_dt') or '-'})",
                                })
                            else:
                                stats["nts_unregistered"] += 1
                                flagged.append({
                                    "company_id": comp.id,
                                    "company_name": comp.name,
                                    "brn": comp.business_reg_no,
                                    "issue": "국세청 미등록 사업자번호",
                                })
                    db.commit()

            _update_job(
                job_id,
                status="COMPLETED",
                current_company="완료",
                finished_at=datetime.now(timezone.utc).isoformat(),
                stats=dict(stats),
                flagged=list(flagged[:100]),
            )
        except Exception as exc:
            _update_job(
                job_id,
                status="FAILED",
                error=str(exc),
                finished_at=datetime.now(timezone.utc).isoformat(),
            )
        finally:
            db.close()

    threading.Thread(target=_worker, daemon=True).start()
    return get_enrichment_job(job_id) or job_state
