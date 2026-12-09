// City maps: pick an area on a world map, fetch it from OpenStreetMap, and build
// it in 3D. The OSM → city steps are ported from city3d-skill
// (https://github.com/ildargiv/city3d-skill, MIT): fetch_osm.py, osm2city.py and
// the three.js scene in preview.html. Map data © OpenStreetMap contributors (ODbL).

const OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];
const ATTRIB = "© OpenStreetMap contributors (ODbL)";
const LEVEL_HEIGHT = 3.0;
const DEFAULT_LEVELS = { house: 2, detached: 2, garage: 1, garages: 1, shed: 1, kiosk: 1, service: 1, roof: 1,
  church: 3, cathedral: 4, apartments: 5, commercial: 3, retail: 2, school: 3 };
const ROAD_WIDTH = { motorway: 14, trunk: 12, primary: 12, secondary: 10, tertiary: 8, residential: 6,
  unclassified: 6, living_street: 5, service: 4, pedestrian: 6, footway: 2, path: 1.5, cycleway: 2 };
const AREA_KINDS = [["leisure", "park", "park"], ["landuse", "grass", "park"], ["leisure", "garden", "park"],
  ["landuse", "forest", "park"], ["natural", "wood", "park"], ["natural", "water", "water"],
  ["waterway", "riverbank", "water"], ["leisure", "pitch", "pitch"], ["place", "square", "square"],
  ["highway", "pedestrian", "square"]];
const PITCHED = new Set(["pyramidal", "hipped", "gabled", "gable", "dome", "onion", "skillion", "mansard",
  "half-hipped", "round", "cone"]);
const S = { ground: 0x8d958f, road: 0x4a4f53, park: 0x6f8f5a, water: 0x5b7f99, square: 0xb9b2a5,
  pitch: 0x6d9a5f, roof: 0x6b6460, trunk: 0x5a4330, crown: 0x4f7a3a };

// ---------- fetch_osm.py ----------
// Overpass first (fast, filtered). If it is unreachable, rate-limited or refuses this
// network, fall back to the main OpenStreetMap API's map call: the same data the
// "Export" button on openstreetmap.org gives (city3d-skill's own fallback).
const OSM_API = "https://api.openstreetmap.org/api/0.6/map";
function bboxOf(lat, lon, radius) {
  const r = radius * 1.1, dLat = r / 111320, dLon = r / (111320 * Math.cos(lat * Math.PI / 180));
  return { s: lat - dLat, w: lon - dLon, n: lat + dLat, e: lon + dLon };
}
async function fetchWithin(url, opts, ms) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...opts, signal: ctl.signal }); } finally { clearTimeout(t); }
}
async function fromOverpass(bb) {
  const box = [bb.s, bb.w, bb.n, bb.e].map((v) => v.toFixed(6)).join(",");
  const query = `[out:json][timeout:50][bbox:${box}];
(way[building];way["building:part"];rel[building];rel["building:part"];
 way[highway];way[landuse];way[leisure];way[natural];way[waterway=riverbank];way[place=square];node[natural=tree];
 rel[leisure~"^(park|garden|pitch)$"];rel[landuse~"^(grass|forest)$"];rel[natural~"^(water|wood)$"];);
out body qt;>;out skel qt;`;
  const r = await fetchWithin(OVERPASS[0], { method: "POST", body: new URLSearchParams({ data: query }) }, 25000);
  if (!r.ok) throw new Error(`Overpass answered ${r.status}`);
  const j = await r.json();
  if (j.error || j.remark?.includes("error")) throw new Error(j.error || j.remark);
  return j;
}
// OSM XML → the same {elements: [...]} shape Overpass JSON has.
function xmlToElements(text) {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  const tags = (el) => { const t = {}; for (const k of el.querySelectorAll(":scope > tag")) t[k.getAttribute("k")] = k.getAttribute("v"); return t; };
  const out = [];
  for (const n of doc.querySelectorAll("osm > node")) { const t = tags(n); out.push({ type: "node", id: +n.getAttribute("id"), lat: +n.getAttribute("lat"), lon: +n.getAttribute("lon"), ...(Object.keys(t).length ? { tags: t } : {}) }); }
  for (const w of doc.querySelectorAll("osm > way")) out.push({ type: "way", id: +w.getAttribute("id"), nodes: [...w.querySelectorAll(":scope > nd")].map((x) => +x.getAttribute("ref")), tags: tags(w) });
  for (const r of doc.querySelectorAll("osm > relation")) out.push({ type: "relation", id: +r.getAttribute("id"), members: [...r.querySelectorAll(":scope > member")].map((m) => ({ type: m.getAttribute("type"), ref: +m.getAttribute("ref"), role: m.getAttribute("role") || "" })), tags: tags(r) });
  return { elements: out };
}
async function fromOsmApi(bb) {
  const r = await fetchWithin(`${OSM_API}?bbox=${[bb.w, bb.s, bb.e, bb.n].map((v) => v.toFixed(6)).join(",")}`, {}, 90000);
  if (r.status === 400) throw new Error("That area holds too much map data for one download. Pick a smaller radius.");
  if (r.status === 509 || r.status === 429) throw new Error("OpenStreetMap is limiting downloads from your network right now. Wait a few minutes and try again.");
  if (!r.ok) throw new Error(`OpenStreetMap answered ${r.status}`);
  return xmlToElements(await r.text());
}
async function fetchOSM(lat, lon, radius, onStatus) {
  const bb = bboxOf(lat, lon, radius);
  let why = "";
  try { onStatus("Downloading OpenStreetMap data…"); return await fromOverpass(bb); }
  catch (e) { why = e.name === "AbortError" ? "the query server was too slow" : /banned/i.test(e.message) ? "the query server refuses your network" : e.message; }
  try { onStatus(`Downloading from the main OpenStreetMap server instead (${why})…`); return await fromOsmApi(bb); }
  catch (e) { throw new Error(e.name === "AbortError" ? "OpenStreetMap took too long to answer. Try a smaller radius." : e.message.startsWith("That area") || e.message.startsWith("OpenStreetMap is") ? e.message : `Couldn't download map data (${why}; then ${e.message}). Check your connection and try again.`); }
}

// ---------- osm2city.py ----------
function joinRings(segs, tags, closeWater = true) {
  segs = segs.map((s) => s.slice());
  const out = [];
  while (segs.length) {
    let ring = segs.shift(), joined = true;
    while (ring[0] !== ring[ring.length - 1] && joined) {
      joined = false;
      for (let i = 0; i < segs.length; i++) {
        const sg = segs[i];
        if (sg[0] === ring[ring.length - 1]) ring = ring.concat(sg.slice(1));
        else if (sg[sg.length - 1] === ring[ring.length - 1]) ring = ring.concat(sg.slice(0, -1).reverse());
        else continue;
        segs.splice(i, 1); joined = true; break;
      }
    }
    if (closeWater && ring[0] !== ring[ring.length - 1] && tags.natural === "water" && ring.length > 3) ring.push(ring[0]);
    if (ring[0] === ring[ring.length - 1] && ring.length > 3) out.push(ring);
  }
  return out;
}
function parseOSM(data) {
  const nodes = new Map(), ways = [], rels = [], points = [];
  for (const el of data.elements || []) {
    if (el.type === "node") { nodes.set(el.id, [el.lat, el.lon]); if (el.tags) points.push([el.lat, el.lon, el.tags]); }
    else if (el.type === "way") ways.push([el.id, el.nodes || [], el.tags || {}]);
    else if (el.type === "relation") rels.push([el.id, (el.members || []).map((m) => [m.type, m.ref, m.role || ""]), el.tags || {}]);
  }
  const byId = new Map(ways.map(([id, refs]) => [id, refs])), holes = new Map();
  for (const [rid, members, tags] of rels) {
    if (tags.type !== "multipolygon") continue;
    const outer = members.filter(([t, r, role]) => t === "way" && (role === "outer" || role === "") && byId.has(r)).map(([, r]) => byId.get(r));
    const inner = members.filter(([t, r, role]) => t === "way" && role === "inner" && byId.has(r)).map(([, r]) => byId.get(r));
    joinRings(outer, tags).forEach((ring, n) => ways.push([-(rid * 100 + n), ring, tags]));  // negative id = relation
    if (inner.length) { const h = joinRings(inner, tags, false); if (h.length) holes.set(rid, h); }
  }
  return { nodes, ways, points, holes };
}
const num = (v) => { const m = v && String(v).match(/^\s*([0-9]+(?:[.,][0-9]+)?)/); return m ? parseFloat(m[1].replace(",", ".")) : null; };
function buildingHeight(tags) {
  let levels = num(tags["building:levels"]), height = num(tags.height);
  if (levels === null) {
    levels = DEFAULT_LEVELS[tags.building || tags["building:part"]] ?? 3;
    if (height !== null) levels = Math.max(1, Math.round(height / LEVEL_HEIGHT));
  }
  if (height === null) height = (levels + (num(tags["building:min_level"]) || 0)) * LEVEL_HEIGHT + (levels > 1 ? 1.0 : 0.5);
  let base = num(tags.min_height);
  if (base === null) base = (num(tags["building:min_level"]) || 0) * LEVEL_HEIGHT;
  return [height, base, Math.round(levels)];
}
const area2 = (p) => p.reduce((s, [x1, y1], i) => { const [x2, y2] = p[(i + 1) % p.length]; return s + x1 * y2 - x2 * y1; }, 0) / 2;
function pointIn([x, y], ring) {
  let inside = false;
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i], [x2, y2] = ring[(i + 1) % ring.length];
    if ((y1 > y) !== (y2 > y) && x < x1 + (y - y1) * (x2 - x1) / (y2 - y1)) inside = !inside;
  }
  return inside;
}
function onBoundary([x, y], ring) {
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i], [x2, y2] = ring[(i + 1) % ring.length];
    if (Math.abs((x2 - x1) * (y - y1) - (y2 - y1) * (x - x1)) < 1e-9 && Math.min(x1, x2) - 1e-9 <= x && x <= Math.max(x1, x2) + 1e-9
      && Math.min(y1, y2) - 1e-9 <= y && y <= Math.max(y1, y2) + 1e-9) return true;
  }
  return false;
}
// Cut a polyline to the circle, so streets end at its edge instead of running on.
function clipLine(pts, R) {
  const out = []; let cur = [];
  const inside = (p) => Math.hypot(p[0], p[1]) <= R;
  const cross = (a, b) => {  // where segment a→b meets the circle
    const dx = b[0] - a[0], dy = b[1] - a[1], A = dx * dx + dy * dy, B = 2 * (a[0] * dx + a[1] * dy), C = a[0] ** 2 + a[1] ** 2 - R * R;
    const d = Math.sqrt(Math.max(0, B * B - 4 * A * C));
    const ts = [(-B - d) / (2 * A), (-B + d) / (2 * A)].filter((t) => t >= 0 && t <= 1);
    return ts.map((t) => [a[0] + dx * t, a[1] + dy * t]);
  };
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], prev = pts[i - 1];
    if (i && inside(prev) !== inside(p)) {
      const hit = cross(prev, p)[0];
      if (hit) { cur.push(hit); if (!inside(p)) { out.push(cur); cur = []; } }
    }
    if (inside(p)) cur.push(p);
  }
  if (cur.length) out.push(cur);
  return out.filter((l) => l.length >= 2);
}
function toCity(osm, lat0, lon0, radius) {
  const { nodes, ways, points, holes } = parseOSM(osm);
  const kLat = 111320, kLon = 111320 * Math.cos(lat0 * Math.PI / 180);
  const xy = (id) => { const [la, lo] = nodes.get(id); return [(lo - lon0) * kLon, (la - lat0) * kLat]; };
  const holeRings = (wid) => wid < 0 ? (holes.get(Math.floor(-wid / 100)) || []).map((h) => (h[0] === h[h.length - 1] ? h.slice(0, -1) : h).map(xy)) : [];
  const buildings = [], roads = [], areas = [], trees = [];
  for (const [la, lo, tags] of points) {
    if (tags.natural !== "tree") continue;
    const x = (lo - lon0) * kLon, y = (la - lat0) * kLat;
    if (Math.hypot(x, y) <= radius) trees.push({ x, y, height: num(tags.height) || 8 });
  }
  for (const [wid, refs, tags] of ways) {
    if (refs.length < 2 || refs.some((r) => !nodes.has(r))) continue;
    const pts = refs.map(xy);
    const closed = refs[0] === refs[refs.length - 1] && refs.length >= 4;
    if (pts.every(([x, y]) => Math.hypot(x, y) > radius)) continue;
    const cx = pts.reduce((s, p) => s + p[0], 0) / pts.length, cy = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const centreIn = Math.hypot(cx, cy) <= radius;
    if (closed && ("building" in tags || "building:part" in tags)) {
      if (!centreIn) continue;  // a building whose middle is outside the circle is left out
      const ring = pts.slice(0, -1);
      if (area2(ring) < 0) ring.reverse();
      const [height, base, levels] = buildingHeight(tags);
      buildings.push({ id: wid, name: tags.name || "", type: tags.building || tags["building:part"],
        part: "building:part" in tags && !("building" in tags), levels, height, base,
        roof: tags["roof:shape"] || "flat", colour: tags["building:colour"] || tags.colour || "",
        roof_colour: tags["roof:colour"] || "", area_m2: Math.abs(area2(ring)), footprint: ring, holes: holeRings(wid) });
      continue;
    }
    const kind = AREA_KINDS.find(([k, v]) => tags[k] === v)?.[2];
    if (closed && kind && !(kind === "square" && tags.area !== "yes" && "highway" in tags)) {
      if (!centreIn && kind !== "water" && kind !== "park") continue;
      areas.push({ kind, polygon: pts.slice(0, -1), holes: holeRings(wid) });
    } else if (ROAD_WIDTH[tags.highway]) {
      for (const line of clipLine(pts, radius)) roads.push({ kind: tags.highway, width: ROAD_WIDTH[tags.highway], line });
    }
  }
  // A building outline that has building:part pieces inside is drawn by those parts.
  const parts = buildings.filter((b) => b.part);
  for (const b of buildings) {
    if (b.part) { b.has_parts = false; continue; }
    const inner = parts.filter((p) => p.footprint.every((q) => pointIn(q, b.footprint) || onBoundary(q, b.footprint)));
    b.has_parts = inner.length > 0;
    for (const p of inner) { p.name ||= b.name; p.colour ||= b.colour; }
  }
  return { radius, buildings, roads, areas, trees };
}

// ---------- preview.html scene ----------
const colourOf = (c) => { if (!c) return null; try { return new THREE.Color(c).getHex(); } catch { return null; } };
const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0, ...extra });
// Flat layers (ground, areas, roads) sit almost on top of each other: draw both sides and
// push each layer a little toward the camera, so none of them flickers through another.
const flatMat = (color, layer) => mat(color, { side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -layer, polygonOffsetUnits: -layer * 4 });
const ROAD_LAYER = { motorway: 6, trunk: 6, primary: 6, secondary: 5, tertiary: 5, residential: 4, unclassified: 4, living_street: 4, service: 3, pedestrian: 3, footway: 2, path: 2, cycleway: 2 };
const ROAD_COLOUR = { pedestrian: 0xb8b2a8, footway: 0xc9c2b6, path: 0xc9c2b6, cycleway: 0xa9b3a0 };
// Facade colours by height, varied per building so a block isn't one flat tone.
const WALLS = { low: [0xc8b9a2, 0xb9a389, 0xd6cab6, 0xa8806a, 0xc2ac94], mid: [0xd2cbbf, 0xbfb6a8, 0xcfc5b3, 0xb5a998, 0xa99a88], tall: [0x9fb0bd, 0x8c9ba7, 0xb4bfc7, 0xa5aeb4, 0x7f8f9c] };
const pick = (list, id) => list[Math.abs(id * 2654435761 % 2 ** 32) % list.length];
const shapeOf = (ring, holes = []) => {
  const s = new THREE.Shape(ring.map(([x, y]) => new THREE.Vector2(x, y)));
  for (const h of holes) if (h.length >= 3) s.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y))));
  return s;
};
function flat(ring, holes, y) {
  const g = new THREE.ShapeGeometry(shapeOf(ring, holes));
  g.rotateX(-Math.PI / 2); g.translate(0, y, 0);
  return g;
}
function ribbon(line, width, y) {
  const pos = [];
  for (let i = 0; i < line.length - 1; i++) {
    const [x1, y1] = line[i], [x2, y2] = line[i + 1];
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len * width / 2, ny = dx / len * width / 2;
    const p = [[x1 + nx, y1 + ny], [x1 - nx, y1 - ny], [x2 - nx, y2 - ny], [x2 + nx, y2 + ny]].map(([x, z]) => [x, y, -z]);
    pos.push(...p[0], ...p[1], ...p[2], ...p[0], ...p[2], ...p[3]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}
function roofHeight(b) {
  if (!PITCHED.has(b.roof)) return 0;
  const span = Math.sqrt(Math.max(b.area_m2, 1));
  return Math.min(b.height - (b.base || 0) - 0.5, Math.max(1.5, span * (b.part ? 0.9 : 0.3)));
}
function pyramid(ring, z, h) {
  const cx = ring.reduce((a, p) => a + p[0], 0) / ring.length, cy = ring.reduce((a, p) => a + p[1], 0) / ring.length;
  const pos = [];
  for (let i = 0; i < ring.length; i++) {
    const [x1, y1] = ring[i], [x2, y2] = ring[(i + 1) % ring.length];
    pos.push(x1, z, -y1, x2, z, -y2, cx, z + h, -cy);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}
let facadeTex = null;
function facade() {
  if (facadeTex) return facadeTex;
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const x = c.getContext("2d");
  x.fillStyle = "#ffffff"; x.fillRect(0, 0, 128, 128);
  x.fillStyle = "#d9d4cc"; x.fillRect(0, 118, 128, 10);
  x.fillStyle = "#e8e4dc"; x.fillRect(32, 24, 64, 76);
  x.fillStyle = "#3d4852"; x.fillRect(38, 30, 52, 64);
  x.fillStyle = "#e8e4dc"; x.fillRect(62, 30, 4, 64); x.fillRect(38, 52, 52, 3);
  facadeTex = new THREE.CanvasTexture(c);
  facadeTex.wrapS = facadeTex.wrapT = THREE.RepeatWrapping;
  facadeTex.repeat.set(1 / 3.2, 1 / 3);
  facadeTex.encoding = THREE.sRGBEncoding;
  return facadeTex;
}
function sceneOf(city) {
  const world = new THREE.Group();
  const ground = new THREE.Mesh(new THREE.CircleGeometry(city.radius * 1.02, 96), flatMat(0x9a9d97, 0));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; ground.name = "ground";
  world.add(ground);
  for (const a of city.areas) {
    if (a.polygon.length < 3) continue;
    const m = new THREE.Mesh(flat(a.polygon, a.holes, 0.05), flatMat(S[a.kind] ?? S.park, a.kind === "water" ? 1 : 2));
    m.receiveShadow = true; m.name = a.kind;
    world.add(m);
  }
  for (const r of city.roads) {
    const m = new THREE.Mesh(ribbon(r.line, r.width, 0.1), flatMat(ROAD_COLOUR[r.kind] ?? S.road, 2 + (ROAD_LAYER[r.kind] ?? 3)));
    m.receiveShadow = true; m.name = "road";
    world.add(m);
  }
  for (const b of city.buildings) {
    if (b.has_parts) continue;
    const base = b.base || 0, rh = roofHeight(b), wallTop = Math.max(base + 0.5, b.height - rh);
    const g = new THREE.ExtrudeGeometry(shapeOf(b.footprint, b.holes), { depth: wallTop - base, bevelEnabled: false });
    g.rotateX(-Math.PI / 2); g.translate(0, base, 0);
    const tall = b.height >= 60;
    const wallColour = colourOf(b.colour) ?? pick(tall ? WALLS.tall : b.levels >= 5 ? WALLS.mid : WALLS.low, b.id);
    const roofColour = colourOf(b.roof_colour) ?? S.roof;
    const wall = mat(wallColour, tall && !b.colour ? { roughness: 0.35, metalness: 0.25 } : {});
    if ((b.height - base) >= 2.5 && b.area_m2 > 15 && b.type !== "wall" && b.type !== "roof") wall.map = facade();
    const m = new THREE.Mesh(g, [mat(roofColour), wall]);  // ExtrudeGeometry groups: 0 = caps, 1 = walls
    m.castShadow = m.receiveShadow = true;
    m.name = b.name || `building ${b.id}`;
    world.add(m);
    if (rh > 0) {
      const r = new THREE.Mesh(pyramid(b.footprint, wallTop, rh), mat(roofColour));
      r.castShadow = true; r.name = m.name + " roof";
      world.add(r);
    }
  }
  if (city.trees.length) {
    const trunkG = new THREE.CylinderGeometry(0.25, 0.3, 2.5, 6).translate(0, 1.25, 0);
    const crownG = new THREE.IcosahedronGeometry(2.2, 1).translate(0, 4.2, 0);
    const trunk = new THREE.InstancedMesh(trunkG, mat(S.trunk), city.trees.length);
    const crown = new THREE.InstancedMesh(crownG, mat(S.crown), city.trees.length);
    const m4 = new THREE.Matrix4();
    city.trees.forEach((t, i) => { const k = (t.height || 8) / 8; m4.makeScale(k, k, k).setPosition(t.x, 0, -t.y); trunk.setMatrixAt(i, m4); crown.setMatrixAt(i, m4); });
    trunk.castShadow = crown.castShadow = true; trunk.name = "tree trunks"; crown.name = "tree crowns";
    world.add(trunk, crown);
  }
  return world;
}

// glTF export: instanced trees become plain meshes so every viewer shows them.
function exportGlb(world) {
  const copy = new THREE.Group();
  world.traverse((o) => {
    if (o.isInstancedMesh) {
      const m4 = new THREE.Matrix4();
      for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, m4); const m = new THREE.Mesh(o.geometry, o.material); m.applyMatrix4(m4); m.name = o.name; copy.add(m); }
    } else if (o.isMesh) {
      const m = new THREE.Mesh(o.geometry, o.material); m.applyMatrix4(o.matrixWorld); m.name = o.name; copy.add(m);
    }
  });
  return new Promise((res, rej) => new THREE.GLTFExporter().parse(copy, res, rej, { binary: true }));
}

// ---------- the map picker ----------
const loadOnce = {};
function loadAsset(tag, attrs) {
  const key = attrs.src || attrs.href;
  return (loadOnce[key] ??= new Promise((res, rej) => { const el = Object.assign(document.createElement(tag), attrs); el.onload = res; el.onerror = () => rej(new Error("Couldn't load " + key)); document.head.append(el); }));
}
const loadLeaflet = () => Promise.all([
  loadAsset("link", { rel: "stylesheet", href: "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css" }),
  loadAsset("script", { src: "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js" }),
]);
const loadExporter = () => loadAsset("script", { src: "https://cdn.jsdelivr.net/npm/three@0.147.0/examples/js/exporters/GLTFExporter.js" });

const $ = (id) => document.getElementById(id);
const dlg = $("cityDialog");
let map = null, circle = null, dot = null, centre = null, building = false;

function setStatus(t, kind = "") { $("cityStatus").textContent = t; $("cityStatus").dataset.kind = kind; }
function radius() { return +$("cityRadius").value; }
// The area always sits in the middle of the map: pan or drag the map to move it,
// or click a spot to move it there.
function placeCircle(latlng) {
  centre = latlng;
  if (circle) circle.setLatLng(latlng).setRadius(radius());
  else {
    circle = L.circle(latlng, { radius: radius(), color: "#d2421f", weight: 2, fillOpacity: 0.12, interactive: false }).addTo(map);
    dot = L.circleMarker(latlng, { radius: 4, color: "#d2421f", fillOpacity: 1, interactive: false }).addTo(map);
  }
  dot.setLatLng(latlng);
  const ok = map.getZoom() >= 14;
  $("cityBuild").disabled = !ok || building;
  setStatus(ok ? `Area: ${radius()} m around ${latlng.lat.toFixed(5)}, ${latlng.lng.toFixed(5)}. Drag the map to move it, then press “Build 3D city”.`
    : "Zoom in closer (to street level) to pick the area. Drag the map to move it.");
}
async function search(q) {
  if (!q.trim()) return;
  setStatus("Searching…");
  try {
    const r = await fetch("https://nominatim.openstreetmap.org/search?" + new URLSearchParams({ q, format: "json", limit: 1 }));
    const hits = await r.json();
    if (!hits.length) { setStatus(`Nothing found for “${q}”. Try another name, or zoom the map by hand.`, "error"); return; }
    const h = hits[0];
    map.setView([+h.lat, +h.lon], 16);
    setStatus(`Found ${h.display_name}. Drag the map to move the area, then press “Build 3D city”.`);
  } catch { setStatus("Search failed. Zoom the map by hand and click to pick a spot.", "error"); }
}

export async function openCityPicker(place = "") {
  dlg.showModal();
  setStatus("Loading the world map…");
  try { await loadLeaflet(); } catch (e) { setStatus(e.message, "error"); return; }
  if (!map) {
    map = L.map("cityMap", { worldCopyJump: true }).setView([20, 0], 2);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
    map.on("move zoom", () => placeCircle(map.getCenter()));
    map.on("click", (e) => map.panTo(e.latlng));
    placeCircle(map.getCenter());
  }
  setTimeout(() => map.invalidateSize(), 50);
  $("citySearch").value = place;
  if (place) search(place); else setStatus("Search for a place, or zoom in to street level. The circle in the middle is the area: drag the map to move it.");
}

export async function buildCity({ lat, lon, radius: rad, title, save = true }) {
  if (building) return;
  building = true; $("cityBuild").disabled = true;
  const report = (t, k) => { setStatus(t, k); window.cityProgress?.(t, k); };
  try {
    const osm = await fetchOSM(lat, lon, rad, report);
    report("Building the 3D city…");
    const city = toCity(osm, lat, lon, rad);
    if (!city.buildings.length && !city.roads.length) throw new Error("OpenStreetMap has no buildings or roads in that area. Pick a spot in a town.");
    const world = sceneOf(city);
    const shown = city.buildings.filter((b) => !b.has_parts).length;
    const name = title || `City area at ${lat.toFixed(4)}, ${lon.toFixed(4)}`;
    window.showObject(world, name, ATTRIB);
    if (dlg.open) dlg.close();
    await loadExporter();
    window.setCreateResult?.({
      title: name,
      meta: `${shown} buildings · ${city.roads.length} roads · ${city.trees.length} trees · ${rad} m radius · ${ATTRIB}`,
      getGlb: () => exportGlb(world),
      saved: { city: { lat, lon, radius: rad, title: name } }, save,
    });
    report(`Built ${shown} buildings from OpenStreetMap. Drag to look around.`, "ok");
  } catch (e) {
    report(e.message || String(e), "error");
  } finally { building = false; $("cityBuild").disabled = !centre; }
}

$("cityRadius").addEventListener("input", () => { $("cityRadiusOut").textContent = radius() + " m"; if (centre) placeCircle(centre); });
$("citySearchForm").addEventListener("submit", (e) => { e.preventDefault(); search($("citySearch").value); });
$("cityBuild").addEventListener("click", () => {
  if (!centre) return;
  const q = $("citySearch").value.trim();
  buildCity({ lat: centre.lat, lon: centre.lng, radius: radius(), title: q ? `${q} (${radius()} m)` : "" });
});
$("cityClose").addEventListener("click", () => dlg.close());
$("cityAsObject").addEventListener("click", () => { dlg.close(); window.generateObject?.(); });
window.openCityPicker = openCityPicker;
window.buildCity = buildCity;
