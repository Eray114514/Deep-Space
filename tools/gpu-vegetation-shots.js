// Record presented game frames on the same home-world sites on both paths.
import { mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const [mode, ...selected] = process.argv.slice(2);
if (!['before', 'after', 'debug', 'fallback', 'quality'].includes(mode)) throw Error('Expected before, after, debug, fallback or quality');
const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  const recordError = message => {
    if (!errors.includes(message)) { errors.push(message); console.error(message); }
  };
  page.on('pageerror', e => recordError(e.message));
  page.on('console', m => {
    if (/GPUValidationError|Error while parsing WGSL|Error while validating|Invalid ComputePipeline/.test(m.text())) recordError(m.text());
  });
  const cpu=mode==='before' || mode==='fallback';
  const fsr = mode === 'quality' ? 'quality' : 'native';
  await page.goto(`http://127.0.0.1:${port}/?renderer=webgpu&quality=ultra&fsr=${fsr}&nolock=1&nohero=1&time=0&gpuveg=${cpu ? 0 : 1}&vegdebug=${Number(mode === 'debug')}`);
  await page.waitForFunction(() => window.NMS?.booted, null, { timeout: 240000 });
  await page.evaluate(() => {
    if (!NMS._renderer.isWebGPURenderer) throw Error('Hardware WebGPU required');
    NMS.setAdaptiveQualityLocked(true);
    NMS.resetAdaptiveQuality();
    NMS.setTimeFrozen(true);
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
        window.vegSite = at(x,y).toArray();
        return;
      }
    }
    throw Error('No woodland fixture');
  });
  for (const pose of selected.length ? selected : ['meadow-noon','meadow-sunset','forest-noon','forest-sunset','lowflight','descent','camp']) {
    await page.evaluate(pose => {
      NMS.setTime(0);
      NMS.land(0, 0, 'meadow');
      if (pose.startsWith('forest')) NMS.setWalkDirection(window.vegSite);
      if (pose === 'lowflight' || pose === 'descent') {
        const p = NMS._planet(0), dir = window.vegSite;
        const elevation = p.height(new NMS._THREE.Vector3(...dir), p.fullMaxFreq);
        NMS.teleport(0,(elevation + (pose === 'descent' ? p.R*0.5 : 95))/p.R,{dir,horizon:true,pitch:-0.35});
        NMS.shipViewDebug.setViewMode('chase');
      }
      NMS.setLocalSunAltitude(0, pose.endsWith('sunset') ? 8 : 55);
      if (pose === 'camp') {
        const { surfaceGameplay:g, walkCtl:w, ship } = NMS._internals;
        g.deployForwardCamp(w.planet, ship.parkedLocal);
        const o = g.campOriginLocal, f = g.campAxes[2], up = g.campAxes[1];
        const eye = o.clone().addScaledVector(f,8).addScaledVector(up,2);
        w.enter(w.planet, eye, o.clone().sub(eye).normalize());
      }
      NMS.setBuildBudget(40);
    }, pose);
    await page.waitForTimeout(3000);
    await page.waitForFunction(pose => {
      const state = NMS.stats();
      return !state.terrainPending && (pose === 'descent' || (!state.grassField.pending && !NMS._ff.pending()));
    }, pose, { timeout: 240000, polling: 650 });
    const dir = `test-results/gpu-vegetation/${mode}/${pose}`;
    await mkdir(dir,{recursive:true});
    const { frames, info } = await page.evaluate(async pose => {
      const {renderer, walkCtl, nav} = NMS._internals;
      const canvas = document.createElement('canvas');
      canvas.width = 1280; canvas.height = 720;
      const ctx = canvas.getContext('2d',{alpha:false}), frames = [];
      const start = NMS.referenceState()?.playerLocal, yaw = walkCtl.yaw;
      for (let i=0; i<24; i++) {
        if (pose.endsWith('noon')) window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
        if (pose.endsWith('sunset')) walkCtl.yaw = yaw + i * 0.019;
        if (pose === 'lowflight') nav.vel.set(0,0,-72).applyQuaternion(nav.quat);
        if (pose === 'descent') {
          const high = NMS._planet(0).R * 0.5;
          NMS.setContinuousAtmosphereAltitude(0,0,{dir:window.vegSite, clearance: high*(16/high)**(i/23), pitch:-0.45});
        }
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
          ctx.drawImage(renderer.domElement,0,0);
          frames.push(canvas.toDataURL('image/jpeg',0.93).split(',')[1]);
          resolve();
        })));
      }
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
      return { frames, info: { start, end:NMS.referenceState()?.playerLocal, state:NMS.state, site:window.vegSite,
        grass:NMS.stats().grassField, trees:NMS._ff.debugStats(), gpu:NMS._pipeline.world.vegetation?.counts } };
    }, pose);
    if (errors.length) throw Error([...new Set(errors)].join('\n'));
    const images = frames.map(v => Buffer.from(v,'base64'));
    const encode = (input,args) => execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','image2pipe',
      '-framerate','12','-vcodec','mjpeg','-i','-',...args],{windowsHide:true,input:Buffer.concat(input)});
    await writeFile(dir+'/pose.json',JSON.stringify(info,null,2));
    await writeFile(dir+'/still.jpg',images[0]);
    encode(images,['-c:v','libx264','-pix_fmt','yuv420p','-crf','18',dir+'/clip.mp4']);
    encode([0,7,15,23].map(i=>images[i]),['-vf','scale=384:216,tile=4x1','-frames:v','1',dir+'/strip.jpg']);
    if (mode === 'debug') await page.screenshot({path:dir+'/counts.jpg'});
    console.log(mode,pose);
  }
} finally {
  await browser.close();
  server.close();
}
