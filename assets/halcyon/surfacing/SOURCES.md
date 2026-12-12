# HALCYON surfacing textures

## Interior detail pairs

All CC0 (public domain) from [ambientCG](https://ambientcg.com). Converted by
`tools/blender/halcyon/surfacing_textures.py` into a grey detail map (the game
multiplies it by the palette colour) and an OpenGL normal map, both 1024².

| Files | Source | Used on |
|---|---|---|
| `deck-coating-*` | [Rubber004](https://ambientcg.com/view?id=Rubber004) | habitation deck plates (anti-slip coating) |
| `tread-plate-*` | [DiamondPlate008C](https://ambientcg.com/view?id=DiamondPlate008C) | field bay deck and stair treads |
| `panel-satin-*` | [Plastic010](https://ambientcg.com/view?id=Plastic010) | hard wall panels |
| `leather-pad-*` | [Leather037](https://ambientcg.com/view?id=Leather037) | padded wall panels and survey glove grain |
| `ceiling-matte-*` | [Plastic013A](https://ambientcg.com/view?id=Plastic013A) | ceiling panels and light coves |
| `wall-weave-*` | [Fabric030](https://ambientcg.com/view?id=Fabric030) | habitation wall pads, headliner, blanket and curtain (wool weave) |
| `carpet-loop-*` | [Carpet012](https://ambientcg.com/view?id=Carpet012) | habitation deck runner |
| `linen-weave-*` | [Fabric066](https://ambientcg.com/view?id=Fabric066) | berth linen, survey suit and glove weave |
| `walnut-*` | [Wood026](https://ambientcg.com/view?id=Wood026) | habitation joinery (desk top, shelves, berth); keeps its colour variation, see the converter |

## Finish grain

`finish-grain.jpg` uses the roughness and displacement scans from Poly Haven's
[Blue Metal Plate](https://polyhaven.com/a/blue_metal_plate) (CC0). The
[source maps](../../props/halcyon/SOURCES.md) are already bundled with the props.
Run `node tools/blender/pack-ship-finish.mjs` to crop the flat metal, add fine
abrasion marks and pack sheen, scuffs and relief into one linear RGB texture.
