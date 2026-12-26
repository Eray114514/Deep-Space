# ARGALI XR-6 and STORK L-2

Everything here is modelled by the scripts in this directory (Blender 5.3, no
window). No outside geometry, picture or scan is part of either machine; their
surfaces are procedural, in `src/rover/surface.js` and
`src/webgpu/world/materials/rover-wgsl.js`.

The crash seats grow out of HALCYON's command seat,
[command_seat.py](../halcyon/command_seat.py).

| File under `media/` | What it is |
| --- | --- |
| `Barlow.ttf`, `Barlow-500.ttf`, `Barlow-600.ttf` | The letters on both machines: TTF copies of `assets/fonts/barlow-semi-condensed-latin-*.woff2`. Copyright 2017 The Barlow Project Authors, [SIL Open Font License 1.1](media/OFL-Barlow.txt) |

## Building them again

From the root of the project:

1. `argali.py` and `stork.py` build a machine and, given names of views after
   `--`, take pictures of it.
2. `export.py` builds one of them, bakes how open each corner is and what its own
   lamps throw on it, and writes the raw meshes.
3. `node tools/blender/pack-rover.mjs argali|stork` packs those into
   `assets/rover/*.glb`, with the lighter copies for further off.

The GLB files are made by this: what is changed in them by hand is gone the next time.
