// Real leaves close to the eye.
//
// Every card of a plant's near level is the picture of a sprig. Where the eye
// comes close the sprig itself stands there: twig, stalks and blades as
// geometry, at one of four levels of detail, and further out as flakes the
// size of a leaf or of a handful, at one of three. The GPU picks the sprigs of each
// view out of the plants that view shows (leaf-sprigs-wgsl.js) and writes them
// as instances; the vertex shader of the cards asks the same table the same
// question and leaves out the cards that have turned real. Each sprig changes
// whole, at a distance of its own, so nothing is seen through a dither.
import * as THREE from 'three';
import { BLADE_LEVELS } from '../../vegetation/procgen/leaf-blade.js';
import { LEAF_SPRIGS, formOf } from '../../vegetation/procgen/leaf-sprig.js';
import { leafMaps, loadLeafMaps, openLeafThreads, sprigOf } from '../../vegetation/leaf-maps.js';
import { GROVE_SPREAD } from '../../vegetation/tree-lanes.js';
import { LEAF_SLICE } from './materials/leaf-wgsl.js';
import { LEAF_LEVELS, LEAF_PLANTS, LEAF_VIEW_BYTES, leafChooseWGSL, leafGatherWGSL } from './leaf-sprigs-wgsl.js';

// Metres at a lens of LENS pixels: how far out leaves are real (on trees of any
// kind, on shrubs by theirs), and where the blades of a common leaf go from each of
// their levels to the next. Flakes take over, and grow, as they get as small as that
// many pixels. A tree's leaves cast shadows of their own as far as `shade`.
export const leafSprigs = {
  on: new URLSearchParams(globalThis.location?.search).get('leaves') !== 'cards',
  reach: { tree: 72, shrub: 38, creosote: 26, juniper: 22 },
  shade: 18,
  levels: [1.6, 4, 9],
  pixels: [9, 5.5, 5.5],
  shadowSlice: LEAF_SLICE,
};
const LENS = 1250, COMMON = 0.08;     // (the side of that leaf, as a square of its size)
const VARIANTS = 4, LEVELS = LEAF_LEVELS, FINE = BLADE_LEVELS.length, ALL = (1 << LEVELS) - 1, NEAR = (1 << FINE) - 1;
// How many of the sprigs of a kind each level tells apart: a handful of flakes is like the next.
const APART = [4, 4, 4, 4, 4, 2, 2];
// Room for the instances of one sprig at each level, to begin with. A draw three
// quarters full has twice as much a few frames later, and a full one four times
// (what finds none is not drawn): a lone bush needs a hundredth of what a thicket
// does, and a wood has sixty kinds and sizes of tree.
const ROOM = [128, 512, 1024, 1024, 1024, 2048, 2048];
// The GPU tells which kinds of plant have one in reach some frames later. A
// step of more metres than this is a leap, after which it has to be asked anew.
const LEAP = 30;
const REPORT = 32 + 4 * LEVELS * VARIANTS; // The gather and all draws share a single readback.

const templates = new Map();
function template(kind, variant, level, soon) {
  const key = `${kind}${variant}${level}`;
  if (templates.has(key)) return templates.get(key);
  const mesh = sprigOf(kind, variant, level, soon);
  if (!mesh) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.name = `leaves ${kind} ${variant} ${level}`;
  geometry.setAttribute('position', new THREE.BufferAttribute(mesh.position, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(mesh.normal, 4, true));
  geometry.setAttribute('along', new THREE.BufferAttribute(mesh.along, 4, true));
  geometry.setAttribute('uv', new THREE.BufferAttribute(mesh.uv, 2, true));
  geometry.setAttribute('hinge', new THREE.BufferAttribute(mesh.hinge, 4));
  geometry.setAttribute('kind', new THREE.BufferAttribute(mesh.kind, 4));
  geometry.setIndex(new THREE.BufferAttribute(mesh.index, 1));
  geometry.userData.grain = mesh.grain[0];
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.5, 0), 1);
  templates.set(key, geometry);
  return geometry;
}

// The box that the sprigs of a plant stand in.
function boxOf(places) {
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < places.length; i += 8) for (let k = 0; k < 3; k++) { low[k] = Math.min(low[k], places[i + k]); high[k] = Math.max(high[k], places[i + k]); }
  return { low, high };
}

// How far out a plant as large as it grew goes from each of its levels to the next.
function stepsOf({ grain, sprigs: { kind } }) {
  const { levels, pixels } = leafSprigs, { least = 0.6, near = 1 } = LEAF_SPRIGS[kind], large = near * Math.min(2, Math.max(least, grain[0] / COMMON)), steps = levels.map((d) => d * large);
  pixels.forEach((most, i) => { steps.push(Math.max(steps[2 + i] * 1.15, grain[i] * LENS / most)); });
  return steps;
}

const viewLocal = new THREE.Matrix4(), clip = new THREE.Matrix4(), at = new THREE.Vector3();
const view = new Float32Array(LEAF_VIEW_BYTES / 4), cuts = new Uint32Array(view.buffer, 192, 4);

export class LeafSprigs {
  constructor(device) {
    this.device = device;
    this.lens = 1;
    // (not while the game itself is starting)
    if (leafSprigs.on) setTimeout(openLeafThreads, 4000);
  }

  /** Hang the leaves of a plant's near level on its mesh, if it has any. */
  attach(mesh) {
    const sprigs = mesh.geometry.userData.sprigs, port = mesh.material.userData?.wgslWorld;
    if (!sprigs || !port?.leaves || !mesh.plantField || mesh.userData.leaves) return;
    const material = port.leaves(), flakes = material.userData.flakes();
    const form = material.userData.leafKind = formOf(sprigs.kind);
    port.uniforms.leafTable.value = sprigs.texture;
    // (levels: a bit for each that has a leaf to draw, or will have before the next answer is in)
    const plant = { mesh, sprigs, form, port, fine: { material, ready: false, from: 0, to: FINE }, even: { material: flakes, ready: false, from: FINE, to: LEVELS }, draws: [], reach: 0, tree: Boolean(mesh.geometry.attributes.aRand),
      grain: [0, 0, 0], long: 0, eye: new THREE.Vector3(), eager: 0, seen: null, levels: 0, batches: [], asking: null, wait: 2, age: 0, box: boxOf(sprigs.places) };
    for (let i = 3; i < sprigs.places.length; i += 8) plant.long += sprigs.places[i] / (sprigs.places.length / 8);
    mesh.userData.leaves = plant;
    const drop = () => {
      mesh.removeEventListener('dispose', drop);
      for (const leaves of plant.draws) { mesh.remove(leaves); leaves.dispose(); }
      for (const batch of plant.batches) batch.dispose();
      material.dispose();
      flakes.dispose();
      for (const buffer of Object.values(plant.buffers || {})) buffer.destroy();
      mesh.userData.leaves = null;
    };
    mesh.addEventListener('dispose', drop);
    // (its flakes are wanted soon, wherever it stands)
    this.hang(plant, plant.even);
  }

  /** The draws of a plant's flakes, or of its blades, as far as their sprigs are grown. Whether they are all here. */
  hang(plant, look) {
    const { mesh, sprigs } = plant, soon = plant.levels & NEAR ? 2 : Number(plant.levels > 0);
    look.missing ??= APART.flatMap((count, level) => (level < look.from || level >= look.to ? [] : Array.from({ length: count }, (_, variant) => {
      const share = VARIANTS / count, own = sprigs.spans.slice(variant * share, (variant + 1) * share);
      return { level, variant, span: [own[0][0], own.reduce((sum, [, n]) => sum + n, 0)] };
    }))).filter(({ span }) => span[1]);
    look.missing = look.missing.filter(({ level, variant, span }) => {
      const geometry = template(sprigs.kind, variant, level, soon);
      if (!geometry) return true;
      const leaves = new THREE.InstancedMesh(geometry, look.material, 1);
      leaves.name = `${mesh.name}:leaves${level}${variant}`;
      leaves.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      leaves.frustumCulled = false;
      leaves.castShadow = leaves.receiveShadow = true;
      leaves.layers.mask = mesh.layers.mask;
      leaves.renderOrder = mesh.renderOrder;
      Object.assign(leaves.userData, { vegetationKind: mesh.userData.vegetationKind, leavesOf: plant, level, variant, span });
      mesh.add(leaves);
      leaves.matrixWorld.copy(mesh.matrixWorld);
      if (level >= FINE) plant.grain[level - FINE] = Math.max(plant.grain[level - FINE], geometry.userData.grain * plant.long);
      leaves.userData.room = 0;
      plant.draws.push(leaves);
      return false;
    });
    return !look.missing.length;
  }

  buffer(plant, label, size, usage, data) {
    const buffer = this.device.createBuffer({ label: `${plant.mesh.name} leaves ${label}`, size, usage: usage | GPUBufferUsage.COPY_DST });
    if (data) this.device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  }

  /** Take the leaves out of a list of draws; the plants whose leaves this view may show. */
  take(items, projection, shadow) {
    let plants = null, kept = 0, hung = null;
    for (const item of items) {
      const { userData: { leavesOf, leaves } } = item.mesh || item;
      if (leavesOf) { if (!hung?.has(leavesOf)) { (hung ??= new Set()).add(leavesOf); leavesOf.items = []; } leavesOf.items.push(item); continue; }
      items[kept++] = item;
      if (leaves) (plants ??= new Set()).add(leaves);
    }
    items.length = kept;
    if (!plants) return null;
    // a wide slice of the shadow cannot tell leaves from their pictures
    const wide = shadow && 2 / Math.abs(projection.elements[0]) > leafSprigs.shadowSlice;
    return [...plants].filter((plant) => {
      if (!hung?.has(plant)) plant.items = [];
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
    const { device } = this, { STORAGE, COPY_DST, COPY_SRC, UNIFORM } = GPUBufferUsage, make = (...of) => this.buffer(plant, ...of);
    plant.buffers = {
      view: make('view', LEAF_VIEW_BYTES, UNIFORM),
      places: make('places', plant.sprigs.places.byteLength, STORAGE, plant.sprigs.places),
      close: make('plants', 32 + 16 * LEAF_PLANTS * LEVELS, STORAGE),
      tally: make('tally', REPORT, STORAGE | COPY_SRC),
      told: device.createBuffer({ label: `${plant.mesh.name} leaves told`, size: REPORT, usage: GPUBufferUsage.MAP_READ | COPY_DST }),
    };
    return plant.buffers;
  }

  // Variants of a plant share its placement, strikes, visibility and history.
  // Repack only on growth. A draw's vertex and previous-pose bindings must
  // move together, even when both still fit in the old allocation.
  pack(plant, records) {
    const { device } = this, { VERTEX, STORAGE, UNIFORM } = GPUBufferUsage;
    const limit = Math.floor(device.limits.maxStorageBufferBindingSize / 64);
    const align = Math.max(1, device.limits.minStorageBufferOffsetAlignment / 64);
    const old = plant.batches, batches = plant.batches = [];
    for (const leaves of plant.draws) {
      const { room, level, variant } = leaves.userData;
      if (!room) continue;
      const record = records.get(leaves), args = record.args.buffer;
      const slots = Math.ceil(room / align) * align;
      let batch = batches.find(b => b.args === args && b.end + slots <= limit);
      if (!batch) {
        batch = old.pop() ?? {
          picks: this.buffer(plant, 'ranges', LEVELS * VARIANTS * 16, UNIFORM),
          table: new Uint32Array(LEVELS * VARIANTS * 4), groups: new Map(),
          dispose() { this.matrix?.destroy(); this.prior?.destroy(); this.picks.destroy(); },
        };
        batch.args = args;
        batch.groups.clear();
        batch.table.fill(0);
        batch.end = batch.levels = 0;
        batch.draws = [];
        batches.push(batch);
      }
      const share = VARIANTS / APART[level];
      for (let i = 0; i < share; i++) {
        batch.table.set([batch.end, room, record.args.offset / 4 + 1, 8 + level * VARIANTS + variant],
          4 * (level * VARIANTS + variant * share + i));
      }
      batch.draws.push({ record, offset: batch.end * 64, size: room * 64 });
      batch.levels |= 1 << level;
      batch.end += slots;
    }
    for (const batch of old) batch.dispose();
    for (const batch of batches) {
      if (!batch.matrix || batch.matrix.size < batch.end * 64) {
        batch.matrix?.destroy();
        batch.prior?.destroy();
        const size = Math.min(limit, 2 ** Math.ceil(Math.log2(batch.end))) * 64;
        batch.matrix = this.buffer(plant, 'now', size, VERTEX | STORAGE);
        batch.prior = this.buffer(plant, 'before', size, STORAGE);
      }
      for (const { record, offset, size } of batch.draws) {
        record.matrix = batch.matrix;
        record.prior = record.block = { buffer: batch.prior, offset, size };
      }
      device.queue.writeBuffer(batch.picks, 0, batch.table);
    }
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
    if (!seen) plant.levels = 0;
    else if (gone < seen.eager) plant.levels = seen.near;
    else if (plant.levels) plant.levels = ALL;
    plant.rows = gone < 4 ? Math.min(32, seen.close[0] + 1) : 8;
  }

  /**
   * Read back, some frames after it was asked for, how many plants were in
   * reach in any view since it was last asked, and how full their draws got.
   */
  watch(encoder, plant) {
    const { tally, told } = plant.buffers, { asking } = plant;
    if (plant.wait > 0) plant.wait--;
    else if (!asking) {
      encoder.copyBufferToBuffer(tally, 0, told, 0, REPORT);
      encoder.clearBuffer(tally);
      plant.asking = { encoder, eye: plant.eye.clone(), eager: plant.eager, age: plant.age };
    } else if (asking.encoder && asking.encoder !== encoder) {
      // (what that encoder held has been submitted since)
      asking.encoder = null;
      told.mapAsync(GPUMapMode.READ).then(() => {
        // Leaving photo preview may dispose the field after mapping completes
        // but before this callback runs. Its readback has already been freed.
        if (plant.mesh.userData.leaves !== plant) return;
        const answer = [...new Uint32Array(told.getMappedRange())], close = answer.slice(0, LEVELS), near = answer[7], full = answer.slice(8);
        if (asking.age === plant.age) plant.seen = { close, near, eye: asking.eye, eager: asking.eager };
        for (const { userData: draw } of plant.draws) {
          const most = full[draw.level * VARIANTS + draw.variant];
          if (draw.room > 1 && most > draw.room * 0.75) draw.want = Math.min(draw.room * (most > draw.room ? 4 : 2), draw.span[1] * LEAF_PLANTS);
        }
        told.unmap();
        plant.asking = null;
      }, () => {});     // (the plant is gone)
    }
  }

  /** Whether all is there that the flakes of a plant are drawn with, or its blades. */
  ready(world, plant, look) {
    if (look.ready) return true;
    if (!this.hang(plant, look)) return false;
    const made = [...world.materialState(look.material).pipelines.values()];
    // (drawn without a single leaf, they have asked for their pipelines)
    if (look.asked) look.ready = made.length > 0 && made.every((entry) => entry.pipeline);
    look.asked = true;
    return look.ready;
  }

  /**
   * The same for its blades: the finest level that can be drawn. To draw their
   * maps takes some seconds, and more while a landscape is being built: it is
   * begun as soon as a plant of the kind is in reach, and is done when the eye
   * gets near. The coarser blades have the same maps and are grown in a tenth
   * of the time, so they stand for the finest until those are there.
   */
  finestOf(world, plant) {
    const { fine, form, levels } = plant;
    if (fine.ready) return 0;
    if (!levels) return FINE;
    loadLeafMaps(form, Boolean(levels & NEAR));
    if (!(levels & (2 << FINE) - 1)) return FINE;
    const from = this.hang(plant, fine) ? 0 : 1 + Math.max(...fine.missing.map(({ level }) => level));
    if (from >= FINE) return FINE;
    // (their pipelines take as long as their maps, and are asked for beside them)
    if (!fine.lit) {
      const made = [...world.materialState(fine.material).pipelines.values()];
      if (fine.asked) fine.lit = made.length > 0 && made.every((entry) => entry.pipeline);
      fine.asked = true;
    }
    if (!fine.lit || !plant.even.ready || !leafMaps(form).ready) return FINE;
    fine.ready = !from;
    return from;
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
        this.follow(encoder, plant);
        const ready = plant.even.ready || (plant.levels > 0 && this.ready(world, plant, plant.even));
        // (until its blades can be drawn flakes stand for them, which have their colour and their light; but a shrub that
        // has none out yet, with the eye in it, stays in cards till then: against the lens a flake is a shard of green glass)
        const finest = this.finestOf(world, plant), waits = finest === FINE && !plant.out && !plant.tree && Boolean(plant.levels & 1);
        if (finest !== plant.finest) plant.seen?.close.fill(LEAF_PLANTS);
        plant.finest = finest;
        plant.reach = (plant.tree ? leafSprigs.reach.tree : leafSprigs.reach[sprigs.kind] ?? leafSprigs.reach.shrub) * this.lens;
        // a tree has a reach of its own for shadows, where a shrub has the width of the widest slice that shows its leaves
        limit.set(ready && plant.levels && !waits ? plant.reach : 0, plant.tree ? Math.min(plant.reach, leafSprigs.shade * this.lens) : leafSprigs.shadowSlice, sprigs.from, sprigs.from + sprigs.count * sprigs.corners);
        plant.out = limit.x > 0;
        this.watch(encoder, plant);
      }
      const wanted = limit.x > 0, finest = Math.max(plant.finest, coarser);
      const shows = ({ level }) => (wanted && level >= finest && plant.levels >> (level === finest ? 0 : level) & (level === finest ? (2 << level) - 1 : 1));
      // (one whose pipelines are not made yet is drawn without a leaf, to have them made)
      const asks = ({ level }) => { const look = level < FINE ? plant.fine : plant.even; return level >= coarser && !look.ready && !look.lit && look.asked; };
      plant.active = 0;
      if (plant.items.length) {
        let changed = false;
        for (const leaves of draws) {
          const record = records.get(leaves), draw = leaves.userData;
          draw.shown = Boolean(record && shows(draw));
          // A pipeline request needs the geometry layout, not an instance list.
          if (!draw.shown) continue;
          if (!record.matrix) {
            record.words.set([leaves.geometry.index.count]);
            device.queue.writeBuffer(record.ranges, record.args.offset, record.words);
          }
          plant.active |= 1 << draw.level;
          const room = Math.max(draw.want || 0, Math.min(ROOM[draw.level], draw.span[1] * LEAF_PLANTS));
          if (room > draw.room) { draw.room = draw.want = room; changed = true; }
        }
        if (changed) this.pack(plant, records);
        drawn.push(...plant.items.filter((item) => { const draw = (item.mesh || item).userData; return draw.shown || asks(draw); }));
      }
      plant.items.length = 0;
      // (where it has none in this view the eye alone asks whether it will)
      if (!shadow || wanted) grown.push(plant);
      if (plant.active) chosen.push(plant);
    }
    items.unshift(...drawn);
    if (!grown.length) return;
    for (const plant of grown) encoder.clearBuffer(plant.buffers.close, 0, 32);
    const pass = encoder.beginComputePass({ label: shadow ? 'leaves in the shadow' : 'leaves in view' });
    pass.setPipeline(this.gatherPipeline);
    for (const plant of grown) {
      const { mesh, port, buffers, tree } = plant, source = records.get(mesh);
      viewLocal.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
      clip.multiplyMatrices(projection, viewLocal).toArray(view);
      for (let r = 0; r < 4; r++) view[16 + r] = Math.hypot(view[r], view[r + 4], view[r + 8]);
      (tree ? port.uniforms.uCamL : port.uniforms.uScatterCam).value.toArray(view, 20);
      view[23] = shadow && tree ? port.uniforms.uLeafReach.value.y : plant.reach;
      view.set([viewport[0], viewport[1], Number(Boolean(pyramid)), coarser], 24);
      view.set([...stepsOf(plant).map((d) => d * this.lens), 1e9, 1e9], 28);
      view.set([port.uniforms.uTreeSize?.value.x ?? 0, tree ? GROVE_SPREAD : 0, tree ? 0.5 : 0.2, tree ? 1 + (port.uniforms.uStrikeTurn?.value ?? 0) : 0], 36);
      view.set([...plant.box.low, plant.eager, ...plant.box.high, plant.finest], 40);
      const { spans } = plant.sprigs;
      cuts[0] = spans[1][0]; cuts[1] = spans[2][0]; cuts[2] = spans[3][0]; cuts[3] = plant.active;
      device.queue.writeBuffer(buffers.view, 0, view);
      const from = source.region?.matrix ?? source.matrix;
      if (plant.gatheredFrom !== from) {
        plant.gatheredFrom = from;
        plant.gather = device.createBindGroup({ layout: this.gatherPipeline.getBindGroupLayout(0),
          entries: [{ buffer: buffers.view }, source.region?.matrix ?? { buffer: source.matrix }, source.args,
            { buffer: buffers.close }, { buffer: buffers.tally }, source.region?.aux ?? { buffer: source.aux }]
            .map((resource, binding) => ({ binding, resource })) });
        for (const batch of plant.batches) batch.groups.clear();
      }
      pass.setBindGroup(0, plant.gather);
      pass.dispatchWorkgroups(Math.ceil(source.capacity / 64));
    }
    const depths = pyramid || (this.noDepth ??= device.createTexture({ size: [1, 1], format: 'r32float', usage: GPUTextureUsage.TEXTURE_BINDING }).createView());
    pass.setPipeline(this.choosePipeline);
    for (const plant of chosen) {
      const { mesh, buffers, port } = plant, source = records.get(mesh);
      const struck = plant.tree && port.uniforms.uStrikes?.value, strikes = struck ? world.gpuTexture(struck, true) : world.emptyTexture('unfilterable-float', '2d');
      for (const batch of plant.batches) {
        if (!(batch.levels & plant.active)) continue;
        let group = batch.groups.get(depths);
        if (!group || group.strikes !== strikes) {
          const list = [buffers.view, batch.picks, buffers.places, buffers.close, source.matrix, source.prior, batch.matrix, batch.prior, batch.args];
          const entries = list.map((buffer, binding) => ({ binding, resource: { buffer } }));
          if (source.region) { entries[4].resource = source.region.matrix; entries[5].resource = source.prior; }
          const binding = device.createBindGroup({ layout: this.choosePipeline.getBindGroupLayout(0),
            entries: [...entries, { binding: 9, resource: depths },
              { binding: 10, resource: { buffer: buffers.tally } }, { binding: 11, resource: strikes.createView() }] });
          if (batch.groups.size >= 3) batch.groups.clear();
          batch.groups.set(depths, group = { binding, strikes });
        }
        pass.setBindGroup(0, group.binding);
        pass.dispatchWorkgroups(Math.ceil(plant.sprigs.places.length / (8 * 64)), plant.rows || 8);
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
    reads.forEach(({ record }, i) => encoder.copyBufferToBuffer(record.args.buffer, record.args.offset + 4, staging, i * 4, 4));
    device.queue.submit([encoder.finish()]);
    await staging.mapAsync(GPUMapMode.READ);
    const drawn = new Uint32Array(staging.getMappedRange().slice(0));
    staging.destroy();
    reads.forEach(({ leaves }, i) => {
      const { leavesOf, level, room } = leaves.userData, line = out[leavesOf.mesh.name] ??= { sprigs: new Array(LEVELS).fill(0), full: 0, triangles: 0, bytes: 0 };
      line.sprigs[level] += drawn[i];
      line.triangles += drawn[i] * leaves.geometry.index.count / 3;
      line.bytes += room * 128;
      if (drawn[i] >= room) line.full++;
    });
    return out;
  }
}
