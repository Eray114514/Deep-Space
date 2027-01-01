// Pictures and films of the IBEX lab, as it rides.
//   node tools/ibex-lab.mjs <jobs.json> <out folder> [names]
// jobs: [{ name, begin: { d | at: a section, x, speed }, gravity, script: [[seconds, { go, steer, … }]] | 'demo', air: the same from take-off,
//          times | every: [from, to, step], from: 'air' (times are counted from take-off), cols, views: [null | { side, distance, rise, up, fov }], w, h }]
//          steps: 'on' | 'off': getting on it or off it instead, from the first moment; first: through their own eyes
//          force: one trick, begun as soon as it is off the ground
//       or { name, film: seconds, slow, … }: 60 pictures a second as one mp4, when ffmpeg is there; slow: so many times slower, and worked out as finely
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import sharp from 'sharp';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const [file, out, only] = process.argv.slice(2);
const jobs = JSON.parse(readFileSync(file, 'utf8')).filter((j) => !only || only.split(',').some((o) => (o[0] === '=' ? j.name === o.slice(1) : j.name.includes(o))));
if (out) mkdirSync(out, { recursive: true });
const { server, port } = await startServer(0), browser = await launchWebGPUHardwareBrowser(), long = Number(process.env.LAB_SECONDS || 280);
const stop = setTimeout(() => { console.error('too long'); process.exit(3); }, long * 1000); stop.unref();
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  page.on('pageerror', (e) => console.log('ERROR', String(e.stack || e).slice(0, 1500))); page.on('console', (m) => { if (process.env.LOUD || m.type() === 'error' && !/favicon/.test(m.text())) console.log(m.text().slice(0, 1500)); });
  // (another set of the same files may stand in for these, to be tried before they are put here)
  if (process.env.IBEX_OVER) await page.context().route('**/*', (r) => { const f = `${process.env.IBEX_OVER}${decodeURIComponent(new URL(r.request().url()).pathname)}`; return existsSync(f) && statSync(f).isFile() ? r.fulfill({ path: f, contentType: f.endsWith('.html') ? 'text/html' : 'text/javascript' }) : r.continue(); });
  await page.goto(`http://127.0.0.1:${port}/tools/ibex-lab.html?hold`); await page.waitForFunction(() => window.ready, null, { timeout: 90000 }); console.log('there in', Math.round(await page.evaluate(() => window.loadedIn)), 'ms');
  for (const job of jobs) {
    const { name, script = [[1, {}]], air = null, begin = {}, first = false, cols, w = 300, h = 300, views = [null], gravity = 9.8, from = null, film = 0, smear = null } = job, began = Date.now();
    const slow = job.slow || 1, dt = 1 / 60 / slow, times = film ? Array.from({ length: Math.round(film * 60 * slow) }, (_, i) => (job.after || 0) + (i + 1) * dt) : job.times || Array.from({ length: Math.round((job.every[1] - job.every[0]) / job.every[2]) + 1 }, (_, i) => job.every[0] + i * job.every[2]);
    await page.evaluate(({ begin, gravity, force, steps, first }) => { lab.gravity(gravity); lab.eye.first = first; const b = { ...begin }; if (b.at) { b.d = lab.SECTIONS[b.at].from + (b.on || 0); } lab.begin(b); lab.log.length = 0; lab.figure.steps = steps ? { kind: steps, t: 0 } : null; lab.force = force; }, { begin, gravity, force: job.force || null, steps: job.steps || null, first });
    let start = 0; if (from === 'air') start = await page.evaluate(({ script, air }) => { let t = 0; while (t < 40) { t += 1 / 60; lab.run(script, t, { air }); if (!lab.ride.grounded && lab.ride.left > .45) return t; } return -1; }, { script, air });
    const shoot = (list) => page.evaluate(async ({ script, air, list, views, w, h, smear, dt }) => { const got = []; for (const t of list) { lab.run(script, t, { air, dt }); for (const v of views) got.push(await lab.shoot(w, h, v, smear)); } return got; }, { script, air, list, views, w, h, smear, dt });
    if (film) {
      const dir = `${out}/${name}-frames`; rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }); let n = 0;
      for (let i = 0; i < times.length; i += 24) for (const p of await shoot(times.slice(i, i + 24).map((t) => t + start))) writeFileSync(`${dir}/${String(n++).padStart(5, '0')}.jpg`, Buffer.from(p, 'base64'));
      const made = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', '60', '-i', `${dir}/%05d.jpg`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', String(job.crf || 18), `${out}/${name}.mp4`]); console.log(name, n, 'pictures', made.status === 0 ? 'to a film' : 'and no ffmpeg: ' + String(made.error || made.stderr).slice(0, 200)); if (made.status === 0 && !job.keep) rmSync(dir, { recursive: true, force: true });
    } else {
      const list = await shoot(times.map((t) => t + start)), wide = cols || Math.min(8, times.length), rows = Math.ceil(times.length / wide), tiles = await Promise.all(list.map(async (p, i) => { const f = Math.floor(i / views.length), v = i % views.length, text = times[f].toFixed(2); return { input: await sharp(Buffer.from(p, 'base64')).composite([{ input: Buffer.from(`<svg width="44" height="18"><rect width="44" height="18" opacity=".5"/><text x="4" y="14" font-size="13" font-family="Consolas" fill="#fff">${text}</text></svg>`), left: 0, top: 0 }]).png().toBuffer(), left: (f % wide) * (w + 2), top: (Math.floor(f / wide) * views.length + v) * (h + 2) }; }));
      await sharp({ create: { width: wide * (w + 2) - 2, height: rows * views.length * (h + 2) - 2, channels: 3, background: '#000' } }).composite(tiles).jpeg({ quality: 88 }).toFile(`${out}/${name}.jpg`); console.log(name, tiles.length, 'pictures', ((Date.now() - began) / 1000).toFixed(1) + 's');
    }
    const told = await page.evaluate(() => ({ log: lab.log.splice(0), bad: [...new Set(lab.bad)].splice(0) })); for (const e of told.log.filter((q) => job.loud || q.kind === 'fall')) console.log('   ', JSON.stringify(e, (k, v) => typeof v === 'number' ? +v.toFixed(2) : v)); for (const b of told.bad.slice(0, 2)) console.log('GPU', b.slice(0, 1200));
  }
} finally { await browser.close(); server.close(); }
process.exit(0);
