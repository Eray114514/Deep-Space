// The plants on the ground of a living world: ferns and broad-leaved
// weeds under its trees, flowers in drifts across its meadows, tussocks in the
// grass and on the high ground. In the wet lowlands of its tropics the same
// ground is rainforest floor: a carpet of heart-shaped leaves, ferns to the
// waist, clumps of philodendron, and fronds as high as the chest.
//
// Where a plant stands is a pure function of the planet and a cell of its
// surface, so a fern is where it was when you come back. Each kind grows where
// its ground is: by the cover of the wood, the wet of the country, the height
// of the land and the slope, the same fields the ground itself is painted by.
// Inside that ground a kind keeps to drifts and colonies of its own.
//
// Most of the meshes are packages that tools/grow-ground-plants.mjs grows, leaf
// by leaf, and come with the game. They took the place of scans, whose leaves
// were pictures on a few bent cards. The poppies are still
// scans, from the asset site (src/plant-catalog.js). A game that cannot fetch a
// package has none of that plant and no errors.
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
import { groveAt, undergrowth } from './vegetation/grove.js';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { roundStalks, standHearts } from './vegetation/flower-hearts.js';
import { PLANTS_GROWN, PLANTS_LOCAL, PLANTS_PUBLISHED } from './plant-catalog.js';
import { download, loadImage } from './binary-asset.js';
import { visit, startPlacement, holdScan, loadSurfaceScan, prepareScans, RETIRE_AFTER, retireScans, scanManifest } from './surface-scan-library.js';
import { releaseAfterUpload } from './release-pixels.js';
import { webgpuPort } from './webgpu/registry.js';
import { scriptBack, scriptLost } from './worker-loss.js';
import { applyWindSway } from './shaders.js';
import { VegetationFrame } from './vegetation-frame.js';
import { direction, discover } from './vegetation/surface-cells.js';
import { excludedRoot, fieldFootprints } from './vegetation/plant-footprints.js';
import { buildPlantCell, CELL, plantRules, plantSnapshot, SETS, thickness } from './plant-placement.js';
export { plantAxes } from './plant-placement.js';
import { publishScanBatch } from './vegetation/scan-batch.js';
import { DistantGroundPlants } from './webgpu/world/distant-ground-plants.js';
import { CARD_KINDS } from './plant-cards.js';
import { Epiphytes } from './vegetation/epiphytes.js';

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// What is drawn: a plant, and how it is seen.
//   near, mid, far   how far each level is drawn, in metres (no mid: two levels).
//                    The near mesh has every leaf and pinna of the plant and is for
//                    the few steps about the eye; in the middle one a frond is one sheet
//   sway             how far it moves in the wind
//   shade            how many of its levels cast a shadow
//   scan             it is a scan, not one of the grown
//   carded           how bright its cards are (plant-cards.js), where they are not of the same plant: one number,
//                    or three where leaves would grey what a stand of flowers is seen as
//   beside           it sits on trees (vegetation/epiphytes.js), in every country that this plant of the ground grows in
//   tone, gain       how bright: a leaf is as dark as a leaf is, and the grass it
//                    stands in is the world's own. The plant is made up to `tone`
//                    times as bright as that grass, a flower `gain` times as bright
//                    as it was grown. The colours stay the plant's own.
const DRAWN = [
  { id: 'lady_fern', near: 14, mid: 32, far: 95, sway: 0.045, shade: 2, tone: 0.52 },
  { id: 'bracken_fern', near: 17, mid: 38, far: 95, sway: 0.05, shade: 2, tone: 0.56 },
  { id: 'leather_fern', near: 11, mid: 26, far: 60, sway: 0.04, shade: 1, tone: 0.5 },
  { id: 'leafy_weeds', near: 7.5, mid: 20, far: 40, sway: 0.02, shade: 1, tone: 0.78 },
  { id: 'grass_clumps', near: 8, mid: 22, far: 55, sway: 0.07, shade: 1, tone: 0.8 },
  { id: 'tundra_grass', near: 8, mid: 22, far: 60, sway: 0.07, shade: 1, tone: 1.0 },
  { id: 'field_poppy', scan: true, variants: 5, near: 8, far: 120, sway: 0.08, shade: 0, gain: 2.1, carded: 1.6 },
  { id: 'white_windflower', near: 7.5, mid: 20, far: 100, sway: 0.07, shade: 1, gain: 0.9 },
  { id: 'money_plant', near: 5.5, mid: 14, far: 40, sway: 0.02, shade: 1, tone: 0.6 },
  { id: 'xanadu', near: 15, mid: 36, far: 90, sway: 0.03, shade: 1, tone: 0.72 },
  { id: 'hill_lupin', near: 5.5, mid: 20, far: 110, sway: 0.05, shade: 2, gain: 0.95, carded: [1.34, 1.14, 1.58] },
  { id: 'rosebay', near: 6, mid: 21, far: 110, sway: 0.06, shade: 2, gain: 0.95, carded: [1.34, 1.0, 1.42] },
  { id: 'nest_fern', gloss: 1, beside: 'lady_fern', near: 13, mid: 34, far: 62, sway: 0.05, shade: 2, tone: 0.66 },
  { id: 'polypody', gloss: 0.25, beside: 'lady_fern', near: 6.5, mid: 17, far: 40, sway: 0.1, shade: 1, tone: 0.56 },
  { id: 'ivy', gloss: 0.7, beside: 'lady_fern', near: 5, mid: 17, far: 46, sway: 0.16, shade: 1, tone: 0.34 },
  { id: 'shingle_plant', gloss: 0.55, beside: 'lady_fern', near: 5.5, mid: 18, far: 48, sway: 0.04, shade: 1, tone: 0.5 },
  { id: 'air_roots', gloss: 0.4, beside: 'lady_fern', near: 7, mid: 22, far: 44, sway: 0.035, shade: 1, tone: 0.6 },
];

const STEP = 1.5;            // the walker goes this far before the plants are handed out again
// scatterKeep offsets either end by up to 24% of the band. Submit both
// levels over that whole interval, plus the distance between assignments.
const margin = (band) => (band[1] - band[0]) * 0.24 + STEP + 0.5;
const SHOW_BELOW = 150;      // metres above the ground: higher than this none can be made out
const CAPACITY = [700, 2600, 9000];   // plants one variant can show at once: near mesh, mid mesh, pictures
const AHEAD = 24;            // metres past the last of its meshes that cells are held ready
const ARRIVE_MS = 700;       // a cell made late, in plain sight, comes in through the screen's grain over this long
const LEAD_S = 0.8;          // cells are made about where the eye will be this many seconds on
const LATE_MS = 3.2;         // what a frame may spend on cells that should already be there
const EXACT_WITHIN = 40;     // no plant waits to come nearer than this before it is set on the ground under its own root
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
const _extras = new THREE.Vector4();
const _colour = new THREE.Color();
const _lead = new THREE.Vector3();
const asked = () => new URLSearchParams(globalThis.location?.search ?? '').get('plants');
const grown = scanManifest('plants', () => (asked() === '0' ? null : PLANTS_GROWN));
const scanned = scanManifest('plants', () => {
  if (asked() === '0') return null;
  return globalThis.__NMS_DEV_SERVER__ && asked() !== 'published' ? PLANTS_LOCAL : PLANTS_PUBLISHED;
});

// Reserve the scan's placement slot even when its host is unreachable.
// The grown plants need only their own manifest. A late poppy uses the
// normal per-frame publication path without rebuilding the field.
const manifest = async options => {
  if (asked() === '0') return null;
  const scans = scanned(options);
  const own = await grown(options);
  const plants = {};
  for (const { id, scan, variants } of DRAWN) {
    if (scan) plants[id] = { scans, variants };
    else if (own?.plants[id]) plants[id] = { ...own.plants[id], lib: own };
  }
  return { plants, cards: own?.cards && { ...own.cards, base: own.base, lib: own } };
};

// One plant of the catalogue: its variants, each a list of geometries from near to far.
const plantIds = set => drawnPlants(set).map(spec => spec.id);
function drawnPlants(set) {
  return DRAWN.filter(spec => set.some(rule => rule.plant === (spec.beside ?? spec.id)));
}

// where in its picture a flower's heart is, if it is one flat square of it
export const HEARTS = { white_windflower: [0.64, 0, 0.82, 0.35] };
// and where its stalks are
export const STALKS = { white_windflower: [0, 0.76, 0.5, 0.84] };

function loadPlant({ plants }, id, options) {
  if (plants[id]?.scans) return plants[id].scans.then(lib => {
    if (!lib?.plants[id] || options?.signal.aborted) return null;
    return loadPlant({ plants: { [id]: { ...lib.plants[id], lib } } }, id, options);
  });
  if (!plants[id]) return Promise.resolve(null);
  const { lib, file } = plants[id];
  if (!lib.loaded.has(id)) {
    lib.loaded.set(id, loadSurfaceScan(loader, lib.base + file, undefined, options).then((gltf) => {
      const variants = [];
      let leaf = null, far = null;
      gltf.scene.traverse((node) => {
        const match = node.isMesh && /^v(\d+)_l(\d+)$/.exec(node.name);
        if (!match) return;
        if (STALKS[id]) roundStalks(node.geometry, STALKS[id]);
        (variants[Number(match[1])] ??= [])[Number(match[2])] = HEARTS[id] && match[2] === '0' ? standHearts(node.geometry, HEARTS[id]) : node.geometry;
        if (node.material.name === 'far') far = node.material.map; else leaf = node.material.map;
      });
      for (const map of [leaf, far]) if (map) {
        map.anisotropy = 4;
        if (webgpuPort('world-renderer')) releaseAfterUpload(map, () => lib.loaded.delete(id));
      }
      const about = gltf.scene.userData;
      // (what hangs below its foot was grown over the ground; its foot goes on the bark)
      variants.forEach((levels, v) => { const drop = about.variants?.[v]?.drop; if (drop) for (const geometry of levels) geometry.translate(0, -drop, 0); });
      holdScan(lib, id, [leaf, far, ...variants.flat()]);
      return { id, about, variants: variants.filter(Boolean), leaf, far };
    }).catch(() => {
      lib.loaded.delete(id);
      return null;
    }));
  }
  return lib.loaded.get(id);
}

// The cards of all plants: their picture, and where each lies.
function loadCards({ lib, base, file, picture, models }, options) {
  if (!lib.loaded.has(file)) {
    lib.loaded.set(file, Promise.all([
      download(base + file, options),
      loadImage(base + picture, options).then(image => {
        const texture = new THREE.Texture(image);
        texture.needsUpdate = true;
        return texture;
      }),
    ]).then(([corners, map]) => {
      map.flipY = false; map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4; map.name = 'cards of ground plants';
      return { models, corners: new Float32Array(corners), map };
    }).catch(error => {
      if (!options?.signal.aborted) lib.cards = null;
      lib.loaded.delete(file);
      return null;
    }));
  }
  return lib.loaded.get(file);
}

export class PlantField {
  constructor({ reach = 1, streamBudgetMs = 1, growth = 1 } = {}) {
    this.reach = reach;
    this.growth = growth;        // how much grows on the trees
    this.streamBudgetMs = streamBudgetMs;
    this.planet = null;
    this.kinds = [];             // what is drawn here, with its meshes
    this.incoming = [];
    this.rules = [];             // what grows here, and where
    this.meshes = [];
    this.frames = new Map();     // fade range -> VegetationFrame
    this.cells = new Map();
    this.queue = [];
    this.pending = new Map();
    this.wanted = new Set();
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
    this.trail = 0;
    this.seenAt = 0;
    this.late = 0;               // cells made after they could already be seen, since the field was made
    this.beyond = null;          // those the graphics card sows past the meshes, where it can
    this.epiphytes = null;         // those that sit on the trees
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

  // Start the optional downloads on approach. Publication, instances
  // and collision remain owned by setPlanet, including on a reversal.
  prepareApproach(planet) {
    visit(this, planet, SHOW_BELOW * 2);
    prepareScans(this, SETS[planet.type], manifest, plantIds, loadPlant);
  }

  setPlanet(planet) {
    this.clear(planet);
    this.planet = planet;
    const set = planet && SETS[planet.type];
    if (!set) return;
    const token = ++this.token;
    const drawn = drawnPlants(set);
    const options = visit(this, planet, SHOW_BELOW * 2);
    manifest(options).then(lib => {
      if (!lib || token !== this.token) return;
      this.retire = { libs: new Set(Object.values(lib.plants).map((row) => row.lib).filter(Boolean)), ids: drawn.map((spec) => spec.id), at: performance.now() + RETIRE_AFTER };
      this.beginPlants(lib, (lib, id) => loadPlant(lib, id, options), drawn, set);
    });
  }

  beginPlants(lib, load, drawn = drawnPlants(SETS[this.planet.type]), set = SETS[this.planet.type]) {
    const { token, planet } = this;
    this.radius = 0;
    // Only the WGSL scatter material exchanges two levels pixel by pixel; under
    // WebGL one gives way to the next at a line.
    this.grain = Boolean(webgpuPort('scatter'));
    const beyond = this.beyond = this.grain && lib.cards && DistantGroundPlants.suits(planet) ? new DistantGroundPlants(planet, { scale: this.reach }) : null;
    drawn.forEach(spec => {
      const row = lib.plants[spec.id];
      if (!row) return;
      // Draw order and placement are independent of GLB arrival. Older
      // manifests have no count and safely reuse their first variant.
      const count = Number.isSafeInteger(row.variants) && row.variants > 0 && row.variants <= 256 ? row.variants : 1;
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
      const kind = { ...spec, near, mid, far, variants: new Array(count), materials: [], close: after(midBand ?? nearBand),
        nearEnd: after(nearBand), inner: before(nearBand), exact: Math.min(EXACT_WITHIN, after(nearBand) + 5),
        outer: midBand ? before(midBand) : 0, nearBand, midBand,
        // under WebGL no shader knows the roof of a wood: what grows there is made darker
        roofLoss: this.grain ? 0 : 0.5,
        index: this.kinds.length };
      // from where its meshes end the graphics card has it
      if (beyond && CARD_KINDS.some(({ id }) => id === spec.id)) { kind.beyond = true; kind.far = kind.close; }
      this.kinds.push(kind);
      this.radius = Math.max(this.radius, kind.far + (kind.beyond ? AHEAD : 0));
      load(lib, spec.id).then(asset => {
        if (token === this.token && asset?.variants.length) this.incoming.push({ kind, asset, thick });
      }, () => {});
    });
    if (beyond) loadCards(lib.cards, this.visit?.options).then((cards) => {
      if (token !== this.token) return;
      if (cards) { this.cards = cards; this.toned = null; return; }
      // without them the CPU goes on by itself
      delete lib.cards; this.setPlanet(null); this.setPlanet(planet);
    });
    this.rules = plantRules(planet, this.kinds);
    const riders = this.kinds.filter((kind) => kind.beside);
    this.epiphytes = riders.length ? new Epiphytes(planet, new Map(riders.map((kind) => [kind.id, kind])), this.growth) : null;
    this.ready = this.kinds.length > 0;
    if (this.ready) startPlacement(this, () => this.startWorker());
    this.dirty = true;
    this.toned = null;
  }

  publishPlant({ kind, asset, thick }) {
    const planet = this.planet, spec = kind;
    const { far, midBand, nearBand } = kind;
    const count = kind.variants.length;
    kind.asset = asset;
    // From the near mesh outward: the band a level gives way over. The last gives way to nothing: at the
    // far rim a plant thins out of sight through the same grain, where under WebGL it shrinks to nothing.
    const rim = this.grain ? { out: [far * 0.7, far] } : { rim: [far * 0.7, far] };
    const levels = midBand ? [{ out: nearBand }, { out: midBand }, rim] : [{ out: nearBand }, rim];
    const materials = levels.map(({ rim, out }, level) => {
      const frame = this.frame(rim, out);
      const last = level === levels.length - 1;
      let material = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, side: THREE.DoubleSide,
        map: last ? asset.far : asset.leaf, alphaTest: last ? 0.3 : 0.38 });
      material.userData.gloss = last ? 0 : spec.gloss ?? 0;
      material = applyWindSway(material, spec.sway, true, frame);
      const mean = (last ? asset.about.farMean : asset.about.mean) || asset.about.mean;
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
      // When the GPU places distant cards both CPU placement paths skip
      // the last level. Keep its slot and one valid colour for prewarming.
      // A missing card atlas rebuilds the field with ordinary capacities.
      const room = pictures && kind.beyond ? 1 : Math.ceil(capacity);
      const mesh = new THREE.InstancedMesh(geometry, material, room);
      mesh.name = `plant:${spec.id}:${variant}:${level}`;
      mesh.count = 0;
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.castShadow = !pictures && (this.grain || level < spec.shade);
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
    for (let i = kind.variants.length; i < count; i++) kind.variants.push(kind.variants[i % asset.variants.length]);
    this.dirty = true;
    this.toned = null;
  }

  // The plants past the meshes, once their cards have come and what they look like is known.
  growBeyond(meadow) {
    const { beyond, cards } = this; if (!beyond || !cards) return;
    const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], looks = {};
    for (const kind of this.kinds) if (kind.beyond) {
      const mean = kind.asset?.about.mean; if (!kind.asset) return;
      looks[kind.id] = { sway: kind.sway, band: kind.midBand ?? kind.nearBand, tone: kind.carded ?? kind.gain ?? (mean ? Math.min(6, Math.max(1, kind.tone * meadow / luma(mean))) : 1) };
    }
    for (const { id } of CARD_KINDS) looks[id] ??= { sway: 0, band: [0, 1], tone: 1 };
    const table = beyond.publish(cards, looks); if (beyond.meshes.length) return;
    const frame = this.frame(null, null), { planet } = this;
    let material = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, side: THREE.DoubleSide, map: cards.map, alphaTest: 0.5 });
    material.userData.beyond = { table, eye: new THREE.Vector3() }; material = applyWindSway(material, 0.05, true, frame);
    webgpuPort('scatter')(material, () => frame.syncInteractions(planet.bodyId || planet.seed)); beyond.grow(material); this.dirty = true;
  }

  // Set the plants' brightness by this world's grass.
  tone(grass) {
    this.toned = grass;
    const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    const meadow = luma(grass ? [grass.r, grass.g, grass.b] : [0.09, 0.14, 0.03]);
    for (const kind of this.kinds) {
      for (const { material, mean } of kind.materials) {
        if (!mean || !(luma(mean) > 0)) continue;
        material.color.setScalar(kind.gain ?? Math.min(6, Math.max(1, kind.tone * meadow / luma(mean))));
      }
    }
    this.growBeyond(meadow);
  }

  clear(next = null) {
    if (next !== this.visit?.planet) visit(this, null);
    this.incoming.length = 0;
    this.beyond?.meshes[0]?.material.dispose(); this.beyond?.dispose(); this.beyond = this.cards = null;
    this.stopWorker();
    this.wanted.clear();
    this.retire = null;
    this.seenAt = 0;
    this.velocity.set(0, 0, 0);
    this.late = 0;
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
    this.epiphytes = null;
    this.count = 0;
    this.cells.clear();
    this.queue = [];
    this.centre = null;
    this.assigned.set(Infinity, 0, 0);
  }

  startWorker() {
    if (typeof Worker === 'undefined' || !this.planet.createTerrainSnapshot) return;
    try {
      const url = new URL('./plant-worker.js', import.meta.url);
      url.search = new URL(import.meta.url).search;
      const worker = this.worker = new Worker(url, { type: 'module' });
      worker.onerror = worker.onmessageerror = event => {
        if (worker !== this.worker) return;
        const lost = !this.workerReady && scriptLost(event), { token } = this;
        this.stopWorker();
        if (lost) scriptBack(url, this.losses = (this.losses ?? -1) + 1).then(() => {
          if (token === this.token && !this.worker) this.startWorker();
        }, () => {});
      };
      worker.onmessage = ({ data }) => {
        if (worker !== this.worker) return;
        if (data.ready) this.workerReady = true;
        else this.finished = data;
      };
      worker.postMessage(plantSnapshot(this.planet, this.kinds));
    } catch {
      this.stopWorker();
    }
  }

  stopWorker() {
    this.worker?.terminate();
    this.worker = null;
    this.workerReady = false;
    this.finished = null;
    this.pending.clear();
    this.centre = null; // rediscover outstanding jobs after a failure
  }

  // Commit against the current footprint, never the one at dispatch. A
  // new pad can invalidate all the placement decisions in an occupied cell.
  accept(camLocal, now) {
    for (const { key, plants } of this.finished) {
      const cell = this.pending.get(key);
      if (!cell || !this.wanted.has(key)) continue;
      plants.centre = new THREE.Vector3().copy(plants.centre);
      if (plants.count && this.exclusions(plants.centre)) {
        this.queue.unshift(cell);
        continue;
      }
      for (const span of plants.spans ?? []) span.kind = this.kinds[span.kind];
      if (Number.isFinite(this.assigned.x) && plants.centre.distanceTo(camLocal) < this.radius * 1.075 + CELL * 0.75) {
        this.late++;
        plants.born = now;
      }
      this.cells.set(key, plants);
      this.dirty = true;
    }
    this.finished = null;
    this.pending.clear();
  }

  dispatch(reserve) {
    // Until the worker has its modules and the world snapshot, keep the
    // cells available to the foreground instead of stranding a whole batch.
    if (!this.workerReady || this.pending.size || this.queue.length <= reserve) return;
    const cells = this.queue.splice(reserve, 36);
    for (const cell of cells) this.pending.set(cell.key, cell);
    try { this.worker.postMessage(cells); }
    catch {
      this.queue.splice(reserve, 0, ...cells);
      this.stopWorker();
    }
  }

  exclusions(origin) {
    const cover = { planet: this.planet, origin, radius: CELL, revision: 0 };
    fieldFootprints(cover);
    if (cover.boxCount) return (x, y, z) =>
      excludedRoot(cover.boxData, cover.boxCount, _w.set(x, y, z).sub(origin), 0.6);
  }

  build(cell, seen) {
    const plants = buildPlantCell(this.planet, this.rules, cell, origin => this.exclusions(origin));
    if (seen) plants.born = performance.now();
    return plants;
  }

  update(planet, camLocal, alt, budgetMs = this.streamBudgetMs) {
    if (this.visit && (planet !== this.visit.planet || alt > 40000)) visit(this, null);
    const wanted = planet && SETS[planet.type] && alt < SHOW_BELOW * 10 ? planet : null;
    if (wanted !== this.planet) { if (wanted) this.setPlanet(wanted); else this.clear(); }
    if (!this.planet || !this.ready) return;
    const p = this.planet, start = performance.now();
    if (this.retire && start > this.retire.at) { for (const lib of this.retire.libs) retireScans(lib, this.retire.ids); this.retire = null; }
    if (this.incoming.length) this.publishPlant(this.incoming.shift());
    // the grass has its colour once the world's flora is made
    if (this.toned !== (p.flora?.grassTint ?? false)) this.tone(p.flora?.grassTint ?? false);
    if (this.beyond?.meshes.length) {
      // (what the frames go by has to follow the eye as long as any plant is seen)
      if (this.origin.distanceToSquared(camLocal) > 900 * 900) this.recentre(camLocal);
      const seen = alt < this.beyond.end; if (seen) for (const frame of this.frames.values()) { frame.uniforms.uScatterCam.value.copy(camLocal).sub(this.origin); frame.syncInteractions(p.bodyId || p.seed); }
      this.beyond.show(p.terrainMaterial?.userData.wgslWorld?.ground, camLocal, alt, this.origin);
    }
    const visible = alt <= SHOW_BELOW;
    if (!visible && this.count) {
      for (const mesh of this.meshes) { mesh.count = 0; mesh.visible = false; }
      this.count = 0;
      this.assigned.set(Infinity, 0, 0);
    }
    // Start the asset request high enough for a fast approach. Only lay
    // out cells in the last stretch, and never submit hidden meshes.
    if (alt > SHOW_BELOW * 4) {
      this.seenAt = 0;
      this.velocity.set(0, 0, 0);
      return;
    }
    _up.copy(camLocal).normalize();
    const dt = (start - this.seenAt) * 0.001;
    const step = this.seenAt ? camLocal.distanceTo(this.seenFrom) : 0;
    // At most one batch completes per update. A slow frame should not
    // collapse the predicted disk and throw away the previous batch.
    // Bound the lookahead by both wall time and travel per update.
    const continuous = this.seenAt && dt > 0 && step < this.radius * 1.5;
    const descent = continuous ? Math.max(0, this.lastAltitude - alt) : 0;
    if (continuous) {
      _w.subVectors(camLocal, this.seenFrom).divideScalar(Math.min(dt, 0.08));
      if (_w.lengthSq() < 2400 ** 2) this.velocity.lerp(_w, 1 - Math.exp(-dt * 14));
      else this.velocity.set(0, 0, 0);
    } else this.velocity.set(0, 0, 0);
    this.seenFrom.copy(camLocal);
    this.seenAt = start;
    this.lastAltitude = alt;
    const radial = this.velocity.dot(_up);
    _w.copy(this.velocity).addScaledVector(_up, -radial);
    const speed = _w.length(), reach = this.radius * 1.08 + CELL;
    const lead = Math.min(this.radius * 0.72, speed * LEAD_S);
    _lead.copy(_up).addScaledVector(_w, lead / (Math.max(1, speed) * p.R)).normalize();
    // Cover the expanding footprint before crossing the fade band. On a
    // vertical dive the projected centre stays still while this disk grows.
    const predicted = Math.max(0, alt - Math.max(descent * 24, -radial * 0.75) - CELL);
    const radius = Math.sqrt(Math.max(CELL * CELL, reach ** 2 - predicted ** 2));
    // Keep already built batches behind the ship through a hard turn or
    // short stop. Decay over several updates, then release even if stationary.
    // The margin affects eviction only, never discovery or drawing.
    const travel = step * 8 >= CELL ? step * 8 : 0;
    const trail = continuous ? Math.min(this.radius, Math.max(travel, this.trail - CELL * 0.5)) : 0;
    const releaseTrail = !trail && this.trail > 0;
    this.trail = trail;
    if (releaseTrail || !this.centre || this.centre.distanceToSquared(_lead) * p.R ** 2 > (CELL * 0.5) ** 2
        || Math.abs(radius - this.plannedRadius) > CELL * 0.5) {
      (this.centre ??= new THREE.Vector3()).copy(_lead);
      this.plannedRadius = radius;
      const cells = discover(_lead, p, CELL, radius);
      const keep = this.wanted;
      keep.clear();
      for (const cell of cells) keep.add(cell.key);
      // A reversal must not drop unfinished work under the camera.
      if (lead > CELL && predicted < reach) {
        for (const cell of discover(_up, p, CELL, radius, false)) {
          if (!keep.has(cell.key)) { cells.push(cell); keep.add(cell.key); }
        }
      }
      const retainSq = (reach + CELL + trail) ** 2;
      for (const [key, plants] of this.cells) {
        if (keep.has(key) || plants.centre.distanceToSquared(camLocal) < retainSq) continue;
        this.cells.delete(key);
        this.dirty = true;
      }
      this.queue = cells.filter(cell => !this.cells.has(cell.key) && !this.pending.has(cell.key));
    }
    const queued = this.queue.length;
    if (this.finished) this.accept(camLocal, start);
    const blocked = this.queue.length - queued;
    // How far the eye is from the middle of a cell still to be made.
    const away = (cell) => { direction(cell.face, cell.x + 0.5, cell.y + 0.5, cell.n, _v); return Math.hypot(_v.distanceTo(_up) * p.R, alt); };
    // A cell that should already be there is made at once, whatever else the
    // frame is busy with; so is a place just come to, which fills in a second
    // or two. After that the rim keeps up on what the frame can spare.
    const overdue = this.queue.length > 0 && away(this.queue[0]) < this.radius * 1.075 + CELL * 0.75;
    // A ship going fast needs more cells a second than a walker: the time given
    // grows with what is waiting, so the field falls no further behind.
    // Keep urgent work available locally on first use and in blocked cells.
    this.dispatch(blocked + (overdue || !this.cells.size ? 4 : 0));
    const budget = this.worker ? budgetMs
      : Math.min(LATE_MS + 1, Math.max(budgetMs, overdue ? LATE_MS : 0, this.queue.length * 0.07));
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
    if (!visible) return;
    if (alt < SHOW_BELOW * 0.4 && this.epiphytes?.update(camLocal, start)) this.dirty = true;
    this.fast = this.velocity.lengthSq() > 30 ** 2;
    for (const frame of this.frames.values()) {
      frame.uniforms.uScatterCam.value.copy(camLocal).sub(this.origin);
      frame.syncInteractions(p.bodyId || p.seed);
    }
    const moved = this.assigned.distanceTo(camLocal);
    const align = THREE.MathUtils.smoothstep(alt, 6, 24);
    const bed = groveAt(p);
    if ((bed?.version ?? 0) !== this.groveVersion) this.dirty = true;
    // Let the final morph settle, then stop resubmitting a stationary field.
    if (moved > STEP || p.lod?.groundLodDeficit || p.lod?.pendingBuilds) this.settleUntil = start + 500;
    // new cells are handed out a few times a second while a place fills, and roots still to be set are set at that pace
    if (moved > STEP || this.growing || (this.dirty && start - this.assignedAt > (this.queue.length ? 120 : 80))
        || (this.aligning && start < this.settleUntil && start - this.assignedAt > 70)) this.assign(camLocal, align);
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

  // Lay everything out about another place, for the sake of its last few millimetres.
  recentre(camLocal) {
    this.origin.copy(camLocal);
    this.stamp++;
    this.assigned.set(Infinity, 0, 0);
    for (const mesh of this.meshes) mesh.position.copy(this.origin);
    for (const frame of this.frames.values()) {
      frame.setOrigin(this.origin);
      frame.uniforms.uScatterCam.value.copy(camLocal).sub(this.origin);
    }
  }

  // Whatever there is of plants, on the ground and on the trees, in the parcels they are made in.
  * standing() { yield* this.cells.values(); if (this.epiphytes) yield* this.epiphytes.cells.values(); }

  // Hand every plant in reach to the meshes of the levels it is seen at.
  assign(camLocal, align = 0) {
    const grove = groveAt(this.planet);
    this.groveVersion = grove?.version ?? 0;
    const p = this.planet, now = performance.now();
    this.dirty = false;
    this.assignedAt = now;
    this.assigned.copy(camLocal);
    if (this.origin.distanceToSquared(camLocal) > 900 * 900) this.recentre(camLocal);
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
    this.aligning = false;
    const surface = {};
    for (const plants of this.standing()) {
      if (!plants.count) continue;
      const away = plants.centre.distanceTo(camLocal);
      if (away > reachAll) continue;
      // On approach the drawn triangles may still be hundreds of metres
      // wide. Follow their common displacement across this 16 m cell,
      // leaving both the exact roots and cached instance batches intact.
      let lx = 0, ly = 0, lz = 0;
      if (align && !plants.onTree && p.lod?.renderedRadiusAt) {
        const r = plants.centre.length();
        const shown = p.lod.renderedRadiusAt(_v.copy(plants.centre).multiplyScalar(1 / r), surface);
        if (shown != null && surface.cellSize > 4) {
          const shift = (shown - r) * align * THREE.MathUtils.smoothstep(surface.cellSize, 4, 14);
          lx = _v.x * shift;
          ly = _v.y * shift;
          lz = _v.z * shift;
          this.aligning = true;
        }
      }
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
        if (!span.kind.variants[0]) continue;
        const kind = span.kind, seen = kind.beyond ? kind.far : kind.far * 1.08 + 1;
        if (away > seen + plants.reach) continue;
        if (away > span.zone && grown === 1) {
          if (kind.beyond) continue;
          if (span.batches?.stamp !== this.stamp) span.batches = this.pictures(plants, span);
          for (const batch of span.batches) {
            const mesh = batch.mesh, n = mesh.count, take = Math.min(batch.count, mesh.instanceMatrix.count - n);
            if (take <= 0) continue;
            mesh.instanceMatrix.array.set(take === batch.count ? batch.matrices : batch.matrices.subarray(0, take * 16), n * 16);
            if (lx || ly || lz) {
              const m = mesh.instanceMatrix.array;
              for (let at = n * 16 + 12; at < (n + take) * 16; at += 16) {
                m[at] += lx; m[at + 1] += ly; m[at + 2] += lz;
              }
            }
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
          let vigour = 1;
          if (grove && !plants.onTree && d2 < 36*36) {
            const gain = undergrowth(grove, _v.set(x,y,z), kind.id);
            vigour += (gain - 1) * (1 - THREE.MathUtils.smoothstep(d2, 11*11, 21*21));
            if (vigour < 0.075) continue;
          }
          const levels = kind.variants[plants.variant[i]];
          // Under WebGL a cell that arrives late still grows up out of the ground: there is no grain to bring it in by.
          const red = plants.shade[i * 3], green = plants.shade[i * 3 + 1], blue = plants.shade[i * 3 + 2];
          // (where the graphics card has them from here on, every one comes to it by way of the mesh between)
          const last = levels.length - 1, far = plants.far[i], light = last === 1 || (!kind.beyond && (far & 2) !== 0);
          for (let level = 0; level <= (kind.beyond ? last - 1 : last); level++) {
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
            writeAxes(m, at, axes, i, vigour * (grain ? 1 : grown));
            if (grain) { m[at + 3] = band ? band[0] : 0; m[at + 7] = band ? band[1] : 0; m[at + 11] = 1 - grown; } else { m[at + 3] = 0; m[at + 7] = 0; m[at + 11] = 0; }
            m[at + 12] = x - ox + lx; m[at + 13] = y - oy + ly; m[at + 14] = z - oz + lz; m[at + 15] = 1;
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
    for (const mesh of this.meshes) publishScanBatch(mesh, 'understory');
  }

  // How thickly a rule's plant grows at a place, as a share of its peak. For finding a stand of it.
  densityAt(name, dir) {
    const rule = this.rules.find((each) => each.name === name), p = this.planet;
    if (!rule) return 0;
    const h = p.height(dir, p.fullMaxFreq);
    if (p.hasLiquid && h < p.seaLevel + 1.6) return 0;
    p.extrasAt(dir, h, p.fullMaxFreq, _extras);
    const moist = p.landMoisture(dir), snow = p.snowWeightAt(dir, h);
    return rule.suit({ wood: _extras.w, moist, snow, hem: snow, rain: p.rainforestAt?.(dir, h, moist) ?? 0, t: p.landT(h), slope: 0.08,
      bank: p.hasLiquid ? 1 - smooth(2.5, 9, h - p.seaLevel) : 0 }) * thickness(rule, dir.x * p.R, dir.y * p.R, dir.z * p.R);
  }

  debugStats() {
    const kinds = {};
    for (const kind of this.kinds) {
      kinds[kind.id] = kind.variants.reduce((levels, meshes) => { meshes.forEach((mesh, level) => { levels[level] = (levels[level] || 0) + mesh.count; }); return levels; }, []);
    }
    let plants = 0;
    for (const cell of this.cells.values()) plants += cell.count;
    const lit = Object.fromEntries(this.kinds.filter(kind => kind.materials.length).map((kind) => [kind.id, kind.materials[0].material.color.toArray().map((v) => +v.toFixed(2))]));
    return { drawn: this.count, plants, cells: this.cells.size, queue: this.queue.length + this.pending.size,
      late: this.late, speed: +this.velocity.length().toFixed(1), kinds, lit };
  }
}
