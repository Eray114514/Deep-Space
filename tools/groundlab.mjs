// The ground about a stone, close up: a world's own tiles, scans and shader
// under its real stones, in a page with no game in it (rocklab.js), with and
// without what the ground piles against them (src/ground-heaps.js).
//   node tools/groundlab.mjs <out folder> [place,place…] [words: bare, few, turf, laid, short, roots, back, seek=<country>, gentle, snowy=<least share>, aim=<metres east>/<north>]
import { mkdirSync, writeFileSync } from 'node:fs';
import { openLab, PLACES } from './rocklab.js';

const [out = 'test-results/planet-look/ground1/lab', which = 'shore', words = ''] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const HERE = { ...PLACES,
  // one stone on each kind of ground that there is
  bar: { body: 'planet-0', at: [0.771923671, -0.129263285, 0.622434614] },
  sand: { body: 'planet-0', at: [0.07397427, 0.523279691, -0.848944152] },
  strand: { body: 'planet-0', at: [-0.221924291, 0.367172898, 0.90329047] },
  stony: { body: 'planet-0', at: [-0.221944706, 0.366980872, 0.903363486] },   // the beach that the game's own pictures are taken on
  grass: { body: 'planet-0', at: [0.075271109, 0.522075993, -0.84957102] },
  lawn: { body: 'planet-0', at: [0.074296619, 0.521374517, -0.850087422] },   // cropped short, and no wood near
  snow: { ...PLACES.ice, at: [-0.686925372, 0.153147226, 0.710407954] },
  snow2: { ...PLACES.ice, at: [-0.686912787, 0.153148461, 0.710419856] },   // among others, and broken stone
  firn: { body: 'planet-0', at: [0.850278107, 0.408034433, 0.332468106] },   // deep snow on a mountain of a green world
  moon: { ...PLACES.barren, at: [0.304426124, 0.363520297, 0.880441781] },
};
const lab = await openLab(), { page } = lab, clock = Date.now(), said = (s) => console.log(((Date.now() - clock) / 1000).toFixed(1) + ' s  ' + s);
const save = (name, url) => writeFileSync(`${out}/${name}.png`, Buffer.from(url.split(',')[1], 'base64'));
await page.evaluate(async () => {
  const { flushChunkQueue } = await import('/src/quadtree.js'), wait = () => new Promise((r) => { const m = new MessageChannel(); m.port1.onmessage = r; m.port2.postMessage(0); });
  (await import('/src/webgpu/registry.js')).registerWebGPUPort('world-renderer', () => {});   // (asked for the stones of the bars as well)
  // (with the scans the game has: a page as busy as this one may miss them, and then stands on others)
  const scans = await import('/src/terrain-scan-layers.js'); scans.configureTerrainScans(labRenderer); for (let k = 0; k < 600 && !(scans.terrainScans.nearReady.value > 0); k++) await new Promise((r) => setTimeout(r, 50));
  globalThis.ground = () => ({ ...scans.terrainScans.status, overrides: scans.terrainScans.status.overrides.length });
  globalThis.told = () => { const { rocks } = lab, rows = [...rocks.heaps.held].map(([r, e]) => { const p = e.mesh?.geometry.attributes.aPositionDelta; let top = 0; if (p) for (let i = 0; i < p.count; i++) top = Math.max(top, p.getX(i)); return { id: r.asset.id, long: +(r.asset.longest * r.scale).toFixed(2), points: p?.count ?? 0, top: +top.toFixed(3), slot: e.slot, why: e.why }; }); return { with: rows.filter((r) => r.points).length, of: rows.length, bare: rows.filter((r) => !r.points).map((r) => [r.id, r.long, r.why].join(' ')).slice(0, 12), rows: rows.slice(0, 3) }; };
  // The meadow that grows there, as the game plants it (word: turf).
  globalThis.sow = async () => {
    const { GpuScatter } = await import('/src/vegetation/gpu-field.js'), { QUALITY_PROFILES: { high } } = await import('/src/graphics-settings.js');
    lab.turf = new GpuScatter({ profile: high.gpuVegetation, grassRadius: high.grassRadius, grassDensity: high.grassDensity, streamBudgetMs: 6 }); lab.turf.field.lodScale = high.gpuVegetation.lodScale;
  };
  // (word: laid) as it lies where a ship has stood
  globalThis.lay = async (at) => {
    const { vegetationDisturbance: d } = await import('/src/vegetation/disturbance.js'), { planet, T } = lab, up = at.clone().normalize(), aside = new T.Vector3(0, 1, 0).cross(up).normalize();
    d.setPlanet(planet.bodyId || planet.seed, planet); d.addScar(at.clone().addScaledVector(aside, 5), 30, { planet, instant: true, fwd: aside });
  };
  const grow = () => { const { turf, planet, eye, camera } = lab; if (!turf) return false; turf.field.focalScale = 1440 * Math.abs(camera.projectionMatrix.elements[5]) / 1200; turf.update(planet, eye, eye.length() - planet.R - planet.height(eye.clone().normalize(), planet.fullMaxFreq), 8); for (const m of Object.values(turf.meshes)) if (!m.userData.vegetationKind.startsWith('grass')) { m.visible = false; m.count = 0; } return !turf.planet || !!turf.field.job || !!turf.wideField.job || !turf.field.cells.length; };
  // How deep the sward is there: 0 none, a quarter cropped turf, over a half a meadow to the waist.
  globalThis.sward = (up) => { const { planet } = lab, depth = planet.swardDepth?.(up) ?? 0; return planet.landform ? Math.min(depth, 0.5 * (planet.groundAt(up).rel - 0.3)) : depth; };
  // How the tufts drawn stand about a stone, by tenths of a metre from it: how many, how much higher than its foot, how tall they are and how high the ground is heaped.
  globalThis.tufts = async (rock) => {
    const { TURF_SIDE, turfHeaps } = await import('/src/ground-feet.js'), { renderer, scene, world, T } = lab, { device } = renderer.backend, { map, centre } = lab.lay ??= turfHeaps.held.get(rock) ?? {}, rows = {}; if (!map) return null;
    const u = new T.Vector3(...map.slice(4, 7)), v = new T.Vector3(...map.slice(8, 11)), up = centre.clone().normalize(), p = new T.Vector3(), step = 2 / 4095, corner = (i, j) => { const w = map[12 + j * TURF_SIDE + i], a = Math.floor(w / 4096); return [a * step - 0.7, (w - a * 4096) * step - 0.7]; };
    const there = (x, z) => { const a = (x / map[7] + 1) * (TURF_SIDE - 1) / 2, b = (z / map[11] + 1) * (TURF_SIDE - 1) / 2; if (!(a >= 0 && b >= 0 && a < TURF_SIDE - 1 && b < TURF_SIDE - 1)) return null; const i = Math.floor(a), j = Math.floor(b), s = a - i, t = b - j, of = [corner(i, j), corner(i + 1, j), corner(i, j + 1), corner(i + 1, j + 1)]; return [0, 1].map((k) => (of[0][k] * (1 - s) + of[1][k] * s) * (1 - t) + (of[2][k] * (1 - s) + of[3][k] * s) * t); };
    const meshes = []; scene.traverse((m) => { const record = /^grass(Near|Mid)/.test(m.userData?.vegetationKind ?? '') && m.count && world.vegetation.meshes.get(m); if (record?.matrix) meshes.push([m, record]); });
    for (const [mesh, record] of meshes) {
      const read = device.createBuffer({ size: record.matrix.size, usage: 9 }), args = device.createBuffer({ size: 20, usage: 9 }), e = device.createCommandEncoder(); e.copyBufferToBuffer(record.matrix, 0, read, 0, read.size); e.copyBufferToBuffer(record.args, 0, args, 0, Math.min(20, record.args.size)); device.queue.submit([e.finish()]); await read.mapAsync(1); await args.mapAsync(1);
      const m = new Float32Array(read.getMappedRange()), many = Math.min(m.length / 16, new Uint32Array(args.getMappedRange())[1]);
      for (let i = 0; i < many; i++) { p.set(m[i * 16 + 12], m[i * 16 + 13], m[i * 16 + 14]).add(mesh.position).sub(centre); const lie = there(p.dot(u), p.dot(v)); if (!lie) continue; const row = rows[Math.floor(lie[0] * 10)] ??= [0, 0, 0, 0]; row[0]++; row[1] += p.dot(up); row[2] += Math.hypot(m[i * 16 + 4], m[i * 16 + 5], m[i * 16 + 6]); row[3] += lie[1]; }
      read.destroy(); args.destroy();
    }
    return Object.entries(rows).sort((a, b) => a[0] - b[0]).map(([k, [n, ...of]]) => k + ': ' + n + ' at ' + of.map((x) => (x / n).toFixed(2)).join(' ')).join(' | ');
  };
  // the ground and the stones as they are from where the eye is now
  globalThis.settle = async (most = 30000) => {
    const { planet, eye, rocks, scene, up } = lab, from = performance.now(); let quiet = from, drawn = 0; planet.group.position.copy(eye).negate(); scene.updateMatrixWorld(true);
    for (;;) {
      planet.lod.viewForward?.copy(lab.toward ?? lab.north); planet.update(eye.clone(), 0.12, true); flushChunkQueue(12); rocks.update(planet, eye, eye.length() - planet.R - planet.height(up, planet.fullMaxFreq)); const sowing = grow();
      await wait(); const now = performance.now(), cell = {}; planet.lod.renderedRadiusAt(lab.up, cell); const waiting = [...rocks.footed.keys()].filter((r) => !rocks.heaps.held.has(r)).length;
      if (sowing || cell.cellSize > 4.5 || planet.lod.pendingBuilds || planet.lod.roots.some((r) => !r.mesh) || rocks.busy || lab.plain !== true && (waiting || rocks.heaps.job)) quiet = now;
      if (now - drawn > 250) { drawn = now; await draw(); const air = planet.terrainMaterial.userData.wgslWorld.uniforms; if (air?.air_uEnabled) { air.air_uEnabled = { value: 0 }; air.uOwnSun = { value: 0 }; const d = lab.sun.position.clone().sub(lab.sun.target.position).normalize(), stars = lab.stars ??= air.uLocalStars?.value; air.uCanopySun = { value: d }; if (stars) { air.uLocalStarCount = { value: 1 }; air.uLocalStars = { value: [new lab.T.Vector4(d.x * 1e11, d.y * 1e11, d.z * 1e11, stars[0].w), stars[1]] }; } } if (!(air?.uNearReady?.value > 0.99) && now - from < 25000) quiet = now; }
      if (now - quiet > (lab.warm ? 500 : 2500) || now - from > most) return lab.warm = { ms: Math.round(now - from), cell: +(cell.cellSize ?? 0).toFixed(1), heaps: rocks.heaps.held.size, near: rocks.footed.size, waiting };
    }
  };
  // Stand \`away\` metres from a point, \`high\` over the ground there, on the side \`turn\` degrees from the sun's, and look at it.
  globalThis.face = (at, away, high, turn, aim = 0.12) => {
    const { planet, T, camera } = lab, up = at.clone().normalize(), east = new T.Vector3(0, 1, 0).cross(up).normalize(), north = new T.Vector3().crossVectors(up, east), a = Math.atan2(0.35, 0.7) + turn * Math.PI / 180;
    const dir = at.clone().addScaledVector(east, Math.cos(a) * away).addScaledVector(north, Math.sin(a) * away).normalize(); lab.up = dir; lab.east = new T.Vector3(0, 1, 0).cross(dir).normalize(); lab.north = new T.Vector3().crossVectors(dir, lab.east);
    lab.eye.copy(dir).multiplyScalar(planet.R + planet.height(dir, planet.fullMaxFreq) + high);
    const to = at.clone().addScaledVector(up, aim).sub(lab.eye), m = new T.Matrix4().lookAt(new T.Vector3(), to, dir); camera.quaternion.setFromRotationMatrix(m); lab.toward = to.clone().normalize();
    const { sun } = lab, c = sun.shadow.camera, half = Math.max(3, away * 1.6); sun.target.position.copy(to); const b = Math.atan2(0.35, 0.7) + (lab.sunTurn ?? 0) * Math.PI / 180; sun.position.copy(up).multiplyScalar(0.62).addScaledVector(east, 0.783 * Math.cos(b)).addScaledVector(north, 0.783 * Math.sin(b)).normalize().multiplyScalar(400).add(to);
    sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.bias = -0.0002; sun.shadow.normalBias = 0.01; c.left = c.bottom = -half; c.right = c.top = half; c.near = 380; c.far = 420; c.updateProjectionMatrix();
  };
  globalThis.stones = () => { const { rocks, planet, eye } = lab; return [...rocks.footed].map(([r, biome]) => ({ r, biome, id: r.asset.id, role: r.asset.role, long: r.asset.longest * r.scale, wood: !!r.asset.wood, far: r.root.distanceTo(eye) })).sort((a, b) => a.far - b.far); };
  // The nearest stones of a size worth looking at, however far: a place's own name may be all sand or grass.
  globalThis.seek = (kinds, least = 0.65, most = 2.6) => {
    const { rocks, eye } = lab, found = [];
    for (const tier of rocks.tiers) for (const cell of tier.cells.values()) for (const r of cell) { const long = r.asset.longest * r.scale; if (!r.asset.flat && !r.asset.wood && r.asset.fades && long > least && long < most && (!kinds.length || kinds.includes(cell.biome))) found.push({ r, biome: cell.biome, far: r.root.distanceTo(eye) }); }
    found.sort((a, b) => a.far - b.far); const { r, biome, far } = found.find(({ r, biome }) => { if (lab.gentle && slopeAt(r.up) > 0.25 || lab.snowy && !(lab.snowThere(lab.planet, r.up) > lab.snowy)) return false; if (!lab.short) return true; const deep = biome === 'grass' ? sward(r.up) : 0; return deep > 0.05 && deep < 0.22; }) ?? {}; if (!r) return null; face(r.root.clone().normalize().multiplyScalar(r.ground), 3, 1.7, 60); return { id: r.asset.id, biome, far: Math.round(far), sward: +sward(r.up).toFixed(2), dir: r.root.clone().normalize().toArray().map((x) => +x.toFixed(9)) };
  };
  globalThis.slopeAt = (up) => { const { T, planet } = lab, e = new T.Vector3(0, 1, 0).cross(up).normalize(), n = new T.Vector3().crossVectors(up, e), h = (a, b) => planet.height(up.clone().addScaledVector(e, a / planet.R).addScaledVector(n, b / planet.R).normalize()); return Math.hypot(h(4, 0) - h(-4, 0), h(0, 4) - h(0, -4)) / 8; };
  globalThis.without = (on) => { lab.plain = on; const { rocks } = lab; if (on) { rocks.heaps.clear(); rocks.heaps.kept ??= rocks.heaps.update; rocks.heaps.update = () => {}; } else if (rocks.heaps.kept) rocks.heaps.update = rocks.heaps.kept; };
});
try {
  for (const name of which.split(',')) {
    said('scans ' + JSON.stringify(await page.evaluate(() => ground()))); said(name + ' ' + JSON.stringify(await page.evaluate(async (at) => { const was = await open(at, 1.7); lab.planet.group.remove(lab.ground); if (at.turf) await sow(); lab.short = at.short; lab.gentle = at.gentle; lab.snowy = at.snowy; lab.snowThere = (await import('/src/rock-paint.js')).snowThere; return was; }, { ...HERE[name], turf: words.includes('turf'), short: words.includes('short'), gentle: words.includes('gentle'), snowy: +(words.match(/snowy=(\S+)/)?.[1] ?? 0) })).slice(0, 120));
    said(JSON.stringify(await page.evaluate(async () => [await settle(45000), told()])).slice(0, 1500));
    const want = (words.match(/seek=(\S+)/)?.[1] ?? '').split('+').filter(Boolean);
    let at = HERE[name].at;
    if (want.length || words.includes('short') || !(await page.evaluate(() => stones().some((s) => !s.wood && s.long > 0.6)))) { const went = await page.evaluate(async (want) => { const to = seek(want); return [to, to && await settle(25000)]; }, want); said('went to ' + JSON.stringify(went)); at = went[0]?.dir ?? at; }
    // (over: how much higher the ground is drawn there than it was when the stone was laid)
    const list = await page.evaluate(() => stones().map(({ r, id, role, long, wood, far, biome }) => ({ id, role, long: +long.toFixed(2), wood, far: +far.toFixed(1), biome, over: +(lab.planet.lod.renderedRadiusAt(r.up) - r.ground).toFixed(3), left: r.asset.flat ? lab.rocks.heaps.held.get(r)?.mesh?.geometry.attributes.position.count ?? 0 : undefined })).slice(0, 18)); said(JSON.stringify(list).slice(0, 2200));
    if (!list.length || lab.errors.length) break;
    const shots = await page.evaluate(async ({ words, at }) => {
      const here = new lab.T.Vector3(...at).normalize(), off = (s) => s.r.up.distanceTo(here), all = stones().filter((s) => !s.r.asset.flat).sort((a, b) => off(a) - off(b)), great = all.filter((s) => !s.wood && s.long > 0.6 && s.long < 3.2), log = all.find((s) => s.wood && s.role !== 'snag'), small = all.find((s) => !s.wood && s.long < 0.6), got = [];
      const seen = [[great[0], 'a'], ...(words.includes('few') ? [] : [[great[1] ?? small, 'b'], [log, 'log']])].filter(([s]) => s); if (words.includes('roots')) await tufts(great[0].r); if (words.includes('laid')) await lay(great[0].r.root);
      // (word: aim) and a closer look at something that lies beside it
      const aim = words.match(/aim=([-\d.]+)\/([-\d.]+)/)?.slice(1).map(Number), aside = (r, view) => { const at = r.root.clone().normalize().multiplyScalar(r.ground); if (!view.startsWith('aim')) return at; const { T, planet } = lab, up = at.clone().normalize(), east = new T.Vector3(0, 1, 0).cross(up).normalize(), dir = at.addScaledVector(east, aim[0]).addScaledVector(new T.Vector3().crossVectors(up, east), aim[1]).normalize(); return dir.multiplyScalar(planet.lod.renderedRadiusAt(dir)); };
      for (const plain of words.includes('bare') ? [true, false] : [false]) {
        without(plain); if (words.includes('flat')) for (const v of (await import('/src/terrain-scan-layers.js')).terrainScans.nearLay.value) v.y = 0;   // (its pictures without the depth that is given them)
        for (const [{ r, long, id }, tag] of seen) for (const [view, away, high, turn, sunTurn = 0] of [['near', 1.0 + long * 0.5, 1.1, 60], ['low', 1.0 + long * 0.6, 0.32, 110], ...(tag === 'a' ? [['three', 3 + long * 0.5, 1.6, 60], ['mid', 10, 1.7, 75]] : []), ...(words.includes('top') ? [['top', 0.5 + long * 0.3, 1.8 + long * 0.5, 60]] : []), ...(aim && tag === 'a' ? [['aim', 0.8, 0.75, -1.6, 165], ...(words.includes('hide') ? [['aimhide', 0.8, 0.75, -1.6, 165]] : []), ['aim2', 1.1, 0.35, 40, 120]] : []), ...(words.includes('back') && tag === 'a' ? [['near2', 1.0 + long * 0.5, 1.15, -1.6, 165], ['near3', 1.0 + long * 0.5, 1.15, -1.6, -45], ['three2', 3 + long * 0.5, 1.65, -1.6, 165]] : [])]) {
          lab.sunTurn = sunTurn; face(aside(r, view), away, high, turn, Math.min(0.3, 0.12 * long)); await settle(9000); lab.planet.group.traverse((o) => { if (o.isInstancedMesh) o.layers.set(view.endsWith('hide') ? 9 : 0); }); got.push([`${tag}-${view}${plain ? '-before' : ''}`, picture(await soft(8)), id + ' ' + long.toFixed(2) + (words.includes('roots') ? ' ' + await tufts(r) : '')]);
        }
      }
      return got;
    }, { words, at });
    for (const [tag, url, what] of shots) { save(`${name}-${tag}`, url); said(name + '-' + tag + ' ' + what); }
  }
} finally { await lab.close(); }
if (lab.errors.length) { console.log(lab.errors.slice(0, 4).join('\n')); process.exitCode = 1; }
process.exit();
