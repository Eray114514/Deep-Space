// From the pilot's seat one picture holds two scenes: the cabin in its own
// light, and the land beyond the glass, several times as bright, or under trees
// or a dusk sky far darker. An eye goes from one to the other and sees both
// well. So the world is metered and exposed by itself, before the cabin is
// drawn over it; the instruments keep the brightness they were made with.
// Likewise from above the air: a sunlit world is printed by itself, and the
// station, the ship or the hall before it keep the tones they were made with.
import { HalfFloatType, RenderTarget } from 'three';
import { approachExposure, exposureBias, measureRadiance } from './exposure-meter.js';
import { WgslPass } from '../wgsl-pass.js';

const WIDTH = 48, HEIGHT = 27;

const triangle = /* wgsl */`
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0.0, 1.0);
}
`;
const meterWGSL = triangle + /* wgsl */`
@group(0) @binding(1) var source: texture_2d<f32>;
@fragment fn fs(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let size = vec2f(textureDimensions(source, 0)); let tile = size / vec2f(${WIDTH}.0, ${HEIGHT}.0); var sum = 0.0;
  for (var i = 0; i < 16; i++) {
    let p = vec2i((floor(at.xy) + (vec2f(f32(i & 3), f32(i >> 2)) + 0.5) * 0.25) * tile);
    let texel = textureLoad(source, clamp(p, vec2i(0), vec2i(size) - 1), 0);
    let nan = (bitcast<vec4u>(texel) & vec4u(0x7fffffffu)) >= vec4u(0x7f800000u);
    sum += clamp(dot(select(texel.rgb, vec3f(0.0), nan.rgb), vec3f(0.2126, 0.7152, 0.0722)), 0.00390625, 2.0);
  }
  return vec4f(0.0, 0.0, 0.0, sum / 16.0);
}
`;
// What grade-wgsl.js does to a whole picture taken outside the cabin, for the
// land alone and on the other side of the film curve: the eye that loses its
// colours by moonlight, and the prints for daylight and for a world from orbit.
const filmLayout = [['gain', 'f32'], ['exposure', 'f32'], ['night', 'f32'], ['day', 'f32'], ['orbit', 'f32'],
  ['reach', 'f32'], ['near', 'f32'], ['unproject', 'mat4x4f']];
const filmWGSL = triangle + /* wgsl */`
struct Params { ${filmLayout.map(([name, type]) => name + ': ' + type).join(', ')} }
@group(0) @binding(0) var<uniform> u: Params;
@group(0) @binding(1) var source: texture_2d<f32>;
@group(0) @binding(2) var depth: texture_depth_2d;

// What of a pixel is the world below or the sky. No ground is closer than the
// height above it (u.reach); what stands before it is. Low down (u.near) all is.
fn beyond(at: vec2f) -> f32 {
  let z = textureLoad(depth, vec2i(at), 0);
  if (z <= 0.0) { return 1.0; }
  let uv = at / vec2f(textureDimensions(depth));
  let p = u.unproject * vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, z, 1.0);
  return max(u.near, smoothstep(0.4, 0.7, length(p.xyz / p.w) / u.reach));
}
@fragment fn fs(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let texel = textureLoad(source, vec2i(at.xy), 0);
  let l = max(dot(texel.rgb, vec3f(0.2126, 0.7152, 0.0722)), 1e-7);
  var c = texel.rgb;
  let stops = log2(l * u.exposure / 0.18);
  if (u.night > 0.0) {
    let green = smoothstep(0.0, 0.4, (c.g - c.b) / l);
    let rods = u.night * (1.0 - smoothstep(-2.85, -0.22, stops)) * mix(0.45, 0.92, green);
    c = mix(c, l * mix(vec3f(0.74, 1.01, 1.55), vec3f(0.86, 1.0, 1.2), green), rods);
  }
  var orbit = 0.0;
  if (u.orbit > 0.0) { orbit = u.orbit * beyond(at.xy); }
  let print = u.day + orbit;
  if (print > 0.0) {
    let day = 0.62 * tanh(0.33 * (stops + 0.24)) * smoothstep(-5.0, -2.2, stops);
    // (what is brighter than any cloud, a sun and its glare, is left alone)
    let space = mix(max(1.15 * tanh(0.36 * (stops + 0.12)), -0.68), -0.4, 1.0 - smoothstep(-4.2, -2.2, stops))
      * (1.0 - smoothstep(3.4, 5.6, stops));
    let leafy = smoothstep(0.02, 0.45, (c.g - max(c.r, c.b)) / l);
    let light = smoothstep(-2.9, 1.0, stops);
    c = mix(c, vec3f(l), 0.15 * leafy * print) * mix(vec3f(1.0), mix(vec3f(0.93, 1.0, 1.07), vec3f(1.08, 1.0, 0.935), light), print);
    c *= exp2(day * u.day + space * orbit);
  }
  return vec4f(max(c, vec3f(0.0)) * u.gain, texel.a);
}
`;

export class WindowExposure {
  constructor(renderer, camera) {
    this.renderer = renderer;
    this.camera = camera;
    this.device = renderer.backend.device;
    this.gain = 1;
    this.stops = 0;
    this.scene = 0;
    this.exposure = 1;
    this.active = false;
    this.night = 0; // how far the dark has taken the colours of the land
    this.day = 0;
    this.orbit = 0;
    this.reach = 1;
    this.near = 0;
    this.target = new RenderTarget(WIDTH, HEIGHT, { type: HalfFloatType, depthBuffer: false });
    this.target.texture.name = 'window.meter';
    this.meter = new WgslPass(renderer, { label: 'window.meter', code: meterWGSL, layout: [],
      uniforms: { source: { value: null } }, textures: { 1: { uniform: 'source' } } });
    this.film = new WgslPass(renderer, { label: 'window.film', code: filmWGSL,
      layout: filmLayout,
      uniforms: { ...Object.fromEntries(filmLayout.map(([name]) => [name, { value: 0 }])), source: { value: null }, depth: { value: null } },
      textures: { 1: { uniform: 'source' }, 2: { uniform: 'depth', kind: 'depth' } } });
    this.bytesPerRow = Math.ceil(WIDTH * 8 / 256) * 256;
    this.slots = [0, 1, 2].map(() => ({ busy: false, buffer: this.device.createBuffer({ label: 'window.meter',
      size: this.bytesPerRow * HEIGHT, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }) }));
  }

  /**
   * The next frame seen from the seat. reference: what the world would be
   * exposed at without a meter; cabin: what the picture is exposed at; day and
   * orbit: how much of the print for daylight, and of that for a world from
   * above its air; reach: the height above it, in metres; near: 1 on its ground.
   */
  follow(dt, { reference, cabin, daylight, day = 0, orbit = 0, reach = 1, near = 0 }) {
    if (!this.active) this.scene = 0;
    this.active = true;
    if (this.scene > 0) this.stops = approachExposure(this.stops, exposureBias(this.scene, reference, daylight), dt);
    this.exposure = reference * 2 ** this.stops;
    this.gain = this.exposure / Math.max(cabin, 1e-6);
    this.day = day;
    this.orbit = orbit;
    this.reach = Math.max(reach, 1);
    this.near = near;
  }

  rest() { this.active = false; this.gain = 1; this.day = this.orbit = 0; }

  /** The next frame seen from outside, where the grade does all but this. */
  overlook({ exposure, orbit, reach }) {
    this.exposure = exposure;
    this.orbit = orbit;
    this.reach = Math.max(reach, 1);
    this.near = 0;
  }

  /**
   * Between the last pass over the world and the first layer of the cabin.
   * True if the picture has moved on into `next`.
   */
  render(world, next, depth) {
    const night = this.active ? this.night : 0;
    const changed = Math.abs(this.gain - 1) > 0.004 || night > 0.004 || this.day + this.orbit > 0.004;
    if (!this.active && !changed) return false;
    const encoder = this.device.createCommandEncoder({ label: 'window' });
    const slot = this.active && this.slots.find((s) => !s.busy);
    if (slot) {
      this.meter.uniforms.source.value = world.texture;
      this.meter.render(this.target, { encoder });
      encoder.copyTextureToBuffer({ texture: this.renderer.backend.get(this.target.texture).texture },
        { buffer: slot.buffer, bytesPerRow: this.bytesPerRow }, [WIDTH, HEIGHT]);
    }
    if (changed) {
      const { uniforms } = this.film;
      for (const name of ['gain', 'exposure', 'day', 'orbit', 'reach', 'near']) uniforms[name].value = this[name];
      uniforms.night.value = night;
      uniforms.unproject.value = this.camera.projectionMatrixInverse;
      uniforms.source.value = world.texture;
      uniforms.depth.value = depth;
      this.film.render(next, { encoder });
    }
    this.device.queue.submit([encoder.finish()]);
    if (!slot) return changed;
    slot.busy = true;
    slot.buffer.mapAsync(GPUMapMode.READ).then(() => {
      this.scene = measureRadiance(new Uint16Array(slot.buffer.getMappedRange()), WIDTH, HEIGHT, this.bytesPerRow / 2).scene;
      slot.buffer.unmap();
      slot.busy = false;
    }).catch(() => {});
    return changed;
  }

  dispose() {
    this.target.dispose();
    this.meter.dispose();
    this.film.dispose();
    for (const slot of this.slots) slot.buffer.destroy();
    this.slots = [];
  }
}
