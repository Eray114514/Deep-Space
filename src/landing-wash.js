// What the lift jets do to the ground: the sheet of dust, snow or spray they
// drive outward, the ring it rolls up into, and how it hangs and thins once
// they stop. One profile over the distance from the pad is enough to follow it;
// the shader (landing-wash-wgsl.js) gives it its lobes and its light.
import * as THREE from 'three';
import { webgpuPort } from './webgpu/registry.js';
import { liteCloudNoiseTexture } from './cloud/lite-cloud-noise.js';
import { clamp, smoothstep } from './noise.js';
import { WASH_HEIGHT } from './ship-landing.js';
import { sunOver } from './hill-shade.js';
import { LIFT_MOUTHS } from './halcyon/ship/lift-shape.js';

export const WASH_REACH = 88;            // metres the sheet is followed outward
const CELLS = 44, CELL = WASH_REACH / CELLS, STEP = 1 / 60;
const GRID = 33;                         // heights of the ground across twice the reach
const FALLS = 0.62, CLIMBS = 0.95;       // metres to a metre that the sheet goes down a hill with the ground, and up one
const BITS = 320;                        // blades, leaves, grit and drops big enough to see one by one
const JET = 60, SPREAD = 9;              // m/s under the hull, and how soon that fans out
const VISIBLE = 0.002;                   // same column cutoff as puff() in the shader
const EJECT = 52;                        // radial speed of fine grains in vacuum, m/s

// needs: m/s of wind that lifts it; gives: how much there is of it; falls: 1/s;
// rough: lobes against haze; lines: streaks along the ground
const KINDS = {
  sand: { needs: 5, gives: 0.5, falls: 0.10, rough: 1, lines: 1 },
  soil: { needs: 7, gives: 0.5, falls: 0.13, rough: 0.9, lines: 0.8 },
  grass: { needs: 10, gives: 0.065, falls: 0.24, rough: 0.6, lines: 0.35 },
  wood: { needs: 10, gives: 0.13, falls: 0.24, rough: 0.8, lines: 0.4 },
  snow: { needs: 4, gives: 1.1, falls: 0.13, rough: 0.85, lines: 1 },
  water: { needs: 9, gives: 0.34, falls: 0.75, rough: 0.95, lines: 1 },
  rock: { needs: 12, gives: 0.2, falls: 0.16, rough: 0.7, lines: 0.6 },
  // no air to hold it up or to roll it over: it leaves in straight lines
  regolith: { needs: 2, gives: 0.55, falls: 0.05, rough: 0.2, lines: 1.6 },
};

/** What is loose on the ground at a planet-local direction, and its colour (linear reflectance). */
export function looseGround(planet, dir, colour) {
  const h = planet.height(dir, planet.fullMaxFreq), airless = (planet.atmoDensity || 0) <= 0.02;
  if (planet.hasLiquid && planet.liquid !== 'lava' && h < planet.seaLevel) { colour.setRGB(...SPRAY); return 'water'; }
  planet.colorAt(dir, h, 0, planet.fullMaxFreq, colour);
  if (airless) { pale(colour, 0.15); return 'regolith'; }
  // where the ground is drawn white
  // (in the air it has the sun through it from all sides and little of the sky: this much bluer, it is
  // as white there as where it lay)
  if (planet.snowWeightAt?.(dir, h) > 0.4) { colour.setRGB(0.78, 0.87, 0.99); return 'snow'; }
  const luma = 0.2126 * colour.r + 0.7152 * colour.g + 0.0722 * colour.b;
  if (planet.pal?.snow && luma > 0.6 && colour.b >= colour.r) return 'snow';
  const moist = planet.landMoisture?.(dir, planet.fullMaxFreq) ?? -1;
  const wood = planet.woodlandCover?.(dir, planet.landT(h), moist, planet.fullMaxFreq) ?? 0;
  if (wood > 0.35) { colour.setRGB(0.10, 0.074, 0.05); return 'wood'; }
  if (colour.g > colour.r * 1.04 || moist > -0.28 && colour.g > colour.r * 0.86) { colour.lerp(EARTH, 0.7); pale(colour, 0.2); return 'grass'; }
  pale(colour, 0.22);
  return luma > 0.16 ? 'sand' : moist > -0.6 ? 'soil' : 'rock';
}
const EARTH = new THREE.Color(0.20, 0.15, 0.10), SPRAY = [0.80, 0.84, 0.86];
// The fines a wind can lift are paler and greyer than the ground they come from.
function pale(c, k) {
  const l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
  c.setRGB((c.r + (l * 1.05 - c.r) * k) * 1.12, (c.g + (l * 1.05 - c.g) * k) * 1.12, (c.b + (l * 1.05 - c.b) * k) * 1.12);
}

/** The sheet itself, without a picture of it. Distances from the pad in metres, one entry per CELL. */
export class WashFlow {
  constructor(kind = 'sand') { this.reset(kind); }

  reset(kind) {
    this.kind = KINDS[kind] || KINDS.sand; this.airless = kind === 'regolith';
    this.mass = new Float32Array(CELLS); this.high = new Float32Array(CELLS).fill(0.5);
    this.label = new Float32Array(CELLS).map((_, i) => -i * CELL / 26); this.roll = new Float32Array(CELLS);
    this.wind = new Float32Array(CELLS); this.loose = new Float32Array(CELLS).fill(1);
    this.next = [0, 1, 2, 3].map(() => new Float32Array(CELLS));
    this.front = 4; this.held = 0; this.total = 0; this.push = 0; this.drift = 0; this.gust = 0;
    this.peak = 0; this.breeze = 0;
  }

  /** `thrust`: 0..1.3 of the weight; `height`: of the hull above the ground. */
  update(dt, thrust, height, gravity = 9.81) {
    this.push = Math.sqrt(Math.max(0, thrust)) * (this.airless ? smoothstep(WASH_HEIGHT * 1.3, 4, height) : smoothstep(WASH_HEIGHT, 5, height));
    this.held = Math.min(0.1, this.held + dt);
    while (this.held >= STEP) { this.held -= STEP; this.#step(STEP, gravity); }
  }

  /** The hull sits down on the air under it, which leaves all round at once. */
  slap(strength) {
    if (this.airless) return;
    for (let i = 0; i < CELLS; i++) {
      const r = (i + 0.5) * CELL, here = strength * smoothstep(3, 7, r) * (1 - smoothstep(10, 19, r));
      if (here <= 0) continue;
      const u = Math.max(this.wind[i], 27 * here), lifts = clamp((u - this.kind.needs) / 14, 0, 1);
      this.wind[i] = u; this.mass[i] += 1.1 * this.kind.gives * here * lifts; this.high[i] = Math.max(this.high[i], 2.1 * here);
    }
    this.gust = 1;
  }

  #step(dt, gravity) {
    const { mass, high, label, roll, wind, loose, kind, airless, next } = this, [m2, h2, l2, r2] = next, jet = JET * this.push;
    // the head of the jet along the ground runs at about half the wind behind it
    this.front = Math.min(WASH_REACH, this.front + (airless ? 90 : 0.62) * (airless ? this.push : Math.max(jet * SPREAD / (SPREAD + this.front), wind[Math.min(CELLS - 1, Math.floor(this.front / CELL))] * 0.9)) * dt);
    if (this.total < 1e-3 && this.push < 0.02) this.front = 4;
    this.breeze = 0;
    for (let i = 0; i < CELLS; i++) {
      const r = (i + 0.5) * CELL, steady = airless ? jet * 1.6 : jet * SPREAD / (SPREAD + r) * Math.min(1, (r + 1) / 5);
      const want = steady * (1 - smoothstep(this.front - 5, this.front + 3, r));
      // moving air keeps going after the jets are cut
      wind[i] += (want - wind[i]) * Math.min(1, dt * (want > wind[i] ? 7 : airless ? 6 : 0.62));
      this.breeze = Math.max(this.breeze, wind[i]);
    }
    // The rolling head stays aloft while the wall jet feeds it. As the core
    // loses momentum the column both contracts and sheds its suspended load.
    const calm = 1 - smoothstep(1, 21, this.breeze);
    const settling = kind.falls + calm * (1.22 - kind.falls);
    // Where the wind slows the pattern would be pressed into thin curtains: it is
    // always drawn back towards one that moves out as a whole.
    let moved = 0; for (let i = 0; i < CELLS; i++) moved += mass[i] * wind[i];
    this.drift += (this.total > 0.05 ? moved / this.total : 12 * this.push) * dt / 26;
    this.total = 0; this.peak = 0;
    for (let i = 0; i < CELLS; i++) {
      const r = (i + 0.5) * CELL, u = wind[i], from = Math.max(0, r - (airless ? EJECT : u) * dt), x = from / CELL - 0.5, a = Math.max(0, Math.floor(x)), b = Math.min(CELLS - 1, a + 1), f = clamp(x - a, 0, 1);
      // clean, shallow air comes down in the middle
      const inner = x < 0 ? clamp(from / (0.5 * CELL), 0, 1) : 1, at = (field, fresh = 0) => fresh + (field[a] + (field[b] - field[a]) * f - fresh) * inner;
      const slows = airless ? 0 : ((i ? wind[i - 1] : u) - wind[Math.min(CELLS - 1, i + 1)]) / (2 * CELL);
      // what piles up where the wind slows has nowhere to go but up
      let m = at(mass) * (from / r) * (1 + clamp(slows, -8, 8) * dt), h = at(high, 0.5);
      const gust = Math.max(0, u * u - kind.needs * kind.needs) / 900;
      const taken = Math.min(loose[i] * 0.9, gust * kind.gives * dt * 2.4 * loose[i]) * Math.max(0, 1 - m / 3);
      m += taken; loose[i] = Math.max(0.12, loose[i] - taken * 0.12 / Math.max(0.05, kind.gives));
      if (airless) {
        // The exhaust lifts grains but cannot brake them. The top of the
        // sheet follows a free trajectory until it meets the surface.
        const t = r / EJECT, y = 0.35 + 4 * t - 0.5 * gravity * t * t;
        m *= smoothstep(0, 0.25, y);
        h = Math.max(0.15, y);
      } else {
        m *= 1 - settling * dt;
        h += (0.085 * u + clamp(slows, 0, 1) * h + 0.35 * (1 - calm)) * Math.max(0, 1 - h / 13) * dt;
        h -= Math.max(0, h - 0.6) * calm * 0.35 * dt;
        h += (Math.max(0.6, 0.35 + 0.03 * r) - h) * Math.min(1, dt * (m < 0.004 ? 2 : 0.02));
      }
      m2[i] = m < 1e-5 ? 0 : m; h2[i] = h;
      // fresh ground keeps feeding the middle, so the pattern streams out of it
      const drawn = i && x >= 0 ? at(label) : label[0] + JET * this.push * dt * 0.011;
      l2[i] = drawn + (this.drift - r / 26 - drawn) * Math.min(1, dt * 2.2);
      r2[i] = at(roll) + (0.02 + 0.10 * clamp(slows, 0, 1) + 0.0016 * u) * dt;
      this.total += m2[i];
      this.peak = Math.max(this.peak, m2[i]);
    }
    this.mass = m2; this.high = h2; this.label = l2; this.roll = r2; this.next = [mass, high, label, roll];
  }
}

// size in metres, how many times longer than wide, what is needed to lift one,
// how fast it falls through still air, its colours (null: the ground's)
const PIECES = {
  sand: { size: 0.035, long: 1.2, needs: 13, sinks: 8, colours: null, round: 1 },
  soil: { size: 0.05, long: 1.3, needs: 13, sinks: 8, colours: null, round: 1 },
  grass: { size: 0.075, long: 6, needs: 9, sinks: 2.6, colours: [[0.10, 0.15, 0.035], [0.24, 0.20, 0.09]], round: 0 },
  wood: { size: 0.10, long: 1.7, needs: 7, sinks: 1.7, colours: [[0.20, 0.10, 0.035], [0.12, 0.13, 0.04]], round: 0 },
  snow: { size: 0.05, long: 1, needs: 6, sinks: 1.6, colours: [[0.85, 0.88, 0.92], [0.8, 0.84, 0.9]], round: 1 },
  water: { size: 0.06, long: 1.2, needs: 10, sinks: 7, colours: [[0.75, 0.8, 0.83], [0.6, 0.67, 0.7]], round: 1 },
  rock: { size: 0.05, long: 1.3, needs: 15, sinks: 9, colours: null, round: 1 },
  regolith: { size: 0.045, long: 1.2, needs: 8, sinks: 60, colours: null, round: 1 },
};

/** Pieces the wind tears off and carries, each on its own way. Same axes as the flow. */
export class WashBits {
  constructor() {
    this.at = new Float32Array(BITS * 4); this.turn = new Float32Array(BITS * 4);   // place and size; tilt, spin, tone, fade
    this.speed = new Float32Array(BITS * 3); this.age = new Float32Array(BITS); this.life = new Float32Array(BITS);
  }

  reset(kind, seed, ground) {
    this.kind = PIECES[kind] || PIECES.soil; this.ground = ground; this.state = (Math.imul(seed | 0, 2654435761) ^ 0x51f15e) >>> 0 || 1;
    this.at.fill(0); this.life.fill(0); this.next = 0; this.due = 0; this.live = 0;
  }

  random() { let s = this.state; s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (this.state = s >>> 0) / 4294967296; }

  update(dt, flow, gravity) {
    const { at, turn, speed, age, life, kind } = this, wind = (r) => flow.wind[Math.min(CELLS - 1, Math.floor(r / CELL))];
    const airless = flow.airless, reach = Math.min(flow.front, 60);
    // torn loose in puffs, wherever it blows hard enough
    this.due += dt * BITS * 0.62 * Math.min(1, flow.push * 1.1) + (flow.gust ? 46 : 0); flow.gust = 0;
    while (this.due >= 1) {
      this.due--;
      const r = 3 + Math.sqrt(this.random()) * reach, a = this.random() * 6.2831853, u = wind(r), n = this.next;
      if (u < kind.needs * (0.7 + 0.7 * this.random()) || life[n] > age[n]) { this.next = (n + 1) % BITS; continue; }
      const x = Math.cos(a) * r, z = Math.sin(a) * r / 0.8, k = n * 4, up = airless ? 0.03 + 0.05 * this.random() : 0.05 + 0.24 * this.random() ** 2;
      at[k] = x; at[k + 1] = this.ground(x, z) + 0.05; at[k + 2] = z; at[k + 3] = kind.size * (0.55 + 0.9 * this.random());
      const v = u * (0.25 + 0.4 * this.random()), side = (this.random() - 0.5) * 0.3;
      speed[n * 3] = (x - z * side) / r * v; speed[n * 3 + 1] = v * up + 0.8; speed[n * 3 + 2] = (z + x * side) / r * v;
      turn[k] = this.random() * 6.28; turn[k + 1] = this.random() * 6.28; turn[k + 2] = this.random(); turn[k + 3] = 1;
      age[n] = 0; life[n] = 1 + 2.4 * this.random(); this.next = (n + 1) % BITS;
      if (airless) {
        // Follow a speck back down or until it leaves the patch entirely.
        const vy = speed[n * 3 + 1];
        life[n] = Math.min((vy + Math.sqrt(vy * vy + 0.1 * gravity)) / gravity, (WASH_REACH * 1.5 - r) / v);
      }
    }
    this.live = 0;
    const hold = airless ? 0 : gravity / kind.sinks;
    for (let n = 0; n < BITS; n++) {
      if (life[n] <= age[n]) { at[n * 4 + 3] = 0; continue; }
      const k = n * 4, j = n * 3, x = at[k], z = at[k + 2], r = Math.max(1, Math.hypot(x, z)), floor = this.ground(x, z), above = at[k + 1] - floor;
      // the wind lies close to the ground and dies away above it
      const u = airless ? 0 : wind(r) * Math.exp(-above / (1.2 + 0.09 * r)), drag = Math.min(1, hold * dt), tumble = Math.sin(age[n] * 9 + turn[k + 2] * 40);
      speed[j] += (x / r * u - speed[j]) * drag; speed[j + 2] += (z / r * u - speed[j + 2]) * drag;
      speed[j + 1] += ((u * 0.10 * (1 + tumble)) - speed[j + 1]) * drag - gravity * dt;
      at[k] += speed[j] * dt; at[k + 1] += (speed[j + 1] + (airless ? 0.5 * gravity * dt : 0)) * dt; at[k + 2] += speed[j + 2] * dt;
      if (airless && at[k + 1] <= this.ground(at[k], at[k + 2])) { life[n] = 0; at[k + 3] = 0; continue; }
      if (at[k + 1] < floor + 0.03) { at[k + 1] = floor + 0.03; speed[j + 1] = Math.abs(speed[j + 1]) * 0.25; speed[j] *= 0.8; speed[j + 2] *= 0.8; }
      const rate = Math.min(14, Math.hypot(speed[j], speed[j + 1], speed[j + 2])) * dt;
      turn[k] += rate * (0.6 + turn[k + 2]); turn[k + 1] += rate * 0.8;
      age[n] += dt; turn[k + 3] = clamp((life[n] - age[n]) * 2.5, 0, 1); this.live++;
    }
  }
}

const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();

export class LandingWash {
  /** nozzles: where they are on the craft; drop: metres they are below its origin; strength: of its jets against the ship's. */
  constructor(scene, layer, { nozzles = LIFT_MOUTHS, drop = 1.55, glow = 1 } = {}) {
    this.nozzles = nozzles; this.drop = drop; this.glow = glow;
    this.scene = scene; this.shipLayer = layer; this.active = false; this.flow = new WashFlow(); this.time = 0;
    this.thrust = 0; this.metal = 0;        // of the jets; how hot the nozzles are, 0..1
    this.burn = 0; this.day = 1; this.colour = new THREE.Color(); this.padLocal = new THREE.Vector3(); this.frameLocal = new THREE.Quaternion();
    // What the jets throw on the ground. Out of the scene while they are off:
    // the WGSL light loop counts at run time and takes only so many.
    this.lamp = new THREE.PointLight(new THREE.Color().setRGB(0.42, 0.64, 1), 0, 19, 2);
    this.lamp.name = 'lift-jet-light'; this.lamp.visible = false; scene.add(this.lamp);
  }

  /** Get ready to blow at a pad (planet-local point on the ground), hull heading along `fwd` (planet-local). */
  begin(planet, padLocal, fwd, { afloat = false } = {}) {
    if (!webgpuPort('landing-wash')) return;
    this.#build();
    // the last cloud still hangs over the same pad when the ship lifts off again
    if (this.active && this.planet === planet && this.padLocal.distanceToSquared(padLocal) < 25) return;
    this.planet = planet; this.padLocal.copy(padLocal);
    const s = Math.sin(padLocal.x * 0.113 + padLocal.y * 0.271 + padLocal.z * 0.419) * 43758.5453; this.seed = s - Math.floor(s);
    const up = _y.copy(padLocal).normalize();
    _z.copy(fwd).projectOnPlane(up).negate(); if (_z.lengthSq() < 1e-6) _z.set(up.z, 0, -up.x); _z.normalize();
    _x.crossVectors(up, _z);
    this.frameLocal.setFromRotationMatrix(_m.makeBasis(_x, up, _z));
    this.kind = afloat ? (this.colour.setRGB(...SPRAY), 'water') : looseGround(planet, up, this.colour);
    this.flow.reset(this.kind); this.time = 0; this.active = true; this.standing = 0;
    this.row = 0; this.low = 0; this.top = 0; this.heights.fill(0); this.floors.fill(0); this.sunlit = -1;
    this.bits.reset(this.kind, Math.floor(this.seed * 9973) + 1, this.floorAt);
    const [a, b] = this.bits.kind.colours || [[this.colour.r, this.colour.g, this.colour.b], [this.colour.r * 0.55, this.colour.g * 0.55, this.colour.b * 0.55]];
    this.uniforms.uTintA.value.set(...a, this.bits.kind.long); this.uniforms.uTintB.value.set(...b, this.bits.kind.round);
  }

  /** Have the programs made before anything burns. `ask` wants those of one mesh, on the layer it is on. */
  warm(ask) {
    if (!webgpuPort('landing-wash')) return null;
    this.#build();
    const asked = [ask(this.mesh), ask(this.pieces)], { mask } = this.jets.layers;
    for (const layer of [0, this.shipLayer]) { this.jets.layers.set(layer); asked.push(ask(this.jets)); }
    this.jets.layers.mask = mask;
    return Promise.all(asked);
  }

  #build() {
    if (this.mesh) return;
    const ring = new THREE.DataTexture(this.ringData = new Uint16Array(CELLS * 4), CELLS, 1, THREE.RGBAFormat, THREE.HalfFloatType);
    // what the sheet goes over, 1 on water, and how much of it is left there
    const ground = new THREE.DataTexture(this.groundData = new Uint16Array(GRID * GRID * 4), GRID, GRID, THREE.RGBAFormat, THREE.HalfFloatType);
    for (let k = 0; k < GRID * GRID; k++) this.groundData[4 * k + 2] = THREE.DataUtils.toHalfFloat(1);
    for (const t of [ring, ground]) { t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.needsUpdate = true; }
    this.heights = new Float32Array(GRID * GRID); this.floors = new Float32Array(GRID * GRID); this.ring = ring; this.ground = ground;
    const V = () => ({ value: new THREE.Vector4() });
    this.uniforms = { uRing: { value: ring }, uGround: { value: ground }, uNoise: { value: liteCloudNoiseTexture() },
      uSpan: V(), uSun: V(), uSunE: V(), uSkyE: V(), uGroundE: V(), uDust: V(), uKind: V(), uShipX: V(), uShipY: V(), uShipZ: V(), uLamp: V(), uGlow: V(), uTintA: V(), uTintB: V() };
    const material = this.material = new THREE.ShaderMaterial({ uniforms: this.uniforms, transparent: true, depthWrite: false, side: THREE.BackSide });
    material.name = 'landing-wash'; webgpuPort('landing-wash')(material);
    const mesh = this.mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 2).translate(0, 0.5, 0), material);
    mesh.name = 'landing-wash'; mesh.frustumCulled = false; mesh.renderOrder = 30; mesh.castShadow = false; mesh.visible = false;
    this.scene.add(mesh);
    this.bits = new WashBits();
    this.floorAt = (x, z) => {
      const g = (v) => Math.max(0, Math.min(GRID - 1, Math.round((v / WASH_REACH * 0.5 + 0.5) * (GRID - 1))));
      return this.heights[g(z) * GRID + g(x)];
    };
    const quad = new THREE.InstancedBufferGeometry();
    quad.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3)); quad.setIndex([0, 1, 2, 0, 2, 3]);
    quad.setAttribute('aAt', this.bitsAt = new THREE.InstancedBufferAttribute(this.bits.at, 4)); quad.setAttribute('aTurn', this.bitsTurn = new THREE.InstancedBufferAttribute(this.bits.turn, 4));
    this.bitsAt.setUsage(THREE.DynamicDrawUsage); this.bitsTurn.setUsage(THREE.DynamicDrawUsage);
    quad.instanceCount = BITS; quad.boundingSphere = new THREE.Sphere(new THREE.Vector3(), WASH_REACH * 1.5);
    const chaff = new THREE.ShaderMaterial({ uniforms: this.uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    chaff.name = 'landing-bits'; webgpuPort('landing-bits')(chaff);
    const pieces = this.pieces = new THREE.Mesh(quad, chaff);
    const box = new THREE.InstancedBufferGeometry().copy(new THREE.BoxGeometry(1, 1, 1));
    box.setAttribute('aNozzle', new THREE.InstancedBufferAttribute(new Float32Array(this.nozzles.flatMap((at, i) => [...at, i * 1.7])), 4)); box.instanceCount = this.nozzles.length;
    const stream = new THREE.ShaderMaterial({ uniforms: { uJet: V(), uGnd: V() }, transparent: true, premultipliedAlpha: true, depthWrite: false, depthTest: false, side: THREE.BackSide });
    stream.name = 'lift-jets'; webgpuPort('lift-jets')(stream);
    const jets = this.jets = new THREE.Mesh(box, stream);
    // all of them, with room for the flame at its widest
    const [x, y, z] = [0, 1, 2].map((i) => this.nozzles.map((at) => at[i]));
    this.jetRoom = jets.userData.halfResBounds = { minX: Math.min(...x) - 2.6, maxX: Math.max(...x) + 2.6, minZ: Math.min(...z) - 2.8, maxZ: Math.max(...z) + 2.8, minY: Math.min(...y) - 5, maxY: Math.max(...y) + 0.5 };
    jets.name = 'lift-jets'; jets.frustumCulled = false; jets.renderOrder = 28; jets.castShadow = false; jets.visible = false;
    this.scene.add(jets);
    pieces.name = 'landing-bits'; pieces.frustumCulled = false; pieces.renderOrder = 29; pieces.castShadow = false; pieces.visible = false;
    this.scene.add(pieces);
  }

  // A few rows a frame: heights at full detail are dear.
  #survey() {
    const p = this.planet, base = this.padLocal.length();
    for (let n = 0; n < 3 && this.row < GRID; n++, this.row++) {
      for (let i = 0; i < GRID; i++) {
        _v.set((i / (GRID - 1) * 2 - 1) * WASH_REACH, 0, (this.row / (GRID - 1) * 2 - 1) * WASH_REACH);
        const far = _v.lengthSq() / (2 * base);
        _v.applyQuaternion(this.frameLocal).add(this.padLocal);
        _v.normalize();
        // the box is flat and the world is not
        const land = p.surfaceRadius(_v), sea = p.hasLiquid ? p.seaRadius : 0, k = this.row * GRID + i;
        const y = clamp(Math.max(land, sea) - base - far, -90, 60), wet = p.liquid !== 'lava' && (land < sea || p.landform && p.hasLiquid && p.groundAt(_v).river < 0);
        this.heights[k] = y; this.groundData[4 * k + 1] = THREE.DataUtils.toHalfFloat(wet ? 1 : 0);
      }
    }
    if (this.row === GRID) this.#lies();
  }

  // Blown over an edge it goes on through the air and thins out there, and against a wall it is
  // stopped: only where the ground is no steeper than that does it lie on the ground.
  #lies() {
    const { heights, floors, groundData } = this, mid = (GRID - 1) / 2, cell = 2 * WASH_REACH / (GRID - 1), left = new Float32Array(GRID * GRID).fill(1);
    const at = (field, x, z) => { const i = Math.min(GRID - 2, Math.floor(x)), j = Math.min(GRID - 2, Math.floor(z)), a = x - i, b = z - j, k = j * GRID + i; return (field[k] * (1 - a) + field[k + 1] * a) * (1 - b) + (field[k + GRID] * (1 - a) + field[k + GRID + 1] * a) * b; };
    floors.set(heights);
    // (from the pad outward, ring by ring: each has the one within it done)
    for (let ring = 1; ring <= mid; ring++) for (let j = -ring; j <= ring; j++) for (let i = -ring; i <= ring; i++) {
      if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
      const k = (j + mid) * GRID + i + mid, back = 1 - 1 / ring, x = mid + i * back, z = mid + j * back, run = cell * Math.hypot(i, j) / ring, before = at(floors, x, z), y = heights[k];
      const floor = clamp(y, before - FALLS * run, before + CLIMBS * run), aloft = floor - y, wall = y - floor;
      floors[k] = floor; left[k] = Math.min(at(left, x, z), 1) * Math.exp(-Math.max(0, aloft - 2) * 0.055 * run / cell - Math.max(0, wall - 1) * 0.35);
    }
    this.low = this.top = 0;
    for (let k = 0; k < GRID * GRID; k++) {
      groundData[4 * k] = THREE.DataUtils.toHalfFloat(floors[k]); groundData[4 * k + 2] = THREE.DataUtils.toHalfFloat(left[k]); groundData[4 * k + 3] = THREE.DataUtils.toHalfFloat(clamp((floors[k] - heights[k]) / 3, 0, 1));
      this.low = Math.min(this.low, floors[k]); this.top = Math.max(this.top, floors[k]);
    }
    this.ground.needsUpdate = true;
  }

  /**
   * `script`: what the ship is doing, { lift, height } or null when it does nothing.
   * `light`: { sun: Vector3 (world), key: Color, sky: Color, bounce: Color, lamp: 0..1 }.
   * `seen`, `layer`: whether the jets themselves are in the picture, and in which part of it.
   */
  update(dt, script, { nav, ship, light, inFront, seen = inFront, layer = this.shipLayer }) {
    if (!this.active) return;
    const { flow, planet, mesh, uniforms: u } = this;
    // the mains first, the nose a moment later
    const standing = script?.touched ? (script.noseDown ? 2 : 1) : 0;
    if (standing > this.standing) flow.slap(standing === 1 ? 1 : 0.7);
    if (script) this.standing = standing;
    if (dt > 0) {
      const gravity = planet.gravity || 9.8;
      flow.update(dt, script?.lift ?? 0, script?.height ?? 99, gravity);
      const steps = Math.ceil(dt / 0.05);
      for (let i = 0; i < steps; i++) this.bits.update(dt / steps, flow, gravity);
      this.time += dt;
    }
    if (this.row < GRID) this.#survey();
    this.#shaded(dt, light.sun);
    this.#throttle(dt, script?.lift ?? 0, ship);
    // nozzles above the pad, from where the hull is: callers measure height in their own ways
    planet.localOffsetToWorld(_v.set(0, 1, 0).applyQuaternion(this.frameLocal), _y);
    planet.localPositionToWorld(this.padLocal, _x).sub(nav.pos);
    this.#stream(ship, _v.copy(ship.group.position).sub(_x).dot(_y) - this.drop, this.time, flow.airless ? 0 : 1, seen, layer);
    mesh.visible = flow.peak > VISIBLE; this.pieces.visible = this.bits.live > 0;
    // The last grains, grass and pump light have separate lifetimes.
    if (dt > 0 && !script && !mesh.visible && !this.pieces.visible && flow.breeze < 0.4 && !this.lamp.visible && !this.jets.visible) { this.stop(); return; }
    if (!mesh.visible && !this.pieces.visible) return;
    mesh.layers.set(inFront ? this.shipLayer : 0); this.pieces.layers.mask = mesh.layers.mask;
    planet.localPositionToWorld(this.padLocal, mesh.position).sub(nav.pos);
    planet.localOffsetToWorld(_v.set(1, 0, 0).applyQuaternion(this.frameLocal), _x); planet.localOffsetToWorld(_v.set(0, 1, 0).applyQuaternion(this.frameLocal), _y);
    planet.localOffsetToWorld(_v.set(0, 0, 1).applyQuaternion(this.frameLocal), _z);
    mesh.quaternion.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
    this.pieces.position.copy(mesh.position); this.pieces.quaternion.copy(mesh.quaternion); this.pieces.updateMatrixWorld(true);
    this.bitsAt.needsUpdate = this.bitsTurn.needsUpdate = true;
    let tall = 0, far = 6;
    for (let i = 0; i < CELLS; i++) {
      const m = flow.mass[i]; if (m > VISIBLE) { tall = Math.max(tall, flow.high[i]); far = (i + 2) * CELL; }
      this.ringData[i * 4] = THREE.DataUtils.toHalfFloat(m); this.ringData[i * 4 + 1] = THREE.DataUtils.toHalfFloat(flow.high[i]);
      this.ringData[i * 4 + 2] = THREE.DataUtils.toHalfFloat(flow.label[i]); this.ringData[i * 4 + 3] = THREE.DataUtils.toHalfFloat(flow.roll[i]);
    }
    this.ring.needsUpdate = true;
    // the lobes reach past the profile, and along the hull the ring is the longer: puff() in the shader
    const span = Math.min(WASH_REACH, far * 1.7), low = this.low - 0.5, high = this.top + tall * 1.9 + 1;
    mesh.scale.set(span, high - low, span); mesh.position.addScaledVector(_y, low);
    mesh.updateMatrixWorld(true);
    u.uSpan.value.set(span, low, high, this.time);
    const inv = _q.copy(mesh.quaternion).invert(), local = (v, out, w) => { _v.copy(v).applyQuaternion(inv); out.set(_v.x, _v.y, _v.z, w); };
    local(light.sun, u.uSun.value, this.seed);
    const { sunlit } = this; u.uSunE.value.set(light.key.r * sunlit, light.key.g * sunlit, light.key.b * sunlit, flow.airless ? 1 : 0);
    // (how much more spray there is over water than dust over the ground here)
    u.uSkyE.value.set(light.sky.r, light.sky.g, light.sky.b, Math.min(3, KINDS.water.gives / flow.kind.gives)); u.uGroundE.value.set(light.bounce.r, light.bounce.g, light.bounce.b, 0);
    // (what lies all round there is snow as well, and not the brown of the land)
    const snowy = flow.kind === KINDS.snow ? 1 : 0; if (snowy) { const up = 0.80 * sunlit * Math.max(0, Math.min(1, light.sun.dot(_y))); u.uGroundE.value.set(...['r', 'g', 'b'].map((c, i) => light.key[c] * up + (0.80 + 0.03 * i) * light.sky[c]), 0); }
    u.uDust.value.set(this.colour.r, this.colour.g, this.colour.b, WASH_REACH);
    u.uKind.value.set(flow.kind.rough, flow.kind.lines * flow.push, snowy, 0);
    // hull coordinates of a point in the cloud, for the shadow it stands in
    const g = ship.group; _q.copy(g.quaternion).invert().multiply(mesh.quaternion);
    _m.makeRotationFromQuaternion(_q); const e = _m.elements;
    _v.copy(mesh.position).addScaledVector(_y, -low).sub(g.position).applyQuaternion(_q.copy(g.quaternion).invert());
    u.uShipX.value.set(e[0], e[4], e[8], _v.x); u.uShipY.value.set(e[1], e[5], e[9], _v.y); u.uShipZ.value.set(e[2], e[6], e[10], _v.z);
    u.uLamp.value.set(1, 0.92, 0.8, light.lamp * 54); u.uGlow.value.set(0.35, 0.62, 1, (34 - 22 * this.day) * this.thrust * this.thrust);
  }

  // A hill before the sun leaves it the light of the sky, as it does the ground under it.
  #shaded(dt, sun) {
    this.asked = this.sunlit < 0 ? 0 : (this.asked ?? 0) - dt;
    if (this.asked <= 0) { this.asked = 1.5; this.sunTo = sunOver(this.planet, this.padLocal, this.planet.worldOffsetToLocal(sun, _v), 6); }
    this.sunlit = this.sunlit < 0 ? this.sunTo : this.sunlit + (this.sunTo - this.sunlit) * Math.min(1, dt);
  }

  // The shutters open first; what is left of the thrust dies away with the pumps.
  // The metal takes a few seconds to come to heat, and far longer to go dark.
  #throttle(dt, lift, ship) {
    this.thrust += (lift * smoothstep(0.55, 1, ship.liftOpen ?? 1) - this.thrust) * Math.min(1, dt * 7);
    const heat = Math.min(1, this.thrust * 1.05);
    this.metal += (heat - this.metal) * (1 - Math.exp(-dt * (heat > this.metal ? 0.8 : 0.24)));
  }

  /** Whether the jets still have to be worked out: burning, or cooling in the open. */
  get lit() { return this.thrust > 0.02 || this.metal > 0.3; }

  // The jets and their light, `ground` metres above what is under them.
  #stream(ship, ground, time, air, seen, layer) {
    const { thrust } = this, on = seen && this.lit && (ship.liftOpen ?? 1) > 0.5;
    this.jets.visible = on;
    this.burn = on && thrust > 0.02 ? thrust : 0;
    this.day = 1 - clamp(ship.approachLight ?? 0, 0, 1);
    const near = 1 - smoothstep(3, 11, ground);
    this.lamp.intensity = thrust * near * (13 - 10 * this.day) * this.glow;
    this.lamp.visible = this.lamp.intensity > 0.05;
    // (well under the hull: it is the ground that is lit, and the belly only by what comes back)
    if (this.lamp.visible) this.lamp.position.set(0, -this.drop - 0.05 - clamp(ground * 0.7, 0, 3.2), 0.6)
      .applyQuaternion(ship.group.quaternion).add(ship.group.position);
    if (!on) return;
    this.jets.layers.set(layer); this.jets.position.copy(ship.group.position); this.jets.quaternion.copy(ship.group.quaternion); this.jets.updateMatrixWorld(true);
    const u = this.jets.material.uniforms;
    const long = (1.5 + 2.3 * Math.min(1.3, thrust)) * (air ? 1 : 0.8);
    u.uJet.value.set(thrust, long, time % 628.3, air);
    u.uGnd.value.set(Math.max(0.2, ground), this.day, this.metal, 0);
    this.jetRoom.minY = Math.min(...this.nozzles.map((at) => at[1])) - long - 0.3;
  }

  /** Jets with nothing to stir up: over a station deck, or high above the ground. */
  drive(dt, ship, lift, height, air, layer, seen = true) {
    if (!webgpuPort('landing-wash')) return;
    this.#build();
    this.clock = (this.clock ?? 0) + dt;
    this.#throttle(dt, lift, ship);
    this.#stream(ship, height + .71, this.clock, air, seen, layer);
  }

  stop() {
    this.active = false;
    this.lamp.visible = false; this.burn = 0;
    if (this.mesh) this.mesh.visible = this.pieces.visible = this.jets.visible = false;
  }
}
