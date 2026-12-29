// Reads single map tiles out of one very large file on a server. Copyright © 2026 Hammad Ashraf. All rights reserved.
//
// Written from the two public format descriptions: PMTiles version 3 (one file that holds a whole world of tiles, with a
// table of contents) and Mapbox Vector Tile 2 (what is inside a tile). Only the few bytes needed are downloaded.
const unzip = async (bytes) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());

class Bytes {
  constructor(b) { this.b = b; this.at = 0; }
  get more() { return this.at < this.b.length; }
  number() { let v = 0, k = 1, c; do { c = this.b[this.at++]; v += (c & 127) * k; k *= 128; } while (c > 127); return v; }   // counts of any size, 7 bits at a time
  take(n) { return new Bytes(this.b.subarray(this.at, (this.at += n))); }
  text() { return new TextDecoder().decode(this.b); }
  *fields() { while (this.more) { const k = this.number(), kind = k & 7; yield [k >> 3, kind === 0 ? this.number() : kind === 2 ? this.take(this.number()) : kind === 5 ? this.take(4) : this.take(8)]; } }
}

// Tiles are numbered along a Hilbert curve, zoom level after zoom level
export function tileNumber(z, x, y) {
  let n = (4 ** z - 1) / 3;
  for (let s = 2 ** (z - 1); s >= 1; s /= 2) {
    const right = x & s ? 1 : 0, low = y & s ? 1 : 0; n += s * s * ((3 * right) ^ low);
    if (!low) { if (right) { x = s - 1 - (x & (s - 1)); y = s - 1 - (y & (s - 1)); } [x, y] = [y, x]; }
  }
  return n;
}

export class TileFile {
  constructor(url) { this.url = url; this.tables = new Map(); }
  async part(from, length) {
    const r = await fetch(this.url, { headers: { Range: `bytes=${from}-${from + length - 1}` } });
    if (r.status !== 206) throw new Error("The map tiles didn't answer.");
    return new Uint8Array(await r.arrayBuffer());
  }
  open() {
    return (this.ready ??= this.part(0, 16384).then(async (b) => {
      const v = new DataView(b.buffer), big = (i) => Number(v.getBigUint64(i, true));
      if (new TextDecoder().decode(b.subarray(0, 7)) !== "PMTiles" || b[7] !== 3) throw new Error("The map tiles have a new format.");
      this.leaves = big(40); this.data = big(56); this.zipped = b[98] === 2; this.top = b[101];
      this.root = await this.contents(b.subarray(big(8), big(8) + big(16)));
      return this;
    }));
  }
  async contents(raw) {
    const b = new Bytes(await unzip(raw)), n = b.number(), rows = []; let id = 0;
    for (let i = 0; i < n; i++) rows.push({ id: (id += b.number()) });
    for (const r of rows) r.run = b.number();
    for (const r of rows) r.length = b.number();
    rows.forEach((r, i) => { const v = b.number(); r.from = v ? v - 1 : rows[i - 1].from + rows[i - 1].length; });
    return rows;
  }
  // The tile's layers, or null where the map has nothing
  async tile(z, x, y) {
    await this.open();
    const id = tileNumber(z, x, y); let rows = this.root;
    for (let depth = 0; depth < 4; depth++) {
      let lo = 0, hi = rows.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (rows[m].id <= id) lo = m; else hi = m - 1; }
      const r = rows[lo]; if (!r || r.id > id) return null;
      if (r.run) { if (id >= r.id + r.run) return null; const raw = await this.part(this.data + r.from, r.length); return layers(this.zipped ? await unzip(raw) : raw); }
      const at = this.leaves + r.from; if (!this.tables.has(at)) this.tables.set(at, this.part(at, r.length).then((b) => this.contents(b)));
      rows = await this.tables.get(at);
    }
    return null;
  }
}

const signed = (n) => (n % 2 ? -(n + 1) / 2 : n / 2);
function plain(b) {
  for (const [f, v] of b.fields()) {
    if (f === 1) return v.text();
    if (f === 2 || f === 3) { const d = new DataView(v.b.buffer, v.b.byteOffset); return f === 2 ? d.getFloat32(0, true) : d.getFloat64(0, true); }
    if (f === 6) return signed(v);
    if (f === 7) return !!v;
    return v;
  }
  return null;
}
// { layer: { size, items: [{ kind: 1 points | 2 lines | 3 areas, tags, lines: [[[x, y], ...], ...] }] } }
function layers(bytes) {
  const out = {};
  for (const [f, v] of new Bytes(bytes).fields()) {
    if (f !== 3) continue;
    const layer = { size: 4096, items: [] }, keys = [], values = [], raw = []; let name = "";
    for (const [g, w] of v.fields()) { if (g === 1) name = w.text(); else if (g === 2) raw.push(w); else if (g === 3) keys.push(w.text()); else if (g === 4) values.push(plain(w)); else if (g === 5) layer.size = w; }
    for (const r of raw) {
      const item = { kind: 0, tags: {}, lines: [] };
      for (const [g, w] of r.fields()) {
        if (g === 3) item.kind = w;
        else if (g === 2) while (w.more) { const k = keys[w.number()]; item.tags[k] = values[w.number()]; }
        else if (g === 4) {
          let x = 0, y = 0, line = null;
          while (w.more) {
            const c = w.number(), what = c & 7; if (what === 7) continue;
            for (let i = c >> 3; i > 0; i--) { x += signed(w.number()); y += signed(w.number()); if (what === 1) item.lines.push((line = [])); line.push([x, y]); }
          }
        }
      }
      layer.items.push(item);
    }
    out[name] = layer;
  }
  return out;
}
