function lerp(a, b, t) { return a + (b - a) * t; }

// Periodic trilinear (3D fields wrap on every axis). Coordinates are in
// tile units: any real value is accepted and taken mod 1 per axis.
export function sampleField3(field, x, y, z, channel = 0, fp32 = false) {
  const size = field.size;
  const channels = field.channels;
  const data = field.data;
  const round = fp32 ? Math.fround : (v) => v;
  const wrap = (value) => {
    const t = value - Math.floor(value);
    return round(t * size - 0.5);
  };
  const gx = wrap(x), gy = wrap(y), gz = wrap(z);
  const x0 = Math.floor(gx), y0 = Math.floor(gy), z0 = Math.floor(gz);
  const fx = round(gx - x0), fy = round(gy - y0), fz = round(gz - z0);
  const idx = (ix, iy, iz) => {
    const wx = ((ix % size) + size) % size;
    const wy = ((iy % size) + size) % size;
    const wz = ((iz % size) + size) % size;
    return round(data[((wz * size + wy) * size + wx) * channels + channel]);
  };
  const c00 = lerp(idx(x0, y0, z0), idx(x0 + 1, y0, z0), fx);
  const c10 = lerp(idx(x0, y0 + 1, z0), idx(x0 + 1, y0 + 1, z0), fx);
  const c01 = lerp(idx(x0, y0, z0 + 1), idx(x0 + 1, y0, z0 + 1), fx);
  const c11 = lerp(idx(x0, y0 + 1, z0 + 1), idx(x0 + 1, y0 + 1, z0 + 1), fx);
  return round(lerp(lerp(c00, c10, fy), lerp(c01, c11, fy), fz));
}
