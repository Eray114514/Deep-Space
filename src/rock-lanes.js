// The lanes an affine instance matrix leaves free, and what a stone carries in
// them. Whole numbers below 2^24, which a float32 holds exactly. Placement
// packs them in a worker; webgpu/world/materials/rock-wgsl.js unpacks them.
const byte = (v) => Math.round(255 * Math.sqrt(Math.min(1, Math.max(0, v))));
const share = (v, most) => Math.round(most * Math.min(1, Math.max(0, v)));

/** A linear colour. */
export function packSoil(colour) {
  return byte(colour.r) * 65536 + byte(colour.g) * 256 + byte(colour.b);
}

/** Shares of snow, moss and dust, six bits each. */
export function packCover(snow, moss, dust) {
  return share(snow, 63) * 4096 + share(moss, 63) * 64 + share(dust, 63);
}

/**
 * The plane of the ground through a stone, in the stone's own frame: how far
 * up its height the ground comes at the middle, and the slope along x and z.
 * One more than the packed number, so that the lane is never empty.
 */
export function packGround(depth, slopeX, slopeZ) {
  const lean = (v) => Math.min(126, Math.max(0, Math.round(v / 0.02) + 63));
  return 1 + share(depth, 1023) * 16384 + lean(slopeX) * 128 + lean(slopeZ);
}

/** The same three numbers back again, as the shader reads them. */
export function unpackGround(lane) {
  const bits = lane - 1;
  return [Math.floor(bits / 16384) / 1023, (Math.floor(bits / 128) % 128 - 63) * 0.02, (bits % 128 - 63) * 0.02];
}
