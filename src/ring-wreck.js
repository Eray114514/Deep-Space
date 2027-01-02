// What is seen of a rock that was struck: its pieces, the ice dust, and the ship's field
// lighting up. Everything is thrown once, in the numbers that ring-strikes.js gives; the
// shader (ring-wreck-wgsl.js) follows it from there.
import * as THREE from 'three';
import { webgpuPort } from './webgpu/registry.js';

const UP = new THREE.Vector3(0, 1, 0), CLEAN = [.80, .85, .89];
// how many of each may be about, the shape they are cut from and its step of detail
const POOLS = { crumb: [900, 2, 1], chunk: [140, 4, 2], slab: [44, 1, 3], plume: [1100] };
const FARTHEST = 30000;               // metres from the anchor at which it is laid anew
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const mix = (a, b, t) => a + (b - a) * t;

class Pool {
  constructor(count, geometry, material, name) {
    this.count = count; this.next = 0; this.until = 0; this.turns = new Uint32Array(count);
    this.streams = name === 'plume' ? ['aFrom', 'aPush', 'aFate', 'aFling'] : ['aFrom', 'aPush', 'aSpin', 'aLook'];
    this.data = this.streams.map(n => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(n, a);
      return a;
    });
    geometry.instanceCount = count;
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.name = 'Ring ' + name; this.mesh.frustumCulled = false; this.mesh.visible = false;
    this.mesh.renderOrder = name === 'plume' ? 5 : 0;
  }
  throw(...rows) {
    const slot = this.next, o = 4 * slot; this.next = (this.next + 1) % this.count;
    rows.forEach((row, k) => { this.data[k].array.set(row, o); this.data[k].needsUpdate = true; });
    // what was thrown, for whoever wants to take it away again: until its place is needed for another
    const turn = ++this.turns[slot], still = () => this.turns[slot] === turn;
    return { still, drop: () => { if (still()) { this.turns[slot]++; this.data[1].array[o + 3] = 0; this.data[1].needsUpdate = true; } } };
  }
}

export class RingWreck {
  static shipLayer = 0;                // the layer on which the ship is drawn, after the world
  constructor(field) {
    this.field = field; this.time = 0; this.until = 0; this.pools = null;
    this.anchor = { x: 0, y: 0, z: 0, angle: 0 };
    this.group = new THREE.Group(); this.group.name = 'Ring wreck';
    this.lot = 1;
  }

  random() { this.lot = this.lot + 0x6d2b79f5 | 0; let t = Math.imul(this.lot ^ this.lot >>> 15, 1 | this.lot); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }

  // The buffers and materials, ahead of the first blow.
  build() {
    if (this.pools) return;
    const { field } = this;
    this.uniforms = { ...field.uniforms, ...field.maps(), uDetail: { value: new THREE.Vector4(1, 0, 0, 0) }, uWreck: { value: new THREE.Vector4() } };
    this.pools = {}; this.materials = {}; field.mesh.add(this.group);
    for (const [name, [count, hull, step]] of Object.entries(POOLS)) {
      const soft = name === 'plume', kind = soft ? name : 'chunk';
      let material = this.materials[kind];
      if (!material) {
        material = this.materials[kind] = new THREE.ShaderMaterial({ uniforms: this.uniforms, transparent: soft, depthWrite: !soft, side: soft ? THREE.DoubleSide : THREE.FrontSide });
        webgpuPort('ring-debris')?.(material, kind);
      }
      const g = new THREE.InstancedBufferGeometry();
      if (soft) {
        g.setIndex([0, 1, 2, 0, 2, 3]);
        g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
      } else {
        const from = field.hull(hull).step(step);
        g.setIndex(from.index); for (const n of ['position', 'normal']) g.setAttribute(n, from.attributes[n]);
      }
      const pool = this.pools[name] = new Pool(count, g, material, name);
      if (soft && RingWreck.shipLayer) pool.mesh.layers.enable(RingWreck.shipLayer);   // (its programs are wanted for both, see veil)
      this.group.add(pool.mesh);
    }
  }

  // The dust is drawn with the world, or, where the ship is seen from outside, after the ship:
  // it stands before her as well as behind.
  veil(scene, layer) {
    const { mesh } = this.pools?.plume ?? {}, out = layer > 0;
    if (!mesh?.visible) return;
    if (out !== (mesh.parent !== this.group)) { (out ? scene : this.group).add(mesh); mesh.matrixAutoUpdate = !out; }
    mesh.layers.set(layer);
    if (!out) return;
    this.group.updateWorldMatrix(true, false);
    mesh.matrix.copy(this.group.matrixWorld); mesh.matrixWorldNeedsUpdate = true;
  }
  get parts() { return this.pools ? Object.values(this.pools).map(p => p.mesh) : []; }

  // Once a frame, after the eye's place in the ring is known.
  update(dt) {
    this.time += dt;
    const there = this.pools && this.time < this.until;
    for (const pool of Object.values(this.pools ?? {})) pool.mesh.visible = there && this.time < pool.until;
    if (!there) { if (this.time > 600) this.time = 0; this.until = Math.min(this.until, this.time); return; }
    const { anchor: a } = this, { camera: c, eye } = this.field, cos = Math.cos(a.angle), sin = Math.sin(a.angle);
    const x = a.x - c.x, z = a.z - c.z;
    this.group.quaternion.setFromAxisAngle(UP, eye.angle - a.angle);
    this.uniforms.uWreck.value.set(x * cos + z * sin, a.y - c.y, z * cos - x * sin, this.time);
  }

  // `ship` is where the ship is in the ring's own frame: { x, y, z, angle }.
  follow(e, ship) {
    this.build();
    const a = this.anchor, idle = this.time >= this.until;
    if (idle || Math.hypot(ship.x - a.x, ship.y - a.y, ship.z - a.z) > FARTHEST) {
      if (idle) this.time = 0;
      for (const pool of Object.values(this.pools)) { pool.until = 0; pool.turns.forEach((n, i, all) => { all[i] = n + 1; }); pool.data[1].array.fill(0); pool.data[1].needsUpdate = true; }
      Object.assign(a, { x: ship.x, y: ship.y, z: ship.z, angle: ship.angle }); this.until = 0;
    }
    // out of the ship's place in the ring into the anchor's
    const t = ship.angle - a.angle, ct = Math.cos(t), st = Math.sin(t), ca = Math.cos(a.angle), sa = Math.sin(a.angle);
    const dx = ship.x - a.x, dz = ship.z - a.z, ox = dx * ca + dz * sa, oy = ship.y - a.y, oz = dz * ca - dx * sa;
    const turn = (v) => [v[0] * ct - v[2] * st, v[1], v[0] * st + v[2] * ct];
    const spot = (v) => { const p = turn(v); return [p[0] + ox, p[1] + oy, p[2] + oz, this.time]; };
    const ice = e.lane.slice(0, 3), grey = .3 * ice[0] + .55 * ice[1] + .15 * ice[2];
    this.lot = e.seed ^ 0x51ab; const rnd = () => this.random(), any = () => { const z = 2 * rnd() - 1, w = 6.2831853 * rnd(), s = Math.sqrt(1 - z * z); return [s * Math.cos(w), z, s * Math.sin(w)]; };
    // Fresh faces are cleaner than the rind that they come out of.
    const look = (fresh) => { const shade = .72 + .4 * rnd(); return [0, 1, 2].map(i => shade * mix(mix(ice[i], grey, .3), CLEAN[i], fresh)); };
    for (const p of e.pieces) {
      const pool = p.large ? p.radius > 1.5 ? 'slab' : 'chunk' : 'crumb', d = any(), life = clamp(9 + 16 * p.radius, 9, 70);
      p.life = life;
      p.held = this.#add(pool, life, spot(p.at), [...turn(p.velocity), p.radius], [...d.map(c => c * Math.abs(p.spin)), life], [...look(.18 + .4 * p.lot), .1 + .4 * p.lot]);
    }
    const { kind, radius: r, closing, out, velocity: v } = e, broke = kind === 'shatter' || kind === 'split';
    const share = 140 / (140 + e.mass), burst = clamp((broke ? .16 : .09) * closing * Math.sqrt(broke ? share : 1), 1.5, 70);
    const size = broke ? r : clamp(.12 * r, .25, 2.2) * (.5 + 2 * Math.sqrt(e.harm)), gone = v.map((c, i) => (c + e.push[i]) * share);
    // Crumbs: more than any piece that has a place in the reckoning.
    const crumbs = Math.round(clamp((broke ? 11 : 6) * Math.sqrt(size) * (1 + closing / 160), 3, 46));
    for (let i = 0; i < crumbs; i++) {
      const d = any(), lean = d[0] * out[0] + d[1] * out[1] + d[2] * out[2], q = .35 + 1.5 * rnd() ** 2, k = broke ? .55 + .4 * rnd() : .06 * rnd();
      const push = [0, 1, 2].map(n => (broke ? gone[n] : v[n]) * k + (broke ? d[n] - .35 * out[n] * lean : d[n] * .8 + out[n] * (.15 - lean + Math.abs(lean))) * burst * q);
      const from = broke ? e.centre.map((c, n) => c + d[n] * r * .6) : e.at.map((c, n) => c + d[n] * size * .3), radius = clamp(size * (.022 + .075 * rnd() ** 3), .02, .3);
      this.#add('crumb', 7, spot(from), [...turn(push), radius], [...any().map(c => c * (1 + 9 * rnd())), 5 + 2 * rnd()], [...look(.55), .3]);
    }
    // The dust, in puffs: a few go far and fast and are drawn out by it, most hang about the place.
    const wide = broke ? e.haze ?? r : size, puffs = Math.round(broke ? clamp(13 + 15 * wide, 14, 66) : clamp(7 + 12 * size, 8, 40));
    for (let i = 0; i < puffs; i++) {
      const d = any(), lean = d[0] * out[0] + d[1] * out[1] + d[2] * out[2], q = rnd() ** 2, fast = burst * (.10 + 1.25 * q) + .8, k = broke ? .30 + .55 * rnd() : .05;
      // (off a face that holds, it all goes outward and aside; a rock that breaks sends it all round)
      const way = broke ? d.map((c, n) => c - .4 * out[n] * lean) : d.map((c, n) => c + out[n] * (Math.abs(lean) - lean) * .8);
      const from = broke ? e.centre.map((c, n) => c + d[n] * r * .55 * (1 - .5 * q)) : e.at.map((c, n) => c + d[n] * size * .4), life = (1.1 + 3.4 * rnd() * (1 - .6 * q)) * (.8 + .3 * Math.sqrt(wide));
      const long = Math.min(2.6, fast / 14) * q ** .5;
      this.#add('plume', life, spot(from), [...turn(way.map((c, n) => c * fast + (broke ? gone[n] : v[n]) * k)), wide * (.26 + .34 * rnd()) + .3 + .012 * burst],
        [.16 * fast + .5 + .5 * rnd(), life, rnd(), (.95 - .45 * q) * (broke ? 1 : .9)], [...turn(way.map(c => c * long)), 0]);
    }
  }

  #add(name, life, ...rows) {
    const pool = this.pools[name], held = pool.throw(...rows);
    pool.until = Math.max(pool.until, this.time + life); this.until = Math.max(this.until, pool.until);
    return held;
  }

  dispose() {
    for (const { mesh } of Object.values(this.pools ?? {})) { mesh.geometry.dispose(); mesh.removeFromParent(); }
    for (const material of Object.values(this.materials ?? {})) material.dispose();
    this.group.removeFromParent(); this.group.clear(); this.pools = null; this.until = 0;
  }
}

// The field round the hull, where it takes a blow: a shell of light, there only while it is struck.
const SHELL = [20.4, 8.2, 25.5];
export class ShieldGlow {
  constructor(scene) {
    this.uniforms = { uHit: { value: Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, -1, 9)) }, uForce: { value: new THREE.Vector4() }, uLevel: { value: new THREE.Vector4(1, 1, 0, 0) } };
    this.next = 0; this.scene = scene; this.mesh = null;
  }
  build() {
    if (this.mesh) return this.mesh;
    const material = new THREE.ShaderMaterial({ uniforms: this.uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    webgpuPort('ring-debris')?.(material, 'shield');
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), material);
    this.mesh.name = 'Ship field'; this.mesh.scale.set(...SHELL); this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 6;
    if (RingWreck.shipLayer) this.mesh.layers.enable(RingWreck.shipLayer);
    this.scene.add(this.mesh);
    return this.mesh;
  }
  // `at` in the ship's own frame, `force` 0..1.
  strike(at, force) {
    this.build();
    const hit = this.uniforms.uHit.value[this.next], n = Math.hypot(...at.map((c, i) => c / SHELL[i])) || 1;
    hit.set(at[0] / SHELL[0] / n, at[1] / SHELL[1] / n, at[2] / SHELL[2] / n, 0);
    this.uniforms.uForce.value.setComponent(this.next, force);
    this.next = (this.next + 1) % 4;
  }
  update(dt, group, level, inside) {
    if (!this.mesh) return;
    let lit = false;
    for (const hit of this.uniforms.uHit.value) { hit.w += dt; lit ||= hit.w < 1.6; }
    this.mesh.visible = lit;
    if (!lit) return;
    this.uniforms.uLevel.value.set(level, inside ? .55 : 1, 0, 0);
    this.mesh.position.copy(group.position); this.mesh.quaternion.copy(group.quaternion);
  }
}
