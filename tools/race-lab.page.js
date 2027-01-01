// What a race looks like, on a real hill of the home planet and without the game round it:
// gates, ramps and those who ride along (src/surface/race/show.js), in the sun and at night.
//   node tools/race-lab.mjs <jobs.json> <out folder>, or npm run dev and /tools/race-lab.html
import * as THREE from 'three';
import { WebGPURenderer, RenderTarget, DepthTexture, FloatType, HalfFloatType, QuadMesh, MeshBasicNodeMaterial } from 'three/webgpu';
import { wgslFn, sampler, texture, uniform, uv, vec4 } from 'three/tsl';
import '/src/webgpu/world/index.js';
import { WgslWorldRenderer } from '/src/webgpu/world/wgsl-mesh.js';
import { portStandardMaterial } from '/src/webgpu/world/standard-wgsl.js';
import { Planet } from '/src/planet.js';
import { canonicalHomeBody } from './canonical-planet-fixture.js';
import { findCourse } from '/src/surface/race/course.js';
import { Dummy } from '/src/surface/race/dummy.js';
import { cast } from '/src/surface/race/rivals.js';
import { RaceShow } from '/src/surface/race/show.js';
import { RaceHud } from '/src/surface/race/race-hud.js';

const V = THREE.Vector3, { lerp, smoothstep } = THREE.MathUtils, { sin, cos, max, min, hypot, round, PI } = Math, UP = new V(0, 1, 0);
const renderer = new WebGPURenderer({ antialias: false, reversedDepthBuffer: true, alpha: false }); renderer.outputColorSpace = THREE.LinearSRGBColorSpace; renderer.toneMapping = THREE.NoToneMapping; await renderer.init();
const canvas = renderer.domElement, device = renderer.backend.device, bad = []; document.body.prepend(canvas); device.addEventListener('uncapturederror', (e) => { bad.push(e.error.message); console.error(e.error.message); });
const world = new WgslWorldRenderer(renderer), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(60, 1, .06, 20000); scene.add(camera);

const { spec, tuning } = canonicalHomeBody(), planet = new Planet({ ...spec, tuning, posUniv: new V(), deferRoots: true }), BEST = new V(.157467, -.896439, -.414248).normalize();
const { course } = findCourse(planet, BEST, { reach: 700 }), { chart, line, gates } = course;
// the page lies as the start does: up is up
const flat = chart.turn.clone().invert(), stand = { frameOrientation: flat, localPositionToWorld: (p, out) => out.copy(p).applyQuaternion(flat) }, nav = { pos: new V(0, chart.base, 0) };
const at3 = (x, z, y = 0) => stand.localPositionToWorld(chart.toLocal({ x, y: chart.snow(x, z) + y, z }, new V()), new V()).sub(nav.pos);

const SUN = new V(-.62, .46, -.30).normalize(), light = { sun: SUN, sky: new THREE.Color() }, sun = new THREE.DirectionalLight(0xffffff, 1), hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 1); sun.position.copy(SUN).multiplyScalar(50); scene.add(sun, sun.target, hemi);
const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: .8, metalness: 0 }); portStandardMaterial(mat, true);
/** A piece of the hill, `step` metres fine, sunk by `down`. */
function ground(x0, x1, z0, z1, step, down) {
  const nx = round((x1 - x0) / step), nz = round((z1 - z0) / step), w = nx + 1, p = [], n = [], c = [], idx = [], h = (x, z) => step < 2 ? chart.snow(x, z) : chart.bare(x, z), hs = new Float32Array((nx + 3) * (nz + 3));
  for (let j = -1; j <= nz + 1; j++) for (let i = -1; i <= nx + 1; i++) hs[(j + 1) * (nx + 3) + i + 1] = h(x0 + i * step, z0 + j * step);
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const k = (j + 1) * (nx + 3) + i + 1, x = x0 + i * step, z = z0 + j * step, dx = (hs[k + 1] - hs[k - 1]) / 2 / step, dz = (hs[k + nx + 3] - hs[k - nx - 3]) / 2 / step, l = hypot(dx, 1, dz), q = stand.localPositionToWorld(chart.toLocal({ x, y: hs[k] - down, z }, new V()), new V()).sub(nav.pos), bare = smoothstep(hypot(dx, dz), .95, 1.25), g = .5 + .5 * sin(x * 1.7 + 3 * sin(z * .23)) * sin(z * 1.1 + 2 * sin(x * .31));
    p.push(q.x, q.y, q.z); n.push(-dx / l + .05 * (g - .5), 1 / l, -dz / l); c.push(lerp(.88, .13, bare), lerp(.90, .125, bare), lerp(.93, .125, bare)); if (i && j) { const a = (j - 1) * w + i - 1, b = a + 1, d = a + w; idx.push(a, d, b, b, d, d + 1); }
  }
  const g = new THREE.BufferGeometry(); for (const [k, l] of [['position', p], ['normal', n], ['color', c]]) g.setAttribute(k, new THREE.Float32BufferAttribute(l, 3)); g.setIndex(idx); const m = new THREE.Mesh(g, mat); m.name = 'snow'; scene.add(m);
}
const REACH = 520, box = [1e9, -1e9, 1e9, -1e9]; for (let s = -20; s < REACH; s += 10) { const p = line.at(max(0, s)); box[0] = min(box[0], p.x - 34); box[1] = max(box[1], p.x + 34); box[2] = min(box[2], p.z - 34); box[3] = max(box[3], p.z + 34); }
ground(...box, 1, 0); ground(-2200, 2200, -3400, 900, 20, 3);

const SKY = /* wgsl */`fn skyOf(d: vec3f, sun: vec3f, night: f32) -> vec3f { let k = pow(1.0 - max(d.y, 0.0), 5.0); let s = max(dot(d, sun), 0.0); var c = mix(vec3f(.085, .20, .50), vec3f(.62, .74, .90) + vec3f(.30, .22, .10) * pow(s, 5.0), k) + vec3f(1.0, .86, .66) * (pow(s, 9.0) * .10 + pow(s, 120.0) * .5) + vec3f(26.0, 23.0, 19.0) * smoothstep(.99965, .99985, s); return mix(c, vec3f(.004, .007, .016) * (1.0 + 2.0 * k), night); }`;
const inverse = uniform(new THREE.Matrix4()), from = uniform(new V()), sunWay = uniform(SUN), size = uniform(new THREE.Vector2()), dark = uniform(0), expo = uniform(.74);
const compose = wgslFn(/* wgsl */`fn compose(tex: texture_2d<f32>, smp: sampler, uvIn: vec2f, inverse: mat4x4f, eye: vec3f, sun: vec3f, size: vec2f, night: f32, expo: f32) -> vec4f {
  let cell = floor(uvIn * size / 2.0) * 2.0; var sum = vec3f(0.0); var wide = vec3f(0.0); for (var k = 2; k < 6; k++) { for (var i = 0; i < 9; i++) { let o = vec2f(f32(i % 3) - 1.0, f32(i / 3) - 1.0); let b = textureSampleLevel(tex, smp, uvIn + o * exp2(f32(k)) * 0.8 / size, f32(k)).rgb; wide += max(b - 1.1, vec3f(0.0)) * (1.0 - 0.45 * abs(o.x)) * (1.0 - 0.45 * abs(o.y)) * 0.030; } } let mid = (cell + 1.0) / size; let ray = inverse * vec4f(mid.x * 2.0 - 1.0, 1.0 - mid.y * 2.0, .5, 1.0); let sky = skyOf(normalize(ray.xyz / ray.w - eye), sun, night);
  for (var j = 0; j < 2; j++) { for (var i = 0; i < 2; i++) { let c = textureLoad(tex, vec2i(cell + vec2f(f32(i), f32(j))), 0); let v = (sky * (1.0 - clamp(c.a, 0.0, 1.0)) + c.rgb + wide) * expo; sum += pow(clamp(v * (2.51 * v + .03) / (v * (2.43 * v + .59) + .14), vec3f(0.0), vec3f(1.0)), vec3f(1.0 / 2.2)); } }
  return vec4f(sum * .25, 1.0); }`, [wgslFn(SKY)]);
let target, quad;
function fit(w, h) { const W = w * 2, H = h * 2; if (target?.width === W && target.height === H) return; target?.dispose(); target = new RenderTarget(W, H, { type: HalfFloatType, depthTexture: new DepthTexture(W, H, FloatType) }); target.texture.generateMipmaps = true; target.texture.minFilter = THREE.LinearMipmapLinearFilter; target.texture.magFilter = THREE.LinearFilter; const m = new MeshBasicNodeMaterial(); m.depthTest = m.depthWrite = false; m.fragmentNode = vec4(compose({ tex: texture(target.texture), smp: sampler(target.texture), uvIn: uv(), inverse, eye: from, sun: sunWay, size, night: dark, expo })); quad = new QuadMesh(m); size.value.set(W, H); }

const show = new RaceShow(scene); await show.load(); if (!show.ready) throw new Error('no show'); show.sets(course, stand);
// somebody to look over the shoulder of
const race = { state: 'ready', me: { gate: 0 }, rivals: [] }; let me = null, night = 0, t = 0, land = 'snow';
function begin({ seed = 'lab', bold = .4 } = {}) {
  race.rivals = cast(course, { seed, level: .5 }); me = new Dummy(course, { risk: bold, flair: .5, sure: true, seed: 'me' }); race.state = 'ready'; race.me = { gate: 0, missed: 0, place: 1, splits: [] }; race.told = []; race.t = 0; t = 0; show.stands(race.rivals, { first: true });
}
// (as much of a BoardRace as its HUD asks for)
Object.assign(race, { on: true, told: [], t: 0, since: 0, holds: true, course, planet: stand, against: { by: 'bronze', splits: course.par.find((q) => q.name === 'bronze').splits, time: course.medals.bronze }, run: { ride: { charge: .7 } }, kit: { MISSED: 3 } }); const hud = new RaceHud(race);
const ctx = () => ({ nav, light, night, front: false });
function tick(dt) {
  t += dt; if (t > 2.6 && race.state === 'ready') race.state = 'run', show.goes();
  if (race.state === 'ready') for (const r of [...race.rivals, me]) r.waits(dt, t > 1.6); if (race.state === 'run') { for (const r of race.rivals) r.update(dt); const was = me.gate; me.update(dt); race.t = me.t; race.run.ride.charge = me.ride.charge; for (let k = was; k < me.gate; k++) { show.passed(k, true, -1.5); race.me.splits.push(me.t); race.told.push({ kind: 'gate', n: k, time: me.t, than: me.t - race.against.splits[k] }); } race.me.gate = me.gate; for (const r of race.rivals) r.ahead = (r.s - me.s) / Math.max(8, me.ride.speed); race.order = [...race.rivals].sort((a, b) => b.ahead - a.ahead); race.me.place = 1 + race.rivals.filter((r) => r.ahead > 0).length; if (me.finished !== null) { race.state = 'done'; show.finished('gold'); race.me.finished = me.finished; race.since = 1; race.result = { time: me.finished, medal: 'silver', best: true, was: me.finished + 1.36, first: false, splits: race.me.splits, missed: 1, tricks: 1840, next: 'gold', settled: false, against: { by: 'best', splits: race.against.splits.map((s, i) => s * .86 + Math.sin(i) * 1.3) } }; } }
  show.update(dt, race, ctx()); hud.update(dt, camera, nav);
}
function light2() { dark.value = night; expo.value = lerp(.74, 2.2, night); sun.color.setRGB(3.15, 2.85, 2.45).multiplyScalar(lerp(1, .012, night)); hemi.color.setRGB(.42, .58, .92).multiplyScalar(lerp(3.2, .05, night)); hemi.groundColor.setRGB(.5, .5, .55).multiplyScalar(lerp(1.4, .02, night)); light.sky.copy(hemi.color); mat.color.setRGB(...({ snow: [1, 1, 1], grass: [.085, .105, .030], dust: [.045, .042, .040] })[land]); }
function render() {
  light2(); camera.aspect = target.width / target.height; camera.updateProjectionMatrix(); scene.updateMatrixWorld(true); renderer.setRenderTarget(target); renderer.setClearColor(0, 0); renderer.clear(); world.beginFrame(scene, camera); world.draw(scene, camera, target, 'opaque'); world.draw(scene, camera, target, 'transparent');
  inverse.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse); from.value.setFromMatrixPosition(camera.matrixWorld); renderer.setRenderTarget(null); quad.render(renderer);
}
/** as one rides: behind who rides; or { gate, ramp, rival, off: [right, up, back] } looking at it */
function look(view = {}) {
  let to, yaw, fov = view.fov ?? 60, off = view.off ?? [0, 2.4, 5.2]; const spot = (o, up = 0) => { to = at3(o.x, o.z, up); yaw = o.yaw; };
  if (view.gate !== undefined) spot(show.gates[view.gate].g, view.up ?? 3); else if (view.ramp !== undefined) spot(chart.ramps[view.ramp], view.up ?? 1); else if (view.rival !== undefined) { const { ride } = race.rivals[view.rival]; to = stand.localPositionToWorld(chart.toLocal(ride.at, new V()), new V()).sub(nav.pos); to.y += view.up ?? .9; yaw = Math.atan2(-ride.travel.x, -ride.travel.z); }
  else { const { ride } = me; to = stand.localPositionToWorld(chart.toLocal(ride.at, new V()), new V()).sub(nav.pos); to.y += 1.2; yaw = Math.atan2(-ride.travel.x, -ride.travel.z); }
  const c = cos(yaw), s = sin(yaw), p = new V(to.x + c * off[0] + s * off[2], to.y + off[1], to.z - s * off[0] + c * off[2]), low = chart.fromLocal(p.clone().add(nav.pos).applyQuaternion(chart.turn)); p.y += max(0, chart.snow(low.x, low.z) + .4 - low.y); camera.position.copy(p); if (view.gate === undefined && view.ramp === undefined && view.rival === undefined) { to.x -= s * 9; to.z -= c * 9; to.y -= 2.6; } camera.up.copy(UP); camera.lookAt(to); camera.fov = fov;
}
const shot = async (w, h, view) => { renderer.setSize(w, h, false); fit(w, h); look(view); show.update(1e-5, race, ctx()); render(); const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(canvas, 0, 0); return c.toDataURL('image/jpeg', .93).split(',')[1]; };
window.lab = {
  hud(w, h, view, say) { document.documentElement.style.setProperty('--ship-hud-scale', h / 1080 * 1.052); renderer.setSize(w, h, false); fit(w, h); look(view); if (say) race.told.push(...say); hud.wait = 0; for (let i = 0; i < 2; i++) { show.update(1e-5, race, ctx()); hud.update(1e-5, camera, nav); } render(); },
  bad, course: { long: course.long, gates: gates.length, ramps: chart.ramps.map((r) => ({ s: r.s, long: r.long, high: r.high, half: r.half })) }, show, race, begin, shot, get t() { return t; },
  night(v) { night = v; light2(); }, land(v) { land = v; light2(); }, until(to) { while (t < to - 1e-6) tick(1 / 60); },
  /** What it costs: milliseconds of the graphics card for a frame with it and without, w × h. */
  async cost(w, h, view, frames = 40) {
    renderer.setSize(w / 2, h / 2, false); fit(w / 2, h / 2); look(view); const run = async (on) => { show.root.visible = on; for (let i = 0; i < 6; i++) render(); await device.queue.onSubmittedWorkDone(); const a = performance.now(); let cpu = 0; for (let i = 0; i < frames; i++) { const b = performance.now(); if (on) { show.update(1 / 60, race, ctx()); } render(); cpu += performance.now() - b; } await device.queue.onSubmittedWorkDone(); return [(performance.now() - a) / frames, cpu / frames]; };
    const off = await run(false), on = await run(true), off2 = await run(false); show.root.visible = true; return { on, off: off.map((v, i) => (v + off2[i]) / 2) };
  },
};
begin(); window.ready = true;
if (!new URLSearchParams(location.search).has('hold')) { let last = performance.now(); requestAnimationFrame(function frame(now) { requestAnimationFrame(frame); const dt = min(.05, (now - last) / 1000); last = now; tick(dt); const w = round(innerWidth), h = round(innerHeight); renderer.setSize(w, h, false); fit(w, h); look(); render(); if (race.state === 'done') begin(); }); }
