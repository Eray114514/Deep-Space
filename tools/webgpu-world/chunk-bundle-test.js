import assert from 'node:assert/strict';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';

const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
try {
  const page = await browser.newPage();
  await page.route('**/chunks.html', route => route.fulfill({ contentType: 'text/html',
    body: '<script type="importmap">{"imports":{"three":"/vendor/three.module.js","three/webgpu":"/vendor/three.webgpu.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script>' }));
  await page.goto(`http://127.0.0.1:${port}/chunks.html`);
  const result = await page.evaluate(async () => {
    const T = await import('three/webgpu');
    const { WgslWorldRenderer } = await import('/src/webgpu/world/wgsl-mesh.js');
    const renderer = new T.WebGPURenderer({ reversedDepthBuffer: true });
    await renderer.init();
    const world = new WgslWorldRenderer(renderer);
    const target = new T.RenderTarget(64, 64, { type: T.HalfFloatType,
      depthTexture: new T.DepthTexture(64, 64, T.FloatType) });
    const scene = new T.Scene();
    const camera = new T.OrthographicCamera(-2, 2, 2, -2, 0.1, 16);
    camera.position.z = 5;
    camera.updateMatrixWorld();
    const make = (x, y, tile) => {
      const material = new T.ShaderMaterial({ side: T.DoubleSide, transparent: true });
      material.forceSinglePass = false;
      material.userData.wgslWorld = {
        chunkBundles: tile, phase: 'transparent', state: { blend: 'alpha', depthWrite: true },
        code: `@vertex fn vs(@location(0) p: vec3f) -> @builtin(position) vec4f {
          return frame.projectionMatrix * object.modelViewMatrix * vec4f(p, 1);
        }
        @fragment fn fs(@builtin(front_facing) front: bool) -> @location(0) vec4f {
          return vec4f(select(vec3f(0,0,1), vec3f(1,0,0), front), 0.5);
        }`,
      };
      const mesh = new T.Mesh(new T.BoxGeometry(1.3, 1.3, 0.4), material);
      mesh.position.set(x, y, 0);
      if (tile) mesh.userData.lodMorph = 0;
      scene.add(mesh);
      return mesh;
    };
    const a = make(-0.75, 0.05, true), middle = make(0, -0.5, false), b = make(0.75, 0.05, true);
    b.geometry.isStreamedGrid = true;
    a.renderOrder = 0; middle.renderOrder = 1; b.renderOrder = 2;
    const submit = GPURenderPassEncoder.prototype.executeBundles;
    let executions = 0;
    GPURenderPassEncoder.prototype.executeBundles = function (bundles) {
      executions += bundles.length;
      return submit.call(this, bundles);
    };
    async function draw(tile, budget) {
      for (const mesh of [a, b]) mesh.material.userData.wgslWorld.chunkBundles = tile;
      scene.updateMatrixWorld(true);
      renderer.setRenderTarget(target);
      renderer.clear();
      world.beginFrame(scene, camera);
      if (budget !== undefined) world.recordingsLeft = budget;
      world.draw(scene, camera, target, 'transparent');
      const data = await renderer.readRenderTargetPixelsAsync(target, 0, 0, 64, 64);
      return new Uint16Array(data.buffer, data.byteOffset, 64 * 64 * 4).slice();
    }
    const rows = [];
    let last;
    const edits = [
      ['initial', () => {}],
      ['moving chunk', () => { a.position.y += 0.4; }],
      ['reclaimed grid', () => {
        b.geometry.dispatchEvent({ type: 'grid-cold' });
        b.position.y += 0.2;
      }],
      ['promoted buffer', () => {
        world.gpuBuffer(b.geometry.attributes.position, GPUBufferUsage.STORAGE);
        b.position.y -= 0.2;
      }],
      ['mutable vertex buffer', () => {
        const pos = b.geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) pos.setY(i, pos.getY(i) * 0.6);
        pos.needsUpdate = true;
      }],
      ['new attribute', () => {
        const pos = a.geometry.attributes.position.clone();
        for (let i = 0; i < pos.count; i++) pos.setX(i, pos.getX(i) * 0.55);
        a.geometry.setAttribute('position', pos);
      }],
      ['new index and range', () => {
        b.geometry.setIndex(b.geometry.index.clone());
        b.geometry.setDrawRange(0, 18);
      }],
      ['other object slot', () => { a.renderOrder = 3; a.position.x = 0.4; }],
      ['single pass', () => { a.material.forceSinglePass = true; b.material.forceSinglePass = true; }],
    ];
    try {
      for (const [name, edit] of edits) {
        edit();
        const first = await draw(true);
        const reference = await draw(false);
        if (name === 'initial') {
          const direct = await draw(true, 0);
          if (executions || direct.some((v,i) => v !== reference[i])) throw Error('deferred recording changed output');
          const partial = await draw(true, 1);
          if (executions !== 1 || partial.some((v,i) => v !== reference[i])) throw Error('mixed bundle/direct draw');
        }
        const before = executions;
        const replay = await draw(true);
        let different = 0, changed = 0;
        for (let i = 0; i < replay.length; i++) {
          if (replay[i] !== reference[i] || first[i] !== reference[i]) different++;
          if (last && last[i] !== reference[i]) changed++;
        }
        rows.push({ name, different, changed, bundles: executions - before });
        last = reference;
      }
    } finally {
      GPURenderPassEncoder.prototype.executeBundles = submit;
      target.dispose();
      renderer.dispose();
    }
    return rows;
  });
  console.table(result);
  for (const row of result) {
    assert.equal(row.different, 0, row.name);
    assert.equal(row.bundles, 2, row.name);
    if (row.name !== 'initial') assert.ok(row.changed > 0, row.name);
  }
} finally {
  await browser.close();
  server.close();
}
