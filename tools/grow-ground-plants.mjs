// Grow the plants of the ground that are not scans: ferns, weeds, creepers,
// flowers and tussocks, built leaf by leaf from how each is put together.
//
//   node tools/grow-ground-plants.mjs                all the game draws
//   node tools/grow-ground-plants.mjs <id> ...       only these
//   node tools/grow-ground-plants.mjs --out <dir>    somewhere else, and its pictures as PNG
//
// Writes assets/plants/, which is in the repository: nothing in it is taken
// from a scan or a photograph. The same source always grows the same plants.
//
// Two kinds are grown only when they are named: beside their scans they are no
// better yet, and the game draws the scans (src/plant-field.js).
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { makeRng } from '../src/rng.js';
import { crown, dressFern, FERNS } from './ground-plants/fern-kinds.js';
import { LEAFY } from './ground-plants/leaf-kinds.js';
import { FLOWERS } from './ground-plants/flower-kinds.js';
import { RACEMES } from './ground-plants/raceme-kinds.js';
import { EPIPHYTES } from './ground-plants/epiphyte-kinds.js';
import { packPlant } from './ground-plants/pack.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), args = process.argv.slice(2), to = args.indexOf('--out');
const out = to >= 0 ? path.resolve(args.splice(to, 2)[1]) : path.join(root, 'assets', 'plants');

const SPARE = ['field_poppy'];
const GROWN = {
  ...Object.fromEntries(Object.entries(FERNS).map(([id, { kind, grown }]) => [id, () => {
    const sheet = dressFern(kind, makeRng(`ground-plant:${id}:sheet`));
    return { id, name: id.replace('_', ' '), sheet, plants: grown.map((g, i) => crown(kind, makeRng(`ground-plant:${id}:${i}`), g)) };
  }])),
  // the same numbers twice: every leaf bent and stalked, then with few faces
  ...Object.fromEntries(Object.entries({ ...LEAFY, ...FLOWERS, ...RACEMES, ...EPIPHYTES }).map(([id, { name, grow, sheet, grown, ...how }]) => [id, () => {
    const dressed = sheet(makeRng(`ground-plant:${id}:sheet`));
    const at = (i, fine) => {
      const G = grown[i], art = G.wears ? { ...dressed.art, leaf: dressed.art[G.wears] } : dressed.art;
      const plant = grow(art, makeRng(`ground-plant:${id}:${i}`), fine, G);
      return G.green ? plant.tinted(G.green) : plant;
    };
    return { id, name, ...how, sheet: dressed.sheet, plants: grown.map((_, i) => ({ near: at(i, true), mid: at(i, false), drop: grown[i].drop })) };
  }])),
};

for (const [id, grow] of Object.entries(GROWN)) {
  if (args.length ? !args.includes(id) : SPARE.includes(id)) continue;
  const began = Date.now(), grown = grow(), { leafMap, farMap } = await packPlant({ ...grown, out });
  console.log(`   ${((Date.now() - began) / 1000).toFixed(1)} s`);
  if (to >= 0) for (const [label, map, sheet] of [['leaf', leafMap, grown.sheet]]) {
    await writeFile(path.join(out, `${id}.${label}.png`), await sharp(map.rgba, { raw: { width: sheet.width, height: sheet.height, channels: 4 } }).png().toBuffer());
    const side = Math.sqrt(farMap.rgba.length / 4);     // (square)
    await writeFile(path.join(out, `${id}.far.png`), await sharp(farMap.rgba, { raw: { width: side, height: side, channels: 4 } }).png().toBuffer());
  }
}
