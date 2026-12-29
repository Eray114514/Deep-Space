// Distances in metres to a population of growing thermals. The condensation
// level clips the bottom in the shader. The uncut roots extend below z=0 so
// that the undersides of adjacent towers can merge. Horizontal wrap only.
import * as THREE from 'three';
import { releaseAfterUpload } from '../../../release-pixels.js';
import { makeRng } from '../../../rng.js';

const height = 8192;
const band = 1200;
const TAU = 2 * Math.PI;

export function makeThermalForms(seed = null) {
  const single = seed !== null;
  const rand = makeRng('cloud:thermal:v1:' + (seed ?? 'field'));
  const span = single ? 14336 : 40960;
  const n = single ? 160 : 320;
  const layers = 64;
  const xy = span / n;
  const dz = height / layers;
  const data = new Uint8Array(n * n * layers);

  // Scatter a narrow band around each lobe. Blending distances with a
  // smooth union leaves concave saddles where the updrafts meet.
  function lobe(x, y, z, a, b, c) {
    const radius = Math.min(a, b, c);
    const scale = 127.5 * radius / band;
    const knee = 0.21 * scale;
    const reach = 1 + 128 / scale;
    const r2 = reach * reach;
    const cx = x / xy - 0.5;
    const y0 = Math.floor((y - b * reach) / xy);
    const y1 = Math.ceil((y + b * reach) / xy);
    const z0 = Math.max(0, Math.floor((z - c * reach) / dz));
    const z1 = Math.min(layers, Math.ceil((z + c * reach) / dz));
    for (let k = z0; k < z1; k++) {
      const w = ((k + 0.5) * dz - z) / c;
      for (let j = y0; j < y1; j++) {
        const v = ((j + 0.5) * xy - y) / b;
        const vv = w * w + v * v;
        if (vv > r2) continue;
        const row = (k * n + (j + n) % n) * n;
        const dx = a * Math.sqrt(r2 - vv) / xy;
        const x0 = Math.ceil(cx - dx);
        const x1 = Math.floor(cx + dx);
        let col = (x0 % n + n) % n;
        for (let i = x0; i <= x1; i++) {
          const at = row + col++;
          if (col === n) col = 0;
          const old = data[at];
          if (old === 255) continue;
          const u = ((i + 0.5) * xy - x) / a;
          const d = 127.5 + scale * (1 - Math.sqrt(vv + u * u));
          if (d < old - knee) continue;
          const join = Math.max(0, knee - Math.abs(old - d));
          data[at] = Math.min(255, Math.round(Math.max(d, old) + join * join / (4 * knee)));
        }
      }
    }
  }

  // A younger plume grows on the flank of its parent. A common direction
  // of shear displaces the heads but leaves the feeder underneath intact.
  function plume(x, y, top, radius, shear, age) {
    const lean = (rand() - 0.5) * 0.38;
    const bx = x + top * shear;
    const by = y + top * lean;
    const maturity = Math.min(1, Math.max(0, top / radius - 1.65) * 0.59);
    const bulb = Math.min(radius * (0.82 + 0.45 * rand()) * (1 + 0.068 * maturity), top * 0.65);
    const neck = radius * (0.54 + 0.31 * rand() + maturity * 0.067);
    const twist = (rand() - 0.5) * radius * 0.67;
    lobe(x, y, top * 0.18, radius * 1.25, radius * 1.1, top * 0.39);
    lobe((x + bx) * 0.5 + twist, (y + by) * 0.5, top * 0.49, neck, neck * 1.13, top * 0.33);
    const broad = radius * (1 + 0.071 * maturity);
    lobe(bx, by, top - bulb, broad, broad * (0.76 + 0.43 * rand()), bulb);
    const count = 4 + Math.floor(6 * age);
    const angle = rand() * TAU;
    for (let i = 0; i < count; i++) {
      const az = angle + i * 2.4 + (rand() - 0.5);
      const rise = 0.98 - 1.72 * rand();
      const f = Math.sqrt(1 - rise * rise) * (0.72 + 0.43 * rand());
      const size = broad * (0.26 + 0.35 * rand());
      const cx = bx + broad * Math.cos(az) * f;
      const cy = by + broad * Math.sin(az) * f;
      const cz = top - bulb + rise * bulb;
      lobe(cx, cy, cz, size, size * (0.74 + 0.55 * rand()), size * (0.84 + 0.54 * rand()));
    }
  }

  function cluster(x, y, top, radius) {
    const az = rand() * TAU;
    const shear = rand() * 0.28 - 0.11;
    // Moist air spreads under the inversion. Only a few cores break through.
    lobe(x, y, 0.12 * top, radius * 2.05, radius * 1.68, Math.min(780, top * 0.24));
    plume(x, y, top, radius * 0.85, shear, 1);
    const branches = 5 + Math.floor(4 * rand());
    for (let i = 0; i < branches; i++) {
      const angle = az + 2.4 * i + (rand() - 0.5) * 1.35;
      const reach = radius * (0.72 + 1.88 * Math.sqrt((i + 1) / branches));
      const growth = (0.6 + 0.40 * rand()) * (1.0 - 0.83 * i / branches);
      const r = radius * (0.36 + growth * 0.42 + 0.24 * rand());
      const dx = Math.cos(angle) * reach;
      const dy = Math.sin(angle) * reach;
      plume(x + dx, y + dy, top * growth, r, shear, growth);
    }
  }

  // The small clouds of a fair day, a few hundred metres across. The sizes are
  // those left when the shader has taken off what broken cover costs. A young one
  // is a steep head, an old one broad and low.
  function puff(x, y) {
    const lost = 250, floor = 640;
    const size = 250 + 520 * rand() ** 1.8;
    const age = rand();
    const depth = size * (0.55 + 1.25 * (1 - age) * rand() ** 0.5);
    lobe(x, y, floor, size * (0.95 + 0.5 * age) + lost, size * (0.62 + 0.3 * rand()) + lost, 0.42 * depth + lost);
    const heads = 2 + Math.floor(3.5 * rand() + 1.5 * (1 - age));
    const angle = rand() * TAU;
    for (let i = 0; i < heads; i++) {
      const az = angle + 2.4 * i + (rand() - 0.5);
      const away = size * 0.72 * Math.sqrt((i + 0.35) / heads);
      const r = size * (0.24 + 0.3 * rand()) * (1 - 0.3 * i / heads);
      const top = depth * (1 - 0.7 * (i / heads) ** 0.8) * (0.8 + 0.3 * rand());
      lobe(x + away * Math.cos(az), y + 0.8 * away * Math.sin(az), floor + Math.max(0, top - r),
        r + lost, r * (0.8 + 0.4 * rand()) + lost, r * (0.9 + 0.4 * rand()) + lost);
    }
  }

  // They stand in rows along the wind, bunched and with gaps.
  function street(y) {
    const phase = TAU * rand(), bend = 350 + 750 * rand(), turns = 1 + Math.floor(2 * rand());
    for (let x = 3000 * rand(); x < span;) {
      puff(x, y + bend * Math.sin(phase + TAU * turns * x / span) + 1100 * (rand() - 0.5));
      x += 900 + 1500 * rand() + (rand() < 0.22 ? 5200 * rand() : 0);
    }
  }

  if (single) {
    cluster(span / 2, span / 2, 4220, 1230);
  } else {
    for (let i = 0; i < 39; i++) {
      const lift = rand() ** 1.65;
      cluster(span * rand(), span * rand(), 1250 + 5070 * lift, 855 + 670 * rand() + 525 * lift);
    }
    for (let i = 0; i < 9; i++) street((i + 0.5 + 0.5 * (rand() - 0.5)) * span / 9);
  }
  return { data, n, layers, span, height, band };
}

// Horizontal circulations in the boundary layer. The two nearest
// centres determine the breadth of an updraft and the narrow return flow
// between adjacent cells. Weights allow larger elements to displace their
// neighbours. The sample lattice wraps independently on both axes.
function overturning(n) {
  const rand = makeRng('cloud:mixed-layer:01');
  const sites = 24;
  const period = n / sites;
  const a = new Float32Array(n * n).fill(100);
  const b = new Float32Array(n * n).fill(100);
  for (let k = 0; k < sites * sites; k++) {
    const cx = (k % sites + rand()) * period;
    const cy = (Math.floor(k / sites) + rand()) * period;
    const strength = 0.26 * (rand() - 0.5);
    const reach = 2.45 * period;
    for (let y = Math.floor(cy - reach); y <= cy + reach; y++) {
      const row = (y + n) % n * n;
      const dy = (y - cy) / period;
      for (let x = Math.floor(cx - reach); x <= cx + reach; x++) {
        const dx = (x - cx) / period;
        const d = dx * dx + dy * dy - strength;
        const i = row + (x + n) % n;
        if (d >= b[i]) continue;
        b[i] = Math.max(a[i], d);
        a[i] = Math.min(a[i], d);
      }
    }
  }
  const data = new Uint8Array(2 * a.length);
  for (let i = 0; i < a.length; i++) {
    data[i * 2] = Math.min(255, Math.round((b[i] - a[i]) * 237));
    data[i * 2 + 1] = Math.round(255 * Math.max(0, Math.min(1, 0.85 - a[i])));
  }
  return data;
}

// A tile of cirrus uncinus. A small group of generating cells sheds
// crystals into the same turning wind. Rasterize the horizontal cross
// section of each fall streak at successive heights, with a bright tip,
// a curved shaft and a thinning, splayed tail. The second channel of
// the updraft volume holds ice, with its own horizontal and vertical scale.
function addIce(warm, n, layers) {
  const rand = makeRng('cloud:fallstreak:v1');
  const data = new Uint8Array(2 * n * n * (layers + 16));
  const cells = overturning(n);
  for (let z = layers; z < layers + 16; z++) data.set(cells, z * cells.length);
  for (let i = 0; i < warm.length; i++) data[2 * i] = warm[i];

  function section(k, x, y, a, b, slope, opacity) {
    for (let i = Math.floor(x - a); i <= x + a; i++) {
      const along = (i - x) / a;
      const h = 1 - along * along;
      if (h <= 0) continue;
      const center = y + slope * (i - x);
      const width = Math.sqrt(h) * b;
      const col = (i % n + n) % n;
      for (let j = Math.ceil(center - width); j <= center + width; j++) {
        const across = (j - center) / b;
        const radius = h - across * across;
        const at = 2 * ((k * n + (j % n + n) % n) * n + col) + 1;
        data[at] += Math.round((255 - data[at]) * Math.min(1, opacity) * radius * radius);
      }
    }
  }

  for (let i = 0; i < 106; i++) {
    const x = n * rand(), y = n * rand();
    const top = 0.53 + rand() * 0.32;
    const run = (0.067 + 0.252 * rand()) * n;
    const bend = 0.88 * (rand() - 0.5);
    const heading = 0.78 * (rand() - 0.5) - 0.63 * bend;
    const descent = top * (0.34 + 0.55 * rand());
    const strength = 0.16 + 0.53 * rand();
    const width = n * (0.006 + 0.024 * rand());
    const count = 4 + Math.floor(9 * rand());
    for (let j = 0; j < count; j++) {
      const offset = rand() - 0.5;
      const x0 = x + (rand() - 0.5) * 2.8 * width;
      const y0 = y + width * offset;
      const h = top + 0.095 * (rand() - 0.5);
      const reach = run * (0.48 + 0.71 * rand());
      const drop = descent * (0.60 + 0.60 * rand());
      const phase = TAU * rand();
      const incline = heading + 0.36 * offset + 0.09 * (rand() - 0.5);
      const a = 1.4 + width * (0.35 + 1.30 * rand());
      const b = 0.85 + width * (0.09 + 0.48 * rand());
      const weight = strength * (0.67 + 0.59 * rand());
      for (let k = 1; k < layers - 1; k++) {
        const age = (h - (k + 0.5) / layers) / drop;
        if (age < -0.21 || age > 1) continue;
        const u = Math.max(0, age);
        const t = u * (0.28 + 0.72 * u);
        const arc = t * (incline + bend * t);
        const sway = 0.63 * Math.sin(phase + 7 * age) + 0.18 * Math.sin(2 * phase + 21 * age);
        const fade = Math.min(1, 1 + age / 0.21) * (1 - u * u);
        const head = Math.max(0, 1 - 4.2 * Math.abs(age));
        section(k, x0 + reach * t, y0 + reach * arc + sway,
          a * (0.89 + 0.62 * head + 1.5 * u), b * (1.01 + 0.78 * head - 0.43 * u),
          incline + (2 * t) * bend, weight * fade * (0.72 + 0.44 * head));
      }
    }
  }
  return data;
}

let shared;

export function thermalTexture(seed = null) {
  if (seed === null && shared) return shared;
  const shape = makeThermalForms(seed);
  const data = seed === null ? addIce(shape.data, shape.n, shape.layers) : shape.data;
  const texture = new THREE.Data3DTexture(data, shape.n, shape.n, seed === null ? shape.layers + 16 : shape.layers);
  texture.name = 'cloud.thermal-forms';
  texture.format = seed === null ? THREE.RGFormat : THREE.RedFormat;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.wrapR = THREE.ClampToEdgeWrapping;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  if (seed === null) {
    shared = texture;
    releaseAfterUpload(texture, () => { if (shared === texture) shared = null; });
  }
  return texture;
}
