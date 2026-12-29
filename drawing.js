// Line drawings in 3D, on a canvas. Copyright © 2026 Hammad Ashraf. All rights reserved.
//
// A figure is a function that returns flat faces for one moment. Each face is turned, put into
// perspective and painted from the farthest to the nearest, so near faces cover far ones.
// Colours come from CSS variables on the element: --draw-fill, --draw-line, --draw-soft, --draw-mark.
const still = matchMedia("(prefers-reduced-motion: reduce)");

function stage(el, { label, figure, keys }) {
  const canvas = document.createElement("canvas"), pen = canvas.getContext("2d");
  canvas.setAttribute("role", "img"); canvas.setAttribute("aria-label", label);
  canvas.tabIndex = keys ? 0 : -1;
  canvas.style.cssText = "display:block;width:100%;height:100%;touch-action:pan-y";
  el.replaceChildren(canvas);
  const state = { x: 0, y: 0, over: false, key: null, time: 0 };
  let wide = 1, high = 1, last = 0, asked = 0, visible = true;

  const size = () => {
    const box = el.getBoundingClientRect(), dots = Math.min(devicePixelRatio || 1, 2);
    wide = box.width || 1; high = box.height || 1;
    canvas.width = wide * dots; canvas.height = high * dots; pen.setTransform(dots, 0, 0, dots, 0, 0); ask();
  };
  const paint = (now) => {
    asked = 0;
    const step = Math.min(0.05, (now - last) / 1000 || 0.016); last = now;
    state.time += step;
    const css = getComputedStyle(el), colour = (n, f) => css.getPropertyValue(n).trim() || f;
    const inks = { fill: colour("--draw-fill", "#111"), line: colour("--draw-line", "#eee"), soft: colour("--draw-soft", "#777"), mark: colour("--draw-mark", "#fd3") };
    const { faces, turn, tilt, distance, scale, moving, lift = 0 } = figure(state, still.matches ? 1 : step);
    const ct = Math.cos(turn), st = Math.sin(turn), cl = Math.cos(tilt), sl = Math.sin(tilt), unit = Math.min(wide, high * 1.25) * scale;
    const view = ([x, y, z]) => { const a = x * ct - y * st, b = x * st + y * ct; return [a, z * cl - b * sl, b * cl + z * sl]; };
    const flat = ([x, y, d]) => { const k = distance / (distance + d); return [wide / 2 + x * unit * k, high / 2 - (y + lift) * unit * k]; };
    const ready = faces.map((f) => {
      const seen = f.at.map(view);
      return { f, pts: seen.map(flat), far: f.order ?? seen.reduce((s, p) => s + p[2], 0) / seen.length, marks: (f.marks || []).map((m) => m.map((p) => flat(view(p)))) };
    }).filter(({ f, pts }) => {
      if (f.open) return true;
      let area = 0; pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; area += p[0] * q[1] - q[0] * p[1]; });
      return area < 0;
    }).sort((a, b) => b.far - a.far);
    pen.clearRect(0, 0, wide, high); pen.lineJoin = pen.lineCap = "round";
    const trace = (pts, close) => { pen.beginPath(); pts.forEach((p, i) => (i ? pen.lineTo(...p) : pen.moveTo(...p))); if (close) pen.closePath(); };
    for (const { f, pts, marks } of ready) {
      trace(pts, !f.open);
      if (!f.open) { pen.fillStyle = inks.fill; pen.fill(); }
      if (f.ink !== "none") { pen.strokeStyle = inks[f.ink || "line"]; pen.lineWidth = f.weight || 1.4; pen.stroke(); }
      pen.strokeStyle = inks[f.markInk || "soft"]; pen.lineWidth = 1.2;
      for (const m of marks) { trace(m, false); pen.stroke(); }
    }
    if (moving && !still.matches) ask();
  };
  function ask() { if (!asked && visible) asked = requestAnimationFrame(paint); }
  const point = (e) => { const b = canvas.getBoundingClientRect(); state.x = ((e.clientX - b.left) / b.width) * 2 - 1; state.y = ((e.clientY - b.top) / b.height) * 2 - 1; state.over = true; state.key = null; ask(); };
  canvas.addEventListener("pointermove", point); canvas.addEventListener("pointerdown", point);
  canvas.addEventListener("pointerleave", () => { state.over = false; ask(); });
  canvas.addEventListener("blur", () => { state.key = null; ask(); });
  if (keys) canvas.addEventListener("keydown", (e) => { if (keys(e.key, state)) { e.preventDefault(); ask(); } });
  new ResizeObserver(size).observe(el);
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; ask(); }).observe(el);
  size();
}
const ease = (now, goal, step, speed = 8) => now + (goal - now) * (1 - Math.exp(-speed * step));

// A drill making a hole in one block after another. Moving the pointer turns it.
export function drill(el, { label }) {
  const SIDES = 24, HOLE = 0.48, HIGH = 1.05, circle = (r, z, x = 0) => Array.from({ length: SIDES }, (_, i) => [x + r * Math.cos((i * 2 * Math.PI) / SIDES), r * Math.sin((i * 2 * Math.PI) / SIDES), z]);
  const glide = (t) => { const k = Math.min(1, Math.max(0, t)); return k * k * (3 - 2 * k); };
  // The point on the block's edge in the same direction as a point on the circle
  const edge = ([x, y, z], mid) => { const k = 1 / Math.max(Math.abs(x - mid), Math.abs(y)); return [mid + (x - mid) * k, y * k, z]; };
  let turn = 0.6;
  stage(el, { label, figure: (s, step) => {
    const t = (s.time + 1.7) % 5.2, x = 4.2 * (1 - glide(t / 0.9)) - 4.2 * glide((t - 4.3) / 0.9);
    const down = glide((t - 0.9) / 1.5), up = glide((t - 2.9) / 1.1), tip = 0.55 - (0.55 + HIGH + 0.1) * (down - up), deep = Math.max(0, Math.min(HIGH, up > 0 ? HIGH : -tip));
    turn = ease(turn, 0.6 + (s.over ? s.x * 0.5 : 0.12 * Math.sin(s.time * 0.5)), step, 4);
    const faces = [], top = circle(HOLE, 0, x), low = circle(HOLE, -deep, x);
    for (let i = 0; i < SIDES; i++) {
      const j = (i + 1) % SIDES, a = edge(top[i], x), b = edge(top[j], x);
      if (deep > 0) {
        faces.push({ at: [top[i], a, b, top[j]], ink: "none", marks: [[a, b], [top[i], top[j]]], markInk: "line" });
        faces.push({ at: [top[j], low[j], low[i], top[i]], ink: "none", order: 40, marks: i % 3 ? [] : [[top[i], low[i]]] });
      } else faces.push({ at: [[x, 0, 0], a, b], ink: "none", marks: [[a, b]], markInk: "line" });
    }
    if (deep > 0 && deep < HIGH) faces.push({ at: low, order: 41, ink: "soft" });
    const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([p, q]) => [x + p, q]);
    c.forEach((p, i) => { const q = c[(i + 1) % 4]; faces.push({ at: [[...p, -HIGH], [...q, -HIGH], [...q, 0], [...p, 0]] }); });
    // The drill, with grooves winding round it
    const spin = s.time * 5, long = 1.9, r = HOLE * 0.94, bit = circle(r, tip), head = circle(r, tip + long);
    for (let i = 0; i < SIDES; i++) { const j = (i + 1) % SIDES; faces.push({ at: [bit[i], bit[j], head[j], head[i]], ink: "fill", order: 0.2 }); }
    const groove = (from) => { const lines = [[]]; for (let k = 0; k <= 60; k++) { const a = from + spin + k * 0.16, p = [r * Math.cos(a), r * Math.sin(a), tip + (long * k) / 60]; if (-Math.sin(turn) * p[0] * -1 + Math.cos(turn) * p[1] < 0) lines.at(-1).push(p); else if (lines.at(-1).length) lines.push([]); } return lines.filter((l) => l.length > 1); };
    const across = [[Math.cos(-turn), Math.sin(-turn)], [-Math.cos(-turn), -Math.sin(-turn)]].map(([p, q]) => [[p * r, q * r, tip], [p * r, q * r, tip + long]]);
    faces.push({ at: bit, open: true, ink: "none", order: 0.1, marks: [...groove(0), ...groove(Math.PI)], markInk: "mark" }, { at: bit, open: true, ink: "none", order: 0.1, marks: across, markInk: "line" });
    faces.push({ at: head, order: 0.05 });
    return { faces, turn, tilt: -0.5, distance: 9, scale: 0.235, lift: 0.3, moving: true };
  } });
}
