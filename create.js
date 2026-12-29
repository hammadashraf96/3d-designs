// "Create with Claude": Claude writes a script in Whittle, our own modelling language, our engine
// (engine/) builds it in the browser, and the viewer shows the result. The API key never leaves
// this browser except in requests to api.anthropic.com.
import Anthropic from "https://cdn.jsdelivr.net/npm/@anthropic-ai/sdk@1.13.0/+esm";
import { build as buildModel, reference } from "./engine/index.js";

const MODEL = "claude-opus-5-5";
const MAX_FIXES = 3;
const KEY_STORE = "3d-designs.apiKey";
const SAVED_STORE = "3d-designs.creations";
const FAL_STORE = "3d-designs.falKey";
const OLD_NAME = "sculta-site";   // what this site called its storage before; still read, so nobody loses a key or a model

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
for (const k of [KEY_STORE, SAVED_STORE, FAL_STORE]) {
  const before = k.replace("3d-designs", OLD_NAME), v = store.get(before);
  if (v !== null) { if (store.get(k) === null) store.set(k, v); if (store.get(k) !== null) store.del(before); }
}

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

// ---------- Photo to textured mesh: Hunyuan 3D, run by fal.ai ----------
// FAL works through a queue: hand in the job, ask how it is going, then fetch the answer.
const MESH_JOB = "https://queue.fal.run/fal-ai/hunyuan3d-v3/image-to-3d";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function fal(url, body) {
  const r = await fetch(url, { method: body ? "POST" : "GET", headers: { Authorization: `Key ${falKey}`, ...(body && { "Content-Type": "application/json" }) }, body: body && JSON.stringify(body) });
  const answer = await r.json().catch(() => ({}));
  if (r.status === 401 || r.status === 403) throw new Error("FAL rejected that key. Check it in the side panel.");
  if (!r.ok) throw new Error(`FAL answered with an error (${r.status}${answer.detail ? ": " + JSON.stringify(answer.detail).slice(0, 160) : ""}).`);
  return answer;
}
// The link to the .glb, wherever it is in the answer
function modelLink(answer) {
  const todo = [answer];
  while (todo.length) {
    const v = todo.shift();
    if (typeof v === "string" && /^https:\/\/[^\s]+\.glb($|\?)/i.test(v)) return v;
    if (v && typeof v === "object") todo.push(...Object.values(v));
  }
  throw new Error("FAL finished but sent no .glb file.");
}
async function meshFromPhoto(pic, note) {
  if (!falKey) { setLog("Add your FAL key below first (or switch “Model with” to Claude).", "error"); $("key-fal-tab").click(); $("falKey").focus(); return false; }
  goBtn.disabled = true;
  try {
    setLog("Sending the photo to Hunyuan 3D on FAL…");
    const job = await fal(MESH_JOB, { input_image_url: pic.url, generate_type: "Normal", enable_pbr: true, face_count: 50000 });
    if (!job.status_url || !job.response_url) throw new Error("FAL didn't accept the job.");
    const start = Date.now();
    for (let state = {}; state.status !== "COMPLETED";) {
      await wait(5000);
      const seconds = Math.round((Date.now() - start) / 1000);
      if (seconds > 900) throw new Error("Hunyuan 3D took over 15 minutes. Try again later.");
      state = await fal(job.status_url);
      if (state.error) throw new Error("Hunyuan 3D failed: " + state.error);
      const place = state.queue_position != null ? ` (position ${state.queue_position + 1})` : "";
      setLog(state.status === "IN_QUEUE" ? `Waiting in FAL's queue${place}… ${seconds} s` : `Hunyuan 3D is building the mesh… ${seconds} s (usually 1 to 3 minutes)`);
    }
    const link = modelLink(await fal(job.response_url));
    setLog("Downloading the model…");
    const file = await (await fetch(link)).arrayBuffer(), title = note ? note.slice(0, 50) : "Model from photo";
    await window.showModel(file.slice(0), title);
    setCreateResult({ title, glb: new Uint8Array(file), meta: "Hunyuan 3D on FAL · about 50,000 faces · textured", saved: { photo: true } });
    setLog("Done. Drag to look around; Download saves the .glb.", "ok");
    return true;
  } catch (e) {
    setLog(e instanceof TypeError ? "Couldn't reach FAL (network or browser blocked the request)." : e.message, "error");
    return false;
  } finally { goBtn.disabled = false; }
}

// ---------- What Claude is told ----------
let systemPromise = null;
const systemPrompt = () => (systemPromise ??= reference().then((guide) => `You are a 3D modeller. You write scripts in Whittle, a small language for solid models, and an engine in the person's browser turns your script into a 3D model they can look at from every side. Whittle is not JavaScript or any other language you know: use only what the reference below lists.

Unless a message asks for something else (a plan, or one part of a plan), answer with a title line and one code block, and nothing more:
Title: <2 to 5 words>
\`\`\`whittle
<the whole script>
\`\`\`

What makes a good model:
- People should know what it is at once, from any side. Get the overall proportions right first, then the outline, then the details.
- Use 8 to 30 parts, one for each material or piece, with clear names. Add the small things a real one has: handles, feet, rims, seams, screws, buttons, panels, window frames.
- Use real sizes. For a known building, bridge or vehicle, use its true dimensions, true counts and spacing, and true colours. For something very large, let 1 stand for 10 metres.
- Real things rarely have razor edges. Give boxes a little round, cylinders a bevel, and use lathe, loft, sweep, curve and tubes with changing thickness for shaped pieces.
- Paint every part. Metals: metal 0.8 to 1 and rough 0.2 to 0.4. Wood, paint and plastic: metal 0 and rough 0.4 to 0.8. Glass: alpha 0.3 and rough 0.05. Lamps: glow 2 to 4.
- Stand the model on z = 0, centred near x = 0, y = 0.
- Use group for repeated pieces and keep the number of cuts reasonable, so it builds in a few seconds.

If I send back an error from the engine, answer with the whole corrected script in the same form.

${guide}`).catch((e) => { systemPromise = null; throw e; }));

// ---------- Generation ----------
const promptEl = $("prompt"), goBtn = $("generate"), log = $("genLog"), result = $("genResult");
let convo = [];           // the conversation for the current model, so refinements continue it
let currentScript = "", currentTitle = "", currentGlb = null, currentGetGlb = null;

function setLog(text, kind = "") { log.textContent = text; log.dataset.kind = kind; }
function extract(text) {
  const m = text.match(/```(?:whittle)?\s*\n([\s\S]*?)```/);
  const t = text.match(/^\s*Title:\s*(.+)$/m);
  return { script: m ? m[1].trim() : "", title: t ? t[1].trim().slice(0, 60) : "Untitled design" };
}
async function build(script) {
  const { parts, glb } = await buildModel(script);
  if (!parts.length) throw new Error("The script has no part lines, so there is nothing to show.");
  return { glb, parts: parts.length };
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
// While Claude writes, build the lines that are finished and show them in the viewer.
const live = { text: "", last: "", busy: false, timer: null, frames: 0, gen: 0 };
function finishedLines(text) {
  const code = text.split(/```(?:whittle)?[ \t]*\n/)[1];
  if (code === undefined) return "";
  if (code.includes("```")) return code.split("```")[0];
  // The last let, fn, part or units may still be growing, so leave it out
  const starts = [...code.matchAll(/^(?:let|fn|part|units)\b/gm)];
  return starts.length ? code.slice(0, starts.at(-1).index) : "";
}
function schedulePreview(text) {
  live.text = text;
  if (live.timer || live.busy) return;
  live.timer = setTimeout(async () => {
    live.timer = null;
    const code = finishedLines(live.text), gen = live.gen;
    if (!code.trim() || code === live.last) return;
    live.busy = true; live.last = code;
    try {
      const { parts, glb } = await buildModel(code, { strict: false });
      if (parts.length && gen === live.gen) await window.previewModel(glb.buffer, `Live preview: ${parts.length} part${parts.length > 1 ? "s" : ""} so far`, live.frames++ === 0);
    } catch { /* not buildable yet: keep the last good preview */ }
    live.busy = false;
    if (gen === live.gen && finishedLines(live.text) !== live.last) schedulePreview(live.text);
  }, 350);
}
// A new generation (gen) makes any preview still building drop its result.
function resetPreview() { clearTimeout(live.timer); Object.assign(live, { text: "", last: "", timer: null, frames: 0, gen: live.gen + 1 }); }

async function run(userText) {
  if (!sessionKey) { setLog("Add your Anthropic API key first.", "error"); $("key-claude-tab").click(); keyInput.focus(); return; }
  const client = new Anthropic({ apiKey: sessionKey, dangerouslyAllowBrowser: true });
  goBtn.disabled = true;
  try {
    convo.push({ role: "user", content: userText });
    for (let attempt = 0; attempt <= MAX_FIXES; attempt++) {
      let chars = 0;
      setLog(attempt ? `Claude is fixing the script (try ${attempt + 1})…` : "Claude is designing your model…");
      let streamed = "";
      resetPreview();
      const msg = await ask(client, (d) => {
        chars += d.length; streamed += d;
        setLog(`${attempt ? "Fixing" : "Writing"} the script… ${chars} characters${live.frames ? " · live preview in the viewer" : ""}`);
        if ($("livePreview").checked) schedulePreview(streamed);
      });
      resetPreview();
      if (msg.stop_reason === "refusal") { convo.pop(); throw new Error("Claude declined this request. Try describing a different object."); }
      convo.push({ role: "assistant", content: msg.content });   // passed back unchanged
      const text = msg.content.filter((b) => b.type === "text").map((b) => b.text).join("");
      const { script, title } = extract(text);
      if (!script) { convo.push({ role: "user", content: "I couldn't find a ```whittle code block. Answer in the required form." }); continue; }
      setLog("Building the model…");
      try {
        const out = await build(script);
        await window.showModel(out.glb.slice().buffer, title);
        setCreateResult({ title, script, glb: out.glb, meta: `${out.parts} part${out.parts > 1 ? "s" : ""} · built in your browser`, saved: { script, lang: "whittle" } });
        setLog(`Done: ${out.parts} part${out.parts > 1 ? "s" : ""}, all closed solids.`, "ok");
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

// ---------- Part-by-part generation ----------
// Claude first plans the model as a list of parts (with real sizes and a box for each),
// then writes every part in its own request, so each gets full attention. Each part is
// built and fixed on its own, and the finished parts are joined into one script.
const PART_FIXES = 2, PARALLEL = 3;
const jsonBlock = (text) => { const m = text.match(/```json\s*\n([\s\S]*?)```/) || text.match(/(\{[\s\S]*\})/); return m ? JSON.parse(m[1]) : null; };
const planRequest = (what) => `${what}

Don't write the model yet: plan it so that it can be built one part at a time, as detailed as something a skilled modeller would make by hand.
Reply with a single \`\`\`json block, nothing else:
{"title": "2-5 words", "unit": "what 1 unit means, e.g. 1 = 10 m",
 "header": "Whittle lines every part can use: only let lines with key sizes and fn lines with helpers, no part lines",
 "parts": [{"id": "snake_case_name", "what": "what this part is, its real size, and every detail it needs (counts, spacing, profiles, colours, materials)", "box": [[xmin, ymin, zmin], [xmax, ymax, zmax]]}]}
Use 6 to 14 parts that together make the whole thing, each one coherent assembly (for example "north_tower", "main_cables", "deck_truss"), with boxes that fit together. Z is up and the model rests on z = 0. Keep the header short, with names that say what they hold.`;
const partRequest = (plan, part) => `Plan for "${plan.title}" (${plan.unit}):
\`\`\`json
${JSON.stringify(plan, null, 1)}
\`\`\`

Write only the part "${part.id}": ${part.what}
Make it as detailed and faithful as a hand-made model: model the secondary details, repeated elements at their real count and spacing, true curves, soft edges and real materials. It must sit inside its box ${JSON.stringify(part.box)}.
The shared header runs before your code, so don't repeat it. Start every name you make (let, fn and part) with "${part.id}_", so it can't clash with the other parts. Paint each part line.
Answer with one \`\`\`whittle block and nothing else.`;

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
    if (header) { try { await buildModel(header); } catch (e) { throw new Error("The plan's shared header doesn't run: " + e.message); } }

    // 2. Each part on its own, a few at a time; the viewer fills in as parts finish
    const done = new Array(plan.parts.length).fill(null);
    let finished = 0, failed = [];
    const status = () => setLog(`“${plan.title}”: ${plan.parts.length} parts planned · ${finished} written${failed.length ? ` · ${failed.length} skipped` : ""}${finished < plan.parts.length ? " · Claude is writing the rest…" : ""}`);
    status();
    const showSoFar = async () => {
      const code = [header, ...done.filter(Boolean)].join("\n\n");
      try { const out = await build(code); await window.previewModel(out.glb.slice().buffer, plan.title, finished === 1); } catch {}
    };
    await pool(plan.parts, PARALLEL, async (part, i) => {
      const msgs = [{ role: "user", content: partRequest(plan, part) }];
      for (let attempt = 0; attempt <= PART_FIXES; attempt++) {
        const msg = await ask(client, () => {}, msgs);
        if (msg.stop_reason === "refusal") break;
        msgs.push({ role: "assistant", content: msg.content });
        const code = extract(msg.content.filter((b) => b.type === "text").map((b) => b.text).join("")).script;
        if (!code) { msgs.push({ role: "user", content: "Answer with one ```whittle block." }); continue; }
        try {
          await build((header ? header + "\n\n" : "") + code);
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
    const out = await build(script);
    await window.showModel(out.glb.slice().buffer, plan.title);
    convo = [{ role: "user", content: typeof request === "string" ? request : "Make a 3D model of the object in my pictures." }, { role: "assistant", content: `Title: ${plan.title}\n\`\`\`whittle\n${script}\n\`\`\`` }];
    setCreateResult({ title: plan.title, script, glb: out.glb, meta: `${parts.length} of ${plan.parts.length} planned parts · ${out.parts} pieces · built in your browser`, saved: { script, lang: "whittle" } });
    setLog(`Done: ${parts.length} parts${failed.length ? ` (skipped ${failed.join(", ")}: ${failed.length > 1 ? "they" : "it"} wouldn't build)` : ""}, all closed solids.`, failed.length ? "" : "ok");
  } catch (err) {
    let msg = err?.message || String(err);
    if (err instanceof Anthropic.AuthenticationError) msg = "That API key was rejected. Check it and try again.";
    else if (err instanceof Anthropic.RateLimitError) msg = "Rate limited by the API. Wait a moment and try again.";
    else if (err instanceof Anthropic.APIConnectionError) msg = "Couldn't reach the Anthropic API. Check your connection.";
    else if (err instanceof Anthropic.APIError) msg = `API error ${err.status ?? ""}: ${msg}`;
    setLog(msg, "error");
  } finally { goBtn.disabled = false; }
}

// Shows the finished model's name and buttons, and saves it. City maps use it too (city.js).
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
    meshFromPhoto(first, t).then((ok) => { if (ok) clearBox(); });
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
    if (!convo.length) convo = [{ role: "user", content: "Show me the script of my model." }, { role: "assistant", content: `Title: ${currentTitle}\n\`\`\`whittle\n${currentScript}\n\`\`\`` }];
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
const DB = "3d-designs";
const openDb = (name, make) => new Promise((yes, no) => {
  const q = indexedDB.open(name, 1);
  q.onupgradeneeded = () => (make ? q.result.createObjectStore("glb") : q.transaction.abort());   // don't create the old one
  q.onsuccess = () => yes(q.result); q.onerror = () => no(q.error);
});
async function idbDo(mode, work, name = DB) {
  const db = await openDb(name, name === DB);
  try {
    return await new Promise((yes, no) => {
      const change = db.transaction("glb", mode), q = work(change.objectStore("glb"));
      change.oncomplete = () => yes(q.result); change.onerror = change.onabort = () => no(change.error);
    });
  } finally { db.close(); }
}
const glbPut = (id, bytes) => idbDo("readwrite", (s) => s.put(bytes, String(id))).catch(() => {});
const glbGet = async (id) => {
  const read = (name) => idbDo("readonly", (s) => s.get(String(id)), name).catch(() => null);
  return (await read(DB)) || read(OLD_NAME);
};
const glbDel = (id) => { for (const name of [DB, OLD_NAME]) idbDo("readwrite", (s) => s.delete(String(id)), name).catch(() => {}); };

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
    setCreateResult({ title: c.title, script: c.lang === "whittle" ? c.script : "", glb: new Uint8Array(stored), meta: c.meta || "Saved model", save: false });
    setLog(`Reopened “${c.title}” from this browser.`, "ok");
    return;
  }
  // Saved before files were kept: rebuild it once and keep the file this time.
  if (c.city) { setLog(`“${c.title}” was saved without its 3D file, so it's downloaded again once…`); window.buildCity({ ...c.city, save: false }); return; }
  if (c.lang !== "whittle") { setLog(`“${c.title}” was made with the site's earlier engine and saved without its 3D file, so it can't be opened any more. Describe it again to make a new one.`, "error"); return; }
  try {
    const out = await build(c.script);
    await window.showModel(out.glb.slice().buffer, c.title);
    setCreateResult({ title: c.title, script: c.script, glb: out.glb, meta: `${out.parts} part${out.parts > 1 ? "s" : ""} · built in your browser`, save: false });
    glbPut(c.id, out.glb.slice().buffer);
    setLog(`Reopened “${c.title}”.`, "ok");
  } catch (err) { setLog("Couldn't reopen that design: " + err.message, "error"); }
});
renderSaved();
