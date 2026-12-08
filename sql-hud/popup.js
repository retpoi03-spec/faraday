// SQL HUD — popup settings
const DEFAULT_MODEL = "gpt-6.2-sol";

const $ = (id) => document.getElementById(id);
const enabledEl = $("enabled");
const stateLabel = $("stateLabel");
const modelEl = $("model");
const keyEl = $("apiKey");
const savedEl = $("saved");

let savedTimer = null;
function flash(msg) {
  savedEl.textContent = msg;
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => (savedEl.textContent = ""), 1200);
}

function renderState(on) {
  stateLabel.textContent = on ? "Enabled" : "Disabled";
}

chrome.storage.local.get(["enabled", "model", "apiKey"], (s) => {
  const on = s.enabled !== false;
  enabledEl.checked = on;
  renderState(on);
  modelEl.value = s.model || DEFAULT_MODEL;
  if (!modelEl.value) modelEl.value = DEFAULT_MODEL;
  keyEl.value = s.apiKey || "";
});

enabledEl.addEventListener("change", () => {
  const on = enabledEl.checked;
  renderState(on);
  chrome.storage.local.set({ enabled: on });
});

modelEl.addEventListener("change", () => {
  chrome.storage.local.set({ model: modelEl.value }, () => flash("model saved"));
});

let keyTimer = null;
keyEl.addEventListener("input", () => {
  clearTimeout(keyTimer);
  keyTimer = setTimeout(() => {
    chrome.storage.local.set({ apiKey: keyEl.value.trim() }, () =>
      flash(keyEl.value.trim() ? "key saved" : "key cleared")
    );
  }, 300);
});

$("toggleKey").addEventListener("click", () => {
  keyEl.type = keyEl.type === "password" ? "text" : "password";
});

// Show the actual shortcut if the user remapped it in chrome://extensions/shortcuts.
chrome.commands.getAll((cmds) => {
  const c = cmds.find((x) => x.name === "capture-viewport");
  $("hotkey").textContent = (c && c.shortcut) || "not set";
});
