// Pack three CC0 wear scans of ambientCG into the one map that the rooms of A01
// read as traces of use: node tools/blender/tianque/interior/wear.mjs
//   r  wipes and clouds in a coat of varnish   SurfaceImperfections008
//   g  what ran and settled on an upright face SurfaceImperfections003
//   b  scratches                               Scratches003 and Scratches005
// The 2K JPG originals (…_Opacity.jpg) belong in assets-src/ambientcg.
import sharp from 'sharp';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url)), SIZE = 2048;
const scan = async name => new Uint8Array(await sharp(`${ROOT}assets-src/ambientcg/${name}_2K-JPG_Opacity.jpg`)
  .resize(SIZE, SIZE).extractChannel(0).raw().toBuffer());

// Spread the middle of the tones over the range, and take the slow drift of
// light out: a stain that repeats every few metres would give the tile away.
async function even(name, spread, slow) {
  const a = await scan(name);
  const wide = new Uint8Array(await sharp(Buffer.from(a), { raw: { width: SIZE, height: SIZE, channels: 1 } })
    .extend({ top: slow, bottom: slow, left: slow, right: slow, extendWith: 'repeat' }).blur(slow / 3).raw().toBuffer());
  const row = SIZE + 2 * slow, out = new Float32Array(a.length);
  let sum = 0, square = 0;
  const channels = wide.length / (row * row);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const v = a[y * SIZE + x] - .72 * wide[((y + slow) * row + x + slow) * channels];
    out[y * SIZE + x] = v; sum += v; square += v * v;
  }
  const mean = sum / a.length, dev = Math.sqrt(square / a.length - mean * mean);
  return out.map(v => 127.5 + (v - mean) / dev * spread);
}

const [clouds, runs, fine, brushed] = await Promise.all([even('SurfaceImperfections008', 46, 420), even('SurfaceImperfections003', 46, 420), scan('Scratches003'), scan('Scratches005')]);
const rgb = Buffer.alloc(SIZE * SIZE * 3), byte = v => Math.max(0, Math.min(255, Math.round(v)));
for (let i = 0; i < SIZE * SIZE; i++) {
  rgb[3 * i] = byte(clouds[i]);
  rgb[3 * i + 1] = byte(runs[i]);
  rgb[3 * i + 2] = byte(Math.max(fine[i] * 1.5, brushed[i] * 1.1));
}
const file = `${ROOT}assets/station/room-wear.jpg`;
const { size } = await sharp(rgb, { raw: { width: SIZE, height: SIZE, channels: 3 } }).jpeg({ quality: 76, chromaSubsampling: '4:4:4', mozjpeg: true }).toFile(file);
console.log('room-wear.jpg', (size / 1e6).toFixed(2), 'MB');
