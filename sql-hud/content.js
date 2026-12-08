// SQL & Schema Quick-Lookup HUD — content script (Zen HUD overlay)
(() => {
  if (window.__sqlHudLoaded) return;
  window.__sqlHudLoaded = true;

  const DEBOUNCE_MS = 350;
  const MIN_LEN = 10;
  const MAX_LEN = 4000;

  let enabled = true;
  let selTimer = null;
  let lastSent = "";
  let requestSeq = 0; // only the latest request may update the HUD

  // ---------- settings ----------

  chrome.storage.local.get("enabled", ({ enabled: v }) => {
    enabled = v !== false;
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.enabled) {
      enabled = changes.enabled.newValue !== false;
      if (!enabled) hide();
    }
  });

  // ---------- HUD (closed Shadow DOM) ----------
  // <html> itself cannot host a shadow root, so a dedicated custom element
  // is appended to document.documentElement and hosts the closed shadow tree.

  let host = null;
  let hud = null;

  function ensureHud() {
    if (host && host.isConnected) return;
    host = document.createElement("sql-hud-root");
    host.setAttribute(
      "style",
      "all: initial !important; position: fixed !important; width: 0 !important; height: 0 !important; " +
        "inset: auto !important; z-index: 2147483647 !important; pointer-events: none !important;"
    );
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `
      <style>
        :host { all: initial; }
        .hud {
          position: fixed;
          right: 16px;
          bottom: 16px;
          z-index: 2147483647;
          pointer-events: none;
          box-sizing: border-box;
          max-width: 340px;
          max-height: 50vh;
          overflow: hidden;
          padding: 4px 6px;
          border-radius: 4px;
          font: 13px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
          color: rgba(110, 110, 110, 0.55);
          background: transparent;
          backdrop-filter: blur(2px);
          -webkit-backdrop-filter: blur(2px);
          white-space: pre-wrap;
          word-break: break-word;
          text-align: left;
          display: none;
          user-select: none;
        }
        .hud.show { display: block; }
        .hud.loading { padding: 0; backdrop-filter: none; -webkit-backdrop-filter: none; }
        .dot {
          width: 6px;
          height: 6px;
          border-radius: 50%;
          background: rgba(110, 110, 110, 0.55);
          animation: pulse 1.1s ease-in-out infinite;
        }
        @keyframes pulse {
          0%, 100% { opacity: 0.15; }
          50% { opacity: 0.9; }
        }
      </style>
      <div class="hud" part="hud"></div>
    `;
    hud = root.querySelector(".hud");
    (document.documentElement || document).appendChild(host);
  }

  function showLoading() {
    ensureHud();
    hud.className = "hud show loading";
    hud.textContent = "";
    const dot = document.createElement("div");
    dot.className = "dot";
    hud.appendChild(dot);
  }

  function showText(text) {
    ensureHud();
    hud.className = "hud show";
    hud.textContent = text;
  }

  function hide() {
    requestSeq++; // drop any pending response
    lastSent = ""; // allow re-querying the same selection after dismiss
    if (hud) {
      hud.className = "hud";
      hud.textContent = "";
    }
  }

  // ---------- requests ----------

  function query(message) {
    const id = ++requestSeq;
    showLoading();
    try {
      chrome.runtime.sendMessage(message, (res) => {
        if (id !== requestSeq) return; // stale or dismissed
        if (chrome.runtime.lastError) {
          showText(`err: ${chrome.runtime.lastError.message}`);
          return;
        }
        if (!res) return showText("err: no response");
        showText(res.ok ? res.result : `err: ${res.error}`);
      });
    } catch (e) {
      // Extension was reloaded — this content script is orphaned.
      showText("err: extension reloaded, refresh the page");
    }
  }

  function captureViewport() {
    if (!enabled) return;
    lastSent = "";
    query({ type: "QUERY_SCREENSHOT" });
  }

  // ---------- triggers ----------
  // Listeners sit on `window` in the capture phase so they run before page
  // handlers registered on document/body.

  // Text selection -> debounce -> query. (Ctrl+click is a capture trigger, skip it.)
  window.addEventListener(
    "mouseup",
    (e) => {
      if (!enabled || e.button !== 0 || e.ctrlKey) return;
      clearTimeout(selTimer);
      selTimer = setTimeout(() => {
        const sel = window.getSelection();
        const text = sel ? sel.toString().trim() : "";
        if (text.length < MIN_LEN || text.length > MAX_LEN) return;
        if (text === lastSent) return;
        lastSent = text;
        query({ type: "QUERY_TEXT", text });
      }, DEBOUNCE_MS);
    },
    true
  );

  // Ctrl (or Escape) dismisses the HUD. Mouse clicks no longer do.
  // Auto-repeat is ignored, so holding Ctrl for Ctrl+click does not
  // cancel the capture that click just started.
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.repeat) return;
      if (e.key === "Control" || e.key === "Escape") {
        clearTimeout(selTimer);
        hide();
      }
    },
    true
  );

  // Screenshot triggers: middle mouse button, or Ctrl + left click.
  // The default action of that click (autoscroll, opening a link in a new tab)
  // is suppressed through mousedown -> click/auxclick.
  let swallowClickUntil = -Infinity;

  function isCaptureClick(e) {
    if (e.button === 1) return true;
    return e.button === 0 && e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey;
  }

  window.addEventListener(
    "mousedown",
    (e) => {
      if (!enabled || !isCaptureClick(e)) return;
      e.preventDefault();
      e.stopPropagation();
      swallowClickUntil = e.timeStamp + 1000;
      clearTimeout(selTimer);
      captureViewport();
    },
    true
  );

  for (const type of ["mouseup", "click", "auxclick"]) {
    window.addEventListener(
      type,
      (e) => {
        if (e.timeStamp > swallowClickUntil || !isCaptureClick(e)) return;
        e.preventDefault();
        e.stopPropagation();
        if (type !== "mouseup") swallowClickUntil = -Infinity;
      },
      true
    );
  }

  // Hotkey (Ctrl/Cmd+Shift+E) arrives from the background worker.
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === "TRIGGER_CAPTURE") captureViewport();
  });
})();
