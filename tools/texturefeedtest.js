// The pictures of the trees go to the graphics card a few rows a frame
// (src/vegetation/texture-feed.js). One whose planet has been left in the
// meantime is not there any more, and must not hold up those behind it.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { dropTexture, feedTextures, sendTexture } from '../src/vegetation/texture-feed.js';
import { pictureSheet } from '../src/vegetation/tree-picture.js';

const there = new Map(), written = [];
const renderer = {
  backend: {
    get: (texture) => there.get(texture) ?? there.set(texture, {}).get(texture),
    generateMipmaps() {},
    device: { queue: { writeTexture({ texture }, data, layout, size) { assert.ok(texture, 'written to a picture that is not there'); written.push([texture.name, size[1]]); } } },
  },
  initTexture(texture) { renderer.backend.get(texture).texture = { name: texture.name }; },
};
const picture = (name) => Object.assign(new THREE.DataTexture(new Uint8Array(16 * 16 * 4), 16, 16), { name });
const leave = (texture) => { dropTexture(texture); there.delete(texture); };
feedTextures(renderer);

const leaves = picture('leaves'), trees = picture('trees');
sendTexture(leaves, { keep: true });
feedTextures(renderer);
assert.deepEqual(written.splice(0), [['leaves', 16]]);

// a tree that was still growing paints itself on the leaves of a world that was left
leave(leaves);
sendTexture(leaves, { keep: true, parts: [[0, 0, 8, 8]] });
let arrived = false;
sendTexture(trees, { keep: true, arrived: () => { arrived = true; } });
feedTextures(renderer);
assert.deepEqual(written.splice(0), [['trees', 16]], 'the next one goes up all the same');
assert.ok(arrived);

// the same picture sent anew, whole, is made anew
sendTexture(leaves, { keep: true });
sendTexture(leaves, { keep: true, parts: [[0, 0, 8, 8]] });
feedTextures(renderer);
assert.deepEqual(written.splice(0), [['leaves', 16], ['leaves', 8]]);

// however many trees a world grows, the sheet of their pictures is one that every card takes, and each has a place on it
for (let count = 1; count <= 190; count++) {
  const { width, height, corner, size } = pictureSheet(count), places = new Set();
  assert.ok(width <= 8192 && height <= 8192, `${count} trees: ${width} x ${height}`);
  for (let k = 0; k < count; k++) { const [x, y] = corner(k); assert.ok(x + size <= width && y + size <= height); places.add(`${x},${y}`); }
  assert.equal(places.size, count);
}
console.log('PASS pictures of the trees are fed to the card, and one that is gone holds up none');
