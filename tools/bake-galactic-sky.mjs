// node tools/bake-galactic-sky.mjs
// Radiance seen from the home spur, in *world* longitude, south to north.
// Only the unresolved light is baked. Navigable stars and the foreground
// star field still move / streak in the game. No photographic source.
import { stellarDisc } from '../src/galactic-light.js';
import { mkdir } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads';
import { flightCatalog, GalaxyCatalog, HOME_SYSTEM_ID } from '../src/galaxy-layout.js';
import { getGalaxyConfig } from '../src/world-config.js';
import { Simplex, smoothstep } from '../src/noise.js';
import { makeRng } from '../src/rng.js';

// A neutral column lights the reusable dust plate. Its final brightness
// and colour come from each observer's view of the disc and bulge.
const neutral = workerData?.neutral;
const seed = getGalaxyConfig().seed;
const catalog = flightCatalog(new GalaxyCatalog(seed));
const [hx, hy, hz] = catalog.getSystem(HOME_SYSTEM_ID).positionCells;
const centre = Math.atan2(-hz, -hx);
const tau = 2 * Math.PI;
const deg = Math.PI / 180;

const bell = x => Math.exp(-x * x);

// Integrate stellar populations along each line of sight. Keep the young
// (thin), old (thick), relatively local and nuclear contributions separate
// so that dust at different distances can obscure different light sources.
function column(disc, lon) {
  const dx = Math.cos(lon), dz = Math.sin(lon), samples = [];
  for (let t = 0.3; t < 84; t += 0.6) {
    const x = hx + t * dx, z = hz + t * dz, r = Math.hypot(x, z);
    if (r > 56) break;
    const arm = Math.sqrt(disc(x, z));
    const radial = Math.exp(-r / 23) * (1 - smoothstep(44, 56, r));
    const along = x * Math.cos(.42) + z * Math.sin(.42);
    const across = z * Math.cos(.42) - x * Math.sin(.42);
    const bar = bell(along / 13) * bell(across / 3.8);
    samples.push({
      t, thick: .00024 * radial, thin: .00038 * arm * Math.exp(-r / 45),
      core: .0038 * bell(r / 5.65) + .00155 * bar, local: 1 - smoothstep(3, 10, t),
    });
  }
  return lat => {
    let old = 0, young = 0, near = 0, bulge = 0;
    const slope = Math.tan(lat);
    for (const s of samples) {
      const y = hy + slope * s.t;
      const disk = s.thick * bell(y / 3.6);
      const arm = s.thin * bell(y / 1.22);
      old += disk * (1 - s.local);
      young += arm * (1 - s.local);
      near += (disk + arm) * s.local;
      bulge += s.core * bell(y / 3.05);
    }
    return [old, young, near, bulge];
  };
}

const simplex = new Simplex(makeRng(seed + ':home:clouds'));
// Cylindrical coordinates keep all octaves continuous across the meridian.
function field(lon, lat, freq, layer, octaves = 7, persistence = .64) {
  let x = Math.cos(lon) * freq, z = Math.sin(lon) * freq, y = lat * freq;
  let sum = 0, k = 1;
  for (let i = 0; i < octaves; i++) {
    sum += k * simplex.noise(x + layer, y + 31.7, z - layer);
    x *= 2.03; z *= 2.03; y *= 2.03;
    k *= persistence;
  }
  return sum;
}

// A handful of emission regions, in degrees from the centre of the Galaxy.
const regions = [
  [-113, 1, 5, 3, .011], [-72, 4, 4, 3.2, .014], [-34, -1.6, 2.8, 1.6, .018],
  [-15, 2, 1.2, 1.8, .025], [7, -3, 2, 1.5, .012], [24, 2, 3.2, 2.4, .024],
  [42, -4, 1.6, 1.2, .021], [68, -.3, 4, 2, .014], [146, -7, 3, 4, .01],
];

// Widths in degrees. A few faint extended sources well off the plane
// give the observer a different scale reference away from the core.
const islands = [
  [-58, 18, 1.65, .34, -.52], [82, -16, .83, .67, .42], [173, 21, .71, .3, -.35],
  [134, -19, 1.03, .4, .94], [-139, -23, .6, .24, -.77],
];
const wrapped = x => x - Math.round(x / 360) * 360;

function galaxy(l, b, rand) {
  for (const [x, y, w, h, tilt] of islands) {
    const dx = wrapped(l / deg - x);
    if (Math.abs(dx) > 2 * w) continue;
    const dy = b / deg - y;
    const u = (dx * Math.cos(tilt) + dy * Math.sin(tilt)) / w;
    const v = (dy * Math.cos(tilt) - dx * Math.sin(tilt)) / h;
    const r = Math.hypot(u, v);
    if (r > 2) continue;
    const phase = Math.atan2(v, u) * 2 - 7 * Math.log(.2 + r);
    const arms = (.65 + .35 * Math.cos(phase)) * (.6 + .8 * rand());
    const core = .175 * Math.exp(-12 * Math.hypot(u, v * .6));
    const disc = .033 * arms * bell(r / .82);
    return [core * 1.2 + disc * .77, core + disc, core * .78 + disc * 1.38];
  }
}

function radiance(l, b, [old, young, near, bulge], rand) {
  // Distort the two dust sheets independently. Fast octaves give ragged,
  // almost opaque edges and small gaps through to the distant star clouds.
  const du = field(l, b, 4, 5, 6) * .026;
  const dv = field(l, b, 5, 31, 6) * .019;
  const u = l + du, v = b + dv;
  const clouds = field(u, v, 7, 8, 8, .72);
  const knots = field(u, v, 18, 61);
  const warp = .037 * Math.sin(4 * l - .5) + .017 * Math.cos(9 * l + .2);
  const ridge = v - warp + .023 * field(u, v, 3, 42, 6);
  const branch = v * .75 + b * .25 + .042 * Math.sin(5 * u + .5) - .02;
  const dense = field(u, v * 1.25, 4.7, 27, 9, .71);
  const veil = field(l - du, b + dv, 8, 47, 8, .69);
  const back = 1.7 * bell(ridge / .031) * Math.exp(1.55 * dense)
    + .46 * bell(ridge / .082) * Math.exp(1.35 * dense + .48 * knots);
  const stream = field(l, (b + .43 * dv - .5 * warp) * 4.7, 5, 95, 6, .68);
  const front = (1.2 * bell(branch / .022) + .31 * bell(branch / .115))
    * Math.exp(1.42 * veil + .45 * clouds + .6 * stream);
  const transmission = Math.exp(-front * .88);
  const tint = Math.exp(-back * .88);
  const knot = Math.exp(.34 * knots + .5 * clouds);
  const warm = bulge * (.62 + .5 * knot) + old * (.63 + .37 * knot);
  const blue = young * (.55 + .92 * knot);
  const local = near * (.32 + .75 * Math.exp(.64 * clouds - .3 * veil));
  let emission = 0;
  for (const [x, y, w, h, light] of regions) {
    const a = wrapped(u / deg - x) / w;
    if (Math.abs(a) < 3) emission += light * bell(a) * bell((v / deg - y) / h);
  }
  emission *= Math.exp(1.25 * knots + .38 * clouds);
  // Selective extinction warms light seen through a thin fringe of dust.
  // Leave starlight in front of both screens, even over opaque cores.
  const behind = tint * transmission;
  const red = behind ** .78, cyan = behind ** 1.24;
  const r = (warm * 1.3 + blue * .74) * red + (local * .8 + emission) * transmission + .14 * local;
  const g = (warm * 1.08 + blue * 1.08) * behind + (local + emission * .27) * transmission + .17 * local;
  const z = (warm * .89 + blue * 1.54) * cyan + (local * 1.39 + emission * .42) * transmission + .23 * local;
  // Sub-resolution stars: a continuous grain plus a sparse bright tail.
  // Generated in celestial coordinates, never as screen-space noise.
  const grain = .8 + .31 * rand() + 2.7 * rand() ** 36;
  const sparks = rand() ** 115 * Math.min(.09, g * 3);
  const edge = neutral ? 1 : 1 - smoothstep(.35, .58, Math.abs(b));
  const color = [(r * grain + sparks * .86) * edge, (g * grain + sparks) * edge, (z * grain + sparks * 1.22) * edge];
  if (!neutral && Math.abs(b) > .21) {
    const distant = galaxy(l, b, rand);
    if (distant) for (let i = 0; i < 3; i++) color[i] += distant[i];
  }
  return color;
}

// The high-latitude cap has no privileged lane or longitude. Sample a
// plane of the same volume at fixed angular scale in both axes.
function cap(x, y, rand) {
  const u = x + .039 * field(x, y, 4, 17, 6);
  const v = y + .048 * field(x, y, 4, 91, 6);
  const clouds = field(u, v, 5, 23, 9, .72);
  const filaments = field(u, v, 12, 86, 7, .69);
  const dust = .42 * Math.exp(1.7 * field(u, v, 6, 51, 9, .74) + .62 * filaments);
  const light = (.42 + .61 * Math.exp(.74 * clouds + .42 * filaments))
    * (.82 + .25 * rand() + 2.7 * rand() ** 36);
  const red = .75 * bell((clouds - 1.3) / .55) * Math.max(0, filaments);
  const star = rand() ** 100 * 2.7;
  return [.011 * ((light + red) * Math.exp(-.65 * dust) + .13 + star),
    .0125 * (light * Math.exp(-dust) + .12 + star),
    .014 * ((light + red * .24) * Math.exp(-1.32 * dust) + .115 + star)];
}

function paint({ pixels, start, end, width, height, polar }) {
  const disc = neutral ? null : stellarDisc(catalog);
  const rgb = new Uint8Array(pixels);
  for (let x = start; x < end; x++) {
    const lon = ((x + .5) / width - .5) * tau;
    const rand = makeRng(seed + ':home:grain:' + x);
    const sample = neutral ? () => [.002, .004, .0006, .003] : column(disc, lon);
    const step = 8;
    let low = sample(-height * .5 * tau / width), high;
    for (let y = 0; y < height; y++) {
      if (y % step === 0) {
        if (high) low = high;
        high = sample((y + step - height * .5) * tau / width);
      }
      const fraction = (y % step + .5) / step;
      const lat = (y + .5 - height * .5) * tau / width;
      const light = low.map((v, i) => v + (high[i] - v) * fraction);
      const color = polar ? cap(lon * .6, lat * .6, rand) : radiance(lon - centre, lat, light, rand);
      const offset = (y * width + x) * 3;
      for (let i = 0; i < 3; i++) rgb[offset + i] = Math.round(255 * Math.sqrt(Math.min(1, color[i] * 4)));
    }
  }
}

async function bake(name) {
  const { default: sharp } = await import('sharp');
  const polar = name === 'cap';
  const width = polar ? 2048 : 8192, height = polar ? 2048 : 1536;
  const pixels = new SharedArrayBuffer(width * height * 3);
  const threads = Math.min(8, availableParallelism());
  const cut = i => Math.floor(width * i / threads);
  await Promise.all(Array.from({ length: threads }, (_, i) => new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), {
      workerData: { neutral: name !== 'home', polar, width, height, pixels, start: cut(i), end: cut(i + 1) },
    });
    worker.on('message', resolve);
    worker.on('error', reject);
  })));
  await mkdir('assets/sky', { recursive: true });
  const image = sharp(Buffer.from(pixels), { raw: { width, height, channels: 3 } });
  console.log(await image.webp({ quality: 95 }).toFile(`assets/sky/${name}.webp`));
}

if (isMainThread) {
  await bake('home');
  await bake('dust');
  await bake('cap');
} else {
  paint(workerData);
  parentPort.postMessage(true);
}
