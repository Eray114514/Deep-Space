// Waking up, without a browser: how the eyes open (src/waking.js), and the first morning from the
// picture at the window to the edge of the bed (src/station/opening.js).   node tools/wakingtest.js
import assert from 'node:assert/strict';
import { Waking } from '../src/waking.js';

const DT = 1 / 60;
for (const kind of ['deep', 'light']) {
  const w = new Waking(), all = Waking.seconds(kind); assert.ok(!w.on && w.open); w.shut(kind); for (let i = 0; i < 100; i++) w.update(DT); assert.equal(w.lids, 0, 'asleep until told'); assert.ok(w.on && !w.open);
  w.begin(kind); let before = w.lids, closed = 0, was = true, blur = w.blur, opened = null;
  for (let t = 0; t < all + .2; t += DT) {
    w.update(DT); assert.ok(Math.abs(w.lids - before) < .16, `${kind}: lids leap from ${before} to ${w.lids} at ${t.toFixed(2)}`); assert.ok(w.blur <= blur + 1e-9, 'it only gets clearer'); blur = w.blur; before = w.lids;
    const shut = w.lids < .02; if (shut && !was) closed++; was = shut; if (w.open && opened === null) opened = t; if (opened !== null) assert.ok(w.open && w.lids > .7, `${kind}: open, and shut again at ${t.toFixed(2)}`);
  }
  assert.ok(closed >= (kind === 'deep' ? 3 : 1), `${kind}: blinks ${closed} times`); assert.ok(!w.on && w.blur === 0 && w.twice === 0 && w.light === 1 && w.hears === 1); assert.ok(opened < all - .9, `${kind}: may be up at ${opened}`);
}

// ---- the first morning -----------------------------------------------------------------
const heard = new Map(), node = () => ({ classList: { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); } }, children: [], append(...list) { this.children.push(...list); }, remove() { this.gone = true; }, textContent: '' });
globalThis.document = { createElement: node, body: node() }; globalThis.addEventListener = (type, fn) => heard.set(type, fn); globalThis.removeEventListener = (type) => heard.delete(type); Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => pads }, configurable: true }); let pads = [];
const { Opening } = await import('../src/station/opening.js'), { FILM } = await import('../src/station/home.js');
const morning = (first) => {
  const log = [], stay = { inside: true, wants: { shade: 0 }, bed: null, picture(crew, minutes) { log.push('picture ' + minutes); this.bed = { stage: 'picture' }; }, hour(m) { log.push('hour ' + m); }, liedown(crew, { morning }) { log.push(morning ? 'lie on' : 'lie down'); this.bed = { stage: 'lying' }; } };
  const s = { log, stay, ready: false, cloaked: null, waking: new Waking(), sounds: { hears: 1, ringing: false, play: (kind) => log.push(kind), alarm(on) { this.ringing = on; } } };
  s.opening = new Opening({ waking: s.waking, sounds: s.sounds, ready: () => s.ready, cut: () => log.push('cut'), cloak: (on) => { s.cloaked = on; }, lines: () => ({ name: '瑞亚', latin: 'RHEA', place: '天阙港' }) }); s.opening.start(stay, {}, first); return s;
};
const run = (s, seconds) => { for (let t = 0; t < seconds; t += DT) s.opening.update(DT); };
{
  const s = morning(true); run(s, 3); assert.equal(s.opening.t, 0, 'behind the closed picture nothing goes by'); assert.ok(s.cloaked && s.opening.hushed && s.opening.film); s.ready = true;
  run(s, 2.5); assert.ok(s.stay.wants.shade && s.opening.title.classList.set.has('is-shown')); assert.ok(!s.sounds.ringing); run(s, 2.8); assert.ok(s.sounds.ringing && s.log.includes('hour 462'), 'the clock turns, and it rings'); assert.equal(s.opening.time.textContent, '07:42');
  run(s, FILM.seconds - 5.2); assert.ok(!s.opening.film && s.waking.lids === 0 && s.stay.bed.stage === 'lying' && s.log.includes('cut')); assert.ok(s.cloaked); assert.deepEqual([...heard.keys()].filter((type) => /keydown|pointerdown/.test(type)), []); run(s, .3); assert.ok(s.sounds.hears < .1, 'heard from far off');
  run(s, 8); assert.ok(!s.opening.hushed && s.cloaked === false); assert.ok(s.sounds.ringing); s.stay.bed.stage = 'up'; run(s, .1); assert.ok(!s.sounds.ringing, 'up is up'); run(s, 4); assert.equal(s.opening.stage, null); assert.ok(!s.waking.on && s.sounds.hears === 1);
}
{ // passed over with a key, but not with Escape; nobody gets up: it stops by itself
  const s = morning(true); s.ready = true; run(s, 1); heard.get('keydown')({ code: 'Escape', stopPropagation() {} }); assert.ok(s.opening.film); heard.get('keydown')({ code: 'Space', stopPropagation() {} }); assert.ok(!s.opening.film && s.stay.wants.shade && s.sounds.ringing); run(s, 30); assert.ok(!s.sounds.ringing); assert.equal(s.opening.stage, null);
}
{ // a button that was down before is not pressed
  const down = { buttons: [{ pressed: true }] }, up = { buttons: [{ pressed: false }] }; pads = [down]; const s = morning(true); s.ready = true; run(s, 1); assert.ok(s.opening.film); pads = [up]; run(s, .1); assert.ok(s.opening.film); pads = [null, down]; run(s, .05); assert.ok(!s.opening.film); pads = [];
}
{ const s = morning(false); s.ready = true; assert.ok(!s.opening.film && s.waking.lids === 0 && s.log.includes('lie down')); run(s, 4.5); assert.equal(s.opening.stage, null); assert.ok(!s.log.includes('breath') && s.cloaked === false); }
{ const s = morning(true); s.ready = true; run(s, 5.5); assert.ok(s.sounds.ringing); s.stay.inside = false; run(s, .05); assert.ok(!s.sounds.ringing && s.opening.stage === null && !heard.has('keydown') && s.cloaked === false); }
console.log('waking: ok');
