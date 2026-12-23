/* A 404 page you can play with (shared by Hammad Ashraf's sites). <canvas data-mode="scope|tdr|voice|cube"> draws in the site's
   accent colour and answers the pointer; under reduced motion it draws once and stays still. */
(() => {
  const cv = document.querySelector("canvas[data-mode]");
  if (!cv) return;
  const mode = cv.dataset.mode, still = matchMedia("(prefers-reduced-motion: reduce)").matches, cx = cv.getContext("2d");
  const css = getComputedStyle(document.documentElement);
  const col = (n, f) => css.getPropertyValue(n).trim() || f;
  const ink = col("--color-accent", "#e8a33a"), rule = col("--color-rule", "#444"), muted = col("--color-muted", "#888");
  let W = 0, H = 0, px = -1, py = -1, speed = 0, lx = 0, ly = 0, t = 0;
  const size = () => { const r = cv.getBoundingClientRect(), d = devicePixelRatio || 1; W = r.width; H = r.height; cv.width = W * d; cv.height = H * d; cx.setTransform(d, 0, 0, d, 0, 0); };
  const move = (e) => { const r = cv.getBoundingClientRect(); px = e.clientX - r.left; py = e.clientY - r.top; speed = Math.min(1, speed + Math.hypot(px - lx, py - ly) / 60); lx = px; ly = py; };
  cv.addEventListener("pointermove", move); cv.addEventListener("pointerdown", move);
  cv.addEventListener("pointerleave", () => { px = -1; });
  addEventListener("resize", size); size();

  const grid = () => {
    cx.strokeStyle = rule; cx.lineWidth = 1; cx.beginPath();
    for (let i = 1; i < 10; i++) { const x = (W * i) / 10; cx.moveTo(x, 0); cx.lineTo(x, H); }
    for (let i = 1; i < 8; i++) { const y = (H * i) / 8; cx.moveTo(0, y); cx.lineTo(W, y); }
    cx.stroke();
  };
  const trace = (f) => { cx.strokeStyle = ink; cx.lineWidth = 2; cx.lineJoin = "round"; cx.beginPath(); for (let x = 0; x <= W; x += 2) { const y = f(x); x ? cx.lineTo(x, y) : cx.moveTo(x, y); } cx.stroke(); };
  const near = (x, w) => (px < 0 ? 0 : Math.exp(-(((x - px) / w) ** 2)));

  const draw = {
    // a flat line with a little noise; probing it with the pointer brings up a signal there
    scope() { grid(); trace((x) => H / 2 + Math.sin(x * 0.11 + t * 6) * (2 + 46 * near(x, 70)) * (0.4 + 0.6 * Math.sin(x * 0.013 + t)) + Math.sin(x * 1.7 + t * 40) * 1.2); },
    // a time-domain reflection: the step comes back from an open end wherever the pointer is
    tdr() { grid(); const end = px < 0 ? W * 0.62 + Math.sin(t) * W * 0.05 : px; trace((x) => { const s = (u) => 1 / (1 + Math.exp(-u)); return H * 0.72 - H * 0.24 * s((x - W * 0.12) / 5) - H * 0.24 * s((x - end) / 6) + Math.sin(x * 0.3 + t * 9) * 0.8; }); cx.fillStyle = muted; cx.font = "12px ui-monospace, monospace"; cx.fillText("open at " + Math.round((end / W) * 404) + " m", Math.min(end + 8, W - 110), H * 0.2); },
    // a voice waveform that wakes up as the pointer moves, like someone starting to speak
    voice() { const a = 4 + speed * H * 0.36; cx.fillStyle = ink; const n = Math.floor(W / 7); for (let i = 0; i < n; i++) { const x = i * 7 + 2, k = Math.abs(Math.sin(i * 0.7 + t * 5) * Math.sin(i * 0.13 - t * 2)), h = 3 + a * k * (0.3 + near(x, 120) * 0.7 + 0.3); cx.fillRect(x, H / 2 - h / 2, 3, h); } },
    // a wireframe cube that turns toward the pointer
    cube() {
      const ry = (px < 0 ? t * 0.6 : (px / W - 0.5) * 3) , rx = (py < 0 ? 0.5 + Math.sin(t * 0.5) * 0.2 : (py / H - 0.5) * 2), s = Math.min(W, H) * 0.26;
      const P = [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => [x, y, z])));
      const pr = ([x, y, z]) => { const x1 = x * Math.cos(ry) + z * Math.sin(ry), z1 = -x * Math.sin(ry) + z * Math.cos(ry), y1 = y * Math.cos(rx) - z1 * Math.sin(rx), z2 = y * Math.sin(rx) + z1 * Math.cos(rx), k = 3.4 / (4.4 + z2); return [W / 2 + x1 * s * k, H / 2 + y1 * s * k]; };
      cx.strokeStyle = ink; cx.lineWidth = 1.6; cx.beginPath();
      P.forEach((a, i) => P.forEach((b, j) => { if (j > i && a.filter((v, k) => v !== b[k]).length === 1) { const p = pr(a), q = pr(b); cx.moveTo(...p); cx.lineTo(...q); } }));
      cx.stroke();
    },
  }[mode];
  const frame = () => { cx.clearRect(0, 0, W, H); draw(); };
  if (still) { frame(); addEventListener("resize", frame); return; }
  const loop = () => { t += 1 / 60; speed *= 0.95; frame(); requestAnimationFrame(loop); };
  loop();
})();
