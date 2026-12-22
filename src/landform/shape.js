// Small pieces the riverless landforms are drawn with.
export const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const mix = (a, b, t) => a + (b - a) * t;
// How much of a feature of angular frequency f a view that resolves `max` takes in.
export const admit = (f, max) => { if (max <= f) return 0; if (max >= 2 * f) return 1; const t = Math.log2(max / f); return t * t * (3 - 2 * t); };
// Two surfaces joined at their lower or upper envelope with a rounded seam.
export const lower = (a, b, k) => { const h = k - Math.abs(a - b), m = a < b ? a : b; return h > 0 ? m - h * h / (4 * k) : m; };
export const upper = (a, b, k) => { const h = k - Math.abs(a - b), m = a > b ? a : b; return h > 0 ? m + h * h / (4 * k) : m; };
// Ten bits of a hash as a number from 0 to 1.
export const unit = (h, shift = 0) => ((h >>> shift) & 1023) / 1024;
// Position round a ring from a direction, 0 to 1, close to even.
export const around = (c, s) => { const e = c / (Math.abs(c) + Math.abs(s) + 1e-30), p = s < 0 ? 3 + e : 1 - e, i = p < 1 ? 0 : p < 2 ? 1 : p < 3 ? 2 : 3, g = p - i; return (i + g - 0.363 * g * (1 - g) * (1 - 2 * g)) * 0.25; };
