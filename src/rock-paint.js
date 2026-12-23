// The colours of a stone's bedrock and of the soil it lies in, from nothing but
// numbers: the workers that place stones colour them as well (rock-stream.js,
// rock-horizon.js). rock-cover.js asks here for the same colours on the render
// thread, where the planet has all of its palette.
import { Color } from '../vendor/three.core.js';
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
    const soil = field.soilAt(up, 60), { pal } = field;
    field.bare.colour(soil, out);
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
export function soilColour(field, up, height, mean, out) {
  groundAt(field, up, height, 0, out);
  if (mean) {
    _mean.fromArray(mean);
    out.copy(_mean).multiplyScalar(Math.min(1.5, Math.max(0.6, luma(out) / Math.max(0.02, luma(_mean)))));
  }
  return out;
}

/** The colour of the bedrock there, as the terrain draws it on a hillside too steep for soil. */
export const bedColour = (field, up, height, out) => groundAt(field, up, height, 0.6, out);

export const BLEACHED = 0.17;   // stone that has lain in the sun is no darker than this
export const WASHED = 0.25;     // and small stones the rain keeps clean, paler still
// What brings a scan to the colour of the local bedrock, bleached where that
// is dark. Each keeps a little of its own: no two stones of one hillside are
// quite alike.
export function stoneTint({ role, wood, flat, mean }, rock, out, bleached = BLEACHED) {
  if (role === 'snow') return out.setRGB(1, 1, 1);
  const have = luma(mean), bed = Math.max(0.05, luma(rock)), want = Math.max(bed, Math.min(bed * 1.7, bleached)), keep = flat ? 0.1 : 0.26;
  // rotting wood is dark in a scan and darker in a wood's shade: a little of the way up
  if (wood) return out.setScalar(1 + (Math.min(1.9, Math.max(1, 0.1 / have)) - 1) * 0.6);
  const level = Math.min(5, Math.max(0.35, want / have)) ** (1 - keep * 0.6);
  const hue = (k) => Math.min(2.2, Math.max(0.45, (0.7 * rock[k] / bed + 0.3) / (mean[k] / have))) ** (1 - keep);
  return out.setRGB(hue('r'), hue('g'), hue('b')).multiplyScalar(level);
}

/**
 * Colour the stones of one cell: `tint` for the scan of each and the packed
 * colour of the soil it lies in. The stones of a small cell share the ground
 * at its middle, those of a large one each have their own, so that a stone has
 * one colour whoever asks and whichever others of its cell they asked for.
 */
export function paintCell(field, rocks, meanOf) {
  const { middle, biome } = rocks, mean = meanOf(biome);
  let soil = 0;
  if (middle) {
    soil = packSoil(soilColour(field, middle.up, middle.height, mean, _soil));
    bedColour(field, middle.up, middle.height, _bed);
  }
  for (const rock of rocks) {
    if (!middle) {
      const height = rock.ground - field.R;
      soil = packSoil(soilColour(field, rock.up, height, mean, _soil));
      bedColour(field, rock.up, height, _bed);
    }
    rock.soil = soil;
    stoneTint(rock.asset, _bed, rock.tint ??= new Color());
  }
  return rocks;
}
