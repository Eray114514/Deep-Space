# Third-party notices

## Original Soundtrack & Ship Radio

The packaged score under `assets/audio/` (45 scene MP3 tracks) combines
28 tracks generated with **Google DeepMind Lyria 3.5** (via Google Flow Music),
1 **Lyria** flight-deck cue, 1 reserved station cue, and 15 earlier tracks
generated with **Suno v6 mini**, bundled for non-commercial use with this
project. In addition, `assets/audio/radio/` contains 18 vocal MP3 tracks for the
onboard ship radio (8 generated with **Lyria 3.5** and 18 generated with
**Lyria 4**). The in-game bindings are documented in `src/music.js` (`TRACK_DEFS`)
and `src/radio.js` (`RADIO_TRACKS`).

| File | Generator | Title | Scene / Pool |
| --- | --- | --- | --- |
| `hero-theme.mp3` | Lyria 3.5 | 主菜单序曲 · 深空远征 | Hero title screen & launch pull-back (`hero`) |
| `starmap.mp3` | Lyria 3.5 | 银河星图 · 测绘静域 | Star map & route confirmation pool (`starmap`) |
| `starmap-classic.mp3` | Suno v6 mini | 星图（经典版） | Star map & route confirmation pool (`starmap`) |
| `orbital-shipyard.mp3` | Lyria | Orbital Shipyard (Night Shift) | Tianque flight deck (`flight-deck`) |
| `deep-space-station.mp3` | User / Reserved | Deep Space Station | Reserved station habitat (`reserved:station-habitat`) |
| `deep-space-1.mp3` | Lyria 3.5 | 深空巡航 I · 银盘微光 | Deep space cruise pool (`cruise`) |
| `deep-space-1-classic.mp3` | Suno v6 mini | 深空巡航 1（经典版） | Deep space cruise pool (`cruise`) |
| `starfall-atrium.mp3` | Lyria 3.5 | 深空巡航 II · 星落中庭 | Deep space cruise pool (`cruise`) |
| `starfall-atrium-classic.mp3` | Suno v6 mini | Starfall Atrium（经典版） | Deep space cruise pool (`cruise`) |
| `stellar-transition.mp3` | Lyria 3.5 | 深空巡航 III · 双星日冕 | Deep space cruise pool (`cruise`) |
| `deep-space-4.mp3` | Lyria 3.5 | 深空巡航 IV · 远星孤航 | Deep space cruise pool (`cruise`) |
| `cosmic-horizon.mp3` | Lyria 3.5 | 深空巡航 V · 宇宙地平线 | Deep space cruise pool (`cruise`) |
| `interstellar-flight.mp3` | Suno v6 mini | 星际飞行 · 超空间跃迁 | Cross-system warp conduit (`warp`) |
| `rift-passage.mp3` | Lyria 3.5 | 弦界航道 · 裂隙凝视 | Dimensional rift portal pool (`rift`) |
| `rift-passage-classic.mp3` | Suno v6 mini | 弦界航道（经典版） | Dimensional rift portal pool (`rift`) |
| `black-hole.mp3` | Lyria 3.5 | 黑洞观测 · 事件视界 | Black-hole accretion vicinity pool (`blackhole`) |
| `black-hole-classic.mp3` | Suno v6 mini | 黑洞观测（经典版） | Black-hole accretion vicinity pool (`blackhole`) |
| `gas-giant-dive.mp3` | Lyria 3.5 | 巨星云渊 · 高压风切 | Gas/ice giant storm cloud dive (`gas-giant-dive`) |
| `halo-skydive.mp3` | Lyria 3.5 | 高空跳伞 · 穿云自由落体 | High-altitude skydive & canopy glide (`skydive`) |
| `lush-planet.mp3` | Lyria 3.5 | 繁茂行星 · 初生原野 | Lush planet daytime (`planet:lush`) |
| `lush-night.mp3` | Lyria 3.5 | 繁茂星夜 · 双月微风 | Habitable planet night (`planet:lush:night`) |
| `ocean-planet.mp3` | Lyria 3.5 | 海洋行星 · 无垠风暴洋 | Ocean planet daytime (`planet:ocean`) |
| `abyssal-dive.mp3` | Lyria 3.5 | 深海潜行 · 幽光海床 | Underwater / seabed exploration (`underwater`) |
| `alpine-summit.mp3` | Lyria 3.5 | 高山雪顶 · 云端雪线 | Habitable snow biome pool (`alpine`) |
| `alpine-summit-classic.mp3` | Suno v6 mini | 高山雪顶（经典版） | Habitable snow biome pool (`alpine`) |
| `ice-planet.mp3` | Lyria 3.5 | 冰封行星 · 极寒晶原 | Ice planet pool (`planet:ice`) |
| `ice-planet-classic.mp3` | Suno v6 mini | 冰封行星（经典版） | Ice planet pool (`planet:ice`) |
| `toxic-planet.mp3` | Lyria 3.5 | 剧毒行星 · 孢子酸雾 | Toxic planet pool (`planet:toxic`) |
| `toxic-planet-classic.mp3` | Suno v6 mini | 剧毒行星（经典版） | Toxic planet pool (`planet:toxic`) |
| `lava-planet.mp3` | Lyria 3.5 | 火山行星 · 熔岩裂谷 | Lava planet (`planet:lava`) |
| `desert-planet.mp3` | Lyria 3.5 | 荒漠行星 · 赤沙远风 | Desert planet pool (`planet:desert`) |
| `desert-planet-classic.mp3` | Suno v6 mini | 荒漠行星（经典版） | Desert planet pool (`planet:desert`) |
| `barren-planet.mp3` | Lyria 3.5 | 荒芜行星 · 寂静月壤 | Barren planet pool (`planet:barren`) |
| `barren-planet-classic.mp3` | Suno v6 mini | 荒芜行星（经典版） | Barren planet pool (`planet:barren`) |
| `exotic-planet.mp3` | Suno v6 mini | 异相行星（经典版） | Exotic planet (`planet:exotic`) |
| `floating-city.mp3` | Lyria 3.5 | 云海浮城 · 天穹气凝胶港 | Aerostat floating habitat (`planet:artificialHabitat`) |
| `frontier-metropolis.mp3` | Lyria 3.5 | 边疆星港 · 核心都市与机库 | Core metropolis pool (`metropolis`), outposts & orbital stations |
| `cyber-metropolis-entry.mp3` | Suno v6 mini | 初入赛博夜城 · 都市进近 | Core metropolis pool (`metropolis`) |
| `surface-combat.mp3` | Lyria 3.5 | 地表交战 · 猎犬围猎 | Active surface robot skirmish (`combat:surface`) |
| `elegy-conflict.mp3` | Suno v6 mini | 古典弦钢冲突曲（预留） | Reserved dramatic/classical conflict (`reserved:elegy-combat`) |
| `space-combat.mp3` | Lyria 3.5 | 太空交战 · 轨道拦截（预留） | Reserved orbital dogfight (`reserved:space-combat`) |
| `space-race.mp3` | Lyria 3.5 | 极速掠地 · 超低空音障（预留） | Reserved racing & high-velocity flight (`reserved:race`) |
| `space-race-classic.mp3` | Suno v6 mini | 太空竞速（经典版预留） | Reserved racing & high-velocity flight (`reserved:race`) |
| `hyperdrive-conduit.mp3` | Lyria 3.5 | 超光速走廊（竞速机动预留） | Reserved racing & high-velocity flight (`reserved:race`) |
| `anomalous-geometry.mp3` | Lyria 3.5 | 非欧几何（科幻机动预留） | Reserved racing & high-velocity flight (`reserved:race`) |
| `radio/one-more-drink-before-the-jump.mp3` | Lyria 3.5 | One More Drink Before The Jump | Ship Radio CH 01 (`101.3 MHz`) |
| `radio/freighter-mindset.mp3` | Lyria 3.5 | Freighter Mindset | Ship Radio CH 02 (`103.5 MHz`) |
| `radio/solar-waves.mp3` | Lyria 3.5 | Solar Waves | Ship Radio CH 03 (`104.7 MHz`) |
| `radio/static-drift.mp3` | Lyria 3.5 | Static Drift | Ship Radio CH 04 (`106.1 MHz`) |
| `radio/moving-on.mp3` | Lyria 3.5 | Moving On | Ship Radio CH 05 (`107.3 MHz`) |
| `radio/unchanging-scenery.mp3` | Lyria 3.5 | Unchanging Scenery | Ship Radio CH 06 (`108.9 MHz`) |
| `radio/cold-habit.mp3` | Lyria 3.5 | Cold Habit | Ship Radio CH 07 (`110.5 MHz`) |
| `radio/the-smallest-bag.mp3` | Lyria 3.5 | The Smallest Bag | Ship Radio CH 08 (`112.1 MHz`) |
| `radio/leaving-quietly.mp3` | Lyria 4 | Leaving Quietly | Ship Radio CH 09 (`113.5 MHz`) |
| `radio/space-shoreline.mp3` | Lyria 4 | Space Shoreline | Ship Radio CH 10 (`114.9 MHz`) |
| `radio/fading-light.mp3` | Lyria 4 | Fading Light | Ship Radio CH 11 (`116.3 MHz`) |
| `radio/hollow-rotation.mp3` | Lyria 4 | Hollow Rotation | Ship Radio CH 12 (`117.7 MHz`) |
| `radio/black-shape.mp3` | Lyria 4 | Black Shape | Ship Radio CH 13 (`119.1 MHz`) |
| `radio/mother-tongue.mp3` | Lyria 4 | Mother Tongue | Ship Radio CH 14 (`120.5 MHz`) |
| `radio/wild-intruder.mp3` | Lyria 4 | Wild Intruder | Ship Radio CH 15 (`121.9 MHz`) |
| `radio/dream-recipe.mp3` | Lyria 4 | Dream Recipe | Ship Radio CH 16 (`123.3 MHz`) |
| `radio/mint-man.mp3` | Lyria 4 | Mint Man | Ship Radio CH 17 (`124.7 MHz`) |
| `radio/glass-clockwork.mp3` | Lyria 4 | Glass Clockwork | Ship Radio CH 18 (`126.1 MHz`) |
| `radio/glass-clock.mp3` | Lyria 4 | Glass Clock | Ship Radio CH 19 (`127.5 MHz`) |
| `radio/glass-clock-alt.mp3` | Lyria 4 | Glass Clock (Alt. Version) | Ship Radio CH 20 (`128.9 MHz`) |
| `radio/door-with-ten-fingers.mp3` | Lyria 4 | Door With Ten Fingers | Ship Radio CH 21 (`130.3 MHz`) |
| `radio/geometric-shadows.mp3` | Lyria 4 | Geometric Shadows | Ship Radio CH 22 (`131.7 MHz`) |
| `radio/still-pendulum.mp3` | Lyria 4 | Still Pendulum | Ship Radio CH 23 (`133.1 MHz`) |
| `radio/desert-mirage.mp3` | Lyria 4 | Desert Mirage | Ship Radio CH 24 (`134.5 MHz`) |
| `radio/first-snow.mp3` | Lyria 4 | First Snow | Ship Radio CH 25 (`135.9 MHz`) |
| `radio/winter-melting.mp3` | Lyria 4 | Winter Melting | Ship Radio CH 26 (`137.3 MHz`) |

Tracks are streamed lazily via HTML `<audio preload="none">` elements routed
through the shared `AudioContext` (provided by `FlightAudio`). The full
soundtrack is never fetched at load time; each track is requested on first cue
and then cached by the browser via the immutable `Cache-Control` header on
`/assets/`.

**Fork / redistribution notice:** AI-generated music copyright status varies by
jurisdiction and service terms. These tracks are NOT covered by this repository's license. Anyone
forking or redistributing this repository must obtain their own authorization
for commercial use, or replace the tracks under `assets/audio/` with their own
royalty-free / CC0 audio. The game runs normally with the directory removed
(audio load failures are swallowed silently by `src/music.js`).

## Code from other projects

What of other people's code is in here, and how much of it is left as it was.
Unless a row says otherwise it is under the MIT License, whose text follows.

**Used as it is**

| Project | Copyright | What for |
| --- | --- | --- |
| [Three.js](https://github.com/mrdoob/three.js) | (c) 2010-2026 Three.js Authors | The 3D library, in `vendor/`, with the loaders the build adds |
| [meshoptimizer](https://github.com/zeux/meshoptimizer) | (c) 2016-2026 Arseny Kapoulkine | Its decoder comes with Three.js and unpacks the models |
| [Basis Universal](https://github.com/BinomialLLC/basis_universal) | (c) Binomial LLC, Apache License 2.0 | Its transcoder, `assets/vendor/basis/`, unpacks textures (`LICENSE` beside it) |

**Translated to this game's renderer**

| Project | Copyright | What was done with it |
| --- | --- | --- |
| [FidelityFX SDK](https://github.com/GPUOpen-LibrariesAndSDKs/FidelityFX-SDK) | (c) 2026 Advanced Micro Devices, Inc. | FSR upscaling, `src/webgpu/post/fsr/`: AMD's shaders rewritten in WGSL and regrouped into fewer passes (`LICENSE-FSR.txt`) |
| [SMAA](https://github.com/iryoku/smaa) | (c) 2013 Jorge Jimenez, Jose I. Echevarria, Belen Masia, Fernando Navarro, Diego Gutierrez | Edge smoothing, `src/webgpu/post/smaa/`: Three.js's version rewritten in WGSL, with its lookup textures unchanged |
| [Three.js](https://github.com/mrdoob/three.js) | as above | Its standard lighting, `src/webgpu/world/standard-wgsl.js` and `three-chunks-wgsl.js`: rewritten in WGSL, then extended |

**Started from, and changed since**

| Project | Copyright | What is left of it |
| --- | --- | --- |
| [Solstice](https://github.com/SamG-Coder/solstice) | (c) 2026 SamG-Coder | Grass (`src/vegetation/procgen/meadow.js`): the numbers of the first four breeds, the flower colours and the way a tuft fans out. The curve of a blade, the other breeds, the leaves seen close up and the levels of detail are this project's. Trees (`src/vegetation/procgen/`): the growers were written anew; from the first version there remain the step by which a shoot wanders, turns up and sags, the ridges of a root flare and some leaf colours. Bark (`src/vegetation/tree-atlas.js`): the painted oak, pine, birch, beech and fir, reworked as maps of brightness |
| [three-geospatial](https://github.com/takram-design-engineering/three-geospatial) | (c) 2024 Shota Matsuda | The function that rounds the top of a cloud and the way cover sets its threshold, a few lines of `src/cloud/production-shape.js` |
| [hextile-demo](https://github.com/mmikk/hextile-demo) | (c) 2022 mmikk | How three neighbouring cells share a point, a few lines of `src/webgpu/world/materials/terrain-wgsl.js` |
| [Hash without Sine](https://www.shadertoy.com/view/4djSRW) | (c) 2014 David Hoskins | One-line random functions in several shaders |

**Ideas only, no code**

Written here from what the papers and talks describe: light scattered more than
once in air (Hillaire), bloom and the colour of light in crevices (Jimenez),
textures laid without a repeat (Heitz and Neyret), how the sea reflects
(Bruneton), choppy waves (Tessendorf), simplex noise (Gustavson), ridges that
erode as they build (Inigo Quilez), and the spacing of a flock of geese (Maeng
and others).

Moss that stands as shoots over a bed of its own, ferns, climbers and air roots
on trunks and stones, and the joints and bloom of bamboo were written here after
seeing how [procedural-webgpu-vegitation](https://github.com/diffusionstudio/procedural-webgpu-vegitation)
(DIffusion Studio Inc., MIT) goes about them. None of its code is used.

The MIT License:

> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

## Recorded movement

How the explorer walks, runs, goes low and goes backwards
(`src/surface/explorer/stride-data.js`) is worked out from recordings of people.
Both were changed: put on another body, averaged into one stride and made to
repeat.

- Ahead and low: the MotionMatching gem of the
  [Open 3D Engine](https://github.com/o3de/o3de), (c) Contributors to the Open 3D
  Engine Project, Apache License 2.0 or MIT; used here under the MIT License above.
- Backwards: the [100STYLE](https://www.ianxmason.com/100style/) dataset by Ian
  Mason, under
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

## Typeface

Barlow and Barlow Semi Condensed, (c) 2017 The Barlow Project Authors, under the
SIL Open Font License 1.1 (`assets/fonts/OFL-Barlow.txt`).

## Quixel Megascans

Ground layers, plants, rocks and bark are Quixel Megascans assets obtained from
Fab under its Standard License. That licence does not allow redistributing the
assets on their own, so neither the downloads nor the bundles converted from
them are part of this repository: the game fetches them from its own asset host
(`https://dp-assets.eray.top`) and falls back to CC0 or procedural surfaces when
they are missing. Every asset's name and Fab listing are recorded beside its use:

- ground layers: `src/terrain-scan-manifest.js`
- plants: `src/plant-catalog.js`
- rocks: `src/rock-catalog.js`
- bark: `src/vegetation/bark-catalog.js`

## CC0 textures

Some surface and cabin textures are CC0 assets from Poly Haven and ambientCG;
each directory that ships them lists its sources in a `SOURCES.md`.
