// Stencils, one per 1024 x 256 cell. A legend quad carries finish kind
// 4 + row and a 0..1 chart; `aspect` is the width to height of that quad in
// tools/blender/zhenhai, so glyphs keep their proportions.
import * as THREE from 'three';
import { makeRng } from '../rng.js';

export const LEGENDS = [
  { text: '镇海', aspect: 2.2, weight: 900, tracking: .5 },
  { text: 'ZHENHAI ORBITAL YARD', aspect: 9.43, weight: 700, tracking: .16 },
  { text: 'D04', aspect: 2.4, weight: 800, tracking: .08 },
  { text: '01', aspect: 1, weight: 800 },
  { text: '02', aspect: 1, weight: 800 },
  { text: '03', aspect: 1, weight: 800 },
  { text: '01 02 03', aspect: 4, weight: 700, tracking: .1 },
  { text: '泊位 D04', aspect: 4, weight: 800, tracking: .12 },
  { text: '净空 100 × 32', aspect: 6, weight: 600, tracking: .08 },
  { text: '禁止驻留 KEEP CLEAR', aspect: 8, weight: 700, tracking: .1 },
  { text: '船台 一', aspect: 3, weight: 900, tracking: .3 },
  { text: '船台 二', aspect: 3, weight: 900, tracking: .3 },
  { text: 'ZHENHAI', aspect: 4.4, weight: 800, tracking: .14 },
  { text: 'ZH-12', aspect: 3, weight: 800, tracking: .1 },
  { text: '▲', aspect: 1, weight: 400 },
  { text: '居里轨道管制', aspect: 6, weight: 800, tracking: .2 },
];

export function legendTexture() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 4096;
  const g = c.getContext('2d');
  const rand = makeRng('zhenhai:stencil');
  g.fillStyle = '#fff';
  g.textBaseline = 'middle';
  LEGENDS.forEach(({ text, aspect, weight = 700, tracking = 0 }, row) => {
    g.save();
    g.translate(0, row * 256);
    g.beginPath();
    g.rect(0, 0, 1024, 256);
    g.clip();
    const wide = aspect * 256;
    g.scale(1024 / wide, 1);
    const size = 214;
    g.font = weight + ' ' + size + 'px "Noto Sans SC", "Microsoft YaHei", "PingFang SC", Arial, sans-serif';
    const glyphs = [...text];
    const widths = glyphs.map(ch => g.measureText(ch).width);
    const gap = tracking * size;
    const natural = widths.reduce((a, b) => a + b, 0) + gap * (glyphs.length - 1);
    const fit = Math.min(1, (wide - 24) / natural);
    g.translate(wide / 2, 134);
    g.scale(fit, fit);
    let x = -natural / 2;
    glyphs.forEach((ch, i) => {
      g.fillText(ch, x, 0);
      x += widths[i] + gap;
    });
    // Stencil bridges, and a little paint that never reached the plate.
    g.globalCompositeOperation = 'destination-out';
    for (let k = 0; k < Math.ceil(natural / 150); k++) g.fillRect(-natural / 2 + (k + .5) * 150 + (rand() - .5) * 30, -140, 5, 280);
    g.fillRect(-natural / 2, -4 + (rand() - .5) * 60, natural, 5);
    for (let k = 0; k < 90; k++) {
      g.globalAlpha = .5 + rand() * .5;
      g.fillRect(-natural / 2 + rand() * natural, -110 + rand() * 220, 2 + rand() ** 3 * 26, 1 + rand() * 2.4);
    }
    g.restore();
  });
  const tex = new THREE.CanvasTexture(c);
  tex.name = 'Zhenhai / stencils';
  tex.anisotropy = 8;
  return tex;
}
