// What stunt-film.js does for one job. It is read anew for every job, so that it can be mended while the game runs.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';

export default function takes({ page, dir, wait, errors }) {
/** In the page: everything that is still on its way. */
const PENDING = `() => { const n = {}, add = (k, v) => { v = +v; if (v > 0) n[k] = v; }, p = NMS._internals.universe.nearest?.planet ?? window.__shot?.planet; add('ground', !NMS.idle()); add('programs', window.__owed?.count); add('hidden', window.__shot?.planet?.group.visible === false);
  const f = NMS._ff, plants = NMS._plants, rocks = NMS._rocks; if (f) { add('trees', f.pending?.()); const v = f.voxels; if (v && !f.suspended) add('voxels', v.packs.filter((q) => !q.whole && (q.lead || q.species?.seen || q.species?.near)).length); }
  if (plants?.planet && plants.ready) add('plants', plants.pending.size + plants.queue.length + plants.incoming.length);
  if (rocks?.planet && rocks.ready) { add('rocks', rocks.decoded.length + rocks.pendingScans); add('cells', rocks.tiers.reduce((s, t) => s + t.pending.size + t.queue.length + t.local.length, 0)); } return n; }`;
const settled = async (most, name, held) => { const t0 = Date.now(); let still = 0, left; while (Date.now() - t0 < most * 1000) { if (held) await page.evaluate(() => __shot.start()); left = await page.evaluate(`(${PENDING})()`); still = Object.keys(left).length ? 0 : still + 1; if (still > 3) return; await wait(300); } console.log(name, 'still on its way', JSON.stringify(left)); };

/** Anything else that is to be seen: { name, eval: "js", settle: seconds, steps: [[seconds, "name of the picture", "js before it"], ...] } */
async function look(job) {
  const { name } = job; if (job.star !== undefined && (await page.evaluate(() => NMS.system().id)) !== (job.star || '0,0,0')) { await page.evaluate(async (id) => { for (let i = 0; i < 600 && NMS.state === 'warp'; i++) await new Promise((r) => setTimeout(r, 300)); NMS.teleport(0, 1.4, {}); await new Promise((r) => setTimeout(r, 1500)); return NMS.warpToStar(id); }, job.star || '0,0,0'); await page.waitForFunction((id) => NMS.system().id === id && NMS.state !== 'warp' && NMS.planets().length && NMS.idle(), job.star || '0,0,0', { timeout: 600000 }); }
  if (job.eval) { const said = await page.evaluate(job.eval); if (said !== undefined) console.log(name, JSON.stringify(said)?.slice(0, 1500)); } if (job.settle) await settled(job.settle, name);
  if (job.film) await page.evaluate(() => __film.start());
  for (const [secs, label, before] of job.steps ?? [[.5, 'at']]) {
    if (before) { const said = await page.evaluate(before); if (said !== undefined) console.log(name, label, JSON.stringify(said)?.slice(0, 900)); }
    if (job.film) for (let t = 0; t < secs; t += 1 / 30) await page.evaluate(() => __film.step(1000 / 30)); else await wait(secs * 1000); if (label) await page.screenshot({ path: `${dir}/shots/${name}-${label}.jpg`, type: 'jpeg', quality: 92, timeout: 60000 });
  }
  if (job.film) await page.evaluate(() => __film.stop()); if (job.say) console.log(name, JSON.stringify(await page.evaluate(job.say))?.slice(0, 2500));
}

async function take(job) {
  const { name, star = '' } = job;
  await page.evaluate(() => { if (window.__made) return; const made = window.__made = {}, T0 = window.Worker; window.Worker = new Proxy(T0, { construct(T, args) { const n = String(args[0]).split('/').pop().split('?')[0]; made[n] = (made[n] ?? 0) + 1; if (made[n] === 300) console.error('made 300 times: ' + n + ' ' + new Error().stack); return new T(...args); } }); });
  if ((await page.evaluate(() => NMS.system().id)) !== (star || '0,0,0')) { await page.evaluate(async (id) => { for (let i = 0; i < 600 && NMS.state === 'warp'; i++) await new Promise((r) => setTimeout(r, 300)); NMS.teleport(0, 1.4, {}); await new Promise((r) => setTimeout(r, 1500)); return NMS.warpToStar(id); }, star || '0,0,0'); await page.waitForFunction((id) => NMS.system().id === id && NMS.state !== 'warp' && NMS.planets().length && NMS.idle(), star || '0,0,0', { timeout: 600000 }); }
  await page.evaluate(async () => { window.__owed = (await import('/src/webgpu/shader-lease.js')).programsComing; });      // (ground whose program is not made yet is not drawn at all)
  const said = await page.evaluate(async (job) => {
    NMS.setAdaptiveQualityLocked?.(true); const { Stunts, wayOf } = await import('/tools/cinema/stunts.js'), find = () => NMS.planets().findIndex((p) => (p.bodyId ?? p.id) === job.body); for (let k = 0; k < 2000 && find() < 0; k++) await new Promise((r) => setTimeout(r, 300));      // (the worlds of a system come one after the other)
    const planets = NMS.planets(), i = find(); if (i < 0) throw Error('no such world: ' + job.body + ' in ' + NMS.system().id + ' ' + planets.map((p) => p.bodyId ?? p.id).join(' '));
    const planet = NMS._internals.universe.system.planets[i], way = wayOf(job.path, planet.R), from = Math.max(0, Math.round((job.from ?? 0) / 4)), { begin } = job, v3 = (a) => way[0].clone().fromArray(a), at = way[begin ? Math.max(0, Math.min(from, Math.floor(begin.i))) : from], on = begin ? v3(begin.on) : way[Math.min(way.length - 1, from + 3)].clone().sub(at).normalize();
    for (const it of [NMS.bike, NMS.snowboard, NMS.skis].filter(Boolean)) { if (it.__rides) { it.ride.update = it.__rides; it.__rides = null; } it.stow(); }
    NMS.landAt(i, at.toArray(), on.toArray()); if (job.weather) NMS.setWeatherFixture(i, job.weather);
    // the sun so high, so far round from where it goes, on such a day after the first: the clouds are another day's. Asked for twice it is the very same moment.
    const { nav } = NMS._internals, hours = {}; let first = null;
    window.__sun = (high, round, day = 0, exact = null) => {
      const key = `${high}_${round}_${day}${exact === null ? '' : '_' + exact}`; if (exact !== null) hours[key] = exact; const to = hours[key] ?? (first !== null && day ? first + day * (planet.spec?.rotationPeriodHours || 24) : null), side = at.clone().cross(on).normalize(), z = round * Math.PI / 180;
      if (to !== null) { const here = planet.worldPositionToLocal(nav.pos, at.clone()), turned = planet.frameOrientation.clone().invert().multiply(nav.quat); NMS.setTime(to); planet.localPositionToWorld(here, nav.pos); nav.quat.copy(planet.frameOrientation).multiply(turned); if (to === hours[key]) return to; }
      const set = NMS.setLocalSunAltitude(i, high, { azimuthHint: on.clone().multiplyScalar(Math.cos(z)).addScaledVector(side, Math.sin(z)).toArray() }); hours[key] ??= set.hours; first ??= set.hours; return +set.hours.toFixed(3);
    };
    if (job.hours !== undefined) hours[`${job.sun}_${job.azimuth ?? 90}_${job.day ?? 0}`] = first = job.hours;      // (a moment that is known already)
    if (job.sun !== undefined) __sun(job.sun, job.azimuth ?? 90, job.day);
    const when = job.sun !== undefined ? hours[`${job.sun}_${job.azimuth ?? 90}_${job.day ?? 0}`] : undefined;
    window.__shot = { planet, way, from, at, on, i, it: { board: NMS.snowboard, ski: NMS.skis, bike: NMS.bike }[job.sport], Stunts }; return { world: planets[i].name, when, high: Math.round(planet.surfaceRadius(at) - planet.R), wind: planet.weatherField?.fixture ?? null };
  }, job); console.log(name, JSON.stringify(said)); console.log(name, 'threads', JSON.stringify(await page.evaluate(() => Object.fromEntries(Object.entries(window.__threads ?? {}).filter(([, n]) => n).sort((a, b) => b[1] - a[1])))));
  await settled(job.settle ?? 150, name);
  // onto it, by the game's own steps, and there is where the ride begins
  const up = await page.evaluate(async (job) => {
    const { it, planet, at, on, way, from } = __shot, real = (ms) => new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 900 && !(it.ready && it.pool.ready !== false); i++) { it.wanted = true; it.load(); it.pool.load(); await real(40); }
    // (her own way of standing aside, done: out of the picture, and there when she is called)
    if (!job.ship) Object.assign(NMS._internals.ship, { landingPose: null, orbitalStandby: true, hoverMode: null, parkedLocal: null, parkedLocalQuat: null, parkedPosUniv: null, parkAmt: 0 }), NMS.shipVisible(false), NMS._internals.ship.group.position.addScaledVector(at, 4e4);
    __film.start(); const go = async (until, most = 20) => { for (let i = 0; i < most * 30; i++) { if (until()) return true; await __film.step(1000 / 30); } return false; };
    const { walk } = it, by = on.clone().cross(at).normalize(); const lays = () => it.lays(planet, walk.posLocal.clone().addScaledVector(by, 1.1), on); if (!lays() && (it.stow(), !lays())) return 'not laid: ' + it.where + ' ' + it.stage; await go(() => false, .2); const tell = () => `${it.stage} ${it.where} ${it.distance().toFixed(2)} m, grounded ${walk.grounded}, moves ${!!it.moves}, held ${!!it.held}`; let up = false; const told = [];
    for (let k = 0; k < 6 && !up; k++) { if (it.held || it.moves) { told.push(`${it.work?.kind} at ${it.work?.t?.toFixed(1)}`); await go(() => !it.held && !it.moves, 25); } if (it.where !== 'ground' && it.where !== 'snow') { it.due = null; if (!it.lays(planet, walk.posLocal.clone().addScaledVector(by, 1.1), on)) { told.push('not laid again: ' + it.where); await go(() => false, 1); continue; } await go(() => false, .2); } it.use(6); await go(() => it.stage === 'ride' || !it.stage, 14); up = it.stage === 'ride'; if (!up) { told.push(tell()); await go(() => walk.grounded, 2); } }
    if (!up) return 'never on: ' + told.join(' / '); const R = planet.surfaceRadius(at); const { begin } = job;
    // (begun in the middle of a ride: at the place, and with the speed, that it has there on paper)
    __shot.start = !begin ? () => it.put(at.clone().multiplyScalar(R), on) : () => { const { ride } = it, p = at.clone().fromArray(begin.at); it.put(p.multiplyScalar(planet.surfaceRadius(p)), on); ride.vel.copy(ride.travel).multiplyScalar(begin.speed); ride.speed = begin.speed; if (ride.wheels) { ride.charge = begin.charge; for (const w of ride.wheels) w.rate = begin.speed / .37; } else ride.fuel = begin.charge; };
    // (no mark is left on the ground of a ride that went wrong: where there is no air it would stay there for good, beside the next)
    const put = __shot.start; __shot.start = () => { NMS.bike?.tracks?.clear?.(); put(); };
    __shot.start(); return 'on';
  }, job); if (up !== 'on') throw Error(up);
  await ride(job);
  // and again at once, as a film, under the sun that is asked for (<dir>/<name>.say.json: { sun, azimuth, skip, ... }); what is here need not be waited for twice
  if (!job.then) return; const said2 = `${dir}/${name}.say.json`; console.log(name, 'asks'); for (let t = 0; t < (job.patience ?? 240) && !existsSync(said2); t++) await wait(1000);
  if (!existsSync(said2)) { console.log(name, 'not answered'); return; } const more = JSON.parse(readFileSync(said2, 'utf8')); renameSync(said2, `${said2}.done`); if (more.skip) { console.log(name, 'left out'); return; } const next = { ...job, ...job.then, suns: [], ...more, name: `F-${name}` };
  console.log(next.name, 'at', await page.evaluate((a) => __sun(...a), [next.sun, next.azimuth, next.day ?? 0])); await ride(next);
}

async function ride(job) {
  const { name, fps = 60, every = 1 } = job;
  const failed = errors(), whole = page.__full ??= page.viewportSize(), full = job.size ?? whole; await page.setViewportSize(full);
  await page.evaluate(() => __film.stop()); await settled(job.settle ?? 90, name, true);
  // (the clock went on while everything came in)
  if (job.hours !== undefined) await page.evaluate((a) => __sun(...a), [job.sun, job.azimuth ?? 90, job.day ?? 0]);
  // (the lamp on the head comes on by itself only the first time it gets dark)
  if (job.lamp) for (let k = 0; k < 4 && !(await page.evaluate(() => document.body.innerText.includes('关闭头灯'))); k++) { await page.keyboard.press('KeyL', { delay: 80 }); await wait(700); }
  await page.evaluate((k) => { __film.start(); __shot.start(); if (k !== 1) { const { ride } = __shot.it; ride.vel.multiplyScalar(k); ride.speed *= k; } }, job.pace ?? 1);      // (time goes on while the ground comes in: they would roll off down the hill)
  await page.evaluate((job) => {
    const { it, way, from, Stunts } = __shot, { ride, ground } = it, { begin } = job, rider = __shot.rider = new Stunts({ ...job, ride, ground, way, from: begin?.i ?? from, sport: job.sport, script: begin?.script ?? job.script ?? [] }); if (begin) rider.turn = begin.turn; __shot.air = []; __shot.pace = []; __shot.t = -job.lead;
    it.__rides = ride.update.bind(ride); ride.update = (dt, input) => { if (Math.abs(dt - __shot.long) < .005) dt = __shot.long; if (it.stage === 'ride' && dt > 2e-3) { const was = ride.grounded; rider.drive(dt, input); it.__rides(dt, input); if (__shot.pace.length < 40 && __shot.t >= -job.lead + __shot.pace.length * .25) __shot.pace.push(`${ride.speed.toFixed(0)}${ride.grounded ? '' : '^'}${ride.down ? '!' : ''}`); if (was && !ride.grounded) __shot.up = [__shot.t, (ride.pos ?? ride.mass).y]; else if (!was && ride.grounded && __shot.up) { const [t, y] = __shot.up; if (__shot.t - t > .8) __shot.air.push([+t.toFixed(1), +(__shot.t - t).toFixed(2), Math.round(y - (ride.pos ?? ride.mass).y)]); } } else it.__rides(dt, input); };
    it.beganAt = it.time - 99; document.getElementById('dev-fps')?.remove(); if (!document.getElementById('no-zoom-note')) { const css = document.createElement('style'); css.id = 'no-zoom-note'; css.textContent = '#zoom-indicator{display:none}'; document.head.append(css); } document.getElementById('bare')?.remove(); if (job.bare) { const css = document.createElement('style'); css.id = 'bare'; css.textContent = 'body *{visibility:hidden!important}#app canvas{visibility:visible!important}'; document.head.append(css); }      // (somebody who knows the keys)
    if (job.zoom) it.eye.zoomTo = job.zoom;
    // the wheel and the mouse, as a hand would move them: [[second, how far off, degrees round, degrees down on them], ...]
    const cam = job.cam; __shot.hand = !cam ? null : (t) => {
      let k = 0; while (k < cam.length - 2 && t > cam[k + 1][0]) k++; const a = cam[k], b = cam[k + 1] ?? a, x = b === a ? 0 : Math.min(1, Math.max(0, (t - a[0]) / (b[0] - a[0])));
      // (through the places between without a stop, and no further than they are)
      const way = (j) => { const before = cam[k - 1], after = cam[k + 2], long = b[0] - a[0] || 1, slope = (p, q, r) => { if (!p || !r) return 0; const u = ((q[j] ?? 0) - (p[j] ?? 0)) / (q[0] - p[0]), v = ((r[j] ?? 0) - (q[j] ?? 0)) / (r[0] - q[0]); return u * v <= 0 ? 0 : 2 * u * v / (u + v); };
        const A = a[j] ?? 0, B = b[j] ?? 0, m = slope(before, a, b === a ? null : b) * long, n = slope(a, b, after) * long, x2 = x * x, x3 = x2 * x; return A * (2 * x3 - 3 * x2 + 1) + m * (x3 - 2 * x2 + x) + B * (3 * x2 - 2 * x3) + n * (x3 - x2); };
      return [way(1), way(2) * Math.PI / 180, way(3) * Math.PI / 180];
    };
    __shot.held = [0, 0];
  }, job);
  const dt = 1000 / fps, step = (ms, t) => page.evaluate(async ([ms, t, job]) => {
    const { it } = __shot, { eye } = it; __shot.t = t; __shot.long = ms / 1000;      // (the clock creeps on while a step is worked out: they ride by the step itself, and so the same each time)
    for (const [a, b, yaw, pitch = 0] of job.look ?? []) if (t >= a && t < b) { const k = Math.sin(Math.PI * (t - a) / (b - a)); eye.look(yaw * k * ms / 1000, pitch * k * ms / 1000); }
    if (__shot.hand) { const [off, round, down] = __shot.hand(t), h = __shot.held, side = job.sport === 'bike' ? 1 : -1; eye.zoomTo = Math.min(2.6, Math.max(.55, off)); eye.look(side * (round - h[0]), h[1] - down); __shot.held = [round, down]; }
    const first = (job.first ?? []).some(([a, b]) => t >= a && t < b); if (it.stage === 'ride' && !!eye.first !== first) it.view(); await __film.step(ms); return it.ride.down && it.stage === 'ride' ? 'down' : it.stage;
  }, [ms, t, job]);
  // (what nobody sees of the run up to it is drawn small; the last of it as large as the rest, for whatever remembers the frame before)
  const large = (k) => page.setViewportSize(k ? full : { width: 640, height: 360 }); let small = (job.lead ?? 3) > 3; await large(!small);
  for (let t = -(job.lead ?? 3); t < 0; t += 1 / 60) { if (small && t > -2) { small = false; await large(true); } await step(1000 / 60, t); }
  console.log(name, 'begins', JSON.stringify(await page.evaluate(() => { const { it, rider, from } = __shot, { ride } = it; return { speed: +ride.speed.toFixed(1), gone: Math.round(rider.i * 4 - from * 4), wide: +rider.wide.toFixed(1), grounded: ride.grounded, down: !!ride.down, stones: it.ground.stones?.length, fuel: ride.fuel }; })));
  const video = job.video ? spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(fps / every), '-c:v', job.png === false ? 'mjpeg' : 'png', '-i', '-', '-c:v', 'libx264', '-preset', 'medium', '-crf', String(job.crf ?? 12), '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', `${dir}/${name}.mp4`], { stdio: ['pipe', 'inherit', 'inherit'] }) : null, over = video && new Promise((ok) => video.on('close', ok));
  const t0 = Date.now(), frames = Math.round(job.seconds * fps), type = video && job.png !== false ? 'png' : 'jpeg'; let drawn = 0, stepped = 0, fell = null;
  for (let k = 0; k < frames; k++) {
    const s0 = Date.now(), stage = await step(dt, k / fps); stepped += Date.now() - s0; if (stage === 'down' && fell === null) { fell = k / fps; console.log(name, 'falls at', fell.toFixed(2)); if (job.tries > 1) break; } else if (stage !== 'ride' && stage !== 'down') { console.log(name, 'off it at', (k / fps).toFixed(2)); break; }
    if (k % every || (job.when && (k / fps < job.when[0] || k / fps > job.when[1]))) continue; const picture = await page.screenshot({ type, ...(type === 'jpeg' ? { quality: video ? 97 : 92 } : {}), timeout: 60000 }); drawn++; if (video && drawn % 200 === 0) console.log(name, `${drawn} of ${frames / every}, ${((Date.now() - t0) / drawn).toFixed(0)} ms each, ${(stepped / (k + 1)).toFixed(0)} a step`);
    if (video) { if (!video.stdin.write(picture)) await new Promise((ok) => video.stdin.once('drain', ok)); } else writeFileSync(`${dir}/shots/${name}-${(k / fps).toFixed(2).padStart(5, '0')}.jpg`, picture);
    if (job.probe && k % job.probe === 0) console.log(name, 'at', (k / fps).toFixed(1), JSON.stringify(await page.evaluate(() => { const { planet } = __shot, s = NMS.stats(), m = planet.terrainMaterial?.userData.wgslWorld; let on = 0, all = 0; planet.group.traverseVisible((o) => { if (o.material === planet.terrainMaterial) on++; }); planet.group.traverse((o) => { if (o.material === planet.terrainMaterial) all++; }); return { calls: s.calls, tris: s.tris, ground: [on, all], shown: [planet.group.visible, planet.lod.focused], owed: __owed?.count, asked: __owed?.requested, refused: __owed?.refused?.length, version: m?.version, near: NMS._internals.universe.nearest?.planet === planet }; })));
    if (errors() - failed > 1e6) throw Error('the page keeps failing');
  }
  if (video) { video.stdin.end(); await over; }
  // the same run on, under other suns: [[how high, how far round from where it goes, days later, or the very hour], ...]
  const again = fell !== null && job.tries > 1; for (const [high, round, day = 0, exact = null] of again ? [] : job.suns ?? []) {
    console.log(name, 'sun', high, round, day, 'at', await page.evaluate((a) => __sun(...a), [high, round, day, exact]));
    for (let k = 0; k < 24; k++) await step(1000 / 30, job.seconds); writeFileSync(`${dir}/shots/${name}-sun_${high}_${round}${day ? '_' + day : ''}${exact === null ? '' : '_' + exact}.jpg`, await page.screenshot({ type: 'jpeg', quality: 92, timeout: 60000 }));
  }
  console.log(name, 'threads made', JSON.stringify(await page.evaluate(() => window.__made ?? {})));
  const end = await page.evaluate((job) => { const { it, rider, air } = __shot; it.ride.update = it.__rides; it.__rides = null; __film.stop(); return { air, pace: __shot.pace.join(' '), did: rider.log.filter((l) => l.t > (job.lead ?? 3)).map((l) => [+(l.t - (job.lead ?? 3)).toFixed(1), JSON.stringify(l.trick)]), speed: Math.round(it.ride.speed), at: Math.round(rider.i * 4), wide: Math.round(rider.wide) }; }, job);
  console.log(name, JSON.stringify(end), `${drawn} pictures, ${((Date.now() - t0) / Math.max(1, drawn)).toFixed(0)} ms each`);
  // (and from the top, a touch slower or faster)
  if (again) { const n = (job.fallen ?? 0) + 1; await ride({ ...job, tries: job.tries - 1, fallen: n, pace: 1 + (n % 2 ? -1 : 1) * .015 * Math.ceil(n / 2) }); }
}
  return (job) => (job.path ? take({ lead: 3, ...job }) : look(job));
}
