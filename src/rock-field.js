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
import { lazyModule } from './binary-asset.js';
import { visit, startPlacement, holdScan, loadSurfaceScan, prepareScans, RETIRE_AFTER, retireScans, scanManifest, withinLanding } from './surface-scan-library.js';
import { releaseAfterUpload } from './release-pixels.js';
import { localRock, exposures, buildPrototype, BlockStream, disposeRockMaterial } from './rock-prototype.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { ROCKS_LOCAL, ROCKS_PUBLISHED } from './rock-catalog.js';
import { groveAt } from './vegetation/grove.js';
import { terrainScans } from './terrain-scan-layers.js';
import { topAt } from './rock-surface.js';
import { GroundHeaps, heapReach } from './ground-heaps.js';
import { HEAP_REACH } from './ground-feet.js';
import { webgpuPort } from './webgpu/registry.js';
import { scriptBack, scriptLost } from './worker-loss.js';
import { buildRockCell } from './rock-placement.js';
import { seatRock } from './rock-seat.js';
import { layered } from './rock-geology.js';
import { rockSnapshot } from './rock-stream.js';
import { CellWindow, discover } from './vegetation/surface-cells.js';
import { excludedRoot, fieldFootprints } from './vegetation/plant-footprints.js';
import { publishScanBatch } from './vegetation/scan-batch.js';
import { setRockCountry, bedrockColour, groundScans, rockCountry } from './rock-cover.js';
import { CliffField } from './cliff-field.js';
import { farForm, FarStones } from './rock-distance.js';
import { paintCell, stoneTint, WASHED } from './rock-paint.js';
import { BOULDERS, EJECTA, farRings, handAt, LOST, SEEN, SEEN_FLAT, sightOf, splitAt, TIERS } from './rock-reach.js';
import { direction } from './vegetation/cell-grid.js';
import { mossPicture } from './vegetation/moss-beds.js';
import { clearShore, shoreForms, spreadShore, woodAbout } from './vegetation/shore-field.js';

// Which rocks a kind of world has. A world's rocks are of one country: grey
// granite under moss and lichen where it is green, sandstone in a desert,
// lava on a dead or burning world. All take the colour of the bedrock where they lie.
// (No ledge or crag cut from a cliff: a scan of one is a face without a back, open to
// its very top, and stood on level ground it shows that from three sides of four.)
const TEMPERATE = {
  wall: ['granite_wall', 'sharp_wall', 'sandstone_wall', 'coastal_wall'],
  stone: ['lichened_forest_boulder', 'granite_rock', 'sharp_granite'], woodStone: ['lichened_forest_boulder', 'forest_cluster_rock'],
  shoreStone: ['beach_rock', 'lichened_forest_boulder'], boulder: ['mossy_forest_boulder', 'tundra_boulder'],
  // (what lies on a river's bar the floods keep clean: none that was scanned with moss on it)
  barStone: ['nordic_beach_boulder', 'tundra_boulder'],
  shore: ['nordic_beach_boulder'], ledge: ['beach_shelf'], outcrop: ['beach_crag'],
  snow: ['snowy_rocks', 'rocky_snow_pile'], pebbles: ['coast_pebbles'], rubble: ['limestone_rubble'],
  // a wood's dead: trunks where they fell, stumps and snags where they stood, branches everywhere
  log: ['mossy_log', 'fallen_trunk', 'uprooted_tree'], stump: ['mossy_stump'], snag: ['birch_snag'], stick: ['dead_branch'],
};
const SANDSTONE = {
  wall: ['layered_wall', 'sandstone_wall', 'sharp_wall'],
  stone: ['canyon_sandstone_boulder', 'sandstone_boulder_a', 'sandstone_boulder_b'],
  boulder: ['sandstone_boulder_c', 'sandstone_boulder_a', 'sandstone_boulder_b'],
  // (no butte: a piece of a cliff stands about on a plain like a stack of crates)
  ledge: ['desert_ledge'], outcrop: ['sandstone_boulder_c', 'sandstone_boulder_a'],
  pebbles: ['coast_pebbles'], rubble: ['limestone_rubble'],
};
const VOLCANIC = {
  wall: ['sharp_wall', 'coastal_wall', 'granite_wall'],
  stone: ['dolerite_rock_a', 'dolerite_rock_b', 'porous_lava_rock'], boulder: ['icelandic_boulder', 'tundra_boulder'],
  // (no crag: a cut from a cliff stands about on a plain like a crate)
  ledge: ['volcanic_slab'], outcrop: ['icelandic_boulder', 'tundra_boulder'], rubble: ['limestone_rubble'],
};
// Blocks that craters have thrown out, lying in pale dust. (No rubble: a scan of
// it goes under at its edge, and on bare dust that leaves rows of dark beads.)
const HIGHLAND = { ...VOLCANIC, stone: ['granite_rock', 'dolerite_rock_a', 'porous_lava_rock'], ledge: ['tundra_boulder', 'icelandic_boulder'], rubble: [] };
// The strange worlds have trees, and what fell from them: no moss on it.
const DEAD = { log: ['fallen_trunk'], snag: ['birch_snag'], stick: ['dead_branch'] };
const ALIEN = { ...DEAD,
  wall: ['sharp_wall', 'granite_wall', 'coastal_wall'],
  stone: ['granite_rock', 'sharp_granite', 'dolerite_rock_b'], boulder: ['icelandic_boulder', 'tundra_boulder'],
  ledge: ['volcanic_slab'], outcrop: ['beach_crag'], pebbles: ['coast_pebbles'], rubble: ['limestone_rubble'],
};
// Beds of sandstone and ash: what breaks from them is square, and has their colour.
const BEDS = { ...SANDSTONE, ...DEAD, wall: [], stone: ['canyon_sandstone_boulder', 'sandstone_boulder_a', 'sandstone_boulder_b', 'sharp_granite'] };
const SETS = {
  lush: TEMPERATE, ocean: TEMPERATE, desert: SANDSTONE, barren: HIGHLAND, lava: VOLCANIC,
  // an ice world's rocks stand in snow, and its cliffs are of ice: no scan of stone goes on those
  ice: { ...VOLCANIC, wall: [], stone: ['granite_rock', 'sharp_granite', 'dolerite_rock_b'],
    boulder: ['snowy_rocks', 'rocky_snow_pile', 'icelandic_boulder'] },
  toxic: ALIEN, exotic: BEDS,
};
const ROLES = ['stone', 'woodStone', 'shoreStone', 'barStone', 'boulder', 'shore', 'ledge', 'outcrop', 'snow', 'pebbles', 'rubble',
  'log', 'stump', 'snag', 'stick'];
const WOOD = new Set(['log', 'stump', 'snag', 'stick']);
// faces with beds one can see: these are never stood on their heads
const BEDDED = new Set(['layered_wall', 'sandstone_wall', 'coastal_wall']);
export function rockTiers(reach, barren) {
  const split = splitAt(reach);
  return [...TIERS, ...(barren ? [EJECTA] : []), BOULDERS].map((tier, i) => {
    const radius = tier.radius * reach;
    const regolith = barren && !tier.litter;
    const padding = tier.litter ? tier.cell : !regolith ? 0
      : tier.cell > 100 ? Math.min(480, radius * .15) : Math.min(160, radius * .46);
    return { ...tier, least: tier.least ? split : 0, most: i ? 0 : split, radius, regolith, padding, cells: new Map(), fresh: [], queue: [], centre: null,
      pending: new Map(), local: [], wanted: new Set() };
  });
}
const CAPACITY = { stone: 2600, boulder: 1400, ledge: 500, outcrop: 360, snow: 500, scatter: 2400,
  log: 500, stump: 300, snag: 200, stick: 900 };
const CAPACITY_FAR = { outcrop: 640, boulder: 4096, ledge: 2048, snow: 1536 };
const SHOW_BELOW = 14000;
const BUILD_ORDER = [0, 1, 0, 3, 2, 0, 2, 3];
const BARREN_ORDER = [0, 1, 0, 3, 2, 4, 0, 2, 3, 4];
const SEATED = 90;     // metres from the eye within which a stone is let down onto the ground as drawn,
const SEAT_MS = 1.6;   // and the most that this may take at a time
const STEP = 0.5;      // a walker steps up this much without jumping
const DUST = 0.68;     // how much lighter regolith makes a stone too far off to show its grain
const DUST_AIRLESS = 0.12;   // where the dust is dark already: any more and they lie about like salt
const SETTLED = 700;   // what arrives late, already in sight, takes this many ms to come in
const AHEAD = 1.5, FURTHEST_AHEAD = 1500;   // seconds of the flight, and metres, that the worker lays stones ahead of the eye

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
function rockLift(rock, lod, distance, turn) {
  if (distance <= 24) return 0;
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
  return (rock.lift ?? 0) * smooth(24, 110, distance);
}

// How much of a rock is there: the share of its pixels drawn, by a screen
// dither, over the last stretch of the distance it is drawn to. It stands at
// its full size from the first of them. (It used to grow out of the ground
// instead, which anyone flying low could watch it do.)
// During a steep approach the camera can cross a small stone's entire
// fade band in one frame. Extend only the outer edge so the full
// distance and walk collision stay fixed. Limit extra subpixel debris.
// (Of what has a far one to take over from it, only the dark it leaves on the
// ground goes by this.)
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

export function rockSet(planet) {
  return planet.type === 'barren' && layered(planet) ? SANDSTONE : SETS[planet.type];
}

function rockIds(set) {
  // During descent the large exposures are visible before the small stones.
  return [...new Set(['outcrop', 'ledge', 'boulder', ...ROLES].flatMap(role => set[role] || []))];
}

// Private per landing. The cached scan owns its geometry and textures, never
// the placement state or instance buffers of the planet currently using it.
function rockInfo(id, entry) {
  const { role, size, mean } = entry;
  const [sx, sy, sz] = size;
  return { id, role, about: { size }, meshes: null,
    reach: Math.hypot(sx, sy, sz) / 2, footprint: Math.max(sx, sz) / 2, longest: Math.max(sx, sy, sz),
    sight: sightOf(role), flat: role === 'scatter' || role === 'stick', wood: WOOD.has(role), mean: new THREE.Color(...mean) };
}

const finish = (role, [x, y, z]) => ({ height: role === 'wall' ? z : y, flat: role === 'scatter' || role === 'stick', wood: WOOD.has(role), cliff: role === 'wall',
  span: role === 'scatter' || role === 'snow' ? [x / 2, z / 2] : null });

function loadRock(lib, id, options) {
  if (!lib.rocks[id]) return Promise.resolve(null);
  if (!lib.loaded.has(id)) {
    lib.loaded.set(id, loadSurfaceScan(loader, lib.base + lib.rocks[id].file, undefined, options).then((gltf) => {
      const levels = [];
      gltf.scene.traverse((node) => { if (node.isMesh) levels.push(node); });
      const material = levels[0].material;
      const about = gltf.scene.userData;
      for (const map of [material.map, material.normalMap, material.roughnessMap]) if (map) {
        map.anisotropy = 8;
        if (webgpuPort('world-renderer')) releaseAfterUpload(map, () => lib.loaded.delete(id));
      }
      material.metalnessMap = null;
      material.metalness = 0;
      const { role } = lib.rocks[id];
      // half of the wall is laid mirrored, which turns its triangles about
      if (role === 'wall') material.side = THREE.DoubleSide;
      webgpuPort('rock')?.(material, { mean: about.mean, ...finish(role, about.size) });
      const geometries = levels.map((mesh) => mesh.geometry);
      if (role !== 'wall' && role !== 'scatter' && !WOOD.has(role)) geometries.push(farForm(geometries.pop()));
      holdScan(lib, id, [material.map, material.normalMap, material.roughnessMap, material, ...geometries]);
      // (before the page's own copy of it goes: moss-beds.js)
      const moss = mossPicture(material.map?.image);
      const scan = { about, material, dryColor: material.color.clone(), dryRoughness: material.roughness, geometries, moss: null };
      return moss.then((picture) => Object.assign(scan, { moss: picture }), () => scan);
    }).catch(() => {
      lib.loaded.delete(id);
      return null;
    }));
  }
  return lib.loaded.get(id);
}

// The stones of a river's bars, which the graphics card lays (webgpu/world/shingle-stones.js).
let shingle, moss;
function askShingle(planet, signal) {
  shingle = {};
  lazyModule(import.meta.resolve('./webgpu/world/shingle-stones.js'), {
    signal, show: view => view.planet === planet && view.altitude < 90,
  }).then(module => { shingle = module; }, error => {
    if (signal.aborted) shingle = null;
    else console.warn('shingle:', error);
  });
}

function askMoss(planet, signal) {
  moss = {};
  lazyModule(import.meta.resolve('./webgpu/world/moss-shoots.js'), {
    signal, show: view => view.planet === planet && view.altitude < 60,
  }).then(module => { moss = module; }, error => {
    if (signal.aborted) moss = null;
    else console.warn('moss:', error);
  });
}

export class RockField {
  constructor({ reach = 1, streamBudgetMs = 1, growth = 1 } = {}) {
    this.growth = growth;        // how much moss there is on what is near
    this.reuseCells = true;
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
    this.footed = new Map();     // the stones whose feet the walker can see, and the country each is in
    this.heaps = new GroundHeaps();
    this.walls = new CliffField(reach);
    this.far = new FarStones();
    this.looked = new THREE.Vector3(Infinity, 0, 0);
    this.hurry = 0;              // metres a second when the worker was last told where the eye is
    this.tint = new Map();
    this.tintedAt = new THREE.Vector3();
    this.stale = [];
    this.groundContacts = [];
    this.contactRevision = 0;
    this.dirty = false;
    this.beyond = false;         // a worker brings the far stones, and the shader knows them
    this.began = performance.now();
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

  seconds(ms) { return (ms - this.began) * 0.001; }

  // Start the optional downloads on approach. Publication, instances
  // and collision remain owned by setPlanet, including on a reversal.
  prepareApproach(planet) {
    visit(this, planet, 3000);
    prepareScans(this, rockSet(planet), manifest, rockIds, loadRock);
  }

  setPlanet(planet) {
    this.clear(planet);
    this.planet = planet;
    const set = planet && rockSet(planet);
    if (!set) return;
    this.set = set;
    setRockCountry(planet);
    this.tiers = rockTiers(this.reach, planet.type === 'barren');
    const token = ++this.token;
    if (!directory()) return;
    // The scans are waited for: a stone that comes late fades in where it
    // stands. Only what cannot be had at all is made here instead.
    const options = visit(this, planet, 3000);
    const library = manifest(options), current = () => token === this.token && this.planet === planet;
    withinLanding(library, 9000).then(lib => {
      if (!current()) return;
      if (lib) this.retire = { lib, ids: [...rockIds(set), ...(set.wall || [])], at: performance.now() + RETIRE_AFTER };
      this.beginScans(lib ?? { rocks: {} }, (lib, id) => loadRock(lib, id, options), lib ? [] : this.startBlocks());
      // On a slow line that only stands in until the list does come.
      if (!lib) library.then(late => { if (late && current()) this.setPlanet(planet); });
    });
  }

  // The stone of a world without a library.
  startBlocks() {
    const bedded = layered(this.planet);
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
    const bedded = layered(planet);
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
        else this.arrived();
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
    // where the landform has bare cliffs of its own, scans laid over them would hide it
    this.walls.begin(planet, (planet.landform || planet.bare?.sheds ? [] : set.wall || []).filter((id) => entries[id]?.size && entries[id].mean)
      .map((id) => ({ ...rockInfo(id, entries[id]), beds: BEDDED.has(id) })), (id) => load(lib, id));
    if (!this.roles.shore.length) this.roles.shore = this.roles.boulder;
    if (!this.roles.woodStone.length) this.roles.woodStone = this.roles.stone;
    if (!this.roles.shoreStone.length) this.roles.shoreStone = this.roles.stone;
    // the smallest stones are the same stones, a hand or two across
    this.roles.cobble = this.roles.stone.filter((asset) => asset.longest < 1.6);
    const shore = shoreForms(planet);
    this.shore = shore.length > 0;
    this.far.begin(planet, [...byId.values(), ...shore]);
    for (const form of shore) this.far.publish(form, 0);
    startPlacement(this, () => this.startWorker(byId));
    this.ready = true;
    this.dirty = true;
  }

  publishRock(asset) {
    const planet = this.planet;
    if (asset.procedural) {
      Object.assign(asset, buildPrototype(asset));
      if (!asset.flat) asset.geometries.push(farForm(asset.geometries.pop()));
      webgpuPort('rock')?.(asset.material, { mean: asset.mean.toArray(), ...finish(asset.role, asset.about.size) });
    }
    asset.fades = Boolean(asset.material.userData?.wgslWorld);
    asset.since = this.publishedAt = performance.now();
    asset.meshes = asset.geometries.map((geometry, level) => {
      // A dense impact apron or boulder field can fill the last LOD before
      // all cells arrive. Reserve extra slots only in those distant batches.
      const capacity = (level === 3 && CAPACITY_FAR[asset.role]) || CAPACITY[asset.role];
      const mesh = new THREE.InstancedMesh(geometry, asset.material, capacity);
      mesh.name = `rock:${asset.id}:${level}`;
      mesh.count = 0;
      mesh.visible = false;
      mesh.frustumCulled = false;
      // (the furthest have a shadow of their own: rock-distance.js farForm)
      mesh.castShadow = !asset.flat && level < 3;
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
    if (asset.fades) this.far.publish(asset, this.seconds(asset.since));
    this.arrived();
    this.dirty = true;
  }

  // One model less to wait for. The woodland floor picks its chips out of the
  // list when it is a new one: the finished list is.
  arrived() {
    if (--this.pendingScans) return;
    this.blocks.close();
    this.assets = this.assets.slice();
  }

  clear(next = null) {
    if (next !== this.visit?.planet) visit(this, null);
    if (this.shingle && this.shingle.planet !== next) { this.shingle.dispose(); this.shingle = null; }
    if (this.moss && this.moss.planet !== next) { this.moss.dispose(); this.moss = null; }
    this.setWetness(0);
    this.retire = null;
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
    this.tint.clear();
    this.stale.length = 0;
    this.decoded.length = 0;
    this.pendingScans = 0;
    this.roles = null;
    this.ready = false;
    this.planet = null;
    this.close = [];
    this.footed.clear();
    this.heaps.clear();
    this.walls.clear();
    this.far.clear();
    this.looked.set(Infinity, 0, 0);
    this.groundContacts.length = 0;
    this.contactRevision++;
    this.count = 0;
    this.previousAt = null;
    this.drift.set(0, 0, 0);
    this.buildTurn = 0;
    this.followUp = false;
    for (const tier of this.tiers) { tier.cells.clear(); tier.fresh.length = 0; tier.queue = []; tier.centre = null; }
    this.assigned.set(Infinity, 0, 0);
  }

  startWorker(byId) {
    if (typeof Worker === 'undefined') return;
    try {
      const url = new URL('./rock-worker.js', import.meta.url);
      url.search = new URL(import.meta.url).search;
      const worker = this.worker = new Worker(url, { type: 'module' });
      let heard = false;
      worker.onerror = worker.onmessageerror = event => {
        if (this.worker !== worker) return;
        this.stopWorker();
        if (heard || !scriptLost(event)) return;
        const { token } = this;
        scriptBack(url, this.losses = (this.losses ?? -1) + 1).then(() => {
          if (token === this.token && !this.worker) this.startWorker(byId);
        }, () => {});
      };
      worker.onmessage = ({ data }) => {
        if (this.worker !== worker) return;
        heard = true;
        if (data.far) {
          this.far.receive(data.far, () => { if (this.worker === worker) worker.postMessage({ took: 1 }); });
          return;
        }
        this.busy = false;
        this.accept(data.stones, byId);
        this.walls.accept(data.walls);
        // Keep a single batch in flight. One refill can overlap the
        // next render without waiting a whole display interval.
        if (this.followUp) {
          this.followUp = false;
          this.dispatch(this.flightAltitude);
        }
      };
      const scans = groundScans(this.planet);
      const snapshot = rockSnapshot(this.planet, this.roles, this.tiers, this.walls.scans, scans);
      // Only this renderer's shader can tell a far stone from a near one.
      this.beyond = Boolean(webgpuPort('rock') && snapshot.paint);
      this.lost = rockCountry.uLost.value = LOST * Math.min(1, 0.4 + 0.6 * this.reach);
      rockCountry.uDust.value = this.planet.airless ? DUST_AIRLESS : this.planet.type === 'barren' ? DUST : 0;
      if (this.beyond) snapshot.far = { rings: farRings(this.planet.type === 'barren'), assets: [...byId.keys()], split: splitAt(this.reach), lost: this.lost, shore: this.shore };
      worker.postMessage(snapshot);
    } catch {
      this.stopWorker();
    }
  }

  stopWorker() {
    this.worker?.terminate();
    this.worker = null;
    this.busy = this.beyond = false;
    for (const tier of this.tiers) {
      tier.pending.clear();
      tier.local.length = 0;
      tier.wanted.clear();
      tier.centre = null; // rediscover outstanding jobs on fallback
    }
    this.far.clear();
    this.walls.recall();
  }

  // One bounded batch in flight. Synchronous work keeps serving the closest
  // holes while the worker handles the incoming strip, including fine litter.
  dispatch(alt) {
    if (!this.worker || this.busy) return;
    const stones = this.tiers.some(tier => tier.queue.length && (alt <= 1800 || tier.cell > 100));
    if (!stones && !this.walls.waiting) return;
    const jobs = this.tiers.map(tier => {
      if (tier.cell < 100 && alt > 1800) return [];
      // On a cold arrival keep the nearest cells available immediately
      // while the module and terrain snapshot are still loading.
      const compact = this.reach <= 0.65;
      const cells = tier.queue.splice(compact || tier.cells.size ? 0 : 4, compact ? 1 : tier.batch);
      for (const cell of cells) tier.pending.set(cell.key, cell);
      return cells;
    });
    // the walls are the skyline: they wait for the ground underfoot, not for the rest
    const walls = this.walls.take(stones && alt < 60 ? 5 : 12);
    if (![...jobs, ...walls].some(cells => cells.length)) return;
    this.busy = true;
    try { this.worker.postMessage({ stones: jobs, walls }); }
    catch { this.stopWorker(); }
  }

  accept(batch, byId) {
    for (const [i, cells] of batch.entries()) {
      const tier = this.tiers[i];
      for (const { key, origin, biome, middle, rocks } of cells) {
        const job = tier.pending.get(key);
        if (!job) continue;
        if (!tier.wanted.has(key)) { tier.pending.delete(key); continue; }
        if (origin) {
          // A building may have appeared while this batch was in flight.
          // Redo affected cells locally so excluded parent rocks cannot
          // leave their dependent debris behind.
          const cover = { planet: this.planet, radius: tier.cell, origin: _centre.fromArray(origin), revision: 0 };
          fieldFootprints(cover);
          if (this.reach <= 0.65 && this.worker) {
            // Resubmit only if the exclusion boxes changed while the worker was sampling.
            const boxes = cover.boxData?.subarray(0, cover.boxCount * 12);
            const old = job.exclusion?.boxes;
            if ((old?.length ?? 0) !== (boxes?.length ?? 0) || boxes?.some((v, k) => v !== old?.[k])) {
              job.exclusion = boxes?.length ? { origin, boxes: boxes.slice() } : null;
              tier.pending.delete(key);
              tier.queue.unshift(job);
              continue;
            }
          } else if (cover.boxCount) {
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
          if (rock.tint) rock.tint = new THREE.Color().fromArray(rock.tint);
        }
        rocks.biome = biome;
        if (middle) rocks.middle = { up: new THREE.Vector3().fromArray(middle.up), height: middle.height };
        tier.pending.delete(key);
        this.settle(tier, job, rocks[0]?.tint ? rocks : this.bedded(rocks));
      }
    }
  }

  // A cell is here. Its stones take a moment to come in.
  settle(tier, cell, rocks) {
    this.dirty = true;
    if (!rocks.length) { tier.cells.set(cell.key, []); return; }
    // Measure the actual roots, including cliffs. The first is a stable
    // centre even when a mesh is lifted to follow a changing terrain LOD.
    let span = 0;
    for (const rock of rocks) span = Math.max(span, rocks[0].root.distanceToSquared(rock.root));
    rocks.span = Math.sqrt(span) + 0.01;
    tier.cells.set(cell.key, rocks);
    tier.fresh.push({ cell, rocks });
  }

  build(tier, cell) {
    const planet = this.planet;
    return this.bedded(buildRockCell(planet, this.roles, tier, cell, (up, height, radius) => {
      const cover = { planet, origin: up.clone().multiplyScalar(planet.R + height), radius, revision: 0 };
      fieldFootprints(cover);
      if (cover.boxCount) return (root, pad) =>
        excludedRoot(cover.boxData, cover.boxCount, _v.copy(root).sub(cover.origin), pad);
    }));
  }

  // Stones are of the bedrock they broke from and lie in the soil that is there.
  bedded(rocks) {
    const scans = groundScans(this.planet);
    return paintCell(this.planet, rocks, (biome) => scans && (scans[biome] ?? scans.other));
  }

  // The ground's scans may arrive after the first stones: match them then.
  matchGround() {
    if (this.matched !== terrainScans.nearReady.value) {
      this.matched = terrainScans.nearReady.value;
      if (this.beyond) this.worker.postMessage({ scans: groundScans(this.planet) });
      this.stale = this.tiers.flatMap((tier) => [...tier.cells.values()].filter((rocks) => rocks.length));
      this.walls.matchGround();
      this.tintedAt.set(0, 0, 0);
    }
    const until = performance.now() + this.streamBudgetMs / 2;
    while (this.stale.length && performance.now() < until) {
      const rocks = this.stale.pop();
      this.bedded(rocks);
      this.dirty = true;
    }
  }

  // The chips of a woodland floor (vegetation/woodland-floor.js) are these same
  // scans, coloured for wherever the walker is. It holds on to the colours.
  tintLoose(camLocal) {
    if (this.tint.size === this.assets.length && this.tintedAt.distanceToSquared(camLocal) < 30 * 30) return;
    this.tintedAt.copy(camLocal);
    bedrockColour(this.planet, _up, this.planet.height(_up, 1e4), _colour);
    for (const asset of this.assets) {
      if (!this.tint.has(asset)) this.tint.set(asset, new THREE.Color());
      stoneTint(asset, _colour, this.tint.get(asset), this.planet.airless ? 0 : WASHED);   // (nothing has washed those)
    }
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
    const radius = tier.radius + tier.padding + offset + stride;
    if (this.reuseCells) {
      if (!(tier.wanted instanceof CellWindow)) tier.wanted = new CellWindow();
      tier.wanted.refresh(_centre, p, tier.cell, radius, tier.cells, tier.pending, tier.queue);
    } else {
      if (!(tier.wanted instanceof Set)) tier.wanted = new Set();
      tier.wanted.clear();
      tier.queue.length = 0;
      for (const cell of discover(_centre, p, tier.cell, radius, false)) {
        tier.wanted.add(cell.key);
        if (!tier.cells.has(cell.key) && !tier.pending.has(cell.key)) tier.queue.push(cell);
      }
    }
    for (const key of tier.cells.keys()) {
      if (!tier.wanted.has(key)) { tier.cells.delete(key); this.dirty = true; }
    }
    // Sort only the unbuilt fringe. The projected centre puts incoming
    // cells ahead of equal-distance ones already behind the ship.
    tier.queue.sort((a, b) => a.distance - b.distance);
  }

  layShingle(planet, camLocal, alt) {
    if (this.shingle && this.shingle.planet !== planet) { this.shingle.dispose(); this.shingle = null; }
    if (this.reach <= 0.65 || !planet?.landform || alt > 90) { this.shingle?.hide(); return; }
    if (!shingle && webgpuPort('world-renderer')) askShingle(planet, visit(this, planet, 3000).signal);
    if (!this.shingle && shingle?.ShingleStones?.suits(planet)) this.shingle = new shingle.ShingleStones(planet);
    this.shingle?.update(camLocal, alt);
  }

  // The shoots of the moss on these stones and on the feet of the trees (webgpu/world/moss-shoots.js).
  layMoss(planet, camLocal, alt) {
    if (this.moss && this.moss.planet !== planet) { this.moss.dispose(); this.moss = null; }
    if (!planet || alt > 60) { this.moss?.hide(); return; }
    if (!moss && webgpuPort('world-renderer')) askMoss(planet, visit(this, planet, 3000).signal);
    if (!this.moss && moss?.MossShoots?.suits(planet)) this.moss = new moss.MossShoots(planet, this.growth);
    this.moss?.update(camLocal, alt, this.close);
  }

  update(planet, camLocal, alt, budgetMs = this.streamBudgetMs) {
    if (this.visit && (planet !== this.visit.planet || alt > 100000)) visit(this, null);
    this.layShingle(planet, camLocal, alt);
    const wanted = planet && alt < SHOW_BELOW ? planet : null;
    if (wanted !== this.planet) { if (wanted) this.setPlanet(wanted); else this.clear(); }
    if (!this.planet || !this.ready) return;
    const start = performance.now();
    if (this.retire && start > this.retire.at) { retireScans(this.retire.lib, this.retire.ids); this.retire = null; }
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
    this.matchGround();
    this.tintLoose(camLocal);
    if (!this.worker) this.walls.build();
    this.walls.update(camLocal, start);
    // A long near queue must not starve crags and ground litter.
    let built = 0, empty = 0;
    const order = planet.type === 'barren' ? BARREN_ORDER : BUILD_ORDER;
    const backgroundPlacement = this.reach <= 0.65 && this.worker;
    while (!backgroundPlacement && empty < order.length && (!built || performance.now() - start < budgetMs)) {
      const tier = this.tiers[order[this.buildTurn]];
      this.buildTurn = (this.buildTurn + 1) % order.length;
      if ((!tier.queue.length && !tier.local.length) || (tier.cell < 100 && alt > 1800)) { empty++; continue; }
      // On a fast flyover the near strip will move on before most of
      // its stones can be drawn. Keep generating it in the worker, but
      // spend main-thread time on crags and the imminent landing zone.
      const ahead = this.worker && this.drift.lengthSq() > 80 ** 2 && !tier.local.length;
      if (ahead && (alt > tier.radius + 100 || performance.now() - start >= budgetMs)) {
        empty++;
        continue;
      }
      const cell = tier.local.shift() || tier.queue.shift();
      tier.pending.delete(cell.key);
      if (!tier.wanted.has(cell.key)) continue;
      empty = 0;
      this.settle(tier, cell, this.build(tier, cell));
      built++;
    }
    if (this.beyond) {
      rockCountry.uNow.value = this.seconds(start);
      const stride = Math.max(48, alt * 0.05), speed = this.drift.length();
      // (one that has slowed down has time again for what it was too fast for)
      if (this.looked.distanceTo(camLocal) > stride || speed < 0.5 * this.hurry) {
        this.looked.copy(camLocal);
        this.hurry = speed > 60 ? speed : 0;
        const run = _v.copy(this.drift).setLength(speed > 1 ? stride + Math.min(AHEAD * speed, FURTHEST_AHEAD) : 0);
        this.worker.postMessage({ look: { up: _up.toArray(), alt, at: camLocal.toArray(), run: run.toArray(), speed } });
      }
      this.far.update(camLocal, rockCountry.uNow.value);
      if (this.shore) spreadShore(this.far, camLocal, rockCountry.uNow.value);
      rockCountry.uScatterCam.value.copy(camLocal).sub(this.far.origin ?? camLocal);
      if (this.shore) clearShore(this.clearing?.planet === planet ? this.clearing : null, this.far.origin);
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
    this.heaps.update(planet, camLocal, this.footed);
    this.layMoss(planet, camLocal, alt);
  }

  // A far stone goes when the walker's own has come in at its place, and not
  // before: tell the shader how near to the eye the first gap in each tier is.
  handOver(camLocal, now, slack) {
    const { uHand, uHandBlocks } = rockCountry, { R } = this.planet;
    _up.copy(camLocal).normalize();
    for (const tier of this.tiers) {
      let clear = tier.centre && !(now - this.publishedAt < SETTLED) ? 0.9 * tier.radius : 0;
      const gap = ({ face, x, y, n }) => {
        clear = Math.min(clear, direction(face, x + 0.5, y + 0.5, n, _w).distanceTo(_up) * R - tier.cell - slack);
      };
      tier.queue.forEach(gap);
      tier.local.forEach(gap);
      for (const cell of tier.pending.values()) gap(cell);
      tier.fresh = tier.fresh.filter(({ cell, rocks }) => tier.cells.get(cell.key) === rocks && !(now - rocks.since >= SETTLED));
      for (const { cell } of tier.fresh) gap(cell);
      clear = Math.max(0, clear);
      if (tier.kin < 4) uHand.value.setComponent(tier.kin, clear);
      else uHandBlocks.value = clear;
    }
  }

  // Hand every rock to the mesh of its level of detail.
  assign(camLocal, alt) {
    const lighter = this.planet.airless ? DUST_AIRLESS : DUST;
    const grove = groveAt(this.planet);
    this.dirty = false;
    this.assigned.copy(camLocal);
    if (this.origin.distanceToSquared(camLocal) > 1200 * 1200) {
      this.origin.copy(camLocal);
      for (const mesh of this.meshes) mesh.position.copy(this.origin);
    }
    for (const mesh of this.meshes) mesh.count = 0;
    this.close.length = 0;
    this.footed.clear();
    let contacts = 0, changed = false, seating = 0;
    let count = 0;
    const lod = this.planet.lod, turn = this.turn = (this.turn + 1) & 7, now = performance.now();
    const slack = this.slack = Math.max(6, alt * 0.025) + 4;     // what the eye may move before the next time
    if (this.beyond) this.handOver(camLocal, now, slack);
    const clear = this.clearing?.planet === this.planet && this.clearing.amount > 0 ? this.clearing : null;
    for (const tier of this.tiers) {
      if (tier.cell < 100 && alt > 1800) continue;
      // rockPresence ends by the padded rim. The far handoff can extend
      // past it by the motion allowance. Keep visiting fading cells until
      // the normal assignment stops requesting another update.
      const limit = Math.max(tier.radius + tier.padding, tier.radius * 1.05 + slack);
      for (const rocks of tier.cells.values()) {
        if (!rocks.length) continue;
        rocks.since ??= now;
        if (now - rocks.since >= SETTLED && now - this.publishedAt >= SETTLED &&
            rocks[0].root.distanceToSquared(camLocal) > (limit + rocks.span) ** 2) continue;
        for (const rock of rocks) {
          if (!rock.asset.meshes) continue;
          const distance = rock.root.distanceTo(camLocal), twin = this.beyond && rock.asset.fades && !rock.asset.wood;
          // A rock is drawn as far as it can be made out, and comes in over the last stretch.
          // (Larger and larger, for the eye that stays at such a distance would see through a grain.)
          let grown = rockPresence(distance, rock.reach, rock.asset.flat, tier.radius, tier.padding, tier.regolith);
          if (grove && rock.asset.role === 'log' && distance < 76 && grove.intersectsTrunk(rock)) {
            grown *= smooth(52,76,distance);
          }
          // A ship comes down on its pad whatever lay there: rocks under the hull go into the ground as it settles.
          let raised = 1;
          if (clear && !rock.asset.flat) {
            const from = rock.root.distanceTo(clear.at) - rock.footprint;
            if (from < clear.radius) raised = 1 - clear.amount * (1 - smooth(clear.radius * 0.7, clear.radius, from));
          }
          const age = now - Math.max(rocks.since, rock.asset.since);
          let come = 1;
          if (age < SETTLED && rock.asset.fades) {
            come = smooth(0, SETTLED, age);
            this.dirty = true;
          }
          let shown = come;
          if (distance < 540 && !rock.asset.flat && rock.footprint * raised * grown * shown > 0.45) {
            const r = rock.footprint * raised * grown * shown;
            if (this.groundContacts[contacts] !== rock || Math.abs(rock.contactRadius - r) > 0.1) {
              changed = true;
              rock.contactRadius = r;
            }
            this.groundContacts[contacts++] = rock;
          }
          // Its far one has taken over from it out there.
          const hand = twin ? handAt(rock.sight, tier.radius) : Infinity;
          if (twin) { shown = distance < hand * 1.05 + slack ? come : 0; grown = 1; }
          if (shown < 0.02 || raised * grown < 0.04) continue;
          // Without the dither (WebGL) they come in whole, each at its own distance.
          if (shown < 1 && !rock.asset.fades) {
            if (shown < (rock.turn + 0.5) / 8) continue;
            shown = 1;
          }
          // Far ground is drawn coarser than it is walked on. A distant rock
          // stands on the ground as drawn, or it would hang over it or sink.
          // (Further out all of them are drawn a little toward the eye instead: rock-wgsl.js.)
          if (!rock.seated && distance < SEATED) {
            // (those at one's feet first)
            if (seating < (distance < 30 ? SEAT_MS : SEAT_MS / 2)) { const from = performance.now(); seatRock(rock, lod, this.planet.maxLevel); seating += performance.now() - from; } else this.dirty = true;
          }
          const lift = rockLift(rock, lod, distance, turn) * (twin ? 1 - smooth(hand * 0.6, hand * 0.95, distance) : 1);
          const level = rockLevel(rock, distance / rock.reach);
          const mesh = rock.asset.meshes[level];
          const i = mesh.count;
          if (i >= mesh.instanceMatrix.count) continue;
          rock.level = level;
          if (distance < HEAP_REACH && rock.asset.fades && raised === 1 && distance < heapReach(rock, rocks.biome)) this.footed.set(rock, rocks.biome);
          _m.compose(_v.copy(rock.root).sub(this.origin).addScaledVector(rock.up, lift), rock.quaternion,
            _s.set(rock.scale * raised, rock.tall * raised, rock.scale * raised).multiplyScalar(grown));
          if (rock.asset.fades) {   // (rock-lanes.js)
            _m.elements[3] = 1 - shown;
            _m.elements[7] = rock.soil;
            _m.elements[11] = rock.cover;
            _m.elements[15] = rock.bed;
          }
          _m.toArray(mesh.instanceMatrix.array, i * 16);
          // A few pixels of shadowed basalt otherwise read as black dots
          // against sunlit dust. Match the unresolved mineral tint gradually
          // across mesh levels, leaving close-up scan contrast untouched.
          const dust = tier.regolith ? smooth(36, 235, distance / (rock.sight ?? rock.reach)) : 0;
          _colour.copy(rock.tint).multiplyScalar(rock.shade * (1 + lighter * dust))
            .toArray(mesh.instanceColor.array, i * 3);
          mesh.count = i + 1;
          count++;
          if (distance < rock.reach + 40 && !rock.asset.flat && rock.reach > 0.35 && raised * grown * shown > 0.6) {
            rock.renderScale = raised;
            rock.renderLift = lift;
            this.close.push(rock);
          }
        }
      }
    }
    if (this.shore && alt < 40) woodAbout(this.far, camLocal, this.close);
    if (changed || contacts !== this.groundContacts.length) this.contactRevision++;
    this.groundContacts.length = contacts;
    this.count = count;
    for (const mesh of this.meshes) {
      publishScanBatch(mesh, 'stone');
      mesh.boundingSphere = null;
    }
  }

  setWetness(amount) {
    const drawn = this.meshes.length + this.walls.meshes.length;
    if (this.wetness === amount && this.wetMeshes === drawn) return;
    this.wetness = amount;
    this.wetMeshes = drawn;
    for (const asset of [...this.assets, ...this.walls.scans]) {
      const { material, dryColor, dryRoughness } = asset;
      if (!material) continue;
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

  // How far above a place in the air the walls over it reach, for a ship; and
  // whether one stands in the way of its setting down.
  cliffHeight(planet, local) { return this.walls.heightOver(planet, local); }
  clearPad(planet, local) { return this.walls.clearPad(planet, local); }

  // A walker steps onto what is low enough, stands on what they land on, and
  // is turned aside by the rest.
  resolveWalk(walk) {
    if (walk.planet !== this.planet) return;
    this.walls.resolveWalk(walk);
    if (!this.close.length) return;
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
      if (above <= STEP && walk.vR <= 0.5) { lift = Math.max(lift, above); continue; }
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
