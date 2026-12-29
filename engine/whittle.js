// Whittle: a small language for solid models. Copyright © 2026 Hammad Ashraf. All rights reserved.
//
// run(script) returns { units, parts: [{ name, faces, paint, smooth }] }. Scripts are read and worked out
// here, never run as JavaScript, so a script can't reach the page it is on. See reference.md.
import * as G from "./geometry.js";

export class WhittleError extends Error { constructor(text, line) { super(line ? `Line ${line}: ${text}` : text); this.line = line; } }

// ---------- Reading ----------
const TOKEN = /[ \t\r]+|#[^\n]*|(\n)|(\d+\.\d+(?:e[+-]?\d+)?|\d+(?:e[+-]?\d+)?|\.\d+)|([A-Za-z_]\w*)|"([^"\n]*)"|(\.\.|==|!=|<=|>=|&&|\|\||[-+*/%^()[\],.:?=<>!])/y;
function tokens(text) {
  const out = []; let line = 1, depth = 0; TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.length) {
    const from = TOKEN.lastIndex, m = TOKEN.exec(text);
    if (!m) throw new WhittleError(`can't read "${text.slice(from, from + 12).split("\n")[0]}"`, line);
    if (m[1]) { if (!depth) out.push({ t: "end", line }); line++; }
    else if (m[2]) out.push({ t: "num", v: +m[2], line });
    else if (m[3]) out.push({ t: "name", v: m[3], line });
    else if (m[4] !== undefined) out.push({ t: "text", v: m[4], line });
    else if (m[5]) { if ("([".includes(m[5])) depth++; if (")]".includes(m[5])) depth = Math.max(0, depth - 1); out.push({ t: m[5], line }); }
  }
  out.push({ t: "end", line }, { t: "stop", line });
  // A line that starts with a dot carries on the line before it
  return out.filter((k, i) => { if (k.t !== "end") return true; let j = i + 1; while (out[j] && out[j].t === "end") j++; return !(out[j] && out[j].t === "."); });
}
const WORDS = new Set(["let", "fn", "part", "units", "for", "in", "true", "false"]);
const LEVELS = [["||"], ["&&"], ["==", "!=", "<", ">", "<=", ">="], ["+", "-"], ["*", "/", "%"]];

function parse(text) {
  const ks = tokens(text); let at = 0;
  const now = () => ks[at], is = (t) => ks[at].t === t, word = (w) => ks[at].t === "name" && ks[at].v === w;
  const shown = (k) => (k.t === "end" ? "the end of the line" : k.t === "stop" ? "the end of the script" : `"${k.v ?? k.t}"`);
  const need = (t, why) => { if (!is(t)) throw new WhittleError(`expected ${why || `"${t}"`} but found ${shown(now())}`, now().line); return ks[at++]; };
  const newName = (what) => { const k = need("name", what); if (WORDS.has(k.v)) throw new WhittleError(`"${k.v}" is a word of the language, so it can't be a name`, k.line); return k.v; };

  function level(n) {
    if (n === LEVELS.length) return minus();
    let a = level(n + 1);
    while (LEVELS[n].includes(now().t)) { const k = ks[at++]; a = { op: k.t, a, b: level(n + 1), line: k.line }; }
    return a;
  }
  function minus() {
    if (is("-") || is("!")) { const k = ks[at++]; return { op: k.t === "-" ? "neg" : "not", a: minus(), line: k.line }; }
    if (is("+")) at++;
    const a = after();
    if (is("^")) { const k = ks[at++]; return { op: "^", a, b: minus(), line: k.line }; }
    return a;
  }
  function after() {
    let a = one();
    for (;;) {
      if (is(".")) { const line = ks[at++].line, name = need("name", "the name of an action").v; a = { call: name, on: a, args: args(), line }; }
      else if (is("[") && ks[at - 1].t !== "end") { const line = ks[at++].line, i = whole(); need("]"); a = { index: i, of: a, line }; }
      else return a;
    }
  }
  function args() {
    need("("); const out = [];
    while (!is(")")) {
      if (now().t === "name" && ks[at + 1].t === ":" && !word("for")) { const name = ks[at].v; at += 2; out.push({ name, value: whole() }); }
      else out.push({ value: item() });
      if (!is(")")) need(",", '"," or ")"');
    }
    at++; return out;
  }
  // "for x in list: value", also with several loops: "for x in a, y in b: value"
  function item() {
    if (!word("for")) return whole();
    const line = ks[at++].line, loops = [];
    do { if (loops.length) at++; const name = newName("a name after for"); if (!word("in")) throw new WhittleError('expected "in"', now().line); at++; loops.push({ name, list: range() }); } while (is(",") && ks[at + 1].t === "name" && ks[at + 2]?.v === "in");
    let test = null;
    need(":"); const body = item();
    return { each: loops, body, test, line };
  }
  function range() { const a = level(0); if (!is("..")) return a; const line = ks[at++].line; return { range: [a, level(0)], line }; }
  function whole() {
    const a = range();
    if (!is("?")) return a;
    const line = ks[at++].line, yes = whole(); need(":"); return { test: a, yes, no: whole(), line };
  }
  function one() {
    const k = now();
    if (k.t === "num" || k.t === "text") { at++; return { value: k.v }; }
    if (k.t === "(") { at++; const a = whole(); need(")"); return a; }
    if (k.t === "[") { at++; const items = []; while (!is("]")) { items.push(item()); if (!is("]")) need(",", '"," or "]"'); } at++; return { items, line: k.line }; }
    if (k.t === "name") {
      at++;
      if (k.v === "true" || k.v === "false") return { value: k.v === "true" };
      if (WORDS.has(k.v)) throw new WhittleError(`"${k.v}" can't be used here`, k.line);
      if (is("(")) return { call: k.v, args: args(), line: k.line };
      return { name: k.v, line: k.line };
    }
    throw new WhittleError(`didn't expect ${shown(k)}`, k.line);
  }

  const out = [];
  while (!is("stop")) {
    if (is("end")) { at++; continue; }
    const k = now(), kind = k.v;
    if (!["let", "fn", "part", "units"].includes(kind)) throw new WhittleError(`a line must start with let, fn, part or units, not ${shown(k)}`, k.line);
    at++;
    if (kind === "units") out.push({ kind, name: need("name", "a unit such as m or mm").v, line: k.line });
    else {
      const name = newName("a name"), params = [];
      if (kind === "fn") { need("("); while (!is(")")) { const p = newName("a name for the input"); params.push({ name: p, value: is("=") ? (at++, whole()) : null }); if (!is(")")) need(","); } at++; }
      need("="); out.push({ kind, name, params, value: item(), line: k.line });
    }
    if (!is("stop")) need("end", "the end of the line");
  }
  return out;
}

// ---------- Values ----------
class Solid { constructor(faces, paint = null, smooth = null) { this.faces = faces; this.paint = paint; this.smooth = smooth; } with(faces) { return new Solid(faces, this.paint, this.smooth); } }
const kindOf = (v) => (v instanceof Solid ? "a solid" : Array.isArray(v) ? "a list" : typeof v === "number" ? "a number" : typeof v === "string" ? "text" : typeof v === "boolean" ? "true or false" : "nothing");
const LIMIT = { faces: 600000, steps: 3000000, list: 20000 };

const COLOURS = { white: "#f4f4f2", black: "#1c1c1e", grey: "#8a8d91", gray: "#8a8d91", silver: "#c6c9cd", red: "#c0392b", orange: "#e07b28", yellow: "#f0c030", green: "#3f8f4f", blue: "#2f6fb5", navy: "#1f3558", purple: "#6d4aa0", pink: "#e59ab4", brown: "#7a4e2d", wood: "#a9764a", gold: "#d4a83a", brass: "#c9a24b", copper: "#b8703f", steel: "#9aa3ab", stone: "#a39d92", concrete: "#b5b2aa", brick: "#9c4f3c", glass: "#cfe3ea", water: "#3a7ca5", grass: "#6a9a4f", cream: "#efe6d2" };
function colour(c, line) {
  if (Array.isArray(c) && c.length === 3 && c.every((x) => typeof x === "number")) return c.map((x) => Math.min(1, Math.max(0, x)));
  if (typeof c === "string") {
    let h = (COLOURS[c.toLowerCase()] || c).replace(/^#/, ""); if (h.length === 3) h = [...h].map((x) => x + x).join("");
    if (/^[0-9a-f]{6}$/i.test(h)) return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  }
  throw new WhittleError(`paint needs a colour like "#c0392b", [0.8, 0.2, 0.1] or one of: ${Object.keys(COLOURS).join(", ")}`, line);
}

// Each entry: inputs in order. A name with = has a default, ! means it must be more than 0.
const num = (v) => typeof v === "number" && Number.isFinite(v);
function solidOf(v, line, who) {
  if (v instanceof Solid) return v;
  if (Array.isArray(v)) {
    const all = v.flat(Infinity);
    if (!all.length) return new Solid([]);
    if (all.every((x) => x instanceof Solid)) { const faces = []; for (const s of all) for (const f of s.faces) faces.push(f); return new Solid(faces, all.find((s) => s.paint)?.paint, all.find((s) => s.smooth !== null)?.smooth ?? null); }
  }
  throw new WhittleError(`${who} needs a solid, not ${kindOf(v)}`, line);
}
const pointList = (n) => (v, line, who) => {
  if (!Array.isArray(v) || !v.every((p) => Array.isArray(p) && p.length >= 2 && p.length <= 3 && p.every(num))) throw new WhittleError(`${who} needs a list of points like ${n === 2 ? "[[0, 0], [1, 0], [1, 2]]" : "[[0, 0, 0], [0, 1, 2]]"}`, line);
  return v;
};
const sidesOf = (n) => Math.max(3, Math.min(256, Math.round(n)));
const shift = (x, y, z) => [[1, 0, 0, x], [0, 1, 0, y], [0, 0, 1, z]];

// SHAPES: name -> [inputs, make]. Inputs: "w!" more than 0, "x=0" has a default, "pts@" a list of points, "s*" solids
const SHAPES = {
  box: [["w!", "d!", "h!", "round=0", "corners=0"], (a) => G.box(a.w, a.d, a.h, a)],
  cylinder: [["r!", "h!", "top=r", "bevel=0", "sides=48"], (a) => G.cylinder(a.r, a.h, { ...a, top: a.top === "r" ? a.r : Math.max(0, a.top), sides: sidesOf(a.sides) })],
  cone: [["r!", "h!", "top=0", "sides=48"], (a) => G.cylinder(a.r, a.h, { ...a, sides: sidesOf(a.sides) })],
  sphere: [["r!", "sides=48"], (a) => G.sphere(a.r, { sides: sidesOf(Math.max(6, a.sides)) })],
  torus: [["r!", "tube!", "sides=48"], (a) => G.torus(a.r, a.tube, { sides: sidesOf(Math.max(8, a.sides)) })],
  extrude: [["points@", "h!", "top=1", "twist=0", "bevel=0", "holes=none"], (a) => G.extrude(a.points, a.h, { ...a, holes: a.holes === "none" ? [] : a.holes })],
  lathe: [["points@", "sides=64", "angle=360"], (a) => G.lathe(a.points, { ...a, sides: sidesOf(a.sides) })],
  tube: [["points@", "r", "sides=12", "closed=false"], (a) => G.tube(a.points, a.r, { ...a, sides: sidesOf(a.sides) })],
  sweep: [["outline@", "points@", "scale=1", "closed=false"], (a) => G.sweep(a.outline, a.points, { closed: a.closed, scale: a.scale === 1 ? null : a.scale })],
  loft: [["rows"], (a) => G.loft(a.rows)],
  gear: [["teeth!", "module!", "h!", "bore=0"], (a) => { const g = G.extrude(G.gearOutline(Math.max(5, Math.round(a.teeth)), a.module), a.h); return a.bore > 0 ? G.cut(g, G.transform(G.cylinder(a.bore, a.h * 3), shift(0, 0, -a.h))) : g; }],
};
const turnPoint = (p, deg) => { const a = (deg * Math.PI) / 180; return [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)]; };
const OUTLINES = {
  circle: [["r!", "sides=48"], (a) => Array.from({ length: sidesOf(a.sides) }, (_, i, n = sidesOf(a.sides)) => turnPoint([a.r, 0], (360 * i) / n))],
  rect: [["w!", "d!", "corners=0"], (a) => G.rectangle(a.w, a.d, a.corners)],
  polygon: [["sides!", "r!"], (a) => Array.from({ length: sidesOf(a.sides) }, (_, i, n = sidesOf(a.sides)) => turnPoint([a.r, 0], (360 * i) / n))],
  star: [["tips!", "r!", "inner!"], (a) => Array.from({ length: 2 * Math.round(a.tips) }, (_, i) => turnPoint([i % 2 ? a.inner : a.r, 0], (180 * i) / Math.round(a.tips)))],
  arc: [["r!", "from", "to", "steps=24"], (a) => Array.from({ length: Math.max(1, Math.round(a.steps)) + 1 }, (_, i, n = Math.max(1, Math.round(a.steps))) => turnPoint([a.r, 0], a.from + ((a.to - a.from) * i) / n))],
  // a smooth line through the points
  curve: [["points@", "steps=8", "closed=false"], (a) => {
    const p = a.points.map((q) => [q[0], q[1], q[2] || 0]), n = p.length, out = [], flat = a.points.every((q) => q.length === 2), steps = Math.max(1, Math.min(64, Math.round(a.steps)));
    if (n < 3) return a.points;
    const get = (i) => (a.closed ? p[(i + n) % n] : p[Math.max(0, Math.min(n - 1, i))]);
    for (let i = 0; i < (a.closed ? n : n - 1); i++) for (let k = 0; k < steps; k++) {
      const t = k / steps, [A, B, C, D] = [get(i - 1), get(i), get(i + 1), get(i + 2)];
      out.push([0, 1, 2].map((x) => { const s = (C[x] - A[x]) / 2, e = (D[x] - B[x]) / 2, d = B[x] - C[x]; return B[x] + t * (s + t * (-3 * d - 2 * s - e + t * (2 * d + s + e))); }));
    }
    if (!a.closed) out.push(p[n - 1]);
    return flat ? out.map((q) => q.slice(0, 2)) : out;
  }],
};
const ACTIONS = {
  move: [["x=0", "y=0", "z=0"], (s, a) => s.with(G.transform(s.faces, shift(a.x, a.y, a.z)))],
  turn: [["x=0", "y=0", "z=0"], (s, a) => s.with(G.transform(s.faces, G.rotation(a.x, a.y, a.z)))],
  scale: [["x!", "y=x", "z=x"], (s, a) => { const y = a.y === "x" ? a.x : a.y, z = a.z === "x" ? a.x : a.z; if (!(y > 0 && z > 0)) throw new WhittleError("scale needs numbers above 0"); return s.with(G.transform(s.faces, [[a.x, 0, 0, 0], [0, y, 0, 0], [0, 0, z, 0]])); }],
  mirror: [["axis"], (s, a) => { const k = ["x", "y", "z"].indexOf(a.axis); if (k < 0) throw new WhittleError('mirror needs "x", "y" or "z"'); return s.with(G.transform(s.faces, [0, 1, 2].map((r) => [0, 1, 2, 3].map((c) => (r === c ? (r === k ? -1 : 1) : 0))))); }],
  join: [["others*"], (s, a) => s.with(a.others.reduce((f, o) => G.join(f, o.faces), s.faces))],
  cut: [["others*"], (s, a) => s.with(a.others.reduce((f, o) => G.cut(f, o.faces), s.faces))],
  keep: [["others*"], (s, a) => s.with(a.others.reduce((f, o) => G.common(f, o.faces), s.faces))],
  ring: [["count!", "angle=360"], (s, a) => { const n = Math.round(a.count), all = []; for (let i = 0; i < n; i++) all.push(...G.transform(s.faces, G.rotation(0, 0, (a.angle * i) / n))); return s.with(all); }],
  row: [["count!", "x=0", "y=0", "z=0"], (s, a) => { const all = []; for (let i = 0; i < Math.round(a.count); i++) all.push(...G.transform(s.faces, shift(a.x * i, a.y * i, a.z * i))); return s.with(all); }],
  smooth: [["angle"], (s, a) => new Solid(s.faces, s.paint, a.angle)],
  paint: [["colour", "metal=0", "rough=0.6", "glow=0", "alpha=1"], (s, a) => { const k = (v) => Math.min(1, Math.max(0, v)); return new Solid(s.faces, { colour: colour(a.colour), metal: k(a.metal), rough: k(a.rough), glow: Math.max(0, a.glow), alpha: k(a.alpha) }, s.smooth); }],
};
const rad = Math.PI / 180;
const MATHS = {
  sin: (d) => Math.sin(d * rad), cos: (d) => Math.cos(d * rad), tan: (d) => Math.tan(d * rad), atan2: (y, x) => Math.atan2(y, x) / rad, asin: (v) => Math.asin(v) / rad, acos: (v) => Math.acos(v) / rad,
  sqrt: Math.sqrt, abs: Math.abs, floor: Math.floor, ceil: Math.ceil, round: Math.round, min: Math.min, max: Math.max, exp: Math.exp, log: Math.log, hypot: Math.hypot,
  // the same seed always gives the same number from 0 to 1
  random: (seed) => { let x = Math.imul(Math.floor(seed * 1000) ^ 0x5bd1e995, 0x27d4eb2f); x ^= x >>> 15; x = Math.imul(x, 0x85ebca6b); return ((x ^ (x >>> 13)) >>> 0) / 4294967296; },
};

for (const table of [SHAPES, OUTLINES, ACTIONS, MATHS, COLOURS]) Object.setPrototypeOf(table, null);   // only our own names count
function takeArgs(spec, given, who, line) {
  const out = {}, names = spec.map((s) => s.match(/^\w+/)[0]);
  const many = spec.findIndex((s) => s.endsWith("*"));
  if (many >= 0) {
    if (given.some((g) => g.name)) throw new WhittleError(`${who} takes solids only`, line);
    out[names[many]] = given.map((g) => solidOf(g.value, line, who));
    if (!given.length) throw new WhittleError(`${who} needs at least one solid`, line);
    return out;
  }
  given.filter((g) => !g.name).forEach((g, i) => { if (i >= spec.length) throw new WhittleError(`${who} takes ${names.join(", ")}; it got ${given.length} values`, line); out[names[i]] = g.value; });
  for (const g of given) if (g.name) { if (!names.includes(g.name)) throw new WhittleError(`${who} has no "${g.name}"; it takes ${names.join(", ")}`, line); if (g.name in out) throw new WhittleError(`${who} got "${g.name}" twice`, line); out[g.name] = g.value; }
  spec.forEach((s, i) => {
    const n = names[i], def = s.match(/=(.*)$/)?.[1];
    if (!(n in out)) { if (def === undefined) throw new WhittleError(`${who} needs ${n}; it takes ${names.join(", ")}`, line); out[n] = def === "true" ? true : def === "false" ? false : def !== "" && !isNaN(def) ? +def : def; return; }
    const v = out[n];
    if (s.endsWith("@")) { pointList(who === "tube" || who === "sweep" ? 3 : 2)(v, line, `${who} ${n}`); return; }
    const plain = s.endsWith("!") || (def !== undefined && !isNaN(def)) || ["top", "y", "z", "from", "to", "angle"].includes(n);
    if (plain && !(who === "sweep" && n === "scale") && !num(v)) throw new WhittleError(`${who}: ${n} must be a number, not ${kindOf(v)}`, line);
    if (s.endsWith("!") && !(v > 0)) throw new WhittleError(`${who}: ${n} must be more than 0, not ${v}`, line);
  });
  return out;
}

// ---------- Working it out ----------
export function run(text, { strict = true, seconds = 30 } = {}) {
  const top = new Map([["pi", Math.PI]]), parts = [], stopAt = Date.now() + seconds * 1000;
  let units = "m", steps = 0, faces = 0, deep = 0;
  const own = new Map();
  const grown = (n, line) => { faces += n; if (faces > LIMIT.faces * 6) throw new WhittleError("the model is too detailed; use fewer copies or fewer sides", line); };

  function call(node, env) {
    const who = node.call, line = node.line;
    const given = node.args.map((a) => ({ name: a.name, value: value(a.value, env) }));
    try {
      if (node.on) {
        const on = value(node.on, env);
        if (Array.isArray(on) && who === "length") return on.length;
        if (!ACTIONS[who]) throw new WhittleError(`there is no action ".${who}"; there are ${Object.keys(ACTIONS).join(", ")}`, line);
        const s = ACTIONS[who][1](solidOf(on, line, "." + who), takeArgs(ACTIONS[who][0], given, who, line)); grown(s.faces.length, line); return s;
      }
      if (own.has(who)) {
        const f = own.get(who), next = new Map(top);
        if (++deep > 200) throw new WhittleError(`${who} calls itself too many times`, line);
        given.forEach((g, i) => { const p = g.name ? f.params.find((x) => x.name === g.name) : f.params[i]; if (!p) throw new WhittleError(`${who} takes ${f.params.map((x) => x.name).join(", ") || "nothing"}`, line); next.set(p.name, g.value); });
        for (const p of f.params) if (!given.some((g, i) => (g.name ? g.name === p.name : f.params[i] === p))) { if (!p.value) throw new WhittleError(`${who} needs ${p.name}`, line); next.set(p.name, value(p.value, next)); }
        const r = value(f.value, next); deep--; return r;
      }
      if (SHAPES[who]) {
        const a = takeArgs(SHAPES[who][0], given, who, line);
        if (who === "tube" && !num(a.r) && !(Array.isArray(a.r) && a.r.every(num))) throw new WhittleError("tube: r must be a number or a list of numbers", line);
        const f = SHAPES[who][1](a);
        if (!f.length || !(G.volume(f) > 0)) throw new WhittleError(`${who} came out empty; check its sizes`, line);
        grown(f.length, line); return new Solid(f);
      }
      if (OUTLINES[who]) return OUTLINES[who][1](takeArgs(OUTLINES[who][0], given, who, line));
      if (who === "group") return solidOf(given.map((g) => g.value), line, "group");
      if (who === "join") { const all = given.flatMap((g) => (Array.isArray(g.value) ? g.value.flat(Infinity) : [g.value])).map((v) => solidOf(v, line, "join")); if (!all.length) throw new WhittleError("join needs solids", line); return all.slice(1).reduce((s, o) => s.with(G.join(s.faces, o.faces)), all[0]); }
      if (who === "len") return given[0]?.value?.length ?? 0;
      if (MATHS[who]) { const n = given.flatMap((g) => g.value); if (!n.length || !n.every((x) => typeof x === "number")) throw new WhittleError(`${who} needs numbers`, line); return MATHS[who](...n); }
    } catch (e) { if (e instanceof WhittleError) throw e.line ? e : new WhittleError(e.message, line); throw new WhittleError(e instanceof RangeError ? "this is too big to build" : `${who}: ${e.message}`, line); }
    throw new WhittleError(ACTIONS[who] ? `${who} works on a solid: write solid.${who}(...)` : `there is no "${who}"; shapes are ${Object.keys(SHAPES).join(", ")}`, line);
  }

  function value(n, env) {
    if (++steps > LIMIT.steps || (steps % 500 === 0 && Date.now() > stopAt)) throw new WhittleError("this takes too long to build; make it simpler", n.line);
    if ("value" in n) return n.value;
    if (n.name) { if (env.has(n.name)) return env.get(n.name); throw new WhittleError(own.has(n.name) ? `${n.name} needs brackets: ${n.name}(...)` : `there is no "${n.name}" yet`, n.line); }
    if (n.call) return call(n, env);
    if (n.items) return n.items.flatMap((x) => { const v = value(x, env); return x.each ? v : [v]; });
    if (n.each) {
      const out = [], loop = (k, e) => {
        if (k === n.each.length) { out.push(value(n.body, e)); if (out.length > LIMIT.list) throw new WhittleError("this list is too long", n.line); return; }
        const list = value(n.each[k].list, e); if (!Array.isArray(list)) throw new WhittleError(`for needs a list or a range like 0..8, not ${kindOf(list)}`, n.line);
        for (const v of list) { const next = new Map(e); next.set(n.each[k].name, v); loop(k + 1, next); }
      };
      loop(0, env); return out;
    }
    if (n.range) { const [a, b] = n.range.map((x) => value(x, env)); if (!num(a) || !num(b)) throw new WhittleError("a range needs numbers", n.line); if (b - a > LIMIT.list) throw new WhittleError("this range is too long", n.line); const out = []; for (let i = a; i < b - 1e-9; i++) out.push(i); return out; }
    if (n.index) { const l = value(n.of, env), i = value(n.index, env); if (!Array.isArray(l)) throw new WhittleError(`only a list has items, not ${kindOf(l)}`, n.line); const v = l[i < 0 ? l.length + i : i]; if (v === undefined) throw new WhittleError(`the list has ${l.length} items, so there is no item ${i}`, n.line); return v; }
    if (n.test) return value(value(n.test, env) ? n.yes : n.no, env);
    const a = value(n.a, env);
    if (n.op === "not") return !a;
    if (n.op === "&&") return a && value(n.b, env);
    if (n.op === "||") return a || value(n.b, env);
    if (n.op === "neg") { if (num(a)) return -a; if (Array.isArray(a) && a.every(num)) return a.map((x) => -x); throw new WhittleError(`can't put a minus before ${kindOf(a)}`, n.line); }
    const b = value(n.b, env);
    if (n.op === "==") return a === b; if (n.op === "!=") return a !== b;
    if (n.op === "+" && Array.isArray(a) && Array.isArray(b)) {
      if (a.length === b.length && a.length <= 3 && a.every(num) && b.every(num)) return a.map((x, i) => x + b[i]);
      return a.concat(b);
    }
    if (n.op === "-" && Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every(num) && b.every(num)) return a.map((x, i) => x - b[i]);
    if (n.op === "*" && Array.isArray(a) && num(b) && a.every(num)) return a.map((x) => x * b);
    if (!num(a) || !num(b)) throw new WhittleError(a instanceof Solid || b instanceof Solid ? "solids are put together with group(a, b), a.join(b) or a.cut(b)" : `can't use "${n.op}" between ${kindOf(a)} and ${kindOf(b)}`, n.line);
    switch (n.op) {
      case "+": return a + b; case "-": return a - b; case "*": return a * b; case "%": return a - b * Math.floor(a / b); case "^": return a ** b;
      case "/": if (b === 0) throw new WhittleError("can't divide by 0", n.line); return a / b;
      case "<": return a < b; case ">": return a > b; case "<=": return a <= b; case ">=": return a >= b;
    }
  }

  // An unfinished script (strict: false) skips the lines that don't work yet
  for (const s of parse(text)) try {
    if (s.kind === "units") { units = s.name; continue; }
    if (s.kind === "fn") { if (SHAPES[s.name] || OUTLINES[s.name] || MATHS[s.name] || ["group", "join", "len"].includes(s.name)) throw new WhittleError(`"${s.name}" is already part of the language; pick another name`, s.line); own.set(s.name, s); continue; }
    const v = value(s.value, top);
    if (s.kind === "let") { top.set(s.name, v); continue; }
    const solid = solidOf(v, s.line, `part ${s.name}`);
    if (!solid.faces.length) { if (strict) throw new WhittleError(`part ${s.name} is empty`, s.line); continue; }
    if (solid.faces.length > LIMIT.faces) throw new WhittleError(`part ${s.name} is too detailed`, s.line);
    if (parts.some((p) => p.name === s.name)) throw new WhittleError(`there are two parts called ${s.name}`, s.line);
    top.set(s.name, solid);
    const mesh = G.toTriangles(G.mend(solid.faces));
    if (strict) { const open = G.openEdges(mesh); if (open) throw new WhittleError(`part ${s.name} isn't closed (${open} open edges). Overlap joined pieces a little, or move a cutter that only just touches a surface`, s.line); }
    parts.push({ name: s.name, mesh, paint: solid.paint, smooth: solid.smooth });
  } catch (e) { if (strict) throw e; deep = 0; }
  return { units, parts };
}
export const words = { shapes: Object.keys(SHAPES), outlines: Object.keys(OUTLINES), actions: Object.keys(ACTIONS), maths: Object.keys(MATHS) };
