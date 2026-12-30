// Draw the displays of A01 outside the game:
//   node tools/blender/tianque/interior/screens.mjs
// writes screens.json, the page table the Blender parts read, and
// screens-review.jpg, the picture stagecraft.py puts on the glass. Both come
// from src/station/tianque-screens.js; edit that file, not these.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { SCREENS } from '../../../../src/station/tianque-screens.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');
const source = readFileSync(join(root, 'src/station/tianque-screens.js'), 'utf8');
const font = weight => readFileSync(join(root, `assets/fonts/barlow-semi-condensed-latin-${weight}-normal.woff2`)).toString('base64');

// Pages must stay on the sheet and off each other.
const entries = Object.entries(SCREENS.slots);
entries.forEach(([a, [x, y, w, h]], i) => {
  if (x + w > SCREENS.size[0] || y + h > SCREENS.size[1]) throw new Error(`${a} runs off the sheet`);
  for (const [b, [p, q, s, t]] of entries.slice(i + 1)) {
    if (x < p + s && p < x + w && y < q + t && q < y + h) throw new Error(`${a} overlaps ${b}`);
  }
});

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage();
  page.on('pageerror', error => { throw error; });
  await page.setContent(`<style>${[500, 600].map(w => `@font-face { font-family: "Barlow Semi Condensed"; font-weight: ${w}; src: url(data:font/woff2;base64,${font(w)}); }`).join('')}</style><canvas></canvas>`);
  const picture = await page.evaluate(async code => {
    await Promise.all([500, 600].map(w => document.fonts.load(`${w} 40px "Barlow Semi Condensed"`)));
    const { SCREENS, drawScreens } = await import(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
    const canvas = document.querySelector('canvas');
    [canvas.width, canvas.height] = SCREENS.size;
    drawScreens(canvas.getContext('2d'), { seconds: 0 });
    return canvas.toDataURL('image/jpeg', .95);
  }, source);
  writeFileSync(join(here, 'screens-review.jpg'), Buffer.from(picture.split(',')[1], 'base64'));
} finally {
  await browser.close();
}
const slots = entries.map(([name, box]) => `    ${JSON.stringify(name)}: [${box.join(', ')}]`).join(',\n');
writeFileSync(join(here, 'screens.json'), `{\n  "size": [${SCREENS.size.join(', ')}],\n  "slots": {\n${slots}\n  }\n}\n`);
console.log('A01 displays', SCREENS.size.join(' x '), entries.length, 'pages');
