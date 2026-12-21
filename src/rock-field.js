// Scanned rocks on the ground: stones in the grass, boulders alone and in
// fields, shelves of bedrock, crags on the hillsides, pebbles and rubble at
// their feet.
//
// Placement is a pure function of the planet and a cell of its surface, so a
// boulder is where it was when you come back. The meshes are the packages
// tools/import-megascans-rock.mjs writes (src/rock-catalog.js says where they
// come from). Missing rocks get an independent local mesh and contact map.
//
// Rocks are few next to grass, so they are placed on the CPU and drawn as
// ordinary instanced meshes with the standard material, one mesh for each
// rock at each level of detail. That works on both renderers.
import * as THREE from 'three';
import { loadSurfaceScan, prepareScans, scanManifest, withinLanding } from './surface-scan-library.js';
import { localRock, exposures, buildPrototype, BlockStream, disposeRockMaterial } from './rock-prototype.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { ROCKS_LOCAL, ROCKS_PUBLISHED } from './rock-catalog.js';
import { groveAt } from './vegetation/grove.js';
import { topAt } from './rock-surface.js';
import { webgpuPort } from './webgpu/registry.js';
import { buildRockCell } from './rock-placement.js';
import { rockSnapshot } from './rock-stream.js';
import { discover } from './vegetation/surface-cells.js';
import { excludedRoot, fieldFootprints } from './vegetation/plant-footprints.js';
import { publishScanBatch } from './vegetation/scan-batch.js';

// Which rocks a kind of world has. A world's rocks are of one country: grey
// granite under moss and lichen where it is green, sandstone in a desert,
// lava on a dead or burning world. `tint` is how far they take the colour of
// the world's own rock; `kin` how far they are drawn toward one another's.
const TEMPERATE = {
  cliff: ['coastal_cliff'],
  stone: ['lichened_forest_boulder', 'granite_rock', 'sharp_granite'], woodStone: ['lichened_forest_boulder', 'forest_cluster_rock'],
  shoreStone: ['beach_rock', 'granite_rock'], boulder: ['mossy_forest_boulder', 'tundra_boulder'],
  shore: ['nordic_beach_boulder'], ledge: ['beach_shelf'], outcrop: ['beach_crag'],
  snow: ['snowy_rocks', 'rocky_snow_pile'], pebbles: ['coast_pebbles'], rubble: ['limestone_rubble'], tint: 0, kin: 0.55,
  // a wood's dead: trunks where they fell, stumps and snags where they stood, branches everywhere
  log: ['mossy_log', 'fallen_trunk', 'uprooted_tree'], stump: ['mossy_stump'], snag: ['birch_snag'], stick: ['dead_branch'],
};
const SANDSTONE = {
  cliff: ['sandstone_cliff'],
  stone: ['canyon_sandstone_boulder', 'sandstone_boulder_a', 'sandstone_boulder_b'],
  boulder: ['sandstone_boulder_c', 'sandstone_boulder_a', 'sandstone_boulder_b'],
  ledge: ['desert_ledge', 'quarry_shelf'], outcrop: ['sandstone_butte', 'quarry_wall'],
  pebbles: ['coast_pebbles'], rubble: ['limestone_rubble'], tint: 0.6, kin: 0,
};
const VOLCANIC = {
  cliff: ['coastal_cliff'],
  stone: ['dolerite_rock_a', 'dolerite_rock_b', 'porous_lava_rock'], boulder: ['icelandic_boulder', 'tundra_boulder'],
  ledge: ['volcanic_rock_ledge', 'volcanic_slab'], outcrop: ['coastal_crag'], rubble: ['limestone_rubble'], tint: 0.8, kin: 0,
};
// stone is stone under any sky: a living world's vivid ground colours it only a little
const ALIEN = {
  stone: ['granite_rock', 'sharp_granite', 'dolerite_rock_b'], boulder: ['icelandic_boulder', 'tundra_boulder'],
  ledge: ['quarry_shelf'], outcrop: ['beach_crag'], pebbles: ['coast_pebbles'], rubble: ['limestone_rubble'], tint: 0.35, kin: 0.3,
};
const SETS = {
  lush: TEMPERATE, ocean: TEMPERATE, desert: SANDSTONE, barren: VOLCANIC, lava: { ...VOLCANIC, tint: 0.9 },
  // an ice world's rocks stand in snow
  ice: { ...VOLCANIC, stone: ['granite_rock', 'sharp_granite', 'dolerite_rock_b'],
    boulder: ['snowy_rocks', 'rocky_snow_pile', 'icelandic_boulder'], tint: 0.55 },
  toxic: ALIEN, exotic: ALIEN,
};
const ROLES = ['cliff', 'stone', 'woodStone', 'shoreStone', 'boulder', 'shore', 'ledge', 'outcrop', 'snow', 'pebbles', 'rubble',
  'log', 'stump', 'snag', 'stick'];
const WOOD = new Set(['log', 'stump', 'snag', 'stick']);
const TIERS = [
  { cell: 32, lanes: 6, radius: 340, batch: 48, salt: 0x51ed270b },
  { cell: 256, lanes: 2, radius: 3200, batch: 16, salt: 0x2f6b1d93 },
  { cell: 16, lanes: 3, radius: 110, batch: 40, salt: 0x6d2b79f5, litter: true },
];
// Stable detached blocks between individual stones and the sparse crags.
// The last tier owns separate seeds and is appended after the near tiers.
const EJECTA = { cell: 96, lanes: 4, radius: 1150, batch: 24, salt: 0x7f6a1539, blocks: true };
// The boulders of the first tier's own cells. A stone is lost to the eye at
// the edge of that tier; a boulder is still a dozen pixels tall there, and has
// to have been standing long before. It keeps to its cell, seed and place.
const BOULDERS = { ...TIERS[0], radius: 700, batch: 224, least: true };

export function rockTiers(reach, barren) {
  // the largest rock that is still as small as any should be when it appears
  const split = TIERS[0].radius * reach / SEEN;
  return [...TIERS, ...(barren ? [EJECTA] : []), BOULDERS].map((tier, i) => {
    const radius = tier.radius * reach;
    const regolith = barren && !tier.litter;
    const padding = tier.litter ? tier.cell : !regolith ? 0
      : tier.cell > 100 ? Math.min(480, radius * .15) : Math.min(160, radius * .46);
    return { ...tier, least: tier.least ? split : 0, most: i ? 0 : split, radius, regolith, padding, cells: new Map(), queue: [], centre: null,
      pending: new Map(), local: [], wanted: new Set() };
  });
}
const CAPACITY = { cliff: 384, stone: 2600, boulder: 1400, ledge: 500, outcrop: 360, snow: 500, scatter: 2400,
  log: 500, stump: 300, snag: 200, stick: 900 };
const CAPACITY_FAR = { outcrop: 640, boulder: 4096, ledge: 2048, snow: 1536 };
const SHOW_BELOW = 9000;
const BUILD_ORDER = [0, 1, 0, 3, 2, 0, 2, 3];
const BARREN_ORDER = [0, 1, 0, 3, 2, 4, 0, 2, 3, 4];
const SEEN = 300;       // a rock is drawn out to this many times its own size
const SEEN_FLAT = 110;  // and what lies flat on the ground less far
const STEP = 0.5;      // a walker steps up this much without jumping

const loader = new GLTFLoader();
const _v = new THREE.Vector3(), _w = new THREE.Vector3();
const _up = new THREE.Vector3(), _centre = new THREE.Vector3();
const _m = new THREE.Matrix4(), _s = new THREE.Vector3();
const _colour = new THREE.Color();
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Do not shorten any inward threshold. Hold the finer batch on small
// reversals, staggering its release with the existing placement lane.
const rockSteps = [12, 40, 110];
function rockLevel(rock, ratio) {
  const wanted = ratio < rockSteps[0] ? 0 : ratio < rockSteps[1] ? 1 : ratio < rockSteps[2] ? 2 : 3;
  const previous = rock.level;
  if (previous < wanted && ratio < rockSteps[previous] * (1.04 + .005 * rock.turn)) {
    const mesh = rock.asset.meshes[previous];
    if (mesh.count < mesh.instanceMatrix.count) return previous;
  }
  return wanted;
}

// Keep large silhouettes on the displayed terrain through a split,
// merge or morph. Static tiles cost only a stamp check. Smaller gravel
// keeps its staggered probes to bound work on a fast descent.
function rockLift(rock, lod, distance, cliff, turn) {
  const start = cliff ? 120 : 24;
  if (distance <= start) return 0;
  if (rock.reach >= 1 && !rock.asset.flat) {
    const hit = rock.hit ??= { track: true };
    const mesh = hit.node?.mesh;
    if (!mesh?.visible || hit.node.splitActive || mesh.geometry.id !== hit.geometryId ||
        mesh.geometry.attributes.aLodMorph?.version !== hit.version) {
      hit.node = null;
      const shown = lod?.renderedRadiusAt?.(rock.up, hit);
      if (shown != null) rock.lift = shown - rock.ground;
    }
  } else if (rock.turn === turn || rock.lift === null) {
    const shown = lod?.renderedRadiusAt?.(rock.up);
    rock.lift = shown != null ? shown - rock.ground : rock.lift ?? 0;
  }
  return (rock.lift ?? 0) * smooth(start, cliff ? 310 : 110, distance);
}

// How much of a rock is there: the share of its pixels drawn, by a screen
// dither, over the last stretch of the distance it is drawn to. It stands at
// its full size from the first of them. (It used to grow out of the ground
// instead, which anyone flying low could watch it do.)
// During a steep approach the camera can cross a small stone's entire
// fade band in one frame. Extend only the outer edge so the full
// distance and walk collision stay fixed. Limit extra subpixel debris.
export function rockPresence(distance, reach, flat, radius, padding = 0, regolith = false) {
  const rim = Math.min(radius, reach * (flat ? SEEN_FLAT : SEEN));
  const full = rim * 0.78;
  // On open regolith there is no canopy to hide a common draw radius.
  // Stagger the outer shoulder by physical size while keeping every
  // rock's full distance and the original minimum coverage.
  const tail = regolith && !flat ? Math.min(padding, reach * 110) : 0;
  const outer = Math.min(radius + padding, Math.max(rim + tail, full + Math.min(42, rim * 0.78)));
  return 1 - smooth(full, outer, distance);
}

function directory() {
  const choice = new URLSearchParams(globalThis.location?.search ?? '').get('rocks');
  if (choice === '0') return null;
  return globalThis.__NMS_DEV_SERVER__ && choice !== 'published' ? ROCKS_LOCAL : ROCKS_PUBLISHED;
}

const manifest = scanManifest('rocks', directory);

function rockSet(planet) {
  const g = planet.crust;
  if (g && planet.type === 'barren' && g.sediment > .46 && g.resistant < .64) return SANDSTONE;
  return SETS[planet.type];
}

function rockIds(set) {
  // During descent the large exposures are visible before the small stones.
  return [...new Set(['outcrop', 'ledge', 'cliff', 'boulder', ...ROLES].flatMap(role => set[role] || []))];
}

// Private per landing. The cached scan owns its geometry and textures, never
// the placement state or instance buffers of the planet currently using it.
function rockInfo(id, entry) {
  const { role, size, mean } = entry;
  const [sx, sy, sz] = size;
  return { id, role, about: { size }, meshes: null,
    reach: Math.hypot(sx, sy, sz) / 2, footprint: Math.max(sx, sz) / 2, longest: Math.max(sx, sy, sz),
    flat: role === 'scatter' || role === 'stick', wood: WOOD.has(role), mean: new THREE.Color(...mean) };
}

function loadRock(lib, id) {
  if (!lib.rocks[id]) return Promise.resolve(null);
  if (!lib.loaded.has(id)) {
    lib.loaded.set(id, loadSurfaceScan(loader, lib.base + lib.rocks[id].file).then((gltf) => {
      const levels = [];
      gltf.scene.traverse((node) => { if (node.isMesh) levels.push(node); });
      const material = levels[0].material;
      for (const map of [material.map, material.normalMap, material.roughnessMap]) if (map) map.anisotropy = 8;
      material.metalnessMap = null;
      material.metalness = 0;
      webgpuPort('standard-material')?.(material, true, { fade: true });
      const about = gltf.scene.userData;
      return { about, material, dryColor: material.color.clone(),
        dryRoughness: material.roughness, geometries: levels.map((mesh) => mesh.geometry) };
    }).catch(() => {
      lib.loaded.delete(id);
      return null;
    }));
  }
  return lib.loaded.get(id);
}

export class RockField {
  constructor({ reach = 1, streamBudgetMs = 1 } = {}) {
    this.reach = reach;
    this.streamBudgetMs = streamBudgetMs;
    this.planet = null;
    this.assets = [];            // loaded rocks of this planet's set
    this.decoded = [];
    this.blocks = new BlockStream(this.decoded);
    this.pendingScans = 0;
    this.meshes = [];
    this.tiers = rockTiers(reach, false);
    this.origin = new THREE.Vector3();
    this.assigned = new THREE.Vector3(Infinity, 0, 0);
    this.close = [];
    this.cliffs = [];
    this.groundContacts = [];
    this.contactRevision = 0;
    this.dirty = false;
    this.token = 0;
    this.count = 0;
    this.turn = 0;
    this.assignedAt = 0;
    this.previousUp = new THREE.Vector3();
    this.drift = new THREE.Vector3();
    this.previousAt = null;
    this.buildTurn = 0;
    // { planet, at, radius, amount }: ground a ship has set down on. What stood there is under it.
    this.clearing = null;
  }

  // Start the optional downloads on approach. Publication, instances
  // and collision remain owned by setPlanet, including on a reversal.
  prepareApproach(planet) {
    prepareScans(this, rockSet(planet), manifest, rockIds, loadRock);
  }

  setPlanet(planet) {
    this.clear();
    this.planet = planet;
    const set = planet && rockSet(planet);
    if (!set) return;
    this.set = set;
    this.tiers = rockTiers(this.reach, planet.type === 'barren');
    const token = ++this.token;
    if (!directory()) return;
    const natural = this.startBlocks();
    withinLanding(manifest(), 950).then(lib => {
      if (token !== this.token || this.planet !== planet) return;
      this.beginScans(lib ?? { rocks: {} }, (library, id) => withinLanding(loadRock(library, id), 2200), natural);
    });
  }

  // Generate the local stone in parallel with manifest I/O. Never make
  // placement depend on which source wins the race.
  startBlocks() {
    const { crust } = this.planet;
    const bedded = this.set === SANDSTONE || (this.set !== VOLCANIC && !crust?.molten
      && crust?.sediment > .42 && crust?.resistant < .7);
    return exposures(this.planet, bedded).map(entry => {
      const block = rockInfo(entry.id, entry);
      this.pendingScans++;
      this.blocks.enqueue(block, bedded);
      return block;
    });
  }

  async beginScans(lib, load, natural = []) {
    const { token, planet, set } = this;
    const ids = rockIds(set);
    const bedded = natural[0]?.bedded ?? set === SANDSTONE;
    const byId = new Map(natural.map(block => [block.id, block]));
    // Older asset sites only published file and role. Keep those playable
    // while the game and asset site update independently. Reuse the same
    // cached promises, and don't mutate a shared manifest on a failed load.
    const entries = { ...lib.rocks };
    const legacy = ids.filter(id => entries[id] && (!entries[id].size || !entries[id].mean));
    if (legacy.length) {
      await Promise.all(legacy.map(async id => {
        const scan = await load(lib, id);
        if (scan) entries[id] = { ...entries[id], size: scan.about.size, mean: scan.about.mean };
      }));
      if (token !== this.token) return;
    }
    // The manifest and the GLB come from the same export. Fix the role
    // arrays before decoding, so slow or unavailable assets cannot move
    // other stones or change the ground beneath the player's feet.
    for (const id of ids) {
      const prototype = localRock(id);
      const entry = entries[id]?.size && entries[id].mean ? entries[id] : prototype;
      if (!entry?.size || !entry.mean) continue;
      const asset = rockInfo(id, entry);
      byId.set(id, asset);
      this.pendingScans++;
      const deliver = scan => {
        if (token !== this.token) return;
        if (scan) this.decoded.push(Object.assign(asset, scan));
        else if (prototype) this.blocks.enqueue(asset, bedded);
        else {
          this.pendingScans--;
          if (!this.pendingScans) this.blocks.close();
        }
      };
      if (entry === prototype) deliver(null);
      else load(lib, id).then(deliver, () => deliver(null));
    }
    if (!byId.size) return;
    this.roles = {};
    for (const role of ROLES) {
      this.roles[role] = (set[role] || []).map((id) => byId.get(id)).filter(Boolean);
    }
    for (const asset of natural) this.roles[asset.role].push(asset);
    if (!this.roles.shore.length) this.roles.shore = this.roles.boulder;
    if (!this.roles.woodStone.length) this.roles.woodStone = this.roles.stone;
    if (!this.roles.shoreStone.length) this.roles.shoreStone = this.roles.stone;
    // the smallest stones are the same stones, a hand or two across
    this.roles.cobble = this.roles.stone.filter((asset) => asset.longest < 1.6);
    this.tint = new Map();
    const rock = planet.pal?.rock;
    const luma = (c) => Math.max(1e-3, 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b);
    // the colour the set's rocks have between them, each counted alike, and how light they are
    const kin = new THREE.Color(0, 0, 0);
    const bare = [...byId.values()].filter((asset) => asset.role !== 'snow' && !asset.wood);
    let light = 0;
    for (const asset of bare) {
      const l = luma(asset.mean);
      kin.r += asset.mean.r / l; kin.g += asset.mean.g / l; kin.b += asset.mean.b / l;
      light += Math.log(l);
    }
    kin.multiplyScalar(1 / Math.max(1, bare.length));
    light = Math.exp(light / Math.max(1, bare.length));
    for (const asset of byId.values()) {
      const tint = new THREE.Color(1, 1, 1);
      const have = luma(asset.mean);
      if (asset.role === 'snow') {
        // snow is snow on any world
      } else if (asset.wood) {
        // rotting wood is dark in a scan and darker in a wood's shade: a little of the way up
        tint.multiplyScalar(1 + (Math.min(1.9, Math.max(1, 0.1 / have)) - 1) * 0.6);
      } else if (set.tint > 0 && rock) {
        // A world's own stone: its hue in full, its brightness part of the way.
        const want = luma(rock);
        // Dust on exposed regolith lifts dark basalt toward the local
        // rock, preserving the scan's own variation and shadow response.
        const limit = planet.type === 'barren' ? 4.2 : 1.7;
        const level = 1 + (Math.min(limit, Math.max(0.45, want / have)) - 1) * 0.7;
        const hue = (k) => Math.min(1.7, Math.max(0.55, rock[k] / want / (asset.mean[k] / have)));
        tint.setRGB(hue('r'), hue('g'), hue('b'))
          .multiplyScalar(level).lerp(_colour.setRGB(1, 1, 1), 1 - set.tint);
      } else {
        // Rocks of one country are of one stone: each is drawn toward the colour
        // they share, and what they have shed, being the same stone, further.
        const near = Math.min(1, (set.kin ?? 0) + (asset.flat ? 0.35 : 0));
        const hue = (k) => Math.min(1.5, Math.max(0.66, kin[k] / (asset.mean[k] / have)));
        const level = Math.min(2.5, Math.max(0.5, light / have)) ** (near * 0.8);
        tint.setRGB(hue('r'), hue('g'), hue('b')).lerp(_colour.setRGB(1, 1, 1), 1 - near).multiplyScalar(level);
        // Scans of wet northern rock are darker than stone lying in the sun: bring them part of the way up.
        tint.multiplyScalar(1 + (Math.min(1.9, Math.max(1, 0.15 / (have * level))) - 1) * 0.7);
      }
      // no stone in daylight is as black as the darkest scans come out
      const shown = have * luma(tint);
      if (asset.role !== 'snow' && !asset.wood && shown < 0.085) tint.multiplyScalar(Math.min(2.2, 0.085 / shown));
      this.tint.set(asset, tint);
    }
    this.startWorker(byId);
    this.ready = true;
    this.dirty = true;
  }

  publishRock(asset) {
    const planet = this.planet;
    if (asset.procedural) {
      Object.assign(asset, buildPrototype(asset));
      webgpuPort('standard-material')?.(asset.material, true, { fade: true });
    }
    asset.fades = Boolean(asset.material.userData?.wgslWorld);
    asset.meshes = asset.geometries.map((geometry, level) => {
      // A dense impact apron or boulder field can fill the last LOD before
      // all cells arrive. Reserve extra slots only in those distant batches.
      const capacity = (level === 3 && CAPACITY_FAR[asset.role]) || CAPACITY[asset.role];
      const mesh = new THREE.InstancedMesh(geometry, asset.material, capacity);
      mesh.name = `rock:${asset.id}:${level}`;
      mesh.count = 0;
      mesh.visible = false;
      mesh.frustumCulled = false;
      // a far rock's shadow is smaller than the shadow map can hold
      mesh.castShadow = !asset.flat && (level < 2 || (level === 2 && asset.role === 'outcrop'));
      mesh.receiveShadow = true;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.setColorAt(0, _colour.setRGB(1, 1, 1));
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      mesh.position.copy(this.origin);
      planet.group.add(mesh);
      this.meshes.push(mesh);
      return mesh;
    });
    this.assets.push(asset);
    this.pendingScans--;
    if (!this.pendingScans) this.blocks.close();
    this.wetAssets = null;
    this.dirty = true;
  }

  clear() {
    this.setWetness(0);
    this.token++;
    this.stopWorker();
    this.blocks.close();
    for (const asset of this.assets) {
      if (!asset.procedural) continue;
      for (const geometry of asset.geometries) geometry.dispose();
      disposeRockMaterial(asset.material);
    }
    for (const mesh of this.meshes) {
      mesh.parent?.remove(mesh);
      mesh.dispose();
    }
    this.meshes = [];
    this.assets = [];
    this.decoded.length = 0;
    this.pendingScans = 0;
    this.roles = null;
    this.tint = null;
    this.ready = false;
    this.planet = null;
    this.close = [];
    this.cliffs.length = 0;
    this.groundContacts.length = 0;
    this.contactRevision++;
    this.count = 0;
    this.previousAt = null;
    this.drift.set(0, 0, 0);
    this.buildTurn = 0;
    this.followUp = false;
    for (const tier of this.tiers) { tier.cells.clear(); tier.queue = []; tier.centre = null; }
    this.assigned.set(Infinity, 0, 0);
  }

  startWorker(byId) {
    if (typeof Worker === 'undefined') return;
    try {
      const url = new URL('./rock-worker.js', import.meta.url);
      url.search = new URL(import.meta.url).search;
      const worker = this.worker = new Worker(url, { type: 'module' });
      worker.onerror = worker.onmessageerror = () => {
        if (this.worker === worker) this.stopWorker();
      };
      worker.onmessage = ({ data }) => {
        if (this.worker !== worker) return;
        this.busy = false;
        this.accept(data, byId);
        // Keep a single batch in flight. One refill can overlap the
        // next render without waiting a whole display interval.
        if (this.followUp) {
          this.followUp = false;
          this.dispatch(this.flightAltitude);
        }
      };
      worker.postMessage(rockSnapshot(this.planet, this.roles, this.tiers));
    } catch {
      this.stopWorker();
    }
  }

  stopWorker() {
    this.worker?.terminate();
    this.worker = null;
    this.busy = false;
    for (const tier of this.tiers) {
      tier.pending.clear();
      tier.local.length = 0;
      tier.wanted.clear();
      tier.centre = null; // rediscover outstanding jobs on fallback
    }
  }

  // One bounded batch in flight. Synchronous work keeps serving the closest
  // holes while the worker handles the incoming strip, including fine litter.
  dispatch(alt) {
    if (!this.worker || this.busy) return;
    if (!this.tiers.some(tier => tier.queue.length && (alt <= 1800 || tier.cell > 100))) return;
    const jobs = this.tiers.map(tier => {
      if (tier.cell < 100 && alt > 1800) return [];
      // On a cold arrival keep the nearest cells available immediately
      // while the module and terrain snapshot are still loading.
      const cells = tier.queue.splice(tier.cells.size ? 0 : 4, tier.batch);
      for (const cell of cells) tier.pending.set(cell.key, cell);
      return cells;
    });
    if (!jobs.some(cells => cells.length)) return;
    this.busy = true;
    try { this.worker.postMessage(jobs); }
    catch { this.stopWorker(); }
  }

  accept(batch, byId) {
    for (const [i, cells] of batch.entries()) {
      const tier = this.tiers[i];
      for (const { key, origin, rocks } of cells) {
        const job = tier.pending.get(key);
        if (!job) continue;
        if (!tier.wanted.has(key)) { tier.pending.delete(key); continue; }
        if (origin) {
          // A building may have appeared while this batch was in flight.
          // Redo affected cells locally so excluded parent rocks cannot
          // leave their dependent debris behind.
          const cover = { planet: this.planet, radius: tier.cell, origin: _centre.fromArray(origin), revision: 0 };
          fieldFootprints(cover);
          if (cover.boxCount) {
            tier.local.push(job);
            continue;
          }
        }
        for (const rock of rocks) {
          rock.asset = byId.get(rock.id);
          rock.root = new THREE.Vector3().fromArray(rock.root);
          rock.up = new THREE.Vector3().fromArray(rock.up);
          rock.quaternion = new THREE.Quaternion().fromArray(rock.quaternion);
          rock.inverse = rock.quaternion.clone().invert();
          rock.lift = null;
        }
        tier.pending.delete(key);
        tier.cells.set(key, rocks);
        this.dirty = true;
      }
    }
  }

  build(tier, cell) {
    const planet = this.planet;
    return buildRockCell(planet, this.roles, tier, cell, (up, height, radius) => {
      const cover = { planet, origin: up.clone().multiplyScalar(planet.R + height), radius, revision: 0 };
      fieldFootprints(cover);
      if (cover.boxCount) return (root, pad) =>
        excludedRoot(cover.boxData, cover.boxCount, _v.copy(root).sub(cover.origin), pad);
    });
  }

  // Measure travel in the rotating surface frame. A radial descent does
  // not move the footprint, and a teleport must not predict a flight path.
  trackMotion(up, now) {
    const dt = (now - this.previousAt) * 0.001;
    if (this.previousAt === null || dt <= 0 || dt > 0.45) {
      this.drift.set(0, 0, 0);
    } else {
      _v.subVectors(up, this.previousUp).multiplyScalar(this.planet.R / dt);
      if (_v.lengthSq() > 2500 ** 2) this.drift.set(0, 0, 0);
      else this.drift.lerp(_v, 1 - Math.exp(-dt * 14));
    }
    this.previousAt = now;
    this.previousUp.copy(up);
  }

  schedule(tier, up) {
    const p = this.planet;
    const speed = this.drift.length();
    const lead = Math.min(tier.radius * 0.32, Math.max(0, speed - 12) * 0.38);
    // Amortise discovery over several cells at speed. The extra travel
    // is included in the conservative search disc below.
    const stride = tier.cell * (lead > tier.cell ? (tier.cell < 100 ? 2 : 1) : 0.5);
    if (tier.centre && tier.centre.distanceToSquared(up) * p.R ** 2 < tier.stride ** 2) return;
    tier.stride = stride;
    (tier.centre ??= new THREE.Vector3()).copy(up);
    // The displaced disk contains the entire visible circle through
    // the next discovery, plus a strip in the direction of travel.
    const offset = lead * 0.5;
    _centre.copy(up).addScaledVector(this.drift, offset / (Math.max(1, speed) * p.R)).normalize();
    const cells = discover(_centre, p, tier.cell, tier.radius + tier.padding + offset + stride, false);
    const keep = tier.wanted;
    keep.clear();
    tier.queue.length = 0;
    for (const cell of cells) {
      keep.add(cell.key);
      if (!tier.cells.has(cell.key) && !tier.pending.has(cell.key)) tier.queue.push(cell);
    }
    for (const key of tier.cells.keys()) {
      if (!keep.has(key)) { tier.cells.delete(key); this.dirty = true; }
    }
    // Sort only the unbuilt fringe. The projected centre puts incoming
    // cells ahead of equal-distance ones already behind the ship.
    tier.queue.sort((a, b) => a.distance - b.distance);
  }

  update(planet, camLocal, alt, budgetMs = this.streamBudgetMs) {
    const wanted = planet && alt < SHOW_BELOW ? planet : null;
    if (wanted !== this.planet) { if (wanted) this.setPlanet(wanted); else this.clear(); }
    if (!this.planet || !this.ready) return;
    const start = performance.now();
    // Even a warm cache can deliver an entire catalogue in one microtask.
    // Publish one model (all its LODs) per update while cells stream.
    if (this.decoded.length) this.publishRock(this.decoded.shift());
    _up.copy(camLocal).normalize();
    const motion = planet.lod?.motion;
    if (motion?.last != null) this.drift.copy(motion.velocity);
    else this.trackMotion(_up, start);
    for (const tier of this.tiers) {
      if (tier.cell < 100 && alt > 1800) continue;
      this.schedule(tier, _up);
    }
    // Let the worker absorb the regular fringe. Keep the main-thread
    // budget for bursts, blocked sites and the synchronous fallback.
    this.flightAltitude = alt;
    this.followUp = this.drift.lengthSq() > 80 ** 2;
    this.dispatch(alt);
    // A long near queue must not starve crags and ground litter.
    let built = 0, empty = 0;
    const order = planet.type === 'barren' ? BARREN_ORDER : BUILD_ORDER;
    while (empty < order.length && (!built || performance.now() - start < budgetMs)) {
      const tier = this.tiers[order[this.buildTurn]];
      this.buildTurn = (this.buildTurn + 1) % order.length;
      if ((!tier.queue.length && !tier.local.length) || (tier.cell < 100 && alt > 1800)) { empty++; continue; }
      // On a fast flyover the near strip will move on before most of
      // its stones can be drawn. Keep generating it in the worker, but
      // spend main-thread time on cliffs and the imminent landing zone.
      const ahead = this.worker && this.drift.lengthSq() > 80 ** 2 && !tier.local.length;
      if (ahead && (alt > tier.radius + 100 || performance.now() - start >= budgetMs)) {
        empty++;
        continue;
      }
      const cell = tier.local.shift() || tier.queue.shift();
      tier.pending.delete(cell.key);
      if (!tier.wanted.has(cell.key)) continue;
      empty = 0;
      tier.cells.set(cell.key, this.build(tier, cell));
      built++;
      this.dirty = true;
    }
    const moved = this.assigned.distanceTo(camLocal), now = performance.now();
    // The ground goes on being drawn finer after the walker has stopped, so
    // rocks standing on the ground as drawn are looked at again while they stand still.
    const settle = now - this.assignedAt > 350;
    // Keep the walk throttle but do not cross a whole fade band in one
    // assignment at flight speed. Only displayed instances get uploaded.
    const flightStep = Math.max(6, alt * 0.025);
    if (moved >= flightStep || (now - this.assignedAt > 90 &&
        (settle || this.dirty || moved > Math.max(3, alt * 0.05)))) {
      this.assignedAt = now;
      this.assign(camLocal, alt);
    }
  }

  // Hand every rock to the mesh of its level of detail.
  assign(camLocal, alt) {
    const grove = groveAt(this.planet);
    this.dirty = false;
    this.assigned.copy(camLocal);
    if (this.origin.distanceToSquared(camLocal) > 1200 * 1200) {
      this.origin.copy(camLocal);
      for (const mesh of this.meshes) mesh.position.copy(this.origin);
    }
    for (const mesh of this.meshes) mesh.count = 0;
    this.close.length = 0;
    this.cliffs.length = 0;
    let contacts = 0, changed = false;
    let count = 0;
    const lod = this.planet.lod, turn = this.turn = (this.turn + 1) & 7;
    const clear = this.clearing?.planet === this.planet && this.clearing.amount > 0 ? this.clearing : null;
    for (const tier of this.tiers) {
      if (tier.cell < 100 && alt > 1800) continue;
      for (const rocks of tier.cells.values()) {
        for (const rock of rocks) {
          if (!rock.asset.meshes) continue;
          const distance = rock.root.distanceTo(camLocal);
          // A rock is drawn as far as it can be made out, and comes in over the last stretch.
          let shown = rockPresence(distance, rock.reach, rock.asset.flat, tier.radius, tier.padding, tier.regolith);
          if (grove && rock.asset.role === 'log' && distance < 76 && grove.intersectsTrunk(rock)) {
            shown *= smooth(52,76,distance);
          }
          // A ship comes down on its pad whatever lay there: rocks under the hull go into the ground as it settles.
          let raised = 1;
          const cliff = rock.asset.role === 'cliff';
          if (clear && !cliff && !rock.asset.flat) {
            const from = rock.root.distanceTo(clear.at) - rock.footprint;
            if (from < clear.radius) raised = 1 - clear.amount * (1 - smooth(clear.radius * 0.7, clear.radius, from));
          }
          if (shown < 0.02 || raised < 0.02) continue;
          // Without the dither (WebGL) they come in whole, each at its own distance.
          if (shown < 1 && !rock.asset.fades) {
            if (shown < (rock.turn + 0.5) / 8) continue;
            shown = 1;
          }
          // Far ground is drawn coarser than it is walked on. A distant rock
          // stands on the ground as drawn, or it would hang over it or sink.
          const lift = rockLift(rock, lod, distance, cliff, turn);
          const span = cliff ? rock.footprint : rock.reach;
          const level = rockLevel(rock, distance / span);
          const mesh = rock.asset.meshes[level];
          const i = mesh.count;
          if (i >= mesh.instanceMatrix.count) continue;
          rock.level = level;
          _m.compose(_v.copy(rock.root).sub(this.origin).addScaledVector(rock.up, lift), rock.quaternion,
            _s.set(rock.scale * raised, rock.tall * raised, rock.scale * raised));
          _m.elements[3] = 1 - shown;   // (standard-wgsl.js `fade`)
          _m.toArray(mesh.instanceMatrix.array, i * 16);
          // A few pixels of shadowed basalt otherwise read as black dots
          // against sunlit dust. Match the unresolved mineral tint gradually
          // across mesh levels, leaving close-up scan contrast untouched.
          const dust = tier.regolith ? smooth(36, 235, distance / rock.reach) : 0;
          _colour.copy(this.tint.get(rock.asset)).multiplyScalar(rock.shade * (1 + .68 * dust))
            .toArray(mesh.instanceColor.array, i * 3);
          mesh.count = i + 1;
          if (cliff && distance < 800 && shown > .99) this.cliffs.push(rock);
          if (distance < 540 && !rock.asset.flat && rock.footprint * raised * shown > 0.45) {
            const r = rock.footprint * raised * shown;
            if (this.groundContacts[contacts] !== rock || Math.abs(rock.contactRadius - r) > 0.1) {
              changed = true;
              rock.contactRadius = r;
            }
            this.groundContacts[contacts++] = rock;
          }
          count++;
          if (distance < rock.reach + 40 && !rock.asset.flat && rock.reach > 0.35 && raised * shown > 0.6) {
            rock.renderScale = raised;
            rock.renderLift = lift;
            this.close.push(rock);
          }
        }
      }
    }
    if (changed || contacts !== this.groundContacts.length) this.contactRevision++;
    this.groundContacts.length = contacts;
    this.count = count;
    for (const mesh of this.meshes) {
      publishScanBatch(mesh, 'stone');
      mesh.boundingSphere = null;
    }
  }

  setWetness(amount) {
    if (this.wetness === amount && this.wetAssets === this.assets) return;
    this.wetness = amount;
    this.wetAssets = this.assets;
    for (const asset of this.assets) {
      const { material, dryColor, dryRoughness } = asset;
      material.color.copy(dryColor).multiplyScalar(1 - amount * (asset.wood ? 0.33 : 0.24));
      material.roughness = dryRoughness * (1 - amount * (asset.wood ? 0.23 : 0.47));
    }
  }

  // Rasterise only nearby rock footprints into the tangent rain cell.
  // The coarse terrain grid cannot represent a sharp boulder silhouette.
  rainHeights(planet, origin, side, forward, span, heights) {
    if (planet !== this.planet || !this.close.length) return false;
    const n = Math.sqrt(heights.length), cell = span * 2 / n;
    let active = false;
    for (const rock of this.close) {
      const r = rock.reach;
      _centre.copy(rock.root).addScaledVector(rock.up,rock.renderLift).sub(origin);
      const x = _centre.dot(side), z = _centre.dot(forward);
      if (Math.max(Math.abs(x),Math.abs(z)) > span + r) continue;
      if (!active) heights.fill(-128);
      active = true;
      const x0 = Math.max(0, Math.floor((x - r + span) / cell));
      const z0 = Math.max(0, Math.floor((z - r + span) / cell));
      const x1 = Math.min(n, Math.ceil((x + r + span) / cell));
      const z1 = Math.min(n, Math.ceil((z + r + span) / cell));
      const scale = rock.scale * rock.renderScale, tall = rock.tall * rock.renderScale;
      for (let j = z0; j < z1; j++) {
        _w.copy(forward).multiplyScalar((j + 0.5) * cell - span).sub(_centre);
        for (let i = x0; i < x1; i++) {
          _v.copy(_w).addScaledVector(side,(i + 0.5) * cell - span).applyQuaternion(rock.inverse);
          const h = topAt(rock.asset.about.grid,_v.x / scale,_v.z / scale) * tall - _v.y;
          heights[j*n+i] = Math.max(heights[j*n+i],h);
        }
      }
    }
    return active;
  }

  // The scanned top grid is in asset metres. Large cliff blocks are
  // upright, so a radial flight probe can use the same roof as a boot.
  cliffHeight(planet, local) {
    if (planet !== this.planet) return -Infinity;
    let above = -Infinity;
    for (const rock of this.cliffs) {
      _v.copy(local).sub(rock.root);
      if (_v.lengthSq() > (rock.reach + 5) ** 2) continue;
      _v.applyQuaternion(rock.inverse);
      const h = topAt(rock.asset.about.grid, _v.x / rock.scale, _v.z / rock.scale);
      above = Math.max(above, h * rock.tall - _v.y);
    }
    return above;
  }

  clearPad(planet, local) {
    if (planet !== this.planet) return true;
    for (const rock of this.cliffs) {
      _v.copy(local).sub(rock.root).applyQuaternion(rock.inverse);
      const [x,y,z] = rock.asset.about.size;
      if (_v.y > y * rock.tall + 5 || _v.y < -15) continue;
      if (Math.abs(_v.x) < x * rock.scale * .5 + 15 && Math.abs(_v.z) < z * rock.scale * .5 + 15) return false;
    }
    return true;
  }

  // A walker steps onto what is low enough, stands on what they land on, and
  // is turned aside by the rest.
  resolveWalk(walk) {
    if (walk.planet !== this.planet || !this.close.length) return;
    const up = _up.copy(walk.posLocal).normalize();
    const foot = _centre.copy(walk.posLocal).addScaledVector(up, -walk.eyeHeight);
    let lift = 0;
    for (const rock of this.close) {
      _v.copy(foot).sub(rock.root);
      if (_v.lengthSq() > (rock.reach + 1) ** 2) continue;
      const grid = rock.asset.about.grid;
      _v.applyQuaternion(rock.inverse);
      const x = _v.x / rock.scale, y = _v.y / rock.tall, z = _v.z / rock.scale, r = 0.3 / rock.scale;
      const over = (dx, dz) => (Math.max(topAt(grid, x + dx, z + dz), topAt(grid, x + dx + r, z + dz), topAt(grid, x + dx - r, z + dz),
        topAt(grid, x + dx, z + dz + r), topAt(grid, x + dx, z + dz - r)) - y) * rock.tall;
      const above = over(0, 0);
      if (!(above > 0)) continue;
      // Catch a falling walker crossing the top in one long frame, but
      // never snap someone approaching a vertical face up to its roof.
      const falling = rock.asset.role === 'cliff' && walk.previousPosLocal && walk.vR < 0
        && walk.previousPosLocal.length() - walk.posLocal.length() >= above;
      if ((above <= STEP || falling) && walk.vR <= 0.5) { lift = Math.max(lift, above); continue; }
      // too high to step on: out by the shortest way, which is away from its middle
      const length = Math.hypot(x, z) || 1, ox = x / length, oz = z / length;
      let out = 0;
      while (out < 1.5 && over(ox * out / rock.scale, oz * out / rock.scale) > STEP) out += 0.05;
      _w.set(ox * out, 0, oz * out).applyQuaternion(rock.quaternion);
      _w.addScaledVector(up, -_w.dot(up));
      walk.posLocal.add(_w);
      foot.add(_w);
    }
    if (lift > 0) {
      walk.posLocal.addScaledVector(up, lift);
      walk.vR = Math.max(0, walk.vR);
      walk.grounded = true;
    }
  }
}
