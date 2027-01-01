// How one tree differs from the next of its kind and its age: how large it has
// grown, and how broad for its height. The trees of a wood are not of one size
// with a little noise on it. Most are slight, drawn up thin between their
// neighbours; a few have won the room that many have lost, and spread over them.
// In a rainforest the emergents stand twice as high as the canopy round them.
//
// One rule in two tongues: whoever asks on the processor (surface-cells.js, the
// canopy's workers) and the graphics card (vegetation-placement-wgsl.js,
// distant-trees-wgsl.js) get the same tree. No renderer imports.
import { GROVE_GROWTH } from './tree-lanes.js';
import { KINDS } from './tree-country.js';
import { STATURE_STEPS, STUNTED, TALLER, WIDER, stuntedIn } from './stand-age.js';

// Of each kind: the least and the most of its size over the tree as it was grown,
// how much rarer the large are than the slight, how much of the size goes into its
// height; then how far its breadth and its height stray from that either way, and
// how much of what a closed wood adds (GROVE_GROWTH) it gets.
const BROAD = [0.66, 1.72, 2.4, 0.64, 0.17, 0.08, 1], CONIFER = [0.78, 1.52, 1.5, 0.95, 0.16, 0.06, 1];
const EMERGENT = [1.12, 1.66, 1.2, 0.90, 0.12, 0.05, 0.25], CANOPY = [0.60, 1.80, 2.2, 0.60, 0.20, 0.08, 1];
const SLENDER = [0.74, 1.26, 1.0, 1.25, 0.10, 0.10, 1];
// (a spire keeps its shape whatever its size, a tree of open country keeps its room)
const FORM_OF = {
  poplar: SLENDER, cypress: SLENDER, spruce: CONIFER, scots: CONIFER, larch: CONIFER,
  acacia: [0.62, 1.40, 1.2, 0.60, 0.16, 0.08, 0.4], holm: [0.62, 1.40, 1.2, 0.60, 0.16, 0.08, 0.4], stonepine: [0.70, 1.34, 1.1, 0.70, 0.14, 0.07, 0.5],
  snag: [0.60, 1.40, 1.3, 1.00, 0.10, 0.16, 0.6],
  // (the arches it stands on are for a man to walk under, not for a mouse)
  stilt: [0.74, 1.42, 1.4, 0.62, 0.16, 0.10, 0.6],
  // (these divide by their age and keep their figure: the old are larger, not leaner)
  dragon: [0.66, 1.36, 1.2, 0.70, 0.12, 0.08, 0.3], bottle: [0.62, 1.34, 1.3, 0.90, 0.10, 0.10, 0.3], quiver: [0.66, 1.42, 1.3, 0.85, 0.12, 0.08, 0.4],
  groundsel: [0.70, 1.30, 1.1, 0.95, 0.08, 0.10, 0.3],
  kapok: EMERGENT, hopea: EMERGENT, fig: CANOPY, tier: CANOPY, lobed: CANOPY,
  // (a palm is anywhere between the fern under the canopy and the canopy)
  palm: [0.50, 1.16, 1.0, 1.00, 0.10, 0.08, 0.5], treefern: [0.70, 1.30, 1.0, 0.90, 0.12, 0.12, 0.6], bamboo: [0.72, 1.30, 1.0, 0.70, 0.14, 0.08, 0.6],
};
const FORMS = KINDS.map((name) => FORM_OF[name] ?? BROAD);

/**
 * @param kind   which it is, by number (tree-country.js)
 * @param crowd  how closed the wood is where it stands
 * @param lane   the tree's own rolls, 0 to 1, by number
 * @param stand  how old its stand is (statureIn); it counts only in a closed wood. Past 1 how stunted it is, wherever it stands
 * @returns its width and height over those of its species
 */
export function treeForm(kind, crowd, lane, stand = 0) {
  const low = stuntedIn(stand); if (low > 0) stand = 0;
  const [flat, short] = STUNTED.map((left) => 1 + (left - 1) * low);
  const [least, most, rare, tall, broad, high, drawn] = FORMS[kind], size = least + (most - least) * lane(3) ** rare;
  const grown = 1 + GROVE_GROWTH * drawn * crowd, old = stand * drawn * crowd;
  return { width: flat * grown * (1 + (old > 0 ? WIDER[0] : WIDER[1]) * old) * size * (1 + broad * (2 * lane(13) - 1)), height: short * grown * (1 + (old > 0 ? TALLER[0] : TALLER[1]) * old) * (1 + tall * (size - 1)) * (1.02 + high * (2 * lane(5) - 1)) };
}
// The tallest that one of a kind can be over its species
export const tallestForm = (kind) => { if (!FORMS[kind]) return 1; const [, most, , tall, , high, drawn] = FORMS[kind]; return (1 + GROVE_GROWTH * drawn) * (1 + TALLER[0] * drawn) * (1 + tall * (most - 1)) * (1.02 + high); };

const row = (values) => `vec4f(${values.map((v) => v.toFixed(3)).join(',')})`;
// (wants randomLane)
export const TREE_FORM_WGSL = /* wgsl */`
fn coverIn(kept: f32) -> f32 { return kept - 2.0 * floor(0.5 * kept); }
fn statureIn(kept: f32) -> f32 { return 2.0 * floor(0.5 * kept) / ${STATURE_STEPS}.0 - 1.0; }
const TREE_FORMS = array<vec4f, ${2 * FORMS.length}>(${FORMS.map((r) => row(r.slice(0, 4)) + ',' + row([...r.slice(4), 0])).join(',')});
fn treeForm(seed: u32, kind: u32, crowd: f32, stood: f32) -> vec2f {
  let low = max(0.0, 0.5 * (stood - 1.0) * ${STATURE_STEPS}.0 - 1.0) / 127.0; let stand = select(stood, 0.0, low > 0.0); let left = mix(vec2f(1.0), vec2f(${STUNTED.join(', ')}), low);
  let a = TREE_FORMS[2u * kind]; let b = TREE_FORMS[2u * kind + 1u];
  let size = a.x + (a.y - a.x) * pow(randomLane(seed, 3u), a.z); let grown = 1.0 + ${GROVE_GROWTH.toFixed(3)} * b.z * crowd;
  let old = stand * b.z * crowd; let aged = 1.0 + old * select(vec2f(${WIDER[1]}, ${TALLER[1]}), vec2f(${WIDER[0]}, ${TALLER[0]}), old > 0.0);
  return left * grown * aged * vec2f(size * (1.0 + b.x * (2.0 * randomLane(seed, 13u) - 1.0)), (1.0 + a.w * (size - 1.0)) * (1.02 + b.y * (2.0 * randomLane(seed, 5u) - 1.0)));
}`;
