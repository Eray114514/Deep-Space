// What a river lays beside itself, in the ground shader's words
// (landCover in webgpu/world/materials/land-cover-wgsl.js) short of its
// smallest breaks: a strip of stones a pace or two wide nearly everywhere, and
// here and there a whole bar of them.
const ramp = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const bank = { bar: 0, bank: 0 };

/**
 * @param river metres from the water's edge
 * @param tilt rise over run
 * @returns {{bar: number, bank: number}} 1 on the stones, and 1 beside them:
 *   the strip of damp soil whose plants are the river's own. Shared, not kept.
 */
export function riverBank(p, dir, river, tilt) {
  bank.bar = bank.bank = 0;
  if (!(river < 44)) return bank;
  const x = dir.x * p.R, y = dir.y * p.R, z = dir.z * p.R;
  const a = p.fieldAt(x * 0.00041 + 5.3, y * 0.00041 + 5.3, z * 0.00041 + 5.3);
  const b = p.fieldAt(y * 0.0027 + a * 1.6, z * 0.0027 + a * 1.6, x * 0.0027 + a * 1.6);
  const reach = (1.5 + 22.5 * ramp(0.40, 0.66, b)) * (1 - ramp(0.12, 0.45, tilt));
  bank.bar = 1 - ramp(0.5 * reach, reach + 0.8, river);
  bank.bank = 1 - ramp(reach + 3, reach + 16, river);
  return bank;
}
