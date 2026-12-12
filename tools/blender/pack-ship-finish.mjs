// One linear data tile, anchored in object metres in finish-detail.js.
// Take the unbroken metal between raised seams, preserving scan resolution.
import sharp from 'sharp';
import { fileURLToPath } from 'node:url';

const root = new URL('../../assets/', import.meta.url);
const width = 512, height = 1024;
const scan = kind => sharp(fileURLToPath(new URL(
  'props/halcyon/textures/blue_metal_plate_' + kind + '_1k.jpg', root)))
  .extract({ left: 328, top: 64, width: 448, height: 896 })
  .greyscale().resize(width, height).raw().toBuffer();
const [rough, disp] = await Promise.all(['rough', 'disp'].map(scan));
const low = await sharp(rough, { raw: { width, height, channels: 1 } })
  .greyscale().blur(2.4).raw().toBuffer();
const data = Buffer.alloc(width * height * 3);
const byte = x => Math.min(255, Math.max(0, Math.round(x)));
for (let i = 0; i < rough.length; i++) {
  const high = rough[i] - low[i];
  data[3*i] = byte(128 + (rough[i] - 66) * 4); // sheen
  data[3*i+1] = byte((high - 3) * 5 + Math.abs(disp[i] - 133) * 12); // scuffs
  data[3*i+2] = byte(128 + high * 4 + (disp[i] - 133) * 26); // relief
}

// A few bundles of hairline rubs below the resolution of the original
// plate. Keep tapered ends and gaps, no long straight white scratches.
let seed = 0x48435649;
function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed / 4294967296;
}
for (let k = 0; k < 145; ++k) {
  const x = 56 + random() * (width - 112), y = 55 + random() * (height - 110);
  const angle = random() * Math.PI, c = Math.cos(angle), s = Math.sin(angle);
  const count = 1 + Math.floor(4 * random() ** 3);
  for (let j = 0; j < count; ++j) {
    const radius = 4 + 39 * random() ** 2, bend = random() * 3 - 1.5;
    const opacity = 30 + random() * 125;
    for (let d = -radius; d < radius; d += .5) {
      const t = d / radius, w = (1 - t*t) * opacity * (.3 + .7 * random());
      const b = j * 2.2 + bend * t*t;
      const u = x + d*c - b*s, v = y + d*s + b*c;
      for (let a = Math.floor(u); a <= u+1; a++) for (let r = Math.floor(v); r <= v+1; r++) {
        const i = 3 * (r*width + a);
        const line = w * (1 - Math.abs(u-a)) * (1 - Math.abs(v-r));
        data[i+1] = byte(data[i+1] + line);
        data[i+2] = byte(data[i+2] - .45 * line);
      }
    }
  }
}
await sharp(data, { raw: { width, height, channels: 3 } })
  .jpeg({ quality: 96, chromaSubsampling: '4:4:4' })
  .toFile(fileURLToPath(new URL('halcyon/surfacing/finish-grain.jpg', root)));
