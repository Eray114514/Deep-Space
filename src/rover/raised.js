// What a wheel throws up at a place: the soil there, the snow on it, or some of both, by
// the rule the ground is drawn with (webgpu/world/materials/terrain-wgsl.js), so that
// where red sand shows between two drifts it is red sand that flies.
import { Color, Vector3 } from 'three';
import { looseGround } from '../landing-wash.js';
import { smoothstep } from '../noise.js';
import { snowThere } from '../rock-paint.js';
import { COVER_WAVES } from '../terrain-detail-frame.js';

const SNOW = new Color(.78, .87, .99);     // in the air it has the sun through it from all sides: this much bluer it is as white there as where it lay
const _dir = new Vector3(), _c = new Color();

// meadowNoise and meadowHash of ground-cover-wgsl.js, at one place
function hash(key) {
  let h = Math.imul(key ^ (key >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h >>> 8) / 16777216 - .5;
}
const lerp = (a, b, t) => a + (b - a) * t;
function noise(x, y, z, nx, ny = nx, nz = nx) {
  x = (x - Math.floor(x)) * nx; y = (y - Math.floor(y)) * ny; z = (z - Math.floor(z)) * nz;
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), ease = (t) => t * t * (3 - 2 * t), u = ease(x - i), v = ease(y - j), w = ease(z - k);
  const at = (a, b, c) => hash((i + a) % nx + 256 * ((j + b) % ny) + 65536 * ((k + c) % nz));
  const row = (b, c) => lerp(at(0, b, c), at(1, b, c), u);
  return lerp(lerp(row(0, 0), row(1, 0), v), lerp(row(0, 1), row(1, 1), v), w);
}
/** How the drifts lie at a planet-local place, metres: snowDrifts of the terrain. */
export function driftsAt({ x, y, z }) {
  const [a, b, c, d] = COVER_WAVES.map(([p, q, r]) => (x * p + y * q + z * r) / (2 * Math.PI) / 64);
  return 1.1 * noise(a, b, c, 8, 8, 4) + .8 * noise(b, c, a, 16) + .42 * noise(c, d, b, 32) + .2 * noise(d, a, c, 128, 128, 64);
}

/** What lies about a place: `soil` of a `kind`, and `cover`, from 0 to 1, of snow over it. Good for some metres round. */
export function raisedAt(planet, local, out) {
  const dir = _dir.copy(local).normalize(), h = planet.height(dir, planet.fullMaxFreq), ice = planet.bare?.spec?.form === 'ice';
  out.kind = looseGround(planet, dir, out.soil); out.white = SNOW; out.cover = 0;
  if (ice) {
    // the ground is the snow: as clean as it is there, and paler for being fine
    planet.colorAt(dir, h, 0, planet.fullMaxFreq, _c);
    out.soil.setRGB(Math.sqrt(_c.r), Math.sqrt(_c.g), Math.sqrt(_c.b)); if (out.kind !== 'regolith') out.kind = 'snow';
    return out;
  }
  const lies = planet.bare || out.kind === 'water' ? 0 : planet.snowWeightAt?.(dir, h) ?? 0;
  if (lies > .02) out.cover = planet.landform ? snowThere(planet, dir) : lies;
  if (out.kind === 'snow') {
    // (of what is under it nothing has been said)
    if (out.cover < .97) { planet.colorAt(dir, h, 0, planet.fullMaxFreq, out.soil); const l = .2126 * out.soil.r + .7152 * out.soil.g + .0722 * out.soil.b; for (const k of ['r', 'g', 'b']) out.soil[k] = lerp(out.soil[k], l, .22) * 1.12; out.kind = l > .16 ? 'sand' : 'soil'; }
    else out.soil.copy(SNOW);
  }
  return out;
}
/** How much of what lies at the very place is snow, 0 to 1. */
export function snowShare(about, local) {
  const { cover } = about; if (cover <= .01 || cover >= .99) return cover < .5 ? 0 : 1;
  return smoothstep(-.35, .30, 1.7 * (cover - .5) + driftsAt(local));   // (wider than the drift itself: its edge is in crumbs)
}
