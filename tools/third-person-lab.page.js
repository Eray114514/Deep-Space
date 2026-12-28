// A place to try the explorer from outside: ground of every sort, the keys,
// and a camera behind. Nothing here is part of the game.
import * as THREE from 'three';
import { WebGPURenderer, PMREMGenerator, RenderTarget, DepthTexture, FloatType, HalfFloatType, QuadMesh, MeshBasicNodeMaterial } from 'three/webgpu';
import { wgslFn, texture, uniform, uv, vec4 } from 'three/tsl';
import '/src/webgpu/world/index.js';
import { WgslWorldRenderer } from '/src/webgpu/world/wgsl-mesh.js';
import { portStandardMaterial } from '/src/webgpu/world/standard-wgsl.js';
import { Mover, PACE, clamp, lerp, smoothstep, wrap, ease } from './third-person/mover.js';
import { Steps } from './third-person/steps.js';
import { Figure } from './third-person/figure.js';
import { blocks, height, landAt, PLACES, ROUGH, RIDGES } from './third-person/course.js';

const { sin, cos, PI, max, min, hypot, abs } = Math;
const $ = (id) => document.getElementById(id);
const say = (text) => { $('say').textContent = text; $('say').classList.toggle('off', !text); };
if (!navigator.gpu) { say('这个浏览器不支持 WebGPU，请用新版 Chrome 或 Edge 打开。'); throw new Error('no WebGPU'); }

const renderer = new WebGPURenderer({ antialias: false, reversedDepthBuffer: true, alpha: false });
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;      // compose() below writes what the screen shows
renderer.toneMapping = THREE.NoToneMapping;
await renderer.init();
if (!renderer.backend.device) { say('没有拿到显卡。关掉一些占用显卡的页面，再刷新试试。'); throw new Error('no GPU device'); }
const canvas = renderer.domElement; canvas.tabIndex = 0;
document.body.prepend(canvas);
const bad = [];
renderer.backend.device.addEventListener('uncapturederror', (e) => { bad.push(e.error.message); console.error(e.error.message); });
const world = new WgslWorldRenderer(renderer), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(48, 1, .08, 600);
scene.add(camera);

// Light ---------------------------------------------------------------------
const SUN = new THREE.Vector3(-.52, .60, .46).normalize();
const SKY = /* wgsl */`fn skyOf(d: vec3f, sun: vec3f) -> vec3f {
  let up = max(d.y, 0.0);
  let k = pow(1.0 - up, 4.0);
  var c = mix(vec3f(.17, .33, .66), vec3f(.80, .86, .92), k);
  let s = max(dot(d, sun), 0.0);
  c += vec3f(1.0, .86, .66) * (pow(s, 7.0) * .16 + pow(s, 90.0) * .5);
  c += vec3f(26.0, 23.0, 19.0) * smoothstep(.99965, .99985, s);
  let a = atan2(d.x, -d.z);
  let ridge = .040 + .022 * sin(a * 5.0 + 1.0) + .014 * sin(a * 13.0) + .006 * sin(a * 37.0 + 2.0);
  let far = .072 + .030 * sin(a * 3.0 + 4.0) + .012 * sin(a * 11.0 + 1.0);
  c = mix(c, vec3f(.56, .64, .73), smoothstep(far + .004, far - .004, d.y) * .75);
  c = mix(c, vec3f(.36, .42, .44), smoothstep(ridge + .003, ridge - .003, d.y) * .8);
  return mix(c, vec3f(.34, .33, .29), smoothstep(.004, -.02, d.y));
}`;
function skyAt(d) {
  const k = Math.pow(1 - max(d.y, 0), 4), s = max(d.dot(SUN), 0), low = smoothstep(-d.y, -.004, .02);
  const glow = Math.pow(s, 7) * .16 + Math.pow(s, 90) * .5;
  return [[.17, .80, 1, .34], [.33, .86, .86, .33], [.66, .92, .66, .29]].map(([z, h, g, b]) => lerp(lerp(z, h, k) + g * glow, b, low));
}
const env = (() => {
  const w = 512, h = 256, data = new Float32Array(w * h * 4), d = new THREE.Vector3();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const phi = ((x + .5) / w - .5) * 2 * PI, th = ((y + .5) / h - .5) * PI;
    d.set(cos(th) * cos(phi), sin(th), cos(th) * sin(phi));
    data.set([...skyAt(d), 1], (y * w + x) * 4);
  }
  const map = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, FloatType);
  map.mapping = THREE.EquirectangularReflectionMapping; map.minFilter = map.magFilter = THREE.LinearFilter; map.needsUpdate = true;
  return new PMREMGenerator(renderer).fromEquirectangular(map).texture;
})();
const sun = new THREE.DirectionalLight(0xffffff, 1);
sun.color.setRGB(3.3, 3.0, 2.55);
sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096);
const WIDE = 17;
Object.assign(sun.shadow.camera, { left: -WIDE, right: WIDE, top: WIDE, bottom: -WIDE, near: 1, far: 90 });
sun.shadow.bias = -.0003; sun.shadow.normalBias = .012; sun.shadow.radius = 1.6;
scene.add(sun, sun.target);
const sunFrame = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().lookAt(SUN, new THREE.Vector3(), new THREE.Vector3(0, 1, 0))), sunBack = sunFrame.clone().invert();
function placeSun(at) {
  // by whole texels, or the edges crawl
  const step = 2 * WIDE / 4096, p = at.clone().applyQuaternion(sunBack);
  p.x = Math.round(p.x / step) * step; p.y = Math.round(p.y / step) * step;
  sun.target.position.copy(p.applyQuaternion(sunFrame));
  sun.position.copy(sun.target.position).addScaledVector(SUN, 45);
}

// Ground --------------------------------------------------------------------
function paint(size, draw) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  let s = 77; const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  draw(c.getContext('2d'), size, r);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}
const blot = (x, r, size, n, big, tones, alpha) => {
  for (let i = 0; i < n; i++) {
    const q = big * (.3 + r()), a = r() * size, b = r() * size; x.fillStyle = `rgba(${tones[(r() * tones.length) | 0]},${alpha * r()})`;
    for (const dx of [0, -size, size]) for (const dy of [0, -size, size]) if (a + dx + q > 0 && a + dx - q < size && b + dy + q > 0 && b + dy - q < size) { x.beginPath(); x.arc(a + dx, b + dy, q, 0, 7); x.fill(); }
  }
};
// Two metres of it, ruled by the half metre, so that a boot that slides is seen to.
const slab = (base, line) => paint(1024, (x, n, r) => {
  x.fillStyle = base; x.fillRect(0, 0, n, n);
  blot(x, r, n, 260, 60, ['60,58,52', '190,186,176'], .05); blot(x, r, n, 9000, 2.2, ['40,38,34', '205,200,188'], .22);
  x.strokeStyle = line; x.lineWidth = 2; for (let i = 0; i <= 4; i++) { x.beginPath(); x.moveTo(i * n / 4, 0); x.lineTo(i * n / 4, n); x.moveTo(0, i * n / 4); x.lineTo(n, i * n / 4); x.stroke(); }
  x.lineWidth = 6; x.strokeRect(0, 0, n, n);
});
const soil = paint(1024, (x, n, r) => {
  x.fillStyle = '#77694f'; x.fillRect(0, 0, n, n);
  blot(x, r, n, 420, 70, ['88,74,52', '136,122,94', '92,92,60'], .16); blot(x, r, n, 5200, 5, ['64,54,38', '160,146,116'], .20); blot(x, r, n, 9000, 2, ['48,40,28', '182,168,138'], .34);
});
const stuff = (map, roughness = .93) => { const m = new THREE.MeshStandardMaterial({ map, roughness, metalness: 0, envMap: env }); portStandardMaterial(m, true); return m; };
const floorStuff = stuff(slab('#928a78', 'rgba(58,54,46,.55)')), soilStuff = stuff(soil, .97), builtStuff = stuff(slab('#9b9484', 'rgba(70,64,52,.45)')), edgeStuff = new THREE.MeshStandardMaterial({ color: 0xb06a22, roughness: .8, envMap: env });
portStandardMaterial(edgeStuff, true);

function sheet(x0, x1, z0, z1, step, material, scale, skip = null) {
  const nx = Math.round((x1 - x0) / step), nz = Math.round((z1 - z0) / step), p = new Float32Array((nx + 1) * (nz + 1) * 3), n = new Float32Array(p.length), t = new Float32Array((nx + 1) * (nz + 1) * 2), idx = [];
  for (let j = 0, k = 0; j <= nz; j++) for (let i = 0; i <= nx; i++, k++) {
    const x = x0 + i * step, z = z0 + j * step, e = min(step, .12), dx = (landAt(x + e, z) - landAt(x - e, z)) / (2 * e), dz = (landAt(x, z + e) - landAt(x, z - e)) / (2 * e), l = hypot(dx, 1, dz);
    p.set([x, landAt(x, z), z], k * 3); n.set([-dx / l, 1 / l, -dz / l], k * 3); t.set([x / scale, z / scale], k * 2);
    if (i && j && !skip?.(x - step / 2, z - step / 2)) idx.push(k - nx - 2, k - 1, k, k - nx - 2, k, k - nx - 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.BufferAttribute(n, 3)); g.setAttribute('uv', new THREE.BufferAttribute(t, 2)); g.setIndex(idx);
  const mesh = new THREE.Mesh(g, material); mesh.receiveShadow = true; mesh.castShadow = false; scene.add(mesh);
  return mesh;
}
const within = (o, x, z) => x > o.x0 && x < o.x1 && z > o.z0 && z < o.z1;
const yard = { x0: -16, x1: 30, z0: -46, z1: 34 };
sheet(-120, 120, -120, 120, 1, soilStuff, 3, (x, z) => within(ROUGH, x, z) || within(yard, x, z));
sheet(ROUGH.x0, ROUGH.x1, ROUGH.z0, ROUGH.z1, .08, soilStuff, 3).castShadow = true;
sheet(yard.x0, yard.x1, yard.z0, yard.z1, .5, floorStuff, 2, (x, z) => within(RIDGES, x, z));
sheet(RIDGES.x0, RIDGES.x1, RIDGES.z0, RIDGES.z1, .1, floorStuff, 2).castShadow = true;

// What is built, each with its sides, and a painted edge where one can trip.
{
  const p = [], n = [], t = [], ep = [], en = [];
  const quad = (a, b, c, d, to = [p, n, t]) => {
    const u = new THREE.Vector3().subVectors(b, a), w = new THREE.Vector3().subVectors(d, a), m = u.clone().cross(w).normalize();
    for (const v of [a, b, c, a, c, d]) { to[0].push(v.x, v.y, v.z); to[1].push(m.x, m.y, m.z); to[2]?.push(...(abs(m.y) > .5 ? [v.x / 2, v.z / 2] : abs(m.x) > .5 ? [v.z / 2, v.y / 2] : [v.x / 2, v.y / 2])); }
  };
  const P = (x, y, z) => new THREE.Vector3(x, y, z);
  for (const b of blocks) {
    const at = (x, z) => (b.axis === 'z' ? lerp(b.h, b.to, (z - b.z0) / (b.z1 - b.z0)) : b.axis === 'x' ? lerp(b.h, b.to, (x - b.x0) / (b.x1 - b.x0)) : b.h);
    const A = P(b.x0, at(b.x0, b.z1), b.z1), B = P(b.x1, at(b.x1, b.z1), b.z1), C = P(b.x1, at(b.x1, b.z0), b.z0), D = P(b.x0, at(b.x0, b.z0), b.z0), f = (v) => P(v.x, -.05, v.z);
    quad(A, B, C, D); quad(f(A), f(B), B, A); quad(f(B), f(C), C, B); quad(f(C), f(D), D, C); quad(f(D), f(A), A, D);
    if (b.axis) continue;
    const e = .035, y = b.h + .0025;
    quad(P(b.x0, y, b.z0 + e), P(b.x1, y, b.z0 + e), P(b.x1, y, b.z0), P(b.x0, y, b.z0), [ep, en]); quad(P(b.x0, y, b.z1), P(b.x1, y, b.z1), P(b.x1, y, b.z1 - e), P(b.x0, y, b.z1 - e), [ep, en]);
    quad(P(b.x0, y, b.z1), P(b.x0 + e, y, b.z1), P(b.x0 + e, y, b.z0), P(b.x0, y, b.z0), [ep, en]); quad(P(b.x1 - e, y, b.z1), P(b.x1, y, b.z1), P(b.x1, y, b.z0), P(b.x1 - e, y, b.z0), [ep, en]);
  }
  const make = (p, n, t, m) => {
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); if (t) g.setAttribute('uv', new THREE.Float32BufferAttribute(t, 2));
    const mesh = new THREE.Mesh(g, m); mesh.castShadow = !!t; mesh.receiveShadow = true; scene.add(mesh);
  };
  make(p, n, t, builtStuff); make(ep, en, null, edgeStuff);
}

// Prints ----------------------------------------------------------------------
const PRINTS = 60, printStuff = new THREE.MeshStandardMaterial({ color: 0x1d2a33, roughness: 1, transparent: true, opacity: .55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 });
portStandardMaterial(printStuff, false);
const sole = new THREE.Shape(); sole.absellipse(0, .115, .047, .098, 0, 7); const heel = new THREE.Shape(); heel.absellipse(0, -.035, .037, .038, 0, 7);
const soleShape = new THREE.ShapeGeometry([sole, heel], 14).rotateX(-PI / 2);
const prints = Array.from({ length: PRINTS }, () => { const m = new THREE.Mesh(soleShape, printStuff); m.visible = false; m.renderOrder = 3; scene.add(m); return m; });
let nextPrint = 0;
function print(e) {
  const m = prints[nextPrint++ % PRINTS];
  m.position.set(e.x, e.y + .006, e.z); m.quaternion.copy(e.tilt).multiply(_q.setFromAxisAngle(_up, e.dir)); m.userData.on = true; m.visible = show.prints;
}
const _q = new THREE.Quaternion(), _up = new THREE.Vector3(0, 1, 0);

// Sticks: the skeleton as it was solved, drawn through the suit ------------------
const LINKS = [['hip', 0, 'knee', 0], ['knee', 0, 'ankle', 0], ['hip', 1, 'knee', 1], ['knee', 1, 'ankle', 1], ['hip', 0, 'hip', 1], ['pelvis', , 'chest'], ['chest', , 'neck'], ['neck', , 'head'], ['shoulder', 0, 'shoulder', 1], ['shoulder', 0, 'elbow', 0], ['elbow', 0, 'wrist', 0], ['shoulder', 1, 'elbow', 1], ['elbow', 1, 'wrist', 1]];
const stickStuff = [0xff9b2e, 0x35d0ff, 0xf4f6f7].map((c) => { const m = new THREE.MeshStandardMaterial({ color: 0, emissive: c, transparent: true, depthTest: false }); portStandardMaterial(m, false); return m; });
const sticks = LINKS.map(([, i, , j]) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(.011, .011, 1, 8), stickStuff[i === j && i !== undefined ? i : 2]); m.renderOrder = 9; m.visible = false; m.frustumCulled = false; scene.add(m); return m; });
function drawSticks() {
  sticks.forEach((m, k) => {
    m.visible = show.bones; if (!show.bones) return;
    const [a, i, b, j] = LINKS[k], at = figure.rig.at, A = i === undefined ? at[a] : at[a][i], B = j === undefined ? at[b] : at[b][j], d = new THREE.Vector3().subVectors(B, A);
    m.position.copy(A).addScaledVector(d, .5).add(figure.root.position); m.scale.set(1, max(d.length(), 1e-3), 1); m.quaternion.setFromUnitVectors(_up, d.normalize());
  });
}

// The player ------------------------------------------------------------------
const mover = new Mover(), steps = new Steps(), figure = new Figure(scene), show = { prints: false, bones: false };
await figure.ready;
figure.material.envMap = env; figure.material.needsUpdate = true;
{ const { light } = figure.material.userData; light.room.value = 1; light.sun.value = 1; for (const k of ['fill', 'rim', 'sky', 'gnd']) light[k].value.set(0, 0, 0); }

const keys = {}, eye = { yaw: 0, pitch: -.16, far: 3.4, wantYaw: 0, wantPitch: -.16, wantFar: 3.4, at: new THREE.Vector3(), aim: 0, run: 0, low: 0 };
let crouching = false, aiming = false, leaping = false, rate = 1, pad = null, clock = 0;

/** What is pressed, as a way to go over the ground. */
function ask() {
  let x = Number(!!keys.KeyD || !!keys.ArrowRight) - Number(!!keys.KeyA || !!keys.ArrowLeft), y = Number(!!keys.KeyW || !!keys.ArrowUp) - Number(!!keys.KeyS || !!keys.ArrowDown);
  let run = !!(keys.ShiftLeft || keys.ShiftRight), aim = aiming, jump = leaping;
  leaping = false;
  if (pad) { x += pad.x; y += pad.y; run ||= pad.run; aim ||= pad.aim; jump ||= pad.jump; }
  const m = hypot(x, y); if (m > 1) { x /= m; y /= m; }
  const a = eye.yaw, next = steps.boots[0].swing && !steps.boots[1].swing ? 0 : steps.boots[1].swing && !steps.boots[0].swing ? 1 : -1;
  if (run && crouching && m > .1) crouching = false;
  // the boot about to come down is the outside one of a turn about
  return { x: x * cos(a) - y * sin(a), z: -x * sin(a) - y * cos(a), run, aim, aimYaw: a, crouch: crouching, jump: jump && !crouching, side: next === 1 ? 1 : next === 0 ? -1 : 0 };
}
function tick(dt) {
  const wish = ask();
  if (leaping) crouching = false;
  // in short steps, that a slow screen moves the same
  for (let left = dt; left > 1e-6; left -= 1 / 90) {
    const h = min(left, 1 / 90);
    mover.step(h, wish); wish.jump = false;
    figure.update(h, mover, steps, { yaw: eye.yaw, pitch: eye.pitch, crouch: wish.crouch });
    for (const e of steps.events) { print(e); footfall(e); }
    steps.events.length = 0;
  }
  clock += dt;
}

// Camera ------------------------------------------------------------------------
const pivot = new THREE.Vector3(), back = new THREE.Vector3(), spot = new THREE.Vector3();
function follow(dt, snap = false) {
  const { s } = mover, k = (r) => (snap ? 1 : ease(r, dt));
  eye.yaw += (eye.wantYaw - eye.yaw) * k(32); eye.pitch += (eye.wantPitch - eye.pitch) * k(32); eye.far += (eye.wantFar - eye.far) * k(9);
  eye.aim += ((mover.ask.aim ? 1 : 0) - eye.aim) * k(9); eye.run += (smoothstep(mover.speed, 2.5, 5) - eye.run) * k(3.2); eye.low += (figure.crouch - eye.low) * k(8);
  eye.at.x += (s.x - eye.at.x) * k(13); eye.at.z += (s.z - eye.at.z) * k(13); eye.at.y += (mover.y - eye.at.y) * k(mover.grounded ? 7.5 : 11);
  pivot.copy(eye.at); pivot.y += lerp(1.42, 1.02, eye.low);
  const side = lerp(.22, .46, eye.aim); pivot.x += cos(eye.yaw) * side; pivot.z -= sin(eye.yaw) * side;
  back.set(sin(eye.yaw) * cos(eye.pitch), -sin(eye.pitch), cos(eye.yaw) * cos(eye.pitch));
  const far = eye.far * lerp(1, .66, eye.aim) * (1 + .13 * eye.run);
  // not through the ground
  let room = far;
  for (let d = .3; d <= far; d += .15) { spot.copy(pivot).addScaledVector(back, d); if (height(spot.x, spot.z) > spot.y - .16) { room = max(.5, d - .15); break; } }
  eye.room = room < (eye.room ?? far) || snap ? room : eye.room + (room - eye.room) * k(6);
  camera.position.copy(pivot).addScaledVector(back, min(eye.room, far));
  camera.rotation.set(eye.pitch, eye.yaw, 0, 'YXZ');
  camera.fov = 46 + 6 * eye.run - 4 * eye.aim;
}

// Picture -----------------------------------------------------------------------
let target, quad;
const inverse = uniform(new THREE.Matrix4()), from = uniform(new THREE.Vector3()), sunWay = uniform(SUN), size = uniform(new THREE.Vector2()), many = uniform(2);
const compose = wgslFn(/* wgsl */`fn compose(tex: texture_2d<f32>, uvIn: vec2f, inverse: mat4x4f, eye: vec3f, sun: vec3f, size: vec2f, many: f32) -> vec4f {
  let n = i32(many); let cell = floor(vec2f(uvIn.x, uvIn.y) * size / many) * many;
  var sum = vec3f(0.0);
  for (var j = 0; j < n; j++) { for (var i = 0; i < n; i++) {
    let at = cell + vec2f(f32(i), f32(j)); let c = textureLoad(tex, vec2i(at), 0);
    let q = (at + .5) / size; let w = inverse * vec4f(q.x * 2.0 - 1.0, 1.0 - q.y * 2.0, .5, 1.0);
    let v = mix(skyOf(normalize(w.xyz / w.w - eye), sun), c.rgb, clamp(c.a, 0.0, 1.0)) * .90;
    let m = clamp(v * (2.51 * v + .03) / (v * (2.43 * v + .59) + .14), vec3f(0.0), vec3f(1.0));
    sum += pow(m, vec3f(1.0 / 2.2));
  } }
  let r = length(uvIn - .5);
  return vec4f(sum / f32(n * n) * (1.0 - .16 * smoothstep(.45, .85, r)), 1.0);
}`, [wgslFn(SKY)]);
function fit(w, h, ss) {
  const W = w * ss, H = h * ss;
  if (target?.width === W && target.height === H) return;
  target?.dispose();
  target = new RenderTarget(W, H, { type: HalfFloatType, depthTexture: new DepthTexture(W, H, FloatType) });
  target.texture.minFilter = target.texture.magFilter = THREE.NearestFilter;
  const m = new MeshBasicNodeMaterial(); m.depthTest = m.depthWrite = false;
  m.fragmentNode = vec4(compose({ tex: texture(target.texture), uvIn: uv(), inverse, eye: from, sun: sunWay, size, many }));
  quad = new QuadMesh(m); size.value.set(W, H); many.value = ss;
}
function render() {
  placeSun(figure.root.position);
  drawSticks();
  camera.aspect = target.width / target.height; camera.updateProjectionMatrix(); scene.updateMatrixWorld(true);
  renderer.setRenderTarget(target); renderer.setClearColor(0, 0); renderer.clear();
  world.beginFrame(scene, camera); world.draw(scene, camera, target, 'opaque'); world.draw(scene, camera, target, 'transparent');
  inverse.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse); from.value.setFromMatrixPosition(camera.matrixWorld);
  renderer.setRenderTarget(null);
  quad.render(renderer);
}
// Smooth comes before sharp: a graphics card that cannot keep up is given less.
let fine = 2, slowFor = 0;
function keepUp(gap) {
  if (!fine || gap > .25) return;
  slowFor = gap > .021 ? slowFor + gap : max(0, slowFor - gap * 2);
  if (slowFor > 1.2) { fine--; slowFor = 0; resize(); }
}
function resize() {
  const dpr = min(devicePixelRatio || 1, 2) * (fine ? 1 : .6), w = max(2, Math.round(innerWidth * dpr)), h = max(2, Math.round(innerHeight * dpr));
  renderer.setPixelRatio(1); renderer.setSize(w, h, false);
  fit(w, h, fine < 2 || w * h * 4 > 16.8e6 ? 1 : 2);
}

// Sound: the game's own footsteps -------------------------------------------------
let ear = null, wantSound = true;
async function listen() {
  if (ear || !wantSound) return;
  ear = { on: new AudioContext(), sounds: {} };
  const { renderFootstepSound } = await import('/src/audio/footstep-sfx.js');
  for (const name of ['step_concrete', 'step_sand']) for (let v = 0; v < 8; v++) {
    const { sr, ch } = renderFootstepSound(name, v), buffer = ear.on.createBuffer(ch.length, ch[0].length, sr);
    ch.forEach((c, i) => buffer.copyToChannel(Float32Array.from(c), i)); (ear.sounds[name] ||= []).push(buffer);
    await new Promise((r) => setTimeout(r));
  }
}
let turnOf = 0;
function footfall(e) {
  const kind = ear?.sounds[within(yard, e.x, e.z) ? 'step_concrete' : 'step_sand'];
  if (!kind?.length || !wantSound || rate < .3) return;
  const node = ear.on.createBufferSource(), gain = ear.on.createGain();
  node.buffer = kind[turnOf++ % kind.length]; node.playbackRate.value = .94 + .12 * ((turnOf * .618) % 1);
  gain.gain.value = e.fall ? 1 : lerp(.32, .8, e.run) * clamp(.4 + e.speed / 2, .4, 1);
  node.connect(gain).connect(ear.on.destination); node.start();
}

// A round of everything, for watching ----------------------------------------------
const TOUR = [
  { at: 0, turn: .35 }, [1.6, ''], [2.6, 'KeyW'], [1.8, 'KeyS'], [1.0, 'KeyD'], [1.0, 'KeyA'], [1.4, ''],
  [2.2, 'KeyW ShiftLeft'], [1.8, 'KeyS ShiftLeft'], [1.2, 'KeyD ShiftLeft'], [1.2, 'KeyA ShiftLeft'], [1.6, ''], [.2, 'Space'], [1.4, ''], [1.2, 'KeyW ShiftLeft'], [.1, 'KeyW ShiftLeft Space'], [1.4, 'KeyW ShiftLeft'], [1.4, ''],
  { at: 1, turn: .8 }, [.5, ''], [9.5, 'KeyW'], { at: 2, turn: .9 }, [.4, ''], [8, 'KeyW'], { at: 3, turn: .6 }, [.4, ''], [7, 'KeyW'], [3.4, 'KeyW ShiftLeft'], [1, ''],
  { at: 6, turn: .9 }, [.4, ''], [6, 'KeyW'], [1.2, ''], { at: 7, turn: .7 }, [.3, ''], [.7, 'KeyW ShiftLeft'], [.1, 'KeyW ShiftLeft Space'], [1.6, 'KeyW ShiftLeft'], [1.5, ''],
];
let tour = null;
function tourStep(dt) {
  if (!tour) return;
  while (tour && tour.left <= 0) {
    const row = TOUR[tour.k++ % TOUR.length];
    for (const k in keys) keys[k] = false;
    if (!Array.isArray(row)) { go(row.at); tour.turn = row.turn; tour.base = PLACES[row.at].yaw; eye.wantYaw = eye.yaw = tour.base; eye.wantFar = 4; continue; }
    tour.left += row[0]; for (const k of row[1].split(' ')) if (k === 'Space') leaping = true; else if (k) keys[k] = true;
  }
  tour.left -= dt; tour.t += dt;
}

// Keys and buttons -------------------------------------------------------------------
function go(i, { at, yaw } = PLACES[i]) {
  for (const k in keys) keys[k] = false;
  crouching = false; mover.reset(at[0], at[1], yaw); steps.reset(); figure.reset();
  eye.wantYaw = eye.yaw = yaw; eye.wantPitch = eye.pitch = -.16; eye.at.set(at[0], mover.y, at[1]);
  prints.forEach((m) => { m.visible = m.userData.on = false; }); follow(0, true);
}
const RATES = [[1, '正常'], [.5, '½'], [.25, '¼'], [.1, '⅒']];
function slow(k) { rate = k; [...$('speeds').children].forEach((b, i) => b.setAttribute('aria-pressed', RATES[i][0] === k)); }
const toggle = (id, on) => $(id).setAttribute('aria-pressed', on);
RATES.forEach(([k, name]) => { const b = document.createElement('button'); b.textContent = name; b.onclick = () => { slow(k); canvas.focus(); }; $('speeds').append(b); });
PLACES.forEach((p, i) => { const b = document.createElement('button'); b.textContent = `${i + 1} ${p.name}`; b.onclick = () => { stopTour(); go(i); canvas.focus(); }; $('places').append(b); });
$('prints').onclick = () => { show.prints = !show.prints; toggle('prints', show.prints); prints.forEach((m) => { m.visible = show.prints && !!m.userData.on; }); canvas.focus(); };
$('bones').onclick = () => { show.bones = !show.bones; toggle('bones', show.bones); canvas.focus(); };
$('sound').onclick = () => { wantSound = !wantSound; toggle('sound', wantSound); listen(); canvas.focus(); };
const stopTour = () => { if (!tour) return; tour = null; for (const k in keys) keys[k] = false; toggle('demo', false); };
$('demo').onclick = () => { if (tour) stopTour(); else { tour = { k: 0, left: 0, t: 0, turn: 0, base: 0 }; toggle('demo', true); listen(); } canvas.focus(); };
toggle('sound', true); toggle('prints', false); toggle('bones', false); toggle('demo', false); slow(1);

const MINE = /^(Key[WASDCTH]|Arrow|Space|Shift|Digit[1-9])/;
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || !MINE.test(e.code)) return;
  e.preventDefault(); listen();
  if (e.repeat) return;
  if (/^(Key[WASD]|Arrow|Space)/.test(e.code)) stopTour();
  if (e.code === 'Space') { if (crouching) crouching = false; else leaping = true; }
  else if (e.code === 'KeyC') crouching = !crouching;
  else if (e.code === 'KeyT') slow(RATES[(RATES.findIndex(([k]) => k === rate) + 1) % RATES.length][0]);
  else if (e.code === 'KeyH') document.body.classList.toggle('hide');
  else if (e.code.startsWith('Digit')) { stopTour(); go(Number(e.code[5]) - 1); }
  keys[e.code] = true;
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; aiming = false; });
let drag = null;
canvas.addEventListener('pointerdown', (e) => {
  canvas.focus(); listen();
  if (e.button === 2) aiming = true;
  drag = { x: e.clientX, y: e.clientY };
  // (where the pointer cannot be held, dragging does it)
  if (!document.pointerLockElement) canvas.requestPointerLock?.()?.catch?.(() => {});
});
addEventListener('pointerup', (e) => { if (e.button === 2) aiming = false; if (!e.buttons) drag = null; });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('pointermove', (e) => {
  let dx = 0, dy = 0;
  if (document.pointerLockElement === canvas) { dx = e.movementX; dy = e.movementY; } else if (drag) { dx = e.clientX - drag.x; dy = e.clientY - drag.y; drag = { x: e.clientX, y: e.clientY }; } else return;
  if (tour) return;
  eye.wantYaw -= dx * .0023; eye.wantPitch = clamp(eye.wantPitch - dy * .0021, -1.25, .75);
});
canvas.addEventListener('wheel', (e) => { e.preventDefault(); eye.wantFar = clamp(eye.wantFar * Math.exp(e.deltaY * .001), 1.6, 8); }, { passive: false });
function readPad(dt) {
  const p = [...(navigator.getGamepads?.() || [])].find((q) => q?.connected && q.axes.length >= 4);
  if (!p) { pad = null; return; }
  const stick = (x, y) => { const m = hypot(x, y), k = m < .14 ? 0 : min(1, (m - .14) / .8) / m; return [x * k, y * k]; }, [x, y] = stick(p.axes[0], p.axes[1]), [lx, ly] = stick(p.axes[2], p.axes[3]), b = (i) => !!p.buttons[i]?.pressed, was = pad?.held || {};
  if (b(1) && !was.c) crouching = !crouching;
  pad = { x, y: -y, run: b(10) || (pad?.run && hypot(x, y) > .5) || b(5), aim: b(6), jump: b(0) && !was.a, held: { a: b(0), c: b(1) } };
  eye.wantYaw -= lx * abs(lx) * 3.6 * dt; eye.wantPitch = clamp(eye.wantPitch - ly * abs(ly) * 2.4 * dt, -1.25, .75);
}

// Run --------------------------------------------------------------------------------
addEventListener('resize', resize);
resize(); go(0);
let last = 0, shown = 0, frames = 0, fps = 0;
const NAMES = () => { const v = mover.speed; return !mover.grounded ? (mover.vy > 0 ? '起跳' : '下落') : figure.crouch > .5 ? (v > .2 ? '蹲行' : '蹲下') : abs(mover.s.err) > 1.6 && v > .4 ? '转身' : v < .15 ? '站立' : steps.run > .5 ? '跑' : mover.ask.aim ? '侧行' : '走'; };
function frame(now) {
  requestAnimationFrame(frame);
  if (window.tp.hold) return;
  const gap = (now - last) / 1000, real = min(gap, .1); last = now;
  keepUp(gap);
  if (!(real > 0)) return;
  readPad(real);
  const dt = real * rate;
  tourStep(dt);
  tick(dt);
  if (tour) { eye.wantYaw = tour.base; follow(dt); shotAside(); } else follow(rate < 1 ? max(dt, real * .5) : dt);
  render();
  frames++;
  if (now - shown > 250) { fps = Math.round(frames * 1000 / (now - shown)); frames = 0; shown = now; $('read').textContent = `${NAMES()}\n速度 ${mover.speed.toFixed(1)} 米/秒\n坡度 ${(Math.atan(mover.slope) * 180 / PI).toFixed(0)}°\n${fps} 帧`; }
}
// In the tour the keys go by one heading and the picture is taken from another.
function shotAside() {
  const a = tour.base + tour.turn * (1.25 + .5 * sin(tour.t * .11)), d = 4.3;
  spot.copy(eye.at); spot.y += 1.0; camera.position.set(spot.x + sin(a) * d, spot.y + .55, spot.z + cos(a) * d);
  camera.position.y = max(camera.position.y, height(camera.position.x, camera.position.z) + .4);
  camera.lookAt(spot); camera.fov = 44;
}

// For tools/third-person-lab.mjs --------------------------------------------------------
window.tp = {
  mover, steps, figure, eye, keys, show, camera, bad, THREE, height, go, PLACES, wrap, PACE,
  hold: new URLSearchParams(location.search).has('hold'),
  get fine() { return fine; },
  begin({ place = 0, at, yaw, prints: p = false, bones = false } = {}) { go(place, at ? { at, yaw: yaw || 0 } : undefined); show.prints = p; show.bones = bones; aiming = false; clock = 0; },
  // [seconds, 'KeyW ShiftLeft', { turn: rad/s, aim, crouch }]
  run(script, until, each, dt = 1 / 60) {
    while (clock < until - 1e-6) {
      let t = 0, k = 0; while (k < script.length - 1 && clock >= t + script[k][0] - 1e-6) t += script[k++][0];
      const [, held = '', more = {}] = script[k];
      for (const c in keys) keys[c] = false;
      for (const c of held.split(' ')) if (c === 'Space') leaping = clock - t < dt * .9; else if (c) keys[c] = true;
      aiming = !!more.aim; crouching = !!more.crouch;
      eye.wantYaw += (more.turn || 0) * dt; eye.yaw = eye.wantYaw;
      tick(dt); follow(dt); each?.(clock);
    }
  },
  // the camera as played, or { side, distance, height, rise } round the body; `still` keeps it to the world
  async shoot(w, h, view = null) {
    renderer.setSize(w, h, false); fit(w, h, 2);
    if (view) {
      const { side = 0, distance = 4, height: up = .95, rise = 0, fov = 34, world: fixed = null } = view, a = (fixed ?? mover.s.yaw) + side, p = view.at ? new THREE.Vector3(view.at[0], height(...view.at), view.at[1]) : figure.root.position;
      spot.set(p.x, p.y + up, p.z); camera.position.set(spot.x - sin(a) * distance, spot.y + rise, spot.z - cos(a) * distance); camera.lookAt(spot); camera.fov = fov;
    } else follow(0);
    render();
    const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(canvas, 0, 0);
    return c.toDataURL('image/jpeg', .9).split(',')[1];
  },
};
last = performance.now(); say(''); canvas.focus();
requestAnimationFrame(frame);
window.ready = true;
