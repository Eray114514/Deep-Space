// CPU-only, transferable tiles for both the rock worker and synchronous builds.
// Two tiles per 2.5 m UV span give 4.9 mm samples for the exposed grains,
// flaking cement and gas pockets. The mesh supplies bedding and joints.
import { makeRng } from './rng.js';

const size = 256, mask = size - 1;

// Only weathering uses RG8. Build its linear 2x2 mip chain alongside the
// tile, instead of compiling a new render pipeline on the first rock draw.
// All smaller levels share one transferable buffer (43,690 bytes at 256²).
export function roughnessLevels(rough, width) {
  const levels = [{ data: rough, width, height: width }];
  const tail = new Uint8Array(2 * (width * width - 1) / 3);
  let offset = 0;
  for (let n = width / 2; n >= 1; n /= 2) {
    const data = tail.subarray(offset, offset + 2 * n * n);
    const row = 4 * n;
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const i = y * 2 * row + x * 4;
        const j = (y * n + x) * 2;
        for (let c = 0; c < 2; c++) {
          const a = i + c, b = a + row;
          data[j + c] = Math.round((rough[a] + rough[a + 2] + rough[b] + rough[b + 2]) * .25);
        }
      }
    }
    offset += data.length;
    levels.push({ data, width: n, height: n });
    rough = data;
  }
  return levels;
}

// Scatter compact overlapping patches on a torus. Short lenses follow the
// sediment dip, whereas basalt chips have no preferred orientation.
function scatter(field, rand, bedded, count, radius, depth, cavities = false) {
  for (let i = 0; i < count; i++) {
    const cx = rand() * size, cy = rand() * size;
    const r = radius * (.3 + .7 * rand() ** 2);
    const a = r * (1 + (bedded ? .95 : .35) * rand());
    const b = r * (.58 + .42 * rand());
    const angle = (rand() - .5) * (bedded ? .58 : Math.PI);
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const strength = depth * (cavities ? .3 + .7 * rand() : 2 * rand() - 1);
    for (let y = Math.ceil(cy - a); y <= cy + a; y++) {
      const row = (y & mask) * size, dy = y - cy;
      for (let x = Math.ceil(cx - a); x <= cx + a; x++) {
        const dx = x - cx;
        const u = (dx * cos + dy * sin) / a;
        const v = (dy * cos - dx * sin) / b;
        const k = 1 - u * u - v * v;
        if (k > 0) field[row + (x & mask)] += strength * k * k;
      }
    }
  }
}

export function bakeRockTile(bedded) {
  bedded = Boolean(bedded);
  const name = bedded ? 'sandstone' : 'basalt';
  const rand = makeRng('rock-grain:1:' + name);
  const count = size * size;
  const height = new Float32Array(count), pores = new Float32Array(count);
  const matrix = new Float32Array(count);
  scatter(height, rand, bedded, 620, 16, .86);
  scatter(height, rand, bedded, 2500, 5, .52);
  scatter(pores, rand, bedded, bedded ? 190 : 410, bedded ? 3.2 : 5, 1, true);
  scatter(matrix, rand, bedded, 125, 39, 1.1);
  scatter(matrix, rand, bedded, 440, 11, .38);

  const tone = new Uint8Array(4 * count), normals = new Uint8Array(4 * count);
  const rough = new Uint8Array(2 * count);
  for (let i = 0; i < count; i++) {
    const grain = rand() + rand() - 1;
    const face = height[i];
    const pit = Math.min(1, pores[i] * Math.max(0, .88 + .52 * grain - .82 * face));
    // Trace patchy cement laminae in the sandstone. The basalt instead
    // chips along short breaks between clusters of fine and coarse grains.
    // Whole cycles across the tile keep both sides of the stencil periodic.
    const stone = matrix[i], weather = Math.min(1, Math.max(0, .38 + .93*stone));
    const line = bedded ? Math.sin((i >> 8) * (16 * Math.PI / size) + 1.4*stone + .22*face)
      : stone + .23*face;
    const gap = Math.max(0, 1 - Math.abs(line + .052 * grain) * (bedded ? 6 : 12));
    const breakage = gap * (bedded ? weather : Math.max(0, Math.min(1, .48 - 1.6*face)));
    height[i] = face + .44*stone + (bedded ? .24 : .18) * grain - (bedded ? .8 : 1.5) * pit - .65*breakage;
    // Keep the planet's tint. Recessed material is darker and more porous
    // than the exposed grains. Both renderers read roughness from green.
    const light = Math.max(63, 241 + 32*face + 25*grain + 18*stone - 91*pit - 116*breakage);
    tone[4*i] = Math.min(255, light);
    tone[4*i+1] = Math.min(255, light * (1 - .057*weather));
    tone[4*i+2] = Math.min(255, light * (1 - (bedded ? .16 : .093)*weather));
    tone[4*i+3] = 255;
    const grit = (bedded ? 234 : 221) - 8 * face - 17 * grain + 38 * pit;
    rough[2*i+1] = Math.min(255, Math.max(192, grit));
  }
  // DataTexture has flipY=false, so the next row is positive tangent V.
  // Wrap the derivative stencil too, including both sides of each corner.
  for (let y = 0; y < size; y++) {
    const row = y * size, prev = ((y - 1) & mask) * size, next = ((y + 1) & mask) * size;
    for (let x = 0; x < size; x++) {
      const dx = .5 * (height[row + ((x - 1) & mask)] - height[row + ((x + 1) & mask)]);
      const dy = .5 * (height[prev + x] - height[next + x]);
      const scale = 127.5 / Math.sqrt(1 + dx * dx + dy * dy);
      const i = 4 * (row + x);
      normals[i] = 128 + dx * scale;
      normals[i+1] = 128 + dy * scale;
      normals[i+2] = 128 + scale;
      normals[i+3] = 255;
    }
  }
  return { bedded, size, tone, normals, rough, roughMips: roughnessLevels(rough, size) };
}
