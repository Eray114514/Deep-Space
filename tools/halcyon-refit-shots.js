// Real A01 lighting and the parked HALCYON. Coordinates in the ship frame.
// Supply SHIP_ASSETS for an alternate packed model and probes.
import { mkdir } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame } from './test-renderer.js';

const poses = {
  apron: [[-18,-.56,31],[-1,.35,6.6],1.22,true],
  approach: [[-8.6,-.62,21.8],[-4,.36,13.4],1.15,true],
  keel: [[-2.42,-1.98,14.4],[-3.14,-1.15,9],1.02],
  nadir: [[1.82,-2.14,-4.91],[.36,-1.43,-1.78],1.04],
  underside: [[10.31,-1.34,-5.7],[4.12,-.84,-3.3],1.12],
  stern: [[0,-.565,29.3],[0,.61,17.4],1.53],
  bearing: [[-1.42,-.75,19.28],[.15,-.43,14.95],1.73],
  cheek: [[1.87,-.57,20.54],[3.77,.67,16.79],1.88],
  intake: [[7.71,.66,-13.99],[5.23,-.131,-11.8],1.64],
  engine: [[12.20,1.34,18.16],[8.93,.37,15.17],1.66],
  bow: [[13.54,4.84,-23.63],[1.84,.30,-10.51],1.32],
  side: [[25.3,1.3,11.02],[4.88,.18,2.1],1.13],
  gear: [[5.09,-1.75,12.43],[6.15,-1.614,9.3],2.08],
  gearFront: [[6.92,-1.86,7.44],[6.15,-1.645,9.21],1.47],
  skid: [[5.78,-1.98,11.39],[6.15,-1.928,10.05],1.86],
  nose: [[-.74,-1.8,-10.55],[0,-1.64,-8.13],1.55],
  entry: [[-3.15,-.57,23],[.5,.51,16.2],1.5,true],
};
const out = process.env.SHOT_OUT || 'screenshots/halcyon-refit';
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
try {
  const width = Number(process.env.WIDTH || 1920);
  const page = await browser.newPage({ viewport: { width, height: Math.round(width * 9/16) } });
  const errors = [];
  const report = text => {
    if (!errors.length) console.error(text.slice(0, 2000));
    errors.push(text);
  };
  page.on('pageerror', e => report(e.message));
  page.on('console', m => { if (m.type() === 'error') report(m.text()); });
  const url = new URL('http://127.0.0.1:'+port+'/?quality=ultra&scene=hangar&nohero=1&time=1.5&buildms=22');
  if (process.env.SHIP_ASSETS) url.searchParams.set('shipassets','/'+process.env.SHIP_ASSETS+'/');
  await openTestGame(page,url.href);
  await page.waitForFunction(() => NMS.state === 'hangar' && NMS._internals.ship.heroLoaded);
  await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important }' });
  await page.evaluate(() => {
    NMS.setAdaptiveQualityLocked();
    const d = NMS._internals.departure;
    // Keep the live gate, gear, shadow and light updates. Bypass the walker
    // radius so the camera can inspect the bearings under the parked craft.
    d.walk = function () {
      const { nav, ship } = this;
      nav.pos.copy(this.fixture.p).applyQuaternion(ship.parkedQuat).add(ship.parkedPosUniv);
      nav.quat.copy(ship.parkedQuat).multiply(this.fixture.q);
      return false;
    };
    d.fixture = { p: d.eye.clone().set(0,-.54,29), q: d.nav.quat.clone().identity() };
  });
  for (const id of process.argv[2]?.split(',') ?? Object.keys(poses)) {
    const sequence = await page.evaluate(([eye,target,zoom,open]) => {
      const { departure:d, shipView:v } = NMS._internals, T = NMS._THREE;
      d.fixture.p.fromArray(eye);
      d.fixture.q.setFromRotationMatrix(new T.Matrix4().lookAt(d.fixture.p,
        new T.Vector3(...target),new T.Vector3(0,1,0)));
      v.rampTarget = open ? 1 : 0;
      v.rampT = open ? v.stationRampLimit : 0;
      v.fpZoom = zoom;
      return NMS._pipeline.frameState.sequence;
    },poses[id]);
    await page.waitForFunction(frame => NMS._pipeline.frameState.sequence > frame+12,sequence);
    await page.screenshot({path:out+'/'+id+'.png'});
    console.log(id);
  }
  if (errors.length) throw new Error(errors.join('\n'));
} finally {
  await browser.close();
  server.close();
}
