/**
 * Interactive Formal Grammar Designer (Návrhář gramatik) — TZI /predmet/tzi/gramatika.
 * Aligned with Barilla / Chytil notation G = (Π, Σ, S, P).
 * Strict CSP / Trusted Types compliant: ZERO innerHTML, ZERO inline style=, ZERO eval.
 */
(() => {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";
  const EPSILON = "ε";

  const PRESETS = Object.freeze([
    {
      id: "reg-ab",
      label: "L₃ · (a|b)*ab",
      title: "Regulární gramatika (Typ 3, pravolineární)",
      description: "Jazyk všech slov nad {a, b} končících podřetězcem ab.",
      rulesText: "S -> aS | bS | aA\nA -> b",
      defaultWord: "baab",
    },
    {
      id: "cfg-0n1n",
      label: "L₂ · 0ⁿ1ⁿ",
      title: "Bezkontextová gramatika (Typ 2)",
      description: "Klasický neregulární bezkontextový jazyk L = {0ⁿ1ⁿ | n ≥ 1}.",
      rulesText: "S -> 0S1 | 01",
      defaultWord: "000111",
    },
    {
      id: "cfg-expr",
      label: "L₂ · Výrazy a*(a+a)",
      title: "Aritmetické výrazy (Chytil — levá rekurze)",
      description: "Jednoznačná gramatika výrazů s prioritou * před + pro levý a pravý rozbor slova a*(a+a).",
      rulesText: "E -> E+T | T\nT -> T*F | F\nF -> (E) | a",
      defaultWord: "a*(a+a)",
    },
    {
      id: "cfg-pal",
      label: "L₂ · Palindromy",
      title: "Palindromy nad {a, b} (Typ 2 s ε-pravidlem)",
      description: "Všechny palindromy sudé i liché délky včetně prázdného slova ε.",
      rulesText: "S -> aSa | bSb | a | b | ε",
      defaultWord: "abba",
    },
    {
      id: "csg-abc",
      label: "L₁ · aⁿbⁿcⁿ",
      title: "Kontextová gramatika (Typ 1)",
      description: "Kanonický nebezkontextový jazyk L = {aⁿbⁿcⁿ | n ≥ 1} s nezkracujícími pravidly.",
      rulesText: "S -> aSBC | aBC\nCB -> BC\naB -> ab\nbB -> bb\nbC -> bc\ncC -> cc",
      defaultWord: "aabbcc",
    },
    {
      id: "type0-short",
      label: "L₀ · Zkracující",
      title: "Obecná gramatika (Typ 0)",
      description: "Obsahuje zkracující pravidlo aAb → c porušující |α| ≤ |β| (generuje {aⁿcbⁿ | n ≥ 0}).",
      rulesText: "S -> aSb | aAb\naAb -> c",
      defaultWord: "acb",
    },
  ]);

  const EPS_ALIASES = new Set(["ε", "λ", "eps", "epsilon", "lambda"]);

  function isAngleNonterminal(tok) {
    return tok.length >= 3 && tok.startsWith("<") && tok.endsWith(">");
  }

  function isDefaultNonterminal(tok) {
    if (!tok) return false;
    if (isAngleNonterminal(tok)) return true;
    return /^[A-Z](?:_[0-9A-Za-z]+|'+)?$/.test(tok);
  }

  function needsTokenSpace(prev, tok) {
    if (!prev || !tok) return false;
    return (
      tok.length > 1 ||
      prev.length > 1 ||
      isAngleNonterminal(tok) ||
      isAngleNonterminal(prev)
    );
  }

  function formatTokens(tokens) {
    if (!tokens || tokens.length === 0) return EPSILON;
    let out = "";
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      const prev = i > 0 ? tokens[i - 1] : "";
      out += (i > 0 && needsTokenSpace(prev, tok) ? " " : "") + tok;
    }
    return out;
  }

  function tokenizeSide(raw, extraNonterminals) {
    const trimmed = String(raw || "").trim();
    if (!trimmed || EPS_ALIASES.has(trimmed.toLowerCase()) || trimmed === EPSILON || trimmed === "λ") {
      return [];
    }

    const tokens = [];
    let i = 0;
    const len = trimmed.length;
    const sortedExtras = Array.from(extraNonterminals || []).sort((a, b) => b.length - a.length);

    while (i < len) {
      const ch = trimmed[i];
      if (/\s/.test(ch)) {
        i += 1;
        continue;
      }

      if (ch === EPSILON || ch === "λ") {
        i += 1;
        continue;
      }

      // Angle-bracket nonterminal <expr>
      if (ch === "<") {
        const closeIdx = trimmed.indexOf(">", i + 1);
        if (closeIdx > i + 1) {
          tokens.push(trimmed.slice(i, closeIdx + 1));
          i = closeIdx + 1;
          continue;
        }
      }

      // Quoted multi-char terminal "..." or '...'
      if (ch === '"' || ch === "'") {
        const closeIdx = trimmed.indexOf(ch, i + 1);
        if (closeIdx > i + 1) {
          tokens.push(trimmed.slice(i + 1, closeIdx));
          i = closeIdx + 1;
          continue;
        }
      }

      // Standalone whitespace-bounded epsilon word (eps / epsilon / lambda)
      const rest = trimmed.slice(i);
      const wordMatch = /^(epsilon|lambda|eps)(?=\s|$)/i.exec(rest);
      if (wordMatch && (i === 0 || /\s/.test(trimmed[i - 1]))) {
        i += wordMatch[1].length;
        continue;
      }

      // Declared multi-char nonterminals (e.g. Expr, Term, A1 when alone on LHS)
      let matchedExtra = "";
      for (const nt of sortedExtras) {
        if (nt.length > 1 && trimmed.startsWith(nt, i)) {
          matchedExtra = nt;
          break;
        }
      }
      if (matchedExtra) {
        tokens.push(matchedExtra);
        i += matchedExtra.length;
        continue;
      }

      // Standard nonterminal: uppercase letter + optional _sub or primes (e.g. S, S', A_1)
      const ntMatch = /^[A-Z](?:_[0-9A-Za-z]+|'+)?/.exec(rest);
      if (ntMatch) {
        tokens.push(ntMatch[0]);
        i += ntMatch[0].length;
        continue;
      }

      // Single terminal character
      tokens.push(ch);
      i += 1;
    }

    return tokens;
  }

  function parseGrammar(text, explicitStart) {
    const rawLines = String(text || "").split(/\r?\n/);
    const cleanedEntries = [];
    const errors = [];
    const extraNonterminals = new Set();

    // Pass 1: split arrow lines and detect explicit multi-char nonterminals on single-word LHS
    for (let idx = 0; idx < rawLines.length; idx += 1) {
      const lineNo = idx + 1;
      let line = rawLines[idx];
      const commentIdx = line.indexOf("//");
      if (commentIdx >= 0) {
        line = line.slice(0, commentIdx);
      }
      line = line.trim();
      if (!line) continue;

      // Strip optional lecture rule numbers: "(1) S -> a", "1. S -> a", "1) S -> a"
      line = line.replace(/^(?:\(\d+\)|\d+[.)])\s+/, "");

      const arrowMatch = /(\s*(?:->|→|::=)\s*)/.exec(line);
      if (!arrowMatch) {
        errors.push(`Řádek ${lineNo}: chybí přepisovací šipka (->, → nebo ::=).`);
        continue;
      }

      const lhsRaw = line.slice(0, arrowMatch.index).trim();
      const rhsRaw = line.slice(arrowMatch.index + arrowMatch[0].length);
      if (!lhsRaw) {
        errors.push(`Řádek ${lineNo}: prázdná levá strana pravidla.`);
        continue;
      }

      if (/^[A-Z][a-z0-9][A-Za-z0-9_']*$/.test(lhsRaw)) {
        extraNonterminals.add(lhsRaw);
      }
      cleanedEntries.push({ lineNo, lhsRaw, rhsRaw });
    }

    const isNonterminal = (tok) => isDefaultNonterminal(tok) || extraNonterminals.has(tok);

    const rules = [];
    const nonterminalsOrder = [];
    const nonterminalsSet = new Set();
    const terminalsOrder = [];
    const terminalsSet = new Set();
    const groupedRows = [];

    const registerSymbol = (tok) => {
      if (isNonterminal(tok)) {
        if (!nonterminalsSet.has(tok)) {
          nonterminalsSet.add(tok);
          nonterminalsOrder.push(tok);
        }
      } else if (!terminalsSet.has(tok)) {
        terminalsSet.add(tok);
        terminalsOrder.push(tok);
      }
    };

    for (const entry of cleanedEntries) {
      const lhsTokens = tokenizeSide(entry.lhsRaw, extraNonterminals);
      if (lhsTokens.length === 0) {
        errors.push(`Řádek ${entry.lineNo}: levá strana pravidla nesmí být prázdná (ε).`);
        continue;
      }
      if (!lhsTokens.some((tok) => isNonterminal(tok))) {
        errors.push(
          `Řádek ${entry.lineNo}: levá strana „${formatTokens(lhsTokens)}“ neobsahuje žádný neterminál (α musí obsahovat alespoň jeden symbol z Π).`,
        );
        continue;
      }

      const alts = entry.rhsRaw.split("|");
      const rowAlts = [];
      for (const altRaw of alts) {
        const rhsTokens = tokenizeSide(altRaw, extraNonterminals);
        for (const tok of lhsTokens) registerSymbol(tok);
        for (const tok of rhsTokens) registerSymbol(tok);
        const ruleIndex = rules.length + 1;
        rules.push({
          index: ruleIndex,
          lineNo: entry.lineNo,
          lhs: lhsTokens,
          rhs: rhsTokens,
          lhsText: formatTokens(lhsTokens),
          rhsText: formatTokens(rhsTokens),
        });
        rowAlts.push(formatTokens(rhsTokens));
      }
      groupedRows.push({
        lhsText: formatTokens(lhsTokens),
        rhsText: rowAlts.join(" | "),
      });
    }

    let startSymbol = "";
    if (explicitStart && nonterminalsSet.has(explicitStart)) {
      startSymbol = explicitStart;
    } else if (rules.length > 0) {
      const firstNt = rules[0].lhs.find((tok) => isNonterminal(tok));
      startSymbol = firstNt || nonterminalsOrder[0] || "";
    }

    return {
      rules,
      nonterminals: nonterminalsOrder,
      terminals: terminalsOrder,
      nonterminalsSet,
      terminalsSet,
      startSymbol,
      errors,
      groupedRows,
      isNonterminal,
      valid: rules.length > 0 && errors.length === 0 && Boolean(startSymbol),
    };
  }

  function isStrictContextSensitiveRule(rule, isNonterminal) {
    const { lhs, rhs } = rule;
    const lLen = lhs.length;
    const rLen = rhs.length;
    if (lLen === 0 || rLen < lLen) return false;
    for (let i = 0; i < lLen; i += 1) {
      if (!isNonterminal(lhs[i])) continue;
      let prefixOk = true;
      for (let p = 0; p < i; p += 1) {
        if (lhs[p] !== rhs[p]) {
          prefixOk = false;
          break;
        }
      }
      if (!prefixOk) continue;

      const suffixLen = lLen - 1 - i;
      let suffixOk = true;
      for (let s = 0; s < suffixLen; s += 1) {
        if (lhs[lLen - 1 - s] !== rhs[rLen - 1 - s]) {
          suffixOk = false;
          break;
        }
      }
      if (!suffixOk) continue;

      const gammaLen = rLen - (lLen - 1);
      if (gammaLen >= 1) return true;
    }
    return false;
  }

  function detectCfgProperties(grammar) {
    const { rules, isNonterminal } = grammar;
    const byLhs = new Map();
    for (const rule of rules) {
      const a = rule.lhs[0];
      if (!byLhs.has(a)) byLhs.set(a, []);
      byLhs.get(a).push(rule);
    }

    // Simple LL(1) check (Chytil Def. 5.1.2):
    // (1) Every RHS starts with a terminal; (2) No two rules for same LHS share the starting terminal.
    let isSimpleLL1 = rules.length > 0;
    for (const [, list] of byLhs.entries()) {
      const seenFirst = new Set();
      for (const r of list) {
        if (r.rhs.length === 0 || isNonterminal(r.rhs[0])) {
          isSimpleLL1 = false;
          break;
        }
        if (seenFirst.has(r.rhs[0])) {
          isSimpleLL1 = false;
          break;
        }
        seenFirst.add(r.rhs[0]);
      }
      if (!isSimpleLL1) break;
    }

    // Direct and indirect left recursion check via graph reachability on first-symbol nonterminals
    const directLeftRec = [];
    const firstNtGraph = new Map();
    for (const nt of grammar.nonterminals) {
      firstNtGraph.set(nt, new Set());
    }
    for (const r of rules) {
      const a = r.lhs[0];
      if (r.rhs.length > 0 && isNonterminal(r.rhs[0])) {
        const b = r.rhs[0];
        if (a === b && !directLeftRec.includes(a)) {
          directLeftRec.push(a);
        }
        if (!firstNtGraph.has(a)) firstNtGraph.set(a, new Set());
        firstNtGraph.get(a).add(b);
      }
    }

    let hasIndirectLeftRec = false;
    for (const start of grammar.nonterminals) {
      const visited = new Set();
      const stack = Array.from(firstNtGraph.get(start) || []);
      while (stack.length > 0) {
        const cur = stack.pop();
        if (cur === start) {
          if (!directLeftRec.includes(start)) {
            hasIndirectLeftRec = true;
          }
          break;
        }
        if (visited.has(cur)) continue;
        visited.add(cur);
        for (const nxt of firstNtGraph.get(cur) || []) {
          stack.push(nxt);
        }
      }
    }

    return {
      isSimpleLL1,
      directLeftRec,
      hasLeftRecursion: directLeftRec.length > 0 || hasIndirectLeftRec,
    };
  }

  function classifyGrammar(grammar) {
    if (!grammar || !grammar.valid) {
      return {
        valid: false,
        type: null,
        code: "ERR",
        badgeClass: "grm-type-badge-err",
        label: "Neplatná gramatika",
        variant: "",
        summary:
          grammar && grammar.errors && grammar.errors.length > 0
            ? grammar.errors[0]
            : "Zadejte alespoň jedno platné přepisovací pravidlo.",
        subnote: "",
        properties: [],
        ruleDetails: [],
        sOnRhs: false,
        hasEpsilon: false,
        isCfg: false,
        isMonotone: false,
      };
    }

    const { rules, startSymbol, isNonterminal } = grammar;
    const sOnRhsRules = [];
    let hasEpsilon = false;
    let allLhsSingleNt = true;
    let allRightLinear = true;
    let allLeftLinear = true;
    let someOnlyRight = false;
    let someOnlyLeft = false;
    let allType1Monotone = true;
    let allType1Strict = true;
    let anyRhsHasNt = false;

    for (const r of rules) {
      if (!(r.lhs.length === 1 && isNonterminal(r.lhs[0]))) {
        allLhsSingleNt = false;
      }
      if (r.rhs.includes(startSymbol)) {
        sOnRhsRules.push(r.index);
      }
      if (r.rhs.length === 0) {
        hasEpsilon = true;
      }
    }
    const sOnRhs = sOnRhsRules.length > 0;

    const ruleDetails = rules.map((r) => {
      const lhsSingle = r.lhs.length === 1 && isNonterminal(r.lhs[0]);

      const rhsNtIndices = [];
      for (let i = 0; i < r.rhs.length; i += 1) {
        if (isNonterminal(r.rhs[i])) rhsNtIndices.push(i);
      }
      if (rhsNtIndices.length > 0) anyRhsHasNt = true;

      const isRightLinear =
        lhsSingle &&
        (rhsNtIndices.length === 0 ||
          (rhsNtIndices.length === 1 && rhsNtIndices[0] === r.rhs.length - 1));
      const isLeftLinear =
        lhsSingle &&
        (rhsNtIndices.length === 0 ||
          (rhsNtIndices.length === 1 && rhsNtIndices[0] === 0));

      if (!isRightLinear) allRightLinear = false;
      if (!isLeftLinear) allLeftLinear = false;
      if (isRightLinear && !isLeftLinear) someOnlyRight = true;
      if (isLeftLinear && !isRightLinear) someOnlyLeft = true;

      const isStartEps =
        lhsSingle && r.lhs[0] === startSymbol && r.rhs.length === 0;
      const startEpsAllowedInL1 = isStartEps && !sOnRhs;

      const isMonotoneRule =
        startEpsAllowedInL1 || (r.rhs.length >= 1 && r.lhs.length <= r.rhs.length);
      const isStrictCsgRule =
        startEpsAllowedInL1 || isStrictContextSensitiveRule(r, isNonterminal);

      if (!isMonotoneRule) allType1Monotone = false;
      if (!isStrictCsgRule) allType1Strict = false;

      let ruleTag = "L₀";
      let ruleTagClass = "grm-mini-tag-l0";
      let note = "";

      if (lhsSingle && !(!allLhsSingleNt && isStartEps && sOnRhs)) {
        if (isRightLinear && isLeftLinear) {
          ruleTag = "L₃";
          ruleTagClass = "grm-mini-tag-l3";
          if (rhsNtIndices.length === 0) {
            note =
              r.rhs.length === 0
                ? "ε-pravidlo (terminální)."
                : "Pouze terminály (L₃ pravá i levá).";
          } else {
            note = "Jednoduché pravidlo X → Y (L₃ pravá i levá).";
          }
        } else if (isRightLinear) {
          ruleTag = "L₃→";
          ruleTagClass = "grm-mini-tag-l3";
          note = "Pravolineární tvar X → wY.";
        } else if (isLeftLinear) {
          ruleTag = "L₃←";
          ruleTagClass = "grm-mini-tag-l3";
          note = "Levolineární tvar X → Yw.";
        } else {
          ruleTag = "L₂";
          ruleTagClass = "grm-mini-tag-l2";
          note =
            rhsNtIndices.length > 1
              ? `Obsahuje ${rhsNtIndices.length} neterminály na pravé straně — porušuje L₃.`
              : "Neterminál obklopen terminály z obou stran — porušuje L₃.";
        }
      } else if (isStrictCsgRule) {
        ruleTag = "L₁";
        ruleTagClass = "grm-mini-tag-l1";
        note = `Levá strana má délku ${r.lhs.length} > 1 (porušuje L₂); striktní kontextový tvar αXβ → αγβ.`;
      } else if (isMonotoneRule) {
        ruleTag = "L₁";
        ruleTagClass = "grm-mini-tag-l1";
        note = `Levá strana má délku ${r.lhs.length} > 1 (porušuje L₂); nezkracující |α| = ${r.lhs.length} ≤ ${r.rhs.length} = |β|.`;
      } else {
        ruleTag = "L₀";
        ruleTagClass = "grm-mini-tag-l0";
        if (isStartEps && sOnRhs) {
          note = `Pravidlo ${startSymbol} → ε porušuje výjimku L₁, protože ${startSymbol} je na pravé straně pravidla (${sOnRhsRules[0]}).`;
        } else if (r.rhs.length === 0) {
          note = `Maže neterminál (${r.lhsText} → ε), čímž zkracuje délku |α| = ${r.lhs.length} > 0 — porušuje L₁.`;
        } else {
          note = `Zkracující pravidlo |α| = ${r.lhs.length} > ${r.rhs.length} = |β| — porušuje L₁, spadá do L₀.`;
        }
      }

      return {
        index: r.index,
        ruleText: `${r.lhsText} → ${r.rhsText}`,
        tag: ruleTag,
        tagClass: ruleTagClass,
        note,
        isRightLinear,
        isLeftLinear,
        isMonotoneRule,
        isStrictCsgRule,
      };
    });

    const properties = [];
    let type = 0;
    let code = "L₀";
    let badgeClass = "grm-type-badge-l0";
    let label = "Typ 0 · Obecná (L₀)";
    let variant = "Neomezená gramatika";
    let summary = "";
    let subnote = "";

    const isCfg = allLhsSingleNt;

    if (allLhsSingleNt && (allRightLinear || allLeftLinear)) {
      type = 3;
      code = "L₃";
      badgeClass = "grm-type-badge-l3";
      label = "Typ 3 · Regulární (L₃)";
      if (allRightLinear && allLeftLinear) {
        if (!anyRhsHasNt) {
          variant = "Konečný / bez rekurze";
          properties.push("Pravá i levá regulární");
          summary = "Každé pravidlo přepisuje jeden neterminál na terminální řetězec či ε (odpovídá konečnému automatu KA).";
        } else {
          variant = "Lineární (s jednotkovými pravidly)";
          properties.push("Pravá i levá regulární (jednotková pravidla)");
          summary = "Pravidla mají tvar X → w nebo X → Y (w ∈ Σ*) — splňuje pravolineární i levolineární definici L₃ (ekvivalentní KA po odstranění jednotkových pravidel).";
        }
      } else if (allRightLinear) {
        variant = "Pravolineární";
        properties.push("Pravolineární (X → wY | w)");
        summary = "Všechna pravidla splňují pravolineární tvar X → wY nebo X → w (w ∈ Σ*) — odpovídá konečnému automatu (Věta 3.3.1).";
      } else {
        variant = "Levolineární";
        properties.push("Levolineární (X → Yw | w)");
        summary = "Všechna pravidla splňují levolineární tvar X → Yw nebo X → w (w ∈ Σ*) — generuje regulární jazyk.";
      }
    } else if (allLhsSingleNt) {
      type = 2;
      code = "L₂";
      badgeClass = "grm-type-badge-l2";
      label = "Typ 2 · Bezkontextová (L₂)";
      variant = "CFG";
      if (someOnlyRight && someOnlyLeft) {
        properties.push("Smíšená lineární");
        summary = "Gramatika kombinuje pravolineární i levolineární pravidla — není regulární (L₃), ale každá levá strana je jediný neterminál (L₂ / NPDA).";
      } else {
        summary = "Každá levá strana pravidla je jediný neterminál X ∈ Π (tvar X → γ) — odpovídá nedeterministickému zásobníkovému automatu (NPDA).";
      }
    } else if (allType1Monotone) {
      type = 1;
      code = "L₁";
      badgeClass = "grm-type-badge-l1";
      label = "Typ 1 · Kontextová (L₁)";
      variant = allType1Strict ? "Striktní CSG (αXβ → αγβ)" : "Nezkracující (|α| ≤ |β|)";
      properties.push(allType1Strict ? "Striktní tvar αXβ → αγβ" : "Nezkracující |α| ≤ |β|");
      summary = allType1Strict
        ? "Všechna pravidla mají striktní kontextový tvar αXβ → αγβ s γ ≠ ε (odpovídá lineárně ohraničenému Turingovu stroji LBA)."
        : "Všechna pravidla splňují nezkracující podmínku |α| ≤ |β| (ekvivalentní striktní CSG rozkladem přes pomocné neterminály; model LBA).";
      if (hasEpsilon) {
        properties.push(`Výjimka ${startSymbol} → ε platná`);
        subnote = `Výjimka ${startSymbol} → ε je povolena, protože počáteční symbol ${startSymbol} se nevyskytuje na pravé straně žádného pravidla (Tvrzení 3.2.6).`;
      }
    } else {
      type = 0;
      code = "L₀";
      badgeClass = "grm-type-badge-l0";
      label = "Typ 0 · Obecná (L₀)";
      variant = "Neomezená";
      summary = "Obsahuje pravidla s |α| > 1 porušující nezkracující podmínku |α| ≤ |β| nebo výjimku S → ε — odpovídá obecnému Turingovu stroji (TS).";
      subnote = "Pozor u zkoušky: typ gramatiky je určen nejobecnějším pravidlem v P, zatímco typ jazyka L(G) může být vyšší, pokud pro týž jazyk existuje omezenější gramatika.";
    }

    if (isCfg) {
      const cfgProps = detectCfgProperties(grammar);
      if (cfgProps.isSimpleLL1) {
        properties.push("Jednoduchá LL(1)");
      }
      if (cfgProps.hasLeftRecursion) {
        properties.push("Levá rekurze");
      }
      if (hasEpsilon) {
        properties.push("Obsahuje ε-pravidla");
        subnote = `V L₂ jsou ε-pravidla povolena; pro převod do L₁ bez zkracování lze použít algoritmus odstranění ε-pravidel (Věta 3.2.8).`;
      }
    }

    return {
      valid: true,
      type,
      code,
      badgeClass,
      label,
      variant,
      summary,
      subnote,
      properties,
      ruleDetails,
      sOnRhs,
      hasEpsilon,
      isCfg,
      isMonotone: allType1Monotone,
    };
  }

  function tokenizeWord(rawWord, grammar) {
    const raw = String(rawWord || "").trim();
    const sigma = grammar.terminalsSet;
    const lowered = raw.toLowerCase();

    if (raw === "" || raw === EPSILON || raw === "λ") {
      return { tokens: [], unknown: [] };
    }

    const sortedTerms = Array.from(sigma).sort((a, b) => b.length - a.length);
    const ignoreSpaces = !sigma.has(" ");
    const tokens = [];
    const unknown = [];
    let i = 0;

    while (i < raw.length) {
      const ch = raw[i];
      if (ignoreSpaces && /\s/.test(ch)) {
        i += 1;
        continue;
      }
      let matched = "";
      for (const term of sortedTerms) {
        if (term.length > 0 && raw.startsWith(term, i)) {
          matched = term;
          break;
        }
      }
      if (matched) {
        tokens.push(matched);
        i += matched.length;
      } else {
        tokens.push(ch);
        if (!unknown.includes(ch)) unknown.push(ch);
        i += 1;
      }
    }

    if (
      (lowered === "eps" || lowered === "epsilon" || lowered === "lambda") &&
      unknown.length > 0 &&
      !sigma.has(lowered)
    ) {
      return { tokens: [], unknown: [] };
    }

    return { tokens, unknown };
  }

  // ---- Earley parser for arbitrary CFG (supports left recursion, ε-rules, unit cycles) ----
  function earleyParseCfg(grammar, wordTokens) {
    const MAX_OPS = 45000;
    const MAX_WORD_LEN = 48;
    const n = wordTokens.length;

    if (n > MAX_WORD_LEN) {
      return {
        status: "limit",
        accepted: null,
        message: `Slovo má délku ${n} > ${MAX_WORD_LEN} (limit interaktivního parseru).`,
      };
    }

    const { rules, startSymbol, isNonterminal } = grammar;
    const rulesByLhs = new Map();
    for (let i = 0; i < rules.length; i += 1) {
      const lhs = rules[i].lhs[0];
      if (!rulesByLhs.has(lhs)) rulesByLhs.set(lhs, []);
      rulesByLhs.get(lhs).push(i);
    }

    const chart = Array.from({ length: n + 1 }, () => new Map());
    const queues = Array.from({ length: n + 1 }, () => []);
    const waiting = Array.from({ length: n + 1 }, () => new Map());
    const completedAt = Array.from({ length: n + 1 }, () => new Map());
    const predicted = Array.from({ length: n + 1 }, () => new Set());

    let ops = 0;
    let hitLimit = false;

    function enqueue(pos, ruleIdx, dot, start, cost, backptr) {
      ops += 1;
      if (ops > MAX_OPS) {
        hitLimit = true;
        return;
      }
      const key = `${ruleIdx}:${dot}:${start}`;
      const existing = chart[pos].get(key);
      if (!existing) {
        chart[pos].set(key, { key, ruleIdx, dot, start, end: pos, cost, backptr });
        queues[pos].push(key);
      } else if (cost < existing.cost) {
        existing.cost = cost;
        existing.backptr = backptr;
        queues[pos].push(key);
      }
    }

    for (const rIdx of rulesByLhs.get(startSymbol) || []) {
      enqueue(0, rIdx, 0, 0, 1, { kind: "init" });
    }
    predicted[0].add(startSymbol);

    for (let pos = 0; pos <= n && !hitLimit; pos += 1) {
      const q = queues[pos];
      let qIdx = 0;
      while (qIdx < q.length && !hitLimit) {
        const item = chart[pos].get(q[qIdx]);
        qIdx += 1;
        if (!item) continue;

        const rule = rules[item.ruleIdx];
        if (item.dot < rule.rhs.length) {
          const nextSym = rule.rhs[item.dot];
          if (isNonterminal(nextSym)) {
            if (!waiting[pos].has(nextSym)) waiting[pos].set(nextSym, new Set());
            waiting[pos].get(nextSym).add(item.key);

            if (!predicted[pos].has(nextSym)) {
              predicted[pos].add(nextSym);
              for (const rIdx of rulesByLhs.get(nextSym) || []) {
                enqueue(pos, rIdx, 0, pos, 1, { kind: "init" });
              }
            }

            // Catch up on any already-completed zero-length (nullable) derivations at pos
            const zeroComps = completedAt[pos].get(nextSym);
            if (zeroComps) {
              for (const comp of zeroComps.values()) {
                if (comp.start === pos) {
                  enqueue(pos, item.ruleIdx, item.dot + 1, item.start, item.cost + comp.cost, {
                    kind: "complete",
                    prevPos: pos,
                    prevKey: item.key,
                    compPos: pos,
                    compKey: comp.key,
                  });
                }
              }
            }
          } else if (pos < n && wordTokens[pos] === nextSym) {
            enqueue(pos + 1, item.ruleIdx, item.dot + 1, item.start, item.cost, {
              kind: "scan",
              prevPos: pos,
              prevKey: item.key,
              sym: nextSym,
            });
          }
        } else {
          // Completed rule: rule.lhs[0] spanning [item.start, pos]
          const lhsSym = rule.lhs[0];
          if (!completedAt[pos].has(lhsSym)) completedAt[pos].set(lhsSym, new Map());
          completedAt[pos].get(lhsSym).set(item.key, item);

          const waiters = waiting[item.start].get(lhsSym);
          if (waiters) {
            for (const wKey of waiters) {
              const wItem = chart[item.start].get(wKey);
              if (!wItem) continue;
              enqueue(pos, wItem.ruleIdx, wItem.dot + 1, wItem.start, wItem.cost + item.cost, {
                kind: "complete",
                prevPos: item.start,
                prevKey: wItem.key,
                compPos: pos,
                compKey: item.key,
              });
            }
          }
        }
      }
    }

    let bestGoal = null;
    for (const item of chart[n].values()) {
      const rule = rules[item.ruleIdx];
      if (rule.lhs[0] === startSymbol && item.dot === rule.rhs.length && item.start === 0) {
        if (!bestGoal || item.cost < bestGoal.cost) {
          bestGoal = item;
        }
      }
    }

    if (!bestGoal) {
      if (hitLimit) {
        return {
          status: "limit",
          accepted: null,
          message: `Dosažen bezpečnostní limit parseru (${MAX_OPS} operací).`,
        };
      }
      return {
        status: "rejected",
        accepted: false,
        message: `Slovo „${formatTokens(wordTokens)}“ nepatří do jazyka L(G).`,
      };
    }

    let nextNodeId = 1;
    function buildTree(item, guardDepth) {
      if (guardDepth > 250) {
        throw new Error("Max tree depth exceeded");
      }
      const rule = rules[item.ruleIdx];
      const revChildren = [];
      let cur = item;
      while (cur && cur.dot > 0) {
        const bp = cur.backptr;
        if (!bp || bp.kind === "init") break;
        if (bp.kind === "scan") {
          revChildren.push({
            id: nextNodeId++,
            symbol: bp.sym,
            isTerminal: true,
            isEpsilon: false,
            ruleIndex: null,
            stepIndex: null,
            children: [],
          });
          cur = chart[bp.prevPos].get(bp.prevKey);
        } else if (bp.kind === "complete") {
          const compItem = chart[bp.compPos].get(bp.compKey);
          revChildren.push(buildTree(compItem, guardDepth + 1));
          cur = chart[bp.prevPos].get(bp.prevKey);
        } else {
          break;
        }
      }

      const children = revChildren.reverse();
      if (children.length === 0) {
        children.push({
          id: nextNodeId++,
          symbol: EPSILON,
          isTerminal: true,
          isEpsilon: true,
          ruleIndex: null,
          stepIndex: null,
          children: [],
        });
      }

      return {
        id: nextNodeId++,
        symbol: rule.lhs[0],
        isTerminal: false,
        isEpsilon: false,
        ruleIndex: rule.index,
        rule,
        stepIndex: null,
        children,
      };
    }

    const tree = buildTree(bestGoal, 0);
    return {
      status: "accepted",
      accepted: true,
      tree,
      ops,
    };
  }

  function extractCanonicalDerivation(tree, direction) {
    const frontier = [tree];
    const steps = [];
    const ruleNumbers = [];
    const nodeStepMap = new Map();

    const toSententialTokens = (nodes) =>
      nodes.filter((nd) => !nd.isEpsilon).map((nd) => nd.symbol);

    while (true) {
      let targetIdx = -1;
      if (direction === "right") {
        for (let i = frontier.length - 1; i >= 0; i -= 1) {
          if (!frontier[i].isTerminal) {
            targetIdx = i;
            break;
          }
        }
      } else {
        for (let i = 0; i < frontier.length; i += 1) {
          if (!frontier[i].isTerminal) {
            targetIdx = i;
            break;
          }
        }
      }

      if (targetIdx === -1) break;

      const node = frontier[targetIdx];
      const beforeTokens = toSententialTokens(frontier);
      const tokenOffset = frontier
        .slice(0, targetIdx)
        .filter((nd) => !nd.isEpsilon).length;

      const realChildren = node.children.filter((ch) => !ch.isEpsilon);
      frontier.splice(targetIdx, 1, ...realChildren);
      const afterTokens = toSententialTokens(frontier);

      const stepNumber = steps.length + 1;
      nodeStepMap.set(node.id, stepNumber);
      ruleNumbers.push(node.ruleIndex);

      steps.push({
        step: stepNumber,
        ruleIndex: node.ruleIndex,
        ruleText: `${node.rule.lhsText} → ${node.rule.rhsText}`,
        before: beforeTokens,
        after: afterTokens,
        replaceStart: tokenOffset,
        replaceLen: 1,
        insertLen: realChildren.length,
        expandedNodeId: node.id,
      });
    }

    return { steps, ruleNumbers, nodeStepMap };
  }

  // ---- Bounded search for general Type 1 / Type 0 grammars ----
  function searchGeneralDerivation(grammar, wordTokens, classification, direction) {
    const MAX_STATES = 6000;
    const MAX_DEPTH = 28;
    const targetLen = wordTokens.length;
    const targetKey = wordTokens.join("\u0001");
    const isStrictlyMonotone =
      classification.isMonotone && !(classification.hasEpsilon && targetLen === 0);
    const maxLen = isStrictlyMonotone
      ? Math.max(targetLen, 1)
      : Math.min(Math.max(targetLen + 6, targetLen * 2 + 2, 12), 26);

    const startForm = [grammar.startSymbol];
    const startKey = startForm.join("\u0001");

    const visited = new Map();
    const initNode = {
      tokens: startForm,
      depth: 0,
      parentKey: null,
      stepInfo: null,
    };
    visited.set(startKey, initNode);

    const scoreForm = (tokens, depth) => {
      const lenDiff = Math.abs(tokens.length - targetLen);
      let ntCount = 0;
      for (const t of tokens) {
        if (grammar.isNonterminal(t)) ntCount += 1;
      }
      return depth * 2 + lenDiff * 3 + ntCount;
    };

    // Bucketed priority queue (small integer scores -> O(1) push/pop, deterministic)
    const buckets = new Map();
    let minScore = scoreForm(startForm, 0);
    buckets.set(minScore, [startKey]);
    let queuedCount = 1;

    const pushQueue = (key, score) => {
      if (!buckets.has(score)) buckets.set(score, []);
      buckets.get(score).push(key);
      if (score < minScore) minScore = score;
      queuedCount += 1;
    };

    const popQueue = () => {
      while (queuedCount > 0) {
        const list = buckets.get(minScore);
        if (list && list.length > 0) {
          queuedCount -= 1;
          return list.shift();
        }
        buckets.delete(minScore);
        let nextMin = Infinity;
        for (const k of buckets.keys()) {
          if (k < nextMin) nextMin = k;
        }
        minScore = nextMin;
      }
      return null;
    };

    let hitLimit = false;
    let foundKey = startKey === targetKey ? startKey : null;

    while (foundKey === null && queuedCount > 0) {
      if (visited.size >= MAX_STATES) {
        hitLimit = true;
        break;
      }
      const curKey = popQueue();
      if (curKey === null) break;
      const cur = visited.get(curKey);
      if (!cur || cur.depth >= MAX_DEPTH) continue;

      const form = cur.tokens;
      for (const rule of grammar.rules) {
        const lLen = rule.lhs.length;
        if (lLen > form.length) continue;

        const positions = [];
        for (let i = 0; i <= form.length - lLen; i += 1) {
          let match = true;
          for (let j = 0; j < lLen; j += 1) {
            if (form[i + j] !== rule.lhs[j]) {
              match = false;
              break;
            }
          }
          if (match) positions.push(i);
        }
        if (direction === "right") positions.reverse();

        for (const pos of positions) {
          const nextTokens = form
            .slice(0, pos)
            .concat(rule.rhs, form.slice(pos + lLen));
          if (nextTokens.length > maxLen) continue;
          const nextKey = nextTokens.join("\u0001");
          if (visited.has(nextKey)) continue;

          visited.set(nextKey, {
            tokens: nextTokens,
            depth: cur.depth + 1,
            parentKey: curKey,
            stepInfo: {
              ruleIndex: rule.index,
              ruleText: `${rule.lhsText} → ${rule.rhsText}`,
              before: form,
              after: nextTokens,
              replaceStart: pos,
              replaceLen: lLen,
              insertLen: rule.rhs.length,
            },
          });

          if (nextKey === targetKey) {
            foundKey = nextKey;
            break;
          }
          if (visited.size >= MAX_STATES) {
            hitLimit = true;
            break;
          }
          pushQueue(nextKey, scoreForm(nextTokens, cur.depth + 1));
        }
        if (foundKey !== null || hitLimit) break;
      }
    }

    if (foundKey === null) {
      if (hitLimit) {
        return {
          status: "limit",
          accepted: null,
          isCfg: false,
          visitedCount: visited.size,
          message: `Dosažen limit prohledávání (${MAX_STATES} mezislov). Pro obecné/kontextové gramatiky (L₀/L₁) může být delší odvození mimo interaktivní rozsah.`,
        };
      }
      return {
        status: "rejected",
        accepted: false,
        isCfg: false,
        visitedCount: visited.size,
        message: `Slovo „${formatTokens(wordTokens)}“ nebylo nalezeno (prohledáno ${visited.size} dosažitelných větných forem).`,
      };
    }

    const revSteps = [];
    let cursorKey = foundKey;
    while (cursorKey !== null) {
      const node = visited.get(cursorKey);
      if (node && node.stepInfo) {
        revSteps.push(node.stepInfo);
      }
      cursorKey = node ? node.parentKey : null;
    }
    revSteps.reverse();
    const steps = revSteps.map((st, idx) => ({
      step: idx + 1,
      ...st,
    }));

    return {
      status: "accepted",
      accepted: true,
      isCfg: false,
      steps,
      ruleNumbers: steps.map((s) => s.ruleIndex),
      tree: null,
      visitedCount: visited.size,
      message: `Slovo „${formatTokens(wordTokens)}“ patří do L(G) (${steps.length} kroků přepisu).`,
    };
  }

  function deriveWord(grammar, rawWord, direction, classification) {
    const cls = classification || classifyGrammar(grammar);
    if (!grammar || !grammar.valid || !cls.valid) {
      return {
        status: "invalid",
        accepted: null,
        message: "Nejprve zadejte platnou gramatiku.",
      };
    }

    const { tokens, unknown } = tokenizeWord(rawWord, grammar);
    if (unknown.length > 0) {
      return {
        status: "rejected",
        accepted: false,
        isCfg: cls.isCfg,
        wordTokens: tokens,
        message: `Slovo obsahuje symboly mimo terminální abecedu Σ: ${unknown.join(", ")}.`,
      };
    }

    if (cls.isCfg) {
      const parsed = earleyParseCfg(grammar, tokens);
      if (parsed.status !== "accepted") {
        return { ...parsed, isCfg: true, wordTokens: tokens };
      }
      const leftData = extractCanonicalDerivation(parsed.tree, "left");
      const rightData = extractCanonicalDerivation(parsed.tree, "right");
      const active = direction === "right" ? rightData : leftData;

      return {
        status: "accepted",
        accepted: true,
        isCfg: true,
        wordTokens: tokens,
        tree: parsed.tree,
        steps: active.steps,
        nodeStepMap: active.nodeStepMap,
        leftParse: leftData.ruleNumbers,
        rightDerivationRules: rightData.ruleNumbers,
        rightParse: rightData.ruleNumbers.slice().reverse(),
        message: `Slovo „${formatTokens(tokens)}“ ∈ L(G) (${active.steps.length} kroků).`,
      };
    }

    const general = searchGeneralDerivation(grammar, tokens, cls, direction);
    return { ...general, wordTokens: tokens };
  }

  function generateSampleWords(grammar, maxWords) {
    const limit = maxWords || 10;
    if (!grammar || !grammar.valid) return [];

    const cls = classifyGrammar(grammar);
    const MAX_VISITED = 2200;
    const MAX_LEN = 12;
    const MAX_DEPTH = 14;

    const visited = new Set();
    const queue = [{ tokens: [grammar.startSymbol], depth: 0 }];
    visited.add(grammar.startSymbol);
    const foundMap = new Map();
    let qHead = 0;

    while (qHead < queue.length && visited.size < MAX_VISITED && foundMap.size < limit * 2) {
      const { tokens, depth } = queue[qHead];
      qHead += 1;

      const hasNt = tokens.some((t) => grammar.isNonterminal(t));
      if (!hasNt) {
        const display = formatTokens(tokens);
        const key = tokens.join("\u0001");
        if (!foundMap.has(key)) {
          foundMap.set(key, {
            raw: tokens.length === 0 ? "" : display,
            display,
            len: tokens.length,
          });
        }
        continue;
      }

      if (depth >= MAX_DEPTH) continue;

      if (cls.isCfg) {
        // Canonical leftmost expansion prevents duplicate permutations
        const ntIdx = tokens.findIndex((t) => grammar.isNonterminal(t));
        const nt = tokens[ntIdx];
        for (const rule of grammar.rules) {
          if (rule.lhs[0] !== nt) continue;
          const next = tokens.slice(0, ntIdx).concat(rule.rhs, tokens.slice(ntIdx + 1));
          if (next.length > MAX_LEN) continue;
          const key = next.join("\u0001");
          if (visited.has(key)) continue;
          visited.add(key);
          queue.push({ tokens: next, depth: depth + 1 });
        }
      } else {
        for (const rule of grammar.rules) {
          const lLen = rule.lhs.length;
          if (lLen > tokens.length) continue;
          for (let i = 0; i <= tokens.length - lLen; i += 1) {
            let ok = true;
            for (let j = 0; j < lLen; j += 1) {
              if (tokens[i + j] !== rule.lhs[j]) {
                ok = false;
                break;
              }
            }
            if (!ok) continue;
            const next = tokens.slice(0, i).concat(rule.rhs, tokens.slice(i + lLen));
            if (next.length > MAX_LEN) continue;
            const key = next.join("\u0001");
            if (visited.has(key)) continue;
            visited.add(key);
            queue.push({ tokens: next, depth: depth + 1 });
          }
        }
      }
    }

    return Array.from(foundMap.values())
      .sort((a, b) => a.len - b.len || a.display.localeCompare(b.display))
      .slice(0, limit);
  }

  // ---- Barilla / Chytil Study Transforms ----
  function buildNpdaSpec(grammar, classification) {
    const cls = classification || classifyGrammar(grammar);
    if (!grammar || !grammar.valid || !cls.valid) {
      return { applicable: false, note: "Zadejte platnou gramatiku." };
    }
    if (!cls.isCfg) {
      const model =
        cls.type === 1
          ? "lineárně ohraničený Turingův stroj (LBA)"
          : "obecný Turingův stroj (TS)";
      return {
        applicable: false,
        note: `Věta 4.5.1 (převod na 1-stavový NPDA přijímající prázdným zásobníkem) platí pro bezkontextové gramatiky (L₂/L₃). Aktuální gramatika je ${cls.label} — odpovídající výpočetní model je ${model}.`,
      };
    }

    const gamma = grammar.nonterminals.concat(grammar.terminals);
    const byLhs = new Map();
    for (const nt of grammar.nonterminals) byLhs.set(nt, []);
    for (const r of grammar.rules) {
      const a = r.lhs[0];
      if (!byLhs.has(a)) byLhs.set(a, []);
      byLhs.get(a).push(r.rhsText);
    }

    const expandRows = [];
    for (const [nt, rhsList] of byLhs.entries()) {
      if (rhsList.length === 0) continue;
      expandRows.push({
        lhs: `δ(q, ${EPSILON}, ${nt})`,
        rhs: `{ ${rhsList.map((eta) => `(q, ${eta})`).join(", ")} }`,
        kind: "Expanze neterminálu",
      });
    }

    const matchRows = grammar.terminals.map((term) => ({
      lhs: `δ(q, ${term}, ${term})`,
      rhs: `{ (q, ${EPSILON}) }`,
      kind: "Srovnání terminálu (pop)",
    }));

    const regNote =
      cls.type === 3
        ? "Protože je gramatika regulární (L₃), existuje kromě NPDA i jednodušší konečný automat KA bez zásobníku (Věta 3.3.1 / Lemma 3.3.3)."
        : "";

    return {
      applicable: true,
      tupleText: `M = ({q}, {${grammar.terminals.join(", ") || "∅"}}, {${gamma.join(", ")}}, δ, q, ${grammar.startSymbol}, ∅)`,
      acceptanceNote:
        "Věta 4.5.1 (Chytil / Barilla): 1-stavový NPDA simuluje levou derivaci a přijímá prázdným zásobníkem — N(M) = L(G).",
      regNote,
      expandRows,
      matchRows,
    };
  }

  function formatBnfSymbol(tok, isNonterminal) {
    if (isNonterminal(tok)) {
      return isAngleNonterminal(tok) ? tok : `<${tok}>`;
    }
    return /^[a-z0-9]$/.test(tok) ? tok : `"${tok}"`;
  }

  function formatBnfSequence(tokens, isNonterminal) {
    if (!tokens || tokens.length === 0) return EPSILON;
    return tokens.map((t) => formatBnfSymbol(t, isNonterminal)).join(" ");
  }

  function buildBnfAndEbnf(grammar, classification) {
    const cls = classification || classifyGrammar(grammar);
    if (!grammar || !grammar.valid || !cls.valid) {
      return { applicable: false, bnf: "", ebnf: "", note: "Zadejte platnou gramatiku." };
    }
    if (!cls.isCfg) {
      const rawLines = grammar.rules.map((r) => `(${r.index}) ${r.lhsText} → ${r.rhsText}`);
      return {
        applicable: false,
        note: `BNF a EBNF jsou určeny výhradně pro bezkontextové gramatiky (L₂/L₃). Aktuální gramatika je ${cls.label}.`,
        bnf: rawLines.join("\n"),
        ebnf: rawLines.join("\n"),
      };
    }

    const byLhs = new Map();
    for (const r of grammar.rules) {
      const nt = r.lhs[0];
      if (!byLhs.has(nt)) byLhs.set(nt, []);
      byLhs.get(nt).push(r.rhs);
    }

    const bnfLines = [];
    const ebnfLines = [];

    for (const [nt, rhsList] of byLhs.entries()) {
      const lhsBnf = formatBnfSymbol(nt, grammar.isNonterminal);
      bnfLines.push(
        `${lhsBnf} ::= ${rhsList.map((seq) => formatBnfSequence(seq, grammar.isNonterminal)).join(" | ")}`,
      );

      // EBNF simplification: detect direct left recursion, direct right recursion, or optional ε
      const leftRec = [];
      const rightRec = [];
      const baseAlts = [];
      let hasEmpty = false;

      for (const seq of rhsList) {
        if (seq.length === 0) {
          hasEmpty = true;
        } else if (seq[0] === nt && seq.length > 1) {
          leftRec.push(seq.slice(1));
        } else if (seq[seq.length - 1] === nt && seq.length > 1) {
          rightRec.push(seq.slice(0, -1));
        } else {
          baseAlts.push(seq);
        }
      }

      if (leftRec.length > 0 && rightRec.length === 0 && (baseAlts.length > 0 || hasEmpty)) {
        const iter = leftRec.map((s) => formatBnfSequence(s, grammar.isNonterminal)).join(" | ");
        const base =
          baseAlts.length === 0
            ? ""
            : baseAlts.length === 1
              ? formatBnfSequence(baseAlts[0], grammar.isNonterminal)
              : `( ${baseAlts.map((s) => formatBnfSequence(s, grammar.isNonterminal)).join(" | ")} )`;
        const prefix = hasEmpty && base ? `[ ${base} ] ` : base ? `${base} ` : "";
        ebnfLines.push(`${lhsBnf} ::= ${prefix}{ ${iter} }`);
      } else if (rightRec.length > 0 && leftRec.length === 0 && (baseAlts.length > 0 || hasEmpty)) {
        const iter = rightRec.map((s) => formatBnfSequence(s, grammar.isNonterminal)).join(" | ");
        const base =
          baseAlts.length === 0
            ? ""
            : baseAlts.length === 1
              ? formatBnfSequence(baseAlts[0], grammar.isNonterminal)
              : `( ${baseAlts.map((s) => formatBnfSequence(s, grammar.isNonterminal)).join(" | ")} )`;
        const suffix = hasEmpty && base ? ` [ ${base} ]` : base ? ` ${base}` : "";
        ebnfLines.push(`${lhsBnf} ::= { ${iter} }${suffix}`);
      } else if (hasEmpty && leftRec.length === 0 && rightRec.length === 0 && baseAlts.length > 0) {
        const inner = baseAlts.map((s) => formatBnfSequence(s, grammar.isNonterminal)).join(" | ");
        ebnfLines.push(`${lhsBnf} ::= [ ${inner} ]`);
      } else {
        ebnfLines.push(
          `${lhsBnf} ::= ${rhsList.map((seq) => formatBnfSequence(seq, grammar.isNonterminal)).join(" | ")}`,
        );
      }
    }

    return {
      applicable: true,
      note: "BNF používá <neterminál> ::= α | β; EBNF zkracuje přímou rekurzi iterací { α } a nepovinné větve pomocí [ α ].",
      bnf: bnfLines.join("\n"),
      ebnf: ebnfLines.join("\n"),
    };
  }

  function escapeLatexString(str) {
    return String(str).replace(/[\\{}%#$^_~&]/g, (ch) => {
      switch (ch) {
        case "\\":
          return "\\text{\\textbackslash}";
        case "{":
          return "\\{";
        case "}":
          return "\\}";
        case "%":
          return "\\%";
        case "#":
          return "\\#";
        case "&":
          return "\\&";
        case "$":
          return "\\$";
        case "^":
          return "\\text{\\^{}}";
        case "_":
          return "\\_";
        case "~":
          return "\\text{\\~{}}";
        default:
          return ch;
      }
    });
  }

  function escapeLatexToken(tok) {
    if (tok === EPSILON) return "\\varepsilon";
    if (isAngleNonterminal(tok)) {
      return `\\langle \\text{${escapeLatexString(tok.slice(1, -1))}} \\rangle`;
    }
    if (/^[A-Z]_[0-9A-Za-z]+$/.test(tok)) {
      const [base, sub] = tok.split("_");
      return `${base}_{${sub}}`;
    }
    return escapeLatexString(tok);
  }

  function buildLatexExport(grammar) {
    if (!grammar || !grammar.valid) {
      return { full: "", mathPreview: "" };
    }

    const piSet = grammar.nonterminals.map(escapeLatexToken).join(", ");
    const sigmaSet = grammar.terminals.map(escapeLatexToken).join(", ");
    const startTex = escapeLatexToken(grammar.startSymbol);

    const grouped = new Map();
    for (const r of grammar.rules) {
      const lhsTex = r.lhs.map(escapeLatexToken).join("");
      const rhsTex =
        r.rhs.length === 0 ? "\\varepsilon" : r.rhs.map(escapeLatexToken).join("");
      if (!grouped.has(lhsTex)) grouped.set(lhsTex, []);
      grouped.get(lhsTex).push(rhsTex);
    }

    const prodLines = [];
    for (const [lhsTex, rhsList] of grouped.entries()) {
      prodLines.push(`  ${lhsTex} &\\to ${rhsList.join(" \\mid ")}`);
    }

    const tupleLine = `G = (\\Pi, \\Sigma, S, P), \\quad \\Pi = \\{${piSet}\\}, \\quad \\Sigma = \\{${sigmaSet || "\\emptyset"}\\}, \\quad S = ${startTex}`;
    const full = [
      "\\begin{aligned}",
      `  &${tupleLine} \\\\`,
      "  P :\\quad &\\begin{aligned}",
      prodLines.join(" \\\\\n"),
      "  \\end{aligned}",
      "\\end{aligned}",
    ].join("\n");

    const mathPreview = `G = (\\{${piSet}\\},\\; \\{${sigmaSet || "\\emptyset"}\\},\\; ${startTex},\\; P)`;
    return { full, mathPreview };
  }

  // ---- Pure SVG Renderers (document.createElementNS only, ZERO innerHTML / inline style=) ----
  function svgEl(tag, attrs, textContent) {
    const node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== null && v !== undefined && k !== "style") {
          node.setAttribute(k, String(v));
        }
      }
    }
    if (textContent !== undefined && textContent !== null) {
      node.textContent = String(textContent);
    }
    return node;
  }

  function renderCfgTreeSvg(tree, nodeStepMap, currentStep, progressive) {
    const H_GAP = 16;
    const LEVEL_H = 66;
    const NODE_H = 30;
    const PAD_X = 28;
    const PAD_Y = 24;

    const getVisibleChildren = (nd) => {
      if (nd.isTerminal || !nd.children || nd.children.length === 0) return [];
      const expandedAt = nodeStepMap ? nodeStepMap.get(nd.id) || 0 : 0;
      if (progressive && expandedAt > currentStep) return [];
      return nd.children;
    };

    const layoutMap = new Map();

    function measure(nd, depth) {
      const label = nd.symbol;
      const ownW = Math.max(44, Math.round(label.length * 10.6 + 24));
      const kids = getVisibleChildren(nd);
      if (kids.length === 0) {
        const info = { nd, depth, ownW, subW: ownW, kids: [], x: 0, y: 0 };
        layoutMap.set(nd.id, info);
        return info;
      }
      const kidInfos = kids.map((k) => measure(k, depth + 1));
      const kidsTotal =
        kidInfos.reduce((acc, ki) => acc + ki.subW, 0) + H_GAP * (kidInfos.length - 1);
      const subW = Math.max(ownW, kidsTotal);
      const info = { nd, depth, ownW, subW, kids: kidInfos, x: 0, y: 0 };
      layoutMap.set(nd.id, info);
      return info;
    }

    let maxDepth = 0;
    function assignCoords(info, leftX) {
      if (info.depth > maxDepth) maxDepth = info.depth;
      info.y = PAD_Y + info.depth * LEVEL_H + NODE_H / 2;
      if (info.kids.length === 0) {
        info.x = leftX + info.subW / 2;
        return;
      }
      const kidsTotal =
        info.kids.reduce((acc, ki) => acc + ki.subW, 0) + H_GAP * (info.kids.length - 1);
      let cursor = leftX + (info.subW - kidsTotal) / 2;
      for (const ki of info.kids) {
        assignCoords(ki, cursor);
        cursor += ki.subW + H_GAP;
      }
      const firstX = info.kids[0].x;
      const lastX = info.kids[info.kids.length - 1].x;
      info.x = (firstX + lastX) / 2;
    }

    const rootInfo = measure(tree, 0);
    assignCoords(rootInfo, PAD_X);

    const width = Math.ceil(rootInfo.subW + PAD_X * 2);
    const height = Math.ceil(PAD_Y * 2 + maxDepth * LEVEL_H + NODE_H + 10);

    const svg = svgEl("svg", {
      class: "grm-svg",
      width,
      height,
      viewBox: `0 0 ${width} ${height}`,
      role: "img",
      "aria-label": `Derivační strom pro počáteční symbol ${tree.symbol}`,
    });

    const edgeGroup = svgEl("g", { class: "grm-svg-edges" });
    const nodeGroup = svgEl("g", { class: "grm-svg-nodes" });
    svg.appendChild(edgeGroup);
    svg.appendChild(nodeGroup);

    function draw(info, parentStep) {
      const nd = info.nd;
      const expandedAt = nodeStepMap ? nodeStepMap.get(nd.id) || 0 : 0;
      const isCurrentParent = !nd.isTerminal && expandedAt === currentStep;
      const isFutureParent = !nd.isTerminal && expandedAt > currentStep;
      const isCurrentChild = parentStep === currentStep;
      const isFutureNode = parentStep > currentStep;

      for (const ki of info.kids) {
        const y1 = info.y + NODE_H / 2;
        const y2 = ki.y - NODE_H / 2;
        const midY = (y1 + y2) / 2;
        const edgeClass = isCurrentParent
          ? "grm-svg-edge grm-svg-edge-active"
          : isFutureParent
            ? "grm-svg-edge grm-svg-edge-future"
            : "grm-svg-edge";
        edgeGroup.appendChild(
          svgEl("path", {
            class: edgeClass,
            d: `M ${info.x.toFixed(1)} ${y1.toFixed(1)} C ${info.x.toFixed(1)} ${midY.toFixed(1)}, ${ki.x.toFixed(1)} ${midY.toFixed(1)}, ${ki.x.toFixed(1)} ${y2.toFixed(1)}`,
          }),
        );
        draw(ki, expandedAt);
      }

      const rectX = info.x - info.ownW / 2;
      const rectY = info.y - NODE_H / 2;

      let rectClass = "grm-svg-node-nt";
      let labelClass = "grm-svg-label";

      if (nd.isEpsilon) {
        rectClass = "grm-svg-node-eps";
        labelClass = "grm-svg-label grm-svg-label-eps";
      } else if (nd.isTerminal) {
        rectClass = isCurrentChild
          ? "grm-svg-node-term grm-svg-node-term-active"
          : isFutureNode
            ? "grm-svg-node-nt-future"
            : "grm-svg-node-term";
        labelClass = isFutureNode
          ? "grm-svg-label grm-svg-label-future"
          : "grm-svg-label grm-svg-label-term";
      } else if (isCurrentParent) {
        rectClass = "grm-svg-node-nt grm-svg-node-nt-active";
      } else if (isFutureParent || isFutureNode) {
        rectClass = "grm-svg-node-nt grm-svg-node-nt-future";
        labelClass = "grm-svg-label grm-svg-label-future";
      }

      nodeGroup.appendChild(
        svgEl("rect", {
          class: rectClass,
          x: rectX.toFixed(1),
          y: rectY.toFixed(1),
          width: info.ownW.toFixed(1),
          height: NODE_H,
          rx: nd.isTerminal ? 6 : 15,
          ry: nd.isTerminal ? 6 : 15,
        }),
      );
      nodeGroup.appendChild(
        svgEl(
          "text",
          {
            class: labelClass,
            x: info.x.toFixed(1),
            y: info.y.toFixed(1),
          },
          nd.symbol,
        ),
      );

      if (!nd.isTerminal && nd.ruleIndex && info.kids.length > 0) {
        nodeGroup.appendChild(
          svgEl(
            "text",
            {
              class: "grm-svg-rule-badge",
              x: (rectX + info.ownW + 4).toFixed(1),
              y: (rectY + 9).toFixed(1),
            },
            `(${nd.ruleIndex})`,
          ),
        );
      }
    }

    draw(rootInfo, 0);
    return svg;
  }

  function renderGeneralDagSvg(steps, grammar, currentStep) {
    const ROW_H = 56;
    const BOX_H = 26;
    const BOX_GAP = 6;
    const PAD_X = 24;
    const PAD_Y = 20;
    const CAP_MAX = 28;

    const forms = [steps[0].before].concat(steps.map((s) => s.after));
    const captions = forms.map((_, rIdx) =>
      rIdx === 0 ? "Start" : `(${steps[rIdx - 1].ruleIndex}) ${steps[rIdx - 1].ruleText}`,
    );
    const maxCapLen = Math.max(5, ...captions.map((c) => Math.min(c.length, CAP_MAX)));
    const LEFT_GUTTER = Math.max(128, Math.min(300, Math.round(maxCapLen * 9.0 + 38)));

    const rowLayouts = forms.map((form, rIdx) => {
      const tokens = form.length > 0 ? form : [EPSILON];
      let cursorX = LEFT_GUTTER;
      return tokens.map((tok) => {
        const w = Math.max(36, Math.round(tok.length * 10.4 + 22));
        const box = {
          tok,
          x: cursorX,
          w,
          cx: cursorX + w / 2,
          cy: PAD_Y + rIdx * ROW_H + BOX_H / 2,
        };
        cursorX += w + BOX_GAP;
        return box;
      });
    });

    const maxRowRight = Math.max(
      LEFT_GUTTER + 32,
      ...rowLayouts.map((row) =>
        row.length > 0 ? row[row.length - 1].x + row[row.length - 1].w : LEFT_GUTTER + 32,
      ),
    );
    const width = Math.max(400, Math.ceil(maxRowRight + PAD_X));
    const height = PAD_Y * 2 + (forms.length - 1) * ROW_H + BOX_H + 12;

    const svg = svgEl("svg", {
      class: "grm-svg",
      width,
      height,
      viewBox: `0 0 ${width} ${height}`,
      role: "img",
      "aria-label": "Graf odvození kontextové / obecné gramatiky po vrstvách",
    });

    const edgeGroup = svgEl("g");
    const nodeGroup = svgEl("g");
    svg.appendChild(edgeGroup);
    svg.appendChild(nodeGroup);

    for (let sIdx = 0; sIdx < steps.length; sIdx += 1) {
      const st = steps[sIdx];
      const isCur = st.step === currentStep;
      const isFuture = st.step > currentStep;
      const edgeClass = isCur
        ? "grm-svg-edge grm-svg-edge-active"
        : isFuture
          ? "grm-svg-edge grm-svg-edge-future"
          : "grm-svg-edge";

      const srcRow = rowLayouts[sIdx];
      const dstRow = rowLayouts[sIdx + 1];
      const srcStart = Math.max(0, Math.min(srcRow.length - 1, st.replaceStart));
      const srcEnd = Math.max(
        srcStart,
        Math.min(srcRow.length - 1, st.replaceStart + Math.max(1, st.replaceLen) - 1),
      );
      const srcMidX = (srcRow[srcStart].cx + srcRow[srcEnd].cx) / 2;
      const y1 = srcRow[srcStart].cy + BOX_H / 2;
      const y2 = dstRow[0].cy - BOX_H / 2;
      const midY = (y1 + y2) / 2;

      for (let c = srcStart; c <= srcEnd; c += 1) {
        const pt = srcRow[c];
        edgeGroup.appendChild(
          svgEl("path", {
            class: edgeClass,
            d: `M ${pt.cx.toFixed(1)} ${y1.toFixed(1)} L ${srcMidX.toFixed(1)} ${midY.toFixed(1)}`,
          }),
        );
      }

      if (st.insertLen > 0) {
        const dstStart = Math.max(0, Math.min(dstRow.length - 1, st.replaceStart));
        const dstEnd = Math.max(
          dstStart,
          Math.min(dstRow.length - 1, st.replaceStart + st.insertLen - 1),
        );
        for (let c = dstStart; c <= dstEnd; c += 1) {
          const pt = dstRow[c];
          edgeGroup.appendChild(
            svgEl("path", {
              class: edgeClass,
              d: `M ${srcMidX.toFixed(1)} ${midY.toFixed(1)} L ${pt.cx.toFixed(1)} ${y2.toFixed(1)}`,
            }),
          );
        }
      } else {
        let anchorX;
        if (forms[sIdx + 1].length === 0) {
          anchorX = dstRow[0].cx;
        } else if (st.replaceStart <= 0) {
          anchorX = Math.max(LEFT_GUTTER, dstRow[0].x - BOX_GAP / 2);
        } else if (st.replaceStart >= dstRow.length) {
          const lastBox = dstRow[dstRow.length - 1];
          anchorX = lastBox.x + lastBox.w + BOX_GAP / 2;
        } else {
          const leftBox = dstRow[st.replaceStart - 1];
          const rightBox = dstRow[st.replaceStart];
          anchorX = (leftBox.x + leftBox.w + rightBox.x) / 2;
        }
        edgeGroup.appendChild(
          svgEl("path", {
            class: edgeClass,
            d: `M ${srcMidX.toFixed(1)} ${midY.toFixed(1)} L ${anchorX.toFixed(1)} ${y2.toFixed(1)}`,
          }),
        );
      }
    }

    for (let rIdx = 0; rIdx < forms.length; rIdx += 1) {
      const rowBoxes = rowLayouts[rIdx];
      const y = PAD_Y + rIdx * ROW_H;
      const caption = captions[rIdx];
      const capEl = svgEl(
        "text",
        {
          class: "grm-svg-dag-caption",
          x: 10,
          y: (y + BOX_H / 2).toFixed(1),
        },
        caption.length > CAP_MAX ? `${caption.slice(0, CAP_MAX - 1)}…` : caption,
      );
      if (caption.length > CAP_MAX) {
        capEl.appendChild(svgEl("title", {}, caption));
      }
      nodeGroup.appendChild(capEl);

      const prevStep = rIdx > 0 ? steps[rIdx - 1] : null;
      const nextStep = rIdx < steps.length ? steps[rIdx] : null;

      for (let cIdx = 0; cIdx < rowBoxes.length; cIdx += 1) {
        const box = rowBoxes[cIdx];
        const tok = box.tok;
        const isNt = tok !== EPSILON && grammar.isNonterminal(tok);
        const isReplacedHere =
          nextStep &&
          nextStep.step === currentStep &&
          cIdx >= nextStep.replaceStart &&
          cIdx < nextStep.replaceStart + nextStep.replaceLen;
        const isInsertedHere =
          prevStep &&
          prevStep.step === currentStep &&
          ((prevStep.insertLen > 0 &&
            cIdx >= prevStep.replaceStart &&
            cIdx < prevStep.replaceStart + prevStep.insertLen) ||
            (prevStep.insertLen === 0 && forms[rIdx].length === 0 && cIdx === 0));
        const isFuture = rIdx > currentStep;

        let rectClass = isNt ? "grm-svg-node-nt" : "grm-svg-node-term";
        let textClass = isNt ? "grm-svg-label" : "grm-svg-label grm-svg-label-term";
        if (tok === EPSILON) {
          rectClass = "grm-svg-node-eps";
          textClass = "grm-svg-label grm-svg-label-eps";
        } else if (isReplacedHere) {
          rectClass = "grm-svg-node-nt grm-svg-node-nt-active";
          textClass = "grm-svg-label";
        } else if (isInsertedHere) {
          rectClass = isNt
            ? "grm-svg-node-nt grm-svg-node-nt-active"
            : "grm-svg-node-term grm-svg-node-term-active";
        } else if (isFuture) {
          rectClass = "grm-svg-node-nt grm-svg-node-nt-future";
          textClass = "grm-svg-label grm-svg-label-future";
        }

        nodeGroup.appendChild(
          svgEl("rect", {
            class: rectClass,
            x: box.x.toFixed(1),
            y: y.toFixed(1),
            width: box.w,
            height: BOX_H,
            rx: isNt ? 13 : 5,
            ry: isNt ? 13 : 5,
          }),
        );
        nodeGroup.appendChild(
          svgEl(
            "text",
            {
              class: textClass,
              x: box.cx.toFixed(1),
              y: box.cy.toFixed(1),
            },
            tok,
          ),
        );
      }
    }

    return svg;
  }

  // ---- Interactive DOM Application ----
  function mountGrammarDesigner(root) {
    if (!root || typeof document === "undefined") return;
    const dom = (window.UniSuite && window.UniSuite.dom) || null;
    if (!dom) return;

    const el = dom.el;
    const clear = dom.clear;
    const announce = dom.announce || (() => {});

    const state = {
      activePresetId: PRESETS[2].id, // Start on Chytil Arithmetic Expressions a*(a+a)
      rulesText: PRESETS[2].rulesText,
      rowsDraft: [],
      explicitStart: "",
      editorMode: "text", // "text" | "rows"
      wordInput: PRESETS[2].defaultWord,
      direction: "left", // "left" | "right"
      progressiveTree: false,
      activeTransformTab: "npda", // "npda" | "bnf" | "latex"
      currentStep: 0,
      playTimer: null,
      grammar: null,
      classification: null,
      derivation: null,
      samples: [],
    };

    function stopPlayback() {
      if (state.playTimer !== null) {
        window.clearInterval(state.playTimer);
        state.playTimer = null;
      }
    }

    // Build static top-level shell once so inputs keep focus smoothly
    clear(root);

    // 1. Preset bar
    const presetStrip = el("div", {
      className: "tab-strip grm-preset-strip",
      role: "group",
      "aria-label": "Předvolby gramatik (Barilla / Chytil)",
    });
    const presetButtons = new Map();
    for (const preset of PRESETS) {
      const btn = el(
        "button",
        {
          type: "button",
          className: "tab-pill",
          "aria-pressed": preset.id === state.activePresetId ? "true" : "false",
          title: `${preset.title} — ${preset.description}`,
          onClick: () => {
            stopPlayback();
            state.activePresetId = preset.id;
            state.rulesText = preset.rulesText;
            state.explicitStart = "";
            state.wordInput = preset.defaultWord;
            rulesTextarea.value = preset.rulesText;
            wordField.value = preset.defaultWord;
            updatePresetPressed();
            recomputeAll(true);
            announce(`Načtena předvolba ${preset.title}.`);
          },
        },
        preset.label,
      );
      presetButtons.set(preset.id, btn);
      presetStrip.appendChild(btn);
    }

    function updatePresetPressed() {
      for (const [id, btn] of presetButtons.entries()) {
        btn.setAttribute("aria-pressed", id === state.activePresetId ? "true" : "false");
      }
    }

    const presetBar = el(
      "div",
      { className: "grm-preset-bar" },
      el("span", { className: "grm-preset-label" }, "Předvolby TZI:"),
      presetStrip,
    );

    // 2. Formal summary card
    const summaryStatusEl = el("div", { className: "grm-summary-status" });
    const startSelect = el("select", {
      id: "grm-start-select",
      className: "grm-start-select",
      "aria-label": "Počáteční symbol S",
      onChange: () => {
        stopPlayback();
        state.explicitStart = startSelect.value;
        recomputeAll(true);
      },
    });
    const piValEl = el("span", { className: "grm-tuple-val" }, "∅");
    const sigmaValEl = el("span", { className: "grm-tuple-val" }, "∅");
    const rulesCountValEl = el("span", { className: "grm-tuple-val" }, "0");

    const summaryCard = el(
      "section",
      { className: "grm-summary-card", "aria-label": "Souhrn gramatiky G = (Π, Σ, S, P)" },
      summaryStatusEl,
      el(
        "div",
        { className: "grm-tuple-strip" },
        el(
          "span",
          { className: "grm-tuple-item" },
          el("span", { className: "grm-tuple-key" }, "Π ="),
          piValEl,
        ),
        el(
          "span",
          { className: "grm-tuple-item" },
          el("span", { className: "grm-tuple-key" }, "Σ ="),
          sigmaValEl,
        ),
        el(
          "span",
          { className: "grm-tuple-item" },
          el("label", { className: "grm-tuple-key", for: "grm-start-select" }, "S ="),
          startSelect,
        ),
        el(
          "span",
          { className: "grm-tuple-item" },
          el("span", { className: "grm-tuple-key" }, "|P| ="),
          rulesCountValEl,
        ),
      ),
    );

    // 3. Left column: Rules editor + Chomsky classifier
    const modeTextBtn = el(
      "button",
      {
        type: "button",
        className: "tab-pill",
        "aria-pressed": "true",
        onClick: () => setEditorMode("text"),
      },
      "Text",
    );
    const modeRowsBtn = el(
      "button",
      {
        type: "button",
        className: "tab-pill",
        "aria-pressed": "false",
        onClick: () => setEditorMode("rows"),
      },
      "Řádky",
    );

    const rulesTextarea = el("textarea", {
      id: "grm-rules-input",
      className: "grm-textarea",
      rows: "7",
      spellcheck: "false",
      autocomplete: "off",
      "aria-describedby": "grm-rules-help",
      onInput: () => {
        stopPlayback();
        state.activePresetId = "";
        state.rulesText = rulesTextarea.value;
        updatePresetPressed();
        recomputeAll(true);
      },
    });
    rulesTextarea.value = state.rulesText;

    function insertAtCursor(snippet) {
      if (state.editorMode !== "text") {
        setEditorMode("text");
      }
      const start = rulesTextarea.selectionStart || 0;
      const end = rulesTextarea.selectionEnd || 0;
      const cur = rulesTextarea.value;
      rulesTextarea.value = cur.slice(0, start) + snippet + cur.slice(end);
      const caret = start + snippet.length;
      rulesTextarea.setSelectionRange(caret, caret);
      rulesTextarea.focus();
      state.activePresetId = "";
      state.rulesText = rulesTextarea.value;
      updatePresetPressed();
      recomputeAll(true);
    }

    const textEditorWrap = el(
      "div",
      { className: "grm-col" },
      el("label", { className: "visually-hidden", for: "grm-rules-input" }, "Přepisovací pravidla P"),
      el(
        "div",
        { className: "grm-insert-bar" },
        el(
          "div",
          { className: "grm-insert-group", role: "group", "aria-label": "Vložit symbol" },
          el(
            "button",
            { type: "button", className: "btn btn-secondary btn-sm", onClick: () => insertAtCursor(" -> ") },
            "→",
          ),
          el(
            "button",
            { type: "button", className: "btn btn-secondary btn-sm", onClick: () => insertAtCursor(" | ") },
            "|",
          ),
          el(
            "button",
            { type: "button", className: "btn btn-secondary btn-sm", onClick: () => insertAtCursor(EPSILON) },
            EPSILON,
          ),
        ),
        el(
          "button",
          {
            type: "button",
            className: "btn btn-ghost btn-sm",
            onClick: () => {
              if (!state.grammar || !state.grammar.groupedRows.length) return;
              stopPlayback();
              const normalized = state.grammar.groupedRows
                .map((row) => `${row.lhsText} -> ${row.rhsText}`)
                .join("\n");
              state.rulesText = normalized;
              rulesTextarea.value = normalized;
              recomputeAll(true);
              announce("Pravidla byla normalizována.");
            },
          },
          "Normalizovat",
        ),
      ),
      rulesTextarea,
      el(
        "p",
        { id: "grm-rules-help", className: "grm-help-text" },
        "Velká písmena = neterminály Π (podporuje i S', A_1, <expr>), malá písmena a znaky = terminály Σ. Šipky: ->, → nebo ::=; prázdné slovo: ε, eps nebo lambda.",
      ),
    );

    const rowsEditorContainer = el("div", { className: "grm-rows-editor", hidden: true });
    const parseErrorsEl = el("div", {
      className: "grm-error-list",
      role: "alert",
      hidden: true,
    });

    function deriveDraftFromText(text, grammar) {
      if (!text || !text.trim()) return [];
      if (grammar && grammar.errors.length === 0 && grammar.groupedRows.length > 0) {
        return grammar.groupedRows.map((g) => ({ lhs: g.lhsText, rhs: g.rhsText }));
      }
      const rows = [];
      for (const rawLine of String(text).split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith("//")) continue;
        const m = line.match(/^(.*?)\s*(?:->|→|::=)\s*(.*)$/);
        if (m) {
          rows.push({ lhs: m[1].trim(), rhs: m[2].trim() });
        } else {
          rows.push({ lhs: line, rhs: "" });
        }
      }
      return rows;
    }

    function setEditorMode(mode) {
      state.editorMode = mode;
      modeTextBtn.setAttribute("aria-pressed", mode === "text" ? "true" : "false");
      modeRowsBtn.setAttribute("aria-pressed", mode === "rows" ? "true" : "false");
      textEditorWrap.hidden = mode !== "text";
      rowsEditorContainer.hidden = mode !== "rows";
      if (mode === "rows") {
        state.rowsDraft = deriveDraftFromText(state.rulesText, state.grammar);
        renderRowsEditor();
      }
    }

    function syncFromRows() {
      const nextText = state.rowsDraft
        .filter((r) => r.lhs.trim() || r.rhs.trim())
        .map((r) => `${r.lhs.trim()} -> ${r.rhs.trim() || EPSILON}`)
        .join("\n");
      stopPlayback();
      state.activePresetId = "";
      state.rulesText = nextText;
      rulesTextarea.value = nextText;
      updatePresetPressed();
      recomputeAll(true, true);
    }

    function renderRowsEditor() {
      clear(rowsEditorContainer);
      const rows = state.rowsDraft;

      if (rows.length === 0) {
        rowsEditorContainer.appendChild(
          el(
            "p",
            { className: "grm-help-text" },
            "Zatím nejsou zadána žádná pravidla. Přidejte řádek níže nebo načtěte předvolbu.",
          ),
        );
      }

      rows.forEach((row, idx) => {
        const lhsInput = el("input", {
          type: "text",
          className: "grm-input",
          value: row.lhs,
          "aria-label": `Levá strana řádku ${idx + 1}`,
          placeholder: "S",
          spellcheck: "false",
          onInput: () => {
            row.lhs = lhsInput.value;
            syncFromRows();
          },
        });
        const rhsInput = el("input", {
          type: "text",
          className: "grm-input",
          value: row.rhs,
          "aria-label": `Pravá strana řádku ${idx + 1}`,
          placeholder: "aS | ε",
          spellcheck: "false",
          onInput: () => {
            row.rhs = rhsInput.value;
            syncFromRows();
          },
        });
        const delBtn = el(
          "button",
          {
            type: "button",
            className: "btn btn-ghost btn-sm",
            "aria-label": `Odebrat řádek ${idx + 1}`,
            onClick: () => {
              state.rowsDraft.splice(idx, 1);
              syncFromRows();
              renderRowsEditor();
            },
          },
          "×",
        );

        rowsEditorContainer.appendChild(
          el(
            "div",
            { className: "grm-rule-row" },
            el("span", { className: "grm-rule-num" }, `${idx + 1}.`),
            lhsInput,
            el("span", { className: "grm-rule-arrow", "aria-hidden": "true" }, "→"),
            rhsInput,
            delBtn,
          ),
        );
      });

      rowsEditorContainer.appendChild(
        el(
          "div",
          { className: "grm-panel-actions" },
          el(
            "button",
            {
              type: "button",
              className: "btn btn-secondary btn-sm",
              onClick: () => {
                state.rowsDraft.push({ lhs: "A", rhs: EPSILON });
                syncFromRows();
                renderRowsEditor();
              },
            },
            "+ Přidat řádek pravidla",
          ),
        ),
      );
    }

    const editorPanel = el(
      "section",
      { className: "grm-panel", "aria-labelledby": "grm-h-rules" },
      el(
        "div",
        { className: "grm-panel-head" },
        el("h2", { id: "grm-h-rules", className: "grm-panel-title" }, "Přepisovací pravidla P"),
        el(
          "div",
          { className: "tab-strip", role: "group", "aria-label": "Režim editoru pravidel" },
          modeTextBtn,
          modeRowsBtn,
        ),
      ),
      textEditorWrap,
      rowsEditorContainer,
      parseErrorsEl,
    );

    // Chomsky hierarchy panel
    const classifyNoteEl = el("p", { className: "grm-classify-note" });
    const classifySubnoteEl = el("p", { className: "grm-classify-subnote", hidden: true });
    const classifyTbody = el("tbody");
    const classifyPanel = el(
      "section",
      { className: "grm-panel", "aria-labelledby": "grm-h-chomsky" },
      el(
        "div",
        { className: "grm-panel-head" },
        el(
          "h2",
          { id: "grm-h-chomsky", className: "grm-panel-title" },
          "Chomského hierarchie (L₀–L₃)",
        ),
      ),
      classifyNoteEl,
      classifySubnoteEl,
      el(
        "div",
        {
          className: "grm-table-wrap",
          tabindex: "0",
          role: "region",
          "aria-label": "Tabulka klasifikace pravidel",
        },
        el(
          "table",
          { className: "grm-table" },
          el(
            "thead",
            {},
            el(
              "tr",
              {},
              el("th", { scope: "col" }, "#"),
              el("th", { scope: "col" }, "Pravidlo"),
              el("th", { scope: "col" }, "Třída"),
              el("th", { scope: "col" }, "Analýza pravidla"),
            ),
          ),
          classifyTbody,
        ),
      ),
    );

    // 4. Right column: Word Derivation Simulator & SVG Parse Tree
    const dirLeftBtn = el(
      "button",
      {
        type: "button",
        className: "tab-pill",
        "aria-pressed": "true",
        onClick: () => setDirection("left"),
      },
      "Levá derivace",
    );
    const dirRightBtn = el(
      "button",
      {
        type: "button",
        className: "tab-pill",
        "aria-pressed": "false",
        onClick: () => setDirection("right"),
      },
      "Pravá derivace",
    );

    function setDirection(dir) {
      if (state.classification && state.classification.valid && !state.classification.isCfg) {
        return;
      }
      if (state.direction === dir) return;
      stopPlayback();
      state.direction = dir;
      dirLeftBtn.setAttribute("aria-pressed", dir === "left" ? "true" : "false");
      dirRightBtn.setAttribute("aria-pressed", dir === "right" ? "true" : "false");
      runDerivation(true);
    }

    const wordField = el("input", {
      id: "grm-word-input",
      type: "text",
      className: "grm-input",
      value: state.wordInput,
      placeholder: "Zadejte testované slovo w (prázdné = ε)",
      autocomplete: "off",
      spellcheck: "false",
    });

    const simForm = el(
      "form",
      {
        className: "grm-sim-form",
        onSubmit: (e) => {
          e.preventDefault();
          stopPlayback();
          state.wordInput = wordField.value;
          runDerivation(true);
        },
      },
      el("label", { className: "visually-hidden", for: "grm-word-input" }, "Testované slovo w"),
      el(
        "div",
        { className: "grm-word-input-wrap" },
        wordField,
        el(
          "button",
          {
            type: "button",
            className: "btn btn-secondary btn-sm",
            title: "Otestovat prázdné slovo ε",
            onClick: () => {
              stopPlayback();
              wordField.value = "";
              state.wordInput = "";
              runDerivation(true);
            },
          },
          EPSILON,
        ),
      ),
      el("button", { type: "submit", className: "btn btn-primary btn-sm" }, "Odvozovat"),
    );

    const samplesListEl = el("div", { className: "grm-samples-list" });
    const samplesBlock = el(
      "div",
      { className: "grm-samples-block" },
      el("span", { className: "grm-samples-label" }, "Nejkratší generovaná slova L(G) (kliknutím otestujte):"),
      samplesListEl,
    );

    const verdictEl = el("div", { className: "grm-verdict", role: "status" });
    const parseCodesEl = el("div", { className: "grm-parse-codes", hidden: true });

    // Step playback controls
    const stepFirstBtn = el(
      "button",
      {
        type: "button",
        className: "btn btn-secondary btn-sm",
        "aria-label": "První krok (začátek)",
        onClick: () => goToStep(0),
      },
      "|◀",
    );
    const stepPrevBtn = el(
      "button",
      {
        type: "button",
        className: "btn btn-secondary btn-sm",
        "aria-label": "Předchozí krok",
        onClick: () => goToStep(state.currentStep - 1),
      },
      "◀",
    );
    const playToggleBtn = el(
      "button",
      {
        type: "button",
        className: "btn btn-secondary btn-sm",
        onClick: () => togglePlayback(),
      },
      "▶ Přehrát",
    );
    const stepNextBtn = el(
      "button",
      {
        type: "button",
        className: "btn btn-secondary btn-sm",
        "aria-label": "Další krok",
        onClick: () => goToStep(state.currentStep + 1),
      },
      "▶",
    );
    const stepLastBtn = el(
      "button",
      {
        type: "button",
        className: "btn btn-secondary btn-sm",
        "aria-label": "Poslední krok (celé odvození)",
        onClick: () => {
          const total = state.derivation && state.derivation.steps ? state.derivation.steps.length : 0;
          goToStep(total);
        },
      },
      "▶|",
    );
    const playbackStatusEl = el("span", { className: "grm-playback-status" });
    const playbackBar = el(
      "div",
      { className: "grm-playback-bar", hidden: true },
      el(
        "div",
        { className: "grm-playback-controls" },
        stepFirstBtn,
        stepPrevBtn,
        playToggleBtn,
        stepNextBtn,
        stepLastBtn,
      ),
      playbackStatusEl,
    );

    const treeModeFullBtn = el(
      "button",
      {
        type: "button",
        className: "tab-pill",
        "aria-pressed": "true",
        onClick: () => setProgressiveTree(false),
      },
      "Celý strom",
    );
    const treeModeProgBtn = el(
      "button",
      {
        type: "button",
        className: "tab-pill",
        "aria-pressed": "false",
        onClick: () => setProgressiveTree(true),
      },
      "Postupně",
    );
    const treeModeStrip = el(
      "div",
      { className: "tab-strip", role: "group", "aria-label": "Režim vykreslení stromu" },
      treeModeFullBtn,
      treeModeProgBtn,
    );
    const treeTitleEl = el("h3", { className: "grm-sub-title" }, "Strom odvození");
    const treeViewport = el("div", {
      className: "grm-tree-viewport",
      tabindex: "0",
      role: "region",
      "aria-label": "Plátno stromu odvození",
    });

    function setProgressiveTree(flag) {
      state.progressiveTree = flag;
      treeModeFullBtn.setAttribute("aria-pressed", flag ? "false" : "true");
      treeModeProgBtn.setAttribute("aria-pressed", flag ? "true" : "false");
      renderDerivationViews();
    }

    const stepsListEl = el("div", {
      className: "grm-steps-list",
      tabindex: "0",
      role: "region",
      "aria-label": "Seznam kroků derivace",
    });
    const stepsWrap = el(
      "div",
      { className: "grm-steps-wrap", hidden: true },
      el("h3", { className: "grm-sub-title" }, "Kroky derivace (větné formy)"),
      stepsListEl,
    );

    const simPanel = el(
      "section",
      { className: "grm-panel", "aria-labelledby": "grm-h-sim" },
      el(
        "div",
        { className: "grm-panel-head" },
        el("h2", { id: "grm-h-sim", className: "grm-panel-title" }, "Simulátor odvození a strom"),
        el(
          "div",
          { className: "tab-strip", role: "group", "aria-label": "Směr derivace" },
          dirLeftBtn,
          dirRightBtn,
        ),
      ),
      simForm,
      samplesBlock,
      verdictEl,
      parseCodesEl,
      playbackBar,
      el(
        "div",
        { className: "grm-tree-stage" },
        el("div", { className: "grm-tree-head" }, treeTitleEl, treeModeStrip),
        treeViewport,
      ),
      stepsWrap,
    );

    // 5. Study Transforms Panel (NPDA / BNF & EBNF / LaTeX)
    const tabDefs = [
      { id: "npda", label: "1-stavový NPDA (Věta 4.5.1)" },
      { id: "bnf", label: "BNF / EBNF" },
      { id: "latex", label: "Export LaTeX" },
    ];
    const transformTabBtns = new Map();
    const transformTabStrip = el("div", {
      className: "tab-strip",
      role: "tablist",
      "aria-label": "Studijní převody gramatiky",
    });

    function selectTransformTab(tabId, shouldFocus) {
      state.activeTransformTab = tabId;
      for (const [tid, tbtn] of transformTabBtns.entries()) {
        const active = tid === tabId;
        tbtn.setAttribute("aria-selected", active ? "true" : "false");
        tbtn.setAttribute("tabindex", active ? "0" : "-1");
        if (active && shouldFocus) {
          tbtn.focus();
        }
      }
      renderTransformPanel();
    }

    for (const def of tabDefs) {
      const btn = el(
        "button",
        {
          type: "button",
          id: `grm-tab-${def.id}`,
          className: "tab-pill",
          role: "tab",
          tabindex: def.id === state.activeTransformTab ? "0" : "-1",
          "aria-selected": def.id === state.activeTransformTab ? "true" : "false",
          "aria-controls": "grm-transform-tabpanel",
          onClick: () => selectTransformTab(def.id, false),
        },
        def.label,
      );
      transformTabBtns.set(def.id, btn);
      transformTabStrip.appendChild(btn);
    }

    transformTabStrip.addEventListener("keydown", (e) => {
      if (
        e.key !== "ArrowLeft" &&
        e.key !== "ArrowRight" &&
        e.key !== "Home" &&
        e.key !== "End"
      ) {
        return;
      }
      const idx = tabDefs.findIndex((d) => d.id === state.activeTransformTab);
      const curIdx = idx >= 0 ? idx : 0;
      let nextIdx = curIdx;
      if (e.key === "ArrowRight") {
        nextIdx = (curIdx + 1) % tabDefs.length;
      } else if (e.key === "ArrowLeft") {
        nextIdx = (curIdx - 1 + tabDefs.length) % tabDefs.length;
      } else if (e.key === "Home") {
        nextIdx = 0;
      } else if (e.key === "End") {
        nextIdx = tabDefs.length - 1;
      }
      e.preventDefault();
      selectTransformTab(tabDefs[nextIdx].id, true);
    });

    const transformBody = el("div", {
      id: "grm-transform-tabpanel",
      className: "grm-transform-body",
      role: "tabpanel",
      "aria-labelledby": `grm-tab-${state.activeTransformTab}`,
    });

    const transformsPanel = el(
      "section",
      { className: "grm-panel", "aria-labelledby": "grm-h-transforms" },
      el(
        "div",
        { className: "grm-panel-head" },
        el(
          "h2",
          { id: "grm-h-transforms", className: "grm-panel-title" },
          "Studijní převody (Barilla / Chytil)",
        ),
        transformTabStrip,
      ),
      transformBody,
    );

    // Assemble main layout
    root.appendChild(presetBar);
    root.appendChild(summaryCard);
    root.appendChild(
      el(
        "div",
        { className: "grm-workspace" },
        el("div", { className: "grm-col" }, editorPanel, classifyPanel),
        el("div", { className: "grm-col" }, simPanel),
      ),
    );
    root.appendChild(transformsPanel);

    // ---- Rendering helpers ----
    function copyToClipboard(text, label) {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        navigator.clipboard
          .writeText(text)
          .then(() => announce(`${label} zkopírováno do schránky.`))
          .catch(() => announce("Nepodařilo se zkopírovat do schránky.", true));
      }
    }

    function renderSummaryAndClassifier() {
      const g = state.grammar;
      const cls = state.classification;

      clear(summaryStatusEl);
      summaryStatusEl.appendChild(
        el("span", { className: `grm-type-badge ${cls.badgeClass}` }, cls.label),
      );
      for (const prop of cls.properties) {
        summaryStatusEl.appendChild(el("span", { className: "grm-meta-chip" }, prop));
      }

      piValEl.textContent = g.nonterminals.length > 0 ? `{ ${g.nonterminals.join(", ")} }` : "∅";
      sigmaValEl.textContent = g.terminals.length > 0 ? `{ ${g.terminals.join(", ")} }` : "∅";
      rulesCountValEl.textContent = String(g.rules.length);

      clear(startSelect);
      if (g.nonterminals.length === 0) {
        startSelect.appendChild(el("option", { value: "" }, "—"));
        startSelect.disabled = true;
      } else {
        startSelect.disabled = false;
        for (const nt of g.nonterminals) {
          const opt = el("option", { value: nt }, nt);
          if (nt === g.startSymbol) opt.selected = true;
          startSelect.appendChild(opt);
        }
      }

      if (g.errors.length > 0) {
        clear(parseErrorsEl);
        for (const err of g.errors) {
          parseErrorsEl.appendChild(el("div", {}, err));
        }
        parseErrorsEl.hidden = false;
      } else {
        parseErrorsEl.hidden = true;
      }

      classifyNoteEl.textContent = cls.summary;
      if (cls.subnote) {
        classifySubnoteEl.textContent = cls.subnote;
        classifySubnoteEl.hidden = false;
      } else {
        classifySubnoteEl.hidden = true;
      }

      const disableDir = Boolean(cls.valid && !cls.isCfg);
      dirLeftBtn.disabled = disableDir;
      dirRightBtn.disabled = disableDir;
      if (disableDir) {
        const dirMsg =
          "Levá a pravá derivace jsou definovány jen pro bezkontextové a regulární gramatiky (L₂/L₃); pro L₀/L₁ se hledá nejkratší cesta.";
        dirLeftBtn.setAttribute("title", dirMsg);
        dirRightBtn.setAttribute("title", dirMsg);
      } else {
        dirLeftBtn.removeAttribute("title");
        dirRightBtn.removeAttribute("title");
      }

      clear(classifyTbody);
      if (cls.ruleDetails.length === 0) {
        classifyTbody.appendChild(
          el("tr", {}, el("td", { colSpan: "4" }, "Žádná platná pravidla k analýze.")),
        );
      } else {
        for (const rd of cls.ruleDetails) {
          classifyTbody.appendChild(
            el(
              "tr",
              {},
              el("td", { className: "mono" }, `(${rd.index})`),
              el("td", { className: "grm-rule-code" }, rd.ruleText),
              el("td", {}, el("span", { className: `grm-mini-tag ${rd.tagClass}` }, rd.tag)),
              el("td", {}, rd.note),
            ),
          );
        }
      }
    }

    function renderSamples() {
      clear(samplesListEl);
      if (!state.samples || state.samples.length === 0) {
        samplesListEl.appendChild(
          el("span", { className: "grm-help-text" }, "Nenalezena žádná krátká terminální slova."),
        );
        return;
      }
      for (const sample of state.samples) {
        samplesListEl.appendChild(
          el(
            "button",
            {
              type: "button",
              className: "grm-sample-chip",
              onClick: () => {
                stopPlayback();
                wordField.value = sample.raw;
                state.wordInput = sample.raw;
                runDerivation(true);
              },
            },
            sample.display,
          ),
        );
      }
    }

    function buildHighlightedForm(tokens, startIdx, len, highlightClass) {
      const frag = document.createDocumentFragment();
      if (!tokens || tokens.length === 0) {
        if (len === 0 && highlightClass) {
          frag.appendChild(el("span", { className: highlightClass }, EPSILON));
        } else {
          frag.appendChild(document.createTextNode(EPSILON));
        }
        return frag;
      }
      if (startIdx < 0 || !highlightClass) {
        frag.appendChild(document.createTextNode(formatTokens(tokens)));
        return frag;
      }
      const prefix = tokens.slice(0, startIdx);
      const mid = tokens.slice(startIdx, startIdx + len);
      const suffix = tokens.slice(startIdx + len);
      const midFirstTok = mid.length > 0 ? mid[0] : EPSILON;
      const midLastTok = mid.length > 0 ? mid[mid.length - 1] : EPSILON;

      if (prefix.length > 0) {
        const preSpace = needsTokenSpace(prefix[prefix.length - 1], midFirstTok) ? " " : "";
        frag.appendChild(document.createTextNode(formatTokens(prefix) + preSpace));
      }
      frag.appendChild(
        el("span", { className: highlightClass }, mid.length > 0 ? formatTokens(mid) : EPSILON),
      );
      if (suffix.length > 0) {
        const sufSpace = needsTokenSpace(midLastTok, suffix[0]) ? " " : "";
        frag.appendChild(document.createTextNode(sufSpace + formatTokens(suffix)));
      }
      return frag;
    }

    function renderDerivationViews() {
      const res = state.derivation;
      clear(verdictEl);
      clear(parseCodesEl);
      clear(treeViewport);
      clear(stepsListEl);

      if (!res) return;

      verdictEl.className = "grm-verdict";
      if (res.status === "accepted") {
        verdictEl.classList.add("grm-verdict-ok");
      } else if (res.status === "rejected") {
        verdictEl.classList.add("grm-verdict-err");
      } else {
        verdictEl.classList.add("grm-verdict-warn");
      }

      verdictEl.appendChild(el("span", { className: "grm-verdict-main" }, res.message));

      if (res.status !== "accepted" || !res.steps || res.steps.length === 0) {
        parseCodesEl.hidden = true;
        playbackBar.hidden = true;
        stepsWrap.hidden = true;
        treeModeStrip.hidden = true;
        treeViewport.appendChild(
          el(
            "p",
            { className: "grm-tree-empty" },
            res.status === "accepted"
              ? "Triviální odvození bez kroků."
              : "Strom odvození se zobrazí po nalezení platné derivace slova w ∈ L(G).",
          ),
        );
        return;
      }

      const totalSteps = res.steps.length;
      if (state.currentStep < 0) state.currentStep = 0;
      if (state.currentStep > totalSteps) state.currentStep = totalSteps;

      const stepUnit = totalSteps === 1 ? "krok" : totalSteps <= 4 ? "kroky" : "kroků";
      const dirLabel = res.isCfg
        ? `${state.direction === "left" ? "Levá" : "Pravá"} derivace`
        : "Odvození (nejkratší cesta)";
      verdictEl.appendChild(
        el(
          "span",
          { className: "grm-verdict-meta" },
          `${dirLabel} · ${totalSteps} ${stepUnit}`,
        ),
      );

      // Left / Right parse sequences for CFG
      if (res.isCfg && res.leftParse && res.rightParse) {
        parseCodesEl.hidden = false;
        parseCodesEl.appendChild(
          el(
            "div",
            {
              className:
                state.direction === "left"
                  ? "grm-parse-box grm-parse-box-active"
                  : "grm-parse-box",
            },
            el("span", { className: "grm-parse-label" }, "Levý rozbor (analýza shora — čísla pravidel)"),
            el("span", { className: "grm-parse-seq" }, res.leftParse.join(", ")),
          ),
        );
        parseCodesEl.appendChild(
          el(
            "div",
            {
              className:
                state.direction === "right"
                  ? "grm-parse-box grm-parse-box-active"
                  : "grm-parse-box",
            },
            el("span", { className: "grm-parse-label" }, "Pravý rozbor (analýza zdola — pravá derivace pozpátku)"),
            el("span", { className: "grm-parse-seq" }, res.rightParse.join(", ")),
          ),
        );
      } else {
        parseCodesEl.hidden = true;
      }

      // Playback bar
      playbackBar.hidden = false;
      stepFirstBtn.disabled = state.currentStep <= 0;
      stepPrevBtn.disabled = state.currentStep <= 0;
      stepNextBtn.disabled = state.currentStep >= totalSteps;
      stepLastBtn.disabled = state.currentStep >= totalSteps;
      playToggleBtn.textContent = state.playTimer !== null ? "❚❚ Pozastavit" : "▶ Přehrát";
      clear(playbackStatusEl);
      playbackStatusEl.appendChild(
        document.createTextNode(`Krok ${state.currentStep} / ${totalSteps}`),
      );
      playbackStatusEl.appendChild(el("kbd", {}, "["));
      playbackStatusEl.appendChild(el("kbd", {}, "]"));

      // SVG tree (CFG) or derivation DAG (Typ 1 / Typ 0)
      if (res.isCfg && res.tree) {
        treeTitleEl.textContent = "Strom odvození (SVG)";
        treeModeStrip.hidden = false;
        treeViewport.appendChild(
          renderCfgTreeSvg(res.tree, res.nodeStepMap, state.currentStep, state.progressiveTree),
        );
      } else {
        treeTitleEl.textContent = "Graf odvození (kontextové / obecné přepisy)";
        treeModeStrip.hidden = true;
        treeViewport.appendChild(renderGeneralDagSvg(res.steps, state.grammar, state.currentStep));
      }

      // Step-by-step sentential forms list
      stepsWrap.hidden = false;
      const startRow = el(
        "button",
        {
          type: "button",
          className: "grm-step-btn",
          "aria-current": state.currentStep === 0 ? "step" : "false",
          onClick: () => goToStep(0),
        },
        el("span", { className: "grm-step-idx" }, "0."),
        el("span", { className: "grm-step-form" }, state.grammar.startSymbol),
        el("span", { className: "grm-step-rule" }, "počáteční symbol"),
      );
      stepsListEl.appendChild(startRow);

      for (const st of res.steps) {
        const formSpan = el("span", { className: "grm-step-form" });
        formSpan.appendChild(
          buildHighlightedForm(st.before, st.replaceStart, st.replaceLen, "grm-tok-replaced"),
        );
        formSpan.appendChild(el("span", { className: "grm-step-arrow" }, `⇒(${st.ruleIndex})`));
        formSpan.appendChild(
          buildHighlightedForm(st.after, st.replaceStart, st.insertLen, "grm-tok-inserted"),
        );

        stepsListEl.appendChild(
          el(
            "button",
            {
              type: "button",
              className: "grm-step-btn",
              "aria-current": state.currentStep === st.step ? "step" : "false",
              onClick: () => goToStep(st.step),
            },
            el("span", { className: "grm-step-idx" }, `${st.step}.`),
            formSpan,
            el("span", { className: "grm-step-rule" }, st.ruleText),
          ),
        );
      }
    }

    function goToStep(stepNum) {
      stopPlayback();
      const total = state.derivation && state.derivation.steps ? state.derivation.steps.length : 0;
      state.currentStep = Math.max(0, Math.min(total, stepNum));
      renderDerivationViews();
    }

    function togglePlayback() {
      const total = state.derivation && state.derivation.steps ? state.derivation.steps.length : 0;
      if (total === 0) return;
      if (state.playTimer !== null) {
        stopPlayback();
        renderDerivationViews();
        return;
      }
      if (state.currentStep >= total) {
        state.currentStep = 0;
        renderDerivationViews();
      }
      state.playTimer = window.setInterval(() => {
        if (state.currentStep >= total) {
          stopPlayback();
          renderDerivationViews();
          return;
        }
        state.currentStep += 1;
        renderDerivationViews();
      }, 700);
      renderDerivationViews();
    }

    function renderTransformPanel() {
      transformBody.setAttribute("aria-labelledby", `grm-tab-${state.activeTransformTab}`);
      clear(transformBody);

      const g = state.grammar;
      const cls = state.classification;

      if (state.activeTransformTab === "npda") {
        const spec = buildNpdaSpec(g, cls);
        if (!spec.applicable) {
          transformBody.appendChild(el("p", { className: "grm-transform-note" }, spec.note));
          return;
        }
        transformBody.appendChild(el("p", { className: "grm-transform-note" }, spec.acceptanceNote));
        transformBody.appendChild(
          el(
            "div",
            {
              className: "grm-npda-tuple",
              tabindex: "0",
              role: "region",
              "aria-label": "Formální 7-tice 1-stavového NPDA",
            },
            spec.tupleText,
          ),
        );
        if (spec.regNote) {
          transformBody.appendChild(el("p", { className: "grm-classify-subnote" }, spec.regNote));
        }

        const tbody = el("tbody");
        for (const row of spec.expandRows.concat(spec.matchRows)) {
          tbody.appendChild(
            el(
              "tr",
              {},
              el("td", { className: "grm-rule-code" }, row.lhs),
              el("td", { className: "grm-rule-code" }, row.rhs),
              el("td", {}, row.kind),
            ),
          );
        }
        transformBody.appendChild(
          el(
            "div",
            {
              className: "grm-table-wrap",
              tabindex: "0",
              role: "region",
              "aria-label": "Přechodová tabulka 1-stavového NPDA",
            },
            el(
              "table",
              { className: "grm-table" },
              el(
                "thead",
                {},
                el(
                  "tr",
                  {},
                  el("th", { scope: "col" }, "Přechod δ(q, vstup, vrchol)"),
                  el("th", { scope: "col" }, "Nový stav a zásobník"),
                  el("th", { scope: "col" }, "Operace (analýza shora)"),
                ),
              ),
              tbody,
            ),
          ),
        );
      } else if (state.activeTransformTab === "bnf") {
        const data = buildBnfAndEbnf(g, cls);
        transformBody.appendChild(el("p", { className: "grm-transform-note" }, data.note));
        if (!data.applicable) {
          transformBody.appendChild(el("pre", { className: "grm-code-pre", tabindex: "0" }, data.bnf));
          return;
        }
        transformBody.appendChild(
          el(
            "div",
            { className: "grm-code-grid" },
            el(
              "div",
              { className: "grm-code-card" },
              el(
                "div",
                { className: "grm-code-head" },
                el("h3", { className: "grm-sub-title" }, "BNF (Backusova–Naurova forma)"),
                el(
                  "button",
                  {
                    type: "button",
                    className: "btn btn-secondary btn-sm",
                    onClick: () => copyToClipboard(data.bnf, "BNF"),
                  },
                  "Kopírovat",
                ),
              ),
              el("pre", { className: "grm-code-pre", tabindex: "0" }, data.bnf),
            ),
            el(
              "div",
              { className: "grm-code-card" },
              el(
                "div",
                { className: "grm-code-head" },
                el("h3", { className: "grm-sub-title" }, "EBNF (iterace { } a volitelné [ ])"),
                el(
                  "button",
                  {
                    type: "button",
                    className: "btn btn-secondary btn-sm",
                    onClick: () => copyToClipboard(data.ebnf, "EBNF"),
                  },
                  "Kopírovat",
                ),
              ),
              el("pre", { className: "grm-code-pre", tabindex: "0" }, data.ebnf),
            ),
          ),
        );
      } else {
        const tex = buildLatexExport(g);
        if (!tex.full) {
          transformBody.appendChild(
            el("p", { className: "grm-transform-note" }, "Zadejte platnou gramatiku pro export LaTeXu."),
          );
          return;
        }
        if (window.UniSuite && window.UniSuite.katex && window.UniSuite.katex.renderMathNode) {
          transformBody.appendChild(
            el(
              "div",
              {
                className: "grm-katex-preview",
                tabindex: "0",
                role: "region",
                "aria-label": "Náhled formální definice gramatiky",
              },
              window.UniSuite.katex.renderMathNode(tex.mathPreview, true),
            ),
          );
        }
        transformBody.appendChild(
          el(
            "div",
            { className: "grm-code-card" },
            el(
              "div",
              { className: "grm-code-head" },
              el("h3", { className: "grm-sub-title" }, "LaTeX definice G = (Π, Σ, S, P)"),
              el(
                "button",
                {
                  type: "button",
                  className: "btn btn-secondary btn-sm",
                  onClick: () => copyToClipboard(tex.full, "LaTeX"),
                },
                "Kopírovat LaTeX",
              ),
            ),
            el("pre", { className: "grm-code-pre", tabindex: "0" }, tex.full),
          ),
        );
      }
    }

    function runDerivation(resetStep) {
      state.derivation = deriveWord(
        state.grammar,
        state.wordInput,
        state.direction,
        state.classification,
      );
      if (resetStep) {
        const total =
          state.derivation && state.derivation.steps ? state.derivation.steps.length : 0;
        state.currentStep = total;
      }
      renderDerivationViews();
    }

    function recomputeAll(resetStep, skipRowsRerender) {
      state.grammar = parseGrammar(state.rulesText, state.explicitStart);
      state.classification = classifyGrammar(state.grammar);
      state.samples = generateSampleWords(state.grammar, 10);
      renderSummaryAndClassifier();
      renderSamples();
      if (state.editorMode === "rows" && !skipRowsRerender) {
        state.rowsDraft = deriveDraftFromText(state.rulesText, state.grammar);
        renderRowsEditor();
      }
      runDerivation(resetStep);
      renderTransformPanel();
    }

    // Capture-phase shortcuts: [ and ] step derivation when not typing or in open dialog.
    // Leaves Ctrl+K, F (reference drawer), and S (scratchpad) untouched.
    document.addEventListener(
      "keydown",
      (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (dom.isEditableTarget(e.target)) return;
        if (document.querySelector("dialog[open]")) return;
        if (!state.derivation || state.derivation.status !== "accepted") return;

        if (e.key === "[") {
          e.preventDefault();
          e.stopImmediatePropagation();
          goToStep(state.currentStep - 1);
        } else if (e.key === "]") {
          e.preventDefault();
          e.stopImmediatePropagation();
          goToStep(state.currentStep + 1);
        }
      },
      { capture: true },
    );

    recomputeAll(true);
  }

  function autoMount() {
    if (typeof document === "undefined") return;
    const root = document.getElementById("tzi-gramatika-app");
    if (root) {
      mountGrammarDesigner(root);
    }
  }

  const api = {
    PRESETS,
    parseGrammar,
    classifyGrammar,
    tokenizeWord,
    deriveWord,
    generateSampleWords,
    buildNpdaSpec,
    buildBnfAndEbnf,
    buildLatexExport,
    formatTokens,
    needsTokenSpace,
    mountGrammarDesigner,
  };

  if (typeof window !== "undefined") {
    window.UniSuite = window.UniSuite || {};
    window.UniSuite.tziGrammar = api;
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", autoMount, { once: true });
    } else {
      autoMount();
    }
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  }
})();
