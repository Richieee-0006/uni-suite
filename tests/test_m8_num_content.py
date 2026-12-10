"""Regression tests for M8 NUM content, glossary, and generator fixes."""

from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any

import pytest

from webapp.generators.num_methods import (
    NUM_GENERATORS,
    NumBisectionStepGenerator,
    NumTrapezoidGenerator,
)
from webapp.tools.glossary import get_glossary_tool_data
from webapp.tools.theory import get_theory_tool_data

REPO_ROOT = Path(__file__).resolve().parent.parent
NUM_DIR = REPO_ROOT / "subjects" / "num"
_SKIP_CODE_KEYS = {"code", "starter_code", "solution_code", "code_tip"}


def _iter_strings(obj: Any, *, skip_code: bool = False, key: str = "") -> list[str]:
    if skip_code and key in _SKIP_CODE_KEYS:
        return []
    if isinstance(obj, str):
        return [obj]
    if isinstance(obj, dict):
        out: list[str] = []
        for k, v in obj.items():
            out.extend(_iter_strings(v, skip_code=skip_code, key=k))
        return out
    if isinstance(obj, list):
        out = []
        for item in obj:
            out.extend(_iter_strings(item, skip_code=skip_code, key=key))
        return out
    return []


def _strip_katex_and_code(text: str) -> str:
    cleaned = re.sub(r"`[^`]+?`", "", text)
    cleaned = re.sub(r"\$\$[\s\S]+?\$\$", "", cleaned)
    return re.sub(r"\$(?:\\.|[^$\n])+?\$", "", cleaned)


def test_num_json_has_no_literal_control_chars() -> None:
    """NUM-CNT-01: No literal tab/formfeed/backspace/CR control chars in subjects/num JSON."""
    forbidden = ("\t", "\f", "\b", "\r")
    for json_path in sorted(NUM_DIR.rglob("*.json")):
        payload = json.loads(json_path.read_text(encoding="utf-8"))
        for text in _iter_strings(payload):
            for ch in forbidden:
                assert ch not in text, f"Control char {ch!r} found in {json_path}: {text[:80]!r}"


def test_num_prose_has_balanced_katex_delimiters() -> None:
    """NUM-CNT-01 / KaTeX hygiene: All prose fields in subjects/num have balanced $ delimiters."""
    for json_path in sorted(NUM_DIR.rglob("*.json")):
        payload = json.loads(json_path.read_text(encoding="utf-8"))
        for text in _iter_strings(payload, skip_code=True):
            outside_math = _strip_katex_and_code(text)
            assert "$" not in outside_math, f"Unbalanced $ in {json_path}: {text!r}"


def test_num_code_10_text_and_hints_fixed() -> None:
    """NUM-CNT-01 & NUM-CNT-02: Romberg task escapes \\text and clarifies R vs Python indexing."""
    tasks = json.loads((NUM_DIR / "banky" / "05-r-code-tasks.json").read_text(encoding="utf-8"))
    romberg = next(q for q in tasks["questions"] if q["id"] == "num-code-10")

    assert "\t" not in romberg["text"]
    assert "\\text{max\\_level}-1" in romberg["text"]
    assert "$R_{\\text{max\\_level}, \\text{max\\_level}}$" in romberg["text"]

    hint0 = romberg["hints"][0]
    assert "R[k - 1, 1]" in hint0
    assert "R[k - 1][0]" in hint0
    assert "R[k-1, 0]" not in hint0


def test_num_code_tasks_all_python_solutions_pass() -> None:
    """All 27 Python code_task solutions pass their visible_tests and hidden_tests."""
    tasks = json.loads((NUM_DIR / "banky" / "05-r-code-tasks.json").read_text(encoding="utf-8"))
    py_tasks = [q for q in tasks["questions"] if "python" in q.get("languages", {})]
    assert len(py_tasks) == 27

    for q in py_tasks:
        py = q["languages"]["python"]
        ns: dict[str, Any] = {}
        exec(py["solution_code"], ns)  # noqa: S102
        for bucket in ("visible_tests", "hidden_tests"):
            for test in py[bucket]:
                val = eval(test["code"], ns)  # noqa: S307
                exp = test["expected"]
                tol = test.get("tolerance", 1e-6)
                if isinstance(exp, list):
                    assert len(val) == len(exp), f"{q['id']} {test['name']}"
                    for got, want in zip(val, exp):
                        assert abs(got - want) <= tol, f"{q['id']} {test['name']}: {got} != {want}"
                else:
                    assert abs(val - exp) <= tol, f"{q['id']} {test['name']}: {val} != {exp}"


def test_num_recall_explanations_aligned() -> None:
    """NUM-CNT-03 & NUM-CNT-04: Bisection interval/error bound and Heun terminology."""
    recall = json.loads(
        (NUM_DIR / "banky" / "doplnovacka" / "01-pojmy.json").read_text(encoding="utf-8")
    )
    by_id = {q["id"]: q for q in recall["questions"]}

    rec05_exp = by_id["num-rec-05"]["explanation"]
    assert "$(b-a)/2^n$" in rec05_exp
    assert "$(b-a)/2^{n+1}$" in rec05_exp

    rec20_exp = by_id["num-rec-20"]["explanation"]
    assert "jednokrokové dvoustupňové metody" in rec20_exp
    assert "dvoukrokové stupně" not in rec20_exp


@pytest.mark.parametrize("seed", [0, 1, 7, 42, 99])
def test_num_generators_katex_delimiters_and_topic_id(seed: int) -> None:
    """NUM-CNT-05 & NUM-CNT-06 / C-08: Generator math delimiters and NumTrapezoidGenerator topic_id."""
    assert NumTrapezoidGenerator.topic_id == "04c-derivovani-integrace"

    bisect = NumBisectionStepGenerator().generate(seed)
    for field in [bisect["text"], bisect["explanation"], *bisect["hints"]]:
        outside = _strip_katex_and_code(field)
        assert "$" not in outside, f"Unbalanced $ in bisection output: {field!r}"
        assert "{,}" not in outside, f"Unwrapped {{,}} outside $...$: {field!r}"
        assert "_" not in outside, f"Unwrapped _ outside $...$: {field!r}"

    for gen in NUM_GENERATORS:
        q = gen.generate(seed)
        for field in [q["text"], q["explanation"], *q["hints"]]:
            outside = _strip_katex_and_code(field)
            assert "$" not in outside, f"Unbalanced $ in {gen.generator_id}: {field!r}"
            assert "{,}" not in outside, f"Unwrapped {{,}} in {gen.generator_id}: {field!r}"


def test_num_glossary_expanded_mnc_and_odr_buckets() -> None:
    """NUM-CNT-07: Sparse MNC and ODR glossary buckets expanded and loadable via glossary.py."""
    data = get_glossary_tool_data("num")
    banks = data["banks"]

    mnc_terms = {item["term"] for item in banks["04b-aproximace-mnc"]}
    assert {
        "Metoda nejmenších čtverců (MNC)",
        "Normální soustava MNC",
        "QR rozklad",
        "Linearizace nelineárních modelů",
    }.issubset(mnc_terms)
    assert len(banks["04b-aproximace-mnc"]) >= 4

    odr_terms = {item["term"] for item in banks["04d-odr"]}
    assert {
        "Cauchyova počáteční úloha",
        "Lokální vs. globální chyba",
        "Explicitní Eulerova metoda",
        "Heunova metoda (RK2)",
        "Runge–Kutta 4. řádu (RK4)",
    }.issubset(odr_terms)
    assert len(banks["04d-odr"]) >= 5
    assert "Středová metoda (Euler IIa)" in odr_terms
    assert "Vandermondova matice" in {item["term"] for item in banks["04-interpolace-integrace-aproximace"]}
    assert "Nelineární regrese (MNC)" in mnc_terms
    assert {
        "Dvojný přepočet a Richardsonova extrapolace",
        "Složené obdélníkové (midpoint) pravidlo",
    }.issubset({item["term"] for item in banks["04c-derivovani-integrace"]})


def test_num_theory_complete_chapters_comparisons_and_examples() -> None:
    """All 7 NUM theory chapters include comparison tables, examples, and Obsidian deltas."""
    theory = get_theory_tool_data("num")
    assert theory["total"] == 7
    chapters = {ch["id"]: ch for ch in theory["chapters"]}

    for ch_id in (
        "01-chyby-a-aritmetika",
        "02-hledani-korenu",
        "03-soustavy-a-matice",
        "04-interpolace",
        "05-aproximace-mnc",
        "06-derivovani-integrace",
        "07-odr",
    ):
        ch = chapters[ch_id]
        assert ch["comparison"] is not None, f"Missing comparison in {ch_id}"
        assert len(ch["comparison"]["rows"]) >= 3
        assert ch["example"] is not None, f"Missing example in {ch_id}"
        assert len(ch["example"]["steps"]) >= 3

    ch01_text = json.dumps(chapters["01-chyby-a-aritmetika"], ensure_ascii=False)
    assert "Rozhodovací matice metod" in ch01_text
    assert "IEEE 754" in ch01_text

    ch02_text = json.dumps(chapters["02-hledani-korenu"], ensure_ascii=False)
    assert "Metoda sečen" in ch02_text
    assert "b_i - a_i" in ch02_text

    ch06_text = json.dumps(chapters["06-derivovani-integrace"], ensure_ascii=False)
    assert "3bodov" in ch06_text

    ch07_text = json.dumps(chapters["07-odr"], ensure_ascii=False)
    assert "Euler IIa" in ch07_text
    assert "Butcherov" in ch07_text


def test_num_formulas_valid_and_enriched() -> None:
    """subjects/num/formulas.json validates cleanly and includes Obsidian-backed enrichments."""
    formulas = json.loads((NUM_DIR / "formulas.json").read_text(encoding="utf-8"))
    sections = formulas["sections"]
    assert len(sections) == 7
    names: set[str] = set()
    notes: list[str] = []
    for sec in sections:
        assert sec["title"].strip()
        assert sec["items"]
        for item in sec["items"]:
            assert item["name"].strip()
            assert item["latex"].strip()
            assert item["note"].strip()
            names.add(item["name"])
            notes.append(item["note"])

    assert "Gaussova 3bodová kvadratura na [−1, 1]" in names
    assert "Středová metoda (Euler IIa / RK2)" in names
    joined_notes = "\n".join(notes)
    assert "180" in joined_notes
    assert "b_i - a_i" in joined_notes


def test_num_banks_04b_and_04d_expanded() -> None:
    """MNC (04b) and ODR (04d) banks include verified Obsidian-backed questions."""
    bank_04b = json.loads((NUM_DIR / "banky" / "04b-aproximace-mnc.json").read_text(encoding="utf-8"))
    bank_04d = json.loads((NUM_DIR / "banky" / "04d-odr.json").read_text(encoding="utf-8"))

    assert len(bank_04b["questions"]) == 12
    assert len(bank_04d["questions"]) == 12
    assert [q["number"] for q in bank_04b["questions"]] == list(range(1, 13))
    assert [q["number"] for q in bank_04d["questions"]] == list(range(1, 13))


def test_num_m10_structured_json_hygiene() -> None:
    """No raw Markdown pipe tables, unwrapped *italic*, or prose newlines in edited NUM JSONs."""
    raw_italic_re = re.compile(r"(?:^|[\s(])\*[^\s*][^*\n]*?\*(?:$|[\s.,;:!?)])")
    no_newline_files = {
        NUM_DIR / "theory.json",
        NUM_DIR / "formulas.json",
        NUM_DIR / "glosar" / "glosar.json",
        NUM_DIR / "banky" / "04b-aproximace-mnc.json",
        NUM_DIR / "banky" / "04d-odr.json",
        NUM_DIR / "banky" / "05-r-code-tasks.json",
        NUM_DIR / "banky" / "doplnovacka" / "01-pojmy.json",
    }
    for json_path in sorted(NUM_DIR.rglob("*.json")):
        payload = json.loads(json_path.read_text(encoding="utf-8"))
        for text in _iter_strings(payload, skip_code=True):
            assert "|---" not in text, f"Raw Markdown table in {json_path}: {text[:80]!r}"
            if json_path in no_newline_files:
                assert "\n" not in text, f"Literal newline in prose of {json_path}: {text[:80]!r}"
            outside = _strip_katex_and_code(text)
            assert not raw_italic_re.search(outside), (
                f"Unwrapped *italic* in {json_path}: {outside!r}"
            )


def test_num_zero_attribution_and_authentic_meta_urls() -> None:
    """Strict zero-attribution across NUM content, generator, and test files."""
    forbidden_tokens = (
        "the" + "krew",
        "the-" + "krew",
        "ki-" + "num",
        "kma-" + "pas",
        "kopy" + "tkg",
    )
    personal_path_re = re.compile(r"(?:/home/[A-Za-z0-9._-]+/|C:\\\\Users\\\\)", re.IGNORECASE)

    files_to_scan = [
        *sorted(NUM_DIR.rglob("*.json")),
        REPO_ROOT / "webapp" / "generators" / "num_methods.py",
        Path(__file__).resolve(),
    ]
    for path in files_to_scan:
        raw = path.read_text(encoding="utf-8")
        lowered = raw.lower()
        for tok in forbidden_tokens:
            assert tok not in lowered, f"Forbidden attribution token found in {path}"
        assert not personal_path_re.search(raw), f"Personal path found in {path}"

    meta = json.loads((NUM_DIR / "meta.json").read_text(encoding="utf-8"))
    urls = [entry.get("url", "") for entry in meta["literature"] if entry.get("url")]
    assert urls
    for url in urls:
        assert "gitlab.com" not in url
        assert url.startswith("https://physics.ujep.cz/~jskvor/NME/")


def test_num_code_edge_cases_regula_falsi_and_gem_pivot(tmp_path: Path) -> None:
    """Edge guards for degenerate [a, a] root in regula_falsi and final-pivot singularity in gem_pivot."""
    tasks = json.loads((NUM_DIR / "banky" / "05-r-code-tasks.json").read_text(encoding="utf-8"))
    by_id = {q["id"]: q for q in tasks["questions"]}

    rf_ns: dict[str, Any] = {}
    exec(by_id["num-code-16"]["languages"]["python"]["solution_code"], rf_ns)  # noqa: S102
    assert rf_ns["regula_falsi"](lambda x: x - 2.0, 2.0, 2.0) == pytest.approx(2.0)
    assert rf_ns["regula_falsi"](lambda x: x, 0.0, 1.0) == pytest.approx(0.0)
    assert rf_ns["regula_falsi"](lambda x: x - 1.0, 0.0, 1.0) == pytest.approx(1.0)

    gem_ns: dict[str, Any] = {}
    exec(by_id["num-code-18"]["languages"]["python"]["solution_code"], gem_ns)  # noqa: S102
    with pytest.raises(ValueError, match="Singularni matice"):
        gem_ns["gem_pivot"]([[1, 2], [2, 4]], [3, 6])

    rscript = shutil.which("Rscript")
    if rscript:
        rf_r = by_id["num-code-16"]["languages"]["r"]["solution_code"]
        res_rf = subprocess.run(
            [rscript, "--vanilla", "-e", f"{rf_r}\nstopifnot(abs(regula_falsi(function(x) x - 2, 2, 2) - 2) < 1e-12)"],
            cwd=tmp_path,
            capture_output=True,
            text=True,
            check=False,
        )
        assert res_rf.returncode == 0, res_rf.stderr

        gem_r = by_id["num-code-18"]["languages"]["r"]["solution_code"]
        res_gem = subprocess.run(
            [rscript, "--vanilla", "-e", f"{gem_r}\ngem_pivot(matrix(c(1, 2, 2, 4), nrow = 2, byrow = TRUE), c(3, 6))"],
            cwd=tmp_path,
            capture_output=True,
            text=True,
            check=False,
        )
        assert res_gem.returncode != 0
        assert "Singularni matice" in res_gem.stderr

