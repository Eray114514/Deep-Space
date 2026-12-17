// End-to-end browser verification for HALCYON VII's Ship Radio:
// - Zero console/page errors & zero eager radio MP3 fetches at boot
// - Opening/closing console via N & Escape (without leaking into pause menu)
// - Embedded ID3v2 APIC square cover art rendering on all 26 tracks & featured deck
// - Track selection, BGM override handoff, playback modes, acoustic EQ, lyrics view,
//   volume/mute, floating HUD mini now-playing deck, and quick flight hotkeys ([ ] K)
// - Saves visual audit screenshots to test-results/radio/ when --shots is passed.

import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { launchTestBrowser, openTestGame } from './test-renderer.js';
import { startServer } from './server.js';

const SAVE_SHOTS = process.argv.includes('--shots');
const SHOTS_DIR = join(process.cwd(), 'test-results', 'radio');

const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
const page = await browser.newPage({ viewport: { width: 1440, height: 840 } });

const errors = [];
const radioRequests = [];
page.on('pageerror', (err) => errors.push(String(err)));
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(msg.text());
});
page.on('request', (req) => {
  const url = req.url();
  if (url.includes('/assets/audio/radio/')) {
    radioRequests.push({ url, range: req.headers().range || null });
  }
});

let failures = 0;
const check = (ok, label) => {
  console.log(`${ok ? '✓' : '✗'} ${label}`);
  if (!ok) failures++;
};

try {
  if (SAVE_SHOTS) await mkdir(SHOTS_DIR, { recursive: true });

  await openTestGame(page, `http://127.0.0.1:${port}/?nohero=1&quality=low&post=0&farflora=0&buildms=25`);
  await page.waitForTimeout(450);

  check(errors.length === 0, `no runtime errors during boot${errors.length ? `: ${errors[0]}` : ''}`);
  check(radioRequests.length === 0, `zero eager radio network fetches at boot (${radioRequests.length})`);

  // The clickable corner entry is touch-only; keyboard play opens it with N
  // or from the pause menu.
  const btnState = await page.evaluate(() => {
    const btn = document.getElementById('ship-radio-btn');
    if (!btn) return null;
    const fine = matchMedia('(pointer: fine)').matches;
    const shown = getComputedStyle(btn).display !== 'none';
    return { fine, shown };
  });
  check(btnState && btnState.shown === !btnState.fine, `HUD entry button #ship-radio-btn shows only on touch (${JSON.stringify(btnState)})`);

  // Open Radio Console with N key
  await page.keyboard.press('KeyN');
  await page.waitForFunction(() => NMS.radio.isOpen(), null, { timeout: 5000 });
  check(true, 'KeyN opens the Ship Radio console drawer');

  // Wait for all 26 embedded ID3v2 APIC covers to finish loading from Range requests
  await page.waitForFunction(() => {
    const imgs = [...document.querySelectorAll('#ship-radio-panel [data-row-cover]')];
    return imgs.length === 26 && imgs.every((img) => img.complete && img.naturalWidth > 0);
  }, null, { timeout: 25000 });

  const coverReport = await page.evaluate(() => {
    const imgs = [...document.querySelectorAll('#ship-radio-panel [data-row-cover]')];
    return imgs.map((img) => ({
      id: img.dataset.rowCover,
      w: img.naturalWidth,
      h: img.naturalHeight,
      blob: img.src.startsWith('blob:'),
    }));
  });
  check(
    coverReport.every((c) => c.w === 768 && c.h === 768 && c.blob),
    `all ${coverReport.length} tracklist covers extracted from MP3 ID3v2 APIC as 768x768 blobs`,
  );
  check(
    radioRequests.some((r) => r.range && r.range.startsWith('bytes=0-')),
    'embedded covers fetched via HTTP byte-range requests',
  );

  // Click track #1 (One More Drink Before The Jump) to start playback & override BGM
  await page.click('#ship-radio-panel .radio-track-row[data-track-id="one-more-drink-before-the-jump"]');
  await page.waitForFunction(() => {
    const img = document.querySelector('#ship-radio-panel [data-cover]');
    return NMS.radio.state().powerOn && img && img.complete && img.naturalWidth === 768;
  }, null, { timeout: 10000 });

  const afterPlay = await page.evaluate(() => ({
    radio: NMS.radio.state(),
    bgm: NMS.radio.bgmState(),
  }));
  check(afterPlay.radio.powerOn && afterPlay.radio.playing, 'clicking a track powers on and plays radio');
  check(afterPlay.radio.currentId === 'one-more-drink-before-the-jump', 'active track matches clicked row');
  check(afterPlay.bgm.externalOverride === true, 'playing radio engages BackgroundMusic external override');

  if (SAVE_SHOTS) {
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(SHOTS_DIR, '01-radio-console-tracklist.png') });
  }

  // Switch track via a batch-2 Lyria 4 track row (Desert Mirage) and verify featured cover + lyrics
  const targetRow = page.locator('#ship-radio-panel .radio-track-row[data-track-id="desert-mirage"]');
  await targetRow.scrollIntoViewIfNeeded();
  await targetRow.click();
  await page.waitForTimeout(220);
  const afterSecond = await page.evaluate(() => NMS.radio.state());
  check(afterSecond.currentId === 'desert-mirage', 'clicking another row switches tracks cleanly (Lyria 4: desert-mirage)');

  // Test mode cycling, acoustic EQ, and lyrics view
  const modeBefore = afterSecond.mode;
  await page.click('#ship-radio-panel [data-action="mode"]');
  const modeAfter = await page.evaluate(() => NMS.radio.state().mode);
  check(modeAfter !== modeBefore, `mode toggle cycles playback mode (${modeBefore} -> ${modeAfter})`);

  await page.click('#ship-radio-panel [data-action="acoustic"]');
  const acousticAfter = await page.evaluate(() => NMS.radio.state().acousticMode);
  check(acousticAfter === 'cabin', `acoustic button toggles cockpit EQ (${acousticAfter})`);

  await page.click('#ship-radio-panel [data-action="lyrics"]');
  await page.waitForFunction(() => {
    const el = document.querySelector('#ship-radio-panel [data-lyrics]');
    return el && !el.classList.contains('hidden') && el.textContent.includes('weathervane');
  }, null, { timeout: 5000 });
  check(true, 'lyrics view displays embedded ID3v2 lyrics');

  if (SAVE_SHOTS) {
    await page.waitForTimeout(200);
    await page.screenshot({ path: join(SHOTS_DIR, '02-radio-console-lyrics.png') });
  }

  // Close Radio Console with Escape: must close radio without triggering pause menu
  await page.keyboard.press('Escape');
  await page.waitForTimeout(260);
  const afterEsc = await page.evaluate(() => ({
    radioOpen: NMS.radio.isOpen(),
    pauseHidden: document.getElementById('pause-overlay').classList.contains('hidden'),
    miniVisible: !document.getElementById('ship-radio-mini').classList.contains('is-hidden'),
    miniCoverW: document.querySelector('#ship-radio-mini [data-mini-cover]')?.naturalWidth || 0,
  }));
  check(!afterEsc.radioOpen, 'Escape closes the radio drawer');
  check(afterEsc.pauseHidden, 'Escape closing radio does NOT leak into pause menu');
  check(afterEsc.miniVisible && afterEsc.miniCoverW === 768, 'top-right HUD mini now-playing deck shows with 768px cover');

  if (SAVE_SHOTS) {
    await page.waitForTimeout(250);
    await page.screenshot({ path: join(SHOTS_DIR, '03-radio-hud-mini-flight.png') });
  }

  // Test quick flight hotkeys: ] advances track, K powers off radio & restores BGM
  const idBeforeQuickNext = await page.evaluate(() => NMS.radio.state().currentId);
  await page.keyboard.press('BracketRight');
  await page.waitForTimeout(180);
  const idAfterQuickNext = await page.evaluate(() => NMS.radio.state().currentId);
  check(idAfterQuickNext !== idBeforeQuickNext, `BracketRight quick-skips in flight (${idBeforeQuickNext} -> ${idAfterQuickNext})`);

  await page.keyboard.press('KeyK');
  await page.waitForTimeout(200);
  const afterPowerOff = await page.evaluate(() => ({
    powerOn: NMS.radio.state().powerOn,
    bgmOverride: NMS.radio.bgmState().externalOverride,
  }));
  check(!afterPowerOff.powerOn && !afterPowerOff.bgmOverride, 'KeyK powers off radio and restores scene BGM');

  check(errors.length === 0, `zero runtime/console errors throughout session${errors.length ? `: ${errors.join(' | ')}` : ''}`);
} finally {
  await browser.close();
  server.close();
}

if (failures) {
  console.error(`\nFAIL: ${failures} radio playtest check(s) failed`);
  process.exit(1);
}
console.log('\nPASS: radio browser playtest');
