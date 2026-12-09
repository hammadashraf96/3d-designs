// "Create with Claude": Claude writes a Sculta-Pipe script, Sculta (WASM) builds it
// in the browser, and the viewer shows the result. The API key never leaves this
// browser except in requests to api.anthropic.com.
import Anthropic from "https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@1.13.0/+esm";
import { loadSculta } from "./vendor/sculta/edge.mjs";

const MODEL = "claude-opus-5-5";
const MAX_FIXES = 3;
const KEY_STORE = "sculta-site.apiKey";
const SAVED_STORE = "sculta-site.creations";

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};

// ---------- API key ----------
const keyInput = $("apiKey"), remember = $("rememberKey"), keyState = $("keyState");
let sessionKey = store.get(KEY_STORE) || "";
if (sessionKey) { remember.checked = true; }
function showKeyState() {
  keyState.textContent = sessionKey ? "Key set" + (store.get(KEY_STORE) ? " · saved on this device" : " · for this visit only") : "No key yet";
  keyInput.value = "";
  keyInput.placeholder = sessionKey ? "•••••••• (key set — paste to replace)" : "sk-ant-…";
}
$("saveKey").addEventListener("click", () => {
  const v = keyInput.value.trim();
  if (v) sessionKey = v;
  if (!sessionKey) return;
  if (remember.checked) store.set(KEY_STORE, sessionKey); else store.del(KEY_STORE);
  showKeyState();
});
$("forgetKey").addEventListener("click", () => { sessionKey = ""; store.del(KEY_STORE); remember.checked = false; showKeyState(); });
showKeyState();

// ---------- Sculta engine + guide ----------
let enginePromise = null, systemPromise = null;
const engine = () => (enginePromise ??= loadSculta(new URL("./vendor/sculta/sculta.wasm", import.meta.url).href));
const systemPrompt = () => (systemPromise ??= (async () => {
  const [eng, guide] = await Promise.all([engine(), fetch("vendor/sculta/guide.txt").then((r) => r.text())]);
  return `You design 3D models with Sculta-Pipe, a declarative modeling language whose scripts are evaluated by the Sculta engine in strict mode: every named part must be a watertight manifold solid. Coordinates are Z-up and in metres unless the script sets units().

Reply in exactly this shape and nothing else:
Title: <a short name for the model, 2-5 words>
\`\`\`sculta
<the complete script>
\`\`\`

How to write the script:
- Every visible part gets its own name (e.g. seat = ..., legs = ...) and a mat(...) with a fitting colour, so the scene exports with materials. Prefix throwaway helpers and cutters with _ so they stay out of the scene.
- Aim for a recognisable, well-proportioned model with 3 to 15 named parts. Rest the model on z = 0.
- Overlap parts joined with add() by about 0.02 instead of touching exactly; make cutters taller than what they cut.
- Use only functions and arguments from the reference below. When I send back an engine error, reply with the whole corrected script in the same shape.

Engine reference (from the engine itself):
${eng.spec()}

Usage guide:
${guide}`;
})());

// ---------- Generation ----------
const promptEl = $("prompt"), goBtn = $("generate"), log = $("genLog"), result = $("genResult");
let convo = [];           // the conversation for the current model, so refinements continue it
let currentScript = "", currentTitle = "", currentGlb = null, currentGetGlb = null;

function setLog(text, kind = "") { log.textContent = text; log.dataset.kind = kind; }
function extract(text) {
  const m = text.match(/```(?:sculta)?\s*\n([\s\S]*?)```/);
  const t = text.match(/^\s*Title:\s*(.+)$/m);
  return { script: m ? m[1].trim() : "", title: t ? t[1].trim().slice(0, 60) : "Untitled design" };
}
function build(eng, script) {
  const s = eng.createSession();
  try {
    const obs = s.eval(script, { strict: true });
    if (!obs.ok) throw new Error(obs.text);
    const names = Object.keys(obs.parts);
    if (!names.length) throw new Error("The script made no named parts.");
    return { glb: s.exportSceneBytes("glb"), parts: names.length, text: obs.text };
  } finally { s.free(); }
}

async function ask(client, onText) {
  const stream = client.beta.messages.stream({
    model: MODEL,
    max_tokens: 64000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    thinking: { type: "adaptive" },
    output_config: { effort: "medium" },
    system: [{ type: "text", text: await systemPrompt(), cache_control: { type: "ephemeral" } }],
    messages: convo,
  });
  stream.on("text", onText);
  return stream.finalMessage();
}

// ---------- Live preview ----------
// While Claude streams the script, build every statement that is already complete
// (non-strict, so half-finished geometry still shows) and show it in the viewer.
const live = { text: "", last: "", busy: false, timer: null, frames: 0, gen: 0 };
function completeStatements(text) {
  const start = text.search(/```(?:sculta)?\s*\n/);
  if (start < 0) return "";
  let code = text.slice(start).replace(/^```(?:sculta)?\s*\n/, "");
  const end = code.indexOf("```");
  if (end >= 0) return code.slice(0, end);            // block finished: all of it
  const lines = code.split("\n");
  const partial = lines.pop();                         // the line being written
  const topLevel = (l) => /^\S/.test(l) && !/^\|/.test(l);
  // A new statement has started, so everything before it is complete.
  if (topLevel(partial)) return lines.join("\n");
  // Otherwise the last statement may still get more "| op" lines: leave it out.
  let k = lines.length - 1;
  while (k >= 0 && !topLevel(lines[k])) k--;
  return lines.slice(0, Math.max(0, k)).join("\n");
}
function schedulePreview(text, eng) {
  live.text = text;
  if (live.timer || live.busy) return;
  live.timer = setTimeout(async () => {
    live.timer = null;
    const code = completeStatements(live.text);
    if (!code.trim() || code === live.last) return;
    live.busy = true; live.last = code;
    const gen = live.gen, s = eng.createSession();
    try {
      const obs = s.eval(code, { strict: false });
      if (Object.keys(obs.parts).length && gen === live.gen) {
        await window.previewModel(s.exportSceneBytes("glb").slice().buffer, `Live preview: ${Object.keys(obs.parts).length} part${Object.keys(obs.parts).length > 1 ? "s" : ""} so far`, live.frames++ === 0);
      }
    } catch { /* a statement that doesn't build yet: keep the last good preview */ }
    finally {
      s.free(); live.busy = false;
      if (gen === live.gen && completeStatements(live.text) !== live.last) schedulePreview(live.text, eng);
    }
  }, 350);
}
// A new generation (gen) makes any preview still building drop its result.
function resetPreview() { clearTimeout(live.timer); Object.assign(live, { text: "", last: "", timer: null, frames: 0, gen: live.gen + 1 }); }

async function run(userText) {
  if (!sessionKey) { setLog("Add your Anthropic API key first.", "error"); keyInput.focus(); return; }
  const client = new Anthropic({ apiKey: sessionKey, dangerouslyAllowBrowser: true });
  goBtn.disabled = true;
  try {
    setLog("Loading the Sculta engine…");
    const eng = await engine();
    convo.push({ role: "user", content: userText });
    for (let attempt = 0; attempt <= MAX_FIXES; attempt++) {
      let chars = 0;
      setLog(attempt ? `Claude is fixing the script (try ${attempt + 1})…` : "Claude is designing your model…");
      let streamed = "";
      resetPreview();
      const msg = await ask(client, (d) => {
        chars += d.length; streamed += d;
        setLog(`${attempt ? "Fixing" : "Writing"} the script… ${chars} characters${live.frames ? " · live preview in the viewer" : ""}`);
        if ($("livePreview").checked) schedulePreview(streamed, eng);
      });
      resetPreview();
      if (msg.stop_reason === "refusal") { convo.pop(); throw new Error("Claude declined this request. Try describing a different object."); }
      convo.push({ role: "assistant", content: msg.content });   // passed back unchanged
      const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
      const { script, title } = extract(text);
      if (!script) { convo.push({ role: "user", content: "I couldn't find a ```sculta code block. Reply in the required shape." }); continue; }
      setLog("Building the model…");
      try {
        const out = build(eng, script);
        await window.showModel(out.glb.slice().buffer, title);
        setCreateResult({ title, script, glb: out.glb, meta: `${out.parts} part${out.parts > 1 ? "s" : ""} · built in your browser`, saved: { script } });
        setLog(`Done: ${out.parts} part${out.parts > 1 ? "s" : ""}, all watertight.`, "ok");
        return;
      } catch (err) {
        if (attempt === MAX_FIXES) throw new Error("The script still didn't build after several fixes:\n" + err.message);
        convo.push({ role: "user", content: "The engine rejected the script:\n" + String(err.message).slice(0, 2000) + "\nFix it and send the whole script again." });
      }
    }
  } catch (err) {
    let msg = err?.message || String(err);
    if (err instanceof Anthropic.AuthenticationError) msg = "That API key was rejected. Check it and try again.";
    else if (err instanceof Anthropic.RateLimitError) msg = "Rate limited by the API. Wait a moment and try again.";
    else if (err instanceof Anthropic.APIConnectionError) msg = "Couldn't reach the Anthropic API. Check your connection.";
    else if (err instanceof Anthropic.APIError) msg = `API error ${err.status ?? ""}: ${msg}`;
    setLog(msg, "error");
  } finally {
    goBtn.disabled = false;
  }
}

// Shared by Claude-made objects and city maps (city.js calls it too).
function setCreateResult({ title, meta, script = "", glb = null, getGlb = null, saved = null, save = true }) {
  currentTitle = title; currentScript = script; currentGlb = glb; currentGetGlb = getGlb;
  result.hidden = false;
  $("resTitle").textContent = title;
  $("resMeta").textContent = meta;
  $("resScript").textContent = script;
  $("resCopy").hidden = $("resDetails").hidden = !script;
  setEditing(!!script);
  if (save && saved) saveCreation(title, saved);
}
window.setCreateResult = setCreateResult;
window.cityProgress = (t, k) => setLog(t, k);

// A request for a map of a real place opens the world map instead of asking Claude.
const CITY_RE = /\b(map|city|town|village|neighbou?rhood|district|downtown|borough|suburb|streets?)\b/i;
function placeFrom(t) {
  return t.replace(/^\s*(please\s+)?(make|build|create|show|generate|give)?\s*(me\s+)?(an?|the)?\s*(3d\s+)?(city\s+)?(map|model)?\s*(of|for)?\s*/i, "")
    .replace(/\b(in 3d|3d|city map|map|the city of|city of)\b/gi, "").replace(/\s+/g, " ").trim();
}
let lastPrompt = "";
window.generateFromContent = (content) => { convo = []; run(content); };
window.generateObject = () => { if (lastPrompt) { convo = []; run(`Make a 3D model of: ${lastPrompt}`); } };

// ---------- The Create box ----------
// Like a chat box: text, attached pictures and the "Changing …" tag go together.
// Sent with pictures → Claude models them. A place → the world map. Otherwise Claude
// makes a new model, or edits the current one while "Changing …" is shown.
let editing = false;
function setEditing(on) {
  editing = on && !!currentScript;
  $("editing").hidden = !editing;
  $("editingName").textContent = currentTitle;
  promptEl.placeholder = editing ? `Describe a change to “${currentTitle}”, or press × above to start something new…`
    : "What should it make? Describe it, paste or attach photos or a video, or ask for a map of a place…";
}
$("editingClear").addEventListener("click", () => { setEditing(false); convo = []; promptEl.focus(); });
function grow() { promptEl.style.height = "auto"; promptEl.style.height = Math.min(promptEl.scrollHeight, 300) + "px"; }
promptEl.addEventListener("input", grow);
promptEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("genForm").requestSubmit(); }
});
function clearBox() { promptEl.value = ""; grow(); window.attachments?.clear(); }

$("genForm").addEventListener("submit", (e) => {
  e.preventDefault();
  if (goBtn.disabled) return;
  const t = promptEl.value.trim();
  const pics = window.attachments?.get() || [];
  if (window.attachments?.busy()) { setLog("Still reading your attachments. Send again in a moment."); return; }
  if (pics.length) {
    lastPrompt = t;
    const content = [
      ...pics.map((p) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: p.data } })),
      { type: "text", text: `These ${pics.length} picture${pics.length > 1 ? "s show" : " shows"} one object (photos, or frames from a video moving around it). Work out what the main object is, and its proportions, parts and colours, from all of them together, and make a 3D model of it.${t ? `\nThe person adds: “${t}”` : ""}` },
    ];
    clearBox(); convo = [];
    run(content);
    return;
  }
  if (!t) { setLog("Type what to make, attach a photo or video, or pick a place on the map."); promptEl.focus(); return; }
  if (editing) {
    clearBox();
    if (!convo.length) convo = [{ role: "user", content: "Here is a Sculta-Pipe script." }, { role: "assistant", content: `Title: ${currentTitle}\n\`\`\`sculta\n${currentScript}\n\`\`\`` }];
    run(`Change the model: ${t}`);
    return;
  }
  lastPrompt = t;
  if (CITY_RE.test(t) && window.openCityPicker) { clearBox(); setLog("Pick the area on the map."); window.openCityPicker(placeFrom(t)); return; }
  clearBox(); convo = [];
  run(`Make a 3D model of: ${t}`);
});
$("mapOpen").addEventListener("click", () => {
  const t = promptEl.value.trim();
  setLog("Pick the area on the map.");
  window.openCityPicker?.(t ? placeFrom(t) : "");
});
$("resDownload").addEventListener("click", async () => {
  let bytes = currentGlb;
  if (!bytes && currentGetGlb) { setLog("Preparing the .glb file…"); try { bytes = await currentGetGlb(); setLog("Downloaded.", "ok"); } catch (e) { setLog("Export failed: " + e.message, "error"); return; } }
  if (!bytes) return;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([bytes], { type: "model/gltf-binary" }));
  a.download = (currentTitle || "model").toLowerCase().replace(/[^a-z0-9]+/g, "-") + ".glb";
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});
$("resCopy").addEventListener("click", async (e) => {
  try { await navigator.clipboard.writeText(currentScript); e.target.textContent = "Copied"; } catch { e.target.textContent = "Copy failed"; }
  setTimeout(() => (e.target.textContent = "Copy script"), 1500);
});
for (const b of document.querySelectorAll("[data-idea]")) b.addEventListener("click", () => { setEditing(false); promptEl.value = b.dataset.idea; grow(); promptEl.focus(); });

// ---------- Saved creations (this browser only) ----------
function loadSaved() { try { return JSON.parse(store.get(SAVED_STORE) || "[]"); } catch { return []; } }
function saveCreation(title, data) {
  const list = loadSaved();
  list.unshift({ id: Date.now(), title, ...data, at: new Date().toLocaleString() });
  store.set(SAVED_STORE, JSON.stringify(list.slice(0, 24)));
  renderSaved();
}
function renderSaved() {
  const list = loadSaved(), box = $("saved");
  $("savedWrap").hidden = !list.length;
  box.innerHTML = list.map((c) => `<li><button class="btn" data-open="${c.id}">${esc(c.title)}</button><span>${esc(c.at)}</span><button class="link" data-del="${c.id}" aria-label="Delete ${esc(c.title)}">Delete</button></li>`).join("");
}
$("saved").addEventListener("click", async (e) => {
  const open = e.target.closest("[data-open]"), del = e.target.closest("[data-del]");
  if (del) { store.set(SAVED_STORE, JSON.stringify(loadSaved().filter((c) => String(c.id) !== del.dataset.del))); renderSaved(); return; }
  if (!open) return;
  const c = loadSaved().find((x) => String(x.id) === open.dataset.open);
  if (!c) return;
  if (c.city) { setLog(`Rebuilding “${c.title}” from OpenStreetMap…`); window.buildCity({ ...c.city, save: false }); return; }
  try {
    const out = build(await engine(), c.script);
    convo = [];
    await window.showModel(out.glb.slice().buffer, c.title);
    setCreateResult({ title: c.title, script: c.script, glb: out.glb, meta: `${out.parts} part${out.parts > 1 ? "s" : ""} · built in your browser`, save: false });
    setLog(`Reopened “${c.title}”.`, "ok");
  } catch (err) { setLog("Couldn't rebuild that design: " + err.message, "error"); }
});
renderSaved();
