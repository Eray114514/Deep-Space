// The dune grass and the weed of a beach, as the card draws them, in a page
// with no game in it (tools/rocklab.js).
//   node tools/shoretest.js [--out dir] [--places shore,flats] [--heights 1.7,12,60] [--yaw 0] [--sheet all|marram,weed] [--time]
// A view is drawn as the game draws it and again with every mesh of a form
// changed over a little earlier: a change that shows is one the eye would catch.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { openLab, PLACES } from './rocklab.js';

const { values: args } = parseArgs({ options: { out: { type: 'string' }, places: { type: 'string', default: 'shore' }, heights: { type: 'string', default: '1.7,60' }, yaw: { type: 'string', default: '-112' }, pitch: { type: 'string' }, move: { type: 'string', default: '0,0' }, sheet: { type: 'string' }, time: { type: 'boolean' } } });   // (--sheet all, or the names of some forms)
const { page, errors, close } = await openLab();
const save = (name, url) => { if (args.out) { mkdirSync(args.out, { recursive: true }); writeFileSync(`${args.out}/${name}.png`, Buffer.from(url.split(',')[1], 'base64')); } };

for (const name of args.places.split(',')) for (const height of args.heights.split(',').map(Number)) {
  const state = await page.evaluate(([place, h, move]) => open(place, h, move), [PLACES[name], height, args.move.split(',').map(Number)]);
  console.log(`${name} from ${height} m: ${JSON.stringify(state)}`);
  const pitch = args.pitch ? Number(args.pitch) : height < 10 ? -6 : height < 100 ? -16 : -20;
  const seen = await page.evaluate(async ([pitch, yaw]) => {
    look(pitch, yaw); const { rocks, height } = lab, ahead = Math.min(400, Math.max(12, height / Math.tan(Math.max(4, -pitch) * Math.PI / 180))); shade(ahead, ahead * 1.1); const shore = rocks.far.banks.filter((b) => b.id.startsWith('shore:') && b.mesh), all = await draw();
    const counts = Object.fromEntries(shore.map((b) => [b.id, [...b.lanes].filter((v, i) => i % 16 === 15 && v).length]));
    for (const b of shore) for (const m of b.meshes) m.visible = false; const none = await draw();
    const levels = [0, 1, 2].map(() => 0); for (let l = 0; l < 3; l++) { for (const b of shore) b.meshes[l].visible = true; levels[l] = apart(await draw(), none).many; for (const b of shore) b.meshes[l].visible = false; }
    for (const b of shore) for (const m of b.meshes) m.visible = true;
    return { all: picture(await soft()), none: picture(none), shows: apart(all, none), levels, counts, broken: broken(all) };
  }, [pitch, Number(args.yaw)]);
  save(`${name}-${height}`, seen.all); save(`${name}-${height}-bare`, seen.none);
  console.log(`   ${JSON.stringify(seen.counts)}; they change ${seen.shows.many} pixels, by their three meshes ${seen.levels.join(', ')}`);
  assert.equal(errors.length, 0, errors[0]);
  assert.equal(seen.broken, 0, 'there are pixels with no number in them');
  if (args.time) {
    const spent = await page.evaluate(async () => {
      const { rocks, sun } = lab, banks = rocks.far.banks.filter((b) => b.mesh), shore = banks.filter((b) => b.id.startsWith('shore:')), sum = (t) => Object.values(t).reduce((a, b) => a + b, 0), out = {}; sun.castShadow = false;
      const show = (list, on) => { for (const b of list) for (const m of b.meshes) m.visible = on; };
      out.all = await cost(); show(shore, false); out.without = await cost();
      for (const b of shore) { show([b], true); out[b.id] = await cost(); show([b], false); } show(shore, true); out.again = await cost(); sun.castShadow = true;
      return Object.fromEntries(Object.entries(out).map(([k, t]) => [k, [sum(t), t]]));
    });
    for (const [what, [ms, passes]] of Object.entries(spent)) console.log(`   ${what.padEnd(18)} ${ms.toFixed(3)} ms  ${Object.entries(passes).map(([n, v]) => n.replace('wgsl-world:', '') + ' ' + v.toFixed(2)).join(', ')}`);
  }
  const moving = await page.evaluate(() => moving('shoreVertex'));
  assert.ok(moving.many >= 4 && !moving.wrong.length, 'as the game draws it the shader does not compile: ' + (moving.wrong[0] ?? moving.many));
  const taken = {};
  if (args.sheet && height === Number(args.heights.split(',')[0])) for (const [id, shot, ink] of await page.evaluate((only) => sheet(only), args.sheet === 'all' ? '' : args.sheet)) { save(`form-${id.replace(':', '-')}`, shot); taken[id] = ink; console.log(`   ${id.padEnd(24)} takes ${ink.map((v) => v.toFixed(2).padStart(6)).join(' ')} from the light of the sand`); }
  // where one mesh takes over from another nothing may be seen of it
  for (const [id, ink] of Object.entries(taken)) for (const [from, to] of [['27', '28'], ['54.5', '55.5'], ['164', '166']]) if (id.endsWith('-' + from)) {
    const [a, b] = [ink, taken[id.replace(from, to)]].map((v) => v.reduce((x, y) => x + y));
    assert.ok(Math.abs(a / b - 1) < 0.16, `${id}: its cover changes by ${((b / a - 1) * 100).toFixed(0)} % within a metre`);
  }
  await page.evaluate(() => { lab.rocks.clear(); lab.scene.clear(); lab.ground.geometry.dispose(); });
}
await close();
assert.equal(errors.length, 0, errors.join('\n'));
console.log('PASS');
process.exit(0);
