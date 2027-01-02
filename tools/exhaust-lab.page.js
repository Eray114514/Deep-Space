// The stern of HALCYON VII by itself, in the game's own renderer and materials
// (tools/exhaust-lab.mjs).  Ship.updateEngineFx drives it, as in flight.
import * as THREE from 'three';
import { WebGPURenderer, PMREMGenerator, RenderTarget, DepthTexture, FloatType } from 'three/webgpu';
import '/src/webgpu/world/index.js';
import { WgslWorldRenderer } from '/src/webgpu/world/wgsl-mesh.js';
import { loadShipModel, loadShipProbes, assembleShip } from '/src/halcyon/ship/model.js';
import { probeFrame } from '/src/halcyon/gfx/probe-parallax.js';
import { shipAmbient } from '/src/halcyon/ship/surfaces.js';
import { HALCYON } from '/src/halcyon/ship/ships/halcyon.js';
import { Ship } from '/src/effects.js';
import { LandingWash } from '/src/landing-wash.js';
import { createSpaceMotes } from '/src/space-motes.js';

const renderer = new WebGPURenderer({ antialias: false, reversedDepthBuffer: true, alpha: false, trackTimestamp: false });
await renderer.init();
const device = renderer.backend.device, bad = [];
device.addEventListener('uncapturederror', (e) => bad.push(e.error.message));
const world = new WgslWorldRenderer(renderer);
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, 16 / 9, .05, 4000);
scene.userData.shadowLayers = new THREE.Layers(); scene.userData.shadowLayers.set(9);

const VIEWS = {
  game: { eye: [0, 6.6, 47], aim: [0, 3.2, 0], fov: 50 },
  chase: { eye: [0, 7.9, 41.6], aim: [0, 7.9, 0], fov: 55 },       // as she is flown
  seat: { eye: [0, 3.4, -9], aim: [0, 3.4, -60], fov: 66 },
  near: { eye: [0, 5.6, 33], aim: [0, 2.6, 0], fov: 50 },         // the wheel all the way in
  over: { eye: [14, 7, 29], aim: [4.5, 1.2, 19] },
  side: { eye: [46, 4, 30], aim: [4, 1, 30], fov: 40 },
  nozzle: { eye: [11.5, 2.6, 24.5], aim: [6.45, 1.24, 18.55] },
  lip: { eye: [8.6, 2.5, 21.2], aim: [6.45, 1.24, 18.3] },
  mouth: { eye: [5.9, 1.9, 22.4], aim: [6.45, 1.24, 18.55] },
  edge: { eye: [9.6, 1.5, 20.4], aim: [6.2, 1.2, 19.1] },         // along the slits
  aft: { eye: [15.5, 2.4, 25.5], aim: [5.5, 1.0, 18], fov: 60 },   // off her quarter
  ramp: { eye: [1.1, .9, 18.5], aim: [6.6, 1.2, 19.6], fov: 60 }, // on foot, on the open ramp
  step: { eye: [2.2, 1.35, 19.4], aim: [6.6, 1.2, 19.5], fov: 50 },   // at the end of it, looking right
  past: { eye: [1.6, .6, 20], aim: [7.5, 1.1, 25], fov: 60 },
  belly: { eye: [17, -.6, 13], aim: [0, -2.6, 1], fov: 50 },      // the jets that lift her
  jet: { eye: [7.5, -1.4, 6.5], aim: [0, -2.4, 1], fov: 50 },
  inside: { eye: [6.4, 1.5, 27], aim: [6.45, 1.2, 18] },
  under: { eye: [8.6, -3.1, -9.2], aim: [4.05, -1.7, -4.75], fov: 40 },   // up into a fore nozzle
  well: { eye: [5.2, -3.3, -5.9], aim: [4.05, -1.4, -4.75], fov: 40 },
  walk: { eye: [15, -1.6, -13], aim: [3, -2, 0], fov: 55 },               // on foot, as she hangs over a slope
  hang: { eye: [24, -6, -26], aim: [0, -1.6, 0], fov: 42 },
  // a hand off the ground, and a stride (the ground itself is not drawn)
  touch: { eye: [9.4, -1.5, -9.6], aim: [4.05, -2.1, -4.75], fov: 40, ground: .7 },
  clear: { eye: [9.4, -1.5, -9.6], aim: [4.05, -2.5, -4.75], fov: 40, ground: 1.6 },
  // in the cabin: the pocket door from the living quarters, and from the hold
  hab: { eye: [.1, 1.62, 2.55], aim: [0, 1.32, 5.4], fov: 52, cabin: 1 },
  leaf: { eye: [.55, 1.62, 3.9], aim: [.18, 1.42, 5.4], fov: 40, cabin: 1 },
  bay: { eye: [.2, 1.62, 8.5], aim: [0, 1.32, 5.4], fov: 52, cabin: 1 },
  leafbay: { eye: [-.5, 1.62, 6.9], aim: [-.1, 1.4, 5.4], fov: 40, cabin: 1 },
  lamps: { eye: [-1.12, 1.62, 6.75], aim: [-1.05, 1.36, 5.5], fov: 50, cabin: 1 },   // the lights' selector beside it
};
const STATES = {
  off: { parked: 1 }, idle: {}, hover: { hover: 1 },
  rise: { hover: 1, lift: 1 }, hang: { hover: 1, lift: .92 },
  shut: { door: 0 }, ajar: { door: .45 }, open: { door: 1 }, low: { throttle: .3 }, cruise: { throttle: 1 }, boost: { throttle: 1, boost: 1 },
};
const ENVS = {
  vacuum: { air: 0, sun: 3.2, sunAt: [.7, .55, -.2], sky: [.0016, .0018, .0026], ground: [.10, .13, .17], stars: 1 },
  dark: { air: 0, sun: 0, sunAt: [.7, .55, -.2], sky: [.0016, .0018, .0026], ground: [.004, .005, .007], stars: 1 },
  air: { air: .8, sun: 3.0, sunAt: [.55, .7, .35], sky: [.24, .42, .78], ground: [.34, .33, .29] },
  wood: { air: .8, sun: 3.0, sunAt: [.55, .7, .35], sky: [.05, .075, .03], ground: [.075, .06, .035] },   // against shade, in the sun
  dusk: { air: .8, sun: .5, sunAt: [.9, .12, .3], sky: [.035, .05, .10], ground: [.05, .042, .04] },
};
const pmrem = new PMREMGenerator(renderer), skies = {};
function radiance(E, d) {
  const up = d.y, k = Math.exp(-Math.max(0, up) * 3.5), out = [0, 0, 0];
  const edge = Math.min(1, Math.max(0, .5 - (up + .12) * (E.stars ? 14 : 40)));
  const pale = E.stars ? 0 : .75 * k;
  for (let c = 0; c < 3; c++) {
    const zenith = E.sky[c], hazed = zenith + (E.sky[2] * .95 - zenith) * pale;
    const cloud = E.stars ? .75 + .5 * Math.sin(d.x * 9 + 3 * Math.sin(d.z * 7)) * Math.sin(d.z * 11 + 2 * Math.sin(d.x * 5)) : 1;
    out[c] = hazed + (E.ground[c] * cloud - hazed) * edge;
  }
  return out;
}
function sky(name) {
  if (skies[name]) return skies[name];
  const w = 256, h = 128, data = new Float32Array(w * h * 4), d = new THREE.Vector3(), E = ENVS[name];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const phi = ((x + .5) / w - .5) * 2 * Math.PI, th = ((y + .5) / h - .5) * Math.PI;
    d.set(Math.cos(th) * Math.cos(phi), Math.sin(th), Math.cos(th) * Math.sin(phi));
    data.set([...radiance(E, d), 1], (y * w + x) * 4);
  }
  const map = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType);
  map.mapping = THREE.EquirectangularReflectionMapping; map.minFilter = map.magFilter = THREE.LinearFilter; map.needsUpdate = true;
  return skies[name] = pmrem.fromEquirectangular(map).texture;
}

const probes = await loadShipProbes(renderer);
const built = assembleShip(await loadShipModel(), HALCYON, probes);
scene.add(built.ext.group, built.int.group);
// the rooms wear the copies of their materials that carry the light baked into them
const rooms = { ext: built.ext, int: built.int, probes, zoneMaterials: new Set(), exteriorMaterials: new Set(), cabinMaterials: new Set(), cockpitMaterials: new Set(), rampMaterials: new Set() };
Ship.prototype.configureMaterialZones.call(rooms, { enabled: true, spaceEnvironment: null });
probeFrame.uWorldToShip.value.identity();
const motes = createSpaceMotes(); scene.add(motes.mesh);
const lift = new LandingWash(scene, 0), exterior = new Set();
built.ext.group.traverse((o) => { if (o.isMesh) o.frustumCulled = false; for (const m of [o.material].flat()) if (m && 'envMapIntensity' in m) exterior.add(m); });
const sun = new THREE.DirectionalLight(0xffffff, 1); scene.add(sun, sun.target);

function fresh() {
  const ship = Object.assign(Object.create(Ship.prototype), {
    ext: built.ext, int: { barrier: { material: { uniforms: { uTime: {}, uOpen: {} } } } }, mats: built.mats, def: HALCYON, parkAmt: 0, hoverMode: null, landingPose: null, onFlightDeck: false, scriptIdle: 0,
    enginePower: 0, engineSurge: 0, engineBoostSmoothed: 0, t: 0, gearT: 0, rampT: 0, lookYaw: 0, lookPitch: 0, lastInput: {}, airDensity: 0,
  });
  return ship;
}
function drive(ship, S, dt, air) {
  ship.airDensity = air; ship.parkAmt = S.parked ? 1 : 0; ship.hoverMode = S.hover ? 'high' : null;
  if (built.ext.jets) built.ext.jets.forward = S.throttle || 0;
  ship.lastInput = { throttle: S.throttle || 0, heat: 0 };
  ship.updateEngineFx(dt, 0, S.boost || 0);
}
let target;
const canvas = document.createElement('canvas'), cx = canvas.getContext('2d');
// three's AgX, as the game's output transform
const agx = (() => {
  const srgb2 = [[.6274, .0691, .0164], [.3293, .9195, .088], [.0433, .0113, .8956]], back = [[1.6605, -.1246, -.0182], [-.5876, 1.1329, -.1006], [-.0728, -.0083, 1.1187]];
  const inset = [[.856627153315983, .137318972929847, .11189821299995], [.0951212405381588, .761241990602591, .0767994186031903], [.0482516061458583, .101439036467562, .811302368396859]];
  const outset = [[1.1271005818144368, -.1413297634984383, -.14132976349843826], [-.11060664309660323, 1.157823702216272, -.11060664309660294], [-.016493938717834573, -.016493938717834257, 1.2519364065950405]];
  const mul = (m, v) => [0, 1, 2].map((r) => m[0][r] * v[0] + m[1][r] * v[1] + m[2][r] * v[2]);
  const curve = (x) => { const x2 = x * x, x4 = x2 * x2; return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + .4298 * x2 + .1191 * x - .00232; };
  return (r, g, b) => {
    let v = mul(inset, mul(srgb2, [r, g, b])).map((x) => curve(Math.min(1, Math.max(0, (Math.log2(Math.max(x, 1e-10)) + 12.47393) / 16.500016))));
    v = mul(back, mul(outset, v).map((x) => Math.max(0, x) ** 2.2));
    return v.map((x) => { x = Math.min(1, Math.max(0, x)); return 255 * (x <= .0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - .055); });
  };
})();
// the scene bloom: what is over the threshold, spread at three widths
function bloom(px, w, h, row) {
  const s = 4, W = Math.ceil(w / s), H = Math.ceil(h / s), sum = new Float32Array(W * H * 3);
  const bright = new Float32Array(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) {
    const o = Math.min(h - 1, y * s + j) * row + Math.min(w - 1, x * s + i) * 4, l = .2126 * px[o] + .7152 * px[o + 1] + .0722 * px[o + 2], k = Math.min(1, Math.max(0, (l - 1.38) / .01)) / (s * s);
    for (let c = 0; c < 3; c++) bright[(y * W + x) * 3 + c] += Math.min(20, px[o + c]) * k;
  }
  for (const [r, gain] of [[2, .5], [6, .35], [16, .25]]) {
    let a = bright; const norm = []; let tot = 0; for (let i = -r * 2; i <= r * 2; i++) { const v = Math.exp(-i * i / (r * r)); norm.push(v); tot += v; }
    for (const horizontal of [true, false]) {
      const b = new Float32Array(a.length);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let i = -r * 2; i <= r * 2; i++) {
        const X = horizontal ? Math.min(W - 1, Math.max(0, x + i)) : x, Y = horizontal ? y : Math.min(H - 1, Math.max(0, y + i)), k = norm[i + r * 2] / tot;
        for (let c = 0; c < 3; c++) b[(y * W + x) * 3 + c] += a[(Y * W + X) * 3 + c] * k;
      }
      a = b;
    }
    for (let i = 0; i < sum.length; i++) sum[i] += a[i] * gain;
  }
  return { at: (x, y, c) => { const u = Math.min(W - 1.001, Math.max(0, x / s - .5)), v = Math.min(H - 1.001, Math.max(0, y / s - .5)), i = Math.floor(u), j = Math.floor(v), f = u - i, g = v - j, q = (a, b) => sum[(b * W + a) * 3 + c]; return (q(i, j) * (1 - f) + q(i + 1, j) * f) * (1 - g) + (q(i, j + 1) * (1 - f) + q(i + 1, j + 1) * f) * g; } };
}

function place({ view, state, t, env, w, h }) {
  const E = ENVS[env], V = VIEWS[view], envMap = sky(env), ship = fresh();
  if (!target || target.width !== w || target.height !== h) { target?.dispose(); target = new RenderTarget(w, h, { type: FloatType, depthTexture: new DepthTexture(w, h, FloatType) }); }
  built.int.group.visible = !!V.cabin;
  // `boost@600` flies her at 600 m/s through the dust, `boost@600,40,1` with 40 m/s to the side and the drive's glow on it
  const [posed, flown] = state.split('@');
  motes.mesh.visible = false;
  if (flown) {
    const [v, side = 0, glow = 0] = flown.split(',').map(Number), told = { velocity: new THREE.Vector3(side, 0, -v), amount: 1, dense: .7, glow,
      sun: new THREE.Vector3(...E.sunAt).normalize(), light: new THREE.Color(E.sun + .07, E.sun * .97 + .09, E.sun * .92 + .13) };
    for (let i = 0; i < 90; i++) motes.update(1 / 30, told);
  }
  const steps = posed.split('>').map((k) => STATES[k]);
  for (const door of built.int.doors) Ship.prototype.poseDoor.call(ship, door, steps.at(-1).door ?? 0);
  built.ext.exhaust.reset?.();
  if (steps.length > 1) for (let i = 0; i < 360; i++) drive(ship, steps[0], 1 / 60, E.air);
  for (let i = 0; i < Math.round(t * 60); i++) drive(ship, steps[steps.length - 1], 1 / 60, E.air);
  for (const m of exterior) { m.envMap = envMap; m.envMapIntensity = 1; }
  sun.position.set(...E.sunAt).multiplyScalar(100); sun.intensity = V.cabin ? 0 : E.sun;
  const A = shipAmbient;
  A.uShipHemiSky.value.setRGB(...E.sky); A.uShipHemiGround.value.setRGB(...E.ground).multiplyScalar(.5);
  A.uShipSunDirWorld.value.copy(sun.position).normalize(); A.uShipSunColor.value.setScalar(E.sun); A.uShipPlanetFill.value.setRGB(...E.ground).multiplyScalar(.4); A.uHullAir.value = E.air ? .4 : 0;
  const up = STATES[posed.split('>').pop()].lift ?? 0, craft = { group: built.ext.group, liftOpen: 1, approachLight: E.sun > 1 ? 0 : 1 };
  const high = V.ground ?? 9;
  Ship.prototype.poseLifts.call(ship, up ? 1 : 0);
  lift.thrust = lift.metal = 0; lift.clock = 3; for (let i = 0; i < Math.max(90, t * 60); i++) lift.drive(1 / 60, craft, up, high, E.air ? 1 : 0, 0);
  camera.fov = V.fov || 50; camera.aspect = w / h; camera.position.set(...V.eye); camera.lookAt(...V.aim); camera.updateProjectionMatrix(); scene.updateMatrixWorld(true);
  return E;
}
function draw() {
  renderer.setRenderTarget(target); renderer.setClearColor(0x000000, 0); renderer.clear();
  world.beginFrame(scene, camera); world.draw(scene, camera, target, 'opaque'); world.draw(scene, camera, target, 'transparent');
}
window.shoot = async (job) => {
  bad.length = 0;
  const E = place(job), { w, h } = job;
  draw();
  const px = await renderer.readRenderTargetPixelsAsync(target, 0, 0, w, h), row = px.length / h, d = new THREE.Vector3();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = y * row + x * 4, open = 1 - Math.min(1, px[o + 3]);
    if (open <= 0) continue;
    d.set((x + .5) / w * 2 - 1, 1 - (y + .5) / h * 2, .5).unproject(camera).sub(camera.position).normalize();
    const c = radiance(E, d);
    if (E.stars && d.y > -.07) { const s = Math.sin(Math.floor(x / 2) * 127.1 + Math.floor(y / 2) * 311.7) * 43758.5453, n = s - Math.floor(s); if (n > .9992) c[0] = c[1] = c[2] = (n - .9992) * 900; }
    for (let k = 0; k < 3; k++) px[o + k] += c[k] * open;
  }
  const glow = bloom(px, w, h, row);
  canvas.width = w; canvas.height = h;
  const im = cx.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = y * row + x * 4, q = (y * w + x) * 4, v = agx(px[o] + .6 * glow.at(x, y, 0), px[o + 1] + .6 * glow.at(x, y, 1), px[o + 2] + .6 * glow.at(x, y, 2));
    im.data[q] = v[0]; im.data[q + 1] = v[1]; im.data[q + 2] = v[2]; im.data[q + 3] = 255;
  }
  cx.putImageData(im, 0, 0);
  return { png: canvas.toDataURL('image/png').split(',')[1], bad: [...new Set(bad)].slice(0, 4) };
};
window.cost = async (list) => {
  const lines = [];
  for (const job of list) {
    place({ ...job, view: job.view === 'grains' ? 'chase' : job.view, w: 2560, h: 1440 });    // (`grains`: what the motes cost, seen from the chase view)
    const burn = job.view === 'grains' ? [motes.mesh] : lift.jets.visible ? [lift.jets] : built.ext.exhaust.meshes, time = async (on) => { for (const m of burn) m.visible = on; const runs = []; for (let i = 0; i < 14; i++) { const t0 = performance.now(); for (let k = 0; k < 6; k++) draw(); await device.queue.onSubmittedWorkDone(); runs.push((performance.now() - t0) / 6); } return runs.sort((a, b) => a - b)[3]; };
    const off = await time(false), on = await time(true);
    lines.push(`${job.view} ${job.state} ${job.env}: ${(on - off).toFixed(2)} ms (${on.toFixed(2)} with, ${off.toFixed(2)} without)`);
  }
  return lines.join('\n');
};
Object.assign(window, { built, place, draw, device });
window.ready = true;
