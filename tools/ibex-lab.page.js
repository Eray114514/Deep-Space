// A mountain and a bicycle with jets: how riding it looks and feels, before any of it goes into
// the game. The explorer and the flames are the game's own; the bicycle and the eye that
// follows it (src/surface/ibex) are made to go there; the mountain (ibex/) is for this page.
import * as THREE from 'three';
import { WebGPURenderer, PMREMGenerator, RenderTarget, DepthTexture, FloatType, HalfFloatType, QuadMesh, MeshBasicNodeMaterial } from 'three/webgpu';
import { wgslFn, texture, uniform, uv, vec4 } from 'three/tsl';
import '/src/webgpu/world/index.js';
import { registerWebGPUPort } from '/src/webgpu/registry.js';
import { WgslWorldRenderer } from '/src/webgpu/world/wgsl-mesh.js';
import { portRoverSurface } from '/src/webgpu/world/materials/rover-wgsl.js';
import { portRoverPlume, portRoverDust } from '/src/webgpu/world/materials/rover-fx-wgsl.js';
import { berthUniforms } from '/src/halcyon/ship/exterior-light.js';
import { IbexRide } from '/src/surface/ibex/ride.js';
import { ACTS, NAMES } from '/src/surface/ibex/tricks.js';
import { Chase } from '/src/surface/ibex/chase.js';
import { Ibex, loadIbex } from '/src/surface/ibex/model.js';
import { IbexFx } from '/src/surface/ibex/fx.js';
import { IbexSound } from '/src/surface/ibex/sound.js';
import { height, rough, middle, COURSE, SECTIONS, CLIFFS, GORGE } from './ibex/course.js';
import { Pilot } from './ibex/pilot.js';
import { Figure } from './ibex/figure.js';
import { buildGround } from './ibex/ground.js';

const V = THREE.Vector3, Q = THREE.Quaternion, { clamp, lerp } = THREE.MathUtils, { sin, cos, abs, max, min, round, sign, atan2, PI } = Math, smooth = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const $ = (id) => document.getElementById(id), UP = new V(0, 1, 0), query = new URLSearchParams(location.search), began = performance.now();
const say = (text) => { $('say').textContent = text; $('say').classList.toggle('off', !text); };
if (!navigator.gpu) { say('这个浏览器不支持 WebGPU，请用新版 Chrome 或 Edge 打开。'); throw new Error('no WebGPU'); }
registerWebGPUPort('rover-surface', portRoverSurface); registerWebGPUPort('rover-plume', portRoverPlume); registerWebGPUPort('rover-dust', portRoverDust);

const renderer = new WebGPURenderer({ antialias: false, reversedDepthBuffer: true, alpha: false }); renderer.outputColorSpace = THREE.LinearSRGBColorSpace; renderer.toneMapping = THREE.NoToneMapping; await renderer.init();
if (!renderer.backend.device) { say('没有拿到显卡。关掉一些占用显卡的页面，再刷新试试。'); throw new Error('no GPU device'); }
const canvas = renderer.domElement; canvas.tabIndex = 0; document.body.prepend(canvas); const bad = [];
renderer.backend.device.addEventListener('uncapturederror', (e) => { bad.push(e.error.message); console.error(e.error.message); });
const world = new WgslWorldRenderer(renderer), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(56, 1, .07, 16000); scene.add(camera);

// Light --------------------------------------------------------------------------------------
const SUN = new V(-.66, .50, .30).normalize(), KEY = [3.55, 2.98, 2.32];
const SKY = /* wgsl */`fn skyHash(p: vec2f) -> f32 { var h = vec3f(fract(p.xyx * .1031)); h += dot(h, h.yzx + 33.33); return fract((h.x + h.y) * h.z); }
fn skyNoise(p: vec2f) -> f32 { let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f); return mix(mix(skyHash(i), skyHash(i + vec2f(1.0, 0.0)), u.x), mix(skyHash(i + vec2f(0.0, 1.0)), skyHash(i + vec2f(1.0, 1.0)), u.x), u.y); }
fn skyOf(d: vec3f, sun: vec3f) -> vec3f {
  let up = max(d.y, 0.0); let k = pow(1.0 - up, 4.2); let s = max(dot(d, sun), 0.0); let air = vec3f(.80, .76, .72) + vec3f(.34, .22, .08) * pow(s, 4.0);
  var c = mix(vec3f(.075, .205, .52), air, k); c += vec3f(1.0, .82, .58) * (pow(s, 8.0) * .13 + pow(s, 110.0) * .6) + vec3f(26.0, 22.0, 17.0) * smoothstep(.99962, .99985, s);
  let q = d.xz / max(d.y + .06, .03); let w = skyNoise(q * vec2f(.45, 1.5)) * .55 + skyNoise(q * vec2f(1.5, 3.9) + 3.0) * .3 + skyNoise(q * vec2f(3.6, 8.4)) * .15;
  c = mix(c, vec3f(.98, .94, .90) + vec3f(.34, .24, .12) * pow(s, 6.0), smoothstep(.52, .84, w) * .55 * smoothstep(.02, .22, d.y)); return mix(c, vec3f(.74, .66, .58), smoothstep(-.02, -.18, d.y) * .92);
}`;
const skyAt = (d) => { const k = (1 - max(d.y, 0)) ** 4.2, s = max(d.dot(SUN), 0), low = smooth(-d.y, -.01, .10), glow = s ** 8 * .13 + s ** 90 * .6; return [[.075, .80, .34, 1, .40], [.205, .76, .22, .82, .29], [.52, .72, .08, .58, .20]].map(([z, h, w, g, b]) => lerp(lerp(z, h + w * s ** 4, k) + g * glow, b, low)); };
const env = (() => { const w = 512, h = 256, data = new Float32Array(w * h * 4), d = new V(); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const phi = ((x + .5) / w - .5) * 2 * PI, th = ((y + .5) / h - .5) * PI; d.set(cos(th) * cos(phi), sin(th), cos(th) * sin(phi)); data.set([...skyAt(d), 1], (y * w + x) * 4); }
  const map = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, FloatType); map.mapping = THREE.EquirectangularReflectionMapping; map.minFilter = map.magFilter = THREE.LinearFilter; map.needsUpdate = true; return new PMREMGenerator(renderer).fromEquirectangular(map).texture; })();
const sun = new THREE.DirectionalLight(0xffffff, 1), MAP = 4096; let WIDE = 15; sun.color.setRGB(...KEY); sun.castShadow = true; sun.shadow.mapSize.set(MAP, MAP); Object.assign(sun.shadow.camera, { near: 1, far: 150 }); sun.shadow.bias = -.0003; sun.shadow.normalBias = .014; sun.shadow.radius = 1.7; scene.add(sun, sun.target);
const sunFrame = new Q().setFromRotationMatrix(new THREE.Matrix4().lookAt(SUN, new V(), UP)), sunBack = sunFrame.clone().invert(), _s = new V();
function placeSun(at, wide) { if (wide !== WIDE || !sun.placed) { WIDE = wide; sun.placed = true; Object.assign(sun.shadow.camera, { left: -wide, right: wide, top: wide, bottom: -wide }); sun.shadow.camera.updateProjectionMatrix(); } const step = 2 * WIDE / MAP, p = _s.copy(at).applyQuaternion(sunBack); p.x = round(p.x / step) * step; p.y = round(p.y / step) * step; sun.target.position.copy(p.applyQuaternion(sunFrame)); sun.position.copy(sun.target.position).addScaledVector(SUN, 80); }
const light = { sun: SUN, key: { r: KEY[0], g: KEY[1], b: KEY[2] }, sky: { r: .62, g: .60, b: .66 } };

// Who and what rides ----------------------------------------------------------------------------
const _a = new V(), _b = new V(), _q = new Q(), ride = new IbexRide({ height, rough }), figure = new Figure(scene, env), eye = new Chase(), pilot = new Pilot(); let bike = null, fx = null, land = null;
const _inv = new Q(), pedals = [new Q(), new Q()];
function lay(dt, slowed = dt) {
  const { rider } = figure, { see } = ride; bike.root.quaternion.copy(rider.turn).multiply(rider.frame.turn); bike.root.position.copy(rider.frame.at).applyQuaternion(rider.turn).add(rider.at); _inv.copy(rider.frame.turn).invert(); rider.pedals.forEach((q, i) => pedals[i].copy(_inv).multiply(q));
  bike.pose({ front: see.front, rear: see.rear, fork: rider.fork, rollFront: see.rollFront, rollRear: see.rollRear, crank: see.crank, post: rider.post, pedals, brakes: [ride.brake * .9, ride.brake] }); bike.blow(dt, ride.thrust, ride.trim); bike.root.updateMatrixWorld(true); void slowed;
}
const who = { position: new V(), velocity: ride.see.vel, up: new V(), aloft: false, left: 9, lands: null, hit: 0, rough: 0, urge: 0, facing: 0, head: figure.head }, ground = { height };
const _before = new THREE.Matrix4(); let hadView = false;
function follow(dt) {
  camera.updateMatrixWorld(); camera.updateProjectionMatrix(); _before.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);      // where it stood a moment ago, for what is smeared
  who.position.copy(ride.see.mass); who.up.set(0, 1, 0).applyQuaternion(ride.turn); who.aloft = !ride.grounded; who.left = ride.left; who.lands = ride.lands || null; who.rough = ride.rough; who.urge = ride.jet; who.gravity = ride.gravity; _a.set(0, 0, -1).applyQuaternion(ride.turn); who.facing = atan2(-_a.x, -_a.z); eye.update(dt, who, ground); who.hit = 0;
  camera.position.copy(eye.position); camera.quaternion.copy(eye.quaternion); camera.fov = eye.fov; figure.within(eye.first && eye.inside.x > .5 || camera.position.distanceToSquared(figure.head.position) < .09);
}

// The picture: the sky behind, what goes by smeared, and the light as a film would have it -------------
let target, quad; const U = { inverse: uniform(new THREE.Matrix4()), before: uniform(new THREE.Matrix4()), from: uniform(new V()), sun: uniform(SUN), size: uniform(new THREE.Vector2()), many: uniform(2), near: uniform(.07), who: uniform(new THREE.Vector4()), under: uniform(new THREE.Vector4(0, 1, 0, 0)), smear: uniform(0) };
const compose = wgslFn(/* wgsl */`fn compose(tex: texture_2d<f32>, deep: texture_depth_2d, near: f32, uvIn: vec2f, inverse: mat4x4f, before: mat4x4f, eye: vec3f, sun: vec3f, size: vec2f, many: f32, who: vec4f, under: vec4f, smear: f32) -> vec4f {
  let n = i32(many); let cell = floor(uvIn * size / many) * many; let mid = (cell + .5 * many) / size; let ray = inverse * vec4f(mid.x * 2.0 - 1.0, 1.0 - mid.y * 2.0, .5, 1.0); let way = normalize(ray.xyz / ray.w - eye);
  let z0 = max(textureLoad(deep, vec2i(cell), 0), 2e-6); let p4 = inverse * vec4f(mid.x * 2.0 - 1.0, 1.0 - mid.y * 2.0, z0, 1.0); let p = p4.xyz / p4.w; let was = before * vec4f(p, 1.0); let uvWas = vec2f(was.x / was.w * .5 + .5, .5 - was.y / was.w * .5);
  var go = (mid - uvWas) * smear; let long = length(go * size); go *= min(1.0, .026 * size.x / max(long, 1.0)); let mine = ibexMine(p, who, under);
  var sum = vec3f(0.0); var all = 0.0; let taps = select(n * n, 12, long * (1.0 - mine) > 1.6); let blurred = long * (1.0 - mine) > 1.6; let jig = fract(52.9829189 * fract(dot(cell, vec2f(.06711056, .00583715))));
  for (var k = 0; k < taps; k++) {
    var at = vec2i(cell) + vec2i(k % n, k / n); var w = 1.0;
    if (blurred) { let t = (f32(k) + jig) / 12.0 - .5; at = vec2i(clamp((mid + go * (1.0 - mine) * t) * size, vec2f(0.0), size - 1.0)); }
    let z = textureLoad(deep, at, 0); let c = textureLoad(tex, at, 0); let a = clamp(c.a, 0.0, 1.0); let off = near / max(z, 1e-7);
    // who rides stays sharp, and is not drawn out over what goes by
    if (blurred) { let u = (vec2f(at) + .5) / size; let q4 = inverse * vec4f(u.x * 2.0 - 1.0, 1.0 - u.y * 2.0, max(z, 2e-6), 1.0); w = max(1.0 - ibexMine(q4.xyz / q4.w, who, under), .001); }
    let hazy = (1.0 - exp(-max(off - 50.0, 0.0) / 5200.0)) * select(0.0, 1.0, off < 60000.0); let body = mix(c.rgb, vec3f(.52, .57, .68) + vec3f(.46, .30, .10) * pow(max(dot(way, sun), 0.0), 5.0), hazy);
    var v = body; if (a < 1.0) { v = mix(max(skyOf(way, sun), vec3f(0.0)), body, a); } v *= 1.02; let m = clamp(v * (2.51 * v + .03) / (v * (2.43 * v + .59) + .14), vec3f(0.0), vec3f(1.0)); sum += pow(m, vec3f(1.0 / 2.2)) * w; all += w;
  }
  let r = length(uvIn - .5); let out = sum / all; let grey = dot(out, vec3f(.2126, .7152, .0722)); return vec4f(mix(vec3f(grey), out, 1.06) * (1.0 - .24 * smoothstep(.42, .86, r)), 1.0);
}`, [wgslFn(SKY), wgslFn(`fn ibexMine(p: vec3f, who: vec4f, under: vec4f) -> f32 { return (1.0 - smoothstep(who.w * .85, who.w, distance(p, who.xyz))) * smoothstep(.03, .09, dot(under.xyz, p) - under.w); }`)]);
function fit(w, h, ss) {
  const W = w * ss, H = h * ss; if (target?.width === W && target.height === H) return; target?.dispose(); target = new RenderTarget(W, H, { type: HalfFloatType, depthTexture: new DepthTexture(W, H, FloatType) }); target.texture.minFilter = target.texture.magFilter = THREE.NearestFilter;
  const m = new MeshBasicNodeMaterial(); m.depthTest = m.depthWrite = false; m.fragmentNode = vec4(compose({ tex: texture(target.texture), deep: texture(target.depthTexture), near: U.near, uvIn: uv(), inverse: U.inverse, before: U.before, eye: U.from, sun: U.sun, size: U.size, many: U.many, who: U.who, under: U.under, smear: U.smear })); quad = new QuadMesh(m); U.size.value.set(W, H); U.many.value = ss;
}
function render(smear = 0) {
  const at = ride.see.mass, off = camera.position.distanceTo(at); placeSun(_a.copy(at).addScaledVector(_b.copy(ride.see.vel).setY(0), .22), off > 14 ? 34 : 15); camera.aspect = target.width / target.height; camera.updateProjectionMatrix(); scene.updateMatrixWorld(true); bike.setDetail(off); land.update(camera.position);
  renderer.setRenderTarget(target); renderer.setClearColor(0, 0); renderer.clear(); world.beginFrame(scene, camera); world.draw(scene, camera, target, 'opaque'); world.draw(scene, camera, target, 'transparent');
  U.inverse.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse); U.before.value.copy(_before); U.from.value.setFromMatrixPosition(camera.matrixWorld); U.who.value.set(at.x, at.y - .1, at.z, 1.75); if (ride.grounded) { const n = ride.normal, w = ride.rear.on ? ride.rear.point : ride.front.point; U.under.value.set(n.x, n.y, n.z, n.dot(w)); } else { _a.copy(ride.lands || at); const y = height(at.x, at.z); U.under.value.set(0, 1, 0, y); } U.smear.value = hadView ? smear : 0;
  renderer.setRenderTarget(null); quad.render(renderer); hadView = true;
}
let fine = 2, slowFor = 0;
function keepUp(gap) { if (!fine || gap > .25) return; slowFor = gap > .021 ? slowFor + gap : max(0, slowFor - gap * 2); if (slowFor > 1.5) { fine--; slowFor = 0; resize(); } }
function resize() { const dpr = min(devicePixelRatio || 1, 2) * (fine ? 1 : .7), w = max(2, round(innerWidth * dpr)), h = max(2, round(innerHeight * dpr)); renderer.setPixelRatio(1); renderer.setSize(w, h, false); fit(w, h, fine < 2 || w * h * 4 > 16.8e6 ? 1 : 2); hadView = false; }

// What is asked of it -------------------------------------------------------------------------------
const keys = {}, input = { steer: 0, go: 0, brake: 0, crouch: false, jet: false, trick: false, spin: 0, flip: 0, way: { side: 0, pitch: 0 } }; let pad = null, rate = 1, sound = null;
// What is held on the ground means nothing in the air till it is let go and pressed again. In the air a side or an end
// turns it over; pressed together with the one key it is which trick
const stale = { side: 0, pitch: 0, space: false }, since = { side: 0, pitch: 0 }, taken = { side: 0, pitch: 0 };
function fresh(name, v, air, dt) { if (!air) { stale[name] = v; since[name] = 0; taken[name] = 0; return 0; } if (stale[name] && (sign(v) !== sign(stale[name]) || abs(v) < .25)) stale[name] = 0; const now = stale[name] ? 0 : v; since[name] = abs(now) > .25 ? since[name] + dt : 0; if (!since[name]) taken[name] = 0; return now; }
function ask(dt) {
  const k = (...n) => n.some((c) => keys[c]) ? 1 : 0, air = !ride.grounded, p = pad; let side = k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft'), ahead = k('KeyW', 'ArrowUp'), back = k('KeyS', 'ArrowDown'); if (p) { if (abs(p.x) > .02) side = p.x; ahead = max(ahead, clamp((-p.y - .15) * 2.2, 0, 1)); back = max(back, p.lt); }
  const space = !!(k('Space') || p?.jump), pitch = (k('KeyS', 'ArrowDown') || (p && p.y > .4 ? 1 : 0)) - (k('KeyW', 'ArrowUp') || (p && p.y < -.4 ? 1 : 0)); if (!air) stale.space = space; else if (!space) stale.space = false;
  const s = fresh('side', side, air, dt), e = fresh('pitch', pitch, air, dt), press = air && space && !stale.space;
  input.steer = air ? 0 : side; input.go = ahead; input.brake = back; input.crouch = !air && space; input.jet = !!k('MouseRight', 'ShiftLeft', 'ShiftRight') || (p?.rt || 0) > .15; input.trick = press;
  if (press) { if (s) taken.side = sign(s); if (e) taken.pitch = sign(e); input.way.side = sign(s); input.way.pitch = sign(e); }
  // (a moment is left for the key that makes a trick of it)
  input.spin = !taken.side && since.side > .085 ? s : 0; input.flip = !taken.pitch && since.pitch > .085 ? e : 0;
}
function readPad(dt) {
  const p = [...(navigator.getGamepads?.() || [])].find((q) => q?.connected && q.axes.length >= 4); if (!p) { pad = null; return; } const soft = (v) => abs(v) < .12 ? 0 : (v - sign(v) * .12) / .88, b = (i) => p.buttons[i]?.value || 0; const held = pad?.held || {};
  // the buttons a board has (src/pad-bindings.js): Y or A to jump, B to look, X back to the top, the triggers for jets and brake
  pad = { x: soft(p.axes[0]), y: soft(p.axes[1]), lt: b(6), rt: b(7), jump: b(3) > .5 || b(0) > .5, held }; const lx = soft(p.axes[2]), ly = soft(p.axes[3]); if (lx || ly) eye.look(-lx * 2.8 * dt, -ly * 2 * dt); if (b(11) > .5) eye.rest = 9;
  for (const [i, f] of [[1, () => sight(!eye.first)], [2, () => begin()], [9, () => document.body.classList.toggle('hide')], [12, () => slow(rate === 1)], [13, () => itself(!demo)]]) { const on = b(i) > .5; if (on && !held[i]) { f(); listen(); } held[i] = on; }
}
let demo = false, script = null, clock = 0; const log = [], best = { air: 0, fast: 0 };

// Told on the screen ----------------------------------------------------------------------------------
let toldFor = 0, shownAt = 0; const PLACES = [['start', '起步平台'], ['flow', '弯墙土路'], ['jumps', '跳台'], ['stones', '碎石区'], ['dip', '65 度爬坡'], ['saddle', '近乎垂直的石面'], ['cliffs', '六级断崖'], ['run-in', '峡谷'], ['ridge', '窄石脊'], ['bends', '急弯下坡'], ['meadow', '山脚']];
const show = (a, b) => { const [t, s] = $('trick').children; t.textContent = a; s.textContent = b; $('trick').classList.add('on'); toldFor = 2.1; };
function tell(e) {
  if (e.kind === 'land') { const what = [], n = abs(e.over), turns = abs(e.turns) * 360; if (n && turns) what.push(NAMES.cork + ` ${turns}`); else { if (n) what.push((n > 1 ? ['', '', '两周', '三周'][min(3, n)] : '') + (e.over > 0 ? NAMES.back : NAMES.front)); if (turns) what.push(`${NAMES.spin} ${turns}`); } for (const k of e.tricks) what.push(ACTS[k].name); if (e.air < .6 && !what.length) return; best.air = max(best.air, e.air); show(what.join(' + ') || '腾空', `滞空 ${e.air.toFixed(1)} 秒`); }
  else if (e.kind === 'fall') show('摔倒了', '喷口正在把车扶正');
}
function hud(dt, now) { if ((toldFor -= dt) < 0) $('trick').classList.remove('on'); if (now - shownAt < 90) return; shownAt = now; best.fast = max(best.fast, ride.speed * 3.6); $('speed').firstElementChild.textContent = round(ride.speed * 3.6); $('fuel').firstElementChild.style.transform = `scaleX(${ride.charge.toFixed(3)})`; const d = -ride.mass.z, at = PLACES.findLast(([k]) => d >= SECTIONS[k].from - 12); $('run').textContent = `${at?.[1] || ''}　${max(0, round(d))} / ${round(COURSE.long)} 米　最快 ${round(best.fast)}${best.air ? `　最长滞空 ${best.air.toFixed(1)} 秒` : ''}`; }

// Run ---------------------------------------------------------------------------------------------------
function begin({ d = 12, x = null, yaw = null, speed = 0 } = {}) {
  const z = -d, way = yaw ?? atan2(-(middle(z - 3) - middle(z + 3)), 6) * 1; ride.reset(x ?? middle(z), z, way); if (speed) { ride.vel.set(0, 0, -1).applyQuaternion(ride.q).multiplyScalar(speed); ride.speed = speed; for (const w of ride.wheels) w.rate = speed / .372; } ride.see.vel.copy(ride.vel);
  figure.rider.reset(); if (speed) { figure.rider.stand.set(0); } pilot.reset(); fx?.clear(); eye.cut(); eye.turnYaw = eye.turnPitch = 0; hadView = false; clock = 0; for (let k = 0; k < 6; k++) figure.update(1 / 60, ride, height); if (bike) lay(1e-3);
}
function tick(dt) {
  if (demo) pilot.ask(dt, ride, input); else if (!script) ask(dt); ride.update(dt, input); clock += dt;
  for (const e of ride.events) { tell(e); log.push({ t: +clock.toFixed(2), d: round(-ride.mass.z), ...e }); if (e.kind === 'land') { fx.land(ride, e.impact); who.hit = e.impact; sound?.land(e.impact); } else if (e.kind === 'fall') { fx.land(ride, max(6, e.impact)); who.hit = max(5, e.impact); sound?.land(max(6, e.impact), true); } else if (e.kind === 'leave') sound?.leave(e.pop); else if (e.kind === 'trick') sound?.catch_(); } ride.events.length = 0;
  figure.update(dt, ride, height); lay(dt); fx.update(dt, ride, bike, camera.position, light, height, { rush: eye.rush, velocity: ride.see.vel });
  if (-ride.mass.z > COURSE.long - 6 && !script || ride.mass.y < height(ride.mass.x, ride.mass.z) - 30) begin();
}
const press = (id, on) => $(id).setAttribute('aria-pressed', !!on), listen = () => { if (!sound) sound = new IbexSound(new AudioContext()); };
const sight = (on) => { eye.toggle(on); press('view', on); }, slow = (on) => { rate = on ? .25 : 1; press('slow', on); }, itself = (on) => { demo = on; press('demo', on); if (on && ride.speed < 1) { const d = -ride.mass.z; if (d > COURSE.long - 200) begin(); else pilot.reset(); } };
$('top').onclick = () => { begin(); canvas.focus(); }; $('view').onclick = () => { sight(!eye.first); canvas.focus(); }; $('slow').onclick = () => { slow(rate === 1); canvas.focus(); }; $('demo').onclick = () => { itself(!demo); listen(); canvas.focus(); };
const START = { start: 12, flow: SECTIONS.flow.from, jumps: SECTIONS.jumps.from - 40, stones: SECTIONS.stones.from - 20, dip: SECTIONS.dip.from - 10, saddle: SECTIONS.face.from - 45, cliffs: CLIFFS[0].d - 34, 'run-in': SECTIONS['run-in'].from, ridge: SECTIONS.ridge.from, bends: SECTIONS.bends.from, meadow: SECTIONS.meadow.from };
for (const [k, name] of PLACES) $('go').append(new Option(name, k)); $('go').onchange = () => { const k = $('go').value; if (k) begin({ d: START[k] }); $('go').value = ''; canvas.focus(); }; $('pull').onchange = () => { ride.gravity = +$('pull').value; canvas.focus(); }; if (query.has('g')) { ride.gravity = +query.get('g'); $('pull').value = query.get('g'); }
[['view', 0], ['slow', 0], ['demo', 0]].forEach(([n, v]) => press(n, v));
addEventListener('keydown', (e) => { if (e.ctrlKey || e.metaKey || e.altKey || !/^(Key[WASDRTVH]|Arrow|Space|Shift)/.test(e.code)) return; e.preventDefault(); listen(); if (e.repeat) return; if (/^(Key[WASD]|Arrow|Space)/.test(e.code) && demo) itself(false); if (e.code === 'KeyR') begin(); else if (e.code === 'KeyV') sight(!eye.first); else if (e.code === 'KeyT') slow(rate === 1); else if (e.code === 'KeyH') document.body.classList.toggle('hide'); keys[e.code] = true; });
addEventListener('keyup', (e) => { keys[e.code] = false; }); addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
// the right button is the engines, as long as it is held (each button tells of itself here, which a pointer's do not)
addEventListener('mousedown', (e) => { if (e.button === 2 && e.target === canvas) { keys.MouseRight = true; listen(); } }); addEventListener('mouseup', (e) => { if (e.button === 2) keys.MouseRight = false; }); addEventListener('contextmenu', (e) => { if (e.target === canvas || document.pointerLockElement) e.preventDefault(); });
let drag = null; canvas.addEventListener('pointerdown', (e) => { canvas.focus(); listen(); drag = [e.clientX, e.clientY]; if (!document.pointerLockElement) canvas.requestPointerLock?.()?.catch?.(() => {}); }); addEventListener('pointerup', () => { drag = null; });
addEventListener('pointermove', (e) => { let dx = 0, dy = 0; if (document.pointerLockElement === canvas) { dx = e.movementX; dy = e.movementY; } else if (drag) { dx = e.clientX - drag[0]; dy = e.clientY - drag[1]; drag = [e.clientX, e.clientY]; } else return; eye.look(-dx * .0024, -dy * .0021); });
canvas.addEventListener('wheel', (e) => { e.preventDefault(); eye.stretch(e.deltaY); }, { passive: false }); addEventListener('resize', resize);

const [kit, made] = await Promise.all([loadIbex(), buildGround(scene, env), figure.ready]); land = made; if (query.has('hold')) await land.lit; bike = new Ibex(kit); scene.add(bike.root); bike.setEnvironment(env, 1.1, false); berthUniforms?.uBerth?.value?.set?.(0, 0, 0, 0); bike.uniforms.uDust.value.set(.42, .31, .21, .12); bike.uniforms.uLampHigh.value.set(.6, 1, 2.6, 0); bike.uniforms.uLampLow.value.set(0, 3, 1, 3); bike.uniforms.uUp.value.set(0, 1, 0);
bike.root.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; }); fx = new IbexFx(scene);

window.lab = {
  ride, figure, eye, camera, bad, THREE, log, begin, bike, fx, SECTIONS, CLIFFS, GORGE, height, hold: query.has('hold'), get fine() { return fine; }, input,
  gravity(g) { ride.gravity = g; },
  /** rows: [seconds, { steer, go, … }], or 'demo'; `air`: such rows that begin when it leaves the ground. Until so many seconds. */
  run(rows, until, { air = null, dt = 1 / 60, each = null } = {}) {
    script = rows; demo = rows === 'demo'; while (clock < until - 1e-6) {
      if (!demo) { let list = rows, now = clock; if (air && !ride.grounded) { list = air; now = ride.air; } let t = 0, k = 0; while (k < list.length - 1 && now >= t + list[k][0] - 1e-6) t += list[k++][0]; Object.assign(input, { steer: 0, go: 0, brake: 0, crouch: false, jet: false, trick: false, spin: 0, flip: 0, way: { side: 0, pitch: 0 } }, list[k][1]); if ('first' in list[k][1]) eye.first = list[k][1].first; if (list[k][1].fall && !ride.down) ride.throw(); }
      if (this.force && !ride.grounded && ride.air > .08) { const T = ACTS[this.force].best; ride.act = { kind: this.force, u: 0, time: T, pace: 1 / T, side: 1 }; this.force = null; } tick(dt); follow(dt); each?.(clock);
    }
  },
  /** The eye as played, or { side, distance, rise, up, fov } round who rides, side 0 from behind, going with them. */
  async shoot(w, h, view = null, smear = null, quality = .92) {
    renderer.setSize(w, h, false); fit(w, h, 2);
    if (view) { const { side = 0, distance = 3.4, up = .1, rise = .5, fov = 36 } = view, a = (view.still ?? eye.heading) + side; _a.copy(ride.see.mass).addScaledVector(UP, up); if (view.on === 'bike') _a.copy(bike.root.position).add(_b.set(...(view.at || [0, .6, 0])).applyQuaternion(bike.root.quaternion)); camera.position.set(_a.x + sin(a) * distance, _a.y + rise, _a.z + cos(a) * distance); camera.position.y = max(camera.position.y, height(camera.position.x, camera.position.z) + .12); camera.up.copy(UP); camera.lookAt(_a); camera.fov = fov; figure.within(false); }
    render(smear ?? (view ? 0 : eye.smear * .55)); const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(canvas, 0, 0); return c.toDataURL('image/jpeg', quality).split(',')[1];
  },
};
resize(); begin(); if (query.has('at')) begin({ d: START[query.get('at')] ?? +query.get('at') }); if (query.has('demo')) itself(true); say(''); canvas.focus(); window.loadedIn = performance.now() - began; let last = performance.now();
requestAnimationFrame(function frame(now) {
  requestAnimationFrame(frame); if (window.lab.hold) return; const gap = (now - last) / 1000, real = min(gap, .1); last = now; keepUp(gap); if (!(real > 0)) return;
  readPad(real); const dt = real * rate; tick(dt); follow(dt); hud(real, now); sound?.update(ride, { burn: max(bike.engines[0].burn, bike.engines[1].burn), nose: max(...bike.noses.map((n) => n.burn)), first: eye.first }); render(eye.smear * clamp(1 / 60 / max(gap, 1 / 240), .3, 2) * .55);
});
window.ready = true;
