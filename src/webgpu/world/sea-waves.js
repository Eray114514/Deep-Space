// The wind sea about the eye, computed afresh every frame.
//
// The long swell is a handful of trains that the processor knows as well
// (ocean-wave-field.js). What the wind raises over it, from forty metres down to
// a hand, is a spectrum: three square tiles of 256 waves each way, each with its
// own share of the lengths, turned into heights by a Fourier transform
// (Tessendorf). Water does not only rise under a wave but gathers at its crest,
// which is what gives it an edge. Where it gathers past folding it breaks, and
// the white it leaves lies where it is and fades.
//
// Two textures, of an array of layers: how far the water of a place has moved
// (metres along, up, across, and how much it is drawn out), and how it leans
// there (two slopes, their square, and white water). Each holds the last frame
// too, three layers further on: what moved needs to know from where.
//
// The tiles lie on the plane that touches the sea under the eye. Its two axes are
// carried along with the eye without turning, and so the pattern stays put on the
// water as far as one can see it from down here.
import * as THREE from 'three';
import { makeRng } from '../../rng.js';

const SIZE = 256, CASCADES = 3, FIELDS = 4, TAU = Math.PI * 2;
export const SEA_TILES = [233, 41.3, 6.7];              // metres
const CUTS = [110, 5.6, 0.92, 0.08].map(l => TAU / l);  // the longest and shortest waves of each
const PERIOD = 1024;                                    // seconds, after which all of it begins again
const MIPS = 9, FORMAT = 'rgba16float';
const FETCH = 60000;                                    // metres of open water the wind has had
const PROBES = 48, PROBE_STEP = 1.5;                    // the water about the ship and the swimmer
const TENSION = 7.5e-6, CHOP = 1.15;
// How many deviations out only this share of a bell curve lies (Abramowitz and Stegun, 26.2.23)
const rarity = p => { const t = Math.sqrt(-2 * Math.log(p)); return t - (2.515517 + 0.802853 * t + 0.010328 * t * t) / (1 + 1.432788 * t + 0.189269 * t * t + 0.001308 * t ** 3); };

const params = /* wgsl */`
struct Sea {
  heading: vec2f, gravity: f32, peak: f32,       // rad/s, of the highest waves
  phase: f32, alpha: f32, chop: f32, idle: f32,  // of a whole period; ...
  gain: vec4f, keep: vec4f,                      // of each tile: the waves, and the white of the last frame
  layer: u32, former: u32, spare: vec2f,
  breaks: vec4f,                                 // of each tile: how far it draws together before it breaks
  whitens: vec4f,                                // and how fast it is white from there
}
@group(0) @binding(0) var<uniform> sea: Sea;
const SIZE = ${SIZE}u;
const TILES = vec3f(${SEA_TILES.join(', ')});
const CUTS = vec4f(${CUTS.map(k => k.toFixed(6)).join(', ')});
`;
const evolveWGSL = params + /* wgsl */`
@group(0) @binding(1) var<storage, read> dice: array<vec2f>;
@group(0) @binding(2) var<storage, read_write> data: array<vec2f>;
fn times(a: vec2f, b: vec2f) -> vec2f { return vec2f(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x); }
fn waveAt(k: vec2f, q: f32, w: f32) -> f32 {
  // JONSWAP over a fetch, spread about the wind after Donelan and Banner
  let r = w / sea.peak; let off = (r - 1.0) / select(0.09, 0.07, r <= 1.0);
  let level = sea.alpha * sea.gravity * sea.gravity * pow(w, -5.0) * exp(-1.25 * pow(r, -4.0)) * pow(3.3, exp(-0.5 * off * off));
  let narrow = select(select(pow(10.0, -0.4 + 0.8393 * exp(-0.567 * log(r * r))), 2.28 * pow(r, -1.3), r < 1.6), 2.61 * pow(r, 1.3), r < 0.95);
  let c = dot(k, sea.heading) / q; let turn = acos(clamp(c, -1.0, 1.0));
  let s = 1.0 / cosh(min(narrow * turn, 20.0));
  let spread = 0.5 * narrow / tanh(narrow * 3.14159265) * s * s * mix(0.18, 1.0, smoothstep(-0.5, 0.5, c));
  return level * spread * 0.5 * sea.gravity * (1.0 + 3.0 * q * q * ${TENSION}) / (w * q);
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let tile = id.z; let at = tile * SIZE * SIZE * ${FIELDS}u + id.y * SIZE + id.x; let part = SIZE * SIZE;
  let step_ = 6.283185307 / TILES[tile];
  let n = vec2f(vec2i(id.xy) - select(vec2i(0), vec2i(i32(SIZE)), id.xy >= vec2u(SIZE / 2u)));
  let k = n * step_; let q = length(k);
  if (q < CUTS[tile] || q >= CUTS[tile + 1u]) {
    for (var i = 0u; i < ${FIELDS}u; i++) { data[at + i * part] = vec2f(0.0); }
    return;
  }
  let w = sqrt(sea.gravity * q * (1.0 + q * q * ${TENSION}));
  let to = waveAt(k, q, w); let fro = waveAt(-k, q, w);
  let twin = (vec2u(SIZE) - id.xy) % vec2u(SIZE); let room = tile * part;
  let a = dice[room + id.y * SIZE + id.x] * 0.5 * step_ * sqrt(to);
  let b = dice[room + twin.y * SIZE + twin.x] * 0.5 * step_ * sqrt(fro);
  // whole turns in a period, so that a clock of any age will do
  let turn = 6.283185307 * fract(round(w * ${(PERIOD / TAU).toFixed(6)}) * sea.phase);
  let e = vec2f(cos(turn), sin(turn));
  let h = (times(a, vec2f(e.x, -e.y)) + times(vec2f(b.x, -b.y), e)) * sea.gain[tile];
  let ih = vec2f(-h.y, h.x); let u = k / q;
  let dx = ih * u.x; let dz = ih * u.y;                            // towards the crest
  let hx = ih * k.x; let hz = ih * k.y;
  let xx = -h * k.x * u.x; let zz = -h * k.y * u.y; let xz = -h * k.x * u.y;
  data[at] = vec2f(dx.x - dz.y, dx.y + dz.x);
  data[at + part] = vec2f(h.x - xz.y, h.y + xz.x);
  data[at + 2u * part] = vec2f(hx.x - hz.y, hx.y + hz.x);
  data[at + 3u * part] = vec2f(xx.x - zz.y, xx.y + zz.x);
}`;
// One line of one field to a group of 64: four rounds of 64 four-point transforms
const fourierWGSL = /* wgsl */`
override STRIDE: u32; override SKIP: u32;
@group(0) @binding(0) var<storage, read_write> data: array<vec2f>;
var<workgroup> a: array<vec2f, ${SIZE}>; var<workgroup> b: array<vec2f, ${SIZE}>;
fn times(x: vec2f, y: vec2f) -> vec2f { return vec2f(x.x * y.x - x.y * y.y, x.x * y.y + x.y * y.x); }
fn pass_(i: u32, p: u32, odd: bool) {
  let k = i & (p - 1u); let j = ((i - k) << 2u) + k; let t = 6.283185307 * f32(k) / f32(4u * p);
  var x: array<vec2f, 4>;
  for (var m = 0u; m < 4u; m++) { let from_ = i + m * ${SIZE / 4}u; let e = t * f32(m); x[m] = times(select(a[from_], b[from_], odd), vec2f(cos(e), sin(e))); }
  let v0 = x[0] + x[2]; let v1 = x[0] - x[2]; let v2 = x[1] + x[3]; let d = x[1] - x[3]; let v3 = vec2f(-d.y, d.x);
  let y0 = v0 + v2; let y1 = v1 + v3; let y2 = v0 - v2; let y3 = v1 - v3;
  if (odd) { a[j] = y0; a[j + p] = y1; a[j + 2u * p] = y2; a[j + 3u * p] = y3; }
  else { b[j] = y0; b[j + p] = y1; b[j + 2u * p] = y2; b[j + 3u * p] = y3; }
}
@compute @workgroup_size(64) fn main(@builtin(workgroup_id) id: vec3u, @builtin(local_invocation_index) i: u32) {
  let base = id.y * ${SIZE * SIZE}u + id.x * SKIP;
  for (var m = 0u; m < 4u; m++) { let n = i + m * 64u; a[n] = data[base + n * STRIDE]; }
  workgroupBarrier(); pass_(i, 1u, false);
  workgroupBarrier(); pass_(i, 4u, true);
  workgroupBarrier(); pass_(i, 16u, false);
  workgroupBarrier(); pass_(i, 64u, true);
  workgroupBarrier();
  for (var m = 0u; m < 4u; m++) { let n = i + m * 64u; data[base + n * STRIDE] = a[n]; }
}`;
const settleWGSL = params + /* wgsl */`
@group(0) @binding(1) var<storage, read> data: array<vec2f>;
@group(0) @binding(2) var before: texture_2d_array<f32>;
@group(0) @binding(3) var moves: texture_storage_2d_array<${FORMAT}, write>;
@group(0) @binding(4) var slopes: texture_storage_2d_array<${FORMAT}, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let part = SIZE * SIZE; let at = id.z * part * ${FIELDS}u + id.y * SIZE + id.x;
  let f0 = data[at]; let f1 = data[at + part]; let f2 = data[at + 2u * part]; let f3 = data[at + 3u * part];
  let xx = 1.0 + sea.chop * f3.x; let zz = 1.0 + sea.chop * f3.y; let xz = sea.chop * f1.y;
  let drawn = xx * zz - xz * xz;
  let lean = vec2f(f2.x * zz - f2.y * xz, f2.y * xx - f2.x * xz) / max(drawn, 0.22);
  // White water spreads a little as it dies
  let p = vec2i(id.xy); let edge = i32(SIZE) - 1; let e = vec2i(1, 0); let layer = i32(id.z);
  var old = 0.5 * textureLoad(before, p, layer, 0).w;
  old += 0.125 * (textureLoad(before, (p + e) & vec2i(edge), layer, 0).w + textureLoad(before, (p - e) & vec2i(edge), layer, 0).w
    + textureLoad(before, (p + e.yx) & vec2i(edge), layer, 0).w + textureLoad(before, (p - e.yx) & vec2i(edge), layer, 0).w);
  let white = clamp(max(old * sea.keep[id.z], (sea.breaks[id.z] - drawn) * sea.whitens[id.z]), 0.0, 1.0);
  textureStore(moves, id.xy, id.z, vec4f(sea.chop * f0.x, f1.x, sea.chop * f0.y, drawn));
  textureStore(slopes, id.xy, id.z, vec4f(lean, dot(lean, lean), white));
}`;
const mipWGSL = /* wgsl */`
@group(0) @binding(0) var from_: texture_2d_array<f32>;
@group(0) @binding(1) var into: texture_storage_2d_array<${FORMAT}, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= textureDimensions(into))) { return; }
  let p = vec2i(id.xy) * 2; let l = i32(id.z);
  textureStore(into, id.xy, id.z, 0.25 * (textureLoad(from_, p, l, 0) + textureLoad(from_, p + vec2i(1, 0), l, 0)
    + textureLoad(from_, p + vec2i(0, 1), l, 0) + textureLoad(from_, p + vec2i(1, 1), l, 0)));
}`;
// How high the water stands at places a step and a half apart: what is over a
// place has come from beside it, and so it is looked for.
const probeWGSL = /* wgsl */`
struct Probe { at: array<vec4f, 2>, layer: vec4u }
@group(0) @binding(0) var<uniform> probe: Probe;
@group(0) @binding(1) var moves: texture_2d_array<f32>;
@group(0) @binding(2) var tiled: sampler;
@group(0) @binding(3) var<storage, read_write> found: array<vec2f>;
fn moved(q: vec2f, i: u32) -> vec3f { let r = probe.at[i]; return textureSampleLevel(moves, tiled, q * r.z + r.xy, i32(probe.layer.x + i), 0.0).xyz; }
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = (vec2f(id.xy) - ${((PROBES - 1) / 2).toFixed(1)}) * ${PROBE_STEP.toFixed(2)};
  var q = p;
  for (var i = 0; i < 4; i++) { q = p - moved(q, 0u).xz - moved(q, 1u).xz; }
  found[id.y * ${PROBES}u + id.x] = vec2f(moved(q, 0u).y, moved(q, 1u).y);
}`;

const PROGRAMS = {
  evolve: { code: evolveWGSL }, rows: { code: fourierWGSL, constants: { STRIDE: 1, SKIP: SIZE } }, columns: { code: fourierWGSL, constants: { STRIDE: SIZE, SKIP: 1 } },
  settle: { code: settleWGSL }, mip: { code: mipWGSL }, probe: { code: probeWGSL },
};
const seas = new WeakMap();

/** The one sea of a device: only the water the eye is over has any use for it. */
export function seaWaves(device) {
  let sea = seas.get(device);
  if (!sea) seas.set(device, sea = new SeaWaves(device));
  return sea;
}
export const prewarmSeaWaves = (device) => seaWaves(device).ready;

const _up = new THREE.Vector3(), _foot = new THREE.Vector3(), _step = new THREE.Vector3(), _wind = new THREE.Vector3(), _to = new THREE.Vector3();
const wrap = (x) => x - Math.floor(x);

// Share of the mean square slope and of the height that each tile carries, from
// the same spectrum the shader has
export function seaState(wind, gravity, shares = {}) {
  const u = Math.max(1.5, wind);
  const peak = 22 * Math.cbrt(gravity * gravity / (u * FETCH));
  const alpha = 0.076 * (u * u / (FETCH * gravity)) ** 0.22;
  const slope = shares.slope ??= [0, 0, 0], height = shares.height ??= [0, 0, 0];
  for (let i = 0; i < CASCADES; i++) {
    let s = 0, h = 0; const steps = 48, lo = Math.log(CUTS[i]), dl = (Math.log(CUTS[i + 1]) - lo) / steps;
    for (let j = 0; j < steps; j++) {
      const k = Math.exp(lo + (j + 0.5) * dl), w = Math.sqrt(gravity * k * (1 + k * k * TENSION)), r = w / peak;
      const off = (r - 1) / (r <= 1 ? 0.07 : 0.09);
      const level = alpha * gravity * gravity * w ** -5 * Math.exp(-1.25 * r ** -4) * 3.3 ** Math.exp(-0.5 * off * off)
        * 0.5 * gravity * (1 + 3 * k * k * TENSION) / w * 0.86 * k * dl;   // (0.86: what the lee side is spared)
      h += level; s += level * k * k;
    }
    slope[i] = s; height[i] = h;
  }
  return Object.assign(shares, { peak, alpha });
}

export class SeaWaves {
  constructor(device) {
    this.device = device; this.pipes = null; this.failed = null;
    this.ready = Promise.all(Object.entries(PROGRAMS).map(async ([name, { code, constants }]) => [name, await device.createComputePipelineAsync({
      label: 'sea ' + name, layout: 'auto', compute: { module: device.createShaderModule({ label: 'sea ' + name, code }), entryPoint: 'main', constants } })]))
      .then(pipes => { this.pipes = Object.fromEntries(pipes); }, error => { this.failed = error; console.warn('no wind sea', error); });
    this.layer = 0; this.time = null; this.planet = null;
    this.along = new THREE.Vector3(); this.across = new THREE.Vector3(); this.foot = new THREE.Vector3();
    this.phase = SEA_TILES.map(() => [0, 0]);
    this.shares = {}; this.calm = [0, 0, 0]; this.rough = [0, 0, 0]; this.gain = [1, 1, 1];
    this.wind = 0; this.strength = 0; this.heading = null; this.shore = new THREE.Vector4(0, 0, 0, 0);
    this.focus = new THREE.Vector3(); this.asked = 0; this.still = null; this.reads = [];
    this.data = new ArrayBuffer(112); this.floats = new Float32Array(this.data); this.words = new Uint32Array(this.data);
    const texture = () => ({ isCloudVolume: true, texture: null, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping,
      magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: 1 });
    this.moves = texture(); this.slopes = { ...texture(), anisotropy: 12 };
  }

  #allocate() {
    const { device, pipes } = this, T = GPUTextureUsage, B = GPUBufferUsage;
    const rng = makeRng('sea:waves:v1'), dice = new Float32Array(CASCADES * SIZE * SIZE * 2);
    for (let i = 0; i < dice.length; i += 2) {
      const r = Math.sqrt(-2 * Math.log(1 - rng())), a = TAU * rng();
      dice[i] = r * Math.cos(a); dice[i + 1] = r * Math.sin(a);
    }
    const buffer = (label, size, usage) => device.createBuffer({ label, size, usage });
    this.dice = buffer('sea dice', dice.byteLength, B.STORAGE | B.COPY_DST); device.queue.writeBuffer(this.dice, 0, dice);
    this.params = buffer('sea', this.data.byteLength, B.UNIFORM | B.COPY_DST);
    this.field = buffer('sea waves', CASCADES * FIELDS * SIZE * SIZE * 8, B.STORAGE);
    this.found = buffer('sea heights', PROBES * PROBES * 8, B.STORAGE | B.COPY_SRC);
    this.probe = buffer('sea probe', 48, B.UNIFORM | B.COPY_DST);
    for (const name of ['moves', 'slopes']) this[name].texture = device.createTexture({ label: 'sea ' + name, size: [SIZE, SIZE, 2 * CASCADES],
      mipLevelCount: MIPS, format: FORMAT, usage: T.STORAGE_BINDING | T.TEXTURE_BINDING });
    const view = (name, set, baseMipLevel) => this[name].texture.createView({ dimension: '2d-array', baseArrayLayer: set * CASCADES, arrayLayerCount: CASCADES, baseMipLevel, mipLevelCount: 1 });
    const group = (pipe, ...resources) => device.createBindGroup({ layout: pipes[pipe].getBindGroupLayout(0), entries: resources.map((r, binding) => ({ binding, resource: r instanceof GPUBuffer ? { buffer: r } : r })) });
    this.groups = { evolve: group('evolve', this.params, this.dice, this.field), rows: group('rows', this.field), columns: group('columns', this.field),
      settle: [0, 1].map(set => group('settle', this.params, this.field, view('slopes', 1 - set, 0), view('moves', set, 0), view('slopes', set, 0))),
      mips: [0, 1].map(set => ['moves', 'slopes'].flatMap(name => Array.from({ length: MIPS - 1 }, (_, i) => ({ group: group('mip', view(name, set, i), view(name, set, i + 1)), size: Math.ceil((SIZE >> i + 1) / 8) })))),
      probe: group('probe', this.probe, this.moves.texture.createView({ dimension: '2d-array' }),
        device.createSampler({ addressModeU: 'repeat', addressModeV: 'repeat', magFilter: 'linear', minFilter: 'linear' }), this.found) };
  }

  /** Bring the axes and the tiles along to where the eye is now (planet-local metres). */
  #follow(planet, eye) {
    _up.copy(eye).normalize(); _foot.copy(_up).multiplyScalar(planet.seaRadius);
    if (this.planet !== planet || this.foot.distanceToSquared(_foot) > 4e10) {
      this.planet = planet; this.still = null; this.heading = null;
      this.along.crossVectors(Math.abs(_up.y) < 0.92 ? _step.set(0, 1, 0) : _step.set(1, 0, 0), _up).normalize();
      this.across.crossVectors(this.along, _up).normalize();
      SEA_TILES.forEach((size, i) => { this.phase[i] = [wrap(_foot.dot(this.along) / size), wrap(_foot.dot(this.across) / size)]; });
    } else {
      _step.subVectors(_foot, this.foot);
      this.along.addScaledVector(_up, -this.along.dot(_up)).normalize();
      this.across.crossVectors(this.along, _up).normalize();
      const x = _step.dot(this.along), y = _step.dot(this.across);
      SEA_TILES.forEach((size, i) => { const p = this.phase[i]; p[0] = wrap(p[0] + x / size); p[1] = wrap(p[1] + y / size); });
    }
    this.foot.copy(_foot);
  }

  // The wind sea runs with the longest swell, and turns in towards a shore
  #steer(field, dt) {
    _wind.set(0, 0, 0);
    for (const { axis, weight } of field.modes.slice(0, 4)) { _to.fromArray(axis); _wind.addScaledVector(_to, weight * (_to.dot(_wind) < 0 ? -1 : 1)); }
    let x = _wind.dot(this.along), y = _wind.dot(this.across), l = Math.hypot(x, y) || 1; x /= l; y /= l;
    const near = this.shore.w;
    if (near > 0) { x += (this.shore.dot(_to4.set(this.along.x, this.along.y, this.along.z, 0)) - x) * near; y += (this.shore.dot(_to4.set(this.across.x, this.across.y, this.across.z, 0)) - y) * near; }
    const angle = Math.atan2(y, x);
    if (this.heading === null) this.heading = angle;
    else { const d = Math.atan2(Math.sin(angle - this.heading), Math.cos(angle - this.heading)); this.heading += d * Math.min(1, dt * 0.25); }
  }

  /** A shore near by: which way it lies (planet-local) and how much the waves mind it, 0 to 1. */
  leaning(toward, weight) { this.shore.set(toward.x, toward.y, toward.z, weight); }

  /** One frame of it. Returns whether there is a sea to draw. */
  step({ planet, eye, seconds, wind, field, mss }) {
    if (!this.pipes) return false;
    if (!this.params) this.#allocate();
    const fresh = this.planet !== planet;
    this.#follow(planet, eye);
    if (!fresh && seconds === this.time) return true;
    const dt = fresh || this.time === null ? 0 : Math.min(0.1, Math.abs(seconds - this.time)); this.time = seconds;
    const g = planet.gravity || 9.81;
    this.wind = fresh || !this.wind ? wind : this.wind + (wind - this.wind) * Math.min(1, dt * 0.2);
    this.#steer(field, dt);
    const s = seaState(this.wind, g, this.shares);
    // The slopes come out as Cox and Munk measured them, as they do further off
    const wanted = Math.max(0.2, (mss * 0.86 - s.slope[0]) / (s.slope[1] + s.slope[2]));
    const lift = Math.min(1.7, Math.sqrt(wanted));
    this.gain = [1, 0.4 + 0.6 * lift, lift];
    for (let i = 0; i < CASCADES; i++) { this.rough[i] = s.slope[i] * this.gain[i] ** 2; this.calm[i] = 4 * Math.sqrt(s.height[i]) * this.gain[i]; }
    this.layer = this.layer ? 0 : CASCADES;
    const set = this.layer / CASCADES, f = this.floats, w = this.words;
    f.set([Math.cos(this.heading), Math.sin(this.heading), g, s.peak, wrap(seconds / PERIOD), s.alpha, CHOP, 0, ...this.gain, 0,
      Math.exp(-dt / 3.6), Math.exp(-dt / 1.5), Math.exp(-dt / 0.5), 0]);
    // As much of the sea is white as Monahan counted at that wind. What breaks now is a
    // quarter of it, the rest is dying, and it is the high waves that break.
    const share = Math.min(0.06, 3.84e-6 * this.wind ** 3.41) * 0.25;
    for (let i = 0; i < CASCADES; i++) {
      const spread = CHOP * Math.sqrt(this.rough[i]);
      f[20 + i] = 1 - spread * rarity(Math.max(1e-9, share * [1, 0.45, 0.12][i])); f[24 + i] = 1.5 / Math.max(spread, 0.02);
    }
    w[16] = this.layer; w[17] = CASCADES - this.layer;
    const { device, pipes, groups } = this;
    device.queue.writeBuffer(this.params, 0, this.data);
    const encoder = device.createCommandEncoder({ label: 'sea waves' }), pass = encoder.beginComputePass({ label: 'sea waves' });
    const run = (name, group, x, y, z) => { pass.setPipeline(pipes[name]); pass.setBindGroup(0, group); pass.dispatchWorkgroups(x, y, z); };
    run('evolve', groups.evolve, SIZE / 8, SIZE / 8, CASCADES);
    run('rows', groups.rows, SIZE, CASCADES * FIELDS, 1); run('columns', groups.columns, SIZE, CASCADES * FIELDS, 1);
    run('settle', groups.settle[set], SIZE / 8, SIZE / 8, CASCADES);
    for (const { group, size } of groups.mips[set]) run('mip', group, size, size, CASCADES);
    const read = this.asked ? this.#probes(run) : null;
    pass.end();
    if (read) encoder.copyBufferToBuffer(this.found, 0, read.buffer, 0, read.buffer.size);
    device.queue.submit([encoder.finish()]);
    if (read) read.buffer.mapAsync(GPUMapMode.READ).then(() => {
      const heights = new Float32Array(read.buffer.getMappedRange().slice(0)); read.buffer.unmap(); read.busy = false;
      if (read.planet === this.planet) this.still = { heights, at: read.at, along: read.along, across: read.across, planet: read.planet };
    }, () => { read.busy = false; });
    return true;
  }

  #probes(run) {
    const at = this.focus.clone().multiplyScalar(1 / this.asked); this.asked = 0; this.focus.set(0, 0, 0);
    let read = this.reads.find(r => !r.busy);
    if (!read) {
      if (this.reads.length > 3) return null;
      this.reads.push(read = { buffer: this.device.createBuffer({ label: 'sea heights read', size: PROBES * PROBES * 8, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }) });
    }
    at.setLength(this.planet.seaRadius);
    Object.assign(read, { busy: true, at, along: this.along.clone(), across: this.across.clone(), planet: this.planet });
    const data = new ArrayBuffer(48), f = new Float32Array(data); _step.subVectors(at, this.foot);
    const x = _step.dot(this.along), y = _step.dot(this.across);
    for (let i = 0; i < 2; i++) f.set([wrap(this.phase[i][0] + x / SEA_TILES[i]), wrap(this.phase[i][1] + y / SEA_TILES[i]), 1 / SEA_TILES[i], 0], i * 4);
    new Uint32Array(data)[8] = this.layer; this.device.queue.writeBuffer(this.probe, 0, data);
    run('probe', this.groups.probe, PROBES / 8, PROBES / 8, 1);
    return read;
  }

  /** How far the wind sea lifts the water at a place, as it was two frames ago. */
  heightAt(planet, local, depth) {
    if (planet !== this.planet || !this.strength) return 0;
    this.focus.add(_to.copy(local).setLength(planet.seaRadius)); this.asked++;
    const s = this.still; if (!s) return 0;
    _step.subVectors(_to, s.at);
    const x = _step.dot(s.along) / PROBE_STEP + (PROBES - 1) / 2, y = _step.dot(s.across) / PROBE_STEP + (PROBES - 1) / 2;
    const rim = Math.min(x, y, PROBES - 1 - x, PROBES - 1 - y); if (!(rim > 0)) return 0;
    const i = Math.min(PROBES - 2, Math.floor(x)), j = Math.min(PROBES - 2, Math.floor(y)), u = x - i, v = y - j;
    const read = (c) => { const h = (a, b) => s.heights[((j + b) * PROBES + i + a) * 2 + c];
      return (h(0, 0) * (1 - u) + h(1, 0) * u) * (1 - v) + (h(0, 1) * (1 - u) + h(1, 1) * u) * v; };
    return (read(0) * seaCalm(depth, this.calm[0]) + read(1) * seaCalm(depth, this.calm[1])) * this.strength * Math.min(1, rim / 4);
  }
}
const _to4 = new THREE.Vector4();
/** What the bed leaves of waves so many metres high: none stands higher than some half of its water. */
export const seaCalm = (depth, height) => Math.min(1, Math.max(0, depth) * 0.55 / Math.max(height, 0.02));
