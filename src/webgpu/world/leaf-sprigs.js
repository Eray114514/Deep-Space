// Real leaves close to the eye.
//
// Every card of a plant's near level is the picture of a sprig. Where the eye
// comes close the sprig itself stands there: twig, stalks and blades as
// geometry, at one of four levels of detail. The GPU picks the sprigs of each
// view out of the plants that view shows (leaf-sprigs-wgsl.js) and writes them
// as instances; the vertex shader of the cards asks the same table the same
// question and leaves out the cards that have turned real. Each sprig changes
// whole, at a distance of its own, so nothing is seen through a dither.
import * as THREE from 'three';
import { growLeafSprig, LEAF_SPRIGS, sprigMesh } from '../../vegetation/procgen/leaf-sprig.js';
import { leafMaps, loadLeafMaps } from '../../vegetation/leaf-maps.js';
import { GROVE_SPREAD } from '../../vegetation/tree-lanes.js';
import { LEAF_PLANTS, LEAF_VIEW_BYTES, leafChooseWGSL, leafGatherWGSL } from './leaf-sprigs-wgsl.js';

// Metres at a lens of LENS pixels: how far out leaves are real, and how close a
// sprig of full size is drawn with all of its triangles, a third, an eighth.
export const leafSprigs = {
  on: new URLSearchParams(globalThis.location?.search).get('leaves') !== 'cards',
  reach: { hazel: 14, oak: 18, beech: 18, birch: 15, hopea: 15, schefflera: 15 },
  levels: [1.6, 4, 9],
  shadowSlice: 60,          // a shadow map wider than this many metres shows cards' shadows
};
const LENS = 1250;
const VARIANTS = 4, LEVELS = 4;
// Room for the instances of one sprig at each level, to begin with. A draw three
// quarters full has twice as much a few frames later (what finds none is not
// drawn): a lone bush needs a hundredth of what a thicket does.
const ROOM = [128, 512, 1536, 3072];
// The GPU tells which kinds of plant have one in reach some frames later. A
// step of more metres than this is a leap, after which it has to be asked anew.
const LEAP = 30;

const packed = (array, size) => {
  const n = array.length / size, out = new Int8Array(n * 4);
  for (let i = 0; i < n; i++) for (let k = 0; k < size; k++) out[i * 4 + k] = Math.round(127 * Math.max(-1, Math.min(1, array[i * size + k])));
  return new THREE.BufferAttribute(out, 4, true);
};
const templates = new Map();
function template(kind, variant, level) {
  const key = `${kind}${variant}${level}`;
  if (templates.has(key)) return templates.get(key);
  const mesh = sprigMesh(growLeafSprig(kind, variant), level, LEAF_SPRIGS[kind].card);
  const geometry = new THREE.BufferGeometry();
  geometry.name = `leaves ${kind} ${variant} ${level}`;
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(mesh.position), 3));
  geometry.setAttribute('normal', packed(mesh.normal, 3));
  geometry.setAttribute('along', packed(mesh.along, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(Uint16Array.from(mesh.uv, (v) => Math.round(65535 * Math.max(0, Math.min(1, v)))), 2, true));
  geometry.setAttribute('hinge', new THREE.BufferAttribute(new Float32Array(mesh.hinge), 4));
  geometry.setAttribute('kind', new THREE.BufferAttribute(new Uint8Array(mesh.kind), 4));
  geometry.setIndex(new THREE.BufferAttribute(mesh.position.length / 3 > 65535 ? new Uint32Array(mesh.index) : new Uint16Array(mesh.index), 1));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.5, 0), 1);
  templates.set(key, geometry);
  return geometry;
}

const viewLocal = new THREE.Matrix4(), clip = new THREE.Matrix4(), at = new THREE.Vector3();
const view = new Float32Array(LEAF_VIEW_BYTES / 4);

export class LeafSprigs {
  constructor(device) {
    this.device = device;
    this.lens = 1;
  }

  /** Hang the leaves of a plant's near level on its mesh, if it has any. */
  attach(mesh) {
    const sprigs = mesh.geometry.userData.sprigs, port = mesh.material.userData?.wgslWorld;
    if (!sprigs || !port?.leaves || !mesh.plantField || mesh.userData.leaves) return;
    const material = port.leaves();
    material.userData.leafKind = sprigs.kind;
    port.uniforms.leafTable.value = sprigs.texture;
    const plant = { mesh, sprigs, port, material, draws: [], reach: 0, tree: Boolean(mesh.geometry.attributes.aRand),
      eye: new THREE.Vector3(), eager: 0, seen: null, idle: true, most: 0, asking: null, wait: 2, age: 0 };
    for (let level = 0; level < LEVELS; level++) for (let variant = 0; variant < VARIANTS; variant++) {
      if (!sprigs.spans[variant][1]) continue;
      const leaves = new THREE.InstancedMesh(template(sprigs.kind, variant, level), material, 1);
      leaves.name = `${mesh.name}:leaves${level}${variant}`;
      leaves.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      leaves.frustumCulled = false;
      leaves.castShadow = leaves.receiveShadow = true;
      leaves.layers.mask = mesh.layers.mask;
      leaves.renderOrder = mesh.renderOrder;
      Object.assign(leaves.userData, { vegetationKind: 'near', leavesOf: plant, level, variant });
      mesh.add(leaves);
      leaves.matrixWorld.copy(mesh.matrixWorld);
      plant.draws.push(leaves);
    }
    mesh.userData.leaves = plant;
    const drop = () => {
      mesh.removeEventListener('dispose', drop);
      for (const leaves of plant.draws) { mesh.remove(leaves); leaves.dispose(); leaves.userData.pick?.destroy(); leaves.userData.most?.destroy(); }
      material.dispose();
      for (const buffer of Object.values(plant.buffers || {})) buffer.destroy();
      mesh.userData.leaves = null;
    };
    mesh.addEventListener('dispose', drop);
  }

  /** Take the leaves out of a list of draws; the plants whose leaves this view may show. */
  take(items, projection, shadow) {
    let plants = null, kept = 0;
    for (const item of items) {
      const mesh = item.mesh || item, plant = mesh.userData.leavesOf;
      if (!plant) { items[kept++] = item; continue; }
      (plant.items ??= []).push(item);
      if (!plants?.includes(plant)) (plants ??= []).push(plant);
    }
    items.length = kept;
    if (!plants) return null;
    // a wide slice of the shadow cannot tell leaves from their pictures
    const wide = shadow && 2 / Math.abs(projection.elements[0]) > leafSprigs.shadowSlice;
    return plants.filter((plant) => {
      if (leafSprigs.on && !wide) return true;
      plant.items.length = 0;
      if (!leafSprigs.on) plant.port.uniforms.uLeafReach.value.x = plant.reach = 0;
      return false;
    });
  }

  pipelines() {
    if (this.choosePipeline) return;
    const make = (code, entryPoint) => this.device.createComputePipeline({ label: `leaves ${entryPoint}`, layout: 'auto',
      compute: { module: this.device.createShaderModule({ code }), entryPoint } });
    this.gatherPipeline = make(leafGatherWGSL, 'gather');
    this.choosePipeline = make(leafChooseWGSL, 'choose');
  }

  buffersOf(plant) {
    if (plant.buffers) return plant.buffers;
    const { device } = this, { STORAGE, COPY_DST, COPY_SRC, UNIFORM } = GPUBufferUsage;
    const make = (label, size, usage, data) => {
      const buffer = device.createBuffer({ label: `${plant.mesh.name} leaves ${label}`, size, usage: usage | COPY_DST });
      if (data) device.queue.writeBuffer(buffer, 0, data);
      return buffer;
    };
    plant.buffers = {
      view: make('view', LEAF_VIEW_BYTES, UNIFORM),
      places: make('places', plant.sprigs.places.byteLength, STORAGE, plant.sprigs.places),
      close: make('plants', 8 + 8 * LEAF_PLANTS, STORAGE),
      tally: make('tally', 8, STORAGE | COPY_SRC),
      told: device.createBuffer({ label: `${plant.mesh.name} leaves told`, size: 8 + 4 * LEVELS * VARIANTS, usage: GPUBufferUsage.MAP_READ | COPY_DST }),
    };
    for (const leaves of plant.draws) {
      const { level, variant } = leaves.userData, [first, count] = plant.sprigs.spans[variant];
      leaves.userData.room = 0;
      leaves.userData.pick = make(`pick ${level}${variant}`, 16, UNIFORM, new Uint32Array([first, count, level, 0]));
      leaves.userData.most = make(`most ${level}${variant}`, 4, STORAGE | COPY_SRC);
    }
    return plant.buffers;
  }

  /** Room for the instances of a draw, or more of it. */
  makeRoom(leaves, record, room) {
    const { device } = this, usage = GPUBufferUsage.VERTEX | GPUBufferUsage.STORAGE;
    record.matrix?.destroy();
    record.prior?.destroy();
    record.matrix = device.createBuffer({ label: `${leaves.name} now`, size: room * 64, usage });
    record.prior = device.createBuffer({ label: `${leaves.name} before`, size: room * 64, usage });
    record.groups = new Map();
    device.queue.writeBuffer(leaves.userData.pick, 12, new Uint32Array([room]));
    leaves.userData.room = leaves.userData.want = room;
  }

  /** Where the eye has got to, and what is known of the plants about it from there. */
  follow(encoder, plant) {
    const { mesh, port, tree } = plant;
    at.copy((tree ? port.uniforms.uCamL : port.uniforms.uScatterCam).value).add(mesh.position);
    const step = at.distanceTo(plant.eye);
    plant.eye.copy(at);
    // as far as it may get before the next answer is in
    plant.eager = 4 + 12 * step;
    if (step > LEAP) {
      plant.seen = null;
      plant.wait = 2;
      plant.age++;
      if (plant.buffers) encoder.clearBuffer(plant.buffers.tally);
    }
    const { seen } = plant, gone = seen ? seen.eye.distanceTo(at) : Infinity;
    if (!seen) plant.idle = true;
    else if (gone < seen.eager) plant.idle = !seen.near;
    plant.most = gone < 4 ? Math.min(LEAF_PLANTS, Math.ceil(seen.close * 1.25) + 8) : LEAF_PLANTS;
  }

  /**
   * Read back, some frames after it was asked for, how many plants were in
   * reach in any view since it was last asked, and how full their draws got.
   */
  watch(encoder, plant) {
    const { tally, told } = plant.buffers, { asking } = plant;
    if (plant.wait > 0) plant.wait--;
    else if (!asking) {
      encoder.copyBufferToBuffer(tally, 0, told, 0, 8);
      encoder.clearBuffer(tally);
      for (const { userData: { most, level, variant, room } } of plant.draws) if (room > 1) {
        encoder.copyBufferToBuffer(most, 0, told, 8 + 4 * (level * VARIANTS + variant), 4);
        encoder.clearBuffer(most);
      }
      plant.asking = { encoder, eye: plant.eye.clone(), eager: plant.eager, age: plant.age };
    } else if (asking.encoder && asking.encoder !== encoder) {
      // (what that encoder held has been submitted since)
      asking.encoder = null;
      told.mapAsync(GPUMapMode.READ).then(() => {
        const [close, near, ...full] = new Uint32Array(told.getMappedRange());
        if (asking.age === plant.age) plant.seen = { close, near, eye: asking.eye, eager: asking.eager };
        for (const { userData: draw } of plant.draws) {
          if (draw.room > 1 && full[draw.level * VARIANTS + draw.variant] > draw.room * 0.75) draw.want = Math.min(draw.room * 2, plant.sprigs.spans[draw.variant][1] * LEAF_PLANTS);
        }
        told.unmap();
        plant.asking = null;
      }, () => {});     // (the plant is gone)
    }
  }

  /** Whether everything the leaves of a plant are drawn with is there. */
  ready(world, plant) {
    if (plant.ready) return true;
    loadLeafMaps(plant.sprigs.kind);
    if (!leafMaps(plant.sprigs.kind).ready) return false;
    const state = world.materialState(plant.material), made = [...state.pipelines.values()];
    // (drawn without a single leaf, they have asked for their pipelines)
    if (plant.asked) plant.ready = made.length > 0 && made.every((entry) => entry.pipeline);
    plant.asked = true;
    return plant.ready;
  }

  /** Choose the leaves of one view and put their draws at the head of the list. */
  choose(world, encoder, items, plants, camera, projection, viewport, pyramid, temporal, shadow) {
    this.pipelines();
    const { device } = this, records = world.vegetation.meshes;
    if (!shadow) this.lens = Math.min(1.6, Math.max(0.5, projection.elements[5] * viewport[1] / 2 / LENS));
    // a shadow is coarser than the leaves that cast it, by this many levels
    const coarser = !shadow ? 0 : 2 / (Math.abs(projection.elements[0]) * viewport[0]) < 0.01 ? 1 : 2;
    const grown = [], chosen = [], drawn = [];
    for (const plant of plants) {
      const { mesh, port, sprigs, draws } = plant, source = records.get(mesh);
      if (!source?.matrix) { plant.items.length = 0; continue; }
      const limit = port.uniforms.uLeafReach.value;
      this.buffersOf(plant);
      if (!shadow) {
        const ready = this.ready(world, plant);
        this.follow(encoder, plant);
        plant.reach = ready ? leafSprigs.reach[sprigs.kind] * this.lens : 0;
        limit.set(plant.idle ? 0 : plant.reach, leafSprigs.shadowSlice, sprigs.from, sprigs.from + sprigs.count * 6);
        if (ready) this.watch(encoder, plant);
      }
      const wanted = limit.x > 0;
      if (wanted || (!plant.ready && leafMaps(sprigs.kind).ready)) {
        for (const leaves of draws) {
          const record = records.get(leaves), draw = leaves.userData;
          if (!record || draw.level < coarser) continue;
          if (!record.matrix) {
            record.words.set([leaves.geometry.index.count]);
            device.queue.writeBuffer(record.args, 0, record.words);
          }
          const room = wanted ? Math.max(draw.want || 0, Math.min(ROOM[draw.level], sprigs.spans[draw.variant][1] * LEAF_PLANTS)) : 1;
          if (room > draw.room) this.makeRoom(leaves, record, room);
          encoder.clearBuffer(record.args, 4, 4);
        }
        drawn.push(...plant.items.filter((item) => (item.mesh || item).userData.level >= coarser));
      }
      plant.items.length = 0;
      if (plant.reach > 0) grown.push(plant);
      if (wanted) chosen.push(plant);
    }
    items.unshift(...drawn);
    if (!grown.length) return;
    for (const plant of grown) encoder.clearBuffer(plant.buffers.close, 0, 4);
    const pass = encoder.beginComputePass({ label: shadow ? 'leaves in the shadow' : 'leaves in view' });
    pass.setPipeline(this.gatherPipeline);
    for (const plant of grown) {
      const { mesh, port, sprigs, buffers, tree } = plant, source = records.get(mesh);
      viewLocal.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
      clip.multiplyMatrices(projection, viewLocal).toArray(view);
      for (let r = 0; r < 4; r++) view[16 + r] = Math.hypot(view[r], view[r + 4], view[r + 8]);
      (tree ? port.uniforms.uCamL : port.uniforms.uScatterCam).value.toArray(view, 20);
      view[23] = plant.reach;
      view.set([viewport[0], viewport[1], Number(Boolean(pyramid)), coarser], 24);
      view.set([...leafSprigs.levels.map((d) => d * this.lens), tree ? 0.5 : 0.2], 28);
      const sphere = mesh.geometry.boundingSphere;
      view.set([port.uniforms.uTreeSize?.value.x ?? 0, tree ? GROVE_SPREAD : 0, sphere.center.length() + sphere.radius, Number(tree)], 32);
      view[36] = plant.eager;
      device.queue.writeBuffer(buffers.view, 0, view);
      if (plant.gatheredFrom !== source.matrix) {
        plant.gatheredFrom = source.matrix;
        plant.gather = device.createBindGroup({ layout: this.gatherPipeline.getBindGroupLayout(0),
          entries: [buffers.view, source.matrix, source.args, buffers.close, buffers.tally, source.aux].map((buffer, binding) => ({ binding, resource: { buffer } })) });
        for (const leaves of plant.draws) records.get(leaves)?.groups.clear();
      }
      pass.setBindGroup(0, plant.gather);
      pass.dispatchWorkgroups(Math.ceil(source.capacity / 64));
    }
    const depths = pyramid || (this.noDepth ??= device.createTexture({ size: [1, 1], format: 'r32float', usage: GPUTextureUsage.TEXTURE_BINDING }).createView());
    pass.setPipeline(this.choosePipeline);
    for (const plant of chosen) {
      const { mesh, buffers, sprigs } = plant, source = records.get(mesh);
      for (const leaves of plant.draws) {
        const record = records.get(leaves), { pick, most, level, variant } = leaves.userData;
        if (!record?.matrix || level < coarser) continue;
        let group = record.groups.get(depths);
        if (!group) {
          const list = [buffers.view, pick, buffers.places, buffers.close, source.matrix, source.prior, record.matrix, record.prior, record.args];
          group = device.createBindGroup({ layout: this.choosePipeline.getBindGroupLayout(0),
            entries: [...list.map((buffer, binding) => ({ binding, resource: { buffer } })), { binding: 9, resource: depths }, { binding: 10, resource: { buffer: most } }] });
          if (record.groups.size >= 3) record.groups.clear();
          record.groups.set(depths, group);
        }
        pass.setBindGroup(0, group);
        // (sized here and not by the GPU: each indirect dispatch is checked by
        // one more, and none of them could run beside another)
        pass.dispatchWorkgroups(Math.ceil(sprigs.spans[variant][1] / 64), plant.most);
      }
    }
    pass.end();
  }

  /** What is drawn now, for tools: instances and triangles by plant and level. */
  async count(world, scene) {
    const { device } = this, records = world.vegetation.meshes, out = {}, reads = [];
    scene.traverse((leaves) => {
      const plant = leaves.userData.leavesOf, record = plant && records.get(leaves);
      if (record?.matrix) reads.push({ leaves, record });
    });
    if (!reads.length) return out;
    const staging = device.createBuffer({ size: reads.length * 4, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const encoder = device.createCommandEncoder();
    reads.forEach(({ record }, i) => encoder.copyBufferToBuffer(record.args, 4, staging, i * 4, 4));
    device.queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const drawn = new Uint32Array(staging.getMappedRange().slice(0));
    staging.destroy();
    reads.forEach(({ leaves }, i) => {
      const { leavesOf, level, room } = leaves.userData, line = out[leavesOf.mesh.name] ??= { sprigs: [0, 0, 0, 0], full: 0, triangles: 0, bytes: 0 };
      line.sprigs[level] += drawn[i];
      line.triangles += drawn[i] * leaves.geometry.index.count / 3;
      line.bytes += room * 128;
      if (drawn[i] >= room) line.full++;
    });
    return out;
  }
}
