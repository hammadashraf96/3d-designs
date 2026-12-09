// Video to 3D.
// 1) Quick: pick sharp frames from a video in the browser (like city3d-skill's
//    extract_frames.py: two candidates per slot, keep the sharper), then Claude
//    looks at them and writes a Sculta model. An interpretation, not a scan.
// 2) Accurate: real photogrammetry (COLMAP + OpenMVS) runs on the user's own
//    computer with city3d-skill's scripts; the result can be opened here.

const $ = (id) => document.getElementById(id);
const FRAMES = 8, MAX_SIDE = 1024;
let frames = [];          // [{ data: base64 jpeg, url }]
let videoName = "clip.mp4", photoMode = false;

const status = (t, k = "") => { $("vidStatus").textContent = t; $("vidStatus").dataset.kind = k; };
const seek = (v, t) => new Promise((res, rej) => {
  const done = () => { v.removeEventListener("seeked", done); res(); };
  v.addEventListener("seeked", done); v.onerror = () => rej(new Error("This browser can't decode the video. Try an MP4 (H.264)."));
  v.currentTime = Math.min(t, Math.max(0, v.duration - 0.05));
});
// Variance of the Laplacian on a small grey copy: higher = sharper.
function sharpness(v, probe) {
  const w = probe.width = 160, h = probe.height = Math.max(1, Math.round(160 * v.videoHeight / v.videoWidth));
  const c = probe.getContext("2d", { willReadFrequently: true });
  c.drawImage(v, 0, 0, w, h);
  const d = c.getImageData(0, 0, w, h).data, g = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  let sum = 0, sq = 0, n = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x, l = g[i - 1] + g[i + 1] + g[i - w] + g[i + w] - 4 * g[i];
    sum += l; sq += l * l; n++;
  }
  return n ? sq / n - (sum / n) ** 2 : 0;
}
function grab(v) {
  const k = Math.min(1, MAX_SIDE / Math.max(v.videoWidth, v.videoHeight));
  const c = document.createElement("canvas");
  c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
  c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
  const url = c.toDataURL("image/jpeg", 0.85);
  return { url, data: url.slice(url.indexOf(",") + 1) };
}

async function extract(file) {
  frames = []; renderFrames(); $("vidClaude").disabled = true;
  videoName = file.name.replace(/[^\w.\-]+/g, "_") || "clip.mp4";
  renderCommands();
  const v = document.createElement("video");
  v.muted = true; v.playsInline = true; v.preload = "auto";
  v.src = URL.createObjectURL(file);
  try {
    await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error("This browser can't open that video. Try an MP4 (H.264).")); });
    const dur = v.duration;
    if (!isFinite(dur) || dur <= 0) throw new Error("Couldn't read the video's length.");
    const probe = document.createElement("canvas");
    for (let i = 0; i < FRAMES; i++) {
      status(`Picking sharp frames… ${i + 1} of ${FRAMES}`);
      const t = dur * (i + 0.5) / FRAMES, alt = Math.min(dur - 0.05, t + Math.min(0.2, dur / FRAMES / 3));
      await seek(v, t); const s1 = sharpness(v, probe); const f1 = grab(v);
      await seek(v, alt); const s2 = sharpness(v, probe);
      frames.push(s2 > s1 ? grab(v) : f1);
      renderFrames();
    }
    status(`${frames.length} frames from a ${dur.toFixed(1)} s clip. Untick any that don't show the object, then press “Model it with Claude”.`, "ok");
    $("vidClaude").disabled = false;
  } catch (e) { status(e.message, "error"); }
  finally { URL.revokeObjectURL(v.src); }
}
function renderFrames() {
  $("vidFrames").innerHTML = frames.map((f, i) => `<label class="frame"><img src="${f.url}" alt="Frame ${i + 1}"><input type="checkbox" checked data-i="${i}" aria-label="Use frame ${i + 1}"></label>`).join("");
}
// Photos: each picked image (up to 8) is scaled down and used as a frame.
async function loadPhotos(files) {
  photoMode = true; frames = []; renderFrames(); $("vidClaude").disabled = true; renderCommands();
  const list = [...files].filter((f) => f.type.startsWith("image/")).slice(0, FRAMES);
  for (const [i, f] of list.entries()) {
    status(`Reading photo ${i + 1} of ${list.length}…`);
    try {
      const bmp = await createImageBitmap(f);
      const k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
      const c = document.createElement("canvas");
      c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
      c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
      const url = c.toDataURL("image/jpeg", 0.85);
      frames.push({ url, data: url.slice(url.indexOf(",") + 1) });
      renderFrames();
    } catch { status(`Couldn't read ${f.name}; skipped it.`, "error"); }
  }
  if (!frames.length) { status("None of those files could be read as a photo (JPEG, PNG or WebP work).", "error"); return; }
  const extra = files.length > FRAMES ? ` (the first ${FRAMES} of ${files.length})` : "";
  status(`${frames.length} photo${frames.length > 1 ? "s" : ""}${extra}. Press “Model it with Claude”. Several angles of the same object give a better model.`, "ok");
  $("vidClaude").disabled = false;
}
function renderCommands() {
  const stem = videoName.replace(/\.[^.]+$/, "");
  if (photoMode) {
    $("vidCmds").textContent =
`# On your computer, with city3d-skill (github.com/ildargiv/city3d-skill),
# COLMAP and OpenMVS installed. Check what's missing first:
python3 skills/city-3d/scripts/doctor.py

# 1. Put your photos (30+ overlapping shots, walking around the object)
#    in one folder, e.g. photos/my-object/

# 2. Camera poses: check how many photos registered
python3 skills/city-3d/scripts/photogrammetry.py photos/my-object --work work/my-object --stage sparse

# 3. Dense mesh with texture (slow on CPU)
python3 skills/city-3d/scripts/photogrammetry.py photos/my-object --work work/my-object --stage mesh
# Result: work/my-object/mvs/scene_textured.obj  (open it with the button below)

# Only one photo? A rough relief from a depth network (a guess, not a measurement):
python3 skills/city-3d/scripts/depth_relief.py photo.jpg --out depth/
# Result: depth/photo_relief.obj`;
    return;
  }
  $("vidCmds").textContent =
`# On your computer, with city3d-skill (github.com/ildargiv/city3d-skill),
# ffmpeg, COLMAP and OpenMVS installed. Check what's missing first:
python3 skills/city-3d/scripts/doctor.py

# 1. Cut the video into sharp frames (3 per second)
python3 skills/city-3d/scripts/extract_frames.py ${videoName} --fps 3 --out frames/

# 2. Camera poses: check how many frames registered
python3 skills/city-3d/scripts/photogrammetry.py frames/${stem} --work work/${stem} --stage sparse

# 3. Dense mesh with texture (slow on CPU)
python3 skills/city-3d/scripts/photogrammetry.py frames/${stem} --work work/${stem} --stage mesh
# Result: work/${stem}/mvs/scene_textured.obj  (open it with the button below;
# for colours, convert it to .glb in Blender first)`;
}

$("vidFile").addEventListener("change", (e) => {
  const files = [...e.target.files];
  if (!files.length) return;
  if (files[0].type.startsWith("video/")) { photoMode = false; extract(files[0]); }
  else loadPhotos(files);
  e.target.value = "";
});
$("vidClaude").addEventListener("click", () => {
  const use = [...document.querySelectorAll("#vidFrames input:checked")].map((c) => frames[+c.dataset.i]).filter(Boolean);
  if (!use.length) { status("Tick at least one frame.", "error"); return; }
  const note = $("vidNote").value.trim();
  const content = [
    ...use.map((f) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: f.data } })),
    { type: "text", text: `These are ${use.length} ${photoMode ? (use.length > 1 ? "photos of one object" : "photo of an object") : "frames from a video that moves around one object"}${note ? ` (the person says: “${note}”)` : ""}. Work out what the main object is, its proportions, parts and colours from all the frames together, and make a 3D model of it.` },
  ];
  window.generateFromContent?.(content);
});
$("vidCopy").addEventListener("click", async (e) => {
  try { await navigator.clipboard.writeText($("vidCmds").textContent); e.target.textContent = "Copied"; } catch { e.target.textContent = "Copy failed"; }
  setTimeout(() => (e.target.textContent = "Copy commands"), 1500);
});

// Open a scan made on the user's computer (.glb, .gltf or .obj).
const loaded = {};
const script = (src) => (loaded[src] ??= new Promise((res, rej) => { const s = Object.assign(document.createElement("script"), { src }); s.onload = res; s.onerror = () => rej(new Error("Couldn't load " + src)); document.head.append(s); }));
$("scanFile").addEventListener("change", async (e) => {
  const f = e.target.files[0]; if (!f) return;
  const ext = f.name.split(".").pop().toLowerCase();
  status(`Opening ${f.name}…`);
  try {
    if (ext === "glb" || ext === "gltf") {
      await window.showModel(await f.arrayBuffer(), f.name);
    } else if (ext === "obj") {
      await script("https://cdn.jsdelivr.net/npm/three@0.147.0/examples/js/loaders/OBJLoader.js");
      const obj = new THREE.OBJLoader().parse(await f.text());
      obj.traverse((o) => { if (o.isMesh) o.material = new THREE.MeshStandardMaterial({ color: 0xc9c3b8, roughness: 0.85 }); });
      window.showObject(obj, f.name);
    } else throw new Error("Open a .glb, .gltf or .obj file.");
    status(`Showing ${f.name} in the viewer.`, "ok");
  } catch (err) { status("Couldn't open that file: " + (err.message || err), "error"); }
  e.target.value = "";
});
renderCommands();
