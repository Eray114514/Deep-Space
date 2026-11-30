// Boot the WebGPU game, warp to another system, and print the first page
// errors with their stacks (diagnosis of post/transit failures after warp);
// saves a mid-transit screenshot to test-results/webgpu-spike/warp-mid.png.
//   node tools/webgpu-spike/warpprobe.js [systemId]
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';

const id = process.argv[2] || null;
const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.stack || e).split('\n').slice(0, 8).join('\n')));
await page.goto(`http://127.0.0.1:${port}/?renderer=webgpu&nolock=1&nohero=1`);
await page.waitForFunction('window.NMS?.booted', null, { timeout: 180000 });
const target = await page.evaluate((sid) => {
  const catalog = NMS._internals.universe.galaxy?.systems || NMS._internals.universe.catalog?.systems;
  const pick = sid || catalog?.[1]?.id || 'MW-0002';
  NMS.warpToStar(pick);
  return pick;
}, id);
console.log('warping to', target);
await page.waitForTimeout(6000);
await page.screenshot({ path: 'test-results/webgpu-spike/warp-mid.png' });
console.log('mid-transit', JSON.stringify(await page.evaluate(() => ({
  conduitVisible: NMS._internals.warpConduit?.group?.visible,
  world: NMS._internals.nodePipeline.world?.stats,
}))));
await page.waitForTimeout(19000);
console.log('errors', errors.length);
const seen = new Set();
for (const e of errors) { const k = e.split('\n')[0]; if (seen.has(k)) continue; seen.add(k); console.log('---\n' + e); }
await browser.close();
server.close();
