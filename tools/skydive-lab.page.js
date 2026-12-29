// A jump by itself: the game's controller, rig, explorer and world renderer
// over made-up land, without the rest of the game.
import * as THREE from 'three';
import { WebGPURenderer, PMREMGenerator, RenderTarget, DepthTexture, FloatType, HalfFloatType } from 'three/webgpu';
import '/src/webgpu/world/index.js';
import { WgslWorldRenderer } from '/src/webgpu/world/wgsl-mesh.js';
import { portStandardMaterial } from '/src/webgpu/world/standard-wgsl.js';
import { WalkControls, keys } from '/src/controls.js';
import { SkydiveController } from '/src/skydive.js';
import { SKYDIVE_RIG_LAYER } from '/src/render-layers.js';

const { FirstPersonBody } = await import('/src/surface/explorer/body.js');
const V = THREE.Vector3;
const renderer = new WebGPURenderer({ antialias: false, reversedDepthBuffer: true, alpha: false });
await renderer.init();
const bad = [], log = [];
renderer.backend.device.addEventListener('uncapturederror', (e) => bad.push(e.error.message));
const world = new WgslWorldRenderer(renderer), scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(62, 1.6, .03, 400);
scene.add(camera);
camera.layers.enable(SKYDIVE_RIG_LAYER);

// Light: sun, its height and bearing, sky, land, exposure ----------------------
const LIGHTS = {
  clear: { sun: [3.4, 3.1, 2.7], up: 42, round: .9, zenith: [.13, .27, .62], horizon: [.66, .78, .94], ground: [.13, .16, .085], exposure: .92 },
  low: { sun: [3.4, 2.2, 1.25], up: 14, round: .15, zenith: [.13, .20, .38], horizon: [.95, .66, .44], ground: [.09, .085, .055], exposure: 1.0 },
  overcast: { sun: [.25, .25, .25], up: 55, round: 1, zenith: [.62, .66, .72], horizon: [.42, .46, .50], ground: [.12, .13, .09], exposure: 1.0 },
};
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const bearing = (L) => { const e = L.up * Math.PI / 180; return new V(Math.cos(e) * Math.sin(L.round), Math.sin(e), -Math.cos(e) * Math.cos(L.round)); };
const spin = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
const eye = new V();        // where it is over the land
function skyAt(L, sun, d, land) {
  const out = [0, 0, 0], k = Math.pow(1 - Math.max(0, d.y), 3.2), below = land ? smooth(.002, -.004, d.y) : smooth(.01, -.05, d.y);
  const billow = Math.sin(d.x * 5 / (d.y + .35) + 2) * Math.sin(d.z * 4 / (d.y + .35)) + .5 * Math.sin(d.x * 13 / (d.y + .3) + d.z * 9);
  const cloud = L === LIGHTS.overcast ? 0 : smooth(.55, 1.2, billow) * smooth(.03, .25, d.y) * .6, s = Math.max(0, d.dot(sun));
  const halo = s ** 60 * .5 + s ** 6 * .12 + (land && s > .99996 ? 40 : 0);
  let field = 1, haze = 0, green = 1;
  if (below > 0 && land) {
    // fields and lanes, so that the ground is seen to come and go by
    const t = eye.y / Math.max(1e-3, -d.y), x = eye.x + d.x * t, z = eye.z + d.z * t, u = x * .8 + z * .6, v = z * .8 - x * .6;
    for (const [size, much] of [[260, .5], [37, .35], [4.1, .25], [.55, .20]]) { const fade = smooth(size * 260, size * 40, t); if (fade <= 0) continue; const a = Math.floor(u / size), b = Math.floor(v / size * 1.3); field += (spin(a, b) - .5) * much * fade * 1.6; if (size > 200) green = .75 + .5 * spin(b, a); const e = Math.min(Math.abs(u / size - Math.round(u / size)), Math.abs(v / size * 1.3 - Math.round(v / size * 1.3))); if (e < .02) field += .35 * fade * much; }
    haze = 1 - Math.exp(-t / 5200);
  }
  for (let c = 0; c < 3; c++) {
    let v = L.zenith[c] * (1 - k) + L.horizon[c] * k;
    v += (L.horizon[c] * 1.25 - v) * cloud + halo * L.sun[c] * .5;
    const g = L.ground[c] * (land ? field * (c === 1 ? green : 1) : 1);
    v += (g + (L.horizon[c] * .9 - g) * haze - v) * below;
    out[c] = v;
  }
  return out;
}
const pmrem = new PMREMGenerator(renderer), skies = new Map();
function sky(name) {
  if (skies.has(name)) return skies.get(name);
  const w = 512, h = 256, data = new Float32Array(w * h * 4), d = new V(), L = LIGHTS[name], s = bearing(L);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const phi = ((x + .5) / w - .5) * 2 * Math.PI, th = ((y + .5) / h - .5) * Math.PI;
    data.set([...skyAt(L, s, d.set(Math.cos(th) * Math.cos(phi), Math.sin(th), Math.cos(th) * Math.sin(phi)), false), 1], (y * w + x) * 4);
  }
  const map = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
  map.mapping = THREE.EquirectangularReflectionMapping; map.minFilter = map.magFilter = THREE.LinearFilter; map.needsUpdate = true;
  const env = pmrem.fromEquirectangular(map).texture; skies.set(name, env); return env;
}
const sun = new THREE.DirectionalLight(0xffffff, 1), hemi = new THREE.HemisphereLight(0xffffff, 0x404040, 0);
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -.0002; sun.shadow.normalBias = .01; sun.shadow.radius = 2;
Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 1, far: 60 });
sun.layers.enable(SKYDIVE_RIG_LAYER); hemi.layers.enable(SKYDIVE_RIG_LAYER);
scene.add(sun, sun.target, hemi);
scene.userData.shadowLayers = new THREE.Layers(); scene.userData.shadowLayers.set(9);

// Land near the landing -------------------------------------------------------
const tile = document.createElement('canvas'); tile.width = tile.height = 512;
{
  const x = tile.getContext('2d'); x.fillStyle = '#77785a'; x.fillRect(0, 0, 512, 512);
  let s = 77; const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 16000; i++) { x.fillStyle = `rgba(${r() < .5 ? '52,58,30' : '150,146,110'},${.05 + .2 * r()})`; x.fillRect(r() * 512, r() * 512, 1 + 3 * r(), 1 + 5 * r()); }
}
const tileMap = new THREE.CanvasTexture(tile); tileMap.wrapS = tileMap.wrapT = THREE.RepeatWrapping; tileMap.colorSpace = THREE.SRGBColorSpace; tileMap.anisotropy = 8;
const groundMaterial = new THREE.MeshStandardMaterial({ map: tileMap, roughness: .95, metalness: 0 }); portStandardMaterial(groundMaterial, true);
const waterMaterial = new THREE.MeshStandardMaterial({ color: 0x18414a, roughness: .12, metalness: 0 }); portStandardMaterial(waterMaterial, true);
const ground = new THREE.Mesh(new THREE.BufferGeometry(), groundMaterial); ground.receiveShadow = true; ground.frustumCulled = false; scene.add(ground);
// Something tall between the place and the sun, for a view that asks for it.
const screen = new THREE.Mesh(new THREE.BoxGeometry(40, 5.2, .1), groundMaterial); screen.castShadow = true; screen.visible = false; scene.add(screen);
const GROUNDS = { flat: () => 0, rough: (x, z) => .16 * Math.sin(x * .9 + 1) * Math.cos(z * .7) + .06 * Math.sin(z * 2.3 + x), slope: (x, z) => -z * .14 + .05 * Math.sin(x * 1.3),
  swell: (x, z) => .20 * Math.sin(x * .32 + z * .18 - clock * 1.5) + .11 * Math.sin(z * .55 - x * .2 + clock * 1.9) };
let height = GROUNDS.flat;
const laid = new V();
function lay() {
  // a patch of it, sixty metres wide, wherever it is wanted
  if (Math.hypot(eye.x - laid.x, eye.z - laid.z) < 14 && ground.geometry.index) return;
  laid.set(Math.round(eye.x), 0, Math.round(eye.z));
  const n = 150, size = 90, p = [], uv = [], idx = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    const x = laid.x + (i / n - .5) * size, z = laid.z + (j / n - .5) * size;
    p.push(x - laid.x, height(x, z), z - laid.z); uv.push(x / 2, z / 2);
    if (i && j) { const a = j * (n + 1) + i; idx.push(a - n - 2, a - 1, a, a - n - 2, a, a - n - 1); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  ground.geometry.dispose(); ground.geometry = g;
}

// Who jumps -------------------------------------------------------------------
const R = 2e5, turnNone = new THREE.Quaternion();
let wet = false;
const planet = {
  R, fullMaxFreq: 1, gravity: 9.8, liquid: 'water', seaLevel: -1e4, weatherHours: 0, frameOrientation: turnNone,
  get hasLiquid() { return wet; }, get seaRadius() { return wet ? R + .02 : 0; },
  height: (d) => (wet ? -4 : height(d.x / d.y * R, d.z / d.y * R)),
  surfaceRadius(d) { return R + this.height(d); },
  sampleWaterSurface: (p) => ({ wet, clearance: p.length() - R - .02 - height(p.x / p.y * R, p.z / p.y * R), surfaceRadius: R + .02 + height(p.x / p.y * R, p.z / p.y * R) }),
  localPositionToWorld: (p, out) => out.copy(p), worldPositionToLocal: (p, out) => out.copy(p),
};
const dom = document.createElement('div'); Object.defineProperties(dom, { clientWidth: { get: () => shape[0] }, clientHeight: { get: () => shape[1] } });
let shape = [1600, 1000];
const nav = { pos: new V(), quat: new THREE.Quaternion() }, walker = new WalkControls(document.createElement('div')), body = new FirstPersonBody({ scene });
await body.ready;
let state = 'skydive', clock = 0, landing = null;
const ctl = new SkydiveController(dom, scene, {
  onBeat: (name) => log.push(`${clock.toFixed(2)} ${name}`),
  onDeploy: ({ agl }) => log.push(`${clock.toFixed(2)} pull at ${agl.toFixed(0)} m, ${ctl.airspeed.toFixed(0)} m/s, ${ctl.openSeconds.toFixed(2)} s`),
  onLand: ({ posLocal, viewDir, carryHoriz, impact, water }) => {
    log.push(`${clock.toFixed(2)} down, ${ctl.sinkRate.toFixed(1)} m/s, impact ${impact.toFixed(2)}`);
    walker.enter(planet, posLocal, viewDir); walker.hSpeed.copy(carryHoriz); walker.grounded = !water; walker.absorbLanding(water ? impact * .4 : impact);
    landing = posLocal.clone().normalize(); landing.multiplyScalar(R / landing.y); landing.y = height(landing.x, landing.z); landed = { x: landing.x, y: landing.y, z: landing.z, heading: ctl.heading.clone() };
    state = 'walk';
  },
});
let landed = null;
ctl.prepareRig();
ctl.rig.lights.visible = false;
const up = new V(), east = new V(), north = new V(), forward = new V(), foot = new V();
const lightingFrame = {};
function light(name) {
  const L = LIGHTS[name], s = bearing(L), c = (v, k = 1) => new THREE.Color(...v).multiplyScalar(k);
  Object.assign(lightingFrame, { worldUp: new V(0, 1, 0), sunDirectionWorld: s, keyDirectionWorld: s, keyColor: c(L.sun, 1 / 3.4), keyIntensity: 3.4 / .85, skyZenith: c(L.zenith, .8), skyHorizon: c(L.horizon, .8), skyHorizonSun: c(L.horizon, .95), groundBounce: c(L.ground, .74), shadowTint: c(L.zenith), night: 0 });
  sun.color.setRGB(...L.sun); sun.intensity = 1;
  const env = sky(name); body.setLighting({ envMap: env, envMapIntensity: 1 }); body.light.room.value = 1; groundMaterial.envMap = waterMaterial.envMap = env;
  ctl.lightingFrame = lightingFrame; ctl.rig.lights.visible = false;
}
let external = false;
function step(dt) {
  clock += dt;
  if (state === 'skydive') {
    ctl.rig.root.userData.external = external;
    ctl.update(dt);
    if (ctl.active) { nav.pos.copy(ctl.posLocal); nav.quat.copy(ctl.quat); }
  } else walker.update(dt);
  if (state === 'walk') { nav.pos.copy(walker.posLocal); nav.quat.copy(walker.quat); }
  if (!ctl.active) ctl.settle(dt, nav);
  up.copy(nav.pos).normalize(); eye.set(up.x / up.y * R, nav.pos.length() - R, up.z / up.y * R);
  dress(dt);
}
function dress(dt) {
  const { rig } = ctl;
  if (state === 'skydive') {
    body.setLayer(external ? SKYDIVE_RIG_LAYER : 0);
    body.update(dt, { state, external, armLayer: SKYDIVE_RIG_LAYER, pitch: ctl.pitch, lookYaw: ctl.glideYaw - ctl.yaw, frameQuat: rig.root.quaternion, frameOrigin: rig.root.position, localPos: [0, -ctl.eyeHeight, 0], dive: rig.jumper });
    return;
  }
  body.setLayer(0);
  walker.frame(up, east, north);
  forward.copy(north).multiplyScalar(Math.cos(walker.yaw)).addScaledVector(east, Math.sin(walker.yaw));
  foot.copy(up).multiplyScalar(-walker.eyeHeight);
  body.update(dt, {
    state: 'walk', external, swim: walker.swimBlend > 1e-3 ? { blend: walker.swimBlend, phase: walker.swimPhase, move: walker.swimMove, ahead: walker.swimAhead, sprint: walker.swimSprint, surface: walker.eyeHeight + (R + .02) - walker.posLocal.length() } : null,
    loose: ctl.holding > 0 ? { grips: rig.jumper.grips, w: ctl.holding, eye: walker.eyeHeight } : null,
    groundHeight: (x, z) => { const c = body._localPos; return c.y + (wet ? -4 : height(eye.x + x - c.x, eye.z + z - c.z)) - (eye.y - walker.eyeHeight); },
    pos: nav.pos, renderPos: foot, up, forward, pitch: walker.pitch, eyeHeight: walker.eyeHeight, velocity: walker.hSpeed, vy: walker.vR, onGround: walker.grounded, crouch: walker.crouching,
  });
}
function begin({ agl = 1500, down = -4.8, ahead = 6.2, pitch = -.25, heading = 0, light: name = 'clear', ground: place = 'flat', water = false, speed = null } = {}) {
  height = water ? GROUNDS.swell : GROUNDS[place]; wet = water; ground.material = water ? waterMaterial : groundMaterial; laid.set(1e9, 0, 0);
  for (const k in keys) keys[k] = false;
  light(name); clock = 0; state = 'skydive'; landed = null; log.length = 0; ctl.endCollapse(); body.reset();
  const dir = new V(Math.sin(heading), Math.sin(pitch), -Math.cos(heading)).normalize(), carry = new V(Math.sin(heading) * ahead, -down, -Math.cos(heading) * ahead);
  ctl.enter(planet, new V(0, R + agl + 1.7, 0), dir, carry);
  if (speed !== null) { ctl.velLocal.set(0, -speed, 0); ctl.time = 6; ctl.motion.time = 6; ctl.motion.torso = 1.22; ctl.motion.down = speed; }
  nav.pos.copy(ctl.posLocal); nav.quat.copy(ctl.quat);
}

// Picture ---------------------------------------------------------------------
const canvas = document.createElement('canvas'), cx = canvas.getContext('2d'), level = new THREE.Quaternion(), a = new V(), b = new V();
let target;
const curve = (v) => { const c = v * (2.51 * v + .03) / (v * (2.43 * v + .59) + .14); return Math.pow(Math.min(1, Math.max(0, c)), 1 / 2.2); };
async function draw({ light: name, w = 480, h = 300, ss = 2, view = {}, exposure = 1 }) {
  const L = LIGHTS[name], W = w * ss, H = h * ss, s = bearing(L);
  if (!target || target.width !== W || target.height !== H) { target?.dispose(); target = new RenderTarget(W, H, { type: FloatType, depthTexture: new DepthTexture(W, H, FloatType) }); }
  // (the rig's own lamps stand in for the world's on its layer; here the page's reach that layer too)
  ctl.rig.lights.visible = false;
  // everything is round the eye, as in the game
  ground.visible = eye.y < 60 || !!view.land;
  if (ground.visible) { if (wet) laid.set(1e9, 0, 0); lay(); ground.position.set(laid.x - eye.x, -eye.y, laid.z - eye.z); }
  camera.aspect = W / H;
  if (view.eye) {
    camera.position.set(0, 0, 0); camera.quaternion.copy(nav.quat); camera.fov = (view.fov || 62) + ctl.fovOffset(); camera.near = .01;
    if (view.look) camera.quaternion.copy(aimed(view.look));
  } else {
    level.copy(view.land && landed ? landed.heading : ctl.heading);
    const base = b.set(0, 0, 0); if (view.land && landed) base.set(landed.x - eye.x, landed.y - eye.y, landed.z - eye.z);
    camera.position.fromArray(view.from).applyQuaternion(level).add(base); camera.up.set(0, 1, 0); camera.lookAt(a.fromArray(view.at || [0, 0, 0]).applyQuaternion(level).add(base)); camera.fov = view.fov || 34; camera.near = .03;
  }
  camera.updateProjectionMatrix();
  sun.target.position.set(0, -1.2, 0); if (view.land && landed) sun.target.position.set(landed.x - eye.x, landed.y - eye.y, landed.z - eye.z);
  sun.position.copy(sun.target.position).addScaledVector(s, 30);
  screen.visible = !!view.screen; screen.position.copy(sun.target.position).addScaledVector(s, 16); screen.lookAt(sun.position);
  scene.updateMatrixWorld(true);
  renderer.setRenderTarget(target); renderer.setClearColor(0x000000, 0); renderer.clear();
  world.beginFrame(scene, camera); world.draw(scene, camera, target, 'opaque'); world.draw(scene, camera, target, 'transparent');
  const px = await renderer.readRenderTargetPixelsAsync(target, 0, 0, W, H);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const im = cx.createImageData(w, h), row = px.length / H, d = new V(), e = L.exposure * exposure, was = eye.clone();
  // (the land is seen from where the camera is)
  eye.add(camera.position);
  for (let y = 0; y < h; y++) for (let q = 0; q < w; q++) {
    let r = 0, g = 0, k = 0, c = null;
    for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) {
      const o = (y * ss + j) * row + (q * ss + i) * 4, open = 1 - Math.min(1, px[o + 3]);
      if (open > 0 && !c) c = skyAt(L, s, d.set((q + .5) / w * 2 - 1, 1 - (y + .5) / h * 2, .5).unproject(camera).sub(camera.position).normalize(), true);
      r += curve((px[o] + (open ? c[0] * open : 0)) * e); g += curve((px[o + 1] + (open ? c[1] * open : 0)) * e); k += curve((px[o + 2] + (open ? c[2] * open : 0)) * e);
    }
    const o = (y * w + q) * 4, n = ss * ss; im.data[o] = r / n * 255; im.data[o + 1] = g / n * 255; im.data[o + 2] = k / n * 255; im.data[o + 3] = 255;
  }
  eye.copy(was);
  cx.putImageData(im, 0, 0);
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/png')), bytes = new Uint8Array(await blob.arrayBuffer());
  let t = ''; for (let i = 0; i < bytes.length; i += 32768) t += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(t);
}

function run(script, until, open, each = null) {
  const dt = 1 / 60;
  while (clock < until - 1e-6) {
    let t = 0, k = 0;
    while (k < script.length - 1 && clock >= t + script[k][0] - 1e-6) t += script[k++][0];
    const [, held = '', turn = {}] = script[k] || [0];
    for (const code in keys) keys[code] = false;
    for (const code of held.split(' ')) if (code) keys[code] = true;
    if (turn.pitch !== undefined) { if (state === 'skydive') ctl.pitch += (turn.pitch - ctl.pitch) * .08; else walker.pitch += (turn.pitch - walker.pitch) * .08; }
    if (turn.yaw) { if (state === 'skydive') ctl.yaw += turn.yaw * dt; else walker.yaw += turn.yaw * dt; }
    if (open !== undefined && clock >= open - 1e-6 && ctl.phase === 'freefall') ctl.deployParachute();
    // (with the keys the script says to pull both loops by the height)
    if (turn.flare && ctl.active && ctl.agl < turn.flare) keys.KeyS = true;
    const t0 = performance.now(); step(dt); each?.(performance.now() - t0);
  }
}
window.play = async ({ start = {}, script = [[1, '']], open, times = [1], shot = {}, views = [{ eye: true }], label = true, down = false }) => {
  external = !views[0].eye; shape = [(shot.w || 480) * 4, (shot.h || 300) * 4]; begin(start); bad.length = 0;
  // (once through, to know when the feet touch)
  if (down) { while (state === 'skydive' && clock < 240) run(script, clock + 1 / 60, open); const at = clock; times = times.map((t) => t + at); begin(start); }
  const png = [], labels = [];
  for (const t of times) {
    run(script, t, open);
    for (const view of views) {
      if (!view.eye !== external) { external = !view.eye; ctl.rig.root.userData.external = external; if (state === 'skydive') ctl.syncRig(0); dress(0); }
      // (the body gives way to where the eye is turned)
      if (view.look && state === 'skydive') { ctl.quat.copy(aimed(view.look)); ctl.syncRig(0); dress(0); }
      png.push(await draw({ light: start.light || 'clear', ...shot, view, exposure: shot.exposure || 1 }));
      labels.push(label ? `${clock.toFixed(2)}s${ctl.active && ctl.pull >= 0 ? ` p${ctl.pull.toFixed(2)}` : ''}${ctl.active ? ` ${ctl.agl.toFixed(0)}m ${ctl.airspeed.toFixed(0)}m/s` : ''}` : '');
    }
  }
  return { png, bad: [...new Set(bad)], labels, log: [...log] };
};
const aimed = ([pitch, yaw = 0]) => level.setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ')).premultiply(ctl.heading);
/** What a frame of it costs the main thread, in each part of a jump. */
window.cost = () => {
  const parts = {}, rig = ctl.rig, own = rig.update, lie = rig.lie; let spent = 0;
  rig.update = (...q) => { const t = performance.now(); own(...q); spent += performance.now() - t; };
  rig.lie = (...q) => { const t = performance.now(); const r = lie(...q); spent += performance.now() - t; return r; };
  for (let pass = 0; pass < 3; pass++) {
    begin({ agl: 420 });
    run([[7, ''], [2, ''], [40, '', { flare: 7 }]], 60, 4, () => {
      const part = state === 'walk' ? (clock > 45 ? 'lying' : 'landed') : ctl.pull < 0 ? 'fall' : ctl.pull < 3.4 ? 'opening' : 'flight';
      if (pass) (parts[part] ||= []).push(spent); spent = 0;
    });
  }
  rig.update = own; rig.lie = lie;
  return Object.fromEntries(Object.entries(parts).map(([k, v]) => { v.sort((p, q) => p - q); return [k, { frames: v.length, middle: +v[v.length >> 1].toFixed(3), mean: +(v.reduce((p, q) => p + q, 0) / v.length).toFixed(3), p95: +v[Math.floor(v.length * .95)].toFixed(3) }]; }));
};
/** What it costs the graphics card, beside an older version of the same from `folder` (a copy of its src). */
window.gpu = async (folder) => {
  // (its materials ask its own registry for their shaders)
  (await import(`${folder}/webgpu/registry.js`)).registerWebGPUPort('skydive-rig', (await import(`${folder}/webgpu/world/materials/skydive-rig-wgsl.js`)).portSkydiveRig);
  const { SkydiveController: Older } = await import(`${folder}/skydive.js`), old = new Older(dom, scene, {}), V3 = V, views = { ahead: null, up: [1.3, 0], outside: { from: [3.4, 1.2, -5.2], at: [0, 3.2, 0], fov: 60 } }, out = {};
  shape = [2560, 1440]; external = false; ctl.rig.root.userData.external = false; begin({ agl: 1500, speed: 54 });
  old.enter(planet, new V3(0, R + 1501.7, 0), new V3(0, -.25, -1).normalize(), new V3(0, 5, -6)); old.lightingFrame = lightingFrame;
  run([[9, '']], 7, 1, () => { if (clock >= 1 && old.phase === 'freefall') old.deployParachute(); old.update(1 / 60); });
  // (half floats, as in the game: whole ones take longer to write than the cloth to shade)
  const T = new RenderTarget(2560, 1440, { type: HalfFloatType, depthTexture: new DepthTexture(2560, 1440, FloatType) }), queue = renderer.backend.device.queue;
  camera.aspect = 16 / 9; camera.near = .02; ground.visible = false;
  const frame = () => { renderer.setRenderTarget(T); renderer.clear(); world.beginFrame(scene, camera); world.draw(scene, camera, T, 'opaque'); world.draw(scene, camera, T, 'transparent'); };
  for (const [name, view] of Object.entries(views)) {
    camera.position.set(0, 0, 0); camera.quaternion.copy(nav.quat); camera.fov = 62;
    if (Array.isArray(view)) camera.quaternion.copy(ctl.heading).multiply(level.setFromEuler(new THREE.Euler(view[0], view[1], 0, 'YXZ')));
    else if (view) { camera.position.fromArray(view.from).applyQuaternion(ctl.heading); camera.lookAt(a.fromArray(view.at).applyQuaternion(ctl.heading)); camera.fov = view.fov; }
    camera.updateProjectionMatrix(); scene.updateMatrixWorld(true);
    const took = { none: [], old: [], now: [] };
    for (let pass = 0; pass < 26; pass++) for (const who of pass % 2 ? ['none', 'old', 'now'] : ['now', 'old', 'none']) {
      ctl.rig.root.visible = ctl.rig.canopy.visible = who === 'now'; old.rig.root.visible = old.rig.canopy.visible = who === 'old';
      frame(); await queue.onSubmittedWorkDone();
      const t0 = performance.now(); for (let k = 0; k < 12; k++) frame(); await queue.onSubmittedWorkDone(); if (pass > 1) took[who].push((performance.now() - t0) / 12);
    }
    // (how much of the picture each covers)
    const seen = {};
    for (const who of ['none', 'old', 'now']) {
      ctl.rig.root.visible = ctl.rig.canopy.visible = who === 'now'; old.rig.root.visible = old.rig.canopy.visible = who === 'old'; frame();
      const px = await renderer.readRenderTargetPixelsAsync(T, 0, 0, 2560, 1440); let n = 0; for (let i = 0; i < px.length; i += 4) n += px[i] + px[i + 1] + px[i + 2] > 0; seen[who] = +(n * 4 / px.length).toFixed(3);
    }
    out[name + ' covers'] = seen;
    out[name] = Object.fromEntries(Object.entries(took).map(([k, v]) => { v.sort((p, q) => p - q); return [k, [+v[0].toFixed(3), +v[v.length >> 2].toFixed(3)]]; }));
  }
  // and what each part of it has in that, looking up
  camera.position.set(0, 0, 0); camera.fov = 62; camera.quaternion.copy(ctl.heading).multiply(level.setFromEuler(new THREE.Euler(1.3, 0, 0, 'YXZ'))); camera.updateProjectionMatrix(); scene.updateMatrixWorld(true);
  old.rig.root.visible = false; ctl.rig.root.visible = ctl.rig.canopy.visible = true;
  const kids = [...ctl.rig.canopy.children, ...ctl.rig.root.children.filter((o) => o !== ctl.rig.canopy)], shown = kids.map((o) => o.visible), least = kids.map(() => 1e9); let whole = 1e9;
  for (let pass = 0; pass < 16; pass++) for (let i = -1; i < kids.length; i++) {
    if (i >= 0 && !shown[i]) continue; if (i >= 0) kids[i].visible = false;
    await queue.onSubmittedWorkDone(); const t0 = performance.now(); for (let k = 0; k < 12; k++) frame(); await queue.onSubmittedWorkDone(); const took = (performance.now() - t0) / 12;
    if (i < 0) whole = Math.min(whole, took); else { least[i] = Math.min(least[i], took); kids[i].visible = true; }
  }
  out.parts = Object.fromEntries(kids.map((o, i) => [`${i} ${o.name || o.type}`, +(whole - least[i]).toFixed(3)]).filter((v) => Math.abs(v[1]) > .02 && v[1] > -1e6));
  return out;
};
window.lab = { ctl, body, walker, scene, camera, begin, run, draw, THREE };
window.ready = true;
