// What a photograph is of, what it is worth and where it is written down. No browser: node tools/surveytest.js
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { canonicalHomeBody } from './canonical-planet-fixture.js';
import { Planet } from '../src/planet.js';
import { fallsNear } from '../src/atlas/notable.js';
import { SUBJECTS, inOrder } from '../src/survey/subjects.js';
import { fills, progress, sheetOf } from '../src/survey/sheet.js';
import { Survey } from '../src/survey/record.js';
import { lookNow, look } from '../src/survey/look.js';
import zh from '../src/i18n/zh-CN.js';
import en from '../src/i18n/en.js';

const store = () => { const kept = new Map(); return { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, v) }; };
const unit = (x, y, z) => { const k = 1 / Math.hypot(x, y, z); return { x: x * k, y: y * k, z: z * k }; }, names = (seen) => seen.map(({ kind }) => kind);

// ---- everything that can be photographed has a name, in both languages
for (const language of [zh, en]) {
  for (const [kind, { place }] of Object.entries(SUBJECTS)) assert.ok(language.messages[(place ? 'place.' : 'subject.') + kind], `${language.code}: ${kind} has no name`);
  for (const line of ['lowsun', 'falling']) assert.ok(language.messages['subject.' + line]);
}

// ---- the page of a world asks for nothing that is not there, and not everything has to be found
{
  const home = sheetOf({ kinds: ['falls', 'flowers', 'marsh', 'peak', 'cliff', 'meadow', 'slope'], air: true, wet: true, alive: true, moons: 1 });
  assert.equal(new Set(home.map(({ line }) => line)).size, home.length, 'no line twice');
  assert.ok(home.filter(({ stated }) => stated).length === 5 && home.length >= 8);
  const rock = sheetOf({ kinds: ['basin'] }), lines = rock.map(({ line }) => line);
  assert.ok(!lines.includes('falling') && !lines.includes('birds') && !lines.includes('moon') && !lines.includes('rings'), 'no rain, birds, moon or rings where there are none');
  assert.ok(progress(rock, new Set()).need <= rock.length && rock.length >= 4, 'even a bare rock can be finished');
  const giant = sheetOf({ giant: true, rings: true, moons: 3 }); assert.ok(giant.some(({ line }) => line === 'rings') && giant.every(({ line }) => !SUBJECTS[line]?.place));
  assert.ok(home.length <= 10 && home.filter(({ stated, line }) => !stated && !SUBJECTS[line]?.place).length >= 2, 'a page can be filled in a visit or two, and is not of places alone');
  const grove = sheetOf({ kinds: ['meadow', 'river'], air: true, wet: true, alive: true, moons: 1 });
  assert.equal(progress(grove, new Set(['sunset', 'geese'])).got, 2, 'geese are birds, and a sunset is a low sun');
  for (const sheet of [home, rock, giant]) for (const { line } of sheet) assert.ok(fills(line).every((kind) => SUBJECTS[kind]), line);
}

// ---- what a picture brings: the first most, another place or another sky less, the same again nothing
{
  const disk = store(), survey = new Survey(disk), key = 'MW/planet-1', sheet = sheetOf({ kinds: ['falls', 'peak'], air: true, wet: true, moons: 1 });
  const falls = { kind: 'falls', figure: 60, dir: unit(1, 0, 0) }, other = { kind: 'falls', figure: 30, dir: unit(0, 1, 0) };
  assert.equal(survey.weigh(key, [falls]).gain, 20); assert.equal(survey.standing, 0, 'to look costs and brings nothing');
  const first = survey.enter(key, [falls], sheet); assert.equal(first.gain, 20); assert.deepEqual(first.filled, ['falls']); assert.ok(first.items[0].fresh && first.items[0].first);
  assert.equal(survey.enter(key, [{ ...falls, dir: unit(1, .01, 0) }], sheet).gain, 0, 'the same falls from a few steps on');
  assert.equal(survey.enter(key, [other], sheet).gain, 10, 'other falls');
  const dusk = survey.enter(key, [falls, { kind: 'sunset' }], sheet); assert.ok(dusk.gain > 10 && dusk.filled.includes('lowsun'), 'the first sunset, over known falls');
  assert.equal(survey.enter(key, [other, { kind: 'sunset' }], sheet).gain, 5, 'known falls under a sky they were not seen under');
  assert.equal(survey.enter(key, [other, { kind: 'sunset' }], sheet).gain, 0);
  assert.equal(survey.enter('MW/planet-2', [{ kind: 'falls', dir: unit(1, 0, 0) }], sheet).gain, 20, 'every world begins anew');
  survey.enter(key, [{ kind: 'whole' }, { kind: 'moon', id: 'a' }], sheet);
  const last = survey.enter(key, [{ kind: 'peak', dir: unit(0, 0, 1) }, { kind: 'rain' }], sheet); assert.ok(last.done || survey.isDone(key), 'the page fills');
  assert.equal(survey.enter(key, [{ kind: 'stars' }], sheet).done, false, 'it is finished only once');
  const again = new Survey(disk); assert.equal(again.standing, survey.standing); assert.ok(again.isDone(key)); assert.equal(again.weigh(key, [falls]).gain, 0, 'it is all still there on another day');
  disk.setItem('deepspace.survey.v1', '{broken'); assert.equal(new Survey(disk).standing, 0);
  assert.doesNotThrow(() => new Survey({ getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); } }).enter(key, [falls], sheet), 'without a disk it goes on in memory');
}

// ---- what is before the lens, on the home world itself
{
  const { spec, tuning } = canonicalHomeBody(), planet = new Planet({ ...spec, tuning, posUniv: new THREE.Vector3(), deferRoots: true }), V = THREE.Vector3, { R } = planet;
  // Stand somewhere (metres over the ground), and look some way (radians up from level).
  const stand = (dir, toward, { over = 1.7, lift = 0, tan = [.6, .4], ...more } = {}) => {
    const up = new V(dir.x, dir.y, dir.z).normalize(), eye = up.clone().multiplyScalar(R + Math.max(planet.height(up, planet.fullMaxFreq), planet.seaLevel ?? -Infinity) + over);
    const level = new V(toward.x, toward.y, toward.z).projectOnPlane(up).normalize(), ahead = level.multiplyScalar(Math.cos(lift)).addScaledVector(up, Math.sin(lift)).normalize(), right = new V().crossVectors(ahead, up).normalize(), above = new V().crossVectors(right, ahead);
    return { field: planet, R, eye, up, right, above, ahead, tan, floor: over, giant: false, air: true, full: planet.fullMaxFreq, sun: unit(up.x + .3, up.y, up.z), ...more };
  };
  const d = unit(.15436, -.62703, .76355), [fall] = fallsNear(planet, d, 1), way = new V(...fall.way), lip = new V(...fall.dir);
  const below = lip.clone().addScaledVector(way, 220 / R), at = lookNow(stand(below, way.clone().negate(), { lift: .05 }));
  assert.ok(names(at).includes('falls'), `the falls are seen from below them, not only ${names(at)}`); assert.ok(at.find(({ kind }) => kind === 'falls').figure > 12);
  assert.ok(!names(lookNow(stand(below, way))).includes('falls'), 'and not with one\'s back to them');
  assert.ok(!names(lookNow(stand(lip.clone().addScaledVector(way, 9000 / R), way.clone().negate()))).includes('falls'), 'nor from miles off');

  // The sky: the sun low, and high; a moon up, down, and behind the lens; night; an eclipse
  const up = new V(below.x, below.y, below.z).normalize(), level = way.clone().projectOnPlane(up).normalize(), sky = (deg, side = level) => { const a = deg * Math.PI / 180; return unit(...side.clone().multiplyScalar(Math.cos(a)).addScaledVector(up, Math.sin(a)).toArray()); };
  // The bow in the spray of the falls: with the sun behind one, and nowhere else
  const spray = (deg, more) => names(lookNow(stand(below, way.clone().negate(), { lift: .05, sun: sky(deg), ...more })));
  assert.ok(spray(35).includes('rainbow'), `a bow stands in the spray: ${spray(35)}`);
  assert.ok(!spray(145).includes('rainbow'), 'not under the sun'); assert.ok(!spray(-10).includes('rainbow'), 'nor by night'); assert.ok(!spray(80).includes('rainbow'), 'nor at noon, when it lies on the ground'); assert.ok(spray(35, { cover: 1 }).includes('rainbow'), 'the picture shows it whatever clouds there are');
  const high = { over: 900, tan: [.6, .4] };       // (over the hills, so that the sky is open)
  const low = lookNow(stand(below, level, { ...high, sun: sky(1), morning: false })); assert.ok(names(low).includes('sunset') && !names(low).includes('sunrise'), String(names(low)));
  assert.ok(names(lookNow(stand(below, level, { ...high, sun: sky(1), morning: true }))).includes('sunrise'));
  assert.ok(!names(lookNow(stand(below, level, { ...high, sun: sky(40) }))).includes('sunset'), 'the sun of the forenoon is no sunset');
  assert.ok(!names(lookNow(stand(below, level.clone().negate(), { ...high, sun: sky(1) }))).includes('sunset'), 'the sun is behind');
  const moon = (deg, more = {}) => ({ kind: 'moon', id: 'm', dir: sky(deg), size: .008, lit: .7, ...more }), with_ = (...bodies) => names(lookNow(stand(below, level, { ...high, sun: sky(60), bodies })));
  assert.ok(with_(moon(12)).includes('moon')); assert.ok(!with_(moon(-12)).includes('moon'), 'a moon that has set'); assert.ok(!with_(moon(70)).includes('moon'), 'a moon over the picture'); assert.ok(!with_(moon(12, { lit: 0 })).includes('moon'), 'a new moon');
  const two = with_(moon(12), moon(15, { id: 'n' })); assert.ok(two.includes('moons') && !two.includes('moon'));
  assert.ok(!names(lookNow(stand(below, level, { ...high, sun: sky(60), cover: .95, bodies: [moon(12)] }))).includes('moon'), 'a moon over an overcast');
  assert.ok(names(lookNow(stand(below, level, { ...high, sun: sky(-40), lift: .5 }))).includes('stars')); assert.ok(!names(lookNow(stand(below, level, { ...high, sun: sky(40), lift: .5 }))).includes('stars'));
  const dark = lookNow(stand(below, level, { ...high, sun: sky(15), hidden: .62, lift: .2 })).find(({ kind }) => kind === 'eclipse'); assert.equal(dark?.figure, 62);
  assert.ok(names(lookNow(stand(below, level, { falling: 'snow' }))).includes('snow'));

  // The whole of it, from far off, and not its night side
  const far = up.clone().multiplyScalar(R * 4), across = new V().crossVectors(up, level).normalize(), orbit = (sun) => names(lookNow({ field: planet, R, eye: far, up, right: across, above: level, ahead: up.clone().negate(), tan: [.6, .4], floor: R * 3, giant: false, air: true, sun }));
  assert.ok(orbit(sky(70)).includes('whole')); assert.ok(!orbit(sky(-88)).includes('whole')); assert.ok(!orbit(sky(70)).includes('falls'));

  // It is spread over frames: never long at a time (after the first, which warms the ground up)
  const job = look(stand(below, way.clone().negate())); let worst = 0, steps = 0, all = performance.now();
  for (let r = {}; !r.done; steps++) { const t = performance.now(); r = job.next(); worst = Math.max(worst, performance.now() - t); }
  all = performance.now() - all; assert.ok(steps > 20); console.log(`survey: a look takes ${all.toFixed(1)} ms in ${steps} steps, the longest ${worst.toFixed(1)} ms`);
}
assert.deepEqual(inOrder(['stars', 'falls', 'sunset']), ['falls', 'sunset', 'stars']);
console.log('survey tests passed');
