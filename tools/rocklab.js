// A page with no game in it, for the tests that look at stones and at what lies
// on a beach: the real fields (src/rock-field.js), through the real worker,
// meshes and shaders, on ground made of nothing but the height field.
import { readFileSync } from 'node:fs';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

export const PLACES = {
  home: { body: 'planet-0', at: [0.0745534, 0.5222912, -0.849502] },
  alps: { body: 'planet-0', at: [0.84572, 0.41277, 0.33821] },
  beach: { body: 'planet-0', at: [-0.3705707, 0.2803765, 0.8854752] },
  // (a bay with a belt of dunes, and sands behind the coast)
  shore: { body: 'planet-0', at: [-0.22193539, 0.3671588, 0.90329347] },
  flats: { body: 'planet-0', at: [-0.37060716, 0.279994064, 0.885580971] },
  barren: { body: 'planet-1-moon-0', at: [0.3044424, 0.3635349, 0.8804301] },
  ice: { body: 'planet-2', at: [-0.6869282, 0.153157, 0.7104031] },
  exotic: { body: 'planet-0-moon-0', at: [-0.9960202, -0.0167704, -0.0875359] },
};
/** A page that can draw a world's ground and stones and nothing else: `open`, `draw`, `look` and the rest are globals in it. */
export async function openLab() {
const { server, port } = await startServer(0), browser = await launchWebGPUHardwareBrowser(), page = await browser.newPage(), errors = [];
page.on('console', (m) => { const text = m.text(); if (/error|invalid/i.test(text) && !/favicon|404/.test(text)) errors.push(text.slice(0, 900)); if (!/404/.test(text) && errors.length < 6) console.log('  ' + text.slice(0, 1500)); });
page.on('pageerror', (e) => { errors.push(String(e.stack || e).slice(0, 900)); console.log(errors.at(-1)); });
const imports = readFileSync('index.html', 'utf8').match(/<script type="importmap">[\s\S]*?<\/script>/)[0];
await page.addInitScript(() => { globalThis.__NMS_DEV_SERVER__ = true; });
await page.route('**/__lab', (r) => r.fulfill({ contentType: 'text/html', body: `<!doctype html>${imports}<body></body>` }));
await page.goto(`http://127.0.0.1:${port}/__lab`);

await page.evaluate(async () => {
  const T = await import('three/webgpu'), { WgslWorldRenderer } = await import('/src/webgpu/world/wgsl-mesh.js'), { portStandardMaterial } = await import('/src/webgpu/world/standard-wgsl.js');
  await import('/src/webgpu/world/materials/index.js');
  const { GalaxyCatalog, HOME_SYSTEM_ID } = await import('/src/galaxy-layout.js'), { generateSystemSpec } = await import('/src/astronomy.js');
  const { ACTIVE_GALAXY_ID, applySystemBodyTuning, getGalaxyConfig, resolveBodyTuning } = await import('/src/world-config.js');
  const { Planet } = await import('/src/planet.js'), { RockField } = await import('/src/rock-field.js'), { rockCountry } = await import('/src/rock-cover.js');
  const request = GPUAdapter.prototype.requestDevice; GPUAdapter.prototype.requestDevice = function (d = {}) { return request.call(this, { ...d, requiredFeatures: [...new Set([...(d.requiredFeatures ?? []), ...(this.features.has('timestamp-query') ? ['timestamp-query'] : [])])] }); };
  const renderer = new T.WebGPURenderer({ antialias: false, reversedDepthBuffer: true, powerPreference: 'high-performance' });
  await renderer.init();
  const { device } = renderer.backend; device.addEventListener('uncapturederror', (e) => console.log('GPU error ' + e.error.message.slice(0, 1200)));
  const compile = device.createShaderModule.bind(device), sources = new Set(); device.createShaderModule = (d) => { sources.add(d.code); return compile(d); };
  const W = 1280, H = 720, target = new T.RenderTarget(W, H, { type: T.FloatType, depthTexture: new T.DepthTexture(W, H, T.FloatType) });
  globalThis.labRenderer = renderer;
  const world = new WgslWorldRenderer(renderer), galaxyId = ACTIVE_GALAXY_ID, seed = getGalaxyConfig(galaxyId).seed, star = new GalaxyCatalog(seed).getSystem(HOME_SYSTEM_ID);
  const tuningOf = (bodyId) => resolveBodyTuning({ galaxyId, seed, systemId: star.id, bodyId }), system = applySystemBodyTuning(generateSystemSpec(seed, star), tuningOf);
  const frame = () => new Promise((r) => { const m = new MessageChannel(); m.port1.onmessage = r; m.port2.postMessage(0); });

  // ground as fine as the eye can tell, from the field the stones are set on
  function groundAbout(planet, up, east, north, reach) {
    const across = 220, out = 190, points = [], colours = [], index = [], dir = new T.Vector3(), foot = up.clone().multiplyScalar(planet.R + planet.height(up, planet.fullMaxFreq)), c = new T.Color();
    for (let i = 0; i <= out; i++) for (let k = 0; k < across; k++) {
      const r = i ? 0.6 * (reach / 0.6) ** ((i - 1) / (out - 1)) : 0, a = k / across * 2 * Math.PI;
      dir.copy(up).addScaledVector(east, Math.cos(a) * r / planet.R).addScaledVector(north, Math.sin(a) * r / planet.R).normalize();
      const h = planet.height(dir, planet.fullMaxFreq), p = dir.clone().multiplyScalar(planet.R + h).sub(foot); points.push(p.x, p.y, p.z);
      planet.colorAt(dir, h, 0.1, 60, c); if (planet.hasLiquid && h < planet.seaLevel) { c.setRGB(0.012, 0.045, 0.055); p.addScaledVector(dir, planet.seaLevel - h); } colours.push(c.r, c.g, c.b);
      if (i < out) { const n = (k + 1) % across, at = i * across; index.push(at + k, at + across + k, at + n, at + n, at + across + k, at + across + n); }
    }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.Float32BufferAttribute(points, 3)); g.setAttribute('color', new T.Float32BufferAttribute(colours, 3)); g.setIndex(index); g.computeVertexNormals();
    const mesh = new T.Mesh(g, portStandardMaterial(new T.MeshStandardMaterial({ vertexColors: true, roughness: 1, side: T.DoubleSide }))); mesh.position.copy(foot); mesh.frustumCulled = false; mesh.receiveShadow = true; return mesh;
  }

  globalThis.open = async ({ body, at }, height, move = [0, 0]) => {
    const spec = system.bodies.find((b) => b.bodyId === body), planet = new Planet({ ...spec, tuning: tuningOf(body), posUniv: new T.Vector3(), deferRoots: true });
    const up = new T.Vector3(...at).normalize(), east = new T.Vector3(0, 1, 0).cross(up).normalize(), north = new T.Vector3().crossVectors(up, east);
    up.addScaledVector(east, move[0] / planet.R).addScaledVector(north, move[1] / planet.R).normalize(); east.set(0, 1, 0).cross(up).normalize(); north.crossVectors(up, east);
    const scene = new T.Scene(), sun = new T.DirectionalLight(0xffffff, 3.2), sky = new T.HemisphereLight(0x9fb6d8, 0x6b5a48, planet.type === 'barren' ? 0.12 : 0.9);
    sun.position.copy(up).multiplyScalar(0.62).addScaledVector(east, 0.7).addScaledVector(north, 0.35); sky.position.copy(up); planet.group.clear();
    scene.add(sun, sun.target, sky, planet.group); const ground = groundAbout(planet, up, east, north, 9000); planet.group.add(ground);
    const rocks = new RockField({ reach: 1, streamBudgetMs: 4 }), eye = up.clone().multiplyScalar(planet.R + planet.height(up, planet.fullMaxFreq) + height), started = performance.now();
    let quiet = performance.now();
    for (;;) {
      rocks.update(planet, eye, height); await frame();
      if (!rocks.ready || rocks.pendingScans || rocks.decoded.length || rocks.busy || rocks.far.batches.length || rocks.far.left || rocks.tiers.some((t) => t.queue.length && (height <= 1800 || t.cell > 100))) quiet = performance.now();
      if (performance.now() - quiet > 900) break; if (performance.now() - started > 120000) throw Error('the stones never came: ' + JSON.stringify({ ready: rocks.ready, scans: rocks.pendingScans, busy: rocks.busy, queue: rocks.tiers.map((t) => t.queue.length) }));
    }
    const camera = new T.PerspectiveCamera(55, W / H, 0.1, 60000);
    globalThis.lab = { planet, scene, sun, rocks, eye, up, east, north, camera, ground, height, T, world, renderer, rockCountry, W, H };
    const lifts = rocks.tiers.map((t) => t.cells.size);
    return { type: planet.type, seconds: (performance.now() - started) / 1000, near: rocks.count, far: rocks.far.count, slots: rocks.far.banks.reduce((n, b) => n + b.high * 4, 0), cells: lifts, beyond: rocks.beyond, hand: rockCountry.uHand.value.toArray(), blocks: rockCountry.uHandBlocks.value };
  };
  globalThis.draw = async () => {
    const { scene, camera, planet, eye } = lab; planet.group.position.copy(eye).negate(); scene.updateMatrixWorld(true); camera.updateMatrixWorld(); camera.updateProjectionMatrix();
    renderer.setRenderTarget(target); renderer.setClearColor(0x6f8db5, 1); renderer.clear(); world.beginFrame(scene, camera); world.draw(scene, camera, target, 'opaque');
    const raw = await renderer.readRenderTargetPixelsAsync(target, 0, 0, W, H); return new Float32Array(raw.buffer, raw.byteOffset, W * H * 4).slice();
  };
  // The same without its stairs: the mean of many, each part of a pixel aside of the last.
  globalThis.soft = async (many = 16) => {
    const sum = new Float32Array(W * H * 4), corput = (i, b) => { let f = 1, v = 0; for (; i; i = Math.floor(i / b)) v += (i % b) * (f /= b); return v; };
    for (let i = 1; i <= many; i++) { lab.camera.setViewOffset(W, H, corput(i, 2) - 0.5, corput(i, 3) - 0.5, W, H); const one = await draw(); for (let k = 0; k < sum.length; k++) sum[k] += one[k] / many; }
    lab.camera.clearViewOffset(); return sum;
  };
  // Shadows on the ground `away` metres ahead, as far as `half` to all sides of there.
  globalThis.shade = (away, half) => {
    const { sun, camera, up, east, north } = lab, to = new T.Vector3(0, 0, -away).applyQuaternion(camera.quaternion), c = sun.shadow.camera;
    sun.target.position.copy(to); sun.position.copy(up).multiplyScalar(0.62).addScaledVector(east, 0.7).addScaledVector(north, 0.35).normalize().multiplyScalar(400).add(to);
    sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02; c.left = c.bottom = -half; c.right = c.top = half; c.near = 1; c.far = 900; c.updateProjectionMatrix();
  };
  // One stone of each scan where the walker's own change their mesh, and where the far one takes over: as large as it is there, in the finer mesh and in the simpler.
  globalThis.cuts = async () => {
    const { rocks, up, planet, eye, camera } = lab, rows = []; look(-20); for (const m of rocks.meshes) m.visible = false; for (const b of rocks.far.banks) if (b.mesh) b.mesh.visible = false; lab.ground.visible = false;
    const { packTint } = await import('/src/rock-lanes.js'), dir = new T.Vector3(0, 0, -1).applyQuaternion(camera.quaternion), side = new T.Vector3(1, 0, 0).applyQuaternion(camera.quaternion), m = new T.Matrix4(), q = new T.Quaternion(), turn = new T.Quaternion(), none = await draw();
    for (const asset of rocks.assets) if (!asset.wood) for (const [cut, ratio] of [[0, 12], [1, 40], [2, 110]]) {
      const views = [];
      for (const level of [cut, cut + 1]) {
        const mesh = new T.InstancedMesh(asset.geometries[level], asset.material, 12); mesh.frustumCulled = false; mesh.receiveShadow = true;
        for (let i = 0; i < 12; i++) {
          const away = ratio * asset.reach, at = dir.clone().multiplyScalar(away).addScaledVector(side, (i % 4 - 1.5) * away * 0.4).addScaledVector(up, (Math.floor(i / 4) - 1) * away * 0.26).add(eye);
          q.setFromUnitVectors(new T.Vector3(0, 1, 0), up).multiply(turn.setFromAxisAngle(new T.Vector3(0, 1, 0), i * 0.9)); m.compose(at, q, new T.Vector3(1, 1, 1)); m.elements[3] = 0; m.elements[7] = 1; m.elements[15] = 1 + (512 * 128 + 63) * 128 + 63; mesh.setMatrixAt(i, m); mesh.setColorAt(i, new T.Color(1, 1, 1));
        }
        planet.group.add(mesh); views.push(await draw()); planet.group.remove(mesh); mesh.dispose();
      }
      let area = 0, edge = 0, shift = 0, sum = 0; const [a, b] = views;
      for (let i = 0; i < W * H; i++) { const x = tone(a[i * 4 + 1]), y = tone(b[i * 4 + 1]), n = tone(none[i * 4 + 1]), inA = Math.abs(x - n) > 0.7, inB = Math.abs(y - n) > 0.7; if (!inA && !inB) continue; area++; if (inA !== inB) edge++; else { shift += y - x; sum += Math.abs(y - x); } }
      rows.push({ id: asset.id, role: asset.role, triangles: asset.geometries.map((g) => (g.index?.count ?? g.attributes.position.count) / 3), cut, ratio, area: area / 12, edge: edge / area, brighter: shift / Math.max(1, area - edge), apart: sum / Math.max(1, area - edge) });
    }
    lab.ground.visible = true; return rows;
  };
  // The levels of each scan side by side on flat ground, close enough to see what they are made of.
  globalThis.row = async () => {
    const { rocks, up, east, north, planet, eye, camera } = lab, shots = [], seen = [...rocks.meshes, ...rocks.far.banks.filter((b) => b.mesh).map((b) => b.mesh), lab.ground].map((m) => [m, m.visible]); for (const [m] of seen) m.visible = false;
    const floor = new T.Mesh(new T.CircleGeometry(400, 48), lab.ground.material.clone()); floor.geometry.setAttribute('color', new T.Float32BufferAttribute(new Array(floor.geometry.attributes.position.count * 3).fill(0.2), 3)); portStandardMaterial(floor.material);
    const foot = eye.clone().addScaledVector(up, -6), q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(east, up, north.clone().negate())); floor.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), up); floor.position.copy(foot); planet.group.add(floor);
    const m = new T.Matrix4(), { packSoil } = await import('/src/rock-lanes.js'), soil = packSoil(new T.Color(0.2, 0.2, 0.2));
    for (const asset of rocks.assets) if (!asset.wood) {
      const made = asset.geometries.map((geometry, level) => {
        const mesh = new T.InstancedMesh(geometry, asset.material, 1), scale = 3 / asset.longest; mesh.frustumCulled = false; mesh.receiveShadow = true;
        m.compose(foot.clone().addScaledVector(north, 13).addScaledVector(east, (level - 1.5) * 4.6), q, new T.Vector3(scale, scale, scale)); m.elements[3] = 0; m.elements[7] = soil; m.elements[15] = 1 + (100 * 128 + 63) * 128 + 63; mesh.setMatrixAt(0, m); mesh.setColorAt(0, new T.Color(1, 1, 1)); planet.group.add(mesh); return mesh;
      });
      look(-24); shots.push([asset.id, picture(await draw())]); for (const mesh of made) { planet.group.remove(mesh); mesh.dispose(); }
    }
    planet.group.remove(floor); for (const [mesh, on] of seen) mesh.visible = on; return shots;
  };
  // Each thing of the shore near by and on both sides of where its mesh changes, brought up to one size.
  // `ink`: how much darker than the bare sand it makes the picture, in each of the three colours.
  globalThis.sheet = async (only = '', distances = [4, 27, 28, 54.5, 55.5, 164, 166]) => {
    const { rocks, up, east, north, planet, eye, camera } = lab, shots = [], { packGround, packSoil, packTint } = await import('/src/rock-lanes.js'), seen = [...rocks.meshes, ...rocks.far.banks.flatMap((b) => b.meshes), lab.ground].map((m) => [m, m.visible]);
    for (const [m] of seen) m.visible = false; const cam = rockCountry.uScatterCam.value.clone(), now = rockCountry.uNow.value; rockCountry.uScatterCam.value.set(0, 0, 0); rockCountry.uNow.value = 1000;
    const floor = new T.Mesh(new T.CircleGeometry(1, 48), lab.ground.material.clone()); floor.geometry.setAttribute('color', new T.Float32BufferAttribute(Array.from({ length: 50 }, () => [0.40, 0.34, 0.25]).flat(), 3)); portStandardMaterial(floor.material); floor.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), up); floor.receiveShadow = true; planet.group.add(floor);
    const q = new T.Quaternion().setFromRotationMatrix(new T.Matrix4().makeBasis(east, up, north.clone().negate())), m = new T.Matrix4(), tint = [0, 0, 0], a = -13 * Math.PI / 180, dir = north.clone().multiplyScalar(Math.cos(a)).addScaledVector(up, Math.sin(a)), fov = camera.fov;
    for (const { id, asset } of rocks.far.banks) if (id.startsWith('shore:') && (!only || only.split(',').includes(id.slice(6)))) for (const away of distances) {
      const level = asset.forms.findLastIndex(({ range }) => away >= range[0] * 0.88);
      const { geometry, material } = asset.forms[level], mesh = new T.InstancedMesh(geometry, material, 5), low = /weed|creeper/.test(id), wide = low ? 1.3 : /trunk|log|bough/.test(id) ? 5 : 2.4; mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.castShadow = level < 2;
      for (let i = 0; i < 5; i++) {
        const turn = new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), i * 1.7), at = dir.clone().multiplyScalar(away).addScaledVector(east, (i - 2) * wide * 0.62);
        m.compose(at, q.clone().multiply(turn), new T.Vector3(1, 1, 1)); m.elements[3] = -1250 / 1200; m.elements[7] = packSoil(new T.Color(0.40, 0.34, 0.25)); m.elements[11] = 0.2 * i; m.elements[15] = packGround(0, 0, 0); mesh.setMatrixAt(i, m);
        const green = /trunk|log|bough/.test(id) ? [0.36, 0.33, 0.28] : id.includes('weed') ? [0.070, 0.045, 0.020] : id.includes('creeper') ? [0.078, 0.140, 0.036] : [0.110, 0.140, 0.058]; packTint(...green, 7, tint, 0); mesh.setColorAt(i, new T.Color(...tint));
      }
      floor.position.copy(eye).addScaledVector(dir, away); floor.scale.setScalar(away); mesh.position.copy(eye); planet.group.add(mesh);
      camera.fov = 2 * Math.atan(wide * 0.98 / away) * 180 / Math.PI; look(-13 + (low ? 0 : 0.42 * wide * 57.3 / away * 0.35)); shade(away, 4); const all = await soft(8); planet.group.remove(mesh); const none = await draw(), ink = [0, 0, 0]; for (let i = 0; i < W * H; i++) for (let k = 0; k < 3; k++) ink[k] += (none[i * 4 + k] - all[i * 4 + k]) / (W * H) * 100;
      shots.push([`${id}-${away}`, picture(all), ink]); mesh.dispose();
    }
    camera.fov = fov; planet.group.remove(floor); for (const [mesh, on] of seen) mesh.visible = on; rockCountry.uScatterCam.value.copy(cam); rockCountry.uNow.value = now; return shots;
  };
  globalThis.look = (pitch, yaw = 0) => { const { camera, up, east, north } = lab, a = pitch * Math.PI / 180, b = yaw * Math.PI / 180, to = north.clone().multiplyScalar(Math.cos(a) * Math.cos(b)).addScaledVector(east, Math.cos(a) * Math.sin(b)).addScaledVector(up, Math.sin(a)); camera.up.copy(up); camera.position.set(0, 0, 0); camera.lookAt(to); };
  // What the card spends on the passes of one drawing, the least of several, in milliseconds.
  globalThis.cost = async () => {
    const set = device.createQuerySet({ type: 'timestamp', count: 64 }), to = device.createBuffer({ size: 512, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }), kinds = ['beginRenderPass', 'beginComputePass'], was = kinds.map((k) => GPUCommandEncoder.prototype[k]); let next = 0, names = [];
    kinds.forEach((k, i) => { GPUCommandEncoder.prototype[k] = function (d) { if (next >= 62) return was[i].call(this, d); names.push(d.label ?? k); const at = next; next += 2; return was[i].call(this, { ...d, timestampWrites: { querySet: set, beginningOfPassWriteIndex: at, endOfPassWriteIndex: at + 1 } }); }; });
    const best = {};
    for (let r = 0; r < 14; r++) {
      next = 0; names = []; const { scene, camera } = lab; renderer.setRenderTarget(target); renderer.clear(); next = 0; names = []; world.beginFrame(scene, camera); world.draw(scene, camera, target, 'opaque');
      const e = device.createCommandEncoder(), b = device.createBuffer({ size: 512, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }); e.resolveQuerySet(set, 0, Math.max(2, next), to, 0); e.copyBufferToBuffer(to, 0, b, 0, 512); device.queue.submit([e.finish()]); await b.mapAsync(GPUMapMode.READ); const t = new BigUint64Array(b.getMappedRange()), sums = {};
      names.forEach((n, i) => { sums[n] = (sums[n] ?? 0) + Number(t[i * 2 + 1] - t[i * 2]) / 1e6; }); for (const [n, v] of Object.entries(sums)) best[n] = Math.min(best[n] ?? 1e9, v); b.destroy();
    }
    kinds.forEach((k, i) => { GPUCommandEncoder.prototype[k] = was[i]; }); return best;
  };
  // The game draws with a second evaluation of the vertex stage, for the motion of a thing: whether those shaders are sound too.
  globalThis.moving = async (word) => {
    const { temporalShader } = await import('/src/webgpu/world/temporal-material.js'), materials = new Set([...lab.rocks.meshes, ...lab.rocks.far.banks.flatMap((b) => b.meshes)].map((m) => m.material)), wrong = []; let many = 0;
    const seen = new Set();
    for (const material of materials) {
      const { code, instanceColorVertex: entry, attributes } = material.userData.wgslWorld ?? {}; if (!code?.includes(word) || seen.has(code)) continue; seen.add(code);
      const source = [...sources].find((s) => s.includes(code) || s.includes(code.slice(-400))); if (!source) { wrong.push('no source for ' + word); continue; }
      for (const streams of [0, 2]) for (const lighting of [false, true]) {
        const module = compile({ code: temporalShader(source, entry, false, streams, attributes, false, false, lighting) }), { messages } = await module.getCompilationInfo(); many++;
        for (const m of messages) if (m.type === 'error') wrong.push(`${m.lineNum}:${m.linePos} ${m.message}`);
      }
    }
    return { many, wrong };
  };
  const tone = (v) => { const x = v * 0.8, y = x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14); return 255 * Math.min(1, Math.max(0, y)) ** (1 / 2.2); };
  globalThis.picture = (pixels, other = null) => {
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H; const c = canvas.getContext('2d'), image = c.createImageData(W, H);
    for (let i = 0; i < W * H; i++) { for (let k = 0; k < 3; k++) image.data[i * 4 + k] = other ? 128 + 2 * (tone(pixels[i * 4 + k]) - tone(other[i * 4 + k])) : tone(pixels[i * 4 + k]); image.data[i * 4 + 3] = 255; }
    c.putImageData(image, 0, 0); return canvas.toDataURL('image/png');
  };
  globalThis.broken = (pixels) => { let n = 0; for (let i = 0; i < W * H * 4; i++) if (!(pixels[i] >= 0 && pixels[i] < 1e6)) n++; return n; };
  globalThis.apart = (a, b) => { let many = 0, sum = 0, worst = 0; for (let i = 0; i < W * H; i++) { const d = Math.abs(tone(a[i * 4 + 1]) - tone(b[i * 4 + 1])); sum += d; if (d > 12) many++; worst = Math.max(worst, d); } return { mean: sum / (W * H), many, worst }; };
});
return { page, errors, async close() { await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 5000))]); server.close(); } };
}
