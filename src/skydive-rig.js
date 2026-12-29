import * as THREE from 'three';
import { SKYDIVE_RIG_LAYER, BODY_SHADE_LAYER } from './render-layers.js';
import { Canopy, KNOTS } from './skydive/cloth.js';
import { RIBS, ROWS, CHAMBERS, CELLS, HEIGHT, LIP, TAIL } from './skydive/wing.js';
import { BEATS, step, sliderAt, mouthAt } from './skydive/opening.js';
import { Jumper, RISER } from './skydive/jumper.js';
import { wingGeometry, sliderGeometry, sailcloth, SLIDER } from './skydive/wing-mesh.js';
import { rigLight, rigMaterial, loopGeometry, container, bagMesh, pilotChute, wristAltimeter } from './skydive/gear.js';

// The jump rig: everything between the jumper's shoulders and the air.
//
// Two frames. The harness's (`root`: the eye is its origin, y up the back) has
// what is worn. The wing's (`canopy`) is level, turned with the heading, its
// origin halfway between the links: there the cloth is solved, and there all
// that is soft is drawn. On the ground it stays where the feet came down.

const V = THREE.Vector3, Q = THREE.Quaternion, { lerp, clamp } = THREE.MathUtils;
const X = new V(1, 0, 0), Y = new V(0, 1, 0), Z = new V(0, 0, 1);
const TABLE = ROWS * (RIBS + 2);
const BRIDLE = 2.3, LINE = .0030, WORLD = 0;
const STILL = [0, 0], MIDDLE = RIBS >> 1;
const WHITE = [.86, .84, .78], GOLD = [.80, .52, .16], GREY = [.30, .32, .33];
const _a = new V(), _b = new V(), _c = new V(), _d = new V(), _e = new V(), _q = new Q(), _r = new Q(), _m = new THREE.Matrix4();
const segment = new THREE.Object3D();

/** Instances with a place each of their own, so that what moves is known from frame to frame. */
function batch(geometry, material, count) {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.instanceMatrix.array.fill(0);
  mesh.frustumCulled = false;
  return mesh;
}

export function createSkydiveRig() {
  const root = new THREE.Group();
  root.name = 'halcyon-jump-harness';
  root.visible = false;
  const canopy = new THREE.Group(), worn = new THREE.Group();
  root.add(worn, canopy);
  const light = rigLight(), jumper = new Jumper(), cloth = new Canopy();

  // Cloth ------------------------------------------------------------------
  const table = new Float32Array(TABLE * 2 * 4), knots = new THREE.DataTexture(table, ROWS, (RIBS + 2) * 2, THREE.RGBAFormat, THREE.FloatType);
  knots.name = 'jump-wing-knots';
  const sail = sailcloth(), own = { knots: { value: knots }, slot: { value: 0 }, gust: { value: 0 }, run: { value: 0 }, laid: { value: 0 } };
  const fabric = rigMaterial(light, { map: sail, defines: { SAIL: 1 }, side: THREE.DoubleSide, uniforms: own });
  const wing = new THREE.Mesh(wingGeometry(), fabric);
  wing.name = 'nine-cell-ram-air-wing';
  const slider = new THREE.Mesh(sliderGeometry(), fabric);
  slider.name = 'jump-slider'; slider.renderOrder = -1;
  // What is drawn before all else throws no shadow: this one does it for the wing, on the jumper and the ground.
  const shade = new THREE.Mesh(wing.geometry, fabric);
  shade.name = 'jump-wing-shade'; shade.castShadow = true;
  wing.frustumCulled = slider.frustumCulled = shade.frustumCulled = false;

  // Lines, straps, metal -----------------------------------------------------
  const strip = new THREE.BufferGeometry();
  { const p = [], idx = [], n = 10; for (let i = 0; i <= n; i++) { p.push(-1, i / n, 0, 1, i / n, 0); if (i) { const a = i * 2; idx.push(a - 2, a - 1, a, a - 1, a + 1, a); } } strip.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); strip.setIndex(idx); }
  const lines = batch(strip, rigMaterial(light, { defines: { LINES: 1 }, side: THREE.DoubleSide }), 112);
  lines.renderOrder = 2;
  const tape = new THREE.BoxGeometry(1, 1, 1, 6, 1, 1);
  { // rounded selvages: a strap is not a plank
    const p = tape.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) * (1 - .55 * Math.pow(Math.abs(p.getX(i)) * 2, 6))); tape.computeVertexNormals(); }
  const straps = batch(tape, rigMaterial(light, { color: 0x3a4447, defines: { WEBBING: 1 }, roughness: .86, sheen: .28, port: { instanced: true } }), 4 * 5);
  // loose ends at the wrists and the chest strap, that show the wind
  const tails = batch(tape, rigMaterial(light, { color: 0xc9571f, defines: { WEBBING: 1 }, roughness: .82, sheen: .3, side: THREE.DoubleSide, port: { instanced: true } }), 3 * 6);
  const steel = rigMaterial(light, { color: 0xa8ada8, metalness: .88, roughness: .28, sheen: 0, port: { instanced: true } });
  const rings = batch(new THREE.TorusGeometry(1, .15, 8, 24), steel, 14);
  const loop = loopGeometry(), gold = rigMaterial(light, { color: 0xe3a63c, defines: { WEBBING: 1, BAND: 1 }, roughness: .86, sheen: .30, side: THREE.DoubleSide, vertexColors: true });
  const toggles = [-1, 1].map((side) => {
    const mesh = new THREE.Mesh(loop, gold);
    mesh.name = side < 0 ? 'jump-toggle-left' : 'jump-toggle-right';
    mesh.frustumCulled = false;
    return mesh;
  });
  const pack = container(light), bag = bagMesh(light), pilot = pilotChute(light), altimeter = wristAltimeter(light);
  canopy.add(wing, shade, slider, lines, straps, rings, ...toggles, bag, pilot);
  worn.add(pack.root, altimeter.root, tails);

  // The world's lights are not on this layer: what of the explorer is drawn on it is lit by these.
  const sun = new THREE.DirectionalLight(0xffffff, 0), hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 0);
  sun.shadow.useWorldCascades = true;
  Object.assign(sun.shadow.camera, { left: -1.4, right: 1.4, bottom: -1.7, top: 1.1, near: 77, far: 83 });
  const lights = new THREE.Group();
  lights.name = 'jump-lights';
  lights.add(sun, sun.target, hemi);
  root.add(lights);
  let layer = -1;
  function setLayer(next) {
    if (layer === next) return;
    layer = next;
    root.traverse((o) => { o.layers.set(next); });
    for (const l of [sun, hemi]) l.layers.set(SKYDIVE_RIG_LAYER);
    lights.visible = next === SKYDIVE_RIG_LAYER;
    // on the ground it is one of the things that lie there
    canopy.traverse((o) => { if (o.isMesh) o.castShadow = next === WORLD && !o.isInstancedMesh; });
    shade.layers.set(BODY_SHADE_LAYER); shade.castShadow = next !== WORLD;
  }
  setLayer(SKYDIVE_RIG_LAYER);
  root.userData.external = false;

  // ---------------------------------------------------------------------------
  const flat = new Q(), mid = new V(), was = { pull: -1, mode: '' };
  const links = new Float64Array(12), eyes = new Float64Array(12), pulls = new Float64Array(6), brakes = [0, 0];
  const up = [0, 1, 0], right = [1, 0, 0], back = [0, 0, 1];
  const drogue = { p: new V(), v: new V(), open: 0 }, sack = new V(), trail = new V(0, 1, 0), wind = new V(), top = new V();
  const air = { up, right, push: 0, lift: .35, hold: 1, gust: 0, tips: STILL, unfold: 0, spread: 1, blow: null };
  const fallen = { t: 0, points: [0, 1, 2, 3, 4, 5].map(() => ({ p: new V(), v: new V() })), at: new V(), turn: new Q() };
  /** From the harness's axes to the wing's. */
  const soft = (out, p) => out.copy(p).applyQuaternion(flat).sub(mid);
  const knot = (out, r, row) => { const i = (r * ROWS + row) * 3; return out.set(cloth.x[i], cloth.x[i + 1], cloth.x[i + 2]); };

  const put = (n, a, b, wide, tint, hang = 0, way = Y, whip = 0, phase = 0) => {
    const m = lines.instanceMatrix.array, o = n * 16;
    m[o] = a.x; m[o + 1] = a.y; m[o + 2] = a.z; m[o + 3] = wide; m[o + 4] = b.x; m[o + 5] = b.y; m[o + 6] = b.z; m[o + 7] = hang;
    m[o + 8] = way.x; m[o + 9] = way.y; m[o + 10] = way.z; m[o + 11] = whip; m[o + 12] = tint[0]; m[o + 13] = tint[1]; m[o + 14] = tint[2]; m[o + 15] = phase;
  };
  const drop = (n) => { lines.instanceMatrix.array.fill(0, n * 16, n * 16 + 16); };
  /** A piece of strap, its flat side as near as may be to `face`. */
  function strapped(n, a, b, face, wide = .030, thick = .0042, into = straps) {
    _d.subVectors(b, a); const l = _d.length();
    if (l < 1e-5) { into.instanceMatrix.array.fill(0, n * 16, n * 16 + 16); return; }
    _d.divideScalar(l); _e.crossVectors(_d, face).normalize(); const f = _c2.crossVectors(_e, _d);
    _m.makeBasis(_e.multiplyScalar(wide), _d.multiplyScalar(l * 1.02), f.multiplyScalar(thick)).setPosition(_f.addVectors(a, b).multiplyScalar(.5));
    into.setMatrixAt(n, _m);
  }
  function ringed(n, at, axis, size, long = 1) {
    segment.position.copy(at); segment.quaternion.setFromUnitVectors(Z, axis); segment.scale.set(size, size * long, size); segment.updateMatrix(); rings.setMatrixAt(n, segment.matrix);
  }

  function lit(ctl, lf) {
    if (lf) {
      light.vertical.value.copy(lf.worldUp);
      light.sun.value.copy(lf.sunDirectionWorld);
      light.uKeyDir.value.copy(lf.keyDirectionWorld);
      light.uKeyRadiance.value.copy(lf.keyColor).multiplyScalar(lf.keyIntensity * .85);
      light.uSkyZenith.value.copy(lf.skyZenith).multiplyScalar(1.25);
      light.uSkyHorizon.value.copy(lf.skyHorizon).multiplyScalar(1.25);
      light.uSkyHorizonSun.value.copy(lf.skyHorizonSun).multiplyScalar(1.30);
      light.uGroundBounce.value.copy(lf.groundBounce).multiplyScalar(1.35);
      light.uNight.value = lf.night;
      sun.intensity = lf.keyIntensity * (1 - .8 * (ctl.cloud || 0)); sun.color.copy(lf.keyColor);
      const fill = ctl.worldFill;
      hemi.color.copy(fill ? fill.color : lf.shadowTint); hemi.groundColor.copy(fill ? fill.groundColor : lf.groundBounce);
      hemi.intensity = fill ? fill.intensity : .72; hemi.skyMoments = fill?.skyMoments;
    } else {
      light.vertical.value.copy(ctl.posLocal).normalize().applyQuaternion(ctl.planet.frameOrientation);
      if (ctl.planet.sunDirWorld) light.sun.value.copy(ctl.planet.sunDirWorld);
      const day = step(light.vertical.value.dot(light.sun.value), -.14, .28);
      light.uKeyDir.value.copy(light.sun.value);
      light.uKeyRadiance.value.setRGB(2.4, 2.2, 1.9).multiplyScalar(day);
      light.uSkyZenith.value.setRGB(.18, .36, .72).multiplyScalar(day + .04);
      light.uSkyHorizon.value.setRGB(.48, .64, .84).multiplyScalar(day + .05);
      light.uSkyHorizonSun.value.setRGB(.75, .78, .88).multiplyScalar(day + .05);
      light.uGroundBounce.value.setRGB(.14, .15, .12).multiplyScalar(day + .04);
      light.uNight.value = 1 - day;
      sun.intensity = 2 * day; hemi.intensity = .4 * day;
    }
    // (in the axes of the root: a light's place is only the way to it)
    _q.copy(root.quaternion).invert();
    sun.position.copy(light.uKeyDir.value).applyQuaternion(_q).multiplyScalar(80); sun.target.position.set(0, 0, 0);
    hemi.position.copy(light.vertical.value).applyQuaternion(_q);
    light.clock.value = ctl.time % 1000; light.cloud.value = ctl.cloud || 0;
  }

  /**
   * One frame of it. `ctl` is the controller, or what stands for one: phase, pull,
   * time, hang, heading and body (how the wing's and the harness's axes lie in the
   * planet's), velocity in the wing's axes, brakes, tuck, slow, lean, brace, soft...
   */
  function update(ctl, dt, aspect = 16 / 9, frame = null) {
    root.visible = true;
    setLayer(SKYDIVE_RIG_LAYER);
    const external = !!root.userData.external, { pull, hang, time } = ctl;
    root.position.set(0, 0, 0).add(ctl.offset || _zero);
    root.quaternion.copy(ctl.planet.frameOrientation).multiply(ctl.body);
    flat.copy(ctl.heading).invert().multiply(ctl.body);
    canopy.quaternion.copy(flat).invert();
    lit(ctl, frame || ctl.lightingFrame);

    // which way things stream from the jumper, in the wing's axes
    wind.copy(ctl.velocity).negate(); const speed = wind.length();
    if (speed > 1) wind.divideScalar(speed); else wind.copy(Y);
    trail.copy(wind); if (trail.y < .2) trail.setY(.2).normalize();
    const { roll, pitch } = hang;
    _a.set(Math.sin(roll) * Math.cos(pitch), Math.cos(roll) * Math.cos(pitch), Math.sin(pitch));
    if (pull < BEATS.stretch) _a.copy(trail);
    _a.toArray(up);
    _b.set(Math.cos(roll), -Math.sin(roll), 0); _b.applyAxisAngle(_a, -(hang.lag || 0)); _b.toArray(right);
    _c.crossVectors(_b, _a).toArray(back);

    jumper.update({ ...ctl.jump, pull, time, torso: hang.torso, legs: hang.legs, brakeLeft: ctl.brakeLeft, brakeRight: ctl.brakeRight, external,
      toward: _d.copy(_a).applyQuaternion(_q.copy(flat).invert()), wide: Math.min(1, aspect / 1.38), stride: pull < 0 ? time : undefined });
    mid.copy(jumper.mid).applyQuaternion(flat);
    canopy.position.copy(jumper.mid);
    for (let i = 0; i < 4; i++) soft(_a, jumper.links[i]).toArray(links, i * 3);

    const flying = pull >= BEATS.stretch, s = flying ? sliderAt(pull) : 1;
    const parked = step(pull, BEATS.toggles[1], BEATS.toggles[1] + 1.1);
    rail(s, parked, time);
    brakes[0] = ctl.brakeLeft; brakes[1] = ctl.brakeRight;
    for (let i = 0; i < 2; i++) soft(_a, jumper.rings[i]).toArray(pulls, i * 3);
    if (flying) {
      if (was.pull < BEATS.stretch || was.mode !== 'air') { cloth.ground = null; cloth.slack = false; if (pull < BEATS.toggles[1]) cloth.bundle(up, HEIGHT - .45, right); else cloth.spread(); }
      cloth.rig(links, eyes, pulls, brakes);
      for (let c = 0; c < CHAMBERS; c++) cloth.mouth[c] = mouthAt(pull, Math.abs((c + .5) / CELLS - 1), c >= CELLS);
      const early = 1 - step(pull, BEATS.slips[2], BEATS.tips[1] + .65);
      air.push = lerp(clamp(.42 + .055 * speed, .5, 1.06), 1.1, early);
      air.lift = .35 + 1.9 * early + .5 * (ctl.shock || 0); air.hold = 1; air.heap = air.gather = 0; air.gust = clamp(.16 + (ctl.gust || 0) + .9 * early, 0, 1.4);
      air.tips = ctl.tips || STILL; air.unfold = 1 - step(pull, 2.95, 3.35); air.spread = .36 + .64 * Math.pow(1 - s, .8); air.blow = null;
      if (dt > 0) cloth.advance(dt, air);
      own.gust.value = air.gust; own.laid.value = 0; own.run.value = (own.run.value + dt * 9) % (Math.PI * 200);
    }
    wing.visible = slider.visible = shade.visible = flying;
    drogueUp(dt, pull, speed, time);
    publish(s, parked, time, dt);
    const n = web(pull, time);
    riders(n, time, pull);
    streaming(time, speed);
    pack.root.position.copy(jumper.pelvis); pack.root.quaternion.copy(jumper.pelvisQ); pack.root.visible = external;
    pack.set(pull < 0 ? 0 : step(pull, BEATS.catch, BEATS.bag + .05), time, pull > BEATS.grip);
    altimeter.root.visible = tails.visible = true;
    altimeter.root.position.copy(jumper.grips[0].p); altimeter.root.quaternion.copy(jumper.grips[0].q);
    altimeter.needle.rotation.z = -Math.PI * 2 * Math.min(Math.max(0, ctl.agl) / 12000, .995);
    canopy.visible = pull >= 0;
    lines.instanceMatrix.needsUpdate = straps.instanceMatrix.needsUpdate = rings.instanceMatrix.needsUpdate = true;
    was.pull = pull; was.mode = 'air';
  }

  // The slider's four rings: up the lines under the cloth, down against the links.
  function rail(s, parked, time) {
    // (its rings ride in by a sixth, and the wind fills it like a sail)
    const along = .13 + s * (HEIGHT - .68), open = Math.min(1, .35 + s * 5), wide = lerp(.225, SLIDER.wide * .42, open), deep = lerp(lerp(.20, .055, parked), SLIDER.deep * .42, open);
    // (it lies against the cloth over it, not in it: an unfilled wing hangs down in the middle)
    let under = Infinity;
    if (s > .02) for (let r = MIDDLE - 2; r <= MIDDLE + 2; r++) for (let k = 7; k < ROWS; k++) { const n = (r * ROWS + k) * 3; under = Math.min(under, up[0] * cloth.x[n] + up[1] * cloth.x[n + 1] + up[2] * cloth.x[n + 2]); }
    const high = Math.max(.13, Math.min(along, under - .22));
    for (let i = 0; i < 4; i++) {
      const x = (i < 2 ? -1 : 1) * wide, z = (i % 2 ? 1 : -1) * deep + .10 * parked, y = high + .012 * Math.sin(time * 19 + i * 2) * (1 - s);
      for (let j = 0; j < 3; j++) eyes[i * 3 + j] = right[j] * x + up[j] * y + back[j] * z;
    }
  }

  function publish(s, parked, time, dt) {
    if (dt > 0 || !publish.done) own.slot.value = 1 - own.slot.value;
    publish.done = true;
    let o = own.slot.value * TABLE * 4;
    const { x, fill } = cloth;
    for (let r = 0, i = 0; r < RIBS; r++) { const f = fill[Math.min(r, CHAMBERS - 1)]; for (let k = 0; k < ROWS; k++, i += 3, o += 4) { table[o] = x[i]; table[o + 1] = x[i + 1]; table[o + 2] = x[i + 2]; table[o + 3] = f; } }
    for (let e = 0; e < 2; e++) for (let k = 0; k < ROWS; k++, o += 4) {
      const a = e * 6, b = a + 3, t = Math.min(1, k / TAIL), flap = Math.sin(Math.PI * t) * (.09 * s + (.012 + .024 * (1 - s)) * Math.sin(time * 23 + k * .85 + e * 1.8) * (1 - .6 * parked));
      for (let j = 0; j < 3; j++) table[o + j] = eyes[a + j] + (eyes[b + j] - eyes[a + j]) * t + up[j] * flap;
      table[o + 3] = 1 - .7 * parked;
    }
    knots.needsUpdate = true;
  }

  // The pilot chute goes with the wind, on its bridle; the bag comes after it.
  function drogueUp(dt, pull, speed, time) {
    const { p, v } = drogue;
    if (pull < BEATS.grip) { pilot.visible = bag.visible = false; return; }
    pilot.visible = true;
    const out = step(pull, BEATS.bag, BEATS.stretch) , run = out * out * .35 + out * .65;
    // where its bridle is made fast: to the pin, the bag on its way, or the top of the wing
    if (pull < BEATS.stretch) {
      soft(top, _a.set(0, .02, .30).applyQuaternion(jumper.pelvisQ).add(jumper.pelvis));
      top.addScaledVector(trail, run * (HEIGHT + .45));
      _b.fromArray(right); top.addScaledVector(_b, .10 * Math.sin(run * 19) * out * (1 - out) * 4);
      sack.copy(top);
    } else knot(top, CELLS, 3);
    if (pull < BEATS.throw) {
      soft(p, jumper.palms[1]); p.addScaledVector(trail, .03); v.set(3.4, 1.0, 1.2); drogue.open = 0;
    } else {
      const blow = Math.min(speed * .5, 26) + 3, full = step(pull, BEATS.throw + .06, BEATS.catch + .06);
      let left = Math.min(dt, .1);
      while (left > 1e-5) {
        const h = Math.min(left, 1 / 120); left -= h;
        const grip = lerp(3.2, 9, full);
        _a.copy(pull < BEATS.stretch ? trail : _b.fromArray(up).lerp(wind, .55).normalize()).multiplyScalar(blow).sub(v);
        v.addScaledVector(_a, 1 - Math.exp(-grip * h));
        v.x += h * 9 * Math.sin(time * 7.1) * full; v.z += h * 9 * Math.cos(time * 5.7) * full;
        p.addScaledVector(v, h);
        _a.subVectors(p, top); const l = _a.length(), most = BRIDLE;
        if (l > most) { _a.divideScalar(l); p.copy(top).addScaledVector(_a, most); v.addScaledVector(_a, -Math.max(0, v.dot(_a))); }
      }
      // it folds up behind an open wing, or it would hold it back
      drogue.open = full * (1 - .72 * step(pull, BEATS.slips[2], BEATS.tips[1] + .4));
    }
    const held = pull < BEATS.throw ? 1 : 0, o = drogue.open;
    _a.subVectors(p, top); if (_a.lengthSq() < 1e-6) _a.copy(trail);
    pilot.position.copy(p); pilot.quaternion.setFromUnitVectors(Y, held ? _b.copy(trail).add(_c.set(.6, 0, 0)).normalize() : _a.normalize());
    const r = held ? .055 : lerp(.085, .42, o), tall = held ? .10 : lerp(.24, .40, o), beat = 1 + .05 * Math.sin(time * 31) * (1 - held);
    pilot.scale.set(r * beat, tall, r / beat);
    bag.visible = pull >= BEATS.bag;
    if (bag.visible) {
      if (pull >= BEATS.stretch) sack.lerpVectors(top, p, .46);
      bag.position.copy(sack); bag.quaternion.setFromUnitVectors(Y, _a).multiply(_q.setFromAxisAngle(Y, .5 * Math.sin(time * 6))).multiply(_r.setFromAxisAngle(Z, .35 * Math.sin(run * 19 + 1) * (1 - step(pull, BEATS.stretch, BEATS.stretch + .2))));
    }
  }

  // Every line there is. A line that is longer than its way hangs, and whips.
  function web(pull, time) {
    let n = 0;
    const flying = pull >= BEATS.stretch, shiver = .0016 + .012 * step(pull, BEATS.stretch, BEATS.stretch + .02) * (1 - step(pull, BEATS.stretch, BEATS.tips[1] + .4));
    if (!flying) {
      // Out of the bag's stows they come group by group, bowed by the wind till each is drawn straight.
      const paid = step(pull, BEATS.bag, BEATS.stretch);
      for (let i = 0; i < 20; i++) {
        const link = i % 4, k = Math.floor(i / 4);
        if (pull < BEATS.bag) { drop(n++); continue; }
        _a.fromArray(links, link * 3); _b.copy(sack); _c.fromArray(right); _b.addScaledVector(_c, (k - 2) * .05 + (link < 2 ? -.02 : .02));
        const slack = (1 - step(pull, BEATS.bag + .06 + k * .055, BEATS.bag + .22 + k * .045)) * .55 * paid;
        _d.set(Math.sin(i * 2.4) * .8, .1, Math.cos(i * 1.7)).normalize();
        put(n++, _a, _b, LINE, WHITE, slack, _d, .02 + .10 * slack, time * 38 + i * 1.9);
      }
      while (n < 94) drop(n++);
    } else {
      for (let side = 0; side < 2; side++) for (let half = 0; half < 2; half++) {
        const link = side * 2 + half;
        for (let q = 0; q < 5; q++) {
          const r = side ? RIBS - 1 - q * 2 : q * 2;
          _a.fromArray(links, link * 3); _c.fromArray(eyes, link * 3);
          _e.fromArray(right); _a.addScaledVector(_e, (q - 2) * .0045); _c.addScaledVector(_e, (q - 2) * .004);
          put(n++, _a, _c, LINE, WHITE, 0, Y, shiver * .3, time * 31 + q);
          knot(_d, r, LIP + (half ? 3 : 1)); knot(_e, r, LIP + (half ? 4 : 2));
          _b.addVectors(_d, _e).multiplyScalar(.5).sub(_c).multiplyScalar(.60).add(_c);
          const l = cloth.lines[lineOf(r, half ? 2 : 0)], spare = Math.max(0, l.reach - _f.subVectors(_d, _c).length());
          const hang = Math.min(.5, Math.sqrt(.375 * spare * Math.max(.1, l.reach)));
          put(n++, _c, _b, LINE, WHITE, hang * .6, wind, shiver, time * 34 + q * 1.7 + link);
          put(n++, _b, _d, LINE * .86, WHITE, hang * .3, wind, shiver * .5, time * 41 + q);
          put(n++, _b, _e, LINE * .86, WHITE, hang * .3, wind, shiver * .5, time * 37 + q);
        }
      }
      for (let side = 0; side < 2; side++) {
        _a.fromArray(pulls, side * 3);
        // through the slider's rear ring, up to where the line parts for the tail
        _b.fromArray(eyes, side * 6 + 3); const b = brakes[side];
        put(n++, _a, _b, LINE, GOLD, .03 * (1 - b), wind, shiver, time * 29 + side);
        _c.set(0, 0, 0); for (let q = 0; q < 4; q++) _c.add(knot(_d, side ? RIBS - 1 - q * 2 : q * 2, TAIL)); _c.multiplyScalar(.25);
        _e.lerpVectors(_b, _c, .56);
        const bow = Math.max(.02, .30 * (1 - b * 1.4));
        put(n++, _b, _e, LINE, GOLD, bow * .55, wind, shiver, time * 27 + side * 2);
        // (the bow of the line below it draws the parting back too)
        for (let q = 0; q < 4; q++) put(n++, _e, knot(_d, side ? RIBS - 1 - q * 2 : q * 2, TAIL), LINE * .8, GOLD, bow * .25, wind, shiver, time * 33 + q);
      }
    }
    if (pull >= BEATS.throw) {
      const taut = step(pull, BEATS.catch - .04, BEATS.catch + .05);
      _a.copy(top); _b.copy(pull >= BEATS.bag ? sack : drogue.p);
      if (pull >= BEATS.bag) put(n++, _a, _b, .022, GREY, .05, wind, .03, time * 21); else drop(n++);
      put(n++, pull >= BEATS.bag ? _b : _a, _c.copy(drogue.p).addScaledVector(_d.subVectors(drogue.p, top).normalize(), -.32 * Math.max(.4, drogue.open)), .022, GREY, .35 * (1 - taut) + .03, _d.set(.6, .2, .7).normalize(), .02 + .05 * (1 - taut), time * 25);
    } else { drop(n++); drop(n++); }
    return n;
  }
  const lineOf = (r, row) => { let k = lineAt.get(r * 4 + row); if (k === undefined) { k = cloth.lines.findIndex((l) => l.rib === r && l.row === row); lineAt.set(r * 4 + row, k); } return k; };
  const lineAt = new Map();

  // Risers, their rings, the links and the loops, and the lines from the loops.
  function riders(n, time, pull) {
    const flap = pull < BEATS.stretch ? 1 : 0;
    _n.set(0, 0, 1).applyQuaternion(flat);
    let r = 0;
    for (let i = 0; i < 2; i++) {
      soft(_p, jumper.anchors[i]);
      for (let k = 0; k < 2; k++) {
        const link = _l.fromArray(links, (i * 2 + k) * 3);
        for (let j = 0; j < 5; j++) {
          const bow = (t) => _o.lerpVectors(_p, link, t).addScaledVector(_n, (k ? 1 : -1) * .014 * Math.sin(Math.PI * Math.min(1, t * 1.6)) * (1 - t) + flap * .05 * Math.sin(Math.PI * t) * Math.sin(time * 27 + t * 5 + i));
          strapped((i * 2 + k) * 5 + j, _g.copy(bow(j / 5)), _h.copy(bow((j + 1) / 5)), _n);
        }
        ringed(r++, link, _d.fromArray(right), .0105, 1.6);
      }
      // three rings, each through the next, that let the riser go
      _d.subVectors(_l.fromArray(links, i * 6 + 3), _p).normalize();
      for (const [at, size] of [[-.004, .0215], [.026, .0155], [.048, .0105]]) ringed(r++, _g.copy(_p).addScaledVector(_d, at).addScaledVector(_n, -.012), _h.copy(_n).addScaledVector(_d, .35).normalize(), size);
      ringed(r++, soft(_g, jumper.rings[i]).addScaledVector(_n, -.004), _d, .009);
      const toggle = toggles[i];
      toggle.visible = true;
      loopAt(toggle, i);
      // the line from the loop's eye to its ring
      _g.set(0, .099, 0).applyQuaternion(toggle.quaternion).add(toggle.position);
      put(n + i, _g, _o.fromArray(pulls, i * 3), LINE * 1.1, GOLD, jumper.held[i] ? 0 : .2 * _g.distanceTo(_o), _n, .0012, time * 23 + i);
    }
    for (let k = n + 2; k < 112; k++) drop(k);
    while (r < 14) { rings.instanceMatrix.array.fill(0, r * 16, r * 16 + 16); r++; }
  }

  // A short end of tape at each wrist and one at the chest: they stand in the stream and beat.
  function streaming(time, speed) {
    const blow = Math.min(1, speed / 30), w = 24 + 14 * blow;
    _q.copy(flat).invert(); _w.copy(trail).applyQuaternion(_q);
    for (let i = 0; i < 3; i++) {
      const g = jumper.grips[i];
      if (g) { _p.set(i ? -.026 : .026, .004, .030).applyQuaternion(g.q).add(g.p); _n.set(0, 1, 0).applyQuaternion(g.q); } else { _p.lerpVectors(jumper.anchors[0], jumper.anchors[1], .55).add(_n.set(0, -.20, -.045).applyQuaternion(jumper.pose.pelvisQ)); _n.set(1, 0, 0); }
      // hanging, when there is no wind to speak of
      _o.copy(_w).multiplyScalar(.15 + 1.2 * blow); _o.y -= .55 * (1 - blow); _o.normalize();
      _u.crossVectors(_o, _n).normalize(); _x.crossVectors(_u, _o);
      _g.copy(_p);
      for (let j = 0; j < 6; j++) {
        const t = (j + 1) / 6, beat = Math.sin(time * w - t * 5.2 + i * 2.1) + .5 * Math.sin(time * w * 1.7 - t * 8 + i);
        _h.copy(_p).addScaledVector(_o, t * .085 * (1 - .10 * blow)).addScaledVector(_x, (.016 * blow + .002) * t * beat);
        strapped(i * 6 + j, _g, _h, _x, .013, .0018, tails); _g.copy(_h);
      }
    }
    tails.instanceMatrix.needsUpdate = true;
  }

  // In the fist, its bar across the palm and its eye toward the ring; or stowed on the riser.
  function loopAt(toggle, i) {
    const held = jumper.held[i], g = jumper.grips[i];
    _q.copy(flat).multiply(g.q);
    if (held) soft(toggle.position, jumper.palms[i]); else soft(toggle.position, jumper.stows[i]);
    _u.fromArray(pulls, i * 3).sub(toggle.position).normalize();
    if (held) { _x.set(1, 0, 0).applyQuaternion(_q); } else _x.fromArray(right);
    _x.addScaledVector(_u, -_x.dot(_u)).normalize();
    _y.crossVectors(_x, _u);
    // (it is stiff, and with the arms up it stands along the fingers before the line bends it over)
    if (held) { const b = i ? brakes[1] : brakes[0]; _u.lerp(_y.set(0, .35, -1).normalize().applyQuaternion(_q), .72 * (1 - step(b, .1, .7))).normalize(); _x.addScaledVector(_u, -_x.dot(_u)).normalize(); _y.crossVectors(_x, _u); }
    toggle.quaternion.setFromRotationMatrix(_m.makeBasis(_x, _u, _y));
    // (on its stow it is folded flat along the riser)
    const open = held ? 1 : jumper.reaching[i]; toggle.scale.set(lerp(.26, 1, open), 1, lerp(.9, 1, open));
  }

  // On the ground ---------------------------------------------------------------
  /**
   * The feet are down. From here the wing's frame stays where it is: `origin` is the
   * ground under the feet in it. `ground(x, z)` is how high the ground is there.
   */
  function touchdown({ ground, water = false, drift = null, carry = null }) {
    const lift = _a.copy(jumper.mid).applyQuaternion(flat);
    // from halfway between the links to the feet
    const down = 1.70 + lift.y, dx = lift.x, dz = lift.z, { x, v } = cloth, go = carry || _zero;
    for (let i = 0; i < KNOTS * 3; i += 3) { x[i] += dx; x[i + 1] += down; x[i + 2] += dz; v[i] += go.x; v[i + 1] += go.y; v[i + 2] += go.z; }
    fallen.t = 0; fallen.water = water; fallen.shift = new V(dx, down, dz);
    fallen.feet = new V(0, 1.70, 0);
    for (let i = 0; i < 4; i++) { fallen.points[i].p.fromArray(links, i * 3).add(fallen.shift); fallen.points[i].v.set(0, 0, 0); }
    for (let i = 0; i < 2; i++) { soft(fallen.points[4 + i].p, jumper.anchors[i]).add(fallen.shift); fallen.points[4 + i].v.set(0, 0, 0); }
    drogue.p.add(fallen.shift); drogue.v.add(go);
    fallen.loops = toggles.map((o) => ({ p: o.position.clone().add(fallen.shift), q: o.quaternion.clone() }));
    cloth.sea = null; fallen.ground = ground; fallen.drift = drift || new V(.4, 0, 1); fallen.let = false;
    cloth.ground = ground; was.mode = 'ground';
  }

  /** `eye`: where the jumper's eye now is from the feet's landing place, in the wing's frame. */
  function lie(dt, { eye, body, place, turn, time, lightingFrame = null, ctl }) {
    root.visible = canopy.visible = true;
    setLayer(WORLD);
    root.position.copy(place); root.quaternion.copy(turn);
    canopy.position.set(0, 0, 0); canopy.quaternion.identity(); flat.identity(); mid.set(0, 0, 0);
    lit(ctl, lightingFrame);
    fallen.t += dt;
    const { t, points, ground, drift } = fallen, letGo = t > LET_GO;
    // the harness goes with the shoulders until it is let go of, and then it drops
    for (let i = 0; i < 2; i++) {
      const p = points[4 + i];
      if (!letGo) { _a.copy(jumper.anchors[i]).applyQuaternion(body).add(eye); p.v.subVectors(_a, p.p).divideScalar(Math.max(dt, 1e-3)).clampLength(0, 4); p.p.copy(_a); }
    }
    for (let left = Math.min(dt, .1); left > 1e-5; left -= 1 / 120) {
      const h = Math.min(left, 1 / 120);
      points.forEach((q, i) => {
        if (i > 3 && !letGo) return;
        q.v.y -= 9.8 * h; q.v.multiplyScalar(Math.exp(-(i > 3 ? .6 : 2.2) * h));
        // the lines draw the links after the wing while there is any air in it
        if (i < 4) { knot(_a, i < 2 ? 4 : 14, LIP + 2).sub(q.p); const l = _a.length(); if (l > HEIGHT * .98) q.v.addScaledVector(_a, (l - HEIGHT * .98) / l * 60 * h); }
        q.p.addScaledVector(q.v, h);
        const y = ground(q.p.x, q.p.z) + (i > 3 ? .07 : .015);
        if (q.p.y < y) { q.p.y = y; q.v.y = Math.max(0, q.v.y); q.v.x *= Math.exp(-30 * h); q.v.z *= Math.exp(-30 * h); }
      });
      for (let i = 0; i < 4; i++) hold(points[i], points[4 + (i >> 1)], RISER, i > 3 || !letGo);
      if (letGo) hold(points[4], points[5], .27, false);
      hold(points[0], points[1], .10, false); hold(points[2], points[3], .10, false);
    }
    points.slice(0, 4).forEach((q, i) => { q.p.toArray(links, i * 3); });
    for (let i = 0; i < 12; i++) eyes[i] = links[i];
    // The air goes out of it by the mouths, from one tip to the other; a gust lifts a cell or two again.
    const gust = Math.max(0, Math.sin(time * .83 + 1.1) * Math.sin(time * .37)) * step(t, 3, 4.5) * (fallen.water ? 0 : 1), breath = 1 - step(t, .12, 1.0);
    rig.stirring = gust;
    const strong = .55 + .45 * gust, from = drift.x < 0 ? 0 : 1;
    for (let c = 0; c < CHAMBERS; c++) {
      const late = .55 * Math.abs(c / (CHAMBERS - 1) - from);
      cloth.mouth[c] = 1 - step(t, .05 + late, .42 + late) + gust * .34 * Math.max(0, Math.sin(c * .7 + Math.floor(time * .13) * 2.1));
    }
    cloth.slack = true; cloth.links.set(links);
    // (going on ahead, nothing holds it back but the lines)
    const ahead = drift.z < 0 ? 1 : 0, glide = 1 - step(t, .9, 2.0);
    _b.set(0, 1, 0).addScaledVector(drift, .8 * t).normalize().toArray(up);
    air.push = 1; air.lift = .16 * breath * breath; air.hold = (ahead ? 0 : .25) * breath * breath; air.gust = .5; air.tips = STILL; air.unfold = 0; air.blow = _blow;
    air.heap = step(t, .7, 1.8) * (1 - .35 * step(t, 3, 12)); air.gather = step(t, .25, .7) * (1 - step(t, 1.7, 2.6));
    const away = (ahead ? 9.5 * glide : 3.2 * breath) + .7 * strong * (1 - .8 * step(t, 4, 9));
    _blow[0] = drift.x * Math.min(away, 3); _blow[2] = drift.z * away;
    // (settled, and no gust: it need not be solved)
    if (fallen.water) cloth.ride(ground);
    if (t < 7 || gust > .01) cloth.advance(dt, air);
    own.gust.value = .15 * (1 - step(t, 2, 5)) + .6 * gust; own.laid.value = step(t, .7, 1.6);
    // (the pleats run only as long as there is wind in them)
    own.run.value = (own.run.value + dt * 9 * Math.max(1 - step(t, .8, 2.4), .7 * gust)) % (Math.PI * 200);
    wing.visible = true; slider.visible = shade.visible = false;
    drogueLies(dt);
    publish(0, 1, time, dt);
    lieLines();
    for (const o of toggles) o.visible = true;
    pack.root.visible = letGo; altimeter.root.visible = tails.visible = false;
    if (letGo) {
      if (!fallen.let) { fallen.let = true; for (const i of [4, 5]) { points[i].v.set(0, 0, 0).addScaledVector(_a.set(0, 0, 1).applyQuaternion(body), 1.0); } }
      _a.addVectors(points[4].p, points[5].p).multiplyScalar(.5);
      _x.subVectors(points[5].p, points[4].p).setY(0).normalize(); _y.set(0, 1, 0); _u.crossVectors(_x, _y);
      // it lands on its back pad and stays so
      const laid = step(t, LET_GO, LET_GO + .55);
      pack.root.quaternion.setFromRotationMatrix(_m.makeBasis(_x, _u.clone().negate().lerp(_y, 1 - laid).normalize(), _y.clone().lerp(_u, 1 - laid).normalize()));
      pack.root.position.copy(_a).sub(_g.set(0, .16, .20).applyQuaternion(pack.root.quaternion)); pack.set(1, 0, true);
      pack.root.position.y = Math.max(pack.root.position.y, ground(_a.x, _a.z) - .10);
    }
    lines.instanceMatrix.needsUpdate = straps.instanceMatrix.needsUpdate = rings.instanceMatrix.needsUpdate = true;
    was.pull = 9;
    return t;
  }
  const LET_GO = .95, _blow = [0, 0, 0];

  function hold(a, b, l, fixed) {
    _a.subVectors(a.p, b.p); const d = _a.length();
    if (d <= l || d < 1e-6) return;
    _a.multiplyScalar((d - l) / d * (fixed ? 1 : .5)); a.p.sub(_a); if (!fixed) b.p.add(_a);
  }

  function drogueLies(dt) {
    const { p, v } = drogue; knot(top, CELLS, 3);
    v.y -= 9.8 * dt; v.multiplyScalar(Math.exp(-3 * dt)); p.addScaledVector(v, Math.min(dt, .05));
    _a.subVectors(p, top); const l = _a.length(); if (l > BRIDLE) p.copy(top).addScaledVector(_a, BRIDLE / l);
    const y = fallen.ground(p.x, p.z) + .06; if (p.y < y) { p.y = y; v.set(0, 0, 0); }
    pilot.position.copy(p); pilot.scale.set(.10, .22, .06); pilot.quaternion.setFromUnitVectors(Y, _a.setY(Math.min(_a.y, .2)).normalize());
    sack.lerpVectors(top, p, .46); sack.y = Math.max(sack.y, fallen.ground(sack.x, sack.z) + .05);
    bag.position.copy(sack); bag.quaternion.setFromUnitVectors(Z, Y); pilot.visible = bag.visible = true;
  }

  function lieLines() {
    let n = 0;
    const slackest = (l, d) => Math.min(.9, Math.sqrt(.375 * Math.max(0, l - d) * Math.max(l, .1)));
    const low = _w.set(0, -1, 0);
    // (a slack line lies along the ground: it bows as far as that, and sideways)
    const laid = (a, b, l, wide, tint, k) => {
      const d = _f.subVectors(b, a).length(), hang = slackest(l, d), room = Math.max(0, Math.min(a.y, b.y) - fallen.ground((a.x + b.x) / 2, (a.z + b.z) / 2) - .01);
      const fall = Math.min(hang, room), aside = Math.sqrt(Math.max(0, hang * hang - fall * fall)) * .5;
      _d2.copy(low).multiplyScalar(fall).addScaledVector(_x.set(-_f.z, 0, _f.x).normalize(), aside * Math.sin(k * 2.4)); const h = _d2.length();
      put(n++, a, b, wide, tint, h, h > 1e-4 ? _d2.divideScalar(h) : low, h * .05, k * 1.7);
    };
    for (let side = 0; side < 2; side++) for (let half = 0; half < 2; half++) for (let q = 0; q < 5; q++) {
      const r = side ? RIBS - 1 - q * 2 : q * 2, l = cloth.lines[lineOf(r, half ? 2 : 0)];
      _p.fromArray(links, (side * 2 + half) * 3); knot(_g, r, LIP + (half ? 3 : 1)); knot(_h, r, LIP + (half ? 4 : 2));
      _o.addVectors(_g, _h).multiplyScalar(.5).sub(_p).multiplyScalar(.60).add(_p); _o.y = Math.max(_o.y - .1, fallen.ground(_o.x, _o.z) + .01);
      laid(_p, _o, l.full * .6, LINE, WHITE, n); laid(_o, _g, l.full * .4, LINE * .86, WHITE, n); laid(_o, _h, l.full * .4, LINE * .86, WHITE, n);
    }
    for (let side = 0; side < 2; side++) {
      _p.fromArray(links, side * 6 + 3); _o.set(0, 0, 0); for (let q = 0; q < 4; q++) _o.add(knot(_g, side ? RIBS - 1 - q * 2 : q * 2, TAIL)); _o.multiplyScalar(.25).lerp(_p, .44); _o.y = Math.max(_o.y - .1, fallen.ground(_o.x, _o.z) + .01);
      laid(_p, _o, 2.6, LINE, GOLD, n); for (let q = 0; q < 4; q++) laid(_o, knot(_g, side ? RIBS - 1 - q * 2 : q * 2, TAIL), 2, LINE * .8, GOLD, n);
      // the loop is let go of, and the line whips it up to its ring
      const t = toggles[side], from = fallen.loops[side], flown = step(fallen.t, .02, .30); t.position.lerpVectors(fallen.points[4 + side].p, _p, .7); _u.subVectors(_p, fallen.points[4 + side].p).normalize(); _x.set(1, 0, 0).addScaledVector(_u, -_u.x).normalize(); t.quaternion.setFromRotationMatrix(_m.makeBasis(_x, _u, _y.crossVectors(_x, _u)));
      if (flown < 1) { t.position.lerpVectors(from.p, _g.copy(t.position), flown); t.quaternion.slerpQuaternions(from.q, _q.copy(t.quaternion), flown); }
    }
    put(n++, top, sack, .022, GREY, .02, low, 0, 0); put(n++, sack, drogue.p, .022, GREY, .02, low, 0, 0);
    while (n < 112) drop(n++);
    let r = 0;
    for (let i = 0; i < 4; i++) {
      const a = fallen.points[4 + (i >> 1)].p, b = _l.fromArray(links, i * 3);
      for (let j = 0; j < 5; j++) strapped(i * 5 + j, _g.lerpVectors(a, b, j / 5), _h.lerpVectors(a, b, (j + 1) / 5), Y);
      ringed(r++, b, X, .0105, 1.6);
    }
    while (r < 14) { rings.instanceMatrix.array.fill(0, r * 16, r * 16 + 16); r++; }
  }

  function dispose() {
    const resources = new Set([sail, altimeter.dial, knots]);
    root.traverse((o) => {
      if (!o.isMesh) return;
      resources.add(o.geometry);
      resources.add(o.material);
      if (o.isInstancedMesh) resources.add(o);
    });
    for (const resource of resources) resource.dispose();
  }
  // (stirring: how hard a gust has hold of the wing on the ground)
  const rig = { root, canopy, jumper, cloth, lights, toggles, drogue, fallen, light, stirring: 0, update, touchdown, lie, dispose, setLayer };
  return rig;
}

const _zero = new V(), _f = new V(), _c2 = new V(), _n = new V(), _p = new V(), _l = new V(), _o = new V(), _g = new V(), _h = new V(), _u = new V(), _x = new V(), _y = new V(), _w = new V(), _d2 = new V();
