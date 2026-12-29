// Solid geometry for the Whittle engine. Copyright © 2026 Hammad Ashraf. All rights reserved.
//
// A solid is a list of flat, convex faces. Each face is a list of [x, y, z] corners, anticlockwise
// seen from outside, so every solid is closed and its faces point outwards. Z is up.
const { PI, sin, cos, sqrt, abs, hypot, min, max, floor, round } = Math;
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a) => { const l = hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const near = (a, b, e) => abs(a[0] - b[0]) < e && abs(a[1] - b[1]) < e && abs(a[2] - b[2]) < e;

// Newell's sum: twice the area of a face along its normal, right even when some corners are in line
export function faceSum(f) {
  let x = 0, y = 0, z = 0;
  for (let i = 0; i < f.length; i++) {
    const a = f[i], b = f[(i + 1) % f.length];
    x += (a[1] - b[1]) * (a[2] + b[2]); y += (a[2] - b[2]) * (a[0] + b[0]); z += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return [x, y, z];
}
export function bounds(faces) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const f of faces) for (const p of f) for (let k = 0; k < 3; k++) { if (p[k] < lo[k]) lo[k] = p[k]; if (p[k] > hi[k]) hi[k] = p[k]; }
  return [lo, hi];
}
export function volume(faces) {
  let v = 0;
  for (const f of faces) for (let i = 1; i + 1 < f.length; i++) v += dot(f[0], cross(f[i], f[i + 1]));
  return v / 6;
}
const flipped = (faces) => faces.map((f) => { const g = f.slice().reverse(); if (f.onPlane) g.onPlane = { n: mul(f.onPlane.n, -1), w: -f.onPlane.w }; return g; });

// ---------- Flat outlines ----------
export const ringArea = (r) => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
export function cleanRing(ring) {
  const out = [];
  for (const p of ring) { const q = out[out.length - 1]; if (!q || hypot(p[0] - q[0], p[1] - q[1]) > 1e-9) out.push([p[0], p[1]]); }
  while (out.length > 1 && hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 1e-9) out.pop();
  return out;
}
export const anticlockwise = (ring) => (ringArea(ring) < 0 ? ring.slice().reverse() : ring);
const side = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

// Cut an outline (with holes) into triangles by clipping one corner at a time.
// Returns triples of indices into [outline, ...holes] joined end to end.
export function triangulate(outline, holes = []) {
  const pts = [...outline], loop = outline.map((_, i) => i);
  const sets = holes.map((h) => { const from = pts.length; pts.push(...h); return h.map((_, i) => from + i); });
  // Join each hole to the outer loop with a cut from its rightmost corner
  sets.sort((a, b) => max(...b.map((i) => pts[i][0])) - max(...a.map((i) => pts[i][0])));
  for (const set of sets) {
    let start = 0; set.forEach((v, i) => { if (pts[v][0] > pts[set[start]][0]) start = i; });
    const h = pts[set[start]];
    let best = -1, bestD = Infinity;
    loop.forEach((v, i) => {
      const p = pts[v], d = hypot(p[0] - h[0], p[1] - h[1]);
      if (d >= bestD) return;
      for (let k = 0; k < loop.length; k++) {
        const a = loop[k], b = loop[(k + 1) % loop.length];
        if (a === v || b === v || near2(pts[a], p) || near2(pts[b], p)) continue;
        if (crosses(h, p, pts[a], pts[b])) return;
      }
      for (const other of sets) for (let k = 0; k < other.length; k++) {
        const a = other[k], b = other[(k + 1) % other.length];
        if (a === set[start] || b === set[start]) continue;
        if (crosses(h, p, pts[a], pts[b])) return;
      }
      // the cut must leave the corner on its inner side
      const before = pts[loop[(i + loop.length - 1) % loop.length]], after = pts[loop[(i + 1) % loop.length]];
      const convex = side(before, p, after) >= 0, l = side(p, after, h) >= 0, r = side(before, p, h) >= 0;
      if (convex ? !(l && r) : !(l || r)) return;
      best = i; bestD = d;
    });
    if (best < 0) best = 0;
    const turn = set.map((_, i) => set[(start + i) % set.length]);
    loop.splice(best + 1, 0, ...turn, turn[0], loop[best]);
  }
  const out = [], left = loop.slice();
  let guard = left.length * left.length + 10;
  while (left.length > 3 && guard-- > 0) {
    let cut = -1, score = -1;
    for (let i = 0; i < left.length; i++) {
      const ia = left[(i + left.length - 1) % left.length], ib = left[i], ic = left[(i + 1) % left.length];
      const a = pts[ia], b = pts[ib], c = pts[ic], area = side(a, b, c);
      if (area <= 1e-14) continue;
      let clear = true;
      for (const j of left) {
        const p = pts[j];
        if (j === ia || j === ib || j === ic || near2(p, a) || near2(p, b) || near2(p, c)) continue;
        if (side(a, b, p) >= -1e-14 && side(b, c, p) >= -1e-14 && side(c, a, p) >= -1e-14) { clear = false; break; }
      }
      if (!clear) continue;
      // prefer round triangles over slivers
      const e = max(hypot(a[0] - b[0], a[1] - b[1]), hypot(b[0] - c[0], b[1] - c[1]), hypot(c[0] - a[0], c[1] - a[1])), s = area / (e * e);
      if (s > score) { score = s; cut = i; if (left.length > 160) break; }
    }
    if (cut < 0) {
      // only corners in a straight line are left: drop one
      cut = left.findIndex((_, i) => abs(side(pts[left[(i + left.length - 1) % left.length]], pts[left[i]], pts[left[(i + 1) % left.length]])) <= 1e-14);
      if (cut < 0) break;
      out.push([left[(cut + left.length - 1) % left.length], left[cut], left[(cut + 1) % left.length]]);
      left.splice(cut, 1); continue;
    }
    out.push([left[(cut + left.length - 1) % left.length], left[cut], left[(cut + 1) % left.length]]);
    left.splice(cut, 1);
  }
  if (left.length === 3) out.push([left[0], left[1], left[2]]);
  return out;
}
const near2 = (a, b) => abs(a[0] - b[0]) < 1e-10 && abs(a[1] - b[1]) < 1e-10;
function crosses(a, b, c, d) {
  const s1 = side(a, b, c), s2 = side(a, b, d), s3 = side(c, d, a), s4 = side(c, d, b);
  return ((s1 > 0 && s2 < 0) || (s1 < 0 && s2 > 0) || s1 === 0 || s2 === 0) && ((s3 > 0 && s4 < 0) || (s3 < 0 && s4 > 0)) ;
}
const isConvex = (r) => r.every((p, i) => side(p, r[(i + 1) % r.length], r[(i + 2) % r.length]) > 1e-12);

// ---------- Building solids ----------
// Skin a row of rings that all have the same number of corners, and close both ends
function skin(rings, capStart = true, capEnd = true, wrap = false) {
  const faces = [], n = rings[0].length, last = wrap ? rings.length : rings.length - 1;
  for (let k = 0; k < last; k++) {
    const a = rings[k], b = rings[(k + 1) % rings.length];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      pushQuad(faces, a[i], a[j], b[j], b[i]);
    }
  }
  if (!wrap && capStart) cap(faces, rings[0], true);
  if (!wrap && capEnd) cap(faces, rings[rings.length - 1], false);
  return outward(faces);
}
function pushQuad(faces, a, b, c, d) {
  const e = 1e-10, q = [a, b, c, d].filter((p, i, all) => !near(p, all[(i + 1) % 4], e));
  if (q.length < 3) return;
  if (q.length === 3) { faces.push(q); return; }
  const n = unit(cross(sub(c, a), sub(d, b)));
  const lift = abs(dot(sub(b, a), n)) + abs(dot(sub(c, a), n)) + abs(dot(sub(d, a), n));
  if (lift < 1e-9 * (1 + hypot(...sub(c, a)))) { if (hypot(...faceSum(q)) > 1e-14) faces.push(q); return; }
  // not flat: split along the shorter diagonal
  const two = hypot(...sub(a, c)) <= hypot(...sub(b, d)) ? [[a, b, c], [a, c, d]] : [[a, b, d], [b, c, d]];
  for (const t of two) if (hypot(...faceSum(t)) > 1e-14) faces.push(t);
}
function cap(faces, ring, reverse) {
  const pts = ring.filter((p, i) => !near(p, ring[(i + 1) % ring.length], 1e-10));
  if (pts.length < 3) return;
  const n = unit(faceSum(pts)), u = unit(abs(n[2]) < 0.9 ? cross([0, 0, 1], n) : cross([0, 1, 0], n)), v = cross(n, u);
  const flat = pts.map((p) => [dot(p, u), dot(p, v)]);
  if (isConvex(flat)) { faces.push(reverse ? pts.slice().reverse() : pts); return; }
  for (const t of triangulate(flat)) { const f = t.map((i) => pts[i]); if (hypot(...faceSum(f)) > 1e-14) faces.push(reverse ? f.reverse() : f); }
}
const outward = (faces) => (volume(faces) < 0 ? flipped(faces) : faces);

const circle = (r, n, z = 0, from = 0) => Array.from({ length: n }, (_, i) => { const a = from + (2 * PI * i) / n; return [r * cos(a), r * sin(a), z]; });
export function rectangle(w, d, r = 0, steps = 4) {
  r = min(r, w / 2 - 1e-6, d / 2 - 1e-6);
  if (!(r > 1e-9)) return [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
  const out = [];
  [[w / 2 - r, d / 2 - r, 0], [-w / 2 + r, d / 2 - r, 1], [-w / 2 + r, -d / 2 + r, 2], [w / 2 - r, -d / 2 + r, 3]].forEach(([x, y, q]) => {
    for (let k = 0; k <= steps; k++) { const a = ((q + k / steps) * PI) / 2; out.push([x + r * cos(a), y + r * sin(a)]); }
  });
  return out;
}

// A box standing on z = 0. round softens every edge; corners rounds only the upright ones.
export function box(w, d, h, { round: r = 0, corners = 0, steps = 3 } = {}) {
  r = min(r, w / 2 * 0.999, d / 2 * 0.999, h / 2 * 0.999);
  if (!(r > 0)) return skin([0, h].map((z) => rectangle(w, d, corners, steps + 1).map(([x, y]) => [x, y, z])));
  // Every edge: rings that follow a quarter circle at the bottom and again at the top
  const c = max(corners, r), rings = [];
  for (const top of [false, true]) for (let k = 0; k <= steps; k++) {
    const a = ((top ? k : steps - k) / steps) * (PI / 2), inset = r * (1 - cos(a)), z = top ? h - r + r * sin(a) : r - r * sin(a);
    rings.push(rectangle(w - 2 * inset, d - 2 * inset, max(c - inset, 1e-5), steps + 1).map(([x, y]) => [x, y, z]));
  }
  return skin(rings);
}
// A cylinder or cone standing on z = 0. bevel cuts the rim at both ends.
export function cylinder(r, h, { top = r, bevel = 0, sides = 48 } = {}) {
  bevel = min(bevel, h / 2 * 0.99, max(r, top) * 0.99);
  const at = (z) => r + (top - r) * (z / h), row = bevel > 0 ? [[max(at(0) - bevel, 0), 0], [at(bevel), bevel], [at(h - bevel), h - bevel], [max(at(h) - bevel, 0), h]] : [[r, 0], [top, h]];
  return skin(row.map(([q, z]) => circle(q, sides, z)));
}
export function sphere(r, { sides = 48 } = {}) {
  const rows = max(4, round(sides / 2)), rings = [];
  for (let k = 0; k <= rows; k++) { const a = -PI / 2 + (PI * k) / rows, q = k % rows === 0 ? 0 : r * cos(a); rings.push(circle(q, sides, r * sin(a))); }
  return skin(rings);
}
export function torus(R, r, { sides = 48 } = {}) {
  const small = max(8, round(sides / 3)), rings = [];
  for (let k = 0; k < sides; k++) {
    const a = (2 * PI * k) / sides;
    rings.push(Array.from({ length: small }, (_, i) => { const b = (2 * PI * i) / small, q = R + r * cos(b); return [q * cos(a), q * sin(a), r * sin(b)]; }));
  }
  return skin(rings, false, false, true);
}
// Push a flat outline upwards. top scales the far end, twist turns it (degrees), bevel cuts both rims.
export function extrude(points, h, { top = 1, twist = 0, bevel = 0, holes = [] } = {}) {
  const ring = anticlockwise(cleanRing(points));
  if (ring.length < 3 || abs(ringArea(ring)) < 1e-12) throw new Error("extrude needs an outline with at least 3 corners and some area");
  if (holes.length) {
    if (top !== 1 || twist || bevel) throw new Error("extrude can't combine holes with top, twist or bevel");
    const rims = holes.map((x) => anticlockwise(cleanRing(x)).reverse()), all = [...ring, ...rims.flat()], faces = [];
    for (const t of triangulate(ring, rims)) { faces.push(t.map((i) => [...all[i], h])); faces.push(t.map((i) => [...all[i], 0]).reverse()); }
    for (const loop of [ring, ...rims]) loop.forEach((p, i) => { const q = loop[(i + 1) % loop.length]; faces.push([[...p, 0], [...q, 0], [...q, h], [...p, h]]); });
    return faces.filter((f) => hypot(...faceSum(f)) > 1e-14);
  }
  const steps = twist ? max(2, ceilTo(abs(twist) / 8)) : 1, rows = [];
  if (bevel > 0) rows.push([0, inset(ring, bevel)], [bevel, ring], [h - bevel, ring], [h, inset(ring, bevel)]);
  else for (let k = 0; k <= steps; k++) rows.push([(h * k) / steps, ring]);
  return skin(rows.map(([z, r]) => {
    const t = z / h, s = 1 + (top - 1) * t, a = (twist * t * PI) / 180;
    return r.map(([x, y]) => [s * (x * cos(a) - y * sin(a)), s * (x * sin(a) + y * cos(a)), z]);
  }));
}
const ceilTo = Math.ceil;
function inset(ring, d) {
  return ring.map((p, i) => {
    const a = ring[(i + ring.length - 1) % ring.length], b = ring[(i + 1) % ring.length];
    const u = unit([p[0] - a[0], p[1] - a[1], 0]), v = unit([b[0] - p[0], b[1] - p[1], 0]);
    const nx = -u[1] - v[1], ny = u[0] + v[0], k = d / max(0.3, 1 + u[0] * v[0] + u[1] * v[1]);
    return [p[0] + nx * k, p[1] + ny * k];
  });
}
// Turn a side view [[radius, height], ...] around the Z axis. angle < 360 makes a slice.
export function lathe(profile, { sides = 64, angle = 360 } = {}) {
  let ring = cleanRing(profile.map(([r, z]) => [max(0, r), z]));
  if (ring.length < 3 || abs(ringArea(ring)) < 1e-12) throw new Error("lathe needs a closed side view with some area; include the points on the axis (radius 0)");
  ring = anticlockwise(ring);
  const full = angle >= 359.999, n = full ? sides : max(2, ceilTo((sides * angle) / 360));
  const rings = Array.from({ length: full ? n : n + 1 }, (_, k) => { const a = ((angle * PI) / 180) * (k / n); return ring.map(([r, z]) => [r * cos(a), r * sin(a), z]); });
  return skin(rings, true, true, full);
}
// Run a cross-section along a path without twisting it
export function sweep(outline, path, { closed = false, scale = null } = {}) {
  const pts = path.filter((p, i) => !i || !near(p, path[i - 1], 1e-9)).map((p) => [p[0], p[1], p[2] || 0]);
  if (closed && pts.length > 2 && near(pts[0], pts[pts.length - 1], 1e-9)) pts.pop();
  const n = pts.length;
  if (n < 2) throw new Error("a path needs at least 2 different points");
  const ring = anticlockwise(cleanRing(outline)), rings = [];
  const dir = (i) => { const a = pts[closed ? (i + n - 1) % n : max(0, i - 1)], b = pts[closed ? (i + 1) % n : min(n - 1, i + 1)], p = pts[i]; const u = near(a, p, 1e-12) ? null : unit(sub(p, a)), v = near(b, p, 1e-12) ? null : unit(sub(b, p)); return unit(u && v ? add(u, v) : u || v); };
  let t = dir(0), x = unit(cross(abs(t[2]) > 0.95 ? [0, 1, 0] : [0, 0, 1], t));
  const frames = [];
  for (let i = 0; i < n; i++) {
    const d = dir(i); x = unit(sub(x, mul(d, dot(x, d)))); t = d;
    frames.push([x, cross(d, x)]);
  }
  // On a closed path, spread the leftover turn so the ends meet
  let slip = 0;
  if (closed) { const d = dir(0), e = unit(sub(x, mul(d, dot(x, d)))); slip = Math.atan2(dot(cross(e, frames[0][0]), d), dot(e, frames[0][0])); }
  for (let i = 0; i < n; i++) {
    const [u, v] = frames[i], a = (slip * i) / n, k = scale ? (Array.isArray(scale) ? scale[min(i, scale.length - 1)] : 1 + (scale - 1) * (i / (n - 1))) : 1;
    rings.push(ring.map(([p, q]) => { const c = k * (p * cos(a) - q * sin(a)), s = k * (p * sin(a) + q * cos(a)); return add(pts[i], add(mul(u, c), mul(v, s))); }));
  }
  return skin(rings, true, true, closed);
}
export function tube(path, r, { sides = 12, closed = false } = {}) {
  const list = Array.isArray(r) ? r : null, one = list ? 1 : r;
  return sweep(circle(one, sides).map(([x, y]) => [x, y]), path, { closed, scale: list });
}
// Blend from one flat outline to the next: [[height, outline], ...]
export function loft(rows) {
  const n = max(...rows.map(([, o]) => o.length));
  if (rows.length < 2) throw new Error("loft needs at least 2 outlines");
  return skin(rows.map(([z, o]) => spreadOut(anticlockwise(cleanRing(o)), n).map(([x, y]) => [x, y, z])));
}
function spreadOut(ring, n) {
  const r = ring.slice();
  while (r.length < n) { let k = 0, far = -1; r.forEach((p, i) => { const q = r[(i + 1) % r.length], d = hypot(p[0] - q[0], p[1] - q[1]); if (d > far) { far = d; k = i; } }); const q = r[(k + 1) % r.length]; r.splice(k + 1, 0, [(r[k][0] + q[0]) / 2, (r[k][1] + q[1]) / 2]); }
  return r;
}
// A spur gear: the sides of each tooth follow the involute of the base circle
export function gearOutline(teeth, module, { pressure = 20, clearance = 0.25 } = {}) {
  const pitch = (teeth * module) / 2, tip = pitch + module, root = max(pitch - (1 + clearance) * module, module * 0.5), base = pitch * cos((pressure * PI) / 180);
  const roll = (r) => { const t = sqrt(max(0, (r / base) ** 2 - 1)); return t - Math.atan(t); };
  const half = PI / (2 * teeth) + roll(pitch) - 0.02 / teeth, from = max(base, root), out = [];
  for (let k = 0; k < teeth; k++) {
    const mid = (2 * PI * k) / teeth, at = (r, a) => out.push([r * cos(mid + a), r * sin(mid + a)]);
    if (root < base) at(root, -half);
    for (let i = 0; i <= 5; i++) { const r = from + ((tip - from) * i) / 5; at(r, -max(half - roll(r), 0.002)); }
    for (let i = 5; i >= 0; i--) { const r = from + ((tip - from) * i) / 5; at(r, max(half - roll(r), 0.002)); }
    if (root < base) at(root, half);
  }
  return out;
}

// ---------- Moving solids ----------
// m is [row0, row1, row2], each with 4 numbers
export function transform(faces, m) {
  const det = dot(m[0], cross(m[1], m[2]));
  const turn = [cross(m[1], m[2]), cross(m[2], m[0]), cross(m[0], m[1])].map((v) => mul(v, det < 0 ? -1 : 1));   // how directions move
  const out = faces.map((f) => {
    const g = f.map((p) => m.map((r) => r[0] * p[0] + r[1] * p[1] + r[2] * p[2] + r[3]));
    if (f.onPlane) { const n = unit(turn.map((v) => dot(v, f.onPlane.n))); let w = 0; for (const p of g) w += dot(n, p); g.onPlane = { n, w: w / g.length }; }
    return g;
  });
  return det < 0 ? out.map((f) => { const g = f.slice().reverse(); g.onPlane = f.onPlane; return g; }) : out;
}
export function rotation(ax, ay, az) {
  const [a, b, c] = [ax, ay, az].map((d) => (d * PI) / 180);
  const X = [[1, 0, 0], [0, cos(a), -sin(a)], [0, sin(a), cos(a)]], Y = [[cos(b), 0, sin(b)], [0, 1, 0], [-sin(b), 0, cos(b)]], Z = [[cos(c), -sin(c), 0], [sin(c), cos(c), 0], [0, 0, 1]];
  const times = (P, Q) => P.map((r) => [0, 1, 2].map((j) => r[0] * Q[0][j] + r[1] * Q[1][j] + r[2] * Q[2][j]));
  return times(Z, times(Y, X)).map((r) => [...r, 0]);
}

// ---------- Joining and cutting ----------
// Space is divided by the planes of a solid's faces. Dropping a face of another solid through
// that tree cuts it into pieces and tells, for each piece, whether it lies in the solid, out of it,
// or on its surface facing the same or the opposite way.
// A face remembers the plane it was made on. Its pieces keep that exact plane, because one worked out
// again from a thin sliver would point slightly the wrong way.
function plane(f) { if (f.onPlane) return f.onPlane; const n = unit(faceSum(f)); let w = 0; for (const p of f) w += dot(n, p); return (f.onPlane = { n, w: w / f.length }); }
const like = (piece, f) => { piece.onPlane = plane(f); return piece; };
function split(face, pl, eps) {
  const d = face.map((p) => dot(pl.n, p) - pl.w);
  let front = false, back = false;
  for (const x of d) { if (x > eps) front = true; else if (x < -eps) back = true; }
  if (!front && !back) return { on: face };
  if (!back) return { front: face };
  if (!front) return { back: face };
  const F = [], B = [];
  for (let i = 0; i < face.length; i++) {
    const j = (i + 1) % face.length, p = face[i], q = face[j], a = d[i], b = d[j];
    if (a >= -eps) F.push(p);
    if (a <= eps) B.push(p);
    if ((a > eps && b < -eps) || (a < -eps && b > eps)) { const c = add(p, mul(sub(q, p), a / (a - b))); F.push(c); B.push(c); }
  }
  return { front: F.length > 2 ? like(F, face) : undefined, back: B.length > 2 ? like(B, face) : undefined };
}
function makeTree(faces, eps) {
  const root = {}, todo = [[root, faces]];
  while (todo.length) {
    const [node, list] = todo.pop();
    // try a few planes and keep the one that cuts least and divides best
    let best = null, bestFace = null, bestScore = Infinity;
    const tries = min(list.length, list.length > 12 ? 7 : 3);
    for (let t = 0; t < tries; t++) {
      const from = list[floor((t * list.length) / tries)], pl = plane(from);
      let cuts = 0, f = 0, b = 0;
      const every = max(1, floor(list.length / 60));
      for (let i = 0; i < list.length; i += every) {
        let hasF = false, hasB = false;
        for (const p of list[i]) { const x = dot(pl.n, p) - pl.w; if (x > eps) hasF = true; else if (x < -eps) hasB = true; }
        if (hasF && hasB) cuts++; else if (hasF) f++; else if (hasB) b++;
      }
      const score = cuts * 4 + abs(f - b);
      if (score < bestScore) { bestScore = score; best = pl; bestFace = from; }
    }
    node.plane = best;
    const F = [], B = [];
    // the face that gave the plane is used up here, so every step gets smaller
    for (const face of list) { if (face === bestFace) continue; const s = split(face, best, eps); if (s.front) F.push(s.front); if (s.back) B.push(s.back); }
    if (F.length) { node.front = {}; todo.push([node.front, F]); }
    if (B.length) { node.back = {}; todo.push([node.back, B]); }
  }
  return root;
}
// Calls found(piece, where) with where = "in" | "out" | "same" | "opposite"
function sort(tree, face, eps, found) {
  const pl = tree.plane, s = split(face, pl, eps);
  if (s.on) {
    const same = dot(plane(face).n, pl.n) > 0;
    const inFront = (piece, w) => {
      const behind = (bit, v) => {
        // Is the solid just in front of the plane, and just behind it? Another face can lie on the same
        // plane further down the tree; then w or v is already "same" or "opposite", told from this face's side.
        const f = w === "in" || w === (same ? "opposite" : "same"), b = v === "in" || v === (same ? "same" : "opposite");
        found(bit, f && b ? "in" : !f && !b ? "out" : (b && !f) === same ? "same" : "opposite");
      };
      if (tree.back) sort(tree.back, piece, eps, behind); else behind(piece, "in");
    };
    if (tree.front) sort(tree.front, face, eps, inFront); else inFront(face, "out");
    return;
  }
  if (s.front) { if (tree.front) sort(tree.front, s.front, eps, found); else found(s.front, "out"); }
  if (s.back) { if (tree.back) sort(tree.back, s.back, eps, found); else found(s.back, "in"); }
}
const apart = (a, b, e) => [0, 1, 2].some((k) => a[0][k] > b[1][k] + e || b[0][k] > a[1][k] + e);
function against(faces, other, keep, eps) {
  const box = bounds(other), tree = makeTree(other, eps), out = [];
  for (const f of faces) {
    if (apart(bounds([f]), box, eps * 4)) { if (keep.out) out.push(f); continue; }
    // keep the face whole when all of its pieces have the same fate
    const bits = []; let all = true, first;
    sort(tree, f, eps, (bit, w) => { const k = !!keep[w]; if (first === undefined) first = k; if (k !== first) all = false; if (k) bits.push(bit); });
    if (all) { if (first) out.push(f); } else out.push(...bits);
  }
  return out;
}
function tolerance(a, b) { const [l, h] = bounds([...a, ...b].length ? a.concat(b) : [[[0, 0, 0]]]); return max(1e-9, hypot(...sub(h, l)) * 1e-8); }
export function join(a, b) {
  if (!a.length) return b; if (!b.length) return a;
  const eps = tolerance(a, b);
  if (apart(bounds(a), bounds(b), eps * 4)) return a.concat(b);
  return against(a, b, { out: 1, same: 1 }, eps).concat(against(b, a, { out: 1 }, eps));
}
export function cut(a, b) {
  if (!a.length || !b.length) return a;
  const eps = tolerance(a, b);
  if (apart(bounds(a), bounds(b), eps * 4)) return a;
  return against(a, b, { out: 1, opposite: 1 }, eps).concat(flipped(against(b, a, { in: 1 }, eps)));
}
export function common(a, b) {
  if (!a.length || !b.length) return [];
  const eps = tolerance(a, b);
  return against(a, b, { in: 1, same: 1 }, eps).concat(against(b, a, { in: 1 }, eps));
}

// ---------- Closing seams ----------
// After a cut, a corner of one face can sit in the middle of its neighbour's edge. Corners that are
// almost equal are made equal, and every edge gets the corners that lie on it, so faces meet exactly.
// Closes the hairline gaps that cutting leaves along edges. Do it once, when a part is finished: moving
// points between cuts would put them slightly off their surfaces and confuse the next cut.
export function mend(faces, eps = tolerance(faces, [])) {
  if (!openEdges(toTriangles(faces))) return faces;
  let best = null, fewest = Infinity;
  for (const reach of [40, 400, 2000, 8000]) {
    const now = seal(best && fewest < 400 ? best : faces, eps * reach), open = openEdges(toTriangles(now));
    if (open < fewest) { best = now; fewest = open; }
    if (!open) break;
  }
  return best;
}
function seal(faces, reach) {
  const weld = max(reach, 1e-9), cells = new Map(), points = [];
  const key = (x, y, z) => x * 73856093 ^ y * 19349663 ^ z * 83492791;
  const id = (p) => {
    const c = p.map((v) => floor(v / (weld * 4)));
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) for (const i of cells.get(key(c[0] + x, c[1] + y, c[2] + z)) || []) if (near(points[i], p, weld)) return i;
    const k = key(...c); if (!cells.has(k)) cells.set(k, []); cells.get(k).push(points.length); points.push(p); return points.length - 1;
  };
  let loops = [], from = [];
  for (const f of faces) { const l = f.map(id).filter((v, i, a) => v !== a[(i + 1) % a.length]); if (new Set(l).size > 2) { loops.push(l); from.push(f); } }
  // Edges that already have a partner are fine; only loose ones need corners added
  const count = new Map(), name = (a, b) => a * 4194304 + b;
  for (const l of loops) l.forEach((a, i) => { const k = name(a, l[(i + 1) % l.length]); count.set(k, (count.get(k) || 0) + 1); });
  const loose = new Set();
  for (const l of loops) l.forEach((a, i) => { const b = l[(i + 1) % l.length]; if ((count.get(name(b, a)) || 0) !== count.get(name(a, b))) { loose.add(a); loose.add(b); } });
  if (loose.size) {
    // look corners up along x
    const row = [...loose].sort((a, b) => points[a][0] - points[b][0]), xs = row.map((i) => points[i][0]);
    const first = (x) => { let lo = 0, hi = xs.length; while (lo < hi) { const m = (lo + hi) >> 1; if (xs[m] < x) lo = m + 1; else hi = m; } return lo; };
    loops = loops.map((l) => {
      const out = [];
      l.forEach((a, i) => {
        const b = l[(i + 1) % l.length]; out.push(a);
        if (count.get(name(b, a)) === count.get(name(a, b))) return;
        const p = points[a], q = points[b], d = sub(q, p), len = hypot(...d), on = [];
        const lo = min(p[0], q[0]) - weld, hi = max(p[0], q[0]) + weld;
        for (let k = first(lo); k < xs.length && xs[k] <= hi; k++) {
          const v = row[k]; if (v === a || v === b) continue;
          const r = sub(points[v], p), t = dot(r, d) / (len * len);
          if (t <= 0 || t >= 1) continue;
          if (hypot(...sub(r, mul(d, t))) < weld * 2) on.push([t, v]);
        }
        on.sort((x, y) => x[0] - y[0]).forEach(([, v]) => out.push(v));
      });
      return out;
    });
  }
  return loops.map((l, k) => like(l.map((i) => points[i]), from[k]));
}

// ---------- Triangles and checks ----------
// Turn faces into triangles that share corners. A face with corners in the middle of its edges is
// divided from its centre, so no triangle has zero area.
export function toTriangles(faces) {
  const points = [], index = new Map(), tris = [];
  const id = (p) => { const k = p.map((v) => (abs(v) < 1e-12 ? 0 : v).toPrecision(9)).join(); let i = index.get(k); if (i === undefined) { i = points.length; index.set(k, i); points.push(p); } return i; };
  for (const f of faces) {
    const l = f.map(id).filter((v, i, a) => v !== a[(i + 1) % a.length]);
    if (l.length < 3) continue;
    if (l.length === 3) { tris.push(l); continue; }
    const s = faceSum(l.map((i) => points[i])), n = unit(s), size = hypot(...s);
    let inLine = false;
    for (let i = 0; i < l.length && !inLine; i++) { const a = points[l[i]], b = points[l[(i + 1) % l.length]], c = points[l[(i + 2) % l.length]]; if (dot(cross(sub(b, a), sub(c, b)), n) < size * 1e-7) inLine = true; }
    if (!inLine) { for (let i = 1; i + 1 < l.length; i++) tris.push([l[0], l[i], l[i + 1]]); continue; }
    const mid = mul(l.reduce((m, i) => add(m, points[i]), [0, 0, 0]), 1 / l.length), c = points.length; points.push(mid);
    l.forEach((a, i) => tris.push([a, l[(i + 1) % l.length], c]));
  }
  return { points, tris };
}
// Every edge of a closed solid is used as often one way as the other
export function openEdges({ tris }) {
  const count = new Map(), k = (a, b) => (a < b ? a * 4194304 + b : b * 4194304 + a);
  for (const t of tris) for (let i = 0; i < 3; i++) { const a = t[i], b = t[(i + 1) % 3]; count.set(k(a, b), (count.get(k(a, b)) || 0) + (a < b ? 1 : -1)); }
  let open = 0; for (const v of count.values()) if (v) open++;
  return open;
}
