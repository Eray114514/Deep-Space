// Pictures too large to send to the graphics card in one frame.
//
// The atlas of a planet's leaves is 85 megabytes and the pictures of its trees
// another 80. Copied whole, as a texture is when it is first drawn, each held
// the main thread for tens of milliseconds. Here they wait in line and go a few
// rows a frame, for as long as the game calls feedTextures(). Where nobody does
// (WebGL, a test) they go the ordinary way.
const line = [], made = new WeakSet(), whole = new WeakSet(), spent = new WeakSet();
const finished = new Set();
let fed = false;
let packed = new Uint8Array(0);

// Whether textures go up a few rows a frame, and so in parts.
export const texturesFed = () => fed;

// Send `texture`, a DataTexture of RGBA bytes with its mip levels in `mipmaps`
// (or none, and generateMipmaps). `arrived` is called once all of it is there;
// `keep` tells whether its pixels will be wanted again on this side. `parts`,
// where only some of it is new, are rectangles [x, y, width, height] in texels
// of the first level; `from` is the finest level to send.
export function sendTexture(texture, { arrived = null, keep = false, parts = null, from = 0 } = {}) {
  if (!fed) {
    texture.needsUpdate = true;
    whole.add(texture);
    arrived?.();
    return;
  }
  if (!parts) dropTexture(texture);
  const levels = texture.mipmaps.length ? texture.mipmaps : [texture.image], pieces = [];
  // the coarse levels first: they are what a wood is seen in
  for (let level = levels.length - 1; level >= from; level--) {
    for (const part of parts || [[0, 0, levels[0].width, levels[0].height]]) pieces.push([level, ...part.map((v) => v >> level)]);
  }
  line.push({ texture, levels, pieces, row: 0, arrived, keep, whole: !parts });
}

export function dropTexture(texture) {
  finished.delete(texture);
  for (let i = line.length - 1; i >= 0; i--) if (line[i].texture === texture) line.splice(i, 1);
}

// The final picture may have failed, or arrived before the first frame.
// In either case there is no final piece in the queue to retire the pixels.
export function finishTexture(texture) {
  if (texture.image.data) finished.add(texture);
}

// Once a frame. `budget` is in bytes.
export function feedTextures(renderer, budget = 4 << 20) {
  const { backend } = renderer, device = backend?.device;
  if (!device) return;
  fed = true;
  while (budget > 0 && line.length) {
    const job = line[0], { texture, levels, pieces } = job;
    // Let go of since it was made, as when one leaves a system for another: a part
    // of it that comes late has nowhere to go, and would hold up all behind it.
    if (made.has(texture) && !backend.get(texture).texture) {
      if (!job.whole) { line.shift(); continue; }
      made.delete(texture); whole.delete(texture);
    }
    if (!made.has(texture)) {
      // have three make the texture and remember it, without copying anything
      // (unless it was told to before there was a line to wait in)
      made.add(texture);
      if (!whole.has(texture)) {
        texture.source.dataReady = false;
        texture.needsUpdate = true;
      }
      renderer.initTexture(texture);
      texture.source.dataReady = true;
    }
    const [level, x, y, width, height] = pieces[0], { data } = levels[level], stride = levels[level].width * 4;
    const rows = Math.min(height - job.row, Math.max(1, Math.floor(budget / (width * 4)))), start = (y + job.row) * stride + x * 4;
    const pitch = width * 4, target = { texture: backend.get(texture).texture, mipLevel: level, origin: [x, y + job.row] };
    // A narrow strip can span most of the atlas in the browser's staging copy.
    // writeTexture snapshots its input before returning, so one strip suffices.
    if (pitch <= 1024 && stride >= 2 * pitch && (rows - 1) * stride >= 65536) {
      const bytes = pitch * rows;
      if (packed.length < bytes) packed = new Uint8Array(bytes);
      for (let i = 0, at = start; i < rows; i++, at += stride) {
        packed.set(data.subarray(at, at + pitch), i * pitch);
      }
      device.queue.writeTexture(target, packed.subarray(0, bytes), { bytesPerRow: pitch }, [width, rows]);
    } else {
      device.queue.writeTexture(target, data.subarray(start, start + (rows - 1) * stride + pitch), { bytesPerRow: stride }, [width, rows]);
    }
    budget -= rows * width * 4;
    job.row += rows;
    if (job.row < height) continue;
    job.row = 0;
    pieces.shift();
    if (pieces.length) continue;
    line.shift();
    if (texture.generateMipmaps) backend.generateMipmaps(texture);
    if (!job.keep) spent.add(texture);
    if (spent.has(texture) && !line.some((other) => other.texture === texture)) for (const level of [texture.image, ...levels]) level.data = null;
    job.arrived?.();
  }
  for (const texture of finished) {
    if (line.some(job => job.texture === texture)) continue;
    if (texture.image.data) {
      const upload = backend.get(texture);
      if (!upload?.texture || upload.version !== texture.version) continue;
      for (const level of [texture.image, ...texture.mipmaps]) level.data = null;
    }
    finished.delete(texture);
  }
}
