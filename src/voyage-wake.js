// The voyage drive made visible, in HALCYON body coordinates (metres, nose at
// -Z). A point of light gathers ahead of the bow; when it lets go, hair-fine
// filaments pour back around the hull and dust turns to needles. The real sky
// behind stays the sky: starflow and the transit pass do that part.
// One source runs on both renderers, see exhaust-shader.js for the subset.
import * as THREE from 'three';
import { toGLSL } from './halcyon/ship/exhaust-shader.js';
import { webgpuPort } from './webgpu/registry.js';

const FILAMENTS = 620, VEILS = 54, NEEDLES = 420;
const HAZE_END = FILAMENTS + VEILS;

export const wakeSource = /* wgsl */`
fn wakeHash(x: f32) -> f32 {
  return fract(sin(x * 12.9898 + 4.1414) * 43758.547);
}
fn wakeNoise(x: f32) -> f32 {
  let i: f32 = floor(x);
  let f: f32 = x - i;
  return mix(wakeHash(i), wakeHash(i + 1.0), f*f*(3.0-2.0*f));
}
// How far behind the bow, metres, a filament is at t. Dense at the root.
fn wakeReach(id: f32, t: f32) -> f32 {
  return t*t*mix(34.0, 150.0, wakeHash(id + 71.0));
}
// A filament leaves the bow point and bends back over the hull, wide enough
// for the wings and flat like them.
fn wakeLine(id: f32, d: f32) -> vec3f {
  let time: f32 = U.uTime.x;
  let k: f32 = .74 + 1.55*pow(wakeHash(id + 13.0), 2.2);
  // Sheaves with gaps between them, never an even fan.
  let even: f32 = id*2.399963;
  let a: f32 = even + .30*sin(even*3.0 + .7) + .13*sin(even*8.0 + 2.1) + .0016*d*sin(time*.9 + id);
  let r: f32 = k*sqrt(max(0.0, d)*(2.05 + .047*d));
  let sway: f32 = .0042*d*(wakeNoise(id*3.1 + d*.045 - time*7.0) - .5);
  return vec3f(cos(a)*r*(1.62 + sway), .045*d - .5 + sin(a)*r*(.72 + sway), d - 24.4);
}
fn needleAt(id: f32, t: f32) -> vec3f {
  let far: f32 = wakeHash(id + 7.0);
  let phase: f32 = fract(wakeHash(id) + U.uDust.x*(.62 + .7*wakeHash(id + 41.0))/1150.0);
  let a: f32 = id*2.399963;
  let r: f32 = 25.0 + 190.0*far*far;
  let len: f32 = U.uDust.y*(24.0 + 260.0*pow(wakeHash(id + 29.0), 4.0));
  return vec3f(cos(a)*r, sin(a)*r*.86 + 2.0, -980.0 + phase*1120.0 - t*len);
}
// eye: the camera in the same frame. p: across -1..1, along 0..1, strand.
fn wakePoint(p: vec3f, eye: vec3f) -> vec3f {
  let pixel: f32 = U.uFront.z;
  if (p.z < 0.0) {
    // The bow light always faces the eye.
    let c: vec3f = vec3f(0.0, -.5, -25.2);
    let n: vec3f = normalize(eye - c);
    let right: vec3f = normalize(cross(vec3f(0.0, 1.0, 0.0), n));
    let size: f32 = 46.0;
    return c + (right*p.x + cross(n, right)*(p.y*2.0 - 1.0))*size;
  }
  var here: vec3f = vec3f(0.0);
  var next: vec3f = vec3f(0.0);
  var wide: f32 = 1.25;
  if (p.z < ${HAZE_END}.0) {
    let d: f32 = wakeReach(p.z, p.y);
    here = wakeLine(p.z, d);
    next = wakeLine(p.z, d + .3 + d*.02);
    wide = .55 + .95*pow(wakeHash(p.z + 3.0), 3.0);
  } else {
    here = needleAt(p.z, p.y);
    next = here + vec3f(0.0, 0.0, 1.0);
    wide = .6 + .7*step(.93, wakeHash(p.z + 57.0));
  }
  let to: vec3f = eye - here;
  let side: vec3f = cross(next - here, to);
  var w: f32 = max(.004, max(1.25, wide)*pixel*length(to));
  if (p.z >= ${FILAMENTS}.0) {
    if (p.z < ${HAZE_END}.0) { w = .3 + .085*wakeReach(p.z, p.y); }
  }
  return here + side*(p.x*w/max(1e-5, length(side)));
}
fn wakeTint(p: vec3f, eye: vec3f) -> vec4f {
  let time: f32 = U.uTime.x;
  let charge: f32 = U.uTime.y;
  let rush: f32 = U.uTime.z;
  let surge: f32 = U.uTime.w;
  let inside: f32 = U.uFront.w;
  if (p.z < 0.0) { return vec4f(1.0); }
  let h: f32 = wakeHash(p.z + 19.0);
  // Keep the way ahead open: nothing burns close around the vanishing point.
  let iris: f32 = mix(.035, .16, inside);
  if (p.z < ${HAZE_END}.0) {
    let d: f32 = wakeReach(p.z, p.y);
    let at: vec3f = wakeLine(p.z, d);
    let sight: vec3f = normalize(at - eye);
    let clear: f32 = smoothstep(iris*.45, iris*1.9, length(sight.xy) + step(0.0, sight.z));
    let front: f32 = U.uFront.x;
    let released: f32 = U.uFront.y;
    // While charging, light runs in along the roots; under way it runs out.
    let inbound: f32 = exp(-d*(.40 - .16*charge))*charge*(.35 + .9*wakeNoise(p.z*7.0 + d*.6 + time*9.0));
    // Broken light racing aft, on strands that come and go.
    let bead: f32 = smoothstep(.38, .96, wakeNoise(p.z*11.0 + d*.034 - time*(15.0 + 9.0*h)));
    let life: f32 = smoothstep(.30, .72, wakeNoise(p.z*5.3 + time*(.5 + .5*h)));
    let hold: f32 = mix(1.0, .04 + .62*life, U.uMore.x);
    let run: f32 = (.07 + 1.5*bead)*hold*(1.0 - smoothstep(front - 9.0, front, d));
    let lip: f32 = 2.6*surge*exp(-abs(front - d)*.16);
    let open: f32 = smoothstep(released - 14.0, released, d);
    let fade: f32 = (1.0 - smoothstep(.62, 1.0, p.y))*(.30 + .70*exp(-d*.030));
    let near: f32 = smoothstep(2.0, 14.0, distance(eye, at))*clear;
    let fine: f32 = min(1.0, (.55 + .95*pow(wakeHash(p.z + 3.0), 3.0))/1.25);
    let bright: f32 = (.22 + 1.6*pow(h, 6.0))*fine*mix(1.0, .62*smoothstep(3.0, 30.0, d), inside);
    if (p.z >= ${FILAMENTS}.0) {
      // Soft streaked mist between the strands, violet to one side, teal to the other.
      let roll: f32 = wakeNoise(p.z*3.7 + d*.018 - time*(2.2 + 2.0*h));
      let mist: f32 = mix(.040, .022, inside)*roll*roll*smoothstep(.0, .12, p.y)*(1.0 - smoothstep(.35, 1.0, p.y));
      let veil: vec3f = mix(vec3f(.30, .20, .95), vec3f(.08, .50, .88), smoothstep(-.5, .5, at.x/max(1.0, d*.5)));
      return vec4f(veil, mist*near*open*(rush + 1.6*surge)*(1.0 - smoothstep(front - 9.0, front, d)));
    }
    let a: f32 = (inbound*1.3*(1.0 - rush) + (run + lip)*rush*open)*fade*near*bright;
    let root: f32 = exp(-d*.085);
    let cool: vec3f = mix(vec3f(.17, .36, 1.0), vec3f(.62, .86, 1.0), root);
    let late: vec3f = mix(cool, vec3f(.44, .23, 1.0), smoothstep(26.0, 95.0, d)*.75);
    // A few strands burn warm where the field sheds.
    let warm: f32 = step(.88, wakeHash(p.z + 83.0))*smoothstep(12.0, 60.0, d);
    return vec4f(mix(late, vec3f(1.0, .42, .16), warm)*(1.0 + 1.6*root), a);
  }
  let head: vec3f = needleAt(p.z, 0.0);
  let phase: f32 = (head.z + 980.0)/1120.0;
  let star: f32 = step(.9, wakeHash(p.z + 57.0));
  let a: f32 = smoothstep(.0, .22, phase)*(1.0 - smoothstep(.93, 1.0, phase))
    *(.08 + .26*h*h + 1.1*star)*rush*(.55 + .45*U.uDust.z)
    *smoothstep(4.0, 40.0, length(head.xy - eye.xy));
  // Each needle is a short spectrum, blue at its head.
  let hue: vec3f = mix(vec3f(.55, .78, 1.0), mix(vec3f(.36, .42, 1.0), vec3f(1.0, .55, .34), step(.55, h)), p.y);
  return vec4f(mix(hue, vec3f(1.0), .55*star*(1.0 - p.y)), a);
}
fn wakeLight(uv: vec2f, tint: vec4f, kind: f32) -> vec4f {
  let charge: f32 = U.uTime.y;
  let rush: f32 = U.uTime.z;
  let surge: f32 = U.uTime.w;
  let flare: f32 = U.uDust.w;
  if (kind < 0.0) {
    let q: vec2f = vec2f(uv.x, uv.y*2.0 - 1.0);
    let r: f32 = length(q);
    let power: f32 = 1.05*charge*(1.0 - .4*rush) + .62*rush + 3.6*surge + 4.2*flare;
    let edge: f32 = 1.0 - smoothstep(.55, 1.0, r);
    let core: f32 = exp(-r*r*(520.0 - 260.0*min(1.0, surge + flare)));
    let halo: f32 = .20*exp(-r*11.0) + .055*exp(-r*4.2);
    // Anamorphic line, thin and long, only when the light is strong.
    let line: f32 = exp(-abs(q.y)*120.0 - abs(q.x)*3.6)*.34*min(1.0, charge);
    let light: vec3f = vec3f(.80, .93, 1.0)*core*3.2 + vec3f(.20, .46, 1.0)*halo*2.1 + vec3f(.25, .55, 1.0)*line;
    return vec4f(light, power*edge*(1.0 - .92*U.uFront.w));
  }
  var along: f32 = 1.0;
  if (kind >= ${HAZE_END}.0) { along = smoothstep(.0, .05, uv.y)*pow(1.0 - uv.y, 1.6)*1.5; }
  return vec4f(tint.xyz*1.9, tint.w*along*exp(-uv.x*uv.x*3.4));
}
`;

/** What the voyage does to the sky, the lens and the seat (see transit.js). */
export function voyageChannels(voyage, out) {
  const { glow, rush, surge, flare, pace } = voyage;
  out.streak = .36 * rush * (.4 + .6 * pace) + .95 * surge;
  out.aberr = .20 * rush * pace + .34 * surge - .10 * glow - .12 * flare;
  out.doppler = .55 * rush * (.35 + .65 * pace);
  out.blur = .10 * glow * glow + .09 * rush * (.4 + .6 * pace) + .22 * surge + .24 * flare;
  out.fold = .16 * glow * glow + .10 * rush - .10 * surge;
  out.flash = .26 * glow * glow * (1 - rush) + .10 * rush + 1.15 * surge + 1.25 * flare;
  out.colorMix = 1;
  out.fov = -2.2 * glow * (1 - rush) + rush * (7 + 5 * pace) + 9 * surge - 5 * flare;
  out.kick = 1.7 * surge - 1.5 * flare;
  out.hull = Math.min(1, glow + rush + surge + flare);
}

export const WAKE_LAYOUT = [['uTime', 'vec4f'], ['uFront', 'vec4f'], ['uDust', 'vec4f'], ['uMore', 'vec4f']];

export function createVoyageWake(layer) {
  const pos = [], indices = [];
  function strip(id, rows) {
    const base = pos.length / 3;
    for (let j = 0; j <= rows; j++) {
      pos.push(-1, j / rows, id, 1, j / rows, id);
      if (j) indices.push(base + j * 2 - 2, base + j * 2 - 1, base + j * 2 + 1, base + j * 2 + 1, base + j * 2, base + j * 2 - 2);
    }
  }
  strip(-1, 1);
  for (let i = 0; i < HAZE_END; i++) strip(i, i < FILAMENTS ? 34 : 16);
  for (let i = 0; i < NEEDLES; i++) strip(HAZE_END + i, 1);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setIndex(indices);
  const uniforms = Object.fromEntries(WAKE_LAYOUT.map(([name]) => [name, { value: new THREE.Vector4() }]));
  const [time, front, dust, more] = WAKE_LAYOUT.map(([name]) => uniforms[name].value);
  const common = 'uniform vec4 uTime, uFront, uDust, uMore; varying vec2 vAt; varying vec4 vTint; varying float vKind;\n' + toGLSL(wakeSource);
  const material = new THREE.ShaderMaterial({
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
        gl_FragColor = wakeLight(vAt, vTint, vKind);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
  });
  material.forceSinglePass = true;
  webgpuPort('voyage-wake')?.(material);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'Voyage wake';
  mesh.frustumCulled = mesh.visible = false;
  mesh.renderOrder = 9;
  if (layer !== undefined) mesh.layers.set(layer);
  let reach = 0, travel = 0, settled = 0;
  return {
    mesh,
    /** voyage: the flight in progress or null. `pixel`: metres per pixel at one metre. */
    update(dt, voyage, { pixel = .001, cockpit = false } = {}) {
      const { glow = 0, rush = 0, surge = 0, flare = 0, flareAge = 10, pace = 0 } = voyage || {};
      mesh.visible = Math.max(glow, rush, surge, flare) > .004;
      if (!mesh.visible) { reach = 0; return; }
      time.x = (time.x + dt) % 3600;
      time.y = glow; time.z = rush; time.w = surge;
      reach = rush > .001 ? Math.min(170, reach + dt * (90 + reach * 7)) : 0;
      travel += dt * (700 + 3600 * pace) * rush;
      front.set(reach, flareAge < 9 ? flareAge * 230 : 0, pixel, cockpit ? 1 : 0);
      // The first seconds burn at full strength, then the wake settles.
      settled = rush > .001 && surge < .05 ? settled + (1 - settled) * (1 - Math.exp(-dt * .9)) : 0;
      more.x = settled;
      dust.set(travel % 1e6, .15 + 1.15 * rush * (.35 + .65 * pace) + 1.1 * surge, pace, flare);
    },
    dispose() { geometry.dispose(); material.dispose(); },
  };
}
