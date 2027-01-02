// What stunt-film.js does for one job. It is read anew for every job, so that it can be mended while the game runs.
import { spawn } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';

export default function takes({ page, dir, wait, errors }) {
/** In the page: everything that is still on its way. */
const PENDING = `() => { const n = {}, add = (k, v) => { v = +v; if (v > 0) n[k] = v; }, p = NMS._internals.universe.nearest?.planet ?? __shot?.planet; add('ground', !NMS.idle());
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
    const { walk } = it, by = on.clone().cross(at).normalize(); if (!it.lays(planet, walk.posLocal.clone().addScaledVector(by, 1.1), on)) return 'not laid: ' + it.where + ' ' + it.stage; await go(() => false, .2); const tell = () => `${it.stage} ${it.where} ${it.distance().toFixed(2)} m, grounded ${walk.grounded}, moves ${!!it.moves}, held ${!!it.held}`; let up = false; const told = [];
    for (let k = 0; k < 4 && !up; k++) { it.use(6); await go(() => it.stage === 'ride' || !it.stage, 14); up = it.stage === 'ride'; if (!up) { told.push(tell()); await go(() => walk.grounded, 2); } }
    if (!up) return 'never on: ' + told.join(' / '); const R = planet.surfaceRadius(at); it.put(at.clone().multiplyScalar(R), on); return 'on';
  }, job); if (up !== 'on') throw Error(up);
  await page.evaluate(() => __film.stop()); await settled(job.settle ?? 90, name); await page.evaluate(() => __film.start());
  await page.evaluate((job) => {
    const { it, way, from, Stunts } = __shot, { ride, ground } = it, rider = __shot.rider = new Stunts({ ...job, ride, ground, way, from, sport: job.sport, script: job.script ?? [] }); __shot.air = []; __shot.t = -job.lead;
    it.__rides = ride.update.bind(ride); ride.update = (dt, input) => { if (it.stage === 'ride' && dt > 2e-3) { const was = ride.grounded; rider.drive(dt, input); it.__rides(dt, input); if (was && !ride.grounded) __shot.up = [__shot.t, (ride.pos ?? ride.mass).y]; else if (!was && ride.grounded && __shot.up) { const [t, y] = __shot.up; if (__shot.t - t > .8) __shot.air.push([+t.toFixed(1), +(__shot.t - t).toFixed(2), Math.round(y - (ride.pos ?? ride.mass).y)]); } } else it.__rides(dt, input); };
    it.beganAt = it.time - 99; document.getElementById('dev-fps')?.remove();      // (somebody who knows the keys)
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
    if (errors() > 12) throw Error('the page keeps failing');
  }
  if (video) { video.stdin.end(); await over; }
  const end = await page.evaluate((job) => { const { it, rider, air } = __shot; it.ride.update = it.__rides; it.__rides = null; __film.stop(); return { air, did: rider.log.filter((l) => l.t > (job.lead ?? 3)).map((l) => [+(l.t - (job.lead ?? 3)).toFixed(1), JSON.stringify(l.trick)]), speed: Math.round(it.ride.speed), at: Math.round(rider.i * 4), wide: Math.round(rider.wide) }; }, job);
  console.log(name, JSON.stringify(end), `${drawn} pictures, ${((Date.now() - t0) / Math.max(1, drawn)).toFixed(0)} ms each`);
}
  return (job) => (job.path ? take({ lead: 3, ...job }) : look(job));
}
