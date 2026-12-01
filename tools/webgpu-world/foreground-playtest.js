// Land and capture the production foreground pass, including the scope's two
// auxiliary world draws. Neither camera nor material is replaced for this test.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { startServer } from '../server.js';
import { launchHardwareBrowser, launchWebGPUHardwareBrowser, resolveSystemChromePath } from '../browser.js';

const out = 'test-results/webgpu-world/foreground';
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
try {
  for (const backend of process.argv.slice(2).length ? process.argv.slice(2) : ['webgl', 'webgpu']) {
    const browser = backend === 'webgpu' ? await launchWebGPUHardwareBrowser()
      : await launchHardwareBrowser({ executablePath: resolveSystemChromePath() });
    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
      const errors = new Set();
      page.on('pageerror', (e) => errors.add(e.message));
      page.on('console', (m) => {
        if (/GPUValidation|Invalid .*Texture|Error while parsing WGSL|validation error/i.test(m.text())) errors.add(m.text());
      });
      await page.goto(`http://127.0.0.1:${port}/?renderer=${backend}&nohero=1&nolock=1`);
      await page.waitForFunction('window.NMS?.booted', null, { timeout: 180000 });
      await page.evaluate(() => {
        NMS.setTimeFrozen(true);
        NMS.setTime(0);
        NMS.land(0, 0, 'meadow');
        NMS.setLocalSunAltitude(0, 32);
      });
      await page.waitForFunction(() => NMS.surfaceWeaponState().rendered && NMS.surfaceWeaponState().equip === 'ready', null, { timeout: 90000 });
      await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
      await page.waitForTimeout(1800);
      await page.screenshot({ path: `${out}/pac9-${backend}.png` });
      // Same pose, same attachments. Count pixels where the coplanar markings
      // actually change the rifle, catching a reversal of the depth bias.
      const markingPixels = await page.evaluate(async () => {
        const { renderer, nodePipeline, scene, camera, surfaceWeapons } = NMS._internals;
        const T = NMS._THREE, pass = nodePipeline.foregroundPass;
        let marks;
        surfaceWeapons.models[0].group.traverse((o) => { if (o.material?.polygonOffset) marks = o; });
        const target = new T.WebGLRenderTarget(640, 360, {
          type: T.HalfFloatType, depthTexture: new T.DepthTexture(640, 360, T.FloatType),
        });
        const render = () => {
          renderer.setRenderTarget(target);
          renderer.clear();
          if (renderer.isWebGPURenderer) pass.draw(renderer, scene, camera, nodePipeline.world, target, target);
          else pass.renderLayer(renderer, target);
          return renderer.readRenderTargetPixelsAsync(target, 0, 0, 640, 360,
            renderer.isWebGPURenderer ? 0 : new Uint16Array(640 * 360 * 4));
        };
        const saved = renderer.getRenderTarget();
        const visible = marks.visible;
        let draws;
        try {
          const marked = render();
          marks.visible = false;
          draws = [marked, render()];
        } finally {
          marks.visible = visible;
          renderer.setRenderTarget(saved);
        }
        try {
          const [a, b] = await Promise.all(draws);
          let count = 0;
          for (let i = 0; i < a.length; i += 4) {
            if (Math.abs(T.DataUtils.fromHalfFloat(a[i]) - T.DataUtils.fromHalfFloat(b[i])) > 0.008) count++;
          }
          return count;
        } finally { target.dispose(); }
      });
      assert.ok(markingPixels > 20, 'PAC-9 receiver markings must pass depth testing: ' + markingPixels);
      await page.evaluate(() => NMS.surfaceWeapon(2));
      await page.waitForFunction(() => NMS.surfaceWeaponState().index === 2 && NMS.surfaceWeaponState().equip === 'ready');
      await page.mouse.move(640, 360);
      await page.mouse.down({ button: 'right' });
      await page.waitForFunction(() => NMS.surfaceWeaponState().ads && NMS.surfaceWeaponState().scopeEyeBox > 0.8);
      await page.screenshot({ path: `${out}/ads-${backend}.png` });
      const stats = await page.evaluate(async () => {
        const { renderer, nodePipeline, surfaceWeapons } = NMS._internals;
        const target = surfaceWeapons.scopeTarget;
        const data = await renderer.readRenderTargetPixelsAsync(target, 0, 0, target.width, target.height,
          renderer.isWebGPURenderer ? 0 : new Uint8Array(target.width * target.height * 4));
        const colors = new Set();
        let lit = 0;
        for (let i = 0; i < data.length; i += 4) {
          colors.add(data[i] * 65536 + data[i + 1] * 256 + data[i + 2]);
          if (Math.max(data[i], data[i + 1], data[i + 2]) > 4) lit++;
        }
        return { webgpu: !!renderer.isWebGPURenderer, lit, colors: colors.size,
          samples: nodePipeline.foregroundPass.msaaTarget?.samples || 1 };
      });
      console.log(backend, { ...stats, markingPixels }, [...errors].slice(0, 8));
      assert.equal(stats.webgpu, backend === 'webgpu');
      assert.ok(stats.lit > 16 && stats.colors > 4, 'scope must resolve scene detail');
      assert.equal(errors.size, 0);
    } finally { await browser.close(); }
  }
} finally { server.close(); }
