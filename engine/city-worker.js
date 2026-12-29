// Builds a city model away from the page. Copyright © 2026 Hammad Ashraf. All rights reserved.
import { cityParts } from "./city.js";
import { writeGlb } from "./glb.js";
onmessage = ({ data: { elements, place, credit } }) => {
  try { const { parts, counts } = cityParts(elements, place), glb = writeGlb(parts, { title: "city", credit: "Map data " + credit }); postMessage({ glb, counts }, [glb.buffer]); }
  catch (e) { postMessage({ error: "The city couldn't be built: " + e.message }); }
};
