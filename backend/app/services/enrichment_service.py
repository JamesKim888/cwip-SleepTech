"""최종 기업 DB 일괄 최신화 (국세청 휴·폐업 + 홈페이지 생존확인 + KIPRIS 특허 + NTIS R&D + AI 재분석) 백그라운드 파이프라인."""

from __future__ import annotations

from datetime import datetime, timezone
import threading
import uuid
from typing import Any

from app.core.database import SessionLocal
from app.models.entities import Company
from app.services.discovery_service import analyze_with_llm_if_configured, fetch_homepage_snippet
from app.services.kipris_service import verify_company_patents_via_kipris
from app.services.ntis_service import verify_company_rnd_via_ntis
from app.services.nts_service import (
    apply_nts_status_to_company,
    check_business_status_batch,
    normalize_brn_digits,
)
from app.services.scoring_service import compute_global_fit_score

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
            "homepage_ok": 0,
            "homepage_fail": 0,
            "kipris_updated": 0,
            "ntis_updated": 0,
            "ai_updated": 0,
        },
        "flagged": [],  # 폐업·휴업·미등록·홈페이지 접속실패 기업 목록
        "error": None,
    }

    with _jobs_lock:
        _enrichment_jobs[job_id] = job_state
        _latest_job_id = job_id

    def _worker() -> None:
        db = SessionLocal()
        try:
            query = db.query(Company).order_by(Company.seq_no.asc().nullslast(), Company.id.asc())
            if scope == "SELECTED" and company_ids:
                query = query.filter(Company.id.in_(company_ids))
            elif scope == "NEEDS_REVIEW":
                query = query.filter(Company.activity_status.in_(["NEEDS_REVIEW", "UNVERIFIED"]))
            companies = query.all()

            stats = dict(job_state["stats"])
            flagged: list[dict[str, Any]] = []
            _update_job(job_id, total=len(companies), current_company="국세청 일괄 조회 준비 중...")

            # 1) 국세청 사업자등록 상태 일괄 조회 (100개씩 초고속 청크 조회)
            nts_map: dict[str, dict[str, Any]] = {}
            nts_err: str | None = None
            if run_nts_status and companies:
                brns = [c.business_reg_no for c in companies if c.business_reg_no]
                nts_map, nts_err = check_business_status_batch(brns)
                if nts_err:
                    _update_job(job_id, error=nts_err)

            for idx, comp in enumerate(companies, start=1):
                _update_job(job_id, current_company=comp.name, processed=idx - 1)
                dirty = False

                # (A) 국세청 상태 반영
                if run_nts_status and not nts_err:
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

                # (B) 홈페이지 생존 확인
                hp_snippet = ""
                if run_homepage and comp.website:
                    _, snippet = fetch_homepage_snippet(comp.website)
                    if snippet and not snippet.startswith("홈페이지 접속 확인 실패"):
                        stats["homepage_ok"] += 1
                        hp_snippet = snippet
                        chk = dict(comp.evidence_checklist or {})
                        chk["homepage_product"] = True
                        comp.evidence_checklist = chk
                        dirty = True
                    else:
                        stats["homepage_fail"] += 1
                        flagged.append({
                            "company_id": comp.id,
                            "company_name": comp.name,
                            "brn": comp.business_reg_no or "-",
                            "issue": f"홈페이지 접속 불가 ({comp.website})",
                        })

                # (C) KIPRIS 특허 최신화
                if run_kipris:
                    kres = verify_company_patents_via_kipris(comp.name)
                    if kres.get("success"):
                        if kres["total_patents"] > 0:
                            comp.patent_count = max(comp.patent_count or 0, kres["total_patents"])
                        if kres["highlights"]:
                            comp.patent_highlights = " / ".join(
                                f"{h['title']}({h['application_date'][:4]})" for h in kres["highlights"][:3]
                            )
                        if kres["recent_3y_sleeptech_patents"] > 0:
                            chk = dict(comp.evidence_checklist or {})
                            chk["patent_recent_3y"] = True
                            comp.evidence_checklist = chk
                        stats["kipris_updated"] += 1
                        dirty = True

                # (D) NTIS 국가R&D 최신화
                if run_ntis:
                    nres = verify_company_rnd_via_ntis(comp.name)
                    if nres.get("success"):
                        if nres["highlights"]:
                            comp.rnd_track_record = " / ".join(
                                f"[{h['year'][:4] if h['year'] else '-'}] {h['title']}" for h in nres["highlights"][:3]
                            )
                        if nres["recent_3y_sleeptech_projects"] > 0:
                            chk = dict(comp.evidence_checklist or {})
                            chk["rnd_recent_3y"] = True
                            comp.evidence_checklist = chk
                        stats["ntis_updated"] += 1
                        dirty = True

                # (E) AI 종합 재평가 (VERIFIED 확정 기업의 활동상태는 보호)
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
                    db.commit()

                _update_job(
                    job_id,
                    processed=idx,
                    stats=dict(stats),
                    flagged=list(flagged[:80]),
                )

            _update_job(
                job_id,
                status="COMPLETED",
                current_company="완료",
                finished_at=datetime.now(timezone.utc).isoformat(),
                stats=dict(stats),
                flagged=list(flagged[:80]),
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
