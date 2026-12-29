from datetime import datetime, timezone
import secrets
from sqlalchemy.orm import Session

from app.core.security import hash_password
from app.models.entities import (
    AuditLog,
    Company,
    DiscoveryCandidate,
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

        # 전체 기업에 대해 기본 설문 초대 토큰 발급 (정식 설문 실시 전이므로 모든 기업 PENDING 상태로 시작)
        all_companies = db.query(Company).order_by(Company.seq_no.asc(), Company.id.asc()).all()
        for comp in all_companies:
            inv = SurveyInvitation(
                survey_id=survey.id,
                company_id=comp.id,
                token=f"sleep-{comp.id:04d}-{secrets.token_hex(4)}",
                respondent_name=comp.contact_name or "",
                respondent_email=comp.company_email or comp.contact_email or "",
                status="PENDING",
                submitted_at=None,
            )
            db.add(inv)
        db.flush()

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

    # 정식 설문 실시 전 테스트·샘플 설문결과 1회 한정 자동 초기화 (감사로그 마커로 재실행 방지)
    reset_marker = "ONE_TIME_PRELAUNCH_SURVEY_RESET_20261229"
    already_reset = db.query(AuditLog).filter(AuditLog.action == reset_marker).first()
    if not already_reset:
        deleted_cnt = db.query(SurveyResponse).delete(synchronize_session=False)
        for inv in db.query(SurveyInvitation).all():
            if inv.status != "PENDING" or inv.submitted_at is not None:
                inv.status = "PENDING"
                inv.submitted_at = None
        db.add(
            AuditLog(
                user_email="system",
                action=reset_marker,
                target_type="SurveyResponse",
                target_id="ALL",
                detail=f"정식 설문 개시 전 기존 테스트·샘플 설문결과 {deleted_cnt}건 1회 일괄 삭제 완료",
                ip_address="system",
            )
        )
        db.commit()

    # 국세청 휴·폐업 및 미등록 확인 기업 7개사 1회 자동 삭제 (운영 DB 자동 반영)
    closed_delete_marker = "ONE_TIME_DELETE_NTS_CLOSED_7_20261229"
    if not db.query(AuditLog).filter(AuditLog.action == closed_delete_marker).first():
        target_names = {
            "슬립사이클 (Sleep Cycle)",
            "메테오",
            "레스팩토리",
            "텐마인즈 (10minds)",
            "브이티코퍼레이션",
            "동아제약",
            "바이탈아이씨",
        }
        target_brns = {
            "556614-7368",
            "245-81-02560",
            "146-88-02369",
            "120-88-07571",
            "817-81-02614",
            "204-86-40118",
            "744-87-00187",
        }
        removed_names: list[str] = []
        for comp in db.query(Company).all():
            if comp.name in target_names or (comp.business_reg_no and comp.business_reg_no.strip() in target_brns):
                db.query(DiscoveryCandidate).filter(
                    DiscoveryCandidate.promoted_company_id == comp.id
                ).update({DiscoveryCandidate.promoted_company_id: None}, synchronize_session=False)
                db.query(DiscoveryCandidate).filter(
                    DiscoveryCandidate.duplicate_company_id == comp.id
                ).update({DiscoveryCandidate.duplicate_company_id: None}, synchronize_session=False)
                removed_names.append(f"{comp.name}(#{comp.id})")
                db.delete(comp)
        db.add(
            AuditLog(
                user_email="system",
                action=closed_delete_marker,
                target_type="Company",
                target_id="BATCH",
                detail=f"국세청 폐업·미등록 기업 {len(removed_names)}개사 삭제: {', '.join(removed_names)}",
                ip_address="system",
            )
        )
        db.commit()
