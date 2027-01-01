// The living ring by itself, in the game's own renderer and print (tools/habitat-lab.mjs).
// One can walk from the bed to the lift, ride it down and step out into A01.
import * as THREE from 'three';
import { WebGPURenderer, RenderTarget, DepthTexture, FloatType, HalfFloatType, MeshBasicNodeMaterial, QuadMesh } from 'three/webgpu';
import { renderOutput, texture, uniform, uv, wgslFn } from 'three/tsl';
import '/src/webgpu/world/index.js';
import { WgslWorldRenderer } from '/src/webgpu/world/wgsl-mesh.js';
import { BloomPassWebGPU } from '/src/webgpu/post/bloom-pass.js';
import { GradePassWebGPU } from '/src/webgpu/post/grade/grade-pass.js';
import { loadHabitat } from '/src/station/habitat/index.js';
import { TIMES, LENGTH, gone, leaf } from '/src/station/habitat/ride.js';
import { free, step } from '/src/station/habitat/walk.js';

const V3 = THREE.Vector3, { sin, cos, min, max, PI } = Math, $ = (id) => document.getElementById(id), query = new URLSearchParams(location.search), rad = PI / 180;
const say = (text) => { $('say').textContent = text; $('say').classList.toggle('off', !text); };
if (!navigator.gpu) { say('这个浏览器不支持 WebGPU，请用新版 Chrome 或 Edge 打开。'); throw new Error('no WebGPU'); }
const renderer = new WebGPURenderer({ antialias: false, reversedDepthBuffer: true, alpha: false });
renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.NoToneMapping; renderer.autoClear = false; await renderer.init();
const canvas = renderer.domElement, bad = []; canvas.tabIndex = 0; document.body.prepend(canvas);
renderer.backend.device.addEventListener('uncapturederror', (e) => { bad.push(e.error.message); console.error(e.error.message); });
const world = new WgslWorldRenderer(renderer), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(62, 1, .03, 4000); scene.add(camera);

// ---- the world outside: a planet of seas and weather by day, where the bake had it
const S = { inverse: uniform(new THREE.Matrix4()), sun: uniform(new V3()), planet: uniform(new V3()), size: uniform(sin(52 * rad)), gain: uniform(1) };
const SKY = wgslFn(`fn heaven(at: vec2f, inverse: mat4x4f, sun: vec3f, c: vec3f, s: f32, gain: f32) -> vec4f {
  let q = inverse * vec4f(at.x * 2.0 - 1.0, 1.0 - at.y * 2.0, 0.5, 1.0); let d = normalize(q.xyz);
  var out = vec3f(0.0);
  let grid = floor(d * 210.0); let seed = fract(sin(dot(grid, vec3f(12.99, 78.23, 37.72))) * 43758.5453); let local = fract(d * 210.0) - 0.5;
  out += vec3f(0.9, 0.95, 1.0) * step(0.9965, seed) * smoothstep(0.24, 0.0, length(local)) * (0.10 + 1.1 * pow(fract(seed * 977.0), 7.0));
  let dc = dot(d, c); let disc = dc * dc - (1.0 - s * s); let rim = select(1.0, sqrt(max(1.0 - dc * dc, 0.0)) - s, dc > 0.0);
  let side = normalize(d - c * dc); let lit = dot(normalize(side * 0.9 - c * 0.35), sun);
  let day = smoothstep(-0.30, 0.45, lit);
  if (disc > 0.0 && dc > 0.0) {
    let t = dc - sqrt(disc); let p = (d * t - c) / s; let nl = dot(p, sun); let nv = max(dot(p, -d), 0.0);
    let warp = vec3f(cloudy(p * 3.1), cloudy(p * 3.1 + 7.0), cloudy(p * 3.1 + 13.0)) - 0.5;
    let land = smoothstep(0.53, 0.58, cloudy(p * 2.3 + warp * 0.5 + 3.0)); let rough = cloudy(p * 21.0);
    var ground = mix(vec3f(0.012, 0.040, 0.085), mix(vec3f(0.070, 0.082, 0.045), vec3f(0.19, 0.145, 0.095), smoothstep(0.35, 0.7, rough)), land);
    let bands = cloudy(vec3f(p.x, p.y * 2.1, p.z) * 4.0 + warp * 2.6); let small = cloudy(p * 26.0 + warp * 6.0) * 0.6 + cloudy(p * 71.0 + warp * 9.0) * 0.4;
    let cloud = smoothstep(0.46, 0.74, bands * 0.68 + small * 0.34);
    let h = normalize(sun - d); let glint = (1.0 - land) * pow(max(dot(p, h), 0.0), 60.0) * 0.55;
    var body = ground * max(nl, 0.0) * 2.3 + vec3f(1.0, 0.86, 0.66) * glint * (1.0 - cloud) * smoothstep(0.0, 0.2, nl);
    body = mix(body, vec3f(0.92, 0.95, 1.0) * (max(nl, 0.0) * 1.75 * (0.7 + 0.5 * small)), cloud * 0.94);
    let air = 1.0 - exp(-0.13 / max(nv, 0.05)); let dusk = smoothstep(0.32, 0.0, nl) * smoothstep(-0.22, 0.02, nl);
    body = mix(body, mix(vec3f(0.17, 0.38, 0.86), vec3f(0.95, 0.42, 0.16), dusk * 0.75) * smoothstep(-0.12, 0.5, nl) * 1.35, air * 0.9);
    out = body;
  } else { out += vec3f(0.24, 0.52, 1.0) * (exp(-max(rim, 0.0) * 150.0) * 1.15 + exp(-max(rim, 0.0) * 34.0) * 0.10) * day; }
  out += vec3f(1.0, 0.95, 0.88) * (smoothstep(0.99995, 0.99999, dot(d, sun)) * 60.0 + pow(max(dot(d, sun), 0.0), 900.0) * 0.9);
  return vec4f(out * gain, 1.0);
}`, [wgslFn(`fn cloudy(q: vec3f) -> f32 {
  var p = q; var sum = 0.0; var a = 0.5;
  for (var i = 0; i < 5; i++) { let c = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
    var v = 0.0; for (var k = 0; k < 8; k++) { let o = vec3f(f32(k & 1), f32((k >> 1) & 1), f32((k >> 2) & 1)); var h = fract((c + o) * 0.1031); h += dot(h, h.zyx + 31.32); let w = mix(1.0 - u, u, o); v += fract((h.x + h.y) * h.z) * w.x * w.y * w.z; }
    sum += v * a; a *= 0.5; p = p * 2.03 + 17.1; }
  return sum / 0.97; }`)]);
const skyMaterial = new MeshBasicNodeMaterial(); skyMaterial.depthTest = skyMaterial.depthWrite = false; skyMaterial.fragmentNode = SKY({ at: uv(), inverse: S.inverse, sun: S.sun, c: S.planet, s: S.size, gain: S.gain }); const skyQuad = new QuadMesh(skyMaterial);
const toward = (azimuth, elevation) => new V3(sin(azimuth * rad) * cos(elevation * rad), sin(elevation * rad), -cos(azimuth * rad) * cos(elevation * rad));

// ---- the print: what the game does indoors (post-chain.js): bloom, AgX, grade
const bloom = new BloomPassWebGPU(renderer, {}), grade = new GradePassWebGPU(renderer, { realistic: true }), exposure = uniform(1.1);
let target, display, toneQuad;
function fit(w, h, ss) {
  const W = w * ss, H = h * ss; if (target?.width === W && target.height === H) return;
  target?.dispose(); display?.dispose();
  target = new RenderTarget(W, H, { type: HalfFloatType, depthTexture: new DepthTexture(W, H, FloatType) }); display = new RenderTarget(w, h, { type: HalfFloatType, depthBuffer: false }); bloom.setSize(W, H);
  const m = new MeshBasicNodeMaterial(); m.depthTest = m.depthWrite = false; m.toneMapped = false; m.colorNode = renderOutput(texture(target.texture).mul(exposure), THREE.AgXToneMapping, THREE.SRGBColorSpace); toneQuad = new QuadMesh(m);
}
const home = await loadHabitat(); scene.add(home.root, home.lift);
let station = null;
/** The stores of A01 with their frame moved so that the door of L1 stands where the ring's stood. */
async function openA01() {
  if (station) return station;
  const { loadTianqueRooms } = await import('/src/station/tianque-hall.js'), rooms = await loadTianqueRooms({}, { flux: { value: new V3() }, warning: { value: 0 } });
  const group = new THREE.Group(); group.position.set(-9.55, 22, 184.5); for (const mesh of rooms.meshes) group.add(mesh); scene.add(group);
  const leaves = ['l', 'r'].map((s) => rooms.meshes.find((m) => m.name.endsWith('lift' + s))); leaves.forEach((m) => { if (m) m.userData.x = m.position.x; });
  return station = { group, rooms, leaves };
}
const place = { at: 'ring' };                      // which landing the car stands at, or 'shaft'
const settle = () => { home.root.visible = place.at === 'ring'; if (station) station.group.visible = place.at === 'a01'; };

// behind the station the sun lights the planet and stays out of the windows; at -38, 17 it comes in
const sun = { azimuth: -120, elevation: 25, strength: 0 };
function render() {
  const d = toward(sun.azimuth, sun.elevation); home.set({ sun: { direction: d, strength: sun.strength } });
  S.sun.value.copy(place.at === 'shaft' ? toward(60, 30) : d); S.planet.value.copy(place.at === 'shaft' ? toward(200, -24) : toward(35, -30)); settle();
  if (station) station.leaves.forEach((m, i) => { if (m) m.position.x = m.userData.x + (i ? .64 : -.64) * home.state.landing; });
  camera.updateProjectionMatrix(); scene.updateMatrixWorld(true);
  const turn = new THREE.Matrix4().extractRotation(camera.matrixWorld); S.inverse.value.copy(camera.projectionMatrixInverse).premultiply(turn);
  renderer.setRenderTarget(target); renderer.setClearColor(0, 0); renderer.clear(); skyQuad.render(renderer);
  world.beginFrame(scene, camera); world.draw(scene, camera, target, 'opaque'); world.draw(scene, camera, target, 'transparent');
  bloom.render(target);
  renderer.setRenderTarget(display); toneQuad.render(renderer); renderer.setRenderTarget(null); grade.render(display, null);
}

// ---- views: eye and aim in (u, y, w)
const L = (ceiling, bed, desk, window) => ({ cabin: { ceiling, bed, desk, window } });
const FULL = { shade: 1, lights: L(1, 1, 1, 1) }, NIGHT = { shade: 0, lights: L(0, 0, 0, 1), azimuth: -14, elevation: -6, exposure: 2.4, haze: .05 }, PLANETLIT = { shade: 1, lights: L(0, 0, 0, 1) }, BEDLIT = { shade: 1, lights: L(0, 1, 0, 1) };
export const VIEWS = {
  'wake-ceiling': { eye: [3.25, .95, 6.05], look: [3.62, 2.3, 6.0], up: [-1, 0, 0], fov: 72, ...BEDLIT }, 'wake-window': { eye: [3.25, .95, 6.05], look: [4.35, 1.17, 6.72], fov: 66, ...PLANETLIT },
  'wake-body': { eye: [3.22, 1.02, 6.04], look: [5.4, .95, 5.75], fov: 74, ...PLANETLIT }, 'bed-wall': { eye: [4.25, 1.14, 5.34], look: [6.3, 1.12, 2.7], fov: 66, ...FULL },
  'stand-room': { eye: [3.75, 1.66, 3.2], look: [6.6, 1.05, 6.2], fov: 74, ...FULL }, 'stand-back': { eye: [7.6, 1.66, 5.2], look: [4.2, 1.1, 3.2], fov: 74, ...FULL }, 'from-door': { eye: [4.40, 1.66, 2.30], look: [5.2, 1.15, 6.5], fov: 68, cabinDoor: 1, ...FULL },
  'near-desk': { eye: [6.25, 1.28, 5.30], look: [6.65, .84, 6.3], fov: 56, ...FULL }, 'near-desk2': { eye: [7.55, 1.10, 5.72], look: [7.1, .78, 6.25], fov: 46, ...FULL }, 'near-niche': { eye: [3.52, 1.22, 5.42], look: [2.95, 1.12, 5.78], fov: 48, ...BEDLIT }, 'near-photo': { eye: [5.62, 1.50, 3.16], look: [5.50, 1.47, 2.7], fov: 48, ...FULL },
  'near-shelf': { eye: [7.40, 1.45, 4.35], look: [8.4, 1.25, 4.75], fov: 56, ...FULL }, 'near-coat': { eye: [3.55, 1.45, 3.92], look: [2.92, 1.38, 3.62], fov: 58, ...FULL }, 'near-quilt': { eye: [4.45, 1.04, 5.18], look: [4.15, .68, 5.75], fov: 52, ...FULL }, 'near-pillow': { eye: [3.75, 1.02, 5.62], look: [3.2, .74, 6.0], fov: 52, ...FULL },
  'dark': { eye: [4.05, 1.30, 5.32], look: [6.2, .75, 3.9], fov: 72, ...NIGHT, sun: 3.4 }, 'dark-bed': { eye: [3.22, 1.02, 6.04], look: [5.6, 1.0, 5.2], fov: 74, ...NIGHT, sun: 3.4 }, 'planet-only': { eye: [7.7, 1.55, 3.1], look: [4.3, 1.0, 6.2], fov: 72, ...PLANETLIT }, 'planet-bed': { eye: [7.7, 1.55, 3.1], look: [4.3, 1.0, 6.2], fov: 72, ...BEDLIT }, 'all-on': { eye: [7.7, 1.55, 3.1], look: [4.3, 1.0, 6.2], fov: 72, ...FULL },
  'sun-in': { eye: [3.55, 1.60, 4.5], look: [6.9, .85, 4.6], fov: 72, ...PLANETLIT, sun: 3.4 }, 'sun-window': { eye: [6.9, 1.6, 3.2], look: [5.0, 1.1, 6.5], fov: 70, ...PLANETLIT, sun: 3.4 },
  'own-door': { eye: [4.1, 1.62, .75], look: [4.62, 1.25, 2.4], fov: 62 }, 'corridor-right': { eye: [3.0, 1.66, 1.15], look: [11, 1.35, 1.2], fov: 62 }, 'corridor-left': { eye: [7.6, 1.66, 1.25], look: [-6, 1.35, 1.15], fov: 62 }, 'end-left': { eye: [-1.8, 1.66, 1.2], look: [-6.6, 1.3, 1.0], fov: 60 }, 'neighbour': { eye: [9.2, 1.6, .8], look: [10.7, .9, 2.2], fov: 62 },
  'bench-front': { eye: [7.0, 1.10, 3.95], look: [7.35, .48, 2.95], fov: 50, ...FULL }, 'bench-top': { eye: [7.42, 1.62, 3.35], look: [7.44, .5, 2.95], fov: 46, ...FULL }, 'bench-side': { eye: [6.62, .68, 3.30], look: [7.5, .46, 3.02], fov: 46, ...FULL }, 'bench-long': { eye: [5.0, 1.12, 3.75], look: [6.5, .5, 2.9], fov: 56, ...FULL },
  'desk-screen': { eye: [6.78, 1.20, 5.72], look: [6.88, 1.03, 6.4], fov: 52, ...FULL }, 'desk-seat': { eye: [6.50, 1.20, 5.50], look: [6.72, .92, 6.4], fov: 64, ...FULL }, 'desk-side': { eye: [7.50, 1.10, 5.98], look: [6.86, .98, 6.42], fov: 44, ...FULL }, 'desk-back': { eye: [7.33, 1.30, 6.56], look: [6.86, 1.0, 6.42], fov: 62, ...FULL }, 'desk-keys': { eye: [6.72, 1.02, 5.86], look: [6.74, .76, 6.16], fov: 52, ...FULL },
  'coat-near': { eye: [3.62, 1.42, 3.70], look: [2.95, 1.36, 3.58], fov: 62, ...FULL }, 'coat-collar': { eye: [3.38, 1.66, 3.72], look: [2.98, 1.56, 3.57], fov: 56, ...FULL },
  'hall-out': { eye: [4.40, 1.66, 2.25], look: [4.10, 1.45, 0], fov: 74 }, 'hall-to-lift': { eye: [4.40, 1.66, 1.35], look: [0, 1.50, .85], fov: 70 }, 'hall-walk': { eye: [3.1, 1.66, 1.25], look: [-.4, 1.5, .25], fov: 70 }, 'hall-far': { eye: [8.2, 1.66, 1.3], look: [2.0, 1.45, 1.0], fov: 68 }, 'hall-wide': { eye: [5.6, 1.66, 1.75], look: [9.2, 1.45, .3], fov: 74 },
  'hall-inner': { eye: [6.0, 1.55, 1.45], look: [6.3, 1.45, 0], fov: 64 }, 'hall-rescue': { eye: [8.0, 1.6, 1.15], look: [8.02, 1.5, 0], fov: 60 }, 'hall-pipes': { eye: [6.9, 1.66, 1.2], look: [7.2, 2.35, .05], fov: 54 }, 'hall-lamp': { eye: [5.5, 1.60, .95], look: [6.0, 2.4, 2.3], fov: 60 }, 'hall-foot': { eye: [5.9, .75, 1.3], look: [6.5, .25, .05], fov: 56 }, 'hall-rail': { eye: [5.75, 1.25, .55], look: [6.25, .95, .03], fov: 50 }, 'hall-plate': { eye: [4.85, 1.52, 1.75], look: [5.05, 1.42, 2.4], fov: 52 },
  'end-mid': { eye: [6.6, 1.62, 1.2], look: [12.7, 1.30, .80], fov: 58, ...FULL }, 'end-two': { eye: [10.714, 1.62, .984], look: [12.703, 1.22, .775], fov: 62, ...FULL }, 'end-edge': { eye: [12.43, 1.56, .55], look: [13.03, 1.24, .76], fov: 62, ...FULL },
  'end-low': { eye: [11.9, .95, 1.35], look: [13.0, .35, .35], fov: 60, ...FULL }, 'end-left-two': { eye: [-4.714, 1.62, .984], look: [-6.70, 1.22, .775], fov: 62, ...FULL },
  'end-right': { eye: [9.6, 1.66, 1.5], look: [12.6, 1.35, 1.6], fov: 62 }, 'lift-near': { eye: [-1.5, 1.66, 2.3], look: [.25, 1.5, 0], fov: 68 }, 'lobby-side': { eye: [-1.2, 1.66, 2.2], look: [2.6, 1.3, 4.6], fov: 72 }, 'lobby-crown': { eye: [1.4, 1.6, 3.2], look: [0, 2.7, .6], fov: 72 },
  lookout: { eye: [-1.6, 1.66, 2.6], look: [.7, 1.25, 6.6], fov: 68 }, 'lookout-back': { eye: [1.2, 1.66, 5.6], look: [-.8, 1.3, 0], fov: 68 }, 'near-urn': { eye: [-1.45, 1.45, 3.45], look: [-2.5, 1.1, 3.75], fov: 52 }, 'near-plant': { eye: [1.2, 1.35, 5.0], look: [2.1, .9, 5.9], fov: 52 },
  'lift-open': { eye: [0, 1.66, -1.5], look: [0, 1.52, 6.6], fov: 66, landing: 1, carDoor: 1 }, 'lift-door': { eye: [.9, 1.6, 1.9], look: [-.1, 1.2, 0], fov: 60 }, 'near-button': { eye: [1.0, 1.32, .50], look: [.98, 1.18, 0], fov: 46 }, 'near-sill': { eye: [.35, .95, .75], look: [-.12, 0, -.18], fov: 50, landing: .55, carDoor: .55 },
  'car-door': { eye: [0, 1.66, -2.1], look: [.1, 1.35, 0], fov: 74 }, 'car-glass': { eye: [.35, 1.66, -.75], look: [0, 1.30, -2.6], fov: 74 }, 'car-panel': { eye: [.42, 1.42, -.98], look: [.86, 1.22, -.36], fov: 50 }, 'car-open': { eye: [.45, 1.66, -.8], look: [-.15, 1.25, -2.6], fov: 74, metres: 36, at: 'shaft' }, 'car-shaft': { eye: [-.3, 1.5, -1.7], look: [.35, 2.0, -3.2], fov: 70, metres: 11.4, at: 'shaft' },
  'a01-open': { eye: [0, 1.66, -1.5], look: [-1.6, 1.5, 6], fov: 66, landing: 1, carDoor: 1, at: 'a01' }, 'a01-near': { eye: [-2.6, 1.66, 4.6], look: [-.6, 1.3, 0], fov: 62, at: 'a01' }, 'a01-door': { eye: [.7, 1.6, 1.9], look: [-.1, 1.25, 0], fov: 60, landing: .6, carDoor: .6, at: 'a01' }, 'a01-walk': { eye: [-8.2, 1.66, 9.5], look: [.6, 1.4, .5], fov: 60, at: 'a01' }, 'a01-spawn': { eye: [-9.55, 1.66, 20.5], look: [-9.55, 2.1, -20], fov: 62, at: 'a01' },
};
const REST = { shade: 1, cabinDoor: 0, landing: 0, carDoor: 0, locker: 0, metres: 0, chair: { slide: 0, turn: 0 }, lights: { cabin: { ceiling: 1, bed: 1, desk: 1, window: 1 }, hall: { lamps: 1, window: 1 }, car: { lamp: 1, glass: 1 }, shaft: { ring: 1, space: 1 } } };
const game = ([u, y, w]) => new V3(u, y, -w);

window.lab = {
  VIEWS, home, camera, bad, sun, place, openA01, THREE,
  async shoot({ view, w = 1600, h = 900, ss = 2, quality = .92, ...more }) {
    const job = { ...VIEWS[view], ...more }, { eye, look, up = [0, 1, 0], fov = 60, sun: strength = 0, azimuth = strength ? -38 : -120, elevation = strength ? 17 : 25, haze = .016, at = 'ring', exposure: e = 1.1, page = null, ...state } = job; bad.length = 0; home.page.redraw({ english: false, name: '', ...page });
    if (at === 'a01') await openA01(); place.at = at; Object.assign(sun, { strength, azimuth, elevation }); home.set(structuredClone(REST)); home.set({ ...state, away: at !== 'ring' }); home.state.sun.haze = haze;
    camera.position.copy(game(eye)); camera.up.copy(game(up)); camera.lookAt(game(look)); camera.fov = fov; camera.aspect = w / h; exposure.value = e;
    renderer.setPixelRatio(1); renderer.setSize(w, h, false); fit(w, h, ss); render();
    // the first picture may be drawn before every pipeline is there
    for (let i = 0; i < 3; i++) { await new Promise((r) => setTimeout(r, window.lab.warm ? 25 : 700)); render(); } window.lab.warm = true;
    const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(canvas, 0, 0); return { jpg: c.toDataURL('image/jpeg', quality).split(',')[1], bad: [...new Set(bad)].slice(0, 4) };
  },
};

// ---- on foot
const me = new V3(4.05, 0, -4.7), look = { yaw: PI, pitch: -.05 }, keys = {}, doors = { cabin: 0, landing: 1, car: 1 }, moving = { cabin: null, landing: null, car: null }; let ride = null, wake = null;
const near = (u, w, by) => Math.hypot(me.x - u, -me.z - w) < by, toggle = (name, open, seconds) => { moving[name] = { from: doors[name], to: open ? 1 : 0, t: 0, seconds }; };
function chance() {
  if (ride) return null; const inCar = me.z > .35;
  if (inCar) return ['E　' + (place.at === 'ring' ? '下到 A01' : '回居住环'), () => go()];
  if (place.at === 'ring' && near(4.4, 2.5, 1.4)) return [doors.cabin > .5 ? 'E　关门' : 'E　开门', () => toggle('cabin', doors.cabin < .5, 1.15)];
  if (near(0, .3, 1.5)) return [doors.landing > .5 ? 'E　关电梯门' : 'E　叫电梯', () => { const open = doors.landing < .5; toggle('landing', open, open ? TIMES.open : TIMES.shut); toggle('car', open, open ? TIMES.open : TIMES.shut); }];
  return null;
}
async function go() { const down = place.at === 'ring'; await openA01(); ride = { down, t: 0, phase: 'shut' }; toggle('landing', false, TIMES.shut); toggle('car', false, TIMES.shut); }
function tick(dt) {
  for (const [name, m] of Object.entries(moving)) if (m) { m.t += dt; const lag = name === 'landing' ? TIMES.lead : 0; doors[name] = m.from + (m.to - m.from) * leaf(max(0, m.t - lag), m.seconds); if (m.t >= m.seconds + lag) { doors[name] = m.to; moving[name] = null; } }
  if (ride) { ride.t += dt;
    if (ride.phase === 'shut' && ride.t > TIMES.shut + TIMES.lead + TIMES.hold) { ride.phase = 'run'; ride.t = 0; place.at = 'shaft'; }
    else if (ride.phase === 'run') { const m = gone(min(ride.t, TIMES.ride)), metres = ride.down ? m : LENGTH - m; home.set({ metres }); if (ride.t - (ride.drawn ?? -1) > .1) { ride.drawn = ride.t; home.page.redraw({ moving: metres / LENGTH, floor: metres < LENGTH / 2 ? 'R' : '01' }); }
      if (ride.t >= TIMES.ride) { ride.phase = 'settle'; ride.t = 0; place.at = ride.down ? 'a01' : 'ring'; home.set({ away: ride.down }); } }
    else if (ride.phase === 'settle' && ride.t > TIMES.settle) { toggle('landing', true, TIMES.open); toggle('car', true, TIMES.open); ride = null; } }
  if (wake) { wake.t += dt; const t = wake.t, s = (a, b) => { const x = min(1, max(0, (t - a) / (b - a))); return x * x * (3 - 2 * x); }; home.set({ shade: s(2.5, 7.5), lights: { cabin: { bed: s(9.6, 10.6), ceiling: s(12, 16), desk: s(13, 14), window: 1 } } }); if (t < 9.5) { me.set(3.25, 0, -6.05); look.lying = 1; } else look.lying = max(0, 1 - (t - 9.5) / 1.6); if (t > 17) wake = null; fill(); }
  const side = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0), ahead = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0), pace = (keys.ShiftLeft ? 2.6 : 1.45) * dt;
  if (!wake && (side || ahead)) { const l = Math.hypot(side, ahead), dx = (side * cos(look.yaw) - ahead * sin(look.yaw)) / l * pace, dz = (-side * sin(look.yaw) - ahead * cos(look.yaw)) / l * pace; if (place.at === 'a01' && me.z < .3 && me.z + dz < .3) { me.x += dx; me.z += dz; } else if (place.at !== 'a01' || me.z > .3) { if (place.at === 'a01' && me.z + dz < .9) { if (Math.abs(me.x + dx) < .42) { me.x += dx; me.z += dz; } } else step(home, me, dx, dz, doors); } }
  if (wake && look.lying === 0) { me.set(4.05, 0, -4.85); }
  home.set({ cabinDoor: doors.cabin, landing: doors.landing, carDoor: doors.car });
  const c = chance(); $('hint').textContent = c?.[0] ?? ''; $('hint').classList.toggle('on', !!c && document.pointerLockElement === canvas);
}
const inputs = {}; const slider = (title, get, set, lo, hi, box) => { const l = document.createElement('label'), i = document.createElement('input'), o = document.createElement('output'); i.type = 'range'; i.min = lo; i.max = hi; i.step = (hi - lo) / 100; l.append(title, i, o); box.append(l); const show = () => { i.value = get(); o.textContent = (+get()).toFixed(hi > 10 ? 0 : 2); }; i.oninput = () => { set(+i.value); show(); }; inputs[title + Object.keys(inputs).length] = show; show(); };
const fill = () => { for (const show of Object.values(inputs)) show(); };
function panel() {
  const box = $('panel'), head = (t) => { const h = document.createElement('h2'); h.textContent = t; box.append(h); }, st = home.state, s = (title, zone, key) => slider(title, () => st.lights[zone][key], (v) => home.set({ lights: { [zone]: { [key]: v } } }), 0, 2, box);
  const row = (list) => { const d = document.createElement('div'); d.className = 'row'; for (const [t, f] of list) { const b = document.createElement('button'); b.textContent = t; b.onclick = () => { f(); fill(); canvas.focus(); }; d.append(b); } box.append(d); };
  head('场面'); row([['醒来', () => { wake = { t: 0 }; place.at = 'ring'; look.yaw = -PI / 2; look.pitch = .9; }], ['只剩窗缝', () => { home.set({ shade: 0, lights: L(0, 0, 0, 1) }); Object.assign(sun, { strength: 3.4, azimuth: -14, elevation: -6 }); }], ['只有星球', () => { home.set({ shade: 1, lights: L(0, 0, 0, 1) }); Object.assign(sun, { strength: 0, azimuth: -120, elevation: 25 }); }], ['床头灯', () => home.set({ shade: 1, lights: L(0, 1, 0, 1) })], ['全开', () => { home.set(FULL); Object.assign(sun, { strength: 0, azimuth: -120, elevation: 25 }); }], ['阳光', () => { Object.assign(sun, { strength: 3.4, azimuth: -38, elevation: 17 }); }]]);
  head('房间'); s('顶灯', 'cabin', 'ceiling'); s('床头灯', 'cabin', 'bed'); s('桌灯', 'cabin', 'desk'); s('星球光', 'cabin', 'window'); slider('遮光板', () => st.shade, (v) => home.set({ shade: v }), 0, 1, box);
  head('走廊、轿厢'); s('走廊灯', 'hall', 'lamps'); s('观景窗', 'hall', 'window'); s('轿厢灯', 'car', 'lamp'); s('井道灯', 'shaft', 'ring');
  head('太阳'); slider('方位', () => sun.azimuth, (v) => { sun.azimuth = v; }, -180, 180, box); slider('仰角', () => sun.elevation, (v) => { sun.elevation = v; }, -30, 60, box); slider('强度', () => sun.strength, (v) => { sun.strength = v; }, 0, 6, box);
  head('活动件'); slider('房门', () => doors.cabin, (v) => { doors.cabin = v; }, 0, 1, box); slider('厅门', () => doors.landing, (v) => { doors.landing = v; }, 0, 1, box); slider('轿厢门', () => doors.car, (v) => { doors.car = v; }, 0, 1, box); slider('装备柜', () => st.locker, (v) => home.set({ locker: v }), 0, 1, box); slider('椅子拉出', () => st.chair.slide, (v) => home.set({ chair: { slide: v } }), 0, 1, box); slider('椅子转', () => st.chair.turn, (v) => home.set({ chair: { turn: v } }), 0, 1, box);
  row([['坐电梯', () => { me.set(0, 0, 1.4); look.yaw = PI; go(); }]]);
  const pick = document.createElement('select'); pick.append(new Option('去某个机位…', '')); for (const k of Object.keys(VIEWS)) pick.append(new Option(k, k)); pick.onchange = async () => { const v = VIEWS[pick.value]; if (!v) return; if (v.at === 'a01') await openA01(); place.at = v.at ?? 'ring'; const { eye, look: aim, fov, up, sun: k = 0, at, ...state } = v; Object.assign(sun, k ? { strength: k, azimuth: -38, elevation: 17 } : { strength: 0, azimuth: -120, elevation: 25 }); home.set(structuredClone(REST)); home.set({ ...state, away: place.at !== 'ring' }); doors.cabin = state.cabinDoor ?? 0; doors.landing = state.landing ?? 0; doors.car = state.carDoor ?? 0; me.copy(game(eye)).setY(0); const d = game(aim).sub(game(eye)).normalize(); look.yaw = Math.atan2(-d.x, -d.z); look.pitch = Math.asin(d.y); fill(); canvas.focus(); }; box.append(pick);
}
panel();
canvas.addEventListener('pointerdown', () => { canvas.focus(); canvas.requestPointerLock?.()?.catch?.(() => {}); });
addEventListener('pointermove', (e) => { if (document.pointerLockElement !== canvas) return; look.yaw -= e.movementX * .0021; look.pitch = min(1.5, max(-1.5, look.pitch - e.movementY * .0019)); });
addEventListener('keydown', (e) => { if (e.ctrlKey || e.metaKey) return; keys[e.code] = true; if (e.repeat) return; if (e.code === 'KeyE') chance()?.[1](); if (e.code === 'KeyH') document.body.classList.toggle('hide'); }); addEventListener('keyup', (e) => { keys[e.code] = false; }); addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
const resize = () => { const dpr = min(devicePixelRatio || 1, 1.5), w = max(2, Math.round(innerWidth * dpr)), h = max(2, Math.round(innerHeight * dpr)); renderer.setPixelRatio(1); renderer.setSize(w, h, false); fit(w, h, w * h > 2.6e6 ? 1 : 2); };
if (!query.has('hold')) {
  resize(); addEventListener('resize', resize); let last = performance.now();
  renderer.setAnimationLoop((now) => { const dt = min(.05, (now - last) / 1000); last = now; tick(dt); home.update(now / 1000); const lying = look.lying ?? 0; camera.position.set(me.x, 1.66 + (.95 - 1.66) * lying, me.z); camera.up.set(0, 1, 0); camera.rotation.set(look.pitch, look.yaw, 0, 'YXZ'); camera.fov = 66; camera.aspect = target.width / target.height; render(); });
}
void free; say(''); window.ready = true;
