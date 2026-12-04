# E7 outdoor lighting (WebGPU) report

Scope: default WebGPU renderer, home-planet ground flow. WebGL is untouched:
every change is behind `renderer.isWebGPURenderer` or lives in a WebGPU-only
material port. `?outdoorlook=0` switches all four changes off for A/B.

## 1. Commits

| commit | what |
| --- | --- |
| `b2be5b6` feat(webgpu): reshape outdoor sky fill, ground bounce and golden-hour exposure | new `src/webgpu/world/daylight-fill.js`; two narrow lines in `src/main.js` (hemi reshaping after the authored hemi values, outdoor exposure gain on `toneMappingExposure`) |
| `b0cd97e` feat(webgpu): lift bark albedo to real bark reflectance | one fragment line in `src/webgpu/world/materials/farflora-wgsl.js` (bark only, the leaf half of the atlas is untouched) |
| `8f4e095` feat(webgpu): paint the HALCYON exterior as lacquered pigment | `src/webgpu/world/materials/ship-surface-wgsl.js`: exterior `accent` and `metal` uniforms only (interior, lamps, glass untouched) |
| `e9e6e3a` test: add hull-lit pose, output folder and URL options to indirect-light shots | `tools/indirect-light-shots.js`: `LIGHT_SHOTS_ROOT`, `LIGHT_SHOTS_LABEL`, `LIGHT_SHOTS_QS`, new `hull-lit` pose (sun 32 deg on the visible flank) |
| (this report) | report and its images under `test-results/outdoor-light/` |

No vegetation placement, instancing, culling, LOD or submission code was touched.
No docs, no world lock, no version bump.

## 2. Diagnosis (with numbers)

The controller's diagnosis was "sun:sky:bounce balance, albedo, exposure". Measured,
it holds for three of the four symptoms, and one is different from what was assumed.

Probe at noon (meadow, sun 58 deg, values from the live `WorldLights` pack and the
`LightingFrame`):

| quantity | value | comment |
| --- | --- | --- |
| sun irradiance | 2.46, colour (1, 0.83, 0.66) | warm noon sun (atmosphere model, not changed) |
| hemi sky irradiance | (0.096, 0.211, 0.349), luma 0.196 | b/r = 3.6: the zenith colour, almost pure cyan. The rendered dome near the horizon and the cumulus are nearly white, so shaded surfaces went blue-grey and read dead against the sky. |
| hemi ground irradiance | (0.045, 0.085, 0.056), luma 0.075 | physically, ground albedo (0.088, 0.167, 0.109) x (E_sun_h + E_sky) is about (0.19, 0.32, 0.19). The bounce was about a quarter of what sunlit grass returns. |
| exposure | 1.05 noon, 1.14 sunset (sun 8 deg), 1.46 night | sunset opened only 0.12 stop although horizontal ground gets about a tenth of the noon sun |

1. **Bark albedo, not light balance, made trunks black.** GPU readback of the
   bark G-buffer: albedo (0.034, 0.025, 0.014), pre-GI HDR (0.0014, 0.0023, 0.0019).
   Vertex tint x atlas lands near 0.03, darker than charcoal; with any sane fill
   the shaded side stays black. Real bark is 0.10 to 0.15. Solstice's oak bark
   shader (ridges about (0.12-0.17, 0.095-0.11, 0.075), fissures about
   (0.016, 0.011, 0.004), mean near 0.1) gives the same target, so the bark half
   of the atlas is lifted x3.4.
2. **Sky fill was the zenith colour and too weak; ground bounce a quarter of real.**
   Fixed by reshaping the hemi in irradiance space (section 1 commit `b2be5b6`):
   42 % of the sky chroma moved to luminance, x1.35 sky at full day (x1.25 more at
   golden hour, plus 0.45 of the warm horizon glow around the sun), x1.9 ground.
   Night (`day` weight 0) and airless worlds are unchanged.
3. **The ship's problem was metalness, not darkness.** A material-ID sheet showed
   the exterior is mostly metal: main body, wings and rear hatch are `accent`
   (teal (0.04, 0.113, 0.124), metalness 0.76, clearcoat 0.84, roughness 0.26);
   frames are `metal` (0.236, 0.291, 0.304, metalness 0.94). A 0.76-metal with
   0.1 albedo only mirrors the blue sky: it gets almost no diffuse sun or ground
   bounce, so lit and shaded sides look the same flat grey-blue whatever the light.
   It is now painted lacquer: `accent` metalness 0.35 and albedo x1.6, `metal`
   albedo x1.6. A first try at metalness 0.2 / x1.9 looked chalky pastel and was
   backed off.
4. **Golden-hour exposure.** WebGPU-only outdoor gain on top of the scene exposure,
   only on a planet surface inside air: x1.08 by day, x1.7 at sunset, x1.25 in
   twilight. Space, orbit, night and airless worlds get x1. Measured: star-far 06
   sunset exposure 1.25 -> 2.00, 07 sunrise 1.22 -> 1.95, 05 noon 1.02 -> 1.11,
   08 space 0.974 -> 0.974.

What was considered and rejected:
- Grade/contrast change: deepens shadows and touches the clouds. Grade pass unchanged.
- Changing the noon sun colour (it is warm (1, 0.83, 0.66) and is why grass reads
  yellow-olive at noon): it belongs to the atmosphere model, out of scope.
- Porting Solstice's GI: excluded by the brief.

## 3. Before / after

Left = before (HEAD before `b2be5b6`, or the same code with `?outdoorlook=0`),
right = after, same pose and seed. Full stills in `test-results/outdoor-light/before/`
and `after/`, side-by-sides in `test-results/outdoor-light/pairs/`.
Region averages are sRGB 0-255 on the stills.

| scene | pair | measured (before -> after) | assessment |
| --- | --- | --- | --- |
| meadow noon | `pairs/meadow-noon.jpg` | grass (71,96,34) -> (75,100,37); cloud (169,165,161) -> (172,168,164) | Almost unchanged, as intended. Clouds and sky intact. Grass still olive-yellow from the warm noon sun. |
| meadow sunset | `pairs/meadow-sunset.jpg` | ground (7,9,1) -> (13,16,2); sky (51,67,86) -> (65,84,104); cloud (123,110,101) -> (140,128,118) | Sky and clouds richer and warmer. **Ground still close to black** looking across the sun line (sun 8 deg, camera about perpendicular): grass is self-shadowed and the terrain uses its own sky irradiance, which this change does not reshape. Main remaining gap. |
| forest noon | `pairs/forest-noon.jpg` | pine trunk (19,32,14) -> (46,59,34) | Trunks went from black silhouettes to readable grey-brown bark with sky fill. Canopy and grass unchanged. |
| forest sunset | `pairs/forest-sunset.jpg` | pine trunk (15,16,6) -> (54,46,22); ground (9,13,1) -> (17,23,3); sky (55,71,89) -> (71,88,107) | Clear improvement: warm lit trunks, readable canopy, ground lifted but still dark. |
| forest trunk | `pairs/forest-trunk.jpg` | trunk (5,7,4) -> (37,41,26) | The E7 headline: the trunk in shade now shows bark texture and takes a greenish sky/grass tint instead of a black cutout. |
| parked ship | `pairs/parked.jpg` | hatch (10,37,45) -> (17,52,62) | Hatch side in shade: paint reads as teal paint rather than dark glass. Modest. |
| hull (noon, flank in shade) | `pairs/hull.jpg` | upper (60,73,81) -> (65,80,88); lower (26,31,28) -> (28,34,31) | Small change. Shaded flank still flat. |
| hull-lit (sun 32 deg on the flank) | `pairs/hull-lit.jpg` | upper (77,99,109) -> (87,108,118); lower (24,47,49) -> (27,52,53); grass (54,73,20) -> (57,76,22) | Painted teal with sun on it, specular stays. Underside bounce barely moved: the ground-bounce gain is real but the lacquer is still 35 % metal. |
| night | `pairs/night.jpg` | hatch (19,29,31) -> (24,38,41); ground (2,10,1) -> (2,10,1) | Night stays night (fill and exposure are off at night). Hatch slightly brighter under the ship's own lamps because of the paint albedo. |
| camp (desert world) | `pairs/camp.jpg` | ground (159,128,83) -> (163,131,86); sky (100,89,80) -> (104,93,84) | Essentially unchanged: no damage on another planet type. |
| sky/cloud | `pairs/meadow-noon.jpg`, `pairs/meadow-sunset.jpg`, `pairs/star-05-surface-noon.jpg` | see rows above | Cloud shapes and shading identical; sunset clouds a little brighter through exposure, no clipping seen. |
| star in view | `pairs/star-05..08-*.jpg` | exposure 05 1.02 -> 1.11, 06 1.25 -> 2.00, 07 1.22 -> 1.95, 08 0.974 -> 0.974 | Sun discs and halos look the same; sunset sky and grass facing the sun lighter and warmer; space shot unchanged (same exposure, no visible difference). |

## 4. Tests

- `node --check` on every changed file; `npm test` exit 0 (log `test-results/outdoor-light/npm-test.log`; universe-lock mismatch expected and ignored per AGENTS.md).
- `npm run test:smoke`: PASS on WebGPU (log `test-results/outdoor-light/smoke.log`). Note: the tree held Codex's uncommitted E1 vegetation files at the time (`src/farflora.js`, `src/scatter.js`, `src/webgpu/world/wgsl-mesh.js`, new `vegetation-*.js`), so the smoke ran with them.
- Visual audit: `node tools/visual-audit.js --renderer webgpu --out test-results/outdoor-light/audit` (log `audit.log`): all 78 shots, errors 0, no inert materials. Compared with the step 7 WebGPU audit (`test-results/ssr-gi/audit`, older commit, so other agents' changes are mixed in). Side-by-sides are in `test-results/outdoor-light/audit-pairs/` (`sheet-day`, `sheet-dusk`, `sheet-types1..3`). Orbit, cockpit, space, ice, exotic, lava, desert and airless barren look unchanged or slightly lifted; clouds identical; coast-sunset and twilight trunks now read as bark. Lush and toxic walk shots landed in a different spot from the baseline, so they cannot be compared directly; the after frames look normal (toxic haze tint kept).
- Star-far shots before/after: `test-results/outdoor-light/star-before`, `star-after` (one pre-existing warning in both: "9 point lights, only 8 are passed to WGSL materials").
- `standard-paritytest` not run: no shared shading code changed. If run, WebGPU ship exterior and bark would differ from WebGL on purpose; WebGL output is unchanged by construction (all gated).

## 5. Choices for the user, and uncertainties

Pure aesthetic choices (all in one place, easy to flip):
- **Hull paint**: `ship-surface-wgsl.js` `EXTERIOR_FINISH`. Now satin lacquer (accent metalness 0.35, albedo x1.6). Options: more metallic (0.5, x1.3) for a "bare teal anodised" look, or more pigment (0.2, x1.9), which read chalky in my test.
- **Sky fill colour**: `DAYLIGHT_FILL.skyDesaturate` 0.42. Higher = whiter, more overcast-feeling shade; lower = bluer shade. It applies to every atmospheric planet, so alien shadow tints are also 42 % less saturated.
- **Golden-hour brightness**: `sunsetExposure` 1.7. Higher lifts the dark sunset ground but brightens sunset skies too.
- **Bark brightness**: `BARK_ALBEDO_GAIN` 3.4 in `farflora-wgsl.js`. Some noon pine trunks now read light grey-brown; 2.6 to 3.0 is darker bark.

Ideas and values taken from Solstice (`tools/_local/solstice-ref/`, MIT):
- Bark reflectance target (ridge/fissure values above) to size the x3.4 bark gain.
- The view that golden hour needs much more eye adaptation than we had (Solstice's histogram exposure follows the screen down to about 7 stops below sunlit ground). I did not port it; my fixed sunset/twilight gains are a small step in that direction.
- Not taken: its GI, ACES (kept AgX), CAS sharpening.

Uncertainties and remaining gaps:
1. **Sunset ground facing across the sun stays near black.** Proper fix: a scene-luminance (histogram, 20-70th percentile) auto exposure like Solstice's, and/or reshaping the terrain's own sky irradiance (`surface-atmosphere-wgsl.js`), which the hemi changes do not reach. Not done here: it touches the clouds' and stars' exposure and the terrain shader shared with other work.
2. **Ship underside and shaded flank still flat.** The lacquer change helps lit faces most. Real fix is a stronger near-field bounce on the ship (SSGI range/strength) or ship-specific AO; not tuned here.
3. **Noon grass olive-yellow** comes from the warm noon sun colour in the atmosphere model; left alone.
4. **Hull and hull-lit "before"** were captured with `?outdoorlook=0` on the new code rather than on the old commit. Equivalent by construction, but not literally HEAD.
5. **Capture-tool flakiness**: `forest-trunk` run alone sometimes gets the wrong sun (0.35 instead of 0.85) and faces grass; run it after other poses (as in the final capture, sun 0.849 both runs).
6. The night hatch brightening is a side effect of the paint albedo under ship lamps; I judged it acceptable.
