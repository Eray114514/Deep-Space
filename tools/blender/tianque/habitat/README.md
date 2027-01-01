# Tianque living ring

The cabin where the game opens, the corridor and lookout outside it, and the
lift down to A01 with its shaft. The stores it arrives in are in
[`../interior`](../interior/README.md).

- `habplan.py` is the plan: sizes, moving parts, where one can walk and what
  stands in the way. `surfaces.py` holds the finishes, `joinery.py` the
  modelling kit. Read these three first.
- One module per part with a `build(k)` function: see `PARTS` in `build.py`.
- `fittings.py` is the corridor's kit: wall shells that turn into the ceiling in one
  sheet, plain panels, the handrail in the gap between them, ribs, door leaves, lit
  signs. `hall.py` and `lobby.py` set them out. Keep it to few and large parts: the
  corridor was once full of pads, pipes and hatches and looked like an old station.
- `bulkhead.py` is the pressure door at either end, what one sees first in there. Keep
  it heavy and plain: two leaves in one paint, narrow gaps, edges of a few millimetres,
  and a bar across at the height of the handrail. Pale plates, broad bevels, thick black
  outlines and rows of latches each made a toy of it. It is painted with `coat`, a finish
  without worn edges: what is scuffed along every edge looks small.
  The light in the frame has to graze the leaves right up to their edge, or they look
  padded.
- `landing.py`, `car.py` and `shaft.py` are the lift. It belongs to the station, not to a
  shopping street: the door is a lighter sister of the bulkhead, in one paint with its wall,
  and opens up and down; no coloured surround, no hanging sign, no steel leaves that part in
  the middle. What it has to say stands on one strip of dark glass in the frame.
- The shaft passes at seven metres a second. Nothing in it may repeat closer than a metre
  (it strobes) and no two colours may share a plane (they flicker): `habitattest.js` looks
  for the second. It is wider than the wall it stands in; `src/station/home.js` hides the
  flight deck and the lock while one is in the car.
- It is made of lengths of six metres of three kinds (`ShaftShut`, `ShaftDoor`, `ShaftOpen`);
  `ride.js` says which comes where. What makes it look cast and not drawn is light that
  grazes: the lamps stand behind the blades and under the frames, and the sheets are folded.
  So no other light may get in while it is baked: `bench.trunk` and `bench.screen` put more
  of the shaft above and below and close the side that has no wall. With the sky falling in
  everything was evenly pale.
- Faces are drawn towards the car. `look.py --backs` paints whatever is the wrong way round red.
- Light is kept at the corners of the mesh. Where it falls off quickly, put rows of them
  along the edge of the light (`fittings.over`, the plates in `bulkhead.py`); splitting
  alone leaves teeth there. A draft does not split and will not show them: bake the hall
  alone in full light with `--only Hall --noprobe`, about a minute.
- `drape.py` makes everything of cloth and keeps its results beside the build.
  They are made again when they are missing, which takes a while. Bedclothes, rug
  and bag are solved (the quilt is pushed aside by a board and has to end up inside
  `drape.ASIDE`: whoever gets up needs the rest of the bed); the throw on the bench is laid over the cushions as they are
  drawn, because a solver only crumples it. `coat.py` cuts the jacket.
  After a change to the cushions or the throw run `cloth_check.py`: it measures
  the throw against everything under it and against itself.
- A print or picture stands at least `fittings.ON` off what it is on. Less is lost
  when the package rounds its points, and the two surfaces flicker.
- `bench.py` drives Blender: meshes, lamps, the bake and the reflection probes.

```sh
B="blender -b -t 8 --python-exit-code 1 -P tools/blender/tianque/habitat/build.py --"
$B --draft                                      # quick light, to look at in the lab
$B                                              # full light: about seven minutes
blender -b --python-exit-code 1 -P tools/blender/tianque/habitat/cloth_check.py
node tools/blender/tianque/habitat/pack.mjs     # writes assets/station/habitat.glb, lift.glb, habitat-probe.jpg
node tools/habitat-lab.mjs <out folder> all     # every view, without the game

# a try that leaves the installed package alone
$B --draft --out test-results/try/build
node tools/blender/tianque/habitat/pack.mjs test-results/try/build test-results/try/assets
node tools/habitat-lab.mjs <out folder> 'hall-*,desk-*' --assets test-results/try/assets

# the shaft alone, without the graphics card: a rough bake, and the game's own shader by the processor
$B --cpu --draft --parts car,shaft --probes shaft --out test-results/try/build
node tools/habitat-lab.mjs <out folder> --jobs jobs.json --assets test-results/try/assets --software --size 800x500
blender -b -P tools/blender/tianque/habitat/look.py -- out.png --view glass --kind ShaftDoor   # by Cycles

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
