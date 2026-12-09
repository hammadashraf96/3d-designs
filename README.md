# 3D Designs

A small gallery of 3D models built with [Sculta](https://github.com/wrong-nebula/sculta), plus a "Create with Claude" panel: describe an object, Claude writes a Sculta-Pipe script, and the Sculta WebAssembly engine builds it in your browser.

- Live site: https://hammadashraf96.github.io/3d-designs/
- `models/`: gallery scripts (`.sculta`), renders, and glTF exports
- `create.js`: the generator (Anthropic SDK in the browser + Sculta WASM)
- `vendor/sculta/`: Sculta's browser build, GPL-3.0 (see `vendor/sculta/LICENSE.txt`)

The generator needs your own Anthropic API key. It is kept in your browser and sent only to api.anthropic.com; this repo and site hold no key.
