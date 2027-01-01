// The colours of a stone's bedrock and of the soil it lies in, from nothing but
// numbers: the workers that place stones colour them as well (rock-stream.js,
// rock-horizon.js). rock-cover.js asks here for the same colours on the render
// thread, where the planet has all of its palette.
import { Color, Vector3 } from '../vendor/three.core.js';
import { landColourAt, landPalette } from './landform/palette.js';
import { smoothstep } from './noise.js';
import { packSoil } from './rock-lanes.js';

export const luma = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
const plain = (c) => c ? { r: c.r, g: c.g, b: c.b } : null;
const _bed = new Color(), _soil = new Color(), _mean = new Color();

/** What a thread needs of the palette; null for a world whose ground it cannot colour. */
export function paintSnapshot(planet, scans = null) {
  if (!planet.pal || !(planet.landform || planet.bare)) return null;
  const { ice, rock, mineral, water } = planet.pal;
  return { land: planet.landform ? landPalette(planet.pal) : null, mineral: mineral ? [...mineral] : null,
    ice: plain(ice), rock: plain(rock), water: plain(water), scans };
}

/** Give a terrain field made from a snapshot the palette of its world. */
export function applyPaint(field, paint) {
  Object.assign(field.pal, { ice: paint.ice, rock: paint.rock, water: paint.water, mineral: paint.mineral });
  if (paint.land) field._land = paint.land;
  field.scans = paint.scans;
  return field;
}

// Planet.colorAt, for the two kinds of ground stones lie on. (A stone in the
// shallows is of the land's rock, not of the colour of the sea.)
function groundAt(field, up, height, slope, out) {
  if (field.landform) return landColourAt(field, up, Math.max(height, field.seaLevel), slope, out);
  if (field.bare) {
    const { sheds } = field.bare, soil = field.soilAt(up, sheds ? 1500 : 60), { pal } = field;
    field.bare.colour(soil, out);
    // what broke from a bed or a flow has its colour, a shade deeper than the dust on it
    if (sheds) return out.multiplyScalar(1 - 0.16 * smoothstep(pal.slopeLo, pal.slopeHi, slope));
    return out.lerp(field.bare.spec.form === 'ice' && soil.rock < 0.3 ? pal.ice : pal.rock, smoothstep(pal.slopeLo, pal.slopeHi, slope));
  }
  field.colorAt(up, height, slope, 60, out);
  return out;
}

/**
 * The colour of the ground a cell of stones lies on, as the terrain draws it
 * up close: where the ground has a scan, the scan's own `mean` at the
 * palette's brightness (terrain-wgsl.js `truth`), elsewhere the palette.
 */
export function soilColour(field, up, height, mean, out, snowy = false) {
  if (snowy) out.fromArray((field._land ??= landPalette(field.pal))[9]); else groundAt(field, up, height, 0, out);
  if (mean) {
    _mean.fromArray(mean);
    out.copy(_mean).multiplyScalar(Math.min(1.5, Math.max(0.6, luma(out) / Math.max(0.02, luma(_mean)))));
  }
  return out;
}

const _at = new Vector3(), _e = new Vector3(), _n = new Vector3();
/**
 * How much of the ground is under snow, in country that is called that: all above
 * the snow line is, and where it is steep there is none. This is landCover's rule
 * (webgpu/world/materials/land-cover-wgsl.js) as it is near by.
 */
export function snowThere(field, up) {
  if (!field.landform) return 1;
  const { R, pal } = field, x = up.x * R, y = up.y * R, z = up.z * R, f = (p, q, r, scale, off) => field.fieldAt(p * scale + off, q * scale + off, r * scale + off);
  _e.set(up.z, 0, -up.x).normalize(); _n.crossVectors(up, _e);
  const h = (u, v) => field.height(_at.copy(up).addScaledVector(_e, u / R).addScaledVector(_n, v / R).normalize()), gu = (h(3, 0) - h(-3, 0)) / 6, gv = (h(0, 3) - h(0, -3)) / 6, tilt = Math.hypot(gu, gv);
  const a = f(x, y, z, 0.00041, 5.3), b = f(y, z, x, 0.0027, a * 1.6), c = f(z, x, y, 0.017, b * 1.3), d = f(x, y, z, 0.094, c * 1.1), hollow = 0.3 * Math.max(-0.8, Math.min(1.2, field.groundAt(up).crease));
  const lat = field.beltAt(up), line = field.snowLineAt(lat), high = h(0, 0) - (field.hasLiquid ? field.seaLevel : -0.85 * field.contAmp), shade = -Math.sign(up.y) * gv * _n.y / Math.hypot(1, tilt);
  const lying = (high - line) / (0.1 * field.hAmp) + 0.75 * shade - 2 * hollow + 1.1 * ((b - 0.5) * 0.55 + (c - 0.5) * 0.6 + (d - 0.5) * 0.45);
  return Math.max(smoothstep(-0.35, 0.55, lying), smoothstep(pal.capLat - 0.02, pal.capLat + 0.05, lat + 0.09 * (f(up.x, up.y, up.z, 9, 0) - 0.5) + 0.1 * high / line))
    * (1 - 0.96 * smoothstep(0.80, 1.34, tilt + hollow + 0.5 * (d - 0.5) + 0.4 * (c - 0.5) + 0.3 * (b - 0.5)));
}

function soilOf(field, biome, up, height, meanOf) {
  const high = biome === 'snow' && field.landform, snowy = high && snowThere(field, up) > 0.5;
  return packSoil(soilColour(field, up, height, meanOf(high && !snowy ? 'rock' : biome), _soil, snowy));
}

/** The colour of the bedrock there, as the terrain draws it on a hillside too steep for soil. */
export const bedColour = (field, up, height, out) => groundAt(field, up, height, 0.6, out);

// What a stone broke from. (A cliff of ice is ice, but what lies on that was rock once.)
const brokenFrom = (field, up, height, out) => { const { r, g, b } = field.pal.rock; return field.bare?.spec.form === 'ice' ? out.setRGB(r, g, b) : bedColour(field, up, height, out); };

/** The worlds on which no plant grows, and no lichen: their stones have nothing green or yellow of the scan left. */
export const LIFELESS = new Set(['barren', 'ice', 'lava', 'desert', 'toxic']);

export const BLEACHED = 0.17;   // stone that has lain in the sun is no darker than this
export const WASHED = 0.25;     // and small stones the rain keeps clean, paler still
const CHARRED = 0.028;          // clinker is as black as the flow it lies on
// What brings a scan to the colour of the local bedrock, bleached where that
// is dark. Each keeps a little of its own: no two stones of one hillside are
// quite alike.
export function stoneTint({ role, wood, flat, mean }, rock, out, bleached = BLEACHED, lifeless = false) {
  if (role === 'snow') return out.setRGB(1, 1, 1);
  const have = luma(mean), burnt = bleached === CHARRED, bed = Math.max(burnt ? 0.012 : 0.05, luma(rock)), want = Math.max(bed, Math.min(bed * 1.7, bleached)), keep = burnt ? 0 : flat || lifeless ? 0.1 : 0.26;
  // rotting wood is dark in a scan and darker in a wood's shade: a little of the way up
  if (wood) return out.setScalar(1 + (Math.min(1.9, Math.max(1, 0.1 / have)) - 1) * 0.6);
  const level = Math.min(lifeless ? 12 : 5, Math.max(burnt ? 0.05 : 0.35, want / have)) ** (1 - keep * 0.6);
  const hue = (k) => Math.min(2.2, Math.max(0.45, (0.7 * rock[k] / bed + 0.3) / (mean[k] / have))) ** (lifeless ? 1 : 1 - keep);
  return out.setRGB(hue('r'), hue('g'), hue('b')).multiplyScalar(level);
}

/**
 * Colour the stones of one cell: `tint` for the scan of each and the packed
 * colour of the soil it lies in. The stones of a small cell share the ground
 * at its middle, those of a large one each have their own, so that a stone has
 * one colour whoever asks and whichever others of its cell they asked for.
 */
export function paintCell(field, rocks, meanOf) {
  const { middle, biome } = rocks;
  let soil = 0;
  if (middle) {
    soil = soilOf(field, biome, middle.up, middle.height, meanOf);
    brokenFrom(field, middle.up, middle.height, _bed);
  }
  for (const rock of rocks) {
    if (!middle) {
      const height = rock.ground - field.R;
      soil = soilOf(field, biome, rock.up, height, meanOf);
      brokenFrom(field, rock.up, height, _bed);
    }
    rock.soil = soil;
    stoneTint(rock.asset, _bed, rock.tint ??= new Color(), field.bare?.spec.form === 'lava' ? CHARRED : BLEACHED, LIFELESS.has(field.type));
  }
  return rocks;
}
