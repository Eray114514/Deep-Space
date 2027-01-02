// The smoke that stands over open melt. The country about the camera is searched cell by cell
// for places that glow, a little each frame, and the greatest columns among those near enough
// are drawn (webgpu/world/materials/fumes-wgsl.js). A cell always has the same one.
// Over the hot springs of the mineral worlds (landform/springs.js) stands white steam, and on their
// hillsides, where no water lies, it comes out of a vent no wider than a few paces.
import * as THREE from 'three';
import { webgpuPort } from './webgpu/registry.js';
import { liteCloudNoiseTexture } from './cloud/lite-cloud-noise.js';
import { cellIndex, hash3, locate, nodePosition } from './landform/lattice.js';
import { unit } from './landform/shape.js';
import { springsAbout } from './landform/springs.js';
import { SunOverLand } from './surface/sun-over-land.js';

const CELL = 1500, REACH = 11, SEEN = REACH * CELL;   // metres to a cell, cells to either side, and how far a column is seen
const STEAMS = 11, STEAM_SEEN = 4600;                  // cells of springs to either side, and how far their steam is seen
const MOST = 10, BUDGET = 0.8;                         // columns at one time; ms a frame for the search
const V = THREE.Vector3, _d = new V(), _e = new V(), _n = new V(), _s = new V(), _m = new THREE.Matrix4(), clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

export class Fumes {
  constructor(scene) {
    this.root = new THREE.Group(); this.root.name = 'fumes'; this.root.visible = false; scene.add(this.root);
    this.cells = new Map(); this.waiting = []; this.found = []; this.eye = new V(); this.last = new V(1e9, 0, 0); this.at = {}; this.mark = {}; this.age = 0; this.meshes = [];
    const box = new THREE.BoxGeometry(2, 2, 2); this.box = new THREE.BufferGeometry(); this.box.setAttribute('position', box.attributes.position); this.box.setIndex(box.index);
  }

  /** `light`: the lights the ground is drawn with; `whole`: finish the search before going on (for pictures). */
  update(p, { nav, camera, time, wind, light, whole = false }) {
    this.root.visible = false;
    const springs = p?.type === 'toxic' && !p.bare; if (!springs && (p?.type !== 'lava' || !p.bare) || !(p.atmoDensity > 0.05) || !webgpuPort('fumes')) return;
    if (this.planet !== p) { this.planet = p; this.cells.clear(); this.found.length = this.waiting.length = 0; this.last.set(1e9, 0, 0); }
    const { eye, root } = this; camera.getWorldPosition(root.position); root.quaternion.copy(p.frameOrientation);
    p.worldPositionToLocal(nav, eye).add(p.worldOffsetToLocal(root.position, _d)); const high = eye.length() - p.R; if (high > (springs ? 5000 : 14000)) return;
    if (eye.distanceToSquared(this.last) > (springs ? 260 * 260 : 700 * 700)) { if (springs) this.springs(eye); else this.search(eye); }
    const end = performance.now() + (whole ? 4000 : BUDGET); while (this.waiting.length && performance.now() < end) { if (springs) this.steam(this.waiting.pop()); else this.open(this.waiting.pop()); }
    if (this.age++ % 15 === 0 || whole) { for (const f of this.found) f.away = f.at3.distanceTo(eye); this.found.sort((a, b) => b.high / (b.away + 400) - a.high / (a.away + 400)); }
    root.visible = this.found.length > 0; p.worldOffsetToLocal(light.sun, _s); let k = 0, asked = false;
    for (const f of this.found) {
      if (k >= (springs ? MOST : 3)) break; const seen = springs ? STEAM_SEEN : SEEN, told = (1 - smooth(0.7 * seen, seen, f.away)) * (springs ? 0.86 * smooth(0.9 * f.wide, 3 * f.wide, f.away) : smooth(4 * f.wide, 14 * f.wide, f.away));   // (who stands in one sees haze and no column)
      if (told <= 0) continue;
      // (no shadow map has it: whether a mountain stands between it and the sun is asked of the land, for its foot and for its top, one of them all a frame)
      const lit = f.lit ??= [new SunOverLand(), new SunOverLand()], fresh = lit[0].share === undefined; if (fresh && asked && !whole) continue;
      if (fresh || whole || !asked && (this.age >> 1) % this.found.length === k) { asked = true; for (let i = 0; i < 2; i++) if (fresh || whole || i === (this.age & 1)) lit[i].update(0.2, p, _e.copy(f.at3).addScaledVector(_n.copy(f.at3).normalize(), i ? 0.8 * f.high : 2), light.sun, whole); }
      const m = this.meshes[k] ??= this.make(), u = m.material.uniforms, up = _d.copy(f.at3).normalize(); k++;
      // it goes with the wind, and where there is none to speak of with the turning of the world
      const way = this.way(f, up, wind), [x, y, z] = way.axes; m.visible = true; m.position.subVectors(f.at3, eye); m.quaternion.setFromRotationMatrix(_m.makeBasis(x, y, z));
      const lean = clamp(way.speed / 9, 0.35, 1.9), dark = _s.dot(y); u.uSun.value.set(_s.dot(x), dark, _s.dot(z), time % 3600);
      u.uSunE.value.set(light.key.r, light.key.g, light.key.b, told); u.uSkyE.value.set(light.sky.r, light.sky.g, light.sky.b, f.ash); u.uGroundE.value.set(light.bounce.r, light.bounce.g, light.bounce.b, way.speed);
      u.uGlow.value.set(0.55 * f.heat, 0.115 * f.heat, 0.010 * f.heat, f.wide); u.uSize.value.set(f.high, f.high * 2.2 * lean, 2.2 * (f.wide + 0.19 * f.high + 0.286 * f.high * lean), f.own);
      u.uFoot.value.set(f.lie ? f.lie.dot(x) : 0, f.lie ? f.lie.dot(z) : 0, f.lit[0].share, f.lit[1].share);
    }
    for (; k < this.meshes.length; k++) this.meshes[k].visible = false;
  }

  way(f, up, wind) {
    const w = f.way ??= { axes: [new V(), new V(), new V()], speed: 0 }, [x, y, z] = w.axes; y.copy(up); x.set(wind?.x ?? 0, wind?.y ?? 0, wind?.z ?? 0); x.addScaledVector(y, -x.dot(y)); w.speed = x.length();
    if (w.speed < 1.5) { x.set(-up.z, 0.25 * up.x, up.x); x.addScaledVector(y, -x.dot(y)); w.speed = 4; }
    x.normalize(); z.crossVectors(x, y); return w;
  }

  make() {
    const vec = () => ({ value: new THREE.Vector4() }), uniforms = { uSun: vec(), uSunE: vec(), uSkyE: vec(), uGroundE: vec(), uGlow: vec(), uSize: vec(), uFoot: vec(), uNoise: { value: liteCloudNoiseTexture() } };
    const material = new THREE.ShaderMaterial({ uniforms, transparent: true, depthWrite: false, side: THREE.BackSide }); material.name = 'fumes'; webgpuPort('fumes')(material);
    const mesh = new THREE.Mesh(this.box, material); mesh.name = 'fumes'; mesh.renderOrder = 7; mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = false; this.root.add(mesh); return mesh;
  }

  search(eye) {
    this.last.copy(eye); const n = this.n = Math.max(8, Math.round(Math.PI / 2 * this.planet.R / CELL)), d = _d.copy(eye).normalize(), a = locate(d.x, d.y, d.z, this.at), i0 = Math.floor(a.s * n), j0 = Math.floor(a.t * n), f = a.f, keep = new Map(); this.waiting.length = 0;
    for (let j = -REACH; j <= REACH; j++) for (let i = -REACH; i <= REACH; i++) { const c = cellIndex(n, f, i0 + i, j0 + j); if (c < 0 || i * i + j * j > REACH * REACH) continue; const had = this.cells.get(c); keep.set(c, had); if (had === undefined) this.waiting.push([c, i * i + j * j]); }
    this.cells = keep; this.found = []; for (const c of keep.values()) if (c) this.found.push(c); this.waiting.sort((a, b) => b[1] - a[1]); this.age = 0;
  }

  // The wide pools about, the nearest first to be stood on their ground.
  springs(eye) {
    this.last.copy(eye); const { R } = this.planet, d = _d.copy(eye).normalize(), keep = new Map(); this.waiting.length = 0;
    for (const pool of springsAbout(R, d, STEAMS)) { if (pool.radius < 9) continue; const key = pool.own * 65536 + pool.radius, had = this.cells.get(key); keep.set(key, had); if (had === undefined) this.waiting.push([key, pool, (pool.x - d.x) ** 2 + (pool.y - d.y) ** 2 + (pool.z - d.z) ** 2]); }
    this.cells = keep; this.found = []; for (const f of keep.values()) if (f) this.found.push(f); this.waiting.sort((a, b) => b[2] - a[2]); this.age = 0;
  }

  // Steam is white, and thins away at a height that goes with the size of the water it comes from.
  // (there is water only where the ground is level, a vent where it is not, and by a river neither: SPRINGS_AT.ground in springs-wgsl.js)
  steam([key, pool]) {
    const p = this.planet, { R, fullMaxFreq: full } = p, up = new V(pool.x, pool.y, pool.z).normalize(), h = p.height(up, full); this.cells.set(key, null); if (h - p.seaLevel < 14 || p.groundAt(up).river < 90) return;
    _e.set(up.z, 0, -up.x).normalize(); _n.crossVectors(up, _e); const over = Math.max(5, 0.6 * pool.radius), at = (way, k) => p.height(_d.copy(up).addScaledVector(way, k * over / R).normalize(), full), a = (at(_e, 1) - at(_e, -1)) / (2 * over), b = (at(_n, 1) - at(_n, -1)) / (2 * over), steep = Math.hypot(a, b);
    if (steep > 0.8) return; const wet = steep < 0.1, f = { own: pool.own, ash: -0.95, high: (24 + 2.6 * pool.radius) * (0.7 + 0.6 * pool.own), wide: wet ? 0.42 * pool.radius : Math.min(5, 1.6 + 0.07 * pool.radius), heat: 0, away: 0, lie: _e.clone().multiplyScalar(a).addScaledVector(_n, b) };
    f.at3 = up.clone().multiplyScalar(R + h); f.away = f.at3.distanceTo(this.eye); this.found.push(f); this.cells.set(key, f);
  }

  open([cell]) {
    const p = this.planet, m = this.mark, R = p.R, h = hash3(cell, 5, 9041), see = R / 25; this.cells.set(cell, null); if (unit(h) > 0.17) return;
    let best = 0, x = 0, y = 0, z = 0; const q = {};
    for (let k = 0; k < 7; k++) { nodePosition(this.n, cell, 9100 + k, q, 0.45); p.bare.sample(q.x, q.y, q.z, see, m); if (m.second > best) { best = m.second; x = q.x; y = q.y; z = q.z; } }
    if (best < 0.22) return;
    // how much of the ground round about is open
    let all = 0; for (let k = 0; k < 8; k++) { const r = (k & 1 ? 90 : 260) / R, a = k * 2.4; _d.set(x + r * Math.cos(a) * (1 - x * x), y + r * Math.sin(a) * (1 - y * y), z - r * (Math.cos(a) * x + Math.sin(a) * y) * z).normalize(); p.bare.sample(_d.x, _d.y, _d.z, see, m); all += m.second / 8; }
    const size = Math.sqrt(clamp(0.25 * best + 1.6 * all)), up = new V(x, y, z).normalize(), f = { own: unit(h, 10), ash: unit(h, 20) ** 2, high: (220 + 1500 * size * size) * (0.45 + 1.1 * unit(h, 5)), wide: 9 + 42 * size * (0.4 + 1.2 * unit(h, 14)), heat: 0.5 + 1.5 * size, away: 1e9 };
    f.at3 = up.clone().multiplyScalar(R + p.height(up, p.fullMaxFreq)); f.away = f.at3.distanceTo(this.eye); this.found.push(f); this.cells.set(cell, f);
  }
}
