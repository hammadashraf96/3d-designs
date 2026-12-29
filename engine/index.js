// The Whittle engine for web pages. Copyright © 2026 Hammad Ashraf. All rights reserved.
//   const { parts, glb } = await build(script)          every part must be closed
//   const { parts, glb } = await build(script, { strict: false })   for unfinished scripts
let worker = null, count = 0;
const waiting = new Map(), SECONDS = 45;
function start() {
  worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }) => { const w = waiting.get(data.id); if (!w) return; waiting.delete(data.id); clearTimeout(w.timer); data.error ? w.no(new Error(data.error)) : w.yes(data); };
  worker.onerror = () => restart("The 3D engine couldn't start in this browser.");
}
function restart(why) { worker?.terminate(); worker = null; for (const w of waiting.values()) { clearTimeout(w.timer); w.no(new Error(why)); } waiting.clear(); }
export function build(script, { strict = true } = {}) {
  if (!worker) start();
  return new Promise((yes, no) => {
    const id = ++count, timer = setTimeout(() => restart("This model takes too long to build. Make it simpler."), SECONDS * 1000);
    waiting.set(id, { yes, no, timer }); worker.postMessage({ id, script, strict });
  });
}
let guide = null;
export const reference = () => (guide ??= fetch(new URL("./reference.md", import.meta.url)).then((r) => { if (!r.ok) { guide = null; throw new Error("Couldn't load the engine's reference."); } return r.text(); }));
