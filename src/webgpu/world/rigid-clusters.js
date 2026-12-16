import { Matrix4 } from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clusterKey, clusterSources, clusterStats, clusterWords, fixedSources, unpackClusters } from '../../geometry-clusters.js';
import { behindDepthWGSL, OcclusionDepth } from './occlusion-depth.js';

// Optional, synchronous-to-the-sampled-frame readback for geometry-motion.
// Normal gameplay never allocates the extra per-cluster status buffer.
const inspectCuts = clusterStats && new URLSearchParams(globalThis.location?.search).has('vginspect');

const record = /* wgsl */`
struct Cluster {
  sphere: vec4f,
  start: u32, full: u32, coarse: u32, error: f32,
  extra: vec4u,
}
`;

// Fixed-topology assemblies have no alternate indices. Bound consecutive
// groups of 64 triangles once, directly from the original render buffers.
const boundsCode = /* wgsl */`
${record}
@group(0) @binding(0) var<storage, read> vertices: array<f32>;
@group(0) @binding(1) var<storage, read> source: array<u32>;
@group(0) @binding(2) var<storage, read_write> bounds: array<Cluster>;
var<workgroup> lows: array<vec3f, 64>;
var<workgroup> highs: array<vec3f, 64>;
@compute @workgroup_size(64)
fn main(@builtin(workgroup_id) id: vec3u, @builtin(local_invocation_index) lane: u32) {
  let start = id.x * 192u;
  let count = min(192u, arrayLength(&source) - start);
  var lo = vec3f(1e30);
  var hi = -lo;
  for (var j = lane; j < count; j += 64u) {
    let k = 3u * source[start+j];
    let p = vec3f(vertices[k], vertices[k+1], vertices[k+2]);
    lo = min(lo,p);
    hi = max(hi,p);
  }
  lows[lane] = lo;
  highs[lane] = hi;
  for (var size = 32u; size > 0u; size >>= 1u) {
    workgroupBarrier();
    if (lane < size) {
      lows[lane] = min(lows[lane],lows[lane+size]);
      highs[lane] = max(highs[lane],highs[lane+size]);
    }
  }
  if (lane == 0u) {
    let halfSize = (highs[0]-lows[0])*0.5 + 0.002;
    bounds[id.x] = Cluster(vec4f((highs[0]+lows[0])*0.5,length(halfSize)),start,count,0u,0.0,
      vec4u(bitcast<vec3u>(halfSize),0u));
  }
}`;

// Keep all original vertex streams, material bindings and object transforms.
// One workgroup chooses a cut for a cluster and copies only visible indices.
const code = /* wgsl */`
${record}
struct View {
  planes: array<vec4f, 4>,
  depth: vec4f,
  scale: vec4f,
  clip: mat4x4f,
  viewport: vec4f,
}
struct Draw {
  count: atomic<u32>, instances: u32, start: u32, base: i32, first: u32,
  visible: atomic<u32>, simplified: atomic<u32>, saved: atomic<u32>,
  distant: atomic<u32>, occluded: atomic<u32>,
}
@group(0) @binding(0) var<uniform> u: View;
@group(0) @binding(1) var<storage, read> groups: array<Cluster>;
@group(0) @binding(2) var<storage, read> source: array<u32>;
@group(0) @binding(3) var<storage, read_write> outputIndices: array<u32>;
@group(0) @binding(4) var<storage, read_write> draw: Draw;
@group(0) @binding(5) var<storage, read_write> history: array<u32>;
@group(0) @binding(6) var pyramid: texture_2d<f32>;
${behindDepthWGSL}
var<workgroup> span: vec3u;
@compute @workgroup_size(64)
fn main(@builtin(workgroup_id) id: vec3u, @builtin(local_invocation_index) lane: u32) {
  if (lane == 0u) {
    let c = groups[id.x];
    let p = vec4f(c.sphere.xyz, 1.0);
    let r = c.sphere.w;
    let fixed = u.scale.z > 0.0;
    let ext = bitcast<vec3f>(c.extra.xyz);
    let z = dot(p, u.depth);
    var visible = z + r * u.scale.x > 0.0;
    for (var i = 0; i < 4; i++) {
      let plane = u.planes[i];
      let support = select(r, dot(ext, abs(plane.xyz)), fixed);
      visible = visible && dot(p, plane) >= -support;
    }
    if (visible && fixed && u.viewport.z != 0.0) {
      let e = abs(u.clip[0])*ext.x + abs(u.clip[1])*ext.y + abs(u.clip[2])*ext.z;
      if (behind(u.clip*p,e)) {
        visible = false;
        atomicAdd(&draw.occluded, 1u);
      }
    }
    if (visible) {
      var first = c.start;
      var count = c.full;
      if (!fixed) {
        let nearZ = z - r * u.scale.x;
        let prior = history[id.x] & 3u;
        let mid = c.coarse > 0u && c.error * u.scale.y < select(0.5, 0.75, prior > 0u) * nearZ;
        let far = c.extra.x > 0u && bitcast<f32>(c.extra.y) * u.scale.y < select(0.4, 0.6, prior == 2u) * nearZ;
        history[id.x] = select(select(0u, 1u, mid), 2u, far);
        if (far || mid) {
          first += c.full + select(0u, c.coarse, far);
          count = select(c.coarse, c.extra.x, far);
          if (u.scale.w != 0.0) {
            if (far) { atomicAdd(&draw.distant, 1u); }
            atomicAdd(&draw.simplified, 1u);
            atomicAdd(&draw.saved, c.full - count);
          }
        }
      }
      span = vec3u(first, atomicAdd(&draw.count, count), count);
      if (u.scale.w != 0.0) { atomicAdd(&draw.visible, 1u); }
    }
    ${inspectCuts ? 'history[id.x] = (history[id.x] & 3u) | select(4u, 0u, visible);' : ''}
  }
  workgroupBarrier();
  for (var i = lane; i < span.z; i += 64u) {
    outputIndices[span.y + i] = source[span.x + i];
  }
}`;

const reset = new Uint32Array([0, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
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
    this.uniforms = new Float32Array(44);
    this.errors = [];
    this.inspect = detail => detail && inspectCuts ? this.readCuts() : this.readStats();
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
      this.compiling ??= this.device.createComputePipelineAsync({
        label: 'rigid cluster selection', layout: 'auto',
        compute: { module: this.device.createShaderModule({ code }), entryPoint: 'main' },
      });
      this.pipeline = await this.compiling;
      if (page.abort.signal.aborted) return;
      if (fixedSources.has(geometry)) {
        this.building ??= this.device.createComputePipelineAsync({
          label: 'fixed cluster bounds', layout: 'auto',
          compute: { module: this.device.createShaderModule({ code: boundsCode }), entryPoint: 'main' },
        });
        this.builder = await this.building;
        const full = geometry.index.count;
        Object.assign(page, { count: Math.ceil(full / 192), full, fixed: true });
        return;
      }
      // These indices are optional. Never compete with primary assets on
      // a metered connection. Missing or pending data keeps the full GLB.
      if (navigator.connection?.saveData) return;
      const key = await clusterKey(geometry);
      const response = await fetch('/assets/virtual-geometry/' + key + '.bin', { signal: page.abort.signal, priority: 'low' });
      if (!response.ok) throw new Error('Missing index page ' + key);
      await MeshoptDecoder.ready;
      const bytes = await response.arrayBuffer();
      // Multiple responses can arrive together on a warm cache. Spread
      // decoding, validation and mapped uploads over separate frames.
      this.nextUpload = (this.nextUpload ?? Promise.resolve())
        .then(() => new Promise(resolve => requestAnimationFrame(resolve)));
      await this.nextUpload;
      if (page.abort.signal.aborted) return;
      const { count, full, records, indices } = unpackClusters(bytes, geometry, MeshoptDecoder);
      page.records = this.buffer('clusters', GPUBufferUsage.STORAGE | (inspectCuts ? GPUBufferUsage.COPY_SRC : 0), records);
      page.source = this.buffer('indices', GPUBufferUsage.STORAGE, indices);
      Object.assign(page, { count, full });
    } catch (error) {
      if (page.abort.signal.aborted) return;
      this.errors.push(String(error));
      console.warn('Using original geometry', error);
    } finally {
      page.pending = false;
    }
  }

  boundRanges(world, encoder, g, page) {
    const { STORAGE, VERTEX, INDEX } = GPUBufferUsage;
    const vertices = world.gpuBuffer(g.attributes.position, VERTEX | STORAGE);
    page.source = world.gpuBuffer(g.index, INDEX | STORAGE);
    page.records = this.buffer('bounds', STORAGE | (inspectCuts ? GPUBufferUsage.COPY_SRC : 0), page.count * clusterWords * 4);
    const group = this.device.createBindGroup({ layout: this.builder.getBindGroupLayout(0),
      entries: [vertices, page.source, page.records].map((buffer, binding) => ({ binding, resource: { buffer } })) });
    const pass = encoder.beginComputePass({ label: 'build rigid ranges' });
    pass.setPipeline(this.builder);
    pass.setBindGroup(0, group);
    pass.dispatchWorkgroups(page.count);
    pass.end();
  }

  createDraw(page, mesh) {
    const { STORAGE, COPY_DST, COPY_SRC, UNIFORM, INDIRECT, INDEX } = GPUBufferUsage;
    const view = this.buffer('view', UNIFORM | COPY_DST, this.uniforms.byteLength);
    const output = this.buffer('visible', STORAGE | INDEX, page.full * 4);
    const args = this.buffer('draw', STORAGE | INDIRECT | COPY_SRC | COPY_DST, reset.byteLength);
    const history = this.buffer('cut', STORAGE | (inspectCuts ? COPY_SRC : 0), page.fixed && !inspectCuts ? 4 : page.count * 4);
    const draw = { page, view, output, args, history };
    page.draws.set(mesh, draw);
    return draw;
  }

  prepare(world, encoder, items, camera, target, depth) {
    if (!camera.isPerspectiveCamera) return;
    const canvas = world.renderer.domElement;
    let pass;
    let pyramid;
    let selected = false;
    for (const item of items) {
      const mesh = item.mesh || item, g = mesh.geometry;
      if (!clusterSources.has(g) || item.group || mesh.isInstancedMesh || mesh.isSkinnedMesh
          || g.drawRange.start || g.drawRange.count < g.index.count || (selected && this.active.has(mesh))) continue;
      if (clusterStats) globalThis.__rigidClusterStats = this.inspect;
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
        if (clusterStats) this.sampleTime = performance.now();
        selected = true;
      }
      clusterView(this.uniforms, mesh, camera, Math.max(target.width, canvas?.width || 0),
        Math.max(target.height, canvas?.height || 0));
      if (page.fixed && !depth && fullyInside(this.uniforms, g.boundingBox)) {
        this.active.set(mesh, null);
        continue;
      }
      if (!page.records) {
        pass?.end();
        pass = null;
        this.boundRanges(world, encoder, g, page);
      }
      if (pyramid === undefined) {
        if (depth) this.occlusion ??= new OcclusionDepth(this.device, 'rigid');
        pyramid = depth ? this.occlusion.build(encoder, depth) : null;
        if (!pyramid && !this.empty) {
          this.empty = this.device.createTexture({ size: [1,1], format: 'r32float', usage: GPUTextureUsage.TEXTURE_BINDING });
          this.emptyView = this.empty.createView();
        }
      }
      const draw = page.draws.get(mesh) ?? this.createDraw(page, mesh);
      const texture = pyramid || this.emptyView;
      if (texture !== draw.texture) {
        const entries = [draw.view, page.records, page.source, draw.output, draw.args, draw.history]
          .map((buffer, binding) => ({ binding, resource: { buffer } }));
        entries.push({ binding: 6, resource: texture });
        draw.group = this.device.createBindGroup({ layout: this.pipeline.getBindGroupLayout(0), entries });
        draw.texture = texture;
      }
      if (inspectCuts) {
        draw.clip = clip.elements.slice();
        draw.viewScale = this.uniforms.slice(16, 22);
      }
      this.uniforms[22] = Number(!!page.fixed);
      this.uniforms[23] = Number(clusterStats);
      if (pyramid) this.uniforms.set(clip.elements, 24);
      this.uniforms[40] = target.width;
      this.uniforms[41] = target.height;
      this.uniforms[42] = Number(!!pyramid);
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
  async readCuts() {
    // Capture the bounds and the selected cuts from the same submission.
    const entries = [];
    let size = 0;
    for (const [mesh,draw] of this.active) {
      if (!draw?.clip) continue;
      const { count, records, fixed } = draw.page;
      entries.push({ name: mesh.name, clip: draw.clip, scale: draw.viewScale,
        history: draw.history, count, records, fixed, offset: size });
      size += (clusterWords+1)*4*count;
    }
    if (!size) return [];
    const read = this.buffer('cut snapshot', GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST, size);
    try {
      const encoder = this.device.createCommandEncoder();
      for (const { count, records, history, offset } of entries) {
        encoder.copyBufferToBuffer(records,0,read,offset,count*clusterWords*4);
        encoder.copyBufferToBuffer(history,0,read,offset+count*clusterWords*4,count*4);
      }
      this.device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const data = read.getMappedRange();
      return entries.map(({ name, clip, scale, count, fixed, offset }) => ({
        name, clip, fixed: !!fixed, scale: [...scale],
        bounds: new Float32Array(data,offset,count*clusterWords).slice(),
        cuts: new Uint32Array(data,offset+count*clusterWords*4,count).slice(),
      }));
    } finally {
      read.destroy();
    }
  }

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
    const stride = reset.byteLength;
    const read = this.buffer('stats', GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST, entries.length * stride);
    try {
      const encoder = this.device.createCommandEncoder();
      entries.forEach(([, draw], i) => encoder.copyBufferToBuffer(draw.args, 0, read, i * stride, stride));
      this.device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const data = new Uint32Array(read.getMappedRange());
      entries.forEach(([mesh, { page }], i) => {
        const k = i * reset.length;
        result.draws.push({ name: mesh.name, total: page.full / 3, triangles: data[k] / 3,
          clusters: page.count, visible: data[k+5], coarse: data[k+6], savedByLod: data[k+7] / 3,
          distant: data[k+8], occluded: data[k+9] });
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
    if (!page.fixed) page.source?.destroy();
    for (const mesh of this.active.keys()) if (mesh.geometry === g) this.active.delete(mesh);
    for (const [mesh, draw] of page.draws) {
      this.active.delete(mesh);
      for (const b of [draw.view, draw.output, draw.args, draw.history]) b.destroy();
    }
    this.pages.delete(g);
  }

  dispose() {
    for (const g of this.pages.keys()) this.release(g);
    this.occlusion?.dispose();
    this.empty?.destroy();
    if (globalThis.__rigidClusterStats === this.inspect) delete globalThis.__rigidClusterStats;
  }
}
