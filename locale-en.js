/* Force English numerals/dates even on Persian/Arabic-locale devices.
   Copyright (c) A.R.J. All rights reserved. */
(function () {
  "use strict";
  document.documentElement.lang = "en";
  document.documentElement.dir = "ltr";
  var Core = window.ArjoMusicCore;
  function fix(el) {
    if (!el || el.dataset.localeFixed) return;
    el.dataset.localeFixed = "1";
    el.setAttribute("lang", "en");
    el.setAttribute("dir", "ltr");
    if (el.type === "number" || el.inputMode === "decimal" || el.inputMode === "numeric") {
      el.addEventListener("input", function () {
        if (!Core) return;
        var v = Core.normalizeDigits(el.value);
        if (v !== el.value) el.value = v;
      });
    }
  }
  function scan(root) {
    if (!root || root.nodeType !== 1) return;
    if (root.matches && root.matches("input,textarea")) fix(root);
    if (root.querySelectorAll) root.querySelectorAll("input,textarea").forEach(fix);
  }
  /* Only inspect added nodes: rescanning the whole document on every
     mutation (track rows, playback time text) wasted main-thread time. */
  new MutationObserver(function (records) {
    records.forEach(function (r) { r.addedNodes.forEach(scan); });
  }).observe(document.documentElement, { childList: true, subtree: true });
  scan(document.documentElement);
})();
