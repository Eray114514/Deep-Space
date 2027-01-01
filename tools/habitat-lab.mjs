// The hero's cabin, the corridor and the lift in the game's renderer, without the game.
//   node tools/habitat-lab.mjs <out folder> [names|all] [--size 1600x900] [--jobs jobs.json] [--assets folder] [--software]
// --assets: a folder that pack.mjs wrote to, to look at before it is installed.
// --software: drawn by the processor, for when the graphics card is taken; slow, so ask for small pictures.
// Names are views of tools/habitat-lab.page.js; a job is { name: { view, ...state } } (window.lab.shoot).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';
import { chromium } from 'playwright';

const args = process.argv.slice(2), software = args.includes('--software') && !!args.splice(args.indexOf('--software'), 1), option = (name) => { const i = args.indexOf(name); return i < 0 ? null : args.splice(i, 2)[1]; };
const [w, h] = (option('--size') ?? '1600x900').split('x').map(Number), file = option('--jobs'), assets = option('--assets'), [out = 'test-results/habitat1/lab', wanted = 'all'] = args;
mkdirSync(out, { recursive: true });
const { server, port } = await startServer(0), browser = software
  ? await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--enable-features=WebGPU'] })
  : await launchWebGPUHardwareBrowser();
setTimeout(() => { console.error('too long'); process.exit(3); }, 900000).unref();
let failed = 0;
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 360 } });
  if (assets) await page.route(/\/assets\/station\/(habitat|lift)[^/]*$/, (route) => { const own = join(assets, basename(new URL(route.request().url()).pathname)); return existsSync(own) ? route.fulfill({ path: own }) : route.continue(); });
  page.on('response', (r) => { if (r.status() >= 400 && !/favicon|habitat-photo/.test(r.url())) console.log('HTTP', r.status(), r.url()); });
  page.on('pageerror', (e) => { failed++; console.log('ERROR', String(e.stack || e).slice(0, 1500)); });
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/favicon|404/.test(m.text())) console.log(m.text().slice(0, 1500)); });
  await page.goto(`http://127.0.0.1:${port}/tools/habitat-lab.html?hold`);
  await page.waitForFunction(() => window.ready, null, { timeout: software ? 300000 : 120000 });
  const views = await page.evaluate(() => Object.keys(window.lab.VIEWS));
  const jobs = file ? Object.entries(JSON.parse(readFileSync(file, 'utf8'))) : (wanted === 'all' ? views : wanted.split(',').flatMap((n) => n.endsWith('*') ? views.filter((v) => v.startsWith(n.slice(0, -1))) : [n])).map((name) => [name, { view: name }]);
  for (const [name, job] of jobs) {
    const began = Date.now(), { jpg, bad, note } = await page.evaluate(async ([j, w, h, twice]) => {
      // (by the processor the first one of a view comes out black: its programs are not there yet)
      if (twice) { await window.lab.shoot({ w, h, ...j }); await new Promise((r) => setTimeout(r, 1500)); }
      return window.lab.shoot({ w, h, ...j });
    }, [job, w, h, software]);
    for (const b of bad) { failed++; console.log('GPU', b.slice(0, 1500)); }
    writeFileSync(`${out}/${name}.jpg`, Buffer.from(jpg, 'base64')); console.log(name, ((Date.now() - began) / 1000).toFixed(1) + 's', note ?? '');
  }
} finally { await browser.close(); server.close(); }
process.exit(failed ? 1 : 0);
