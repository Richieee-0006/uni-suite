"""Student extras: printable tests (/predmet/{slug}/tisk) and learning statistics."""

from __future__ import annotations

import hashlib
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse

import db
from webapp import stats as stats_mod
from webapp.routers.portal import (
    _ASSET_VERSION,
    build_base_context,
    get_public_templates,
)
from webapp.routers.study import (
    _deterministic_shuffle,
    _instantiate_if_parameterized,
    _load_subject_questions,
    _require_visible_local_subject,
    parse_question_ids,
)
from webapp.sessions import get_current_user, is_admin_user
from webapp.subjects import get_subject_detail, load_site_meta

router = APIRouter(tags=["extras"])

CHOICE_LETTERS = "ABCDEFGH"
MAX_PRINT_QUESTIONS = 100
DEFAULT_PRINT_QUESTIONS = 15
ANSWER_LINES = {"input": 2, "input_exact": 2, "input_numeric": 2, "recall": 2}
OPEN_ANSWER_LINES = 8
EXPORT_DROP_KEYS = frozenset({"subject_slug", "source_kind"})


def _as_list(value: Any) -> list[str]:
    if isinstance(value, list):
        return [str(v) for v in value if v is not None]
    if value is None:
        return []
    return [str(value)]


def _print_view(question: dict[str, Any], number: int) -> dict[str, Any]:
    """Project one bank question to a flat, template-safe print model."""
    qtype = str(question.get("type") or "choice").strip().lower()
    reveal = bool(question.get("reveal")) and not question.get("answer")
    options: list[dict[str, str]] = []
    raw_options = question.get("options")
    if isinstance(raw_options, dict):
        for key in sorted(raw_options):
            options.append({"key": str(key), "text": str(raw_options[key])})
    elif isinstance(raw_options, list):
        for idx, text in enumerate(raw_options):
            options.append({"key": CHOICE_LETTERS[idx % 8], "text": str(text)})

    correct = [c.strip().upper() for c in _as_list(question.get("correct"))]
    if qtype == "choice" and options:
        answer_display = "; ".join(
            f"{o['key']}) {o['text']}" for o in options if o["key"].upper() in correct
        )
    elif reveal:
        answer_display = ""
    else:
        answer_display = " / ".join(_as_list(question.get("answer")))

    explanation = str(question.get("explanation") or question.get("solution") or "")
    if qtype != "choice" and not reveal and explanation == answer_display:
        explanation = ""

    if qtype == "choice":
        lines = 0
    elif reveal or qtype not in ANSWER_LINES:
        lines = OPEN_ANSWER_LINES
    else:
        lines = ANSWER_LINES[qtype]

    return {
        "number": number,
        "id": str(question.get("id") or ""),
        "text": str(question.get("text") or question.get("prompt") or ""),
        "type": qtype,
        "multi": qtype == "choice" and len(correct) > 1,
        "options": options,
        "lines": list(range(lines)),
        "answer": answer_display,
        "explanation": explanation,
        "topic": str(question.get("topic_title") or ""),
    }


def _select_questions(
    subject: dict[str, Any],
    *,
    topic: str,
    limit: int,
    seed: int | None,
    ids: str,
    seed_label: str,
) -> tuple[list[dict[str, Any]], int]:
    """Pick the question set for print/export: explicit IDs or a seeded random draw."""
    clean_slug = subject["slug"]
    all_questions = _load_subject_questions(clean_slug)
    by_id = {q["id"]: q for q in all_questions}

    shared_ids = parse_question_ids(ids)
    if seed is None:
        digest = hashlib.sha256(f"{clean_slug}:{seed_label}:{topic}".encode()).digest()
        effective_seed = int.from_bytes(digest[:4], "big")
    else:
        effective_seed = seed

    if shared_ids:
        pool = [by_id[qid] for qid in shared_ids if qid in by_id]
        if limit:
            pool = pool[:limit]
    else:
        pool = [
            q
            for q in all_questions
            if not topic.strip() or str(q.get("topic_id") or "") == topic.strip()
        ]
        pool = _deterministic_shuffle(pool, effective_seed)
        count = limit or int(
            subject["exam_config"].get("count", DEFAULT_PRINT_QUESTIONS)
        )
        pool = pool[: min(count, MAX_PRINT_QUESTIONS)]
    if not pool:
        raise HTTPException(status_code=404, detail="Not Found")
    return pool, effective_seed


@router.get("/predmet/{slug}/tisk", response_class=HTMLResponse)
def printable_test(
    request: Request,
    slug: str,
    topic: str = Query("", max_length=64),
    limit: int = Query(0, ge=0, le=MAX_PRINT_QUESTIONS),
    seed: int | None = Query(None, ge=0, le=2**32 - 1),
    ids: str = Query("", max_length=8000),
    solutions: int = Query(0, ge=0, le=1),
) -> HTMLResponse:
    """Render a clean, printable test (optionally with the answer key on a new page)."""
    subject, _, _ = _require_visible_local_subject(slug, request)
    pool, effective_seed = _select_questions(
        subject, topic=topic, limit=limit, seed=seed, ids=ids, seed_label="print"
    )

    items = [
        _print_view(_instantiate_if_parameterized(q, effective_seed, idx), idx + 1)
        for idx, q in enumerate(pool)
    ]

    site = load_site_meta()
    template_ctx = {
        "site": site,
        "subject": subject,
        "items": items,
        "show_solutions": bool(solutions),
        "page_title": f"{subject['code']} — Cvičný test | {site['title']}",
        "asset_v": _ASSET_VERSION,
        "exam_minutes": int(subject["exam_config"].get("minutes", 30)),
    }
    return get_public_templates().TemplateResponse(
        request, "print_test.html", template_ctx
    )


@router.get("/predmet/{slug}/export.json")
def export_question_set(
    request: Request,
    slug: str,
    topic: str = Query("", max_length=64),
    limit: int = Query(0, ge=0, le=MAX_PRINT_QUESTIONS),
    seed: int | None = Query(None, ge=0, le=2**32 - 1),
    ids: str = Query("", max_length=8000),
) -> JSONResponse:
    """Download a question set (with answers) as a portable JSON bank file."""
    subject, _, _ = _require_visible_local_subject(slug, request)
    pool, effective_seed = _select_questions(
        subject, topic=topic, limit=limit, seed=seed, ids=ids, seed_label="export"
    )
    questions = [
        {k: v for k, v in q.items() if k not in EXPORT_DROP_KEYS} for q in pool
    ]
    payload = {
        "format": "uni-suite-question-set",
        "version": 1,
        "subject": subject["slug"],
        "title": f"{subject['code']} — sada otázek",
        "exported_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "seed": effective_seed,
        "questions": questions,
    }
    return JSONResponse(
        payload,
        headers={
            "Content-Disposition": (
                f'attachment; filename="{subject["slug"]}-sada-otazek.json"'
            ),
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get("/statistiky", response_class=HTMLResponse, response_model=None)
def statistics_page(
    request: Request,
    exam: str = Query("", max_length=10),
) -> Any:
    """Per-user learning statistics: heatmap, per-topic accuracy and FSRS forecast."""
    user = get_current_user(request)
    if not (user and user.get("is_authenticated") and user.get("id") is not None):
        return RedirectResponse(url="/login", status_code=302)

    user_id = int(user["id"])
    admin = is_admin_user(user)
    now = datetime.now(timezone.utc)
    today = now.date()
    exam_day = stats_mod.parse_exam_date(exam, today)

    ctx = build_base_context(
        request,
        user=user,
        page_title="Statistiky učení | " + load_site_meta()["title"],
        active_nav="stats",
    )

    heatmap = stats_mod.build_heatmap(db.get_activity_days(user_id), today)
    progress = db.get_user_subject_progress(user_id)

    forecasts: list[dict[str, Any]] = []
    for subj in ctx["subjects"]:
        if subj.get("kind") != "local":
            continue
        detail = get_subject_detail(subj["slug"], user_id=user_id, is_admin=admin)
        if detail is None:
            continue
        subject, topics, _ = detail
        rows = [r for r in progress if r["subject_slug"] == subject["slug"]]
        total = sum(int(t.get("question_count") or 0) for t in topics)
        if total == 0:
            continue
        forecast = stats_mod.retention_forecast(
            rows, topics, total_questions=total, exam_day=exam_day, now=now
        )
        forecast.update(
            {
                "slug": subject["slug"],
                "code": subject["code"],
                "title": subject["title"],
            }
        )
        forecasts.append(forecast)

    ctx.update(
        {
            "heatmap": heatmap,
            "forecasts": forecasts,
            "scores": db.get_recent_scores(user_id, limit=8),
            "exam_date": exam_day.isoformat(),
            "min_date": today.isoformat(),
            "weekday_labels": ["Po", "Út", "St", "Čt", "Pá", "So", "Ne"],
        }
    )
    return get_public_templates().TemplateResponse(request, "stats.html", ctx)
