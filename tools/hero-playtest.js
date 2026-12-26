// Title-screen -> A01 hand-off regression.

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { launchTestBrowser } from './test-renderer.js';
import { startServer } from './server.js';
import { evidenceFingerprint } from './evidence-fingerprint.js';

const fingerprint=await evidenceFingerprint('tools/hero-playtest.js');
const outputDir = path.resolve('screenshots/halcyon');
await mkdir(outputDir, { recursive: true });

let browser;
let server;
const failures = [];
const check = (condition, message) => {
  if (condition) console.log(`✓ ${message}`);
  else {
    failures.push(message);
    console.error(`✗ ${message}`);
  }
};

try {
  const started = await startServer(0);
  server = started.server;
  browser = await launchTestBrowser();
  const page = await browser.newPage({ viewport: { width: 1100, height: 720 } });
  const pageErrors = [];
  page.on('pageerror', (error) => {
    if (!pageErrors.length) console.error(error);
    pageErrors.push(String(error));
  });
  page.on('console', (message) => {
    if (message.type() === 'error') pageErrors.push(message.text());
  });

  const url = `http://127.0.0.1:${started.port}/?quality=low&post=0&vclouds=0&farflora=0`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction('window.NMS?.booted === true', null, { timeout: 150000 });
  await page.click('#hero-splash');
  await page.waitForFunction(() => {
    const hero = document.querySelector('#hero-overlay');
    const start = document.querySelector('#hero-start-btn');
    return hero && start && !hero.classList.contains('hidden') && !start.disabled;
  }, null, { timeout: 10000 });
  await page.waitForTimeout(900);

  const before = await page.evaluate(() => ({ offset: NMS._internals.ship.introOffset.length() }));
  await page.evaluate(() => {
    const trace = { startedAt: 0, clickedAt: 0, frames: [] };
    window.__heroPlaytest = trace;
    const sample = (now) => {
      const {arrival,departure}=NMS._internals;
      trace.frames.push({
        elapsed: now - trace.startedAt,
        shot: arrival?.shot,
        time: arrival?.time,
        state: NMS.state,
        z: departure?.eye.z,
        cover: Number(document.querySelector('#arrival-cut')?.style.opacity || 0),
        offset: NMS._internals.ship.introOffset.length(),
        heroActive: document.body.classList.contains('hero-active'),
      });
      if (now - trace.startedAt < 3800 || arrival) requestAnimationFrame(sample);
    };
    document.querySelector('#hero-start-btn')?.addEventListener('click', () => {
      trace.clickedAt=performance.now();trace.startedAt=trace.clickedAt;
      requestAnimationFrame(sample);
    }, {capture:true,once:true});
  });
  await page.click('#hero-start-btn');
  try {
    await page.waitForFunction(() => !document.body.classList.contains('hero-active')
      && NMS._internals.ship.introOffset.length() < 0.001, null, { timeout: 85000 });
  } catch (error) {
    console.error(await page.evaluate(() => window.__heroPlaytest.frames.slice(-2)), pageErrors.slice(0,2));
    throw error;
  }
  await page.waitForTimeout(900);

  const result = await page.evaluate(() => ({
    frames: window.__heroPlaytest.frames,
    clickedAt: window.__heroPlaytest.clickedAt,
    startedAt: window.__heroPlaytest.startedAt,
    offset: NMS._internals.ship.introOffset.length(),
  }));
  const frames = result.frames;
  const stages = [...new Set(frames.map(f => f.shot).filter(s => s && !['threshold','done'].includes(s)))];
  check(stages.join(',') === 'orbit,gate,stores', 'orbital menu approaches A01 before entering stores');
  check(frames.some(f => f.elapsed < 850 && f.time > 0), 'camera begins moving on start');
  const indoor = frames.filter(f => f.state === 'hangar');
  check(indoor[0]?.cover > .94 && indoor.at(-1)?.cover === 0, 'change of reference frame is covered');
  check(indoor[0]?.z < -207 && indoor.every((f,i) => !i || f.z >= indoor[i-1].z)
    && Math.abs(indoor.at(-1).z+205)<.001, 'settles into walking position without a jump back');
  check(frames.every(f => !f.shot || f.heroActive), 'HUD stays hidden throughout arrival');
  console.log('Arrival ms', Math.round(frames.at(-1).elapsed), 'longest RAF interval',
    Math.round(Math.max(...frames.slice(1).map((f,i) => f.elapsed-frames[i].elapsed))));
  check(pageErrors.length === 0, `hero hand-off has no page errors (${pageErrors.length})`);

  const after=await evidenceFingerprint('tools/hero-playtest.js');
  check(fingerprint.sourceDigest===after.sourceDigest,'runtime remains fixed during hero hand-off');
  await mkdir('test-results/hero-handoff',{recursive:true});
  await writeFile('test-results/hero-handoff/report.json',JSON.stringify({fingerprint,after,url,
    before,result,errors:pageErrors,failures},null,2));

  await page.screenshot({
    path: path.join(outputDir, '00-hero-handoff.png'),
    fullPage: false,
  });
} finally {
  await browser?.close();
  server?.close();
}

if (failures.length) {
  throw new Error(`Hero hand-off failed: ${failures.join('; ')}`);
}
console.log('DONE - hero hand-off');
