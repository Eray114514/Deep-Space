# Plants of the ground

Nothing here comes from a scan or a photograph. `node tools/grow-ground-plants.mjs`
grows every file in this directory from the descriptions in `tools/ground-plants/`:
how a frond divides, how a rosette is set, what outline a leaf has and where its
veins run. The same source always gives the same files, so a file is never edited
by hand; its name carries a hash of what is in it.

| Files | Plants | Described in |
| --- | --- | --- |
| `lady_fern`, `bracken_fern`, `leather_fern` | three ferns, frond by frond | `fern-kinds.js`, `ferns.js` |
| `leafy_weeds` | dock (two ages), plantain, violet, sow-thistle | `leaf-kinds.js`, `leaves.js` |
| `money_plant` | a creeper with heart-shaped leaves | `leaf-kinds.js` |
| `xanadu` | a philodendron with fingered leaves | `leaf-kinds.js` |
| `white_windflower` | wood anemone, by the patch | `flower-kinds.js` |
| `grass_clumps`, `tundra_grass` | tussocks, with plumes, spikes or cotton | `flower-kinds.js` |
| `hill_lupin`, `rosebay` | a garden's worth of lupin spikes, rosebay willowherb | `raceme-kinds.js` |
| `nest_fern`, `polypody` | bird's nest fern with the dead fronds of other years, polypody on its creeping stem; they sit on trees, logs and stones | `epiphyte-kinds.js` |
| `air_roots` | hanks of roots let down from nests and limbs, a climber's leaves on some and dead ones caught in them; grown head down | `epiphyte-kinds.js` |
| `ivy`, `shingle_plant` | a hand's length of a climber, lying on bark; one stem is many of them end to end | `epiphyte-kinds.js` |

A file holds four or five plants of its kind. Each has three levels of detail: every
leaf and pinna; a frond or a leaf to a sheet; two or three crossed pictures of the
plant. All of them wear one atlas, painted by the same tool. `manifest.json` tells
the game what there is (`src/plant-field.js`).

The tool can grow a field poppy too (`field_poppy`). Beside its scan it is no better yet, so
the game draws the scan and it is not here.

License: part of this project.
