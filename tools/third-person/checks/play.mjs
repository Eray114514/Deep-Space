// The page as a person has it: real keys and buttons, in a window, timed.
//   node tools/third-person/checks/play.mjs [out folder]      HEADED=1 shows the window
import { mkdirSync } from 'node:fs';
import { startServer } from '../../server.js';
import { launchWebGPUHardwareBrowser } from '../../browser.js';
const out = process.argv[2] || 'test-results/tp-lab/live'; mkdirSync(out, { recursive: true });
setTimeout(() => { console.log('too long'); process.exit(3); }, 90000).unref();
const { server, port } = await startServer(0), browser = await launchWebGPUHardwareBrowser({ headless: process.env.HEADED ? false : undefined });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.on('pageerror', (e) => console.log('ERROR', e.stack)); page.on('console', (m) => { if (m.type() === 'error') console.log('console:', m.text().slice(0, 120), m.location()?.url); });
page.on('response', (r) => { if (r.status() >= 400) console.log(r.status(), r.url()); });
const t0 = Date.now(); await page.goto(`http://127.0.0.1:${port}/tools/third-person-lab.html`); await page.waitForFunction(() => window.ready, null, { timeout: 60000 });
console.log('ready after', Date.now() - t0, 'ms', await page.evaluate(async () => { const a = (await navigator.gpu.requestAdapter()).info; return a.vendor + ' ' + a.architecture + ' ' + a.description; }));
await page.evaluate(() => { window.gaps = []; let l = performance.now(); const f = (n) => { gaps.push(n - l); l = n; requestAnimationFrame(f); }; requestAnimationFrame(f); });
const fps = (what) => page.evaluate((what) => { const g = gaps.splice(0).slice(2).sort((a, b) => a - b); return `${what}: ${(1000 * g.length / g.reduce((a, b) => a + b, 0)).toFixed(0)} fps, worst 1% ${g[Math.floor(g.length * .99)]?.toFixed(0)} ms | ${document.getElementById('read').textContent.replaceAll('\n', ' ')}`; }, what);
const wait = (ms) => page.waitForTimeout(ms), shot = (n) => page.screenshot({ path: `${out}/${n}.jpg`, type: 'jpeg', quality: 85 });
const k = page.keyboard, say = async (w) => console.log(await fps(w));
await wait(1200); await say('stand'); await shot('1-stand');
await k.down('KeyW'); await wait(1500); await say('walk'); await k.up('KeyW'); await k.down('KeyS'); await wait(350); await shot('2-turn'); await wait(900); await k.up('KeyS'); await say('turn');
await k.down('ShiftLeft'); await k.down('KeyW'); await wait(1500); await k.press('Space'); await wait(350); await shot('3-jump'); await wait(700); await k.up('KeyW'); await k.up('ShiftLeft'); await say('run and jump');
await k.press('Digit4'); await wait(300); await k.down('KeyW'); await wait(2500); await shot('4-rubble'); await say('rubble'); await k.up('KeyW');
await k.press('Digit3'); await page.click('#prints'); await page.click('#bones'); await k.down('KeyW'); await wait(3500); await shot('5-stairs-prints-bones'); await say('stairs, prints and bones'); await k.up('KeyW'); await page.click('#prints'); await page.click('#bones');
await k.press('Digit1'); await page.mouse.move(700, 450); await page.mouse.down({ button: 'right' }); await k.down('KeyD'); await wait(900); await page.mouse.move(900, 470, { steps: 8 }); await wait(500); await shot('6-aim-strafe'); await say('strafe'); await k.up('KeyD'); await page.mouse.up({ button: 'right' });
await k.press('KeyC'); await wait(900); await shot('7-crouch'); await k.press('KeyC');
await k.press('KeyT'); await wait(200); console.log('speed buttons:', await page.evaluate(() => [...document.getElementById('speeds').children].map((b) => b.textContent + (b.getAttribute('aria-pressed') === 'true' ? '*' : '')).join(' '))); await k.press('KeyT');
await page.mouse.wheel(0, 600); await wait(500); await k.press('KeyH'); await wait(200); await shot('8-far-hidden'); await k.press('KeyH');
await page.evaluate(() => document.exitPointerLock()); await wait(200); await page.click('#sound'); await page.click('#sound'); await page.click('#places button:nth-child(5)'); await wait(300); console.log('place 5:', await page.evaluate(() => [tp.mover.s.x, tp.mover.s.z].map((n) => n.toFixed(1)).join(','))); await page.click('#demo'); await wait(5200); await shot('9-demo'); await say('demo'); await wait(11500); await shot('10-demo-later'); await say('demo later'); await page.click('#demo'); console.log('demo off:', await page.getAttribute('#demo', 'aria-pressed'));
console.log('gpu errors:', await page.evaluate(() => [...new Set(tp.bad)].length)); await browser.close(); server.close(); process.exit(0);
