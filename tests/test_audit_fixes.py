"""Regression tests for the 2026-12-13 audit fixes (B1 normalization, B2/B3 templates, mobile layout CSS)."""

from __future__ import annotations

import re
from pathlib import Path

import pytest

from webapp.verifiers.recall_lev1 import normalize_czech

ROOT = Path(__file__).resolve().parent.parent
TEMPLATES = ROOT / "ui" / "templates"
CSS_DIR = ROOT / "ui" / "public" / "css"


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("ℝ", "r"),
        ("ℕ", "n"),
        ("ℤ", "z"),
        ("R", "r"),
        ("Příliš žluťoučký kůň", "prilis zlutoucky kun"),
        ("  A,  B;C  ", "a b c"),
    ],
)
def test_normalize_czech_keeps_math_symbols_and_strips_diacritics(raw: str, expected: str) -> None:
    assert normalize_czech(raw) == expected


def test_blackboard_bold_answer_is_not_empty() -> None:
    # Regression: NFD+[^a-z0-9] used to turn "ℝ" into "" so it could never match.
    assert normalize_czech("ℝ") != ""


def test_base_template_has_no_preconnect_hints() -> None:
    # preconnect is governed by CSP connect-src, which does not allow Google Fonts
    # (the stylesheet itself is allowed via style-src/font-src).
    assert "rel=\"preconnect\"" not in (TEMPLATES / "base.html").read_text(encoding="utf-8")


def test_templates_only_link_existing_local_stylesheets() -> None:
    missing: list[str] = []
    for tpl in TEMPLATES.glob("*.html"):
        for ref in re.findall(r'href="/static/css/([A-Za-z0-9_.\-]+\.css)', tpl.read_text(encoding="utf-8")):
            if not (CSS_DIR / ref).is_file():
                missing.append(f"{tpl.name}: {ref}")
    assert not missing, missing


def test_subject_cta_is_ordered_before_topic_list_on_narrow_layout() -> None:
    css = (CSS_DIR / "portal.css").read_text(encoding="utf-8")
    assert re.search(r"\.subject-grid\s*>\s*\.subject-col:nth-child\(2\)\s*\{\s*order:\s*-1", css)


def test_automaton_hud_is_in_flow_on_phones() -> None:
    css = (CSS_DIR / "tzi_automat.css").read_text(encoding="utf-8")
    phone = css.split("@media (width <= 40rem) {", 1)[1]
    assert re.search(r"\.tzi-aut-hud\s*\{[^}]*position:\s*static", phone)
