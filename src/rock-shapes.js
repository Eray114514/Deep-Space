// One closed loft per block. In sandstone the sections are bedding planes.
// In basalt they are steep joints, continuing from the wall over the crown.
import { Box3, BufferGeometry, Float32BufferAttribute, Vector3 } from '../vendor/three.core.js';
import { makeRng } from './rng.js';
import { TerrainSimplex } from './terrain-noise.js';

const mix = (a, b, t) => a + t * (b - a);
const signed = rand => 2 * rand() - 1;

// Sample the outer envelope on the sphere, independent of flight direction.
// Only prototypes pay this cost, never individual placements or frames.
const views = Array.from({ length: 32 }, (_, i) => {
  const y = (i + .5) / 16 - 1, r = Math.sqrt(1 - y * y);
  return new Vector3(r * Math.cos(i * 2.4), y, r * Math.sin(i * 2.4));
});
function support(vertices, dir) {
  let far = -Infinity;
  for (const v of vertices) far = Math.max(far, v.position.dot(dir));
  return far;
}

function block(rand, bedded, role) {
  const chip = role === 'scatter';
  const ledge = role === 'ledge';
  const shelf = ledge && bedded;
  const crag = role === 'cliff' || role === 'outcrop';
  const small = role === 'stone' || (bedded && role === 'ledge');
  const n = chip ? 1 : (crag ? 4 : 2) + Math.floor((small ? 1.4 : 2.4) * rand());
  const noise = new TerrainSimplex(rand);
  const dip = signed(rand) * (bedded ? .2 : .27), strike = signed(rand) * .13;
  const lean = signed(rand) * .17, rake = signed(rand) * .13;
  const slope = signed(rand) * (bedded ? .09 : .21);
  const breakSide = rand() < .5 ? 1 : -1;
  const corners = Array.from({ length: 4 }, () => ({
    width: 1.06 + .78 * rand(), tilt: .31 * signed(rand), taper: .21 * signed(rand),
  }));
  // Widths measured on either side of the centre line let a ledge project
  // on one face and weather back on the opposite face. Keep the sole broad.
  const layers = Array.from({ length: n }, () => ({
    span: .45 + 1.05 * rand(), tone: .9 + .2 * rand(),
    left: bedded ? .76 + .33 * rand() : .94 + .06 * rand(),
    right: bedded ? .71 + .38 * rand() : .52 + .65 * rand(),
    front: .71 + .39 * rand(), back: .76 + .32 * rand(),
    depth: .05 + (bedded ? .14 : .22) * rand(),
  }));
  for (const layer of layers) {
    layer.scar = .39 + .32 * rand();
    const facing = Math.PI * 2 * rand();
    layer.scarX = .69 * Math.cos(facing);
    layer.scarZ = .69 * Math.sin(facing);
    layer.grade = .22 * signed(rand);
  }
  const shoulder = crag ? .11 : .22 + .26 * rand();
  const summit = .27 + rand() * .28, other = .18 * signed(rand);
  const endSlope = .26 * signed(rand);
  const jointX = ledge ? .57 * signed(rand) : 0, jointRake = ledge ? .24 * signed(rand) : 0;
  const cleftWidth = ledge ? .25 + .16 * rand() : 0;
  const span = layers.reduce((sum, layer) => sum + layer.span, 0);
  const edges = [-1];
  for (const layer of layers) edges.push(edges.at(-1) + 2 * layer.span / span);
  edges[n] = 1;

  function sections(level) {
    // Both lips and the floor of a recess get their own rows. Fade out
    // narrow recesses before a coarse row could widen one to half a rock.
    if (level === 3) return chip ? [-1, 1] : [-1, 0, 1];
    const fractions = level === 0 ? [.075, .23, .5, .77, .925, 1]
      : level === 1 ? (n < 4 ? [.1, .5, .9, 1] : [.15, .85, 1]) : [.5, 1];
    const rows = [-1];
    for (let i = 0; i < n; i++) {
      for (const f of fractions) {
        if (level === 2 && f === 1 && i < n - 1) continue;
        rows.push(f === 1 ? edges[i + 1] : mix(edges[i], edges[i + 1], f));
      }
    }
    return rows;
  }

  function point(t, u, v, r, level) {
    let i = 0;
    while (i + 1 < n && t > edges[i + 1]) i++;
    const a = layers[i];
    const progress = (t - edges[i]) / (edges[i + 1] - edges[i]);
    const j = progress > .5 ? i + 1 : i - 1;
    const b = layers[j] ?? a, joint = layers[Math.min(i, j)] ?? a;
    const distance = Math.min(progress, 1 - progress);
    const side = u < 0 ? 'left' : 'right', end = v < 0 ? 'back' : 'front';
    const mottling = noise.noise(1.7 * u, 1.2 * t, 1.7 * v);
    const grit = noise.noise(4.4 * u, (bedded ? 6 : 3) * t, 4.4 * v);
    const wear = .069 * mottling + .033 * grit;
    // A joint opens on an exposed wall and dies out on the sheltered
    // return. Where welded, continue both surface and colour across it.
    const exposed = ledge || (!bedded && crag);
    const exposure = a === b ? 0 : Math.max(0, Math.min(1, joint.scar + (exposed ? .19 : 0) + .38 * mottling
      + u * joint.scarX + v * joint.scarZ));
    const recess = level > 1 ? 0 : exposure * Math.max(0, 1 - distance * (shelf ? 4.5 : 10)) * (level ? .76 : 1);
    const weld = .5 * (1 - 2 * distance) * (distance ? 1 - exposure : 1);
    const radius = side => mix(a[side], b[side], weld)
      - recess * (joint.depth * (exposed ? 1.35 : 1) + .5 * Math.abs(a[side] - b[side]));

    // Four oblique fracture planes remove unequal wedges from the corners
    // of a section. Extend their rays inwards to triangulate the end caps.
    const c = corners[(u > 0 ? 1 : 0) + (v > 0 ? 2 : 0)];
    const bu = Math.abs(u), bv = Math.abs(v);
    const reach = Math.max(1.04 + Math.abs(c.tilt), c.width + c.taper * t);
    const flake = Math.max(0, .74 * Math.abs(t) + .27 * breakSide * u + .08 * v - .49);
    const taper = (bedded && !shelf ? 1 : .52) * (shoulder * Math.max(0, Math.abs(t) - summit + other * t) + endSlope * t);
    const across = radius(side) + a.grade * (progress - .5) * exposure;
    const deep = radius(end);
    const sole = !bedded && u < 0;
    const groove = bedded ? 0 : Math.max(0, 1 - 6 * Math.abs(v + .25 * t + other)) * (.13 - .09 * t);
    // Cross joints breach the lip of an exposed shelf, reaching further
    // into the upper rock on one side than at the opposite return.
    const cut = ledge ? Math.max(0, 1 - Math.abs((bedded ? u : t) - jointX - jointRake * v) / cleftWidth) : 0;
    // At one end the top bed has spalled away, exposing the shelf below.
    const retreat = shelf && t > edges[1] ? Math.max(0, .51 + .67 * breakSide * u + .19 * v) : 0;
    const width = sole ? a.left + .3 * wear - .13 * flake
      : Math.max(.3, across + wear - .43 * flake - taper - groove - .43 * retreat + (bedded ? 0 : slope * t - .37 * cut));
    const depth = Math.max(.3, deep + wear - .62 * flake - .61 * taper - (.32 + .26 * v * breakSide) * cut - .22 * retreat);
    const limit = Math.max(bu / width, bv / depth,
      (bu * (1 + c.tilt) / width + bv * (1 - c.tilt) / depth) / reach);
    const radial = r ? r / mix(1.7 * Math.sqrt(u * u + v * v), limit, r) : 0;
    const s = u * radial, z = v * radial;
    // Shear the whole cut, including the joint floor. The two sides of a
    // fracture therefore keep meeting even where the crown is undercut.
    const face = noise.noise(1.4 * u, 1.4 * v, 7) * .085 + noise.noise(4 * u, 4 * v, 3) * .033;
    // Sample the cap in its own plane. Fade angular detail to zero before
    // the centre so neither the relief nor the colour forms radial spokes.
    const coarse = noise.noise(1.4 * s, 1.4 * z, 4), fine = noise.noise(3.2 * s, 3.2 * z, 3);
    const crown = .046 * coarse + .016 * fine - Math.max(0, .41 * breakSide * z + .22 * s - .11);
    const split = bedded ? cut * radial : 0;
    const p = t + (dip * s + strike * z) * (bedded ? .6 + .4 * t : 1)
      + (1 - t * t) * face * radial + t * crown - .31 * split * (1 + t);
    const x = bedded ? s + lean * p : p;
    const y = bedded ? p : s + .07 * z;
    const position = new Vector3(x, y, z + rake * p + (bedded ? 0 : lean * s));
    const grain = r === 1 ? .28 * mottling + .15 * grit : .28 * coarse + .15 * fine;
    // A broad mineral stain follows the fracture through both wall and
    // cap, independently of the tiled centimetre-scale surface normals.
    const stain = noise.noise(x*2.7, y * (bedded ? 5 : 2), position.z * 2.7);
    const dust = Math.max(0, .5 + .52*stain + .28*y);
    const shade = .21 * (1 - Math.min(1, Math.max(0, (y + 1)*2.1)));
    const light = mix(a.tone, b.tone, weld) * Math.max(.16, 1.09 + grain + .27*stain + .1*y
      - .72*recess - 1.15*groove*r*r - shade);
    const color = bedded ? [1.05 * light, (.87 + .22*dust) * light, (.69 + .38*dust) * light]
      : [(.86 + .21*dust) * light, light, (1.13 - .18*dust) * light];
    return { position, color, groups: [] };
  }

  let reference, outline;
  function build(level, vertices, faces, centre, size, middle = 0, offset = 0) {
    const rows = sections(level);
    if (level === 3 && !chip) rows[1] = middle;
    const divisions = (chip ? [5, 3, 2, 1] : crag ? [14, 7, 4, 2] : [12, ledge ? 8 : 6, 3, 2])[level];
    const box = new Box3(), first = vertices.length;
    loft(rows, divisions, bedded, faces, (t, u, v, r) => {
      const sample = point(t, u, v, r, level);
      box.expandByPoint(sample.position);
      return vertices.push(sample) - 1;
    }, offset);
    // Missing a peak at a coarse level must not shift the whole block.
    // Keep the L0 frame inside and taper the correction to each extremum.
    if (!level) reference = box;
    const span = box.getSize(new Vector3()), full = reference.getSize(new Vector3());
    const low = box.min.clone().sub(reference.min).divide(full).clampScalar(-.2, .2);
    const high = box.max.clone().sub(reference.max).divide(full).clampScalar(-.2, .2);
    const origin = new Vector3(-size.x * .5, 0, -size.z * .5).add(centre);
    for (let i = first; i < vertices.length; i++) {
      const pos = vertices[i].position.sub(box.min).divide(span);
      if (level) for (const axis of ['x', 'y', 'z']) {
        const f = pos[axis];
        pos[axis] += f * (1 - f) * ((2 - f) * low[axis] + (1 + f) * high[axis]);
      }
      pos.multiply(size).add(origin);
    }
  }
  return (level, vertices, faces, centre, size) => {
    if (chip || level !== 3) {
      build(level, vertices, faces, centre, size);
      if (!chip && level === 2) outline = views.map(dir => support(vertices, dir));
      return;
    }
    // At 48 triangles only one intermediate section remains. A fixed
    // equator often passes straight through a recess. Fit the section
    // and angular sample phase to the preceding silhouette instead.
    let best = Infinity;
    for (const middle of [0, -.32, .32]) for (const offset of [0, .27, -.27]) {
      const points = [], indices = [];
      build(level, points, indices, centre, size, middle, offset);
      let error = 0;
      for (let i = 0; i < views.length; i++) {
        const delta = support(points, views[i]) - outline[i];
        error += delta * delta;
      }
      if (error < best) {
        best = error;
        vertices.length = faces.length = 0;
        vertices.push(...points);
        faces.push(...indices);
      }
    }
  };
}

// All rings share the same ordered rays. A deep notch can shrink a ring
// without tangling its neighbours. End caps use the actual outer ring.
function loft(rows, n, bedded, faces, add, offset) {
  const count = 4 * n, axis = bedded ? 1 : 0;
  const rays = Array.from({ length: count }, (_, i) => {
    i += offset;
    if (i < 0) i += count;
    const w = 2 * (i % n) / n - 1;
    return i < n ? [1, w] : i < 2 * n ? [-w, 1] : i < 3 * n ? [-1, -w] : [w, -1];
  });
  const ring = (t, r, step = 1) => {
    const indices = [];
    for (let i = 0; i < count; i += step) indices.push(add(t, rays[i][0], rays[i][1], r));
    return indices;
  };
  const face = (a, b, c, d, chart, flip) => {
    if (flip === bedded) faces.push(a, b, c, d, chart);
    else faces.push(c, b, a, d, chart);
  };
  const contours = rows.map(t => ring(t, 1));
  for (let k = 1; k < rows.length; k++) {
    const lo = contours[k - 1], hi = contours[k];
    for (let i = 0; i < count; i++) {
      const j = (i + 1) % count;
      face(lo[i], lo[j], hi[j], hi[i], Math.floor(i / n) % 2 ? 2 : 1 - axis, false);
    }
  }
  for (const t of [-1, 1]) {
    let rim = t < 0 ? contours[0] : contours.at(-1);
    if (n === 1) {
      face(...rim, axis, t < 0);
      continue;
    }
    const rings = n < 5 ? 1 : Math.round(n / 2.5);
    // Thin the rings towards the centre to avoid long, needle-like faces.
    for (let k = rings - 1; k > 0; k--) {
      const step = k === 1 && rings > 3 ? 4 : k < 3 && 2 * k <= rings ? 2 : 1;
      const inner = ring(t, k / rings, step), skip = rim.length / inner.length;
      for (let i = 0; i < inner.length; i++) {
        const j = (i + 1) % inner.length;
        if (skip === 1) face(rim[i], rim[j], inner[j], inner[i], axis, t < 0);
        else {
          const middle = rim[2 * i + 1];
          face(rim[2 * i], middle, inner[i], -1, axis, t < 0);
          face(middle, rim[2 * j], inner[j], -1, axis, t < 0);
          face(middle, inner[j], inner[i], -1, axis, t < 0);
        }
      }
      rim = inner;
    }
    const centre = add(t, 0, 0, 0);
    for (let i = 0; i < rim.length; i++) face(rim[i], rim[(i + 1) % rim.length], centre, -1, axis, t < 0);
  }
}

function geometry(vertices, faces, bedded, offsetU, offsetV) {
  const positions = [], colors = [], uv = [], normals = [], index = [];
  const edge = new Vector3();

  function corner(id, chart, sign, normal, weight) {
    const { position, color, groups } = vertices[id];
    // Average across UV seams. Keep a second normal where a fresh fracture
    // makes a sharp edge, with softer edges on weathered sandstone.
    let group = groups.find(g => g.members.every(m => m.dot(normal) > (bedded ? .28 : .48)));
    if (!group) {
      group = { members: [], sum: new Vector3(), charts: [] };
      groups.push(group);
    }
    group.members.push(normal);
    group.sum.addScaledVector(normal, weight);
    const key = chart + (sign > 0 ? 0 : 3);
    if (group.charts[key] === undefined) {
      group.charts[key] = normals.length;
      normals.push(group.sum);
      const { x, y, z } = position;
      positions.push(x, y, z);
      colors.push(...color);
      const u = chart === 0 ? -sign * z : chart === 1 ? x : sign * x;
      const v = chart === 1 ? -sign * z : y;
      uv.push(offsetU + u / 2.5, offsetV + v / 2.5);
    }
    index.push(group.charts[key]);
  }

  function triangle(a, b, c, chart) {
    const p = vertices[a].position;
    const normal = new Vector3().subVectors(vertices[b].position, p).cross(edge.subVectors(vertices[c].position, p));
    const area = normal.length();
    normal.multiplyScalar(1 / area);
    // Keep an entire face in one metric chart unless it turns edge-on.
    // The projected area stays at least half the actual area on steep cuts.
    if (Math.abs(normal.getComponent(chart)) < .55) {
      const x = Math.abs(normal.x), y = Math.abs(normal.y), z = Math.abs(normal.z);
      chart = x > y && x > z ? 0 : y > z ? 1 : 2;
    }
    const sign = Math.sign(normal.getComponent(chart)), weight = Math.sqrt(area);
    corner(a, chart, sign, normal, weight);
    corner(b, chart, sign, normal, weight);
    corner(c, chart, sign, normal, weight);
  }

  const lengthSq = (a, b) => vertices[a].position.distanceToSquared(vertices[b].position);
  for (let i = 0; i < faces.length; i += 5) {
    const a = faces[i], b = faces[i + 1], c = faces[i + 2], d = faces[i + 3], chart = faces[i + 4];
    if (d < 0) triangle(a, b, c, chart);
    else if (lengthSq(a, c) < lengthSq(b, d)) {
      triangle(a, b, c, chart);
      triangle(a, c, d, chart);
    } else {
      triangle(a, b, d, chart);
      triangle(b, c, d, chart);
    }
  }
  const values = new Float32BufferAttribute(normals.length * 3, 3);
  for (let i = 0; i < normals.length; i++) normals[i].normalize().toArray(values.array, 3 * i);
  const mesh = new BufferGeometry();
  mesh.setIndex(index);
  mesh.setAttribute('position', new Float32BufferAttribute(positions, 3));
  mesh.setAttribute('color', new Float32BufferAttribute(colors, 3));
  mesh.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  mesh.setAttribute('normal', values);
  mesh.computeBoundingBox();
  return mesh;
}

export function buildRockShapes(asset, bedded = false) {
  const rand = makeRng('rock-shapes:1:' + (bedded ? 'beds:' : 'joints:') + asset.id);
  const [w, h, d] = asset.about.size;
  const offsetU = rand(), offsetV = rand();
  const parts = [];
  if (asset.role === 'scatter') {
    // A litter patch consists of separate chips. Keep their footprints
    // disjoint and the outermost points on the same bounds at every LOD.
    for (const x of [-1, 1]) for (const z of [-1, 1]) {
      const size = new Vector3(w * (.22 + .26 * rand()), h * (x === z ? 1 : .45 + .4 * rand()),
        d * (.21 + .27 * rand()));
      const centre = new Vector3(x * (w - size.x) / 2, 0, z * (d - size.z) / 2);
      parts.push({ build: block(rand, bedded, asset.role), size, centre });
    }
  } else {
    parts.push({ build: block(rand, bedded, asset.role), size: new Vector3(w, h, d), centre: new Vector3() });
  }
  return [0, 1, 2, 3].map(level => {
    const vertices = [], faces = [];
    for (const part of parts) part.build(level, vertices, faces, part.centre, part.size);
    return geometry(vertices, faces, bedded, offsetU, offsetV);
  });
}
