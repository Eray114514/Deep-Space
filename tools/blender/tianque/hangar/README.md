# Tianque flight deck

The hall behind the doors of A01: 134 m wide, 58 m high, 184 m deep. It is made
with the kit, finishes and bake of [`../interior`](../interior/README.md); read
`plan.py`, `finish.py` and `forge.py` there first.

What it should look like: a ship standing in a pool of light in a dark,
quiet, very large room. So

- the structure is graphite, the panels a step lighter, colour only on signals;
- there are few light sources, they are large, and the strongest hang over the
  pad. A wall lamp that outshines the pad is wrong however good it looks alone;
- large faces stay calm. Detail sits in the seam of the doors, in the ribs, and
  along the foot of the walls, where people work and the scale can be read;
- no lettering stands proud of a wall. Numbers are small and printed flat.

| File | What it holds |
| --- | --- |
| `deckplan.py` | dimensions, ribs, lit bays, colours of the lights, `Deck` (the kit in the frame of this hall) |
| `vault.py` | roof, ribs, luminaires over the pad, services |
| `wall.py` | leaning side walls, ledge, gallery, openings of the ground storey |
| `wallbays.py`, `bay_*.py` | the fourteen places in those openings; `PLAN` says which is where |
| `pad.py` | deck plates, pad, guide lines, floor lights |
| `threshold.py` | wall round the outer doors and the inner armour of both leaves |
| `sternwall.py` | the wall with the pressure gate: the side walls' bays go on round the corner, the gate stands in one deep casting, the bridge hangs over it. One sees it on every way back to the lift |
| `apron.py` | carriers, steps, freight on the deck. Their footprints are also in `src/station/port.js` (`walk.blocks`) |
| `deckviews.py`, `bayviews.py` | review cameras |

The floor is y = 0 here and y = -22 in the frame of the berth. The leaves are
modelled shut; `src/station/tianque.js` slides them. Their outer half is in
`../gatefront.py`, and both halves follow the same teeth along the seam.

```sh
B="blender -b -t 8 --python-exit-code 1 -P tools/blender/tianque/hangar/build.py --"
$B --shots walk,b-w1      # Cycles stills of some views
$B --bake --draft         # quick light, to look at in the game
$B --bake --probe         # full light and the probe, about two minutes
node tools/blender/tianque/interior/pack.mjs hangar    # writes assets/station/hangar.glb
node tools/blender/tianque/hangar/hangartest.js        # walkways, floors, the ship's way out
```

The ship reflects this hall from a few lines of arithmetic, not from the probe:
`berthRadiance` in `src/halcyon/ship/exterior-light.js`. Move a large luminaire
or change how bright a wall is, and change it there too.
