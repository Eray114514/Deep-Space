import * as THREE from 'three';
import { webgpuPort } from '../webgpu/registry.js';
import { rainGLSL } from './rain-shader.js';
import { RainRoof, weatherFilm } from './precipitation.js';

function quadGeometry(count, rand) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0]), 3));
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = rand();
  geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  geometry.instanceCount = count;
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  return geometry;
}

// deterministic seed stream (rain layout is cosmetic but should not flicker between runs)
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Common periods of the near and far cells.
const WRAP = new THREE.Vector3(36 * 28, 18 * 32, 36 * 28);
export const GROUND_GRID = 7;
export const GROUND_SPAN = 6;

export class RainSystem {
  constructor(scene, { drops = 32500, seed = 0x5a17 } = {}) {
    const rand = mulberry32(seed);
    this.group = new THREE.Group();
    this.group.name = 'surface-rain';
    this.group.matrixAutoUpdate = false;
    this.offset = new THREE.Vector3();
    this.ground = Array.from({ length: 13 }, () => new THREE.Vector4());
    this.roof = new RainRoof();
    this.rocks = new THREE.DataTexture(new Float32Array(64*64),16,64,THREE.RGBAFormat,THREE.FloatType);
    this.rocks.needsUpdate = true;
    const shared = {
      uRocks: { value: this.rocks }, uHasRocks: { value: 0 },
      uRoof: { value: this.roof.texture }, uHull: { value: 0 }, uResidue: { value: 0 }, uLeaf: { value: 0 },
      uToHull: { value: new THREE.Matrix4() },
      uVel: { value: new THREE.Vector3() }, uDrift: { value: new THREE.Vector3() },
      uPix: { value: 2e-3 }, uEyeVel: { value: new THREE.Vector3() },
      uTime: { value: 0 }, uRain: { value: 0 }, uOffset: { value: this.offset },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color(1, 0.95, 0.88) },
      uAmb: { value: new THREE.Color(0.05, 0.06, 0.07) },
      uGround: { value: this.ground }, uGroundSpan: { value: GROUND_SPAN }, uGroundValid: { value: 0 },
    };
    this.uniforms = shared;
    const material = splash => new THREE.ShaderMaterial({
      uniforms: shared, ...rainGLSL(splash), transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false, forceSinglePass: true,
    });
    this.drops = new THREE.Mesh(quadGeometry(drops, rand), material(false));
    webgpuPort('rain-drops')?.(this.drops.material);
    this.drops.name = 'rain-drops';
    this.drops.renderOrder = 6;
    this.splashes = new THREE.Mesh(this.drops.geometry, material(true));
    webgpuPort('rain-splashes')?.(this.splashes.material);
    this.splashes.name = 'rain-splashes';
    this.splashes.renderOrder = 6;
    for (const mesh of [this.drops, this.splashes]) {
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
    }
    this.group.visible = false;
    this.level = 0;
    scene.add(this.group);
    this._basis = new THREE.Matrix4();
    this._v = new THREE.Vector3();
    this._size = new THREE.Vector2();
  }

  // frame: { dt, time, level 0..1, origin (camera world pos), side, up, forward
  //   (world unit vectors), displacement (world, this frame), wind (world m/s),
  //   sunDir (world), sunColor (Color), ambient (Color), camera, renderer,
  //   groundHeights (Float32Array(49) | null, local y relative to origin) }
  update(frame) {
    const target = THREE.MathUtils.clamp(frame.level || 0, 0, 1);
    // Fade in smoothly (~1.5 s), but clear crisply (~0.8 s) when climbing above
    // clouds or leaving rain so streaks never trail kilometres into blue sky.
    const rate = target <= 0.001 ? 6.0 : (target < this.level ? 2.5 : 0.9);
    this.level += (target - this.level) * Math.min(1, (frame.dt || 0) * rate);
    if (target > 0 && this.level < 0.02) this.level = Math.min(target, 0.02);
    const visible = this.level > 0.01;
    // Edge drips outlive the last falling particles. Let the falling mesh
    // retire immediately, keeping only the small spray draw alive.
    const residue = frame.drips ? weatherFilm.uGlassWet.value.x : 0;
    this.drops.visible = visible;
    this.group.visible = visible || residue > 0.045;
    this.uniforms.uResidue.value = residue;
    if (!visible) this.level = 0;
    if (!this.group.visible) return false;
    const { side, up, forward } = frame;
    this._basis.makeBasis(side, up, forward).setPosition(frame.origin || this._v.set(0, 0, 0));
    this.group.matrix.copy(this._basis);
    this.group.matrixWorldNeedsUpdate = true;
    this.group.updateMatrixWorld(true);

    const u = this.uniforms;
    u.uHasRocks.value = frame.rockSampler?.(side,forward,GROUND_SPAN,this.rocks.image.data) ? 1 : 0;
    if (u.uHasRocks.value) this.rocks.needsUpdate = true;
    u.uTime.value += frame.dt || 0;
    u.uLeaf.value = frame.leaf || 0;
    u.uRain.value = this.level;
    const d = frame.displacement;
    if (d) {
      this.offset.x += d.dot(side);
      this.offset.y += d.dot(up);
      this.offset.z += d.dot(forward);
      this.offset.set(
        THREE.MathUtils.euclideanModulo(this.offset.x, WRAP.x),
        THREE.MathUtils.euclideanModulo(this.offset.y, WRAP.y),
        THREE.MathUtils.euclideanModulo(this.offset.z, WRAP.z),
      );
    }
    const w = frame.wind;
    const wx = w ? THREE.MathUtils.clamp(w.dot(side), -12, 12) : -2.6;
    const wz = w ? THREE.MathUtils.clamp(w.dot(forward), -12, 12) : 1.1;
    u.uVel.value.set(wx, 0, wz);
    const dt = frame.dt || 0;
    u.uDrift.value.addScaledVector(u.uVel.value, dt);
    u.uDrift.value.x %= 36;
    u.uDrift.value.z %= 36;
    u.uEyeVel.value.set(0,0,0);
    if (d && dt > 0) u.uEyeVel.value.set(d.dot(side), d.dot(up), d.dot(forward)).divideScalar(dt);
    this.splashes.visible = visible && !!frame.groundHeights;
    if (frame.sunDir) u.uSunDir.value.set(frame.sunDir.dot(side), frame.sunDir.dot(up), frame.sunDir.dot(forward)).normalize();
    if (frame.sunColor) u.uSunCol.value.copy(frame.sunColor);
    if (frame.ambient) u.uAmb.value.copy(frame.ambient);
    if (frame.groundHeights) {
      for (let i = 0; i < 49; i++) this.ground[i >> 2].setComponent(i & 3, frame.groundHeights[i]);
      u.uGroundValid.value = 1;
    } else u.uGroundValid.value = 0;
    if (frame.camera && frame.renderer) {
      frame.renderer.getDrawingBufferSize(this._size);
      u.uPix.value = 2 * Math.tan(frame.camera.fov * Math.PI / 360) / Math.max(1, this._size.y);
    }
    return true;
  }

  bindShip(ship, shape, inside) {
    const u = this.uniforms;
    u.uHull.value = 0;
    if (!this.group.visible || !shape?.hullGrid || !ship.group.visible || ship.group.position.lengthSq() > 96 * 96) return 0;
    this.roof.update(shape);
    ship.group.updateWorldMatrix(true, false);
    const local = u.uToHull.value.copy(ship.group.matrixWorld).invert().multiply(this._basis);
    u.uHull.value = inside ? 2 : 1;
    this.splashes.visible = this.level > 0 || !inside;
    const eye = this._v.setFromMatrixPosition(local);
    return inside || this.roof.covers(eye) ? 1 : 0;
  }

  dispose() {
    this.roof.texture.dispose();
    this.rocks.dispose();
    this.group.parent?.remove(this.group);
    this.drops.geometry.dispose();
    for (const mesh of [this.drops, this.splashes]) mesh.material.dispose();
  }
}
