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
if (paths.length) {
  // A line that drops: asked for again, and the loading card is not told twice.
  const path = paths[0], told = { due: 0, got: 0 };
  globalThis.deepSpaceBoot = { due: bytes => { told.due += bytes; }, got: bytes => { told.got += bytes; } };
  let drops = 1;
  globalThis.fetch = async url => {
    const bytes = await read(url);
    if (drops-- > 0) return new Response(new ReadableStream({
      start(control) { control.enqueue(new Uint8Array(bytes.subarray(0, 1000))); setTimeout(() => control.error(new TypeError('network')), 20); },
    }));
    return new Response(bytes);
  };
  assert.ok((await readFile('.'+path)).equals(new Uint8Array(await binaryAsset(path))), 'a dropped part was not fetched again');
  const sent = assetParts[path].reduce((sum, part) => sum + part.sent, 0);
  assert.deepEqual(told, { due: sent, got: sent });
  delete globalThis.deepSpaceBoot;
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
