// Dump the cloud and atmosphere pass uniforms on WebGL and WebGPU at the same
// deterministic pose and print the ones that differ (in-game wiring check for
// ported passes whose replay parity already passed).
//   node tools/webgpu-spike/uniformdiff.js [orbit|ground]
import { startServer } from '../server.js';
import { launchHardwareBrowser, launchWebGPUHardwareBrowser, resolveSystemChromePath } from '../browser.js';

const view = process.argv[2] || 'orbit';
const VIEWS = {
  orbit: `NMS.teleport(0, 0.13, { horizon: true, pitch: -0.27 })`,
  ground: `NMS.land(0, 0, 'meadow')`,
};

async function dump(backend) {
  const { server, port } = await startServer(0);
  const browser = backend === 'webgpu'
    ? await launchWebGPUHardwareBrowser()
    : await launchHardwareBrowser({ executablePath: resolveSystemChromePath() });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.goto(`http://127.0.0.1:${port}/?renderer=${backend}&nolock=1&nohero=1`);
  await page.waitForFunction('window.NMS?.booted', null, { timeout: 120000 });
  await page.evaluate(VIEWS[view]);
  await page.waitForTimeout(5000);
  const result = await page.evaluate(() => {
    const p = NMS._internals.nodePipeline;
    const ser = (v) => {
      if (v == null) return null;
      if (typeof v === 'number' || typeof v === 'boolean') return +(+v).toPrecision(5);
      if (v.isVector2 || v.isVector3 || v.isVector4 || v.isColor) return v.toArray().map((x) => +x.toPrecision(5));
      if (v.isMatrix3 || v.isMatrix4) return v.elements.map((x) => +x.toPrecision(4));
      if (v.isTexture) return `tex:${v.name || v.constructor.name}:${v.image?.width ?? '?'}x${v.image?.height ?? '?'}`;
      if (Array.isArray(v)) return v.slice(0, 8).map((x) => (typeof x === 'number' ? +x.toPrecision(5) : ser(x)));
      return typeof v;
    };
    const take = (u) => Object.fromEntries(Object.entries(u || {}).map(([k, o]) => [k, ser(o?.value)]));
    const cloud = p.cloudPass;
    const air = p.atmospherePass;
    const cloudU = {};
    for (const [name, value] of Object.entries(cloud || {})) {
      const u = value?.material?.uniforms || value?.uniforms;
      if (u && typeof u === 'object' && !value.isTexture) Object.assign(cloudU, Object.fromEntries(Object.entries(take(u)).map(([k, v]) => [`${name}.${k}`, v])));
    }
    return {
      cloudEnabled: cloud?.enabled, airEnabled: air?.enabled,
      cloudPlanet: cloud?.activePlanet?.name ?? null, airPlanet: air?.activePlanet?.name ?? null,
      air: take(air?.material?.uniforms || air?.uniforms),
      cloud: cloudU,
    };
  });
  await browser.close();
  server.close();
  return result;
}

const gl = await dump('webgl');
const gpu = await dump('webgpu');
console.log('enabled gl', gl.cloudEnabled, gl.airEnabled, gl.cloudPlanet, gl.airPlanet, '| gpu', gpu.cloudEnabled, gpu.airEnabled, gpu.cloudPlanet, gpu.airPlanet);
const close = (a, b) => {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-3 * Math.max(1, Math.abs(a), Math.abs(b));
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => close(x, b[i]));
  return JSON.stringify(a) === JSON.stringify(b);
};
for (const group of ['air', 'cloud']) {
  const keys = new Set([...Object.keys(gl[group]), ...Object.keys(gpu[group])]);
  for (const k of [...keys].sort()) {
    // WebGPU passes nest uniforms under different holders; compare by leaf name.
    const leaf = k.split('.').pop();
    const a = gl[group][k] ?? Object.entries(gl[group]).find(([kk]) => kk.endsWith('.' + leaf))?.[1];
    const b = gpu[group][k] ?? Object.entries(gpu[group]).find(([kk]) => kk.endsWith('.' + leaf))?.[1];
    if (!close(a, b)) console.log(group, k, '\n  gl ', JSON.stringify(a)?.slice(0, 160), '\n  gpu', JSON.stringify(b)?.slice(0, 160));
  }
}
