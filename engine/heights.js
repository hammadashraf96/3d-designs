// How tall buildings are, measured from space. Copyright © 2026 Hammad Ashraf. All rights reserved.
//
// Most cities outside Europe and North America have no building heights on the map. Google's Open Buildings 2.5D data
// (CC BY 4.0) has them for Africa, South and South-East Asia and Latin America, as very large pictures whose dots are
// metres. This reads the few pieces of those pictures around a place. Written from the public TIFF description.
const STORE = "https://storage.googleapis.com/storage/v1/b/open-buildings-temporal-data/o", WHEN = "2023_06_30";
const rad = Math.PI / 180;

// The pictures are filed by S2 cell, a numbering of the globe by the six faces of a cube and a curve over each face
export function cellName(lat, lon, level = 7) {
  const c = Math.cos(lat * rad), p = [c * Math.cos(lon * rad), c * Math.sin(lon * rad), Math.sin(lat * rad)];
  let face = 0; for (const k of [1, 2]) if (Math.abs(p[k]) > Math.abs(p[face])) face = k; if (p[face] < 0) face += 3;
  const [x, y, z] = p, uv = [[y / x, z / x], [-x / y, z / y], [-x / z, -y / z], [z / x, y / x], [z / y, -x / y], [-y / z, -x / z]][face];
  const [i, j] = uv.map((u) => Math.min(2 ** 30 - 1, Math.max(0, Math.floor((u >= 0 ? 0.5 * Math.sqrt(1 + 3 * u) : 1 - 0.5 * Math.sqrt(1 - 3 * u)) * 2 ** 30))));
  let way = face & 1, id = BigInt(face); const order = [[0, 1, 3, 2], [0, 3, 1, 2], [2, 3, 1, 0], [2, 1, 3, 0]], next = [1, 0, 0, 3];   // where on the curve each quarter comes
  for (let k = 29; k >= 30 - level; k--) { const at = order[way][(((i >> k) & 1) << 1) | ((j >> k) & 1)]; id = (id << 2n) | BigInt(at); way ^= next[at]; }
  return (((id << 1n) | 1n) << BigInt(60 - 2 * level)).toString(16).padStart(16, "0").replace(/0+$/, "");
}
// Metres east and north in one of the world's 60 map strips (UTM)
export function toStrip(lat, lon, strip) {
  const a = 6378137, f = 1 / 298.257223563, e = f * (2 - f), g = e / (1 - e), p = lat * rad, s = Math.sin(p), c = Math.cos(p), N = a / Math.sqrt(1 - e * s * s), T = (s / c) ** 2, C = g * c * c, A = c * (lon - (strip * 6 - 183)) * rad;
  const M = a * ((1 - e / 4 - (3 * e * e) / 64 - (5 * e ** 3) / 256) * p - ((3 * e) / 8 + (3 * e * e) / 32 + (45 * e ** 3) / 1024) * Math.sin(2 * p) + ((15 * e * e) / 256 + (45 * e ** 3) / 1024) * Math.sin(4 * p) - ((35 * e ** 3) / 3072) * Math.sin(6 * p));
  return [500000 + 0.9996 * N * (A + ((1 - T + C) * A ** 3) / 6 + ((5 - 18 * T + T * T + 72 * C - 58 * g) * A ** 5) / 120), (lat < 0 ? 1e7 : 0) + 0.9996 * (M + N * (s / c) * ((A * A) / 2 + ((5 - T + 9 * C + 4 * C * C) * A ** 4) / 24 + ((61 - 58 * T + T * T + 600 * C - 330 * g) * A ** 6) / 720))];
}

const link = (name) => `${STORE}/${encodeURIComponent(name)}?alt=media`;
async function part(name, from, length) {
  const r = await fetch(link(name), { headers: { Range: `bytes=${from}-${from + length - 1}` } });
  if (r.status !== 206) throw new Error("no heights"); return new DataView(await r.arrayBuffer());
}
const inflate = async (view) => new Uint8Array(await new Response(new Blob([view]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer());

// The start of a picture file: where on Earth it is, and the sizes it is stored in
async function openPicture(name) {
  const v = await part(name, 0, 4096), wide = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 12: 8, 16: 8 };
  if (v.getUint16(0) !== 0x4949) throw new Error("new format");
  const big = v.getUint16(2, true) === 43, num = (at, kind) => (kind === 3 ? v.getUint16(at, true) : kind === 4 ? v.getUint32(at, true) : kind === 12 ? v.getFloat64(at, true) : Number(v.getBigUint64(at, true))), word = big ? 8 : 4, wordKind = big ? 16 : 4;
  const sizes = []; let at = num(big ? 8 : 4, wordKind), place = null, strip = 0;
  while (at && at < v.byteLength - 300) {
    const n = big ? num(at, 16) : v.getUint16(at, true), tags = {}; at += big ? 8 : 2;
    for (let i = 0; i < n; i++, at += big ? 20 : 12) { const kind = v.getUint16(at + 2, true), count = num(at + 4, wordKind), here = at + 4 + word; tags[v.getUint16(at, true)] = { kind, count, at: (wide[kind] || 1) * count <= word ? here : num(here, wordKind) }; }
    const one = (t, k = 0) => num(tags[t].at + k * wide[tags[t].kind], tags[t].kind);
    if (!place) { place = { x: one(33922, 3), y: one(33922, 4), dot: one(33550) }; const g = tags[34735]; for (let k = 4; k < g.count; k += 4) if (one(34735, k) === 3072) strip = one(34735, k + 3); }
    if (one(259) !== 8 || one(317) !== 3 || one(284) !== 2) throw new Error("new format");
    sizes.push({ wide: one(256), high: one(257), tile: one(322), starts: tags[324], lengths: tags[325] });
    at = num(at, wordKind);
  }
  return { name, ...place, strip: strip % 100, south: strip >= 32700, sizes, wide };
}
async function heightTile(pic, size, col, row) {
  const across = Math.ceil(size.wide / size.tile), down = Math.ceil(size.high / size.tile), i = across * down + row * across + col;       // the second of three layers is height
  const read = async (t) => { const w = pic.wide[t.kind], v = await part(pic.name, t.at + i * w, w); return w === 8 ? Number(v.getBigUint64(0, true)) : v.getUint32(0, true); };
  const [from, length] = await Promise.all([read(size.starts), read(size.lengths)]); if (!length) return null;
  const raw = await inflate(await part(pic.name, from, length)), n = size.tile, out = new Float32Array(n * n), row4 = new Uint8Array(n * 4), bytes = new DataView(new ArrayBuffer(4));
  for (let y = 0; y < n; y++) {   // each row holds the differences between bytes, most telling bytes first
    let sum = 0; for (let k = 0; k < n * 4; k++) row4[k] = sum = (sum + raw[y * n * 4 + k]) & 255;
    for (let x = 0; x < n; x++) { for (let b = 0; b < 4; b++) bytes.setUint8(b, row4[x + b * n]); out[y * n + x] = bytes.getFloat32(0); }
  }
  return out;
}

// Returns a function (x, y) => metres above the ground there, or null where nothing is known.
// x and y are metres east and north of the place.
export async function buildingHeights({ lat, lon, radius }) {
  if (lat > 40 || lat < -56 || (lon > -34 && lon < -20)) return null;
  const East = 111320 * Math.cos(lat * rad), North = 110574, corners = [[0, 0], [1, 1], [1, -1], [-1, 1], [-1, -1]].map(([a, b]) => [lat + (b * radius) / North, lon + (a * radius) / East]);
  const pictures = [], cells = new Set(corners.map((c) => cellName(...c)));
  await Promise.all([...cells].map(async (cell) => {
    const r = await fetch(`${STORE}?${new URLSearchParams({ prefix: `v1/geotiffs/${cell}_${WHEN}/`, fields: "items(name)" })}`); if (!r.ok) return;
    const names = ((await r.json()).items || []).map((i) => i.name).filter((n) => n.endsWith(".tif"));
    await Promise.all(names.map(async (n) => { const p = await openPicture(n).catch(() => null); if (p) pictures.push(p); }));
  }));
  const pieces = [];
  await Promise.all(pictures.map(async (pic) => {
    const size = pic.sizes.filter((s) => (pic.sizes[0].wide / s.wide) * pic.dot >= 1.9).sort((a, b) => b.wide - a.wide)[0] || pic.sizes[0], dot = (pic.sizes[0].wide / size.wide) * pic.dot, step = dot * size.tile;
    const at = corners.map((c) => { const [x, y] = toStrip(...c, pic.strip); return [(x - pic.x) / step, (pic.y - y) / step]; }), xs = at.map((p) => p[0]), ys = at.map((p) => p[1]), last = size.wide / size.tile;
    for (let row = Math.max(0, Math.floor(Math.min(...ys))); row <= Math.max(...ys) && row < last; row++) for (let col = Math.max(0, Math.floor(Math.min(...xs))); col <= Math.max(...xs) && col < last; col++) pieces.push({ pic, size, dot, col, row });
  }));
  if (!pieces.length || pieces.length > 24) return null;
  await Promise.all(pieces.map(async (p) => { p.data = await heightTile(p.pic, p.size, p.col, p.row).catch(() => null); }));
  const ready = pieces.filter((p) => p.data); if (!ready.length) return null;
  // One small step east or north is the same everywhere in the circle, so work out each strip's directions once
  const frames = new Map(); for (const p of ready) if (!frames.has(p.pic.strip)) { const o = toStrip(lat, lon, p.pic.strip), e = toStrip(lat, lon + 100 / East, p.pic.strip), n = toStrip(lat + 100 / North, lon, p.pic.strip); frames.set(p.pic.strip, [o, [(e[0] - o[0]) / 100, (e[1] - o[1]) / 100], [(n[0] - o[0]) / 100, (n[1] - o[1]) / 100]]); }
  return (x, y) => {
    for (const p of ready) {
      const [o, e, n] = frames.get(p.pic.strip), t = p.size.tile, u = Math.floor((o[0] + e[0] * x + n[0] * y - p.pic.x) / p.dot) - p.col * t, v = Math.floor((p.pic.y - (o[1] + e[1] * x + n[1] * y)) / p.dot) - p.row * t;
      if (u < 0 || v < 0 || u >= t || v >= t) continue;
      const h = p.data[v * t + u]; if (h >= 0 && h < 200) return h;
    }
    return null;
  };
}
