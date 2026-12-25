// The stars going by between two systems. Nothing here is a line drawn for speed:
// every one is a point of light with a place of its own, the near ones sweep past
// and the far ones creep, and only the exposure of a frame draws them out. A few
// pass close enough to light the hull. The star left behind and the one ahead are
// drawn here as well, for as long as they are too far away for their own systems.
// Round the way hang veils of glowing gas with dark dust in them, drawn out along
// the course. They have depth: one slides over the next, hides the stars behind it
// and parts.
// One source runs on both renderers, see exhaust-shader.js for the subset.
import * as THREE from 'three';
import { liteCloudNoiseTexture } from './cloud/lite-cloud-noise.js';
import { toGLSL } from './halcyon/ship/exhaust-shader.js';
import { makeRng } from './rng.js';
import { layoutGLSL } from './voyage-veil.js';
import { webgpuPort } from './webgpu/registry.js';

const COUNT = 26000;
// The field is a column round the flight path, one unit in radius.
const AHEAD = 3.4, LENGTH = 4.2, INNER = .1;
const SHUTTER = 1 / 42;
export const STARS_REACH = 6e10; // metres, behind every world and inside the far plane

// Real speed runs over four decades within seconds. The eye gets a pace that is there
// from the start and never stops growing until the ship is at its fastest.
export const eyePace = rate => .2 + .8 * Math.max(0, 1 + Math.log10(Math.min(1, Math.max(rate, 1e-5))) / 4) ** 1.6;

export const STARS_LAYOUT = [
  ['uFlow', 'vec4f'],    // travel, travel within one exposure, strength, radians per pixel
  ['uSunA', 'vec4f'],    // direction in the frame of the flight, angular radius
  ['uSunB', 'vec4f'],
  ['uToneA', 'vec4f'],   // colour, strength
  ['uToneB', 'vec4f'],
];

export const starsSource = /* wgsl */`
fn starPlace(star: vec4f) -> vec3f {
  let r: f32 = ${INNER} + ${1 - INNER}*sqrt(star.x);
  let a: f32 = star.y*6.2831853;
  return vec3f(cos(a)*r, sin(a)*r, fract(star.z + U.uFlow.x/${LENGTH})*${LENGTH} - ${AHEAD});
}
// Many faint, a few that burn.
fn starFlux(star: vec4f, at: vec3f) -> f32 {
  let s: f32 = star.w*star.w;
  let power: f32 = .010 + .085*s*s*s + 1.7*pow(star.w, 160.0);
  let ends: f32 = smoothstep(${-AHEAD}, ${-AHEAD + .9}, at.z)*(1.0 - smoothstep(${LENGTH - AHEAD - .3}, ${LENGTH - AHEAD}, at.z));
  return power*ends/(.03 + dot(at, at));
}
// Ember, amber, white, blue: the mix a dark night shows.
fn starTone(seed: f32) -> vec3f {
  let h: f32 = fract(seed*97.31);
  let warm: vec3f = mix(vec3f(1.0, .46, .20), vec3f(1.0, .80, .56), smoothstep(.0, .26, h));
  let cool: vec3f = mix(vec3f(1.0, .95, .90), vec3f(.60, .76, 1.0), smoothstep(.40, .92, h));
  return mix(warm, cool, smoothstep(.24, .42, h));
}
// Pixels: length of the trail, half width of the sprite.
fn sunSpread(strength: f32) -> f32 { return (1.0 + strength)*clamp(.0018/U.uFlow.w, .7, 4.0); }
fn starSize(star: vec4f) -> vec2f {
  let pixel: f32 = U.uFlow.w;
  if (star.w > 1.5) {
    var sun: f32 = U.uSunA.w;
    var strength: f32 = U.uToneA.w;
    if (star.w > 2.5) { sun = U.uSunB.w; strength = U.uToneB.w; }
    return vec2f(max(.7, sun/pixel), 46.0*sunSpread(strength) + 4.0*sun/pixel);
  }
  let head: vec3f = starPlace(star);
  let tail: vec3f = head - vec3f(0.0, 0.0, U.uFlow.y);
  return vec2f(min(900.0, distance(normalize(head), normalize(tail))/pixel), clamp(2.1 + 4.2*sqrt(starFlux(star, head)), 2.1, 18.0));
}
// corner: across -1..1, along 0..1. A direction in the frame of the flight.
fn starPoint(corner: vec3f, star: vec4f) -> vec3f {
  let pixel: f32 = U.uFlow.w;
  let size: vec2f = starSize(star);
  if (star.w > 1.5) {
    var sun: vec3f = U.uSunA.xyz;
    if (star.w > 2.5) { sun = U.uSunB.xyz; }
    let right: vec3f = normalize(cross(sun, vec3f(0.0, 1.0, .013)));
    return sun + (right*corner.x + cross(right, sun)*(corner.y*2.0 - 1.0))*size.y*pixel;
  }
  let head: vec3f = starPlace(star);
  let place: vec3f = normalize(head);
  // Where it was when the exposure began: further ahead.
  let way: vec3f = normalize(vec3f(0.0, 0.0, -1.0) + place*place.z);
  let side: vec3f = cross(place, way);
  return place + (way*(corner.y*(size.x + 2.0*size.y) - size.y) + side*corner.x*size.y)*pixel;
}
// Pixels: across, along, length of the trail or radius of the sun, half width.
fn starSeg(corner: vec3f, star: vec4f) -> vec4f {
  let size: vec2f = starSize(star);
  if (star.w > 1.5) { return vec4f(corner.x*size.y, (corner.y*2.0 - 1.0)*size.y, size.x, size.y); }
  return vec4f(corner.x*size.y, corner.y*(size.x + 2.0*size.y) - size.y, size.x, size.y);
}
fn starTint(star: vec4f) -> vec4f {
  if (star.w > 2.5) { return vec4f(U.uToneB.xyz*U.uToneB.w, sunSpread(U.uToneB.w)); }
  if (star.w > 1.5) { return vec4f(U.uToneA.xyz*U.uToneA.w, sunSpread(U.uToneA.w)); }
  let size: vec2f = starSize(star);
  let flux: f32 = starFlux(star, starPlace(star));
  // The same light over a longer path.
  return vec4f(starTone(star.w)*flux*U.uFlow.z*3.4/(1.0 + .20*size.x), 0.0);
}
fn starLight(seg: vec4f, tint: vec4f) -> vec4f {
  let run: f32 = clamp(seg.y, 0.0, seg.z);
  let away2: f32 = seg.x*seg.x + (seg.y - run)*(seg.y - run);
  let away: f32 = sqrt(away2);
  let rim: f32 = 1.0 - smoothstep(seg.w*.6, seg.w, away);
  if (tint.w < .5) {
    // A long trail is finer than a point.
    let core: f32 = exp(-away2*(1.05 + 1.1*smoothstep(3.0, 16.0, seg.z)));
    let foot: f32 = .030/(1.0 + away2*.42);
    // It fades out towards where the star was.
    let along: f32 = pow(1.0 - .94*run/max(1.0, seg.z), 1.4);
    let white: f32 = dot(tint.xyz, vec3f(.33, .34, .33));
    return vec4f((mix(tint.xyz, vec3f(white), .35*core)*core + tint.xyz*foot)*rim*along, 1.0);
  }
  // A sun too far off to show more than its light.
  let r: f32 = length(seg.xy);
  let b: f32 = max(0.0, r - seg.z)/tint.w;
  let edge: f32 = 1.0 - smoothstep(seg.w*.35, seg.w, r);
  let glare: f32 = .30/(1.0 + b*.8 + b*b*.42) + .040*exp(-(abs(seg.y)*.9 + abs(seg.x)*.075)/tint.w);
  // The halo keeps the colour that the disc burns out, as near its own sun.
  let halo: vec3f = tint.xyz*tint.xyz/max(.001, max(tint.x, max(tint.y, tint.z)));
  return vec4f((mix(tint.xyz, vec3f(dot(tint.xyz, vec3f(.33, .34, .33))), .5)*exp(-b*b*.45)*2.6 + mix(tint.xyz, halo, min(1.0, b*.4))*glare)*edge*edge, 1.0);
}
`;

export const CLOUDS_LAYOUT = [
  ['uDrift', 'vec4f'],   // travel, strength, steps, frame offset of the dither
  ['uAhead', 'vec4f'],   // colour of the star ahead, seed of the flight
];

/* d: view direction, nose at -Z. The gas is marched outward from the ship, in the
   units of the star field, and keeps clear of the way itself. Dust only hides. What
   shines is gas: a wide faint glow, and the thin fronts where it meets the dust. */
export const cloudsSource = /* wgsl */`
// How far inside the dust: above 0 is dust, a little below is its glowing skin.
fn gasField(q: vec3f, fineness: f32) -> f32 {
  let region: vec4f = volumeAt(q*.061 + vec3f(.3, .1, .0));
  let bend: vec4f = volumeAt(q*.13 + vec3f(.0, .4, .7));
  let w: vec3f = q + (bend.xyz - vec3f(.5))*1.1;
  let mass: vec4f = volumeAt(w*.21);
  var e: f32 = .95*(region.x - .5) + .60*(mass.x - .5) + .34*(mass.y - .5) - .235;
  if (e > -.34 && fineness > 0.0) {
    let fine: vec4f = volumeAt(w*.67 + (mass.xyz - vec3f(.5))*.10);
    let grain: vec4f = volumeAt(w*2.1 + (fine.xyz - vec3f(.5))*.12);
    e = e + (.20*(fine.y - .5) + .13*(fine.z - .3) + .085*(grain.x - .5) + .06*(grain.z - .3))*fineness;
    // What is near shows threads of its own.
    if (fineness > .9) {
      let thread: vec4f = volumeAt(w*5.7 + (grain.xyz - vec3f(.5))*.16);
      e = e + .050*(thread.x - .5) + .036*(thread.y - .5);
    }
  }
  return e;
}
fn skinUpTo(e: f32) -> f32 { return .8862*tanh(clamp(36.0*(e - .012), -8.0, 8.0)); }
// The skin is thinner than a step. This is its mean between two samples.
fn skinMean(a: f32, b: f32) -> f32 {
  let run: f32 = 30.0*(b - a);
  if (abs(run) < .25) { let m: f32 = .5*(a + b) - .012; return exp(-m*m*900.0); }
  return (skinUpTo(b) - skinUpTo(a))/run;
}
fn gasLight(d: vec3f, dither: f32) -> vec4f {
  if (U.uDrift.y < .003) { return vec4f(0.0); }
  let steps: i32 = i32(U.uDrift.z*2.0);
  let stride: f32 = pow(14.0, 1.0/U.uDrift.z) - 1.0;
  var t: f32 = .36;
  var last: f32 = .36;
  var clear: f32 = 1.0;
  var was: f32 = 9.0;
  var wasOpen: f32 = 0.0;
  var light: vec3f = vec3f(0.0);
  let rho: f32 = length(d.xy);
  let shift: vec3f = vec3f(U.uAhead.w*7.0, U.uAhead.w*3.0, -U.uDrift.x);
  t = t*(1.0 + stride*dither);
  for (var i: i32 = 0; i < steps; i++) {
    if (t > 4.5 || clear < .02) { break; }
    let p: vec3f = d*t;
    let r: f32 = rho*t;
    // Room for the ship: the banks lie to the sides, thinner the nearer they come.
    let room: f32 = smoothstep(.40, .95, t)*(1.0 - smoothstep(3.0, 4.5, t));
    // Drawn out along the course.
    let q: vec3f = vec3f(p.xy + shift.xy, (p.z + shift.z)*.46);
    let e: f32 = gasField(q, 1.0) - .34*exp(-r*r*1.9);
    if (was > 8.0) { was = e; }
    if (max(e, was) > -.30) {
      let dust: f32 = .5*(smoothstep(.0, .075, e) + smoothstep(.0, .075, was));
      let haze: f32 = .5*(smoothstep(-.30, .02, e) + smoothstep(-.30, .02, was));
      // Towards the light: less dust there means this side is lit.
      let toward: f32 = gasField(q + vec3f(-.09, .14, .05), .7);
      let open: f32 = 1.0 - smoothstep(-.17, .09, toward);
      if (wasOpen == 0.0) { wasOpen = open; }
      let mid: f32 = .5*(open + wasOpen);
      let lit: f32 = mid*mid;
      wasOpen = open;
      let skin: f32 = skinMean(was, e)*lit;
      let hue: f32 = volumeAt(q*.047 + vec3f(.6, .2, .4)).x;
      // Oxygen shines blue green, hydrogen rose, and dust throws back the blue of
      // the stars near it.
      let rose: f32 = smoothstep(.50, .66, hue);
      let front: vec3f = mix(mix(vec3f(.16, .74, .86), vec3f(.26, .46, 1.0), smoothstep(.34, .50, hue)), vec3f(1.0, .27, .44), rose);
      let mist: vec3f = mix(mix(vec3f(.03, .20, .30), vec3f(.06, .13, .46), smoothstep(.34, .50, hue)), vec3f(.30, .05, .20), .8*rose);
      let hot: vec3f = mix(front, vec3f(.80, .90, 1.0), .26*skin*skin*lit);
      let glow: vec3f = hot*skin*(.25 + 2.7*lit*lit) + mist*haze*haze*(.16 + .80*lit) + vec3f(.020, .034, .070)*dust*(.10 + .60*lit);
      // What the step itself hides of its own light.
      let span: f32 = (t - last)*room;
      let depth: f32 = span*(6.5*dust + .22*haze) + .0001;
      let past: f32 = exp(-depth);
      light = light + clear*glow*span*(1.0 - past)/depth;
      clear = clear*past;
    }
    was = e;
    last = t;
    // Short steps at the skins, where all the detail is, long ones between them.
    t = t + t*stride*(.42 + .85*smoothstep(.06, .34, abs(e - .012)));
  }
  let ahead: f32 = pow(max(0.0, -d.z), 40.0);
  light = light + U.uAhead.xyz*ahead*(1.0 - clear)*.10;
  return vec4f(light*.30, 1.0 - clear)*U.uDrift.y;
}
`;

const _q = new THREE.Quaternion(), _axis = new THREE.Vector3(), _v = new THREE.Vector3();
const FORWARD = new THREE.Vector3(0, 0, -1);
const TONES = [new THREE.Color(1, .55, .3), new THREE.Color(1, .9, .78), new THREE.Color(.62, .78, 1)];

export function createVoyageStars(scene) {
  const rand = makeRng('voyage-stars:v1');
  const star = new Float32Array((COUNT + 2) * 4), close = [];
  for (let i = 0; i < COUNT; i++) {
    const s = [rand(), rand(), rand(), rand()], r = INNER + (1 - INNER) * Math.sqrt(s[0]);
    star.set(s, i * 4);
    if (r < .24) close.push({ x: Math.cos(s[1] * 2 * Math.PI) * r, y: Math.sin(s[1] * 2 * Math.PI) * r, z: s[2],
      power: .2 + .9 * s[3] ** 4, tone: TONES[Math.floor((s[3] * 97.31 % 1) * 3)] });
  }
  star.set([0, 0, 0, 2, 0, 0, 0, 3], COUNT * 4); // the suns at both ends
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.setAttribute('aStar', new THREE.InstancedBufferAttribute(star, 4));
  geometry.instanceCount = COUNT + 2;
  const uniforms = {};
  for (const [name] of STARS_LAYOUT) uniforms[name] = { value: new THREE.Vector4() };
  const [flow, sunA, sunB, toneA, toneB] = STARS_LAYOUT.map(([name]) => uniforms[name].value);
  const common = `
    ${layoutGLSL(STARS_LAYOUT)}
    varying vec4 vSeg; varying vec4 vTint;
    ${toGLSL(starsSource)}`;
  const material = new THREE.ShaderMaterial({
    name: 'voyage stars',
    uniforms,
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute vec4 aStar;
      ${common}
      void main() {
        vSeg = starSeg(position, aStar);
        vTint = starTint(aStar);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(starPoint(position, aStar), 1.);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `
      #include <logdepthbuf_pars_fragment>
      ${common}
      void main() {
        #include <logdepthbuf_fragment>
        gl_FragColor = starLight(vSeg, vTint);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  material.forceSinglePass = true;
  webgpuPort('voyage-stars')?.(material);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Voyage stars';
  mesh.scale.setScalar(STARS_REACH);
  mesh.frustumCulled = mesh.visible = false;
  mesh.renderOrder = -7; // over the sky, under the veil and every world
  scene.add(mesh);
  const gasUniforms = { uVolume: { value: liteCloudNoiseTexture() } };
  for (const [name] of CLOUDS_LAYOUT) gasUniforms[name] = { value: new THREE.Vector4() };
  const [drift, ahead] = CLOUDS_LAYOUT.map(([name]) => gasUniforms[name].value);
  const gasMaterial = new THREE.ShaderMaterial({
    name: 'voyage clouds',
    uniforms: gasUniforms,
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `
      precision highp sampler3D;
      #include <logdepthbuf_pars_fragment>
      uniform sampler3D uVolume;
      ${layoutGLSL(CLOUDS_LAYOUT)}
      varying vec3 vDir;
      vec4 volumeAt(vec3 p) { return textureLod(uVolume, p, 0.); }
      ${toGLSL(cloudsSource)}
      void main() {
        #include <logdepthbuf_fragment>
        float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy + uDrift.w, vec2(.06711056, .00583715))));
        gl_FragColor = gasLight(normalize(vDir), grain);
      }`,
    transparent: true, premultipliedAlpha: true, depthWrite: false, side: THREE.BackSide,
  });
  webgpuPort('voyage-clouds')?.(gasMaterial);
  const gas = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), gasMaterial);
  gas.name = 'Voyage clouds';
  gas.scale.setScalar(1.1e11);
  gas.frustumCulled = gas.visible = false;
  gas.renderOrder = -6.5;
  scene.add(gas);
  drift.z = 72;
  let frame = 0, way = 0;
  const light = { direction: new THREE.Vector3(0, 1, 0), color: new THREE.Color(), power: 0 };
  let last = null;
  return {
    mesh, gas,
    /** How finely the clouds are marched. */
    set steps(n) { drift.z = n; },
    /** What the stars going by throw on the hull, in world directions. */
    light,
    /**
     * Runs once the camera is final. axis: world heading. pixel: radians one covers.
     * suns: up to two of { direction, radius, color, strength }, the one behind and the one ahead.
     */
    update(dt, voyage, { camera, axis, pixel = .001, suns = [] }) {
      const deep = voyage?.deep || 0;
      light.power = 0;
      mesh.visible = !!voyage?.plan?.cross; // drawn dark at first, so its pipeline is ready
      gas.visible = mesh.visible;
      if (!mesh.visible) { last = null; return; }
      if (voyage !== last) {
        last = voyage;
        flow.x = way = 0;
        ahead.w = Math.abs(axis.x * 7.13 + axis.y * 3.71 + axis.z * 5.17) % 1;
        mesh.quaternion.setFromUnitVectors(FORWARD, axis);
      }
      // Carry the frame along the curve, so the field never rolls with the ship.
      _axis.copy(FORWARD).applyQuaternion(mesh.quaternion);
      mesh.quaternion.premultiply(_q.setFromUnitVectors(_axis, axis)).normalize();
      mesh.position.copy(camera.position);
      gas.position.copy(camera.position);
      gas.quaternion.copy(mesh.quaternion);
      const speed = eyePace(voyage.rate) + .4 * voyage.surge;
      flow.x = (flow.x + dt * speed) % LENGTH;
      way += dt * speed;
      frame = (frame + 1) % 64;
      drift.x = way; drift.y = deep; drift.w = 5.588238 * frame;
      flow.y = speed * SHUTTER;
      flow.z = deep;
      flow.w = pixel;
      _q.copy(mesh.quaternion).invert();
      [[sunA, toneA], [sunB, toneB]].forEach(([dir, tone], i) => {
        const sun = suns[i];
        tone.w = sun ? sun.strength : 0;
        if (!sun) return;
        _v.copy(sun.direction).applyQuaternion(_q);
        dir.set(_v.x, _v.y, _v.z, sun.radius);
        tone.set(sun.color.r, sun.color.g, sun.color.b, sun.strength);
        if (i) ahead.set(sun.color.r, sun.color.g, sun.color.b, ahead.w);
      });
      if (deep < .02) return;
      // The strongest of the near ones, from the side it is on.
      light.color.setRGB(0, 0, 0);
      _axis.set(0, 0, 0);
      for (const s of close) {
        const z = ((s.z + flow.x / LENGTH) % 1) * LENGTH - AHEAD, d2 = s.x * s.x + s.y * s.y + z * z;
        if (d2 > .35) continue;
        const power = s.power * .012 / (d2 + .004);
        _axis.addScaledVector(_v.set(s.x, s.y, z), power / Math.sqrt(d2));
        light.color.r += s.tone.r * power; light.color.g += s.tone.g * power; light.color.b += s.tone.b * power;
        light.power += power;
      }
      if (light.power > 1e-4) {
        light.color.multiplyScalar(1 / light.power);
        light.direction.copy(_axis).normalize().applyQuaternion(mesh.quaternion);
        light.power *= .6 * deep;
      }
    },
    dispose() { scene.remove(mesh, gas); geometry.dispose(); material.dispose(); gas.geometry.dispose(); gasMaterial.dispose(); },
  };
}
