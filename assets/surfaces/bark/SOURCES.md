# Bark sources

Bark that ships with the game. The other barks are Megascans and come from the
asset site (`src/vegetation/bark-catalog.js`).

| Shipped file | Scan | Author | Use |
| --- | --- | --- | --- |
| `palm.*.bark` | [Palm Tree Bark](https://polyhaven.com/a/palm_tree_bark) | Dimitrios Savva, Rico Cilliers (Poly Haven) | palms |

`tools/import-megascans-bark.mjs palm` fetches the 1K maps and packs them:
colour, normal with roughness, height with occlusion, three WebP images to a
file.

License: [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).
