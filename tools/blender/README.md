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
| `halcyon/expedition.py` | Pressure hull, engine shoulders, lifting surfaces, gear, telescopic ramp and split decks |
| `halcyon/expedition_skin.py` | Surface-conforming service covers, glazed retainers, radiator, optical head and wing markings |
| `halcyon/expedition_fitout.py` | Flight pedestal, hinged instrument, cockpit controls, workbenches and berth |
| `halcyon/expedition_trim.py` | Cabin liners, atlas plates, automatic pressure door and hinged sample lockers |
| `halcyon/expedition_assemblies.py` | Instrument bearings, windshield sill, berth drape, core scanner and ramp pressings |
| `halcyon/cockpit.py`, `interior.py` | Shared fitting primitives, display quads and pilot seat |
| `halcyon/bake.py`, `probe.py` | Per-vertex irradiance, occlusion, wear and reflection panoramas |
| `halcyon/export.py`, `pack-ship.mjs` | Moving nodes, display anchors and meshopt packing |

Hull stations use longitudinal Y and height Z above the parked datum. Fit-out uses game metres, +Y up and −Z forward, with the main deck at zero. The build converts geometry before joining it. Keep the walking and animation dimensions in `src/halcyon/ship/ships/halcyon.js` in step with the authored sections.

The baked GLB embeds `survey-plates.png`, `equipment-plates.png` and `hull-markings.png`. To regenerate the original print artwork, run `python tools/blender/halcyon/survey_atlas.py` with Pillow and the Windows Consolas fonts.
