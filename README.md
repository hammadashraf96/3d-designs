# 3D Designs

A small gallery of 3D models built with [Sculta](https://github.com/wrong-nebula/sculta), plus a "Create with Claude" panel: describe an object, Claude writes a Sculta-Pipe script, and the Sculta WebAssembly engine builds it in your browser.

- Live site: https://hammadashraf96.github.io/3d-designs/
- `index.html`, `create.html`, `gallery.html`, `how.html`: one page per tab. `viewer.js` is the 3D viewer they share
- `models/`: gallery scripts (`.sculta`), renders, and glTF exports
- `create.js`: the generator (Anthropic SDK in the browser + Sculta WASM)
- `city.js`: city maps. Ask for a map of a place, pick an area on a world map, and it is built in 3D from OpenStreetMap. Ported from [city3d-skill](https://github.com/ildargiv/city3d-skill) (MIT, `vendor/city3d/LICENSE.txt`). Map data © OpenStreetMap contributors (ODbL).
- `video.js`, `camera.js`: attachments for the Create box: photos, video (sharpest frames), camera, paste and drop, plus city3d-skill photogrammetry commands for measured scans. Either Claude models the object from your photos or from sharp video frames picked in the browser, or you run city3d-skill's photogrammetry commands locally and open the scan here.
- `vendor/sculta/`: Sculta's browser build, GPL-3.0 (see `vendor/sculta/LICENSE.txt`)

The generator needs your own Anthropic API key. It is kept in your browser and sent only to api.anthropic.com; this repo and site hold no key.

## Site design

The pages use a theme adapted from Vantage in [Hallmark](https://github.com/Nutlope/hallmark) (MIT) and a token scale after [Astryx](https://github.com/meta/astryx) (MIT). The line drawing is this site's own, drawn on the engine of [Hairline](https://github.com/lucasmarkes/hairline) (MIT, license in `vendor/`); see Drawings below. `pick.js` turns a `data-pick` block into buttons that open one item at a time. Fonts are self-hosted (SIL Open Font License).

## Drawings

The line drawings in `vendor/drawings-how.js` were made for this site. They are not covered by this repository's license: (c) 2026 Hammad Ashraf, all rights reserved. They are drawn on the core of [Hairline](https://github.com/lucasmarkes/hairline) by Lucas Marques, which is MIT licensed (see `vendor/hairline.LICENSE`).
