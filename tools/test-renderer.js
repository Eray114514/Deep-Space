import { launchBrowser, launchWebGPUHardwareBrowser } from './browser.js';

// TEST_RENDERER=default exercises normal boot without a renderer query, and
// TEST_RENDERER=webgpu insists on a real graphics card.
export const testRenderer = process.env.TEST_RENDERER || '';
if (testRenderer && !['default', 'webgpu'].includes(testRenderer)) {
  throw new Error('Unsupported TEST_RENDERER: ' + testRenderer);
}

// (on a machine that Windows has slowed down everything takes some times as long)
export const patience = Number(process.env.TEST_PATIENCE) || 1;

// The game needs a graphics card, which the system's Chrome or Edge reaches.
// Without one, or with TEST_SOFTWARE=1, the processor draws: slowly, and only
// for a page that asks for it by name (?renderer=webgpu).
export const softwareRenderer = process.env.TEST_SOFTWARE === '1' && testRenderer !== 'webgpu';

export async function launchTestBrowser(options = {}) {
  if (!softwareRenderer) {
    const hardware = await launchWebGPUHardwareBrowser(options);
    if (hardware) return hardware;
    if (testRenderer === 'webgpu') throw new Error('Hardware WebGPU browser unavailable');
  }
  return launchBrowser({ ...options, args: ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', ...options.args ?? []] });
}

export async function openTestGame(page, address, options) {
  const url = new URL(address);
  if (testRenderer === 'default') url.searchParams.delete('renderer');
  else if (testRenderer || softwareRenderer) url.searchParams.set('renderer', 'webgpu');
  await page.goto(url.href, { timeout: 30000 * patience, ...options });
  await page.waitForFunction(() => window.NMS?.booted, null, { timeout: 90000 * patience });
  const { rendererBackend, rendererRequested } = await page.evaluate(() => NMS.stats());
  if (testRenderer === 'default' && rendererRequested !== 'auto') throw new Error('Default boot selected ' + rendererRequested);
  if (rendererBackend !== 'webgpu') throw new Error(`Booted on ${rendererBackend}`);
  console.log(`Game booted on ${rendererBackend} (requested ${rendererRequested})`);
}
