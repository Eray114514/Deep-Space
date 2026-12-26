import { launchBrowser, launchHardwareBrowser, launchWebGPUHardwareBrowser, resolveSystemChromePath } from './browser.js';

// TEST_RENDERER=default exercises normal boot without a renderer query.
// Explicit GPU runs fail if the runtime silently falls back.
export const testRenderer = process.env.TEST_RENDERER || '';
if (testRenderer && !['default', 'webgl', 'webgpu'].includes(testRenderer)) {
  throw new Error('Unsupported TEST_RENDERER: ' + testRenderer);
}

// (on a machine that Windows has slowed down everything takes some times as long)
export const patience = Number(process.env.TEST_PATIENCE) || 1;

export async function launchTestBrowser(options = {}) {
  if (testRenderer === 'webgpu' || testRenderer === 'default') {
    const hardware = await launchWebGPUHardwareBrowser(options);
    if (hardware) return hardware;
    if (testRenderer === 'webgpu') throw new Error('Hardware WebGPU browser unavailable');
  }
  if (testRenderer === 'webgl') {
    const executablePath = resolveSystemChromePath();
    if (executablePath) return launchHardwareBrowser({ executablePath, ...options });
  }
  // With no explicit renderer, prefer the local GPU through system Chrome:
  // SwiftShader is 3-10x slower on the terrain/ship suites and times out on
  // some of them. Hosts without system Chrome (CI) or TEST_SOFTWARE=1 keep
  // the portable SwiftShader path.
  if (!testRenderer && process.env.TEST_SOFTWARE !== '1') {
    const hardware = await launchWebGPUHardwareBrowser(options);
    if (hardware) return hardware;
  }
  return launchBrowser(options);
}

export async function openTestGame(page, address, options) {
  const url = new URL(address);
  if (testRenderer === 'default') url.searchParams.delete('renderer');
  else if (testRenderer) url.searchParams.set('renderer', testRenderer);
  await page.goto(url.href, options);
  await page.waitForFunction(() => window.NMS?.booted, null, { timeout: 90000 * patience });
  const { rendererBackend, rendererRequested } = await page.evaluate(() => NMS.stats());
  if (testRenderer === 'default' && rendererRequested !== 'auto') throw new Error('Default boot selected ' + rendererRequested);
  const expected = testRenderer === 'webgl' ? 'webgl2' : testRenderer === 'webgpu' ? 'webgpu' : '';
  if (expected && rendererBackend !== expected) throw new Error(`Requested ${expected}, booted ${rendererBackend}`);
  console.log(`Game booted on ${rendererBackend} (requested ${rendererRequested})`);
}
