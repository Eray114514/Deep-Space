// How a race looks: gates that light up down the hill, ramps, those who ride along and the
// bands of light they leave. Everything stands where the course has it, on the snow as it is
// drawn; nothing here has a say in how the race goes.
import * as THREE from 'three';
import { liteCloudNoiseTexture } from '../../cloud/lite-cloud-noise.js';
import { webgpuPort } from '../../webgpu/registry.js';
import { ACROSS, Rider } from '../board/stance.js';
import { Pose, Rig } from '../explorer/rig.js';
import { EXTRA, bladesForm, ghostForms, lineForm, rampForm, veilForm } from './forms.js';

const V = THREE.Vector3, Q = THREE.Quaternion, { clamp, damp, lerp } = THREE.MathUtils, { PI, abs, cos, hypot, max, min, sin } = Math;
const V4 = (...n) => ({ value: new THREE.Vector4(...n) });
// Where to go next is the one warm thing on the hill; what comes after it is cold, and half as bright; the last is white and gold.
const GLASS = [.010, .013, .018], NEXT = { tint: [1.0, .33, .045], deep: GLASS }, LATER = { tint: [.36, .62, 1.0], deep: GLASS }, LAST = { tint: [1.0, .66, .26], deep: GLASS }, MISSED = { tint: [.75, .10, .08], deep: GLASS };
export const LIGHTS = [[.00, .62, .46], [1.0, .06, .32], [.34, .12, 1.0], [1.0, .44, .01], [.18, .66, .03]];     // of those who ride along
const ROWS = 72, STEP = .6, STAYS = 1.3;           // of a band: how many cuts, metres between them, seconds it lasts
const NEAR = 15;                                   // metres within which one is drawn with every seam
const _a = new V(), _b = new V(), _q = new Q(), _one = new V(1, 1, 1);

/** What one thing of light is made of: the same program for all of it. */
function lightMaterial(double) {
  const m = new THREE.ShaderMaterial({ uniforms: { uTint: V4(), uDeep: V4(), uState: V4(), uPlace: V4(), uKind: V4(), uSun: V4(), uSky: V4(), uNoise: { value: liteCloudNoiseTexture() } }, transparent: true, depthWrite: false, side: double ? THREE.DoubleSide : THREE.FrontSide, blending: THREE.CustomBlending, premultipliedAlpha: true });
  m.name = 'race-light'; webgpuPort('race-light')?.(m); return m;
}
function ghostMaterial(solid) {
  const m = new THREE.ShaderMaterial({ uniforms: { uTint: V4(), uSun: V4(), uState: V4(), uNoise: { value: liteCloudNoiseTexture() } }, transparent: true, depthWrite: solid, blending: THREE.CustomBlending, premultipliedAlpha: true });
  m.name = solid ? 'race-ghost-depth' : 'race-ghost'; webgpuPort(m.name)?.(m); return m;
}

/** Somebody made of light: how they stand is told by what they do (Dummy), and that by the same body as the player's. */
/** What is ridden there: who stands on it, the way they do, and how many bones it has of its own; lays(rider, bones): where those are. */
const BOARDER = { Rider, across: ACROSS, extra: EXTRA, lays: null };
export class Ghost {
  constructor(show, forms, on = BOARDER) {
    this.show = show; this.forms = forms; this.on = on; this.rig = new Rig(); this.pose = new Pose(); this.rider = new on.Rider(); this.root = new THREE.Group(); this.root.name = 'race-rival'; this.root.visible = false;
    this.extra = Array.from({ length: on.extra }, () => { const b = new THREE.Bone(); b.matrixAutoUpdate = false; return b; }); this.root.add(...this.rig.bones, ...this.extra);
    const skeleton = this.skeleton = new THREE.Skeleton([...this.rig.bones, ...this.extra], [...this.rig.skeleton.boneInverses, ...this.extra.map(() => new THREE.Matrix4())]);
    this.look = { tint: new THREE.Vector4(), state: new THREE.Vector4() };
    this.meshes = [show.ghostDepth, show.ghostLight].map((material, k) => {
      const mesh = new THREE.SkinnedMesh(forms.near, material); mesh.name = material.name; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.renderOrder = 32 + k * .1; mesh.castShadow = false; mesh.bind(skeleton, new THREE.Matrix4()); this.root.add(mesh);
      mesh.onBeforeRender = () => { const { uTint, uState, uSun } = material.uniforms; uTint.value.copy(this.look.tint); uState.value.copy(this.look.state); uSun.value.copy(show.sun); }; return mesh;
    });
    show.root.add(this.root);
  }
  takes(dummy, k) { this.dummy = dummy; this.rider.reset(); this.shown = 0; this.gone = 0; this.lift = undefined; this.light = LIGHTS[k % LIGHTS.length]; dummy.light = this.light; }
  update(dt, eye, day) {
    const { dummy, rig, pose, root, show } = this, { ride } = dummy, { chart } = show.course; this.rider.update(max(dt, 1e-4), ride, pose);
    // as high over the snow that is drawn as over their own
    const drawn = show.drawnAt(ride.at.x, ride.at.z), off = drawn === null ? 0 : clamp(drawn - chart.snow(ride.at.x, ride.at.z), -3, 3); this.lift = this.lift === undefined ? off : damp(this.lift, off, 5, dt);
    _a.copy(ride.at); _a.y += this.lift; show.place(root, _a, ride.turn, this.on.across); rig.lay(pose, _zero, 0);
    for (let i = 0; i < 2; i++) { this.extra[i].matrix.compose(rig.at.wrist[i], rig.turn.hand[i], _one); this.extra[i].matrixWorldNeedsUpdate = true; } this.on.lays?.(this.rider, this.extra); root.updateMatrixWorld(true); this.skeleton.update();
    const far = root.position.distanceTo(eye), form = far < NEAR ? this.forms.near : this.forms.far; if (this.meshes[0].geometry !== form) for (const m of this.meshes) m.geometry = form; this.far = far;
    this.look.tint.set(...this.light, day.gain * .85); this.look.state.set(this.shown, ride.burn, this.gone, show.time % 1000);
    root.visible = this.shown > 0 && this.gone < 1; for (const m of this.meshes) m.layers.set(show.layer);
  }
}
const _zero = new V();

/** The bands they leave, all of them in one piece. */
class Trails {
  constructor(show, many) {
    const g = this.g = new THREE.BufferGeometry(), n = many * ROWS * 2, index = []; this.many = many; this.show = show;
    for (const [name, size] of [['position', 3], ['aLook', 4], ['aTint', 4]]) g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(n * size), size).setUsage(THREE.DynamicDrawUsage));
    for (let r = 0; r < many; r++) for (let k = 0; k < ROWS - 1; k++) { const a = (r * ROWS + k) * 2; index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } g.setIndex(index); g.boundingSphere = new THREE.Sphere(new V(), 1e6);
    const m = this.material = new THREE.ShaderMaterial({ uniforms: { uLight: V4() }, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, premultipliedAlpha: true }); m.name = 'race-trail'; webgpuPort('race-trail')?.(m);
    this.mesh = new THREE.Mesh(g, m); this.mesh.name = 'race-trail'; this.mesh.frustumCulled = false; this.mesh.castShadow = false; this.mesh.renderOrder = 31; this.lines = Array.from({ length: many }, () => []); this.tips = this.lines.map(() => ({ a: new V(), b: new V() }));
  }
  clear() { for (const l of this.lines) l.length = 0; this.g.setDrawRange(0, 0); this.mesh.visible = false; }
  /** One cut across a band, laid on the snow under a board. */
  #cut(ghost, y, out = { a: new V(), b: new V() }) {
    const { ride } = ghost.dummy, { chart } = this.show.course, { at, travel } = ride, l = hypot(travel.x, travel.z) || 1, wide = .13 + .14 * abs(sin(ride.slip)), floor = chart.snow(at.x, at.z), wx = -travel.z / l * wide, wz = travel.x / l * wide;
    for (const [p, u] of [[out.a, -1], [out.b, 1]]) { const x = at.x + wx * u, z = at.z + wz * u; chart.toLocal(_a.set(x, chart.snow(x, z) + y - floor + .045, z), p); this.show.flat(p); } return out;
  }
  update(ghosts, gain) {
    const { show, g } = this, { position: P, aLook: L, aTint: T } = g.attributes, now = show.time;
    ghosts.forEach((ghost, r) => {
      const line = this.lines[r], { ride } = ghost.dummy, { at } = ride, y = at.y + ghost.lift, [red, green, blue] = ghost.light, last = line.at(-1), step = last ? hypot(at.x - last.x, at.z - last.z) : 9, here = this.#cut(ghost, y, this.tips[r]), there = ghost.shown * (1 - ghost.gone);
      here.on = ride.grounded && !ghost.dummy.on && ghost.shown > .6 ? 1 : 0; here.when = now; here.s = (last?.s ?? 0) + min(step, 4); if (step > STEP && ghost.gone < .1) { line.push({ x: at.x, z: at.z, ...this.#cut(ghost, y), on: here.on, when: now, s: here.s }); if (line.length > ROWS - 1) line.shift(); }
      for (let k = 0; k < ROWS; k++) {
        const j = (r * ROWS + k) * 2, cut = k ? line[line.length - k] ?? line[0] ?? here : here, much = cut.on * there, age = k > line.length ? 1 : min(1, (now - cut.when) / STAYS);
        P.setXYZ(j, cut.a.x, cut.a.y, cut.a.z); P.setXYZ(j + 1, cut.b.x, cut.b.y, cut.b.z); L.setXYZW(j, -1, age, cut.s, much); L.setXYZW(j + 1, 1, age, cut.s, much); T.setXYZW(j, red, green, blue, 1); T.setXYZW(j + 1, red, green, blue, 1);
      }
    });
    for (const a of [P, L, T]) a.needsUpdate = true; g.setDrawRange(0, ghosts.length * (ROWS - 1) * 6); this.material.uniforms.uLight.value.set(gain, show.time % 1000, 0, 0); this.mesh.visible = ghosts.length > 0;
  }
}

export class RaceShow {
  /** scene; front: the layer drawn over the clouds; kit: of another sport, with its form() and Ghost. */
  constructor(scene, { front = 0, kit = null } = {}) {
    this.scene = scene; this.kit = kit; this.front = front; this.layer = 0; this.root = new THREE.Group(); this.root.name = 'race'; this.root.visible = false; scene.add(this.root); this.time = 0; this.sun = new THREE.Vector4(0, 1, 0, 1); this.sky = new THREE.Vector4(.3, .36, .45, 0);
    this.course = null; this.gates = []; this.ramps = []; this.ghosts = []; this.riding = 0; this.ready = false;
    this.light = lightMaterial(false); this.both = lightMaterial(true); this.ghostDepth = ghostMaterial(true); this.ghostLight = ghostMaterial(false); this.trails = new Trails(this, 5); this.root.add(this.trails.mesh); this.blades = null;
  }
  load() { return this.loading ??= (this.kit?.form ?? ghostForms)().then((forms) => { this.forms = forms; this.blades = bladesForm(); this.ghosts = Array.from({ length: 5 }, () => new (this.kit?.Ghost ?? Ghost)(this, forms)); this.#sample(); this.ready = true; }).catch((error) => { this.loading = null; console.warn('race:', error); }); }
  /** What has to be made ready to be drawn, before it is. */
  get roots() { return this.ready ? [this.sample] : []; }
  // One of each kind, for the programs to be made from while nobody races
  #sample() {
    const flat = (x, z, y = 0) => new V(x, y, z), g = this.sample = new THREE.Group(); g.name = 'race-sample'; const add = (geometry, material) => { const m = new THREE.Mesh(geometry, material); m.frustumCulled = false; g.add(m); };
    add(this.blades, this.light); add(lineForm(2, 2, flat), this.both); add(this.trails.g, this.trails.material); const ghost = this.ghosts[0]; for (const m of ghost.meshes) { const one = new THREE.SkinnedMesh(m.geometry, m.material); one.bind(ghost.skeleton, new THREE.Matrix4()); one.frustumCulled = false; g.add(one); }
  }

  // ---- where things are --------------------------------------------------------------------------

  /** The point of the planet in the axes of the start, where all that stands still is drawn. */
  flat(local) { const { chart } = this.course; return local.addScaledVector(chart.up, -chart.base).applyQuaternion(this.back); }
  /** An object at a place of the chart, turned as there. */
  place(object, at, turn, more = null) {
    const { chart } = this.course, { planet, nav } = this; chart.turnAt(at.x, at.z, _q); object.quaternion.copy(planet.frameOrientation).multiply(_q).multiply(turn); if (more) object.quaternion.multiply(more); planet.localPositionToWorld(chart.toLocal(at, _b), object.position).sub(nav.pos);
  }
  /** How high the snow is drawn there, as the chart tells it; null where it is not known. */
  drawnAt(x, z) { const r = this.planet.lod?.renderedRadiusAt?.(this.course.chart.toDir(x, z, _b)); return Number.isFinite(r) && r > 0 ? r - this.course.chart.base : null; }

  /** A course is set up; nothing of it is lit yet. */
  sets(course, planet) {
    this.clear(); this.course = course; this.planet = planet; this.root.visible = true; const { chart, gates, line } = course; this.back = chart.turn.clone().invert(); this.still = new THREE.Group(); this.root.add(this.still);
    const place = (x, z, y = 0) => this.flat(chart.toLocal({ x, y: chart.snow(x, z) + y, z }, new V())), mesh = (geometry, material, look, order) => { const m = new THREE.Mesh(geometry, material); m.name = 'race-light'; m.castShadow = false; m.renderOrder = order; m.onBeforeRender = () => { const u = material.uniforms; u.uTint.value.copy(look.tint); u.uDeep.value.copy(look.deep); u.uState.value.copy(look.state); u.uPlace.value.copy(look.place); u.uKind.value.set(m.userData.kind, look.at ? look.at.x : 0, look.at ? look.at.y : 0, look.at ? this.time - look.at.when : 9); u.uSun.value.copy(this.sun); u.uSky.value.copy(this.sky); }; this.still.add(m); return m; };
    const start = { ...line.at(course.start.s + 9), s: course.start.s + 9, half: 10.5, start: true }, all = [start, ...gates];
    this.gates = all.map((g, k) => {
      const look = { tint: new THREE.Vector4(), deep: new THREE.Vector4(), state: new THREE.Vector4(), place: new THREE.Vector4() }, c = cos(g.yaw), s = sin(g.yaw), at = (u, v) => [g.x + c * u + s * v, g.z - s * u + c * v], mid = place(g.x, g.z), turn = this.back.clone().multiply(chart.turnAt(g.x, g.z)).multiply(new Q().setFromAxisAngle(new V(0, 1, 0), g.yaw)), un = turn.clone().invert();
      const feet = [-1, 1].map((side) => place(...at(side * (g.half + .25), 0)).sub(mid).applyQuaternion(un).y); look.place.set(g.half, feet[0], feet[1], g.last ? 1 : 0);
      const blades = mesh(this.blades, this.light, look, 30); blades.position.copy(mid); blades.quaternion.copy(turn); blades.userData.kind = 0; blades.geometry.boundingSphere.radius = 16;
      const strip = mesh(lineForm(g.half + .1, g.last ? 4.5 : 5, (u, v) => place(...at(u, v), .05).sub(mid)), this.both, look, 28.5); strip.position.copy(mid); strip.userData.kind = 1;
      const veil = mesh(veilForm(g.half, (u, y) => place(...at(u, 0), y - .05).sub(mid)), this.both, look, 29.5); veil.position.copy(mid); veil.userData.kind = 3;
      return { g, k, look, meshes: [blades, strip, veil], grow: 0, flare: 0, gone: 0, mix: 0, hit: null, mid };
    });
    this.ramps = chart.ramps.map((r) => { const look = { tint: new THREE.Vector4(), deep: new THREE.Vector4(), state: new THREE.Vector4(), place: new THREE.Vector4(r.half, r.long, r.high, 0) }, mid = place(r.x, r.z), m = mesh(rampForm(r, (x, z, y) => place(x, z, y + .015).sub(mid)), this.both, look, 28); m.position.copy(mid); m.userData.kind = 2; return { r, look, meshes: [m], grow: 0, flare: 0, gone: 0, mid }; });
    this.lit = null; this.riding = 0; this.trails.clear();
  }
  clear() {
    if (this.still) { this.still.traverse((o) => { if (o.isMesh && o.geometry !== this.blades) o.geometry.dispose(); }); this.root.remove(this.still); this.still = null; }
    this.gates = []; this.ramps = []; this.riding = 0; for (const g of this.ghosts) g.root.visible = false; this.trails.clear(); this.course = null; this.root.visible = false;
  }

  /** Everybody is at the start: the hill lights up, all of it if it is the first time. */
  // (kept: they have been standing there, and so has the gate before them)
  stands(rivals, { first = true, kept = false } = {}) {
    this.lit = this.time; this.first = first; for (const q of [...this.gates, ...this.ramps]) { q.gone = 0; q.flare = 0; q.hit = null; q.look.at = null; if (first && !(kept && q.k === 0)) q.grow = 0; } this.beats = 0; if (kept) { this.trails.clear(); return; } this.riding = this.ready ? min(rivals.length, this.ghosts.length) : 0; this.trails.clear(); for (let k = 0; k < this.riding; k++) this.ghosts[k].takes(rivals[k], k);
  }
  /** The k-th gate has been come by. */
  passed(k, hit, off = 0) { const q = this.gates[k + 1]; if (q) { q.hit = hit; q.since = this.time; if (hit) { q.flare = 1; q.look.at = { x: off, y: 1, when: this.time }; } } }
  beat(n) { this.beats = 3 - n + 1; const q = this.gates[0]; if (q) q.flare = .55; }
  goes() { const q = this.gates[0]; if (q) { q.flare = 1; q.hit = true; q.since = this.time; } }
  finished(medal, off = 0) { const q = this.gates.at(-1); if (q) { q.flare = 1; q.hit = true; q.since = Infinity; q.look.at = { x: off, y: 1, when: this.time }; } }

  /** Once a frame. ctx: as BoardRun has it. */
  update(dt, race, ctx) {
    // (under a grey sky the picture is opened up four times as far, and light as strong as in the sun would burn holes in it)
    this.time += dt; if (!this.course) return; const { nav, light } = ctx; this.nav = nav; this.layer = ctx.front ? this.front : 0; const night = ctx.night ?? 0, film = max(ctx.exposure || 1, 1e-3), gain = this.gain = lerp(min(1.15, 3.2 / film), min(.36, 1.4 / film), night), day = { gain }; if (light) this.sun.set(light.sun.x, light.sun.y, light.sun.z, lerp(1, .05, night)); if (light?.sky) this.sky.set(light.sky.r / PI, light.sky.g / PI, light.sky.b / PI, 0);
    const { chart } = this.course, eye = _eye.set(0, 0, 0); this.still.quaternion.copy(this.planet.frameOrientation).multiply(chart.turn); this.planet.localPositionToWorld(_a.copy(chart.up).multiplyScalar(chart.base), this.still.position).sub(nav.pos);
    const on = race.state === 'ready' || race.state === 'count' || race.state === 'run' || race.state === 'done', stood = race.stood, since = this.lit === null ? -1 : this.time - this.lit, next = race.me.gate ?? 0;
    for (const q of this.gates) {
      // one after the other down the hill
      const at = this.first ? .15 + q.k * .11 : 0; if ((on || stood && q.k === 0) && since > at) q.grow = min(1, q.grow + dt / .55); q.flare = damp(q.flare, 0, 3.4, dt); if (q.hit !== null && this.time - q.since > .18 && q.hit) q.gone = min(1, q.gone + dt / .9); if (q.hit === false && this.time - q.since > 1.2) q.gone = min(1, q.gone + dt / 1.2);
      const now = q.g.start ? true : q.k - 1 === next && race.state !== 'done', to = now ? 1 : 0; q.mix = damp(q.mix, to, 5, dt); const from = q.g.last ? LAST : LATER, aim = q.hit === false ? MISSED : q.g.last ? LAST : NEXT, k = q.g.last ? 1 : q.hit === false ? 1 : q.mix, { look } = q, dim = now ? 1 : q.g.last ? .8 : .5;
      look.tint.set(...[0, 1, 2].map((i) => lerp(from.tint[i], aim.tint[i], k)), gain * dim * (1 + .25 * k)); look.deep.set(...[0, 1, 2].map((i) => lerp(from.deep[i], aim.deep[i], k)), .92); look.state.set(q.grow, q.flare, q.gone, this.time % 1000);
      const seen = q.grow > 0 && q.gone < 1; for (const m of q.meshes) { m.visible = seen; m.layers.set(this.layer); }
    }
    for (const q of this.ramps) { const at = this.first ? .3 + .11 * q.r.s / 150 : 0; if (on && since > at) q.grow = min(1, q.grow + dt / .8); q.look.tint.set(...LATER.tint, gain); q.look.deep.set(...LATER.deep, .90); q.look.state.set(q.grow, 0, 0, this.time % 1000); for (const m of q.meshes) { m.visible = q.grow > 0; m.layers.set(this.layer); } }
    for (let k = 0; k < this.ghosts.length; k++) {
      const ghost = this.ghosts[k]; if (k >= this.riding || !on && !stood) { ghost.root.visible = false; continue; } if (since > (this.first ? .7 + k * .16 : .1)) ghost.shown = min(1, ghost.shown + dt / (this.first ? .9 : .5)); if (ghost.dummy.rests > 2.2) ghost.gone = min(1, ghost.gone + dt / 1.1); ghost.update(dt, eye, day);
    }
    if (on && this.riding) this.trails.update(this.ghosts.slice(0, this.riding), gain); else this.trails.mesh.visible = false; const t = this.trails.mesh; t.layers.set(this.layer); t.position.copy(this.still.position); t.quaternion.copy(this.still.quaternion);
  }
}
const _eye = new V();
