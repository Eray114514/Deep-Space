// An orbital port by itself, in the game's own renderer and materials, over
// a plain ocean world (tools/station-lab.mjs).
import * as THREE from 'three';
import { WebGPURenderer, RenderTarget, DepthTexture, FloatType } from 'three/webgpu';
import '/src/webgpu/world/index.js';
import { WgslWorldRenderer } from '/src/webgpu/world/wgsl-mesh.js';
import { geometryPages } from '/src/geometry-pages.js';

const { ZhenhaiYard } = await import('/src/station/zhenhai.js');
const renderer = new WebGPURenderer({ antialias: false, reversedDepthBuffer: true, alpha: false });
await renderer.init();
const bad = [];
renderer.backend.device.addEventListener('uncapturederror', e => bad.push(e.error.message));
const world = new WgslWorldRenderer(renderer);
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(50, 1, .1, 4e7);
scene.add(camera);
const R = 2.6e6, planet = { R, posUniv: new THREE.Vector3(), frameOrientation: new THREE.Quaternion(), spec: { name: 'lab' },
  localPositionToWorld: (v, out = v) => out.copy(v) };
const star = { positionUniv: new THREE.Vector3(), spec: { luminositySolar: 1, radiusRender: 7e8 }, light: { color: new THREE.Color(1, .955, .89) } };
const port = new ZhenhaiYard(planet, 0);
scene.add(port.group);
await port.prepareStructure();
await port.prepareExterior();
let target;
const canvas = document.createElement('canvas'), cx = canvas.getContext('2d');
const curve = v => { const a = v * (2.51 * v + .03) / (v * (2.43 * v + .59) + .14); return Math.pow(Math.min(1, Math.max(0, a)), 1 / 2.2); };
const hash = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
const fade = t => t * t * (3 - 2 * t), mix = (a, b, t) => a + (b - a) * t;
const noise = (x, y, z) => {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), u = fade(x - i), v = fade(y - j), w = fade(z - k);
  const c = (a, b, d) => hash(i + a, j + b, k + d);
  return mix(mix(mix(c(0, 0, 0), c(1, 0, 0), u), mix(c(0, 1, 0), c(1, 1, 0), u), v), mix(mix(c(0, 0, 1), c(1, 0, 1), u), mix(c(0, 1, 1), c(1, 1, 1), u), v), w);
};
// ocean, cloud and a thin blue limb: enough to judge an outline against
function backdrop(o, d, sun) {
  const b = o.dot(d), c = o.lengthSq() - R * R, k = b * b - c;
  if (k > 0 && b < 0) {
    const t = -b - Math.sqrt(k), nx = (o.x + d.x * t) / R, ny = (o.y + d.y * t) / R, nz = (o.z + d.z * t) / R;
    const day = Math.max(0, nx * sun.x + ny * sun.y + nz * sun.z), rim = 1 + (nx * d.x + ny * d.y + nz * d.z);
    let f = 0, a = .55, s = 7;
    for (let q = 0; q < 5; q++) { f += a * noise(nx * s + 9, ny * s * 1.6 + 5, nz * s + 3); a *= .52; s *= 2.3; }
    const cloud = Math.min(1, Math.max(0, (f - .5) * 4.5)), haze = Math.pow(rim, 5) * .8;
    return [day * (mix(.012, .72, cloud) + .22 * haze + .035) + .0004, day * (mix(.045, .74, cloud) + .34 * haze + .07) + .0006, day * (mix(.105, .78, cloud) + .55 * haze + .16) + .0012];
  }
  const near = Math.sqrt(Math.max(0, o.lengthSq() - b * b)) - R, glow = b < 0 ? Math.exp(-near / 14000) * .55 : 0;
  return [glow * .25, glow * .5, glow];
}
window.meta = { structure: !!port.structure, services: !!port.services };
window.shoot = async ({ eye, look = [0, 0, 0], roll = 0, bay = false, fov = 50, sun = [.55, .42, -.72], open = 0, w = 1600, h = 900, ss = 2, exposure = 1, warning = 0, hide = [], js }) => {
  bad.length = 0;
  const W = w * ss, H = h * ss, q = port.group.quaternion;
  if (!target || target.width !== W || target.height !== H) { target?.dispose(); target = new RenderTarget(W, H, { type: FloatType, depthTexture: new DepthTexture(W, H, FloatType) }); }
  port.update(0); port.aperture = open; port.warning = warning;
  const gate = bay ? port.gatePose(port.bay.id).position : new THREE.Vector3();
  const pos = new THREE.Vector3(...eye).add(gate).applyQuaternion(q).add(port.posUniv), aim = new THREE.Vector3(...look).add(gate).applyQuaternion(q).add(port.posUniv);
  const dir = new THREE.Vector3(...sun).normalize().applyQuaternion(q);
  star.positionUniv.copy(port.posUniv).addScaledVector(dir, 1.5e11);
  camera.fov = fov; camera.aspect = w / h; camera.position.set(0, 0, 0); camera.up.set(0, 1, 0).applyQuaternion(q);
  camera.lookAt(aim.clone().sub(pos)); camera.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), roll));
  camera.updateProjectionMatrix();
  if (open && !port.hall) await port.loadHall();
  if (js) await (0, eval)(`(async port=>{${js}})`)(port);
  // (a few turns: textures, pipelines and pages come in one after another)
  for (let i = 0; i < 6; i++) {
    port.trimReadyAt = -1e6; port.packed = null;
    port.place(pos, [star], 1, camera, performance.now());
    for (const name of hide) scene.getObjectByName(name).visible = false;
    scene.updateMatrixWorld(true);
    if (geometryPages.pages.size) geometryPages.update(camera, H);
    port.drawShadows(renderer, camera, world);
    renderer.setRenderTarget(target); renderer.setClearColor(0x000000, 0); renderer.clear();
    world.beginFrame(scene, camera); world.draw(scene, camera, target, 'opaque'); world.draw(scene, camera, target, 'transparent');
    await renderer.backend.device.queue.onSubmittedWorkDone(); await new Promise(r => setTimeout(r, i < 2 ? 120 : 20));
  }
  const px = await renderer.readRenderTargetPixelsAsync(target, 0, 0, W, H), row = px.length / H;
  canvas.width = w; canvas.height = h;
  const im = cx.createImageData(w, h), d = new THREE.Vector3(), e = exposure * 1.05;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0, c = null;
    for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) {
      const o = (y * ss + j) * row + (x * ss + i) * 4, a = Math.min(1, px[o + 3]);
      if (a < 1 && !c) { d.set((x + .5) / w * 2 - 1, 1 - (y + .5) / h * 2, .5).unproject(camera).normalize(); c = backdrop(pos, d, dir); }
      r += curve((px[o] + (c ? c[0] * (1 - a) : 0)) * e); g += curve((px[o + 1] + (c ? c[1] * (1 - a) : 0)) * e); b += curve((px[o + 2] + (c ? c[2] * (1 - a) : 0)) * e);
    }
    const o = (y * w + x) * 4, n = ss * ss / 255; im.data[o] = r / n; im.data[o + 1] = g / n; im.data[o + 2] = b / n; im.data[o + 3] = 255;
  }
  cx.putImageData(im, 0, 0);
  return { png: canvas.toDataURL('image/png').split(',')[1], bad: [...new Set(bad)].slice(0, 4) };
};
window.ready = true;
