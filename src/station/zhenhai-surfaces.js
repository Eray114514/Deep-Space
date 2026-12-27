// Name boards of the yard: eight lines of 1024 x 256. A board carries finish
// code 4 + line; `plaque` in tools/blender/zhenhai/works.py cuts its shape to
// `aspect`, so glyphs keep their proportions. Line 3 holds four squares.
import * as THREE from 'three';
import { makeRng } from '../rng.js';

const LEGENDS = [
  { text: '镇海', aspect: 2.2, weight: 900, tracking: .5 },
  { text: 'ZHENHAI ORBITAL YARD', aspect: 9.43, weight: 700, tracking: .16 },
  { text: 'D04', aspect: 2.4, weight: 800, tracking: .08 },
  { cells: ['01', '02', '03', '▲'], aspect: 4, weight: 800 },
  { text: '净空 100 × 32', aspect: 6, weight: 600, tracking: .08, paint: '#d8b04c' },
  { text: '禁止驻留 KEEP CLEAR', aspect: 8, weight: 700, tracking: .1, paint: '#d8b04c' },
  { text: '居里轨道管制', aspect: 6, weight: 800, tracking: .2 },
  { text: '泊位 D04', aspect: 4, weight: 800, tracking: .12 },
];
const BOARD = '#363a3e', BONE = '#cfccc2';

/** The chart that finish.js reads for codes 4 to 11. */
export function yardSigns() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 4096;
  const g = c.getContext('2d');
  const rand = makeRng('zhenhai:boards');
  g.textBaseline = 'middle';
  const write = (text, x0, wide, { weight, tracking = 0, paint = BONE }) => {
    const size = 206;
    g.fillStyle = paint;
    g.font = weight + ' ' + size + 'px "Noto Sans SC", "Microsoft YaHei", "PingFang SC", Arial, sans-serif';
    const glyphs = [...text];
    const widths = glyphs.map(ch => g.measureText(ch).width);
    const gap = tracking * size;
    const natural = widths.reduce((a, b) => a + b, 0) + gap * (glyphs.length - 1);
    const fit = Math.min(1, (wide - 40) / natural);
    g.save();
    g.translate(x0 + wide / 2, 134);
    g.scale(fit, fit);
    let x = -natural / 2;
    glyphs.forEach((ch, i) => {
      g.fillText(ch, x, 0);
      x += widths[i] + gap;
    });
    g.restore();
  };
  LEGENDS.forEach((legend, row) => {
    g.save();
    g.translate(0, row * 256);
    g.beginPath();
    g.rect(0, 0, 1024, 256);
    g.clip();
    g.fillStyle = BOARD;
    g.fillRect(0, 0, 1024, 256);
    const wide = legend.aspect * 256;
    g.scale(1024 / wide, 1);
    if (legend.cells) legend.cells.forEach((text, i) => write(text, i * 256, 256, legend));
    else write(legend.text, 0, wide, legend);
    // Dust in the paint and a little that has gone.
    for (let k = 0; k < 900; k++) {
      g.fillStyle = `rgba(40,44,48,${rand() * .3})`;
      g.fillRect(rand() * wide, rand() * 256, rand() ** 3 * 18 + 1, .5 + rand() * 2);
    }
    g.restore();
  });
  const tex = new THREE.CanvasTexture(c);
  tex.name = 'Zhenhai / name boards';
  tex.anisotropy = 8;
  return tex;
}
