// The plants of the ground as they are drawn from thirty metres off: each a
// handful of cards, and every card the picture of a part of it, taken square on.
//
//   node tools/grow-ground-cards.mjs                 all that are sown at a distance
//   node tools/grow-ground-cards.mjs --look <dir>    and pictures of them beside the plants they stand for
//   node tools/grow-ground-cards.mjs --dir <dir>     of the plants in another folder than assets/plants/
//
// A plant's leaves are sorted by where they are and which way they lie; each
// lot gets the plane that fits it best and is drawn on it as it stands. So a
// fern keeps its fronds, each where it is and as it leans, from every side and
// from overhead: two crossed pictures of the whole were a line from above.
//
// Reads assets/plants/ (tools/grow-ground-plants.mjs) and writes there too: one
// picture for all of them, and one table (src/plant-cards.js reads it). The
// same plants always give the same cards.
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { EXTTextureWebP } from '@gltf-transform/extensions';
import sharp from 'sharp';
import { makeRng } from '../src/rng.js';
import { CARD_KINDS, CARD_TIERS } from '../src/plant-cards.js';
import { clamp, picture, Sheet, viewFrom } from './ground-plants/sheet.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), args = process.argv.slice(2), plantsDir = args.indexOf('--dir') >= 0 ? path.resolve(args[args.indexOf('--dir') + 1]) : path.join(root, 'assets', 'plants');
const lookAt = args.indexOf('--look') >= 0 ? path.resolve(args[args.indexOf('--look') + 1]) : null;
const WIDTH = 2048, GAP = 5, CUT = 0.38;
const io = new NodeIO().registerExtensions([EXTTextureWebP]);
const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => toLinear(i / 255));

// The smaller copies of a picture whose colour is held times its cover.
function smaller(levels) {
  levels.length = 1;
  while (Math.min(levels.at(-1).w, levels.at(-1).h) > 1) {
    const from = levels.at(-1), lw = from.w >> 1, lh = from.h >> 1, next = new Float32Array(lw * lh * 4);
    for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) for (let c = 0; c < 4; c++) {
      const a = (y * 2 * from.w + x * 2) * 4 + c, b = a + from.w * 4;
      next[(y * lw + x) * 4 + c] = (from.px[a] + from.px[a + 4] + from.px[b] + from.px[b + 4]) / 4;
    }
    levels.push({ px: next, w: lw, h: lh });
  }
  return levels;
}
// A picture that has been written, as picture() reads one.
async function sheetOf(image) {
  const { data, info } = await sharp(Buffer.from(image)).ensureAlpha().raw().toBuffer({ resolveWithObject: true }), { width: w, height: h } = info, px = new Float32Array(w * h * 4);
  for (let o = 0; o < px.length; o += 4) { const a = data[o + 3] / 255; for (let c = 0; c < 3; c++) px[o + c] = LINEAR[data[o + c]] * a; px[o + 3] = a; }
  return { levels: smaller([{ px, w, h }]) };
}

async function plantsOf(file) {
  const document = await io.read(file), variants = []; let leaf = null;
  for (const node of document.getRoot().listNodes()) {
    const match = /^v(\d+)_l0$/.exec(node.getName()); if (!match) continue;
    const primitive = node.getMesh().listPrimitives()[0], read = (name) => Float32Array.from(primitive.getAttribute(name).getArray());
    leaf ??= primitive.getMaterial().getBaseColorTexture().getImage();
    variants[Number(match[1])] = { p: read('POSITION'), n: read('NORMAL'), uv: read('TEXCOORD_0'), c: read('COLOR_0'), i: Array.from(primitive.getIndices().getArray()) };
  }
  return { variants, sheet: await sheetOf(leaf) };
}

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// The axes of a lot of points by how far they spread, the widest first (Jacobi).
function axesOf(m) {
  const a = [[m[0], m[1], m[2]], [m[1], m[3], m[4]], [m[2], m[4], m[5]]], v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 12; sweep++) for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
    if (Math.abs(a[p][q]) < 1e-14) continue;
    const t0 = (a[q][q] - a[p][p]) / (2 * a[p][q]), t = Math.sign(t0 || 1) / (Math.abs(t0) + Math.sqrt(t0 * t0 + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
    for (let k = 0; k < 3; k++) { const x = a[k][p], y = a[k][q]; a[k][p] = c * x - s * y; a[k][q] = s * x + c * y; }
    for (let k = 0; k < 3; k++) { const x = a[p][k], y = a[q][k]; a[p][k] = c * x - s * y; a[q][k] = s * x + c * y; }
    for (let k = 0; k < 3; k++) { const x = v[k][p], y = v[k][q]; v[k][p] = c * x - s * y; v[k][q] = s * x + c * y; }
  }
  return [0, 1, 2].sort((i, j) => a[j][j] - a[i][i]).map((i) => ({ axis: unit([v[0][i], v[1][i], v[2][i]]), spread: Math.sqrt(Math.max(0, a[i][i])) }));
}

// The leaves of a plant in so many lots, each as flat as may be.
function lots(mesh, many, rng) {
  const T = mesh.i.length / 3, mid = new Float32Array(T * 3), way = new Float32Array(T * 3), area = new Float32Array(T); let size = 0;
  for (let t = 0; t < T; t++) {
    const P = [0, 1, 2].map((k) => { const i = mesh.i[t * 3 + k] * 3; return [mesh.p[i], mesh.p[i + 1], mesh.p[i + 2]]; }), n = cross(P[1].map((v, k) => v - P[0][k]), P[2].map((v, k) => v - P[0][k])), l = Math.hypot(...n), s = n[1] < 0 ? -1 : 1;
    area[t] = l / 2; for (let k = 0; k < 3; k++) { mid[t * 3 + k] = (P[0][k] + P[1][k] + P[2][k]) / 3; way[t * 3 + k] = s * n[k] / (l || 1); }
    size = Math.max(size, Math.hypot(mid[t * 3], mid[t * 3 + 2]), mid[t * 3 + 1] * 0.8);
  }
  const own = new Int16Array(T), scale = 1 / (0.42 * size), near = (t, L) => {
    const d = [0, 1, 2].map((k) => (mid[t * 3 + k] - L.at[k]) * scale), off = dot(d, L.n), turn = 1 - Math.abs(way[t * 3] * L.n[0] + way[t * 3 + 1] * L.n[1] + way[t * 3 + 2] * L.n[2]);
    return dot(d, d) + 7 * off * off + 0.55 * turn;
  };
  // from leaves far from one another
  const first = (t) => ({ at: [mid[t * 3], mid[t * 3 + 1], mid[t * 3 + 2]], n: [way[t * 3], way[t * 3 + 1], way[t * 3 + 2]] });
  const draw = (weight) => { let sum = 0; for (let t = 0; t < T; t++) sum += weight(t); let r = rng() * sum; for (let t = 0; t < T; t++) if ((r -= weight(t)) <= 0) return t; return T - 1; };
  let best = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    const L = [first(draw((t) => area[t]))], least = new Float32Array(T).fill(Infinity);
    while (L.length < many) { const last = L.at(-1); for (let t = 0; t < T; t++) least[t] = Math.min(least[t], near(t, last)); L.push(first(draw((t) => area[t] * least[t]))); }
    let cost = 0;
    for (let turn = 0; turn < 24; turn++) {
      cost = 0;
      for (let t = 0; t < T; t++) { let b = Infinity; for (let k = 0; k < L.length; k++) { const d = near(t, L[k]); if (d < b) { b = d; own[t] = k; } } cost += b * area[t]; }
      for (let k = 0; k < L.length; k++) {
        let w = 0; const at = [0, 0, 0], m = [0, 0, 0, 0, 0, 0], turned = [0, 0, 0];
        for (let t = 0; t < T; t++) if (own[t] === k) { w += area[t]; for (let j = 0; j < 3; j++) { at[j] += mid[t * 3 + j] * area[t]; turned[j] += way[t * 3 + j] * area[t]; } }
        if (!w) { L[k] = first(draw((t) => area[t] * near(t, L[own[t]]))); continue; }
        for (let j = 0; j < 3; j++) at[j] /= w;
        for (let t = 0; t < T; t++) if (own[t] === k) { const d = [mid[t * 3] - at[0], mid[t * 3 + 1] - at[1], mid[t * 3 + 2] - at[2]], a = area[t] / w; m[0] += d[0] * d[0] * a; m[1] += d[0] * d[1] * a; m[2] += d[0] * d[2] * a; m[3] += d[1] * d[1] * a; m[4] += d[1] * d[2] * a; m[5] += d[2] * d[2] * a; }
        const axes = axesOf(m); let n = axes[2].axis;
        // a lot as thick as it is wide has no plane of its own: it lies as its leaves do
        if (axes[2].spread > 0.55 * axes[1].spread) n = unit(turned);
        if (n[1] < 0) n = n.map((v) => -v);
        L[k] = { at, n, long: axes[0].axis };
      }
    }
    if (!best || cost < best.cost) best = { cost, L, own: own.slice() };
  }
  return best.L.map((lot, k) => ({ ...lot, own: Array.from({ length: T }, (_, t) => t).filter((t) => best.own[t] === k), mid, area })).filter(({ own: list }) => list.length);
}

// One lot on its plane: where the card lies, its picture, and which way its corners face.
function cardOf(mesh, sheet, lot, perMetre) {
  const { n } = lot; let right = unit(lot.long.map((v, k) => v - n[k] * dot(lot.long, n))); if (!Number.isFinite(right[0])) right = unit(cross([0, 1, 0.01], n));
  const up = cross(n, right), part = { p: mesh.p, uv: mesh.uv, c: mesh.c, i: lot.own.flatMap((t) => [mesh.i[t * 3], mesh.i[t * 3 + 1], mesh.i[t * 3 + 2]]) };
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, deep = 0, w = 0;
  for (const i of part.i) { const d = [mesh.p[i * 3] - lot.at[0], mesh.p[i * 3 + 1] - lot.at[1], mesh.p[i * 3 + 2] - lot.at[2]], x = dot(d, right), y = dot(d, up); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); deep += dot(d, n); w++; }
  const mid = [(x0 + x1) / 2, (y0 + y1) / 2], at = lot.at.map((v, k) => v + right[k] * mid[0] + up[k] * mid[1] + n[k] * deep / w);
  const width = Math.max(2, Math.ceil((x1 - x0) * perMetre) + 1), height = Math.max(2, Math.ceil((y1 - y0) * perMetre) + 1);
  let shot = picture(part, sheet, { right, up, forward: n, centre: at, scale: perMetre }, width, height, 4, CUT);
  // only as much of it as there is something on
  const { sw, sh } = shot; let l = sw, r = 0, t = sh, b = 0; for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (shot.on[y * sw + x]) { l = Math.min(l, x); r = Math.max(r, x + 1); t = Math.min(t, y); b = Math.max(b, y + 1); }
  if (r <= l) return null;
  const S = shot.ss, L = Math.floor(l / S), R = Math.ceil(r / S), T = Math.floor(t / S), B = Math.ceil(b / S), W = R - L, H = B - T, cut = { w: W, h: H, ss: S, sw: W * S, sh: H * S, on: new Uint8Array(W * S * H * S), rgb: new Float32Array(W * S * H * S * 3) };
  for (let y = 0; y < cut.sh; y++) for (let x = 0; x < cut.sw; x++) { const from = (y + T * S) * sw + x + L * S, to = y * cut.sw + x; if (!shot.on[from]) continue; cut.on[to] = 1; for (let c = 0; c < 3; c++) cut.rgb[to * 3 + c] = shot.rgb[from * 3 + c]; }
  const across = [(L - width / 2) / perMetre, (R - width / 2) / perMetre], over = [(height / 2 - T) / perMetre, (height / 2 - B) / perMetre];
  const corners = [[0, 1], [1, 1], [1, 0], [0, 0]].map(([a, d]) => {
    const p = at.map((v, k) => v + right[k] * across[a] + up[k] * over[d]), face = [0, 0, 0], reach = 0.45 * Math.hypot(x1 - x0, y1 - y0);
    for (const tri of lot.own) {
      const o = tri * 3, near = Math.exp(-(((lot.mid[o] - p[0]) ** 2 + (lot.mid[o + 1] - p[1]) ** 2 + (lot.mid[o + 2] - p[2]) ** 2) / (reach * reach)) * 2) * lot.area[tri];
      for (let k = 0; k < 3; k++) { const i = mesh.i[o + k] * 3; for (let j = 0; j < 3; j++) face[j] += mesh.n[i + j] * near; }
    }
    return { p, n: unit(face), a, d };
  });
  return { shot: cut, corners, w: W, h: H };
}

// What someone standing off sees of a plant, or of its cards: how much of the view it fills, and its colour.
function seenFrom(mesh, sheet, reach, height, cut) {
  const found = [];
  for (const [y, turns] of [[0.12, 3], [0.6, 3], [1.4, 1]]) for (let k = 0; k < turns; k++) {
    const a = 0.4 + k * 2.1, shot = picture(mesh, sheet, viewFrom([Math.cos(a), y, Math.sin(a)], [0, height / 2, 0], 60 / Math.max(reach, height / 2)), 140, 140, 1, cut); let count = 0; const mean = [0, 0, 0];
    for (let o = 0; o < shot.on.length; o++) if (shot.on[o]) { count++; for (let c = 0; c < 3; c++) mean[c] += shot.rgb[o * 3 + c]; }
    found.push({ cover: count / (140 * 140), mean: mean.map((v) => v / Math.max(1, count)), shot });
  }
  return found;
}
const meanOf = (found) => { const all = found.reduce((s, f) => s + f.cover, 0); return [0, 1, 2].map((c) => found.reduce((s, f) => s + f.mean[c] * f.cover, 0) / all); };

const spare = await mkdtemp(path.join(os.tmpdir(), 'ground-cards-')), manifest = JSON.parse(await readFile(path.join(plantsDir, 'manifest.json'), 'utf8'));
// (one that the game draws from a scan near by is grown for this alone)
const grown = CARD_KINDS.filter(({ id }) => !manifest.plants[id]).map(({ id }) => id);
if (grown.length) execFileSync(process.execPath, [path.join(root, 'tools', 'grow-ground-plants.mjs'), '--out', spare, ...grown], { stdio: 'ignore' });
const files = { ...Object.fromEntries((await readdir(spare)).filter((f) => f.endsWith('.glb')).map((f) => [f.split('.')[0], path.join(spare, f)])), ...Object.fromEntries(Object.entries(manifest.plants).map(([id, { file }]) => [id, path.join(plantsDir, file)])) };

const models = [], pieces = [];
for (const [kind, { id, size }] of CARD_KINDS.entries()) {
  const { variants, sheet } = await plantsOf(files[id]);
  variants.forEach((mesh, variant) => {
    let reach = 0, height = 0; for (let k = 0; k < mesh.p.length; k += 3) { reach = Math.max(reach, Math.hypot(mesh.p[k], mesh.p[k + 2])); height = Math.max(height, mesh.p[k + 1]); }
    CARD_TIERS.forEach(({ cards, texels }, tier) => {
      const rng = makeRng(`ground-card:${id}:${variant}:${tier}`), list = lots(mesh, cards, rng).map((lot) => cardOf(mesh, sheet, lot, texels * size)).filter(Boolean);
      const model = { kind, variant, tier, list, mesh, sheet, reach, height, id }; models.push(model); for (const card of list) pieces.push(card);
    });
  });
  console.log(`${id.padEnd(17)} ${variants.length} plants in cards`);
}

// All pictures on one sheet, the highest first, row by row
pieces.sort((a, b) => b.h - a.h || b.w - a.w); let x = GAP, y = GAP, row = 0;
for (const piece of pieces) { if (x + piece.w + GAP > WIDTH) { x = GAP; y += row + GAP; row = 0; } piece.x = x; piece.y = y; x += piece.w + GAP; row = Math.max(row, piece.h); }
const HEIGHT = Math.ceil((y + row + GAP) / 256) * 256, atlas = new Sheet(WIDTH, HEIGHT, 4);
for (const piece of pieces) atlas.place(piece.shot, piece.x, piece.y);
atlas.finish();

// Every plant to the colour of the one it stands for, and as much of the view filled
const meshOf = ({ list }, tint = [1, 1, 1]) => {
  const out = { p: [], uv: [], c: [], i: [] };
  for (const card of list) { const base = out.p.length / 3; for (const { p, a, d } of card.corners) { out.p.push(...p); out.uv.push((card.x + a * card.w) / WIDTH, (card.y + d * card.h) / HEIGHT); out.c.push(...tint); } out.i.push(base, base + 1, base + 2, base, base + 2, base + 3); }
  return out;
};
// (a pixel of a card is drawn or not by a throw of the dice, so that a blade thinner than a texel is not lost: beyond in scatter-wgsl.js)
const report = {}, dice = makeRng('ground-card:dice'), thrown = { valueOf: () => 0.04 + 0.92 * dice() }, filled = (found) => found.reduce((s, f) => s + f.cover, 0);
for (const model of models) { model.real = seenFrom(model.mesh, model.sheet, model.reach, model.height, CUT); model.gain = 1; }
for (let turn = 0; turn < 3; turn++) {
  for (const model of models) {
    const gain = clamp(filled(model.real) / filled(seenFrom(meshOf(model), atlas, model.reach, model.height, thrown)), 0.7, 1.8), { px } = atlas.levels[0]; model.gain *= gain;
    for (const card of model.list) for (let j = card.y; j < card.y + card.h; j++) for (let i = card.x; i < card.x + card.w; i++) { const o = (j * WIDTH + i) * 4, k = px[o + 3] > 0 ? Math.min(1, px[o + 3] * gain) / px[o + 3] : 0; for (let c = 0; c < 4; c++) px[o + c] *= k; }
  }
  smaller(atlas.levels);
}
for (const model of models) {
  const { reach, height, id, tier, real } = model, cards = seenFrom(meshOf(model), atlas, reach, height, thrown);
  const a = meanOf(real), b = meanOf(cards); model.tint = a.map((v, c) => clamp(v / b[c], 0.6, 1.7));
  // seen level, from half above and from overhead: how much of it there is to see, over the plant itself
  const fills = [[0, 3], [3, 6], [6, 7]].map(([from, to]) => cards.slice(from, to).reduce((s, f) => s + f.cover, 0) / real.slice(from, to).reduce((s, f) => s + f.cover, 0));
  (report[`${id} ${tier}`] ??= []).push({ fills, tint: model.tint, gain: model.gain, cards: model.list.length });
}
for (const [name, list] of Object.entries(report)) console.log(`${name.padEnd(20)} ${list.map(({ cards, fills, tint, gain }) => `${cards}(${gain.toFixed(1)}): ${fills.map((v) => v.toFixed(2)).join('/')} x${tint.map((v) => v.toFixed(2)).join(',')}`).join('  ')}`);

const words = []; let first = 0;
const table = models.map((model) => { const at = first; first += model.list.length; return { id: model.id, variant: model.variant, tier: model.tier, first: at, cards: model.list.length, tint: model.tint.map((v) => +v.toFixed(4)), reach: +model.reach.toFixed(3), height: +model.height.toFixed(3) }; });
for (const { list } of models) for (const card of list) for (const { p, n, a, d } of card.corners) words.push(p[0], p[1], p[2], (card.x + a * card.w) / WIDTH, n[0], n[1], n[2], (card.y + d * card.h) / HEIGHT);
const bytes = Buffer.from(Float32Array.from(words).buffer), { image } = await atlas.encode(86), named = (label, data, end) => `${label}.${createHash('sha1').update(data).digest('hex').slice(0, 8)}.${end}`;
const file = named('cards', bytes, 'bin'), sheetFile = named('cards', image, 'webp');
for (const old of await readdir(plantsDir)) if (/^cards\..*\.(bin|webp)$/.test(old) && old !== file && old !== sheetFile) await unlink(path.join(plantsDir, old));
await writeFile(path.join(plantsDir, file), bytes); await writeFile(path.join(plantsDir, sheetFile), image);
manifest.cards = { file, picture: sheetFile, models: table }; await writeFile(path.join(plantsDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`${models.length} models, ${first} cards, ${WIDTH} x ${HEIGHT}, ${(image.length / 1024).toFixed(0)} KB + ${(bytes.length / 1024).toFixed(0)} KB`);

if (lookAt) {
  await mkdir(lookAt, { recursive: true }); const N = 420, toByte = (v) => Math.round(clamp(v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055) * 255);
  for (const { id } of CARD_KINDS) {
    const own = models.filter((m) => m.id === id && m.variant < 2), tiles = [];
    own.forEach((model) => {
      const rowAt = model.variant * 2; for (const [k, direction] of [[1, 0.12, 0.3], [0.7, 0.75, 0.6], [0.1, 1, 0.1]].entries()) {
        const view = () => viewFrom(direction, [0, model.height / 2, 0], N * 0.46 / Math.max(model.reach, model.height / 2)), shots = model.tier === 0 ? [[picture(model.mesh, model.sheet, view(), N, N, 2, CUT), 0]] : []; shots.push([picture(meshOf(model, model.tint), atlas, view(), N, N, 2, thrown), model.tier + 1]);
        for (const [shot, column] of shots) tiles.push({ shot, x: column * 3 + k, y: rowAt / 2 });
      }
    });
    const W = 9 * N, H = 2 * N, out = Buffer.alloc(W * H * 3, 150);
    for (const { shot, x: tx, y: ty } of tiles) for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { let n = 0; const c = [0, 0, 0]; for (let q = 0; q < 4; q++) { const s = (j * 2 + (q >> 1)) * shot.sw + i * 2 + (q & 1); if (shot.on[s]) { n++; for (let k = 0; k < 3; k++) c[k] += shot.rgb[s * 3 + k]; } } if (n) { const o = ((ty * N + j) * W + tx * N + i) * 3; for (let k = 0; k < 3; k++) out[o + k] = toByte(c[k] / n * 2.2) * n / 4 + 150 * (1 - n / 4); } }
    await sharp(out, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 88 }).toFile(path.join(lookAt, `${id}.jpg`));
  }
  await sharp(image).png().toFile(path.join(lookAt, 'sheet.png'));
}
await rm(spare, { recursive: true, force: true });
