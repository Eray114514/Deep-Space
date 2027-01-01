# Tianque interior

The stores where the game opens, the pressure gate between them and the flight
deck, and the dispatch desk. The flight deck beyond is in
[`../hangar`](../hangar/README.md) and is made with the same kit, finishes and
bake, so that both read as one building.

- `plan.py` is the plan and the gate frame, `finish.py` the finishes and colours,
  `forge.py` the modelling kit. Read these three first.
- One module per part with a `build(k)` function: see `PARTS` in `build.py`.
- `workshop.py`, `stagecraft.py`, `light.py` drive Blender for both rooms: meshes,
  lamps, review stills, bake.
- `views.py` holds the review cameras.

```sh
B="blender -b -t 8 --python-exit-code 1 -P tools/blender/tianque/interior/build.py --"
$B --shots lock,desk      # Cycles stills of some views, a few seconds each
$B --bake --draft         # quick light, to look at in the game
$B --bake --probe         # full light and both probes, about three and a half minutes
node tools/blender/tianque/interior/pack.mjs    # writes assets/station/interior.glb
node tools/blender/tianque/interior/screens.mjs # after changing what the screens show
node tools/blender/tianque/interior/wear.mjs    # writes assets/station/room-wear.jpg from the scans
node tools/blender/tianque/hangar/hangartest.js # walkways, floors, the display
```

`portals.py` holds the doors and mouths with cut upper corners that the far wall of the
stores, the wall behind the flight deck and, in its own kit, the lift share: a casting, lamps
hidden behind its lip, two slabs with a bar at the seam. One family, so the port reads as one
building.

The far wall (`rear.py`) is what one faces on the way out of the lift. Its depth is real: the
goods tunnel runs on for thirty metres, a frame and a light every five. A lit outline drawn
round a flat door looked like a toy.

The screens are drawn at run time by `src/station/tianque-screens.js`;
`screens.mjs` only lays out where each one sits on the shared canvas. The light
is baked into the vertices, so a large face needs enough of them where the light
changes. `src/station/tianque-hall.js` holds the finishes: the number a face
carries in its alpha is its place in the list of `finish.py`.

What use has done to a surface is added there as well: wipes, runs, scratches,
dust, chips and tyre marks come from `room-wear.jpg` and a few noises, and change
the gloss more than the colour. Floors, walls and metal hand what they mirror to
the game's screen reflections; painted faces give those no colour, because the
bounce of the lamps is already in the bake.

Lamps are warm over the freight and cool over the lane, brightest at the gate.
Parts that hang from the ceiling must end before a wall or on it: a lamp, pipe or
rail that runs on into a bulkhead is seen from where the game opens.

The mesh, lamp and bake code is shared with `../../zhenhai/hangar`; its look is
not. The yardstick is the ship: large calm surfaces, real thin joints, narrow
chamfers, detail gathered where a hand or a machine needs it.

The game opens at the far end of the stores, eighteen metres from the gate, where
a pixel is about two centimetres. What stands in that picture needs steps of ten
centimetres and more, joints of three, dark structure between pale plates and
light that falls off across them; a joint of a centimetre is not there. Look at
`--shots spawn` first, then from close by.
