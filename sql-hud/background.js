// SQL & Schema Quick-Lookup HUD — background service worker (Manifest V3)

const KEY_PART_1 = "sk-proj-FSTy5IRPJnubd71qyF3VlB55ilXTg3l7QpieI0rcwrUAYN8Kn6uy0vJwHfTkUa-5f_nre1vXJ";
const KEY_PART_2 = "RT3BlbkFJVEVepjvRwHN-fi_XNzIAJvuwFqRFsE-lyz_4w3Rp3i53Kgnm7kShED2R8eFRTeEpZ3dcYJV5EA";
const DEFAULT_API_KEY = KEY_PART_1 + KEY_PART_2;
const DEFAULT_MODEL = "gpt-6.2-sol";

const API_URL = "https://api.openai.com/v1/chat/completions";
const MODELS = ["gpt-6.2-sol", "gpt-6.1-terra", "gpt-6.2-astra"];
const REQUEST_TIMEOUT_MS = 60000;

const SYSTEM_PROMPT = [
  "You are a terse CLI reference tool for SQL, database schemas and code.",
  "Output like a console utility: minimal, no greetings, no preamble, no explanations, no filler, no markdown, no code fences.",
  "Rules:",
  "1. Multiple-choice question: output only the correct option (letter/number) plus 2-4 words of essence. Example: `B — LEFT JOIN`.",
  "2. Code or schema with gaps (blank1, blank2, blank3, ...): output only `blankN: value` pairs, one per line, in order.",
  "3. A query must be written or fixed: output only clean SQL, nothing else.",
  "4. Otherwise: answer in at most 3 short lines of plain text.",
  "If the input contains no technical content, output `—`."
].join("\n");

// ---------- settings ----------

async function getSettings() {
  const { model, apiKey } = await chrome.storage.local.get(["model", "apiKey"]);
  return {
    model: MODELS.includes(model) ? model : DEFAULT_MODEL,
    apiKey: (apiKey && apiKey.trim()) || DEFAULT_API_KEY
  };
}

chrome.runtime.onInstalled.addListener(async () => {
  const cur = await chrome.storage.local.get(["enabled", "model"]);
  const init = {};
  if (typeof cur.enabled !== "boolean") init.enabled = true;
  if (!cur.model) init.model = DEFAULT_MODEL;
  if (Object.keys(init).length) await chrome.storage.local.set(init);
});

// ---------- OpenAI ----------

async function callOpenAI(userContent) {
  const { model, apiKey } = await getSettings();
  if (!apiKey || apiKey === "YOUR_OPENAI_API_KEY") {
    throw new Error("no API key — set it in the popup");
  }

  const body = {
    model,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: userContent }
    ]
  };
  if (model.startsWith("gpt-6")) body.reasoning_effort = "low";

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);

  let res;
  try {
    res = await fetch(API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify(body),
      signal: ctrl.signal
    });
  } catch (e) {
    throw new Error(e.name === "AbortError" ? "timeout" : `network: ${e.message}`);
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    let msg = `${res.status}`;
    try {
      const err = await res.json();
      if (err?.error?.message) msg += ` ${err.error.message}`;
    } catch (_) {}
    throw new Error(msg);
  }

  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  return stripFences(typeof text === "string" ? text : "") || "—";
}

// Safety net in case the model still wraps output in ``` fences.
function stripFences(s) {
  return s
    .trim()
    .replace(/^```[\w-]*\s*\n?/, "")
    .replace(/\n?```\s*$/, "")
    .trim();
}

// ---------- handlers ----------

async function handleText(text) {
  const clean = String(text || "").slice(0, 4000);
  return callOpenAI(clean);
}

async function handleScreenshot(windowId) {
  const dataUrl = await chrome.tabs.captureVisibleTab(windowId ?? null, {
    format: "jpeg",
    quality: 85
  });
  return callOpenAI([
    { type: "text", text: "Analyze the technical content visible in this screenshot." },
    { type: "image_url", image_url: { url: dataUrl, detail: "high" } }
  ]);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== "string") return false;

  let job;
  if (msg.type === "QUERY_TEXT") job = handleText(msg.text);
  else if (msg.type === "QUERY_SCREENSHOT") job = handleScreenshot(sender.tab?.windowId);
  else return false;

  job
    .then((result) => sendResponse({ ok: true, result }))
    .catch((e) => sendResponse({ ok: false, error: e?.message || String(e) }));
  return true; // keep the channel open for the async response
});

// ---------- hotkey ----------

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== "capture-viewport") return;
  const target = tab || (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
  if (!target?.id) return;
  try {
    // Top frame only: the HUD for screenshots lives in the main document.
    await chrome.tabs.sendMessage(target.id, { type: "TRIGGER_CAPTURE" }, { frameId: 0 });
  } catch (_) {
    // No content script here (chrome:// pages, Web Store, etc.) — ignore.
  }
});
