// Writes parts as a .glb file (binary glTF 2.0). Copyright © 2026 Hammad Ashraf. All rights reserved.
// parts: [{ name, mesh: { points, tris }, paint: { colour, metal, rough, glow, alpha }, smooth }]. Z is up in, Y is up out.
const PLAIN = { colour: [0.72, 0.73, 0.75], metal: 0, rough: 0.65, glow: 0, alpha: 1 };
const linear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);

// Corners whose faces meet at less than the angle share one normal, so round things look round
function shade({ points, tris }, angle) {
  const limit = Math.cos((angle * Math.PI) / 180), n = tris.length, N = new Float64Array(n * 3), A = new Float64Array(n), at = points.map(() => []);
  tris.forEach((t, i) => {
    const [a, b, c] = t.map((k) => points[k]), u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const x = u[1] * v[2] - u[2] * v[1], y = u[2] * v[0] - u[0] * v[2], z = u[0] * v[1] - u[1] * v[0], l = Math.hypot(x, y, z) || 1;
    N[i * 3] = x / l; N[i * 3 + 1] = y / l; N[i * 3 + 2] = z / l; A[i] = l; for (const k of t) at[k].push(i);
  });
  const P = [], M = [], I = [], seen = new Map();
  tris.forEach((t, i) => t.forEach((k) => {
    let x = 0, y = 0, z = 0;
    for (const j of at[k]) if (N[i * 3] * N[j * 3] + N[i * 3 + 1] * N[j * 3 + 1] + N[i * 3 + 2] * N[j * 3 + 2] >= limit) { x += N[j * 3] * A[j]; y += N[j * 3 + 1] * A[j]; z += N[j * 3 + 2] * A[j]; }
    const l = Math.hypot(x, y, z); if (l > 1e-300) { x /= l; y /= l; z /= l; } else { x = N[i * 3]; y = N[i * 3 + 1]; z = N[i * 3 + 2]; if (!x && !y && !z) z = 1; }
    const key = `${k},${Math.round(x * 200)},${Math.round(y * 200)},${Math.round(z * 200)}`;
    let id = seen.get(key);
    if (id === undefined) { id = P.length / 3; seen.set(key, id); const p = points[k]; P.push(p[0], p[2], -p[1]); M.push(x, z, -y); }
    I.push(id);
  }));
  return { P: new Float32Array(P), M: new Float32Array(M), I: P.length / 3 < 65535 ? new Uint16Array(I) : new Uint32Array(I) };
}
export function writeGlb(parts, { title = "model", credit } = {}) {
  const json = { asset: { version: "2.0", generator: "Whittle", ...(credit ? { copyright: credit } : {}) }, scene: 0, scenes: [{ name: title, nodes: [] }], nodes: [], meshes: [], materials: [], accessors: [], bufferViews: [], buffers: [{ byteLength: 0 }] };
  const chunks = [], materials = new Map(), used = new Set(); let size = 0;
  const store = (data, target) => { const bytes = new Uint8Array(data.buffer), pad = (4 - (bytes.length % 4)) % 4; json.bufferViews.push({ buffer: 0, byteOffset: size, byteLength: bytes.length, target }); chunks.push(bytes, new Uint8Array(pad)); size += bytes.length + pad; return json.bufferViews.length - 1; };
  const accessor = (data, type, target, comp, extra) => json.accessors.push({ bufferView: store(data, target), componentType: comp, count: data.length / (type === "VEC3" ? 3 : 1), type, ...extra }) - 1;
  for (const part of parts) {
    if (!part.mesh.tris.length) continue;
    const { P, M, I } = shade(part.mesh, part.smooth ?? 32), paint = { ...PLAIN, ...part.paint }, key = JSON.stringify(paint);
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < P.length; i++) { const k = i % 3; if (P[i] < lo[k]) lo[k] = P[i]; if (P[i] > hi[k]) hi[k] = P[i]; }
    if (!materials.has(key)) {
      const c = paint.colour.map(linear), m = { name: part.name, pbrMetallicRoughness: { baseColorFactor: [...c, paint.alpha], metallicFactor: paint.metal, roughnessFactor: paint.rough } };
      if (paint.alpha < 1) { m.alphaMode = "BLEND"; m.doubleSided = false; }
      if (paint.glow > 0) { m.emissiveFactor = c; if (paint.glow !== 1) { m.extensions = { KHR_materials_emissive_strength: { emissiveStrength: paint.glow } }; used.add("KHR_materials_emissive_strength"); } }
      materials.set(key, json.materials.push(m) - 1);
    }
    json.meshes.push({ name: part.name, primitives: [{ attributes: { POSITION: accessor(P, "VEC3", 34962, 5126, { min: lo, max: hi }), NORMAL: accessor(M, "VEC3", 34962, 5126) }, indices: accessor(I, "SCALAR", 34963, I instanceof Uint16Array ? 5123 : 5125), material: materials.get(key) }] });
    json.scenes[0].nodes.push(json.nodes.push({ name: part.name, mesh: json.meshes.length - 1 }) - 1);
  }
  if (used.size) json.extensionsUsed = [...used];
  json.buffers[0].byteLength = size;
  let head = new TextEncoder().encode(JSON.stringify(json)); const pad = (4 - (head.length % 4)) % 4;
  if (pad) { const h = new Uint8Array(head.length + pad).fill(32); h.set(head); head = h; }
  const out = new Uint8Array(28 + head.length + size), view = new DataView(out.buffer);
  [0x46546c67, 2, out.length, head.length, 0x4e4f534a].forEach((v, i) => view.setUint32(i * 4, v, true)); out.set(head, 20);
  let at = 20 + head.length; view.setUint32(at, size, true); view.setUint32(at + 4, 0x004e4942, true); at += 8;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}
