// The stones as the card draws them, in a page with no game in it: the walker's
// own and the far ones (src/rock-field.js, src/rock-distance.js) through the
// real worker, meshes and shader, on ground made of nothing but the height field.
//   node tools/rockswitchtest.js [--out dir] [--worlds home,barren,ice] [--heights 1.7,40] [--cuts] [--time] [--row]
// A view is drawn as the game draws it and again with every stone in its finest
// mesh and none handed over. Where the two differ, one would see it happen.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { openLab, PLACES } from './rocklab.js';

const { values: args } = parseArgs({ options: { out: { type: 'string' }, worlds: { type: 'string', default: 'home,barren' }, cuts: { type: 'boolean' }, time: { type: 'boolean' }, row: { type: 'boolean' }, heights: { type: 'string', default: '1.7,40,220' } } });
const { page, errors, close } = await openLab();

const save = (name, url) => { if (args.out) { mkdirSync(args.out, { recursive: true }); writeFileSync(`${args.out}/${name}.png`, Buffer.from(url.split(',')[1], 'base64')); } };
for (const name of args.worlds.split(',')) for (const height of args.heights.split(',').map(Number)) {
  const pitch = height < 10 ? -4 : height < 100 ? -14 : -18;
  const state = await page.evaluate(([place, h]) => open(place, h), [PLACES[name], height]);
  console.log(`${name} from ${height} m: ${JSON.stringify(state)}`);
  assert.ok(state.beyond, 'no far stones');
  const views = await page.evaluate(async (pitch) => {
    look(pitch); const { rocks, rockCountry, T } = lab, own = await draw(), lists = rocks.meshes.map((m) => m.visible), hand = rockCountry.uHand.value.clone(), blocks = rockCountry.uHandBlocks.value;
    // the same view with every stone a far one, in the finest mesh and in the simplest
    for (const m of rocks.meshes) m.visible = false; rockCountry.uHand.value.set(0, 0, 0, 0); rockCountry.uHandBlocks.value = 0;
    const simple = await draw(), kept = [];
    for (const bank of rocks.far.banks) if (bank.mesh) { const fine = new T.InstancedMesh(bank.asset.geometries[0], bank.asset.material, 1); fine.instanceMatrix = bank.mesh.instanceMatrix; fine.instanceColor = bank.mesh.instanceColor; fine.count = bank.mesh.count; fine.frustumCulled = false; fine.receiveShadow = true; fine.userData.vegetationKind = 'stone'; fine.position.copy(bank.mesh.position); bank.mesh.visible = false; bank.mesh.parent.add(fine); kept.push([bank, fine]); }
    const fine = await draw(); for (const [bank, mesh] of kept) { mesh.parent.remove(mesh); bank.mesh.visible = true; }
    // none at all: where the stones are
    for (const bank of rocks.far.banks) if (bank.mesh) bank.mesh.visible = false; const none = await draw(); for (const bank of rocks.far.banks) if (bank.mesh) bank.mesh.visible = true;
    rocks.meshes.forEach((m, i) => { m.visible = lists[i]; }); rockCountry.uHand.value.copy(hand); rockCountry.uHandBlocks.value = blocks;
    // and with the far ones counted from an origin a long flight away
    rocks.far.rebase(lab.eye.clone().addScaledVector(lab.east, 9000)); rocks.update(lab.planet, lab.eye, lab.height); const moved = await draw();
    // and with only the walker's own, as it was
    for (const bank of rocks.far.banks) if (bank.mesh) bank.mesh.visible = false; const near = await draw(); for (const bank of rocks.far.banks) if (bank.mesh) bank.mesh.visible = true;
    return { own: picture(own), fine: picture(fine), near: picture(near), difference: picture(own, fine), stones: apart(fine, none), toFine: apart(own, fine), toSimple: apart(own, simple), nearOnly: apart(near, fine), moved: apart(own, moved), broken: [own, simple, fine, near].map(broken) };
  }, pitch);
  for (const key of ['own', 'fine', 'near', 'difference']) save(`${name}-${height}-${key}`, views[key]);
  const show = ({ mean, many, worst }) => `${many} pixels (mean ${mean.toFixed(3)}, worst ${worst.toFixed(0)})`;
  console.log(`   the stones make up ${show(views.stones)}; from the finest: ${show(views.toFine)}; without the far ones: ${show(views.nearOnly)}`);
  assert.deepEqual(views.broken, [0, 0, 0, 0], 'there are pixels with no number in them');
  assert.ok(views.moved.many < 40 && views.moved.mean < 0.01, `it is another picture when the far stones are counted from elsewhere: ${show(views.moved)}`);
  if (args.row) for (const [id, shot] of await page.evaluate(() => row())) save(`row-${id}`, shot);
  if (args.time) {
    const spent = await page.evaluate(async () => { const { rocks } = lab, far = rocks.far.banks.filter((b) => b.mesh).map((b) => b.mesh), all = await cost(); for (const m of far) m.visible = false; const near = await cost(), lists = rocks.meshes.map((m) => m.visible); for (const m of rocks.meshes) m.visible = false; const none = await cost(); rocks.meshes.forEach((m, i) => { m.visible = lists[i]; }); for (const m of far) m.visible = true; const drawn = [];
      for (const m of far) m.sampleVegetation = true; await draw(); await new Promise((r) => setTimeout(r, 300)); for (const m of far) if (m.vegetationDrawn) drawn.push([m.name, m.vegetationDrawn, (m.geometry.index?.count ?? 0) / 3]); return { all, near, none, drawn, triangles: drawn.reduce((n, d) => n + d[1] * d[2], 0) }; });
    for (const key of ['all', 'near', 'none']) console.log(`   ${key.padEnd(5)} ${Object.entries(spent[key]).map(([n, v]) => `${n} ${v.toFixed(2)}`).join(', ')} ms`); console.log(`   kept by the cull: ${spent.drawn.map((d) => d.join(' ')).join(', ')}; ${(spent.triangles / 1e6).toFixed(2)} million triangles`);
  }
  if (args.cuts && height < 2) for (const r of await page.evaluate(() => cuts())) console.log(`   ${r.id.padEnd(24)} ${r.role.padEnd(8)} ${String(r.triangles[r.cut]).padStart(6)} to ${String(r.triangles[r.cut + 1]).padStart(5)} triangles at ${String(r.ratio).padStart(3)} times its size, ${r.area.toFixed(0).padStart(6)} pixels: ${(100 * r.edge).toFixed(1).padStart(5)}% of its outline changes, ${r.brighter.toFixed(1).padStart(5)} levels brighter, ${r.apart.toFixed(1)} apart`);
  await page.evaluate(() => { lab.rocks.clear(); lab.scene.clear(); lab.ground.geometry.dispose(); });
}
await close();
assert.equal(errors.length, 0, errors.join('\n'));
console.log('PASS');
process.exit(0);
