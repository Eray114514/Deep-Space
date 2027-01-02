// Somebody riding, in the game itself and with all that is on its screen, taken frame by frame on a clock of our own:
//
//   node tools/cinema/stunt-film.js <dir> [--size 2560x1440] [--quality cinema|ultra|high] [--idle 300]
//     takes 1.json, 2.json ... as they are dropped into <dir>, and closes after `idle` seconds without one (or at once, with a file called quit):
//     { "name", "star", "body", "sport": "board"|"ski"|"bike", "path": [[x,y,z], ...], "from": metres down it, "lead": seconds ridden before the first picture, "seconds",
//       "sun": degrees, "azimuth": degrees from the way down to the sun, "weather", "script", "carve", "top", "boost",
//       "look": [[from, to, yaw rate, pitch rate], ...], "first": [[from, to], ...], "zoom", "cam": [[second, how far off, degrees round, degrees down], ...], "fps": 60, "every": n (one picture in n: to look it over), "video": true }
//   The rider is stunts.js: the same stick and keys as the player has. The camera is the game's own.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { GRAPHICS_SETTINGS_KEY } from '../../src/graphics-settings.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';
import { startServer } from '../server.js';
import { captureSettings } from './quality.js';

const { values: a, positionals: [dir] } = parseArgs({ allowPositionals: true, options: { size: { type: 'string', default: '2560x1440' }, quality: { type: 'string', default: 'cinema' }, idle: { type: 'string', default: '300' }, query: { type: 'string', default: '' } } });
const [width, height] = a.size.split('x').map(Number), wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
await mkdir(`${dir}/shots`, { recursive: true });
const { server, port } = await startServer(0, { cacheAssets: true }), browser = await launchWebGPUHardwareBrowser({ args: ['--mute-audio'] }), page = await browser.newPage({ viewport: { width, height } }); let errors = 0;
page.on('pageerror', (e) => { errors++; console.error('PAGEERROR', String(e.stack || e).split('\n').slice(0, 5).join(' | ')); });
page.on('console', (m) => { if (m.type() === 'error' || /validation|parsing WGSL|Missing text/i.test(m.text())) { if (/favicon|404/.test(m.text())) return; errors++; console.error('CONSOLE', m.text().slice(0, 500)); } });
await page.route('**/tools/cinema/stunts.js*', (r) => r.fulfill({ contentType: 'text/javascript', body: readFileSync(fileURLToPath(new URL('./stunts.js', import.meta.url)), 'utf8') }));
await page.addInitScript(({ saved, profile, key }) => {
  localStorage.setItem(key, JSON.stringify(saved)); if (profile) window.__NMS_CAPTURE__ = { profile, busy: 0 };
  // (how many threads are about, by name: a world that is left should take its own along)
  const live = window.__threads = {}, Made = window.Worker; window.Worker = new Proxy(Made, { construct(T, args) {
    const it = new T(...args), name = String(args[0]).split('/').pop().split('?')[0]; live[name] = (live[name] ?? 0) + 1; const end = it.terminate.bind(it); let over = false; it.terminate = () => { if (!over) { over = true; live[name]--; } end(); }; return it;
  } });
  const real = performance.now.bind(performance), raf = window.requestAnimationFrame.bind(window), later = window.setTimeout.bind(window), never = window.clearTimeout.bind(window), moved = new WeakMap(); let n = 1e9;
  // Inside a step the clock creeps on, never past the next. What the page does by itself (its styles, what it puts off till later) goes by the same clock.
  const film = window.__film = { on: false, now: 0, step0: 0, size: 16, queue: [], waits: new Map(), real,
    start() { if (!film.on) { film.now = film.step0 = real(); film.on = true; } },
    stop() { film.on = false; for (const f of film.queue.splice(0)) raf(f); for (const [, w] of film.waits) later(w.run, 0); film.waits.clear(); for (const m of document.getAnimations()) if (moved.has(m)) m.play(); },
    clock() { return film.now + film.size * (1 - Math.exp((film.step0 - real()) / film.size)); },
    async step(ms) {
      film.now += ms; film.size = ms; film.step0 = real(); for (const [id, w] of [...film.waits]) if (w.at <= film.now) { film.waits.delete(id); w.run(); }
      for (const f of film.queue.splice(0)) f(film.now);
      const until = real() + 20000; while (!film.queue.length && real() < until) await new Promise((r) => later(r, 0));
      for (const m of document.getAnimations()) { const t = moved.get(m) ?? 0; if (!moved.has(m)) { m.pause(); moved.set(m, 0); } try { const end = m.effect?.getComputedTiming().endTime ?? Infinity; if (t + ms >= end) m.finish(); else m.currentTime = t + ms; moved.set(m, t + ms); } catch { /* (gone meanwhile) */ } }
      await Promise.race([new Promise(raf), new Promise((r) => later(r, 3000))]);
    } };
  performance.now = () => (film.on ? film.clock() : real()); window.requestAnimationFrame = (f) => (film.on ? film.queue.push(f) : raf(f));
  window.setTimeout = (f, ms, ...rest) => { if (!film.on || !(ms >= 250) || typeof f !== 'function') return later(f, ms, ...rest); const id = ++n; film.waits.set(id, { at: film.now + ms, run: () => f(...rest) }); return id; };
  window.clearTimeout = (id) => { if (!film.waits.delete(id)) never(id); };
}, { ...captureSettings(a.quality), key: GRAPHICS_SETTINGS_KEY });

try {
  await page.goto(`http://127.0.0.1:${port}/?nolock=1&nohero=1&renderer=webgpu&time=0&lang=zh-CN&fsr=native&${a.query}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  for (let t0 = Date.now(), told = 0;;) {
    const s = (Date.now() - t0) / 1000, g = await page.evaluate(() => (window.NMS?.booted ? NMS.startupGates() : { booted: false })).catch(() => ({})); if (g.systemBuilt && g.loadingCleared && (g.shipPipelinesWarmed || s > 240) && !g.postPipelinesWarmPending && !g.surfaceBootstrapPending) break;
    if (s > 1200) throw Error('never begins'); if (s > told) { console.log(`${s.toFixed(0)} s`, JSON.stringify(Object.fromEntries(Object.entries(g).filter(([, v]) => v === false || v === true || v > 0))).slice(0, 400)); told += 60; } await wait(500);
  }
  console.log('live');
  for (let n = 1, since = Date.now(); Date.now() - since < Number(a.idle) * 1000 && !existsSync(`${dir}/quit`);) {
    if (!existsSync(`${dir}/${n}.json`)) { await wait(400); continue; } await wait(150); const jobs = [JSON.parse(readFileSync(`${dir}/${n}.json`, 'utf8'))].flat(), began = Date.now(); n++;
    for (const job of jobs) { if (existsSync(`${dir}/quit`)) break; try { const file = new URL('./stunt-take.js', import.meta.url); file.searchParams.set('at', statSync(fileURLToPath(new URL('./stunt-take.js', import.meta.url))).mtimeMs); await (await import(file)).default({ page, dir, wait, errors: () => errors })(job); } catch (e) { console.log(job.name, 'FAILED', String(e.stack || e).slice(0, 500)); await page.evaluate(() => __film.stop()).catch(() => {}); } if (existsSync(`${dir}/quit`)) break; }
    console.log('done', n - 1, `${((Date.now() - began) / 1000).toFixed(0)} s`); since = Date.now();
  }
} finally { await browser.close(); server.close(); server.closeAllConnections?.(); }
process.exit(errors ? 1 : 0);
