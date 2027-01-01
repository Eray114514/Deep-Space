// The page of the cloud save in a real browser, against the real server over a database in memory: two computers,
// the first with the keyboard and a code by mail, the second with a controller and GitHub's window. No game, no GPU.
//   node tools/accountpagetest.js [directory for pictures]
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright';
import { localDesk } from '../server/local.js';
import { resolveSystemChromePath } from './browser.js';
import { startServer } from './server.js';

const out = process.argv[2]; if (out) mkdirSync(out, { recursive: true });
const MAIL = 'nova.reed@example.com', desk = localDesk({ GITHUB_CLIENT_ID: 'id', GITHUB_CLIENT_SECRET: 'secret', fetch: async (url) => Response.json(url.endsWith('/access_token') ? { access_token: 't' } : url.endsWith('/emails') ? [{ email: MAIL, primary: true, verified: true }] : { id: 77, login: 'nova-reed' }) });
const { server, port } = await startServer(0, { desk }), browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || resolveSystemChromePath(), headless: true, args: ['--disable-gpu'] }), faults = [];

async function computer(lang) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, locale: lang }), asked = [];
  await context.addInitScript(() => {
    const pad = { id: 'Xbox', index: 0, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) };
    window.padOn = () => { navigator.getGamepads = () => [pad, null, null, null]; }; window.padSet = (i, on) => { pad.buttons[i] = { pressed: on, touched: on, value: +on }; pad.timestamp++; };
  });
  await context.route('**/src/main.js*', (route) => route.fulfill({ contentType: 'text/javascript', body: "import '../tools/ui-stage.js';" }));
  // (GitHub itself is not asked: its page sends whoever comes straight back)
  await context.route('**/api/github', async (route) => { const r = await route.fetch({ maxRedirects: 0 }), { host, searchParams: q } = new URL(r.headers().location); assert.equal(host, 'github.com'); return route.fulfill({ contentType: 'text/html', headers: { 'set-cookie': r.headers()['set-cookie'] }, body: `<script>location = ${JSON.stringify(`${q.get('redirect_uri')}?code=good&state=${q.get('state')}`)}</script>` }); });
  context.setDefaultTimeout(6000); const page = await context.newPage(); page.on('pageerror', (e) => faults.push(String(e))); page.on('request', (r) => { if (r.url().includes('/api/')) asked.push(r.url()); });
  await page.goto(`http://127.0.0.1:${port}/`); await page.waitForFunction(() => window.uiStage);
  await page.evaluate(async () => {
    await window.uiStage.show('hero'); const [{ AccountPage }, { Account }, { Survey }, { SavesPage }, { saves }] = await Promise.all(['account/page', 'account/sync', 'survey/record', 'saves-page', 'saves'].map((m) => import(`/src/${m}.js`)));
    const survey = new Survey(), account = new Account({ taken: () => survey.reload() }); const cloud = new AccountPage(account, () => window.savesPage?.tell()); Object.assign(window, { survey, account, cloudPage: cloud });
    window.savesPage = new SavesPage(document.getElementById('hero-saves-btn'), { saves, about: () => null, picture: async () => null, synced: () => account.on, cloud });
  });
  return { page, asked, row: () => page.textContent('#hero-saves-btn small'), line: () => page.textContent('.save-cloud small'), shot: (name) => out && page.screenshot({ path: `${out}/${name}.png` }),
    found: (kind) => page.evaluate((k) => { window.survey.enter('0,0,0/planet-0', [{ kind: k, dir: { x: 1, y: 0, z: 0 }, figure: 9 }], [], '瑞亚'); }, kind), got: () => page.evaluate(() => [...window.survey.got('0,0,0/planet-0')].sort()),
    async pad(i) { await page.evaluate((b) => window.padSet(b, true), i); await page.waitForTimeout(90); await page.evaluate((b) => window.padSet(b, false), i); await page.waitForTimeout(140); } };
}
const settled = (page) => page.waitForFunction(() => window.account.on && window.account.state === 'idle' && window.account.kept.at);
const held = (page) => page.evaluate(() => document.activeElement?.textContent || document.activeElement?.className || document.activeElement?.tagName);

try {
  const [a, b] = await Promise.all([computer('zh-CN'), computer('en')]);
  // the keyboard, and a code by mail
  await a.found('falls'); assert.equal(await a.row(), ''); await a.page.focus('#hero-saves-btn'); await a.page.keyboard.press('Enter'); await a.page.waitForSelector('.save-cloud'); assert.match(await a.line(), /换一台电脑/); assert.equal(a.asked.length, 0); await a.page.keyboard.press('ArrowDown'); assert.match(await held(a.page), /登录$/, 'the arrows reach it'); await a.page.keyboard.press('Enter'); await a.page.waitForSelector('#cloud input');
  await a.page.waitForFunction(() => document.activeElement?.matches('#cloud input')); await a.page.keyboard.type('not an address'); await a.page.keyboard.press('Enter'); await a.page.waitForFunction(() => document.querySelector('.cloud-aside')?.textContent === '这个邮箱地址不对'); await a.shot('1-wrong-address');
  await a.page.keyboard.press('Control+A'); await a.page.keyboard.type(MAIL); await a.page.keyboard.press('Enter'); await a.page.waitForSelector('#cloud .cloud-digits'); await a.page.waitForFunction(() => document.activeElement?.matches('.cloud-digits'));
  const code = /\d{6}/.exec(desk.outbox.at(-1).subject)[0]; await a.page.keyboard.type(code === '000000' ? '000001' : '000000'); await a.page.waitForFunction(() => document.querySelector('.cloud-aside')?.textContent === '验证码不对'); await a.page.waitForFunction(() => document.activeElement?.matches('.cloud-digits') && !document.activeElement.value); await a.shot('2-wrong-code');
  await a.page.keyboard.type(`${code.slice(0, 3)} ${code.slice(3)}`.replace(' ', '')); await settled(a.page); await a.page.waitForSelector('#cloud dl'); await a.shot('3-in'); assert.match(await a.page.textContent('#cloud dl'), /no\*\*\*@example\.com/);
  for (let i = 0; i < 9; i++) { await a.page.keyboard.press('Tab'); assert.ok(await a.page.evaluate(() => document.querySelector('#cloud').contains(document.activeElement)), 'Tab stays on the page'); }
  await a.page.keyboard.press('Escape'); assert.equal(await a.page.isVisible('#saves .save-cloud'), true, 'back on the page it was opened from'); assert.match(await held(a.page), /登录|查看/); assert.equal(await a.line(), '已同步');
  assert.equal(await a.page.evaluate(() => getComputedStyle(document.getElementById('hero-overlay')).visibility), 'hidden'); await a.page.keyboard.press('Escape'); assert.match(await held(a.page), /存档/, 'and then on its row'); assert.equal(await a.row(), '已同步'); assert.equal(await a.page.evaluate(() => document.body.classList.contains('menu-page-open')), false);

  // the controller, and GitHub: the same address, so the same person
  await b.found('peak'); await b.page.evaluate(() => window.padOn()); await b.page.focus('#hero-saves-btn'); await b.pad(0); await b.page.waitForSelector('.save-cloud'); for (let i = 0; i < 4 && !/Sign in/.test(await held(b.page)); i++) await b.pad(13); assert.match(await held(b.page), /Sign in/); await b.pad(0); await b.page.waitForSelector('#cloud input');
  let on = ''; for (let i = 0; i < 6 && !/GitHub/.test(on = await held(b.page)); i++) await b.pad(13); assert.match(on, /GitHub/, 'the stick of the d-pad reaches it'); await b.shot('4-pad');
  await b.pad(0); await settled(b.page); await b.page.waitForSelector('#cloud dl'); assert.match(await b.page.textContent('#cloud dl'), /nova-reed/); await b.shot('5-github'); assert.deepEqual(await b.got(), ['falls', 'peak']);
  await b.page.waitForFunction(() => window.account.state === 'idle'); assert.equal(b.page.context().pages().length, 1, 'its window has shut');
  // back on the first one, what was found on the second is there
  await a.page.evaluate(async () => { window.account.met = false; await window.account.sync(); }); assert.deepEqual(await a.got(), ['falls', 'peak']);

  // doing away with the account asks twice
  for (let i = 0; i < 8 && !/Delete/.test(await held(b.page)); i++) await b.pad(13); await b.pad(0); assert.match(await held(b.page), /Delete for good/); await b.shot('6-sure'); assert.equal(await b.page.evaluate(() => window.account.on), true);
  await b.pad(0); await b.page.waitForFunction(() => !window.account.on); assert.equal(desk.db.prepare('SELECT count(*) n FROM accounts').get().n, 0); assert.deepEqual(await b.got(), ['falls', 'peak']); await b.page.waitForSelector('#cloud input'); await b.pad(1); await b.page.waitForSelector('#cloud', { state: 'hidden', timeout: 5000 }); assert.equal(await b.page.isVisible('#saves .save-cloud'), true, 'B goes back one page'); assert.match(await held(b.page), /Sign in/);
  await b.pad(1); await b.page.waitForSelector('#saves', { state: 'hidden', timeout: 5000 }); assert.match(await held(b.page), /Saves/);
  assert.deepEqual(faults, []); console.log('Cloud save page: keyboard, controller, mail and GitHub. All right.');
} catch (error) { for (const c of browser.contexts()) for (const p of c.pages()) console.error(p.url(), await p.evaluate(() => [document.activeElement?.outerHTML.slice(0, 200), document.querySelector('.cloud-do')?.innerText, window.account?.state, window.account?.trouble]).catch(String)); console.error(faults.join('\n')); throw error; } finally { await browser.close(); server.close(); }
