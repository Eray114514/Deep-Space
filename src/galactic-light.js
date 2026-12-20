const bell = x => Math.exp(-x * x);

// Smooth the irregularly sampled spiral arms into a face-on emissivity
// field. Use the same coordinates (including flight spacing) as navigation.
export function stellarDisc(catalog) {
  const n = 512, scale = 4;
  const grid = new Float32Array(n * n);
  for (const { positionCells: [x, , z], region, formation } of catalog.records) {
    if (region === 'halo' || region === 'bulge' || region === 'bar') continue;
    const r = (region === 'spur' ? 1.45 : 2.3) * scale;
    const u = x * scale + n / 2, v = z * scale + n / 2;
    for (let j = Math.floor(v - 3 * r); j < v + 3 * r; j++) {
      for (let i = Math.floor(u - 3 * r); i < u + 3 * r; i++) {
        grid[j * n + i] += (0.25 + formation.starFormation) * bell((u - i) / r) * bell((v - j) / r);
      }
    }
  }
  return (x, z) => {
    const u = x * scale + n / 2, v = z * scale + n / 2;
    if (u < 0 || v < 0 || u >= n - 1 || v >= n - 1) return 0;
    const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, k = j * n + i;
    return (grid[k] * (1 - a) + grid[k + 1] * a) * (1 - b)
      + (grid[k + n] * (1 - a) + grid[k + n + 1] * a) * b;
  };
}

// Project a continuous stellar disc from a system's flight coordinates.
// Angular frequencies above this grid are supplied by the two dust sheets
// and unresolved stars. Only the current and incoming projections are needed.
const step = .75;
const vertical = new Float32Array(512 * 3);
for (let i = 0; i < 512; i++) {
  const y = i / 40;
  vertical[3 * i] = bell(y / 3.6);
  vertical[3 * i + 1] = bell(y / 1.22);
  vertical[3 * i + 2] = bell(y / 3.05);
}

export function projectStarlight(disc, [hx, hy, hz], width = 256) {
  const height = width / 2;
  const data = new Float32Array(width * height * 4);
  const slopes = Float64Array.from({ length: height },
    (_, i) => Math.tan(Math.PI * ((i + .5) / height - .5)));
  const columns = new Float32Array(height * 3);
  const halo = Math.min(1, Math.max(0, (Math.abs(hy) - 2) / 8));
  // Grazing sightlines already traverse a long stretch of a spiral arm.
  // Limit the contrast boost until the disc opens up in projection.
  const relief = halo * Math.min(1, Math.abs(hy) * 2 / Math.max(1, Math.hypot(hx, hz)));
  for (let x = 0; x < width; x++) {
    const lon = ((x + .5) / width - .5) * 2 * Math.PI;
    const dx = Math.cos(lon), dz = Math.sin(lon);
    columns.fill(0);
    // Project the mid-plane relief at the depth of the inner disc.
    const depth = Math.max(14, -dx * hx - dz * hz);
    const offset = Math.atan2(hy, depth);
    for (let d = step * .5; d < 116; d += step) {
      const px = hx + d * dx, pz = hz + d * dz;
      const r = Math.sqrt(px * px + pz * pz);
      if (r > 56) break;
      const arm = Math.sqrt(disc(px, pz));
      const along = px * .913089 + pz * .40776, across = pz * .913089 - px * .40776;
      const bar = bell(along / 13) * bell(across / 3.8);
      const old = .00024 * Math.exp(-r / 23) * Math.min(1, (56 - r) / 12);
      let young = .00038 * arm * Math.exp(-r / 45);
      if (halo && r > 8) {
        // At high elevations resolve the two main and two minor ridges
        // inside the broad catalogue kernels (same pitch as galaxy-layout).
        const angle = Math.atan2(pz, px) - .42;
        const major = Math.sin(angle - Math.log(r / 10.4) / .205);
        const minor = Math.cos(angle - Math.log(r / 15.08) / .225);
        const ridge = bell(major * r * .13) + .52 * bell(minor * r * .14);
        young *= 1 + relief * Math.min(1, (r - 8) / 5) * (1.1 + 6.4 * ridge);
      }
      const core = .0038 * bell(r / 5.65) + .00155 * bar;
      // Only the latitudes intersecting a non-negligible part of this column.
      const lo = Math.max(0, Math.ceil(height * (.5 + Math.atan((-12.7 - hy) / d) / Math.PI) - .5));
      const hi = Math.min(height - 1, Math.floor(height * (.5 + Math.atan((12.7 - hy) / d) / Math.PI) - .5));
      for (let y = lo; y <= hi; y++) {
        const k = 3 * Math.round(Math.abs(hy + d * slopes[y]) * 40);
        columns[y * 3] += old * vertical[k];
        columns[y * 3 + 1] += young * vertical[k + 1];
        columns[y * 3 + 2] += core * vertical[k + 2];
      }
    }
    for (let y = 0; y < height; y++) {
      const i = 4 * (y * width + x);
      const slope = slopes[y];
      // Correct path lengths for elevation, then soften the nearby glow
      // at high latitudes. The halo sees the disc from above or below.
      const path = step / .6 * Math.sqrt(1 + slope * slope);
      const scale = path / (1 + slope * slope * (3.4 - 3.25 * halo));
      const warm = columns[3 * y] * scale * (1 + halo)
        + columns[3 * y + 2] * 1.12 * path / (1 + slope * slope * (1.5 - halo * 1.35));
      const cool = columns[3 * y + 1] * 1.47 * scale;
      const blue = cool + .00012 / (1 + slope * slope);
      data[i] = 1.3 * warm + .74 * blue;
      data[i + 1] = 1.08 * (warm + blue);
      data[i + 2] = .89 * warm + 1.54 * blue;
      data[i + 3] = offset;
    }
  }
  // Nearby observers share recognizable filaments. Change the viewing
  // longitude through the dust independently of the direction to the core.
  const phase = hx * .024 + hz * .017 + hy * .031;
  return { data, width, height, phase, halo };
}
