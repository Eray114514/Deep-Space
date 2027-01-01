// A race that somebody asked for, in the game itself, with pictures: node tools/racemeetplaytest.js [dir] [--job first-race|ask-wheels|ask-light] [--brief]
// The job is taken, one is put down where a ship would stand, walks to the start with the keys, and presses nothing
// else: the race begins, is ridden down by race-pilot.js, and the job is done. (--brief: only until it has begun)
// The rules of it are racemeettest.js, which needs no graphics card.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame, patience } from './test-renderer.js';
import { racePilot } from './race-pilot.js';

const { values: a, positionals: [dir = 'test-results/race/meet'] } = parseArgs({ allowPositionals: true, options: { job: { type: 'string', default: 'first-race' }, brief: { type: 'boolean' }, size: { type: 'string', default: '1280x720' }, query: { type: 'string', default: 'quality=performance' } } });
const [width, height] = a.size.split('x').map(Number); await mkdir(dir, { recursive: true });
const { server, port } = await startServer(0), browser = await launchTestBrowser(), page = await browser.newPage({ viewport: { width, height } }), errors = [], t0 = Date.now(), say = (...x) => console.log(((Date.now() - t0) / 1000).toFixed(0).padStart(4) + 's', ...x);
page.on('pageerror', (e) => { errors.push(String(e.stack || e).split('\n').slice(0, 4).join(' | ')); say('PAGEERROR', errors.at(-1)); });
page.on('console', (m) => { if ((m.type() === 'error' || /validation|parsing WGSL|Missing text/i.test(m.text())) && !/favicon|404/.test(m.text())) { errors.push(m.text().slice(0, 500)); say('CONSOLE', errors.at(-1)); } });
const shot = (name) => page.screenshot({ path: `${dir}/${a.job}-${name}.jpg`, type: 'jpeg', quality: 90, timeout: 60000 }).catch(() => say('no picture', name));
const until = async (what, test, most = 60000) => { await page.waitForFunction(test, null, { timeout: most * patience }).catch(async () => { await shot('stuck'); throw new Error(`${what}: ${JSON.stringify(await page.evaluate(() => ({ state: NMS.state, race: __race().state, stage: __it().stage, where: __it().where, far: __race().agreed?.far, course: !!__race().agreed?.course, armed: __race().armed, warm: __race().warm, waits: __race().planner.waiting.size, asked: NMS._internals.farshore.forum.races().map(({ id, dir }) => [id, dir]), is: __one.dir })))}`); }); say(what); };
try {
  await openTestGame(page, `http://127.0.0.1:${port}/?nolock=1&nohero=1&home=0&lang=zh-CN&${a.query}`);
  await page.waitForFunction(() => { const g = NMS.startupGates(); return g.systemBuilt && g.loadingCleared && !g.surfaceBootstrapPending; }, null, { timeout: 240000 * patience }); say('in the game');
  await page.evaluate(([id, pilot]) => {
    const { farshore, walkCtl } = NMS._internals, { forum } = farshore; window.__it = () => (id === 'first-race' ? NMS.snowboard : NMS.bike); forum.record.jobs[id] = { state: 'taken', at: 0, got: [false] }; forum.record.save(); farshore.reload(); const one = forum.races().find((r) => r.id === id); if (!one) throw new Error('not asked for');
    const bike = one.sport === 'bike', race = () => __it().race, down = new Set(), key = (type, code) => window.dispatchEvent(new KeyboardEvent(type, { code, key: code.replace(/^Key/, '').toLowerCase(), bubbles: true, cancelable: true }));
    window.__race = race; window.__one = one; window.__make = (0, eval)(`(${pilot})`);
    window.__holds = (codes) => { for (const c of [...down]) if (!codes.includes(c)) { down.delete(c); key('keyup', c); } for (const c of codes) if (!down.has(c)) { down.add(c); key('keydown', c); } };
    const i = NMS.planets().findIndex((p) => (p.bodyId ?? p.id) === one.key.split('/')[1]); NMS.landAt(i, one.stand); (NMS.setLocalSunAltitude ?? NMS.setSunAltitude)(i, 26);
    // (one's own ship may stand in the way: whoever gets no further goes round it)
    let least = Infinity, since = 0, aside = 0, side = 'KeyD'; const round = (far) => { const now = performance.now(); if (now < aside) return ['KeyW', side]; if (far < least - .4) { least = far; since = now; } else if (now - since > 1500) { side = side === 'KeyD' ? 'KeyA' : 'KeyD'; aside = now + 7000; least = Infinity; since = aside; } return ['KeyW']; };
    window.__walks = () => { const o = race().agreed; if (!o?.spot || __it().stage) { __holds([]); if (__it().stage) return; } else { const up = walkCtl.posLocal.clone().normalize(), east = up.clone(), north = up.clone(); walkCtl.frame(up, east, north); const way = o.spot.clone().sub(walkCtl.posLocal); walkCtl.yaw = Math.atan2(way.dot(east), way.dot(north)); if (window.__go) __holds(round(way.length())); } requestAnimationFrame(__walks); };
  }, [a.job, racePilot.toString()]);
  await until('on foot', () => NMS.state === 'walk' && NMS._internals.walkCtl.grounded, 120000); await until('the hill is read', () => !!__race().agreed?.course, 90000); await until('the start stands ready', () => __race().state === 'wait' && __it().where !== 'orbit' && __it().where !== 'slung', 90000);
  await page.evaluate(() => __walks()); await page.waitForFunction(() => NMS.idle(), null, { timeout: 40000 }).catch(() => {}); await page.waitForTimeout(1500); await shot('1-from-the-ship'); say('far', await page.evaluate(() => __race().agreed.far.toFixed(0)));
  await page.evaluate(() => { window.__go = true; }); await until('half way', () => __race().agreed.far < 24, 90000); await shot('2-near'); await until('beside it', () => __race().agreed.far < 8); await shot('3-beside');
  await until('led to it', () => !!__it().stage, 30000); await page.waitForTimeout(500); await shot('4-getting-on'); await until('the race is on', () => __race().on, 40000); await page.waitForTimeout(900); await shot('5-on');
  await until('off', () => __race().state === 'run', 40000); await page.evaluate(() => { const race = __race(), made = __make(race, __it() === NMS.bike ? { bold: .4, pull: .5 * race.course.g, turns: false, lead: .3 } : { bold: .5 }); const on = () => { if (race.state !== 'run') { __holds([]); return; } __holds(made()); requestAnimationFrame(on); }; on(); });
  await page.waitForTimeout(3500); await shot('6-away');
  if (!a.brief) {
    await until('ridden down', () => __race().state === 'done', 240000); await until('all are down', () => __race().result.settled, 60000); await page.waitForTimeout(600); await shot('7-how-it-went');
    const how = await page.evaluate(() => ({ place: __race().me.place, missed: __race().result.missed, job: NMS._internals.farshore.forum.state(__one.id), asked: __one.place })); say(JSON.stringify(how)); assert.equal(how.job, how.place <= how.asked ? 'done' : 'taken');
  }
  assert.deepEqual(errors, []); say('ok');
} finally { await browser.close(); server.close(); }
process.exit(0);
