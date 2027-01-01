// A mountain and a board: how riding looks and feels, before any of it goes
// into the game. The explorer, the board, its engines and the snow it throws
// are the game's own; the mountain (board/course.js) is only for this page.
// With ?ski it is a pair of skis.
import * as THREE from 'three';
import { WebGPURenderer, PMREMGenerator, RenderTarget, DepthTexture, FloatType, HalfFloatType, QuadMesh, MeshBasicNodeMaterial } from 'three/webgpu';
import { wgslFn, texture, uniform, uv, vec4 } from 'three/tsl';
import '/src/webgpu/world/index.js';
import { registerWebGPUPort } from '/src/webgpu/registry.js';
import { WgslWorldRenderer } from '/src/webgpu/world/wgsl-mesh.js';
import { portStandardMaterial } from '/src/webgpu/world/standard-wgsl.js';
import { portRoverSurface } from '/src/webgpu/world/materials/rover-wgsl.js';
import { portRoverPlume, portRoverDust } from '/src/webgpu/world/materials/rover-fx-wgsl.js';
import { Plumes } from '/src/rover/plume.js';
import { loadKit, Stork } from '/src/rover/model.js';
import { berthUniforms } from '/src/halcyon/ship/exterior-light.js';
import { SnowBoard, EdgeSpray } from '/src/surface/snow-gear.js';
import { Rig, Pose, mounted } from '/src/surface/explorer/rig.js';
import { explorerModel } from '/src/surface/explorer/model.js';
import { explorerSuitMaterial, explorerGloveMaterial } from '/src/surface/explorer/suit-finish.js';
import { GloveBones, curled, POSES, blend } from '/src/surface/explorer/glove.js';
import { Ride, BOARD, Follow } from '/src/surface/board/ride.js';
import { Rider, ACROSS } from '/src/surface/board/stance.js';
import { Sling, ringOf } from '/src/surface/board/sling.js';
import { SKI } from '/src/surface/ski/ride.js';
import { skiGear } from '/src/surface/ski/gear.js';
import { height, middle, KICKERS, COURSE, hash, bumps } from './board/course.js';

const V = THREE.Vector3, Q = THREE.Quaternion, { clamp, lerp, smoothstep, damp } = THREE.MathUtils;
const { sin, cos, abs, max, min, hypot, floor, round, sign, atan2, PI } = Math;
const $ = (id) => document.getElementById(id), UP = new V(0, 1, 0), SKIS = new URLSearchParams(location.search).has('ski'), NIGHT = new URLSearchParams(location.search).has('night'), DARK = NIGHT ? .014 : 1, BODY = SKIS ? skiGear.across : ACROSS;
const say = (text) => { $('say').textContent = text; $('say').classList.toggle('off', !text); };
if (!navigator.gpu) { say('这个浏览器不支持 WebGPU，请用新版 Chrome 或 Edge 打开。'); throw new Error('no WebGPU'); }
registerWebGPUPort('rover-surface', portRoverSurface);
registerWebGPUPort('rover-plume', portRoverPlume);
registerWebGPUPort('rover-dust', portRoverDust);

const renderer = new WebGPURenderer({ antialias: false, reversedDepthBuffer: true, alpha: false });
renderer.outputColorSpace = THREE.LinearSRGBColorSpace; renderer.toneMapping = THREE.NoToneMapping;
await renderer.init();
if (!renderer.backend.device) { say('没有拿到显卡。关掉一些占用显卡的页面，再刷新试试。'); throw new Error('no GPU device'); }
const canvas = renderer.domElement; canvas.tabIndex = 0; document.body.prepend(canvas);
const bad = [];
renderer.backend.device.addEventListener('uncapturederror', (e) => { bad.push(e.error.message); console.error(e.error.message); });
const world = new WgslWorldRenderer(renderer), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(56, 1, .06, 20000);
scene.add(camera);

// Light ---------------------------------------------------------------------
const SUN = new V(-.62, .46, -.42).normalize();
const SKY = /* wgsl */`fn skyHash(p: vec2f) -> f32 { var h = vec3f(fract(p.xyx * .1031)); h += dot(h, h.yzx + 33.33); return fract((h.x + h.y) * h.z); }
fn skyNoise(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(skyHash(i), skyHash(i + vec2f(1.0, 0.0)), u.x), mix(skyHash(i + vec2f(0.0, 1.0)), skyHash(i + vec2f(1.0, 1.0)), u.x), u.y);
}
fn skyOf(d: vec3f, sun: vec3f) -> vec3f {
  let up = max(d.y, 0.0); let k = pow(1.0 - up, 5.0);
  let s = max(dot(d, sun), 0.0);
  let air = vec3f(.62, .74, .90) + vec3f(.30, .22, .10) * pow(s, 5.0);
  var c = mix(vec3f(.085, .20, .50), air, k);
  c += vec3f(1.0, .86, .66) * (pow(s, 9.0) * .10 + pow(s, 120.0) * .5);
  c += vec3f(26.0, 23.0, 19.0) * smoothstep(.99965, .99985, s);
  // a little high cloud
  let q = d.xz / max(d.y + .06, .03); let w = skyNoise(q * vec2f(.55, 1.7)) * .55 + skyNoise(q * vec2f(1.7, 4.1) + 3.0) * .3 + skyNoise(q * vec2f(4.0, 9.0)) * .15;
  c = mix(c, vec3f(.92, .94, .97) + vec3f(.3, .24, .16) * pow(s, 6.0), smoothstep(.56, .86, w) * .5 * smoothstep(.02, .22, d.y));
  // the valley under it all, full of light haze
  return mix(c, vec3f(.55, .66, .80), smoothstep(-.03, -.20, d.y) * .9);
}`;
function skyAt(d) {
  const k = Math.pow(1 - max(d.y, 0), 5), s = max(d.dot(SUN), 0), low = smoothstep(-d.y, -.01, .10), glow = Math.pow(s, 9) * .10 + Math.pow(s, 90) * .5;
  return [[.085, .62, .30, 1, .60], [.20, .74, .22, .86, .68], [.50, .90, .10, .66, .82]].map(([z, h, w, g, b]) => lerp(lerp(z, h + w * Math.pow(s, 5), k) + g * glow, b, low));
}
const env = (() => {
  const w = 512, h = 256, data = new Float32Array(w * h * 4), d = new V();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const phi = ((x + .5) / w - .5) * 2 * PI, th = ((y + .5) / h - .5) * PI;
    d.set(cos(th) * cos(phi), sin(th), cos(th) * sin(phi)); data.set([...skyAt(d).map((v) => v * DARK), 1], (y * w + x) * 4);
  }
  const map = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, FloatType);
  map.mapping = THREE.EquirectangularReflectionMapping; map.minFilter = map.magFilter = THREE.LinearFilter; map.needsUpdate = true;
  return new PMREMGenerator(renderer).fromEquirectangular(map).texture;
})();
const KEY = NIGHT ? [.045, .052, .066] : [3.15, 2.85, 2.45], sun = new THREE.DirectionalLight(0xffffff, 1);
sun.color.setRGB(...KEY); sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096);
const WIDE = 13;
Object.assign(sun.shadow.camera, { left: -WIDE, right: WIDE, top: WIDE, bottom: -WIDE, near: 1, far: 90 });
sun.shadow.bias = -.0003; sun.shadow.normalBias = .012; sun.shadow.radius = 1.8;
scene.add(sun, sun.target);
const sunFrame = new Q().setFromRotationMatrix(new THREE.Matrix4().lookAt(SUN, new V(), UP)), sunBack = sunFrame.clone().invert(), _s = new V();
function placeSun(at) {
  const step = 2 * WIDE / 4096, p = _s.copy(at).applyQuaternion(sunBack);
  p.x = round(p.x / step) * step; p.y = round(p.y / step) * step;
  sun.target.position.copy(p.applyQuaternion(sunFrame)); sun.position.copy(sun.target.position).addScaledVector(SUN, 45);
}
const SPRAY = 1.55, light = { sun: SUN, key: { r: KEY[0], g: KEY[1], b: KEY[2] }, sky: { r: .42 * DARK, g: .58 * DARK, b: .92 * DARK } };
// At night (?night), by the lamp on the brow: what spills about it, and its beam, as main.js has them
const spill = new THREE.PointLight(0xffe6c4, 0, 76, 1.8), beam = new THREE.PointLight(0xfff1dd, 0, 160, 1.3);
if (NIGHT) { spill.intensity = 4.2; beam.intensity = 90; beam.userData.cone = new V(0, 0, -1); beam.userData.half = 1.05; scene.add(spill, beam); }
function wearLamp() { const { cone } = beam.userData; if (!cone) return; cone.copy(ride.travel); cone.y -= .08; cone.normalize(); spill.position.copy(ride.pos).addScaledVector(UP, 1.62); beam.position.copy(spill.position).addScaledVector(cone, .6); }

// Snow ------------------------------------------------------------------------
/** Ruffled by wind, with the grain of it on top: a square that meets itself. */
const ruffles = (() => {
  const n = 1024, h = new Float32Array(n * n), data = new Uint8Array(n * n * 4);
  const wave = (x, y, c, r, seed) => { const i = floor(x), j = floor(y), u = x - i, v = y - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v), at = (p, q) => hash(((p % c) + c) % c + seed, ((q % r) + r) % r); return lerp(lerp(at(i, j), at(i + 1, j), a), lerp(at(i, j + 1), at(i + 1, j + 1), a), b); };
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const u = x / n, v = y / n, bend = wave(u * 6, v * 6, 6, 6, 3) * 1.4;
    let k = 0;
    for (const [c, r, w, seed] of [[10, 26, .52, 0], [23, 57, .26, 40], [61, 120, .12, 90]]) { const q = wave(u * c + bend, v * r, c, r, seed); k += w * (1 - abs(2 * q - 1)) ** 1.5; }
    h[y * n + x] = k * 1.0 + hash(x + 5000, y) * .030 + wave(u * 256, v * 256, 256, 256, 7) * .05;
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const dx = h[y * n + (x + 1) % n] - h[y * n + (x + n - 1) % n], dy = h[((y + 1) % n) * n + x] - h[((y + n - 1) % n) * n + x], a = -dx * 4.2, b = -dy * 4.2, l = hypot(a, b, 1);
    data.set([128 + 127 * a / l, 128 + 127 * b / l, 128 + 127 / l, 255], (y * n + x) * 4);
  }
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 16; t.needsUpdate = true;
  return t;
})();
const snow = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: .80, metalness: 0, envMap: env, normalMap: ruffles });
snow.normalScale.set(.62, .62); portStandardMaterial(snow, true);
const ROWS = 64;
/** A length of the mountain: fine where one rides, coarse up its walls. */
function stretch(z1) {
  const z0 = z1 - ROWS, near = KICKERS.some((k) => k.z < z1 + 8 && k.z > z0 - 8), step = near ? .4 : 1, across = [];
  for (let x = 0; x < 430; x += x < 34 ? (near ? .5 : .8) : min(6, 1 + (x - 34) * .035)) across.push(x);
  const xs = [...across.slice(1).reverse().map((x) => -x), ...across], nz = round(ROWS / step), nx = xs.length, count = (nz + 1) * nx;
  const p = new Float32Array(count * 3), n = new Float32Array(count * 3), t = new Float32Array(count * 2), c = new Float32Array(count * 3), idx = new Uint32Array(nz * (nx - 1) * 6);
  const hs = new Float32Array((nz + 3) * nx), mid = middle(z1 - ROWS / 2);
  for (let j = -1; j <= nz + 1; j++) for (let i = 0; i < nx; i++) hs[(j + 1) * nx + i] = height(mid + xs[i], z1 - j * step);
  for (let j = 0, k = 0, q = 0; j <= nz; j++) for (let i = 0; i < nx; i++, k++) {
    const at = (j + 1) * nx + i, y = hs[at], x = mid + xs[i], z = z1 - j * step, l = max(0, i - 1), r = min(nx - 1, i + 1);
    const dx = (hs[(j + 1) * nx + r] - hs[(j + 1) * nx + l]) / (xs[r] - xs[l]), dz = (hs[at - nx] - hs[at + nx]) / (2 * step), m = hypot(dx, 1, dz);
    p[3 * k] = x; p[3 * k + 1] = y; p[3 * k + 2] = z; n[3 * k] = -dx / m; n[3 * k + 1] = 1 / m; n[3 * k + 2] = -dz / m; t[2 * k] = x / 5.2; t[2 * k + 1] = z / 5.2;
    // where it is steep the wind has the rock out
    const bare = smoothstep(hypot(dx, dz) + .20 * bumps(x / 21, z / 21) + .16 * bumps(x / 9, z / 9), .92, 1.10) * smoothstep(abs(xs[i]), 45, 70), tone = .90 + .05 * bumps(x / 14, z / 14);
    c[3 * k] = lerp(tone * .985, .13, bare); c[3 * k + 1] = lerp(tone, .125, bare); c[3 * k + 2] = lerp(tone * 1.02, .125, bare);
    if (i && j) { idx.set([k - nx - 1, k - nx, k, k - nx - 1, k, k - 1], q); q += 6; }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.BufferAttribute(n, 3)); g.setAttribute('uv', new THREE.BufferAttribute(t, 2)); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1));
  const mesh = new THREE.Mesh(g, snow); mesh.receiveShadow = true; mesh.name = 'snow'; scene.add(mesh);
}

/** The country round it: ridges upon ridges, with a hole where the finer ground is. */
function country() {
  const step = 38, x0 = -7600, x1 = 7600, z0 = -12500, z1 = 3200, nx = round((x1 - x0) / step), nz = round((z1 - z0) / step), w = nx + 1, count = w * (nz + 1);
  const p = new Float32Array(count * 3), n = new Float32Array(count * 3), t = new Float32Array(count * 2), c = new Float32Array(count * 3), idx = [], hs = new Float32Array(count);
  const ridged = (x, z) => { let a = .5, f = 1 / 2900, sum = 0, last = 1; for (let k = 0; k < 8; k++) { let v = 1 - abs(bumps(x * f + 11.3 * k, z * f + 5.7 * k)); v *= v; sum += v * a * last; last = clamp(v * 1.7, 0, 1); a *= .5; f *= 2.13; } return sum; };
  for (let j = 0, k = 0; j <= nz; j++) for (let i = 0; i <= nx; i++, k++) {
    const x = x0 + i * step, z = z0 + j * step, d = clamp(-z, 0, COURSE.long), off = abs(x - middle(-d)), base = lerp(height(middle(-d), -d), -1080, smoothstep(-z, COURSE.long - 300, COURSE.long + 1800));
    const side = smoothstep(off, 300, 1500), ahead = smoothstep(-z, COURSE.long + 900, COURSE.long + 3600), rise = max(side, ahead), r = ridged(x + 900, z);
    hs[k] = base - 420 * side * (1 - ahead) + rise * (r - .28) * lerp(1900, 2500, ahead) + (off < 400 && -z < COURSE.long + 420 && z < 90 ? -90 : 0);
  }
  for (let j = 0, k = 0; j <= nz; j++) for (let i = 0; i <= nx; i++, k++) {
    const at = (a, b) => hs[clamp(b, 0, nz) * w + clamp(a, 0, nx)], x = x0 + i * step, z = z0 + j * step, dx = (at(i + 1, j) - at(i - 1, j)) / (2 * step), dz = (at(i, j + 1) - at(i, j - 1)) / (2 * step), l = hypot(dx, 1, dz);
    p[3 * k] = x; p[3 * k + 1] = hs[k]; p[3 * k + 2] = z; n[3 * k] = -dx / l; n[3 * k + 1] = 1 / l; n[3 * k + 2] = -dz / l; t[2 * k] = x / 610; t[2 * k + 1] = z / 610;
    const bare = smoothstep(hypot(dx, dz) + .30 * bumps(x / 170, z / 170) + .22 * bumps(x / 61, z / 61), .74, 1.0) * .92;
    c[3 * k] = lerp(.90, .15, bare); c[3 * k + 1] = lerp(.92, .145, bare); c[3 * k + 2] = lerp(.945, .15, bare);
    if (i && j) idx.push(k - w - 1, k, k - w, k - w - 1, k - 1, k);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.BufferAttribute(n, 3)); g.setAttribute('uv', new THREE.BufferAttribute(t, 2)); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.setIndex(idx);
  const m = snow.clone(); m.normalScale.set(1.5, 1.5); portStandardMaterial(m, true);
  const mesh = new THREE.Mesh(g, m); mesh.name = 'country'; mesh.receiveShadow = false; scene.add(mesh);
}

// What stands beside it, so that speed can be seen: wands with a scrap of cloth, and stones
function beside() {
  const p = [], n = [], c = [], put = (a, b, d, col) => { const u = new V().subVectors(b, a), w = new V().subVectors(d, a).cross(u).negate().normalize(); for (const v of [a, b, d]) { p.push(v.x, v.y, v.z); n.push(w.x, w.y, w.z); c.push(...col); } };
  const tube = (a, b, r0, r1, col, sides = 7) => { for (let i = 0; i < sides; i++) { const s = [i, i + 1].map((k) => k / sides * 2 * PI), at = (o, r, q) => new V(o.x + cos(q) * r, o.y, o.z + sin(q) * r); put(at(a, r0, s[0]), at(b, r1, s[1]), at(a, r0, s[1]), col); put(at(a, r0, s[0]), at(b, r1, s[0]), at(b, r1, s[1]), col); } };
  for (let d = 20; d < COURSE.long; d += 24) for (const s of [-1, 1]) {
    const x = middle(-d) + s * (21 + 2.5 * hash(d, s)), y = height(x, -d), top = new V(x + .06 * hash(d, 9), y + 1.7, -d + .05);
    tube(new V(x, y - .3, -d), top, .014, .010, [.05, .05, .055]);
    const col = s < 0 ? [.78, .10, .05] : [.05, .20, .55], a = top.clone().add(new V(0, -.03, 0)), b = top.clone().add(new V(0, -.27, 0)), e = top.clone().add(new V(.30, -.19 + .05 * hash(d, 4), .10));
    put(a, e, b, col); put(a, b, e, col);
  }
  const ball = new THREE.IcosahedronGeometry(1, 3), q = ball.attributes.position;
  for (let i = 0; i < 260; i++) {
    const d = hash(i, 1) * COURSE.long, s = hash(i, 2) < .5 ? -1 : 1, off = 25 + 46 * hash(i, 3) ** 1.4, x = middle(-d) + s * off, z = -d, y = height(x, z), r = .3 + 1.9 * hash(i, 5) ** 3, flat = .55 + .4 * hash(i, 6), turn = hash(i, 7) * 6.3;
    const at = (k) => { const X = q.getX(k), Y = q.getY(k), Z = q.getZ(k), w = 1 + .34 * bumps(X * 1.7 + i, Y * 1.7 + Z) + .16 * bumps(X * 4 + i, Z * 4 - Y * 3), a = X * w * r, b = Z * w * r * .8; return new V(x + a * cos(turn) - b * sin(turn), y + (Y * w * flat + .12) * r, z + a * sin(turn) + b * cos(turn)); };
    for (let k = 0; k < q.count; k += 3) {
      const [a, b, e] = [at(k), at(k + 1), at(k + 2)], up = new V().subVectors(b, a).cross(new V().subVectors(e, a)).normalize().y, cap = smoothstep(up + .25 * (hash(i, k) - .5), .52, .72), g = .11 + .06 * hash(k, i);
      put(a, b, e, [lerp(g * 1.04, .92, cap), lerp(g, .94, cap), lerp(g * .97, .97, cap)]);
    }
  }
  const g = new THREE.BufferGeometry();
  for (const [name, list] of [['position', p], ['normal', n], ['color', c]]) g.setAttribute(name, new THREE.Float32BufferAttribute(list, 3));
  // (faces were wound either way: turn each normal out)
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .92, envMap: env, side: THREE.DoubleSide }); portStandardMaterial(m, true);
  const mesh = new THREE.Mesh(g, m); mesh.castShadow = mesh.receiveShadow = true; mesh.name = 'beside'; scene.add(mesh);
}

/** The groove a board leaves: a floor pressed blue and a lip thrown up along it. It ends where the tail is, never under the board. */
class Track {
  constructor(size = { ...BOARD, flat: .150, thin: .055 }, many = 2600) {
    this.size = size; this.many = many; this.across = [-1.55, -1.12, -.92, .92, 1.12, 1.55]; const w = this.w = this.across.length;
    const g = this.g = new THREE.BufferGeometry();
    for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3], ['uv', 2]]) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(many * w * size), size).setUsage(THREE.DynamicDrawUsage));
    const idx = [];
    for (let k = 0; k < many - 1; k++) for (let i = 0; i < w - 1; i++) { const a = k * w + i; idx.push(a, a + 1, a + w + 1, a, a + w + 1, a + w); }
    g.setIndex(idx); g.boundingSphere = new THREE.Sphere(new V(), 1e6);
    this.mesh = new THREE.Mesh(g, snow); this.mesh.frustumCulled = false; this.mesh.receiveShadow = true; this.mesh.name = 'track'; scene.add(this.mesh); this.clear();
  }
  clear() { this.k = 0; this.line = []; this.gone = this.laid = 0; this.g.setDrawRange(0, 0); }
  add(ride) {
    if (!ride.grounded) { if (this.k && this.line.length > 1) { this.#lay(this.gone); this.k = this.end; this.#row(this.#at(this.gone), this.k++, true); this.#show(this.k); } this.line.length = 0; return; }
    const { line } = this, last = line[line.length - 1];
    if (!last) { this.gone = this.laid = 0; line.push(this.#mark(ride, 0)); return; }
    const step = hypot(ride.pos.x - last.x, ride.pos.z - last.z); if (step < .05) return;
    this.gone += step; line.push(this.#mark(ride, this.gone));
    const first = line[0].s === 0 && this.laid === 0, to = this.gone - lerp(this.size.half * abs(cos(ride.slip)) + this.size.wide * abs(sin(ride.slip)) + .02, .12, smoothstep(abs(ride.edge), .2, .6) * (1 - abs(sin(ride.slip))));
    if (to <= this.laid) return;
    if (first) { if (this.k + 10 >= this.many) this.#shift(this.k); this.#row(line[0], this.k++, true); this.#row({ ...line[0], deep: 0, lip: 0 }, this.k++); this.laid = 1e-4; }
    while (this.laid + .16 < to - .6) { this.laid += .16; this.#row(this.#at(this.laid), this.k++); }
    this.#lay(to); this.#show(this.end);
    while (line.length > 2 && line[1].s < this.laid) line.shift();
  }
  // what the snow sees go by there: the whole board across, or one edge of it
  #mark(ride, s) {
    const skid = abs(sin(ride.slip)), edge = abs(ride.edge), half = lerp(lerp(this.size.flat, this.size.thin, smoothstep(edge, .12, .55)), this.size.half * .92, smoothstep(skid, .22, .95)), deep = lerp(.016, .042, smoothstep(edge, .1, .7)) * (1 - .45 * skid);
    const side = _a.crossVectors(ride.travel, ride.normal).normalize(), into = sign(ride.edge * ride.way || 1) * this.size.wide * smoothstep(edge, .12, .5) * (1 - skid), n = ride.normal;
    return { s, x: ride.pos.x, z: ride.pos.z, sx: side.x, sy: side.y, sz: side.z, nx: n.x, ny: n.y, nz: n.z, half, deep, into };
  }
  #at(s) {
    const { line } = this; let i = 1; while (i < line.length - 1 && line[i].s < s) i++;
    const a = line[i - 1], b = line[i], t = clamp((s - a.s) / max(b.s - a.s, 1e-6), 0, 1), out = {}; for (const k in a) out[k] = lerp(a[k], b[k], t); return out;
  }
  // the end of it, just behind the tail: it rises out of nothing there, and is written over until it has gone on
  #lay(to) {
    let at = this.k; if (at + 8 >= this.many) at = this.#shift(at);
    for (let s = min(this.laid + .16, to); ; s = min(s + .16, to)) { const m = this.#at(s), up = smoothstep(to - s, -.05, .55); m.deep *= up; m.lip = .022 * up; m.half *= lerp(.6, 1, up); this.#row(m, at++); if (s >= to) break; }
    this.end = at;
  }
  #row(m, at, point = false) {
    const { position: P, normal: N, color: C, uv: T } = this.g.attributes;
    this.across.forEach((u, i) => {
      if (point) u = 0;
      const lip = i === 1 || i === 4 ? 1 : 0, floorOf = i === 2 || i === 3, off = m.into + u * m.half, x = m.x + m.sx * off, z = m.z + m.sz * off, y = height(x, z) + (point ? 0 : lip ? (m.lip ?? .022) + m.deep * .8 * (sign(u) * m.into >= 0 ? .5 : 1.2) : floorOf ? min(.014, (m.lip ?? .022) * .64 + .004) : .004), j = at * this.w + i;
      const tilt = (i === 0 ? -.35 : i === 5 ? .35 : i === 2 ? 1 : i === 3 ? -1 : 0) * m.deep * 14, b = floorOf ? .70 : lip ? .97 : .90;
      P.setXYZ(j, x, y, z); _b.set(m.nx + m.sx * tilt, m.ny + m.sy * tilt, m.nz + m.sz * tilt).normalize(); N.setXYZ(j, _b.x, _b.y, _b.z); C.setXYZ(j, b * (floorOf ? .93 : 1), b, b * (floorOf ? 1.10 : 1)); T.setXY(j, x / 5.2, z / 5.2);
    });
  }
  // full: the oldest of it is let go
  #shift(at) {
    const off = this.many >> 2; for (const a of Object.values(this.g.attributes)) a.array.copyWithin(0, off * this.w * a.itemSize);
    this.k -= off; return at - off;
  }
  #show(rows) { for (const a of Object.values(this.g.attributes)) a.needsUpdate = true; this.g.setDrawRange(0, max(0, rows - 1) * (this.w - 1) * 6); }
}

// Who rides -----------------------------------------------------------------------
class Figure {
  constructor() {
    this.root = new THREE.Group(); this.rig = new Rig(); this.root.add(...this.rig.bones); this.pose = new Pose(); this.rider = SKIS ? new skiGear.Rider() : new Rider(); this.material = explorerSuitMaterial(); this.material.envMap = env; this.material.envMapIntensity = 1.4; { const { light: l } = this.material.userData; l.room.value = 1; l.sun.value = 1; for (const k of ['fill', 'rim', 'sky', 'gnd']) l[k].value.set(0, 0, 0); l.land.value.set(.80, .84, .90); } this.meshes = {}; this.gloves = [];
    scene.add(this.root);
    this.ready = explorerModel().then((parts) => {
      for (const name of ['lower', 'arms', 'upper', 'pack']) {
        const mesh = this.meshes[name] = new THREE.SkinnedMesh(parts[name], this.material);
        mesh.name = `explorer-${name}`; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.castShadow = mesh.receiveShadow = true; mesh.bind(this.rig.skeleton, new THREE.Matrix4()); this.root.add(mesh);
      }
      // the two mouths under the pack
      this.jets = parts.jets.filter((jet) => /back/.test(jet.name)).map((jet) => Object.assign(mounted(this.rig.bones.find((b) => b.name === jet.bone), jet), { radius: jet.radius || .082 }));
      this.fire = this.jets.map((jet, i) => new Plumes(scene, [[0, 0, 0]], { scale: jet.radius * 1.3 / .35, seed: 5 + i, name: 'pack-plume', quick: 24 }));
      const stuff = explorerGloveMaterial(this.material); stuff.envMap = env; stuff.envMapIntensity = 1.4; this.bones = [-1, 1].map((side) => new GloveBones(side));
      this.gloves = this.bones.map((bones, i) => { const mesh = new THREE.SkinnedMesh(parts.gloves.near[i], stuff); mesh.name = `explorer-glove-${i ? 'right' : 'left'}`; mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true; bones.bind(mesh); this.root.add(mesh); return mesh; });
    });
  }
  update(dt, ride) {
    this.rider.update(dt, ride, this.pose); this.after?.(dt, ride); this.lay(ride);
  }
  lay(ride) {
    this.root.position.copy(ride.at); this.root.quaternion.copy(ride.turn).multiply(BODY);
    this.rig.lay(this.pose, _zero, 0);
    this.gloves.forEach((mesh, i) => { mesh.quaternion.copy(this.rig.turn.hand[i]); mesh.position.set(0, 0, -.022).applyQuaternion(mesh.quaternion).add(this.rig.at.wrist[i]); const b = this.bones[i]; curled(b.pose, this.pose.curl[i]); if (this.rider.grip[i] > .01) blend(b.pose, b.pose, this.rider.shapes?.[i] ?? (this.line ? POSES.line : POSES.edge), this.rider.grip[i]); b.set(b.pose); b.sleeve(_a.subVectors(this.rig.at.elbow[i], this.rig.at.wrist[i]).normalize().applyQuaternion(_q.copy(mesh.quaternion).invert())); });
    this.root.updateMatrixWorld(true);
  }
  /** The flames of the pack. */
  burn(dt, ride) {
    this.jets.forEach((jet, i) => {
      jet.getWorldPosition(_a); jet.getWorldQuaternion(_q).multiply(flame); const f = this.fire[i];
      f.update(dt, ride.pack > .02 ? { position: _a, quaternion: _q } : null, ride.pack * 1.45, 1, 0, max(.1, _a.y - height(_a.x, _a.z)));
      if (f.uniforms) f.uniforms.uLook.value.x = max(1, _a.distanceTo(camera.position) * .0013 / (.35 * f.scale));
    });
  }
  /** What is not to be seen from inside the helmet. */
  within(on) { if (this.meshes.upper) this.meshes.upper.visible = this.meshes.pack.visible = !on; }
}

const _a = new V(), _b = new V(), _c = new V(), _q = new Q(), _r = new Q(), _zero = new V();
const ride = SKIS ? new skiGear.Ride({ height }) : new Ride({ height }), figure = new Figure();
const track = SKIS ? { two: [0, 1].map(() => new Track({ ...SKI, flat: .050, thin: .036 })), as: [0, 1].map(() => ({ pos: new V() })), clear() { for (const t of this.two) t.clear(); },
  add(ride) { this.two.forEach((t, i) => { const ski = figure.rider.skis[i], as = Object.assign(this.as[i], { travel: ride.travel, normal: ride.normal, way: 1, slip: ride.slip + ski.yaw, edge: ski.roll, grounded: ride.grounded && ski.on }); as.pos.set(ski.at.x, 0, ski.at.z).applyQuaternion(ride.turn).add(ride.pos); t.add(as); }); } } : new Track();
let board = null, fire = null, spray = null, worn = null;
const patch = { planet: null, kind: 'snow', turn: new Q(), origin: new V() }, flame = new Q().setFromUnitVectors(new V(0, -1, 0), new V(0, 0, -1));

// The skis and the poles, as the game shows them
const shown = { environment: null, intensity: 1, zoom: 1, air: 1, night: 0 }, edge = { from: new V(), to: new V(), out: new V() };
function pair(dt) {
  worn.root.visible = true; worn.root.position.copy(ride.at); worn.root.quaternion.copy(ride.turn); worn.root.updateMatrixWorld(true);
  worn.dress(dt, { rider: figure.rider, burn: ride.burn, glow: { heat: ride.burn, lit: 1, dim: 1, night: 0, wet: .1, up: UP } }, { ...shown, environment: env, intensity: 1 }, 0);
  worn.fire.forEach((f, i) => { if (f.uniforms) f.uniforms.uLook.value.x = max(1, worn.skis.jets[i].getWorldPosition(_a).distanceTo(camera.position) * .0013 / (.35 * f.scale)); });
  worn.edge(ride, edge, figure.rider); if (ride.hit && !gear.hit) gear.puff = clamp(ride.hit / 7, .3, 1.4); gear.hit = ride.hit; gear.puff = max(0, (gear.puff || 0) - dt * 5);
  spray.update(dt, { from: edge.from, to: edge.to, velocity: ride.vel, out: edge.out, up: ride.normal, press: ride.grounded ? clamp(edge.press + gear.puff, 0, 1) : 0, skid: edge.skid }, patch, light, ride.gravity);
}

function gear(dt) {
  if (worn) return pair(dt);
  board.root.position.copy(ride.at); board.root.quaternion.copy(ride.turn);
  board.aim(ride.grounded ? .06 : .42, .12 * ride.steer); board.root.updateMatrixWorld(true);
  const { uniforms: u } = board, burn = ride.burn;
  u.uDust.value.set(.90, .93, .97, .22); u.uLampHigh.value.set(1, 1, .7, burn * 12); u.uGlowA.value.set(.75, .88, 1).multiplyScalar(burn); u.uGlowC.value.set(1, .1, .05).multiplyScalar(.6);
  board.nozzles.forEach((n, i) => { const jet = n.userData.jet, at = { position: jet.getWorldPosition(new V()), quaternion: jet.getWorldQuaternion(new Q()).multiply(flame) }; fire[i].update(dt, burn > .02 ? at : null, burn * 1.25, 1, 0, 30);
    if (fire[i].uniforms) fire[i].uniforms.uLook.value.x = max(1, at.position.distanceTo(camera.position) * .0013 / (.35 * fire[i].scale)); });
  // Snow leaves the edge that is in it, away from the turn
  const press = ride.grounded ? clamp(max(smoothstep(abs(ride.edge), .14, .80) * smoothstep(ride.speed, 4, 13) * .55 * clamp(ride.squeeze, .4, 1.8), abs(sin(ride.slip)) * 1.05), 0, 1) : 0, s = sign(ride.edge || 1);
  _a.set(s * BOARD.wide, .01, -.30).applyQuaternion(ride.turn).add(ride.at); _b.set(s * BOARD.wide, .01, .62).applyQuaternion(ride.turn).add(ride.at);
  if (ride.way < 0) { const z = _a.clone(); _a.copy(_b); _b.copy(z); }
  _c.set(-s, 0, 0).applyQuaternion(ride.turn).addScaledVector(ride.normal, 0); const skid = abs(sin(ride.slip));
  // across the way it goes; in a skid, ahead of it
  _c.addScaledVector(ride.normal, -_c.dot(ride.normal)).normalize().lerp(ride.travel, .75 * skid).normalize();
  if (ride.hit && !gear.hit) { gear.puff = clamp(ride.hit / 7, .3, 1.4); } gear.hit = ride.hit;
  gear.puff = max(0, (gear.puff || 0) - dt * 5);
  spray.update(dt, { from: _a, to: _b, velocity: ride.vel, out: _c, up: ride.normal, press: clamp(press + (ride.grounded ? gear.puff : 0), 0, 1), skid }, patch, light, ride.gravity);
}

// The eye behind, or in the helmet ---------------------------------------------------
const eye = { yaw: 0, pitch: 0, rest: 9, far: 4.5, back: new V(0, 0, 1), base: new V(), roll: 0, fov: 56, inside: 0, first: false, lift: new Follow(1.6, 1), drop: 0, shake: 0, near: 0, side: 1 };
function follow(dt, now = false) {
  const flat = _a.copy(ride.speed > 1 ? ride.travel : ride.nose).multiplyScalar(ride.speed > 1 ? 1 : ride.way); flat.y = 0; flat.normalize();
  if (ride.down > 0) flat.copy(eye.back).negate();
  const swing = ride.grounded ? 3.4 : 1.6;
  if (now) eye.back.copy(flat).negate(); else { const from = atan2(eye.back.x, eye.back.z), to = atan2(-flat.x, -flat.z); let d = to - from; d = atan2(sin(d), cos(d)); const at = from + d * (1 - Math.exp(-swing * dt)); eye.back.set(sin(at), 0, cos(at)); }
  eye.rest += dt; if (eye.rest > 1.6) { eye.yaw = damp(eye.yaw, 0, 1.8, dt); eye.pitch = damp(eye.pitch, 0, 1.8, dt); }
  const fast = smoothstep(ride.speed, 6, 30), air = ride.grounded ? 0 : 1;
  eye.drop = damp(eye.drop, air, air ? 2.2 : 3.5, dt); eye.roll = damp(eye.roll, ride.grounded ? ride.lean.x * ride.way * .10 : 0, 3.2, dt);
  // it carries a little of every bump, not all
  const seat = _b.copy(ride.at); if (now) { eye.base.copy(seat); eye.lift.set(0); }
  const y = eye.base.y + ride.vel.y * dt; eye.base.set(seat.x, now ? seat.y : damp(y, seat.y, ride.grounded ? 9 : 14, dt), seat.z);
  // nearer, and round to the side of the hand, when the board is held
  eye.near = now ? 0 : damp(eye.near, ride.grab ? 1 : 0, ride.grab ? 3.2 : 2.4, dt); if (ride.grab) eye.side = ride.grab === 3 ? -1 : 1;
  const grade = clamp(-ride.travel.y, -.3, .7), yaw = eye.yaw + .34 * eye.near * eye.side, pitch = clamp(.30 - .20 * grade + eye.pitch + .10 * eye.drop, -.35, 1.35), far = eye.far * (1 + .10 * fast + .16 * eye.drop) * (1 - .30 * eye.near);
  _c.copy(eye.back).applyAxisAngle(UP, yaw); const out = _a.copy(_c).multiplyScalar(cos(pitch) * far); out.y = sin(pitch) * far - grade * far * cos(pitch) * -.55 * cos(yaw);
  spot.copy(eye.base).addScaledVector(UP, 1.02);
  camera.position.copy(spot).add(out); camera.position.y = max(camera.position.y, height(camera.position.x, camera.position.z) + .55);
  // what is ahead matters more than who rides
  _q.setFromRotationMatrix(_m.lookAt(camera.position, _b.copy(spot).addScaledVector(eye.back, -2.4 * cos(yaw)).addScaledVector(UP, .15 - .6 * grade * cos(yaw)), UP)); camera.quaternion.copy(_q);
  camera.quaternion.multiply(_r.setFromAxisAngle(_b.set(0, 0, 1), -eye.roll));
  let fov = lerp(54, 70, fast);
  eye.inside = damp(eye.inside, eye.first ? 1 : 0, 7, dt); if (now) eye.inside = eye.first ? 1 : 0;
  const k = eye.inside * eye.inside * (3 - 2 * eye.inside);
  if (k > .002) {
    const { rig, root } = figure; _b.set(0, .075, -.105).applyQuaternion(rig.turn.head).add(rig.at.head).applyQuaternion(root.quaternion).add(root.position);
    _r.copy(root.quaternion).multiply(rig.turn.head).multiply(_q.setFromAxisAngle(UP, eye.yaw)).multiply(_q.setFromAxisAngle(_c.set(1, 0, 0), -eye.pitch));
    camera.position.lerp(_b, k); camera.quaternion.slerp(_r, k); fov = lerp(fov, 82, k);
  }
  figure.within(k > .5); eye.fov = now ? fov : damp(eye.fov, fov, 3, dt); camera.fov = eye.fov;
}
const spot = new V(), _m = new THREE.Matrix4();

// The picture: the sky behind, and the light as a film would have it -----------------
let target, quad; const inverse = uniform(new THREE.Matrix4()), from = uniform(new V()), sunWay = uniform(SUN), size = uniform(new THREE.Vector2()), many = uniform(2), near = uniform(.06), dark = uniform(DARK);
const compose = wgslFn(/* wgsl */`fn compose(tex: texture_2d<f32>, deep: texture_depth_2d, near: f32, uvIn: vec2f, inverse: mat4x4f, eye: vec3f, sun: vec3f, size: vec2f, many: f32, dark: f32) -> vec4f {
  let n = i32(many); let cell = floor(vec2f(uvIn.x, uvIn.y) * size / many) * many;
  var sum = vec3f(0.0);
  let mid = (cell + .5 * many) / size; let ray = inverse * vec4f(mid.x * 2.0 - 1.0, 1.0 - mid.y * 2.0, .5, 1.0); var sky = vec3f(-1.0);
  for (var j = 0; j < n; j++) { for (var i = 0; i < n; i++) {
    let c = textureLoad(tex, vec2i(cell + vec2f(f32(i), f32(j))), 0); let a = clamp(c.a, 0.0, 1.0);
    if (a < 1.0 && sky.x < 0.0) { sky = dark * skyOf(normalize(ray.xyz / ray.w - eye), sun); }
    let off = near / max(textureLoad(deep, vec2i(cell + vec2f(f32(i), f32(j))), 0), 1e-7); let way = normalize(ray.xyz / ray.w - eye);
    let hazy = (1.0 - exp(-max(off - 60.0, 0.0) / 9500.0)) * select(0.0, 1.0, off < 50000.0);
    let body = mix(c.rgb, dark * (vec3f(.50, .66, .92) + vec3f(.50, .40, .24) * pow(max(dot(way, sun), 0.0), 6.0)), hazy);
    let v = mix(max(sky, vec3f(0.0)), body, a) * .74;
    let m = clamp(v * (2.51 * v + .03) / (v * (2.43 * v + .59) + .14), vec3f(0.0), vec3f(1.0));
    sum += pow(m, vec3f(1.0 / 2.2));
  } }
  let r = length(uvIn - .5);
  return vec4f(sum / f32(n * n) * (1.0 - .20 * smoothstep(.45, .85, r)), 1.0);
}`, [wgslFn(SKY)]);
function fit(w, h, ss) {
  const W = w * ss, H = h * ss;
  if (target?.width === W && target.height === H) return;
  target?.dispose(); target = new RenderTarget(W, H, { type: HalfFloatType, depthTexture: new DepthTexture(W, H, FloatType) });
  target.texture.minFilter = target.texture.magFilter = THREE.NearestFilter;
  const m = new MeshBasicNodeMaterial(); m.depthTest = m.depthWrite = false;
  m.fragmentNode = vec4(compose({ tex: texture(target.texture), deep: texture(target.depthTexture), near, uvIn: uv(), inverse, eye: from, sun: sunWay, size, many, dark }));
  quad = new QuadMesh(m); size.value.set(W, H); many.value = ss;
}
function render() {
  placeSun(_a.copy(ride.pos).addScaledVector(UP, .8)); wearLamp();
  camera.aspect = target.width / target.height; camera.updateProjectionMatrix(); scene.updateMatrixWorld(true);
  renderer.setRenderTarget(target); renderer.setClearColor(0, 0); renderer.clear();
  world.beginFrame(scene, camera); world.draw(scene, camera, target, 'opaque'); world.draw(scene, camera, target, 'transparent');
  inverse.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse); from.value.setFromMatrixPosition(camera.matrixWorld);
  renderer.setRenderTarget(null); quad.render(renderer);
}
let fine = 2, slowFor = 0;
function keepUp(gap) { if (!fine || gap > .25) return; slowFor = gap > .021 ? slowFor + gap : max(0, slowFor - gap * 2); if (slowFor > 1.5) { fine--; slowFor = 0; resize(); } }
function resize() {
  const dpr = min(devicePixelRatio || 1, 2) * (fine ? 1 : .7), w = max(2, round(innerWidth * dpr)), h = max(2, round(innerHeight * dpr));
  renderer.setPixelRatio(1); renderer.setSize(w, h, false); fit(w, h, fine < 2 || w * h * 4 > 16.8e6 ? 1 : 2);
}

// What it sounds like: wind, and an edge in the snow ----------------------------------
let ear = null;
function listen() {
  if (ear) return;
  const on = new AudioContext(), noise = on.createBuffer(1, on.sampleRate * 3, on.sampleRate), d = noise.getChannelData(0); let s = 9;
  for (let i = 0; i < d.length; i++) { s = Math.imul(s, 1664525) + 1013904223 | 0; d[i] = s / 2147483648; }
  const voice = (type, hz, q) => { const src = on.createBufferSource(), f = on.createBiquadFilter(), g = on.createGain(); src.buffer = noise; src.loop = true; f.type = type; f.frequency.value = hz; f.Q.value = q; g.gain.value = 0; src.connect(f).connect(g).connect(on.destination); src.start(0, hz % 2); return { f: f.frequency, g: g.gain }; };
  ear = { on, wind: voice('bandpass', 420, .5), glide: voice('lowpass', 700, .3), edge: voice('bandpass', 1900, .6), jet: voice('lowpass', 380, .8) };
}
function hear() {
  if (!ear) return;
  const t = ear.on.currentTime, set = (v, gain, hz) => { v.g.setTargetAtTime(gain, t, .05); v.f.setTargetAtTime(hz, t, .08); }, v = ride.speed, on = ride.grounded ? 1 : 0;
  set(ear.wind, .20 * smoothstep(v, 3, 32) ** 1.4, 260 + 22 * v); set(ear.glide, on * .13 * smoothstep(v, .5, 14), 420 + 26 * v);
  set(ear.edge, on * (.13 * abs(ride.edge) * smoothstep(v, 2, 14) + .30 * abs(sin(ride.slip)) * smoothstep(v, 1, 12)), 1300 + 40 * v); set(ear.jet, .30 * ride.burn + .34 * ride.pack, 260 + 340 * max(ride.burn, ride.pack));
}

// What is asked of it -------------------------------------------------------------------
const keys = {}, input = { steer: 0, brake: 0, tuck: 0, crouch: false, jet: false, flip: 0, grab: 0 };
let pad = null, rate = 1;
// What was held on the snow means nothing in the air till it is let go and pressed again: a turn or
// a flip is asked for there. Only one who is crouched for it takes the turn along
const stale = { steer: 0, pitch: 0, crouched: false, space: false, spent: false };
const fresh = (name, v, air) => { if (!air) { stale[name] = v; return v; } if (!stale[name]) return v; if (sign(v) !== sign(stale[name]) || abs(v) < .15) stale[name] = 0; return stale[name] ? 0 : v; };
function ask() {
  const k = (...n) => n.some((c) => keys[c]) ? 1 : 0, air = !ride.grounded;
  const ahead = k('KeyW', 'ArrowUp'), back = k('KeyS', 'ArrowDown'), p = pad; let steer = k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft'), pitch = back - ahead;
  if (p && abs(p.x) > .02) steer = p.x; if (p && abs(p.y) > .1) pitch = p.y;
  // One key: on the snow it winds up a jump, in the air it takes hold of the board. Held on from the snow it does the
  // one and then the other; and what held the board down to the snow is no jump till it is pressed again
  const space = !!(k('Space') || p?.a); if (!space) stale.space = stale.spent = false; else if (!air) stale.space = true; if (ride.grab) stale.spent = true;
  input.crouch = space && !stale.spent; input.grab = air && space && (!stale.space || ride.air > .3);
  if (!air) stale.crouched = input.crouch;
  steer = fresh('steer', steer, air); if (air && stale.crouched && stale.steer) steer = stale.steer * (k('KeyD', 'ArrowRight', 'KeyA', 'ArrowLeft') || (p && abs(p.x) > .15) ? 1 : 0);
  pitch = fresh('pitch', pitch, air); input.steer = steer; input.flip = air ? pitch : 0;
  input.tuck = air ? 0 : max(ahead, -(p?.y || 0), 0); input.brake = air ? 0 : max(back, p?.lt || 0); input.jet = !!k('ShiftLeft', 'ShiftRight', 'MouseRight');
  if (!p) return;
  input.jet ||= p.rt > .15;
}
function readPad(dt) {
  const p = [...(navigator.getGamepads?.() || [])].find((q) => q?.connected && q.axes.length >= 4); if (!p) { pad = null; return; }
  const soft = (v) => abs(v) < .12 ? 0 : (v - sign(v) * .12) / .88, b = (i) => p.buttons[i]?.value || 0;
  pad = { x: soft(p.axes[0]), y: soft(p.axes[1]), lt: b(6), rt: b(7), a: b(0) > .5, b: b(1) > .5, x3: b(2) > .5, y3: b(3) > .5, held: pad?.held || {} };
  const lx = soft(p.axes[2]), ly = soft(p.axes[3]); if (lx || ly) { eye.yaw -= lx * 2.8 * dt; eye.pitch = clamp(eye.pitch + ly * 2 * dt, -.6, 1); eye.rest = 0; }
  for (const [i, f] of [[11, () => sight(!eye.first)], [9, () => begin()]]) { const on = b(i) > .5; if (on && !pad.held[i]) f(); pad.held[i] = on; }
}

// It rides by itself, for watching ---------------------------------------------------------
const TRICKS = [{ spin: 1 }, { grab: true }, { spin: -1, grab: true }, { flip: 1 }, { grab: true }, { spin: 2, grab: true }, { flip: -1, grab: true }, { spin: 1, flip: 1 }];
let demo = null;
function steerItself(dt) {
  const p = ride.pos, next = KICKERS.filter((k) => k.z < p.z - 1).sort((a, b) => b.z - a.z).find((k) => p.z - k.z < 95 && (abs(k.x - p.x) < 9 + (p.z - k.z) * .20)), far = next ? p.z - next.z : 1e9, v = max(ride.speed, 3), sooner = 7 + v * .75, za = p.z - sooner;
  const to = next && far < 62 ? next.x + (middle(za) - middle(next.z)) * (far > sooner ? 1 : 0) * .3 : middle(za) + 9.5 * sin(-za / 21) * smoothstep(-p.z, 20, 60);
  const want = atan2(to - p.x, sooner), now = atan2(ride.travel.x, -ride.travel.z);
  input.brake = v > 25 && ride.grounded && far > 60 ? .0 : 0; input.jet = false; input.flip = 0; input.grab = 0; input.tuck = 0; input.crouch = false;
  input.steer = clamp((want - now) * 3.4, -1, 1);
  if (ride.grounded) {
    demo.air = 0; if (demo.flew) { demo.flew = false; demo.k++; }
    const straight = next && far < 26; if (straight) input.steer = clamp((atan2(next.x - p.x, far + 6) - now) * 3, -.35, .35);
    const T = TRICKS[demo.k % TRICKS.length];
    if (next && far < v * .85) { input.crouch = far > v * .035 + .3; if (T.spin && far < v * .5) input.steer = sign(T.spin) * .4; }
    if (v < 9 && !next) input.jet = true;
    return;
  }
  demo.air += dt; demo.flew ||= demo.air > .5;
  const T = TRICKS[demo.k % TRICKS.length], left = ride.left, spun = abs(ride.spun) / 360 || 0, flipped = abs(ride.flipped) || 0; input.steer = 0;
  if (demo.air + left > .8) {
    if (T.spin && abs(ride.spun) < abs(T.spin) * 2 * PI - .9) input.steer = sign(T.spin);
    if (T.flip && abs(ride.flipped) < 2 * PI - .8) input.flip = T.flip;
    if (T.grab && demo.air > .18 && left > .34) input.grab = T.grab;
    input.jet = left < 1.2 && T.flip && abs(ride.flipped) < 4;
  }
}

// Told on the screen ----------------------------------------------------------------------
const best = { long: 0 }, GRABS = ['', '后手抓板', '前手抓板', '背后抓板', '抓板头'];
let toldFor = 0;
function tell(e) {
  if (e.kind === 'land') {
    const what = []; if (e.over) what.push((abs(e.over) > 1 ? ['', '', '两周', '三周'][min(3, abs(e.over))] : '') + (e.over > 0 ? '后空翻' : '前空翻')); if (abs(e.turns) >= 180) what.push(`转体 ${abs(e.turns)}`); if (e.grab) what.push(GRABS[e.grab]);
    if (e.saved) { show('险些摔倒', '背包把你稳住了'); return; }
    if (e.air < .55 && !what.length) return;
    best.long = max(best.long, e.air); show(what.join(' + ') || '腾空', `滞空 ${e.air.toFixed(1)} 秒${e.switch ? '，倒滑落地' : ''}`);
  } else if (e.kind === 'fall') show('摔倒了', '背包正在把你扶正');
}
function show(a, b) { const [t, s] = $('trick').children; t.textContent = a; s.textContent = b; $('trick').classList.add('on'); toldFor = 2.2; }
let shownAt = 0;
function hud(dt, now) {
  if ((toldFor -= dt) < 0) $('trick').classList.remove('on');
  if (now - shownAt < 90) return; shownAt = now;
  $('speed').firstElementChild.textContent = round(ride.speed * 3.6); $('fuel').firstElementChild.style.transform = `scaleX(${ride.charge.toFixed(3)})`;
  $('run').textContent = `已滑 ${max(0, round(-ride.pos.z))} / ${COURSE.long} 米${best.long ? `　最长滞空 ${best.long.toFixed(1)} 秒` : ''}`;
}

// Run ---------------------------------------------------------------------------------------
function begin({ z = -6, x = null, yaw = 0, speed = 0 } = {}) {
  ride.reset(x ?? middle(z), z, yaw); if (speed) { ride.vel.copy(ride.nose).multiplyScalar(speed); ride.speed = speed; ride.travel.copy(ride.nose); }
  figure.rider.reset(); track.clear(); if (spray) for (const d of [spray.sheet, spray.powder, spray.grain]) d.life.fill(0), d.age.fill(0);
  if (demo) demo = { k: 0, air: 0, flew: false }; eye.yaw = eye.pitch = 0; figure.update(1e-4, ride); follow(0, true); clock = 0;
}
let clock = 0;
function tick(dt) {
  if (demo) steerItself(dt); else if (!script) ask();
  ride.update(dt, input); clock += dt; track.add(ride);
  for (const e of ride.events) { tell(e); log.push({ t: +clock.toFixed(2), ...e }); } ride.events.length = 0;
  figure.update(dt, ride); figure.burn(dt, ride); gear(dt); hud(dt, performance.now());
  if (ride.pos.z < -COURSE.long - 60 && !script) begin();
}
let script = null; const log = [];
const press = (id, on) => $(id).setAttribute('aria-pressed', !!on);
const sight = (on) => { eye.first = on; press('view', on); }, slow = (on) => { rate = on ? .25 : 1; press('slow', on); }, itself = (on) => { demo = on ? { k: 0, air: 0, flew: false } : null; press('demo', on); if (on && (ride.speed < 1 || ride.pos.z < -COURSE.long + 200)) begin(); };
$('top').onclick = () => { begin(); canvas.focus(); }; $('view').onclick = () => { sight(!eye.first); canvas.focus(); }; $('slow').onclick = () => { slow(rate === 1); canvas.focus(); }; $('demo').onclick = () => { itself(!demo); listen(); canvas.focus(); };
[['view', 0], ['slow', 0], ['demo', 0]].forEach(([n, v]) => press(n, v));
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || !/^(Key[WASDQECRTVH]|Arrow|Space|Shift)/.test(e.code)) return;
  e.preventDefault(); listen(); if (e.repeat) return;
  if (/^(Key[WASD]|Arrow|Space)/.test(e.code) && demo) itself(false);
  if (e.code === 'KeyR') begin(); else if (e.code === 'KeyV') sight(!eye.first); else if (e.code === 'KeyT') slow(rate === 1); else if (e.code === 'KeyH') document.body.classList.toggle('hide');
  keys[e.code] = true;
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('mousedown', (e) => { if (e.button === 2) keys.MouseRight = true; }); addEventListener('mouseup', (e) => { if (e.button === 2) keys.MouseRight = false; });
let drag = null;
canvas.addEventListener('pointerdown', (e) => { canvas.focus(); listen(); drag = [e.clientX, e.clientY]; if (!document.pointerLockElement) canvas.requestPointerLock?.()?.catch?.(() => {}); });
addEventListener('pointerup', () => { drag = null; });
addEventListener('pointermove', (e) => {
  let dx = 0, dy = 0; if (document.pointerLockElement === canvas) { dx = e.movementX; dy = e.movementY; } else if (drag) { dx = e.clientX - drag[0]; dy = e.clientY - drag[1]; drag = [e.clientX, e.clientY]; } else return;
  eye.yaw -= dx * .0024; eye.pitch = clamp(eye.pitch + dy * .0021, -.6, 1); eye.rest = 0;
});
canvas.addEventListener('wheel', (e) => { e.preventDefault(); eye.far = clamp(eye.far * Math.exp(e.deltaY * .001), 2.6, 11); }, { passive: false });
addEventListener('resize', resize);

for (let z = 128; z > -COURSE.long - 480; z -= ROWS) { stretch(z); if (z % 512 === 0) await new Promise((r) => setTimeout(r)); }
country(); beside();
const [kit] = await Promise.all([loadKit('slope'), figure.ready]);
if (SKIS) worn = skiGear.wear(kit, scene); board = new SnowBoard(kit); board.root.visible = !SKIS; scene.add(board.root); board.setDetail(0); board.setEnvironment(env, 1, false); berthUniforms?.uBerth?.value?.set?.(0, 0, 0, 0);
// Feet turned out, the left one ahead, the toes over the right-hand edge
board.seats.forEach(({ node }, i) => { node.quaternion.setFromAxisAngle(UP, (i ? -97 : -73) * PI / 180); });
board.seat(0); board.seat(1); board.root.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
fire = board.nozzles.map((n, i) => new Plumes(scene, [[0, 0, 0]], { scale: .0165 / .35, seed: 11 + i, name: 'gear-plume', quick: 30 })); spray = worn?.spray ?? new EdgeSpray(scene); worn?.root.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; }); for (const d of [spray.sheet, spray.powder, spray.grain]) d.colour.multiplyScalar(SPRAY);

// on their feet with the hook in the belt, their look nodded so far
function stood(sling, hook, nod) {
  const { pose, turn, at } = sling; turn.identity(); sling.upright(pose, turn, 1, 0, 1); pose.headQ.setFromAxisAngle(UP, .3).multiply(_q.setFromAxisAngle(new V(1, 0, 0), nod));
  at.copy(hook).sub(ringOf(pose, _a));
}

window.lab = {
  ride, figure, eye, camera, bad, THREE, KICKERS, middle, height, log, begin, board, hold: new URLSearchParams(location.search).has('hold'), get fine() { return fine; },
  /** script: [seconds, { steer, … }] rows, or 'demo' */
  run(rows, until, dt = 1 / 60) {
    script = rows; demo = rows === 'demo' ? demo || { k: 0, air: 0, flew: false } : null;
    while (clock < until - 1e-6) {
      if (!demo) { let t = 0, k = 0; while (k < rows.length - 1 && clock >= t + rows[k][0] - 1e-6) t += rows[k++][0]; Object.assign(input, { steer: 0, brake: 0, tuck: 0, crouch: false, jet: false, flip: 0, grab: 0 }, rows[k][1]); if ('first' in rows[k][1]) eye.first = rows[k][1].first; if (rows[k][1].fall && !ride.down) ride.down = rows[k][1].fall; }
      tick(dt); follow(dt);
    }
  },
  /** Stepping into the skis, or (`off`) out of them, so many seconds into it. */
  step(until, off = false, dt = 1 / 60) {
    const { rider } = figure, who = { stood: new V(0, 0, skiGear.beside), ride, rider, body: new Q(), clasps() {} }; ride.reset(middle(-60), -60); ride.vel.set(0, 0, 0); ride.speed = 0; rider.reset(!off); track.clear(); let t = 0;
    const go = () => { ride.update(dt, { brake: 1 }); who.body.copy(ride.turn); rider.update(dt, ride, figure.pose); }; for (let i = 0; i < 90; i++) go(); rider.lying = +!off;
    while (t < until) { t += dt; go(); skiGear[off ? 'stepsOff' : 'stepsOn'](t, figure.pose, who); rider.places(dt, ride, figure.pose); } figure.lay(ride); pair(dt); return true;
  },
  /** On the hoist's line for `until` seconds: carried ahead at `speed`, the line leaning by { x, z }, looking round by { yaw, pitch }. */
  async hang({ until = 1, speed = 0, lean = [0, 0], yaw = 0, pitch = 0, first = true, much = [1, 1], high = 16, stand = 0, from }, dt = 1 / 60) {
    if (!this.stork) { this.stork = new Stork(await loadKit('stork')); scene.add(this.stork.root); this.stork.setEnvironment(env, 1, false); this.sling = SKIS ? new Sling(skiGear.seats, skiGear.sole) : new Sling(); this.hung = 0; }
    const { sling, stork } = this, hook = new V(0, height(0, -300) + high, -300), up = new V(), at = new V();
    while (this.hung < until - 1e-6) {
      this.hung += dt; up.set(lean[0], 1, lean[1]).normalize();
      sling.update(dt, { hook, up, yaw: 0, gaze: 0, speed, air: 1 }); if (stand) stood(sling, hook, stand); sling.hands(sling.pose, sling.at, sling.turn, { hook, up, much, ...(from ? { from } : {}) });
      if (!SKIS) { figure.rider.grip[0] = much[0]; figure.rider.grip[1] = much[1]; } figure.line = true;
      ride.at.copy(sling.at); ride.pos.copy(ride.at); ride.turn.copy(sling.turn).multiply(_q.copy(BODY).invert()); ride.vel.set(0, 0, -speed);
      figure.pose.copy(sling.pose); figure.rider.places?.(dt, ride, figure.pose, { stage: 'haul', holds: much }); figure.lay(ride); gear(dt);
    }
    stork.root.position.copy(hook).addScaledVector(up, 11); stork.root.updateMatrixWorld(true); stork.setDetail(11); stork.sling(stork.root.worldToLocal(at.copy(hook)), null, stork.root.worldToLocal(new V().copy(hook))); stork.root.updateMatrixWorld(true);
    eye.first = first; eye.inside = first ? 1 : 0; eye.yaw = yaw; eye.pitch = pitch; follow(0); return true;
  },
  // the camera as played, or { side, distance, rise, up, fov } round who rides: side 0 looks at the toes
  async shoot(w, h, view = null) {
    renderer.setSize(w, h, false); fit(w, h, 2); figure.within(false);
    if (view) {
      const { side = 0, distance = 3.4, up = .8, rise = .3, fov = 34 } = view, back = _a.set(1, 0, 0).applyQuaternion(ride.turn); if (view.travel) _a.copy(ride.travel); const a = atan2(back.x, back.z) + side;
      spot.copy(ride.at).addScaledVector(UP, up); camera.position.set(spot.x + sin(a) * distance, spot.y + rise, spot.z + cos(a) * distance); camera.position.y = max(camera.position.y, height(camera.position.x, camera.position.z) + .15); camera.up.copy(UP); camera.lookAt(spot); camera.fov = fov;
    } else follow(0);
    render();
    const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(canvas, 0, 0); return c.toDataURL('image/jpeg', .92).split(',')[1];
  },
};
resize(); begin(); say(''); canvas.focus();
let last = performance.now();
requestAnimationFrame(function frame(now) {
  requestAnimationFrame(frame); if (window.lab.hold) return;
  const gap = (now - last) / 1000, real = min(gap, .1); last = now; keepUp(gap); if (!(real > 0)) return;
  readPad(real); const dt = real * rate; tick(dt); follow(max(dt, real * .4 * (rate < 1))); hear(); render();
});
window.ready = true;
