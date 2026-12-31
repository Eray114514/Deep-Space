// Draws a planet's plants from voxels (vegetation/tree-voxels.js) for the world
// renderer. The meshes that carry `userData.voxels` are never drawn: placement and
// culling fill their lists as they do any other's (vegetation-visibility.js), and
// here the lists of a view become voxels on its screen, or in a shadow map.
import * as THREE from 'three';
import { computeUniformLayout, packUniforms } from '../post/wgsl-pass.js';
import { paint } from '../../vegetation/tree-voxels.js';
import { vegetationDisturbance } from '../../vegetation/disturbance.js';
import { VoxelKit, VoxelTrees } from './voxel-trees.js';
import { SUN_GAP } from './materials/farflora-wgsl.js';
import { GROW_WGSL, PLANT_VOXELS_LAYOUT } from './materials/plant-voxels-wgsl.js';

const kits = new WeakMap();
function kitOf(device) {
  let kit = kits.get(device);
  if (!kit) {
    const visibility = GPUShaderStage.COMPUTE, layout = device.createBindGroupLayout({ label: 'plant voxels', entries: [
      { binding: 0, visibility, buffer: { type: 'uniform' } }, { binding: 1, visibility, texture: { sampleType: 'unfilterable-float' } }] });
    kits.set(device, kit = new VoxelKit(device, { own: { wgsl: GROW_WGSL, layout } }));
  }
  return kit;
}
const LAYOUT = computeUniformLayout(PLANT_VOXELS_LAYOUT);
// plants and batches of voxels there is room for from the start
const ROOM = [1 << 17, 1 << 20];
const VIEWS = 3;                 // sizes of picture that are kept at a time
// The leaves of a mesh thin out in the coarse texels of a shadow map. Voxels do not: this much of them casts what the mesh does.
export const CAST = { cover: 0.5 };
// Metres within which plants are drawn before it is asked what those behind them still show
export const FIRST = { metres: 400 };
// Plants and batches that a view may come to with so many plants on the pages in sight, and about it the field's own, which are few and take
// many batches each. A plant is a pixel wide `focal` pixels away at one metre. (Measured over woods of all latitudes, 60 to 1600 metres up.)
export const roomFor = (asked, focal) => [3.5e4 + 0.8 * asked, (1.25e6 + 5 * asked) * (focal / 1200) ** 2];
const viewLocal = new THREE.Matrix4(), clip = new THREE.Matrix4();
const isCarrier = (mesh, sun) => mesh.userData.voxels && mesh.count && !(sun && mesh.userData.distant);

export class PlantVoxels {
  constructor(device) {
    this.device = device; this.buffers = null; this.casting = null; this.grove = null;
    this.words = new ArrayBuffer(LAYOUT.byteSize); this.scratch = { buffer: this.words, bytes: new Uint8Array(this.words), f32: new Float32Array(this.words), i32: new Int32Array(this.words), u32: new Uint32Array(this.words) };
    this.uniform = device.createBuffer({ label: 'plant voxels', size: LAYOUT.byteSize, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }

  // The buffers of a set, once the pipelines are there. One world is walked at a time.
  #groveOf(set) {
    if (this.grove?.set === set) return this.grove;
    this.grove?.free();
    const kit = kitOf(this.device); if (kit.failed) set.failed = true; if (!kit.compiled) return null;
    const trees = new VoxelTrees(kit, { room: ROOM }), grove = this.grove = { set, trees, species: new Map(), views: [], suns: [], revision: 0,
      free: () => { for (const { own } of grove.species.values()) own.dispose(); trees.dispose(); if (this.grove === grove) { this.grove = this.buffers = this.casting = null; } } };
    for (const pack of set.packs) pack.there = false;
    set.release = grove.free; return grove;
  }

  // What has been baked since goes to the card, a plant a frame: a megabyte or so each
  #take({ set, trees }) {
    for (const pack of set.packs) if (pack.there && paint(pack)) trees.dress(pack.index, pack.look);
    const pack = set.packs.find((p) => p.baked); if (!pack) return;
    paint(pack); if (trees.put(pack.index, pack.baked, pack.look)) { pack.there = true; set.revision++; }
    pack.baked = null;
  }

  #speciesOf(world, grove, mesh) {
    const record = world.vegetation.meshes.get(mesh); if (!record?.matrix) return null;
    const { plants, voxels: set, treeLod } = mesh.userData; let known = grove.species.get(mesh);
    if (known?.own.matrices !== record.matrix || known.region !== record.region) { known?.own.dispose(); grove.species.set(mesh, known = { region: record.region, own: grove.trees.species({ matrices: record.matrix, range: record.region?.matrix, drawn: record.args.buffer, drawOffset: record.args.offset, most: record.capacity }), said: '', stands: [], revision: -1 }); }
    if (known.revision !== set.revision) { known.revision = set.revision; known.stands = set.standsOf(plants); known.said = ''; }
    if (!known.stands.length) return null;
    const begins = treeLod.x, shift = mesh.position.clone().sub(set.screen.position).toArray(), said = [begins, ...shift].join();
    if (known.said !== said) { known.said = said; known.own.write({ stages: plants.stages.toArray(), stands: known.stands, begins, shift }); }
    return known.own;
  }

  // The strikes and the wind that the claim asks for (GROW_WGSL)
  #own(world, set) {
    const { uniforms } = set.screen.material.userData.wgslWorld, strikes = world.gpuTexture(vegetationDisturbance.trees.texture, true);
    packUniforms(LAYOUT, uniforms, this.scratch); this.device.queue.writeBuffer(this.uniform, 0, this.words);
    if (this.strikes !== strikes) { this.strikes = strikes; this.group = this.device.createBindGroup({ layout: kitOf(this.device).layouts.own, entries: [{ binding: 0, resource: { buffer: this.uniform } }, { binding: 1, resource: strikes.createView() }] }); }
    return this.group;
  }

  #viewOf(list, trees, width, height, sun) {
    let at = list.findIndex((view) => view.width === width && view.height === height); const view = at >= 0 ? list.splice(at, 1)[0] : trees.view({ sun });
    list.unshift(view); while (list.length > VIEWS) list.pop().dispose(); return view;
  }

  // After the lists of a view are made, and before its render pass begins
  // (`ground`: the depths of the terrain, if there are any yet)
  encode(world, encoder, items, camera, projection, [width, height], sun, ground = null) {
    this.casting = null; if (!sun) this.buffers = null;
    const carriers = items.map((item) => item.mesh || item).filter((mesh) => isCarrier(mesh, sun)); if (!carriers.length) return;
    const set = carriers[0].userData.voxels, grove = this.#groveOf(set); if (!grove) return;
    const { trees } = grove; this.#take(grove); if (!trees.fits(width, height)) return;
    const species = carriers.map((mesh) => this.#speciesOf(world, grove, mesh)).filter(Boolean); if (!species.length) return;
    viewLocal.multiplyMatrices(camera.matrixWorldInverse, set.screen.matrixWorld); clip.multiplyMatrices(projection, viewLocal);
    const e = viewLocal.elements, toEye = (x, y, z) => [e[0] * x + e[1] * y + e[2] * z, e[4] * x + e[5] * y + e[6] * z, e[8] * x + e[9] * y + e[10] * z];
    const view = this.#viewOf(sun ? grove.suns : grove.views, trees, width, height, sun);
    let asked = 0; if (!sun) for (const mesh of carriers) asked += world.vegetation.meshes.get(mesh)?.asked ?? 0;
    trees.encode(encoder, view, { clip: clip.elements, eye: sun ? toEye(0, 0, 1) : toEye(-e[12], -e[13], -e[14]), scale: sun ? 0.5 * width * projection.elements[0] : 0.5 * height * projection.elements[5],
      width, height, fine: sun ? 1 : set.fine, gaps: sun ? SUN_GAP : 1, cover: sun ? CAST.cover : 1, first: FIRST.metres, ground: sun ? null : ground,
      ahead: sun ? null : roomFor(asked, 0.5 * height * projection.elements[5] / set.fine) }, species, { group: this.#own(world, set) });
    if (sun) this.casting = view; else this.buffers = view.buffers;
  }

  // into the shadow map that is being drawn
  cast(pass) { if (this.casting) this.grove.trees.cast(pass, this.casting); this.casting = null; }

  dispose() { this.grove?.free(); this.uniform.destroy(); }
}
