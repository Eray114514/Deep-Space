// Jumps out of a ship that hangs high, with the keys, where there is no air and where there is
// little; pictures of each and the numbers it went by:
//   node tools/descent-shots.js [dir] [--only bare,thin] [--brief: only the last of it] [--size 1280x720] [--query quality=performance] [--high 900]
// Every frame is 1/30 of a second however long it took to draw.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame, patience } from './test-renderer.js';

const { values: a, positionals: [dir = 'test-results/descent'] } = parseArgs({ allowPositionals: true, options: { only: { type: 'string', default: 'bare,thin' }, brief: { type: 'boolean' }, size: { type: 'string', default: '1280x720' }, query: { type: 'string', default: 'quality=performance' }, high: { type: 'string', default: '900' } } });
const [width, height] = a.size.split('x').map(Number), WORLDS = { bare: 'planet-1-moon-0', thin: 'planet-6' };
await mkdir(dir, { recursive: true });
const { server, port } = await startServer(0), browser = await launchTestBrowser(), page = await browser.newPage({ viewport: { width, height } }), errors = [];
page.on('pageerror', (e) => { errors.push(String(e.stack || e).split('\n').slice(0, 4).join(' | ')); console.error('PAGEERROR', errors.at(-1)); });
page.on('console', (m) => { if (m.type() === 'error' || /validation|parsing WGSL|Missing text/i.test(m.text())) { if (/favicon|404/.test(m.text())) return; errors.push(m.text().slice(0, 500)); console.error('CONSOLE', errors.at(-1)); } });
await page.addInitScript(() => {
  const real = performance.now.bind(performance), raf = window.requestAnimationFrame.bind(window);
  const film = window.__film = { on: false, now: 0, step0: 0, size: 33, queue: [],
    start() { if (!film.on) { film.now = film.step0 = real(); film.on = true; } },
    clock() { return film.now + film.size * (1 - Math.exp((film.step0 - real()) / film.size)); },
    async step(ms) {
      film.now += ms; film.size = ms; film.step0 = real(); for (const f of film.queue.splice(0)) f(film.now);
      const until = real() + 20000; while (!film.queue.length && real() < until) await new Promise((r) => setTimeout(r, 0));
      await Promise.race([new Promise(raf), new Promise((r) => setTimeout(r, 3000))]);
    } };
  performance.now = () => (film.on ? film.clock() : real()); window.requestAnimationFrame = (f) => (film.on ? film.queue.push(f) : raf(f));
});
const on = (until, most = 40) => page.evaluate(async ([until, most]) => { const over = (0, eval)(until); for (let i = 0; i < most * 30; i++) { if (over()) return i / 30; await __film.step(1000 / 30); } return null; }, [`() => (${until})`, most]);
const key = (type, code, more = {}) => page.evaluate(([type, code, more]) => window.dispatchEvent(new KeyboardEvent(type, { code, key: code.replace(/^Key/, '').toLowerCase(), bubbles: true, cancelable: true, ...more })), [type, code, more]);
const press = async (code, more) => { await key('keydown', code, more); await on('false', .1); await key('keyup', code, more); await on('false', .1); };
const now = () => page.evaluate(() => { const c = NMS._internals.skydiveCtl; return { state: NMS.state, phase: c.phase, t: +c.time.toFixed(1), agl: Math.round(c.agl), down: +(c.sinkRate || 0).toFixed(1), thrust: +c.descent.thrust.toFixed(1), power: +c.descent.power.toFixed(2), over: +c.descent.over.toFixed(2), prompt: document.getElementById('interact-prompt')?.textContent.trim() }; });
const look = (yaw, pitch) => page.evaluate(([yaw, pitch]) => { const c = NMS._internals.skydiveCtl; c.yaw = c.glideYaw + yaw; c.pitch = pitch; }, [yaw, pitch]);
const shot = async (name) => { if (a.brief && !/-[6-9]-|failed/.test(name)) return; await page.screenshot({ path: `${dir}/${name}.jpg`, type: 'jpeg', quality: 90, timeout: 60000 }).catch(() => console.log('no picture', name)); console.log(name, JSON.stringify(await now())); };
/** The same moment from without. */
const outside = async (name, view) => { if (a.brief && !/-[6-9]-/.test(name)) return; await page.evaluate((v) => NMS._internals && NMS.inspectExplorer?.(v), view); await on('false', .07); await shot(name); await page.evaluate(() => NMS.inspectExplorer?.(null)); await on('false', .07); };
let done = 0;
try {
  await openTestGame(page, `http://127.0.0.1:${port}/?nolock=1&nohero=1&time=0&lang=zh-CN&${a.query}`);
  await page.waitForFunction(() => { const g = NMS.startupGates(); return g.systemBuilt && g.loadingCleared && g.shipPipelinesWarmed && !g.postPipelinesWarmPending; }, null, { timeout: 240000 * patience });
  await page.evaluate(() => { NMS.setAdaptiveQualityLocked?.(true); __film.start(); });
  for (const which of a.only.split(',')) {
    const at = await page.evaluate(([id, high]) => {
      const planets = NMS.planets(), i = planets.findIndex((p) => (p.bodyId ?? p.id) === id), p = NMS._planet(i), d = p.sunDirLocal.clone(); d.x += .5; d.y += .35; d.normalize();
      NMS.teleport(i, (p.surfaceRadius(d) + high - p.R) / p.R, { dir: d.toArray(), horizon: true, pitch: -.14 });
      return { i, name: p.name, g: p.gravity, air: p.atmosphere?.pressureBar, density: p.atmoDensity, ceiling: p.atmoHeight };
    }, [WORLDS[which], +a.high]);
    console.log(which, JSON.stringify(at));
    await on('false', 1); await on('NMS.idle?.() ?? true', 6);
    await press('KeyL', { shiftKey: true }); assert.notEqual(await on('NMS.state === "landed"', 15), null, 'does not hang there'); await on('false', .5); await shot(`${which}-0-seat`);
    await press('KeyF'); assert.notEqual(await on('NMS.state === "shipwalk" && NMS.shipViewState().seatT >= 1', 30), null);
    await page.evaluate(() => { const v = NMS._internals.shipView; v.walkPos.set(0, 0, v.def.dims.rampControlZ + .7); v.walkYaw = Math.PI; v.walkPitch = -.22; }); await on('false', .2); await press('KeyF');
    assert.notEqual(await on('NMS.shipViewState().rampWalkable', 30), null); await shot(`${which}-1-ramp`);
    await key('keydown', 'KeyW'); assert.notEqual(await on('NMS.state === "skydive"', 30), null, 'never left the ramp'); await key('keyup', 'KeyW');
    await on('false', .5); await shot(`${which}-2-leap`); await on('false', 2); await shot(`${which}-3-fall`);
    const c = await now(); assert.equal(c.phase, which === 'bare' ? 'drop' : 'freefall');
    await look(0, -1.2); await on('false', .3); await shot(`${which}-4-below`); await outside(`${which}-4-outside`, { distance: 3.4, azimuth: .7, height: -.75, rise: .5 }); await look(0, -.3);
    if (which === 'bare') {
      await key('keydown', 'ShiftLeft'); await on('false', 2.2); await shot('bare-5-driven'); await outside('bare-5-outside', { distance: 3.6, azimuth: 1.2, height: -.75, rise: .5 }); await key('keyup', 'ShiftLeft');
      await on('NMS._internals.skydiveCtl.descent.landing && NMS._internals.skydiveCtl.descent.power > .8', 90); await on('false', .8); await shot('bare-6-burn'); await outside('bare-6-outside', { distance: 2.6, azimuth: 1.1, height: -.75, rise: .5 });
      await on('NMS._internals.skydiveCtl.agl < 9', 60); await look(0, -.9); await on('false', .1); await shot('bare-7-near');
      await on('NMS._internals.skydiveCtl.agl < 5', 30); await shot('bare-7-dust'); await on('NMS._internals.skydiveCtl.agl < 3.6', 30); await outside('bare-7-outside', { distance: 3.4, azimuth: 1.2, height: -.75, rise: .5 });
    } else {
      await on('NMS._internals.skydiveCtl.deployT >= 1', 90); await look(0, .5); await on('false', .5); await shot('thin-5-wing'); await outside('thin-5-outside', { distance: 9, azimuth: 2.4, height: -.75, rise: .5 }); await look(0, -.3);
      await on('NMS._internals.skydiveCtl.agl < 22', 120); await key('keydown', 'KeyS'); await on('NMS._internals.skydiveCtl.agl < 5', 30); await shot('thin-6-flare');
    }
    assert.notEqual(await on('NMS.state === "walk"', 60), null, 'never came down'); await key('keyup', 'KeyS'); await on('false', .4); await shot(`${which}-8-down`); await on('false', 1.6); await shot(`${which}-9-stood`); done++;
  }
} catch (e) { console.error(e); process.exitCode = 1; await shot('failed').catch(() => {}); } finally { await browser.close(); server.close(); }
console.log(errors.length ? `errors: ${errors.length}` : 'no errors', `${done} jumps`); process.exit(errors.length || process.exitCode ? 1 : 0);
