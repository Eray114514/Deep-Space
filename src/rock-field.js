// Scanned rocks on the ground: stones in the grass, boulders alone and in
// fields, shelves of bedrock, crags on the hillsides, pebbles and rubble at
// their feet.
//
// Placement is a pure function of the planet and a cell of its surface, so a
// boulder is where it was when you come back. The meshes are the packages
// tools/import-megascans-rock.mjs writes (src/rock-catalog.js says where they
// come from); a game that cannot fetch them has no rocks and no errors.
//
// Rocks are few next to grass, so they are placed on the CPU and drawn as
// ordinary instanced meshes with the standard material, one mesh for each
// rock at each level of detail. That works on both renderers.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { ROCKS_LOCAL, ROCKS_PUBLISHED } from './rock-catalog.js';
import { webgpuPort } from './webgpu/registry.js';
import { direction, discover, mixBits } from './vegetation/surface-cells.js';
import { excludedRoot, fieldFootprints } from './vegetation/plant-footprints.js';

// Which rocks a kind of world has. A world's rocks are of one country: grey
// granite under moss and lichen where it is green, sandstone in a desert,
// lava on a dead or burning world. `tint` is how far they take the colour of
// the world's own rock; `kin` how far they are drawn toward one another's.
const TEMPERATE = {
  stone: ['lichened_forest_boulder', 'granite_rock', 'sharp_granite'], woodStone: ['lichened_forest_boulder', 'forest_cluster_rock'],
  shoreStone: ['beach_rock', 'granite_rock'], boulder: ['mossy_forest_boulder', 'tundra_boulder'],
  shore: ['nordic_beach_boulder'], ledge: ['beach_shelf'], outcrop: ['beach_crag'],
  snow: ['snowy_rocks', 'rocky_snow_pile'], pebbles: ['coast_pebbles'], rubble: ['limestone_rubble'], tint: 0, kin: 0.55,
  // a wood's dead: trunks where they fell, stumps and snags where they stood, branches everywhere
  log: ['mossy_log', 'fallen_trunk', 'uprooted_tree'], stump: ['mossy_stump'], snag: ['birch_snag'], stick: ['dead_branch'],
};
const SANDSTONE = {
  stone: ['canyon_sandstone_boulder', 'sandstone_boulder_a', 'sandstone_boulder_b'],
  boulder: ['sandstone_boulder_c', 'sandstone_boulder_a', 'sandstone_boulder_b'],
  ledge: ['desert_ledge', 'quarry_shelf'], outcrop: ['sandstone_butte', 'quarry_wall'],
  pebbles: ['coast_pebbles'], rubble: ['limestone_rubble'], tint: 0.6, kin: 0,
};
const VOLCANIC = {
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
const ROLES = ['stone', 'woodStone', 'shoreStone', 'boulder', 'shore', 'ledge', 'outcrop', 'snow', 'pebbles', 'rubble',
  'log', 'stump', 'snag', 'stick'];
const WOOD = new Set(['log', 'stump', 'snag', 'stick']);
// Chance that one place of a near cell holds dead wood.
const DEADWOOD = { forest: 0.1, grass: 0.003 };
// ground with no turf over it, where broken stone lies in the open
const BARE = new Set(['dryland', 'rock', 'sand', 'ice', 'ember', 'ash', 'regolith']);
// Chance that one place of a cell holds a rock on plain, level ground of
// each biome, before boulder fields and slopes raise it.
const NEAR = {
  grass: 0.045, forest: 0.07, dryland: 0.11, rock: 0.2, shore: 0.16, snow: 0.035, sand: 0.05,
  ice: 0.09, ember: 0.16, ash: 0.26, regolith: 0.24, slime: 0.08, weird: 0.08,
};
const FAR = {
  grass: 0.07, forest: 0.05, dryland: 0.14, rock: 0.24, shore: 0.1, snow: 0.12, sand: 0.14,
  ice: 0.16, ember: 0.2, ash: 0.34, regolith: 0.26, slime: 0.1, weird: 0.1,
};
// Pebbles and rubble lying loose, where no rock stands over them.
const LITTER = {
  grass: 0, forest: 0.012, dryland: 0.1, rock: 0.2, shore: 0.3, snow: 0, sand: 0.05,
  ice: 0.03, ember: 0.14, ash: 0.2, regolith: 0.22, slime: 0.05, weird: 0.05,
};
const TIERS = [
  { cell: 32, lanes: 6, radius: 340, salt: 0x51ed270b },
  { cell: 256, lanes: 2, radius: 3200, salt: 0x2f6b1d93 },
  { cell: 16, lanes: 3, radius: 110, salt: 0x6d2b79f5, litter: true },
];
// how long a rock laid in each part is, along its longest side, in metres
const SIZE = { stone: [0.45, 1.7], woodStone: [0.45, 1.7], shoreStone: [0.4, 1.3], boulder: [1.4, 4.8], shore: [1.6, 4.4],
  ledge: [2.4, 7], outcrop: [7, 26], snow: [3, 9], cobble: [0.14, 0.42], pebbles: [0.7, 1.5], rubble: [1.3, 2.9],
  log: [1.5, 6.5], stump: [1.1, 2.2], snag: [1.8, 3.8], stick: [0.8, 2.4] };
const STRETCH = [0.4, 3.2];   // no scan is laid smaller or larger than this many times its own size
// how far a rock leans into the slope it lies on
const SETTLE = { stone: 0.85, woodStone: 0.85, shoreStone: 0.85, boulder: 0.6, shore: 0.6, ledge: 0.9, outcrop: 0.3, snow: 0.9, cobble: 0.85, pebbles: 1, rubble: 1,
  log: 1, stump: 0.35, snag: 0.12, stick: 1 };
const CAPACITY = { stone: 2600, boulder: 1400, ledge: 500, outcrop: 360, snow: 500, scatter: 2400,
  log: 500, stump: 300, snag: 200, stick: 900 };
const SHOW_BELOW = 9000;
const SEEN = 300;       // a rock is drawn out to this many times its own size
const SEEN_FLAT = 110;  // and what lies flat on the ground less far
const STEP = 0.5;      // a walker steps up this much without jumping

const loader = new GLTFLoader();
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _east = new THREE.Vector3(), _north = new THREE.Vector3();
const _normal = new THREE.Vector3(), _up = new THREE.Vector3(), _centre = new THREE.Vector3();
const _q = new THREE.Quaternion(), _yaw = new THREE.Quaternion(), _m = new THREE.Matrix4(), _s = new THREE.Vector3();
const _colour = new THREE.Color();
const Y = new THREE.Vector3(0, 1, 0);
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const unit = (seed, k) => (mixBits((seed + Math.imul(k, 0x9e3779b9)) >>> 0) >>> 8) / 16777216;

// Smooth noise over metres, the same wherever it is asked.
function lattice(x, y, z, salt) {
  return (mixBits((Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(z, 0xcb1ab31f) ^ salt) >>> 0) >>> 8) / 16777216;
}
function noise(x, y, z, salt) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), uz = fz * fz * (3 - 2 * fz);
  const at = (a, b, c) => lattice(ix + a, iy + b, iz + c, salt);
  const mix = (a, b, t) => a + (b - a) * t;
  return mix(mix(mix(at(0, 0, 0), at(1, 0, 0), ux), mix(at(0, 1, 0), at(1, 1, 0), ux), uy),
    mix(mix(at(0, 0, 1), at(1, 0, 1), ux), mix(at(0, 1, 1), at(1, 1, 1), ux), uy), uz);
}

function tangents(up, east, north) {
  east.set(-up.y, up.x, 0);
  if (east.lengthSq() < 1e-6) east.set(1, 0, 0);
  east.addScaledVector(up, -east.dot(up)).normalize();
  north.crossVectors(up, east);
}

function directory() {
  const choice = new URLSearchParams(globalThis.location?.search ?? '').get('rocks');
  if (choice === '0') return null;
  return globalThis.__NMS_DEV_SERVER__ && choice !== 'published' ? ROCKS_LOCAL : ROCKS_PUBLISHED;
}

let library;
// What is published, or null where there is nothing to fetch.
function manifest() {
  const base = directory();
  library ??= !base ? Promise.resolve(null) : fetch(base + 'manifest.json', { cache: 'no-cache', signal: AbortSignal.timeout(8000) })
    .then((response) => response.ok ? response.json() : null)
    .then((json) => json?.rocks ? { base, rocks: json.rocks, loaded: new Map() } : null)
    .catch(() => null);
  return library;
}

function loadRock(lib, id) {
  if (!lib.rocks[id]) return Promise.resolve(null);
  if (!lib.loaded.has(id)) {
    lib.loaded.set(id, loader.loadAsync(lib.base + lib.rocks[id].file).then((gltf) => {
      const levels = [];
      gltf.scene.traverse((node) => { if (node.isMesh) levels.push(node); });
      const material = levels[0].material;
      for (const map of [material.map, material.normalMap, material.roughnessMap]) if (map) map.anisotropy = 8;
      material.metalnessMap = null;
      material.metalness = 0;
      webgpuPort('standard-material')?.(material, true);
      const about = gltf.scene.userData;
      const [sx, sy, sz] = about.size;
      return { id, role: lib.rocks[id].role, about, material, geometries: levels.map((mesh) => mesh.geometry),
        reach: Math.hypot(sx, sy, sz) / 2, footprint: Math.max(sx, sz) / 2, longest: Math.max(sx, sy, sz),
        flat: lib.rocks[id].role === 'scatter' || lib.rocks[id].role === 'stick', wood: WOOD.has(lib.rocks[id].role),
        mean: new THREE.Color(...about.mean) };
    }).catch(() => null));
  }
  return lib.loaded.get(id);
}

// The top of a rock over a point of its own floor, in its own metres.
function topAt(grid, x, z) {
  const i = Math.floor((x - grid.x0) / grid.cell), j = Math.floor((z - grid.z0) / grid.cell);
  if (i < 0 || j < 0 || i >= grid.nx || j >= grid.nz) return -Infinity;
  const top = grid.top[j * grid.nx + i];
  return top === -32768 ? -Infinity : top / 100;
}

export class RockField {
  constructor({ reach = 1, streamBudgetMs = 1 } = {}) {
    this.reach = reach;
    this.streamBudgetMs = streamBudgetMs;
    this.planet = null;
    this.assets = [];            // loaded rocks of this planet's set
    this.meshes = [];
    this.tiers = TIERS.map((tier) => ({ ...tier, radius: tier.radius * reach, cells: new Map(), queue: [], centre: null }));
    this.origin = new THREE.Vector3();
    this.assigned = new THREE.Vector3(Infinity, 0, 0);
    this.close = [];
    this.dirty = false;
    this.token = 0;
    this.count = 0;
    this.turn = 0;
    this.assignedAt = 0;
    // { planet, at, radius, amount }: ground a ship has set down on. What stood there is under it.
    this.clearing = null;
  }

  setPlanet(planet) {
    this.clear();
    this.planet = planet;
    const set = planet && SETS[planet.type];
    if (!set) return;
    this.set = set;
    const token = ++this.token;
    const ids = [...new Set(ROLES.flatMap((role) => set[role] || []))];
    manifest().then((lib) => lib && Promise.all(ids.map((id) => loadRock(lib, id)))).then((assets) => {
      if (!assets || token !== this.token || this.planet !== planet) return;
      const byId = new Map(assets.filter(Boolean).map((asset) => [asset.id, asset]));
      this.roles = {};
      for (const role of ROLES) {
        this.roles[role] = (set[role] || []).map((id) => byId.get(id)).filter(Boolean);
      }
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
          const level = 1 + (Math.min(1.7, Math.max(0.45, want / have)) - 1) * 0.7;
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
        const capacity = CAPACITY[asset.role];
        asset.meshes = asset.geometries.map((geometry, level) => {
          const mesh = new THREE.InstancedMesh(geometry, asset.material, capacity);
          mesh.name = `rock:${asset.id}:${level}`;
          mesh.userData.vegetationKind = 'stone';
          mesh.count = 0;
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
      }
      this.assets = [...byId.values()];
      this.ready = this.assets.length > 0;
      this.dirty = true;
    });
  }

  clear() {
    this.token++;
    for (const mesh of this.meshes) {
      mesh.parent?.remove(mesh);
      mesh.dispose();
    }
    this.meshes = [];
    this.assets = [];
    this.ready = false;
    this.planet = null;
    this.close = [];
    this.count = 0;
    for (const tier of this.tiers) { tier.cells.clear(); tier.queue = []; tier.centre = null; }
    this.assigned.set(Infinity, 0, 0);
  }

  // Every rock of one cell. Heights come from the same field the walker stands on.
  build(tier, cell) {
    const p = this.planet, full = p.fullMaxFreq, rocks = [];
    const far = tier.cell > 100, litter = !!tier.litter;
    direction(cell.face, cell.x + 0.5, cell.y + 0.5, cell.n, _centre);
    const h0 = p.height(_centre, full);
    if (p.hasLiquid && h0 < p.seaLevel - 2) return rocks;
    const biome = p.biomeAt(_centre, h0);
    const base = (litter ? LITTER : far ? FAR : NEAR)[biome];
    if (!base) return rocks;
    tangents(_centre, _east, _north);
    const span = tier.cell * 0.3;
    const hx = p.height(_v.copy(_centre).addScaledVector(_east, span / p.R).normalize(), full);
    const hz = p.height(_v.copy(_centre).addScaledVector(_north, span / p.R).normalize(), full);
    const slope = Math.hypot(hx - h0, hz - h0) / span;
    const steep = smooth((p.pal?.slopeLo ?? 0.08) * 0.8, (p.pal?.slopeHi ?? 0.24) * 1.6, slope);
    const seed = mixBits((Math.imul(cell.face + 1, 0x9e3779b1) ^ Math.imul(cell.x, 0x85ebca77) ^ Math.imul(cell.y, 0xc2b2ae3d) ^ p.intSeed ^ tier.salt) >>> 0);
    const x = _centre.x * p.R, y = _centre.y * p.R, z = _centre.z * p.R;
    // Rocks come in fields: where bedrock is near the surface there are many, of every size.
    const field = far ? noise(x / 2400, y / 2400, z / 2400, p.intSeed ^ 0x77)
      : 0.62 * noise(x / 410, y / 410, z / 410, p.intSeed ^ 0x33) + 0.38 * noise(x / 97, y / 97, z / 97, p.intSeed ^ 0x55);
    const patch = far ? smooth(0.55, 0.78, field) : smooth(0.6, 0.76, field);
    const chance = litter ? Math.min(0.6, base * (0.25 + 2.2 * patch + 1.5 * steep))
      : Math.min(far ? 0.3 : 0.42, base * (far ? 0.04 + 0.55 * patch + 2.2 * steep : 0.07 + 2.6 * patch + 1.7 * steep));
    // camps, pads and buildings keep their ground clear
    const cover = { planet: p, origin: _w.copy(_centre).multiplyScalar(p.R + h0).clone(), radius: tier.cell, revision: 0 };
    fieldFootprints(cover);

    // `within` narrows the part's range of sizes to a share of it, from the small end
    const place = (role, s, t, lane, within = 1) => {
      const list = this.roles[role];
      if (!list?.length) return null;
      const laneSeed = mixBits((seed ^ Math.imul(lane + 1, 0x27d4eb2f)) >>> 0);
      direction(cell.face, cell.x + s, cell.y + t, cell.n, _up);
      const h = p.height(_up, full);
      if (p.hasLiquid && h < p.seaLevel - 0.4) return null;
      const asset = list[Math.floor(unit(laneSeed, 3) * list.length) % list.length];
      const u = unit(laneSeed, 4);
      const [sizeLo, sizeHi] = SIZE[role];
      const scale = Math.min(STRETCH[1], Math.max(role === 'cobble' ? 0.14 : STRETCH[0], sizeLo * (sizeHi / sizeLo) ** (u * u * within) / asset.longest));
      const footprint = asset.footprint * scale;
      const root = new THREE.Vector3().copy(_up).multiplyScalar(p.R + h);
      if (cover.boxCount && excludedRoot(cover.boxData, cover.boxCount, _v.copy(root).sub(cover.origin), footprint + 1.5)) return null;
      // the ground under it, over its own width
      tangents(_up, _east, _north);
      const reach = Math.max(0.5, footprint * 0.7);
      const ex = p.height(_v.copy(_up).addScaledVector(_east, reach / p.R).normalize(), full) - h;
      const ez = p.height(_v.copy(_up).addScaledVector(_north, reach / p.R).normalize(), full) - h;
      _normal.copy(_up).multiplyScalar(reach).addScaledVector(_east, -ex).addScaledVector(_north, -ez).normalize();
      const lean = SETTLE[role];
      const axis = new THREE.Vector3().copy(_up).lerp(_normal, lean).normalize();
      const tilt = Math.hypot(ex, ez) / reach;
      let sink = (1 - lean) * tilt * footprint + (asset.flat ? 0.02 + 0.12 : 0.05) * asset.about.size[1] * scale;
      // on level ground only the head of a crag stands out of the turf, a tor
      if (role === 'outcrop') sink += (0.18 + 0.3 * unit(laneSeed, 10)) * (1 - smooth(0.1, 0.4, tilt)) * asset.about.size[1] * scale;
      root.addScaledVector(axis, -sink);
      const quaternion = new THREE.Quaternion().setFromUnitVectors(Y, axis)
        .multiply(_yaw.setFromAxisAngle(Y, unit(laneSeed, 5) * Math.PI * 2));
      const tall = scale * (asset.flat ? 1 : 0.88 + 0.26 * unit(laneSeed, 6));
      const rock = { asset, root, quaternion, inverse: quaternion.clone().invert(), scale, tall,
        up: _up.clone(), ground: p.R + h, lift: null, turn: laneSeed & 7, footprint,
        reach: asset.reach * Math.max(scale, tall), shade: 0.84 + 0.24 * unit(laneSeed, 7) };
      rocks.push(rock);
      return rock;
    };
    // What a rock has shed lies about its foot: pebbles and rubble, half under its edge.
    // Water-worn pebbles lie by water, rubble on open ground, and single small stones anywhere.
    const loose = (laneSeed) => biome === 'shore' && this.roles.pebbles?.length && unit(laneSeed, 30) < 0.6 ? 'pebbles'
      : BARE.has(biome) && this.roles.rubble?.length && unit(laneSeed, 30) < 0.4 ? 'rubble' : 'cobble';
    const shed = (rock, s, t, lane, most) => {
      if (!rock || rock.asset.flat || rock.asset.wood) return;
      const laneSeed = mixBits((seed ^ Math.imul(lane + 1, 0x7feb352d)) >>> 0);
      const count = Math.floor(unit(laneSeed, 0) * (most + 1));
      for (let k = 0; k < count; k++) {
        const angle = unit(laneSeed, 1 + k) * Math.PI * 2, out = rock.footprint * (0.75 + 0.4 * unit(laneSeed, 9 + k)) / tier.cell;
        place(loose(laneSeed + k), s + Math.cos(angle) * out, t + Math.sin(angle) * out, 1000 + lane * 8 + k);
      }
    };

    const n = tier.lanes;
    const deadwood = !far && !litter && this.roles.log?.length ? DEADWOOD[biome] ?? 0 : 0;
    for (let lane = 0; lane < n * n; lane++) {
      const laneSeed = mixBits((seed ^ Math.imul(lane + 1, 0x165667b1)) >>> 0);
      if (unit(laneSeed, 13) < deadwood) {
        const kind = unit(laneSeed, 14);
        place(kind < 0.44 ? 'stick' : kind < 0.76 ? 'log' : kind < 0.92 ? 'stump' : 'snag',
          (lane % n + unit(laneSeed, 15)) / n, (Math.floor(lane / n) + unit(laneSeed, 16)) / n, 500 + lane);
      }
      if (unit(laneSeed, 0) >= chance) continue;
      const s = (lane % n + unit(laneSeed, 1)) / n, t = (Math.floor(lane / n) + unit(laneSeed, 2)) / n;
      const pick = unit(laneSeed, 8);
      const snowy = biome === 'snow' && this.roles.snow?.length > 0;
      if (litter) {
        place(loose(laneSeed), s, t, lane);
      } else if (far) {
        const crag = place('outcrop', s, t, lane);
        // a crag sheds: boulders lie about its foot
        const fallen = 2 + Math.floor(unit(laneSeed, 9) * 5);
        const around = ((crag?.footprint ?? 6) + 8) * 2 / tier.cell;
        for (let k = 0; k < fallen; k++) {
          place(snowy ? 'snow' : 'boulder', s + (unit(laneSeed, 20 + k) - 0.5) * around, t + (unit(laneSeed, 40 + k) - 0.5) * around, 100 + lane * 8 + k, 0.8);
        }
      } else if (biome === 'shore') {
        if (pick < 0.4) shed(place('shore', s, t, lane), s, t, lane, 2);
        else shed(place('shoreStone', s, t, lane), s, t, lane, 0.6);
      } else {
        const big = 0.14 + 0.2 * patch + 0.1 * steep, shelf = big + 0.03 + 0.1 * steep * patch;
        if (pick < big) shed(place(snowy ? 'snow' : 'boulder', s, t, lane), s, t, lane, snowy ? 0 : 3.6);
        else if (pick < shelf) shed(place(snowy ? 'snow' : 'ledge', s, t, lane), s, t, lane, snowy ? 0 : 3);
        else shed(place(biome === 'forest' ? 'woodStone' : 'stone', s, t, lane), s, t, lane, snowy ? 0 : 0.8);
      }
    }
    return rocks;
  }

  update(planet, camLocal, alt, budgetMs = this.streamBudgetMs) {
    const wanted = planet && alt < SHOW_BELOW ? planet : null;
    if (wanted !== this.planet) { if (wanted) this.setPlanet(wanted); else this.clear(); }
    if (!this.planet || !this.ready) return;
    const p = this.planet, start = performance.now();
    _up.copy(camLocal).normalize();
    for (const tier of this.tiers) {
      const near = tier.cell < 100;
      if (near && alt > 1800) continue;
      if (!tier.centre || tier.centre.distanceToSquared(camLocal) > (tier.cell * 0.5) ** 2) {
        (tier.centre ??= new THREE.Vector3()).copy(camLocal);
        const cells = discover(_up, p, tier.cell, tier.radius);
        const keep = new Set(cells.map((cell) => cell.key));
        for (const key of tier.cells.keys()) if (!keep.has(key)) { tier.cells.delete(key); this.dirty = true; }
        tier.queue = cells.filter((cell) => !tier.cells.has(cell.key));
      }
    }
    // nearest first, near rocks before far crags; always at least one cell a frame
    let built = 0;
    for (const tier of this.tiers) {
      while (tier.queue.length && (built === 0 || performance.now() - start < budgetMs)) {
        const cell = tier.queue.shift();
        tier.cells.set(cell.key, this.build(tier, cell));
        built++;
        this.dirty = true;
      }
    }
    const moved = this.assigned.distanceTo(camLocal), now = performance.now();
    // The ground goes on being drawn finer after the walker has stopped, so
    // rocks standing on the ground as drawn are looked at again while they stand still.
    const settle = now - this.assignedAt > 350;
    if ((settle || (this.dirty ? moved > 0.5 || built > 0 : moved > Math.max(3, alt * 0.05))) && now - this.assignedAt > 90) {
      this.assignedAt = now;
      this.assign(camLocal, alt);
    }
  }

  // Hand every rock to the mesh of its level of detail.
  assign(camLocal, alt) {
    this.dirty = this.tiers.some((tier) => tier.queue.length > 0);
    this.assigned.copy(camLocal);
    if (this.origin.distanceToSquared(camLocal) > 1200 * 1200) {
      this.origin.copy(camLocal);
      for (const mesh of this.meshes) mesh.position.copy(this.origin);
    }
    for (const mesh of this.meshes) mesh.count = 0;
    this.close.length = 0;
    let count = 0;
    const lod = this.planet.lod, turn = this.turn = (this.turn + 1) & 7;
    const clear = this.clearing?.planet === this.planet && this.clearing.amount > 0 ? this.clearing : null;
    for (const tier of this.tiers) {
      if (tier.cell < 100 && alt > 1800) continue;
      for (const rocks of tier.cells.values()) {
        for (const rock of rocks) {
          const distance = rock.root.distanceTo(camLocal);
          // A rock is drawn as far as it can be made out, and rises out of the
          // ground over the last stretch, far too small there to be seen doing it.
          const rim = Math.min(tier.radius, rock.reach * (rock.asset.flat ? SEEN_FLAT : SEEN));
          let grown = 1 - smooth(rim * 0.78, rim, distance);
          // A ship comes down on its pad whatever lay there: rocks under the hull go into the ground as it settles.
          if (clear && !rock.asset.flat) {
            const from = rock.root.distanceTo(clear.at) - rock.footprint;
            if (from < clear.radius) grown *= 1 - clear.amount * (1 - smooth(clear.radius * 0.7, clear.radius, from));
          }
          if (grown < 0.02) continue;
          // Far ground is drawn coarser than it is walked on. A distant rock
          // stands on the ground as drawn, or it would hang over it or sink.
          if (rock.turn === turn || rock.lift === null) {
            const shown = distance > 24 ? lod?.renderedRadiusAt?.(rock.up) : null;
            rock.lift = shown ? shown - rock.ground : 0;
          }
          const lift = rock.lift * smooth(24, 110, distance);
          const level = distance < rock.reach * 12 ? 0 : distance < rock.reach * 40 ? 1 : distance < rock.reach * 110 ? 2 : 3;
          const mesh = rock.asset.meshes[level];
          const i = mesh.count;
          if (i >= mesh.instanceMatrix.count) continue;
          _m.compose(_v.copy(rock.root).sub(this.origin).addScaledVector(rock.up, lift), rock.quaternion,
            _s.set(rock.scale * grown, rock.tall * grown, rock.scale * grown));
          _m.toArray(mesh.instanceMatrix.array, i * 16);
          _colour.copy(this.tint.get(rock.asset)).multiplyScalar(rock.shade).toArray(mesh.instanceColor.array, i * 3);
          mesh.count = i + 1;
          count++;
          if (distance < rock.reach + 40 && !rock.asset.flat && rock.reach > 0.35 && grown > 0.6) this.close.push(rock);
        }
      }
    }
    this.count = count;
    for (const mesh of this.meshes) {
      mesh.visible = mesh.count > 0;
      if (!mesh.visible) continue;
      // Only the active prefix changed. Uploading the entire capacity of
      // every LOD on each step can move megabytes for a handful of rocks.
      for (const a of [mesh.instanceMatrix, mesh.instanceColor]) {
        a.clearUpdateRanges();
        a.addUpdateRange(0, mesh.count * a.itemSize);
        a.needsUpdate = true;
      }
      mesh.boundingSphere = null;
    }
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
