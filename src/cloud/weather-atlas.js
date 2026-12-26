// One spherical mapping for volume, far clouds, surface shadows and CPU queries.
// CPU atlas row zero is the south pole; upload reverses rows for this UV map.

// Half-width of the ramp from clear to overcast, in potential. The shaders use
// the same number, so a forecast of cloud and the cloud drawn there agree.
export const COVERAGE_RAMP = 0.42;

export function decodeSynopticCoverage(encoded, transitionWidth = COVERAGE_RAMP) {
  const t = Math.max(0, Math.min(1, ((encoded - 0.5) * 4 + transitionWidth) / (2 * transitionWidth)));
  return t * t * (3 - 2 * t);
}

export function sampleWeatherAtlas(atlas, direction, spin = 0) {
  const length = Math.hypot(direction.x, direction.y, direction.z);
  if (!(length > 0) || !Number.isFinite(length) || !Number.isFinite(spin)) {
    throw new RangeError('Weather atlas needs a finite nonzero direction and spin');
  }
  const c = Math.cos(spin), s = Math.sin(spin);
  const x = (c * direction.x - s * direction.z) / length;
  const z = (s * direction.x + c * direction.z) / length;
  const u = x * x + z * z < 1e-12 ? 0.5 : 0.5 + Math.atan2(-z, -x) / (2 * Math.PI);
  const v = Math.acos(Math.max(-1, Math.min(1, direction.y / length))) / Math.PI;
  const px = u * atlas.width - 0.5, py = (1 - v) * atlas.height - 0.5;
  const ix = Math.floor(px), iy = Math.floor(py), fx = px - ix, fy = py - iy;
  const result = [0, 0, 0, 0];
  for (let dy = 0; dy < 2; dy++) {
    for (let dx = 0; dx < 2; dx++) {
      const col = ((ix + dx) % atlas.width + atlas.width) % atlas.width;
      let row = Math.max(0, Math.min(atlas.height - 1, iy + dy));
      if(atlas.northFirst) row=atlas.height-1-row;
      const offset = (row * atlas.width + col) * 4;
      const weight = (dx ? fx : 1 - fx) * (dy ? fy : 1 - fy);
      for (let k = 0; k < 4; k++) result[k] += atlas.data[offset + k] / (atlas.scale ?? 255) * weight;
    }
  }
  return result;
}
