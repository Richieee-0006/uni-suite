"""Regression tests for M9 PAS content, KaTeX, glossary, and R task fixes."""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
PAS_DIR = ROOT / "subjects" / "pas"


def _load_json(rel_path: str) -> dict:
    return json.loads((PAS_DIR / rel_path).read_text(encoding="utf-8"))


def test_pas_glosar_nejistota_spelling() -> None:
    raw = (PAS_DIR / "glosar" / "glosar.json").read_text(encoding="utf-8")
    assert "Nejiskota" not in raw
    glosar = json.loads(raw)
    se_entry = next(
        item
        for item in glosar["banks"]["03-odhady-a-intervaly-spolehlivosti"]
        if item["term"] == "Směrodatná chyba průměru (SE)"
    )
    assert "Nejistota odhadu průměru" in se_entry["body"]


def test_pas_bank03_walduv_diacritic() -> None:
    raw = (PAS_DIR / "banky" / "03-odhady-a-intervaly-spolehlivosti.json").read_text(
        encoding="utf-8"
    )
    assert "Walduv" not in raw
    bank = json.loads(raw)
    q08 = next(q for q in bank["questions"] if q["id"] == "pas-03-q08")
    assert "Waldův" in q08["explanation"]


def test_pas_katex_delimiters_in_formulas_and_glosar() -> None:
    formulas = _load_json("formulas.json")
    quantile_sec = next(
        sec
        for sec in formulas["sections"]
        if sec["title"].startswith("5. Tabulka důležitých kvantilů")
    )
    names = [item["name"] for item in quantile_sec["items"]]
    assert names[0] == "Normované normální rozdělení $u_{1 - \\alpha/2}$"
    assert names[1] == "Studentovo rozdělení $t_{0{,}975,\\,\\nu}$ (95 % oboustranný)"

    glosar = _load_json("glosar/glosar.json")
    terms_02 = [item["term"] for item in glosar["banks"]["02-rozdeleni-pravdepodobnosti"]]
    assert "Studentovo rozdělení $t_\\nu$" in terms_02
    assert "Studentovo rozdělení t_ν" not in terms_02


def test_pas_glosar_topic_bucket_alignment() -> None:
    glosar = _load_json("glosar/glosar.json")["banks"]
    terms_01 = {item["term"] for item in glosar["01-pravdepodobnost-a-nahodne-veliciny"]}
    terms_02 = {item["term"] for item in glosar["02-rozdeleni-pravdepodobnosti"]}
    terms_04 = {item["term"] for item in glosar["04-testovani-hypotez-a-regrese"]}

    assert "Senzitivita a specificita testu" in terms_01
    assert "Hypergeometrické, geometrické a lognormální rozdělení" in terms_02
    assert "Informační kritéria AIC a BIC" in terms_02

    for moved in (
        "Senzitivita a specificita testu",
        "Hypergeometrické, geometrické a lognormální rozdělení",
        "Informační kritéria AIC a BIC",
    ):
        assert moved not in terms_04


def test_pas_code_08_anova_hidden_test_expected_and_tolerance() -> None:
    bank = _load_json("banky/05-r-code-tasks.json")
    task = next(q for q in bank["questions"] if q["id"] == "pas-code-08")
    hidden_p = task["hidden_tests"][0]
    assert "$p_value" in hidden_p["code"]

    assert hidden_p["expected"] == pytest.approx(9.7059015e-07, abs=1e-12)
    assert hidden_p["tolerance"] <= 1e-7
    # Ensure a broken 0.0 return value cannot pass within tolerance
    assert abs(0.0 - hidden_p["expected"]) > hidden_p["tolerance"]

    rscript = shutil.which("Rscript")
    if rscript:
        script = f"{task['solution_code']}\ncat(sprintf('%.15e', {hidden_p['code']}))\n"
        proc = subprocess.run(
            [rscript, "--vanilla", "-e", script],
            capture_output=True,
            text=True,
            check=True,
        )
        actual = float(proc.stdout.strip())
        assert abs(actual - hidden_p["expected"]) <= hidden_p["tolerance"]


def test_pas_theory_ch09_mode_uses_density_y() -> None:
    theory = _load_json("theory.json")
    ch09 = next(ch for ch in theory["chapters"] if ch["id"] == "09-r-tahak-ke-zkousce")
    body = ch09["concepts"][1]["body"]
    assert "which.max(X)" not in body
    assert "d <- density(X, bw = z); d$x[which.max(d$y)]" in body
