// The landing lamps under the nose: two reflectors that turn down as the ship
// slows and sinks, light the ground they point at and what is in the air on the
// way there. By night, low over a world, they come on by themselves.
import * as THREE from 'three';
import { webgpuPort } from './webgpu/registry.js';
import { liteCloudNoiseTexture } from './cloud/lite-cloud-noise.js';

const HALF = 0.34, REACH = 420, FULL = 2.4e6;
const COLOUR = [1, 0.97, 0.93];
const LOW = 1300;               // metres over the ground: higher up they light nothing
const { abs, atan2, cos, exp, max, min, PI, sin, sqrt, tan } = Math;
const clamp = (x, a, b) => min(b, max(a, x)), smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const _way = new THREE.Vector3(), _nose = new THREE.Vector3(), _flat = new THREE.Vector3(), _at = new THREE.Vector3(), _to = new THREE.Vector3(), _q = new THREE.Quaternion();
const AHEAD = new THREE.Vector3(0, 0, -1);

/** How far down from the level the lamps look, in radians: `high` over the ground at `speed`. Close over it
    and slow, at where she may set down; higher up at the country ahead of her, where the pilot looks. */
export function lampDip(high, speed) { const h = max(high, 0); return clamp(atan2(h, 16 + max(speed, 0) * 2.4 + min(5 * h, 1400) * smooth(14, 56, h)), 0.035, 1.05); }

/** As bright as the picture bears on what is `far` metres off, struck at that angle, and no brighter than they are. */
export function lampPower(far, dip, exposure) { return min(FULL, 8 / max(exposure, 1e-3) * max(far, 6) ** 2 / max(sin(dip), 0.2)); }

/** How far off they are to strike: as far ahead as the pilot sees the ground from that height, never at a valley miles away. */
export function lampAim(high, parked = false) { return parked ? 26 : clamp(6.5 * max(high, 0), 34, 460); }

/** How much of the lamps' strength the air gives back, so that the shaft stays a shaft: clear air a twelfth of what the
    ground they light shows, a wet one as much as the ground. `near`: where the glare has settled, metres from a lamp. */
export function lampShaft(power, scatter, near, exposure) {
  const lit = power * scatter * 0.06 * (PI / 2 / near), most = (0.03 + 0.42 * smooth(2e-4, 0.006, scatter)) / max(exposure, 1e-3);
  return lit > most ? most / lit : 1;
}

/** Light scattered, and lost, over a metre of air: `air` 0..1 as dense as by the sea, `mist` 1 inside a cloud, `fog` what is lost a metre by the ground. */
export function lampAir(air, mist, rain, fog = 0) {
  const thin = 1.1e-4 * clamp(air, 0, 1.4), wet = 0.028 * clamp(mist, 0, 1) + clamp(fog, 0, 0.05) + 0.0016 * clamp(rain, 0, 1);
  return { scatter: thin + wet, lost: 0.6 * thin + 1.1 * wet, forward: 0.35 + 0.5 * smooth(0, 0.004, wet) };
}

export class ShipLights {
  constructor(scene) {
    this.scene = scene; this.wanted = null; this.dark = false; this.level = 0; this.dip = 0.2; this.more = 0; this.power = 0; this.way = new THREE.Vector3(0, 0, -1); this.drift = new THREE.Vector3();
  }

  /** Whether they burn, or would where the ship is. */
  get on() { return this.wanted ?? this.auto ?? false; }
  toggle() { this.wanted = !this.on; return this.wanted; }

  #build() {
    if (this.mesh || !webgpuPort('lamp-beam')) return;
    const V = () => ({ value: new THREE.Vector4() });
    this.uniforms = { uLampA: V(), uLampB: V(), uWay: V(), uLight: V(), uAir: V(), uDrift: V(), uNoise: { value: liteCloudNoiseTexture() } };
    const material = new THREE.ShaderMaterial({ uniforms: this.uniforms, transparent: true, premultipliedAlpha: true, depthWrite: false, depthTest: false, side: THREE.BackSide });
    material.name = 'lamp-beam'; webgpuPort('lamp-beam')(material);
    // both cones in one: from either lamp to as far as they are followed
    const open = tan(HALF) * REACH * 1.03, cone = new THREE.CylinderGeometry(open + 3.6, 3.6, REACH + 2, 28, 1).rotateX(-PI / 2).translate(0, 0, -REACH / 2 + 1);
    const mesh = this.mesh = new THREE.Mesh(cone, material);
    mesh.name = 'lamp-beam'; mesh.frustumCulled = false; mesh.renderOrder = 27; mesh.castShadow = false; mesh.visible = false;
    this.scene.add(mesh);
  }

  /** Have its program made before it is dark. */
  warm(ask) { this.#build(); return this.mesh ? ask(this.mesh) : null; }

  /**
   * `high`: metres over the ground; `up`: away from it; `far`: (way) => metres till the
   * lamps strike something; `night` 0..1; `place`: the scene's origin in the world's own metres.
   */
  update(dt, { ship, active, parked, hover, high, speed, up, far, night, air, mist, rain, fog, exposure, place, eye }) {
    const lamps = ship.ext?.approachLamps; if (!lamps?.length) return;
    this.#build();
    this.dark = night > (this.dark ? 0.5 : 0.62);
    if (night < 0.3) this.wanted = null;
    this.auto = active && (hover || this.dark && high < LOW);
    const want = active && this.on ? (parked ? 0.5 : 1) : 0;
    this.level += clamp(want - this.level, -dt / 0.9, dt / 0.55);
    if (this.level <= 0 && want <= 0) { for (const { pool, sprite } of lamps) { pool.visible = sprite.visible = false; pool.intensity = 0; } if (this.mesh) this.mesh.visible = false; return; }
    const { group } = ship, ease = 1 - exp(-2.2 * dt);
    _nose.copy(AHEAD).applyQuaternion(group.quaternion);
    this.dip += (lampDip(parked ? 1.2 : high, parked ? 6 : speed) - this.dip) * (this.fresh ? ease : 1);
    const least = this.dip, aim = lampAim(high, parked); let dip = clamp(least + this.more, least, 1.05);
    _flat.copy(_nose).addScaledVector(up, -_nose.dot(up)); if (_flat.lengthSq() < 0.02) _flat.set(0, 1, 0).applyQuaternion(group.quaternion).addScaledVector(up, 0); _flat.normalize();
    _way.copy(_flat).multiplyScalar(cos(dip)).addScaledVector(up, -sin(dip));
    // (they turn sixty degrees down in their housing and hardly up)
    const turn = _nose.angleTo(_way); if (turn > 1.05) _way.lerp(_nose, 1 - 1.05 / turn).normalize();
    this.way.lerp(_way, this.fresh ? 1 - exp(-7 * dt) : 1).normalize();
    // where the ground falls away before her they follow it down
    const struck = far(this.way); dip = this.more + (struck > 1.2 * aim ? 0.45 : struck < 0.85 * aim ? -0.3 : 0) * dt; this.more = clamp(dip, 0, 1.05);
    // what they strike, and how squarely
    const reach = clamp(struck, 5, 2500), need = lampPower(reach, max(0.05, -this.way.dot(up)), exposure);
    // (they are turned up as an eye would have it, by so many times and not by so much)
    this.need = this.fresh ? this.need * exp(clamp(Math.log(need / this.need), -5 * dt, 3 * dt)) : need; this.fresh = true; this.reach = reach;
    const flicker = this.power = this.level * (0.05 + 0.95 * smooth(0.1, 0.7, night)) * this.need;
    const { scatter, lost, forward } = lampAir(air, mist, rain, fog), near = clamp(0.10 * reach, 0.4, 45), shaft = lampShaft(flicker, scatter, near, exposure);
    lamps.forEach(({ pool, sprite }, i) => {
      pool.visible = this.level > 0; pool.intensity = flicker; pool.distance = 2600; pool.decay = 2; pool.color.setRGB(...COLOUR);
      (pool.userData.cone ??= new THREE.Vector3()).copy(this.way); pool.userData.half = HALF;
      group.updateWorldMatrix(true, false); _at.setFromMatrixPosition(pool.parent.matrixWorld); pool.getWorldPosition(_at);
      // a reflector dazzles who stands in its light and is a dull glass from anywhere else
      const inIt = eye ? smooth(cos(HALF * 1.9), 1, _to.copy(eye).sub(_at).normalize().dot(this.way)) : 0;
      sprite.visible = true; sprite.material.opacity = this.level * min(1, 0.3 + 0.8 * inIt); sprite.scale.setScalar(0.8 + 3.4 * inIt * this.level);
      this.uniforms?.[i ? 'uLampB' : 'uLampA'].value.set(_at.x, _at.y, _at.z, flicker * shaft);
    });
    if (!this.mesh) return;
    const u = this.uniforms;
    u.uWay.value.set(this.way.x, this.way.y, this.way.z, cos(HALF)); u.uLight.value.set(...COLOUR, REACH);
    u.uAir.value.set(scatter, lost, 0.75 * smooth(2e-4, 0.006, scatter), forward);
    // (the noise repeats every whole number: the scene moves with the ship, the mist does not)
    const turnOf = (x) => { const v = x * 0.021; return v - Math.floor(v); };
    u.uDrift.value.set(turnOf(place.x), turnOf(place.y), turnOf(place.z), near * near);
    this.mesh.position.set((u.uLampA.value.x + u.uLampB.value.x) / 2, (u.uLampA.value.y + u.uLampB.value.y) / 2, (u.uLampA.value.z + u.uLampB.value.z) / 2);
    this.mesh.quaternion.copy(_q.setFromUnitVectors(AHEAD, this.way)); this.mesh.updateMatrixWorld(true);
    this.mesh.visible = scatter * this.power > 0.02;
  }
}
