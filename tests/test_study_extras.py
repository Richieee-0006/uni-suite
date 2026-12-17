"""Tests for shareable question sets, printable tests and learning statistics."""

from __future__ import annotations

from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

import db
from webapp import config as cfg
from webapp import stats
from webapp import subjects as subjects_mod
from test_html5_css3_validity import _run_html_validate
from webapp.main import create_app

SLUG = "tzi"
BASE_DIR = Path(__file__).resolve().parent.parent


@pytest.fixture
def client(isolated_env: dict[str, Any], monkeypatch: pytest.MonkeyPatch):
    """TestClient over the real ``subjects/`` catalog (shadows the synthetic one)."""
    real_subjects = BASE_DIR / "subjects"
    monkeypatch.setattr(cfg, "SUBJECTS_DIR", real_subjects)
    monkeypatch.setattr(subjects_mod, "SUBJECTS_DIR", real_subjects)
    with TestClient(create_app()) as tc:
        yield tc


@pytest.fixture
def user_client(client: TestClient, isolated_env: dict[str, Any]) -> TestClient:
    db.create_user(
        "stats1", "StrongPass123!", role="user", db_path=isolated_env["db_path"]
    )
    resp = client.post(
        "/login",
        data={"username": "stats1", "password": "StrongPass123!"},
        follow_redirects=False,
    )
    assert resp.status_code in (302, 303)
    return client


def _first_ids(client, count: int = 3) -> list[str]:
    res = client.get(f"/api/{SLUG}/questions?mode=practice&limit={count}")
    assert res.status_code == 200
    return [q["id"] for q in res.json()["questions"]]


def test_questions_endpoint_returns_requested_ids_in_order(client):
    ids = _first_ids(client, 4)
    wanted = list(reversed(ids))
    res = client.get(f"/api/{SLUG}/questions?mode=exam&ids={','.join(wanted)}")
    assert res.status_code == 200
    body = res.json()
    assert [q["id"] for q in body["questions"]] == wanted
    assert body["total"] == len(wanted)
    for q in body["questions"]:
        assert "correct" not in q and "answer" not in q and "solution" not in q


def test_questions_endpoint_ignores_unknown_ids_and_rejects_bad_ones(client):
    good = _first_ids(client, 1)[0]
    res = client.get(f"/api/{SLUG}/questions?mode=practice&ids={good},nope-999")
    assert res.status_code == 200
    assert [q["id"] for q in res.json()["questions"]] == [good]
    assert client.get(f"/api/{SLUG}/questions?ids=../etc/passwd").status_code == 400
    too_many = ",".join(f"x{i}" for i in range(101))
    assert client.get(f"/api/{SLUG}/questions?ids={too_many}").status_code == 400


def test_print_page_hides_key_by_default_and_shows_it_on_request(client):
    ids = _first_ids(client, 3)
    query = ",".join(ids)
    plain = client.get(f"/predmet/{SLUG}/tisk?ids={query}")
    assert plain.status_code == 200
    assert "Klíč řešení" not in plain.text
    assert "Cvičný test" in plain.text
    with_key = client.get(f"/predmet/{SLUG}/tisk?ids={query}&solutions=1")
    assert with_key.status_code == 200
    assert "Klíč řešení" in with_key.text


def test_print_page_validation(client):
    assert client.get(f"/predmet/{SLUG}/tisk?ids=bad id").status_code == 400
    assert client.get(f"/predmet/{SLUG}/tisk?ids=does-not-exist").status_code == 404
    assert client.get("/predmet/neexistuje/tisk").status_code == 404
    assert client.get(f"/predmet/{SLUG}/tisk?limit=5&seed=7").status_code == 200


def test_statistics_page_requires_login(client):
    res = client.get("/statistiky", follow_redirects=False)
    assert res.status_code == 302
    assert res.headers["location"] == "/login"


def test_statistics_page_renders_for_user(user_client):
    res = user_client.get("/statistiky?exam=2999-01-01")  # invalid -> default date
    assert res.status_code == 200
    body = res.text
    assert "Statistiky učení" in body
    assert 'class="heatmap"' in body
    assert "Připravenost na zkoušku" in body
    assert body.count('aria-current="page"') == 1


def test_heat_level_buckets():
    assert [stats.heat_level(n) for n in (0, 1, 4, 5, 9, 10, 19, 20, 99)] == [
        0,
        1,
        1,
        2,
        2,
        3,
        3,
        4,
        4,
    ]


def test_heatmap_grid_shape_and_totals():
    today = date(2026, 12, 17)  # Thursday
    activity = {"2026-12-17": (12, 9), "2026-12-14": (3, 3), "2026-01-01": (50, 50)}
    hm = stats.build_heatmap(activity, today, weeks=12)
    assert len(hm["weeks"]) == 12
    assert all(len(col) == 7 for col in hm["weeks"])
    assert hm["answered"] == 15 and hm["correct"] == 12
    assert hm["active_days"] == 2
    assert hm["accuracy_pct"] == 80
    last_week = hm["weeks"][-1]
    assert last_week[0]["day"] == "2026-12-14"  # Monday first
    assert last_week[4]["future"] is True  # Friday is after "today"


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("2026-12-31", date(2026, 12, 31)),
        ("2020-01-01", date(2026, 12, 31)),  # past -> fallback
        ("nonsense", date(2026, 12, 31)),
        ("", date(2026, 12, 31)),
        ("2030-01-01", date(2026, 12, 31)),  # too far
    ],
)
def test_parse_exam_date(raw, expected):
    assert stats.parse_exam_date(raw, date(2026, 12, 17), default_days=14) == expected


def test_retention_forecast_decays_and_counts_unseen_as_zero():
    now = datetime(2026, 12, 17, 12, 0, tzinfo=timezone.utc)
    rows = [
        {
            "topic_id": "t1",
            "stability": 10.0,
            "updated_at": "2026-12-17T12:00:00Z",
            "due_at": "2026-12-27T12:00:00Z",
            "correct_count": 3,
            "wrong_count": 1,
        }
    ]
    topics = [
        {"id": "t1", "title": "Téma 1", "question_count": 2},
        {"id": "t2", "title": "Téma 2", "question_count": 2},
    ]
    f = stats.retention_forecast(
        rows, topics, total_questions=4, exam_day=date(2026, 12, 27), now=now
    )
    assert f["seen"] == 1 and f["coverage_pct"] == 25
    assert f["retention_now_pct"] == 100
    assert 85 <= f["retention_exam_pct"] <= 92  # ~9.7 days at S=10
    assert 20 <= f["expected_pct"] <= 25  # ~0.9 of 1 seen card out of 4 questions
    assert f["accuracy_pct"] == 75
    # Only topics the student has actually seen are ranked as "weakest".
    assert [t["id"] for t in f["weakest"]] == ["t1"]
    unseen = next(t for t in f["topics"] if t["id"] == "t2")
    assert unseen["seen"] == 0 and unseen["expected_pct"] == 0
    assert f["days_to_exam"] == 9  # 17.12. 12:00 -> 27.12. 08:00


def test_new_pages_are_valid_html5(user_client, tmp_path):
    ids = _first_ids(user_client, 3)
    pages = {
        "stats.html": "/statistiky",
        "print.html": f"/predmet/{SLUG}/tisk?ids={','.join(ids)}",
        "print_key.html": f"/predmet/{SLUG}/tisk?ids={','.join(ids)}&solutions=1",
    }
    written: list[str] = []
    for name, route in pages.items():
        res = user_client.get(route)
        assert res.status_code == 200, route
        assert res.text.startswith("<!DOCTYPE html>"), route
        out = tmp_path / name
        out.write_text(res.text, encoding="utf-8")
        written.append(str(out))
    _run_html_validate(written)


def test_json_export_returns_portable_set_with_answers(client):
    ids = _first_ids(client, 3)
    res = client.get(f"/predmet/{SLUG}/export.json?ids={','.join(ids)}")
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("application/json")
    assert "attachment" in res.headers["content-disposition"]
    assert res.headers["x-content-type-options"] == "nosniff"
    body = res.json()
    assert body["format"] == "uni-suite-question-set" and body["version"] == 1
    assert body["subject"] == SLUG
    assert [q["id"] for q in body["questions"]] == ids
    assert all(
        "subject_slug" not in q and "source_kind" not in q for q in body["questions"]
    )
    # Export is a full bank: every item carries its answer key.
    assert all(
        q.get("correct") or q.get("answer") or q.get("solution") or q.get("explanation")
        for q in body["questions"]
    )


def test_json_export_seeded_draw_and_validation(client):
    a = client.get(f"/predmet/{SLUG}/export.json?limit=5&seed=11").json()
    b = client.get(f"/predmet/{SLUG}/export.json?limit=5&seed=11").json()
    assert [q["id"] for q in a["questions"]] == [q["id"] for q in b["questions"]]
    assert len(a["questions"]) == 5
    assert client.get(f"/predmet/{SLUG}/export.json?ids=bad id").status_code == 400
    assert client.get(f"/predmet/{SLUG}/export.json?ids=nope-1").status_code == 404
    assert client.get("/predmet/neexistuje/export.json").status_code == 404
