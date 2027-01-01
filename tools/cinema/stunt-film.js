// Somebody riding, in the game itself and with all that is on its screen, taken frame by frame on a clock of our own:
//
//   node tools/cinema/stunt-film.js <dir> [--size 2560x1440] [--quality cinema|ultra|high] [--idle 300]
//     takes 1.json, 2.json ... as they are dropped into <dir>, and closes after `idle` seconds without one (or at once, with a file called quit):
//     { "name", "star", "body", "sport": "board"|"ski"|"bike", "path": [[x,y,z], ...], "from": metres down it, "lead": seconds ridden before the first picture, "seconds",
//       "sun": degrees, "azimuth": degrees from the way down to the sun, "weather", "script", "carve", "top", "boost",
//       "look": [[from, to, yaw rate, pitch rate], ...], "first": [[from, to], ...], "zoom", "fps": 60, "every": n (one picture in n: to look it over), "video": true }
//   The rider is stunts.js: the same stick and keys as the player has. The camera is the game's own.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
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

/** In the page: everything that is still on its way. */
const PENDING = `() => { const n = {}, add = (k, v) => { v = +v; if (v > 0) n[k] = v; }, p = NMS._internals.universe.nearest?.planet ?? __shot?.planet; add('ground', !((NMS.surfaceWarmupState?.().ready ?? true) && NMS.idle()));
  const f = NMS._ff, plants = NMS._plants, rocks = NMS._rocks; if (f) { add('trees', f.pending?.()); const v = f.voxels; if (v && !f.suspended) add('voxels', v.packs.filter((q) => !q.whole && (q.lead || q.species?.seen || q.species?.near)).length); }
  if (plants?.planet && plants.ready) add('plants', plants.pending.size + plants.queue.length + plants.incoming.length);
  if (rocks?.planet && rocks.ready) { add('rocks', rocks.decoded.length + rocks.pendingScans); add('cells', rocks.tiers.reduce((s, t) => s + t.pending.size + t.queue.length + t.local.length, 0)); } return n; }`;
const settled = async (most, name) => { const t0 = Date.now(); let still = 0, left; while (Date.now() - t0 < most * 1000) { left = await page.evaluate(`(${PENDING})()`); still = Object.keys(left).length ? 0 : still + 1; if (still > 3) return; await wait(300); } console.log(name, 'still on its way', JSON.stringify(left)); };

/** Anything else that is to be seen: { name, eval: "js", settle: seconds, steps: [[seconds, "name of the picture", "js before it"], ...] } */
async function look(job) {
  const { name } = job; if (job.star !== undefined && (await page.evaluate(() => NMS.system().id)) !== (job.star || '0,0,0')) { await page.evaluate((id) => NMS.warpToStar(id), job.star || '0,0,0'); await page.waitForFunction((id) => NMS.system().id === id && NMS.idle(), job.star || '0,0,0', { timeout: 180000 }); }
  if (job.eval) { const said = await page.evaluate(job.eval); if (said !== undefined) console.log(name, JSON.stringify(said)?.slice(0, 1500)); } if (job.settle) await settled(job.settle, name);
  if (job.film) await page.evaluate(() => __film.start());
  for (const [secs, label, before] of job.steps ?? [[.5, 'at']]) {
    if (before) { const said = await page.evaluate(before); if (said !== undefined) console.log(name, label, JSON.stringify(said)?.slice(0, 900)); }
    if (job.film) for (let t = 0; t < secs; t += 1 / 30) await page.evaluate(() => __film.step(1000 / 30)); else await wait(secs * 1000); if (label) await page.screenshot({ path: `${dir}/shots/${name}-${label}.jpg`, type: 'jpeg', quality: 92, timeout: 60000 });
  }
  if (job.film) await page.evaluate(() => __film.stop()); if (job.say) console.log(name, JSON.stringify(await page.evaluate(job.say))?.slice(0, 2500));
}

async function take(job) {
  const { name, star = '', fps = 60, every = 1 } = job;
  if ((await page.evaluate(() => NMS.system().id)) !== (star || '0,0,0')) { await page.evaluate((id) => NMS.warpToStar(id), star || '0,0,0'); await page.waitForFunction((id) => NMS.system().id === id && NMS.idle(), star || '0,0,0', { timeout: 180000 }); }
  const said = await page.evaluate(async (job) => {
    NMS.setAdaptiveQualityLocked?.(true); const { Stunts, wayOf } = await import('/tools/cinema/stunts.js'), planets = NMS.planets(), i = planets.findIndex((p) => (p.bodyId ?? p.id) === job.body); if (i < 0) throw Error('no such world: ' + job.body);
    const planet = NMS._internals.universe.system.planets[i], way = wayOf(job.path, planet.R), from = Math.max(0, Math.round((job.from ?? 0) / 4)), at = way[from], on = way[Math.min(way.length - 1, from + 3)].clone().sub(at).normalize();
    for (const it of [NMS.bike, NMS.snowboard, NMS.skis].filter(Boolean)) { if (it.__rides) { it.ride.update = it.__rides; it.__rides = null; } it.stow(); }
    NMS.landAt(i, at.toArray(), on.toArray()); if (job.weather) NMS.setWeatherFixture(i, job.weather);
    if (job.sun !== undefined) { const up = at, side = up.clone().cross(on).normalize(), z = (job.azimuth ?? 90) * Math.PI / 180; NMS.setLocalSunAltitude(i, job.sun, { azimuthHint: on.clone().multiplyScalar(Math.cos(z)).addScaledVector(side, Math.sin(z)).toArray() }); }
    window.__shot = { planet, way, from, at, on, i, it: { board: NMS.snowboard, ski: NMS.skis, bike: NMS.bike }[job.sport], Stunts }; return { world: planets[i].name, high: Math.round(planet.surfaceRadius(at) - planet.R), wind: planet.weatherField?.fixture ?? null };
  }, job); console.log(name, JSON.stringify(said));
  await settled(job.settle ?? 150, name);
  // onto it, by the game's own steps, and there is where the ride begins
  const up = await page.evaluate(async (job) => {
    const { it, planet, at, on, way, from } = __shot, real = (ms) => new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 900 && !(it.ready && it.pool.ready !== false); i++) { it.wanted = true; it.load(); it.pool.load(); await real(40); }
    __film.start(); const go = async (until, most = 20) => { for (let i = 0; i < most * 30; i++) { if (until()) return true; await __film.step(1000 / 30); } return false; };
    const { walk } = it, by = on.clone().cross(at).normalize(); if (!it.lays(planet, walk.posLocal.clone().addScaledVector(by, 1.1), on)) return 'not laid: ' + it.where + ' ' + it.stage; await go(() => false, .2); it.use(6);
    if (!await go(() => it.stage === 'ride', 14)) return 'never on: ' + it.stage; const R = planet.surfaceRadius(at); it.put(at.clone().multiplyScalar(R), on); return 'on';
  }, job); if (up !== 'on') throw Error(up);
  await page.evaluate(() => __film.stop()); await settled(job.settle ?? 90, name); await page.evaluate(() => __film.start());
  await page.evaluate((job) => {
    const { it, way, from, Stunts } = __shot, { ride, ground } = it, rider = __shot.rider = new Stunts({ ...job, ride, ground, way, from, sport: job.sport, script: job.script ?? [] }); __shot.air = []; __shot.t = -job.lead;
    it.__rides = ride.update.bind(ride); ride.update = (dt, input) => { if (it.stage === 'ride' && dt > 2e-3) { const was = ride.grounded; rider.drive(dt, input); it.__rides(dt, input); if (was && !ride.grounded) __shot.up = [__shot.t, (ride.pos ?? ride.mass).y]; else if (!was && ride.grounded && __shot.up) { const [t, y] = __shot.up; if (__shot.t - t > .8) __shot.air.push([+t.toFixed(1), +(__shot.t - t).toFixed(2), Math.round(y - (ride.pos ?? ride.mass).y)]); } } else it.__rides(dt, input); };
    if (job.zoom) it.eye.zoomTo = job.zoom;
  }, job);
  const dt = 1000 / fps, step = (ms, t) => page.evaluate(async ([ms, t, job]) => {
    const { it } = __shot, { eye } = it; __shot.t = t; for (const [a, b, yaw, pitch = 0] of job.look ?? []) if (t >= a && t < b) { const k = Math.sin(Math.PI * (t - a) / (b - a)); eye.look(yaw * k * ms / 1000, pitch * k * ms / 1000); }
    const first = (job.first ?? []).some(([a, b]) => t >= a && t < b); if (it.stage === 'ride' && !!eye.first !== first) it.view(); await __film.step(ms); return it.stage;
  }, [ms, t, job]);
  for (let t = -(job.lead ?? 3); t < 0; t += 1 / 60) await step(1000 / 60, t);
  const video = job.video ? spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(fps / every), '-c:v', job.png === false ? 'mjpeg' : 'png', '-i', '-', '-c:v', 'libx264', '-preset', 'medium', '-crf', String(job.crf ?? 12), '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', `${dir}/${name}.mp4`], { stdio: ['pipe', 'inherit', 'inherit'] }) : null, over = video && new Promise((ok) => video.on('close', ok));
  const t0 = Date.now(), frames = Math.round(job.seconds * fps), type = video && job.png !== false ? 'png' : 'jpeg'; let drawn = 0;
  for (let k = 0; k < frames; k++) {
    const stage = await step(dt, k / fps); if (stage !== 'ride') { console.log(name, 'off it at', (k / fps).toFixed(2)); break; }
    if (k % every) continue; const picture = await page.screenshot({ type, ...(type === 'jpeg' ? { quality: 92 } : {}), timeout: 60000 }); drawn++;
    if (video) { if (!video.stdin.write(picture)) await new Promise((ok) => video.stdin.once('drain', ok)); } else writeFileSync(`${dir}/shots/${name}-${(k / fps).toFixed(2).padStart(5, '0')}.jpg`, picture);
    if (errors > 12) throw Error('the page keeps failing');
  }
  if (video) { video.stdin.end(); await over; }
  const end = await page.evaluate((job) => { const { it, rider, air } = __shot; it.ride.update = it.__rides; it.__rides = null; __film.stop(); return { air, did: rider.log.filter((l) => l.t > (job.lead ?? 3)).map((l) => [+(l.t - (job.lead ?? 3)).toFixed(1), JSON.stringify(l.trick)]), speed: Math.round(it.ride.speed), at: Math.round(rider.i * 4), wide: Math.round(rider.wide) }; }, job);
  console.log(name, JSON.stringify(end), `${drawn} pictures, ${((Date.now() - t0) / Math.max(1, drawn)).toFixed(0)} ms each`);
}
try {
  await page.goto(`http://127.0.0.1:${port}/?nolock=1&nohero=1&renderer=webgpu&time=0&lang=zh-CN&fsr=native&${a.query}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  for (let t0 = Date.now(), told = 0;;) {
    const g = await page.evaluate(() => (window.NMS?.booted ? NMS.startupGates() : { booted: false })).catch(() => ({})); if (g.systemBuilt && g.loadingCleared && g.shipPipelinesWarmed && !g.postPipelinesWarmPending && !g.surfaceBootstrapPending) break;
    const s = (Date.now() - t0) / 1000; if (s > 1200) throw Error('never begins'); if (s > told) { console.log(`${s.toFixed(0)} s`, JSON.stringify(Object.fromEntries(Object.entries(g).filter(([, v]) => v === false || v === true || v > 0))).slice(0, 400)); told += 60; } await wait(500);
  }
  console.log('live');
  for (let n = 1, since = Date.now(); Date.now() - since < Number(a.idle) * 1000 && !existsSync(`${dir}/quit`);) {
    if (!existsSync(`${dir}/${n}.json`)) { await wait(400); continue; } await wait(150); const jobs = [JSON.parse(readFileSync(`${dir}/${n}.json`, 'utf8'))].flat(), began = Date.now(); n++;
    for (const job of jobs) { try { await (job.path ? take({ lead: 3, ...job }) : look(job)); } catch (e) { console.log(job.name, 'FAILED', String(e.stack || e).slice(0, 500)); await page.evaluate(() => __film.stop()).catch(() => {}); } if (existsSync(`${dir}/quit`)) break; }
    console.log('done', n - 1, `${((Date.now() - began) / 1000).toFixed(0)} s`); since = Date.now();
  }
} finally { await browser.close(); server.close(); server.closeAllConnections?.(); }
process.exit(errors ? 1 : 0);
