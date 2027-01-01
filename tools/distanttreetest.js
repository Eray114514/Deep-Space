// The trees and the scrub that the GPU sows out to the horizon must be the very
// plants that the processor sets when somebody comes near: the same places, kinds
// and ages.
//   node tools/distanttreetest.js [--time] [--detail] [--world MW-0903:planet-0]
// Compares them page by page on the home world or the one named, in a page with no game in it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';
import { canonicalHomeBody } from './canonical-planet-fixture.js';
import { GalaxyCatalog } from '../src/galaxy-layout.js';
import { generateSystemSpec } from '../src/astronomy.js';
import { ACTIVE_GALAXY_ID, applySystemBodyTuning, getGalaxyConfig, resolveBodyTuning } from '../src/world-config.js';

const named = process.argv[process.argv.indexOf('--world') + 1 || Infinity];
function bodyOf(name) {
  const [systemId, bodyId] = name.split(':'), galaxyId = ACTIVE_GALAXY_ID, { seed } = getGalaxyConfig(galaxyId), star = new GalaxyCatalog(seed).getSystem(systemId), tuningOf = (id) => resolveBodyTuning({ galaxyId, seed, systemId: star.id, bodyId: id });
  return { spec: applySystemBodyTuning(generateSystemSpec(seed, star), tuningOf).bodies.find((b) => b.bodyId === bodyId), tuning: tuningOf(bodyId) };
}
const { spec, tuning } = named ? bodyOf(named) : canonicalHomeBody(), timed = process.argv.includes('--time'), detail = process.argv.includes('--detail');
const { server, port } = await startServer(0), browser = await launchWebGPUHardwareBrowser(), page = await browser.newPage(), errors = [];
page.on('console', (m) => { const text = m.text(); if (/^(distant|land under|ground|GPU)/.test(text)) errors.push(text.slice(0, 600)); console.log('  ' + text.slice(0, 900)); });
page.on('pageerror', (e) => { errors.push(String(e.stack || e).slice(0, 900)); console.log(errors.at(-1)); });
const imports = readFileSync('index.html', 'utf8').match(/<script type="importmap">[\s\S]*?<\/script>/)[0];
await page.route('**/__lab', (r) => r.fulfill({ contentType: 'text/html', body: `<!doctype html>${imports}<body></body>` }));
await page.goto(`http://127.0.0.1:${port}/__lab`);
const results = await page.evaluate(async ({ spec, tuning, timed, detail, home }) => {
  const THREE = await import('three'), { Planet } = await import('/src/planet.js'), { GroundPages } = await import('/src/webgpu/world/ground-pages.js');
  const { BATCH } = await import('/src/webgpu/world/ground-pages.js'), { DistantTrees } = await import('/src/webgpu/world/distant-trees.js'), { HOLD } = await import('/src/webgpu/world/distant-trees-wgsl.js'), { WORDS } = await import('/src/webgpu/world/distant-plants-wgsl.js');
  const { DistantScrub } = await import('/src/webgpu/world/distant-scrub.js'), { SCRUB_CELL, SCRUB_DENSITY, SCRUB_KINDS, SCRUB_LANES, scrubKindOf } = await import('/src/vegetation/scrub-country.js');
  const { CELL_FLOATS, contactSamples, cellPoint, describe, groveBit, plantSeed, randomLane } = await import('/src/vegetation/cell-sampling.js');
  const { overTrees } = await import('/src/vegetation/tree-line.js');
  const { treeAge, treeKind, treeStage } = await import('/src/vegetation/tree-lanes.js'), { KINDS, RAIN_KIND, WOOD_KINDS } = await import('/src/vegetation/tree-country.js'), { coverIn, statureIn } = await import('/src/vegetation/stand-age.js');
  const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }), stamps = timed && adapter.features.has('timestamp-query');
  const device = await adapter.requestDevice({ requiredFeatures: stamps ? ['timestamp-query'] : [] }); device.addEventListener('uncapturederror', (e) => console.log('GPU error ' + e.error.message));
  const planet = new Planet({ ...spec, tuning, posUniv: new THREE.Vector3(), deferRoots: true });
  // (every kind that a temperate world can have, without growing them)
  planet.flora = { trees: { rain: true, kinds: KINDS.map((name, k) => (k < WOOD_KINDS || k >= RAIN_KIND ? { name, rain: k >= RAIN_KIND } : undefined)) } };
  const ground = new GroundPages(planet); ground.attach(device); await ground.atlas.ready;
  const density = 1, trees = new DistantTrees(planet, { density }), scrub = new DistantScrub(planet, { density: SCRUB_DENSITY }); for (let i = 0; i < 2400 && !(trees.open(ground) && scrub.open(ground)); i++) await new Promise((r) => setTimeout(r, 25));
  if (!trees.device || !scrub.device) throw Error('the passes did not compile');
  const sites = { meadow: [0.7110618, -0.1647211, 0.6835628], forest: [0.7340455, -0.2613808, 0.6267833], north: [0.642321, 0.336336, 0.688696], river: [0.123912, 0.646946, 0.752401], bend: [0.772027, -0.12915, 0.62233] };
  // and a place in the rain, one in the high woods and one on a coast
  if (!home) for (const name in sites) delete sites[name];
  const V = THREE.Vector3, d = new V(), seek = (name, want, most = 0.8) => { for (let k = 0; k < 40000; k++) { const y = ((k * 0.6180339887) % 1 * 2 - 1) * most, a = k * 2.399963, r = Math.sqrt(1 - y * y); d.set(Math.cos(a) * r, y, Math.sin(a) * r); const h = planet.height(d, 512); if (h > planet.seaLevel + 3 && want(h, planet.landMoisture(d), d)) { sites[name] = d.toArray(); return; } } };
  seek('rain', (h, m, at) => planet.rainforestAt(at, h, m) > 0.9 && planet.woodlandCover(at, planet.landT(h), m, 512) > 0.6);
  seek('mixed', (h, m, at) => { const k = planet.rainforestAt(at, h, m); return k > 0.35 && k < 0.65 && planet.woodlandCover(at, planet.landT(h), m, 512) > 0.6; });
  seek('high', (h, m, at) => h > 1500 && planet.woodlandCover(at, planet.landT(h), m, 512) > 0.5);
  if (!home) seek('meadow', (h, m, at) => h > planet.seaLevel + 60 && planet.woodlandCover(at, planet.landT(h), m, 512) > 0.4, 1);
  seek('coast', (h, m, at) => h < planet.seaLevel + 12 && planet.woodlandCover(at, planet.landT(h), m, 512) > 0.5);
  // the last trees under a summit, in the snow, and the belt of them round the pole
  seek('snowy', (h, m, at) => planet.snowWeightAt(at, h) > 0.8 && planet.woodlandCover(at, planet.landT(h), m, 512) > 0.45, 1);
  seek('stunted', (h, m, at) => { const over = overTrees(planet, at, h, m); return over > -0.7 && over < -0.3 && planet.woodlandCover(at, planet.landT(h), m, 512) > 0.2; }, 1);
  const read = async (buffer, offset, size) => { const b = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST }), e = device.createCommandEncoder(); e.copyBufferToBuffer(buffer, offset, b, 0, size); device.queue.submit([e.finish()]); await b.mapAsync(GPUMapMode.READ); const out = b.getMappedRange().slice(0); b.destroy(); return out; };
  const out = [], shrubs = [];
  // the scrub, on open ground of every sort: the same shrubs, on the same ground
  seek('dune', (h, m, at) => h > planet.seaLevel + 4 && h < planet.seaLevel + 9 && planet.groundAt(at).steep < 0.08 && planet.woodlandCover(at, planet.landT(h), m, 512) < 0.1);
  seek('heath', (h, m, at) => h > 0.62 * planet.snowLineAt(Math.abs(at.y)) && h < 0.75 * planet.snowLineAt(Math.abs(at.y)) && planet.groundAt(at).steep < 0.2);
  seek('dry', (h, m, at) => m < -0.25 && m > -0.42 && planet.groundAt(at).steep < 0.2); seek('desert', (h, m, at) => m < -0.8 && planet.groundAt(at).steep < 0.2);
  for (const [name, at] of Object.entries(sites)) {
    const dir = new V(...at).normalize(), eye = dir.clone().multiplyScalar(planet.R + planet.height(dir, planet.fullMaxFreq) + 2);
    scrub.look(eye); const page = scrub.wanted.sort((a, b) => a.nearest - b.nearest)[0], slot = scrub.claim(true); if (slot.page) slot.page.whole = null; slot.page = page; slot.used = scrub.stamp; slot.turn++; page.whole = slot;
    scrub.sow([slot]); for (let i = 0; i < 200 && !slot.ready; i++) await new Promise((r) => setTimeout(r, 10));
    const count = slot.parts.at(-1), raw = await read(scrub.pool, slot.start * WORDS * 4, scrub.recipe.hold * WORDS * 4), U = new Uint32Array(raw), F = new Float32Array(raw), sown = new Map(), middle = new V(page.ux, page.uy, page.uz).multiplyScalar(planet.R);
    for (let i = 0; i < count; i++) { const o = i * WORDS; sown.set(U[o + 3], Object.assign(new V(F[o], F[o + 1], F[o + 2]).add(middle), { kind: Math.floor((U[o + 4] & 127) / scrub.recipe.parts) })); }
    const I = new Int32Array(scrub.scratch), [x0, y0, w, h] = I.subarray(8, 12), field = { wood: false, shrub: true, size: SCRUB_CELL, stride: SCRUB_LANES, heights: new Map() }; let planted = 0, same = 0, alike = 0, apart = 0, worst = 0; const kinds = SCRUB_KINDS.map(() => 0);
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
      const cell = describe(planet, { face: page.face, x, y, n: scrub.lattice }, field); if (!cell) continue;
      const settle = contactSamples(planet, cell, false, SCRUB_LANES, true, SCRUB_DENSITY);
      for (let lane = 0; lane < SCRUB_LANES ** 2; lane++) {
        if (settle[lane] < -48) continue; planted++; const seed = plantSeed(cell.seed, lane, 2), s = (lane % SCRUB_LANES + randomLane(seed, 1)) / SCRUB_LANES, t = (Math.floor(lane / SCRUB_LANES) + randomLane(seed, 2)) / SCRUB_LANES;
        const root = cellPoint(cell, s, t).clone().addScaledVector(new V().fromArray(cell.data, 16), settle[lane]), other = sown.get(seed), kind = scrubKindOf(settle[lane]); kinds[kind]++; if (!other) continue; same++; if (other.kind === kind) alike++; const gap = root.distanceTo(other); apart += gap; worst = Math.max(worst, gap);
      }
    }
    shrubs.push({ site: name, kinds: Object.fromEntries(SCRUB_KINDS.map((k, i) => [k, kinds[i]]).filter(([, n]) => n)), alike, planted, sown: count, same, extra: count - same, apart: apart / Math.max(1, same), worst });
  }
  for (const [name, at] of Object.entries(sites)) {
    const dir = new V(...at).normalize(), eye = dir.clone().multiplyScalar(planet.R + planet.height(dir, planet.fullMaxFreq) + 2);
    trees.look(eye); const near = trees.wanted.sort((a, b) => a.nearest - b.nearest).slice(0, 2), slots = near.map((page) => { const s = trees.claim(true); if (s.page) s.page.whole = null; s.page = page; s.used = trees.stamp; s.turn++; page.whole = s; return s; });
    trees.sow(slots); for (let i = 0; i < 200 && slots.some((s) => !s.ready); i++) await new Promise((r) => setTimeout(r, 10));
    for (const slot of slots) {
      const count = slot.parts.at(-1), raw = await read(trees.pool, slot.start * WORDS * 4, HOLD * WORDS * 4), U = new Uint32Array(raw), F = new Float32Array(raw), sown = new Map(), { page } = slot;
      const middle = new V(page.ux, page.uy, page.uz).multiplyScalar(planet.R);
      for (let i = 0; i < count; i++) { const o = i * WORDS, what = U[o + 4]; sown.set(U[o + 3], { root: new V(F[o], F[o + 1], F[o + 2]).add(middle), kind: (what & 255) >> 2, stage: what >> 8 & 3, crowd: (what >>> 16 & 255) / 255, stand: statureIn(2 * (what >>> 24)) }); }
      const I = new Int32Array(trees.scratch), k = slots.indexOf(slot) * trees.scratch.byteLength / 4 / BATCH, [x0, y0, w, h] = [I[k + 8], I[k + 9], I[k + 10], I[k + 11]], field = { wood: true, shrub: false, size: 96, stride: 7, heights: new Map() };
      let planted = 0, same = 0, kinds = 0, ages = 0, stands = 0, apart = 0, worst = 0, high = 0, crowds = 0; const lost = { density: 0, water: 0 }, seen = new Set(), sorts = {};
      for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
        const cell = describe(planet, { face: page.face, x, y, n: trees.lattice }, field); if (!cell) continue;
        const bits = new Uint32Array(cell.data.buffer, cell.data.byteOffset, CELL_FLOATS), settle = contactSamples(planet, cell, true, 7, false, undefined, density);
        for (let lane = 0; lane < 49; lane++) {
          const seed = plantSeed(cell.seed, lane, 1), grove = groveBit(bits, 0, lane); if (randomLane(seed, 0) >= Math.fround(cell.data[grove ? 15 : 20] * density) || settle[lane] < -48) continue;
          planted++; seen.add(seed); const s = (lane % 7 + randomLane(seed, 1)) / 7, t = (Math.floor(lane / 7) + randomLane(seed, 2)) / 7, root = cellPoint(cell, s, t).clone(); root.addScaledVector(new V().fromArray(cell.data, 16), settle[lane]);
          const other = sown.get(seed); if (!other) { lost.density++; continue; }
          same++; const gap = root.distanceTo(other.root); apart += gap; worst = Math.max(worst, gap); high = Math.max(high, Math.abs(root.length() - other.root.length()));
          const kind = treeKind(cell.data, 0, cell.seed, lane, 7, grove, seed), age = treeAge(kind, cell.seed, lane, 7, seed); sorts[KINDS[kind]] = (sorts[KINDS[kind]] || 0) + 1;
          if (kind === other.kind) kinds++; if (treeStage(age, grove ? coverIn(cell.data[19]) : 0) === other.stage) ages++; if (!grove || Math.abs(statureIn(cell.data[19]) - other.stand) < 0.05) stands++; crowds = Math.max(crowds, Math.abs((grove ? coverIn(cell.data[19]) : 0) - other.crowd));
        }
      }
      let extra = 0; for (const seed of sown.keys()) if (!seen.has(seed)) extra++;
      out.push({ site: name, planted, sown: count, same, extra, kinds, ages, stands, apart: apart / Math.max(1, same), worst, crowds, sorts });
    }
  }
  if (stamps) {
    const set = device.createQuerySet({ type: 'timestamp', count: 2 }), res = device.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }), begin = GPUCommandEncoder.prototype.beginComputePass;
    GPUCommandEncoder.prototype.beginComputePass = function (o) { return begin.call(this, { ...o, timestampWrites: { querySet: set, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } }); };
    for (const name of ['forest', 'river', 'high', 'rain']) {
      const dir = new V(...sites[name]).normalize(); trees.look(dir.multiplyScalar(planet.R + 100)); const list = trees.wanted.sort((a, b) => a.nearest - b.nearest).slice(0, 16), ms = { land: [], all: [] };
      for (let r = 0; r < 12; r++) {
        const slots = list.map((page) => { const s = trees.claim(true); if (s.page) s.page.whole = null; s.page = page; s.used = trees.stamp; s.turn++; page.whole = s; return s; });
        if (r % 2) trees.sow(slots); else device.queue.submit([ground.survey(list, trees.across, () => {}).finish()]);
        const e = device.createCommandEncoder(); e.resolveQuerySet(set, 0, 2, res, 0); device.queue.submit([e.finish()]); const t = new BigUint64Array(await read(res, 0, 16)); if (r > 3) ms[r % 2 ? 'all' : 'land'].push(Number(t[1] - t[0]) / 1e6 / list.length);
      }
      console.log(`time ${name}: the ground ${Math.min(...ms.land).toFixed(3)} ms a page, with its trees ${Math.min(...ms.all).toFixed(3)} ms`);
    }
    GPUCommandEncoder.prototype.beginComputePass = begin;
  }
  return { out, shrubs };
}, { spec, tuning, timed, detail, home: !named });
let planted = 0, same = 0, union = 0, ages = 0, stands = 0, kinds = 0, scrubPlanted = 0, scrubSame = 0, scrubAll = 0, scrubAlike = 0;
for (const r of results.shrubs) {
  scrubPlanted += r.planted; scrubSame += r.same; scrubAlike += r.alike; scrubAll += r.planted + r.extra;
  console.log(`scrub ${r.site.padEnd(7)} planted ${String(r.planted).padStart(4)}, sown ${String(r.sown).padStart(4)}, the same ${(100 * r.same / Math.max(1, r.planted + r.extra)).toFixed(1)}% (missing ${r.planted - r.same}, extra ${r.extra}), of one kind ${(100 * r.alike / Math.max(1, r.same)).toFixed(1)}%; ${r.apart.toFixed(2)} m apart, at worst ${r.worst.toFixed(1)}; ${Object.entries(r.kinds).map(([k, n]) => k + ' ' + n).join(', ')}`);
}
console.log(`all the scrub together ${(100 * scrubSame / Math.max(1, scrubAll)).toFixed(1)}% of ${scrubAll}`);
for (const r of results.out) {
  planted += r.planted; same += r.same; union += r.planted + r.extra;
  console.log(`${r.site.padEnd(7)} planted ${String(r.planted).padStart(4)}, sown ${String(r.sown).padStart(4)}, the same ${(100 * r.same / Math.max(1, r.planted + r.extra)).toFixed(1)}% (missing ${r.planted - r.same}, extra ${r.extra}); kind ${(100 * r.kinds / Math.max(1, r.same)).toFixed(1)}%, age ${(100 * r.ages / Math.max(1, r.same)).toFixed(1)}%, stand ${(100 * r.stands / Math.max(1, r.same)).toFixed(1)}%; ${r.apart.toFixed(2)} m apart, at worst ${r.worst.toFixed(1)}${detail ? '; ' + Object.entries(r.sorts).sort((a, b) => b[1] - a[1]).map(([k, n]) => k + ' ' + n).join(', ') : ''}`);
  kinds += r.kinds; ages += r.ages; stands += r.stands;
}
console.log(`all together ${(100 * same / Math.max(1, union)).toFixed(1)}% of ${union}`);
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 5000))]); server.close();
assert.equal(errors.length, 0, errors.join('\n'));
assert.ok(planted > (named ? 500 : 2000), 'woods to compare: ' + planted);
assert.ok(same > 0.97 * union, 'the same trees'); assert.ok(kinds > 0.97 * same, 'of the same kinds: ' + kinds / same); assert.ok(ages > 0.97 * same, 'as old: ' + ages / same); assert.ok(stands > 0.97 * same, 'in stands as old: ' + stands / same); assert.ok(scrubPlanted > (named ? 500 : 2000) && scrubSame > 0.93 * scrubAll, 'the same scrub');
assert.ok(scrubAlike > 0.97 * scrubSame, 'of the same kinds: ' + scrubAlike / scrubSame);
process.exit(0);
