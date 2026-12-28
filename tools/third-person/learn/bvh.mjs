// A take of the 100STYLE dataset (Ian Mason, CC BY 4.0): metres, y up, -z ahead
// and x to the right, as the game has it.
import { readFileSync } from 'node:fs';
import * as THREE from '../../../vendor/three.module.js';

export const V = THREE.Vector3, Q = THREE.Quaternion;
const D = Math.PI / 180;

const AXIS = { X: new V(-1, 0, 0), Y: new V(0, 1, 0), Z: new V(0, 0, -1) }; // half way round about y: the turns about x and z go the other way

export class Take {
  constructor(path, { start = 0, stop = Infinity, unit = .01, every = 1 } = {}) {
    const lines = readFileSync(path, 'utf8').split('\n').map((l) => l.trim()), names = [], parents = [], offsets = [], stack = [], ends = {}, channels = [];
    let k = 0, end = false, now = -1;
    for (; !lines[k].startsWith('MOTION'); k++) {
      const w = lines[k].split(/\s+/);
      if (w[0] === 'ROOT' || w[0] === 'JOINT') { names.push(w[1]); parents.push(stack.at(-1) ?? -1); now = names.length - 1; end = false; }
      else if (w[0] === 'End') end = true;
      else if (w[0] === '{') stack.push(end ? -9 : now);
      else if (w[0] === '}') { stack.pop(); end = false; }
      else if (w[0] === 'OFFSET') { const v = new V(-w[1] * unit, w[2] * unit, -w[3] * unit); if (end) ends[names[now]] = v; else offsets[now] = v; }
      else if (w[0] === 'CHANNELS') for (const c of w.slice(2)) channels.push([now, c[0], c.slice(1) === 'position']);
    }
    this.names = names; this.offsets = offsets; this.ends = ends;
    this.dt = Number(lines[k + 2].split(/\s+/)[2]) * every;
    const rows = lines.slice(k + 3).filter(Boolean).slice(start, stop).filter((_, i) => i % every === 0), q = new Q();
    this.n = rows.length;
    this.at = Object.fromEntries(names.map((n) => [n, []])); this.turn = Object.fromEntries(names.map((n) => [n, []]));
    for (const row of rows) {
      const m = row.split(/\s+/), local = names.map(() => new Q()), root = new V();
      channels.forEach(([j, c, place], i) => { const x = Number(m[i]); if (!place) local[j].multiply(q.setFromAxisAngle(AXIS[c], x * D)); else if (!j) root[c.toLowerCase()] = x * unit * (c === 'Y' ? 1 : -1); });
      names.forEach((name, j) => {
        const p = names[parents[j]];
        this.at[name].push(p ? offsets[j].clone().applyQuaternion(this.turn[p].at(-1)).add(this.at[p].at(-1)) : root);
        this.turn[name].push(p ? local[j].premultiply(this.turn[p].at(-1)) : local[j]);
      });
    }
  }
}

/** Gaussian over an array of numbers, `sigma` in frames, the ends held. */
export function smooth(x, sigma) {
  const r = Math.ceil(sigma * 3), k = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-.5 * ((i - r) / sigma) ** 2)), sum = k.reduce((a, b) => a + b);
  return x.map((_, f) => { let s = 0; for (let i = -r; i <= r; i++) s += x[Math.max(0, Math.min(x.length - 1, f + i))] * k[i + r]; return s / sum; });
}
export const rate = (x, dt = 1 / 60) => x.map((_, f) => (x[Math.min(x.length - 1, f + 1)] - x[Math.max(0, f - 1)]) / dt / (Math.min(x.length - 1, f + 1) - Math.max(0, f - 1)));
export function unwrap(a) { const out = [a[0]]; for (let f = 1; f < a.length; f++) out.push(out[f - 1] + Math.atan2(Math.sin(a[f] - a[f - 1]), Math.cos(a[f] - a[f - 1]))); return out; }
export const CUT = { BR: [338, 5481], BW: [380, 8235], FR: [357, 4227], FW: [327, 7445], ID: [655, 1555], SR: [340, 3066], SW: [354, 5730], TR1: [304, 6775] };
export const take = (kind, dir = 'assets-src/mocap/100style') => new Take(`${dir}/Neutral_${kind}.bvh`, { start: CUT[kind][0], stop: CUT[kind][1] });
