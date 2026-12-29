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
        assert len(companies.json()) == 270
        first_c = companies.json()[0]
        assert first_c["name"] == "(주)세라젬"
        assert len(first_c["discovery_sources"]) >= 2
        assert first_c["survey_summary"]["status"] == "SUBMITTED"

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
                    "q16_program_interest": "1_적극참여희망",
                    "q19_other_opinions": "FDA 및 현지 실증 지원 희망",
                    "privacy_consent": "동의함",
                },
                "sleeptech_activity_confirmed": True,
            },
        )
        assert pub_post.status_code == 200
        assert pub_post.json()["answers_json"]["q16_program_interest"] == "1_적극참여희망"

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
                    "q16_program_interest": "1_적극참여희망",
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
            "/api/analytics/survey-items?interest_q16=1_적극참여희망",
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
        assert {"LOGIN", "DISCOVERY_RUN", "EXPORT_EXCEL", "EXPORT_REPORT"}.issubset(actions)
