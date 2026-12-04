# E8 plant models: Solstice-style trees, bushes and meadow

Date: 2026-12-04. Author: Claude (sub-agent). All images are under `test-results/plant-models/`.
Hardware-GPU WebGPU captures unless noted. In every pair image, **before is on the left and after is on the right**.

## 1. Commits

| commit | what |
|---|---|
| `292bd65` test: add plant stats, gallery and capture tools for plant models | `tools/plantstats.js`, `tools/plant-gallery.html`, `tools/plant-shots.js` |
| `6dc7f12` feat: grow trees and bushes with a Solstice-style branching generator | new `src/vegetation/procgen/{noise,species,tree-grower}.js`; rewritten `tree-atlas.js`, `tree-species.js` |
| `fd1e64d` feat: grow meadow patches as Solstice-style tufts with weeds and flowers | new `src/vegetation/procgen/meadow.js`; `src/flora.js` grass now from it |
| `2fee0e6` fix: fill out the frond palm crown with more, broader fronds | species data |
| `8f58b1a` test: build gallery variants from the plantstats seeds | gallery `?type=` uses the same seeds as plantstats |
| `7b3cb73` fix: widen aspen, ash and pine crowns so forests close their canopy | species data |
| `9adb1e7` fix: spread meadow tufts wider with fewer dead blades for even cover | meadow tuning |
| `ba3845b` fix: broaden ash limbs, lead lush worlds with a broadleaf and fill mid/far LODs | species data, LOD keep/grow, lush species list |
| `321a44b` test: ignore the gallery's favicon 404 in plant captures | tool |

Only my files were committed: no consumer, shader, docs, lock or version files.

## 2. What was ported from Solstice and what changed

Solstice is MIT-licensed. Every substantially derived file carries an attribution comment naming Solstice, its repository path and the MIT licence:
`species.js`, `tree-grower.js`, `meadow.js` and `tree-atlas.js`.

**Trees and bushes** (`procgen/species.js`, `procgen/tree-grower.js`, `tree-species.js`)

- Ported:
  - Solstice's text species format: `height`, `trunk`, `crown`, `bark`, `level`, `leaves`, `twigs`.
  - Its oak, birch (as aspen), fir (as pine), willow and bush descriptions.
  - Golden-angle and whorl shoot placement.
  - The crown envelope (round, cone, even, profile).
  - Stems marched with gnarl wander, upturn, droop and `reach` (willow withes stop short of the grass).
  - A terminal shoot that carries each branch on.
  - Tubes with a cos 5θ root-buttress flare and fbm lumps on thick stems.
  - Bark wrapped a whole number of times around each stem.
- New species: ash, and an alien frond palm.
- Changed for this engine:
  - **Sprig cards.** Solstice meshes every leaf. Here the last shoot level carries folded, alpha-cut *sprig cards* instead: one twig with its leaves, painted in the atlas.
  - **Fir branches.** A new `leaves on=2` option lets the second-to-last level carry cards as well, so fir branches are needled along their length.
  - **Colours.** Solstice's per-species leaf colour sets become multipliers around their weighted mean, at 80% strength, so palettes still drive the hue on alien worlds.
  - **Variation.** Each planet varies its species: height, lengths, angles and density each change by ±10–20%.
- LODs:
  - *near* is the full plant with folded cards.
  - *mid* and *far* keep a nested, spatially spread subset of the near cards: 36% and 16%, enlarged ×1.55 and ×2.4, with thinner wood. Their cards are flat and turned partly upright so they are not seen edge-on.
  - *horizon* cards and impostors are painted from the same crown.
- Bush: the shrub is now a generated bush, many arching stems from the ground with round-leaf sprigs. It uses one geometry at all walking ranges, as before.

**Atlas** (`tree-atlas.js`, after Solstice `bark.rs` and `leaf.rs`)

- Bark:
  - Two periodic 256 px columns, each 0.5 m around by 2 m along.
  - Styles: oak furrows (zero lines of stretched noise, plus cracks, lichen and moss), pine Worley plates with flakes, birch lenticel dashes with rare dark patches, fir blisters, beech, and ringed palm.
  - Each column is normalised to the 0.46 mean luminance that the E7 bark gain was calibrated for.
- Sprig cells:
  - Leaves use Solstice's outline: half width ∝ s^a(1−s)^b, a midrib and side veins, and turning about the midrib.
  - Fir sprays use Solstice's 0.95 rad needle angle.
  - Fronds are pinnate.
  - Two depth passes: shaded leaves behind, lit leaves in front.
- The impostor and overhead cells are kept, painted from the new crowns.

**Meadow** (`procgen/meadow.js`, after Solstice `grass.rs`, `weed.rs` and `grass/*.grass`)

- Ported:
  - Tufts of blades from a crown a few cm across, fanning outward, with the outer blades leaning furthest.
  - Each blade is a quadratic arc with tip = root + Y·len·√(1−lean²)·0.97 + bend·len·lean, and half width w/2·(1−t^2.2).
  - Short undergrowth that frays the edges.
  - Dandelion, daisy or plantain rosettes lying nearly flat, and clover trefoils on stalks.
  - Flower heads as a fan of petals around a raised centre.
  - Breeds after `meadow`, `verge`, `dry` and `tall`, chosen by planet type.
  - Solstice's lush, fresh, blue-green and dry albedos, used as colour ratios.
- Changed for this engine:
  - **No texture.** Blades are untextured two-vertex rows; the fold lives in the normals. Normals lean far up, as the old grass did, so the sward shades with the terrain.
  - **One flower per near patch**, of one kind per planet: daisy, dandelion or clover; alien worlds use the palette accent.
  - **Flower colour pre-divided** by an estimated instance tint, because the scatter multiplies every vertex by the cell tint.
  - **LOD consistency.** Tuft heights are stratified so every LOD has the same mean height. Mid and far blade colours are rescaled to the near patch's area-weighted mean, which removes the colour band at the LOD switch.
- The old brightness ramp (0.32 at the crown to about 1.1 at the tips) is kept. It now runs half by blade length and half by height in the sward, so short shoots sit in shade.

**Determinism.** Everything derives from `planet.seed` through `src/rng.js`. The new namespaces are:

- `:trees-v2`
- `tree-grow:<species>:<seed>`
- `:meadow-v2-near`, `:meadow-v2-mid`, `:meadow-v2-far`
- `:meadow-v2-flower`

There is no `Math.random()`. `treelodcoherencetest` verifies deterministic colours.

## 3. Gallery: each species, the shrub and the grass at close, mid and far range

The gallery is `tools/plant-gallery.html`. It renders in WebGL2 with a fixed sun and hemisphere light, the game's bark gain of 3.4 and unflipped back-face normals. It is meant for judging shape, not final lighting.

- Home planet, after (`after/gallery/`):
  - **ash:** `tree0-close.jpg`, `tree0-mid.jpg`, `tree0-lods.jpg` (near, mid, far and horizon side by side), `tree0-far.jpg`.
  - **aspen:** `tree1-*`.
  - **bush:** `shrub-close.jpg`, `shrub-mid.jpg`, `shrub-lods.jpg`, `shrub-far.jpg`.
  - **grass:** `grass-close.jpg`, `grass-walk.jpg` (the near, mid and far rings in place), `grass-levels.jpg` (near, mid and far patches side by side).
  - **forest edge:** `edge.jpg`.
- Before, the same views: `before/gallery/`.
  - The before gallery was captured before the gallery's back-face normal fix, so its leaves are darker than the old trees really looked in game.
  - Use the in-game pairs below for the before/after judgement.
- Other planet types:
  - `after/gallery-ocean/`: willow and oak.
  - `after/gallery-toxic/`: aspen and the frond palm.
  - `after/gallery-exotic/`: frond palm and pine.

Contact sheets that are committed with this report:

- `plant-models/sheets/home-gallery.jpg`: the home ash, aspen, bush and grass levels, after the change.
- `plant-models/sheets/types-gallery.jpg`:
  - willow, oak, ocean grass with flowers and the frond palm;
  - aspen, the toxic edge and tall grass;
  - blue pine and the exotic edge;
  - dry grass.
- `plant-models/sheets/before-gallery.jpg`: the same home views before the change.

## 4. Before/after pairs (in game, WebGPU, hardware Chrome)

`pairs/<name>.jpg`, with before on the left and after on the right. Sources are `before/<pose>/still.jpg` and `after/<pose>/still.jpg`, plus `clip.mp4` and `strip.jpg` per pose.

- `meadow-noon.jpg`, `meadow-sunset.jpg`
- `forest-noon.jpg`, `forest-sunset.jpg`, `forest-trunk.jpg`
- `camp.jpg`: a desert camp with no vegetation, so nothing changes; kept for completeness.
- `lowflight.jpg`
- Alien:
  - `alien-exotic-walk.jpg`, `alien-exotic-walk-turn.jpg`, `alien-exotic-40m.jpg`: the home-system exotic moon, blue pines and the frond palm.
  - `alien-toxic-walk.jpg`, `alien-toxic-walk-turn.jpg`, `alien-toxic-40m.jpg`: MW-0001's toxic world, red aspen.

What changes on screen:

- **Trees.**
  - Before, trees were dense lollipop blobs.
  - After, they have readable limbs, branching and leaf clusters with sky showing through.
  - Bark is species-specific: furrowed ash and oak, white birch-like aspen with lenticels, plated pine.
  - Ash and oak have broad crowns, aspen is slender, and pine is a proper tiered cone with drooping whorls.
- **Bushes.** Before, a shrub was a dark ball. After, it is an arching, leafy bush with stems visible inside.
- **Grass.**
  - Before, an even field of identical straight strips.
  - After, tufts that fan and arch, short undergrowth, a few dead blades, low rosettes and clover, and small flowers.
  - No colour band where the mid and far grass levels take over.

## 5. Triangles per LOD and generation time

Source: `node tools/plantstats.js`. Raw data is in `plant-models/stats-before.json` and `stats-after.json`. Every world builds two tree species plus the bush.

| world | before: species near / mid / far | after: species near / mid / far |
|---|---|---|
| home | ash 20,024 / 4,116 / 936 · pine 19,888 / 4,342 / 840 | ash 18,190 / 3,426 / 948 · aspen 17,510 / 3,046 / 882 |
| lush | aspen 7,216 / 2,136 / 440 · pine 19,888 / 4,342 / 840 | ash 21,538 / 4,086 / 1,044 · pine 11,818 / 3,166 / 768 |
| ocean | aspen 7,216 / 2,136 / 440 · oak 13,820 / 4,176 / 996 | willow 13,470 / 2,434 / 876 · oak 17,168 / 3,306 / 936 |
| toxic | frond 11,088 / 2,502 / 512 · ash 20,024 / 4,044 / 924 | aspen 19,828 / 3,252 / 900 · frond 820 / 186 / 78 |
| exotic | frond 11,088 / 2,472 / 512 · pine 19,888 / 4,342 / 840 | frond 824 / 178 / 74 · pine 15,012 / 4,158 / 948 |

Horizon is 6 triangles in every case, unchanged.

**Bush (the drawn shrub geometry)**

- Before: 2,324–2,384 triangles drawn. The 13,880-triangle near geometry existed but was never drawn.
- After: 3,126–5,110 triangles; the home bush is 3,734.
- This is a deliberate increase. Shrubs are sparse (one lane per 9 m cell, density 0.06–0.22), and the bush was the weakest model. The far geometry is 270–416 triangles.

**Grass patch triangles, near / mid / far**

- Before: 264 / 64 / 14.
- After: 251–285 / 51–63 / 12–18 (home 262 / 51 / 18).
- The patch vertex count is about the same as before. Each patch now holds 30–56 tuft blades, about 18 undergrowth shoots, 2 rosettes, a clover and one flower.

**Budget**

- Near trees peak at 21.5k (lush ash, 18–20k on most worlds), against the previous 20.0k.
- Mid trees peak at 4.2k and far trees at 1.04k, against 4.3k and 1.0k before.
- The frond palm is far lighter than before: 0.8k against 11k.

**Generation time** (`buildFlora`, second build, idle machine)

| world | before | after |
|---|---|---|
| home | 839 ms | 437 ms |
| lush | 863 ms | 382 ms |
| ocean | 820 ms | 458 ms |
| toxic | 932 ms | 377 ms |
| exotic | 877 ms | 294 ms |

On high profiles, `field-species.js` builds a second tree set, which costs about the same again. No worker is needed: generation is roughly half of what it was.

## 6. Test results

| check | result |
|---|---|
| `node --check` on every changed file | pass |
| `npm test` (after each commit) | exit 0; no universe-lock mismatch reported |
| `npm run test:smoke` | PASS: browser smoke (`plant-models/smoke.log`) |
| `node tools/vegetationtest.js` | PASS: deterministic near/mid/far meadow, return stability and walk interaction |
| `node tools/treelodcoherencetest.js` | PASS: tree LOD crown envelopes, root collars, deterministic colours, dither-free shadow depth shaders |
| `node tools/vegetationgputest.js` | PASS: visible and both shadow vertex paths keep placement, wind and pressure. It ran on SwiftShader. |
| `node tools/visual-audit.js --renderer webgpu --out test-results/plant-models/audit` | 0 errors; all shots read |
| `tools/indirect-light-shots.js` (7 poses) and `tools/plant-shots.js after alien gallery` | complete; every still viewed |

Atmosphere and clouds are unchanged in every pair: the skies are pixel-identical apart from trees on the horizon.

## 7. Contract changes requested

None. Unchanged:

- `buildFlora`'s return shape: `trees`, `shrub`, `grass`, `grassMid`, `grassFar`, `grassTint`;
- `buildTreeSpecies` and `disposeTreeSpecies`;
- species fields: `name`, `height`, `width`, `geometries.{near,mid,far,horizon}`, `card`, `bark`, `impostor`, `leafColor`;
- vertex attributes: position, normal, uv and color for trees and the shrub; position, normal and color for grass;
- the atlas size, its cells and the bark-left/leaf-right split.

Grass geometries now carry `userData.meadowColor`, which is only read inside `flora.js`. Vertex colours of the flower vertices exceed 1. They are stored as Float32 like every other vertex colour and multiplied by the instance tint in the shader.

## 8. Taste choices and uncertainties

**Taste choices**

- **Home planet species.**
  - Lush worlds now lead with a broad-crowned oak or ash, and the second slot is pine, aspen or ash.
  - The home planet is now ash plus aspen. Before, it was ash plus pine.
  - The point is a temperate deciduous edge whose crowns close overhead. Pine still appears on other lush worlds and exotic worlds.
- **Crowns are airier than before.** You see limbs and sky through them. Old trees were opaque blobs. This reads as real trees at walking range, but the canopy is less solid.
- **Meadow.**
  - The meadow is tufty, not the old uniform carpet. Some soil shows between tufts, as in a real unmown meadow.
  - About 5% of blades are dead and straw-coloured.
  - Every near grass patch carries one small flower. At the game's grass density, that is a light scatter of daisies, dandelions or clover heads.
  - One flower kind per planet, chosen from the seed. Alien worlds use the palette accent colour.
- **Grass breeds by planet type.**
  - lush: meadow, 0.22–0.55 m;
  - ocean: verge, shorter and weedier;
  - desert and barren: dry;
  - toxic and exotic: tall, 0.4–0.8 m, kept below eye level.
- **Bush.** The bush is a dome of arching stems. Its stem colour is baked at 0.6× the tree bark gain so the interior stays shaded.
- **Bark.** Each species has its own bark. Birch-style lenticels go on aspen, plates on pine, furrows on oak and ash, and rings on the palm.

**Uncertainties**

1. **Low flight.** From the air, the forest still reads as separate round crowns over grass, an orchard rather than a closed canopy. Spacing comes from the GPU field, which I may not edit. The crowns are now wider, but whether the canopy should close needs a field-density change or a decision by the controller.
2. **Grass coverage.** In game, grass density on the meadow poses is low. Fewer patches are placed there than the gallery's 6/m². Tufts then show more terrain between them than the old even strips did. If the user wants a carpet, raise the field density rather than the patch triangles.
3. **Flower colour pre-compensation.** It assumes the instance tint is about `grassTint`, with a floor on weak channels. On soils far from that tint, a flower's hue will shift: whites may turn creamy or pink. They are small, but alien worlds should be checked in play.
4. **Gallery lighting** (WebGL2, simple sun) is darker and more contrasty than in game. Leaf brightness was judged from the in-game shots, but sunset foliage was only seen in the two sunset poses.
5. **Mid and far LOD cards.** On conifers they are thinner than near, with gaps in the silhouette at 160–430 m. The envelope test passes, but a pine at the mid range looks sparser than at near.
6. **Shrub cost.** The shrub is 1.4–2.2× its old drawn triangle count. I did not run a GPU benchmark, as instructed.
7. **Before gallery.** `before/gallery` was captured with the gallery's old back-face-flip bug, so its leaves render too dark. Judge before/after from `pairs/`.
8. **Willow and frond palm** were only seen in the gallery and alien shots. Neither appears on the home planet.
