# Grown barks

These are of no scan and of nobody else's work: `tools/grow-bark.mjs` grows them
from noise, the relief first and the colour, normals and occlusion out of it.

| Shipped file | Use |
| --- | --- |
| `kapok.*.bark` | the smooth giants of the rainforest |
| `fig.*.bark` | figs |

`node tools/grow-bark.mjs` writes both again, and `manifest.json`; `--look <dir>`
writes pictures to look at instead. Three WebP images to a file, as in
`assets/surfaces/bark/`.
