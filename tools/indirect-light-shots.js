// Real surface and foreground poses, captured after presentation with FSR active.
// node tools/indirect-light-shots.js before|after|diagnostics|normal|roughness|metalness|diffuse|reflection [pose ...]
// LIGHT_SHOTS_ROOT=test-results/x LIGHT_SHOTS_LABEL=name keep the mode but write to <root>/<label>;
// LIGHT_SHOTS_QS='a=1&b=2' adds URL parameters.
import { mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const [mode = 'after', ...poses] = process.argv.slice(2);
const root = process.env.LIGHT_SHOTS_ROOT || 'test-results/ssr-gi';
const out = root + '/' + (process.env.LIGHT_SHOTS_LABEL || mode);
const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
const errors = new Set();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', e => errors.add(e.stack || e.message));
  page.on('console', m => {
    if (/GPUValidationError|Error while parsing WGSL|GPUPipelineError|Invalid RenderPipeline|Error while validating/.test(m.text())) errors.add(m.text());
  });
  const debug = !['before','after'].includes(mode);
  const query = new URLSearchParams({ renderer: 'webgpu', quality: 'ultra', nolock: '1', nohero: '1',
    time: '0', fsr: 'native', ssgi: mode === 'before' ? '0' : '1', ssr: mode === 'before' ? '0' : '1',
    lightdebug: mode==='diagnostics' ? 'normal' : debug ? mode : '' });
  // LIGHT_SHOTS_QS=outdoorlook=0 appends extra URL state.
  for (const [k, v] of new URLSearchParams(process.env.LIGHT_SHOTS_QS || '')) query.set(k, v);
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
    await page.evaluate(() => NMS.setBuildBudget(50));
    await page.waitForTimeout(3200);
    await page.waitForFunction(() => NMS.stats().terrainPending === 0, null, { timeout: 150000 });
    await page.evaluate(() => NMS.setBuildBudget(0));
    await page.waitForTimeout(500);
    // Streaming can outlast the draw animation or the automatic weapon inspection.
    // Match the resting carry (or fully raised sight) in both builds.
    await page.waitForFunction(() => {
      if (NMS.state !== 'walk') return true;
      const { surfaceWeapons } = NMS._internals;
      const model = surfaceWeapons.models[surfaceWeapons.index]?.viewmodel;
      return model?.state === 'idle' && (surfaceWeapons.ads ? model.ads > 0.99 : model.equipState() === 'lowered');
    }, null, { timeout: 90000 });
    if (mode==='diagnostics') {
      for (const diagnostic of ['normal','roughness','metalness','diffuse','reflection']) {
        const start = await page.evaluate(d => {
          NMS._pipeline.indirectLight.debug = d;
          NMS._pipeline.frameState.invalidate('lighting-debug-view');
          return NMS.frame();
        }, diagnostic);
        await page.waitForFunction(first => NMS.frame() >= first + 12, start);
        const { pixels, pose } = await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => {
          resolve({ pixels: NMS._renderer.domElement.toDataURL('image/jpeg', 0.95).split(',')[1],
            pose: { state: NMS.state, direction: NMS._internals.camera.quaternion.toArray(),
              playerLocal: NMS.referenceState()?.playerLocal, frame: NMS.frame() } });
        })));
        const folder=root+'/'+(process.env.LIGHT_SHOTS_LABEL ? process.env.LIGHT_SHOTS_LABEL+'-' : '')+diagnostic+'/'+name;
        await mkdir(folder,{recursive:true});
        await writeFile(folder+'/still.jpg',Buffer.from(pixels,'base64'));
        await writeFile(folder+'/pose.json', JSON.stringify(pose, null, 2));
      }
      if (errors.size) throw Error([...errors].join('\n'));
      console.log('diagnostics',name);
      return;
    }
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
      const heading = nav.quat.clone(), bankRotation = new NMS._THREE.Quaternion();
      const bankAxis = new NMS._THREE.Vector3(0, 0, 1);
      const right = new NMS._THREE.Vector3(), up = new NMS._THREE.Vector3();
      let maxBankDegrees = 0;
      for (let i = 0; i < (debug ? 1 : 24); i++) {
        if (motion === 'walk') window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
        if (motion === 'turn') walkCtl.yaw = yaw + i * 0.019;
        if (motion === 'sway' || motion === 'pan') {
          const amplitude = motion === 'pan' ? 13 : 6;
          const angle = frame => amplitude * Math.sin(frame * Math.PI / 23);
          const step = i ? angle(i) - angle(i - 1) : 0;
          NMS.lookYaw(step);
          if (motion === 'sway') surfaceWeapons.onLookDelta(step * Math.PI / (180 * 0.0024 * surfaceWeapons.lookScale), 0);
        }
        if (motion === 'bank') {
          // Atmospheric horizon assist damps small incremental rotations between captures.
          const angle = 0.85 * Math.sin(i * Math.PI / 23);
          nav.quat.copy(heading).multiply(bankRotation.setFromAxisAngle(bankAxis, angle));
        }
        if (motion === 'flight' || motion === 'bank') nav.vel.set(0, 0, -72).applyQuaternion(nav.quat);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
          ctx.drawImage(renderer.domElement, 0, 0, canvas.width, canvas.height);
          frames.push(canvas.toDataURL('image/jpeg', 0.94).split(',')[1]);
          if (motion === 'bank') {
            const vertical = NMS._internals.spaceCtl.surfaceUp;
            right.set(1,0,0).applyQuaternion(nav.quat);
            up.set(0,1,0).applyQuaternion(nav.quat);
            const roll = Math.atan2(right.dot(vertical), up.dot(vertical));
            maxBankDegrees = Math.max(maxBankDegrees, Math.abs(roll) * 180 / Math.PI);
          }
          resolve();
        })));
      }
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
      if (motion === 'bank' && !debug && maxBankDegrees < 12) throw Error('The rendered flight did not bank');
      return { frames, maxBankDegrees: motion === 'bank' ? maxBankDegrees : undefined,
        state: NMS.state, ads: surfaceWeapons.ads, rain: NMS.weatherState()?.effects?.rainVisible,
        sun: NMS.stats().environment.solarElevation, pose: NMS.referenceState()?.playerLocal,
        hours: NMS.time().hours,
        system: NMS._internals.universe.system.star.id };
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
    console.log(name, record.state, record.sun);
    if (errors.size) throw Error([...errors].join('\n'));
  }
  const meadow = () => { NMS.setTime(0); NMS.land(0, 0, 'meadow'); NMS.setLocalSunAltitude(0, 58); };
  await clip('meadow-noon', meadow, 'walk');
  await clip('meadow-sunset', () => { NMS.setTime(0); NMS.land(0, 0, 'meadow'); NMS.setLocalSunAltitude(0, 8); }, 'turn');
  const besideShip = ([sun, weather]) => {
    NMS.setTime(0); NMS.land(0, 0, 'meadow'); NMS.setLocalSunAltitude(0, sun);
    if (weather) NMS.setWeatherFixture(0,weather);
    const {ship,walkCtl}=NMS._internals;
    walkCtl.planet.localPositionToWorld(ship.parkedLocal,ship.parkedPosUniv);
    NMS.faceShip();
  };
  await clip('parked',besideShip,'',[32,null]);
  for (const [name, ads] of [['held', false], ['ads', true]]) {
    if (poses.length && !poses.includes(name)) continue;
    await page.evaluate(meadow);
    await clip(name, aiming => { NMS.surfaceWeapon(0); NMS.lookPitch(-12);
      NMS._internals.surfaceWeapons.ads = aiming; }, 'sway', ads);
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
    for (const [name, elevation] of [['forest-noon',58],['forest-sunset',8]]) {
      if (poses.length && !poses.includes(name)) continue;
      await page.evaluate(forestSite);
      await clip(name, angle => { NMS.setLocalSunAltitude(0,angle); }, elevation === 8 ? 'turn' : 'walk', elevation);
    }
  }
  if (!poses.length || poses.includes('forest-trunk')) {
    await page.evaluate(forestSite);
    await page.evaluate(() => NMS.setLocalSunAltitude(0, 58));
    await page.waitForFunction(() => NMS._planet(0).group.children.some(mesh =>
      mesh.name.startsWith('trees:near:') && mesh.visible && mesh.count));
    await clip('forest-trunk', () => {
      const { walkCtl } = NMS._internals, p = walkCtl.planet, T = NMS._THREE;
      const instance = new T.Matrix4(), candidate = new T.Vector3(), root = new T.Vector3();
      let closest = Infinity;
      for (const mesh of p.group.children) {
        if (!mesh.visible || !mesh.name.startsWith('trees:near:')) continue;
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, instance);
          candidate.setFromMatrixPosition(instance).applyMatrix4(mesh.matrix);
          const distance = candidate.distanceToSquared(walkCtl.posLocal);
          if (distance < closest) {
            closest = distance;
            root.copy(candidate);
          }
        }
      }
      const up = root.clone().normalize();
      const sun = p.sunDirLocal.clone().projectOnPlane(up).normalize();
      const dir = root.clone().addScaledVector(sun, -4).normalize();
      const eye = dir.clone().multiplyScalar(p.surfaceRadius(dir) + walkCtl.eyeHeight);
      walkCtl.enter(p, eye, root.addScaledVector(up, 1.1).sub(eye).normalize());
    }, 'turn');
  }
  await clip('hull', () => {
    NMS.setTime(0); NMS.land(0,0,'meadow'); NMS.setLocalSunAltitude(0,32);
    const { ship, walkCtl } = NMS._internals, p = walkCtl.planet;
    const eye = new NMS._THREE.Vector3(-12,1.8,-16).applyQuaternion(ship.parkedLocalQuat).add(ship.parkedLocal);
    eye.normalize().multiplyScalar(p.surfaceRadius(eye.clone())+walkCtl.eyeHeight);
    p.localPositionToWorld(ship.parkedLocal,ship.parkedPosUniv);
    walkCtl.enter(p,eye,ship.parkedLocal.clone().sub(eye).normalize());
    NMS.faceShip();
  });
  // The same hull view with the sun behind the camera's left shoulder: lit paint against its shadow.
  await clip('hull-lit', () => {
    NMS.setTime(0); NMS.land(0,0,'meadow');
    const { ship, walkCtl } = NMS._internals, T = NMS._THREE;
    const offset = new T.Vector3(-12,1.8,-16).applyQuaternion(ship.parkedLocalQuat);
    const side = new T.Vector3(-1,0,0).applyQuaternion(ship.parkedLocalQuat);
    NMS.setLocalSunAltitude(0,32,{ azimuthHint: offset.normalize().addScaledVector(side,0.6).toArray() });
    const p = walkCtl.planet;
    const eye = new T.Vector3(-12,1.8,-16).applyQuaternion(ship.parkedLocalQuat).add(ship.parkedLocal);
    eye.normalize().multiplyScalar(p.surfaceRadius(eye.clone())+walkCtl.eyeHeight);
    p.localPositionToWorld(ship.parkedLocal,ship.parkedPosUniv);
    walkCtl.enter(p,eye,ship.parkedLocal.clone().sub(eye).normalize());
    NMS.faceShip();
  });
  await clip('night',besideShip,'',[-26,null]);
  await clip('rain',besideShip,'',[34,'storm']);
  if (!poses.length || poses.includes('shipwalk')) {
    await page.evaluate(() => {
      NMS.setWeatherFixture(0,null); NMS.setTime(0); NMS.land(0,0,'meadow'); NMS.setLocalSunAltitude(0,34);
      const {ship, walkCtl, nav} = NMS._internals, p = walkCtl.planet;
      const eye = ship.parkedLocal.clone().addScaledVector(ship.parkedLocal.clone().normalize(),1.7);
      walkCtl.enter(p,eye,ship.parkedLocal.clone().sub(eye).normalize());
      p.localPositionToWorld(eye,nav.pos);
    });
    await page.waitForFunction(()=>NMS.shipDistance()<60);
    if (!await page.evaluate(()=>NMS.board())) throw Error('Boarding failed');
    await page.waitForFunction(()=>NMS.state==='shipwalk');
    await clip('shipwalk', () => { NMS.shipViewDebug.teleportNearRamp(); NMS.lookYaw(180); }, 'pan');
  }
  await page.evaluate(()=>NMS.setWeatherFixture(0,null));
  for (const [name, cockpit] of [['lowflight', false], ['cockpit', true]]) {
    if (poses.length && !poses.includes(name)) continue;
    await page.evaluate(forestSite);
    await clip(name, inside => {
      const { playerLocal, terrainRadius } = NMS.referenceState(), p = NMS._planet(0);
      const dir = new NMS._THREE.Vector3().fromArray(playerLocal).normalize().toArray();
      NMS.shipVisible(true);
      NMS.teleport(0,(terrainRadius-p.R+95)/p.R,{dir,horizon:true,pitch:-0.24});
      NMS.setLocalSunAltitude(0,inside ? 19 : 26,{faceSun:inside});
      NMS.shipViewDebug.setViewMode(inside ? 'cockpit' : 'chase');
    }, cockpit ? 'flight' : 'bank', cockpit);
  }
  if (!poses.length || poses.includes('camp')) {
    await page.evaluate(() => {
      NMS.teleport(0,6);
      if (NMS.warpToStar('MW-0002') !== 'MW-0002') throw Error('Desert transit unavailable');
    });
    await page.waitForFunction(() => NMS.state !== 'warp' && NMS.planets().some(b => b.type === 'desert'), null, { timeout:150000 });
    await page.evaluate(() => {
      NMS.setTime(0);
      const i = NMS.planets().find(p=>p.type==='desert').i;
      NMS.land(i,0);
      NMS.setLocalSunAltitude(i,29,{azimuthHint:[1,0,0]});
    });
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
