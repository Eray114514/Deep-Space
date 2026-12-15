// Rhea, frozen study weather. Metres in the tangent frame of the approach.
// Along track, across track, then altitude above the reference sphere.
// Sampled from the same frozen 100 m density grid at 8.9 km.
// Project known world points, never search the screen for a similar shape.
export function createLandmarkProbe(n, p, c, { up, fw, side }) {
  const anchors = {
    tower: [17100, 1600, 5750],
    saddle: [16800, -600, 3850],
    gap: [17700, 5200, 3100],
  };
  const { Matrix3, Matrix4, Vector3, DataUtils } = n._THREE;
  const { backend } = n._renderer;
  const { device } = backend;
  return (encoder, stats) => {
    const view = new Matrix3().fromArray(stats.view);
    const projection = new Matrix4().fromArray(stats.projection);
    const deck = new Matrix3().fromArray(stats.deck);
    const eye = new Vector3().fromArray(stats.eye);
    const [width, height] = stats.march;
    const points = {};
    const buffer = device.createBuffer({
      size: 32 * Object.keys(anchors).length,
      usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
    });
    let count = 0;
    for (const [label, [x, y, h]] of Object.entries(anchors)) {
      const local = up.clone().addScaledVector(fw, x / p.R).addScaledVector(side, y / p.R)
        .setLength(p.R + h);
      const delta = local.clone().sub(eye).applyMatrix3(view);
      const point = points[label] = {
        local: local.toArray(), deck: local.applyMatrix3(deck).toArray(), distance: delta.length(),
      };
      if (delta.z >= 0) continue;
      delta.applyMatrix4(projection);
      point.uv = [(1 + delta.x) * 0.5, (1 - delta.y) * 0.5];
      if (point.uv.some(v => v < 0 || v >= 1)) continue;
      const origin = [Math.floor(width * point.uv[0]), Math.floor(height * point.uv[1])];
      for (let i = 0; i < 2; i++) {
        const texture = backend.get(c.target.textures[i]).texture;
        encoder.copyTextureToBuffer({ texture, origin }, { buffer, offset: count * 32 + i * 16 }, [1, 1]);
      }
      point.slot = count++;
    }
    return async () => {
      try {
        await buffer.mapAsync(GPUMapMode.READ);
        const bytes = buffer.getMappedRange();
        for (const point of Object.values(points)) {
          if (point.slot === undefined) continue;
          const offset = point.slot * 32;
          const [first, last, mean] = new Float32Array(bytes, offset + 16, 4);
          const transmittance = DataUtils.fromHalfFloat(new Uint16Array(bytes, offset, 4)[3]);
          // This is the transmittance of the entire ray. A nearer wisp
          // need not occlude the landmark. Save both ends of the interval.
          point.ray = { first: first * 1000, last: last * 1000, mean: mean * 1000, transmittance };
          delete point.slot;
        }
        stats.landmarks = points;
      } finally {
        buffer.destroy();
      }
    };
  };
}
