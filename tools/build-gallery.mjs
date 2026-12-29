// Builds every models/*.whittle into a .glb file: node tools/build-gallery.mjs
import fs from "node:fs";
import { run } from "../engine/whittle.js";
import { writeGlb } from "../engine/glb.js";
const dir = new URL("../models/", import.meta.url);
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".whittle"))) {
  const t = Date.now(), { parts } = run(fs.readFileSync(new URL(f, dir), "utf8"), { seconds: 120 });
  const glb = writeGlb(parts, { title: f.replace(".whittle", ""), credit: "© 2026 Hammad Ashraf. All rights reserved." });
  fs.writeFileSync(new URL(f.replace(".whittle", ".glb"), dir), glb);
  console.log(f, `${parts.length} parts, ${parts.reduce((n, p) => n + p.mesh.tris.length, 0)} triangles, ${(glb.length / 1e6).toFixed(2)} MB, ${Date.now() - t} ms`);
}
