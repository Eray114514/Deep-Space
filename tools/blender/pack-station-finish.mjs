// Linear enamel/rolled metal data. Source scans and channels: assets/station/SOURCES.md.
// Run from the repository root. Cache the original CC0 maps outside the game.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import sharp from 'sharp';

const cache = 'assets-src/polyhaven';
const size = 1024;
await mkdir(cache, { recursive: true });

async function source(id, channel) {
  const file = `${id}_${channel}_1k.jpg`;
  const path = `${cache}/${file}`;
  let bytes;
  try {
    bytes = await readFile(path);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const url = `https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/${id}/${file}`;
    const response = await fetch(url);
    if (!response.ok) throw Error(`${url}: ${response.status}`);
    bytes = Buffer.from(await response.arrayBuffer());
    await writeFile(path, bytes);
  }
  return sharp(bytes);
}

const steel = async channel => (await source('rusty_metal_04', channel)).raw().toBuffer();
const crop = image => image.extract({ left: 328, top: 64, width: 448, height: 896 })
  .resize(size, size, { fit: 'fill' }).raw().toBuffer();
const [pits, oxidation, paint, finish] = await Promise.all([
  steel('nor_gl'), steel('rough'), source('blue_metal_plate', 'nor_gl').then(crop),
  crop(sharp('assets/props/halcyon/textures/blue_metal_plate_rough_1k.jpg')),
]);
const data = Buffer.alloc(size*size*3);
const byte = n => Math.round(Math.max(0, Math.min(255, n)));
const rows = new Float64Array(size), columns = new Float64Array(size);
let mean = 0;
for (let y = 0; y < size; y++) {
  for (let x = 0; x < size; x++) {
    const i = (x+y*size)*3;
    // The paint is cropped between two raised edges. Feather it into the
    // continuous scan; the oxide colour and the original plate edges stay out.
    const w = Math.min(1, Math.min(x, size-1-x, y, size-1-y)/54);
    data[i] = byte(128 + .98*(pits[i]-128) + 5*w*(paint[i]-128));
    data[i+1] = byte(128 + .98*(pits[i+1]-128) + 5*w*(paint[i+1]-127));
    data[i+2] = byte(128 + 1.14*(oxidation[i]-179) + 2.4*w*(finish[i]-66));
    rows[y] += data[i+2]/size;
    columns[x] += data[i+2]/size;
  }
  mean += rows[y]/size;
}
// Remove the full-width and full-height bands in the roughness scan. Under
// grazing light these line up across adjacent tiles even after mip filtering.
// Retain the mean gloss, the local tool marks and the original normal field.
for (let y = 0; y < size; y++) {
  for (let x = 0; x < size; x++) {
    const b = (x+y*size)*3+2;
    data[b] = byte(mean + 1.26*(data[b] - rows[y] - columns[x] + mean));
  }
}
await sharp(data, { raw: { width: size, height: size, channels: 3 } })
  .jpeg({ quality: 95, chromaSubsampling: '4:4:4' }).toFile('assets/station/enamel.jpg');
