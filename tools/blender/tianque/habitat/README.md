# Tianque living ring

The cabin where the game opens, the corridor and lookout outside it, and the
lift down to A01 with its shaft. The stores it arrives in are in
[`../interior`](../interior/README.md).

- `habplan.py` is the plan: sizes, moving parts, where one can walk and what
  stands in the way. `surfaces.py` holds the finishes, `joinery.py` the
  modelling kit. Read these three first.
- One module per part with a `build(k)` function: see `PARTS` in `build.py`.
- `drape.py` solves everything made of cloth and keeps its results beside the
  build. They are made again when they are missing, which takes a while.
- `bench.py` drives Blender: meshes, lamps, the bake and the reflection probes.

```sh
B="blender -b -t 8 --python-exit-code 1 -P tools/blender/tianque/habitat/build.py --"
$B --draft                                      # quick light, to look at in the lab
$B                                              # full light: most of an hour
node tools/blender/tianque/habitat/pack.mjs     # writes assets/station/habitat.glb, lift.glb, habitat-probe.jpg
node tools/habitat-lab.mjs <out folder> all     # every view, without the game
node tools/habitattest.js --moving              # sizes, ways to walk, moving parts, the ride
```

The game reads the plan out of the package: where one can walk, how far a door
slides, where a photograph hangs. Each group of lamps is baked on its own, so
the room can wake up light by light; sun, door gaps and the lamps of the shaft
that pass behind the glass are worked out as they move.

`src/station/habitat/finish-wgsl.js` holds the finishes, `page.js` draws what is
printed and shown on screens, `ride.js` is the clock of the lift, `walk.js` where
one can stand. `src/station/home.js` is what happens there.

The ring and A01 are two places with one plan. The car changes from one to the
other in the shaft, where nothing but the shaft can be seen.
