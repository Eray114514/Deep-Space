// The little there is between the worlds: grains of ice and dust, lying still in space while she
// goes through them. Nothing here is a speed line. A grain is a speck with a place of its own, lit
// by the sun; what it looks like follows from how it is seen:
//
//   - at rest it is a point. In motion it is as long as the lens stays open, never longer
//     than a comma: a grain and the breath it leaves, not a ray.
//   - close to the lens it is out of focus, a soft disc; far off it is less than a pixel.
//   - it tumbles, so some of them wink, and the trace of a quick one is beaded.
//   - against the sun it burns, as dust in a window does, and with the sun behind it is dull.
//
// Three shells of them go round with the eye, each a box that repeats: what leaves at one
// side is back at the other, out of sight. Places come from the distance flown, so turning,
// slipping sideways and braking are all seen in them. A few breaths of finer dust, metres wide and
// all but invisible, hang between.
import * as THREE from 'three';
import { webgpuPort } from './webgpu/registry.js';

// Edge of the box, grains in it, half their size in metres (the larger the rarer).
export const SHELLS = [
  { box: 150, count: 2200, size: .012 },
  { box: 460, count: 3600, size: .034 },
  { box: 1500, count: 3600, size: .105 },
  { box: 620, count: 30, size: 46 },        // the breaths of dust
];
export const MOTES = SHELLS.reduce((n, s) => n + s.count, 0);
const SHUTTER = 1 / 110;
// Faster than this (m/s) the eye could tell nothing any more: what is beyond counts for less and less.
const TRUE = 1500, MORE = 2300, EASE = 9000;

/** How fast the grains are seen to go by, at a speed in m/s. */
export const seenSpeed = v => v <= TRUE ? v : TRUE + MORE * (1 - Math.exp(-(v - TRUE) / EASE));

export const MOTES_LAYOUT = [
  ['uDrift0', 'vec4f'], ['uDrift1', 'vec4f'], ['uDrift2', 'vec4f'], ['uDrift3', 'vec4f'],   // where the boxes stand, 0..1 of them; w: seconds
  ['uGoing', 'vec4f'],     // m/s of the grains past the lens, and seconds it is open
  ['uSun', 'vec4f'],       // where the light comes from, and how much they glow of themselves
  ['uLight', 'vec4f'],     // its colour; w: share of the grains that are there
  ['uSeen', 'vec4f'],      // strength, m/s, nearest distance at which they are drawn, strength of the breaths
];

const f = x => Number.isInteger(x) ? x.toFixed(1) : String(x);
const ends = SHELLS.map((_, i) => SHELLS.slice(0, i + 1).reduce((n, s) => n + s.count, 0));

// corner: x -1..1 across, y -1..1 along, z which one.
export const motesSource = /* wgsl */`
struct Mote {
  @builtin(position) position: vec4f,
  @location(0) at: vec2f,                            // pixels from the middle of the trace: along it and across
  @location(1) @interpolate(flat) shape: vec4f,      // half its length, radius, softness, pixels of halo
  @location(2) @interpolate(flat) tint: vec4f,       // light; how much it winks along the trace
  @location(3) @interpolate(flat) kind: vec4f,       // 1 a breath of dust, seed, turns along the trace, phase
}
fn hash3(n: f32) -> vec3f {
  let p = fract(vec3f(n, n + 17.31, n + 41.7)*vec3f(.1031, .1130, .0973));
  let q = p + dot(p, p.yzx + 33.33);
  return fract((q.xxy + q.yzz)*q.zyx);
}
fn phase(c: f32) -> f32 {
  // Mostly onward, a little back: dust in a shaft of light.
  let g = .62;
  return .58 + .42*(1.0 - g*g)/pow(1.0 + g*g - 2.0*g*c, 1.5);
}
@vertex fn vs(@location(0) corner: vec3f) -> Mote {
  var out: Mote;
  out.position = vec4f(0.0, 0.0, -2.0, 1.0);
  let id = corner.z;
  var box = ${f(SHELLS[3].box)}; var drift = U.uDrift3.xyz; var size = ${f(SHELLS[3].size)};
  let breath = id > ${f(ends[2] - .5)};
  if (id < ${f(ends[0] - .5)}) { box = ${f(SHELLS[0].box)}; drift = U.uDrift0.xyz; size = ${f(SHELLS[0].size)}; }
  else if (id < ${f(ends[1] - .5)}) { box = ${f(SHELLS[1].box)}; drift = U.uDrift1.xyz; size = ${f(SHELLS[1].size)}; }
  else if (!breath) { box = ${f(SHELLS[2].box)}; drift = U.uDrift2.xyz; size = ${f(SHELLS[2].size)}; }
  let place = hash3(id + 3.0); let other = hash3(id*1.37 + 511.0);
  let strength = select(U.uSeen.x, U.uSeen.w, breath);
  // (they come and go one by one as there is more or less of it)
  let there = select(smoothstep(0.0, .10, U.uLight.w*1.1 - other.y), 1.0, breath);
  if (strength*there < .002) { return out; }
  let rel = (fract(place + drift - frame.cameraPosition/box) - .5)*box;
  let far = length(rel);
  // The box ends where nothing is left to be seen of it.
  var light = strength*there*(1.0 - smoothstep(.34, .5, far/box));
  // Nothing in her pilot's face, and at speed nothing that would be gone within one picture.
  light *= smoothstep(U.uSeen.z, U.uSeen.z*2.4 + 3.0, far);
  if (breath) { light *= smoothstep(60.0, 190.0, far); }
  if (light < .002) { return out; }

  // The trace: where it was as the shutter opened, and as it closed. Not longer than a tenth of its distance.
  let going = U.uGoing.xyz; let v = max(length(going), 1e-4);
  let open = min(v*U.uGoing.w, (.030 + .075*other.z*other.z)*far + .12);
  let half = going/v*(.5*select(open, open*1.5, breath));
  var a = (frame.viewMatrix*vec4f(frame.cameraPosition + rel - half, 1.0)).xyz;
  var b = (frame.viewMatrix*vec4f(frame.cameraPosition + rel + half, 1.0)).xyz;
  if (a.z > -.5 || b.z > -.5) { return out; }
  let screen = .5*frame.viewport.zw;
  let focal = vec2f(frame.projectionMatrix[0][0], frame.projectionMatrix[1][1])*screen;
  let pa = a.xy/-a.z*focal; let pb = b.xy/-b.z*focal;
  let depth = -.5*(a.z + b.z);
  let along = pb - pa; let run = length(along);
  let dir = select(vec2f(1.0, 0.0), along/max(run, 1e-4), run > .01);

  let whole = frame.viewport.w/1080.0;
  // Sharp at the distance of the ship; a near one melts into a disc.
  let blur = whole*min(8.5, 250.0*max(0.0, 1.0/depth - 1.0/48.0)) + whole*.25;
  let real = size*(.45 + 1.5*other.x*other.x*other.x)*focal.y/depth;
  // (no smaller than the picture can hold; what it loses in size it gives in light)
  let fine = .95*whole;
  let radius = max(real, fine) + select(blur, 0.0, breath);
  let full = select(real/max(real, fine), 1.0, breath);
  let star = select(whole*(3.5 + 7.0*other.x*other.x), 0.0, breath);
  let reach = radius + star + 1.5;
  let cosine = dot(rel/far, U.uSun.xyz);
  // What it catches: some are ice and some are soot.
  let ice = other.z;
  let albedo = mix(vec3f(.62, .50, .39), vec3f(.86, .94, 1.0), smoothstep(.25, .75, ice));
  let glint = .25 + 2.6*pow(hash3(id + 90.0).y, 5.0);
  var tone = U.uLight.xyz*albedo*phase(cosine) + vec3f(.34, .62, 1.0)*U.uSun.w*(.5 + .5*ice);
  // Light spread over the length of the trace, as film has it, though kinder.
  let thin = pow(fine*2.0/(fine*2.0 + run), .42);
  let wide = pow(min(1.0, (fine*1.6)/radius), 1.05);
  let level = select(light*glint*full*thin*wide*9.0, light*.010*(.4 + other.x), breath);
  tone = select(tone, vec3f(dot(tone, vec3f(.3, .5, .2)))*vec3f(.72, .88, 1.12), breath);
  out.tint = vec4f(tone*level, step(.52, other.x));
  out.shape = vec4f(.5*run, radius, clamp(blur/max(radius, 1e-3), 0.0, 1.0), star);
  out.kind = vec4f(select(0.0, 1.0, breath), place.x*64.0, (.35 + 2.4*other.y)*min(1.0, v/260.0), other.x*40.0 + U.uDrift0.w*(3.0 + 19.0*other.y*other.y));
  let edge = vec2f(corner.y*(.5*run + reach), corner.x*reach);
  out.at = edge;
  let pixel = .5*(pa + pb) + dir*edge.x + vec2f(-dir.y, dir.x)*edge.y;
  let clip = frame.projectionMatrix*vec4f(0.0, 0.0, -depth, 1.0);
  out.position = vec4f(pixel/screen*clip.w, clip.z, clip.w);
  return out;
}
fn soft3(p: vec2f) -> f32 {
  let i = floor(p); let w = fract(p); let u = w*w*(3.0 - 2.0*w);
  let h = fract(sin(vec4f(dot(i, vec2f(127.1, 311.7)), dot(i + vec2f(1.0, 0.0), vec2f(127.1, 311.7)),
    dot(i + vec2f(0.0, 1.0), vec2f(127.1, 311.7)), dot(i + vec2f(1.0, 1.0), vec2f(127.1, 311.7))))*43758.5453);
  return mix(mix(h.x, h.y, u.x), mix(h.z, h.w, u.x), u.y);
}
@fragment fn fs(in: Mote) -> @location(0) vec4f {
  let over = max(0.0, abs(in.at.x) - in.shape.x);
  // from where it was, 0, to where it is, 1: a round head, and behind it what the lens still holds
  let s = clamp(in.at.x/max(in.shape.x, 1.0), -1.0, 1.0);
  let now = .5 + .5*s;
  let long = smoothstep(.6, 3.5, in.shape.x/max(in.shape.y, .5))*(1.0 - in.kind.x);
  let radius = in.shape.y*mix(1.0, .42 + .58*now, long);
  let d = length(vec2f(over, in.at.y));
  if (in.kind.x > .5) {
    // a breath: no edge anywhere, and torn within
    let r = d/radius;
    let p = vec2f(in.at.x*.55, in.at.y)/radius + in.kind.y;
    let torn = .60*soft3(p*1.7) + .28*soft3(p*3.7 + 7.0) + .12*soft3(p*8.0 + 3.0);
    let body = exp(-r*r*3.6)*(.15 + .85*smoothstep(.15, .95, torn))*(1.0 - smoothstep(.55, 1.0, r));
    return vec4f(in.tint.rgb*body, 1.0);
  }
  let r = d/max(radius, .5);
  // in focus a hard small point, out of it a soft round one
  let point = exp(-r*r*2.2);
  let crisp = (1.0 - smoothstep(.30, 1.08, r))*(.86 + .30*r*r);
  let disc = mix(crisp, .85*exp(-r*r*3.4)*(1.0 - smoothstep(.80, 1.08, r)), smoothstep(.30, .70, in.shape.z));
  var body = mix(point, disc, smoothstep(.55, .9, in.shape.z));
  // its foot of scattered light, that makes a grain of it and not a scratch
  let h = length(vec2f(in.at.x - in.shape.x*long, in.at.y));
  let foot = .10*exp(-h/max(.5, .26*in.shape.w))*smoothstep(radius + in.shape.w + 1.0, radius + .4*in.shape.w, h);
  // the trace is laid down by a thing that turns as it goes
  let turn = .5 + .5*cos(6.2832*min(in.kind.z, in.shape.x/(2.2*max(radius, 1.0)))*s + in.kind.w);
  // (out of focus it is one soft thing, and no row of them)
  let wink = mix(1.0, .10 + 1.5*turn*turn*turn, mix(.25, .95, in.tint.w)*(1.0 - smoothstep(.35, .7, in.shape.z)));
  let taper = mix(1.0, .03 + 1.25*now*now*now, long);
  body *= taper*mix(wink, 1.0, long*smoothstep(.75, 1.0, now));
  return vec4f(in.tint.rgb*(body + foot), 1.0);
}
`;

const _v = new THREE.Vector3(); const _still = new THREE.Vector3();
const wrap = x => x - Math.floor(x);

export function createSpaceMotes() {
  const pos = new Float32Array(MOTES * 12), index = new Uint32Array(MOTES * 6);
  for (let i = 0; i < MOTES; i++) {
    for (let k = 0; k < 4; k++) pos.set([k & 1 ? 1 : -1, k & 2 ? 1 : -1, i], (i * 4 + k) * 3);
    index.set([0, 1, 2, 1, 3, 2].map(k => i * 4 + k), i * 6);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));
  const uniforms = {};
  for (const [name] of MOTES_LAYOUT) uniforms[name] = { value: new THREE.Vector4() };
  const material = new THREE.ShaderMaterial({
    name: 'space motes', uniforms,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  material.forceSinglePass = true;
  webgpuPort('space-motes')?.(material);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Motes of space';
  mesh.frustumCulled = mesh.visible = false;
  mesh.renderOrder = 7;
  const gone = SHELLS.map(() => new THREE.Vector3());
  const drift = SHELLS.map((_, i) => uniforms['uDrift' + i].value);
  const { uGoing, uSun, uLight, uSeen } = uniforms;
  let strength = 0, clock = 0;
  return {
    mesh, uniforms,
    /**
     * velocity   m/s, of the lens through space
     * amount     0..1, how much dust there is to be seen here at all
     * dense      0..1, how many of the grains are there
     * glow       0..1, lit by the drive that carries her
     * sun, light where the light is, and its colour
     */
    update(dt, { velocity, amount = 0, dense = .6, glow = 0, cockpit = false, sun, light } = {}) {
      strength += (amount - strength) * (1 - Math.exp(-dt * (amount > strength ? 2.2 : 4)));
      mesh.visible = strength > .004;
      if (!mesh.visible) return;
      velocity ??= _still;      // (whoever has left the helm sees it fade, and not go out)
      const v = velocity.length(), seen = seenSpeed(v), k = v > 1e-6 ? seen / v : 1;
      clock = (clock + dt) % 628.3185;
      _v.copy(velocity).multiplyScalar(k);
      for (let i = 0; i < SHELLS.length; i++) {
        const { box } = SHELLS[i], g = gone[i];
        g.addScaledVector(_v, -dt / box);
        g.set(wrap(g.x), wrap(g.y), wrap(g.z));
        drift[i].set(g.x, g.y, g.z, clock);
      }
      uGoing.value.set(-_v.x, -_v.y, -_v.z, SHUTTER);
      const quick = Math.min(1, seen / 1400);
      uSun.value.set(sun.x, sun.y, sun.z, glow * .55);
      uLight.value.set(light.r, light.g, light.b, dense);
      uSeen.value.set(strength, seen, (cockpit ? 5 : 2.5) + seen * .014, strength * (.25 + .75 * quick + glow));
    },
    dispose() { geometry.dispose(); material.dispose(); },
  };
}
