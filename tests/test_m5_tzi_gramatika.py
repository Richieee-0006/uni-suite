"""Unit, static security/CSS, and SSR route tests for M5 (/predmet/tzi/gramatika)."""

from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from webapp import config as cfg
from webapp import subjects as subjects_mod
from webapp.main import create_app

BASE_DIR = Path(__file__).resolve().parent.parent
JS_PATH = BASE_DIR / "ui" / "public" / "js" / "tools" / "tzi_gramatika.js"
CSS_PATH = BASE_DIR / "ui" / "public" / "css" / "tzi_gramatika.css"
HTML_PATH = BASE_DIR / "ui" / "templates" / "tzi_gramatika.html"


def _run_node(script: str) -> dict[str, Any]:
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed in environment")
    proc = subprocess.run(  # noqa: S603
        [node, "-e", script],
        cwd=BASE_DIR,
        capture_output=True,
        text=True,
        timeout=30,
        shell=False,
    )
    assert proc.returncode == 0, f"node failed:\nSTDOUT:\n{proc.stdout}\nSTDERR:\n{proc.stderr}"
    return json.loads(proc.stdout)


def test_js_syntax_valid() -> None:
    node = shutil.which("node")
    if not node:
        pytest.skip("node not installed in environment")
    proc = subprocess.run(  # noqa: S603
        [node, "--check", str(JS_PATH)],
        cwd=BASE_DIR,
        capture_output=True,
        text=True,
        timeout=15,
        shell=False,
    )
    assert proc.returncode == 0, proc.stderr


def test_grm05_unit_rule_classification_and_chytil_core() -> None:
    data = _run_node(
        """
        const grm = require('./ui/public/js/tools/tzi_gramatika.js');

        const unitCycle = grm.classifyGrammar(grm.parseGrammar('S -> A | a\\nA -> S | b'));
        const finiteOnly = grm.classifyGrammar(grm.parseGrammar('S -> a | b | ε'));

        const exprPreset = grm.PRESETS.find((p) => p.id === 'cfg-expr');
        const exprGrammar = grm.parseGrammar(exprPreset.rulesText);
        const exprCls = grm.classifyGrammar(exprGrammar);
        const exprLeft = grm.deriveWord(exprGrammar, 'a*(a+a)', 'left', exprCls);
        const exprRight = grm.deriveWord(exprGrammar, 'a*(a+a)', 'right', exprCls);
        const npda = grm.buildNpdaSpec(exprGrammar, exprCls);
        const bnf = grm.buildBnfAndEbnf(exprGrammar, exprCls);

        const csgPreset = grm.PRESETS.find((p) => p.id === 'csg-abc');
        const csgGrammar = grm.parseGrammar(csgPreset.rulesText);
        const csgCls = grm.classifyGrammar(csgGrammar);
        const csgDerive = grm.deriveWord(csgGrammar, 'aabbcc', 'left', csgCls);

        const presetsOk = grm.PRESETS.every((p) => {
          const g = grm.parseGrammar(p.rulesText);
          const c = grm.classifyGrammar(g);
          const d = grm.deriveWord(g, p.defaultWord, 'left', c);
          return g.valid && c.valid && d.status === 'accepted';
        });

        console.log(JSON.stringify({
          unitCycle: {
            code: unitCycle.code,
            variant: unitCycle.variant,
            notes: unitCycle.ruleDetails.map((r) => [r.ruleText, r.note]),
          },
          finiteOnly: {
            code: finiteOnly.code,
            variant: finiteOnly.variant,
            notes: finiteOnly.ruleDetails.map((r) => [r.ruleText, r.note]),
          },
          exprLeftParse: exprLeft.leftParse,
          exprRightParse: exprRight.rightParse,
          npdaApplicable: npda.applicable,
          npdaTuple: npda.tupleText,
          npdaExpandCount: npda.expandRows.length,
          npdaMatchCount: npda.matchRows.length,
          bnfApplicable: bnf.applicable,
          bnfHasAngle: bnf.bnf.includes('<E> ::=') && bnf.ebnf.includes('{'),
          csgIsCfg: csgDerive.isCfg,
          csgStepsLen: csgDerive.steps.length,
          presetsOk,
        }));
        """
    )

    assert data["unitCycle"]["code"] == "L₃"
    assert data["unitCycle"]["variant"] == "Lineární (s jednotkovými pravidly)"
    assert data["unitCycle"]["variant"] != "Konečný / bez rekurze"
    unit_notes = dict(data["unitCycle"]["notes"])
    assert unit_notes["S → A"] == "Jednoduché pravidlo X → Y (L₃ pravá i levá)."
    assert unit_notes["A → S"] == "Jednoduché pravidlo X → Y (L₃ pravá i levá)."
    assert unit_notes["S → a"] == "Pouze terminály (L₃ pravá i levá)."

    assert data["finiteOnly"]["code"] == "L₃"
    assert data["finiteOnly"]["variant"] == "Konečný / bez rekurze"
    finite_notes = dict(data["finiteOnly"]["notes"])
    assert finite_notes["S → a"] == "Pouze terminály (L₃ pravá i levá)."
    assert finite_notes["S → ε"] == "ε-pravidlo (terminální)."

    assert data["exprLeftParse"] == [2, 3, 4, 6, 5, 1, 2, 4, 6, 4, 6]
    assert data["exprRightParse"] == [6, 4, 6, 4, 2, 6, 4, 1, 5, 3, 2]
    assert data["npdaApplicable"] is True
    assert data["npdaTuple"].startswith("M = ({q},")
    assert data["npdaExpandCount"] == 3
    assert data["npdaMatchCount"] == 5
    assert data["bnfApplicable"] is True
    assert data["bnfHasAngle"] is True
    assert data["csgIsCfg"] is False
    assert data["csgStepsLen"] > 0
    assert data["presetsOk"] is True


def test_grm10_latex_tokenizer_and_multichar_lhs() -> None:
    data = _run_node(
        """
        const grm = require('./ui/public/js/tools/tzi_gramatika.js');
        const katex = require('./ui/public/vendor/katex/katex.min.js');

        const texG = grm.parseGrammar('S -> "\\\\" | "^" | "_" | "~" | "{" | "}" | "%" | "#" | "&" | "$" | a\\n<x_y> -> b\\n<a\\\\b^c~d> -> e');
        const tex = grm.buildLatexExport(texG);
        const katexPreview = katex.renderToString(tex.mathPreview, {
          displayMode: true,
          throwOnError: true,
          output: 'mathml',
        });
        const katexFull = katex.renderToString(tex.full, {
          displayMode: true,
          throwOnError: true,
          output: 'mathml',
        });

        const kwG = grm.parseGrammar('S -> "eps" | "epsilon" | "lambda" | a');
        const tokEps = grm.tokenizeWord('eps', kwG);
        const tokEpsilon = grm.tokenizeWord('epsilon', kwG);
        const tokLambda = grm.tokenizeWord('lambda', kwG);

        const lOnlyG = grm.parseGrammar('S -> l | a | ε');
        const eOnlyG = grm.parseGrammar('S -> e | a | ε');
        const epsLettersG = grm.parseGrammar('S -> e p s | a');

        const s1G = grm.parseGrammar('S1 -> a S1 | a');
        const s1Cls = grm.classifyGrammar(s1G);

        const abG = grm.parseGrammar('AB -> c');
        const abCls = grm.classifyGrammar(abG);

        console.log(JSON.stringify({
          latexFull: tex.full,
          katexPreviewHasMath: katexPreview.includes('<math'),
          katexFullHasMath: katexFull.includes('<math'),
          tokEps,
          tokEpsilon,
          tokLambda,
          lOnlyEps: grm.tokenizeWord('eps', lOnlyG),
          lOnlyLambda: grm.tokenizeWord('lambda', lOnlyG),
          eOnlyEpsilon: grm.tokenizeWord('epsilon', eOnlyG),
          epsLetters: grm.tokenizeWord('eps', epsLettersG),
          s1Nt: s1G.nonterminals,
          s1Term: s1G.terminals,
          s1Code: s1Cls.code,
          abNt: abG.nonterminals,
          abLhs: abG.rules[0].lhs,
          abCode: abCls.code,
          spaceExprPlus: grm.needsTokenSpace('<expr>', '+'),
          spaceAB: grm.needsTokenSpace('a', 'b'),
        }));
        """
    )

    latex = data["latexFull"]
    assert "\\text{\\textbackslash}" in latex
    assert "\\text{\\^{}}" in latex
    assert "\\_" in latex
    assert "\\text{\\~{}}" in latex
    assert "\\langle \\text{x\\_y} \\rangle" in latex
    assert data["katexPreviewHasMath"] is True
    assert data["katexFullHasMath"] is True

    assert data["tokEps"] == {"tokens": ["eps"], "unknown": []}
    assert data["tokEpsilon"] == {"tokens": ["epsilon"], "unknown": []}
    assert data["tokLambda"] == {"tokens": ["lambda"], "unknown": []}
    assert data["lOnlyEps"] == {"tokens": [], "unknown": []}
    assert data["lOnlyLambda"] == {"tokens": [], "unknown": []}
    assert data["eOnlyEpsilon"] == {"tokens": [], "unknown": []}
    assert data["epsLetters"] == {"tokens": ["e", "p", "s"], "unknown": []}

    assert data["s1Nt"] == ["S1"]
    assert data["s1Term"] == ["a"]
    assert data["s1Code"] == "L₃"

    assert data["abNt"] == ["A", "B"]
    assert data["abLhs"] == ["A", "B"]
    assert data["abCode"] == "L₀"

    assert data["spaceExprPlus"] is True
    assert data["spaceAB"] is False


def test_l0_l1_epsilon_derivation_and_s_eps_rule_tag() -> None:
    data = _run_node(
        """
        const grm = require('./ui/public/js/tools/tzi_gramatika.js');

        const g0 = grm.parseGrammar('S -> A\\nA x -> y\\nA -> ε');
        const c0 = grm.classifyGrammar(g0);
        const d0 = grm.deriveWord(g0, '', 'left', c0);

        const g1 = grm.parseGrammar('S -> ε | A\\nA B -> a b');
        const c1 = grm.classifyGrammar(g1);
        const d1 = grm.deriveWord(g1, '', 'left', c1);

        const g0Viol = grm.parseGrammar('S -> a S B | ε\\na B -> a b\\nb B -> b b');
        const c0Viol = grm.classifyGrammar(g0Viol);

        const g3CfgEps = grm.parseGrammar('S -> a S | ε');
        const c3CfgEps = grm.classifyGrammar(g3CfgEps);

        console.log(JSON.stringify({
          d0Status: d0.status,
          d0Steps: d0.steps.map((s) => s.ruleText),
          c1Code: c1.code,
          d1Status: d1.status,
          d1Steps: d1.steps.map((s) => s.ruleText),
          violCode: c0Viol.code,
          violEpsDetail: c0Viol.ruleDetails.find((r) => r.ruleText === 'S → ε'),
          cfgEpsCode: c3CfgEps.code,
          cfgEpsDetail: c3CfgEps.ruleDetails.find((r) => r.ruleText === 'S → ε'),
        }));
        """
    )

    assert data["d0Status"] == "accepted"
    assert data["d0Steps"] == ["S → A", "A → ε"]
    assert data["c1Code"] == "L₁"
    assert data["d1Status"] == "accepted"
    assert data["d1Steps"] == ["S → ε"]
    assert data["violCode"] == "L₀"
    assert data["violEpsDetail"]["tag"] == "L₀"
    assert "porušuje výjimku L₁" in data["violEpsDetail"]["note"]
    assert data["cfgEpsCode"] == "L₃"
    assert data["cfgEpsDetail"]["tag"] == "L₃"


def test_dom_behaviors_grm06_grm07_grm08_grm09_grm10d() -> None:
    """Exercise mountGrammarDesigner in Node with a minimal DOM harness."""
    data = _run_node(
        """
        const makeNode = (tag, ns) => {
          const attrs = new Map();
          const listeners = new Map();
          const node = {
            tagName: String(tag).toUpperCase(),
            namespaceURI: ns || null,
            children: [],
            parentNode: null,
            _textContent: '',
            value: '',
            hidden: false,
            disabled: false,
            className: '',
            id: '',
            get textContent() {
              if (this.children.length === 0) return this._textContent;
              return this._textContent + this.children.map((c) => c.textContent).join('');
            },
            set textContent(v) {
              this.children = [];
              this._textContent = String(v == null ? '' : v);
            },
            appendChild(child) {
              if (child && child.isFragment) {
                for (const c of child.children) this.appendChild(c);
                child.children = [];
                return child;
              }
              child.parentNode = this;
              this.children.push(child);
              return child;
            },
            setAttribute(k, v) {
              attrs.set(k, String(v));
              if (k === 'id') this.id = String(v);
              if (k === 'class') this.className = String(v);
            },
            getAttribute(k) {
              if (k === 'id' && this.id) return this.id;
              if (k === 'class' && this.className) return this.className;
              return attrs.has(k) ? attrs.get(k) : null;
            },
            removeAttribute(k) {
              attrs.delete(k);
            },
            addEventListener(type, fn) {
              if (!listeners.has(type)) listeners.set(type, []);
              listeners.get(type).push(fn);
            },
            dispatchEvent(evt) {
              const e = evt || {};
              e.target = e.target || this;
              e.preventDefault = e.preventDefault || (() => { e.defaultPrevented = true; });
              e.stopImmediatePropagation = e.stopImmediatePropagation || (() => {});
              for (const fn of listeners.get(e.type) || []) fn(e);
            },
            focus() {
              global.document.activeElement = this;
            },
            setSelectionRange() {},
            classList: {
              add(...cls) {
                const set = new Set((node.className || '').split(/\\s+/).filter(Boolean));
                cls.forEach((c) => set.add(c));
                node.className = Array.from(set).join(' ');
              },
            },
          };
          return node;
        };

        const findAll = (root, pred, out = []) => {
          if (!root) return out;
          if (pred(root)) out.push(root);
          for (const c of root.children || []) findAll(c, pred, out);
          return out;
        };

        const root = makeNode('div');
        global.document = {
          readyState: 'complete',
          activeElement: null,
          listeners: new Map(),
          createElement: (tag) => makeNode(tag, null),
          createElementNS: (ns, tag) => makeNode(tag, ns),
          createTextNode: (t) => ({ tagName: '#TEXT', children: [], textContent: String(t) }),
          createDocumentFragment: () => ({
            isFragment: true,
            children: [],
            appendChild(c) { this.children.push(c); return c; },
          }),
          getElementById: (id) => (id === 'tzi-gramatika-app' ? root : null),
          querySelector: () => null,
          addEventListener(type, fn) {
            if (!this.listeners.has(type)) this.listeners.set(type, []);
            this.listeners.get(type).push(fn);
          },
        };
        global.window = {
          setInterval: () => 1,
          clearInterval: () => {},
          UniSuite: {
            dom: {
              el(tag, attrs, ...children) {
                const node = makeNode(tag);
                if (attrs) {
                  for (const [k, v] of Object.entries(attrs)) {
                    if (k === 'className') node.className = v;
                    else if (k.startsWith('on') && typeof v === 'function') {
                      node.addEventListener(k.slice(2).toLowerCase(), v);
                    } else if (k === 'hidden' || k === 'disabled') {
                      node[k] = Boolean(v);
                    } else if (k === 'value') {
                      node.value = String(v);
                    } else {
                      node.setAttribute(k, v);
                    }
                  }
                }
                for (const c of children) {
                  if (c == null) continue;
                  node.appendChild(typeof c === 'string' ? global.document.createTextNode(c) : c);
                }
                return node;
              },
              clear(node) { node.children = []; node._textContent = ''; },
              announce() {},
              isEditableTarget: () => false,
            },
          },
        };

        const grm = require('./ui/public/js/tools/tzi_gramatika.js');

        // 1. GRM-06: Rows mode delete all -> 0 rows; clearing lhs + adding row keeps in-progress row
        const buttons = () => findAll(root, (n) => n.tagName === 'BUTTON');
        const rowsTab = buttons().find((b) => b.textContent === 'Řádky');
        rowsTab.dispatchEvent({ type: 'click' });
        let rowCountBefore = findAll(root, (n) => n.className === 'grm-rule-row').length;

        // Clear lhs of first row, then click "+ Přidat řádek pravidla"
        let firstLhs = findAll(root, (n) => n.className === 'grm-rule-row')[0].children[1];
        firstLhs.value = '';
        firstLhs.dispatchEvent({ type: 'input' });
        const addBtn = buttons().find((b) => b.textContent === '+ Přidat řádek pravidla');
        addBtn.dispatchEvent({ type: 'click' });
        const rowsAfterAdd = findAll(root, (n) => n.className === 'grm-rule-row');
        const firstLhsPreserved = rowsAfterAdd[0].children[1].value;

        // Delete all rows one by one
        while (true) {
          const delBtns = findAll(root, (n) => n.tagName === 'BUTTON' && n.getAttribute && (n.getAttribute('aria-label') || '').startsWith('Odebrat řádek'));
          if (delBtns.length === 0) break;
          delBtns[0].dispatchEvent({ type: 'click' });
        }
        const rowsAfterDeleteAll = findAll(root, (n) => n.className === 'grm-rule-row').length;
        const rulesTextareaValue = findAll(root, (n) => n.id === 'grm-rules-input')[0].value;

        // 1b. GRM-06: #-prefixed rule preserved when switching to Řádky on errored grammar
        const textTab = buttons().find((b) => b.textContent === 'Text');
        textTab.dispatchEvent({ type: 'click' });
        const ta = findAll(root, (n) => n.id === 'grm-rules-input')[0];
        ta.value = '#S -> a\\nbad line';
        ta.dispatchEvent({ type: 'input' });
        rowsTab.dispatchEvent({ type: 'click' });
        const hashRowsCount = findAll(root, (n) => n.className === 'grm-rule-row').length;
        const hashFirstLhs = findAll(root, (n) => n.className === 'grm-rule-row')[0].children[1].value;

        // 2. GRM-07: highlighted sentential form keeps spaces around <expr>
        textTab.dispatchEvent({ type: 'click' });
        const wordField = findAll(root, (n) => n.id === 'grm-word-input')[0];
        const simForm = findAll(root, (n) => n.tagName === 'FORM')[0];
        ta.value = 'S -> a <expr> b\\n<expr> -> "mid"';
        ta.dispatchEvent({ type: 'input' });
        wordField.value = 'a mid b';
        simForm.dispatchEvent({ type: 'submit' });
        const stepForms = findAll(root, (n) => n.className === 'grm-step-form').map((n) => n.textContent);

        // 3. GRM-08 & GRM-09: L0/L1 grammar with long token + erasure at end of form
        ta.value = 'S -> <very_long_nonterminal_name> B\\n<very_long_nonterminal_name> -> "tok_long"\\nB -> ε\\nA B -> "tok_long"';
        ta.dispatchEvent({ type: 'input' });
        wordField.value = 'tok_long';
        simForm.dispatchEvent({ type: 'submit' });
        const dirLeft = buttons().find((b) => b.textContent === 'Levá derivace');
        const dirRight = buttons().find((b) => b.textContent === 'Pravá derivace');
        const verdictMeta = findAll(root, (n) => n.className === 'grm-verdict-meta')[0].textContent;
        const dagRects = findAll(root, (n) => n.tagName === 'RECT');
        const maxRectWidth = Math.max(...dagRects.map((r) => Number(r.getAttribute('width'))));
        const dagTitles = findAll(root, (n) => n.tagName === 'TITLE').map((t) => t.textContent);
        const dagPaths = findAll(root, (n) => n.tagName === 'PATH').map((p) => p.getAttribute('d'));

        // 4. GRM-10d: tablist roving tabindex + ArrowRight / ArrowLeft / Home / End
        const tablist = findAll(root, (n) => n.getAttribute && n.getAttribute('role') === 'tablist')[0];
        const tabIds = () => tablist.children.map((t) => ({
          id: t.id,
          sel: t.getAttribute('aria-selected'),
          tabindex: t.getAttribute('tabindex'),
        }));
        const beforeTabs = tabIds();
        tablist.dispatchEvent({ type: 'keydown', key: 'ArrowRight' });
        const afterRight = tabIds();
        const focusedAfterRight = global.document.activeElement && global.document.activeElement.id;
        tablist.dispatchEvent({ type: 'keydown', key: 'End' });
        const afterEnd = tabIds();
        tablist.dispatchEvent({ type: 'keydown', key: 'Home' });
        const afterHome = tabIds();

        console.log(JSON.stringify({
          rowCountBefore,
          rowsAfterAddCount: rowsAfterAdd.length,
          firstLhsPreserved,
          rowsAfterDeleteAll,
          rulesTextareaValue,
          hashRowsCount,
          hashFirstLhs,
          stepForms,
          dirLeftDisabled: dirLeft.disabled,
          dirRightDisabled: dirRight.disabled,
          verdictMeta,
          maxRectWidth,
          dagTitles,
          dagPathsCount: dagPaths.length,
          dagHasNaN: dagPaths.some((d) => d.includes('NaN') || d.includes('undefined')),
          beforeTabs,
          afterRight,
          focusedAfterRight,
          afterEnd,
          afterHome,
        }));
        """
    )

    assert data["rowCountBefore"] == 3
    assert data["rowsAfterAddCount"] == 4
    assert data["firstLhsPreserved"] == ""
    assert data["rowsAfterDeleteAll"] == 0
    assert data["rulesTextareaValue"] == ""
    assert data["hashRowsCount"] == 2
    assert data["hashFirstLhs"] == "#S"

    assert any("a <expr> b" in s for s in data["stepForms"])
    assert any("a mid b" in s for s in data["stepForms"])

    assert data["dirLeftDisabled"] is True
    assert data["dirRightDisabled"] is True
    assert data["verdictMeta"].startswith("Odvození (nejkratší cesta)")
    assert data["maxRectWidth"] > 32
    assert len(data["dagTitles"]) >= 1
    assert data["dagPathsCount"] >= 2
    assert data["dagHasNaN"] is False

    assert data["beforeTabs"][0]["tabindex"] == "0"
    assert data["beforeTabs"][1]["tabindex"] == "-1"
    assert data["afterRight"][1]["sel"] == "true"
    assert data["afterRight"][1]["tabindex"] == "0"
    assert data["afterRight"][0]["tabindex"] == "-1"
    assert data["focusedAfterRight"] == "grm-tab-bnf"
    assert data["afterEnd"][2]["sel"] == "true"
    assert data["afterHome"][0]["sel"] == "true"


def test_strict_csp_and_zero_attribution() -> None:
    js_src = JS_PATH.read_text(encoding="utf-8")
    html_src = HTML_PATH.read_text(encoding="utf-8")
    css_src = CSS_PATH.read_text(encoding="utf-8")

    # Strip JS comments before scanning for forbidden DOM/eval sinks
    js_no_comments = re.sub(r"//.*?$|/\*.*?\*/", "", js_src, flags=re.MULTILINE | re.DOTALL)
    forbidden_js = [
        r"\binnerHTML\b",
        r"\bouterHTML\b",
        r"\binsertAdjacentHTML\b",
        r"document\.write\b",
        r"\.style\.",
        r"""setAttribute\s*\(\s*['"]style['"]""",
        r"\beval\s*\(",
        r"\bnew\s+Function\b",
    ]
    for pat in forbidden_js:
        assert not re.search(pat, js_no_comments), f"Forbidden CSP pattern {pat} in tzi_gramatika.js"

    assert "onclick=" not in html_src.lower()
    assert 'style="' not in html_src.lower()

    for attr in ("TheKrewApp", "KI-NUM", "KMA-PAS"):
        assert attr not in js_src
        assert attr not in html_src
        assert attr not in css_src


def test_css_rules_grm01_through_grm04() -> None:
    css = CSS_PATH.read_text(encoding="utf-8")

    # GRM-01 coarse targets
    assert "@media (pointer: coarse)" in css
    coarse_block = css.split("@media (pointer: coarse)")[1].split("@media")[0]
    for sel in (
        ".grm-start-select",
        ".grm-sample-chip",
        ".grm-step-btn",
        ".tzi-gramatika-app .tab-pill",
        ".tzi-gramatika-app .btn-sm",
        ".grm-insert-group .btn-sm",
        ".grm-playback-controls .btn-sm",
        ".grm-rule-row .btn-sm",
    ):
        assert sel in coarse_block, f"Missing {sel} in @media (pointer: coarse)"
    assert "var(--target-size)" in coarse_block

    # GRM-02: removed arbitrary 0.1875rem, 0.45rem, 0.2rem, 1.875rem literals
    for bad in ("0.1875rem", "0.45rem", "0.2rem", "1.875rem"):
        assert bad not in css, f"Non-4px literal {bad} still present in tzi_gramatika.css"
    assert not re.search(r"font-size:\s*[0-9]+px", css), "Raw px font-size found in tzi_gramatika.css"
    assert not re.search(r"#[0-9a-fA-F]{3,8}\b", css), "Hardcoded hex literal found"
    assert not re.search(r"\brgba?\s*\(", css), "Hardcoded rgb/rgba literal found"

    # GRM-03: hover & forced-colors
    assert "@media (hover: hover)" in css
    hover_block = css.split("@media (hover: hover)")[1].split("@media")[0]
    assert ".grm-sample-chip:hover" in hover_block
    assert ".grm-step-btn:hover" in hover_block
    assert "@media (hover: none)" in css
    assert ".grm-playback-status kbd" in css.split("@media (hover: none)")[1]
    assert "@media (forced-colors: active)" in css
    fc_block = css.split("@media (forced-colors: active)")[1]
    assert ".grm-step-btn[aria-current=\"step\"]" in fc_block
    assert ".grm-svg-node-nt-active" in fc_block
    assert "fill: Canvas;" in fc_block
    assert "stroke: Highlight;" in fc_block

    # GRM-04 & R2-12: responsive grids & containment
    assert "@media (width <= 64rem)" in css
    w64 = css.split("@media (width <= 64rem)")[1].split("@media")[0]
    assert w64.count("minmax(0, 1fr)") >= 2
    assert "@media (width <= 40rem)" in css
    w40 = css.split("@media (width <= 40rem)")[1].split("@media")[0]
    assert "overflow-wrap: anywhere;" in w40
    assert "white-space: normal;" in w40
    assert ".grm-type-badge" in w40
    assert ".grm-meta-chip" in w40
    assert "max-inline-size: 100%;" in w40

    # Mobile containment for sample chips and verdict banner
    for sel in (".grm-sample-chip", ".grm-verdict-main", ".grm-verdict-meta"):
        m = re.search(rf"{re.escape(sel)}\s*\{{([^}}]*)\}}", css)
        assert m is not None, f"Missing CSS rule for {sel}"
        block = m.group(1)
        assert "max-inline-size: 100%;" in block, f"Missing max-inline-size: 100%; in {sel}"
        assert "overflow-wrap: anywhere;" in block, f"Missing overflow-wrap: anywhere; in {sel}"
    for sel in (".grm-samples-list", ".grm-verdict", ".grm-steps-list"):
        m = re.search(rf"{re.escape(sel)}\s*\{{([^}}]*)\}}", css)
        assert m is not None, f"Missing CSS rule for {sel}"
        block = m.group(1)
        assert "min-inline-size: 0;" in block, f"Missing min-inline-size: 0; in {sel}"
        assert "max-inline-size: 100%;" in block, f"Missing max-inline-size: 100%; in {sel}"


def test_gramatika_route_http_200_and_headers(
    monkeypatch: pytest.MonkeyPatch, isolated_env: dict[str, Any]
) -> None:
    real_subjects = BASE_DIR / "subjects"
    monkeypatch.setattr(cfg, "SUBJECTS_DIR", real_subjects)
    monkeypatch.setattr(subjects_mod, "SUBJECTS_DIR", real_subjects)

    app = create_app()
    with TestClient(app) as tc:
        resp = tc.get("/predmet/tzi/gramatika")
        assert resp.status_code == 200
        csp = resp.headers.get("content-security-policy", "")
        assert "require-trusted-types-for 'script'" in csp
        assert "trusted-types 'none'" in csp

        html = resp.text
        assert "/static/css/quizz.css?v=" in html
        assert "/static/css/tzi_gramatika.css?v=" in html
        assert "/static/js/tools/tzi_gramatika.js?v=" in html
        assert 'data-open-scratchpad' in html
        assert 'id="tzi-gramatika-app"' in html

        rail = re.search(r'<aside id="nav-rail"[^>]*>.*?</aside>', html, re.DOTALL)
        assert rail is not None
        assert rail.group(0).count('aria-current="page"') == 1
