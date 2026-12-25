// The black hole at the centre of the galaxy, in the real game.
//
//   node tools/black-hole-shots.js [--out dir] [--only arrive,near] [--hud]
//
// The first view is where a flight there ends; the others are set by distance
// (in disc radii), sine of the height over the disc, and bearing.
import { mkdir } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame } from './test-renderer.js';

const { values: a } = parseArgs({ options: {
  out: { type: 'string', default: 'test-results/black-hole-shots' }, only: { type: 'string' }, hud: { type: 'boolean' },
} });
const VIEWS = { arrive: null, near: [1.2, 0.13, 4], high: [1.9, 0.5, 1], far: [4.5, 0.1, 2.4] };
const only = a.only?.split(',');
await mkdir(a.out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
let errors = 0;
page.on('pageerror', (e) => { errors++; console.error('PAGEERROR', String(e).split('\n')[0]); });
page.on('console', (m) => {
  if (/GPUValidationError|parsing WGSL|Shader Error/.test(m.text())) { errors++; console.error('CONSOLE', m.text().slice(0, 600)); }
});
try {
  await openTestGame(page, `http://127.0.0.1:${port}/?nolock=1&nohero=1`);
  const bare = a.hud ? null : await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
  if (!await page.evaluate(() => NMS.warpToBlackHole())) throw new Error('No black hole to go to');
  await page.waitForFunction(() => NMS.system().isBlackHoleSystem && NMS.stats().state === 'space', null, { timeout: 90000 });
  await page.waitForTimeout(4000);
  for (const [name, at] of Object.entries(VIEWS)) {
    if (only && !only.includes(name)) continue;
    if (at) {
      await page.evaluate(([distance, height, bearing]) => {
        const hole = NMS.system().compactObjects[0], [x, y, z] = hole.position, d = hole.accretionRadius * distance;
        const level = Math.sqrt(1 - height * height);
        NMS.setPosition(x + d * level * Math.cos(bearing), y + d * height, z + d * level * Math.sin(bearing), x, y, z);
      }, at);
      await page.waitForTimeout(2500);
    }
    await page.screenshot({ path: `${a.out}/${name}.png` });
    console.log(name, await page.evaluate(() => {
      const { state } = NMS.stats(), hole = NMS.system().compactObjects[0], p = NMS.pos();
      const away = Math.hypot(...p.map((v, i) => v - hole.position[i]));
      return `${state}, ${(away / hole.accretionRadius).toFixed(2)} disc radii out`;
    }));
  }
  // The chart of the system draws the hole with a material of its own.
  if (!only || only.includes('chart')) {
    await bare?.evaluate((style) => style.remove());
    await page.evaluate(() => { NMS.openStarMap(); NMS.setStarMapMode('system'); });
    await page.waitForTimeout(5000);
    await page.screenshot({ path: `${a.out}/chart.png` });
  }
} finally {
  await browser.close();
  server.close();
}
if (errors) process.exitCode = 1;
