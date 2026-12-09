// Attachments for the Create box: photos, video, camera shots and scans.
// - Photos are scaled down and attached as pictures.
// - A video is cut into its sharpest frames (like city3d-skill's extract_frames.py:
//   two candidates per slot, keep the sharper) and those frames are attached.
// - A .glb/.gltf/.obj scan opens in the viewer straight away.
// Pictures go to Claude only when the message is sent (create.js reads them here).
// For measured geometry, the panel below the box gives city3d-skill's photogrammetry commands.

const $ = (id) => document.getElementById(id);
const MAX = 8, VIDEO_FRAMES = 8, MAX_SIDE = 1024;
let items = [];            // [{ id, url, data, tag }]
let pending = 0;           // videos/photos still being read
let lastKind = "video", videoName = "clip.mp4", nextId = 1;

const status = (t, k = "") => { const el = $("genLog"); el.textContent = t; el.dataset.kind = k; };

// ---------- the attachment strip ----------
function render() {
  const busy = pending ? `<div class="att busy">Reading…</div>` : "";
  $("engineWrap").hidden = !items.length;
  $("attachments").innerHTML = items.map((a) => `<div class="att"><img src="${a.url}" alt="${a.tag === "video" ? "Video frame" : "Photo"}">${a.tag ? `<span class="tag">${a.tag}</span>` : ""}<button class="x" type="button" data-rm="${a.id}" aria-label="Remove this picture">×</button></div>`).join("") + busy;
}
$("attachments").addEventListener("click", (e) => {
  const b = e.target.closest("[data-rm]");
  if (b) { items = items.filter((a) => String(a.id) !== b.dataset.rm); render(); $("prompt").focus(); }
});
function add(pic, tag) {
  if (items.length >= MAX) return false;
  items.push({ id: nextId++, ...pic, tag });
  render();
  return true;
}
window.attachments = {
  get: () => items.slice(),
  busy: () => pending > 0,
  clear: () => { items = []; render(); },
};

// ---------- video → sharp frames ----------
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
function toJpeg(source, w, h) {
  const k = Math.min(1, MAX_SIDE / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  c.getContext("2d").drawImage(source, 0, 0, c.width, c.height);
  const url = c.toDataURL("image/jpeg", 0.85);
  return { url, data: url.slice(url.indexOf(",") + 1) };
}
async function addVideo(file) {
  lastKind = "video"; videoName = file.name.replace(/[^\w.\-]+/g, "_") || "clip.mp4"; renderCommands();
  const room = MAX - items.length;
  if (room <= 0) { status(`There are already ${MAX} pictures attached. Remove some to add a video.`, "error"); return; }
  const v = document.createElement("video");
  v.muted = true; v.playsInline = true; v.preload = "auto";
  v.src = URL.createObjectURL(file);
  pending++; render();
  try {
    await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error("This browser can't open that video. Try an MP4 (H.264).")); });
    // MediaRecorder WebM files report an Infinite duration until the browser seeks to the end.
    if (!isFinite(v.duration)) await new Promise((res) => { const t = setTimeout(res, 4000); v.ontimeupdate = () => { if (isFinite(v.duration)) { clearTimeout(t); v.ontimeupdate = null; res(); } }; v.currentTime = 1e9; });
    const dur = v.duration;
    if (!isFinite(dur) || dur <= 0) throw new Error("Couldn't read the video's length.");
    const n = Math.min(VIDEO_FRAMES, room), probe = document.createElement("canvas");
    for (let i = 0; i < n; i++) {
      status(`Picking the sharpest frames from the video… ${i + 1} of ${n}`);
      const t = dur * (i + 0.5) / n, alt = Math.min(dur - 0.05, t + Math.min(0.2, dur / n / 3));
      await seek(v, t); const s1 = sharpness(v, probe); const f1 = toJpeg(v, v.videoWidth, v.videoHeight);
      await seek(v, alt); const s2 = sharpness(v, probe);
      add(s2 > s1 ? toJpeg(v, v.videoWidth, v.videoHeight) : f1, "video");
    }
    status(`Attached ${n} frames from a ${dur.toFixed(1)} s video. Remove any that don't show the object, add a note if you like, and send.`, "ok");
  } catch (e) { status(e.message, "error"); }
  finally { pending--; render(); URL.revokeObjectURL(v.src); }
}
async function addPhotos(files) {
  lastKind = "photos"; renderCommands();
  let added = 0, skipped = 0;
  pending++; render();
  for (const f of files) {
    if (items.length >= MAX) { skipped++; continue; }
    try { const bmp = await createImageBitmap(f); add(toJpeg(bmp, bmp.width, bmp.height), ""); added++; }
    catch { status(`Couldn't read ${f.name || "that picture"}; skipped it.`, "error"); }
  }
  pending--; render();
  if (added) status(`Attached ${added} photo${added > 1 ? "s" : ""}${skipped ? `. ${skipped} more didn't fit (up to ${MAX} pictures per message)` : ""}. Add a note if you like, and send.`, "ok");
}

// ---------- scans open straight in the viewer ----------
const loaded = {};
const script = (src) => (loaded[src] ??= new Promise((res, rej) => { const s = Object.assign(document.createElement("script"), { src }); s.onload = res; s.onerror = () => rej(new Error("Couldn't load " + src)); document.head.append(s); }));
async function openScan(f) {
  const ext = f.name.split(".").pop().toLowerCase();
  status(`Opening ${f.name}…`);
  try {
    if (ext === "glb" || ext === "gltf") await window.showModel(await f.arrayBuffer(), f.name);
    else {
      await script("https://cdn.jsdelivr.net/npm/three@0.147.0/examples/js/loaders/OBJLoader.js");
      const obj = new THREE.OBJLoader().parse(await f.text());
      obj.traverse((o) => { if (o.isMesh) o.material = new THREE.MeshStandardMaterial({ color: 0xc9c3b8, roughness: 0.85 }); });
      window.showObject(obj, f.name);
    }
    status(`Showing ${f.name} in the viewer.`, "ok");
  } catch (err) { status("Couldn't open that file: " + (err.message || err), "error"); }
}

// One entry point for chosen, pasted, dropped and camera files.
const isScan = (f) => /\.(glb|gltf|obj)$/i.test(f.name || "");
const isVideo = (f) => /^video\//.test(f.type);
const isImage = (f) => /^image\//.test(f.type);
function takeMedia(files) {
  files = [...files];
  const scan = files.find(isScan), videos = files.filter(isVideo), images = files.filter(isImage);
  if (scan) openScan(scan);
  if (images.length) addPhotos(images);
  for (const v of videos) addVideo(v);
  if (!scan && !videos.length && !images.length && files.length) status("Attach photos, a video, or a .glb/.obj scan.", "error");
  $("prompt").focus();
  return !!(scan || videos.length || images.length);
}
window.takeMedia = takeMedia;
$("attachFile").addEventListener("change", (e) => { takeMedia(e.target.files); e.target.value = ""; });
$("scanFile").addEventListener("change", (e) => { const f = e.target.files[0]; e.target.value = ""; if (f) openScan(f); });

// ---------- paste and drop ----------
// Pictures can arrive as files, as clipboard items, or (copied from a web page) only as
// HTML with an <img> in it. Read all of them; links are fetched when the site allows it.
function clipFiles(dt) {
  const files = [...(dt?.files || [])];
  if (!files.length) for (const it of dt?.items || []) if (it.kind === "file") { const f = it.getAsFile(); if (f) files.push(f); }
  return files;
}
function clipImageUrl(dt) {
  const html = dt?.getData("text/html");
  if (html) { const img = new DOMParser().parseFromString(html, "text/html").querySelector("img[src]"); if (img) return img.getAttribute("src"); }
  const text = (dt?.getData("text/uri-list") || "").trim();
  return /^(data:image\/|https?:\/\/\S+\.(png|jpe?g|webp|gif|avif)(\?\S*)?$)/i.test(text) ? text : "";
}
async function fileFromUrl(url) {
  const r = await fetch(url, { mode: "cors" });
  if (!r.ok) throw new Error(String(r.status));
  const b = await r.blob();
  if (!b.type.startsWith("image/")) throw new Error("not an image");
  return new File([b], "pasted." + (b.type.split("/")[1] || "png"), { type: b.type });
}
const BLOCKED = "That website won't let other pages use its picture. Right-click it, choose “Copy image”, and paste again, or save it and attach the file.";
async function takeTransfer(dt) {
  const files = clipFiles(dt);
  if (files.length) return takeMedia(files);
  const url = clipImageUrl(dt);
  if (!url) return false;
  status("Getting the picture…");
  try { return takeMedia([await fileFromUrl(url)]); } catch { status(BLOCKED, "error"); return true; }
}
const htmlOnly = (html) => ({ getData: (t) => (t === "text/html" ? html : ""), files: [], items: [] });
// Like Claude's chat box: pictures pasted anywhere (the text box included) are attached;
// plain text pasted into a text field stays text.
document.addEventListener("paste", (e) => {
  const dt = e.clipboardData;
  const hasFiles = clipFiles(dt).length > 0;
  const html = dt?.getData("text/html") || "";
  const htmlHasImg = /<img\s/i.test(html);
  if (!hasFiles && !htmlHasImg) return;                       // ordinary text paste
  if (!hasFiles && e.target.closest?.("input, textarea") && dt.getData("text/plain").trim()) {
    takeTransfer(htmlOnly(html));                              // web content: keep its text, attach its picture
    return;
  }
  e.preventDefault();
  takeTransfer(dt);
});
const box = $("genForm");
let dragDepth = 0;
box.addEventListener("dragenter", (e) => { e.preventDefault(); dragDepth++; box.classList.add("dragging"); });
box.addEventListener("dragover", (e) => e.preventDefault());
box.addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; box.classList.remove("dragging"); } });
box.addEventListener("drop", (e) => { e.preventDefault(); dragDepth = 0; box.classList.remove("dragging"); takeTransfer(e.dataTransfer); });

// The Paste button reads the clipboard directly (Chrome and Edge allow pictures; other
// browsers may refuse, and then Ctrl+V / Cmd+V in the box still works).
$("pasteBtn").addEventListener("click", async () => {
  try {
    const files = [];
    let html = "";
    for (const it of await navigator.clipboard.read()) {
      const type = it.types.find((t) => t.startsWith("image/") || t.startsWith("video/"));
      if (type) { const b = await it.getType(type); files.push(new File([b], `pasted.${type.split("/")[1]}`, { type })); }
      else if (it.types.includes("text/html")) html = await (await it.getType("text/html")).text();
    }
    const got = files.length ? takeMedia(files) : await takeTransfer(htmlOnly(html));
    if (!got) status("There's no picture on the clipboard. Copy one first, or press Ctrl+V (Cmd+V on a Mac) in the box.", "error");
  } catch {
    status("This browser won't let the button read the clipboard. Click in the box and press Ctrl+V (Cmd+V on a Mac) instead.", "error");
    $("prompt").focus();
  }
});

// ---------- photogrammetry commands (city3d-skill) ----------
function renderCommands() {
  const stem = videoName.replace(/\.[^.]+$/, "");
  $("vidCmds").textContent = lastKind === "photos" ?
`# On your computer, with city3d-skill (github.com/ildargiv/city3d-skill),
# COLMAP and OpenMVS installed. Check what's missing first:
python3 skills/city-3d/scripts/doctor.py

# 1. Put your photos (30+ overlapping shots, walking around the object)
#    in one folder, e.g. photos/my-object/

# 2. Camera poses: check how many photos registered
python3 skills/city-3d/scripts/photogrammetry.py photos/my-object --work work/my-object --stage sparse

# 3. Dense mesh with texture (slow on CPU)
python3 skills/city-3d/scripts/photogrammetry.py photos/my-object --work work/my-object --stage mesh
# Result: work/my-object/mvs/scene_textured.obj

# Only one photo? A rough relief from a depth network (a guess, not a measurement):
python3 skills/city-3d/scripts/depth_relief.py photo.jpg --out depth/
# Result: depth/photo_relief.obj` :
`# On your computer, with city3d-skill (github.com/ildargiv/city3d-skill),
# ffmpeg, COLMAP and OpenMVS installed. Check what's missing first:
python3 skills/city-3d/scripts/doctor.py

# 1. Cut the video into sharp frames (3 per second)
python3 skills/city-3d/scripts/extract_frames.py ${videoName} --fps 3 --out frames/

# 2. Camera poses: check how many frames registered
python3 skills/city-3d/scripts/photogrammetry.py frames/${stem} --work work/${stem} --stage sparse

# 3. Dense mesh with texture (slow on CPU)
python3 skills/city-3d/scripts/photogrammetry.py frames/${stem} --work work/${stem} --stage mesh
# Result: work/${stem}/mvs/scene_textured.obj  (for colours, convert it to .glb in Blender)`;
}
$("vidCopy").addEventListener("click", async (e) => {
  try { await navigator.clipboard.writeText($("vidCmds").textContent); e.target.textContent = "Copied"; } catch { e.target.textContent = "Copy failed"; }
  setTimeout(() => (e.target.textContent = "Copy commands"), 1500);
});
renderCommands();
