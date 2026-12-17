"""Learning statistics: activity heatmap and FSRS retention forecast."""

from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, time, timedelta, timezone
from typing import Any

from webapp.engine.fsrs import _parse_iso, compute_retrievability

HEATMAP_WEEKS = 12
EXAM_HOUR_UTC = 8
MAX_FORECAST_DAYS = 366


def heat_level(answered: int) -> int:
    """Map a daily answer count to a 0-4 intensity bucket."""
    if answered <= 0:
        return 0
    if answered < 5:
        return 1
    if answered < 10:
        return 2
    if answered < 20:
        return 3
    return 4


def build_heatmap(
    activity: dict[str, tuple[int, int]],
    today: date,
    *,
    weeks: int = HEATMAP_WEEKS,
) -> dict[str, Any]:
    """Build a Monday-first week grid ending in the week of ``today``."""
    monday_this_week = today - timedelta(days=today.weekday())
    start = monday_this_week - timedelta(weeks=weeks - 1)

    grid: list[list[dict[str, Any]]] = []
    total_answered = 0
    total_correct = 0
    active_days = 0
    for w in range(weeks):
        column: list[dict[str, Any]] = []
        for d in range(7):
            day = start + timedelta(weeks=w, days=d)
            iso = day.isoformat()
            answered, correct = activity.get(iso, (0, 0))
            future = day > today
            if future:
                answered = correct = 0
            column.append(
                {
                    "day": iso,
                    "answered": answered,
                    "correct": correct,
                    "level": heat_level(answered),
                    "future": future,
                }
            )
            total_answered += answered
            total_correct += correct
            if answered > 0:
                active_days += 1
        grid.append(column)

    accuracy = round(100 * total_correct / total_answered) if total_answered else 0
    return {
        "weeks": grid,
        "active_days": active_days,
        "answered": total_answered,
        "correct": total_correct,
        "accuracy_pct": accuracy,
    }


def parse_exam_date(raw: str | None, today: date, default_days: int = 14) -> date:
    """Parse ``YYYY-MM-DD``; fall back to ``today + default_days`` when invalid."""
    fallback = today + timedelta(days=default_days)
    if not raw:
        return fallback
    try:
        parsed = date.fromisoformat(raw.strip())
    except ValueError:
        return fallback
    if parsed < today or parsed > today + timedelta(days=MAX_FORECAST_DAYS):
        return fallback
    return parsed


def _pct(value: float) -> int:
    return max(0, min(100, round(100 * value)))


def retention_forecast(
    rows: list[dict[str, Any]],
    topics: list[dict[str, Any]],
    *,
    total_questions: int,
    exam_day: date,
    now: datetime,
) -> dict[str, Any]:
    """Aggregate FSRS retrievability now and on the exam day for one subject.

    ``expected_pct`` counts unseen questions as 0, so it estimates how much of the
    whole bank the student is expected to answer on the exam day.
    """
    exam_dt = datetime.combine(exam_day, time(EXAM_HOUR_UTC, 0), tzinfo=timezone.utc)
    ahead_days = max(0.0, (exam_dt - now).total_seconds() / 86400.0)

    per_topic: dict[str, dict[str, float]] = defaultdict(
        lambda: {
            "seen": 0.0,
            "r_now": 0.0,
            "r_exam": 0.0,
            "correct": 0.0,
            "wrong": 0.0,
        }
    )
    seen = 0
    sum_now = 0.0
    sum_exam = 0.0
    correct_total = 0
    wrong_total = 0
    due_before_exam = 0

    for row in rows:
        stability = float(row.get("stability") or 0.0)
        reviewed = _parse_iso(row.get("updated_at"))
        if stability > 0.0 and reviewed is not None:
            elapsed = max(0.0, (now - reviewed).total_seconds() / 86400.0)
            r_now = compute_retrievability(elapsed, stability)
            r_exam = compute_retrievability(elapsed + ahead_days, stability)
        else:
            r_now = r_exam = 0.0
        due = _parse_iso(row.get("due_at"))
        if due is not None and due <= exam_dt:
            due_before_exam += 1

        seen += 1
        sum_now += r_now
        sum_exam += r_exam
        correct = int(row.get("correct_count") or 0)
        wrong = int(row.get("wrong_count") or 0)
        correct_total += correct
        wrong_total += wrong

        bucket = per_topic[str(row.get("topic_id") or "")]
        bucket["seen"] += 1
        bucket["r_now"] += r_now
        bucket["r_exam"] += r_exam
        bucket["correct"] += correct
        bucket["wrong"] += wrong

    topic_rows: list[dict[str, Any]] = []
    for topic in topics:
        tid = str(topic.get("id") or "")
        count = int(topic.get("question_count") or 0)
        bucket = per_topic.get(tid) or {
            "seen": 0.0,
            "r_now": 0.0,
            "r_exam": 0.0,
            "correct": 0.0,
            "wrong": 0.0,
        }
        t_seen = int(bucket["seen"])
        attempts = bucket["correct"] + bucket["wrong"]
        topic_rows.append(
            {
                "id": tid,
                "title": str(topic.get("title") or tid),
                "question_count": count,
                "seen": t_seen,
                "accuracy_pct": _pct(bucket["correct"] / attempts) if attempts else 0,
                "attempts": int(attempts),
                "retention_exam_pct": _pct(bucket["r_exam"] / t_seen) if t_seen else 0,
                "expected_pct": _pct(bucket["r_exam"] / count) if count else 0,
            }
        )

    weakest = sorted(
        (t for t in topic_rows if t["question_count"] > 0 and t["seen"] > 0),
        key=lambda t: (t["expected_pct"], t["title"]),
    )[:3]

    attempts_total = correct_total + wrong_total
    return {
        "total_questions": total_questions,
        "seen": seen,
        "coverage_pct": _pct(seen / total_questions) if total_questions else 0,
        "accuracy_pct": _pct(correct_total / attempts_total) if attempts_total else 0,
        "retention_now_pct": _pct(sum_now / seen) if seen else 0,
        "retention_exam_pct": _pct(sum_exam / seen) if seen else 0,
        "expected_pct": _pct(sum_exam / total_questions) if total_questions else 0,
        "due_before_exam": due_before_exam,
        "days_to_exam": int(ahead_days),
        "topics": topic_rows,
        "weakest": weakest,
    }
