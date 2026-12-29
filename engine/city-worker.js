// Fetches the map and builds a city away from the page. Copyright © 2026 Hammad Ashraf. All rights reserved.
import { buildPlace } from "./place.js";
onmessage = async ({ data: place }) => {
  try { const made = await buildPlace(place, (text) => postMessage({ text })); postMessage(made, [made.glb.buffer]); }
  catch (e) { postMessage({ error: e.message }); }
};
