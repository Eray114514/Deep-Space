// Cold, real-time round trip. Only the final cross-system teardown uses
// a debug command. All motion to and from the two berths uses player input.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame } from './test-renderer.js';

const out = process.env.SHOT_OUT || 'test-results/zhenhai/route';
const width = Number(process.env.WIDTH || 1440);
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
try {
  const page = await browser.newPage({ viewport: { width, height: Math.round(width * 9 / 16) } });
  const errors = [], downloads = new Set();
  function report(msg) {
    if (errors.length < 6) {
      errors.push(msg.slice(0, 1000));
      console.error(errors.at(-1));
    }
  }
  page.on('pageerror', e => report(e.stack || String(e)));
  page.on('console', m => {
    if (m.type() === 'error' || /validation error|invalid shader|compilation failure/i.test(m.text())) {
      report(`${m.text()} ${m.location().url}`);
    }
  });
  page.on('request', r => {
    if (r.url().includes('/assets/zhenhai/')) downloads.add(new URL(r.url()).pathname);
  });
  const wait = async (fn, arg) => {
    try {
      await page.waitForFunction(fn, arg, { timeout: 60000 });
    } catch (error) {
      console.error(String(fn), await page.evaluate(() => ({
        state: NMS.state, ports: NMS.ports(), prompt: document.querySelector('#interact-prompt').textContent,
        position: NMS._internals.shipView.walkPos, deck: NMS._internals.departure?.eye,
        hint: document.querySelector('#hint')?.textContent, fps: NMS.stats().averageFps,
        paused: NMS.stats().paused, hidden: document.hidden,
      })));
      await shot('timeout');
      throw error;
    }
  };
  const press = key => page.keyboard.press(key);
  const shot = name => page.screenshot({ path: `${out}/${name}.png` });
  await openTestGame(page, `http://127.0.0.1:${port}/?nolock=1&nohero=1&scene=hangar&quality=performance&time=1.5`);
  await wait(() => NMS.state === 'hangar' && NMS._internals.ship.heroLoaded);
  assert.equal(await page.evaluate(() => NMS.port().bay.id), 'A01');
  assert.equal(downloads.size, 0, 'D04 must not download on startup');
  async function launch(key) {
    await page.keyboard.down('Shift');
    await page.keyboard.down(key);
    await wait(() => NMS.state === 'shipwalk');
    await page.keyboard.up('Shift');
    await wait(() => NMS._internals.shipView.interactPrompt(true).includes('坐入驾驶座'));
    await page.keyboard.up(key);
    await press('f');
    await wait(() => NMS.state === 'landed');
    await page.keyboard.down('w');
    await wait(() => NMS.state === 'space');
    await page.keyboard.up('w');
  }
  async function arrive(bay) {
    await wait(() => NMS.state === 'flyto');
    await wait(() => NMS.state === 'space');
    await wait(id => document.querySelector('#interact-prompt').textContent.includes(id)
      && !document.querySelector('#berth-marker').hidden, bay);
    await page.waitForTimeout(600);
    const result = await page.evaluate(async () => {
      const { nav, shipView, universe } = NMS._internals, p = NMS.port();
      const { dockGuidance, worldToBerth, berthToWorld } = await import('/src/station/departure.js');
      const { planPortApproach } = await import('/src/station/approach.js');
      const { portPulseRange } = await import('/src/station/contact.js');
      // Check the actual curved corridor, not just the straight lines
      // joining its authored waypoints. Freeze the port for these sweeps.
      const from = berthToWorld(p, nav.pos.clone().set(...p.bay.fairway[0].pos), nav.pos.clone());
      const probe = { pos: from.clone(), vel: nav.vel.clone(), quat: nav.quat.clone() };
      const route = planPortApproach(universe.system, p, probe, false);
      const prev = { pos: from, vel: probe.vel, quat: probe.quat.clone() }, dir = from.clone();
      const steps = Math.ceil(route.duration * 8);
      let clear = true;
      for (let i = 1; i <= steps; i++) {
        route.fly(i * route.duration / steps);
        const length = dir.subVectors(probe.pos, prev.pos).length();
        if (length > .01 && portPulseRange(p, prev, dir.normalize(), length, false, 'step') < length) {
          clear = false;
          break;
        }
        prev.pos.copy(probe.pos);
        prev.quat.copy(probe.quat);
      }
      return { bay: p.bay.id, local: worldToBerth(p, nav.pos, nav.pos.clone()).toArray(),
        guidance: dockGuidance(p, nav, shipView), clear, speed: nav.vel.length() };
    });
    console.log('Approach', result);
    assert.equal(result.bay, bay);
    assert.equal(result.guidance, '');
    assert.equal(result.speed, 0);
    assert.ok(result.clear, 'fairway must clear every exterior assembly');
    assert.ok(Math.abs(result.local[2] - 620) < 1, 'track the rotating berth after release');
    await shot(bay + '-final');
  }

  await launch('w');
  await press('m');
  await wait(() => NMS.starMapOpen);
  await page.waitForTimeout(500);
  assert.deepEqual(await page.locator('#sm-portList button').evaluateAll(nodes => nodes.map(n => n.dataset.port)),
    ['RHEA-TQ', 'CURIE-ZH']);
  await shot('map');
  await page.locator('[data-port="CURIE-ZH"]').click();
  await wait(() => NMS.course && !NMS.starMapOpen);
  await press('g');
  await wait(() => NMS.voyage?.flying);
  await wait(() => NMS.state === 'flyto');
  await wait(() => NMS.port('zh').posUniv.distanceTo(NMS._internals.nav.pos) < 118000);
  await shot('orbit');
  await wait(() => NMS.port('zh').posUniv.distanceTo(NMS._internals.nav.pos) < 75000);
  await shot('yard');
  await wait(() => NMS.port('zh').posUniv.distanceTo(NMS._internals.nav.pos) < 26000);
  await shot('turn-in');
  await arrive('D04');
  assert.ok(downloads.has('/assets/zhenhai/hangar.glb'));
  await press('l');
  await wait(() => NMS._internals.departure?.returning && NMS._internals.departure.port.padZ < 70);
  await shot('capture');
  await wait(() => NMS.state === 'landed');
  assert.equal(await page.evaluate(() => NMS.port().padZ), -104);
  await press('f');
  await wait(() => NMS.state === 'shipwalk' && NMS._internals.shipView.seatT === 1);
  await page.keyboard.down('w');
  await page.keyboard.down('Shift');
  await wait(() => NMS.state === 'hangar');
  await page.keyboard.up('Shift');
  await page.keyboard.up('w');
  await shot('disembark');
  // The walker is facing away from the ramp all the way back to the seat.
  await launch('s');
  await press('m');
  await page.locator('[data-sm-tab="system"]').click();
  await wait(() => document.querySelector('.mode-system:not(.sm-transitioning-in) #sm-portList button:enabled'));
  await page.waitForTimeout(800);
  await shot('system');
  await press('ArrowDown');
  await wait(() => document.activeElement?.dataset.port === 'RHEA-TQ');
  await press('Enter');
  await wait(() => NMS.course && !NMS.starMapOpen);
  await press('g');
  await wait(() => NMS.voyage?.flying);
  await page.waitForTimeout(800);
  await press('g');
  await wait(() => NMS.state === 'space' && !NMS.voyage);
  await press('m');
  await page.locator('[data-port="RHEA-TQ"]').click();
  await wait(() => NMS.course && !NMS.starMapOpen);
  await press('g');
  await arrive('A01');
  await page.evaluate(() => {
    const p = NMS.port('zh');
    window.release = {};
    const deck = p.interior.group.children[0].material.uniforms.deckMap.value;
    if (deck !== p.material.uniforms.deckTex.value) throw new Error('D04 duplicated the deck scan');
    for (const [key, obj] of Object.entries({ skin: p.material, lamps: p.lights.geometry,
      hall: p.interior.group.children[0].geometry, deck, apron: p.material.uniforms.apronTex.value })) {
      window.release[key] = 0;
      obj.addEventListener('dispose', () => window.release[key]++);
    }
    NMS.warpToStar();
  });
  await wait(() => NMS.state === 'space' && NMS.ports().length === 0);
  await wait(() => window.release.skin > 0);
  assert.deepEqual(await page.evaluate(() => window.release), { skin: 1, lamps: 1, hall: 1, deck: 1, apron: 1 });
  await press('m');
  await wait(() => NMS.starMapOpen);
  assert.ok(await page.locator('#sm-ports').isHidden());
  assert.deepEqual(errors, []);
  console.log('PASS A01 → D04, landing, disembark, route cancellation, A01 return and system disposal');
} finally {
  await browser.close();
  server.close();
}
