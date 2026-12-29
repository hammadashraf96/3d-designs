// Turns OpenStreetMap data into a model of a round piece of a city. Copyright © 2026 Hammad Ashraf. All rights reserved.
//
// cityParts(elements, { lat, lon, radius }) returns { parts, counts }. elements are OpenStreetMap nodes, ways and
// relations as its JSON gives them. Everything is in metres, x east, y north, z up, with the picked point at 0, 0.
import * as G from "./geometry.js";

const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const PAINT = {
  ground: ["#d9d4c7", 0.95], sea: ["#4f93b8", 0.18], water: ["#4f93b8", 0.18], park: ["#9dbb7a", 0.95], wood: ["#7fa364", 0.95], sand: ["#e4d6ac", 0.95], paved: ["#cbc6ba", 0.9], pitch: ["#84ad6c", 0.9],
  path: ["#ece6d8", 0.9], street: ["#8b8d91", 0.9], road: ["#73767b", 0.9], main: ["#5d6066", 0.9], lines: ["#f2efe6", 0.7], rail: ["#6b5a4e", 0.8],
  roofs: ["#8d8a86", 0.85], tiles: ["#a5553f", 0.8], glass: ["#5b7486", 0.2], trunks: ["#6e5540", 0.95], leaves: ["#6b9450", 0.9], leaves_light: ["#86a95c", 0.9], needles: ["#4d7550", 0.9],
};
const WALLS = ["#e6dccb", "#d8c3a5", "#c9b8a8", "#cfd2d3", "#b9a08a", "#c98f72", "#e9e4da", "#a9b0b5"];
const TOP = { sea: 0.08, park: 0.1, wood: 0.12, sand: 0.12, pitch: 0.16, paved: 0.14, water: 0.18, path: 0.24, street: 0.28, road: 0.32, main: 0.36 };   // so that nothing flickers against what lies under it
const ROADS = {   // width in metres and which layer
  motorway: [15, "main"], trunk: [13, "main"], primary: [12, "main"], secondary: [10, "main"], tertiary: [8.5, "road"], motorway_link: [6, "main"], trunk_link: [6, "main"], primary_link: [6, "main"], secondary_link: [6, "road"], tertiary_link: [5.5, "road"],
  residential: [7, "street"], unclassified: [6.5, "street"], living_street: [6, "street"], road: [6, "street"], service: [3.6, "street"], busway: [6, "road"],
  pedestrian: [5, "path"], track: [2.6, "path"], cycleway: [2.4, "path"], footway: [1.8, "path"], path: [1.6, "path"], steps: [2, "path"], bridleway: [2, "path"],
};
const FLOOR = 3.2, BUDGET = 700000;                    // metres per floor; most triangles in one model

const chance = (n) => { let x = Math.imul((n % 2147483647) ^ 0x9e3779b9, 0x45d9f3b); x ^= x >>> 16; x = Math.imul(x, 0x2c1b3c6d); return ((x ^ (x >>> 15)) >>> 0) / 4294967296; };
const area = (r) => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
const middle = (r) => { let x = 0, y = 0, a = 0; r.forEach((p, i) => { const q = r[(i + 1) % r.length], c = p[0] * q[1] - q[0] * p[1]; a += c; x += (p[0] + q[0]) * c; y += (p[1] + q[1]) * c; }); return Math.abs(a) < 1e-9 ? r[0] : [x / (3 * a), y / (3 * a)]; };
const inside = ([x, y], r) => { let hit = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) hit = !hit; return hit; };
const lift = (faces, z) => G.transform(faces, [[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, z]]);
const metres = (v) => { const m = String(v ?? "").replace(",", ".").match(/(\d+(?:\.\d+)?)\s*(ft|'|feet)?/); return m ? m[1] * (m[2] ? 0.3048 : 1) : null; };

export function cityParts(elements, { lat, lon, radius }) {
  const East = 111320 * Math.cos((lat * Math.PI) / 180), North = 110574;
  const spots = new Map(), ways = new Map(), relations = [], trees = [];
  for (const e of elements) if (e.type === "node") { spots.set(e.id, [(e.lon - lon) * East, (e.lat - lat) * North]); if (e.tags?.natural === "tree") trees.push(e); }
  for (const e of elements) { if (e.type === "way") ways.set(e.id, { id: e.id, tags: e.tags || {}, ids: e.nodes || [] }); else if (e.type === "relation") relations.push(e); }
  const line = (ids) => ids.map((i) => spots.get(i)).filter(Boolean);

  const parts = new Map(), counts = { buildings: 0, roads: 0, trees: 0 }; let triangles = 0;
  const put = (name, faces, paint) => {
    if (!faces?.length) return;
    let p = parts.get(name); if (!p) { const [c, rough] = paint || PAINT[name]; parts.set(name, (p = { name, points: [], tris: [], paint: { colour: hex(c), rough, metal: 0 }, smooth: 25 })); }
    const m = G.toTriangles(faces), from = p.points.length;
    for (const q of m.points) p.points.push(q); for (const t of m.tris) p.tris.push([t[0] + from, t[1] + from, t[2] + from]);
    triangles += m.tris.length;
  };
  const attempt = (work) => { try { return work(); } catch { return null; } };       // one odd outline mustn't stop the city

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
  // The stretches of a line inside the circle, each with its first and last point on the edge where it was cut
  function trimLine(pts, r = radius) {
    const out = []; let run = [];
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], b = pts[i + 1], d = [b[0] - a[0], b[1] - a[1]], A = d[0] ** 2 + d[1] ** 2, B = a[0] * d[0] + a[1] * d[1], root = B * B - A * (a[0] ** 2 + a[1] ** 2 - r * r);
      if (A < 1e-12) continue;
      if (root <= 0) { run = []; continue; }
      const s = Math.max(0, (-B - Math.sqrt(root)) / A), e = Math.min(1, (-B + Math.sqrt(root)) / A);
      if (s >= e) { if (run.length > 1) out.push(run); run = []; continue; }
      const at = (t) => (t === 0 ? a : t === 1 ? b : [a[0] + d[0] * t, a[1] + d[1] * t]);
      if (!run.length || s > 0) { if (run.length > 1) out.push(run); run = [at(s)]; }
      run.push(at(e)); if (e < 1) { out.push(run); run = []; }
    }
    if (run.length > 1) out.push(run);
    return out;
  }

  // ---------- Areas: closed ways, and relations put together from several ways ----------
  function rings(lists) {
    const open = lists.map((l) => l.slice()).filter((l) => l.length > 1), done = [];
    while (open.length) {
      let now = open.pop(), grew = true;
      while (now[0] !== now.at(-1) && grew) {
        grew = false;
        for (let i = 0; i < open.length; i++) {
          const o = open[i], tail = now.at(-1);
          if (o[0] === tail || o.at(-1) === tail) { now = now.concat((o[0] === tail ? o : o.slice().reverse()).slice(1)); open.splice(i, 1); grew = true; break; }
        }
      }
      if (now[0] === now.at(-1) && now.length > 3) done.push(line(now.slice(0, -1)));
    }
    return done.filter((r) => r.length > 2);
  }
  const shapes = [], used = new Set();                  // { id, tags, outer, holes }
  for (const r of relations) {
    if (!["multipolygon", "building"].includes(r.tags?.type)) continue;
    const pick = (role) => (r.members || []).filter((m) => m.type === "way" && ways.has(m.ref) && (role === "inner" ? m.role === "inner" : !["inner", "part"].includes(m.role)));
    const outer = pick("outer"), holes = rings(pick("inner").map((m) => ways.get(m.ref).ids)), tags = { ...(outer.length === 1 ? ways.get(outer[0].ref).tags : {}), ...r.tags };
    for (const o of rings(outer.map((m) => ways.get(m.ref).ids))) shapes.push({ id: r.id, tags, outer: o, holes: holes.filter((h) => inside(h[0], o)) });
    for (const m of outer) used.add(m.ref);
  }
  for (const w of ways.values()) if (w.ids.length > 3 && w.ids[0] === w.ids.at(-1) && !used.has(w.id)) { const o = line(w.ids.slice(0, -1)); if (o.length > 2) shapes.push({ id: w.id, tags: w.tags, outer: o, holes: [] }); }

  const slab = (name, outer, holes = []) => attempt(() => {
    const o = trimArea(outer); if (o.length < 3 || Math.abs(area(o)) < 2) return;
    put(name, lift(G.extrude(o, TOP[name] + 0.5, { holes: holes.map(trimArea).filter((h) => h.length > 2 && Math.abs(area(h)) > 1) }), -0.5));
  });
  const groundKind = (t) => {
    if (t.natural === "water" || t.waterway === "riverbank" || t.landuse === "basin" || t.landuse === "reservoir" || t.leisure === "swimming_pool") return "water";
    if (t.landuse === "forest" || t.natural === "wood") return "wood";
    if (["pitch", "track"].includes(t.leisure)) return "pitch";
    if (["park", "garden", "golf_course", "playground"].includes(t.leisure) || ["grass", "meadow", "village_green", "recreation_ground", "cemetery", "orchard", "allotments"].includes(t.landuse) || ["grassland", "scrub", "heath"].includes(t.natural)) return "park";
    if (["beach", "sand"].includes(t.natural)) return "sand";
    if (t.place === "square" || t.amenity === "parking" || (t.area === "yes" && t.highway)) return "paved";
    return null;
  };

  // ---------- Ground and sea ----------
  put("ground", lift(G.extrude(rim, 6), -6));
  const shore = [];
  { // Coastlines have land on their left and sea on their right, so follow each one, then go round the edge clockwise to the next
    const lists = [...ways.values()].filter((w) => w.tags.natural === "coastline").map((w) => w.ids.slice());
    for (let i = 0; i < lists.length; i++) for (let j = 0; j < lists.length; j++) if (i !== j && lists[i] && lists[j] && lists[i].at(-1) === lists[j][0] && lists[i][0] !== lists[i].at(-1)) { lists[i] = lists[i].concat(lists[j].slice(1)); lists[j] = null; j = -1; }
    const cuts = [], islands = [];
    for (const l of lists.filter(Boolean)) { const p = line(l); if (l[0] === l.at(-1) && p.every((q) => Math.hypot(...q) < radius)) islands.push(p.slice(0, -1)); else cuts.push(...trimLine(p)); }
    const open = cuts.filter((c) => [c[0], c.at(-1)].every((p) => Math.abs(Math.hypot(...p) - radius) < 0.01)), turn = (p) => Math.atan2(p[1], p[0]), back = (a, b) => (a - b + 4 * Math.PI) % (2 * Math.PI);
    const left = new Set(open);
    while (left.size) {
      const first = left.values().next().value, ring = []; let c = first;
      do {
        left.delete(c); ring.push(...c);
        const from = turn(c.at(-1)), next = open.reduce((best, o) => (back(from, turn(o[0])) < back(from, turn(best[0])) ? o : best), first), sweep = back(from, turn(next[0])), n = Math.floor(sweep / 0.07);
        for (let i = 1; i <= n; i++) ring.push([radius * Math.cos(from - (sweep * i) / (n + 1)), radius * Math.sin(from - (sweep * i) / (n + 1))]);
        c = next;
      } while (c !== first && left.has(c));
      shore.push({ outer: ring, holes: islands.filter((h) => inside(h[0], ring)) });
    }
    if (!open.length && islands.length) shore.push({ outer: rim, holes: islands });
    for (const s of shore) attempt(() => put("sea", lift(G.extrude(s.outer, TOP.sea + 0.5, { holes: s.holes }), -0.5)));
  }
  const atSea = (p) => shore.some((s) => inside(p, s.outer) && !s.holes.some((h) => inside(p, h)));
  const green = [], wet = [];
  for (const s of shapes) {
    if (s.tags.building || s.tags["building:part"]) continue;
    const kind = groundKind(s.tags); if (!kind) continue;
    slab(kind, s.outer, s.holes);
    if (kind === "park" || kind === "wood") green.push({ ...s, kind }); if (kind === "water") wet.push(s);
  }

  // ---------- Roads, rails and rivers: flat strips with neat corners ----------
  function strip(pts, width, z, deep = 0.5) {
    const p = pts.filter((q, i) => !i || Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]) > 0.05); if (p.length < 2) return [];
    const way = p.slice(1).map((q, i) => { const d = Math.hypot(q[0] - p[i][0], q[1] - p[i][1]); return [(q[0] - p[i][0]) / d, (q[1] - p[i][1]) / d]; }), L = [], R = [], h = width / 2;
    p.forEach((q, i) => {
      const a = way[Math.max(0, i - 1)], b = way[Math.min(way.length - 1, i)]; let n = [-(a[1] + b[1]), a[0] + b[0]]; const l = Math.hypot(...n);
      n = l < 0.3 ? [-b[1], b[0]] : [n[0] / l, n[1] / l]; const k = h / Math.max(0.5, Math.abs(-b[1] * n[0] + b[0] * n[1]));
      L.push([q[0] + n[0] * k, q[1] + n[1] * k]); R.push([q[0] - n[0] * k, q[1] - n[1] * k]);
    });
    const faces = [], up = (q) => [q[0], q[1], z], low = (q) => [q[0], q[1], z - deep], last = p.length - 1;
    for (let i = 0; i < last; i++) {
      const [a, b, c, d] = [R[i], R[i + 1], L[i + 1], L[i]];
      faces.push([up(a), up(b), up(c)], [up(a), up(c), up(d)], [low(c), low(b), low(a)], [low(d), low(c), low(a)], [low(a), low(b), up(b), up(a)], [low(c), low(d), up(d), up(c)]);
    }
    faces.push([low(L[0]), low(R[0]), up(R[0]), up(L[0])], [low(R[last]), low(L[last]), up(L[last]), up(R[last])]);
    return faces;
  }
  const disc = (p, r, z) => G.transform(G.cylinder(r, 0.5, { sides: 14 }), [[1, 0, 0, p[0]], [0, 1, 0, p[1]], [0, 0, 1, z - 0.5]]);
  for (const w of ways.values()) {
    const t = w.tags; if (["yes", "building_passage"].includes(t.tunnel) || t.location === "underground" || Number(t.layer) < 0 || t.indoor === "yes") continue;
    const road = ROADS[t.highway], rail = ["rail", "light_rail", "tram", "narrow_gauge"].includes(t.railway), river = { river: 12, canal: 9, stream: 2.5 }[t.waterway];
    if (!road && !rail && !river) continue;
    if (road && t.area === "yes") continue;
    if (river && wet.length && t.waterway !== "stream" && !t.width) continue;             // the river's own shape is on the map already
    const pts = line(w.ids); if (pts.length < 2) continue;
    const kind = road ? road[1] : rail ? "rail" : "water", lanes = +t.lanes || 0;
    const width = Math.min(60, (road || river) && metres(t.width) ? metres(t.width) : road ? (lanes > 2 && kind !== "path" ? Math.max(road[0], lanes * 3.1) : road[0]) : rail ? 1.9 : river);
    let drawn = false;
    for (const run of trimLine(pts, radius - width / 2 - 0.3)) attempt(() => {
      const z = TOP[kind] ?? 0.42;
      put(kind, strip(run, width, z)); drawn = true;
      if (road) { put(kind, disc(run[0], width / 2 - 0.02, z - 0.004)); put(kind, disc(run.at(-1), width / 2 - 0.02, z - 0.004)); }
      if (kind === "main") {  // a broken line down the middle
        let left = 4; for (let i = 0; i + 1 < run.length; i++) { const [a, b] = [run[i], run[i + 1]], d = Math.hypot(b[0] - a[0], b[1] - a[1]), at = (s) => [a[0] + ((b[0] - a[0]) * s) / d, a[1] + ((b[1] - a[1]) * s) / d]; let s = left; for (; s + 3 < d; s += 9) put("lines", strip([at(s), at(s + 3)], 0.28, z + 0.05, 0.1)); left = Math.max(0, s - d); }
      }
    });
    if (drawn && road) counts.roads++;
  }

  // ---------- Buildings ----------
  const wallPaint = (s) => { const c = String(s.tags["building:colour"] || "").toLowerCase(); return /^#[0-9a-f]{6}$/.test(c) ? c : WALLS[Math.floor(chance(s.id) * WALLS.length)]; };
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
  const near = (s) => { const c = middle(s.outer); return Math.hypot(...c) < radius - 2 && s.outer.every((p) => Math.hypot(...p) < radius * 1.0 + 0) ? c : null; };
  const pieces = shapes.filter((s) => s.tags["building:part"] && s.tags["building:part"] !== "no" && near(s));
  const whole = shapes.filter((s) => s.tags.building && s.tags.building !== "no" && !["underground"].includes(s.tags.location) && near(s));
  // Where a building is drawn in pieces, use the pieces and leave its plain outline out
  const plain = whole.filter((b) => { let covered = 0; for (const p of pieces) if (inside(middle(p.outer), b.outer)) covered += Math.abs(area(p.outer)); return covered < 0.5 * Math.abs(area(b.outer)); });
  const all = [...plain, ...pieces].sort((a, b) => Math.hypot(...middle(a.outer)) - Math.hypot(...middle(b.outer)));
  for (const s of all) attempt(() => {
    const t = s.tags, size = Math.abs(area(s.outer)); if (size < 4) return;
    const small = ["house", "detached", "semidetached_house", "terrace", "bungalow", "cabin", "farm", "hut"].includes(t.building), shed = ["garage", "garages", "shed", "carport", "kiosk", "roof", "service"].includes(t.building);
    const floors = +t["building:levels"] || 0, guess = shed ? 3 : small ? 6.2 : t.building === "church" || t.building === "cathedral" ? 16 : size < 90 ? 6 : 8 + Math.floor(chance(s.id + 7) * 3) * FLOOR + Math.min(8, size / 400);
    const ring = corners(s.outer); let shape = t["roof:shape"] || (small && ring.length === 4 && !s.holes.length ? "gabled" : "flat");
    if (!["gabled", "hipped", "pyramidal", "dome", "onion", "cone"].includes(shape) || s.holes.length || ring.length < 3) shape = "flat";
    if (["gabled", "hipped"].includes(shape) && ring.length !== 4) shape = shape === "hipped" && ring.length < 9 ? "pyramidal" : "flat";
    const across = Math.min(...ring.map((p, i) => Math.hypot(p[0] - ring[(i + 1) % ring.length][0], p[1] - ring[(i + 1) % ring.length][1]))), rise = shape === "flat" ? 0 : metres(t["roof:height"]) ?? Math.min(9, Math.max(1.4, (shape === "dome" ? 0.5 : 0.36) * (ring.length === 4 ? across : Math.sqrt(size))));
    const total = Math.min(900, metres(t.height) ?? metres(t["building:height"]) ?? (floors ? floors * FLOOR + 1 + (rise ? rise : 0) : guess + rise)), from = metres(t.min_height) ?? (+t["building:min_level"] || 0) * FLOOR, walls = Math.max(1, total - rise - from);
    if (triangles > BUDGET) return;
    const colour = wallPaint(s), name = "walls_" + (WALLS.indexOf(colour) >= 0 ? WALLS.indexOf(colour) + 1 : colour.slice(1)), slabHigh = rise ? 0 : 0.35;
    put(name, lift(G.extrude(s.outer, walls - slabHigh + 0.01, { holes: s.holes }), from), [colour, 0.85]);
    if (rise) put(["dome", "onion"].includes(shape) ? "roofs" : "tiles", roof(shape, spread(ring, shape === "dome" ? 0 : 0.25), from + walls, rise));
    else put("roofs", lift(G.extrude(spread(s.outer, 0.12), slabHigh, { holes: s.holes }), from + walls - slabHigh));
    // Rows of windows, one for each floor
    if (!shed && walls > 5 && ring.length < 40 && triangles < BUDGET * 0.7) { const band = spread(s.outer, 0.05), rows = Math.min(90, Math.floor((walls - 1) / FLOOR)); for (let i = 0; i < rows; i++) put("glass", lift(G.extrude(band, 1.35, { holes: s.holes }), from + i * FLOOR + 1.15)); }
    if (!t["building:part"]) counts.buildings++;
  });
  if (!counts.buildings) counts.buildings = all.length;

  // ---------- Trees ----------
  const roofsNear = new Map(), cell = (p) => `${Math.floor(p[0] / 30)},${Math.floor(p[1] / 30)}`;
  for (const s of whole) { const seen = new Set(); for (const p of s.outer) for (const dx of [-30, 0, 30]) for (const dy of [-30, 0, 30]) seen.add(cell([p[0] + dx, p[1] + dy])); for (const k of seen) (roofsNear.get(k) || roofsNear.set(k, []).get(k)).push(s.outer); }
  const free = (p) => Math.hypot(...p) < radius - 2 && !(roofsNear.get(cell(p)) || []).some((r) => inside(p, r)) && !wet.some((w) => inside(p, w.outer) && !w.holes.some((h) => inside(p, h))) && !atSea(p);
  const stands = trees.map((e) => ({ p: spots.get(e.id), id: e.id, needle: e.tags.leaf_type === "needleleaved", high: metres(e.tags.height) }));
  for (const w of ways.values()) if (w.tags.natural === "tree_row") { const p = line(w.ids); for (let i = 0; i + 1 < p.length; i++) { const d = Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]); for (let s = 0; s < d; s += 8) stands.push({ p: [p[i][0] + ((p[i + 1][0] - p[i][0]) * s) / d, p[i][1] + ((p[i + 1][1] - p[i][1]) * s) / d], id: w.id + i * 97 + s }); } }
  for (const g of green) {
    const gap = g.kind === "wood" ? 8 : 15, x = g.outer.map((p) => p[0]), y = g.outer.map((p) => p[1]), lo = [Math.max(-radius, Math.min(...x)), Math.max(-radius, Math.min(...y))], hi = [Math.min(radius, Math.max(...x)), Math.min(radius, Math.max(...y))];
    for (let i = lo[0]; i < hi[0]; i += gap) for (let j = lo[1]; j < hi[1]; j += gap) { const id = Math.round(i * 31 + j * 1777 + g.id), p = [i + chance(id) * gap, j + chance(id + 1) * gap]; if ((g.kind === "wood" || chance(id + 2) < 0.6) && inside(p, g.outer) && !g.holes.some((h) => inside(p, h))) stands.push({ p, id, needle: g.tags.leaf_type === "needleleaved" }); }
  }
  for (const s of stands) {
    if (counts.trees >= 1800 || triangles > BUDGET * 1.1) break;
    if (!s.p || !free(s.p)) continue;
    const high = Math.min(30, s.high || 5 + 4.5 * chance(s.id + 3)), wide = high * (0.26 + 0.08 * chance(s.id + 4)), at = (f, z) => G.transform(f, [[1, 0, 0, s.p[0]], [0, 1, 0, s.p[1]], [0, 0, 1, z]]);
    put("trunks", at(G.cylinder(high * 0.035, high * 0.45, { sides: 5 }), 0));
    if (s.needle) put("needles", at(G.cylinder(wide * 0.8, high * 0.8, { top: 0, sides: 8 }), high * 0.2));
    else put(chance(s.id + 5) < 0.5 ? "leaves" : "leaves_light", G.transform(G.sphere(1, { sides: 8 }), [[wide, 0, 0, s.p[0]], [0, wide, 0, s.p[1]], [0, 0, high * 0.36, high * 0.64]]));
    counts.trees++;
  }
  return { parts: [...parts.values()].map((p) => ({ name: p.name, mesh: { points: p.points, tris: p.tris }, paint: p.paint, smooth: p.smooth })), counts, triangles };
}
