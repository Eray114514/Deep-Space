// Live game, real keyboard input. Survey cameras move the rendered hull only.
// TEST_RENDERER=webgpu|webgl node tools/reactionjetstest.js
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame, testRenderer } from './test-renderer.js';
import { VACUUM_SWEEP_DEG } from '../src/halcyon/ship/ships/halcyon.js';

const out = process.env.SHOT_OUT || 'screenshots/halcyon-jets-' + (testRenderer || 'auto');
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  page.on('pageerror', e => { errors.push(String(e)); console.error(e); });
  page.on('console', m => {
    if (m.type() === 'error') { errors.push(m.text()); console.error(m.text().slice(0,800)); }
  });
  const url = new URL(`http://127.0.0.1:${port}/?nolock=1&nohero=1&farflora=0&buildms=25&time=0&freeze=1`);
  if (process.env.SHIP_ASSETS) url.searchParams.set('shipassets', process.env.SHIP_ASSETS);
  await openTestGame(page,url.href);
  await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
  await page.evaluate(() => NMS.teleport(0,.13,{horizon:true,pitch:-.27}));
  await page.waitForFunction(() => NMS._internals.ship.ext?.hull);
  const names = await page.evaluate(() => {
    const { ship } = NMS._internals;
    const original = ship.update.bind(ship);
    const T = NMS._THREE;
    const aim = new T.Matrix4(), up = new T.Vector3(0,1,0);
    const eye = new T.Vector3(), centre = new T.Vector3(), q = new T.Quaternion();
    ship.update = (dt, nav, ...args) => {
      original(dt,nav,...args);
      if (!window.survey) return;
      eye.fromArray(survey.eye);
      centre.fromArray(survey.aim);
      q.setFromRotationMatrix(aim.lookAt(eye,centre,up)).invert();
      ship.group.quaternion.copy(nav.quat).multiply(q);
      ship.group.position.copy(eye).negate().applyQuaternion(ship.group.quaternion);
    };
    return ship.ext.jets?.jets.map(j => j.name);
  });
  assert.equal(new Set(names).size,14,'all fixed thruster anchors survive packing');
  const blocked = await page.evaluate(sweep => {
    const { ext } = NMS._internals.ship;
    const T = NMS._THREE;
    const ray = new T.Raycaster();
    ray.layers.enableAll();
    ext.group.updateWorldMatrix(true,true);
    const solid = [];
    ext.group.traverseVisible(obj => {
      if (obj.isMesh && !obj.material.transparent) solid.push(obj);
    });
    const hits = [], paths = [];
    for (const jet of ext.jets.jets) {
      const direction = jet.axis.clone().transformDirection(ext.group.matrixWorld);
      ray.far = jet.radius*18;
      for (const [x,y] of [[0,0],[.7,0],[-.7,0],[0,.7],[0,-.7]]) {
        const origin = new T.Vector3(x,y,.04).multiplyScalar(jet.radius)
          .applyQuaternion(jet.rotation).add(jet.position);
        ray.set(ext.group.localToWorld(origin),direction);
        paths.push({origin,direction,far:ray.far,name:jet.name});
        const hit = ray.intersectObjects(solid,false)[0];
        if (hit) hits.push([jet.name,x,y,hit.object.name,hit.distance]);
      }
    }
    // Cover the deployed and stowed extremes and every degree of travel.
    // The aft nozzle rims run particularly close to the swept wing tips.
    for (const wing of ext.wings) {
      const start = wing.rotation.y;
      const sign = wing.name.endsWith('port') ? 1 : -1;
      for (let angle=0;angle<=sweep;angle++) {
        wing.rotation.y = sign * T.MathUtils.degToRad(angle);
        wing.updateWorldMatrix(true,true);
        for (const path of paths) {
          ray.set(path.origin,path.direction);
          ray.far = path.far;
          const hit = ray.intersectObject(wing,true)[0];
          if (hit) hits.push([path.name,wing.name,angle,hit.distance]);
        }
      }
      wing.rotation.y = start;
      wing.updateWorldMatrix(true,true);
    }
    return hits;
  },VACUUM_SWEEP_DEG);
  if (blocked.length) console.log('Blocked outlets', JSON.stringify(blocked));
  const shot = async (id,eye,aim,key,expected) => {
    await page.evaluate(pose => {
      NMS.teleport(0,.13,{horizon:true,pitch:-.27});
      window.survey = pose;
    },{eye,aim});
    await page.waitForFunction(() => !NMS._internals.ship.ext.jets.mesh.visible);
    if (key) await page.keyboard.down(key);
    try {
      await page.waitForFunction(expected => {
        const { mesh, jets } = NMS._internals.ship.ext.jets;
        const active = jets.filter(j => j.level > .8).map(j => j.name.slice(4));
        return mesh.count === expected.length && expected.every(name => active.includes(name));
      },expected,{timeout:10000});
      await page.evaluate(async () => {
        for (let i=0;i<8;i++) await new Promise(resolve => requestAnimationFrame(resolve));
      });
      await page.screenshot({path:`${out}/${id}.png`});
      console.log(id,expected);
    } finally {
      if (key) await page.keyboard.up(key);
    }
  };
  await shot('cold',[9,1.3,-15],[5,-.05,-11],null,[]);
  await shot('reverse',[9,1.3,-15],[5,-.05,-12.1],'s',['brake-port','brake-stbd']);
  await shot('braking-pair',[13,5,-30],[0,0,-6],'s',['brake-port','brake-stbd']);
  await shot('lateral',[31,8,2],[0,0,1],'a',['fore-stbd','aft-stbd']);
  await shot('aft-jet',[13,1.9,18],[9.6,.4,15],'a',['fore-stbd','aft-stbd']);
  await shot('counter',[0,7,36],[0,0,4],'d',['fore-port','aft-port']);
  await shot('forward',[-10,7,36],[0,0,9],'w',[]);
  assert.ok(await page.evaluate(() => NMS._internals.ship.enginePower > .3));
  assert.deepEqual(blocked,[]);
  assert.deepEqual(errors,[]);
} finally {
  await browser.close();
  server.close();
}
