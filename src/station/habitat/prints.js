// The traveller's own photographs, in the clips of the three rails over the bench: a card each,
// of paper with a white edge, lit by what was baked into the wall behind it.
import * as THREE from 'three';
import { FINISH } from './finish-wgsl.js';

const COLUMNS = 4, CELL = [508, 360], SIZE = [2048, 1080], THICK = .0006, EDGE = 13;
const V3 = THREE.Vector3;
// The clips are filled from the middle outwards, the upper rails first
const byEye = (anchors) => Object.keys(anchors).filter((name) => /^photo\.\d+$/.test(name)).sort((a, b) => Math.abs(anchors[a].at[1] - 1.55) - Math.abs(anchors[b].at[1] - 1.55) || Math.abs(anchors[a].at[0] - 6.8) - Math.abs(anchors[b].at[0] - 6.8));

// What the wall about a place has of each group of lamps, 0..1 in the ranges of its mesh
function lightAt(mesh, at, facing, groups) {
  const { position, normal } = mesh.geometry.attributes, p = new V3(), n = new V3(), sums = Array.from({ length: groups }, () => [0, 0, 0, 0]), lights = sums.map((_, i) => mesh.geometry.getAttribute('aLight' + i)); let all = 0;
  for (let i = 0; i < position.count; i++) {
    n.fromBufferAttribute(normal, i); if (n.dot(facing) < .8) continue; p.fromBufferAttribute(position, i).applyMatrix4(mesh.userData.place); const far = p.distanceToSquared(at); if (far > .16) continue;
    const w = 1 / (far + .004); all += w; lights.forEach((a, k) => { sums[k][0] += a.getX(i) * w; sums[k][1] += a.getY(i) * w; sums[k][2] += a.getZ(i) * w; sums[k][3] += a.getW(i) * w; });
  }
  return sums.map((s) => s.map((v) => (all ? v / all : .3)));
}

/** cabin: the big mesh of the room; material(pageMap): one like it, that shows another page. */
export function prints({ cabin, anchors, groups, material }) {
  const canvas = document.createElement('canvas'); [canvas.width, canvas.height] = SIZE; const g = canvas.getContext('2d'), texture = new THREE.CanvasTexture(canvas); texture.flipY = false; texture.anisotropy = 8; texture.generateMipmaps = true; texture.minFilter = THREE.LinearMipmapLinearFilter;
  const skin = material(texture), root = new THREE.Group(); root.name = 'Tianque / photographs';
  const cards = byEye(anchors).map((name, n) => {
    const { at, look, size: [w, h] } = anchors[name], out = new V3(...look), up = new V3(0, 1, 0), right = new V3().crossVectors(up, out), middle = new V3(...at), light = lightAt(cabin, middle, out, groups);
    const position = [], normal = [], base = [], info = [], sheet = [], index = [], streams = light.map(() => []), x0 = (n % COLUMNS) * (CELL[0] + 4), y0 = Math.floor(n / COLUMNS) * CELL[1];
    const quad = (corners, way, finish) => { const o = position.length / 3; for (const [u, v, z] of corners) { const p = middle.clone().addScaledVector(right, u * w / 2).addScaledVector(up, v * h / 2).addScaledVector(out, z); position.push(p.x, p.y, p.z); normal.push(way.x, way.y, way.z); base.push(196, 192, 182, 255); info.push(FINISH[finish], 0, 0, 255); sheet.push((x0 + (u + 1) / 2 * CELL[0]) / SIZE[0] * 8192, (y0 + (1 - v) / 2 * CELL[1]) / SIZE[1] * 8192); light.forEach((l, k) => streams[k].push(...l.map((q) => Math.round(q * 255)))); } index.push(o, o + 1, o + 2, o, o + 2, o + 3); };
    // (it leans in its clip: the foot of it stands a little off the wall)
    const front = (u, v) => [u, v, THICK + .0035 * (1 - v) / 2 + .0012 * (1 - u * u)], back = (u, v) => [u, v, .0035 * (1 - v) / 2 + .0012 * (1 - u * u)], N = 6;
    for (let k = 0; k < N; k++) { const a = -1 + 2 * k / N, b = a + 2 / N, m = (a + b) / 2, way = out.clone().addScaledVector(right, .0096 * m / w).normalize(); quad([front(a, -1), front(b, -1), front(b, 1), front(a, 1)], way, 'photo'); quad([back(a, -1), back(b, -1), front(b, -1), front(a, -1)], up.clone().negate(), 'paper'); quad([front(a, 1), front(b, 1), back(b, 1), back(a, 1)], up, 'paper'); }
    for (const s of [-1, 1]) quad([back(s, -1), front(s, -1), front(s, 1), back(s, 1)], right.clone().multiplyScalar(s), 'paper');
    const G = new THREE.BufferGeometry(); G.setAttribute('position', new THREE.BufferAttribute(new Float32Array(position), 3)); G.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(normal), 3)); for (const [key, list] of [['aBase', base], ['aInfo', info], ...streams.map((s, i) => ['aLight' + i, s])]) G.setAttribute(key, new THREE.BufferAttribute(new Uint8Array(list), 4, true)); G.setAttribute('aSheet', new THREE.BufferAttribute(new Float32Array(sheet), 2)); G.setIndex(index); G.computeBoundingSphere();
    const mesh = new THREE.Mesh(G, skin); mesh.name = 'Tianque / photograph ' + n; mesh.visible = false; mesh.userData.hall = true; root.add(mesh); return { mesh, x0, y0 };
  });
  let hung = '';
  return { root, room: cards.length,
    /** photos: [{ id, thumb }], the newest first. */
    async hang(photos) {
      const list = photos.slice(0, cards.length), now = list.map(({ id }) => id).join(); if (now === hung) return; hung = now;
      const images = await Promise.all(list.map(({ thumb }) => createImageBitmap(thumb).catch(() => null))); if (now !== hung) return; g.fillStyle = '#e9e6dd'; g.fillRect(0, 0, ...SIZE);
      cards.forEach(({ mesh, x0, y0 }, n) => { const image = images[n]; mesh.visible = !!image; if (!image) return; const [w, h] = [CELL[0] - 2 * EDGE, CELL[1] - 2 * EDGE], s = Math.max(w / image.width, h / image.height), sw = w / s, sh = h / s; g.drawImage(image, (image.width - sw) / 2, (image.height - sh) / 2, sw, sh, x0 + EDGE, y0 + EDGE, w, h); image.close(); });
      texture.needsUpdate = true;
    },
    dispose() { for (const { mesh } of cards) mesh.geometry.dispose(); skin.dispose(); texture.dispose(); } };
}
