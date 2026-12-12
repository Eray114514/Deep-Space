import * as THREE from 'three';
import { sampleOceanWakePacket } from './ocean-wake-packet.js';

export const WATER_IMPULSE_CAP = 12;

export class WaterInteractionField {
  constructor(capacity = WATER_IMPULSE_CAP) {
    this.capacity = capacity;
    this.planetId = null;
    this.cursor = 0;
    this.positions = Array.from({ length: capacity }, () => new THREE.Vector3(1e9, 1e9, 1e9));
    // x age, y propagation speed, z strength, w foam
    this.data = Array.from({ length: capacity }, () => new THREE.Vector4(99, 6, 0, 0));
    // xyz chord direction, w = 0 for an impact or 1 + swept time for a wake.
    this.directions = Array.from({ length: capacity }, () => new THREE.Vector4(1, 0, 0, 0));
    this.spans = new Float32Array(capacity);
    this.start = new THREE.Vector3();
    this.head = -1;
  }

  setPlanet(planetId) {
    if (planetId === this.planetId) return;
    this.planetId = planetId;
    this.clear();
  }

  clear() {
    this.cursor = 0;
    this.head = -1;
    this.spans.fill(0);
    for (let i = 0; i < this.capacity; i++) {
      this.positions[i].set(1e9, 1e9, 1e9);
      this.data[i].set(99, 6, 0, 0);
      this.directions[i].set(1, 0, 0, 0);
    }
  }

  inject(localPosition, {
    strength = 1,
    speed = 6,
    foam = 0.5,
    direction = null,
    kind = direction ? 'wake' : 'impact',
  } = {}) {
    const index = this.cursor++ % this.capacity;
    if (this.head === index) this.head = -1;
    this.spans[index] = 0;
    this.positions[index].copy(localPosition);
    this.data[index].set(0, speed, Math.max(0, strength), Math.max(0, foam));
    const radial = localPosition.clone().normalize();
    const travel = direction?.clone() || new THREE.Vector3(1, 0, 0);
    travel.addScaledVector(radial, -travel.dot(radial));
    if (travel.lengthSq() < 1e-8) {
      travel.set(Math.abs(radial.y) < 0.9 ? 0 : 1, Math.abs(radial.y) < 0.9 ? 1 : 0, 0)
        .cross(radial);
    }
    travel.normalize();
    this.directions[index].set(travel.x, travel.y, travel.z, kind === 'wake' ? 1 : 0);
    return index;
  }

  // Keep the live endpoint at the pressure footprint even between deposits.
  // A sealed chord stays in planet space. Its length and travel time let the
  // GPU reconstruct the local age continuously, even after the ship turns.
  skim(point, direction, speed, contact) {
    let i = this.head;
    const strength = Math.sqrt(contact);
    const spread = THREE.MathUtils.clamp(speed * 0.34, 9, 68);
    const previous = this.positions[i];
    if (i < 0 || this.data[i].x > 0.25
        || previous.distanceTo(point) > speed * this.data[i].x * 3 + 16) {
      this.start.copy(point);
      this.head = this.inject(point, { direction, strength, speed: spread, foam: strength });
      return;
    }
    const dt = this.data[i].x;
    const axis = this.directions[i];
    if (axis.w > 1.24 || this.spans[i] > 64
        || axis.x * direction.x + axis.y * direction.y + axis.z * direction.z < 0.97) {
      this.start.copy(previous);
      i = this.head = this.inject(point, { direction, strength, speed: spread, foam: strength });
    }
    const chord = this.positions[i].subVectors(point, this.start);
    const length = chord.length();
    const duration = this.directions[i].w - 1 + dt;
    if (length > 0.01) {
      chord.multiplyScalar(1 / length);
      this.directions[i].set(chord.x, chord.y, chord.z, 1 + duration);
    }
    this.spans[i] = length;
    this.positions[i].copy(point);
    this.data[i].set(0, spread, strength, strength);
  }

  endSkim() {
    this.head = -1;
  }

  update(dt) {
    for (const value of this.data) {
      value.x += Math.max(0, dt);
      if (value.x > 8) value.z = 0;
    }
  }

  activeCount() {
    return this.data.reduce((count, value) => count + (value.z > 0.001 ? 1 : 0), 0);
  }

  // Interaction diagnostic probe, NOT the displaced ocean surface. `height`
  // is a legacy oscillating signal retained for callers, not vertex motion.
  // Wake support/age/energy share the CPU+GLSL packet, but this probe sums all
  // sources and omits GPU history selection, breakup, lighting and compositing.
  // Use Planet.sampleWaterSurface() for actual sea clearance/contact.
  sample(localPosition) {
    let height = 0, foam = 0;
    for (let i = 0; i < this.capacity; i++) {
      const value = this.data[i];
      if (value.z <= 0) continue;
      const direction = this.directions[i];
      if (direction.w > 0.5) {
        const radial = localPosition.clone().normalize();
        const axis = new THREE.Vector3(direction.x, direction.y, direction.z)
          .addScaledVector(radial, -radial.dot(new THREE.Vector3(direction.x, direction.y, direction.z)))
          .normalize();
        const side = radial.clone().cross(axis).normalize();
        const delta = localPosition.clone().sub(this.positions[i]);
        const along = delta.dot(axis);
        const lateral = delta.dot(side);
        const packet = sampleOceanWakePacket({ along, lateral,
          age: value.x, speed: value.y, strength: value.z });
        height += Math.sin(packet.armDistance * 2.1 - value.x * 4.2)
          * packet.armEnvelope * 0.22;
        foam += (packet.armEnvelope + packet.centerEnvelope * 0.4) * value.w;
      } else {
        const distance = localPosition.distanceTo(this.positions[i]);
        const ring = distance - value.x * value.y;
        const envelope = Math.exp(-Math.abs(ring) * 0.42 - value.x * 0.5);
        height += Math.sin(ring * 1.4) * envelope * value.z;
        foam += Math.max(0, Math.sin(ring * 1.4)) * envelope * value.w;
      }
    }
    return { height, foam };
  }
}

export const waterInteraction = new WaterInteractionField();

export const oceanWashGLSL = /* glsl */ `
uniform sampler2D uRippleTex;
uniform int uRippleCount;
uniform vec3 uRippleLow;
uniform vec3 uRippleHigh;
// The first texel stores the head and chord length, the third the unit
// travel axis and 1 + travel time. Interpolate time along the swept hull,
// then expand two rolling shoulders around a low-pressure trough. Overlap
// the ends without adding the energy of coincident segments twice.
struct OceanWash {
  float height;
  vec3 gradient;
  float foam;
  float turbulence;
};
OceanWash oceanWash(vec3 point, vec3 up) {
  OceanWash wash = OceanWash(0.0, vec3(0.0), 0.0, 0.0);
  if (any(lessThan(point, uRippleLow)) || any(greaterThan(point, uRippleHigh))) return wash;
  float strongest = 0.0;
  for (int i = 0; i < ${WATER_IMPULSE_CAP}; i++) {
    if (i >= uRippleCount) { break; }
    vec4 head = texelFetch(uRippleTex, ivec2(i, 0), 0);
    vec3 delta = point - head.xyz;
    if (dot(delta, delta) > (head.w + 420.0) * (head.w + 420.0)) { continue; }
    vec4 rd = texelFetch(uRippleTex, ivec2(i, 1), 0);
    vec4 travel = texelFetch(uRippleTex, ivec2(i, 2), 0);
    if (travel.w < 0.5) {
      float dist = max(length(delta), 0.05);
      float ring = dist - rd.x * rd.y;
      float envelope = exp(-abs(ring) * 0.24 - rd.x * 0.42) * rd.z;
      float core = exp(-dist * 0.45 - rd.x * 0.95) * rd.z * 0.85;
      wash.foam = max(wash.foam, ((0.35 + 0.65 * max(0.0, sin(ring * 1.45)))
        * envelope + core) * rd.w * 1.35);
      wash.gradient += delta / dist * cos(ring * 1.4) * envelope * 0.46;
      continue;
    }
    float along = -dot(delta, travel.xyz);
    float path = clamp(along, 0.0, head.w);
    float age = rd.x + path / max(head.w, 0.01) * (travel.w - 1.0);
    float gap = abs(along - path);
    if (gap > 9.0 + age * 3.0) { continue; }
    vec3 side = cross(up, travel.xyz);
    float lateral = dot(delta, side);
    float radius = 6.4 + rd.y * age / (1.0 + 0.52 * age);
    float width = 3.1 + age * 2.65;
    float q = (abs(lateral) - radius) / width;
    if (q > 3.0) { continue; }
    float energy = rd.z * exp(-0.49 * age) * (1.0 - smoothstep(5.5, 8.0, age))
      * (1.0 - smoothstep(0.0, 9.0 + age * 3.0, gap));
    float bank = exp(-q * q);
    float inside = 1.0 - smoothstep(-1.5, 0.2, q);
    float coverage = energy * (bank + inside * 0.36);
    if (coverage <= strongest) { continue; }
    strongest = coverage;
    float trough = lateral / (radius * 0.72);
    float hollow = exp(-trough * trough);
    float roll = sin((radius - abs(lateral)) * 1.55 - age * 7.0);
    wash.height = (1.45 * bank - 0.84 * hollow) * energy;
    wash.gradient = side * energy * (sign(lateral) * bank * (-2.9 * q / width + 0.16 * roll)
      + 1.68 * trough * hollow / (radius * 0.72));
    wash.turbulence = energy * (0.66 * inside + bank);
    wash.foam = max(wash.foam, energy * rd.w * (bank * 1.28
      + inside * (0.12 + 0.26 * hollow + 0.105 * roll)));
  }
  return wash;
}
`;
