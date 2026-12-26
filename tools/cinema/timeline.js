import { flockSettings } from '../../src/life/flock.js';
import { makeRng } from '../../src/rng.js';

const finite = Number.isFinite;
const vec = v => Array.isArray(v) && v.length === 3 && v.every(finite);
const unit = n => finite(n) && n >= 0 && n <= 1;
const check = (condition, name) => { if (!condition) throw Error('Invalid cinema ' + name); };

// Monotone cubic Hermite. Shared tangents give C1 joins even with unequal
// time intervals. A derivative supplied by the script is in units/second.
// With flow the ends keep the pace of the stretch beside them instead of coming to rest.
export function spline(points, flow = false) {
  const x = points.map(p => p[0]), y = points.map(p => p[1]);
  const m = points.map(([t, v, slope], i) => {
    check(finite(t) && finite(v) && (!i || t > x[i - 1]), 'key order or value');
    if (slope !== undefined) { check(finite(slope), 'tangent'); return slope; }
    if (!i || i === x.length - 1) return 0;
    const a = (v - y[i - 1]) / (t - x[i - 1]), b = (y[i + 1] - v) / (x[i + 1] - t);
    return a * b > 0 ? 2 * a * b / (a + b) : 0;
  });
  if (flow && x.length > 1) for (const [i, j] of [[0, 1], [x.length - 1, x.length - 2]]) {
    if (points[i][2] === undefined) m[i] = x.length === 2 ? (y[1] - y[0]) / (x[1] - x[0]) : 1.5 * (y[j] - y[i]) / (x[j] - x[i]) - 0.5 * m[j];
  }
  const segments = x.slice(1).map((end, i) => {
    const h = end - x[i], a = y[i], b = m[i] * h;
    const c = 3 * (y[i + 1] - a) - 2 * b - h * m[i + 1];
    const d = 2 * (a - y[i + 1]) + b + h * m[i + 1];
    return { end, start: x[i], at: u => a + u * (b + u * (c + u * d)),
      area: u => h * u * (a + u * (b / 2 + u * (c / 3 + u * d / 4))) };
  });
  const at = t => {
    if (t <= x[0]) return y[0];
    const s = segments.find(v => t < v.end);
    return s ? s.at((t - s.start) / (s.end - s.start)) : y.at(-1);
  };
  at.integral = t => {
    let area = Math.min(t, x[0]) * y[0];
    for (const s of segments) {
      if (t <= s.start) break;
      area += s.area(Math.min(1, (t - s.start) / (s.end - s.start)));
    }
    return area + Math.max(0, t - x.at(-1)) * y.at(-1);
  };
  return at;
}

function track(keys, ship, duration, flow) {
  check(Array.isArray(keys) && keys[0]?.t === 0 && keys.at(-1).t <= duration, 'keys');
  const xyz = [0, 1, 2].map(j => spline(keys.map(k => {
    check(vec(k.pos) && (k.velocity === undefined || ship && vec(k.velocity)), 'position/velocity');
    return [k.t, k.pos[j], k.velocity?.[j]];
  }), flow));
  const defaults = ship ? { yaw: 0, pitch: 0, roll: 0, gear: 0, drive: 0.6, lift: 0 }
    : { yaw: 0, pitch: 0, roll: 0, mm: 24, focus: 0 };
  for (const k of keys) {
    for (const name of Object.keys(k)) check(name in defaults || ['pos','velocity','t'].includes(name), 'key field ' + name);
    for (const name of ['gear', 'drive', 'lift']) if (name in k) check(unit(k[name]), name);
    if ('mm' in k) check(finite(k.mm) && k.mm >= 6 && k.mm <= 600, 'lens');
    if ('focus' in k) check(finite(k.focus) && k.focus >= 0, 'focus');
  }
  const fields = Object.entries(defaults).map(([name, value]) => {
    const pts = keys.filter(k => name in k).map(k => [k.t, k[name]]);
    if (!pts.length || pts[0][0] !== 0) pts.unshift([0, value]);
    return [name, spline(pts, flow)];
  });
  return t => ({ pos: xyz.map(f => f(t)), ...Object.fromEntries(fields.map(([k, f]) => [k, f(t)])) });
}

export function timeline(s, seed = 'cinema') {
  check(finite(s.duration) && s.duration > 0, 'duration');
  check(Number.isInteger(s.planet ?? 0) && (s.planet ?? 0) >= 0, 'planet');
  check(s.star === undefined || /^MW-\d{4}$/.test(s.star), 'star');
  check(vec(s.dir) && Math.hypot(...s.dir) > 0, 'direction');
  check(['ground','sea','plane','path'].includes(s.above ?? 'ground'), 'height reference');
  check(['surface','ship','station','flock','rover'].includes(s.relative ?? 'surface'), 'camera reference');
  check(s.station === undefined || Number.isInteger(s.station) && s.station >= 0, 'station');
  check(['angles','sun','motion','ship','station','flock','rover'].includes(s.look ?? 'angles') || vec(s.look), 'look');
  check(s.flock || (s.look!=='flock' && s.relative!=='flock'), 'missing flock');
  if (s.flock!==undefined) flockSettings(s.flock, seed);
  check(s.rover || (s.look !== 'rover' && s.relative !== 'rover'), 'missing rover');
  if (s.rover) check(Array.isArray(s.rover.path) && s.rover.path.length > 1 && s.rover.path.every(q => q.length === 2 && q.every(finite)), 'rover path');
  check(s.flow === undefined || typeof s.flow === 'boolean', 'flow');
  check(s.ship || (s.look !== 'ship' && s.relative !== 'ship'), 'missing ship');
  check(s.pad === undefined || typeof s.pad === 'boolean' && (!s.pad || s.ship), 'landing pad');
  check(s.clouds === undefined || typeof s.clouds === 'boolean', 'cloud visibility');
  check(s.weatherHours === undefined || finite(s.weatherHours), 'weather hour');
  check(s.stars === undefined || finite(s.stars) && s.stars > 0, 'star exposure');
  check(finite(s.hours ?? 0) && finite(s.sun ?? 0) && Math.abs(s.sun ?? 0) <= 90, 'light');
  check(!s.phase || ['morning','evening'].includes(s.phase), 'sun phase');
  check(finite(s.handheld ?? 0) && (s.handheld ?? 0) >= 0, 'handheld');
  check(s.coverage === undefined || unit(s.coverage), 'coverage');
  check(s.high === undefined || unit(s.high), 'high cloud');
  check(s.aperture === undefined || finite(s.aperture) && s.aperture >= 0.7, 'aperture');
  check(s.low === undefined || finite(s.low) && s.low >= 0.05, 'least height');
  check(!s.weather || ['clear','cumulus','stratus','storm','snow','fog'].includes(s.weather), 'weather');
  const camera = track(s.camera, false, s.duration, s.flow), ship = s.ship && track(s.ship, true, s.duration, s.flow);
  const rates = Array.isArray(s.rate) ? s.rate : [[0, s.rate ?? 60]];
  check(rates[0]?.[0] === 0 && rates.every(k => Array.isArray(k) && k.length === 2 && k[1] >= 0), 'time scale');
  const rate = spline(rates);
  const rng = makeRng(seed);
  const waves = Array.from({ length: 3 }, () => Array.from({ length: 4 },
    (_, i) => [rng() * 6.28, 1 + i * 2 + rng() * 2]));
  return t => {
    const cam = camera(t);
    if (s.handheld) ['yaw', 'pitch', 'roll'].forEach((k, j) => {
      cam[k] += s.handheld * waves[j].reduce((a, [p, w]) => a + Math.sin(p + w * t) / w, 0);
    });
    return { cam, hull: ship?.(t), hours: rate.integral(t) / 3600 };
  };
}
