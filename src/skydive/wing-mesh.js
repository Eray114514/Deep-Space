import * as THREE from 'three';
import { CHAMBERS, RIBS, TOP, LOW, TAIL, chordAt, ribAt, sewn, upper, lower } from './wing.js';

// The wing's pattern pieces as triangles that say where on the pattern they
// are; the shader puts them where the cloth is (skydive-rig-wgsl.js).

const LOWER = [...LOW, 1];
/** Where along a skin's knots a share of the chord comes. */
function knotAt(list, x) {
  let i = 0; while (i < list.length - 2 && x > list[i + 1]) i++;
  return Math.min(list.length - 1, Math.max(0, i + (x - list[i]) / (list[i + 1] - list[i])));
}
const chordOf = (list, u) => { const i = Math.min(list.length - 2, Math.floor(u)); return list[i] + (list[i + 1] - list[i]) * (u - i); };
const depthAt = (x) => (x >= 1 ? 0 : upper(x) - lower(x));
const between = (a, b, x, top) => { const p = sewn(a, x, x >= 1 ? 0 : top ? upper(x) : lower(x), []), q = sewn(b, x, x >= 1 ? 0 : top ? upper(x) : lower(x), []); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); };

export function wingGeometry({ across = 7, along = 3 } = {}) {
  const pos = [], wing = [], tex = [], idx = [];
  const grid = (nx, ny, point, flip) => {
    const base = pos.length / 3;
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
      point(i / nx, j / ny);
      if (i === nx || j === ny) continue;
      const a = base + j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      if (flip) idx.push(a, b, c, b, d, c); else idx.push(a, c, b, b, c, d);
    }
  };
  const HALF = 4.15;
  // (the lower skin first: it is seen from below, and hides most of the rest)
  for (const low of [1, 0]) for (let c = 0; c < CHAMBERS; c++) {
    const list = low ? LOWER : TOP;
    grid(across, (list.length - 1) * along, (x, t) => {
      const u = t * (list.length - 1), v = chordOf(list, u), s = (c + x) / CHAMBERS, a = s * 2 - 1;
      pos.push(c, x, u);
      wing.push(low, 0, between(ribAt(c), ribAt(c + 1), v, !low), depthAt(v) * chordAt(a));
      tex.push(s, 1 - v, a * HALF, v * chordAt(a));
    }, !!low);
  }
  for (let r = 0; r < RIBS; r++) grid(1, 14, (m, t) => {
    const v = LOW[0] + (1 - LOW[0]) * t, a = ribAt(r);
    pos.push(r, m, knotAt(TOP, v)); wing.push(2, knotAt(LOWER, v), 1, 0); tex.push(r / CHAMBERS, 1 - v, m * .4, v * chordAt(a));
  }, false);
  return pack(pos, wing, tex, idx);
}

/** The slider: a square of the same cloth between the two rows after the ribs. */
export const SLIDER = { wide: .70, deep: .50 };
export function sliderGeometry() {
  const pos = [], wing = [], tex = [], idx = [], nx = 36, ny = 18;
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    pos.push(RIBS, i / nx, j / ny * TAIL); wing.push(3, 0, SLIDER.wide, 0); tex.push(.5, .5, i / nx * SLIDER.wide, j / ny * SLIDER.deep);
    if (i === nx || j === ny) continue;
    const a = j * (nx + 1) + i; idx.push(a, a + nx + 1, a + 1, a + 1, a + nx + 1, a + nx + 2);
  }
  return pack(pos, wing, tex, idx);
}

function pack(pos, wing, tex, idx) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aWing', new THREE.Float32BufferAttribute(wing, 4));
  g.setAttribute('aTex', new THREE.Float32BufferAttribute(tex, 4));
  g.setIndex(idx);
  // (it is wherever the cloth is, and never culled: this is for what asks how big it is)
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 3, 0), 7);
  return g;
}

/** Where on the pattern the lettering is: from, to. Nothing else is there. */
export const LETTERS = [.655, .100, .885, .275];

// Continuous pattern cut across the panels before they are stitched together.
// Keeping the ink in wing UVs makes the registration bend with the fabric.
// Seams, tapes and thread are the shader's: they have to keep their width.
export function sailcloth() {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 768;
  const g = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  const fill = (color, points) => {
    g.fillStyle = color;
    g.beginPath();
    points.forEach(([x, y], i) => i ? g.lineTo(x * w, y * h) : g.moveTo(x * w, y * h));
    g.closePath();
    g.fill();
  };
  g.fillStyle = '#e9ddbb';
  g.fillRect(0, 0, w, h);
  fill('#c5512c', [[0, 0], [1, 0], [1, .66], [.8, .32], [.61, .28], [.43, .57], [.2, .68], [0, 1]]);
  fill('#e9823e', [[0, .72], [.2, .51], [.43, .44], [.61, .23], [.8, .27], [1, .52],
    [1, .62], [.8, .31], [.61, .27], [.43, .51], [.2, .59], [0, .85]]);
  fill('#25323a', [[0, 0], [.13, 0], [.15, .49], [.08, 1], [0, 1]]);
  fill('#25323a', [[.92, 0], [1, 0], [1, 1], [.97, 1], [.9, .42]]);
  g.fillStyle = '#35434a';
  g.fillRect(0, h * .965, w, h * .035);
  g.save();
  // (for who looks up at it; on the upper skin the shader turns it over: LETTERS)
  g.translate(w * .672, h * .80);
  g.scale(1, -1);
  g.fillStyle = '#35434a';
  g.font = 'bold 88px Arial';
  g.fillText('HC / VII', 0, 0);
  g.font = 'bold 24px Arial';
  g.fillText('HALCYON   •   AERO SYSTEMS', 3, 36);
  g.restore();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

