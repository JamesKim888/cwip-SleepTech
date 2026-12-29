from datetime import datetime, timezone
import secrets
from sqlalchemy.orm import Session

from app.core.security import hash_password
from app.models.entities import (
    Company,
    MatchingNote,
    Survey,
    SurveyInvitation,
    SurveyResponse,
    TaxonomyCode,
    User,
)
from app.services.master_import_service import (
    cleanup_existing_company_names,
    load_bundled_master_companies,
)
from app.services.scoring_service import compute_global_fit_score


def seed_initial_data(db: Session) -> None:
    if db.query(User).count() == 0:
        db.add_all(
            [
                User(
                    email="admin@esgmi.com",
                    name="총괄관리자",
                    password_hash=hash_password("admin1234!"),
                    role="ADMIN",
                    organization="창원산업진흥원 / 총괄",
                    security_pledged=True,
                ),
                User(
                    email="researcher@esgmi.com",
                    name="김조사 연구원",
                    password_hash=hash_password("research1234!"),
                    role="RESEARCHER",
                    organization="슬립테크 현황조사 연구팀",
                    security_pledged=True,
                ),
                User(
                    email="viewer@cwip.or.kr",
                    name="박담당 주임",
                    password_hash=hash_password("viewer1234!"),
                    role="VIEWER",
                    organization="창원산업진흥원",
                    security_pledged=True,
                ),
            ]
        )

    if db.query(TaxonomyCode).count() == 0:
        taxonomies = [
            ("CATEGORY", "SLEEP_ENVIRONMENT", "스마트 침구·수면환경 개선", "스마트 매트리스, 모션베드, 숙면매트, 기능성 베개·조명", 1),
            ("CATEGORY", "AI_SLEEP_ANALYSIS", "AI·뇌과학·수면 소프트웨어", "호흡음·뇌파·생체데이터 기반 AI 수면 분석 및 코칭 SW", 2),
            ("CATEGORY", "MEDICAL_DEVICE", "수면장애 진단·치료 의료기기", "양압기(CPAP), 불면증 DTx, 구강장치, 신경자극 전자약", 3),
            ("CATEGORY", "BIO_PHARMA_FOOD", "수면 건기식·바이오·치유소재", "수면 개선 개별인정 원료, 수면음료, 신약·천연 치유소재", 4),
            ("CATEGORY", "SLEEP_MONITORING", "수면 측정·모니터링 센서/기기", "비접촉 레이더, 스마트링, 패치형 생체신호 측정 디바이스", 5),
            ("CATEGORY", "OTHER_RELATED", "기타 연관 산업", "수면 특화 호텔, 헬스케어 금융·보험, CRO·인허가·IP 지원", 6),
            ("STAGE", "RND", "연구개발(R&D)", "기초·응용 기술 개발 단계", 1),
            ("STAGE", "PROTOTYPE", "시제품 제작", "시제품 구현 및 성능 시험 단계", 2),
            ("STAGE", "CLINICAL", "임상·실증", "병원 임상시험 및 필드 실증 단계", 3),
            ("STAGE", "CERT", "인증·인허가 진행", "식약처·FDA·CE 등 인허가 심사 단계", 4),
            ("STAGE", "COMMERCIAL", "국내 상용화", "국내 시장 출시 및 매출 발생 단계", 5),
            ("STAGE", "GLOBAL", "해외 진출·수출", "해외 인증 확보 및 글로벌 수출 단계", 6),
        ]
        for grp, code, label, desc, order in taxonomies:
            db.add(TaxonomyCode(group_code=grp, code=code, label=label, description=desc, sort_order=order))

    db.commit()

    # 통합시트 270개사 마스터 DB 적재
    if db.query(Company).count() == 0:
        load_bundled_master_companies(db)

    # 기본 설문 캠페인 생성 및 주요 기업 초기 설문 링크 발급
    if db.query(Survey).count() == 0:
        survey = Survey(
            title="「슬립테크 연관 기업 및 산업 현황」 설문조사",
            description="서울대학교병원, 삼성병원 및 유관기관과 창원산업진흥원·ESG경영연구원이 공동 추진하는 슬립테크 기업 현황·수요조사 (Q1~Q19)",
            status="ACTIVE",
        )
        db.add(survey)
        db.flush()

        # 전체 기업에 대해 기본 설문 초대 토큰 발급 (바로 설문결과/링크 연결 가능)
        all_companies = db.query(Company).order_by(Company.seq_no.asc(), Company.id.asc()).all()
        sample_submitted_names = {
            "세라젬": {
                "pains": ["CERT", "CLINICAL", "DATA"],
                "regions": ["북미 (미국, 캐나다)", "유럽 (독일, 영국 등)", "일본"],
                "demands": ["현지 실증 (PoC)", "해외 인증·인허가 취득", "해외 파트너 발굴"],
                "q16": "1 적극참여희망",
                "interest": "HIGH",
                "supports": "글로벌 홈 메디케어 베드 FDA·CE 임상실증 및 해외 파트너 연계",
                "founded": "1998",
                "sido": "충청남도",
                "size": "중견기업",
                "cat_ko": "스마트 침구·수면환경 개선",
                "stage_ko": "해외 진출 및 글로벌 사업화 단계",
                "rev": {"2024년 연간 매출액": "500억 이상", "2025년 연간 매출액": "500억 이상", "2026년 연간 예상 매출액": "500억 이상"},
                "staff": {"총 인원": "500명 이상", "슬립테크 종사 인원": "51명~100명"},
                "q8": ["국내 특허 등록/출원", "해외 특허 등록/출원", "식약처(MFDS) 의료기기/DTx 인허가", "KC / ISO / GMP 등 품질인증", "FDA / CE 등 해외 인증"],
                "q10": ["국내외 인증·인허가 기간 및 비용 부담", "병원 연계 임상·실증 기회 부족"],
                "q17": ["해외 현지 실증(PoC) 및 테스트베드 지원", "서울대학교병원·삼성병원 등 국내외 병원 연계 임상·검증", "KTC 등 시험·평가·국내외 인증·인허가 취득 지원"],
            },
            "에이슬립 (Asleep)": {
                "pains": ["CERT", "DATA", "CLINICAL"],
                "regions": ["북미 (미국, 캐나다)", "일본", "유럽 (독일, 영국 등)"],
                "demands": ["현지 실증 (PoC)", "해외 인증·인허가 취득", "기술협력 (공동 R&D 등)"],
                "q16": "1 적극참여희망",
                "interest": "HIGH",
                "supports": "FDA 510(k) 인허가 및 해외 수면다원검사(PSG) 공동 실증 희망",
                "founded": "2020",
                "sido": "서울특별시",
                "size": "스타트업/벤처",
                "cat_ko": "AI·뇌과학·수면 소프트웨어",
                "stage_ko": "해외 진출 및 글로벌 사업화 단계",
                "rev": {"2024년 연간 매출액": "10억~30억 미만", "2025년 연간 매출액": "30억~50억 미만", "2026년 연간 예상 매출액": "50억~100억 미만"},
                "staff": {"총 인원": "31명~50명", "슬립테크 종사 인원": "31명~50명"},
                "q8": ["국내 특허 등록/출원", "해외 특허 등록/출원", "식약처(MFDS) 의료기기/DTx 인허가"],
                "q10": ["국내외 인증·인허가 기간 및 비용 부담", "수면 데이터 확보·표준화 및 AI 학습 환경"],
                "q17": ["해외 현지 실증(PoC) 및 테스트베드 지원", "AI 고도화 및 수면 데이터 활용 기술협력 지원", "서울대학교병원·삼성병원 등 국내외 병원 연계 임상·검증"],
            },
            "웰트 (WELT)": {
                "pains": ["CLINICAL", "CERT", "FUNDING"],
                "regions": ["유럽 (독일, 영국 등)", "북미 (미국, 캐나다)"],
                "demands": ["현지 실증 (PoC)", "해외 인증·인허가 취득", "해외 파트너 발굴"],
                "q16": "1 적극참여희망",
                "interest": "HIGH",
                "supports": "독일 DiGA 등재 및 해외 다기관 DTx 실증 확산 지원",
                "founded": "2016",
                "sido": "서울특별시",
                "size": "스타트업/벤처",
                "cat_ko": "수면장애 진단·치료 의료기기",
                "stage_ko": "해외 진출 및 글로벌 사업화 단계",
                "rev": {"2024년 연간 매출액": "10억~30억 미만", "2025년 연간 매출액": "30억~50억 미만", "2026년 연간 예상 매출액": "50억~100억 미만"},
                "staff": {"총 인원": "31명~50명", "슬립테크 종사 인원": "11명~30명"},
                "q8": ["국내 특허 등록/출원", "해외 특허 등록/출원", "식약처(MFDS) 의료기기/DTx 인허가", "KC / ISO / GMP 등 품질인증"],
                "q10": ["병원 연계 임상·실증 기회 부족", "국내외 인증·인허가 기간 및 비용 부담"],
                "q17": ["해외 현지 실증(PoC) 및 테스트베드 지원", "서울대학교병원·삼성병원 등 국내외 병원 연계 임상·검증"],
            },
            "경동나비엔": {
                "pains": ["CERT", "MARKETING"],
                "regions": ["북미 (미국, 캐나다)", "일본", "유럽 (독일, 영국 등)"],
                "demands": ["해외 파트너 발굴", "판로개척 (마케팅·전시회·수출)", "현지 실증 (PoC)"],
                "q16": "1 적극참여희망",
                "interest": "HIGH",
                "supports": "AI 숙면매트 북미·유럽 현지 실증 및 유통 파트너 매칭",
                "founded": "1978",
                "sido": "서울특별시",
                "size": "대기업",
                "cat_ko": "스마트 침구·수면환경 개선",
                "stage_ko": "해외 진출 및 글로벌 사업화 단계",
                "rev": {"2024년 연간 매출액": "500억 이상", "2025년 연간 매출액": "500억 이상", "2026년 연간 예상 매출액": "500억 이상"},
                "staff": {"총 인원": "500명 이상", "슬립테크 종사 인원": "51명~100명"},
                "q8": ["국내 특허 등록/출원", "해외 특허 등록/출원", "KC / ISO / GMP 등 품질인증", "FDA / CE 등 해외 인증"],
                "q10": ["해외 시장 정보·바이어·파트너 부족", "국내외 인증·인허가 기간 및 비용 부담"],
                "q17": ["해외 바이어·파트너 매칭 및 글로벌 전시회 참가", "해외 현지 실증(PoC) 및 테스트베드 지원"],
            },
            "리솔": {
                "pains": ["CERT", "CLINICAL", "MARKETING"],
                "regions": ["북미 (미국, 캐나다)", "일본", "동남아시아"],
                "demands": ["해외 인증·인허가 취득", "현지 실증 (PoC)", "판로개척 (마케팅·전시회·수출)"],
                "q16": "1 적극참여희망",
                "interest": "HIGH",
                "supports": "tACS 수면 웨어러블 해외 의료기기 인허가 및 글로벌 실증",
                "founded": "2017",
                "sido": "부산광역시",
                "size": "스타트업/벤처",
                "cat_ko": "수면장애 진단·치료 의료기기",
                "stage_ko": "국내 상용화(출시·판매) 단계",
                "rev": {"2024년 연간 매출액": "10억~30억 미만", "2025년 연간 매출액": "30억~50억 미만", "2026년 연간 예상 매출액": "50억~100억 미만"},
                "staff": {"총 인원": "11명~30명", "슬립테크 종사 인원": "11명~30명"},
                "q8": ["국내 특허 등록/출원", "해외 특허 등록/출원", "KC / ISO / GMP 등 품질인증"],
                "q10": ["국내외 인증·인허가 기간 및 비용 부담", "병원 연계 임상·실증 기회 부족"],
                "q17": ["KTC 등 시험·평가·국내외 인증·인허가 취득 지원", "해외 현지 실증(PoC) 및 테스트베드 지원"],
            },
            "텐마인즈 (10minds)": {
                "pains": ["MARKETING", "CERT"],
                "regions": ["북미 (미국, 캐나다)", "유럽 (독일, 영국 등)", "일본"],
                "demands": ["판로개척 (마케팅·전시회·수출)", "해외 파트너 발굴"],
                "q16": "1 적극참여희망",
                "interest": "HIGH",
                "supports": "AI 모션필로우·모션슬립 북미·유럽 대형 리테일 판로 확대",
                "founded": "2016",
                "sido": "서울특별시",
                "size": "중소기업",
                "cat_ko": "스마트 침구·수면환경 개선",
                "stage_ko": "해외 진출 및 글로벌 사업화 단계",
                "rev": {"2024년 연간 매출액": "100억~300억 미만", "2025년 연간 매출액": "100억~300억 미만", "2026년 연간 예상 매출액": "300억~500억 미만"},
                "staff": {"총 인원": "51명~100명", "슬립테크 종사 인원": "31명~50명"},
                "q8": ["국내 특허 등록/출원", "해외 특허 등록/출원", "KC / ISO / GMP 등 품질인증", "FDA / CE 등 해외 인증"],
                "q10": ["해외 시장 정보·바이어·파트너 부족", "국내외 인증·인허가 기간 및 비용 부담"],
                "q17": ["해외 바이어·파트너 매칭 및 글로벌 전시회 참가", "해외 현지 실증(PoC) 및 테스트베드 지원"],
            },
            "세이프라인": {
                "pains": ["CLINICAL", "CERT", "FUNDING"],
                "regions": ["일본", "동남아시아"],
                "demands": ["현지 실증 (PoC)", "기술협력 (공동 R&D 등)", "해외 인증·인허가 취득"],
                "q16": "1 적극참여희망",
                "interest": "HIGH",
                "supports": "창원 소재 압력센서 AI 수면모니터링 병원·요양시설 해외실증",
                "founded": "2020",
                "sido": "경상남도",
                "size": "스타트업/벤처",
                "cat_ko": "수면 측정·모니터링 센서/기기",
                "stage_ko": "임상·실증 및 인증·인허가 추진 단계",
                "rev": {"2024년 연간 매출액": "5억 미만", "2025년 연간 매출액": "5억~10억 미만", "2026년 연간 예상 매출액": "10억~30억 미만"},
                "staff": {"총 인원": "10명 이하", "슬립테크 종사 인원": "10명 이하"},
                "q8": ["국내 특허 등록/출원", "KC / ISO / GMP 등 품질인증"],
                "q10": ["병원 연계 임상·실증 기회 부족", "R&D 및 기술 고도화 자금 부족"],
                "q17": ["서울대학교병원·삼성병원 등 국내외 병원 연계 임상·검증", "시제품 제작·고도화 및 사업화 자금 지원"],
            },
            "미라클레어": {
                "pains": ["CLINICAL", "CERT", "RND"],
                "regions": ["북미 (미국, 캐나다)", "동남아시아"],
                "demands": ["현지 실증 (PoC)", "해외 인증·인허가 취득"],
                "q16": "1 적극참여희망",
                "interest": "HIGH",
                "supports": "경남 소재 코골이·수면무호흡 완화 디바이스 임상 및 해외인증",
                "founded": "2021",
                "sido": "경상남도",
                "size": "스타트업/벤처",
                "cat_ko": "수면장애 진단·치료 의료기기",
                "stage_ko": "임상·실증 및 인증·인허가 추진 단계",
                "rev": {"2024년 연간 매출액": "5억 미만", "2025년 연간 매출액": "5억~10억 미만", "2026년 연간 예상 매출액": "10억~30억 미만"},
                "staff": {"총 인원": "10명 이하", "슬립테크 종사 인원": "10명 이하"},
                "q8": ["국내 특허 등록/출원"],
                "q10": ["병원 연계 임상·실증 기회 부족", "국내외 인증·인허가 기간 및 비용 부담"],
                "q17": ["KTC 등 시험·평가·국내외 인증·인허가 취득 지원", "서울대학교병원·삼성병원 등 국내외 병원 연계 임상·검증"],
            },
        }

        for comp in all_companies:
            is_sub = comp.name in sample_submitted_names
            inv = SurveyInvitation(
                survey_id=survey.id,
                company_id=comp.id,
                token=f"sleep-{comp.id:04d}-{secrets.token_hex(4)}",
                respondent_name=comp.contact_name or "",
                respondent_email=comp.company_email or comp.contact_email or "",
                status="SUBMITTED" if is_sub else "PENDING",
                submitted_at=datetime.now(timezone.utc) if is_sub else None,
            )
            db.add(inv)
            db.flush()

            if is_sub:
                meta = sample_submitted_names[comp.name]
                rep_name = comp.ceo_name.split(",")[0].strip() if comp.ceo_name else "담당자"
                answers_json = {
                    "q1_1_company_name": comp.name,
                    "q1_2_founded_year": meta["founded"],
                    "q1_3_region": meta["sido"],
                    "q1_4_revenue_grid": meta["rev"],
                    "q1_5_staff_grid": meta["staff"],
                    "q2_company_size": meta["size"],
                    "q3_1_name": rep_name,
                    "q3_2_position": "팀장/임원",
                    "q3_3_department": "기획·전략",
                    "q3_3_department_other": "",
                    "q3_4_company_phone": comp.company_phone or "02-000-0000",
                    "q3_5_mobile": "010-0000-0000",
                    "q3_6_email": comp.company_email or "contact@example.kr",
                    "q4_primary_category": meta["cat_ko"],
                    "q5_secondary_categories": ["AI·뇌과학·수면 소프트웨어"] if meta["cat_ko"] != "AI·뇌과학·수면 소프트웨어" else ["수면 측정·모니터링 센서/기기"],
                    "q6_1_product_name": (comp.main_products or comp.name)[:80],
                    "q6_2_tech_desc": comp.core_tech or comp.business_features,
                    "q7_stage": meta["stage_ko"],
                    "q8_certs_ip": meta["q8"],
                    "q9_severity_grid": {
                        "R&D 자금 및 연구개발 인력 확보": "4",
                        "시제품 제작 및 시험·평가": "3 (보통)",
                        "임상·실증 및 데이터 확보·활용": "5 (매우 높음)",
                        "국내외 인증·인허가 절차 및 비용": "5 (매우 높음)",
                        "판로 개척 및 마케팅·홍보": "4",
                        "해외 파트너 발굴 및 현지화": "4",
                    },
                    "q10_urgent_pains": meta["q10"],
                    "q11_cert_clinical_detail": "국가별 의료기기/디지털헬스 인허가 기준 상이 및 현지 병원 실증 연계 비용 부담",
                    "q12_gov_exp": "참여 경험 있음",
                    "q12_1_gov_feedback": "해외 인허가 및 현지 PoC 비용 직접 지원 확대 및 심사 절차 간소화 필요",
                    "q13_global_exp": "진출 경험 있음" if comp.has_global_exp else "준비 중",
                    "q14_1_current_regions": meta["regions"][:1] if comp.has_global_exp else ["해당 없음"],
                    "q14_2_planned_regions": meta["regions"],
                    "q15_global_demands": meta["demands"],
                    "q16_program_interest": meta["q16"],
                    "q17_preferred_programs": meta["q17"],
                    "q18_collab_demand": "적극 희망 (임상·시험·AI 공동 R&D 등)",
                    "q19_other_opinions": meta["supports"],
                    "privacy_consent": "동의함",
                }
                db.add(
                    SurveyResponse(
                        invitation_id=inv.id,
                        respondent_name=rep_name,
                        respondent_position="팀장/임원",
                        respondent_phone=comp.company_phone or "",
                        respondent_email=comp.company_email or "",
                        confirmed_category=comp.primary_category,
                        confirmed_stage=comp.business_stage,
                        core_products_text=comp.main_products,
                        pain_points=meta["pains"],
                        pain_point_scores={
                            "R&D 자금 및 연구개발 인력 확보": 4,
                            "시제품 제작 및 시험·평가": 3,
                            "임상·실증 및 데이터 확보·활용": 5,
                            "국내외 인증·인허가 절차 및 비용": 5,
                            "판로 개척 및 마케팅·홍보": 4,
                            "해외 파트너 발굴 및 현지화": 4,
                        },
                        pain_point_detail=answers_json["q12_1_gov_feedback"],
                        cert_clinical_issues=answers_json["q11_cert_clinical_detail"],
                        has_global_exp=comp.has_global_exp,
                        global_exp_detail=", ".join(answers_json["q14_1_current_regions"]),
                        target_regions=meta["regions"],
                        global_demands=meta["demands"],
                        program_interest=meta["interest"],
                        needed_supports=meta["supports"],
                        sleeptech_activity_confirmed=True,
                        answers_json=answers_json,
                        submitted_channel="ONLINE",
                    )
                )
                comp.founded_year = int(meta["founded"])
                comp.target_countries = ", ".join(meta["regions"])
                comp.international_interest = meta["interest"]
                comp.global_fit_score = compute_global_fit_score(comp)

        # 주요 매칭 메모 샘플
        for cname, ptype, title, content in [
            ("세이프라인", "HOSPITAL", "창원·경남 지역 병원 수면·욕창 공동실증 연계", "창원 소재 압력센서 AI 기업 — 지역 대학병원 및 국제협력 실증 우선 연계"),
            ("미라클레어", "GLOBAL", "경남 슬립테크 해외실증 후보 매칭", "생체신호 기반 수면무호흡 완화 디바이스 해외 임상·인증 지원 검토"),
            ("에이슬립 (Asleep)", "GLOBAL", "글로벌 수면 AI 표준화 및 공동 실증 파트너", "국내외 가전·제약사 협업 레퍼런스 기반 국제협력 선도 기업"),
        ]:
            c = db.query(Company).filter(Company.name == cname).first()
            if c:
                db.add(
                    MatchingNote(
                        company_id=c.id,
                        partner_type=ptype,
                        title=title,
                        content=content,
                        status="CANDIDATE",
                        created_by="김조사 연구원",
                    )
                )

        db.commit()

    # 기존 DB 기업명에서 '(주)', '㈜', '주식회사' 일괄 정리 (운영 DB 자동 반영)
    cleanup_existing_company_names(db)
