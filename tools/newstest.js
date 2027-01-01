// The page of what is new: everything on it is complete in both languages and has its picture, the releases
// run from new to old, a release with a new middle number is on it, and it marks what the player has not read.
import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import { NEWS, NewsRead, QUIET, later } from '../src/news.js';
import { VERSION } from '../src/version.js';

const ids = new Set(), pair = (p, where) => { assert.ok(Array.isArray(p) && p.length === 2 && p.every((s) => typeof s === 'string' && s.trim()), `${where}: both languages`); assert.ok(!/\p{Script=Han}/u.test(p[1]), `${where}: Chinese in the English`); };
for (const [i, { version, date, items, also = [] }] of NEWS.entries()) {
  assert.match(date, /^\d{4}-\d\d-\d\d$/); assert.ok(items.length, `${version}: nothing to show`);
  if (i) { assert.ok(later(NEWS[i - 1].version, version), `${version} is out of its order`); assert.ok(date <= NEWS[i - 1].date, `${version}: its day`); }
  for (const { id, pic, title, text, how } of items) {
    assert.ok(!ids.has(id), `${id} twice`); ids.add(id); pair(title, id); pair(text, id); if (how) pair(how, id);
    const file = `assets/news/${pic}.webp`; assert.ok(existsSync(file), `${file} is missing`); assert.ok(statSync(file).size < 120e3, `${file} is too large`);
  }
  also.forEach((p) => pair(p, `${version}, also`));
}
assert.ok(!later(NEWS[0].version, VERSION), 'news of a release that is not out');
const middle = VERSION.replace(/\.\d+$/, '.0');
assert.ok(QUIET.includes(middle) || NEWS.some(({ version }) => version.replace(/\.\d+$/, '.0') === middle), `${middle} brought something: write it into src/news.js, or list it in QUIET`);

const store = (kept = {}) => ({ kept, getItem: (k) => kept[k] ?? null, setItem(k, v) { kept[k] = String(v); } });
assert.equal(new NewsRead({ store: store() }).fresh, 0, 'somebody new has nothing to catch up on');
const back = store(), read = new NewsRead({ store: back, before: true }); assert.ok(read.fresh > 0, 'who was here before is told');
assert.equal(new NewsRead({ store: back, before: true }).fresh, read.fresh, 'until it has been read'); read.all(); assert.equal(read.fresh, 0); assert.equal(new NewsRead({ store: back, before: true }).fresh, 0);
const last = { version: '9.0.0' }; assert.ok(new NewsRead({ store: back }).isNew(last.version) && !new NewsRead({ store: back }).isNew('0.99.9'));
console.log(`News: ${ids.size} things in ${NEWS.length} releases, up to ${NEWS[0].version}. All right.`);
