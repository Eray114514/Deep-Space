// Scanned plants on the ground of a living world: ferns and broad-leaved
// weeds under its trees, flowers in drifts across its meadows, tussocks in the
// grass and on the high ground. In the wet lowlands of its tropics the same
// ground is rainforest floor: a carpet of heart-shaped leaves, ferns to the
// waist, clumps of philodendron, and cannas and great fronds overhead.
//
// Where a plant stands is a pure function of the planet and a cell of its
// surface, so a fern is where it was when you come back. Each kind grows where
// its ground is: by the cover of the wood, the wet of the country, the height
// of the land and the slope, the same fields the ground itself is painted by.
// Inside that ground a kind keeps to drifts and colonies of its own.
//
// The meshes are the packages tools/import-megascans-plant.mjs writes
// (src/plant-catalog.js says where they come from); a game that cannot fetch
// them has none of these plants and no errors.
//
// A plant is drawn at up to three levels: its mesh at arm's length, a lighter
// mesh across a clearing, two crossed pictures of it beyond. Nothing appears
// and nothing grows: over a band of distance one level is exchanged for the
// next through the grain of the screen, pixel by pixel (scatterKeep in
// scatter-wgsl.js), and at the far rim the last thins out of sight the same
// way. A walker sees a fern sharpen as it nears, not a fern come up out of the
// ground. They are drawn with the
// scatter material, so they sway in the same wind as the grass and lie down
// under the same boots.
//
// The field is made ahead of where the eye is going: a ship low over a meadow
// is fed the cells in front of it first.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { PLANTS_LOCAL, PLANTS_PUBLISHED } from './plant-catalog.js';
import { scanManifest } from './surface-scan-library.js';
import { webgpuPort } from './webgpu/registry.js';
import { applyWindSway } from './shaders.js';
import { VegetationFrame } from './vegetation-frame.js';
import { direction, discover, mixBits } from './vegetation/surface-cells.js';
import { excludedRoot, fieldFootprints } from './vegetation/plant-footprints.js';

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// What is drawn: a scanned plant, and how it is seen.
//   near, mid, far   how far each level is drawn, in metres (no mid: two levels)
//   sway             how far it moves in the wind
//   shade            how many of its levels cast a shadow
//   tone, pull       a scan's leaf is as dark as a leaf is; the grass it stands in is
//                    the world's own green. The plant is lit up to `tone` times as
//                    bright as that grass, and its green drawn `pull` of the way to
//                    it. A flower keeps its own colours: `gain` alone brightens it.
const DRAWN = [
  { id: 'lady_fern', near: 13, mid: 30, far: 95, sway: 0.045, shade: 1, tone: 0.62, pull: 0.35 },
  { id: 'bracken_fern', near: 13, far: 95, sway: 0.05, shade: 1, tone: 0.66, pull: 0.3 },
  { id: 'leather_fern', near: 10, mid: 24, far: 60, sway: 0.04, shade: 0, tone: 0.6, pull: 0.3 },
  { id: 'leafy_weeds', near: 9, far: 40, sway: 0.02, shade: 0, tone: 1.0, pull: 0.4 },
  { id: 'grass_clumps', near: 10, far: 55, sway: 0.07, shade: 0, tone: 0.9, pull: 0.5, fill: 0.42 },
  { id: 'tundra_grass', near: 9, far: 60, sway: 0.07, shade: 0, tone: 1.15, pull: 0, fill: 0.32 },
  { id: 'field_poppy', near: 8, far: 120, sway: 0.08, shade: 0, gain: 2.1 },
  { id: 'white_windflower', near: 8, far: 100, sway: 0.07, shade: 0, gain: 2.0 },
  { id: 'money_plant', near: 8, far: 40, sway: 0.02, shade: 0, tone: 0.74, pull: 0.3 },
  { id: 'xanadu', near: 12, mid: 30, far: 90, sway: 0.03, shade: 1, tone: 0.72, pull: 0.3 },
  { id: 'canna_lily', near: 15, mid: 40, far: 110, sway: 0.05, shade: 1, tone: 0.8, pull: 0.25 },
];

// What grows, and where. One plant may grow by several rules: the lady fern
// of a temperate wood is knee high and keeps to its drifts, the one on a
// rainforest floor is half as big again and nearly everywhere.
//   plant            which of the drawn plants
//   size             it is laid between these many times its scanned size
//   peak             plants to the square metre in the middle of a drift
//   drift            the drifts: their size in metres, and between which values of
//                    the field a drift's edge thickens to its middle
//   fine             clumps inside a drift, the same three numbers
//   stray            share of that density found anywhere the ground suits
//   tint             what its leaves are multiplied by: the green of a rainforest
//                    is deeper than the green of the grass the plants are lit to
//   vary             how far one plant's green may lean from the next one's, toward
//                    the yellow of a new leaf or the blue of an old one
//   keep             share of its plants still drawn as pictures in the distance.
//                    The small ones of a rainforest floor stand so thick that the
//                    rest are not missed: those shrink away where their meshes end
//   light            share of its plants that go from the near mesh straight to
//                    their picture: among as many again with a mesh across the
//                    clearing, a picture there is not told from one
//   suit(e)          how well the ground suits, 0 and up (past 1: thicker than its
//                    peak). e: wood (cover of the trees above), moist (-0.5 dry ..
//                    0.5 wet), t (height of the land, 0 shore .. 1 summit), slope
//                    (rise over run), snow, rain (0 temperate .. 1 rainforest),
//                    bank (1 at the water's edge, 0 a few metres above it)
const open = (e) => 1 - smooth(0.03, 0.14, e.wood);
// The belt's edge: the temperate plants thin out as the rainforest's thicken.
const jungle = (e) => smooth(0.12, 0.8, e.rain);
const temperate = (e) => 1 - smooth(0.1, 0.7, e.rain);
// Under the canopy the floor is full; where the trees stand apart it thins, and
// where one has fallen the light brings up everything tall.
const under = (e) => 0.3 + 0.7 * smooth(0.08, 0.5, e.wood);
const gap = (e) => smooth(0.04, 0.2, e.wood) * (1 - smooth(0.55, 0.9, e.wood));
const DEEP = [0.6, 0.82, 0.48];
const GROWN = [
  { plant: 'lady_fern', size: [0.75, 1.25], peak: 0.4, drift: [17, 0.44, 0.62], stray: 0.05,
    suit: (e) => temperate(e) * smooth(0.28, 0.6, e.wood) * smooth(-0.08, 0.2, e.moist) * (1 - smooth(0.42, 0.52, e.t)) },
  { plant: 'bracken_fern', size: [0.85, 1.4], peak: 0.45, drift: [36, 0.47, 0.6], stray: 0.015,
    suit: (e) => temperate(e) * smooth(0.05, 0.22, e.wood) * (1 - smooth(0.6, 0.9, e.wood)) * smooth(-0.2, 0.05, e.moist) * (1 - smooth(0.42, 0.52, e.t)) },
  { plant: 'leather_fern', size: [0.9, 1.5], peak: 0.5, drift: [9, 0.5, 0.66], stray: 0.02,
    suit: (e) => temperate(e) * smooth(0.45, 0.78, e.wood) * smooth(0.12, 0.34, e.moist) * (1 - smooth(0.36, 0.46, e.t)) },
  { plant: 'leafy_weeds', size: [0.8, 1.5], peak: 0.9, drift: [6.5, 0.5, 0.68], stray: 0.03,
    suit: (e) => temperate(e) * (0.22 + 0.78 * smooth(0.1, 0.4, e.wood)) * smooth(-0.3, -0.05, e.moist) * (1 - smooth(0.44, 0.54, e.t)) },
  { plant: 'grass_clumps', size: [0.9, 1.7], peak: 0.6, drift: [23, 0.47, 0.62], stray: 0.04,
    suit: (e) => (1 - 0.7 * jungle(e)) * (1 - smooth(0.25, 0.55, e.wood)) * (1 - smooth(0.5, 0.6, e.t)) * (0.5 + 0.5 * smooth(0.06, 0.2, e.slope)) },
  { plant: 'tundra_grass', size: [0.9, 1.6], peak: 0.9, drift: [13, 0.4, 0.58], stray: 0.1,
    suit: (e) => temperate(e) * Math.max(smooth(0.47, 0.58, e.t), smooth(0.02, 0.12, e.snow)) * (1 - smooth(0.34, 0.6, e.snow)) },
  { plant: 'field_poppy', size: [0.8, 1.2], peak: 1.2, drift: [64, 0.6, 0.72], fine: [8, 0.3, 0.62], stray: 0.004,
    suit: (e) => temperate(e) * open(e) * smooth(-0.34, -0.12, e.moist) * (1 - smooth(0.16, 0.34, e.moist)) * smooth(0.03, 0.07, e.t)
      * (1 - smooth(0.34, 0.44, e.t)) * (1 - smooth(0.1, 0.22, e.slope)) },
  { plant: 'white_windflower', size: [0.5, 0.8], peak: 1.5, drift: [26, 0.53, 0.66], fine: [5, 0.25, 0.6], stray: 0.006,
    suit: (e) => temperate(e) * Math.max(smooth(0.03, 0.12, e.wood) * (1 - smooth(0.42, 0.7, e.wood)), 0.5 * smooth(0.12, 0.3, e.moist))
      * smooth(-0.02, 0.16, e.moist) * (1 - smooth(0.4, 0.5, e.t)) },

  // The rainforest floor, from the ankle up.
  // a carpet of heart-shaped leaves, and broad weeds through it
  { name: 'rain:carpet', plant: 'money_plant', size: [1.4, 2.6], peak: 3, drift: [9, 0.3, 0.5], stray: 0.25, tint: DEEP, vary: 0.5, keep: 0.6,
    suit: (e) => jungle(e) * under(e) },
  { name: 'rain:weeds', plant: 'leafy_weeds', size: [1.5, 2.8], peak: 1.2, drift: [5.5, 0.36, 0.56], stray: 0.2, tint: DEEP, vary: 0.5, keep: 0.6,
    suit: (e) => jungle(e) * (0.45 + 0.55 * under(e)) },
  { name: 'rain:low_fern', plant: 'leather_fern', size: [1.1, 1.9], peak: 0.65, drift: [8, 0.34, 0.54], stray: 0.12, tint: DEEP, vary: 0.4, keep: 0.8, light: 0.5,
    suit: (e) => jungle(e) * (0.25 + 0.75 * smooth(0.3, 0.75, e.wood)) },
  // to the knee and the waist
  { name: 'rain:fern', plant: 'lady_fern', size: [1.0, 1.9], peak: 0.7, drift: [14, 0.32, 0.52], stray: 0.15, tint: DEEP, vary: 0.4, light: 0.5,
    suit: (e) => jungle(e) * under(e) },
  { name: 'rain:philodendron', plant: 'xanadu', size: [1.3, 2.6], peak: 0.34, drift: [11, 0.32, 0.52], stray: 0.12, tint: DEEP, vary: 0.5, light: 0.4,
    suit: (e) => jungle(e) * under(e) * (1 + 0.5 * e.bank) },
  // to the chest and over the head: in the gaps, and along the water
  { name: 'rain:frond', plant: 'bracken_fern', size: [1.6, 2.5], peak: 0.22, drift: [26, 0.38, 0.56], stray: 0.06, tint: DEEP, vary: 0.4,
    suit: (e) => jungle(e) * (0.45 + 0.55 * gap(e)) },
  { name: 'rain:canna', plant: 'canna_lily', size: [0.8, 1.25], peak: 0.34, drift: [24, 0.3, 0.5], fine: [4.2, 0.44, 0.62], stray: 0.015, tint: DEEP, vary: 0.5,
    suit: (e) => jungle(e) * (0.5 + 0.5 * gap(e) + 0.9 * e.bank) },
];
const SETS = { lush: GROWN, ocean: GROWN };
const WHITE = [1, 1, 1];

const CELL = 16;             // metres across a cell of plants
const GRID = 4;              // the ground under a cell is sampled on a grid this many squares across
const STEP = 1.5;            // the walker goes this far before the plants are handed out again
// scatterKeep offsets either end by up to 24% of the band. Submit both
// levels over that whole interval, plus the distance between assignments.
const margin = (band) => (band[1] - band[0]) * 0.24 + STEP + 0.5;
const SHOW_BELOW = 150;      // metres above the ground: higher than this none can be made out
const CAPACITY = [700, 2600, 9000];   // plants one variant can show at once: near mesh, mid mesh, pictures
const ARRIVE_MS = 700;       // a cell made late, in plain sight, comes in through the screen's grain over this long
const LEAD_S = 0.8;          // cells are made about where the eye will be this many seconds on
const LATE_MS = 3.2;         // what a frame may spend on cells that should already be there
const EXACT_WITHIN = 24;     // no plant waits to come nearer than this before it is set on the ground under its own root
const RECORD = 14;

// Keep the same posture at every level, including the cached distant cards.
// The two lateral scales are reciprocal, preserving the crown's footprint.
export function plantAxes(out, at, east, north, up, yaw, size, height, spread, lean) {
  const c = Math.cos(yaw), s = Math.sin(yaw), ct = Math.cos(lean), st = Math.sin(lean);
  for (let k = 0; k < 3; k++) {
    const e = east.getComponent(k), n = north.getComponent(k), u = up.getComponent(k);
    const side = e * c + n * s;
    out[at + k] = (side * ct - u * st) * (size * spread);
    out[at + 3 + k] = (u * ct + side * st) * (size * height);
    out[at + 6 + k] = (n * c - e * s) * (size / spread);
  }
}

function writeAxes(m, at, axes, i, growth) {
  const k = i * 9;
  for (let j = 0; j < 3; j++) {
    m[at + j] = axes[k + j] * growth;
    m[at + 4 + j] = axes[k + j + 3] * growth;
    m[at + 8 + j] = axes[k + j + 6] * growth;
  }
}

const loader = new GLTFLoader();
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _up = new THREE.Vector3();
const _east = new THREE.Vector3(), _north = new THREE.Vector3(), _extras = new THREE.Vector4();
const _colour = new THREE.Color();
const _lead = new THREE.Vector3(), _eye = new THREE.Vector3();
const _nodes = new Float64Array((GRID + 1) * (GRID + 1) * 4);
const _climate = new Float64Array((GRID + 1) * (GRID + 1) * 7);
const _thick = new Float64Array((GRID + 1) * (GRID + 1));
const _corner = new Float64Array(16);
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
// A drift has a ragged edge: a second, finer field frays the first.
const drifted = (x, y, z, scale, salt) => 0.68 * noise(x / scale, y / scale, z / scale, salt)
  + 0.32 * noise(x / (scale * 0.29), y / (scale * 0.29), z / (scale * 0.29), salt ^ 0x5bd1e995);

// How thick a plant stands at a place for the drifts of its rule alone, 0..1:
// thick in the middle of one, a stray plant or none between them.
function thickness(rule, x, y, z) {
  let thick = smooth(rule.drift[1], rule.drift[2], drifted(x, y, z, rule.drift[0], rule.salt));
  if (rule.fine && thick > 0) thick *= smooth(rule.fine[1], rule.fine[2], noise(x / rule.fine[0], y / rule.fine[0], z / rule.fine[0], rule.salt ^ 0x2545f491));
  return Math.min(1, thick + rule.stray);
}

function directory() {
  const choice = new URLSearchParams(globalThis.location?.search ?? '').get('plants');
  if (choice === '0') return null;
  return globalThis.__NMS_DEV_SERVER__ && choice !== 'published' ? PLANTS_LOCAL : PLANTS_PUBLISHED;
}

const manifest = scanManifest('plants', directory);

// One plant of the catalogue: its variants, each a list of geometries from near to far.
function loadPlant(lib, id) {
  if (!lib.plants[id]) return Promise.resolve(null);
  if (!lib.loaded.has(id)) {
    lib.loaded.set(id, loader.loadAsync(lib.base + lib.plants[id].file).then((gltf) => {
      const variants = [];
      let leaf = null, far = null;
      gltf.scene.traverse((node) => {
        const match = node.isMesh && /^v(\d+)_l(\d+)$/.exec(node.name);
        if (!match) return;
        (variants[Number(match[1])] ??= [])[Number(match[2])] = node.geometry;
        if (node.material.name === 'far') far = node.material.map; else leaf = node.material.map;
      });
      for (const map of [leaf, far]) if (map) map.anisotropy = 4;
      const about = gltf.scene.userData;
      return { id, about, variants: variants.filter(Boolean), leaf, far };
    }).catch(() => {
      lib.loaded.delete(id);
      return null;
    }));
  }
  return lib.loaded.get(id);
}

export class PlantField {
  constructor({ reach = 1, streamBudgetMs = 1 } = {}) {
    this.reach = reach;
    this.streamBudgetMs = streamBudgetMs;
    this.planet = null;
    this.kinds = [];             // what is drawn here, with its meshes
    this.rules = [];             // what grows here, and where
    this.meshes = [];
    this.frames = new Map();     // fade range -> VegetationFrame
    this.cells = new Map();
    this.queue = [];
    this.centre = null;
    this.origin = new THREE.Vector3();
    this.assigned = new THREE.Vector3(Infinity, 0, 0);
    this.dirty = false;
    this.growing = false;
    this.token = 0;
    this.count = 0;
    this.radius = 0;
    this.stamp = 0;              // the origin the pictures of the cells are laid out about
    this.assignedAt = 0;
    this.velocity = new THREE.Vector3();     // of the eye, metres a second, smoothed
    this.seenFrom = new THREE.Vector3();
    this.seenAt = 0;
    this.late = 0;               // cells made after they could already be seen, since the field was made
  }

  // Levels that change over the same stretches share their uniforms. rim: where
  // a plant shrinks away to nothing. out: the band a level gives way to the next over.
  frame(rim, out) {
    const key = (rim ? rim[0].toFixed(2) + ':' + rim[1].toFixed(2) : '-') + '/' + (out ? out[0].toFixed(2) + ':' + out[1].toFixed(2) : '-');
    let frame = this.frames.get(key);
    if (!frame) {
      frame = new VegetationFrame();
      frame.setOrigin(this.origin);
      frame.uniforms.uScatterFade.value.set(rim ? rim[0] : 0, rim ? rim[1] : 0);
      frame.uniforms.uScatterBlend.value.set(out ? out[0] : 0, out ? out[1] : 0);
      this.frames.set(key, frame);
    }
    return frame;
  }

  setPlanet(planet) {
    this.clear();
    this.planet = planet;
    const set = planet && SETS[planet.type];
    if (!set) return;
    const token = ++this.token;
    const drawn = DRAWN.filter((spec) => set.some((rule) => rule.plant === spec.id));
    manifest().then((lib) => lib && Promise.all(drawn.map((spec) => loadPlant(lib, spec.id)))).then((assets) => {
      if (!assets || token !== this.token || this.planet !== planet) return;
      this.radius = 0;
      // Only the WGSL scatter material exchanges two levels pixel by pixel; under
      // WebGL one gives way to the next at a line.
      this.grain = Boolean(webgpuPort('scatter'));
      drawn.forEach((spec, index) => {
        const asset = assets[index];
        if (!asset?.variants.length) return;
        const far = spec.far * this.reach;
        // how thick it can stand by all its rules together: that many pictures of it may be wanted
        const thick = set.reduce((sum, rule) => sum + (rule.plant === spec.id ? rule.peak : 0), 0);
        // The bands its levels are exchanged over: the near mesh for the next, the middle mesh for the pictures.
        // Each plant's own band is ragged by a quarter of its width either way.
        // Even on the short performance field, finish each exchange before
        // the next can start, including the per-plant offset on both edges.
        const mid = spec.mid && Math.min(spec.mid + 4, far * 0.59);
        const near = Math.min(spec.near + Math.min(6, spec.near * 0.6), mid ? mid * 0.65 : far * 0.58);
        const nearBand = [near * 0.69, near], midBand = mid ? [mid * 0.76, mid] : null;
        const before = (band) => band[0] - margin(band);
        const after = (band) => band[1] + margin(band);
        // close: within this a plant wants more than its picture.
        // inner, outer: the level after the near mesh, and the pictures after a middle mesh, are handed out from here,
        // a step before the first pixel of them can show.
        // exact: nearer than this its root is set on the ground under it, a few steps before its mesh is wanted
        const kind = { ...spec, near, mid, far, asset, materials: [], close: after(midBand ?? nearBand),
          nearEnd: after(nearBand), inner: before(nearBand), exact: Math.min(EXACT_WITHIN, after(nearBand) + 5),
          outer: midBand ? before(midBand) : 0, nearBand, midBand,
          index: this.kinds.length };
        // From the near mesh outward: the band a level gives way over. The last gives way to nothing: at the
        // far rim a plant thins out of sight through the same grain, where under WebGL it shrinks to nothing.
        const rim = this.grain ? { out: [far * 0.7, far] } : { rim: [far * 0.7, far] };
        const levels = midBand ? [{ out: nearBand }, { out: midBand }, rim] : [{ out: nearBand }, rim];
        const materials = levels.map(({ rim, out }, level) => {
          const frame = this.frame(rim, out);
          const last = level === levels.length - 1;
          let material = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, side: THREE.DoubleSide,
            map: last ? asset.far : asset.leaf, alphaTest: last ? 0.3 : 0.38 });
          material = applyWindSway(material, spec.sway, true, frame);
          const mean = (last ? asset.about.farMean : asset.about.mean) || asset.about.mean;
          // The finest scanned stems contain almost black texels. Pull them
          // toward the opaque texels' own mean, preserving the patch's mean
          // lightness from mesh to billboard, even at the edge of a dry area.
          if (spec.fill && mean) material.userData.tuftFill = new THREE.Vector4(...mean, spec.fill);
          // All variants at this level share the same interaction frame.
          // Synchronise after the last footstep but only once per material
          // and pass. A per-mesh hook disables shared bindings in WebGPU.
          const sync = () => frame.syncInteractions(planet.bodyId || planet.seed);
          webgpuPort('scatter')?.(material, sync);
          kind.materials.push({ material, mean });
          return { material, frame, sync };
        });
        kind.variants = asset.variants.map((geometries, variant) => geometries.map((geometry, level) => {
          // a small variant may have no mid mesh where its kind has one: its last level is its pictures all the same
          const pictures = level === geometries.length - 1;
          const slot = pictures ? 2 : level;      // near, mid, pictures
          const { material, frame, sync } = materials[pictures ? materials.length - 1 : level];
          // A dense colony can fill the enlarged transition band. Reserve
          // enough instances per variant for the whole disc, including
          // plants submitted just outside the visible band.
          const radius = slot === 0 ? kind.nearEnd : kind.close;
          const capacity = pictures ? CAPACITY[slot] * Math.min(1.5, Math.max(0.35, thick))
            : Math.max(CAPACITY[slot], 1.3 * Math.PI * radius * radius * thick / asset.variants.length);
          const mesh = new THREE.InstancedMesh(geometry, material, Math.ceil(capacity));
          mesh.name = `plant:${spec.id}:${variant}:${level}`;
          // CPU owns placement and the two overlapping handover bands.
          // Cull each scan independently in the colour view and each cascade.
          mesh.userData.vegetationKind = 'understory';
          mesh.count = 0;
          mesh.frustumCulled = false;
          mesh.castShadow = !pictures && level < spec.shade;
          mesh.receiveShadow = true;
          mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
          mesh.setColorAt(0, _colour.setRGB(1, 1, 1));
          mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
          // the shadow of a plant sways and lies down as the plant does
          mesh.customDepthMaterial = applyWindSway(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking,
            map: material.map, alphaTest: material.alphaTest, side: THREE.DoubleSide }), spec.sway, true, frame);
          if (!material.userData.wgslWorld?.beforeBind) {
            mesh.onBeforeRender = sync;
            mesh.onBeforeShadow = sync;
          }
          mesh.position.copy(this.origin);
          planet.group.add(mesh);
          this.meshes.push(mesh);
          return mesh;
        }));
        this.kinds.push(kind);
        this.radius = Math.max(this.radius, far);
      });
      set.forEach((rule, index) => {
        const kind = this.kinds.find((each) => each.id === rule.plant);
        if (kind) this.rules.push({ ...rule, kind, name: rule.name ?? rule.plant, tint: rule.tint ?? WHITE,
          salt: mixBits((planet.intSeed ^ Math.imul(index + 1, 0x3c6ef372)) >>> 0) });
      });
      this.ready = this.kinds.length > 0;
      this.dirty = true;
      this.toned = null;
    });
  }

  // Light the plants to the green of this world's grass.
  tone(grass) {
    this.toned = grass;
    const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    const green = grass ? [grass.r, grass.g, grass.b] : [0.09, 0.14, 0.03];
    for (const kind of this.kinds) {
      for (const { material, mean } of kind.materials) {
        if (!mean || !(luma(mean) > 0)) continue;
        const gain = kind.gain ?? Math.min(6, Math.max(1, kind.tone * luma(green) / luma(mean)));
        const pull = kind.gain ? 0 : kind.pull, toward = kind.gain ? 0 : kind.tone * pull;
        material.color.setRGB(...mean.map((value, k) => Math.min(9, (value * gain * (1 - pull) + green[k] * toward) / Math.max(value, 0.004))));
      }
    }
  }

  clear() {
    this.token++;
    for (const mesh of this.meshes) {
      mesh.parent?.remove(mesh);
      mesh.material.dispose();
      mesh.customDepthMaterial?.dispose();
      mesh.dispose();
    }
    this.meshes = [];
    this.kinds = [];
    this.rules = [];
    this.frames.clear();
    this.ready = false;
    this.toned = null;
    this.planet = null;
    this.count = 0;
    this.cells.clear();
    this.queue = [];
    this.centre = null;
    this.assigned.set(Infinity, 0, 0);
  }

  // Every plant of one cell. The ground is sampled on a grid across the cell:
  // how thick each rule's plant stands is worked out at the grid's nodes, and a plant
  // stands on the plane between the nodes about it. One that the walker comes
  // close to is set on the ground under its own root.
  build(cell, seen) {
    const p = this.planet, full = p.fullMaxFreq, G = GRID, W = G + 1;
    const nodes = _nodes;       // x, y, z, height
    let wet = 0;
    for (let j = 0; j <= G; j++) {
      for (let i = 0; i <= G; i++) {
        direction(cell.face, cell.x + i / G, cell.y + j / G, cell.n, _v);
        const h = p.height(_v, full), o = (j * W + i) * 4;
        nodes[o] = _v.x * (p.R + h); nodes[o + 1] = _v.y * (p.R + h); nodes[o + 2] = _v.z * (p.R + h); nodes[o + 3] = h;
        if (p.hasLiquid && h < p.seaLevel + 1.2) wet++;
      }
    }
    // every cell knows where it is, the empty ones too: one still about the eye is not made twice
    const middle = ((G / 2) * W + G / 2) * 4;
    const plants = { count: 0, born: seen ? performance.now() : 0, centre: new THREE.Vector3(nodes[middle], nodes[middle + 1], nodes[middle + 2]) };
    if (wet === W * W) return plants;
    // the climate of the cell, at its corners
    for (let k = 0; k < 4; k++) {
      const i = (k & 1) * G, j = (k >> 1) * G, h = nodes[(j * W + i) * 4 + 3];
      direction(cell.face, cell.x + (k & 1), cell.y + (k >> 1), cell.n, _v);
      p.extrasAt(_v, h, full, _extras);
      const moist = p.landMoisture(_v);
      _corner[k] = _extras.w; _corner[4 + k] = moist; _corner[8 + k] = p.snowWeightAt(_v, h);
      _corner[12 + k] = p.rainforestAt?.(_v, h, moist) ?? 0;
    }
    const side = Math.hypot(nodes[G * 4] - nodes[0], nodes[G * 4 + 1] - nodes[1], nodes[G * 4 + 2] - nodes[2]);
    const step = side / G, area = side * side;
    // and at every node: cover, wet, snow, rainforest, height of the land, slope, the water's edge
    for (let j = 0; j <= G; j++) {
      for (let i = 0; i <= G; i++) {
        const n = j * W + i, s = i / G, t = j / G;
        for (let f = 0; f < 4; f++) {
          _climate[f * W * W + n] = (_corner[f * 4] * (1 - s) + _corner[f * 4 + 1] * s) * (1 - t) + (_corner[f * 4 + 2] * (1 - s) + _corner[f * 4 + 3] * s) * t;
        }
        const i0 = Math.max(0, i - 1), i1 = Math.min(G, i + 1), j0 = Math.max(0, j - 1), j1 = Math.min(G, j + 1);
        _climate[4 * W * W + n] = p.landT(nodes[n * 4 + 3]);
        _climate[5 * W * W + n] = Math.hypot((nodes[(j * W + i1) * 4 + 3] - nodes[(j * W + i0) * 4 + 3]) / ((i1 - i0) * step),
          (nodes[(j1 * W + i) * 4 + 3] - nodes[(j0 * W + i) * 4 + 3]) / ((j1 - j0) * step));
        _climate[6 * W * W + n] = p.hasLiquid ? 1 - smooth(2.5, 9, nodes[n * 4 + 3] - p.seaLevel) : 0;
      }
    }
    direction(cell.face, cell.x + 0.5, cell.y + 0.5, cell.n, _up);
    const up = _up.clone();
    _east.set(-up.y, up.x, 0);
    if (_east.lengthSq() < 1e-6) _east.set(1, 0, 0);
    _east.addScaledVector(up, -_east.dot(up)).normalize();
    _north.crossVectors(up, _east);
    // camps, pads and buildings keep their ground clear
    const cover = { planet: p, origin: plants.centre, radius: CELL, revision: 0 };
    fieldFootprints(cover);
    const cellSeed = mixBits((Math.imul(cell.face + 1, 0x9e3779b1) ^ Math.imul(cell.x, 0x85ebca77) ^ Math.imul(cell.y, 0xc2b2ae3d) ^ p.intSeed) >>> 0);
    const env = { wood: 0, moist: 0, snow: 0, rain: 0, t: 0, slope: 0, bank: 0 };
    const list = [], spans = [];
    for (const rule of this.rules) {
      const kind = rule.kind, tint = rule.tint;
      // how thick it stands at each node: nothing of it grows in a cell where that is nowhere
      let most = 0;
      for (let n = 0; n < W * W; n++) {
        env.wood = _climate[n]; env.moist = _climate[W * W + n]; env.snow = _climate[2 * W * W + n]; env.rain = _climate[3 * W * W + n];
        env.t = _climate[4 * W * W + n]; env.slope = _climate[5 * W * W + n]; env.bank = _climate[6 * W * W + n];
        const suited = rule.suit(env);
        _thick[n] = suited > 0.01 ? suited * thickness(rule, nodes[n * 4], nodes[n * 4 + 1], nodes[n * 4 + 2]) : 0;
        if (_thick[n] > most) most = _thick[n];
      }
      if (most < 0.003) continue;
      // ground that suits better than well is given more lanes, so each still holds one plant at most
      const lanes = Math.max(1, Math.ceil(Math.sqrt(rule.peak * Math.max(1, most) * area)));
      const each = rule.peak * area / (lanes * lanes);          // chance of a lane in the middle of a drift on perfect ground
      const kindSeed = mixBits((cellSeed ^ rule.salt) >>> 0), from = list.length / RECORD;
      const fern = kind.id.endsWith('_fern');
      for (let lane = 0; lane < lanes * lanes; lane++) {
        const seed = mixBits((kindSeed ^ Math.imul(lane + 1, 0x165667b1)) >>> 0);
        const roll = unit(seed, 0);
        if (roll >= each * most) continue;
        const s = (lane % lanes + unit(seed, 1)) / lanes, t = (Math.floor(lane / lanes) + unit(seed, 2)) / lanes;
        // the square of the grid it stands in
        const gx = Math.min(G - 1, Math.floor(s * G)), gy = Math.min(G - 1, Math.floor(t * G)), a = s * G - gx, b = t * G - gy;
        const c00 = gy * W + gx, c01 = c00 + W;
        if (roll >= each * ((_thick[c00] * (1 - a) + _thick[c00 + 1] * a) * (1 - b) + (_thick[c01] * (1 - a) + _thick[c01 + 1] * a) * b)) continue;
        const n00 = c00 * 4, n10 = n00 + 4, n01 = c01 * 4, n11 = n01 + 4;
        const h = (nodes[n00 + 3] * (1 - a) + nodes[n10 + 3] * a) * (1 - b) + (nodes[n01 + 3] * (1 - a) + nodes[n11 + 3] * a) * b;
        if (p.hasLiquid && h < p.seaLevel + 1.6) continue;
        // no plant of these holds to a face
        if (Math.hypot((nodes[n10 + 3] - nodes[n00 + 3]) * (1 - b) + (nodes[n11 + 3] - nodes[n01 + 3]) * b,
          (nodes[n01 + 3] - nodes[n00 + 3]) * (1 - a) + (nodes[n11 + 3] - nodes[n10 + 3]) * a) / step > 0.55) continue;
        const mixed = (k) => (nodes[n00 + k] * (1 - a) + nodes[n10 + k] * a) * (1 - b) + (nodes[n01 + k] * (1 - a) + nodes[n11 + k] * a) * b;
        const x = mixed(0), y = mixed(1), z = mixed(2);
        if (cover.boxCount && excludedRoot(cover.boxData, cover.boxCount, _w.set(x, y, z).sub(cover.origin), 0.6)) continue;
        const u = unit(seed, 3), shade = 0.86 + 0.26 * unit(seed, 6), lean = rule.vary ? (unit(seed, 7) - 0.5) * rule.vary : 0;
        // Fronds stand upright in damp pockets. Older, spreading crowns
        // acquire olive and rust tones, shared with their distant pictures.
        const m0 = W * W + c00, m1 = W * W + c01;
        const moist = fern ? smooth(-0.15, 0.45,
          (_climate[m0] * (1 - a) + _climate[m0 + 1] * a) * (1 - b) +
          (_climate[m1] * (1 - a) + _climate[m1 + 1] * a) * b) : 0;
        const age = fern ? unit(seed, 10) : 0;
        const dry = fern ? smooth(0.59, 0.98, age) * (1 - 0.58 * moist) : 0;
        // A newly unfurled vase, a mature fan and a low, weathered crown.
        // Growth form is independent of the chosen scanned specimen.
        const young = fern ? 1 - smooth(0.08, 0.46, age) : 0;
        const height = fern ? 0.68 + 0.36 * unit(seed, 11) + 0.18 * moist + 0.36 * young - 0.22 * dry : 1;
        const spread = fern ? 1 + (0.12 + 0.27 * age) * unit(seed, 12) : 1;
        const tilt = fern ? (unit(seed, 13) - 0.5) * (0.55 - 0.24 * young - 0.14 * dry) : 0;
        list.push(x, y, z, unit(seed, 4) * Math.PI * 2, rule.size[0] + (rule.size[1] - rule.size[0]) * u * u,
          kind.index, Math.floor(unit(seed, 5) * kind.variants.length) % kind.variants.length,
          shade * tint[0] * (1 + lean + dry * 0.85 - moist * 0.27),
          shade * tint[1] * (1 + lean * 0.25 - dry * 0.28),
          shade * tint[2] * (1 - lean * 0.6 + moist * 0.26),
          (rule.keep === undefined || unit(seed, 8) < rule.keep ? 1 : 0) | (rule.light && unit(seed, 9) < rule.light ? 2 : 0),
          height, spread, tilt);
      }
      // nearer than its zone some plant of the rule may want more than its picture, or to be set on its own ground
      if (list.length / RECORD > from) spans.push({ kind, from, to: list.length / RECORD, zone: Math.max(kind.close, kind.exact) + side * 0.75, batches: null });
    }
    const count = list.length / RECORD;
    if (!count) return plants;
    plants.count = count;
    plants.spans = spans;
    plants.root = new Float64Array(count * 3);
    plants.axes = new Float32Array(count * 9);
    plants.scale = new Float32Array(count);
    plants.shade = new Float32Array(count * 3);       // what its leaves are multiplied by
    plants.kind = new Uint8Array(count);
    plants.variant = new Uint8Array(count);
    plants.exact = new Uint8Array(count);
    plants.far = new Uint8Array(count);               // 1: still drawn where only its picture would be. 2: it has no mesh between
    plants.centre = cover.origin;
    plants.reach = side * 0.75;
    for (let i = 0; i < count; i++) {
      const k = i * RECORD;
      plantAxes(plants.axes, 9 * i, _east, _north, up, list[k + 3], list[k + 4], list[k + 11], list[k + 12], list[k + 13]);
      // a finger's depth into the ground: a root on the plane between samples must not show under it
      plants.root[i * 3] = list[k] - up.x * 0.03; plants.root[i * 3 + 1] = list[k + 1] - up.y * 0.03; plants.root[i * 3 + 2] = list[k + 2] - up.z * 0.03;
      plants.scale[i] = list[k + 4]; plants.kind[i] = list[k + 5]; plants.variant[i] = list[k + 6];
      plants.shade[i * 3] = list[k + 7]; plants.shade[i * 3 + 1] = list[k + 8]; plants.shade[i * 3 + 2] = list[k + 9];
      plants.far[i] = list[k + 10];
    }
    return plants;
  }

  update(planet, camLocal, alt, budgetMs = this.streamBudgetMs) {
    const wanted = planet && SETS[planet.type] && alt < SHOW_BELOW * 4 ? planet : null;
    if (wanted !== this.planet) { if (wanted) this.setPlanet(wanted); else this.clear(); }
    if (!this.planet || !this.ready) return;
    const p = this.planet, start = performance.now();
    // the grass has its colour once the world's flora is made
    if (this.toned !== (p.flora?.grassTint ?? false)) this.tone(p.flora?.grassTint ?? false);
    if (alt > SHOW_BELOW) {
      if (this.count) { for (const mesh of this.meshes) { mesh.count = 0; mesh.visible = false; } this.count = 0; this.assigned.set(Infinity, 0, 0); }
      return;
    }
    _up.copy(camLocal).normalize();
    // Which way the eye is going, and how fast. A jump is not a speed.
    if (this.seenAt && start > this.seenAt) {
      const dt = Math.min(0.25, (start - this.seenAt) / 1000);
      _w.copy(camLocal).sub(this.seenFrom).divideScalar(dt);
      if (_w.lengthSq() < 1200 * 1200) this.velocity.lerp(_w, Math.min(1, dt * 5)); else this.velocity.set(0, 0, 0);
    }
    this.seenFrom.copy(camLocal);
    this.seenAt = start;
    // The cells are made about a point ahead of the eye, nearest that point
    // first: what a ship is flying into is there before the ship is.
    const speed = this.velocity.length(), reach = this.radius * 1.08 + CELL;
    _lead.copy(this.velocity).multiplyScalar(Math.min(LEAD_S, speed > 1 ? this.radius * 0.6 / speed : 0)).add(camLocal);
    if (!this.centre || this.centre.distanceToSquared(_lead) > (CELL * 0.5) ** 2) {
      (this.centre ??= new THREE.Vector3()).copy(_lead);
      // From the air the plants in sight are those under the eye. Cells are
      // made a cell's width before any plant of theirs can be seen at all.
      const radius = Math.sqrt(Math.max(CELL * CELL, reach ** 2 - alt * alt));
      const cells = discover(_v.copy(_lead).normalize(), p, CELL, radius);
      const keep = new Set(cells.map((cell) => cell.key));
      // what is behind the point ahead but still about the eye stays
      for (const [key, plants] of this.cells) {
        if (keep.has(key) || plants.centre.distanceToSquared(camLocal) < (reach + CELL) ** 2) continue;
        this.cells.delete(key);
        this.dirty = true;
      }
      this.queue = cells.filter((cell) => !this.cells.has(cell.key));
    }
    // How far the eye is from the middle of a cell still to be made.
    _eye.copy(camLocal).normalize();
    const away = (cell) => { direction(cell.face, cell.x + 0.5, cell.y + 0.5, cell.n, _v); return Math.hypot(_v.distanceTo(_eye) * p.R, alt); };
    // A cell that should already be there is made at once, whatever else the
    // frame is busy with; so is a place just come to, which fills in a second
    // or two. After that the rim keeps up on what the frame can spare.
    const overdue = this.queue.length > 0 && away(this.queue[0]) < this.radius * 1.075 + CELL * 0.75;
    // A ship going fast needs more cells a second than a walker: the time given
    // grows with what is waiting, so the field falls no further behind.
    const budget = Math.min(LATE_MS + 1, Math.max(budgetMs, overdue ? LATE_MS : 0, this.queue.length * 0.07));
    let built = 0;
    while (this.queue.length && (built === 0 || performance.now() - start < budget)) {
      const cell = this.queue.shift();
      // a cell that comes late, inside the rim where its plants have a size, must not put them there all at once
      const seen = this.assigned.x !== Infinity && away(cell) < this.radius * 1.075 + CELL * 0.75;
      if (seen) this.late++;
      this.cells.set(cell.key, this.build(cell, seen));
      built++;
      this.dirty = true;
    }
    this.fast = speed > 30;
    for (const frame of this.frames.values()) {
      frame.uniforms.uScatterCam.value.copy(camLocal).sub(this.origin);
      frame.syncInteractions(p.bodyId || p.seed);
    }
    const moved = this.assigned.distanceTo(camLocal);
    // new cells are handed out a few times a second while a place fills, and roots still to be set are set at that pace
    if (moved > STEP || this.growing || (this.dirty && start - this.assignedAt > (this.queue.length ? 120 : 80))) this.assign(camLocal);
  }

  // The pictures of one rule's plants in a cell, laid out once for each mesh
  // that draws them: where the cell is too far for anything finer of that
  // plant, they are handed over whole.
  pictures(plants, span) {
    const groups = new Map(), kind = span.kind;
    for (let i = span.from; i < span.to; i++) {
      if (!(plants.far[i] & 1)) continue;
      const levels = kind.variants[plants.variant[i]], mesh = levels[levels.length - 1];
      let group = groups.get(mesh);
      if (!group) groups.set(mesh, group = { mesh, list: [] });
      group.list.push(i);
    }
    const { root, axes } = plants, ox = this.origin.x, oy = this.origin.y, oz = this.origin.z;
    const batches = [];
    for (const group of groups.values()) {
      const count = group.list.length, m = new Float32Array(count * 16), colour = new Float32Array(count * 3);
      group.list.forEach((i, n) => {
        const at = n * 16;
        writeAxes(m, at, axes, i, 1);
        m[at + 12] = root[i * 3] - ox; m[at + 13] = root[i * 3 + 1] - oy; m[at + 14] = root[i * 3 + 2] - oz; m[at + 15] = 1;
        colour[n * 3] = plants.shade[i * 3]; colour[n * 3 + 1] = plants.shade[i * 3 + 1]; colour[n * 3 + 2] = plants.shade[i * 3 + 2];
      });
      batches.push({ mesh: group.mesh, count, matrices: m, colours: colour });
    }
    batches.stamp = this.stamp;
    return batches;
  }

  // Hand every plant in reach to the meshes of the levels it is seen at.
  assign(camLocal) {
    const p = this.planet, now = performance.now();
    this.dirty = false;
    this.assignedAt = now;
    this.assigned.copy(camLocal);
    if (this.origin.distanceToSquared(camLocal) > 900 * 900) {
      this.origin.copy(camLocal);
      this.stamp++;
      for (const mesh of this.meshes) mesh.position.copy(this.origin);
      for (const frame of this.frames.values()) {
        frame.setOrigin(this.origin);
        frame.uniforms.uScatterCam.value.copy(camLocal).sub(this.origin);
      }
    }
    for (const mesh of this.meshes) mesh.count = 0;
    const ox = this.origin.x, oy = this.origin.y, oz = this.origin.z;
    const cx = camLocal.x, cy = camLocal.y, cz = camLocal.z;
    const reachAll = this.radius * 1.08 + 1 + CELL * 0.8;
    // A root is set on its own ground a few steps before its plant is near
    // enough for a mesh, where the hand's breadth it moves is lost in the
    // leaves about it; the few that reach the walker unset come first.
    // No root is set on its own ground for an eye going by at a ship's speed.
    let count = 0, growing = false, refine = this.fast ? 0 : 300, refineNear = this.fast ? 0 : 120;
    const grain = this.grain;
    for (const plants of this.cells.values()) {
      if (!plants.count) continue;
      const away = plants.centre.distanceTo(camLocal);
      if (away > reachAll) continue;
      let grown = 1;
      if (plants.born) {
        const age = (now - plants.born) / ARRIVE_MS;
        if (age >= 1) plants.born = 0; else { grown = age * age * (3 - 2 * age); growing = true; }
      }
      const { root, axes } = plants;
      // The plants of each rule by themselves: a carpet is small and thick, and
      // wants nothing but its pictures from a few steps off, however far the
      // tall plants over it are still drawn as meshes.
      for (const span of plants.spans) {
        const kind = span.kind, seen = kind.far * 1.08 + 1;
        if (away > seen + plants.reach) continue;
        if (away > span.zone && grown === 1) {
          if (span.batches?.stamp !== this.stamp) span.batches = this.pictures(plants, span);
          for (const batch of span.batches) {
            const mesh = batch.mesh, n = mesh.count, take = Math.min(batch.count, mesh.instanceMatrix.count - n);
            if (take <= 0) continue;
            mesh.instanceMatrix.array.set(take === batch.count ? batch.matrices : batch.matrices.subarray(0, take * 16), n * 16);
            mesh.instanceColor.array.set(take === batch.count ? batch.colours : batch.colours.subarray(0, take * 3), n * 3);
            mesh.count = n + take;
            count += take;
          }
          continue;
        }
        span.batches = null;       // a root that is set on its own ground moves
        // All the tests in a span use the same concentric bands. At a
        // rainforest stop tens of thousands of roots cross this loop.
        // Keep the overlap guards, including a band starting below zero.
        const seen2 = seen * seen, exact2 = kind.exact * kind.exact;
        const near2 = kind.near * kind.near, nearEnd2 = kind.nearEnd * kind.nearEnd;
        const close2 = kind.close * kind.close;
        const inner2 = Math.max(0, kind.inner) ** 2, outer2 = Math.max(0, kind.outer) ** 2;
        for (let i = span.from; i < span.to; i++) {
          let x = root[i * 3], y = root[i * 3 + 1], z = root[i * 3 + 2];
          const dx = x - cx, dy = y - cy, dz = z - cz;
          const d2 = dx * dx + dy * dy + dz * dz;
          if (d2 > seen2) continue;
          if (!plants.exact[i] && d2 < exact2 && (d2 < near2 ? refineNear-- > 0 : refine-- > 0)) {
            plants.exact[i] = 1;
            const r = Math.hypot(x, y, z), want = p.R + p.height(_v.set(x / r, y / r, z / r), p.fullMaxFreq) - 0.03;
            x *= want / r; y *= want / r; z *= want / r;
            root[i * 3] = x; root[i * 3 + 1] = y; root[i * 3 + 2] = z;
          }
          const levels = kind.variants[plants.variant[i]];
          // Under WebGL a cell that arrives late still grows up out of the ground: there is no grain to bring it in by.
          const red = plants.shade[i * 3], green = plants.shade[i * 3 + 1], blue = plants.shade[i * 3 + 2];
          const last = levels.length - 1, far = plants.far[i], light = last === 1 || (far & 2) !== 0;
          for (let level = 0; level <= last; level++) {
            // A level is handed out from a step before the band it comes in over to past the one it gives way over.
            // The band it comes in over goes with the plant, in the bottom row of its matrix (scatterKeep).
            let band = null;
            if (level === 0) {
              if (d2 > nearEnd2) continue;
            } else if (level < last) {
              if (light || d2 < inner2 || d2 > close2) continue;
              band = kind.nearBand;
            } else {
              if (!(far & 1) || d2 < (light ? inner2 : outer2)) continue;
              band = light ? kind.nearBand : kind.midBand;
            }
            const mesh = levels[level], n = mesh.count;
            if (n >= mesh.instanceMatrix.count) continue;
            const m = mesh.instanceMatrix.array, at = n * 16;
            writeAxes(m, at, axes, i, grain ? 1 : grown);
            if (grain) { m[at + 3] = band ? band[0] : 0; m[at + 7] = band ? band[1] : 0; m[at + 11] = 1 - grown; } else { m[at + 3] = 0; m[at + 7] = 0; m[at + 11] = 0; }
            m[at + 12] = x - ox; m[at + 13] = y - oy; m[at + 14] = z - oz; m[at + 15] = 1;
            const colour = mesh.instanceColor.array;
            colour[n * 3] = red; colour[n * 3 + 1] = green; colour[n * 3 + 2] = blue;
            mesh.count = n + 1;
            count++;
          }
        }
      }
    }
    this.count = count;
    this.growing = growing;
    if (refine < 0 || refineNear < 0) this.dirty = true;        // more roots to set: come back
    for (const mesh of this.meshes) {
      mesh.visible = mesh.count > 0;
      if (!mesh.count) continue;
      // only what is drawn goes to the card
      for (const [attribute, width] of [[mesh.instanceMatrix, 16], [mesh.instanceColor, 3]]) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, mesh.count * width);
        attribute.needsUpdate = true;
      }
    }
  }

  // How thickly a rule's plant grows at a place, as a share of its peak. For finding a stand of it.
  densityAt(name, dir) {
    const rule = this.rules.find((each) => each.name === name), p = this.planet;
    if (!rule) return 0;
    const h = p.height(dir, p.fullMaxFreq);
    if (p.hasLiquid && h < p.seaLevel + 1.6) return 0;
    p.extrasAt(dir, h, p.fullMaxFreq, _extras);
    const r = p.R + h, moist = p.landMoisture(dir);
    return rule.suit({ wood: _extras.w, moist, snow: p.snowWeightAt(dir, h), rain: p.rainforestAt?.(dir, h, moist) ?? 0, t: p.landT(h), slope: 0.08,
      bank: p.hasLiquid ? 1 - smooth(2.5, 9, h - p.seaLevel) : 0 }) * thickness(rule, dir.x * r, dir.y * r, dir.z * r);
  }

  debugStats() {
    const kinds = {};
    for (const kind of this.kinds) {
      kinds[kind.id] = kind.variants.reduce((levels, meshes) => { meshes.forEach((mesh, level) => { levels[level] = (levels[level] || 0) + mesh.count; }); return levels; }, []);
    }
    let plants = 0;
    for (const cell of this.cells.values()) plants += cell.count;
    const lit = Object.fromEntries(this.kinds.map((kind) => [kind.id, kind.materials[0].material.color.toArray().map((v) => +v.toFixed(2))]));
    return { drawn: this.count, plants, cells: this.cells.size, queue: this.queue.length, late: this.late, speed: +this.velocity.length().toFixed(1), kinds, lit };
  }
}
