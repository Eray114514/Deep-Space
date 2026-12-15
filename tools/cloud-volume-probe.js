// Runs in the browser via page.evaluate(). Read the actual toroidal
// working set, including cells never visible in the selected projection.
export async function cloudVolumeProbe({ anchor, level = 1 } = {}) {
  const c = NMS._pipeline.cloudPass;
  const volume = c.volume;
  const grid = volume.grids[level];
  const device = NMS._renderer.backend.device;
  const side = grid.field.width;
  const span = volume.fill.width;
  const centre = grid.previous.toArray().slice(0, 3);
  const cell = anchor || centre;
  const encoder = device.createCommandEncoder();
  const half = 24;
  if (cell.some((v, i) => Math.abs(v - centre[i]) + half >= side / 2 - 20)) {
    throw new Error('Probe outside the overlapping light volume');
  }
  const binary = c.marchUniforms.uSunEnergy1.value > 0.001;
  function stage(texture, z = 0, depth = texture.depthOrArrayLayers, n = texture.width, x = 0, y = 0) {
    const stride = 256 * Math.ceil(n / 64);
    const buffer = device.createBuffer({
      size: stride * n * depth, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    encoder.copyTextureToBuffer({ texture, origin: [x, y, z] },
      { buffer, bytesPerRow: stride, rowsPerImage: n }, [n, n, depth]);
    return async () => {
      await buffer.mapAsync(GPUMapMode.READ);
      const bytes = new Uint8Array(buffer.getMappedRange());
      const at = (x, y, z) => (z * n + y) * stride + x * 4;
      return { buffer, bytes, at };
    };
  }
  const mass = stage(grid.field);
  const light = stage(grid.light);
  const diffuse = stage(volume.fill, span * level, span);
  // Probe a fixed world-space window in the sun-aligned grid. Moving
  // its origin should not change how much cloud is above a given cell.
  const u = c.marchUniforms;
  const solar = volume.solar;
  const origin = u.uSolarOrigin.value;
  const xyz = new NMS._THREE.Vector3(...cell)
    .multiplyScalar(grid.pitch)
    .applyMatrix3(u.uSolarFrame.value.clone().transpose())
    .divide(volume.solarPitch).floor();
  const sunSamples = stage(solar, xyz.z - origin.z + solar.depthOrArrayLayers / 2 - 16, 32, 32,
    xyz.x - origin.x + solar.width / 2 - 16, xyz.y - origin.y + solar.height / 2 - 16);
  device.queue.submit([encoder.finish()]);
  const [field, direct, bounce, sunlight] = await Promise.all([mass(), light(), diffuse(), sunSamples()]);
  try {
    const wrap = x => ((x % side) + side) % side;
    const index = (x, y, z) => field.at(wrap(x), wrap(y), wrap(z));
    let wet = 0, empty = 0, mismatch = 0;
    let open = 0, sheltered = 0, filled = 0, occupied = 0;
    // The light and mass grids must describe the very same cells. Hash
    // both the signed profile and the actual attenuating water in a
    // fixed 3D window. A comparison of one empty texel proves little.
    let digest = 2166136261, lightDigest = 2166136261;
    const indirectRange = [255, 0];
    const skyRange = [255, 0];
    for (let z = -half; z < half; z++) {
      for (let y = -half; y < half; y++) {
        for (let x = -half; x < half; x++) {
          const k = index(cell[0] + x, cell[1] + y, cell[2] + z);
          const water = field.bytes[k + 2];
          const shape = field.bytes[k];
          if (shape !== direct.bytes[k]) mismatch++;
          const energy = direct.bytes[k + 1] + (direct.bytes[k + 2] << 8) + (direct.bytes[k + 3] << 16);
          lightDigest = Math.imul(lightDigest ^ energy, 16777619);
          if (water > 12) wet++;
          if (water === 0) empty++;
          digest = Math.imul(digest ^ (water << 8 | shape), 16777619);
        }
      }
    }
    // Diffusion is stored at the centre of a 2^3 block. Classify
    // shadow by the primary and secondary optical depth of that block.
    const start = centre.map(v => Math.floor(v / 2) * 2 - span);
    for (let z = 1; z < span - 1; z++) {
      for (let y = 1; y < span - 1; y++) {
        for (let x = 1; x < span - 1; x++) {
          let water = 0, sun = 0;
          for (let i = 0; i < 8; i++) {
            const k = index(start[0] + 2 * x + (i & 1), start[1] + 2 * y + ((i >> 1) & 1),
              start[2] + 2 * z + (i >> 2));
            water += field.bytes[k + 2];
            sun += Math.max(direct.bytes[k + 2], binary ? direct.bytes[k + 1] : 0);
          }
          if (water < 8 * 10) continue;
          occupied++;
          const j = bounce.at(x, y, z);
          const sky = bounce.bytes[j], indirect = bounce.bytes[j + 1];
          skyRange[0] = Math.min(skyRange[0], sky);
          skyRange[1] = Math.max(skyRange[1], sky);
          if (sky > 170) open++;
          if (sun > 8 * 55) continue;
          indirectRange[0] = Math.min(indirectRange[0], indirect);
          indirectRange[1] = Math.max(indirectRange[1], indirect);
          // In optically deep material compare bounce above 10% with
          // cavities receiving less than 4% and almost no sky.
          if (indirect > 25) filled++;
          if (sky < 30 && indirect < 10) sheltered++;
        }
      }
    }
    const columns = [];
    for (let z = 0; z < 32; z += 2) {
      for (let y = 0; y < 32; y += 2) {
        for (let x = 0; x < 32; x += 2) columns.push(sunlight.bytes[sunlight.at(x, y, z) + 1]);
      }
    }
    const bound = u.tSolarBeam.value === solar && u.tCloudField.value === volume.grids[2].light &&
      u.tCloudLight.value === volume.grids[1].light && u.tThermalFar.value === volume.grids[0].light &&
      u.tThermalFill.value === volume.fill && u.tForecast.value === volume.forecast;
    return { centre, columns, anchor: cell, side, field: bound, mismatch, digest, lightDigest, wet, empty, occupied,
      open, filled, sheltered, indirectRange, skyRange };
  } finally {
    for (const item of [field, direct, bounce, sunlight]) item.buffer.destroy();
  }
}
