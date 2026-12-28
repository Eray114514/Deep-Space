import { materialBudget } from './material-budget.js';
// The water that somebody moves: a leg, a wheel, a hull.
//
// Two square windows of water go along with whoever is in it, a fine one for limbs
// and wheels and a wide one for a ship. In each the height of the water and the
// potential of its flow are carried from frame to frame as waves, every length at the
// speed that length has over that depth (Tessendorf's eWave, solved whole in the
// frequencies rather than with a kernel). So a leg that is drawn along has a wake of
// Kelvin's angle, a stone's ring has short waves outside in shallow water and long
// ones outside in deep, and none of it had to be drawn.
//
// What moves the water is what stands in it: each cell knows how much of its column
// was taken up by a body a moment ago, and what more is taken up now rises there. In
// a river the whole field drifts with the current, and with it the memory of what was
// taken up: so a leg that stands still in a stream has a wake as well.
//
// The windows are torn from nothing and wrap round: a cell that leaves on one side
// comes in on the other, through a rim where all waves die away.
export const RIPPLE_CELLS = 512;
export const RIPPLE_SIZES = [23.04, 184.32];            // metres: the wide one is eight times the fine one
export const RIPPLE_WRAP = RIPPLE_SIZES[1];             // after which both begin again
export const MOST_BODIES = 40;
export const RIPPLE_FORMAT = 'rgba16float', RIPPLE_MIPS = 7;
export const SLOPE_LAYER = 2, NET_LAYER = 3;             // of the same pictures: what sea-light.js puts there
const N = RIPPLE_CELLS, HALF = N / 2, MIPS = RIPPLE_MIPS, FORMAT = RIPPLE_FORMAT, BODY = 16, HEAD = 24;

const head = /* wgsl */`
struct Body { at: vec4f, turn: vec4f, half: vec4f, act: vec4f }  // place from the window's middle over the water there, round; quaternion; half its size, kind; white, share, how high water stands up at it, reach
struct Pool {
  middle: vec2f, flow: vec2f,                 // metres in the window; metres a second
  size: f32, cell: f32, dt: f32, time: f32,
  gravity: f32, depth: f32, sinks: f32, keep: f32,   // ...; metres down to where a body still tells at the top; the white of a frame ago
  count: u32, fresh: u32, rim: f32, damp: f32,
  boil: f32, spare0: f32, spare1: f32, spare2: f32,
  spare3: vec4f,
  bodies: array<Body, ${MOST_BODIES}>,
}
@group(0) @binding(0) var<uniform> pool: Pool;
const N = ${N}u;
fn slot(p: vec2i) -> u32 { let q = vec2u(p & vec2i(${N - 1})); return q.y * N + q.x; }
`;

const pushWGSL = head + /* wgsl */`
@group(0) @binding(1) var<storage, read> now: array<vec2f>;
@group(0) @binding(2) var<storage, read_write> next: array<vec2f>;
@group(0) @binding(3) var before: texture_2d<f32>;       // what was taken up, white
@group(0) @binding(4) var after: texture_storage_2d<${FORMAT}, write>;
@group(0) @binding(5) var tiled: sampler;
fn unturn(q: vec4f, v: vec3f) -> vec3f { let t = 2.0 * cross(-q.xyz, v); return v + q.w * t + cross(-q.xyz, t); }
fn hash(p: vec2f) -> f32 { let q = fract(p * vec2f(0.1031, 0.1030)); let r = q + dot(q, q.yx + 33.33); return fract((r.x + r.y) * r.x); }
fn noise(p: vec2f) -> f32 { let i = floor(p); let f = p - i; let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2f(1.0, 0.0)), u.x), mix(hash(i + vec2f(0.0, 1.0)), hash(i + vec2f(1.0, 1.0)), u.x), u.y); }
// metres outside a body: a rounded block, or a wheel about its own x
fn outside(b: Body, p: vec3f) -> f32 {
  let q = unturn(b.turn, p - b.at.xyz);
  if (b.half.w > 0.5) { let d = vec2f(length(q.yz) - b.half.y, abs(q.x) - b.half.x); return min(max(d.x, d.y), 0.0) + length(max(d, vec2f(0.0))) - b.at.w; }
  let d = abs(q) - b.half.xyz; return length(max(d, vec3f(0.0))) + min(max(d.x, max(d.y, d.z)), 0.0) - b.at.w;
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy); let at = (vec2f(id.xy) + 0.5) * pool.cell;
  var rel = at - pool.middle; rel -= pool.size * round(rel / pool.size);
  let own = now[slot(p)]; let e = vec2i(1, 0);
  let l = now[slot(p - e)]; let r = now[slot(p + e)]; let d = now[slot(p - e.yx)]; let u = now[slot(p + e.yx)];
  let speed = vec2f(r.y - l.y, u.y - d.y) / (2.0 * pool.cell); let lean = vec2f(r.x - l.x, u.x - d.x) / (2.0 * pool.cell);
  // White water goes with the current, with the wave that passes under it, and round in eddies of its own
  let e0 = 0.6; let q = at * mix(2.6, 0.5, step(100.0, pool.size)) + pool.time * vec2f(0.31, -0.23);
  let eddy = vec2f(noise(q + vec2f(0.0, e0)) - noise(q - vec2f(0.0, e0)), noise(q - vec2f(e0, 0.0)) - noise(q + vec2f(e0, 0.0)));
  // (and before whatever blows down on it, in streaks)
  var blown = vec2f(0.0);
  for (var i = 0u; i < pool.count; i++) {
    let b = pool.bodies[i]; if (b.half.w < 1.5) { continue; } let off = rel - b.at.xz; let far_ = length(off); let s = far_ / b.act.w;
    if (s < 1.0) { let o = off / max(far_, 0.01); let streak = noise(o * 0.16 * b.act.w + vec2f(b.act.w)); blown += o * (min(9.0, 26.0 * sqrt(b.act.y)) * smoothstep(0.02, 0.2, s) * (1.0 - smoothstep(0.35, 1.0, s)) * (0.35 + 1.3 * streak)); }
  }
  let drift = (pool.flow + blown + clamp(speed, vec2f(-3.0), vec2f(3.0)) * 0.8 + eddy * (0.28 + 0.12 * length(pool.flow))) * pool.dt;
  let old = textureSampleLevel(before, tiled, (at - drift) / pool.size, 0.0);
  let carried = textureSampleLevel(before, tiled, (at - pool.flow * pool.dt) / pool.size, 0.0).x;
  var taken = 0.0; var white = 0.0; var press = 0.0; var top = 1e3;
  for (var i = 0u; i < pool.count; i++) {
    let b = pool.bodies[i]; let off = rel - b.at.xz; let reach = b.act.w + pool.cell;
    if (dot(off, off) > reach * reach) { continue; }
    if (b.half.w > 1.5) {
      // a jet of air from above: it dents the water and drives it outward in gusts
      let s = length(off) / b.act.w; let out_ = off / max(length(off), 0.01);
      // Waves run out from under it, of two lengths, neither round nor whole, and no faster than such waves run by
      // themselves, or the water would not follow
      let far_ = length(off) + 3.4 * noise(rel * 0.11) + 1.1 * noise(rel * 0.37); var gust = 0.0;
      for (var j = 0; j < 2; j++) {
        let long = select(4.3, 2.3, j == 1); let beat = far_ / long - pool.time * sqrt(pool.gravity / (6.2832 * long)); let crest = floor(beat + 0.5);
        let torn = noise(out_ * (2.6 + 0.11 * far_) * select(1.0, 1.9, j == 1) + vec2f(crest * 7.3, crest * 3.1 + b.at.y));
        gust += select(0.62, 0.40, j == 1) * cos(6.2832 * beat) * smoothstep(0.30, 0.78, torn);
      }
      let runs = smoothstep(0.08, 0.24, s) * (1.0 - smoothstep(0.36, 0.95, s));
      press += b.act.y * ((1.0 - smoothstep(0.0, 0.24, s)) + gust * runs);
      let wisps = noise(out_ * 0.30 * b.act.w + 5.0) * 0.6 + noise(rel * 0.55 - out_ * pool.time * 3.0) * 0.4;
      white = max(white, b.act.x * smoothstep(0.46, 0.80, wisps + 0.25 * gust) * smoothstep(0.03, 0.12, s) * (1.0 - smoothstep(0.24, 0.60, s)));
      continue;
    }
    let low = b.at.y - b.act.w; let high = min(b.at.y + b.act.w, 0.0); if (low >= 0.0) { continue; }
    let step_ = (high - max(low, -3.0 * pool.sinks)) / 10.0; if (step_ <= 0.0) { continue; }
    var most = 1e3;
    for (var k = 0; k < 10; k++) {
      let y = high - (f32(k) + 0.5) * step_; let o = outside(b, vec3f(rel.x, y, rel.y)); most = min(most, o + max(0.0, -y - 0.25 * pool.sinks));
      taken += b.act.y * clamp(0.5 - o / (1.5 * pool.cell), 0.0, 1.0) * exp(y / pool.sinks) * step_;
    }
    white = max(white, b.act.x * (1.0 - smoothstep(0.0, 0.5 * b.at.w + 1.6 * pool.cell + 0.03, most)));
    // (water that is met climbs no higher than its speed carries it, and then goes round)
    if (b.act.z > 0.0) { top = min(top, b.act.z * (1.0 + 6.0 * smoothstep(0.5 * b.at.w + pool.cell, 0.30 + 2.5 * b.at.w + 3.0 * pool.cell, most))); }
  }
  let rim = max(abs(rel.x), abs(rel.y)) / pool.size;
  let hold = select(exp(-pool.rim * pool.dt * pow(smoothstep(0.36, 0.49, rim), 2.0)), 0.0, rim > 0.492);
  var h = (own.x + (taken - carried)) * hold; var f = (own.y - pool.gravity * press * pool.dt) * hold;
  if (pool.fresh == 1u) { h = 0.0; f = 0.0; }
  let most = min(0.045 * pool.size, top); h = mix(h, most * tanh(h / most), select(1.0, 1.0 - exp(-14.0 * pool.dt), top > 900.0));
  // it breaks where it stands too steep, and then it loses its height
  let steep = length(lean); let breaks = smoothstep(0.42, 0.95, steep); h *= 1.0 - 0.35 * breaks * min(1.0, pool.dt * 30.0);
  let kept = select(old.y * pool.keep, 0.0, pool.fresh == 1u);
  let foam = clamp(kept + (max(white - kept, 0.0) * 14.0 + max(0.8 * breaks - kept, 0.0) * 6.0) * pool.dt, 0.0, 1.0) * select(1.0, 0.0, rim > 0.492);
  next[slot(p)] = vec2f(h, f);
  textureStore(after, id.xy, vec4f(select(taken, 0.0, false), foam, 0.0, 0.0));
}`;

// The one transform, of a line of ${N}: four rounds of four and one of two. Done twice it
// gives back what went in, the other way round; and so the first is read the other way round.
const fourierWGSL = /* wgsl */`
override STRIDE: u32; override SKIP: u32;
@group(0) @binding(0) var<storage, read_write> data: array<vec2f>;
var<workgroup> a: array<vec2f, ${N}>; var<workgroup> b: array<vec2f, ${N}>;
fn times(x: vec2f, y: vec2f) -> vec2f { return vec2f(x.x * y.x - x.y * y.y, x.x * y.y + x.y * y.x); }
fn four(i: u32, p: u32, odd: bool) {
  let k = i & (p - 1u); let j = ((i - k) << 2u) + k; let t = 6.283185307 * f32(k) / f32(4u * p);
  var x: array<vec2f, 4>;
  for (var m = 0u; m < 4u; m++) { let from_ = i + m * ${N / 4}u; let e = t * f32(m); x[m] = times(select(a[from_], b[from_], odd), vec2f(cos(e), sin(e))); }
  let v0 = x[0] + x[2]; let v1 = x[0] - x[2]; let v2 = x[1] + x[3]; let d = x[1] - x[3]; let v3 = vec2f(-d.y, d.x);
  if (odd) { a[j] = v0 + v2; a[j + p] = v1 + v3; a[j + 2u * p] = v0 - v2; a[j + 3u * p] = v1 - v3; }
  else { b[j] = v0 + v2; b[j + p] = v1 + v3; b[j + 2u * p] = v0 - v2; b[j + 3u * p] = v1 - v3; }
}
@compute @workgroup_size(${N / 4}) fn main(@builtin(workgroup_id) id: vec3u, @builtin(local_invocation_index) i: u32) {
  let base = id.x * SKIP;
  for (var m = 0u; m < 4u; m++) { let n = i + m * ${N / 4}u; a[n] = data[base + n * STRIDE]; }
  workgroupBarrier(); four(i, 1u, false);
  workgroupBarrier(); four(i, 4u, true);
  workgroupBarrier(); four(i, 16u, false);
  workgroupBarrier(); four(i, 64u, true);
  workgroupBarrier();
  for (var m = 0u; m < 2u; m++) { let n = i + m * ${N / 4}u; let e = 6.283185307 * f32(n) / ${N}.0; let y = times(a[n + ${HALF}u], vec2f(cos(e), sin(e))); b[n] = a[n] + y; b[n + ${HALF}u] = a[n] - y; }
  workgroupBarrier();
  for (var m = 0u; m < 4u; m++) { let n = i + m * ${N / 4}u; data[base + n * STRIDE] = b[n]; }
}`;

const waveWGSL = head + /* wgsl */`
@group(0) @binding(1) var<storage, read> from_: array<vec2f>;
@group(0) @binding(2) var<storage, read_write> into: array<vec2f>;
fn times(a: vec2f, b: vec2f) -> vec2f { return vec2f(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let twin = (vec2u(N) - id.xy) % vec2u(N); let at = id.y * N + id.x; let to = twin.y * N + twin.x;
  let n = vec2f(vec2i(id.xy) - select(vec2i(0), vec2i(${N}), id.xy >= vec2u(${HALF}u)));
  let k = n * 6.283185307 / pool.size; let q = length(k);
  if (q <= 0.0 || any(id.xy == vec2u(${HALF}u))) { into[at] = vec2f(0.0); return; }
  let c = from_[to]; let m = from_[at];                                  // of k and of -k
  let h = 0.5 * vec2f(c.x + m.x, c.y - m.y); let f = 0.5 * vec2f(c.y + m.y, m.x - c.x);
  let pull = pool.gravity + 7.3e-5 * q * q;                              // the skin of the water draws as well
  let w = sqrt(pull * q * tanh(min(q * pool.depth, 20.0))); let t = w * pool.dt; let s = sin(t); let o = cos(t);
  let top = 3.14159265 / pool.cell; let fine = q / top;
  let fade = exp(-pool.dt * (pool.damp + 0.0009 * q * q) - 0.6 * pow(fine, 8.0)) / f32(N * N);
  let turn = -dot(k, pool.flow) * pool.dt; let go = vec2f(cos(turn), sin(turn)) * fade;
  let h2 = times(h * o + f * (w / pull * s), go); let f2 = times(f * o - h * (pull / w * s), go);
  into[at] = vec2f(h2.x - f2.y, h2.y + f2.x);
}`;

const settleWGSL = head + /* wgsl */`
@group(0) @binding(1) var<storage, read> now: array<vec2f>;
@group(0) @binding(2) var trace: texture_2d<f32>;
@group(0) @binding(3) var into: texture_storage_2d<${FORMAT}, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = vec2i(id.xy); let e = vec2i(1, 0);
  let h = now[slot(p)].x; let lean = vec2f(now[slot(p + e)].x - now[slot(p - e)].x, now[slot(p + e.yx)].x - now[slot(p - e.yx)].x) / (2.0 * pool.cell);
  textureStore(into, id.xy, vec4f(h, lean, textureLoad(trace, p, 0).y));
}`;
export const mipWGSL = /* wgsl */`
@group(0) @binding(0) var from_: texture_2d<f32>;
@group(0) @binding(1) var into: texture_storage_2d<${FORMAT}, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(into))) { return; }
  let p = vec2i(id.xy) * 2;
  textureStore(into, id.xy, 0.25 * (textureLoad(from_, p, 0) + textureLoad(from_, p + vec2i(1, 0), 0) + textureLoad(from_, p + vec2i(0, 1), 0) + textureLoad(from_, p + vec2i(1, 1), 0)));
}`;
const PROGRAMS = {
  push: { code: pushWGSL }, rows: { code: fourierWGSL, constants: { STRIDE: 1, SKIP: N } }, columns: { code: fourierWGSL, constants: { STRIDE: N, SKIP: 1 } },
  wave: { code: waveWGSL }, settle: { code: settleWGSL }, mip: { code: mipWGSL },
};

const wrap = (x, size) => x - size * Math.floor(x / size);

class Pool {
  constructor(owner, index) {
    const { device, pipes, texture } = owner, B = GPUBufferUsage, T = GPUTextureUsage;
    this.size = RIPPLE_SIZES[index]; this.data = new Float32Array(HEAD + MOST_BODIES * BODY); this.words = new Uint32Array(this.data.buffer);
    this.params = device.createBuffer({ label: 'ripples', size: this.data.byteLength, usage: B.UNIFORM | B.COPY_DST });
    const field = () => device.createBuffer({ label: 'ripples', size: N * N * 8, usage: B.STORAGE });
    this.a = field(); this.b = field(); this.turn = 0; this.fresh = 2; this.still = 0; this.live = false;
    this.traces = [0, 1].map(() => device.createTexture({ label: 'ripples trace', size: [N, N], format: FORMAT, usage: T.STORAGE_BINDING | T.TEXTURE_BINDING }));
    const view = (level) => texture.createView({ dimension: '2d', baseArrayLayer: index, arrayLayerCount: 1, baseMipLevel: level, mipLevelCount: 1 });
    const group = (pipe, ...resources) => device.createBindGroup({ layout: pipes[pipe].getBindGroupLayout(0), entries: resources.map((r, binding) => ({ binding, resource: r instanceof GPUBuffer ? { buffer: r } : r })) });
    const trace = this.traces.map((t) => t.createView());
    this.push = [0, 1].map((i) => group('push', this.params, this.b, this.a, trace[i], trace[1 - i], owner.tiled));
    this.settle = [0, 1].map((i) => group('settle', this.params, this.b, trace[1 - i], view(0)));
    this.lines = [this.a, this.b].map((f) => ({ rows: group('rows', f), columns: group('columns', f) }));
    this.wave = group('wave', this.params, this.a, this.b);
    this.mips = Array.from({ length: MIPS - 1 }, (_, i) => ({ group: group('mip', view(i), view(i + 1)), size: Math.ceil((N >> i + 1) / 8) }));
  }
}

const systems = new WeakMap();
export function waterRipples(device) {
  let it = systems.get(device);
  if (!it) systems.set(device, it = new WaterRipples(device));
  return it;
}

export class WaterRipples {
  constructor(device) {
    this.device = device; this.pipes = null; this.pools = null;
    this.ready = Promise.all(Object.entries(PROGRAMS).map(async ([name, { code, constants }]) => [name, await device.createComputePipelineAsync({
      label: 'ripples ' + name, layout: 'auto', compute: { module: device.createShaderModule({ label: 'ripples ' + name, code }), entryPoint: 'main', constants } })]))
      .then((pipes) => { this.pipes = Object.fromEntries(pipes); }, (error) => { console.warn('no ripples', error); });
    this.texture = device.createTexture({ label: 'ripples', size: [N, N, 4], mipLevelCount: MIPS, format: FORMAT, usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT });
    // as a picture of three's, for the materials
    this.map = { isCloudVolume: true, texture: this.texture };
    this.tiled = device.createSampler({ addressModeU: 'repeat', addressModeV: 'repeat', magFilter: 'linear', minFilter: 'linear' });
  }

  /**
   * One frame of the fine (0) or the wide (1) window.
   * middle: its middle, metres in the wrapped plane; bodies: from there, x and z along the
   * plane and y over the water: { x, y, z, round, turn: quaternion, half: [x, y, z], kind, white, share, reach }.
   */
  step(index, { dt, time, gravity, depth, flow = [0, 0], middle, bodies, damp = null, keep = null, sinks = null }) {
    if (!this.pipes) return false;
    if (!this.pools) this.pools = [new Pool(this, 0), new Pool(this, 1)];
    const pool = this.pools[index], { data: f, words: w, size } = pool, count = Math.min(bodies.length, MOST_BODIES);
    if (materialBudget.compactWater && !pool.fresh) {
      pool.heldTime = (pool.heldTime || 0) + dt;
      if (pool.heldTime < 1 / 24) return pool.live;
      dt = pool.heldTime;
    }
    pool.heldTime = 0;
    f.set([wrap(middle[0], size), wrap(middle[1], size), flow[0], flow[1], size, size / N, Math.min(dt, .05), time % 512,
      gravity, Math.max(.05, depth), sinks ?? (index ? 1.6 : .34), Math.exp(-dt / (keep ?? (index ? 5 : 2.2))), 0, 0, index ? 2.2 : 5, damp ?? (index ? .05 : .16), 0, 0, 0, 0, 0, 0, 0, 0]);
    w[12] = count; w[13] = pool.fresh > 0 ? 1 : 0;
    for (let i = 0; i < count; i++) {
      const b = bodies[i], k = HEAD + i * BODY, q = b.turn, h = b.half;
      f[k] = b.x; f[k + 1] = b.y; f[k + 2] = b.z; f[k + 3] = b.round;
      f[k + 4] = q.x; f[k + 5] = q.y; f[k + 6] = q.z; f[k + 7] = q.w;
      f[k + 8] = h[0]; f[k + 9] = h[1]; f[k + 10] = h[2]; f[k + 11] = b.kind || 0;
      f[k + 12] = b.white || 0; f[k + 13] = b.share ?? 1; f[k + 14] = b.top || 0; f[k + 15] = b.reach ?? Math.hypot(h[0], h[1], h[2]) + b.round;
    }
    const { device, pipes } = this, t = pool.turn;
    device.queue.writeBuffer(pool.params, 0, f, 0, HEAD + count * BODY);
    const encoder = device.createCommandEncoder({ label: 'ripples' }), pass = encoder.beginComputePass({ label: 'ripples' });
    const run = (name, group, x, y = 1) => { pass.setPipeline(pipes[name]); pass.setBindGroup(0, group); pass.dispatchWorkgroups(x, y); };
    run('push', pool.push[t], N / 8, N / 8);
    run('rows', pool.lines[0].rows, N); run('columns', pool.lines[0].columns, N);
    run('wave', pool.wave, N / 8, N / 8);
    run('rows', pool.lines[1].rows, N); run('columns', pool.lines[1].columns, N);
    run('settle', pool.settle[t], N / 8, N / 8);
    for (const { group, size: s } of pool.mips) run('mip', group, s, s);
    pass.end(); device.queue.submit([encoder.finish()]);
    pool.turn = 1 - t; pool.fresh = Math.max(0, pool.fresh - 1); pool.live = true;
    return true;
  }

  /** What was there is no longer: the next frame begins with still water. */
  forget(index) { const pool = this.pools?.[index]; if (pool) { pool.fresh = 2; pool.live = false; } }
}
