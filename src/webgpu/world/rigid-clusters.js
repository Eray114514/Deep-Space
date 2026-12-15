import { Matrix4 } from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clusterKey, clusterSources, unpackClusters } from '../../geometry-clusters.js';

// Keep all original vertex streams, material bindings and object transforms.
// One workgroup chooses a cut for a cluster and copies only visible indices.
const code = /* wgsl */`
struct View {
  planes: array<vec4f, 4>,
  depth: vec4f,
  scale: vec4f,
}
struct Cluster {
  sphere: vec4f,
  start: u32, full: u32, coarse: u32, error: f32,
}
struct Draw {
  count: atomic<u32>, instances: u32, start: u32, base: i32, first: u32,
  visible: atomic<u32>, simplified: atomic<u32>, saved: atomic<u32>,
}
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<storage, read> groups: array<Cluster>;
@group(0) @binding(2) var<storage, read> source: array<u32>;
@group(0) @binding(3) var<storage, read_write> outputIndices: array<u32>;
@group(0) @binding(4) var<storage, read_write> draw: Draw;
@group(0) @binding(5) var<storage, read_write> history: array<u32>;
var<workgroup> span: vec3u;
@compute @workgroup_size(64)
fn main(@builtin(workgroup_id) id: vec3u, @builtin(local_invocation_index) lane: u32) {
  if (lane == 0u) {
    let c = groups[id.x];
    let p = vec4f(c.sphere.xyz, 1.0);
    let r = c.sphere.w;
    let z = dot(p, view.depth);
    var visible = z + r * view.scale.x > 0.0;
    for (var i = 0; i < 4; i++) {
      visible = visible && dot(p, view.planes[i]) >= -r;
    }
    if (visible) {
      let nearZ = z - r * view.scale.x;
      let tolerance = select(0.55, 0.85, history[id.x] != 0u);
      let small = c.coarse > 0u && c.error * view.scale.y < tolerance * nearZ;
      history[id.x] = select(0u, 1u, small);
      let count = select(c.full, c.coarse, small);
      span = vec3u(c.start + select(0u, c.full, small), atomicAdd(&draw.count, count), count);
      atomicAdd(&draw.visible, 1u);
      if (small) {
        atomicAdd(&draw.simplified, 1u);
        atomicAdd(&draw.saved, c.full - count);
      }
    }
  }
  workgroupBarrier();
  for (var i = lane; i < span.z; i += 64u) {
    outputIndices[span.y + i] = source[span.x + i];
  }
}`;

const reset = new Uint32Array([0, 1, 0, 0, 0, 0, 0, 0]);
const mv = new Matrix4(), clip = new Matrix4();

// Transform the side planes into object space. No near/far assumptions
// (reversed depth, infinite far). Include a guard for temporal jitter.
export function clusterView(out, mesh, camera, width, height) {
  mv.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
  const m = mv.elements, projection = camera.projectionMatrix;
  const a = clip.multiplyMatrices(projection, mv).elements;
  for (let i = 0; i < 4; i++) {
    const axis = i >> 1, sign = i % 2 ? -1 : 1;
    const guard = 1 + 4 / (axis ? height : width);
    const k = i * 4;
    for (let j = 0; j < 4; j++) out[k+j] = guard * a[4*j+3] + sign * a[4*j+axis];
    const norm = Math.hypot(out[k], out[k+1], out[k+2]);
    for (let j = 0; j < 4; j++) out[k+j] /= norm;
  }
  for (let i = 0; i < 4; i++) out[16+i] = -m[4*i+2];
  out[20] = Math.hypot(m[2], m[6], m[10]);
  // Frobenius norm is conservative even with non-uniform parent transforms.
  const scale = Math.hypot(m[0],m[1],m[2],m[4],m[5],m[6],m[8],m[9],m[10]);
  out[21] = scale * Math.max(width * projection.elements[0], height * projection.elements[5]) * 0.5;
}

// No alternate cut and every corner inside the guarded frustum: keep the
// original index buffer instead of copying the entire mesh on the GPU.
export function fullyInside(view, box) {
  if (!box) return false;
  for (let k = 0; k < 16; k += 4) {
    const a = view[k], b = view[k+1], c = view[k+2];
    if (a * (a < 0 ? box.max.x : box.min.x) + b * (b < 0 ? box.max.y : box.min.y)
        + c * (c < 0 ? box.max.z : box.min.z) + view[k+3] < 0) return false;
  }
  return true;
}

export class RigidClusters {
  constructor(device) {
    this.device = device;
    this.pages = new Map();
    this.active = new Map();
    this.uniforms = new Float32Array(24);
    this.errors = [];
    this.inspect = () => this.readStats();
  }

  buffer(label, usage, data) {
    const b = this.device.createBuffer({ label: 'rigid ' + label, usage,
      size: data.byteLength ?? data, mappedAtCreation: typeof data !== 'number' });
    if (typeof data !== 'number') {
      new Uint32Array(b.getMappedRange()).set(data);
      b.unmap();
    }
    return b;
  }

  async load(geometry, page) {
    try {
      const key = await clusterKey(geometry);
      const response = await fetch('/assets/virtual-geometry/' + key + '.bin', { signal: page.abort.signal });
      if (!response.ok) throw new Error('Missing index page ' + key);
      await MeshoptDecoder.ready;
      const bytes = await response.arrayBuffer();
      if (page.abort.signal.aborted) return;
      const { count, full, records, indices } = unpackClusters(bytes, geometry, MeshoptDecoder);
      this.compiling ??= this.device.createComputePipelineAsync({
        label: 'rigid cluster selection', layout: 'auto',
        compute: { module: this.device.createShaderModule({ code }), entryPoint: 'main' },
      });
      this.pipeline = await this.compiling;
      if (page.abort.signal.aborted) return;
      page.records = this.buffer('clusters', GPUBufferUsage.STORAGE, records);
      page.source = this.buffer('indices', GPUBufferUsage.STORAGE, indices);
      Object.assign(page, { count, full, fixed: indices.length === full });
    } catch (error) {
      if (page.abort.signal.aborted) return;
      this.errors.push(String(error));
      console.warn('Using original geometry', error);
    } finally {
      page.pending = false;
    }
  }

  createDraw(page, mesh) {
    const { STORAGE, COPY_DST, COPY_SRC, UNIFORM, INDIRECT, INDEX } = GPUBufferUsage;
    const view = this.buffer('view', UNIFORM | COPY_DST, 96);
    const output = this.buffer('visible', STORAGE | INDEX, page.full * 4);
    const args = this.buffer('draw', STORAGE | INDIRECT | COPY_SRC | COPY_DST, 32);
    const history = this.buffer('cut', STORAGE, page.count * 4);
    const group = this.device.createBindGroup({ layout: this.pipeline.getBindGroupLayout(0),
      entries: [view, page.records, page.source, output, args, history]
        .map((buffer, binding) => ({ binding, resource: { buffer } })) });
    const draw = { page, group, view, output, args, history };
    page.draws.set(mesh, draw);
    return draw;
  }

  prepare(encoder, items, camera, target, canvas) {
    if (!camera.isPerspectiveCamera) return;
    let pass;
    let selected = false;
    for (const item of items) {
      const mesh = item.mesh || item, g = mesh.geometry;
      if (!clusterSources.has(g) || item.group || mesh.isInstancedMesh || mesh.isSkinnedMesh
          || g.drawRange.start || g.drawRange.count < g.index.count || (selected && this.active.has(mesh))) continue;
      globalThis.__rigidClusterStats = this.inspect;
      let page = this.pages.get(g);
      if (!page) {
        page = { abort: new AbortController(), pending: true, draws: new Map(), release: () => this.release(g) };
        this.pages.set(g, page);
        g.addEventListener('dispose', page.release);
        this.load(g, page);
      }
      if (!page.count) continue;
      if (!selected) {
        this.active.clear();
        this.sampleTime = performance.now();
        selected = true;
      }
      clusterView(this.uniforms, mesh, camera, Math.max(target.width, canvas?.width || 0),
        Math.max(target.height, canvas?.height || 0));
      if (page.fixed && fullyInside(this.uniforms, g.boundingBox)) {
        this.active.set(mesh, null);
        continue;
      }
      const draw = page.draws.get(mesh) ?? this.createDraw(page, mesh);
      this.device.queue.writeBuffer(draw.view, 0, this.uniforms);
      this.device.queue.writeBuffer(draw.args, 0, reset);
      if (!pass) {
        pass = encoder.beginComputePass({ label: 'rigid cluster selection' });
        pass.setPipeline(this.pipeline);
      }
      pass.setBindGroup(0, draw.group);
      pass.dispatchWorkgroups(page.count);
      this.active.set(mesh, draw);
    }
    pass?.end();
    return pass ? this.active : null;
  }

  // Explicit diagnostics only. No readback or queue waits on the frame path.
  async readStats() {
    const result = { pending: [...this.pages.values()].filter(p => p.pending).length, errors: this.errors, draws: [] };
    if (performance.now() - this.sampleTime >= 250) return result;
    const entries = [];
    for (const [mesh, draw] of this.active) {
      if (draw) entries.push([mesh, draw]);
      else {
        const { full, count } = this.pages.get(mesh.geometry);
        result.draws.push({ name: mesh.name, total: full/3, triangles: full/3,
          clusters: count, visible: count, coarse: 0, savedByLod: 0, direct: true });
      }
    }
    if (!entries.length) return result;
    const read = this.buffer('stats', GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST, entries.length * 32);
    try {
      const encoder = this.device.createCommandEncoder();
      entries.forEach(([, draw], i) => encoder.copyBufferToBuffer(draw.args, 0, read, i * 32, 32));
      this.device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const data = new Uint32Array(read.getMappedRange());
      entries.forEach(([mesh, { page }], i) => {
        const k = i * 8;
        result.draws.push({ name: mesh.name, total: page.full / 3, triangles: data[k] / 3,
          clusters: page.count, visible: data[k+5], coarse: data[k+6], savedByLod: data[k+7] / 3 });
      });
      return result;
    } finally {
      read.destroy();
    }
  }

  release(g) {
    const page = this.pages.get(g);
    page.abort.abort();
    g.removeEventListener('dispose', page.release);
    page.records?.destroy();
    page.source?.destroy();
    for (const mesh of this.active.keys()) if (mesh.geometry === g) this.active.delete(mesh);
    for (const [mesh, draw] of page.draws) {
      this.active.delete(mesh);
      for (const b of [draw.view, draw.output, draw.args, draw.history]) b.destroy();
    }
    this.pages.delete(g);
  }

  dispose() {
    for (const g of this.pages.keys()) this.release(g);
    if (globalThis.__rigidClusterStats === this.inspect) delete globalThis.__rigidClusterStats;
  }
}
