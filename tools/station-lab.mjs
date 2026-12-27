// Pictures of Zhenhai in the game's renderer, without the game.
//   node tools/station-lab.mjs <out folder> [views of station-shots.js, or jobs.json]
// jobs: { name: { eye, look, roll, bay, sun, open, exposure, ... } } (window.shoot in station-lab.page.js)
import { mkdirSync, readFileSync } from 'node:fs';
import sharp from 'sharp';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const [out, ...asked] = process.argv.slice(2);
const DAY = [.55, .42, -.72], LOW = [.66, .62, .3], NIGHT = [-.1, .3, .95];
const views = new Function('const yardSun=21;return ' + readFileSync(new URL('./station-shots.js', import.meta.url), 'utf8').match(/const zhenhai = (\{[\s\S]*?\n\});/)[1])();
const jobs = [];
for (const a of asked.flatMap(a => a.endsWith('.json') ? [a] : a.split(','))) {
  if (a.endsWith('.json')) { jobs.push(...Object.entries(JSON.parse(readFileSync(a, 'utf8'))).map(([name, job]) => [name, job.view ? { ...view(job.view), ...job } : job])); continue; }
  const [name, light] = a.split(':');
  jobs.push([a.replace(':', '-'), { ...view(name), ...light === 'night' ? { sun: NIGHT } : {} }]);
}
function view(name) {
  const [eye, look, roll = 0, time = 0, , bay, open = 0] = views[name];
  return { eye, look, roll, bay: !!bay, open, sun: time === 21 ? LOW : time ? NIGHT : DAY };
}
mkdirSync(out, { recursive: true });
const { server, port } = await startServer(0), browser = await launchWebGPUHardwareBrowser();
const t0 = Date.now(), since = () => ((Date.now() - t0) / 1000).toFixed(1) + 's';
setTimeout(() => { console.error('too long'); process.exit(3); }, 900000).unref();
try {
  const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
  page.on('response', r => { if (r.status() >= 400 && !r.url().endsWith('favicon.ico')) console.log('HTTP', r.status(), r.url()); });
  page.on('pageerror', e => console.log('ERROR', String(e.stack || e).slice(0, 1500)));
  page.on('console', m => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) console.log(m.text().slice(0, 900)); });
  await page.goto(`http://127.0.0.1:${port}/tools/station-lab.html?vgpages=0&vg=0`);
  await page.waitForFunction(() => window.ready, null, { timeout: 300000 });
  console.log('ready', since(), JSON.stringify(await page.evaluate(() => window.meta)));
  for (const [name, job] of jobs) {
    const { png, bad } = await page.evaluate(j => window.shoot(j), job);
    for (const b of bad) console.log('GPU', b.slice(0, 1200));
    await sharp(Buffer.from(png, 'base64')).jpeg({ quality: 92 }).toFile(`${out}/${name}.jpg`);
    console.log(name, since());
  }
} finally { await browser.close(); server.close(); }
process.exit(0);
