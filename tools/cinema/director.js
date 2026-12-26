import { Vector3, Quaternion, Matrix4, Euler } from 'three';
import { TIME } from '../../src/shaders.js';
import { createWeatherFixture } from '../../src/weather-field.js';
import { findLandingSite, GEAR_GROUND_Y } from '../../src/ship-landing.js';
import { wholeMachine, workerClock } from '../../src/terrain-prefetch.js';
import { treesGrown } from '../../src/vegetation/tree-nursery.js';
import { groundView } from '../../src/webgpu/world/ground-pages.js';
import { flockSettings, prepareRoute } from '../../src/life/flock.js';
import { timeline } from './timeline.js';
import { exposure, exposer, pupil } from './shutter.js';

const v = (...a) => new Vector3(...a);
const rad = Math.PI / 180;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const wall = performance.now.bind(performance);
workerClock.now = wall;
const pose = (up, forward) => new Quaternion().setFromRotationMatrix(
  new Matrix4().lookAt(v(), forward, up));
const angles = k => new Quaternion().setFromEuler(new Euler(k.pitch * rad, -k.yaw * rad, k.roll * rad, 'YXZ'));
const forward = q => v(0, 0, -1).applyQuaternion(q);

function floor(p, up) {
  return p.R + (p.isGasGiant ? 0 : Math.max(p.height(up, p.fullMaxFreq), p.hasLiquid ? p.seaLevel : -Infinity));
}

function surface(p, s) {
  const up = v(...s.dir).normalize();
  const east = v(-up.z, 0, up.x);
  if (!east.lengthSq()) east.x = 1;
  east.normalize();
  const north = up.clone().cross(east);
  const radius = floor(p, up);
  const at = ([x, y, z], limit = -Infinity) => {
    const n = up.clone().addScaledVector(east, x / p.R).addScaledVector(north, z / p.R).normalize();
    const ground = floor(p, n);
    const base = s.above === 'sea' ? p.R + (p.seaLevel || 0) : s.above === 'plane' ? radius : ground;
    return n.multiplyScalar(Math.max(base + y, ground + limit));
  };
  return { up, north, at };
}

// Pick the rising or setting crossing, retaining the exact body-local site.
function daylight(d, p, s, up) {
  const base = s.hours ?? 0;
  if (s.sun === undefined) return base;
  const period = p.spec?.rotationPeriodHours || 24;
  let best = base, error = Infinity, last;
  // Solar search is purely astronomical. Don't request hundreds of
  // speculative forecast pairs on every planet along the way.
  const saved = d.universe.planets().map(body => [body, body.deferWeatherStream]);
  for (const [body] of saved) body.deferWeatherStream = true;
  for (let i = 0; i <= 720; i++) {
    const h = base + period * i / 720;
    d.universe.update(d.nav.pos, false, h);
    const y = up.dot(p.sunDirLocal);
    const diff = Math.abs(y - Math.sin(rad * s.sun));
    if (diff < error && (!s.phase || i && (y > last) === (s.phase === 'morning'))) {
      best = h;
      error = diff;
    }
    last = y;
  }
  for (const [body, defer] of saved) body.deferWeatherStream = defer;
  return best;
}

// The heights of a path counted from the ground under each of its keys, and an even line between them:
// a low camera then rides the lie of the land and not every bump of it.
function levelled(p, s) {
  if (s.above !== 'path') return s;
  const { up, at } = surface(p, { ...s, above: 'ground' }), zero = floor(p, up);
  const rise = keys => keys?.map(k => ({ ...k, pos: [k.pos[0], at(k.pos).length() - zero, k.pos[2]] }));
  return { ...s, above: 'plane', camera: s.relative && s.relative !== 'surface' ? s.camera : rise(s.camera), ship: rise(s.ship) };
}

// ARGALI finds its own way along the given places, as it does when it is called; the picture follows
// a line drawn evenly through where its springs have thrown it.
function driver(pool, p, places) {
  const { patch, chassis } = pool, ahead = places[1].clone().sub(places[0]);
  pool.flight = pool.errand = null;
  patch.lay(p, places[0], ahead);
  patch.gather(0, 0, 0, null);
  chassis.gravity = p.gravity || 9.8;
  chassis.up.set(0, 1, 0);
  chassis.settle(0, 0, 0);
  for (let i = 0; i < 120; i++) chassis.update(1 / 60);
  chassis.takeHit();
  pool.where = 'ground';
  pool.pilot.begin();
  let leg = 1;
  const ride = { pos: places[0].clone(), dir: ahead.normalize(), up: places[0].clone().normalize() };
  return { ride, step(dt) {
    const here = pool.stand.local.lengthSq() ? pool.stand.local : places[0];
    if (leg < places.length - 1 && here.distanceTo(places[leg]) < 9) { leg++; pool.pilot.begin(); }
    pool.errand = 'come';
    pool.target = { planet: p, local: places[leg] };
    pool.goal.copy(places[leg]);
    const k = 1 - Math.exp(-dt * 5), nose = v(0, 0, -1).applyQuaternion(pool.stand.quat);
    ride.pos.lerp(here, k);
    ride.up.copy(ride.pos).normalize();
    ride.dir.lerp(nose, 1 - Math.exp(-dt * 1.6)).addScaledVector(ride.up, -ride.dir.dot(ride.up)).normalize();
  } };
}

function choreography(d, p, given, seed) {
  const s = levelled(p, given);
  const sample = timeline(s, seed), least = s.low ?? 0.45;
  let { up, north, at } = surface(p, s);
  let pad;
  if (s.pad) {
    pad = findLandingSite(p, at([0,5,0]), pose(up, north), {
      horizonQuat: (vertical, fwd, out) => out.copy(pose(vertical, fwd)),
    });
    if (!pad.landable) throw Error('No dry three-point landing site');
    ({ up, north, at } = surface(p, { ...s, dir: pad.padLocal.toArray() }));
  }
  const port = d.universe.system.ports?.[s.station ?? 0];
  const base = daylight(d, p, s, up);
  d.flock = s.flock ? prepareRoute(p, up, flockSettings(s.flock, seed), s.duration, s.above ?? 'ground') : null;
  const planetPoint = x => p.localPositionToWorld(x, v());
  const station = () => {
    if (!port) throw Error('Station unavailable');
    return port.posUniv.clone();
  };
  const transform = pos => p.frameOrientation.clone().multiply(pose(pos.clone().normalize(), north));
  function positions(t) {
    const { cam, hull } = sample(t);
    const local = hull && at(hull.pos, 0);
    const fit = pad && hull ? 1 - Math.min(1, Math.max(0, hull.pos[1] + GEAR_GROUND_Y) / 10) : 0;
    const weight = fit * fit * (3 - 2 * fit);
    if (weight) local.lerp(pad.padLocal.clone().addScaledVector(up, hull.pos[1] + GEAR_GROUND_Y), weight);
    const turn = hull && transform(local).multiply(angles(hull));
    if (weight) turn.slerp(p.frameOrientation.clone().multiply(pad.parkedLocalQuat), weight);
    const craft = hull && planetPoint(local);
    const focus = d.flock?.at(t);
    const car = s.rover && d.ride;
    const eye = s.relative === 'flock' ? planetPoint(focus.pos.clone()
      .add(v(...cam.pos).applyQuaternion(pose(focus.up, focus.dir))))
      : s.relative === 'ship' ? craft.clone().add(v(...cam.pos).applyQuaternion(turn))
      : s.relative === 'rover' ? planetPoint(v(...cam.pos).applyQuaternion(pose(car.up, car.dir)).add(car.pos))
      : s.relative === 'station' ? station().add(v(...cam.pos).applyQuaternion(port.group.quaternion))
        : planetPoint(at(cam.pos, least));
    const here = p.worldPositionToLocal(eye, v()), n = here.clone().normalize();
    const sea = p.hasLiquid && here.length() < p.seaRadius + 40
      ? p.sampleWaterSurface(here, d.celestialClock.hours, { normal: false }) : null;
    const safe = Math.max(floor(p, n), sea?.wet ? sea.surfaceRadius : -Infinity) + least;
    if (here.length() < safe) eye.copy(planetPoint(here.copy(n).multiplyScalar(safe)));
    return { cam, hull, local, turn, craft, eye, here, clearance: here.length() - safe + least };
  }
  const { nav, camera, ship } = d;
  d.steer = s.rover ? driver(NMS.rover, p, s.rover.path.map(([x, z]) => at([x, 0, z]))) : null;
  d.velocity = v();
  d.hours = t => base + sample(t).hours;
  d.place = () => {
    const t = d.t;
    const { cam, hull, local, turn, craft, eye, here, clearance } = positions(t);
    const a = Math.max(0, t - 0.002), b = Math.min(s.duration, t + 0.002);
    const ref = transform(here), upWorld = v(0,1,0).applyQuaternion(ref);
    const target = s.look === 'rover' ? planetPoint(d.ride.pos.clone().addScaledVector(d.ride.up, 1.1)).sub(eye) : s.look === 'flock' ? planetPoint(d.flock.at(t).pos).sub(eye)
      : Array.isArray(s.look) ? planetPoint(at(s.look)).sub(eye)
      : s.look === 'station' ? station().sub(eye) : s.look === 'sun' ? p.sunDirWorld.clone()
        : s.look === 'ship' ? craft.clone().sub(eye)
          : s.look === 'motion' ? positions(b).eye.sub(positions(a).eye) : null;
    nav.pos.copy(eye);
    nav.vel.setScalar(0);
    if (target && target.lengthSq() < 1e-14) throw Error('Empty look ray. Check camera path.');
    nav.quat.copy(target ? pose(upWorld, target.normalize()) : ref).multiply(angles(cam));
    d.fov = 2 * Math.atan(12 / cam.mm) / rad;
    d.focus = s.aperture ? cam.focus : 0;
    d.position = here.toArray();
    d.clearance = clearance;
    d.orientation = p.frameOrientation.clone().invert().multiply(nav.quat).toArray();
    d.speed = 0;
    d.drive = -1;
    d.contact = null;
    if (!hull) return null;
    d.velocity.subVectors(positions(b).local, positions(a).local)
      .multiplyScalar(1 / (b - a)).applyQuaternion(p.frameOrientation);
    d.speed = d.velocity.length();
    d.drive = hull.drive || -1;
    ship.setLandingPose(craft, turn, hull.gear);
    ship.gearT = hull.gear;
    const n = local.clone().normalize(), r = floor(p, n), height = local.length() - r;
    const lift = hull.lift + (1 - hull.lift) * Math.min(1, d.speed / 85) * Math.max(0, 1 - height / 45);
    d.contact = { pad: n.multiplyScalar(r), fwd: forward(turn).applyQuaternion(p.frameOrientation.clone().invert()),
      height, lift, touched: height <= 2.3 && hull.gear > 0.97, drive: hull.drive };
    return d.contact;
  };
  d.wash = (body, vegetation, wash) => {
    const c = d.contact;
    if (!c || body !== p || c.height >= 55 || !c.lift) return;
    if (!wash.active || wash.planet !== p || wash.padLocal.distanceTo(c.pad) > 24) {
      wash.begin(p, c.pad, c.fwd, { afloat: p.hasLiquid && c.pad.length() <= p.seaRadius + 0.01 });
    }
    const strength = c.lift * Math.exp(-Math.max(0, c.height - 2) / 18);
    vegetation.setDownwash(c.pad, 19 + 0.2 * c.height, strength);
  };
  d.lens = () => {
    camera.position.setScalar(0);
    camera.quaternion.copy(nav.quat);
    camera.fov = d.fov;
    // An open lens sees the world from all of its width at once: every step of the exposure
    // from another place in it, turned so that what is in focus stays where it is.
    if (d.focus > 0 && d.pupil) {
      const wide = 0.0005 * 24 / (2 * Math.tan(d.fov * rad / 2)) / s.aperture;
      const [x, y] = d.pupil.map(c => c * wide);
      camera.position.set(x, y, 0).applyQuaternion(nav.quat);
      camera.quaternion.multiply(new Quaternion().setFromEuler(
        new Euler(-Math.atan(y / d.focus), Math.atan(x / d.focus), 0)));
    }
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
  };
  return base;
}

function pending(d, p) {
  const stats = {}, add = (name, value) => { if (value) stats[name] = Number(value); };
  add('tiles', d.pendingChunks());
  add('shore', p.nearWaterPatch?.debugStats().pending);
  const grass = d.scatter;
  if (grass.planet && !grass.suspended) {
    add('grass', !!(grass.field?.job || grass.shrubField?.job || grass.wideField?.job || grass.crestField?.job || grass.job));
  }
  const forest = NMS._ff;
  add('trees', forest.pending());
  // The field reports zero jobs until its species roster exists. Wait
  // for that as well, even when crossing the prewarm band in one tick.
  if (!p.isGasGiant && d.nearTrees && forest.planet !== p) {
    add('nursery', !treesGrown(p) || !forest.planet);
  }
  const voxels = forest.voxels;
  if (voxels?.failed) throw Error('Tree voxel worker failed');
  if (voxels && !forest.suspended) {
    // (what is baked goes to the card with the frames that are drawn: see hand())
    add('voxels', voxels.packs.filter(q => !q.whole &&
      (q.lead || q.species?.seen || q.species?.near)).length);
  }
  add('pages', d.geometryPages.pending || d.geometryPages.stats.missing);
  const plants = NMS._plants, rocks = NMS._rocks;
  if (plants.planet && plants.ready) add('plants', plants.pending.size + plants.queue.length + plants.incoming.length);
  if (rocks.planet && rocks.ready) {
    add('rocks', rocks.decoded.length + rocks.pendingScans);
    add('rockCells', rocks.tiers.reduce((sum, tier) => sum + tier.pending.size + tier.queue.length + tier.local.length, 0));
  }
  if (p.weatherStream) add('forecast', !p.weatherStream.ready);
  return stats;
}

// What only drawn frames bring in: one baked plant each, and a few pages of the ground.
// After a cut there may be hundreds. Programs still being compiled are waited for as well:
// until theirs are there the trees are not taken in at all, however many frames are drawn.
// So are the pages of a world without rivers, which threads work out (bare-pages.js): it
// would go from soft to sharp while the camera runs.
const baking = d => d.universe.planets().reduce((sum, p) => sum + (p.terrainMaterial?.userData.wgslWorld?.ground?.waiting ?? 0), 0);
const undrawn = d => (NMS._ff.voxels?.packs.filter(q => q.baked).length ?? 0) + groundView.missing + d.busy + baking(d);
// Some never come in, for there is no place for them in this view (trees, from high up).
// Once that has been found out, the frames after it need not find it out again.
async function hand(d, draw, device) {
  const most = groundView.most;
  groundView.most = 24;
  const until = wall() + 180000;
  let left = 0;
  for (let had = Infinity, stuck = 0, low = wall(), now; (now = left = undrawn(d)) && stuck < (now <= d.idle ? 1 : 40) && wall() < until; had = Math.min(had, now)) {
    if (now < had) low = wall();
    const threads = baking(d) && !(now <= d.idle) && wall() - low < 8000;
    stuck = now < had || d.busy || threads ? 0 : stuck + 1;
    if (d.busy || threads) await sleep(25);
    draw();
    await device.queue.onSubmittedWorkDone();
  }
  d.idle = left;
  groundView.most = most;
}

// A wait only pumps producers. No call to updateFrame, renderWorldFrame,
// FSR, exposure, rigid motion or the gameplay clock belongs in this loop.
async function settle(d, p, cut) {
  // Nothing is drawn after a cut before all is there: every thread works on the ground.
  wholeMachine.lanes = Math.max(8, (navigator.hardwareConcurrency || 8) - 4);
  const start = wall(), local = p.worldPositionToLocal(d.nav.pos, v());
  const offset = d.nav.pos.clone().sub(p.posUniv), alt = p.altitudeAt(offset);
  d.nearTrees = alt < 26000;
  let count = 0, quiet = 0, next = start + 5000;
  for (;;) {
    const jobs = pending(d, p);
    if (wall() - start > (cut ? 900000 : 210000)) throw Error('Stream timeout ' + JSON.stringify(jobs));
    if (wall() > next) {
      console.info('cinema loading', JSON.stringify({ ...jobs, count, elapsed: Math.round(wall() - start) }));
      next = wall() + 15000;
    }
    if (cut) {
      const now = wall(), tell = d.told ??= {}, spent = now - (d.toldAt ?? start), names = Object.keys(jobs);
      d.toldAt = now;
      for (const name of names) tell[name] = (tell[name] ?? 0) + spent;
      if (names.length === 1) tell['only ' + names[0]] = (tell['only ' + names[0]] ?? 0) + spent;
      if (jobs.tiles) for (const body of d.universe.planets()) for (const key of ['lod', 'waterLod']) {
        const n = body[key]?.update ? d.pendingChunks(body[key]) : 0;
        if (n) tell[(body === p ? 'own ' : 'other ') + key] = (tell[(body === p ? 'own ' : 'other ') + key] ?? 0) + spent;
      }
    }
    if (!Object.keys(jobs).length) {
      if (++quiet >= (cut ? 4 : count ? 2 : 1)) break;
    } else quiet = 0;
    await sleep(3);
    const refine = !count || jobs.tiles || quiet;
    if (refine) for (const body of d.universe.planets()) {
      if (body.lod?.update && (body === p || d.pendingChunks(body.lod) || body.waterLod && d.pendingChunks(body.waterLod))) {
        const eye = body === p ? local : body.worldPositionToLocal(d.nav.pos, v());
        // Re-running Planet.update would feed a zero-length timestamp to
        // SurfaceMotion and erase the look-ahead of a descending camera.
        body.lod.update(eye, cut ? 2 : 0);
        body.waterLod?.update(eye, cut ? 2 : 0);
        if (body !== p) body.nearWaterPatch?.update(eye, false, 0, 12);
      }
    }
    if (refine || jobs.shore) p.nearWaterPatch?.update(local, true, 0, 12);
    if (refine) {
      // Geometry sampling has its own wall-time budget and worker retry
      // timers. Morph and reveal progress use simulation time outside
      // this synchronous slice. Never yield the page with this clock.
      const fixed = performance.now, stamp = fixed();
      performance.now = () => stamp + wall() - start;
      try { d.flushChunkQueue(cut ? 40 : 8, cut); }
      finally { performance.now = fixed; }
    }
    if (!p.isGasGiant) {
      if (refine || jobs.grass) d.scatter.update(p, local, alt, 16);
      if (refine || jobs.nursery || jobs.trees || jobs.voxels) NMS._ff.update(p, local, alt, 16);
      if (refine || jobs.rocks || jobs.rockCells) NMS._rocks.update(p, local, alt, 16);
      if (refine || jobs.plants) NMS._plants.update(p, local, alt, 16);
    }
    if (jobs.pages) d.geometryPages.update(d.camera, innerHeight);
    count++;
  }
  if (p.weatherStream?.ready) {
    // At a jump the live path crossfades a stale forecast for 1.2 real seconds.
    // The full pair for this exact ephemeris is available before presentation.
    const stream = p.weatherStream;
    stream.held = null;
    stream.advance(d.celestialClock.hours + (d.weatherShift || 0), true);
  }
  return count;
}

export async function begin({ shot: s, fps, seed, warmup, samples = 1, shutter = 0.5 }) {
  const d = window.__NMS_CAPTURE__, pipeline = NMS._pipeline;
  d.told = {};
  d.toldAt = undefined;
  d.idle = undefined;
  const spent = { place: wall(), cut: 0, hand: 0, step: 0, gpu: 0, copy: 0, hands: 0 };
  if (!NMS._renderer.isWebGPURenderer) throw Error('Hardware WebGPU required');
  d.hold = true;
  while (!d.manual) await sleep(5);
  const device = NMS._renderer.backend.device;
  if (device.adapterInfo?.isFallbackAdapter || /swiftshader|llvmpipe/i.test(NMS.stats().gpu)) {
    throw Error('Capture requires a hardware adapter');
  }
  await device.queue.onSubmittedWorkDone();
  const i = s.planet ?? 0, p = NMS._planet(i);
  // A game that has already made a shot: its clocks run on. Every sky is laid anew, the first
  // one too: what the game had been showing before is no part of the shot.
  const since = d.since ? d.since + 10 : 100;
  d.universe.planets().forEach((body, k) => {
    if (!d.since && k !== i) return;
    delete body.setWeatherTime;
    NMS.setWeatherFixture(k, null);
    NMS.setCloudsVisible(true, k);
  });
  if (!p || !NMS.teleport(i, 0.2, { dir: s.dir })) throw Error('Invalid planet ' + i);
  NMS.setAdaptiveQualityLocked(true);
  NMS.setTimeFrozen(true);
  NMS.setBuildBudget(80);
  NMS.shipViewDebug.setViewMode('chase');
  NMS.shipVisible(!!s.ship);
  if (s.weather || s.coverage !== undefined || s.high !== undefined) {
    const override = {
      ...(s.coverage === undefined ? {} : { coverage: s.coverage }),
      // (a thin even sheet of ice, which the sun shows through)
      ...(s.high === undefined ? {} : { highMask: s.high, highType: 0.1 }),
    };
    NMS.setWeatherFixture(i, createWeatherFixture(s.weather || 'cumulus', override));
  }
  NMS.setCloudsVisible(s.clouds !== false, i);
  d.universe.skyExposure = s.stars ?? 1;
  // A star is drawn a set number of pixels wide. It keeps the width it has in a picture 1080
  // pixels high: in a finer one it would shrink, and half the sky would be gone at 4K.
  const { starflowUniforms } = await import('/src/starflow.js'), field = starflowUniforms.uViewport.value;
  field.divideScalar(Math.max(1, field.y / 1080));
  if (s.rover) await NMS.rover.load(); else if (d.steer) NMS.rover.stow();
  const base = choreography(d, p, s, seed);
  d.ride = d.steer?.ride;
  // The sky of another hour than the sun's: what was found under one light is kept under the next.
  delete p.setWeatherTime;
  d.weatherShift = s.weatherHours === undefined ? 0 : s.weatherHours - d.hours(0);
  if (d.weatherShift) {
    const set = p.setWeatherTime.bind(p);
    p.setWeatherTime = hours => set(hours + d.weatherShift);
  }
  if (d.flock) {
    if (!d.migration) throw Error('A flock shot needs goose rendering enabled');
    await d.migration.preload();
  }
  d.dt = 1 / fps;
  d.ship.animT = 0;
  d.ship.enginePower = 0.1;
  d.ship.engineSurge = 0;
  d.ship.engineBoostSmoothed = 0;
  d.ship.sweepAngle = 0;
  d.ship.radiatorOpen = 0;
  d.ship.liftOpen = 0;
  const canvas = NMS._renderer.domElement, steps = exposure(fps, samples, shutter);
  const plate = samples > 1 ? exposer(device, innerWidth, innerHeight) : null;
  const pupils = pupil(samples);
  const step = async (index, { at, dt }, k = -1) => {
    // (there and back again, or the last step of a frame lay across the lens from the next)
    d.pupil = k < 0 ? null : pupils[index % 2 ? samples - 1 - k : k];
    const now = index / fps + at, seconds = since + warmup / fps * !!d.since + now;
    d.dt = dt;
    d.t = Math.max(0, now);
    d.settling = index < 0;
    d.clock.elapsedTime = seconds;
    TIME.value = seconds - d.dt;
    // Let water and reflections see the same ephemeris delta on both
    // sides of frame zero. The lens holds its first pose in pre-roll.
    d.celestialClock.hours = d.hours(now);
    // Only this disposable page runs on a frame clock. Timed work slices
    // are finite queues; asynchronous I/O and watchdogs retain wall().
    // Keep reveal deadlines monotone even after a very slow cold boot.
    // Keep the smaller shader clock separate for float precision.
    const stamp = 3600000 + seconds * 1000;
    performance.now = () => stamp;
    d.steer?.step(dt);
    d.updateFrame(stamp);
    const from = wall();
    if (index === -warmup) spent.place = from - spent.place;
    const waits = await settle(d, p, index === -warmup);
    if (index === -warmup) spent.cut = wall() - from;
    if (index === -warmup) pipeline.invalidateTemporalHistory('cinema-cut');
    let drawn = d.renderWorldFrame();
    // A cut to another kind of world may still be compiling its programs in the pre-roll.
    for (const until = wall() + 120000; !drawn && index < 0 && wall() < until;) {
      await sleep(50);
      drawn = d.renderWorldFrame();
    }
    if (!drawn) throw Error('World draw rejected at frame ' + index);
    if (index < 0) {
      const from = wall();
      await hand(d, () => { spent.hands++; d.renderWorldFrame(); }, device);
      spent.hand += wall() - from;
    }
    if (canvas.width !== innerWidth || canvas.height !== innerHeight) throw Error('Canvas resolution mismatch');
    return waits;
  };
  d.tick = async (index, save) => {
    const start = wall();
    let waits = 0;
    if (!plate || index < 0) waits = await step(index, { at: 0, dt: 1 / fps });
    else for (const [k, part] of steps.entries()) {
      const from = wall();
      waits += await step(index, part, k);
      if (save) plate.expose(canvas);
      const drawn = wall();
      await device.queue.onSubmittedWorkDone();
      spent.step += drawn - from;
      spent.gpu += wall() - drawn;
    }
    const from = wall();
    if (save) await d.copy(plate ? plate.print() : canvas, index);
    await device.queue.onSubmittedWorkDone();
    spent.copy += wall() - from;
    if (NMS._renderer._isDeviceLost) throw Error('GPU lost');
    return { index, waits, hours: d.celestialClock.hours, position: d.position, fov: d.fov,
      clearance: d.clearance, orientation: d.orientation,
      speed: d.speed, ms: wall() - start, spent: { step: spent.step, gpu: spent.gpu, copy: spent.copy }, sequence: pipeline.frameState.sequence };
  };
  const roll = wall();
  for (let i = -warmup; i < 0; i++) await d.tick(i, false);
  spent.roll = wall() - roll;
  d.since = since + warmup / fps + s.duration;
  const round = o => Object.fromEntries(Object.entries(o).map(([k, n]) => [k, Math.round(n) / 1000]));
  return { spent: { ...round(spent), hands: spent.hands }, told: round(d.told), base, planet: p.name, radius: p.R, altitude: NMS.stats().alt, gpu: NMS.stats().gpu,
    renderer: 'webgpu', quality: d.profile ? 'cinema' : NMS.stats().quality, baseQuality: NMS.stats().quality,
    shadowSize: pipeline.world.shadow?.size?.[0], voxels: NMS._ff.voxels?.revision,
    cloudSize: pipeline.cloudPass && [pipeline.cloudPass.target.width, pipeline.cloudPass.target.height],
    sun: Math.asin(p.sunDirLocal.dot(v(...s.dir).normalize())) / rad, ready: { ...pending(d, p), ...(undrawn(d) ? { undrawn: undrawn(d) } : {}) } };
}
