// ARGALI and STORK by themselves, in the game's own renderer and materials,
// over a made-up piece of ground (tools/rover-lab.mjs).
import * as THREE from 'three';
import { WebGPURenderer, PMREMGenerator, RenderTarget, DepthTexture, FloatType } from 'three/webgpu';
import '/src/webgpu/world/index.js';
import { registerWebGPUPort } from '/src/webgpu/registry.js';
import { WgslWorldRenderer } from '/src/webgpu/world/wgsl-mesh.js';
import { portStandardMaterial } from '/src/webgpu/world/standard-wgsl.js';
import { portRoverSurface } from '/src/webgpu/world/materials/rover-wgsl.js';
import { portRoverPlume, portRoverDust } from '/src/webgpu/world/materials/rover-fx-wgsl.js';
import { Plumes } from '/src/rover/plume.js';
import { loadKit, Argali, Stork, DOCK } from '/src/rover/model.js';
import { RoverDisplays } from '/src/rover/displays.js';
import { Chassis } from '/src/rover/chassis.js';
import { woodCharts } from '/src/vegetation/understorey-light.js';
import { berthUniforms } from '/src/halcyon/ship/exterior-light.js';
import { FirstPersonBody } from '/src/surface/explorer/body.js';
import { GRIP, seatedIn } from '/src/rover/seat.js';
import { SnowBoard, Skis, EdgeSpray } from '/src/surface/snow-gear.js';

registerWebGPUPort('rover-surface', portRoverSurface);
registerWebGPUPort('rover-plume', portRoverPlume);
registerWebGPUPort('rover-dust', portRoverDust);
woodCharts.world.uWoodStand.value.set(0, 0, 0, 0);   // open sky
const renderer = new WebGPURenderer({ antialias: false, reversedDepthBuffer: true, alpha: false });
await renderer.init();
const bad = [];
renderer.backend.device.addEventListener('uncapturederror', (e) => bad.push(e.error.message));
const world = new WgslWorldRenderer(renderer);
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(40, 1, .03, 600);
scene.add(camera);

const LIGHTS = {
  clear: { sun: [3.4, 3.1, 2.7], up: 38, zenith: [.16, .30, .62], horizon: [.72, .80, .92], ground: [.27, .22, .17], exposure: .92 },
  low: { sun: [3.4, 2.2, 1.25], up: 11, zenith: [.13, .20, .38], horizon: [.95, .66, .44], ground: [.16, .12, .09], exposure: 1.1 },
  overcast: { sun: [.22, .22, .22], up: 55, zenith: [.62, .66, .72], horizon: [.42, .46, .50], ground: [.17, .17, .15], exposure: 1 },
  moon: { sun: [4.4, 4.3, 4.1], up: 24, zenith: [.0005, .0005, .0007], horizon: [.0005, .0005, .0007], ground: [.10, .10, .10], exposure: .8, bare: true },
  hall: { sun: [3, 3, 3], up: -30, zenith: [.05, .07, .07], horizon: [.06, .08, .08], ground: [.11, .15, .15], exposure: .6, bare: true },
  night: { sun: [.05, .07, .11], up: 42, zenith: [.008, .012, .024], horizon: [.016, .022, .036], ground: [.005, .006, .008], exposure: 5 },
};
const pmrem = new PMREMGenerator(renderer), skies = new Map(), azimuth = .9;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const sunDirection = (L) => { const e = L.up * Math.PI / 180; return new THREE.Vector3(Math.cos(e) * Math.sin(azimuth), Math.sin(e), -Math.cos(e) * Math.cos(azimuth)); };
function skyAt(name, d) {
  const L = LIGHTS[name], sun = sunDirection(L), out = [0, 0, 0], k = Math.pow(1 - Math.max(0, d.y), 3.2), below = smooth(.01, -.03, d.y);
  const az = Math.atan2(d.x, -d.z), hill = .06 + .035 * Math.sin(az * 3) + .02 * Math.sin(az * 11 + 1);
  const land = smooth(hill + .01, hill - .01, d.y) * (1 - below);
  const billow = Math.sin(d.x * 5 / (d.y + .35) + 2) * Math.sin(d.z * 4 / (d.y + .35)) + .5 * Math.sin(d.x * 13 / (d.y + .3) + d.z * 9);
  const cloud = name === 'clear' || name === 'low' ? smooth(.45, 1.1, billow) * smooth(.03, .25, d.y) * .55 : 0;
  const halo = L.bare ? 0 : Math.pow(Math.max(0, d.dot(sun)), 60) * .5 + Math.pow(Math.max(0, d.dot(sun)), 6) * .12;
  for (let c = 0; c < 3; c++) {
    let v = L.zenith[c] * (1 - k) + L.horizon[c] * k;
    v += (L.horizon[c] * 1.25 - v) * cloud + halo * L.sun[c] * .5;
    v += (L.ground[c] * .7 - v) * land; v += (L.ground[c] - v) * below;
    out[c] = v;
  }
  return out;
}
function sky(name) {
  if (skies.has(name)) return skies.get(name);
  const w = 1024, h = 512, data = new Float32Array(w * h * 4), d = new THREE.Vector3();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const phi = ((x + .5) / w - .5) * 2 * Math.PI, th = ((y + .5) / h - .5) * Math.PI;
    d.set(Math.cos(th) * Math.cos(phi), Math.sin(th), Math.cos(th) * Math.sin(phi));
    data.set([...skyAt(name, d), 1], (y * w + x) * 4);
  }
  const map = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
  map.mapping = THREE.EquirectangularReflectionMapping; map.minFilter = map.magFilter = THREE.LinearFilter; map.needsUpdate = true;
  const env = pmrem.fromEquirectangular(map).texture;
  skies.set(name, env);
  return env;
}
const sun = new THREE.DirectionalLight(0xffffff, 1);
sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096);
Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, near: 1, far: 80 });
sun.shadow.bias = -.0002; sun.shadow.normalBias = .012; sun.shadow.radius = 2;
scene.add(sun, sun.target);

const noise = (x, z) => Math.sin(x * 1.7 + 2.1) * Math.sin(z * 1.3) * .5 + Math.sin(x * 4.1 + z * 2.3) * .22 + Math.sin(z * 7.3 - x * 5.9) * .1;
const GROUNDS = {
  flat: () => 0,
  rough: (x, z) => noise(x * .8, z * .8) * .30,
  rocks: (x, z) => { let h = noise(x * .5, z * .5) * .12; for (let i = 0; i < 60; i++) { const r = (k) => { const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5; return s - Math.floor(s); }, a = r(1) * 12 - 6, b = r(2) * 30 - 15, R = .3 + r(3) * .6, d = 1 - ((x - a) ** 2 + (z - b) ** 2) / (R * R); if (d > 0) h = Math.max(h, (.15 + r(4) * .4) * Math.sqrt(d)); } return h; },
  slope: (x, z) => -z * .45 + noise(x, z) * .06,
  snow: (x, z) => { const k = Math.min(1, Math.max(0, (Math.hypot(x, z) - 1.6) / 2)); return noise(x * .35, z * .35) * .05 * k; },
};
const texture = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 512; const x = c.getContext('2d');
  x.fillStyle = '#8b7a66'; x.fillRect(0, 0, 512, 512); let s = 77; const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 14000; i++) { x.fillStyle = `rgba(${r() < .5 ? '70,58,46' : '170,152,130'},${.05 + .2 * r()})`; x.fillRect(r() * 512, r() * 512, 1 + 4 * r(), 1 + 4 * r()); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; return t;
})();
const snowfield = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 512; const x = c.getContext('2d');
  x.fillStyle = '#e9eef3'; x.fillRect(0, 0, 512, 512); let s = 177; const r = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 9000; i++) { x.fillStyle = `rgba(${r() < .5 ? '205,216,230' : '250,252,255'},${.05 + .2 * r()})`; x.fillRect(r() * 512, r() * 512, 1 + 2 * r(), 1 + 2 * r()); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; return t;
})();
const groundMaterial = new THREE.MeshStandardMaterial({ map: texture, roughness: .95, metalness: 0 });
portStandardMaterial(groundMaterial, true);
const ground = new THREE.Mesh(new THREE.BufferGeometry(), groundMaterial);
ground.receiveShadow = true; ground.frustumCulled = false; scene.add(ground);
let height = GROUNDS.flat;
function lay(name) {
  height = GROUNDS[name] || GROUNDS.flat;
  const n = 260, size = 90, p = [], uv = [], idx = [];
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
    const w = (k) => { const t = k / n * 2 - 1; return Math.sign(t) * (Math.abs(t) * .25 + .75 * Math.abs(t) ** 3) * size / 2; }, x = w(i), z = w(j);
    p.push(x, height(x, z), z); uv.push(x * .5, z * .5);
    if (i && j) { const a = j * (n + 1) + i; idx.push(a - n - 2, a - 1, a, a - n - 2, a, a - n - 1); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  ground.geometry.dispose(); ground.geometry = g;
}

const displays = new RoverDisplays();
const [carKit, hoistKit] = await Promise.all([loadKit('argali'), loadKit('stork')]);
const car = new Argali(carKit, displays.texture), hoist = new Stork(hoistKit);
scene.add(car.root, hoist.root);
const body = new FirstPersonBody({ scene }), seat = seatedIn(car);
await body.ready;
scene.userData.shadowLayers = new THREE.Layers(); scene.userData.shadowLayers.set(9);
// a lamp of the hoist or the car, to see what it does to whoever stands or sits in it
const beam = new THREE.PointLight(0xffffff, 0, 60, 1.2); beam.userData.cone = new THREE.Vector3(0, -1, 0); beam.userData.half = .62; scene.add(beam);

const canvas = document.createElement('canvas'), cx = canvas.getContext('2d');
let target, plumes;
const curve = (v) => { const a = v * (2.51 * v + .03) / (v * (2.43 * v + .59) + .14); return Math.pow(Math.min(1, Math.max(0, a)), 1 / 2.2); };
window.shoot = async ({ grip = null, driver = null, hold = 1, flood = 0, light = 'clear', w = 1500, h = 900, ss = 1, ground: place = 'flat', eye = [-7, 2.2, -7], look = [0, 1.1, 0], fov = 36, exposure = 1, dust = .4, wet = 0, lamps = 0, cabin = 0, door = 0, steer = 0, show = 'car', drive = 0, legs = 1, level = null, plume = 0, burn = 0, air = 1, lift = 0, inside = false, park = {} }) => {
  bad.length = 0;
  lay(place);
  const inHall = light === 'hall' ? 1 : 0;
  berthUniforms.uBerthLight.value.set(inHall, 1, 1); berthUniforms.uBerthUp.value.set(0, 1, 0); berthUniforms.uBerthOut.value.set(0, 0, 1); berthUniforms.uBerthOrigin.value.set(18.5, 0, -149); berthUniforms.uBerthPad.value.set(-92, 0, 0);
  const L = LIGHTS[light], env = sky(light), W = w * ss, H = h * ss;
  if (!target || target.width !== W || target.height !== H) { target?.dispose(); target = new RenderTarget(W, H, { type: FloatType, depthTexture: new DepthTexture(W, H, FloatType) }); }
  const chassis = new Chassis({ height, trunks: [] });
  chassis.gravity = 3.1; chassis.settle(park.x ?? 0, park.z ?? 0, park.yaw ?? 0);
  Object.assign(chassis.input, { throttle: drive, steer, hand: !drive });
  for (let i = 0; i < 150; i++) chassis.update(1 / 60);
  if (!drive) { chassis.steer = steer; chassis.wheels.forEach((q) => { q.angle = q.axle === 1 ? 0 : Math.atan2((.85 - q.z) * steer / 6.4, 1 - q.x * steer / 6.4); }); }
  car.root.visible = show !== 'hoist' && show !== 'gear'; hoist.root.visible = show !== 'car' && show !== 'gear';
  if (gear && show !== 'gear') gear.board.root.visible = gear.skis.root.visible = false;
  groundMaterial.color.setScalar(1); groundMaterial.map = place === 'snow' ? snowfield : texture;
  car.root.position.copy(chassis.position); car.root.quaternion.copy(chassis.quaternion);
  if (lift) car.root.position.y += lift;
  car.follow(chassis); car.pose({ yoke: steer, charge: 82, power: 64 });
  car.setDoor(1, door); car.setDoor(-1, 0);
  hoist.root.position.set(0, show === 'hoist' ? 2.9 : DOCK.y + (lift ? 7.5 : 0) + car.root.position.y, show === 'hoist' ? 0 : DOCK.z); hoist.setLegs(legs);
  // who sits in it: 'eye' as they see themselves, 'side' as others see them
  if (grip) { Object.assign(GRIP, grip); seat().seatPose.curl = GRIP.curl; }
  scene.updateMatrixWorld(true);
  body.setLighting({ envMap: env, envMapIntensity: .5 });
  seat().seatPose.grips.forEach((g) => { g.hold = hold; });
  for (let i = 0; i < 20; i++) body.update(1 / 60, driver ? { state: 'seated', external: driver !== 'eye', lookYaw: 0, pitch: 0, frameQuat: car.root.quaternion, frameOrigin: car.root.position, localPos: seat().place, yaw: 0, seatPose: seat().seatPose } : { state: 'none' });
  if (driver) window.bones = Object.fromEntries(['shoulder', 'elbow', 'wrist', 'hip', 'knee'].map((k) => [k, body.rig.at[k]?.map((v) => v.clone().add(body._localPos).toArray().map((n) => +n.toFixed(3)))]));
  beam.intensity = flood; beam.position.set(0, car.root.position.y + 9, -1.2);
  scene.updateMatrixWorld(true);
  hoist.reel(show === 'both' ? hoist.root.matrixWorld.clone().invert().multiply(car.root.matrixWorld) : null);
  const at = new THREE.Vector3(...eye), aim = new THREE.Vector3(...look);
  if (inside) { at.applyMatrix4(car.root.matrixWorld); aim.applyMatrix4(car.root.matrixWorld); }
  for (const m of [car, hoist]) {
    m.setDetail(level ?? (inside ? 0 : at.distanceTo(m.root.position)), inside);
    m.setEnvironment(env, 1, false);
    m.uniforms.uDust.value.set(.27, .22, .17, dust); m.uniforms.uWet.value = wet;
    m.uniforms.uLampLow.value.set(0, lamps * 60, lamps * 30, .4 + lamps * 5); m.uniforms.uLampHigh.value.set(.5 + lamps * 3, cabin, .7, m === car ? 0 : plume * 12);
  }
  car.uniforms.uGlowA.value.setRGB?.(1, 1, 1); car.uniforms.uGlowA.value.set(1, .9, .74).multiplyScalar(cabin * .8); car.uniforms.uGlowB.value.set(.6, .85, 1).multiplyScalar(cabin * .3);
  car.uniforms.uGlowC.value.set(1, .97, .92).multiplyScalar(lamps * 6); car.uniforms.uGlowD.value.set(1, .1, .05).multiplyScalar(lamps * 2);
  hoist.uniforms.uGlowA.value.set(.75, .88, 1).multiplyScalar(plume);
  plumes ??= new Plumes(scene, [[3.35, .12, 3.12], [-3.35, .12, 3.12], [3.35, .12, -3.12], [-3.35, .12, -3.12]]);
  plumes.thrust = burn; plumes.update(1.7, burn ? hoist.root : null, burn, air, light === 'night' ? 1 : 0, hoist.root.position.y);
  for (let i = 0; i < 60; i++) displays.update(.1, { speed: 11.4, gear: drive ? 'D' : 'P', mode: 'TRAVERSE', clock: '14:32', grade: 7, roll: -3, heading: 48, wheels: chassis.wheels.map((q) => ({ q: q.q, load: q.load / (4200 * 3.1 / 6), slip: q.slip, contact: q.contact, angle: q.angle })), slip: 0, hand: !drive, afloat: 0, charge: 82, power: 64, temp: 12, air: '0.72 bar', elevation: 1284, ship: { bearing: 1.1, distance: 62 }, link: .8, at: { x: 0, z: 0 }, ground: (x, z) => 24 * Math.sin(x * .021 + 1) * Math.cos(z * .017) + 7 * Math.sin(x * .06 - z * .04) });
  sun.color.setRGB(...L.sun); sun.intensity = 1;
  sun.target.position.copy(car.root.position).setY(car.root.position.y + 1); sun.position.copy(sun.target.position).addScaledVector(sunDirection(L), 40);
  const reach = show === 'gear' ? 1.6 : show === 'car' ? 5 : 9; Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach }); sun.shadow.camera.updateProjectionMatrix();
  groundMaterial.envMap = env;
  camera.aspect = W / H; camera.fov = fov; camera.position.copy(at); camera.up.set(0, 1, 0); camera.lookAt(aim); camera.updateProjectionMatrix(); scene.updateMatrixWorld(true);
  renderer.setRenderTarget(target); renderer.setClearColor(0x000000, 0); renderer.clear();
  world.beginFrame(scene, camera); world.draw(scene, camera, target, 'opaque'); world.draw(scene, camera, target, 'transparent');
  const px = await renderer.readRenderTargetPixelsAsync(target, 0, 0, W, H);
  canvas.width = w; canvas.height = h;
  const im = cx.createImageData(w, h), row = px.length / H, d = new THREE.Vector3(), e = L.exposure * exposure;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0;
    d.set((x + .5) / w * 2 - 1, 1 - (y + .5) / h * 2, .5).unproject(camera).sub(camera.position).normalize();
    const c = skyAt(light, d);
    for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) {
      const o = (y * ss + j) * row + (x * ss + i) * 4, solid = Math.min(1, px[o + 3]);
      r += curve((px[o] + c[0] * (1 - solid)) * e); g += curve((px[o + 1] + c[1] * (1 - solid)) * e); b += curve((px[o + 2] + c[2] * (1 - solid)) * e);
    }
    const o = (y * w + x) * 4, n = ss * ss / 255; im.data[o] = r / n; im.data[o + 1] = g / n; im.data[o + 2] = b / n; im.data[o + 3] = 255;
  }
  cx.putImageData(im, 0, 0);
  return { png: canvas.toDataURL('image/png').split(',')[1], bad: [...new Set(bad)].slice(0, 4) };
};
// What is worn on snow (src/surface/snow-gear.js): kind 'board' or 'skis', leaned over by `lean`, its engines at `burn`, throwing snow for `spray` seconds of a turn.
let gear = null, spray = null;
window.wear = async ({ kind = 'board', lean = 0, burn = 0, spray: turning = 0, speed = 16, open = 0, fold = 0, aim = .20, lift = 0, ...view }) => {
  gear ??= await loadKit('slope').then((kit) => ({ board: new SnowBoard(kit), skis: new Skis(kit) }));
  for (const m of [gear.board, gear.skis]) { if (!m.root.parent) scene.add(m.root); m.root.visible = false; }
  const m = gear[kind]; m.root.visible = true; m.setDetail(0); m.setEnvironment(sky(view.light ?? 'clear'), 1, false);
  if (kind === 'board') { m.seat(0, { open, fold }); m.seat(1, { open, fold }); m.aim(aim); }
  m.root.rotation.set(0, 0, lean); m.root.position.set(0, lift + .146 * Math.abs(Math.sin(lean)), 0); m.root.updateMatrixWorld(true);
  m.uniforms.uDust.value.set(.86, .89, .93, view.dust ?? .15); m.uniforms.uLampLow.value.set(0, 12, 10, 3); m.uniforms.uLampHigh.value.set(1, 1, .7, burn * 12); m.uniforms.uGlowA.value.set(.75, .88, 1).multiplyScalar(burn); m.uniforms.uGlowC.value.set(1, .1, .05).multiplyScalar(.6);
  gear.fire ??= {}; const jets = kind === 'board' ? m.nozzles.map((n) => n.userData.jet) : m.jets, fire = gear.fire[kind] ??= jets.map((j, i) => new Plumes(scene, [[0, 0, 0]], { scale: .0165 / .35 * (kind === 'board' ? 1 : .76), seed: 11 + i, name: 'gear-plume', quick: 30 }));
  const way = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, -1));
  for (const k in gear.fire) gear.fire[k].forEach((f, i) => { if (k !== kind || !burn) { f.update(1, null, 0, 0, 0, 0); return; } const at = { position: jets[i].getWorldPosition(new THREE.Vector3()), quaternion: jets[i].getWorldQuaternion(new THREE.Quaternion()).multiply(way) }; for (let n = 0; n < 40; n++) f.update(.05, at, burn, 1, view.light === 'night' ? 1 : 0, 30); });
  const L = LIGHTS[view.light ?? 'clear'], light = { sun: sunDirection(L), key: { r: L.sun[0], g: L.sun[1], b: L.sun[2] }, sky: { r: L.zenith[0] * 2.2, g: L.zenith[1] * 2.2, b: L.zenith[2] * 2.2 } };
  if (turning) {
    spray ??= new EdgeSpray(scene); const s = Math.sign(lean) || 1, up = new THREE.Vector3(0, 1, 0), out = new THREE.Vector3(s, 0, .12).normalize(), v = new THREE.Vector3(0, 0, -speed), patch = { planet: null, kind: 'snow', turn: new THREE.Quaternion(), origin: new THREE.Vector3() };
    for (const d of [spray.sheet, spray.powder, spray.grain]) { d.life.fill(0); d.age.fill(0); }
    // (it stands still here and the snow goes by)
    const from = new THREE.Vector3(), to = new THREE.Vector3(), steps = Math.round(turning * 60);
    for (let i = 0; i < steps; i++) { const z = speed * (steps - i) / 60; from.set(s * .14, .01, -.3 + z); to.set(s * .14, .01, .62 + z); spray.update(1 / 60, { from, to, velocity: v, out, up, press: 1 }, patch, light, 9.8); }
  } else if (spray) for (const d of [spray.sheet, spray.powder, spray.grain]) if (d.mesh) d.mesh.visible = false;
  return shoot({ show: 'gear', ground: 'snow', eye: [-1.3, .75, -1.5], look: [0, .05, 0], fov: 40, ...view });
};
window.screens = () => displays.canvas.toDataURL('image/png').split(',')[1];
window.ready = true;
