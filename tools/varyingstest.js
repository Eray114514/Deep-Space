// A fragment stage may take sixteen values, its facing among them, and the motion pass adds one of
// its own. One too many and the pipeline is refused: the tree or stone is simply not drawn. No browser.
//   node tools/varyingstest.js
import assert from 'node:assert/strict';
import { temporalShader } from '../src/webgpu/world/temporal-material.js';
import { buildFarFloraWGSL } from '../src/webgpu/world/materials/farflora-wgsl.js';
import { rockWGSL } from '../src/webgpu/world/materials/rock-wgsl.js';
import { buildScatterWGSL } from '../src/webgpu/world/materials/scatter-wgsl.js';
import { MOSS_SHOOT_WGSL } from '../src/webgpu/world/materials/moss-shoot-wgsl.js';

const MOST = 16, taken = (code, entry) => {
  const params = new RegExp(`fn ${entry}\\(([^)]*(?:\\([^)]*\\)[^)]*)*)\\)\\s*(?:->|\\{)`).exec(code)?.[1];
  assert.ok(params, `${entry} is there`); let n = 0;
  for (const [, type] of params.matchAll(/:\s*(\w+)/g)) {
    const body = new RegExp(`struct ${type}\\s*\\{([^}]*)\\}`).exec(code)?.[1];
    if (body) n += (body.match(/@location\(/g) ?? []).length;
  }
  return n + (params.match(/@location\(/g) ?? []).length + (params.match(/@builtin\((front_facing|sample_index|sample_mask)\)/g) ?? []).length;
};
const tier = (name, more = {}) => ({ name, lo: 0, hi: 60, shadow: true, gpuOwner: true, ...more });
const seen = [];
for (const [what, code] of [
  ['near trees', buildFarFloraWGSL(tier('near'))], ['their leaves', buildFarFloraWGSL(tier('near'), true)], ['middle trees', buildFarFloraWGSL(tier('mid', { lo: 60, hi: 200 }))],
  ['stones', rockWGSL(false)], ['coloured stones', rockWGSL(true)], ['moss', MOSS_SHOOT_WGSL],
  ['ground leaves', buildScatterWGSL(false)], ['meadow', buildScatterWGSL(false, true)], ['ferns', buildScatterWGSL(true, false, true)],
  ['shrubs', buildScatterWGSL(true, false, false, false, true)], ['their sprigs', buildScatterWGSL(true, false, false, false, true, true)],
]) for (const lighting of [false, true]) {
  const n = taken(temporalShader(code, 'vs', false, 0, [], false, false, lighting).replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ''), lighting ? 'lightingFragment' : 'temporalFragment');
  assert.ok(n > 2 && n <= MOST, `${what} take ${n} values in the ${lighting ? 'light' : 'colour'} pass, ${MOST} are allowed`); seen.push(`${what} ${n}`);
}
console.log('PASS:', [...new Set(seen)].join(', '), `of ${MOST}`);
