"""Automated HTML5 Living Standard & zero-leakage SSR validation gate."""

from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

import db
from webapp import config as cfg
from webapp import subjects as subjects_mod
from webapp.main import create_app

BASE_DIR = Path(__file__).resolve().parent.parent
HTMLVALIDATE_CFG = BASE_DIR / ".htmlvalidate.json"


def _npx_bin() -> str | None:
    return shutil.which("npx")


def _run_html_validate(files: list[str]) -> None:
    npx = _npx_bin()
    if not npx:
        pytest.skip("npx not installed in environment")
    proc = subprocess.run(  # noqa: S603
        [npx, "-y", "html-validate", "--config", str(HTMLVALIDATE_CFG), *files],
        cwd=BASE_DIR,
        capture_output=True,
        text=True,
        timeout=60,
        shell=False,
    )
    assert proc.returncode == 0, f"html-validate errors:\n{proc.stdout}\n{proc.stderr}"


def _assert_versioned_static_assets(html: str, label: str) -> None:
    urls = re.findall(r'(?:src|href)="(/static/(?:css|js)/[^"]+)"', html)
    assert urls, f"Expected /static/css or /static/js assets in {label}"
    for url in urls:
        assert "?v=" in url, f"Unversioned static asset {url} in {label}"


def _assert_nav_rail_aria_current(
    html: str, label: str, *, expected: int | None = None
) -> None:
    match = re.search(r'<aside id="nav-rail"[^>]*>.*?</aside>', html, re.DOTALL)
    assert match is not None, f"Missing #nav-rail in {label}"
    count = match.group(0).count('aria-current="page"')
    assert count <= 1, (
        f"Duplicate aria-current='page' ({count}) in #nav-rail of {label}"
    )
    if expected is not None:
        assert count == expected, (
            f"Expected {expected} aria-current='page' in #nav-rail "
            f"of {label}, got {count}"
        )


def test_quizz_css_renamed_on_disk() -> None:
    css_dir = BASE_DIR / "ui" / "public" / "css"
    assert (css_dir / "quizz.css").is_file(), (
        "Expected ui/public/css/quizz.css on disk"
    )
    assert not (css_dir / "engine.css").exists(), (
        "Legacy ui/public/css/engine.css must not exist"
    )


def test_rendered_ssr_pages_valid_html5_and_zero_leakage(
    client: TestClient, isolated_env: dict[str, Any], tmp_path: Path
) -> None:
    public_routes = {
        "portal.html": "/",
        "login.html": "/login",
        "register.html": "/register",
        "subject_num.html": "/predmet/num",
        "subject_num_code.html": "/predmet/num/code",
    }

    written: list[str] = []
    for fname, route in public_routes.items():
        resp = client.get(route)
        assert resp.status_code == 200, f"{route} returned {resp.status_code}"
        html = resp.text
        assert html.startswith("<!DOCTYPE html>"), (
            f"Leading whitespace before DOCTYPE on {route}"
        )
        lowered = html.lower()
        assert '<meta name="theme-color"' in lowered, (
            f"Missing theme-color meta on {route}"
        )
        _assert_versioned_static_assets(html, route)
        _assert_nav_rail_aria_current(
            html,
            route,
            expected=0 if route in {"/login", "/register"} else 1,
        )
        assert "engine.css" not in lowered, f"Stale engine.css ref on {route}"
        assert "/admin" not in lowered, f"Leaked /admin on {route}"
        assert "obsidian" not in lowered, f"Leaked obsidian on {route}"
        assert "draft_secret" not in lowered, f"Leaked draft subject on {route}"
        assert str(Path.home()).lower() not in lowered, (
            f"Leaked personal path on {route}"
        )
        assert "c:\\users\\" not in lowered, f"Leaked Windows path on {route}"
        assert "onclick=" not in lowered, f"Inline onclick on {route}"
        assert 'style="' not in lowered, f"Inline style= on {route}"
        out = tmp_path / fname
        out.write_text(html, encoding="utf-8")
        written.append(str(out))

    # Create temporary admin account in isolated DB and validate SSR /admin HTML5
    admin_pw = "AdminValidPass#2026"
    db.create_user(
        "html5_admin",
        admin_pw,
        role="admin",
        db_path=isolated_env["db_path"],
    )
    r_login = client.post(
        "/login",
        data={"username": "html5_admin", "password": admin_pw},
        follow_redirects=False,
    )
    assert r_login.status_code == 303
    resp_admin = client.get("/admin")
    assert resp_admin.status_code == 200
    assert resp_admin.text.startswith("<!DOCTYPE html>"), (
        "Leading whitespace before DOCTYPE on /admin"
    )
    assert '<meta name="theme-color"' in resp_admin.text.lower()
    _assert_versioned_static_assets(resp_admin.text, "/admin")
    assert (
        "?v=" in resp_admin.text
        and "admin.css?v=" in resp_admin.text
        and "admin.js?v=" in resp_admin.text
    )
    admin_out = tmp_path / "admin.html"
    admin_out.write_text(resp_admin.text, encoding="utf-8")
    written.append(str(admin_out))

    _run_html_validate(written)


def test_real_catalog_subjects_valid_html5(
    isolated_env: dict[str, Any], monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    real_subjects = BASE_DIR / "subjects"
    monkeypatch.setattr(cfg, "SUBJECTS_DIR", real_subjects)
    monkeypatch.setattr(subjects_mod, "SUBJECTS_DIR", real_subjects)

    app = create_app()
    routes = {
        "real_portal.html": "/",
        "real_num.html": "/predmet/num",
        "real_num_code.html": "/predmet/num/code",
        "real_num_teorie.html": "/predmet/num/teorie",
        "real_pas.html": "/predmet/pas",
        "real_pas_code.html": "/predmet/pas/code",
        "real_pas_teorie.html": "/predmet/pas/teorie",
        "real_tzi.html": "/predmet/tzi",
        "real_tzi_teorie.html": "/predmet/tzi/teorie",
        "real_tzi_automat.html": "/predmet/tzi/automat",
        "real_tzi_gramatika.html": "/predmet/tzi/gramatika",
    }
    written: list[str] = []
    with TestClient(app) as tc:
        for fname, route in routes.items():
            resp = tc.get(route)
            assert resp.status_code == 200, f"{route} returned {resp.status_code}"
            assert resp.text.startswith("<!DOCTYPE html>"), (
                f"Leading whitespace before DOCTYPE on {route}"
            )
            assert "obsidian" not in resp.text.lower()
            if fname != "real_tzi_automat.html":
                _assert_versioned_static_assets(resp.text, route)
                _assert_nav_rail_aria_current(resp.text, route, expected=1)
            # Note: M4 owns ui/templates/tzi_automat.html; keep engine.css check
            # scoped to M2/M5 pages until M4 lands.
            if fname in {
                "real_num.html",
                "real_num_code.html",
                "real_num_teorie.html",
                "real_pas.html",
                "real_pas_code.html",
                "real_pas_teorie.html",
                "real_tzi.html",
                "real_tzi_teorie.html",
                "real_tzi_gramatika.html",
            }:
                assert "/static/css/quizz.css?v=" in resp.text, (
                    f"Missing quizz.css?v= on {route}"
                )
                assert "engine.css" not in resp.text.lower(), (
                    f"Stale engine.css ref on {route}"
                )
            out = tmp_path / fname
            out.write_text(resp.text, encoding="utf-8")
            written.append(str(out))

        # Verify neutral sandbox SSR on /predmet/pas/code
        # (no NUM trapezoid / Faze 2 leakage)
        pas_code_html = (tmp_path / "real_pas_code.html").read_text(encoding="utf-8")
        assert "Faze 2" not in pas_code_html
        assert "trapezoid" not in pas_code_html
        assert "tab-strip-wrap" in pas_code_html

        # Verify official KI/NUM syllabus & dual R/Python sandbox non-leakage
        num_html = (tmp_path / "real_num.html").read_text(encoding="utf-8")
        assert "Všechny okruhy" in num_html
        assert 'data-filter-type="multi_step"' in num_html
        assert 'data-filter-type="generated"' in num_html
        for token in (
            "Praktický test",
            "Rombergova kvadratura",
            "Vicher, M.",
            "VONDRÁK, V.",
            "KUBEN, J.",
            "okruhy.pdf",
            "FINALNI_VERZE_CD.pdf",
            "nmFelcman.pdf",
            "NewtonHorner.pdf",
            "NUMER.PDF",
            "/predmet/num/teorie",
        ):
            assert token in num_html, f"Missing NUM syllabus content: {token}"

        # Verify NUM & PAS structured theory pages & PAS syllabus
        num_theory_html = (tmp_path / "real_num_teorie.html").read_text(
            encoding="utf-8"
        )
        for token in (
            "Katastrofické krácení",
            "Newtonova metoda tečen",
            "Steffensenova metoda",
            "Halleyova metoda",
            "Gaussova eliminační metoda",
            "Jacobiho metoda",
            "Gaussova–Seidelova metoda",
            "Jacobi vs. Gauss–Seidel",
            "Sylvestrovo kritérium",
            "Rungeho fenomén",
            "Gaussova kvadratura",
            "Rombergova kvadratura",
            "Runge–Kutta 4. řádu",
            "physics.ujep.cz/~jskvor/NME/skripta/",
            "/static/css/portal.css?v=",
        ):
            assert token in num_theory_html, f"Missing NUM theory content: {token}"

        pas_html = (tmp_path / "real_pas.html").read_text(encoding="utf-8")
        assert "Okruh I" in pas_html
        assert "Všechny okruhy" in pas_html
        assert 'data-filter-type="multi_step"' in pas_html
        assert 'data-filter-type="generated"' in pas_html
        assert "/predmet/pas/teorie" in pas_html

        pas_theory_html = (tmp_path / "real_pas_teorie.html").read_text(
            encoding="utf-8"
        )
        for token in (
            "Sturgesovo a Scottovo pravidlo",
            "Jádrový odhad hustoty",
            "Senzitivita, specificita a Bayesova věta",
            "Informační kritéria AIC a BIC",
            "Interval spolehlivosti",
            "Interpretační pasti p-hodnoty",
            "Analýza rozptylu (ANOVA)",
            "Bartlettův test",
            "Poměr šancí (Odds Ratio)",
            "Předpoklady lineární regrese",
        ):
            assert token in pas_theory_html, f"Missing PAS theory content: {token}"

        # Verify /api/{slug}/tools/theory endpoints and fixed 04d-odr bank loading
        r_num_theory = tc.get("/api/num/tools/theory")
        assert r_num_theory.status_code == 200
        assert r_num_theory.json()["total"] == 7

        r_pas_theory = tc.get("/api/pas/tools/theory")
        assert r_pas_theory.status_code == 200
        assert r_pas_theory.json()["total"] == 9

        r_pas_code = tc.get("/api/pas/questions?mode=practice&type=code_task&limit=50")
        assert r_pas_code.status_code == 200
        assert len(r_pas_code.json().get("questions", [])) == 9

        r_tzi_theory = tc.get("/api/tzi/tools/theory")
        assert r_tzi_theory.status_code == 200
        assert r_tzi_theory.json()["tool"] == "theory"
        assert r_tzi_theory.json()["total"] == 11

        r_tzi_formulas = tc.get("/api/tzi/tools/formulas")
        assert r_tzi_formulas.status_code == 200
        assert len(r_tzi_formulas.json().get("sections", [])) == 11

        # Verify /tzi shortcut redirect and fail-closed tool gating
        r_tzi_short = tc.get("/tzi", follow_redirects=False)
        assert r_tzi_short.status_code == 302
        assert r_tzi_short.headers["location"] == "/predmet/tzi"
        assert tc.get("/predmet/num/automat").status_code == 404
        assert tc.get("/predmet/num/gramatika").status_code == 404

        for route, mount_id, js_path, css_path in (
            (
                "/predmet/tzi/automat",
                'id="tzi-automat-app"',
                "/static/js/tools/tzi_automat.js",
                "/static/css/tzi_automat.css",
            ),
            (
                "/predmet/tzi/gramatika",
                'id="tzi-gramatika-app"',
                "/static/js/tools/tzi_gramatika.js",
                "/static/css/tzi_gramatika.css",
            ),
        ):
            r_tool = tc.get(route)
            assert r_tool.status_code == 200
            csp = r_tool.headers.get("content-security-policy", "")
            assert "require-trusted-types-for 'script'" in csp
            assert "trusted-types 'none'" in csp
            assert mount_id in r_tool.text
            assert js_path in r_tool.text
            assert css_path in r_tool.text
            assert "onclick=" not in r_tool.text.lower()
            assert 'style="' not in r_tool.text.lower()

        tzi_html = (tmp_path / "real_tzi.html").read_text(encoding="utf-8")
        for token in (
            "CHYTIL, M.",
            "BARILLA, J.",
            "KOPKA, J.",
            "Zásobníkové automaty",
            "Turingovy stroje",
            "/predmet/tzi/teorie",
            "/predmet/tzi/automat",
            "/predmet/tzi/gramatika",
        ):
            assert token in tzi_html, f"Missing TZI syllabus/tool content: {token}"
        assert "/predmet/tzi/code" not in tzi_html
        assert "KUŘIL" not in tzi_html.upper()
        assert "Všechny okruhy" in tzi_html
        assert "Otevřít plný Návrhář automatů" in tzi_html
        assert 'data-filter-type="input_exact"' in tzi_html
        assert 'data-filter-type="input_numeric"' not in tzi_html

        tzi_theory_html = (tmp_path / "real_tzi_teorie.html").read_text(
            encoding="utf-8"
        )
        for token in (
            "Hierarchie číselných oborů",
            "Druhy definic",
            "Strukturní indukce",
            "Hilbertův hotel",
            "Binární operace, monoid a grupa",
            "Nerodova věta",
            "Kleeneho věta",
            "Chomského hierarchie",
            "Zásobníkové automaty (PDA)",
            "bezprefixový",
            "Turingovy stroje",
            "Q − F",
            "Backusova–Naurova forma",
            "Jednoduchá LL(1)",
            "LR(0) gramatiky",
        ):
            assert token in tzi_theory_html, f"Missing TZI theory content: {token}"

        r_odr = tc.get("/api/num/questions?mode=practice&topic=04d-odr&limit=20")
        assert r_odr.status_code == 200
        assert len(r_odr.json().get("questions", [])) >= 1

        r_code_q = tc.get("/api/num/questions?mode=practice&type=code_task&limit=50")
        assert r_code_q.status_code == 200
        q_list = r_code_q.json().get("questions", [])
        assert len(q_list) == 27
        for item in q_list:
            assert "solution_code" not in item
            assert "hidden_tests" not in item
            langs = item.get("languages") or {}
            assert {"r", "python"} <= set(langs.keys())
            for variant in langs.values():
                assert "solution_code" not in variant
                assert "hidden_tests" not in variant
                assert variant.get("starter_code")
                assert len(variant.get("visible_tests") or []) >= 2

    _run_html_validate(written)
