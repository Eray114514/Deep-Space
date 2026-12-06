// Convert the Megascans plants of src/plant-catalog.js (downloaded from Fab
// into assets-src/megascans/plants/) into the packages the game loads.
//
//   node tools/import-megascans-plant.mjs            every plant in the catalogue
//   node tools/import-megascans-plant.mjs <id> ...   only these
//
// A download is a set of FBX files, one for each plant of the scan at each
// level of detail, and atlases of its leaves. Blender (5.x, headless; set
// BLENDER if it is not on the path) gathers the meshes; this script chooses
// which to keep and packs them with the maps.
//
// Output goes to assets/fab/plant/, which is not in the repository: Megascans
// may not be redistributed on their own. Each plant is one GLB of the game's
// own making. Its meshes are named v<variant>_l<level>: level 0 is the plant
// at arm's length, the last level two crossed pictures of it for the distance,
// and some plants have a lighter mesh between. Normals lean upward, so a frond
// is lit as part of a plant rather than as a card; vertex colours darken the
// base, where a plant shades itself. Two materials: `leaf` (the atlas, opacity
// in its alpha) and `far` (the picture atlas). manifest.json lists the plants.
// tools/publish-megascans.mjs uploads the directory to the asset site.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { MeshoptSimplifier } from 'meshoptimizer';
import { PLANTS } from '../src/plant-catalog.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sources = path.join(root, 'assets-src', 'megascans', 'plants');
const work = path.join(sources, '_glb');           // what Blender gathered, kept between runs
const out = path.join(root, 'assets', 'fab', 'plant');
const wanted = process.argv.slice(2);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
await MeshoptSimplifier.ready;
await mkdir(out, { recursive: true });
await mkdir(work, { recursive: true });
const manifestFile = path.join(out, 'manifest.json');
const manifest = JSON.parse(await readFile(manifestFile, 'utf8').catch(() => '{"plants":{}}'));

const FAR_TEXTURE = 512;      // edge of the far picture atlas
const BLENDER_SCRIPT = path.join(root, 'tools', 'blender', 'plant_fbx_to_glb.py');

function blender() {
  if (process.env.BLENDER) return process.env.BLENDER;
  const home = 'C:/Program Files/Blender Foundation';
  if (process.platform === 'win32' && existsSync(home)) {
    for (const version of ['Blender 5.3', 'Blender 5.2', 'Blender 5.1', 'Blender 5.0']) {
      const exe = path.join(home, version, 'blender.exe');
      if (existsSync(exe)) return exe;
    }
  }
  return 'blender';
}

async function gathered(plant) {
  const file = path.join(work, `${plant.id}.glb`);
  const script = await stat(BLENDER_SCRIPT);
  const have = await stat(file).catch(() => null);
  if (!have || have.mtimeMs < script.mtimeMs) {
    execFileSync(blender(), ['-b', '--factory-startup', '--python', BLENDER_SCRIPT, '--', path.join(sources, plant.source), file],
      { stdio: ['ignore', 'ignore', 'inherit'] });
  }
  return io.read(file);
}

function meshData(node) {
  const primitive = node.getMesh().listPrimitives()[0];
  const m = node.getWorldMatrix();
  const position = Float32Array.from(primitive.getAttribute('POSITION').getArray());
  const normal = Float32Array.from(primitive.getAttribute('NORMAL').getArray());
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
  const uv = Float32Array.from(primitive.getAttribute('TEXCOORD_0').getArray());
  const indices = Uint32Array.from(primitive.getIndices().getArray());
  let top = 0, reach = 0, thin = 0;
  for (let i = 0; i < position.length; i += 3) {
    top = Math.max(top, position[i + 1]);
    reach = Math.max(reach, Math.hypot(position[i], position[i + 2]));
    thin = Math.max(thin, Math.abs(position[i + 2]));
  }
  return { position, normal, uv, indices, triangles: indices.length / 3, top, reach, flat: thin < 0.005 };
}

// The most detailed mesh within a budget of triangles; one that is still over
// it by half is thinned down to it.
function within(solid, budget) {
  const fit = solid.find((mesh) => mesh.triangles <= budget) ?? solid[solid.length - 1];
  if (fit.triangles <= budget * 1.5) return fit;
  const [indices] = MeshoptSimplifier.simplify(fit.indices, fit.position, 3, Math.round(budget) * 3, 0.08, []);
  return { ...fit, indices, triangles: indices.length / 3 };
}

// A plant lit card by card flickers as its fronds turn. Lean every normal
// toward the sky, and darken the base, which the plant itself shades.
function dressed(mesh, top) {
  const count = mesh.position.length / 3;
  const normal = new Float32Array(count * 3), colour = new Float32Array(count * 3);
  const tall = Math.max(top, 0.25);
  for (let i = 0; i < count; i++) {
    let nx = mesh.normal[i * 3], ny = mesh.normal[i * 3 + 1], nz = mesh.normal[i * 3 + 2];
    if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
    ny += 0.9;
    const length = Math.hypot(nx, ny, nz) || 1;
    normal[i * 3] = nx / length; normal[i * 3 + 1] = ny / length; normal[i * 3 + 2] = nz / length;
    const t = Math.min(1, Math.max(0, mesh.position[i * 3 + 1] / (tall * 0.55)));
    const shade = 0.6 + 0.4 * t * t * (3 - 2 * t);
    colour[i * 3] = colour[i * 3 + 1] = colour[i * 3 + 2] = shade;
  }
  return { ...mesh, normal, colour };
}

// The scan's own far level is one upright picture. Two of them crossed look
// like a plant from every side.
function crossed(mesh, top) {
  const count = mesh.position.length / 3;
  const position = new Float32Array(count * 6), normal = new Float32Array(count * 6), colour = new Float32Array(count * 6);
  const uv = new Float32Array(count * 4), indices = new Uint32Array(mesh.indices.length * 2);
  const tall = Math.max(top, 0.25);
  for (let copy = 0; copy < 2; copy++) {
    for (let i = 0; i < count; i++) {
      const x = mesh.position[i * 3], y = mesh.position[i * 3 + 1], z = mesh.position[i * 3 + 2], o = (copy * count + i) * 3;
      position[o] = copy ? -z : x; position[o + 1] = y; position[o + 2] = copy ? x : z;
      // outward from the stem and up: the pair is shaded as one rounded plant
      const length = Math.hypot(position[o], tall * 1.2, position[o + 2]) || 1;
      normal[o] = position[o] / length; normal[o + 1] = tall * 1.2 / length; normal[o + 2] = position[o + 2] / length;
      const t = Math.min(1, Math.max(0, y / (tall * 0.55)));
      colour[o] = colour[o + 1] = colour[o + 2] = 0.6 + 0.4 * t * t * (3 - 2 * t);
      uv[(copy * count + i) * 2] = mesh.uv[i * 2]; uv[(copy * count + i) * 2 + 1] = mesh.uv[i * 2 + 1];
    }
    for (let k = 0; k < mesh.indices.length; k++) indices[copy * mesh.indices.length + k] = mesh.indices[k] + copy * count;
  }
  return { position, normal, colour, uv, indices, triangles: indices.length / 3 };
}

const linear = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };

// Colour with the opacity map as its alpha. No texel is left wholly clear:
// an encoder is free to throw away the colour of one that is, and the colour
// beside a leaf's edge is what its smaller mips are made of.
async function atlas(directory, files, billboard, edge) {
  const find = (suffix) => {
    const name = files.find((file) => new RegExp(`_2K_${billboard ? 'Billboard_' : ''}${suffix}\\.(jpg|png)$`, 'i').test(file));
    if (!name) throw new Error(`${directory}: no ${billboard ? 'Billboard_' : ''}${suffix} map`);
    return path.join(directory, name);
  };
  // a plant's opacity map is a colour picture with the mask in its red alone, its billboard's a grey one
  const [colour, alpha] = await Promise.all([
    sharp(find('BaseColor')).resize(edge, edge, { kernel: 'lanczos3' }).removeAlpha().toColourspace('srgb').raw().toBuffer(),
    sharp(find('Opacity')).resize(edge, edge, { kernel: 'lanczos3' }).extractChannel(0).raw().toBuffer(),
  ]);
  const rgba = Buffer.alloc(edge * edge * 4);
  const mean = [0, 0, 0];
  let counted = 0;
  for (let i = 0; i < edge * edge; i++) {
    rgba[i * 4] = colour[i * 3]; rgba[i * 4 + 1] = colour[i * 3 + 1]; rgba[i * 4 + 2] = colour[i * 3 + 2];
    rgba[i * 4 + 3] = Math.max(1, alpha[i]);
    if (alpha[i] > 128) { for (let k = 0; k < 3; k++) mean[k] += linear(colour[i * 3 + k]); counted++; }
  }
  const image = await sharp(rgba, { raw: { width: edge, height: edge, channels: 4 } })
    .webp({ quality: 90, alphaQuality: 95, effort: 6 }).toBuffer();
  return { image, mean: mean.map((v) => +(v / Math.max(1, counted)).toFixed(4)), cover: +(counted / (edge * edge)).toFixed(3) };
}

async function convert(plant) {
  const directory = path.join(sources, plant.source);
  const files = await readdir(directory);
  const doc = await gathered(plant);
  const byVariant = new Map();
  for (const node of doc.getRoot().listNodes()) {
    const match = /^Var([A-Z]+)_LOD(\d+)$/.exec(node.getName());
    if (!match || !node.getMesh()) continue;
    if (!byVariant.has(match[1])) byVariant.set(match[1], []);
    byVariant.get(match[1]).push({ lod: Number(match[2]), ...meshData(node) });
  }
  const names = [...byVariant.keys()].sort();
  // an even pick through the scan's plants, which run from the largest to single fronds, unless the catalogue names them
  const keep = Math.min(plant.variants, names.length);
  const chosen = plant.pick ? [...plant.pick].filter((name) => names.includes(name))
    : Array.from({ length: keep }, (_, i) => names[keep === 1 ? 0 : Math.round(i * (names.length - 1) / (keep - 1))]);

  const pack = new Document();
  pack.createExtension(EXTTextureWebP).setRequired(true);
  const buffer = pack.createBuffer();
  const accessor = (type, array) => pack.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const [leafAtlas, farAtlas] = await Promise.all([atlas(directory, files, false, plant.texture), atlas(directory, files, true, FAR_TEXTURE)]);
  const material = (name, image) => pack.createMaterial(name)
    .setBaseColorTexture(pack.createTexture(name).setImage(image).setMimeType('image/webp'))
    .setAlphaMode('MASK').setAlphaCutoff(0.4).setDoubleSided(true).setMetallicFactor(0).setRoughnessFactor(1);
  const leaf = material('leaf', leafAtlas.image), far = material('far', farAtlas.image);
  const scene = pack.createScene(plant.id);
  const variants = [];
  let levelCount = 0;
  chosen.forEach((name, v) => {
    const levels = byVariant.get(name).sort((a, b) => a.lod - b.lod);
    // the scan's last level is its picture: one upright card, or for a broad plant a few
    const picture = levels[levels.length - 1];
    const solid = levels.slice(0, -1);
    if (picture.triangles > 40 || !solid.length) throw new Error(`${plant.id} Var${name}: wants meshes and a billboard`);
    const top = solid[0].top, reach = solid[0].reach;
    const near = within(solid, plant.near);
    const mid = plant.mid ? within(solid, plant.mid) : null;
    const meshes = [dressed(near, top)];
    if (mid && mid.triangles < near.triangles * 0.75) meshes.push(dressed(mid, top));
    meshes.push(picture.flat ? crossed(picture, top) : dressed(picture, top));
    levelCount = Math.max(levelCount, meshes.length);
    meshes.forEach((data, level) => {
      const primitive = pack.createPrimitive().setMaterial(level === meshes.length - 1 ? far : leaf)
        .setIndices(accessor('SCALAR', data.position.length / 3 < 65536 ? Uint16Array.from(data.indices) : data.indices))
        .setAttribute('POSITION', accessor('VEC3', data.position)).setAttribute('NORMAL', accessor('VEC3', data.normal))
        .setAttribute('TEXCOORD_0', accessor('VEC2', data.uv)).setAttribute('COLOR_0', accessor('VEC3', data.colour));
      const id = `v${v}_l${level}`;
      scene.addChild(pack.createNode(id).setMesh(pack.createMesh(id).addPrimitive(primitive)));
    });
    variants.push({ height: +top.toFixed(3), reach: +reach.toFixed(3), triangles: meshes.map((mesh) => mesh.triangles) });
  });
  const about = { variants, mean: leafAtlas.mean, farMean: farAtlas.mean, cover: leafAtlas.cover,
    height: +Math.max(...variants.map((variant) => variant.height)).toFixed(3) };
  scene.setExtras(about);
  pack.getRoot().setDefaultScene(scene);
  const glb = Buffer.from(await io.writeBinary(pack));

  // named by content, so a changed plant is never served from a stale cache
  const file = `${plant.id}.${createHash('sha1').update(glb).digest('hex').slice(0, 8)}.glb`;
  for (const old of await readdir(out)) if (old.startsWith(`${plant.id}.`)) await rm(path.join(out, old));
  await writeFile(path.join(out, file), glb);
  manifest.plants[plant.id] = { file, height: about.height, variants: variants.length, source: plant.source, name: plant.name, url: plant.url,
    converted: new Date().toISOString().slice(0, 10) };
  console.log(`✓ ${plant.id.padEnd(18)} ${chosen.join('')} ${variants.map((variant) => `${variant.height.toFixed(2)} m ${variant.triangles.join('/')}`).join(', ')}  ${(glb.length / 1048576).toFixed(2)} MiB`);
}

for (const plant of PLANTS) {
  if (wanted.length && !wanted.includes(plant.id)) continue;
  if (!existsSync(path.join(sources, plant.source))) { console.log(`- ${plant.id}: ${plant.source} is not downloaded`); continue; }
  await convert(plant).catch((error) => console.log(`✗ ${plant.id}: ${error.message}`));
}
for (const id of Object.keys(manifest.plants)) if (!PLANTS.some((plant) => plant.id === id)) delete manifest.plants[id];
await writeFile(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
