// Which clouds a mountain keeps the sun from.
//
// Under a low sun a whole valley side lies in shadow, and the scraps of cloud before
// it with it. Lit as if there were no mountain they shone white out of a dark slope,
// cut off where they met it. The heights of the land about the eye are kept already
// (land-sky.js). From them comes, for each spot of their widest map, how high over it
// the shadow of what stands toward each star reaches; a cloud asks whether it is above.
import { landHeightUniforms } from '../../world/land-sky.js';

const CELLS = 128, HEAD = 64, WIDEST = 2;

const STRUCT = /* wgsl */`
struct HillShade {
  u: vec4f, v: vec4f,   // a place about the eye, in the planet's axes, to its spot on the map
  h: vec4f,             // and to its height, before the round of the world
  on: f32, curve: f32, width: f32, spare: f32,
  ceilings: array<vec2f>,
}`;

export const HILL_SHADE_WGSL = /* wgsl */`${STRUCT}
struct Cast { stars: array<vec4f, 2>, layer: f32, width: f32, curve: f32, spare: f32 }   // toward each: across the map, up by the metre
@group(0) @binding(0) var<uniform> sky: Cast;
@group(0) @binding(1) var land: texture_2d_array<f32>;
@group(0) @binding(2) var clampedSampler: sampler;
@group(0) @binding(3) var<storage, read_write> shade: HillShade;
const STEPS = 40;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (any(id.xy >= vec2u(${CELLS}u))) { return; }
  let uv = (vec2f(id.xy) + 0.5) / ${CELLS}.0;
  let texel = sky.width / f32(textureDimensions(land).x);
  var highest = vec2f(-1e6);
  for (var k = 0; k < 2; k++) {
    let star = sky.stars[k];
    if (star.w < 0.5) { continue; }
    // (the first step clears the slope the place itself lies on)
    var away = 160.0;
    for (var i = 0; i < STEPS; i++) {
      let at = uv + star.xy * (away / sky.width);
      if (any(at < vec2f(0.0)) || any(at > vec2f(1.0))) { break; }
      let there = textureSampleLevel(land, clampedSampler, at, i32(sky.layer), log2(max(1.0, 0.1 * away / texel))).xy;
      let off = (at - 0.5) * sky.width;
      highest[k] = max(highest[k], there.x + there.y - dot(off, off) * sky.curve - away * star.z);
      away *= 1.116;
    }
  }
  let own = (uv - 0.5) * sky.width;
  shade.ceilings[id.y * ${CELLS}u + id.x] = highest + dot(own, own) * sky.curve;
}`;

/** How much of each star gets to a place among the clouds past the land about the eye. */
export const hillSunWGSL = (binding) => /* wgsl */`${STRUCT}
@group(0) @binding(${binding}) var<storage, read> tHillShade: HillShade;
fn hillSun(p: vec3f) -> vec2f {
  if (tHillShade.on < 0.5) { return vec2f(1.0); }
  let rel = p - U.uCameraLocal;
  let uv = vec2f(dot(tHillShade.u.xyz, rel) + tHillShade.u.w, dot(tHillShade.v.xyz, rel) + tHillShade.v.w);
  let edge = max(abs(uv.x - 0.5), abs(uv.y - 0.5));
  if (edge >= 0.49) { return vec2f(1.0); }
  let off = (uv - 0.5) * tHillShade.width;
  let height = dot(tHillShade.h.xyz, rel) + tHillShade.h.w + dot(off, off) * tHillShade.curve;
  let at = clamp(uv * ${CELLS}.0 - 0.5, vec2f(0.0), vec2f(${CELLS - 1}.0 - 0.001));
  let i = vec2u(at); let f = at - floor(at); let k = i.y * ${CELLS}u + i.x;
  let ceiling = mix(mix(tHillShade.ceilings[k], tHillShade.ceilings[k + 1u], f.x),
    mix(tHillShade.ceilings[k + ${CELLS}u], tHillShade.ceilings[k + ${CELLS + 1}u], f.x), f.y);
  // (a cloud is hazy enough to be lit some way into the shadow's edge)
  let sun = smoothstep(ceiling - 30.0, ceiling + 170.0, vec2f(height));
  return mix(sun, vec2f(1.0), smoothstep(0.38, 0.48, edge));
}`;

export class HillShade {
  constructor(device) {
    this.device = device;
    this.land = landHeightUniforms();
    this.head = new Float32Array(HEAD / 4);
    this.cast = new Float32Array(12);
    this.buffer = device.createBuffer({ label: 'hill shade', size: HEAD + CELLS * CELLS * 8, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.asked = device.createBuffer({ label: 'hill shade stars', size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear' });
    const module = device.createShaderModule({ label: 'hill shade', code: HILL_SHADE_WGSL });
    device.createComputePipelineAsync({ label: 'hill shade', layout: 'auto', compute: { module, entryPoint: 'main' } })
      .then((pipeline) => { this.pipeline = pipeline; }, (error) => console.error('hill shade', error));
  }

  /**
   * shadow: the world's sun maps, turn: view to planet axes (rotation alone),
   * stars: [{ toward (planet axes), power }, …]. Leaves everything lit where the land is not known.
   */
  update(encoder, { shadow, planet, camera, turn, stars }) {
    const { land, head, cast, device } = this, context = shadow?.light?.shadow.cascades;
    const known = this.pipeline && planet && context?.active && context.body === planet
      && shadow.landSky?.bindHeights(context, camera, land) && land.uLandLayer.value[WIDEST] >= 0;
    if (!known) {
      if (head[12]) { head[12] = 0; device.queue.writeBuffer(this.buffer, 0, head); }
      this.map = null;
      return;
    }
    const rows = [land.uLandU, land.uLandV, land.uLandH].map((row) => row.value[WIDEST]), e = turn.elements, width = land.uLandWidth.value[WIDEST];
    rows.forEach(({ x, y, z, w }, i) => head.set([e[0] * x + e[4] * y + e[8] * z, e[1] * x + e[5] * y + e[9] * z, e[2] * x + e[6] * y + e[10] * z, w], 4 * i));
    head.set([1, land.uLandCurve.value, width, 0], 12);
    device.queue.writeBuffer(this.buffer, 0, head);
    stars.forEach(({ toward, power }, k) => {
      const along = (i) => head[4 * i] * toward.x + head[4 * i + 1] * toward.y + head[4 * i + 2] * toward.z;
      const u = along(0), v = along(1), level = Math.hypot(u, v) || 1e-9, rise = along(2);
      cast.set([u / level, v / level, rise / Math.max(1e-3, level * width), power > 1e-3 ? 1 : 0], 4 * k);
    });
    cast.set([land.uLandLayer.value[WIDEST], width, land.uLandCurve.value, 0], 8);
    // The land stays and a star is slow: cast again when either has moved.
    const map = shadow.landSky.levels[WIDEST].shown;
    if (this.map === map && this.drawnAt === map.drawnAt && this.last.every((x, i) => Math.abs(x - cast[i]) < 0.0012)) return;
    this.map = map; this.drawnAt = map.drawnAt; this.last = cast.slice();
    device.queue.writeBuffer(this.asked, 0, cast);
    const pass = encoder.beginComputePass({ label: 'hill shade' });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, device.createBindGroup({ layout: this.pipeline.getBindGroupLayout(0), entries: [{ buffer: this.asked }, land.tLand.value, this.sampler, { buffer: this.buffer }]
      .map((resource, binding) => ({ binding, resource })) }));
    pass.dispatchWorkgroups(CELLS / 8, CELLS / 8);
    pass.end();
  }

  dispose() { this.buffer.destroy(); this.asked.destroy(); }
}
