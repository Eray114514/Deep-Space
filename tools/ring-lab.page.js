// A ringed giant by itself, in the game's own renderer and materials (tools/ring-lab.mjs).
// The planet stays at the origin of the ring frame: Y is the ring's pole.
import * as THREE from 'three';
import { WebGPURenderer, RenderTarget, DepthTexture, FloatType } from 'three/webgpu';
import '/src/webgpu/world/index.js';
import { WgslWorldRenderer } from '/src/webgpu/world/wgsl-mesh.js';
import { GasGiant } from '/src/gas-giant.js';

const eclipse = await import('/src/eclipse.js').catch(() => null);
const atlas = await import('/src/webgpu/world/giant-atlas.js').catch(() => null);
const renderer = new WebGPURenderer({ antialias: false, reversedDepthBuffer: true, alpha: false });
await renderer.init();
const { device } = renderer.backend, bad = [];
device.addEventListener('uncapturederror', e => bad.push(e.error.message));
const world = new WgslWorldRenderer(renderer);
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, 1, 1, 4e9);
scene.add(camera);
let target, held = null;
const canvas = document.createElement('canvas'), cx = canvas.getContext('2d', { willReadFrequently: true });
const curve = v => { const a = v * (2.51 * v + .03) / (v * (2.43 * v + .59) + .14); return Math.pow(Math.min(1, Math.max(0, a)), 1 / 2.2); };
const deg = Math.PI / 180;

async function body(spec, small) {
  const key = JSON.stringify([spec, small]);
  if (held?.key === key) return held.giant;
  if (held) { scene.remove(held.giant.group); held.giant.dispose(); }
  const giant = new GasGiant({ ...spec, posUniv: new THREE.Vector3() });
  giant.setWeatherTime(5);
  held = { key, giant, clock: 0 };
  scene.add(giant.group);
  if (atlas) await atlas.giantAtlas(device).finish(giant, small ? atlas.SMALL : undefined);
  return giant;
}

// eye: { u: across the ring 0..1 (or r in radii), h: metres above it, phi: degrees round from the
// sun's side, along: metres further round }; look: [yaw from the way round, pitch] in degrees,
// or 'planet'; sun: [degrees over the plane]
function pose(giant, { eye, look = [0, 0], fov = 60, roll = 0, w, h }) {
  const s = giant.ringSpec, r = eye.r !== undefined ? eye.r * giant.R : s.innerR + eye.u * (s.outerR - s.innerR);
  const phi = (eye.phi ?? 0) * deg + (eye.along ?? 0) / r;
  const out = new THREE.Vector3(Math.cos(phi), 0, Math.sin(phi)), round = new THREE.Vector3(-Math.sin(phi), 0, Math.cos(phi)), up = new THREE.Vector3(0, 1, 0);
  const at = out.clone().multiplyScalar(r).addScaledVector(up, eye.h);
  const ahead = new THREE.Vector3();
  if (look === 'planet') ahead.copy(at).negate().normalize();
  else {
    const [yaw, pitch] = look;                       // yaw 0: the way round, 90: inward
    ahead.copy(round).multiplyScalar(Math.cos(yaw * deg)).addScaledVector(out, -Math.sin(yaw * deg)).multiplyScalar(Math.cos(pitch * deg)).addScaledVector(up, Math.sin(pitch * deg));
  }
  camera.fov = fov; camera.aspect = w / h; camera.near = 1; camera.position.set(0, 0, 0); camera.up.copy(up);
  camera.lookAt(ahead); camera.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), roll * deg));
  camera.updateProjectionMatrix(); camera.updateMatrixWorld(true);
  giant.group.position.copy(at).negate();
  return at;
}

function draw() {
  scene.updateMatrixWorld(true);
  renderer.setRenderTarget(target); renderer.setClearColor(0x000000, 1); renderer.clear();
  world.beginFrame(scene, camera); world.draw(scene, camera, target, 'opaque'); world.draw(scene, camera, target, 'transparent');
}
const wait = ms => new Promise(r => setTimeout(r, ms));

window.shoot = async job => {
  const { spec, sun = 25, w = 1600, h = 900, ss = 1, exposure = 1, settle = 6, js, small = true, time = 30, dt = 0, bench = 0, raw = false, planet = true } = job;
  bad.length = 0;
  const giant = await body(spec, small), W = w * ss, H = h * ss;
  if (!target || target.width !== W || target.height !== H) {
    target?.dispose();
    target = new RenderTarget(W, H, { type: FloatType, depthTexture: new DepthTexture(W, H, FloatType) });
  }
  const light = new THREE.Vector3(Math.cos(sun * deg), Math.sin(sun * deg), 0);
  giant.setStellarLights({ radianceScale: 3.2, sources: [{ direction: light.toArray(), color: [1, .955, .89], irradianceFraction: 1, radius: 7e8, distance: 1.5e11 }] });
  giant.mesh.visible = giant.haze.visible = planet;
  if (!held.clock) { giant.ring.update(null, time); held.clock = time; }
  const eye = pose(giant, { ...job, w, h });
  if (js) await (0, eval)(`(async (giant,THREE,device,eye,camera,scene)=>{${js}})`)(giant, THREE, device, eye, camera, scene);
  for (let i = 0; i < settle; i++) {
    giant.cloudTransit(eye);
    giant.update(eye, 0, true, i ? 0 : dt);
    giant.ring?.debris.stageApproach?.(() => true, () => true);
    draw();
    await device.queue.onSubmittedWorkDone(); await wait(i < 3 && settle > 3 ? 120 : 8);
  }
  if (job.hide) scene.traverse(o => { if (new RegExp(job.hide).test(o.name)) o.visible = false; });
  // A sun behind the planet, as the game would have it (hidden: how much of it; sky: the air over the eye)
  if (job.hidden !== undefined && eclipse) {
    held.sky ??= new eclipse.EclipseSky(scene); held.star ??= new THREE.Group(); scene.add(held.star);
    const far = job.starFar ?? 4.2e9, at = light.clone().multiplyScalar(far);
    held.star.position.copy(at);
    held.sky.update({ planets: [giant], starViews: [{ positionUniv: at.clone().add(eye), group: held.star, spec: { radiusRender: job.starR ?? 14.6e6 }, baseColor: new THREE.Color(...(job.starColor ?? [1, .955, .89])) }],
      stellarLightFieldFrom: () => ({ radianceScale: 3.2, sources: [{ irradianceFraction: 1 }] }) }, eye, { pixel: 2 * Math.tan(camera.fov * deg / 2) / H, ...(job.land ? { air: 1, nearest: { R: 1.2e6, posUniv: eye.clone().add(new THREE.Vector3(...job.land).applyQuaternion(camera.quaternion).multiplyScalar(-1.200002e6)) } } : {}) });
    draw(); await device.queue.onSubmittedWorkDone(); await wait(150); draw();
  }
  let gpu = 0;
  if (bench) {
    const all = [];
    for (let k = 0; k < 5; k++) { const t = performance.now(); for (let i = 0; i < bench; i++) draw(); await device.queue.onSubmittedWorkDone(); all.push((performance.now() - t) / bench); }
    gpu = Math.min(...all);
  }
  const px = await renderer.readRenderTargetPixelsAsync(target, 0, 0, W, H), row = px.length / H;
  canvas.width = w; canvas.height = h;
  const im = cx.createImageData(w, h), e = exposure * 1.05, sky = job.sky ?? [0, 0, 0];
  // (the sun's own disk and glare are the game's business; a plain disk stands where it is)
  const v = light.clone().applyMatrix4(camera.matrixWorldInverse), f = H / 2 / Math.tan(camera.fov * deg / 2);
  const sx = v.z < 0 ? W / 2 + v.x / -v.z * f : -1e9, sy = v.z < 0 ? H / 2 - v.y / -v.z * f : -1e9, sr = Math.max(1.5 * ss, .00467 * f);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0;
    for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) {
      const o = (y * ss + j) * row + (x * ss + i) * 4;
      let glow = 0;
      if (job.disk !== false) { const d = Math.hypot(x * ss + i - sx, y * ss + j - sy); glow = (d < sr ? 60 : 0) + .5 / (1 + (d / (6 * sr)) ** 2) ** 1.6; }
      glow *= 1 - (job.hidden ?? 0);
      r += curve((px[o] + sky[0]) * e + glow); g += curve((px[o + 1] + sky[1]) * e + glow * .93); b += curve((px[o + 2] + sky[2]) * e + glow * .84);
    }
    const o = (y * w + x) * 4, n = ss * ss / 255; im.data[o] = r / n; im.data[o + 1] = g / n; im.data[o + 2] = b / n; im.data[o + 3] = 255;
  }
  cx.putImageData(im, 0, 0);
  return { png: canvas.toDataURL(raw ? 'image/png' : 'image/jpeg', .94).split(',')[1], bad: [...new Set(bad)].slice(0, 4), draw: +gpu.toFixed(2) };
};
window.ready = true;
