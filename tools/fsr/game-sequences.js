// Capture each presented canvas inside rAF, including fast motion between
// screenshots. Store the HUD separately at display resolution.
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {startServer} from '../server.js';
import {launchWebGPUHardwareBrowser} from '../browser.js';

const mode = process.argv[2] || 'native';
const only = new Set(process.argv.slice(3));
const dir = 'test-results/fsr31-phase2/'+mode;
await mkdir(dir,{recursive:true});
const {server,port} = await startServer(0, { archivedRoutes: true });
const browser = await launchWebGPUHardwareBrowser();
const errors = new Set(), records = only.size
  ? JSON.parse(await readFile(dir+'/results.json','utf8').catch(()=>'{"records":[]}')).records.filter(r=>!only.has(r.name))
  : [];
try {
  const page = await browser.newPage({viewport:{width:960,height:540}});
  page.on('pageerror', e=>errors.add(e.message));
  page.on('console', m=>{if(/GPUValidationError|Error while parsing WGSL|GPUPipelineError/.test(m.text())) errors.add(m.text().slice(0,600))});
  await page.goto('http://127.0.0.1:'+port+'/?renderer=webgpu&quality=high&time=0&nolock=1&nohero=1&fsr='+mode);
  await page.waitForFunction(()=>window.NMS?.booted,null,{timeout:180000});
  await page.evaluate(()=>{NMS.setAdaptiveQualityLocked(true);NMS.resetAdaptiveQuality();NMS.setTimeFrozen(true);});
  async function clip(name, setup, delay = 1600) {
    if(setup) await page.evaluate(setup);
    if(only.size && !only.has(name)) return;
    await page.waitForTimeout(delay);
    if (name === 'forest') {
      await page.waitForFunction(() => {
        const s = NMS.stats();
        return s.terrainChunks > 0 && s.terrainPending === 0;
      }, null, {timeout: 90000});
    }
    const {frames, crossed} = await page.evaluate(async (name)=>{
      const {renderer,walkCtl,surfaceWeapons,nav} = NMS._internals;
      const canvas = document.createElement('canvas');
      canvas.width=960;canvas.height=540;
      const ctx=canvas.getContext('2d',{alpha:false}), frames=[];
      const dir=nav.quat.clone(), axis=new NMS._THREE.Vector3(0,0,1);
      const turn=walkCtl.yaw;
      const warpDuration=name==='warp'?NMS.holdTransit('warp',0).plan.duration:0;
      const portalDistance = name === 'rift' ? 3.5 * NMS.riftState().halfWidth : 0;
      let crossed = false;
      for(let f=0;f<18;f++) {
        if(name==='meadow'||name==='forest') {for(const [code,held] of [['KeyW',true],['ShiftLeft',f>=9]]) window.dispatchEvent(new KeyboardEvent(held?'keydown':'keyup',{code}));}
        if(name==='turn') walkCtl.yaw=turn+f*0.085;
        if(name==='ship'||name==='cockpit') nav.quat.copy(dir).multiply(new NMS._THREE.Quaternion().setFromAxisAngle(axis,Math.sin(f/12)*0.32));
        if(name==='ads') surfaceWeapons.ads=f>=4;
        if(name==='fire'){surfaceWeapons.trigger=f>=4&&f<13;surfaceWeapons.justPressed=f===4;}
        if(name==='warp') NMS.holdTransit('warp',(0.21+f*0.022)*warpDuration);
        if(name==='rift' && !crossed) {
          NMS.approachRift(f < 15 ? portalDistance * (1 - f / 15) : -10, {yaw:0.0001});
        }
        if(name==='landing') await new Promise(resolve=>setTimeout(resolve,300));
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
          ctx.drawImage(renderer.domElement,0,0,960,540);
          frames.push(canvas.toDataURL('image/jpeg',0.96).split(',')[1]);
          resolve();
        })));
        if (name === 'rift') crossed ||= NMS.riftState().arrived;
      }
      for(const code of ['KeyW','ShiftLeft']) window.dispatchEvent(new KeyboardEvent('keyup',{code}));
      surfaceWeapons.trigger=false;
      return {frames, crossed};
    },name);
    const path=dir+'/'+name;
    await mkdir(path,{recursive:true});
    await Promise.all(frames.map((data,i)=>writeFile(path+'/f'+String(i).padStart(2,'0')+'.jpg',Buffer.from(data,'base64'))));
    await page.screenshot({path:path+'/hud.jpg'});
    if (mode === 'native' && ['forest','ship','cockpit','fire','rain','underwater','camp','rift','orbit'].includes(name)) {
      for (const diagnostic of ['motion','reactive','composition']) {
        await page.evaluate(d=>{
          NMS._pipeline.fsrDebug=d;
          if (d==='motion') {
            const {walkCtl,nav}=NMS._internals;
            let remaining=18;
            function pan() {
              if(NMS.state==='walk') walkCtl.yaw+=0.012;
              else nav.quat.multiply(new NMS._THREE.Quaternion().setFromAxisAngle(new NMS._THREE.Vector3(0,1,0),0.008));
              if(--remaining>0) requestAnimationFrame(pan);
            }
            requestAnimationFrame(pan);
          }
        },diagnostic);
        await page.waitForTimeout(100);
        await page.screenshot({path:path+'/'+diagnostic+'.jpg'});
      }
      await page.evaluate(()=>{NMS._pipeline.fsrDebug=null;});
    }
    if (mode !== 'off' && ['idle','ship'].includes(name)) {
      for (const strength of [0.3,0.55,0.8]) {
        await page.evaluate(s=>{NMS._pipeline.fsrSharpness=s;},strength);
        await page.waitForTimeout(120);
        await page.screenshot({path:path+'/sharp-'+strength+'.png'});
      }
      await page.evaluate(()=>{NMS._pipeline.fsrSharpness=0.55;});
    }
    const ff = args=>execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-y',...args],{windowsHide:true});
    ff(['-framerate','12','-i',path+'/f%02d.jpg','-c:v','libx264','-preset','veryfast','-crf','16','-pix_fmt','yuv420p',path+'/clip.mp4']);
    ff(['-i',path+'/f%02d.jpg','-vf',"select='not(mod(n,4))',scale=384:216,tile=5x1",'-frames:v','1',path+'/strip.jpg']);
    const state=await page.evaluate(()=>({state:NMS.stats().state, history:NMS.temporalState(), ammo:NMS.surfaceWeaponState().ammo,
      ads:NMS.surfaceWeaponState().ads, rain:NMS.weatherState()?.effects?.rainVisible, rift:NMS.riftState().open,
      render:NMS._pipeline.sceneTarget.width,display:NMS._renderer.domElement.width}));
    if (name === 'rift') {
      state.crossed = crossed;
      if (!crossed) throw Error('Rift threshold crossing missing from sequence');
    }
    records.push({name,...state});console.log(name,JSON.stringify(state));
    await writeFile(dir+'/results.json',JSON.stringify({records,errors:[...errors]},null,2));
  }
  await clip('start');
  await clip('meadow',()=>{NMS.land(0,0,'meadow');NMS.setLocalSunAltitude(0,38)},4000);
  await clip('idle',()=>NMS.surfaceWeapon(0));
  await clip('ads');
  await clip('fire',()=>{NMS._internals.surfaceWeapons.ads=false;});
  await clip('turn');
  await clip('rain',()=>NMS.setWeatherFixture(0,'storm'),3500);
  await clip('forest',()=>{
    NMS.setWeatherFixture(0,null);NMS.land(0,0,'meadow');
    const p=NMS._planet(0),T=NMS._THREE,up=new T.Vector3().fromArray(NMS.referenceState().playerLocal).normalize();
    const east=new T.Vector3(-up.z,0,up.x).normalize(),north=new T.Vector3().crossVectors(up,east);
    const at=(x,y)=>up.clone().addScaledVector(east,x/p.R).addScaledVector(north,y/p.R).normalize();
    const wooded=d=>p.biomeAt(d,p.height(d,p.fullMaxFreq))==='forest';
    for(let ring=1;ring<400;ring++) for(let k=0;k<12;k++){
      const a=k*Math.PI/6+ring*0.7,x=ring*1500*Math.cos(a),y=ring*1500*Math.sin(a),d=at(x,y);
      if(wooded(d)&&d.dot(p.sunDirLocal)>0.45&&[[400,0],[-400,0],[0,400],[0,-400]].every(([i,j])=>wooded(at(x+i,y+j)))) {
        NMS.setWalkDirection(d.toArray());return;
      }
    }
    throw Error('Sunlit forest site unavailable');
  },6000);
  await clip('underwater',()=>NMS.dive(0));
  await clip('lowflight',()=>NMS.setWaterWake(0,{height:12,speed:180}));
  if (!only.size || only.has('landing')) {
    await page.evaluate(() => {
      NMS.dive(0);
      const p = NMS._planet(0);
      const dir = new NMS._THREE.Vector3();
      for (let k = 0; k < 4000; k++) {
        const y = 1 - 2 * (k + 0.5) / 4000, r = Math.sqrt(1 - y * y);
        const longitude = k * 2.399963229728653;
        dir.set(r * Math.cos(longitude), y, r * Math.sin(longitude));
        if (p.seaLevel - p.height(dir, p.fullMaxFreq) > 600 && dir.dot(p.sunDirLocal) > 0.25) {
          NMS.teleport(0, (p.seaRadius + 150 - p.R) / p.R, {dir: dir.toArray(), horizon: true, pitch: -0.22});
          return;
        }
      }
      throw new Error('Deep landing column unavailable');
    });
    await page.waitForFunction(()=>!document.getElementById('land-btn').classList.contains('hidden'));
    await page.keyboard.press('KeyL');
    await page.waitForFunction(()=>NMS.state==='landing' || NMS.state==='landed');
    await clip('landing', null, 0);
    await page.waitForFunction(()=>NMS.state==='landed',null,{timeout:120000});
  }
  await clip('orbit', () => {
    NMS.dive(0);
    NMS.teleport(0, 1.4);
    NMS.shipViewDebug.setViewMode('chase');
  });
  await clip('ship',()=>NMS.shipViewDebug.setViewMode('chase'));
  await clip('cockpit',()=>NMS.shipViewDebug.setViewMode('cockpit'));
  await clip('warp',()=>NMS.holdTransit('warp',0.9));
  await page.evaluate(()=>{NMS.releaseTransit();NMS.teleport(0,6);});
  await page.waitForTimeout(1000);
  await page.evaluate(()=>{
    const {universe,starMap}=NMS._internals;
    const candidate=universe.nearStarsList.find(s=>s.id!==universe.system.star.id && starMap.systemPreview(s).bodies.some(b=>b.type==='desert'));
    if(!candidate)throw Error('No neighboring desert body');
    if(NMS.warpToStar(candidate.id)!==candidate.id)throw Error('Desert transit was not scheduled');
  });
  await page.waitForFunction(()=>NMS.stats().state!=='warp'&&NMS.planets().some(b=>b.type==='desert'),null,{timeout:150000});
  await page.evaluate(()=>NMS.land(NMS.planets().find(p=>p.type==='desert').i,0));
  await page.waitForTimeout(3000);
  await clip('camp',()=>{
    const {surfaceGameplay:g,walkCtl}=NMS._internals,p=walkCtl.planet;
    const o=g.campOriginLocal.clone(),up=o.clone().normalize();
    const eye=o.clone().addScaledVector(g.campAxes[0],26).normalize();
    eye.multiplyScalar(p.surfaceRadius(eye)+1.7);
    walkCtl.enter(p,eye,o.addScaledVector(up,1.5).sub(eye).normalize());
  });
  await page.evaluate(()=>NMS.teleport(0,2));
  const target=await page.evaluate(()=>{
    const {universe,starMap}=NMS._internals;
    const s=universe.nearStarsList.find(s=>s.id!==universe.system.star.id && starMap.systemPreview(s).bodies.length);
    NMS.openStarMap();NMS.selectStarMapTarget(s.id);return starMap.systemPreview(s).bodies.find(b=>!b.isMoon).index;
  });
  await page.locator('#sm-systemGlyph [data-glyph-index="'+target+'"]').click({force:true});
  await page.locator('#sm-routeAction').click();await page.locator('#route-rift-btn').click();
  await page.waitForFunction(()=>NMS.riftState().anchorLocked && NMS.riftState().previewVolume?.ready,null,{timeout:150000});
  await clip('rift');
  if(mode!=='off') {
    await page.evaluate(()=>NMS.land(0,0));
    for(const mode of ['motion','reactive','composition','history']) {
      await page.evaluate(mode=>{NMS._pipeline.fsrDebug=mode;},mode);
      await page.waitForTimeout(200);
      await page.screenshot({path:dir+'/debug-'+mode+'.jpg'});
    }
  }
  if(errors.size) throw Error([...errors].join('\n'));
} finally {await browser.close();server.close();}
