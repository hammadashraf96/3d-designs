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

// ---------- FAL key (Hunyuan 3D) ----------
const FAL_STORE = "sculta-site.falKey";
let falKey = store.get(FAL_STORE) || "";
if (falKey) $("rememberFal").checked = true;
function showFalState() {
  $("falState").textContent = falKey ? "Key set" + (store.get(FAL_STORE) ? " · saved on this device" : " · for this visit only") : "No key yet";
  $("falKey").value = "";
  $("falKey").placeholder = falKey ? "•••••••• (key set — paste to replace)" : "FAL key";
}
$("saveFal").addEventListener("click", () => {
  const v = $("falKey").value.trim();
  if (v) falKey = v;
  if (!falKey) return;
  if ($("rememberFal").checked) store.set(FAL_STORE, falKey); else store.del(FAL_STORE);
  showFalState();
});
$("forgetFal").addEventListener("click", () => { falKey = ""; store.del(FAL_STORE); $("rememberFal").checked = false; showFalState(); });
showFalState();

// ---------- Hunyuan 3D on FAL (image → textured mesh), as image-blaster calls it ----------
const HUNYUAN = "fal-ai/hunyuan3d-v3/image-to-3d";
function findGlbUrl(v) {
  if (typeof v === "string") return /^https?:\/\/\S+\.glb(\?|$)/i.test(v) ? v : null;
  if (v && typeof v === "object") {
    if (typeof v.url === "string" && (/\.glb(\?|$)/i.test(v.url) || /gltf-binary/.test(v.content_type || ""))) return v.url;
    for (const x of Object.values(v)) { const u = findGlbUrl(x); if (u) return u; }
  }
  return null;
}
async function runHunyuan(pic, note) {
  if (!falKey) { setLog("Add your FAL key below first (or switch “Model with” to Claude).", "error"); $("key-fal-tab").click(); $("falKey").focus(); return false; }
  const auth = { Authorization: `Key ${falKey}` };
  goBtn.disabled = true;
  try {
    setLog("Sending the photo to Hunyuan 3D on FAL…");
    const sub = await fetch(`https://queue.fal.run/${HUNYUAN}`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ input_image_url: pic.url, generate_type: "Normal", enable_pbr: true, face_count: 50000 }) });
    const job = await sub.json().catch(() => ({}));
    if (sub.status === 401 || sub.status === 403) throw new Error("FAL rejected that key. Check it in the side panel.");
    if (!sub.ok || !job.request_id) throw new Error(`FAL didn't accept the job (${sub.status}${job.detail ? ": " + JSON.stringify(job.detail).slice(0, 160) : ""}).`);
    const statusUrl = job.status_url || `https://queue.fal.run/${HUNYUAN}/requests/${job.request_id}/status`;
    const resultUrl = job.response_url || `https://queue.fal.run/${HUNYUAN}/requests/${job.request_id}`;
    const t0 = Date.now();
    for (;;) {
      await new Promise((r) => setTimeout(r, 5000));
      const st = await (await fetch(statusUrl, { headers: auth })).json().catch(() => ({}));
      const secs = Math.round((Date.now() - t0) / 1000);
      if (st.status === "COMPLETED") { if (st.error) throw new Error("Hunyuan 3D failed: " + st.error); break; }
      setLog(st.status === "IN_QUEUE" ? `Waiting in FAL's queue${st.queue_position != null ? ` (position ${st.queue_position + 1})` : ""}… ${secs} s` : `Hunyuan 3D is building the mesh… ${secs} s (usually 1 to 3 minutes)`);
      if (secs > 900) throw new Error("Hunyuan 3D took over 15 minutes. Try again later.");
    }
    const res = await (await fetch(resultUrl, { headers: auth })).json();
    const url = findGlbUrl(res);
    if (!url) throw new Error("FAL finished but returned no .glb file.");
    setLog("Downloading the model…");
    const bytes = await (await fetch(url)).arrayBuffer();
    const title = note ? note.slice(0, 50) : "Model from photo";
    await window.showModel(bytes.slice(0), title);
    setCreateResult({ title, glb: new Uint8Array(bytes), meta: "Hunyuan 3D on FAL · about 50,000 faces · textured", saved: { hunyuan: true } });
    setLog("Done. Drag to look around; Download saves the .glb.", "ok");
    return true;
  } catch (e) {
    setLog(e.message === "Failed to fetch" ? "Couldn't reach FAL (network or browser blocked the request)." : e.message, "error");
    return false;
  } finally { goBtn.disabled = false; }
}

// ---------- Sculta engine + guide ----------
let enginePromise = null, systemPromise = null;
const engine = () => (enginePromise ??= loadSculta(new URL("./vendor/sculta/sculta.wasm", import.meta.url).href));
const systemPrompt = () => (systemPromise ??= (async () => {
  const [eng, guide] = await Promise.all([engine(), fetch("vendor/sculta/guide.txt").then((r) => r.text())]);
  return `You design 3D models with Sculta-Pipe, a declarative modeling language whose scripts are evaluated by the Sculta engine in strict mode: every named part must be a watertight manifold solid. Coordinates are Z-up and in metres unless the script sets units().

Unless a message asks for a different shape (a plan, or one part of a plan), reply in exactly this shape and nothing else:
Title: <a short name for the model, 2-5 words>
\`\`\`sculta
<the complete script>
\`\`\`

How to write the script:
- Every visible part gets its own name (e.g. seat = ..., legs = ...) and a mat(...) with a fitting colour, so the scene exports with materials. Prefix throwaway helpers and cutters with _ so they stay out of the scene.
- Aim for a detailed, well-proportioned model that reads clearly from every side: usually 8 to 30 named parts, with the secondary details a real one has (trims, handles, rims, panels, bolts, windows, feet). Rest the model on z = 0.
- For a real building, bridge, vehicle or landmark, use its real dimensions and proportions (pick a unit like 1 = 10 m for big things) and model its signature features faithfully: count and spacing of repeated elements (cables, windows, columns), the true profile of curves (a suspension cable is a parabola, so build it with tube() through computed points), and its real colours.
- Make it smooth, not blocky: give round primitives segs=48 to 64, bevel the visible edges of boxes (bevel(vertical, w, segs=3) or bevel(all, w, segs=2)), use revolve/loft/sweep/tube for curved and organic shapes, subsurf(2, crease=true) for soft forms, and end each curved part with | smooth(35).
- Choose materials like a product render: real-world colours, metallic=0.8 to 1 with roughness 0.2 to 0.4 for metals, roughness 0.5 to 0.8 for wood, plastic and paint, glass with alpha or transmission.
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

async function ask(client, onText, messages = convo) {
  const stream = client.beta.messages.stream({
    model: MODEL,
    max_tokens: 64000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    thinking: { type: "adaptive" },
    output_config: { effort: "high" },
    system: [{ type: "text", text: await systemPrompt(), cache_control: { type: "ephemeral" } }],
    messages,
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
  if (!sessionKey) { setLog("Add your Anthropic API key first.", "error"); $("key-claude-tab").click(); keyInput.focus(); return; }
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
// ---------- Part-by-part generation ----------
// Claude first plans the model as a list of parts (with real sizes and a box for each),
// then writes every part in its own request, so each gets full attention. Each part is
// built and fixed on its own, and the finished parts are joined into one script.
const PART_FIXES = 2, PARALLEL = 3;
const jsonBlock = (text) => { const m = text.match(/```json\s*\n([\s\S]*?)```/) || text.match(/(\{[\s\S]*\})/); return m ? JSON.parse(m[1]) : null; };
const planRequest = (what) => `${what}

Don't write the model yet: plan it so that it can be built one part at a time, as detailed as a hand-made model on Sketchfab.
Reply with a single \`\`\`json block, nothing else:
{"title": "2-5 words", "unit": "what 1 unit means, e.g. 1 = 10 m",
 "header": "Sculta lines every part can use: only key dimensions as constants and def helper functions, no meshes",
 "parts": [{"id": "snake_case_name", "what": "what this part is, its real size, and every detail it needs (counts, spacing, profiles, colours, materials)", "box": [[xmin, ymin, zmin], [xmax, ymax, zmax]]}]}
Use 6 to 14 parts that together make the whole thing, each one coherent assembly (for example "north_tower", "main_cables", "deck_truss"), with boxes that fit together. Z is up and the model rests on z = 0. The header must follow the engine rules (only range() loops, no floor, %, min, max, rand or comparisons).`;
const partRequest = (plan, part) => `Plan for "${plan.title}" (${plan.unit}):
\`\`\`json
${JSON.stringify(plan, null, 1)}
\`\`\`

Write only the part "${part.id}": ${part.what}
Make it as detailed and faithful as a hand-made model: model the secondary details, repeated elements at their real count and spacing, true curves, bevels on visible edges and real materials. It must sit inside its box ${JSON.stringify(part.box)}.
The shared header is already run before your code, so don't repeat it. Start every top-level name you create with "${part.id}_" (and throwaway helpers with "_${part.id}_"), so it can't clash with other parts. Give each visible piece a mat(...).
Reply with one \`\`\`sculta block and nothing else.`;

async function pool(items, n, fn) {
  const out = new Array(items.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } }));
  return out;
}
async function runDetailed(request) {
  if (!sessionKey) { setLog("Add your Anthropic API key first.", "error"); $("key-claude-tab").click(); keyInput.focus(); return; }
  const client = new Anthropic({ apiKey: sessionKey, dangerouslyAllowBrowser: true });
  goBtn.disabled = true;
  try {
    setLog("Loading the Sculta engine…");
    const eng = await engine();
    // 1. The plan
    setLog("Claude is planning the model, part by part…");
    const planMsgs = [{ role: "user", content: typeof request === "string" ? planRequest(request) : [...request.slice(0, -1), { type: "text", text: planRequest(request.at(-1).text) }] }];
    let plan = null;
    for (let i = 0; i < 2 && !plan; i++) {
      const msg = await ask(client, () => {}, planMsgs);
      if (msg.stop_reason === "refusal") throw new Error("Claude declined this request. Try describing a different object.");
      const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
      try { plan = jsonBlock(text); if (!plan?.parts?.length) throw new Error("no parts"); }
      catch { plan = null; planMsgs.push({ role: "assistant", content: msg.content }, { role: "user", content: "That wasn't a valid ```json plan with parts. Send the plan again in the required shape." }); }
    }
    if (!plan) throw new Error("Claude didn't return a usable plan. Try again.");
    plan.parts = plan.parts.slice(0, 16);
    const header = String(plan.header || "").trim();
    if (header) { try { const s = eng.createSession(); try { s.eval(header, { strict: true }); } finally { s.free(); } } catch (e) { throw new Error("The plan's shared header doesn't run: " + e.message); } }

    // 2. Each part on its own, a few at a time; the viewer fills in as parts finish
    const done = new Array(plan.parts.length).fill(null);
    let finished = 0, failed = [];
    const status = () => setLog(`“${plan.title}”: ${plan.parts.length} parts planned · ${finished} written${failed.length ? ` · ${failed.length} skipped` : ""}${finished < plan.parts.length ? " · Claude is writing the rest…" : ""}`);
    status();
    const showSoFar = async () => {
      const code = [header, ...done.filter(Boolean)].join("\n\n");
      try { const out = build(eng, code); await window.previewModel(out.glb.slice().buffer, plan.title, finished === 1); } catch {}
    };
    await pool(plan.parts, PARALLEL, async (part, i) => {
      const msgs = [{ role: "user", content: partRequest(plan, part) }];
      for (let attempt = 0; attempt <= PART_FIXES; attempt++) {
        const msg = await ask(client, () => {}, msgs);
        if (msg.stop_reason === "refusal") break;
        msgs.push({ role: "assistant", content: msg.content });
        const code = extract(msg.content.filter((b) => b.type === "text").map((b) => b.text).join("")).script;
        if (!code) { msgs.push({ role: "user", content: "Reply with one ```sculta block." }); continue; }
        try {
          build(eng, (header ? header + "\n\n" : "") + code);
          done[i] = `# ---- ${part.id}: ${String(part.what).split(/[.;\n]/)[0].slice(0, 90)}\n${code}`;
          finished++; status(); await showSoFar();
          return;
        } catch (err) {
          msgs.push({ role: "user", content: "The engine rejected this part:\n" + String(err.message).slice(0, 2000) + "\nFix it and send the whole part again." });
        }
      }
      failed.push(part.id); status();
    });

    // 3. Join the parts into one script and build it
    const parts = done.filter(Boolean);
    if (!parts.length) throw new Error("None of the parts built. Try again or describe it differently.");
    const script = `# ${plan.title} (${plan.unit}), written part by part\n${header}\n\n${parts.join("\n\n")}`;
    setLog("Joining the parts…");
    const out = build(eng, script);
    await window.showModel(out.glb.slice().buffer, plan.title);
    convo = [{ role: "user", content: typeof request === "string" ? request : "Make a 3D model of the object in my pictures." }, { role: "assistant", content: `Title: ${plan.title}\n\`\`\`sculta\n${script}\n\`\`\`` }];
    setCreateResult({ title: plan.title, script, glb: out.glb, meta: `${parts.length} of ${plan.parts.length} planned parts · ${out.parts} pieces · built in your browser`, saved: { script } });
    setLog(`Done: ${parts.length} parts${failed.length ? ` (skipped ${failed.join(", ")}: ${failed.length > 1 ? "they" : "it"} wouldn't build)` : ""}, all watertight.`, failed.length ? "" : "ok");
  } catch (err) {
    let msg = err?.message || String(err);
    if (err instanceof Anthropic.AuthenticationError) msg = "That API key was rejected. Check it and try again.";
    else if (err instanceof Anthropic.RateLimitError) msg = "Rate limited by the API. Wait a moment and try again.";
    else if (err instanceof Anthropic.APIConnectionError) msg = "Couldn't reach the Anthropic API. Check your connection.";
    else if (err instanceof Anthropic.APIError) msg = `API error ${err.status ?? ""}: ${msg}`;
    setLog(msg, "error");
  } finally { goBtn.disabled = false; }
}

function setCreateResult({ title, meta, script = "", glb = null, getGlb = null, saved = null, save = true }) {
  currentTitle = title; currentScript = script; currentGlb = glb; currentGetGlb = getGlb;
  result.hidden = false;
  $("resTitle").textContent = title;
  $("resMeta").textContent = meta;
  $("resScript").textContent = script;
  $("resCopy").hidden = $("resDetails").hidden = !script;
  setEditing(!!script);
  if (save && saved) saveCreation(title, { ...saved, meta }, glb, getGlb);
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
  if (pics.length && $("picEngine").value === "hunyuan") {
    if (pics.length > 1) setLog("Hunyuan 3D uses one picture: sending the first one.");
    const first = pics[0];
    runHunyuan(first, t).then((ok) => { if (ok) clearBox(); });
    return;
  }
  if (pics.length) {
    lastPrompt = t;
    const content = [
      ...pics.map((p) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: p.data } })),
      { type: "text", text: `These ${pics.length} picture${pics.length > 1 ? "s show" : " shows"} one object (photos, or frames from a video moving around it). Work out what the main object is, and its proportions, parts and colours, from all of them together, and make a 3D model of it.${t ? `\nThe person adds: “${t}”` : ""}` },
    ];
    clearBox(); convo = [];
    ($("detailed").checked ? runDetailed : run)(content);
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
  ($("detailed").checked ? runDetailed : run)(`Make a 3D model of: ${t}`);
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
// The list (titles, scripts, settings) lives in localStorage; each finished 3D file
// lives in IndexedDB, so reopening shows the saved model as it was, without building
// it again or downloading map data again.
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open("sculta-site", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("glb");
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function idbDo(mode, fn) {
  const db = await idb();
  return new Promise((res, rej) => { const tx = db.transaction("glb", mode), req = fn(tx.objectStore("glb")); tx.oncomplete = () => res(req?.result); tx.onerror = () => rej(tx.error); });
}
const glbPut = (id, bytes) => idbDo("readwrite", (s) => s.put(bytes, String(id))).catch(() => {});
const glbGet = (id) => idbDo("readonly", (s) => s.get(String(id))).catch(() => null);
const glbDel = (id) => idbDo("readwrite", (s) => s.delete(String(id))).catch(() => {});

function loadSaved() { try { return JSON.parse(store.get(SAVED_STORE) || "[]"); } catch { return []; } }
async function saveCreation(title, data, glb, getGlb) {
  const id = Date.now(), list = loadSaved();
  list.unshift({ id, title, ...data, at: new Date().toLocaleString() });
  for (const old of list.slice(24)) glbDel(old.id);
  store.set(SAVED_STORE, JSON.stringify(list.slice(0, 24)));
  renderSaved();
  try { const bytes = glb || (getGlb && await getGlb()); if (bytes) await glbPut(id, bytes instanceof ArrayBuffer ? bytes : bytes.slice().buffer); } catch {}
}
function renderSaved() {
  const list = loadSaved(), box = $("saved");
  $("savedWrap").hidden = !list.length;
  box.innerHTML = list.map((c) => `<li><button class="btn" data-open="${c.id}">${esc(c.title)}</button><span>${esc(c.at)}</span><button class="link" data-del="${c.id}" aria-label="Delete ${esc(c.title)}">Delete</button></li>`).join("");
}
$("saved").addEventListener("click", async (e) => {
  const open = e.target.closest("[data-open]"), del = e.target.closest("[data-del]");
  if (del) { glbDel(del.dataset.del); store.set(SAVED_STORE, JSON.stringify(loadSaved().filter((c) => String(c.id) !== del.dataset.del))); renderSaved(); return; }
  if (!open) return;
  const c = loadSaved().find((x) => String(x.id) === open.dataset.open);
  if (!c) return;
  convo = [];
  const stored = await glbGet(c.id);
  if (stored) {
    await window.showModel(stored.slice(0), c.title);
    setCreateResult({ title: c.title, script: c.script || "", glb: new Uint8Array(stored), meta: c.meta || "Saved model", save: false });
    setLog(`Reopened “${c.title}” from this browser.`, "ok");
    return;
  }
  // Saved before files were kept: rebuild it once and keep the file this time.
  if (c.city) { setLog(`“${c.title}” was saved without its 3D file, so it's downloaded again once…`); window.buildCity({ ...c.city, save: false }); return; }
  try {
    const out = build(await engine(), c.script);
    await window.showModel(out.glb.slice().buffer, c.title);
    setCreateResult({ title: c.title, script: c.script, glb: out.glb, meta: `${out.parts} part${out.parts > 1 ? "s" : ""} · built in your browser`, save: false });
    glbPut(c.id, out.glb.slice().buffer);
    setLog(`Reopened “${c.title}”.`, "ok");
  } catch (err) { setLog("Couldn't reopen that design: " + err.message, "error"); }
});
renderSaved();
