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
async function fetchOSM(lat, lon, radius, onStatus) {
  const around = `around:${Math.round(radius * 1.2)},${lat},${lon}`;
  const query = `[out:json][timeout:90];
(
  nwr(${around})[building];
  nwr(${around})["building:part"];
  way(${around})[highway];
  nwr(${around})[landuse];
  nwr(${around})[leisure];
  nwr(${around})[natural];
  nwr(${around})[waterway];
  nwr(${around})[place=square];
);
(._;>;);
out body;`;
  let lastErr;
  for (let i = 0; i < OVERPASS.length * 2; i++) {
    const url = OVERPASS[i % OVERPASS.length];
    try {
      onStatus(`Downloading OpenStreetMap data${i ? ` (retry ${i})` : ""}…`);
      const r = await fetch(url, { method: "POST", body: new URLSearchParams({ data: query }) });
      if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
      return await r.json();
    } catch (e) {
      lastErr = e;  // busy servers answer 429/504; try the next one
      await new Promise((res) => setTimeout(res, 3000 * (i + 1)));
    }
  }
  throw new Error("OpenStreetMap's Overpass servers are busy or unreachable (" + (lastErr?.message || "") + "). Try again in a minute or pick a smaller area.");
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
    if (closed && ("building" in tags || "building:part" in tags)) {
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
      areas.push({ kind, polygon: pts.slice(0, -1), holes: holeRings(wid) });
    } else if (ROAD_WIDTH[tags.highway]) {
      roads.push({ kind: tags.highway, width: ROAD_WIDTH[tags.highway], line: pts });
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
const mat = (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0 });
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
  const ground = new THREE.Mesh(new THREE.CircleGeometry(city.radius * 1.05, 64), mat(S.ground));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; ground.name = "ground";
  world.add(ground);
  for (const a of city.areas) {
    if (a.polygon.length < 3) continue;
    const m = new THREE.Mesh(flat(a.polygon, a.holes, 0.05), mat(S[a.kind] ?? S.park));
    m.material.side = THREE.DoubleSide; m.receiveShadow = true; m.name = a.kind;
    world.add(m);
  }
  for (const r of city.roads) {
    const m = new THREE.Mesh(ribbon(r.line, r.width, 0.1), mat(S.road));
    m.material.side = THREE.DoubleSide; m.receiveShadow = true; m.name = "road";
    world.add(m);
  }
  for (const b of city.buildings) {
    if (b.has_parts) continue;
    const base = b.base || 0, rh = roofHeight(b), wallTop = Math.max(base + 0.5, b.height - rh);
    const g = new THREE.ExtrudeGeometry(shapeOf(b.footprint, b.holes), { depth: wallTop - base, bevelEnabled: false });
    g.rotateX(-Math.PI / 2); g.translate(0, base, 0);
    const wallColour = colourOf(b.colour) ?? (b.levels >= 5 ? 0xc9c3b8 : b.levels >= 3 ? 0xd8cfc0 : 0xbfae98);
    const roofColour = colourOf(b.roof_colour) ?? S.roof;
    const wall = mat(wallColour);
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
let map = null, circle = null, centre = null, building = false;

function setStatus(t, kind = "") { $("cityStatus").textContent = t; $("cityStatus").dataset.kind = kind; }
function radius() { return +$("cityRadius").value; }
function placeCircle(latlng) {
  centre = latlng;
  if (circle) circle.setLatLng(latlng).setRadius(radius());
  else circle = L.circle(latlng, { radius: radius(), color: "#d2421f", weight: 2, fillOpacity: 0.12 }).addTo(map);
  $("cityBuild").disabled = false;
  setStatus(`Area: ${radius()} m around ${latlng.lat.toFixed(5)}, ${latlng.lng.toFixed(5)}. Press “Build 3D city”.`);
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
    placeCircle(L.latLng(+h.lat, +h.lon));
    setStatus(`Found ${h.display_name}. Click the map to move the area, or press “Build 3D city”.`);
  } catch { setStatus("Search failed. Zoom the map by hand and click to pick a spot.", "error"); }
}

export async function openCityPicker(place = "") {
  dlg.showModal();
  setStatus("Loading the world map…");
  try { await loadLeaflet(); } catch (e) { setStatus(e.message, "error"); return; }
  if (!map) {
    map = L.map("cityMap", { worldCopyJump: true }).setView([20, 0], 2);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
    map.on("click", (e) => {
      if (map.getZoom() < 13) { map.setView(e.latlng, Math.min(map.getZoom() + 3, 16)); setStatus("Zoom in further, then click the exact spot."); return; }
      placeCircle(e.latlng);
    });
  }
  setTimeout(() => map.invalidateSize(), 50);
  $("citySearch").value = place;
  if (place) search(place); else setStatus("Search for a place or zoom in, then click to pick the centre of the area.");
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
