// Several games side by side in a real browser: a second one is begun from the title, each has its own progress and
// its own pictures, one is done away with, and the next visit takes up the one that was played last. Keyboard and
// controller. No game, no GPU.   node tools/savespagetest.js
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { resolveSystemChromePath } from './browser.js';
import { startServer } from './server.js';

const { server, port } = await startServer(0), browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || resolveSystemChromePath(), headless: true, args: ['--disable-gpu'] }), faults = [];
const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: 'zh-CN' }); context.setDefaultTimeout(6000);
await context.addInitScript(() => {
  const pad = { id: 'Xbox', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) };
  window.padOn = () => { navigator.getGamepads = () => [pad, null, null, null]; }; window.padSet = (i, on) => { pad.buttons[i] = { pressed: on, touched: on, value: +on }; pad.timestamp++; };
});
await context.route('**/src/main.js*', (route) => route.fulfill({ contentType: 'text/javascript', body: "import '../tools/ui-stage.js';" }));
const page = await context.newPage(); page.on('pageerror', (e) => faults.push(String(e)));
/** The title, and as much of the game as keeps something. */
async function visit() {
  await page.goto(`http://127.0.0.1:${port}/`); await page.waitForFunction(() => window.uiStage);
  await page.evaluate(async () => {
    await window.uiStage.show('hero'); const [{ SavesPage, OpeningHint }, { saves }, { outline }, { Account }, { Survey }, { Record }, { film }] = await Promise.all(['saves-page', 'saves', 'account/keys', 'account/sync', 'survey/record', 'farshore/record', 'survey/film'].map((m) => import(`/src/${m}.js`)));
    const survey = new Survey(), record = new Record(), account = new Account(), began = [], again = () => { survey.reload(); record.reload(); };
    const g = { saves, about: (n) => outline(saves.of(n)), picture: (n) => film.last(n), synced: () => false, full: () => window.sp.open(), begin(n, once = false) { saves.use(n, { once }); again(); began.push(n); }, drop(n) { account.drop(n); window.cleared = film.clear(n); again(); } };
    Object.assign(window, { survey, record, film, saves, began, sp: new SavesPage(document.getElementById('hero-saves-btn'), g, document.getElementById('hero-start-btn')), hint: new OpeningHint(document.getElementById('hero-opening-hint'), g) });
  });
}
const play = (name, hours, kind) => page.evaluate(async ([who, h, k]) => { Object.assign(window.record, { name: who, hours: h }); window.record.save(); window.survey.enter('0,0,0/planet-0', [{ kind: k, dir: { x: 1, y: 0, z: 0 }, figure: 9 }], [], '瑞亚'); await window.film.add({ blob: new Blob([k]), thumb: new Blob([k]), width: 1, height: 1 }); }, [name, hours, kind]);
const now = () => page.evaluate(async () => ({ slot: window.saves.active, name: window.record.name, got: [...window.survey.got('0,0,0/planet-0')], roll: (await window.film.list()).length }));
const row = () => page.textContent('#hero-start-btn small'), start = () => page.textContent('#hero-start-btn .menu-item-label'), held = () => page.evaluate(() => `${document.activeElement?.closest('.save')?.querySelector('b').textContent ?? ''}${document.activeElement?.textContent}`), hint = () => page.isVisible('#hero-opening-hint');
const pad = async (i) => { await page.evaluate((b) => window.padSet(b, true), i); await page.waitForTimeout(90); await page.evaluate((b) => window.padSet(b, false), i); await page.waitForTimeout(140); };

try {
  // somebody new is told nothing of an older opening, now or later
  await visit(); assert.equal(await hint(), false); assert.equal(await row(), ''); assert.equal(await start(), '开始游戏'); await play('小满', 58, 'falls'); await visit(); assert.equal(await hint(), false); assert.equal(await row(), '小满'); assert.equal(await start(), '继续');
  // who was here before is, and a look at it leaves the next visit with the old one
  await page.evaluate(() => localStorage.removeItem('deepspace.opening.v1')); await visit(); assert.equal(await hint(), true); await page.click('#hero-opening-hint button'); assert.deepEqual(await now(), { slot: 2, name: '', got: [], roll: 0 }); assert.equal(await hint(), false); await play('路人', 2, 'peak');
  await visit(); assert.equal(await hint(), false); assert.deepEqual(await now(), { slot: 1, name: '小满', got: ['falls'], roll: 1 });
  // the keyboard: into the second, which is the one from now on
  await page.focus('#hero-saves-btn'); await page.keyboard.press('Enter'); await page.waitForFunction(() => document.activeElement?.matches('.save.is-active .cloud-act')); assert.equal(await held(), '1继续'); assert.match(await page.textContent('.save.is-active'), /小满玩了 2 小时 54 分/);
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); assert.match(await held(), /^2/); while (!/继续/.test(await held())) await page.keyboard.press('ArrowLeft'); await page.keyboard.press('Enter'); assert.deepEqual(await page.evaluate(() => window.began), [2]); assert.equal((await now()).name, '路人'); await visit(); assert.deepEqual(await now(), { slot: 2, name: '路人', got: ['peak'], roll: 1 });
  // the controller: a third, and the second is done away with, asked twice
  await page.evaluate(() => window.padOn()); await page.focus('#hero-saves-btn'); await pad(0); await page.waitForFunction(() => document.activeElement?.matches('.save.is-active .cloud-act')); await pad(15); if (!/^2删除/.test(await held())) await pad(15); assert.equal(await held(), '2删除'); await pad(0); assert.equal(await held(), '2确认删除'); assert.match(await page.textContent('.save-sure'), /找不回来/); assert.equal((await now()).name, '路人');
  await pad(0); await page.evaluate(() => window.cleared); assert.equal(await held(), '2新开一份'); assert.deepEqual(await now(), { slot: 2, name: '', got: [], roll: 0 }); await pad(15); assert.equal(await held(), '3新开一份'); await pad(0); assert.equal((await now()).slot, 3); assert.equal(await page.isVisible('#saves'), false);
  await page.evaluate(() => window.saves.use(1)); await visit(); assert.deepEqual(await now(), { slot: 1, name: '小满', got: ['falls'], roll: 1 }, 'the first has not been touched');
  assert.deepEqual(faults, []); console.log('Saves page: three games side by side, keyboard and controller. All right.');
} catch (error) { console.error(await held().catch(String), faults); throw error; } finally { await browser.close(); server.close(); }
