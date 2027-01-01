// The opening as the player sees it: stills of every step of the cut, or a film with RECORD=1.
import { clusterQuery } from './cluster-sample.js';
import { startServer } from './server.js';
import { launchTestBrowser, openTestGame } from './test-renderer.js';
import { mkdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
const out=process.env.SHOT_OUT || 'screenshots/tianque-orbit';
await mkdir(out,{recursive:true});
const {server,port}=await startServer(0);
const browser=await launchTestBrowser();
try {
  const width=Number(process.env.WIDTH || 1600);
  const page=await browser.newPage({viewport:{width,height:Math.round(width*9/16)}});
  const errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  page.on('console',m=>{ if (m.type()==='error') errors.push(m.text().slice(0,800)); });
  await openTestGame(page,'http://127.0.0.1:'+port+'/?quality=performance&buildms=22&home=0'+clusterQuery);
  await page.locator('#hero-splash').click();
  await page.waitForFunction(()=>!document.querySelector('#hero-overlay').classList.contains('hero-settling')
    && NMS._internals.arrival?.ready);
  const photo=name=>page.screenshot({path:out+'/'+name+'.png'});
  await photo('menu');
  async function record() {
    // Sample the browser compositor, including menu opacity and the
    // airlock fade. Preserve presentation time, even on a missed frame.
    const dir='test-results/tianque/opening';
    await mkdir(dir,{recursive:true});
    const cdp=await page.context().newCDPSession(page);
    const frames=[],writes=[];
    cdp.on('Page.screencastFrame',({data,sessionId,metadata})=>{
      void cdp.send('Page.screencastFrameAck',{sessionId});
      const file=frames.length+'.jpg';
      frames.push({file,t:metadata.timestamp});
      writes.push(writeFile(dir+'/'+file,Buffer.from(data,'base64')));
    });
    await cdp.send('Page.startScreencast',{format:'jpeg',quality:92,everyNthFrame:1});
    await page.waitForTimeout(1400);
    await page.locator('#hero-start-btn').click();
    await page.waitForFunction(()=>NMS.state==='hangar'&&!NMS._internals.arrival,null,{timeout:60000});
    await page.waitForTimeout(1200);
    await cdp.send('Page.stopScreencast');
    await Promise.all(writes);
    assert.ok(frames.length>10);
    console.log('Captured frames',frames.length,'time',frames.at(-1).t-frames[0].t);
    const list=frames.map(({file,t},i)=>'file '+file+'\nduration '+
      Math.max(.001,(frames[i+1]?.t??t+.04)-t).toFixed(6)).join('\n');
    await writeFile(dir+'/frames.txt',list);
    execFileSync('ffmpeg',['-v','error','-y','-f','concat','-i',dir+'/frames.txt',
      '-vf','fps=30,format=yuv420p','-c:v','libx264','-preset','fast','-crf','16','-movflags','+faststart',out+'/opening.mp4']);
  }
  // Each step of the cut: the picture closing over the station, shut, opening in the stores, settled.
  async function sample() {
    await page.evaluate(()=>{
      const a=NMS._internals.arrival, present=a.present.bind(a);
      window.arrivalShots=[];
      window.arrivalHeld=false;
      a.present=dt=>{
        if (window.arrivalHeld) { a.pending=0; return; }
        present(Math.min(dt,.05));
        const key=a.shot+Math.floor(a.time/.2);
        if (a.started && window.arrivalShots.at(-1)!==key) { window.arrivalShots.push(key); window.arrivalHeld=true; }
      };
    });
    await page.locator('#hero-start-btn').click();
    for (;;) {
      await page.waitForFunction(()=>window.arrivalHeld || NMS.state==='hangar'&&!NMS._internals.arrival,null,{timeout:60000});
      const key=await page.evaluate(()=>window.arrivalHeld ? window.arrivalShots.at(-1) : null);
      if (!key) break;
      const frame=await page.evaluate(()=>NMS.frame());
      await page.waitForFunction(f=>NMS.frame()>f+3,frame);
      await photo('arrival-'+key);
      console.log(key);
      await page.evaluate(()=>{window.arrivalHeld=false;});
    }
    await page.waitForTimeout(600);
    await photo('arrival-done');
  }
  if (process.env.RECORD) await record();
  else await sample();
  assert.deepEqual(errors,[]);
} finally {
  await browser.close();
  server.close();
}
