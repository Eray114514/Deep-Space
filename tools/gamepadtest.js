// Drive the game with a simulated standard-mapping controller: start from the
// splash, fly with the sticks, pause and resume with Start/B, and check the
// prompts switch to controller glyphs.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchTestBrowser } from './test-renderer.js';

const out = 'test-results/gamepad';
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    const pad = {
      id: 'Test pad (STANDARD GAMEPAD)', index: 0, connected: true, mapping: 'standard', timestamp: 0,
      axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
    };
    window.__pad = pad;
    window.__padSet = (i, on) => { pad.buttons[i] = { pressed: on, touched: on, value: on ? 1 : 0 }; pad.timestamp++; };
    navigator.getGamepads = () => [pad, null, null, null];
  });
  const tap = async (i, hold = 90) => {
    await page.evaluate((b) => window.__padSet(b, true), i);
    await wait(hold);
    await page.evaluate((b) => window.__padSet(b, false), i);
    await wait(260);
  };
  await page.goto(`http://127.0.0.1:${port}/`);
  await page.waitForFunction(() => window.NMS?.booted, null, { timeout: 180000 });
  await page.waitForSelector('#loading', { state: 'hidden', timeout: 120000 }).catch(() => {});
  await page.waitForSelector('#hero-splash:not(.hidden)', { timeout: 60000 });
  await wait(800);

  await tap(0);                                     // A: leave the splash
  await page.waitForSelector('#hero-overlay:not(.hidden)', { timeout: 20000 });
  await wait(1600);
  assert.equal(await page.evaluate(() => document.body.classList.contains('input-gamepad')), true, 'controller becomes the input device');
  await tap(0);                                     // A: start
  await page.waitForSelector('#hero-overlay', { state: 'hidden', timeout: 30000 });
  await page.waitForFunction(() => document.pointerLockElement === document.querySelector('canvas'), null, { timeout: 30000 });
  await wait(9000);
  await page.screenshot({ path: `${out}/flight.png` });

  const glyphs = await page.evaluate(() => [...document.querySelectorAll('#ship-hud-key-lmb .kc, #ship-hud-key-space .kc')].map((k) => k.dataset.pad));
  assert.deepEqual(glyphs, ['RT', 'A'], 'HUD keys show controller buttons');

  // Left stick holds W (the hangar walk), right stick turns the view.
  await page.evaluate(() => {
    window.__seen = { w: 0, look: 0 };
    window.addEventListener('keydown', (e) => { if (e.code === 'KeyW') window.__seen.w++; });
    document.addEventListener('mousemove', (e) => { if (e.movementX > 0) window.__seen.look += e.movementX; });
    window.__pad.axes[1] = -1; window.__pad.axes[2] = 0.8;
  });
  await wait(1500);
  await page.screenshot({ path: `${out}/walk.png` });
  const seen = await page.evaluate(() => { window.__pad.axes[1] = 0; window.__pad.axes[2] = 0; return window.__seen; });
  console.log('input', seen);
  assert.equal(seen.w, 1, 'left stick presses W once and holds it');
  assert.ok(seen.look > 200, 'right stick turns the view');

  // Start pauses (virtual lock released), B resumes.
  await tap(9);
  await page.waitForSelector('#pause-overlay:not(.hidden)', { timeout: 10000 });
  await page.screenshot({ path: `${out}/pause.png` });
  await tap(1);
  await page.waitForSelector('#pause-overlay.hidden', { state: 'attached', timeout: 10000 });
  assert.equal(await page.evaluate(() => document.pointerLockElement === document.querySelector('canvas')), true, 'resume takes the virtual lock again');

  // A real keypress hands the prompts back to the keyboard.
  await page.keyboard.press('ShiftLeft');
  await wait(300);
  assert.equal(await page.evaluate(() => document.body.classList.contains('input-gamepad')), false, 'keyboard takes over');
  assert.deepEqual(errors, []);
  console.log('gamepadtest: PASS');
} finally {
  await browser.close();
  server.close();
}
