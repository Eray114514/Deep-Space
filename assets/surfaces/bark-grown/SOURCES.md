# Grown barks

These are of no scan and of nobody else's work: `tools/grow-bark.mjs` grows them
from noise, the relief first and the colour, normals and occlusion out of it.

| Shipped file | Use |
| --- | --- |
| `kapok.*.bark` | the smooth giants of the rainforest |
| `fig.*.bark` | figs |
| `hide.*.bark` | the wrinkled grey skin of dragon trees and, larger, of bottle trees |
| `flake.*.bark` | quiver trees, whose bark comes off in thin golden scales |

`node tools/grow-bark.mjs` writes them all again, and `manifest.json`; `--look <dir>`
writes pictures to look at instead. Three WebP images to a file, as in
`assets/surfaces/bark/`.
