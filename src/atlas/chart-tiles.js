// The two shapes a map comes in: the six faces of a cube, laid as graphics cards
// have them, and a square sheet round one place. Shared by the thread that fills
// them and by whoever reads them.
import { LandLook } from './land-look.js';

/** Direction of a point on a face, s and t from -1 to 1. */
export function faceDirection(face, s, t, out) {
  let x, y, z;
  switch (face) {
    case 0: x = 1; y = -t; z = -s; break;
    case 1: x = -1; y = -t; z = s; break;
    case 2: x = s; y = 1; z = t; break;
    case 3: x = s; y = -1; z = -t; break;
    case 4: x = s; y = -t; z = 1; break;
    default: x = -s; y = -t; z = -1;
  }
  const k = 1 / Math.sqrt(x * x + y * y + z * z);
  out.x = x * k; out.y = y * k; out.z = z * k;
  return out;
}

/** The face and place on it that a direction points at. */
export function faceOf({ x, y, z }, out) {
  const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
  if (ax >= ay && ax >= az) { out.face = x > 0 ? 0 : 1; out.s = (x > 0 ? -z : z) / ax; out.t = -y / ax; }
  else if (ay >= az) { out.face = y > 0 ? 2 : 3; out.s = x / ay; out.t = (y > 0 ? z : -z) / ay; }
  else { out.face = z > 0 ? 4 : 5; out.s = (z > 0 ? x : -x) / az; out.t = -y / az; }
  return out;
}

/** East and north at a place; north is toward +Y, and east is where the sun comes up. */
export function compass(dir) {
  let ex = dir.z, ez = -dir.x; const k = Math.hypot(ex, ez);
  if (k < 1e-6) { ex = 0; ez = -1; } else { ex /= k; ez /= k; }
  // north = up x east: seen from outside it is up when east is to the right
  return { east: { x: ex, y: 0, z: ez }, north: { x: dir.y * ez, y: dir.z * ex - dir.x * ez, z: -dir.y * ex } };
}

const toByte = (v) => { const c = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.min(1, v) ** (1 / 2.4) - 0.055; return Math.max(0, Math.min(255, Math.round(255 * c))); };

// A generator, that whoever runs it may do something else between its rows.
// from, to: the rows that are wanted.
function* fill(look, n, metres, where, from = 0, to = n) {
  const rows = to - from, height = new Float32Array(n * rows), colour = new Uint8Array(4 * n * rows), d = { x: 0, y: 0, z: 0 };
  for (let j = from, k = 0; j < to; j++) {
    for (let i = 0; i < n; i++, k++) {
      const a = look.at(where((i + 0.5) / n * 2 - 1, (j + 0.5) / n * 2 - 1, d), metres);
      height[k] = a.h; colour[4 * k] = toByte(a.r); colour[4 * k + 1] = toByte(a.g); colour[4 * k + 2] = toByte(a.b);
      // how far it is water: the sea all of it, a river as much as it fills of the pixel
      colour[4 * k + 3] = a.water ? 255 : Math.round(170 * Math.max(0, 1 - Math.max(0, a.river) / Math.max(60, 0.6 * metres)));
    }
    if (j % 6 === 5) yield;
  }
  return { n, height, colour };
}

export async function fillFace(field, look, face, n, go) {
  const walk = fill(new LandLook(field, look), n, Math.PI / 2 * field.R / n, (s, t, d) => faceDirection(face, s, t, d)); let step;
  while (!(step = walk.next()).done) await go?.();
  return step.value;
}

/** Direction of a point on a sheet round `centre`, s and t from -1 to 1, rows running south. */
export function sheetDirection(centre, { east, north }, half, s, t, out) {
  const u = s * half, v = -t * half, x = centre.x + u * east.x + v * north.x, y = centre.y + u * east.y + v * north.y, z = centre.z + u * east.z + v * north.z;
  const k = 1 / Math.sqrt(x * x + y * y + z * z); out.x = x * k; out.y = y * k; out.z = z * k;
  return out;
}

// Land that stands tall for being looked at from near is not to stand in needles.
function soften(from, n, rows) {
  const to = new Float32Array(n * rows), at = (i, j) => from[Math.min(rows - 1, Math.max(0, j)) * n + Math.min(n - 1, Math.max(0, i))];
  for (let j = 0; j < rows; j++) for (let i = 0; i < n; i++) {
    const h = at(i, j); if (h <= 0) { to[j * n + i] = h; continue; }
    to[j * n + i] = (4 * h + 2 * (at(i - 1, j) + at(i + 1, j) + at(i, j - 1) + at(i, j + 1)) + at(i - 1, j - 1) + at(i + 1, j - 1) + at(i - 1, j + 1) + at(i + 1, j + 1)) / 16;
  }
  return to;
}

/** How many rows a sheet has that is `tall` as high as it is wide. */
export const rowsOf = (n, tall) => 2 * Math.round(n * tall / 2);

/** A sheet `span` radians from side to side, or the band `part` of the `parts` it is shared out in:
    { n, from, height, colour }. `go()` is awaited between rows; false gives it up.
    frame: which way it lies, north up where nothing is said. */
export async function fillSheet(field, look, centre, span, n, go = null, { part = 0, parts = 1, tall = 1, frame = compass(centre) } = {}) {
  const half = Math.tan(span / 2), rows = rowsOf(n, tall), over = (n - rows) / 2;
  const from = Math.floor(part * rows / parts), to = Math.floor((part + 1) * rows / parts), above = from ? 1 : 0, below = to < rows ? 1 : 0;
  const walk = fill(new LandLook(field, look), n, span * field.R / n, (s, t, d) => sheetDirection(centre, frame, half, s, t, d), over + from - above, over + to + below);
  for (;;) {
    const step = walk.next();
    if (step.done) return { n, from, height: soften(step.value.height, n, to - from + above + below).slice(above * n, (to - from + above) * n), colour: step.value.colour.slice(4 * above * n, 4 * (to - from + above) * n) };
    if (go && !await go()) return null;
  }
}
