// Hillsides in flower from further off than a flower can be drawn: where the lupins
// and the willowherb stand (the rules with a `valley` in plant-placement.js), as a
// colour of the ground. It comes in over the distance the last of the plants thin
// out over (plant-cards.js), so that a slope keeps its colour while one flies off.
import { Vector2 } from 'three/webgpu';
import { COUNTRY, SETS, VALLEY, steps } from '../../plant-placement.js';
import { CARD_KINDS } from '../../plant-cards.js';
import { THIN } from './distant-ground-plants-wgsl.js';

const f = (v) => { const s = String(v); return /[.e]/.test(s) ? s : s + '.0'; };
const NAMED = new RegExp(`\\b(${Object.keys(COUNTRY).join('|')})\\(e\\)`, 'g'), named = (fn) => [...String(fn).matchAll(NAMED)].map((m) => m[1]);
// (the snow it is given is that of the hem)
const inWGSL = (fn) => /^\(?e\)?\s*=>\s*([\s\S]*)$/.exec(String(fn))[1].replace(/\bMath\.max\(/g, 'max(').replace(/\bsmooth\(/g, 'smoothstep(').replace(/\be\.hem\b/g, 'e.snow').replace(NAMED, 'fl_$1(e)');
// what a stand of each is seen as from far off: its spikes with some of the leaves between them, over the bare turf's own brightness
const SEEN = { hill_lupin: [0.105, 0.080, 0.148], rosebay: [0.146, 0.064, 0.118] };
const RULES = SETS.lush.map((rule, index) => ({ rule, index })).filter(({ rule }) => rule.valley);
const LAST = CARD_KINDS.find(({ id }) => id === RULES[0].rule.plant);
const used = new Set(RULES.flatMap(({ rule }) => named(rule.suit))); for (const name of used) for (const more of named(COUNTRY[name])) used.add(more);

export const FLOWERING_LAYOUT = [['uFlowerSeed', 'vec2f']];
export const floweringUniforms = (planet) => { const seed = (planet?.intSeed ?? 0) >>> 0, value = new Vector2(seed >>> 16, seed & 65535); return { uFlowerSeed: { value } }; };

export const FLOWERING_WGSL = /* wgsl */`
struct Env { wood: f32, moist: f32, snow: f32, rain: f32, t: f32, slope: f32, bank: f32, bar: f32 }
${[...used].map((name) => `fn fl_${name}(e: Env) -> f32 { return ${inWGSL(COUNTRY[name])}; }`).join('\n')}
fn flBits(v: u32) -> u32 { var x = (v ^ (v >> 16u)) * 0x7feb352du; x = (x ^ (x >> 15u)) * 0x846ca68bu; return x ^ (x >> 16u); }
fn flAt(p: vec3i, salt: u32) -> f32 { return f32(flBits((u32(p.x) * 0x8da6b343u) ^ (u32(p.y) * 0xd8163841u) ^ (u32(p.z) * 0xcb1ab31fu) ^ salt) >> 8u) / 16777216.0; }
fn flNoise(q: vec3f, salt: u32) -> f32 {
  let i = vec3i(floor(q)); let g = q - floor(q); let k = g * g * (3.0 - 2.0 * g); let o = vec2i(0, 1);
  return mix(mix(mix(flAt(i, salt), flAt(i + o.yxx, salt), k.x), mix(flAt(i + o.xyx, salt), flAt(i + o.yyx, salt), k.x), k.y),
    mix(mix(flAt(i + o.xxy, salt), flAt(i + o.yxy, salt), k.x), mix(flAt(i + o.xyy, salt), flAt(i + o.yyy, salt), k.x), k.y), k.z);
}
fn flStand(p: vec3f, salt: u32, valley: vec2f, drift: vec4f, fine: vec3f, metres: f32) -> f32 {
  let country = smoothstep(valley.x, valley.y, flNoise(p / ${f(VALLEY)}, salt ^ 0x6a09e667u)); if (country <= 0.0) { return 0.0; }
  var thick = smoothstep(drift.z, drift.w, 0.68 * flNoise(p * drift.x / 256.0, salt) + 0.32 * flNoise(p * drift.y / 256.0, salt ^ 0x5bd1e995u)); if (thick <= 0.0) { return 0.0; }
  // (its clumps are finer than a pixel soon after: then their mean)
  let near = 1.0 - smoothstep(2.0, 6.0, metres); if (near > 0.0) { thick *= mix(0.62, smoothstep(fine.y, fine.z, flNoise(p * fine.x / 256.0, salt ^ 0x2545f491u)), near); } else { thick *= 0.62; }
  return thick * country;
}
// rgb: the colour, a: how much of the ground is seen as that. p: the place at the level of the world's radius, from its middle
fn flowering(p: vec3f, e: Env, metres: f32) -> vec4f {
  let seed = (u32(U.uFlowerSeed.x) << 16u) | u32(U.uFlowerSeed.y); var all = vec4f(0.0);
${RULES.map(({ rule: r, index }) => `  { let suits = min(1.0, ${inWGSL(r.suit)});
    if (suits > 0.02) { let a = suits * flStand(p, flBits(seed ^ ${(Math.imul(index + 1, 0x3c6ef372) >>> 0)}u), vec2f(${r.valley.map(f)}), vec4f(${f(steps(r.drift[0]))}, ${f(steps(r.drift[0] * 0.29))}, ${f(r.drift[1])}, ${f(r.drift[2])}), vec3f(${f(steps(r.fine[0]))}, ${f(r.fine[1])}, ${f(r.fine[2])}), metres); all += vec4f(vec3f(${SEEN[r.plant].map(f)}) * a, a); } }`).join('\n')}
  return vec4f(all.rgb / max(all.a, 1e-4), min(all.a, 1.0));
}
// how much of it the plants themselves no longer show, \`away\` metres off (those that are left stand wider: distant-ground-plants-wgsl.js)
fn flBeyond(away: f32) -> f32 {
  let share = pow(${f(LAST.full)} / max(away, ${f(LAST.full)}), ${f(THIN.power)}); let wider = clamp(pow(share, -0.4), 1.0, ${f(THIN.widest)});
  // (between those that stand there one sees into more of them, not down to the turf)
  return 1.0 - mix(1.0, 0.2, smoothstep(14.0, 60.0, away)) * min(1.0, share * wider * wider) * (1.0 - smoothstep(${f(0.62 * LAST.end)}, ${f(LAST.end)}, away));
}
`;
