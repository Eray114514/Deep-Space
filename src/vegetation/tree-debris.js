// Leaves, sprigs and splinters that fly when the ship goes through a wood.
//
// A fixed ring of pieces. Each is thrown once: how it leaves, how hard the air
// holds it and when it is down are worked out here in that moment, and the
// shader (tree-debris-wgsl.js) follows it from there, so a piece in the air
// costs the processor nothing.
import * as THREE from 'three';
import { webgpuPort } from '../webgpu/registry.js';
import { LEAF_SPRIGS } from './procgen/leaf-sprig.js';

export const PIECES = 12288;
const LEAF = 0, SPRIG = 1, NEEDLES = 2, SPLINTER = 3, BARK = 4;
// seconds in which the air takes most of its speed from a piece of each kind
const HOLD = [0.11, 0.26, 0.24, 0.62, 0.38];
const PER_FRAME = 260;
const RAW_WOOD = new THREE.Color(0.56, 0.4, 0.23), LITTER = new THREE.Color(0.13, 0.082, 0.045);

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _c = new THREE.Color(), _bark = new THREE.Color();
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

export class TreeDebris {
  constructor(scene) {
    this.scene = scene;
    this.from = new Float32Array(PIECES * 4); this.push = new Float32Array(PIECES * 4);
    this.look = new Float32Array(PIECES * 4); this.fate = new Float32Array(PIECES * 4);
    this.next = 0; this.until = 0; this.time = 0; this.lot = 1; this.pull = 9.8;
    this.anchor = new THREE.Vector3(); this.up = [0, 1, 0]; this.planet = null;
  }

  // a stream of numbers that is the same every time
  random() {
    this.lot = Math.imul(this.lot ^ (this.lot >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0;
    let x = this.lot; x = Math.imul(x ^ (x >>> 16), 0x45d9f3b); x ^= x >>> 15;
    return (x >>> 0) / 4294967296;
  }

  build() {
    const g = new THREE.InstancedBufferGeometry();
    // a card in three strips, so that a sprig can hang and a leaf can curl
    const at = [], index = [];
    for (let i = 0; i < 4; i++) at.push(-1, i / 1.5 - 1, 0, 1, i / 1.5 - 1, 0);
    for (let i = 0; i < 3; i++) index.push(2 * i, 2 * i + 1, 2 * i + 3, 2 * i, 2 * i + 3, 2 * i + 2);
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(at), 3)); g.setIndex(index);
    this.streams = [['aFrom', this.from], ['aPush', this.push], ['aLook', this.look], ['aFate', this.fate]].map(([name, data]) => {
      const a = new THREE.InstancedBufferAttribute(data, 4).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, a);
      return a;
    });
    g.instanceCount = PIECES;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
    this.uniforms = { uTime: { value: 0 }, uPull: { value: 9.8 }, uUp: { value: new THREE.Vector4(0, 1, 0, 0) }, uWind: { value: new THREE.Vector4() }, uCarAt: { value: new THREE.Vector4() }, uCarTurn: { value: new THREE.Vector4(0, 0, 0, 1) } };
    const material = this.material = new THREE.ShaderMaterial({ uniforms: this.uniforms, side: THREE.DoubleSide });
    material.name = 'tree-debris';
    const port = webgpuPort('tree-debris');
    if (!port) { this.off = true; return; }
    port(material);
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.name = 'tree-debris'; this.mesh.frustumCulled = false; this.mesh.castShadow = false; this.mesh.receiveShadow = true;
    this.mesh.visible = false;
    this.scene.add(this.mesh);
  }

  clear() { this.until = 0; this.fate.fill(0); if (this.mesh) { this.mesh.visible = false; for (const a of this.streams) a.needsUpdate = true; } }

  // One piece on its way: from where (metres from the anchor), how fast, what it looks like.
  throw(kind, x, y, z, vx, vy, vz, size, colour, shade, floor, keep) {
    const o = this.next * 4, { from, push, look, fate, up } = this, hold = HOLD[kind] * (0.7 + 0.6 * this.random());
    this.next = (this.next + 1) % PIECES;
    // when it is down: it falls at its own steady pace once the air has it
    const high = x * up[0] + y * up[1] + z * up[2] - floor, climb = vx * up[0] + vy * up[1] + vz * up[2], sink = this.pull * hold;
    let t = Math.max(0.05, (high + (climb + sink) * hold) / sink);
    for (let i = 0; i < 4; i++) {
      const e = Math.exp(-t / hold), h = high - sink * t + (climb + sink) * hold * (1 - e), v = -sink + (climb + sink) * e;
      t = Math.max(0.04, t - h / Math.min(-0.2, v));
    }
    from[o] = x; from[o + 1] = y; from[o + 2] = z; from[o + 3] = this.time;
    push[o] = vx; push[o + 1] = vy; push[o + 2] = vz; push[o + 3] = hold;
    const s = shade * (0.72 + 0.56 * this.random()), warm = (this.random() - 0.5) * 0.3;
    look[o] = colour.r * s * (1 + warm); look[o + 1] = colour.g * s; look[o + 2] = colour.b * s * (1 - warm); look[o + 3] = size;
    fate[o] = t; fate[o + 1] = t + keep * (0.6 + 0.8 * this.random()); fate[o + 2] = this.random(); fate[o + 3] = kind;
    this.until = Math.max(this.until, this.time + fate[o + 1]);
    this.thrown++;
  }

  // What came of one event of the trees (TreeStrikes.events).
  follow(e, soil) {
    const { tree } = e, a = this.anchor;
    const x = e.at[0] - a.x, y = e.at[1] - a.y, z = e.at[2] - a.z, r = () => this.random() - 0.5;
    const away = Math.hypot(x - this.eye.x, y - this.eye.y, z - this.eye.z), share = Math.min(1, 70 / Math.max(35, away));
    // (from a car one sees them at arm's length: no larger than they grew on this tree, and more of them)
    const close = e.strike.driven, blade = close && this.blade(tree), many = close ? 2.4 * Math.min(1.8, Math.max(1, 0.07 / blade)) : 1;
    this.long = blade;
    const leaf = this.leaves(tree), conifer = tree.conifer, sprig = conifer ? NEEDLES : SPRIG;
    const ground = (px, py, pz) => this.ground(e.strike, px, py, pz);
    const v = e.velocity, fast = Math.min(1, 34 / Math.max(1, Math.hypot(v[0], v[1], v[2])));
    if (e.kind === 'brush' || e.kind === 'hit') {
      // torn out of the crown where the hull goes through it, dragged along and whirled about
      const n = Math.round((e.kind === 'brush' ? 7 + 9 * e.size : 9) * share * many), wide = 0.5 + 0.7 * e.size;
      for (let i = 0; i < n && this.room(); i++) {
        const k = 0.12 + 0.5 * this.random(), big = this.random() < 0.34;
        const px = x + r() * 2 * wide + e.dir[0] * 0.5, py = y + r() * 2 * wide, pz = z + r() * 2 * wide + e.dir[2] * 0.5;
        this.throw(big ? sprig : LEAF, px, py, pz, v[0] * fast * k + e.dir[0] * 5 + r() * 9, v[1] * fast * k + e.dir[1] * 5 + r() * 9, v[2] * fast * k + e.dir[2] * 5 + r() * 9,
          this.size(big, conifer, 0.24, 0.4), leaf, 1, ground(px, py, pz), 9);
      }
    }
    if (e.kind === 'hit' || e.kind === 'break' || e.kind === 'tear') {
      // the wood itself: long pale splinters, and plates of bark
      const n = Math.round((e.kind === 'hit' ? 5 : 8 + 46 * e.size) * share * many * many), along = e.along;
      for (let i = 0; i < n && this.room(); i++) {
        const k = 0.1 + 0.5 * this.random(), l = r() * 1.6, bark = e.kind === 'hit' || this.random() < 0.42;
        const px = x + along[0] * l + r() * e.size, py = y + along[1] * l + r() * e.size, pz = z + along[2] * l + r() * e.size;
        this.throw(bark ? BARK : SPLINTER, px, py, pz, v[0] * fast * k + e.dir[0] * 4 + r() * 8, v[1] * fast * k + e.dir[1] * 4 + r() * 8 + this.up[1] * 2, v[2] * fast * k + e.dir[2] * 4 + r() * 8,
          bark ? (0.05 + 0.09 * this.random()) * (close ? 0.6 : 1) : (0.09 + 0.3 * this.random() * (0.6 + e.size)) * (close ? 0.55 : 1), bark ? this.bark(tree) : RAW_WOOD, 1, ground(px, py, pz), 12);
      }
    }
    if (e.kind === 'break') this.shake(e, tree, leaf, sprig, 22 * share * many, 3, ground);
    if (e.kind === 'shake') this.shake(e, tree, leaf, sprig, 40 * e.size * share * many, 2, ground);
    if (e.kind === 'land') {
      // what the crown throws up where it comes down: its own leaves, and the litter that lay there
      this.shake(e, tree, leaf, sprig, 26 * share * many, 5, ground);
      const n = Math.round(34 * share), len = e.length, s = e.along, rod = e.rod;
      for (let i = 0; i < n && this.room(); i++) {
        const l = (0.25 + 0.75 * this.random()) * len, side = r() * 2 * tree.crown;
        let px = tree.root.x + rod.p0[0] + s[0] * l - a.x + r() * 2 * tree.crown, py = tree.root.y + rod.p0[1] + s[1] * l - a.y, pz = tree.root.z + rod.p0[2] + s[2] * l - a.z + side;
        const floor = ground(px, py, pz), lift = floor + 0.1 - (px * this.up[0] + py * this.up[1] + pz * this.up[2]);
        px += this.up[0] * lift; py += this.up[1] * lift; pz += this.up[2] * lift;
        const out = 2.5 + 5 * this.random(), up = 1.5 + 5 * this.random();
        this.throw(LEAF, px, py, pz, r() * 2 * out + this.up[0] * up, r() * 2 * out + this.up[1] * up, r() * 2 * out + this.up[2] * up, 0.05 + 0.06 * this.random(), soil, 1.3, floor, 8);
      }
    }
  }

  // Leaves let go all over a crown.
  shake(e, tree, leaf, sprig, n, speed, ground) {
    const { rod } = e, s = e.along, r = () => this.random() - 0.5, a = this.anchor;
    for (let i = 0; i < n && this.room(); i++) {
      const l = (0.35 + 0.62 * this.random()) * rod.length, wide = tree.crown * 0.85, big = this.random() < 0.3;
      const px = tree.root.x + rod.p0[0] + s[0] * l - a.x + r() * 2 * wide, py = tree.root.y + rod.p0[1] + s[1] * l - a.y + r() * 1.2 * wide, pz = tree.root.z + rod.p0[2] + s[2] * l - a.z + r() * 2 * wide;
      this.throw(big ? sprig : LEAF, px, py, pz, rod.v1[0] * 0.5 + r() * 2 * speed, rod.v1[1] * 0.4 + r() * 2 * speed, rod.v1[2] * 0.5 + r() * 2 * speed,
        this.size(big, tree.conifer, 0.2, 0.36), leaf, 1, ground(px, py, pz), 9);
    }
  }

  // Leaves blown out of the crowns under a hull that hovers or skims them.
  blow(trees, wash, dt) {
    if (!(wash.push > 0.12) || !trees.near.length) return;
    this.owed = Math.min(60, (this.owed || 0) + 150 * wash.push * dt);
    for (let tries = 0; this.owed >= 1 && tries < 40 && this.room(); tries++) {
      const tree = trees.near[Math.floor(this.random() * trees.near.length)], a = this.anchor;
      const dx = tree.root.x - wash.center.x, dy = tree.root.y - wash.center.y, dz = tree.root.z - wash.center.z, far = Math.hypot(dx, dy, dz);
      if (tree.radius < 0.06 || this.random() > 1 - far / wash.radius) continue;
      this.owed--;
      const h = (0.55 + 0.42 * this.random()) * tree.height, r = () => this.random() - 0.5, out = (4 + 9 * wash.push * this.random()) / Math.max(4, far);
      const px = tree.root.x + tree.up[0] * h - a.x + r() * 1.7 * tree.crown, py = tree.root.y + tree.up[1] * h - a.y + r() * 1.7 * tree.crown, pz = tree.root.z + tree.up[2] * h - a.z + r() * 1.7 * tree.crown;
      const floor = dot([tree.root.x - a.x, tree.root.y - a.y, tree.root.z - a.z], this.up);
      this.throw(this.random() < 0.14 ? (tree.conifer ? NEEDLES : SPRIG) : LEAF, px, py, pz, dx * out * 3 + r() * 5, dy * out * 3 + r() * 5, dz * out * 3 + r() * 5, 0.06 + 0.05 * this.random(), this.leaves(tree), 1, floor, 7);
    }
  }

  room() { return this.thrown < PER_FRAME; }
  leaves(tree) { return tree.leaf || _c.setRGB(0.08, 0.13, 0.04); }
  // The colour a species gives its bark is only laid over the scan of one, which has the brown in it.
  bark(tree) {
    if (!tree.bark) return LITTER;
    const light = 0.2126 * tree.bark.r + 0.7152 * tree.bark.g + 0.0722 * tree.bark.b;
    return _bark.setRGB(1.3 * light, 0.96 * light, 0.64 * light);
  }

  // metres from the foot of a leaf to its tip, on this tree
  blade(tree) { const of = LEAF_SPRIGS[tree.card]?.blade; return Math.min(0.2, Math.max(0.025, (of ? (of[0] + of[1]) / 2 : 0.07) * tree.wide)); }
  // half the length of a sprig, or of a leaf by itself
  size(big, conifer, least, more) {
    if (this.long) return big ? this.long * (conifer ? 1.6 : 1.1 + 0.8 * this.random()) : conifer ? 0.025 : this.long * (0.4 + 0.25 * this.random());
    return big ? least + more * this.random() : conifer ? 0.05 : 0.055 + 0.05 * this.random();
  }

  // the ground under a piece, along the anchor's own up
  ground(strike, x, y, z) {
    const { root } = strike.tree, a = this.anchor, ox = root.x - a.x, oy = root.y - a.y, oz = root.z - a.z;
    const g = strike.ground ? this.trees.groundUnder(strike, x - ox, y - oy, z - oz) : 0;
    return ox * this.up[0] + oy * this.up[1] + oz * this.up[2] + g;
  }

  rehearse(trees) {
    if (!this.streams) { this.build(); return; }
    this.anchor.copy(trees.hull.at); this.up = [0, 1, 0]; this.trees = trees; this.thrown = 0; this.eye = _w.set(0, 0, 0);
    for (const e of trees.events) this.follow(e, LITTER);
    this.trees = null; this.until = 0; this.fate.fill(0);
  }

  // Once a frame, after the trees have been struck. `eye`: the camera in the
  // frame of the planet; `place`: puts the mesh into the world.
  update(dt, trees, wash, planet, eye, place) {
    if (this.off) return;
    this.time += dt;
    if (planet !== this.planet) { this.planet = planet; if (this.until) this.clear(); }
    const alive = planet && this.time < this.until, some = planet && (trees.events.length || wash.push > 0.12 && trees.near.length);
    if (!alive && !some) {
      if (this.mesh) this.mesh.visible = false;
      if (this.time > 600) this.time = 0;
      // what the trees that are nowhere lose is never seen (TreeStrikes.rehearse)
      if (trees.trial) this.rehearse(trees.trial.strikes);
      return;
    }
    if (!this.streams) { this.build(); if (this.off) return; }
    if (!alive) {
      // nothing in the air: begin anew where things happen now
      this.anchor.copy(eye); _v.copy(eye).normalize(); this.up = [_v.x, _v.y, _v.z]; this.until = 0; this.time = 0; this.fate.fill(0); this.whole = true;
    }
    // the soil and the wind of the wood it happens in
    const wood = trees.forest?.uniforms, soil = wood?.uTreeFloor?.value || LITTER;
    this.trees = trees; this.pull = planet.gravity > 0 ? planet.gravity : 9.8; this.thrown = 0;
    this.eye = _w.copy(eye).sub(this.anchor);
    const first = this.next;
    for (const e of trees.events) { if (!this.room()) break; this.follow(e, soil); }
    this.blow(trees, wash, dt);
    if (this.thrown || this.whole) for (const a of this.streams) {
      a.clearUpdateRanges();
      if (!this.whole) {
        const n = Math.min(this.thrown, PIECES - first);
        a.addUpdateRange(first * 4, n * 4);
        if (n < this.thrown) a.addUpdateRange(0, (this.thrown - n) * 4);
      }
      a.needsUpdate = true;
    }
    this.whole = false;
    const u = this.uniforms;
    u.uTime.value = this.time; u.uPull.value = this.pull; u.uUp.value.set(this.up[0], this.up[1], this.up[2], 0);
    if (wood?.uTreeWindAxis) { const a = wood.uTreeWindAxis.value, k = 0.8 + 6 * wood.uTreeWind.value.w; u.uWind.value.set(a.x * k, a.y * k, a.z * k, 0); }
    u.uCarAt.value.copy(trees.carRelative(this.anchor)); u.uCarTurn.value.copy(trees.carTurn);
    place(this.anchor, this.mesh);
    this.mesh.visible = true;
  }
}
