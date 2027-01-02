// Run the actual orbital departure from a cold load using ordinary inputs.
// Set HERO=1 for the normal splash and start menu, or CAPTURE=1 for photos.
// PORT=<site id or alias> flies the same sequence at another port (the
// campaign opening and the A01 photo survey stay with the default port).
// TWINPORT=1 adds the ?twinport=1 stand-in at Zhenhai's site.
import {mkdir} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {startServer} from './server.js';
import {launchTestBrowser,openTestGame} from './test-renderer.js';
import {CelestialClock} from '../src/astronomy.js';
import {getGalaxyConfig} from '../src/world-config.js';
import {SHIFT_HOURS,TITLE_HOURS} from '../src/station/arrival.js';

const out=process.env.SHOT_OUT || 'test-results/tianque/departure';
const width=Number(process.env.WIDTH || 1440);
const survey=!!process.env.CAPTURE, hero=!!process.env.HERO;
const powered=!!process.env.POWER_EXIT;
const portId=process.env.PORT || '';
const portQuery=(portId ? '&port='+encodeURIComponent(portId) : '')+(process.env.TWINPORT ? '&twinport=1' : '');
if (portId && (hero || survey)) throw new Error('HERO and CAPTURE use the default port');
await mkdir(out,{recursive:true});
const {server,port}=await startServer(0);
const browser=await launchTestBrowser();
const errors=[];
try {
  await run();
} finally {
  await browser.close();
  server.close();
}

async function run() {
  const page=await browser.newPage({viewport:{width,height:Math.round(width*9/16)}});
  const musicRequests = new Set();
  page.on('request', request => {
    if (request.url().includes('/assets/audio/')) musicRequests.add(new URL(request.url()).pathname);
  });
  const clockKey=new CelestialClock(getGalaxyConfig().seed,{persist:false}).key;
  if (hero) await page.addInitScript(key => {
    // This mode locks the pointer. A hand on the real mouse must not steer the walk.
    window.steady = true;
    window.addEventListener('mousemove', e => { if (window.steady && document.pointerLockElement) e.stopImmediatePropagation(); }, true);
    // Last session ended over the night side of Rhea.
    localStorage.setItem(key,'6.37');
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (...args) {
      if (this.src.endsWith('/orbital-shipyard.mp3')) window.yardTrack = this;
      return play.apply(this,args);
    };
  },clockKey);
  function report(msg) {
    if (errors.length<6) console.error(msg.slice(0,1000));
    if (errors.length<6) errors.push(msg.slice(0,1000));
  }
  page.on('pageerror',e=>report(e.stack||String(e)));
  page.on('requestfailed',r=>console.warn('Load failed',r.failure()?.errorText,r.url().slice(0,164)));
  page.on('console',m=>{ if (m.type()==='error' || /validation error|invalid shader|compilation failure/i.test(m.text())) report(m.text()); });
  // `local` is in the berth's frame: metres from the centre of its portal.
  const state=()=>page.evaluate(id=>{
    const {nav,ship,shipView,departure}=NMS._internals;
    const port=NMS.port(id);
    const gate=port.gatePose(port.bay.id);
    const local=port.localPoint(nav.pos,nav.pos.clone()).sub(gate.position).applyQuaternion(gate.quaternion.clone().invert());
    return {scene:NMS.state,local:local.toArray().map(x=>+x.toFixed(2)),
      pad:port.padZ,eye:departure?.eye.toArray(),aboard:shipView.walkPos.z,elapsed:departure?.elapsed,
      door:port.aperture,warning:port.warning,ramp:shipView.rampT,engine:ship.enginePower,
      jets:ship.ext?.jets?.mesh.count,park:ship.parkAmt,ship:ship.group.visible};
  },portId);
  const photo=async name=>{
    console.log(name,JSON.stringify(await state()));
    await page.screenshot({path:out+'/'+name+'.png'});
  };
  const wait=async predicate=>{
    try {
      await page.waitForFunction(predicate,null,{timeout:85000});
    } catch (error) {
      console.error(String(predicate),await state(),await page.evaluate(()=>({
        frame:NMS.frame(),paused:NMS.stats().paused,hidden:document.hidden,
        position:NMS._internals.shipView.walkPos,prompt:document.querySelector('#interact-prompt')?.textContent,
      })));
      await photo('timeout');
      throw error;
    }
  };
  const mode=hero?'':'&scene=hangar&nohero=1&nolock=1&time=3.7';
  await openTestGame(page,`http://127.0.0.1:${port}/?quality=${survey?'ultra':'performance'}&buildms=22&home=0${mode}${portQuery}`);
  if (hero) {
    await page.locator('#hero-splash').click();
    await wait(()=>!document.querySelector('#hero-overlay').classList.contains('hero-settling')
      && NMS._internals.arrival?.ready);
    await photo('menu');
    assert.equal(await page.evaluate(()=>NMS.time().hours),TITLE_HOURS,'menu holds the new departure clock');
    await page.evaluate(()=>{
      window.shotTimes=[];
      document.querySelector('#hero-start-btn').addEventListener('click',()=>{
        const start=performance.now();
        const observe=()=>{
          const a=NMS._internals.arrival;
          if (a?.shot!==window.shotTimes.at(-1)?.shot) {
            window.shotTimes.push({shot:a?.shot || 'control',ms:Math.round(performance.now()-start)});
          }
          if (a) requestAnimationFrame(observe);
        };
        observe();
      },{once:true});
    });
    await page.locator('#hero-start-btn').click();
  }
  await wait(()=>NMS.state==='hangar' && !document.body.classList.contains('hero-active')
    && NMS._internals.ship.heroLoaded);
  if (survey) await page.addStyleTag({content:'body > *:not(#app){visibility:hidden !important;}'});
  await page.waitForTimeout(1200);
  const berth=await page.evaluate(id=>{
    const port=NMS.port(id), {id:bay,stand,spawn,approach,apron=0}=port.bay;
    return {site:port.site.id,bay,stand,spawn,apron,lane:[approach.near,approach.far],
      docked:NMS._internals.departure.port===port};
  },portId);
  console.log('Berth',JSON.stringify(berth));
  assert.ok(berth.docked,'the deck belongs to the selected port');
  if (berth.apron) {
    assert.equal((await state()).eye[2],berth.spawn.z);
    assert.ok(await page.evaluate(()=>{
      const {port,bay}=NMS._internals.departure;
      return bay.spawn===port.interior.walk.spawn && bay.walk.blocks.length>0 && bay.walk.zones.length>1;
    }),'berth uses the interior deck plan');
  }
  const stand=berth.stand;
  if (hero) {
    const shots=await page.evaluate(()=>window.shotTimes);
    const hours=await page.evaluate(()=>NMS.time().hours);
    assert.ok(hours>SHIFT_HOURS && hours<SHIFT_HOURS+.5,'time runs from the morning after the cut');
    assert.equal(await page.evaluate(key=>localStorage.getItem(key),clockKey),'6.37','leave the old clock untouched');
    console.log('Opening',JSON.stringify(shots));
    assert.deepEqual(shots.filter(s=>!['threshold','done'].includes(s.shot)).map(s=>s.shot),
      ['orbit','stores','control']);
    assert.equal((await state()).eye[2],berth.spawn.z);
    await wait(()=>window.yardTrack?.currentTime>0 && !window.yardTrack.paused && window.yardTrack.loop);
    await page.evaluate(()=>{ window.yardStart = window.yardTrack.currentTime; });
  }
  await photo('warehouse');
  if (survey) {
    const views=[
      ['threshold',0,-181,0,.085],['deck',-23,-143,.385,.08],
      ['board',4,-124,-.1,.086],['broadside',33,-104,-1.3,.09],
      ['aisle',3,-211,.42,-.036],['cargo',-.5,-194,-1.89,-.065],
      ['reader',2.98,-189,.763,-.002],['dispatch',-5.4,-191,-.821,-.006],
      ['terminal',35.3,-121.4,1.899,-.08],['collar',1.13,-179.63,2.287,-.018],
    ];
    for (const [id,x,z,yaw,pitch] of views) {
      await page.evaluate(([x,z,yaw,pitch])=>{
        const d=NMS._internals.departure;
        d.eye.set(x,-20.3,z);
        d.yaw=yaw;
        d.pitch=pitch;
      },[x,z,yaw,pitch]);
      await page.waitForTimeout(1100);
      await photo(id);
    }
    await page.evaluate(()=>{
      const d=NMS._internals.departure;
      d.eye.set(0,-20.3,-130);
      d.yaw=0;
      d.pitch=.02;
    });
  }
  await page.keyboard.down('Shift');
  await page.keyboard.down('w');
  await wait(()=>NMS.state==='shipwalk');
  await page.keyboard.up('Shift');
  await photo('ramp');
  if (powered) {
    await wait(()=>NMS._internals.shipView.walkPos.z<9.3);
    await page.keyboard.up('w');
    await page.waitForTimeout(500);
    await photo('sight-glass');
    await page.keyboard.down('w');
  }
  // Use the player's interaction cue. Collision leaves a frame-dependent
  // fraction of a stride between the walker and the back of the seat.
  await wait(()=>NMS._internals.shipView.interactPrompt(true).includes('坐入驾驶座'));
  await page.evaluate(()=>{ window.steady=false; });
  await page.keyboard.up('w');
  await page.keyboard.press('f');
  await wait(()=>NMS.state==='landed');
  await page.waitForTimeout(700);
  await photo('pilot');
  if (hero) {
    assert.ok(await page.evaluate(()=>!window.yardTrack.paused && window.yardTrack.currentTime>window.yardStart));
    console.log('Shipyard playing through boarding, seconds',await page.evaluate(()=>window.yardTrack.currentTime));
  }
  if (!process.env.COCKPIT) {
    await page.keyboard.press('v');
    await page.waitForTimeout(1260);
    await photo('parked');
  }
  if (process.env.FILM) {
    // Sample the production departure at fixed times. This is a camera
    // review sequence, not a measure of real-time frame rate.
    await mkdir(out+'/frames',{recursive:true});
    await page.evaluate(()=>{
      const d=NMS._internals.departure;
      const advance=d.advance.bind(d);
      d.frameTime=0;
      d.advance=function(dt) {
        const step=this.frameTime-this.elapsed;
        this.view.rampT=Math.max(0,this.view.stationRampLimit-this.frameTime/5.2)+dt/5.2;
        return advance(step,{KeyW:true});
      };
    });
  }
  // Track the parked camera through the frame where W changes state.
  await page.evaluate(()=>{
    const {nav,departure}=NMS._internals;
    const origin=departure.port.localPoint(nav.pos,nav.pos.clone());
    const p=origin.clone();
    window.launchDelta=0;
    function frame() {
      departure.port.localPoint(nav.pos,p);
      window.launchDelta=Math.max(window.launchDelta,p.distanceTo(origin));
      if (departure.elapsed<.2) requestAnimationFrame(frame);
    }
    frame();
  });
  if (powered) await page.keyboard.down('Shift');
  await page.keyboard.down('w');
  await wait(()=>NMS.state==='takeoff');
  if (powered) {
    // One uninterrupted W+Shift run, including a downward gesture at
    // the opening. Record the actual frames either side of handover.
    await page.evaluate(async ()=>{
      const {berthUniforms}=await import('/src/halcyon/ship/exterior-light.js');
      const {departure:d,nav,ship,spaceCtl}=NMS._internals;
      const nose=nav.pos.clone(), q=nav.quat.clone();
      window.exitFrames=[];
      let last=-1, sent=false, releasedAt;
      function frame(){
        if (NMS.frame()!==last) {
          last=NMS.frame();
          const free=NMS.state==='space';
          const speed=free?nav.vel.length():d.speed;
          const z=d.port.padZ;
          nose.set(0,0,-1).applyQuaternion(nav.quat).applyQuaternion(q.copy(d.port.group.quaternion).invert());
          if (!free && z>25 && !sent) {
            document.dispatchEvent(new MouseEvent('mousemove',{movementY:180}));
            sent=true;
          }
          if (free) releasedAt??=performance.now();
          if (speed>5) exitFrames.push({free,z,speed,y:nose.y,ms:free?performance.now()-releasedAt:0,power:ship.enginePower,
            cover:berthUniforms.uBerthLight.value.x,
            boost:free?spaceCtl.boostLevel:d.boost});
        }
        // The helm ramps in with time. At D04 the longer apron lets the
        // ship clear 162 m/s well before release, even at high frame rates.
        if (!exitFrames.at(-4)?.free || exitFrames.at(-1).ms<160 || exitFrames.at(-1).speed<162) requestAnimationFrame(frame);
      }
      frame();
    });
    await wait(()=>NMS._internals.departure?.port.padZ>-31);
    await photo('boosting');
    await wait(()=>window.exitFrames.at(-4)?.free && window.exitFrames.at(-1).ms>=160 && window.exitFrames.at(-1).speed>=162);
    const frames=await page.evaluate(()=>window.exitFrames);
    const index=frames.findIndex(f=>f.free);
    console.log('Powered exit',frames[index-1],frames[index],frames.at(-1));
    assert.equal(frames[0].cover,1,'hangar reflections at launch');
    assert.ok(frames.some(f=>f.cover>0 && f.cover<1),'blend reflections through the gate');
    assert.ok(frames.slice(1).every((f,i)=>f.cover<=frames[i].cover),'no return to hangar lighting');
    assert.equal(frames.at(-1).cover,0,'no hangar reflections in free flight');
    assert.ok(index>1 && frames[index-1].z<berth.apron+90);
    if (berth.apron) assert.ok(frames[index-1].z>berth.apron,'hull clears the landing shelf before release');
    assert.ok(frames[index-1].speed>105 && frames[index-1].power>.8);
    assert.ok(frames.slice(0,index).every(f=>Math.abs(f.y)<.001));
    assert.ok(frames.slice(1).every((f,i)=>f.speed>frames[i].speed && f.boost>.9));
    assert.ok(frames.at(-1).y<-.01,'preserve the pitch input at the gate');
    await photo('planet-bound');
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
    assert.deepEqual(errors,[]);
    console.log('PASS continuous powered departure');
    return;
  }
  await page.keyboard.up('w');
  if (process.env.FILM) {
    await wait(()=>NMS.state==='takeoff');
    let illuminated=false;
    for (let i=0;i<260;i++) {
      const frame=await page.evaluate(t=>{
        NMS._internals.departure.frameTime=t;
        return NMS.frame()+1;
      },i/24);
      await page.waitForFunction(f=>NMS.frame()>=f,frame);
      await page.screenshot({path:out+'/frames/'+String(i).padStart(4,'0')+'.jpg',type:'jpeg',quality:94});
      const pose=({62:'unseal',106:'sunrise',166:'lift',225:'outbound'})[i];
      if (i===8 || i===30 || i===168) {
        const s=await state();
        if (i===8) {
          assert.equal(s.door,0);
          illuminated=s.warning>.99;
        } else assert.equal(s.warning,0);
      }
      if (pose) await photo(pose);
      if (i%48===0) console.log('Frame',i,JSON.stringify(await state()));
    }
    assert.ok(illuminated,'pre-roll before the pressure seal moves');
    await page.evaluate(()=>{delete NMS._internals.departure.advance;});
  } else {
    for (const [name,t] of [['unseal',2.55],['sunrise',4.4],['lift',6.9],['hover',9.35]]) {
      await page.waitForFunction(t=>NMS._internals.departure?.elapsed>t,t,{timeout:30000});
      const s=await state();
      assert.equal(s.scene,'takeoff');
      assert.ok(await page.evaluate(()=>window.launchDelta<.25),'launch camera must stay in berth frame');
      assert.equal(s.pad,stand);
      if (s.door<1) assert.equal(s.pad,stand);
      if (berth.apron && s.door>0) {
        assert.ok(await page.evaluate(()=>{
          const port=NMS._internals.departure.port;
          return port.inBay && port.hall.visible && port.structure.root.visible && port.services.root.visible
            && port.structure.root.children.every(mesh=>mesh.visible);
        }),'the yard is visible through the opening from inside the hall');
      }
      if (s.ramp>.01) assert.ok(s.engine<.01);
      if (t>6.85) {
        assert.equal(s.warning,0);
        assert.equal(s.door,1);
        assert.equal(s.ramp,0);
        assert.ok(s.engine>.085 && s.engine<.14,'main drive must idle during lift and hover');
        assert.equal(s.jets,0,'no lateral or reverse thrust during steady lift and hover');
      }
      await photo(name);
    }
    await page.keyboard.down('w');
    await wait(()=>NMS._internals.departure?.speed>24);
    await page.keyboard.up('w');
    await page.keyboard.down('s');
    await wait(()=>NMS._internals.ship.ext.jets.mesh.count===2);
    await wait(()=>NMS._internals.departure?.speed===0);
    await page.keyboard.up('s');
    const stopped=await state();
    assert.ok(stopped.pad>stand && stopped.pad<0);
    await page.keyboard.down('a');
    await page.keyboard.down('q');
    await page.waitForTimeout(380);
    await page.keyboard.up('a');
    await page.keyboard.up('q');
    const held=await state();
    assert.ok(Math.abs(held.local[0])<.1 && held.pad===stopped.pad);
  }
  await page.keyboard.down('w');
  await wait(()=>NMS._internals.departure?.port.padZ>24);
  assert.ok((await state()).engine>.35,'main drive under forward thrust');
  await photo('outbound');
  await wait(()=>NMS.state==='space');
  // (before the picture: that takes a busy machine a second, and the ship flies on)
  const end=await state();
  await page.keyboard.up('w');
  await photo('free');
  assert.ok(end.local[2]>Math.max(29,berth.apron) && end.local[2]<berth.apron+190,'release once clear of the berth');
  assert.equal(end.park,0);
  if (!process.env.COCKPIT) {
    // Orbit the chase camera without steering. Stay on the departing
    // heading until the hangar shutter has closed behind the player.
    await page.keyboard.down('z');
    await page.evaluate(() => document.dispatchEvent(new MouseEvent('mousemove', {
      bubbles: true, movementX: 982, movementY: -42,
    })));
    await wait(() => Math.abs(NMS._internals.shipView.freeYaw) > 3);
    await page.keyboard.down('w');
    await page.waitForTimeout(1850);
    await photo('lookback');
    await page.keyboard.up('w');
    await page.keyboard.press('x');
    await wait(()=>NMS._internals.spaceCtl.braking);
    await photo('braking');
    try {
      await page.waitForFunction(id => NMS.port(id).aperture === 0,portId,{timeout:85000});
    } catch (error) {
      console.error('Flight interrupted during closure', await state(), await page.evaluate(() => ({
        hidden: document.hidden, pointerLock: !!document.pointerLockElement,
        paused: NMS.stats().paused, frame: NMS.frame(),
      })));
      throw error;
    }
    const away = await state();
    assert.ok(away.local[2] > end.local[2] + 30);
    await photo('sealed');
    await page.keyboard.up('z');
  }
  if (hero) {
    await wait(()=>window.yardTrack.paused);
    assert.equal(musicRequests.has('/assets/audio/deep-space-station.mp3'),false);
    console.log('Released station cue',Array.from(musicRequests));
  }
  if (process.env.COCKPIT) await page.keyboard.press('x');
  await wait(()=>NMS._internals.nav.vel.length()===0);
  await page.keyboard.press('l');
  assert.equal((await state()).scene,'space','cannot capture stern-first');
  const fold=async ms=>{
    await page.keyboard.down('Space');
    await page.waitForTimeout(ms);
    await page.keyboard.up('Space');
    await page.waitForTimeout(300);
    await wait(()=>!NMS.stats().pulse);
  };
  if (process.env.LAP) {
    // Test pilot controls heading only. Leave velocity, collision and position
    // entirely to the game, including the two folds that bracket the lap.
    const before=await state();
    await fold(4200);
    await wait(()=>!document.querySelector('#berth-marker').hidden && document.querySelector('#berth-marker').classList.contains('offscreen'));
    const clear=await state();
    await photo('outbound-fold');
    assert.ok(clear.local[2]>before.local[2]+2000);
    const laps=Number(process.env.LAP);
    assert.ok(Number.isInteger(laps) && laps>=1);
    const finish=laps*2*Math.PI;
    await page.evaluate(({finish,laps,portId})=>{
      const {nav,spaceCtl}=NMS._internals;
      const port=NMS.port(portId);
      const p=port.localPoint(nav.pos,nav.pos.clone()), radius=p.z;
      window.onFinal=false;
      const up=p.clone().set(0,1,0), q=nav.quat.clone();
      window.bearing=0;
      window.flightLog={minRadius:radius,peakSpeed:0,passes:0};
      let prev=Math.atan2(p.x,p.z);
      function steer(){
        port.localPoint(nav.pos,p);
        const a=Math.atan2(p.x,p.z);
        window.bearing+=Math.atan2(Math.sin(a-prev),Math.cos(a-prev));
        prev=a;
        // After the outer lap, fly low past the piers before returning
        // to the departure radius. Do not write to position or velocity.
        const low=Math.max(0,Math.min(1,window.bearing-5.7,finish-1.42-window.bearing));
        const target=laps>1 ? radius+(51600-radius)*low : radius;
        const r=Math.hypot(p.x,p.z);
        flightLog.minRadius=Math.min(flightLog.minRadius,r);
        flightLog.peakSpeed=Math.max(flightLog.peakSpeed,nav.vel.length());
        flightLog.passes++;
        // A powered turn tracks the nose. Aim down the tangent and
        // ask for a modest inward velocity when outside the target arc.
        const correction=Math.atan2(r-target,11000);
        const heading=a-Math.PI/2+correction;
        nav.quat.copy(port.group.quaternion).multiply(q.setFromAxisAngle(up,heading));
        const stopAngle=Math.atan2(spaceCtl.stopDistance,r);
        window.onFinal=window.bearing>=finish-stopAngle;
        if(!window.onFinal) requestAnimationFrame(steer);
      }
      steer();
    },{finish,laps,portId});
    await page.keyboard.press('g');
    await page.keyboard.down('z');
    await page.evaluate(()=>document.dispatchEvent(new MouseEvent('mousemove',{
      bubbles:true,movementX:-444,movementY:-16,
    })));
    for (let lap=0;lap<laps;lap++) {
      const bearings=lap ? [.64,1.58,2.025,2.12,3.08,4.12,4.27,5.23] : [1.50,3.04,4.58];
      for (const [i,b] of bearings.entries()) {
        await page.waitForFunction(t=>window.bearing>=t,2*Math.PI*lap+b,{timeout:260000});
        await photo(lap ? 'sweep-'+lap+'-'+i : 'lap-'+(i+1));
        assert.ok(await page.evaluate(()=>document.querySelector('#berth-marker').hidden));
      }
    }
    await page.waitForFunction(()=>window.onFinal,null,{timeout:260000});
    await page.keyboard.press('x');
    await page.keyboard.up('z');
    await wait(()=>NMS._internals.nav.vel.length()===0);
    const flight=await page.evaluate(()=>window.flightLog);
    console.log('Circuits',laps,JSON.stringify(flight));
    assert.ok(flight.peakSpeed>1199 && flight.peakSpeed<1201 && flight.minRadius>46000);
    if (laps>1) assert.ok(flight.minRadius<55000);
    await photo('lap-end');
  }
  if (!process.env.LAP && !process.env.COCKPIT) {
    // Recover a missed approach using the actual controls. No writes
    // to the ship's attitude, velocity or position during this turn.
    await wait(()=>!document.querySelector('#berth-marker').hidden);
    await page.keyboard.down('r');
    await wait(()=>NMS._internals.nav.vel.length()>5);
    await page.keyboard.up('r');
    await wait(()=>NMS._internals.nav.vel.length()<.001);
    const high=(await state()).local[1];
    await page.keyboard.down('c');
    await wait(()=>NMS._internals.nav.vel.length()>5);
    await page.keyboard.up('c');
    await wait(()=>NMS._internals.nav.vel.length()<.001);
    assert.ok(high-(await state()).local[1]>1.5,'vertical trim and arrest');
    await page.evaluate(id=>{
      const {nav,spaceCtl}=NMS._internals;
      const port=NMS.port(id);
      const portal=port.gatePose(port.bay.id).position;
      const dir=nav.pos.clone(), q=nav.quat.clone();
      window.onBearing=false;
      function turn() {
        dir.copy(portal).applyQuaternion(port.group.quaternion)
          .add(port.posUniv).sub(nav.pos).applyQuaternion(q.copy(nav.quat).invert());
        const yaw=Math.atan2(dir.x,-dir.z), pitch=Math.atan2(dir.y,Math.hypot(dir.x,dir.z));
        const stick=spaceCtl.steerInput;
        const bounded=x=>Math.max(-1,Math.min(1,x));
        spaceCtl.captureSteering((bounded(yaw*2.7)-stick.x)/.0034,
          (bounded(-pitch*2.6)-stick.y)/.0034,.0034);
        if (Math.hypot(yaw,pitch)<.002 && spaceCtl.angularVelocity.length()<.004) window.onBearing=true;
        else requestAnimationFrame(turn);
      }
      turn();
    },portId);
    await wait(()=>window.onBearing);
    await page.keyboard.down('s');
    await wait(()=>NMS._internals.nav.vel.length()>12);
    await page.keyboard.up('s');
    const before=(await state()).local[2];
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForFunction(()=> {
      const {nav}=NMS._internals;
      return nav.vel.clone().applyQuaternion(nav.quat.clone().invert()).z < -3;
    },null,{timeout:1500});
    assert.ok((await state()).local[2]-before<3,'counter-burn travelled too far backwards');
    await page.keyboard.up('w');
  } else {
    await page.evaluate(id=>{
      const {nav}=NMS._internals;
      const port=NMS.port(id);
      const gate=port.gatePose(port.bay.id);
      const p=port.localPoint(nav.pos,nav.pos.clone()).sub(gate.position).applyQuaternion(gate.quaternion.clone().invert());
      const yaw=Math.atan2(p.x,p.z);
      nav.quat.copy(port.group.quaternion).multiply(gate.quaternion)
        .multiply(nav.quat.clone().setFromAxisAngle(p.set(0,1,0),yaw));
    },portId);
    await page.waitForTimeout(1000);
  }
  if (!process.env.LAP && !process.env.COCKPIT) {
    // At ~700 m from the closed port: build speed inbound until our
    // actual stopping envelope first intersects the hangar, then brake.
    await wait(()=>document.querySelector('#flight-drive').classList.contains('is-warning'));
    await page.keyboard.press('x');
    await page.keyboard.up('Shift');
    await wait(()=>NMS._internals.spaceCtl.braking);
    await photo('warning');
    await wait(()=>NMS._internals.nav.vel.length()===0);
    assert.ok((await state()).local[2]>160, 'flight-path warning left insufficient braking room');
  }
  // The warning drill can already have braked inside the pulse reserve,
  // especially on a slow frame. Back away under thrust so the next drill
  // always exercises a shortened jump, then try again at the actual limit.
  if ((await state()).local[2] < berth.apron+360) {
    await page.keyboard.down('s');
    await wait(()=>{
      const port=NMS.port(), {nav}=NMS._internals;
      const gate=port.gatePose(port.bay.id);
      const delta=port.localPoint(nav.pos,nav.pos.clone()).sub(gate.position);
      return delta.applyQuaternion(gate.quaternion.invert()).z >= (port.bay.apron || 0)+420;
    });
    await page.keyboard.up('s');
    await page.keyboard.press('x');
    await wait(()=>NMS._internals.nav.vel.length()===0);
  }
  await photo('approach');
  const inbound=await state();
  const fuel=await page.evaluate(()=>NMS.stats().pulseFuel);
  await fold(process.env.LAP?2400:420);
  const stopped=await state();
  await photo('safe-stop');
  const [stopNear,stopFar]=berth.apron ? berth.lane : [100,300];
  assert.ok(stopped.local[2]<inbound.local[2]-30,'fold from '+inbound.local[2]+' to '+stopped.local[2]+' m');
  assert.ok(stopped.local[2]>stopNear && stopped.local[2]<stopFar,'fold ended at '+stopped.local[2]+' m');
  console.log('Fold',inbound.local[2],'->',stopped.local[2]);
  const remaining=await page.evaluate(()=>NMS.stats().pulseFuel);
  assert.ok(fuel-remaining<24,'only usable charge consumed');
  await fold(420);
  assert.ok(Math.abs((await state()).local[2]-stopped.local[2])<.5,'refuse another jump against the gate');
  assert.ok(await page.evaluate(()=>NMS.stats().pulseFuel)>=remaining,'no charge for a refused pulse');
  await page.keyboard.press('l');
  await wait(()=>NMS._internals.departure?.returning && NMS._internals.departure.elapsed>2);
  await photo('turn');
  await wait(()=>NMS._internals.departure.port.padZ<70);
  await photo('inbound');
  await wait(()=>NMS.state==='landed');
  const parked=await state();
  assert.equal(parked.door,0);
  assert.equal(parked.pad,stand);
  assert.equal(parked.park,1);
  assert.equal(parked.jets,0,'all manoeuvring jets cold on the pad');
  await photo('redocked');
  await page.keyboard.press('f');
  await wait(()=>NMS.state==='shipwalk' && NMS._internals.shipView.seatT===1);
  await page.keyboard.down('w');
  await page.keyboard.down('Shift');
  await wait(()=>NMS.state==='hangar');
  await page.keyboard.up('w');
  await page.keyboard.up('Shift');
  await photo('back-on-deck');
  assert.deepEqual(errors,[]);
  console.log('PASS warehouse, ramp, seat, hover, braking, departure, pulse clearance, redock, disembark');
}
