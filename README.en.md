<h1 align="center">
  <a href="https://dp.eray.top">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset=".github/readme/hero.jpg">
      <source type="image/avif" srcset=".github/readme/hero.avif">
      <img src=".github/readme/hero.webp" width="100%" alt="Deep Space: one continuous descent from orbit to a planet's surface, with no loading screens">
    </picture>
  </a>
</h1>

<p align="center">
  <a href="https://dp.eray.top"><img alt="Play in your browser" src="https://img.shields.io/badge/▶_Play_now-dp.eray.top-7c3aed?style=for-the-badge"></a>
</p>

<p align="center">
  <a href="package.json"><img alt="Version" height="20" src="https://img.shields.io/github/package-json/v/Eray114514/Deep-Space?label=Version&color=536a7c"></a>
  <img alt="WebGPU · Three.js" height="20" src="https://img.shields.io/badge/WebGPU-Three.js-267494?logo=threedotjs">
  <a href="LICENSE"><img alt="License: MIT with attribution" height="20" src="https://img.shields.io/badge/License-MIT%20%2B%20attribution-536a7c"></a>
  <a href="https://github.com/Eray114514/Deep-Space/stargazers"><img alt="Stars" height="20" src="https://img.shields.io/github/stars/Eray114514/Deep-Space?style=flat&label=Stars&logo=github&color=c08532"></a>
</p>

<p align="center">
  <a href="README.md"><kbd>中</kbd>&nbsp;简体中文</a>
  &nbsp; · &nbsp;
  <kbd>EN</kbd>&nbsp;<strong>English</strong>
</p>

**Deep Space is a procedural universe that runs in your browser.** The galaxy holds 1,024 star systems, and every planet's terrain, oceans, clouds and forests grow from a seed. There are no loading screens between orbit and the grass: the planet you see from space is the one you can land on and walk across.

Leave Tianque Port in the HALCYON VII, drop through the clouds, skim the forest canopy and step out onto the grassland. Or open the star map and warp to another system. It runs in a web page, with nothing to install.

## Gallery

<table>
  <tr>
    <td width="50%"><img src=".github/readme/high.webp" alt="30 km up, the curve of the planet under the clouds"><br><sub>30 km up, the curve of the planet</sub></td>
    <td width="50%"><img src=".github/readme/clouds.webp" alt="6,000 m, cumulus at sunset"><br><sub>6,000 m, cumulus at sunset</sub></td>
  </tr>
  <tr>
    <td><img src=".github/readme/meadow.webp" alt="Grassland at dusk"><br><sub>Grassland at dusk, lit from behind</sub></td>
    <td><img src=".github/readme/forest.webp" alt="The edge of a wood"><br><sub>The edge of a wood: every world grows its own trees</sub></td>
  </tr>
  <tr>
    <td><img src=".github/readme/ship.webp" alt="The HALCYON VII over the forest"><br><sub>The HALCYON VII over the forest</sub></td>
    <td><img src=".github/readme/cockpit.webp" alt="The view from the cockpit"><br><sub>From the cockpit</sub></td>
  </tr>
</table>

<sub>Every image is the game's own renderer, captured on a local GPU by <code>node tools/readme-media.js</code>.</sub>

## What you can do

- **Fly from orbit to the ground.** The scroll wheel is your throttle and speed follows your altitude, from the whole planet down to the treetops with nothing to load.
- **Visit 1,024 star systems.** Eight kinds of rocky world (lush, ocean, desert, ice, volcanic, barren, toxic and anomalous), gas giants you can dive into, storms and all, and a black hole at the galactic core.
- **One sky.** Clouds, rain and wet ground come from one weather field; sunrise, sunset, haze and distant air come from one atmosphere.
- **Leave the ship.** Walk, swim, skydive from the cloud tops, or take a rifle for a stroll.
- **Chart a course.** Pick a destination on the two-level star map. Warp to another system, or lock on to a world or station in this one and press <kbd>G</kbd> to fly there.
- **Visit two orbital ports.** Leave Tianque Port above Rhea, fly between the construction arms of Zhenhai Dockyard above Curie and step out onto the deck at D04.
- **Take photos.** Press <kbd>P</kbd> to freeze the moment, frame it freely and grade the colour.

## Play

Open **[dp.eray.top](https://dp.eray.top)**. You need a browser with WebGPU; desktop Chrome or Edge with a dedicated GPU works best. In the pause menu you can leave quality on Auto or pick Performance, Balanced or Ultra.

> **Phones and tablets aren't supported yet.** The game hasn't been adapted for mobile: on a phone the page often reloads itself as soon as loading starts (the game needs several gigabytes of memory to boot), it is too demanding even when it gets in, and the interface isn't designed for small screens. Please play on a computer. If you can make it work well on mobile, [pull requests](CONTRIBUTING.md) are very welcome.

The interface is in Chinese for now.

### Your first minute

| Action | Keyboard and mouse |
| --- | --- |
| Steer / thrust and strafe | <kbd>Mouse</kbd> / <kbd>W</kbd> <kbd>A</kbd> <kbd>S</kbd> <kbd>D</kbd> |
| Throttle, from orbit to treetop | <kbd>Scroll</kbd> |
| Land automatically | <kbd>L</kbd> |
| Leave the seat, interact, sit down | <kbd>F</kbd> |
| Change view | <kbd>V</kbd> |
| Star map | <kbd>M</kbd> |
| Fly to the locked destination / drop out | <kbd>G</kbd> |
| Photo mode / hide interface | <kbd>P</kbd> / <kbd>H</kbd> |
| Pause menu | <kbd>Esc</kbd> |

You can rebind keys in the pause menu. Gamepads work too. The full list of controls is in the game.

**To reach Zhenhai Dockyard**, clear Tianque Port, press <kbd>M</kbd> and select **镇海船坞 D04** at the top right (or use the up and down arrows and press Enter). Then press <kbd>G</kbd> to set off. The autopilot stops 620 metres from the doors. Press <kbd>L</kbd> to dock. Select **天阙港 A01** for the return trip.

## Run it locally

### With an AI agent

Paste this into Claude Code, Codex or another AI coding agent:

```text
Clone https://github.com/Eray114514/Deep-Space, install its dependencies, run it locally and open the game in Chrome.
```

### By hand

You'll need [Git](https://git-scm.com/) and [Node.js](https://nodejs.org/) 18 or later.

```sh
git clone https://github.com/Eray114514/Deep-Space.git
cd Deep-Space
npm install
npm run dev
```

Then open <http://127.0.0.1:8000>. Scanned surface assets stream from a separate asset host, so a local copy still needs the internet. Without it the game switches to procedural materials instead of failing.

```sh
npm test            # Node-only contract checks
npm run test:smoke  # One headless browser boot: shaders, generation, rendering, input
npm run build       # Run the tests, then build a deployable dist/
```

## Under the hood

- **Every planet is a pair of pure functions.** Terrain LOD, the ground under your feet, the water, and where trees and rocks stand all sample the same `height` and `colorAt`. The mountain you saw from orbit is the one you climb, and if you leave and come back, the same rock is still there.
- **WebGPU only.** Terrain, vegetation, clouds, atmosphere and post-processing are hand-written WGSL pipelines, with vegetation culled and placed on the GPU.
- **Procedural shapes, scanned surfaces.** The shape of the universe and how it varies are procedural. Surfaces you can see clearly within a few metres (ground, plants, rocks and bark) are Quixel Megascans scans that the code places, blends and tints for each planet.
- **Precision at planetary scale.** Universe coordinates are float64, rendering is camera-relative, and a logarithmic depth buffer keeps millimetre precision on planets hundreds of kilometres across.
- **Deterministic.** One seed makes the whole galaxy, and the same seed always makes the same galaxy. Saves store only IDs and player state.

It's built on native ES modules and [Three.js](https://threejs.org/), with no build step during development.

## Contributing

All kinds of help are welcome:

- [Report a bug](https://github.com/Eray114514/Deep-Space/issues/new?template=bug.yml).
- [Suggest an idea](https://github.com/Eray114514/Deep-Space/issues/new?template=idea.yml).
- [Share a screenshot](https://github.com/Eray114514/Deep-Space/issues/new?template=shot.yml) you're proud of.
- Read the [contribution guide](CONTRIBUTING.md) and open a pull request.

## Star History

<a href="https://www.star-history.com/#Eray114514/Deep-Space&Date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=Eray114514/Deep-Space&type=Date&theme=dark">
    <img alt="Star History" src="https://api.star-history.com/svg?repos=Eray114514/Deep-Space&type=Date" width="100%">
  </picture>
</a>

## Credits and license

You may use, change and sell the code freely. The license is [MIT with an attribution requirement](LICENSE): if you publish a work or run a service that uses this code, say where it comes from and link to this repository, somewhere people can find it, such as your README, your documentation or an About page. This line will do:

```md
Based on [Deep Space](https://github.com/Eray114514/Deep-Space) by Eray114514
```

The following are not covered by it; see the [third-party notices](THIRD_PARTY_NOTICES.md):

- **Score and radio** (`assets/audio/`): generated with Google DeepMind Lyria and Suno, for non-commercial use only. If you fork for commercial use, replace them with your own or CC0 tracks. The game runs fine without this folder.
- **Quixel Megascans scans**: their licence forbids redistributing them on their own, so they aren't in this repository. A separate host, `dp-assets.eray.top`, serves them, and without them the game falls back to CC0 or procedural looks.
- **CC0 textures** come from [Poly Haven](https://polyhaven.com/) and [ambientCG](https://ambientcg.com/).
- **Open source code**: [Three.js](https://threejs.org/) and the libraries that come with it are used as they are; anti-aliasing and upscaling are ported from SMAA and AMD FSR; parts of the grass, the bark and, to a small extent, the trees were reworked from [Solstice](https://github.com/SamG-Coder/solstice). The notices say what is left of each and what was changed.
