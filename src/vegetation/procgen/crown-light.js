// Approximate the fraction of diffuse skylight reaching each shoot. Bake
// from the complete skeleton, before selecting cards for any LOD. Five
// sloping projections catch gaps at the sides of overlapping branches.
const SIZE = 18;
const LAYER = SIZE * SIZE;
const SLOPES = [[0, 0], [0.85, 0], [-0.85, 0], [0, 0.85], [0, -0.85]];

export function crownExposure(cards, lo, hi) {
  const light = new Float32Array(cards.length);
  if (!cards.length) return light;
  const span = hi.map((x, i) => Math.max(0.01, x - lo[i]));
  const layers = new Float32Array(LAYER * SIZE);
  const indices = new Uint16Array(cards.length);
  const fx = new Float32Array(cards.length), fz = new Float32Array(cards.length);
  for (const [sx, sz] of SLOPES) {
    const dx = (SIZE - 2) / (span[0] + Math.abs(sx) * span[1]);
    const dz = (SIZE - 2) / (span[2] + Math.abs(sz) * span[1]);
    const dy = (SIZE - 1) / span[1];
    // Effective opacity of an alpha-tested sprig, averaged over tilt and
    // the gaps between leaves. Use projected area, not a count of cards.
    const absorption = dx * dz * 0.26 * Math.hypot(1, sx, sz);
    layers.fill(0);
    for (let i = 0; i < cards.length; i++) {
      const { centre, width, length } = cards[i];
      const x = (centre[0] - lo[0] + sx * (centre[1] - (sx < 0 ? hi[1] : lo[1]))) * dx;
      const z = (centre[2] - lo[2] + sz * (centre[1] - (sz < 0 ? hi[1] : lo[1]))) * dz;
      const y = Math.floor((centre[1] - lo[1]) * dy);
      const a = x - Math.floor(x), b = z - Math.floor(z);
      const k = y * LAYER + Math.floor(z) * SIZE + Math.floor(x);
      indices[i] = k;
      fx[i] = a;
      fz[i] = b;
      const t = width * length * absorption;
      layers[k] += t * (1 - a) * (1 - b);
      layers[k + 1] += t * a * (1 - b);
      layers[k + SIZE] += t * (1 - a) * b;
      layers[k + SIZE + 1] += t * a * b;
    }
    // Exclusive prefix from above so a sprig never occludes itself.
    for (let column = 0; column < LAYER; column++) {
      let total = 0;
      for (let k = layers.length - LAYER + column; k >= 0; k -= LAYER) {
        const t = layers[k];
        layers[k] = total;
        total += t;
      }
    }
    for (let i = 0; i < cards.length; i++) {
      const a = fx[i], b = fz[i], k = indices[i];
      const depth = (layers[k] * (1 - a) + layers[k + 1] * a) * (1 - b)
        + (layers[k + SIZE] * (1 - a) + layers[k + SIZE + 1] * a) * b;
      light[i] += Math.exp(-depth) * (sx || sz ? 0.16 : 0.36);
    }
  }
  return light;
}
