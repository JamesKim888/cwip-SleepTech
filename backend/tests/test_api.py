import os
import tempfile

# 테스트 전용 임시 SQLite DB 사용
_tmp_db = os.path.join(tempfile.gettempdir(), "test_sleeptech_api.db")
if os.path.exists(_tmp_db):
    os.remove(_tmp_db)
os.environ["DATABASE_URL"] = f"sqlite:///{_tmp_db}"
os.environ["PUBLIC_BASE_URL"] = "http://portal.esgmi.com"

from fastapi.testclient import TestClient  # noqa: E402
from app.main import app  # noqa: E402


def _auth_header(client: TestClient, email: str = "admin@esgmi.com", password: str = "admin1234!") -> dict:
    resp = client.post("/api/auth/login", json={"email": email, "password": password})
    assert resp.status_code == 200, resp.text
    token = resp.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def test_full_sleeptech_workflow():
    with TestClient(app) as client:
        # 1. Health check & domain config
        h = client.get("/api/health")
        assert h.status_code == 200
        assert h.json()["public_base_url"] == "http://portal.esgmi.com"

        # 2. Unauthorized blocked
        assert client.get("/api/companies").status_code == 401

        # 3. Admin login & RBAC check
        admin_hdr = _auth_header(client)
        viewer_hdr = _auth_header(client, "viewer@cwip.or.kr", "viewer1234!")

        companies = client.get("/api/companies", headers=admin_hdr)
        assert companies.status_code == 200
        assert len(companies.json()) == 263
        deleted_7 = {"슬립사이클 (Sleep Cycle)", "메테오", "레스팩토리", "텐마인즈 (10minds)", "브이티코퍼레이션", "동아제약", "바이탈아이씨"}
        assert all(c["name"] not in deleted_7 for c in companies.json())
        first_c = companies.json()[0]
        assert first_c["name"] == "세라젬"
        assert all("(주)" not in c["name"] and "주식회사" not in c["name"] and "㈜" not in c["name"] for c in companies.json())
        assert len(first_c["discovery_sources"]) >= 2
        assert first_c["survey_summary"]["status"] == "PENDING"

        # 공용 설문 기업명 한글(가나다순) 정렬 확인
        pub_names = [x["name"] for x in client.get("/api/public/survey-companies").json()]
        assert len(pub_names) == 263
        assert all("(주)" not in n and "주식회사" not in n for n in pub_names)
        assert pub_names[0][0] >= "가" and pub_names[0][0] <= "힣"
        hangul_names = [n for n in pub_names if "가" <= n[0] <= "힣"]
        assert hangul_names == sorted(hangul_names, key=lambda s: s.lower())

        # Add discovery source record & ensure survey linkage
        add_src = client.post(
            f"/api/companies/{first_c['id']}/discovery-sources",
            json={"channel": "박람회", "label": "CES 2026 부스", "url": "https://ces.tech", "note": "전시 확인"},
            headers=admin_hdr,
        )
        assert add_src.status_code == 200
        assert any(s["label"] == "CES 2026 부스" for s in add_src.json()["discovery_sources"])

        # Filter by discovery channel
        kipris_only = client.get("/api/companies?source_channel=KIPRIS+특허", headers=admin_hdr)
        assert kipris_only.status_code == 200
        assert len(kipris_only.json()) >= 40

        # Viewer cannot create company
        forbidden = client.post("/api/companies", json={"name": "테스트불가"}, headers=viewer_hdr)
        assert forbidden.status_code == 403

        # 4. AI 멀티소스 기업 발굴 (5대 소스 + 붙여넣기 파싱) & 활동 검증 -> DB 편입
        disc = client.post(
            "/api/discovery/run",
            json={
                "source_type": "MULTI",
                "query_keyword": "슬립테크",
                "urls": [],
                "raw_entries": "",
                "use_live_fetch": False,
            },
            headers=admin_hdr,
        )
        assert disc.status_code == 200, disc.text
        job = disc.json()
        assert job["found_count"] >= 8
        assert job["active_count"] >= 5

        # 활동 확인 후보 1건 승인 -> 기업 DB 편입
        active_cand = next(c for c in job["candidates"] if c["predicted_activity"] == "ACTIVE_SLEEPTECH")
        approved = client.post(
            f"/api/discovery/candidates/{active_cand['id']}/review",
            json={"action": "APPROVE"},
            headers=admin_hdr,
        )
        assert approved.status_code == 200
        promoted_id = approved.json()["promoted_company_id"]
        assert promoted_id is not None

        # 비활성/비슬립테크 후보 1건 제외
        inactive_cand = next(c for c in job["candidates"] if c["predicted_activity"] in ("INACTIVE", "NON_SLEEPTECH"))
        rejected = client.post(
            f"/api/discovery/candidates/{inactive_cand['id']}/review",
            json={"action": "REJECT", "rejection_reason": "사업 중단 확인"},
            headers=admin_hdr,
        )
        assert rejected.status_code == 200
        assert rejected.json()["review_status"] == "REJECTED"

        # 5. 슬립테크 기업활동 여부 검증 (5대 근거 체크리스트)
        verify = client.post(
            f"/api/companies/{promoted_id}/verify-activity",
            json={
                "activity_status": "ACTIVE_SLEEPTECH",
                "evidence_checklist": {
                    "homepage_product": True,
                    "patent_recent_3y": True,
                    "rnd_recent_3y": True,
                    "association_or_exhibition": True,
                    "active_business_status": True,
                },
                "activity_evidence_note": "홈페이지 및 특허/R&D 실적 교차 확인 완료",
            },
            headers=admin_hdr,
        )
        assert verify.status_code == 200
        assert verify.json()["activity_status"] == "ACTIVE_SLEEPTECH"

        # 6. 설문 링크 발급 및 외부 공개 응답 (portal.esgmi.com:7000/s/:token)
        surveys = client.get("/api/surveys", headers=admin_hdr).json()
        survey_id = surveys[0]["id"]
        invs = client.post(
            f"/api/surveys/{survey_id}/invitations/batch",
            json={"company_ids": [promoted_id]},
            headers=admin_hdr,
        )
        assert invs.status_code == 200
        my_inv = next(i for i in invs.json() if i["company_id"] == promoted_id)
        assert my_inv["survey_url"].startswith("http://portal.esgmi.com/s/")

        pub_get = client.get(f"/api/public/survey/{my_inv['token']}")
        assert pub_get.status_code == 200
        pub_post = client.post(
            f"/api/public/survey/{my_inv['token']}",
            json={
                "respondent_name": "홍담당",
                "respondent_position": "이사",
                "answers_json": {
                    "q1_1_company_name": "테스트기업",
                    "q1_1_business_reg_no": "123-45-67891",
                    "q1_2_founded_year": "2021",
                    "q1_3_region": "경상남도",
                    "q2_company_size": "스타트업/벤처",
                    "q3_1_name": "홍담당",
                    "q3_2_position": "이사",
                    "q3_3_department": "연구(R&D)",
                    "q3_4_company_phone": "055-123-4567",
                    "q3_5_mobile": "010-1234-5678",
                    "q3_6_email": "hong@test.kr",
                    "q4_primary_category": "수면 측정·모니터링 센서/기기",
                    "q7_stage": "국내 상용화(출시·판매) 단계",
                    "q10_urgent_pains": ["국내외 인증·인허가 기간 및 비용 부담", "병원 연계 임상·실증 기회 부족"],
                    "q13_global_exp": "준비 중",
                    "q14_2_planned_regions": ["북미 (미국, 캐나다)", "일본"],
                    "q15_global_demands": ["현지 실증 (PoC)", "해외 인증·인허가 취득"],
                    "q16_program_interest": "적극참여희망",
                    "q19_other_opinions": "FDA 및 현지 실증 지원 희망",
                    "privacy_consent": "동의함",
                },
                "sleeptech_activity_confirmed": True,
            },
        )
        assert pub_post.status_code == 200
        assert pub_post.json()["answers_json"]["q16_program_interest"] == "적극참여희망"
        assert pub_post.json()["answers_json"]["q1_1_business_reg_no"] == "123-45-67891"

        # 공용 설문 제출(/api/public/survey-open) -> 기존 기업 '(주)바디프랜드' 자동 매칭 확인
        open_post = client.post(
            "/api/public/survey-open",
            json={
                "answers_json": {
                    "q1_1_company_name": "(주)바디프랜드",
                    "q1_2_founded_year": "2007",
                    "q1_3_region": "서울특별시",
                    "q2_company_size": "중견기업",
                    "q3_1_name": "김담당",
                    "q3_2_position": "팀장",
                    "q3_3_department": "기획·전략",
                    "q3_4_company_phone": "02-3448-8980",
                    "q3_5_mobile": "010-9999-8888",
                    "q3_6_email": "kim@bodyfriend.co.kr",
                    "q4_primary_category": "스마트 침구·수면환경 개선",
                    "q7_stage": "해외 진출 및 글로벌 사업화 단계",
                    "q10_urgent_pains": ["해외 시장 정보·바이어·파트너 부족"],
                    "q13_global_exp": "진출 경험 있음",
                    "q14_2_planned_regions": ["북미 (미국, 캐나다)"],
                    "q15_global_demands": ["해외 파트너 발굴"],
                    "q16_program_interest": "적극참여희망",
                    "q19_other_opinions": "해외 전시회 지원 희망",
                    "privacy_consent": "동의함",
                }
            },
        )
        assert open_post.status_code == 200, open_post.text

        # 7. 생태계 분석 대시보드 & 설문 항목별(Q1~Q19) 분석 API & 성과물(Excel / DOCX) 다운로드
        overview = client.get("/api/analytics/overview", headers=admin_hdr)
        assert overview.status_code == 200
        assert overview.json()["kpis"]["active_sleeptech"] >= 11

        survey_items = client.get("/api/analytics/survey-items", headers=admin_hdr)
        assert survey_items.status_code == 200, survey_items.text
        si = survey_items.json()
        assert si["meta"]["total_submitted"] >= 2
        assert si["meta"]["filtered_count"] == si["meta"]["total_submitted"]
        assert len(si["part3"]["q9_severity"]) == 6
        assert len(si["part4"]["q14_regions_compare"]) == 9
        assert "size_x_interest" in si["cross_tabs"]
        assert "full_summary" in si["report_draft_snippets"]
        assert len(si["open_ended"]) == si["meta"]["filtered_count"]

        survey_items_filtered = client.get(
            "/api/analytics/survey-items?interest_q16=적극참여희망",
            headers=admin_hdr,
        )
        assert survey_items_filtered.status_code == 200
        assert survey_items_filtered.json()["meta"]["filtered_count"] >= 2

        xlsx = client.get("/api/exports/excel", headers=admin_hdr)
        assert xlsx.status_code == 200
        assert len(xlsx.content) > 5000

        docx = client.get("/api/exports/report-docx", headers=admin_hdr)
        assert docx.status_code == 200
        assert len(docx.content) > 5000

        # 8. 엑셀 업로드 양식 다운로드 & 감사로그 확인
        tpl = client.get("/api/companies/excel/template", headers=admin_hdr)
        assert tpl.status_code == 200

        logs = client.get("/api/admin/audit-logs", headers=admin_hdr)
        assert logs.status_code == 200
        actions = {log["action"] for log in logs.json()}
        assert {"LOGIN", "DISCOVERY_RUN", "EXPORT_EXCEL", "EXPORT_REPORT", "ACCESS_DENIED"}.issubset(actions)

        # 9. 행복부자시스템 방식 보안 강화 검증
        # 9-1) 보안 응답 헤더 확인
        assert h.headers.get("x-content-type-options") == "nosniff"
        assert h.headers.get("x-frame-options") == "DENY"

        # 9-2) HttpOnly 세션 쿠키 인증 확인 (Authorization 헤더 없이 쿠키만으로 인증)
        cookie_client = TestClient(app)
        login_res = cookie_client.post("/api/auth/login", json={"email": "admin@esgmi.com", "password": "admin1234!"})
        assert login_res.status_code == 200
        assert "sleeptech_session=" in login_res.headers.get("set-cookie", "")
        assert "httponly" in login_res.headers.get("set-cookie", "").lower()
        assert cookie_client.get("/api/auth/me").status_code == 200

        # 9-3) 개인정보 AES-256-GCM 암호화 & VIEWER 마스킹 검증
        inv_admin = client.get(f"/api/surveys/{survey_id}/invitations", headers=admin_hdr).json()
        inv_viewer = client.get(f"/api/surveys/{survey_id}/invitations", headers=viewer_hdr).json()
        target_admin = next(i for i in inv_admin if i["company_id"] == promoted_id)
        target_viewer = next(i for i in inv_viewer if i["company_id"] == promoted_id)
        assert target_admin["response"]["answers_json"]["q3_5_mobile"] == "010-1234-5678"
        assert "****" in target_viewer["response"]["answers_json"]["q3_5_mobile"]
        assert "*" in target_viewer["response"]["answers_json"]["q3_6_email"]

        # 9-4) 공개 설문 다층 봇 방어 (Honeypot + 2.5초 초고속 차단)
        bot_hp = client.post(
            "/api/public/survey-open",
            json={"answers_json": {"q1_1_company_name": "봇기업"}, "hp_website": "http://spam.bot"},
        )
        assert bot_hp.status_code == 400
        bot_fast = client.post(
            "/api/public/survey-open",
            json={"answers_json": {"q1_1_company_name": "초고속봇"}, "form_elapsed_ms": 500},
        )
        assert bot_fast.status_code == 400

        # 9-5) 로그인 브루트포스 5회 실패 -> 429 잠금 & 관리자 해제 검증
        bf_email = "bruteforce-test@esgmi.com"
        for i in range(4):
            r = client.post("/api/auth/login", json={"email": bf_email, "password": "wrong"})
            assert r.status_code == 401, f"attempt {i+1}: {r.status_code}"
        r5 = client.post("/api/auth/login", json={"email": bf_email, "password": "wrong"})
        assert r5.status_code == 429
        sec_status = client.get("/api/admin/security-status", headers=admin_hdr).json()
        lockouts = sec_status["brute_force"]["active_lockouts"]
        assert any(lk["email"] == bf_email for lk in lockouts)
        lk_key = next(lk["key"] for lk in lockouts if lk["email"] == bf_email)
        unlock_res = client.post("/api/admin/security/unlock", json={"key": lk_key}, headers=admin_hdr)
        assert unlock_res.status_code == 200
        assert unlock_res.json()["unlocked"] is True

        # 9-6) 비밀번호 변경 시 기존 토큰 즉시 무효화 검증
        new_u = client.post(
            "/api/admin/users",
            json={
                "email": "pwtest@esgmi.com",
                "name": "보안테스터",
                "password": "InitPassword1!",
                "role": "RESEARCHER",
                "organization": "ESG경영연구원",
            },
            headers=admin_hdr,
        )
        assert new_u.status_code == 200
        old_hdr = _auth_header(client, "pwtest@esgmi.com", "InitPassword1!")
        chg = client.post(
            "/api/auth/change-password",
            json={"current_password": "InitPassword1!", "new_password": "NewPassword2!"},
            headers=old_hdr,
        )
        assert chg.status_code == 200
        assert client.get("/api/auth/me", headers=old_hdr).status_code == 401
        new_hdr = _auth_header(client, "pwtest@esgmi.com", "NewPassword2!")
        assert client.get("/api/auth/me", headers=new_hdr).status_code == 200

        # 10. 관리자 설문결과 전체 초기화 검증
        reset_res = client.post(
            "/api/admin/surveys/reset-all",
            json={"confirm_text": "초기화"},
            headers=admin_hdr,
        )
        assert reset_res.status_code == 200, reset_res.text
        assert reset_res.json()["deleted_responses"] >= 2
        after_reset = client.get("/api/analytics/survey-items", headers=admin_hdr).json()
        assert after_reset["meta"]["total_submitted"] == 0
        ov_after_reset = client.get("/api/analytics/overview", headers=admin_hdr).json()
        assert ov_after_reset["kpis"]["global_candidates"] == 0
        assert ov_after_reset["funnel"][3]["count"] == 0
        assert ov_after_reset["top_global_companies"] == []
        assert all(s["count"] == 0 for s in ov_after_reset["by_stage"])
        assert all(r["total"] == 0 for r in ov_after_reset["cross_matrix"]["rows"])

        # 11. NTIS HTML 태그 제거 및 비기업(학회) 필터 검증
        from app.services.ntis_service import _clean_org_name, _is_likely_company, _strip_html

        assert _clean_org_name('(주)<span class="search_word">수면</span>과 건강') == "수면과 건강"
        assert _strip_html('코골이 및 <span class="search_word">수면</span>무호흡 치료기기') == "코골이 및 수면무호흡 치료기기"
        assert _is_likely_company('대한<span class="search_word">수면</span>의학회') is False
        assert _is_likely_company('대한<span class="search_word">수면</span>학회') is False
        assert _is_likely_company('(주)<span class="search_word">수면</span>과 건강') is True

        # 12. 데이터 품질 점검 & 국세청 사업자 상태조회 로직 검증
        qsum = client.get("/api/companies/quality-summary", headers=admin_hdr)
        assert qsum.status_code == 200
        assert qsum.json()["total"] >= 263

        missing_email = client.get("/api/companies?missing_field=email", headers=admin_hdr)
        assert missing_email.status_code == 200

        from app.services.nts_service import apply_nts_status_to_company, normalize_brn_digits
        from app.models.entities import Company as CompanyModel

        assert normalize_brn_digits("116-81-11757") == "1168111757"
        assert normalize_brn_digits("미확인") == ""
        dummy_c = CompanyModel(name="테스트폐업사", business_reg_no="123-45-67890", evidence_checklist={})
        cat_closed = apply_nts_status_to_company(
            dummy_c,
            {"b_no": "1234567890", "b_stt": "폐업자", "b_stt_cd": "03", "tax_type": "", "end_dt": "20250630", "status_category": "CLOSED"},
        )
        assert cat_closed == "CLOSED"
        assert dummy_c.activity_status == "INACTIVE"
        assert "2025-06-30" in dummy_c.exclusion_reason

        # 13. OpenDART 공시 반영 + patent_records / rnd_records 필드 직렬화 검증
        assert "opendart_configured" in qsum.json()
        assert "patent_records" in first_c and isinstance(first_c["patent_records"], list)
        assert "rnd_records" in first_c and isinstance(first_c["rnd_records"], list)

        from app.services.opendart_service import apply_opendart_to_company

        dart_dummy = CompanyModel(name="세라젬", discovery_sources=[])
        apply_opendart_to_company(
            dart_dummy,
            {
                "found": True,
                "corp_code": "00123456",
                "corp_name": "주식회사 세라젬",
                "corp_cls": "외감·기타법인",
                "ceo_nm": "이경수",
                "bizr_no": "139-81-37459",
                "adres": "충청남도 천안시 서북구 성거읍",
                "hm_url": "https://www.ceragem.co.kr",
                "phn_no": "1577-5570",
                "est_dt": "19980820",
                "revenue_krw_million": 584000,
                "revenue_year": "2025",
                "dart_url": "https://dart.fss.or.kr/dsab007/main.do",
            },
        )
        assert dart_dummy.ceo_name == "이경수"
        assert dart_dummy.business_reg_no == "139-81-37459"
        assert dart_dummy.region_sido == "충남"
        assert dart_dummy.founded_year == 1998
        assert dart_dummy.revenue_krw_million == 584000
        assert dart_dummy.corp_cls == "외감·기타법인"
        assert any(s.get("channel") == "공시(DART)" for s in dart_dummy.discovery_sources)

        # 14. 세무정보 + 3개년 매출액·영업이익·인원 표 + 전체주소 품질 집계 검증
        from app.services.public_data_service import is_detailed_address, merge_financial_history

        assert is_detailed_address("충청남도") is False
        assert is_detailed_address("충청남도 천안시 서북구 성거읍 정자1길 10") is True

        merged_fin = merge_financial_history(
            [{"year": 2023, "revenue_krw_million": 120000, "source": "OpenDART"}],
            [
                {"year": 2023, "employee_count": 300, "source": "국민연금"},
                {"year": 2024, "revenue_krw_million": 150000, "operating_profit_krw_million": 18000, "employee_count": 340, "source": "OpenDART"},
            ],
        )
        assert len(merged_fin) == 2
        assert merged_fin[0]["revenue_krw_million"] == 120000 and merged_fin[0]["employee_count"] == 300
        assert merged_fin[1]["operating_profit_krw_million"] == 18000

        patch_fin = client.patch(
            f"/api/companies/{first_c['id']}",
            json={
                "tax_status": "계속사업자",
                "tax_type": "부가가치세 일반과세자",
                "corp_cls": "외감·기타법인",
                "address": "충청남도 천안시 서북구 성거읍 정자1길 10",
                "financial_history": merged_fin,
            },
            headers=admin_hdr,
        )
        assert patch_fin.status_code == 200, patch_fin.text
        pf_data = patch_fin.json()
        assert pf_data["tax_status"] == "계속사업자"
        assert pf_data["tax_type"] == "부가가치세 일반과세자"
        assert pf_data["revenue_krw_million"] == 150000
        assert pf_data["employee_count"] == 340
        assert len(pf_data["financial_history"]) == 2

        qsum2 = client.get("/api/companies/quality-summary", headers=admin_hdr).json()
        assert "missing_address" in qsum2 and "missing_financials" in qsum2


def test_survey_email_automation(monkeypatch):
    from app.core.config import Settings, get_settings
    from app.services import email_service
    from app.routers import surveys as surveys_router

    # 이메일 파싱 및 템플릿 렌더링 단위 검증
    assert email_service.parse_recipient_emails("marketing@jangsoo.com, prime@jangsoo.com") == [
        "marketing@jangsoo.com",
        "prime@jangsoo.com",
    ]
    assert email_service.parse_recipient_emails("미확인; invalid@@x, TEST@esgmi.com, test@esgmi.com") == [
        "TEST@esgmi.com"
    ]

    subj, plain, html_out = email_service.render_survey_email(
        subject_template="안내 ({company_name})",
        body_template="안녕하세요 {company_name} {contact_name}님: {survey_url}",
        company_name="세라젬",
        survey_url="http://portal.esgmi.com/s/tok-123",
        survey_title="슬립테크 설문",
        contact_name="김담당",
        from_email="admin@esgmi.com",
        is_test=True,
    )
    assert subj == "[테스트] 안내 (세라젬)"
    assert "http://portal.esgmi.com/s/tok-123" in plain
    assert "http://portal.esgmi.com/s/tok-123" in html_out
    assert "테스트 발송본" in html_out

    # SMTP 설정 목킹 (@esgmi.com 회사 메일)
    fake_settings = Settings(
        database_url=os.environ["DATABASE_URL"],
        public_base_url="http://portal.esgmi.com",
        smtp_host="smtp.daum.net",
        smtp_port=465,
        smtp_user="admin@esgmi.com",
        smtp_password="fake-app-password",
        smtp_use_ssl=True,
        smtp_from_name="ESG경영연구원 슬립테크 조사팀",
        smtp_from_email="admin@esgmi.com",
        smtp_send_delay_seconds=0.0,
    )
    monkeypatch.setattr(email_service, "get_settings", lambda: fake_settings)
    monkeypatch.setattr(surveys_router, "get_settings", lambda: fake_settings)

    sent_records: list[dict] = []
    should_fail = {"flag": False}

    def _fake_send_smtp_email(*, to_emails, subject, plain_body, html_body, override_settings=None):
        if should_fail["flag"]:
            raise RuntimeError("모의 SMTP 일시 오류")
        sent_records.append(
            {
                "to": list(to_emails),
                "subject": subject,
                "plain": plain_body,
                "html": html_body,
            }
        )

    monkeypatch.setattr(email_service, "send_smtp_email", _fake_send_smtp_email)
    monkeypatch.setattr(surveys_router, "send_smtp_email", _fake_send_smtp_email)
    monkeypatch.setattr(
        surveys_router,
        "verify_smtp_connection",
        lambda override_settings=None: {"ok": True, "host": "smtp.daum.net", "port": 465, "message": "OK"},
    )

    with TestClient(app) as client:
        admin_hdr = _auth_header(client)
        viewer_hdr = _auth_header(client, "viewer@cwip.or.kr", "viewer1234!")
        survey_id = client.get("/api/surveys", headers=admin_hdr).json()[0]["id"]

        # 1. 이메일 발송 현황 조회
        st = client.get(f"/api/surveys/{survey_id}/email-status", headers=admin_hdr)
        assert st.status_code == 200, st.text
        st_data = st.json()
        assert st_data["smtp"]["configured"] is True
        assert st_data["smtp"]["host"] == "smtp.daum.net"
        assert st_data["summary"]["with_email"] >= 200

        # 2. SMTP 연결 확인 & VIEWER 권한 차단
        assert client.post(f"/api/surveys/{survey_id}/emails/verify-smtp", headers=admin_hdr).status_code == 200
        assert client.post(f"/api/surveys/{survey_id}/emails/verify-smtp", headers=viewer_hdr).status_code == 403

        # 3. 테스트 1건 발송
        test_res = client.post(
            f"/api/surveys/{survey_id}/emails/test",
            json={"to_email": "admin@esgmi.com"},
            headers=admin_hdr,
        )
        assert test_res.status_code == 200, test_res.text
        assert len(sent_records) == 1
        assert sent_records[0]["to"] == ["admin@esgmi.com"]
        assert sent_records[0]["subject"].startswith("[테스트]")

        # 4. 선택 기업 발송 (장수산업 복수 이메일 포함 2개사)
        invs = client.get(f"/api/surveys/{survey_id}/invitations", headers=admin_hdr).json()
        with_mail = [i for i in invs if i["has_valid_email"]]
        multi_inv = next((i for i in with_mail if "," in i["company_email"]), with_mail[0])
        second_inv = next(i for i in with_mail if i["id"] != multi_inv["id"])

        sel_res = client.post(
            f"/api/surveys/{survey_id}/emails/send",
            json={
                "mode": "SELECTED",
                "invitation_ids": [multi_inv["id"], second_inv["id"]],
                "run_async": False,
            },
            headers=admin_hdr,
        )
        assert sel_res.status_code == 200, sel_res.text
        assert sel_res.json()["job"]["sent"] == 2
        assert sel_res.json()["job"]["failed"] == 0

        # 5. 미응답 리마인드 발송 -> 방금 발송한 2개사가 대상이 되어 send_count=2로 증가
        rem_res = client.post(
            f"/api/surveys/{survey_id}/emails/send",
            json={"mode": "REMIND", "run_async": False},
            headers=admin_hdr,
        )
        assert rem_res.status_code == 200, rem_res.text
        assert rem_res.json()["job"]["sent"] == 2

        invs_after = client.get(f"/api/surveys/{survey_id}/invitations", headers=admin_hdr).json()
        updated_multi = next(i for i in invs_after if i["id"] == multi_inv["id"])
        assert updated_multi["email_status"] == "SENT"
        assert updated_multi["email_send_count"] == 2
        assert updated_multi["last_sent_at"] is not None

        # 6. 실패 처리 및 RETRY_FAILED 복구 검증
        third_inv = next(i for i in with_mail if i["id"] not in (multi_inv["id"], second_inv["id"]))
        should_fail["flag"] = True
        fail_res = client.post(
            f"/api/surveys/{survey_id}/emails/send",
            json={"mode": "SELECTED", "invitation_ids": [third_inv["id"]], "run_async": False},
            headers=admin_hdr,
        )
        assert fail_res.status_code == 200
        assert fail_res.json()["job"]["failed"] == 1

        should_fail["flag"] = False
        retry_res = client.post(
            f"/api/surveys/{survey_id}/emails/send",
            json={"mode": "RETRY_FAILED", "run_async": False},
            headers=admin_hdr,
        )
        assert retry_res.status_code == 200, retry_res.text
        assert retry_res.json()["job"]["sent"] == 1

        # 7. 발송 이력 조회 & VIEWER 이메일 마스킹 검증
        admin_logs = client.get(f"/api/surveys/{survey_id}/emails/logs", headers=admin_hdr)
        assert admin_logs.status_code == 200
        types_seen = {lg["dispatch_type"] for lg in admin_logs.json()}
        assert {"TEST", "SELECTED", "REMIND", "RETRY"}.issubset(types_seen)

        viewer_logs = client.get(f"/api/surveys/{survey_id}/emails/logs", headers=viewer_hdr)
        assert viewer_logs.status_code == 200
        assert all("*" in lg["recipient_email"] for lg in viewer_logs.json() if lg["recipient_email"])

        # 8. 설문진행 관리 (메일발송 -> 전화통화 -> 접수확인 -> 설문완료 + 통화/진행 메모) 검증
        assert updated_multi["progress_stage"] == "EMAIL_SENT"

        # VIEWER는 진행상태 수정 불가
        assert (
            client.patch(
                f"/api/surveys/invitations/{multi_inv['id']}/progress",
                json={"phone_called": True},
                headers=viewer_hdr,
            ).status_code
            == 403
        )

        # 전화통화 체크 -> PHONE_CALLED 단계 전환
        p1 = client.patch(
            f"/api/surveys/invitations/{multi_inv['id']}/progress",
            json={"phone_called": True, "progress_memo": "담당자 통화 완료, 메일 확인 중"},
            headers=admin_hdr,
        )
        assert p1.status_code == 200, p1.text
        assert p1.json()["phone_called"] is True
        assert p1.json()["phone_called_at"] is not None
        assert p1.json()["progress_stage"] == "PHONE_CALLED"
        assert p1.json()["progress_memo"] == "담당자 통화 완료, 메일 확인 중"

        # 접수확인 체크 -> RECEIPT_CONFIRMED 단계 전환
        p2 = client.patch(
            f"/api/surveys/invitations/{multi_inv['id']}/progress",
            json={"receipt_confirmed": True, "progress_memo": "담당자 접수확인 완료, 금주 응답 예정"},
            headers=admin_hdr,
        )
        assert p2.status_code == 200, p2.text
        assert p2.json()["receipt_confirmed"] is True
        assert p2.json()["receipt_confirmed_at"] is not None
        assert p2.json()["progress_stage"] == "RECEIPT_CONFIRMED"
        assert "금주 응답 예정" in p2.json()["progress_memo"]

        # email-status 집계에도 전화통화·접수확인 카운트 반영
        st2 = client.get(f"/api/surveys/{survey_id}/email-status", headers=admin_hdr).json()
        assert st2["summary"]["phone_called_count"] >= 1
        assert st2["summary"]["receipt_confirmed_count"] >= 1

        # 9. 설문조사 제외(체크 후 저장) 및 제외사유 자동 표시 / 발송·집계 제외 검증
        all_companies = client.get("/api/companies", headers=admin_hdr).json()
        large_comp = next(c for c in all_companies if c["company_size"] == "LARGE")
        no_email_comp = next(
            c
            for c in all_companies
            if c["company_size"] != "LARGE" and not (c.get("company_email") or c.get("contact_email") or "").strip()
        )
        custom_comp = next(
            c
            for c in all_companies
            if c["id"] not in (large_comp["id"], no_email_comp["id"])
            and (c.get("company_email") or "").strip()
        )

        # VIEWER는 설문제외 저장 불가
        assert (
            client.post(
                "/api/companies/survey-exclusions/save",
                json={"items": [{"company_id": large_comp["id"], "survey_excluded": True, "survey_exclude_reason": ""}]},
                headers=viewer_hdr,
            ).status_code
            == 403
        )

        # 대기업(빈 사유 -> '대기업' 자동), 이메일 누락(빈 사유 -> '이메일 누락' 자동), 사용자 지정 사유('제약회사') 일괄 저장
        save_ex = client.post(
            "/api/companies/survey-exclusions/save",
            json={
                "items": [
                    {"company_id": large_comp["id"], "survey_excluded": True, "survey_exclude_reason": ""},
                    {"company_id": no_email_comp["id"], "survey_excluded": True, "survey_exclude_reason": ""},
                    {"company_id": custom_comp["id"], "survey_excluded": True, "survey_exclude_reason": "제약회사"},
                ]
            },
            headers=admin_hdr,
        )
        assert save_ex.status_code == 200, save_ex.text
        assert save_ex.json()["updated"] == 3

        excluded_list = client.get("/api/companies?survey_excluded=excluded", headers=admin_hdr).json()
        ex_map = {c["id"]: c for c in excluded_list}
        assert ex_map[large_comp["id"]]["survey_exclude_reason"] == "대기업"
        assert ex_map[no_email_comp["id"]]["survey_exclude_reason"] == "이메일 누락"
        assert ex_map[custom_comp["id"]]["survey_exclude_reason"] == "제약회사"

        qsum_ex = client.get("/api/companies/quality-summary", headers=admin_hdr).json()
        assert qsum_ex["survey_excluded_count"] >= 3

        # 제외된 기업은 공용 설문 기업 목록에서 제외됨
        pub_ids = {x["id"] for x in client.get("/api/public/survey-companies").json()}
        assert large_comp["id"] not in pub_ids
        assert custom_comp["id"] not in pub_ids

        # 제외된 기업은 이메일 발송 시 건너뜀 및 email-status 모수에서 차감
        invs_ex = client.get(f"/api/surveys/{survey_id}/invitations", headers=admin_hdr).json()
        custom_inv = next(i for i in invs_ex if i["company_id"] == custom_comp["id"])
        assert custom_inv["survey_excluded"] is True
        assert custom_inv["survey_exclude_reason"] == "제약회사"

        send_ex = client.post(
            f"/api/surveys/{survey_id}/emails/send",
            json={"mode": "SELECTED", "invitation_ids": [custom_inv["id"]], "run_async": False},
            headers=admin_hdr,
        )
        assert send_ex.status_code == 400
        assert "설문제외: 1개사" in send_ex.json()["detail"]

        st_ex = client.get(f"/api/surveys/{survey_id}/email-status", headers=admin_hdr).json()
        assert st_ex["summary"]["excluded_count"] >= 3

        # 10. 다운로드 파일(Excel / DOCX)에 설문제외 구분 및 범위 필터 반영 검증
        from io import BytesIO
        from openpyxl import load_workbook
        from docx import Document

        xlsx_all = client.get("/api/exports/excel?survey_scope=all", headers=admin_hdr)
        assert xlsx_all.status_code == 200
        wb_all = load_workbook(BytesIO(xlsx_all.content))
        assert "6_설문제외기업" in wb_all.sheetnames
        ws_master = wb_all["2_기업마스터DB"]
        master_headers = [cell.value for cell in ws_master[1]]
        assert "설문대상구분" in master_headers
        assert "설문제외사유" in master_headers
        ws_ex = wb_all["6_설문제외기업"]
        ex_rows = list(ws_ex.iter_rows(min_row=2, values_only=True))
        assert len(ex_rows) >= 3
        assert any(r[1] == custom_comp["name"] and r[2] == "제약회사" for r in ex_rows)

        xlsx_inc = client.get("/api/exports/excel?survey_scope=included", headers=admin_hdr)
        assert xlsx_inc.status_code == 200
        wb_inc = load_workbook(BytesIO(xlsx_inc.content))
        inc_rows = list(wb_inc["2_기업마스터DB"].iter_rows(min_row=2, values_only=True))
        assert all(r[2] == "설문대상" for r in inc_rows)

        xlsx_only_ex = client.get("/api/exports/excel?survey_scope=excluded", headers=admin_hdr)
        assert xlsx_only_ex.status_code == 200
        wb_only_ex = load_workbook(BytesIO(xlsx_only_ex.content))
        only_ex_rows = list(wb_only_ex["2_기업마스터DB"].iter_rows(min_row=2, values_only=True))
        assert len(only_ex_rows) >= 3
        assert all(r[2] == "설문제외" for r in only_ex_rows)

        docx_all = client.get("/api/exports/report-docx?survey_scope=all", headers=admin_hdr)
        assert docx_all.status_code == 200
        doc = Document(BytesIO(docx_all.content))
        all_doc_text = "\n".join(p.text for p in doc.paragraphs) + "\n" + "\n".join(
            cell.text for tbl in doc.tables for row in tbl.rows for cell in row.cells
        )
        assert "설문제외" in all_doc_text
        assert "제약회사" in all_doc_text

        # 제외 해제 저장 시 사유 초기화 확인
        restore_ex = client.post(
            "/api/companies/survey-exclusions/save",
            json={
                "items": [
                    {"company_id": custom_comp["id"], "survey_excluded": False, "survey_exclude_reason": ""},
                ]
            },
            headers=admin_hdr,
        )
        assert restore_ex.status_code == 200
        restored = client.get(f"/api/companies/{custom_comp['id']}", headers=admin_hdr).json()
        assert restored["survey_excluded"] is False
        assert restored["survey_exclude_reason"] == ""

    get_settings.cache_clear()
