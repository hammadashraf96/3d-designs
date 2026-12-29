// Turns what is on the map into a model of a round piece of a city. Copyright © 2026 Hammad Ashraf. All rights reserved.
//
// cityParts(there, { lat, lon, radius, ground, measure }) returns { parts, counts, triangles }. `there` holds the lists that
// places.js makes, `ground` is the shape of the land (ground.js) and `measure` gives building heights seen from space
// (heights.js). Everything is in metres, x east, y north, z up, with the lowest ground in the circle at 0.
import * as G from "./geometry.js";
import { Ground, block, flatTriangles } from "./ground.js";
import { inCircle } from "./places.js";

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const PAINT = {
  ground: ["#c8c1b1", 0.95], sea: ["#4f93b8", 0.18], water: ["#4f93b8", 0.18], green_cover: ["#bcc79c", 0.95], wood_cover: ["#a3b985", 0.95], snow: ["#f4f6f8", 0.8], park: ["#9dbb7a", 0.95], wood: ["#7fa364", 0.95], sand: ["#e4d6ac", 0.95], rock: ["#b3aca0", 0.95], paved: ["#cbc6ba", 0.9], pitch: ["#84ad6c", 0.9], pier: ["#b9aa94", 0.9],
  path: ["#ece6d8", 0.9], street: ["#8b8d91", 0.9], road: ["#73767b", 0.9], main: ["#5d6066", 0.9], lines: ["#f2efe6", 0.7], rail: ["#6b5a4e", 0.8], pillars: ["#a9a69f", 0.9],
  roofs: ["#8d8a86", 0.85], roofs_light: ["#a5a29b", 0.85], roofs_warm: ["#a3937f", 0.85], roofs_dark: ["#74726f", 0.85], tiles: ["#a5553f", 0.8], glass: ["#5b7486", 0.2], trunks: ["#6e5540", 0.95], leaves: ["#6b9450", 0.9], leaves_light: ["#86a95c", 0.9], needles: ["#4d7550", 0.9],
};
const WALLS = ["#e6dccb", "#d8c3a5", "#c9b8a8", "#cfd2d3", "#b9a08a", "#c98f72", "#e9e4da", "#a9b0b5"];
// How far each layer lies above the ground, so that nothing flickers against what is under it
const TOP = { green_cover: 0.05, wood_cover: 0.08, snow: 0.5, park: 0.12, wood: 0.15, sand: 0.15, rock: 0.15, paved: 0.18, pitch: 0.21, sea: 0.1, water: 0.24, path: 0.29, street: 0.34, road: 0.39, main: 0.44, rail: 0.49, pier: 1.6 };
const FLOOR = 3.2, BUDGET = 700000;                    // metres per floor; most triangles in one model
const HOUSES = "house detached semidetached_house terrace bungalow cabin farm hut".split(" "), SHEDS = "garage garages shed carport kiosk roof service hut shelter".split(" ");

const chance = (n) => { let x = Math.imul((n % 2147483647) ^ 0x9e3779b9, 0x45d9f3b); x ^= x >>> 16; x = Math.imul(x, 0x2c1b3c6d); return ((x ^ (x >>> 15)) >>> 0) / 4294967296; };
const area = (r) => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
const middle = (r) => { let x = 0, y = 0, a = 0; r.forEach((p, i) => { const q = r[(i + 1) % r.length], c = p[0] * q[1] - q[0] * p[1]; a += c; x += (p[0] + q[0]) * c; y += (p[1] + q[1]) * c; }); return Math.abs(a) < 1e-9 ? r[0] : [x / (3 * a), y / (3 * a)]; };
const inside = ([x, y], r) => { let hit = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) hit = !hit; return hit; };
const lift = (faces, z) => G.transform(faces, [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, z]]);
// Colours on the map are often a plain "red" or "green": keep the hue, but as paint and stone look outdoors
const NAMES = { black: "#3a3a3c", white: "#f0eee8", grey: "#9a9a98", gray: "#9a9a98", red: "#a5553f", brown: "#8a6a52", green: "#7f9a78", blue: "#6f8ca6", yellow: "#d8c078", beige: "#dccfb4", silver: "#b9bdc0", tan: "#cdb491", orange: "#cf8a5a" };
const outdoors = (c) => { c = String(c || "").toLowerCase(); c = NAMES[c] || (/^#[0-9a-f]{3}$/.test(c) ? "#" + [...c.slice(1)].map((d) => d + d).join("") : c); if (!/^#[0-9a-f]{6}$/.test(c)) return null; const v = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)), grey = (v[0] + v[1] + v[2]) / 3, wild = (Math.max(...v) - Math.min(...v)) / 255, keep = Math.min(1, 0.42 / (wild || 1)); return "#" + v.map((x) => Math.round(Math.max(38, Math.min(242, grey + (x - grey) * keep)) / 8) * 8).map((x) => Math.min(255, x).toString(16).padStart(2, "0")).join(""); };
const attempt = (work) => { try { return work(); } catch { return null; } };       // one odd outline mustn't stop the city

export function cityParts(there, { lat = 0, lon = 0, radius, ground = new Ground(radius), measure = null }) {
  const parts = new Map(), counts = { buildings: 0, mapped: 0, measured: 0, guessed: 0, roads: 0, trees: 0, relief: 0 }; let triangles = 0;
  const bin = (name, paint) => { let p = parts.get(name); if (!p) { const [c, rough] = paint || PAINT[name]; parts.set(name, (p = { name, points: [], tris: [], paint: { colour: hex(c), rough, metal: 0 }, smooth: 25 })); } return p; };
  const add = (name, m, paint) => { if (!m.tris.length) return; const p = bin(name, paint), from = p.points.length; for (const q of m.points) p.points.push(q); for (const t of m.tris) p.tris.push([t[0] + from, t[1] + from, t[2] + from]); triangles += m.tris.length; };
  const put = (name, faces, paint) => { if (faces?.length) add(name, G.toTriangles(faces), paint); };

  // ---------- The round edge ----------
  const rim = Array.from({ length: 96 }, (_, i) => [radius * Math.cos((i * Math.PI) / 48), radius * Math.sin((i * Math.PI) / 48)]);
  function trimArea(ring) {
    if (ring.every((p) => Math.hypot(p[0], p[1]) < radius * 0.999)) return ring;
    let out = ring;
    for (let i = 0; i < rim.length && out.length; i++) {
      const a = rim[i], b = rim[(i + 1) % rim.length], side = (p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]), now = out; out = [];
      now.forEach((p, k) => { const q = now[(k + 1) % now.length], s = side(p), t = side(q); if (s >= 0) out.push(p); if (s >= 0 !== t >= 0) { const f = s / (s - t); out.push([p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f]); } });
    }
    return out;
  }
  const flat = (s) => attempt(() => { const o = trimArea(s.outer); return o.length < 3 || Math.abs(area(o)) < 2 ? [] : flatTriangles(o, s.holes.map(trimArea).filter((h) => h.length > 2 && Math.abs(area(h)) > 1)); }) || [];

  // ---------- Land and water ----------
  const wet = there.water.map((s) => ({ ...s, flat: flat(s) })).filter((s) => s.flat.length), sea = wet.filter((s) => s.kind === "sea");
  for (const s of wet.filter((w) => w.kind === "river")) ground.level(s.flat, null);
  for (const s of wet.filter((w) => w.kind === "lake")) { let low = Infinity; for (const t of s.flat) for (const p of t) low = Math.min(low, ground.at(p[0], p[1])); ground.level(s.flat, low); }
  for (const s of sea) ground.level(s.flat, 0);
  const [low, top] = ground.range(); ground.high.forEach((h, i) => (ground.high[i] = h - low)); counts.relief = top - low;
  add("ground", ground.drape(rim.map((p, i) => [[0, 0], p, rim[(i + 1) % rim.length]]), 0, { floor: -Math.max(6, radius * 0.03) }));
  for (const s of wet) add(s.kind === "sea" ? "sea" : "water", ground.drape(s.flat, s.kind === "sea" ? TOP.sea : TOP.water));
  const inShape = (p, s) => inside(p, s.outer) && !s.holes.some((h) => inside(p, h)), green = [];
  for (const s of there.areas) {
    const f = flat(s); if (!f.length) continue;
    add(s.kind, ground.drape(f, TOP[s.kind], { deep: s.kind === "pier" ? 2.2 : 0.5 }));
    if (["park", "wood", "wood_cover"].includes(s.kind)) green.push(s);
  }

  // ---------- Roads, rails and rivers ----------
  // Flat strips with neat corners. On land they are laid over the ground; on a bridge they keep their own height.
  function strip(pts, width, deep) {      // pts are [x, y, z]
    const p = pts.filter((q, i) => !i || Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]) > 0.05); if (p.length < 2) return [];
    const way = p.slice(1).map((q, i) => { const d = Math.hypot(q[0] - p[i][0], q[1] - p[i][1]); return [(q[0] - p[i][0]) / d, (q[1] - p[i][1]) / d]; }), L = [], R = [], h = width / 2;
    p.forEach((q, i) => {
      const a = way[Math.max(0, i - 1)], b = way[Math.min(way.length - 1, i)]; let n = [-(a[1] + b[1]), a[0] + b[0]]; const l = Math.hypot(...n);
      n = l < 0.3 ? [-b[1], b[0]] : [n[0] / l, n[1] / l]; const k = h / Math.max(0.5, Math.abs(-b[1] * n[0] + b[0] * n[1]));
      L.push([q[0] + n[0] * k, q[1] + n[1] * k, q[2]]); R.push([q[0] - n[0] * k, q[1] - n[1] * k, q[2]]);
    });
    const faces = [], up = (q) => q, low = (q) => [q[0], q[1], q[2] - deep], last = p.length - 1;
    for (let i = 0; i < last; i++) {
      const [a, b, c, d] = [R[i], R[i + 1], L[i + 1], L[i]];
      faces.push([up(a), up(b), up(c)], [up(a), up(c), up(d)], [low(c), low(b), low(a)], [low(d), low(c), low(a)], [low(a), low(b), up(b), up(a)], [low(c), low(d), up(d), up(c)]);
    }
    faces.push([low(L[0]), low(R[0]), up(R[0]), up(L[0])], [low(R[last]), low(L[last]), up(L[last]), up(R[last])]);
    return faces;
  }
  const laid = (pts, width) => { const s = []; for (const f of strip(pts.map((p) => [p[0], p[1], 0]), width, 1)) if (f.length === 3 && f.every((p) => p[2] === 0) && area(f) > 1e-6) s.push(f); return s; };
  const round = (p, r) => { const c = Array.from({ length: 14 }, (_, i) => [p[0] + r * Math.cos((i * Math.PI) / 7), p[1] + r * Math.sin((i * Math.PI) / 7)]); return c.slice(2).map((q, i) => [c[0], c[i + 1], q]); };
  const dashes = (run) => { const out = []; let left = 4; for (let i = 0; i + 1 < run.length; i++) { const a = run[i], b = run[i + 1], d = Math.hypot(b[0] - a[0], b[1] - a[1]), at = (s) => a.map((v, k) => v + ((b[k] - v) * s) / d); let s = left; for (; s + 3 < d; s += 9) out.push([at(s), at(s + 3)]); left = Math.max(0, s - d); } return out; };
  const bridges = there.lines.filter((l) => l.bridge && !l.river);
  { // How high each bridge is where bridges meet each other and the ground: never steeper than a road can climb
    const ends = [], find = (p) => { let n = ends.find((e) => Math.hypot(e.p[0] - p[0], e.p[1] - p[1]) < 1.2); if (!n) ends.push((n = { p, runs: [], land: false })); return n; };
    for (const b of bridges) { b.long = b.pts.slice(1).reduce((s, q, i) => s + Math.hypot(q[0] - b.pts[i][0], q[1] - b.pts[i][1]), 0); b.a = find(b.pts[0]); b.b = find(b.pts.at(-1)); b.a.runs.push(b); b.b.runs.push(b); b.a.cut ||= b.cutStart; b.b.cut ||= b.cutEnd; }
    if (ends.length) for (const l of there.lines) if (!l.bridge && !l.river) for (const p of [l.pts[0], l.pts.at(-1)]) for (const e of ends) if (Math.abs(e.p[0] - p[0]) < 1.2 && Math.abs(e.p[1] - p[1]) < 1.2) e.land = true;
    for (const e of ends) { if (e.runs.length === 1 && !e.cut) e.land = true; e.z = ground.at(...e.p); e.far = e.land ? 0 : 1e4; }
    for (let k = 0; k < 60; k++) for (const e of ends) if (!e.land) { let sum = 0, all = 0; for (const r of e.runs) { const o = r.a === e ? r.b : r.a, w = 1 / Math.max(1, r.long); sum += o.z * w; all += w; e.far = Math.min(e.far, o.far + r.long); } if (all) e.z = sum / all; }
  }
  const solid = [];                                    // where a pillar mustn't stand
  for (const l of there.lines) if (!l.bridge && l.kind !== "path") for (let i = 0; i + 1 < l.pts.length; i++) solid.push([l.pts[i], l.pts[i + 1], l.width / 2 + 1]);
  const blocked = (p) => solid.some(([a, b, w]) => { const d = [b[0] - a[0], b[1] - a[1]], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2 || 1))); return Math.hypot(p[0] - a[0] - d[0] * t, p[1] - a[1] - d[1] * t) < w; });
  for (const l of there.lines) {
    if (l.river && !l.small && wet.some((w) => w.kind === "river")) continue;             // the river's own shape is on the map already
    let drawn = false; const { kind, width } = l; let pts = l.pts;
    if (l.bridge && !l.river) {                        // points every few metres, each with its height
      const out = []; let s = 0, under = 0;
      const height = (p, s) => { const base = l.a.z + ((l.b.z - l.a.z) * s) / (l.long || 1), climb = Math.min((l.foot ? 4.2 : 5.5) * Math.min(4, l.level), (l.foot ? 0.3 : 0.06) * Math.min(l.a.far + s, l.b.far + l.long - s)), land = ground.at(p[0], p[1]); return Math.max(base, Math.min(base + climb, land + climb), land); };
      for (let i = 0; i + 1 < pts.length; i++) { const a = pts[i], b = pts[i + 1], d = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(d / 7)); for (let k = i ? 1 : 0; k <= n; k++) { const p = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]; out.push([...p, height(p, s + (d * k) / n) + TOP[kind]]); } s += d; }
      pts = out;
      if (width > 4 || kind === "rail") for (const p of pts) { if (++under % 4) continue; const h = p[2] - ground.at(p[0], p[1]); if (h > 3.2 && Math.hypot(p[0], p[1]) < radius - width && !blocked(p)) put("pillars", G.transform(G.cylinder(Math.min(1.4, 0.5 + width / 14), h + 0.2, { sides: 10 }), [[1, 0, 0, p[0]], [0, 1, 0, p[1]], [0, 0, 1, p[2] - h - 0.6]])); }
    }
    for (const run of inCircle(pts, radius - width / 2 - 0.3)) attempt(() => {
      if (l.bridge && !l.river) { put(kind, strip(run, width, 0.8)); if (kind === "main") for (const d of dashes(run)) put("lines", strip(d.map((p) => [p[0], p[1], p[2] + 0.05]), 0.28, 0.1)); }
      else {
        const f = laid(run, width); if (kind !== "rail" && kind !== "water") f.push(...round(run[0], width / 2 - 0.02), ...round(run.at(-1), width / 2 - 0.02));
        add(kind, ground.drape(f, TOP[kind])); if (kind === "main") add("lines", ground.drape(dashes(run).flatMap((d) => laid(d, 0.28)), TOP.main + 0.05, { deep: 0.1 }));
      }
      drawn = true;
    });
    if (drawn && !l.river && kind !== "rail") counts.roads++;
  }

  // ---------- Buildings ----------
  const wallPaint = (s) => outdoors(s.wall) || WALLS[Math.floor(chance(s.id) * WALLS.length)];
  const spread = (ring, by) => { const r = area(ring) < 0 ? ring.slice().reverse() : ring, n = r.length; return r.map((p, i) => { const a = r[(i + n - 1) % n], b = r[(i + 1) % n], u = Math.hypot(p[0] - a[0], p[1] - a[1]) || 1, v = Math.hypot(b[0] - p[0], b[1] - p[1]) || 1, m = [(p[1] - a[1]) / u + (b[1] - p[1]) / v, -(p[0] - a[0]) / u - (b[0] - p[0]) / v], k = Math.max(0.5, (m[0] ** 2 + m[1] ** 2) / 2); return [p[0] + (m[0] / k) * by, p[1] + (m[1] / k) * by]; }); };
  const outward = (faces) => (G.volume(faces) < 0 ? faces.map((f) => f.slice().reverse()) : faces);
  // Corners only: points on a straight wall don't count
  const corners = (r) => r.filter((p, i) => { const a = r[(i + r.length - 1) % r.length], b = r[(i + 1) % r.length], u = [p[0] - a[0], p[1] - a[1]], v = [b[0] - p[0], b[1] - p[1]]; return Math.abs(u[0] * v[1] - u[1] * v[0]) > 0.05 * Math.hypot(...u) * Math.hypot(...v); });
  function roof(shape, ring, z, high) {
    const c = middle(ring), peak = [c[0], c[1], z + high], base = ring.map((p) => [p[0], p[1], z]);
    if (shape === "dome" || shape === "onion") return G.loft(Array.from({ length: 7 }, (_, i) => { const a = (i / 6) * 1.5; return [z + high * Math.sin(a), ring.map((p) => [c[0] + (p[0] - c[0]) * Math.cos(a), c[1] + (p[1] - c[1]) * Math.cos(a)])]; }));
    if (ring.length === 4 && shape !== "pyramidal") {
      let q = base; const len = (i) => Math.hypot(q[i][0] - q[(i + 1) % 4][0], q[i][1] - q[(i + 1) % 4][1]);
      if (len(0) + len(2) < len(1) + len(3)) q = [q[1], q[2], q[3], q[0]];              // the ridge runs along the longer walls
      const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, z + high], e = mid(q[1], q[2]), f = mid(q[3], q[0]), inset = shape === "hipped" ? Math.min(0.45, (len(1) / 2) / Math.max(0.1, len(0))) : 0;
      const E = [e[0] + (f[0] - e[0]) * inset, e[1] + (f[1] - e[1]) * inset, e[2]], F = [f[0] + (e[0] - f[0]) * inset, f[1] + (e[1] - f[1]) * inset, f[2]];
      return outward([[q[2], q[1], q[0]], [q[3], q[2], q[0]], [q[0], q[1], E], [q[0], E, F], [q[2], q[3], F], [q[2], F, E], [q[1], q[2], E], [q[3], q[0], F]]);
    }
    return outward([...G.extrude(ring, 0.05).map((f) => f.map((p) => [p[0], p[1], p[2] + z - 0.05])).filter((f) => !f.every((p) => p[2] > z - 0.01)), ...base.map((p, i) => [p, base[(i + 1) % base.length], peak])].map((f) => f));
  }
  const over = new Set(); for (const s of there.buildings) if (s.outer.some((p) => Math.hypot(p[0], p[1]) >= radius)) over.add(s.parent || s.name);
  const fits = there.buildings.filter((s) => s.outer.length > 2 && !over.has(s.parent || s.name) && s.outer.every((p) => Math.hypot(p[0], p[1]) < radius)).map((s) => ({ ...s, size: Math.abs(area(s.outer)), mid: middle(s.outer) })).filter((s) => s.size > 4);
  const pieces = fits.filter((s) => s.part), whole = fits.filter((s) => !s.part);
  // Where a building is drawn in pieces, use the pieces and leave its plain outline out
  for (const b of whole) { let covered = 0; for (const p of pieces) if (p.parent ? p.parent === b.name : Math.hypot(p.mid[0] - b.mid[0], p.mid[1] - b.mid[1]) < 400 && inside(p.mid, b.outer)) { covered += p.size; p.of = b; } b.inPieces = covered >= 0.5 * b.size; }
  const seat = (s) => { if (s.of) return seat(s.of); if (!s.seat) { let lo = Infinity, sum = 0; for (const p of s.outer) { const h = ground.at(p[0], p[1]); lo = Math.min(lo, h); sum += h; } s.seat = { lo: lo - 0.6, at: sum / s.outer.length }; } return s.seat; };

  // Heights: from the map if it has them, then measured from space, then worked out from the size and the neighbours
  const crowd = new Map(), square = (p) => `${Math.round(p[0] / 60)},${Math.round(p[1] / 60)}`; for (const s of whole) crowd.set(square(s.mid), (crowd.get(square(s.mid)) || 0) + s.size);
  const flatRoofs = lat > 5 && lat < 38 && lon > -18 && lon < 80;                           // from Morocco to India houses have flat roofs
  function seen(s) {                                     // most of the roof, leaving out the lower dots along its edge
    if (!measure) return null; const x = s.outer.map((p) => p[0]), y = s.outer.map((p) => p[1]), a = Math.min(...x), b = Math.max(...x), c = Math.min(...y), d = Math.max(...y), gap = Math.max(1.5, Math.sqrt(s.size) / 12), found = []; let all = 0;
    for (let u = a + gap / 2; u < b; u += gap) for (let v = c + gap / 2; v < d; v += gap) if (inside([u, v], s.outer)) { const h = measure(u, v); if (h === null) continue; all++; if (h > 1.5) found.push(h); }
    return found.length < 1 || found.length < all * 0.25 ? null : Math.max(3, found.sort((p, q) => p - q)[Math.floor(found.length * 0.8)]);
  }
  function guess(s) {
    if (SHEDS.includes(s.use)) return 3; if (HOUSES.includes(s.use)) return 6.2; if (/church|cathedral|mosque|temple/.test(s.use)) return 14;
    const dense = Math.min(1, (crowd.get(square(s.mid)) || 0) / 3600), luck = chance(s.id + 7), floors = s.size < 45 ? 1 : s.size < 120 ? 1 + luck * 1.6 + dense : s.size < 1500 ? 2 + luck * 2 + dense * 3 : 2 + luck * 2 + dense * 1.5;
    return Math.round(floors) * FLOOR + 1;
  }
  const raise = (name, s, by, from, to, paint) => {   // an outline made into a block, a little wider if asked
    const outer = by ? spread(s.outer, by) : s.outer, faces = s.cut ? null : attempt(() => G.toTriangles(lift(G.extrude(outer, to - from, { holes: s.holes }), from)));
    add(name, faces && !G.openEdges(faces) ? faces : block(flatTriangles(outer, s.holes), from, to), paint);
  };
  const windows = [];
  const all = [...whole.filter((b) => !b.inPieces), ...pieces].sort((a, b) => Math.hypot(...a.mid) - Math.hypot(...b.mid));
  for (const s of all) attempt(() => {
    const small = HOUSES.includes(s.use), shed = SHEDS.includes(s.use), ring = corners(s.outer); let shape = s.roof || (small && !flatRoofs && ring.length === 4 && !s.holes.length ? "gabled" : "flat");
    if (!["gabled", "hipped", "pyramidal", "dome", "onion", "cone"].includes(shape) || s.holes.length || ring.length < 3) shape = "flat";
    if (["gabled", "hipped"].includes(shape) && ring.length !== 4) shape = shape === "hipped" && ring.length < 9 ? "pyramidal" : "flat";
    const across = Math.min(...ring.map((p, i) => Math.hypot(p[0] - ring[(i + 1) % ring.length][0], p[1] - ring[(i + 1) % ring.length][1]))), rise = shape === "flat" ? 0 : s.rise ?? Math.min(9, Math.max(1.4, (shape === "dome" ? 0.5 : 0.36) * (ring.length === 4 ? across : Math.sqrt(s.size))));
    let how = "mapped", total = s.height ?? (s.floors ? s.floors * FLOOR + 1 + rise : null); if (total === null) { how = "measured"; total = seen(s); } if (total === null) { how = "guessed"; total = guess(s) + rise; }
    total = Math.min(900, total); const here = seat(s), from = s.from > 0 ? here.at + s.from : here.lo, eaves = Math.max(from + 1, here.at + total - rise), slab = rise ? 0 : 0.35;
    const colour = wallPaint(s), name = "walls_" + (WALLS.indexOf(colour) >= 0 ? WALLS.indexOf(colour) + 1 : colour.slice(1));
    raise(name, s, 0, from, eaves - slab + 0.01, [colour, 0.85]);
    const top = outdoors(s.top), tiled = !top && rise && !s.part && total < 40 && !["dome", "onion"].includes(shape), cover = top ? "roofs_" + top.slice(1) : tiled ? "tiles" : ["roofs", "roofs", "roofs_light", "roofs_warm", "roofs_dark"][Math.floor(chance((s.of || s).id + 11) * 5)], paint = top ? [top, 0.8] : undefined;
    if (rise) put(cover, roof(shape, spread(ring, shape === "dome" ? 0 : 0.25), eaves, rise), paint);
    else raise(cover, s, 0.12, eaves - slab, eaves, paint);
    if (!shed && ring.length < 40) windows.push([s, here.at + Math.max(0, s.from || 0), eaves]);
    if (!s.part) { counts.buildings++; counts[how]++; } else if (s.of && !s.of.counted) { s.of.counted = true; counts.buildings++; counts[how]++; }
  });
  // Rows of windows, one for each floor, or one for every few floors of a tower. Nearest buildings first, while there is room.
  for (const [s, from, eaves] of windows) {
    if (triangles > BUDGET * 0.85) break; const high = eaves - from; if (high < 4.6) continue;
    attempt(() => { const floors = Math.floor((high - 1) / FLOOR), step = FLOOR * Math.ceil(floors / 26); for (let z = from + 1.15; z + step - 1.6 < eaves - 0.4; z += step) raise("glass", s, 0.05, z, z + step - 1.85); });
  }

  // ---------- Trees ----------
  const roofsNear = new Map(), cell = (p) => `${Math.floor(p[0] / 30)},${Math.floor(p[1] / 30)}`;
  for (const s of there.buildings) { const seen = new Set(); for (const p of s.outer) for (const dx of [-30, 0, 30]) for (const dy of [-30, 0, 30]) seen.add(cell([p[0] + dx, p[1] + dy])); for (const k of seen) (roofsNear.get(k) || roofsNear.set(k, []).get(k)).push(s.outer); }
  const roadsNear = new Map(); for (const l of there.lines) if (!l.bridge && l.kind !== "path") for (let i = 0; i + 1 < l.pts.length; i++) { const a = l.pts[i], b = l.pts[i + 1], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 15) || 1, seen = new Set(); for (let k = 0; k <= n; k++) for (const dx of [-15, 0, 15]) for (const dy of [-15, 0, 15]) seen.add(cell([a[0] + ((b[0] - a[0]) * k) / n + dx, a[1] + ((b[1] - a[1]) * k) / n + dy])); for (const k of seen) (roadsNear.get(k) || roadsNear.set(k, []).get(k)).push([a, b, l.width / 2]); }
  const onRoad = (p) => (roadsNear.get(cell(p)) || []).some(([a, b, w]) => { const d = [b[0] - a[0], b[1] - a[1]], t = Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2 || 1))); return Math.hypot(p[0] - a[0] - d[0] * t, p[1] - a[1] - d[1] * t) < w; });
  const free = (p) => Math.hypot(...p) < radius - 2 && !(roofsNear.get(cell(p)) || []).some((r) => inside(p, r)) && !wet.some((w) => inShape(p, w)) && !onRoad(p);
  const stands = there.trees.slice().sort((a, b) => Math.hypot(...a.p) - Math.hypot(...b.p)), planted = stands.length;
  for (const g of green) {
    const gap = g.kind === "park" ? 15 : g.kind === "wood" ? 8 : 11, x = g.outer.map((p) => p[0]), y = g.outer.map((p) => p[1]), lo = [Math.max(-radius, Math.min(...x)), Math.max(-radius, Math.min(...y))], hi = [Math.min(radius, Math.max(...x)), Math.min(radius, Math.max(...y))];
    if (g.kind === "park" && planted > 400) continue;     // where every tree is on the map, don't add more
    for (let i = lo[0]; i < hi[0]; i += gap) for (let j = lo[1]; j < hi[1]; j += gap) { const id = Math.round(i * 31 + j * 1777 + (g.id % 100000)), p = [i + chance(id) * gap, j + chance(id + 1) * gap]; if ((g.kind !== "park" || chance(id + 2) < 0.6) && inShape(p, g)) stands.push({ p, id, needle: g.needle }); }
  }
  for (const s of stands) {
    if (counts.trees >= 2200 || triangles > BUDGET * 1.1) break;
    if (!free(s.p)) continue;
    const z = ground.at(s.p[0], s.p[1]), high = Math.min(30, s.high || 5 + 4.5 * chance(s.id + 3)), wide = high * (0.26 + 0.08 * chance(s.id + 4)), at = (f, up) => G.transform(f, [[1, 0, 0, s.p[0]], [0, 1, 0, s.p[1]], [0, 0, 1, z + up]]);
    put("trunks", at(G.cylinder(high * 0.035, high * 0.45 + 0.3, { sides: 5 }), -0.3));
    if (s.needle) put("needles", at(G.cylinder(wide * 0.8, high * 0.8, { top: 0, sides: 8 }), high * 0.2));
    else put(chance(s.id + 5) < 0.5 ? "leaves" : "leaves_light", G.transform(G.sphere(1, { sides: 8 }), [[wide, 0, 0, s.p[0]], [0, wide, 0, s.p[1]], [0, 0, high * 0.36, z + high * 0.64]]));
    counts.trees++;
  }
  return { parts: [...parts.values()].map((p) => ({ name: p.name, mesh: { points: p.points, tris: p.tris }, paint: p.paint, smooth: p.smooth })), counts, triangles };
}
