// The shape of the ground, and laying flat things over it. Copyright © 2026 Hammad Ashraf. All rights reserved.
//
// Heights come from an open height map of the whole world (Terrain Tiles on AWS): pictures whose colours are heights.
import { triangulate, ringArea, cleanRing } from "./geometry.js";
const TILES = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium", ZOOM = 14;

// Reads a PNG ourselves. A canvas would do it too, but some private browsers change its colours a little,
// and one step of red here is a 256 metre cliff.
async function picture(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset), wide = v.getUint32(16), high = v.getUint32(20), dots = { 2: 3, 6: 4 }[bytes[25]];
  if (bytes[24] !== 8 || !dots || bytes[28]) throw new Error("The height map has a new format.");
  const packed = []; for (let i = 8; i < bytes.length;) { const n = v.getUint32(i); if (String.fromCharCode(...bytes.subarray(i + 4, i + 8)) === "IDAT") packed.push(bytes.subarray(i + 8, i + 8 + n)); i += n + 12; }
  const raw = new Uint8Array(await new Response(new Blob(packed).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer()), row = wide * dots, out = new Uint8Array(row * high);
  for (let y = 0; y < high; y++) {
    const how = raw[y * (row + 1)];
    for (let x = 0; x < row; x++) {
      const left = x >= dots ? out[y * row + x - dots] : 0, up = y ? out[(y - 1) * row + x] : 0, both = x >= dots && y ? out[(y - 1) * row + x - dots] : 0; let guess = 0;
      if (how === 1) guess = left; else if (how === 2) guess = up; else if (how === 3) guess = (left + up) >> 1;
      else if (how === 4) { const p = left + up - both, a = Math.abs(p - left), b = Math.abs(p - up), c = Math.abs(p - both); guess = a <= b && a <= c ? left : b <= c ? up : both; }
      out[y * row + x] = raw[y * (row + 1) + 1 + x] + guess;
    }
  }
  return { wide, high, metres: (x, y) => { const i = (y * wide + x) * dots; return out[i] * 256 + out[i + 1] + out[i + 2] / 256 - 32768; } };
}

export class Ground {
  // Heights at the crossings of a square grid around the middle. Between them the ground is flat triangles.
  constructor(radius) {
    this.radius = radius; this.step = Math.min(16, Math.max(4, radius / 45)); this.n = Math.ceil((radius * 1.02) / this.step) + 1; this.side = 2 * this.n + 1;
    this.high = new Float64Array(this.side * this.side); this.known = false;
  }
  spot(i, j) { return (j + this.n) * this.side + i + this.n; }
  each(work) { for (let j = -this.n; j <= this.n; j++) for (let i = -this.n; i <= this.n; i++) work(i, j, this.spot(i, j)); }
  at(x, y) {
    const lim = this.n - 1e-6, u = Math.max(-lim, Math.min(lim, x / this.step)), v = Math.max(-lim, Math.min(lim, y / this.step)), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, h = this.high;
    const p = h[this.spot(i, j)], q = h[this.spot(i + 1, j + 1)];
    return a >= b ? p + (h[this.spot(i + 1, j)] - p) * (a - b) + (q - p) * b : p + (h[this.spot(i, j + 1)] - p) * (b - a) + (q - p) * a;
  }
  async load({ lat, lon, bySea }) {
    const size = 256 * 2 ** ZOOM, X = ((lon + 180) / 360) * size, s = Math.sin((lat * Math.PI) / 180), Y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * size, dot = (40075017 / size) * Math.cos((lat * Math.PI) / 180);
    const reach = Math.ceil((this.step * (this.n + 1) + 130) / dot), x0 = Math.floor(X) - reach, y0 = Math.floor(Y) - reach, wide = 2 * reach + 2, jobs = [], raw = new Float64Array(wide * wide); let rough = false;
    for (let ty = Math.floor(y0 / 256); ty * 256 < y0 + wide; ty++) for (let tx = Math.floor(x0 / 256); tx * 256 < x0 + wide; tx++) jobs.push((async () => {
      const r = await fetch(`${TILES}/${ZOOM}/${((tx % 2 ** ZOOM) + 2 ** ZOOM) % 2 ** ZOOM}/${ty}.png`); if (!r.ok) throw new Error("no heights");
      if (!/ned|lidar|3dep|swiss|eudem|arcticdem|rema|at_|uk_|nl_|no_|nz_|dk_|au_|mx_|ca_/i.test(r.headers.get("x-amz-meta-x-imagery-sources") || "")) rough = true;
      const p = await picture(new Uint8Array(await r.arrayBuffer()));
      for (let y = Math.max(y0, ty * 256); y < Math.min(y0 + wide, ty * 256 + 256); y++) for (let x = Math.max(x0, tx * 256); x < Math.min(x0 + wide, tx * 256 + 256); x++) { const h = p.metres(x - tx * 256, y - ty * 256); raw[(y - y0) * wide + x - x0] = bySea ? Math.max(0, h) : h; }
    })());
    await Promise.all(jobs);
    // Most of the world was measured from space, roofs and trees included. Blur those bumps away and keep the hills.
    const blur = (rough ? 38 : 9) / dot, half = Math.ceil(blur * 2.5), weight = Array.from({ length: 2 * half + 1 }, (_, i) => Math.exp(-((i - half) ** 2) / (2 * blur * blur)));
    let now = raw;
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
      const next = new Float64Array(wide * wide);
      for (let y = 0; y < wide; y++) for (let x = 0; x < wide; x++) { let sum = 0, all = 0; for (let k = -half; k <= half; k++) { const u = x + k * dx, v = y + k * dy; if (u < 0 || v < 0 || u >= wide || v >= wide) continue; sum += now[v * wide + u] * weight[k + half]; all += weight[k + half]; } next[y * wide + x] = sum / all; }
      now = next;
    }
    this.each((i, j, k) => { const u = X - x0 + (i * this.step) / dot - 0.5, v = Y - y0 - (j * this.step) / dot - 0.5, x = Math.floor(u), y = Math.floor(v), a = u - x, b = v - y, g = (p, q) => now[q * wide + p]; this.high[k] = (g(x, y) * (1 - a) + g(x + 1, y) * a) * (1 - b) + (g(x, y + 1) * (1 - a) + g(x + 1, y + 1) * a) * b; });
    this.known = true;
  }
  range() { let lo = Infinity, hi = -Infinity; this.each((i, j, k) => { if (Math.hypot(i, j) * this.step <= this.radius) { lo = Math.min(lo, this.high[k]); hi = Math.max(hi, this.high[k]); } }); return [lo, hi]; }

  // Cuts flat triangles along the grid, so that every piece lies on one flat bit of ground
  pieces(triangles, visit) {
    const g = this.step, half = (poly, nx, ny, c) => { const out = []; for (let k = 0; k < poly.length; k++) { const p = poly[k], q = poly[(k + 1) % poly.length], s = p[0] * nx + p[1] * ny - c, t = q[0] * nx + q[1] * ny - c; if (s >= 0) out.push(p); if ((s > 0 && t < 0) || (s < 0 && t > 0)) { const f = s / (s - t); out.push([p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f]); } } return out; };
    for (const t of triangles) {
      const xs = t.map((p) => p[0]), i1 = Math.floor(Math.max(...xs) / g);
      for (let i = Math.floor(Math.min(...xs) / g); i <= i1; i++) {
        let strip = half(t, 1, 0, i * g); if (strip.length > 2) strip = half(strip, -1, 0, -(i + 1) * g); if (strip.length < 3) continue;
        const ys = strip.map((p) => p[1]), j1 = Math.floor(Math.max(...ys) / g);
        for (let j = Math.floor(Math.min(...ys) / g); j <= j1; j++) {
          let cell = half(strip, 0, 1, j * g); if (cell.length > 2) cell = half(cell, 0, -1, -(j + 1) * g); if (cell.length < 3) continue;
          for (const s of [1, -1]) { const p = half(cell, s, -s, s * (i - j) * g); if (p.length > 2) visit(p, i, j); }
        }
      }
    }
  }
  // Level ground under water: every flat bit that the shape touches gets one height
  level(triangles, height) {
    const set = new Set(); this.pieces(triangles, (p, i, j) => { if (Math.max(Math.abs(i), Math.abs(i + 1), Math.abs(j), Math.abs(j + 1)) <= this.n) for (const [a, b] of [[0, 0], [1, 0], [0, 1], [1, 1]]) set.add(this.spot(i + a, j + b)); });
    const before = height === null ? this.high.slice() : null;
    for (const k of set) this.high[k] = height ?? this.lowest(before, k);
  }
  lowest(h, k) { const i = k % this.side, j = Math.floor(k / this.side); let low = Infinity; for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) { const u = i + a, v = j + b; if (u >= 0 && v >= 0 && u < this.side && v < this.side) low = Math.min(low, h[v * this.side + u]); } return low; }

  // A closed sheet lying on the ground: `up` above it, and `deep` thick or down to a level `floor`
  drape(triangles, up, { deep = 0.5, floor } = {}) {
    const points = [], tris = [], ids = new Map(), edges = new Map();
    const id = (p) => { const k = Math.round(p[0] * 2000) * 1e8 + Math.round(p[1] * 2000); let i = ids.get(k); if (i === undefined) { i = points.length; ids.set(k, i); const z = this.at(p[0], p[1]) + up; points.push([p[0], p[1], z], [p[0], p[1], floor ?? z - deep]); } return i; };
    this.pieces(triangles, (p) => {
      const c = p.map(id).filter((v, k, a) => v !== a[(k + 1) % a.length]);
      for (let k = 1; k + 1 < c.length; k++) { const t = [c[0], c[k], c[k + 1]]; if (t[0] === t[1] || t[1] === t[2] || t[0] === t[2]) continue; tris.push(t, [t[2] + 1, t[1] + 1, t[0] + 1]); for (let e = 0; e < 3; e++) { const a = t[e], b = t[(e + 1) % 3], back = b * 1e7 + a; if (edges.get(back)) edges.set(back, edges.get(back) - 1); else edges.set(a * 1e7 + b, (edges.get(a * 1e7 + b) || 0) + 1); } }
    });
    for (const [k, n] of edges) for (let i = 0; i < n; i++) { const a = Math.floor(k / 1e7), b = k % 1e7; tris.push([a, a + 1, b + 1], [a, b + 1, b]); }
    return { points, tris };
  }
}
// A closed block over flat triangles. Works for outlines that touch themselves too, where walls that meet cancel out.
export function block(triangles, from, to) {
  const points = [], tris = [], ids = new Map(), edges = new Map(), id = (p) => { const k = Math.round(p[0] * 2000) * 1e8 + Math.round(p[1] * 2000); let i = ids.get(k); if (i === undefined) { i = points.length; ids.set(k, i); points.push([p[0], p[1], to], [p[0], p[1], from]); } return i; };
  for (const s of triangles) { const t = s.map(id); if (t[0] === t[1] || t[1] === t[2] || t[0] === t[2]) continue; tris.push(t, [t[2] + 1, t[1] + 1, t[0] + 1]); for (let e = 0; e < 3; e++) { const a = t[e], b = t[(e + 1) % 3], back = b * 1e7 + a; if (edges.get(back)) edges.set(back, edges.get(back) - 1); else edges.set(a * 1e7 + b, (edges.get(a * 1e7 + b) || 0) + 1); } }
  for (const [k, n] of edges) for (let i = 0; i < n; i++) { const a = Math.floor(k / 1e7), b = k % 1e7; tris.push([a, a + 1, b + 1], [a, b + 1, b]); }
  return { points, tris };
}
// An outline with holes as flat triangles, all anticlockwise
export function flatTriangles(outer, holes = []) {
  const tidy = (r, way) => { const c = cleanRing(r); return ringArea(c) * way < 0 ? c.reverse() : c; };
  const o = tidy(outer, 1), h = holes.map((r) => tidy(r, -1)).filter((r) => r.length > 2), all = [...o, ...h.flat()];
  return triangulate(o, h).map((k) => k.map((i) => [all[i][0], all[i][1]])).filter((k) => ringArea(k) > 1e-7);
}
