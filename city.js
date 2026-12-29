// City maps: pick a place on a world map, and the area is built in 3D from OpenStreetMap data.
// Copyright © 2026 Hammad Ashraf. All rights reserved. Map data © OpenStreetMap contributors (ODbL).
const $ = (id) => document.getElementById(id);
const CREDIT = "© OpenStreetMap contributors (ODbL)";
const LEAFLET = "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet";
// Two public Overpass servers, then OpenStreetMap itself, which allows smaller areas only
const OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"];

const dialog = $("cityDialog"), say = (text, kind = "") => { $("cityStatus").textContent = text; $("cityStatus").dataset.kind = kind; };
let map = null, ring = null, pin = null, spot = null, spotName = "";
const radius = () => +$("cityRadius").value;

// ---------- The world map ----------
let mapReady = null;
const loadMap = () => (mapReady ??= new Promise((yes, no) => {
  document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href: LEAFLET + ".css" }));
  document.head.append(Object.assign(document.createElement("script"), { src: LEAFLET + ".js", onload: yes, onerror: () => { mapReady = null; no(new Error("The map couldn't load. Check your connection and open it again.")); } }));
}).then(() => {
  map = L.map("cityMap", { worldCopyJump: true }).setView([30, 10], 2);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' }).addTo(map);
  map.on("click", (e) => { choose(e.latlng.wrap(), ""); if (map.getZoom() < 14) map.setView(e.latlng, 15); });
}));
function choose({ lat, lng }, name) {
  spot = { lat, lon: lng }; spotName = name;
  const style = { color: "#4a3aff", weight: 2, fillOpacity: 0.12 };
  if (!ring) { ring = L.circle([lat, lng], { radius: radius(), ...style }).addTo(map); pin = L.circleMarker([lat, lng], { radius: 4, ...style, fillOpacity: 1 }).addTo(map); }
  ring.setLatLng([lat, lng]); pin.setLatLng([lat, lng]);
  $("cityBuild").disabled = false;
  say("Press “Build 3D city” to make the circle, or click somewhere else to move it.");
}
async function find(text) {
  if (!text) return;
  say(`Looking for ${text}…`);
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/search?${new URLSearchParams({ q: text, format: "jsonv2", limit: 1 })}`);
    if (!r.ok) throw new Error("search");
    const [hit] = await r.json();
    if (!hit) { say(`No place called “${text}” was found. Try another spelling, or click on the map.`, "error"); return; }
    map.setView([+hit.lat, +hit.lon], 15);
    choose({ lat: +hit.lat, lng: +hit.lon }, hit.name || hit.display_name.split(",")[0]);
  } catch { say("The search didn't answer. You can still click a place on the map.", "error"); }
}
async function openCityPicker(place = "") {
  if (!dialog.open) dialog.showModal();
  $("citySearch").value = place; say("Loading the map…");
  try { await loadMap(); } catch (e) { say(e.message, "error"); return; }
  map.invalidateSize();
  if (place) await find(place); else say("Search for a place, or click on the map.");
}

// ---------- The map data ----------
const box = (lat, lon, r) => { const dy = r / 110574, dx = r / (111320 * Math.cos((lat * Math.PI) / 180)); return [lat - dy, lon - dx, lat + dy, lon + dx]; };
async function answer(url, options = {}, seconds = 60) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), seconds * 1000);
  try { const r = await fetch(url, { ...options, signal: stop.signal }); if (!r.ok) throw new Error(`${r.status}`); const d = await r.json(); if (!d.elements?.length) throw new Error("empty"); return d.elements; } finally { clearTimeout(timer); }
}
async function mapData({ lat, lon, radius }, tell) {
  const [s, w, n, e] = box(lat, lon, radius * 1.1), around = `(around:${Math.round(radius * 1.1)},${lat},${lon})`;
  const kinds = ["building", '"building:part"', "highway", "railway", "waterway", '"natural"~"water|wood|coastline|tree_row|beach|sand|scrub|grassland|heath"', "leisure", "landuse", '"place"="square"', '"amenity"="parking"'];
  const query = `[out:json][timeout:50];(${kinds.map((k) => `way[${k}]${around};`).join("")}${["building", '"natural"="water"', "leisure", "landuse", '"natural"="wood"'].map((k) => `relation[${k}]["type"="multipolygon"]${around};`).join("")}node["natural"="tree"]${around};);out body;>;out skel qt;`;
  for (const [i, server] of OVERPASS.entries()) {
    tell(i ? "The first map server is busy, trying another…" : "Downloading map data…");
    try { return await answer(server, { method: "POST", body: new URLSearchParams({ data: query }) }); } catch { /* the next one */ }
  }
  tell("Asking OpenStreetMap directly…");
  try { return await answer(`https://api.openstreetmap.org/api/0.6/map.json?bbox=${[w, s, e, n].map((v) => v.toFixed(6))}`); }
  catch (err) { throw new Error(err.message === "empty" ? "The map has nothing here. Pick another spot." : "The map servers are busy. Try again in a minute, or pick a smaller circle."); }
}

// ---------- Building it, away from the page so nothing freezes ----------
function construct(elements, place) {
  return new Promise((yes, no) => {
    const w = new Worker(new URL("./engine/city-worker.js", import.meta.url), { type: "module" });
    w.onmessage = ({ data }) => { w.terminate(); data.error ? no(new Error(data.error)) : yes(data); };
    w.onerror = () => { w.terminate(); no(new Error("The city couldn't be built in this browser.")); };
    w.postMessage({ elements, place, credit: CREDIT });
  });
}
let working = false;
async function buildCity({ lat, lon, radius, title, save = true }) {
  if (working) return; working = true;
  const tell = window.cityProgress || (() => {});
  try {
    const elements = await mapData({ lat, lon, radius }, tell);
    tell("Building the city…");
    const { glb, counts } = await construct(elements, { lat, lon, radius });
    await window.showModel(glb.slice().buffer, title, CREDIT);
    const list = [[counts.buildings, "building"], [counts.roads, "road"], [counts.trees, "tree"]].filter((c) => c[0]).map(([n, word]) => `${n.toLocaleString()} ${word}${n > 1 ? "s" : ""}`).join(", ") || "no buildings";
    window.setCreateResult({ title, glb, meta: `${list} · ${radius * 2} m across · map data ${CREDIT}`, saved: { city: { lat, lon, radius, title } }, save });
    tell(`Done: ${list}.`, "ok");
  } catch (e) { tell(e.message, "error"); }
  finally { working = false; }
}

// ---------- Buttons ----------
$("cityClose").addEventListener("click", () => dialog.close());
$("citySearchForm").addEventListener("submit", (e) => { e.preventDefault(); if (map) find($("citySearch").value.trim()); });
$("cityRadius").addEventListener("input", () => { $("cityRadiusOut").textContent = `${radius()} m`; ring?.setRadius(radius()); });
$("cityBuild").addEventListener("click", () => {
  if (!spot) return;
  dialog.close();
  buildCity({ ...spot, radius: radius(), title: spotName || `Map at ${spot.lat.toFixed(4)}, ${spot.lon.toFixed(4)}` });
});
$("cityAsObject").addEventListener("click", () => { dialog.close(); window.generateObject?.(); });
Object.assign(window, { openCityPicker, buildCity });
