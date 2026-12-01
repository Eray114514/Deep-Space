// A fixed-pose rig over a shadow catcher. Compare each lit frame, the
// shadow's isolated contribution, and require a visible change from rest.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';

async function renderCases() {
  const T = await import('three');
  const G = await import('three/webgpu');
  const { WgslWorldRenderer } = await import('/src/webgpu/world/wgsl-mesh.js');
  const { portStandardMaterial } = await import('/src/webgpu/world/standard-wgsl.js');
  const { portViewmodelDetail } = await import('/src/webgpu/world/materials/viewmodel-wgsl.js');
  const { applyDetailShader } = await import('/src/weapons/viewmodel-kit.js');
  const width = 320, height = 240;
  const gl = new T.WebGLRenderer();
  gl.shadowMap.enabled = true;
  gl.shadowMap.type = T.PCFShadowMap;
  const gpu = new G.WebGPURenderer({ antialias: false, reversedDepthBuffer: true });
  await gpu.init();
  const world = new WgslWorldRenderer(gpu);
  const targetGL = new T.WebGLRenderTarget(width, height, { type: T.FloatType });
  const targetGPU = new G.RenderTarget(width, height, { type: G.FloatType,
    depthTexture: new G.DepthTexture(width, height, G.FloatType) });
  const camera = new T.PerspectiveCamera(39, width / height, 0.1, 25);
  camera.position.set(1.7, 2.8, 4.8);
  camera.lookAt(0, 0.9, 0);
  camera.updateMatrixWorld();
  const gpuCamera = camera.clone();
  const scene = new T.Scene();
  const sun = new T.DirectionalLight(0xffefd7, 2.4);
  sun.position.set(-4, 6, 2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(512, 512);
  Object.assign(sun.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 0.5, far: 18 });
  sun.shadow.bias = -0.00005;
  scene.add(sun, sun.target, new T.AmbientLight(0xffffff, 0.2));
  const ground = new T.Mesh(new T.PlaneGeometry(10, 10), portStandardMaterial(new T.MeshStandardMaterial({ color: 0x848582 })));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  const base = portStandardMaterial(new T.MeshStandardMaterial({ color: 0x49a0bd, roughness: 0.65 }));
  const detail = new T.MeshStandardMaterial({ color: 0xae763e, roughness: 0.73 });
  applyDetailShader(detail, 2);
  portViewmodelDetail(detail, 2);
  // The actual robot armour patch, with constant inputs on both backends.
  const { createSurfaceMaterials } = await import('/src/surface/materials.js');
  const { portSurfaceMaterial } = await import('/src/webgpu/world/materials/surface-material-wgsl.js');
  const surfaces = createSurfaceMaterials({ renderer: gl, params: { tex: 32 } });
  function texel(rgba) {
    const texture = new T.DataTexture(new Uint8Array(rgba), 1, 1);
    texture.needsUpdate = true;
    return texture;
  }
  function robotSurface(name, vertexColors) {
    const mat = surfaces.get(name, { triplanar: true, vertexColors });
    mat.map = texel([210, 218, 198, 255]);
    mat.normalMap = texel([128, 128, 255, 255]);
    mat.roughnessMap = mat.metalnessMap = mat.aoMap = texel([230, 177, 42, 255]);
    return portSurfaceMaterial(mat);
  }
  const armour = robotSurface('armor_white', false);
  const houndArmour = robotSurface('armor_white', true);
  const houndMetal = robotSurface('gunmetal', true);
  const geometry = new T.BoxGeometry(0.82, 1.65, 0.66, 4, 8, 4);
  const { position, normal } = geometry.attributes;
  const indices = [], weights = [];
  for (let i = 0; i < position.count; i++) {
    const w = (position.getY(i) + 0.825) / 1.65;
    indices.push(0, 1, 2, 3);
    weights.push(1 - w, w * 0.65, w * 0.25, w * 0.1);
  }
  geometry.setAttribute('skinIndex', new T.Uint16BufferAttribute(indices, 4));
  geometry.setAttribute('skinWeight', new T.Float32BufferAttribute(weights, 4));
  const material = [base, detail, armour];
  for (const group of geometry.groups) group.materialIndex %= material.length;
  async function render(backend) {
    scene.updateMatrixWorld(true);
    if (backend === 'webgl') {
      gl.setRenderTarget(targetGL);
      gl.render(scene, camera);
      const pixels = new Float32Array(width * height * 4);
      gl.readRenderTargetPixels(targetGL, 0, 0, width, height, pixels);
      const topDown = new Float32Array(pixels.length);
      const row = width * 4;
      for (let y = 0; y < height; y++) topDown.set(pixels.subarray(y * row, (y + 1) * row), (height - 1 - y) * row);
      return topDown;
    }
    gpu.setRenderTarget(targetGPU);
    gpu.clear();
    world.beginFrame(scene, gpuCamera);
    world.draw(scene, gpuCamera, targetGPU, 'opaque');
    const data = await gpu.readRenderTargetPixelsAsync(targetGPU, 0, 0, width, height);
    return new Float32Array(data.buffer, data.byteOffset, width * height * 4);
  }
  function metrics(a, b) {
    let peak = 0, sum = 0, changed = 0;
    for (let i = 0; i < a.length; i += 4) {
      let d = 0;
      for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(a[i + c] - b[i + c]));
      sum += d;
      peak = Math.max(peak, d);
      if (d > 0.01) changed++;
    }
    return { peak, mean: sum / (width * height), changed };
  }
  function image(data) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const pixels = ctx.createImageData(width, height);
    for (let i = 0; i < data.length; i += 4) {
      for (let c = 0; c < 3; c++) pixels.data[i + c] = 255 * Math.max(0, data[i + c]) ** (1 / 2.2);
      pixels.data[i + 3] = 255;
    }
    ctx.putImageData(pixels, 0, 0);
    return canvas.toDataURL('image/png').split(',')[1];
  }
  const { buildHoundRig } = await import('/src/surface/robots-engine.js');
  const hound = buildHoundRig();
  const { createSkydiveRig } = await import('/src/skydive-rig.js');
  const rig = createSkydiveRig();
  const glove = rig.root.getObjectByName('jump-glove-right').geometry;
  const results = [];
  for (const name of ['skin', 'absolute', 'relative', 'combined', 'hound', 'glove']) {
    const robot = name === 'hound';
    const hand = name === 'glove';
    const geo = hand ? glove : robot ? hound.geometry : geometry.clone();
    const skin = robot || name === 'skin' || name === 'combined';
    const morph = !robot && name !== 'skin';
    geo.morphTargetsRelative = name === 'relative' || name === 'combined';
    if (morph && !hand) {
      for (const [channel, original] of [['position', position], ['normal', normal]]) {
        geo.morphAttributes[channel] = [1, -0.55].map((factor) => {
          const field = original.clone();
          for (let i = 0; i < field.count; i++) {
            const t = weights[4 * i + 1] / 0.65;
            const v = new T.Vector3().fromBufferAttribute(original, i);
            if (channel === 'position') { v.x += 1.15 * t * t * factor; v.z += 0.23 * factor; }
            else v.applyAxisAngle(new T.Vector3(0, 0, 1), -0.9 * t * factor);
            if (geo.morphTargetsRelative) v.sub(new T.Vector3().fromBufferAttribute(original, i));
            field.setXYZ(i, v.x, v.y, v.z);
          }
          return field;
        });
      }
    }
    const slots = robot ? hound.slots.map((slot) => slot === 'shell' ? houndArmour : slot === 'metal' ? houndMetal : detail) : material;
    const mesh = skin ? new T.SkinnedMesh(geo, slots) : new T.Mesh(geo, hand ? detail : material);
    mesh.position.set(-0.15, 1.05, 0);
    if (hand) {
      mesh.scale.setScalar(13);
      mesh.rotation.set(-0.15, 2.45, -0.5);
      mesh.position.set(0, 1.15, 0);
    } else if (robot) {
      mesh.position.set(0, 0.06, 0);
      mesh.scale.setScalar(1.7);
    }
    scene.add(mesh);
    let bones;
    if (robot) {
      bones = hound.bones.map((info) => {
        const bone = new T.Bone();
        bone.name = info.name;
        bone.position.fromArray(info.local);
        return bone;
      });
      hound.bones.forEach((info, i) => (info.parent < 0 ? mesh : bones[info.parent]).add(bones[i]));
      scene.updateMatrixWorld(true);
      mesh.bind(new T.Skeleton(bones));
    } else if (skin) {
      bones = Array.from({ length: 4 }, () => new T.Bone());
      mesh.add(bones[0]);
      bones[0].add(...bones.slice(1));
      scene.updateMatrixWorld(true);
      mesh.bind(new T.Skeleton(bones));
    }
    mesh.castShadow = true;
    const rest = await render('webgl');
    if (robot) {
      bones.find((b) => b.name === 'body').rotation.y = -0.5;
      bones.find((b) => b.name === 'head').rotation.x = -0.65;
      bones.find((b) => b.name === 'thighFL').rotation.x = 0.55;
    } else if (bones) {
      bones[1].rotation.z = -0.85;
      bones[2].rotation.x = 0.67;
      bones[3].position.y = 0.39;
    }
    if (hand) mesh.morphTargetInfluences[0] = 0.93;
    else if (morph) mesh.morphTargetInfluences.splice(0, 2, 0.81, -0.16);
    const reference = await render('webgl'), actual = await render('webgpu');
    mesh.castShadow = false;
    const refClear = await render('webgl'), gpuClear = await render('webgpu');
    const refShadow = refClear.map((v, i) => v - reference[i]);
    const gpuShadow = gpuClear.map((v, i) => v - actual[i]);
    results.push({ name, color: metrics(reference, actual), shadow: metrics(refShadow, gpuShadow),
      shadowPixels: metrics(reference, refClear).changed, posePixels: metrics(reference, rest).changed,
      gl: image(reference), gpu: image(actual), shadowImage: image(gpuShadow) });
    scene.remove(mesh);
    geo.dispose();
  }
  rig.dispose();
  // The live robot mixes WGSL armour with three-managed lights and an inert
  // cone. The guard must keep the native slot and restore the original array.
  const { installUnmigratedMaterialGuard } = await import('/src/webgpu/frame.js');
  const native = new T.MeshBasicMaterial({ color: 0xff0000 });
  const slots = [base, native, new T.ShaderMaterial()];
  const mixed = new T.Mesh(geometry, slots);
  mixed.position.y = 1;
  scene.add(mixed);
  const originalRender = gpu.render.bind(gpu);
  let sawSlots = false;
  gpu.render = (...args) => {
    sawSlots = mixed.material[0] === undefined && mixed.material[1] === native && mixed.material[2] === undefined;
    return originalRender(...args);
  };
  installUnmigratedMaterialGuard(gpu);
  gpu.render(scene, gpuCamera);
  if (!sawSlots || mixed.material !== slots) throw new Error('mixed material group routing');
  return results;
}

const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
const out = 'test-results/webgpu-world/deformation';
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('favicon')) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/deformation-test.html', (route) => route.fulfill({ contentType: 'text/html',
    body: '<link rel="icon" href="data:,"><script type="importmap">{"imports":{"three":"/vendor/three.module.js","three/webgpu":"/vendor/three.webgpu.js","three/tsl":"/vendor/three.tsl.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script>' }));
  await page.goto(`http://127.0.0.1:${port}/deformation-test.html`);
  const results = await page.evaluate(renderCases);
  await mkdir(out, { recursive: true });
  for (const { name, gl, gpu, shadowImage, ...stats } of results) {
    for (const [label, png] of Object.entries({ webgl: gl, webgpu: gpu, shadow: shadowImage })) {
      await writeFile(`${out}/${name}-${label}.png`, Buffer.from(png, 'base64'));
    }
    console.log(name, JSON.stringify(stats));
  }
  assert.equal(errors.length, 0, errors.slice(0, 3).join('\n'));
  for (const { name, color, shadow, shadowPixels, posePixels } of results) {
    assert.ok(posePixels > 500 && shadowPixels > 100, name + ' must move and cast a shadow');
    for (const stat of [color, shadow]) assert.ok(stat.mean < 1e-4 && stat.changed < 384, name + ' parity ' + JSON.stringify(stat));
  }
} finally { await browser.close(); server.close(); }
