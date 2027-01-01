// The explorer by itself: the game's own walker, body, materials and world
// renderer over a made-up piece of ground, without the rest of the game.
import * as THREE from 'three';
import { WebGPURenderer, PMREMGenerator, RenderTarget, DepthTexture, FloatType, HalfFloatType } from 'three/webgpu';
import '/src/webgpu/world/index.js';
import { WgslWorldRenderer } from '/src/webgpu/world/wgsl-mesh.js';
import { portStandardMaterial } from '/src/webgpu/world/standard-wgsl.js';
import { WalkControls, keys } from '/src/controls.js';
import { Rising, TIMES as RISING } from '/src/station/habitat/rising.js';
import { PACE, movementIntent } from '/src/locomotion.js';
import { createSkydiveRig } from '/src/skydive-rig.js';
import { Motion } from '/src/skydive/motion.js';
import { SKYDIVE_RIG_LAYER } from '/src/render-layers.js';
import { SURFACE_WEAPONS } from '/src/surface-weapons.js';

const { FirstPersonBody } = await import('/src/surface/explorer/body.js');
const { ShipView } = await import('/src/ship-view.js'), { SEAT_PHASE, SEAT_SLIDE, seatRiseAt, seatSlideAt, seatTurnAt } = await import('/src/seat-move.js');
const { loadShipModel, assembleShip } = await import('/src/halcyon/ship/model.js'), { shipAmbient } = await import('/src/halcyon/ship/surfaces.js'), { HALCYON } = await import('/src/halcyon/ship/ships/halcyon.js');
const { CUFF, DEVICE } = await import('/src/surface/explorer/rig.js');
const { woodCharts } = await import('/src/vegetation/understorey-light.js');

const renderer = new WebGPURenderer({ antialias: false, reversedDepthBuffer: true, alpha: false });
console.log('init'); await renderer.init(); console.log('renderer');
const bad = [];
renderer.backend.device.addEventListener('uncapturederror', (e) => bad.push(e.error.message));
const world = new WgslWorldRenderer(renderer);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, .03, 400);
scene.add(camera);

// Light ------------------------------------------------------------------
// [sun colour x intensity, sun elevation, sky zenith, horizon, ground, exposure]
const LIGHTS = {
  clear: { sun: [3.4, 3.1, 2.7], up: 38, zenith: [.16, .30, .62], horizon: [.72, .80, .92], ground: [.20, .19, .15], exposure: .92 },
  low: { sun: [3.4, 2.2, 1.25], up: 11, zenith: [.13, .20, .38], horizon: [.95, .66, .44], ground: [.13, .11, .09], exposure: 1.1 },
  overcast: { sun: [.22, .22, .22], up: 55, zenith: [.62, .66, .72], horizon: [.42, .46, .50], ground: [.17, .17, .15], exposure: 1.0 },
  wood: { sun: [3.2, 3.0, 2.6], up: 48, zenith: [.10, .16, .07], horizon: [.06, .09, .05], ground: [.05, .05, .03], exposure: 2.2, sky: [.127, .184, .302], rim: [.085, .106, .124], solar: [.056, .065, .074], under: [.12, .14, .07] },
  // as the game has it on a green world (openSky, shapeDaylightFill): the sky's share for what stands in it is small beside the sun
  noon: { sun: [4.4, 4.15, 3.75], up: 40, zenith: [.030, .058, .125], horizon: [.10, .125, .155], ground: [.10, .11, .065], exposure: 1.05, sky: [.127, .184, .302], rim: [.085, .106, .124], solar: [.056, .065, .074], under: [.28, .30, .18] },
  eve: { sun: [3.9, 2.5, 1.25], up: 8, zenith: [.018, .026, .042], horizon: [.13, .105, .075], ground: [.045, .04, .025], exposure: 2.0, sky: [.070, .095, .143], rim: [.159, .146, .112], solar: [.129, .108, .072], under: [.10, .085, .05] },
  cloudy: { sun: [.35, .35, .34], up: 40, zenith: [.26, .28, .30], horizon: [.20, .22, .24], ground: [.09, .10, .06], exposure: 1.5, sky: [.86, .90, .95], rim: [.05, .05, .05], solar: [.05, .05, .05], under: [.20, .22, .13] },
  night: { sun: [.05, .07, .11], up: 42, zenith: [.008, .012, .024], horizon: [.016, .022, .036], ground: [.005, .006, .008], exposure: 9, sky: [.010, .014, .026], rim: [.004, .005, .008], solar: [.001, .001, .002], under: [.006, .007, .008] },
};
const pmrem = new PMREMGenerator(renderer);
const skies = new Map();
let azimuth = 0.9;
function sunDirection(light) {
  const e = light.up * Math.PI / 180;
  return new THREE.Vector3(Math.cos(e) * Math.sin(azimuth), Math.sin(e), -Math.cos(e) * Math.cos(azimuth));
}
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function skyAt(name, d) {
  const L = LIGHTS[name], sun = sunDirection(L), out = [0, 0, 0];
  const k = Math.pow(1 - Math.max(0, d.y), 3.2), below = smooth(.01, -.05, d.y);
  // a tree line, some cloud: something with edges for a visor to show
  const az = Math.atan2(d.x, -d.z);
  const trees = .075 + .03 * Math.sin(az * 9) + .02 * Math.sin(az * 23 + 1) + .012 * Math.sin(az * 61);
  const wood = name === 'wood' ? .55 : 1;
  const tree = smooth(trees * (name === 'wood' ? 6 : 1) + .012, trees * (name === 'wood' ? 6 : 1) - .012, d.y) * (1 - below);
  const billow = Math.sin(d.x * 5 / (d.y + .35) + 2) * Math.sin(d.z * 4 / (d.y + .35)) + .5 * Math.sin(d.x * 13 / (d.y + .3) + d.z * 9);
  const cloud = name === 'clear' || name === 'low' ? smooth(.45, 1.1, billow) * smooth(.03, .25, d.y) * .55 : 0;
  const halo = Math.pow(Math.max(0, d.dot(sun)), 60) * .5 + Math.pow(Math.max(0, d.dot(sun)), 6) * .12;
  for (let c = 0; c < 3; c++) {
    let v = L.zenith[c] * (1 - k) + L.horizon[c] * k;
    v += (L.horizon[c] * 1.25 - v) * cloud + halo * L.sun[c] * .5;
    v += (L.ground[c] * .5 * wood * [.75, 1, .55][c] - v) * tree;
    v += (L.ground[c] - v) * below;
    out[c] = v;
  }
  return out;
}
async function sky(name) {
  const kept = name + azimuth;
  if (skies.has(kept)) return skies.get(kept);
  const w = 1024, h = 512, data = new Float32Array(w * h * 4), d = new THREE.Vector3();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const phi = ((x + .5) / w - .5) * 2 * Math.PI, th = ((y + .5) / h - .5) * Math.PI;
    d.set(Math.cos(th) * Math.cos(phi), Math.sin(th), Math.cos(th) * Math.sin(phi));
    data.set([...skyAt(name, d), 1], (y * w + x) * 4);
  }
  const map = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
  map.mapping = THREE.EquirectangularReflectionMapping;
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  const env = pmrem.fromEquirectangular(map).texture;
  skies.set(kept, env);
  return env;
}
const sun = new THREE.DirectionalLight(0xffffff, 1);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -1.7, right: 1.7, top: 1.7, bottom: -1.7, near: 1, far: 30 });
sun.shadow.bias = -.00012;
sun.shadow.normalBias = .006;
sun.shadow.radius = 2;
scene.add(sun, sun.target);
const hemi = new THREE.HemisphereLight(0xffffff, 0x404040, 0);
scene.add(hemi);

// Ground -----------------------------------------------------------------
// Half-metre squares, so that a foot that slides is seen to.
const tile = document.createElement('canvas');
tile.width = tile.height = 512;
{
  const x = tile.getContext('2d');
  x.fillStyle = '#6d6a60'; x.fillRect(0, 0, 512, 512);
  let s = 77; const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 9000; i++) { x.fillStyle = `rgba(${r() < .5 ? '40,38,32' : '150,146,134'},${.05 + .2 * r()})`; x.fillRect(r() * 512, r() * 512, 1 + 3 * r(), 1 + 3 * r()); }
  x.strokeStyle = '#3c3a35'; x.lineWidth = 5; x.strokeRect(0, 0, 512, 512);
}
const tileMap = new THREE.CanvasTexture(tile);
tileMap.wrapS = tileMap.wrapT = THREE.RepeatWrapping; tileMap.colorSpace = THREE.SRGBColorSpace; tileMap.anisotropy = 8; tileMap.generateMipmaps = true; tileMap.minFilter = THREE.LinearMipmapLinearFilter;
const groundMaterial = new THREE.MeshStandardMaterial({ map: tileMap, roughness: .95, metalness: 0 });
portStandardMaterial(groundMaterial, true);
const ground = new THREE.Mesh(new THREE.BufferGeometry(), groundMaterial);
ground.receiveShadow = true; ground.frustumCulled = false;
scene.add(ground);
const waterMaterial = new THREE.MeshStandardMaterial({ color: 0x18414a, roughness: .16, metalness: 0, transparent: true, opacity: .42, depthWrite: false, side: THREE.DoubleSide });
portStandardMaterial(waterMaterial, true);
const water = new THREE.Mesh(new THREE.PlaneGeometry(60, 60, 1, 1).rotateX(-Math.PI / 2), waterMaterial);
water.renderOrder = 5; water.visible = false; water.frustumCulled = false;
scene.add(water);
const GROUNDS = {
  flat: () => 0,
  up: (x, z) => Math.max(0, -z - 1) * Math.tan(18 * Math.PI / 180),
  down: (x, z) => -Math.max(0, -z - 1) * Math.tan(18 * Math.PI / 180),
  rough: (x, z) => .08 * Math.sin(x * 2.1 + 1) * Math.cos(z * 1.7) + .05 * Math.sin(z * 4.3 + x),
  // the ship's: a lip to step on to, a slope, and the deck
  ramp: (x, z) => (z > -1.2 ? 0 : .05 + Math.min(5.2, -z - 1.2) * Math.tan(16 * Math.PI / 180)),
  deep: () => -4,
  // a beach that comes up out of the sea ahead
  shore: (x, z) => Math.max(-4, Math.min(1.2, (-z - 9) * .28)),
};
let height = GROUNDS.flat, sea = null;
function layGround(name) {
  height = GROUNDS[name] || GROUNDS.flat;
  const n = 160, size = 40, p = [], uv = [], idx = [], z0 = -34;
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    const x = (i / n - .5) * size, z = z0 + j / n * size;
    p.push(x, height(x, z), z); uv.push(x * 2, z * 2);
    if (i && j) { const a = j * (n + 1) + i; idx.push(a - n - 2, a - 1, a, a - n - 2, a, a - n - 1); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  ground.geometry.dispose(); ground.geometry = g;
}

// Walker -----------------------------------------------------------------
const R = 2e5;
const planet = {
  R, fullMaxFreq: 1, gravity: 9.6, liquid: 'water', seaLevel: -1e4, weatherHours: 0,
  get hasLiquid() { return sea !== null; },
  height: (d) => height(d.x / d.y * R, d.z / d.y * R),
  surfaceRadius(d) { return R + this.height(d); },
  sampleWaterSurface: (p) => ({ wet: sea > height(p.x, p.z), surfaceRadius: R + sea }),
};
const walker = new WalkControls(document.createElement('div'));
const body = new FirstPersonBody({ scene });
await body.ready; console.log('body');
const up = new THREE.Vector3(), east = new THREE.Vector3(), north = new THREE.Vector3(), forward = new THREE.Vector3(), foot = new THREE.Vector3();
// (as main.js does: the head the eye is in has a shadow only)
scene.userData.shadowLayers = new THREE.Layers(); scene.userData.shadowLayers.set(9);
let extra = {}, scene0 = null, jump = null, tool = null;
const tools = {};
const still = new THREE.Quaternion(), nowhere = new THREE.Vector3();
// What the game hands the body when something other than walking has it.
const SCENES = {
  // out of the pilot's chair and into it: extra.up and extra.down are when (ship-view.js moves the eye, as in the game)
  seat(t, dt) {
    ship.int.group.visible = true; ship.ext.group.visible = !!extra.hull; ground.visible = false;
    if (t <= dt * 1.01) { view = seatedView(); for (const p in nav) nav[p].set(0, 0, 0, 1); }
    const { up: rises = 1, down = 1e9 } = extra, { seatY } = HALCYON.dims;
    if (t >= rises && t - dt < rises) view.standUp(nav);
    if (t >= down && t - dt < down) { nav.pos.copy(view.walkEye || nav.pos); view.interact(nav); }
    // (the hull stands still here and the eye is what moves)
    view.tick(dt, { nav, landed: false });
    const eye = nav.pos.clone().sub(view.anchorPos), aboard = view.shipwalk, phase = aboard ? view.seatT < 1 ? view.seatPhase() : 1 : 0;
    if (!aboard) { eye.set(0, HALCYON.dims.eyeY, HALCYON.dims.eyeZ); nav.quat.identity(); }
    const { seat, stick, throttle } = ship.int.cockpit, slide = seatSlideAt(phase), turn = seatTurnAt(phase), rise = seatRiseAt(phase), column = seat.userData.drivingZ + slide * SEAT_SLIDE, near = phase <= SEAT_PHASE.rise;
    seat.position.z = column; if (seat.userData.swivel) seat.userData.swivel.rotation.y = Math.PI * turn;
    walker.posLocal.copy(eye); walker.posLocal.y += R; walker.quat.copy(nav.quat);
    const way = new THREE.Euler().setFromQuaternion(nav.quat, 'YXZ'), up1 = seatY + .018, chair = { pivot: [0, seatY, column], yaw: Math.PI * turn, slide, turn, rise, eye: [eye.z - column, eye.y - seatY], rudder: 0, stick: stick?.quaternion, throttle, floorY: up1, blend: 1 - THREE.MathUtils.smoothstep(rise, .70, 1) };
    const all = { frameQuat: still, frameOrigin: nowhere, forward: null, velocity: null, groundHeight: () => up1, swim: null, crouch: false, slide: false, onGround: true, up: null, pitch: way.x, lookYaw: 0 };
    window.eyes?.push([+t.toFixed(3), +eye.x.toFixed(4), +eye.y.toFixed(4), +eye.z.toFixed(4), +way.x.toFixed(4), +way.y.toFixed(4), +phase.toFixed(3)]);
    if (aboard && view.seatT >= 1) return { ...all, state: 'shipwalk', localPos: [eye.x, up1, eye.z], velocity: view.walkVelocity, eyeHeight: eye.y - up1, yaw: way.y };
    return { ...all, state: aboard ? 'shipwalk' : 'seated', localPos: rise <= .001 ? [0, up1, column] : [eye.x, up1, eye.z], eyeHeight: Math.max(1.15, eye.y - up1), yaw: near ? chair.yaw : way.y, seatPose: chair };
  },
  // falling, opening at three seconds, a turn from eight to ten (all of a jump is in skydive-lab.mjs)
  dive(t, dt) {
    if (!jump) { jump = createSkydiveRig(); jump.lights.visible = false; jump.motion = new Motion(); scene.add(jump.root); }
    if (t <= dt * 1.01) { jump.motion.reset(54); jump.motion.time = 6; }
    const m = jump.motion, pull = t - 3 > 0 ? t - 3 : -1, tilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(m.hung ? m.pitch : 0, 0, -(m.hung ? m.roll : m.bank)));
    m.update(dt, { pull, side: t > 8 && t < 10 ? -1 : 0, agl: 900 });
    jump.root.userData.external = extra.external !== false;
    jump.update({ planet: { frameOrientation: still }, heading: still, body: tilt, hang: m, posLocal: new THREE.Vector3(0, 1, 0), velocity: new THREE.Vector3(m.aside, -m.down, -m.ahead), offset: new THREE.Vector3(0, 3, 0),
      jump: { tuck: 0, slow: 0, lean: 0, brace: 0, buffet: m.buffet }, pull, time: t, agl: 900, brakeLeft: m.brakeLeft, brakeRight: m.brakeRight, gust: m.gust, tips: m.tips, shock: m.shock }, dt, 1.6);
    return { state: 'skydive', armLayer: SKYDIVE_RIG_LAYER, pitch: extra.pitch || 0, lookYaw: 0, frameQuat: jump.root.quaternion, frameOrigin: jump.root.position, localPos: [0, -PACE.eye, 0], forward: null, velocity: null, groundHeight: null, dive: jump.jumper };
  },
  // aboard and in the hangar: the same pace, in a frame that is carried along
  deck(t, dt) {
    if (t <= dt * 1.01 || !deck) deck = { p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 2.1, 0)), o: new THREE.Vector3(0, 0, 0) };
    const { forward: f, side, scale } = movementIntent(keys), sin = Math.sin(walker.yaw), cos = Math.cos(walker.yaw), k = 1 - Math.exp(-PACE.response * dt);
    // (the game's yaw is about the up axis, the walker's round it the other way)
    const yaw = -walker.yaw, fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    deck.v.x += ((fx * f - fz * side) * scale - deck.v.x) * k; deck.v.z += ((fz * f + fx * side) * scale - deck.v.z) * k;
    deck.p.addScaledVector(deck.v, dt);
    walker.posLocal.copy(deck.p).applyQuaternion(deck.q).add(deck.o); walker.posLocal.y = R + PACE.eye; foot.set(walker.posLocal.x, 0, walker.posLocal.z); walker.vR = 0;
    walker.quat.copy(deck.q).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(walker.pitch, yaw, 0, 'YXZ')));
    return { state: 'shipwalk', frameQuat: deck.q, frameOrigin: deck.o, localPos: deck.p, velocity: deck.v, eyeHeight: PACE.eye, yaw, forward: null, up: null, pitch: walker.pitch, onGround: true, swim: null, crouch: false, slide: false, groundHeight: () => 0, ...(extra.deck || {}) };
  },
  // a tool in hand: extra.tool is which of the six, extra.input what is done with it
  tool(t, dt) {
    const k = extra.tool || 0;
    if (!tools[k]) {
      const def = SURFACE_WEAPONS[k], rig = new THREE.Group(), view = new THREE.PerspectiveCamera(def.viewFov, 16 / 9, .01, 50);
      camera.add(view);
      const vm = def.create({ camera, viewCamera: view, material: () => null, emit() {}, shot: (e, d) => e.clone().addScaledVector(d, 50), tracer() {}, shell() {}, recoil() {} });
      vm.root.traverse((o) => { o.layers.set(7); for (const m of [o.material].flat()) if (m?.isMeshStandardMaterial && !m.userData.wgslWorld) portStandardMaterial(m, true); });
      rig.add(vm.root); scene.add(rig); tools[k] = { vm, rig, fov: def.viewFov };
    }
    const { vm, rig } = tools[k];
    if (t <= dt * 1.01) { vm.reset?.(); vm.draw(); }
    eyeCamera(); rig.position.copy(camera.position); rig.quaternion.copy(camera.quaternion); rig.visible = extra.external === false; rig.updateMatrixWorld(true);
    vm.update(dt, { grounded: true, ...(extra.input || {}) }); tool = tools[k];
    return { held: vm.root, pitch: extra.pitch || 0 };
  },
  // out of bed, from the back to the edge at extra.up and on to the feet at extra.off: the floor below the edge is the middle of the page
  bed(t) {
    if (!bed) { bed = { rising: new Rising(), at: new THREE.Mesh(new THREE.BoxGeometry(2.05, .65, 1.05), groundMaterial) }; bed.at.position.set(.06, .325, .525); scene.add(bed.at); }
    bed.at.visible = true; ground.visible = true; const { rising } = bed, { up: rises = 1, off: leaves = 1e9 } = extra, up = THREE.MathUtils.clamp((t - rises) / RISING.up, 0, 1), off = THREE.MathUtils.clamp((t - leaves) / RISING.off, 0, 1), gaze = new THREE.Quaternion();
    rising.look(up, gaze); if (extra.look) gaze.setFromEuler(new THREE.Euler(extra.look[1], extra.look[0], 0, 'YXZ')); rising.lay({ up, off, gaze, breath: Math.sin(t * 1.45) });
    walker.posLocal.copy(rising.eye); walker.posLocal.y += R; walker.quat.copy(gaze);
    return { state: 'walk', frameQuat: still, frameOrigin: nowhere, frameSpace: 'mount', localPos: [0, 0, 0], mount: { pose: rising.pose, grip: [0, 0] }, head: { eye: rising.eye, turn: gaze }, forward: null, velocity: null, groundHeight: null, swim: null, up: null };
  },
  // at the ship's controls
  pilot(t) {
    ship.int.group.visible = true; ship.ext.group.visible = extra.external !== false && !extra.bare; ground.visible = false;
    const { cockpit } = ship.int, z = cockpit?.seat?.userData?.drivingZ ?? HALCYON.dims.seatZ, y = HALCYON.dims.seatY;
    if (extra.stick) cockpit.stick.rotation.set(extra.stick[1] * .22, 0, -extra.stick[0] * .22);
    return { state: 'seated', frameQuat: still, frameOrigin: nowhere, localPos: [0, y + .018, z], yaw: 0, lookYaw: 0, pitch: extra.look || 0, forward: null, velocity: null, groundHeight: null, swim: null,
      seatPose: { pivot: [0, y, z], yaw: 0, slide: 0, turn: 0, rudder: 0, stick: cockpit?.stick?.quaternion, throttle: cockpit?.throttle, floorY: y + .018, blend: 1 } };
  },
  switch: (t) => ({ reach: { x: body._localPos.x + .16, z: body._localPos.z - .52, age: t - 1 } }),
  throw: (t) => ({ release: t < 1 ? 0 : Math.max(0, 1 - Math.abs(t - 1.25) / .25) }),
};
let clock = 0, deck = null, ship = null, view = null, bed = null;
const nav = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), vel: new THREE.Vector3() }, lens = new THREE.PerspectiveCamera(); lens.domElement = document.createElement('div');
function seatedView() {
  const v = new ShipView({ def: HALCYON, int: ship.int, ext: ship.ext, group: new THREE.Group(), interactables: [], lockerOpen: {}, parkAmt: 0 }, lens);
  v.captureShipLocalCamera = (p, q) => { if (v.walkEye) { p.copy(v.walkEye); q.copy(nav.quat); } else { p.set(0, HALCYON.dims.eyeY, HALCYON.dims.eyeZ); q.identity(); } return { p, q }; };
  v.viewMode = 'cockpit'; const tick = v.tick.bind(v); v.tick = (dt, c) => { tick(dt, c); v.walkEye = v.shipwalk ? nav.pos.clone().sub(v.anchorPos) : null; };
  return v;
}
function step(dt) {
  walker.update(dt);
  clock += dt;
  up.copy(walker.posLocal).normalize();
  walker.frame(up, east, north);
  forward.copy(north).multiplyScalar(Math.cos(walker.yaw)).addScaledVector(east, Math.sin(walker.yaw));
  foot.copy(walker.posLocal).addScaledVector(up, -walker.eyeHeight); foot.y -= R;
  body.update(dt, {
    state: 'walk', external: true, held: null, release: 0, reach: null,
    swim: walker.swimBlend > 1e-3 ? { blend: walker.swimBlend, phase: walker.swimPhase, move: walker.swimMove, ahead: walker.swimAhead, sprint: walker.swimSprint, surface: walker.eyeHeight + (R + (sea ?? 0)) - walker.posLocal.length() } : null,
    groundHeight: (x, z) => { const c = body._localPos, q = new THREE.Vector3(x - c.x, 0, z - c.z).applyQuaternion(body.root.quaternion); return c.y + height(foot.x + q.x, foot.z + q.z) - foot.y; },
    renderPos: foot, up, forward, pitch: walker.pitch, eyeHeight: walker.eyeHeight, velocity: walker.hSpeed, vy: walker.vR,
    onGround: walker.grounded, crouch: walker.crouching, slide: walker.sliding, slideDir: walker.sliding ? walker.slideDir : null,
    sprint: walker.running, water: sea === null ? 0 : Math.max(0, sea - foot.y), ...extra, ...scene0?.(clock, dt), ...(raised ? { wrist: asked(clock) } : {}),
  });
  if (raised) body.wrist.lit = smooth(.55, .95, body.wrist.amount) * (raised.lit ?? 1);
}
// The projector: { open: [[from, to]], touch: [[time, x, y]], press: [[from, to]] },
// x and y in metres over the picture, as it stands before the eyes.
let raised = null;
const within = (spans, t) => (spans || []).some(([a, b]) => t >= a && t < (b ?? 1e9));
const REACHED = .80, spot2 = new THREE.Vector3();   // a point is touched this far along the line of sight to it
const spot = new THREE.Vector3(), picture = new THREE.Matrix4();
function asked(t) {
  const { touch = [], press = [] } = raised, open = within(raised.open, t);
  let to = null;
  if (touch.length && t >= touch[0][0] && t <= touch[touch.length - 1][0]) {
    let k = 0; while (k < touch.length - 2 && t > touch[k + 1][0]) k++;
    const [a, x0, y0] = touch[k], [b, x1, y1] = touch[Math.min(k + 1, touch.length - 1)], u = b > a ? smooth(a, b, t) : 0;
    to = spot.set(x0 + (x1 - x0) * u, y0 + (y1 - y0) * u, 0).applyMatrix4(picture.multiplyMatrices(body.wrist.frame, body.wrist.picture)); eyeCamera(); to.lerp(spot2.setFromMatrixPosition(camera.matrixWorld), 1 - REACHED);
  }
  let down = 0; for (const [a, b] of press) down = Math.max(down, smooth(a, a + .07, t) * (1 - smooth(b - .10, b, t)));
  return { open, touch: to, press: down };
}
// What stands for the picture: its room, a globe, and the axes of the frame.
const ghost = new THREE.Group(), axes = new THREE.Group();
ghost.matrixAutoUpdate = axes.matrixAutoUpdate = false; ghost.visible = axes.visible = false; scene.add(ghost, axes);
{
  const stuff = (color, k = 1) => { const m = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: color, emissiveIntensity: k, transparent: true, opacity: k < 1 ? .30 : 1, depthWrite: k >= 1 }); portStandardMaterial(m, true); return m; };
  const edge = stuff(0x46d8e8);
  for (const [w, h, x, y] of [[.62, .0012, 0, .122], [.62, .0012, 0, -.124], [.62, .0012, 0, -.162], [.0012, .22, .125, 0], [.0012, .22, -.125, 0]]) { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, .0012), edge); m.position.set(x, y, 0); ghost.add(m); }
  ghost.add(new THREE.Mesh(new THREE.SphereGeometry(.090, 48, 32), stuff(0x2a7f92, .5)));
  [[0xff3020, .04, 0, 0], [0x30e040, 0, .04, 0], [0x3060ff, 0, 0, .04]].forEach(([c, x, y, z]) => { const m = new THREE.Mesh(new THREE.BoxGeometry(x + .0012, y + .0012, z + .0012), stuff(c)); m.position.set(x / 2, y / 2, z / 2); axes.add(m); });
}
function showGhost(mode) {
  const on = !!raised && !!mode && body.wrist.amount > .6;
  ghost.visible = on && mode !== 'axes'; axes.visible = on && mode !== 'picture';
  ghost.matrix.multiplyMatrices(body.wrist.frame, body.wrist.picture); axes.matrix.copy(body.wrist.frame);
  ghost.matrixWorldNeedsUpdate = axes.matrixWorldNeedsUpdate = true;
}
// The script is a list of [seconds, 'KeyW ShiftLeft', { yaw rate, pitch }].
function begin({ ground: place = 'flat', water: level = null, at = [0, 0], heading = 0, pitch = 0, more = {}, scene: play = null, wrist = null } = {}) {
  raised = wrist;
  scene0 = SCENES[play] || null; ground.visible = true; if (ship) ship.int.group.visible = ship.ext.group.visible = false; if (bed) bed.at.visible = false; if (jump) jump.root.visible = false; for (const k in tools) tools[k].rig.visible = false; tool = null; camera.layers.set(0);
  sea = level; extra = more; layGround(place);
  water.visible = level !== null; water.position.y = level ?? 0;
  for (const k in keys) keys[k] = false;
  const h = Math.max(height(...at), level === null ? -1e9 : level - 1.5);
  walker.enter(planet, new THREE.Vector3(at[0], R + h + PACE.eye, at[1]), new THREE.Vector3(Math.sin(heading), Math.sin(pitch), -Math.cos(heading)));
  walker.grounded = level === null;
  body.reset(); clock = 0;
}
function run(script, until, each) {
  const dt = 1 / 60;
  let edge = 0, k = 0;
  while (clock < until - 1e-6) {
    let t = 0; k = 0;
    while (k < script.length - 1 && clock >= t + script[k][0] - 1e-6) t += script[k++][0];
    const [, held = '', turn = {}] = script[k] || [0];
    for (const code in keys) keys[code] = false;
    for (const code of held.split(' ')) if (code) keys[code] = true;
    walker.yaw += (turn.yaw || 0) * dt;
    if (turn.pitch !== undefined) walker.pitch = turn.pitch;
    step(dt); each?.(clock);
  }
}

// Picture ----------------------------------------------------------------
const canvas = document.createElement('canvas'), cx = canvas.getContext('2d');
// The player's own eyes, as main.js has them.
function eyeCamera(fov = 62, near = .12, pitch = 0, yaw = 0) {
  camera.position.copy(walker.posLocal); camera.position.y -= R; camera.quaternion.copy(walker.quat); camera.fov = fov; camera.near = near;
  if (scene0 === SCENES.dive) { camera.layers.enable(SKYDIVE_RIG_LAYER); camera.position.copy(jump.root.position); camera.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), pitch); return; }
  if (scene0 === SCENES.pilot) { camera.position.set(0, HALCYON.dims.eyeY, HALCYON.dims.eyeZ); camera.quaternion.setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ')); return; }
  if (scene0 === SCENES.tool) { camera.layers.enable(7); if (tool) { camera.fov = tool.fov; camera.near = .01; } }
  const weight = body.wMove * (1 - body.wSlide) * (1 - body.wAir);
  camera.position.addScaledVector(new THREE.Vector3(0, 1, 0).applyQuaternion(body.root.quaternion), .013 * weight * body.rise); camera.rotateZ(.003 * weight * body.sway);
  camera.updateMatrixWorld(true);
}
let target;
const NO_SKY = [0, 0, 0], curve = (v) => { const a = v * (2.51 * v + .03) / (v * (2.43 * v + .59) + .14); return Math.pow(Math.min(1, Math.max(0, a)), 1 / 2.2); };
hemi.layers.enableAll(); sun.layers.enableAll();
async function draw({ sunAt = .9, outdoors = false, light = 'clear', wall = null, w = 640, h = 640, ss = 2, view = {}, exposure = 1, ghost: mode = null }) {
  azimuth = sunAt;
  const L = LIGHTS[light], env = await sky(light), W = w * ss, H = h * ss;
  if (!target || target.width !== W || target.height !== H) { target?.dispose(); target = new RenderTarget(W, H, { type: FloatType, depthTexture: new DepthTexture(W, H, FloatType) }); }
  const base = body.root.position;
  const aboard = scene0 === SCENES.pilot || scene0 === SCENES.seat;
  body.light.flightDeck = aboard ? 1 : 0;
  if (aboard) {
    shipAmbient.uShipSunDirWorld.value.copy(sunDirection(L)); shipAmbient.uShipSunColor.value.setRGB(...L.sun);
    shipAmbient.uShipWinSky.value.setRGB(...[0, 1, 2].map((c) => (L.zenith[c] + L.horizon[c]) * .5)); shipAmbient.uShipHemiSky.value.setRGB(...L.zenith); shipAmbient.uShipHemiGround.value.setRGB(...L.ground);
    for (const o of ship.lit) if ('envMapIntensity' in o) { o.envMap = env; o.envMapIntensity = .5; }
  }
  sun.color.setRGB(...L.sun); sun.intensity = aboard && !body._external ? 0 : 1;
  sun.target.position.copy(base).add(new THREE.Vector3(0, .9, 0));
  sun.position.copy(sun.target.position).addScaledVector(sunDirection(L), 12);
  groundMaterial.envMap = waterMaterial.envMap = env;
  body.setLighting({ envMap: env, envMapIntensity: 1 });
  // the page is a studio: its light is all in the picture round it, as in a room
  body.light.room.value = outdoors ? 0 : 1;
  hemi.intensity = outdoors ? 1 : 0;
  // no trees stand over the page, but in the light of a wood
  woodCharts.world.uWoodStand.value.w = light === 'wood' ? .85 : 0;
  hemi.position.set(0, 1, 0);
  hemi.skyMoments ??= { horizon: new THREE.Color(), solar: new THREE.Color(), axis: new THREE.Vector3() };
  hemi.skyMoments.active = !!L.sky && outdoors;
  if (hemi.skyMoments.active) {
    hemi.skyMoments.horizon.setRGB(...L.rim); hemi.skyMoments.solar.setRGB(...L.solar); hemi.skyMoments.axis.copy(sunDirection(L)).setY(0);
    hemi.color.setRGB(...L.sky); hemi.groundColor.setRGB(...L.under); groundMaterial.envMap = waterMaterial.envMap = null; body.light.land.value.setRGB(...L.ground);
  } else hemi.color.setRGB(...[0, 1, 2].map((c) => (L.zenith[c] * .5 + L.horizon[c] * .5) * Math.PI)); if (!hemi.skyMoments.active) hemi.groundColor.setRGB(...[0, 1, 2].map((c) => (L.ground[c] * .8 + L.horizon[c] * .1) * Math.PI));
  camera.aspect = W / H; camera.fov = view.fov || 34; camera.near = .03;
  if (view.hand !== undefined) {
    // near a glove: from and to in centimetres, in the axes it is made in
    const i = view.hand, k = i ? 1 : -1, mesh = body.hands.gloves[i]; mesh.updateMatrixWorld(true);
    const { from = [-8, 34, 6], to = [-1, 0, -7], up = [0, 0, -1] } = view, there = (v, w) => new THREE.Vector3(v[0] * k, v[1], v[2]).multiplyScalar(w ? .01 : 1).applyMatrix4(w ? mesh.matrixWorld : new THREE.Matrix4().extractRotation(mesh.matrixWorld));
    camera.position.copy(there(from, true)); camera.up.copy(there(up)); camera.lookAt(there(to, true)); camera.up.set(0, 1, 0);
  } else if (view.device) {
    // near the projector: from and to in centimetres, in its own axes
    const m = body.rig.bones[CUFF].matrixWorld.clone().multiply(new THREE.Matrix4().compose(DEVICE.at, DEVICE.turn, new THREE.Vector3(1, 1, 1)));
    const { from = [-3, -6, 38], to = [0, 0, 7] } = view, there = (v) => new THREE.Vector3(...v).multiplyScalar(.01).applyMatrix4(m);
    camera.position.copy(there(from)); camera.up.setFromMatrixColumn(m, 1); camera.lookAt(there(to)); camera.up.set(0, 1, 0);
  } else if (view.eye) {
    eyeCamera(view.fov, view.near, view.pitch, view.yaw);
  } else {
    // round the body: 0 is ahead of it, a quarter turn is its left side
    const { side = 0, distance = 3.5, height: at = .95, rise = 0, across = 0 } = view;
    const a = -(body.facing ?? 0) , s = side;
    const ahead = new THREE.Vector3(Math.sin(a), 0, -Math.cos(a)), right = new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
    const aim = base.clone().add(new THREE.Vector3(0, at, 0)).addScaledVector(ahead, -.12 + (view.ahead || 0)).addScaledVector(right, across);
    camera.position.copy(aim).addScaledVector(ahead, distance * Math.cos(s)).addScaledVector(right, -distance * Math.sin(s));
    camera.position.y += rise; camera.lookAt(aim);
  }
  showGhost(mode);
  // the arms by themselves, with nothing of the body in the way of the eye or the sun
  const bare = view.bare ? [body.mesh, body.upper, body.pack, ...(body.shades || []).filter((m) => !/arms/.test(m.name))].filter((m) => m.visible) : [];
  for (const k of view.hide || []) bare.push(body[k]);
  for (const m of bare) m.visible = false;
  if (view.pose) {
    if (body.hands.bones) { const { POSES, curled } = await import('/src/surface/explorer/glove.js'); for (const b of body.hands.bones) b.set(typeof view.pose === 'number' ? curled(b.pose, view.pose) : POSES[view.pose]); }
    else for (const g of body.hands.gloves) { const p = view.pose; g.morphTargetInfluences[0] = p === 'point' ? 0 : p === 'fist' ? 1 : p === 'open' ? 0 : p === 'loose' ? .46 : p === 'wheel' ? .7 : p === 'paddle' ? .08 : +p; g.morphTargetInfluences[1] = p === 'point' ? 1 : 0; }
  }
  body.light.heat?.value.setScalar(view.heat || 0);
  if (view.flame) {
    if (!window.flames) { const { registerWebGPUPort } = await import('/src/webgpu/registry.js'); const { portRoverPlume } = await import('/src/webgpu/world/materials/rover-fx-wgsl.js'); registerWebGPUPort('rover-plume', portRoverPlume); const { SuitPlumes } = await import('/src/surface/suit-plumes.js'); window.flames = new SuitPlumes(scene); }
    for (let i = 0; i < 20; i++) window.flames.update(.05, body.root, view.flame, 1, view.dark || 0, 6, new THREE.Vector3(0, 1, 0));
  } else window.flames?.update(.05, null, 0, 1, 0, 0, null);
  camera.updateProjectionMatrix(); scene.updateMatrixWorld(true);
  renderer.setRenderTarget(target); renderer.setClearColor(0x000000, 0); renderer.clear();
  world.beginFrame(scene, camera); world.draw(scene, camera, target, 'opaque'); world.draw(scene, camera, target, 'transparent');
  for (const m of bare) m.visible = true;
  if (view.pick) {
    // what is under a point of the picture, nearest first
    const ray = new THREE.Raycaster(); ray.layers.enableAll(); ray.setFromCamera(new THREE.Vector2(view.pick[0] / w * 2 - 1, 1 - view.pick[1] / h * 2), camera);
    const all = [body.mesh, body.arms, body.upper, body.pack]; for (const m of all) { m.boundingSphere = null; m.boundingBox = null; }
    for (const { object, face, distance } of all.flatMap((m) => { const side = m.material.side; m.material.side = THREE.DoubleSide; const l = []; m.raycast(ray, l); m.material.side = side; return l; }).sort((a, b) => a.distance - b.distance).slice(0, 6)) {
      const g = object.geometry.attributes, c = [face.a, face.b, face.c], kind = g._kind || g.kind, show = (a) => c.map((i) => [0, 1, 2].map((k) => +a.getComponent(i, k).toFixed(3)));
      console.log(object.name, distance.toFixed(4), 'rest', JSON.stringify(show(g.position)), 'n', JSON.stringify(show(g.normal)), 'kind', kind && JSON.stringify(show(kind)), Object.keys(g).join());
    }
  }
  const px = await renderer.readRenderTargetPixelsAsync(target, 0, 0, W, H);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  const im = cx.createImageData(w, h), row = px.length / H, d = new THREE.Vector3(), e = L.exposure * exposure;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0, n = 0;
    for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) {
      const o = (y * ss + j) * row + (x * ss + i) * 4;
      const past = 1 - Math.min(1, px[o + 3]); let c = NO_SKY;   // what a thin line leaves of the sky behind it
      if (past > 0) { d.set((x + .5) / w * 2 - 1, 1 - (y + .5) / h * 2, .5).unproject(camera).sub(camera.position).normalize(); c = wall ?? skyAt(light, d); }
      r += curve((px[o] + c[0] * past) * e); g += curve((px[o + 1] + c[1] * past) * e); b += curve((px[o + 2] + c[2] * past) * e);
      n++;
    }
    const o = (y * w + x) * 4; im.data[o] = r / n * 255; im.data[o + 1] = g / n * 255; im.data[o + 2] = b / n * 255; im.data[o + 3] = 255;
  }
  cx.putImageData(im, 0, 0);
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
  const bytes = new Uint8Array(await blob.arrayBuffer()); let t = ''; for (let i = 0; i < bytes.length; i += 32768) t += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(t);
}

// One job: play the script and take a picture at each of `times`.
window.play = async ({ start = {}, script = [[1, '']], times = [1], shot = {}, views = [{}] }) => {
  if (/^(pilot|seat)$/.test(start.scene) && !ship) {
    ship = assembleShip(await loadShipModel(), HALCYON, null); ship.lit = new Set();
    scene.add(ship.ext.group, ship.int.group);
    for (const g of [ship.ext.group, ship.int.group]) g.traverse((o) => { if (o.isMesh) o.frustumCulled = false; for (const m of [o.material].flat()) if (m) ship.lit.add(m); });
    console.log('ship');
  }
  begin(start); bad.length = 0;
  const out = [];
  for (const t of times) { run(script, t); for (const v of views) out.push(await draw({ ...shot, ...v, view: { ...shot.view, ...v.view } })); }
  return { png: out, bad: [...new Set(bad)], triangles: body.triangles };
};
// The least distance between two straight pieces.
function between(p, p1, q, q1) {
  const x = new THREE.Vector3(), y = x.clone(), d = x.clone().subVectors(q1, q), l = d.lengthSq(); let best = 9;
  for (let k = 0; k <= 12; k++) { x.lerpVectors(p, p1, k / 12); const t = Math.max(0, Math.min(1, y.subVectors(x, q).dot(d) / l)); best = Math.min(best, y.copy(q).addScaledVector(d, t).distanceTo(x)); }
  return best;
}
// What pictures do not show: boots that slip while they bear, or go into the
// ground, legs through each other or in the splits, knees and elbows bent the
// wrong way, and joints that jump.
window.audit = ({ start = {}, script = [[1, '']], seconds = 6, after = .5, trace = null }) => {
  begin(start);
  const V3 = THREE.Vector3, bones = body.rig.bones, points = [[0, -.095, .066], [0, -.071, -.125], [0, -.095, -.214]].map((p) => new V3(...p));
  const worst = {}, note = (kind, value, what) => { if (clock > after && value > (worst[kind]?.value ?? 0)) worst[kind] = { value: +value.toFixed(3), at: +clock.toFixed(2), what }; };
  const rows = [];
  const last = [], spin = [], was = [[], []], q = new THREE.Quaternion(), m = new THREE.Matrix4(), a = new V3(), b = new V3(), c = new V3();
  let head, headV;
  run(script, seconds, () => {
    const g = body.gait, at = body.rig.at;
    for (let i = 0; i < 2; i++) {
      const foot = bones[25 + i * 7], boot = g.boots[i], bears = !boot.swing && body.wAir < .01 && body.wSlide < .01 && body.wSwim < .01;
      let low = 1e9, lowest = -1;
      points.forEach((p, k) => {
        const w = p.clone().applyMatrix4(foot.matrixWorld);
        // the toes stay on the ground when the heel comes up
        if (k === 2) w.set(0, -.024, -.089).applyMatrix4(bones[26 + i * 7].matrixWorld);
        const over = w.y - height(w.x, w.z);
        if (over < low) { low = over; lowest = k; }
        if (bears && was[i][k] && was[i].bears && Math.abs(over) < .012 && was[i].over[k] < .012) note('slip m/s', Math.hypot(w.x - was[i][k].x, w.z - was[i][k].z) * 60, `${i ? 'right' : 'left'} ${['heel', 'ball', 'toe'][k]}`);
        was[i][k] = w; (was[i].over ||= [])[k] = Math.abs(over);
      });
      was[i].bears = bears;
      if (body.wSwim < .5) note('under m', -low, `${i ? 'right' : 'left'} ${['heel', 'ball', 'toe'][lowest]}`);
      a.subVectors(at.hip[i], at.ankle[i]); note('leg m', a.length(), i ? 'right' : 'left');
      if (bears && boot.stood > .05) { a.copy(boot.ankle).sub(body._localPos).applyQuaternion(body.root.quaternion).add(body.root.position); note('ankle off m', a.distanceTo(b.copy(at.ankle[i]).applyMatrix4(body.root.matrixWorld)), i ? 'right' : 'left'); }
    }
    if (body.wAir < .01 && body.wSlide < .01 && body.wSwim < .01 && body.wSeat <= 0) {
      const legs = [0, 1].map((i) => [[at.hip[i], at.knee[i], .075], [at.knee[i], at.ankle[i], .062]]);
      legs[0].forEach(([p0, p1, r], i) => legs[1].forEach(([q0, q1, t], j) => { if (i || j) note('through cm', (r + t - between(p0, p1, q0, q1)) * 100, `${i ? 'shin' : 'thigh'}-${j ? 'shin' : 'thigh'}`); }));
      a.subVectors(at.ankle[1], at.ankle[0]); note('apart m', a.length(), ''); note('sunk cm', -(body.sink || 0) * 100, '');
      note('crossed cm', -(a.x * Math.cos(body.facing + g.hipYaw) - a.z * Math.sin(body.facing + g.hipYaw)) * 100, '');
      for (let i = 0; i < 2; i++) { const o = g.boots[i]; if (o.swing) continue; const off = o.dir - body.facing - g.hipYaw; note('toe in deg', Math.atan2(Math.sin(off), Math.cos(off)) * (i ? 1 : -1) * 57.3, i ? 'right' : 'left'); }
    }
    bones.forEach((bone, k) => {
      q.setFromRotationMatrix(m.extractRotation(bone.matrixWorld));
      if (last[k]) {
        const d = last[k].clone().invert().multiply(q), turn = 2 * Math.acos(Math.min(1, Math.abs(d.w))) * 60;
        if (spin[k] !== undefined) note(k < 4 ? 'trunk jerk' : k < 20 ? 'arm jerk' : 'leg jerk', Math.abs(turn - spin[k]), bone.name);
        note('turn rad/s', turn, bone.name);
        spin[k] = turn;
      }
      (last[k] ||= new THREE.Quaternion()).copy(q);
    });
    if (raised && body.wrist.amount === 1) {
      // what is pinned to the forearm has to stand still before the eyes, and the finger be on its point
      eyeCamera(); m.copy(camera.matrixWorld).invert().multiply(body.wrist.frame).multiply(body.wrist.picture);
      a.setFromMatrixPosition(m); a.z += .47; q.setFromRotationMatrix(m);
      if (!extra.external) { note('picture off mm', a.length() * 1000, a.toArray().map((n) => (n * 1000).toFixed(1)).join(' ')); note('picture turned deg', 2 * Math.acos(Math.min(1, Math.abs(q.w))) * 57.3, ''); }
      const { touch, press } = asked(clock);
      if (touch && body.wrist.point.x > .995) { a.copy(body.hands.finger.tip).applyQuaternion(body.rig.turn.hand[1]).add(at.wrist[1]).applyMatrix4(body.root.matrixWorld); note(press > .9 ? 'pressed off mm' : 'finger off mm', a.distanceTo(touch) * 1000, ''); }
    }
    c.copy(at.head).applyMatrix4(body.root.matrixWorld);
    if (trace && clock >= trace[0] && clock <= trace[1]) { const f = (v) => v.map((n) => n.toFixed(3)).join(' '); rows.push(`${clock.toFixed(3)} head ${c.y.toFixed(3)} hip ${f([body.pose.pelvis.y, body.pose.pelvis.z])} sink ${f([body.sink, body.drop])} w ${f([body.wAir, body.wSlide, body.wCrouch, g.moving, g.run])} ph ${g.phase.toFixed(2)} ` + [0, 1].map((i) => { const o = g.boots[i]; return `| ${o.swing ? 'air' : 'on'} u${o.u.toFixed(2)} at ${f(body.pose.ankle[i].toArray())} foot ${f(body.pose.foot[i].toArray())} toe ${o.toe.toFixed(2)} held ${o.held.toFixed(2)} wrist ${f(body.pose.wrist[i].toArray())} elbow ${f(body.pose.elbow[i].toArray())} at ${f(at.elbow[i].toArray())}`; }).join(' ')); }
    if (head) { b.subVectors(c, head).multiplyScalar(60); if (headV) note('head g', b.distanceTo(headV) * 60 / 9.8, ''); (headV ||= new V3()).copy(b); note('head m/s up', Math.abs(b.y), ''); } else head = new V3();
    head.copy(c);
  });
  return { worst, rows };
};
// Where the suit is open under the helmet and the shoulder caps, which the
// player's own eyes are not shown: how far that comes into their picture, in
// halves of its height, and what of the suit the near plane cuts open there.
let rims = null;
function openRims() {
  const out = [];
  for (const mesh of [body.mesh, body.arms]) {
    const g = mesh.geometry, p = g.attributes.position, index = g.index.array, ids = new Map(), of = new Int32Array(p.count), v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const key = [v.x, v.y, v.z].map((n) => Math.round(n * 2e4)).join(); if (!ids.has(key)) ids.set(key, i); of[i] = ids.get(key); }
    const edges = new Map();
    for (let t = 0; t < index.length; t += 3) for (let k = 0; k < 3; k++) { const a = of[index[t + k]], b = of[index[t + (k + 1) % 3]]; if (a === b) continue; const key = a < b ? a * 1e6 + b : b * 1e6 + a; edges.set(key, (edges.get(key) || 0) + 1); }
    const rim = new Set(); for (const [key, n] of edges) if (n === 1) { rim.add(Math.floor(key / 1e6)); rim.add(key % 1e6); }
    const all = [];
    for (let i = 0; i < p.count; i++) if (of[i] === i) { v.fromBufferAttribute(p, i); if (v.y > 1.25 && Math.abs(v.x) < .33 && (!rim.has(i) || v.y > 1.395 && Math.round(g.attributes.kind.getX(i) * 255) === 9)) (rim.has(i) ? out : all).push({ mesh, i, rim: rim.has(i), rest: v.clone() }); }
    out.push(...all.filter((_, k) => k % 3 === 0));
  }
  return out;
}
function seen(camera, wide, aspect = 21 / 9) {
  rims ||= openRims();
  const view = camera.matrixWorldInverse.copy(camera.matrixWorld).invert(), t = Math.tan(wide * Math.PI / 360), v = new THREE.Vector3(), most = { rim: -9, cut: -9 };
  for (const r of rims) {
    v.fromBufferAttribute(r.mesh.geometry.attributes.position, r.i); r.mesh.applyBoneTransform(r.i, v); v.applyMatrix4(r.mesh.matrixWorld).applyMatrix4(view);
    const depth = -v.z; if (depth < .02 || Math.abs(v.x) > depth * t * aspect) continue;
    const y = v.y / (depth * t);
    if (r.rim ? y > most.rim : depth < .12 && y > most.cut) { most[r.rim ? 'rim' : 'cut'] = y; most[r.rim ? 'rimAt' : 'cutAt'] = r.rest.toArray().map((n) => +n.toFixed(3)); }
  }
  return most;
}
window.hollow = ({ start = {}, script = [[1, '']], times = [], wide = 62 }) => {
  start = { ...start, more: { ...start.more, fov: wide } }; begin(start); const worst = { rim: -9, cut: -9, sink: 0, behind: 0 }, until = times[times.length - 1], from = times[0]; let last = 0;
  run(script, until, (now) => {
    if (now < from - .1 || now - last < .03) return; last = now;
    eyeCamera(); scene.updateMatrixWorld(true); const s = seen(camera, wide);
    worst.sink = Math.min(worst.sink, body.sink || 0); worst.behind = Math.max(worst.behind, body.behind || 0);
    for (const k of ['rim', 'cut']) if (s[k] > worst[k]) { worst[k] = s[k]; worst[k + 'At'] = `${now.toFixed(2)}s ${s[k + 'At']}`; }
  });
  return worst;
};
window.lab = { body, walker, scene, camera, renderer, world, begin, run, draw, THREE };
window.ready = true;
