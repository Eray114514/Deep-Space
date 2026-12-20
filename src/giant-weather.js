import { Vector3, Vector4 } from 'three';
import { makeRng } from './rng.js';
import { smoothstep } from './noise.js';

// One body-fixed catalogue for navigation, local weather and both renderers.
// XYZW of centre = unit direction, semi-major axis / radius.
// XYZW of shape = aspect, signed swirl, angular phase, relative strength.
export const GIANT_VORTICES = 8;
export const POLAR_SPIN = .93;
const TAU = Math.PI * 2;

export function stormAxisAt(v, hours, out = new Vector3(), east = null) {
  const lon = v.longitude + (hours * v.drift) % TAU;
  const lat = v.latitude + .007 * Math.sin(v.phase + hours * .008);
  const c = Math.cos(lon), s = Math.sin(lon), r = Math.cos(lat);
  east?.set(-s, 0, c);
  return out.set(c * r, Math.sin(lat), s * r);
}

function vortex(rng, index, hemisphere, ice, origin) {
  const polar = index >= 6;
  const sign = index % 2 ? -hemisphere : hemisphere;
  const latitude = sign * ([.28, .34, .57, .63, .085, .82, 1.24, 1.31][index]
    + (rng() - .5) * (polar ? .14 : .11));
  const size = [.174, .124, .099, .079, .062, .05, .098, .086][index]
    * (.81 + .37 * rng()) * (ice ? .86 : 1);
  const longitude = origin + index * 2.4 + (rng() - .5) * .85;
  const phase = TAU * rng();
  const drift = (index % 3 === 1 ? -1 : 1) * (.0008 + rng() * .0021) * (ice ? 1.6 : 1);
  const aspect = polar ? .93 : .49 + rng() * .28;
  return {
    id: 'vortex-' + index, latitude, longitude, drift, phase, size, aspect,
    spin: sign * (index === 2 || index === 3 ? -1 : 1),
    period: (index < 2 ? 80 : 16) * (1 + rng()),
    axis: new Vector3(), east: new Vector3(), north: new Vector3(),
    center: new Vector4(), shape: new Vector4(),
  };
}

// Same sectors as polarCell() in the two weather shaders. Work on
// the polar disk, so the very centre needs neither longitude nor an
// arbitrary east vector. The support dies before a sector boundary.
function polarCell(x, y, z, profile, drift, out) {
  const pole = Math.sign(y);
  if (x * x + z * z < .079 ** 2) return out.set(x, z, .078, pole);
  const count = 6 + pole + (Math.sin(profile.y + pole) >= 0 ? 1 : 0);
  const sector = TAU / count;
  const phase = profile.y + .26 * drift.w;
  const center = Math.floor((Math.atan2(z, x) - phase) / sector + .5) * sector + phase;
  const eddy = Math.sin(3 * center + profile.x) * Math.cos(center - profile.y);
  const orbit = .166 + .014 * eddy;
  const width = orbit * Math.min(.45, .95 * Math.sin(.5 * sector)) * (.90 + .10 * Math.sin(center + profile.x));
  const speed = pole * (.78 + .18 * eddy) * (1 - .88 * profile.w * Math.max(pole, 0));
  return out.set(x - orbit * Math.cos(center), z - orbit * Math.sin(center), width, speed);
}

export class GiantWeather {
  constructor(seed, ice, temperature) {
    const rng = makeRng(seed + ':giant-circulation');
    const hemisphere = rng() < .5 ? 1 : -1;
    const origin = rng() * TAU;
    this.ice = ice;
    this.storms = Array.from({ length: GIANT_VORTICES }, (_, i) => vortex(rng, i, hemisphere, ice, origin));
    const temp = Math.max(0, Math.min(1, ((temperature || 160) - 60) / 400));
    this.profile = new Vector4((ice ? 22 : 25) + rng() * 15, rng() * TAU,
      .57 * rng() + .43 * temp, rng() < .32 ? 1 : 0);
    this.drift = new Vector4();
    this.polarCell = new Vector4();
    this.setTime(0);
  }

  setTime(hours) {
    if (hours === this.hours) return;
    this.hours = hours;
    const a = (hours * (this.ice ? .008 : .004)) % TAU;
    const b = (hours * .019) % TAU;
    this.drift.set(Math.cos(a), Math.sin(a), Math.cos(b), Math.sin(b));
    for (const v of this.storms) {
      stormAxisAt(v, hours, v.axis, v.east);
      v.north.crossVectors(v.east, v.axis);
      // The large anticyclones persist. Smaller eddies wax and wane.
      const k = .5 + .5 * Math.cos(v.phase + hours * TAU / v.period);
      const strength = v === this.storms[0] || v === this.storms[1] ? .89 + .11 * k : .12 + .85 * k;
      v.center.set(v.axis.x, v.axis.y, v.axis.z, v.size * (.89 + .11 * strength));
      v.shape.set(v.aspect, v.spin, v.phase + (hours * v.spin * .055) % TAU, strength);
    }
  }

  // The shader adds small-scale turbulence to this mean pressure surface.
  // Local tangent coordinates remain well conditioned at the longitude seam.
  sample(x, y, z, out) {
    const p = this.profile;
    const jets = y * p.x + 1.18 * Math.sin(9 * y + p.y) + p.y;
    const curl = .6 * Math.sin(jets) + .4 * Math.cos(2.17 * jets + p.y);
    const polar = smoothstep(.82, .995, Math.abs(y));
    const zonal = Math.cos(jets) * (1 - polar) + polar * 1.7;
    const wind = out.wind ??= new Vector3();
    wind.set(-z * zonal, 0, x * zonal);
    const wave = Math.sin((x * this.drift.x + z * this.drift.y) * 13 + y * 18 + p.y);
    let offset = curl * .0017 - .002 * polar + .0007 * wave;
    let peak = 0, total = 0, eyes = 0, walls = 0, shear = .83 * Math.cos(jets);
    out.storm = null;
    out.eye = 0;
    for (const v of this.storms) {
      const a = v.axis, e = v.east, n = v.north;
      if (x * a.x + y * a.y + z * a.z < .75) continue;
      const u = (x * e.x + z * e.z) / v.center.w;
      const w = (x * n.x + y * n.y + z * n.z) / (v.center.w * v.aspect);
      const r = Math.hypot(u, w);
      if (r >= 1.8) continue;
      const edge = (1 - smoothstep(.7, 1.8, r)) * v.shape.w;
      const eye = 1 - smoothstep(.15, .66, r);
      offset += edge * (.0045 * smoothstep(.27, .73, r) - .005 * eye);
      const spin = v.spin * edge * 1.5;
      wind.addScaledVector(e, -w * spin).addScaledVector(n, u * spin * v.aspect);
      total += edge;
      eyes += eye * edge;
      walls += edge * smoothstep(.33, .53, r) * (1 - smoothstep(.60, .91, r));
      shear += .5 * v.spin * edge;
      // A neighbouring collar must not steal a vortex's name at its centre.
      const proximity = edge / (.02 + r);
      if (proximity > peak) {
        peak = proximity;
        out.storm = v.id;
      }
    }
    if (Math.abs(y) > .96) {
      const cell = polarCell(x, y, z, p, this.drift, this.polarCell);
      const r = Math.hypot(cell.x, cell.y) / cell.z;
      const gust = cell.w * (1 - smoothstep(.57, 1, r));
      const edge = Math.abs(gust);
      const eye = 1 - smoothstep(.11, .44, r);
      const wall = smoothstep(.21, .56, r) * (1 - smoothstep(.57, .91, r));
      wind.x -= 2 * cell.y * gust / cell.z;
      wind.z += 2 * cell.x * gust / cell.z;
      shear += .5 * POLAR_SPIN * gust;
      total += edge;
      eyes += edge * eye;
      walls += edge * wall;
      offset += edge * (.0032 * wall - .0047 * eye);
    }
    const radial = wind.x * x + wind.y * y + wind.z * z;
    wind.set(wind.x - x * radial, wind.y - y * radial, wind.z - z * radial);
    out.eye = Math.min(1, eyes);
    out.wall = Math.min(1, walls);
    out.shear = shear;
    out.vorticity = Math.min(1, total);
    out.coverage = Math.min(1, .74 + .14 * curl + .21 * out.vorticity - .53 * out.eye);
    // Mean column before the renderer adds high plumes and small eddies.
    out.density = .52 + .64 * out.coverage - .36 * out.eye;
    out.condensate = Math.max(0, Math.min(1, .5 + .32 * curl + .24 * out.vorticity - .49 * out.eye));
    return offset;
  }
}
