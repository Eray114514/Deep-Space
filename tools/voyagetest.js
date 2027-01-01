// Flight law of a voyage: every pair of bodies the game can offer, on the CPU.
import assert from 'node:assert/strict';
import { BoxGeometry, Matrix4, Quaternion, Vector3 } from 'three';
import { buildGalaxyCatalog } from '../src/galaxy-layout.js';
import { TIME_SCALE, generateSystemSpec, orbitalPosition, orientationAt } from '../src/astronomy.js';
import { approachObstacles, revealOffset } from '../src/planet-approach.js';
import { arrivalRadius } from '../src/universe-scale.js';
import { makeRng } from '../src/rng.js';
import { resolveRingSpec } from '../src/rings.js';
import { applySystemBodyTuning } from '../src/world-config.js';
import { VOYAGE, Voyage, planVoyage, sampleSpeed, steerHull } from '../src/voyage.js';
import { ARRIVAL_FACTOR } from '../src/voyage-route.js';
import { Navigator } from '../src/voyage-nav.js';
import { hullField, shellSource, voyageWater } from '../src/voyage-shell.js';
import { veilSource } from '../src/voyage-veil.js';
import { wakeSource } from '../src/voyage-wake.js';
import { linesSource } from '../src/voyage-lines.js';

const catalog = buildGalaxyCatalog('MILKY-038');
const stars = Array.isArray(catalog) ? catalog : Object.values(catalog).find(Array.isArray);
const wide = process.argv.includes('--all');
const rand = makeRng('voyage-test');

function fakeSystem(star, hours) {
  const spec = applySystemBodyTuning(generateSystemSpec('MILKY-038', star), () => null);
  const bodies = new Map(spec.bodies.map(b => [b.bodyId, b]));
  const positionAt = (id, time) => {
    const b = bodies.get(id), p = orbitalPosition(b.orbit, time, new Vector3());
    return b.parentId ? p.add(positionAt(b.parentId, time)) : p;
  };
  return { spec, bodies: spec.bodies, universe: { timeHours: hours }, positionAt, ports: [],
    frames: new Map(spec.bodies.map(b => [b.bodyId, { spec: b, position: positionAt(b.bodyId, hours) }])),
    starViews: spec.stars.map(s => ({ spec: s, positionUniv: new Vector3() })).slice(0, 1) };
}

function trip(system, from, to, { bearing, altitude, kind = 'disk' }) {
  const target = system.frames.get(to.bodyId).position;
  const homeAt = system.frames.get(from.bodyId).position;
  const start = homeAt.clone().addScaledVector(bearing, from.radius + altitude).sub(target);
  const local = from === to;
  const light = target.clone().negate().normalize();
  const obstacles = approachObstacles(system, to, 27 * TIME_SCALE / 3600, from);
  const base = arrivalRadius(to.type, to.radius, ARRIVAL_FACTOR);
  const inbound = start.clone().normalize();
  let end, settle = 'orbit';
  if (kind === 'disk') {
    const planet = { spec: to, ringSpec: to.ringSystem?.present ? resolveRingSpec(to) : null, ringNormalLocal: new Vector3(0, 1, 0),
      frameOrientation: orientationAt(to, system.universe.timeHours) };
    end = revealOffset(planet, inbound, light, base, obstacles, 52, 16 / 9);
  } else {
    settle = kind === 'low' ? 'skim' : 'hover';
    const axis = kind === 'low' ? inbound.clone().addScaledVector(light, 1.1).normalize()
      : new Vector3(rand() - .5, rand() - .5, rand() - .5).normalize();
    end = axis.multiplyScalar(to.radius + (kind === 'low' ? 60000 : 20000));
  }
  const request = { start, home: local ? null : { center: homeAt.clone().sub(target), radius: from.radius, surface: from.radius, air: 60000 },
    local, end, radius: to.radius, settle, obstacles };
  return { request, plan: planVoyage(request), obstacles, from, to, homeAt: homeAt.clone().sub(target), kind, altitude };
}

const groups = {};
const stats = { trips: 0, refused: [], times: [], close: [] };
const p = new Vector3(), q = new Vector3();
function audit(t, label) {
  stats.trips++;
  if (!t.plan) { stats.refused.push(label); return; }
  const { plan, request } = t;
  stats.times.push([plan.seconds, label]);
  assert.ok(plan.curve.p.length < 1600, label + ' samples ' + plan.curve.p.length);
  assert.ok(plan.curve.point(plan.length, p).distanceTo(request.end) < 1, label + ' ends where asked');
  assert.ok(plan.curve.point(0, p).distanceTo(request.start) < 1);
  let clearance = Infinity, bend = 0;
  const n = 1500;
  for (let i = 1; i <= n; i++) {
    // Uniform in time, as the player sees it.
    const time = plan.seconds * i / n;
    let k = plan.time.findIndex(x => x >= time); if (k < 1) k = 1;
    const f = (time - plan.time[k - 1]) / (plan.time[k] - plan.time[k - 1]);
    const s = plan.curve.s[k - 1] + f * (plan.curve.s[k] - plan.curve.s[k - 1]);
    plan.curve.point(s, p);
    clearance = Math.min(clearance, p.length() / t.to.radius);
    if (t.from !== t.to) clearance = Math.min(clearance, p.distanceTo(t.homeAt) / t.from.radius);
    for (const o of t.obstacles) {
      const d = p.distanceTo(o.center) / Math.min(o.radius, .97 * request.start.distanceTo(o.center), .97 * request.end.distanceTo(o.center));
      if (d < .97) assert.fail(`${label} passes ${d.toFixed(2)} into an obstacle at ${(s / plan.length).toFixed(3)}`);
    }
    const v = sampleSpeed(plan, s);
    plan.curve.tangent(s, p); plan.curve.tangent(s - v * plan.seconds / n, q);
    bend = Math.max(bend, p.angleTo(q) / (plan.seconds / n));
  }
  assert.ok(clearance > 1, `${label} clears both bodies, ${clearance}`);
  stats.close.push([clearance, label]);
  (groups[(t.altitude < 12000 ? 'ground ' : 'orbit ') + t.kind + (t.from === t.to ? ' same' : '')] ||= []).push([plan.seconds, bend]);
  return bend;
}

let worstBend = [0], begin = performance.now();
const list = wide ? stars : stars.filter((_, i) => i % 9 === 0);
for (const star of list) {
  if (star.kind === 'blackHole') continue;
  const system = fakeSystem(star, rand() * 5000);
  const { bodies } = system;
  if (bodies.length < 2) continue;
  for (let k = 0; k < 14; k++) {
    const from = bodies[Math.floor(rand() * bodies.length)];
    const to = k % 7 === 6 ? from : bodies[Math.floor(rand() * bodies.length)];
    const bearing = new Vector3(rand() - .5, rand() - .5, rand() - .5).normalize();
    const giant = from.radius > 6e6;
    const altitude = k % 3 === 0 ? (giant ? 95000 : 900 + rand() * 9000) : from.radius * (.03 + 2.2 * rand());
    const kind = ['disk', 'disk', 'low', 'disk', 'point'][k % 5];
    const label = `${star.id} ${from.bodyId}→${to.bodyId} ${kind} from ${(altitude / 1000).toFixed(0)} km`;
    const r = audit(trip(system, from, to, { bearing, altitude, kind }), label);
    if (r > worstBend[0]) worstBend = [r, label];
  }
}
const seconds = stats.times.map(t => t[0]).sort((a, b) => a - b);
const at = f => seconds[Math.floor((seconds.length - 1) * f)];
stats.close.sort((a, b) => a[0] - b[0]);
console.log(stats.trips + ' trips, refused ' + stats.refused.length + ', seconds ' + [0, .1, .5, .9, 1].map(f => at(f).toFixed(1)).join(' / ')
  + ', closest ' + stats.close[0][0].toFixed(4) + ', steepest bend ' + worstBend[0].toFixed(2) + ' rad/s, '
  + ((performance.now() - begin) / stats.trips).toFixed(1) + ' ms each');
for (const [k, g] of Object.entries(groups)) {
  const s = g.map(x => x[0]).sort((x, y) => x - y);
  console.log('  ' + k.padEnd(18), String(g.length).padStart(5), 'median', s[s.length >> 1].toFixed(1), 'longest', s.at(-1).toFixed(1));
}
assert.ok(stats.refused.length < stats.trips * .002, 'refused: ' + stats.refused.slice(0, 8).join('; '));
assert.ok(at(.5) < 30 && at(.9) < 42 && at(1) < 70, 'nobody waits a minute to cross a system');
// Between two moons that stand close together one trip in thousands comes to 1.8.
assert.ok(worstBend[0] < 2, 'bends like a ship: ' + worstBend);

// The flight itself: a turning ship, a moving pair of planets and a coarse clock.
function fly(dt, { leaveAt = Infinity, from = 2500000 + 9e6, ready = () => true } = {}) {
  const velocity = [new Vector3(4e4, 0, 9e4), new Vector3(-3e4, 5e3, -5e4)];
  const home = new Vector3(1e9, 0, 0), target = new Vector3(-2e8, 3e7, 6e8);
  const nav = { pos: home.clone().add(new Vector3(-.3, .8, .4).normalize().multiplyScalar(from)), vel: new Vector3(), quat: new Quaternion() };
  const rates = new Vector3(), radius = 2.8e6;
  const route = {
    name: 'test', ready, anchor: out => out.copy(target), home: out => out.copy(home),
    plan: () => planVoyage({ start: nav.pos.clone().sub(target), end: new Vector3(.2, .3, .9).normalize().multiplyScalar(7.4e6), radius,
      home: { center: home.clone().sub(target), radius: 2.5e6, surface: 2.5e6, air: 60000 } }),
  };
  const v = new Voyage(route, nav), log = [];
  const old = nav.pos.clone(), forward = new Vector3();
  for (let time = 0; !v.done && time < 90; time += dt) {
    const flying = v.flying;
    for (const [p, w] of [[home, velocity[0]], [target, velocity[1]]]) p.addScaledVector(w, dt);
    // Alignment happens in the frame of the body, as in the game.
    if (!flying) nav.pos.addScaledVector(velocity[0], dt);
    old.copy(nav.pos);
    if (time > leaveAt) v.leave();
    v.update(dt, nav, rates);
    forward.set(0, 0, -1).applyQuaternion(nav.quat);
    log.push({ time, phase: v.phase, speed: v.speed, rush: v.rush, glow: v.glow, surge: v.surge, flare: v.flare, off: forward.angleTo(v.axis),
      spin: rates.length(), step: old.distanceTo(nav.pos) / dt, range: nav.pos.distanceTo(target), nose: forward.angleTo(target.clone().sub(nav.pos)) });
  }
  return { v, log, nav, target };
}
{
  // The planet is a point, then it is there: most of its size comes in the last second,
  // and the ship stops as if it had been caught.
  const { log } = fly(1 / 60), end = log.findLast(l => l.speed > 2 * VOYAGE.residual), size = left => end.range / log.findLast(l => l.time <= end.time - left).range;
  const sizes = [6, 4, 3, 2, 1, .5].map(size), rate = sizes.slice(1).map((x, i) => Math.log(x / sizes[i]));
  assert.ok(sizes[2] < .12 && sizes[3] < .2 && sizes[4] > .18 && sizes[5] > .4, 'comes up late and fast ' + sizes.map(x => x.toFixed(2)));
  assert.ok(rate[3] > 1.2 * rate[2], 'faster and faster ' + rate.map(x => x.toFixed(2)));
  const go = log.find(l => l.flare > 0);
  assert.ok(Math.abs(end.time - go.time) < .1, 'the drive lets go as the ship stands ' + (end.time - go.time));
  // The light runs off her while she hangs there, and only then is she handed back.
  assert.ok(Math.abs(log.at(-1).time - end.time - VOYAGE.still) < .1 && log.at(-1).range / end.range > .999, 'hangs still');
  assert.ok(end.time - log.findLast(l => l.speed > 2e7).time < .7, 'and it stands within a breath');
}
const ends = [];
for (const dt of [1 / 144, 1 / 60, 1 / 20]) {
  const { v, log } = fly(dt);
  const launch = log.findIndex(l => l.phase === 'run'), last = log.at(-1);
  assert.ok(v.arrived, 'arrives');
  assert.ok(Math.abs(last.range - 7.4e6) < 2e4, 'ends at the hand-over distance ' + last.range);
  assert.ok(last.nose < .12, 'faces the planet, off by ' + last.nose.toFixed(3));
  assert.ok(v.speed < 2000, 'hands back a walking pace, not a stop: ' + v.speed);
  assert.ok(log[launch].time > 1.6 && log[launch].time < 6, 'turns before it leaves ' + log[launch].time);
  assert.ok(log.slice(launch).every(l => l.phase !== 'run' || l.off < .75), 'the hull leads its own path');
  assert.ok(log.every(l => l.spin < 1.4), 'no snap turns');
  // One step of motion never outruns the published speed: no teleport at any hand-over.
  for (let i = launch + 2; i < log.length; i++) assert.ok(log[i].step < 1.4 * Math.max(log[i].speed, log[i - 1].speed) + 4e5, 'continuous ' + i);
  ends.push(last.time);
}
assert.ok(Math.max(...ends) - Math.min(...ends) < .2, 'the clock does not change the trip ' + ends);
{
  const { v, log } = fly(1 / 60, { leaveAt: 12 });
  assert.ok(v.done && v.left && !v.arrived);
  const at = log.findIndex(l => l.phase === 'drop'), last = log.at(-1);
  assert.ok(last.time - log[at].time < VOYAGE.drop + .1, 'lets go promptly');
  assert.ok(last.speed > 300 && last.speed < 1600, 'keeps momentum ' + last.speed);
  const early = fly(1 / 60, { leaveAt: 1 });
  assert.ok(early.v.done && early.v.left && early.log.every(l => l.phase !== 'run'));
  const held = fly(1 / 60, { ready: () => false });
  assert.ok(held.v.waiting && !held.v.flying, 'waits for a destination that cannot be shown');
}
{
  // Any heading, any clock, no overshoot worth seeing.
  for (const dt of [1 / 120, 1 / 15]) for (const angle of [.3, 1.4, Math.PI]) {
    const quat = new Quaternion(), rates = new Vector3(), ahead = new Vector3(Math.sin(angle), 0, -Math.cos(angle));
    let time = 0, off = angle, back = 0, low = angle;
    while (time < 8) { off = steerHull(quat, rates, ahead, null, dt); low = Math.min(low, off); if (low < .02) back = Math.max(back, off); time += dt; }
    assert.ok(off < .01 && back < .05, 'settles ' + [dt, angle, off, back]);
  }
}

// Real worlds: the live ephemeris of whole systems, their spin and their ports.
{
  const { BodyFrame } = await import('../src/astronomy.js');
  const { GalaxyCatalog, HOME_SYSTEM_ID } = await import('../src/galaxy-layout.js');
  const { getGalaxyConfig, resolveBodyTuning } = await import('../src/world-config.js');
  const { PORTS } = await import('../src/station/registry.js');
  const { berthQuaternion, worldToBerth } = await import('../src/station/departure.js');
  const { berthCourse } = await import('../src/voyage-berth.js');
  const { createRoute } = await import('../src/voyage-route.js');
  const { seed, id: galaxyId } = getGalaxyConfig();

  function live(id, hours) {
    const star = new GalaxyCatalog(seed).getSystem(id);
    const spec = applySystemBodyTuning(generateSystemSpec(seed, star), bodyId => resolveBodyTuning({ galaxyId, seed, systemId: id, bodyId }));
    const frames = new Map(spec.bodies.map(b => [b.bodyId, new BodyFrame(b)]));
    const system = { frames, planets: [], ports: [], universe: { timeHours: hours },
      starViews: spec.stars.map(s => ({ spec: s, positionUniv: new Vector3() })),
      positionAt(bodyId, time) {
        const b = frames.get(bodyId).spec, at = orbitalPosition(b.orbit, time, new Vector3());
        return b.parentId ? at.add(system.positionAt(b.parentId, time)) : at;
      } };
    system.planets = spec.bodies.map(b => {
      const frame = frames.get(b.bodyId);
      return { bodyId: b.bodyId, spec: b, frame, R: b.radius, posUniv: frame.position, frameOrientation: frame.orientation,
        isGasGiant: /iant$/.test(b.type), atmoHeight: 60000, hAmp: 6000, sunDirWorld: new Vector3(),
        ringSpec: resolveRingSpec(b), ringNormalLocal: new Vector3(0, 1, 0), orientationAt: h => orientationAt(b, h),
        environment: { weather: { storms: [] } }, localPositionToWorld: frame.localToWorld.bind(frame),
        worldPositionToLocal: frame.worldToLocal.bind(frame), surfaceRadius: () => b.radius + 900 };
    });
    const tick = h => {
      system.universe.timeHours = h;
      for (const p of system.planets) p.frame.update(h, frames.get(p.spec.parentId)?.position);
      for (const p of system.planets) p.sunDirWorld.copy(p.posUniv).negate().normalize();
      for (const p of system.ports) p.update(h);
    };
    tick(hours);
    if (id === HOME_SYSTEM_ID) system.ports = PORTS.map(({ site, create }) => create(system.planets.find(p => p.bodyId === site.bodyId), 0));
    tick(hours);
    return { system, tick };
  }

  function sail(id, from, to, { hours, altitude, bearing, destination = null, dt = 1 / 30, leaveAt = Infinity }) {
    const label = [id, from, to, destination?.kind || '', (altitude / 1000).toFixed(0) + ' km', hours + ' h'].join(' ');
    const { system, tick } = live(id, hours);
    const body = b => system.planets.find(p => p.bodyId === b);
    const port = system.ports.find(p => p.site.id === to);
    const a = body(from), b = port ? port.planet : body(to);
    const nav = { quat: new Quaternion(), vel: new Vector3(), pos: new Vector3() };
    const local = bearing.clone().normalize().multiplyScalar(a.R + altitude);
    a.localPositionToWorld(local, nav.pos);
    let time = hours;
    const route = createRoute({ system, hours: () => time, scale: TIME_SCALE, lens: () => ({ fov: 52, aspect: 16 / 9 }) },
      port ? { port, berth: berthCourse(port) } : { body: b, destination });
    if (port) route.ready = () => true;
    const v = new Voyage(route, nav), rates = new Vector3(), sameGround = a === b && !port;
    assert.ok(v.plan, label + ' ' + route.reason);
    const held = new Vector3(), old = new Vector3(), now = new Vector3(), out = { label, seconds: 0, ground: 0, gate: 0 };
    a.worldPositionToLocal(nav.pos, old);
    let closest = Infinity, wild = 0, where = '', astern = 0, when = '';
    while (!v.done && out.seconds < 90) {
      time += dt * TIME_SCALE / 3600; out.seconds += dt;
      if (!v.flying) a.worldPositionToLocal(nav.pos, held);
      const was = v.speed;
      tick(time);
      if (v.flying) v.place(nav); else a.localPositionToWorld(held, nav.pos);
      const flown = v.flying && now.copy(nav.pos).clone();
      if (out.seconds > leaveAt) v.leave();
      v.update(dt, nav, rates);
      // The nose leads, except in the last seconds, when she stands and turns to look.
      if (v.flying && leaveAt === Infinity && v.remaining > 5.5) {
        const off = new Vector3(0, 0, -1).applyQuaternion(nav.quat).angleTo(v.axis);
        if (off > astern) { astern = off; when = `${v.phase} ${out.seconds.toFixed(1)} s, ${v.remaining.toFixed(1)} s left, ${(v.speed / 1000).toFixed(0)} km/s`; }
      }
      // Motion within one frame of the world is what the drive claims, and the turning of the ground below.
      if (flown && v.speed < 1e8) { const w = (nav.pos.distanceTo(flown) / dt - 12000) / Math.max(was, v.speed, v.dropSpeed || 0, 2e4); if (w > wild) { wild = w; where = [out.seconds.toFixed(1), v.speed.toExponential(1), (v.s / v.plan.length).toFixed(3), v.plan.length.toExponential(1)].join(' '); } }
      // Over the first seconds the ground must stand still below a climbing ship.
      a.worldPositionToLocal(nav.pos, now);
      if (v.phase === 'climb' && v.s < 4000) out.ground = Math.max(out.ground, now.distanceTo(old) / dt / Math.max(300, v.speed));
      old.copy(now);
      for (const p of system.planets) closest = Math.min(closest, nav.pos.distanceTo(p.posUniv) - p.R);
      if (sameGround && v.phase === 'run') out.rate = Math.max(out.rate ?? 0, v.speed / (now.length() - b.surfaceRadius(now.clone().normalize())));
      if (route.sight && v.closing) out.over = Math.min(out.over ?? Infinity, now.length() - b.surfaceRadius(now.clone().normalize()));
      for (const s of system.starViews) assert.ok(nav.pos.distanceTo(s.positionUniv) > s.spec.radiusRender * 1.4, label + ' star');
    }
    assert.ok(v.done, label + ' ends');
    assert.ok(closest > Math.min(800, altitude * .8), label + ' clears everything ' + closest);
    out.astern = astern; out.when = when;
    assert.ok(wild < 1.25, label + ' moves as fast as it says ' + wild.toFixed(2) + ' ' + where);
    assert.ok(out.ground < 1.6, label + ' climbs over still ground ' + out.ground.toFixed(2));
    if (leaveAt === Infinity) {
      const end = port ? route.aim(0).clone() : destination ? route.aim(0) : v.plan.curve.p.at(-1);
      const miss = nav.pos.clone().sub(route.anchor(new Vector3())).distanceTo(end);
      assert.ok(miss < (port ? 400 : 3000), label + ' misses by ' + miss.toFixed(0) + ' m');
      const sight = route.sight?.() || new Vector3();
      const nose = new Vector3(0, 0, -1).applyQuaternion(nav.quat).angleTo(sight.add(route.anchor(now)).sub(nav.pos));
      // Wings level with the ground it ends over.
      if (route.sight) {
        const up = nav.pos.clone().sub(route.anchor(now)).normalize();
        assert.ok(Math.abs(new Vector3(1, 0, 0).applyQuaternion(nav.quat).dot(up)) < .12, label + ' arrives level');
      }
      if (port) {
        // At rest before its own door, on the axis and square to it, nose to the hall.
        const at = worldToBerth(port, nav.pos, new Vector3()), off = nav.quat.angleTo(berthQuaternion(port, new Quaternion()));
        assert.ok(Math.hypot(at.x, at.y) < 30 && Math.abs(at.z - port.bay.fairway.at(-1).pos[2]) < 60, label + ' stands before the door ' + at.toArray().map(x => x.toFixed(0)));
        assert.ok(off < .08 && v.speed < 60, label + ' square to it and at rest ' + off.toFixed(3) + ' ' + v.speed.toFixed(0));
      }
      if (!port && destination?.kind !== 'low') assert.ok(nose < .15, label + ' faces its destination ' + nose.toFixed(2));
    }
    return out;
  }
  const trips = [], cases = [];
  const dirs = [new Vector3(1, .2, .1), new Vector3(-.4, .3, -1), new Vector3(.1, -.9, .4)];
  const homeBodies = live(HOME_SYSTEM_ID, 0).system.planets.map(p => p.bodyId);
  for (const hours of [0, 31.7, 812.4]) for (const bearing of dirs) {
    for (const altitude of [2500, 400000, 3.2e6]) {
      cases.push(['planet-0', homeBodies[1], { hours, altitude, bearing }], ['planet-0', homeBodies.at(-1), { hours, altitude, bearing }],
        ['planet-0', homeBodies.at(-1), { hours, altitude, bearing, destination: { kind: 'low' } }],
        ['planet-0', homeBodies[2], { hours, altitude, bearing, destination: { kind: 'coordinates', latitude: 21, longitude: -70 } }],
        [homeBodies[1], 'planet-0', { hours, altitude, bearing }], ['planet-0', 'RHEA-TQ', { hours, altitude, bearing }],
        ['planet-0', 'CURIE-ZH', { hours, altitude, bearing }], ['planet-0', 'planet-0', { hours, altitude, bearing, destination: { kind: 'low' } }]);
    }
  }
  for (const [from, to, options] of cases) trips.push(sail(HOME_SYSTEM_ID, from, to, options));
  // From one place to another on the same ground, near and far, from the air and from orbit.
  const same = [];
  for (const [i, bearing] of dirs.entries()) for (const altitude of [900, 12000, 400000]) for (const [latitude, longitude] of [[4, 8], [35, -60], [-50, 170], [70, 20]]) {
    same.push(sail(HOME_SYSTEM_ID, 'planet-0', 'planet-0', { hours: 7 + 100 * i, altitude, bearing, destination: { kind: 'coordinates', latitude, longitude } }));
  }
  if (process.env.NOSE) for (const t of same) console.log(t.label, t.seconds.toFixed(1) + ' s', (t.astern * 57.3).toFixed(0) + ' deg', (t.over / 1000).toFixed(1) + ' km over the hills', t.when);
  for (const t of same) {
    // No faster over the country than it can be looked at, and drawn.
    assert.ok(t.rate < 1.7, t.label + ' races over the ground, ' + t.rate.toFixed(1) + ' heights a second');
    assert.ok(t.over > 1200, t.label + ' clears the hills by ' + t.over);
    assert.ok(t.astern < .9, t.label + ' flies nose first, not ' + (t.astern * 57.3).toFixed(0) + ' degrees off: ' + t.when);
  }
  sail(HOME_SYSTEM_ID, 'planet-0', homeBodies.at(-1), { hours: 5, altitude: 3e6, bearing: dirs[0], leaveAt: 9 });
  if (process.env.NOSE) for (const t of [...same, ...trips].sort((a, b) => b.astern - a.astern).slice(0, 14)) console.log((t.astern * 57.3).toFixed(0) + ' deg', t.label, '|', t.when);
  const s = trips.map(t => t.seconds).sort((x, y) => x - y);
  console.log(trips.length + ' live voyages, seconds ' + [0, .5, .9, 1].map(f => s[Math.floor((s.length - 1) * f)].toFixed(1)).join(' / '));
}
// The skin's idea of the hull, the water it wears, and its shaders.
{
  const { image: { data, width, height, depth } } = hullField([{ geometry: new BoxGeometry(8, 4, 20), matrix: new Matrix4() }]);
  const at = (x, y, z) => data[(Math.round((z + 25) * 2 - .5) * height + Math.round((y + 5) * 2 - .5)) * width + Math.round((x + 18) * 2 - .5)] / 25.5 - 2;
  assert.deepEqual([width, height, depth], [72, 30, 96]);
  for (const [x, y, z, want] of [[0, 0, 0, -1.7], [7.25, .25, .25, 3], [.25, 6.25, .25, 4], [.25, .25, -15.25, 5], [3, 1, 14.25, 4]]) {
    assert.ok(Math.abs(at(x, y, z) - want) < .7, [x, y, z] + ' is ' + at(x, y, z).toFixed(2) + ' m off the hull, not ' + want);
  }
  // Light is gathered into threads, not made: the tile keeps its average.
  const { data: tile } = voyageWater().image;
  let light = 0, bright = 0;
  for (let i = 0; i < tile.length; i += 4) { const x = 12 * (tile[i] / 255) ** 2; light += x; bright += x > 3; }
  assert.ok(Math.abs(light / (tile.length / 4) - 1) < .2 && bright / (tile.length / 4) < .12, 'the water is flat or blown out');
}
// What one has come to is named in the frame she stops dead before it, once, and not at all when the voyage was broken off.
{
  const said = [], ctl = {}, system = {}, nav = new Navigator({ ctl, nav: {}, world: () => ({ system }), cue() {}, hint() {}, failed: () => false, release() {}, prepare() {}, standing: (goal) => said.push(goal), arrived: (goal) => said.push('helm', goal) });
  const flight = (more) => Object.assign(ctl.voyage = { goal: { system }, plan: { dash: 1 }, glow: 0, phase: 'run', lit: true, released: false }, more), goal = flight().goal;
  nav.goal = goal; for (let i = 0; i < 5; i++) nav.update(1 / 60); assert.equal(said.length, 0);
  ctl.voyage.released = true; nav.update(1 / 60); assert.deepEqual(said, [goal]); for (let i = 0; i < 70; i++) nav.update(1 / 60); assert.equal(said.length, 1);
  Object.assign(ctl.voyage, { arrived: true }); nav.finish(ctl.voyage); assert.deepEqual(said, [goal, 'helm', goal]);
  flight({ left: true, released: true }); nav.update(1 / 60); flight({ plan: {}, released: true }); nav.update(1 / 60); assert.equal(said.length, 3); assert.ok(VOYAGE.snap < .1 && VOYAGE.still > 1);
}
console.log('Voyage flight law passed');
