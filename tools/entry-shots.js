// A fall from orbit through the air of a world, on a clock of our own: every frame is
// 1/fps however long it took to draw. The real keys are held (G, Shift), as a player would.
//
//   node tools/entry-shots.js [--body 0] [--km 150] [--pitch -35] [--every 1] [--max 40] [--night] [--slow]
//     --views chase,look:120:12,cockpit takes several looks at the same instant (yaw and pitch in degrees)
//     --at 6,7.5 counts from the start, --heat .1,.5,.95 waits for the air to glow that much
//     --low ends the fall at so many km, --zoom .5 comes closer; [--fps 30] [--size 1280x720] [--hud] [--out dir]
import { mkdir } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';
import { launchTestBrowser, openTestGame, testRenderer } from './test-renderer.js';

const { values: a } = parseArgs({ options: {
  body: { type: 'string', default: '0' }, km: { type: 'string', default: '150' }, pitch: { type: 'string', default: '-35' },
  every: { type: 'string', default: '1' }, max: { type: 'string', default: '40' }, at: { type: 'string' }, heat: { type: 'string' },
  views: { type: 'string', default: 'chase' }, low: { type: 'string', default: '4' }, zoom: { type: 'string', default: '1' },
  night: { type: 'boolean' }, slow: { type: 'boolean' }, hud: { type: 'boolean' }, eval: { type: 'string' },
  fps: { type: 'string', default: '30' }, size: { type: 'string', default: '1280x720' }, out: { type: 'string', default: 'test-results/entry' },
} });
const [width, height] = a.size.split('x').map(Number), STEP = 1 / Number(a.fps);
const views = a.views.split(',').map(v => { const [kind, yaw = 0, pitch = 0] = v.split(':'); return { kind, yaw: Number(yaw), pitch: Number(pitch) }; });
await mkdir(a.out, { recursive: true });
const { server, port } = await startServer(0);
const browser = testRenderer ? await launchTestBrowser() : await launchWebGPUHardwareBrowser();
const page = await browser.newPage({ viewport: { width, height } });
let errors = 0;
page.on('pageerror', e => { errors++; console.error('PAGEERROR', String(e.stack || e).split('\n').slice(0, 4).join(' | ')); });
page.on('console', m => {
  if (m.type() === 'error' || /validation|parsing WGSL/i.test(m.text())) { errors++; console.error('CONSOLE', m.text().slice(0, 600)); }
});
await page.addInitScript(() => {
  const real = performance.now.bind(performance), raf = window.requestAnimationFrame.bind(window);
  // Inside a step the clock still creeps on, never past the next step: work that
  // is cut into slices of a few milliseconds has to see them end.
  const film = window.__film = { on: false, now: 0, step0: 0, size: 33, queue: [],
    start() { film.now = film.step0 = real(); film.on = true; },
    clock() { return film.now + film.size * (1 - Math.exp((film.step0 - real()) / film.size)); },
    // The render loop is async: a step ends when it asks for the next frame.
    async step(ms) {
      film.now += ms;
      film.size = ms;
      film.step0 = real();
      const run = film.queue.splice(0);
      for (const f of run) f(film.now);
      const deadline = real() + 20000;
      while (!film.queue.length && real() < deadline) await new Promise(r => setTimeout(r, 0));
      // A page behind a screenshot may be given no more frames.
      await Promise.race([new Promise(raf), new Promise(r => setTimeout(r, 3000))]);
    } };
  performance.now = () => film.on ? film.clock() : real();
  window.requestAnimationFrame = f => film.on ? film.queue.push(f) : raf(f);
});

const times = a.at?.split(',').map(Number), heats = a.heat?.split(',').map(Number);
try {
  await openTestGame(page, `http://127.0.0.1:${port}/?nolock=1&nohero=1&time=0&weather=clear`)
    .catch(() => page.waitForFunction(() => window.NMS?.booted, null, { timeout: 180000 }));
  await page.waitForFunction(() => { const g = NMS.startupGates(); return g.systemBuilt && g.loadingCleared && g.shipPipelinesWarmed && !g.postPipelinesWarmPending && !g.surfaceBootstrapPending; }, null, { timeout: 180000 })
    .catch(async () => console.log('still loading:', JSON.stringify(await page.evaluate(() => NMS.startupGates()))));
  if (!a.hud) await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
  await page.evaluate(([body, km, pitch, night, zoom]) => {
    const planet = NMS._internals.universe.system.planets[body];
    const dir = night ? planet.sunDirLocal.clone().negate().toArray() : undefined;
    NMS.teleport(body, km * 1000 / planet.R, { horizon: true, pitch: pitch * Math.PI / 180, dir });
    NMS.shipViewDebug.setViewMode('chase');
    NMS._internals.shipView.chaseZoomTarget = NMS._internals.shipView._chaseZoom = zoom;
  }, [Number(a.body), Number(a.km), Number(a.pitch), !!a.night, Number(a.zoom)]);
  await page.waitForTimeout(6000);
  if (a.eval) console.log(await page.evaluate(a.eval));
  await page.evaluate(() => __film.start());
  if (!a.slow) await page.keyboard.down('ShiftLeft');
  await page.keyboard.press('g');
  const look = v => page.evaluate(({ kind, yaw, pitch }) => {
    const { shipView } = NMS._internals, mode = kind === 'cockpit' ? 'cockpit' : 'chase';
    if (shipView.viewMode !== mode) NMS.shipViewDebug.setViewMode(mode);
    shipView.freeLookLocked = !!(yaw || pitch);
    shipView.freeYaw = yaw * Math.PI / 180;
    shipView.freePitch = pitch * Math.PI / 180;
  }, v);
  let next = 0, shot = 0;
  for (let i = 0; i * STEP < Number(a.max); i++) {
    const t = i * STEP;
    const info = await page.evaluate(async ms => {
      await __film.step(ms);
      const c = NMS._internals.spaceCtl;
      return { km: NMS.alt() / 1000, speed: c.speed, heat: c.heat, vapour: c.vapour, state: NMS.state };
    }, STEP * 1000);
    if (errors > 5) throw new Error('The page keeps failing');
    if (heats ? info.heat >= heats[shot] : times ? t >= times[shot] : t >= next) {
      shot++; next += Number(a.every);
      const label = `${t.toFixed(2).padStart(5, '0')}-${info.km.toFixed(0)}km-${Math.round(info.heat * 100)}`;
      console.log(label, Math.round(info.speed) + ' m/s', 'vapour ' + info.vapour.toFixed(2));
      for (const [k, v] of views.entries()) {
        // The instant is held while the eye goes round and the picture settles.
        if (views.length > 1 || v.yaw || v.pitch || v.kind === 'cockpit') { await look(v); for (let n = 0; n < 14; n++) { await page.evaluate(() => __film.step(.5)); if (n < 13) await look(v); } }
        await page.screenshot({ path: `${a.out}/${label}-${k}${v.kind}${v.yaw || ''}.png` });
      }
      if (views.length > 1) await look(views[0]);
    }
    if ((times || heats) && shot >= (times || heats).length || info.km < Number(a.low) || info.state !== 'space') break;
  }
} finally {
  await browser.close();
  server.close();
  server.closeAllConnections?.();
}
if (errors) { console.error(errors + ' errors'); process.exitCode = 1; }
