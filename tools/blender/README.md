# HALCYON VII — Blender build

The player ship is modelled by script so every step is reproducible and reviewable.

```bash
# 1. model + bake + reflection probes  (Blender 5.x, needs an OptiX GPU for the bakes)
blender -b --factory-startup --python tools/blender/build_halcyon.py -- --export <abs-out-dir>
# 2. pack for the game
node tools/blender/pack-ship.mjs <out-dir>/halcyon.raw.glb assets/halcyon/halcyon.glb
cp <out-dir>/probe-*.hdr assets/halcyon/
```

Preview renders while modelling (Cycles, a few seconds per view):

```bash
blender -b --factory-startup --python tools/blender/build_halcyon.py -- --preview <abs-dir> --views front34,rear34,mid,hold,pilot
```

| File | Production geometry |
|---|---|
| `halcyon/isobath.py` | Hull stations, swept wings, lift cartridges, radiators, landing gear and hinged belly ramp |
| `halcyon/lift_nozzle.py` | Lift nozzle: housing, burners, turning vanes and lip. Its measures are read again by the flame, `src/halcyon/ship/lift-shape.js`: change both |
| `halcyon/doors.py` | Pressure door between the living quarters and the field bay: stepped leaves, lock, surround, the header with its display (`sign-door-*`), the door's wall switch and the selector of the cabin lights |
| `halcyon/ventral.py` | Conformal keel panels, survey optics, lift slides and landing bay surrounds |
| `halcyon/expedition_decks.py` | Flight deck, raised habitation deck and lower field bay |
| `halcyon/expedition_fitout.py` | Flight pedestal, hinged instrument, cockpit controls, workbenches and berth |
| `halcyon/expedition_trim.py` | Cabin liners, atlas plates and hinged sample lockers |
| `halcyon/expedition_assemblies.py` | Instrument bearings, windshield sill, berth drape, core scanner and ramp pressings |
| `halcyon/ramp_bay.py` | Aft ramp bay: portal, ring frames and skin, light lines, the coaming the ramp closes on with its latch drives, the ramp's inner face (`ramp-liner`) and its two actuators (`ramp-strut-*`, `ramp-rod-*`) |
| `halcyon/stern.py`, `aft_door.py` | Drive housings and the faces between them; the aft door from outside, its hinge shaft, loading rail and sill |
| `halcyon/cockpit.py`, `interior.py` | Shared fitting primitives, display quads and pilot seat |
| `halcyon/bake.py`, `probe.py` | Per-vertex irradiance, occlusion, wear and reflection panoramas |
| `halcyon/export.py`, `pack-ship.mjs` | Moving nodes, display anchors and meshopt packing |

ISOBATH stations use longitudinal Y and height Z above the main deck. Fit-out uses game metres, +Y up and −Z forward, with the main deck at zero. The build converts geometry before joining it. Keep the walking and animation dimensions in `src/halcyon/ship/ships/halcyon.js` in step with the authored sections.

The baked GLB embeds `survey-plates.png` and `equipment-plates.png`. To regenerate the original print artwork, run `python tools/blender/halcyon/survey_atlas.py` with Pillow and the Windows Consolas fonts.
