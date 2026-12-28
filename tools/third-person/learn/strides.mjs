// Writes src/surface/explorer/stride-data.js: one stride of each way of going on
// foot, for the body the player has in the game.
//   node tools/third-person/learn/strides.mjs [--say]
//
// They are the loops of takes.bin (build.mjs), in which the left side is the
// right side half a stride on. So only the left is kept, and what is in the
// middle: each as the first few waves of a stride that begins as the left boot
// comes down. What a boot does in the air is kept by how far through it is.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Takes } from '../motion.js';

const { PI, cos, sin, round, abs } = Math, TAU = 2 * PI;
const here = (p) => fileURLToPath(new URL(p, import.meta.url)), b = readFileSync(here('../takes.bin'));
const T = new Takes(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
const WAVES = 6, STEPS = 16;
// hips 0-2, turns of hips, chest and head 3-11, the left arm 12-29, and of the
// left leg how far out, which way, and the knee
const KEEP = [...Array.from({ length: 30 }, (_, k) => k), 48, 52, 55, 56, 57];
const WAYS = { walk: ['walk .85', 'walk 1.15', 'walk 1.5'], run: ['run 2.5', 'run 3.8'], low: ['low 1'], back: ['back 1.15'] };

const out = {};
for (const [way, names] of Object.entries(WAYS)) out[way] = names.map((name) => {
  const t = T.takes.find((o) => o.name === name), left = t.stands.filter((s) => s[0] === 0 && s[1] > 0), n = round(left[1][1] - left[0][1]), from = left[0][1], pace = Number(name.split(' ')[1]);
  const duty = (left[0][2] - from) / n, metres = pace * n / T.rate;
  // every column as waves, from the frames of a whole stride
  const waves = (k) => {
    const c = [0]; for (let f = 0; f < n; f++) c[0] += T.value(t.from + round(from) + f, k) / n;
    for (let h = 1; h <= WAVES; h++) { let a = 0, d = 0; for (let f = 0; f < n; f++) { const x = T.value(t.from + round(from) + f, k), p = TAU * h * (f + round(from) - from) / n; a += x * cos(p) * 2 / n; d += x * sin(p) * 2 / n; } c.push(a, d); }
    return c;
  };
  const at = (c, p) => { let x = c[0]; for (let h = 1; h <= WAVES; h++) x += c[h * 2 - 1] * cos(TAU * h * p) + c[h * 2] * sin(TAU * h * p); return x; };
  const [z, high, pitch] = [49, 50, 51].map(waves), sign = way === 'back' ? 1 : -1;
  // over the ground: what the body goes, and the boot goes before it
  const gone = (u) => { const p = duty + u * (1 - duty); return sign * (at(z, p) - at(z, duty)) + metres * u * (1 - duty); };
  const grid = Array.from({ length: STEPS + 1 }, (_, k) => k / STEPS), all = gone(1);
  return {
    pace, duty, step: metres / 2, waves: KEEP.map(waves),
    gone: grid.map((u) => gone(u) / all), high: grid.map((u) => at(high, duty + u * (1 - duty))), swing: grid.map((u) => at(pitch, duty + u * (1 - duty))), stand: grid.map((q) => at(pitch, q * duty)),
  };
});

const whole = (list) => `[${list.map((x) => round(x * 1e4)).join()}]`;
const text = `// Written by tools/third-person/learn/strides.mjs. Not to be changed by hand.
// How people walk, run, go low and go backwards, from recordings: the
// MotionMatching gem of the Open 3D Engine (github.com/o3de/o3de, Apache-2.0 OR
// MIT) and, going backwards, the 100STYLE dataset by Ian Mason (CC BY 4.0).
// Both changed: put on another body, averaged, and made to go round.
// Numbers are ten thousandths. See strides.js.
export const WAVES = ${WAVES};
export const STRIDES = {
${Object.entries(out).map(([way, list]) => `  ${way}: [\n${list.map((o) => `    { pace: ${o.pace}, duty: ${o.duty.toFixed(3)}, step: ${o.step.toFixed(3)},\n      waves: [${o.waves.map(whole).join(',\n        ')}],\n      gone: ${whole(o.gone)},\n      high: ${whole(o.high)},\n      swing: ${whole(o.swing)},\n      stand: ${whole(o.stand)} },`).join('\n')}\n  ],`).join('\n')}
};
`;
writeFileSync(here('../../../src/surface/explorer/stride-data.js'), text);
console.log((text.length / 1024).toFixed(1), 'KB');
if (process.argv.includes('--say')) for (const [way, list] of Object.entries(out)) for (const o of list) {
  console.log(way, o.pace, 'duty', o.duty.toFixed(3), 'step', o.step.toFixed(3), 'hips', (o.waves[1][0]).toFixed(3), '+-', (Math.hypot(o.waves[1][3], o.waves[1][4]) * 100).toFixed(1), 'cm; odd waves in what is even', o.waves[1].filter((_, k) => k && ((k + 1) >> 1) % 2).reduce((s, x) => s + abs(x), 0).toFixed(4));
  for (const k of ['gone', 'high', 'swing', 'stand']) console.log('  ', k.padEnd(6), o[k].map((x) => x.toFixed(2).padStart(6)).join(''));
}
