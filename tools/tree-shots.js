// One tree at a time, as the game draws it: the most freestanding specimen of
// each species near a place, from arm's length to across a field.
//   node tools/tree-shots.js [--names oak,beech,birch,pine] [--stage tall] [--site meadow|forest|rain]
//     [--views foot,bole,whole,far,felled] [--suns 52,9] [--out dir] [--quality ultra] [--width 1200] [--height 900]
// Prints the shader errors it met and exits 1 when there were any.
import { mkdir } from 'node:fs/promises';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';

const arg = (name, fallback) => { const i = process.argv.indexOf('--' + name); return i < 0 ? fallback : process.argv[i + 1]; };
const names = arg('names', 'oak,beech,birch,pine').split(','), suns = arg('suns', '52,9').split(',').map(Number);
const views = arg('views', 'foot,bole,whole,far').split(','), site = arg('site', 'meadow'), stage = arg('stage', 'tall');
const out = arg('out', 'test-results/tree-shots');
await mkdir(out, { recursive: true });

const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
const page = await browser.newPage({ viewport: { width: Number(arg('width', 1200)), height: Number(arg('height', 900)) } });
const errors = [];
const note = (text) => { if (errors.length < 12 && !errors.includes(text)) { errors.push(text); console.error('ERROR', text); } };
page.on('pageerror', (error) => note(String(error).split('\n')[0].slice(0, 300)));
page.on('console', (m) => {
  if (/validation error|invalid shader|parsing WGSL|compilation failure|error while parsing|leaves:/i.test(m.text())) note(m.text().slice(0, 600));
});
await page.goto(`http://127.0.0.1:${port}/?nohero=1&renderer=webgpu&time=0&freeze=1&quality=${arg('quality', 'ultra')}&fsr=native`);
await page.waitForFunction(() => window.NMS?.booted && NMS.startupGates().systemBuilt && NMS.frame() > 10, null, { timeout: 300000 });
await page.addStyleTag({ content: 'body > *:not(#app){visibility:hidden!important}' });

const settle = async () => {
  await page.waitForTimeout(400);
  await page.waitForFunction(() => NMS.idle(), null, { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(1500);
};
await page.evaluate((site) => {
  NMS.setAdaptiveQualityLocked(true); NMS.setTimeFrozen(true); NMS.shipVisible(false);
  const V = NMS._THREE.Vector3, p = NMS._internals.universe.system.planets[0];
  const PLACES = { meadow: [0.7110618195911113, -0.16472108522397114, 0.6835627643475142], forest: [0.7340454700370445, -0.2613807969558525, 0.6267833173440545] };
  let dir = PLACES[site] && new V(...PLACES[site]);
  if (!dir) {
    let best = -1;
    for (let k = 0; k < 6000; k++) {
      const y = ((k * 0.6180339887) % 1 * 2 - 1) * 0.3, a = k * 2.399963, r = Math.sqrt(1 - y * y), d = new V(Math.cos(a) * r, y, Math.sin(a) * r);
      const h = p.height(d, 512);
      if (h < p.seaLevel + 8) continue;
      const moist = p.landMoisture(d), rain = p.rainforestAt(d, h, moist);
      if (rain < 0.8) continue;
      // the edge of the wood, where a whole tree can be seen
      const score = rain - Math.abs(p.woodlandCover(d, p.landT(h), moist, 512) - 0.5);
      if (score > best) { best = score; dir = d; }
    }
  }
  window.TREES = { V, p, dir, go: (d, metres, forward, pitch) => NMS.teleport(0, (Math.max(p.height(d, p.fullMaxFreq), p.seaLevel) + metres) / p.R, { dir: d.toArray(), horizon: true, pitch, forward: forward.toArray() }) };
  TREES.go(dir, 2, new V(0, 0, -1), 0);
}, site);
await settle();
const found = await page.evaluate(async ({ names, stage }) => {
  const { SurfaceCells } = await import('/src/vegetation/surface-cells.js');
  const { V, p, dir } = TREES, field = new SurfaceCells(true, 520);
  const eye = dir.clone().multiplyScalar(p.R + p.height(dir, p.fullMaxFreq));
  for (let i = 0; i < 6000 && (!field.cells.length || field.job); i++) { field.update(p, eye, 12, true); if (i % 20 === 19) await new Promise((r) => setTimeout(r, 0)); }
  // the ground between the trees matters as well: take the lushest of the free ones
  const lush = (tree) => { const d = tree.root.clone().normalize(), h = p.height(d, 512); return p.woodlandCover(d, p.landT(h), p.landMoisture(d), 512); };
  const all = TREES.all = field.nearby(eye, 480, 1, 1), entries = p.flora.trees.entries;
  for (const tree of all) { tree.name = entries[tree.species].name; tree.stage = entries[tree.species].stage; tree.tall = entries[tree.species].height * tree.height; }
  TREES.pick = {};
  for (const name of names) {
    let best = null;
    for (const tree of all) {
      if (tree.name !== name || tree.stage !== stage) continue;
      let clear = 24;
      for (const other of all) if (other !== tree && (other.stage !== 'young' || other.tall > 5)) clear = Math.min(clear, other.root.distanceTo(tree.root));
      const score = clear + 20 * lush(tree);
      if (!best || score > best.score) best = Object.assign(tree, { clear, score });
    }
    if (best) TREES.pick[name] = best;
  }
  return Object.entries(TREES.pick).map(([name, t]) => `${name} ${t.tall.toFixed(1)} m, nearest neighbour ${t.clear.toFixed(1)} m`).concat(`${all.length} trees`);
}, { names, stage });
console.log(found.join('\n'));

// distance from the trunk and the height looked at, in metres, for a tree `h` tall
const VIEWS = {
  foot: () => [3, 0.7], bole: () => [10, 4], fork: (h) => [7, h * 0.4], under: (h) => [2.2, h * 0.7],
  whole: (h) => [h * 1.5, h * 0.46], field: (h) => [40, h * 0.45], far: (h) => [150, h * 0.4],
  felled: () => [9, 1.2], // by the ship that came down beside it
};
for (const name of names) for (const sun of suns) for (const view of views) {
  const tall = await page.evaluate((name) => TREES.pick[name]?.tall, name);
  const ok = tall && await page.evaluate(({ name, sun, away, aim, felled }) => {
    const { V, p, all, pick, go } = TREES, tree = pick[name], up = tree.root.clone().normalize();
    // The camera goes there by itself: a ship set down would fell the tree.
    if (felled) NMS.landAt(0, up.toArray());
    go(up, 30, new V(0, 1, 0), 0);
    NMS.setLocalSunAltitude(0, sun);
    const east = new V(0, 1, 0).cross(up).normalize(), north = new V().crossVectors(up, east);
    const sunward = p.sunDirLocal.clone().projectOnPlane(up).normalize();
    let best = null;
    for (let k = 0; k < 48; k++) {
      const a = k * Math.PI / 24, out = east.clone().multiplyScalar(Math.cos(a)).addScaledVector(north, Math.sin(a));
      let clear = 9;
      for (const other of all) {
        if (other === tree) continue;
        const v = other.root.clone().sub(tree.root), along = Math.min(away + 2, Math.max(0, v.dot(out)));
        clear = Math.min(clear, v.addScaledVector(out, -along).length() - (other.stage === 'young' ? 0 : 2));
      }
      // lit from the side and a little from the front
      const score = clear - 5 * Math.abs(sunward.dot(out) - 0.45);
      if (!best || score > best.score) best = { score, out };
    }
    const eye = tree.root.clone().addScaledVector(best.out, away).normalize(), height = 1.7;
    const lift = tree.root.dot(eye) - (p.R + Math.max(p.height(eye, p.fullMaxFreq), p.seaLevel) + height) + aim;
    go(eye, height, best.out.clone().negate(), Math.atan2(lift, away));
    NMS.shipVisible(false);
    return true;
  }, { name, sun, away: VIEWS[view](tall)[0], aim: VIEWS[view](tall)[1], felled: view === 'felled' });
  if (!ok) { console.log('no', name); break; }
  await settle();
  await page.screenshot({ path: `${out}/${name}-${view}-${sun}.png` });
  console.log('ok', name, view, sun, await page.evaluate(() => NMS.idle()));
}
console.log(errors.length ? `${errors.length} errors` : 'no shader errors');
await browser.close();
server.close();
process.exit(errors.length ? 1 : 0);
