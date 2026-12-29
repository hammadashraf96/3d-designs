# 3D Designs

3D models made from short scripts, a page where you describe something and Claude models it, and 3D maps of real places. Live site: https://hammadashraf96.github.io/3d-designs/

## What is in here

- `index.html`, `create.html`, `gallery.html`, `how.html`: one page per tab. `viewer.js` is the 3D viewer they share, and `pick.js` makes the buttons that show one item at a time.
- `engine/`: **Whittle**, our own modelling language and engine, in plain JavaScript.
  - `reference.md`: the language, with an example. Claude gets this text too.
  - `whittle.js` reads and works out a script. `geometry.js` makes the solids and joins and cuts them. `glb.js` writes the .glb file.
  - `city.js` turns OpenStreetMap data into a model of a city.
  - `index.js`, `worker.js` and `city-worker.js` run all of this away from the page, so it never freezes.
- `models/`: the gallery's scripts, 3D files and pictures. `node tools/build-gallery.mjs` builds the 3D files again.
- `create.js`: the Create page. It asks Claude for a script and builds the answer.
- `city.js`: finds a place, downloads its map data and shows the city.
- `video.js`, `camera.js`: photos, videos, camera shots and scans for the Create box.
- `drawing.js`: the moving line drawing.

The Create page needs your own Anthropic API key. It stays in your browser and is sent only to api.anthropic.com. This repo and site hold no key.

## License

© 2026 Hammad Ashraf. All rights reserved. Use by permission only: see `LICENSE`.

Made by others, under their own licenses:

- Map data © OpenStreetMap contributors (ODbL). Place search by Nominatim, map data from Overpass and OpenStreetMap.
- Libraries loaded from jsDelivr: three.js (MIT), Leaflet (BSD-2-Clause), Anthropic SDK (MIT).
- Geologica font (SIL Open Font License).
