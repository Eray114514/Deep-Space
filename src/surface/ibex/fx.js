// What IBEX throws about it: the flames of its engines, dust and clods from under its wheels
// and from where a flame meets the ground, and the motes of the air, which only somebody fast sees.
import * as THREE from 'three';
import { Plumes } from '../../rover/plume.js';
import { WheelDust } from '../../rover/dust.js';

const V = THREE.Vector3, Q = THREE.Quaternion, { clamp, lerp } = THREE.MathUtils, { max, min, abs, sin, cos, PI } = Math;
const smooth = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const FLAME = new Q().setFromUnitVectors(new V(0, -1, 0), new V(0, 0, 1)), NOWHERE = { planet: null };
const _a = new V(), _b = new V(), _c = new V(), _q = new Q(), _r = new Q();

const MOTES = 360, BOX = 15;
const RUSH = /* wgsl */`
struct RushUniforms { uWay: vec4f, uEye: vec4f, uKey: vec4f, uPast: vec4f }        // how it goes past, and for how long that is seen; the eye, and how much of it; its colour; how far it has gone
@group(2) @binding(0) var<uniform> U: RushUniforms;
struct ROut { @builtin(position) position: vec4f, @location(0) v: vec3f }
@vertex fn vs(@location(0) position: vec3f, @location(1) aAt: vec4f) -> ROut {
  var o: ROut; let L = ${BOX}.0; let p = U.uEye.xyz + (fract(aAt.xyz - U.uPast.xyz / L) - .5) * L; let long = U.uWay.xyz * U.uWay.w;
  let to = p - U.uEye.xyz; let far = length(to); let fast = length(long); let along = select(vec3f(0.0, 1.0, 0.0), long / max(fast, 1e-5), fast > 1e-4); let side = normalize(cross(along, to) + vec3f(1e-5));
  let wide = (.0042 + .0060 * aAt.w) * (1.0 + far * .08); let at = p + along * (position.y * .5 * (fast + 2.0 * wide)) + side * (position.x * wide);
  o.position = frame.projectionMatrix * frame.viewMatrix * vec4f(at, 1.0);
  o.v = vec3f(position.xy, U.uEye.w * smoothstep(.9, 2.6, far) * (1.0 - smoothstep(L * .34, L * .5, far)) * (.35 + .65 * aAt.w) * .24 / (1.0 + fast * 2.2)); return o;
}
@fragment fn fs(in: ROut) -> @location(0) vec4f { let soft = (1.0 - in.v.x * in.v.x) * (1.0 - in.v.y * in.v.y); let a = in.v.z * soft * soft; if (a < .001) { discard; } return vec4f(U.uKey.rgb * a, a * .7); }`;

/** Dust in the air: still, so that the air is seen to go by. */
export class Rush {
  constructor(scene) {
    const g = new THREE.InstancedBufferGeometry(), at = new Float32Array(MOTES * 4); let s = 77; for (let i = 0; i < at.length; i++) { s = Math.imul(s, 1664525) + 1013904223 | 0; at[i] = (s >>> 0) / 4294967296; }
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]); g.setAttribute('aAt', new THREE.InstancedBufferAttribute(at, 4)); g.instanceCount = MOTES;
    const V4 = () => ({ value: new THREE.Vector4() }); this.uniforms = { uWay: V4(), uEye: V4(), uKey: V4(), uPast: V4() }; const m = new THREE.ShaderMaterial({ uniforms: this.uniforms, transparent: true, depthWrite: false }); m.name = 'ibex-rush';
    m.userData.wgslWorld = { code: RUSH, layout: [['uWay', 'vec4f'], ['uEye', 'vec4f'], ['uKey', 'vec4f'], ['uPast', 'vec4f']], uniforms: this.uniforms, attributes: [['position'], ['aAt']], textures: [], phase: 'transparent', state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: 'premultiplied' }, castShadow: false };
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 31; scene.add(this.mesh);
  }
  /** past: where the eye is in the air itself, if `eye` does not say that; open: how much of the sun they have. */
  update(eye, velocity, much, light, past = eye, open = 1) { const { uWay, uEye, uKey, uPast } = this.uniforms; for (const k of ['x', 'y', 'z']) uPast.value[k] = past[k] % (BOX * 64); uWay.value.set(velocity.x, velocity.y, velocity.z, 1 / 420); uEye.value.set(eye.x, eye.y, eye.z, much); uKey.value.set(light.key.r * .30 * open + light.sky.r * .16, light.key.g * .29 * open + light.sky.g * .16, light.key.b * .27 * open + light.sky.b * .16, 1); this.mesh.visible = much > .01; }
}

export class IbexFx {
  constructor(scene, { soil = [.40, .295, .205] } = {}) {
    this.into = null;                              // from the picture to the axes of the ground, where those are not the same: { place(v), way(v) }
    this.night = 0; this.layer = 0; this.soft = 1; this.open = 1;       // how dark it is; what the flames are drawn on; how much of the ground is loose; how much of the sun gets here over the land
    this.rear = [0, 1].map((i) => new Plumes(scene, [[0, 0, 0]], { scale: .098, seed: 3 + i, name: 'ibex-plume', quick: 40, long: .72, bright: .55 })); this.nose = [0, 1, 2, 3].map((i) => new Plumes(scene, [[0, 0, 0]], { scale: .050, seed: 9 + i, name: 'ibex-plume', quick: 40 }));
    this.puffs = new WheelDust(scene, { count: 420, kind: 'soil' }); this.clods = new WheelDust(scene, { count: 1100, kind: 'grain' }); this.puffs.colour.setRGB(...soil); this.clods.colour.setRGB(soil[0] * .55, soil[1] * .52, soil[2] * .48); this.due = [0, 0, 0, 0]; this.rush = new Rush(scene); this.slope = { x: 0, z: 0 };
  }

  /** The ground is laid anew under what flies over it. */
  relay(turn) { this.puffs.relay(turn); this.clods.relay(turn); }
  /** What flies up here. */
  raises(kind, colour) {
    const { puffs, clods } = this; this.soft = { rock: .22, ice: .30, grass: .34, wood: .5, water: .9 }[kind] ?? 1; const wet = kind === 'water', to = kind === 'ice' ? 'snow' : kind; puffs.kind = to; puffs.colour.copy(colour);
    if (kind === 'snow' || kind === 'ice' || wet) clods.colour.copy(colour); else clods.colour.setRGB(colour.r * .55, colour.g * .52, colour.b * .48);
  }
  clear() { for (const d of [this.puffs, this.clods]) { d.life.fill(0); d.age.fill(0); } }

  /** height(x, z): the ground; thin: how much of its dust hangs; air: how thick that is. */
  update(dt, ride, model, eye, light, height, { rush = 0, velocity = ride.vel, air = 1, past = eye } = {}) {
    const { puffs, clods } = this, r = () => puffs.random(), flame = (plume, jet, burn) => { jet.getWorldPosition(_a); jet.getWorldQuaternion(_q).multiply(FLAME); plume.update(dt, burn > .02 ? { position: _a, quaternion: _q } : null, burn, air, this.night, this.#clear(jet, height, ride.normal), this.layer); if (plume.uniforms) plume.uniforms.uLook.value.x = max(1, _a.distanceTo(eye) * .0011 / (.35 * plume.scale)); };
    model.engines.forEach((e, i) => { flame(this.rear[i], e.jet, e.burn * 1.75); if (e.burn > .08) this.#wash(dt, e, height, i); }); model.noses.forEach((n, i) => flame(this.nose[i], n.jet, n.burn * 1.6));
    const { speed } = ride, n = ride.normal; this.slope = { x: -n.x / max(n.y, .3), z: -n.z / max(n.y, .3) };
    for (const [i, w] of ride.wheels.entries()) {
      if (!w.on || ride.down > .9) { this.due[i] = 0; continue; } const rear = i === 1, skid = rear ? ride.skid : ride.skid * .35, spin = rear ? smooth(ride.go * (1 - speed / 6), .1, 1) * smooth(speed, .2, 1.5) : 0, raise = (.30 * smooth(speed, 4, 24) * (rear ? 1 : .5) + 1.25 * skid * smooth(speed, 1.5, 9) + .5 * spin + .25 * ride.rough * smooth(speed, 3, 12)) * this.soft; this.due[i] += dt * raise * 62;
      while (this.due[i] >= 1) { this.due[i]--; const p = w.point, s = r() - .5; _b.copy(ride.vel).multiplyScalar(.10 + .16 * r()).addScaledVector(n, .5 + .05 * speed * r()).addScaledVector(ride.R || _c, s * (1.2 + .10 * speed) + ride.slide * speed * .18); puffs.puff(p.x + s * .12, p.y + .05, p.z + (r() - .5) * .12, _b.x, _b.y, _b.z, clamp(.14 + raise * .42, 0, .8), .35 + .42 * r() + speed * .010); }
      this.due[2 + i] += dt * (raise * 150 + (rear ? 14 : 5) * smooth(speed, 5, 18));
      while (this.due[2 + i] >= 1) { this.due[2 + i]--; const p = w.point, s = r() - .5, up = r(); _b.copy(ride.vel).multiplyScalar(lerp(.45, -.12, up * (rear ? 1 : .5)) + .3 * skid).addScaledVector(n, (.6 + .16 * speed * up) * (.5 + r())).addScaledVector(ride.R || _c, s * (1 + .10 * speed) + ride.slide * speed * .25 * r()); clods.puff(p.x, p.y + .03, p.z, _b.x, _b.y, _b.z, 1.4, .22 + .75 * r() ** 4); }
    }
    for (const d of [puffs, clods]) { d.rise = this.slope; d.open = this.open; d.update(dt, null, NOWHERE, light, ride.gravity); } this.rush.update(eye, velocity, rush * min(1, air), light, past, this.open);
  }

  /** Down hard: a ring of dust, and what lay there thrown up. */
  land(ride, hard) {
    const { puffs, clods } = this, r = () => puffs.random(), n = ride.normal, much = smooth(hard, 1.5, 9);
    for (const w of ride.wheels) { const p = w.point.lengthSq() ? w.point : ride.origin; for (let k = 0; k < 6 + 16 * much; k++) { const a = r() * 2 * PI, v = (1.2 + 3.4 * r()) * (.4 + much); _b.set(cos(a) * v, 0, sin(a) * v).addScaledVector(n, .5 + 1.4 * r() * much).addScaledVector(ride.vel, .22 * r()); puffs.puff(p.x + cos(a) * .1, p.y + .06, p.z + sin(a) * .1, _b.x, _b.y, _b.z, .25 + .45 * much, .5 + .8 * much * r()); } for (let k = 0; k < 40 * much; k++) { const a = r() * 2 * PI, v = 1 + 4 * r(); _b.set(cos(a) * v, 0, sin(a) * v).addScaledVector(n, 1.5 + 3.5 * r()).addScaledVector(ride.vel, .5 * r()); clods.puff(p.x, p.y + .04, p.z, _b.x, _b.y, _b.z, 1.4, .3 + .9 * r() ** 3); } }
  }

  /** How far it is from a mouth to the ground, the way it blows: to the slope under it, as that lies there. */
  #clear(jet, height, n) {
    _b.set(0, 0, 1).applyQuaternion(jet.getWorldQuaternion(_r)); const down = -_b.dot(n); return down < .02 ? 30 : Math.min(30, max(.02, (_a.y - height(_a.x, _a.z)) * n.y) / down);
  }

  /** Where a flame meets the ground it drives the dust out along it. */
  #wash(dt, e, height, i) {
    e.jet.getWorldPosition(_a); _b.set(0, 0, 1).applyQuaternion(e.jet.getWorldQuaternion(_q)); if (this.into) { this.into.place(_a); this.into.way(_b); } let far = 0; for (let k = 1; k <= 8; k++) { const d = k * .45; if (_a.y + _b.y * d < height(_a.x + _b.x * d, _a.z + _b.z * d)) { far = d; break; } } if (!far) return;
    const { puffs } = this, r = () => puffs.random(), key = i ? 'washR' : 'washL', much = e.burn * (1 - far / 4.2) * (.25 + .75 * this.soft); this[key] = (this[key] || 0) + dt * 46 * much; while (this[key] >= 1) { this[key]--; const x = _a.x + _b.x * far, z = _a.z + _b.z * far, a = r() * 2 * PI, v = (3 + 5 * r()) * much + 1; puffs.puff(x, height(x, z) + .08, z, _b.x * 4 * much + cos(a) * v, .3 + r(), _b.z * 4 * much + sin(a) * v, .22 + .4 * much, .6 + .6 * r()); }
  }
}
export { abs, sin, min };
