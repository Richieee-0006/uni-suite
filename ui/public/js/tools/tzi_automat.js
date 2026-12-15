/**
 * Interactive Automaton Designer (Návrhář automatů) for UNI Suite / TZI.
 * - 4-corner HUD + 5-tool dock (1-5 shortcuts), SVG interactive canvas (pan, zoom, drag,
 *   marquee, curved/self-loop edges, start/accept roles, rename, duplicate, undo/redo).
 * - Live DFA / NFA / ε-NFA simulator with step-by-step trace, active state/edge highlight,
 *   batch test words, transition table δ, formal 5-tuple A=(Q, Σ, δ, q0, F), subset
 *   construction (NKA -> DKA), auto-layout, JSON import/export & LaTeX TikZ export.
 * - Strict CSP & Trusted Types ('none'): zero innerHTML, zero inline style=, zero eval.
 */
(() => {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";
  const EPS = "ε";
  const STATE_R = 28;
  const ACCEPT_ARROW_LEN = 44;
  const MAX_STATES = 64;
  const MAX_ALPHABET = 16;
  const MAX_TRANSITIONS = 512;
  const MAX_WORD_LEN = 256;
  const STORAGE_KEY = "uni_tzi_automat_v1";
  const RESERVED_IDS = new Set([
    "__proto__",
    "constructor",
    "prototype",
    "toString",
    "valueOf",
    "hasOwnProperty",
  ]);
  const EPS_TOKENS = new Set(["", "ε", "eps", "epsilon", "λ"]);

  const ns = (window.UniSuite = window.UniSuite || {});

  function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }

  function formatSub(id) {
    return String(id).replace(/\d/g, (d) => "₀₁₂₃₄₅₆₇₈₉"[Number(d)]);
  }

  function isSafeStateId(s) {
    return (
      typeof s === "string" &&
      /^[A-Za-z0-9_′']{1,12}$/.test(s) &&
      !RESERVED_IDS.has(s)
    );
  }

  function parseAlphabet(text) {
    const out = [];
    const seen = new Set();
    for (const ch of [...String(text || "")]) {
      if (/[\s,;]/.test(ch) || EPS_TOKENS.has(ch) || seen.has(ch)) continue;
      seen.add(ch);
      out.push(ch);
      if (out.length >= MAX_ALPHABET) break;
    }
    return out;
  }

  function parseEdgeSymbols(text, alphabet) {
    const tokens = String(text || "")
      .split(/[\s,;]+/)
      .filter(Boolean);
    const out = [];
    const bad = [];
    const seen = new Set();
    for (const raw of tokens) {
      if (EPS_TOKENS.has(raw.toLowerCase())) {
        if (!seen.has(EPS)) {
          seen.add(EPS);
          out.push(EPS);
        }
        continue;
      }
      for (const ch of [...raw]) {
        if (alphabet.includes(ch)) {
          if (!seen.has(ch)) {
            seen.add(ch);
            out.push(ch);
          }
        } else if (!bad.includes(ch)) {
          bad.push(ch);
        }
      }
    }
    return { symbols: sortSymbols(out, alphabet), bad };
  }

  function sortSymbols(symbols, alphabet) {
    const order = new Map(alphabet.map((a, i) => [a, i]));
    return [...new Set(symbols)].sort((a, b) => {
      if (a === EPS && b !== EPS) return 1;
      if (b === EPS && a !== EPS) return -1;
      const ia = order.has(a) ? order.get(a) : 999;
      const ib = order.has(b) ? order.get(b) : 999;
      if (ia !== ib) return ia - ib;
      return a.localeCompare(b);
    });
  }

  function safeParseJson(raw) {
    if (typeof raw !== "string" || !raw || raw.length > 500000) return null;
    try {
      return JSON.parse(raw, (k, v) =>
        RESERVED_IDS.has(k) ? undefined : v
      );
    } catch {
      return null;
    }
  }

  function svgEl(tag, attrs, ...children) {
    const node = document.createElementNS(SVG_NS, tag);
    if (attrs && typeof attrs === "object") {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === null || v === undefined || v === false || k === "style") continue;
        if (k === "dataset" && typeof v === "object") {
          for (const [dk, dv] of Object.entries(v)) {
            if (dv !== null && dv !== undefined) node.dataset[dk] = String(dv);
          }
        } else {
          node.setAttribute(k, String(v));
        }
      }
    }
    for (const child of children) {
      if (child === null || child === undefined || child === false) continue;
      if (Array.isArray(child)) {
        for (const item of child) {
          if (item instanceof Node) node.appendChild(item);
          else if (item !== null && item !== undefined && item !== false) {
            node.appendChild(document.createTextNode(String(item)));
          }
        }
      } else if (child instanceof Node) {
        node.appendChild(child);
      } else {
        node.appendChild(document.createTextNode(String(child)));
      }
    }
    return node;
  }

  function iconSvg(shapes) {
    const kids = shapes.map(([tag, attrs]) => svgEl(tag, attrs));
    return svgEl(
      "svg",
      {
        class: "tzi-aut-ico",
        viewBox: "0 0 24 24",
        "aria-hidden": "true",
      },
      kids
    );
  }

  function setChildren(node, items) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
    const list = Array.isArray(items) ? items : [items];
    for (const item of list) {
      if (item === null || item === undefined || item === false) continue;
      if (Array.isArray(item)) {
        for (const sub of item) {
          if (sub instanceof Node) node.appendChild(sub);
          else if (sub !== null && sub !== undefined && sub !== false) {
            node.appendChild(document.createTextNode(String(sub)));
          }
        }
      } else if (item instanceof Node) {
        node.appendChild(item);
      } else {
        node.appendChild(document.createTextNode(String(item)));
      }
    }
  }

  function freshModel(alphabet = ["0", "1"]) {
    return {
      alphabet: alphabet.slice(),
      states: [],
      start: null,
      accept: [],
      trans: [],
    };
  }

  function cloneModel(m) {
    return {
      alphabet: m.alphabet.slice(),
      states: m.states.map((s) => ({ id: s.id, x: s.x, y: s.y })),
      start: m.start,
      accept: m.accept.slice(),
      trans: m.trans.map((t) => ({
        from: t.from,
        to: t.to,
        symbols: t.symbols.slice(),
      })),
    };
  }

  function sanitizeModel(raw) {
    if (!raw || typeof raw !== "object") return freshModel(["0", "1"]);
    const rawAl = Array.isArray(raw.alphabet) ? raw.alphabet : ["0", "1"];
    const alphabet = [];
    for (const sym of rawAl) {
      const s = String(sym);
      if ([...s].length === 1 && !EPS_TOKENS.has(s) && !alphabet.includes(s)) {
        alphabet.push(s);
        if (alphabet.length >= MAX_ALPHABET) break;
      }
    }
    const out = freshModel(alphabet.length ? alphabet : ["0", "1"]);
    const seenStates = new Set();
    if (Array.isArray(raw.states)) {
      for (const st of raw.states.slice(0, MAX_STATES)) {
        if (!st || typeof st !== "object" || !isSafeStateId(st.id) || seenStates.has(st.id)) {
          continue;
        }
        seenStates.add(st.id);
        const x = Number.isFinite(st.x) ? clamp(Math.round(st.x), 44, 1956) : 200;
        const y = Number.isFinite(st.y) ? clamp(Math.round(st.y), 44, 956) : 260;
        out.states.push({ id: st.id, x, y });
      }
    }
    out.start = isSafeStateId(raw.start) && seenStates.has(raw.start) ? raw.start : null;
    if (Array.isArray(raw.accept)) {
      out.accept = [
        ...new Set(raw.accept.filter((id) => isSafeStateId(id) && seenStates.has(id))),
      ];
    }
    let edgeCount = 0;
    if (Array.isArray(raw.trans)) {
      for (const tr of raw.trans) {
        if (
          !tr ||
          typeof tr !== "object" ||
          !seenStates.has(tr.from) ||
          !seenStates.has(tr.to) ||
          !Array.isArray(tr.symbols)
        ) {
          continue;
        }
        const syms = [];
        for (const sym of tr.symbols) {
          const norm = EPS_TOKENS.has(String(sym)) ? EPS : String(sym);
          if (norm === EPS || out.alphabet.includes(norm)) {
            if (!syms.includes(norm)) syms.push(norm);
          }
        }
        if (!syms.length) continue;
        if (edgeCount + syms.length > MAX_TRANSITIONS) break;
        edgeCount += syms.length;
        const existing = out.trans.find((e) => e.from === tr.from && e.to === tr.to);
        if (existing) {
          existing.symbols = sortSymbols([...existing.symbols, ...syms], out.alphabet);
        } else {
          out.trans.push({
            from: tr.from,
            to: tr.to,
            symbols: sortSymbols(syms, out.alphabet),
          });
        }
      }
    }
    return out;
  }

  // ── Core Automaton Engine (DFA / NFA / ε-NFA) ───────────────────────────────
  const Core = {
    delta(model) {
      const d = Object.create(null);
      for (const s of model.states) {
        if (!s || RESERVED_IDS.has(s.id)) continue;
        d[s.id] = Object.create(null);
      }
      for (const t of model.trans) {
        if (!d[t.from]) continue;
        for (const sym of t.symbols) {
          const cell = (d[t.from][sym] = d[t.from][sym] || []);
          if (!cell.includes(t.to)) cell.push(t.to);
        }
      }
      return d;
    },

    hasEpsilon(model) {
      return model.trans.some((t) => t.symbols.includes(EPS));
    },

    epsClosure(dMap, stateIds) {
      const seen = new Set(stateIds);
      const stack = [...stateIds];
      const epsEdges = [];
      while (stack.length > 0) {
        const cur = stack.pop();
        const targets = (dMap[cur] && dMap[cur][EPS]) || [];
        for (const nxt of targets) {
          epsEdges.push({ from: cur, to: nxt, sym: EPS });
          if (!seen.has(nxt)) {
            seen.add(nxt);
            stack.push(nxt);
          }
        }
      }
      return { states: [...seen].sort(), epsEdges };
    },

    analyze(model) {
      const d = Core.delta(model);
      const hasEps = Core.hasEpsilon(model);
      const missing = [];
      const multi = [];
      const foreign = [];
      let totalTransitions = 0;

      for (const s of model.states) {
        for (const a of model.alphabet) {
          const targets = (d[s.id] && d[s.id][a]) || [];
          totalTransitions += targets.length;
          if (targets.length === 0) missing.push({ q: s.id, a });
          else if (targets.length > 1) multi.push({ q: s.id, a, to: targets });
        }
        const epsTargets = (d[s.id] && d[s.id][EPS]) || [];
        totalTransitions += epsTargets.length;
        for (const sym of Object.keys(d[s.id] || {})) {
          if (sym !== EPS && !model.alphabet.includes(sym)) {
            foreign.push({ q: s.id, a: sym });
          }
        }
      }

      // Reachability from q0
      const reachable = new Set();
      if (model.start && d[model.start]) {
        const queue = [model.start];
        reachable.add(model.start);
        while (queue.length > 0) {
          const cur = queue.shift();
          const row = d[cur] || {};
          for (const targets of Object.values(row)) {
            for (const nxt of targets) {
              if (!reachable.has(nxt)) {
                reachable.add(nxt);
                queue.push(nxt);
              }
            }
          }
        }
      }
      const unreachable = model.states
        .map((s) => s.id)
        .filter((id) => !reachable.has(id));
      const nonEmpty = model.accept.some((id) => reachable.has(id));

      let kind = "dfa-complete";
      let badge = "Úplný DKA";
      let badgeCls = "is-ok";
      let message = "Deterministický a úplný konečný automat.";

      if (!model.states.length) {
        kind = "empty";
        badge = "Prázdný";
        badgeCls = "";
        message = "Přidej stav dvojklikem na plátno nebo nástrojem Stav (3).";
      } else if (!model.start) {
        kind = "error";
        badge = "Chybí q₀";
        badgeCls = "is-err";
        message = "Vyber stav a označ ho jako počáteční.";
      } else if (foreign.length) {
        kind = "error";
        badge = "Neplatný znak";
        badgeCls = "is-err";
        message = `Znak mimo abecedu Σ: ${foreign.map((x) => `${formatSub(x.q)}(${x.a})`).join(", ")}.`;
      } else if (hasEps) {
        kind = "enfa";
        badge = "ε-NKA";
        badgeCls = "is-info";
        message = "Nedeterministický automat s ε-přechody (simulátor počítá ε-uzávěr).";
      } else if (multi.length) {
        kind = "nfa";
        badge = "NKA";
        badgeCls = "is-info";
        const preview = multi
          .slice(0, 3)
          .map((x) => `δ(${formatSub(x.q)}, ${x.a})→{${x.to.map(formatSub).join(",")}}`)
          .join("; ");
        message = `Nedeterministický automat (${preview}${multi.length > 3 ? "…" : ""}).`;
      } else if (missing.length) {
        kind = "dfa-incomplete";
        badge = "Neúplný DKA";
        badgeCls = "is-warn";
        const preview = missing
          .slice(0, 4)
          .map((x) => `δ(${formatSub(x.q)}, ${x.a})`)
          .join(", ");
        message = `Chybí ${missing.length} ${
          missing.length === 1 ? "přechod" : missing.length < 5 ? "přechody" : "přechodů"
        }: ${preview}${missing.length > 4 ? "…" : ""}.`;
      }

      return {
        kind,
        badge,
        badgeCls,
        message,
        hasEps,
        isDeterministic: !hasEps && multi.length === 0,
        isComplete: !hasEps && multi.length === 0 && missing.length === 0,
        missing,
        multi,
        foreign,
        reachable,
        unreachable,
        nonEmpty,
        totalTransitions,
      };
    },

    simulate(model, rawWord) {
      const word = [...String(rawWord || "")].slice(0, MAX_WORD_LEN);
      if (!model.states.length) {
        return {
          ok: false,
          error: "Automat neobsahuje žádný stav.",
          word,
          trace: [],
          accepted: false,
          finalStates: [],
        };
      }
      if (!model.start) {
        return {
          ok: false,
          error: "Není určen počáteční stav q₀.",
          word,
          trace: [],
          accepted: false,
          finalStates: [],
        };
      }
      const d = Core.delta(model);
      const acceptSet = new Set(model.accept);
      const init = Core.epsClosure(d, [model.start]);
      let current = init.states;
      const trace = [
        {
          step: 0,
          symbol: "",
          states: current,
          edges: init.epsEdges,
          foreign: false,
        },
      ];

      for (let i = 0; i < word.length; i += 1) {
        const ch = word[i];
        const foreign = !model.alphabet.includes(ch);
        const direct = new Set();
        const stepEdges = [];
        for (const st of current) {
          const targets = (d[st] && d[st][ch]) || [];
          for (const to of targets) {
            direct.add(to);
            stepEdges.push({ from: st, to, sym: ch });
          }
        }
        const closed = Core.epsClosure(d, [...direct]);
        current = closed.states;
        trace.push({
          step: i + 1,
          symbol: ch,
          states: current,
          edges: [...stepEdges, ...closed.epsEdges],
          foreign,
        });
      }

      const accepted = current.some((st) => acceptSet.has(st));
      return {
        ok: true,
        error: null,
        word,
        trace,
        accepted,
        finalStates: current,
        hasEps: Core.hasEpsilon(model),
      };
    },

    autoLayout(model, viewW = 760, viewH = 460) {
      const out = cloneModel(model);
      const n = out.states.length;
      if (!n) return out;
      const d = Core.delta(out);
      const layers = new Map();
      const order = [];
      if (out.start && d[out.start]) {
        layers.set(out.start, 0);
        order.push(out.start);
        for (let i = 0; i < order.length; i += 1) {
          const cur = order[i];
          const lv = layers.get(cur);
          for (const targets of Object.values(d[cur] || {})) {
            for (const nxt of targets) {
              if (!layers.has(nxt)) {
                layers.set(nxt, lv + 1);
                order.push(nxt);
              }
            }
          }
        }
      }
      let maxLayer = 0;
      for (const lv of layers.values()) maxLayer = Math.max(maxLayer, lv);
      for (const s of out.states) {
        if (!layers.has(s.id)) {
          maxLayer += 1;
          layers.set(s.id, maxLayer);
        }
      }
      const buckets = new Map();
      for (const s of out.states) {
        const lv = layers.get(s.id);
        if (!buckets.has(lv)) buckets.set(lv, []);
        buckets.get(lv).push(s);
      }
      const sortedLayers = [...buckets.keys()].sort((a, b) => a - b);
      const colSpan = Math.min(180, Math.max(130, (viewW - 180) / Math.max(1, sortedLayers.length - 1)));
      const totalW = (sortedLayers.length - 1) * colSpan;
      const startX = Math.max(105, Math.round((viewW - totalW) / 2));
      const centerY = Math.round(viewH * 0.5);

      sortedLayers.forEach((lv, colIdx) => {
        const col = buckets.get(lv);
        const rowGap = col.length > 3 ? 105 : 132;
        const totalH = (col.length - 1) * rowGap;
        const startY = Math.max(92, Math.round(centerY - totalH / 2));
        col.forEach((st, rowIdx) => {
          st.x = clamp(Math.round(startX + colIdx * colSpan), 70, 1900);
          st.y = clamp(Math.round(startY + rowIdx * rowGap), 70, 920);
        });
      });
      return out;
    },

    determinize(model) {
      if (!model.start) return { error: "Pro převod na DKA musí být určen počáteční stav q₀." };
      if (!model.alphabet.length) return { error: "Abeceda Σ nesmí být prázdná." };
      const d = Core.delta(model);
      const acceptSet = new Set(model.accept);
      const startSet = Core.epsClosure(d, [model.start]).states;
      const keyOf = (arr) => arr.join("\u0000");

      const map = new Map();
      const subsets = [];
      const queue = [];

      const register = (arr) => {
        const k = keyOf(arr);
        if (map.has(k)) return map.get(k);
        if (subsets.length >= 32) return null;
        const name = arr.length === 0 ? "qx" : `q${subsets.length}`;
        const uniqueName = [...map.values()].includes(name) ? `s${subsets.length}` : name;
        map.set(k, uniqueName);
        subsets.push({ id: uniqueName, set: arr });
        queue.push({ id: uniqueName, set: arr });
        return uniqueName;
      };

      const startId = register(startSet);
      const rawTrans = [];

      while (queue.length > 0) {
        const cur = queue.shift();
        for (const sym of model.alphabet) {
          const direct = new Set();
          for (const st of cur.set) {
            for (const nxt of (d[st] && d[st][sym]) || []) direct.add(nxt);
          }
          const closed = Core.epsClosure(d, [...direct]).states;
          const targetId = register(closed);
          if (!targetId) {
            return { error: "Podmnožinová konstrukce překročila limit 32 stavů." };
          }
          const ex = rawTrans.find((t) => t.from === cur.id && t.to === targetId);
          if (ex) ex.symbols.push(sym);
          else rawTrans.push({ from: cur.id, to: targetId, symbols: [sym] });
        }
      }

      const dfa = {
        alphabet: model.alphabet.slice(),
        states: subsets.map((s) => ({ id: s.id, x: 200, y: 240 })),
        start: startId,
        accept: subsets
          .filter((s) => s.set.some((orig) => acceptSet.has(orig)))
          .map((s) => s.id),
        trans: rawTrans.map((t) => ({
          ...t,
          symbols: sortSymbols(t.symbols, model.alphabet),
        })),
      };
      return { model: Core.autoLayout(dfa), subsetCount: subsets.length };
    },

    exportJson(model) {
      const transitions = {};
      const d = Core.delta(model);
      for (const s of model.states) {
        const row = {};
        const syms = [...model.alphabet, ...(Core.hasEpsilon(model) ? [EPS] : [])];
        for (const a of syms) {
          const targets = (d[s.id] && d[s.id][a]) || [];
          if (!targets.length) continue;
          row[a] = targets.length === 1 ? targets[0] : targets.slice();
        }
        transitions[s.id] = row;
      }
      const layout = {};
      for (const s of model.states) {
        layout[s.id] = { x: s.x, y: s.y };
      }
      return JSON.stringify(
        {
          states: model.states.map((s) => s.id),
          alphabet: model.alphabet.slice(),
          start: model.start,
          accept: model.accept.slice(),
          transitions,
          layout,
        },
        null,
        2
      );
    },

    importJson(rawText) {
      const data = safeParseJson(rawText);
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        return { error: "Neplatný JSON objekt." };
      }
      const rawStates = Array.isArray(data.states) ? data.states : [];
      if (!rawStates.length) {
        return { error: "Pole „states“ musí obsahovat alespoň jeden stav." };
      }
      const layout = data.layout && typeof data.layout === "object" ? data.layout : {};
      let hasCoords = false;
      const states = [];
      const seen = new Set();

      for (const item of rawStates.slice(0, MAX_STATES)) {
        const id = typeof item === "string" ? item.trim() : item && typeof item.id === "string" ? item.id.trim() : "";
        if (!isSafeStateId(id) || seen.has(id)) continue;
        seen.add(id);
        const lay = layout[id];
        const rx = typeof item === "object" && Number.isFinite(item.x) ? item.x : lay && Number.isFinite(lay.x) ? lay.x : null;
        const ry = typeof item === "object" && Number.isFinite(item.y) ? item.y : lay && Number.isFinite(lay.y) ? lay.y : null;
        if (rx !== null && ry !== null) hasCoords = true;
        states.push({ id, x: rx ?? 200, y: ry ?? 240 });
      }
      if (!states.length) {
        return { error: "Nebyl nalezen žádný platný název stavu (písmena, číslice, _)." };
      }

      const rawAlphabet = Array.isArray(data.alphabet)
        ? data.alphabet
        : Array.isArray(data.sigma)
        ? data.sigma
        : [];
      const alphabet = [];
      const addAlpha = (sym) => {
        const s = String(sym);
        if ([...s].length === 1 && !EPS_TOKENS.has(s) && !alphabet.includes(s) && alphabet.length < MAX_ALPHABET) {
          alphabet.push(s);
        }
      };
      rawAlphabet.forEach(addAlpha);

      const trans = [];
      const addEdge = (from, to, symRaw) => {
        if (!seen.has(from) || !seen.has(to)) return;
        const sym = EPS_TOKENS.has(String(symRaw)) ? EPS : String(symRaw);
        if (sym !== EPS) addAlpha(sym);
        if (sym !== EPS && !alphabet.includes(sym)) return;
        const ex = trans.find((e) => e.from === from && e.to === to);
        if (ex) {
          if (!ex.symbols.includes(sym)) ex.symbols.push(sym);
        } else {
          trans.push({ from, to, symbols: [sym] });
        }
      };

      const rawTrans = data.transitions || data.delta || data.trans;
      if (Array.isArray(rawTrans)) {
        for (const e of rawTrans) {
          if (!e || typeof e !== "object") continue;
          const from = String(e.from || e.src || "").trim();
          const to = String(e.to || e.dst || "").trim();
          const syms = Array.isArray(e.symbols) ? e.symbols : [e.symbol ?? e.on ?? ""];
          syms.forEach((sym) => addEdge(from, to, sym));
        }
      } else if (rawTrans && typeof rawTrans === "object") {
        for (const [src, row] of Object.entries(rawTrans)) {
          if (!row || typeof row !== "object") continue;
          for (const [sym, dst] of Object.entries(row)) {
            const list = Array.isArray(dst) ? dst : [dst];
            list.forEach((to) => addEdge(src.trim(), String(to).trim(), sym));
          }
        }
      }

      const startRaw = typeof data.start === "string" ? data.start.trim() : typeof data.q0 === "string" ? data.q0.trim() : states[0].id;
      const start = seen.has(startRaw) ? startRaw : states[0].id;
      const rawAccept = Array.isArray(data.accept)
        ? data.accept
        : Array.isArray(data.final)
        ? data.final
        : [];
      const accept = [...new Set(rawAccept.map((x) => String(x).trim()).filter((id) => seen.has(id)))];

      let model = sanitizeModel({
        alphabet: alphabet.length ? alphabet : ["0", "1"],
        states,
        start,
        accept,
        trans,
      });
      if (!hasCoords) model = Core.autoLayout(model);
      return { model };
    },

    exportTikz(model) {
      if (!model.states.length) {
        return "% Diagram je prázdný.";
      }
      const xs = model.states.map((s) => s.x);
      const ys = model.states.map((s) => s.y);
      const minX = Math.min(...xs);
      const maxY = Math.max(...ys);
      const scale = 0.022;
      const texId = (id) => {
        const m = /^([A-Za-z]+)_?(\d+)$/.exec(id);
        return m ? `$${m[1]}_{${m[2]}}$` : `$\\mathrm{${id.replace(/_/g, "\\_")}}$`;
      };
      const safeNodeName = (id) => id.replace(/[^A-Za-z0-9]/g, "_");
      const lines = [
        "% Vyžaduje v preambuli: \\usepackage{tikz}",
        "% \\usetikzlibrary{automata, positioning, arrows.meta}",
        "\\begin{tikzpicture}[>=Stealth, shorten >=1pt, auto, thick]",
      ];
      for (const s of model.states) {
        const tx = ((s.x - minX) * scale).toFixed(2);
        const ty = ((maxY - s.y) * scale).toFixed(2);
        const opts = ["state"];
        if (model.start === s.id) opts.push("initial", "initial text=");
        if (model.accept.includes(s.id)) opts.push("accepting by arrow");
        lines.push(`  \\node[${opts.join(", ")}] (${safeNodeName(s.id)}) at (${tx}, ${ty}) {${texId(s.id)}};`);
      }
      if (model.trans.length) {
        lines.push("  \\path[->]");
        for (const t of model.trans) {
          const lbl = t.symbols.map((a) => (a === EPS ? "$\\varepsilon$" : a)).join(", ");
          const fromN = safeNodeName(t.from);
          const toN = safeNodeName(t.to);
          if (t.from === t.to) {
            const st = model.states.find((s) => s.id === t.from);
            const dir = st && st.y < 120 ? "loop below" : "loop above";
            lines.push(`    (${fromN}) edge[${dir}] node {${lbl}} (${fromN})`);
          } else {
            const hasBack = model.trans.some((u) => u.from === t.to && u.to === t.from);
            const opt = hasBack ? "[bend left=18]" : "";
            lines.push(`    (${fromN}) edge${opt} node {${lbl}} (${toN})`);
          }
        }
        lines[lines.length - 1] += ";";
      }
      lines.push("\\end{tikzpicture}");
      return lines.join("\n");
    },
  };

  // ── Built-in TZI / Barilla / Chytil Presets ─────────────────────────────────
  const PRESETS = [
    {
      id: "konci_ab",
      title: "Končí na ab (DKA)",
      desc: "Jazyk L = { w ∈ {a, b}* | w končí podřetězcem ab }.",
      samples: ["ab", "aab", "bbab", "aba", "b", ""],
      model: {
        alphabet: ["a", "b"],
        states: [
          { id: "q0", x: 165, y: 305 },
          { id: "q1", x: 385, y: 160 },
          { id: "q2", x: 605, y: 305 },
        ],
        start: "q0",
        accept: ["q2"],
        trans: [
          { from: "q0", to: "q1", symbols: ["a"] },
          { from: "q0", to: "q0", symbols: ["b"] },
          { from: "q1", to: "q1", symbols: ["a"] },
          { from: "q1", to: "q2", symbols: ["b"] },
          { from: "q2", to: "q1", symbols: ["a"] },
          { from: "q2", to: "q0", symbols: ["b"] },
        ],
      },
    },
    {
      id: "sudy_pocet_0",
      title: "Sudý počet nul (DKA)",
      desc: "Přijímá binární slova nad {0, 1} se sudým počtem znaků 0 (včetně ε).",
      samples: ["", "1010", "00", "111", "101", "0"],
      model: {
        alphabet: ["0", "1"],
        states: [
          { id: "q0", x: 250, y: 240 },
          { id: "q1", x: 510, y: 240 },
        ],
        start: "q0",
        accept: ["q0"],
        trans: [
          { from: "q0", to: "q1", symbols: ["0"] },
          { from: "q0", to: "q0", symbols: ["1"] },
          { from: "q1", to: "q0", symbols: ["0"] },
          { from: "q1", to: "q1", symbols: ["1"] },
        ],
      },
    },
    {
      id: "delitelnost_3",
      title: "Dělitelnost 3 v binární soustavě (DKA)",
      desc: "Stavy r₀, r₁, r₂ reprezentují zbytek binárního čísla po dělení 3.",
      samples: ["0", "11", "110", "1001", "10", "101"],
      model: {
        alphabet: ["0", "1"],
        states: [
          { id: "r0", x: 165, y: 240 },
          { id: "r1", x: 390, y: 240 },
          { id: "r2", x: 615, y: 240 },
        ],
        start: "r0",
        accept: ["r0"],
        trans: [
          { from: "r0", to: "r0", symbols: ["0"] },
          { from: "r0", to: "r1", symbols: ["1"] },
          { from: "r1", to: "r2", symbols: ["0"] },
          { from: "r1", to: "r0", symbols: ["1"] },
          { from: "r2", to: "r1", symbols: ["0"] },
          { from: "r2", to: "r2", symbols: ["1"] },
        ],
      },
    },
    {
      id: "nfa_predposledni_1",
      title: "Předposlední znak je 1 (NKA bez ε)",
      desc: "Klasický nedeterministický automat bez ε-přechodů nad {0, 1}.",
      samples: ["10", "011", "1010", "100", "1", ""],
      model: {
        alphabet: ["0", "1"],
        states: [
          { id: "q0", x: 165, y: 240 },
          { id: "q1", x: 390, y: 240 },
          { id: "q2", x: 615, y: 240 },
        ],
        start: "q0",
        accept: ["q2"],
        trans: [
          { from: "q0", to: "q0", symbols: ["0", "1"] },
          { from: "q0", to: "q1", symbols: ["1"] },
          { from: "q1", to: "q2", symbols: ["0", "1"] },
        ],
      },
    },
    {
      id: "enfa_ab_nebo_ba",
      title: "Obsahuje ab nebo ba (ε-NKA)",
      desc: "Větvení pomocí ε-přechodů pro vyhledání podřetězce ab nebo ba.",
      samples: ["ab", "ba", "aabb", "bbaa", "aaa", ""],
      model: {
        alphabet: ["a", "b"],
        states: [
          { id: "q0", x: 120, y: 245 },
          { id: "q1", x: 280, y: 150 },
          { id: "q2", x: 455, y: 150 },
          { id: "q3", x: 280, y: 340 },
          { id: "q4", x: 455, y: 340 },
          { id: "q5", x: 635, y: 245 },
        ],
        start: "q0",
        accept: ["q5"],
        trans: [
          { from: "q0", to: "q0", symbols: ["a", "b"] },
          { from: "q0", to: "q1", symbols: [EPS] },
          { from: "q0", to: "q3", symbols: [EPS] },
          { from: "q1", to: "q2", symbols: ["a"] },
          { from: "q2", to: "q5", symbols: ["b"] },
          { from: "q3", to: "q4", symbols: ["b"] },
          { from: "q4", to: "q5", symbols: ["a"] },
          { from: "q5", to: "q5", symbols: ["a", "b"] },
        ],
      },
    },
    {
      id: "bez_11",
      title: "Neobsahuje 11 (DKA s pastí)",
      desc: "Přijímá slova bez dvou jedniček za sebou; qₓ je absorpční past.",
      samples: ["", "1010", "010", "11", "0110"],
      model: {
        alphabet: ["0", "1"],
        states: [
          { id: "q0", x: 165, y: 240 },
          { id: "q1", x: 390, y: 240 },
          { id: "qx", x: 615, y: 240 },
        ],
        start: "q0",
        accept: ["q0", "q1"],
        trans: [
          { from: "q0", to: "q0", symbols: ["0"] },
          { from: "q0", to: "q1", symbols: ["1"] },
          { from: "q1", to: "q0", symbols: ["0"] },
          { from: "q1", to: "qx", symbols: ["1"] },
          { from: "qx", to: "qx", symbols: ["0", "1"] },
        ],
      },
    },
    {
      id: "prazdny",
      title: "Prázdné plátno",
      desc: "Začni od nuly: dvojklikem vlož stav, táhni portem → pro přechody.",
      samples: ["01", "10", ""],
      model: freshModel(["0", "1"]),
    },
  ];

  // ── SVG Edge Geometry ───────────────────────────────────────────────────────
  function edgeGeometry(model, pendingEdge, edge) {
    const find = (id) => model.states.find((s) => s.id === id);
    const a = find(edge.from);
    const b = find(edge.to);
    if (!a || !b) return { d: "", lx: 0, ly: 0 };

    if (edge.from === edge.to) {
      const down = a.y < 115;
      const sy = down ? a.y + STATE_R - 4 : a.y - STATE_R + 4;
      const cy = down ? a.y + STATE_R + 62 : a.y - STATE_R - 62;
      return {
        d: `M ${a.x - 16} ${sy} C ${a.x - 42} ${cy}, ${a.x + 42} ${cy}, ${a.x + 16} ${sy}`,
        lx: a.x,
        ly: down ? a.y + STATE_R + 48 : a.y - STATE_R - 48,
      };
    }

    const hasBack =
      model.trans.some((u) => u.from === edge.to && u.to === edge.from) ||
      (pendingEdge && pendingEdge.from === edge.to && pendingEdge.to === edge.from);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len;
    const ny = dx / len;
    const bend = hasBack ? 34 : 0;
    const cx = (a.x + b.x) / 2 + nx * bend * 2;
    const cy = (a.y + b.y) / 2 + ny * bend * 2;
    const project = (pt, r) => {
      const vx = cx - pt.x;
      const vy = cy - pt.y;
      const l = Math.hypot(vx, vy) || 1;
      return { x: pt.x + (vx / l) * r, y: pt.y + (vy / l) * r };
    };
    const s = project(a, STATE_R);
    const e = project(b, STATE_R + 4);
    return {
      d: `M ${s.x.toFixed(1)} ${s.y.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${e.x.toFixed(1)} ${e.y.toFixed(1)}`,
      lx: (s.x + 2 * cx + e.x) / 4 + nx * 13,
      ly: (s.y + 2 * cy + e.y) / 4 + ny * 13,
    };
  }

  // ── GoF History, Viewport, Selection & Clipboard ────────────────────────────
  class HistoryManager {
    constructor(limit = 50) {
      this.limit = limit;
      this.undoStack = [];
      this.redoStack = [];
    }
    clear() {
      this.undoStack = [];
      this.redoStack = [];
    }
    get canUndo() {
      return this.undoStack.length > 0;
    }
    get canRedo() {
      return this.redoStack.length > 0;
    }
    push(snapshot) {
      this.undoStack.push(cloneModel(snapshot));
      if (this.undoStack.length > this.limit) this.undoStack.shift();
      this.redoStack = [];
    }
    undo(current) {
      if (!this.canUndo) return null;
      this.redoStack.push(cloneModel(current));
      return cloneModel(this.undoStack.pop());
    }
    redo(current) {
      if (!this.canRedo) return null;
      this.undoStack.push(cloneModel(current));
      return cloneModel(this.redoStack.pop());
    }
  }

  class Viewport {
    constructor() {
      this.vw = 780;
      this.vh = 500;
      this.x = 0;
      this.y = 0;
      this.zoom = 1;
    }
    viewBoxStr() {
      return `${this.x.toFixed(1)} ${this.y.toFixed(1)} ${(this.vw / this.zoom).toFixed(1)} ${(this.vh / this.zoom).toFixed(1)}`;
    }
    applyTo(svgNode, zoomLabel) {
      svgNode.setAttribute("viewBox", this.viewBoxStr());
      if (zoomLabel) zoomLabel.textContent = `${Math.round(this.zoom * 100)}%`;
    }
    fitContainer(wrapEl) {
      const r = wrapEl.getBoundingClientRect();
      if (!r.width || !r.height) return false;
      const next = Math.max(460, Math.round((this.vh * r.width) / r.height));
      const changed = next !== this.vw;
      this.vw = next;
      return changed;
    }
    panByPixels(dxPx, dyPx, rect) {
      if (!rect.width || !rect.height) return;
      const w = this.vw / this.zoom;
      const h = this.vh / this.zoom;
      this.x = clamp(this.x - dxPx * (w / rect.width), -700, 1700);
      this.y = clamp(this.y - dyPx * (h / rect.height), -450, 800);
    }
    zoomBy(factor, cx, cy) {
      const prev = this.zoom;
      const next = clamp(Math.round(prev * factor * 100) / 100, 0.4, 2.5);
      if (next === prev) return false;
      const w0 = this.vw / prev;
      const h0 = this.vh / prev;
      const w1 = this.vw / next;
      const h1 = this.vh / next;
      const px = cx !== undefined ? cx : this.x + w0 / 2;
      const py = cy !== undefined ? cy : this.y + h0 / 2;
      this.zoom = next;
      this.x = clamp(px - ((px - this.x) / w0) * w1, -700, 1700);
      this.y = clamp(py - ((py - this.y) / h0) * h1, -450, 800);
      return true;
    }
    reset() {
      this.x = 0;
      this.y = 0;
      this.zoom = 1;
    }
    fitStates(states) {
      if (!states.length) {
        this.reset();
        return;
      }
      const xs = states.map((s) => s.x);
      const ys = states.map((s) => s.y);
      const minX = Math.min(...xs) - 96;
      const maxX = Math.max(...xs) + 96;
      const minY = Math.min(...ys) - 92;
      const maxY = Math.max(...ys) + 150;
      const z = clamp(
        Math.min(this.vw / Math.max(260, maxX - minX), this.vh / Math.max(210, maxY - minY)),
        0.45,
        1.3
      );
      this.zoom = Math.round(z * 100) / 100;
      this.x = clamp((minX + maxX) / 2 - this.vw / this.zoom / 2, -700, 1700);
      this.y = clamp((minY + maxY) / 2 - (this.vh / this.zoom) * 0.46, -450, 800);
    }
    centerPoint() {
      return {
        x: Math.round(this.x + this.vw / this.zoom / 2),
        y: Math.round(this.y + (this.vh / this.zoom) * 0.44),
      };
    }
    toSvgPoint(svgNode, ev) {
      const ctm = svgNode.getScreenCTM();
      if (!ctm) return { x: 0, y: 0 };
      const pt = svgNode.createSVGPoint();
      pt.x = ev.clientX;
      pt.y = ev.clientY;
      const res = pt.matrixTransform(ctm.inverse());
      return { x: res.x, y: res.y };
    }
  }

  class SelectionModel {
    constructor() {
      this.states = new Set();
      this.edgeIndex = null;
      this.pendingEdge = null;
      this.linkFrom = null;
      this.renaming = null;
      this.error = "";
    }
    singleState() {
      return this.states.size === 1 ? [...this.states][0] : null;
    }
    hasAny() {
      return this.states.size > 0 || this.edgeIndex !== null || !!this.pendingEdge;
    }
    clear() {
      this.states.clear();
      this.edgeIndex = null;
      this.pendingEdge = null;
      this.linkFrom = null;
      this.renaming = null;
      this.error = "";
    }
    selectOnlyState(id) {
      this.states.clear();
      this.states.add(id);
      this.edgeIndex = null;
      this.pendingEdge = null;
      this.renaming = null;
      this.error = "";
    }
    selectEdge(idx) {
      this.states.clear();
      this.linkFrom = null;
      this.pendingEdge = null;
      this.renaming = null;
      this.error = "";
      this.edgeIndex = idx;
    }
    prune(model) {
      const has = (id) => model.states.some((s) => s.id === id);
      for (const id of [...this.states]) {
        if (!has(id)) this.states.delete(id);
      }
      if (this.edgeIndex !== null && !model.trans[this.edgeIndex]) this.edgeIndex = null;
      if (this.renaming && !has(this.renaming)) this.renaming = null;
      if (this.linkFrom && !has(this.linkFrom)) this.linkFrom = null;
    }
  }

  // ── Roving Tabindex Toolbar Helper ──────────────────────────────────────────
  function toolbarItems(bar) {
    return [...bar.querySelectorAll("button, select, input")].filter(
      (el) => !el.hidden && !el.closest("[hidden]") && !el.disabled
    );
  }

  function syncRoving(bar, focusEl) {
    if (!bar) return;
    const items = toolbarItems(bar);
    if (!items.length) return;
    const target =
      focusEl && items.includes(focusEl)
        ? focusEl
        : items.find((el) => el.tabIndex === 0) || items[0];
    items.forEach((el) => {
      el.tabIndex = el === target ? 0 : -1;
    });
    if (focusEl && items.includes(focusEl)) focusEl.focus();
  }

  function wireRoving(bar) {
    if (!bar) return;
    syncRoving(bar);
    bar.addEventListener("focusin", (ev) => {
      const item = ev.target.closest("button, select, input");
      if (item && bar.contains(item)) {
        toolbarItems(bar).forEach((el) => {
          el.tabIndex = el === item ? 0 : -1;
        });
      }
    });
    bar.addEventListener("keydown", (ev) => {
      if (ev.target.tagName === "INPUT" || ev.target.tagName === "SELECT") return;
      const items = toolbarItems(bar);
      const idx = items.indexOf(ev.target);
      if (idx < 0) return;
      let next = -1;
      if (ev.key === "ArrowRight") next = (idx + 1) % items.length;
      else if (ev.key === "ArrowLeft") next = (idx - 1 + items.length) % items.length;
      else if (ev.key === "Home") next = 0;
      else if (ev.key === "End") next = items.length - 1;
      if (next < 0) return;
      ev.preventDefault();
      items.forEach((el, i) => {
        el.tabIndex = i === next ? 0 : -1;
      });
      items[next].focus();
    });
  }

  // ── Main Automaton Designer Controller ──────────────────────────────────────
  function mountAutomatonDesigner(root) {
    const dom = ns.dom;
    if (!dom || !root) return;

    const katexApi = ns.katex || null;
    const el = dom.el;

    // Load saved model or initial preset
    let activePresetId = PRESETS[0].id;
    let model = null;
    try {
      const saved = safeParseJson(window.localStorage.getItem(STORAGE_KEY));
      if (saved && saved.model) {
        model = sanitizeModel(saved.model);
        if (typeof saved.presetId === "string" && PRESETS.some((p) => p.id === saved.presetId)) {
          activePresetId = saved.presetId;
        }
      }
    } catch {
      // Ignore storage failures
    }
    if (!model) {
      model = cloneModel(PRESETS[0].model);
    }

    const viewport = new Viewport();
    const history = new HistoryManager(50);
    const selection = new SelectionModel();
    let clipboard = null;
    let activeTool = "select";
    let spacePan = false;
    let panOverride = false;
    let portOverride = false;
    let activePointerId = null;
    let lastAddedAt = 0;
    let statusOverride = null;

    // Drag/gesture state
    let panState = null;
    let dragState = null;
    let marqueeState = null;
    let linkDrag = null;
    let pendingClick = null;
    let linkToFixed = null;
    let stateToolPending = null;
    let erasePending = null;

    // Simulation state
    const sim = {
      word: PRESETS.find((p) => p.id === activePresetId)?.samples[0] || "ab",
      result: null,
      stepIndex: 0,
      active: false,
      timerId: null,
    };

    // Active inspector tab
    let activeTab = "sim";

    function saveStorage() {
      try {
        window.localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({ presetId: activePresetId, model })
        );
      } catch {
        // Ignore quota errors
      }
    }

    function stopPlayback() {
      if (sim.timerId !== null) {
        window.clearInterval(sim.timerId);
        sim.timerId = null;
      }
      if (ui.simPlayBtn) {
        ui.simPlayBtn.textContent = "Přehrát";
        ui.simPlayBtn.setAttribute("aria-pressed", "false");
      }
    }

    // ── Build Static Shell DOM (zero innerHTML, zero inline style) ────────────
    dom.clear(root);

    const svgBoard = svgEl("svg", {
      id: "tzi-aut-board",
      class: "tzi-aut-board",
      viewBox: "0 0 780 500",
      role: "img",
      "aria-label": "Plátno návrháře konečného automatu",
    });

    // Top-left HUD: Undo / Redo
    const undoBtn = el(
      "button",
      {
        type: "button",
        id: "tzi-aut-undo",
        className: "tzi-aut-hud-btn is-icon-only",
        "aria-label": "Zpět (Ctrl+Z)",
        title: "Zpět (Ctrl+Z)",
        disabled: true,
      },
      iconSvg([
        ["polyline", { points: "9 14 4 9 9 4" }],
        ["path", { d: "M20 20v-7a4 4 0 0 0-4-4H4" }],
      ])
    );
    const redoBtn = el(
      "button",
      {
        type: "button",
        id: "tzi-aut-redo",
        className: "tzi-aut-hud-btn is-icon-only",
        "aria-label": "Znovu (Ctrl+Y)",
        title: "Znovu (Ctrl+Y)",
        disabled: true,
      },
      iconSvg([
        ["polyline", { points: "15 14 20 9 15 4" }],
        ["path", { d: "M4 20v-7a4 4 0 0 1 4-4h12" }],
      ])
    );
    const historyPill = el(
      "div",
      {
        className: "tzi-aut-pill",
        role: "toolbar",
        "aria-label": "Historie úprav",
        "aria-controls": "tzi-aut-board",
      },
      undoBtn,
      redoBtn
    );

    // Top-center HUD: Alphabet + Presets
    const alphaInput = el("input", {
      type: "text",
      id: "tzi-aut-alpha",
      className: "tzi-aut-hud-input",
      value: model.alphabet.join(", "),
      maxlength: "48",
      autocomplete: "off",
      spellcheck: "false",
      "aria-label": "Abeceda automatu Σ",
      title: "Symboly abecedy Σ oddělené čárkou (ε je dostupné v panelu hrany)",
    });
    const presetSelect = el(
      "select",
      {
        id: "tzi-aut-preset",
        className: "tzi-aut-hud-select",
        "aria-label": "Vzorový automat",
      },
      PRESETS.map((p) =>
        el("option", { value: p.id, selected: p.id === activePresetId }, p.title)
      )
    );
    const freePill = el(
      "div",
      { className: "tzi-aut-pill tzi-aut-free-bar" },
      el(
        "span",
        { className: "tzi-aut-alpha-wrap" },
        el("label", { for: "tzi-aut-alpha", className: "tzi-aut-alpha-label" }, "Σ"),
        alphaInput
      ),
      presetSelect
    );

    // Top-right HUD: Zoom + Clear
    const zoomOutBtn = el(
      "button",
      {
        type: "button",
        id: "tzi-aut-zoom-out",
        className: "tzi-aut-hud-btn is-icon-only",
        "aria-label": "Oddálit (-)",
        title: "Oddálit (-)",
      },
      iconSvg([["line", { x1: 5, y1: 12, x2: 19, y2: 12 }]])
    );
    const zoomResetBtn = el(
      "button",
      {
        type: "button",
        id: "tzi-aut-zoom-reset",
        className: "tzi-aut-hud-btn is-zoom-pct",
        title: "Obnovit přiblížení na 100 %",
      },
      "100%"
    );
    const zoomInBtn = el(
      "button",
      {
        type: "button",
        id: "tzi-aut-zoom-in",
        className: "tzi-aut-hud-btn is-icon-only",
        "aria-label": "Přiblížit (+)",
        title: "Přiblížit (+)",
      },
      iconSvg([
        ["line", { x1: 12, y1: 5, x2: 12, y2: 19 }],
        ["line", { x1: 5, y1: 12, x2: 19, y2: 12 }],
      ])
    );
    const zoomFitBtn = el(
      "button",
      {
        type: "button",
        id: "tzi-aut-zoom-fit",
        className: "tzi-aut-hud-btn",
        title: "Přizpůsobit diagram do okna (0)",
      },
      "Celý"
    );
    const clearBtn = el(
      "button",
      {
        type: "button",
        id: "tzi-aut-clear",
        className: "tzi-aut-hud-btn is-danger",
        title: "Vyčistit celé plátno (lze vrátit přes Ctrl+Z)",
      },
      iconSvg([
        ["polyline", { points: "3 6 5 6 21 6" }],
        ["path", { d: "M19 6l-1 14H6L5 6" }],
        ["path", { d: "M9 6V4h6v2" }],
      ]),
      el("span", {}, "Vyčistit")
    );

    const hudTop = el(
      "div",
      { className: "tzi-aut-hud tzi-aut-hud-top" },
      historyPill,
      freePill,
      el(
        "div",
        { className: "tzi-aut-hud-right" },
        el(
          "div",
          {
            className: "tzi-aut-pill",
            role: "group",
            "aria-label": "Přiblížení plátna",
          },
          zoomOutBtn,
          zoomResetBtn,
          zoomInBtn,
          zoomFitBtn
        ),
        el("div", { className: "tzi-aut-pill" }, clearBtn)
      )
    );

    // Bottom HUD: Contextual Selection Bar + 5-Tool Dock
    const selBar = el("div", {
      id: "tzi-aut-selbar",
      className: "tzi-aut-pill tzi-aut-selbar",
      role: "toolbar",
      "aria-label": "Kontextové nástroje výběru",
      "aria-controls": "tzi-aut-board",
      hidden: true,
    });

    const toolDefs = [
      {
        id: "select",
        label: "Vybrat",
        key: "1",
        title: "Vybrat a posunout prvky (1 / V)",
        ico: [["path", { d: "M4 4l7 16 2.5-6.5L20 11 4 4z" }]],
      },
      {
        id: "move",
        label: "Posun",
        key: "2",
        title: "Posun plátna (2 / H / Mezerník)",
        ico: [
          ["path", { d: "M18 11V6a2 2 0 0 0-4 0v5" }],
          ["path", { d: "M14 10V4a2 2 0 0 0-4 0v6" }],
          ["path", { d: "M10 10.5V6a2 2 0 0 0-4 0v8" }],
          [
            "path",
            {
              d: "M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.5 0-4.5-1-6.2-2.7L3 16.5a2 2 0 0 1 2.8-2.8L6 14",
            },
          ],
        ],
      },
      { sep: true },
      {
        id: "state",
        label: "Stav",
        key: "3",
        title: "Přidat stav klepnutím (3 / S)",
        ico: [
          ["circle", { cx: 12, cy: 12, r: 8 }],
          ["line", { x1: 12, y1: 9, x2: 12, y2: 15 }],
          ["line", { x1: 9, y1: 12, x2: 15, y2: 12 }],
        ],
      },
      {
        id: "edge",
        label: "Šipka",
        key: "4",
        title: "Přidat přechod mezi stavy (4 / A)",
        ico: [
          ["line", { x1: 5, y1: 12, x2: 19, y2: 12 }],
          ["polyline", { points: "13 6 19 12 13 18" }],
        ],
      },
      { sep: true },
      {
        id: "erase",
        label: "Smazat",
        key: "5",
        title: "Smazat klepnutím (5 / X)",
        ico: [
          ["polyline", { points: "3 6 5 6 21 6" }],
          ["path", { d: "M19 6l-1 14H6L5 6" }],
          ["line", { x1: 10, y1: 11, x2: 10, y2: 17 }],
          ["line", { x1: 14, y1: 11, x2: 14, y2: 17 }],
        ],
      },
    ];

    const dockButtons = new Map();
    const dockChildren = [];
    for (const td of toolDefs) {
      if (td.sep) {
        dockChildren.push(el("span", { className: "tzi-aut-hud-sep", "aria-hidden": "true" }));
        continue;
      }
      const btn = el(
        "button",
        {
          type: "button",
          className: "tzi-aut-hud-btn",
          dataset: { tool: td.id },
          "aria-pressed": td.id === activeTool ? "true" : "false",
          title: td.title,
        },
        iconSvg(td.ico),
        el("span", {}, td.label),
        el("kbd", { className: "tzi-aut-kbd", "aria-hidden": "true" }, td.key)
      );
      dockButtons.set(td.id, btn);
      dockChildren.push(btn);
    }

    const dockPill = el(
      "div",
      {
        id: "tzi-aut-dock",
        className: "tzi-aut-pill tzi-aut-dock",
        role: "toolbar",
        "aria-label": "Nástroje plátna",
        "aria-controls": "tzi-aut-board",
      },
      dockChildren
    );

    const hudBottom = el(
      "div",
      { className: "tzi-aut-hud tzi-aut-hud-bottom" },
      selBar,
      dockPill
    );

    const boardWrap = el(
      "div",
      { id: "tzi-aut-board-wrap", className: "tzi-aut-board-wrap" },
      svgBoard,
      hudTop,
      hudBottom
    );

    // Status strip below canvas
    const statusBadge = el("span", { className: "tzi-aut-badge" }, "DKA");
    const statusMsg = el("span", { className: "tzi-aut-status-msg", role: "status" }, "");
    const metricsEl = el("div", { className: "tzi-aut-metrics" });
    const statusBar = el(
      "div",
      { className: "tzi-aut-statusbar" },
      el("div", { className: "tzi-aut-status-main" }, statusBadge, statusMsg),
      metricsEl
    );

    // Right column: Tabbed Inspector
    const tabDefs = [
      { id: "sim", label: "Simulace" },
      { id: "table", label: "Tabulka δ" },
      { id: "tree", label: "Strom" },
      { id: "tuple", label: "5-tice" },
      { id: "export", label: "Export" },
    ];
    const tabButtons = new Map();
    const tabList = el(
      "div",
      { className: "tzi-aut-tabs", role: "tablist", "aria-label": "Zobrazení automatu" },
      tabDefs.map((t) => {
        const b = el(
          "button",
          {
            type: "button",
            id: `tzi-aut-tab-${t.id}`,
            className: "tzi-aut-tab",
            role: "tab",
            "aria-selected": t.id === activeTab ? "true" : "false",
            "aria-controls": `tzi-aut-panel-${t.id}`,
            dataset: { tab: t.id },
          },
          t.label
        );
        tabButtons.set(t.id, b);
        return b;
      })
    );

    // Panel 1: Simulator
    const wordInput = el("input", {
      type: "text",
      id: "tzi-aut-word",
      className: "tzi-aut-text-input",
      value: sim.word,
      maxlength: String(MAX_WORD_LEN),
      placeholder: "např. abab (prázdné = ε)",
      autocomplete: "off",
      autocapitalize: "off",
      spellcheck: "false",
    });
    const simRunBtn = el(
      "button",
      { type: "button", className: "btn btn-primary btn-sm", id: "tzi-aut-sim-run" },
      "Spustit"
    );
    const simPrevBtn = el(
      "button",
      { type: "button", className: "btn btn-secondary btn-sm", id: "tzi-aut-sim-prev" },
      "← Krok"
    );
    const simNextBtn = el(
      "button",
      { type: "button", className: "btn btn-secondary btn-sm", id: "tzi-aut-sim-next" },
      "Krok →"
    );
    const simPlayBtn = el(
      "button",
      {
        type: "button",
        className: "btn btn-secondary btn-sm",
        id: "tzi-aut-sim-play",
        "aria-pressed": "false",
      },
      "Přehrát"
    );
    const simResetBtn = el(
      "button",
      { type: "button", className: "btn btn-ghost btn-sm", id: "tzi-aut-sim-reset" },
      "Reset"
    );
    const simVerdict = el("div", { className: "tzi-aut-verdict", role: "status" });
    const simTape = el("div", { className: "tzi-aut-tape", "aria-label": "Vstupní páska" });
    const simTraceList = el("div", {
      className: "tzi-aut-trace-list",
      role: "region",
      tabindex: "0",
      "aria-label": "Průběh výpočtu po krocích",
    });
    const simSamplesBox = el("div", { className: "tzi-aut-samples" });
    const presetDescEl = el("p", { className: "tzi-aut-hint" }, "");

    const panelSim = el(
      "div",
      {
        id: "tzi-aut-panel-sim",
        className: "tzi-aut-panel",
        role: "tabpanel",
        "aria-labelledby": "tzi-aut-tab-sim",
      },
      el("h3", { className: "tzi-aut-panel-heading" }, "Krokový simulátor (DKA / NKA / ε-NKA)"),
      presetDescEl,
      el(
        "div",
        { className: "tzi-aut-field" },
        el("label", { for: "tzi-aut-word", className: "tzi-aut-label" }, "Vstupní slovo w"),
        el("div", { className: "tzi-aut-word-row" }, wordInput, simRunBtn)
      ),
      el(
        "div",
        { className: "tzi-aut-controls" },
        simPrevBtn,
        simNextBtn,
        simPlayBtn,
        simResetBtn
      ),
      simVerdict,
      simTape,
      simTraceList,
      el(
        "div",
        { className: "tzi-aut-field" },
        el("span", { className: "tzi-aut-label" }, "Rychlý test slov (kliknutím načteš)"),
        simSamplesBox
      )
    );

    // Panel 2: Transition table δ
    const tableContainer = el("div", {
      className: "tzi-aut-table-wrap",
      role: "region",
      tabindex: "0",
      "aria-label": "Přechodová tabulka",
    });
    const panelTable = el(
      "div",
      {
        id: "tzi-aut-panel-table",
        className: "tzi-aut-panel",
        role: "tabpanel",
        "aria-labelledby": "tzi-aut-tab-table",
        hidden: true,
      },
      el("h3", { className: "tzi-aut-panel-heading" }, "Přechodová tabulka δ"),
      tableContainer,
      el(
        "p",
        { className: "tzi-aut-hint" },
        "Značení: → počáteční stav, * přijímací stav, ∅ chybějící přechod. Kliknutím na řádek vybereš stav na plátně."
      )
    );

    // Panel: state tree (lecture notation: expand from the start state level by level)
    const treeContainer = el("div", {
      className: "tzi-aut-tree-wrap",
      role: "region",
      tabindex: "0",
      "aria-label": "Stavový strom automatu",
    });
    const panelTree = el(
      "div",
      {
        id: "tzi-aut-panel-tree",
        className: "tzi-aut-panel",
        role: "tabpanel",
        "aria-labelledby": "tzi-aut-tab-tree",
        hidden: true,
      },
      el("h3", { className: "tzi-aut-panel-heading" }, "Stavový strom"),
      treeContainer,
      el(
        "p",
        { className: "tzi-aut-hint" },
        "Od počátečního stavu shora dolů, z každého uzlu hrana pro každý znak. ← šipka ven = přijímací stav · čárkovaně a šedě = stav, který už ve stromu někde rozvinutý je (dál se nerozvíjí)."
      )
    );

    // Panel 3: Formal 5-tuple & transforms
    const tupleContainer = el("div", { className: "tzi-aut-tuple-box" });
    const deltaListEl = el("div", {
      className: "tzi-aut-delta-list",
      role: "region",
      tabindex: "0",
      "aria-label": "Seznam přechodové funkce δ",
    });
    const propGridEl = el("div", { className: "tzi-aut-prop-grid" });
    const layoutBtn = el(
      "button",
      { type: "button", className: "btn btn-secondary btn-sm", id: "tzi-aut-autolayout" },
      "Automaticky rozložit"
    );
    const detBtn = el(
      "button",
      { type: "button", className: "btn btn-secondary btn-sm", id: "tzi-aut-determinize" },
      "Převést NKA → DKA"
    );
    const tupleFeedback = el("p", { className: "tzi-aut-feedback", role: "status" }, "");
    const panelTuple = el(
      "div",
      {
        id: "tzi-aut-panel-tuple",
        className: "tzi-aut-panel",
        role: "tabpanel",
        "aria-labelledby": "tzi-aut-tab-tuple",
        hidden: true,
      },
      el("h3", { className: "tzi-aut-panel-heading" }, "Formální definice A = (Q, Σ, δ, q₀, F)"),
      tupleContainer,
      propGridEl,
      el("span", { className: "tzi-aut-label" }, "Přechodová funkce δ"),
      deltaListEl,
      el("div", { className: "tzi-aut-controls" }, layoutBtn, detBtn),
      tupleFeedback
    );

    // Panel 4: Export / Import
    const jsonArea = el("textarea", {
      id: "tzi-aut-json-area",
      className: "tzi-aut-code-block",
      rows: "8",
      spellcheck: "false",
      "aria-label": "JSON reprezentace automatu",
    });
    const tikzArea = el("textarea", {
      id: "tzi-aut-tikz-area",
      className: "tzi-aut-code-block",
      rows: "8",
      readonly: true,
      spellcheck: "false",
      "aria-label": "LaTeX TikZ kód automatu",
    });
    const copyJsonBtn = el(
      "button",
      { type: "button", className: "btn btn-secondary btn-sm" },
      "Kopírovat JSON"
    );
    const downloadJsonBtn = el(
      "button",
      { type: "button", className: "btn btn-secondary btn-sm" },
      "Stáhnout .json"
    );
    const importJsonBtn = el(
      "button",
      { type: "button", className: "btn btn-primary btn-sm" },
      "Načíst JSON"
    );
    const copyTikzBtn = el(
      "button",
      { type: "button", className: "btn btn-secondary btn-sm" },
      "Kopírovat TikZ"
    );
    const downloadTikzBtn = el(
      "button",
      { type: "button", className: "btn btn-secondary btn-sm" },
      "Stáhnout .tex"
    );
    const exportFeedback = el("p", { className: "tzi-aut-feedback", role: "status" }, "");

    const panelExport = el(
      "div",
      {
        id: "tzi-aut-panel-export",
        className: "tzi-aut-panel",
        role: "tabpanel",
        "aria-labelledby": "tzi-aut-tab-export",
        hidden: true,
      },
      el("h3", { className: "tzi-aut-panel-heading" }, "Export a import"),
      el(
        "div",
        { className: "tzi-aut-field" },
        el("label", { for: "tzi-aut-json-area", className: "tzi-aut-label" }, "JSON (kompatibilní s API)"),
        jsonArea,
        el(
          "div",
          { className: "tzi-aut-export-actions" },
          copyJsonBtn,
          downloadJsonBtn,
          importJsonBtn
        )
      ),
      el(
        "div",
        { className: "tzi-aut-field" },
        el("label", { for: "tzi-aut-tikz-area", className: "tzi-aut-label" }, "LaTeX TikZ (knihovna automata)"),
        tikzArea,
        el("div", { className: "tzi-aut-export-actions" }, copyTikzBtn, downloadTikzBtn)
      ),
      exportFeedback
    );

    const panels = {
      sim: panelSim,
      table: panelTable,
      tree: panelTree,
      tuple: panelTuple,
      export: panelExport,
    };

    const sideCol = el(
      "aside",
      { className: "tzi-aut-side", "aria-label": "Inspektor a simulátor automatu" },
      el(
        "div",
        { className: "tzi-aut-side-head" },
        el("h2", { className: "tzi-aut-side-title" }, "Analýza a simulace"),
        tabList
      ),
      panelSim,
      panelTable,
      panelTree,
      panelTuple,
      panelExport
    );

    const layout = el(
      "div",
      { className: "tzi-aut-layout" },
      el("div", { className: "tzi-aut-stage-col" }, boardWrap, statusBar),
      sideCol
    );

    root.appendChild(layout);

    const ui = { simPlayBtn };

    // ── Model Mutation Helpers ────────────────────────────────────────────────
    function findState(id) {
      return model.states.find((s) => s.id === id) || null;
    }

    function nextStateId(usedSet) {
      let i = 0;
      while (findState(`q${i}`) || (usedSet && usedSet.has(`q${i}`))) i += 1;
      return `q${i}`;
    }

    function freeSpot() {
      const cols = Math.max(2, Math.floor((viewport.vw - 120) / 136));
      for (let i = 0; i < MAX_STATES; i += 1) {
        const c = i % cols;
        const r = Math.floor(i / cols);
        const x = 100 + c * 136 + (r % 2 ? 36 : 0);
        const y = 110 + r * 116;
        if (x > viewport.vw - 60 || y > viewport.vh - 90) break;
        if (!model.states.some((s) => Math.hypot(s.x - x, s.y - y) < 82)) {
          return { x, y };
        }
      }
      const ctr = viewport.centerPoint();
      return {
        x: Math.round(ctr.x + ((model.states.length * 37) % 140) - 70),
        y: Math.round(ctr.y + ((model.states.length * 53) % 110) - 55),
      };
    }

    function mutate(fn, announceText) {
      const before = cloneModel(model);
      const changed = fn();
      if (changed === false) return false;
      history.push(before);
      statusOverride = null;
      saveStorage();
      recomputeSim(false);
      renderAll();
      if (announceText) dom.announce(announceText);
      return true;
    }

    function insertStateAt(x, y, selectNew = true) {
      if (model.states.length >= MAX_STATES) {
        statusOverride = {
          badge: "Limit",
          cls: "is-warn",
          msg: `Maximální počet stavů je ${MAX_STATES}.`,
        };
        renderStatus();
        return false;
      }
      return mutate(() => {
        const id = nextStateId();
        model.states.push({
          id,
          x: clamp(Math.round(x), 44, 1956),
          y: clamp(Math.round(y), 44, 956),
        });
        if (!model.start) model.start = id;
        lastAddedAt = Date.now();
        if (selectNew) selection.selectOnlyState(id);
        else selection.clear();
        return true;
      }, "Přidán nový stav.");
    }

    function removeState(id) {
      if (!findState(id)) return false;
      return mutate(() => {
        model.states = model.states.filter((s) => s.id !== id);
        model.trans = model.trans.filter((t) => t.from !== id && t.to !== id);
        model.accept = model.accept.filter((x) => x !== id);
        if (model.start === id) model.start = null;
        selection.clear();
        return true;
      }, `Stav ${id} byl smazán.`);
    }

    function removeEdge(idx) {
      if (!model.trans[idx]) return false;
      return mutate(() => {
        model.trans.splice(idx, 1);
        selection.clear();
        return true;
      }, "Přechod byl smazán.");
    }

    function removeSelection() {
      if (selection.states.size > 0) {
        return mutate(() => {
          const dead = new Set(selection.states);
          model.states = model.states.filter((s) => !dead.has(s.id));
          model.trans = model.trans.filter((t) => !dead.has(t.from) && !dead.has(t.to));
          model.accept = model.accept.filter((x) => !dead.has(x));
          if (dead.has(model.start)) model.start = null;
          selection.clear();
          return true;
        }, "Vybrané stavy byly smazány.");
      }
      if (selection.edgeIndex !== null && model.trans[selection.edgeIndex]) {
        return removeEdge(selection.edgeIndex);
      }
      if (selection.pendingEdge) {
        selection.pendingEdge = null;
        renderCanvas();
        renderSelBar();
      }
      return false;
    }

    function toggleRole(role, id) {
      if (!findState(id)) return;
      mutate(() => {
        if (role === "start") {
          model.start = model.start === id ? null : id;
        } else if (model.accept.includes(id)) {
          model.accept = model.accept.filter((x) => x !== id);
        } else {
          model.accept = [...model.accept, id];
        }
        selection.selectOnlyState(id);
        return true;
      });
    }

    function toggleAcceptMulti(ids) {
      if (!ids.length) return;
      mutate(() => {
        const allAcc = ids.every((id) => model.accept.includes(id));
        model.accept = allAcc
          ? model.accept.filter((x) => !ids.includes(x))
          : [...new Set([...model.accept, ...ids])];
        return true;
      });
    }

    function openRename(id) {
      if (!findState(id)) return;
      selection.renaming = id;
      selection.error = "";
      renderSelBar();
      const inp = document.getElementById("tzi-aut-ren-input");
      if (inp) {
        inp.focus();
        inp.select();
      }
    }

    function applyRename(id, nextName) {
      if (!findState(id)) return;
      const v = String(nextName || "").trim();
      if (v === id) {
        selection.renaming = null;
        selection.error = "";
        renderSelBar();
        return;
      }
      if (!isSafeStateId(v)) {
        selection.error = "Název: 1–12 znaků (písmena, číslice, _).";
        renderSelBar();
        return;
      }
      if (findState(v)) {
        selection.error = `Stav ${v} už existuje.`;
        renderSelBar();
        return;
      }
      mutate(() => {
        const st = findState(id);
        st.id = v;
        for (const t of model.trans) {
          if (t.from === id) t.from = v;
          if (t.to === id) t.to = v;
        }
        model.accept = model.accept.map((x) => (x === id ? v : x));
        if (model.start === id) model.start = v;
        selection.states.delete(id);
        selection.states.add(v);
        selection.renaming = null;
        selection.error = "";
        return true;
      }, `Stav ${id} přejmenován na ${v}.`);
    }

    function startConnection(from, to) {
      selection.clear();
      const idx = model.trans.findIndex((t) => t.from === from && t.to === to);
      if (idx >= 0) selection.edgeIndex = idx;
      else selection.pendingEdge = { from, to };
      setTool("select", true);
      renderCanvas();
      renderSelBar();
    }

    function toggleEdgeSymbol(sym) {
      if (sym !== EPS && !model.alphabet.includes(sym)) return;
      selection.error = "";
      mutate(() => {
        if (selection.pendingEdge) {
          const { from, to } = selection.pendingEdge;
          selection.pendingEdge = null;
          const idx = model.trans.findIndex((t) => t.from === from && t.to === to);
          if (idx >= 0) {
            model.trans[idx].symbols = sortSymbols(
              [...model.trans[idx].symbols, sym],
              model.alphabet
            );
            selection.edgeIndex = idx;
          } else {
            model.trans.push({ from, to, symbols: [sym] });
            selection.edgeIndex = model.trans.length - 1;
          }
          return true;
        }
        if (selection.edgeIndex === null || !model.trans[selection.edgeIndex]) return false;
        const edge = model.trans[selection.edgeIndex];
        if (edge.symbols.includes(sym)) {
          if (edge.symbols.length === 1) {
            selection.pendingEdge = { from: edge.from, to: edge.to };
            model.trans.splice(selection.edgeIndex, 1);
            selection.edgeIndex = null;
            return true;
          }
          edge.symbols = edge.symbols.filter((x) => x !== sym);
        } else {
          edge.symbols = sortSymbols([...edge.symbols, sym], model.alphabet);
        }
        return true;
      });
    }

    function applyEdgeText(rawText) {
      const parsed = parseEdgeSymbols(rawText, model.alphabet);
      if (parsed.bad.length) {
        selection.error = `Mimo abecedu: ${parsed.bad.join(", ")}`;
        renderSelBar();
        return;
      }
      selection.error = "";
      const edge =
        selection.pendingEdge ||
        (selection.edgeIndex !== null ? model.trans[selection.edgeIndex] : null);
      if (!edge) return;
      mutate(() => {
        if (!parsed.symbols.length) {
          if (selection.pendingEdge) {
            selection.pendingEdge = null;
            return false;
          }
          selection.pendingEdge = { from: edge.from, to: edge.to };
          model.trans.splice(selection.edgeIndex, 1);
          selection.edgeIndex = null;
          return true;
        }
        if (selection.pendingEdge) {
          const { from, to } = selection.pendingEdge;
          selection.pendingEdge = null;
          model.trans.push({ from, to, symbols: parsed.symbols });
          selection.edgeIndex = model.trans.length - 1;
        } else {
          edge.symbols = parsed.symbols;
        }
        return true;
      });
    }

    function reverseSelectedEdge() {
      if (selection.pendingEdge) {
        selection.pendingEdge = {
          from: selection.pendingEdge.to,
          to: selection.pendingEdge.from,
        };
        renderCanvas();
        renderSelBar();
        return;
      }
      const idx = selection.edgeIndex;
      if (idx === null || !model.trans[idx]) return;
      const e = model.trans[idx];
      if (e.from === e.to) return;
      mutate(() => {
        const revIdx = model.trans.findIndex(
          (t, i) => i !== idx && t.from === e.to && t.to === e.from
        );
        if (revIdx >= 0) {
          model.trans[revIdx].symbols = sortSymbols(
            [...model.trans[revIdx].symbols, ...e.symbols],
            model.alphabet
          );
          model.trans.splice(idx, 1);
          selection.edgeIndex = revIdx > idx ? revIdx - 1 : revIdx;
        } else {
          const tmp = e.from;
          e.from = e.to;
          e.to = tmp;
        }
        return true;
      }, "Směr přechodu otočen.");
    }

    function copySelection() {
      if (!selection.states.size) return false;
      clipboard = {
        states: model.states
          .filter((s) => selection.states.has(s.id))
          .map((s) => ({
            id: s.id,
            x: s.x,
            y: s.y,
            acc: model.accept.includes(s.id),
          })),
        trans: model.trans
          .filter((t) => selection.states.has(t.from) && selection.states.has(t.to))
          .map((t) => ({ from: t.from, to: t.to, symbols: t.symbols.slice() })),
      };
      renderSelBar();
      return true;
    }

    function pasteClipboard() {
      if (!clipboard || !clipboard.states.length) return false;
      if (model.states.length + clipboard.states.length > MAX_STATES) {
        statusOverride = {
          badge: "Limit",
          cls: "is-warn",
          msg: `Maximální počet stavů je ${MAX_STATES}.`,
        };
        renderStatus();
        return false;
      }
      return mutate(() => {
        const used = new Set();
        const idMap = Object.create(null);
        selection.clear();
        for (const s of clipboard.states) {
          const nid = nextStateId(used);
          used.add(nid);
          idMap[s.id] = nid;
          model.states.push({
            id: nid,
            x: clamp(s.x + 48, 44, 1956),
            y: clamp(s.y + 48, 44, 956),
          });
          if (s.acc) model.accept.push(nid);
          selection.states.add(nid);
        }
        for (const t of clipboard.trans) {
          model.trans.push({
            from: idMap[t.from],
            to: idMap[t.to],
            symbols: t.symbols.slice(),
          });
        }
        clipboard.states.forEach((s) => {
          s.x += 48;
          s.y += 48;
        });
        setTool("select", true);
        return true;
      }, "Stavy byly vloženy.");
    }

    function duplicateSelection() {
      if (!copySelection()) return false;
      return pasteClipboard();
    }

    function undo() {
      const prev = history.undo(model);
      if (!prev) return;
      model = prev;
      selection.clear();
      statusOverride = null;
      alphaInput.value = model.alphabet.join(", ");
      saveStorage();
      recomputeSim(false);
      renderAll();
      dom.announce("Vrácen krok zpět.");
    }

    function redo() {
      const next = history.redo(model);
      if (!next) return;
      model = next;
      selection.clear();
      statusOverride = null;
      alphaInput.value = model.alphabet.join(", ");
      saveStorage();
      recomputeSim(false);
      renderAll();
      dom.announce("Obnoven vrácený krok.");
    }

    function clearToolGestures() {
      panState = null;
      dragState = null;
      marqueeState = null;
      linkDrag = null;
      pendingClick = null;
      linkToFixed = null;
      stateToolPending = null;
      erasePending = null;
      svgBoard.classList.remove("panning");
    }

    function setTool(nextTool, skipActivate = false) {
      if (!["select", "move", "state", "edge", "erase"].includes(nextTool)) return;
      if (!skipActivate && nextTool === "erase" && selection.hasAny()) {
        removeSelection();
        return;
      }
      clearToolGestures();
      activeTool = nextTool;
      if (nextTool === "move" || nextTool === "state" || (nextTool === "edge" && !skipActivate)) {
        selection.clear();
      }
      if (nextTool !== "edge") selection.linkFrom = null;
      selection.renaming = null;
      selection.error = "";
      if (!skipActivate) {
        statusOverride = null;
        renderCanvas();
        renderSelBar();
        renderDockState();
      } else {
        renderDockState();
      }
    }

    // ── Simulation Engine Integration ─────────────────────────────────────────
    function recomputeSim(jumpToEnd = false) {
      stopPlayback();
      sim.word = wordInput.value;
      sim.result = Core.simulate(model, sim.word);
      if (!sim.result.ok) {
        sim.stepIndex = 0;
        sim.active = false;
      } else if (jumpToEnd) {
        sim.stepIndex = sim.result.trace.length - 1;
        sim.active = true;
      } else {
        sim.stepIndex = clamp(sim.stepIndex, 0, Math.max(0, sim.result.trace.length - 1));
      }
    }

    function activeSimSnapshot() {
      if (!sim.active || !sim.result || !sim.result.ok) {
        return { states: new Set(), edges: new Set(), isFinal: false, accepted: false };
      }
      const step = sim.result.trace[sim.stepIndex] || sim.result.trace[0];
      const states = new Set(step ? step.states : []);
      const edges = new Set();
      if (step && Array.isArray(step.edges)) {
        for (const e of step.edges) edges.add(`${e.from}->${e.to}`);
      }
      const isFinal = sim.stepIndex === sim.result.trace.length - 1;
      return {
        states,
        edges,
        isFinal,
        accepted: sim.result.accepted,
      };
    }

    // ── Rendering: SVG Canvas ─────────────────────────────────────────────────
    function renderDockState() {
      for (const [id, btn] of dockButtons.entries()) {
        btn.setAttribute("aria-pressed", String(id === activeTool));
      }
      undoBtn.disabled = !history.canUndo;
      redoBtn.disabled = !history.canRedo;
    }

    function renderCanvas() {
      svgBoard.classList.toggle("mode-move", activeTool === "move" || spacePan);
      svgBoard.classList.toggle("mode-state", activeTool === "state");
      svgBoard.classList.toggle("mode-edge", activeTool === "edge" || !!selection.linkFrom);
      svgBoard.classList.toggle("mode-connect", activeTool === "edge" || !!selection.linkFrom);
      svgBoard.classList.toggle("mode-erase", activeTool === "erase");
      viewport.applyTo(svgBoard, zoomResetBtn);

      const simSnap = activeSimSnapshot();
      const defs = svgEl(
        "defs",
        null,
        svgEl(
          "marker",
          {
            id: "tzi-aut-arrow",
            viewBox: "0 0 10 10",
            refX: 9,
            refY: 5,
            markerWidth: 8.5,
            markerHeight: 8.5,
            orient: "auto-start-reverse",
          },
          svgEl("path", { d: "M 0 0 L 10 5 L 0 10 z", class: "tzi-aut-arrow-head" })
        ),
        svgEl(
          "marker",
          {
            id: "tzi-aut-arrow-accent",
            viewBox: "0 0 10 10",
            refX: 9,
            refY: 5,
            markerWidth: 8.5,
            markerHeight: 8.5,
            orient: "auto-start-reverse",
          },
          svgEl("path", { d: "M 0 0 L 10 5 L 0 10 z", class: "tzi-aut-arrow-head-accent" })
        ),
        svgEl(
          "pattern",
          {
            id: "tzi-aut-grid",
            width: 24,
            height: 24,
            patternUnits: "userSpaceOnUse",
          },
          svgEl("circle", { cx: 12, cy: 12, r: 1, class: "tzi-aut-grid-dot" })
        )
      );

      const nodes = [
        defs,
        svgEl("rect", {
          x: -8000,
          y: -8000,
          width: 16000,
          height: 16000,
          fill: "url(#tzi-aut-grid)",
          "pointer-events": "none",
        }),
      ];

      if (!model.states.length) {
        const ctr = viewport.centerPoint();
        nodes.push(
          svgEl(
            "g",
            { class: "tzi-aut-empty-hint", dataset: { empty: "1" } },
            svgEl("rect", {
              x: ctr.x - 165,
              y: ctr.y - 26,
              width: 330,
              height: 52,
              rx: 10,
            }),
            svgEl("text", { x: ctr.x, y: ctr.y }, "Dvojklikem přidej stav nebo vyber příklad")
          )
        );
      }

      // Edges
      model.trans.forEach((edge, idx) => {
        const geom = edgeGeometry(model, selection.pendingEdge, edge);
        const label = edge.symbols.join(", ");
        const pillW = Math.max(24, label.length * 9.2 + 12);
        const isSel = selection.edgeIndex === idx;
        const isTrav = simSnap.edges.has(`${edge.from}->${edge.to}`);
        const marker = isSel || isTrav ? "url(#tzi-aut-arrow-accent)" : "url(#tzi-aut-arrow)";
        const cls = `tzi-aut-edge${isSel ? " is-selected" : ""}${isTrav ? " is-traversed" : ""}`;
        nodes.push(
          svgEl(
            "g",
            { class: cls, dataset: { e: String(idx) } },
            svgEl("path", { d: geom.d, class: "tzi-aut-edge-path", "marker-end": marker }),
            svgEl("path", { d: geom.d, class: "tzi-aut-edge-hit" }),
            svgEl("rect", {
              class: "tzi-aut-edge-pill",
              x: (geom.lx - pillW / 2).toFixed(1),
              y: (geom.ly - 11).toFixed(1),
              width: pillW.toFixed(1),
              height: 22,
              rx: 6,
            }),
            svgEl("text", { class: "tzi-aut-edge-label", x: geom.lx.toFixed(1), y: geom.ly.toFixed(1) }, label)
          )
        );
      });

      // Pending edge preview
      if (
        selection.pendingEdge &&
        findState(selection.pendingEdge.from) &&
        findState(selection.pendingEdge.to)
      ) {
        const geom = edgeGeometry(model, selection.pendingEdge, selection.pendingEdge);
        nodes.push(
          svgEl(
            "g",
            { class: "tzi-aut-edge is-pending" },
            svgEl("path", {
              d: geom.d,
              class: "tzi-aut-edge-path",
              "marker-end": "url(#tzi-aut-arrow-accent)",
            }),
            svgEl("rect", {
              class: "tzi-aut-edge-pill",
              x: (geom.lx - 14).toFixed(1),
              y: (geom.ly - 11).toFixed(1),
              width: 28,
              height: 22,
              rx: 6,
            }),
            svgEl("text", { class: "tzi-aut-edge-label", x: geom.lx.toFixed(1), y: geom.ly.toFixed(1) }, "?")
          )
        );
      }

      // States (start arrow + accept output arrow + label)
      for (const s of model.states) {
        if (model.start === s.id) {
          nodes.push(
            svgEl("line", {
              class: "tzi-aut-start-arrow",
              x1: s.x - STATE_R - 44,
              y1: s.y,
              x2: s.x - STATE_R - 3,
              y2: s.y,
              "marker-end": "url(#tzi-aut-arrow-accent)",
            })
          );
        }
        const isAccept = model.accept.includes(s.id);
        const isSel = selection.states.has(s.id);
        const isSrc = selection.linkFrom === s.id;
        const isSimActive = simSnap.states.has(s.id);
        let simCls = "";
        if (isSimActive) {
          if (simSnap.isFinal) {
            simCls = isAccept ? " is-active-ok" : simSnap.accepted ? " is-active" : " is-active-err";
          } else {
            simCls = " is-active";
          }
        }
        const cls = `tzi-aut-state${isSel ? " is-selected" : ""}${isSrc ? " is-source" : ""}${simCls}`;
        nodes.push(
          svgEl(
            "g",
            { class: cls, dataset: { s: s.id } },
            svgEl("circle", { class: "tzi-aut-state-hit", cx: s.x, cy: s.y, r: STATE_R + 14 }),
            svgEl("circle", { class: "tzi-aut-state-ring", cx: s.x, cy: s.y, r: STATE_R }),
            isAccept
              ? svgEl("line", {
                  class: "tzi-aut-state-accept",
                  x1: s.x + STATE_R,
                  y1: s.y,
                  x2: s.x + STATE_R + ACCEPT_ARROW_LEN,
                  y2: s.y,
                  "marker-end": "url(#tzi-aut-arrow)",
                })
              : null,
            svgEl("text", { class: "tzi-aut-state-label", x: s.x, y: s.y }, formatSub(s.id))
          )
        );
      }

      // Quick-connect port handle on single selected state
      const singleId = selection.singleState();
      const hidePort =
        !!(dragState && dragState.moved) ||
        !!marqueeState ||
        !!(linkDrag && linkDrag.moved) ||
        !!selection.linkFrom;
      if (singleId && !hidePort) {
        const ss = findState(singleId);
        if (ss) {
          const px = ss.x + 26;
          const py = ss.y < 80 ? ss.y + 26 : ss.y - 26;
          nodes.push(
            svgEl(
              "g",
              { class: "tzi-aut-port", dataset: { port: ss.id } },
              svgEl("title", null, "Táhni k dalšímu stavu pro přechod"),
              svgEl("circle", { class: "tzi-aut-port-hit", cx: px, cy: py, r: 20 }),
              svgEl("circle", { class: "tzi-aut-port-dot", cx: px, cy: py, r: 11.5 }),
              svgEl("text", { class: "tzi-aut-port-glyph", x: px, y: py }, "→")
            )
          );
        }
      }

      // Rubber band preview
      if (linkDrag && linkDrag.moved) {
        nodes.push(
          svgEl("line", {
            class: "tzi-aut-rubber",
            x1: linkDrag.x1,
            y1: linkDrag.y1,
            x2: linkDrag.x2,
            y2: linkDrag.y2,
          })
        );
      }

      // Marquee selection rectangle
      if (marqueeState && marqueeState.moved) {
        const mx = Math.min(marqueeState.x1, marqueeState.x2);
        const my = Math.min(marqueeState.y1, marqueeState.y2);
        nodes.push(
          svgEl("rect", {
            class: "tzi-aut-marquee",
            x: mx,
            y: my,
            width: Math.abs(marqueeState.x2 - marqueeState.x1),
            height: Math.abs(marqueeState.y2 - marqueeState.y1),
          })
        );
      }

      setChildren(svgBoard, nodes);
    }

    // ── Rendering: Context Selection Bar (#tzi-aut-selbar) ───────────────────
    function renderSelBar() {
      const act = document.activeElement;
      const hadFocus = !!(act && selBar.contains(act));
      const prevId = hadFocus ? act.id : "";
      const prevSym = hadFocus && act.dataset ? act.dataset.sym : undefined;
      selection.prune(model);

      let nodes = [];
      if (selection.renaming) {
        const st = findState(selection.renaming);
        if (st) {
          nodes = [
            el("span", { className: "tzi-aut-selbar-title" }, `Přejmenovat ${formatSub(st.id)}`),
            el("input", {
              type: "text",
              id: "tzi-aut-ren-input",
              className: "tzi-aut-rename-input",
              maxlength: "12",
              value: st.id,
              autocomplete: "off",
              "aria-label": "Nový název stavu",
            }),
            el("button", { type: "button", className: "tzi-aut-hud-btn is-primary", id: "tzi-aut-ren-save" }, "Uložit"),
            el("button", { type: "button", className: "tzi-aut-hud-btn", id: "tzi-aut-ren-cancel" }, "Zrušit"),
            selection.error ? el("span", { className: "tzi-aut-selbar-err" }, selection.error) : null,
          ];
        }
      } else if (selection.linkFrom) {
        nodes = [
          el("span", { className: "tzi-aut-selbar-title" }, `Přechod z ${formatSub(selection.linkFrom)} → vyber cílový stav`),
          el("button", { type: "button", className: "tzi-aut-hud-btn", id: "tzi-aut-cancel-link" }, "Zrušit"),
        ];
      } else if (
        selection.pendingEdge ||
        (selection.edgeIndex !== null && model.trans[selection.edgeIndex])
      ) {
        const edge = selection.pendingEdge || model.trans[selection.edgeIndex];
        const syms = selection.pendingEdge ? [] : edge.symbols;
        const symButtons = model.alphabet.map((a) =>
          el(
            "button",
            {
              type: "button",
              className: "tzi-aut-hud-btn is-sym",
              dataset: { sym: a },
              "aria-pressed": String(syms.includes(a)),
              title: `Přepnout symbol ${a}`,
            },
            a
          )
        );
        const epsBtn = el(
          "button",
          {
            type: "button",
            className: "tzi-aut-hud-btn is-sym",
            dataset: { sym: EPS },
            "aria-pressed": String(syms.includes(EPS)),
            title: "Přepnout prázdný ε-přechod (NKA)",
          },
          EPS
        );
        nodes = [
          el(
            "span",
            { className: "tzi-aut-selbar-title" },
            `${formatSub(edge.from)} → ${formatSub(edge.to)}`
          ),
          ...symButtons,
          el("span", { className: "tzi-aut-hud-sep", "aria-hidden": "true" }),
          epsBtn,
          ...(model.alphabet.length > 8
            ? [
                el("input", {
                  type: "text",
                  id: "tzi-aut-edge-text",
                  className: "tzi-aut-rename-input",
                  maxlength: "40",
                  value: syms.join(", "),
                  autocomplete: "off",
                  "aria-label": "Symboly přechodu",
                }),
                el(
                  "button",
                  { type: "button", className: "tzi-aut-hud-btn", id: "tzi-aut-edge-apply" },
                  "Použít"
                ),
              ]
            : []),
          edge.from !== edge.to
            ? el(
                "button",
                {
                  type: "button",
                  className: "tzi-aut-hud-btn",
                  id: "tzi-aut-edge-flip",
                  title: "Otočit směr šipky",
                },
                "Otočit"
              )
            : null,
          selection.pendingEdge
            ? el(
                "button",
                { type: "button", className: "tzi-aut-hud-btn", id: "tzi-aut-edge-discard" },
                "Zrušit"
              )
            : el(
                "button",
                { type: "button", className: "tzi-aut-hud-btn is-danger", id: "tzi-aut-edge-del" },
                "Smazat"
              ),
          selection.error ? el("span", { className: "tzi-aut-selbar-err" }, selection.error) : null,
        ];
      } else if (selection.singleState()) {
        const id = selection.singleState();
        nodes = [
          el("span", { className: "tzi-aut-selbar-title" }, `Stav ${formatSub(id)}`),
          el(
            "button",
            {
              type: "button",
              className: "tzi-aut-hud-btn",
              id: "tzi-aut-st-start",
              "aria-pressed": String(model.start === id),
              title: "Označit jako počáteční stav q₀",
            },
            "Počáteční"
          ),
          el(
            "button",
            {
              type: "button",
              className: "tzi-aut-hud-btn",
              id: "tzi-aut-st-accept",
              "aria-pressed": String(model.accept.includes(id)),
              title: "Označit jako přijímací stav (šipka ven)",
            },
            "Přijímací"
          ),
          el(
            "button",
            {
              type: "button",
              className: "tzi-aut-hud-btn",
              id: "tzi-aut-st-link",
              title: "Vytvořit přechod z tohoto stavu",
            },
            "+ Přechod"
          ),
          el(
            "button",
            {
              type: "button",
              className: "tzi-aut-hud-btn",
              id: "tzi-aut-st-rename",
              title: "Přejmenovat stav (R / F2)",
            },
            "Název"
          ),
          el(
            "button",
            {
              type: "button",
              className: "tzi-aut-hud-btn",
              id: "tzi-aut-st-dup",
              title: "Duplikovat stav (Ctrl+D)",
            },
            "Duplikovat"
          ),
          el(
            "button",
            {
              type: "button",
              className: "tzi-aut-hud-btn is-danger",
              id: "tzi-aut-st-del",
              title: "Smazat stav (Delete)",
            },
            "Smazat"
          ),
        ];
      } else if (selection.states.size > 1) {
        nodes = [
          el("span", { className: "tzi-aut-selbar-title" }, `Vybráno: ${selection.states.size}`),
          el("button", { type: "button", className: "tzi-aut-hud-btn", id: "tzi-aut-sel-all" }, "Vybrat vše"),
          el("button", { type: "button", className: "tzi-aut-hud-btn", id: "tzi-aut-sel-acc" }, "Přijímací ±"),
          el("button", { type: "button", className: "tzi-aut-hud-btn", id: "tzi-aut-sel-copy" }, "Kopírovat"),
          clipboard && clipboard.states.length
            ? el("button", { type: "button", className: "tzi-aut-hud-btn", id: "tzi-aut-sel-paste" }, "Vložit")
            : null,
          el("button", { type: "button", className: "tzi-aut-hud-btn is-danger", id: "tzi-aut-sel-del" }, "Smazat"),
          el("button", { type: "button", className: "tzi-aut-hud-btn", id: "tzi-aut-sel-none" }, "Zrušit"),
        ];
      } else if (activeTool === "state") {
        nodes = [
          el("span", { className: "tzi-aut-selbar-hint" }, "Klepni na plátno pro vložení stavu"),
          el("button", { type: "button", className: "tzi-aut-hud-btn", id: "tzi-aut-add-center" }, "+ Přidat stav"),
          el("button", { type: "button", className: "tzi-aut-hud-btn", id: "tzi-aut-tool-done" }, "Hotovo"),
        ];
      } else if (activeTool === "edge") {
        nodes = [
          el("span", { className: "tzi-aut-selbar-hint" }, "Táhni ze stavu do stavu nebo klepni na zdroj a cíl"),
          el("button", { type: "button", className: "tzi-aut-hud-btn", id: "tzi-aut-tool-done" }, "Zrušit"),
        ];
      } else if (activeTool === "erase") {
        nodes = [
          el("span", { className: "tzi-aut-selbar-hint" }, "Klepni na stav nebo přechod ke smazání"),
          el("button", { type: "button", className: "tzi-aut-hud-btn", id: "tzi-aut-tool-done" }, "Hotovo"),
        ];
      } else if (clipboard && clipboard.states.length) {
        nodes = [
          el("button", { type: "button", className: "tzi-aut-hud-btn", id: "tzi-aut-sel-paste" }, "Vložit ze schránky"),
        ];
      }

      const filtered = nodes.filter(Boolean);
      if (!filtered.length) {
        selBar.hidden = true;
        dom.clear(selBar);
        return;
      }
      setChildren(selBar, filtered);
      selBar.hidden = false;

      let focusTarget = null;
      if (hadFocus) {
        if (prevSym !== undefined) {
          focusTarget = toolbarItems(selBar).find((n) => n.dataset.sym === prevSym) || null;
        } else if (prevId) {
          focusTarget = document.getElementById(prevId);
        }
      }
      syncRoving(selBar, focusTarget);
    }

    // ── Rendering: Status Strip ───────────────────────────────────────────────
    function renderStatus() {
      const info = Core.analyze(model);
      if (statusOverride) {
        statusBadge.className = `tzi-aut-badge ${statusOverride.cls || ""}`.trim();
        statusBadge.textContent = statusOverride.badge;
        statusMsg.textContent = statusOverride.msg;
      } else {
        statusBadge.className = `tzi-aut-badge ${info.badgeCls}`.trim();
        statusBadge.textContent = info.badge;
        statusMsg.textContent = info.message;
      }
      setChildren(metricsEl, [
        el("span", {}, `|Q|=${model.states.length}`),
        el("span", {}, `|Σ|=${model.alphabet.length}`),
        el("span", {}, `|δ|=${info.totalTransitions}`),
        el("span", {}, `|F|=${model.accept.length}`),
      ]);
      return info;
    }

    // ── Rendering: Side Inspector Panels ──────────────────────────────────────
    function renderSimPanel() {
      const preset = PRESETS.find((p) => p.id === activePresetId);
      presetDescEl.textContent = preset ? preset.desc : "Vlastní konečný automat.";

      const res = sim.result;
      if (!res || !res.ok) {
        simVerdict.className = "tzi-aut-verdict is-err";
        setChildren(simVerdict, [
          el("span", { className: "tzi-aut-verdict-title" }, "Nelze simulovat"),
          el("span", { className: "tzi-aut-verdict-sub" }, (res && res.error) || "Chybí počáteční stav."),
        ]);
        dom.clear(simTape);
        dom.clear(simTraceList);
      } else {
        const curStep = res.trace[sim.stepIndex] || res.trace[0];
        const isFinal = sim.stepIndex === res.trace.length - 1;
        const stText = curStep.states.length
          ? `{${curStep.states.map(formatSub).join(", ")}}`
          : "∅ (výpočet uvázl)";

        if (!sim.active) {
          simVerdict.className = "tzi-aut-verdict is-info";
          setChildren(simVerdict, [
            el("span", { className: "tzi-aut-verdict-title" }, "Připraveno ke krokování"),
            el("span", { className: "tzi-aut-verdict-sub" }, `Počáteční konfigurace: ${stText}`),
          ]);
        } else if (isFinal) {
          simVerdict.className = `tzi-aut-verdict ${res.accepted ? "is-ok" : "is-err"}`;
          setChildren(simVerdict, [
            el(
              "span",
              { className: "tzi-aut-verdict-title" },
              res.accepted ? "PŘIJATO" : "ZAMÍTNUTO"
            ),
            el("span", { className: "tzi-aut-verdict-sub" }, `Koncové stavy: ${stText}`),
          ]);
        } else {
          simVerdict.className = "tzi-aut-verdict is-info";
          setChildren(simVerdict, [
            el(
              "span",
              { className: "tzi-aut-verdict-title" },
              `Krok ${sim.stepIndex} / ${res.trace.length - 1}`
            ),
            el("span", { className: "tzi-aut-verdict-sub" }, `Aktivní stavy: ${stText}`),
          ]);
        }

        // Input tape
        if (res.word.length === 0) {
          setChildren(
            simTape,
            el(
              "span",
              { className: `tzi-aut-tape-cell${sim.active ? " is-current" : ""}` },
              "ε (prázdné slovo)"
            )
          );
        } else {
          setChildren(
            simTape,
            res.word.map((ch, i) => {
              const cls =
                sim.active && i + 1 === sim.stepIndex
                  ? "tzi-aut-tape-cell is-current"
                  : sim.active && i + 1 < sim.stepIndex
                  ? "tzi-aut-tape-cell is-read"
                  : "tzi-aut-tape-cell";
              return el("span", { className: cls }, ch);
            })
          );
        }

        // Clickable step trace
        setChildren(
          simTraceList,
          res.trace.map((st, idx) => {
            const label =
              idx === 0
                ? res.hasEps
                  ? "start (ε-uzávěr)"
                  : "start"
                : `znak „${st.symbol}“${st.foreign ? " (mimo Σ)" : ""}`;
            const stStr = st.states.length ? `{${st.states.map(formatSub).join(", ")}}` : "∅";
            return el(
              "button",
              {
                type: "button",
                className: "tzi-aut-trace-step",
                "aria-current": sim.active && idx === sim.stepIndex ? "step" : null,
                onClick: () => {
                  stopPlayback();
                  sim.active = true;
                  sim.stepIndex = idx;
                  renderCanvas();
                  renderSimPanel();
                  if (activeTab === "table") renderTablePanel();
                },
              },
              el(
                "span",
                {},
                el("span", { className: "tzi-aut-trace-idx" }, `${idx}. `),
                label
              ),
              el("span", { className: "tzi-aut-trace-states" }, stStr)
            );
          })
        );
      }

      simPrevBtn.disabled = !res || !res.ok || (sim.active && sim.stepIndex <= 0);
      simNextBtn.disabled = !res || !res.ok || (sim.active && sim.stepIndex >= res.trace.length - 1);
      simPlayBtn.disabled = !res || !res.ok || res.trace.length <= 1;

      // Batch sample words
      const sampleWords = (preset && preset.samples) || ["", model.alphabet[0] || "0"];
      setChildren(
        simSamplesBox,
        sampleWords.map((w) => {
          const check = Core.simulate(model, w);
          const statusCls = check.ok ? (check.accepted ? " is-pass" : " is-fail") : "";
          const verdictLabel = check.ok ? (check.accepted ? "přijato" : "zamítnuto") : "";
          return el(
            "button",
            {
              type: "button",
              className: `tzi-aut-chip${statusCls}`,
              title: verdictLabel ? `Slovo ${w || "ε"}: ${verdictLabel}` : `Otestovat ${w || "ε"}`,
              onClick: () => {
                wordInput.value = w;
                recomputeSim(true);
                renderAll();
              },
            },
            el("span", { className: "tzi-aut-chip-dot", "aria-hidden": "true" }),
            w === "" ? "ε" : w
          );
        })
      );
    }

    function renderTablePanel() {
      if (!model.states.length) {
        setChildren(
          tableContainer,
          el("p", { className: "tzi-aut-hint" }, "Přidej alespoň jeden stav pro zobrazení tabulky δ.")
        );
        return;
      }
      const d = Core.delta(model);
      const showEps = Core.hasEpsilon(model);
      const cols = showEps ? [...model.alphabet, EPS] : model.alphabet.slice();
      const simSnap = activeSimSnapshot();

      const headRow = el(
        "tr",
        {},
        el("th", { scope: "col" }, "δ"),
        cols.map((sym) => el("th", { scope: "col" }, sym))
      );

      const bodyRows = model.states.map((s) => {
        const prefix = `${model.start === s.id ? "→ " : ""}${model.accept.includes(s.id) ? "* " : ""}`;
        const rowBtn = el(
          "button",
          {
            type: "button",
            className: "tzi-aut-table-row-btn",
            onClick: () => {
              selection.selectOnlyState(s.id);
              renderCanvas();
              renderSelBar();
            },
          },
          `${prefix}${formatSub(s.id)}`
        );
        const cells = cols.map((sym) => {
          const targets = (d[s.id] && d[s.id][sym]) || [];
          if (!targets.length) {
            return el("td", { className: "tzi-aut-cell-miss" }, "∅");
          }
          const multi = targets.length > 1 || showEps;
          const text =
            targets.length > 1
              ? `{${targets.map(formatSub).join(", ")}}`
              : formatSub(targets[0]);
          return el("td", { className: multi && targets.length > 1 ? "tzi-aut-cell-multi" : "" }, text);
        });
        return el(
          "tr",
          { className: simSnap.states.has(s.id) ? "is-active-row" : "" },
          el("th", { scope: "row" }, rowBtn),
          cells
        );
      });

      setChildren(
        tableContainer,
        el(
          "table",
          { className: "tzi-aut-table", "aria-label": "Přechodová tabulka automatu" },
          el("thead", {}, headRow),
          el("tbody", {}, bodyRows)
        )
      );
    }

    function buildStateTree() {
      if (!model.start || !model.states.some((s) => s.id === model.start)) return null;
      const d = Core.delta(model);
      const syms = Core.hasEpsilon(model) ? [...model.alphabet, EPS] : model.alphabet.slice();
      const root = { state: model.start, children: [], seen: false };
      const queue = [root];
      const expanded = new Set();
      let count = 0;
      while (queue.length && count < 500) {
        const n = queue.shift();
        count += 1;
        if (expanded.has(n.state)) {
          n.seen = true;
          continue;
        }
        expanded.add(n.state);
        for (const sym of syms) {
          for (const to of (d[n.state] && d[n.state][sym]) || []) {
            const c = { sym, state: to, children: [], seen: false };
            n.children.push(c);
            queue.push(c);
          }
        }
      }
      return root;
    }

    function layoutStateTree(root) {
      const nodes = [];
      let leaf = 0;
      let depth = 0;
      (function walk(n, y, parent) {
        const o = { n, y, parent, x: 0 };
        nodes.push(o);
        depth = Math.max(depth, y);
        if (!n.children.length) {
          o.x = leaf;
          leaf += 1;
          return o;
        }
        const kids = n.children.map((c) => walk(c, y + 1, o));
        o.x = (kids[0].x + kids[kids.length - 1].x) / 2;
        return o;
      })(root, 0, null);
      return { nodes, leaves: leaf, depth };
    }

    function renderTreePanel() {
      const tree = buildStateTree();
      if (!tree) {
        setChildren(
          treeContainer,
          el("p", { className: "tzi-aut-hint" }, "Strom potřebuje počáteční stav.")
        );
        return;
      }
      const L = layoutStateTree(tree);
      const DX = 86;
      const DY = 96;
      const R = 22;
      const X = (o) => 64 + DX / 2 + o.x * DX;
      const Y = (o) => 40 + o.y * DY;
      const W = 64 + L.leaves * DX + 30;
      const H = 40 + L.depth * DY + 50;
      const kids = [
        svgEl(
          "defs",
          null,
          svgEl(
            "marker",
            {
              id: "tzi-aut-tree-arrow",
              viewBox: "0 0 10 10",
              refX: 9,
              refY: 5,
              markerUnits: "userSpaceOnUse",
              markerWidth: 11,
              markerHeight: 11,
              orient: "auto",
            },
            svgEl("path", { d: "M 0 0 L 10 5 L 0 10 z", class: "tzi-aut-arrow-head" })
          )
        ),
      ];
      for (let i = 0; i <= L.depth; i += 1) {
        kids.push(svgEl("text", { class: "tzi-aut-tree-level", x: 8, y: 40 + i * DY + 4 }, `úr. ${i}`));
      }
      const edgeNodes = [];
      const stateNodes = [];
      for (const o of L.nodes) {
        if (o.parent) {
          const x1 = X(o.parent);
          const y1 = Y(o.parent);
          const x2 = X(o);
          const y2 = Y(o);
          const len = Math.hypot(x2 - x1, y2 - y1) || 1;
          const ux = (x2 - x1) / len;
          const uy = (y2 - y1) / len;
          const mx = x1 + (x2 - x1) * 0.45;
          const my = y1 + (y2 - y1) * 0.45;
          edgeNodes.push(
            svgEl(
              "g",
              { class: "tzi-aut-tree-edge" },
              svgEl("line", {
                x1: x1 + ux * R,
                y1: y1 + uy * R,
                x2: x2 - ux * (R + 4),
                y2: y2 - uy * (R + 4),
                "marker-end": "url(#tzi-aut-tree-arrow)",
              }),
              svgEl("rect", { x: mx - 11, y: my - 11, width: 22, height: 22, rx: 6 }),
              svgEl("text", { x: mx, y: my }, o.n.sym)
            )
          );
        }
        const acc = model.accept.includes(o.n.state);
        stateNodes.push(
          svgEl(
            "g",
            { class: `tzi-aut-tree-node${o.n.seen ? " is-seen" : ""}` },
            svgEl("circle", { cx: X(o), cy: Y(o), r: R }),
            svgEl("text", { x: X(o), y: Y(o) }, formatSub(o.n.state)),
            acc
              ? svgEl("line", {
                  class: "tzi-aut-tree-accept",
                  x1: X(o) + R,
                  y1: Y(o),
                  x2: X(o) + R + 20,
                  y2: Y(o),
                  "marker-end": "url(#tzi-aut-tree-arrow)",
                })
              : null
          )
        );
      }
      kids.push(...edgeNodes, ...stateNodes);
      setChildren(
        treeContainer,
        svgEl(
          "svg",
          { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "Stavový strom" },
          kids
        )
      );
    }

    function makeMathOrCode(tex, fallback) {
      if (katexApi && typeof katexApi.renderMathNode === "function") {
        return katexApi.renderMathNode(tex, false);
      }
      return el("code", { className: "mono" }, fallback);
    }

    function stateTex(id) {
      const m = /^([A-Za-z]+)_?(\d+)$/.exec(id);
      return m ? `${m[1]}_{${m[2]}}` : `\\mathrm{${id.replace(/_/g, "\\_")}}`;
    }

    function renderTuplePanel(info) {
      const qTex = model.states.length
        ? `\\{${model.states.map((s) => stateTex(s.id)).join(", ")}\\}`
        : "\\emptyset";
      const sTex = model.alphabet.length
        ? `\\{${model.alphabet.join(", ")}\\}`
        : "\\emptyset";
      const q0Tex = model.start ? stateTex(model.start) : "\\text{neurčen}";
      const fTex = model.accept.length
        ? `\\{${model.accept.map(stateTex).join(", ")}\\}`
        : "\\emptyset";

      const qPlain = `{${model.states.map((s) => formatSub(s.id)).join(", ")}}`;
      const sPlain = `{${model.alphabet.join(", ")}}`;
      const q0Plain = model.start ? formatSub(model.start) : "neurčen";
      const fPlain = model.accept.length ? `{${model.accept.map(formatSub).join(", ")}}` : "∅";

      setChildren(tupleContainer, [
        el(
          "div",
          { className: "tzi-aut-tuple-line" },
          makeMathOrCode("A = (Q, \\Sigma, \\delta, q_0, F)", "A = (Q, Σ, δ, q₀, F)")
        ),
        el(
          "div",
          { className: "tzi-aut-tuple-line" },
          makeMathOrCode(`Q = ${qTex}`, `Q = ${qPlain}`)
        ),
        el(
          "div",
          { className: "tzi-aut-tuple-line" },
          makeMathOrCode(`\\Sigma = ${sTex}`, `Σ = ${sPlain}`)
        ),
        el(
          "div",
          { className: "tzi-aut-tuple-line" },
          makeMathOrCode(`q_0 = ${q0Tex}, \\quad F = ${fTex}`, `q₀ = ${q0Plain}, F = ${fPlain}`)
        ),
      ]);

      setChildren(propGridEl, [
        el(
          "div",
          { className: "tzi-aut-prop-card" },
          el("span", { className: "tzi-aut-prop-key" }, "Třída automatu"),
          el("span", { className: "tzi-aut-prop-val" }, info.badge)
        ),
        el(
          "div",
          { className: "tzi-aut-prop-card" },
          el("span", { className: "tzi-aut-prop-key" }, "Neprázdnost L(A)"),
          el(
            "span",
            { className: "tzi-aut-prop-val" },
            model.start ? (info.nonEmpty ? "L(A) ≠ ∅" : "L(A) = ∅") : "—"
          )
        ),
        el(
          "div",
          { className: "tzi-aut-prop-card" },
          el("span", { className: "tzi-aut-prop-key" }, "Dosažitelné z q₀"),
          el(
            "span",
            { className: "tzi-aut-prop-val" },
            `${info.reachable.size} / ${model.states.length}`
          )
        ),
        el(
          "div",
          { className: "tzi-aut-prop-card" },
          el("span", { className: "tzi-aut-prop-key" }, "Nedosažitelné"),
          el(
            "span",
            { className: "tzi-aut-prop-val" },
            info.unreachable.length ? info.unreachable.map(formatSub).join(", ") : "žádné"
          )
        ),
      ]);

      // Formal delta list
      const d = Core.delta(model);
      const isNfa = !info.isDeterministic;
      const items = [];
      const syms = info.hasEps ? [...model.alphabet, EPS] : model.alphabet;
      for (const s of model.states) {
        for (const a of syms) {
          const targets = (d[s.id] && d[s.id][a]) || [];
          if (!targets.length) continue;
          const rhs =
            isNfa || targets.length > 1
              ? `{${targets.map(formatSub).join(", ")}}`
              : formatSub(targets[0]);
          items.push(el("span", {}, `δ(${formatSub(s.id)}, ${a}) = ${rhs}`));
        }
      }
      if (!items.length) {
        items.push(el("span", {}, "Zatím bez přechodů."));
      }
      setChildren(deltaListEl, items);

      detBtn.disabled = !model.start || info.isComplete;
    }

    function renderExportPanel() {
      if (document.activeElement !== jsonArea) {
        jsonArea.value = Core.exportJson(model);
      }
      tikzArea.value = Core.exportTikz(model);
    }

    function renderAll() {
      renderDockState();
      renderCanvas();
      renderSelBar();
      const info = renderStatus();
      renderSimPanel();
      renderTablePanel();
      if (activeTab === "tree") renderTreePanel();
      renderTuplePanel(info);
      renderExportPanel();
    }

    // ── Pointer Hit Testing & Canvas Events ───────────────────────────────────
    function hitTest(target) {
      if (!(target instanceof Element)) {
        return { portFrom: null, stateId: null, edgeIndex: null, emptyHint: false };
      }
      const port = target.closest("[data-port]");
      const st = target.closest("[data-s]");
      const ed = target.closest("[data-e]");
      const emp = target.closest("[data-empty]");
      return {
        portFrom: port ? port.dataset.port : null,
        stateId: st ? st.dataset.s : null,
        edgeIndex: ed ? Number(ed.dataset.e) : null,
        emptyHint: !!emp,
      };
    }

    function capturePointer(pid) {
      activePointerId = pid;
      try {
        svgBoard.setPointerCapture(pid);
      } catch {
        // Ignore
      }
    }

    function releasePointer(pid) {
      if (activePointerId !== pid) return;
      try {
        svgBoard.releasePointerCapture(pid);
      } catch {
        // Ignore
      }
      activePointerId = null;
    }

    svgBoard.addEventListener("pointerdown", (ev) => {
      const hit = hitTest(ev.target);
      const p = viewport.toSvgPoint(svgBoard, ev);

      if (ev.button === 1 || (ev.button === 0 && (spacePan || activeTool === "move"))) {
        ev.preventDefault();
        panOverride = activeTool !== "move";
        panState = { lastX: ev.clientX, lastY: ev.clientY };
        capturePointer(ev.pointerId);
        svgBoard.classList.add("panning");
        return;
      }
      if (ev.button > 0) return;

      if (hit.emptyHint) {
        const ctr = viewport.centerPoint();
        insertStateAt(ctr.x, ctr.y, true);
        return;
      }

      if (hit.portFrom) {
        const src = findState(hit.portFrom);
        if (!src) return;
        portOverride = true;
        linkDrag = {
          from: hit.portFrom,
          x1: src.x,
          y1: src.y,
          x2: p.x,
          y2: p.y,
          sx: ev.clientX,
          sy: ev.clientY,
          moved: false,
        };
        capturePointer(ev.pointerId);
        return;
      }

      if (activeTool === "select") {
        if (selection.linkFrom && hit.stateId) {
          linkToFixed = { from: selection.linkFrom, to: hit.stateId };
          return;
        }
        if (selection.linkFrom && hit.edgeIndex === null) {
          pendingClick = { type: "cancelLink", sx: ev.clientX, sy: ev.clientY };
          return;
        }
        if (hit.stateId) {
          const s = findState(hit.stateId);
          if (!s) return;
          const ids =
            selection.states.has(hit.stateId) && !ev.shiftKey
              ? [...selection.states]
              : [hit.stateId];
          const orig = Object.create(null);
          for (const gid of ids) {
            const g = findState(gid);
            if (g) orig[gid] = { x: g.x, y: g.y };
          }
          dragState = {
            id: hit.stateId,
            shift: ev.shiftKey,
            ids,
            orig,
            ax: s.x,
            ay: s.y,
            dx: s.x - p.x,
            dy: s.y - p.y,
            sx: ev.clientX,
            sy: ev.clientY,
            moved: false,
            snapshot: cloneModel(model),
          };
          capturePointer(ev.pointerId);
          return;
        }
        if (hit.edgeIndex !== null) {
          pendingClick = { type: "edge", index: hit.edgeIndex, sx: ev.clientX, sy: ev.clientY };
          return;
        }
        if (selection.pendingEdge) {
          pendingClick = { type: "clearPending", sx: ev.clientX, sy: ev.clientY };
          return;
        }
        marqueeState = {
          x1: p.x,
          y1: p.y,
          x2: p.x,
          y2: p.y,
          sx: ev.clientX,
          sy: ev.clientY,
          shift: ev.shiftKey,
          prev: new Set(selection.states),
          moved: false,
        };
        capturePointer(ev.pointerId);
      } else if (activeTool === "state") {
        stateToolPending = { hit, p, sx: ev.clientX, sy: ev.clientY };
      } else if (activeTool === "edge") {
        if (hit.stateId) {
          if (selection.linkFrom) {
            linkDrag = { from: selection.linkFrom, toFixed: hit.stateId };
            return;
          }
          const src = findState(hit.stateId);
          if (!src) return;
          linkDrag = {
            from: hit.stateId,
            x1: src.x,
            y1: src.y,
            x2: p.x,
            y2: p.y,
            sx: ev.clientX,
            sy: ev.clientY,
            moved: false,
          };
          capturePointer(ev.pointerId);
        } else {
          pendingClick = { type: "cancelEdgeTool", sx: ev.clientX, sy: ev.clientY };
        }
      } else if (activeTool === "erase") {
        if (hit.stateId) {
          erasePending = { type: "state", id: hit.stateId, sx: ev.clientX, sy: ev.clientY };
        } else if (hit.edgeIndex !== null) {
          erasePending = { type: "edge", idx: hit.edgeIndex, sx: ev.clientX, sy: ev.clientY };
        }
      }
    });

    svgBoard.addEventListener("pointermove", (ev) => {
      const p = viewport.toSvgPoint(svgBoard, ev);
      if (panState) {
        viewport.panByPixels(
          ev.clientX - panState.lastX,
          ev.clientY - panState.lastY,
          boardWrap.getBoundingClientRect()
        );
        panState.lastX = ev.clientX;
        panState.lastY = ev.clientY;
        viewport.applyTo(svgBoard, zoomResetBtn);
        return;
      }
      if (linkDrag && !linkDrag.toFixed) {
        if (!linkDrag.moved && Math.hypot(ev.clientX - linkDrag.sx, ev.clientY - linkDrag.sy) < 6) {
          return;
        }
        linkDrag.moved = true;
        linkDrag.x2 = p.x;
        linkDrag.y2 = p.y;
        renderCanvas();
        return;
      }
      if (dragState) {
        if (!dragState.moved && Math.hypot(ev.clientX - dragState.sx, ev.clientY - dragState.sy) < 6) {
          return;
        }
        dragState.moved = true;
        const ox = Math.round(p.x + dragState.dx) - dragState.ax;
        const oy = Math.round(p.y + dragState.dy) - dragState.ay;
        for (const gid of dragState.ids) {
          const g = findState(gid);
          const o = dragState.orig[gid];
          if (!g || !o) continue;
          g.x = clamp(o.x + ox, 44, 1956);
          g.y = clamp(o.y + oy, 44, 956);
        }
        renderCanvas();
        return;
      }
      if (marqueeState) {
        if (
          !marqueeState.moved &&
          Math.hypot(ev.clientX - marqueeState.sx, ev.clientY - marqueeState.sy) < 6
        ) {
          return;
        }
        marqueeState.moved = true;
        marqueeState.x2 = p.x;
        marqueeState.y2 = p.y;
        const x0 = Math.min(marqueeState.x1, marqueeState.x2);
        const x1 = Math.max(marqueeState.x1, marqueeState.x2);
        const y0 = Math.min(marqueeState.y1, marqueeState.y2);
        const y1 = Math.max(marqueeState.y1, marqueeState.y2);
        selection.states = marqueeState.shift ? new Set(marqueeState.prev) : new Set();
        for (const s of model.states) {
          if (s.x + STATE_R >= x0 && s.x - STATE_R <= x1 && s.y + STATE_R >= y0 && s.y - STATE_R <= y1) {
            selection.states.add(s.id);
          }
        }
        selection.edgeIndex = null;
        selection.pendingEdge = null;
        selection.renaming = null;
        selection.error = "";
        renderCanvas();
        renderSelBar();
      }
    });

    function finishPointer(ev, canceled) {
      releasePointer(ev.pointerId);
      if (panState) {
        panState = null;
        panOverride = false;
        svgBoard.classList.remove("panning");
        return;
      }
      if (canceled) {
        if (dragState && dragState.moved) {
          model = cloneModel(dragState.snapshot);
        }
        portOverride = false;
        clearToolGestures();
        renderAll();
        return;
      }
      if (linkDrag) {
        const ld = linkDrag;
        linkDrag = null;
        portOverride = false;
        if (ld.toFixed) {
          startConnection(ld.from, ld.toFixed);
          return;
        }
        if (ld.moved) {
          const p = viewport.toSvgPoint(svgBoard, ev);
          const target = model.states.find((s) => Math.hypot(s.x - p.x, s.y - p.y) <= STATE_R + 14);
          if (target) startConnection(ld.from, target.id);
          else renderCanvas();
          return;
        }
        selection.clear();
        selection.linkFrom = ld.from;
        renderCanvas();
        renderSelBar();
        return;
      }
      if (linkToFixed) {
        const lk = linkToFixed;
        linkToFixed = null;
        startConnection(lk.from, lk.to);
        return;
      }
      if (dragState) {
        const d = dragState;
        dragState = null;
        selection.renaming = null;
        selection.error = "";
        selection.edgeIndex = null;
        selection.pendingEdge = null;
        if (d.moved) {
          if (!selection.states.has(d.id)) selection.selectOnlyState(d.id);
          history.push(d.snapshot);
          saveStorage();
          renderExportPanel();
          renderDockState();
        } else if (d.shift) {
          if (selection.states.has(d.id)) selection.states.delete(d.id);
          else selection.states.add(d.id);
        } else {
          selection.selectOnlyState(d.id);
        }
        renderCanvas();
        renderSelBar();
        return;
      }
      if (marqueeState) {
        const mq = marqueeState;
        marqueeState = null;
        selection.renaming = null;
        selection.error = "";
        if (mq.moved) {
          selection.linkFrom = null;
          selection.edgeIndex = null;
          selection.pendingEdge = null;
        } else if (selection.hasAny()) {
          selection.clear();
        }
        renderCanvas();
        renderSelBar();
        return;
      }
      if (pendingClick) {
        const pc = pendingClick;
        pendingClick = null;
        if (Math.hypot(ev.clientX - pc.sx, ev.clientY - pc.sy) > 8) return;
        selection.renaming = null;
        selection.error = "";
        if (pc.type === "edge") selection.selectEdge(pc.index);
        else if (pc.type === "cancelLink") selection.linkFrom = null;
        else if (pc.type === "clearPending") selection.pendingEdge = null;
        else if (pc.type === "cancelEdgeTool") {
          selection.linkFrom = null;
          selection.pendingEdge = null;
        }
        renderCanvas();
        renderSelBar();
        return;
      }
      if (stateToolPending) {
        const pd = stateToolPending;
        stateToolPending = null;
        if (Math.hypot(ev.clientX - pd.sx, ev.clientY - pd.sy) > 8) return;
        if (pd.hit.stateId) {
          selection.selectOnlyState(pd.hit.stateId);
          renderCanvas();
          renderSelBar();
        } else {
          insertStateAt(pd.p.x, pd.p.y, false);
        }
        return;
      }
      if (erasePending) {
        const ep = erasePending;
        erasePending = null;
        if (Math.hypot(ev.clientX - ep.sx, ev.clientY - ep.sy) > 8) return;
        if (ep.type === "state") removeState(ep.id);
        else removeEdge(ep.idx);
      }
    }

    svgBoard.addEventListener("pointerup", (ev) => finishPointer(ev, false));
    svgBoard.addEventListener("pointercancel", (ev) => finishPointer(ev, true));

    svgBoard.addEventListener(
      "wheel",
      (ev) => {
        if (!ev.ctrlKey && !ev.metaKey) return;
        ev.preventDefault();
        const p = viewport.toSvgPoint(svgBoard, ev);
        if (viewport.zoomBy(ev.deltaY < 0 ? 1.12 : 0.89, p.x, p.y)) {
          viewport.applyTo(svgBoard, zoomResetBtn);
        }
      },
      { passive: false }
    );

    svgBoard.addEventListener("dblclick", (ev) => {
      const hit = hitTest(ev.target);
      const p = viewport.toSvgPoint(svgBoard, ev);
      if (activeTool === "select") {
        if (hit.stateId) {
          if (Date.now() - lastAddedAt > 420) {
            selection.selectOnlyState(hit.stateId);
            openRename(hit.stateId);
          }
        } else if (hit.edgeIndex === null) {
          insertStateAt(p.x, p.y, true);
        }
      } else if (activeTool === "state" && !hit.stateId && hit.edgeIndex === null) {
        insertStateAt(p.x, p.y, false);
      }
    });

    // ── HUD & Context Bar Event Bindings ──────────────────────────────────────
    dockPill.addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-tool]");
      if (btn) setTool(btn.dataset.tool);
    });

    undoBtn.addEventListener("click", undo);
    redoBtn.addEventListener("click", redo);
    zoomInBtn.addEventListener("click", () => {
      if (viewport.zoomBy(1.2)) viewport.applyTo(svgBoard, zoomResetBtn);
    });
    zoomOutBtn.addEventListener("click", () => {
      if (viewport.zoomBy(0.83)) viewport.applyTo(svgBoard, zoomResetBtn);
    });
    zoomResetBtn.addEventListener("click", () => {
      viewport.reset();
      viewport.applyTo(svgBoard, zoomResetBtn);
    });
    zoomFitBtn.addEventListener("click", () => {
      viewport.fitStates(model.states);
      viewport.applyTo(svgBoard, zoomResetBtn);
    });

    clearBtn.addEventListener("click", () => {
      if (!model.states.length) return;
      mutate(() => {
        model = freshModel(model.alphabet);
        selection.clear();
        viewport.reset();
        activePresetId = "prazdny";
        presetSelect.value = "prazdny";
        return true;
      }, "Plátno vyčištěno.");
      statusOverride = {
        badge: "Vyčištěno",
        cls: "is-warn",
        msg: "Plátno vyčištěno. Změnu lze vrátit přes Zpět (Ctrl+Z).",
      };
      renderStatus();
    });

    alphaInput.addEventListener("change", () => {
      const parsed = parseAlphabet(alphaInput.value);
      if (!parsed.length) {
        alphaInput.value = model.alphabet.join(", ");
        return;
      }
      mutate(() => {
        model.alphabet = parsed;
        model.trans = model.trans
          .map((t) => ({
            ...t,
            symbols: t.symbols.filter((sym) => sym === EPS || parsed.includes(sym)),
          }))
          .filter((t) => t.symbols.length > 0);
        alphaInput.value = parsed.join(", ");
        selection.clear();
        return true;
      }, `Abeceda nastavena na {${parsed.join(", ")}}.`);
    });

    presetSelect.addEventListener("change", () => {
      const preset = PRESETS.find((p) => p.id === presetSelect.value);
      if (!preset) return;
      mutate(() => {
        activePresetId = preset.id;
        model = cloneModel(preset.model);
        alphaInput.value = model.alphabet.join(", ");
        selection.clear();
        wordInput.value = preset.samples[0] ?? "";
        viewport.fitStates(model.states);
        return true;
      }, `Načten příklad: ${preset.title}.`);
      recomputeSim(true);
      renderAll();
    });

    const selBarActions = {
      "tzi-aut-cancel-link": () => {
        selection.linkFrom = null;
        setTool("select", true);
        renderCanvas();
        renderSelBar();
      },
      "tzi-aut-tool-done": () => {
        selection.linkFrom = null;
        setTool("select");
      },
      "tzi-aut-edge-discard": () => {
        selection.pendingEdge = null;
        selection.error = "";
        renderCanvas();
        renderSelBar();
      },
      "tzi-aut-edge-flip": () => reverseSelectedEdge(),
      "tzi-aut-edge-del": () => {
        if (selection.edgeIndex !== null) removeEdge(selection.edgeIndex);
      },
      "tzi-aut-edge-apply": () => {
        const inp = document.getElementById("tzi-aut-edge-text");
        if (inp) applyEdgeText(inp.value);
      },
      "tzi-aut-ren-save": () => {
        const inp = document.getElementById("tzi-aut-ren-input");
        if (inp && selection.renaming) applyRename(selection.renaming, inp.value);
      },
      "tzi-aut-ren-cancel": () => {
        selection.renaming = null;
        selection.error = "";
        renderSelBar();
      },
      "tzi-aut-st-start": () => {
        const id = selection.singleState();
        if (id) toggleRole("start", id);
      },
      "tzi-aut-st-accept": () => {
        const id = selection.singleState();
        if (id) toggleRole("accept", id);
      },
      "tzi-aut-st-link": () => {
        const id = selection.singleState();
        if (id) {
          selection.linkFrom = id;
          selection.states.clear();
          setTool("edge", true);
          renderCanvas();
          renderSelBar();
        }
      },
      "tzi-aut-st-rename": () => {
        const id = selection.singleState();
        if (id) openRename(id);
      },
      "tzi-aut-st-dup": () => duplicateSelection(),
      "tzi-aut-st-del": () => removeSelection(),
      "tzi-aut-sel-all": () => {
        model.states.forEach((s) => selection.states.add(s.id));
        selection.edgeIndex = null;
        selection.pendingEdge = null;
        renderCanvas();
        renderSelBar();
      },
      "tzi-aut-sel-acc": () => toggleAcceptMulti([...selection.states]),
      "tzi-aut-sel-copy": () => copySelection(),
      "tzi-aut-sel-paste": () => pasteClipboard(),
      "tzi-aut-sel-del": () => removeSelection(),
      "tzi-aut-sel-none": () => {
        selection.clear();
        renderCanvas();
        renderSelBar();
      },
      "tzi-aut-add-center": () => {
        const spot = freeSpot();
        insertStateAt(spot.x, spot.y, false);
      },
    };

    selBar.addEventListener("click", (ev) => {
      const btn = ev.target.closest("button");
      if (!btn || btn.disabled) return;
      if (btn.dataset.sym !== undefined) {
        toggleEdgeSymbol(btn.dataset.sym);
        return;
      }
      const fn = selBarActions[btn.id];
      if (fn) fn();
    });

    selBar.addEventListener("keydown", (ev) => {
      if (ev.target.id === "tzi-aut-ren-input" && selection.renaming) {
        if (ev.key === "Enter") {
          ev.preventDefault();
          applyRename(selection.renaming, ev.target.value);
        } else if (ev.key === "Escape") {
          ev.preventDefault();
          selection.renaming = null;
          selection.error = "";
          renderSelBar();
        }
      } else if (ev.target.id === "tzi-aut-edge-text" && ev.key === "Enter") {
        ev.preventDefault();
        applyEdgeText(ev.target.value);
      }
    });

    // ── Inspector Tabs & Simulator Controls ───────────────────────────────────
    function switchTab(nextId) {
      if (!panels[nextId]) return;
      activeTab = nextId;
      for (const [id, btn] of tabButtons.entries()) {
        btn.setAttribute("aria-selected", String(id === nextId));
      }
      for (const [id, panel] of Object.entries(panels)) {
        panel.hidden = id !== nextId;
      }
      if (nextId === "tree") renderTreePanel();
      if (nextId === "export") {
        jsonArea.value = Core.exportJson(model);
        tikzArea.value = Core.exportTikz(model);
      }
    }

    tabList.addEventListener("click", (ev) => {
      const btn = ev.target.closest("[data-tab]");
      if (btn) switchTab(btn.dataset.tab);
    });

    simRunBtn.addEventListener("click", () => {
      recomputeSim(true);
      renderAll();
    });

    wordInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        recomputeSim(true);
        renderAll();
      }
    });

    wordInput.addEventListener("input", () => {
      stopPlayback();
      sim.word = wordInput.value;
      sim.result = Core.simulate(model, sim.word);
      sim.stepIndex = 0;
      sim.active = false;
      renderCanvas();
      renderSimPanel();
    });

    simPrevBtn.addEventListener("click", () => {
      stopPlayback();
      if (!sim.result || !sim.result.ok) return;
      sim.active = true;
      sim.stepIndex = Math.max(0, sim.stepIndex - 1);
      renderCanvas();
      renderSimPanel();
      if (activeTab === "table") renderTablePanel();
    });

    simNextBtn.addEventListener("click", () => {
      stopPlayback();
      if (!sim.result || !sim.result.ok) return;
      if (!sim.active) {
        sim.active = true;
        sim.stepIndex = 0;
      } else {
        sim.stepIndex = Math.min(sim.result.trace.length - 1, sim.stepIndex + 1);
      }
      renderCanvas();
      renderSimPanel();
      if (activeTab === "table") renderTablePanel();
    });

    simPlayBtn.addEventListener("click", () => {
      if (sim.timerId !== null) {
        stopPlayback();
        return;
      }
      if (!sim.result || !sim.result.ok || sim.result.trace.length <= 1) return;
      if (!sim.active || sim.stepIndex >= sim.result.trace.length - 1) {
        sim.stepIndex = 0;
      }
      sim.active = true;
      simPlayBtn.textContent = "Pauza";
      simPlayBtn.setAttribute("aria-pressed", "true");
      renderCanvas();
      renderSimPanel();
      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      const delayMs = reducedMotion ? 900 : 650;
      sim.timerId = window.setInterval(() => {
        if (!sim.result || sim.stepIndex >= sim.result.trace.length - 1) {
          stopPlayback();
          return;
        }
        sim.stepIndex += 1;
        renderCanvas();
        renderSimPanel();
        if (activeTab === "table") renderTablePanel();
      }, delayMs);
    });

    simResetBtn.addEventListener("click", () => {
      stopPlayback();
      sim.stepIndex = 0;
      sim.active = false;
      renderCanvas();
      renderSimPanel();
      if (activeTab === "table") renderTablePanel();
    });

    // Formal 5-tuple tools
    layoutBtn.addEventListener("click", () => {
      if (!model.states.length) return;
      mutate(() => {
        model = Core.autoLayout(model, viewport.vw, viewport.vh);
        viewport.fitStates(model.states);
        return true;
      }, "Diagram byl automaticky rozložen.");
      tupleFeedback.className = "tzi-aut-feedback is-ok";
      tupleFeedback.textContent = "Rozložení stavů bylo upraveno.";
    });

    detBtn.addEventListener("click", () => {
      const res = Core.determinize(model);
      if (res.error) {
        tupleFeedback.className = "tzi-aut-feedback is-err";
        tupleFeedback.textContent = res.error;
        return;
      }
      mutate(() => {
        model = res.model;
        selection.clear();
        viewport.fitStates(model.states);
        return true;
      }, `Automat determinizován (${res.subsetCount} stavů).`);
      tupleFeedback.className = "tzi-aut-feedback is-ok";
      tupleFeedback.textContent = `Vytvořen ekvivalentní úplný DKA (${res.subsetCount} stavů). Změnu lze vrátit přes Ctrl+Z.`;
    });

    // Export / Import controls
    function setExportFeedback(msg, ok = true) {
      exportFeedback.className = `tzi-aut-feedback ${ok ? "is-ok" : "is-err"}`;
      exportFeedback.textContent = msg;
      dom.announce(msg);
    }

    async function copyText(text, label) {
      try {
        await navigator.clipboard.writeText(text);
        setExportFeedback(`${label} zkopírován do schránky.`, true);
      } catch {
        setExportFeedback("Kopírování do schránky selhalo — zkopíruj text z pole ručně.", false);
      }
    }

    function downloadFile(content, filename, mime) {
      const blob = new Blob([content], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = el("a", { href: url, download: filename });
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    copyJsonBtn.addEventListener("click", () => copyText(jsonArea.value, "JSON"));
    downloadJsonBtn.addEventListener("click", () => {
      downloadFile(jsonArea.value, "automat.json", "application/json;charset=utf-8");
      setExportFeedback("Soubor automat.json stažen.", true);
    });
    importJsonBtn.addEventListener("click", () => {
      const parsed = Core.importJson(jsonArea.value);
      if (parsed.error) {
        setExportFeedback(parsed.error, false);
        return;
      }
      mutate(() => {
        model = parsed.model;
        alphaInput.value = model.alphabet.join(", ");
        selection.clear();
        viewport.fitStates(model.states);
        return true;
      });
      setExportFeedback(`Načteno ${model.states.length} stavů z JSON.`, true);
    });

    copyTikzBtn.addEventListener("click", () => copyText(tikzArea.value, "LaTeX TikZ"));
    downloadTikzBtn.addEventListener("click", () => {
      downloadFile(tikzArea.value, "automat.tex", "text/plain;charset=utf-8");
      setExportFeedback("Soubor automat.tex stažen.", true);
    });

    // ── Capture-Phase Keyboard Shortcuts (guards against base.html S/F) ───────
    document.addEventListener(
      "keydown",
      (ev) => {
        if (
          ev.altKey ||
          dom.isEditableTarget(ev.target) ||
          document.querySelector("dialog[open]")
        ) {
          return;
        }
        const mod = ev.ctrlKey || ev.metaKey;
        const key = ev.key.toLowerCase();

        // Preserve Ctrl+K (command palette) and plain F (reference drawer)
        if (mod && key === "k") return;
        if (!mod && key === "f") return;

        const intercept = () => {
          ev.preventDefault();
          ev.stopImmediatePropagation();
        };

        if (mod && key === "z") {
          intercept();
          if (ev.shiftKey) redo();
          else undo();
          return;
        }
        if (mod && key === "y") {
          intercept();
          redo();
          return;
        }
        if (mod && key === "d" && selection.states.size > 0) {
          intercept();
          duplicateSelection();
          return;
        }
        if (mod && key === "c" && selection.states.size > 0) {
          intercept();
          copySelection();
          return;
        }
        if (mod && key === "v" && clipboard && clipboard.states.length > 0) {
          intercept();
          pasteClipboard();
          return;
        }
        if (mod && key === "a" && boardWrap.contains(document.activeElement)) {
          intercept();
          setTool("select", true);
          model.states.forEach((s) => selection.states.add(s.id));
          selection.edgeIndex = null;
          selection.pendingEdge = null;
          renderCanvas();
          renderSelBar();
          return;
        }

        if (mod) return;

        if (ev.key === " ") {
          if (ev.target && ev.target.closest("button, a")) return;
          intercept();
          if (!spacePan) {
            spacePan = true;
            renderCanvas();
          }
          return;
        }
        if (ev.key === "Escape") {
          intercept();
          selection.clear();
          setTool("select");
          return;
        }
        if (ev.key === "Delete" || ev.key === "Backspace") {
          if (selection.hasAny()) {
            intercept();
            removeSelection();
          }
          return;
        }

        // Edge symbol quick toggle when edge is selected/pending
        const edgeActive =
          selection.pendingEdge ||
          (selection.edgeIndex !== null && model.trans[selection.edgeIndex]);
        if (edgeActive && model.alphabet.includes(ev.key)) {
          intercept();
          toggleEdgeSymbol(ev.key);
          return;
        }

        if ((key === "r" || ev.key === "F2") && selection.singleState()) {
          intercept();
          openRename(selection.singleState());
          return;
        }

        const toolKeys = {
          "1": "select",
          v: "select",
          "2": "move",
          h: "move",
          "3": "state",
          s: "state",
          "4": "edge",
          a: "edge",
          "5": "erase",
          x: "erase",
        };
        if (toolKeys[key]) {
          intercept();
          setTool(toolKeys[key]);
          return;
        }
        if (key === "+" || key === "=") {
          intercept();
          if (viewport.zoomBy(1.2)) viewport.applyTo(svgBoard, zoomResetBtn);
        } else if (key === "-") {
          intercept();
          if (viewport.zoomBy(0.83)) viewport.applyTo(svgBoard, zoomResetBtn);
        } else if (key === "0") {
          intercept();
          viewport.fitStates(model.states);
          viewport.applyTo(svgBoard, zoomResetBtn);
        }
      },
      { capture: true }
    );

    document.addEventListener("keyup", (ev) => {
      if (ev.key === " " && spacePan) {
        spacePan = false;
        renderCanvas();
      }
    });

    // Roving toolbars & ResizeObserver
    wireRoving(historyPill);
    wireRoving(dockPill);
    wireRoving(selBar);
    wireRoving(tabList);

    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => {
        if (viewport.fitContainer(boardWrap)) {
          viewport.applyTo(svgBoard, zoomResetBtn);
          if (!model.states.length) renderCanvas();
        }
      }).observe(boardWrap);
    }

    // Initial fit & render
    viewport.fitContainer(boardWrap);
    if (model.states.length) viewport.fitStates(model.states);
    recomputeSim(true);
    renderAll();
  }

  document.addEventListener("DOMContentLoaded", () => {
    const root = document.getElementById("tzi-automat-app");
    if (root) mountAutomatonDesigner(root);
  });

  // Expose Core for diagnostics/testing
  ns.tziAutomatCore = Core;
})();
