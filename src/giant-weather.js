import { Vector3, Vector4 } from 'three';
import { makeRng } from './rng.js';
import { smoothstep } from './noise.js';
import { giantClimate } from './giant-climate.js';

// One body-fixed catalogue for navigation, local weather and both renderers.
// XYZW of centre = unit direction, semi-major axis / radius.
// XYZW of shape = aspect, signed swirl, angular phase, relative strength.
export const GIANT_VORTICES = 8;
export const POLAR_SPIN = .93;
const TAU = Math.PI * 2;

export function stormAxisAt(v, hours, out = new Vector3(), east = null) {
  const lon = v.longitude + (hours * v.drift) % TAU;
  const lat = v.latitude;
  const c = Math.cos(lon), s = Math.sin(lon), r = Math.cos(lat);
  east?.set(-s, 0, c);
  return out.set(c * r, Math.sin(lat), s * r);
}

// Where a storm can last: in the slack water between two jets that both turn it its own way.
function berth(climate, rng, i, hemisphere, taken) {
  const inner = climate.bands.filter((b) => b.lo * b.hi > 0 && Math.abs(b.lo + b.hi) < 2.1 && b.lo > -1.2 && b.hi < 1.2);
  const side = i % 2 ? -hemisphere : hemisphere, same = inner.filter((b) => b.lo * side > 0);
  // The two great ones take the broadest zones, some lesser ones ride in the dark belts.
  const wide = (b) => (b.hi - b.lo) * (b.zone ? 1 : .2) * (.8 + .4 * rng());
  const score = i < 2 ? (b) => wide(b) : (b) => rng() * (b.zone === i > 3 ? 1 : .45) * (.05 + b.hi - b.lo);
  const band = [...(same.length ? same : inner)].map((b) => [score(b) - (taken.includes(b) ? .06 : 0), b]).sort((a, b) => b[0] - a[0])[0][1];
  taken.push(band);
  let lo = band.lo + .15 * (band.hi - band.lo), hi = band.hi - .15 * (band.hi - band.lo);
  const rising = climate.wind(hi) > climate.wind(lo);
  for (let k = 0; k < 24; k++) { const mid = (lo + hi) / 2; if (climate.wind(mid) > 0 === rising) hi = mid; else lo = mid; }
  return { band, latitude: (lo + hi) / 2, spin: rising ? -1 : 1 };
}

function vortex(rng, index, hemisphere, climate, origin, taken) {
  const polar = index >= 6, great = index < 2, { ice, kind } = climate;
  const place = polar ? { latitude: (index % 2 ? -hemisphere : hemisphere) * (1.2 + .12 * rng()) } : berth(climate, rng, index, hemisphere, taken);
  const { latitude, band } = place, width = band ? band.hi - band.lo : .2;
  const aspect = polar ? .93 : great ? .5 + .2 * rng() : .56 + .3 * rng();
  // Not every world keeps a great spot.
  const wanted = polar ? .06 + .03 * rng() : great ? [.17, .1][index] * (.45 + .8 * rng() ** .8) : .026 + .05 * rng() ** 1.6;
  const size = Math.max(polar ? .05 : .024, Math.min(wanted, (great ? .78 : .5) * width / aspect));
  const longitude = origin + index * 2.4 + (rng() - .5) * .85;
  const spin = polar ? -Math.sign(latitude) : place.spin, dark = !polar && !(band.zone);
  const stained = (great ? .25 + rng() : .7 * rng()) * kind.reds > .5;
  // tone, hue, white, relief: a red spot or a dark one, a white oval, a brown barge
  const look = ice ? [stained ? .22 : .5, stained ? 1 : .3, .05, .25] : dark ? [.1 + .1 * rng(), .5, 0, .3]
    : stained ? [.42 + .16 * rng(), 1, 0, .6] : [.9, .33 + .3 * rng(), .35, .75];
  return {
    id: 'vortex-' + index, latitude, longitude, drift: 0, phase: TAU * rng(), size, aspect, spin, look,
    power: great ? 1 : .55 + .4 * rng(),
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
    this.climate = giantClimate(seed, ice, temperature);
    const taken = [];
    this.storms = Array.from({ length: GIANT_VORTICES }, (_, i) => vortex(rng, i, hemisphere, this.climate, origin, taken));
    const temp = Math.max(0, Math.min(1, ((temperature || 160) - 60) / 400));
    this.profile = new Vector4((ice ? 22 : 25) + rng() * 15, rng() * TAU,
      .57 * rng() + .43 * temp, this.climate.hexagon);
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
      v.center.set(v.axis.x, v.axis.y, v.axis.z, v.size);
      v.shape.set(v.aspect, v.spin, v.phase + (hours * v.spin * .055) % TAU, v.power);
    }
  }

  // The shader adds small-scale turbulence to this mean pressure surface.
  // Local tangent coordinates remain well conditioned at the longitude seam.
  sample(x, y, z, out) {
    const p = this.profile;
    const [zonal, curl, , unrest] = this.climate.read(y, this.band ??= []);
    const polar = smoothstep(.82, .995, Math.abs(y));
    const wind = out.wind ??= new Vector3();
    wind.set(-z * zonal, 0, x * zonal);
    const wave = Math.sin((x * this.drift.x + z * this.drift.y) * 13 + y * 18 + p.y);
    let offset = curl * .0017 - .002 * polar + .0007 * wave;
    let peak = 0, total = 0, eyes = 0, walls = 0, shear = .83 * zonal;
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
    out.stirred = Math.max(smoothstep(.22, .85, unrest), Math.min(1, 1.3 * out.wall));   // how far the cloud heaps up (stirring() in the shader)
    out.vorticity = Math.min(1, total);
    // A storm brings its own air: the band it lies in counts for little there.
    const lent = curl * (1 - .85 * out.vorticity);
    out.coverage = Math.min(1, .74 + .14 * lent + .21 * out.vorticity - .53 * out.eye);
    // Mean column before the renderer adds high plumes and small eddies.
    out.density = .52 + .64 * out.coverage - .36 * out.eye;
    out.condensate = Math.max(0, Math.min(1, .5 + .32 * lent + .24 * out.vorticity - .49 * out.eye));
    return offset;
  }
}
