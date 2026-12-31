import * as THREE from 'three';
import { textureLoader } from './binary-asset.js';
import { DETAIL, FAR_RATIO, HULLS, HullSet } from './ring-chip-hull.js';
import { MIST_REACH } from './ring-optics.js';
import { BLOCK, REACH, RingRocks, SIZES, place } from './ring-rocks.js';
import { RingWreck } from './ring-wreck.js';
import { webgpuPort } from './webgpu/registry.js';

const TAU = Math.PI * 2, SIDE = 2 * REACH / BLOCK + 1;
const AWAKE = 140000;          // metres from the ring at which its rocks begin to be drawn
const NEAREST = 150000;        // and at which their shapes begin to be made
const SLICE = 2.5;             // milliseconds of that at a time

// The terrain library ships these CC0 scans as linear channel data.
// Use neutral texels until the optional images are decoded.
function scan(name, neutral, owner) {
  const tile = new THREE.DataTexture(new Uint8Array([...neutral, 255]), 1, 1);
  tile.needsUpdate = true;
  const uniform = { value: tile };
  if (typeof document !== 'undefined') {
    const loader = textureLoader(THREE.Texture, { show: () => owner.mesh.visible });
    const incoming = loader.load('/assets/surfaces/scan/rock_face_03_' + name + '.webp', texture => {
      if (!uniform.value) return texture.dispose();
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.anisotropy = 8;
      tile.removeEventListener('dispose', cancel);
      uniform.value = texture;
      tile.dispose();
    });
    const cancel = () => incoming.dispose();
    tile.addEventListener('dispose', cancel);
  }
  return uniform;
}

// Sixty-four small quads: one block of the lattice.
function quads() {
  const g = new THREE.InstancedBufferGeometry(), corner = [], index = [];
  for (let c = 0; c < BLOCK * BLOCK; c++) {
    for (const [x, y] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) corner.push(x, y, c);
    index.push(c * 4, c * 4 + 1, c * 4 + 2, c * 4, c * 4 + 2, c * 4 + 3);
  }
  g.setIndex(index);
  g.setAttribute('position', new THREE.Float32BufferAttribute(corner, 3));
  return g;
}

// The rocks of a ring round the eye, and the haze that they come out of.
export class RingDebrisField {
  constructor(spec, { axisQuat, uniforms }) {
    this.spec = spec;
    this.uniforms = uniforms;
    this.rocks = new RingRocks(spec);
    this.mesh = new THREE.Group();
    this.mesh.name = 'Orbital debris';
    this.mesh.visible = false;
    this.axis = axisQuat ? axisQuat.clone() : new THREE.Quaternion();
    this.inverse = this.axis.clone().invert();
    this.camera = new THREE.Vector3();      // the eye in the ring's own frame
    this.eye = { r: 0, y: 0, turn: 0 };
    this.far = this.dust = this.scans = null;
    this.hulls = []; this.parts = [];       // [step][hull] -> mesh
    this.pending = null;
    this.hazeReady = false;
    this.wreck = new RingWreck(this);
  }

  // Where the eye is in the lattices, for every shader of this ring.
  frame(eye) {
    const { uniforms: u, spec, rocks } = this, was = this.last ??= new THREE.Vector3();
    const c = this.camera.copy(eye).applyQuaternion(this.inverse);
    const r = Math.hypot(c.x, c.z), angle = Math.atan2(c.z, c.x), turn = (angle / TAU + 1) % 1;
    const cos = r > 0 ? c.x / r : 1, sin = r > 0 ? c.z / r : 0;
    Object.assign(this.eye, { r, y: c.y, turn, angle, cos, sin });
    u.uSpan.value.set(spec.innerR, spec.outerR, u.uSpan.value.z, 1 / (spec.outerR - spec.innerR));
    u.uEye.value.set(r, c.y, cos, sin);
    u.uSlab.value.x = (r - spec.innerR) / (spec.outerR - spec.innerR);
    u.uSlab.value.w = rocks.seed;
    const dx = c.x - was.x, dz = c.z - was.z;
    u.uMoved.value.set(dx * cos + dz * sin, c.y - was.y, dz * cos - dx * sin, 0);
    was.copy(c);
    rocks.streaks.forEach((s, k) => {
      const a = r / s.a + turn * s.climb, b = turn * s.round, ia = Math.floor(a), ib = Math.floor(b);
      u.uStreak.value.set([a - ia, b - ib, 1 / s.a, s.climb / TAU], k * 4);
      u.uStreakAt.value.set([ia, ib, s.round, s.climb], k * 4);
    });
    rocks.sizes.forEach((s, k) => {
      const i = r / s.cell, j = turn * s.round, wi = Math.floor(i), wj = Math.floor(j);
      u.uCell.value.set([i - wi, j - wj, s.cell, TAU / s.round], k * 4);
      u.uCellAt.value.set([wi, wj, s.round, 0], k * 4);
    });
    for (const [to, from] of [[u.uSunA, u.uStarDir0], [u.uSunB, u.uStarDir1]]) {
      const x = from.value.dot(u.uRingRight.value), y = from.value.dot(u.uRingNormal.value), z = from.value.dot(u.uRingForward.value);
      to.value.x = x * cos + z * sin; to.value.y = y; to.value.z = z * cos - x * sin;
    }
  }

  // Everything that the eye does not need yet is left unmade.
  update(eye) {
    this.frame(eye);
    const { innerR, outerR } = this.spec, { r, y, angle } = this.eye, u = this.uniforms;
    const range = Math.max(Math.abs(y), innerR - r, r - outerR);
    this.range = range;
    this.mesh.visible = range < AWAKE && u.uSlab.value.y > 0;
    // (until the haze can be drawn, the far sheet goes on to the eye by itself)
    const boxed = range < MIST_REACH && this.mesh.visible && this.hazeReady;
    u.uRim.value.w = boxed ? 1 : 0;
    if (!this.mesh.visible) return;
    this.mesh.position.copy(eye);
    this.mesh.quaternion.setFromAxisAngle(UP, -angle).premultiply(this.axis);
    this.dust ??= this.addDust();
    this.dust.visible = boxed;
    this.far ??= this.addFar();
    this.listBlocks();
    this.listHulls();
    this.rocks.ahead(r, this.eye.turn, range, FAR_RATIO);
    if (range < NEAREST) this.prepareNext();
  }

  addDust() {
    const material = new THREE.ShaderMaterial({ uniforms: this.uniforms, transparent: true, depthWrite: false, side: THREE.BackSide });
    webgpuPort('ring-dust')?.(material);
    return this.add('Ring haze', new THREE.BoxGeometry(2 * MIST_REACH, 2 * MIST_REACH, 2 * MIST_REACH), material, 3);
  }

  addFar() {
    const material = new THREE.ShaderMaterial({ uniforms: this.uniforms, transparent: true, depthWrite: false });
    webgpuPort('ring-debris')?.(material, 'far');
    const geometry = quads(), places = new Uint32Array(SIZES.length * SIDE * SIDE);
    for (let n = 0; n < places.length; n++) places[n] = Math.floor(n / SIDE / SIDE) << 16 | (Math.floor(n / SIDE) % SIDE) << 8 | n % SIDE;
    geometry.setAttribute('block', new THREE.InstancedBufferAttribute(places, 1));
    geometry.setAttribute('broken', new THREE.InstancedBufferAttribute(new Uint32Array(places.length * 2), 2).setUsage(THREE.DynamicDrawUsage));
    geometry.instanceCount = 0;
    return this.add('Ring rocks far', geometry, material, 4);
  }

  add(name, geometry, material, order = 0) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name; mesh.frustumCulled = false; mesh.renderOrder = order;
    this.mesh.add(mesh);
    return mesh;
  }

  // The far picture is of the blocks about the eye, which the shader counts off by itself:
  // here only how many sizes show at all, and which rocks of which block are broken.
  listBlocks() {
    const { rocks, far: { geometry } } = this, { sizes } = rocks;
    let n = 0;
    while (n < sizes.length && this.range <= sizes[n].cell * REACH) n++;
    geometry.instanceCount = n * SIDE * SIDE;
    if (!rocks.version) return;
    const { r, turn } = this.eye, at = sizes.map(s => [Math.floor(r / s.cell / BLOCK), Math.floor(turn * s.round / BLOCK)]);
    const key = at.join() + '|' + rocks.version;
    if (key === this.listed) return;
    this.listed = key;
    const { broken } = geometry.attributes, marks = this.marks ??= [], was = marks.length;
    for (const m of marks) broken.array[m] = 0;
    marks.length = 0;
    rocks.broken.forEach((gone, level) => {
      const [bi, bj] = at[level], round = sizes[level].round / BLOCK, half = REACH / BLOCK;
      for (const { i, j } of gone.values()) {
        const di = (i >> 3) - bi + half, dj = (((j >> 3) - bj + half) % round + round) % round;
        if (di < 0 || di >= SIDE || dj >= SIDE) continue;
        const bit = (i & 7) + (j & 7) * 8, m = ((level * SIDE + di) * SIDE + dj) * 2 + (bit >> 5);
        broken.array[m] |= 1 << (bit & 31); marks.push(m);
      }
    });
    if (was || marks.length) broken.needsUpdate = true;
  }

  // Rocks that are near enough to have a shape, each in the step of detail its distance asks for.
  listHulls() {
    this.rocks.tick();
    const { r, y, turn } = this.eye, { rocks } = this, eye = turn * TAU, counts = this.counts ??= DETAIL.map(() => new Uint16Array(HULLS));
    for (const c of counts) c.fill(0);
    for (const s of rocks.sizes) {
      const reach = s.large * FAR_RATIO;
      if (this.range > reach + s.deep) continue;
      const along = s.round / (TAU * r), wide = s.cell * BLOCK, round = s.round / BLOCK;
      const i1 = Math.max(0, Math.floor((r - reach) / wide)), i2 = Math.floor((r + reach) / wide);
      const j0 = turn * s.round / BLOCK, dj = reach * along / BLOCK;
      for (let i = i1; i <= i2; i++) for (let j = Math.floor(j0 - dj); j <= Math.floor(j0 + dj); j++) {
        // (the whole block is at least this far off, so its smaller rocks may all be passed over)
        const aside = Math.max(0, i * wide - r, r - (i + 1) * wide), ahead = Math.max(0, j - j0, j0 - j - 1) * BLOCK / along, least = Math.sqrt(aside * aside + ahead * ahead) * .97 / FAR_RATIO;
        if (least > s.large) continue;
        for (const rock of rocks.block(s.level, i, (j % round + round) % round)) {
          if (rock.top < least) break;
          // (most of a block is too far off for the size it could have: seen without a sine)
          const out = rock.r - r, most = rock.top * FAR_RATIO;
          let on = (rock.turn - turn) * TAU * r;
          if (Math.abs(on) > 3 * r) on -= Math.sign(on) * TAU * r;
          if (out * out + on * on > most * most * 1.05 || !rocks.settle(rock)) continue;
          const up = rock.y - y, far = rock.radius * FAR_RATIO;
          if (out * out + on * on + up * up > far * far * 1.05) continue;
          place(rock, r, eye);
          const ratio = Math.sqrt(rock.x * rock.x + up * up + rock.z * rock.z) / rock.radius;
          if (ratio >= FAR_RATIO || rocks.isBroken(rock.level, rock.i, rock.j)) continue;
          const hull = rock.words[3] % HULLS;
          let step = 0;
          while (step < DETAIL.length - 1 && ratio < DETAIL[step + 1]) step++;
          while (step > 0 && !this.parts[step]?.[hull]) step--;
          const part = this.parts[step]?.[hull];
          if (!part) continue;
          let list = part.geometry.attributes.cell, n = counts[step][hull];
          if (n * 4 >= list.array.length) {
            const more = new THREE.InstancedBufferAttribute(new Uint32Array(list.array.length * 2), 4).setUsage(THREE.DynamicDrawUsage);
            more.array.set(list.array); part.geometry.setAttribute('cell', more); list = more;
          }
          list.array[n * 4] = rock.i; list.array[n * 4 + 1] = rock.j; list.array[n * 4 + 2] = rock.level;
          counts[step][hull]++;
        }
      }
    }
    this.parts.forEach((row, step) => row.forEach((part, hull) => {
      const n = counts[step][hull], g = part.geometry;
      part.visible = n > 0;
      if (n) g.attributes.cell.needsUpdate = true;
      g.instanceCount = n;
    }));
  }

  // The scans of ice and rock, for whoever draws a piece of this ring.
  maps() {
    return this.scans ??= { rockColor: scan('color', [114, 114, 114], this), rockNormal: scan('nrm', [128, 128, 220], this) };
  }

  hull(n) { return this.hulls[n] ??= new HullSet(this.spec.seed + ':' + n); }

  addHull(step, hull) {
    this.maps();
    const material = this.hullLooks?.[step] ?? new THREE.ShaderMaterial({
      uniforms: { ...this.uniforms, ...this.scans, uDetail: { value: new THREE.Vector4(DETAIL[step], step, 0, 0) } },
    });
    if (!this.hullLooks?.[step]) { webgpuPort('ring-debris')?.(material, step > 1 ? 'fine' : 'plain'); (this.hullLooks ??= [])[step] = material; }
    const geometry = this.hull(hull).step(step);
    geometry.setAttribute('cell', new THREE.InstancedBufferAttribute(new Uint32Array(4 * (step > 2 ? 16 : 256)), 4).setUsage(THREE.DynamicDrawUsage));
    geometry.instanceCount = 0;
    const part = this.add('Ring rocks ' + step + '.' + hull, geometry, material);
    part.visible = false;
    (this.parts[step] ??= [])[hull] = part;
    return part;
  }

  nextHull() {
    for (let step = 0; step < DETAIL.length; step++) for (let hull = 0; hull < HULLS; hull++) if (!this.parts[step]?.[hull]) return [step, hull];
    return null;
  }

  // The shapes, a little in each idle moment, all of them before the first rock is near.
  *making() {
    for (let next; (next = this.nextHull());) { const hull = this.hull(next[1]); while (hull.steps.length <= next[0]) { hull.more(); yield; } this.addHull(...next); yield; }
    this.wreck.build();
  }

  prepareNext() {
    if (this.pending !== null || this.made || !globalThis.requestIdleCallback) return;
    this.pending = requestIdleCallback(() => {
      this.pending = null;
      if (!this.mesh.visible) return;
      this.work ??= this.making();
      for (const until = performance.now() + SLICE; !this.made && performance.now() < until;) this.made = this.work.next().done;
      this.prepareNext();
    }, { timeout: 80 }); // Continuous RAF can starve idle callbacks for the whole crossing.
  }

  // The programs and the fixed buffers, ahead of the frame that first draws with them.
  stageApproach(prepare, stage) {
    if (!this.mesh.visible) return false;
    if (!this.hazeReady && !(this.hazeReady = Boolean(prepare(this.dust)))) return true;
    if (!this.scans) return false;
    if (this.wreck.pools) prepare(this.wreck.group);
    if (!this.parts[2]?.[0] || !prepare(this.mesh)) return false;
    if (this.scans.rockColor.value.isDataTexture || this.scans.rockNormal.value.isDataTexture) return false;
    for (const row of this.parts) for (const part of row) if (!part.visible && !stage(part)) return true;
    if (!this.wreck.pools || !prepare(this.wreck.group)) return false;
    for (const part of this.wreck.parts) if (!part.visible && !stage(part)) return true;
    return false;
  }

  dispose() {
    if (this.pending !== null) cancelIdleCallback(this.pending);
    this.pending = null;
    this.wreck.dispose();
    const materials = new Set();
    for (const part of this.mesh.children) { part.geometry.dispose(); materials.add(part.material); }
    for (const material of materials) material.dispose();
    for (const uniform of Object.values(this.scans ?? {})) { uniform.value.dispose(); uniform.value = null; }
    this.scans = this.far = this.dust = this.hullLooks = null;
    this.hulls.length = this.parts.length = 0;
    this.rocks.forget();
    this.mesh.clear();
    this.mesh.visible = false;
  }
}
const UP = new THREE.Vector3(0, 1, 0);
