// Millimetres in the local frame of one dorsal heat exchanger. The same
// surface drives the relief mesh and the high resolution bake. Only the
// envelope is tessellated: thin fins and fasteners belong in the mip chain.
import sharp from 'sharp';

const W = 756, H = 1770, pitch = (H - 120) / 5;
const clamp = t => Math.max(0, Math.min(1, t));
const ramp = (a, b, x) => clamp((x - a) / (b - a));
const box = (x, y, w, h, cut = 0) => Math.min(w - x, h - y, w + h - x - y - cut);
const sleeve = [0.77, 0.76, 0.74], steel = [1, 0.91, 0.81], bronze = [1, 0.55, 0.22];

// Return height (relative to the Blender surface), linear reflectance, alloy.
function surface(x, y, fine) {
  const end = Math.min(y, H - y), side = Math.min(x, W - x);
  const post = Math.abs(x - 268);
  const frame = box(Math.abs(x - W / 2), Math.abs(y - H / 2), W / 2, H / 2, 45);
  const t = (y - 60) / pitch, row = Math.floor(t), f = t - row;
  const station = Math.abs(f - 0.5) * pitch;
  const cover = Math.abs(end - 222);
  const foot = Math.min(side - 6, end - 7, frame - 4);
  if (foot < 0) return [-20, 0.012, sleeve];
  if (foot < 12) return [-20 + foot * 1.75, 0.045, sleeve];
  if (foot < 18) return [1, 0.22, steel];

  // Recessed bed, with an interrupted bright machined inner edge.
  const rail = Math.min(side - 19, end - 19, frame - 17, 66 - side);
  if (rail >= 0) {
    const clip = box(Math.abs(side - 42), cover, 22, 58, 12);
    if (clip > 0) {
      const slot = Math.abs(cover - 31) < 4;
      return [24 + 14 * ramp(0, 7, clip), slot ? 0.045 : clip < 7 ? 0.49 : 0.30, x > W / 2 ? bronze : steel];
    }
    const h = 2 + 23 * ramp(0, 9, rail);
    if (fine) {
      const r = Math.hypot(side - 40, station);
      if (r < 13) return [h - (r < 7 ? 7 : 2), r < 6 ? 0.013 : r < 10 ? 0.39 : 0.04, steel];
      if (side > 54 && side < 58) return [h - 3, 0.036, sleeve];
    }
    return [h, rail < 7 ? 0.19 : 0.075, steel];
  }
  if (end < 59) {
    const h = 2 + 9 * ramp(18, 30, end) - 13 * ramp(50, 59, end);
    if (fine && Math.abs(x - 455) < 103 && Math.abs(end - 39) < 6)
      return [h - 3, x > 508 ? 0.32 : 0.034, bronze];
    return [h, end > 48 ? 0.26 : 0.079, sleeve];
  }
  if (side < 75 || end < 60) return [-13, 0.012, sleeve];

  // Keep the narrow tie bar continuous across all five banks.
  if (post < 17) {
    const h = 5 + 29 * ramp(17, 11, post);
    if (fine && station < 11 && post < 8) return [h - 2, 0.065, sleeve];
    return [h, post < 8 ? 0.14 : 0.06, steel];
  }
  const span = Math.min(post - 17, side - 75);
  const shade = 0.52 + 0.48 * ramp(0, 44, span);
  if (span < 5) return [-14, 0.008, sleeve];
  const rise = ramp(0.24, 0.30, f);
  const fall = ramp(0.86, 0.95, f);
  const crown = ramp(0.32, 0.85, f);
  const h = -17 + rise * (18 + 21 * crown) - 39 * fall;
  if (!fine) return [h];
  if (f < 0.24 || f > 0.95) {
    // Deep core. Its closely spaced secondary fins deliberately never
    // become independent triangles, even at grazing incidence.
    const rib = Math.abs((x / 13) % 1 - 0.5);
    return [-17 + 5 * ramp(0.25, 0.07, rib), (rib < 0.15 ? 0.084 : 0.012) * shade, steel];
  }
  const rib = Math.abs(f - 0.395);
  if (rib < 0.047) return [h - 4 * ramp(0.047, 0.023, rib), (rib < 0.03 ? 0.042 : 0.28) * shade, steel];
  const edge = Math.abs(f - 0.832);
  const lip = ramp(0.052, 0.026, edge);
  const tab = span < 25 && f > 0.53 && f < 0.81;
  const albedo = (0.097 + 0.077 * crown + 0.27 * lip) * (1 - 0.86 * fall) * (0.47 + 0.53 * rise);
  return [h + 4 * lip + (tab ? 4 : 0), shade * albedo * (1 + 0.026 * (row - 2)), tab ? bronze : steel];
}

async function bakeMaps(doc, material) {
  const width = 512, height = 1024;
  const dx = W / width, dy = H / height;
  const z = new Float32Array(width * height), linear = new Float32Array(z.length * 3);
  const color = Buffer.alloc(z.length * 3), normal = Buffer.alloc(z.length * 3);
  const byte = x => Math.round(clamp(x) * 255);
  const srgb = x => x < 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    const k = j * width + i;
    const [h, reflectance, alloy] = surface((i + 0.5) * dx, (j + 0.5) * dy, true);
    z[k] = h;
    for (let c = 0; c < 3; c++) linear[3 * k + c] = reflectance * alloy[c];
  }
  // Integrate the four local horizons before the texture is filtered.
  // The slot and the area under a rolled edge stay dark even when several
  // fins contribute to one pixel. Distances and elevations are both in mm.
  function horizon(k, stride, spacing, limit) {
    let m = 0;
    for (let d = 2; d <= Math.min(limit, 64); d *= 2) {
      m = Math.max(m, (z[k + d * stride] - z[k]) / (d * spacing));
    }
    return m / Math.sqrt(1 + m*m);
  }
  for (let k = 0; k < z.length; k++) {
    const x = k % width, y = Math.floor(k / width);
    const blocked = horizon(k, -1, dx, x) + horizon(k, 1, dx, width-1-x)
      + horizon(k, -width, dy, y) + horizon(k, width, dy, height-1-y);
    const visibility = Math.max(0.18, 1 - blocked * 0.24);
    for (let c = 0; c < 3; c++) color[3 * k + c] = byte(srgb(linear[3 * k + c] * visibility));
    const slopeX = ((z[k - 1] ?? z[k]) - (z[k + 1] ?? z[k])) / (2 * dx);
    const slopeY = ((z[k - width] ?? z[k]) - (z[k + width] ?? z[k])) / (2 * dy);
    const scale = 0.5 / Math.hypot(slopeX, slopeY, 1);
    normal[k*3] = byte(0.5 + slopeX * scale);
    normal[k*3+1] = byte(0.5 + slopeY * scale);
    normal[k*3+2] = byte(scale);
  }
  const texture = async (label, data) => doc.createTexture('cooler-' + label)
    .setMimeType('image/png').setImage(await sharp(data, { raw: { width, height, channels: 3 } }).png().toBuffer());
  // Warm passivated metal under the blue planetary fill.
  material.setBaseColorFactor([1, 0.78, 0.65, 1]).setMetallicFactor(0.61).setRoughnessFactor(0.425)
    .setBaseColorTexture(await texture('alloy', color)).setNormalTexture(await texture('folds', normal));
}

export async function packCooler(doc, primitive) {
  const original = primitive.getAttribute('POSITION');
  const uv = primitive.getAttribute('TEXCOORD_0');
  // Blender writes duplicated corners and reverses V. Preserve the authored
  // skew and crown rather than approximating the four panels by planes.
  const panels = new Map();
  for (let i = 0; i < original.getCount(); i++) {
    const point = original.getElement(i, []);
    const [u, v] = uv.getElement(i, []);
    const id = Math.sign(point[0]) * (point[2] > 11.15 ? 2 : 1);
    if (!panels.has(id)) panels.set(id, new Map());
    panels.get(id).set(2 * Math.round(14 * v) + u, point);
  }
  if (panels.size !== 4 || [...panels.values()].some(p => p.size !== 30))
    throw new Error('Expected four 2 × 15 spine cooler guide grids');
  const x = [0, 7, 18, 20, 28, 54, 60, 66, 75, 80, 246, 251, 257, 279, 285, 290,
    W-80, W-75, W-66, W-60, W-54, W-28, W-20, W-18, W-7, W];
  const y = [0, 7, 19, 30, 50, 59];
  for (let row = 0; row < 5; row++) {
    for (const f of [0, .24, .30, .58, .86, .95]) y.push(60 + (row + f) * pitch);
  }
  y.push(H-60, H-59, H-50, H-30, H-19, H-7, H);
  const points = [], normals = [], coords = [], paint = [], indices = [];
  for (const [id, grid] of panels) {
    const at = (u, v, c) => {
      const j = Math.min(13, Math.floor(v * 14)), t = v * 14 - j;
      const along = i => grid.get(2*j+i)[c] * (1-t) + grid.get(2*j+i+2)[c] * t;
      return along(0) * (1-u) + along(1) * u;
    };
    for (const b of y) for (const a of x) {
      const u = a / W, v = b / H, k = points.length / 3;
      points.push(at(u,v,0), at(u,v,1) + surface(a,b,false)[0] / 1000, at(u,v,2));
      // The normal map stores the full slope. Only the underlying deck
      // normal goes on the mesh, avoiding a second specular edge per fold.
      const dz = at(u,1,1) - at(u,0,1);
      const nx = -Math.sign(id) * (at(1,v,1) - at(0,v,1) + dz * 0.19 / 1.77) / 0.756;
      const nz = dz / 1.77, len = Math.hypot(nx, 1, nz);
      normals.push(nx/len, 1/len, nz/len);
      coords.push(u, v);
      paint.push(.5, 0, 0, 0);
      if (a && b) {
        const q = k - x.length;
        const pair = [q-1, q, k, q-1, k, k-1];
        indices.push(...(id > 0 ? pair : pair.reverse()));
      }
    }
  }
  const attr = (type, array) => doc.createAccessor().setBuffer(original.getBuffer()).setType(type).setArray(array);
  primitive.setIndices(attr('SCALAR', new Uint16Array(indices)));
  for (const [key, type, values] of [['POSITION','VEC3',points], ['NORMAL','VEC3',normals],
    ['TEXCOORD_0','VEC2',coords], ['COLOR_0','VEC4',paint]]) {
    primitive.setAttribute(key, attr(type, new Float32Array(values)));
  }
  await bakeMaps(doc, primitive.getMaterial());
}
