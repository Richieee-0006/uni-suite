"""Regression: 'Vše' set must start the whole question set, not 10-question blocks."""

from __future__ import annotations

import re


def test_subject_page_hero_starts_full_set_not_blocks(client) -> None:
    html = client.get("/predmet/num").text
    hero = re.search(r'id="start-practice-btn"[^>]*data-start-mode="([a-z_]+)"', html)
    assert hero and hero.group(1) == "practice"
    assert 'data-start-mode="practice"' in html
    assert 'data-start-mode="blocks"' in html


def test_practice_mode_returns_unlimited_pool(client) -> None:
    practice = client.get("/api/num/questions", params={"mode": "practice"}).json()
    blocks = client.get("/api/num/questions", params={"mode": "blocks", "limit": 3}).json()
    assert len(blocks["questions"]) == 3
    assert len(practice["questions"]) > 3
