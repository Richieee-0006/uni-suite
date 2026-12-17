/**
 * Printable test page: renders KaTeX markup and wires the print button.
 */
(() => {
  "use strict";

  function renderMath() {
    const katex = window.UniSuite && window.UniSuite.katex;
    if (!katex || typeof katex.renderRichText !== "function") return;
    for (const el of document.querySelectorAll("[data-rich]")) {
      const raw = el.textContent || "";
      el.textContent = "";
      katex.renderRichText(el, raw);
    }
  }

  function init() {
    renderMath();
    for (const btn of document.querySelectorAll("[data-print]")) {
      btn.addEventListener("click", () => window.print());
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }
})();
