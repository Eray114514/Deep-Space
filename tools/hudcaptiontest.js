// What the lower corners of the HUD say, in flight and on foot, and when: on the
// CPU, over real star systems and real ground.
import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three';
import { generateSystemSpec, orbitalPosition } from '../src/astronomy.js';
import { buildGalaxyCatalog } from '../src/galaxy-layout.js';
import { DriveTeller } from '../src/drive-call.js';
import { DRIVE } from '../src/flight-drive.js';
import { CaptionDirector, captionHtml, captionWidth } from '../src/hud-captions.js';
import { celsius, clock, coursePlace, daylight, distanceText, groundPlace, groundProfile, groundShape, landingPlace,
  systemPlace, timeFigure, voyagePlace, worldKind, worldPlace, skyName } from '../src/hud-readings.js';
import { Planet } from '../src/planet.js';
import { CallTeller, PlaceTeller } from '../src/walk-hud.js';

// Figures.
assert.deepEqual([0, 940, 2883, 49018, 293813, 5.25e6, 3.11e8, 2.4e9, 1.8e11].map(distanceText),
  ['0 m', '940 m', '2.9 km', '49.0 km', '294 km', '5,250 km', '31.1 万 km', '240 万 km', '1.8 亿 km']);
assert.equal(celsius(252.1).value, '−21');
assert.equal(celsius(273).value, '0');
assert.equal(clock(23.999), '23:59');
assert.equal(clock(-.5), '23:30');
assert.deepEqual([timeFigure(12.2).value, timeFigure(150).unit], ['13', '分']);

// The day: equal at the equator, short in winter, endless at the pole.
const east = new Vector3(1, 0, 0), tilted = new Vector3(Math.cos(.4), Math.sin(.4), 0);
assert.deepEqual(daylight(east, east), { rise: 6, set: 18 });
const north = new Vector3(Math.cos(.8), Math.sin(.8), 0), south = north.clone().setY(-north.y);
assert.ok(daylight(north, tilted).set > 19 && daylight(south, tilted).set < 17);
assert.deepEqual(daylight(new Vector3(0, 1, 0), tilted), { rise: 0, set: 24 });

// The director: loud once, quiet afterwards, one voice at a time.
const place = (key, name = key) => ({ key, name, open: { name }, rest: { name } });
const ground = name => ({ key: 'ground', name, mid: { name }, rest: { name } });
const course = { key: 'there', mid: { name: 'there' }, rest: { name: 'there' } };
{
  const d = new CaptionDirector(), say = (dt, readings) => d.update(dt, readings);
  assert.equal(say(.2, { place: place('A') }).left.size, 'open');
  assert.equal(say(8, { place: place('A') }).left.size, 'rest');
  assert.equal(say(.2, { place: place('B') }).left.size, 'open', 'a second world is announced as well');
  assert.equal(say(20, { place: place('A') }).left.size, 'rest', 'back so soon is no news');
  assert.equal(say(700, { place: place('B') }).left.size, 'open', 'after a long time it is');
  const locked = say(.2, { place: place('B'), course });
  assert.deepEqual([locked.left.size, locked.right.size], ['rest', 'mid'], 'a word on the right quietens the left');
  assert.equal(say(8, { place: place('B'), course }).right.size, 'rest');
  const away = say(.2, { place: place('B'), voyage: { key: 'there', flying: true, mid: { name: 'there' } } });
  assert.deepEqual([away.left, away.right.key, away.voyage], [null, 'voyage:there', true]);
  assert.equal(say(.2, { place: place('C') }).left.size, 'open', 'arrival');
  d.introduced();
  assert.equal(say(.2, { place: place('D') }).left.size, 'rest', 'a title has just said it');
}
{
  const d = new CaptionDirector();
  d.update(.2, { place: ground('forest') });
  assert.equal(d.update(9, { place: ground('beach') }).left.name, 'forest', 'a beach crossed in a second is no new country');
  d.update(1, { place: ground('beach') });
  assert.equal(d.update(2, { place: ground('beach') }).left.name, 'beach');
  const pad = { mid: { name: 'pad' } }, at = { place: ground('beach') };
  assert.equal(d.update(.2, { ...at, ground: pad }).right, null, 'a moment over flat ground is not a landing');
  assert.equal(d.update(1.3, { ...at, ground: pad }).right.key, 'ground');
  assert.equal(d.update(.5, at).right.key, 'ground', 'nor a moment away from it the end of one');
  assert.equal(d.update(2, at).right, null);
}

// On foot: the country is said on stepping out and when it is news, and then not at all.
{
  const at = (name, hour = 12, air = 'dry') => ({ key: 'ground:a', name, air, mid: { eyebrow: ['A', 'clear'], name, line: { hour, rise: 6, set: 18 } } });
  const d = new PlaceTeller(), pass = (seconds, place, hold) => { let said = null; for (let s = 0; s < seconds; s += .2) said = d.update(.2, place, hold); return said; };
  // Whether it began to say something new in that time.
  const spoke = (seconds, place) => { const { from } = d; pass(seconds, place); return d.from !== from; };
  d.begin();
  assert.equal(d.update(.2, at('grass')), null, 'not in the first instant');
  assert.equal(pass(3, at('grass')).name, 'grass');
  assert.equal(pass(9, at('grass')), null, 'and then it is gone altogether');
  assert.ok(!spoke(120, at('grass')), 'nothing new, nothing said');
  assert.ok(!spoke(3, at('forest')) && !spoke(20, at('grass')), 'a few trees are not a forest');
  assert.equal(pass(7, at('forest')).name, 'forest');
  assert.ok(!spoke(30, at('shore')), 'not one after the other');
  assert.ok(spoke(40, at('shore')), 'but in its time');
  assert.ok(!spoke(70, at('forest')), 'back where one has just been is no news');
  assert.ok(spoke(20, at('forest', 12, 'rain')), 'it begins to rain');
  pass(120, at('forest', 17.9));
  assert.equal(pass(1, at('forest', 18.1)).eyebrow[1], '日落');
  pass(60, at('forest', 18.1));
  assert.ok(!spoke(20, at('forest', 12)), 'hours jumped over are not a sunrise');
  assert.equal(pass(20, at('sand'), true), null, 'never while something presses');
  assert.equal(pass(1, at('sand')).name, 'sand', 'and as soon as nothing does');
}
// The keys that bring the rover and the ship are always there; the words stay until they have been used.
{
  const kept = [], c = new CallTeller(new Set(), used => kept.push([...used]));
  const rover = { key: 'Y', say: 'rover' }, ship = far => ({ key: 'T', say: 'ship', far });
  c.begin();
  assert.deepEqual(Object.keys(c.update(.2, { rover, ship: null })), ['rover'], 'beside the ship only the rover is to be called');
  assert.ok(c.update(60, { rover, ship: ship(80) }).rover.loud, 'never used: the words stay');
  assert.ok(c.update(1, { rover: { say: 'coming', coming: true }, ship: ship(80) }).rover.loud);
  assert.deepEqual(kept, [['rover']], 'used once, and remembered');
  c.update(1, { rover, ship: ship(80) });
  const later = c.update(30, { rover, ship: ship(80) });
  assert.deepEqual([later.rover.loud, later.rover.key, later.ship.loud], [false, 'Y', true], 'the key and the shape stay for good');
  assert.ok(c.update(1, { rover, ship: ship(310) }).rover.loud, 'far from the ship it is said again');
  assert.ok(!c.update(30, { rover, ship: ship(500) }).rover.loud);
  assert.ok(c.update(1, { rover, ship: ship(640) }).rover.loud, 'and again twice as far');
  c.use('ship');
  assert.ok(c.update(1, { rover, ship: { say: 'ramp' } }).ship.loud);
  assert.equal(c.update(20, { rover, ship: { say: 'ramp' } }).ship, undefined, 'without a key the words are all there is');
}

// Every kind of system the galaxy has: nothing without a name, nothing unread.
const catalog = buildGalaxyCatalog('MILKY-038');
const stars = Array.isArray(catalog) ? catalog : Object.values(catalog).find(Array.isArray);
const sound = caption => {
  const html = captionHtml(caption);
  assert.ok(!/undefined|NaN|null|Infinity/.test(html), html);
  assert.ok(caption.name && captionWidth(caption) <= 480, caption.name);
};
const seen = new Set();
stars.forEach((star, i) => {
  if (i % 8 && star.kind !== 'blackHole') return;
  const spec = generateSystemSpec('MILKY-038', star);
  const frames = new Map(spec.bodies.map(b => [b.bodyId, { position: orbitalPosition(b.orbit, 0, new Vector3()) }]));
  const here = systemPlace({ name: spec.name, spec, frames, starViews: [{ positionUniv: new Vector3() }] }, new Vector3(4e8, 0, 0));
  sound({ size: 'rest', ...here.rest });
  for (const bodyId of [null, spec.bodies[0]?.bodyId]) {
    const { mid, rest } = coursePlace({ star, spec, bodyId, label: spec.name, route: { target: {} } }, { distance: 1.8e13, seconds: 31 });
    sound({ size: 'mid', ...mid });
    sound({ size: 'rest', ...rest });
  }
  for (const body of spec.bodies) seen.add(body.type), assert.notEqual(worldKind(body), '未知天体', body.type);
});
assert.ok(seen.size > 6, [...seen].join());

// A voyage: the line follows the clock and never turns back.
const voyage = { goal: { body: { name: 'V', gravity: 5, radius: 1e6, type: 'ice' }, label: 'V' }, flying: true, phase: 'run', plan: {}, remaining: 20, distance: 1e9, shown: 5e8 };
let last = -1;
for (; voyage.remaining > 0; voyage.remaining -= 2) {
  const { progress } = voyagePlace(voyage).mid.line;
  assert.ok(progress > last);
  last = progress;
}
assert.ok(last > .85);
// To another star: light years from the one to the other until she is there, then kilometres.
{
  const star = stars[3], spec = generateSystemSpec('MILKY-038', star), goal = { star, spec, label: spec.name, route: { target: {} } }, plan = { cross: 5e9, shift: 2e9, down: 9e9 };
  const at = (s, between) => voyagePlace({ goal, flying: true, phase: 'run', plan, between, s, remaining: 9, distance: 1e10 - s, shown: 2e9 }, { lightYears: 2074 }).mid.facts;
  const ly = coursePlace(goal, { distance: 1e10, lightYears: 2074 }).mid.figure; assert.match(ly.value, /^2.?070$/); assert.notEqual(ly.unit, 'km');
  assert.deepEqual(at(1e9, false)[0], ly); assert.match(at(5.5e9, true)[0].value, /^1.?040$/); assert.equal(at(9e9 - 1, true)[0].value, '0'); assert.notEqual(at(5.5e9, true)[1].unit, at(1e9, false)[1].unit);
  assert.deepEqual(at(9.2e9, false)[0], coursePlace(goal, { distance: 8e8 }).mid.figure);
}

// Real ground: its section, its slope, and a ship standing on it.
const planet = new Planet({ seed: 'caption', radius: 2.5e6, type: 'lush', name: '试验星', posUniv: new Vector3(), deferRoots: true });
const up = new Vector3(), ahead = new Vector3(), at = new Vector3();
let spent = 0, count = 0, steepest = 0;
for (let i = 0; i < 40; i++) {
  up.set(Math.sin(i * 1.7), Math.cos(i * 2.3) * .7, Math.cos(i * 1.1)).normalize();
  ahead.set(-up.z, .2, up.x);
  const below = up.clone().multiplyScalar(planet.R + 900);
  const origin = up.clone().multiplyScalar(planet.surfaceRadius(up));
  const begin = performance.now();
  const profile = groundProfile(planet, origin, ahead), shape = groundShape(profile);
  spent += performance.now() - begin; count++;
  assert.ok(Math.abs(profile[(profile.length - 1) / 2][1]) < 8, 'the section passes through the ground below');
  assert.ok(shape.slope >= 0 && shape.slope < 90 && shape.rough >= 0);
  steepest = Math.max(steepest, shape.slope);
  const refused = landingPlace(planet, { pad: null, below, ahead });
  sound({ size: 'mid', ...refused.mid });
  const parkedLocalQuat = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), up);
  const { mid } = landingPlace(planet, { pad: { padLocal: origin.clone().addScaledVector(up, 2.26), parkedLocalQuat, slopeDeg: 3 } });
  sound({ size: 'mid', ...mid });
  assert.ok(Math.abs(mid.line.ship.pitch) < 1e-6 && Math.abs(mid.line.ship.height - 2.26) < 8, 'the ship stands at her own height');
  const height = planet.height(at.copy(up));
  const reading = { direction: up, height, hours: 7.5, weather: null, home: '试验星系' };
  sound({ size: 'open', ...worldPlace(planet, reading).open });
  const country = groundPlace(planet, reading);
  if (country) sound({ size: 'mid', ...country.mid });
}
// The sky is named only where the word is sure to be true.
{
  const air = { atmosphere: { pressureBar: 1 } }, rain = { precipitation: .4, precipitationKind: 'rain', storm: 0 };
  assert.ok(skyName(air, { coverage: .05 }), 'an empty sky is clear');
  assert.equal(skyName(air, { coverage: .6 }), null, 'some cloud goes unsaid');
  assert.equal(skyName(air, { coverage: 1 }), null, 'a great cover may still show blue');
  assert.ok(skyName(air, { coverage: 1, ...rain }), 'rain is said');
}
// The drive key is in sight for the whole flight, and says what it would do.
{
  const idle = { cruise: false, charge: 0, fieldSpeed: 0, voyage: null };
  let kept = 0;
  const teller = new DriveTeller(0, uses => { kept = uses; });
  const say = (more = {}, ctl = {}, dt = .1) => teller.update(dt, { ctl: { ...idle, ...ctl }, clearance: 3e5, speed: 0, ...more });
  const at = (...reading) => { const { tone, level } = say(...reading); return [tone, Math.round(level * 100)]; };

  assert.deepEqual(at({ clearance: 3000 }), ['low', 25], 'the crown closes as the ship climbs');
  assert.ok(say({ clearance: 3000 }).note, 'a new pilot is told what it waits for');
  const before = say({ clearance: DRIVE.takeover - 1 }).news;
  assert.deepEqual(at({ clearance: DRIVE.takeover }), ['ready', 100]);
  assert.equal(say().news, before + 1, 'coming within reach draws the eye once');
  assert.ok(say().note && !say({}, {}, 20).note, 'the reason is said and then goes');
  assert.ok(say().say, 'the name stays');

  for (let use = 1; use <= 3; use++) {
    assert.deepEqual(at({}, { cruise: true, charge: .4 }), ['charge', 40]);
    const on = say({}, { cruise: true, charge: 1 });
    assert.ok(on.tone === 'on' && !on.note, 'the ring names the boost key itself');
    assert.ok(say({ deck: true }, { cruise: true, charge: 1 }).note.key, 'on the deck nothing else does');
    assert.equal(say({ deck: true }, { cruise: true, charge: 1, fast: true }).note, null, 'not while it is being held');
    assert.equal(kept, use);
    assert.deepEqual(at({}, { fieldSpeed: DRIVE.cruiseLimit / 2 }), ['off', 50]);
  }
  assert.equal(say().note, null, 'learnt by now');
  assert.equal(say({ clearance: 900 }).note, null);
  teller.refused();
  assert.ok(say({ clearance: 900 }).note, 'pressed in vain, it says why');

  say({}, {}, 20);
  const quiet = say().news;
  for (let s = 0; s < 11; s++) assert.equal(say({ speed: 1500 }, {}, 1).note, null);
  let reminded = null;
  for (let s = 0; s < 3; s++) reminded = say({ speed: 1500 }, {}, 1);
  assert.ok(reminded.note && reminded.news === quiet + 1, 'a long way flown slowly brings the reminder back');

  const bound = say({ goal: '居里星', clearance: 900 });
  assert.ok(bound.tone === 'ready' && bound.say.includes('居里星'), 'a voyage leaves from any height');
  assert.equal(at({ goal: '居里星' }, { voyage: { flying: false, charge: .5 } })[0], 'charge');
  assert.equal(say({}, { voyage: { flying: true, charge: 1 } }), null, 'under way the corner has the key');
  assert.equal(teller.update(.1, null), null);
}
console.log(`HUD captions: ${stars.length} stars sampled, ${seen.size} kinds of world, ground section ${(spent / count).toFixed(2)} ms, steepest ${steepest.toFixed(0)}°`);
