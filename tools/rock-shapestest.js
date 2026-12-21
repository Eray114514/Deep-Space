// The same physical rock must survive UV splits, low grazing angles and
// changes of detail. Check the indexed geometry without a renderer or scans.
import assert from 'node:assert/strict';
import { Ray, Vector3 } from '../vendor/three.core.js';
import { buildRockShapes } from '../src/rock-shapes.js';

const directions = Array.from({ length: 48 }, (_, i) =>
  new Vector3(Math.cos(2.4 * i), 2 * i / 47 - 1, Math.sin(2.4 * i)).normalize());

function checkSurface(mesh, asset, level, creases) {
  const { position, normal, color, uv } = mesh.attributes;
  const [w, h, d] = asset.about.size, scatter = asset.role === 'scatter';
  const label = asset.id + '/L' + level;
  assert.deepEqual(mesh.boundingBox.min.toArray(), [-w / 2, 0, -d / 2].map(Math.fround), label);
  assert.deepEqual(mesh.boundingBox.max.toArray(), [w / 2, h, d / 2].map(Math.fround), label);
  assert.ok(mesh.index && mesh.index.count % 3 === 0);
  assert.ok(mesh.index.count / 3 <= [5400, 1300, 256, 48][level], label);
  for (const attr of [position, normal, color, uv]) {
    assert.equal(attr.count, position.count);
    assert.ok(attr.array.every(Number.isFinite));
  }
  assert.ok(color.array.every(v => v > 0));

  // Weld only bit-identical positions, including the two copies at a UV
  // or normal discontinuity. A tolerance could hide actual open cracks.
  const ids = new Map(), points = [], indices = [], normals = [];
  for (let i = 0; i < position.count; i++) {
    const p = new Vector3().fromBufferAttribute(position, i), key = p.toArray().join(',');
    if (!ids.has(key)) ids.set(key, points.push(p) - 1);
    indices.push(ids.get(key));
    const n = new Vector3().fromBufferAttribute(normal, i);
    assert.ok(Math.abs(n.lengthSq() - 1) < 1e-6);
    normals.push(n);
  }
  let volume = 0;
  const edges = new Map(), triangles = [], side = new Vector3();
  const idx = mesh.index.array;
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i], b = idx[i + 1], c = idx[i + 2];
    const p = points[indices[a]], q = points[indices[b]], r = points[indices[c]];
    const n = new Vector3().subVectors(q, p).cross(side.subVectors(r, p));
    const area = n.length();
    assert.ok(area > 1e-10, label + ' degenerate triangle');
    volume += p.dot(n) / 6;
    n.divideScalar(area);
    const projected = (uv.getX(b) - uv.getX(a)) * (uv.getY(c) - uv.getY(a))
      - (uv.getX(c) - uv.getX(a)) * (uv.getY(b) - uv.getY(a));
    const ratio = projected * 2.5 ** 2 / area;
    assert.ok(ratio > .54 && ratio < 1.01, label + ' stretched or inverted UVs');
    for (let j = 0; j < 3; j++) {
      const start = indices[idx[i + j]], end = indices[idx[i + (j + 1) % 3]];
      assert.ok(n.dot(normals[idx[i + j]]) > 0, label + ' inverted normal');
      const key = Math.min(start, end) * points.length + Math.max(start, end);
      const edge = edges.get(key);
      if (!edge) {
        edges.set(key, { start, n, paired: false });
        continue;
      }
      assert.ok(!edge.paired && edge.start === end, label + ' non-manifold edge');
      edge.paired = true;
      // Dominant direction of sharp folds in the middle of the front
      // and back walls, independent of tint and the vertex count.
      if (level || asset.role !== 'outcrop') continue;
      const mid = side.addVectors(points[start], points[end]).multiplyScalar(.5);
      if (Math.abs(mid.x) > .34 * w || Math.abs(mid.y / h - .5) > .32 || Math.abs(mid.z) < .16 * d) continue;
      const fold = 1 - edge.n.dot(n);
      if (fold < .35) continue;
      side.subVectors(points[start], points[end]);
      creases.x += Math.abs(side.x) / w * fold ** 2;
      creases.y += Math.abs(side.y) / h * fold ** 2;
    }
    triangles.push({ v: [p, q, r], lo: p.clone().min(q).min(r), hi: p.clone().max(q).max(r) });
  }
  assert.equal(2 * edges.size, idx.length, label + ' open seam');
  assert.equal(points.length - edges.size + idx.length / 3, scatter ? 8 : 2, label);
  assert.ok(volume > w * h * d * (scatter ? .02 : .14), label + ' inverted or hollow');
  checkIntersections(triangles, label);
  return directions.map(dir => {
    let support = -Infinity;
    for (const point of points) support = Math.max(support, point.dot(dir));
    return support;
  });
}

// Edge pairing alone cannot catch a folded cap cutting back through a lip.
function checkIntersections(triangles, label) {
  const ray = new Ray(), hit = new Vector3();
  function crosses(from, to) {
    for (let i = 0; i < 3; i++) {
      const a = from[i], b = from[(i + 1) % 3];
      if (to.includes(a) || to.includes(b)) continue;
      ray.origin.copy(a);
      ray.direction.subVectors(b, a);
      if (ray.intersectTriangle(to[0], to[1], to[2], false, hit)
        && a.distanceToSquared(hit) < ray.direction.lengthSq()) return true;
    }
    return false;
  }
  triangles.sort((a, b) => a.lo.x - b.lo.x);
  for (let i = 0; i < triangles.length; i++) {
    const a = triangles[i];
    for (let j = i + 1; j < triangles.length && triangles[j].lo.x <= a.hi.x; j++) {
      const b = triangles[j];
      if (a.hi.y < b.lo.y || a.hi.z < b.lo.z || a.lo.y > b.hi.y || a.lo.z > b.hi.z) continue;
      assert.ok(!crosses(a.v, b.v) && !crosses(b.v, a.v), label + ' self-intersection');
    }
  }
}

const farErrors = [];
for (const bedded of [true, false]) {
  const creases = new Vector3();
  for (const [id, role, size] of [
    ['s3', 'outcrop', [9, 6, 6.4]], ['s4', 'outcrop', [9, 6, 6.4]],
    [(bedded ? 'strata-' : 'joint-') + 'outcrop-77281', 'outcrop', [9, 6, 6.4]],
    ['porous_lava_rock', 'stone', [.27, .205, .377]], ['volcanic_slab', 'ledge', [3.047, .392, 2.763]],
    // Narrow lips that used to cross a simplified L1 cap in each family.
    [bedded ? 's10' : 's11', 'ledge', [6.8, 1.65, 4.3]],
    ['limestone_rubble', 'scatter', [2.884, .222, 1.317]],
  ]) {
    const asset = { id, role, about: { size } };
    const levels = buildRockShapes(asset, bedded);
    assert.equal(levels.length, 4);
    let previous;
    for (const [level, mesh] of levels.entries()) {
      const outline = checkSurface(mesh, asset, level, creases);
      if (previous) {
        assert.ok(mesh.index.count < levels[level - 1].index.count);
        const error = outline.map((v, i) => Math.abs(v - previous[i]) / Math.max(...size));
        if (level === 3 && role !== 'scatter') farErrors.push(...error);
        assert.ok(Math.max(...error) < .17 && error.reduce((a, b) => a + b) / error.length < .06,
          id + ' LOD silhouette jump at ' + level);
      }
      previous = outline;
    }
    if (role === 'stone') {
      const repeat = buildRockShapes(asset, bedded)[0];
      assert.deepEqual(repeat.index.array, levels[0].index.array);
      for (const name of Object.keys(repeat.attributes)) {
        assert.deepEqual(repeat.attributes[name].array, levels[0].attributes[name].array);
      }
      const different = buildRockShapes({ ...asset, id: 'another-stone' }, bedded)[0];
      assert.notDeepEqual(different.attributes.position.array, repeat.attributes.position.array);
    }
  }
  assert.ok(bedded ? creases.x > 1.5 * creases.y : creases.y > 1.5 * creases.x, 'fracture direction');
}
// Compare the adjacent hulls from independent directions. The original
// fixed ring scored .0195 mean / .0555 p95 on these same blocks.
farErrors.sort((a, b) => a - b);
const mean = farErrors.reduce((a, b) => a + b) / farErrors.length;
const p95 = farErrors[Math.floor(farErrors.length * .95)];
assert.ok(mean < .016 && p95 < .046, `L2/L3 support error ${mean} / ${p95}`);
console.log('L2/L3 relative support error', { mean, p95 });
console.log('PASS closed rock surfaces, fracture direction, UV density and four deterministic LODs');
