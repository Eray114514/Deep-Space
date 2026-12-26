// The pictures of the trees go to the graphics card a few rows a frame
// (src/vegetation/texture-feed.js). One whose planet has been left in the
// meantime is not there any more, and must not hold up those behind it.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { dropTexture, feedTextures, sendTexture } from '../src/vegetation/texture-feed.js';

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
console.log('PASS pictures of the trees are fed to the card, and one that is gone holds up none');
