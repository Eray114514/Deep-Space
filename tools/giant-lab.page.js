// A giant by itself, in the game's own renderer and materials (tools/giant-lab.mjs).
import * as THREE from 'three';
import { WebGPURenderer, RenderTarget, DepthTexture, FloatType } from 'three/webgpu';
import '/src/webgpu/world/index.js';
import { WgslWorldRenderer } from '/src/webgpu/world/wgsl-mesh.js';
import { GasGiant } from '/src/gas-giant.js';

const atlas = await import('/src/webgpu/world/giant-atlas.js').catch(() => null);
const renderer = new WebGPURenderer({ antialias: false, reversedDepthBuffer: true, alpha: false });
await renderer.init();
const { device } = renderer.backend, bad = [];
device.addEventListener('uncapturederror', e => bad.push(e.error.message));
const world = new WgslWorldRenderer(renderer);
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, 1, 1, 4e9);
scene.add(camera);
let target, held = null;
const canvas = document.createElement('canvas'), cx = canvas.getContext('2d');
const curve = v => { const a = v * (2.51 * v + .03) / (v * (2.43 * v + .59) + .14); return Math.pow(Math.min(1, Math.max(0, a)), 1 / 2.2); };
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0);

async function body(spec, hours, small) {
  const key = JSON.stringify([spec, hours, small]);
  if (held?.key === key) return held.giant;
  if (held) { scene.remove(held.giant.group); held.giant.dispose(); }
  const giant = new GasGiant({ ...spec, posUniv: new THREE.Vector3() });
  giant.setWeatherTime(hours);
  held = { key, giant };
  scene.add(giant.group);
  const t0 = performance.now();
  if (atlas) await atlas.giantAtlas(device).finish(giant, small ? atlas.SMALL : undefined);
  held.ms = performance.now() - t0;
  return giant;
}
// at: [longitude, latitude] in degrees under the eye, or a storm's number; high: over the
// cloud tops, in radii; look: degrees up from straight down, turn: which way; sun: degrees
// from the point under the eye, and which way round
window.shoot = async ({ spec, at = [0, 10], high = 2.2, look = 0, turn = 0, roll = 0, sun = [35, 60], fov = 50, hours = 5, w = 1600, h = 900, ss = 1, exposure = 1, settle = 5, js, small = false }) => {
  bad.length = 0;
  const giant = await body(spec, hours, small), W = w * ss, H = h * ss;
  if (!target || target.width !== W || target.height !== H) {
    target?.dispose();
    target = new RenderTarget(W, H, { type: FloatType, depthTexture: new DepthTexture(W, H, FloatType) });
  }
  if (js) await (0, eval)(`(async (giant,THREE,device)=>{${js}})`)(giant, THREE, device);
  const deg = Math.PI / 180, up = new THREE.Vector3();
  if (typeof at === 'number') up.copy(giant.environment.weather.storms[at].axis);
  else up.set(Math.cos(at[1] * deg) * Math.cos(at[0] * deg), Math.sin(at[1] * deg), Math.cos(at[1] * deg) * Math.sin(at[0] * deg));
  const east = new THREE.Vector3(-up.z, 0, up.x); if (east.lengthSq() < 1e-6) east.copy(X); east.normalize();
  const north = new THREE.Vector3().crossVectors(east, up);
  if (north.y < 0) north.negate();
  const way = (a, out = new THREE.Vector3()) => out.copy(north).multiplyScalar(Math.cos(a * deg)).addScaledVector(east, Math.sin(a * deg));
  const eye = up.clone().multiplyScalar(giant.R * (1 + high));
  const light = up.clone().multiplyScalar(Math.cos(sun[0] * deg)).addScaledVector(way(sun[1]), Math.sin(sun[0] * deg)).normalize();
  giant.setStellarLights({ radianceScale: 3.2, sources: [{ direction: light.toArray(), color: [1, .955, .89], irradianceFraction: 1, radius: 7e8, distance: 1.5e11 }] });
  const ahead = up.clone().multiplyScalar(-Math.cos(look * deg)).addScaledVector(way(turn), Math.sin(look * deg));
  camera.fov = fov; camera.aspect = w / h; camera.near = 1; camera.position.set(0, 0, 0);
  camera.up.copy(look > 1 ? up : way(turn));
  camera.lookAt(ahead); camera.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), roll * deg));
  camera.updateProjectionMatrix();
  giant.group.position.copy(eye).negate();
  for (let i = 0; i < settle; i++) {
    giant.cloudTransit(eye);
    giant.update(eye, 0, true, 0);
    scene.updateMatrixWorld(true);
    renderer.setRenderTarget(target); renderer.setClearColor(0x000000, 1); renderer.clear();
    world.beginFrame(scene, camera); world.draw(scene, camera, target, 'opaque'); world.draw(scene, camera, target, 'transparent');
    await device.queue.onSubmittedWorkDone(); await new Promise(r => setTimeout(r, i < 2 ? 150 : 20));
  }
  let gpu = 0;
  { const t = performance.now(), n = 20;
    for (let i = 0; i < n; i++) { world.beginFrame(scene, camera); world.draw(scene, camera, target, 'opaque'); world.draw(scene, camera, target, 'transparent'); }
    await device.queue.onSubmittedWorkDone(); gpu = (performance.now() - t) / n;
    renderer.clear(); world.beginFrame(scene, camera); world.draw(scene, camera, target, 'opaque'); world.draw(scene, camera, target, 'transparent'); }
  const px = await renderer.readRenderTargetPixelsAsync(target, 0, 0, W, H), row = px.length / H;
  canvas.width = w; canvas.height = h;
  const im = cx.createImageData(w, h), e = exposure * 1.05;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0;
    for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) {
      const o = (y * ss + j) * row + (x * ss + i) * 4;
      r += curve(px[o] * e); g += curve(px[o + 1] * e); b += curve(px[o + 2] * e);
    }
    const o = (y * w + x) * 4, n = ss * ss / 255; im.data[o] = r / n; im.data[o + 1] = g / n; im.data[o + 2] = b / n; im.data[o + 3] = 255;
  }
  cx.putImageData(im, 0, 0);
  return { png: canvas.toDataURL('image/png').split(',')[1], bad: [...new Set(bad)].slice(0, 4), bake: Math.round(held.ms), draw: +gpu.toFixed(2) };
};
window.ready = true;
