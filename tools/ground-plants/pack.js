// From grown meshes to the package the game loads: the same one GLB to a plant
// as the scans come in (tools/import-megascans-plant.mjs), so the game needs
// not know which it has. Here too: how much sky each leaf sees, the pictures
// for the distance, and the levels brought to one brightness.
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import { EXTTextureWebP } from '@gltf-transform/extensions';
import { picture, Sheet, skySeen, viewFrom } from './sheet.js';
import { norm, Shape } from './shape.js';

const io = new NodeIO().registerExtensions([EXTTextureWebP]);
const copyOf = (mesh, c) => ({ p: mesh.p, uv: mesh.uv, i: mesh.i, c });

// What light a face has over a day: half of it from the sky above it, half
// from a sun forty degrees up that goes round.
function dayLight(n) {
  let sun = 0;
  for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI * 2; sun += Math.max(0, 0.766 * (n[0] * Math.cos(a) + n[2] * Math.sin(a)) + 0.643 * n[1]) / 8; }
  return 0.25 * (1 + n[1]) + 0.75 * sun;
}
// The mean colour of a plant as someone standing off sees it, and how much of the view it fills.
function seenFrom(mesh, sheet, bounds) {
  const lit = Float32Array.from(mesh.c);
  for (let k = 0; k < lit.length; k += 3) { const v = dayLight([mesh.n[k], mesh.n[k + 1], mesh.n[k + 2]]); lit[k] *= v; lit[k + 1] *= v; lit[k + 2] *= v; }
  const mean = [0, 0, 0]; let count = 0;
  for (const a of [0.4, 2.0, 3.6]) {
    const shot = picture(copyOf(mesh, lit), sheet, viewFrom([Math.cos(a) * 0.94, 0.34, Math.sin(a) * 0.94], [0, bounds.height / 2, 0], 90 / Math.max(bounds.reach, bounds.height / 2)), 200, 200, 1, 0.38);
    for (let o = 0; o < shot.on.length; o++) if (shot.on[o]) { count++; for (let c = 0; c < 3; c++) mean[c] += shot.rgb[o * 3 + c]; }
  }
  return { mean: mean.map((v) => v / Math.max(1, count)), cover: count / (3 * 200 * 200) };
}

// The plant for the distance: its own picture from two sides, crossed, and for
// one that lies low its picture from above as well.
function pictures(plants, sheet, size) {
  const far = new Sheet(...size, 3), rows = plants.length, low = plants.some((p) => p.bounds.height < p.bounds.reach * 0.55), columns = low ? 3 : 2;
  const cw = Math.floor(size[0] / columns), ch = Math.floor(size[1] / rows);
  const placed = plants.map((plant, i) => {
    const { height, reach } = plant.bounds, shape = new Shape(), views = [[[0, 0.2, 1], [1, 0, 0]], [[1, 0.2, 0], [0, 0, -1]]];
    if (low) views.push([[0, 1, 0], [1, 0, 0]]);
    views.forEach(([from, right], k) => {
      const above = k === 2, tall = above ? reach * 2 : height * 1.04, scale = Math.min((cw - 6) / (2 * reach), (ch - 6) / tall);
      const w = Math.floor(2 * reach * scale), h = Math.floor(tall * scale), view = viewFrom(from, [0, above ? 0 : height * 0.52 * 0.98, 0], scale);
      if (above) Object.assign(view, { right: [1, 0, 0], up: [0, 0, -1] });
      const shot = picture(plant.near, sheet, view, w, h, 4, 0.38), x = k * cw + 3, y = i * ch + 3;
      far.place(shot, x, y);
      const u0 = x / size[0], u1 = (x + w) / size[0], v0 = y / size[1], v1 = (y + h) / size[1], base = shape.p.length / 3;
      for (const [a, b] of [[-1, 0], [1, 0], [1, 1], [-1, 1]]) {
        const p = above ? [a * reach, height * 0.42, (1 - 2 * b) * reach] : [right[0] * a * reach, b * tall, right[2] * a * reach];
        const n = above ? [0, 1, 0] : norm([p[0], Math.max(height, 0.25) * 1.2, p[2]]);
        shape.vertex(p, n, a < 0 ? u0 : u1, b ? v0 : v1, [1, 1, 1]);
      }
      shape.i.push(base, base + 1, base + 2, base, base + 2, base + 3);
    });
    return shape;
  });
  far.finish();
  return { far, placed };
}

export async function packPlant({ id, name, sheet, plants, farSize = [512, 512], out, quality = 88, floor = 0.3, lean = 0.35, seenBy = {} }) {
  for (const plant of plants) {
    plant.bounds = plant.near.bounds();
    // (what sees the sky is asked of the finest mesh; the lighter one stands among the same leaves)
    const own = skySeen(plant.near, plant.near, sheet, seenBy), mid = plant.mid && skySeen(plant.mid, plant.near, sheet, { ...seenBy, bias: 0.03 });
    plant.near.shade(own, floor).lean(lean);
    plant.mid?.shade(mid, floor).lean(lean);
  }
  const { far, placed } = pictures(plants, sheet, farSize);
  // every level to the brightness and hue of the finest, plant by plant
  let total = [0, 0, 0];
  const report = plants.map((plant, i) => {
    const a = seenFrom(plant.near, sheet, plant.bounds), b = plant.mid && seenFrom(plant.mid, sheet, plant.bounds), c = seenFrom(placed[i], far, plant.bounds);
    if (b) plant.mid.tinted(a.mean.map((v, k) => v / Math.max(1e-6, b.mean[k])));
    placed[i].tinted(a.mean.map((v, k) => v / Math.max(1e-6, c.mean[k])));
    total = total.map((v, k) => v + a.mean[k] / plants.length);
    return { cover: [a.cover, b?.cover, c.cover].filter(Boolean).map((v) => +v.toFixed(3)) };
  });
  const [leafMap, farMap] = [await sheet.encode(quality), await far.encode(quality)];

  const pack = new Document();
  pack.createExtension(EXTTextureWebP).setRequired(true);
  const buffer = pack.createBuffer(), accessor = (type, array) => pack.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const material = (label, image) => pack.createMaterial(label).setBaseColorTexture(pack.createTexture(label).setImage(image).setMimeType('image/webp'))
    .setAlphaMode('MASK').setAlphaCutoff(0.4).setDoubleSided(true).setMetallicFactor(0).setRoughnessFactor(1);
  const leaf = material('leaf', leafMap.image), distant = material('far', farMap.image), scene = pack.createScene(id);
  const variants = plants.map((plant, v) => {
    const meshes = [plant.near, plant.mid, placed[v]].filter(Boolean);
    meshes.forEach((mesh, level) => {
      const primitive = pack.createPrimitive().setMaterial(level === meshes.length - 1 ? distant : leaf)
        .setIndices(accessor('SCALAR', mesh.p.length / 3 < 65536 ? Uint16Array.from(mesh.i) : Uint32Array.from(mesh.i)))
        .setAttribute('POSITION', accessor('VEC3', Float32Array.from(mesh.p))).setAttribute('NORMAL', accessor('VEC3', Float32Array.from(mesh.n)))
        .setAttribute('TEXCOORD_0', accessor('VEC2', Float32Array.from(mesh.uv))).setAttribute('COLOR_0', accessor('VEC3', Float32Array.from(mesh.c)));
      const label = `v${v}_l${level}`;
      scene.addChild(pack.createNode(label).setMesh(pack.createMesh(label).addPrimitive(primitive)));
    });
    return { ...(plant.drop && { drop: plant.drop }), height: +plant.bounds.height.toFixed(3), reach: +plant.bounds.reach.toFixed(3), triangles: meshes.map((mesh) => mesh.i.length / 3) };
  });
  // the light is in both means alike: what is asked of them is their ratio to the grass
  const mean = total.map((v) => +v.toFixed(4)), about = { grown: true, variants, mean, farMean: mean, cover: +leafMap.cover.toFixed(3), height: Math.max(...variants.map((v) => v.height)) };
  scene.setExtras(about);
  pack.getRoot().setDefaultScene(scene);
  const glb = Buffer.from(await io.writeBinary(pack)), file = `${id}.${createHash('sha1').update(glb).digest('hex').slice(0, 8)}.glb`;
  await mkdir(out, { recursive: true });
  for (const old of await readdir(out)) if (old.startsWith(`${id}.`) && old.endsWith('.glb') && old !== file) await unlink(path.join(out, old));
  await writeFile(path.join(out, file), glb);
  const index = path.join(out, 'manifest.json'), manifest = JSON.parse(await readFile(index, 'utf8').catch(() => '{"plants":{}}'));
  manifest.plants[id] = { file, height: about.height, variants: variants.length, name };
  manifest.plants = Object.fromEntries(Object.entries(manifest.plants).sort(([a], [b]) => (a < b ? -1 : 1)));
  await writeFile(index, JSON.stringify(manifest, null, 2) + '\n');
  console.log(`${id.padEnd(17)} ${(glb.length / 1048576).toFixed(2)} MB (${(leafMap.image.length / 1024).toFixed(0)}+${(farMap.image.length / 1024).toFixed(0)} KB pictures)  mean ${mean.join(' ')}`);
  variants.forEach((v, i) => console.log(`   ${v.height} x ${v.reach} m, ${v.triangles.join('/')} triangles, fills ${report[i].cover.join('/')}`));
  return { leafMap, farMap, about, file };
}
