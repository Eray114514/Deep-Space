// npm run bake:geometry, then node tools/geometry-motion.js
// VG_PAGES=default for production settings, 0 to test the GLB fallback.
// Move the real camera continuously. Only the first pose of each scene
// uses teleport (which resets history). Do not use PNG frames for timing.
import { mkdir, writeFile } from 'node:fs/promises';
import { startServer } from './server.js';
import { requireGeometryBake } from './geometry-bake-check.js';
import { launchWebGPUHardwareBrowser } from './browser.js';
import { profileCpu } from './perf-webgpu-bench.js';
import { TITLE_HOURS } from '../src/station/arrival.js';

const out = process.env.SHOT_OUT || 'test-results/geometry-motion';
const keys = (process.env.POSES || 'orbit,lens,arrival,shutters,bridge,hull').split(',');
const pages = process.env.VG_PAGES ?? '1';
const mode = process.env.VG === '1' ? '&vg=1' : process.env.VG === '0' ? '&vg=0' : '';
const frames = 120;

// Capture the actual GPU cluster decision projected over the held pose.
// No synchronous readback or diagnostic material in a normal game frame.
async function inspect() {
  const groups = await window.__rigidClusterStats?.(true);
  if (!Array.isArray(groups) || !groups.length) return null;
  const canvas = document.createElement('canvas');
  const w = canvas.width = innerWidth, h = canvas.height = innerHeight;
  const ctx = canvas.getContext('2d');
  const pages = NMS.geometryPageStats();
  const colors = ['#6bffe1','#fcc874','#ed8dff'];
  const count = [0,0,0,0];
  let max = 0;
  ctx.lineWidth = 1;
  for (const {clip,scale,fixed,bounds,cuts} of groups) {
    const m = clip;
    for (let i = 0; i < cuts.length; i++) {
      if (cuts[i] & 4) { count[3]++; continue; }
      count[cuts[i]]++;
      const k = i*12;
      const x = bounds[k], y = bounds[k+1], z = bounds[k+2], r = bounds[k+3];
      const row = j => m[j]*x + m[j+4]*y + m[j+8]*z + m[j+12];
      const depth = row(3);
      if (depth <= 0) continue;
      const cx = w*.5*(1+row(0)/depth), cy = h*.5*(1-row(1)/depth);
      const error = fixed || !cuts[i] ? 0 : bounds[k+(cuts[i] === 2 ? 9 : 7)] * scale[5] /
        Math.max(1e-6,depth-r*scale[4]);
      max = Math.max(max,error);
      const radius = r * .5 * h * Math.hypot(m[1],m[5],m[9]) / depth;
      if (cx+radius < 0 || cx-radius > w || cy+radius < 0 || cy-radius > h) continue;
      // Show a deterministic subset of overlapping conservative bounds.
      // The totals in the legend always include the entire indirect draw.
      if ((i*2654435761 >>> 0) % (fixed ? 47 : 4) !== 0 || radius > w*.18) continue;
      ctx.globalAlpha = fixed ? .36 : .55;
      ctx.strokeStyle = colors[cuts[i]];
      ctx.beginPath();
      ctx.arc(cx,cy,Math.min(w,radius),0,2*Math.PI);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = .94;
  ctx.fillStyle = '#07121b';
  ctx.fillRect(18,18,646,84);
  ctx.font = '15px monospace';
  for (const [i,name] of ['FULL','MID','FAR','CULLED'].entries()) {
    ctx.fillStyle = colors[i] || '#cad8e6';
    ctx.fillText(name + ' ' + count[i],36+i*144,46);
  }
  ctx.fillStyle = 'white';
  ctx.fillText('MAX ' + max.toFixed(2) + ' px    MISSING ' + pages.missing +
    '    FINE ' + pages.pages.filter(p => p.state === 'fine').length + '/' + pages.pages.length +
    '    CACHE ' + (pages.bytes/1048576).toFixed(1) + ' MiB',36,80);
  return canvas.toDataURL('image/png').split(',')[1];
}

async function install(hours) {
  const { camera, universe, nav, ship } = NMS._internals;
  const port = universe.system.homePort;
  await port.ready;
  NMS.setAdaptiveQualityLocked(true);
  NMS.resetAdaptiveQuality();
  NMS.setTimeFrozen(true);
  NMS.setTime(hours);
  NMS.stationView();
  NMS.shipVisible(false);
  const { StationArrival } = await import('/src/station/arrival.js');
  const arrival = new StationArrival(port,null,false);
  const { Vector3, Matrix4, Quaternion } = NMS._THREE;
  const up = new Vector3(0,1,0), z = new Vector3(0,0,1);
  const place = port.place.bind(port);
  window.placed = 0;
  port.place = (...args) => {
    place(...args);
    if (args[3] === camera) window.placed++;
  };
  const q = port.group.quaternion;
  const from = (pos, target, roll, bay = false) => {
    const gate = bay && port.gatePose('A01');
    if (gate) {
      pos.applyQuaternion(gate.quaternion).add(gate.position);
      target.applyQuaternion(gate.quaternion).add(gate.position);
    }
    nav.quat.setFromRotationMatrix(new Matrix4().lookAt(pos,target,up))
      .multiply(new Quaternion().setFromAxisAngle(z,roll)).premultiply(q);
    nav.pos.copy(pos).applyQuaternion(q).add(port.posUniv);
  };
  let spin;
  const update = ship.update.bind(ship);
  ship.update = (dt, nav, ...args) => {
    update(dt,nav,...args);
    if (!spin) return;
    ship.group.quaternion.copy(nav.quat).multiply(spin.rotation);
    ship.group.position.set(0,0,-spin.distance).applyQuaternion(nav.quat);
  };
  window.sweepStart = id => {
    NMS.setTime(id === 'bridge' || id === 'shutters' ? 1.51 : id === 'gate' ? 1.55 : hours);
    if (id === 'arrival') arrival.start();
    if (id === 'lens') port.aperture = 0;
    if (id === 'hull') {
      NMS.teleport(0,.13,{horizon:true,pitch:-.27});
      NMS.shipVisible(true);
    }
  };
  window.pose = (id, t) => {
    const loop = Math.sin(t*Math.PI)**2;
    let zoom = 1;
    if (id === 'hull') {
      spin = { rotation: new Quaternion().setFromAxisAngle(new Vector3(1,0,0), .25)
        .multiply(new Quaternion().setFromAxisAngle(up,2*Math.PI*t-1.42)),
        distance: 23*Math.exp(Math.log(380/23)*(1-loop)) };
      return;
    }
    if (id === 'gate') {
      from(new Vector3(0,10,581),new Vector3(0,-40,-25),.04,true);
      port.aperture = 1;
    } else if (id === 'lens' || id === 'orbit') {
      if (id === 'lens') zoom = Math.exp(Math.log(4)*loop);
      const range = id === 'orbit' ? 1.65 - loop : 1;
      from(new Vector3(240000,222000,-239000).multiplyScalar(range),new Vector3(0,-1800,0),-.735);
    } else if (id === 'arrival') {
      arrival.time = t*5.65;
      arrival.pose(nav,innerWidth/innerHeight);
    } else if (id === 'bridge') {
      from(new Vector3(244-100*t,147,69),new Vector3(181-100*t,103,7),-.07,true);
    } else if (id === 'shutters') {
      from(new Vector3(0,7,143),new Vector3(0,0,0),0,true);
      port.aperture = loop;
    } else throw Error('Unknown pose ' + id);
    if (camera.zoom !== zoom) {
      camera.zoom = zoom;
      camera.updateProjectionMatrix();
    }
    ship.shipQuat?.copy(nav.quat);
    universe.updateRelative(nav.pos);
  };
}

async function sweep([id,start,end,total]) {
  const rows = [];
  const { nodePipeline, camera } = NMS._internals;
  const pacer = nodePipeline.framePacer;
  for (let frame = start; frame <= end; frame++) {
    const serial = window.placed;
    const submitted = pacer.submitted;
    window.pose(id, frame/total);
    let tries = 0;
    do {
      await new Promise(resolve => requestAnimationFrame(resolve));
      if (++tries > 180) throw Error('Stalled frame ' + id);
    } while (pacer.submitted === submitted || (window.placed === serial && id !== 'hull'));
    const s = NMS.geometryPageStats();
    const port = NMS._internals.universe.system.homePort;
    rows.push({ frame, time: performance.now(), zoom: camera.zoom, submitted: pacer.submitted,
      coverage: port.trimMaterial.uniforms.layerCoverage.value,
      shell: port.material.uniforms.shellWeight.value,
      missing: s.missing, loaded: s.loaded, peak: s.peak, waitMs: s.waitMs, errors: s.errors });
  }
  // A pose update can precede both GPU completion and browser compositing.
  // Fence only the screenshot poses. Do not serialize the moving frames.
  await pacer.queue.onSubmittedWorkDone();
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  rows.at(-1).clusters = (await window.__rigidClusterStats?.())?.draws;
  return rows;
}

await mkdir(out,{recursive:true});
const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser({headless:true});
const result = {}, errors = [];
try {
  if (pages !== '0') await requireGeometryBake(port);
  const page = await browser.newPage({viewport:{width:1440,height:810}});
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => {
    if (m.type() === 'error' || /invalid shader|validation error|compilation failure/i.test(m.text())) {
      errors.push(m.text().slice(0,400));
    }
  });
  await page.goto('http://127.0.0.1:' + port + '/?renderer=webgpu&quality=ultra&fsr=native&buildms=25'
    + '&nolock=1&nohero=1&scene=station&time=0&freeze=1&vgstats=1&vginspect=1&vgpages=' + pages + mode);
  await page.waitForFunction(() => window.NMS?.booted,null,{timeout:240000});
  await page.addStyleTag({content:'body > *:not(#app) { visibility: hidden !important; }'});
  await page.evaluate(install,TITLE_HOURS);
  // Wait out the startup frame held during shader and station preparation.
  await page.evaluate(() => NMS.resetPerformanceStats());
  await page.waitForFunction(() => NMS.stats().performanceFrames >= 12, null, {timeout: 60000});
  for (const id of keys) {
    await page.evaluate(id => { window.sweepStart(id); window.pose(id,0); },id);
    await page.waitForTimeout(2600);
    if (id === 'gate') {
      await page.evaluate(() => NMS.resetPerformanceStats());
      await page.waitForFunction(() => NMS.stats().performanceFrames>120 && !NMS.geometryPageStats().pending);
      await page.waitForTimeout(2300);
      await page.evaluate(() => NMS.resetPerformanceStats());
      const profile = await profileCpu(page);
      const stats = await page.evaluate(() => {
        const {performanceFrames,medianFrameMs,p95FrameMs,maximumFrameMs} = NMS.stats();
        return {performanceFrames,medianFrameMs,p95FrameMs,maximumFrameMs};
      });
      console.log('Gate',JSON.stringify(stats));
      await writeFile(out + '/profile.json', JSON.stringify({profile,stats}));
      continue;
    }
    await page.waitForFunction(() => {
      const stats = NMS.geometryPageStats();
      return stats.errors || !stats.pending && !stats.missing;
    });
    const rows = result[id] = [];
    let start = 0;
    for (const end of (id==='lens' ? [0,6,10,15,30,60,90,105,110,114,120] : [0,15,30,60,90,105,120])) {
      rows.push(...await page.evaluate(sweep,[id,start,end,frames]));
      await page.screenshot({path:out + '/' + id + '-' + end + '.png'});
      if ((id === 'hull' && (end === 0 || end === 60)) || (id === 'bridge' && end === 60)) {
        const overlay = await page.evaluate(inspect);
        if (overlay) {
          const { default: sharp } = await import('sharp');
          const file = out + '/' + id + '-' + end;
          await sharp(file + '.png').composite([{input:Buffer.from(overlay,'base64')}]).png().toFile(file + '-cuts.png');
        }
      }
      start = end + 1;
    }
    if (id === 'lens' && (rows[0].coverage>.001 || rows[60].coverage<.999 || rows[120].coverage>.001)) {
      errors.push('Lens coverage mismatch ' + [rows[0].coverage,rows[60].coverage,rows[120].coverage]);
    }
    if (id === 'orbit' && rows.some(r => r.coverage < 1 && !(r.shell > 0))) {
      errors.push('Missing orbital shadow during exterior transition');
    }
    const stats = await page.evaluate(async () => ({
      clusters: await window.__rigidClusterStats?.(), pages: NMS.geometryPageStats(),
      backend: NMS.stats().rendererBackend,
    }));
    if (stats.backend !== 'webgpu' || stats.pages.errors || stats.clusters?.errors.length) errors.push('Failed ' + id);
    if (pages === '1' && !stats.pages.pages.length) errors.push('No pages ' + id);
    console.log(id, 'coverage', rows[0].coverage,rows[60].coverage,rows.at(-1).coverage,
      'peak missing', Math.max(...rows.map(s => s.missing)), 'remaining',stats.pages.missing,
      'loaded', stats.pages.loaded, 'errors',errors.length);
    result[id + 'Stats'] = stats;
    await writeFile(out + '/motion.json',JSON.stringify({result,errors}));
    if (errors.length) throw Error(errors.join('\n'));
  }
} finally {
  await browser.close();
  server.close();
}
