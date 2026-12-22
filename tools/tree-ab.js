// A/B the tree models in the game: frame rate and screenshots of the same
// woodland views with the committed tree generator and with the working copy,
// loaded alternately in one browser so background load falls on both alike.
//
//   node tools/tree-ab.js --site-report test-results/.../report.json [--out dir]
//     [--rounds 2] [--only new|old] [--true-width] [--quality ultra]
//
// The committed generator is read with `git show HEAD:<file>` and served to the
// page in place of the working files; nothing on disk changes.
// --true-width serves the tree placement shader without the widening it gives
// trees inside a grove (width x (1 + 0.85 cover)), to see the models at the
// proportions they were grown with. It is a preview, not a proposal for how
// to place them.
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import { startServer } from './server.js';
import { resolveSystemChromePath } from './browser.js';

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const OUT = option('out', 'test-results/tree-ab');
const ROUNDS = Number(option('rounds', 2));
const ONLY = option('only', '');
const site = JSON.parse(await readFile(option('site-report', ''), 'utf8')).site;

const TREE_FILES = /^src\/vegetation\/(procgen\/[\w-]+|tree-species|tree-atlas|field-species|leaf-\w+)\.js$|^assets\/surfaces\/leaf\/.+\.webp$/;
const git = (...list) => execFileSync('git', list, { maxBuffer: 1 << 26 });
const committed = new Map(git('ls-tree', '-r', '--name-only', 'HEAD', 'src/vegetation', 'assets/surfaces').toString().split('\n')
  .filter((file) => TREE_FILES.test(file)).map((file) => [file, git('show', `HEAD:${file}`)]));

const flight = (metres, pitch) => {
  const altFactor = (site.terrainRadius - site.R + metres) / site.R;
  return `NMS.shipVisible(false); NMS.teleport(0, ${altFactor}, ${JSON.stringify({ dir: site.dir, horizon: true, pitch })})`;
};
const SCENES = [
  ['settle', flight(400, -0.14)],
  ['canopy-60m', flight(60, -0.3)],
  ['eye-level', flight(2.2, 0)],
  ['eye-level-up', flight(2.2, 0.35)],
  ['down-400m', flight(400, -1.44)],
];

const { server, port } = await startServer(0);
const executablePath = process.env.PLAYWRIGHT_EXECUTABLE_PATH || resolveSystemChromePath();
if (!executablePath) throw new Error('No system Chrome/Edge found; set PLAYWRIGHT_EXECUTABLE_PATH');
const browser = await chromium.launch({
  executablePath, headless: true,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl', '--enable-webgpu'],
});

async function run(variant, round) {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const errors = [];
  page.on('pageerror', (error) => { errors.push(String(error)); console.error('PAGEERROR:', String(error).split('\n')[0]); });
  if (variant === 'old') {
    for (const [file, body] of committed) {
      await page.route(`**/${file}*`, (route) => route.fulfill({ body, contentType: file.endsWith('.webp') ? 'image/webp' : 'text/javascript; charset=utf-8' }));
    }
  }
  if (flag('true-width')) {
    const file = 'src/webgpu/world/vegetation-placement-wgsl.js';
    const source = (await readFile(file, 'utf8')).replace('width=scale*(1.0+0.85*crowd);', 'width=scale;');
    await page.route(`**/${file}*`, (route) => route.fulfill({ body: source, contentType: 'text/javascript; charset=utf-8' }));
  }
  const quality = option('quality', '');
  await page.goto(`http://127.0.0.1:${port}/?nohero=1&weather=clear${quality ? '&quality=' + quality : ''}`);
  await page.waitForFunction('window.NMS && window.NMS.booted', null, { timeout: 180000 });
  await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
  await page.evaluate(`NMS.land(0, 0, 'meadow')`);
  await page.waitForTimeout(500);
  await page.evaluate('NMS.setSunAltitude(0, 38); NMS.setTimeFrozen(true)');
  const dir = `${OUT}/${variant}`;
  await mkdir(dir, { recursive: true });
  const rows = {};
  for (const [name, js] of SCENES) {
    await page.evaluate(js);
    try { await page.waitForFunction('window.NMS.idle()', null, { timeout: 90000 }); } catch { console.warn(name, 'settle timeout'); }
    await page.waitForTimeout(2500);
    if (name === 'settle') continue;
    if (round === 0) await page.screenshot({ path: `${dir}/${name}.png` });
    rows[name] = await page.evaluate(() => new Promise((resolve) => {
      let frames = 0; const start = performance.now();
      const tick = () => { frames++; if (performance.now() - start < 4000) requestAnimationFrame(tick); else resolve(frames / 4); };
      requestAnimationFrame(tick);
    }));
  }
  const flora = await page.evaluate(() => {
    const trees = NMS._ff?.planet?.flora;
    return trees ? { ms: NMS._ff.debugStats?.().extraSpeciesBuildMs, species: trees.trees.kinds.map((s) => s.name) } : null;
  });
  await page.close();
  console.log(variant, 'round', round, JSON.stringify(rows), JSON.stringify(flora), errors.length ? `errors: ${errors.length}` : '');
  return rows;
}

const variants = ONLY ? [ONLY] : ['old', 'new'];
const results = Object.fromEntries(variants.map((v) => [v, []]));
try {
  for (let round = 0; round < ROUNDS; round++) for (const variant of variants) results[variant].push(await run(variant, round));
} finally {
  await browser.close();
  server.close();
}
const summary = {};
for (const variant of variants) {
  summary[variant] = {};
  for (const [name] of SCENES.slice(1)) {
    const values = results[variant].map((r) => r[name]).sort((a, b) => a - b);
    summary[variant][name] = { median: values[Math.floor(values.length / 2)], runs: values };
  }
}
console.log(JSON.stringify(summary, null, 1));
await writeFile(`${OUT}/fps.json`, JSON.stringify({ site, trueWidth: flag('true-width'), rounds: ROUNDS, summary }, null, 2));
