// The title and the emblem, drawn from numbers.
//
//   node tools/brand.mjs            writes assets/brand/*.svg, the page icons, and the symbols in index.html
//   node tools/brand.mjs --check    says whether those files are what this script would write
//
// The emblem is the character 空 in a circle: its dot is a star, its roof the
// sky, the two strokes under it a spire, and 工 a pillar on the ground. Every
// corner of the star faces one thing, across one gap. The title is letters
// alone: the emblem is a small sign beside small type, never a part of it.
// Capitals are 100 high; the emblem's rim has a radius of 93 about (100, 100).
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const n = x => String(+x.toFixed(2));
const at = (x, y) => `${n(x)} ${n(y)}`;
const line = (d, width) => `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${width}"/>`;
const solid = d => `<path d="${d}" fill="currentColor"/>`;
const RIM = 93;

// Where a quarter ellipse, upright at (100, top) and level at (100 - rx, foot), comes to a distance r from the centre.
function onRim(top, rx, foot, r) {
  let low = 0, high = Math.PI / 2;
  const point = t => [100 - rx + rx * Math.cos(t), top + (foot - top) * Math.sin(t)];
  for (let i = 0; i < 50; i++) {
    const t = (low + high) / 2, [x, y] = point(t);
    if (Math.hypot(x - 100, y - 100) < r) low = t; else high = t;
  }
  return point(low);
}

export const LIGHT = { stroke: 7, star: [21, 10.5], gap: 9, tip: 42, foot: 124, neck: 26, pillar: [20, 128], ground: [157, 170] };
export const BOLD = { stroke: 13, star: [21, 11], gap: 9, tip: 42, foot: 120, neck: 32.5, pillar: [21, 124], ground: [155, 170] };
// For sixteen and thirty-two pixels: no pillar, and every part heavier.
export const SMALL = { stroke: 17, star: [25, 14], gap: 11, tip: 50, foot: 118, neck: 38, pillar: null, ground: [148, 200], starAt: 16 };

export function emblem({ stroke, star: [high, wide], gap, tip, foot, neck, pillar, ground: [horizon, bend], starAt = 13.5 }) {
  const r = RIM - stroke / 2, open = Math.asin((wide + gap) / r), end = [100 + r * Math.sin(open), 100 - r * Math.cos(open)];
  const outer = onRim(tip, 96, foot, r), inX = 96 - stroke * .42, inFoot = foot + stroke, inTop = tip + neck, inner = onRim(inTop, inX, inFoot, r);
  const other = ([x, y]) => [200 - x, y], ground = (() => { // the ground's circle against the rim's
    const d = horizon + bend - 100, a = (RIM * RIM - bend * bend + d * d) / (2 * d), h = Math.sqrt(RIM * RIM - a * a);
    return [100 - h, 100 + a];
  })();
  return line(`M${at(...end)}A${r} ${r} 0 1 1 ${at(...other(end))}`, stroke)
    + solid(`M100 ${n(starAt - high)}L${at(100 + wide, starAt)}L100 ${n(starAt + high)}L${at(100 - wide, starAt)}Z`)
    + solid(`M100 ${n(tip)}A96 ${n(foot - tip)} 0 0 1 ${at(...outer)}L${at(...inner)}A${n(inX)} ${n(inFoot - inTop)} 0 0 0 100 ${n(inTop)}A${n(inX)} ${n(inFoot - inTop)} 0 0 0 ${at(...other(inner))}L${at(...other(outer))}A96 ${n(foot - tip)} 0 0 1 100 ${n(tip)}Z`)
    + solid(`M${at(...ground)}A${bend} ${bend} 0 0 1 ${at(...other(ground))}A${RIM} ${RIM} 0 0 1 ${at(...ground)}Z`)
    + (pillar ? line(`M${100 - pillar[0]} ${pillar[1]}H${100 + pillar[0]}M100 ${pillar[1]}V${horizon + 3}`, stroke) : '');
}

// The words. Spaces are set by eye, pair by pair; `air` is added to every one of them, `gap` stands between the words.
export function title({ stroke: w, air = 0, gap }) {
  const a = w / 2, b = 100 - a, bowl = 50 - a, s = (50 - a) / 2, lean = Math.hypot(100, 40) / 100 * w;
  const D = [72, line(`M${n(a)} ${n(a)}H22A${n(bowl)} ${n(bowl)} 0 0 1 22 ${n(b)}H${n(a)}Z`, w)];
  const E = [50, line(`M50 ${n(a)}H${n(a)}V${n(b)}H50M${n(a)} 50H43`, w)];
  const P = [54, line(`M${n(a)} 100V${n(a)}H27A${n(27 - a)} ${n(27 - a)} 0 0 1 27 ${n(54 - a)}H${n(a)}`, w)];
  const S = [54, line(`M50 ${n(a)}H27A${n(s)} ${n(s)} 0 0 0 27 50A${n(s)} ${n(s)} 0 0 1 27 ${n(b)}H3`, w)];
  const A = [80, solid(`M0 100L40 0L80 100H${n(80 - lean)}L40 ${n(lean * 2.5)}L${n(lean)} 100Z`)];
  const C = [70, line(`M66 ${n(50 - bowl * .94)}A${n(bowl)} ${n(bowl)} 0 1 0 66 ${n(50 + bowl * .94)}`, w)];
  let x = 0;
  const letters = [[D, 27 + air], [E, 27 + air], [E, 26 + air], [P, gap], [S, 22 + air], [P, 10 + air], [A, 12 + air], [C, 19 + air], [E, 0]]
    .map(([[wide, drawing], after]) => { const letter = { x, wide, drawing }; x += wide + after; return letter; });
  return { width: x, letters, marks: letters.map(({ x, drawing }) => `<g transform="translate(${n(x)} 0)">${drawing}</g>`).join('') };
}
// As it stands over the game, and as it stands over a film: as light as the emblem, and set wide.
export const TITLE = { stroke: 12, air: 3, gap: 62 };
export const FILM_TITLE = { stroke: 7, air: 62, gap: 150 };

const word = title(TITLE), TITLE_BOX = [0, 0, n(word.width), 100], EMBLEM_BOX = [4, -8.5, 192, 204];
const svg = (box, body, more = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.join(' ')}"${more}>${body}</svg>\n`;
const NAME = '<title>Deep Space</title>', INK = ' color="#eef2f4"';
// The page icon: the emblem on a night-dark tile, so that it shows on a light tab and on a dark one.
const icon = (weight, size, inset) => svg([0, 0, 64, 64], `${NAME}<rect width="64" height="64" rx="14" fill="#0a0f16"/><g transform="translate(32 ${n(32 + size * .032)}) scale(${n(size / 204 * 100) / 100}) translate(-100 -93.5)">${emblem(weight)}</g>`, INK);

export const files = {
  'assets/brand/title.svg': svg(TITLE_BOX, NAME + word.marks, INK),
  'assets/brand/emblem.svg': svg(EMBLEM_BOX, NAME + emblem(LIGHT), INK),
  'assets/brand/emblem-bold.svg': svg(EMBLEM_BOX, NAME + emblem(BOLD), INK),
  'assets/deep-space.svg': icon(SMALL, 56),
};
const symbols = `<!-- brand: written by tools/brand.mjs -->
  <svg width="0" height="0" style="position:absolute" aria-hidden="true">
    <symbol id="brand-title" viewBox="${TITLE_BOX.join(' ')}">${word.marks}</symbol>
    <symbol id="brand-emblem" viewBox="${EMBLEM_BOX.join(' ')}">${emblem(BOLD)}</symbol>
  </svg>
  <!-- /brand -->`;
const page = html => html.replace(/<!-- brand: [^]*?<!-- \/brand -->/, () => html.includes('\r\n') ? symbols.replace(/\n/g, '\r\n') : symbols);

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const html = await readFile('index.html', 'utf8'), wanted = { ...files, 'index.html': page(html) };
  if (process.argv.includes('--check')) {
    const stale = [];
    for (const [path, text] of Object.entries(wanted)) if ((await readFile(path, 'utf8').catch(() => '')).replace(/\r\n/g, '\n') !== text.replace(/\r\n/g, '\n')) stale.push(path);
    if (stale.length) { console.error('Not what tools/brand.mjs writes: ' + stale.join(', ')); process.exit(1); }
    console.log('brand files are current');
  } else {
    await mkdir('assets/brand', { recursive: true });
    for (const [path, text] of Object.entries(wanted)) await writeFile(path, text);
    const { chromium } = await import('playwright'), { resolveSystemChromePath } = await import('./browser.js');
    const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || resolveSystemChromePath(), headless: true, args: ['--disable-gpu'] });
    // The home-screen icon is large enough for the whole emblem, and the phone rounds its corners.
    for (const [size, weight, part, square] of [[32, SMALL, 58, false], [180, BOLD, 47, true]]) {
      const tab = await browser.newPage({ viewport: { width: size, height: size } });
      await tab.setContent(`<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${icon(weight, part).replace('rx="14"', square ? '' : 'rx="14"')}`);
      await tab.screenshot({ path: `assets/deep-space-${size}.png`, omitBackground: !square });
    }
    await browser.close();
    console.log('wrote ' + Object.keys(wanted).join(', ') + ' and the PNG icons');
  }
}
