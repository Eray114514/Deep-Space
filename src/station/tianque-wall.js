// What hangs in the dispatch recess of A01: a picture from the surveyor on the wall the desk
// looks at, a second one by the clock that waits for a ship, and the times on the slopes round the corner.
// Berth space, metres. The frames are real ones: a bar with its chamfers mitred round the glass,
// standing off the wall on four feet; the glass shows a page of one canvas.
import * as THREE from 'three';

const SIZE = [2048, 1536], FLOOR = -22;
// Each: middle on the wall, the way it faces and which way is right for the reader, width and height of the glass, page.
const FLANK = { face: [-1, 0, 0], right: [0, 0, 1] }, REAR = { face: [0, 0, -1], right: [-1, 0, 0] };
export const FRAMES = Object.freeze({
  falls: { ...REAR, at: [-11.22, FLOOR + 2.25, -184.555], w: 1.16, h: .6525, page: [0, 0, 1536, 864], print: true, plate: [0, 872, 640, 56] },
  dawn: { ...REAR, at: [-14.16, FLOOR + 2.24, -184.555], w: .98, h: .551, page: [0, 944, 1008, 567], print: true, plate: [656, 872, 640, 56] },
  runs: { ...FLANK, at: [-7.30, FLOOR + 1.80, -185.62], w: 1.40, h: .756, page: [1024, 944, 1024, 553] },
});
const LIGHT = [.33, .325, .315, .96], BAR = [.20, .21, .22], PLATE = [.34, .35, .36];
// across the bar from the glass outward, and how far it stands from the wall
const BAR_LINE = [[0, .022], [0, .029], [.003, .032], [.013, .032], [.016, .029], [.016, .006]];

function builder() {
  const position = [], normal = [], base = [], light = [], index = [];
  const quad = (p, n, b, l) => { const o = position.length / 3; p.forEach((v, i) => { position.push(...v); normal.push(...n); base.push(...b); light.push(...(Array.isArray(l[0]) ? l[i] : l)); }); index.push(o, o + 1, o + 2, o, o + 2, o + 3); };
  return { quad, geometry() {
    const g = new THREE.BufferGeometry(), bytes = (list) => new THREE.BufferAttribute(new Uint8Array(list.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255))), 4, true);
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(position), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(normal), 3));
    // (where a page lies on the canvas wants more than a byte)
    g.setAttribute('aBase', bytes(base)); g.setAttribute('aLight', new THREE.BufferAttribute(new Float32Array(light), 4)); g.setIndex(index); g.computeBoundingSphere(); return g;
  } };
}

function frame(b, { at, face, right, w, h, page, print, plate }) {
  const point = (x, y, z) => [at[0] + right[0] * x + face[0] * z, at[1] + y, at[2] + right[2] * x + face[2] * z];
  const way = (x, y, z) => [right[0] * x + face[0] * z, y, right[2] * x + face[2] * z];
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]], bar = [...BAR, 16 / 255];
  for (let side = 0; side < 4; side++) {
    const [ax, ay] = corners[side], [bx, by] = corners[(side + 1) % 4], out = [(ax + bx) / 2, (ay + by) / 2];
    for (let i = 0; i + 1 < BAR_LINE.length; i++) {
      const [o0, z0] = BAR_LINE[i], [o1, z1] = BAR_LINE[i + 1], l = Math.hypot(o1 - o0, z1 - z0), across = (z0 - z1) / l, off = (o1 - o0) / l;
      const p = (sx, sy, o, z) => point(sx * (w / 2 + o), sy * (h / 2 + o), z);
      b.quad([p(ax, ay, o0, z0), p(bx, by, o0, z0), p(bx, by, o1, z1), p(ax, ay, o1, z1)], way(out[0] * across, out[1] * across, off), bar, LIGHT.map((v, k) => (k < 3 ? v * (1 + .22 * out[1]) : v)));
    }
  }
  // the feet it stands off on: seen as a dark gap with four stops in it
  for (const [sx, sy] of corners) for (const [nx, ny] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const cx = sx * (w / 2 - .06), cy = sy * (h / 2 + .004), r = .011, tx = -ny, ty = nx;
    b.quad([[-1, 0], [1, 0], [1, 1], [-1, 1]].map(([u, v]) => point(cx + nx * r + tx * r * u, cy + ny * r + ty * r * u, v * .02)), way(nx, ny, 0), [.4, .41, .42, 32 / 255], LIGHT);
  }
  const glass = (x0, y0, x1, y1, z, [px, py, pw, ph], gain) => b.quad([point(x0, y0, z), point(x1, y0, z), point(x1, y1, z), point(x0, y1, z)], way(0, 0, 1), [.05, .05, .05, 128 / 255],
    [[px, py + ph], [px + pw, py + ph], [px + pw, py], [px, py]].map(([u, v]) => [u / SIZE[0], v / SIZE[1], gain, 1]));
  glass(-w / 2, -h / 2, w / 2, h / 2, .024, page, print ? .30 : .62);
  if (!plate) return;
  // a strip of aluminium under it says what it is and who took it
  const tall = .044, wide = tall * plate[2] / plate[3], top = -h / 2 - .052, x0 = -w / 2 - .012, faceOf = [...PLATE, 32 / 255];
  for (const [p, n] of [[[[0, -tall, .004], [wide, -tall, .004], [wide, -tall, 0], [0, -tall, 0]], [0, -1, 0]], [[[0, 0, 0], [wide, 0, 0], [wide, 0, .004], [0, 0, .004]], [0, 1, 0]], [[[wide, -tall, .004], [wide, 0, .004], [wide, 0, 0], [wide, -tall, 0]], [1, 0, 0]]]) b.quad(p.map(([x, y, z]) => point(x0 + x, top + y, z)), way(...n), faceOf, LIGHT);
  glass(x0, top - tall, x0 + wide, top, .004, plate, .22);
}

const FACE = '"Barlow Semi Condensed", "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", sans-serif';
const INK = '#dfe6ea', ICE = '#8fe4ff', AMBER = '#ff9f43', DIM = 'rgba(143,228,255,.62)';
function write(g, text, x, y, px, color, { align = 'left', weight = 500 } = {}) { g.font = `${weight} ${px}px ${FACE}`; g.fillStyle = color; g.textAlign = align; g.textBaseline = 'alphabetic'; g.fillText(text, x, y); }

// The strip under a picture: what it is, and who took it
function strip(g, [x, y, w, h], text) { g.fillStyle = '#8c9296'; g.fillRect(x, y, w, h); g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip(); write(g, text, x + 16, y + h * .70, h * .56, '#0b0d0f', { weight: 600 }); g.restore(); }
function hollow(g, [x, y, w, h], text) { g.fillStyle = '#0c0f11'; g.fillRect(x, y, w, h); g.strokeStyle = 'rgba(223,230,234,.3)'; g.lineWidth = 3; g.strokeRect(x + 40, y + 40, w - 80, h - 80); if (text) write(g, text, x + w / 2, y + h / 2 + 16, 46, 'rgba(223,230,234,.72)', { align: 'center' }); }

/** The times on a slope, best first. runs: { title, rows: [{ name, time, own }], none }. */
function times(g, [x, y, w, h], runs) {
  g.fillStyle = '#01060a'; g.fillRect(x, y, w, h); g.fillStyle = 'rgba(143,228,255,.07)'; g.fillRect(x, y, w, 74); g.fillStyle = AMBER; g.fillRect(x, y, 8, 74);
  write(g, runs?.title ?? '', x + 30, y + 52, 40, INK, { weight: 600 }); write(g, runs?.sub ?? '', x + w - 26, y + 51, 30, DIM, { align: 'right' });
  (runs?.rows ?? []).slice(0, 6).forEach(({ name, time, own }, i) => {
    const row = y + 88 + i * 77; if (own) { g.fillStyle = 'rgba(255,159,67,.14)'; g.fillRect(x + 14, row, w - 28, 70); }
    write(g, String(i + 1), x + 40, row + 50, 40, own ? AMBER : DIM, { weight: 600 }); write(g, name, x + 100, row + 50, 40, own ? AMBER : INK); write(g, time, x + w - 34, row + 50, 44, own ? AMBER : ICE, { align: 'right', weight: 600 });
    g.fillStyle = 'rgba(143,228,255,.12)'; g.fillRect(x + 14, row + 73, w - 28, 1.5);
  });
}

/** -> { geometries, shows, texture, redraw(state) }: they wear the finish of the room, with this texture for the glass. shows(slot): there is something to hang there. */
export function tianqueWall() {
  const canvas = document.createElement('canvas'); [canvas.width, canvas.height] = SIZE;
  const g = canvas.getContext('2d'), texture = new THREE.CanvasTexture(canvas); texture.flipY = false; texture.anisotropy = 8;
  const geometries = Object.fromEntries(Object.entries(FRAMES).map(([slot, one]) => { const build = builder(); frame(build, one); return [slot, build.geometry()]; }));
  const images = new Map(); let shown = null;
  const draw = () => {
    g.fillStyle = '#000'; g.fillRect(0, 0, ...SIZE);
    for (const [slot, { page, plate, print }] of Object.entries(FRAMES)) {
      if (!print) { times(g, page, shown.runs); continue; }
      const picture = shown.pictures[slot], image = picture && images.get(picture.data), [x, y, w, h] = page;
      if (image?.complete && image.naturalWidth) { const s = Math.max(w / image.naturalWidth, h / image.naturalHeight), sw = w / s, sh = h / s; g.drawImage(image, (image.naturalWidth - sw) / 2, (image.naturalHeight - sh) / 2, sw, sh, x, y, w, h); }
      else hollow(g, page, picture ? '' : shown.hollow?.[slot]);
      strip(g, plate, picture?.words ?? shown.empty?.[slot] ?? '');
    }
    texture.needsUpdate = true;
  };
  return { geometries, texture, changed: null, shows: (slot) => slot === 'falls' || (slot === 'runs' ? !!shown?.runs : !!shown?.pictures[slot]), redraw(state) {
    shown = state; this.changed?.();
    for (const { data } of Object.values(state.pictures)) if (data && !images.has(data)) { const image = new Image(); images.set(data, image); image.onload = draw; image.src = data; }
    draw();
  } };
}
