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
// Read the actual terrain-only depth layer at CPU height-field receivers. A
// 150 m gap along the ray excludes coplanar bias and individual terrain texels.
async function probeValley() {
  const { shadow, device } = NMS._pipeline.world;
  const context = shadow.light.shadow.cascades, p = context.body, T = NMS._THREE;
  const layer = shadow.count - 1, slice = shadow.cascades[layer], samples = [];
  if (!slice.terrainOnly) throw Error('Low-sun terrain map was inactive');
  const up = p.worldPositionToLocal(context.origin, new T.Vector3()).normalize();
  const east = new T.Vector3(-up.z, 0, up.x).normalize(), north = new T.Vector3().crossVectors(up,east);
  for (let x = -10000; x <= 10000; x += 250) for (let y = -10000; y <= 10000; y += 250) {
    const r = Math.hypot(x,y);
    if (r <= context.splits.at(-1) || r > 10000) continue;
    const d = up.clone().addScaledVector(east,x/p.R).addScaledVector(north,y/p.R).normalize();
    const ground = p.surfaceRadius(d);
    if (p.hasLiquid && ground < p.seaRadius) continue;
    p.localPositionToWorld(d.multiplyScalar(ground),d).sub(context.origin).applyMatrix4(slice.sampleMatrix);
    samples.push(d.x,1-d.y,d.z,r);
  }
  const input = new Float32Array(samples), n = samples.length/4;
  const buf = (size,usage) => device.createBuffer({size,usage});
  const points = buf(input.byteLength,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST);
  const result = buf(n*4,GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC);
  const read = buf(n*4,GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ);
  try {
    device.queue.writeBuffer(points,0,input);
    const module = device.createShaderModule({code:`
      @group(0) @binding(0) var map: texture_depth_2d_array;
      @group(0) @binding(1) var<storage,read> points: array<vec4f>;
      @group(0) @binding(2) var<storage,read_write> gaps: array<f32>;
      @compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
        let i=id.x; if(i>=arrayLength(&points)){return;}
        let p=points[i]; let uv=vec2i(p.xy*vec2f(textureDimensions(map)));
        gaps[i]=(p.z-textureLoad(map,uv,${layer},0))*${(slice.camera.far-slice.camera.near).toFixed(6)};
      }`});
    const pipeline = device.createComputePipeline({layout:'auto',compute:{module,entryPoint:'main'}});
    const group = device.createBindGroup({layout:pipeline.getBindGroupLayout(0),entries:[
      {binding:0,resource:shadow.bindingView},{binding:1,resource:{buffer:points}},{binding:2,resource:{buffer:result}}]});
    const encoder=device.createCommandEncoder(), pass=encoder.beginComputePass();
    pass.setPipeline(pipeline);pass.setBindGroup(0,group);pass.dispatchWorkgroups(Math.ceil(n/64));pass.end();
    encoder.copyBufferToBuffer(result,0,read,0,n*4);device.queue.submit([encoder.finish()]);
    await read.mapAsync(GPUMapMode.READ);
    const gaps=new Float32Array(read.getMappedRange());
    let blocked=0, farthest=0;
    for(let i=0;i<n;i++) if(gaps[i]>150){blocked++;farthest=Math.max(farthest,input[i*4+3]);}
    return {receivers:n,blocked,farthest,spacing:250,threshold:150,near:context.splits.at(-1),range:slice.split};
  } finally { points.destroy(); result.destroy(); read.destroy(); }
}
// Compare the real outer map with and without the horizon-tree tier. The
// inverse shadow projection gives the distance of each changed depth sample.
async function probeDistantTrees() {
  const { scene, camera } = NMS._internals;
  const world = NMS._pipeline.world, maps = world.shadow, device = world.device;
  const context = maps.light.shadow.cascades;
  const layer = context.splits.length - 1, slice = maps.cascades[layer];
  const resolution = maps.size[0], stride = 4;
  const width = Math.floor(resolution / stride), bytes = width * width * 4;
  const depth = device.createBuffer({ size: bytes, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
  const read = device.createBuffer({ size: 2 * bytes, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
  const trees = [];
  scene.traverseVisible(mesh => { if (mesh.name.startsWith('trees:horizon:')) trees.push(mesh); });
  try {
    const module = device.createShaderModule({ code: `
      @group(0) @binding(0) var shadow: texture_depth_2d_array;
      @group(0) @binding(1) var<storage, read_write> depths: array<f32>;
      @compute @workgroup_size(8,8) fn main(@builtin(global_invocation_id) id: vec3u) {
        if (id.x >= ${width}u || id.y >= ${width}u) { return; }
        depths[id.y * ${width}u + id.x] = textureLoad(shadow, vec2i(id.xy * ${stride}u), ${layer}, 0);
      }` });
    const pipeline = device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'main' } });
    const capture = offset => {
      slice.incomplete = true;
      world.beginFrame(scene,camera);
      const bindings = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: maps.bindingView }, { binding: 1, resource: { buffer: depth } },
      ] });
      const encoder = device.createCommandEncoder(), pass = encoder.beginComputePass();
      pass.setPipeline(pipeline); pass.setBindGroup(0,bindings);
      pass.dispatchWorkgroups(Math.ceil(width/8),Math.ceil(width/8)); pass.end();
      encoder.copyBufferToBuffer(depth,0,read,offset,bytes);
      device.queue.submit([encoder.finish()]);
    };
    capture(0);
    const inverse = slice.sampleMatrix.clone().invert();
    for (const tree of trees) tree.visible = false;
    capture(bytes);
    for (const tree of trees) tree.visible = true;
    slice.incomplete = true;
    world.beginFrame(scene,camera);
    await read.mapAsync(GPUMapMode.READ);
    const values = new Float32Array(read.getMappedRange());
    const p = new NMS._THREE.Vector3();
    let beyond1500 = 0, beyond2000 = 0, farthest = 0;
    for (let i = 0; i < width * width; i++) {
      if ((values[i+width*width] - values[i]) * (slice.camera.far-slice.camera.near) <= 1) continue;
      const distance = p.set(((i%width)*stride+0.5)/resolution,
        1-(Math.floor(i/width)*stride+0.5)/resolution, values[i]).applyMatrix4(inverse).length();
      if (distance > slice.split) continue;
      if (distance >= 1500) beyond1500++;
      if (distance >= 2000) beyond2000++;
      farthest = Math.max(farthest,distance);
    }
    return { batches: trees.length, instances: trees.reduce((n,mesh)=>n+mesh.count,0),
      sampled: width*width, beyond1500, beyond2000, farthest, range: slice.split };
  } finally {
    for (const tree of trees) tree.visible = true;
    slice.incomplete = true;
    depth.destroy(); read.destroy();
  }
}
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', e => errors.add(e.stack || e.message));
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
    await page.evaluate(() => NMS.setBuildBudget(50));
    await page.waitForTimeout(3200);
    await page.waitForFunction(() => NMS.stats().terrainPending === 0, null, { timeout: 150000 });
    await page.evaluate(() => NMS.setBuildBudget(0));
    await page.waitForTimeout(500);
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
        if (motion === 'walk') window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyW' }));
        if (motion === 'turn') walkCtl.yaw = yaw + i * 0.019;
        if (motion === 'flight') nav.vel.set(0, 0, -72).applyQuaternion(nav.quat);
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => {
          ctx.drawImage(renderer.domElement, 0, 0, canvas.width, canvas.height);
          frames.push(canvas.toDataURL('image/jpeg', 0.94).split(',')[1]);
          resolve();
        })));
      }
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyW' }));
      const maps = NMS._pipeline.world.shadow;
      const batches = maps.cascades.slice(0, maps.count).map(slice => {
        const byKind = {};
        for (const draw of slice.casters) {
          const mesh = draw.mesh || draw;
          const kind = mesh.material?.userData?.wgslWorld?.terrainCaster ? 'terrain'
            : mesh.isInstancedMesh ? 'instanced' : mesh.parent?.name || 'other';
          byKind[kind] = (byKind[kind] || 0) + 1;
        }
        return byKind;
      });
      const body = NMS._internals.nodePipeline.atmospherePass.activePlanet;
      return { frames, state: NMS.state, ads: surfaceWeapons.ads, info: maps.stats, batches,
        sun: NMS.stats().environment.solarElevation, pose: NMS.referenceState()?.playerLocal,
        sunLocal: body?.sunDirLocal?.toArray(), hours: NMS.time().hours,
        system: NMS._internals.universe.system.star.id };
    }, { motion, debug });
    const { frames, ...record } = data;
    await writeFile(dir + '/pose.json', JSON.stringify(record, null, 2));
    if (debug && name === 'valley') {
      const relief = await page.evaluate(probeValley);
      await writeFile(out + '/valley-depth.json', JSON.stringify(relief,null,2));
      console.log('valley terrain depth', relief);
    }
    if (debug && name === 'forest-sunset') {
      const trees = await page.evaluate(probeDistantTrees);
      await writeFile(out + '/forest-depth.json', JSON.stringify(trees,null,2));
      console.log('distant crown depth', trees);
      if (!trees.beyond2000) throw Error('No horizon tree depth beyond two kilometres');
    }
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
    for (const [name, elevation] of [['forest-noon',58],['forest-sunset',8]]) {
      if (poses.length && !poses.includes(name)) continue;
      await page.evaluate(forestSite);
      await clip(name, angle => { NMS.setLocalSunAltitude(0,angle); }, elevation === 8 ? 'turn' : 'walk', elevation);
    }
  }
  await clip('valley', () => {
    NMS.setTime(0);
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
    NMS.setLocalSunAltitude(0,7,{azimuthHint:forward.toArray()});
    NMS.shipVisible(false);
  });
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
    }, 'flight', cockpit);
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
