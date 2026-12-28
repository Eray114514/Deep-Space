// The waterfalls around the camera. The map tells where they are (fall-places.js);
// the nearest are worked out from the ground they stand in, a little each frame
// (shape.js), and drawn as sheets of falling water and the mist at their feet
// (webgpu/world/materials/waterfall-wgsl.js). From further off than they are drawn
// the ground itself has a white line on the wall.
import * as THREE from 'three';
import { webgpuPort } from '../webgpu/registry.js';
import { liteCloudNoiseTexture } from '../cloud/lite-cloud-noise.js';
import { fallsOfNode, nodesAbout } from '../landform/fall-places.js';
import { fallShape } from './shape.js';
import { FallSound } from './sound.js';

const SEEN = 9000, GONE = 7600;             // metres to the furthest that is drawn; from where on it fades
const MIST = 5200;                          // the same for its mist
const MOST = 14;                            // of them at one time
const BUDGET = 1.1;                         // ms a frame for working them out
const NODES = 2;                            // cells of the map to either side that are searched
const V = THREE.Vector3, clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const _d = new V(), _s = new V(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4();

export class Waterfalls {
  constructor(scene) {
    this.root = new THREE.Group(); this.root.name = 'waterfalls'; this.root.visible = false; scene.add(this.root);
    this.nodes = new Map(); this.waiting = []; this.falls = []; this.shown = []; this.eye = new V(); this.last = new V(1e9, 0, 0); this.look = new V(); this.age = 0; this.sound = new FallSound();
    const box = new THREE.BoxGeometry(2, 2, 2); this.box = new THREE.BufferGeometry(); this.box.setAttribute('position', box.attributes.position); this.box.setIndex(box.index);
  }

  /**
   * `light`: { sun (world), key, sky, bounce }, the lights the ground is drawn with.
   * `whole`: finish everything there is to be seen before going on (for pictures).
   */
  update(p, { nav, camera, time, wind, light, dt = 0, whole = false }) {
    this.root.visible = false;
    if (!p?.landform || p.liquid !== 'water' || !(p.atmoDensity > 0.02) || !webgpuPort('waterfall')) return;
    if (this.planet !== p) this.leave(p);
    const { eye, root } = this; camera.getWorldPosition(root.position); root.quaternion.copy(p.frameOrientation);
    p.worldPositionToLocal(nav, eye).add(p.worldOffsetToLocal(root.position, _d));
    if (eye.length() - p.R > 0.5 * SEEN + 4000) return;
    if (eye.distanceToSquared(this.last) > 500 * 500) this.search(eye);
    const end = performance.now() + (whole ? 4000 : BUDGET);
    while (this.waiting.length && performance.now() < end) this.open(this.waiting.pop());
    // the nearest, and of them the first that is not worked out yet
    if (this.age++ % 20 === 0 || whole) { for (const f of this.falls) f.away = f.at3.distanceTo(eye); this.falls.sort((a, b) => a.away - b.away); }
    let n = 0; for (const f of this.falls) { if (f.away > SEEN) break; if (f.dry) continue; if (n++ >= MOST) break; if (!f.shape && performance.now() < end) this.work(f, end); }
    root.visible = true; p.worldOffsetToLocal(camera.getWorldDirection(this.look), this.look);
    const wide = Math.tan(camera.fov * Math.PI / 360), cone = Math.atan(wide * Math.hypot(1, camera.aspect)); let k = 0;
    p.worldOffsetToLocal(light.sun, _s); this.plunge(p);
    for (const f of this.falls) {
      const m = f.mesh; if (!m) continue; const near = k < MOST && f.away < SEEN * 1.05;
      if (near) k++; _d.subVectors(f.middle, eye); const away = _d.length(), size = 1.6 * f.shape.high + 0.5 * f.shape.wide + 20;
      m.visible = near && (away < size || Math.acos(clamp(_d.dot(this.look) / away, -1, 1)) < cone + Math.asin(clamp(size / away)));
      if (!near && f.away > SEEN * 1.3) { this.shut(f); continue; }
      if (!m.visible) continue;
      m.position.subVectors(f.origin, eye); f.old = whole ? 9 : (f.old ?? 0) + dt;
      if (!(f.sun?.dot(_s) > 0.99998) && (whole || !f.asked || performance.now() < end)) this.shade(f, _s);
      const u = f.uniforms, frame = f.turn; u.uSun.value.set(_s.dot(frame[0]), _s.dot(frame[1]), _s.dot(frame[2]), time % 3600);
      u.uSunE.value.set(light.key.r, light.key.g, light.key.b, smooth(0, 1, f.old) * (1 - smooth(GONE, SEEN, away)));
      u.uSkyE.value.set(light.sky.r, light.sky.g, light.sky.b, f.shape.wide); u.uGroundE.value.set(light.bounce.r, light.bounce.g, light.bounce.b, f.shape.high);
      if (wind) { _d.set(wind.x, wind.y, wind.z); u.uWind.value.set(_d.dot(frame[0]), _d.dot(frame[1]), _d.dot(frame[2]), f.a); }
      f.mist.visible = away < MIST;
    }
  }

  // The pool under the nearest one, for the ground: what stands over it there is no water
  plunge(p) {
    const { at, by } = p.plunge ??= { at: new THREE.Vector4(0, 1, 0, 0), by: new THREE.Vector2(0, 1) }; let best = null, away = 2500;
    for (const f of this.falls) { if (!f.mesh || !f.pool) continue; const far = f.pool.distanceTo(this.eye); if (far < away) { away = far; best = f; } }
    if (!best) { by.x = 0; return; }
    const S = best.shape, r = best.pool.length(); at.set(best.pool.x / r, best.pool.y / r, best.pool.z / r, best.base + S.level + S.pool); by.set(60 + 1.5 * S.wide, S.high);
  }

  // What can be heard of them, by the camera; `cabin` as for the weather
  hear(audio, camera, cabin, silent) {
    let all = 0, away = 1e9, pan = 0;
    if (!silent && this.root.visible) for (const f of this.falls) {
      if (!f.shape || f.away > 3200) continue; _d.subVectors(f.middle, this.eye); const far = Math.max(1, _d.length()), near = far / (18 + 0.5 * f.shape.high);
      const level = 0.42 * Math.sqrt(f.shape.high * f.shape.wide / 1200) / (1 + near) * Math.exp(-far / 1100); all += level;
      if (far < away) { away = far; pan = this.planet.localOffsetToWorld(_d, _d).dot(_s.set(1, 0, 0).applyQuaternion(camera.quaternion)) / far; }
    }
    this.sound.hear(audio, Math.min(all, 0.6), away, pan, cabin);
  }

  leave(p) { for (const f of this.falls) this.shut(f); this.planet = p; this.nodes.clear(); this.falls.length = this.waiting.length = 0; this.last.set(1e9, 0, 0); }

  shut(f) { if (f.mesh) { this.root.remove(f.mesh); f.mesh.geometry.dispose(); f.mesh.material.dispose(); f.mist.material.dispose(); } f.mesh = f.mist = f.shape = f.job = f.sun = f.pool = null; f.old = 0; }

  // Which nodes of the map are near enough now
  search(eye) {
    this.last.copy(eye); _d.copy(eye).normalize(); const L = this.planet.landform, keep = new Map(), list = nodesAbout(L, _d.x, _d.y, _d.z, NODES); this.waiting.length = 0;
    for (const n of list) { const had = this.nodes.get(n); keep.set(n, had); if (!had) this.waiting.push(n); }
    for (const [n, had] of this.nodes) if (had && !keep.has(n)) { for (const f of had) this.shut(f); this.falls = this.falls.filter((f) => f.node !== n); }
    this.nodes = keep; // (the nearest are in the middle of the list)
    this.waiting.sort((a, b) => Math.abs(list.indexOf(b) - list.length / 2) - Math.abs(list.indexOf(a) - list.length / 2)); this.age = 0;
  }

  open(node) {
    const p = this.planet, found = fallsOfNode(p.landform, node); this.nodes.set(node, found);
    for (const f of found) { f.node = node; f.at3 = new V(...f.dir).multiplyScalar(p.R + Math.max(0, p.height(_d.set(...f.dir)))); f.away = f.at3.distanceTo(this.eye); this.falls.push(f); }
  }

  work(f, end) {
    const p = this.planet;
    if (!f.job) {
      const up = new V(...f.dir), way = new V(...f.way), left = new V().crossVectors(up, way), g = p.groundAt(up, p.fullMaxFreq), base = g.h, r = p.R + base, d = new V(); f.turn = [left, up, way]; f.base = base;
      f.ground = (x, z, o) => { d.copy(up).multiplyScalar(r).addScaledVector(left, x).addScaledVector(way, z); const more = d.length() - r; d.normalize(); const g = p.groundAt(d, p.fullMaxFreq); o.h = g.h - base - more; o.river = g.river; };
      f.job = fallShape(f, f.ground);
    }
    for (;;) { const r = f.job.next(); if (r.done) { f.job = null; if (r.value) this.build(f, r.value); else f.dry = true; return; } if (performance.now() >= end) return; }
  }

  build(f, S) {
    const p = this.planet, [left, up, way] = f.turn, vec = (...a) => ({ value: new THREE.Vector4(...a) }), high = S.high; f.shape = S; f.old = 0;
    f.origin = new V().copy(up).multiplyScalar(p.R + f.base + S.level); f.pool = new V().copy(f.origin).addScaledVector(left, S.middle).addScaledVector(up, S.pool).addScaledVector(way, S.foot); f.middle = new V().copy(f.origin).addScaledVector(left, S.middle).addScaledVector(up, 0.5 * S.pool).addScaledVector(way, S.foot);
    const lean = 0.5 * S.wide + 0.95 * high + 14;
    f.uniforms = { uSun: vec(), uSunE: vec(), uSkyE: vec(), uGroundE: vec(), uLit: vec(1, 1, 1, 1), uWind: vec(0, 0, 0, f.a), uFoot: vec(S.foot, S.pool, S.middle, S.time), uBox: vec(lean, 0.62 * high + 12, 14, high + 16), uNoise: { value: liteCloudNoiseTexture() } };
    const data = new THREE.InterleavedBuffer(S.data, S.stride), shape = new THREE.BufferGeometry(); shape.setIndex(new THREE.BufferAttribute(S.index, 1));
    shape.setAttribute('position', new THREE.InterleavedBufferAttribute(data, 3, 0)); shape.setAttribute('flow', new THREE.InterleavedBufferAttribute(data, 4, 3)); shape.setAttribute('look', new THREE.InterleavedBufferAttribute(data, 4, 7));
    shape.boundingSphere = new THREE.Sphere(new V(S.middle, 0.5 * S.pool, S.foot), high + S.wide);
    const material = (name, side) => { const m = new THREE.ShaderMaterial({ uniforms: f.uniforms, transparent: true, depthWrite: false, side }); m.name = name; webgpuPort(name)(m); return m; };
    const mesh = f.mesh = new THREE.Mesh(shape, material('waterfall', THREE.DoubleSide)), mist = f.mist = new THREE.Mesh(this.box, material('fall-mist', THREE.BackSide));
    mesh.name = 'waterfall'; mist.name = 'fall-mist'; for (const m of [mesh, mist]) { m.frustumCulled = false; m.castShadow = false; m.receiveShadow = false; } mesh.renderOrder = 6; mist.renderOrder = 7;
    mesh.quaternion.setFromRotationMatrix(_m.makeBasis(left, up, way)); mesh.add(mist); this.root.add(mesh); mesh.visible = false;
  }

  // How much of the sun comes past the walls and the hills to four places on the water
  shade(f, sun) {
    const p = this.planet, S = f.shape, [left, up, way] = f.turn; f.asked = true; f.sun = (f.sun ?? new V()).copy(sun);
    const lit = [[-0.02, 0], [-0.33, 0.8], [-0.67, 0.95], [-0.96, 1.1]].map(([y, z]) => {
      let clear = sun.dot(up) > -0.02 ? 1 : 0;
      for (let t = 3; t < 2600 && clear > 0; t *= 1.42) {
        _d.copy(f.origin).addScaledVector(left, S.middle).addScaledVector(up, y * S.high).addScaledVector(way, z * S.foot + 1.5).addScaledVector(sun, t); const r = _d.length(); _d.multiplyScalar(1 / r);
        clear = Math.min(clear, 0.5 + (r - p.R - p.height(_d)) / (0.05 * t + 1.2));
      }
      return clamp(clear);
    });
    f.uniforms.uLit.value.set(...lit);
  }
}
