// How much of the sun, and of the sky, gets to a place past the mountain itself: the shade a cliff
// throws on the shelf below is what tells from above how deep that lies, and it is too far off there
// for the shadow map. A thread runs this file too (see the end of it).
import { solid as bare, clamp, smooth, CLIFFS, GORGE, SECTIONS } from './course.js';

const { hypot, max, min, cos, sin, PI } = Math, S = (() => { const l = hypot(-.66, .50, .30); return [-.66 / l, .50 / l, .30 / l]; })(), flat = hypot(S[0], S[2]), sx = S[0] / flat, sz = S[2] / flat, rise = S[1] / flat;
export function lightAt(x, y, z, out, k) {
  const d = -z, walls = d > CLIFFS[0].d - 12 && d < GORGE.to + 30 || d > SECTIONS.face.from - 10 && d < SECTIONS.foot.to; let least = 9, shut = 0;
  for (let t = .8; t < (walls ? 62 : 40); t += walls ? max(.7, t * .11) : t * .6) least = min(least, (y + .12 + rise * t - bare(x + sx * t, z + sz * t)) / t);
  for (let i = 0; i < 4; i++) { const a = i * PI / 2 + .4; let up = 0; for (const t of [1.5, 8]) up = max(up, (bare(x + cos(a) * t, z + sin(a) * t) - y) / t); up = min(up, 3); shut += up / hypot(1, up); }
  out[k] = 255 * smooth(-.035, .045, least); out[k + 1] = 255 * clamp(1 - .85 * shut / 4, .25, 1);
}

/** Two bytes for each place. grid: { cols, near: the rows where every place is asked }; elsewhere every other one is, and what lies between has the mean. */
export function lightOver(p, grid, up = 0) {
  const n = p.length / 3, out = new Uint8Array(n * 2); if (!grid) { for (let k = 0; k < n; k++) lightAt(p[3 * k], p[3 * k + 1] + up, p[3 * k + 2], out, 2 * k); return out; }
  const { cols, near } = grid, rows = n / cols, asked = (j, i) => near[j] || (j === 0 || j === rows - 1 || !(j & 1)) && (i === 0 || i === cols - 1 || !(i & 1)), mean = (k, a, b) => { for (let c = 0; c < 2; c++) out[2 * k + c] = (out[2 * a + c] + out[2 * b + c]) / 2; };
  for (let j = 0, k = 0; j < rows; j++) for (let i = 0; i < cols; i++, k++) if (asked(j, i)) lightAt(p[3 * k], p[3 * k + 1], p[3 * k + 2], out, 2 * k);
  const whole = (j) => near[j] || j === 0 || j === rows - 1 || !(j & 1); for (let j = 0; j < rows; j++) if (whole(j)) for (let i = 1; i < cols - 1; i += 2) if (!asked(j, i)) mean(j * cols + i, j * cols + i - 1, j * cols + i + 1);
  for (let j = 1; j < rows - 1; j++) if (!whole(j)) for (let i = 0; i < cols; i++) mean(j * cols + i, (j - 1) * cols + i, (j + 1) * cols + i); return out;
}

/** Threads that work it out while the page is already up: ask(places, grid, up) gives those bytes. */
export function lightPool(many = Math.min(6, Math.max(2, (navigator.hardwareConcurrency || 4) - 2))) {
  const waits = new Map(), line = [], idle = []; let id = 0, left = 0, done = null;
  const next = () => { while (idle.length && line.length) { const w = idle.shift(), job = line.shift(); w.postMessage(job); } }, workers = Array.from({ length: many }, () => { const w = new Worker(new URL('./light.js', import.meta.url), { type: 'module' }); w.onmessage = ({ data }) => { waits.get(data.id)(data.out); waits.delete(data.id); idle.push(w); next(); if (!--left && done) { for (const k of workers) k.terminate(); done(); } }; idle.push(w); return w; });
  return { ask: (p, grid, up) => new Promise((r) => { waits.set(++id, r); left++; line.push({ id, p, grid, up }); next(); }), /** Nothing more is asked: resolved when all of it is there. */ end: () => new Promise((r) => { done = r; if (!left) { for (const k of workers) k.terminate(); r(); } }) };
}
if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope) self.onmessage = ({ data: { id, p, grid, up } }) => { const out = lightOver(p, grid, up); self.postMessage({ id, out }, [out.buffer]); };
