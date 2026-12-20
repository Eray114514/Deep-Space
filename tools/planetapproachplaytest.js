// Real map dispatch, live ephemeris, no frozen positions or teleport between targets.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const out = 'test-results/universe-scale/approach';
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
const page = await browser.newPage({ viewport: { width: 1440, height: 810 } });
const errors = [];
page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
page.on('console', m => {
  if (/GPUValidationError|invalid shader|compilation failure/i.test(m.text())) errors.push(m.text().slice(0, 300));
});
const wait = predicate => page.waitForFunction(predicate, null, { timeout: 120000 });
try {
  await page.goto('http://127.0.0.1:' + port + '/?nohero=1&nolock=1&quality=ultra&fsr=quality&renderer=webgpu');
  await wait(() => window.NMS?.booted && NMS.startupGates().systemBuilt && NMS.frame() > 10);
  for (const [id, bodyId, name] of [['MW-0002', 'planet-7-moon-0', 'moon'],
    ['MW-0002', 'planet-7', 'giant'], ['0,0,0', 'planet-0', 'home']]) {
    console.log('Selecting', id, bodyId);
    const local = await page.evaluate(async ({ id, bodyId }) => {
      NMS.openStarMap();
      const { universe, starMap } = NMS._internals;
      const local = universe.system.star.id === id;
      if (local) starMap.selectStar(universe.system.star, false);
      else NMS.selectStarMapTarget(id);
      await starMap.enterSystem();
      const body = starMap.systemPreview(universe.starById(id)).bodies.find(b => b.bodyId === bodyId);
      if (!body) throw Error('Missing target ' + bodyId);
      starMap.onBodySelect(body);
      return local;
    }, { id, bodyId });
    await page.locator('#sm-routeAction').click();
    await wait(() => ['warp', 'flyto'].includes(NMS.state));
    if (!local) assert.equal(await page.evaluate(() => NMS.warpPreparationState().targetBodyId), bodyId);
    await wait(() => NMS.state === 'space');
    await page.waitForTimeout(1400);
    const result = await page.evaluate(bodyId => {
      const { universe, nav } = NMS._internals;
      const p = universe.system.bodyById.get(bodyId);
      const dir = nav.pos.clone().sub(p.posUniv);
      const factor = dir.length() / p.R;
      return { id: universe.system.star.id, name: p.name, factor, visible: p.group.visible,
        phase: dir.normalize().dot(p.sunDirWorld), backend: NMS.stats().rendererBackend };
    }, bodyId);
    console.log(name, result);
    await page.screenshot({ path: out + '/' + name + '.jpg', type: 'jpeg', quality: 94 });
    assert.equal(result.backend, 'webgpu');
    assert.equal(result.id, id);
    assert.ok(result.visible && (name === 'giant' ? result.factor > 3 && result.factor < 7
      : Math.abs(result.factor - 2.65) < .06));
    assert.ok(result.phase > 0);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.close();
}
