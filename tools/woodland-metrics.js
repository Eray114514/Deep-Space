// Compare full-size PNGs with matched framing. Chroma is a proxy for cover,
// not a segmentation mask. Exclude the viewmodel and sky from floor estimates.
import { PNG } from 'pngjs';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function measureWoodland(bytes) {
  const { data, width: w, height: h } = PNG.sync.read(bytes);
  const values = [], bands = [];
  for (const [a, b] of [[0.28, 0.53], [0.56, 0.92]]) {
    let count = 0, green = 0, sum = 0, squares = 0, runs = 0, longest = 0, lit = 0;
    for (let y = Math.floor(h * a); y < h * b; y++) {
      let run = 0;
      for (let x = Math.floor(w * 0.05); x < w * (a > 0.5 ? 0.53 : 0.95); x++) {
        const i = 4 * (y * w + x), r = data[i], g = data[i + 1], blue = data[i + 2];
        const l = Math.round(r * 0.2126 + g * 0.7152 + blue * 0.0722);
        values.push(l);
        green += g > r * 1.05 && g > blue * 1.12 ? 1 : 0;
        if (l > 110) {
          if (!run++) runs++;
          longest = Math.max(run, longest);
          lit++;
        } else run = 0;
        sum += l;
        squares += l * l;
        count++;
      }
    }
    bands.push({ luma: sum / count, contrast: Math.sqrt(Math.max(0, squares / count - (sum / count) ** 2)),
      green: green / count, nonGreen: 1 - green / count, bright: lit / count,
      brightRunWidth: lit / Math.max(1, runs) / w, longestBrightWidth: longest / w });
  }
  values.sort((a, b) => a - b);
  return { percentiles: [0.1, 0.5, 0.9].map(p => values[Math.floor(values.length * p)]), middle: bands[0], floor: bands[1] };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const f of process.argv.slice(2)) console.log(f, measureWoodland(readFileSync(f)));
}
