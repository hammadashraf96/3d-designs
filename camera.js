// Use the device camera: take up to 8 photos, or record a short walk-around video.
// Either goes to the same "Model it with Claude" flow as chosen or pasted files.
const $ = (id) => document.getElementById(id);
const MAX_PHOTOS = 8, MAX_SECONDS = 30;
const dlg = $("camDialog"), view = $("camView");
let stream = null, facing = "environment", shots = [], rec = null, chunks = [], timer = null, started = 0;

const say = (t, k = "") => { $("camStatus").textContent = t; $("camStatus").dataset.kind = k; };
function stop() {
  if (rec && rec.state !== "inactive") rec.stop();
  stream?.getTracks().forEach((t) => t.stop());
  stream = null; view.srcObject = null; clearInterval(timer);
}
async function start() {
  stop();
  if (!navigator.mediaDevices?.getUserMedia) { say("This browser has no camera access. Use “Choose photos or a video” instead.", "error"); return; }
  say("Asking for the camera…");
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
    view.srcObject = stream;
    await view.play().catch(() => {});
    const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
    $("camFlip").hidden = cams.length < 2;
    $("camShot").disabled = $("camRec").disabled = false;
    say("Take photos from several sides, or record a slow walk around the object.");
  } catch (e) {
    $("camShot").disabled = $("camRec").disabled = true;
    say(e.name === "NotAllowedError" ? "Camera permission was refused. Allow it in the browser's address bar and try again."
      : e.name === "NotFoundError" ? "No camera was found on this device." : "Couldn't start the camera: " + e.message, "error");
  }
}
function renderShots() {
  $("camShots").innerHTML = shots.map((s, i) => `<img src="${s.url}" alt="Photo ${i + 1}">`).join("");
  $("camDone").disabled = !shots.length;
  $("camDone").textContent = shots.length ? `Use ${shots.length} photo${shots.length > 1 ? "s" : ""}` : "Use photos";
}

$("camOpen").addEventListener("click", () => { shots = []; renderShots(); dlg.showModal(); start(); });
$("camFlip").addEventListener("click", () => { facing = facing === "environment" ? "user" : "environment"; start(); });
$("camShot").addEventListener("click", () => {
  if (!stream || !view.videoWidth) return;
  if (shots.length >= MAX_PHOTOS) { say(`That's ${MAX_PHOTOS} photos, the most Claude gets. Press “Use ${MAX_PHOTOS} photos”.`); return; }
  const c = document.createElement("canvas");
  c.width = view.videoWidth; c.height = view.videoHeight;
  c.getContext("2d").drawImage(view, 0, 0);
  c.toBlob((b) => {
    shots.push({ url: URL.createObjectURL(b), file: new File([b], `camera-${shots.length + 1}.jpg`, { type: "image/jpeg" }) });
    renderShots();
    say(`${shots.length} of ${MAX_PHOTOS} photos. Move to another side and take the next.`);
  }, "image/jpeg", 0.9);
});
$("camRec").addEventListener("click", () => {
  if (rec && rec.state === "recording") { rec.stop(); return; }
  if (!stream || typeof MediaRecorder === "undefined") { say("This browser can't record video here. Take photos instead.", "error"); return; }
  const type = ["video/mp4", "video/webm;codecs=vp9", "video/webm"].find((t) => MediaRecorder.isTypeSupported(t)) || "";
  chunks = [];
  rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.onstop = () => {
    clearInterval(timer);
    $("camRec").textContent = "Record video"; $("camRec").setAttribute("aria-pressed", "false"); $("camShot").disabled = false;
    if (!chunks.length) { say("Nothing was recorded.", "error"); return; }
    const mime = rec.mimeType || "video/webm";
    const file = new File(chunks, `camera.${mime.includes("mp4") ? "mp4" : "webm"}`, { type: mime.split(";")[0] });
    stop(); dlg.close();
    window.takeMedia?.([file]);
    document.getElementById("create").scrollIntoView({ block: "start" });
  };
  rec.start(250); started = Date.now();
  $("camRec").textContent = "Stop recording"; $("camRec").setAttribute("aria-pressed", "true"); $("camShot").disabled = true;
  timer = setInterval(() => {
    const s = Math.round((Date.now() - started) / 1000);
    say(`Recording… ${s} s. Walk slowly around the object.`);
    if (s >= MAX_SECONDS) rec.stop();
  }, 500);
});
$("camDone").addEventListener("click", () => {
  const files = shots.map((s) => s.file);
  stop(); dlg.close();
  window.takeMedia?.(files);
  document.getElementById("create").scrollIntoView({ block: "start" });
});
// Closing the camera cancels a recording instead of using it.
function cancel() { if (rec) rec.onstop = null; clearInterval(timer); $("camRec").textContent = "Record video"; $("camRec").setAttribute("aria-pressed", "false"); stop(); }
$("camClose").addEventListener("click", () => dlg.close());
dlg.addEventListener("close", cancel);
