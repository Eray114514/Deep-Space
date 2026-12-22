// Convert the Megascans rocks of src/rock-catalog.js (downloaded from Fab into
// assets-src/megascans/rocks/) into the packages the game loads.
//
//   node tools/import-megascans-rock.mjs            every rock in the catalogue
//   node tools/import-megascans-rock.mjs <id> ...   only these
//
// Output goes to assets/fab/rock/, which is not in the repository: Megascans
// may not be redistributed on their own. Each rock is one GLB of the game's
// own making: the mesh at four levels of detail (four primitives over one set
// of vertices), its maps as WebP with occlusion baked into the colour (roughness
// at half their edge: it is the map that shows least), and in
// the scene's extras what placement and collision need, a grid of the heights
// of its top seen from above. manifest.json lists them. A rock face (role
// `wall`) is turned to stand square to +z, its open edge is carried back into
// the hill it will be set in, and its grid is of its front instead.
// tools/publish-megascans.mjs uploads the directory to the asset site.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { MeshoptSimplifier } from 'meshoptimizer';
import { ROCKS } from '../src/rock-catalog.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sources = (rock) => path.join(root, 'assets-src', 'megascans', rock.dir ?? 'rocks');
const out = path.join(root, 'assets', 'fab', 'rock');
const wanted = process.argv.slice(2);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
await MeshoptSimplifier.ready;
await mkdir(out, { recursive: true });
const manifestFile = path.join(out, 'manifest.json');
const manifest = JSON.parse(await readFile(manifestFile, 'utf8').catch(() => '{"rocks":{}}'));

// share of the full mesh kept at each level, and the fewest triangles a level may have
const LODS = [[1, 0], [0.3, 400], [0.07, 120], [0.014, 36]];
const OCCLUSION = 0.6;   // how much of the scan's occlusion goes into the colour
const GRID = 40;          // cells along the longer side of the collision grid
const FACE_GRID = 96;     // the same for a rock face, which is laid several times its size

async function sourceFile(rock) {
  const at = path.join(sources(rock), rock.source);
  if (at.endsWith('.glb')) return at;
  const gltf = (await readdir(at)).find((name) => name.endsWith('.gltf'));
  if (!gltf) throw new Error(`${at}: no .gltf`);
  return path.join(at, gltf);
}

function transformed(primitive, matrix) {
  const position = Float32Array.from(primitive.getAttribute('POSITION').getArray());
  const normal = Float32Array.from(primitive.getAttribute('NORMAL').getArray());
  const m = matrix;
  for (let i = 0; i < position.length; i += 3) {
    const x = position[i], y = position[i + 1], z = position[i + 2];
    position[i] = m[0] * x + m[4] * y + m[8] * z + m[12];
    position[i + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    position[i + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
    const a = normal[i], b = normal[i + 1], c = normal[i + 2];
    const nx = m[0] * a + m[4] * b + m[8] * c, ny = m[1] * a + m[5] * b + m[9] * c, nz = m[2] * a + m[6] * b + m[10] * c;
    const length = Math.hypot(nx, ny, nz) || 1;
    normal[i] = nx / length; normal[i + 1] = ny / length; normal[i + 2] = nz / length;
  }
  return { position, normal };
}

// The top of the rock seen from above: the highest surface over each cell
// centre, in centimetres, -32768 where the rock is not under the cell.
function topGrid(position, indices, lo, hi, cells = GRID) {
  const cell = Math.max(hi[0] - lo[0], hi[2] - lo[2]) / cells;
  const nx = Math.max(1, Math.ceil((hi[0] - lo[0]) / cell)), nz = Math.max(1, Math.ceil((hi[2] - lo[2]) / cell));
  const top = new Float32Array(nx * nz).fill(-Infinity);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const ax = position[a], az = position[a + 2], bx = position[b], bz = position[b + 2], cx = position[c], cz = position[c + 2];
    const area = (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    if (Math.abs(area) < 1e-9) continue;
    const x0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - lo[0]) / cell - 0.5)), x1 = Math.min(nx - 1, Math.ceil((Math.max(ax, bx, cx) - lo[0]) / cell - 0.5));
    const z0 = Math.max(0, Math.floor((Math.min(az, bz, cz) - lo[2]) / cell - 0.5)), z1 = Math.min(nz - 1, Math.ceil((Math.max(az, bz, cz) - lo[2]) / cell - 0.5));
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) {
      const px = lo[0] + (x + 0.5) * cell, pz = lo[2] + (z + 0.5) * cell;
      const u = ((bx - px) * (cz - pz) - (cx - px) * (bz - pz)) / area;
      const v = ((cx - px) * (az - pz) - (ax - px) * (cz - pz)) / area;
      const w = 1 - u - v;
      if (u < -1e-4 || v < -1e-4 || w < -1e-4) continue;
      const y = u * position[a + 1] + v * position[b + 1] + w * position[c + 1];
      if (y > top[z * nx + x]) top[z * nx + x] = y;
    }
  }
  return { cell: +cell.toFixed(4), nx, nz, x0: +lo[0].toFixed(4), z0: +lo[2].toFixed(4),
    top: Array.from(top, (y) => Number.isFinite(y) ? Math.max(-32767, Math.min(32767, Math.round(y * 100))) : -32768) };
}

// The front of a face standing square to +z, the way topGrid sees a top.
function frontGrid(position, indices, lo, hi) {
  const turned = new Float32Array(position.length);
  for (let i = 0; i < position.length; i += 3) { turned[i] = position[i]; turned[i + 1] = position[i + 2]; turned[i + 2] = position[i + 1]; }
  const { cell, nx, nz, x0, z0, top } = topGrid(turned, indices, [lo[0], 0, lo[1]], [hi[0], 0, hi[1]], FACE_GRID);
  return { cell, nx, ny: nz, x0, y0: z0, front: top };
}

const hash = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };

// A scanned rock face is a sheet, open at the back. Stand it square to +z on
// the plane that fits it best, that plane set back until nearly all of the
// face is in front of it: z = 0 is the hillside. Its ragged edge is carried
// back into the hill, so that a piece standing proud of the slope is a block
// with sides and not a shell one can see behind.
function setFace({ position, normal }, uv, full) {
  // z = c + a x + b y over the faces that look out
  const s = new Float64Array(9), t = new Float64Array(3);
  const at = (i, k) => position[i * 3 + k];
  const facing = (i) => {
    const [a, b, c] = [full[i], full[i + 1], full[i + 2]];
    const ux = at(b, 0) - at(a, 0), uy = at(b, 1) - at(a, 1), uz = at(b, 2) - at(a, 2);
    const vx = at(c, 0) - at(a, 0), vy = at(c, 1) - at(a, 1), vz = at(c, 2) - at(a, 2);
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], length = Math.hypot(...n);
    return { a, b, c, n, length };
  };
  for (let i = 0; i < full.length; i += 3) {
    const { a, b, c, n, length } = facing(i);
    if (!length || n[2] / length < 0.2) continue;
    const row = [1, (at(a, 0) + at(b, 0) + at(c, 0)) / 3, (at(a, 1) + at(b, 1) + at(c, 1)) / 3], z = (at(a, 2) + at(b, 2) + at(c, 2)) / 3;
    for (let j = 0; j < 3; j++) { t[j] += row[j] * z * n[2]; for (let k = 0; k < 3; k++) s[j * 3 + k] += row[j] * row[k] * n[2]; }
  }
  const m = [0, 1, 2].map((r) => [s[r * 3], s[r * 3 + 1], s[r * 3 + 2], t[r]]);
  for (let k = 0; k < 3; k++) {
    const pivot = m[k][k];
    for (let j = k; j < 4; j++) m[k][j] /= pivot;
    for (let r = 0; r < 3; r++) if (r !== k) { const f = m[r][k]; for (let j = k; j < 4; j++) m[r][j] -= f * m[k][j]; }
  }
  // turn that plane's normal onto +z, by the shortest way
  const [nx, ny, nz] = ((v) => v.map((x) => x / Math.hypot(...v)))([-m[1][3], -m[2][3], 1]);
  const k = 1 / (1 + nz), R = [1 - nx * nx * k, -nx * ny * k, -nx, -nx * ny * k, 1 - ny * ny * k, -ny, nx, ny, nz];
  for (const v of [position, normal]) for (let i = 0; i < v.length; i += 3) {
    const [x, y, z] = [v[i], v[i + 1], v[i + 2]];
    for (let r = 0; r < 3; r++) v[i + r] = R[r * 3] * x + R[r * 3 + 1] * y + R[r * 3 + 2] * z;
  }
  const lo = [Infinity, Infinity], hi = [-Infinity, -Infinity], depths = [];
  for (let i = 0; i < position.length; i += 3) for (let r = 0; r < 2; r++) { lo[r] = Math.min(lo[r], position[i + r]); hi[r] = Math.max(hi[r], position[i + r]); }
  for (let i = 0; i < full.length; i += 3) {
    const { a, b, c, n, length } = facing(i);
    if (length && n[2] / length > 0.2) depths.push([(at(a, 2) + at(b, 2) + at(c, 2)) / 3, n[2]]);
  }
  depths.sort((p, q) => p[0] - q[0]);
  let behind = 0.14 * depths.reduce((sum, d) => sum + d[1], 0), k0 = 0;
  while (behind > 0) behind -= depths[k0++][1];
  const middle = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, depths[k0 - 1][0]];
  for (let i = 0; i < position.length; i++) position[i] -= middle[i % 3];

  // the open edge: edges only one triangle has, scan seams welded
  const spot = (i) => `${at(i, 0).toFixed(3)},${at(i, 1).toFixed(3)},${at(i, 2).toFixed(3)}`;
  const edges = new Map(), near = new Map();
  for (let i = 0; i < full.length; i += 3) for (let e = 0; e < 3; e++) {
    const a = full[i + e], b = full[i + (e + 1) % 3], p = spot(a), q = spot(b), id = p < q ? p + '|' + q : q + '|' + p;
    const known = edges.get(id);
    if (known) known.used++; else edges.set(id, { a, b, used: 1 });
    for (const [from, to] of [[a, b], [b, a]]) (near.get(from) ?? near.set(from, new Set()).get(from)).add(to);
  }
  const rim = [...edges.values()].filter((edge) => edge.used === 1);
  const apart = (a, b) => Math.hypot(at(a, 0) - at(b, 0), at(a, 1) - at(b, 1), at(a, 2) - at(b, 2));
  // how far in from the edge each vertex is, along the surface of its own chart
  const inside = new Float64Array(position.length / 3).fill(Infinity);
  let wave = [...new Set(rim.flatMap((edge) => [edge.a, edge.b]))];
  for (const v of wave) inside[v] = 0;
  while (wave.length) {
    const next = new Set();
    for (const v of wave) for (const w of near.get(v)) {
      const reached = inside[v] + apart(v, w);
      if (reached < inside[w] - 1e-6) { inside[w] = reached; next.add(w); }
    }
    wave = [...next];
  }
  // the scan mirrored at its edge: the texture as it is `far` metres in from there
  const mirrored = (v, far) => {
    let from = v, walked = 0;
    for (;;) {
      let best = from;
      for (const w of near.get(from)) if (inside[w] > inside[best] + 1e-6) best = w;
      const step = best === from ? 0 : apart(from, best);
      if (!step || walked + step >= far) {
        const f = step ? (far - walked) / step : 0;
        return [uv[from * 2] + (uv[best * 2] - uv[from * 2]) * f, uv[from * 2 + 1] + (uv[best * 2 + 1] - uv[from * 2 + 1]) * f];
      }
      walked += step; from = best;
    }
  };
  const width = hi[0] - lo[0], height = hi[1] - lo[1], back = 0.36 * Math.min(width, height), lean = new Map();
  rollBack(position, normal, full, spot, rim, Math.min(width, height));
  for (const { a, b } of rim) {
    const ex = at(b, 0) - at(a, 0), ey = at(b, 1) - at(a, 1), length = Math.hypot(ex, ey) || 1;
    for (const v of [a, b]) { const n = lean.get(spot(v)) ?? [0, 0]; n[0] += ey / length; n[1] -= ex / length; lean.set(spot(v), n); }
  }
  const RINGS = [[0, 0, 0], [0.34, -0.012, 0.045], [1, -0.02, 0.09]];
  const positions = [...position], normals = [...normal], uvs = [...uv], indices = [...full], ring = new Map();
  for (const v of new Set(rim.flatMap((edge) => [edge.a, edge.b]))) {
    ring.set(v, positions.length / 3);
    const [lx, ly] = ((n) => { const l = Math.hypot(...n) || 1; return [n[0] / l, n[1] / l]; })(lean.get(spot(v)));
    for (const [share, least, most] of RINGS) {
      // each ring strays its own way: a sawn-off edge is not what rock breaks to
      const stray = (least + (most - least) * hash(at(v, 0), at(v, 1), share)) * Math.min(width, height);
      positions.push(at(v, 0) + lx * stray, at(v, 1) + ly * stray, at(v, 2) - back * share);
      normals.push(lx, ly, 0);
      uvs.push(...mirrored(v, back * share * 0.7));
    }
  }
  for (const { a, b } of rim) for (let r = 0; r < RINGS.length - 1; r++) {
    const p = ring.get(a) + r, q = ring.get(b) + r;
    indices.push(q, p, p + 1, q, p + 1, q + 1);
  }
  return { position: Float32Array.from(positions), normal: Float32Array.from(normals), uv: Float32Array.from(uvs), full: Uint32Array.from(indices), sheet: full };
}

// Towards its open edge the face turns back into the hill. Broken off there it
// had a lip all round, and a wall of such pieces looked like scales.
function rollBack(position, normal, full, spot, rim, across) {
  const ids = new Map(), of = new Int32Array(position.length / 3), first = [];
  for (let i = 0; i < of.length; i++) {
    const id = spot(i);
    if (!ids.has(id)) { ids.set(id, first.length); first.push(i); }
    of[i] = ids.get(id);
  }
  const near = first.map(() => new Set()), far = new Float64Array(first.length).fill(Infinity);
  for (let i = 0; i < full.length; i += 3) for (let e = 0; e < 3; e++) {
    const a = of[full[i + e]], b = of[full[i + (e + 1) % 3]];
    near[a].add(b); near[b].add(a);
  }
  const at = (g, k) => position[first[g] * 3 + k];
  let wave = new Set(rim.flatMap((edge) => [of[edge.a], of[edge.b]]));
  for (const g of wave) far[g] = 0;
  while (wave.size) {
    const next = new Set();
    for (const g of wave) for (const to of near[g]) {
      const reached = far[g] + Math.hypot(at(g, 0) - at(to, 0), at(g, 1) - at(to, 1), at(g, 2) - at(to, 2));
      if (reached < far[to] - 1e-6) { far[to] = reached; next.add(to); }
    }
    wave = next;
  }
  const faces = () => {
    const sum = new Float64Array(first.length * 3);
    for (let i = 0; i < full.length; i += 3) {
      const [a, b, c] = [of[full[i]], of[full[i + 1]], of[full[i + 2]]];
      const u = [0, 1, 2].map((k) => at(b, k) - at(a, k)), v = [0, 1, 2].map((k) => at(c, k) - at(a, k));
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      for (const g of [a, b, c]) for (let k = 0; k < 3; k++) sum[g * 3 + k] += n[k];
    }
    for (let g = 0; g < first.length; g++) { const l = Math.hypot(sum[g * 3], sum[g * 3 + 1], sum[g * 3 + 2]) || 1; for (let k = 0; k < 3; k++) sum[g * 3 + k] /= l; }
    return sum;
  };
  const before = faces(), turned = new Float64Array(first.length);
  for (let g = 0; g < first.length; g++) { const t = Math.max(0, 1 - far[g] / (0.07 * across)); turned[g] = t * t * (3 - 2 * t); }
  for (let i = 0; i < of.length; i++) position[i * 3 + 2] -= turned[of[i]] * (position[i * 3 + 2] + 0.03 * across);
  const after = faces();
  for (let i = 0; i < of.length; i++) {
    const g = of[i], n = [0, 1, 2].map((k) => normal[i * 3 + k] + after[g * 3 + k] - before[g * 3 + k]), l = Math.hypot(...n) || 1;
    for (let k = 0; k < 3; k++) normal[i * 3 + k] = n[k] / l;
  }
}

const linear = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };

async function convert(rock) {
  const doc = await io.read(await sourceFile(rock));
  const node = doc.getRoot().listNodes().find((n) => n.getMesh());
  const primitive = node.getMesh().listPrimitives()[0];
  let { position, normal } = transformed(primitive, node.getWorldMatrix());
  let uv = Float32Array.from(primitive.getAttribute('TEXCOORD_0').getArray());
  let full = Uint32Array.from(primitive.getIndices().getArray());
  const wall = rock.role === 'wall';
  let sheet = null;
  if (wall) ({ position, normal, uv, full, sheet } = setFace({ position, normal }, uv, full));

  // The scan keeps its own ground at y = 0. Stand it on the middle of its footprint.
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < position.length; i++) { lo[i % 3] = Math.min(lo[i % 3], position[i]); hi[i % 3] = Math.max(hi[i % 3], position[i]); }
  // (a face stands on the hillside instead, at z = 0)
  const cx = wall ? 0 : (lo[0] + hi[0]) / 2, cz = wall ? 0 : (lo[2] + hi[2]) / 2;
  for (let i = 0; i < position.length; i += 3) { position[i] -= cx; position[i + 2] -= cz; }
  lo[0] -= cx; hi[0] -= cx; lo[2] -= cz; hi[2] -= cz;

  const levels = LODS.map(([share, least]) => {
    if (share === 1) return full;
    const target = Math.max(least, Math.round(full.length / 3 * share)) * 3;
    if (target >= full.length) return full;
    const [indices] = MeshoptSimplifier.simplify(full, position, 3, target, share < 0.05 ? 0.2 : 0.05, []);
    // a far level that will not come down that far by collapsing edges alone is welded down
    return indices.length > target * 1.6 ? MeshoptSimplifier.simplifySloppy(full, position, 3, null, target, 0.3)[0] : indices;
  });

  // maps
  const material = primitive.getMaterial();
  const edge = rock.texture;
  const image = (texture, channels) => sharp(Buffer.from(texture.getImage())).resize(edge, edge, { kernel: 'lanczos3' })
    .removeAlpha().toColourspace('srgb').raw().toBuffer().then((data) => ({ data, channels }));
  const [colour, orm, bump] = await Promise.all([material.getBaseColorTexture(), material.getMetallicRoughnessTexture(),
    material.getNormalTexture()].map((texture) => image(texture, 3)));
  const mean = [0, 0, 0];
  let counted = 0;
  const rough = Buffer.alloc(edge * edge * 3), half = edge / 2;
  for (let i = 0; i < edge * edge; i++) {
    const shade = 1 - OCCLUSION * (1 - orm.data[i * 3] / 255);
    // the unused corners of the atlas are black and are not stone
    const used = Math.max(colour.data[i * 3], colour.data[i * 3 + 1], colour.data[i * 3 + 2]) > 10;
    for (let k = 0; k < 3; k++) {
      const value = Math.round(colour.data[i * 3 + k] * shade);
      colour.data[i * 3 + k] = value;
      if (used) mean[k] += linear(value);
    }
    if (used) counted++;
    rough[i * 3] = 255; rough[i * 3 + 1] = orm.data[i * 3 + 1]; rough[i * 3 + 2] = 0;
  }
  const webp = (data, quality, to = edge) => sharp(data, { raw: { width: edge, height: edge, channels: 3 } })
    .resize(to, to, { kernel: 'lanczos3' }).webp({ quality, effort: 6 }).toBuffer();
  const [colourImage, roughImage, bumpImage] = await Promise.all([webp(colour.data, 88), webp(rough, 84, half), webp(bump.data, 92)]);

  // package
  const pack = new Document();
  pack.createExtension(EXTTextureWebP).setRequired(true);
  const buffer = pack.createBuffer();
  const accessor = (type, array) => pack.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const attributes = { POSITION: accessor('VEC3', position), NORMAL: accessor('VEC3', normal), TEXCOORD_0: accessor('VEC2', uv) };
  const texture = (name, data) => pack.createTexture(name).setImage(data).setMimeType('image/webp');
  const stone = pack.createMaterial(rock.id).setBaseColorTexture(texture('colour', colourImage))
    .setMetallicRoughnessTexture(texture('roughness', roughImage)).setNormalTexture(texture('normal', bumpImage))
    .setMetallicFactor(0).setRoughnessFactor(1);
  const mesh = pack.createMesh(rock.id);
  const small = position.length / 3 < 65536;
  for (const indices of levels) {
    const primitiveOut = pack.createPrimitive().setMaterial(stone).setIndices(accessor('SCALAR', small ? Uint16Array.from(indices) : indices));
    for (const [name, value] of Object.entries(attributes)) primitiveOut.setAttribute(name, value);
    mesh.addPrimitive(primitiveOut);
  }
  // a face is as deep as it stands out from the hillside
  const size = hi.map((v, k) => +(v - (wall && k === 2 ? 0 : lo[k])).toFixed(3));
  const about = { size, ground: wall ? 0 : +(-lo[1]).toFixed(3), mean: mean.map((v) => +(v / Math.max(1, counted)).toFixed(4)),
    triangles: levels.map((indices) => indices.length / 3) };
  const scene = pack.createScene(rock.id).addChild(pack.createNode(rock.id).setMesh(mesh));
  scene.setExtras({ ...about, grid: wall ? frontGrid(position, sheet, lo, hi) : topGrid(position, levels[1], lo, hi) });
  pack.getRoot().setDefaultScene(scene);
  const glb = Buffer.from(await io.writeBinary(pack));

  // named by content, so a changed rock is never served from a stale cache
  const file = `${rock.id}.${createHash('sha1').update(glb).digest('hex').slice(0, 8)}.glb`;
  for (const old of await readdir(out)) if (old.startsWith(`${rock.id}.`)) await rm(path.join(out, old));
  await writeFile(path.join(out, file), glb);
  manifest.rocks[rock.id] = { file, role: rock.role, ...about, source: rock.source, name: rock.name, url: rock.url,
    converted: new Date().toISOString().slice(0, 10) };
  console.log(`✓ ${rock.id.padEnd(26)} ${size.map((v) => v.toFixed(1)).join(' x ').padEnd(20)} ${about.triangles.join(' / ').padEnd(20)} ${(glb.length / 1048576).toFixed(2)} MiB`);
}

for (const rock of ROCKS) {
  if (wanted.length && !wanted.includes(rock.id)) continue;
  if (!existsSync(path.join(sources(rock), rock.source))) { console.log(`- ${rock.id}: ${rock.source} is not downloaded`); continue; }
  await convert(rock);
}
for (const id of Object.keys(manifest.rocks)) if (!ROCKS.some((rock) => rock.id === id)) delete manifest.rocks[id];
await writeFile(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
