// The board in the game itself, frame by frame on a clock of our own: every frame is 1/fps however long it took
// to draw, so what is seen is what was ridden.
//
//   node tools/board-shots.js <dir> [--size 1600x900] [--query quality=high] [--idle 180]
//     answers 1.json, 2.json ... as they are dropped into <dir>, and closes by itself after `idle` seconds without one:
//     { "name": "on", "setup": "js, may be async", "settle": 3, "keys": [[0, 4, "KeyW"], [2, 2.1, "KeyF"]],
//       "at": [0, .5, 1], "every": .5, "from": 0, "until": "js: over when true", "max": 30, "fps": 30, "hud": true, "say": "js, printed with every picture" }
import { existsSync, readFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';
import { launchTestBrowser, openTestGame, testRenderer } from './test-renderer.js';

const { values: a, positionals: [dir] } = parseArgs({ allowPositionals: true, options: { size: { type: 'string', default: '1600x900' }, query: { type: 'string', default: '' }, idle: { type: 'string', default: '180' } } });
const [width, height] = a.size.split('x').map(Number), wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
await mkdir(`${dir}/shots`, { recursive: true });
const { server, port } = await startServer(0), browser = testRenderer ? await launchTestBrowser() : await launchWebGPUHardwareBrowser();
const page = await browser.newPage({ viewport: { width, height } }); let errors = 0;
page.on('pageerror', (e) => { errors++; console.error('PAGEERROR', String(e.stack || e).split('\n').slice(0, 5).join(' | ')); });
page.on('console', (m) => { if (m.type() === 'error' || /validation|parsing WGSL/i.test(m.text())) { errors++; console.error('CONSOLE', m.text().slice(0, 700)); } });
await page.addInitScript(() => {
  const real = performance.now.bind(performance), raf = window.requestAnimationFrame.bind(window);
  // (as in voyage-shots.js: inside a step the clock creeps on, never past the next)
  const film = window.__film = { on: false, now: 0, step0: 0, size: 33, queue: [],
    start() { if (!film.on) { film.now = film.step0 = real(); film.on = true; } },
    stop() { film.on = false; for (const f of film.queue.splice(0)) raf(f); },
    clock() { return film.now + film.size * (1 - Math.exp((film.step0 - real()) / film.size)); },
    async step(ms) {
      film.now += ms; film.size = ms; film.step0 = real(); for (const f of film.queue.splice(0)) f(film.now);
      const until = real() + 20000; while (!film.queue.length && real() < until) await new Promise((r) => setTimeout(r, 0));
      await Promise.race([new Promise(raf), new Promise((r) => setTimeout(r, 3000))]);
    } };
  performance.now = () => (film.on ? film.clock() : real());
  window.requestAnimationFrame = (f) => (film.on ? film.queue.push(f) : raf(f));
});
try {
  await openTestGame(page, `http://127.0.0.1:${port}/?nolock=1&nohero=1&time=0&${a.query}`).catch(() => page.waitForFunction(() => window.NMS?.booted, null, { timeout: 180000 }));
  await page.waitForFunction(() => { const g = NMS.startupGates(); return g.systemBuilt && g.loadingCleared && g.shipPipelinesWarmed && !g.postPipelinesWarmPending && !g.surfaceBootstrapPending; }, null, { timeout: 240000 }).catch(() => console.log('still loading'));
  await page.evaluate(() => { NMS.setAdaptiveQualityLocked?.(true); });
  console.log('live');
  for (let n = 1, since = Date.now(); Date.now() - since < Number(a.idle) * 1000 && !existsSync(`${dir}/quit`);) {
    if (!existsSync(`${dir}/${n}.json`)) { await wait(400); continue; }
    await wait(150); const job = JSON.parse(readFileSync(`${dir}/${n}.json`, 'utf8')), began = Date.now(), name = job.name ?? String(n); n++;
    try {
      if (job.setup) { const said = await page.evaluate(job.setup); if (said !== undefined) console.log(name, 'setup', JSON.stringify(said)); }
      if (job.settle) { await wait(600); await page.waitForFunction(() => (NMS.surfaceWarmupState?.().ready ?? true) && NMS.idle(), null, { timeout: job.settle * 1000 }).catch(() => console.log(name, 'not settled')); }
      const style = job.hud ? null : await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
      await page.evaluate(() => __film.start());
      const step = 1 / (job.fps ?? 30), down = new Set(), marks = job.at ?? []; let shot = 0, next = job.from ?? 0;
      for (let i = 0; i * step <= (job.max ?? 30); i++) {
        const t = i * step, held = new Set((job.keys ?? []).filter(([from, to]) => t >= from - 1e-6 && t < to - 1e-6).map((k) => k[2]));
        for (const k of down) if (!held.has(k)) { await page.keyboard.up(k); down.delete(k); }
        for (const k of held) if (!down.has(k)) { await page.keyboard.down(k); down.add(k); }
        const over = await page.evaluate(async ([ms, until]) => { await __film.step(ms); return until ? !!(0, eval)(until) : false; }, [step * 1000, job.until]);
        if (job.at ? t >= marks[shot] - 1e-6 : job.every && t >= next - 1e-6) {
          if (job.at) shot++; else next += job.every;
          await page.screenshot({ path: `${dir}/shots/${name}-${t.toFixed(2).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 90, timeout: 60000 });
          if (job.say) console.log(name, t.toFixed(2), JSON.stringify(await page.evaluate(job.say)));
        }
        if (over || job.at && shot >= marks.length && !job.until) break;
        if (errors > 12) throw new Error('the page keeps failing');
      }
      for (const k of down) await page.keyboard.up(k);
      if (!job.hold) await page.evaluate(() => __film.stop());
      await style?.evaluate((s) => s.remove());
    } catch (e) { console.log(name, 'FAILED', String(e).slice(0, 400)); }
    console.log('done', name, ((Date.now() - began) / 1000).toFixed(0) + ' s'); since = Date.now();
  }
} finally { await browser.close(); server.close(); server.closeAllConnections?.(); }
if (errors) console.error(errors + ' errors');
process.exit(errors ? 1 : 0);          // (whatever the server still holds open)
