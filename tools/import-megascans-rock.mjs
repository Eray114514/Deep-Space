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
// of its top seen from above. manifest.json lists them.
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
function topGrid(position, indices, lo, hi) {
  const cell = Math.max(hi[0] - lo[0], hi[2] - lo[2]) / GRID;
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

const linear = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };

async function convert(rock) {
  const doc = await io.read(await sourceFile(rock));
  const node = doc.getRoot().listNodes().find((n) => n.getMesh());
  const primitive = node.getMesh().listPrimitives()[0];
  const { position, normal } = transformed(primitive, node.getWorldMatrix());
  const uv = Float32Array.from(primitive.getAttribute('TEXCOORD_0').getArray());
  const full = Uint32Array.from(primitive.getIndices().getArray());

  // The scan keeps its own ground at y = 0. Stand it on the middle of its footprint.
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < position.length; i++) { lo[i % 3] = Math.min(lo[i % 3], position[i]); hi[i % 3] = Math.max(hi[i % 3], position[i]); }
  const cx = (lo[0] + hi[0]) / 2, cz = (lo[2] + hi[2]) / 2;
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
  const size = hi.map((v, k) => +(v - lo[k]).toFixed(3));
  const about = { size, ground: +(-lo[1]).toFixed(3), mean: mean.map((v) => +(v / Math.max(1, counted)).toFixed(4)),
    triangles: levels.map((indices) => indices.length / 3) };
  const scene = pack.createScene(rock.id).addChild(pack.createNode(rock.id).setMesh(mesh));
  scene.setExtras({ ...about, grid: topGrid(position, levels[1], lo, hi) });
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
