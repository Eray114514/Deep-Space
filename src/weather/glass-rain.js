// The rain on the canopy as it is drawn from the pilot's seat: glass-drops.js moves the water,
// glass-rain-wgsl.js bends the view through it. Nothing is built before the first rain, and
// nothing runs or is drawn on dry glass or from outside the ship.
import * as THREE from 'three';
import { webgpuPort } from '../webgpu/registry.js';
import { shipAmbient } from '../halcyon/ship/surfaces.js';
import { weatherFilm } from './precipitation.js';
import { GlassDrops, RUNNERS, TRACKS } from './glass-drops.js';

const SEED = 0x6a55;
const inverse = new THREE.Quaternion(), fall = new THREE.Vector3(), wind = new THREE.Vector3(), toHull = new THREE.Matrix4();
const MOVERS = TRACKS + RUNNERS;

function read(geometry) {
  const { position, normal, uv } = geometry.attributes, n = position.count, index = geometry.index;
  const pane = { position: new Float32Array(n * 3), normal: new Float32Array(n * 3), seal: new Float32Array(n), index: new Uint32Array(index.count) };
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) { pane.position[i * 3 + c] = position.getComponent(i, c); pane.normal[i * 3 + c] = normal.getComponent(i, c); }
    pane.seal[i] = uv.getX(i);
  }
  for (let i = 0; i < index.count; i++) pane.index[i] = index.getX(i);
  return pane;
}

export class GlassRain {
  constructor() {
    this.active = false;         // whether there is any water to look through
    this.weather = { rain: 0, mist: 0, down: [0, -1, 0], air: [0, 0, 0] };
    this.mist = 0;
  }

  // over some frames, so that the first drops do not come with a hitch
  build(ship) {
    const pane = ship.group.getObjectByName('canopy-glazing');
    if (!pane?.geometry.index || !webgpuPort('glass-drops')) return false;
    // the seat's place in the pane's own metres
    const { eyeY, eyeZ } = ship.def.dims, seat = [0, eyeY, eyeZ];
    if (!this.plan) { this.plan = new GlassDrops(read(pane.geometry), seat, SEED, true); return false; }
    if (!this.plan.prepare(2)) return false;
    this.pane = pane;
    const drops = this.drops = this.plan;
    this.plan = null;
    // The film the pane's own material drew is what these drops replace. Frost and dust stay with it.
    const film = this.film = new THREE.Vector4(), port = pane.material.userData.wgslWorld;
    if (port) port.uniforms.uGlassWet = { value: film };
    const u = pane.material.uniforms;
    const uniforms = this.uniforms = {
      uPull: { value: new THREE.Vector3(0, -1, 0) }, uCabinLight: u.uCabinLight, uSun: { value: new THREE.Vector3(0, 1, 0) },
      uFast: { value: 0 }, uSunCol: { value: new THREE.Color(0, 0, 0) }, uMist: { value: 0 }, uSky: shipAmbient.uShipWinSky,
      uTime: { value: 0 }, uSeat: { value: new THREE.Vector3(...seat) }, uCabin: u.uCockpitProbe,
    };
    const quads = (count, place, face, tail) => {
      const g = new THREE.InstancedBufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
      g.setIndex([0, 1, 2, 0, 2, 3]);
      for (const [name, array, moves] of [['aDrop', place, true], ['aFace', face, tail != null], ['aTail', tail, true]]) if (array) {
        const a = new THREE.InstancedBufferAttribute(array, 4);
        if (moves) a.setUsage(THREE.DynamicDrawUsage);
        g.setAttribute(name, a);
      }
      g.instanceCount = count;
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 2.5, -9), 9);
      return g;
    };
    const faces = new Float32Array(drops.count * 4);
    for (let i = 0; i < drops.count; i++) {
      for (let c = 0; c < 3; c++) faces[i * 4 + c] = drops.normal[i * 3 + c];
      faces[i * 4 + 3] = i * 0.618034 % 1;
    }
    this.moving = [0, 1, 2].map(() => new Float32Array(MOVERS * 4));
    const material = (port, side) => {
      const m = new THREE.ShaderMaterial({ name: port, uniforms, transparent: true, depthWrite: false, premultipliedAlpha: true, side });
      webgpuPort(port)(m);
      return m;
    };
    const wet = material('glass-drops', THREE.DoubleSide);
    this.beads = new THREE.Mesh(quads(drops.count, drops.bead, faces, null), wet);
    this.movers = new THREE.Mesh(quads(0, ...this.moving), wet);
    this.dew = new THREE.Mesh(pane.geometry, material('glass-mist', THREE.DoubleSide));
    // behind the pane's reflections (6) and the head-up plate (5)
    [this.dew, this.beads, this.movers].forEach((mesh, i) => {
      mesh.name = ['glass-mist', 'glass-beads', 'glass-runners'][i];
      mesh.renderOrder = 4.5 + i * 0.1;
      mesh.frustumCulled = false;
      mesh.castShadow = mesh.receiveShadow = false;
      mesh.visible = false;
      pane.parent.add(mesh);
    });
    return true;
  }

  // dt 0 holds the glass as it is. rain and mist 0..1; velocity, wind and up in world axes, in m/s;
  // seen: from inside the ship, whose glass is the only one that is drawn; clear: how much of the sun clouds let by.
  update(dt, ship, { body, rain, mist, velocity, wind: blow, up, cold, seen, clear = 1 }) {
    const wanted = rain > 0.004 || mist > 0.02;
    if (!this.drops) {
      if (!wanted || !seen || cold || this.failed) return false;
      if (!ship.heroLoaded || !this.build(ship)) { this.failed = ship.heroLoaded && !webgpuPort('glass-drops'); return false; }
    }
    if (body && body !== this.body) { if (this.body) this.reset(); this.body = body; }
    const { drops, weather, uniforms } = this;
    inverse.copy(ship.group.quaternion).invert();
    fall.copy(up).negate().applyQuaternion(inverse).toArray(weather.down);
    wind.copy(blow).sub(velocity).applyQuaternion(inverse).toArray(weather.air);
    weather.rain = cold ? 0 : rain;
    weather.mist = cold ? 0 : mist;
    // Out of sight it goes on at a quarter of the pace, so that the glass is wet or dry on return.
    this.turn = seen ? 0 : ((this.turn ?? 0) + 1) % 4;
    if ((drops.wet || wanted) && dt > 0 && !this.turn) { drops.advance(dt, weather); this.fresh = true; }
    const fast = wind.length();
    this.mist += (weather.mist - this.mist) * (1 - Math.exp(-dt / (weather.mist > this.mist ? 1.6 : 5 / (1 + fast / 60))));
    if (this.mist < 0.004 && !weather.mist) this.mist = 0;
    this.active = seen && (drops.wet || this.mist > 0);
    const old = weatherFilm.uGlassWet.value;
    this.film.set(old.w > 0 ? 0.0011 : 0, 0, old.z, old.w);
    this.beads.visible = this.movers.visible = seen && drops.wet;
    this.dew.visible = seen && this.mist > 0;
    if (!this.active) return false;
    for (const mesh of [this.beads, this.movers, this.dew]) mesh.layers.mask = this.pane.layers.mask;
    this.dew.geometry = this.pane.geometry;   // (the pane may be given finer or coarser pages)
    uniforms.uMist.value = this.mist;
    uniforms.uFast.value = fast;
    uniforms.uPull.value.copy(fall).addScaledVector(wind, fast * 0.004);
    this.pane.updateWorldMatrix(true, false);
    // (the hull's own sunlight knows nothing of an overcast: no sun shows in a drop beneath one)
    uniforms.uSunCol.value.copy(shipAmbient.uShipSunColor.value).multiplyScalar(clear);
    uniforms.uSun.value.copy(shipAmbient.uShipSunDirWorld.value).transformDirection(toHull.copy(this.pane.matrixWorld).invert());
    if (this.fresh && drops.wet) {
      this.fresh = false;
      const n = drops.movers(...this.moving), g = this.movers.geometry;
      g.instanceCount = n;
      this.beads.geometry.attributes.aDrop.needsUpdate = true;
      for (const name of ['aDrop', 'aFace', 'aTail']) {
        const a = g.attributes[name];
        a.clearUpdateRanges();
        a.addUpdateRange(0, Math.max(4, n * 4));
        a.needsUpdate = true;
      }
    }
    return true;
  }

  // Another world, or another place: the glass arrives dry.
  reset() {
    this.mist = 0;
    this.drops?.reset();
    this.fresh = true;
  }
}
