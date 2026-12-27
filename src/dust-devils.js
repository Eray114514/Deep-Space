// Whirls of dust that wander over dry plains in the heat of the day. The country is divided into
// cells and time into spans: whether one rises in a cell in this span, where, how tall and which
// way it goes all follow from the two, so that everyone who looks at an hour sees the same ones.
import * as THREE from 'three';
import { webgpuPort } from './webgpu/registry.js';
import { liteCloudNoiseTexture } from './cloud/lite-cloud-noise.js';
import { cellIndex, hash3, locate, nodePosition } from './landform/lattice.js';
import { unit } from './landform/shape.js';

const CELL = 2400, REACH = 7, SEEN = REACH * CELL;   // metres to a cell, cells to either side, how far one is seen
const SPAN = 420, CHANCE = 0.055, MOST = 7;          // seconds; of a cell in a span; at one time
const WHERE = { desert: 1, barren: 0.7, exotic: 0.6 };
const V = THREE.Vector3, _d = new V(), _s = new V(), _n = new V(), _m = new THREE.Matrix4(), clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

export class DustDevils {
  constructor(scene) {
    this.root = new THREE.Group(); this.root.name = 'dust-devils'; this.root.visible = false; scene.add(this.root);
    this.found = new Map(); this.eye = new V(); this.at = {}; this.mark = {}; this.meshes = []; this.waiting = [];
    const box = new THREE.BoxGeometry(2, 2, 2); this.box = new THREE.BufferGeometry(); this.box.setAttribute('position', box.attributes.position); this.box.setIndex(box.index);
  }

  /** `light`: the lights the ground is drawn with; `whole`: finish the search before going on (for pictures). */
  update(p, { nav, camera, time, light, whole = false }) {
    this.root.visible = false;
    const many = WHERE[p?.type] ?? 0; if (!many || !p.bare || !(p.atmoDensity > 0.05) || !webgpuPort('dust-devil')) return;
    if (this.planet !== p) { this.planet = p; this.found.clear(); this.waiting.length = 0; this.key = null; this.mark = {}; }   // (what one world says of its ground another may not mention)
    const { eye, root } = this; camera.getWorldPosition(root.position); root.quaternion.copy(p.frameOrientation);
    p.worldPositionToLocal(nav, eye).add(p.worldOffsetToLocal(root.position, _d)); if (eye.length() - p.R > 9000) return;
    p.worldOffsetToLocal(light.sun, _s); if (_d.copy(eye).normalize().dot(_s) < 0.1) return;
    this.search(eye, time, many); const end = performance.now() + (whole ? 4000 : 0.5); while (this.waiting.length && performance.now() < end) this.open(this.waiting.pop());
    let k = 0;
    for (const f of this.found.values()) {
      if (!f || k >= MOST) continue; const t = time - f.from; if (t <= 0 || t >= f.last) continue;
      const up = _d.copy(f.at3).addScaledVector(f.way, f.pace * (t - 0.5 * f.last) / p.R).normalize(), high = up.dot(_s);
      const told = smooth(0, 0.18 * f.last, t) * (1 - smooth(0.72 * f.last, f.last, t)) * smooth(0.16, 0.34, high); if (told < 0.01) continue;
      const m = this.meshes[k] ??= this.make(), u = m.material.uniforms, foot = _n.copy(up).multiplyScalar(p.R + p.height(up, p.R / 16)), away = foot.distanceTo(eye); if (away > SEEN) continue; k++;
      const [x, y, z] = f.axes; y.copy(up); x.copy(f.way).addScaledVector(y, -f.way.dot(y)).normalize(); z.crossVectors(x, y);
      m.visible = true; m.position.subVectors(foot, eye); m.quaternion.setFromRotationMatrix(_m.makeBasis(x, y, z));
      // (it stands up from the ground and lets go of it again)
      const tall = f.high * (0.35 + 0.65 * smooth(0, 0.3 * f.last, t)), clear = (1 - smooth(0.7 * SEEN, SEEN, away)) * Math.exp(-away / 26000);
      u.uSun.value.set(_s.dot(x), high, _s.dot(z), t); u.uSunE.value.set(light.key.r, light.key.g, light.key.b, clear); u.uSkyE.value.set(light.sky.r, light.sky.g, light.sky.b, f.own);
      u.uGroundE.value.set(light.bounce.r, light.bounce.g, light.bounce.b, f.thick * told); u.uDust.value.set(...['r', 'g', 'b'].map((c) => Math.min(0.85, 0.05 + 1.65 * f.dust[c])), f.wide);   // (what flies is ground finer, and paler)
      u.uSize.value.set(tall, f.lean * tall, 0.09 * tall + 4.4 * f.wide, f.spin);
    }
    for (let j = k; j < this.meshes.length; j++) this.meshes[j].visible = false; root.visible = k > 0;
  }

  make() {
    const vec = () => ({ value: new THREE.Vector4() }), uniforms = { uSun: vec(), uSunE: vec(), uSkyE: vec(), uGroundE: vec(), uDust: vec(), uSize: vec(), uNoise: { value: liteCloudNoiseTexture() } };
    const material = new THREE.ShaderMaterial({ uniforms, transparent: true, depthWrite: false, side: THREE.BackSide }); material.name = 'dust-devil'; webgpuPort('dust-devil')(material);
    const mesh = new THREE.Mesh(this.box, material); mesh.name = 'dust-devil'; mesh.renderOrder = 7; mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = false; this.root.add(mesh); return mesh;
  }

  search(eye, time, many) {
    const n = this.n = Math.max(6, Math.round(Math.PI / 2 * this.planet.R / CELL)), d = _d.copy(eye).normalize(), a = locate(d.x, d.y, d.z, this.at), i0 = Math.floor(a.s * n), j0 = Math.floor(a.t * n);
    const key = `${a.f}:${i0}:${j0}:${Math.floor(time / 10)}`; if (key === this.key) return; this.key = key; const had = this.found; this.found = new Map(); this.waiting.length = 0;
    for (let j = -REACH; j <= REACH; j++) for (let i = -REACH; i <= REACH; i++) {
      if (i * i + j * j > REACH * REACH) continue; const c = cellIndex(n, a.f, i0 + i, j0 + j); if (c < 0) continue;
      const shift = unit(hash3(c, 3, 7717)) * SPAN, span = Math.floor((time + shift) / SPAN), h = hash3(c, span, 7719); if (unit(h) >= CHANCE * many) continue;
      const own = `${c}:${span}`; if (had.has(own)) this.found.set(own, had.get(own)); else this.waiting.push({ own, c, h, from: span * SPAN - shift });
    }
  }

  open({ own, c, h, from }) {
    const p = this.planet, q = {}, m = this.mark; this.found.set(own, null); nodePosition(this.n, c, h & 0xffff, q, 0.45);
    const up = new V(q.x, q.y, q.z).normalize(); p.bare.sample(up.x, up.y, up.z, p.R / 60, m); if (m.rock > 0.3 || m.salt > 0.2 || m.grass > 0.15) return;
    // it needs a plain to warm up and to run on
    const a = unit(h, 4) * 2 * Math.PI, way = new V(-up.z, 0.3 * up.x, up.x).addScaledVector(up, -0.3 * up.x * up.y).normalize(), side = _n.crossVectors(up, way), here = p.height(up, p.R / 90);
    way.multiplyScalar(Math.cos(a * 0.25 - 0.8)).addScaledVector(side, Math.sin(a * 0.25 - 0.8));
    for (const s of [-450, -150, 150, 450]) if (Math.abs(p.height(_d.copy(up).addScaledVector(way, s / p.R).normalize(), p.R / 90) - here) > 0.09 * Math.abs(s) + 6) return;
    const g = hash3(h, 11, 7723), high = 110 + 640 * unit(g) ** 2.2, dust = p.bare.colour(m, new THREE.Color()); if (dust.getHSL) dust.lerp(new THREE.Color(0.5, 0.42, 0.34), 0.2);
    this.found.set(own, { at3: up, way, axes: [new V(), new V(), new V()], from, last: SPAN * (0.45 + 0.5 * unit(g, 10)), pace: 3 + 5 * unit(g, 20), high, wide: 2.5 + high / 48 * (0.7 + 0.6 * unit(h, 14)), lean: 0.16 + 0.34 * unit(h, 20), thick: 0.9 + 0.9 * unit(g, 5), own: unit(g, 15), dust });
    const f = this.found.get(own); f.spin = 6.5 / f.wide;
  }
}
