# IBEX

A downhill bicycle with jets. Everything is modelled by the scripts here (Blender 5.3, no
window). No outside geometry, picture or scan is part of it: photographs of real downhill
bicycles were only looked at. It wears the car's own surface (`src/rover/surface.js`,
`src/rover/finishes.js`); four of its paints have a colour of their own, in
`src/surface/ibex/model.js`.

| File | What it does |
| --- | --- |
| `sculpt.py` | Bodies melted together out of tubes in a field of distances, turned into a skin; covers, bolts, welds and letters laid on that skin |
| `bike.py` | The bicycle, one piece after another; run by itself it takes pictures |
| `export.py` | Bakes how open each corner is and what its lamps throw on it, and writes the raw meshes |
| `pack.mjs` | Welds, thins and compresses those into `assets/ibex/ibex.glb`, with a lighter copy of each piece for further off |
| `form_lean.py` | Loads the car's drawing tools (`../rover/form.py`) with fewer sides on what is small |

The numbers it is built by are those of `src/surface/ibex/shape.js`, which the riding, the hands
and the feet go by as well: change both together.

## Building it again

From the root of the project, some two minutes in all:

1. `blender -b --factory-startup --python-exit-code 1 -P tools/blender/ibex/bike.py -- side hero mid`
   takes pictures (the names are in `SHOTS`), into `test-results/ibex1/blend`.
2. `blender -b --factory-startup --python-exit-code 1 -P tools/blender/ibex/export.py -- --samples 128`
3. `node tools/blender/ibex/pack.mjs`

The GLB is made by this: what is changed in it by hand is gone the next time.

It stands on a leg of its own: `stand` is what that is pinned to, `stand leg` swings out about the pin
and `stand foot` slides down out of it. Where it stands and how far it swings is `STAND`, `FOLDED` and
`STOOD` in `shape.js`. `-- stand "stand low" folded --stands` takes pictures of it.

The letters are Barlow, see [../rover/SOURCES.md](../rover/SOURCES.md). Every sound of it is made in
`src/surface/ibex/sound.js`; there are no recordings.
