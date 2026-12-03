// Real surface and foreground poses, captured after presentation with FSR active.
// node tools/csm-shots.js before|after|index|density [pose ...]
import { mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const [mode = 'after', ...poses] = process.argv.slice(2);
const out = 'test-results/csm/' + mode;
const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
const errors = new Set();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', e => errors.add(e.message));
  page.on('console', m => {
    if (/GPUValidationError|Error while parsing WGSL|GPUPipelineError/.test(m.text())) errors.add(m.text());
  });
  const debug = ['index', 'density'].includes(mode);
  const query = new URLSearchParams({ renderer: 'webgpu', quality: 'ultra', nolock: '1', nohero: '1',
    time: '0', fsr: 'native', csm: mode === 'before' ? '0' : '1', csmdebug: debug ? mode : '' });
  await page.goto(`http://127.0.0.1:${port}/?${query}`);
  await page.waitForFunction(() => window.NMS?.booted, null, { timeout: 240000 });
  await page.evaluate(() => {
    if (!NMS._renderer.isWebGPURenderer) throw Error('A hardware WebGPU renderer is required');
    NMS.setAdaptiveQualityLocked(true);
    NMS.resetAdaptiveQuality();
    NMS.setTimeFrozen(true);
  });
  async function clip(name, setup, motion = '', setupArg) {
    if (poses.length && !poses.includes(name)) return;
    await page.evaluate(setup, setupArg);
    await page.waitForTimeout(3200);
    await page.waitForFunction(() => NMS.stats().terrainPending === 0, null, { timeout: 90000 });
    const dir = out + '/' + name;
    await mkdir(dir, { recursive: true });
    const data = await page.evaluate(async ({ motion, debug }) => {
      const { renderer, walkCtl, nav, surfaceWeapons } = NMS._internals;
      const canvas = document.createElement('canvas');
      canvas.width = 1280;
      canvas.height = 720;
      const ctx = canvas.getContext('2d', { alpha: false });
      const frames = [];
      const yaw = walkCtl.yaw;
      for (let i = 0; i < (debug ? 1 : 24); i++) {
        if (motion === 'walk') walkCtl.touchMove.y = 0.8;
        if (motion === 'turn') walkCtl.yaw = yaw + i * 0.019;
        if (motion === 'flight') nav.vel.set(0, 0, -72).applyQuaternion(nav.quat);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
          ctx.drawImage(renderer.domElement, 0, 0, canvas.width, canvas.height);
          frames.push(canvas.toDataURL('image/jpeg', 0.94).split(',')[1]);
          resolve();
        })));
      }
      walkCtl.touchMove.y = 0;
      return { frames, state: NMS.state, ads: surfaceWeapons.ads, info: NMS._pipeline.world?.shadow?.stats,
        sun: NMS.lightingState?.()?.solarElevation, pose: NMS.referenceState()?.playerLocal };
    }, { motion, debug });
    const { frames, ...record } = data;
    await writeFile(dir + '/pose.json', JSON.stringify(record, null, 2));
    const encode = (args, images) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y',
      '-f', 'image2pipe', '-framerate', '12', '-vcodec', 'mjpeg', '-i', '-', ...args],
    { windowsHide: true, input: Buffer.concat(images.map(f => Buffer.from(f, 'base64'))) });
    await writeFile(dir + '/still.jpg', Buffer.from(frames[0], 'base64'));
    if (!debug) {
      encode(['-c:v', 'libx264', '-crf', '17', '-pix_fmt', 'yuv420p', dir + '/clip.mp4'], frames);
      encode(['-vf', 'scale=384:216,tile=4x1', '-frames:v', '1', dir + '/strip.jpg'],
        [frames[0], frames[7], frames[15], frames[23]]);
    }
    console.log(name, record.state, JSON.stringify(record.info));
    if (errors.size) throw Error([...errors].join('\n'));
  }
  const meadow = () => { NMS.setTime(0); NMS.land(0, 0, 'meadow'); NMS.setLocalSunAltitude(0, 58); };
  await clip('meadow-noon', meadow, 'walk');
  await clip('meadow-sunset', () => { NMS.setTime(0); NMS.land(0, 0, 'meadow'); NMS.setLocalSunAltitude(0, 8); }, 'turn');
  await clip('parked', () => { NMS.setTime(0); NMS.land(0, 0, 'meadow'); NMS.setLocalSunAltitude(0, 32); NMS.faceShip(); });
  for (const [name, ads] of [['held', false], ['ads', true]]) {
    if (poses.length && !poses.includes(name)) continue;
    await page.evaluate(meadow);
    await clip(name, aiming => { NMS.surfaceWeapon(0); NMS.lookPitch(-12);
      NMS._internals.surfaceWeapons.ads = aiming; }, '', ads);
    await page.evaluate(() => { NMS._internals.surfaceWeapons.ads = false; });
  }
  async function forestSite() {
    NMS.setTime(0);
    NMS.land(0, 0, 'meadow');
    const p = NMS._planet(0), T = NMS._THREE;
    const up = new T.Vector3().fromArray(NMS.referenceState().playerLocal).normalize();
    const east = new T.Vector3(-up.z, 0, up.x).normalize(), north = new T.Vector3().crossVectors(up, east);
    const at = (x, y) => up.clone().addScaledVector(east, x/p.R).addScaledVector(north, y/p.R).normalize();
    const wooded = d => p.biomeAt(d, p.height(d, p.fullMaxFreq)) === 'forest';
    for (let ring = 1; ring < 400; ring++) for (let k = 0; k < 12; k++) {
      const a = k*Math.PI/6+ring*0.7, x = ring*1500*Math.cos(a), y = ring*1500*Math.sin(a);
      if ([[0,0],[400,0],[-400,0],[0,400],[0,-400]].every(([i,j]) => wooded(at(x+i,y+j)))) {
        NMS.setWalkDirection(at(x, y).toArray());
        return;
      }
    }
    throw Error('Woodland fixture unavailable');
  }
  if (!poses.length || poses.some(p => p.startsWith('forest'))) {
    await page.evaluate(forestSite);
    await clip('forest-noon', () => { NMS.setLocalSunAltitude(0, 58); }, 'walk');
    await clip('forest-sunset', () => { NMS.setLocalSunAltitude(0, 8); }, 'turn');
  }
  await clip('valley', () => {
    const p = NMS._planet(0), T = NMS._THREE;
    let best = -Infinity, eye, forward;
    for (let k = 0; k < 1400; k++) {
      const y = 1 - 2*(k+0.5)/1400, r = Math.sqrt(1-y*y), a = k*2.39996323;
      const d = new T.Vector3(r*Math.cos(a), y, r*Math.sin(a)), e = new T.Vector3(-d.z,0,d.x).normalize();
      const h = p.height(d,128);
      const sample = t => p.height(d.clone().addScaledVector(e,t/p.R).normalize(),128);
      const floor = sample(2400), ridge = sample(5200);
      if (floor <= p.seaLevel+20 || Math.abs(d.y)>0.65) continue;
      const score = Math.min(h-floor, ridge-floor);
      if (score > best) { best = score; eye = d; forward = e; }
    }
    if (!eye) throw Error('Valley fixture unavailable');
    NMS.teleport(0,(p.surfaceRadius(eye)-p.R+115)/p.R,{dir:eye.toArray(),horizon:true,pitch:-0.17});
    const { nav } = NMS._internals;
    const m = new T.Matrix4().lookAt(new T.Vector3(),p.localOffsetToWorld(forward,new T.Vector3()),
      p.localOffsetToWorld(eye,new T.Vector3()));
    nav.quat.setFromRotationMatrix(m);
    NMS.setLocalSunAltitude(0,7);
    NMS.shipVisible(false);
  });
  await clip('lowflight', () => { NMS.shipVisible(true); NMS.coast(0,170); NMS.setLocalSunAltitude(0,17);
    NMS.shipViewDebug.setViewMode('chase'); }, 'flight');
  await clip('cockpit', () => { NMS.shipVisible(true); NMS.coast(0,150); NMS.setLocalSunAltitude(0,22);
    NMS.shipViewDebug.setViewMode('cockpit'); }, 'flight');
  if (!poses.length || poses.includes('camp')) {
    await page.evaluate(() => {
      NMS.teleport(0,6);
      const { universe, starMap } = NMS._internals;
      const star = universe.nearStarsList.find(s => s.id !== universe.system.star.id &&
        starMap.systemPreview(s).bodies.some(b => b.type === 'desert'));
      if (!star || NMS.warpToStar(star.id) !== star.id) throw Error('Desert transit unavailable');
    });
    await page.waitForFunction(() => NMS.state !== 'warp' && NMS.planets().some(b => b.type === 'desert'), null, { timeout:150000 });
    await page.evaluate(() => { const i=NMS.planets().find(p=>p.type==='desert').i; NMS.land(i,0); NMS.setLocalSunAltitude(i,29); });
    await page.waitForTimeout(3000);
    await clip('camp', () => {
      const { surfaceGameplay:g, walkCtl } = NMS._internals, p = walkCtl.planet;
      const o = g.campOriginLocal.clone(), up = o.clone().normalize();
      const eye = o.clone().addScaledVector(g.campAxes[0],26).normalize();
      eye.multiplyScalar(p.surfaceRadius(eye)+1.7);
      walkCtl.enter(p,eye,o.addScaledVector(up,1.5).sub(eye).normalize());
    });
  }
} finally {
  await browser.close();
  server.close();
}
