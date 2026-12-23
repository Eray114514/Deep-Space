// How much of the sky the lie of the land leaves to each place.
//
// Hollows within an arm's reach are found on the screen (gtao). A gully, the
// foot of a cliff or the floor of a valley is not: what stands over it is tens of
// metres to kilometres away and mostly out of view. So the land about the eye is
// drawn from straight above, the way the sun's shadow maps draw it, into three
// maps, each some five times as wide as the one before. From these comes, for
// every spot on them, how high the land rises in eight directions, and a pixel
// asks the finest map it lies on how much of its sky that leaves (LAND_SKY_WGSL,
// read by the atmosphere pass).
//
// The ground hardly changes, so neither do the maps. One is drawn again once the
// eye has gone a way or finer ground has come in, one step of the work a frame,
// on a spare that takes the place of the old one when all of it is done.
//
// The heights themselves are kept too, for the mist that lies on them
// (ground-mist-pass.js).
import * as THREE from 'three';

const SIZE = 512, DRAWN = 1024, AZIMUTHS = 8, STEPS = 13;
const LEVELS = [420, 2300, 12000];   // metres from the middle of a map to its side
const FORMAT = 'rgba16float';

const heightWGSL = /* wgsl */`
struct Map { near: f32, span: f32, stand: f32, width: f32, curve: f32 }   // of the camera, in metres; 1 / 2R
@group(0) @binding(0) var<uniform> map: Map;
@group(0) @binding(1) var drawn: texture_depth_2d;
@group(0) @binding(2) var into: texture_storage_2d<${FORMAT}, write>;
// Two parts, so that sixteen bits hold metres and kilometres alike
fn parts(h: f32) -> vec4f { let whole = floor(h / 32.0) * 32.0; return vec4f(whole, h - whole, whole, h - whole); }
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = vec2i(textureDimensions(into));
  if (any(vec2i(id.xy) >= size)) { return; }
  var sum = 0.0; var n = 0.0;
  for (var i = 0; i < 4; i++) {
    let d = textureLoad(drawn, vec2i(id.xy) * 2 + vec2i(i & 1, i >> 1), 0);
    if (d < 1.0) { sum += map.stand - map.near - d * map.span; n += 1.0; }
  }
  // Over the round of the world, not over the flat of the map. (Where nothing is
  // drawn yet the land goes on level.)
  let off = ((vec2f(id.xy) + 0.5) / vec2f(size) - 0.5) * map.width;
  textureStore(into, vec2i(id.xy), parts(select(0.0, sum / max(n, 1.0) + dot(off, off) * map.curve, n > 0.0)));
}`;
const mipWGSL = /* wgsl */`
@group(0) @binding(0) var source: texture_2d<f32>;
@group(0) @binding(1) var into: texture_storage_2d<${FORMAT}, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(vec2i(id.xy) >= vec2i(textureDimensions(into)))) { return; }
  var mean = 0.0; var peak = -1e9; var level = 0.0;
  for (var i = 0; i < 4; i++) {
    let t = textureLoad(source, vec2i(id.xy) * 2 + vec2i(i & 1, i >> 1), 0);
    mean += 0.25 * (t.x + t.y); peak = max(peak, t.x + t.y); level += 0.25 * (t.z + t.w);
  }
  // (it is the crest of a ridge that hides the sky)
  let h = mix(mean, peak, 0.35);
  let whole = floor(vec2f(h, level) / 32.0) * 32.0;
  textureStore(into, vec2i(id.xy), vec4f(whole.x, h - whole.x, whole.y, level - whole.y));
}`;
const horizonWGSL = /* wgsl */`
struct Map {
  texel: f32, curve: f32, first: u32, wider: f32,   // metres; 1 / 2R; azimuth; 1 where a wider map lies about this one
  into: mat2x2f, shift: vec2f,                      // this map's uv to the wider one's
}
@group(0) @binding(0) var<uniform> map: Map;
@group(0) @binding(1) var heights: texture_2d<f32>;
@group(0) @binding(2) var linearSampler: sampler;
@group(0) @binding(3) var into: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(4) var wide: texture_2d<f32>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = vec2f(textureDimensions(into));
  if (any(vec2f(id.xy) >= size)) { return; }
  let uv = (vec2f(id.xy) + 0.5) / size;
  let own = textureLoad(heights, vec2i(id.xy), 0);
  let h = own.x + own.y;
  var rise = vec4f(0.0);
  for (var a = 0u; a < 4u; a++) {
    let turn = f32(map.first + a) * ${(2 * Math.PI / AZIMUTHS).toFixed(8)};
    let along = vec2f(cos(turn), sin(turn));
    var d = 1.5;   // texels, and each step half as far again as the one before
    for (var i = 0; i < ${STEPS}; i++) {
      let at = uv + along * d / size;
      if (any(at < vec2f(0.0)) || any(at > vec2f(1.0))) { break; }
      let there = textureSampleLevel(heights, linearSampler, at, log2(max(1.0, d * 0.42)));
      let far = d * map.texel;
      rise[a] = max(rise[a], (there.x + there.y - h) / far - far * map.curve);
      d *= 1.5;
    }
  }
  var angle = atan(rise) * ${(2 / Math.PI).toFixed(8)};
  if (map.wider > 0.0) {
    angle = max(angle, textureSampleLevel(wide, linearSampler, map.into * uv + map.shift, 0.0));
  }
  textureStore(into, vec2i(id.xy), angle);
}`;

const _axis = new THREE.Vector3(), _at = new THREE.Vector3(), _m = new THREE.Matrix4();

export const landSkyLayout = [
  ['uLandSkyU', 'array<vec4f, 3>'], ['uLandSkyV', 'array<vec4f, 3>'],   // view space to each map's uv
  ['uLandSkyLayer', 'vec3f'], ['uLandSky', 'f32'],
];
export const landSkyUniforms = () => ({
  tLandSky: { value: null }, uLandSky: { value: 0 }, uLandSkyLayer: { value: [-1, -1, -1] },
  uLandSkyU: { value: LEVELS.map(() => new THREE.Vector4()) }, uLandSkyV: { value: LEVELS.map(() => new THREE.Vector4()) },
});

// The heights of the same maps, half as fine: uv from view space, metres up the
// zenith from view space, and how wide each map is.
export const landHeightUniforms = () => ({
  tLand: { value: null }, uLandLayer: { value: [-1, -1, -1] }, uLandWidth: { value: LEVELS.map(range => 2 * range) }, uLandCurve: { value: 0 },
  uLandU: { value: LEVELS.map(() => new THREE.Vector4()) }, uLandV: { value: LEVELS.map(() => new THREE.Vector4()) },
  uLandH: { value: LEVELS.map(() => new THREE.Vector4()) },
});

// Asks for tLandSky, sLandSky and the uniforms above in U.
export const LAND_SKY_WGSL = /* wgsl */`
// Of the light a surface has from an open sky, what comes in between the horizon
// h and the zenith, in four directions: a of its normal is up, b is that way.
fn skyWedge(a: f32, b: vec4f, h: vec4f) -> vec4f {
  let low = max(h, atan2(-b, vec4f(max(a, 1e-3))));   // (below that it faces away)
  let c = cos(low);
  return max(vec4f(0.0), 0.5 * a * c * c + 0.5 * b * (1.5707963 - low - sin(low) * c));
}
// The share of its sky the land leaves to a surface (x), and how much light, in
// parts of what lit ground gives, comes to it from the land that hides the rest (y).
fn landSky(p: vec3f, n: vec3f, sun: vec3f) -> vec2f {
  var left = 1.0;
  var h0 = vec4f(0.0);
  var h1 = vec4f(0.0);
  var first = -1;
  for (var i = 0; i < 3; i++) {
    if (U.uLandSkyLayer[i] < 0.0) { continue; }
    if (first < 0) { first = i; }
    let uv = vec2f(dot(U.uLandSkyU[i], vec4f(p, 1.0)), dot(U.uLandSkyV[i], vec4f(p, 1.0)));
    let rim = abs(uv * 2.0 - 1.0);
    let w = left * (1.0 - smoothstep(0.8, 0.98, max(rim.x, rim.y)));
    if (w <= 0.0) { continue; }
    h0 += w * textureSampleLevel(tLandSky, sLandSky, uv, i32(U.uLandSkyLayer[i]), 0.0);
    h1 += w * textureSampleLevel(tLandSky, sLandSky, uv, i32(U.uLandSkyLayer[i]) + 1, 0.0);
    left -= w;
    if (left < 0.01) { break; }
  }
  if (first < 0) { return vec2f(1.0, 0.0); }
  let east = normalize(U.uLandSkyU[first].xyz);
  let south = normalize(U.uLandSkyV[first].xyz);
  let a = max(0.0, dot(n, normalize(cross(south, east))));
  let round0 = vec4f(1.0, 0.70710678, 0.0, -0.70710678);
  let round1 = vec4f(0.0, 0.70710678, 1.0, 0.70710678);
  let b = dot(n, east) * round0 + dot(n, south) * round1;
  let none = vec4f(0.0);
  let open0 = skyWedge(a, b, none);
  let open1 = skyWedge(a, -b, none);
  let lost0 = open0 - skyWedge(a, b, h0 * 1.5707963);
  let lost1 = open1 - skyWedge(a, -b, h1 * 1.5707963);
  let all = max(1e-4, dot(open0 + open1, vec4f(1.0)));
  // Land that faces the sun shines back, land that stands before it is dark.
  let s = dot(sun, east) * round0 + dot(sun, south) * round1;
  let lit = dot(lost0, 0.35 + 1.1 * max(-s, none)) + dot(lost1, 0.35 + 1.1 * max(s, none));
  return vec2f(1.0 - dot(lost0 + lost1, vec4f(1.0)) / all, lit / all);
}
`;

const PROGRAMS = { heights: ['land heights', heightWGSL], mip: ['land height mips', mipWGSL], horizons: ['land horizons', horizonWGSL] };
const compiled = new WeakMap();
const describe = (device, [label, code]) => ({ label, layout: 'auto', compute: { module: device.createShaderModule({ label, code }), entryPoint: 'main' } });

/** Compile ahead, while the game loads. Otherwise the first fall towards a world stops for it. */
export async function prewarmLandSky(device) {
  if (compiled.has(device)) return;
  const pipes = {};
  await Promise.all(Object.entries(PROGRAMS).map(async ([name, program]) => {
    pipes[name] = await device.createComputePipelineAsync(describe(device, program));
  }));
  compiled.set(device, pipes);
}

export class LandSky {
  /** slice(): a new shadow slice (world-shadow.js), which knows how to gather and place the land */
  constructor(device, slice) {
    this.device = device;
    this.levels = LEVELS.map((range, index) => ({ range, index, maps: [0, 1].map(i => ({ slice: slice(), layer: 4 * index + 2 * i })), shown: null }));
    this.zenith = { matrixWorld: new THREE.Matrix4(), target: { matrixWorld: new THREE.Matrix4() } };
    this.job = null;
    this.frame = 0;
  }

  #allocate() {
    if (this.drawn) return;
    const { device } = this, T = GPUTextureUsage;
    this.drawn = device.createTexture({ label: 'land from above', size: [DRAWN, DRAWN], format: 'depth32float', usage: T.RENDER_ATTACHMENT | T.TEXTURE_BINDING });
    this.drawnView = this.drawn.createView();
    const mips = Math.log2(SIZE) - 1;
    this.heights = device.createTexture({ label: 'land heights', size: [SIZE, SIZE], mipLevelCount: mips, format: FORMAT, usage: T.STORAGE_BINDING | T.TEXTURE_BINDING | T.COPY_SRC });
    this.mips = Array.from({ length: mips }, (_, baseMipLevel) => this.heights.createView({ baseMipLevel, mipLevelCount: 1 }));
    this.heightView = this.heights.createView();
    this.ground = device.createTexture({ label: 'land heights kept', size: [SIZE / 2, SIZE / 2, 2 * LEVELS.length], mipLevelCount: mips - 1, format: FORMAT,
      usage: T.COPY_DST | T.TEXTURE_BINDING });
    this.groundView = this.ground.createView({ dimension: '2d-array' });
    this.horizons = device.createTexture({ label: 'land horizons', size: [SIZE, SIZE, 4 * LEVELS.length], format: 'rgba8unorm', usage: T.STORAGE_BINDING | T.TEXTURE_BINDING });
    this.layers = Array.from({ length: 4 * LEVELS.length }, (_, baseArrayLayer) => this.horizons.createView({ dimension: '2d', baseArrayLayer, arrayLayerCount: 1 }));
    this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' });
    this.eye = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.map = [0, 1].map(() => device.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
    this.pipes = compiled.get(device)
      ?? Object.fromEntries(Object.entries(PROGRAMS).map(([name, program]) => [name, device.createComputePipeline(describe(device, program))]));
  }

  #run(encoder, pipeline, entries, size) {
    const pass = encoder.beginComputePass({ label: pipeline.label });
    pass.setPipeline(pipeline);
    pass.setBindGroup(0, this.device.createBindGroup({ layout: pipeline.getBindGroupLayout(0),
      entries: entries.map((resource, binding) => ({ binding, resource })) }));
    pass.dispatchWorkgroups(Math.ceil(size / 8), Math.ceil(size / 8));
    pass.end();
  }

  // The next map to draw: the widest first, for the others lean on it.
  #due(context, moved) {
    for (let i = this.levels.length - 1; i >= 0; i--) {
      const level = this.levels[i], map = level.shown;
      if (!map || map.slice.body !== context.body) return level;
      if (moved(map.slice) > level.range * 0.06) return level;
      if (this.frame > map.drawnAt + 45 && map.slice.terrainChanged()) return level;
    }
    return null;
  }

  /** One step of the work. render(slice, target, candidates) draws a shadow slice. */
  update(context, candidates, render) {
    this.#allocate();
    this.frame++;
    const { body, origin } = context;
    if (this.body !== body) { this.body = body; this.job = null; for (const level of this.levels) level.shown = null; }
    body.worldPositionToLocal(origin, _at);
    this.job ??= (level => level && { level, map: level.maps.find(m => m !== level.shown), step: 0 })(
      this.#due(context, slice => slice.originLocal.distanceTo(_at)));
    if (!this.job) return;
    const { level, map } = this.job, { slice } = map, { device } = this;
    const encoder = device.createCommandEncoder({ label: 'land sky' });
    if (this.job.step === 0) {
      _axis.subVectors(origin, body.posUniv).normalize();
      this.zenith.matrixWorld.makeTranslation(_axis.x, _axis.y, _axis.z);
      slice.terrainOnly = slice.outer = true;
      slice.treeReach = 0;
      slice.prepare(context, this.zenith, level.range / 1.07, DRAWN, true);
      render(slice, this.drawnView, candidates);
      if (slice.incomplete || !slice.casters.length) { this.job = null; return; }
      const { near, far, position } = slice.camera;
      map.radius = body.R;
      map.ground = (position.length() - near) / (far - near);
      device.queue.writeBuffer(this.eye, 0, new Float32Array([near, far - near, position.length(), 2 * level.range, 0.5 / body.R]));
      const { heights, mip } = this.pipes;
      this.#run(encoder, heights, [{ buffer: this.eye }, this.drawnView, this.mips[0]], SIZE);
      for (let i = 1; i < this.mips.length; i++) {
        this.#run(encoder, mip, [this.mips[i - 1], this.mips[i]], SIZE >> i);
        encoder.copyTextureToTexture({ texture: this.heights, mipLevel: i },
          { texture: this.ground, mipLevel: i - 1, origin: [0, 0, map.layer / 2] }, [SIZE >> i, SIZE >> i]);
      }
    } else {
      const half = this.job.step - 1, texel = 2 * level.range / SIZE, wider = this.levels[level.index + 1]?.shown ?? null;
      const data = new Float32Array(12), words = new Uint32Array(data.buffer);
      data.set([texel, 0.5 / map.radius, 0, wider ? 1 : 0]); words[2] = 4 * half;
      if (wider) this.#into(map, wider, data);
      device.queue.writeBuffer(this.map[half], 0, data);
      this.#run(encoder, this.pipes.horizons, [{ buffer: this.map[half] }, this.heightView, this.sampler,
        this.layers[map.layer + half], this.layers[(wider?.layer ?? (map.layer ^ 2)) + half]], SIZE);
    }
    device.queue.submit([encoder.finish()]);
    if (++this.job.step > 2) {
      level.shown = map;
      map.drawnAt = this.frame;
      this.job = null;
    }
  }

  // One map's uv to another's. They were drawn from places a little apart, and
  // looking down at a slightly different slant.
  #into(from, to, data) {
    _m.copy(from.slice.sampleMatrix).invert().premultiply(to.slice.sampleMatrix);
    const e = _m.elements, u = e[12] + e[8] * from.ground, v = e[13] + e[9] * from.ground;
    data.set([e[0], -e[1], -e[4], e[5], u + e[4], 1 - v - e[5]], 4);   // (v runs down a texture)
  }

  #knows(context) { return Boolean(context?.body) && context.body === this.body && Boolean(this.levels.at(-1).shown); }

  /** Fill in landHeightUniforms. False if there is no map of this land yet. */
  bindHeights(context, camera, u) {
    if (!this.#knows(context)) return false;
    u.tLand.value = this.groundView;
    u.uLandCurve.value = 0.5 / context.body.R;
    this.levels.forEach(({ shown }, i) => {
      u.uLandLayer.value[i] = shown ? shown.layer / 2 : -1;
      if (!shown) return;
      shown.slice.carry(context);
      const e = _m.multiplyMatrices(shown.slice.sampleMatrix, camera.matrixWorld).elements;
      const { near, far, position } = shown.slice.camera, span = far - near;
      u.uLandU.value[i].set(e[0], e[4], e[8], e[12]);
      u.uLandV.value[i].set(-e[1], -e[5], -e[9], 1 - e[13]);
      u.uLandH.value[i].set(-span * e[2], -span * e[6], -span * e[10], position.length() - near - span * e[14]);
    });
    return true;
  }

  /** Fill in what LAND_SKY_WGSL reads. False if there is no map of this land yet. */
  bind(context, camera, u) {
    if (!this.#knows(context)) return false;
    u.tLandSky.value = this.horizons;
    this.levels.forEach(({ shown }, i) => {
      u.uLandSkyLayer.value[i] = shown ? shown.layer : -1;
      if (!shown) return;
      shown.slice.carry(context);
      const e = _m.multiplyMatrices(shown.slice.sampleMatrix, camera.matrixWorld).elements;
      u.uLandSkyU.value[i].set(e[0], e[4], e[8], e[12]);
      u.uLandSkyV.value[i].set(-e[1], -e[5], -e[9], 1 - e[13]);
    });
    return true;
  }

  dispose() {
    for (const t of [this.drawn, this.heights, this.ground, this.horizons, this.eye, ...this.map ?? []]) t?.destroy();
  }
}
