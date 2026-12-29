// A place on Earth in, a 3D file out. Copyright © 2026 Hammad Ashraf. All rights reserved.
import { whatIsThere } from "./places.js";
import { Ground } from "./ground.js";
import { buildingHeights } from "./heights.js";
import { cityParts } from "./city.js";
import { writeGlb } from "./glb.js";

const patient = (work, seconds) => Promise.race([work, new Promise((_, no) => setTimeout(() => no(new Error("too slow")), seconds * 1000))]);
export async function buildPlace(place, tell = () => {}) {
  const heights = patient(buildingHeights(place), 25).catch(() => null), there = await whatIsThere(place, tell), ground = new Ground(place.radius);
  tell("Shaping the land…");
  await patient(ground.load({ ...place, bySea: there.water.some((w) => w.kind === "sea") }), 25).catch(() => {});
  // Only wait for the satellite heights where the map leaves them out
  const measure = there.buildings.some((b) => !b.height && !b.floors) ? await heights : null;
  tell("Building the city…");
  const { parts, counts, triangles } = cityParts(there, { ...place, ground, measure });
  const credit = ["Map " + there.credit, ground.known && "land: Terrain Tiles", counts.measured && "building heights: Google Open Buildings (CC BY 4.0)"].filter(Boolean).join("; ");
  return { glb: writeGlb(parts, { title: "city", credit }), counts, triangles, credit, land: ground.known };
}
