import * as THREE from 'three';
import { DROP_FALL_SPEED } from './wind.js';

// Camera-independent reservoirs. Retain the surface history when going in/out
// of the flight deck, but never carry a downpour onto the next planet.
export const weatherFilm = {
  uViewToHull: { value: new THREE.Matrix4() },
  uAwning: { value: 0 },
  uFilm: { value: new THREE.Vector4(0, 0, 0, 0) }, // ground, intensity, time, flash
  uGlassWet: { value: new THREE.Vector4(0, 0, 0, 0) }, // wetness, impingement, flow, frost/dust
  uStrikeDir: { value: new THREE.Vector3(0,1,0) },
  uRainBody: { value: new THREE.Vector4(0, -1, 0, 0) }, // incident direction, cloud
  uMist: { value: new THREE.Vector4(0, 0, 0, 0) }, // scattered radiance, density
  uSquall: { value: 0 },
};
export const wetBackdrop = { value: null, enabled: false };
const { uFilm, uGlassWet, uRainBody, uMist } = weatherFilm;
let planet, film = 0, moisture = 0, flow = 0, haze = 0;
const incident = new THREE.Vector3(), inverse = new THREE.Quaternion();
const follow = (x, y, dt, rise, decay) => THREE.MathUtils.lerp(x, y, -Math.expm1(-dt / (y > x ? rise : decay)));

// Water on the hull travels with the pilot. On the ground remember the
// recently visited patches in rotating planet coordinates. They keep drying
// while out of sight, without wetting the next valley on a fast crossing.
const patches = [];
const groundPoint = new THREE.Vector3();
function groundFilm(dt, body, up, rain) {
  if (!body) return 0;
  if (!patches.length && !rain && !film) return 0;
  body.worldOffsetToLocal(up,groundPoint).multiplyScalar(body.R);
  const dry = Math.exp(-dt / 46);
  let local = patches.length ? 0 : film;
  let nearest = null, radius = 240;
  for (let i = patches.length - 1; i >= 0; i--) {
    const p = patches[i];
    p.amount *= dry;
    if (p.amount < 0.001 && !rain) { patches.splice(i,1); continue; }
    const d = p.at.distanceTo(groundPoint);
    if (d < radius) { nearest = p; radius = d; }
    local = Math.max(local,p.amount * (1 - THREE.MathUtils.smoothstep(d,300,1200)));
  }
  if (rain > 0) local = Math.max(local,follow(local,Math.sqrt(rain),dt,3.2,46));
  if (rain > 0 || (!patches.length && local > 0)) {
    if (!nearest) {
      nearest = patches.length >= 24 ? patches.shift() : { at: new THREE.Vector3() };
      nearest.at.copy(groundPoint);
      patches.push(nearest);
    }
    nearest.amount = local;
  }
  return local;
}

export function restoreFilm(body, snapshot) {
  planet = body;
  patches.length = 0;
  [film, moisture, haze, flow] = snapshot;
}

export function updateWeatherFilm(dt, body, ship, velocity, up, wind, weather, rain, cloud, flash, sky) {
  if (planet !== body) {
    planet = body;
    patches.length = 0;
    film = moisture = flow = haze = 0;
  }
  const cold = (weather?.temperatureK ?? 290) < 273.15;
  const speed = velocity.length();
  const mist = Math.min(1, (cloud || 0) * 1.8);
  const squall = body && weather?.storm ? weather.storm * (0.65 + 0.35 * weather.gust) : 0;
  weatherFilm.uSquall.value = squall;
  const frost = cold && weather?.precipitationKind === 'snow' ? weather.precipitation * 0.52 : 0;
  const airspeed = incident.copy(wind).sub(velocity).length();
  const impinge = Math.min(1, Math.max(rain, frost, mist * 0.41) * (1 + Math.min(1, airspeed / 90)));
  film = groundFilm(dt,body,up,rain);
  moisture = follow(moisture, impinge, dt, 0.83, 4.8 / (1 + Math.min(3, speed / 120)));
  haze = follow(haze, mist, dt, 0.10, 0.17);
  if (!body) film = moisture = haze = 0;
  if (film < 0.002 && !rain) film = 0;
  if (moisture < 0.003 && !impinge) moisture = 0;
  flow += dt * (0.25 + 0.41 * impinge + Math.min(1.7, airspeed * 0.009));
  uFilm.value.set(film, rain, uFilm.value.z + dt, flash);
  const dust = body?.type === 'desert' && !rain && weather ? (weather.gust ?? 0) * 0.35 : 0;
  uGlassWet.value.set(moisture, impinge, flow, cold ? moisture : -dust);
  incident.addScaledVector(up, -DROP_FALL_SPEED)
    .applyQuaternion(inverse.copy(ship.group.quaternion).invert()).normalize();
  uRainBody.value.set(incident.x, incident.y, incident.z, haze);
  uMist.value.set(sky.r, sky.g, sky.b, Math.max(haze, rain * (0.028 + 0.092 * squall)));
}

// The roof map shares HALCYON's mesh-derived contact cells with the walking
// controller. Reproject only when folding the wings. Empty space is -128 m.
const N = 192;
export class RainRoof {
  constructor() {
    this.data = new Float32Array(N * N).fill(-128);
    this.texture = new THREE.DataTexture(this.data, N / 4, N, THREE.RGBAFormat, THREE.FloatType);
    this.texture.needsUpdate = true;
  }

  update(shape) {
    if (!shape?.hullGrid) return;
    const key = shape.wings.map(w => Math.round(w.node.rotation.y * 70)).join(',');
    if (shape === this.shape && key === this.key) return;
    this.shape = shape;
    this.key = key;
    this.data.fill(-128);
    const stamp = (g, x = 0, y = 0, z = 0, angle = 0) => {
      const c = Math.cos(angle), s = Math.sin(angle);
      for (let j = 0; j < g.nz; j++) {
        const v = g.minZ + g.step * j;
        for (let i = 0; i < g.nx; i++) {
          const h = g.maxY[j * g.nx + i];
          if (!Number.isFinite(h)) continue;
          const u = g.minX + g.step * i;
          const ix = Math.floor((x + c * u + s * v) * 4 + N / 2);
          const iz = Math.floor((z + c * v - s * u) * 4 + N / 2);
          if (ix < 0 || iz < 0 || ix >= N || iz >= N) continue;
          const k = iz * N + ix;
          this.data[k] = Math.max(this.data[k], y + h);
        }
      }
    };
    stamp(shape.hullGrid);
    for (const w of shape.wings) stamp(w.grid, w.pivotX, w.pivotY, w.pivotZ, w.node.rotation.y);
    // Fill individual holes introduced by rotating the wing grid.
    for (let i = N; i < this.data.length - N; i++) {
      if (this.data[i] < -100) this.data[i] = Math.max(Math.min(this.data[i - 1], this.data[i + 1]),
        Math.min(this.data[i - N], this.data[i + N]));
    }
    this.texture.needsUpdate = true;
  }

  covers(p) {
    const x = Math.floor(p.x * 4 + N / 2), z = Math.floor(p.z * 4 + N / 2);
    return x >= 0 && z >= 0 && x < N && z < N && this.data[z * N + x] > p.y;
  }
}
