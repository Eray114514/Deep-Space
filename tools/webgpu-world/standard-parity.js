// Gate for the shared WGSL lighting library (C2, docs/engine-webgpu.md): one
// scene with the game's light set (shadowed sun, four point lights, sky
// hemisphere, ambient, exponential fog) drawn by WebGL's MeshStandardMaterial
// and by its WGSL port through WgslWorldRenderer, both into float targets.
// ?capture=1 renders WebGL only and returns its compiled programs.
import * as THREE from 'three';
import { materialUniformCases } from './material-uniform-cases.js';
import { textureCases } from './texture-cases.js';
import { vertexFormatCases } from './vertex-format-cases.js';

const W = 640, H = 400;
const params = new URLSearchParams(location.search);
const captureOnly = params.has('capture');

function buildScene() {
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x9fb4c8, 0.02);
  const camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 200);
  camera.position.set(4, 3, 6);
  camera.lookAt(0, 0.6, 0);
  camera.updateMatrixWorld();

  const add = (geometry, options, position, cast = true) => {
    const material = new THREE.MeshStandardMaterial(options);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...position);
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    scene.add(mesh);
    return mesh;
  };
  const ground = add(new THREE.PlaneGeometry(20, 20), { color: 0x6b7a5a, roughness: 0.92, metalness: 0 }, [0, 0, 0], false);
  ground.rotation.x = -Math.PI / 2;
  add(new THREE.SphereGeometry(0.8, 48, 32), { color: 0xb05030, roughness: 0.45, metalness: 0 }, [-1, 0.8, 0]);
  add(new THREE.SphereGeometry(0.8, 48, 32), { color: 0xd0c8b8, roughness: 0.25, metalness: 1 }, [1.1, 0.8, 0.3]);
  add(new THREE.BoxGeometry(0.9, 1.4, 0.9), { color: 0x405870, roughness: 0.6, metalness: 0.2, emissive: 0x100400, emissiveIntensity: 1.5 }, [0, 0.7, -1.6]);

  const sun = new THREE.DirectionalLight(0xffedd7, 2.7);
  sun.position.set(5, 8, 3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 1, far: 30 });
  sun.shadow.bias = -0.000055;
  sun.shadow.normalBias = 0.02;
  sun.shadow.radius = 2;
  scene.add(sun, sun.target);
  scene.add(new THREE.HemisphereLight(0x8bcbff, 0x403020, 0.37));
  scene.add(new THREE.AmbientLight(0x506080, 0.043));
  const point = (color, intensity, distance, decay, position) => {
    const light = new THREE.PointLight(color, intensity, distance, decay);
    light.position.set(...position);
    scene.add(light);
  };
  point(0xffe6c4, 1.5, 0, 2, [-2, 1.5, 2]);
  point(0xbcd4ff, 0.8, 6, 2, [2, 0.5, 2]);
  point(0xfffaf5, 0, 0, 2, [0, 3, 0]);
  point(0xb8d4ff, 0, 0, 2, [0, 3, 0]);
  scene.updateMatrixWorld(true);
  return { scene, camera };
}

function renderWebGL() {
  const renderer = new THREE.WebGLRenderer({ antialias: false });
  renderer.setSize(W, H);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const { scene, camera } = buildScene();
  const target = new THREE.WebGLRenderTarget(W, H, { type: THREE.FloatType });
  renderer.setRenderTarget(target);
  renderer.setClearColor(0x000000, 0);
  renderer.render(scene, camera);
  const pixels = new Float32Array(W * H * 4);
  renderer.readRenderTargetPixels(target, 0, 0, W, H, pixels);
  const gl = renderer.getContext();
  const programs = renderer.info.programs.map((p) => ({
    name: p.name, id: p.id, cacheKey: String(p.cacheKey).slice(0, 300),
    vertex: gl.getShaderSource(p.vertexShader), fragment: gl.getShaderSource(p.fragmentShader),
  }));
  return { pixels, programs, label: gl.getParameter(gl.VERSION) };
}

async function renderWebGPU() {
  const { WebGPURenderer, RenderTarget, DepthTexture, FloatType } = await import('three/webgpu');
  const { WgslWorldRenderer } = await import('../../src/webgpu/world/wgsl-mesh.js');
  const { portStandardMaterial } = await import('../../src/webgpu/world/standard-wgsl.js');
  const renderer = new WebGPURenderer({ antialias: false, reversedDepthBuffer: true });
  renderer.setSize(W, H);
  await renderer.init();
  const { scene, camera } = buildScene();
  scene.traverse((o) => { if (o.isMesh) portStandardMaterial(o.material); });
  exerciseVertexInputs(scene);
  const target = new RenderTarget(W, H, { type: FloatType, depthTexture: new DepthTexture(W, H, FloatType) });
  renderer.setRenderTarget(target);
  renderer.setClearColor(0x000000, 0);
  renderer.clear();
  const world = new WgslWorldRenderer(renderer);
  world.beginFrame(scene, camera);
  world.draw(scene, camera, target, 'opaque');
  const pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, W, H);
  const stats = { ...world.stats };
  const inputs = await vertexFormatCases(renderer, world, target, image);
  const textures = await textureCases(renderer, world);
  const uniformWrites = await materialUniformCases(renderer, world);
  return { uniformWrites, textures, inputs, pixels: new Float32Array(pixels.buffer, pixels.byteOffset, W * H * 4), stats };
}

// Renderer vertex-input paths that must not change the picture: the box
// gets interleaved position/normal plus a declared attribute it lacks (read
// as WebGL's default 0,0,0,1, which the shader turns into a zero offset);
// the dielectric sphere casts through a separate shadow vertex entry.
function exerciseVertexInputs(scene) {
  const meshes = [];
  scene.traverse((o) => { if (o.isMesh) meshes.push(o); });
  const box = meshes.find((m) => m.geometry.type === 'BoxGeometry');
  const sphere = meshes.find((m) => m.geometry.type === 'SphereGeometry');
  const geometry = box.geometry;
  const position = geometry.getAttribute('position'), normal = geometry.getAttribute('normal');
  const packed = new Float32Array(position.count * 6);
  for (let i = 0; i < position.count; i++) {
    packed.set([position.getX(i), position.getY(i), position.getZ(i), normal.getX(i), normal.getY(i), normal.getZ(i)], i * 6);
  }
  const interleaved = new THREE.InterleavedBuffer(packed, 6);
  geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(interleaved, 3, 0));
  geometry.setAttribute('normal', new THREE.InterleavedBufferAttribute(interleaved, 3, 3));
  const boxDesc = box.material.userData.wgslWorld;
  boxDesc.attributes = [...boxDesc.attributes, ['aMissing']];
  boxDesc.code = boxDesc.code
    .replace('@vertex fn vs(@location(0) position: vec3f, @location(1) normal: vec3f) -> VOut {',
      '@vertex fn vs(@location(0) position: vec3f, @location(1) normal: vec3f, @location(2) aMissing: vec4f) -> VOut {')
    .replace('out.position = frame.projectionMatrix * mvPosition;',
      'out.position = frame.projectionMatrix * (mvPosition + vec4f(aMissing.xyz, aMissing.w - 1.0));');
  const sphereDesc = sphere.material.userData.wgslWorld;
  sphereDesc.code += `
@vertex fn vs_shadow(@location(0) position: vec3f) -> @builtin(position) vec4f {
  return frame.projectionMatrix * object.modelViewMatrix * vec4f(position, 1.0);
}
`;
  sphereDesc.shadowVertex = 'vs_shadow';
}

// WebGL rows run bottom-up, WebGPU rows top-down: compare WebGL row H-1-y.
function compare(gl, gpu) {
  return ['r', 'g', 'b'].map((name, c) => {
    let max = 0, sum = 0, over3 = 0, over2 = 0, lo = Infinity, hi = -Infinity, nonFinite = 0, maxAt = '';
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const a = gl[((H - 1 - y) * W + x) * 4 + c];
      const b = gpu[(y * W + x) * 4 + c];
      if (!Number.isFinite(b)) { nonFinite++; continue; }
      lo = Math.min(lo, a); hi = Math.max(hi, a);
      const d = Math.abs(a - b);
      sum += d;
      if (d > max) { max = d; maxAt = `${x},${y}`; }
      if (d > 1e-3) over3++;
      if (d > 1e-2) over2++;
    }
    const n = W * H;
    return { ch: name, maxAbs: +max.toPrecision(4), meanAbs: +(sum / n).toPrecision(4), range: +(hi - lo).toPrecision(4), pct1e3: +(over3 / n * 100).toFixed(3), pct1e2: +(over2 / n * 100).toFixed(3), nonFinite, maxAt };
  });
}

function image(pixels, flip) {
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  const data = ctx.createImageData(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const s = ((flip ? H - 1 - y : y) * W + x) * 4, d = (y * W + x) * 4;
    for (let c = 0; c < 3; c++) {
      const v = Math.max(0, pixels[s + c]);
      data.data[d + c] = Math.round(255 * Math.min(1, Math.pow(v / (1 + v), 1 / 2.2)));
    }
    data.data[d + 3] = 255;
  }
  ctx.putImageData(data, 0, 0);
  document.getElementById('views').append(canvas);
  return canvas.toDataURL('image/png');
}

function diffImage(gl, gpu) {
  const diff = new Float32Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let d = 0;
    for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(gl[((H - 1 - y) * W + x) * 4 + c] - gpu[(y * W + x) * 4 + c]));
    const i = (y * W + x) * 4;
    diff[i] = d * 50; diff[i + 1] = d * 20;
  }
  return image(diff, false);
}

try {
  const gl = renderWebGL();
  if (captureOnly) {
    window.parityResult = { programs: gl.programs, glRenderer: gl.label };
  } else {
    const gpu = await renderWebGPU();
    window.parityResult = {
      uniformWrites: gpu.uniformWrites, textures: gpu.textures, vertexInputs: { cases: gpu.inputs.results, hull: gpu.inputs.hull }, glRenderer: gl.label, stats: compare(gl.pixels, gpu.pixels), world: gpu.stats,
      images: { hull: gpu.inputs.image, webgl: image(gl.pixels, true), webgpu: image(gpu.pixels, false), diff: diffImage(gl.pixels, gpu.pixels) },
    };
  }
} catch (error) {
  window.parityResult = { error: String(error?.stack || error) };
}
document.getElementById('log').textContent = JSON.stringify(window.parityResult?.stats || window.parityResult?.error || 'captured', null, 1);
