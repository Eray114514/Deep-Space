// Run after npm run build:pages. Exercise the versioned production reader
// with actual dist bytes and check the complete decoded payload, in order.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { assetParts } from '../dist/src/asset-parts.js';
import { binaryAsset, releaseTable } from '../dist/src/binary-asset.js';
import { VERSION } from '../dist/src/version.js';

const paths = Object.keys(assetParts);
const read = url => readFile('dist'+url);
globalThis.fetch = async url => new Response(await read(url));
for (const path of paths) {
  const data = await binaryAsset(path);
  const original = await readFile('.'+path);
  assert.ok(original.equals(new Uint8Array(data)), path+' does not match');
  let sent = 0;
  for (const { url } of assetParts[path]) sent += (await read(url)).length;
  assert.ok(assetParts[path].every(p => p.size <= 25*1024*1024));
  console.log(path, data.byteLength, 'bytes verified,', sent, 'sent');
}
if (paths.length) {
  globalThis.fetch = async () => new Response('truncated');
  await assert.rejects(binaryAsset(paths[0]), /Incomplete asset part/);
}
{
  // A table left in the browser by an older release must never be read.
  const asked = [];
  globalThis.fetch = async url => { asked.push(url); return new Response('table'); };
  await releaseTable('/assets/loose.bin');
  assert.deepEqual(asked, ['/assets/loose.bin?v='+VERSION]);
  asked.length = 0;
  await assert.rejects(releaseTable('/assets/station/kit.bin'), /Incomplete asset part/);
  assert.match(asked[0], /^\/assets\/station\/kit\.bin\.[a-f0-9]{16}\.bin$/);
  for (const port of ['tianque','zhenhai']) {
    assert.doesNotMatch(await readFile(`src/station/${port}.js`,'utf8'), /binaryAsset\([^)]*\.bin/, port+' reads a table by its bare name');
  }
}
