# 3D Designs

3D models made from short scripts, a page where you describe something and Claude models it, and 3D maps of real places. Live site: https://hammadashraf96.github.io/3d-designs/

## What is in here

- `index.html`, `create.html`, `gallery.html`, `how.html`: one page per tab. `viewer.js` is the 3D viewer they share, and `pick.js` makes the buttons that show one item at a time.
- `engine/`: **Whittle**, our own modelling language and engine, in plain JavaScript.
  - `reference.md`: the language, with an example. Claude gets this text too.
  - `whittle.js` reads and works out a script. `geometry.js` makes the solids and joins and cuts them. `glb.js` writes the .glb file.
  - `place.js` turns a place on Earth into a 3D file, with these parts: `places.js` fetches what is on the map (`tiles.js` reads the map files), `ground.js` shapes the land from real heights, `heights.js` reads building heights measured from space, and `city.js` puts the city together.
  - `index.js`, `worker.js` and `city-worker.js` run all of this away from the page, so it never freezes.
- `models/`: the gallery's scripts, 3D files and pictures. `node tools/build-gallery.mjs` builds the 3D files again.
- `create.js`: the Create page. It asks Claude for a script and builds the answer.
- `city.js`: finds a place on the world map and shows the city.
- `video.js`, `camera.js`: photos, videos, camera shots and scans for the Create box.
- `drawing.js`: the moving line drawing.

The Create page needs your own Anthropic API key. It stays in your browser and is sent only to api.anthropic.com. This repo and site hold no key.

## License

© 2026 Hammad Ashraf. Free for a person or freelancer (paid work included), a company of 3 people or fewer, and a nonprofit. A company of 4 or more needs a license: $25 a month for each person who uses it, no minimum. [Write to buy one](https://hammadashraf96.github.io/#contact). The full terms are in [LICENSE](LICENSE).

Made by others, under their own licenses:

- Map data © OpenStreetMap contributors (ODbL), downloaded as Overture Maps tiles, or from Overpass if those don't answer. Overture adds building outlines from Google Open Buildings (CC BY 4.0) and Microsoft (ODbL), and land cover from ESA WorldCover (CC BY 4.0). Place search by Nominatim.
- Building heights measured from space: Google Open Buildings 2.5D Temporal (CC BY 4.0). They cover Africa, South Asia, South-East Asia and Latin America.
- Land heights: Terrain Tiles on AWS, by Mapzen, from [many public sources](https://github.com/tilezen/joerd/blob/master/docs/attribution.md).
- Libraries loaded from jsDelivr: three.js (MIT), Leaflet (BSD-2-Clause), Anthropic SDK (MIT).
- Geologica font (SIL Open Font License).
