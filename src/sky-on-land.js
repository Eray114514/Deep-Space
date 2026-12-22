// The light of a clear sky on land, by height of the sun: on level ground, on
// a wall that faces the sun and on one turned from it, and with them the
// sunlight that level ground receives. One table a world, read by its shaders
// (surface-atmosphere.js). Irradiances are for a sun of unit irradiance.
import { Vector4 } from 'three';
import { atmosphereRenderProfile, floorAlbedo } from './atmosphere-pass-webgl.js';
import { SkyLight } from './atmosphere-sky-light.js';
import { DAYLIGHT_FILL } from './webgpu/world/daylight-fill.js';

// Heights of the sun by signed square root of their sine, from 21 degrees
// under the horizon to the zenith: the horizon itself is an entry.
export const SUN_HEIGHTS = 17;
const heightOf = (i) => { const root = i / 10 - 0.6; return root * Math.abs(root); };
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

const tables = new WeakMap();
const _sky = [0, 0, 0], _sun = [0, 0, 0];

function fill(table, light, i) {
  const { duskGain = 3.6, skyDesaturate = 0.3 } = DAYLIGHT_FILL, sunMu = heightOf(i);
  // An eye used to the dusk makes more of what is left of the light.
  const gain = 1 + (duskGain - 1) * (1 - smooth(-0.06, 0.05, sunMu));
  light.sunlight(0, sunMu, _sun);
  for (let surface = 0; surface < 3; surface++) {
    light.onSurface(sunMu, surface, _sky);
    const y = 0.2126 * _sky[0] + 0.7152 * _sky[1] + 0.0722 * _sky[2];
    // Its clouds whiten a sky a little.
    const [r, g, b] = _sky.map((c) => (c + (y - c) * skyDesaturate) * gain);
    table[i * 3 + surface].set(r, g, b, _sun[surface] * Math.max(0, sunMu) * smooth(-0.004, 0.004, sunMu));
  }
}

/**
 * The table of a planet, `SUN_HEIGHTS` rows of three. The one underfoot has it
 * whole at once; one in the sky gets a row a call, from the highest sun down.
 */
export function skyOnLand(planet, whole) {
  let entry = tables.get(planet);
  if (!entry) {
    entry = { table: Array.from({ length: SUN_HEIGHTS * 3 }, () => new Vector4()), left: SUN_HEIGHTS,
      light: new SkyLight(atmosphereRenderProfile(planet), floorAlbedo(planet).toArray()) };
    tables.set(planet, entry);
  }
  while (entry.left > 0) {
    fill(entry.table, entry.light, --entry.left);
    if (whole) continue;
    for (let i = 0; i < entry.left * 3; i++) entry.table[i].copy(entry.table[entry.left * 3 + i % 3]);
    break;
  }
  if (!entry.left) entry.light = null;
  return entry.table;
}
