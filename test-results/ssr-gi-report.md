# WebGPU indirect lighting and reflections · 0.42.0

## Result

HALCYON’s cabin gives the clearest demonstration. The bright ceiling fixtures, door and storage bays contribute to the glossy central aisle while the rubber side panels stay matte. Outside, the effect is quieter. The wing shadow keeps its shape and the metal picks up its surroundings, but shaded bark and the underside of the parked ship still read dark. The atmosphere and sky dominate the long views.

The Ultra profile added 0.255 ms per GPU frame in the meadow and 0.370 ms at the sunset landing on fixed geometry at 1600 × 900. All three release suites passed. Across 21 material groups, 98 of 99 effect-off cases met their stock threshold after the fixture rechecks. The remaining muzzle-flash case produced the same discrepancy on the original build.

![Original and current view down the central aisle](ssr-gi/debug-sheets/cabin-comparison.jpg)

## Commits

| Step | Commit | Change |
|---|---|---|
| 1 | `52e5bca` | Design, original-build captures and three quality baselines |
| 2 | `c06cc23` | Material exports, foreground inputs and debug views |
| 3 | `46bc4d0` | Local diffuse gather, world-space fallback and reprojection |
| 4 | `5e081bc` | Hierarchical reflections and probe replacement |
| 5 | `a2b874e` | Daylight, night and indoor fill balance |
| 6 | `bb7ed3e` | Profile scaling and adaptive detail |
| 7 | `fafba3f`, `f04c99d` | 0.42.0 checkpoint, depth-aware roughness filtering, fade and handoff |
| 7 | `c6a294c` | Rough reflections use the fraction of the cone supported by visible, stable geometry. Moving sight and cabin fixtures, separate donor-mask tests |
| 7 | `a414eb6` | Preserve surface data behind additive glows and tune daylight bounce against the close bark sample |
| 7 | `316d8a7` | Matched visual evidence and GPU readbacks |
| 7 | `dbe14ef` | Close forest fixture and repeatable, fixed-geometry performance comparison |
| 7 | `b8f3781` | Daytime power telemetry, stock runs and fixed-geometry GPU timings |
| 7 | `923cb77` | Stabilize label depth and the six-decal placement in the parity fixture |
| 7 | `cfd05ea` | Release regression logs, material comparisons and six visual audit sheets |

## Design and implementation

The world renderer already shades the sun, sky, hemisphere, local fixtures and material probes. The cabin also has baked irradiance. A short-range screen-space correction lets nearby objects exchange colour and appear in glossy surfaces without rebuilding the planet or ship lighting every time the camera moves. Those existing world-space terms keep working for off-screen geometry. GTAO still supplies contact occlusion. Its scalar output alone cannot reconstruct the colour or direction of incoming light.

- **Inputs.** The presented WGSL surface pass writes two extra attachments alongside motion, the reactive/composition masks and reversed depth. RG32Uint encodes an octahedral view normal, roughness, metallic fraction, square-root encoded albedo and coverage. R32Uint carries the authored probe-specular colour in shared-multiplier HDR. The exports share the original alpha test, deformation and visible-fragment calculation. Ground, scatter, lit props, robots and the weapon use the common material entry points. Far trees, skydive and ship glazing have dedicated exports. Ocean keeps its reflection model. Unlit sprites and unsupported node fragments have no receiver coverage. Additive navigation glows preserve the metal and depth behind the billboard while writing their reactive mask.
- **Diffuse.** Reduced-resolution spiral samples gather nearby linear HDR. Receiver and donor normals, a segment midpoint depth test, distance, receiver albedo and metalness determine transfer. A planet-aligned lower hemisphere provides ground bounce when visible donors disappear. The base hemisphere, sky/probe diffuse and cabin bake remain available. Foreground openings can sample the integrated exterior. In the world layer the daylight ground term now uses 0.90 of its incident radiance before the receiver cosine, albedo and diffuse gain. Cabin and night keep 0.30, and the foreground uses 0.10. Local fill yields up to 32% of its authored diffuse term outdoors in daylight, 8% at night and 12% indoors, with a distance fade.
- **Specular.** A reversed-depth hierarchy stores the closest depth in each cell. Rays skip empty cells and refine crossings against full-resolution depth. Facing, thickness, screen-edge distance and travel limit each hit. Roughness opens a cone in a parallel radiance mip chain. The final filter carries fractional coverage through every mip, rejects masked donors and reduces the hit weight when a nearer foreground surface dominates the cone. The signed result replaces part of the authored probe response. A miss leaves the probe in place.
- **Order and history.** World transport runs in linear HDR before GTAO, atmosphere and clouds. Cockpit and weapon layers use their own projection and coverage after the exterior has been integrated. Each layer has independent ping-pong lighting history. Motion, jitter, surface depth, normals, roughness, coverage and both masks govern reprojection. Spatial filtering precedes the temporal blend, followed by a four-tap depth/normal-aware reconstruction at scene resolution. FSR reconstructs the combined HDR. The lighting also works in the SMAA path. Cuts, layer or resolution changes invalidate the relevant history. Range fades from 48 to 125 metres. Underwater and transit suppress local transport with a 220 ms transition.
- **GPU and quality.** The existing geometry draw writes the extra inputs. The estimator, mip reductions, denoiser and composite run per image or active foreground layer. At stage zero, Ultra uses half width and height, 8 diffuse samples and up to 48 trace steps. Balanced uses one third, 5 and 32. Performance skips the passes. Subsequent adaptive detail stages reduce sample counts, increase the stride, then remove reflections at stage 4 and diffuse at stage 5.
- **Controls.** Use `?renderer=webgpu&quality=ultra` for the default effect, adding `&ssgi=0` or `&ssr=0` to isolate the terms. Append `&lightdebug=normal|roughness|metalness|diffuse|reflection` with one value at a time. Diffuse and reflection displays show amplified correction magnitude. The reflection diagnostic also shows where local hits subtract an existing probe contribution.

## Visual comparison

Both builds use the same local game assets, native FSR and a frozen astronomical clock, with adaptive detail locked. The original runtime is `437731e` (0.41.0). Each clip contains 24 presented samples encoded at 12 fps. The four-frame strips show samples 1, 8, 16 and 24. Turning and sway use the same angular sequence. Walking and flight integrate normal game time, so travel distance can differ at the same video frame. Wind, particles, autonomous activity and the weapon’s idle animation also advance independently. [Baseline source verification](ssr-gi/validation/baseline-runtime.log)

| Scenario | Original 0.41.0 | Current 0.42.0 | Visual assessment |
|---|---|---|---|
| meadow-noon | [still](ssr-gi/before/meadow-noon/still.jpg) · [strip](ssr-gi/before/meadow-noon/strip.jpg) · [clip](ssr-gi/before/meadow-noon/clip.mp4) | [still](ssr-gi/after/meadow-noon/still.jpg) · [strip](ssr-gi/after/meadow-noon/strip.jpg) · [clip](ssr-gi/after/meadow-noon/clip.mp4) | Near grass is slightly darker and separates from the brighter far field. The cloud banks keep the same contours and lighting during the walk. The flat, repeating ground cover still dominates this view. |
| meadow-sunset | [still](ssr-gi/before/meadow-sunset/still.jpg) · [strip](ssr-gi/before/meadow-sunset/strip.jpg) · [clip](ssr-gi/before/meadow-sunset/clip.mp4) | [still](ssr-gi/after/meadow-sunset/still.jpg) · [strip](ssr-gi/after/meadow-sunset/strip.jpg) · [clip](ssr-gi/after/meadow-sunset/clip.mp4) | The warm cloud rims and dark ground survive the turn. No broad flash follows the silhouette of the lone tree. Texture on the near ground is hard to read at this exposure in both builds. |
| forest-noon | [still](ssr-gi/before/forest-noon/still.jpg) · [strip](ssr-gi/before/forest-noon/strip.jpg) · [clip](ssr-gi/before/forest-noon/clip.mp4) | [still](ssr-gi/after/forest-noon/still.jpg) · [strip](ssr-gi/after/forest-noon/strip.jpg) · [clip](ssr-gi/after/forest-noon/clip.mp4) | The sunlit grass and shaded band under the trees remain distinct on approach. Canopy edges do not leave a second outline. At this distance the change in bark colour is slight. |
| forest-sunset | [still](ssr-gi/before/forest-sunset/still.jpg) · [strip](ssr-gi/before/forest-sunset/strip.jpg) · [clip](ssr-gi/before/forest-sunset/clip.mp4) | [still](ssr-gi/after/forest-sunset/still.jpg) · [strip](ssr-gi/after/forest-sunset/strip.jpg) · [clip](ssr-gi/after/forest-sunset/clip.mp4) | Warm light picks out one side of the trunks as the camera turns, with the ground staying in shade. The canopy remains fairly uniform and the deepest shadows lose detail. |
| forest-trunk | [still](ssr-gi/before/forest-trunk/still.jpg) · [strip](ssr-gi/before/forest-trunk/strip.jpg) · [clip](ssr-gi/before/forest-trunk/clip.mp4) | [still](ssr-gi/after/forest-trunk/still.jpg) · [strip](ssr-gi/after/forest-trunk/strip.jpg) · [clip](ssr-gi/after/forest-trunk/clip.mp4) | At four metres the shaded bark takes a green tint from the grass. The bark grooves gain little display contrast, and the trunk is still almost black below the crown. The GPU sample below quantifies the change. |
| camp | [still](ssr-gi/before/camp/still.jpg) · [strip](ssr-gi/before/camp/strip.jpg) · [clip](ssr-gi/before/camp/clip.mp4) | [still](ssr-gi/after/camp/still.jpg) · [strip](ssr-gi/after/camp/strip.jpg) · [clip](ssr-gi/after/camp/clip.mp4) | The orange corrugated container and thin antenna keep their outlines in the dusty light. Diffuse sand and widely spaced props give the reflection trace little to add. The contact between crates and ground is still weak at this distance. |
| parked | [still](ssr-gi/before/parked/still.jpg) · [strip](ssr-gi/before/parked/strip.jpg) · [clip](ssr-gi/before/parked/clip.mp4) | [still](ssr-gi/after/parked/still.jpg) · [strip](ssr-gi/after/parked/strip.jpg) · [clip](ssr-gi/after/parked/clip.mp4) | The rear hatch and landing gear hold their blue-grey shade against the grass. The local contribution is easiest to see on the side panels. The green spill beneath the hull is weak in the final display. |
| hull | [still](ssr-gi/before/hull/still.jpg) · [strip](ssr-gi/before/hull/strip.jpg) · [clip](ssr-gi/before/hull/clip.mp4) | [still](ssr-gi/after/hull/still.jpg) · [strip](ssr-gi/after/hull/strip.jpg) · [clip](ssr-gi/after/hull/clip.mp4) | The wing’s leading edge holds a narrow highlight, with reflected ground visible as darker patches along the lower panel. It still reads as painted metal in sky light. The probe dominates the more oblique panels. |
| cockpit | [still](ssr-gi/before/cockpit/still.jpg) · [strip](ssr-gi/before/cockpit/strip.jpg) · [clip](ssr-gi/before/cockpit/clip.mp4) | [still](ssr-gi/after/cockpit/still.jpg) · [strip](ssr-gi/after/cockpit/strip.jpg) · [clip](ssr-gi/after/cockpit/clip.mp4) | The bright exterior stays visible through the glazing. The canopy struts and instrument bezels keep a clean boundary across the flight. The instrument reflection is faint in daylight, and the two bright discs outside occupy the same positions in the original build. |
| shipwalk | [still](ssr-gi/before/shipwalk/still.jpg) · [strip](ssr-gi/before/shipwalk/strip.jpg) · [clip](ssr-gi/before/shipwalk/clip.mp4) | [still](ssr-gi/after/shipwalk/still.jpg) · [strip](ssr-gi/after/shipwalk/strip.jpg) · [clip](ssr-gi/after/shipwalk/clip.mp4) | The cabin door and ceiling fixtures darken and colour the glossy central aisle during the pan. The frame and rubber side pads stay distinct. A small mottled patch at the near right cabinet remains visible at grazing angles. |
| lowflight | [still](ssr-gi/before/lowflight/still.jpg) · [strip](ssr-gi/before/lowflight/strip.jpg) · [clip](ssr-gi/before/lowflight/clip.mp4) | [still](ssr-gi/after/lowflight/still.jpg) · [strip](ssr-gi/after/lowflight/strip.jpg) · [clip](ssr-gi/after/lowflight/clip.mp4) | The measured peak roll is 22.5° in the original and 25.1° in this capture. The forest and horizon rotate continuously behind the ship. Engine and wing highlights retain their shape on the return to level flight. |
| held | [still](ssr-gi/before/held/still.jpg) · [strip](ssr-gi/before/held/strip.jpg) · [clip](ssr-gi/before/held/clip.mp4) | [still](ssr-gi/after/held/still.jpg) · [strip](ssr-gi/after/held/strip.jpg) · [clip](ssr-gi/after/held/clip.mp4) | During the six-degree hand-sway sweep, the highlight follows the rail and sight housing. The silhouette stays clean against the grass. The local specular response occupies very few pixels on the matte receiver. |
| ads | [still](ssr-gi/before/ads/still.jpg) · [strip](ssr-gi/before/ads/strip.jpg) · [clip](ssr-gi/before/ads/clip.mp4) | [still](ssr-gi/after/ads/still.jpg) · [strip](ssr-gi/after/ads/strip.jpg) · [clip](ssr-gi/after/ads/clip.mp4) | The sight frame, red reticle and grass visible through the optic stay separate as the camera sways. The clip shows no trailing duplicate of the rim or reticle. The optic already glows in the baseline. |
| rain | [still](ssr-gi/before/rain/still.jpg) · [strip](ssr-gi/before/rain/strip.jpg) · [clip](ssr-gi/before/rain/clip.mp4) | [still](ssr-gi/after/rain/still.jpg) · [strip](ssr-gi/after/rain/strip.jpg) · [clip](ssr-gi/after/rain/clip.mp4) | The storm fixture produces visible diagonal streaks in front of the hatch. Highlights on the panels remain local as the streaks cross them. Foliage and soil look damp, with little distinct ground reflection. |
| night | [still](ssr-gi/before/night/still.jpg) · [strip](ssr-gi/before/night/strip.jpg) · [clip](ssr-gi/before/night/clip.mp4) | [still](ssr-gi/after/night/still.jpg) · [strip](ssr-gi/after/night/strip.jpg) · [clip](ssr-gi/after/night/clip.mp4) | The hatch lamp is readable against the dark ramp and wings. The surrounding grass stays dark and the lamp does not create an oversized pool of bounced light. Small hull details are difficult to see. |

## Diagnostic views

Each sheet shows the final render, view normal, roughness, metalness, diffuse GI and the magnitude of the SSR correction. Black is expected on empty or excluded geometry. Select a channel for its full-resolution render.

| Scene | Comparative sheet | Full-size channel |
|---|---|---|
| shipwalk | [six-panel sheet](ssr-gi/debug-sheets/shipwalk.jpg) | [normal](ssr-gi/normal/shipwalk/still.jpg) · [roughness](ssr-gi/roughness/shipwalk/still.jpg) · [metalness](ssr-gi/metalness/shipwalk/still.jpg) · [diffuse](ssr-gi/diffuse/shipwalk/still.jpg) · [reflection](ssr-gi/reflection/shipwalk/still.jpg) |
| hull | [six-panel sheet](ssr-gi/debug-sheets/hull.jpg) | [normal](ssr-gi/normal/hull/still.jpg) · [roughness](ssr-gi/roughness/hull/still.jpg) · [metalness](ssr-gi/metalness/hull/still.jpg) · [diffuse](ssr-gi/diffuse/hull/still.jpg) · [reflection](ssr-gi/reflection/hull/still.jpg) |
| cockpit | [six-panel sheet](ssr-gi/debug-sheets/cockpit.jpg) | [normal](ssr-gi/normal/cockpit/still.jpg) · [roughness](ssr-gi/roughness/cockpit/still.jpg) · [metalness](ssr-gi/metalness/cockpit/still.jpg) · [diffuse](ssr-gi/diffuse/cockpit/still.jpg) · [reflection](ssr-gi/reflection/cockpit/still.jpg) |
| forest-trunk | [six-panel sheet](ssr-gi/debug-sheets/forest-trunk.jpg) | [normal](ssr-gi/normal/forest-trunk/still.jpg) · [roughness](ssr-gi/roughness/forest-trunk/still.jpg) · [metalness](ssr-gi/metalness/forest-trunk/still.jpg) · [diffuse](ssr-gi/diffuse/forest-trunk/still.jpg) · [reflection](ssr-gi/reflection/forest-trunk/still.jpg) |
| rain | [six-panel sheet](ssr-gi/debug-sheets/rain.jpg) | [normal](ssr-gi/normal/rain/still.jpg) · [roughness](ssr-gi/roughness/rain/still.jpg) · [metalness](ssr-gi/metalness/rain/still.jpg) · [diffuse](ssr-gi/diffuse/rain/still.jpg) · [reflection](ssr-gi/reflection/rain/still.jpg) |
| held | [six-panel sheet](ssr-gi/debug-sheets/held.jpg) | [normal](ssr-gi/normal/held/still.jpg) · [roughness](ssr-gi/roughness/held/still.jpg) · [metalness](ssr-gi/metalness/held/still.jpg) · [diffuse](ssr-gi/diffuse/held/still.jpg) · [reflection](ssr-gi/reflection/held/still.jpg) |

![Cabin material inputs and the two transport outputs](ssr-gi/debug-sheets/shipwalk.jpg)

The hull normal is continuous under the wing-tip navigation glow. In the cabin, the glossy aisle stands out from both sides in roughness and receives the strongest screen-space correction. The close trunk is rough and nonmetallic. At screen pixel (636, 380) its linear green channel goes from 0.00419 before local lighting to 0.00583 after composition. In the same sample red goes from 0.00278 to 0.00404 and blue from 0.00353 to 0.00415. This green bias is visible in the diagnostic and much less apparent after display mapping. [In-game HDR and material readback](ssr-gi/validation/trunk-probe.json)

## Performance

The RTX 5080 Laptop GPU was measured again after the user released quiet mode. All nine current-session runs used 1600 × 900, hardware WebGPU, stage-zero adaptive quality, six-second sampling and the stock ground fixtures. The automatic FSR scale is 1.0 at stage zero. The original code is the same verified 0.41.0 snapshot used for the visuals. The benchmark’s second destination is its third-body sunset landing. The visual forest fixture is on the home planet.

| Profile | Pose | Original GPU ms | Current off | Current default | Default minus off | Sustained FPS, original / off / default |
|---|---|---:|---:|---:|---:|---:|
| Ultra | meadow | 7.05 | 7.07 | 7.09 | +0.02 | 61.8 / 59.3 / 56 |
| Ultra | forest-sunset | 7.77 | 7.78 | 7.99 | +0.21 | 50.1 / 50.1 / 51.5 |
| Balanced | meadow | 6.99 | 6.38 | 6.49 | +0.11 | 61.1 / 65 / 60.1 |
| Balanced | forest-sunset | 8.41 | 7.20 | 7.12 | -0.08 | 58.3 / 53.5 / 52.9 |
| Performance | meadow | 6.66 | 5.74 | 6.49 | +0.75 | 56.1 / 47.1 / 57.7 |
| Performance | forest-sunset | 7.50 | 6.24 | 7.28 | +1.04 | 45.9 / 49.8 / 39.7 |

GPU times in the first table sample the stock script’s earlier timed window. Presented FPS is sampled later, after its streaming wait, with timestamp readback disabled. The independently booted runs above include differences in terrain streaming, draw count and clock selection. The table below measures the incremental cost on fixed geometry. In each default page the harness drains pending ground builds, pins the visible terrain and water selection and samples off / default / default / off. GPU values average the instrumented windows, FPS averages separate windows with timer readback disabled.

| Profile | Pose | Terrain / water chunks | GPU off | GPU default | Paired delta (ms) | FPS off / default |
|---|---|---:|---:|---:|---:|---:|
| Ultra | meadow | 1192 / 404 | 7.17 | 7.42 | +0.255 | 76.0 / 85.6 |
| Ultra | forest-sunset | 1252 / 404 | 7.77 | 8.13 | +0.370 | 60.1 / 58.6 |
| Balanced | meadow | 1156 / 372 | 6.47 | 6.67 | +0.200 | 70.8 / 68.0 |
| Balanced | forest-sunset | 1212 / 400 | 7.05 | 7.30 | +0.250 | 59.3 / 61.0 |
| Performance | meadow | 1288 / 352 | 6.67 | 6.64 | -0.035 | 59.1 / 58.1 |
| Performance | forest-sunset | 1152 / 372 | 7.75 | 7.76 | +0.015 | 49.9 / 46.8 |

At Ultra the two paired deltas were +0.255 and +0.370 ms. The named lighting passes accounted for 0.24 and 0.29 ms. Both ground poses meet the 2–3 ms Ultra target on this machine. The paired total also includes the material attachments and their writes. Performance provides a control with the same rendering path in all four windows. Its independently booted samples differ by up to 1.04 ms despite zero named lighting work. The CPU-limited sustained FPS windows also vary, particularly the first Ultra meadow window.

Per-pass values below average the two default windows on the pinned geometry. Each label includes work in both the world and any active foreground layer. GPU timer boundaries can attribute a preceding pass’s tail to the next pass.

| Profile | Pose | First depth/radiance mip | Remaining mips | GI + SSR trace | Reprojection | Full-res composite | Named passes total (ms) |
|---|---|---:|---:|---:|---:|---:|---:|
| Ultra | meadow | 0.023 | 0.019 | 0.139 | 0.019 | 0.035 | 0.235 |
| Ultra | forest-sunset | 0.024 | 0.019 | 0.185 | 0.021 | 0.039 | 0.288 |
| Balanced | meadow | 0.023 | 0.019 | 0.072 | 0.015 | 0.031 | 0.160 |
| Balanced | forest-sunset | 0.024 | 0.019 | 0.095 | 0.015 | 0.040 | 0.193 |
| Performance | meadow | 0.000 | 0.000 | 0.000 | 0.000 | 0.000 | 0.000 |
| Performance | forest-sunset | 0.000 | 0.000 | 0.000 | 0.000 | 0.000 | 0.000 |

The clock logs are sampled every six seconds. Active samples (GPU utilization ≥15%, memory above 810 MHz) covered P0 (180), P2 (15), P4 (154), memory 9001–14001 MHz and board power 26–200 W. Dynamic clocks varied within the run.

Ultra — [original](ssr-gi/perf/final-ultra-original.json) · [off](ssr-gi/perf/final-ultra-off.json) · [default](ssr-gi/perf/final-ultra-default.json) · [original clocks](ssr-gi/perf/final-ultra-original-clocks.csv) · [off clocks](ssr-gi/perf/final-ultra-off-clocks.csv) · [default clocks](ssr-gi/perf/final-ultra-default-clocks.csv).
Balanced — [original](ssr-gi/perf/final-balanced-original.json) · [off](ssr-gi/perf/final-balanced-off.json) · [default](ssr-gi/perf/final-balanced-default.json) · [original clocks](ssr-gi/perf/final-balanced-original-clocks.csv) · [off clocks](ssr-gi/perf/final-balanced-off-clocks.csv) · [default clocks](ssr-gi/perf/final-balanced-default-clocks.csv).
Performance — [original](ssr-gi/perf/final-performance-original.json) · [off](ssr-gi/perf/final-performance-off.json) · [default](ssr-gi/perf/final-performance-default.json) · [original clocks](ssr-gi/perf/final-performance-original-clocks.csv) · [off clocks](ssr-gi/perf/final-performance-off-clocks.csv) · [default clocks](ssr-gi/perf/final-performance-default-clocks.csv).

The step-1 original-build readings below were **measured in low-power state, to be re-run at full power**. The daytime original column above supplies that repeat. The night values used P5 with 810 MHz memory.

| Original build at P5 | Meadow GPU ms | Sunset GPU ms |
|---|---:|---:|
| [Ultra](ssr-gi/perf/before-ultra.json) | 26.62 | 35.78 |
| [Balanced](ssr-gi/perf/before-balanced.json) | 21.09 | 22.87 |
| [Performance](ssr-gi/perf/before-performance.json) | 21.31 | 24.11 |

## Verification

All changed JavaScript files passed `node --check`. The final `npm test` completed and the material and transport fixtures passed with no GPU validation error. Earlier steps have their own committed check results. [Node suite](ssr-gi/validation/node-final.log) · [Material readback](ssr-gi/validation/material-overlay.log) · [Transport readback](ssr-gi/validation/transport-final.log)

The synthetic red donor produced 0.170 diffuse red and 0.387 specular red. Marking only the donor reactive or composited removed its red energy from both terms. The matte receiver and missed ray retained zero local specular. A cut and a disocclusion removed the red history. For the additive sprite, the receiver depth and all eight packed material bytes matched the uncovered pixel, while its reactive mask rose to 108/255.

| Final check | Result |
|---|---|
| [npm run test:smoke](ssr-gi/validation/smoke.log) | Passed (exit 0) |
| [npm run test:full](ssr-gi/validation/full.log) | Passed (exit 0) |
| [npm run test:webgpu](ssr-gi/validation/webgpu.log) | Passed (exit 0) |
| [Full WebGPU visual audit](ssr-gi/validation/audit.log) | Passed (exit 0) |

The game material parity harness boots with post-processing disabled. These runs compare raw WebGL and WGSL shading with the new passes inactive. Each row links to its per-case pixel thresholds and diagnostic output.

| Material family | Cases passed | Result |
|---|---:|---|
| [terrain](ssr-gi/validation/parity-terrain.log) | 4 | Passed |
| [ocean](ssr-gi/validation/parity-ocean.log) | 4 | Passed |
| [scatter](ssr-gi/validation/parity-scatter.log) | 3 | Passed |
| [farflora](ssr-gi/validation/parity-farflora.log) | 4 | Passed |
| [ship-surface](ssr-gi/validation/parity-ship-surface.log) | 4 | Passed |
| [ship-glass](ssr-gi/validation/parity-ship-glass.log) | 3 | Passed |
| [furniture](ssr-gi/validation/parity-furniture.log) | 4 | Passed |
| [furniture-leaf](ssr-gi/validation/parity-furniture-leaf.log) | 1 | Passed |
| [robots](ssr-gi/validation/parity-robots.log) | 3 | Passed |
| [k9-body](ssr-gi/validation/parity-k9-body.log) | 8 | Passed |
| [artificial-sites](ssr-gi/validation/parity-artificial-sites.log) | 6 | Passed |
| [plain-materials](ssr-gi/validation/parity-plain-materials.log) | 10 | 8 passed on the first run, 2 passed after fixing fixture placement. [Focused recheck](ssr-gi/validation/followup-plain-final.log) |
| [surface-material](ssr-gi/validation/parity-surface-material.log) | 7 | Passed |
| [skydive-rig](ssr-gi/validation/parity-skydive-rig.log) | 3 | Passed |
| [viewmodel](ssr-gi/validation/parity-viewmodel.log) | 10 | One muzzle-flash comparison exceeded tolerance, including on the standalone recheck. [Recheck](ssr-gi/validation/followup-flash-stock.log) Both WebGPU versions were pixel-identical under a shared input. [GPU replay](ssr-gi/validation/followup-flash.log) |
| [foreground-matte](ssr-gi/validation/parity-foreground-matte.log) | 1 | Passed |
| [foreground-camera](ssr-gi/validation/parity-foreground-camera.log) | 1 | Passed |
| [weapons-engine](ssr-gi/validation/parity-weapons-engine.log) | 9 | Passed |
| [destructible-glass](ssr-gi/validation/parity-destructible-glass.log) | 5 | Passed |
| [sprites](ssr-gi/validation/parity-sprites.log) | 3 | Passed |
| [point-sprite](ssr-gi/validation/parity-point-sprite.log) | 5 | Passed |

In a separate replay of a single WebGL reference for the kit muzzle flash, both versions passed the reference threshold. The two WebGPU outputs agreed exactly across all 921,600 channel values. In the stock D3D11 reference test the original and current builds failed with the same per-channel errors, including 0.1503 mean red error. The cause of the variation in the reference captures is unresolved. [Shared muzzle-flash replay](ssr-gi/validation/followup-flash.log) · [Original stock comparison](ssr-gi/validation/followup-original-flash.log).
The same fixture requested ANGLE OpenGL and timed out waiting 180 seconds for WebGL to boot, before a comparison could be made. [OpenGL reference run](ssr-gi/validation/followup-flash-opengl.log).

The initial plain-material run exceeded tolerance on overlapped labels and FX decals. The original build also failed the decal case. With the same WebGL input, both builds passed labels and the current build passed decals. The fixture now separates the transparent label planes in depth and generates the same seeded six-decal buffer in camp-local coordinates for both renderers. The comparison still checks the real materials, atlas, per-vertex alpha and the original pixel thresholds. [Original labels](ssr-gi/validation/followup-original-labels.log) · [Original decals](ssr-gi/validation/followup-original-fx-decals.log) · [Shared input](ssr-gi/validation/followup-shared-input.log) · [Fixture Node tests](ssr-gi/validation/followup-fixture-node.log).

Per-step records — [baseline](ssr-gi/step1-node.log) · [material attachments](ssr-gi/step2-gpu.log) · [diffuse transport](ssr-gi/step3-gpu.log) · [reflection trace](ssr-gi/step4-gpu.log) · [fill rebalance](ssr-gi/step5-gpu.log) · [quality profiles](ssr-gi/step6-profile.log) · [checkpoint](ssr-gi/step7-gpu.log).

### Visual audit

The audit reported 78 camera captures and 0 errors. [Per-camera state and diagnostics](ssr-gi/audit/report-all.json).

[Home planet, day to night](ssr-gi/audit/sheet-A.jpg) · [Other home-system bodies](ssr-gi/audit/sheet-B.jpg) · [Foreign system C](ssr-gi/audit/sheet-C.jpg) · [Foreign system D](ssr-gi/audit/sheet-D.jpg) · [Black hole](ssr-gi/audit/sheet-E.jpg) · [Star map](ssr-gi/audit/sheet-F.jpg)

The six sheets cover 78 distinct camera poses. The home sequence preserves the transition from blue atmospheric haze to individual trees and a shaded hull. The close grass still shows repeating bands. The cameras labelled A23 and A24 actually frame woodland near ground level. The ice-world cloud shelf is well defined, and the lava and desert landings keep their distinct colour casts, although the parked ship appears high above parts of the sloped landing sites. The toxic ground view retains separate red foliage, green soil and a readable weapon silhouette. The ringed ice giant, black hole and star map remain legible through their respective views.

Nineteen cameras reached the audit’s 60-second streaming wait limit before capture. Their final images and recorded terrain counts are included. The audit resumed after C-lush-orbit, retaining its earlier images and recreating the foreign system and cockpit view before continuing. No camera reported a hidden material or shader error. This broad audit complements the matched before/after runs above.

## In-game review

- Walk from the sunlit home meadow to the shaded side of a trunk. Look along the lower bark and under the parked ship. The trunk receives coloured irradiance, but its source albedo and the final exposure keep the darkest grooves hard to read.
- Board HALCYON and pan across the central aisle toward the door. Observe how the reflected cabinet and light shapes break up near the right edge. Off-screen geometry relies on the baked cabin lighting and material probes. The sharpest edges still reveal that transition.
- Sway the PAC-9 through the grass horizon, then fly a bank over the forest. The gun and cockpit use independent projection and history. Watch for edge trails on the sight and intermittent highlights along the wing.
- Rain highlights the existing hull materials. Soil and vegetation retain their authored roughness. The wet ground has little mirror response in this fixture. At night, check the hatch lettering and the reach of the ramp lamp.
- The forest canopy, grass repetition and dusty camp contact shadows still limit the target cinematic look. Long views are dominated by existing atmosphere and sky.
