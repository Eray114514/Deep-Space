// Self-contained so the parity views can embed the same function in both
// browsers. Use a directional signal with distinct lobes on each axis to
// expose swapped faces, sign errors and incorrect roughness-to-LOD mapping.
export function makeSynthEnv(T) {
  const edge = 256, maxLod = 5; // r188 PMREM filters down to 8x8 faces.
  const toHalf = T.DataUtils.toHalfFloat;
  function faces(level) {
    const size = edge >> level;
    const sharp = Math.max(0, 1 - level / maxLod);
    return Array.from({ length: 6 }, (_, face) => {
      const data = new Uint16Array(size * size * 4);
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const u = 2 * (x + .5) / size - 1, v = 2 * (y + .5) / size - 1;
        // Native cube order +X, -X, +Y, -Y, +Z, -Z, with matching seams.
        const dx = [1, -1, u, u, u, -u][face];
        const dy = [-v, -v, 1, -1, -v, -v][face];
        const dz = [-u, u, v, -v, 1, -1][face];
        const norm = 1 / Math.sqrt(1 + u * u + v * v);
        const detail = sharp * sharp * Math.sin(norm * (17 * dx + 27 * dy - 11 * dz));
        const contrast = (.16 + .14 * sharp) * norm;
        const i = 4 * (y * size + x);
        data[i] = toHalf(.46 + contrast * dx + .14 * detail);
        data[i + 1] = toHalf(.5 + contrast * dy - .16 * detail);
        data[i + 2] = toHalf(.54 + contrast * dz + .09 * detail);
        data[i + 3] = toHalf(1);
      }
      return new T.DataTexture(data, size, size, T.RGBAFormat, T.HalfFloatType);
    });
  }

  const env = new T.CubeTexture(faces(0));
  env.name = 'synthetic-pmrem';
  env.isPMREMTexture = true;
  env.type = T.HalfFloatType;
  env.minFilter = T.LinearMipmapLinearFilter;
  env.magFilter = T.LinearFilter;
  env.generateMipmaps = false;
  // Both backends upload uncompressed cube mipmaps starting at level 1,
  // but r188 PMREM uses mipmaps.length - 1 as the last sampled level.
  // Supply one extra level and both pixel accessors (WebGL and WebGPU).
  for (let level = 1; level <= maxLod + 1; level++) {
    const image = faces(level);
    env.mipmaps.push({ image, images: image, width: edge >> level, height: edge >> level });
  }
  env.needsUpdate = true;
  return env;
}
