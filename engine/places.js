// Fetches what is on the map around a place and sorts it for the city builder. Copyright © 2026 Hammad Ashraf. All rights reserved.
//
// First choice: Overture's free world map, which adds building outlines traced from satellite pictures (by Google and
// Microsoft) to OpenStreetMap, so cities that few people have mapped still have their buildings. Second choice: OpenStreetMap.
// Both end up as the same lists, in metres from the picked point, x east and y north:
//   areas   [{ id, kind, outer, holes }]          water   [{ id, kind: sea | lake | river, outer, holes }]
//   lines   [{ id, kind, width, main, pts, bridge, foot, cut }]      trees   [{ id, p, high, needle }]
//   buildings [{ id, outer, holes, part, parent, cut, use, height, floors, from, roof, rise, wall, top }]
import { TileFile } from "./tiles.js";
const OVERTURE = "https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/";
const OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];

const ROADS = {   // width in metres and which layer
  motorway: [15, "main"], trunk: [13, "main"], primary: [12, "main"], secondary: [10, "main"], tertiary: [8.5, "road"], motorway_link: [6, "main"], trunk_link: [6, "main"], primary_link: [6, "main"], secondary_link: [6, "road"], tertiary_link: [5.5, "road"],
  residential: [7, "street"], unclassified: [6.5, "street"], living_street: [5.5, "street"], road: [6, "street"], unknown: [5, "street"], service: [3.6, "street"], busway: [6, "road"],
  pedestrian: [5, "path"], track: [2.6, "path"], cycleway: [2.4, "path"], footway: [1.8, "path"], path: [1.6, "path"], steps: [2, "path"], bridleway: [2, "path"],
};
const RIVERS = { river: 12, canal: 8, stream: 2.5, drain: 2.5, ditch: 1.5, tidal_channel: 6 };
const KINDS = {};
for (const [kind, words] of Object.entries({
  park: "park dog_park garden grass recreation_ground playground golf_course village_green cemetery grave_yard meadow orchard allotments flowerbed shrubbery scrub shrub heath grassland fell farmland wetland nature_reserve fairway",
  wood: "wood forest", sand: "sand beach dune shingle", rock: "bare_rock rock scree cliff stone", pitch: "pitch track green tee", paved: "pedestrian plaza square parking quay apron helipad breakwater platform", pier: "pier groyne",
})) for (const w of words.split(" ")) KINDS[w] = kind;
const LAKES = "water lake pond reservoir basin swimming_pool reflecting_pool lagoon oxbow moat wastewater fountain dock", RIVER_AREAS = "river canal stream riverbank tidal_channel";

const read = (v, or) => { try { return v ? JSON.parse(v) : or; } catch { return or; } };
export const metres = (v) => { const m = String(v ?? "").replace(",", ".").match(/(\d+(?:\.\d+)?)\s*(ft|'|feet)?/); return m ? m[1] * (m[2] ? 0.3048 : 1) : null; };
const size = (r) => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
const code = (s) => { let h = 7; for (const c of String(s)) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0; return Math.abs(h); };      // a number that stays the same for the same building
const hold = (poly, lo, hi) => {   // the part of an outline between two values of x and y
  let now = poly;
  for (const [axis, way, at] of [[0, 1, lo], [0, -1, hi], [1, 1, lo], [1, -1, hi]]) {
    const out = [];
    now.forEach((p, i) => { const q = now[(i + 1) % now.length], s = (p[axis] - at) * way, t = (q[axis] - at) * way; if (s >= 0) out.push(p); if ((s > 0 && t < 0) || (s < 0 && t > 0)) { const f = s / (s - t); out.push([p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f]); } });
    now = out;
  }
  return now;
};
const empty = () => ({ areas: [], water: [], lines: [], trees: [], buildings: [] });

// ---------- Overture ----------
let newest = null;
const release = () => (newest ??= fetch(OVERTURE + "?list-type=2&prefix=tiles/&delimiter=/").then((r) => r.text()).then((t) => { const all = [...t.matchAll(/<Prefix>(tiles\/\d{4}-\d\d-\d\d\.\d+\/)<\/Prefix>/g)].map((m) => m[1]).sort(); if (!all.length) throw new Error("no map"); const make = (n) => new TileFile(OVERTURE + all.at(-1) + n + ".pmtiles"); return { buildings: make("buildings"), base: make("base"), transportation: make("transportation") }; }).catch((e) => { newest = null; throw e; }));

async function fromOverture({ lat, lon, radius }) {
  const files = await release(), out = empty(), East = 111320 * Math.cos((lat * Math.PI) / 180), North = 110574;
  const mercator = (la) => { const s = Math.sin((la * Math.PI) / 180); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
  // Every tile that the circle touches, with a function from its own units to metres
  async function each(file, work) {
    await file.open(); const n = 2 ** file.top, dx = (radius * 1.12) / East, dy = (radius * 1.12) / North, jobs = [];
    for (let y = Math.floor(mercator(lat + dy) * n); y <= Math.floor(mercator(lat - dy) * n); y++) for (let x = Math.floor(((lon - dx + 180) / 360) * n); x <= Math.floor(((lon + dx + 180) / 360) * n); x++)
      jobs.push(file.tile(file.top, ((x % n) + n) % n, y).then((layers) => layers && [layers, (s) => (p) => [(((x + p[0] / s) / n) * 360 - 180 - lon) * East, ((Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + p[1] / s)) / n))) * 180) / Math.PI - lat) * North]]));
    for (const t of await Promise.all(jobs)) if (t) work(...t);
  }
  const shapes = (item) => { const list = []; for (const l of item.lines) { const r = l.slice(0, -1).length > 2 && l[0][0] === l.at(-1)[0] && l[0][1] === l.at(-1)[1] ? l.slice(0, -1) : l; if (r.length < 3) continue; if (size(r) > 0 || !list.length) list.push({ outer: r, holes: [] }); else list.at(-1).holes.push(r); } return list; };
  const inTile = (s, z, place) => { const o = hold(s.outer, 0, z); return o.length < 3 ? null : { outer: o.map(place), holes: s.holes.map((h) => hold(h, 0, z)).filter((h) => h.length > 2).map((h) => h.map(place)) }; };
  const near = (r) => { let x = Infinity, X = -Infinity, y = Infinity, Y = -Infinity; for (const p of r) { x = Math.min(x, p[0]); X = Math.max(X, p[0]); y = Math.min(y, p[1]); Y = Math.max(Y, p[1]); } const m = radius * 1.12; return x < m && X > -m && y < m && Y > -m; };

  const seen = new Set();
  const buildings = (layers, to) => {
    for (const name of ["building", "building_part"]) {
      const layer = layers[name]; if (!layer) continue; const z = layer.size, place = to(z), edge = z / 64;
      for (const item of layer.items) {
        const t = item.tags; if (item.kind !== 3 || t.is_underground) continue;
        for (const [k, s] of shapes(item).entries()) {
          // A building on the border is in both tiles. Take it whole from one of them, or else a piece from each.
          const cut = s.outer.some((p) => p[0] <= -edge || p[1] <= -edge || p[0] >= z + edge || p[1] >= z + edge), key = t.id + "/" + k;
          if (!cut && seen.has(key)) continue; if (!cut) seen.add(key);
          const shape = cut ? inTile(s, z, place) : { outer: s.outer.map(place), holes: s.holes.map((h) => h.map(place)) };
          if (!shape || !near(shape.outer)) continue;
          out.buildings.push({ id: code(key), key, name: t.id, ...shape, cut, part: name === "building_part", parent: t.building_id, use: t.class || t.subtype || "", height: t.height || null, floors: t.num_floors || null, from: t.min_height ?? (t.min_floor ? t.min_floor * 3.2 : 0), roof: t.roof_shape, rise: t.roof_height ?? null, wall: t.facade_color, top: t.roof_color });
        }
      }
    }
  };
  const base = (layers, to) => {
    for (const name of ["land_cover", "land_use", "land", "water", "infrastructure"]) {
      const layer = layers[name]; if (!layer) continue; const z = layer.size, place = to(z);
      for (const item of layer.items) {
        const t = item.tags, word = t.class || t.subtype, id = code(t.id); if (t.level < 0) continue;
        if (item.kind === 1) { if (word === "tree" && name === "land") for (const p of item.lines) if (p[0][0] >= 0 && p[0][1] >= 0 && p[0][0] < z && p[0][1] < z) { const tags = read(t.source_tags, {}); out.trees.push({ id, p: place(p[0]), high: metres(tags.height), needle: tags.leaf_type === "needleleaved" }); } continue; }
        if (item.kind === 2) {
          if (word === "tree_row") for (const l of item.lines) row(out, id, l.map(place));
          if (name === "water" && RIVERS[word] && !/tunnel|culvert/.test(t.source_tags || "")) for (const l of item.lines) out.lines.push({ id, kind: "water", width: metres(read(t.source_tags, {}).width) || RIVERS[word], pts: l.map(place), river: true, small: RIVERS[word] < 5 });
          if (word === "runway" || word === "taxiway") for (const l of item.lines) out.lines.push({ id, kind: "road", width: word === "runway" ? 45 : 18, pts: l.map(place) });
          continue;
        }
        const wet = name === "water" ? (word === "ocean" || word === "sea" ? "sea" : RIVER_AREAS.split(" ").includes(word) ? "river" : LAKES.split(" ").includes(word) ? "lake" : null) : null;
        const kind = name === "land_cover" ? { forest: "wood_cover", mangrove: "wood_cover", grass: "green_cover", shrub: "green_cover", crop: "green_cover", wetland: "green_cover", snow: "snow" }[t.subtype] : name === "infrastructure" && !["pier", "transit", "airport", "quay"].includes(t.subtype) && word !== "parking" ? null : KINDS[word];
        if (!wet && !kind) continue;
        for (const s of shapes(item)) { const shape = inTile(s, z, place); if (shape && near(shape.outer)) (wet ? out.water : out.areas).push({ id, kind: wet || kind, ...shape }); }
      }
    }
  };
  const roads = (layers, to) => {
    const layer = layers.segment; if (!layer) return; const z = layer.size, place = to(z);
    for (const item of layer.items) {
      const t = item.tags; if (item.kind !== 2 || t.subtype === "water") continue;
      const rail = t.subtype === "rail", word = t.class || "unknown", road = rail ? null : ROADS[t.subclass === "link" ? word + "_link" : word]; if (!rail && !road) continue;
      const flags = read(rail ? t.rail_flags : t.road_flags, []), levels = read(t.level_rules, []), wide = read(t.width_rules, [])[0]?.value;
      const whole = item.lines.length === 1 && item.lines[0].every((p) => p[0] > -z / 64 && p[1] > -z / 64 && p[0] < z + z / 64 && p[1] < z + z / 64);
      for (const l of item.lines) {
        const pts = l.map(place), cuts = new Set([0, 1]), spans = [...flags.map((f) => ({ b: f.between, up: f.values?.includes("is_bridge"), down: f.values?.some((v) => ["is_tunnel", "is_covered", "is_indoor"].includes(v)) && !f.values.includes("is_bridge") })), ...levels.map((r) => ({ b: r.between, down: r.value < 0, level: r.value }))];
        if (rail && word === "subway" && !spans.some((s) => s.up)) continue;
        const usable = spans.filter((s) => !s.b || whole || s.b[1] - s.b[0] > 0.5).map((s) => ({ ...s, b: (whole && s.b) || [0, 1] })); for (const s of usable) { cuts.add(s.b[0]); cuts.add(s.b[1]); }
        const marks = [...cuts].sort((a, b) => a - b);
        for (let i = 0; i + 1 < marks.length; i++) {
          const mid = (marks[i] + marks[i + 1]) / 2, on = usable.filter((s) => s.b[0] <= mid && s.b[1] >= mid); if (marks[i + 1] - marks[i] < 1e-6 || on.some((s) => s.down)) continue;
          const width = Math.min(60, wide && !rail ? wide : rail ? 1.9 : t.subclass === "alley" ? 3.4 : road[0]);
          const run = { id: code(t.id), kind: rail ? "rail" : road[1], width, main: !rail && road[1] === "main", foot: !rail && road[1] === "path", bridge: on.some((s) => s.up), level: Math.max(1, ...on.map((s) => s.level || 0)) };
          for (const [a, b, c] of inBox(slice(pts, marks[i], marks[i + 1]), place([0, 0]), place([z, z]))) out.lines.push({ ...run, pts: a, cutStart: b, cutEnd: c });
        }
      }
    }
  };
  await Promise.all([each(files.buildings, buildings), each(files.base, base), each(files.transportation, roads)]);
  out.buildings = out.buildings.filter((b) => !b.cut || !seen.has(b.key));
  return { ...out, credit: "© OpenStreetMap contributors, Overture Maps Foundation" };
}
function row(out, id, p) { for (let i = 0; i + 1 < p.length; i++) { const d = Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]); for (let s = 0; s < d; s += 8) out.trees.push({ id: id + i * 97 + s, p: [p[i][0] + ((p[i + 1][0] - p[i][0]) * s) / d, p[i][1] + ((p[i + 1][1] - p[i][1]) * s) / d] }); } }
// The piece of a line from one share of its length to another
function slice(pts, from, to) {
  if (from <= 0 && to >= 1) return pts;
  const d = [0]; for (let i = 1; i < pts.length; i++) d.push(d[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const a = from * d.at(-1), b = to * d.at(-1), at = (s) => { let i = 1; while (i < d.length - 1 && d[i] < s) i++; const f = (s - d[i - 1]) / (d[i] - d[i - 1] || 1); return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f]; };
  return [at(a), ...pts.filter((p, i) => d[i] > a + 1e-6 && d[i] < b - 1e-6), at(b)];
}
// The runs of a line inside a tile, and whether each end was cut there
function inBox(pts, p, q) {
  const lo = [Math.min(p[0], q[0]), Math.min(p[1], q[1])], hi = [Math.max(p[0], q[0]), Math.max(p[1], q[1])], out = []; let run = null, started = false;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1]; let s = 0, e = 1;
    for (const k of [0, 1]) { const d = b[k] - a[k]; if (Math.abs(d) < 1e-12) { if (a[k] < lo[k] || a[k] > hi[k]) e = -1; continue; } const u = (lo[k] - a[k]) / d, v = (hi[k] - a[k]) / d; s = Math.max(s, Math.min(u, v)); e = Math.min(e, Math.max(u, v)); }
    if (s >= e) { if (run) out.push([run, started, true]); run = null; continue; }
    const at = (t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    if (!run) { run = [at(s)]; started = s > 0; }
    run.push(at(e)); if (e < 1) { out.push([run, started, true]); run = null; }
  }
  if (run) out.push([run, started, false]);
  return out.filter((r) => r[0].length > 1);
}

// ---------- OpenStreetMap ----------
async function answer(url, options = {}) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 60000);
  try { const r = await fetch(url, { ...options, signal: stop.signal }); if (!r.ok) throw new Error("busy"); const d = await r.json(); if (!d.elements?.length) throw new Error("empty"); return d.elements; } finally { clearTimeout(timer); }
}
async function fromOpenStreetMap({ lat, lon, radius }) {
  const around = `(around:${Math.round(radius * 1.1)},${lat},${lon})`;
  const kinds = ["building", '"building:part"', "highway", "railway", "waterway", '"natural"~"water|wood|coastline|tree_row|beach|sand|scrub|grassland|heath|bare_rock"', "leisure", "landuse", '"place"="square"', '"amenity"="parking"'];
  const query = `[out:json][timeout:50];(${kinds.map((k) => `way[${k}]${around};`).join("")}${["building", '"natural"="water"', "leisure", "landuse", '"natural"="wood"'].map((k) => `relation[${k}]["type"="multipolygon"]${around};`).join("")}node["natural"="tree"]${around};);out body;>;out skel qt;`;
  let why = null;
  for (const server of OVERPASS) try { return fromElements(await answer(server, { method: "POST", body: new URLSearchParams({ data: query }) }), { lat, lon, radius }); } catch (e) { why = e; }
  throw why;
}
export function fromElements(elements, { lat, lon, radius }) {
  const East = 111320 * Math.cos((lat * Math.PI) / 180), North = 110574, spots = new Map(), ways = new Map(), relations = [], out = empty();
  for (const e of elements) if (e.type === "node") { spots.set(e.id, [(e.lon - lon) * East, (e.lat - lat) * North]); if (e.tags?.natural === "tree") out.trees.push({ id: e.id, p: spots.get(e.id), high: metres(e.tags.height), needle: e.tags.leaf_type === "needleleaved" }); }
  for (const e of elements) { if (e.type === "way") ways.set(e.id, { id: e.id, tags: e.tags || {}, ids: e.nodes || [] }); else if (e.type === "relation") relations.push(e); }
  const line = (ids) => ids.map((i) => spots.get(i)).filter(Boolean), inside = ([x, y], r) => { let hit = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > y !== r[j][1] > y && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) hit = !hit; return hit; };
  function rings(lists) {                                // ways joined end to end until they close
    const open = lists.map((l) => l.slice()).filter((l) => l.length > 1), done = [];
    while (open.length) {
      let now = open.pop(), grew = true;
      while (now[0] !== now.at(-1) && grew) { grew = false; for (let i = 0; i < open.length; i++) { const o = open[i], tail = now.at(-1); if (o[0] === tail || o.at(-1) === tail) { now = now.concat((o[0] === tail ? o : o.slice().reverse()).slice(1)); open.splice(i, 1); grew = true; break; } } }
      if (now[0] === now.at(-1) && now.length > 3) done.push(line(now.slice(0, -1)));
    }
    return done.filter((r) => r.length > 2);
  }
  const shapes = [], used = new Set();
  for (const r of relations) {
    if (!["multipolygon", "building"].includes(r.tags?.type)) continue;
    const pick = (inner) => (r.members || []).filter((m) => m.type === "way" && ways.has(m.ref) && (inner ? m.role === "inner" : !["inner", "part"].includes(m.role))), outer = pick(false), holes = rings(pick(true).map((m) => ways.get(m.ref).ids)), tags = { ...(outer.length === 1 ? ways.get(outer[0].ref).tags : {}), ...r.tags };
    for (const o of rings(outer.map((m) => ways.get(m.ref).ids))) shapes.push({ id: r.id, tags, outer: o, holes: holes.filter((h) => inside(h[0], o)) });
    for (const m of outer) used.add(m.ref);
  }
  for (const w of ways.values()) if (w.ids.length > 3 && w.ids[0] === w.ids.at(-1) && !used.has(w.id)) { const o = line(w.ids.slice(0, -1)); if (o.length > 2) shapes.push({ id: w.id, tags: w.tags, outer: o, holes: [] }); }
  for (const { id, tags: t, outer, holes } of shapes) {
    const part = t["building:part"] && t["building:part"] !== "no";
    if (part || (t.building && t.building !== "no")) {
      if (t.location !== "underground") out.buildings.push({ id, name: id, outer, holes, part: !!part, use: part ? "" : t.building, height: metres(t.height) ?? metres(t["building:height"]), floors: +t["building:levels"] || null, from: metres(t.min_height) ?? (+t["building:min_level"] || 0) * 3.2, roof: t["roof:shape"], rise: metres(t["roof:height"]), wall: t["building:colour"], top: t["roof:colour"] });
      continue;
    }
    const lake = t.natural === "water" ? (["river", "canal", "stream"].includes(t.water) ? "river" : "lake") : t.waterway === "riverbank" ? "river" : ["basin", "reservoir"].includes(t.landuse) || t.leisure === "swimming_pool" ? "lake" : null;
    if (lake) { out.water.push({ id, kind: lake, outer, holes }); continue; }
    const kind = KINDS[t.leisure] || KINDS[t.landuse] || KINDS[t.natural] || (t.place === "square" || t.amenity === "parking" || (t.area === "yes" && t.highway) ? "paved" : null);
    if (kind) out.areas.push({ id, kind, outer, holes, needle: t.leaf_type === "needleleaved" });
  }
  for (const w of ways.values()) {
    const t = w.tags, pts = line(w.ids); if (pts.length < 2) continue;
    if (t.natural === "tree_row") row(out, w.id, pts);
    if (["yes", "building_passage", "culvert"].includes(t.tunnel) || t.location === "underground" || t.indoor === "yes" || (Number(t.layer) < 0 && !t.waterway)) continue;
    const road = t.area === "yes" ? null : ROADS[t.highway], rail = ["rail", "light_rail", "tram", "narrow_gauge"].includes(t.railway) || (t.railway === "subway" && t.bridge), river = RIVERS[t.waterway]; if (!road && !rail && !river) continue;
    const lanes = +t.lanes || 0, width = Math.min(60, rail ? 1.9 : metres(t.width) || (road ? (lanes > 2 && road[1] !== "path" ? Math.max(road[0], lanes * 3.1) : road[0]) : river));
    out.lines.push({ id: w.id, kind: road ? road[1] : rail ? "rail" : "water", width, main: road?.[1] === "main", foot: road?.[1] === "path", pts, bridge: !!t.bridge && t.bridge !== "no", level: Math.max(1, +t.layer || 1), river: !!river, small: river < 5 });
  }
  out.water.push(...sea([...ways.values()].filter((w) => w.tags.natural === "coastline").map((w) => w.ids.slice()), line, inside, radius * 1.05));
  return { ...out, credit: "© OpenStreetMap contributors" };
}
// Coastlines have land on their left and sea on their right, so follow each one, then go round the edge clockwise to the next
function sea(lists, line, inside, radius) {
  for (let i = 0; i < lists.length; i++) for (let j = 0; j < lists.length; j++) if (i !== j && lists[i] && lists[j] && lists[i].at(-1) === lists[j][0] && lists[i][0] !== lists[i].at(-1)) { lists[i] = lists[i].concat(lists[j].slice(1)); lists[j] = null; j = -1; }
  const cuts = [], islands = [], out = [];
  for (const l of lists.filter(Boolean)) { const p = line(l); if (l[0] === l.at(-1) && p.every((q) => Math.hypot(...q) < radius)) islands.push(p.slice(0, -1)); else cuts.push(...inCircle(p, radius)); }
  const open = cuts.filter((c) => [c[0], c.at(-1)].every((p) => Math.abs(Math.hypot(...p) - radius) < 0.01)), turn = (p) => Math.atan2(p[1], p[0]), back = (a, b) => (a - b + 4 * Math.PI) % (2 * Math.PI), left = new Set(open);
  while (left.size) {
    const first = left.values().next().value, ring = []; let c = first;
    do {
      left.delete(c); ring.push(...c);
      const from = turn(c.at(-1)), next = open.reduce((best, o) => (back(from, turn(o[0])) < back(from, turn(best[0])) ? o : best), first), sweep = back(from, turn(next[0])), n = Math.floor(sweep / 0.07);
      for (let i = 1; i <= n; i++) ring.push([radius * Math.cos(from - (sweep * i) / (n + 1)), radius * Math.sin(from - (sweep * i) / (n + 1))]);
      c = next;
    } while (c !== first && left.has(c));
    out.push({ id: 1, kind: "sea", outer: ring, holes: islands.filter((h) => inside(h[0], ring)) });
  }
  if (!open.length && islands.length) out.push({ id: 1, kind: "sea", outer: Array.from({ length: 96 }, (_, i) => [radius * Math.cos((i * Math.PI) / 48), radius * Math.sin((i * Math.PI) / 48)]), holes: islands });
  return out;
}
// The stretches of a line inside a circle. A third number, if the points have one, is kept in step.
export function inCircle(pts, r) {
  const out = []; let run = [];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], d = b.map((v, k) => v - a[k]), A = d[0] ** 2 + d[1] ** 2, B = a[0] * d[0] + a[1] * d[1], root = B * B - A * (a[0] ** 2 + a[1] ** 2 - r * r);
    if (A < 1e-12) continue;
    if (root <= 0) { if (run.length > 1) out.push(run); run = []; continue; }
    const s = Math.max(0, (-B - Math.sqrt(root)) / A), e = Math.min(1, (-B + Math.sqrt(root)) / A);
    if (s >= e) { if (run.length > 1) out.push(run); run = []; continue; }
    const at = (t) => (t === 0 ? a : t === 1 ? b : a.map((v, k) => v + d[k] * t));
    if (!run.length || s > 0) { if (run.length > 1) out.push(run); run = [at(s)]; }
    run.push(at(e)); if (e < 1) { out.push(run); run = []; }
  }
  if (run.length > 1) out.push(run);
  return out;
}

export async function whatIsThere(place, tell = () => {}) {
  tell("Downloading the map…");
  try { return await fromOverture(place); } catch { /* the second choice */ }
  tell("Trying OpenStreetMap…");
  try { return await fromOpenStreetMap(place); }
  catch (e) { throw new Error(e.message === "empty" ? "The map has nothing here. Pick another spot." : "The map servers didn't answer. Try again in a minute."); }
}
