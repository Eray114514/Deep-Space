# WebGPU indirect lighting and reflections

## Handoff

Stopped at the user's request. **Steps 1–6 are committed and self-tested. Step 7 is a working checkpoint.** Visual acceptance, the final performance comparison and release regression tests remain open. Resume from this checkout on `main`. Most captures live in the ignored `test-results/ssr-gi/` directory.

| Step | Commit | Result |
|---|---|---|
| 1 | `52e5bca` | Design, matched capture harness and three baseline quality profiles |
| 2 | `c06cc23` | Visible-fragment material outputs, foreground inputs and normal/roughness/metalness views |
| 3 | `46bc4d0` | Local diffuse gather, world-space fallback and temporal denoising |
| 4 | `5e081bc` | Hierarchical screen-space reflections and probe fallback |
| 5 | `a2b874e` | Rebalanced nearby diffuse fill for daylight, night and the cabin |
| 6 | `bb7ed3e` | Profile scaling and adaptive governor |
| 7 WIP | `fafba3f` | Version 0.42.0 checkpoint, rough reflection tuning, shot harness and GPU readback |

No source or version changes remain uncommitted. Ignored working evidence includes the local baseline snapshot, most scenario media and exploratory timings. All changed JavaScript passed `node --check`, and the handoff run of `npm test` exited 0. No full browser suite was started during wrap-up. [Node test log](ssr-gi/handoff-node.log)

**Step 7 code.** Version 0.42.0 includes a depth-aware radiance mip chain for rough reflections, spatial filtering before reprojection, reactive donor rejection, and a 220 ms transition fade. The shot harness corrects ship-facing cameras after changing astronomical time and waits for boarding range. The focused hardware test uses an odd-sized target. It measured a red-wall diffuse contribution of 0.170 and a glossy red reflection of 0.387. The fully reactive frame, disocclusion and ray miss each had zero residual red. [GPU readback](ssr-gi/step7-gpu.log)

**Capture inventory at stop.** All 14 original-build poses have a still, 24-frame clip, four-frame strip and pose JSON under `before/`. Only `after/meadow-noon` has the full set from the latest WIP. The `after/` folders for forest noon, forest sunset, hull, night and shipwalk are from **before the last filter and fade changes**. Fresh final captures are still needed for those five plus meadow sunset, parked exterior, held PAC-9, ADS, rain, low flight/bank, sun-facing cockpit and desert camp. Earlier diagnostic images exist for held, hull, rain and shipwalk. Refresh the diagnostics, including cockpit. Use the stills themselves for debug framing; the multi-view diagnostics mode does not rewrite an older pose JSON.

**Resume capture.** From the repository root, `node tools/indirect-light-shots.js after` records all poses. Append pose names to resume selectively. For diagnostics use `node tools/indirect-light-shots.js diagnostics hull shipwalk held rain cockpit`. The untracked `tmp/ssr-gi-437731e/` contains a copy of the original runtime with local junctions to shared assets. For a corrected baseline pose, copy the current shot script into that snapshot's tools directory and run it from the repository root, e.g. `node tmp/ssr-gi-437731e/tools/indirect-light-shots.js before rain`. The corrected night baseline was written; the rain clip predates the last camera fix. The resumed run found no active shot or benchmark process.

**Tuning left.** The first cabin result picked up the door and ceiling lamps on the floor, with broken patches on moderately rough panels and excess contrast near cabinetry. The final cone filter and probe mix target those artifacts. Inspect the new cabin clip before deciding whether to tune further. In the forest, the sky and canopy silhouette stayed consistent while the grass and shaded trunks changed subtly. Check grass-to-trunk and ground-to-hull colour transfer, highlight stability while banking, and ADS edges during sway. The night pilot frame pointed into the grass; the corrected ship-facing shot needs review. Compare matched frames, watch every motion sequence and write a judgment per scenario, including remaining gaps to the cinematic target.

**Checks still due at completion.**

1. Run `npm run test:smoke`, `npm run test:full` and `npm run test:webgpu` once each.
2. With both effects disabled, run the relevant `tools/webgpu-world/*-paritytest.js` material checks for terrain, ocean, scatter/far flora, ship surfaces/glass, furniture/leaf, robots/K9, artificial sites, standard/plain surfaces, skydive, viewmodel and weapons/foreground. The shared game parity harness already boots with `post=0`, which disables both additions. The standalone standard-material replay has no game post chain.
3. Run `node tools/perf-webgpu-bench.js --backend=webgpu --poses=meadow,forest-sunset --sustained --quality=<tier>` separately for ultra, balanced and performance, with other GPU jobs idle. Fill the before/after table from those results. `perf/exploratory.json` covers one earlier ultra meadow run and shared the GPU with captures. The final 2–3 ms budget remains unverified.
4. Run `node tools/visual-audit.js --renderer webgpu --out test-results/ssr-gi/audit`, inspect the sheets, and finish the deliverable with linked before/after media, diagnostic images, timings, regression results and playtest notes. Keep the completed per-step checks. Leave the universe lock and frozen rendering areas untouched.

## Design recorded before implementation

Baseline **437731e**, version 0.41.0. World materials evaluate the shadowed sun, ambient and hemisphere lights, PMREM diffuse/specular and cabin irradiance. GTAO darkens the combined HDR. The atmosphere and clouds then integrate along the camera ray, followed by lens and transit effects, the independently projected foreground, FSR, glare/bloom and the display transform.

- **Geometry inputs.** Extend the existing visible-fragment MRT variant with packed surface normals in view space, perceptual roughness, metallic fraction, receiver albedo and probe specular. Share the authored fragment calculation, alpha tests, texture samples and deformation. Reserve a coverage code for missing or unlit surfaces. Ocean retains its reflection and transmission model. Use the existing near/far reversed depth and current jittered projection.
- **Diffuse.** Use a limited-radius gather of visible radiance, weighted by receiver and emitter cosines, distance, occlusion and albedo, at reduced resolution. Use the existing world-space ground/sky hemisphere, baked cabin irradiance and material probes for missing directions. The baked and analytic terms follow the planet and ship when the camera turns. Allow incoming light through foreground windows. Cap high-energy donors to prevent sun discs and emissive pixels from flooding the frame.
- **Specular.** March a projected reflection ray through a max-reversed-depth hierarchy, refine at the finest level and check thickness and facing. Filter the hit radiance over a roughness- and distance-dependent footprint. Replace the corresponding fraction of the existing probe specular. Confidence fades at screen boundaries, for rough surfaces and grazing/uncertain intersections. Keep the ocean independent.
- **Placement.** Apply local transport to linear scene HDR before GTAO, atmosphere and clouds. Use the foreground camera projection and layer-local coverage for cockpit and weapon surfaces. Keep the sky and portal/warp imagery on their existing paths. Gate distant geometry by metric distance. Leave glare and exposure computation unchanged.
- **Denoising.** Reproject reduced-resolution local lighting before FSR, using per-material motion, prior/current jitter, reactive and composition masks, depth rejection and bounded history. Apply a depth- and normal-aware reconstruction at full internal resolution. Scope history to the camera/layer and invalidate it on cuts and resizing. This also supports the SMAA setting.
- **Budget.** Target half width/height on ultra, fewer taps and lower resolution on balanced, off on performance. Reuse the current draw and reduce the effect through the existing adaptive detail stages. Measure native GPU passes and whole-frame times separately.
- **Diagnostics.** URL switches `ssgi=0` and `ssr=0`, plus `lightdebug=normal|roughness|metalness|diffuse|reflection`. The latter two visualize local transport. Use matched real-game videos and frame strips for camera motion, silhouettes and highlights.

## Baseline measurements

Hardware WebGPU, 1600 × 900. Each profile ran the stock ground benchmark at stage zero with a separate sustained sample. The original build used 26.62/35.78 ms GPU on ultra, 21.09/22.87 ms on balanced, and 21.31/24.11 ms on performance (meadow/sunset). During sampling the RTX 5080 Laptop GPU was observed in P5 with memory at 810 MHz. The older shadow report used different operating conditions. The before videos use a separate snapshot of the original runtime with the same capture harness, frozen astronomical time and native FSR.
