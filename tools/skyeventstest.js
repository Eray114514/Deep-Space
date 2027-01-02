// When the sun comes and goes, when it is hidden, and from where that is seen: over worlds
// of several systems, held against the plain sum over every body hour by hour. No browser.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { eclipseFraction, generateSystemSpec, orientationAt, seenStarRadius } from '../src/astronomy.js';
import { GalaxyCatalog, HOME_SYSTEM_ID } from '../src/galaxy-layout.js';
import { SkyEvents, finish, openTo } from '../src/sky-events.js';
import { SkyWatch } from '../src/sky-watch.js';

const V = THREE.Vector3, SEED = 'MILKY-038', catalog = new GalaxyCatalog(SEED), solid = (b) => !/iant/.test(b.type);
/** What is left of the sun over a place, and how high it stands: every body of the system asked. */
const plain = (sky, id, up, h) => {
  const spec = sky.bodies.get(id), at = sky.at(id, h), eye = up.clone().applyQuaternion(orientationAt(spec, h, new THREE.Quaternion())).multiplyScalar(spec.radius + 2).add(at), n = eye.clone().sub(at).normalize(), before = sky.system.bodies.filter((b) => b !== spec).map((b) => ({ position: sky.at(b.bodyId, h), radius: b.radius }));
  let all = 0, left = 0; const main = sky.sunOf(at, h), high = sky.star(main, h).sub(eye).normalize().dot(n);
  sky.stars.forEach((star, i) => { const sun = sky.star(i, h), far = eye.distanceTo(sun); if (i !== main && sun.clone().sub(eye).dot(n) < 0) return; const l = star.luminositySolar / far ** 2; all += l; left += l * eclipseFraction(eye, sun, seenStarRadius(star, far), before); });
  return { left: left / all, high };
};
let seen = 0, away = 0, other = 0, rises = 0, never = 0;
for (const [n, name] of [HOME_SYSTEM_ID, 'MW-0700', 'MW-0010', 'MW-0177', 'MW-0400'].entries()) {
  const system = generateSystemSpec(SEED, catalog.getSystem(name)), sky = new SkyEvents(system);
  for (const [k, body] of system.bodies.filter(solid).entries()) {
    const id = body.bodyId, a = 2.4 * (k + 7 * n), up = new V(Math.cos(a), .75 * Math.sin(1.7 * a), Math.sin(a)).normalize(), from = 90 + 211 * k, of = `${name} ${id}`;
    // ---- the sun comes up when it says, and not before
    for (const kind of ['sunrise', 'sunset']) {
      const hour = sky.horizon(id, up, kind, from), way = kind === 'sunrise' ? 1 : -1, high = (h) => sky.sun(id, h).dot(up) * way, day = Math.min(sky.day(id, from), sky.year(id));
      if (hour === null) { never++; for (let h = from; h < from + sky.year(id); h += sky.year(id) / 400) assert.ok(Math.abs(up.y) > .2 || day >= sky.year(id) * .98, `${of}: no ${kind} all year`); continue; }
      // (or, of two suns nearly alike, the one that is brightest from here has just become the other)
      const sunAt = (h) => sky.sunOf(sky.at(id, h), h);
      rises++; assert.ok(hour > from && high(hour - .02 * day) < 0 && high(hour + .02 * day) > 0 && (Math.abs(high(hour)) < 1e-3 || sunAt(hour - 1e-3) !== sunAt(hour + 1e-3)), `${of}: ${kind}`);
    }
    // ---- the eclipse is one, and none that is as good was passed over
    const next = finish(sky.eclipse(id, up, from)), { here } = next;
    if (here) {
      seen++; const deep = plain(sky, id, up, here.deep); assert.ok(1 - deep.left > sky.least - .02 && deep.high > .04, `${of}: hidden ${(1 - deep.left).toFixed(2)}, the sun at ${deep.high.toFixed(2)}`); assert.ok(Math.abs(1 - deep.left - here.hidden) < .05, `${of}: as much as it says`);
      assert.ok(here.arrive >= from && here.arrive <= here.deep + 1e-6 && here.deep - here.arrive < .7);
      const step = Math.max(.1, (here.begin - from) / 3000); for (let h = from; h < here.begin - .1; h += step) { const now = plain(sky, id, up, h); assert.ok(now.high < .06 || now.left > (sky.stars.length > 1 ? 1.05 - sky.least : .85), `${of}: one is missed at +${(h - from).toFixed(1)} of ${(here.begin - from).toFixed(1)}`); }
    }
    const go = next.away ?? (here ? null : finish(sky.elsewhere(id, from, { fits: solid }))); if (!go) continue;
    if (next.away) away++; else other++; const there = plain(sky, go.id ?? id, go.dir, go.deep); assert.ok(1 - there.left > .1 && there.high > .1, `${of}: seen from where it sends one: ${(1 - there.left).toFixed(2)}, ${there.high.toFixed(2)}`); assert.ok(go.deep > from + 7);
    // and whoever goes there is told so (a long one may have begun already)
    const then = finish(sky.eclipse(go.id ?? id, go.dir, go.deep - 3)).here; assert.ok(then && then.deep < go.deep + 2.5, `${of}: once there, it comes: +${(go.deep - from).toFixed(1)}, ${go.hidden.toFixed(2)}; told +${(then?.deep - from).toFixed(1)}, ${then?.hidden.toFixed(2)}`);
  }
}
assert.ok(seen > 5 && away > 0 && other > 0 && rises > 40, [seen, away, other, rises, never].join());

// ---- a hill in the way: one is not sent behind it --------------------------------------------
{
  const R = 2e6, up = new V(0, 1, 0), sun = (deg) => new V(Math.cos(deg * Math.PI / 180), Math.sin(deg * Math.PI / 180), 0), hill = (d) => d.x > 0 ? 400 * Math.exp(-((((d.x * R) - 1500) / 500) ** 2)) : 0;
  assert.ok(openTo(sun(30), up, R, hill)); assert.ok(!openTo(sun(9), up, R, hill)); assert.ok(openTo(sun(9), up, R, () => 0)); assert.ok(openTo(new V(-1, .16, 0).normalize(), up, R, hill));
  const spec = generateSystemSpec(SEED, catalog.getSystem(HOME_SYSTEM_ID)), sky = new SkyEvents(spec), start = new V(.2, .5, .84).normalize(); let asked = 0;
  const free = finish(sky.eclipse('planet-1-moon-0', start, 100)).away; assert.ok(free, 'one is seen from somewhere on it');
  const shut = finish(sky.eclipse('planet-1-moon-0', start, 100, { land: (dir, sun) => { asked++; assert.ok(sun.dot(dir) > .1); return dir.distanceTo(free.dir) > .02; } })).away;
  assert.ok(shut.dir.distanceTo(free.dir) > .02 && asked > 0 && asked < 130, 'somewhere else, then');
}

// ---- somebody asks every frame: it is worked out once, a little at a time ----------------------
{
  const spec = generateSystemSpec(SEED, catalog.getSystem('MW-0700')); let hours = 100; const place = { id: 'planet-1', up: new V(.18, -.955, -.237).normalize() }, watch = new SkyWatch({ spec: () => spec, hours: () => hours, lands: () => true, fits: (id) => solid(spec.bodies.find((b) => b.bodyId === id)) });
  let asked = 0, found; while ((found = watch.eclipse(place, .01)) === undefined) asked++;
  assert.ok(asked > 1 && (found.away || found.other)); assert.equal(watch.eclipse(place), found); hours += 3; assert.equal(watch.eclipse(place), found, 'it stands');
  hours = (found.away ?? found.other).deep - 1; assert.notEqual(watch.eclipse(place), found, 'until it is too late to go'); hours = 100;
  const rise = watch.horizon(place, 'sunrise'); assert.ok(rise > hours); hours = rise; assert.ok(watch.horizon(place, 'sunrise') > rise + 1, 'once there, the next'); assert.ok(watch.horizon(place, 'sunset') > rise);
}
console.log(`sky events: ok; ${rises} risings and settings, ${never} never; eclipses: ${seen} from here, ${away} from elsewhere on that world, ${other} from another`);
