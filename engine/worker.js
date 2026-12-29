// Builds models away from the page, so the page never freezes. Copyright © 2026 Hammad Ashraf. All rights reserved.
import { run } from "./whittle.js";
import { writeGlb } from "./glb.js";
onmessage = ({ data: { id, script, strict } }) => {
  try {
    const { parts } = run(script, { strict });
    const glb = parts.length ? writeGlb(parts) : new Uint8Array(0);
    postMessage({ id, parts: parts.map((p) => p.name), glb }, [glb.buffer]);
  } catch (e) { postMessage({ id, error: e.message }); }
};
