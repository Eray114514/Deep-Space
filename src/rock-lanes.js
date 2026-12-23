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

// A far stone (rock-horizon.js) carries more: in the first lane its sight, less
// than nothing to tell it from the walker's own, and in the colour of its
// instance the tint, twelve bits to a channel, when it arrived, and `kin`,
// which of the walker's tiers draws it from near by.
const BRIGHTEST = 16;
const deep = (v) => Math.round(4095 * Math.sqrt(Math.min(1, Math.max(0, v / BRIGHTEST))));

export function packTint(r, g, b, kin, out, at) {
  out[at] = deep(r) * 4096 + deep(g);
  out[at + 1] = 0;
  out[at + 2] = deep(b) * 8 + kin;
}

/** The tint and the kin back again, as the shader reads them. */
export function unpackTint(x, z) {
  const c = (bits) => (bits / 4095) ** 2 * BRIGHTEST;
  return [c(Math.floor(x / 4096)), c(x % 4096), c(Math.floor(z / 8)), z % 8];
}

export const FAR_TINT_WGSL = /* wgsl */`
fn farTint(x: f32, z: f32) -> vec3f {
  let a = u32(x);
  let c = vec3f(f32(a >> 12u), f32(a & 4095u), f32(u32(z) >> 3u)) / 4095.0;
  return c * c * ${BRIGHTEST}.0;
}`;
