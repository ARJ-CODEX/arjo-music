/* ARJO Music app by A.R.J. Offline player for the user's own audio files.
   Copyright (c) A.R.J. All rights reserved. */
(function () {
  "use strict";
  var Core = window.ArjoMusicCore;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };

  var state = {
    tracks: new Map(),       // id -> {meta, blob, url}
    playlists: [],
    settings: Core.sanitizeSettings({}),
    stats: { totalPlaySeconds: 0, totalPlays: 0 },
    filter: "all", search: "", view: "library",
    queue: [], baseQueue: [], pos: -1, currentId: null,
    sleepDeadline: 0, openPlaylistId: null, lastTrackId: null
  };
  if (window.CanvasRenderingContext2D && !CanvasRenderingContext2D.prototype.roundRect) {
    CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h) { this.rect(x, y, w, h); return this; };
  }
  var audio = $("audioEl");
  var actx = null, analyser = null, eqNodes = [], gainNode = null, graphReady = false, graphFailed = false;
  var rafId = 0, sleepTimer = 0, sleepGeneration = 0, toastTimer = 0, lastTimeMark = 0, seeking = false, lastStatsSave = Date.now();
  var wasm = null, wasmTried = false;

  /* ---------- persistence ---------- */
  var LS_KEY = "arjo-music.v1", kvWarned = false;
  var saveKvTimer = 0;
  function saveKvSoon() { /* B8: sliders fire per tick; stringifying all
       playlists/settings on every tick janks. Debounce, flush on change. */
    clearTimeout(saveKvTimer);
    saveKvTimer = setTimeout(function () { saveKvTimer = 0; saveKv(); }, 300);
  }
  function saveKv() {
    clearTimeout(saveKvTimer); saveKvTimer = 0;
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({
        playlists: state.playlists, settings: state.settings, stats: state.stats,
        lastTrackId: state.currentId
      }));
      kvWarned = false;
      return true;
    } catch (e) {
      /* Never lose data silently: warn once until a save succeeds again. */
      if (!kvWarned) { kvWarned = true; toast("Storage is full: playlists/settings could not be saved on this device"); }
      return false;
    }
  }
  function saveAndToast(msg) { if (saveKv()) toast(msg); }
  function loadKv() {
    try {
      var raw = JSON.parse(localStorage.getItem(LS_KEY) || "{}");
      state.settings = Core.sanitizeSettings(raw.settings);
      state.stats = { totalPlaySeconds: Core.clamp(raw.stats && raw.stats.totalPlaySeconds, 0, 1e12),
        totalPlays: Math.floor(Core.clamp(raw.stats && raw.stats.totalPlays, 0, 1e9)) };
      var seenPl = Object.create(null);
      state.playlists = (Array.isArray(raw.playlists) ? raw.playlists.slice(0, Core.MAX_PLAYLISTS) : [])
        .map(function (p) { return Core.sanitizePlaylist(p, null); })
        .filter(function (p) { if (!p || seenPl[p.id]) return false; seenPl[p.id] = 1; return true; });
      state.lastTrackId = typeof raw.lastTrackId === "string" ? raw.lastTrackId : null;
    } catch (e) { /* fresh start */ }
  }
  var dbPromise = null;
  function db() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve) {
      if (!window.indexedDB) { dbPromise = null; return resolve(null); }
      var req = indexedDB.open("arjo-music", 2);
      req.onupgradeneeded = function () {
        var d = req.result;
        if (!d.objectStoreNames.contains("tracks")) d.createObjectStore("tracks", { keyPath: "id" });
        /* Metadata lives apart from audio blobs: a favorite/play-count
           update must not rewrite the whole audio file in IndexedDB. */
        if (!d.objectStoreNames.contains("meta")) d.createObjectStore("meta", { keyPath: "id" });
      };
      req.onsuccess = function () {
        var d = req.result;
        d.onversionchange = function () { try { d.close(); } catch (e) {} dbPromise = null; };
        d.onclose = function () { dbPromise = null; };
        resolve(d);
      };
      /* A transient failure must not be cached forever: allow retry. */
      req.onerror = function () { dbPromise = null; resolve(null); };
      req.onblocked = function () { dbPromise = null; resolve(null); };
    });
    return dbPromise;
  }
  var libraryReady = false, libraryReadyPromise = null;
  function idb(op, arg, storeName) {
    return db().then(function (d) {
      if (!d) return null;
      return new Promise(function (resolve) {
        try {
          var stores = storeName ? [storeName] : ["tracks", "meta"];
          var tx = d.transaction(stores, op === "getAll" ? "readonly" : "readwrite");
          var result, req;
          if (op === "getAll") req = tx.objectStore(stores[0]).getAll();
          else if (op === "put") req = tx.objectStore(stores[0]).put(arg);
          else if (op === "delete") stores.forEach(function (n) { tx.objectStore(n).delete(arg); });
          else if (op === "clear") stores.forEach(function (n) { tx.objectStore(n).clear(); });
          if (req) {
            req.onsuccess = function () { result = req.result; };
            req.onerror = function () { try { tx.abort(); } catch (e) {} };
          }
          /* Success only on transaction commit: request success followed
             by an abort must not be reported as saved. */
          tx.oncomplete = function () { resolve(result === undefined ? true : result); };
          tx.onabort = function () { resolve(null); };
          tx.onerror = function () { resolve(null); };
        } catch (e) { dbPromise = null; resolve(null); }
      });
    });
  }
  function persistTrack(rec, quiet, includeBlob) {
    if (!rec || state.tracks.get(rec.meta.id) !== rec) return Promise.resolve(false);
    var meta = Object.assign({}, rec.meta, { peaks: rec.peaks || null });
    var done = function (r) {
      var ok = r !== null;
      if (!ok && !quiet) toast("Could not save to device storage (full?) — changes may not survive a restart");
      return ok;
    };
    if (includeBlob) {
      return db().then(function (d) {
        if (!d) return done(null);
        return new Promise(function (resolve) {
          try {
            var tx = d.transaction(["tracks", "meta"], "readwrite");
            tx.objectStore("tracks").put(Object.assign({}, rec.meta, { blob: rec.blob, peaks: rec.peaks || null }));
            tx.objectStore("meta").put(meta);
            tx.oncomplete = function () { resolve(done(true)); };
            tx.onabort = function () { resolve(done(null)); };
            tx.onerror = function () { resolve(done(null)); };
          } catch (e) { dbPromise = null; resolve(done(null)); }
        });
      });
    }
    /* Meta-only write: never rewrites the audio blob. */
    return idb("put", meta, "meta").then(done);
  }

  /* ---------- toast / modal / drawer ---------- */
  function toast(msg) {
    var t = $("toast"); t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 3600);
  }
  var modalOpen = false, modalPushed = false, modalReturnFocus = null, suppressPop = 0;
  /* B1: history.back() traversal is async. A pushState in the same task
     (closeModal(); playFromList()->showView("now"), or creating a
     playlist) can be undone when the queued traversal lands, desyncing
     UI and history so the next Back hits Stay/Exit. View pushes made
     while a suppressed traversal is in flight are deferred until its
     popstate settles; only the latest queued view is pushed. */
  var pendingViewPush = null;
  /* B3: opening a modal/drawer while a suppressed history traversal is
     in flight has the same desync hazard as showView: its pushState
     would be undone when the traversal lands. Defer the layer push
     until the traversal settles (view first, then the layer on top). */
  var pendingLayerPush = null;
  /* A suppressed traversal that never lands (history already at its
     start, shell declined to traverse) must not wedge suppressPop
     forever and defer every later push. Each suppression carries a
     token with a safety timeout; popstate consumes the oldest. */
  var suppressTokens = [];
  function suppressNextPop() {
    suppressPop++;
    var tok = { timer: 0 };
    tok.timer = setTimeout(function () {
      var i = suppressTokens.indexOf(tok);
      if (i < 0) return;
      suppressTokens.splice(i, 1);
      suppressPop = Math.max(0, suppressPop - 1);
      flushPendingViewPush();
    }, 1500);
    suppressTokens.push(tok);
  }
  function flushPendingViewPush() {
    if (suppressPop > 0) return;
    if (pendingViewPush) {
      var p = pendingViewPush; pendingViewPush = null;
      if (p.replace) history.replaceState({ view: p.view }, "");
      else history.pushState({ view: p.view }, "");
    }
    if (pendingLayerPush) {
      var lp = pendingLayerPush; pendingLayerPush = null;
      if (lp.kind === "modal" && modalOpen) {
        if (lp.replace) history.replaceState({ view: state.view, modal: true }, "");
        else history.pushState({ view: state.view, modal: true }, "");
        modalPushed = true;
      } else if (lp.kind === "drawer" && drawerOpen) {
        history.pushState({ view: state.view, drawer: true }, "");
        drawerPushed = true;
      }
    }
  }
  function openModal(title, html, wire, replaceHistory) {
    $("modalTitle").textContent = title;
    /* Fresh body node every open: wire() adds click handlers to the body,
       and reusing the node accumulated stale handlers from earlier modals
       (queue entries duplicated, playlist toggles fired multiple times). */
    var oldBody = $("modalBody"), freshBody = oldBody.cloneNode(false);
    oldBody.replaceWith(freshBody);
    freshBody.innerHTML = html;
    $("modalScrim").hidden = false;
    if (!modalOpen) {
      modalReturnFocus = document.activeElement;
      if (suppressPop > 0) {
        pendingLayerPush = { kind: "modal", replace: !!replaceHistory };
        modalPushed = false;
      } else if (replaceHistory) { history.replaceState({ view: state.view, modal: true }, ""); modalPushed = true; }
      else { history.pushState({ view: state.view, modal: true }, ""); modalPushed = true; }
    }
    modalOpen = true;
    if (wire) wire($("modalBody"));
    var first = $("modalBody").querySelector("input, textarea, button:not([disabled])");
    (first || $("modalClose")).focus();
  }
  function hideModal() {
    $("modalScrim").hidden = true; modalOpen = false; $("modalBody").innerHTML = "";
    if (modalReturnFocus && document.contains(modalReturnFocus)) modalReturnFocus.focus();
    modalReturnFocus = null;
  }
  function closeModal() {
    if (!modalOpen) return;
    if (pendingLayerPush && pendingLayerPush.kind === "modal") pendingLayerPush = null;
    hideModal();
    if (modalPushed) { modalPushed = false; suppressNextPop(); history.back(); }
  }
  /* B2: Android Back asks __arjBack first, then the shell traverses
     history asynchronously. If the layer stayed visible until that
     popstate, a fast Close tap would call history.back() a second
     time and consume an extra entry (double-consume). Consume the
     layer immediately and suppress the shell's traversal popstate,
     so Close afterwards is a no-op. Returns true if a layer was open. */
  function consumeLayerBack() {
    if (modalOpen) {
      if (pendingLayerPush && pendingLayerPush.kind === "modal") pendingLayerPush = null;
      modalPushed = false; suppressNextPop(); hideModal(); return true;
    }
    if (drawerOpen) {
      if (pendingLayerPush && pendingLayerPush.kind === "drawer") pendingLayerPush = null;
      drawerPushed = false; suppressNextPop(); setDrawer(false, false); return true;
    }
    return false;
  }
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Tab" || (!modalOpen && !drawerOpen)) return;
    /* Back-law alertdialog owns Tab while open (C1). */
    if (document.querySelector(".arj-back-dialog")) return;
    var layer = modalOpen ? $("modal") : $("drawer");
    var items = Array.from(layer.querySelectorAll(
      'button:not([disabled]), input, textarea, select, a[href], [tabindex]:not([tabindex="-1"])'))
      .filter(function (el) { return el.offsetParent !== null; });
    if (!items.length) return;
    var first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    else if (!layer.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
  });
  $("modalClose").addEventListener("click", closeModal);
  $("modalScrim").addEventListener("click", function (e) { if (e.target === this) closeModal(); });

  var drawerOpen = false, drawerPushed = false;
  function setDrawer(open, push) {
    var wasOpen = drawerOpen;
    drawerOpen = open;
    var d = $("drawer"), scrim = $("drawerScrim");
    if (open) {
      scrim.hidden = false;
      requestAnimationFrame(function () { scrim.classList.add("show"); d.classList.add("open"); });
      d.setAttribute("aria-hidden", "false"); d.inert = false;
      $("menuBtn").setAttribute("aria-expanded", "true");
      if (push !== false && !wasOpen) {
        if (suppressPop > 0) { pendingLayerPush = { kind: "drawer", replace: false }; drawerPushed = false; }
        else { history.pushState({ view: state.view, drawer: true }, ""); drawerPushed = true; }
      }
      $("drawerClose").focus();
    } else {
      scrim.classList.remove("show"); d.classList.remove("open");
      d.setAttribute("aria-hidden", "true"); d.inert = true;
      $("menuBtn").setAttribute("aria-expanded", "false");
      setTimeout(function () { if (!drawerOpen) scrim.hidden = true; }, 320);
      if (pendingLayerPush && pendingLayerPush.kind === "drawer") pendingLayerPush = null;
      if (wasOpen && push !== false && drawerPushed) {
        drawerPushed = false; suppressNextPop(); history.back();
      } else if (push === false) drawerPushed = false;
      if (wasOpen && push !== "keepFocus") $("menuBtn").focus();
    }
    document.querySelectorAll("[data-drawer-view]").forEach(function (b) {
      b.classList.toggle("active", b.dataset.drawerView === state.view);
    });
  }
  $("menuBtn").addEventListener("click", function () { setDrawer(true); });
  $("drawerClose").addEventListener("click", function () { setDrawer(false); });
  $("drawerScrim").addEventListener("click", function () { setDrawer(false); });
  document.querySelectorAll("[data-drawer-view]").forEach(function (b) {
    b.addEventListener("click", function () { setDrawer(false, false); showView(b.dataset.drawerView, "replace"); });
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape") { if (modalOpen) closeModal(); else if (drawerOpen) setDrawer(false); else closeOpenPanel(); }
    if (e.key === " " && state.view === "now" && !modalOpen && !drawerOpen && !/INPUT|TEXTAREA|SELECT|BUTTON/.test(document.activeElement.tagName)) {
      e.preventDefault(); togglePlay();
    }
  });

  /* ---------- views / navigation ---------- */
  function showView(view, push) {
    if (state.view === "now" && view !== "now") {
      var lt = $("lyricsText");
      if (lt && lt.dataset.dirty) {
        var r = state.tracks.get(lt.dataset.trackId);
        if (r) { r.meta.lyrics = lt.value.slice(0, 20000); persistTrack(r); }
        delete lt.dataset.dirty;
      }
    }
    if (push === undefined && view === state.view && !modalOpen && !drawerOpen) push = false;
    state.view = view;
    ["library", "playlists", "now", "more"].forEach(function (v) {
      $("view-" + v).hidden = v !== view;
      $("view-" + v).classList.toggle("active", v === view);
    });
    document.querySelectorAll("#bottomNav button").forEach(function (b) {
      b.classList.toggle("active", b.dataset.view === view);
    });
    if (view === "more") renderStats();
    if (view === "now") { drawWave(); maybeStartViz(); } else stopViz();
    if (push === "replace" || push !== false) {
      if (suppressPop > 0) pendingViewPush = { view: view, replace: push === "replace" };
      else if (push === "replace") history.replaceState({ view: view }, "");
      else history.pushState({ view: view }, "");
    }
    window.scrollTo({ top: 0, behavior: document.body.classList.contains("reduced-motion") ? "auto" : "smooth" });
  }
  document.querySelectorAll("#bottomNav button").forEach(function (b) {
    b.addEventListener("click", function () { showView(b.dataset.view); });
  });
  /* B4: Queue/Lyrics panels are layers for Back (the guide promises
     Back closes the open panel). They own no history entry, so Back
     closes them in place instead of leaving the Now Playing view. */
  function openPanelId() {
    if (!$("queuePanel").hidden) return "queuePanel";
    if (!$("lyricsPanel").hidden) return "lyricsPanel";
    return null;
  }
  function closeOpenPanel() {
    var id = openPanelId();
    if (!id) return false;
    $(id).hidden = true;
    $(id === "queuePanel" ? "queueBtn" : "lyricsBtn").focus();
    return true;
  }
  window.addEventListener("popstate", function (e) {
    if (suppressPop > 0) {
      var tok = suppressTokens.shift();
      if (tok) clearTimeout(tok.timer);
      suppressPop--; flushPendingViewPush(); return;
    }
    if (modalOpen) {
      /* History Back cannot be vetoed after popstate: if the modal
         form is dirty, restore its history entry and ask
         Discard/Keep editing instead of silently losing the edits. */
      var dirtyModal = Array.from(document.querySelectorAll("#modal input, #modal textarea"))
        .some(function (el) { return el.value !== el.defaultValue; });
      if (dirtyModal && window.__arjBack) {
        history.pushState({ view: state.view, modal: true }, "");
        modalPushed = true; window.__arjBack(); return;
      }
      if (pendingLayerPush && pendingLayerPush.kind === "modal") pendingLayerPush = null;
      modalPushed = false; hideModal(); return;
    }
    if (drawerOpen) { setDrawer(false, false); return; }
    if (state.view === "now" && closeOpenPanel()) {
      /* Browser Back consumed a view entry to close the panel; restore
         it so the next Back is the one that leaves Now Playing. */
      history.pushState({ view: "now" }, "");
      return;
    }
    showView((e.state && e.state.view) || "library", false);
  });

  /* ---------- track helpers ---------- */
  function meta(id) { var r = state.tracks.get(id); return r ? r.meta : null; }
  function allMetas() { return Array.from(state.tracks.values()).map(function (r) { return r.meta; }); }
  function visibleMetas() {
    var list = allMetas();
    if (state.filter === "favorites") list = list.filter(function (t) { return t.favorite; });
    if (state.filter === "recent") list = list.filter(function (t) { return t.lastPlayedAt > 0; });
    list = Core.searchTracks(list, state.search);
    return Core.sortTracks(list, state.filter === "recent" ? "recent" : state.settings.sort);
  }
  function initial(t) { var c = Array.from((t.title || "♪").trim())[0]; return (c || "♪").toUpperCase(); }

  function trackRow(t, opts) {
    opts = opts || {};
    var playing = t.id === state.currentId && !audio.paused;
    var current = t.id === state.currentId;
    return '<div class="track' + (current ? " playing" : "") + '" data-id="' + esc(t.id) + '">' +
      '<span class="track-disc" aria-hidden="true">' + esc(initial(t)) + "</span>" +
      '<button class="track-main" data-act="play" type="button"><strong>' + esc(t.title) + "</strong><small>" +
      esc(t.artist) + (t.album ? " · " + esc(t.album) : "") + "</small></button>" +
      '<span class="row-eq" aria-hidden="true"><span></span><span></span><span></span></span>' +
      '<span class="track-dur">' + (t.duration ? Core.fmtTime(t.duration) : "—") + "</span>" +
      '<button class="fav-btn' + (t.favorite ? " on" : "") + '" data-act="fav" type="button" aria-label="Favorite ' +
      esc(t.title) + '" aria-pressed="' + t.favorite + '">' + (t.favorite ? "♥" : "♡") + "</button>" +
      '<button class="menu-dot" data-act="menu" type="button" aria-label="Options for ' + esc(t.title) + '">⋯</button></div>';
  }
  function renderLibrary() {
    var list = visibleMetas(), box = $("trackList");
    var total = state.tracks.size;
    $("heroStats").textContent = total
      ? Core.fmtNum(total) + " track" + (total === 1 ? "" : "s") + " on this device · " +
        Core.fmtTime(Core.statsSummary(allMetas(), state.stats).totalDuration) + " of music · fully offline."
      : "Import audio files from this device. Everything stays on the device — no account, no streaming, no tracking.";
    if (!list.length) {
      box.innerHTML = '<div class="empty"><div class="big-disc" aria-hidden="true">♪</div>' +
        "<h3>" + (total ? "Nothing matches" : "Your stage is empty") + "</h3><p>" +
        (total ? "Try a different search or filter."
               : "Import your own audio files, or hear the generated test tone to explore the player.") +
        '</p><button class="primary-btn" id="emptyImport" type="button">Import audio files</button></div>';
      var b = $("emptyImport"); if (b) b.addEventListener("click", pickAudio);
      return;
    }
    box.innerHTML = list.map(trackRow).join("");
    box.querySelectorAll(".track").forEach(function (row, i) {
      /* Only the first screenful animates; 2,000 staggered rows waste GPU. */
      row.style.animationDelay = (i < 24 ? Math.min(i * 28, 420) : 0) + "ms";
      if (i >= 24) row.style.animation = "none";
    });
  }
  $("trackList").addEventListener("click", function (e) {
    var btn = e.target.closest("[data-act]"); if (!btn) return;
    var id = e.target.closest(".track").dataset.id;
    if (btn.dataset.act === "play") {
      if (id === state.currentId) { togglePlay(); showView("now"); }
      else playFromList(visibleMetas().map(function (t) { return t.id; }), id);
    }
    else if (btn.dataset.act === "fav") toggleFav(id);
    else if (btn.dataset.act === "menu") trackMenu(id, visibleMetas().map(function (t) { return t.id; }));
  });
  function toggleFav(id) {
    var r = state.tracks.get(id); if (!r) return;
    var active = document.activeElement;
    var refocus = active && active.dataset && active.dataset.act === "fav" &&
      active.closest(".track") && active.closest(".track").dataset.id === id;
    var favBox = refocus ? active.closest("#trackList,#playlistDetail,#topTracks,#view-now") : null;
    var favBoxId = favBox ? favBox.id : null;
    r.meta.favorite = !r.meta.favorite; persistTrack(r);
    renderLibrary(); renderNowMeta(); renderPlaylists();
    if (refocus) {
      var scope = favBoxId ? document.getElementById(favBoxId) : document;
      var btn = scope && scope.querySelector('.track[data-id="' + id + '"] [data-act="fav"]');
      if (btn) btn.focus();
    }
    toast(r.meta.favorite ? "Added to favorites ♥" : "Removed from favorites");
  }
  function trackMenu(id, contextIds) {
    var t = meta(id); if (!t) return;
    openModal(t.title, '<div class="action-list">' +
      '<button data-a="play" type="button">▶&ensp;Play now</button>' +
      '<button data-a="next" type="button">⏭&ensp;Play next</button>' +
      '<button data-a="queue" type="button">☰&ensp;Add to queue</button>' +
      '<button data-a="playlist" type="button">＋&ensp;Add to playlist…</button>' +
      '<button data-a="edit" type="button">✎&ensp;Edit details &amp; lyrics</button>' +
      '<button data-a="remove" class="danger" type="button">✕&ensp;Remove from library</button></div>' +
      '<p class="panel-note">' + esc(t.artist) + (t.album ? " · " + esc(t.album) : "") + " · " +
      Core.fmtTime(t.duration) + " · " + Core.fmtBytes(t.size) +
      (t.playCount ? " · played " + Core.fmtNum(t.playCount) + "×" : "") + "</p>",
      function (body) {
        body.addEventListener("click", function (e) {
          var b = e.target.closest("[data-a]"); if (!b) return;
          var a = b.dataset.a;
          if (a === "play") {
            closeModal();
            /* Play from the list the menu was opened in; if the track is
               not in it (search/filter changed), play just this track —
               never a different song. */
            var ctx = (contextIds && contextIds.indexOf(id) >= 0) ? contextIds : [id];
            playFromList(ctx.slice(), id);
          }
          else if (a === "next") { enqueue(id, "next"); closeModal(); }
          else if (a === "queue") { enqueue(id, "end"); closeModal(); }
          else if (a === "playlist") addToPlaylistModal(id);
          else if (a === "edit") editTrackModal(id);
          else if (a === "remove") confirmRemove(id);
        });
      });
  }
  function confirmRemove(id) {
    var t = meta(id);
    openModal("Remove track?", "<p>Remove <strong>" + esc(t.title) + "</strong> from ARJO Music? " +
      "Your original file outside the app is not touched.</p>" +
      '<div class="modal-actions"><button class="ghost-btn" id="rmCancel" type="button">Keep it</button>' +
      '<button class="primary-btn" id="rmYes" type="button">Remove</button></div>', function () {
        $("rmCancel").addEventListener("click", closeModal);
        $("rmYes").addEventListener("click", function () { removeTrack(id); closeModal(); });
      });
  }
  function removeTrack(id) {
    var r = state.tracks.get(id); if (!r) return;
    var wasCurrent = state.currentId === id;
    if (wasCurrent) {
      stopPlayback(); state.currentId = null;
      audio.removeAttribute("src"); audio.load();
    }
    if (r.url) URL.revokeObjectURL(r.url);
    state.tracks.delete(id);
    if (wasCurrent) clearMediaSession();
    idb("delete", id).then(function (r) {
      if (r === null) toast("Removed here, but device storage could not be updated");
    });
    /* Duplicate occurrences (C3): shift pos arithmetically, never
       indexOf(currentId), which re-anchors to the first duplicate. */
    var removedBeforePos = state.pos > 0
      ? state.queue.slice(0, state.pos).filter(function (x) { return x === id; }).length : 0;
    state.queue = state.queue.filter(function (x) { return x !== id; });
    state.baseQueue = state.baseQueue.filter(function (x) { return x !== id; });
    state.playlists.forEach(function (p) { p.trackIds = p.trackIds.filter(function (x) { return x !== id; }); });
    state.pos = state.currentId ? Math.max(0, state.pos - removedBeforePos) : -1;
    saveKv(); renderAll(); toast("Track removed");
  }
  function editTrackModal(id) {
    var t = meta(id);
    openModal("Edit details",
      '<label>Title<input class="text-input" id="edTitle" lang="en" value="' + esc(t.title) + '"></label>' +
      '<label>Artist<input class="text-input" id="edArtist" lang="en" value="' + esc(t.artist) + '"></label>' +
      '<label>Album<input class="text-input" id="edAlbum" lang="en" value="' + esc(t.album) + '"></label>' +
      '<label>Lyrics<textarea class="text-input" id="edLyrics" rows="6" lang="en">' + esc(t.lyrics) + "</textarea></label>" +
      '<div class="modal-actions"><button class="ghost-btn" id="edCancel" type="button">Cancel</button>' +
      '<button class="primary-btn" id="edSave" type="button">Save</button></div>', function () {
        $("edCancel").addEventListener("click", closeModal);
        $("edSave").addEventListener("click", function () {
          var r = state.tracks.get(id); if (!r) { closeModal(); return; }
          r.meta.title = Core.str($("edTitle").value) || r.meta.title;
          r.meta.artist = Core.str($("edArtist").value) || "Unknown artist";
          r.meta.album = Core.str($("edAlbum").value);
          r.meta.lyrics = $("edLyrics").value.slice(0, 20000);
          if (state.currentId === id) {
            var lt = $("lyricsText");
            if (lt) { lt.value = r.meta.lyrics; lt.dataset.dirty = ""; }
          }
          closeModal(); renderAll();
          var menuBtn = document.querySelector('.track[data-id="' + id + '"] [data-act="menu"]');
          if (menuBtn) menuBtn.focus();
          persistTrack(r).then(function (ok) { if (ok) toast("Saved"); });
        });
      });
  }

  /* ---------- playlists ---------- */
  function renderPlaylists() {
    var box = $("playlistList");
    if (!state.playlists.length) {
      box.innerHTML = '<div class="empty span-all"><div class="big-disc" aria-hidden="true">☰</div>' +
        "<h3>No playlists yet</h3><p>Create your first set — focus, training, night drive — then add tracks from any track menu.</p>" +
        '<button class="primary-btn" id="emptyPl" type="button">＋ New playlist</button></div>';
      $("emptyPl").addEventListener("click", newPlaylistModal);
    } else {
      box.innerHTML = state.playlists.map(function (p) {
        var dur = p.trackIds.reduce(function (s, id) { var t = meta(id); return s + (t ? t.duration : 0); }, 0);
        return '<button class="playlist-card" data-pl="' + esc(p.id) + '" type="button"><span class="pl-icon">♫</span>' +
          "<strong>" + esc(p.name) + "</strong><small>" + p.trackIds.length + " track" +
          (p.trackIds.length === 1 ? "" : "s") + " · " + Core.fmtTime(dur) + "</small></button>";
      }).join("");
    }
    renderPlaylistDetail();
  }
  $("playlistList").addEventListener("click", function (e) {
    var card = e.target.closest("[data-pl]"); if (!card) return;
    state.openPlaylistId = card.dataset.pl; renderPlaylistDetail();
    $("playlistDetail").scrollIntoView({
      behavior: document.body.classList.contains("reduced-motion") ? "auto" : "smooth", block: "start" });
  });
  function renderPlaylistDetail() {
    var box = $("playlistDetail");
    var p = state.playlists.find(function (x) { return x.id === state.openPlaylistId; });
    if (!p) { box.hidden = true; box.innerHTML = ""; return; }
    box.hidden = false;
    var rows = p.trackIds.map(function (id) { return meta(id); }).filter(Boolean);
    box.innerHTML = '<div class="panel"><div class="panel-head"><h3>' + esc(p.name) + "</h3>" +
      '<button class="icon-btn" id="plClose" type="button" aria-label="Close playlist">✕</button></div>' +
      '<div class="chips wrap">' +
      '<button class="chip active" id="plPlay" type="button">▶ Play all</button>' +
      '<button class="chip" id="plShuffle" type="button">⤨ Shuffle play</button>' +
      '<button class="chip" id="plAdd" type="button">＋ Add tracks</button>' +
      '<button class="chip" id="plRename" type="button">✎ Rename</button>' +
      '<button class="chip" id="plExportJson" type="button">⤓ Export JSON</button>' +
      '<button class="chip" id="plExportM3u" type="button">⤓ Export M3U</button>' +
      '<button class="chip" id="plDelete" type="button">✕ Delete</button></div>' +
      (rows.length ? '<div class="track-list">' + rows.map(trackRow).join("") + "</div>"
                   : '<p class="panel-note">This playlist is empty. Add tracks to get started.</p>') + "</div>";
    $("plClose").addEventListener("click", function () { state.openPlaylistId = null; renderPlaylistDetail(); });
    var playableIds = function () { return p.trackIds.filter(function (id) { return state.tracks.has(id); }); };
    $("plPlay").addEventListener("click", function () {
      var ids = playableIds();
      if (!ids.length) { toast("No tracks from this playlist are in your library yet"); return; }
      playFromList(ids, ids[0]);
    });
    $("plShuffle").addEventListener("click", function () {
      var ids = playableIds();
      if (!ids.length) { toast("No tracks from this playlist are in your library yet"); return; }
      state.settings.shuffle = true; syncToggleButtons(); saveKv();
      playFromList(ids, ids[Math.floor(Math.random() * ids.length)]);
    });
    $("plAdd").addEventListener("click", function () { addTracksModal(p.id); });
    $("plRename").addEventListener("click", function () { renamePlaylistModal(p.id); });
    $("plDelete").addEventListener("click", function () {
      openModal("Delete playlist?", "<p>Delete <strong>" + esc(p.name) + "</strong>? Tracks stay in your library.</p>" +
        '<div class="modal-actions"><button class="ghost-btn" id="pdNo" type="button">Keep</button>' +
        '<button class="primary-btn" id="pdYes" type="button">Delete</button></div>', function () {
          $("pdNo").addEventListener("click", closeModal);
          $("pdYes").addEventListener("click", function () {
            state.playlists = state.playlists.filter(function (x) { return x.id !== p.id; });
            state.openPlaylistId = null; closeModal(); renderPlaylists(); saveAndToast("Playlist deleted");
          });
        });
    });
    var exportSnapshot = function () {
      var snapP = { id: p.id, name: p.name, trackIds: p.trackIds.slice(), createdAt: p.createdAt };
      var snapById = byId();
      var ghosts = snapP.trackIds.filter(function (id) { return !snapById[id]; }).length;
      return { p: snapP, byId: snapById, ghosts: ghosts };
    };
    $("plExportJson").addEventListener("click", function () {
      var snap = exportSnapshot();
      download(p.name + ".arjo-playlist.json",
        { snapshot: snap, serialize: function (sn) { return JSON.stringify(Core.playlistJson(sn.p, sn.byId), null, 2); } },
        "application/json",
        "Saved: " + p.name + ".arjo-playlist.json" + (snap.ghosts ? " (" + snap.ghosts + " missing track(s) omitted)" : ""));
    });
    $("plExportM3u").addEventListener("click", function () {
      var snap = exportSnapshot();
      download(p.name + ".m3u",
        { snapshot: snap, serialize: function (sn) { return Core.toM3u(sn.p, sn.byId); } },
        "audio/x-mpegurl",
        "Saved: " + p.name + ".m3u" + (snap.ghosts ? " (" + snap.ghosts + " missing track(s) omitted)" : ""));
    });
    box.querySelectorAll(".track").forEach(function (row) {
      row.addEventListener("click", function (e) {
        var btn = e.target.closest("[data-act]"); if (!btn) return;
        var id = row.dataset.id;
        if (btn.dataset.act === "play") playFromList(p.trackIds.slice(), id);
        else if (btn.dataset.act === "fav") toggleFav(id);
        else if (btn.dataset.act === "menu") trackMenu(id, p.trackIds.slice());
      });
    });
  }
  function byId() { var o = Object.create(null); state.tracks.forEach(function (r, id) { o[id] = r.meta; }); return o; }
  function newPlaylistModal(onCreated) {
    if (state.playlists.length >= Core.MAX_PLAYLISTS) { toast("Playlist limit reached (" + Core.MAX_PLAYLISTS + ")"); return; }
    openModal("New playlist",
      '<label>Name<input class="text-input" id="plName" lang="en" placeholder="e.g. Night drive" maxlength="120"></label>' +
      '<div class="modal-actions"><button class="ghost-btn" id="plCancel" type="button">Cancel</button>' +
      '<button class="primary-btn" id="plCreate" type="button">Create playlist</button></div>', function () {
        $("plName").focus();
        $("plCancel").addEventListener("click", closeModal);
        $("plCreate").addEventListener("click", function () {
          var name = Core.str($("plName").value, 120) || "Untitled playlist";
          var p = { id: Core.uid("pl"), name: name, trackIds: [], createdAt: Date.now() };
          state.playlists.push(p); state.openPlaylistId = p.id;
          if (typeof onCreated === "function") onCreated(p);
          closeModal(); showView("playlists"); renderPlaylists();
          saveAndToast("Playlist created: " + name);
        });
      });
  }
  function renamePlaylistModal(id) {
    var p = state.playlists.find(function (x) { return x.id === id; });
    openModal("Rename playlist",
      '<label>Name<input class="text-input" id="plName" lang="en" maxlength="120" value="' + esc(p.name) + '"></label>' +
      '<div class="modal-actions"><button class="ghost-btn" id="plCancel" type="button">Cancel</button>' +
      '<button class="primary-btn" id="plSave" type="button">Save</button></div>', function () {
        $("plCancel").addEventListener("click", closeModal);
        $("plSave").addEventListener("click", function () {
          p.name = Core.str($("plName").value, 120) || p.name;
          closeModal(); renderPlaylists(); saveAndToast("Renamed");
        });
      });
  }
  function addToPlaylistModal(trackId) {
    if (!state.playlists.length) {
      /* Creating the first playlist must still add the track. */
      newPlaylistModal(function (p) { p.trackIds.push(trackId); });
      return;
    }
    openModal("Add to playlist", state.playlists.map(function (p) {
      var has = p.trackIds.indexOf(trackId) >= 0;
      return '<button class="pick-row" data-pl="' + esc(p.id) + '" type="button"><span>♫</span><span>' +
        esc(p.name) + "<small>" + p.trackIds.length + " tracks" + (has ? " · already added" : "") + "</small></span></button>";
    }).join(""), function (body) {
      body.addEventListener("click", function (e) {
        var b = e.target.closest("[data-pl]"); if (!b) return;
        var p = state.playlists.find(function (x) { return x.id === b.dataset.pl; });
        if (!p) { closeModal(); return; }
        var already = p.trackIds.indexOf(trackId) >= 0;
        if (!already) {
          if (p.trackIds.length >= Core.MAX_PER_PLAYLIST) { toast("That playlist is full"); return; }
          p.trackIds.push(trackId); renderPlaylists();
        }
        closeModal();
        if (already) toast("Already in " + p.name);
        else saveAndToast("Added to " + p.name);
      });
    });
  }
  function addTracksModal(playlistId, focusId) {
    var p = state.playlists.find(function (x) { return x.id === playlistId; });
    if (!p) return;
    var list = Core.sortTracks(allMetas(), "title");
    if (!list.length) { toast("Import music first"); return; }
    openModal("Add tracks to " + p.name, list.map(function (t) {
      var has = p.trackIds.indexOf(t.id) >= 0;
      return '<button class="pick-row" data-t="' + esc(t.id) + '" type="button"><span>' + (has ? "✓" : "＋") +
        "</span><span>" + esc(t.title) + "<small>" + esc(t.artist) + "</small></span></button>";
    }).join("") + '<div class="modal-actions"><button class="primary-btn" id="atDone" type="button">Done</button></div>',
    function (body) {
      if (focusId) {
        var fb = body.querySelector('[data-t="' + focusId + '"]');
        if (fb) fb.focus();
      }
      body.addEventListener("click", function (e) {
        if (e.target.id === "atDone") { saveKv(); closeModal(); renderPlaylists(); return; }
        var b = e.target.closest("[data-t]"); if (!b) return;
        var id = b.dataset.t, i = p.trackIds.indexOf(id);
        if (i >= 0) p.trackIds.splice(i, 1);
        else if (p.trackIds.length >= Core.MAX_PER_PLAYLIST) { toast("That playlist is full"); return; }
        else p.trackIds.push(id);
        saveKvSoon(); addTracksModal(playlistId, id); renderPlaylists();
      });
    });
  }
  $("newPlaylistBtn").addEventListener("click", newPlaylistModal);

  /* ---------- stats / more ---------- */
  function renderStats() {
    var s = Core.statsSummary(allMetas(), state.stats);
    var cards = [
      [Core.fmtNum(s.trackCount), "Tracks"],
      [Core.fmtTime(s.totalDuration), "Library length"],
      [Core.fmtNum(s.favorites), "Favorites"],
      [Core.fmtNum(s.totalPlays), "Total plays"],
      [Core.fmtTime(s.listeningSeconds), "Listening time"],
      [Core.fmtNum(state.playlists.length), "Playlists"]
    ];
    $("statsGrid").innerHTML = cards.map(function (c) {
      return '<div class="stat"><b>' + esc(c[0]) + "</b><span>" + esc(c[1]) + "</span></div>";
    }).join("");
    $("topTracks").innerHTML = s.top.length
      ? '<div class="track-list">' + s.top.map(trackRow).join("") + "</div>"
      : '<p class="panel-note">Play some music and your most-played tracks will appear here.</p>';
    $("topTracks").querySelectorAll(".track").forEach(function (row) {
      row.addEventListener("click", function (e) {
        var btn = e.target.closest("[data-act]"); if (!btn) return;
        if (btn.dataset.act === "play") playFromList(s.top.map(function (t) { return t.id; }), row.dataset.id);
        else if (btn.dataset.act === "fav") toggleFav(row.dataset.id);
        else if (btn.dataset.act === "menu") trackMenu(row.dataset.id, s.top.map(function (t) { return t.id; }));
      });
    });
  }
  function download(name, text, type, successMsg) {
    var done = successMsg || ("Saved: " + name);
    /* B6: heavy serialization (large backup/playlist) runs after the
       tap paints, not synchronously on the UI thread in the handler. */
    if (typeof text === "function" || (text && typeof text.serialize === "function")) {
      /* Snapshot was captured at click time; only serialization defers,
         so edits/clears in the defer window cannot change the export. */
      toast("Preparing export…");
      setTimeout(function () {
        try { download(name, typeof text === "function" ? text() : text.serialize(text.snapshot), type, successMsg); }
        catch (e) { toast("Export failed. Please try again."); }
      }, 30);
      return;
    }
    /* Linux desktop shell: real native save dialog (ArjNative.saveFile);
       success is reported only after the file is written. */
    if (window.ArjNative && typeof window.ArjNative.saveFile === "function") {
      window.ArjNative.saveFile(name, new TextEncoder().encode(text)).then(function (r) {
        if (r && r.ok) toast(done);
        else if (r && r.busy) toast("Finish the current save first");
        else if (r && r.canceled) toast("Save canceled. Nothing was written.");
        else toast("Save failed. Please try again.");
      }).catch(function () { toast("Save failed. Please try again."); });
      return;
    }
    /* Android WebView has no blob-download handling: the native shell
       exposes a save bridge (system save dialog). Browsers use a blob. */
    if (window.ArjoNativeSave && window.ArjoNativeSave.saveText) {
      if (Core.utf8ByteLength(text, 40 * 1024 * 1024) > 40 * 1024 * 1024) { toast("Export is too large to save on Android"); return; }
      try { window.ArjoNativeSave.saveText(name, type, text);
        toast("Choose where to save " + name); return; }
      catch (e) { /* fall through to blob */ }
    }
    var url = URL.createObjectURL(new Blob([text], { type: type }));
    var a = document.createElement("a"); a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
    toast(done);
  }
  /* Linux native open dialog -> File objects for the existing importers.
     Returns null when no native bridge exists (Android/browser). */
  var MIME_BY_EXT = Object.assign(Object.create(null), { mp3: "audio/mpeg", m4a: "audio/mp4", aac: "audio/aac",
    ogg: "audio/ogg", opus: "audio/opus", wav: "audio/wav", flac: "audio/flac",
    webm: "audio/webm", json: "application/json", m3u: "audio/x-mpegurl",
    m3u8: "audio/x-mpegurl" });
  function nativeOpen(kind) {
    if (!window.ArjNative || typeof window.ArjNative.openFiles !== "function") return null;
    return window.ArjNative.openFiles(kind).then(function (r) {
      if (!r || !r.ok) {
        if (r && r.canceled) return [];
        toast(r && r.busy ? "Finish the current file dialog first"
                          : "Could not open the file dialog. Please try again.");
        return [];
      }
      var files = [], skipped = [];
      (r.files || []).forEach(function (f) {
        if (!f || f.error || !f.data) {
          skipped.push(((f && f.name) || "file") + (f && f.error ? " (" + f.error + ")" : ""));
          return;
        }
        var ext = String(f.name).split(".").pop().toLowerCase();
        files.push(new File([f.data], f.name, { type: MIME_BY_EXT[ext] || "" }));
        f.data = null; /* B6: release the IPC byte copy once the File owns it */
      });
      if (skipped.length) toast("Skipped: " + skipped.slice(0, 3).join(", "));
      return files;
    }).catch(function () { toast("Could not open files. Please try again."); return []; });
  }
  function guideModal(replaceHistory) {
    openModal("User guide", (window.ArjoMusicGuide || []).map(function (s) {
      return '<div class="guide-sec"><h4>' + esc(s.title) + "</h4>" +
        s.body.map(function (p) { return "<p>" + esc(p) + "</p>"; }).join("") + "</div>";
    }).join(""), null, replaceHistory);
  }
  function aboutModal(replaceHistory) {
    openModal("About & Pro",
      '<div class="about-hero"><img src="icon-192.png" alt="" width="92" height="92">' +
      "<h3>ARJO Music 1.0.4</h3>" +
      '<p class="panel-note">A polished offline player for your own audio files.<br>ARJO brand · by A.R.J · Android & Linux</p></div>' +
      '<div class="guide-sec"><h4>Free, complete core</h4><p>Library, playlists, queue, shuffle and repeat, ' +
      "5-band equalizer with presets, real-time visualizer, waveform seeking, lyrics, sleep timer, stats and backup — all free, all offline.</p></div>" +
      '<div class="guide-sec"><h4>Pro — in preparation</h4><p>Planned Pro: native background playback with ' +
      "lock-screen controls, advanced library tools and priority features. Sponsor and crypto payment options are being prepared by A.R.J.</p>" +
      "<p>Nothing can be bought inside this version and there is no checkout button — by design. " +
      "When an official payment path opens it will be announced at " +
      '<a href="https://github.com/ARJ-CODEX" target="_blank" rel="noopener" class="gold-link">github.com/ARJ-CODEX</a>.</p></div>' +
      '<div class="guide-sec"><h4>License</h4><p>Proprietary A.R.J license. Copyright (c) A.R.J. All rights reserved. ' +
      "Only import audio you have the right to play.</p></div>", null, replaceHistory);
  }
  $("guideBtn").addEventListener("click", function () { guideModal(false); });
  $("aboutBtn").addEventListener("click", function () { aboutModal(false); });
  $("backupExportBtn").addEventListener("click", function () {
    var snap = Core.makeBackup({
      tracks: allMetas(), playlists: state.playlists, settings: state.settings, stats: state.stats
    });
    download("arjo-music-backup.json",
      { snapshot: snap, serialize: function (sn) { return JSON.stringify(sn, null, 2); } },
      "application/json", "Backup exported (metadata only, no audio)");
  });
  $("backupImportBtn").addEventListener("click", function () {
    var p = nativeOpen("backup");
    if (p) { p.then(function (files) { if (files[0]) handleBackupFile(files[0]); }); return; }
    $("backupInput").click();
  });
  $("playlistImportBtn").addEventListener("click", function () {
    var p = nativeOpen("playlist");
    if (p) { p.then(function (files) { if (files[0]) handlePlaylistFile(files[0]); }); return; }
    $("playlistInput").click();
  });
  $("backupInput").addEventListener("change", function () {
    var f = this.files[0]; this.value = ""; if (f) handleBackupFile(f);
  });
  var libraryGeneration = 0;
  function handleBackupFile(f) {
    if (f.size > 32 * 1024 * 1024) { toast("Backup file is too large (32 MB limit)"); return; }
    var generation = libraryGeneration;
    /* Wait for initial load and any running audio import so matching
       never runs against an empty/partial library. */
    Promise.all([libraryReadyPromise || Promise.resolve(), importChain || Promise.resolve()])
      .then(function () { return f.text(); })
      .then(function (text) {
      if (generation !== libraryGeneration) return;
      var backup = Core.sanitizeBackup(JSON.parse(text));
      var locals = allMetas(), usedLocal = Object.create(null), pairs = [];
      backup.tracks.forEach(function (bt) {
        var best = null, bestScore = -1, tied = false;
        locals.forEach(function (t) {
          if (usedLocal[t.id]) return;
          var titleEq = bt.title && bt.title.toLowerCase() === t.title.toLowerCase();
          var artistEq = bt.artist && bt.artist.toLowerCase() === t.artist.toLowerCase();
          var fileEq = bt.fileName && t.fileName && bt.fileName.toLowerCase() === t.fileName.toLowerCase();
          var durEq = bt.duration && t.duration && Math.abs(bt.duration - t.duration) <= 2;
          if (!((titleEq && artistEq) || fileEq || (titleEq && durEq))) return;
          var score = (fileEq ? 5 : 0) + (bt.size && t.size && bt.size === t.size ? 4 : 0) +
            (titleEq ? 3 : 0) + (artistEq ? 2 : 0) +
            (bt.album && t.album && bt.album.toLowerCase() === t.album.toLowerCase() ? 2 : 0) +
            (durEq ? 1 : 0);
          if (score > bestScore) { bestScore = score; best = t; tied = false; }
          else if (score === bestScore) tied = true;
        });
        if (best && !tied) { usedLocal[best.id] = 1; pairs.push({ bt: bt, local: best }); }
      });
      openModal("Restore backup?",
        "<p>" + pairs.length + " of " + backup.tracks.length + " backup tracks match this library. " +
        "Restoring replaces settings and lyrics for matched tracks and adds backup playlists. " +
        "Audio files are not in the backup.</p>" +
        '<div class="modal-actions"><button class="ghost-btn" id="bkCancel" type="button">Cancel</button>' +
        '<button class="primary-btn" id="bkRestore" type="button">Restore</button></div>',
        function () {
          $("bkCancel").addEventListener("click", closeModal);
          $("bkRestore").addEventListener("click", function () {
            if (generation !== libraryGeneration) { closeModal(); return; }
            var idMap = Object.create(null);
            pairs.forEach(function (pair) {
              idMap[pair.bt.id] = pair.local.id;
              var r = state.tracks.get(pair.local.id);
              if (!r) return;
              r.meta.favorite = pair.bt.favorite || r.meta.favorite;
              if (pair.bt.lyrics) r.meta.lyrics = pair.bt.lyrics;
              r.meta.playCount = Math.max(r.meta.playCount, pair.bt.playCount);
              persistTrack(r);
            });
            var addedPl = 0, omittedPl = 0;
            backup.playlists.forEach(function (bp) {
              var seen = Object.create(null);
              var ids = bp.trackIds.map(function (id) { return idMap[id]; })
                .filter(function (id) { if (!id || seen[id]) return false; seen[id] = 1; return true; });
              if (!ids.length) { omittedPl++; return; }
              var exists = state.playlists.some(function (p) {
                return p.name === bp.name && p.trackIds.length === ids.length &&
                  p.trackIds.every(function (id, i) { return id === ids[i]; });
              });
              if (exists) return; /* restoring twice must not duplicate */
              if (state.playlists.length >= Core.MAX_PLAYLISTS) { omittedPl++; return; }
              state.playlists.push({ id: Core.uid("pl"), name: bp.name, trackIds: ids, createdAt: Date.now() });
              addedPl++;
            });
            state.settings = backup.settings;
            setSleep(state.settings.sleepMinutes || 0, true, state.settings.sleepEndsAt || 0);
            state.stats.totalPlaySeconds = Math.max(state.stats.totalPlaySeconds, backup.stats.totalPlaySeconds);
            state.stats.totalPlays = Math.max(state.stats.totalPlays, backup.stats.totalPlays);
            var lt = $("lyricsText");
            var currentRestored = pairs.some(function (pair) {
              return pair.local.id === state.currentId && !!pair.bt.lyrics;
            });
            if (lt && currentRestored) { delete lt.dataset.dirty; lt.value = meta(state.currentId).lyrics; }
            /* Otherwise unsaved lyrics stay dirty and visible: restore
               must not silently discard them. */
            closeModal(); applySettings(); renderAll();
            saveAndToast("Backup restored: " + pairs.length + " tracks matched, " + addedPl + " playlists added" +
              (pairs.length < backup.tracks.length ? " (" + (backup.tracks.length - pairs.length) + " tracks not in library yet)" : "") +
              (omittedPl ? " (" + omittedPl + " playlist(s) omitted: empty or limit reached)" : ""));
          });
        });
    }).catch(function (e) { toast("Import failed: " + e.message); });
  }
  $("playlistInput").addEventListener("change", function () {
    var f = this.files[0]; this.value = ""; if (f) handlePlaylistFile(f);
  });
  function handlePlaylistFile(f) {
    if (f.size > 5 * 1024 * 1024) { toast("Playlist file is too large (5 MB limit)"); return; }
    var generation = libraryGeneration;
    Promise.all([libraryReadyPromise || Promise.resolve(), importChain || Promise.resolve()])
      .then(function () { return f.text(); })
      .then(function (text) {
      if (generation !== libraryGeneration) return;
      var name, entries;
      if (/\.m3u8?$/i.test(f.name) || text.trim().indexOf("#EXTM3U") === 0) {
        entries = Core.parseM3u(text); name = f.name.replace(/\.m3u8?$/i, "");
      } else {
        var parsed = Core.parsePlaylistJson(JSON.parse(text));
        entries = parsed.entries; name = parsed.name;
      }
      if (state.playlists.length >= Core.MAX_PLAYLISTS) { toast("Playlist limit reached (" + Core.MAX_PLAYLISTS + ")"); return; }
      var m = Core.matchEntries(entries, allMetas());
      var plName = Core.str(name, 120) || "Imported playlist";
      if (!m.ids.length) {
        toast("No tracks from that playlist are in this library yet — nothing imported");
        return;
      }
      var dupe = state.playlists.find(function (x) {
        return x.name === plName && x.trackIds.length === m.ids.length &&
          x.trackIds.every(function (id, i) { return id === m.ids[i]; });
      });
      if (dupe) {
        state.openPlaylistId = dupe.id; renderPlaylists(); showView("playlists");
        toast("That playlist is already imported");
        return;
      }
      var p = { id: Core.uid("pl"), name: plName, trackIds: m.ids, createdAt: Date.now() };
      state.playlists.push(p); state.openPlaylistId = p.id;
      renderPlaylists(); showView("playlists");
      saveAndToast("Playlist imported: " + m.ids.length + " tracks matched" +
        (m.missing ? ", " + m.missing + " missing from library" : ""));
    }).catch(function (e) { toast("Playlist import failed: " + e.message); });
  }
  $("clearLibraryBtn").addEventListener("click", function () {
    openModal("Clear library?", "<p>Remove <strong>all</strong> imported tracks, playlists and stats from ARJO Music on this device? " +
      "Original files outside the app are not touched. This cannot be undone.</p>" +
      '<div class="modal-actions"><button class="ghost-btn" id="clNo" type="button">Keep everything</button>' +
      '<button class="primary-btn" id="clYes" type="button">Clear library</button></div>', function () {
        $("clNo").addEventListener("click", closeModal);
        $("clYes").addEventListener("click", function () {
          if (!libraryReady) { toast("Library is still loading; try again in a moment"); closeModal(); return; }
          libraryGeneration++;
          stopPlayback(); setSleep(0, true);
          audio.removeAttribute("src"); audio.load();
          state.tracks.forEach(function (r) { if (r.url) URL.revokeObjectURL(r.url); });
          state.tracks.clear(); state.playlists = []; state.queue = []; state.baseQueue = [];
          state.pos = -1; state.currentId = null; state.openPlaylistId = null;
          state.stats = { totalPlaySeconds: 0, totalPlays: 0 };
          clearMediaSession(); saveKv(); closeModal(); renderAll();
          /* Wait for in-flight import persists, else they can commit
             after the clear and resurrect cleared tracks on restart. */
          (importChain || Promise.resolve()).catch(function () {}).then(function () {
            return idb("clear");
          }).then(function (r) {
            toast(r === null ? "Cleared here, but device storage could not be updated" : "Library cleared");
          });
        });
      });
  });

  /* ---------- audio graph (EQ + analyser + limiter) ---------- */
  function ensureGraph() {
    if (graphReady) { if (actx && actx.state === "suspended") actx.resume().catch(function () {}); return; }
    if (graphFailed) return;
    var source = null;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      actx = new AC();
      source = actx.createMediaElementSource(audio);
      var node = source;
      eqNodes = Core.EQ_FREQS.map(function (freq, i) {
        var f = actx.createBiquadFilter();
        f.type = i === 0 ? "lowshelf" : i === Core.EQ_FREQS.length - 1 ? "highshelf" : "peaking";
        f.frequency.value = freq; f.Q.value = 1.1;
        f.gain.value = state.settings.eq[i] || 0;
        node.connect(f); node = f; return f;
      });
      analyser = actx.createAnalyser();
      analyser.fftSize = 2048; analyser.smoothingTimeConstant = 0.82;
      var limiter = actx.createDynamicsCompressor();
      limiter.threshold.value = -8; limiter.knee.value = 18; limiter.ratio.value = 12;
      limiter.attack.value = 0.004; limiter.release.value = 0.18;
      gainNode = actx.createGain(); gainNode.gain.value = state.settings.volume;
      audio.volume = 1; /* gain node owns volume now; element volume would double-attenuate */
      node.connect(analyser); analyser.connect(limiter); limiter.connect(gainNode);
      gainNode.connect(actx.destination);
      graphReady = true;
      if (actx.state === "suspended") actx.resume().catch(function () {});
    } catch (e) {
      graphReady = false;
      if (source && actx) {
        graphFailed = true;
        try { source.connect(actx.destination); } catch (e2) {}
        if (actx.state === "suspended") actx.resume().catch(function () {});
      }
    }
  }
  function applyEq() {
    eqNodes.forEach(function (f, i) {
      if (actx) f.gain.setTargetAtTime(state.settings.eq[i] || 0, actx.currentTime, 0.03);
      else f.gain.value = state.settings.eq[i] || 0;
    });
    document.querySelectorAll("#eqSliders input").forEach(function (input, i) {
      input.value = state.settings.eq[i];
      input.parentElement.querySelector("output").textContent =
        (state.settings.eq[i] > 0 ? "+" : "") + state.settings.eq[i] + " dB";
      setRangeFill(input);
    });
    $("eqPresetName").textContent = state.settings.eqPreset;
    document.querySelectorAll("#eqPresets .chip").forEach(function (c) {
      c.classList.toggle("active", c.dataset.preset === state.settings.eqPreset);
    });
  }
  function buildEq() {
    $("eqPresets").innerHTML = Object.keys(Core.EQ_PRESETS).map(function (name) {
      return '<button class="chip" data-preset="' + esc(name) + '" type="button">' + esc(name) + "</button>";
    }).join("");
    $("eqPresets").addEventListener("click", function (e) {
      var b = e.target.closest("[data-preset]"); if (!b) return;
      state.settings.eqPreset = b.dataset.preset;
      state.settings.eq = Core.EQ_PRESETS[b.dataset.preset].slice();
      if (graphReady) ensureGraph(); applyEq(); saveKv();
      toast("Equalizer: " + b.dataset.preset);
    });
    $("eqSliders").innerHTML = Core.EQ_FREQS.map(function (freq, i) {
      var label = freq >= 1000 ? (freq / 1000) + "k" : freq;
      return '<div class="eq-band"><label for="eq' + i + '">' + label + ' Hz</label>' +
        '<input id="eq' + i + '" type="range" min="-12" max="12" step="1" value="0" aria-label="' + freq + ' hertz band">' +
        "<output>0 dB</output></div>";
    }).join("");
    document.querySelectorAll("#eqSliders input").forEach(function (input, i) {
      input.addEventListener("input", function () {
        state.settings.eq[i] = Number(input.value);
        state.settings.eqPreset = "Custom";
        if (graphReady) ensureGraph(); applyEq(); saveKvSoon();
      });
    });
  }
  function setRangeFill(input) {
    var min = Number(input.min || 0), max = Number(input.max || 100);
    var pct = max > min ? ((Number(input.value) - min) / (max - min)) * 100 : 0;
    input.style.setProperty("--fill", pct + "%");
  }

  /* ---------- playback ---------- */
  function trackUrl(rec) {
    if (!rec.url) rec.url = URL.createObjectURL(rec.blob);
    return rec.url;
  }
  function playFromList(ids, startId) {
    ids = ids.filter(function (id) { return state.tracks.has(id); });
    if (!ids.length) return;
    state.baseQueue = ids.slice();
    if (state.settings.shuffle) {
      var order = Core.shuffledOrder(ids.length, (Date.now() % 2147483647) || 7, ids.indexOf(startId));
      state.queue = order.map(function (i) { return ids[i]; });
      state.pos = 0;
    } else {
      state.queue = ids.slice();
      state.pos = Math.max(0, ids.indexOf(startId));
    }
    loadAndPlay(state.queue[state.pos], true);
    showView("now");
    /* B8: focus must land in the new view, not on the (now hidden)
       row/menu button that started playback. */
    var pb = $("playBtn"); if (pb) pb.focus();
  }
  function baseIndexForQueuePos() {
    /* Nth occurrence in queue maps to nth occurrence in baseQueue. */
    if (state.pos < 0) return state.baseQueue.indexOf(state.currentId);
    var seen = 0, i;
    for (i = 0; i <= state.pos && i < state.queue.length; i++) {
      if (state.queue[i] === state.currentId) seen++;
    }
    var count = 0;
    for (i = 0; i < state.baseQueue.length; i++) {
      if (state.baseQueue[i] === state.currentId && ++count === seen) return i;
    }
    return state.baseQueue.indexOf(state.currentId);
  }
  function enqueue(id, mode) {
    if (state.queue.length >= Core.MAX_TRACKS) { toast("Queue is full"); return; }
    if (!state.queue.length) {
      state.queue = [id]; state.baseQueue = [id]; state.pos = 0;
      loadAndPlay(id, true); /* C4: first auto-play counts */
      toast(mode === "next" ? "Queued and ready" : "Added to queue");
    } else if (state.pos < 0) {
      /* Current track was removed but upcoming queue remains: insert
         into it instead of discarding every upcoming track. */
      if (mode === "next") { state.queue.unshift(id); state.baseQueue.unshift(id); }
      else { state.queue.push(id); state.baseQueue.push(id); }
      toast(mode === "next" ? "Playing next" : "Added to queue");
    } else {
      state.queue = Core.queueInsert(state.queue, state.pos, id, mode);
      state.baseQueue = Core.queueInsert(state.baseQueue, baseIndexForQueuePos(), id, mode);
      toast(mode === "next" ? "Playing next" : "Added to queue");
    }
    renderQueue();
  }
  var pendingCountId = null, errorStreak = 0, skipTimer = 0, pauseIntent = false;
  function loadAndPlay(id, countPlay) {
    var rec = state.tracks.get(id); if (!rec) return;
    cancelSleepFade(); /* starting playback cancels a running sleep fade */
    clearTimeout(skipTimer); skipTimer = 0; /* B4: stale skip must not fire */
    pauseIntent = false;
    state.currentId = id;
    ensureGraph();
    audio.src = trackUrl(rec);
    audio.playbackRate = state.settings.speed;
    lastTimeMark = 0;
    /* Count the play only when audio actually starts (play event), so a
       blocked/corrupt start never inflates stats. */
    pendingCountId = countPlay ? id : null;
    saveKvSoon();
    document.querySelectorAll(".track[data-id]").forEach(function (row) {
      row.classList.toggle("playing", row.dataset.id === id);
    });
    renderNowMeta(); renderQueue(); syncPlayUI();
    audio.play().catch(function () { toast("Tap play to start"); syncPlayUI(); });
    analyzeWaveform(rec);
    updateMediaSession(rec.meta);
  }
  function togglePlay() {
    if (!state.currentId) {
      if (state.queue.length) { state.pos = 0; loadAndPlay(state.queue[0], true); return; }
      var list = visibleMetas();
      if (list.length) playFromList(list.map(function (t) { return t.id; }), list[0].id);
      else toast("Import music first, or play the generated test tone");
      return;
    }
    ensureGraph(); cancelSleepFade();
    if (audio.paused) { pauseIntent = false; audio.play().catch(function () { toast("Playback was blocked; tap play again"); }); }
    else { pauseIntent = true; audio.pause(); }
  }
  function step(dir, manual) {
    if (!state.queue.length) return;
    if (state.pos < 0 && !state.currentId) {
      /* Current track was removed: Next plays the first upcoming track,
         Previous the last — never skip the head of the queue. */
      state.pos = dir > 0 ? 0 : state.queue.length - 1;
      loadAndPlay(state.queue[state.pos], true);
      return;
    }
    /* Trust an in-range pos (duplicate tracks: indexOf finds the wrong
       occurrence); only re-anchor when pos is out of range. */
    if (state.pos < 0 || state.pos >= state.queue.length) {
      var anchored = state.queue.indexOf(state.currentId);
      state.pos = anchored >= 0 ? anchored : 0;
    }
    var n = Core.nextPosition(state.pos, state.queue.length, state.settings.repeat, dir, manual);
    if (n < 0) { stopPlayback(); toast("End of queue"); return; }
    state.pos = n;
    if (state.queue[n] === state.currentId && !manual) { /* repeat one */
      pendingCountId = null; /* auto-repeat is not a new play for stats */
      audio.currentTime = 0;
      audio.play().catch(function () { syncPlayUI(); });
      return;
    }
    if (state.queue[n] === state.currentId && manual) {
      pendingCountId = state.currentId;
      audio.currentTime = 0;
      /* Already playing: no fresh "play" event will fire to count it. */
      if (!audio.paused) countPendingPlay();
      audio.play().catch(function () { syncPlayUI(); });
      return;
    }
    loadAndPlay(state.queue[n], true);
  }
  function stopPlayback() {
    pauseIntent = true;
    audio.pause(); stopViz();
    try { if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused"; } catch (e) {}
    syncPlayUI();
  }
  function countPendingPlay() {
    if (!pendingCountId || pendingCountId !== state.currentId) return;
    var rec = state.tracks.get(state.currentId);
    pendingCountId = null;
    if (rec) {
      rec.meta.playCount++; rec.meta.lastPlayedAt = Date.now();
      state.stats.totalPlays++; persistTrack(rec); saveKvSoon(); renderNowMeta();
    }
  }
  audio.addEventListener("play", function () {
    errorStreak = 0; pauseIntent = false;
    countPendingPlay();
    syncPlayUI(); maybeStartViz(); updateMediaSession(meta(state.currentId));
  });
  audio.addEventListener("pause", function () {
    syncPlayUI(); stopViz(); drawWave();
    try { if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused"; } catch (e) {}
  });
  audio.addEventListener("ended", function () {
    try { if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused"; } catch (e) {}
    step(1, false);
  });
  audio.addEventListener("loadedmetadata", function () {
    var t = meta(state.currentId);
    if (t && isFinite(audio.duration) && Math.abs(t.duration - audio.duration) > 1) {
      t.duration = audio.duration; persistTrack(state.tracks.get(t.id)); renderLibrary();
      analyzeWaveform(state.tracks.get(t.id));
    }
    syncProgress();
  });
  var lastWallMark = 0;
  audio.addEventListener("timeupdate", function () {
    var nowMs = Date.now();
    if (!audio.paused && lastWallMark) {
      state.stats.totalPlaySeconds += Math.min(2, Math.max(0, (nowMs - lastWallMark) / 1000));
    }
    lastWallMark = audio.paused ? 0 : nowMs;
    lastTimeMark = audio.currentTime;
    if (state.sleepDeadline && nowMs >= state.sleepDeadline && !audio.paused) {
      /* B1: route through the same single-fire path as the timeout.
         The old code paused here but left sleepTimer armed, so the
         timeout fired later and paused/toasted a second time. */
      fireSleepTimer(sleepGeneration);
    }
    if (Date.now() - lastStatsSave > 30000) { lastStatsSave = Date.now(); saveKv(); }
    syncProgress();
  });
  audio.addEventListener("error", function () {
    if (!state.currentId || !audio.getAttribute("src")) return;
    pendingCountId = null;
    errorStreak++;
    toast("This file could not be played by this device's audio engine");
    /* Skip a broken track instead of stalling the queue, but never loop
       forever through a queue where every file is broken. */
    if (state.queue.length > 1 && errorStreak < state.queue.length) {
      var failedId = state.currentId;
      clearTimeout(skipTimer);
      skipTimer = setTimeout(function () {
        skipTimer = 0;
        /* B4: only skip if the broken track is still current and the
           user has not paused or moved on in the meantime. */
        /* Respect an explicit user pause during the skip delay. */
        if (state.currentId === failedId && !pauseIntent) step(1, true);
      }, 350);
    }
    syncPlayUI();
  });
  function syncProgress() {
    var dur = isFinite(audio.duration) ? audio.duration : (meta(state.currentId) || {}).duration || 0;
    var now = audio.currentTime || 0;
    $("timeNow").textContent = Core.fmtTime(now);
    $("timeTotal").textContent = Core.fmtTime(dur);
    if (!seeking) {
      var s = $("seekSlider");
      s.value = dur ? Math.round(Math.min(1, Math.max(0, now / dur)) * 1000) : 0;
      setRangeFill(s);
    }
    $("miniProgress").style.width = dur ? (Math.min(1, Math.max(0, now / dur)) * 100) + "%" : "0";
    $("waveCanvas").setAttribute("aria-valuenow", dur ? Math.round(Math.min(1, Math.max(0, now / dur)) * 100) : 0);
    var timeText = Core.fmtTime(now) + " of " + Core.fmtTime(dur);
    $("waveCanvas").setAttribute("aria-valuetext", timeText);
    $("seekSlider").setAttribute("aria-valuetext", timeText);
    if (state.view === "now") drawWave();
  }
  function syncPlayUI() {
    var playing = !audio.paused && !!state.currentId;
    $("playBtn").textContent = playing ? "⏸" : "▶";
    $("playBtn").classList.toggle("playing", playing);
    $("playBtn").setAttribute("aria-label", playing ? "Pause" : "Play");
    $("miniPlay").textContent = playing ? "⏸" : "▶";
    $("miniPlay").setAttribute("aria-label", playing ? "Pause" : "Play");
    $("miniPlayer").classList.toggle("playing", playing);
    var vinyl = $("vinyl");
    /* B9: one continuous spin animation; pause only freezes play-state,
       so the disc never snaps back to 0deg on pause/track change. */
    vinyl.classList.toggle("spinning", !!state.currentId);
    vinyl.classList.toggle("paused-spin", !playing && !!state.currentId);
    document.querySelector(".stage").classList.toggle("playing", playing);
    renderLibraryPlaying();
  }
  function renderLibraryPlaying() {
    document.querySelectorAll(".track").forEach(function (row) {
      row.classList.toggle("playing", row.dataset.id === state.currentId);
    });
  }
  function renderNowMeta() {
    var t = meta(state.currentId);
    $("nowTitle").textContent = t ? t.title : "Nothing playing yet";
    $("nowArtist").textContent = t ? t.artist + (t.album ? " · " + t.album : "")
      : "Import a track or play the generated test tone.";
    $("vinylInitial").textContent = t ? initial(t) : "♪";
    $("nowBadges").innerHTML = t ? [
      t.duration ? Core.fmtTime(t.duration) : null,
      t.genre || null, t.year || null,
      t.loudnessDb != null ? "Loudness " + t.loudnessDb.toFixed(1) + " dBFS" : null,
      t.playCount ? "Played " + Core.fmtNum(t.playCount) + "×" : null
    ].filter(Boolean).map(function (b) { return '<span class="badge">' + esc(b) + "</span>"; }).join("") : "";
    $("favNowBtn").textContent = t && t.favorite ? "♥ Favorited" : "♡ Favorite";
    $("favNowBtn").classList.toggle("on", !!(t && t.favorite));
    var lyricsEl = $("lyricsText");
    if (t && lyricsEl.dataset.trackId === t.id && !lyricsEl.dataset.dirty &&
        lyricsEl.value !== t.lyrics) {
      lyricsEl.value = t.lyrics; /* edited via modal: refresh, never overwrite */
    }
    if (lyricsEl.dataset.trackId !== (t ? t.id : "")) {
      /* B5: unsaved lyrics for the previous track are saved, not lost,
         when playback moves to another track. */
      var prev = state.tracks.get(lyricsEl.dataset.trackId);
      if (prev && lyricsEl.value !== prev.meta.lyrics) {
        prev.meta.lyrics = lyricsEl.value.slice(0, 20000);
        persistTrack(prev);
      }
      lyricsEl.value = t ? t.lyrics : "";
      lyricsEl.dataset.trackId = t ? t.id : "";
      delete lyricsEl.dataset.dirty;
    }
    var mini = $("miniPlayer");
    mini.hidden = !t;
    if (t) { $("miniTitle").textContent = t.title; $("miniArtist").textContent = t.artist; }
    syncProgress();
  }
  function renderQueue() {
    var box = $("queueList");
    if (!state.queue.length) { box.innerHTML = '<p class="panel-note">Queue is empty. Play a track or add songs with Play next.</p>'; return; }
    box.innerHTML = state.queue.map(function (id, i) {
      var t = meta(id); if (!t) return "";
      return '<div class="queue-row' + (i === state.pos ? " current" : "") + '">' +
        '<span class="q-num">' + (i === state.pos ? "▶" : i + 1) + "</span>" +
        '<button class="q-main" data-jump="' + i + '" type="button"><strong>' + esc(t.title) +
        "</strong><small>" + esc(t.artist) + " · " + Core.fmtTime(t.duration) + "</small></button>" +
        '<button class="menu-dot" data-remove="' + i + '" type="button" aria-label="Remove ' + esc(t.title) + ' from queue">✕</button></div>';
    }).join("");
  }
  $("queueList").addEventListener("click", function (e) {
    var jump = e.target.closest("[data-jump]"), rem = e.target.closest("[data-remove]");
    if (jump) {
      var ji = Number(jump.dataset.jump);
      if (!isFinite(ji) || ji < 0 || ji >= state.queue.length) return;
      state.pos = ji; loadAndPlay(state.queue[state.pos], true);
    }
    else if (rem) {
      var i = Number(rem.dataset.remove);
      if (!isFinite(i) || i < 0 || i >= state.queue.length) return;
      if (i === state.pos) { toast("That track is playing now"); return; }
      var removedId = state.queue[i];
      var occ = state.queue.slice(0, i).filter(function (x) { return x === removedId; }).length;
      state.queue.splice(i, 1);
      /* Duplicate tracks: adjust pos arithmetically; indexOf would
         re-anchor to the wrong occurrence. */
      /* Remove the same occurrence from the base queue, not the first. */
      var seenOcc = -1, bi = -1;
      for (var q = 0; q < state.baseQueue.length; q++) {
        if (state.baseQueue[q] === removedId) { seenOcc++; if (seenOcc === occ) { bi = q; break; } }
      }
      if (bi >= 0) state.baseQueue.splice(bi, 1);
      if (i < state.pos) state.pos--;
      renderQueue();
    }
  });
  $("queueClearBtn").addEventListener("click", function () {
    if (state.currentId) { state.queue = [state.currentId]; state.baseQueue = [state.currentId]; state.pos = 0; }
    else { state.queue = []; state.baseQueue = []; state.pos = -1; }
    renderQueue(); toast("Queue cleared");
  });
  function updateMediaSession(t) {
    try {
      if (!("mediaSession" in navigator) || !t) return;
      navigator.mediaSession.metadata = new MediaMetadata({
        title: t.title, artist: t.artist, album: t.album || "ARJO Music",
        artwork: [{ src: "icon-512.png", sizes: "512x512", type: "image/png" }]
      });
      navigator.mediaSession.playbackState = audio.paused ? "paused" : "playing";
      navigator.mediaSession.setActionHandler("play", function () {
        ensureGraph(); if (audio.paused) audio.play().catch(function () {});
      });
      navigator.mediaSession.setActionHandler("pause", function () { pauseIntent = true; audio.pause(); });
      navigator.mediaSession.setActionHandler("nexttrack", function () { step(1, true); });
      navigator.mediaSession.setActionHandler("previoustrack", function () { step(-1, true); });
    } catch (e) { /* WebView may not support MediaSession; stated in guide */ }
  }

  function clearMediaSession() {
    try {
      if ("mediaSession" in navigator) {
        navigator.mediaSession.metadata = null;
        navigator.mediaSession.playbackState = "none";
      }
    } catch (e) {}
  }
  /* controls */
  $("playBtn").addEventListener("click", togglePlay);
  $("miniPlay").addEventListener("click", togglePlay);
  $("nextBtn").addEventListener("click", function () { step(1, true); });
  $("miniNext").addEventListener("click", function () { step(1, true); });
  $("prevBtn").addEventListener("click", function () {
    if (audio.currentTime > 3) { audio.currentTime = 0; return; }
    step(-1, true);
  });
  $("miniPrev").addEventListener("click", function () {
    if (audio.currentTime > 3) { audio.currentTime = 0; return; }
    step(-1, true);
  });
  $("miniOpen").addEventListener("click", function () { showView("now"); });
  function syncToggleButtons() {
    var sh = $("shuffleBtn"), rp = $("repeatBtn");
    sh.classList.toggle("on", state.settings.shuffle);
    sh.setAttribute("aria-pressed", state.settings.shuffle);
    rp.classList.toggle("on", state.settings.repeat !== "off");
    rp.textContent = state.settings.repeat === "one" ? "↻¹" : "↻";
    rp.setAttribute("aria-pressed", state.settings.repeat !== "off");
    rp.title = "Repeat: " + state.settings.repeat;
    $("speedBtn").textContent = state.settings.speed + "× speed";
  }
  $("shuffleBtn").addEventListener("click", function () {
    state.settings.shuffle = !state.settings.shuffle;
    if (state.queue.length > 1) {
      if (state.settings.shuffle) {
        /* B1: snapshot the current (unshuffled) order as the base first,
           so queue edits made while shuffle was off survive unshuffling. */
        state.baseQueue = state.queue.slice();
        var order = Core.shuffledOrder(state.queue.length, (Date.now() % 2147483647) || 7,
          state.pos >= 0 ? state.pos : null);
        state.queue = order.map(function (i) { return state.queue[i]; });
        if (state.pos >= 0) state.pos = 0;
      } else if (state.baseQueue.length) {
        var basePos = baseIndexForQueuePos(); /* C3 duplicate occurrence */
        state.queue = state.baseQueue.filter(function (id) { return state.tracks.has(id); });
        state.pos = state.currentId ? Math.max(0, Math.min(basePos, state.queue.length - 1)) : -1;
      }
      renderQueue();
    }
    syncToggleButtons(); saveKv();
    toast("Shuffle " + (state.settings.shuffle ? "on" : "off"));
  });
  $("repeatBtn").addEventListener("click", function () {
    state.settings.repeat = state.settings.repeat === "off" ? "all" : state.settings.repeat === "all" ? "one" : "off";
    syncToggleButtons(); saveKv();
    toast("Repeat: " + state.settings.repeat);
  });
  $("speedBtn").addEventListener("click", function () {
    var i = Core.SPEEDS.indexOf(state.settings.speed);
    state.settings.speed = Core.SPEEDS[(i + 1) % Core.SPEEDS.length];
    audio.playbackRate = state.settings.speed;
    syncToggleButtons(); saveKv();
  });
  $("favNowBtn").addEventListener("click", function () { if (state.currentId) toggleFav(state.currentId); });
  $("queueBtn").addEventListener("click", function () {
    var p = $("queuePanel"); p.hidden = !p.hidden; renderQueue();
  });
  $("lyricsBtn").addEventListener("click", function () {
    var p = $("lyricsPanel"); p.hidden = !p.hidden;
    if (!p.hidden) $("lyricsText").focus();
  });
  document.querySelectorAll(".panel-close").forEach(function (b) {
    b.addEventListener("click", function () { $(b.dataset.close).hidden = true; });
  });
  $("lyricsText").addEventListener("input", function () { this.dataset.dirty = "1"; });
  $("lyricsSaveBtn").addEventListener("click", function () {
    var r = state.tracks.get(state.currentId);
    if (!r) { toast("Play a track first"); return; }
    r.meta.lyrics = $("lyricsText").value.slice(0, 20000);
    delete $("lyricsText").dataset.dirty;
    persistTrack(r).then(function (ok) { if (ok) toast("Lyrics saved for " + r.meta.title); });
  });
  var seek = $("seekSlider");
  seek.addEventListener("input", function () {
    seeking = true; setRangeFill(seek);
    var dur = isFinite(audio.duration) ? audio.duration : 0;
    if (dur) $("timeNow").textContent = Core.fmtTime(seek.value / 1000 * dur);
  });
  seek.addEventListener("change", function () {
    var dur = isFinite(audio.duration) ? audio.duration : 0;
    if (dur) audio.currentTime = seek.value / 1000 * dur;
    seeking = false; syncProgress();
  });
  $("volumeSlider").addEventListener("input", function () {
    state.settings.volume = Number(this.value) / 100;
    $("volumeVal").textContent = this.value + "%";
    setRangeFill(this);
    if (gainNode && actx) { audio.volume = 1; gainNode.gain.setTargetAtTime(state.settings.volume, actx.currentTime, 0.02); }
    else audio.volume = state.settings.volume;
    saveKvSoon();
  });
  $("volumeSlider").addEventListener("change", saveKv);

  /* sleep timer */
  function sleepModal(replaceHistory) {
    var remain = state.sleepDeadline ? Math.ceil(Core.sleepRemainingMs(state.sleepDeadline) / 60000) : 0;
    openModal("Sleep timer",
      (remain ? '<p class="panel-note">Music will pause in about ' + remain + " minute" + (remain === 1 ? "" : "s") + ".</p>" : "") +
      '<div class="action-list">' +
      [5, 10, 15, 30, 45, 60].map(function (m) {
        return '<button data-sleep="' + m + '" type="button">◐&ensp;Pause in ' + m + " minutes</button>";
      }).join("") +
      '<button data-sleep="0" type="button">✕&ensp;Turn sleep timer off</button></div>',
      function (body) {
        body.addEventListener("click", function (e) {
          var b = e.target.closest("[data-sleep]"); if (!b) return;
          setSleep(Number(b.dataset.sleep)); closeModal();
        });
      }, replaceHistory);
  }
  var sleepFadeTimer = 0;
  function cancelSleepFade() {
    if (!sleepFadeTimer) return;
    sleepGeneration++; clearInterval(sleepFadeTimer); sleepFadeTimer = 0;
    applySettings(); /* restore full volume */
  }
  /* B1: single-fire sleep expiry. Both the setTimeout and the
     timeupdate deadline check (background timers can be throttled)
     call fireSleepTimer with the generation captured by setSleep;
     the first caller wins, the second is a no-op, and a fade left
     over from a superseded timer can never pause new playback. */
  function fireSleepTimer(generation) {
    if (generation !== sleepGeneration) return;
    sleepGeneration++; /* consume: any second caller is now stale */
    clearTimeout(sleepTimer); sleepTimer = 0;
    state.sleepDeadline = 0;
    $("sleepBtn").classList.remove("on");
    state.settings.sleepMinutes = 0; state.settings.sleepEndsAt = 0; saveKvSoon();
    var fadeGeneration = sleepGeneration;
    /* Gentle fade-out over ~2s, then pause and restore volume. */
    var steps = 20, stepN = 0;
    /* Fade scales the CURRENT volume setting, so a volume change
       during the fade is honoured instead of restoring a stale one. */
    var applyFactor = function (f) {
      if (gainNode && actx) gainNode.gain.setTargetAtTime(state.settings.volume * f, actx.currentTime, 0.03);
      else audio.volume = state.settings.volume * f;
    };
    clearInterval(sleepFadeTimer);
    sleepFadeTimer = setInterval(function () {
      if (fadeGeneration !== sleepGeneration) {
        clearInterval(sleepFadeTimer); sleepFadeTimer = 0; return;
      }
      stepN++;
      applyFactor(Math.max(0, 1 - stepN / steps));
      if (stepN >= steps) {
        clearInterval(sleepFadeTimer); sleepFadeTimer = 0;
        pauseIntent = true; audio.pause(); applySettings();
        toast("Sleep timer: music paused. Good night 🌙");
      }
    }, 100);
  }
  function setSleep(minutes, silent, endsAt) {
    if (endsAt > 0 && endsAt <= Date.now()) minutes = 0; /* expired while closed */
    sleepGeneration++; /* invalidate any armed timeout / running fade */
    clearTimeout(sleepTimer); sleepTimer = 0; state.sleepDeadline = 0;
    var wasFading = !!sleepFadeTimer;
    clearInterval(sleepFadeTimer); sleepFadeTimer = 0;
    if (wasFading) applySettings();
    state.settings.sleepMinutes = minutes > 0 ? minutes : 0;
    state.settings.sleepEndsAt = minutes > 0 ? (endsAt > Date.now() ? endsAt : Date.now() + minutes * 60000) : 0;
    saveKvSoon();
    $("sleepBtn").classList.toggle("on", minutes > 0);
    $("sleepBtn").title = minutes > 0 ? "Sleep timer: pause in " + minutes + " minutes" : "Sleep timer";
    if (minutes > 0) {
      state.sleepDeadline = state.settings.sleepEndsAt;
      var generation = sleepGeneration;
      sleepTimer = setTimeout(function () { fireSleepTimer(generation); },
        Math.max(0, state.sleepDeadline - Date.now()));
      if (!silent) toast("Sleep timer set: pause in " + minutes + " minutes");
    } else if (!silent) toast("Sleep timer off");
  }
  $("sleepBtn").addEventListener("click", function () { sleepModal(false); });

  /* ---------- visualizer + waveform ---------- */
  var vizData = null, vizPeaks = [];
  function maybeStartViz() {
    if (rafId || audio.paused || state.view !== "now" || !state.settings.visualizer ||
        document.hidden || !analyser) return;
    var canvas = $("vizCanvas"), ctx = canvas.getContext("2d");
    vizData = new Uint8Array(analyser.frequencyBinCount);
    var bars = 48; vizPeaks = new Array(bars).fill(0);
    function frame() {
      rafId = 0;
      if (audio.paused || state.view !== "now" || document.hidden) return;
      analyser.getByteFrequencyData(vizData);
      var W = canvas.width, H = canvas.height;
      ctx.clearRect(0, 0, W, H);
      var grad = ctx.createLinearGradient(0, H, 0, 0);
      grad.addColorStop(0, "rgba(225,6,32,0.95)");
      grad.addColorStop(0.62, "rgba(255,64,84,0.95)");
      grad.addColorStop(1, "rgba(245,183,49,0.98)");
      ctx.fillStyle = grad;
      var bw = W / bars;
      for (var i = 0; i < bars; i++) {
        /* log-spaced bands so bass/mids/treble share the stage */
        var lo = Math.floor(Math.pow(1.16, i)), hi = Math.max(lo + 1, Math.floor(Math.pow(1.16, i + 1)));
        var sum = 0, n = 0;
        for (var j = lo; j < hi && j < vizData.length; j++) { sum += vizData[j]; n++; }
        var v = n ? sum / n / 255 : 0;
        v = Math.pow(v, 0.85);
        var h = Math.max(3, v * (H - 14));
        vizPeaks[i] = Math.max(h, vizPeaks[i] - 1.6);
        var x = i * bw + 2, w = bw - 4;
        ctx.beginPath();
        ctx.roundRect(x, H - h, w, h, Math.min(6, w / 2));
        ctx.fill();
        if (vizPeaks[i] > 14) { ctx.fillStyle = "rgba(255,220,120,0.95)"; ctx.fillRect(x, H - vizPeaks[i] - 4, w, 3); }
        ctx.fillStyle = grad;
      }
      rafId = requestAnimationFrame(frame);
    }
    rafId = requestAnimationFrame(frame);
  }
  function stopViz() { if (rafId) cancelAnimationFrame(rafId); rafId = 0; }
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) stopViz(); else maybeStartViz();
  });

  function drawWave() {
    var canvas = $("waveCanvas"); if (!canvas) return;
    var ctx = canvas.getContext("2d"), W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    var rec = state.tracks.get(state.currentId);
    var peaks = rec && rec.peaks;
    var dur = isFinite(audio.duration) ? audio.duration : (meta(state.currentId) || {}).duration || 0;
    var prog = dur ? Math.min(1, Math.max(0, (audio.currentTime || 0) / dur)) : 0;
    var bars = 120, bw = W / bars;
    for (var i = 0; i < bars; i++) {
      var amp;
      if (peaks && peaks.length) {
        var idx = Math.floor(i / bars * (peaks.length / 2));
        amp = Math.max(Math.abs(peaks[idx * 2] || 0), Math.abs(peaks[idx * 2 + 1] || 0));
      } else {
        amp = 0.06; /* honest flat placeholder until real peaks exist */
      }
      var h = Math.max(4, amp * (H - 14));
      ctx.fillStyle = i / bars <= prog ? "#f5b731" : "rgba(255,64,84,0.72)";
      ctx.beginPath();
      ctx.roundRect(i * bw + 1, (H - h) / 2, Math.max(2, bw - 2), h, 3);
      ctx.fill();
    }
    ctx.fillStyle = "#ffdc78";
    ctx.fillRect(prog * W - 1.5, 4, 3, H - 8);
  }
  function waveSeek(e) {
    var canvas = $("waveCanvas"), rect = canvas.getBoundingClientRect();
    var x = (e.touches ? e.touches[0].clientX : e.clientX) - rect.left;
    var dur = isFinite(audio.duration) ? audio.duration : 0;
    if (dur) { audio.currentTime = Core.clamp(x / rect.width, 0, 1) * dur; syncProgress(); }
  }
  $("waveCanvas").addEventListener("pointerdown", function (e) {
    waveSeek(e);
    var move = function (ev) { waveSeek(ev); };
    var up = function () {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("blur", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    /* B13: a cancelled pointer (scroll takeover, call, gesture) must
       not leave move listeners attached forever. */
    window.addEventListener("pointercancel", up);
    window.addEventListener("blur", up);
  });
  $("waveCanvas").addEventListener("keydown", function (e) {
    var dur = isFinite(audio.duration) ? audio.duration : 0;
    if (e.key === "ArrowRight") { e.preventDefault(); audio.currentTime = Math.min(dur, audio.currentTime + 5); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); audio.currentTime = Math.max(0, audio.currentTime - 5); }
    else if (e.key === "Home") { e.preventDefault(); audio.currentTime = 0; }
    else if (e.key === "End" && dur) { e.preventDefault(); audio.currentTime = Math.max(0, dur - 0.25); }
    syncProgress();
  });

  /* Rust/WASM peaks with JS fallback (identical algorithm). */
  function loadWasm() {
    if (wasmTried) return Promise.resolve(wasm);
    wasmTried = true;
    try {
      var b64 = window.ArjoPeaksWasmBase64;
      if (!b64 || !window.WebAssembly) return Promise.resolve(null);
      var bin = atob(b64), bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      return WebAssembly.instantiate(bytes, {}).then(function (r) {
        wasm = r.instance.exports; return wasm;
      }).catch(function () { return null; });
    } catch (e) { return Promise.resolve(null); }
  }
  function analyzePcm(samples, buckets) {
    return loadWasm().then(function (ex) {
      if (!ex) {
        var loud = Core.loudnessJS(samples);
        return { peaks: Core.peaksJS(samples, buckets), rmsDb: loud.rmsDb, engine: "js" };
      }
      var cap = ex.input_cap(), peaks = new Float32Array(buckets * 2);
      var sumSq = 0, total = 0, peak = 0, doneBuckets = 0, offset = 0;
      /* B14: allocate buckets by cumulative proportion so rounding can
         never exhaust buckets before the tail chunk is analyzed. */
      while (offset < samples.length) {
        var chunkLen = Math.min(cap, samples.length - offset);
        var endBucket = Math.round(buckets * (offset + chunkLen) / samples.length);
        var chunkBuckets = Math.max(0, Math.min(buckets - doneBuckets, endBucket - doneBuckets));
        var analyzeBuckets = Math.max(1, chunkBuckets);
        var mem = new Float32Array(ex.memory.buffer);
        mem.set(samples.subarray(offset, offset + chunkLen), ex.input_ptr() / 4);
        if (ex.analyze(chunkLen, analyzeBuckets) !== 0) throw new Error("wasm analyze failed");
        var out = new Float32Array(ex.memory.buffer, ex.output_ptr(), 8196);
        if (chunkBuckets > 0) peaks.set(out.subarray(0, chunkBuckets * 2), doneBuckets * 2);
        sumSq += Math.pow(out[8192], 2) * chunkLen;
        peak = Math.max(peak, out[8193]);
        total += chunkLen; doneBuckets += chunkBuckets; offset += chunkLen;
      }
      var rms = total ? Math.sqrt(sumSq / total) : 0;
      return { peaks: peaks, rmsDb: rms > 0 ? 20 * Math.log10(rms) : -120, engine: "rust-wasm" };
    }).catch(function () {
      var loud = Core.loudnessJS(samples);
      return { peaks: Core.peaksJS(samples, buckets), rmsDb: loud.rmsDb, engine: "js-fallback" };
    });
  }
  var waveformChain = Promise.resolve();
  function analyzeWaveform(rec) {
    drawWave();
    if (!rec || rec.peaks || rec.analyzing) return;
    rec.analyzing = true;
    waveformChain = waveformChain.then(function () {
      if (state.tracks.get(rec.meta.id) !== rec || rec.peaks) { rec.analyzing = false; return; }
      return analyzeWaveformNow(rec);
    }).catch(function () { rec.analyzing = false; });
  }
  function analyzeWaveformNow(rec) {
    /* Protect memory: a small compressed file can decode to hours of PCM.
       Gate on both file size and known duration; seek still works. */
    if (rec.blob.size > 30 * 1024 * 1024) { rec.analyzing = false; return; }
    if (!rec.meta.duration || rec.meta.duration > 900) { rec.analyzing = false; return; }
    return rec.blob.arrayBuffer().then(function (buf) {
      /* Decode at 8 kHz via OfflineAudioContext: full-rate decode of a
         long track expands to hundreds of MB and can OOM the WebView. */
      var OC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      if (OC) return new OC(1, 1, 8000).decodeAudioData(buf);
      /* No OfflineAudioContext: full-rate decode is only safe for
         short tracks; longer ones keep the decorative waveform. */
      if (rec.meta.duration > 180) throw new Error("waveform skipped without offline decode");
      ensureGraph();
      var ctx = actx || new (window.AudioContext || window.webkitAudioContext)();
      return ctx.decodeAudioData(buf);
    }).then(function (decoded) {
      var len = decoded.length;
      if (len > 96 * 1024 * 1024) throw new Error("decoded audio too large to analyze");
      /* Downsample long tracks to at most ~4M mono samples for peaks. */
      var step = Math.max(1, Math.floor(len / (4 * 1024 * 1024)));
      var monoLen = Math.ceil(len / step), mono = new Float32Array(monoLen);
      for (var ch = 0; ch < decoded.numberOfChannels; ch++) {
        var data = decoded.getChannelData(ch);
        for (var i = 0, j = 0; i < len; i += step, j++) mono[j] += data[i] / decoded.numberOfChannels;
      }
      return analyzePcm(mono, 240);
    }).then(function (result) {
      rec.analyzing = false;
      if (state.tracks.get(rec.meta.id) !== rec) return; /* removed meanwhile */
      rec.peaks = Array.from(result.peaks);
      rec.meta.loudnessDb = Math.round(Core.clamp(result.rmsDb, -120, 6) * 10) / 10;
      persistTrack(rec);
      if (state.currentId === rec.meta.id) { drawWave(); renderNowMeta(); }
    }).catch(function () { rec.analyzing = false; /* flat placeholder remains */ });
  }

  /* ---------- import ---------- */
  function pickAudio() {
    var p = nativeOpen("audio");
    if (p) { p.then(function (files) { if (files.length) importFiles(files); }); return; }
    $("audioInput").click();
  }
  $("importBtn").addEventListener("click", pickAudio);
  $("heroImportBtn").addEventListener("click", pickAudio);
  $("drawerImport").addEventListener("click", function () { setDrawer(false); pickAudio(); });
  $("drawerGuide").addEventListener("click", function () { setDrawer(false, false); guideModal(true); });
  $("drawerAbout").addEventListener("click", function () { setDrawer(false, false); aboutModal(true); });
  $("drawerSleep").addEventListener("click", function () { setDrawer(false, false); sleepModal(true); });
  $("drawerTone").addEventListener("click", function () { setDrawer(false); playTestTone(); });

  function probeDuration(blob) {
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(blob), el = document.createElement("audio"), finished = false;
      var done = function (v) {
        if (finished) return; finished = true;
        clearTimeout(timer);
        el.onloadedmetadata = null; el.onerror = null;
        try { el.pause(); } catch (e) {}
        el.removeAttribute("src"); el.load();
        URL.revokeObjectURL(url);
        resolve(v);
      };
      var timer = setTimeout(function () { done(0); }, 9000);
      el.preload = "metadata";
      el.onloadedmetadata = function () { done(isFinite(el.duration) ? el.duration : 0); };
      el.onerror = function () { done(-1); };
      el.src = url;
    });
  }
  var importChain = Promise.resolve(), importsRunning = 0;
  function importFiles(files) {
    var list = Array.from(files || []);
    if (!list.length) return Promise.resolve();
    importsRunning++;
    /* Serialize imports and wait for the initial library load, so
       concurrent imports / init race cannot insert duplicates. */
    var generation = libraryGeneration;
    var run = importChain.then(function () {
      return libraryReady ? null : libraryReadyPromise;
    }).then(function () {
      if (generation !== libraryGeneration) return; /* cleared meanwhile */
      return importFilesNow(list, generation);
    });
    importChain = run.catch(function () {});
    var settle = function () { importsRunning = Math.max(0, importsRunning - 1); };
    run.then(settle, settle);
    return run;
  }
  function importFilesNow(list, generation) {
    toast("Importing " + list.length + " file" + (list.length === 1 ? "" : "s") + "\u2026");
    var added = 0, dupes = 0, failed = [], unsaved = 0, pendingPersists = [];
    /* Renderer-side budget (Android chooser has no native cap): one
       batch may not probe/copy unbounded gigabytes into storage. */
    var budgetBytes = 0, budgeted = [];
    list.forEach(function (file, i) {
      if (i >= 2000) { failed.push(file.name + " (file limit reached; import the rest in a second batch)"); return; }
      if (file.size > 1024 * 1024 * 1024) { failed.push(file.name + " (file too large)"); return; }
      if (budgetBytes + file.size > 512 * 1024 * 1024) {
        failed.push(file.name + " (import size limit reached; import the rest in a second batch)"); return;
      }
      budgetBytes += file.size; budgeted.push(file);
    });
    list = budgeted;
    var existing = Object.create(null);
    allMetas().forEach(function (t) { existing[Core.dedupeKey(t)] = 1; });
    var index = 0;
    function worker() {
      if (index >= list.length) return Promise.resolve();
      var file = list[index++];
      if (generation !== undefined && generation !== libraryGeneration) return worker();
      var step;
      if (state.tracks.size >= Core.MAX_TRACKS) {
        failed.push(file.name + " (library full)");
        step = Promise.resolve();
      } else {
        step = file.slice(0, 512 * 1024).arrayBuffer().then(function (head) {
          var headBytes = new Uint8Array(head);
          /* ID3 tags with embedded covers can exceed the first slice;
             re-read up to the declared tag size (capped) so title and
             artist after a large cover are not lost. */
          if (headBytes.length >= 10 && headBytes[0] === 0x49 &&
              headBytes[1] === 0x44 && headBytes[2] === 0x33) {
            var tagSize = 10 + (((headBytes[6] & 0x7f) << 21) |
              ((headBytes[7] & 0x7f) << 14) | ((headBytes[8] & 0x7f) << 7) |
              (headBytes[9] & 0x7f));
            if (tagSize > headBytes.length && tagSize <= 4 * 1024 * 1024) {
              return file.slice(0, tagSize).arrayBuffer();
            }
          }
          return head;
        }).then(function (head) {
          var headBytes2 = new Uint8Array(head);
          var tag = Core.parseId3(headBytes2);
          var fromName = Core.parseFilename(file.name);
          var fastDur = Core.wavDuration(new Uint8Array(head), file.size);
          /* Sample head + middle + tail so distinct recordings that
             share a 64 KB head and size are not false duplicates. */
          var sampleAt = function (off) {
            return file.slice(off, Math.min(file.size, off + 65536)).arrayBuffer()
              .then(function (b) { return { offset: off, bytes: new Uint8Array(b) }; });
          };
          var midOff = Math.max(0, Math.floor(file.size / 2) - 32768);
          var tailOff = Math.max(0, file.size - 65536);
          return Promise.all([sampleAt(midOff), sampleAt(tailOff)]).then(function (samples) {
            var nameHash = Core.fingerprintBytes(new TextEncoder().encode(file.name.toLowerCase()), file.name.length);
            var fingerprint = nameHash + "|" + Core.fingerprintSamples(
              [{ offset: 0, bytes: headBytes2.subarray(0, 65536) }].concat(samples), file.size);
            var legacyFingerprint = file.name.toLowerCase() + "|" +
              Core.fingerprintBytes(headBytes2.subarray(0, 65536), file.size);
            return (fastDur > 0 ? Promise.resolve(fastDur) : probeDuration(file)).then(function (duration) {
            if (duration < 0) { failed.push(file.name); return; }
            if (generation !== undefined && generation !== libraryGeneration) return;
            var metaObj = Core.sanitizeTrack({
              id: Core.uid("trk"),
              title: tag.title || fromName.title,
              artist: tag.artist || fromName.artist,
              album: tag.album || "", genre: tag.genre || "", year: tag.year || "",
              fileName: file.name, mime: file.type || "", size: file.size,
              duration: duration, addedAt: Date.now(), fingerprint: fingerprint
            });
            var key = Core.dedupeKey(metaObj);
            var legacyKey = "fp|" + legacyFingerprint;
            var legacyStoredKey = "fp|" + legacyFingerprint.slice(0, 512);
            if (existing[key] || existing[legacyKey] || existing[legacyStoredKey]) { dupes++; return; }
            if (state.tracks.size >= Core.MAX_TRACKS) { failed.push(file.name + " (library full)"); return; }
            existing[key] = 1; existing[legacyKey] = 1;
            var rec = { meta: metaObj, blob: file, url: null, peaks: null };
            state.tracks.set(metaObj.id, rec);
            added++;
            /* Do not block probing on IndexedDB; collect and await at end. */
            pendingPersists.push(persistTrack(rec, true, true).then(function (ok) { if (!ok) unsaved++; }));
            });
          });
        }).catch(function () { failed.push(file.name); });
      }
      return step.then(worker);
    }
    /* Four probes in parallel: sequential probing made a 60-file import
       take ~6 s and a full library minutes. */
    var workers = [];
    for (var w = 0; w < Math.min(4, list.length); w++) workers.push(worker());
    return Promise.all(workers).then(function () { return Promise.all(pendingPersists); }).then(function () {
      renderAll();
      var msg = added + " track" + (added === 1 ? "" : "s") + " imported";
      if (dupes) msg += " \u00b7 " + dupes + " duplicate" + (dupes === 1 ? "" : "s") + " skipped";
      if (failed.length) msg += " \u00b7 could not read: " + failed.slice(0, 3).join(", ") +
        (failed.length > 3 ? " +" + (failed.length - 3) + " more" : "");
      if (unsaved) msg += " \u00b7 warning: " + unsaved + " could not be saved (storage full?) and will not survive a restart";
      toast(msg);
      if (added && state.view !== "library") showView("library");
    });
  }
  $("audioInput").addEventListener("change", function () {
    importFiles(this.files); this.value = "";
  });
  function playTestTone() {
    if (!libraryReady) {
      (libraryReadyPromise || Promise.resolve()).then(function () { playTestTone(); });
      return;
    }
    var existing = allMetas().find(function (t) { return t.fileName === "arjo-test-tone.wav"; });
    if (!existing && state.tracks.size >= Core.MAX_TRACKS) { toast("Library is full"); return; }
    if (existing) { playFromList([existing.id], existing.id); return; }
    var samples = Core.testToneSamples(12, 44100);
    var wav = Core.encodeWav(samples, 44100);
    var blob = new Blob([wav], { type: "audio/wav" });
    var metaObj = Core.sanitizeTrack({
      id: Core.uid("trk"), title: "ARJO Test Tone", artist: "A.R.J (generated)",
      album: "Generated on this device", genre: "Test", fileName: "arjo-test-tone.wav",
      mime: "audio/wav", size: blob.size, duration: 12, addedAt: Date.now()
    });
    var rec = { meta: metaObj, blob: blob, url: null, peaks: null };
    state.tracks.set(metaObj.id, rec); persistTrack(rec, false, true);
    renderAll();
    playFromList([metaObj.id], metaObj.id);
    toast("Generated test tone — an original melody synthesized on this device");
  }
  $("testToneBtn").addEventListener("click", playTestTone);
  $("shuffleAllBtn").addEventListener("click", function () {
    var ids = allMetas().map(function (t) { return t.id; });
    if (!ids.length) { toast("Import music first"); return; }
    state.settings.shuffle = true; syncToggleButtons(); saveKv();
    playFromList(ids, ids[Math.floor(Math.random() * ids.length)]);
  });

  /* ---------- library controls ---------- */
  var searchTimer = 0;
  $("searchInput").addEventListener("input", function () {
    state.search = this.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(renderLibrary, 110);
  });
  $("sortSelect").addEventListener("change", function () {
    state.settings.sort = this.value; saveKv(); renderLibrary();
  });
  document.querySelectorAll("[data-filter]").forEach(function (chip) {
    chip.addEventListener("click", function () {
      state.filter = chip.dataset.filter;
      document.querySelectorAll("[data-filter]").forEach(function (c) {
        c.classList.toggle("active", c === chip);
        c.setAttribute("aria-pressed", c === chip ? "true" : "false");
      });
      renderLibrary();
    });
  });

  /* ---------- settings ---------- */
  function applySettings() {
    var s = state.settings;
    document.body.classList.toggle("reduced-motion",
      s.reducedMotion || window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    $("vizToggle").checked = s.visualizer;
    $("motionToggle").checked = s.reducedMotion;
    $("sortSelect").value = s.sort;
    $("volumeSlider").value = Math.round(s.volume * 100);
    $("volumeVal").textContent = Math.round(s.volume * 100) + "%";
    setRangeFill($("volumeSlider"));
    if (gainNode && actx) { audio.volume = 1; gainNode.gain.setTargetAtTime(s.volume, actx.currentTime, 0.02); }
    else audio.volume = s.volume;
    audio.playbackRate = s.speed;
    syncToggleButtons();
    applyEq();
    if (!s.visualizer) { stopViz(); var c = $("vizCanvas"); c.getContext("2d").clearRect(0, 0, c.width, c.height); }
    else maybeStartViz();
  }
  $("vizToggle").addEventListener("change", function () {
    state.settings.visualizer = this.checked; saveKv(); applySettings();
  });
  $("motionToggle").addEventListener("change", function () {
    state.settings.reducedMotion = this.checked; saveKv(); applySettings();
    toast(this.checked ? "Reduced motion on"
      : (window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "Reduced motion still on (system setting)" : "Reduced motion off"));
  });

  function renderAll() {
    renderLibrary(); renderPlaylists(); renderNowMeta(); renderQueue(); syncPlayUI();
    if (state.view === "more") renderStats();
  }

  /* ---------- cleanup: no zombie timers / RAF / audio nodes ---------- */
  function cleanup() {
    stopViz();
    clearTimeout(skipTimer); skipTimer = 0;
    sleepGeneration++;
    clearTimeout(sleepTimer); sleepTimer = 0;
    clearInterval(sleepFadeTimer); sleepFadeTimer = 0;
    clearTimeout(toastTimer); clearTimeout(searchTimer);
    saveKv();
    state.tracks.forEach(function (r) { if (r.url) { URL.revokeObjectURL(r.url); r.url = null; } });
    if (actx) {
      eqNodes.forEach(function (n) { try { n.disconnect(); } catch (e) {} });
      [analyser, gainNode].forEach(function (n) { if (n) try { n.disconnect(); } catch (e) {} });
      actx.close().catch(function () {});
      actx = null; analyser = null; gainNode = null; eqNodes = []; graphReady = false;
    }
  }
  window.addEventListener("pagehide", function (e) {
    if (e.persisted) { saveKv(); return; } /* bfcache restore must keep graph/urls */
    cleanup();
  });
  window.addEventListener("beforeunload", function () { saveKv(); });

  /* ---------- init ---------- */
  loadKv();
  buildEq();
  applySettings();
  if (state.settings.sleepMinutes > 0) setSleep(state.settings.sleepMinutes, true, state.settings.sleepEndsAt || 0);
  history.replaceState({ view: "library" }, "");
  libraryReadyPromise = Promise.all([idb("getAll", null, "tracks"), idb("getAll", null, "meta")])
    .then(function (pair) {
    var rows = pair[0], metaRows = pair[1];
    if (!Array.isArray(rows)) {
      /* Load failed (not an empty library): keep playlist memberships
         intact instead of filtering them to [] and persisting the loss. */
      libraryReady = true;
      toast("Library could not be loaded from device storage; playlists kept as-is");
      renderAll(); return;
    }
    var metaById = Object.create(null);
    if (Array.isArray(metaRows)) metaRows.forEach(function (mr) {
      if (mr && typeof mr.id === "string") metaById[mr.id] = mr;
    });
    var skipped = 0;
    if (rows.length > Core.MAX_TRACKS) skipped += rows.length - Core.MAX_TRACKS;
    rows.slice(0, Core.MAX_TRACKS).forEach(function (row) {
      if (!row || !(row.blob instanceof Blob)) { skipped++; return; }
      /* Meta store wins over the legacy blob-row copy. */
      var merged = Object.assign({}, row, metaById[row.id] || {});
      var m = Core.sanitizeTrack(merged);
      if (!m || state.tracks.has(m.id)) { skipped++; return; }
      var peaks = null;
      if (Array.isArray(merged.peaks) && merged.peaks.length <= 4096 &&
          merged.peaks.every(function (v) { return typeof v === "number" && isFinite(v); })) {
        peaks = merged.peaks.map(function (v) { return Core.clamp(v, -1, 1); });
      }
      state.tracks.set(m.id, { meta: m, blob: row.blob, url: null, peaks: peaks });
    });
    if (skipped > 0) {
      /* Partial load is not authoritative deletion: keep playlist
         memberships (ghost ids) and say what happened. */
      toast(skipped + " stored track(s) could not be loaded and were skipped; playlists kept as-is");
    } else {
      state.playlists.forEach(function (p) {
        p.trackIds = p.trackIds.filter(function (id) { return state.tracks.has(id); });
      });
    }
    renderAll();
    if (state.lastTrackId && state.tracks.has(state.lastTrackId)) {
      var rec = state.tracks.get(state.lastTrackId);
      state.currentId = state.lastTrackId;
      state.queue = [state.currentId]; state.baseQueue = [state.currentId]; state.pos = 0;
      audio.src = trackUrl(rec);
      audio.playbackRate = state.settings.speed;
      renderAll(); drawWave();
    }
    libraryReady = true;
    loadWasm(); /* warm the Rust core; JS fallback covers any failure */
  }).catch(function () {
    libraryReady = true;
    toast("Library could not be loaded from device storage; playlists kept as-is");
    renderAll();
  });
  renderAll();

  /* ---- Back law (2026-12-17) ----
     Root Back asks Stay/Exit; internal Back is immediate unless a form
     has unsaved edits or an operation is running, then it asks
     Discard/Keep editing. The Android shell calls window.__arjBack()
     before any WebView history step and only falls back to history when
     this returns "back". Exit goes through the native bridge so the
     activity finishes cleanly (no orphaned workers). */
  (function () {
    var CFG = { app: "ARJO Music",
      layerSel: "#modal",
      layerOpen: function () { return modalOpen || drawerOpen; },
      closeLayer: function () { if (modalOpen) closeModal(); else setDrawer(false); },
      nonRoot: function () { return state.view !== "library"; },
      nonRootViaHistory: true,
      viaHistory: function () { return modalPushed || drawerPushed; },
      exclude: "#searchInput",
      goRoot: function () { showView("library", "replace"); }, /* C5 */
      rootWarn: function () {
        var lt = document.getElementById("lyricsText");
        if (lt && lt.dataset.dirty) return "You have unsaved lyrics. Exit and lose them, or stay?";
        if (typeof importsRunning !== "undefined" && importsRunning > 0)
          return "An import is still running. Exit ARJO Music and interrupt it, or stay?";
        return (typeof audio !== "undefined" && audio && !audio.paused)
          ? "Music is playing. Exit ARJO Music and stop playback, or stay?" : null;
      } };
    var initial = new WeakMap(), dirty = new Set(), dialog = null, dialogOnStay = null, dialogKind = null, dialogReturnFocus = null;
    function excluded(el) {
      if (!el || !el.matches || !el.matches("input,textarea,select")) return true;
      var t = (el.type || "").toLowerCase();
      if (["search","file","hidden","range","color","button","submit","reset"].indexOf(t) >= 0) return true;
      if (/search/i.test(el.id || "") || /search/i.test(el.className || "")) return true;
      /* B3: settings controls save immediately; they are never unsaved. */
      if (["sortSelect", "vizToggle", "motionToggle", "volumeSlider", "seekSlider", "lyricsText"].indexOf(el.id) >= 0) return true;
      if (CFG.exclude && el.closest(CFG.exclude)) return true;
      return false;
    }
    function val(el) {
      return (el.type === "checkbox" || el.type === "radio") ? String(el.checked) : String(el.value);
    }
    document.addEventListener("focusin", function (e) {
      if (!excluded(e.target) && !initial.has(e.target)) initial.set(e.target, val(e.target));
    }, true);
    function track(e) {
      var el = e.target;
      if (excluded(el)) return;
      if (!initial.has(el)) initial.set(el, el.defaultValue !== undefined && el.type !== "checkbox" && el.type !== "radio" && el.tagName !== "SELECT" ? String(el.defaultValue) : val(el));
      if (val(el) !== initial.get(el)) dirty.add(el); else dirty.delete(el);
    }
    document.addEventListener("input", track, true);
    document.addEventListener("change", track, true);
    function dirtyEls() {
      var out = [];
      dirty.forEach(function (el) {
        if (!el.isConnected) { dirty.delete(el); return; } /* prune closed forms */
        if (val(el) !== initial.get(el) && el.getClientRects().length) out.push(el);
      });
      return out;
    }
    function inLayer(el) { return !!(CFG.layerSel && el.closest(CFG.layerSel)); }
    function closeDialog(runStay) {
      if (!dialog) return;
      dialog.remove(); dialog = null; dialogKind = null;
      var stay = dialogOnStay; dialogOnStay = null;
      if (dialogReturnFocus && document.contains(dialogReturnFocus)) dialogReturnFocus.focus();
      dialogReturnFocus = null;
      if (runStay && stay) stay();
    }
    function showDialog(title, message, stayLabel, actLabel, onAct, onStay, kind) {
      closeDialog();
      dialogKind = kind || "generic";
      dialogReturnFocus = document.activeElement;
      var wrap = document.createElement("div");
      wrap.className = "arj-back-dialog";
      wrap.setAttribute("role", "alertdialog");
      wrap.setAttribute("aria-modal", "true");
      wrap.setAttribute("aria-label", title);
      wrap.style.cssText = "position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(5,5,8,.72);box-sizing:border-box";
      var card = document.createElement("div");
      card.style.cssText = "max-width:420px;width:100%;box-sizing:border-box;background:linear-gradient(160deg,#17171d,#0b0b0f);border:1px solid rgba(212,175,55,.55);border-radius:18px;padding:22px;color:#f5f0e6;box-shadow:0 24px 60px rgba(0,0,0,.6);font:inherit";
      var h = document.createElement("h2");
      h.textContent = title;
      h.style.cssText = "margin:0 0 10px;font-size:1.25rem;color:#e8c766";
      var p = document.createElement("p");
      p.textContent = message;
      p.style.cssText = "margin:0 0 20px;line-height:1.5;color:#e9e4d8";
      var row = document.createElement("div");
      row.style.cssText = "display:flex;gap:12px;flex-wrap:wrap";
      var stay = document.createElement("button");
      stay.type = "button"; stay.textContent = stayLabel;
      stay.style.cssText = "flex:1;min-height:48px;border-radius:12px;border:1px solid rgba(212,175,55,.7);background:#101014;color:#e8c766;font:inherit;font-weight:700;cursor:pointer;padding:10px 14px";
      var act = document.createElement("button");
      act.type = "button"; act.textContent = actLabel;
      act.style.cssText = "flex:1;min-height:48px;border-radius:12px;border:0;background:linear-gradient(145deg,#e0202e,#8f0f1a);color:#fff;font:inherit;font-weight:700;cursor:pointer;padding:10px 14px";
      dialogOnStay = onStay || null;
      stay.addEventListener("click", function () { closeDialog(true); });
      act.addEventListener("click", function () { closeDialog(false); onAct(); });
      wrap.addEventListener("click", function (e) { if (e.target === wrap) closeDialog(true); });
      row.append(stay, act); card.append(h, p, row); wrap.append(card);
      document.body.append(wrap); dialog = wrap;
      stay.focus();
    }
    function exitApp() {
      var names = ["ArjoNativeSave","ArjNative"];
      for (var i = 0; i < names.length; i++) {
        var b = window[names[i]];
        if (b && typeof b.exitApp === "function") { b.exitApp(); return; }
      }
    }
    function exitMessage() {
      /* B4: unsaved edits inside an open modal/drawer count too.
         Filtering them out made the Linux close / root exit prompt
         claim a plain exit while silently losing the form. Combine
         every warning so playback/import never hides unsaved work. */
      var parts = [];
      var warn = CFG.rootWarn ? CFG.rootWarn() : null;
      if (warn) parts.push(warn);
      if (dirtyEls().length)
        parts.push("You have unsaved changes in the open form. Exit " +
          CFG.app + " and lose them, or stay?");
      return parts.length ? parts.join(" ") : "Exit " + CFG.app + ", or stay?";
    }
    function rootExit() {
      var msg = exitMessage();
      showDialog("Exit " + CFG.app + "?", msg, "Stay", "Exit", exitApp, null, "exit");
      return "handled";
    }
    function discardPrompt() {
      showDialog("Discard unsaved changes?",
        "This form has unsaved changes. Discard them and go back, or keep editing?",
        "Keep editing", "Discard", function () {
          dirtyEls().forEach(function (el) { dirty.delete(el); });
          CFG.closeLayer();
        }, null, "discard");
      return "handled";
    }
    window.__arjRootExit = rootExit;
    /* Linux desktop shell: closing the window asks Stay/Exit here.
       Exit goes through ArjNative.exitApp, Stay notifies the shell via
       ArjNative.stayApp so the next close asks again. */
    window.__arjDismissDialog = function () { closeDialog(true); };
    window.__arjRequestExit = function () {
      return new Promise(function (resolve) {
        if (dialog && dialogKind === "exit") { resolve(true); return; }
        /* A Discard/other dialog is not the Stay/Exit prompt: close it
           (running its stay path) and show the real exit prompt, or the
           shell guard sticks and the window becomes unclosable. */
        if (dialog) closeDialog(true);
        var msg = exitMessage();
        showDialog("Exit " + CFG.app + "?", msg, "Stay", "Exit",
          function () { resolve(true); exitApp(); },
          function () {
            if (window.ArjNative && window.ArjNative.stayApp) window.ArjNative.stayApp();
            resolve(false);
          }, "exit");
      });
    };
    window.__arjBack = function () {
      if (dialog) { closeDialog(true); return "handled"; }
      var layerDirty = dirtyEls().filter(inLayer);
      if (CFG.layerOpen() && layerDirty.length) return discardPrompt();
      if (CFG.layerOpen()) {
        if (CFG.viaHistory && CFG.viaHistory()) { consumeLayerBack(); return "back"; }
        CFG.closeLayer(); return "handled";
      }
      /* B4: an open Queue/Lyrics panel closes on Back, in place. */
      if (state.view === "now" && closeOpenPanel()) return "handled";
      if (CFG.nonRoot && CFG.nonRoot()) {
        if (CFG.nonRootViaHistory) return "back";
        CFG.goRoot(); return "handled";
      }
      return rootExit();
    };
    /* Same guard for the sheet/modal close controls and Escape: closing
       a dirty form must not silently discard it either. */
    document.addEventListener("click", function (e) {
      if (dialog || !CFG.layerOpen()) return;
      var t = e.target.closest("[data-close],[data-close-sheet],#sheetClose,#modalClose,#edCancel,#plCancel,.sheet-scrim,#modalScrim,#sheetScrim,[aria-label='Close'],[aria-label='Close dialog']");
      /* The scrim is an ancestor of every modal control; only a click on
         the scrim itself is a close action, not clicks inside the modal. */
      if (t && (t.id === "modalScrim" || t.id === "sheetScrim" ||
                t.classList.contains("sheet-scrim")) && e.target !== t) return;
      if (t && dirtyEls().filter(inLayer).length) {
        e.preventDefault(); e.stopPropagation(); discardPrompt();
      }
    }, true);
    document.addEventListener("keydown", function (e) {
      if (e.key === "Tab" && dialog) {
        var btns = Array.from(dialog.querySelectorAll("button:not([disabled])"));
        if (!btns.length) return;
        var firstB = btns[0], lastB = btns[btns.length - 1];
        e.stopPropagation(); /* C1: main modal trap must not fight this */
        if (e.shiftKey && document.activeElement === firstB) { e.preventDefault(); lastB.focus(); }
        else if (!e.shiftKey && document.activeElement === lastB) { e.preventDefault(); firstB.focus(); }
        else if (!dialog.contains(document.activeElement)) { e.preventDefault(); firstB.focus(); }
        return;
      }
      if (e.key !== "Escape") return;
      if (dialog) { e.preventDefault(); e.stopPropagation(); closeDialog(true); return; }
      if (CFG.layerOpen() && dirtyEls().filter(inLayer).length) {
        e.preventDefault(); e.stopPropagation(); discardPrompt();
      }
    }, true);
  })();
})();
