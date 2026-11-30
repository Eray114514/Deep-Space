// WebGPU migration spike, risk 1: CPU cost of three's renderer at the game's
// real draw scale (ground view: ~735 draw calls, ~250 programs per frame).
//   cpu-gl.html / cpu-gpu.html  ?draws=735&programs=250
import * as THREE from 'three';

const qs = new URLSearchParams(location.search);
const DRAWS = +(qs.get('draws') || 735);
const PROGRAMS = +(qs.get('programs') || 250);
const BUNDLE = qs.get('bundle') === '1';
const isGPU = Boolean(THREE.WebGPURenderer);
const W = 1600, H = 900;

let renderer, tsl = null;
if (isGPU) {
  tsl = await import('three/tsl');
  renderer = new THREE.WebGPURenderer({ reversedDepthBuffer: true, antialias: false });
  await renderer.init();
} else {
  renderer = new THREE.WebGLRenderer({ antialias: false, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
}
renderer.setPixelRatio(1);
renderer.setSize(W, H);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x203040);
const camera = new THREE.PerspectiveCamera(60, W / H, 0.1, 5000);
camera.position.set(0, 20, 120);
camera.lookAt(0, 0, 0);
scene.add(new THREE.HemisphereLight(0xffffff, 0x404040, 1));
const sun = new THREE.DirectionalLight(0xffffff, 2);
sun.position.set(30, 60, 20);
scene.add(sun);

// PROGRAMS distinct shader variants, each a separate program/pipeline.
const materials = [];
for (let i = 0; i < PROGRAMS; i++) {
  const c = new THREE.Color().setHSL(i / PROGRAMS, 0.6, 0.5);
  let m;
  if (isGPU) {
    m = new THREE.MeshStandardNodeMaterial({ roughness: 0.6 });
    // a constant baked into the shader makes each node graph a distinct pipeline
    m.colorNode = tsl.vec3(c.r, c.g, c.b).mul(tsl.float(1 + i * 1e-4));
  } else {
    m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.6 });
    m.defines = { VARIANT: i };
    m.customProgramCacheKey = () => `variant-${i}`;
  }
  materials.push(m);
}
const geos = [new THREE.BoxGeometry(2, 2, 2), new THREE.SphereGeometry(1.2, 24, 16), new THREE.CylinderGeometry(0.8, 1, 3, 16), new THREE.TorusGeometry(1, 0.35, 12, 24)];
const parent = BUNDLE && isGPU ? new THREE.BundleGroup() : scene;
if (parent !== scene) scene.add(parent);
for (let i = 0; i < DRAWS; i++) {
  const mesh = new THREE.Mesh(geos[i % geos.length], materials[i % PROGRAMS]);
  const a = i * 2.399963, r = 4 + Math.sqrt(i) * 3.2;
  mesh.position.set(Math.cos(a) * r, (i % 7) * 1.5, Math.sin(a) * r * 0.6 - 20);
  mesh.rotation.set(i * 0.3, i * 0.7, 0);
  parent.add(mesh);
}

const cpu = [];
let frame = 0;
const WARM = 90, COUNT = 300;
window.cpuResult = new Promise((resolve) => {
  const tick = () => {
    camera.position.x = Math.sin(frame * 0.01) * 10;
    camera.lookAt(0, 0, -20);
    const t = performance.now();
    renderer.render(scene, camera);
    const dt = performance.now() - t;
    if (frame >= WARM) cpu.push(dt);
    frame++;
    if (frame < WARM + COUNT) requestAnimationFrame(tick);
    else {
      const s = [...cpu].sort((x, y) => x - y);
      resolve({
        backend: isGPU ? (BUNDLE ? 'WebGPU+bundle' : 'WebGPU') : 'WebGL 2', draws: DRAWS, programs: PROGRAMS,
        cpuRenderMsMedian: +s[s.length >> 1].toFixed(3), cpuRenderMsP90: +s[Math.floor(s.length * 0.9)].toFixed(3),
        calls: isGPU ? renderer.info.render.drawCalls : renderer.info.render.calls,
      });
    }
  };
  requestAnimationFrame(tick);
});
