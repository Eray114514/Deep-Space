// One button does one thing, and the same thing on foot, in flight and on whatever is ridden: node tools/padlayouttest.js
import assert from 'node:assert/strict';
globalThis.window ??= globalThis; globalThis.addEventListener ??= () => {};
const { ASSIGNABLE, PAD_ACTIONS, PAD_PRESETS, PAD_RIDES, buttonForCode, padLayout, padTable, rebindPad } = await import('../src/pad-bindings.js');

const custom = rebindPad({}, 'foot', 'jump', 'RB').bindings, layouts = { ...Object.fromEntries(Object.entries(PAD_PRESETS).map(([id, { bindings }]) => [id, bindings])), custom };
for (const [name, bindings] of Object.entries(layouts)) for (const context of [...Object.keys(PAD_ACTIONS), ...Object.keys(PAD_RIDES)]) {
  const layout = padLayout(bindings, context), used = Object.values(layout);
  assert.equal(new Set(used).size, used.length, `${name}: two things on one button, ${context}`);
  assert.ok(used.every((b) => ASSIGNABLE.includes(b)), `${name}: ${context} has something on no button`);
  assert.equal(new Set(padTable(context).map(([, code]) => code)).size, used.length, `${context}: one key twice`);
  for (const [action, code, , like] of PAD_RIDES[context] ?? []) {
    assert.equal(buttonForCode(code, context, bindings), layout[action]); if (!like) continue;
    const [ctx, same] = like.split('.'); assert.ok(same in padLayout(bindings, ctx), `${like} is no action`);
    assert.equal(layout[action], padLayout(bindings, ctx)[same], `${name}: ${context}.${action} is not where ${like} is`);
  }
}
assert.equal(padLayout({}, 'board').jump, 'Y'); assert.equal(padLayout(custom, 'board').jump, 'RB'); assert.deepEqual({ ...padLayout(custom, 'bike'), race: 'UP' }, padLayout(custom, 'board')); assert.equal(padLayout({}, 'rover').view, padLayout({}, 'flight').view);
console.log('pad layout ok');
