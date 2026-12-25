// What the voyage drive throws off, in HALCYON body coordinates (metres, nose
// at -Z): the light at the bow, fibres as fine as hair shed from the wing tips
// and fins, and a few needles of dust going by. The bent skin round the hull is
// a pass over the finished picture (voyage-shell.js); the wide flow behind it
// all is the sky's part (voyage-veil.js).
// One source runs on both renderers, see exhaust-shader.js for the subset.
import * as THREE from 'three';
import { toGLSL } from './halcyon/ship/exhaust-shader.js';
import { createVoyageLines } from './voyage-lines.js';
import { createVoyageShell, hullSampler } from './voyage-shell.js';
import { layoutGLSL, voyageNoise } from './voyage-veil.js';
import { webgpuPort } from './webgpu/registry.js';

// Strips are told apart by the third coordinate of their vertices: the light
// at the bow, a soft sheath for each bundle of fibres, the fibres, the needles
// of dust, and the lines that come out of the dark at the jump.
const BUNDLES = 6, FIBRES = 84, NEEDLES = 60, LINES = 190;
const FIBRE = 10, NEEDLE = 100, LINE = 200;

export const wakeSource = /* wgsl */`
fn wakeHash(x: f32) -> f32 {
  return fract(sin(x * 12.9898 + 4.1414) * 43758.547);
}
// Where a sheath of light leaves the hull: wing tips, fin tops, nacelle corners.
fn trailRoot(id: f32) -> vec3f {
  let side: f32 = 1.0 - 2.0*(id - 2.0*floor(id*.5));
  if (id < 1.5) { return vec3f(U.uTip.x*side, U.uTip.y, U.uTip.z); }
  if (id < 3.5) { return vec3f(8.38*side, 5.66, 16.75); }
  return vec3f(9.2*side, .55, 16.3);
}
fn trailAt(id: f32, t: f32) -> vec3f {
  if (id < ${BUNDLES}.0) {
    let d: f32 = t*t*U.uTrail.x;
    return trailRoot(id) + vec3f(0.0, 0.0, d);
  }
  let one: f32 = wakeHash(id);
  let two: f32 = wakeHash(id + 31.0);
  let reach: f32 = .30 + 1.15*wakeHash(id + 63.0)*wakeHash(id + 63.0);
  let d: f32 = t*t*U.uTrail.x*reach;
  // A lazy sway, and now and then the kink of a discharge running down it.
  let clock: f32 = U.uTime.x;
  let lazy: vec2f = vec2f(sin(d*.13 - clock*3.1 + one*40.0), sin(d*.17 - clock*2.7 + two*40.0));
  let kink: vec2f = vec2f(sin(d*.61 - clock*19.0 + two*60.0)*sin(d*.23 - clock*7.0), sin(d*.74 - clock*23.0 + one*60.0)*sin(d*.19 - clock*6.0));
  let live: f32 = step(.86, two);
  let off: vec2f = lazy*.0016*d + kink*(.0008 + .010*live)*min(d, 14.0);
  // One in five from a wing tip or a fin, the rest side by side along her stern.
  let side: f32 = 1.0 - 2.0*(id - 2.0*floor(id*.5));
  var root: vec3f = vec3f(side*9.2*sqrt(one), mix(-1.6, 2.6, two), 15.4 + .9*one);
  if (wakeHash(id + 97.0) > .80) { root = trailRoot(id - ${BUNDLES}.0*floor(id/${BUNDLES}.0)) + vec3f(one - .5, two - .5, 0.0)*.5; }
  return root + vec3f(off.x, off.y, d);
}
fn needleAt(id: f32, t: f32) -> vec3f {
  let far: f32 = wakeHash(id + 7.0);
  let phase: f32 = fract(wakeHash(id) + U.uDust.x*(.75 + .5*wakeHash(id + 41.0))/1700.0);
  let a: f32 = id*2.399963 + .7*wakeHash(id + 5.0);
  let r: f32 = 34.0 + 230.0*far;
  let len: f32 = U.uDust.y*(50.0 + 240.0*pow(wakeHash(id + 29.0), 2.5));
  return vec3f(cos(a)*r, sin(a)*r*.86 + 2.0, -1500.0 + phase*1700.0 - t*len);
}
// At the jump they leave one ring far ahead and are past within the second.
fn lineAt(id: f32, t: f32) -> vec3f {
  let a: f32 = id*2.399963;
  let r: f32 = 46.0 + 330.0*wakeHash(id + 3.0)*wakeHash(id + 3.0);
  let run: f32 = max(0.0, U.uTrail.y - .30*wakeHash(id + 11.0));
  let head: f32 = -2300.0 + 5200.0*run*(.55 + run);
  return vec3f(cos(a)*r, sin(a)*r + 2.0, head - t*(40.0 + 620.0*min(1.0, run*1.7)));
}
// eye: the camera in the same frame. p: across, along 0..1, strip.
fn wakePoint(p: vec3f, eye: vec3f) -> vec3f {
  let pixel: f32 = U.uDust.w;
  if (p.z < 0.0) {
    let c: vec3f = vec3f(0.0, -.35, -21.6);
    let n: vec3f = normalize(eye - c);
    let right: vec3f = normalize(cross(vec3f(0.0, 1.0, 0.0), n));
    return c + (right*p.x + cross(n, right)*(p.y*2.0 - 1.0))*7.0;
  }
  var here: vec3f = vec3f(0.0);
  var next: vec3f = vec3f(0.0);
  var w: f32 = 0.0;
  if (p.z < ${NEEDLE}.0 - .5) {
    here = trailAt(p.z, p.y);
    next = trailAt(p.z, p.y + .004);
    let d: f32 = p.y*p.y*U.uTrail.x;
    w = .16 + .030*d;
    if (p.z > ${FIBRE}.0 - .5) { w = max(.012 + .0006*d, 1.15*pixel*dot(here - eye, U.uAhead.xyz)); }
  } else {
    // Never thinner than the screen can hold. One in seven burns, with a halo.
    if (p.z < ${LINE}.0 - .5) { here = needleAt(p.z, p.y); } else { here = lineAt(p.z, p.y); }
    next = here + vec3f(0.0, 0.0, 1.0);
    // By depth, which runs evenly along a line, so it keeps its width going by.
    w = 1.35*pixel*dot(here - eye, U.uAhead.xyz);
    if (p.z < ${LINE}.0 - .5) { w = w*mix(1.0, 9.0, step(.86, wakeHash(p.z + 57.0))); }
  }
  let side: vec3f = cross(next - here, eye - here);
  return here + side*(p.x*w/max(1e-5, length(side)));
}
// Slow things per vertex: how strong this piece is, and how it is seen.
fn wakeTint(p: vec3f, eye: vec3f) -> vec4f {
  let inside: f32 = U.uTrail.w;
  if (p.z < 0.0) { return vec4f(0.0); }
  if (p.z < ${NEEDLE}.0 - .5) {
    let d: f32 = p.y*p.y*U.uTrail.x;
    let near: f32 = smoothstep(3.0, 13.0, distance(eye, trailAt(p.z, p.y)));
    let h: f32 = wakeHash(p.z + 83.0);
    let level: f32 = .02 + .26*h*h*h*h;
    return vec4f(d, near*(1.0 - inside)*level, h, 0.0);
  }
  if (p.z > ${LINE}.0 - .5) {
    let run: f32 = U.uTrail.y;
    let h: f32 = wakeHash(p.z + 19.0);
    let at: vec3f = lineAt(p.z, 0.0);
    let shy: f32 = smoothstep(.03, .16, length(at.xy)/max(1.0, distance(at, eye)));
    return vec4f((.12 + .88*h*h*h)*smoothstep(.0, .10, run)*(1.0 - smoothstep(.55, 1.05, run))*shy, .55 + .45*h, 0.0, 0.0);
  }
  let head: vec3f = needleAt(p.z, 0.0);
  let phase: f32 = (head.z + 1500.0)/1700.0;
  let h: f32 = wakeHash(p.z + 19.0);
  let bright: f32 = step(.86, wakeHash(p.z + 57.0));
  // Most stay quiet. None clutter the way ahead.
  let level: f32 = .13 + .34*h*h + .75*bright;
  let clear: f32 = smoothstep(.10, .42, length(head.xy)/max(1.0, distance(head, eye)));
  return vec4f(level*smoothstep(.0, .3, phase)*clear*(1.0 - smoothstep(.96, 1.0, phase)), h, bright, 0.0);
}
fn wakeLight(uv: vec2f, tint: vec4f, kind: f32, gx: vec2f, gy: vec2f) -> vec4f {
  let time: f32 = U.uTime.x;
  let charge: f32 = U.uTime.y;
  let rush: f32 = U.uTime.z;
  let surge: f32 = U.uTime.w;
  let flare: f32 = U.uDust.z;
  if (kind < 0.0) {
    let q: vec2f = vec2f(uv.x, uv.y*2.0 - 1.0);
    let r: f32 = length(q);
    let power: f32 = (.75*charge*charge*(1.0 - .75*rush) + .13*rush + 1.5*surge + 1.3*flare)*(1.0 - .9*U.uTrail.w);
    // A hard point, a soft foot, and the faint cross a lens draws on it.
    let core: f32 = 1.0/(1.0 + r*r*5200.0);
    let foot: f32 = .020*exp(-r*5.5);
    let blade: f32 = .05*exp(-abs(q.y)*85.0 - abs(q.x)*4.2);
    return vec4f(vec3f(.80, .92, 1.0)*(core*3.4 + blade) + vec3f(.16, .42, .90)*foot, 1.0)*vec4f(vec3f(power*(1.0 - smoothstep(.65, 1.0, r))), 1.0);
  }
  if (kind < ${FIBRE}.0 - .5) {
    let across: f32 = exp(-uv.x*uv.x*4.5)*(1.0 - smoothstep(.75, 1.0, abs(uv.x)));
    let root: f32 = exp(-tint.x*.9);
    let fade: f32 = exp(-tint.x*.060)*(1.0 - smoothstep(.65, 1.0, uv.y));
    return vec4f((vec3f(.050, .105, .260)*fade*.055 + vec3f(.40, .66, 1.0)*root*.10)*across*(tint.y/(.02 + .26*tint.z*tint.z*tint.z*tint.z))*(U.uTip.w + 1.1*surge), 1.0);
  }
  if (kind < ${NEEDLE}.0 - .5) {
    // Current runs down each fibre in its own broken train.
    let lane: f32 = kind*.1373;
    let run: vec4f = noiseAt(vec2f(lane, tint.x*.0125 - time*1.15), vec2f(0.0, 0.0), vec2f(0.0, .004));
    let fine: vec4f = noiseAt(vec2f(lane + .5, tint.x*.034 - time*2.3), vec2f(0.0, 0.0), vec2f(0.0, .008));
    let pulse: f32 = .05 + 1.7*smoothstep(.46, .82, run.w)*(.10 + 1.25*fine.w*fine.w);
    let across: f32 = exp(-uv.x*uv.x*3.2);
    let hot: f32 = exp(-tint.x*.55);
    let fade: f32 = exp(-tint.x*.036)*(1.0 - smoothstep(.55, 1.0, uv.y));
    let tone: vec3f = mix(vec3f(.15, .27, .78), vec3f(.78, .91, 1.0), clamp(.70*hot + .75*tint.z*tint.z*pulse, 0.0, 1.0));
    return vec4f(tone*tint.y*across*fade*(pulse + .9*hot)*(1.5*U.uTip.w + 1.3*surge), 1.0);
  }
  // A needle: a clean head that thins away for most of its length.
  let along: f32 = smoothstep(.0, .05, uv.y)*(1.0 - uv.y)*(1.0 - uv.y);
  if (kind > ${LINE}.0 - .5) {
    return vec4f(mix(vec3f(.36, .60, 1.0), vec3f(.92, .97, 1.0), tint.x)*tint.x*along*exp(-uv.x*uv.x*3.2)*2.4, 1.0);
  }
  let wide: f32 = mix(1.0, 9.0, tint.z);
  let thin: f32 = uv.x*wide;
  let ends: f32 = (uv.y - .10)*3.4;
  let halo: f32 = tint.z*.055*exp(-uv.x*uv.x*7.0 - ends*ends)*(1.0 - smoothstep(.8, 1.0, abs(uv.x)));
  // Barely tinted: green, rose or plain white.
  var tone: vec3f = mix(vec3f(.80, 1.0, .92), vec3f(1.0, .88, .90), step(.4, tint.y));
  tone = mix(tone, vec3f(.84, .93, 1.0), step(.6, tint.y));
  return vec4f((tone*along*exp(-thin*thin*3.2) + vec3f(.20, .46, 1.0)*halo)*tint.x*U.uTrail.z*2.3, 1.0);
}
`;

/** What the voyage does to the sky, the lens and the seat (see transit.js). */
const lerp = (a, b, k) => a + (b - a) * k;

export function voyageChannels(voyage, out) {
  const { glow, rush, surge, flare, flareAge, pace, deep = 0, clench = 0 } = voyage;
  // Before a planet she is caught: everything leans forward against the brakes, is
  // thrown on as she stands, and swings back once.
  const caught = voyage.plan?.dash && flareAge < 1.6;
  const hit = caught ? Math.min(1, flareAge / .04) * Math.exp(-5 * flareAge) : 0;
  const held = caught ? Math.exp(-12 * flareAge) : 1;
  const sway = caught ? Math.exp(-4.5 * flareAge) * Math.sin(15 * flareAge) : 0;
  // The stars stretch for the length of the jump, then sink behind the veil.
  const jump = surge * (1 - .55 * rush);
  out.streak = .95 * jump;
  out.aberr = .10 * rush * pace + .34 * surge - .08 * glow + .16 * clench + .30 * hit;
  out.doppler = .22 * rush + .3 * jump;
  // Between two systems the veil parts and the sky is there again, but for the
  // moment in which it is exchanged for the one over the other system.
  const away = voyage.plan?.cross ? (voyage.s - voyage.plan.cross) / Math.max(1, voyage.speed) : 9;
  out.sky = lerp(1 - .34 * glow * glow * (1 - rush) - .80 * rush * (1 - .8 * jump), .85, deep) * (1 - Math.exp(-(away * away) / .16));
  out.blur = .05 * glow * glow + .03 * rush + .20 * surge + .08 * flare + .10 * clench + .26 * hit;
  out.fold = .15 * glow * glow * (1 - rush) + .02 * rush;
  out.flash = .30 * surge + .12 * flare + .40 * hit;
  out.colorMix = 1;
  out.fov = -2.6 * glow * (1 - rush) + rush * held * (6 + 6 * pace) + 5 * deep + 10 * surge + 4 * clench * held - (caught ? 7 * hit : 5 * flare);
  out.kick = 1.8 * surge - 2.4 * clench - (caught ? 2.2 * sway : 1.4 * flare);
  out.nod = -.008 * clench - .020 * sway;
  out.hull = Math.min(1, glow + rush + surge + flare);
}

export const WAKE_LAYOUT = [
  ['uTime', 'vec4f'],   // seconds, charge, rush, surge
  ['uTip', 'vec4f'],    // starboard wing tip, strength of the trails
  ['uTrail', 'vec4f'],  // trail length, seconds since the jump, strength of the needles, in the cockpit
  ['uDust', 'vec4f'],   // travel, needle length, flare, metres a pixel covers at one metre
  ['uAhead', 'vec4f'],  // view direction, shared with the skin
];

/** hull: parts for the distance field, see voyage-shell.js. */
export function createVoyageWake(hull) {
  const shell = createVoyageShell(hull);
  const pos = [], indices = [];
  function sheet(id, columns, rows, from = -1) {
    const base = pos.length / 3, row = columns + 1;
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= columns; i++) {
      pos.push(from + (1 - from) * i / columns, j / rows, id);
      if (!i || !j) continue;
      const b = base + j * row + i;
      indices.push(b - row - 1, b - row, b, b, b - 1, b - row - 1);
    }
  }
  sheet(-1, 1, 1);
  for (let i = 0; i < BUNDLES; i++) sheet(i, 2, 24);
  for (let i = 0; i < FIBRES; i++) sheet(FIBRE + i, 1, 128);
  for (let i = 0; i < NEEDLES; i++) sheet(NEEDLE + i, 1, 1);
  for (let i = 0; i < LINES; i++) sheet(LINE + i, 1, 1);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setIndex(indices);
  const uniforms = { uNoise: { value: voyageNoise() } };
  for (const [name] of WAKE_LAYOUT) uniforms[name] = { value: new THREE.Vector4() };
  uniforms.uAhead = shell.uniforms.uAhead;
  const [time, tip, trail, dust] = WAKE_LAYOUT.map(([name]) => uniforms[name].value);
  const common = `
    ${layoutGLSL(WAKE_LAYOUT)}
    uniform sampler2D uNoise;
    varying vec2 vAt; varying vec4 vTint; varying float vKind;
    vec4 noiseAt(vec2 uv, vec2 dx, vec2 dy) { return textureGrad(uNoise, uv, dx, dy); }
    ${toGLSL(wakeSource).replaceAll('atan2(', 'atan(')}`;
  const material = new THREE.ShaderMaterial({
    name: 'voyage wake',
    uniforms,
    vertexShader: common + `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main() {
        vec3 eye = (cameraPosition - modelMatrix[3].xyz) * mat3(modelMatrix);
        vAt = position.xy;
        vKind = position.z;
        vTint = wakeTint(position, eye);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(wakePoint(position, eye), 1.);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: common + `
      #include <logdepthbuf_pars_fragment>
      void main() {
        #include <logdepthbuf_fragment>
        gl_FragColor = wakeLight(vAt, vTint, vKind, dFdx(vAt), dFdy(vAt));
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  material.forceSinglePass = true;
  webgpuPort('voyage-wake')?.(material);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Voyage wake';
  mesh.frustumCulled = mesh.visible = false;
  mesh.renderOrder = 9;
  const lines = createVoyageLines(hullSampler(shell.uniforms.uHull.value), shell.uniforms.uAhead);
  mesh.add(lines.mesh);
  const { uClock, uReach, uLens } = lines.uniforms;
  let travel = 0, linger = 0, since = 9, ran = 0, came = 0;
  return {
    mesh, shell,
    /** voyage: the flight in progress or null. `pixel`: metres per pixel at one metre. sweep: of the wings, degrees. */
    update(dt, voyage, { pixel = .001, cockpit = false } = {}, sweep = 0) {
      const { glow = 0, rush = 0, surge = 0, flare = 0, flareAge = 10, pace = 0, deep = 0, gearAge = 0 } = voyage || {};
      const spark = flareAge < 1.5 ? (1 - flareAge / 1.5) ** 1.5 : 0;
      // Fibres hang at the wing tips for a moment after the drive lets go.
      linger = Math.max(rush, linger * Math.exp(-dt * (rush > linger ? 0 : 1.9)));
      shell.update(dt, { glow, rush, surge, pace, linger, spark });
      mesh.visible = Math.max(glow, rush, surge, flare, linger - .012) > .004;
      if (!mesh.visible) { linger = 0; since = 9; came = 0; return; }
      time.set((time.x + dt) % 3600, glow, rush, surge);
      const a = THREE.MathUtils.degToRad(sweep), c = Math.cos(a), s = Math.sin(a);
      // Pivot at (8.15, 3.1), tip 9.75 out and 7.3 back with the wing spread.
      tip.set(8.15 + 9.75 * c - 7.3 * s, .86, 3.1 + 9.75 * s + 7.3 * c, linger);
      if (surge > .001 && since > (gearAge && gearAge < .1 ? 1 : 3)) since = 0;
      since += dt;
      // Between the stars there is no dust, the stars themselves go by.
      trail.set(10 + 58 * linger, since, rush * (1 - deep), cockpit ? 1 : 0);
      travel += dt * (900 + 4200 * pace) * rush;
      // The sparks: a few short ones at first, a storm of them as the charge fills,
      // at the jump long bright rods, and under way one now and then.
      // As the ship is caught they shoot back into the bow.
      const wait = glow * (1 - rush), jump = Math.max(surge, 1 - since / .5);
      const recoil = voyage?.plan?.dash && flareAge < .5 ? 1 - flareAge / .5 : 0;
      ran = (ran + dt * (24 + 150 * wait + 900 * jump + 210 * rush - 900 * recoil)) % 1e5;
      came = Math.min(240, came + dt * (6 + 110 * wait + 900 * Math.max(jump, rush)));
      uClock.value.set(time.x, ran, 1.7 + 4.5 * wait + 46 * jump + 9 * rush * (1 - jump) + 14 * recoil, Math.min(1, .10 + .62 * wait * wait + .85 * jump + .035 * rush + .6 * recoil * recoil));
      uReach.value.set(came, 5 + 20 * wait + 60 * rush, 1.5 * Math.sqrt(wait) + 2.6 * jump + .55 * rush * (1 - jump) + 2.4 * recoil * recoil, 1 - .75 * jump);
      uLens.value.set(pixel, cockpit ? 0 : 1, .5 * jump, 0);
      dust.set(travel % 1e7, .25 + .75 * rush * (.4 + .6 * pace) + .5 * surge, flare, pixel);
    },
    dispose() { geometry.dispose(); material.dispose(); lines.dispose(); shell.dispose(); },
  };
}
