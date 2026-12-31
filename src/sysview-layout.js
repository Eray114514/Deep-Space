// A chart compresses distances, but preserves the ephemeris and order of
// the planets. Only the observer moves to find a clear opening view.
import * as THREE from 'three';
import { orbitalPosition } from './astronomy.js';

export const CHART_FOV = 18;
const focal = 0.5 / Math.tan(CHART_FOV * Math.PI / 360);
const turn = Math.PI * 2;

export function planetRadius(body) {
  if (body.type === 'blackHole') return 2.7;
  const giant = body.type === 'gasGiant' || body.type === 'iceGiant';
  const size = Math.sqrt(body.radius / 300000);
  return giant ? Math.min(1.94, 0.84 + 0.46 * size) : Math.min(1.4, 0.43 + 0.56 * size);
}

export const moonRadius = (moon) => 0.115 + Math.min(0.19, moon.radius / 750000);

// The moons of a planet, { orbit (in radii of it), size }, by how far they stand off its surface:
// the way they really do, all to one scale, or as close as they go without touching.
const standOff = ({ orbit }) => 0.74 + 0.28 * orbit;
const spread = (moons) => Math.max(0, ...moons.map((moon) => standOff(moon) + moon.size));
const GAP = 0.6;   // (of a moon, between the tracks of two)
const packed = (moons) => moons.reduce((edge, { size }) => edge + (2 + GAP) * size, moons.length ? 0.1 : 0);

// Where a neighbour is too near on the chart, the whole family is drawn in, so that no moon
// lies upon another world. houses: { at, extent, moons }; gives for each the orbits of its moons.
export function moonLanes(houses) {
  return houses.map((house) => {
    const { moons } = house, wide = spread(moons), close = packed(moons), lanes = [];
    let room = wide;
    for (const other of houses) {
      if (other === house || !moons.length) continue;
      const spare = house.at.distanceTo(other.at) - house.extent - other.extent - 0.2 - close - packed(other.moons);
      const wish = Math.max(0, wide - close), theirs = Math.max(0, spread(other.moons) - packed(other.moons));
      room = Math.min(room, close + Math.max(0, spare) * wish / (wish + theirs || 1));
    }
    const order = moons.map((_, k) => k).sort((a, b) => moons[a].orbit - moons[b].orbit), scale = room / (wide || 1);
    let edge = 0.1;
    for (const k of order) { lanes[k] = Math.max(standOff(moons[k]) * scale, edge + moons[k].size); edge = lanes[k] + (1 + GAP) * moons[k].size; }
    edge = Math.max(room, close);
    for (const k of order.reverse()) { lanes[k] = Math.min(lanes[k], edge - moons[k].size); edge = lanes[k] - (1 + GAP) * moons[k].size; }
    return lanes.map((d) => house.extent + d);
  });
}

export function chartOrbits(planets, binary, timeHours, families = []) {
  const inner = binary ? 12.4 : 10.6;
  const span = Math.min(14, 8 + planets.length * 0.7);
  const placed = [];
  return planets.map((body, i) => {
    if (body.type === 'blackHole') return 0;
    const orbit = body.orbitSpec;
    const direction = orbitalPosition(orbit, timeHours, new THREE.Vector3()).divideScalar(orbit.renderRadius);
    const radius = planetRadius(body) * (body.ringSystem?.present ? 2.12 : 1), moons = packed(families[i] ?? []);
    // Keep room for conjunctions without inflating every lane to the
    // diameter of its most distant moon.
    let lane = inner + span * i / Math.max(1, planets.length - 1);
    for (const other of placed) {
      lane = Math.max(lane, other.lane + 1.35);
      const along = other.position.dot(direction) / direction.lengthSq();
      const miss = other.position.lengthSq() - along * along * direction.lengthSq();
      const gap = (radius + other.radius + Math.max(1.12, moons + other.moons + 0.3)) ** 2 - miss;
      if (gap > 0) lane = Math.max(lane, along + Math.sqrt(gap / direction.lengthSq()));
    }
    placed.push({ lane, radius, moons, position: direction.multiplyScalar(lane) });
    return lane;
  });
}

// Score in CSS pixels. Penalise clipped discs and eclipses much more than
// cropped orbits, then favour a balanced composition and readable phases.
export function openingView(records, width, height, panels, blackHole) {
  const points = records.map(({ group, radius, body }) => ({
    p: group.position,
    disc: radius,
    radius: radius * (body?.ringSystem?.present ? 2.12 : body?.type === 'blackHole' ? 3.4 : 1),
    star: !body,
    x: 0, y: 0, r: 0, core: 0,
  }));
  const unit = Math.min(height, width / 1.52);
  let best = Infinity, view;
  const elevations = blackHole ? [0.23] : [0.51, 0.59, 0.44, 0.67, 0.8, 0.94];
  for (const elevation of elevations) {
    // Steeper views can separate conjunctions, at the cost of shallower
    // phases. Skip those extra projections in already readable systems.
    if (elevation > 0.7 && best < 4) break;
    const se = Math.sin(elevation), ce = Math.cos(elevation);
    for (let i = 0; i < 96; i++) {
      const azimuth = i * turn / 96;
      const sa = Math.sin(azimuth), ca = Math.cos(azimuth);
      for (let step = 0; step < 10; step++) {
        const distance = (blackHole ? 57 + 6 * step : 32 + 2.4 * step) * focal * height / unit;
        let score = step * 0.54 + Math.max(0, step - 5) * 2
          + Math.abs(elevation - 0.53) * 2 + (elevation > 0.7 ? 2 : 0);
        if (score >= best) break;
        let mx = 0, my = 0;
        for (let j = 0; j < points.length && score < best; j++) {
          const a = points[j], p = a.p;
          const z = p.x * sa + p.z * ca;
          const scale = height * focal / (distance - z * ce - p.y * se);
          const x = a.x = width / 2 + scale * (p.x * ca - p.z * sa);
          const y = a.y = height / 2 + scale * (z * se - p.y * ce);
          const r = a.r = scale * a.radius;
          a.core = scale * a.disc;
          const pad = r + 0.022 * unit;
          const margin = Math.min(x, width - x, y, height * 0.93 - y);
          score += Math.max(0, (pad - margin) / unit) * 240;
          if (margin < a.core) score += 100;
          for (const box of panels) {
            const edge = Math.max(box.left - x, x - box.right, box.top - y, y - box.bottom);
            score += Math.max(0, (pad - edge) / unit) * 260;
            if (edge < a.core) score += 100;
          }
          for (let k = 0; k < j; k++) {
            const b = points[k];
            const separation = Math.hypot(x - b.x, y - b.y);
            const gap = separation - r - b.r;
            score += Math.max(0, 0.063 - gap / unit) * 14 + Math.max(0, 0.016 - gap / unit) * 230;
            if (separation < a.core + b.core + unit * 0.005) score += 80;
          }
          if (!a.star) {
            mx += (x - width / 2) / width;
            my += (y - height / 2) / height;
            score += Math.max(0, z / Math.max(1, p.length()) - 0.54) * a.radius * 0.55;
          }
        }
        score += (mx * mx + my * my) * 0.62;
        if (score < best) {
          best = score;
          view = { azimuth, elevation, distance };
        }
      }
    }
  }
  return view;
}
