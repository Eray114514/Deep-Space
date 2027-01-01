// Where a world keeps its continents and what is pushing them up. Plates are
// warped cells on the sphere, each turning about its own pole; ranges, island
// arcs and rifts follow from how two neighbours move against each other.
import { makeRng } from '../rng.js';
import { TerrainSimplex } from '../terrain-noise.js';

const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const bump = (x, centre, width) => { const d = (x - centre) / width; return Math.exp(-d * d); };

function onSphere(rng) {
  const z = rng() * 2 - 1, a = rng() * Math.PI * 2, r = Math.sqrt(1 - z * z);
  return { x: r * Math.cos(a), y: z, z: r * Math.sin(a) };
}

export function createCrustMap({ seed, land = 0.36, shelf = 0.09, activity = 0.6, relief = 1, water = true, islands = 0.5, lone = 0, R = 1 }) {
  const rng = makeRng(seed + ':crust:1');
  const A = new TerrainSimplex(makeRng(seed + ':crust:A')), B = new TerrainSimplex(makeRng(seed + ':crust:B')), C = new TerrainSimplex(makeRng(seed + ':crust:C'));
  // spread the plates, but not evenly: a few are much larger than the rest
  const plates = [];
  const count = 9 + Math.floor(rng() * 6);
  for (let k = 0; k < count; k++) {
    let best = null, far = -1;
    for (let c = 0; c < 6; c++) {
      const p = onSphere(rng); let d = 9;
      for (const q of plates) d = Math.min(d, Math.acos(clamp(p.x * q.x + p.y * q.y + p.z * q.z, -1, 1)));
      if (d > far) { far = d; best = p; }
    }
    const pole = onSphere(rng), rate = 0.35 + 0.65 * rng();
    plates.push({ ...best, reach: (rng() - 0.35) * 0.32, wx: pole.x * rate, wy: pole.y * rate, wz: pole.z * rate,
      buoyancy: rng() < 0.55 ? 0.10 + rng() * 0.24 : -0.12 - rng() * 0.28, rank: rng() });
  }
  // chains of volcanoes left by plumes under the open sea
  const cones = [];
  for (let k = 0, chains = Math.round(islands * (4 + rng() * 5)); k < chains; k++) {
    const p = onSphere(rng), d = onSphere(rng), dot = p.x * d.x + p.y * d.y + p.z * d.z;
    const tx = d.x - p.x * dot, ty = d.y - p.y * dot, tz = d.z - p.z * dot, q = 1 / Math.hypot(tx, ty, tz), links = 3 + Math.floor(rng() * 5);
    let at = 0;
    for (let i = 0; i < links; i++) {
      const s = Math.sin(at), c = Math.cos(at), w = (rng() - 0.5) * 0.02;
      const x = p.x * c + tx * q * s + w, y = p.y * c + ty * q * s - w, z = p.z * c + tz * q * s + w * 0.6, m = 1 / Math.hypot(x, y, z);
      cones.push({ x: x * m, y: y * m, z: z * m, r: (0.009 + 0.014 * rng()) * (1 - 0.55 * i / links), age: i / links });
      at += 0.028 + 0.03 * rng();
    }
  }
  const dist = new Float64Array(count), n1 = {};

  // out: crust, the height of the continental surface before the sea is cut;
  // steep, the gradient a one-square-kilometre catchment settles at;
  // hard, how massive the rock is; young, how recently it was raised.
  function sample(x, y, z, out) {
    A.noiseD(x * 1.5 + 3, y * 1.5, z * 1.5, n1);
    let qx = x + 0.085 * n1.x, qy = y + 0.085 * n1.y, qz = z + 0.085 * n1.z;
    A.noiseD(x * 4.3, y * 4.3 + 7, z * 4.3, n1);
    qx += 0.026 * n1.x; qy += 0.026 * n1.y; qz += 0.026 * n1.z;
    A.noiseD(x * 12, y * 12, z * 12 + 5, n1);
    qx += 0.0068 * n1.x; qy += 0.0068 * n1.y; qz += 0.0068 * n1.z;
    const inv = 1 / Math.sqrt(qx * qx + qy * qy + qz * qz); qx *= inv; qy *= inv; qz *= inv;
    let own = 0, near = 9;
    for (let k = 0; k < count; k++) {
      const p = plates[k], d = Math.acos(clamp(qx * p.x + qy * p.y + qz * p.z, -1, 1)) - p.reach;
      dist[k] = d; if (d < near) { near = d; own = k; }
    }
    let buoy = 0, total = 0;
    for (let k = 0; k < count; k++) { const w = Math.exp((near - dist[k]) / 0.09); total += w; buoy += w * plates[k].buoyancy; }
    buoy /= total;
    const broad = 0.52 * B.noise(qx * 1.12 + 4, qy * 1.12, qz * 1.12) + 0.225 * B.noise(qx * 2.6, qy * 2.6 + 9, qz * 2.6)
      + 0.11 * B.noise(qx * 5.7 - 3, qy * 5.7, qz * 5.7);
    // some shores are ruled by old faults and run clean, others are frayed
    const fray = 0.22 + 0.95 * smooth(-0.35, 0.55, C.noise(x * 3.1, y * 3.1 - 8, z * 3.1));
    let fine = 0;
    for (let o = 0, f = 12, a = 0.075; o < 5; o++, f *= 2.07, a *= 0.56) fine += a * A.noise(x * f + 11, y * f, z * f - o * 3);
    let crust = broad + buoy + fine * fray;

    // boundaries within reach
    const me = plates[own];
    let push = 0, plateau = 0, rift = 0, shoulder = 0, arc = 0;
    for (let k = 0; k < count; k++) {
      if (k === own) continue;
      const b = (dist[k] - near) * 0.5; if (b > 0.2) continue;
      const p = plates[k];
      // relative motion, resolved across the boundary
      const wx = me.wx - p.wx, wy = me.wy - p.wy, wz = me.wz - p.wz;
      const vx = wy * qz - wz * qy, vy = wz * qx - wx * qz, vz = wx * qy - wy * qx;
      let tx = p.x - me.x, ty = p.y - me.y, tz = p.z - me.z; const r = tx * qx + ty * qy + tz * qz;
      tx -= qx * r; ty -= qy * r; tz -= qz * r; const m = 1 / (Math.sqrt(tx * tx + ty * ty + tz * tz) + 1e-9);
      const close = (vx * tx + vy * ty + vz * tz) * m;
      const s = me.rank > p.rank ? b : -b, both = smooth(0.0, 0.2, Math.min(me.buoyancy, p.buoyancy));
      const joint = Math.exp(-Math.max(0, b - 0.12) * 40);
      if (close > 0) {
        const c = smooth(0.04, 0.62, close) * joint;
        push = Math.max(push, c * (bump(s, 0.034, 0.021) + 0.42 * bump(s, 0.079, 0.026) + both * 0.75 * bump(s, -0.022, 0.03)));
        plateau = Math.max(plateau, c * both * bump(s, 0.085, 0.045));
        arc = Math.max(arc, c * (1 - both) * bump(s, 0.03, 0.0095));
      } else {
        const c = smooth(0.08, 0.6, -close) * joint;
        rift = Math.max(rift, c * bump(s, 0, 0.0105));
        shoulder = Math.max(shoulder, c * bump(b, 0.023, 0.011));
      }
    }
    const strand = C.noise(x * 4.6 + 2, y * 4.6, z * 4.6), detail = C.noise(x * 11, y * 11 + 6, z * 11);
    crust += 0.16 * push + 0.20 * plateau - 0.42 * rift * smooth(-0.35, 0.3, C.noise(x * 2.1, y * 2.1, z * 2.1 + 12) + 0.15);
    let volcano = 0;
    for (const c of cones) {
      const q = 2 - 2 * (x * c.x + y * c.y + z * c.z), r2 = c.r * c.r * 2.4; if (q > r2) continue;
      // (no mountain in the sea is a round one: slides, rifts and lesser vents have shaped its shore)
      const lobe = 0.8 * B.noise(x * 15, y * 15 + 9 * c.age, z * 15) + A.noise(x * 27 + 9 * c.age, y * 27, z * 27) + 0.62 * B.noise(x * 61, y * 61, z * 61) + 0.4 * C.noise(x * 140, y * 140, z * 140);
      volcano = Math.max(volcano, (1 - Math.sqrt(q / r2) * (1 + 0.66 * lobe)) * (1 - 0.5 * c.age));
    }
    out.arc = arc * smooth(-0.05, 0.55, A.noise(x * 31, y * 31, z * 31 + 4) + 0.35 * strand);
    out.volcano = volcano;
    out.crust = crust;
    // old, worn ranges where continents were once welded together
    const suture = bump(B.noise(x * 1.45 + 21, y * 1.45, z * 1.45 + 0.25 * strand), 0, 0.075) * smooth(-0.1, 0.5, C.noise(x * 2.3, y * 2.3 + 31, z * 2.3));
    const upland = smooth(-0.15, 0.75, B.noise(x * 2.1, y * 2.1 - 17, z * 2.1) + 0.3 * detail);
    out.young = clamp(push * 1.15 + 0.5 * shoulder + volcano + out.arc);
    out.steep = relief * (0.034 + 0.060 * upland + 0.17 * suture + activity * (0.98 * push * (0.62 + 0.62 * strand) + 0.34 * shoulder) + 0.62 * out.arc + 0.5 * volcano)
      * (1 - 0.72 * clamp(plateau * 1.3));
    out.hard = clamp(0.5 + 0.55 * C.noise(x * 7.3 - 5, y * 7.3, z * 7.3) + 0.25 * detail);
    return out;
  }

  // choose the shore so that the wanted share of the globe is dry
  const probe = {}, levels = [], total = 14000, turn = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < total; i++) {
    const y = 1 - 2 * (i + 0.5) / total, r = Math.sqrt(1 - y * y);
    sample(r * Math.cos(turn * i), y, r * Math.sin(turn * i), probe); levels.push(probe.crust);
  }
  levels.sort((a, b) => b - a);
  const cut = water ? levels[Math.min(total - 1, Math.floor((land + shelf) * total))] : -9;

  const o = {}, alone = [];
  // mountains that stand alone, in low country far from any range and from the sea
  if (lone > 0) {
    const own = makeRng(seed + ':crust:lone'), low = (p) => { sample(p.x, p.y, p.z, o); return o.crust - cut > 0.07 && o.steep < 0.14 && o.young < 0.12; };
    for (let k = 0; k < 900 && alone.length < lone; k++) {
      const p = onSphere(own), far = 60000 / R; if (Math.abs(p.y) > 0.75 || !low(p) || alone.some((q) => p.x * q.x + p.y * q.y + p.z * q.z > 0.6)) continue; const flat = Math.hypot(p.x, p.z), ex = -p.z / flat, ez = p.x / flat; let clear = true;
      for (let a = 0; a < 8 && clear; a++) { const c = far * Math.cos(a * Math.PI / 4), s = far * Math.sin(a * Math.PI / 4), x = p.x + c * ex + s * p.y * ez, y = p.y + s * (p.z * ex - p.x * ez), z = p.z + c * ez - s * p.y * ex, q = 1 / Math.hypot(x, y, z); clear = low({ x: x * q, y: y * q, z: z * q }); }
      if (clear) alone.push({ ...p, r: (22000 + 12000 * own()) / R, high: 0.90 + 0.45 * own() });
    }
  }
  function fieldsAt(n, P) {
    const c = 6 * n * n, crust = new Float32Array(c), u = new Float32Array(c), rain = new Float32Array(c).fill(1), extra = new Float32Array(c), sea = new Uint8Array(c);
    for (let i = 0; i < c; i++) {
      const x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2]; sample(x, y, z, o);
      let above = o.crust - cut;
      if (above < 0.05) above = Math.max(above, Math.min(0.05, o.arc * 0.42 - 0.16), Math.min(0.05, o.volcano * 0.5 - 0.12));
      crust[i] = above; sea[i] = above < 0 ? 1 : 0;
      // rock near thirty kilometres varies in strength
      const grain = Math.exp(0.55 * B.noise(x * 17, y * 17, z * 17) + 0.32 * A.noise(x * 46, y * 46, z * 46));
      // coastal plains: passive margins stay low
      const inland = smooth(0, 0.16, above);
      u[i] = o.steep * grain * (0.25 + 0.75 * Math.max(inland, o.young));
      extra[i] = o.hard;
      for (const m of alone) { const q = Math.sqrt(Math.max(0, 2 - 2 * (x * m.x + y * m.y + z * m.z))) / m.r * (1 + 0.30 * A.noise(x * R / 26000, y * R / 26000, z * R / 26000)); if (q < 1) { u[i] += m.high * (1 - smooth(0.25, 1, q)); extra[i] = Math.max(extra[i], 0.8 * (1 - q)); } }
    }
    return { crust, u, rain, extra, sea };
  }
  return { sample, fieldsAt, cut, plates, alone };
}
