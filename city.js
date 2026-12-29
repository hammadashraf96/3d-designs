// City maps: pick a place on a world map, and the area is built in 3D on its real ground.
// Copyright © 2026 Hammad Ashraf. All rights reserved. Map data © OpenStreetMap contributors (ODbL).
const $ = (id) => document.getElementById(id);
const LEAFLET = "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet";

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

// ---------- Building it, away from the page so nothing freezes ----------
function construct(place, tell) {
  return new Promise((yes, no) => {
    const w = new Worker(new URL("./engine/city-worker.js", import.meta.url), { type: "module" });
    w.onmessage = ({ data }) => { if (data.text) { tell(data.text); return; } w.terminate(); data.error ? no(new Error(data.error)) : yes(data); };
    w.onerror = () => { w.terminate(); no(new Error("The city couldn't be built in this browser.")); };
    w.postMessage(place);
  });
}
const some = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
// Says what was built, and where the heights came from
function summary(c, land) {
  const from = [[c.mapped, "from the map"], [c.measured, "measured from space"], [c.guessed, "estimated"]].filter((x) => x[0]);
  const heights = from.length > 1 ? ` (heights: ${from.map(([n, how]) => `${n.toLocaleString()} ${how}`).join(", ")})` : from.length ? ` (heights ${from[0][1]})` : "";
  return [c.buildings ? some(c.buildings, "building") + heights : "no buildings", c.roads && some(c.roads, "road"), c.trees && some(c.trees, "tree"), land ? `${Math.round(c.relief)} m from the lowest to the highest ground` : "flat ground, because the land heights didn't load"].filter(Boolean).join(", ");
}
let working = false;
async function buildCity({ lat, lon, radius, title, save = true }) {
  if (working) return; working = true;
  const tell = window.cityProgress || (() => {});
  try {
    tell("Downloading the map…");
    const { glb, counts, credit, land } = await construct({ lat, lon, radius }, tell);
    await window.showModel(glb.slice().buffer, title, credit);
    const text = summary(counts, land);
    window.setCreateResult({ title, glb, meta: `${text[0].toUpperCase()}${text.slice(1)}. ${radius * 2} m across.`, saved: { city: { lat, lon, radius, title } }, save });
    tell(`Done: ${title} is ready. Drag to look around, scroll or pinch to come closer.`, "ok");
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
