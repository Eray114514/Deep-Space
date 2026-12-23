# Stones of river bars and shingle beaches

Made for this game by `node tools/pebblelab.mjs <folder> bake`, from no scan and
no photograph: `tools/shingle-pack.mjs` lays the stones one on another,
`src/webgpu/world/materials/pebble-wgsl.js` gives them their shapes and colours.
Copy what it writes here.

- `stones.bin`: the stones of the three beds (`src/shingle-bed.js` reads it).
- `<bed>_color.webp`: their colour (sRGB). `<bed>_nrm.webp`: which way they face
  (r, g) and how much of the sky they see (b). `<bed>_hao.webp`: their height (r)
  and the root of how wide the stone there is (g).
