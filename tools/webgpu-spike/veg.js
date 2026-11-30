// WebGPU migration spike, test 3: vegetation cost.
//   veg-gl.html?mode=gl-log   WebGL 2, logarithmic depth (the game today)
//   veg-gl.html?mode=gl-rev   WebGL 2, reversed depth
//   veg-gpu.html?mode=gpu-inst  WebGPU, plain InstancedMesh
//   veg-gpu.html?mode=gpu-cull  WebGPU, compute frustum culling + indirect draw
//   veg-gpu.html?mode=gpu-lod   ... plus distance thinning on the GPU
// Same field everywhere: ~1M grass blades in 90 m, 3000 trees x 40 alpha-tested
// leaf cards in 450 m. The camera turns slowly so nothing is cached.
import * as THREE from 'three';

const qs = new URLSearchParams(location.search);
const mode = qs.get('mode') || 'gl-log';
const GRASS = +(qs.get('grass') || 1000000);
const TREES = +(qs.get('trees') || 3000);
const CARDS = 40;
const W = 1600, H = 900;
const isGPU = mode.startsWith('gpu');

let renderer;
if (isGPU) {
  renderer = new THREE.WebGPURenderer({ reversedDepthBuffer: true, antialias: false, trackTimestamp: true });
  await renderer.init();
} else {
  renderer = new THREE.WebGLRenderer({ antialias: false, logarithmicDepthBuffer: mode === 'gl-log', reversedDepthBuffer: mode === 'gl-rev', powerPreference: 'high-performance' });
}
renderer.setPixelRatio(1);
renderer.setSize(W, H);
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8fb4e0);
const camera = new THREE.PerspectiveCamera(65, W / H, 0.05, 100000);
scene.add(new THREE.HemisphereLight(0xbfd8ff, 0x405020, 1.2));
const sun = new THREE.DirectionalLight(0xfff0d8, 2.6);
sun.position.set(-30, 50, -20);
scene.add(sun);
const ground = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000).rotateX(-Math.PI / 2),
  new THREE.MeshStandardMaterial({ color: 0x3f5a28, roughness: 1 }));
scene.add(ground);

// deterministic placement
let seed = 12345;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
function disc(count, radius, minR = 0) {
  const a = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const r = Math.sqrt(minR * minR + rnd() * (radius * radius - minR * minR)), t = rnd() * Math.PI * 2;
    a[i * 4] = Math.cos(t) * r; a[i * 4 + 1] = Math.sin(t) * r; a[i * 4 + 2] = rnd() * Math.PI * 2; a[i * 4 + 3] = 0.7 + rnd() * 0.6;
  }
  return a;
}
const GRASS_R = +(qs.get('grassR') || 90);
const grassData = disc(GRASS, GRASS_R);
// leaf cards: around tree crowns
const treeData = disc(TREES, 450, 6);
const leafData = new Float32Array(TREES * CARDS * 4);
const leafY = new Float32Array(TREES * CARDS);
for (let t = 0; t < TREES; t++) for (let c = 0; c < CARDS; c++) {
  const i = t * CARDS + c, u = rnd() * Math.PI * 2, v = rnd() * 2 - 1, rr = 1.6 + rnd() * 1.4;
  leafData[i * 4] = treeData[t * 4] + Math.cos(u) * rr * Math.sqrt(1 - v * v);
  leafData[i * 4 + 1] = treeData[t * 4 + 1] + Math.sin(u) * rr * Math.sqrt(1 - v * v);
  leafData[i * 4 + 2] = rnd() * Math.PI * 2;
  leafData[i * 4 + 3] = 1.0 + rnd() * 0.5;
  leafY[i] = 6 + v * 2.2;
}

// geometries
function bladeGeometry() {
  const g = new THREE.BufferGeometry();
  const w = 0.035, h = 0.5;
  g.setAttribute('position', new THREE.Float32BufferAttribute([-w, 0, 0, w, 0, 0, -w * 0.7, h * 0.45, 0.02, w * 0.7, h * 0.45, 0.02, 0, h, 0.08], 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0.3, 1, 0, 0.3, 1, 0, 0.3, 1, 0, 0.3, 1, 0, 0.5, 1], 3));
  g.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4]);
  return g;
}
function leafTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d');
  let s = 7; const r = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = 0; i < 70; i++) {
    x.fillStyle = `rgb(${40 + r() * 40},${90 + r() * 60},${30 + r() * 30})`;
    x.beginPath(); x.ellipse(14 + r() * 100, 14 + r() * 100, 4 + r() * 8, 2 + r() * 4, r() * 3, 0, Math.PI * 2); x.fill();
  }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const grassGeo = bladeGeometry();
const leafGeo = new THREE.PlaneGeometry(1.4, 1.4);
leafGeo.translate(0, 0, 0);
const grassMat = new THREE.MeshStandardMaterial({ color: 0x5f8a32, roughness: 0.8, side: THREE.DoubleSide });
const leafMat = new THREE.MeshStandardMaterial({ map: leafTexture(), alphaTest: 0.5, roughness: 0.8, side: THREE.DoubleSide });
const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3828, roughness: 0.9 });

function instanced(geo, mat, data, yOf) {
  const n = data.length / 4;
  const mesh = new THREE.InstancedMesh(geo, mat, n);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
  const e = new THREE.Euler();
  for (let i = 0; i < n; i++) {
    e.set(yOf ? (i % 7) * 0.4 : 0, data[i * 4 + 2], yOf ? (i % 5) * 0.5 : 0);
    q.setFromEuler(e);
    p.set(data[i * 4], yOf ? yOf(i) : 0, data[i * 4 + 1]);
    s.setScalar(data[i * 4 + 3]);
    mesh.setMatrixAt(i, m.compose(p, q, s));
  }
  mesh.frustumCulled = false;
  return mesh;
}

let culled = null;
if (mode === 'gpu-cull' || mode === 'gpu-lod') {
  culled = await import('./veg-gpu-cull.js');
  const lod = mode === 'gpu-lod';
  scene.add(culled.culledField(renderer, grassGeo, grassMat, grassData, null, { radius: 0.4, lod, lodNear: 12, lodFar: 90 }));
  scene.add(culled.culledField(renderer, leafGeo, leafMat, leafData, leafY, { radius: 1.2, lod: false, card: true }));
} else {
  scene.add(instanced(grassGeo, grassMat, grassData, null));
  scene.add(instanced(leafGeo, leafMat, leafData, (i) => leafY[i]));
}
const trunkGeo = new THREE.CylinderGeometry(0.18, 0.3, 6, 8).translate(0, 3, 0);
const trunks = instanced(trunkGeo, trunkMat, treeData, null);
scene.add(trunks);

// ---- measure
const gl = isGPU ? null : renderer.getContext();
const timer = gl ? gl.getExtension('EXT_disjoint_timer_query_webgl2') : null;
const pending = [];
const frames = [];
const synced = [];
const px = new Uint8Array(4);
let gpuMs = [];
let frame = 0;
const WARM = 60, COUNT = 240;
let last = performance.now();
const done = new Promise((resolve) => {
  const tick = async () => {
    const yaw = frame * 0.004;
    camera.position.set(0, 1.7, 0);
    camera.lookAt(Math.sin(yaw) * 10, 1.2, -Math.cos(yaw) * 10);
    if (culled) culled.update(camera);
    // Wait for the GPU to finish each frame so the timing is GPU work, not
    // command submission (vsync is off; otherwise frames pipeline).
    const t0 = performance.now();
    let query = null;
    if (timer) { query = gl.createQuery(); gl.beginQuery(timer.TIME_ELAPSED_EXT, query); }
    renderer.render(scene, camera);
    if (timer) { gl.endQuery(timer.TIME_ELAPSED_EXT); if (frame >= WARM) pending.push(query); else gl.deleteQuery(query); }
    while (pending.length && gl.getQueryParameter(pending[0], gl.QUERY_RESULT_AVAILABLE)) {
      const q = pending.shift();
      if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) gpuMs.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
      gl.deleteQuery(q);
    }
    if (isGPU) await renderer.backend.device.queue.onSubmittedWorkDone();
    else if (!timer) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const now = performance.now();
    if (frame >= WARM) synced.push(now - t0);
    if (frame >= WARM) frames.push(now - last);
    if (isGPU && frame >= WARM) {
      const t = await renderer.resolveTimestampsAsync('render');
      const c = await renderer.resolveTimestampsAsync('compute');
      if (typeof t === 'number') gpuMs.push(t + (typeof c === 'number' ? c : 0));
    }
    last = performance.now();
    frame++;
    if (frame < WARM + COUNT) requestAnimationFrame(tick);
    else resolve();
  };
  requestAnimationFrame(tick);
});
const sorted = (a) => [...a].sort((x, y) => x - y);
window.vegResult = done.then(async () => {
  let disjoint = 0;
  for (let tries = 0; timer && pending.length && tries < 200; tries++) {
    await new Promise((r) => setTimeout(r, 10));
    while (pending.length && gl.getQueryParameter(pending[0], gl.QUERY_RESULT_AVAILABLE)) {
      const q = pending.shift();
      if (gl.getParameter(timer.GPU_DISJOINT_EXT)) disjoint++;
      else gpuMs.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
      gl.deleteQuery(q);
    }
  }
  const f = sorted(frames);
  const g = sorted(gpuMs);
  return {
    mode, timer: isGPU ? 'webgpu-timestamp' : (timer ? 'EXT_disjoint_timer_query' : 'none'), grass: GRASS, leafCards: TREES * CARDS,
    gpuSyncedMsMedian: +sorted(synced)[synced.length >> 1].toFixed(2),
    frameMsMedian: +f[f.length >> 1].toFixed(2), frameMsMean: +(frames.reduce((a, b) => a + b, 0) / frames.length).toFixed(2),
    gpuMsMedian: g.length ? +g[g.length >> 1].toFixed(2) : null,
    visible: culled ? await culled.visibleCounts() : null,
    timerSamples: gpuMs.length, timerLeft: pending.length,
  };
});
