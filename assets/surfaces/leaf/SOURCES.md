# Leaf sources

Scanned leaves, all CC0, from ambientCG and Poly Haven, downloaded as 2K
JPEG. `tools/bake-leaf-sprigs.mjs <directory of scans>` cuts the single leaves
out, sets them on twigs grown the way each species sets them and draws the
result: six pictures to a file, four of a sprig and two of a whole bough. The
scans themselves are not shipped; they are kept in `assets-src/leaf/`, outside git.

| Shipped file | Scan | Author | Use |
| --- | --- | --- | --- |
| `oak.webp` | [LeafSet016](https://ambientcg.com/view?id=LeafSet016) | ambientCG (Lennart Demes) | the oak before its leaves were grown; no tree wears it now |
| `ash.webp` | [LeafSet001](https://ambientcg.com/view?id=LeafSet001) | ambientCG | leaflets of ash |
| `beech.webp` | [LeafSet024](https://ambientcg.com/view?id=LeafSet024) | ambientCG | the hopea of the rainforest, and trees with no leaf of their own; the beech itself is grown now |
| `birch.webp` | [LeafSet014](https://ambientcg.com/view?id=LeafSet014) | ambientCG | the birch before its leaves were grown; no tree wears it now |
| `aspen.webp` | [LeafSet004](https://ambientcg.com/view?id=LeafSet004) | ambientCG | aspen |
| `spruce.webp` | [Fir Tree 01](https://polyhaven.com/a/fir_tree_01), its twig | Rob Tuytel, Rico Cilliers | conifers |
| `willow.webp`, `palm.webp` | [LeafSet013](https://ambientcg.com/view?id=LeafSet013) | ambientCG | willow, veil; fronds |
| `fig.webp` | [LeafSet022](https://ambientcg.com/view?id=LeafSet022), [Island Tree 02](https://polyhaven.com/a/island_tree_02) | ambientCG; Rob Tuytel, Rico Cilliers | rainforest canopy |
| `kapok.webp` | [Pachira Aquatica 01](https://polyhaven.com/a/pachira_aquatica_01) | Rob Tuytel, Rico Cilliers | kapok, chalice |
| `fallen.webp` | LeafSet016, LeafSet024, LeafSet014, LeafSet022 | ambientCG | single fallen leaves on the woodland floor (`tools/bake-fallen-leaves.mjs`): colour with cover in its alpha |
| `hazel.webp`, `robur.webp`, `fagus.webp`, `betula.webp`, `hopea.webp`, `schefflera.webp` | none: drawn from the grown leaves of `src/vegetation/procgen/leaf-sprig.js` (`--only hazel,robur,fagus,betula,hopea,schefflera`, no scans needed) | this project | shrubs; oak; beech; birch; the young trees under a rainforest |
| `dracaena.webp`, `aloe.webp`, `groundsel.webp` | none, in the same way (`--only dracaena,aloe,groundsel`) | this project | dragon trees; quiver trees; giant groundsels, all of strange worlds |

A file has four rows, each picture 512 px a side with the stalk at the top:

1. colour (sRGB, near white; the tree's own tint makes the colour)
2. cover
3. normal across the card (x in red, y in green), light let through in blue
4. occlusion in red, roughness in green

License: [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
