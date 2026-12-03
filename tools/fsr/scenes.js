// Coordinates are in display pixels, sampled analytically at arbitrary subpixel
// locations. The pixel shader, independent 4x4 reference and native DX12 input
// writer all call this same function. The scene never depends on sample rate.
export const scenes = ['wire', 'texture', 'glints', 'disocclusion', 'pan', 'rotation', 'fast', 'particles', 'cut', 'edge'];
export const width = 192, height = 120, frames = 26, cutFrame = 15;
const fract = x => x - Math.floor(x);
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const stripe = x => Math.abs(fract(x) - 0.5);

export function objectX(frame, fast) {
  return 19 + (fast ? 10.25 : 3.75) * Math.max(0, frame - 9);
}

function sample(scene, x, y, frame, out) {
  let lum = 0.05, red = 1, blue = 1, dx = 0, dy = 0, depth = 0.011, alpha = 0;
  if (scene === 'disocclusion' || scene === 'fast') {
    const fast = scene === 'fast', left = objectX(frame, fast);
    if (x >= left && x < left + 27.5 && y > 29.5 && y < 90.5) {
      lum = 1.7 + 0.2 * Math.cos(y * 0.3);
      red = 1.3; blue = 0.4; depth = 0.17;
      dx = objectX(frame - 1, fast) - left;
    }
  } else if (scene === 'glints') {
    const a = stripe((x + 0.23 * y) / 9) * 9, b = stripe(y / 11) * 11;
    lum += 5.2 * Math.exp(-3.2 * (a * a + b * b));
    blue = 1.45;
  } else if (scene === 'particles') {
    lum = 0.08 + 0.15 * (stripe(x / 8) < 0.25);
    for (let k = 0; k < 5; k++) {
      const px = 20 + k * 23 + frame * 1.65, py = 27 + (k % 3) * 27 - frame * 0.45;
      const a = 0.8 * clamp(1 - Math.hypot(x - px, y - py) / (6 + k), 0, 1);
      if (a > 0) {
        lum = lum * (1 - a) + 2.2 * a;
        alpha = a; dx = -1.65; dy = 0.45;
      }
    }
    red = 1 + alpha; blue = 1 - alpha * 0.5;
  } else if (scene === 'edge') {
    lum = x + 0.2 * y > 102.3 ? 0.9 : 0.1;
  } else {
    let u = x, v = y;
    if (scene === 'pan') { u += frame * 0.72; dx = 0.72; }
    if (scene === 'rotation') {
      const angle = frame * 0.012, c = Math.cos(angle), s = Math.sin(angle);
      const xx = x - width / 2, yy = y - height / 2;
      u = xx * c - yy * s; v = xx * s + yy * c;
      const da = 0.012;
      dx = (Math.cos(da) - 1) * xx - Math.sin(da) * yy;
      dy = Math.sin(da) * xx + (Math.cos(da) - 1) * yy;
    }
    if (scene === 'cut' && frame >= cutFrame) { u = y + 23; v = x; red = 0.35; blue = 1.8; }
    if (scene === 'texture' || scene === 'pan' || scene === 'rotation') {
      const checker = (Math.floor(u / 1.56) + Math.floor(v / 1.8)) & 1;
      lum += 0.15 + checker * 0.68 + 0.12 * Math.sin(0.13 * u + 0.09 * v);
    } else {
      const wire = stripe((u + 0.41 * v) / 13) * 13 < 0.41 || stripe((v - 0.18 * u) / 23) * 23 < 0.32;
      lum += wire ? 1.5 : 0;
    }
  }
  out[0] = lum * red; out[1] = lum; out[2] = lum * blue;
  out[3] = depth; out[4] = dx / width; out[5] = dy / height; out[6] = alpha;
}

export function inputs(scene, frame, w, h, jitter) {
  const size = w * h, color = new Float32Array(size * 4), motion = new Float32Array(size * 2);
  const depth = new Float32Array(size), mask = new Uint8Array(size), s = new Float64Array(7);
  for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p++) {
    sample(scene, (x + 0.5 - jitter[0]) * width / w, (y + 0.5 - jitter[1]) * height / h, frame, s);
    color[p * 4] = s[0]; color[p * 4 + 1] = s[1]; color[p * 4 + 2] = s[2]; color[p * 4 + 3] = 1;
    depth[p] = s[3]; motion[p * 2] = s[4]; motion[p * 2 + 1] = s[5]; mask[p] = Math.round(s[6] * 255);
  }
  return { color, motion, depth, mask };
}

export function groundTruth(scene, frame) {
  const result = new Float32Array(width * height * 3), s = new Float64Array(7);
  for (let y = 0, p = 0; y < height; y++) for (let x = 0; x < width; x++, p += 3) {
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
      sample(scene, x + (sx + 0.5) / 4, y + (sy + 0.5) / 4, frame, s);
      for (let c = 0; c < 3; c++) result[p + c] += s[c] / 16;
    }
  }
  return result;
}

function bilinear(data, w, h, x, y, stride, c) {
  x = clamp(x, 0, w - 1); y = clamp(y, 0, h - 1);
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
  const p = (i + j * w) * stride + c, a = i + 1 < w ? stride : 0, b = j + 1 < h ? w * stride : 0;
  return (data[p] * (1 - fx) + data[p + a] * fx) * (1 - fy) +
    (data[p + b] * (1 - fx) + data[p + b + a] * fx) * fy;
}

// Simple bilinear reconstruction. TAA uses the same jitter/motion as FSR,
// a per-channel current 3x3 min/max clamp, and 90% reprojected history.
export function baseline(image, w, h, jitter, history) {
  const result = new Float32Array(width * height * 3);
  for (let y = 0, p = 0; y < height; y++) for (let x = 0; x < width; x++, p += 3) {
    const sx = (x + 0.5) * w / width - 0.5 + jitter[0], sy = (y + 0.5) * h / height - 0.5 + jitter[1];
    const ix = clamp(Math.round(sx), 0, w - 1), iy = clamp(Math.round(sy), 0, h - 1), m = (ix + iy * w) * 2;
    const px = x + image.motion[m] * width, py = y + image.motion[m + 1] * height;
    for (let c = 0; c < 3; c++) {
      let value = bilinear(image.color, w, h, sx, sy, 4, c);
      if (history && px >= 0 && py >= 0 && px <= width - 1 && py <= height - 1) {
        let lo = Infinity, hi = -Infinity;
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
          const v = image.color[(clamp(ix + i, 0, w - 1) + clamp(iy + j, 0, h - 1) * w) * 4 + c];
          lo = Math.min(lo, v); hi = Math.max(hi, v);
        }
        value = value * 0.1 + 0.9 * clamp(bilinear(history, width, height, px, py, 3, c), lo, hi);
      }
      result[p + c] = value;
    }
  }
  return result;
}

