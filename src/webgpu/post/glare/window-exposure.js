// From the pilot's seat one picture holds two scenes: the cabin in its own
// light, and the land beyond the glass, several times as bright, or under trees
// or a dusk sky far darker. An eye goes from one to the other and sees both
// well. So the world is metered and exposed by itself, before the cabin is
// drawn over it; the instruments keep the brightness they were made with.
// Likewise from above the air: a sunlit world is printed by itself, and the ship
// or the hall before it keep the tones they were made with. A station kilometres
// off is part of the view, and comes out on the same film as the world behind it.
import { HalfFloatType, RenderTarget } from 'three';
import { approachExposure, highlightBias, HOLD, measureRadiance, printBias } from './exposure-meter.js';
import { WgslPass } from '../wgsl-pass.js';
import { LOOK } from '../common/look.js';
import { developWGSL, filmLayout, forAgxWGSL, stopsWGSL } from '../film/film-wgsl.js';

const WIDTH = 48, HEIGHT = 27;
const ORBIT_LIFT = 0.3; // stops: a small cloud in the sun is white
const AFAR = [1500, 14000]; // metres: from where on a thing in space belongs to the view
const LENS = '2.4'; // of a pixel to its neighbours on either side, as a lens has them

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
// Where the picture outside is printed on the film (post/film), so is the land
// here, and so is a world from orbit (u.above), a little lighter (u.lift), but not
// where cloud fills the picture. What the film prints later on, with all the rest of
// a picture from outside (u.after), is only exposed for that here.
const paneLayout = [['gain', 'f32'], ['day', 'f32'], ['orbit', 'f32'], ['reach', 'f32'], ['near', 'f32'], ['above', 'f32'], ['after', 'f32'], ['lift', 'f32'],
  ['unproject', 'mat4x4f'], ...filmLayout];
const paneWGSL = triangle + stopsWGSL + /* wgsl */`
struct Params { ${paneLayout.map(([name, type]) => name + ': ' + type).join(', ')} }
@group(0) @binding(0) var<uniform> u: Params;
@group(0) @binding(1) var source: texture_2d<f32>;
@group(0) @binding(2) var depth: texture_depth_2d;
@group(0) @binding(3) var base: texture_2d<f32>;
@group(0) @binding(4) var linearSampler: sampler;
${developWGSL}
${forAgxWGSL}
const LENS = ${LENS};

// What of a pixel is the world below, the sky, or as far off as to be seen with
// them. No ground is closer than the height above it (u.reach); a ship and the hall
// about it are. Low down (u.near) all is.
fn distanceAt(at: vec2f) -> f32 {
  let size = vec2f(textureDimensions(depth));
  let q = clamp(at, vec2f(0.5), size - 0.5);
  let z = textureLoad(depth, vec2i(q), 0);
  if (z <= 0.0) { return 1e9; }
  let p = u.unproject * vec4f(q.x / size.x * 2.0 - 1.0, 1.0 - q.y / size.y * 2.0, z, 1.0);
  return length(p.xyz / p.w);
}
// Plates and gaps of a port a hundred kilometres off are a pixel wide and as
// sharp as they were drawn, beside cloud that no lens would show so. Here they
// have the lens in front of them too, their outlines with them.
fn throughLens(at: vec2f, sharp: vec3f) -> vec3f {
  var near = 1e9;
  for (var i = 0; i < 5; i++) { near = min(near, distanceAt(at + vec2f(f32((i & 1) * (i - 2)), f32((1 - (i & 1)) * (i - 2)) * 0.5))); }
  let soft = smoothstep(${Math.log2(AFAR[1]).toFixed(3)}, ${Math.log2(AFAR[1] * 5).toFixed(3)}, log2(max(near, 1.0))) * (1.0 - smoothstep(0.4, 0.7, near / u.reach));
  if (soft <= 0.0) { return sharp; }
  var sum = vec3f(0.0);
  let last = vec2i(textureDimensions(source, 0)) - 1;
  for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) {
    let light = textureLoad(source, clamp(vec2i(at) + vec2i(x, y), vec2i(0), last), 0).rgb;
    sum += min(max(light, vec3f(0.0)), vec3f(64.0)) * (select(1.0, LENS, x == 0) * select(1.0, LENS, y == 0));
  } }
  return mix(sharp, sum / ((2.0 + LENS) * (2.0 + LENS)), soft);
}
fn beyond(at: vec2f) -> f32 {
  let away = distanceAt(at);
  let afar = smoothstep(${Math.log2(AFAR[0]).toFixed(3)}, ${Math.log2(AFAR[1]).toFixed(3)}, log2(max(away, 1.0)));
  return max(u.near, max(afar, smoothstep(0.4, 0.7, away / u.reach)));
}
@fragment fn fs(@builtin(position) at: vec4f) -> @location(0) vec4f {
  var texel = textureLoad(source, vec2i(at.xy), 0);
  if (u.orbit > 0.0) { texel = vec4f(throughLens(at.xy, texel.rgb), texel.a); }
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
  let print = (u.day + orbit) * (1.0 - u.after);
  if (print > 0.0) {
    let day = 0.62 * tanh(0.33 * (stops + 0.24)) * smoothstep(-5.0, -2.2, stops);
    // (what is brighter than any cloud, a sun and its glare, is left alone)
    let space = mix(max(1.15 * tanh(0.36 * (stops + 0.12)), -0.68), -0.4, 1.0 - smoothstep(-4.2, -2.2, stops))
      * (1.0 - smoothstep(3.4, 5.6, stops));
    let leafy = smoothstep(0.02, 0.45, (c.g - max(c.r, c.b)) / l);
    let light = smoothstep(-2.9, 1.0, stops);
    c = mix(c, vec3f(l), 0.15 * leafy * print) * mix(vec3f(1.0), mix(vec3f(0.93, 1.0, 1.07), vec3f(1.08, 1.0, 0.935), light), print);
    c *= exp2((day * u.day + space * orbit) * (1.0 - u.after));
  }
  c *= exp2(u.lift * orbit * u.after * (1.0 - smoothstep(3.4, 5.6, stops)));
  let share = max(u.share, orbit * u.above);
  if (share > 0.0) {
    let lit = max(texel.rgb, vec3f(0.0)) * u.exposure;
    let print = forAgx(developed(lit * exp2(u.lift * orbit), at.xy / vec2f(textureDimensions(source, 0))));
    // (a sun keeps the light its glare is made of)
    c = mix(c, mix(print, lit, smoothstep(3.4, 5.6, stops)) / u.exposure, share);
  }
  return vec4f(max(c, vec3f(0.0)) * u.gain, texel.a);
}
`;

export class WindowExposure {
  constructor(renderer, camera, film = null) {
    this.renderer = renderer;
    this.camera = camera;
    this.device = renderer.backend.device;
    this.gain = 1;
    this.stops = 0;
    this.scene = 0;
    this.bright = 0;
    this.hold = 0;        // stops by which a world from orbit is held back for its cloud
    this.exposure = 1;
    this.active = false;
    this.night = 0; // how far the dark has taken the colours of the land
    this.day = 0;
    this.orbit = 0;
    this.reach = 1;
    this.near = 0;
    this.door = 0;  // 0 in the cabin .. 1 at the foot of its ramp, where the picture is one from outside
    this.target = new RenderTarget(WIDTH, HEIGHT, { type: HalfFloatType, depthBuffer: false });
    this.target.texture.name = 'window.meter';
    this.meter = new WgslPass(renderer, { label: 'window.meter', code: meterWGSL, layout: [],
      uniforms: { source: { value: null } }, textures: { 1: { uniform: 'source' } } });
    this.film = film;     // (film-pass.js) or null
    this.share = 0;       // frame.js: of that film, for the land
    this.dusk = 0;        // post-chain.js: how far the land lies in one,
    this.gold = 0;        // and how low the sun is
    this.pane = new WgslPass(renderer, { label: 'window.film', code: paneWGSL,
      layout: paneLayout,
      uniforms: { ...Object.fromEntries(paneLayout.map(([name]) => [name, { value: 0 }])),
        source: { value: null }, depth: { value: null }, base: { value: this.target.texture } },
      textures: { 1: { uniform: 'source' }, 2: { uniform: 'depth', kind: 'depth' }, 3: { uniform: 'base' }, 4: { kind: 'sampler', sampler: {} } } });
    this.bytesPerRow = Math.ceil(WIDTH * 8 / 256) * 256;
    this.slots = [0, 1, 2].map(() => ({ busy: false, buffer: this.device.createBuffer({ label: 'window.meter',
      size: this.bytesPerRow * HEIGHT, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }) }));
  }

  /**
   * The next frame seen from the seat. reference: what the world would be
   * exposed at without a meter; cabin: what the cabin is; door: how far the eye has
   * gone out to the world, and the whole picture over to its exposure and print; day and
   * orbit: how much of the print for daylight, and of that for a world from
   * above its air; reach: the height above it, in metres; near: 1 on its ground;
   * sun: how far the sun is up, for the film's meter. Returns what to expose at.
   */
  follow(dt, { reference, cabin, daylight, sun, door = 0, day = 0, orbit = 0, reach = 1, near = 0 }) {
    if (!this.active) this.scene = this.bright = 0;
    this.active = true;
    if (this.scene > 0) this.stops = approachExposure(this.stops, printBias(this.scene, reference, daylight, this.printed, sun, this.bright), dt);
    this.exposure = reference * 2 ** this.stops;
    this.#holdBack(dt, orbit);
    const film = Math.max(cabin, 1e-6) * (this.exposure / Math.max(cabin, 1e-6)) ** door;
    this.gain = this.exposure / film;
    this.door = door;
    this.day = day * (1 - door);
    this.orbit = orbit;
    this.reach = Math.max(reach, 1);
    this.near = near;
    return film;
  }

  /** Of what is beyond the glass, how much is printed on the film here. */
  get printed() { return this.active && LOOK.film && this.film ? this.share : 0; }

  // (from outside, what is not printed so with all the rest)
  get above() { return LOOK.film && this.film ? 1 - this.after : 0; }

  /** Of a picture from outside, how much the film prints after this. */
  get after() { return LOOK.film && this.film ? this.share * (this.active ? this.door : 1) : 0; }

  rest() { this.active = false; this.gain = 1; this.day = this.orbit = this.door = 0; }

  #holdBack(dt, orbit) {
    if (!(orbit > 0)) this.hold = 0;
    else if (this.bright > 0) this.hold = approachExposure(this.hold, highlightBias(this.bright, this.exposure * 2 ** ORBIT_LIFT, HOLD.above), dt);
  }

  /** The next frame seen from outside, where the grade does all but this. */
  overlook({ exposure, orbit, reach, dt = 0 }) {
    if (!(orbit > 0)) this.bright = 0; // (nothing is metered here then)
    this.exposure = exposure;
    this.#holdBack(dt, orbit);
    this.orbit = orbit;
    this.reach = Math.max(reach, 1);
    this.near = 0;
  }

  /**
   * Between the last pass over the world and the first layer of the cabin.
   * True if the picture has moved on into `next`.
   */
  render(world, next, depth) {
    const night = this.active ? this.night * (1 - this.door) : 0, share = this.printed * (1 - this.door);
    const changed = Math.abs(this.gain - 1) > 0.004 || night > 0.004 || this.day + this.orbit + share > 0.004;
    if (!this.active && !changed) return false;
    const encoder = this.device.createCommandEncoder({ label: 'window' });
    const slot = (this.active || this.orbit > 0) && this.slots.find((s) => !s.busy);
    if (slot) {
      this.meter.uniforms.source.value = world.texture;
      this.meter.render(this.target, { encoder });
      encoder.copyTextureToBuffer({ texture: this.renderer.backend.get(this.target.texture).texture },
        { buffer: slot.buffer, bytesPerRow: this.bytesPerRow }, [WIDTH, HEIGHT]);
    }
    if (changed) {
      const { uniforms } = this.pane, above = this.above;
      if (share + this.orbit * above > 0) {
        this.film.split(world, this.exposure, encoder);
        const tones = this.film.tones(this.dusk, this.gold);
        for (const [name] of filmLayout) uniforms[name].value = tones[name] ?? 0;
        uniforms.base.value = this.film.base;
      }
      uniforms.share.value = share;
      for (const name of ['gain', 'exposure', 'day', 'orbit', 'reach', 'near']) uniforms[name].value = this[name];
      uniforms.night.value = night;
      uniforms.above.value = above;
      uniforms.after.value = this.after;
      uniforms.lift.value = ORBIT_LIFT + this.hold;
      uniforms.unproject.value = this.camera.projectionMatrixInverse;
      uniforms.source.value = world.texture;
      uniforms.depth.value = depth;
      this.pane.render(next, { encoder });
    }
    this.device.queue.submit([encoder.finish()]);
    if (!slot) return changed;
    slot.busy = true;
    slot.buffer.mapAsync(GPUMapMode.READ).then(() => {
      const { scene, bright } = measureRadiance(new Uint16Array(slot.buffer.getMappedRange()), WIDTH, HEIGHT, this.bytesPerRow / 2);
      this.scene = scene; this.bright = bright;
      slot.buffer.unmap();
      slot.busy = false;
    }).catch(() => {});
    return changed;
  }

  dispose() {
    this.target.dispose();
    this.meter.dispose();
    this.pane.dispose();
    for (const slot of this.slots) slot.buffer.destroy();
    this.slots = [];
  }
}
