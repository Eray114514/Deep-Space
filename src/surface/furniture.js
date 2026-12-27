// Procedural habitat material library & interior habitation/furniture props
// (GLSL patches with WGSL ports for WebGPU; pure-Node safe via DataTexture fallback).

import * as THREE from 'three';
import { mergeGeometries, mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { webgpuPort } from '../webgpu/registry.js';

const mergeAll = mergeGeometries;
const weldVertices = mergeVertices;
const creaseNormals = toCreasedNormals;

const NAMED_COLORS = {
  '#fff': [255, 255, 255, 255],
  '#ffffff': [255, 255, 255, 255],
  white: [255, 255, 255, 255],
  '#000': [0, 0, 0, 255],
  '#000000': [0, 0, 0, 255],
  black: [0, 0, 0, 255],
  transparent: [0, 0, 0, 0],
};

function parseCssColor(style) {
  if (!style) return [0, 0, 0, 255];
  if (typeof style === 'object' && style.__stops) {
    const stops = style.__stops;
    if (!stops.length) return [128, 128, 128, 255];
    let r = 0, g = 0, b = 0, a = 0;
    for (let i = 0; i < stops.length; i++) {
      r += stops[i][0];
      g += stops[i][1];
      b += stops[i][2];
      a += stops[i][3];
    }
    const inv = 1 / stops.length;
    return [Math.round(r * inv), Math.round(g * inv), Math.round(b * inv), Math.round(a * inv)];
  }
  const s = String(style).trim();
  if (NAMED_COLORS[s]) return NAMED_COLORS[s];
  if (s[0] === '#') {
    if (s.length === 4) {
      return [
        parseInt(s[1], 16) * 17,
        parseInt(s[2], 16) * 17,
        parseInt(s[3], 16) * 17,
        255,
      ];
    }
    if (s.length >= 7) {
      return [
        parseInt(s.slice(1, 3), 16) || 0,
        parseInt(s.slice(3, 5), 16) || 0,
        parseInt(s.slice(5, 7), 16) || 0,
        255,
      ];
    }
  }
  const m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i.exec(s);
  if (m) {
    return [
      Math.max(0, Math.min(255, Math.round(Number(m[1])))),
      Math.max(0, Math.min(255, Math.round(Number(m[2])))),
      Math.max(0, Math.min(255, Math.round(Number(m[3])))),
      m[4] !== undefined ? Math.max(0, Math.min(255, Math.round(Number(m[4]) * 255))) : 255,
    ];
  }
  return [128, 128, 128, 255];
}

function createNodeGradient() {
  return {
    __stops: [],
    addColorStop(_offset, color) {
      this.__stops.push(parseCssColor(color));
    },
  };
}

function createNodeCanvas(width, height) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const data = new Uint8ClampedArray(w * h * 4);
  const u32 = new Uint32Array(data.buffer);
  let tx = 0, ty = 0, sx = 1, sy = 1;
  let clipX0 = 0, clipY0 = 0, clipX1 = w, clipY1 = h;
  const stack = [];
  let pMinX = Infinity, pMinY = Infinity, pMaxX = -Infinity, pMaxY = -Infinity;

  const markPt = (x, y) => {
    const px = x * sx + tx;
    const py = y * sy + ty;
    if (px < pMinX) pMinX = px;
    if (py < pMinY) pMinY = py;
    if (px > pMaxX) pMaxX = px;
    if (py > pMaxY) pMaxY = py;
  };

  const fillBox = (x0f, y0f, x1f, y1f, style, alphaScale = 1) => {
    const x0 = Math.max(clipX0, Math.floor(Math.min(x0f, x1f)));
    const y0 = Math.max(clipY0, Math.floor(Math.min(y0f, y1f)));
    const x1 = Math.min(clipX1, Math.ceil(Math.max(x0f, x1f)));
    const y1 = Math.min(clipY1, Math.ceil(Math.max(y0f, y1f)));
    if (x1 <= x0 || y1 <= y0) return;
    const [cr, cg, cb, ca] = parseCssColor(style);
    const a = Math.max(0, Math.min(255, Math.round(ca * ctx.globalAlpha * alphaScale)));
    if (a <= 0) return;
    if (ctx.globalCompositeOperation === 'destination-out') {
      const keep = 1 - a / 255;
      for (let y = y0; y < y1; y++) {
        let idx = (y * w + x0) * 4 + 3;
        for (let x = x0; x < x1; x++, idx += 4) data[idx] = Math.round(data[idx] * keep);
      }
      return;
    }
    if (a === 255 && ctx.globalCompositeOperation === 'source-over') {
      const packed = ((255 << 24) | (cb << 16) | (cg << 8) | cr) >>> 0;
      if (x0 === 0 && x1 === w) {
        u32.fill(packed, y0 * w, y1 * w);
      } else {
        for (let y = y0; y < y1; y++) u32.fill(packed, y * w + x0, y * w + x1);
      }
      return;
    }
    const af = a / 255;
    const inv = 1 - af;
    for (let y = y0; y < y1; y++) {
      let idx = (y * w + x0) * 4;
      for (let x = x0; x < x1; x++, idx += 4) {
        data[idx] = cr * af + data[idx] * inv;
        data[idx + 1] = cg * af + data[idx + 1] * inv;
        data[idx + 2] = cb * af + data[idx + 2] * inv;
        data[idx + 3] = Math.min(255, a + data[idx + 3] * inv);
      }
    }
  };

  const ctx = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    font: '16px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    letterSpacing: '0px',
    shadowColor: 'transparent',
    shadowBlur: 0,
    filter: 'none',
    imageSmoothingQuality: 'low',
    save() {
      stack.push([
        tx, ty, sx, sy, clipX0, clipY0, clipX1, clipY1,
        this.fillStyle, this.strokeStyle, this.lineWidth, this.globalAlpha,
        this.globalCompositeOperation, this.font, this.textAlign, this.textBaseline,
      ]);
    },
    restore() {
      const s = stack.pop();
      if (!s) return;
      [
        tx, ty, sx, sy, clipX0, clipY0, clipX1, clipY1,
        this.fillStyle, this.strokeStyle, this.lineWidth, this.globalAlpha,
        this.globalCompositeOperation, this.font, this.textAlign, this.textBaseline,
      ] = s;
    },
    translate(dx, dy) { tx += dx * sx; ty += dy * sy; },
    scale(kx, ky) { sx *= kx; sy *= ky; },
    rotate() {},
    transform() {},
    resetTransform() { tx = 0; ty = 0; sx = 1; sy = 1; },
    setTransform(a, _b, _c, d, e, f) { sx = a; sy = d; tx = e; ty = f; },
    setLineDash() {},
    beginPath() { pMinX = Infinity; pMinY = Infinity; pMaxX = -Infinity; pMaxY = -Infinity; },
    closePath() {},
    moveTo(x, y) { markPt(x, y); },
    lineTo(x, y) { markPt(x, y); },
    arcTo(x1, y1, x2, y2) { markPt(x1, y1); markPt(x2, y2); },
    quadraticCurveTo(cpx, cpy, x, y) { markPt(cpx, cpy); markPt(x, y); },
    bezierCurveTo(cp1x, cp1y, cp2x, cp2y, x, y) { markPt(cp1x, cp1y); markPt(cp2x, cp2y); markPt(x, y); },
    rect(x, y, rw, rh) { markPt(x, y); markPt(x + rw, y + rh); },
    roundRect(x, y, rw, rh) { markPt(x, y); markPt(x + rw, y + rh); },
    arc(x, y, r) { markPt(x - r, y - r); markPt(x + r, y + r); },
    ellipse(x, y, rx, ry) { markPt(x - rx, y - ry); markPt(x + rx, y + ry); },
    clip() {
      if (Number.isFinite(pMinX)) {
        clipX0 = Math.max(clipX0, Math.max(0, Math.floor(pMinX)));
        clipY0 = Math.max(clipY0, Math.max(0, Math.floor(pMinY)));
        clipX1 = Math.min(clipX1, Math.min(w, Math.ceil(pMaxX)));
        clipY1 = Math.min(clipY1, Math.min(h, Math.ceil(pMaxY)));
      }
    },
    fill() {
      if (Number.isFinite(pMinX)) fillBox(pMinX, pMinY, pMaxX, pMaxY, this.fillStyle);
    },
    stroke() {
      if (Number.isFinite(pMinX)) {
        const pad = Math.max(0.5, this.lineWidth * 0.5);
        fillBox(pMinX - pad, pMinY - pad, pMaxX + pad, pMaxY + pad, this.strokeStyle, 0.35);
      }
    },
    fillRect(x, y, rw, rh) {
      fillBox(x * sx + tx, y * sy + ty, (x + rw) * sx + tx, (y + rh) * sy + ty, this.fillStyle);
    },
    strokeRect(x, y, rw, rh) {
      const lw = Math.max(1, this.lineWidth);
      const x0 = x * sx + tx, y0 = y * sy + ty, x1 = (x + rw) * sx + tx, y1 = (y + rh) * sy + ty;
      fillBox(x0, y0, x1, y0 + lw, this.strokeStyle);
      fillBox(x0, y1 - lw, x1, y1, this.strokeStyle);
      fillBox(x0, y0, x0 + lw, y1, this.strokeStyle);
      fillBox(x1 - lw, y0, x1, y1, this.strokeStyle);
    },
    clearRect(x, y, rw, rh) {
      const x0 = Math.max(0, Math.floor(x * sx + tx));
      const y0 = Math.max(0, Math.floor(y * sy + ty));
      const x1 = Math.min(w, Math.ceil((x + rw) * sx + tx));
      const y1 = Math.min(h, Math.ceil((y + rh) * sy + ty));
      if (x0 === 0 && x1 === w) u32.fill(0, y0 * w, y1 * w);
      else for (let row = y0; row < y1; row++) u32.fill(0, row * w + x0, row * w + x1);
    },
    fillText(str, x, y) {
      const m = /(\d+(?:\.\d+)?)px/.exec(this.font);
      const px = m ? Number(m[1]) : 14;
      const tw = String(str).length * px * 0.52;
      const ox = this.textAlign === 'center' ? x - tw * 0.5 : this.textAlign === 'right' ? x - tw : x;
      fillBox(ox * sx + tx, (y - px * 0.35) * sy + ty, (ox + tw) * sx + tx, (y + px * 0.35) * sy + ty, this.fillStyle, 0.75);
    },
    strokeText() {},
    measureText(str) {
      const m = /(\d+(?:\.\d+)?)px/.exec(this.font);
      const px = m ? Number(m[1]) : 14;
      return { width: String(str).length * px * 0.55 };
    },
    createLinearGradient() { return createNodeGradient(); },
    createRadialGradient() { return createNodeGradient(); },
    createImageData(iw, ih) {
      const cw = Math.max(1, Math.round(iw));
      const ch = Math.max(1, Math.round(ih));
      return { width: cw, height: ch, data: new Uint8ClampedArray(cw * ch * 4) };
    },
    getImageData(ix, iy, iw, ih) {
      const cw = Math.max(1, Math.round(iw));
      const ch = Math.max(1, Math.round(ih));
      if (ix === 0 && iy === 0 && cw === w && ch === h) {
        return { width: w, height: h, data: new Uint8ClampedArray(data) };
      }
      const out = new Uint8ClampedArray(cw * ch * 4);
      for (let r = 0; r < ch; r++) {
        const syRow = Math.max(0, Math.min(h - 1, Math.floor(iy + r)));
        for (let c = 0; c < cw; c++) {
          const sxCol = Math.max(0, Math.min(w - 1, Math.floor(ix + c)));
          const sIdx = (syRow * w + sxCol) * 4;
          const dIdx = (r * cw + c) * 4;
          out[dIdx] = data[sIdx];
          out[dIdx + 1] = data[sIdx + 1];
          out[dIdx + 2] = data[sIdx + 2];
          out[dIdx + 3] = data[sIdx + 3];
        }
      }
      return { width: cw, height: ch, data: out };
    },
    putImageData(img, dx, dy) {
      if (!img || !img.data) return;
      const ox = Math.round(dx);
      const oy = Math.round(dy);
      if (ox === 0 && oy === 0 && img.width === w && img.height === h) {
        data.set(img.data);
        return;
      }
      for (let r = 0; r < img.height; r++) {
        const tyRow = oy + r;
        if (tyRow < 0 || tyRow >= h) continue;
        const c0 = Math.max(0, -ox);
        const c1 = Math.min(img.width, w - ox);
        if (c1 <= c0) continue;
        const srcOff = (r * img.width + c0) * 4;
        const dstOff = (tyRow * w + (ox + c0)) * 4;
        data.set(img.data.subarray(srcOff, srcOff + (c1 - c0) * 4), dstOff);
      }
    },
    drawImage(src, dx = 0, dy = 0, dw = src.width, dh = src.height) {
      if (!src || !src.__data) return;
      const x0 = Math.round(dx * sx + tx);
      const y0 = Math.round(dy * sy + ty);
      const rw = Math.max(1, Math.round(dw * sx));
      const rh = Math.max(1, Math.round(dh * sy));
      const sData = src.__data;
      const sw = src.width, sh = src.height;
      for (let r = 0; r < rh; r++) {
        const py = y0 + r;
        if (py < clipY0 || py >= clipY1) continue;
        const sr = Math.min(sh - 1, Math.floor((r / rh) * sh));
        for (let c = 0; c < rw; c++) {
          const px = x0 + c;
          if (px < clipX0 || px >= clipX1) continue;
          const sc = Math.min(sw - 1, Math.floor((c / rw) * sw));
          const si = (sr * sw + sc) * 4;
          const di = (py * w + px) * 4;
          const sa = sData[si + 3];
          if (sa === 255) {
            data[di] = sData[si];
            data[di + 1] = sData[si + 1];
            data[di + 2] = sData[si + 2];
            data[di + 3] = 255;
          } else if (sa > 0) {
            const af = sa / 255, inv = 1 - af;
            data[di] = sData[si] * af + data[di] * inv;
            data[di + 1] = sData[si + 1] * af + data[di + 1] * inv;
            data[di + 2] = sData[si + 2] * af + data[di + 2] * inv;
            data[di + 3] = Math.min(255, sa + data[di + 3] * inv);
          }
        }
      }
    },
  };

  return {
    __isNodeCanvas: true,
    __data: data,
    width: w,
    height: h,
    getContext() { return ctx; },
  };
}

var TAU = Math.PI * 2, DEG = Math.PI / 180, clamp = (value, min, max) => value < min ? min : value > max ? max : value, saturate = (value) => value < 0 ? 0 : value > 1 ? 1 : value, lerp = (from, to, amount) => from + (to - from) * amount, inverseLerp = (edge0, edge1, x) => saturate((x - edge0) / (edge1 - edge0));
var smoothRange = (edge0, edge1, x) => {
  let ratio = inverseLerp(edge0, edge1, x);
  return ratio * ratio * (3 - 2 * ratio);
}, damp = (current, target, rate, dt) => lerp(current, target, 1 - Math.exp(-rate * dt)), easeOutCubic = (value) => 1 - Math.pow(1 - saturate(value), 3), smoothUnit = (value) => (value = saturate(value), value * value * (3 - 2 * value));
function seededRng(seed = 1) {
  let state = seed >>> 0, random = () => {
    state = state + 1831565813 >>> 0;
    let value = state;
    return value = Math.imul(value ^ value >>> 15, value | 1), value ^= value + Math.imul(value ^ value >>> 7, value | 61), ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
  return random.range = (value, max) => value + (max - value) * random(), random.int = (value, max) => Math.floor(value + (max - value + 1) * random()), random.pick = (value) => value[Math.floor(random() * value.length)], random.sign = () => random() < 0.5 ? -1 : 1, random;
}
function normalizeGeometry(geometry) {
  let out = geometry.index ? geometry.toNonIndexed() : geometry;
  out.attributes.normal || out.computeVertexNormals(), out.attributes.uv || out.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(out.attributes.position.count * 2), 2));
  for (let attribute of Object.keys(out.attributes)) attribute !== "position" && attribute !== "normal" && attribute !== "uv" && out.deleteAttribute(attribute);
  return out.morphAttributes = {}, out;
}
function makeCanvas(width, height = width) {
  if (typeof document !== 'undefined' && document && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  return createNodeCanvas(width, height);
}
function makeValueNoise(seed = 1) {
  let random = seededRng(seed), perm = new Uint8Array(512), shuffled = Array.from({ length: 256 }, (_, value) => value);
  for (let index = 255; index > 0; index--) {
    let swap = Math.floor(random() * (index + 1));
    [shuffled[index], shuffled[swap]] = [shuffled[swap], shuffled[index]];
  }
  for (let index = 0; index < 512; index++) perm[index] = shuffled[index & 255];
  let values = new Float32Array(256);
  for (let index = 0; index < 256; index++) values[index] = random();
  let lattice = (x, y) => values[perm[(x & 255) + perm[y & 255]] & 255], fade = (x) => x * x * x * (x * (x * 6 - 15) + 10);
  function noise(x, y, period = 0) {
    let x0 = Math.floor(x), y0 = Math.floor(y), fx = fade(x - x0), fy = fade(y - y0), x1 = x0 + 1, y1 = y0 + 1;
    period && (x0 = (x0 % period + period) % period, y0 = (y0 % period + period) % period, x1 = (x1 % period + period) % period, y1 = (y1 % period + period) % period);
    let v00 = lattice(x0, y0), v10 = lattice(x1, y0), v01 = lattice(x0, y1), v11 = lattice(x1, y1);
    return lerp(lerp(v00, v10, fx), lerp(v01, v11, fx), fy);
  }
  function fbm(x, y, octaves = 4, period = 0, gain = 0.5, lacunarity = 2) {
    let amplitude = 0.5, sum = 0, norm = 0, cycle = period;
    for (let octave = 0; octave < octaves; octave++) sum += amplitude * noise(x, y, cycle), norm += amplitude, x *= lacunarity, y *= lacunarity, cycle *= lacunarity, amplitude *= gain;
    return sum / norm;
  }
  return { noise: noise, fbm: fbm };
}
var FIELD_SIZE = 256, FIELD_MASK = FIELD_SIZE - 1, TAU2 = Math.PI * 2;
function makeNoiseField(seed, frequency, octaves, gain = 0.5) {
  let noise = makeValueNoise(seed), field = new Float32Array(FIELD_SIZE * FIELD_SIZE), step = frequency / FIELD_SIZE, lowest = 1, highest = 0;
  for (let row = 0, index = 0; row < FIELD_SIZE; row++) for (let column = 0; column < FIELD_SIZE; column++, index++) {
    let value = noise.fbm(column * step, row * step, octaves, frequency, gain);
    field[index] = value, value < lowest && (lowest = value), value > highest && (highest = value);
  }
  let scale = 1 / (highest - lowest);
  for (let index = 0; index < field.length; index++) field[index] = (field[index] - lowest) * scale;
  return field;
}
function makeCellFields(seed, cells) {
  let pointX = new Float32Array(cells * cells), pointY = new Float32Array(cells * cells);
  for (let row = 0; row < cells; row++) for (let column = 0; column < cells; column++) pointX[row * cells + column] = column + 0.1 + 0.8 * hashCell(column, row, seed), pointY[row * cells + column] = row + 0.1 + 0.8 * hashCell(column, row, seed + 1);
  let nearest = new Float32Array(FIELD_SIZE * FIELD_SIZE), edge = new Float32Array(FIELD_SIZE * FIELD_SIZE), step = cells / FIELD_SIZE;
  for (let row = 0; row < FIELD_SIZE; row++) for (let column = 0; column < FIELD_SIZE; column++) {
    let x = (column + 0.5) * step, y = (row + 0.5) * step, cellX = Math.floor(x), cellY = Math.floor(y), first = 9, second = 9;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      let gridX = cellX + dx, gridY = cellY + dy, wrapX = (gridX % cells + cells) % cells, wrapY = (gridY % cells + cells) % cells, cell = wrapY * cells + wrapX, offsetX = pointX[cell] + (gridX - wrapX) - x, offsetY = pointY[cell] + (gridY - wrapY) - y, distance = Math.sqrt(offsetX * offsetX + offsetY * offsetY);
      distance < first ? (second = first, first = distance) : distance < second && (second = distance);
    }
    nearest[row * FIELD_SIZE + column] = first > 1 ? 1 : first, edge[row * FIELD_SIZE + column] = second - first > 1 ? 1 : second - first;
  }
  return [nearest, edge];
}
var broadNoise, midNoise, fineNoise, grainNoise, warpNoise, cellNearField, cellEdgeField;
function sampleField(field, x, y) {
  let x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
  x0 &= FIELD_MASK, y0 &= FIELD_MASK;
  let x1 = x0 + 1 & FIELD_MASK, rowLow = y0 << 8, rowHigh = (y0 + 1 & FIELD_MASK) << 8, v00 = field[rowLow + x0], v10 = field[rowLow + x1], v01 = field[rowHigh + x0], v11 = field[rowHigh + x1];
  return v00 + (v10 - v00) * fx + (v01 - v00) * fy + (v00 - v10 - v01 + v11) * fx * fy;
}
var rowScratch = Array.from({ length: 14 }, () => new Float32Array(FIELD_SIZE + 1));
function blendRow(slot, field, y) {
  let row = rowScratch[slot], y0 = Math.floor(y), fy = y - y0;
  y0 &= FIELD_MASK;
  let low = y0 << 8, high = (y0 + 1 & FIELD_MASK) << 8;
  for (let index = 0; index < FIELD_SIZE; index++) {
    let value = field[low + index];
    row[index] = value + (field[high + index] - value) * fy;
  }
  return row[FIELD_SIZE] = row[0], row;
}
function sampleRow(row, x) {
  let cell = Math.floor(x), index = cell & FIELD_MASK;
  return row[index] + (row[index + 1] - row[index]) * (x - cell);
}
function hashCell(x, y, seed = 0) {
  let hash = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 1442695041) | 0;
  return hash = Math.imul(hash ^ hash >>> 13, 1274126177), hash ^= hash >>> 16, (hash >>> 0) / 4294967296;
}
function smoothBand(edge0, edge1, x) {
  let ratio = (x - edge0) / (edge1 - edge0);
  return ratio = ratio < 0 ? 0 : ratio > 1 ? 1 : ratio, ratio * ratio * (3 - 2 * ratio);
}
var wrap = (value, size) => (value % size + size) % size, mix = (from, to, amount) => from + (to - from) * amount, clampUnit = (value) => value < 0 ? 0 : value > 1 ? 1 : value;
function lcgRandom(seed) {
  let state = seed >>> 0;
  return () => (state = Math.imul(state, 1664525) + 1013904223 >>> 0) / 4294967296;
}
var ANISOTROPY = 8;
function makeTexture(data, width, height, srgb, tile) {
  let texture = new THREE.DataTexture(new Uint8Array(data.buffer), width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
  return texture.wrapS = texture.wrapT = THREE.RepeatWrapping, texture.magFilter = THREE.LinearFilter, texture.minFilter = THREE.LinearMipmapLinearFilter, texture.generateMipmaps = true, texture.anisotropy = ANISOTROPY, srgb && (texture.colorSpace = THREE.SRGBColorSpace), texture.repeat.set(1 / tile[0], 1 / tile[1]), texture.userData.tile = tile, texture.needsUpdate = true, texture;
}
function heightToNormal(height, width, rows, sizeX, sizeY, gain = 1) {
  let out = new Uint8ClampedArray(width * rows * 4), maskX = width - 1, maskY = rows - 1, scaleX = gain * 0.125 / sizeX, scaleY = gain * 0.125 / sizeY;
  for (let row = 0; row < rows; row++) {
    let above = (row - 1 & maskY) * width, here = row * width, below = (row + 1 & maskY) * width;
    for (let column = 0; column < width; column++) {
      let left = column - 1 & maskX, right = column + 1 & maskX, nw = height[above + left], ne = height[above + right], sw = height[below + left], se = height[below + right], nx = -(ne + 2 * height[here + right] + se - (nw + 2 * height[here + left] + sw)) * scaleX, ny = -(sw + 2 * height[below + column] + se - (nw + 2 * height[above + column] + ne)) * scaleY, invLength = 1 / Math.sqrt(nx * nx + ny * ny + 1), index = here + column << 2;
      out[index] = (nx * invLength * 0.5 + 0.5) * 255 + 0.5, out[index + 1] = (ny * invLength * 0.5 + 0.5) * 255 + 0.5, out[index + 2] = (invLength * 0.5 + 0.5) * 255 + 0.5, out[index + 3] = 255;
    }
  }
  return out;
}
function makeSurfaceMaps(surface) {
  let tile = Array.isArray(surface.tile) ? surface.tile : [surface.tile, surface.tile], maps = { tile: tile };
  return surface.alb && (maps.map = makeTexture(surface.alb, surface.W, surface.H, true, tile)), surface.hgt && (maps.normalMap = makeTexture(heightToNormal(surface.hgt, surface.W, surface.H, tile[0] * 1e3 / surface.W, tile[1] * 1e3 / surface.H, surface.gain ?? 1), surface.W, surface.H, false, tile)), surface.orm && (maps.roughnessMap = makeTexture(surface.orm, surface.W, surface.H, false, tile)), maps;
}
var makePixels = (count) => new Uint8ClampedArray(count * 4);
function drawScratch(field, size, x0, y0, x1, y1, strength) {
  let dx = x1 - x0, dy = y1 - y0, steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) * 1.4)), mask = size - 1, weight = strength / 1.4;
  for (let step = 0; step <= steps; step++) {
    let ratio = step / steps, px = x0 + dx * ratio, py = y0 + dy * ratio, ix = Math.floor(px), iy = Math.floor(py), fx = px - ix, fy = py - iy, amount = weight * Math.min(1, 6 * ratio, 6 * (1 - ratio)), row = (iy & mask) * size, nextRow = (iy + 1 & mask) * size, col = ix & mask, nextCol = ix + 1 & mask;
    field[row + col] += amount * (1 - fx) * (1 - fy), field[row + nextCol] += amount * fx * (1 - fy), field[nextRow + col] += amount * (1 - fx) * fy, field[nextRow + nextCol] += amount * fx * fy;
  }
}
function stampDot(field, size, cx, cy, radius, strength, hardness = 0.5) {
  let mask = size - 1, xMin = Math.floor(cx - radius - 1), xMax = Math.ceil(cx + radius + 1), yMin = Math.floor(cy - radius - 1), yMax = Math.ceil(cy + radius + 1);
  for (let y = yMin; y <= yMax; y++) for (let x = xMin; x <= xMax; x++) {
    let distance = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / radius, value = strength * (1 - smoothBand(hardness, 1.15, distance)), index = (y & mask) * size + (x & mask);
    value > field[index] && (field[index] = value);
  }
}
function drawCrack(field, size, random, x, y, angle, length, strength, branchChance = 0.012) {
  let drift = 0;
  for (let travelled = 0; travelled < length; ) {
    let step = 3 + random() * 6;
    drift = drift * 0.7 + (random() - 0.5) * 0.9;
    let heading = angle + drift, nextX = x + Math.cos(heading) * step, nextY = y + Math.sin(heading) * step;
    drawScratch(field, size, x, y, nextX, nextY, strength * (0.55 + 0.45 * random()) * Math.min(1, (length - travelled) / 40 + 0.25)), x = nextX, y = nextY, travelled += step, angle += (random() - 0.5) * 0.12, random() < branchChance * step && length - travelled > 30 && drawCrack(field, size, random, x, y, angle + (random() < 0.5 ? -1 : 1) * (0.5 + random() * 0.6), (length - travelled) * 0.45, strength * 0.7, 0);
  }
}
function makeDetailMap(size, heightField, albedoShift, roughShift, gain, tile) {
  let data = heightToNormal(heightField, size, size, 1, 1, gain), count = size * size, albedoMean = 0, roughMean = 0;
  for (let index = 0; index < count; index++) albedoShift && (albedoMean += albedoShift[index] < -1 ? -1 : albedoShift[index] > 1 ? 1 : albedoShift[index]), roughShift && (roughMean += roughShift[index] < -1 ? -1 : roughShift[index] > 1 ? 1 : roughShift[index]);
  albedoMean /= count, roughMean /= count;
  for (let index = 0, offset = 0; index < count; index++, offset += 4) data[offset + 2] = 127.5 + 127.5 * (albedoShift ? (albedoShift[index] < -1 ? -1 : albedoShift[index] > 1 ? 1 : albedoShift[index]) - albedoMean : 0), data[offset + 3] = 127.5 + 127.5 * (roughShift ? (roughShift[index] < -1 ? -1 : roughShift[index] > 1 ? 1 : roughShift[index]) - roughMean : 0);
  let texture = makeTexture(data, size, size, false, [1, 1]);
  return texture.userData.tile = [tile, tile], texture;
}
function makePolishDetail() {
  let scratches = new Float32Array(262144), pits = new Float32Array(262144), random = lcgRandom(4101);
  for (let index = 0; index < 230; index++) {
    let angle = random() * TAU2, length = 14 + random() * random() * 150, x = random() * 512, y = random() * 512;
    drawScratch(scratches, 512, x, y, x + Math.cos(angle) * length, y + Math.sin(angle) * length, 0.25 + random() * 0.75);
  }
  for (let index = 0; index < 7; index++) {
    let angle = random() * TAU2, length = random() * 512, scratch = random() * 512, grainA = 60 + random() * 150;
    for (let grainB = 0; grainB < 9; grainB++) {
      let offset = (random() - 0.5) * 16, tilt = angle + (random() - 0.5) * 0.08, along = (random() - 0.5) * 30, px = length - Math.sin(angle) * offset + Math.cos(angle) * along, py = scratch + Math.cos(angle) * offset + Math.sin(angle) * along;
      drawScratch(scratches, 512, px, py, px + Math.cos(tilt) * grainA * (0.4 + random() * 0.6), py + Math.sin(tilt) * grainA * (0.4 + random() * 0.6), 0.2 + random() * 0.5);
    }
  }
  for (let index = 0; index < 110; index++) stampDot(pits, 512, random() * 512, random() * 512, 0.7 + random() * random() * 1.6, 0.4 + random() * 0.6, 0.3);
  let heights = new Float32Array(262144), albedo = new Float32Array(262144), rough = new Float32Array(262144);
  for (let index = 0, angle = 0; index < 512; index++) for (let length = 0; length < 512; length++, angle++) {
    let x = scratches[angle] > 1 ? 1 : scratches[angle], y = sampleField(fineNoise, length + 9, index + 31) - 0.5, grainB = sampleField(midNoise, length * 0.5 + 77, index * 0.5 + 5) - 0.5;
    heights[angle] = -x * 0.5 - pits[angle] * 1.6 + y * 1.1, albedo[angle] = x * 0.9 + pits[angle] * 0.7 + grainB * 0.35 + (hashCell(length, index, 5) - 0.5) * 0.12, rough[angle] = -pits[angle] * 0.8 - x * 0.1 + (sampleField(cellNearField, length * 3 + 5, index * 3 + 9) - 0.5) * 0.3 + (hashCell(length, index, 6) - 0.5) * 0.1;
  }
  return makeDetailMap(512, heights, albedo, rough, 1, 0.33);
}
function makeGritDetail() {
  let grains = new Float32Array(262144), random = lcgRandom(4202);
  for (let index = 0; index < 620; index++) stampDot(grains, 512, random() * 512, random() * 512, 0.8 + random() * random() * random() * 4.2, 0.45 + random() * 0.55, 0.35);
  let heights = new Float32Array(262144), albedo = new Float32Array(262144), rough = new Float32Array(262144);
  for (let r = 0, l = 0; r < 512; r++) for (let x = 0; x < 512; x++, l++) {
    let noise = 0.45 * hashCell(x, r, 7) + 0.55 * sampleField(grainNoise, x * 2 + 3, r * 2 + 8), cloud = sampleField(fineNoise, x + 40, r + 12) - 0.5, grain = grains[l];
    heights[l] = (noise - 0.5) * 1.5 + cloud * 1.2 - grain * 3.4, albedo[l] = (noise - 0.5) * 0.9 + grain * 0.5 + cloud * 0.3, rough[l] = (noise - 0.5) * 0.42 + cloud * 0.2 - grain * 1;
  }
  return makeDetailMap(512, heights, albedo, rough, 1, 0.31);
}
function makeFibreDetail() {
  let scale = 0.0859375, pointX = new Float32Array(22 * 22), pointY = new Float32Array(22 * 22), tone = new Float32Array(22 * 22), angle = new Float32Array(22 * 22);
  for (let row = 0; row < 22; row++) for (let column = 0; column < 22; column++) {
    let index = row * 22 + column;
    pointX[index] = column + 0.15 + 0.7 * hashCell(column, row, 31), pointY[index] = row + 0.15 + 0.7 * hashCell(column, row, 32), tone[index] = hashCell(column, row, 33), angle[index] = hashCell(column, row, 34) * TAU2;
  }
  let heights = new Float32Array(65536), rough = new Float32Array(65536);
  for (let row = 0, column = 0; row < 256; row++) for (let u = 0; u < 256; u++, column++) {
    let px = (u + 0.5) * scale, py = (row + 0.5) * scale, cellX = Math.floor(px), cellY = Math.floor(py), first = 9, second = 9, nearest = 0, nearX = 0, nearY = 0;
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      let gridX = cellX + ox, gridY = cellY + oy, wrapX = wrap(gridX, 22), wrapY = wrap(gridY, 22), cell = wrapY * 22 + wrapX, offsetX = pointX[cell] + (gridX - wrapX) - px, offsetY = pointY[cell] + (gridY - wrapY) - py, distance = Math.sqrt(offsetX * offsetX + offsetY * offsetY);
      distance < first ? (second = first, first = distance, nearest = cell, nearX = offsetX, nearY = offsetY) : distance < second && (second = distance);
    }
    let edge = smoothBand(0, 0.42, second - first), ridge = 0.5 + 0.5 * Math.sin(Math.atan2(nearY, nearX) * 3 + angle[nearest] + first * 9), speck = hashCell(u, row, 35);
    heights[column] = edge * (2.2 + 0.9 * ridge) + (nearX * Math.cos(angle[nearest]) + nearY * Math.sin(angle[nearest])) * 1.3 + speck * 0.5, rough[column] = (edge - 0.62) * 1 + (tone[nearest] - 0.5) * 0.7 + (ridge - 0.5) * 0.22 * edge + (speck - 0.5) * 0.25;
  }
  return makeDetailMap(256, heights, null, rough, 0.55, 0.07);
}
function makeBrushedDetail() {
  let scratches = new Float32Array(262144), random = lcgRandom(4404);
  for (let index = 0; index < 46; index++) {
    let angle = (random() - 0.5) * 2.4 + (random() < 0.5 ? 0 : Math.PI / 2), length = 20 + random() * 130, x = random() * 512, y = random() * 512;
    drawScratch(scratches, 512, x, y, x + Math.cos(angle) * length, y + Math.sin(angle) * length, 0.3 + random() * 0.7);
  }
  let heights = new Float32Array(262144), albedo = new Float32Array(262144), rough = new Float32Array(262144), streak = (x, row, period, seed) => {
    let scaled = x / period, cell = Math.floor(scaled), frac = scaled - cell, faded = frac * frac * (3 - 2 * frac), count = 512 / period;
    return mix(hashCell(cell % count, row, seed), hashCell((cell + 1) % count, row, seed), faded);
  };
  for (let index = 0, angle = 0; index < 512; index++) for (let length = 0; length < 512; length++, angle++) {
    let x = index + 1 & 511, y = 0.42 * hashCell(7, index, 40) + 0.3 * streak(length, index, 128, 41) + 0.28 * streak(length + 37, index, 32, 42), below = 0.42 * hashCell(7, x, 40) + 0.3 * streak(length, x, 128, 41) + 0.28 * streak(length + 37, x, 32, 42), blend = y * 0.75 + below * 0.25, scratch = scratches[angle] > 1 ? 1 : scratches[angle], cloud = sampleField(midNoise, length * 0.5, index * 0.5) - 0.5;
    heights[angle] = blend * 1.6 - scratch * 1.5, albedo[angle] = (blend - 0.5) * 1.5 + scratch * 0.6 + cloud * 0.08, rough[angle] = (blend - 0.5) * 0.6 - scratch * 0.2;
  }
  return makeDetailMap(512, heights, albedo, rough, 0.75, 0.24);
}
function makeSmudgeDetail() {
  let smears = new Float32Array(262144), random = lcgRandom(4505), mask = 511;
  for (let index = 0; index < 40; index++) {
    let x = random() * 512, y = random() * 512, angle = random() * TAU2, radiusA = 7 + random() * 7, radiusB = radiusA * (1.3 + random() * 0.6), strength = 0.35 + random() * 0.65, cos = Math.cos(angle), sin = Math.sin(angle), reach = Math.ceil(radiusB + 2);
    for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
      let localX = (dx * cos + dy * sin) / radiusA, localY = (-dx * sin + dy * cos) / radiusB, distance = Math.sqrt(localX * localX + localY * localY);
      if (distance >= 1.1) continue;
      let index = ((y + dy | 0) & mask) * 512 + ((x + dx | 0) & mask), ripple = 0.72 + 0.28 * Math.sin((Math.hypot(localX * radiusA, localY * radiusB * 0.8) + localX * 2) * 2.6), value = strength * (1 - smoothBand(0.55, 1.05, distance)) * ripple * (0.6 + 0.4 * sampleField(grainNoise, (x + dx) * 2, (y + dy) * 2));
      value > smears[index] && (smears[index] = value);
    }
  }
  let wipes = new Float32Array(262144);
  for (let index = 0; index < 9; index++) {
    let x = random() * 512, y = random() * 512, angle = random() * TAU2, turn = (random() - 0.5) * 0.02, strength = 0.05 + random() * 0.08;
    for (let step = 0; step < 70; step++) {
      let nextX = x + Math.cos(angle) * 6, nextY = y + Math.sin(angle) * 6;
      for (let offset = -7; offset <= 7; offset += 1.4) drawScratch(wipes, 512, x - Math.sin(angle) * offset, y + Math.cos(angle) * offset, nextX - Math.sin(angle) * offset, nextY + Math.cos(angle) * offset, strength * (0.4 + 0.6 * hashCell(offset * 10, index, 46)));
      x = nextX, y = nextY, angle += turn;
    }
  }
  let albedo = new Float32Array(262144), rough = new Float32Array(262144), height = new Float32Array(262144);
  for (let index = 0; index < 262144; index++) rough[index] = smears[index] + Math.min(0.5, wipes[index]) - 0.08, height[index] = -smears[index] * 0.06;
  return makeDetailMap(512, albedo, rough, height, 1, 0.3);
}
function makeMacroNoise() {
  let pixels = makePixels(262144), broad = new Float32Array(262144), fine = new Float32Array(262144);
  for (let row = 0, index = 0; row < 512; row++) {
    let v = row * 0.5, rowA = blendRow(0, broadNoise, v), rowB = blendRow(1, midNoise, v + 90), rowC = blendRow(2, warpNoise, v + 30), rowD = blendRow(3, midNoise, v * 2 + 3), warpRowX = blendRow(4, broadNoise, v + 5), warpRowY = blendRow(5, broadNoise, v + 33), rowFine = blendRow(6, fineNoise, v * 2 + 70), rowBrushA = blendRow(7, fineNoise, v + 9), rowBrushB = blendRow(8, grainNoise, v + 3), rowBrushC = blendRow(9, midNoise, v + 77);
    for (let column = 0; column < 512; column++, index++) {
      let x = column * 0.5, offset = index << 2;
      pixels[offset] = (sampleRow(rowA, x) * 0.65 + sampleRow(rowB, x + 40) * 0.35) * 255, pixels[offset + 1] = (sampleRow(rowC, x + 120) * 0.7 + sampleRow(rowD, x * 2 + 7) * 0.3) * 255;
      let warpX = (sampleRow(warpRowX, x + 17) - 0.5) * 70, warpY = (sampleRow(warpRowY, x + 91) - 0.5) * 70;
      broad[index] = sampleField(warpNoise, x + warpX + 60, v + warpY + 10) * 0.5 + sampleField(midNoise, x * 2 + warpX + 11, v * 2 + warpY + 50) * 0.32 + sampleRow(rowFine, x * 2 + 3) * 0.18, fine[index] = sampleRow(rowBrushA, x * 8 + 5) * 0.5 + sampleRow(rowBrushB, x * 4 + 9) * 0.3 + sampleRow(rowBrushC, x * 2) * 0.2;
    }
  }
  let equalize = (field, channel) => {
    let histogram = new Uint32Array(4096);
    for (let index = 0; index < 262144; index++) histogram[Math.min(4095, field[index] * 4096 | 0)]++;
    let cumulative = new Float32Array(4096), total = 0;
    for (let index = 0; index < 4096; index++) total += histogram[index], cumulative[index] = total / 262144;
    for (let index = 0; index < 262144; index++) pixels[(index << 2) + channel] = cumulative[Math.min(4095, field[index] * 4096 | 0)] * 255;
  };
  return equalize(broad, 2), equalize(fine, 3), makeTexture(pixels, 512, 512, false, [1, 1]);
}
function makeSolidTexture(red, green, blue, alpha, srgb) {
  let texture = makeTexture(new Uint8ClampedArray([red, green, blue, alpha]), 1, 1, srgb, [1, 1]);
  return texture.generateMipmaps = false, texture.minFilter = THREE.LinearFilter, texture.anisotropy = 1, texture;
}
function makeMarble() {
  let albedo = makePixels(1048576), orm = makePixels(1048576), height = new Float32Array(1048576);
  for (let row = 0; row < 1024; row++) {
    let v = row / 1024, rowAt = row * 0.25, warpRowA = blendRow(0, broadNoise, rowAt), warpRowB = blendRow(1, warpNoise, rowAt + 77), warpRowC = blendRow(2, fineNoise, rowAt * 2 + 40), grainRow = blendRow(3, grainNoise, row * 0.5 + 9), widthRow = blendRow(4, midNoise, rowAt + 40), maskRow = blendRow(5, warpNoise, rowAt * 2 + 10), patchRow = blendRow(6, fineNoise, rowAt * 2 + 17), branchRow = blendRow(7, midNoise, rowAt * 2 + 150), faintRow = blendRow(8, midNoise, rowAt * 2 + 190), cloudRow = blendRow(9, midNoise, rowAt + 250), hairRow = blendRow(10, warpNoise, rowAt * 2 + 140);
    for (let column = 0; column < 1024; column++) {
      let u = column / 1024, x = column * 0.25, index = row * 1024 + column, warpA = sampleRow(warpRowA, x) - 0.5, warpB = sampleRow(warpRowB, x + 31) - 0.5, warpC = sampleRow(warpRowC, x * 2 + 5) - 0.5, grain = sampleRow(grainRow, column * 0.5 + 3) - 0.5, widthNoise = sampleRow(widthRow, x + 200), maskNoise = sampleRow(maskRow, x * 2 + 300), veinMask = smoothBand(0.3, 0.6, maskNoise), patch = sampleRow(patchRow, x * 2 + 61), phase = 2 * u + v + warpA * 0.42 + warpB * 0.22 + warpC * 0.04 + grain * 2e-3, distance = Math.abs(phase - Math.floor(phase) - 0.5), width = 6e-3 + 0.04 * widthNoise * widthNoise, vein = (1 - smoothBand(width * 0.15, width, distance)) * veinMask * (0.45 + 0.75 * patch), offset = Math.abs(distance - width * (0.35 + 0.5 * patch)), sideVein = (1 - smoothBand(4e-4, 4e-3, offset)) * veinMask * smoothBand(0.2, 0.5, widthNoise + patch * 0.4), edge = (1 - smoothBand(4e-4, 34e-4 + 4e-3 * widthNoise, distance)) * (0.25 + 0.75 * veinMask), halo = (1 - smoothBand(0, width * 2.2 + 0.02, distance)) * veinMask, branch = sampleRow(branchRow, x * 2 + 70);
      phase += 0.035 + (branch - 0.5) * 0.12;
      let branchDist = Math.abs(phase - Math.floor(phase) - 0.5), branchVein = (1 - smoothBand(5e-4, 42e-4, branchDist)) * smoothBand(0.34, 0.6, branch) * 0.6, faint = sampleRow(faintRow, x * 2 + 9);
      phase = -u + 2 * v + warpA * 0.5 - warpB * 0.6 + warpC * 0.05 + grain * 2e-3;
      let faintDist = Math.abs(phase - Math.floor(phase) - 0.5), faintVein = (1 - smoothBand(8e-4, 5e-3, faintDist)) * smoothBand(0.56, 0.8, faint) * 0.55, cloud = smoothBand(0.3, 0.8, sampleRow(cloudRow, x + 400));
      phase = 3 * u - v + warpB * 0.7 + warpA * 0.3 + warpC * 0.08;
      let hairDist = Math.abs(phase - Math.floor(phase) - 0.5), hairVein = (1 - smoothBand(3e-4, 32e-4, hairDist)) * smoothBand(0.6, 0.85, sampleRow(hairRow, x * 2 + 90)) * 0.3, gold = smoothBand(0.02, 0.22, warpB) * smoothBand(0.35, 0.6, patch), red = 230, green = 225, blue = 216;
      red = mix(red, 213, cloud * 0.5), green = mix(green, 207, cloud * 0.5), blue = mix(blue, 199, cloud * 0.5);
      let haloMix = halo * 0.24;
      red = mix(red, 194, haloMix), green = mix(green, 188, haloMix), blue = mix(blue, 180, haloMix);
      let veinMix = Math.min(1, vein) * 0.72;
      red = mix(red, mix(156, 196, gold), veinMix), green = mix(green, mix(154, 172, gold), veinMix), blue = mix(blue, mix(155, 136, gold), veinMix);
      let core = Math.min(1, sideVein * 0.8 + edge * 0.9);
      red = mix(red, mix(92, 150, gold), core), green = mix(green, mix(91, 116, gold), core), blue = mix(blue, mix(96, 70, gold), core), red = mix(red, 128, branchVein), green = mix(green, 121, branchVein), blue = mix(blue, 114, branchVein), red = mix(red, 146, faintVein), green = mix(green, 137, faintVein), blue = mix(blue, 126, faintVein), red = mix(red, 160, hairVein), green = mix(green, 152, hairVein), blue = mix(blue, 142, hairVein);
      let tone = 1 + warpC * 0.035 + grain * 0.025, texel = index << 2;
      albedo[texel] = red * tone, albedo[texel + 1] = green * tone, albedo[texel + 2] = blue * tone, albedo[texel + 3] = 255, height[index] = warpA * 5 + warpB * 2.4 + warpC * 0.3 - core * 0.035 - branchVein * 0.015;
      let matte = widthNoise * 0.5 + patch * 0.5;
      orm[texel] = 255 * (1 - 0.1 * core), orm[texel + 1] = 255 * Math.min(1, 0.066 + 0.07 * matte * matte + core * 0.07 + branchVein * 0.03 + faintVein * 0.02 + veinMix * 0.02), orm[texel + 2] = 255, orm[texel + 3] = 0;
    }
  }
  return makeSurfaceMaps({ W: 1024, H: 1024, alb: albedo, hgt: height, orm: orm, tile: 2.4 });
}
function makeDarkMarble() {
  let albedo = makePixels(1048576), orm = makePixels(1048576), height = new Float32Array(1048576);
  for (let row = 0; row < 1024; row++) {
    let v = row / 1024, rowAt = row * 0.25, warpRowA = blendRow(0, broadNoise, rowAt), warpRowB = blendRow(1, warpNoise, rowAt + 77), warpRowC = blendRow(2, fineNoise, rowAt + 40), grainRow = blendRow(3, grainNoise, row * 0.5 + 9), widthRow = blendRow(4, midNoise, rowAt + 40), maskRow = blendRow(5, warpNoise, rowAt + 10), branchRow = blendRow(6, fineNoise, rowAt * 2 + 3), thinRow = blendRow(7, midNoise, rowAt + 150), faintRow = blendRow(8, midNoise, rowAt * 2 + 190), patchRowA = blendRow(9, midNoise, rowAt + 250), patchRowB = blendRow(10, fineNoise, rowAt * 2 + 71), goldRow = blendRow(11, warpNoise, rowAt * 2 + 140), bumpRow = blendRow(12, broadNoise, rowAt + 3), roughRow = blendRow(13, fineNoise, rowAt);
    for (let column = 0; column < 1024; column++) {
      let u = column / 1024, x = column * 0.25, index = row * 1024 + column, warpA = sampleRow(warpRowA, x) - 0.5, warpB = sampleRow(warpRowB, x + 31) - 0.5, warpC = sampleRow(warpRowC, x + 5) - 0.5, grain = sampleRow(grainRow, column * 0.5 + 3) - 0.5, widthNoise = sampleRow(widthRow, x + 200), mask = smoothBand(0.36, 0.7, sampleRow(maskRow, x + 300)), phase = 2 * u + v + warpA * 1 + warpB * 0.5 + warpC * 0.05 + grain * 4e-3, distance = Math.abs(phase - Math.floor(phase) - 0.5), width = 5e-3 + 0.026 * widthNoise * widthNoise, edge = (1 - smoothBand(width * 0.08, width * 0.45, Math.abs(distance - width * 0.3 * (sampleRow(branchRow, x * 2 + 80) - 0.3)))) * mask, vein = (1 - smoothBand(width * 0.3, width, distance)) * mask, halo = (1 - smoothBand(0, width * 3 + 0.03, distance)) * mask * 0.5;
      phase = 2 * u + v + 0.37 + warpB * 1.4 - warpA * 0.45 + warpC * 0.1 + grain * 4e-3;
      let branchDist = Math.abs(phase - Math.floor(phase) - 0.5), branchVein = (1 - smoothBand(25e-4, 0.01, branchDist)) * smoothBand(0.58, 0.82, sampleRow(thinRow, x + 70)) * 0.85;
      phase = -u + 3 * v + warpA * 0.8 - warpB * 1.2 + warpC * 0.16 + grain * 5e-3;
      let thinDist = Math.abs(phase - Math.floor(phase) - 0.5), thinVein = (1 - smoothBand(2e-3, 9e-3, thinDist)) * smoothBand(0.62, 0.86, sampleRow(faintRow, x * 2 + 9)) * 0.55, patchNoise = sampleRow(patchRowA, x + 400), patch = smoothBand(0.6, 0.9, sampleRow(patchRowB, x * 2 + 33)) * smoothBand(0.4, 0.7, patchNoise), faintMask = smoothBand(0.55, 0.8, sampleRow(goldRow, x * 2 + 90));
      phase = 3 * u - 2 * v + warpB * 0.9 + warpA * 0.4 + warpC * 0.12;
      let faintDist = Math.abs(phase - Math.floor(phase) - 0.5), faintVein = (1 - smoothBand(6e-4, 3e-3, faintDist)) * faintMask * 0.35, red = 48 + patchNoise * 12, green = 45 + patchNoise * 10, blue = 46 + patchNoise * 9;
      red = mix(red, 74, patch * 0.45), green = mix(green, 72, patch * 0.45), blue = mix(blue, 74, patch * 0.45), red = mix(red, 92, halo * 0.3), green = mix(green, 66, halo * 0.3), blue = mix(blue, 38, halo * 0.3), red = mix(red, 190, vein), green = mix(green, 142, vein), blue = mix(blue, 70, vein), red = mix(red, 232, edge * 0.8), green = mix(green, 190, edge * 0.8), blue = mix(blue, 112, edge * 0.8), red = mix(red, 176, branchVein), green = mix(green, 132, branchVein), blue = mix(blue, 70, branchVein), red = mix(red, 208, thinVein), green = mix(green, 203, thinVein), blue = mix(blue, 192, thinVein), red = mix(red, 150, faintVein), green = mix(green, 146, faintVein), blue = mix(blue, 140, faintVein);
      let tone = 1 + grain * 0.08 + warpC * 0.05, texel = index << 2;
      albedo[texel] = red * tone, albedo[texel + 1] = green * tone, albedo[texel + 2] = blue * tone, albedo[texel + 3] = 255, height[index] = (sampleRow(bumpRow, x + 77) - 0.5) * 3.2 + warpB * 1.2 - vein * 0.05 - thinVein * 0.02, orm[texel] = 255 * (1 - 0.12 * vein), orm[texel + 1] = 255 * (0.06 + 0.07 * sampleRow(roughRow, x) + vein * 0.09 + thinVein * 0.05 + faintVein * 0.04), orm[texel + 2] = 255, orm[texel + 3] = 0;
    }
  }
  return makeSurfaceMaps({ W: 1024, H: 1024, alb: albedo, hgt: height, orm: orm, tile: 2 });
}
function makeWood(grain) {
  let albedo = makePixels(524288), orm = makePixels(524288), height = new Float32Array(524288), early = grain.early, late = grain.late, pore = grain.pore;
  for (let row = 0; row < 512; row++) {
    let v = row / 512, rowAt = row * 0.5, warpRowA = blendRow(0, broadNoise, rowAt), warpRowB = blendRow(1, midNoise, rowAt + 9), warpRowC = blendRow(2, fineNoise, rowAt * 2 + grain.seed), bandRow = blendRow(3, midNoise, rowAt * 2 + 13), toneRowA = blendRow(4, grainNoise, row * 4 + 3), toneRowB = blendRow(5, fineNoise, row * 2 + 51), poreRow = blendRow(6, grainNoise, row * 4 + 77), rayRow = blendRow(7, grainNoise, row * 2 + 19), figureRow = blendRow(8, midNoise, rowAt + 60);
    for (let column = 0; column < 1024; column++) {
      let index = row * 1024 + column, x = column * 0.25, warpA = sampleRow(warpRowA, x + grain.seed) - 0.5, warpB = sampleRow(warpRowB, x + 40 + grain.seed) - 0.5, warpC = sampleRow(warpRowC, x + 7) - 0.5, ringPos = grain.rings * v + warpA * grain.sweep + warpB * grain.sweep * 0.45 + warpC * 0.5, ring = Math.floor(ringPos), phase = ringPos - ring, ringId = wrap(ring, grain.rings), lateShift = hashCell(ringId, 3, grain.seed), lateStrength = hashCell(ringId, 5, grain.seed), latewood = smoothBand(0.35 + 0.2 * lateShift, 0.9, phase) * (1 - smoothBand(0.94, 1, phase)) * (0.35 + 0.65 * lateStrength) * (0.45 + 0.55 * sampleRow(bandRow, x + 77 + grain.seed)), tone = sampleRow(toneRowA, x + 11) * 0.6 + sampleRow(toneRowB, x + 90) * 0.4, poreNoise = sampleRow(poreRow, column + 7), poreMask = smoothBand(grain.poreLo, grain.poreLo + 0.16, poreNoise) * (grain.ringPorous ? (1 - smoothBand(0.05, 0.6, phase)) * 0.85 + 0.15 : 0.6), ray = grain.rays ? smoothBand(0.8, 0.92, sampleRow(rayRow, column * 2 + 31)) * grain.rays : 0, figure = sampleRow(figureRow, x + 140), streak = grain.streak ? smoothBand(0.62, 0.9, sampleField(warpNoise, x + 9 + grain.seed, rowAt * 2 + 33 + warpA * 30)) * grain.streak : 0, red = mix(early[0], late[0], latewood), green = mix(early[1], late[1], latewood), blue = mix(early[2], late[2], latewood), shade = (0.9 + 0.2 * tone) * (0.93 + 0.14 * figure) * (1 - 0.3 * streak);
      red *= shade, green *= shade * (1 - 0.05 * streak), blue *= shade * (1 - 0.02 * streak), red = mix(red, pore[0], poreMask * 0.8), green = mix(green, pore[1], poreMask * 0.8), blue = mix(blue, pore[2], poreMask * 0.8), red *= 1 - 0.22 * ray, green *= 1 - 0.26 * ray, blue *= 1 - 0.3 * ray;
      let texel = index << 2;
      albedo[texel] = red, albedo[texel + 1] = green, albedo[texel + 2] = blue, albedo[texel + 3] = 255, height[index] = latewood * 0.035 - poreMask * 0.09 + (tone - 0.5) * 0.03 - ray * 0.015 + warpB * 0.2, orm[texel] = 255 * (1 - 0.45 * poreMask - 0.1 * ray), orm[texel + 1] = 255 * Math.min(1, grain.rough + 0.1 * (1 - latewood) + poreMask * 0.3 + (tone - 0.5) * 0.1 + ray * 0.06), orm[texel + 2] = 255, orm[texel + 3] = 0;
    }
  }
  return makeSurfaceMaps({ W: 1024, H: 512, alb: albedo, hgt: height, orm: orm, tile: grain.tile, gain: grain.gain });
}
var OAK_GRAIN = { seed: 0, tile: [1.8, 0.18], rings: 34, sweep: 7, ringPorous: true, poreLo: 0.6, rays: 0.8, streak: 0, rough: 0.33, gain: 1.6, early: [208, 172, 124], late: [164, 123, 80], pore: [112, 80, 50] }, WALNUT_GRAIN = { seed: 97, tile: [2.4, 0.3], rings: 44, sweep: 11, ringPorous: false, poreLo: 0.66, rays: 0, streak: 0.8, rough: 0.3, gain: 1.6, early: [102, 76, 55], late: [74, 53, 38], pore: [46, 32, 23] };
function finishCarpet(canvas, size, tile, { carve: carve = 1.6, shade: shade = 0.12 } = {}) {
  let pixels = canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, size, size).data, height = new Float32Array(size * size), scale = 256 / size;
  for (let row = 0; row < size; row++) {
    let rowA = blendRow(0, midNoise, row * scale), rowB = blendRow(1, warpNoise, row * scale * 2), rowC = blendRow(2, fineNoise, row * scale * 2 + 30), stripe = hashCell(3, row >> 1, 6) - 0.5;
    for (let column = 0; column < size; column++) {
      let index = row * size + column, texel = index << 2, pile = sampleRow(rowA, column * scale) * 0.6 + sampleRow(rowB, column * scale * 2 + 40) * 0.4, fine = sampleRow(rowC, column * scale * 2), warmth = smoothBand(4, 46, pixels[texel] - pixels[texel + 2]), tone = (0.92 + 0.16 * fine + 0.05 * stripe) * (1 - shade + 2 * shade * pile);
      pixels[texel] *= tone, pixels[texel + 1] *= tone, pixels[texel + 2] *= tone, height[index] = -warmth * carve + pile * 1.2 + fine * 0.5 + stripe * 0.25;
    }
  }
  return makeSurfaceMaps({ W: size, H: size, alb: pixels, hgt: height, tile: tile, gain: 0.8 });
}
function makeLobbyCarpet() {
  let canvas = makeCanvas(1024), context = canvas.getContext("2d", { willReadFrequently: true });
  context.fillStyle = "#12263a", context.fillRect(0, 0, 1024, 1024);
  let brass = "#a98a52", bronze = "#8a7346";
  for (let row = -1; row <= 1024 / 256 + 1; row++) for (let column = -1; column <= 1024 / (2 * 256) + 1; column++) {
    let cx = column * 2 * 256 + (row & 1) * 256, cy = row * 256, alternate = (column + (row >> 1) & 1) === 0, gradient = context.createRadialGradient(cx, cy, 256 * 0.1, cx, cy, 256);
    alternate ? (gradient.addColorStop(0, "#1f5058"), gradient.addColorStop(1, "#163c45")) : (gradient.addColorStop(0, "#1b3852"), gradient.addColorStop(1, "#132a42")), context.fillStyle = gradient, context.beginPath(), context.arc(cx, cy, 257, 0, TAU2), context.fill(), context.strokeStyle = bronze, context.lineWidth = 3, context.lineCap = "butt";
    for (let spoke = 1; spoke < 16; spoke++) {
      let angle = Math.PI + spoke / 16 * Math.PI;
      context.beginPath(), context.moveTo(cx + Math.cos(angle) * 256 * 0.3, cy + Math.sin(angle) * 256 * 0.3), context.lineTo(cx + Math.cos(angle) * 256 * 0.955, cy + Math.sin(angle) * 256 * 0.955), context.stroke();
    }
    context.strokeStyle = brass, context.lineWidth = 8, context.beginPath(), context.arc(cx, cy, 252, Math.PI, TAU2), context.stroke(), context.lineWidth = 3, context.beginPath(), context.arc(cx, cy, 256 * 0.93, Math.PI, TAU2), context.stroke(), context.lineWidth = 3, context.beginPath(), context.arc(cx, cy, 256 * 0.64, Math.PI, TAU2), context.stroke(), context.lineWidth = 5, context.beginPath(), context.arc(cx, cy, 256 * 0.3, Math.PI, TAU2), context.stroke(), context.lineWidth = 2.5, context.beginPath(), context.arc(cx, cy, 256 * 0.24, Math.PI, TAU2), context.stroke(), context.fillStyle = alternate ? "#9a5a34" : brass, context.beginPath(), context.arc(cx, cy, 256 * 0.12, Math.PI, TAU2), context.fill();
  }
  return finishCarpet(canvas, 1024, 2.4, { carve: 1.8, shade: 0.12 });
}
function makeHallCarpet() {
  let canvas = makeCanvas(1024), context = canvas.getContext("2d", { willReadFrequently: true });
  context.fillStyle = "#39373b", context.fillRect(0, 0, 1024, 1024);
  let traceDiamond = (x, y, radius) => {
    context.beginPath(), context.moveTo(x, y - radius), context.lineTo(x + radius, y), context.lineTo(x, y + radius), context.lineTo(x - radius, y), context.closePath();
  };
  for (let row = -1; row <= 1024 / 256 + 1; row++) for (let column = -1; column <= 1024 / 256 + 1; column++) {
    let cx = column * 256, cy = row * 256;
    context.strokeStyle = "#514a45", context.lineWidth = 3.2, traceDiamond(cx, cy, 256 * 0.5 - 12), context.stroke(), context.strokeStyle = "#8f4d2c", context.lineWidth = 8, traceDiamond(cx, cy, 256 * 0.5), context.stroke(), context.fillStyle = "#3f2e28", traceDiamond(cx, cy, 256 * 0.2), context.fill(), context.strokeStyle = "#8f4d2c", context.lineWidth = 4, traceDiamond(cx, cy, 256 * 0.2), context.stroke(), context.fillStyle = "#9a8054", traceDiamond(cx + 256 * 0.5, cy + 256 * 0.5, 10), context.fill();
  }
  return finishCarpet(canvas, 1024, 1.6, { carve: 1.3, shade: 0.16 });
}
function makeTravertine() {
  let albedo = makePixels(1048576), orm = makePixels(1048576), height = new Float32Array(1048576);
  for (let row = 0; row < 1024; row++) {
    let rowAt = row * 0.25, warpRowA = blendRow(0, midNoise, rowAt), warpRowB = blendRow(1, fineNoise, rowAt + 20), toneRowA = blendRow(2, midNoise, row * 0.5 + 77), toneRowB = blendRow(3, fineNoise, row * 0.5 + 41), chipRow = blendRow(4, fineNoise, row + 5), bumpRow = blendRow(5, broadNoise, rowAt + 60);
    for (let column = 0; column < 1024; column++) {
      let index = row * 1024 + column, x = column * 0.25, warp = (sampleRow(warpRowA, x) - 0.5) * 44 + (sampleRow(warpRowB, x + 50) - 0.5) * 9, warpedRow = row + warp, toneA = sampleField(broadNoise, x + 11, warpedRow), toneB = sampleField(fineNoise, x + 71, warpedRow + 30), toneC = sampleField(grainNoise, x, warpedRow + 5), toneD = sampleRow(toneRowA, column * 0.5 + 9) * 0.6 + sampleRow(toneRowB, column * 0.5 + 3) * 0.4, tone = 0.3 * toneA + 0.28 * toneB + 0.14 * toneC + 0.28 * toneD, pitMask = smoothBand(0.56, 0.78, sampleField(midNoise, x + 91, warpedRow * 0.5 + 17)), pit = 0, rim = 0, shallow = 0;
      if (pitMask > 0) {
        let pitNoise = sampleField(grainNoise, column + 3, warpedRow * 2 + 8), hole = smoothBand(0.7, 0.79, pitNoise) * pitMask;
        pit = hole * smoothBand(0.6, 0.72, sampleRow(chipRow, column + 13)), rim = hole - pit, shallow = smoothBand(0.64, 0.7, pitNoise) * pitMask * (1 - hole);
      }
      let stain = smoothBand(0.66, 0.9, sampleField(warpNoise, x + 200, warpedRow * 0.5 + 90)) * 0.5, red = tone < 0.5 ? mix(180, 205, tone * 2) : mix(205, 226, tone * 2 - 1), green = tone < 0.5 ? mix(162, 190, tone * 2) : mix(190, 214, tone * 2 - 1), blue = tone < 0.5 ? mix(137, 167, tone * 2) : mix(167, 194, tone * 2 - 1);
      red = mix(red, 196, stain * 0.3), green = mix(green, 160, stain * 0.3), blue = mix(blue, 118, stain * 0.3), red = mix(red, 214, rim * 0.75), green = mix(green, 205, rim * 0.75), blue = mix(blue, 188, rim * 0.75);
      let shade = 1 - 0.62 * pit - 0.14 * shallow, texel = index << 2;
      albedo[texel] = red * shade, albedo[texel + 1] = green * shade, albedo[texel + 2] = blue * shade * (1 - 0.05 * pit), albedo[texel + 3] = 255, height[index] = -pit * 1.7 - rim * 0.06 + (toneC - 0.5) * 0.3 + (toneB - 0.5) * 0.3 + (sampleRow(bumpRow, x + 150) - 0.5) * 2.2, orm[texel] = 255 * (1 - 0.6 * pit - 0.1 * shallow), orm[texel + 1] = 255 * Math.min(1, 0.6 + 0.14 * (1 - tone) + pit * 0.25 + rim * 0.14 + 0.06 * toneD), orm[texel + 2] = 255 * (0.12 + 0.88 * pitMask) * (1 - rim), orm[texel + 3] = 0;
    }
  }
  return makeSurfaceMaps({ W: 1024, H: 1024, alb: albedo, hgt: height, orm: orm, tile: 1.8 });
}
var POOL_GLASS_TINTS = [[17, 90, 118], [26, 128, 142], [70, 176, 172]];
function makePoolGlass() {
  let albedo = makePixels(262144), orm = makePixels(262144), height = new Float32Array(262144), specks = new Float32Array(262144), random = lcgRandom(606);
  for (let count = 0; count < 260; count++) stampDot(specks, 512, random() * 512, random() * 512, 0.8 + random() * 1.6, 0.5 + random() * 0.5, 0.2);
  for (let row = 0; row < 512; row++) for (let column = 0; column < 512; column++) {
    let index = row * 512 + column, x = column * 0.5, y = row * 0.5, warp = (sampleField(midNoise, x + 30, y + 80) - 0.5) * 24, noise = sampleField(broadNoise, x + warp, y - warp), ramp = clampUnit(noise * 1.2 - 0.1) * 1.999, step = ramp | 0, frac = ramp - step, from = POOL_GLASS_TINTS[step], to = POOL_GLASS_TINTS[step + 1], ripple = sampleField(fineNoise, x + warp * 0.5, y * 4 + 7) - 0.5, grain = sampleField(grainNoise, column, row * 2) - 0.5, speck = specks[index], shade = 1 + ripple * 0.05 + grain * 0.04 + speck * 0.22, texel = index << 2;
    albedo[texel] = mix(from[0], to[0], frac) * shade, albedo[texel + 1] = mix(from[1], to[1], frac) * shade, albedo[texel + 2] = mix(from[2], to[2], frac) * shade, albedo[texel + 3] = 255, height[index] = ripple * 0.05 + (sampleField(fineNoise, column + 5, row + 9) - 0.5) * 0.05 - speck * 0.05, orm[texel] = 255, orm[texel + 1] = 255 * (0.07 + 0.07 * sampleField(midNoise, x + 111, y + 3) + speck * 0.1), orm[texel + 2] = 255, orm[texel + 3] = 0;
  }
  return makeSurfaceMaps({ W: 512, H: 512, alb: albedo, hgt: height, orm: orm, tile: 0.32 });
}
function makeQuarryTile() {
  let albedo = makePixels(262144), orm = makePixels(262144), height = new Float32Array(262144), specks = new Float32Array(262144), random = lcgRandom(707);
  for (let count = 0; count < 420; count++) stampDot(specks, 512, random() * 512, random() * 512, 0.7 + random() * random() * 2.6, 0.4 + random() * 0.6, 0.3);
  for (let row = 0; row < 512; row++) for (let column = 0; column < 512; column++) {
    let index = row * 512 + column, x = column * 0.5, y = row * 0.5, toneNoise = sampleField(midNoise, x, y), cloud = sampleField(fineNoise, x + 31, y + 9), grain = sampleField(grainNoise, x, row * 2 + 5), chip = smoothBand(0.86, 0.95, sampleField(grainNoise, column * 2 + 1, row * 2 + 3)), speck = specks[index], shade = (0.86 + 0.2 * cloud + 0.1 * (grain - 0.5)) * (1 - 0.45 * chip) * (1 - 0.5 * speck), texel = index << 2;
    albedo[texel] = mix(70, 84, toneNoise) * shade, albedo[texel + 1] = mix(58, 62, toneNoise) * shade, albedo[texel + 2] = mix(52, 49, toneNoise) * shade, albedo[texel + 3] = 255, height[index] = (cloud - 0.5) * 0.25 + (grain - 0.5) * 0.1 - speck * 0.7 + (sampleField(broadNoise, x + 70, y) - 0.5) * 1.2, orm[texel] = 255 * (1 - 0.5 * speck), orm[texel + 1] = 255 * Math.min(1, 0.42 + 0.22 * cloud + 0.1 * toneNoise + speck * 0.2), orm[texel + 2] = 255 * (1 - speck), orm[texel + 3] = 0;
  }
  return makeSurfaceMaps({ W: 512, H: 512, alb: albedo, hgt: height, orm: orm, tile: 0.8 });
}
function makeGlaze() {
  let albedo = makePixels(262144), orm = makePixels(262144), height = new Float32Array(262144), specks = new Float32Array(262144), random = lcgRandom(808);
  for (let count = 0; count < 90; count++) stampDot(specks, 512, random() * 512, random() * 512, 0.6 + random() * 0.9, 0.5 + random() * 0.5, 0.2);
  for (let row = 0; row < 512; row++) for (let column = 0; column < 512; column++) {
    let index = row * 512 + column, x = column * 0.5, y = row * 0.5, toneNoise = sampleField(midNoise, x, y) - 0.5, cloud = sampleField(fineNoise, column + 3, row + 7) - 0.5, fine = sampleField(grainNoise, x + 9, y + 4) - 0.5, crazeMask = smoothBand(0.66, 0.86, sampleField(warpNoise, x + 40, y + 90)), craze = crazeMask > 0 ? (1 - smoothBand(0.01, 0.045, sampleField(cellEdgeField, column * 2 + 5, row * 2 + 9))) * crazeMask : 0, speck = specks[index], shade = 1 + toneNoise * 0.03 - craze * 0.1 - speck * 0.35, texel = index << 2;
    albedo[texel] = 232 * shade, albedo[texel + 1] = 229 * shade, albedo[texel + 2] = 222 * shade * (1 - craze * 0.06), albedo[texel + 3] = 255, height[index] = cloud * 0.2 + fine * 0.05 + toneNoise * 0.5 - speck * 0.15 - craze * 0.01, orm[texel] = 255 * (1 - 0.3 * speck), orm[texel + 1] = 255 * (0.07 + 0.06 * (toneNoise + 0.5) + speck * 0.3 + craze * 0.06), orm[texel + 2] = 255, orm[texel + 3] = 0;
  }
  return makeSurfaceMaps({ W: 512, H: 512, alb: albedo, hgt: height, orm: orm, tile: 0.6 });
}
function makePlaster() {
  let lightAlbedo = makePixels(1048576), darkAlbedo = makePixels(1048576), orm = makePixels(1048576), height = new Float32Array(1048576), cracks = new Float32Array(1048576), random = lcgRandom(909);
  for (let count = 0; count < 5; count++) drawCrack(cracks, 1024, random, random() * 1024, random() * 1024, random() < 0.6 ? Math.PI / 2 + (random() - 0.5) * 0.7 : random() * TAU2, 160 + random() * 300, 0.8, 6e-3);
  for (let row = 0; row < 1024; row++) {
    let rowAt = row * 0.25, rowA = blendRow(0, broadNoise, rowAt), rowB = blendRow(1, warpNoise, rowAt * 2 + 60), rowC = blendRow(2, grainNoise, row * 0.5 + 60);
    for (let column = 0; column < 1024; column++) {
      let index = row * 1024 + column, x = column * 0.25, broad = sampleRow(rowA, x), medium = sampleRow(rowB, x * 2 + 30), trowelA = sampleField(fineNoise, (column + row) * 0.25, (row * 4 - column) * 0.25), trowelB = sampleField(fineNoise, (column * 3 - row) * 0.25 + 90, (column + row * 2) * 0.25 + 17), trowel = trowelA * 0.6 + trowelB * 0.4, fine = sampleRow(rowC, column * 0.5 + 5), patch = smoothBand(0.55, 0.8, sampleField(midNoise, (column * 2 + row) * 0.25 + 31, (row * 2 - column) * 0.25 + 7)), crack = cracks[index] > 1 ? 1 : cracks[index];
      height[index] = (broad - 0.5) * 8 + (medium - 0.5) * 3.6 + (trowel - 0.5) * 1.7 + (fine - 0.5) * 0.14;
      let shade = 0.95 + 0.06 * medium + 0.05 * (trowel - 0.5) + 0.03 * (broad - 0.5) + (fine - 0.5) * 0.03 + patch * 0.012, texel = index << 2;
      lightAlbedo[texel] = 226 * shade, lightAlbedo[texel + 1] = 214 * shade, lightAlbedo[texel + 2] = 197 * shade, lightAlbedo[texel + 3] = 255;
      let darkShade = 0.82 + 0.26 * medium + 0.2 * (trowel - 0.5) + 0.12 * patch + (fine - 0.5) * 0.08;
      darkAlbedo[texel] = 56 * darkShade, darkAlbedo[texel + 1] = 54 * darkShade, darkAlbedo[texel + 2] = 55 * darkShade, darkAlbedo[texel + 3] = 255, orm[texel] = 255, orm[texel + 1] = 255 * (0.86 + 0.1 * (trowel - 0.5) - 0.13 * patch + 0.04 * (fine - 0.5)), orm[texel + 2] = 255, orm[texel + 3] = 255 * crack;
    }
  }
  let light = makeSurfaceMaps({ W: 1024, H: 1024, alb: lightAlbedo, hgt: height, orm: orm, tile: 3 }), dark = makeSurfaceMaps({ W: 1024, H: 1024, alb: darkAlbedo, tile: 3 });
  return dark.normalMap = light.normalMap, dark.roughnessMap = light.roughnessMap, { light: light, dark: dark };
}
function makeConcrete() {
  let albedo = makePixels(1048576), orm = makePixels(1048576), height = new Float32Array(1048576), pits = new Float32Array(1048576), cracks = new Float32Array(1048576), random = lcgRandom(1010);
  for (let index = 0; index < 1150; index++) {
    let large = random() < 0.03;
    stampDot(pits, 1024, random() * 1024, random() * 1024, large ? 2.2 + random() * 2.6 : 0.6 + random() * random() * 1.8, 0.5 + random() * 0.5, 0.45);
  }
  for (let row = 0; row < 4; row++) drawCrack(cracks, 1024, random, random() * 1024, random() * 1024, random() * TAU2, 150 + random() * 300, 0.8, 6e-3);
  for (let index = 0; index < 1024; index++) {
    let board = index >> 6, across = ((index & 63) + 0.5) / 64, boardSeed = hashCell(board, 1, 71), boardShift = hashCell(board, 2, 72), grainShift = hashCell(board, 3, 73), rowAt = index * 0.25, edgeDist = Math.min(across, 1 - across) * 64, seam = 1 - smoothBand(0, 1.5, edgeDist), knot = smoothBand(0.6, 1, hashCell(index >> 8, 9, 74)) * (1 - smoothBand(0, 26, Math.abs((index & 255) - 128))), grainRowA = blendRow(0, fineNoise, across * 48 + boardShift * 256), grainRowB = blendRow(1, grainNoise, across * 100 + boardSeed * 256), cloudRowA = blendRow(2, broadNoise, rowAt), cloudRowB = blendRow(3, midNoise, rowAt + 20), fineRow = blendRow(4, fineNoise, index * 0.5 + 7), stainRow = blendRow(5, warpNoise, rowAt), mottleRow = blendRow(6, midNoise, rowAt + 40), streakRow = blendRow(7, fineNoise, 3);
    for (let column = 0; column < 1024; column++) {
      let pixel = index * 1024 + column, x = column * 0.25, grain = sampleRow(grainRowA, x + boardSeed * 256) * 0.6 + sampleRow(grainRowB, x * 2 + boardShift * 256) * 0.4, cloud = sampleRow(cloudRowA, x) * 0.6 + sampleRow(cloudRowB, x + 60) * 0.4, fine = sampleRow(fineRow, column * 0.5 + 3), stain = smoothBand(0.55, 0.9, sampleRow(stainRow, x * 4)) * smoothBand(0.3, 0.7, sampleRow(mottleRow, x + 99)), streak = seam * (0.4 + 0.6 * sampleRow(streakRow, column * 0.5 + grainShift * 256)), pit = pits[pixel], crack = cracks[pixel] > 1 ? 1 : cracks[pixel], holeX = wrap(column - 256, 512) - 256, holeY = wrap(index - 128, 256) - 128, holeDist = Math.sqrt(holeX * holeX + holeY * holeY), hole = 1 - smoothBand(3.6, 5.4, holeDist), holeSoft = 1 - smoothBand(0, 5.4, holeDist), holeRim = (1 - smoothBand(5.4, 9, holeDist)) * (1 - hole), shade = 0.86 + 0.13 * cloud + 0.09 * (grain - 0.5) + 0.07 * (fine - 0.5) - 0.05 * stain - 0.05 * streak + (boardSeed - 0.5) * 0.06 - 0.04 * knot;
      shade *= (1 - 0.45 * pit) * (1 - 0.6 * hole) * (1 + 0.06 * holeRim);
      let texel = pixel << 2;
      albedo[texel] = 153 * shade, albedo[texel + 1] = 148 * shade, albedo[texel + 2] = 139 * shade * (1 - 0.03 * stain), albedo[texel + 3] = 255, height[pixel] = (grain - 0.5) * 0.4 + (boardSeed - 0.5) * 0.9 + streak * 0.8 - pit * 2.4 - hole * 3 - holeSoft * 4 + (cloud - 0.5) * 1.6 + holeRim * 0.2, orm[texel] = 255 * (1 - 0.6 * pit) * (1 - 0.75 * hole) * (1 - 0.12 * seam), orm[texel + 1] = 255 * Math.min(1, 0.76 + 0.14 * grain + 0.06 * stain + 0.06 * (fine - 0.5)), orm[texel + 2] = 255 * (1 - pit) * (1 - hole), orm[texel + 3] = 255 * crack;
    }
  }
  return makeSurfaceMaps({ W: 1024, H: 1024, alb: albedo, hgt: height, orm: orm, tile: 2.4 });
}
function makeCeilingFibre() {
  let albedo = makePixels(262144), orm = makePixels(262144), height = new Float32Array(262144);
  for (let row = 0; row < 512; row++) for (let column = 0; column < 512; column++) {
    let index = row * 512 + column, fissureA = smoothBand(0.72, 0.82, sampleField(grainNoise, column * 0.5 + 17, row * 1.5 + 3)) * smoothBand(0.35, 0.6, sampleField(fineNoise, column * 0.5, row * 0.5)), fissureB = smoothBand(0.8, 0.88, sampleField(grainNoise, column * 1.5 + 40, row * 0.5 + 77)) * smoothBand(0.5, 0.7, sampleField(fineNoise, column * 0.5 + 60, row * 0.5 + 20)) * 0.7, speck = hashCell(column, row, 81) > 0.985 ? 1 : 0, hole = Math.min(1, fissureA + fissureB + speck), fine = sampleField(grainNoise, column, row) - 0.5, cloud = sampleField(midNoise, column * 0.5 + 9, row * 0.5 + 5) - 0.5, shade = 1 - 0.45 * hole + fine * 0.05 + cloud * 0.025, texel = index << 2;
    albedo[texel] = 226 * shade, albedo[texel + 1] = 223 * shade, albedo[texel + 2] = 215 * shade, albedo[texel + 3] = 255, height[index] = -hole * 1.8 + fine * 0.5, orm[texel] = 255 * (1 - 0.6 * hole), orm[texel + 1] = 244, orm[texel + 2] = 255 * (1 - hole), orm[texel + 3] = 0;
  }
  return makeSurfaceMaps({ W: 512, H: 512, alb: albedo, hgt: height, orm: orm, tile: 0.6 });
}
function makeBronze() {
  let albedo = makePixels(262144), orm = makePixels(262144), height = new Float32Array(262144);
  for (let row = 0; row < 512; row++) for (let column = 0; column < 512; column++) {
    let index = row * 512 + column, x = column * 0.5, y = row * 0.5, brush = sampleField(fineNoise, x, row * 4 + 9) * 0.6 + sampleField(grainNoise, x + 30, row * 4) * 0.4, cloud = sampleField(midNoise, x + 60, y + 14), patina = sampleField(broadNoise, x, y + 90), dent = sampleField(broadNoise, x + 120, y + 33) - 0.5, shade = 0.9 + (brush - 0.5) * 0.07 + (cloud - 0.5) * 0.14 + (patina - 0.5) * 0.1, texel = index << 2;
    albedo[texel] = mix(96, 104, patina) * shade, albedo[texel + 1] = mix(80, 78, patina) * shade, albedo[texel + 2] = mix(62, 56, patina) * shade, albedo[texel + 3] = 255, height[index] = dent * 10 + (brush - 0.5) * 0.3, orm[texel] = 255, orm[texel + 1] = 255 * (0.3 + 0.1 * brush + 0.14 * cloud), orm[texel + 2] = 255, orm[texel + 3] = 0;
  }
  return makeSurfaceMaps({ W: 512, H: 512, alb: albedo, hgt: height, orm: orm, tile: 2.4 });
}
function makeLeather() {
  let albedo = makePixels(262144), orm = makePixels(262144), height = new Float32Array(262144), creases = new Float32Array(262144), random = lcgRandom(1111);
  for (let count = 0; count < 7; count++) drawCrack(creases, 512, random, random() * 512, random() * 512, random() * TAU2, 140 + random() * 260, 1, 6e-3);
  for (let pass = 0; pass < 2; pass++) {
    let source = creases.slice(), mask = 511;
    for (let row = 0; row < 512; row++) for (let column = 0; column < 512; column++) {
      let above = (row - 1 & mask) * 512, here = row * 512, below = (row + 1 & mask) * 512, left = column - 1 & mask, right = column + 1 & mask;
      creases[here + column] = (source[above + left] + source[above + column] * 2 + source[above + right] + source[here + left] * 2 + source[here + column] * 4 + source[here + right] * 2 + source[below + left] + source[below + column] * 2 + source[below + right]) / 16;
    }
  }
  let pointX = new Float32Array(104 * 104), pointY = new Float32Array(104 * 104);
  for (let row = 0; row < 104; row++) for (let column = 0; column < 104; column++) pointX[row * 104 + column] = column + 0.12 + 0.76 * hashCell(column, row, 111), pointY[row * 104 + column] = row + 0.12 + 0.76 * hashCell(column, row, 112);
  for (let count = 0; count < 512; count++) for (let source = 0; source < 512; source++) {
    let stretch = 1 + (sampleField(midNoise, source * 0.5, count * 0.5) - 0.5) * 0.5, x = (source + 0.5) / 512 * 104, y = (count + 0.5) / 512 * 104, cellX = Math.floor(x), cellY = Math.floor(y), first = 9, second = 9;
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      let gridX = cellX + ox, gridY = cellY + oy, wrapX = wrap(gridX, 104), wrapY = wrap(gridY, 104), cell = wrapY * 104 + wrapX, offsetX = pointX[cell] + (gridX - wrapX) - x, offsetY = (pointY[cell] + (gridY - wrapY) - y) * stretch, distance = Math.sqrt(offsetX * offsetX + offsetY * offsetY);
      distance < first ? (second = first, first = distance) : distance < second && (second = distance);
    }
    let index = count * 512 + source, pebble = smoothBand(0.03, 0.34, second - first), crease = Math.min(1, creases[index] * 1.6), cloud = sampleField(midNoise, source * 0.5 + 40, count * 0.5 + 9), speck = hashCell(source, count, 113) - 0.5;
    height[index] = pebble * (0.11 - 0.04 * first) - crease * 0.35 + speck * 0.012 + (sampleField(broadNoise, source * 0.5, count * 0.5 + 30) - 0.5) * 0.5;
    let shade = (0.76 + 0.24 * pebble) * (0.92 + 0.16 * cloud) * (1 - 0.2 * crease) + speck * 0.03, texel = index << 2;
    albedo[texel] = 255 * shade, albedo[texel + 1] = 255 * shade * (0.985 + 0.015 * pebble), albedo[texel + 2] = 255 * shade * (0.96 + 0.04 * pebble), albedo[texel + 3] = 255, orm[texel] = 255 * (0.62 + 0.38 * pebble) * (1 - 0.35 * crease), orm[texel + 1] = 255 * (0.66 - 0.24 * pebble + 0.1 * sampleField(fineNoise, source * 0.5, count * 0.5) + crease * 0.12), orm[texel + 2] = 255, orm[texel + 3] = 0;
  }
  return makeSurfaceMaps({ W: 512, H: 512, alb: albedo, hgt: height, orm: orm, tile: 0.16 });
}
function makeWeave() {
  let albedo = makePixels(65536), orm = makePixels(65536), height = new Float32Array(65536);
  for (let row = 0; row < 256; row++) for (let column = 0; column < 256; column++) {
    let blockX = column >> 3, blockY = row >> 3, fracX = ((column & 7) + 0.5) / 8, fracY = ((row & 7) + 0.5) / 8, index = row * 256 + column, bulgeX = Math.sin(Math.PI * fracX), bulgeY = Math.sin(Math.PI * fracY), warpTone = 0.75 + 0.5 * hashCell(blockX, 0, 121) * sampleField(midNoise, blockX * 9, row), weftTone = 0.75 + 0.5 * hashCell(0, blockY, 122) * sampleField(midNoise, column, blockY * 9), warpOnTop = (blockX + blockY & 1) === 0, thread = warpOnTop ? bulgeX * (0.55 + 0.45 * bulgeY) * warpTone : bulgeY * (0.55 + 0.45 * bulgeX) * weftTone, fibre = 0.5 + 0.5 * Math.sin((warpOnTop ? row + column * 0.6 : column + row * 0.6) * 2.4), speck = hashCell(column, row, 123) - 0.5;
    height[index] = thread * 0.3 + fibre * 0.03 * thread + speck * 0.03;
    let dye = 1 + (hashCell(warpOnTop ? blockX : 7, warpOnTop ? 9 : blockY, 124) - 0.5) * 0.14, shade = (0.6 + 0.4 * smoothBand(0.05, 0.75, thread)) * dye * (0.95 + 0.07 * fibre) + speck * 0.04, texel = index << 2;
    albedo[texel] = 255 * shade, albedo[texel + 1] = 255 * shade, albedo[texel + 2] = 255 * shade, albedo[texel + 3] = 255, orm[texel] = 255 * (0.55 + 0.45 * smoothBand(0.05, 0.7, thread)), orm[texel + 1] = 255 * (0.98 - 0.08 * thread), orm[texel + 2] = 255, orm[texel + 3] = 0;
  }
  return makeSurfaceMaps({ W: 256, H: 256, alb: albedo, hgt: height, orm: orm, tile: 0.1, gain: 0.9 });
}
function makeVelvet() {
  let albedo = makePixels(262144), height = new Float32Array(262144);
  for (let row = 0; row < 512; row++) for (let column = 0; column < 512; column++) {
    let index = row * 512 + column, x = column * 0.5, y = row * 0.5, warp = (sampleField(broadNoise, x + 9, y + 70) - 0.5) * 50, pile = sampleField(midNoise, x + warp, y * 2 - warp) * 0.6 + sampleField(fineNoise, x * 2 + warp, y + 31) * 0.4, nap = sampleField(warpNoise, x + 100, y + 3), shade = 0.78 + 0.34 * (smoothBand(0.3, 0.85, pile) * 0.36 + (nap - 0.5) * 0.24) + (sampleField(grainNoise, column, row) - 0.5) * 0.06, texel = index << 2;
    albedo[texel] = 255 * Math.min(1, shade), albedo[texel + 1] = 255 * Math.min(1, shade * 1.01), albedo[texel + 2] = 255 * Math.min(1, shade * 1.02), albedo[texel + 3] = 255, height[index] = pile * 2.2 + nap * 1.5 + (sampleField(grainNoise, column * 2, row * 2) - 0.5) * 0.25;
  }
  return makeSurfaceMaps({ W: 512, H: 512, alb: albedo, hgt: height, tile: 0.6 });
}
function makeSoil() {
  let albedo = makePixels(65536), height = new Float32Array(65536);
  for (let row = 0; row < 256; row++) for (let column = 0; column < 256; column++) {
    let index = row * 256 + column, clump = sampleField(fineNoise, column + 77, row) * 0.6 + sampleField(grainNoise, column, row + 77) * 0.4, cell = sampleField(cellEdgeField, column * 2, row * 2), grit = hashCell(column, row, 131), pebble = hashCell(column >> 1, row >> 1, 132) > 0.985 ? 1 : 0, ochre = smoothBand(0.8, 0.9, sampleField(grainNoise, column * 2 + 9, row + 3));
    height[index] = clump * 5 + smoothBand(0, 0.3, cell) * 2 + grit * 0.8 + pebble * 1.5;
    let shade = (0.62 + 0.55 * clump) * (0.75 + 0.25 * smoothBand(0, 0.25, cell)) + (grit - 0.5) * 0.12, texel = index << 2;
    albedo[texel] = 255 * Math.min(1, shade * (1 + 0.5 * ochre) + pebble * 0.8), albedo[texel + 1] = 255 * Math.min(1, shade * (1 + 0.25 * ochre) + pebble * 0.8), albedo[texel + 2] = 255 * Math.min(1, shade + pebble * 0.75), albedo[texel + 3] = 255;
  }
  return makeSurfaceMaps({ W: 256, H: 256, alb: albedo, hgt: height, tile: 0.5, gain: 0.6 });
}
function makeSpeckle() {
  let orm = makePixels(65536), height = new Float32Array(65536);
  for (let row = 0; row < 256; row++) for (let column = 0; column < 256; column++) {
    let index = row * 256 + column, grit = hashCell(column, row, 141), coarse = sampleField(grainNoise, column * 2, row * 2), medium = sampleField(fineNoise, column * 2 + 9, row * 2 + 40), texel = index << 2;
    height[index] = grit * 0.02 + coarse * 0.03 + medium * 0.05, orm[texel] = 255, orm[texel + 1] = 255 * (0.82 + 0.18 * (0.5 * grit + 0.5 * coarse)), orm[texel + 2] = 255, orm[texel + 3] = 0;
  }
  return makeSurfaceMaps({ W: 256, H: 256, hgt: height, orm: orm, tile: 0.12 });
}
function makeLampShade() {
  let albedo = makePixels(65536), glow = makePixels(65536), height = new Float32Array(65536);
  for (let row = 0; row < 256; row++) for (let column = 0; column < 256; column++) {
    let blockX = column >> 2, blockY = row >> 2, fracX = ((column & 3) + 0.5) / 4, fracY = ((row & 3) + 0.5) / 4, index = row * 256 + column, bulgeX = Math.sin(Math.PI * fracX), bulgeY = Math.sin(Math.PI * fracY), warpTone = 0.82 + 0.3 * hashCell(blockX, 1, 151) * sampleField(midNoise, blockX * 7, row), weftTone = 0.82 + 0.3 * hashCell(2, blockY, 152) * sampleField(midNoise, column, blockY * 7), thread = Math.min(1, Math.max(bulgeX * warpTone, bulgeY * weftTone)), slub = smoothBand(0.86, 0.97, hashCell(blockX, 5, 153)) * smoothBand(0.45, 0.75, sampleField(fineNoise, blockX * 3, row)) + smoothBand(0.88, 0.98, hashCell(6, blockY, 154)) * smoothBand(0.45, 0.75, sampleField(fineNoise, column, blockY * 3)), cloud = sampleField(midNoise, column, row) - 0.5;
    height[index] = (blockX + blockY & 1 ? bulgeY * (0.5 + 0.5 * bulgeX) * weftTone : bulgeX * (0.5 + 0.5 * bulgeY) * warpTone) * 0.18;
    let light = Math.min(1, (1 - 0.26 * thread) * (1 - 0.1 * Math.min(1, slub)) * (1 + cloud * 0.06)), shade = 0.72 + 0.28 * thread, texel = index << 2;
    glow[texel] = 255 * light, glow[texel + 1] = 255 * light * (0.9 + 0.1 * (1 - thread)), glow[texel + 2] = 255 * light * (0.8 + 0.2 * (1 - thread)), glow[texel + 3] = 255, albedo[texel] = 255 * shade, albedo[texel + 1] = 255 * shade, albedo[texel + 2] = 255 * shade, albedo[texel + 3] = 255;
  }
  let maps = makeSurfaceMaps({ W: 256, H: 256, alb: albedo, hgt: height, tile: 0.06 });
  return maps.emissiveMap = makeTexture(glow, 256, 256, true, maps.tile), maps;
}
var bandWave = (value) => (value -= Math.floor(value), value = value < 0.5 ? value * 2 : 2 - value * 2, value * value * (3 - 2 * value)), ONYX_RAMP = [[0, 122, 40, 6], [0.38, 196, 88, 15], [0.72, 236, 142, 42], [1, 255, 196, 104]];
function makeOnyx() {
  let albedo = makePixels(1048576), orm = makePixels(1048576), height = new Float32Array(1048576);
  for (let row = 0; row < 1024; row++) {
    let v = row / 1024, rowAt = row * 0.25, warpRowA = blendRow(0, broadNoise, rowAt), warpRowB = blendRow(1, warpNoise, rowAt + 90), warpRowC = blendRow(2, midNoise, rowAt), warpRowD = blendRow(3, fineNoise, rowAt * 2 + 9), crystalRow = blendRow(4, warpNoise, rowAt + 20), glintRow = blendRow(5, fineNoise, rowAt), faintRow = blendRow(6, warpNoise, rowAt * 2 + 33), smokeRow = blendRow(7, fineNoise, rowAt + 20), columnToneRow = blendRow(8, cellNearField, row * 2 + 3), rowToneRow = blendRow(9, grainNoise, row);
    for (let column = 0; column < 1024; column++) {
      let u = column / 1024, x = column * 0.25, index = row * 1024 + column, warpA = sampleRow(warpRowA, x), warpB = sampleRow(warpRowB, x + 50), warpC = sampleRow(warpRowC, x), warpD = sampleRow(warpRowD, x * 2 + 21), phase = 2 * u + v + (warpA - 0.5) * 1.15 + (warpB - 0.5) * 0.45 + (warpD - 0.5) * 0.03, waveA = bandWave(phase), waveB = bandWave(phase * 4 + warpC * 0.56), waveC = bandWave(phase * 13 + warpB * 1.43), waveD = bandWave(phase * 47 + warpD * 0.8), tone = 0.48 * waveA + 0.2 * waveB + 0.07 * waveC + 0.035 * waveD + 0.215 * warpC;
      tone = smoothBand(0.08, 0.95, tone);
      let stop = 0;
      for (; stop < ONYX_RAMP.length - 2 && tone > ONYX_RAMP[stop + 1][0]; ) stop++;
      let from = ONYX_RAMP[stop], to = ONYX_RAMP[stop + 1], ratio = (tone - from[0]) / (to[0] - from[0]), red = mix(from[1], to[1], ratio), green = mix(from[2], to[2], ratio), blue = mix(from[3], to[3], ratio), crystal = smoothBand(0.55, 0.9, sampleRow(crystalRow, x + 170)) * (0.4 + 0.6 * sampleRow(glintRow, x + warpA * 60)) * 0.6;
      red = mix(red, 255, crystal * 0.75), green = mix(green, 214, crystal * 0.75), blue = mix(blue, 150, crystal * 0.75);
      let fissure = (1 - smoothBand(3e-3, 0.012, Math.abs(sampleField(midNoise, x * 2 + warpA * 50, rowAt * 2 + warpB * 50) - 0.5))) * smoothBand(0.5, 0.8, warpB) * 0.55;
      red = mix(red, 255, fissure), green = mix(green, 234, fissure), blue = mix(blue, 194, fissure);
      let rust = (1 - smoothBand(2e-3, 0.012, Math.abs(sampleField(warpNoise, x * 2 + warpC * 40 + 9, rowAt * 2 + warpA * 40 + 70) - 0.47))) * smoothBand(0.45, 0.75, warpC) * 0.6;
      red = mix(red, 150, rust), green = mix(green, 44, rust), blue = mix(blue, 12, rust);
      let faintMask = smoothBand(0.5, 0.8, sampleRow(faintRow, x * 2 + 240)), faintPhase = 3 * u - 2 * v + (warpB - 0.5) * 1.3 + (warpC - 0.5) * 0.6 + (warpD - 0.5) * 0.1, faint = (1 - smoothBand(1e-3, 6e-3, Math.abs(faintPhase - Math.floor(faintPhase) - 0.5))) * faintMask * 0.5;
      red = mix(red, 255, faint), green = mix(green, 224, faint), blue = mix(blue, 170, faint);
      let smoke = smoothBand(0.76, 0.94, sampleRow(smokeRow, x + 140)) * smoothBand(0.4, 0.7, warpA) * 0.4;
      red *= 1 - smoke * 0.6, green *= 1 - smoke * 0.8, blue *= 1 - smoke;
      let shade = 1 + (sampleRow(columnToneRow, column * 2 + 5) - 0.5) * 0.09 + (sampleRow(rowToneRow, column) - 0.5) * 0.05, texel = index << 2;
      albedo[texel] = red * shade, albedo[texel + 1] = green * shade, albedo[texel + 2] = blue * shade, albedo[texel + 3] = 255, height[index] = (warpA - 0.5) * 3 + (warpC - 0.5) * 1 - rust * 0.06 - faint * 0.04 + (waveD - 0.5) * 0.012, orm[texel] = 255, orm[texel + 1] = 255 * (0.1 + 0.07 * warpD + rust * 0.1 + smoke * 0.2), orm[texel + 2] = 255 * clampUnit(1 - smoke * 1.6 - rust * 0.7 + crystal * 0.2), orm[texel + 3] = 0;
    }
  }
  return makeSurfaceMaps({ W: 1024, H: 1024, alb: albedo, hgt: height, orm: orm, tile: 2 });
}
function makeCanvasTexture(canvas, { srgb: srgb = true } = {}) {
  const texture = canvas && canvas.__isNodeCanvas
    ? new THREE.DataTexture(new Uint8Array(canvas.__data.buffer), canvas.width, canvas.height, THREE.RGBAFormat, THREE.UnsignedByteType)
    : new THREE.CanvasTexture(canvas);
  if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = ANISOTROPY;
  texture.generateMipmaps = true;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.needsUpdate = true;
  return texture;
}
function makeCanvasRelief(canvas, strength, weave = 0.4) {
  let width = canvas.width, rows = canvas.height, pixels = canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, width, rows).data, heights = new Float32Array(width * rows), scale = 256 / width;
  for (let row = 0, index = 0, texel = 0; row < rows; row++) for (let column = 0; column < width; column++, index++, texel += 4) {
    let red = pixels[texel], green = pixels[texel + 1], blue = pixels[texel + 2], high = red > green ? red > blue ? red : blue : green > blue ? green : blue, low = red < green ? red < blue ? red : blue : green < blue ? green : blue, tone = (red * 0.3 + green * 0.59 + blue * 0.11) * 63e-4 + (high - low) * 55e-4, grain = (sampleField(grainNoise, column * scale * 4 + tone * 25, row * scale * 1.5) - 0.5) * (0.5 + tone);
    heights[index] = tone + grain * 0.9 + ((column >> 1) + (row >> 1) & 1) * weave * (1.3 - Math.min(1, tone * 0.6)) + hashCell(column, row, 151) * 0.1;
  }
  let normal = makePixels(width * rows), orm = makePixels(width * rows), slope = strength * 0.5;
  for (let row = 0; row < rows; row++) {
    let above = Math.max(0, row - 1) * width, below = Math.min(rows - 1, row + 1) * width, outRow = (rows - 1 - row) * width;
    for (let column = 0; column < width; column++) {
      let left = Math.max(0, column - 1), right = Math.min(width - 1, column + 1), index = row * width + column, nx = -(heights[row * width + right] - heights[row * width + left]) * slope, ny = (heights[below + column] - heights[above + column]) * slope, invLength = 1 / Math.sqrt(nx * nx + ny * ny + 1), texel = outRow + column << 2;
      normal[texel] = (nx * invLength * 0.5 + 0.5) * 255, normal[texel + 1] = (ny * invLength * 0.5 + 0.5) * 255, normal[texel + 2] = (invLength * 0.5 + 0.5) * 255, normal[texel + 3] = 255, orm[texel] = 255, orm[texel + 1] = 255 * (0.8 - 0.4 * clampUnit(heights[index] * 0.3)), orm[texel + 2] = 255, orm[texel + 3] = 255;
    }
  }
  let toTexture = (pixels) => {
    let texture = makeTexture(pixels, width, rows, false, [1, 1]);
    return texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping, texture;
  };
  return { normalMap: toTexture(normal), roughnessMap: toTexture(orm) };
}
var ART_COLORS = { cream: "#e9dfc8", bone: "#d8ccb0", teal: "#1f5f66", deepTeal: "#123a40", rust: "#a8502a", ember: "#c96b2c", gold: "#c39a4a", charcoal: "#26272a", ink: "#1c1e22", sand: "#cdb48a" };
function addCanvasGrain(context, width, height, seed, amount) {
  let image = context.getImageData(0, 0, width, height), data = image.data, scale = 512 / width;
  for (let index = 0, texel = 0; index < width * height; index++, texel += 4) {
    let x = index % width * scale, y = (index / width | 0) * scale, shade = 1 + (hashCell(index % width, index / width | 0, seed) - 0.5) * amount + (sampleField(fineNoise, x * 0.7, y * 0.7) - 0.5) * amount * 1.4 + (sampleField(broadNoise, x * 0.33, y * 0.33) - 0.5) * amount;
    data[texel] *= shade, data[texel + 1] *= shade, data[texel + 2] *= shade;
  }
  context.putImageData(image, 0, 0);
}
function paintStroke(context, random, x0, y0, cx, cy, x1, y1, width, color, alpha = 0.9, segments = 24, density = 0.9) {
  let bristles = Math.max(5, Math.floor(width * density));
  context.lineCap = "round";
  for (let bristle = 0; bristle < bristles; bristle++) {
    let offset = (bristle / (bristles - 1) - 0.5) * width, across = random(), normalX = -(y1 - y0), normalY = x1 - x0, length = Math.hypot(normalX, normalY) || 1, shiftX = normalX / length * offset, shiftY = normalY / length * offset;
    context.strokeStyle = color, context.globalAlpha = alpha * (0.35 + 0.65 * random()), context.lineWidth = 0.8 + random() * 2.2;
    let start = random() * 0.08, end = 1 - across * across * 0.45;
    context.beginPath();
    for (let step = 0; step <= segments; step++) {
      let t = start + (end - start) * (step / segments), inv = 1 - t, px = inv * inv * x0 + 2 * inv * t * cx + t * t * x1 + shiftX + (random() - 0.5) * 1.2, py = inv * inv * y0 + 2 * inv * t * cy + t * t * y1 + shiftY + (random() - 0.5) * 1.2;
      step === 0 ? context.moveTo(px, py) : context.lineTo(px, py);
    }
    context.stroke();
  }
  context.globalAlpha = 1;
}
function paintGlowRect(context, x, y, width, height, color, blur, passes = 3) {
  context.save(), context.shadowColor = color, context.shadowBlur = blur, context.fillStyle = color;
  for (let pass = 0; pass < passes; pass++) context.fillRect(x, y, width, height);
  context.restore();
}
function scatterStrokes(context, random, x, y, width, height, colors, count, length, thickness, alpha) {
  for (let index = 0; index < count; index++) {
    let startX = x + random() * width, startY = y + random() * height, angle = (random() - 0.5) * 1.2 + (random() < 0.2 ? 1.57 : 0), span = length * (0.4 + random());
    paintStroke(context, random, startX, startY, startX + Math.cos(angle) * span * 0.5 + (random() - 0.5) * 8, startY + Math.sin(angle) * span * 0.5 + (random() - 0.5) * 8, startX + Math.cos(angle) * span, startY + Math.sin(angle) * span, thickness * (0.5 + random()), colors[random() * colors.length | 0], alpha * 1.5, 5, 0.3);
  }
}
function makePainting(index) {
  let canvas = makeCanvas(640), context = canvas.getContext("2d", { willReadFrequently: true }), random = lcgRandom(900 + index * 77);
  if (index === 0) {
    context.fillStyle = ART_COLORS.cream, context.fillRect(0, 0, 640, 640), scatterStrokes(context, random, 0, 0, 640, 640, ["#efe6d2", "#e2d6bb", "#dccfb2"], 60, 90, 30, 0.16), context.fillStyle = ART_COLORS.deepTeal, context.beginPath(), context.arc(640 * 0.36, 640 * 0.6, 640 * 0.3, Math.PI, TAU2), context.fill(), context.fillStyle = ART_COLORS.rust, context.beginPath(), context.arc(640 * 0.36, 640 * 0.6, 640 * 0.3, 0, Math.PI), context.fill(), context.fillStyle = ART_COLORS.gold, context.beginPath(), context.arc(640 * 0.68, 640 * 0.3, 640 * 0.13, 0, TAU2), context.fill(), context.fillStyle = ART_COLORS.charcoal, context.fillRect(640 * 0.6, 640 * 0.5, 640 * 0.08, 640 * 0.38), context.fillStyle = ART_COLORS.teal, context.fillRect(640 * 0.72, 640 * 0.62, 640 * 0.16, 640 * 0.26), context.fillStyle = ART_COLORS.sand, context.beginPath(), context.arc(640 * 0.36, 640 * 0.6, 640 * 0.13, 0, TAU2), context.fill(), context.save(), context.beginPath(), context.arc(640 * 0.36, 640 * 0.6, 640 * 0.3, Math.PI, TAU2), context.clip(), scatterStrokes(context, random, 640 * 0.06, 640 * 0.3, 640 * 0.6, 640 * 0.3, ["#1a4f57", "#0e3036", "#22606a"], 30, 110, 26, 0.3), context.restore(), context.save(), context.beginPath(), context.arc(640 * 0.36, 640 * 0.6, 640 * 0.3, 0, Math.PI), context.clip(), scatterStrokes(context, random, 640 * 0.06, 640 * 0.6, 640 * 0.6, 640 * 0.3, ["#b85a2e", "#974424", "#c56a36"], 30, 110, 26, 0.3), context.restore(), context.save(), context.beginPath(), context.arc(640 * 0.68, 640 * 0.3, 640 * 0.13, 0, TAU2), context.clip(), scatterStrokes(context, random, 640 * 0.55, 640 * 0.17, 640 * 0.26, 640 * 0.26, ["#d2aa58", "#b48a3c", "#e0bd72"], 16, 60, 16, 0.35), context.restore(), context.strokeStyle = ART_COLORS.ink, context.lineWidth = 3.5, context.beginPath(), context.moveTo(640 * 0.08, 640 * 0.6), context.lineTo(640 * 0.94, 640 * 0.6), context.stroke(), context.beginPath(), context.arc(640 * 0.68, 640 * 0.3, 640 * 0.2, Math.PI * 0.9, Math.PI * 1.9), context.stroke(), context.lineWidth = 2.4;
    for (let i = 0; i < 5; i++) context.beginPath(), context.moveTo(640 * 0.1, 640 * (0.14 + i * 0.03)), context.lineTo(640 * 0.36, 640 * (0.14 + i * 0.03)), context.stroke();
    addCanvasGrain(context, 640, 640, 201, 0.1);
  } else if (index === 1) {
    context.fillStyle = "#242224", context.fillRect(0, 0, 640, 640), scatterStrokes(context, random, 0, 0, 640, 640, ["#2c292a", "#1e1c1e", "#33302f"], 40, 120, 34, 0.25), paintGlowRect(context, 640 * 0.13, 640 * 0.1, 640 * 0.74, 640 * 0.4, "#b4532a", 56, 4), paintGlowRect(context, 640 * 0.16, 640 * 0.13, 640 * 0.68, 640 * 0.3, "#cf6e2e", 72, 2), paintGlowRect(context, 640 * 0.13, 640 * 0.58, 640 * 0.74, 640 * 0.3, "#174a52", 56, 4), paintGlowRect(context, 640 * 0.18, 640 * 0.62, 640 * 0.64, 640 * 0.2, "#1f6068", 72, 2), paintGlowRect(context, 640 * 0.13, 640 * 0.525, 640 * 0.74, 640 * 0.012, "#c8a257", 16, 2), scatterStrokes(context, random, 640 * 0.12, 640 * 0.1, 640 * 0.76, 640 * 0.4, ["#d67a36", "#a94a24", "#e08a44", "#8f3c1e"], 50, 150, 30, 0.12), scatterStrokes(context, random, 640 * 0.12, 640 * 0.58, 640 * 0.76, 640 * 0.3, ["#256e76", "#123e45", "#2d7c82"], 40, 150, 30, 0.12);
    for (let i = 0; i < 40; i++) paintStroke(context, random, 640 * 0.12, 640 * (0.1 + random() * 0.8), 640 * 0.5, 640 * (0.1 + random() * 0.8), 640 * 0.88, 640 * (0.1 + random() * 0.8), 10, i % 3 ? "#000000" : "#e8c9a0", 0.05, 12);
    addCanvasGrain(context, 640, 640, 202, 0.16);
  } else if (index === 2) {
    context.fillStyle = ART_COLORS.bone, context.fillRect(0, 0, 640, 640), scatterStrokes(context, random, 0, 0, 640, 640, ["#e0d5ba", "#cfc2a4", "#d4c8ac"], 50, 100, 32, 0.2), paintGlowRect(context, 640 * 0.1, 640 * 0.55, 640 * 0.5, 640 * 0.3, "#cdbf9f", 96, 2), paintStroke(context, random, 640 * 0.08, 640 * 0.72, 640 * 0.4, 640 * 0.1, 640 * 0.9, 640 * 0.36, 144, ART_COLORS.ink, 0.9), paintStroke(context, random, 640 * 0.2, 640 * 0.9, 640 * 0.7, 640 * 0.75, 640 * 0.86, 640 * 0.5, 84, ART_COLORS.teal, 0.85), paintStroke(context, random, 640 * 0.14, 640 * 0.3, 640 * 0.5, 640 * 0.55, 640 * 0.92, 640 * 0.2, 52, ART_COLORS.gold, 0.9), paintStroke(context, random, 640 * 0.55, 640 * 0.92, 640 * 0.62, 640 * 0.6, 640 * 0.5, 640 * 0.4, 32, ART_COLORS.rust, 0.9), paintStroke(context, random, 640 * 0.1, 640 * 0.16, 640 * 0.3, 640 * 0.1, 640 * 0.46, 640 * 0.2, 18, "#f1e8d2", 0.8);
    for (let i = 0; i < 56; i++) {
      let angle = random() * TAU2, radius = Math.pow(random(), 2) * 640 * 0.33;
      context.fillStyle = i % 4 ? ART_COLORS.ink : ART_COLORS.gold, context.globalAlpha = 0.85, context.beginPath(), context.arc(640 * 0.56 + Math.cos(angle) * radius, 640 * 0.4 + Math.sin(angle) * radius, 1 + random() * random() * 11, 0, TAU2), context.fill();
    }
    context.globalAlpha = 1, addCanvasGrain(context, 640, 640, 203, 0.09);
  } else {
    let palette = ["#16282d", "#1c3d44", "#22575c", "#6a4a38", "#a5552c", "#cf7b33", "#d9a257", "#e6cf9c", "#ece2c8"];
    context.fillStyle = palette[palette.length - 1], context.fillRect(0, 0, 640, 640);
    for (let layer = palette.length - 2; layer >= 0; layer--) {
      let baseY = 640 * (0.2 + (palette.length - 2 - layer) * 0.092), amplitude = 640 * (0.012 + random() * 0.03), phase = random() * TAU2, frequency = 1 + random() * 2.2, ridge = (x) => baseY + Math.sin(x / 640 * TAU2 * frequency + phase) * amplitude + Math.sin(x / 640 * TAU2 * frequency * 2.7 + phase * 2) * amplitude * 0.35;
      context.fillStyle = palette[layer], context.beginPath(), context.moveTo(0, 640);
      for (let x = 0; x <= 640; x += 8) context.lineTo(x, ridge(x));
      context.lineTo(640, 640), context.closePath(), context.fill();
      for (let x = 0; x < 12; x++) {
        let x = random() * 640, span = 40 + random() * 120, y = ridge(x) + 4 + random() * 22;
        paintStroke(context, random, x, y, x + span * 0.5, y + (random() - 0.5) * 6, x + span, ridge(x + span) + 4 + random() * 22, 8 + random() * 12, palette[layer + 1], 0.3, 6, 0.4);
      }
      if (layer % 2 === 0) {
        context.strokeStyle = "#d7b46a", context.lineWidth = 1.9, context.globalAlpha = 0.8, context.beginPath();
        for (let x = 0; x <= 640; x += 8) {
          let d = ridge(x) + 5;
          x === 0 ? context.moveTo(x, d) : context.lineTo(x, d);
        }
        context.stroke(), context.globalAlpha = 1;
      }
    }
    context.fillStyle = "#f0c36a", context.beginPath(), context.arc(640 * 0.7, 640 * 0.2, 640 * 0.07, 0, TAU2), context.fill();
    for (let stroke = 0; stroke < 30; stroke++) paintStroke(context, random, 0, 640 * random(), 640 * 0.5, 640 * random(), 640, 640 * random(), 14, stroke % 2 ? "#000000" : "#fff2d0", 0.04, 12);
    addCanvasGrain(context, 640, 640, 204, 0.12);
  }
  return { map: makeCanvasTexture(canvas), ...makeCanvasRelief(canvas, index === 2 ? 2.4 : 1.7, index === 1 ? 0.55 : 0.4) };
}
function makeWelcomeScreen() {
  let canvas = makeCanvas(1280, 720), context = canvas.getContext("2d"), random = lcgRandom(1717), scale = 1280 / 1024, sky = context.createLinearGradient(0, 0, 0, 720);
  sky.addColorStop(0, "#0a1a2a"), sky.addColorStop(0.42, "#23344a"), sky.addColorStop(0.62, "#8a4a36"), sky.addColorStop(0.72, "#e08a3c"), sky.addColorStop(0.78, "#f6c070"), sky.addColorStop(1, "#2a1a14"), context.fillStyle = sky, context.fillRect(0, 0, 1280, 720);
  let sunX = 1280 * 0.74, sunY = 720 * 0.7, sunGlow = context.createRadialGradient(sunX, sunY, 8, sunX, sunY, 420 * scale);
  sunGlow.addColorStop(0, "rgba(255,214,150,0.95)"), sunGlow.addColorStop(0.2, "rgba(255,160,80,0.5)"), sunGlow.addColorStop(1, "rgba(240,110,40,0)"), context.fillStyle = sunGlow, context.fillRect(0, 0, 1280, 720), context.fillStyle = "#fff0cc", context.beginPath(), context.arc(sunX, sunY, 34 * scale, 0, TAU2), context.fill();
  for (let index = 0; index < 26; index++) {
    let y = 720 * (0.2 + random() * 0.45), x = random() * 1280, width = (120 + random() * 380) * scale, gradient = context.createLinearGradient(x, 0, x + width, 0), rgb = y > 720 * 0.5 ? "255,170,110" : "150,150,190";
    gradient.addColorStop(0, `rgba(${rgb},0)`), gradient.addColorStop(0.5, `rgba(${rgb},${0.1 + random() * 0.16})`), gradient.addColorStop(1, `rgba(${rgb},0)`), context.fillStyle = gradient, context.fillRect(x, y, width, (2 + random() * 7) * scale);
  }
  for (let index = 0; index < 2; index++) {
    let y = -20;
    for (; y < 1280; ) {
      let width = (26 + random() * 60) * scale, height = 720 * (index ? 0.1 + random() * 0.2 : 0.06 + random() * 0.13), top = 720 * 0.79 - height;
      if (context.fillStyle = index ? "#0c1118" : "#3a2c33", context.fillRect(y, top, width, height + 720 * 0.03), index) for (let winY = top + 6; winY < 720 * 0.78; winY += 7 * scale) for (let winX = y + 4; winX < y + width - 4; winX += 6 * scale) random() < 0.24 && (context.fillStyle = random() < 0.8 ? "rgba(255,196,120,0.85)" : "rgba(190,220,255,0.8)", context.fillRect(winX, winY, 2.6 * scale, 3.2 * scale));
      y += width + random() * 8 * scale;
    }
  }
  let water = context.createLinearGradient(0, 720 * 0.8, 0, 720);
  water.addColorStop(0, "#c9783a"), water.addColorStop(0.25, "#3c4a5a"), water.addColorStop(1, "#0a1620"), context.fillStyle = water, context.fillRect(0, 720 * 0.81, 1280, 720 * 0.19);
  for (let index = 0; index < 40; index++) {
    context.fillStyle = `rgba(255,200,130,${0.05 + random() * 0.2})`;
    let y = 720 * (0.82 + random() * 0.17);
    context.fillRect(sunX - (60 + random() * 240) * scale * (y / 720 - 0.78) * 4, y, (40 + random() * 200) * scale, 1.6 * scale);
  }
  let shadeGradient = context.createLinearGradient(0, 0, 1280 * 0.62, 0);
  shadeGradient.addColorStop(0, "rgba(6,14,22,0.82)"), shadeGradient.addColorStop(0.7, "rgba(6,14,22,0.5)"), shadeGradient.addColorStop(1, "rgba(6,14,22,0)"), context.fillStyle = shadeGradient, context.fillRect(0, 0, 1280 * 0.62, 720);
  let FONT = 'Bahnschrift, "Segoe UI", "Helvetica Neue", Arial, sans-serif', px = (index) => Math.round(index * scale);
  context.textBaseline = "alphabetic", context.strokeStyle = "#e9c98a", context.lineWidth = 2 * scale, context.beginPath(), context.arc(px(88), px(84), px(22), Math.PI, TAU2), context.stroke(), context.beginPath(), context.moveTo(px(56), px(84)), context.lineTo(px(120), px(84)), context.stroke();
  for (let index = 0; index < 5; index++) {
    let y = Math.PI + (index + 1) / 6 * Math.PI;
    context.beginPath(), context.moveTo(px(88) + Math.cos(y) * px(27), px(84) + Math.sin(y) * px(27)), context.lineTo(px(88) + Math.cos(y) * px(35), px(84) + Math.sin(y) * px(35)), context.stroke();
  }
  context.fillStyle = "#e9c98a", context.font = `500 ${px(20)}px ${FONT}`, context.fillText("W E L C O M E   T O", px(64), px(156)), context.fillStyle = "#ffffff", context.font = `300 ${px(84)}px ${FONT}`, context.fillText("HALCYON", px(58), px(240)), context.fillStyle = "#e9c98a", context.font = `400 ${px(24)}px ${FONT}`, context.fillText("F R O N T I E R   H A B I T A T", px(64), px(280)), context.fillStyle = "rgba(233,201,138,0.7)", context.fillRect(px(64), px(304), px(300), Math.max(1, px(1.5))), context.fillStyle = "rgba(255,255,255,0.9)", context.font = `400 ${px(23)}px ${FONT}`, context.fillText("Bay 04  \xB7  Deck 02", px(64), px(346)), context.fillStyle = "rgba(255,255,255,0.62)", context.font = `400 ${px(18)}px ${FONT}`, context.fillText("Local 19:58   \xB7   1.01 atm   \xB7   Airlock seal nominal", px(64), px(378));
  let labels = ["ROOM SERVICE", "SPA", "CONCIERGE", "SKY BAR", "CHECK-OUT"], icons = ["\u25D4", "\u274B", "\u260E", "\u266A", "\u2794"];
  for (let index = 0; index < labels.length; index++) {
    let x = px(64 + index * 184), y = px(452), width = px(170), height = px(84);
    context.fillStyle = index === 3 ? "rgba(233,150,70,0.94)" : "rgba(14,26,36,0.62)", context.fillRect(x, y, width, height), context.strokeStyle = index === 3 ? "rgba(255,230,190,0.9)" : "rgba(255,255,255,0.26)", context.lineWidth = Math.max(1, 1.5 * scale), context.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1), context.fillStyle = index === 3 ? "#1a1008" : "#e9c98a", context.font = `400 ${px(22)}px "Segoe UI Symbol", ${FONT}`, context.fillText(icons[index], x + px(14), y + px(34)), context.fillStyle = index === 3 ? "#1a1008" : "#ffffff", context.font = `600 ${px(16)}px ${FONT}`, context.fillText(labels[index], x + px(14), y + px(64));
  }
  context.fillStyle = "rgba(255,255,255,0.5)", context.font = `400 ${px(14)}px ${FONT}`, context.fillText("\u25C0 \u25B6  Navigate      OK  Select      \u2302  Home", px(64), px(566)), context.fillStyle = "rgba(255,255,255,0.86)", context.font = `300 ${px(46)}px ${FONT}`, context.textAlign = "right", context.fillText("19:42", 1280 - px(60), px(96)), context.fillStyle = "rgba(255,255,255,0.6)", context.font = `400 ${px(16)}px ${FONT}`, context.fillText("FRI 14 JUNE", 1280 - px(62), px(122)), context.textAlign = "left";
  let vignette = context.createRadialGradient(1280 / 2, 720 / 2, 720 * 0.3, 1280 / 2, 720 / 2, 1280 * 0.7);
  return vignette.addColorStop(0, "rgba(0,0,0,0)"), vignette.addColorStop(1, "rgba(0,0,0,0.28)"), context.fillStyle = vignette, context.fillRect(0, 0, 1280, 720), makeCanvasTexture(canvas);
}
function makeNodeTexSet(seed, rgb, rough, tile, opts = {}) {
  const S = 32;
  const alb = makePixels(S * S);
  const orm = makePixels(S * S);
  const hgt = new Float32Array(S * S);
  const rng = lcgRandom(seed);
  for (let i = 0; i < S * S; i++) {
    const n = (rng() - 0.5) * 0.16;
    const p = i * 4;
    alb[p] = Math.max(0, Math.min(255, Math.round(rgb[0] * (1 + n))));
    alb[p + 1] = Math.max(0, Math.min(255, Math.round(rgb[1] * (1 + n))));
    alb[p + 2] = Math.max(0, Math.min(255, Math.round(rgb[2] * (1 + n))));
    alb[p + 3] = 255;
    hgt[i] = n * 2;
    orm[p] = 255;
    orm[p + 1] = Math.max(0, Math.min(255, Math.round((rough + n * 0.25) * 255)));
    orm[p + 2] = 255;
    orm[p + 3] = 0;
  }
  const set = makeSurfaceMaps({
    W: S,
    H: S,
    alb: opts.noAlb ? null : alb,
    hgt,
    orm: opts.noOrm ? null : orm,
    tile,
  });
  if (opts.emissive) {
    const tArr = Array.isArray(tile) ? tile : [tile, tile];
    set.emissiveMap = makeTexture(alb, S, S, true, tArr);
  }
  return set;
}
function makeNodeDetailTex(seed, tile) {
  const S = 32;
  const h = new Float32Array(S * S);
  const r = new Float32Array(S * S);
  const a = new Float32Array(S * S);
  const rng = lcgRandom(seed);
  for (let i = 0; i < S * S; i++) {
    h[i] = (rng() - 0.5) * 0.8;
    r[i] = (rng() - 0.5) * 0.4;
    a[i] = (rng() - 0.5) * 0.3;
  }
  return makeDetailMap(S, h, r, a, 0.8, tile);
}
function buildHabitatTextures(anisotropy = 8) {
  if (typeof document === 'undefined' || !globalThis.HABITAT_FULL_TEX) {
    ANISOTROPY = anisotropy;
    broadNoise = makeNoiseField(11, 3, 2);
    midNoise = makeNoiseField(23, 6, 3);
    fineNoise = makeNoiseField(37, 16, 4);
    grainNoise = makeNoiseField(53, 48, 2);
    warpNoise = makeNoiseField(71, 5, 4);
    [cellNearField, cellEdgeField] = makeCellFields(5, 16);
    const macroBuf = makePixels(32 * 32);
    const mrng = lcgRandom(99);
    for (let i = 0; i < 32 * 32 * 4; i++) macroBuf[i] = Math.round(96 + mrng() * 64);
    return {
      timings: {},
      flat: makeSolidTexture(128, 128, 255, 255, false),
      white: makeSolidTexture(255, 255, 255, 255, true),
      ormWhite: makeSolidTexture(255, 255, 255, 0, false),
      macro: makeTexture(macroBuf, 32, 32, false, [1, 1]),
      detail: {
        polish: makeNodeDetailTex(4101, 0.33),
        grit: makeNodeDetailTex(4202, 0.31),
        fibre: makeNodeDetailTex(4303, 0.07),
        brushed: makeNodeDetailTex(4404, 0.24),
        smudge: makeNodeDetailTex(4505, 0.3),
      },
      marble: makeNodeTexSet(101, [218, 212, 202], 0.1, 2.4),
      marbleDark: makeNodeTexSet(102, [62, 56, 52], 0.12, 2.0),
      oak: makeNodeTexSet(103, [190, 152, 106], 0.35, [1.8, 0.18]),
      walnut: makeNodeTexSet(104, [88, 64, 46], 0.32, [2.4, 0.3]),
      carpetLobby: makeNodeTexSet(105, [26, 62, 72], 0.88, 2.4),
      carpetHall: makeNodeTexSet(106, [62, 54, 56], 0.88, 1.6),
      travertine: makeNodeTexSet(107, [198, 182, 158], 0.65, 1.8),
      poolGlass: makeNodeTexSet(108, [36, 130, 144], 0.12, 0.32),
      quarry: makeNodeTexSet(109, [76, 60, 50], 0.55, 0.8),
      glaze: makeNodeTexSet(110, [228, 224, 216], 0.12, 0.6),
      plaster: {
        light: makeNodeTexSet(111, [224, 212, 196], 0.85, 3.0),
        dark: makeNodeTexSet(112, [56, 54, 55], 0.82, 3.0),
      },
      concrete: makeNodeTexSet(113, [148, 143, 134], 0.8, 2.4),
      ceilingFibre: makeNodeTexSet(114, [222, 219, 211], 0.92, 0.6),
      bronze: makeNodeTexSet(115, [100, 79, 59], 0.38, 2.4),
      leather: makeNodeTexSet(116, [218, 214, 208], 0.55, 0.16),
      weave: makeNodeTexSet(117, [212, 212, 212], 0.94, 0.1),
      velvet: makeNodeTexSet(118, [216, 218, 220], 0.9, 0.6, { noOrm: true }),
      soil: makeNodeTexSet(119, [168, 162, 156], 0.95, 0.5, { noOrm: true }),
      speckle: makeNodeTexSet(120, [200, 200, 200], 0.88, 0.12, { noAlb: true }),
      shade: makeNodeTexSet(121, [235, 225, 210], 0.85, 0.06, { noOrm: true, emissive: true }),
      onyx: makeNodeTexSet(122, [212, 126, 38], 0.18, 2.0),
      art: [
        makeNodeTexSet(131, [210, 180, 142], 0.75, 1.0),
        makeNodeTexSet(132, [140, 82, 54], 0.75, 1.0),
        makeNodeTexSet(133, [208, 196, 170], 0.75, 1.0),
        makeNodeTexSet(134, [64, 98, 96], 0.75, 1.0),
      ],
      screen: makeNodeTexSet(135, [52, 64, 82], 0.2, 1.0).map,
    };
  }
  ANISOTROPY = anisotropy;
  let textures = { timings: {} }, started = performance.now(), logTiming = (name) => {
    let now = performance.now();
    textures.timings[name] = Math.round(now - started), started = now;
  };
  return broadNoise = makeNoiseField(11, 3, 2), midNoise = makeNoiseField(23, 6, 3), fineNoise = makeNoiseField(37, 16, 4), grainNoise = makeNoiseField(53, 48, 2), warpNoise = makeNoiseField(71, 5, 4), [cellNearField, cellEdgeField] = makeCellFields(5, 16), logTiming("fields"), textures.flat = makeSolidTexture(128, 128, 255, 255, false), textures.white = makeSolidTexture(255, 255, 255, 255, true), textures.ormWhite = makeSolidTexture(255, 255, 255, 0, false), textures.macro = makeMacroNoise(), logTiming("macro"), textures.detail = { polish: makePolishDetail(), grit: makeGritDetail(), fibre: makeFibreDetail(), brushed: makeBrushedDetail(), smudge: makeSmudgeDetail() }, logTiming("detail"), textures.marble = makeMarble(), logTiming("marble"), textures.marbleDark = makeDarkMarble(), logTiming("marbleDark"), textures.oak = makeWood(OAK_GRAIN), textures.walnut = makeWood(WALNUT_GRAIN), logTiming("wood"), textures.carpetLobby = makeLobbyCarpet(), logTiming("carpetLobby"), textures.carpetHall = makeHallCarpet(), logTiming("carpetHall"), textures.travertine = makeTravertine(), logTiming("travertine"), textures.poolGlass = makePoolGlass(), textures.quarry = makeQuarryTile(), textures.glaze = makeGlaze(), logTiming("tiles"), textures.plaster = makePlaster(), logTiming("plaster"), textures.concrete = makeConcrete(), logTiming("concrete"), textures.ceilingFibre = makeCeilingFibre(), textures.bronze = makeBronze(), logTiming("ceiling+bronze"), textures.leather = makeLeather(), textures.weave = makeWeave(), textures.velvet = makeVelvet(), textures.soil = makeSoil(), textures.speckle = makeSpeckle(), textures.shade = makeLampShade(), logTiming("small"), textures.onyx = makeOnyx(), logTiming("onyx"), textures.art = [makePainting(0), makePainting(1), makePainting(2), makePainting(3)], logTiming("art"), textures.screen = makeWelcomeScreen(), logTiming("screen"), textures;
}
function makeSignTexture(text, { w: worldWidth, h: worldHeight, color: color, bg: background, font: font }) {
  let height = Math.max(64, Math.round(1024 * worldHeight / worldWidth)), canvas = makeCanvas(1024, height), context = canvas.getContext("2d");
  background ? (context.fillStyle = background, context.fillRect(0, 0, 1024, height)) : (context.globalAlpha = 2 / 255, context.fillStyle = color, context.fillRect(0, 0, 1024, height), context.globalAlpha = 1);
  let match = /(\d+(?:\.\d+)?)px/.exec(font), fontSize = match ? parseFloat(match[1]) : 120, applyFont = () => {
    context.font = match ? font.replace(match[0], fontSize + "px") : font;
  };
  applyFont();
  let shrink = Math.min(1024 * 0.92 / Math.max(1, context.measureText(text).width), height * 0.74 / fontSize);
  return fontSize *= shrink, applyFont(), context.textAlign = "center", context.textBaseline = "middle", context.fillStyle = color, context.fillText(text, 1024 / 2, height / 2 + fontSize * 0.04), makeCanvasTexture(canvas);
}
var MATERIAL_KINDS = { marbleFloor: "marble", marbleDark: "marble", oakFloor: "wood", carpetLobby: "carpet", carpetHall: "carpet", terraceStone: "stone", poolTile: "tile", kitchenFloor: "tile", kitchenTile: "tile", plaster: "plaster", plasterDark: "plaster", walnut: "wood", woodDark: "wood", woodLight: "wood", concrete: "concrete", ceiling: "plaster", ceilingTile: "plaster", exterior: "metal", brass: "metal", steel: "metal", chrome: "metal", blackMetal: "metal", leatherTan: "fabric", leatherBlack: "fabric", velvetTeal: "fabric", fabricCream: "fabric", fabricCharcoal: "fabric", bedLinen: "fabric", onyx: "stone", lampShade: "fabric", bulbWarm: "glass", bulbCool: "glass", ledStrip: "plastic", screenOn: "glass", screenOff: "glass", foliage: "foliage", soil: "foliage", terracotta: "ceramic", ceramicWhite: "ceramic", ceramicBlack: "ceramic", rubber: "plastic", plasticBlack: "plastic", plasticWhite: "plastic", paper: "fabric", bottleGreen: "glass", bottleAmber: "glass", bottleClear: "glass", art1: "fabric", art2: "fabric", art3: "fabric", art4: "fabric", brassAged: "metal", marbleHoned: "marble", oakPlank: "wood", travertineWall: "stone" }, LAYOUT_CODES = { grid: 1, boards: 2, herringbone: 3, strips: 4 }, toRgb = (color) => {
  let tmp = new THREE.Color(color);
  return [tmp.r, tmp.g, tmp.b];
};
function applySurfaceShader(material, shared, options = {}) {
  if (shared.lite) return webgpuPort("standard-material")?.(material, true), material;
  let tile = options.tile || material.map && material.map.userData.tile || material.roughnessMap && material.roughnessMap.userData.tile || material.normalMap && material.normalMap.userData.tile || [1, 1], defines = material.defines = material.defines || {}, cell = options.layout ? Array.isArray(options.cell) ? options.cell : [options.cell, options.cell] : [1, 1], joint = options.layout ? options.joint : null, cellVar = options.cellVar || {}, detail = shared.lite ? null : options.detail, wear = shared.lite ? null : options.wear;
  shared.lite || (defines.HAB_DETAIL = "", defines.HAB_WEAR = ""), options.depth && (defines.HAB_DEPTH = Number(options.depth).toFixed(5)), material.map || (material.map = shared.white), material.roughnessMap || (material.roughnessMap = shared.ormWhite), material.normalMap || (material.normalMap = shared.flat, material.normalScale.set(1, 1));
  let detailTile = detail ? Array.isArray(detail.tile) ? detail.tile : [detail.tile, detail.tile] : [1, 1], jointColor = joint ? toRgb(joint.color ?? 2105376) : [0, 0, 0], wearTint = wear && wear.tint !== void 0 ? Array.isArray(wear.tint) ? wear.tint : toRgb(wear.tint) : [1, 1, 1], vec4 = (x, y, z, w) => ({ value: new THREE.Vector4(x, y, z, w) }), uniforms = { ghMacro: { value: shared.macro }, ghDetail: { value: detail ? detail.map : shared.anyDetail }, ghP: vec4(options.macro || 0, options.macroRough || 0, 1 / (options.period || 13.7), wear ? 1 / (wear.period || 6.3) : 1), ghT: vec4(1 / tile[0], 1 / tile[1], cell[0], cell[1]), ghL: vec4(options.layout ? LAYOUT_CODES[options.layout] : 0, options.layout === "grid" && options.turn || 0, options.round || 0, options.herr || 5), ghX: vec4(options.warp || 0, options.dual ? 0.9 : 0, options.chips ? 15 : 0, 0), ghD: detail ? vec4(1 / detailTile[0], 1 / detailTile[1], detail.normal ?? 0.3, detail.rough ?? 0.1) : vec4(1, 1, 0, 0), ghD2: vec4(detail ? detail.albedo ?? 0 : 0, detail ? detail.mask ?? 0 : 0, detail ? detail.boost ?? 0 : 0, joint && joint.burnish || 0), ghJ: joint ? vec4(joint.w ?? 1e-3, joint.bevel ?? 2e-3, joint.slope ?? 0.6, joint.ao ?? 0.5) : vec4(0, 0, 0, 0), ghJc: vec4(jointColor[0], jointColor[1], jointColor[2], joint ? joint.rough ?? 0.85 : 1), ghC: vec4(cellVar.tone || 0, cellVar.tilt || 0, cellVar.pillow || 0, cellVar.rough || 0), ghW0: wear ? vec4(wear.lo ?? 0.55, wear.hi ?? 0.7, wear.breakup ?? 0.3, wear.crack || 0) : vec4(2, 3, 0, 0), ghW1: wear ? vec4(wear.baseAlbedo ?? 0.45, wear.rim || 0, wear.rough || 0, wear.rimRough || 0) : vec4(0, 0, 0, 0), ghW2: wear ? vec4(wear.streak || 0, wear.streakRough || 0, wear.baseRough ?? 0.25, 0) : vec4(0, 0, 0, 0), ghFl: vec4(shared.floors[0], shared.floors[1], wear && options.world !== false && wear.base || 0, wear && wear.hand || 0), ghWc: { value: new THREE.Vector3(wearTint[0], wearTint[1], wearTint[2]) } };
  Object.defineProperty(material, "ghUniforms", { value: uniforms, configurable: true });
  let inject = (shader) => {
    Object.assign(shader.uniforms, uniforms);
  }, previousHook = material.onBeforeCompile, hadHook = Object.prototype.hasOwnProperty.call(material, "onBeforeCompile");
  material.onBeforeCompile = hadHook ? (shader, renderer) => {
    previousHook(shader, renderer), inject(shader);
  } : inject;
  let previousKey = Object.prototype.hasOwnProperty.call(material, "customProgramCacheKey") ? material.customProgramCacheKey : null;
  return material.customProgramCacheKey = () => (previousKey ? previousKey() : "") + "gh-surface2", material.clone = function() {
    let copy = Object.getPrototypeOf(this).clone.call(this);
    return copy.onBeforeCompile = this.onBeforeCompile, copy.customProgramCacheKey = this.customProgramCacheKey, Object.assign(copy.defines, this.defines), copy.clone = this.clone, Object.defineProperty(copy, "ghUniforms", { value: uniforms, configurable: true }), webgpuPort('furniture-surface')?.(copy), copy;
  }, webgpuPort('furniture-surface')?.(material), material;
}
function buildMaterialSet({ anisotropy: anisotropy = 8, floors: floors = [0, 3.8], detail: detail = false } = {}) {
  globalThis.HABITAT_MAT_LITE && (detail = false);
  let started = performance.now(), textures = buildHabitatTextures(anisotropy), textureMs = performance.now() - started, shared = { macro: textures.macro, flat: textures.flat, white: textures.white, ormWhite: textures.ormWhite, anyDetail: textures.detail.polish, floors: floors, lite: !detail }, surface = (material, category) => applySurfaceShader(material, shared, category), detailMaps = textures.detail, vec2 = (material, category = material) => new THREE.Vector2(material, category), dropUndefined = (material) => {
    for (let key of Object.keys(material)) material[key] === void 0 && delete material[key];
    return material;
  }, standard = (texture) => { let sizeU = new THREE.MeshStandardMaterial(dropUndefined(texture)); return webgpuPort("standard-material")?.(sizeU, true), sizeU; }, physical = (texture) => new THREE.MeshPhysicalMaterial(dropUndefined(texture)), mapsOf = (texture, sizeU = {}) => ({ map: texture.map, normalMap: texture.normalMap, roughnessMap: texture.roughnessMap, roughness: 1, metalness: 0, ...sizeU }), retiled = (texture, sizeU, sizeV = sizeU) => {
    let copy = texture.clone();
    return copy.repeat.set(1 / sizeU, 1 / sizeV), copy.userData = { tile: [sizeU, sizeV] }, copy.needsUpdate = true, copy;
  }, materials = {};
  Object.defineProperty(materials, 'isLite', { value: !detail, enumerable: false });
  materials.marbleFloor = surface(standard(mapsOf(textures.marble, { envMapIntensity: 1.2 })), { layout: "grid", cell: 1.2, joint: { w: 11e-4, bevel: 26e-4, slope: 0.85, ao: 0.55, color: 9077364, rough: 0.9 }, cellVar: { tone: 0.05, tilt: 0.014, rough: 0.3 }, macro: 0.03, macroRough: 0.3, detail: { map: detailMaps.polish, tile: 0.33, normal: 0.035, rough: 0.07, albedo: 0.12, boost: 2.2 }, wear: { period: 7.9, lo: 0.3, hi: 0.85, breakup: 0.35, tint: [0.975, 0.97, 0.96], rough: 0.12, streakRough: 0.03 } }), materials.marbleDark = surface(standard(mapsOf(textures.marbleDark, { envMapIntensity: 1.2 })), { dual: true, warp: 0.3, macroRough: 0.3, detail: { map: detailMaps.polish, tile: 0.29, normal: 0.03, rough: 0.07, albedo: 0.04, boost: 1.5 }, wear: { period: 2.9, lo: 0.3, hi: 0.9, tint: [0.98, 0.98, 0.98], rough: 0.07, streakRough: 0.025, base: 0.5, baseAlbedo: 0.25, baseRough: 0.3 } }), materials.oakFloor = surface(standard(mapsOf(textures.oak, { color: 14201996 })), { layout: "herringbone", cell: 0.09, herr: 5, joint: { w: 35e-5, bevel: 11e-4, slope: 0.7, ao: 0.6, color: 1839884, rough: 0.9, burnish: 0.1 }, cellVar: { tone: 0.42, tilt: 0.012, rough: 0.3 }, macro: 0.07, macroRough: 0.2, detail: { map: detailMaps.polish, tile: 0.27, normal: 0.03, rough: 0.07, boost: 1.6 }, wear: { period: 6.7, lo: 0.3, hi: 0.85, tint: [1.04, 1.03, 1.02], rough: 0.12, streakRough: 0.04 } });
  let carpet = (maps, overrides = {}) => surface(standard(mapsOf(maps, { roughness: 1, envMapIntensity: 0.5 })), { macro: 0.08, detail: { map: detailMaps.fibre, tile: 0.07, normal: 0.85, rough: 0, albedo: 0.55 }, wear: { period: 4.3, lo: 0.3, hi: 0.9, breakup: 0.5, tint: [1.1, 1.09, 1.08], streak: 0.08, base: 0 }, ...overrides });
  materials.carpetLobby = carpet(textures.carpetLobby), materials.carpetHall = carpet(textures.carpetHall), materials.terraceStone = surface(standard(mapsOf(textures.travertine)), { layout: "grid", cell: 0.9, turn: 0.3, joint: { w: 28e-4, bevel: 4e-3, slope: 0.75, ao: 0.6, color: 7234130, rough: 0.95 }, cellVar: { tone: 0.1, tilt: 0.02, rough: 0.12 }, macro: 0.06, macroRough: 0.1, detail: { map: detailMaps.grit, tile: 0.31, normal: 0.5, rough: 0.14, albedo: 0.36, mask: 0.55 }, wear: { period: 5.3, lo: 0.8, hi: 0.87, breakup: 0.5, tint: [0.86, 0.84, 0.81], rim: 0.06, rough: -0.3, rimRough: 0.06, streak: 0.03 } }), materials.poolTile = surface(standard(mapsOf(textures.poolGlass)), { layout: "grid", cell: 0.04, round: 4e-3, chips: true, joint: { w: 12e-4, bevel: 22e-4, slope: 0.9, ao: 0.5, color: 12174012, rough: 0.85 }, cellVar: { tone: 0.4, tilt: 0.05, pillow: 0.06, rough: 0.5 }, macro: 0.08, detail: { map: detailMaps.polish, tile: 0.17, normal: 0.05, rough: 0.06 }, wear: { period: 3.1, lo: 0.5, hi: 0.8, tint: [1.05, 1.06, 1.05], rough: 0.14, streakRough: 0.05 } }), materials.kitchenFloor = surface(standard(mapsOf(textures.quarry)), { layout: "grid", cell: 0.2, turn: 0.5, joint: { w: 26e-4, bevel: 3e-3, slope: 0.8, ao: 0.6, color: 4867392, rough: 0.9 }, cellVar: { tone: 0.28, tilt: 0.03, pillow: 0.03, rough: 0.35 }, macro: 0.06, macroRough: 0.25, detail: { map: detailMaps.grit, tile: 0.23, normal: 0.3, rough: 0.12, albedo: 0.3 }, wear: { period: 3.7, lo: 0.3, hi: 0.9, tint: [0.93, 0.92, 0.91], rough: -0.1, streakRough: 0.06, streak: 0.04 } }), materials.kitchenTile = surface(standard(mapsOf(textures.glaze)), { layout: "grid", cell: 0.15, turn: 0.5, joint: { w: 14e-4, bevel: 35e-4, slope: 0.8, ao: 0.4, color: 10328204, rough: 0.9 }, cellVar: { tone: 0.035, tilt: 0.03, pillow: 0.05, rough: 0.4 }, macroRough: 0.3, detail: { map: detailMaps.polish, tile: 0.21, normal: 0.04, rough: 0.05 }, wear: { period: 2.7, lo: 0.5, hi: 0.8, tint: [0.985, 0.975, 0.955], rough: 0.12, streakRough: 0.06, base: 0.5, baseAlbedo: 0.2, baseRough: 0.3 } });
  let plasterWear = { period: 5.9, lo: 0.4, hi: 0.95, tint: [0.985, 0.98, 0.975], rough: -0.04, streak: 0.012, crack: 0.5, base: 0.55, baseAlbedo: 0.22, baseRough: 0.1 };
  materials.plaster = surface(standard(mapsOf(textures.plaster.light)), { warp: 0.12, macro: 0.05, macroRough: 0.06, detail: { map: detailMaps.grit, tile: 0.37, normal: 0.22, rough: 0.08, albedo: 0.1 }, wear: plasterWear }), materials.plasterDark = surface(standard(mapsOf(textures.plaster.dark, { roughness: 0.82 })), { warp: 0.12, macro: 0.1, macroRough: 0.1, detail: { map: detailMaps.grit, tile: 0.37, normal: 0.2, rough: 0.1, albedo: 0.14 }, wear: { ...plasterWear, tint: [1.05, 1.05, 1.05], rough: -0.07, baseAlbedo: -0.25, crack: 0.3 } }), materials.walnut = surface(standard(mapsOf(textures.walnut)), { layout: "boards", cell: 0.15, joint: { w: 6e-4, bevel: 32e-4, slope: 1.1, ao: 0.6, color: 1182728, rough: 0.9, burnish: 0.22 }, cellVar: { tone: 0.34, tilt: 0.012, rough: 0.25 }, macro: 0.07, macroRough: 0.2, detail: { map: detailMaps.polish, tile: 0.23, normal: 0.02, rough: 0.05 }, wear: { period: 3.3, lo: 0.5, hi: 0.8, tint: [1.03, 1.02, 1.01], rough: -0.06, streakRough: 0.05, base: 0.45, baseAlbedo: 0.2, baseRough: 0.25 } });
  let stripWood = (maps, color) => surface(standard(mapsOf(maps, { color: color })), { layout: "strips", cell: 0.11, cellVar: { tone: 0.16, rough: 0.2 }, detail: { map: detailMaps.polish, tile: 0.21, normal: 0.02, rough: 0.06 }, wear: { period: 1.3, lo: 0.5, hi: 0.8, tint: [1.03, 1.02, 1.01], rough: -0.07, streakRough: 0.04 } });
  materials.woodDark = stripWood(textures.walnut, 15117706), materials.woodLight = stripWood(textures.oak, 16777215), materials.concrete = surface(standard(mapsOf(textures.concrete)), { macro: 0.14, macroRough: 0.06, detail: { map: detailMaps.grit, tile: 0.29, normal: 0.45, rough: 0.1, albedo: 0.4, mask: 0.5 }, wear: { period: 6.1, lo: 0.66, hi: 0.76, breakup: 0.5, tint: [0.91, 0.905, 0.895], rim: 0.11, rough: 0.03, streak: 0.05, crack: 0.6, base: 0.4, baseAlbedo: -0.12, baseRough: 0.1 } }), materials.ceiling = surface(standard({ color: 15131352, roughness: 1, metalness: 0, normalMap: textures.plaster.light.normalMap, normalScale: vec2(0.3), roughnessMap: textures.plaster.light.roughnessMap }), { tile: textures.plaster.light.tile, macro: 0.03, detail: { map: detailMaps.grit, tile: 0.41, normal: 0.14, rough: 0.05, albedo: 0.06 } }), materials.ceilingTile = surface(standard(mapsOf(textures.ceilingFibre)), { layout: "grid", cell: 0.6, turn: 0.5, joint: { w: 0.012, bevel: 4e-3, slope: -0.7, ao: 0.45, color: 14605266, rough: 0.5 }, cellVar: { tone: 0.03, tilt: 0.012 }, macro: 0.03, detail: { map: detailMaps.grit, tile: 0.19, normal: 0.3, rough: 0.05, albedo: 0.3 } }), materials.exterior = surface(standard(mapsOf(textures.bronze, { metalness: 1 })), { layout: "grid", cell: [1.2, 0.6], joint: { w: 5e-3, bevel: 6e-3, slope: 0.9, ao: 0.7, color: 723465, rough: 0.9 }, cellVar: { tone: 0.16, tilt: 0.03, pillow: 0.02, rough: 0.2 }, macro: 0.08, macroRough: 0.12, detail: { map: detailMaps.brushed, tile: 0.24, normal: 0.12, rough: 0.08, albedo: 0.06 }, wear: { period: 4.7, lo: 0.35, hi: 0.9, tint: [0.96, 0.965, 0.965], rough: 0.03, streak: 0.035, streakRough: 0.02, base: 0.4, baseAlbedo: 0.25, baseRough: 0.15 } });
  let plain = (params, options = {}) => {
    let material = (params.sheen !== void 0 ? physical : standard)({ map: textures.white, normalMap: textures.flat, roughnessMap: textures.ormWhite, metalness: 0, ...params });
    return surface(material, { tile: [1, 1], ...options, detail: options.detail || { map: detailMaps.polish, tile: 0.2, normal: 0, rough: 0 }, wear: { period: 1.1, ...options.wear || {} } });
  }, satinWear = (rough, overrides = {}) => ({ lo: 0.25, hi: 0.9, breakup: 0.4, tint: [0.98, 0.98, 0.98], rough: rough, streakRough: rough * 0.4, ...overrides });
  materials.brass = plain({ color: 14464104, metalness: 1, roughness: 0.2 }, { detail: { map: detailMaps.brushed, tile: 0.17, normal: 0.035, rough: 0.05, albedo: 0.03 }, wear: { period: 0.83, lo: 0.3, hi: 0.9, breakup: 0.5, tint: [0.9, 0.85, 0.76], rough: 0.1, streakRough: 0.03, hand: 0.85 } }), materials.steel = plain({ color: 11975358, metalness: 1, roughness: 0.34 }, { detail: { map: detailMaps.brushed, tile: 0.21, normal: 0.12, rough: 0.13, albedo: 0.05 }, wear: { period: 0.9, lo: 0.3, hi: 0.9, breakup: 0.5, tint: [0.987, 0.985, 0.98], rough: 0.028, streakRough: 0.03 } }), materials.chrome = plain({ color: 15264492, metalness: 1, roughness: 0.035 }, { detail: { map: detailMaps.smudge, tile: 0.31, normal: 0, rough: 0.1 }, wear: { period: 0.7, ...satinWear(0.045) } }), materials.blackMetal = plain({ color: 3158325, roughness: 0.52, normalMap: textures.speckle.normalMap, normalScale: vec2(0.5), roughnessMap: textures.speckle.roughnessMap }, { tile: textures.speckle.tile, detail: { map: detailMaps.smudge, tile: 0.37, normal: 0, rough: 0.1 }, wear: { period: 1.3, lo: 0.3, hi: 0.9, tint: [1.08, 1.07, 1.06], rough: 0.06, streakRough: 0.03 } });
  let leather = (color) => plain({ color: color, roughness: 1, map: textures.leather.map, normalMap: textures.leather.normalMap, normalScale: vec2(1), roughnessMap: textures.leather.roughnessMap }, { tile: textures.leather.tile, detail: { map: detailMaps.smudge, tile: 0.43, normal: 0, rough: 0.08 }, wear: { period: 0.9, lo: 0.3, hi: 0.9, breakup: 0.5, tint: [1.05, 1.045, 1.04], rough: -0.1, streakRough: 0.03 } });
  materials.leatherTan = leather(9064744), materials.leatherBlack = leather(4472120), materials.velvetTeal = plain({ color: 1332058, roughness: 0.95, sheen: 1, sheenColor: new THREE.Color(7391422), sheenRoughness: 0.42, map: textures.velvet.map, normalMap: textures.velvet.normalMap, normalScale: vec2(0.7) }, { tile: textures.velvet.tile, detail: { map: detailMaps.fibre, tile: 0.034, normal: 0.25, rough: 0, albedo: 0.3 }, wear: { period: 0.8, lo: 0.25, hi: 0.95, breakup: 0.6, tint: [1.14, 1.13, 1.12], streak: 0.08 } });
  let fabric = (color, maps, extra = {}) => plain({ color: color, roughness: 0.96, map: maps.map, normalMap: maps.normalMap, normalScale: vec2(0.9), roughnessMap: maps.roughnessMap, ...extra }, { tile: maps.tile, detail: { map: detailMaps.fibre, tile: 0.021, normal: 0.12, rough: 0, albedo: 0.14 }, wear: { period: 0.9, lo: 0.4, hi: 0.8, tint: [1.05, 1.05, 1.05], streak: 0.03 } });
  materials.fabricCream = fabric(15129282, textures.weave), materials.fabricCharcoal = fabric(4145479, textures.weave);
  let linenMaps = { map: retiled(textures.weave.map, 0.045), normalMap: retiled(textures.weave.normalMap, 0.045), roughnessMap: retiled(textures.weave.roughnessMap, 0.045), tile: [0.045, 0.045] };
  materials.bedLinen = fabric(15328733, linenMaps, { roughness: 0.9, normalScale: vec2(0.45) }), materials.onyx = surface(standard({ color: 13816530, map: textures.onyx.map, emissiveMap: textures.onyx.map, emissive: 16777215, emissiveIntensity: 2.5, roughness: 1, metalness: 0, normalMap: textures.onyx.normalMap, normalScale: vec2(0.6), roughnessMap: textures.onyx.roughnessMap }), { warp: 0.28, depth: 0.045, detail: { map: detailMaps.polish, tile: 0.31, normal: 0.03, rough: 0.07 }, wear: { period: 2.3, lo: 0.5, hi: 0.8, rough: 0.07, streakRough: 0.04 } }), materials.lampShade = standard({ color: 15783590, map: textures.shade.map, emissive: 16757866, emissiveMap: textures.shade.emissiveMap, emissiveIntensity: 1.6, roughness: 0.9, metalness: 0, normalMap: textures.shade.normalMap, normalScale: vec2(0.7), side: THREE.DoubleSide }), materials.bulbWarm = standard({ color: 2759696, emissive: 16757866, emissiveIntensity: 8, roughness: 0.4, metalness: 0 }), materials.bulbCool = standard({ color: 1843752, emissive: 13625599, emissiveIntensity: 6, roughness: 0.4, metalness: 0 }), materials.ledStrip = standard({ color: 2757640, emissive: 16747068, emissiveIntensity: 5, roughness: 0.5, metalness: 0 }), materials.screenOn = standard({ color: 0, emissive: 16777215, emissiveMap: textures.screen, emissiveIntensity: 2.2, roughness: 0.22, metalness: 0 }), materials.screenOff = plain({ color: 2500137, roughness: 0.06, envMapIntensity: 1.3 }, { detail: { map: detailMaps.smudge, tile: 0.29, normal: 0, rough: 0.14 }, wear: { period: 0.8, ...satinWear(0.05, { tint: [1.12, 1.12, 1.12] }) } }), materials.foliage = standard({ color: 4156717, roughness: 0.52, metalness: 0, side: THREE.DoubleSide }), materials.foliage.onBeforeCompile = (shader) => {
  }, materials.foliage.customProgramCacheKey = () => "gh-foliage", webgpuPort('furniture-foliage')?.(materials.foliage), materials.soil = plain({ color: 4995371, roughness: 1, normalMap: textures.soil.normalMap, normalScale: vec2(1.3), map: textures.soil.map }, { tile: textures.soil.tile, detail: { map: detailMaps.grit, tile: 0.13, normal: 0.6, rough: 0, albedo: 0.5 } }), materials.terracotta = plain({ color: 11624506, roughness: 0.84, normalMap: textures.speckle.normalMap, normalScale: vec2(0.8) }, { tile: textures.speckle.tile, detail: { map: detailMaps.grit, tile: 0.17, normal: 0.35, rough: 0.1, albedo: 0.3 }, wear: { period: 0.6, lo: 0.4, hi: 0.85, breakup: 0.6, tint: [0.94, 0.935, 0.93], rim: 0.06, rough: 0.05, streak: 0.04 } });
  let ceramic = (color, rough) => plain({ color: color, roughness: rough }, { detail: { map: detailMaps.smudge, tile: 0.33, normal: 0, rough: 0.08 }, wear: { period: 0.7, ...satinWear(0.04) } });
  materials.ceramicWhite = ceramic(15328731, 0.14), materials.ceramicBlack = ceramic(3158068, 0.16), materials.rubber = plain({ color: 3158064, roughness: 0.9, normalMap: textures.speckle.normalMap, normalScale: vec2(0.5) }, { tile: textures.speckle.tile, detail: { map: detailMaps.grit, tile: 0.11, normal: 0.25, rough: 0.06, albedo: 0.2 }, wear: { lo: 0.5, hi: 0.8, tint: [1.25, 1.22, 1.18], rough: 0.06 } }), materials.plasticBlack = plain({ color: 3158065, roughness: 0.46, roughnessMap: textures.speckle.roughnessMap, normalMap: textures.speckle.normalMap, normalScale: vec2(0.4) }, { tile: textures.speckle.tile, detail: { map: detailMaps.smudge, tile: 0.31, normal: 0, rough: 0.12 }, wear: { ...satinWear(-0.07, { tint: [1.08, 1.08, 1.08] }) } }), materials.plasticWhite = plain({ color: 15131612, roughness: 0.4, roughnessMap: textures.speckle.roughnessMap, normalMap: textures.speckle.normalMap, normalScale: vec2(0.3) }, { tile: textures.speckle.tile, detail: { map: detailMaps.smudge, tile: 0.31, normal: 0, rough: 0.1 }, wear: { ...satinWear(0.06, { tint: [0.97, 0.965, 0.95] }) } }), materials.paper = plain({ color: 15525332, roughness: 0.92 }, { detail: { map: detailMaps.fibre, tile: 0.045, normal: 0.1, rough: 0, albedo: 0.07 } });
  let bottleGlass = (color, opacity) => standard({ color: color, transparent: true, opacity: opacity, roughness: 0.06, metalness: 0, envMapIntensity: 1.6 });
  materials.bottleGreen = bottleGlass(1923628, 0.58), materials.bottleAmber = bottleGlass(8141838, 0.6), materials.bottleClear = bottleGlass(13624038, 0.34);
  for (let index = 0; index < 4; index++) {
    let art = textures.art[index];
    materials["art" + (index + 1)] = standard({ map: art.map, normalMap: art.normalMap, normalScale: vec2(0.6), roughnessMap: art.roughnessMap, roughness: 1, metalness: 0 });
  }
  materials.brassAged = plain({ color: 11569740, metalness: 1, roughness: 0.38 }, { detail: { map: detailMaps.brushed, tile: 0.17, normal: 0.1, rough: 0.14, albedo: 0.1 }, wear: { period: 0.6, lo: 0.2, hi: 0.8, breakup: 0.6, tint: [0.66, 0.6, 0.5], rough: 0.2, streak: 0.08, streakRough: 0.06, hand: 0.9 } }), materials.marbleHoned = surface(standard(mapsOf(textures.marble, { roughness: 3.4 })), { layout: "grid", cell: [1.2, 0.6], joint: { w: 9e-4, bevel: 2e-3, slope: 0.7, ao: 0.5, color: 9077364, rough: 0.9 }, cellVar: { tone: 0.05, tilt: 8e-3, rough: 0.15 }, macro: 0.03, macroRough: 0.15, detail: { map: detailMaps.grit, tile: 0.27, normal: 0.07, rough: 0.08, albedo: 0.04 }, wear: { period: 3.1, lo: 0.5, hi: 0.8, rough: -0.06, base: 0.4, baseAlbedo: 0.2 } }), materials.oakPlank = surface(standard(mapsOf(textures.oak, { color: 14861472 })), { layout: "boards", cell: 0.14, joint: { w: 6e-4, bevel: 2e-3, slope: 0.9, ao: 0.6, color: 1839884, rough: 0.9 }, cellVar: { tone: 0.26, tilt: 0.01, rough: 0.25 }, macro: 0.06, macroRough: 0.2, detail: { map: detailMaps.polish, tile: 0.23, normal: 0.02, rough: 0.05 }, wear: { period: 3.3, lo: 0.5, hi: 0.8, tint: [1.03, 1.02, 1.01], rough: -0.05, streakRough: 0.05, base: 0.4, baseAlbedo: 0.2 } }), materials.travertineWall = surface(standard(mapsOf(textures.travertine)), { layout: "grid", cell: [0.6, 0.3], joint: { w: 15e-4, bevel: 3e-3, slope: 0.7, ao: 0.55, color: 7234130, rough: 0.95 }, cellVar: { tone: 0.12, tilt: 0.015, rough: 0.12 }, macro: 0.06, macroRough: 0.1, detail: { map: detailMaps.grit, tile: 0.31, normal: 0.5, rough: 0.14, albedo: 0.5, mask: 0.8 }, wear: { period: 4.1, lo: 0.6, hi: 0.8, tint: [0.93, 0.92, 0.9], streak: 0.05, base: 0.5, baseAlbedo: 0.25 } });
  for (let name of Object.keys(materials)) materials[name].name = name;
  let signGeometries = /* @__PURE__ */ new Map();
  materials.makeSign = (text, { w: width = 1, h: height = 0.25, color: color = "#e9c98a", bg: background = null, glow: glow = 0, font: font = '600 120px Bahnschrift, "Segoe UI", sans-serif' } = {}) => {
    let texture = makeSignTexture(String(text), { w: width, h: height, color: color, bg: background, font: font }), material = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.45, metalness: 0, transparent: !background, alphaTest: background ? 0 : 0.03, depthWrite: !!background, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    glow > 0 && (material.emissive.set(16777215), material.emissiveMap = texture, material.emissiveIntensity = glow), material.name = "sign";
    let key = width + "x" + height;
    signGeometries.has(key) || signGeometries.set(key, new THREE.PlaneGeometry(width, height));
    let sign = new THREE.Mesh(signGeometries.get(key), material);
    return sign.name = "sign", sign.userData.sign = true, sign;
  }, materials.textures = textures;
  let totalMs = performance.now() - started;
  return materials.genTimeMs = totalMs,  materials;
}
var uvScratch = new THREE.Vector3();
function roundedFaceUv(faceNormal, normal, uvAxis, projectAxis, radius, sideLength) {
  let cornerArc = 2 * Math.PI * radius / 4, flatLength = Math.max(sideLength - 2 * radius, 0), halfAngle = Math.PI / 4;
  uvScratch.copy(normal), uvScratch[projectAxis] = 0, uvScratch.normalize();
  let cornerShare = 0.5 * cornerArc / (cornerArc + flatLength), cornerRatio = 1 - uvScratch.angleTo(faceNormal) / halfAngle;
  return Math.sign(uvScratch[uvAxis]) === 1 ? cornerRatio * cornerShare : flatLength / (cornerArc + flatLength) + cornerShare + cornerShare * (1 - cornerRatio);
}
var RoundedBoxGeometry = class RoundedBox extends THREE.BoxGeometry {
  constructor(width = 1, height = 1, depth = 1, segments = 2, radius = 0.1) {
    let subdivisions = segments * 2 + 1;
    if (radius = Math.min(width / 2, height / 2, depth / 2, radius), super(1, 1, 1, subdivisions, subdivisions, subdivisions), this.type = "RoundedBoxGeometry", this.parameters = { width: width, height: height, depth: depth, segments: segments, radius: radius }, subdivisions === 1) return;
    let source = this.toNonIndexed();
    this.index = null, this.attributes.position = source.attributes.position, this.attributes.normal = source.attributes.normal, this.attributes.uv = source.attributes.uv;
    let position = new THREE.Vector3(), direction = new THREE.Vector3(), halfExtent = new THREE.Vector3(width, height, depth).divideScalar(2).subScalar(radius), positions = this.attributes.position.array, normals = this.attributes.normal.array, uvs = this.attributes.uv.array, faceLength = positions.length / 6, faceNormal = new THREE.Vector3(), halfSegment = 0.5 / subdivisions;
    for (let offset = 0, uvOffset = 0; offset < positions.length; offset += 3, uvOffset += 2) switch (position.fromArray(positions, offset), direction.copy(position), direction.x -= Math.sign(direction.x) * halfSegment, direction.y -= Math.sign(direction.y) * halfSegment, direction.z -= Math.sign(direction.z) * halfSegment, direction.normalize(), positions[offset + 0] = halfExtent.x * Math.sign(position.x) + direction.x * radius, positions[offset + 1] = halfExtent.y * Math.sign(position.y) + direction.y * radius, positions[offset + 2] = halfExtent.z * Math.sign(position.z) + direction.z * radius, normals[offset + 0] = direction.x, normals[offset + 1] = direction.y, normals[offset + 2] = direction.z, Math.floor(offset / faceLength)) {
      case 0:
        faceNormal.set(1, 0, 0), uvs[uvOffset + 0] = roundedFaceUv(faceNormal, direction, "z", "y", radius, depth), uvs[uvOffset + 1] = 1 - roundedFaceUv(faceNormal, direction, "y", "z", radius, height);
        break;
      case 1:
        faceNormal.set(-1, 0, 0), uvs[uvOffset + 0] = 1 - roundedFaceUv(faceNormal, direction, "z", "y", radius, depth), uvs[uvOffset + 1] = 1 - roundedFaceUv(faceNormal, direction, "y", "z", radius, height);
        break;
      case 2:
        faceNormal.set(0, 1, 0), uvs[uvOffset + 0] = 1 - roundedFaceUv(faceNormal, direction, "x", "z", radius, width), uvs[uvOffset + 1] = roundedFaceUv(faceNormal, direction, "z", "x", radius, depth);
        break;
      case 3:
        faceNormal.set(0, -1, 0), uvs[uvOffset + 0] = 1 - roundedFaceUv(faceNormal, direction, "x", "z", radius, width), uvs[uvOffset + 1] = 1 - roundedFaceUv(faceNormal, direction, "z", "x", radius, depth);
        break;
      case 4:
        faceNormal.set(0, 0, 1), uvs[uvOffset + 0] = 1 - roundedFaceUv(faceNormal, direction, "x", "y", radius, width), uvs[uvOffset + 1] = 1 - roundedFaceUv(faceNormal, direction, "y", "x", radius, height);
        break;
      case 5:
        faceNormal.set(0, 0, -1), uvs[uvOffset + 0] = roundedFaceUv(faceNormal, direction, "x", "y", radius, width), uvs[uvOffset + 1] = 1 - roundedFaceUv(faceNormal, direction, "y", "x", radius, height);
        break;
    }
  }
  static fromJSON(json) {
    return new RoundedBox(json.width, json.height, json.depth, json.segments, json.radius);
  }
};
var UP_AXIS = new THREE.Vector3(0, 1, 0), partPosition = new THREE.Vector3(), partQuat = new THREE.Quaternion(), partEuler = new THREE.Euler(), partScale = new THREE.Vector3(), vec2 = (x, y) => new THREE.Vector2(x, y), vec3 = (x, y, z) => new THREE.Vector3(x, y, z), boxGeometry = (width, height, depth) => new THREE.BoxGeometry(width, height, depth), roundedBox = (width, height, depth, radius = 8e-3, segments = 1) => new RoundedBoxGeometry(width, height, depth, segments, Math.min(radius, width / 2, height / 2, depth / 2)), cylinderGeometry = (radiusTop, radiusBottom, height, segments = 12, openEnded = false) => new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments, 1, openEnded), sphereGeometry = (radius, widthSegments = 12, heightSegments = 8) => new THREE.SphereGeometry(radius, widthSegments, heightSegments), torusGeometry = (radius, tube, radialSegments = 6, tubularSegments = 24, arc = TAU) => new THREE.TorusGeometry(radius, tube, radialSegments, tubularSegments, arc), planeGeometry = (width, height, widthSegments = 1, heightSegments = 1) => new THREE.PlaneGeometry(width, height, widthSegments, heightSegments), latheGeometry = (points, segments = 16) => new THREE.LatheGeometry(points.map((point) => vec2(point[0], point[1])), segments);
function composeTransform(position, rotation, scale) {
  return partPosition.set(position ? position[0] : 0, position ? position[1] : 0, position ? position[2] : 0), partEuler.set(rotation ? rotation[0] : 0, rotation ? rotation[1] : 0, rotation ? rotation[2] : 0, "YXZ"), partQuat.setFromEuler(partEuler), typeof scale == "number" ? partScale.set(scale, scale, scale) : scale ? partScale.set(scale[0], scale[1], scale[2]) : partScale.set(1, 1, 1), new THREE.Matrix4().compose(partPosition, partQuat, partScale);
}
function frameMatrix(origin, axis, hint) {
  let up = axis.clone().normalize(), side = hint.clone().addScaledVector(up, -hint.dot(up));
  side.lengthSq() < 1e-8 && side.set(1, 0, 0).addScaledVector(up, -up.x), side.normalize();
  let front = new THREE.Vector3().crossVectors(up, side);
  return new THREE.Matrix4().makeBasis(front, up, side).setPosition(origin);
}
function deformVertices(geometry, deform) {
  let positions = geometry.attributes.position, point = new THREE.Vector3();
  for (let index = 0; index < positions.count; index++) point.fromBufferAttribute(positions, index), deform(point), positions.setXYZ(index, point.x, point.y, point.z);
  return geometry.computeVertexNormals(), geometry;
}
function facetGeometry(geometry, indexed = false) {
  let flat = geometry.index ? geometry.toNonIndexed() : geometry;
  return flat.computeVertexNormals(), indexed && flat.setIndex([...Array(flat.attributes.position.count).keys()]), flat;
}
function creaseByAngle(geometry, angle = 42) {
  let flat = geometry.index ? geometry.toNonIndexed() : geometry, positions = flat.attributes.position.array, faceCount = positions.length / 9, faceNormals = new Float32Array(faceCount * 3), unitNormals = new Float32Array(faceCount * 3), keys = new Array(faceCount * 3), shared = /* @__PURE__ */ new Map();
  for (let face = 0; face < faceCount; face++) {
    let offset = face * 9, ax = positions[offset + 3] - positions[offset], ay = positions[offset + 4] - positions[offset + 1], az = positions[offset + 5] - positions[offset + 2], bx = positions[offset + 6] - positions[offset], by = positions[offset + 7] - positions[offset + 1], bz = positions[offset + 8] - positions[offset + 2], nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx, length = Math.hypot(nx, ny, nz) || 1;
    faceNormals[face * 3] = nx, faceNormals[face * 3 + 1] = ny, faceNormals[face * 3 + 2] = nz, unitNormals[face * 3] = nx / length, unitNormals[face * 3 + 1] = ny / length, unitNormals[face * 3 + 2] = nz / length;
    for (let corner = 0; corner < 3; corner++) {
      let base = offset + corner * 3, key = Math.round(positions[base] * 2e4) + "," + Math.round(positions[base + 1] * 2e4) + "," + Math.round(positions[base + 2] * 2e4);
      keys[face * 3 + corner] = key;
      let faces = shared.get(key);
      faces || shared.set(key, faces = []), faces.push(face);
    }
  }
  let cosLimit = Math.cos(angle * Math.PI / 180), normals = new Float32Array(faceCount * 9);
  for (let face = 0; face < faceCount; face++) for (let corner = 0; corner < 3; corner++) {
    let list = shared.get(keys[face * 3 + corner]), sumX = 0, sumY = 0, sumZ = 0;
    for (let index = 0; index < list.length; index++) {
      let other = list[index];
      other !== face && unitNormals[face * 3] * unitNormals[other * 3] + unitNormals[face * 3 + 1] * unitNormals[other * 3 + 1] + unitNormals[face * 3 + 2] * unitNormals[other * 3 + 2] < cosLimit || (sumX += faceNormals[other * 3], sumY += faceNormals[other * 3 + 1], sumZ += faceNormals[other * 3 + 2]);
    }
    let length = Math.hypot(sumX, sumY, sumZ) || 1, offset = face * 9 + corner * 3;
    normals[offset] = sumX / length, normals[offset + 1] = sumY / length, normals[offset + 2] = sumZ / length;
  }
  return flat.setAttribute("normal", new THREE.BufferAttribute(normals, 3)), flat;
}
function extrudeShape(shape, depth, bevel = 0.01, curveSegments = 8, bevelSegments = 1) {
  return new THREE.ExtrudeGeometry(shape, { depth: depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelSegments: bevelSegments, curveSegments: curveSegments, steps: 1 });
}
var extrudeSideways = (shape, depth, bevel, curveSegments) => extrudeShape(shape, depth, bevel, curveSegments).rotateY(-Math.PI / 2).translate(depth / 2, 0, 0);
function extrudeFlat(shape, thickness, bevel = 4e-3, curveSegments = 10, bevelSegments = 2) {
  let bevelSize = Math.min(bevel, thickness / 2 - 1e-4), geometry = new THREE.ExtrudeGeometry(shape, { depth: thickness - 2 * bevelSize, bevelEnabled: bevelSize > 0, bevelThickness: bevelSize, bevelSize: bevelSize, bevelOffset: -bevelSize, bevelSegments: bevelSegments, curveSegments: curveSegments, steps: 1 });
  return creaseByAngle(geometry.translate(0, 0, bevelSize).rotateX(-Math.PI / 2), 50);
}
function extrudeUpright(shape, thickness, bevel = 4e-3, curveSegments = 10, bevelSegments = 2) {
  let bevelSize = Math.min(bevel, thickness / 2 - 1e-4), geometry = new THREE.ExtrudeGeometry(shape, { depth: thickness - 2 * bevelSize, bevelEnabled: bevelSize > 0, bevelThickness: bevelSize, bevelSize: bevelSize, bevelOffset: -bevelSize, bevelSegments: bevelSegments, curveSegments: curveSegments, steps: 1 });
  return creaseByAngle(geometry.translate(0, 0, bevelSize), 50);
}
function roundedRectShape(width, height, radius) {
  let shape = new THREE.Shape(), left = -width / 2, bottom = -height / 2;
  return radius = Math.min(radius, width / 2, height / 2), shape.moveTo(left + radius, bottom), shape.lineTo(left + width - radius, bottom), shape.absarc(left + width - radius, bottom + radius, radius, -Math.PI / 2, 0, false), shape.lineTo(left + width, bottom + height - radius), shape.absarc(left + width - radius, bottom + height - radius, radius, 0, Math.PI / 2, false), shape.lineTo(left + radius, bottom + height), shape.absarc(left + radius, bottom + height - radius, radius, Math.PI / 2, Math.PI, false), shape.lineTo(left, bottom + radius), shape.absarc(left + radius, bottom + radius, radius, Math.PI, Math.PI * 1.5, false), shape;
}
function ribbonShape(points, width, segments = 16) {
  let curve = new THREE.SplineCurve(points.map((step) => vec2(step[0], step[1]))), leftEdge = [], rightEdge = [];
  for (let step = 0; step <= segments; step++) {
    let ratio = step / segments, point = curve.getPoint(ratio), tangent = curve.getTangent(ratio);
    leftEdge.push(vec2(point.x - tangent.y * width / 2, point.y + tangent.x * width / 2)), rightEdge.push(vec2(point.x + tangent.y * width / 2, point.y - tangent.x * width / 2));
  }
  return new THREE.Shape([...leftEdge, ...rightEdge.reverse()]);
}
var toVector3 = (point) => point.isVector3 ? point.clone() : vec3(point[0], point[1], point[2]);
function filletPath(points, radius = 0.02, segments = 4, closed = false) {
  let source = points.map(toVector3), out = [], count = source.length;
  for (let index = 0; index < count; index++) {
    let corner = source[index];
    if (!closed && (index === 0 || index === count - 1)) {
      out.push(corner.clone());
      continue;
    }
    let previous = source[(index - 1 + count) % count], next = source[(index + 1) % count], toPrevious = previous.clone().sub(corner), toNext = next.clone().sub(corner), lengthA = toPrevious.length(), lengthB = toNext.length();
    toPrevious.multiplyScalar(1 / lengthA), toNext.multiplyScalar(1 / lengthB);
    let angle = Math.acos(clamp(toPrevious.dot(toNext), -1, 1));
    if (angle > Math.PI - 0.02) {
      out.push(corner.clone());
      continue;
    }
    let trim = Math.min(radius / Math.tan(angle / 2), lengthA * 0.49, lengthB * 0.49), from = corner.clone().addScaledVector(toPrevious, trim), to = corner.clone().addScaledVector(toNext, trim);
    for (let step = 0; step <= segments; step++) {
      let ratio = step / segments, weightFrom = (1 - ratio) * (1 - ratio), weightCorner = 2 * ratio * (1 - ratio), weightTo = ratio * ratio;
      out.push(vec3(from.x * weightFrom + corner.x * weightCorner + to.x * weightTo, from.y * weightFrom + corner.y * weightCorner + to.y * weightTo, from.z * weightFrom + corner.z * weightCorner + to.z * weightTo));
    }
  }
  return out;
}
function splinePoints(points, segments = 16, closed = false) {
  let sampled = new THREE.CatmullRomCurve3(points.map(toVector3), closed, "centripetal").getPoints(segments);
  return closed && sampled.pop(), sampled;
}
function tubeGeometry(points, radius = 0.01, sides = 6, closed = false, caps = true) {
  let path = points.map(toVector3), count = path.length, positions = [], indices = [], tangents = [], normals = [], binormals = [];
  for (let index = 0; index < count; index++) {
    let previous = path[closed ? (index - 1 + count) % count : Math.max(0, index - 1)], next = path[closed ? (index + 1) % count : Math.min(count - 1, index + 1)];
    tangents.push(next.clone().sub(previous).normalize());
  }
  let seed = Math.abs(tangents[0].y) < 0.9 ? vec3(0, 1, 0) : vec3(1, 0, 0);
  normals.push(seed.addScaledVector(tangents[0], -seed.dot(tangents[0])).normalize());
  let quat = new THREE.Quaternion();
  for (let index = 1; index < count; index++) quat.setFromUnitVectors(tangents[index - 1], tangents[index]), normals.push(normals[index - 1].clone().applyQuaternion(quat).normalize());
  if (closed) {
    quat.setFromUnitVectors(tangents[count - 1], tangents[0]);
    let closing = normals[count - 1].clone().applyQuaternion(quat), binormal = new THREE.Vector3().crossVectors(tangents[0], normals[0]), twist = Math.atan2(closing.dot(binormal), closing.dot(normals[0]));
    for (let index = 1; index < count; index++) normals[index].applyAxisAngle(tangents[index], -twist * index / count);
  }
  for (let index = 0; index < count; index++) binormals.push(new THREE.Vector3().crossVectors(tangents[index], normals[index]));
  for (let index = 0; index < count; index++) {
    let r = typeof radius == "function" ? radius(index, index / (count - 1)) : radius;
    for (let side = 0; side < sides; side++) {
      let angle = side / sides * TAU, cos = Math.cos(angle) * r, sin = Math.sin(angle) * r;
      positions.push(path[index].x + normals[index].x * cos + binormals[index].x * sin, path[index].y + normals[index].y * cos + binormals[index].y * sin, path[index].z + normals[index].z * cos + binormals[index].z * sin);
    }
  }
  let spans = closed ? count : count - 1;
  for (let span = 0; span < spans; span++) for (let side = 0; side < sides; side++) {
    let a = span * sides + side, b = span * sides + (side + 1) % sides, c = (span + 1) % count * sides + side, rotation = (span + 1) % count * sides + (side + 1) % sides;
    indices.push(a, b, c, b, rotation, c);
  }
  if (!closed && caps) {
    let startCap = positions.length / 3;
    positions.push(path[0].x, path[0].y, path[0].z);
    let endCap = startCap + 1;
    positions.push(path[count - 1].x, path[count - 1].y, path[count - 1].z);
    for (let side = 0; side < sides; side++) indices.push(startCap, (side + 1) % sides, side), indices.push(endCap, (count - 1) * sides + side, (count - 1) * sides + (side + 1) % sides);
  }
  let geometry = new THREE.BufferGeometry();
  return geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3)), geometry.setIndex(indices), geometry.computeVertexNormals(), caps && !closed ? creaseByAngle(geometry, 60) : geometry;
}
var filletTube = (points, cornerRadius, tubeRadius = 0.03, sides = 8, closed = false, cornerSegments = 5) => tubeGeometry(filletPath(points, tubeRadius, cornerSegments, closed), cornerRadius, sides, closed);
function sweepProfile(profile, path, { closed: closed = true, up: up = UP_AXIS, profClosed: profileClosed = true, deg: creaseDegrees = 40, caps: caps = true } = {}) {
  let points = path.map(toVector3), pathCount = points.length, profileCount = profile.length, positions = [], indices = [], upAxis = up.clone().normalize(), inDir = new THREE.Vector3(), outDir = new THREE.Vector3(), inSide = new THREE.Vector3(), outSide = new THREE.Vector3(), miter = new THREE.Vector3();
  for (let index = 0; index < pathCount; index++) {
    let hasIn = closed || index > 0, hasOut = closed || index < pathCount - 1;
    hasIn && inDir.subVectors(points[index], points[(index - 1 + pathCount) % pathCount]).normalize(), hasOut && outDir.subVectors(points[(index + 1) % pathCount], points[index]).normalize(), hasIn || inDir.copy(outDir), hasOut || outDir.copy(inDir), inSide.crossVectors(inDir, upAxis).normalize(), outSide.crossVectors(outDir, upAxis).normalize(), miter.addVectors(inSide, outSide).normalize();
    let miterScale = 1 / Math.max(0.3, miter.dot(inSide));
    for (let [px, py] of profile) positions.push(points[index].x + miter.x * px * miterScale + upAxis.x * py, points[index].y + miter.y * px * miterScale + upAxis.y * py, points[index].z + miter.z * px * miterScale + upAxis.z * py);
  }
  let b = closed ? pathCount : pathCount - 1, v = profileClosed ? profileCount : profileCount - 1;
  for (let span = 0; span < b; span++) for (let edge = 0; edge < v; edge++) {
    let a = span * profileCount + edge, b = span * profileCount + (edge + 1) % profileCount, c = (span + 1) % pathCount * profileCount + edge, d = (span + 1) % pathCount * profileCount + (edge + 1) % profileCount;
    indices.push(a, b, c, b, d, c);
  }
  if (!closed && caps && profileClosed) {
    let triangles = THREE.ShapeUtils.triangulateShape(profile.map((triangle) => vec2(triangle[0], triangle[1])), []);
    for (let triangle of triangles) indices.push(triangle[0], triangle[1], triangle[2]), indices.push((pathCount - 1) * profileCount + triangle[2], (pathCount - 1) * profileCount + triangle[1], (pathCount - 1) * profileCount + triangle[0]);
  }
  let geometry = new THREE.BufferGeometry();
  return geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3)), geometry.setIndex(indices), geometry = geometry.toNonIndexed(), signedVolume(geometry) < 0 && flipGeometry(geometry), creaseByAngle(geometry, creaseDegrees);
}
function frameGeometry(width, height, profile, creaseDegrees = 40) {
  let path = [[-width / 2, -height / 2, 0], [width / 2, -height / 2, 0], [width / 2, height / 2, 0], [-width / 2, height / 2, 0]];
  return sweepProfile(profile.map(([x, y]) => [-x, y]), path, { closed: true, up: vec3(0, 0, 1), deg: creaseDegrees });
}
function roundedRectPath(width, depth, radius, level = 0, segments = 5, plane = "xz") {
  let halfW = width / 2 - radius, halfD = depth / 2 - radius, points = [];
  for (let corner = 0; corner < 4; corner++) {
    let cx = corner === 0 || corner === 3 ? halfW : -halfW, cy = corner < 2 ? halfD : -halfD;
    for (let step = 0; step <= segments; step++) {
      let angle = (corner + step / segments) * Math.PI / 2, px = cx + Math.cos(angle) * radius, py = cy + Math.sin(angle) * radius;
      points.push(plane === "xz" ? vec3(px, level, py) : plane === "xy" ? vec3(px, py, level) : vec3(level, py, px));
    }
  }
  return points;
}
var circlePoints = (radius, y = 0, count = 24) => Array.from({ length: count }, (_, index) => vec3(Math.sin(index / count * TAU) * radius, y, Math.cos(index / count * TAU) * radius));
function signedVolume(geometry) {
  let positions = geometry.attributes.position.array, volume = 0;
  for (let offset = 0; offset < positions.length; offset += 9) volume += positions[offset] * (positions[offset + 4] * positions[offset + 8] - positions[offset + 5] * positions[offset + 7]) - positions[offset + 1] * (positions[offset + 3] * positions[offset + 8] - positions[offset + 5] * positions[offset + 6]) + positions[offset + 2] * (positions[offset + 3] * positions[offset + 7] - positions[offset + 4] * positions[offset + 6]);
  return volume / 6;
}
function flipGeometry(geometry) {
  for (let name of ["position", "normal", "uv"]) {
    let attribute = geometry.attributes[name];
    if (!attribute) continue;
    let itemSize = attribute.itemSize, array = attribute.array;
    for (let offset = 0; offset < array.length; offset += itemSize * 3) for (let axis = 0; axis < itemSize; axis++) {
      let temp = array[offset + itemSize + axis];
      array[offset + itemSize + axis] = array[offset + 2 * itemSize + axis], array[offset + 2 * itemSize + axis] = temp;
    }
  }
  return geometry;
}
function makeDoubleSided(geometry) {
  let front = geometry.index ? geometry : weldVertices(geometry), back = front.clone(), indices = back.index.array, normals = back.attributes.normal.array;
  for (let offset = 0; offset < indices.length; offset += 3) {
    let temp = indices[offset + 1];
    indices[offset + 1] = indices[offset + 2], indices[offset + 2] = temp;
  }
  for (let offset = 0; offset < normals.length; offset++) normals[offset] = -normals[offset];
  return mergeAll([front, back], false);
}
function softBoxGeometry(width, height, depth, options = {}) {
  let half = [width / 2, height / 2, depth / 2], radius = Math.min(options.r ?? 0.03, half[0] * 0.98, half[1] * 0.98, half[2] * 0.98), segments = typeof options.seg == "number" ? [options.seg, options.seg, options.seg] : options.seg || [6, 3, 6], arcSteps = Math.max(1, Math.round((options.arc || 2) / 2)), stops = [0, 1, 2].map((axis) => {
    let values = [], flat = half[axis] - radius, count = Math.max(1, segments[axis]);
    for (let step = arcSteps; step >= 1; step--) values.push(-(flat + radius * Math.tan(Math.PI / 4 * step / arcSteps)));
    for (let step = 0; step <= count; step++) values.push(-flat + 2 * flat * step / count);
    for (let step = 1; step <= arcSteps; step++) values.push(flat + radius * Math.tan(Math.PI / 4 * step / arcSteps));
    return values;
  }), cells = stops.map((values) => values.length - 1), geometry = new THREE.BoxGeometry(1, 1, 1, cells[0], cells[1], cells[2]);
  geometry.deleteAttribute("normal"), geometry.deleteAttribute("uv"), geometry = weldVertices(geometry, 1e-4);
  let crown = options.crown || 0, crowns = typeof crown == "number" ? [0, 0, crown, crown, 0, 0] : Array.isArray(crown) ? [crown[0], crown[0], crown[1], crown[1], crown[2], crown[2]] : [crown.px || 0, crown.nx || 0, crown.py || 0, crown.ny || 0, crown.pz || 0, crown.nz || 0], plateau = options.plateau || 2.4, lump = options.lump || 0, lumpScale = options.lumpScale || 7, noise = lump ? makeValueNoise(options.seed || 7) : null, positions = geometry.attributes.position, point = [0, 0, 0], core = [0, 0, 0], normal = [0, 0, 0], position = new THREE.Vector3(), direction = new THREE.Vector3(), relative = [0, 0, 0];
  for (let index = 0; index < positions.count; index++) {
    let unit = [positions.getX(index), positions.getY(index), positions.getZ(index)], length = 0;
    for (let axis = 0; axis < 3; axis++) point[axis] = stops[axis][Math.round((unit[axis] + 0.5) * cells[axis])], core[axis] = clamp(point[axis], -(half[axis] - radius), half[axis] - radius), length += (point[axis] - core[axis]) ** 2;
    length = Math.sqrt(length) || 1;
    for (let axis = 0; axis < 3; axis++) normal[axis] = (point[axis] - core[axis]) / length, point[axis] = core[axis] + normal[axis] * radius, relative[axis] = point[axis] / half[axis];
    for (let axis = 0; axis < 3; axis++) {
      let amount = normal[axis] >= 0 ? crowns[axis * 2] : crowns[axis * 2 + 1];
      if (!amount) continue;
      let axisB = (axis + 1) % 3, axisC = (axis + 2) % 3, weight = normal[axis] * normal[axis];
      point[axis] += Math.sign(normal[axis]) * amount * weight * (1 - Math.pow(Math.abs(relative[axisB]), plateau)) * (1 - Math.pow(Math.abs(relative[axisC]), plateau));
    }
    if (position.set(point[0], point[1], point[2]), direction.set(normal[0], normal[1], normal[2]), options.sculpt && options.sculpt(position, direction, relative), noise) {
      let bump = (noise.fbm(position.x * lumpScale + position.z * lumpScale * 0.63 + 11, position.y * lumpScale - position.z * lumpScale * 0.41 + 5, 3) - 0.5) * 2 * lump;
      position.addScaledVector(direction, bump);
    }
    positions.setXYZ(index, position.x, position.y, position.z);
  }
  return geometry.computeVertexNormals(), geometry;
}
function pipingGeometry(width, height, depth, radius, faces = "tb", tubeRadius = 45e-4, segments = 4, sides = 5, sink = 0.55) {
  let half = [width / 2, height / 2, depth / 2], diagonal = Math.SQRT1_2, tubes = [];
  radius = Math.min(radius, half[0] * 0.98, half[1] * 0.98, half[2] * 0.98);
  for (let face of faces) {
    let axis = "rltbfk".indexOf(face) >> 1, sign = "rltbfk".indexOf(face) % 2 ? -1 : 1, axisB = (axis + 1) % 3, axisC = (axis + 2) % 3, path = [];
    for (let corner = 0; corner < 4; corner++) {
      let centerB = (corner === 0 || corner === 3 ? 1 : -1) * (half[axisB] - radius), centerC = (corner < 2 ? 1 : -1) * (half[axisC] - radius);
      for (let step = 0; step <= segments; step++) {
        let angle = (corner + step / segments) * Math.PI / 2, point = [0, 0, 0], reach = radius + tubeRadius * sink;
        point[axis] = sign * (half[axis] - radius + reach * diagonal), point[axisB] = centerB + Math.cos(angle) * reach * diagonal, point[axisC] = centerC + Math.sin(angle) * reach * diagonal, path.push(vec3(point[0], point[1], point[2]));
      }
    }
    tubes.push(tubeGeometry(path, tubeRadius, sides, true));
  }
  return tubes.length > 1 ? mergeAll(tubes, false) : tubes[0];
}
var dentAt = (x, y, centers, radius) => {
  let depth = 0;
  for (let center of centers) {
    let distance = ((x - center[0]) ** 2 + (y - center[1]) ** 2) / (radius * radius);
    distance < 4 && (depth = Math.max(depth, Math.exp(-distance * 1.6)));
  }
  return depth;
}, pleatWave = (x, spacing, sharpness = 0.6) => Math.pow(Math.abs(Math.sin(Math.PI * x / spacing)), sharpness);
function pillowGeometry(width, height, depth, { seg: segments = 8, pinch: pinch = 0.05, plump: plump = 2.2, lump: lump = 4e-3, seed: seed = 3 } = {}) {
  let stride = segments + 1, positions = [], indices = [], noise = makeValueNoise(seed), backGrid = new Int32Array(stride * stride), addVertex = (column, row, side) => {
    let sx = Math.sin((column / segments * 2 - 1) * Math.PI / 2), sy = Math.sin((row / segments * 2 - 1) * Math.PI / 2), thickness = Math.pow(1 - Math.pow(Math.abs(sx), plump), 0.62) * Math.pow(1 - Math.pow(Math.abs(sy), plump), 0.62), bump = (noise.fbm(sx * 2.3 + 9 + side * 3, sy * 2.3 + 4, 3) - 0.5) * 2 * lump;
    return positions.push(sx * width / 2 * (1 - pinch * (1 - sy * sy)), sy * height / 2 * (1 - pinch * (1 - sx * sx)), side * (depth / 2 + bump) * thickness), positions.length / 3 - 1;
  }, frontGrid = [];
  for (let column = 0; column < stride; column++) for (let row = 0; row < stride; row++) frontGrid.push(addVertex(row, column, 1));
  for (let column = 0; column < stride; column++) for (let row = 0; row < stride; row++) backGrid[column * stride + row] = row === 0 || column === 0 || row === segments || column === segments ? frontGrid[column * stride + row] : addVertex(row, column, -1);
  for (let column = 0; column < segments; column++) for (let row = 0; row < segments; row++) {
    let a = column * stride + row, b = a + 1, c = a + stride, d = c + 1;
    indices.push(frontGrid[a], frontGrid[b], frontGrid[c], frontGrid[b], frontGrid[d], frontGrid[c]), indices.push(backGrid[a], backGrid[c], backGrid[b], backGrid[b], backGrid[c], backGrid[d]);
  }
  let geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3)), geometry.setIndex(indices), geometry.computeVertexNormals();
  let edge = [], edgePoint = (column, row) => {
    let offset = frontGrid[row * stride + column] * 3;
    return vec3(positions[offset], positions[offset + 1], positions[offset + 2]);
  };
  for (let column = 0; column < segments; column++) edge.push(edgePoint(column, 0));
  for (let column = 0; column < segments; column++) edge.push(edgePoint(segments, column));
  for (let column = segments; column > 0; column--) edge.push(edgePoint(column, segments));
  for (let column = segments; column > 0; column--) edge.push(edgePoint(0, column));
  return geometry.userData.edge = edge, geometry;
}
function projectUvs(geometry, grainAxis) {
  let positions = geometry.attributes.position.array, uvs = geometry.attributes.uv.array;
  for (let offset = 0, uvOffset = 0; offset < positions.length; offset += 9, uvOffset += 6) {
    let ux = positions[offset + 3] - positions[offset], uy = positions[offset + 4] - positions[offset + 1], uz = positions[offset + 5] - positions[offset + 2], vx = positions[offset + 6] - positions[offset], vy = positions[offset + 7] - positions[offset + 1], vz = positions[offset + 8] - positions[offset + 2], nx = Math.abs(uy * vz - uz * vy), ny = Math.abs(uz * vx - ux * vz), nz = Math.abs(ux * vy - uy * vx), axis = nx >= ny && nx >= nz ? 0 : ny >= nz ? 1 : 2;
    for (let corner = 0; corner < 3; corner++) {
      let px = positions[offset + corner * 3], py = positions[offset + corner * 3 + 1], pz = positions[offset + corner * 3 + 2], u, v;
      axis === 0 ? grainAxis === "y" ? (u = py, v = pz) : (u = pz, v = py) : axis === 1 ? grainAxis === "z" ? (u = pz, v = px) : (u = px, v = pz) : grainAxis === "y" ? (u = py, v = px) : (u = px, v = py), uvs[uvOffset + corner * 2] = u, uvs[uvOffset + corner * 2 + 1] = v;
    }
  }
}
function bakePart(part) {
  let geometry = normalizeGeometry(part.geo.clone());
  if (part.m && (geometry.applyMatrix4(part.m), part.m.determinant() < 0 && flipGeometry(geometry)), part.uv !== true && (projectUvs(geometry, typeof part.uv == "string" ? part.uv : null), Array.isArray(part.uv))) {
    let uvs = geometry.attributes.uv.array;
    for (let offset = 0; offset < uvs.length; offset += 2) uvs[offset] += part.uv[0], uvs[offset + 1] += part.uv[1];
  }
  return geometry;
}
function createPartList() {
  let parts = [], keeps = [], list = { parts: parts, keeps: keeps, cast: true, add(geometry, material, position, rotation, scale, uv) {
    return parts.push({ geo: geometry, mat: material, m: composeTransform(position, rotation, scale), uv: uv }), list;
  }, addM(geometry, material, position, rotation) {
    return parts.push({ geo: geometry, mat: material, m: position || new THREE.Matrix4(), uv: rotation }), list;
  }, rod(geometry, material, position, rotation, sides = 8, radiusTop = rotation, uv) {
    let from = vec3(material[0], material[1], material[2]), to = vec3(position[0], position[1], position[2]), direction = to.clone().sub(from), length = direction.length(), quat = new THREE.Quaternion().setFromUnitVectors(UP_AXIS, direction.normalize());
    return parts.push({ geo: cylinderGeometry(radiusTop, rotation, length, sides), mat: geometry, m: new THREE.Matrix4().compose(from.add(to).multiplyScalar(0.5), quat, vec3(1, 1, 1)), uv: uv }), list;
  }, keep(name, geometry, material, position, rotation, scale, options = {}) {
    return keeps.push({ name: name, geo: geometry, mat: material, m: options.m || composeTransform(position, rotation, scale), uv: options.uv, clone: options.clone !== false }), list;
  }, at(position, rotation, scale, build) {
    typeof rotation == "function" ? (build = rotation, rotation = null, scale = null) : typeof scale == "function" && (build = scale, scale = null);
    let matrix = position && position.isMatrix4 ? position : composeTransform(position, rotation, scale), partStart = parts.length, keepStart = keeps.length;
    build(list);
    for (let index = partStart; index < parts.length; index++) parts[index].m = matrix.clone().multiply(parts[index].m);
    for (let index = keepStart; index < keeps.length; index++) keeps[index].m = matrix.clone().multiply(keeps[index].m);
    return list;
  }, shift(x, y, z) {
    let matrix = new THREE.Matrix4().makeTranslation(x, y, z);
    for (let part of [...parts, ...keeps]) part.m = matrix.clone().multiply(part.m);
    return list;
  } };
  return list;
}
function mergePartList(list, info) {
  let mergeBy = (items, keyOf) => {
    let groups = /* @__PURE__ */ new Map();
    for (let part of items) {
      let key = keyOf(part);
      groups.has(key) || groups.set(key, { first: part, geos: [] }), groups.get(key).geos.push(bakePart(part));
    }
    return [...groups.values()].map(({ first: first, geos: geometries }) => {
      let merged = geometries.length > 1 ? mergeAll(geometries, false) : geometries[0];
      if (geometries.length > 1) for (let geometry of geometries) geometry.dispose();
      return merged.computeBoundingSphere(), merged.computeBoundingBox(), { geometry: merged, material: first.mat, name: first.name, clone: first.clone };
    });
  }, result = { meshes: mergeBy(list.parts, (part) => part.mat.uuid), keeps: mergeBy(list.keeps, (part) => part.name + "|" + part.mat.uuid), ud: info, cast: list.cast, tris: 0 };
  for (let part of [...result.meshes, ...result.keeps]) result.tris += part.geometry.attributes.position.count / 3;
  return result;
}
function instantiateProp(prop) {
  let group = new THREE.Group();
  group.name = prop.ud.kind;
  for (let part of prop.meshes) {
    let mesh = new THREE.Mesh(part.geometry, part.material);
    mesh.castShadow = prop.cast && !part.material.transparent, mesh.receiveShadow = true, group.add(mesh);
  }
  for (let part of prop.keeps) {
    let mesh = new THREE.Mesh(part.geometry, part.clone ? part.material.clone() : part.material);
    mesh.name = part.name, mesh.userData.keep = true, mesh.castShadow = false, mesh.receiveShadow = false, group.add(mesh);
  }
  let info = prop.ud;
  return group.userData = { ...info, size: [...info.size], tris: prop.tris, colliders: info.colliders.map((collider) => ({ min: [...collider.min], max: [...collider.max] })), light: info.light ? { ...info.light, pos: [...info.light.pos] } : void 0 }, group;
}
var makeCollider = (x0, y0, z0, x1, y1, z1) => ({ min: [x0, y0, z0], max: [x1, y1, z1] }), makePropInfo = (x0, y0, z0 = {}) => ({ kind: x0, size: y0, colliders: [], surf: "wood", dynamic: false, mass: 10, breakable: null, ...z0 });
function canvasTexture(canvas, { srgb: srgb = true, tile: tile = null, aniso: aniso = 8, repeatU: repeatU = false } = {}) {
  const texture = canvas && canvas.__isNodeCanvas
    ? new THREE.DataTexture(new Uint8Array(canvas.__data.buffer), canvas.width, canvas.height, THREE.RGBAFormat, THREE.UnsignedByteType)
    : new THREE.CanvasTexture(canvas);
  if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = aniso;
  texture.generateMipmaps = true;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  if (tile) {
    const tileU = Array.isArray(tile) ? tile[0] : tile;
    const tileV = Array.isArray(tile) ? tile[1] : tile;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(1 / tileU, 1 / tileV);
  }
  if (repeatU) texture.wrapS = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}
var atlasUv = (x, y, width, height, atlasW, atlasH) => [x / atlasW, 1 - (y + height) / atlasH, (x + width) / atlasW, 1 - y / atlasH];
function atlasPlane(width, height, rect = [0, 0, 1, 1], segmentsX = 1, segmentsY = 1) {
  let geometry = new THREE.PlaneGeometry(width, height, segmentsX, segmentsY), uvs = geometry.attributes.uv;
  for (let index = 0; index < uvs.count; index++) uvs.setXY(index, rect[0] + (rect[2] - rect[0]) * uvs.getX(index), rect[1] + (rect[3] - rect[1]) * uvs.getY(index));
  return geometry;
}
function heightCanvasToNormal(source, strength = 2, wrap = true) {
  let width = source.width, height = source.height, pixels = source.getContext("2d").getImageData(0, 0, width, height).data, canvas = makeCanvas(width, height), context = canvas.getContext("2d"), image = context.createImageData(width, height), out = image.data, sample = (x, y) => (wrap ? (x = (x + width) % width, y = (y + height) % height) : (x = clamp(x, 0, width - 1), y = clamp(y, 0, height - 1)), pixels[(y * width + x) * 4] / 255);
  for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
    let dx = (sample(column + 1, row) - sample(column - 1, row)) * strength, dy = (sample(column, row + 1) - sample(column, row - 1)) * strength, invLength = 1 / Math.hypot(dx, dy, 1), texel = (row * width + column) * 4;
    out[texel] = (-dx * invLength * 0.5 + 0.5) * 255, out[texel + 1] = (dy * invLength * 0.5 + 0.5) * 255, out[texel + 2] = (invLength * 0.5 + 0.5) * 255, out[texel + 3] = 255;
  }
  return context.putImageData(image, 0, 0), canvas;
}
function makeLeatherGrain(size = 1024) {
  let random = seededRng(91), canvas = makeCanvas(size, size), context = canvas.getContext("2d"), cells = 118, cellSize = size / cells;
  context.fillStyle = "#2a2a2a", context.fillRect(0, 0, size, size), context.globalCompositeOperation = "lighten";
  for (let row = 0; row < cells; row++) for (let column = 0; column < cells; column++) {
    let cx = (column + 0.5 + (random() - 0.5) * 0.95) * cellSize, cy = (row + 0.5 + (random() - 0.5) * 0.95) * cellSize, radius = cellSize * (0.62 + random() * 0.5), shade = 150 + random() * 100 | 0;
    for (let shiftX of cx < radius ? [0, size] : cx > size - radius ? [0, -size] : [0]) for (let shiftY of cy < radius ? [0, size] : cy > size - radius ? [0, -size] : [0]) {
      let gradient = context.createRadialGradient(cx + shiftX, cy + shiftY, radius * 0.15, cx + shiftX, cy + shiftY, radius);
      gradient.addColorStop(0, `rgb(${shade},${shade},${shade})`), gradient.addColorStop(0.55, `rgb(${shade * 0.86 | 0},${shade * 0.86 | 0},${shade * 0.86 | 0})`), gradient.addColorStop(1, "rgb(20,20,20)"), context.fillStyle = gradient, context.beginPath(), context.ellipse(cx + shiftX, cy + shiftY, radius, radius * (0.8 + random() * 0.3), random() * 3.14, 0, TAU), context.fill();
    }
  }
  context.globalCompositeOperation = "multiply";
  for (let crease = 0; crease < 46; crease++) {
    let startX = random() * size, startY = random() * size, angle = random() * TAU, length = 40 + random() * 150, width = 1.2 + random() * 2.2;
    for (let shiftX of [-size, 0, size]) for (let shiftY of [-size, 0, size]) {
      let px = startX + shiftX, py = startY + shiftY, heading = angle, wobble = seededRng(crease * 13 + 5);
      context.strokeStyle = `rgba(60,60,60,${0.35 + random() * 0.3})`, context.lineWidth = width, context.lineCap = "round", context.beginPath(), context.moveTo(px, py);
      for (let step = 0; step < length; step += 8) heading += (wobble() - 0.5) * 0.5, px += Math.cos(heading) * 8, py += Math.sin(heading) * 8, context.lineTo(px, py);
      context.stroke();
    }
  }
  context.globalCompositeOperation = "source-over";
  let rough = makeCanvas(size, size), roughContext = rough.getContext("2d");
  roughContext.drawImage(canvas, 0, 0), roughContext.globalCompositeOperation = "difference", roughContext.fillStyle = "#fff", roughContext.fillRect(0, 0, size, size), roughContext.globalCompositeOperation = "source-over", roughContext.fillStyle = "rgba(172,172,172,0.72)", roughContext.fillRect(0, 0, size, size);
  for (let blotch = 0; blotch < 60; blotch++) {
    let cx = random() * size, cy = random() * size, radius = 60 + random() * 160, gradient = roughContext.createRadialGradient(cx, cy, 0, cx, cy, radius), tone = random() < 0.5 ? 255 : 60;
    gradient.addColorStop(0, `rgba(${tone},${tone},${tone},0.07)`), gradient.addColorStop(1, `rgba(${tone},${tone},${tone},0)`), roughContext.fillStyle = gradient, roughContext.fillRect(cx - radius, cy - radius, 2 * radius, 2 * radius);
  }
  return { normalMap: canvasTexture(heightCanvasToNormal(canvas, 2.2), { srgb: false, tile: 0.3 }), roughnessMap: canvasTexture(rough, { srgb: false, tile: 0.3 }) };
}
function createPropContext(materials, props) {
  let geometryCache = /* @__PURE__ */ new Map(), materialCache = /* @__PURE__ */ new Map(), library = {}, libraryMaterial = (name, create) => {
    if (!materialCache.has(name)) {
      let material = create();
      material.name = material.name || "prop:" + name, material.isMeshStandardMaterial && webgpuPort("standard-material")?.(material, true), materialCache.set(name, material), library[name] = material;
    }
    return materialCache.get(name);
  };
  function define(name, keyOf, build) {
    props[name] = (options = {}) => {
      let key = name + "|" + (keyOf ? keyOf(options) : ""), prop = geometryCache.get(key);
      if (!prop) {
        let list = createPartList();
        prop = mergePartList(list, build(list, options)), geometryCache.set(key, prop);
      }
      return instantiateProp(prop);
    }, props[name].hero = true;
  }
  let materialOr = (name, fallback) => materials[name] || materials[fallback], grain = null;
  return { M: materials, P: props, L: library, _geoCache: geometryCache, _matCache: materialCache, def: define, lib: libraryMaterial, mt: materialOr, fine: (material) => {
    let name = typeof material == "string" ? material : material && material.name, base = materials[name];
    return materials.isLite || (base && base.ghUniforms) || (name !== "leatherTan" && name !== "leatherBlack") ? base || material : libraryMaterial(name + "Fine", () => {
      grain = grain || makeLeatherGrain();
      let copy = base.clone();
      return copy.normalMap = grain.normalMap, copy.roughnessMap = grain.roughnessMap, copy.normalScale = new THREE.Vector2(0.55, 0.55), copy.roughness = name === "leatherBlack" ? 0.94 : 1, copy.name = name + "Fine", copy;
    });
  } };
}
function defineSeating({ M: materials, def: define, lib: lib, mt: materialOr, fine: fine }) {
  let addCushion = (list, material, [width, height, depth], options, faces, position, rotation, sculpt) => {
    let geometry = softBoxGeometry(width, height, depth, options);
    if (sculpt && deformVertices(geometry, sculpt), list.add(geometry, material, position, rotation), faces) {
      let piping = pipingGeometry(width, height, depth, options.r ?? 0.03, faces, options.pr || 45e-4, (options.r ?? 0.03) > 0.05 ? 5 : 3, options.prs || 5);
      sculpt && deformVertices(piping, sculpt), list.add(piping, material, position, rotation);
    }
  }, addPillow = (list, material, size, thickness, position, rotation, seed) => {
    let geometry = pillowGeometry(size, size, thickness, { seg: 8, seed: seed, pinch: 0.075, lump: 0.01, plump: 2 });
    list.add(geometry, material, position, rotation), list.add(tubeGeometry(geometry.userData.edge, 4e-3, 5, true), material, position, rotation);
  }, addLeg = (list, x, z, height, radiusTop = 0.024, radiusBottom = 0.014) => list.add(creaseByAngle(latheGeometry([[0, 0], [radiusBottom * 0.8, 0], [radiusBottom + 15e-4, 2e-3], [radiusBottom + 15e-4, 0.012], [radiusBottom, 0.014], [radiusBottom + (radiusTop - radiusBottom) * 0.1, 0.02], [radiusTop, height - 0.022], [radiusTop + 3e-3, height - 0.02], [radiusTop + 3e-3, height - 0.012], [radiusTop, height - 0.01], [radiusTop + 0.012, height - 6e-3], [radiusTop + 0.014, height - 4e-3], [radiusTop + 0.014, height], [0, height]], 14), 38), materials.brass, [x, 0, z]);
  function buildSofa(list, { seats: seats, seatW: seatWidth, armW: armWidth, d: depth, mat: material, pillowMats: pillowMaterials }) {
    let width = seats * seatWidth + armWidth * 2, legHeight = 0.12, baseHeight = 0.2, seatY = legHeight + baseHeight, random = seededRng(seats * 7 + Math.round(depth * 100)), legX = width / 2 - 0.08, legZ = depth / 2 - 0.08;
    for (let sideX of [-1, 1]) for (let sideZ of [-1, 1]) addLeg(list, sideX * legX, sideZ * legZ, legHeight + 0.012);
    if (seats > 2) for (let sideX of [-1, 1]) addLeg(list, 0, sideX * legZ, legHeight + 0.012);
    list.add(roundedBox(width - 0.1, 0.028, depth - 0.11, 4e-3), materials.woodDark, [0, legHeight + 6e-3, 0], null, null, "x"), addCushion(list, material, [width - 0.02, baseHeight, depth - 0.03], { r: 0.03, seg: [8, 1, 3], arc: 2, crown: { pz: 4e-3 }, lump: 15e-4, seed: 3 }, "tb", [0, legHeight + baseHeight / 2, 0]), addCushion(list, material, [width - armWidth * 2 + 0.06, 0.52, 0.16], { r: 0.055, seg: [8, 4, 1], arc: 4, crown: { nz: 6e-3 }, lump: 2e-3, seed: 5 }, "k", [0, seatY + 0.24, -depth / 2 + 0.105], [-0.1, 0, 0]);
    for (let side of [-1, 1]) addCushion(list, material, [armWidth, 0.36, depth - 0.02], { r: 0.07, seg: [2, 3, 8], arc: 4, crown: [6e-3, 0.012, 4e-3], plateau: 3, lump: 2e-3, seed: 11 + side }, "fk", [side * (width / 2 - armWidth / 2), seatY + 0.16, 0], null, (point) => {
      let taper = clamp((point.y + 0.18) / 0.36, 0, 1);
      point.x *= 0.955 + 0.045 * taper;
    });
    for (let seat = 0; seat < seats; seat++) {
      let x = (seat - (seats - 1) / 2) * seatWidth, seed = 20 + seat * 3 + seats;
      addCushion(list, material, [seatWidth - 0.012, 0.15, depth - 0.3], { r: 0.045, seg: [7, 2, 7], arc: 4, crown: { py: 0.022, pz: 0.01, px: 3e-3, nx: 3e-3 }, plateau: 2.6, lump: 35e-4, lumpScale: 6, seed: seed, sculpt: (point, normal, relative) => {
        normal.y > 0.3 && (point.y -= 4e-3 * Math.max(0, 1 - (relative[0] * relative[0] + (relative[2] + 0.15) * (relative[2] + 0.15)) * 2.2) * random.range(0.5, 1));
      } }, "tb", [x, seatY + 0.06, 0.085], [0, random.range(-6e-3, 6e-3), 0]), addCushion(list, material, [seatWidth - 0.02, 0.44, 0.17], { r: 0.065, seg: [6, 5, 1], arc: 4, crown: { pz: 0.032, nz: 8e-3, py: 8e-3 }, plateau: 2.2, lump: 5e-3, lumpScale: 5, seed: seed + 40 }, "f", [x, seatY + 0.335, -depth / 2 + 0.26], [-0.2, 0, random.range(-0.012, 0.012)], (point) => {
        let normal = clamp(point.y / 0.44 + 0.5, 0, 1);
        point.z *= 1.06 - 0.16 * normal, point.z += 0.012 * Math.sin(normal * Math.PI);
      });
    }
    return pillowMaterials.forEach((fabric, index) => {
      let side = index % 2 ? 1 : -1, front = index < 2, x = seats > 1 ? side * (width / 2 - armWidth - (front ? 0.2 : 0.42)) : 0.02;
      addPillow(list, fine(fabric), front ? 0.43 : 0.35, front ? 0.15 : 0.13, [x, seatY + (front ? 0.34 : 0.3), -depth / 2 + (front ? 0.42 : 0.47)], [-0.32, side * -0.35, side * 0.12], 30 + index);
    }), width;
  }
  let ALT_FABRICS = { leatherTan: ["velvetTeal", "fabricCream"], leatherBlack: ["fabricCream", "velvetTeal"], velvetTeal: ["fabricCream", "leatherTan"], fabricCream: ["velvetTeal", "fabricCharcoal"], fabricCharcoal: ["fabricCream", "velvetTeal"] }, sofaFabric = (options) => ALT_FABRICS[options.mat] ? options.mat : "leatherTan";
  define("sofa", (options) => `${options.seats === 2 ? 2 : 3}${sofaFabric(options)}`, (list, options) => {
    let seats = options.seats === 2 ? 2 : 3, material = sofaFabric(options), depth = 0.94, pillows = ALT_FABRICS[material].map((name) => materials[name]), width = buildSofa(list, { seats: seats, seatW: 0.68, armW: 0.2, d: depth, mat: fine(material), pillowMats: seats === 3 ? [pillows[0], pillows[1], pillows[1]] : [pillows[0], pillows[1]] });
    return makePropInfo("sofa", [width, 0.88, depth], { surf: "fabric", mass: 55 + seats * 12, colliders: [makeCollider(-width / 2, 0, -depth / 2, width / 2, 0.47, depth / 2), makeCollider(-width / 2, 0.47, -depth / 2, width / 2, 0.86, -depth / 2 + 0.3)] });
  }), define("armchair", (list) => sofaFabric(list), (list, options) => {
    let material = sofaFabric(options), depth = 0.88, width = buildSofa(list, { seats: 1, seatW: 0.6, armW: 0.17, d: depth, mat: fine(material), pillowMats: [materials[ALT_FABRICS[material][0]]] });
    return makePropInfo("armchair", [width, 0.88, depth], { surf: "fabric", mass: 38, colliders: [makeCollider(-width / 2, 0, -depth / 2, width / 2, 0.47, depth / 2), makeCollider(-width / 2, 0.47, -depth / 2, width / 2, 0.86, -depth / 2 + 0.3)] });
  }), define("loungeChair", (options) => materialOr(options.mat, "velvetTeal") === materials[options.mat] ? options.mat : "velvetTeal", (list, options) => {
    let fabric = fine(materialOr(options.mat, "velvetTeal")), wood = materials.woodDark, profile = [[0.4, 0.375], [0.24, 0.392], [-0.06, 0.36], [-0.25, 0.375], [-0.36, 0.5], [-0.42, 0.7], [-0.47, 0.9]];
    list.add(creaseByAngle(deformVertices(extrudeSideways(ribbonShape(profile, 0.022, 30), 0.63, 5e-3, 1), (point) => {
      let taper = clamp((point.y - 0.48) / 0.42, 0, 1), flare = clamp((point.z - 0.2) / 0.2, 0, 1);
      point.x *= 1 - 0.16 * taper * taper - 0.05 * flare * flare;
    }), 55), wood, null, null, null, "z");
    for (let x of [-0.13, 0.13]) for (let [y, z] of [[0.6, -0.398], [0.8, -0.452]]) list.add(creaseByAngle(latheGeometry([[0, 0], [0.011, 0], [0.011, 3e-3], [6e-3, 7e-3], [0, 8e-3]], 10), 50), materials.brass, [x, y, z], [-Math.PI / 2 - 0.3, 0, 0]);
    let buttons = [[-0.13, 0.02], [0.13, 0.02]], tuft = (point, taper) => (flare, normal) => {
      if ((taper === "y" ? normal.y : normal.z) > 0.3) {
        let dent = dentAt(flare.x, taper === "y" ? flare.z : flare.y, point, 0.055);
        taper === "y" ? flare.y -= 0.013 * dent : flare.z -= 0.013 * dent;
      }
    };
    addCushion(list, fabric, [0.56, 0.075, 0.52], { r: 0.03, seg: [8, 1, 8], arc: 4, crown: { py: 0.014, pz: 6e-3 }, plateau: 2.6, lump: 3e-3, seed: 3, sculpt: tuft(buttons, "y") }, "tb", [0, 0.425, 0.1], [0.06, 0, 0]), list.at([0, 0.425, 0.1], [0.06, 0, 0], () => {
      for (let [x, z] of buttons) list.add(sphereGeometry(0.011, 8, 5), fabric, [x, 0.04, z], null, [1, 0.45, 1]);
    });
    let backButtons = [[-0.13, 0.05], [0.13, 0.05]];
    addCushion(list, fabric, [0.54, 0.44, 0.075], { r: 0.03, seg: [8, 6, 1], arc: 4, crown: { pz: 0.016, py: 4e-3 }, plateau: 2.4, lump: 3e-3, seed: 5, sculpt: tuft(backButtons, "z") }, "fk", [0, 0.66, -0.345], [-0.33, 0, 0], (point) => {
      point.x *= 1 - 0.1 * clamp(point.y / 0.44 + 0.5, 0, 1);
    }), list.at([0, 0.66, -0.345], [-0.33, 0, 0], () => {
      for (let [x, y] of backButtons) list.add(sphereGeometry(0.011, 8, 5), fabric, [x * 0.95, y, 0.0415], null, [1, 1, 0.45]);
    }), addCushion(list, fabric, [0.36, 0.11, 0.07], { r: 0.034, seg: [4, 1, 1], arc: 4, crown: { pz: 0.012 }, lump: 2e-3, seed: 8 }, "f", [0, 0.86, -0.415], [-0.26, 0, 0]);
    for (let side of [-1, 1]) {
      for (let [foot, rearFoot] of [[[0.24, 0.372, 0.24], [0.3, 0, 0.33]], [[0.24, 0.372, -0.2], [0.3, 0, -0.36]]]) {
        let from = vec3(side * foot[0], foot[1], foot[2]), to = vec3(side * rearFoot[0], rearFoot[1], rearFoot[2]), along = (ratio) => from.clone().lerp(to, ratio).toArray();
        list.rod(wood, along(0), along(0.9), 0.021, 10, 0.0138, "y"), list.rod(materials.brass, along(0.86), along(0.995), 0.0152, 10, 0.0128), list.rod(materials.brass, along(0.995), along(1), 0.013, 10, 0.011);
      }
      list.add(roundedBox(0.028, 0.04, 0.47, 8e-3), wood, [side * 0.243, 0.352, 0.02], null, null, "z"), list.rod(wood, [side * 0.268, 0.2, 0.285], [side * 0.268, 0.2, -0.28], 9e-3, 8, 9e-3, "z"), list.add(filletTube([[side * 0.262, 0.345, 0.3], [side * 0.345, 0.36, 0.305], [side * 0.345, 0.6, 0.31], [side * 0.345, 0.6, -0.19], [side * 0.338, 0.47, -0.36]], 0.0105, 0.045, 7), materials.brass), list.add(deformVertices(softBoxGeometry(0.062, 0.024, 0.36, { r: 0.011, seg: [1, 1, 5], arc: 2, crown: 2e-3 }), (taper) => {
        taper.x *= 1 - 0.3 * Math.pow(Math.abs(taper.z) / 0.18, 2.2);
      }), wood, [side * 0.345, 0.6185, 0.035], null, null, "z");
      for (let z of [-0.07, 0.14]) list.add(cylinderGeometry(4e-3, 4e-3, 0.012, 6), materials.brass, [side * 0.345, 0.607, z]);
    }
    return list.add(roundedBox(0.5, 0.036, 0.026, 8e-3), wood, [0, 0.352, 0.23], null, null, "x"), list.add(roundedBox(0.5, 0.036, 0.026, 8e-3), wood, [0, 0.352, -0.19], null, null, "x"), list.rod(materials.brass, [-0.268, 0.2, 0.02], [0.268, 0.2, 0.02], 7e-3, 8), makePropInfo("loungeChair", [0.72, 0.92, 0.9], { surf: "fabric", mass: 18, colliders: [makeCollider(-0.34, 0, -0.42, 0.34, 0.46, 0.4), makeCollider(-0.34, 0.46, -0.48, 0.34, 0.9, -0.24)] });
  }), define("diningChair", (options) => materialOr(options.mat, "velvetTeal") === materials[options.mat] ? options.mat : "velvetTeal", (list, options) => {
    let fabric = fine(materialOr(options.mat, "velvetTeal")), wood = materials.woodDark, bend = (point) => {
      point.z += 0.7 * point.x * point.x;
    };
    list.add(sweepProfile([[0, -0.024], [2e-3, -0.026], [0.02, -0.026], [0.022, -0.024], [0.022, 0.02], [0.02, 0.022], [2e-3, 0.022], [0, 0.02]].map(([inset, height]) => [inset - 0.011, height]), roundedRectPath(0.425, 0.415, 0.03, 0.405, 3), { deg: 50 }), wood, null, null, null, "x"), addCushion(list, fabric, [0.45, 0.075, 0.44], { r: 0.03, seg: [4, 1, 4], arc: 4, crown: { py: 0.014, pz: 4e-3 }, plateau: 2.5, lump: 25e-4, seed: 4 }, "t", [0, 0.46, 5e-3]);
    for (let side of [-1, 1]) {
      let from = vec3(side * 0.19, 0.4, 0.185), to = vec3(side * 0.2, 0, 0.2), along = (ratio) => from.clone().lerp(to, ratio).toArray();
      list.rod(wood, along(0), along(0.9), 0.0205, 10, 0.0135, "y"), list.rod(materials.brass, along(0.87), along(1), 0.0148, 10, 0.012);
      let backLeg = splinePoints([[side * 0.2, 0, -0.238], [side * 0.198, 0.2, -0.222], [side * 0.19, 0.41, -0.2], [side * 0.188, 0.66, -0.243], [side * 0.185, 0.905, -0.3]], 14);
      list.add(tubeGeometry(backLeg, (index, ratio) => 0.0128 + 82e-4 * Math.sin(Math.PI * Math.pow(ratio, 0.75)), 8), wood, null, null, null, "y"), list.rod(materials.brass, [side * 0.2, 0, -0.2385], [side * 0.1994, 0.05, -0.2345], 0.0125, 10, 0.0152), list.rod(wood, [side * 0.1965, 0.16, 0.19], [side * 0.1985, 0.16, -0.224], 85e-4, 6, 85e-4, "z");
    }
    list.rod(wood, [-0.197, 0.16, -0.02], [0.197, 0.16, -0.02], 85e-4, 6, 85e-4, "x");
    let backPad = softBoxGeometry(0.4, 0.36, 0.05, { r: 0.02, seg: [6, 3, 1], arc: 2, crown: { pz: 0.012, nz: 5e-3 }, lump: 2e-3, seed: 6 });
    return list.add(deformVertices(backPad, bend), fabric, [0, 0.69, -0.262], [-0.2, 0, 0]), list.add(deformVertices(pipingGeometry(0.4, 0.36, 0.05, 0.02, "fk", 4e-3, 3, 4), bend), fabric, [0, 0.69, -0.262], [-0.2, 0, 0]), list.add(deformVertices(softBoxGeometry(0.42, 0.036, 0.032, { r: 0.012, seg: [6, 1, 1], arc: 2 }), bend), wood, [0, 0.895, -0.31], [-0.2, 0, 0], null, "x"), list.add(deformVertices(softBoxGeometry(0.37, 0.03, 0.022, { r: 8e-3, seg: [6, 1, 1], arc: 2 }), bend), wood, [0, 0.49, -0.223], [-0.2, 0, 0], null, "x"), makePropInfo("diningChair", [0.48, 0.92, 0.56], { surf: "wood", dynamic: true, mass: 6 });
  }), define("barStool", (options) => options.mat === "leatherBlack" ? "b" : "t", (list, options) => {
    let leather = fine(options.mat === "leatherBlack" ? "leatherBlack" : "leatherTan"), brass = materials.brass;
    list.add(creaseByAngle(latheGeometry([[0, 0], [0.196, 0], [0.206, 4e-3], [0.208, 0.01], [0.203, 0.016], [0.19, 0.019], [0.12, 0.026], [0.07, 0.036], [0.042, 0.052], [0.034, 0.07], [0.034, 0.078], [0.03, 0.08], [0.03, 0.34], [0.034, 0.342], [0.034, 0.36], [0.03, 0.363], [0.0225, 0.366], [0.0225, 0.7], [0.03, 0.704], [0.05, 0.71], [0, 0.71]], 24), 36), brass), list.add(torusGeometry(0.155, 0.0105, 6, 26), brass, [0, 0.3, 0], [Math.PI / 2, 0, 0]), list.add(creaseByAngle(latheGeometry([[0.03, 0.276], [0.04, 0.28], [0.042, 0.3], [0.04, 0.32], [0.03, 0.324]], 14), 40), brass);
    for (let spoke = 0; spoke < 3; spoke++) {
      let angle = spoke / 3 * TAU + 0.5;
      list.rod(brass, [Math.sin(angle) * 0.036, 0.3, Math.cos(angle) * 0.036], [Math.sin(angle) * 0.152, 0.3, Math.cos(angle) * 0.152], 95e-4, 7, 7e-3);
    }
    list.add(creaseByAngle(latheGeometry([[0, 0.708], [0.09, 0.708], [0.092, 0.71], [0.092, 0.716], [0.15, 0.72], [0.166, 0.727], [0.166, 0.733], [0.15, 0.737], [0, 0.737]], 24), 36), brass), list.add(latheGeometry([[0, 0.735], [0.15, 0.735], [0.182, 0.74], [0.194, 0.752], [0.197, 0.772], [0.193, 0.79], [0.181, 0.803], [0.15, 0.811], [0.09, 0.815], [0.04, 0.8145], [0.018, 0.811], [6e-3, 0.806], [0, 0.805]], 26), leather), list.add(tubeGeometry(circlePoints(0.186, 0.8015, 26), 42e-4, 4, true), leather), list.add(tubeGeometry(circlePoints(0.187, 0.7445, 26), 42e-4, 4, true), leather), list.add(sphereGeometry(0.011, 8, 5), leather, [0, 0.809, 0], null, [1, 0.5, 1]), list.add(filletTube([[-0.105, 0.722, -0.125], [-0.126, 0.975, -0.218], [0.126, 0.975, -0.218], [0.105, 0.722, -0.125]], 8e-3, 0.035, 7), brass);
    let bend = (point) => {
      point.z += 1.2 * point.x * point.x;
    };
    return list.add(deformVertices(softBoxGeometry(0.34, 0.13, 0.042, { r: 0.02, seg: [6, 2, 1], arc: 2, crown: { pz: 0.01, nz: 3e-3 }, lump: 2e-3, seed: 9 }), bend), leather, [0, 0.97, -0.21], [-0.12, 0, 0]), list.add(deformVertices(pipingGeometry(0.34, 0.13, 0.042, 0.02, "fk", 38e-4, 3, 4), bend), leather, [0, 0.97, -0.21], [-0.12, 0, 0]), makePropInfo("barStool", [0.44, 1.04, 0.44], { surf: "metal", dynamic: true, mass: 9 });
  }), define("officeChair", null, (list) => {
    let leather = fine("leatherBlack"), chrome = materials.chrome, plastic = materials.plasticBlack, metal = materials.blackMetal;
    for (let spoke = 0; spoke < 5; spoke++) {
      let angle = spoke / 5 * TAU;
      list.at([0, 0, 0], [0, angle, 0], () => {
        list.add(deformVertices(softBoxGeometry(0.03, 0.03, 0.27, { r: 0.012, seg: [1, 1, 4], arc: 2 }), (point) => {
          let ratio = point.z / 0.27 + 0.5;
          point.x *= 1.25 - 0.55 * ratio, point.y = point.y * (1.2 - 0.5 * ratio) - 0.04 * ratio * ratio;
        }), chrome, [0, 0.112, 0.165]), list.add(cylinderGeometry(8e-3, 8e-3, 0.03, 8), chrome, [0, 0.07, 0.3]), list.add(creaseByAngle(latheGeometry([[0.014, 0.03], [0.03, 0.044], [0.027, 0.058], [0, 0.064]], 8), 40), plastic, [0, -4e-3, 0.3]);
        for (let side of [-1, 1]) list.add(creaseByAngle(latheGeometry([[0, 0], [0.025, 0], [0.0275, 3e-3], [0.0275, 0.011], [0, 0.013]], 10), 40), plastic, [side * 4e-3, 0.0275, 0.293], [0, 0, -side * Math.PI / 2]);
      });
    }
    list.add(creaseByAngle(latheGeometry([[0, 0.085], [0.04, 0.085], [0.046, 0.09], [0.046, 0.128], [0.036, 0.14], [0.03, 0.142], [0.03, 0.2], [0.026, 0.202], [0.026, 0.27], [0.022, 0.272], [0.022, 0.33], [0, 0.33]], 14), 40), plastic), list.add(cylinderGeometry(0.0165, 0.0165, 0.1, 12), chrome, [0, 0.375, 0]), list.add(roundedBox(0.2, 0.05, 0.26, 0.012), metal, [0, 0.428, -0.01]), list.add(roundedBox(0.3, 0.014, 0.3, 5e-3), metal, [0, 0.449, 0]), list.rod(metal, [0.09, 0.425, 0.05], [0.22, 0.42, 0.07], 5e-3, 6), list.add(roundedBox(0.05, 8e-3, 0.022, 3e-3), plastic, [0.235, 0.42, 0.072], [0, 0.15, 0]), list.add(creaseByAngle(latheGeometry([[0, 0], [0.022, 0], [0.024, 4e-3], [0.024, 0.02], [0.02, 0.024], [0, 0.024]], 12), 40), plastic, [0, 0.4, 0.13], [Math.PI / 2, 0, 0]), addCushion(list, leather, [0.5, 0.09, 0.48], { r: 0.04, seg: [5, 1, 5], arc: 4, crown: { py: 0.016, pz: 0.01 }, plateau: 2.6, lump: 3e-3, seed: 12, prs: 4 }, "tb", [0, 0.495, 0.01]);
    let bend = (point) => {
      point.z += 0.5 * point.x * point.x;
    }, back = softBoxGeometry(0.47, 0.64, 0.07, { r: 0.034, seg: [6, 10, 1], arc: 4, crown: { pz: 0.012 }, lump: 2e-3, seed: 13, sculpt: (point, normal) => {
      normal.z > 0.3 && (point.z -= 0.016 * (1 - pleatWave(point.y + 0.286, 0.1144, 0.4)));
    } });
    list.add(deformVertices(back, bend), leather, [0, 0.9, -0.255], [-0.12, 0, 0]), list.add(deformVertices(pipingGeometry(0.47, 0.64, 0.07, 0.034, "fk", 42e-4, 3, 4), bend), leather, [0, 0.9, -0.255], [-0.12, 0, 0]), list.add(filletTube([[0, 0.44, -0.08], [0, 0.44, -0.25], [0, 0.6, -0.283], [0, 0.98, -0.316]], 0.013, 0.06, 6), metal, null, null, [1.9, 1, 1]);
    for (let y of [0.74, 0.92]) list.add(roundedBox(0.16, 0.03, 0.012, 4e-3), metal, [0, y, -0.2795 - (y - 0.6) * 0.087], [-0.087, 0, 0]);
    for (let side of [-1, 1]) list.add(filletTube([[side * 0.15, 0.452, 0.09], [side * 0.29, 0.46, 0.12], [side * 0.29, 0.69, 0.135], [side * 0.29, 0.69, -0.17], [side * 0.225, 0.63, -0.232]], 0.011, 0.045, 6), chrome), list.add(softBoxGeometry(0.056, 0.03, 0.27, { r: 0.012, seg: [1, 1, 4], arc: 2, crown: 3e-3 }), leather, [side * 0.29, 0.706, -5e-3]);
    return makePropInfo("officeChair", [0.64, 1.22, 0.64], { surf: "fabric", dynamic: true, mass: 12 });
  });
}
function dropSlivers(geometry) {
  let flat = geometry.index ? geometry.toNonIndexed() : geometry, positions = flat.attributes.position.array, uvs = flat.attributes.uv ? flat.attributes.uv.array : null, outPositions = [], outUvs = [];
  for (let offset = 0, uvOffset = 0; offset < positions.length; offset += 9, uvOffset += 6) {
    let ax = positions[offset + 3] - positions[offset], ay = positions[offset + 4] - positions[offset + 1], az = positions[offset + 5] - positions[offset + 2], bx = positions[offset + 6] - positions[offset], by = positions[offset + 7] - positions[offset + 1], bz = positions[offset + 8] - positions[offset + 2], nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
    if (!(nx * nx + ny * ny + nz * nz < 1e-18)) {
      for (let index = 0; index < 9; index++) outPositions.push(positions[offset + index]);
      if (uvs) for (let index = 0; index < 6; index++) outUvs.push(uvs[uvOffset + index]);
    }
  }
  let result = new THREE.BufferGeometry();
  return result.setAttribute("position", new THREE.Float32BufferAttribute(outPositions, 3)), uvs && result.setAttribute("uv", new THREE.Float32BufferAttribute(outUvs, 2)), result;
}
var lathePart = (profile, segments = 24, creaseDegrees = 40) => creaseByAngle(dropSlivers(latheGeometry(profile, segments)), creaseDegrees);
function planarUvs(geometry, scale = 1, offsetX = 0, offsetZ = 0) {
  let positions = geometry.attributes.position, uvs = new Float32Array(positions.count * 2);
  for (let index = 0; index < positions.count; index++) uvs[index * 2] = offsetX + positions.getX(index) * scale, uvs[index * 2 + 1] = offsetZ + positions.getZ(index) * scale;
  return geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2)), geometry;
}
var chamferedOutline = (width, depth, chamfer) => chamfer > 0 ? [[-width / 2 + chamfer, -depth / 2], [width / 2 - chamfer, -depth / 2], [width / 2, -depth / 2 + chamfer], [width / 2, depth / 2 - chamfer], [width / 2 - chamfer, depth / 2], [-width / 2 + chamfer, depth / 2], [-width / 2, depth / 2 - chamfer], [-width / 2, -depth / 2 + chamfer]] : [[-width / 2, -depth / 2], [width / 2, -depth / 2], [width / 2, depth / 2], [-width / 2, depth / 2]], AXIS_Z = new THREE.Vector3(0, 0, 1), X_AXIS = new THREE.Vector3(1, 0, 0), chamferedBar = (from, to, profileWidth, profileHeight, chamfer = 2e-3, up = UP_AXIS, caps = true) => sweepProfile(chamferedOutline(profileWidth, profileHeight, chamfer), [from, to], { closed: false, up: up, caps: caps });
function strutGeometry(from, to, radius, sides = 6, radiusTop = radius) {
  let start = vec3(from[0], from[1], from[2]), end = vec3(to[0], to[1], to[2]), direction = end.clone().sub(start), length = direction.length(), matrix = new THREE.Matrix4().compose(start.add(end).multiplyScalar(0.5), new THREE.Quaternion().setFromUnitVectors(UP_AXIS, direction.normalize()), vec3(1, 1, 1));
  return cylinderGeometry(radiusTop, radius, length, sides, true).applyMatrix4(matrix);
}
function loftRings(rings, orient = "out", creaseDegrees = 40) {
  let sides = rings[0].length, positions = [], centroid = new THREE.Vector3();
  for (let ring of rings) for (let corner of ring) centroid.add(corner);
  centroid.multiplyScalar(1 / (sides * rings.length));
  let winding = 0;
  for (let ring = 0; ring < rings.length - 1; ring++) for (let corner = 0; corner < sides; corner++) {
    let a0 = rings[ring][corner], b0 = rings[ring][(corner + 1) % sides], c0 = rings[ring + 1][(corner + 1) % sides], d0 = rings[ring + 1][corner];
    positions.push(a0.x, a0.y, a0.z, b0.x, b0.y, b0.z, c0.x, c0.y, c0.z, a0.x, a0.y, a0.z, c0.x, c0.y, c0.z, d0.x, d0.y, d0.z);
    let acx = c0.x - a0.x, acy = c0.y - a0.y, acz = c0.z - a0.z, bdx = d0.x - b0.x, bdy = d0.y - b0.y, bdz = d0.z - b0.z, nx = acy * bdz - acz * bdy, ny = acz * bdx - acx * bdz, nz = acx * bdy - acy * bdx;
    winding += orient === "up" ? ny : orient === "down" ? -ny : nx * ((a0.x + c0.x) / 2 - centroid.x) + nz * ((a0.z + c0.z) / 2 - centroid.z);
  }
  let geometry = new THREE.BufferGeometry();
  return geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3)), winding < 0 && flipGeometry(geometry), creaseByAngle(dropSlivers(geometry), creaseDegrees);
}
function outlineCap(outline, holes = [], y = outline[0].y) {
  let to2d = (points) => points.map((point) => vec2(point.x, -point.z)), shape = new THREE.Shape(to2d(outline));
  for (let hole of holes) shape.holes.push(new THREE.Path(to2d(hole)));
  return new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2).translate(0, y, 0);
}
var offsetPoints = (points, dx, dz) => points.map((point) => vec3(point.x + dx, point.y, point.z + dz));
function defineTables({ M: materials, L: lib, def: define, lib: libraryMaterial, mt: materialOr, fine: fine, P: props }) {
  let makeBarPull = (length) => lathePart([[0, -length / 2], [34e-4, -length / 2], [46e-4, -length / 2 + 15e-4], [46e-4, -length * 0.09], [56e-4, -length * 0.075], [56e-4, length * 0.075], [46e-4, length * 0.09], [46e-4, length / 2 - 15e-4], [34e-4, length / 2], [0, length / 2]], 10), rosette = lathePart([[0, 0], [95e-4, 0], [0.0105, 12e-4], [0.0105, 22e-4], [6e-3, 42e-4], [42e-4, 7e-3], [42e-4, 0.019]], 12);
  function addPull(list, x, y, z, length = 0.11) {
    for (let end of [-1, 1]) list.add(rosette, materials.brass, [x + end * length * 0.34, y, z], [Math.PI / 2, 0, 0]);
    list.add(makeBarPull(length), materials.brass, [x, y, z + 0.019], [0, 0, Math.PI / 2]);
  }
  define("coffeeTable", (options) => options.variant ? 1 : 0, (list, options) => {
    if (options.variant) {
      let disc = lathePart([[0, 0.39], [0.4, 0.39], [0.484, 0.399], [0.496, 0.4045], [0.5, 0.41], [0.4988, 0.4152], [0.4945, 0.418], [0, 0.418]], 48, 30);
      list.add(planarUvs(disc, 1, 0.6 + 2.4, 0.6 + 1.2), materials.marbleFloor, null, null, null, true), list.add(lathePart([[0, 0.3805], [0.366, 0.3805], [0.372, 0.3825], [0.372, 0.3905], [0, 0.3905]], 40), materials.brass), list.add(torusGeometry(0.33, 0.011, 6, 40), materials.brass, [0, 0.011, 0], [Math.PI / 2, 0, 0]), list.add(torusGeometry(0.36, 95e-4, 6, 40), materials.brass, [0, 0.372, 0], [Math.PI / 2, 0, 0]);
      let count = 18, twist = 0.82;
      for (let strut = 0; strut < count; strut++) for (let lean of [-1, 1]) {
        let angle = strut / count * TAU, angle2 = angle + lean * twist;
        list.add(strutGeometry([Math.sin(angle) * 0.33, 0.011, Math.cos(angle) * 0.33], [Math.sin(angle2) * 0.36, 0.372, Math.cos(angle2) * 0.36], 45e-4, 6), materials.brass);
      }
      return makePropInfo("coffeeTable", [1, 0.42, 1], { surf: "stone", mass: 40, colliders: [makeCollider(-0.45, 0, -0.45, 0.45, 0.42, 0.45)] });
    }
    let width = 1.2, depth = 0.62, legSize = 0.024, legX = width / 2 - 0.035, legZ = depth / 2 - 0.035, topY = 0.394;
    list.add(extrudeFlat(roundedRectShape(width, depth, 8e-3), 0.022, 35e-4, 3, 2), materials.marbleDark, [0, 0.398, 0], null, null, [0.31, 0.17]), list.add(boxGeometry(width - 0.08, 4e-3, depth - 0.08), materials.blackMetal, [0, 0.396, 0]);
    let profile = [[-0.01, -0.015], [82e-4, -0.015], [82e-4, -0.0128]];
    for (let index = 0; index < 3; index++) {
      let offset = -83e-4 + index * 83e-4;
      profile.push([98e-4, offset - 31e-4], [0.0116, offset], [98e-4, offset + 31e-4]), index < 2 && profile.push([84e-4, offset + 415e-5]);
    }
    profile.push([82e-4, 0.0128], [82e-4, 0.015], [-0.01, 0.015]);
    for (let side of [-1, 1]) for (let sideZ of [-1, 1]) {
      let x = side * legX, z = sideZ * legZ;
      list.add(chamferedBar([x, 8e-3, z], [x, topY, z], legSize, legSize, 3e-3, AXIS_Z), materials.brass), list.add(lathePart([[0, 0], [85e-4, 0], [0.01, 15e-4], [0.01, 45e-4], [65e-4, 6e-3], [65e-4, 9e-3]], 8), materials.blackMetal, [x, 0, z]), list.add(torusGeometry(0.027, 42e-4, 5, 16), materials.brass, [x - side * (legSize / 2 + 0.027), topY - 0.03 - 0.027, z]), list.add(torusGeometry(0.027, 42e-4, 5, 16), materials.brass, [x, topY - 0.03 - 0.027, z - sideZ * (legSize / 2 + 0.027)], [0, Math.PI / 2, 0]);
    }
    let inset = legSize / 2 - 1e-3;
    for (let side of [-1, 1]) list.add(sweepProfile(profile, [[-side * (legX - inset), topY - 0.015, side * legZ], [side * (legX - inset), topY - 0.015, side * legZ]], { closed: false, caps: false }), materials.brass), list.add(chamferedBar([-(legX - inset), 0.138, side * legZ], [legX - inset, 0.138, side * legZ], 0.02, 0.022, 25e-4, UP_AXIS, false), materials.brass), list.add(boxGeometry(width - 0.1 + 0.012, 3e-3, 0.014), materials.brass, [0, 0.1295, side * (legZ - 0.014)]);
    for (let side of [-1, 1]) list.add(sweepProfile(profile, [[side * legX, topY - 0.015, side * (legZ - inset)], [side * legX, topY - 0.015, -side * (legZ - inset)]], { closed: false, caps: false }), materials.brass), list.add(chamferedBar([side * legX, 0.138, -(legZ - inset)], [side * legX, 0.138, legZ - inset], 0.02, 0.022, 25e-4, UP_AXIS, false), materials.brass), list.add(boxGeometry(0.014, 3e-3, depth - 0.1 - 0.02), materials.brass, [side * (legX - 0.014), 0.1295, 0]);
    return list.add(roundedBox(width - 0.1, 0.018, depth - 0.1, 4e-3), materials.woodDark, [0, 0.14, 0], null, null, "x"), makePropInfo("coffeeTable", [width, 0.42, depth], { surf: "stone", mass: 45, colliders: [makeCollider(-width / 2, 0, -depth / 2, width / 2, 0.42, depth / 2)] });
  }), define("sideTable", null, (list) => {
    list.add(lathePart([[0, 0], [0.144, 0], [0.15, 3e-3], [0.15, 9e-3], [0.146, 0.0125], [0.134, 0.0145], [0.07, 0.022], [0.034, 0.03], [0.026, 0.036], [0.026, 0.042], [0.0185, 0.046]], 28), materials.brass), list.add(lathePart([[0.0135, 0.044], [0.0135, 0.455], [0.0155, 0.459], [0.021, 0.466], [0.021, 0.472], [0.0155, 0.479], [0.0135, 0.483], [0.0135, 0.505]], 10), materials.brass), list.add(lathePart([[0.0135, 0.497], [0.026, 0.503], [0.085, 0.518], [0.196, 0.5275], [0.216, 0.529], [0.2225, 0.5305], [0.225, 0.534], [0.225, 0.556], [0.2238, 0.5584], [0.2188, 0.5584], [0.2182, 0.5574]], 28), materials.brass);
    let disc = lathePart([[0.19, 0.529], [0.2185, 0.531], [0.2185, 0.558], [0, 0.558]], 32);
    return list.add(planarUvs(disc, 1, 0.83, 0.41), materials.marbleDark, null, null, null, true), makePropInfo("sideTable", [0.45, 0.56, 0.45], { surf: "stone", dynamic: true, mass: 9 });
  });
  let flutedColumn = (bottomRadius, topRadius, bottomY, topY, flutes, flute) => {
    let ring = (radius, y) => {
      let points = [];
      for (let fluteIndex = 0; fluteIndex < flutes; fluteIndex++) for (let step = 0; step < 4; step++) {
        let angle = (fluteIndex + step / 4) / flutes * TAU, r = radius - flute * Math.sin(Math.PI * step / 4) * (step ? 1 : 0);
        points.push(vec3(Math.sin(angle) * r, y, Math.cos(angle) * r));
      }
      return points;
    };
    return loftRings([ring(bottomRadius, bottomY), ring(topRadius, topY)], "out", 34);
  }, plate = lathePart([[0.074, 0], [0.1212, 0.0146], [0.122, 0.0158], [0.1185, 0.0166], [0.089, 0.0124], [0.067, 6e-3], [0, 6e-3]], 28, 50), cup = lathePart([[0, 0], [0.031, 0], [0.0352, 2e-3], [0.0352, 45e-4], [0.0125, 0.017], [0.011, 0.038], [0.0155, 0.044], [0.011, 0.05], [0.031, 0.066], [0.034, 0.075], [0.034, 0.0985], [0.0326, 0.1], [0.0312, 0.0985], [0.0312, 0.069], [0.027, 0.064], [0, 0.064]], 10);
  define("diningTable", (list) => (list.r || 0.55).toFixed(2), (list, options) => {
    let radius = options.r || 0.55;
    list.add(lathePart([[0, 0], [0.266, 0], [0.28, 5e-3], [0.28, 0.014], [0.262, 0.0235], [0.2, 0.041], [0.118, 0.054], [0.078, 0.09], [0.078, 0.108], [0.052, 0.118]], 22), materials.brass), list.add(flutedColumn(0.054, 0.047, 0.116, 0.602, 12, 45e-4), materials.brass), list.add(lathePart([[0.046, 0.6], [0.06, 0.606], [0.06, 0.618], [0.05, 0.624], [0.1, 0.674], [0.214, 0.705], [0.22, 0.7165]], 22), materials.brass);
    let uvScale = Math.min(1, 0.56 / radius), variant = Math.round(radius * 100) % 4, top = lathePart([[0.2, 0.716], [radius - 0.075, 0.716], [radius - 6e-3, 0.7275], [radius - 52e-4, 0.752], [0, 0.752]], 48, 30);
    list.add(planarUvs(top, uvScale, 0.6 + variant * 1.2, 0.6 + variant % 2 * 2.4), materials.marbleFloor, null, null, null, true), list.add(lathePart([[radius - 7e-3, 0.7266], [radius, 0.7276], [radius, 0.7506], [radius - 12e-4, 0.7526], [radius - 56e-4, 0.7522]], 48), materials.brass);
    let count = radius < 0.5 ? 2 : 4;
    for (let index = 0; index < count; index++) {
      let angle = index / count * TAU + Math.PI / 4;
      list.add(plate, materials.ceramicWhite, [Math.sin(angle) * radius * 0.62, 0.752, Math.cos(angle) * radius * 0.62], [0, angle, 0]);
    }
    return list.add(cup, materials.brass, [0, 0.752, 0]), makePropInfo("diningTable", [radius * 2, 0.76, radius * 2], { surf: "stone", mass: 60, colliders: [makeCollider(-radius * 0.8, 0.68, -radius * 0.8, radius * 0.8, 0.76, radius * 0.8), makeCollider(-0.14, 0, -0.14, 0.14, 0.68, 0.14)] });
  });
  function ribbedRect(width, depth, radius, spacing, rib, y) {
    let points = [], halfW = width / 2 - radius, halfD = depth / 2 - radius, centerOf = (corner) => [corner === 0 || corner === 3 ? halfW : -halfW, corner < 2 ? halfD : -halfD];
    for (let corner = 0; corner < 4; corner++) {
      let [cx, cz] = centerOf(corner), [nextX, nextZ] = centerOf((corner + 1) % 4);
      for (let step = 0; step <= 3; step++) {
        let angle = (corner + step / 3) * Math.PI / 2;
        points.push(vec3(cx + Math.cos(angle) * radius, y, cz + Math.sin(angle) * radius));
      }
      let turn = (corner + 1) * Math.PI / 2, cos = Math.cos(turn), sin = Math.sin(turn), fromX = cx + cos * radius, fromZ = cz + sin * radius, toX = nextX + cos * radius, toZ = nextZ + sin * radius, count = Math.max(1, Math.round(Math.hypot(toX - fromX, toZ - fromZ) / spacing));
      for (let step = 0; step < count; step++) for (let quarter = step ? 0 : 1; quarter < 4; quarter++) {
        let ratio = (step + quarter / 4) / count, inset = rib * Math.sin(Math.PI * quarter / 4);
        points.push(vec3(fromX + (toX - fromX) * ratio - cos * inset, y, fromZ + (toZ - fromZ) * ratio - sin * inset));
      }
    }
    return points;
  }
  let underside = (outline, y) => creaseByAngle(flipGeometry(outlineCap(outline, [], y).toNonIndexed()));
  define("conferenceTable", null, (list) => {
    let leather = fine("leatherBlack"), ring = (inset, y) => roundedRectPath(3.2 - 2 * inset, 1.2 - 2 * inset, 0.42 - inset, y, 14);
    list.add(loftRings([ring(0.03, 0.756 - 0.026), ring(5e-3, 0.756 - 0.026), ring(0, 0.756 - 0.022), ring(0, 0.756 - 4e-3), ring(12e-4, 0.756 - 12e-4), ring(4e-3, 0.756), ring(0.075, 0.756)]), materials.woodDark, null, null, null, "x"), list.add(loftRings([ring(0.075, 0.756), ring(0.0795, 0.756)], "up"), materials.brass);
    let slot = roundedRectPath(2.3, 0.24, 0.1, 0.756, 6), slotInner = roundedRectPath(2.29, 0.23, 0.095, 0.756, 6);
    list.add(outlineCap(ring(0.0795, 0.756), [slot]), materials.woodDark, null, null, null, "x"), list.add(loftRings([slot, slotInner], "up"), materials.brass);
    let flap = (side, foot) => roundedRectPath(0.43 - 2 * side, 0.118 - 2 * side, Math.max(4e-3, 0.014 - side), foot, 3);
    list.add(outlineCap(slotInner, [flap(0, 0.756)]), leather), list.add(loftRings([flap(0, 0.756), flap(8e-4, 0.756 + 22e-4), flap(16e-4, 0.756 + 3e-3), flap(65e-4, 0.756 + 3e-3), flap(75e-4, 0.756 + 16e-4)]), materials.brass), list.add(boxGeometry(4e-3, 4e-3, 0.103), materials.brass, [0, 0.756 + 1e-3, 0]);
    for (let inset of [-1, 1]) list.add(extrudeFlat(roundedRectShape(0.2045, 0.1028, 6e-3), 4e-3, 8e-4, 2, 1), materials.blackMetal, [inset * 0.1048, 0.756 - 22e-4, 0]), list.add(lathePart([[62e-4, 4e-4], [0.0112, 0], [0.0126, 1e-3], [0.0126, 22e-4], [0.0108, 32e-4], [78e-4, 32e-4], [62e-4, 14e-4]], 12), materials.rubber, [inset * 0.1, 0.756 + 17e-4, 0]), list.add(boxGeometry(8e-3, 6e-4, 0.034), materials.rubber, [inset * 0.19, 0.756 + 19e-4, 0]);
    list.add(loftRings([ring(0.03, 0.756 - 0.031), ring(0.03, 0.756 - 0.026)]), materials.brass), list.add(loftRings([ring(0.03, 0.756 - 0.031), ring(0.022, 0.756 - 0.031), ring(0.022, 0.756 - 0.044), ring(0.11, 0.756 - 0.058)]), materials.woodDark, null, null, null, "x"), list.add(underside(ring(0.11, 0.756 - 0.058), 0.756 - 0.058), materials.woodDark, null, null, null, "x");
    for (let inset of [-1, 1]) list.at([inset * 0.95, 0, 0], () => {
      list.add(extrudeFlat(roundedRectShape(0.68, 0.56, 0.04), 0.03, 5e-3, 4, 2), materials.brass), list.add(loftRings([ribbedRect(0.62, 0.5, 0.035, 0.03, 6e-3, 0.03), ribbedRect(0.62, 0.5, 0.035, 0.03, 6e-3, 0.628)], "out", 42), materials.blackMetal);
      let y = (grow, footY) => roundedRectPath(0.62 + 2 * grow, 0.5 + 2 * grow, 0.035 + grow, footY, 3);
      list.add(loftRings([y(-8e-3, 0.626), y(3e-3, 0.628), y(4e-3, 0.632), y(4e-3, 0.646), y(3e-3, 0.65), y(-0.022, 0.652)]), materials.brass), list.add(loftRings([y(-0.022, 0.65), y(-0.022, 0.7)]), materials.blackMetal);
    });
    return list.add(roundedBox(1.32, 0.085, 0.18, 0.012), materials.blackMetal, [0, 0.6555, 0]), makePropInfo("conferenceTable", [3.2, 0.76, 1.2], { surf: "wood", mass: 180, colliders: [makeCollider(-1.6, 0.66, -0.6, 1.6, 0.76, 0.6), makeCollider(-1.26, 0, -0.25, -0.64, 0.66, 0.25), makeCollider(0.64, 0, -0.25, 1.26, 0.66, 0.25)] });
  }), define("desk", null, (list) => {
    let leather = fine("leatherBlack"), topRing = (inset, y) => roundedRectPath(1.5 - 2 * inset, 0.7 - 2 * inset, Math.max(4e-3, 0.016 - inset), y, 4), blotter = (inset) => offsetPoints(roundedRectPath(0.86 - 2 * inset, 0.46 - 2 * inset, Math.max(3e-3, 0.014 - inset), 0.76, 4), 0, 0.04);
    list.add(loftRings([topRing(0.03, 0.76 - 0.028), topRing(5e-3, 0.76 - 0.028), topRing(0, 0.76 - 0.023), topRing(0, 0.76 - 6e-3), topRing(2e-3, 0.76 - 15e-4), topRing(6e-3, 0.76)]), materials.woodDark, null, null, null, "x"), list.add(outlineCap(topRing(6e-3, 0.76), [blotter(0)]), materials.woodDark, null, null, null, "x"), list.add(loftRings([blotter(0), blotter(0.014)], "up"), leather), list.add(loftRings([blotter(0.014), blotter(0.0156)], "up"), materials.brass), list.add(outlineCap(blotter(0.0156)), leather), list.add(extrudeFlat(roundedRectShape(1.38, 0.6, 0.014), 0.108, 3e-3, 3, 1), materials.woodDark, [0, 0.624, 0], null, null, "x");
    let blotterRing = (grow, footY) => roundedRectPath(1.38 + 2 * grow, 0.6 + 2 * grow, 0.014 + grow, footY, 3);
    list.add(loftRings([blotterRing(0, 0.622), blotterRing(3e-3, 0.623), blotterRing(3e-3, 0.628), blotterRing(0, 0.629)]), materials.brass);
    let handleProfile = [[0, 0], [3e-3, 0], [3e-3, 12e-4], [15e-4, 2e-3], [0, 12e-4]], moulding = [[0, 0], [8e-3, 0], [8e-3, 2e-3], [4e-3, 35e-4], [0, 2e-3]];
    for (let side = -1; side <= 1; side++) list.add(extrudeUpright(roundedRectShape(0.43, 0.078, 3e-3), 0.01, 25e-4, 2, 2), materials.woodDark, [side * 0.455, 0.678, 0.3], null, null, "x"), list.add(frameGeometry(0.4, 0.05, handleProfile), materials.brass, [side * 0.455, 0.678, 0.31]), addPull(list, side * 0.455, 0.678, 0.31, 0.11);
    list.add(frameGeometry(1.26, 0.072, moulding), materials.woodDark, [0, 0.678, -0.3], [0, Math.PI, 0], null, "x");
    for (let side of [-1, 1]) list.add(frameGeometry(0.48, 0.072, moulding), materials.woodDark, [side * 0.69, 0.678, 0], [0, side * Math.PI / 2, 0], null, "z");
    let legLength = Math.hypot(0.043, 0.63, 0.043), legPost = lathePart([[0.0146, 0.06], [0.0262, legLength - 0.034], [0.0262, legLength]], 14), ferrule = lathePart([[0, -2e-3], [0.0118, -2e-3], [0.0135, 2e-3], [0.0145, 0.05], [0.0168, 0.052], [0.0168, 0.058], [0.0149, 0.0605]], 14), collar = lathePart([[0.0262, legLength - 0.036], [0.029, legLength - 0.034], [0.029, legLength - 0.026], [0.0262, legLength - 0.024]], 14);
    for (let side of [-1, 1]) for (let sideZ of [-1, 1]) {
      let matrix = frameMatrix(vec3(side * 0.703, 0, sideZ * 0.313), vec3(-side * 0.043, 0.63, -sideZ * 0.043), AXIS_Z);
      list.addM(legPost, materials.woodDark, matrix, "y"), list.addM(ferrule, materials.brass, matrix), list.addM(collar, materials.brass, matrix);
    }
    return makePropInfo("desk", [1.5, 0.76, 0.7], { surf: "wood", mass: 45, colliders: [makeCollider(-0.75, 0.62, -0.35, 0.75, 0.76, 0.35)] });
  });
  let peg = lathePart([[0, 0], [85e-4, 0], [0.011, 2e-3], [0.0115, 0.01], [0.0165, 0.098], [0.0165, 0.104], [0.023, 0.108], [0.025, 0.112], [0.025, 0.1215]], 12);
  define("nightstand", null, (list) => {
    for (let side of [-1, 1]) for (let sideZ of [-1, 1]) list.add(peg, materials.brass, [side * 0.2, 0, sideZ * 0.16]);
    list.add(extrudeFlat(roundedRectShape(0.5, 0.42, 0.012), 0.42, 4e-3, 3, 2), materials.woodDark, [0, 0.12, 0], null, null, "y");
    let plinth = (grow, y) => roundedRectPath(0.5 + 2 * grow, 0.42 + 2 * grow, 0.012 + grow, y, 3);
    list.add(loftRings([plinth(-4e-3, 0.5355), plinth(25e-4, 0.536), plinth(25e-4, 0.5405), plinth(-4e-3, 0.541)]), materials.brass), list.add(extrudeFlat(roundedRectShape(0.53, 0.45, 8e-3), 0.021, 3e-3, 3, 2), materials.marbleDark, [0, 0.541, 0], null, null, [0.2, 0.55]);
    for (let y of [0.2305, 0.4295]) list.add(extrudeUpright(roundedRectShape(0.466, 0.188, 4e-3), 0.012, 3e-3, 2, 2), materials.woodDark, [0, y, 0.21], null, null, "x"), addPull(list, 0, y + 0.03, 0.222, 0.13);
    return makePropInfo("nightstand", [0.53, 0.56, 0.45], { surf: "wood", mass: 16, colliders: [makeCollider(-0.26, 0, -0.22, 0.26, 0.56, 0.22)] });
  });
  let QUARTER_TURN = Math.PI / 2, ATLAS_SIZE_X = 1024, ATLAS_SIZE_Y = 1024, atlasRect = (x, y, width, height) => atlasUv(x, y, width, height, ATLAS_SIZE_X, ATLAS_SIZE_Y), TABLE_ATLAS = { keys: atlasRect(0, 0, 704, 272), pad: atlasRect(2, 282, 252, 156), pages: atlasRect(266, 282, 252, 60), ports: atlasRect(528, 562, 128, 30), cover0: atlasRect(0, 460, 256, 360), cover1: atlasRect(264, 560, 256, 360) }, spineRect = (x) => atlasRect(528, 280 + x * 44, 480, 40), tableAtlas = () => libraryMaterial("tablesAtlas", () => {
    let canvas = makeCanvas(ATLAS_SIZE_X, ATLAS_SIZE_Y), context = canvas.getContext("2d"), bumpCanvas = makeCanvas(ATLAS_SIZE_X, ATLAS_SIZE_Y), bumpContext = bumpCanvas.getContext("2d"), random = seededRng(808);
    bumpContext.fillStyle = "#808080", bumpContext.fillRect(0, 0, ATLAS_SIZE_X, ATLAS_SIZE_Y);
    let traceRoundRect = (context, x, y, width, height, radius) => {
      context.beginPath(), context.moveTo(x + radius, y), context.lineTo(x + width - radius, y), context.quadraticCurveTo(x + width, y, x + width, y + radius), context.lineTo(x + width, y + height - radius), context.quadraticCurveTo(x + width, y + height, x + width - radius, y + height), context.lineTo(x + radius, y + height), context.quadraticCurveTo(x, y + height, x, y + height - radius), context.lineTo(x, y + radius), context.quadraticCurveTo(x, y, x + radius, y), context.closePath();
    };
    context.fillStyle = "#17181a", context.fillRect(0, 0, 704, 272), bumpContext.fillStyle = "#5a5a5a", bumpContext.fillRect(0, 0, 704, 272);
    let KEY_ROWS = [[14, 0.62], [14, 1], [14, 1], [13, 1], [12, 1], [9, 1]], KEY_LABELS = ["", "`1234567890-=", "QWERTYUIOP[]\\", "ASDFGHJKL;'", "ZXCVBNM,./", ""], rowY = 8;
    KEY_ROWS.forEach(([count, scale], row) => {
      let rowHeight = 44 * scale, widths = Array.from({ length: count }, (item, index) => row === 5 ? index === 4 ? 5.2 : 1 : row > 0 && (index === 0 || index === count - 1) ? 1 + row * 0.28 : 1), total = widths.reduce((item, index) => item + index, 0), x = 8;
      widths.forEach((item, index) => {
        let keyWidth = (688 - (count - 1) * 5) * item / total;
        context.fillStyle = "#0b0b0c", traceRoundRect(context, x, rowY, keyWidth, rowHeight - 5, 4), context.fill(), context.strokeStyle = "rgba(255,255,255,0.08)", context.lineWidth = 1, context.stroke(), bumpContext.fillStyle = "#c8c8c8", traceRoundRect(bumpContext, x, rowY, keyWidth, rowHeight - 5, 5), bumpContext.fill(), bumpContext.fillStyle = "#b4b4b4", traceRoundRect(bumpContext, x + 4, rowY + 4, keyWidth - 8, rowHeight - 13, 4), bumpContext.fill();
        let label = KEY_LABELS[row][index - (row > 0 && row < 5 ? row === 1 ? 0 : 1 : 99)];
        context.fillStyle = "rgba(214,218,224,0.82)", context.font = `600 ${row === 0 ? 9 : 15}px "Segoe UI", Arial, sans-serif`, context.textAlign = "left", context.textBaseline = "top", label ? context.fillText(label, x + 6, rowY + 5) : (row !== 5 || index !== 4) && context.fillRect(x + 6, rowY + (rowHeight - 5) / 2 - 1, Math.min(14, keyWidth - 12), 2), x += keyWidth + 5;
      }), rowY += rowHeight;
    }), context.fillStyle = "#9a9da1", context.fillRect(0, 280, 256, 160), context.strokeStyle = "rgba(20,20,22,0.55)", context.lineWidth = 3, traceRoundRect(context, 3, 283, 250, 154, 10), context.stroke(), bumpContext.fillStyle = "#6c6c6c", traceRoundRect(bumpContext, 3, 283, 250, 154, 10), bumpContext.fill(), context.fillStyle = "#e9e1cc", context.fillRect(264, 280, 256, 64);
    for (let y = 280; y < 344; y += 2) context.fillStyle = `rgba(${90 + random() * 60 | 0},${80 + random() * 50 | 0},${60 + random() * 40 | 0},${0.1 + random() * 0.22})`, context.fillRect(264, y, 256, 1), bumpContext.fillStyle = random() < 0.5 ? "#8c8c8c" : "#747474", bumpContext.fillRect(264, y, 256, 1);
    context.fillStyle = "#b9bcc0", context.fillRect(528, 560, 128, 32), context.fillStyle = "#060607";
    for (let [x, width, height] of [[6, 26, 12], [40, 26, 12], [76, 14, 8], [100, 18, 18]]) traceRoundRect(context, 528 + x, 576 - height / 2, width, height, height > 14 ? 9 : 3), context.fill();
    let GOLD = "#d9b25a";
    ["DEEP SPACE ATLAS", "HALCYON \xB7 A HISTORY", "ATLAS OF HARBOURS", "NOCTURNES", "ON LIGHT & STONE", "ORBITAL MECHANICS"].forEach((title, index) => {
      let y = 280 + index * 44;
      context.fillStyle = GOLD, context.font = `${index % 2 ? "italic 600" : "700"} ${index % 2 ? 26 : 22}px ${index % 2 ? "Georgia, serif" : '"Segoe UI", Arial, sans-serif'}`, context.textAlign = "center", context.textBaseline = "middle", "letterSpacing" in context && (context.letterSpacing = index % 2 ? "1px" : "4px"), context.fillText(title, 768, y + 21), "letterSpacing" in context && (context.letterSpacing = "0px"), context.fillRect(536, y + 6, 28, 3), context.fillRect(536, y + 31, 28, 3), context.fillRect(972, y + 6, 28, 3), context.fillRect(972, y + 31, 28, 3);
    });
    for (let [x, y, title, subtitle, italic] of [[0, 460, "NOCTURNES", "collected photographs", 1], [264, 560, "ATLAS", "OF HARBOURS", 0]]) context.strokeStyle = GOLD, context.fillStyle = GOLD, context.lineWidth = 3, context.strokeRect(x + 14, y + 14, 228, 332), context.lineWidth = 1.5, context.strokeRect(x + 22, y + 22, 212, 316), context.textAlign = "center", context.textBaseline = "middle", context.font = italic ? "italic 600 34px Georgia, serif" : '700 40px "Segoe UI", Arial, sans-serif', context.fillText(title, x + 128, y + 130), context.font = italic ? '600 15px "Segoe UI", Arial, sans-serif' : '600 20px "Segoe UI", Arial, sans-serif', context.fillText(subtitle, x + 128, y + 172), context.beginPath(), context.moveTo(x + 128, y + 226), context.lineTo(x + 142, y + 244), context.lineTo(x + 128, y + 262), context.lineTo(x + 114, y + 244), context.closePath(), context.stroke(), context.fillRect(x + 60, y + 243, 44, 2), context.fillRect(x + 152, y + 243, 44, 2);
    return new THREE.MeshStandardMaterial({ map: canvasTexture(canvas), normalMap: canvasTexture(heightCanvasToNormal(bumpCanvas, 2.4, false), { srgb: false }), normalScale: new THREE.Vector2(0.9, 0.9), roughness: 0.5, metalness: 0, alphaTest: 0.5 });
  }), mapUvs = (geometry, rect) => {
    let uvs = geometry.attributes.uv;
    for (let index = 0; index < uvs.count; index++) uvs.setXY(index, rect[0] + (rect[2] - rect[0]) * uvs.getX(index), rect[1] + (rect[3] - rect[1]) * uvs.getY(index));
    return geometry;
  };
  define("tv", (list) => (list.w || 1.4).toFixed(2), (list, options) => {
    let width = options.w || 1.4, height = width * 0.5625, metal = materials.blackMetal, plastic = materials.plasticBlack;
    list.add(roundedBox(width * 0.3, height * 0.34, 6e-3, 2e-3), metal, [0, 0, 3e-3]);
    for (let side of [-1, 1]) {
      list.add(roundedBox(0.032, height * 0.46, 0.022, 4e-3), metal, [side * width * 0.11, 0, 0.015]);
      for (let sideY of [-1, 1]) list.add(cylinderGeometry(6e-3, 6e-3, 4e-3, 6), metal, [side * width * 0.11, sideY * height * 0.17, 0.027], [QUARTER_TURN, 0, 0]);
    }
    list.add(roundedBox(0.05, height * 0.3, 0.014, 4e-3), plastic, [0, -height * 0.3, 0.012]), list.add(roundedBox(width * 0.64, height * 0.62, 0.02, 7e-3), plastic, [0, -height * 0.05, 0.034]);
    for (let slat = 0; slat < 9; slat++) list.add(boxGeometry(width * 0.4, 4e-3, 3e-3), metal, [0, height * 0.262, 0.0265 + slat * 18e-4], null, null);
    return list.add(roundedBox(width, height, 0.014, 35e-4), plastic, [0, 0, 0.051]), list.add(frameGeometry(width, height, [[0, 0], [0, 4e-3], [18e-4, 45e-4], [58e-4, 36e-4], [58e-4, 0]], 35), metal, [0, 0, 0.058]), list.add(frameGeometry(width - 0.0116, height - 0.0116, [[0, 0], [0, 37e-4], [64e-4, 37e-4], [64e-4, 0]], 35), plastic, [0, 0, 0.058]), list.add(roundedBox(0.06, 32e-4, 12e-4, 5e-4), metal, [0, -height / 2 + 64e-4, 0.0622]), list.keep("screen", planeGeometry(width - 0.024, height - 0.024), materials.screenOn, [0, 0, 0.062], null, null, { clone: false, uv: true }), makePropInfo("tv", [width, height, 0.06], { surf: "glass", wall: true, mountY: 1.5, mass: 18, breakable: "glass", colliders: [makeCollider(-width / 2, -height / 2, 0, width / 2, height / 2, 0.06)] });
  }), define("painting", (options) => `${(options.variant | 0) % 4}_${options.w || 1.2}x${options.h || 0.9}${options.frame || ""}`, (list, options) => {
    let variant = (options.variant | 0) % 4, width = options.w || 1.2, height = options.h || 0.9, frameWidth = 0.05, matWidth = Math.min(width, height) * 0.07, frameMaterial = (options.frame ? options.frame === "brass" : variant % 2 === 0) ? materials.brass : materials.blackMetal;
    list.add(frameGeometry(width, height, [[0, 0], [0, 0.02], [3e-3, 0.027], [0.01, 0.0335], [0.016, 0.036], [0.022, 0.0345], [0.026, 0.03], [0.034, 0.027], [0.038, 0.0225], [0.043, 0.0235], [0.047, 0.022], [0.05, 0.018], [0.05, 0]], 32), frameMaterial);
    let boardWidth = width - frameWidth * 2 + 0.01, boardHeight = height - frameWidth * 2 + 0.01, openWidth = width - frameWidth * 2 - matWidth * 2, openHeight = height - frameWidth * 2 - matWidth * 2;
    list.add(boxGeometry(boardWidth, boardHeight, 6e-3), materials.paper, [0, 0, 0.011]);
    {
      let matShape = new THREE.Shape([vec2(-boardWidth / 2, -boardHeight / 2), vec2(boardWidth / 2, -boardHeight / 2), vec2(boardWidth / 2, boardHeight / 2), vec2(-boardWidth / 2, boardHeight / 2)]);
      matShape.holes.push(new THREE.Path([vec2(-openWidth / 2, -openHeight / 2), vec2(-openWidth / 2, openHeight / 2), vec2(openWidth / 2, openHeight / 2), vec2(openWidth / 2, -openHeight / 2)])), list.add(creaseByAngle(new THREE.ExtrudeGeometry(matShape, { depth: 1e-3, bevelEnabled: true, bevelThickness: 22e-4, bevelSize: 22e-4, bevelOffset: -22e-4, bevelSegments: 1 }), 30), materials.paper, [0, 0, 0.0166]);
    }
    return list.add(planeGeometry(openWidth + 8e-3, openHeight + 8e-3), materials["art" + (variant + 1)] || materials.paper, [0, 0, 0.0172], null, null, true), makePropInfo("painting", [width, height, 0.036], { surf: "wood", wall: true, mountY: 1.6, mass: 6 });
  });
  let rugCache = /* @__PURE__ */ new Map(), traceDiamond = (context, x, y, rx, ry) => {
    context.beginPath(), context.moveTo(x, y - ry), context.lineTo(x + rx, y), context.lineTo(x, y + ry), context.lineTo(x - rx, y), context.closePath();
  }, RUG_PAINTERS = [(context, width, height) => {
    let border = height * 0.06;
    context.fillStyle = "#6f2a1a", context.fillRect(0, 0, width, height), context.fillStyle = "#e3d3b4", context.fillRect(border * 0.6, border * 0.6, width - border * 1.2, height - border * 1.2), context.fillStyle = "#1d4447", context.fillRect(border * 0.9, border * 0.9, width - border * 1.8, height - border * 1.8), context.fillStyle = "#8b3a22", context.fillRect(border * 2.1, border * 2.1, width - border * 4.2, height - border * 4.2), context.fillStyle = "#d9b877";
    for (let x = border * 1.5; x < width - border; x += border * 0.9) traceDiamond(context, x, border * 1.5, border * 0.28, border * 0.42), context.fill(), traceDiamond(context, x, height - border * 1.5, border * 0.28, border * 0.42), context.fill();
    for (let x = border * 1.5; x < height - border; x += border * 0.9) traceDiamond(context, border * 1.5, x, border * 0.42, border * 0.28), context.fill(), traceDiamond(context, width - border * 1.5, x, border * 0.42, border * 0.28), context.fill();
    context.save(), context.beginPath(), context.rect(border * 2.1, border * 2.1, width - border * 4.2, height - border * 4.2), context.clip(), context.fillStyle = "rgba(227,211,180,0.5)";
    for (let x = 0, y = 0; y < height; y += border * 1.1, x++) for (let x2 = x % 2 * border * 0.8; x2 < width; x2 += border * 1.6) traceDiamond(context, x2, y, border * 0.16, border * 0.22), context.fill();
    ["#1d4447", "#e3d3b4", "#b5532c", "#1d4447", "#d9b877"].forEach((x, y) => {
      context.fillStyle = x, traceDiamond(context, width / 2, height / 2, width * (0.3 - y * 0.055), height * (0.36 - y * 0.066)), context.fill();
    });
    for (let [x, y] of [[border * 2.1, border * 2.1], [width - border * 2.1, border * 2.1], [border * 2.1, height - border * 2.1], [width - border * 2.1, height - border * 2.1]]) ["#1d4447", "#e3d3b4", "#b5532c"].forEach((x2, ring) => {
      context.fillStyle = x2, traceDiamond(context, x, y, width * (0.13 - ring * 0.035), height * (0.17 - ring * 0.045)), context.fill();
    });
    context.restore();
  }, (context, width, height) => {
    context.fillStyle = "#14373b", context.fillRect(0, 0, width, height);
    let scale = height / 7;
    context.lineWidth = Math.max(2, height / 180);
    for (let row = 0, y = height + scale; y > -scale; y -= scale * 0.5, row++) for (let x = row % 2 * scale - scale; x < width + scale; x += scale * 2) {
      context.fillStyle = row % 4 < 2 ? "#14373b" : "#183f44", context.beginPath(), context.arc(x, y, scale, Math.PI, 0), context.fill(), context.strokeStyle = "#c6a25a";
      for (let ratio of [1, 0.72, 0.44]) context.beginPath(), context.arc(x, y, scale * ratio, Math.PI, 0), context.stroke();
    }
    let border = height * 0.05;
    context.fillStyle = "#0e2629", context.fillRect(0, 0, width, border), context.fillRect(0, height - border, width, border), context.fillRect(0, 0, border, height), context.fillRect(width - border, 0, border, height), context.strokeStyle = "#c6a25a", context.lineWidth = Math.max(2, height / 150), context.strokeRect(border * 0.45, border * 0.45, width - border * 0.9, height - border * 0.9), context.strokeRect(border, border, width - border * 2, height - border * 2);
  }, (context, width, height) => {
    context.fillStyle = "#ded3bd", context.fillRect(0, 0, width, height), context.fillStyle = "#a4482a", context.beginPath(), context.arc(width * 0.2, height * 1.05, height * 0.8, 0, TAU), context.fill(), context.fillStyle = "#2c2b2a", context.beginPath(), context.moveTo(width * 0.52, 0), context.lineTo(width, 0), context.lineTo(width, height * 0.55), context.quadraticCurveTo(width * 0.72, height * 0.5, width * 0.52, 0), context.fill(), context.fillStyle = "#2a5759", context.beginPath(), context.arc(width * 0.7, height * 0.66, height * 0.2, 0, TAU), context.fill(), context.strokeStyle = "#c6a25a", context.lineWidth = Math.max(2, height / 120), context.beginPath(), context.arc(width * 0.2, height * 1.05, height * 0.9, 0, TAU), context.stroke(), context.beginPath(), context.moveTo(0, height * 0.22), context.bezierCurveTo(width * 0.3, height * 0.1, width * 0.6, height * 0.5, width, height * 0.82), context.stroke();
  }];
  function rugMaterial(variant, aspect) {
    let key = variant + ":" + aspect.toFixed(1);
    if (rugCache.has(key)) return rugCache.get(key);
    let height = 512, width = clamp(Math.round(height * aspect / 32) * 32, 512, 1024), fringe = Math.round(width * 0.02), body = width - 2 * fringe, art = makeCanvas(body, height), artContext = art.getContext("2d"), random = seededRng(31 + variant * 7), noise = makeValueNoise(40 + variant);
    RUG_PAINTERS[variant](artContext, body, height);
    for (let x = 0; x < body; x += 4) {
      let shade = (noise.fbm(x * 0.012, variant * 3.1, 3) - 0.5) * 0.3;
      artContext.fillStyle = shade > 0 ? `rgba(255,236,200,${shade})` : `rgba(20,10,0,${-shade})`, artContext.fillRect(x, 0, 4, height);
    }
    for (let y = 0; y < height; y += 3) artContext.fillStyle = `rgba(0,0,0,${0.03 + 0.05 * random()})`, artContext.fillRect(0, y, body, 1);
    for (let y = 0; y < 12e3; y++) artContext.fillStyle = random() < 0.5 ? "rgba(0,0,0,0.08)" : "rgba(255,240,215,0.07)", artContext.fillRect(random() * body, random() * height, 2, 2);
    artContext.strokeStyle = "rgba(30,18,10,0.55)", artContext.lineWidth = 5, artContext.strokeRect(2.5, 2.5, body - 5, height - 5);
    let map = makeCanvas(width, height), mapContext = map.getContext("2d"), bump = makeCanvas(width, height), bumpContext = bump.getContext("2d");
    mapContext.drawImage(art, fringe, 0), bumpContext.filter = "grayscale(1) contrast(0.6)", bumpContext.drawImage(art, fringe, 0), bumpContext.filter = "none";
    for (let y = 0; y < height; y += 3) bumpContext.fillStyle = "rgba(0,0,0,0.22)", bumpContext.fillRect(fringe, y, body, 1);
    for (let y = 0; y < 9e3; y++) bumpContext.fillStyle = random() < 0.5 ? "rgba(0,0,0,0.2)" : "rgba(255,255,255,0.2)", bumpContext.fillRect(fringe + random() * body, random() * height, 2, 2);
    for (let side of [-1, 1]) for (let y = 3; y < height - 2; y += 5) {
      let edgeX = side < 0 ? fringe : width - fringe, length = fringe * (0.72 + random() * 0.28), slant = (random() - 0.5) * 5;
      for (let target of [mapContext, bumpContext]) target.strokeStyle = target === mapContext ? `rgb(${214 + random() * 26 | 0},${200 + random() * 22 | 0},${168 + random() * 22 | 0})` : "#d0d0d0", target.lineWidth = 2.2, target.beginPath(), target.moveTo(edgeX, y), target.lineTo(edgeX + side * length, y + slant), target.stroke();
    }
    let material = new THREE.MeshStandardMaterial({ map: canvasTexture(map), normalMap: canvasTexture(heightCanvasToNormal(bump, 1.6, false), { srgb: false }), roughness: 1, metalness: 0, alphaTest: 0.5 });
    return material.name = "rug" + key, material.userData.fringe = fringe / width, rugCache.set(key, material), material;
  }
  define("rug", (options) => `${options.w || 3}x${options.d || 2}v${(options.variant | 0) % 3}`, (list, options) => {
    let width = options.w || 3, depth = options.d || 2, variant = (options.variant | 0) % 3, turned = depth > width, long = Math.max(width, depth), short = Math.min(width, depth), material = rugMaterial(variant, long / short), fringe = material.userData.fringe, fringeWidth = long * fringe, bodyWidth = long - 2 * fringeWidth;
    list.cast = false;
    let body = extrudeFlat(roundedRectShape(bodyWidth, short, 0.012), 0.012, 4e-3, 3), positions = body.attributes.position, uvs = new Float32Array(positions.count * 2);
    for (let index = 0; index < positions.count; index++) uvs[index * 2] = fringe + (positions.getX(index) / bodyWidth + 0.5) * (1 - 2 * fringe), uvs[index * 2 + 1] = 0.5 - positions.getZ(index) / short;
    body.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    let fringeGeometry = new THREE.BufferGeometry(), fringePositions = [], fringeUvs = [];
    for (let index of [-1, 1]) {
      let inner = index * bodyWidth / 2, outer = index * long / 2, innerU = index < 0 ? fringe : 1 - fringe, outerU = index < 0 ? 0 : 1, innerNear = [inner, 0.0105, short / 2], outerNear = [outer, 25e-4, short / 2], outerFar = [outer, 25e-4, -short / 2], innerFar = [inner, 0.0105, -short / 2], corners = index > 0 ? [innerNear, outerNear, outerFar, innerNear, outerFar, innerFar] : [innerNear, outerFar, outerNear, innerNear, innerFar, outerFar], cornerUvs = index > 0 ? [[innerU, 0], [outerU, 0], [outerU, 1], [innerU, 0], [outerU, 1], [innerU, 1]] : [[innerU, 0], [outerU, 1], [outerU, 0], [innerU, 0], [innerU, 1], [outerU, 1]];
      for (let point of corners) fringePositions.push(...point);
      for (let point of cornerUvs) fringeUvs.push(...point);
    }
    fringeGeometry.setAttribute("position", new THREE.Float32BufferAttribute(fringePositions, 3)), fringeGeometry.setAttribute("uv", new THREE.Float32BufferAttribute(fringeUvs, 2)), fringeGeometry.computeVertexNormals();
    let rotation = turned ? [0, QUARTER_TURN, 0] : null;
    return list.add(body, material, null, rotation, null, true), list.add(fringeGeometry, material, null, rotation, null, true), makePropInfo("rug", [width, 0.012, depth], { surf: "carpet", mass: 8 });
  }), define("books", (options) => (options.variant | 0) % 4, (list, options) => {
    let atlas = tableAtlas(), variant = (options.variant | 0) % 4, random = seededRng(11 + variant * 5), covers = [fine("leatherTan"), materials.velvetTeal, materials.fabricCharcoal], stackY = 0, count = 3 + variant % 2;
    for (let index = 0; index < count; index++) {
      let width = random.range(0.16, 0.21) - index * 8e-3, depth = random.range(0.23, 0.28) - index * 0.01, thickness = random.range(0.026, 0.05), yaw = random.range(-0.3, 0.3), cover = covers[(index + (options.variant | 0)) % 3], board = 32e-4, spine = thickness * 0.2;
      list.at([0, stackY, 0], [0, yaw, 0], () => {
        list.add(roundedBox(width, board, depth, 12e-4), cover, [0, board / 2, 0]), list.add(roundedBox(width, board, depth, 12e-4), cover, [0, thickness - board / 2, 0]), list.add(new THREE.CylinderGeometry(thickness / 2, thickness / 2, depth, 7, 1, false, Math.PI, Math.PI).rotateX(QUARTER_TURN), cover, [-width / 2 + 15e-4, thickness / 2, 0], null, [spine / (thickness / 2), 1, 1]), list.add(mapUvs(new THREE.BoxGeometry(width - 9e-3, thickness - board * 2, depth - 8e-3), TABLE_ATLAS.pages), atlas, [22e-4, thickness / 2, 0], null, null, true), list.add(atlasPlane(depth * 0.72, Math.min(0.026, thickness * 0.6), spineRect((index * 2 + variant) % 6)), atlas, [-width / 2 + 15e-4 - spine - 4e-4, thickness / 2, 0], [0, -QUARTER_TURN, 0], null, true);
        for (let ridgeZ of [-depth / 2 + 0.014, depth / 2 - 0.014]) list.add(new THREE.CylinderGeometry(thickness / 2 + 6e-4, thickness / 2 + 6e-4, 4e-3, 7, 1, true, Math.PI, Math.PI).rotateX(QUARTER_TURN), cover, [-width / 2 + 15e-4, thickness / 2, ridgeZ], null, [spine / (thickness / 2), 1, 1]);
        index === count - 1 && list.add(atlasPlane(width * 0.86, depth * 0.86, variant % 2 ? TABLE_ATLAS.cover1 : TABLE_ATLAS.cover0), atlas, [4e-3, thickness + 4e-4, 0], [-QUARTER_TURN, 0, QUARTER_TURN * (variant % 2, 0)], null, true);
      }), stackY += thickness;
    }
    return makePropInfo("books", [0.26, stackY, 0.32], { surf: "fabric", dynamic: true, mass: 2 });
  }), define("laptop", null, (list) => {
    let atlas = tableAtlas(), steel = materials.steel, plastic = materials.plasticBlack, offset = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z);
    list.add(extrudeFlat(roundedRectShape(0.33, 0.225, 0.012), 0.014, 25e-4, 4), steel), list.add(atlasPlane(0.288, 0.1113, TABLE_ATLAS.keys), atlas, [0, 0.01425, -0.034], [-QUARTER_TURN, 0, 0], null, true), list.add(atlasPlane(0.104, 0.0644, TABLE_ATLAS.pad), atlas, [0, 0.01425, 0.067], [-QUARTER_TURN, 0, 0], null, true), list.add(atlasPlane(0.07, 85e-4, TABLE_ATLAS.ports), atlas, [-0.1652, 68e-4, 0.01], [0, -QUARTER_TURN, 0], null, true), list.add(atlasPlane(0.07, 85e-4, TABLE_ATLAS.ports), atlas, [0.1652, 68e-4, -0.02], [0, QUARTER_TURN, 0], null, true), list.add(cylinderGeometry(58e-4, 58e-4, 0.25, 8), plastic, [0, 0.0128, -0.1085], [0, 0, QUARTER_TURN]);
    let lidMatrix = offset(0, 0.014, -0.11).multiply(new THREE.Matrix4().makeRotationX(-0.3)).multiply(offset(0, 0.105, 0));
    return list.addM(extrudeUpright(roundedRectShape(0.33, 0.21, 0.012), 75e-4, 2e-3, 4), steel, lidMatrix.clone().multiply(offset(0, 0, -4e-3))), list.addM(extrudeUpright(roundedRectShape(0.322, 0.202, 9e-3), 22e-4, 6e-4, 3), plastic, lidMatrix.clone().multiply(offset(0, 0, 35e-4))), list.addM(roundedBox(0.034, 0.034, 8e-4, 3e-4), plastic, lidMatrix.clone().multiply(offset(0, 0.01, -42e-4))), list.keep("screen", planeGeometry(0.31, 0.19), materials.screenOn, null, null, null, { clone: false, uv: true, m: lidMatrix.clone().multiply(offset(0, 0, 65e-4)) }), makePropInfo("laptop", [0.33, 0.22, 0.27], { surf: "metal", dynamic: true, mass: 1.5 });
  }), define("receptionBell", null, (list) => (list.add(lathePart([[0, 0], [0.05, 0], [0.056, 2e-3], [0.058, 6e-3], [0.0555, 85e-4], [0.05, 95e-4], [0.047, 0.013], [0.03, 0.015], [0, 0.015]], 28), materials.ceramicBlack), list.add(lathePart([[4e-3, 0.015], [0.0505, 0.0168], [0.0512, 0.0185], [0.0498, 0.03], [0.0478, 0.0338], [0.0472, 0.0346], [0.0426, 0.047], [0.034, 0.0565], [0.022, 0.063], [0.012, 0.0665], [0.0102, 0.068], [86e-4, 0.0686], [7e-3, 0.073], [7e-3, 0.079], [0, 0.079]], 28, 28), materials.brass), list.add(lathePart([[0, 0.079], [42e-4, 0.079], [42e-4, 0.0842], [0.0104, 0.085], [0.012, 0.088], [0.0104, 0.0914], [6e-3, 0.0927], [0, 0.093]], 14), materials.ceramicBlack), list.add(roundedBox(0.012, 4e-3, 0.02, 15e-4), materials.brass, [0.052, 0.0125, 0]), makePropInfo("receptionBell", [0.116, 0.092, 0.116], { surf: "metal", mass: 0.4, colliders: [makeCollider(-0.058, 0, -0.058, 0.058, 0.09, 0.058)] })));
  let BOTTLE_PROFILES = [[[0, 0.011], [0.014, 7e-3], [0.028, 0], [0.0355, 2e-3], [0.0372, 8e-3], [0.0372, 0.172], [0.035, 0.19], [0.027, 0.209], [0.0165, 0.232], [0.0135, 0.248], [0.0135, 0.29], [0.0158, 0.2925], [0.0158, 0.304], [0.0135, 0.31], [0, 0.31]], [[0, 4e-3], [0.036, 0], [0.0445, 3e-3], [0.046, 0.011], [0.046, 0.148], [0.0425, 0.165], [0.032, 0.181], [0.0205, 0.191], [0.017, 0.201], [0.017, 0.232], [0.021, 0.2345], [0.0215, 0.257], [0.018, 0.262], [0, 0.262]], [[0, 6e-3], [0.022, 2e-3], [0.0315, 0], [0.035, 6e-3], [0.035, 0.2], [0.0315, 0.222], [0.0195, 0.248], [0.0135, 0.264], [0.0125, 0.275], [0.0125, 0.312], [0.0152, 0.3145], [0.0155, 0.329], [0.0125, 0.335], [0, 0.335]]], bottleCache = [];
  props.bottleGeometry = (variant = 0) => {
    let index = ((variant | 0) % 3 + 3) % 3;
    return bottleCache[index] || (bottleCache[index] = { geometry: latheGeometry(BOTTLE_PROFILES[index], 16), material: [materials.bottleGreen, materials.bottleAmber, materials.bottleClear][index] }), bottleCache[index];
  };
}
var LAMP_ATLAS_W = 1024, LAMP_ATLAS_H = 1024, HDR_SCALE = 4, LAMP_STRIPS = { shade: [8, 224], liner: [248, 96], tape: [360, 24], glass: [400, 96], tube: [512, 96], refl: [624, 48] }, LAMP_SCREEN_RECT = [8, 696, 512, 248], LAMP_WHITE_RECT = [544, 704, 32, 32], TUBE_PLEATS = 64, stripUv = (value) => [1 - (LAMP_STRIPS[value][0] + LAMP_STRIPS[value][1]) / LAMP_ATLAS_H, 1 - LAMP_STRIPS[value][0] / LAMP_ATLAS_H], toSrgbByte = (value) => Math.round(255 * clamp(value <= 31308e-7 ? value * 12.92 : 1.055 * Math.pow(value, 1 / 2.4) - 0.055, 0, 1)), hdrCss = (value, green, blue) => `rgb(${toSrgbByte(value / HDR_SCALE)},${toSrgbByte(green / HDR_SCALE)},${toSrgbByte(blue / HDR_SCALE)})`;
function makeLampAtlas() {
  let random = seededRng(4107), makeLayer = (fill) => {
    let canvas = makeCanvas(LAMP_ATLAS_W, LAMP_ATLAS_H), context = canvas.getContext("2d");
    return context.fillStyle = fill, context.fillRect(0, 0, LAMP_ATLAS_W, LAMP_ATLAS_H), [canvas, context];
  }, [glow, glowContext] = makeLayer("#000"), [albedo, albedoContext] = makeLayer("#cfc8ba"), [bump, bumpContext] = makeLayer("#808080"), texel = new Float32Array(7), paintStrip = (strip, shader) => {
    let [y0, height] = LAMP_STRIPS[strip], pad = 6, paddedHeight = height + pad * 2, glowImage = glowContext.createImageData(LAMP_ATLAS_W, paddedHeight), albedoImage = albedoContext.createImageData(LAMP_ATLAS_W, paddedHeight), bumpImage = bumpContext.createImageData(LAMP_ATLAS_W, paddedHeight);
    for (let row = 0; row < paddedHeight; row++) {
      let y = clamp(row - pad, 0, height - 1), ratio = 1 - (y + 0.5) / height;
      for (let column = 0; column < LAMP_ATLAS_W; column++) {
        texel[6] = 0.5, shader(ratio, column, y);
        let offset = (row * LAMP_ATLAS_W + column) * 4, level = Math.round(clamp(texel[6], 0, 1) * 255);
        glowImage.data[offset] = toSrgbByte(texel[0] / HDR_SCALE), glowImage.data[offset + 1] = toSrgbByte(texel[1] / HDR_SCALE), glowImage.data[offset + 2] = toSrgbByte(texel[2] / HDR_SCALE), glowImage.data[offset + 3] = 255, albedoImage.data[offset] = texel[3], albedoImage.data[offset + 1] = texel[4], albedoImage.data[offset + 2] = texel[5], albedoImage.data[offset + 3] = 255, bumpImage.data[offset] = bumpImage.data[offset + 1] = bumpImage.data[offset + 2] = level, bumpImage.data[offset + 3] = 255;
      }
    }
    glowContext.putImageData(glowImage, 0, y0 - pad), albedoContext.putImageData(albedoImage, 0, y0 - pad), bumpContext.putImageData(bumpImage, 0, y0 - pad);
  }, putTexel = (color, intensity, albedoColor, albedoScale = 1) => {
    texel[0] = color[0] * intensity, texel[1] = color[1] * intensity, texel[2] = color[2] * intensity, texel[3] = albedoColor[0] * albedoScale, texel[4] = albedoColor[1] * albedoScale, texel[5] = albedoColor[2] * albedoScale;
  }, shadeRows = LAMP_STRIPS.shade[1], grain = new Float32Array(shadeRows), columnGrain = new Float32Array(LAMP_ATLAS_W), scratches = new Float32Array(LAMP_ATLAS_W * shadeRows);
  for (let index = 0; index < shadeRows; index++) grain[index] = 1 + (random() - 0.5) * 0.1;
  for (let index = 0; index < LAMP_ATLAS_W; index++) columnGrain[index] = 1 + (random() - 0.5) * 0.06;
  for (let scratch = 0; scratch < 300; scratch++) {
    let row = random.int(0, shadeRows - 1), column = random.int(0, LAMP_ATLAS_W - 1), length = 14 + random() * random() * 170, width = random() < 0.22 ? 2 : 1, strength = random() < 0.84 ? -(0.07 + random() * 0.2) : 0.05 + random() * 0.06;
    for (let step = 0; step < length; step++) {
      let fade = Math.pow(Math.sin(Math.PI * step / length), 0.6);
      for (let offset = 0; offset < width; offset++) row + offset < shadeRows && (scratches[(row + offset) * LAMP_ATLAS_W + (column + step) % LAMP_ATLAS_W] += strength * fade);
    }
  }
  let falloff = (ratio) => Math.pow(1 / (1 + Math.pow((ratio - 0.5) * 1.72, 2)), 1.5), GLOW_TINT = [1.2, 0.8, 0.4], SHADE_TINT = [240, 216, 172];
  paintStrip("shade", (ratio, column, row) => {
    let level = falloff(ratio), scratch = scratches[row * LAMP_ATLAS_W + column], tone = grain[row] * columnGrain[column] * (1 + scratch), seam = column < 9 || column > LAMP_ATLAS_W - 10 ? 0.7 : column < 11 || column > LAMP_ATLAS_W - 12 ? 0.9 : 1, lit = tone * seam;
    texel[0] = GLOW_TINT[0] * Math.pow(level, 0.85) * lit, texel[1] = GLOW_TINT[1] * Math.pow(level, 1.2) * lit, texel[2] = GLOW_TINT[2] * Math.pow(level, 1.75) * lit;
    let paper = 1 + (tone - 1) * 0.6;
    texel[3] = SHADE_TINT[0] * paper, texel[4] = SHADE_TINT[1] * paper, texel[5] = SHADE_TINT[2] * paper, texel[6] = 0.5 - scratch * 1.3 + (grain[row] - 1) * 1.6 + (columnGrain[column] - 1) * 1.2;
  }), paintStrip("liner", (ratio) => {
    let column = falloff(ratio);
    putTexel([2.3 * Math.pow(column, 0.6), 1.62 * Math.pow(column, 0.8), 0.92 * Math.pow(column, 1.1)], 1, [244, 238, 226]);
  }), paintStrip("tape", (ratio, column, row) => {
    let pleat = 0.5 + 0.5 * Math.sin((column + row * 1.5) * 1.3);
    putTexel([0.2, 0.085, 0.026], 0.9 + 0.2 * pleat, [228, 200, 152], 0.96 + 0.04 * pleat), texel[6] = 0.42 + 0.16 * pleat;
  }), paintStrip("glass", (ratio) => {
    let ramp = smoothRange(0, 0.6, ratio);
    putTexel([lerp(2.6, 4, ramp), lerp(1.7, 3.5, ramp), lerp(0.8, 2.6, ramp)], 1, [250, 243, 230]);
  }), paintStrip("tube", (ratio, column) => {
    let round = Math.pow(Math.sin(Math.PI * clamp(ratio, 0.02, 0.98)), 0.45), pleat = 0.5 + 0.5 * Math.cos(column / LAMP_ATLAS_W * TUBE_PLEATS * TAU);
    putTexel([lerp(0.8, 1.55, round), lerp(0.44, 1, round), lerp(0.17, 0.5, round)], 0.8 + 0.34 * pleat * pleat, [242, 234, 216]), texel[6] = 0.5;
  }), paintStrip("refl", (ratio) => {
    let column = Math.pow(ratio, 1.25);
    putTexel([lerp(0.62, 1.7, column), lerp(0.34, 1.12, column), lerp(0.12, 0.55, column)], 1, [240, 231, 208]);
  });
  let paintExitSign = (context, background, foreground) => {
    let [x, y, width, height] = LAMP_SCREEN_RECT;
    context.fillStyle = background, context.fillRect(x - 8, y - 8, width + 16, height + 16), context.fillStyle = foreground, context.strokeStyle = foreground, context.lineCap = "round", context.lineJoin = "round", context.lineWidth = 3, context.strokeRect(x + 10.5, y + 10.5, width - 21, height - 21), context.font = '700 190px Bahnschrift, "Arial Narrow", "Segoe UI", sans-serif', context.textBaseline = "alphabetic", context.textAlign = "left";
    let textWidth = context.measureText("EXIT").width || 300;
    context.save(), context.translate(x + 30, y + height / 2 + 66), context.scale(248 / textWidth, 1), context.fillText("EXIT", 0, 0), context.restore();
    let figureX = x + 296, figureY = y + 46, figureScale = 1.56, strokePath = (points, lineWidth) => {
      context.lineWidth = lineWidth * figureScale, context.beginPath(), points.forEach((point, index) => index ? context.lineTo(figureX + point[0] * figureScale, figureY + point[1] * figureScale) : context.moveTo(figureX + point[0] * figureScale, figureY + point[1] * figureScale)), context.stroke();
    };
    context.beginPath(), context.arc(figureX + 60 * figureScale, figureY + 12 * figureScale, 9.5 * figureScale, 0, TAU), context.fill(), strokePath([[52, 31], [40, 57]], 14), strokePath([[54, 31], [70, 42], [82, 34]], 7), strokePath([[49, 32], [33, 36], [24, 49]], 7), strokePath([[41, 57], [59, 66], [57, 91]], 9), strokePath([[39, 58], [25, 73], [6, 76]], 9);
    let arrowX = x + 436, arrowY = y + height / 2;
    context.beginPath(), context.moveTo(arrowX, arrowY - 11), context.lineTo(arrowX + 28, arrowY - 11), context.lineTo(arrowX + 28, arrowY - 30), context.lineTo(arrowX + 58, arrowY), context.lineTo(arrowX + 28, arrowY + 30), context.lineTo(arrowX + 28, arrowY + 11), context.lineTo(arrowX, arrowY + 11), context.closePath(), context.fill();
  };
  paintExitSign(glowContext, hdrCss(0.012, 0.42, 0.11), hdrCss(2.5, 3.3, 2.8)), paintExitSign(albedoContext, "rgb(8,72,38)", "rgb(226,244,232)");
  let paintPilotLamp = (context, background, foreground) => {
    let [x, y, width] = LAMP_WHITE_RECT, gradient = context.createRadialGradient(x + width / 2, y + width / 2, 1, x + width / 2, y + width / 2, width / 2);
    gradient.addColorStop(0, background), gradient.addColorStop(0.55, background), gradient.addColorStop(1, foreground), context.fillStyle = gradient, context.fillRect(x - 4, y - 4, width + 8, width + 8);
  };
  paintPilotLamp(glowContext, hdrCss(0.6, 4, 1.2), hdrCss(0.02, 0.2, 0.05)), paintPilotLamp(albedoContext, "rgb(150,240,170)", "rgb(20,60,30)");
  let texOptions = { srgb: true, repeatU: true };
  return { map: canvasTexture(albedo, texOptions), em: canvasTexture(glow, texOptions), nrm: canvasTexture(heightCanvasToNormal(bump, 1.5, true), { srgb: false, repeatU: true }) };
}
var CrystalMaterial = class extends THREE.MeshStandardMaterial {
  onBeforeCompile(shader) {
  }
  customProgramCacheKey() {
    return "gh-crystal";
  }
};
function defineLighting({ M: materials, def: define, lib: libraryMaterial }) {
  let lampGlowMaterial = () => libraryMaterial("lampGlow", () => {
    let atlas = makeLampAtlas();
    return new THREE.MeshStandardMaterial({ color: 16777215, map: atlas.map, emissive: 16777215, emissiveMap: atlas.em, emissiveIntensity: HDR_SCALE * materials.lampShade.emissiveIntensity / 1.05, normalMap: atlas.nrm, normalScale: new THREE.Vector2(0.8, 0.8), roughness: 0.74, metalness: 0 });
  }), crystalMaterial = () => libraryMaterial("crystal", () => {
    const material = new CrystalMaterial({ color: 16773598, metalness: 1, roughness: 0.07, emissive: 16761466, emissiveIntensity: 1.1 });
    return webgpuPort('furniture-crystal')?.(material), material;
  }), lampRevolve = (profile, segments, strip, uRepeat = 1, v0 = 0, v1 = 1) => {
    let geometry = latheGeometry(profile, segments), uvs = geometry.attributes.uv, count = profile.length, [stripV0, stripV1] = stripUv(strip), arcs = [0];
    for (let index = 1; index < count; index++) arcs.push(arcs[index - 1] + Math.hypot(profile[index][0] - profile[index - 1][0], profile[index][1] - profile[index - 1][1]));
    for (let index = 0; index <= segments; index++) for (let column = 0; column < count; column++) uvs.setXY(index * count + column, index / segments * uRepeat, lerp(stripV0, stripV1, lerp(v0, v1, arcs[column] / arcs[count - 1])));
    return geometry;
  }, keepBulb = (list, profile, position, rotation, scale) => list.keep("bulb", profile, lampGlowMaterial(), position, rotation, scale, { uv: true }), smoothProfile = (profile, segments) => new THREE.SplineCurve(profile.map((point) => vec2(point[0], point[1]))).getPoints(segments).map((point) => [Math.max(0, point.x), point.y]), raiseProfile = (profile, offsetY) => profile.map((position) => [position[0], position[1] + offsetY]), rectShape = (list, geometry) => new THREE.Shape([vec2(-list / 2, -geometry / 2), vec2(list / 2, -geometry / 2), vec2(list / 2, geometry / 2), vec2(-list / 2, geometry / 2)]);
  function addShade(list, y0, y1, radiusBottom, radiusTop, segments, trimmed = true) {
    let height = y1 - y0, radiusAt = (atY) => radiusBottom + (radiusTop - radiusBottom) * (atY - y0) / height, rotation = [0, Math.PI, 0], innerY0 = y0 + 0.013, innerY1 = y1 - 0.013, lip = 16e-4, tapeIn = 13e-4, inset = 0.013 / height;
    keepBulb(list, lampRevolve([[radiusAt(innerY0), innerY0], [radiusAt(innerY1), innerY1]], segments, "shade", 1, inset, 1 - inset), null, rotation), keepBulb(list, lampRevolve([[radiusAt(innerY1) - 22e-4, innerY1], [radiusAt(innerY0) - 22e-4, innerY0]], segments, "liner", 1, 1 - inset, inset), null, rotation), keepBulb(list, lampRevolve([[radiusAt(innerY0) - 22e-4, innerY0], [radiusBottom - 22e-4 - lip, y0 + 3e-3], ...trimmed ? [[radiusBottom - 22e-4 - 2e-4, y0 - tapeIn], [radiusBottom + 2e-4, y0 - tapeIn]] : [[radiusBottom - 22e-4 / 2, y0 - tapeIn - 3e-4]], [radiusBottom + lip, y0 + 3e-3], [radiusAt(innerY0), innerY0]], segments, "tape", 6)), keepBulb(list, lampRevolve([[radiusAt(innerY1), innerY1], [radiusTop + lip, y1 - 3e-3], ...trimmed ? [[radiusTop + 2e-4, y1 + tapeIn], [radiusTop - 22e-4 - 2e-4, y1 + tapeIn]] : [[radiusTop - 22e-4 / 2, y1 + tapeIn + 3e-4]], [radiusTop - 22e-4 - lip, y1 - 3e-3], [radiusAt(innerY1) - 22e-4, innerY1]], segments, "tape", 6));
  }
  let addScrew = (list, material, x, z, radius = 95e-4) => list.add(creaseByAngle(latheGeometry([[radius, 0], [radius - 4e-4, 16e-4], [radius - 2e-3, 24e-4], [44e-4, 2e-3]], 8)), material, [x, 0, z]);
  define("floorLamp", null, (list) => {
    let brass = materials.brass, plastic = materials.plasticBlack;
    list.add(creaseByAngle(latheGeometry([[0.1535, 0], [0.1588, 16e-4], [0.1588, 58e-4], [0.1562, 66e-4]], 36)), brass), list.add(creaseByAngle(latheGeometry([[0.1562, 66e-4], [0.1562, 0.03], [0.1536, 0.0356], [0.147, 0.0386], [0.03, 0.04]], 36), 40), materials.marbleDark), list.add(creaseByAngle(latheGeometry([[0.047, 0.0392], [0.047, 0.0442], [0.044, 0.0464], [0.034, 0.0476], [0.0235, 0.057], [0.0185, 0.074], [0.0185, 0.08], [0.011, 0.0835]], 20)), brass), list.add(cylinderGeometry(0.011, 0.011, 1.21, 12, true), brass, [0, 0.087 + 0.605, 0]);
    for (let ringY of [0.5, 0.92]) list.add(creaseByAngle(latheGeometry(raiseProfile([[0.011, -0.016], [0.0138, -0.0135], [0.0138, -2e-3], [0.0124, 0], [0.0138, 2e-3], [0.0138, 0.0135], [0.011, 0.016]], ringY), 10)), brass);
    list.add(creaseByAngle(latheGeometry([[0.011, 1.29], [0.0138, 1.294], [0.0138, 1.302], [0.0115, 1.3045], [0.0115, 1.311], [0.0212, 1.333], [0.0212, 1.3445], [0.0192, 1.3465], [0.0192, 1.401], [0.0165, 1.4055]], 10)), brass), list.add(creaseByAngle(new THREE.BoxGeometry(0.064, 26e-4, 0.011)), brass, [0, 1.3465, 0]);
    {
      let direction = [Math.sin(0.9), Math.cos(0.9)];
      list.rod(plastic, [direction[0] * 0.018, 1.374, direction[1] * 0.018], [direction[0] * 0.034, 1.374, direction[1] * 0.034], 26e-4, 4), list.rod(plastic, [direction[0] * 0.033, 1.374, direction[1] * 0.033], [direction[0] * 0.042, 1.374, direction[1] * 0.042], 62e-4, 8, 54e-4);
    }
    let bulbProfile = [[0.0285, 1.3475], [0.0295, 1.362], [0.04, 1.395], [0.052, 1.44], [0.054, 1.5], [0.046, 1.56], [0.026, 1.598], [6e-3, 1.6095], [0, 1.6105]];
    for (let side of [-1, 1]) list.add(tubeGeometry(splinePoints(bulbProfile.map((point) => [point[0] * side, point[1], 0]), 15), 21e-4, 4, false, false), brass);
    list.add(cylinderGeometry(0.013, 0.013, 34e-4, 8), brass, [0, 1.6118, 0]);
    for (let index = 0; index < 3; index++) {
      let angle = index / 3 * TAU + 0.52;
      list.rod(brass, [Math.sin(angle) * 0.011, 1.612, Math.cos(angle) * 0.011], [Math.sin(angle) * 0.1625, 1.627, Math.cos(angle) * 0.1625], 2e-3, 4);
    }
    list.add(creaseByAngle(latheGeometry([[9e-3, 1.6135], [9e-3, 1.619], [44e-4, 1.6215], [44e-4, 1.6255], [86e-4, 1.6296], [0.013, 1.6385], [0.0138, 1.6455], [0.0116, 1.654], [55e-4, 1.6635], [0, 1.671]], 10)), brass), keepBulb(list, lampRevolve(raiseProfile([[0.0135, 0], [0.0135, 0.012], [0.019, 0.03], [0.027, 0.052], [0.03, 0.072], [0.0285, 0.09], [0.021, 0.108], [0.01, 0.118], [0, 0.121]], 1.404), 8, "glass")), addShade(list, 1.32, 1.63, 0.2, 0.165, 36, false);
    {
      let cordPoint = (radius, y) => [0.5 * radius, y, -0.866 * radius];
      list.rod(plastic, cordPoint(0.153, 0.018), cordPoint(0.1645, 0.018), 56e-4, 6, 46e-4), list.add(tubeGeometry(splinePoints([cordPoint(0.162, 0.018), cordPoint(0.172, 0.0172), cordPoint(0.1815, 0.0115), cordPoint(0.1862, 4e-3), cordPoint(0.187, -5e-3)], 7), 3e-3, 5), plastic), addScrew(list, brass, 0.5 * 0.187, -0.866 * 0.187, 0.0105);
    }
    return makePropInfo("floorLamp", [0.4, 1.67, 0.4], { surf: "metal", dynamic: true, mass: 7, breakable: "bulb", light: { pos: [0, 1.48, 0], color: 16757866, intensity: 1, range: 6 } });
  }), define("tableLamp", (list) => list.variant ? 1 : 0, (list, options) => {
    let brass = materials.brass, plastic = materials.plasticBlack;
    list.add(creaseByAngle(latheGeometry([[0.075, 0], [0.08, 2e-3], [0.08, 72e-4], [0.0765, 0.0104], [0.058, 0.012]], 22)), brass), list.add(latheGeometry([[0.0605, 0.012], ...smoothProfile([[0.0612, 0.0135], [0.0585, 0.022], [0.0565, 0.034], [0.064, 0.06], [0.0815, 0.1], [0.0935, 0.146], [0.0905, 0.188], [0.075, 0.23], [0.051, 0.264], [0.0345, 0.284], [0.0292, 0.293], [0.0286, 0.3]], 11)], 20), options.variant ? materials.ceramicBlack : materials.ceramicWhite), list.add(creaseByAngle(latheGeometry([[0.0304, 0.291], [0.0342, 0.2945], [0.0342, 0.3005], [0.03, 0.304], [0.019, 0.3068], [0.013, 0.312], [0.013, 0.3262], [0.0185, 0.3315], [0.0185, 0.3735], [0.015, 0.3772]], 10)), brass);
    {
      let direction = [Math.sin(1), Math.cos(1)];
      list.rod(plastic, [direction[0] * 0.017, 0.353, direction[1] * 0.017], [direction[0] * 0.031, 0.353, direction[1] * 0.031], 24e-4, 4), list.rod(plastic, [direction[0] * 0.03, 0.353, direction[1] * 0.03], [direction[0] * 0.038, 0.353, direction[1] * 0.038], 56e-4, 8, 5e-3);
    }
    list.add(cylinderGeometry(0.0245, 0.0245, 22e-4, 8), brass, [0, 0.3318, 0]);
    for (let index = 0; index < 3; index++) {
      let direction = index / 3 * TAU + 0.52;
      list.rod(brass, [Math.sin(direction) * 0.022, 0.3318, Math.cos(direction) * 0.022], [Math.sin(direction) * 0.1565, 0.3322, Math.cos(direction) * 0.1565], 19e-4, 4);
    }
    return keepBulb(list, lampRevolve(raiseProfile([[0.0125, 0], [0.0125, 8e-3], [0.017, 0.016], [0.0235, 0.03], [0.0255, 0.043], [0.023, 0.056], [0.015, 0.064], [0, 0.067]], 0.376), 8, "glass")), addShade(list, 0.33, 0.55, 0.16, 0.125, 28, false), list.rod(plastic, [0, 58e-4, -0.076], [0, 58e-4, -0.0835], 48e-4, 5, 4e-3), list.add(tubeGeometry(splinePoints([[0, 58e-4, -0.082], [5e-4, 52e-4, -0.093], [5e-3, 34e-4, -0.106], [0.013, 3e-3, -0.119], [0.0165, 32e-4, -0.131], [0.0168, 1e-3, -0.1375], [0.0168, -6e-3, -0.139]], 9), 27e-4, 4), plastic), addScrew(list, plastic, 0.0168, -0.139), makePropInfo("tableLamp", [0.32, 0.55, 0.32], { surf: "ceramic", dynamic: true, mass: 2.5, breakable: "bulb", light: { pos: [0, 0.44, 0], color: 16757866, intensity: 0.7, range: 4.5 } });
  }), define("pendantLamp", (list) => (list.drop || 1).toFixed(2), (list, options) => {
    let drop = options.drop || 1, brass = materials.brass;
    list.add(creaseByAngle(latheGeometry([[46e-4, -0.047], [78e-4, -0.046], [78e-4, -0.035], [0.012, -0.0315], [0.031, -0.029], [0.046, -0.022], [0.052, -0.012], [0.052, -62e-4], [0.056, -52e-4], [0.056, 0]], 14)), brass);
    for (let side of [-1, 1]) list.add(creaseByAngle(cylinderGeometry(22e-4, 38e-4, 26e-4, 6)), brass, [side * 0.0505, -0.0165, 0], [0, 0, -side * 1.2]);
    list.add(cylinderGeometry(36e-4, 36e-4, drop - 0.31, 6, true), materials.blackMetal, [0, -(drop - 0.31) / 2 - 0.045, 0]), list.add(creaseByAngle(latheGeometry(raiseProfile([[86e-4, 0.258], [86e-4, 0.266], [6e-3, 0.2685], [37e-4, 0.29]], -drop), 6)), materials.blackMetal);
    let outline = [[0.1712, -0.0185], [0.1752, -0.0215], [0.1808, -0.0178], [0.1802, -0.0105], ...smoothProfile([[0.1792, -6e-3], [0.1765, 0.03], [0.165, 0.07], [0.145, 0.112], [0.115, 0.15], [0.08, 0.18], [0.05, 0.197]], 7), [0.041, 0.2], [0.041, 0.206], [0.026, 0.213], [0.022, 0.224], [0.022, 0.235], [0.0135, 0.2385], [96e-4, 0.258]];
    return list.add(creaseByAngle(latheGeometry(raiseProfile(outline, -drop), 28)), brass), keepBulb(list, lampRevolve(raiseProfile([[0.018, 0.187], [0.06, 0.18], [0.113, 0.138], [0.152, 0.085], [0.172, 0.03], [0.176, -2e-3], [0.1712, -0.0185]], -drop), 28, "refl", 1, 1, 0)), list.add(creaseByAngle(latheGeometry(raiseProfile([[0.0145, 0.118], [0.0185, 0.12], [0.0185, 0.164], [0.022, 0.168], [0.022, 0.188]], -drop), 8)), brass), keepBulb(list, lampRevolve(raiseProfile([[0, 0.026], [0.02, 0.0315], [0.036, 0.047], [0.0425, 0.07], [0.036, 0.092], [0.022, 0.106], [0.014, 0.114], [0.014, 0.121]], -drop), 10, "glass", 1, 1, 0)), makePropInfo("pendantLamp", [0.36, drop + 0.02, 0.36], { surf: "metal", ceiling: true, mass: 3, breakable: "bulb", light: { pos: [0, -drop - 0.04, 0], color: 16757866, intensity: 1, range: 6 } });
  });
  function pleatedTube(pleats, radiusOuter, radiusInner, y0, y1) {
    let segments = pleats * 2, positions = [], uvs = [], indices = [], [stripV0, stripV1] = stripUv("tube");
    for (let index = 0; index <= segments; index++) {
      let angle = Math.PI + index / segments * TAU, radius = index % 2 ? radiusInner : radiusOuter, u = index / 2 / TUBE_PLEATS;
      if (positions.push(Math.sin(angle) * radius, y0, Math.cos(angle) * radius, Math.sin(angle) * radius, y1, Math.cos(angle) * radius), uvs.push(u, stripV0, u, stripV1), index < segments) {
        let base = index * 2;
        indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
      }
    }
    let geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3)), geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2)), geometry.setIndex(indices), geometry.computeVertexNormals();
    let normals = geometry.attributes.normal;
    for (let index of [0, 1]) {
      let nx = normals.getX(index) + normals.getX(segments * 2 + index), nz = normals.getZ(index) + normals.getZ(segments * 2 + index), length = Math.hypot(nx, nz) || 1;
      normals.setXYZ(index, nx / length, 0, nz / length), normals.setXYZ(segments * 2 + index, nx / length, 0, nz / length);
    }
    return geometry;
  }
  define("wallSconce", null, (list) => {
    let brass = materials.brass, offsetZ = 0.088, backPlate = new THREE.Shape(), step = [[0.027, 0.18], [0.027, 0.167], [0.036, 0.167], [0.036, 0.152], [0.045, 0.152]];
    [...step.map(([point, index]) => [point, -index]), ...step.slice().reverse(), ...step.map(([point, index]) => [-point, index]), ...step.slice().reverse().map(([point, index]) => [-point, -index])].forEach((point, index) => index ? backPlate.lineTo(point[0], point[1]) : backPlate.moveTo(point[0], point[1])), list.add(extrudeUpright(backPlate, 6e-3, 15e-4, 1, 1), brass), list.add(extrudeUpright(rectShape(0.07, 0.268), 62e-4, 18e-4, 1, 1), brass, [0, 0, 58e-4]);
    for (let side of [-1, 1]) for (let side2 of [-1, 1]) list.add(creaseByAngle(cylinderGeometry(16e-4, 3e-3, 18e-4, 5)), brass, [side2 * 0.0402, side * 0.108, 67e-4], [Math.PI / 2, 0, 0]);
    let arm = new THREE.Shape();
    [[8e-3, 0.1545], [0.062, 0.1545], [0.062, 0.1715], [0.038, 0.1715], [0.038, 0.1775], [0.023, 0.1775], [0.023, 0.1835], [8e-3, 0.1835]].forEach((point, index) => index ? arm.lineTo(point[0], point[1]) : arm.moveTo(point[0], point[1]));
    let cup = creaseByAngle(latheGeometry([[0.0395, 0.1492], [0.0436, 0.1484], [0.047, 0.151], [0.047, 0.163], [0.0392, 0.166], [0.0392, 0.174], [0.0302, 0.177], [0.0302, 0.183], [0.013, 0.186], [86e-4, 0.19], [0.0122, 0.1945], [0, 0.2]], 14));
    for (let side of [1, -1]) list.at(null, null, [1, side, 1], () => {
      list.add(creaseByAngle(extrudeSideways(arm, 0.02, 12e-4, 1)), brass), list.add(cup, brass, [0, 0, offsetZ]);
      for (let side2 of [-1, 1]) list.add(new THREE.BoxGeometry(0.011, 75e-4, 0.01), brass, [side2 * 0.0505, 0.157, offsetZ]);
    });
    let rail = new THREE.Shape();
    [[-0.012, -0.187], [0, -0.187], [0, -0.1995], [0.012, -0.1995], [0.012, 0.1995], [0, 0.1995], [0, 0.187], [-0.012, 0.187]].forEach((point, index) => index ? rail.lineTo(point[0], point[1]) : rail.moveTo(point[0], point[1]));
    for (let side of [-1, 1]) list.add(creaseByAngle(extrudeSideways(rail, 5e-3, 9e-4, 1)), brass, [side * 0.058, 0, offsetZ]);
    return keepBulb(list, pleatedTube(16, 0.04, 0.0368, -0.151, 0.151), [0, 0, offsetZ]), makePropInfo("wallSconce", [0.13, 0.4, 0.14], { surf: "metal", wall: true, mountY: 1.75, mass: 2, breakable: "bulb", light: { pos: [0, 0, 0.16], color: 16757866, intensity: 0.6, range: 4 } });
  });
  function prismDrop(width, depth, height = 0.13, tip = 0.04) {
    let hexagon = [[width / 2, 0], [width / 4, depth / 2], [-width / 4, depth / 2], [-width / 2, 0], [-width / 4, -depth / 2], [width / 4, -depth / 2]], positions = [];
    for (let side = 0; side < 6; side++) {
      let [x, z] = hexagon[side], [nextX, nextZ] = hexagon[(side + 1) % 6];
      positions.push(0, 0, 0, x, -tip, z, nextX, -tip, nextZ), positions.push(x, -tip, z, x, -1 + height, z, nextX, -tip, nextZ, nextX, -tip, nextZ, x, -1 + height, z, nextX, -1 + height, nextZ), positions.push(x, -1 + height, z, 0, -1, 0, nextX, -1 + height, nextZ);
    }
    let geometry = new THREE.BufferGeometry();
    return geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3)), signedVolume(geometry) < 0 && flipGeometry(geometry), geometry.computeVertexNormals(), geometry;
  }
  define("chandelier", null, (list) => {
    let brass = materials.brass, crystal = crystalMaterial(), random = seededRng(1931), addCrystal = (geometry, position, rotation, scale) => list.keep("bulb", geometry, crystal, position, rotation, scale);
    list.add(creaseByAngle(latheGeometry([[0.013, -0.118], [0.022, -0.115], [0.022, -0.104], [0.03, -0.098], [0.03, -0.09], [0.045, -0.078], [0.07, -0.07], [0.078, -0.064], [0.078, -0.05], [0.098, -0.044], [0.105, -0.038], [0.105, -0.016], [0.118, -0.012], [0.125, -8e-3], [0.125, 0]], 32)), brass);
    for (let index = 0; index < 4; index++) {
      let angle = index / 4 * TAU + 0.4;
      list.add(sphereGeometry(58e-4, 6, 4), brass, [Math.sin(angle) * 0.088, -0.0475, Math.cos(angle) * 0.088]);
    }
    list.add(cylinderGeometry(0.013, 0.013, 1.13, 10, true), brass, [0, -0.118 - 0.565, 0]);
    let knop = [[0.013, -0.05], [0.019, -0.046], [0.019, -0.036], [0.015, -0.032], [0.024, -0.022], [0.031, -8e-3], [0.031, 8e-3], [0.024, 0.022], [0.015, 0.032], [0.019, 0.036], [0.019, 0.046], [0.013, 0.05]];
    for (let index of [-0.42, -0.8]) list.add(creaseByAngle(latheGeometry(raiseProfile(knop, index), 16)), brass);
    list.add(creaseByAngle(latheGeometry([[0.01, -1.642], [0.02, -1.637], [0.026, -1.62], [0.05, -1.61], [0.056, -1.6], [0.056, -1.588], [0.04, -1.58], [0.032, -1.56], [0.032, -1.54], [0.045, -1.52], [0.06, -1.48], [0.064, -1.44], [0.058, -1.4], [0.042, -1.36], [0.03, -1.33], [0.03, -1.31], [0.07, -1.3], [0.076, -1.292], [0.076, -1.28], [0.05, -1.272], [0.028, -1.25], [0.02, -1.235], [0.013, -1.23]], 24)), brass), list.add(cylinderGeometry(95e-4, 95e-4, 0.66, 8, true), brass, [0, -1.97, 0]), list.add(creaseByAngle(latheGeometry([[0, -2.35], [0.018, -2.35], [0.03, -2.343], [0.15, -2.328], [0.158, -2.32], [0.158, -2.311], [0.15, -2.307], [0.03, -2.298], [95e-4, -2.288]], 24)), brass);
    let drop = prismDrop(0.022, 0.011), bead = new THREE.OctahedronGeometry(88e-4, 0).scale(1, 1.2, 1), hangDrop = (x, y, z, yaw, length, size = 1) => {
      let turn = yaw + random.range(-0.5, 0.5), tiltX = random.range(-0.035, 0.035), tiltZ = random.range(-0.035, 0.035);
      addCrystal(bead, [x, y - 0.0105 * size, z], [0, turn + 0.6, 0], size), addCrystal(drop, [x, y - 0.02 * size, z], [tiltX, turn, tiltZ], [size, length - 0.02 * size, size]);
    }, candleCup = creaseByAngle(latheGeometry([[0.0125, -0.03], [0.0145, -0.028], [0.0145, -4e-3], [0.0105, 0], [0, 0]], 6)), candleProfile = [[0, -0.108], [9e-3, -0.104], [0.0155, -0.09], [0.0165, -0.07], [0.0145, -0.046], [0.011, -0.03]], arm = [[-0.018, -0.03], [-0.014, -0.034], [0.014, -0.034], [0.018, -0.03], [0.018, -0.013], [0.022, -9e-3], [0.022, 9e-3], [0.018, 0.013], [0.018, 0.03], [0.014, 0.034], [-0.014, 0.034], [-0.018, 0.03], [-0.018, -0.03]];
    [[1.2, -1.62, 80, 168, 8, [0.03, -0.8], 14], [0.82, -1.92, 56, 120, 6, [0.07, -1.29], 10], [0.45, -2.2, 40, 60, 6, [0.052, -1.594], 6]].forEach(([radius, y, segments, drops, spokes, spoke, candles], tier) => {
      list.add(creaseByAngle(latheGeometry(arm.map(([index, angle]) => [radius + index, y + angle]), segments), 35), brass);
      for (let index = 0; index < spokes; index++) {
        let angle = index / spokes * TAU + tier * 0.5, sin = Math.sin(angle), cos = Math.cos(angle), from = [sin * spoke[0], spoke[1], cos * spoke[0]], to = [sin * radius, y + 0.04, cos * radius], along = (ratio) => [lerp(from[0], to[0], ratio), lerp(from[1], to[1], ratio), lerp(from[2], to[2], ratio)];
        list.rod(brass, from, to, 34e-4, 6), list.rod(brass, along(0.8), along(0.8 + 0.06 / radius), 68e-4, 6), list.add(cylinderGeometry(5e-3, 75e-4, 0.016, 6), brass, [sin * radius, y + 0.041, cos * radius]);
      }
      for (let index = 0; index < drops; index++) {
        let angle = index / drops * TAU, length = 0.3 + 0.14 * Math.cos(angle * 6 + tier) + index % 2 * 0.07;
        hangDrop(Math.sin(angle) * radius, y - 0.034, Math.cos(angle) * radius, angle, Math.min(length, 2.735 + y - 0.034));
      }
      for (let index = 0; index < candles; index++) {
        let angle = (index + 0.5) / candles * TAU + tier * 0.5, sin = Math.sin(angle), cos = Math.cos(angle), candleRadius = radius - 0.056;
        list.add(new THREE.BoxGeometry(0.01, 7e-3, 0.042), brass, [sin * (radius - 0.036), y - 0.027, cos * (radius - 0.036)], [0, angle, 0]), list.add(candleCup, brass, [sin * candleRadius, y - 0.024, cos * candleRadius]), keepBulb(list, lampRevolve(candleProfile, 6, "glass", 1, 1, 0.1), [sin * candleRadius, y - 0.024, cos * candleRadius]);
      }
    });
    for (let index = 0; index < 22; index++) {
      let angle = index / 22 * TAU;
      hangDrop(Math.sin(angle) * 0.15, -2.328, Math.cos(angle) * 0.15, angle, 0.2 + index % 2 * 0.07 + 0.05 * Math.cos(angle * 2));
    }
    for (let index = 0; index < 9; index++) {
      let angle = index / 9 * TAU + 0.2;
      hangDrop(Math.sin(angle) * 0.08, -2.338, Math.cos(angle) * 0.08, angle, 0.3 + index % 2 * 0.05);
    }
    return addCrystal(bead, [0, -2.362, 0], null, 1.5), addCrystal(facetGeometry(latheGeometry([[0, -2.728], [0.02, -2.67], [0.036, -2.59], [0.03, -2.49], [0.014, -2.4], [0, -2.376]], 8)), null, [0, 0.2, 0]), makePropInfo("chandelier", [2.44, 2.72, 2.44], { surf: "metal", ceiling: true, mass: 120, breakable: "bulb", light: { pos: [0, -2, 0], color: 16761466, intensity: 3, range: 14 } });
  }), define("exitSign", (options) => options.ceiling ? "c" : "w", (list, options) => {
    let metal = materials.blackMetal, brass = materials.brass, glow = lampGlowMaterial(), light = { color: 5111706, intensity: 0.3, range: 3 }, face = atlasPlane(0.332, 0.161, atlasUv(LAMP_SCREEN_RECT[0], LAMP_SCREEN_RECT[1], LAMP_SCREEN_RECT[2], LAMP_SCREEN_RECT[3], LAMP_ATLAS_W, LAMP_ATLAS_H)), bezel = frameGeometry(0.352, 0.182, [[0, 0], [0, 35e-4], [2e-3, 55e-4], [9e-3, 55e-4], [0.011, 35e-4], [0.011, 0]]), addFace = (offset, yaw) => list.at([0, 0, 0], [0, yaw, 0], null, () => {
      list.add(bezel, brass, [0, 0, offset]), list.add(face, glow, [0, 0, offset + 16e-4], null, null, true);
    }), addPilot = (offset, yaw) => {
      list.add(cylinderGeometry(4e-3, 4e-3, 3e-3, 6), brass, [0.135, offset - 12e-4, yaw]), list.add(atlasPlane(7e-3, 7e-3, atlasUv(LAMP_WHITE_RECT[0], LAMP_WHITE_RECT[1], LAMP_WHITE_RECT[2], LAMP_WHITE_RECT[3], LAMP_ATLAS_W, LAMP_ATLAS_H)), glow, [0.118, offset - 4e-4, yaw], [Math.PI / 2, 0, 0], null, true);
    };
    if (options.ceiling) {
      list.add(extrudeFlat(rectShape(0.3, 0.038), 7e-3, 2e-3, 1, 1), metal, [0, -7e-3, 0]);
      for (let offset of [-1, 1]) list.add(cylinderGeometry(52e-4, 52e-4, 0.114, 6, true), brass, [offset * 0.12, -0.064, 0]), list.add(creaseByAngle(latheGeometry([[52e-4, -0.022], [85e-4, -0.02], [85e-4, -0.0105], [0.013, -9e-3], [0.013, -7e-3]], 6)), brass, [offset * 0.12, 0, 0]), list.add(creaseByAngle(latheGeometry([[0.0105, -0.1205], [0.0105, -0.117], [75e-4, -0.1155], [52e-4, -0.11]], 6)), brass, [offset * 0.12, 0, 0]);
      return list.add(extrudeUpright(rectShape(0.36, 0.19), 0.046, 4e-3, 1, 1), metal, [0, -0.215, -0.023]), addFace(0.023, 0), addFace(0.023, Math.PI), list.parts.slice(-4).forEach((offset) => {
        offset.m = new THREE.Matrix4().makeTranslation(0, -0.215, 0).multiply(offset.m);
      }), addPilot(-0.31, 0), makePropInfo("exitSign", [0.36, 0.31, 0.05], { surf: "plastic", ceiling: true, mass: 1.5, light: { ...light, pos: [0, -0.22, 0] } });
    }
    return list.add(extrudeUpright(rectShape(0.36, 0.19), 0.046, 4e-3, 1, 1), metal), addFace(0.046, 0), list.add(tubeGeometry(splinePoints([[0.1, 0.092, 0.03], [0.1, 0.108, 0.029], [0.1, 0.119, 0.02], [0.1, 0.121, 0]], 5), 7e-3, 6), metal), list.add(creaseByAngle(latheGeometry([[98e-4, 0.094], [98e-4, 0.1], [78e-4, 0.1015]], 6)), brass, [0.1, 0, 0.03]), addPilot(-0.095, 0.03), makePropInfo("exitSign", [0.36, 0.19, 0.05], { surf: "plastic", wall: true, mountY: 2.35, mass: 1.5, light: { ...light, pos: [0, 0, 0.15] } });
  });
}
var LEAF_DEG = Math.PI / 180, DEBUG_ATLAS = typeof location < "u" && /[?&]atlas=1/.test(location.search), FOLIAGE_ATLAS_W = 2048, FOLIAGE_ATLAS_H = 1024, atlasSlot = (x, y, width, height, horizontal = true, pad = 4) => ({ x: x, y: y, w: width, h: height, horiz: horizontal, pad: pad }), FOLIAGE_SLOTS = { leaflet: [0, 1, 2, 3].map((x) => atlasSlot(0, x * 56, 640, 56)), pampas: [0, 1].map((x) => atlasSlot(640, x * 112, 448, 112)), sans: [0, 1].map((x) => atlasSlot(0, 224 + x * 112, 1024, 112)), fig: [atlasSlot(1088, 0, 320, 448, false), atlasSlot(1408, 0, 320, 448, false), atlasSlot(1728, 0, 320, 448, false), atlasSlot(1152, 448, 320, 448, false)], fan: atlasSlot(0, 448, 384, 200, false), mulch: atlasSlot(384, 448, 256, 256, false, 2), pebble: atlasSlot(640, 448, 256, 256, false, 2), moss: atlasSlot(896, 448, 256, 256, false, 2), bark: atlasSlot(0, 896, 512, 128), petiole: atlasSlot(512, 896, 384, 128), trunk: atlasSlot(896, 896, 256, 128), branch: atlasSlot(1152, 896, 256, 128), straw: atlasSlot(1408, 896, 128, 128), dark: atlasSlot(1536, 896, 64, 128), twig: atlasSlot(1600, 896, 256, 128), spear: atlasSlot(1856, 896, 192, 128) }, slotPoint = (slot, along, across) => slot.horiz ? [slot.x + slot.pad + along * (slot.w - 2 * slot.pad), slot.y + slot.h / 2 - across * (slot.h / 2 - slot.pad)] : [slot.x + slot.w / 2 + across * (slot.w / 2 - slot.pad), slot.y + slot.h - slot.pad - along * (slot.h - 2 * slot.pad)], slotUv = (slot, along, across) => {
  let point = slotPoint(slot, along, across);
  return [point[0] / FOLIAGE_ATLAS_W, 1 - point[1] / FOLIAGE_ATLAS_H];
}, leafletWidth = (along) => 0.9 * (along < 0.28 ? 0.3 + 0.7 * Math.sin(Math.PI / 2 * along / 0.28) : Math.pow(Math.max(0, 1 - Math.pow((along - 0.28) / 0.72, 1.9)), 0.85)), sansevieriaWidth = (along) => 0.9 * lerp(0.58, 1, smoothRange(0, 0.4, along)) * (along > 0.6 ? Math.pow(Math.max(0, 1 - Math.pow((along - 0.6) / 0.4, 2.3)), 0.9) : 1), pampasWidth = (along) => along < 0.1 ? 0.05 : Math.max(0.05, 0.94 * Math.pow(Math.sin(Math.PI * Math.pow((along - 0.1) / 0.9, 0.62)), 0.8)), FIG_OUTLINE = [[0.085, 0], [0.068, 0.1], [0.06, 0.22], [0.072, 0.33], [0.11, 0.44], [0.16, 0.52], [0.24, 0.575], [0.34, 0.56], [0.44, 0.52], [0.55, 0.66], [0.66, 0.88], [0.76, 0.98], [0.85, 0.95], [0.92, 0.78], [0.97, 0.48], [0.995, 0.14], [1, 0]], FIG_HALF_WIDTH = 0.93, FIG_CARD = [[0, 0.07], [0.055, 0.44], [0.16, 0.6], [0.42, 0.58], [0.62, 0.89], [0.78, 0.99], [0.92, 0.87], [1, 0.3]], cardStations = (widthAt, stations, pad = 1.06) => stations.map((station, index) => {
  let before = (station + stations[Math.max(0, index - 1)]) / 2, after = (station + stations[Math.min(stations.length - 1, index + 1)]) / 2, widest = 0;
  for (let step = 0; step <= 12; step++) widest = Math.max(widest, widthAt(before + (after - before) * step / 12));
  return [station, clamp(widest * pad, 0.05, 1)];
}), LEAFLET_CARD = cardStations(leafletWidth, [0, 0.3, 0.68, 1]), LEAFLET_TIP_CARD = [[0, 0.6], [0.42, 0.95], [1, 0.25]], SANSEVIERIA_CARD = cardStations(sansevieriaWidth, [0, 0.14, 0.3, 0.48, 0.64, 0.78, 0.9, 1]), PAMPAS_CARD = cardStations(pampasWidth, [0, 0.1, 0.24, 0.44, 0.72, 1], 1.03), FAN_BLADES = 12, FAN_HALF_ANGLE = 1.5, FAN_BASE_RADIUS = 0.6;
function makeFoliageAtlas() {
  let canvases = [0, 1, 2, 3].map(() => makeCanvas(FOLIAGE_ATLAS_W, FOLIAGE_ATLAS_H)), [color, alpha, height, rough] = canvases.map((canvas) => canvas.getContext("2d", { willReadFrequently: true })), contexts = [color, alpha, height, rough], grey = (canvas, slot = 1) => {
    let fill = Math.round(clamp(canvas, 0, 1) * 255);
    return `rgba(${fill},${fill},${fill},${slot})`;
  }, fillSlot = (canvas, slot, fill) => {
    canvas.fillStyle = fill, canvas.fillRect(slot.x, slot.y, slot.w, slot.h);
  };
  color.fillStyle = "#2f4f22", color.fillRect(0, 0, FOLIAGE_ATLAS_W, FOLIAGE_ATLAS_H), alpha.fillStyle = "#000", alpha.fillRect(0, 0, FOLIAGE_ATLAS_W, FOLIAGE_ATLAS_H), height.fillStyle = grey(0.5), height.fillRect(0, 0, FOLIAGE_ATLAS_W, FOLIAGE_ATLAS_H), rough.fillStyle = grey(0.6), rough.fillRect(0, 0, FOLIAGE_ATLAS_W, FOLIAGE_ATLAS_H);
  let clipSlot = (slot, paint) => {
    for (let context of contexts) context.save(), context.beginPath(), context.rect(slot.x, slot.y, slot.w, slot.h), context.clip(), context.lineCap = "round", context.lineJoin = "round";
    paint();
    for (let context of contexts) context.restore();
  }, fillPolygon = (context, points, fill) => {
    context.beginPath(), context.moveTo(points[0][0], points[0][1]);
    for (let index = 1; index < points.length; index++) context.lineTo(points[index][0], points[index][1]);
    context.closePath(), fill && (context.fillStyle = fill, context.fill());
  }, strokePath = (context, points, width, style) => {
    context.beginPath(), context.moveTo(points[0][0], points[0][1]);
    for (let index = 1; index < points.length; index++) context.lineTo(points[index][0], points[index][1]);
    context.lineWidth = width, context.strokeStyle = style, context.stroke();
  }, strokeTapered = (context, points, startWidth, endWidth, style) => {
    context.strokeStyle = style;
    for (let index = 1; index < points.length; index++) context.beginPath(), context.moveTo(points[index - 1][0], points[index - 1][1]), context.lineTo(points[index][0], points[index][1]), context.lineWidth = lerp(startWidth, endWidth, (index - 0.5) / (points.length - 1)), context.stroke();
  }, paintBlot = (context, x, y, radiusX, rgb, opacity, radiusY = radiusX) => {
    let gradient = context.createRadialGradient(0, 0, 0, 0, 0, radiusX);
    gradient.addColorStop(0, `rgba(${rgb},${opacity})`), gradient.addColorStop(1, `rgba(${rgb},0)`), context.save(), context.translate(x, y), context.scale(1, radiusY / radiusX), context.fillStyle = gradient, context.fillRect(-radiusX, -radiusX, 2 * radiusX, 2 * radiusX), context.restore();
  }, curvePoints = (from, control, to, steps = 10) => {
    let points = [];
    for (let index = 0; index <= steps; index++) {
      let ratio = index / steps, weightFrom = (1 - ratio) * (1 - ratio), weightControl = 2 * ratio * (1 - ratio), weightTo = ratio * ratio;
      points.push([from[0] * weightFrom + control[0] * weightControl + to[0] * weightTo, from[1] * weightFrom + control[1] * weightControl + to[1] * weightTo]);
    }
    return points;
  }, paintLeaflet = (slot, seed, { base: base, hi: hi, lo: lo, rib: rib, tip: tip = 0, wash: wash = null }) => clipSlot(slot, () => {
    let random = seededRng(seed), at = (step, across) => slotPoint(slot, step, across), steps = 48, outline = [];
    for (let step = 0; step <= steps; step++) outline.push(at(step / steps, leafletWidth(step / steps)));
    for (let step = steps; step >= 0; step--) outline.push(at(step / steps, -leafletWidth(step / steps)));
    fillSlot(color, slot, base), fillSlot(height, slot, grey(0.5)), fillSlot(rough, slot, grey(0.4)), fillPolygon(alpha, outline, "#fff");
    let rootX = at(0, 0)[0], tipX = at(1, 0)[0], gradient = color.createLinearGradient(rootX, 0, tipX, 0);
    gradient.addColorStop(0, hi), gradient.addColorStop(0.2, base), gradient.addColorStop(0.75, base), gradient.addColorStop(1, lo), color.globalAlpha = 0.6, fillSlot(color, slot, gradient), color.globalAlpha = 1;
    for (let index = 0; index < 30; index++) {
      let point = at(random(), random.range(-0.8, 0.8)), dark = random() < 0.5;
      paintBlot(color, point[0], point[1], 8 + random() * 26, dark ? "10,34,8" : "128,168,62", 0.1 + random() * 0.12, 5 + random() * 6);
    }
    for (let vein = 0; vein <= 18; vein++) {
      let side = -1 + 2 * vein / 18, points = [];
      for (let step = 0; step <= 20; step++) {
        let ratio = step / 20;
        points.push(at(ratio, side * leafletWidth(ratio) * 0.97));
      }
      let light = vein % 2 === 0;
      strokePath(color, points, 0.8 + random() * 1.1, light ? `rgba(156,196,96,${0.1 + random() * 0.16})` : `rgba(8,26,6,${0.12 + random() * 0.18})`), strokePath(height, points, 2.4, grey(light ? 0.68 : 0.34));
    }
    let midrib = [at(0, 0), at(0.985, 0)];
    strokePath(color, midrib, 4, "rgba(16,36,10,0.4)"), strokeTapered(color, curvePoints(midrib[0], at(0.5, 0), midrib[1], 6), 2.6, 1.1, rib), strokePath(height, midrib, 6, grey(0.7)), strokePath(height, midrib, 2.4, grey(0.92)), strokePath(rough, midrib, 3, grey(0.32));
    for (let side of [-1, 1]) {
      let points = [];
      for (let index = 1; index <= 19; index++) {
        let ratio = index / 20;
        points.push(at(ratio, side * 0.5 * leafletWidth(ratio)));
      }
      strokePath(color, points, 1.3, "rgba(120,160,70,0.4)"), strokePath(height, points, 3, grey(0.74));
    }
    if (wash && (color.globalAlpha = wash[1], fillSlot(color, slot, wash[0]), color.globalAlpha = 1), tip > 0) {
      let dryX = at(1 - tip * 2.1, 0)[0], gradient = color.createLinearGradient(dryX, 0, tipX, 0);
      gradient.addColorStop(0, "rgba(176,166,60,0)"), gradient.addColorStop(0.32, "rgba(178,164,62,0.8)"), gradient.addColorStop(0.5, "rgba(170,132,72,1)"), gradient.addColorStop(1, "rgba(104,72,40,1)"), color.fillStyle = gradient, color.fillRect(dryX, slot.y, tipX - dryX + 8, slot.h);
      let roughGradient = rough.createLinearGradient(dryX, 0, tipX, 0);
      roughGradient.addColorStop(0, grey(0.85, 0)), roughGradient.addColorStop(0.5, grey(0.85, 1)), rough.fillStyle = roughGradient, rough.fillRect(dryX, slot.y, tipX - dryX + 8, slot.h);
      for (let index = 0; index < 14; index++) {
        let point = at(random.range(1 - tip * 1.6, 1), random.range(-0.4, 0.4));
        paintBlot(color, point[0], point[1], 2 + random() * 4, "70,46,24", 0.5);
      }
    }
  }), paintFigLeaf = (slot, seed, { base: base, vein: vein, mott: mott, dark: dark, pet: petiole, rough: roughness = 0.33, brown: brown = 0, soft: softness = 1 }) => clipSlot(slot, () => {
    let random = seededRng(seed), at = (side, phase) => slotPoint(slot, side, phase), count = FIG_OUTLINE.length, edge = (side, phase, scale) => {
      let points = [];
      for (let segment = 0; segment < count - 1; segment++) for (let step = 0; step < 6; step++) {
        let ratio = step / 6, before = FIG_OUTLINE[Math.max(0, segment - 1)], from = FIG_OUTLINE[segment], to = FIG_OUTLINE[segment + 1], after = FIG_OUTLINE[Math.min(count - 1, segment + 2)], spline = (before, from, to, after) => 0.5 * (2 * from + (to - before) * ratio + (2 * before - 5 * from + 4 * to - after) * ratio * ratio + (3 * from - before - 3 * to + after) * ratio * ratio * ratio), along = spline(before[0], from[0], to[0], after[0]), width = Math.max(0, spline(before[1], from[1], to[1], after[1]));
        points.push(at(along, side * width * FIG_HALF_WIDTH * scale * (1 + 0.032 * Math.sin(along * 34 + phase) + 0.014 * Math.sin(along * 83 + phase * 2.3))));
      }
      return points.push(at(1, 0)), points;
    }, halfWidthAt = (along) => {
      for (let index = 3; index < count - 1; index++) {
        let from = FIG_OUTLINE[index], to = FIG_OUTLINE[index + 1];
        if (along <= to[0]) return FIG_HALF_WIDTH * lerp(from[1], to[1], clamp((along - from[0]) / (to[0] - from[0]), 0, 1));
      }
      return 0;
    }, leftEdge = edge(1, random() * 6, 1), rightEdge = edge(-1, random() * 6, 0.96), outline = [...leftEdge, ...rightEdge.reverse()];
    fillSlot(color, slot, base), fillSlot(height, slot, grey(0.5)), fillSlot(rough, slot, grey(roughness)), fillPolygon(alpha, outline, "#fff");
    let petiolePath = [at(0, 0), at(0.1, 0)];
    strokePath(alpha, petiolePath, 11, "#fff");
    for (let index = 0; index < 90; index++) {
      let along = random.range(0.08, 0.99), point = at(along, random.range(-1, 1) * halfWidthAt(along)), isDarkSpot = random() < 0.45;
      paintBlot(color, point[0], point[1], 12 + random() * 38, isDarkSpot ? dark : mott, 0.1 + random() * 0.16);
    }
    color.save(), fillPolygon(color, outline), color.clip(), color.lineJoin = "round", strokePath(color, [...outline, outline[0]], 16, `rgba(${dark},0.22)`), strokePath(color, [...outline, outline[0]], 5, `rgba(${dark},0.25)`), color.restore(), height.save(), fillPolygon(height, outline), height.clip(), strokePath(height, [...outline, outline[0]], 22, grey(0.38, 0.5)), height.restore();
    let veinStations = [0.1, 0.118, 0.2, 0.31, 0.42, 0.53, 0.635, 0.735, 0.825, 0.9], veins = { "-1": [], 1: [] };
    for (let side of [-1, 1]) veinStations.forEach((station, index) => {
      let jitter = random.range(-0.012, 0.012), endAlong, endWidth;
      index === 0 ? (endAlong = 0.078, endWidth = 0.29 * FIG_HALF_WIDTH) : index === 1 ? (endAlong = 0.19, endWidth = halfWidthAt(0.19) * 0.9) : (endAlong = Math.min(0.985, station + 0.1 + 0.05 * random() - (index > 7 ? 0.035 : 0)), endWidth = halfWidthAt(endAlong) * 0.87), veins[side].push(curvePoints(at(station + jitter, 0), at(station + jitter + (endAlong - station) * 0.22, side * endWidth * 0.66), at(endAlong, side * endWidth), 12));
    });
    let veinColor = `rgba(${vein},${0.95 * softness})`;
    for (let side of [-1, 1]) {
      let sideVeins = veins[side];
      for (let index = 1; index < sideVeins.length - 1; index++) {
        let thisVein = sideVeins[index], nextVein = sideVeins[index + 1];
        for (let step = 3; step <= 11; step++) {
          let from = thisVein[step], to = nextVein[Math.max(1, step - 1)], middle = [(from[0] + to[0]) / 2 + random.range(-3, 3), (from[1] + to[1]) / 2 + random.range(-3, 3)], link = curvePoints(from, middle, to, 4);
          strokePath(color, link, 1, `rgba(${vein},${0.28 * softness})`), strokePath(height, link, 2.2, grey(0.36, 0.7));
        }
        for (let step = 3; step <= 10; step += 2) {
          let from = thisVein[step], to = nextVein[step - 1];
          paintBlot(height, (from[0] + to[0]) / 2, (from[1] + to[1]) / 2, 13 + step * 1.3, "235,235,235", 0.45);
        }
        let outer = thisVein[12], outerNext = nextVein[10], along = (veinStations[index] + veinStations[index + 1]) / 2 + 0.11, margin = curvePoints(outer, at(Math.min(0.99, along), side * halfWidthAt(Math.min(0.99, along)) * 0.94), outerNext, 6);
        strokePath(color, margin, 1.6, `rgba(${vein},${0.6 * softness})`), strokePath(height, margin, 3, grey(0.3, 0.8));
      }
      for (let vein of sideVeins) strokeTapered(height, vein, 9, 4, grey(0.2, 0.55)), strokeTapered(height, vein, 4, 1.6, grey(0.12)), strokeTapered(color, vein, 5.5, 2.4, `rgba(${dark},0.3)`), strokeTapered(color, vein, 3.4, 1.3, veinColor), strokeTapered(rough, vein, 4, 2, grey(0.44));
    }
    let midrib = [at(0.085, 0), at(0.3, 4e-3), at(0.6, -4e-3), at(0.99, 0)];
    strokeTapered(height, midrib, 15, 5, grey(0.22, 0.6)), strokeTapered(height, midrib, 8, 2, grey(0.1)), strokeTapered(color, midrib, 11, 4, `rgba(${dark},0.35)`), strokeTapered(color, midrib, 7.5, 1.8, `rgb(${vein})`), strokeTapered(color, midrib, 2, 0.6, "rgba(235,240,190,0.5)"), strokeTapered(rough, midrib, 8, 2, grey(0.4)), strokePath(color, petiolePath, 13, petiole), strokePath(color, petiolePath, 3, "rgba(230,235,180,0.35)"), strokePath(height, petiolePath, 10, grey(0.8)), strokePath(rough, petiolePath, 13, grey(0.5));
    for (let index = 0; index < brown; index++) {
      let along = random.range(0.35, 0.95), side = random.sign(), point = at(along, side * halfWidthAt(along) * 0.97), size = 16 + random() * 22;
      paintBlot(color, point[0], point[1], size * 1.7, "168,150,64", 0.55), paintBlot(color, point[0], point[1], size, "92,62,34", 1), paintBlot(color, point[0], point[1], size * 0.6, "70,46,26", 0.9), paintBlot(rough, point[0], point[1], size * 1.2, "225,225,225", 1), paintBlot(height, point[0], point[1], size, "70,70,70", 0.6);
      for (let speck = 0; speck < 5; speck++) {
        let point = at(random.range(0.2, 0.95), random.range(-0.8, 0.8) * halfWidthAt(0.6));
        paintBlot(color, point[0], point[1], 2.5 + random() * 4, "84,58,30", 0.8);
      }
    }
  }), paintSansevieria = (slot, seed, { dark: dark, band: band, margin: margin, mw: marginWidth }) => clipSlot(slot, () => {
    let random = seededRng(seed), noise = makeValueNoise(seed + 3), at = (along, side) => slotPoint(slot, along, side), steps = 64, outline = [], inner = [];
    for (let index = 0; index <= steps; index++) outline.push(at(index / steps, sansevieriaWidth(index / steps))), inner.push(at(index / steps, Math.max(0, sansevieriaWidth(index / steps) - marginWidth * (0.75 + 0.5 * noise.noise(index * 0.35, 1)))));
    for (let index = steps; index >= 0; index--) outline.push(at(index / steps, -sansevieriaWidth(index / steps))), inner.push(at(index / steps, -Math.max(0, sansevieriaWidth(index / steps) - marginWidth * (0.75 + 0.5 * noise.noise(index * 0.35, 9)))));
    fillSlot(color, slot, margin), fillSlot(height, slot, grey(0.56)), fillSlot(rough, slot, grey(0.36)), fillPolygon(alpha, outline, "#fff");
    for (let index = 0; index < 40; index++) {
      let point = at(random(), random.sign() * random.range(0.6, 1));
      paintBlot(color, point[0], point[1], 10 + random() * 30, random() < 0.5 ? "226,214,150" : "176,150,58", 0.25, 6);
    }
    color.save(), fillPolygon(color, inner), color.clip(), fillSlot(color, slot, dark);
    let rootX = at(0, 0)[0], tipX = at(1, 0)[0], gradient = color.createLinearGradient(rootX, 0, tipX, 0);
    gradient.addColorStop(0, "rgba(150,170,120,0.5)"), gradient.addColorStop(0.12, "rgba(60,90,50,0)"), gradient.addColorStop(1, "rgba(10,30,14,0.25)"), fillSlot(color, slot, gradient);
    let along = 0.012;
    for (; along < 0.975; ) {
      let thickness = random.range(4e-3, 0.012), upper = [], lower = [];
      for (let index = 0; index <= 16; index++) {
        let side = -1 + 2 * index / 16, jitter = (noise.noise(along * 60, index * 0.8) - 0.5) * 0.02 + 4e-3 * Math.sin(index * 2.3 + along * 70);
        upper.push(at(along + jitter + thickness * (0.4 + random() * 0.9), side)), lower.push(at(along + jitter - thickness * (0.4 + random() * 0.9), side));
      }
      fillPolygon(color, [...upper, ...lower.reverse()], `rgba(${band},${0.42 + random() * 0.45})`), along += thickness + random.range(0.01, 0.03);
    }
    for (let index = 0; index < 44; index++) {
      let side = random.range(-1, 1), curve = [at(0, side * 0.6), at(0.4, side), at(1, side * 0.2)];
      strokePath(color, curvePoints(curve[0], curve[1], curve[2], 8), 1, index % 2 ? "rgba(8,24,10,0.14)" : "rgba(170,200,160,0.1)"), strokePath(height, curvePoints(curve[0], curve[1], curve[2], 8), 1.6, grey(index % 2 ? 0.44 : 0.62, 0.6));
    }
    color.restore(), strokePath(color, inner.slice(0, steps + 1), 1.6, "rgba(24,48,22,0.55)"), strokePath(color, inner.slice(steps + 1), 1.6, "rgba(24,48,22,0.55)"), strokePath(height, outline.slice(0, steps + 1), 5, grey(0.4, 0.8)), strokePath(height, outline.slice(steps + 1), 5, grey(0.4, 0.8));
    let tipStart = at(0.965, 0)[0], tipGradient = color.createLinearGradient(tipStart, 0, tipX, 0);
    tipGradient.addColorStop(0, "rgba(150,120,70,0)"), tipGradient.addColorStop(0.6, "rgba(138,104,62,1)"), tipGradient.addColorStop(1, "rgba(90,62,38,1)"), color.fillStyle = tipGradient, color.fillRect(tipStart, slot.y, tipX - tipStart + 8, slot.h);
  }), paintPampas = (slot, seed) => clipSlot(slot, () => {
    let random = seededRng(seed), at = (along, side) => slotPoint(slot, along, side), outline = [];
    fillSlot(color, slot, "#d6c6a2"), fillSlot(height, slot, grey(0.3)), fillSlot(rough, slot, grey(0.96));
    for (let index = 0; index <= 30; index++) {
      let along = 0.1 + 0.86 * index / 30;
      outline.push(at(along, pampasWidth(along) * 0.42));
    }
    for (let index = 30; index >= 0; index--) {
      let along = 0.1 + 0.86 * index / 30;
      outline.push(at(along, -pampasWidth(along) * 0.42));
    }
    fillPolygon(alpha, outline, "#fff"), fillPolygon(height, outline, grey(0.5));
    let COLORS = ["236,226,200", "222,208,174", "204,186,146", "242,236,216", "190,170,128"];
    for (let index = 0; index < 620; index++) {
      let along = Math.pow(random(), 0.8) * 0.84 + 0.1, side = random.sign(), span = random.range(0.07, 0.2), end = Math.min(0.995, along + span), width = pampasWidth(end) * random.range(0.3, 1), strand = curvePoints(at(along, side * 0.02), at(along + span * 0.6, side * width * 0.3), at(end, side * width), 6);
      strokePath(alpha, strand, 2.6 + random() * 1.2, "#fff"), strokePath(color, strand, 1.4 + random() * 1.6, `rgba(${random.pick(COLORS)},${0.55 + random() * 0.45})`), strokePath(height, strand, 2, grey(0.5 + random() * 0.45));
    }
    for (let index = 0; index < 260; index++) {
      let along = random.range(0.12, 0.97), point = at(along, random.range(-1, 1) * pampasWidth(along) * 0.8);
      paintBlot(color, point[0], point[1], 2 + random() * 3, random() < 0.5 ? "250,246,232" : "170,148,104", 0.5);
    }
    let midrib = [at(0, 0), at(0.6, 0)];
    strokePath(alpha, [at(0, 0), at(0.14, 0)], 6, "#fff"), strokeTapered(color, curvePoints(midrib[0], at(0.3, 0), midrib[1], 6), 5, 1.5, "rgb(170,146,98)"), strokePath(height, midrib, 4, grey(0.8));
  }), paintPalmFan = (slot) => clipSlot(slot, () => {
    let random = seededRng(31), centerX = slot.x + slot.w / 2, baseY = slot.y + slot.h - slot.pad, length = Math.min(slot.h - 2 * slot.pad, slot.w / 2 - slot.pad), polar = (angle, radius) => [centerX + Math.sin(angle) * radius, baseY - Math.cos(angle) * radius];
    fillSlot(color, slot, "#cdb98e"), fillSlot(height, slot, grey(0.5)), fillSlot(rough, slot, grey(0.8));
    for (let blade = 0; blade < FAN_BLADES; blade++) {
      let angle = -FAN_HALF_ANGLE + 2 * FAN_HALF_ANGLE * (blade + 0.5) / FAN_BLADES, halfStep = FAN_HALF_ANGLE / FAN_BLADES, reach = length * random.range(0.86, 0.99), shoulder = length * FAN_BASE_RADIUS, base = polar(angle, 0), left = polar(angle - halfStep, shoulder), right = polar(angle + halfStep, shoulder), tip = polar(angle + random.range(-0.02, 0.02), reach);
      fillPolygon(alpha, [base, left, tip, right], "#fff"), fillPolygon(color, [base, left, tip], blade % 2 ? "#d8c89e" : "#cfbd92"), fillPolygon(color, [base, tip, right], blade % 2 ? "#bca97c" : "#c4b084"), fillPolygon(height, [base, left, tip], grey(0.34)), fillPolygon(height, [base, tip, right], grey(0.66));
      for (let crease = 0; crease < 5; crease++) {
        let offset = random.range(-0.8, 0.8);
        strokePath(color, [base, polar(angle + halfStep * offset, shoulder), tip], 0.8, "rgba(120,98,60,0.22)");
      }
      strokePath(color, [base, tip], 1.6, "rgba(150,128,84,0.9)"), strokePath(color, [base, left], 1.2, "rgba(110,90,56,0.5)"), strokePath(height, [base, tip], 2.5, grey(0.9)), paintBlot(color, tip[0], tip[1], 12, "150,116,70", 0.5);
    }
    paintBlot(color, centerX, baseY, 40, "150,124,78", 0.6);
  }), paintMulch = (slot) => clipSlot(slot, () => {
    let random = seededRng(57), centerX = slot.x + slot.w / 2, centerY = slot.y + slot.h / 2, COLORS = ["92,58,34", "108,70,40", "64,42,26", "124,86,52", "78,50,30", "54,36,24"];
    fillSlot(color, slot, "#4a3020"), fillSlot(height, slot, grey(0.2)), fillSlot(rough, slot, grey(0.95)), paintBlot(alpha, centerX, centerY, 86, "255,255,255", 1), alpha.fillStyle = "#fff", alpha.beginPath(), alpha.arc(centerX, centerY, 62, 0, TAU), alpha.fill(), paintBlot(color, centerX, centerY, 120, "30,20,14", 0.9);
    for (let chip = 0; chip < 230; chip++) {
      let outer = chip > 90, angle = random() * TAU, radius = Math.sqrt(random()) * (outer ? 108 : 100), x = centerX + Math.cos(angle) * radius, y = centerY + Math.sin(angle) * radius, size = random.range(7, 19) * (outer ? 1 : 0.8), breadth = size * random.range(0.35, 0.6), turn = random() * Math.PI, sides = 5 + (random() * 3 | 0), outline = [];
      for (let corner = 0; corner < sides; corner++) {
        let angle = corner / sides * TAU + random.range(-0.3, 0.3), scale = random.range(0.75, 1.1), dx = Math.cos(angle) * size * scale, dy = Math.sin(angle) * breadth * scale;
        outline.push([x + dx * Math.cos(turn) - dy * Math.sin(turn), y + dx * Math.sin(turn) + dy * Math.cos(turn)]);
      }
      let rgb = random.pick(COLORS), gradient = color.createLinearGradient(x - size, y - size, x + size, y + size);
      gradient.addColorStop(0, `rgb(${rgb})`), gradient.addColorStop(1, "rgb(40,26,18)"), fillPolygon(alpha, outline, "#fff"), fillPolygon(color, outline, gradient), strokePath(color, [...outline, outline[0]], 1, "rgba(20,12,8,0.6)");
      for (let grainLine = 0; grainLine < 3; grainLine++) {
        let offset = random.range(-0.6, 0.6);
        strokePath(color, [[x - Math.cos(turn) * size * 0.8 - Math.sin(turn) * breadth * offset, y - Math.sin(turn) * size * 0.8 + Math.cos(turn) * breadth * offset], [x + Math.cos(turn) * size * 0.8 - Math.sin(turn) * breadth * offset, y + Math.sin(turn) * size * 0.8 + Math.cos(turn) * breadth * offset]], 0.8, "rgba(160,120,80,0.25)");
      }
      let level = random.range(0.35, 0.95), heightGradient = height.createLinearGradient(x - size, y - size, x + size, y + size);
      heightGradient.addColorStop(0, grey(level)), heightGradient.addColorStop(1, grey(level * 0.55)), fillPolygon(height, outline, heightGradient);
    }
  }), paintPebbles = (slot) => clipSlot(slot, () => {
    let random = seededRng(83), centerX = slot.x + slot.w / 2, centerY = slot.y + slot.h / 2, COLORS = ["214,208,194", "188,180,166", "150,144,134", "228,222,208", "170,160,142", "108,102,94", "200,188,168"];
    fillSlot(color, slot, "#6e6a60"), fillSlot(height, slot, grey(0.12)), fillSlot(rough, slot, grey(0.62)), alpha.fillStyle = "#fff", alpha.beginPath(), alpha.arc(centerX, centerY, 70, 0, TAU), alpha.fill(), paintBlot(color, centerX, centerY, 124, "34,30,26", 0.95);
    let placed = [];
    for (let attempt = 0; attempt < 900 && placed.length < 150; attempt++) {
      let angle = random() * TAU, radius = Math.sqrt(random()) * 112, x = centerX + Math.cos(angle) * radius, y = centerY + Math.sin(angle) * radius, size = random.range(6, 15) * (placed.length < 60 ? 1.15 : 0.75);
      if (placed.some((other) => Math.hypot(other[0] - x, other[1] - y) < (other[2] + size) * 0.82)) continue;
      placed.push([x, y, size]);
      let breadth = size * random.range(0.62, 0.92), turn = random() * Math.PI, rgb = random.pick(COLORS);
      for (let [context, fill] of [[alpha, "#fff"], [color, `rgb(${rgb})`]]) context.fillStyle = fill, context.beginPath(), context.ellipse(x, y, size, breadth, turn, 0, TAU), context.fill();
      color.save(), color.beginPath(), color.ellipse(x, y, size, breadth, turn, 0, TAU), color.clip(), paintBlot(color, x - size * 0.3, y - size * 0.35, size * 1.1, "255,252,244", 0.35), paintBlot(color, x + size * 0.5, y + size * 0.55, size * 1.2, "20,16,12", 0.5);
      for (let speck = 0; speck < 6; speck++) paintBlot(color, x + random.range(-size, size), y + random.range(-breadth, breadth), 1 + random() * 2, random() < 0.5 ? "90,84,76" : "240,236,226", 0.35);
      random() < 0.25 && strokePath(color, [[x - size, y + random.range(-breadth, breadth) * 0.6], [x + size, y + random.range(-breadth, breadth) * 0.6]], 1 + random() * 1.5, "rgba(250,246,236,0.4)"), color.restore(), height.save(), height.translate(x, y), height.rotate(turn), height.scale(1, breadth / size);
      let dome = height.createRadialGradient(0, 0, 0, 0, 0, size);
      dome.addColorStop(0, grey(1)), dome.addColorStop(0.55, grey(0.86)), dome.addColorStop(0.85, grey(0.5)), dome.addColorStop(1, grey(0.14)), height.fillStyle = dome, height.beginPath(), height.arc(0, 0, size, 0, TAU), height.fill(), height.restore(), rough.fillStyle = grey(random() < 0.3 ? 0.36 : 0.6), rough.beginPath(), rough.ellipse(x, y, size, breadth, turn, 0, TAU), rough.fill();
    }
  }), paintMoss = (slot) => clipSlot(slot, () => {
    let random = seededRng(29), noise = makeValueNoise(41), centerX = slot.x + slot.w / 2, centerY = slot.y + slot.h / 2, COLORS = ["74,104,34", "96,124,40", "58,84,28", "118,138,48", "48,70,24", "136,150,62"];
    fillSlot(color, slot, "#44601f"), fillSlot(height, slot, grey(0.2)), fillSlot(rough, slot, grey(0.97));
    for (let index = 0; index < 1500; index++) {
      let angle = random() * TAU, radius = 78 + 34 * noise.fbm(Math.cos(angle) * 1.6 + 5, Math.sin(angle) * 1.6 + 5, 3), distance = Math.sqrt(random()) * radius, x = centerX + Math.cos(angle) * distance, y = centerY + Math.sin(angle) * distance, size = random.range(2.5, 6.5);
      alpha.fillStyle = "#fff", alpha.beginPath(), alpha.arc(x, y, size * 0.9, 0, TAU), alpha.fill(), paintBlot(color, x, y, size * 1.5, random.pick(COLORS), 0.9), paintBlot(color, x - size * 0.3, y - size * 0.3, size * 0.6, "176,190,90", 0.35), paintBlot(height, x, y, size * 1.4, "255,255,255", 0.75);
    }
    for (let index = 0; index < 60; index++) {
      let angle = random() * TAU, radius = Math.sqrt(random()) * 80;
      paintBlot(color, centerX + Math.cos(angle) * radius, centerY + Math.sin(angle) * radius, 8 + random() * 14, random() < 0.5 ? "30,48,16" : "150,150,60", 0.25);
    }
  }), paintStrip = (slot, fill, roughness, paint) => clipSlot(slot, () => {
    fillSlot(color, slot, fill), fillSlot(alpha, slot, "#fff"), fillSlot(height, slot, grey(0.5)), fillSlot(rough, slot, grey(roughness)), paint(seededRng(slot.x + 7), slot);
  }), fillColumn = (context, slot, offset, width, style) => {
    context.fillStyle = style, context.fillRect(slot.x + offset, slot.y, width, slot.h);
  }, strokeRow = (context, slot, random, y, width, style, jitter = 2) => {
    let points = [];
    for (let x = 0; x <= slot.w; x += 16) points.push([slot.x + x, slot.y + y + random.range(-jitter, jitter)]);
    strokePath(context, points, width, style);
  };
  paintStrip(FOLIAGE_SLOTS.bark, "#8b7b67", 0.9, (random, slot) => {
    for (let index = 0; index < 46; index++) paintBlot(color, slot.x + random() * slot.w, slot.y + random() * slot.h, 14 + random() * 40, random.pick(["150,140,124", "96,82,66", "120,104,84", "168,160,146", "86,78,60"]), 0.3, 10 + random() * 20);
    for (let index = 0; index < 40; index++) {
      let y = random() * slot.h;
      strokeRow(color, slot, random, y, 0.8 + random(), `rgba(50,40,30,${0.12 + random() * 0.2})`, 3), strokeRow(height, slot, random, y, 2, grey(0.3, 0.5), 3);
    }
    for (let index = 12 + random() * 30; index < slot.w; index += 34 + random() * 52) fillColumn(color, slot, index, 2.5, "rgba(60,48,36,0.5)"), fillColumn(color, slot, index + 2.5, 2, "rgba(176,164,144,0.5)"), fillColumn(height, slot, index - 1, 6, grey(0.72, 0.8)), fillColumn(height, slot, index + 1, 2, grey(0.3));
    for (let index = 0; index < 150; index++) {
      let x = slot.x + random() * slot.w, y = slot.y + random() * slot.h, length = 4 + random() * 12;
      color.fillStyle = "rgba(190,176,150,0.75)", color.fillRect(x, y, 2, length), color.fillStyle = "rgba(50,40,30,0.4)", color.fillRect(x + 2, y, 1, length), height.fillStyle = grey(0.85), height.fillRect(x - 0.5, y, 3, length);
    }
  }), paintStrip(FOLIAGE_SLOTS.petiole, "#4f7a30", 0.46, (random, slot) => {
    let gradient = color.createLinearGradient(slot.x, 0, slot.x + slot.w, 0);
    gradient.addColorStop(0, "#5a4c2a"), gradient.addColorStop(0.1, "#5e6130"), gradient.addColorStop(0.3, "#4c7430"), gradient.addColorStop(1, "#6c9640"), fillSlot(color, slot, gradient);
    for (let index = 0; index < 26; index++) {
      let y = random() * slot.h;
      strokeRow(color, slot, random, y, 1 + random() * 2, index % 2 ? "rgba(150,190,96,0.16)" : "rgba(14,34,10,0.2)", 1), strokeRow(height, slot, random, y, 3, grey(index % 2 ? 0.66 : 0.36, 0.6), 1);
    }
    for (let index = 0; index < 260; index++) {
      let along = Math.pow(random(), 2.6);
      paintBlot(color, slot.x + along * slot.w * 0.5, slot.y + random() * slot.h, 1.5 + random() * 3, "52,34,18", 0.7 * (1 - along));
    }
    let roughGradient = rough.createLinearGradient(slot.x, 0, slot.x + slot.w, 0);
    roughGradient.addColorStop(0, grey(0.85)), roughGradient.addColorStop(0.25, grey(0.46)), fillSlot(rough, slot, roughGradient);
  }), paintStrip(FOLIAGE_SLOTS.trunk, "#5f7438", 0.62, (random, slot) => {
    for (let x = 0; x < 30; x++) paintBlot(color, slot.x + random() * slot.w, slot.y + random() * slot.h, 10 + random() * 30, random.pick(["84,106,52", "70,86,40", "110,116,60", "96,84,50"]), 0.3);
    let gradient = color.createLinearGradient(slot.x, 0, slot.x + slot.w, 0);
    gradient.addColorStop(0, "rgba(96,74,46,0.85)"), gradient.addColorStop(0.35, "rgba(96,84,48,0.25)"), gradient.addColorStop(1, "rgba(96,84,48,0)"), fillSlot(color, slot, gradient);
    for (let x = 10; x < slot.w; x += 22 + random() * 16) {
      let gradient = color.createLinearGradient(slot.x + x, 0, slot.x + x + 16, 0);
      gradient.addColorStop(0, "rgba(30,40,16,0.5)"), gradient.addColorStop(1, "rgba(30,40,16,0)"), color.fillStyle = gradient, color.fillRect(slot.x + x, slot.y, 16, slot.h), fillColumn(color, slot, x - 3, 3.5, "rgba(176,158,110,0.9)"), fillColumn(color, slot, x - 4, 1, "rgba(70,56,34,0.7)"), fillColumn(height, slot, x - 4, 5, grey(0.82)), fillColumn(height, slot, x + 1, 3, grey(0.3)), fillColumn(rough, slot, x - 3, 4, grey(0.85));
    }
    for (let x = 0; x < 20; x++) {
      let y = random() * slot.h;
      strokeRow(color, slot, random, y, 1, "rgba(20,30,12,0.18)", 2);
    }
  }), paintStrip(FOLIAGE_SLOTS.branch, "#4c3b2d", 0.9, (random, slot) => {
    for (let index = 0; index < 30; index++) paintBlot(color, slot.x + random() * slot.w, slot.y + random() * slot.h, 8 + random() * 26, random.pick(["88,68,50", "50,38,30", "110,90,68", "66,52,42"]), 0.4);
    for (let index = 0; index < 26; index++) {
      let y = random() * slot.h;
      strokeRow(color, slot, random, y, 1, index % 2 ? "rgba(140,116,90,0.25)" : "rgba(20,14,10,0.3)", 2), strokeRow(height, slot, random, y, 2.5, grey(index % 2 ? 0.7 : 0.3, 0.7), 2);
    }
    for (let index = 20; index < slot.w; index += 40 + random() * 40) fillColumn(color, slot, index, 4, "rgba(120,98,74,0.6)"), fillColumn(height, slot, index, 5, grey(0.8, 0.8));
    for (let index = 0; index < 70; index++) paintBlot(color, slot.x + random() * slot.w, slot.y + random() * slot.h, 1.5 + random() * 2, "170,150,120", 0.6);
  }), paintStrip(FOLIAGE_SLOTS.straw, "#c5ab74", 0.8, (random, slot) => {
    for (let index = 0; index < 22; index++) {
      let y = random() * slot.h;
      strokeRow(color, slot, random, y, 1 + random() * 2, index % 2 ? "rgba(232,214,160,0.4)" : "rgba(120,96,54,0.35)", 1), strokeRow(height, slot, random, y, 3, grey(index % 2 ? 0.68 : 0.34, 0.7), 1);
    }
    for (let index = 30; index < slot.w; index += 44) fillColumn(color, slot, index, 3, "rgba(110,88,50,0.6)"), fillColumn(height, slot, index, 4, grey(0.78));
  }), paintStrip(FOLIAGE_SLOTS.dark, "#050505", 1, () => {
  }), paintStrip(FOLIAGE_SLOTS.twig, "#7b6a52", 0.8, (random, slot) => {
    let gradient = color.createLinearGradient(slot.x, 0, slot.x + slot.w, 0);
    gradient.addColorStop(0, "#85745f"), gradient.addColorStop(0.5, "#7a6c4c"), gradient.addColorStop(0.8, "#727a40"), gradient.addColorStop(1, "#7c9044"), fillSlot(color, slot, gradient);
    for (let index = 0; index < 20; index++) paintBlot(color, slot.x + random() * slot.w, slot.y + random() * slot.h, 8 + random() * 22, random.pick(["150,138,116", "90,76,56", "110,110,64"]), 0.3);
    for (let x = 8; x < slot.w; x += 16 + random() * 14) fillColumn(color, slot, x, 2, "rgba(58,44,30,0.6)"), fillColumn(color, slot, x + 2, 1.5, "rgba(190,176,140,0.5)"), fillColumn(height, slot, x - 1, 5, grey(0.78, 0.9)), fillColumn(height, slot, x + 3, 2, grey(0.3));
    for (let x = 0; x < 60; x++) {
      let x = slot.x + random() * slot.w, y = slot.y + random() * slot.h;
      color.fillStyle = "rgba(200,188,160,0.7)", color.fillRect(x, y, 1.5, 3 + random() * 5);
    }
    let roughGradient = rough.createLinearGradient(slot.x, 0, slot.x + slot.w, 0);
    roughGradient.addColorStop(0.5, grey(0.82)), roughGradient.addColorStop(1, grey(0.5)), fillSlot(rough, slot, roughGradient);
  }), paintStrip(FOLIAGE_SLOTS.spear, "#7ea446", 0.42, (random, slot) => {
    let gradient = color.createLinearGradient(slot.x, 0, slot.x + slot.w, 0);
    gradient.addColorStop(0, "#6b9440"), gradient.addColorStop(0.7, "#86ab4a"), gradient.addColorStop(1, "#a4b858"), fillSlot(color, slot, gradient);
    for (let y = 3; y < slot.h; y += 9) strokeRow(color, slot, random, y, 2, "rgba(30,56,16,0.45)", 0.6), strokeRow(color, slot, random, y + 4, 1.6, "rgba(190,220,120,0.3)", 0.6), strokeRow(height, slot, random, y, 3.5, grey(0.2), 0.6), strokeRow(height, slot, random, y + 4.5, 3.5, grey(0.82), 0.6);
  }), paintLeaflet(FOLIAGE_SLOTS.leaflet[0], 11, { base: "#3b6b2b", hi: "#5b8a38", lo: "#44742c", rib: "rgb(150,184,90)" }), paintLeaflet(FOLIAGE_SLOTS.leaflet[1], 12, { base: "#2f5c27", hi: "#4f7e34", lo: "#356428", rib: "rgb(132,170,84)" }), paintLeaflet(FOLIAGE_SLOTS.leaflet[2], 13, { base: "#3a6427", hi: "#5c8436", lo: "#6a7c30", rib: "rgb(150,176,84)", tip: 0.085, wash: ["#8a8a30", 0.12] }), paintLeaflet(FOLIAGE_SLOTS.leaflet[3], 14, { base: "#5d9238", hi: "#86b04a", lo: "#6aa03c", rib: "rgb(190,214,120)" }), paintSansevieria(FOLIAGE_SLOTS.sans[0], 21, { dark: "#274a2b", band: "128,156,124", margin: "#cdb957", mw: 0.2 }), paintSansevieria(FOLIAGE_SLOTS.sans[1], 22, { dark: "#2d5230", band: "146,170,136", margin: "#d6c66c", mw: 0.16 }), paintPampas(FOLIAGE_SLOTS.pampas[0], 41), paintPampas(FOLIAGE_SLOTS.pampas[1], 42), paintFigLeaf(FOLIAGE_SLOTS.fig[0], 61, { base: "#2b4a1d", vein: "168,190,104", mott: "70,112,44", dark: "14,30,10", pet: "#75803e" }), paintFigLeaf(FOLIAGE_SLOTS.fig[1], 62, { base: "#31531f", vein: "176,196,110", mott: "82,122,48", dark: "18,36,12", pet: "#75803e" }), paintFigLeaf(FOLIAGE_SLOTS.fig[2], 63, { base: "#5c8f33", vein: "200,220,130", mott: "128,166,64", dark: "50,90,28", pet: "#93a850", rough: 0.28, soft: 0.8 }), paintFigLeaf(FOLIAGE_SLOTS.fig[3], 64, { base: "#2f4c1c", vein: "170,186,100", mott: "96,116,44", dark: "16,30,10", pet: "#75803e", brown: 3 }), paintPalmFan(FOLIAGE_SLOTS.fan), paintMulch(FOLIAGE_SLOTS.mulch), paintPebbles(FOLIAGE_SLOTS.pebble), paintMoss(FOLIAGE_SLOTS.moss);
  let colorData = color.getImageData(0, 0, FOLIAGE_ATLAS_W, FOLIAGE_ATLAS_H).data, alphaData = alpha.getImageData(0, 0, FOLIAGE_ATLAS_W, FOLIAGE_ATLAS_H).data, heightData = height.getImageData(0, 0, FOLIAGE_ATLAS_W, FOLIAGE_ATLAS_H).data, roughData = rough.getImageData(0, 0, FOLIAGE_ATLAS_W, FOLIAGE_ATLAS_H).data, mapData = new Uint8Array(FOLIAGE_ATLAS_W * FOLIAGE_ATLAS_H * 4), normalData = new Uint8Array(FOLIAGE_ATLAS_W * FOLIAGE_ATLAS_H * 4), slope = 2.6 / 255;
  for (let row = 0; row < FOLIAGE_ATLAS_H; row++) {
    let source = row * FOLIAGE_ATLAS_W * 4, target = (FOLIAGE_ATLAS_H - 1 - row) * FOLIAGE_ATLAS_W * 4, above = Math.max(0, row - 1) * FOLIAGE_ATLAS_W * 4, below = Math.min(FOLIAGE_ATLAS_H - 1, row + 1) * FOLIAGE_ATLAS_W * 4;
    for (let column = 0; column < FOLIAGE_ATLAS_W; column++) {
      let offset = column * 4, left = Math.max(0, column - 1) * 4, right = Math.min(FOLIAGE_ATLAS_W - 1, column + 1) * 4;
      mapData[target + offset] = colorData[source + offset], mapData[target + offset + 1] = colorData[source + offset + 1], mapData[target + offset + 2] = colorData[source + offset + 2], mapData[target + offset + 3] = alphaData[source + offset];
      let dx = (heightData[source + right] - heightData[source + left]) * slope, dy = (heightData[below + offset] - heightData[above + offset]) * slope, invLength = 1 / Math.hypot(dx, dy, 1);
      normalData[target + offset] = (-dx * invLength * 0.5 + 0.5) * 255, normalData[target + offset + 1] = (dy * invLength * 0.5 + 0.5) * 255, normalData[target + offset + 2] = (invLength * 0.5 + 0.5) * 255, normalData[target + offset + 3] = roughData[source + offset];
    }
  }
  let toTexture = (data, srgb) => {
    let texture = new THREE.DataTexture(data, FOLIAGE_ATLAS_W, FOLIAGE_ATLAS_H, THREE.RGBAFormat, THREE.UnsignedByteType);
    return srgb && (texture.colorSpace = THREE.SRGBColorSpace), texture.generateMipmaps = true, texture.minFilter = THREE.LinearMipmapLinearFilter, texture.magFilter = THREE.LinearFilter, texture.anisotropy = 8, texture.needsUpdate = true, texture;
  };
  return DEBUG_ATLAS && typeof window !== "undefined" && (window.__plantAtlas = canvases), { map: toTexture(mapData, true), normalMap: toTexture(normalData, false) };
}
function leafGeometry(slot, length, width, stations, { segW: segments = 2, bend: bend = 0.5, bendPow: bendPower = 1.6, cup: cup = 0.2, cupPow: cupPower = 1, belly: belly = 0, twist: twist = 0, side: side = 0, wave: wave = 0, waveN: waveCount = 3, wavePh: wavePhase = 0, edge: edgeOn = false } = {}) {
  let positions = [], uvs = [], indices = [], rowSize = segments + 1, spineY = 0, spineZ = 0, lastAlong = 0;
  return stations.forEach(([along, halfRatio], row) => {
    let angle = bend * Math.pow(along, bendPower);
    if (row) {
      let middle = (along + lastAlong) / 2, angle = bend * Math.pow(middle, bendPower), step = (along - lastAlong) * length;
      spineY += Math.cos(angle) * step, spineZ += Math.sin(angle) * step;
    }
    lastAlong = along;
    let halfWidth = halfRatio * width / 2, roll = twist * along, cos = Math.cos(roll), sin = Math.sin(roll), normalY = -Math.sin(angle), normalZ = Math.cos(angle), drift = side * length * along * along;
    for (let column = 0; column <= segments; column++) {
      let across = column / segments * 2 - 1, across2 = Math.abs(across), lift = cup * halfWidth * Math.pow(across2, cupPower) - belly * halfWidth * Math.sin(Math.PI * across2) + wave * halfWidth * across2 * Math.sin(along * waveCount * Math.PI + wavePhase + (across > 0 ? 0 : 1.9)), localX = edgeOn ? lift : across * halfWidth * cos - lift * sin, localZ = edgeOn ? across * halfWidth : across * halfWidth * sin + lift * cos, uv = slotUv(slot, along, across * halfRatio);
      positions.push(localX + drift, spineY + normalY * localZ, spineZ + normalZ * localZ), uvs.push(uv[0], uv[1]);
    }
    if (row) for (let column = 0; column < segments; column++) {
      let a = (row - 1) * rowSize + column, b = row * rowSize + column;
      indices.push(a, a + 1, b, a + 1, b + 1, b);
    }
  }), indexedGeometry(positions, uvs, indices);
}
function indexedGeometry(positions, uvs, indices) {
  let geometry = new THREE.BufferGeometry();
  return geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3)), geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2)), geometry.setIndex(indices), geometry.computeVertexNormals(), geometry;
}
function stemGeometry(slot, points, radius, sides = 5, { rep: repeat = 1, u0: u0 = 0, u1: u1 = 1 } = {}) {
  let count = points.length, positions = [], uvs = [], indices = [], tangents = [], arcs = [0];
  for (let index = 0; index < count; index++) tangents.push(points[Math.min(count - 1, index + 1)].clone().sub(points[Math.max(0, index - 1)]).normalize());
  for (let index = 1; index < count; index++) arcs.push(arcs[index - 1] + points[index].distanceTo(points[index - 1]));
  let seed = Math.abs(tangents[0].y) < 0.9 ? vec3(0, 1, 0) : vec3(1, 0, 0), quat = new THREE.Quaternion(), binormal = new THREE.Vector3(), normal = seed.addScaledVector(tangents[0], -seed.dot(tangents[0])).normalize();
  for (let index = 0; index < count; index++) {
    index && (quat.setFromUnitVectors(tangents[index - 1], tangents[index]), normal = normal.clone().applyQuaternion(quat).normalize()), binormal.crossVectors(tangents[index], normal);
    let ratio = arcs[index] / arcs[count - 1], radiusHere = typeof radius == "function" ? radius(ratio) : radius, along = (u0 + (u1 - u0) * ratio) * repeat;
    along -= Math.floor(along / 2) * 2, along > 1 && (along = 2 - along);
    for (let side = 0; side < sides; side++) {
      let angle = side / sides * TAU, cos = Math.cos(angle) * radiusHere, sin = Math.sin(angle) * radiusHere, uv = slotUv(slot, 0.015 + 0.97 * along, (1 - Math.abs(2 * side / sides - 1)) * 1.84 - 0.92);
      positions.push(points[index].x + normal.x * cos + binormal.x * sin, points[index].y + normal.y * cos + binormal.y * sin, points[index].z + normal.z * cos + binormal.z * sin), uvs.push(uv[0], uv[1]);
    }
  }
  for (let ring = 0; ring < count - 1; ring++) for (let side = 0; side < sides; side++) {
    let a = ring * sides + side, b = ring * sides + (side + 1) % sides, c = a + sides, d = b + sides;
    indices.push(a, c, b, b, c, d);
  }
  return indexedGeometry(positions, uvs, indices);
}
function discGeometry(slot, radius, sides = 8) {
  let positions = [0, 0, 0], center = slotUv(slot, 0.5, 0), uvs = [center[0], center[1]], indices = [];
  for (let index = 0; index < sides; index++) {
    let angle = (index + 0.5) / sides * TAU, uv = slotUv(slot, 0.5 + 0.5 * Math.cos(angle), Math.sin(angle));
    positions.push(Math.sin(angle) * radius, 0, Math.cos(angle) * radius), uvs.push(uv[0], uv[1]), indices.push(0, 1 + index, 1 + (index + 1) % sides);
  }
  return indexedGeometry(positions, uvs, indices);
}
function fanGeometry(slot, radius, lift = 0.012, droop = 0.25) {
  let centerX = slot.x + slot.w / 2, baseY = slot.y + slot.h - slot.pad, length = Math.min(slot.h - 2 * slot.pad, slot.w / 2 - slot.pad), positions = [0, 0, 0], uvs = [centerX / FOLIAGE_ATLAS_W, 1 - baseY / FOLIAGE_ATLAS_H], indices = [], columns = FAN_BLADES * 2, rings = [0.34, 1];
  for (let column = 0; column <= columns; column++) {
    let angle = -FAN_HALF_ANGLE + 2 * FAN_HALF_ANGLE * column / columns, odd = column % 2 === 1;
    for (let ring of rings) {
      let reach = ring === 1 ? odd ? 1 : FAN_BASE_RADIUS + 0.04 : ring * (odd ? 1 : 0.9), distance = reach * radius;
      positions.push(Math.sin(angle) * distance, Math.cos(angle) * distance, (odd ? lift : -lift) * reach + droop * radius * reach * reach), uvs.push((centerX + Math.sin(angle) * reach * length) / FOLIAGE_ATLAS_W, 1 - (baseY - Math.cos(angle) * reach * length) / FOLIAGE_ATLAS_H);
    }
  }
  for (let column = 0; column < columns; column++) {
    let angle = 1 + column * 2, odd = angle + 2;
    indices.push(0, odd, angle, angle, odd, angle + 1, odd, odd + 1, angle + 1);
  }
  return indexedGeometry(positions, uvs, indices);
}
var partsBounds = (parts) => {
  let box = new THREE.Box3(), point = new THREE.Vector3();
  for (let { geo: geometry, m: matrix } of parts) {
    let positions = geometry.attributes.position;
    for (let index = 0; index < positions.count; index++) point.fromBufferAttribute(positions, index), matrix && point.applyMatrix4(matrix), box.expandByPoint(point);
  }
  return box;
}, soilDisc = (radius, segments = 20) => new THREE.CircleGeometry(radius, segments).rotateX(-Math.PI / 2);
function definePlanters({ M: materials, def: define, lib: libraryMaterial }) {
  let leafMaterial = () => libraryMaterial("leaf", () => {
    let atlas = makeFoliageAtlas(), material = new THREE.MeshStandardMaterial({ map: atlas.map, normalMap: atlas.normalMap, normalScale: new THREE.Vector2(1, 1), roughness: 1, metalness: 0, alphaTest: 0.5, side: THREE.DoubleSide });
    return material.alphaToCoverage = true, material.onBeforeCompile = (shader) => {
    }, material.customProgramCacheKey = () => "gh-leaf-atlas", material;
  });
  function buildPalm(list, soilY) {
    let material = leafMaterial(), random = seededRng(4107), parts = [], addPart = (geometry, matrix) => parts.push({ geo: geometry, m: matrix || null }), trunks = [[0.06, 20, 0.3, 0.033, 5], [0.064, 150, 0.22, 0.029, 7], [0.06, 262, 0.15, 0.026, 9]].map(([spread, heading, height, radius, lean]) => {
      let angle = heading * LEAF_DEG, direction = vec3(Math.sin(angle), 0, Math.cos(angle)), base = direction.clone().multiplyScalar(spread).setY(soilY - 0.025), axis = UP_AXIS.clone().addScaledVector(direction, Math.tan(lean * LEAF_DEG)).normalize(), top = base.clone().addScaledVector(axis, height + 0.025), points = [];
      for (let ratio = 0; ratio <= 5; ratio++) points.push(base.clone().lerp(top, ratio / 5));
      return addPart(stemGeometry(FOLIAGE_SLOTS.trunk, points, (ratio) => radius * (0.94 + 0.36 * Math.pow(1 - ratio, 2.5)), 7, { u0: 0, u1: 0.4 + height })), { top: top, axis: axis, r: radius };
    }), FRONDS = [[0, 10, 1.9, 7, 80, 2.2, 0.5, 0.1], [0, 148, 1.98, 10, 94, 2, 0.48, 0.3], [0, 285, 1.9, 14, 106, 1.9, 0.47, 0.5], [0, 62, 1.78, 21, 118, 1.8, 0.45, 0.7], [1, 200, 1.84, 12, 98, 2, 0.48, 0.35], [1, 338, 1.76, 18, 112, 1.8, 0.46, 0.6], [1, 115, 1.6, 27, 126, 1.7, 0.44, 0.85], [2, 245, 1.7, 16, 106, 1.9, 0.47, 0.45], [2, 30, 1.56, 25, 122, 1.7, 0.45, 0.78], [2, 172, 1.4, 36, 138, 1.6, 0.42, 1]], addFrond = ([trunk, heading, length, startAngle, endAngle, curve, leafStart, age], young) => {
      let crown = trunks[trunk], angle = heading * LEAF_DEG, direction = vec3(Math.sin(angle), 0, Math.cos(angle)), side = vec3(Math.cos(angle), 0, -Math.sin(angle)), start = crown.top.clone().addScaledVector(crown.axis, -0.03 - Math.max(0, age) * 0.1).addScaledVector(direction, crown.r * 0.5), segments = 10, spine = [start.clone()], point = start.clone(), sway = random.range(-0.12, 0.12);
      for (let index = 1; index <= segments; index++) {
        let ratio = (index - 0.5) / segments, bend = (startAngle + (endAngle - startAngle) * Math.pow(ratio, curve)) * LEAF_DEG;
        point.addScaledVector(UP_AXIS, Math.cos(bend) * length / segments).addScaledVector(direction, Math.sin(bend) * length / segments).addScaledVector(side, sway * ratio * length / segments), spine.push(point.clone());
      }
      addPart(stemGeometry(FOLIAGE_SLOTS.petiole, spine, (index) => 3e-3 + 56e-4 * (1 - index) + 0.012 * Math.pow(Math.max(0, 1 - index / 0.08), 2), 4, { u0: young ? 0.3 : 0, u1: 1 }));
      let sampleSpine = (ratio) => {
        let scaled = ratio * segments, index = Math.min(segments - 1, Math.floor(scaled));
        return [spine[index].clone().lerp(spine[index + 1], scaled - index), spine[index + 1].clone().sub(spine[index]).normalize()];
      }, pairs = young ? 12 : Math.round(15 + 4 * (length - 1.4) / 0.6);
      for (let index = 0; index < pairs; index++) {
        let ratio = (index + 0.5) / pairs, [point, tangent] = sampleSpine(leafStart + (1 - leafStart) * Math.pow(ratio, 0.9) * 0.99), normal = new THREE.Vector3().crossVectors(tangent, side).normalize(), envelope = 0.5 + 0.5 * Math.sin(Math.PI * Math.pow(ratio, 0.7)), leafLength = (young ? 0.27 : 0.41 - 0.05 * age) * (length / 1.9) * envelope * (1 - 0.32 * ratio * ratio * ratio), spreadAngle = (young ? lerp(24, 12, ratio) : lerp(64, 28, Math.pow(ratio, 1.3))) * LEAF_DEG, liftAngle = (young ? 14 : lerp(18, 6, ratio)) * LEAF_DEG;
        for (let sideSign of [-1, 1]) {
          let direction = tangent.clone().multiplyScalar(Math.cos(spreadAngle)).addScaledVector(side, sideSign * Math.sin(spreadAngle) * Math.cos(liftAngle)).addScaledVector(normal, Math.sin(spreadAngle) * Math.sin(liftAngle)).normalize(), droop = young ? random.range(0.1, 0.3) : (0.95 + 0.4 * age) * random.range(0.82, 1.18) * clamp(1 + direction.y * 0.7, 0.3, 1.25), shade = young ? 3 : age > 0.75 ? random() < 0.45 ? 2 : 1 : random() < 0.06 ? 2 : random() < 0.5 ? 0 : 1, leaflet = leafGeometry(FOLIAGE_SLOTS.leaflet[shade], leafLength * random.range(0.93, 1.05), 0.048 * (0.72 + 0.28 * envelope), index >= pairs - 5 ? LEAFLET_TIP_CARD : LEAFLET_CARD, { segW: 2, bend: droop, bendPow: 1.5, cup: young ? 0.7 : 0.42, twist: sideSign * random.range(-0.3, 0.12) });
          addPart(leaflet, frameMatrix(point.clone().addScaledVector(normal, 2e-3), direction, vec3(0, -1, 0).addScaledVector(normal, -0.35)));
        }
      }
    };
    FRONDS.forEach((frond) => addFrond(frond, false)), addFrond([1, 60, 1.5, 3, 24, 1.5, 0.56, -0.2], true);
    for (let [trunk, heading, height, lean] of [[0, 215, 1, 5], [2, 320, 0.62, 9]]) {
      let crown = trunks[trunk], angle = heading * LEAF_DEG, direction = vec3(Math.sin(angle), 0, Math.cos(angle)), points = [];
      for (let index = 0; index <= 6; index++) {
        let ratio = index / 6;
        points.push(crown.top.clone().addScaledVector(crown.axis, -0.03).addScaledVector(UP_AXIS, height * ratio).addScaledVector(direction, Math.tan(lean * LEAF_DEG) * height * ratio * (0.5 + 0.5 * ratio)));
      }
      addPart(stemGeometry(FOLIAGE_SLOTS.spear, points, (index) => 12e-4 + 75e-4 * Math.pow(1 - index, 0.7), 5));
    }
    let bounds = partsBounds(parts), fit = [2.44 / (bounds.max.x - bounds.min.x), (2.195 - soilY) / (bounds.max.y - soilY), 2.54 / (bounds.max.z - bounds.min.z)];
    DEBUG_ATLAS && console.log("palm fit", fit.map((geometry) => geometry.toFixed(3)).join(" "), "bbox", [bounds.min.x, bounds.max.x, bounds.min.z, bounds.max.z, bounds.max.y].map((geometry) => geometry.toFixed(2)).join(" "));
    let matrix = new THREE.Matrix4().makeTranslation(0, soilY, 0).multiply(new THREE.Matrix4().makeScale(fit[0], fit[1], fit[2])).multiply(new THREE.Matrix4().makeTranslation(0, -soilY, 0));
    for (let { geo: geometry, m: partMatrix4 } of parts) list.addM(geometry, material, partMatrix4 ? matrix.clone().multiply(partMatrix4) : matrix, true);
    list.add(discGeometry(FOLIAGE_SLOTS.mulch, 0.1), material, [0, soilY + 4e-3, 0], [0, 0.4, 0], null, true);
    for (let index = 0; index < 6; index++) {
      let angle = index / 6 * TAU + 0.3;
      list.add(discGeometry(FOLIAGE_SLOTS.mulch, 0.098), material, [Math.sin(angle) * 0.132, soilY + 1e-3 + index % 3 * 25e-4, Math.cos(angle) * 0.132], [0, index * 1.9, 0], [1, 1, index % 2 ? -1 : 1], true);
    }
    for (let index = 0; index < 6; index++) {
      let angle = (index + 0.5) / 6 * TAU + 0.3;
      list.add(discGeometry(FOLIAGE_SLOTS.mulch, 0.05), material, [Math.sin(angle) * 0.183, soilY + 6e-3, Math.cos(angle) * 0.183], [0, index * 2.7, 0], null, true);
    }
  }
  function buildFig(list, soilY) {
    let material = leafMaterial(), random = seededRng(2311), parts = [], addPart = (geometry, matrix) => parts.push({ geo: geometry, m: matrix || null }), trunk = splinePoints([[0, soilY - 0.03, 0], [3e-3, soilY + 0.06, 2e-3], [0.02, 0.68, 0.014], [0.024, 0.92, -6e-3], [4e-3, 1.1, -0.016], [0, 1.2, -8e-3]], 15), trunkRadius = (geometry) => 0.0165 + 65e-4 * (1 - geometry) + 0.02 * Math.exp(-geometry * 34);
    addPart(stemGeometry(FOLIAGE_SLOTS.bark, trunk, trunkRadius, 8, { rep: 2 }));
    for (let root = 0; root < 5; root++) {
      let angle = root * 1.26 + 0.5 + random.range(-0.2, 0.2), direction = vec3(Math.sin(angle), 0, Math.cos(angle)), reach = random.range(0.07, 0.11), points = splinePoints([vec3(0, soilY + 0.035, 0).addScaledVector(direction, 0.012), vec3(0, soilY + 0.014, 0).addScaledVector(direction, reach * 0.5), vec3(0, soilY - 0.012, 0).addScaledVector(direction, reach)], 4);
      addPart(stemGeometry(FOLIAGE_SLOTS.bark, points, (ratio) => lerp(0.014, 5e-3, ratio), 5, { u0: 0.1, u1: 0.3 }));
    }
    [[1, 40, 0.035, 0.4, 13], [0.9, 35, 0.25, 0.3, 10], [0.84, 160, 0.27, 0.25, 10], [0.95, 275, 0.23, 0.33, 10]].forEach(([at, heading, spread, rise, leaves], branch) => {
      let angle = heading * LEAF_DEG, direction = vec3(Math.sin(angle), 0, Math.cos(angle)), start = trunk[Math.round(at * 15)].clone(), points = branch === 0 ? splinePoints([start, start.clone().addScaledVector(UP_AXIS, rise * 0.5).addScaledVector(direction, spread), start.clone().addScaledVector(UP_AXIS, rise)], 7) : splinePoints([start, start.clone().addScaledVector(direction, spread * 0.62).addScaledVector(UP_AXIS, rise * 0.3), start.clone().addScaledVector(direction, spread).addScaledVector(UP_AXIS, rise)], 7), radiusAt = (ratio) => lerp(branch === 0 ? 0.0155 : 0.0125, 65e-4, ratio);
      addPart(stemGeometry(FOLIAGE_SLOTS.twig, points, radiusAt, 6, { u0: branch === 0 ? 0.25 : 0.1, u1: 1 }));
      let sampleBranch = (ratio) => {
        let scaled = ratio * 7, index = Math.min(6, Math.floor(scaled));
        return [points[index].clone().lerp(points[index + 1], scaled - index), points[index + 1].clone().sub(points[index]).normalize()];
      };
      for (let leaf = 0; leaf < leaves; leaf++) {
        let ratio = leaf / (leaves - 1), along = 0.16 + 0.84 * Math.pow(ratio, 0.85), [point, tangent] = sampleBranch(along), isTip = leaf >= leaves - 1, isLow = branch > 0 && leaf < 2, normal = new THREE.Vector3().crossVectors(tangent, Math.abs(tangent.y) < 0.95 ? UP_AXIS : vec3(1, 0, 0)).normalize(), binormal = new THREE.Vector3().crossVectors(tangent, normal), phase = leaf * 2.39996 + branch * 1.7, outward = normal.multiplyScalar(Math.cos(phase)).addScaledVector(binormal, Math.sin(phase)), pitch = (isTip ? 10 : isLow ? random.range(108, 128) : lerp(92, 34, Math.pow(ratio, 0.8)) + random.range(-8, 8)) * LEAF_DEG, direction = tangent.clone().multiplyScalar(Math.cos(pitch)).addScaledVector(outward, Math.sin(pitch));
        direction.y -= 0.22 * (1 - ratio) * (isTip ? 0 : 1), direction.normalize();
        let size = isTip ? random.range(0.16, 0.2) : lerp(0.37, 0.27, ratio) * random.range(0.88, 1.1), variant = isTip || leaf === leaves - 2 && random() < 0.7 ? 2 : random() < 0.34 - 0.3 * ratio ? 3 : random() < 0.5 ? 0 : 1, blade = leafGeometry(FOLIAGE_SLOTS.fig[variant], size, size * (320 / 448), FIG_CARD, { segW: 4, bend: isTip ? 0.1 : random.range(0.25, 0.5) + 0.35 * (1 - ratio), bendPow: 1.5, cup: isTip ? -0.7 : -random.range(0.16, 0.3), belly: 0.07, twist: random.range(-0.22, 0.22), wave: isTip ? 0.04 : random.range(0.08, 0.15), waveN: 4.5, wavePh: random() * 6 });
        addPart(blade, frameMatrix(point.clone().addScaledVector(outward, radiusAt(along) * 0.8), direction, tangent.clone().multiplyScalar(-1).addScaledVector(UP_AXIS, -0.15)));
      }
      let [tip, tipDirection] = sampleBranch(1);
      addPart(stemGeometry(FOLIAGE_SLOTS.branch, [tip.clone(), tip.clone().addScaledVector(tipDirection, 0.022), tip.clone().addScaledVector(tipDirection, 0.05)], (ratio) => 62e-4 * (1 - ratio) + 6e-4, 4, { u0: 0.2, u1: 0.5 }));
    });
    let foliage = parts.slice(6), bounds = partsBounds(foliage), fit = Math.min(0.86 / (bounds.max.x - bounds.min.x), 0.86 / (bounds.max.z - bounds.min.z), 1.15);
    DEBUG_ATLAS && console.log("fig fit", fit.toFixed(3), ((1.845 - soilY) / (bounds.max.y - soilY)).toFixed(3), "bbox", [bounds.min.x, bounds.max.x, bounds.min.z, bounds.max.z, bounds.max.y].map((geometry) => geometry.toFixed(2)).join(" "));
    let matrix = new THREE.Matrix4().makeTranslation(0, soilY, 0).multiply(new THREE.Matrix4().makeScale(fit, (1.845 - soilY) / (bounds.max.y - soilY), fit)).multiply(new THREE.Matrix4().makeTranslation(0, -soilY, 0));
    for (let { geo: geometry, m: partMatrix4 } of parts) list.addM(geometry, material, partMatrix4 ? matrix.clone().multiply(partMatrix4) : matrix, true);
    for (let [x, z, radius, yaw] of [[0.09, 0.05, 0.085, 0.3], [-0.08, 0.08, 0.075, 2.1], [-0.07, -0.09, 0.09, 4], [0.1, -0.08, 0.07, 5.2], [0, 0.13, 0.055, 1.2], [-0.135, -0.01, 0.05, 3.3]]) list.add(discGeometry(FOLIAGE_SLOTS.moss, radius), material, [x, soilY + 4e-3 + radius * 0.03, z], [0, yaw, 0], null, true);
  }
  function buildSansevieria(list, soilY) {
    let material = leafMaterial(), random = seededRng(913), parts = [];
    [[-0.288, 6e-3, 9], [0.022, -0.016, 8], [0.292, 0.01, 9]].forEach(([x, z, count], clump) => {
      for (let leaf = 0; leaf < count; leaf++) {
        let ratio = leaf / (count - 1), angle = leaf * 2.39996 + clump * 1.9, direction = vec3(Math.sin(angle), 0, Math.cos(angle) * 0.7).normalize(), spread = lerp(0.095, 0.014, Math.pow(ratio, 0.8)) * random.range(0.85, 1.15), isTip = leaf === count - 1, base = vec3(x + direction.x * spread, soilY - 0.012, z + direction.z * spread * 0.62), lean = lerp(0.26, 0.03, ratio) * random.range(0.6, 1.2) * (Math.abs(direction.z) > 0.6 ? 0.55 : 1), length = isTip ? random.range(0.3, 0.42) : lerp(0.5, 0.96, Math.pow(ratio, 0.6)) * random.range(0.86, 1.04), width = (isTip ? 0.05 : lerp(0.088, 0.07, ratio) * random.range(0.92, 1.08)) / 0.9, blade = leafGeometry(FOLIAGE_SLOTS.sans[(leaf + clump) % 2], length, width, SANSEVIERIA_CARD, { segW: 4, bend: random.range(0.04, 0.22), bendPow: 1.4, cup: isTip ? -1.1 : -random.range(0.35, 0.6), cupPow: 2, twist: random.sign() * random.range(0.35, 1.25), side: random.range(-0.035, 0.035) });
        parts.push({ geo: blade, m: frameMatrix(base, UP_AXIS.clone().addScaledVector(direction, Math.tan(lean)), direction) });
      }
    });
    let bounds = partsBounds(parts);
    DEBUG_ATLAS && console.log("snake fit", ((1.395 - soilY) / (bounds.max.y - soilY)).toFixed(3), "bbox", [bounds.min.x, bounds.max.x, bounds.min.z, bounds.max.z, bounds.max.y].map((geometry) => geometry.toFixed(2)).join(" "));
    let matrix = new THREE.Matrix4().makeTranslation(0, soilY, 0).multiply(new THREE.Matrix4().makeScale(1, (1.395 - soilY) / (bounds.max.y - soilY), 1)).multiply(new THREE.Matrix4().makeTranslation(0, -soilY, 0));
    for (let { geo: geometry, m: partMatrix4 } of parts) list.addM(geometry, material, matrix.clone().multiply(partMatrix4), true);
  }
  define("planter", (options) => (options.variant | 0) % 3, (list, options) => {
    let variant = (options.variant | 0) % 3;
    if (variant === 0) return list.add(creaseByAngle(latheGeometry([[0.16, 0], [0.172, 4e-3], [0.172, 0.02], [0.18, 0.03], [0.212, 0.19], [0.238, 0.35], [0.258, 0.49], [0.27, 0.503], [0.2725, 0.518], [0.266, 0.531], [0.25, 0.535], [0.24, 0.528], [0.235, 0.47]], 28), 40), materials.ceramicBlack), list.add(creaseByAngle(latheGeometry([[0.2, 0], [0.216, 7e-3], [0.222, 0.026], [0.214, 0.0275], [0.206, 0.011], [0.17, 0.011]], 28), 40), materials.ceramicBlack), list.add(soilDisc(0.237), materials.soil, [0, 0.482, 0]), buildPalm(list, 0.485), makePropInfo("planter", [2.5, 2.2, 2.6], { surf: "ceramic", mass: 45, colliders: [makeCollider(-0.26, 0, -0.26, 0.26, 0.56, 0.26)] });
    if (variant === 1) return list.add(creaseByAngle(latheGeometry([[0.162, 0], [0.168, 4e-3], [0.168, 0.014], [0.19, 0.022], [0.208, 0.04], [0.215, 0.07], [0.215, 0.392], [0.214, 0.404], [0.208, 0.412], [0.199, 0.409], [0.195, 0.398], [0.195, 0.36]], 28), 40), materials.ceramicWhite), list.add(creaseByAngle(latheGeometry([[0.205, 0], [0.229, 6e-3], [0.236, 0.026], [0.2335, 0.031], [0.228, 0.031], [0.2225, 0.014], [0.19, 0.012]], 28), 40), materials.ceramicWhite), list.add(soilDisc(0.196), materials.soil, [0, 0.373, 0]), buildFig(list, 0.375), makePropInfo("planter", [0.9, 1.85, 0.9], { surf: "ceramic", mass: 30, colliders: [makeCollider(-0.22, 0, -0.22, 0.22, 0.45, 0.22)] });
    list.add(sweepProfile([[2e-3, 0], [0, 2e-3], [0, 0.027], [3e-3, 0.03]], roundedRectPath(0.86, 0.26, 8e-3, 0, 3), { profClosed: false }), materials.brass), list.add(sweepProfile([[0.02, 0.03], [4e-3, 0.03], [0, 0.034], [0, 0.445], [4e-3, 0.45], [0.013, 0.45], [0.016, 0.447], [0.016, 0.43]], roundedRectPath(0.9, 0.3, 0.022, 0, 4), { profClosed: false }), materials.ceramicBlack), list.add(sweepProfile([[8e-4, 0.396], [-12e-4, 0.3975], [-12e-4, 0.4045], [8e-4, 0.406]], roundedRectPath(0.9, 0.3, 0.022, 0, 4), { profClosed: false }), materials.brass), list.add(new THREE.PlaneGeometry(0.87, 0.27).rotateX(-Math.PI / 2), materials.soil, [0, 0.444, 0]);
    let atlas = leafMaterial(), random = seededRng(5);
    for (let index = 0; index < 9; index++) list.add(discGeometry(FOLIAGE_SLOTS.pebble, 0.125), atlas, [(index - 4) * 0.076 + random.range(-0.01, 0.01), 0.4465 + index % 3 * 22e-4, random.range(-6e-3, 6e-3)], [0, random() * TAU, 0], [1, 1, index % 2 ? -1 : 1], true);
    for (let index of [-1, 1]) for (let side of [-1, 1]) list.add(discGeometry(FOLIAGE_SLOTS.pebble, 0.062), atlas, [index * 0.366, 0.4475, side * 0.068], [0, random() * TAU, 0], null, true);
    return buildSansevieria(list, 0.447), makePropInfo("planter", [0.9, 1.4, 0.36], { surf: "ceramic", mass: 40, colliders: [makeCollider(-0.45, 0, -0.15, 0.45, 0.5, 0.15)] });
  }), define("vase", (options) => (options.variant | 0) % 3, (list, options) => {
    let variant = (options.variant | 0) % 3, info = { surf: "ceramic", dynamic: true, mass: 3, breakable: "ceramic" };
    if (variant === 0) return list.add(creaseByAngle(latheGeometry([[0, 0], [0.069, 0], [0.072, 3e-3], [0.072, 0.011], [0.066, 0.017], [0.058, 0.024], [0.064, 0.05], [0.086, 0.095], [0.112, 0.15], [0.13, 0.205], [0.135, 0.25], [0.129, 0.3], [0.11, 0.35], [0.082, 0.395], [0.058, 0.43], [0.0465, 0.455], [0.0445, 0.472], [0.05, 0.488], [0.059, 0.498], [0.0575, 0.5], [0.0525, 0.4985], [0.046, 0.488], [0.04, 0.47], [0.041, 0.452], [0.045, 0.44]], 24), 40), materials.ceramicWhite), list.add(soilDisc(0.047, 12), materials.rubber, [0, 0.44, 0]), makePropInfo("vase", [0.27, 0.5, 0.27], info);
    if (variant === 1) return list.add(creaseByAngle(latheGeometry([[0, 0], [0.06, 0], [0.064, 4e-3], [0.062, 0.012], [0.086, 0.036], [0.118, 0.074], [0.14, 0.115], [0.15, 0.16], [0.146, 0.205], [0.128, 0.245], [0.1, 0.273], [0.074, 0.289], [0.069, 0.296], [0.069, 0.311], [0.0735, 0.317], [0.071, 0.32], [0.063, 0.317], [0.059, 0.302], [0.063, 0.28]], 24), 40), materials.ceramicBlack), list.add(creaseByAngle(latheGeometry([[0.0685, 0.292], [0.0765, 0.2935], [0.078, 0.297], [0.0755, 0.3025], [0.078, 0.308], [0.0745, 0.3125], [0.0685, 0.3125]], 24), 36), materials.brass), list.add(soilDisc(0.066, 12), materials.rubber, [0, 0.28, 0]), makePropInfo("vase", [0.3, 0.32, 0.3], info);
    list.add(creaseByAngle(latheGeometry([[0, 0], [0.074, 0], [0.08, 4e-3], [0.08, 0.014], [0.076, 0.02], [0.086, 0.06], [0.094, 0.13], [0.096, 0.2], [0.091, 0.28], [0.079, 0.36], [0.064, 0.44], [0.05, 0.51], [0.041, 0.57], [0.0375, 0.62], [0.0385, 0.66], [0.0445, 0.685], [0.051, 0.697], [0.0495, 0.7], [0.044, 0.699], [0.038, 0.688], [0.032, 0.66], [0.032, 0.62]], 20), 40), materials.terracotta);
    let material = leafMaterial(), random = seededRng(5);
    list.add(discGeometry(FOLIAGE_SLOTS.dark, 0.034, 10), material, [0, 0.62, 0], null, null, true);
    let addStem = (slot, x, z, points, radius0, radius1, sides = 3, segments = 8) => {
      let curve = splinePoints([vec3(x, 0.6, z), ...points.map((point) => vec3(point[0], point[1], point[2]))], segments);
      return list.addM(stemGeometry(slot, curve, (point) => lerp(radius0, radius1, point), sides, { rep: 2 }), material, null, true), curve;
    };
    for (let [x, z, leanX, leanZ, top, length, variant] of [[-4e-3, -8e-3, -0.03, -0.035, 0.86, 0.44, 0], [0.012, 4e-3, 0.1, 0.02, 0.8, 0.4, 1], [-0.012, 8e-3, -0.12, 0.04, 0.74, 0.36, 0]]) {
      let stem = addStem(FOLIAGE_SLOTS.straw, x, z, [[x + leanX * 0.25, 0.72, z + leanZ * 0.25], [leanX * 0.75, top, leanZ * 0.75], [leanX * 0.82, top + 0.03, leanZ * 0.82]], 34e-4, 24e-4, 4, 5), tip = stem[stem.length - 2], direction = stem[stem.length - 1].clone().sub(stem[stem.length - 3]).normalize(), facing = vec3(leanX, -0.05, leanZ).normalize();
      for (let side = 0; side < 2; side++) list.addM(leafGeometry(FOLIAGE_SLOTS.pampas[(variant + side) % 2], length, 0.125, PAMPAS_CARD, { segW: 2, bend: 0.55 + variant * 0.12, bendPow: 1.7, cup: side ? 0.12 : 0.22, edge: side === 1 }), material, frameMatrix(tip, direction, facing), true);
    }
    for (let [x, z, leanX, height, leanZ, size, yaw] of [[0.016, -4e-3, 0.13, 0.84, 0.07, 0.115, 0.5], [-0.016, -2e-3, -0.125, 0.78, -0.06, 0.1, -0.7]]) {
      let stem = addStem(FOLIAGE_SLOTS.straw, x, z, [[x + leanX * 0.2, 0.7, z + leanZ * 0.2], [leanX * 0.8, height - 0.06, leanZ * 0.8], [leanX, height, leanZ]], 3e-3, 2e-3, 3, 5), direction = stem[stem.length - 1].clone().sub(stem[stem.length - 2]).normalize().lerp(UP_AXIS, 0.35).normalize();
      list.addM(fanGeometry(FOLIAGE_SLOTS.fan, size, 8e-3, 0.22), material, frameMatrix(stem[stem.length - 1], direction, vec3(Math.sin(yaw), -0.2, Math.cos(yaw))), true);
    }
    for (let [x, z, points] of [[6e-3, 0.012, [[0.03, 0.76, 0.03], [0.1, 0.9, 0.01], [0.13, 1.03, -0.05], [0.19, 1.14, -0.03]]], [-8e-3, -0.012, [[-0.03, 0.78, -0.03], [-0.06, 0.94, -0.07], [-0.14, 1.02, -0.04], [-0.19, 1.07, -0.09]]], [2e-3, -0.014, [[0.02, 0.8, -0.04], [0, 0.98, -0.09], [0.05, 1.12, -0.08], [0.04, 1.27, -0.11]]], [-0.01, 0.01, [[-0.04, 0.74, 0.04], [-0.05, 0.86, 0.09], [-0.1, 0.95, 0.1], [-0.09, 1.04, 0.13]]]]) {
      let stem = addStem(FOLIAGE_SLOTS.branch, x, z, points, 42e-4, 12e-4, 3, 9);
      for (let [node, side] of [[4, 1], [6, -1]]) {
        let point = stem[node], tangent = stem[node + 1].clone().sub(stem[node - 1]).normalize(), outward = new THREE.Vector3().crossVectors(tangent, vec3(0.3, 0.2, 1)).normalize().multiplyScalar(side), length = random.range(0.1, 0.17), twig = splinePoints([point, point.clone().addScaledVector(tangent, length * 0.4).addScaledVector(outward, length * 0.35), point.clone().addScaledVector(tangent, length * 0.75).addScaledVector(outward, length * 0.5).addScaledVector(UP_AXIS, length * 0.25)], 4);
        list.addM(stemGeometry(FOLIAGE_SLOTS.branch, twig, (ratio) => lerp(22e-4, 8e-4, ratio), 3, { u0: 0.3, u1: 0.8 }), material, null, true);
      }
    }
    return makePropInfo("vase", [0.45, 1.3, 0.3], { ...info, mass: 4 });
  });
}
var PI_E = Math.PI, QUARTER_PI2 = PI_E / 2, sin = Math.sin, cos = Math.cos, degrees = (name) => name * PI_E / 180, DETAIL_ATLAS_W = 2048, DETAIL_ATLAS_H = 1024, DETAIL_SLOTS = { dial: [0, 0, 448, 448], ind: [0, 448, 448, 240], btnUp: [0, 688, 96, 96], btnDn: [96, 688, 96, 96], plq: [192, 688, 256, 96], name: [0, 784, 448, 56], rbadge: [0, 840, 224, 48], crest: [224, 840, 224, 96], cbadge: [0, 888, 160, 56], lock: [0, 944, 128, 80], burl: [448, 0, 512, 832], cloth: [960, 0, 256, 256], back: [960, 256, 384, 512], zip: [1216, 0, 256, 32], stitch: [1216, 40, 256, 16], satin: [1216, 80, 48, 48], feltRed: [1264, 80, 48, 48], steel: [1312, 80, 48, 48], copper: [1360, 80, 48, 48], feltWhite: [1408, 80, 48, 48], darkWood: [1456, 80, 48, 48], slot: [1504, 80, 48, 48], grey: [1552, 80, 48, 48], tri: [1232, 160, 32, 32], bi: [1312, 160, 32, 32], wound: [1392, 160, 32, 32], tag: [1344, 256, 160, 256], st1: [1504, 256, 224, 224], st2: [1728, 256, 304, 192], st3: [1504, 480, 240, 272] }, detailUv = (name, inset = 0) => {
  let [x, y, width, height] = DETAIL_SLOTS[name];
  return atlasUv(x + inset, y + inset, width - 2 * inset, height - 2 * inset, DETAIL_ATLAS_W, DETAIL_ATLAS_H);
};
function makeDetailAtlas() {
  let canvas = makeCanvas(DETAIL_ATLAS_W, DETAIL_ATLAS_H), color = canvas.getContext("2d"), surfaceCanvas = makeCanvas(DETAIL_ATLAS_W / 2, DETAIL_ATLAS_H / 2), surface = surfaceCanvas.getContext("2d");
  surface.scale(0.5, 0.5);
  let bumpCanvas = makeCanvas(DETAIL_ATLAS_W / 2, DETAIL_ATLAS_H / 2), bump = bumpCanvas.getContext("2d");
  bump.scale(0.5, 0.5);
  let packSurface = (roughness, metalness) => `rgb(0,${roughness * 255 | 0},${metalness * 255 | 0})`, grey = (roughness) => `rgb(${roughness},${roughness},${roughness})`;
  color.fillStyle = "#777", color.fillRect(0, 0, DETAIL_ATLAS_W, DETAIL_ATLAS_H), surface.fillStyle = packSurface(0.6, 0), surface.fillRect(0, 0, DETAIL_ATLAS_W, DETAIL_ATLAS_H), bump.fillStyle = grey(128), bump.fillRect(0, 0, DETAIL_ATLAS_W, DETAIL_ATLAS_H);
  let random = seededRng(4711), SANS = 'Bahnschrift, "Segoe UI", Arial, sans-serif', SERIF = '"Palatino Linotype", "Book Antiqua", Georgia, serif', font = (name, fill = 600, rough = SANS, metal = "") => `${metal} ${fill} ${name}px ${rough}`, paintSlot = (name, fill, rough, metal) => {
    let [x, y, width, height] = DETAIL_SLOTS[name];
    return color.fillStyle = fill, color.fillRect(x, y, width, height), surface.fillStyle = packSurface(rough, metal), surface.fillRect(x, y, width, height), [x, y, width, height];
  }, paintLayers = (fill, rough, metal, draw, level) => {
    color.fillStyle = color.strokeStyle = fill, draw(color), surface.fillStyle = surface.strokeStyle = packSurface(rough, metal), draw(surface), level !== void 0 && (bump.fillStyle = bump.strokeStyle = grey(level), draw(bump));
  }, textAt = (text, x, y, fontSpec, spacing = 0) => (context) => {
    context.font = fontSpec, context.textAlign = "center", context.textBaseline = "middle", "letterSpacing" in context && (context.letterSpacing = spacing + "px"), context.fillText(text, x + spacing / 2, y), "letterSpacing" in context && (context.letterSpacing = "0px");
  }, arcText = (context, text, cx, cy, radius, angle, fontSpec) => {
    context.save(), context.translate(cx + cos(angle) * radius, cy + sin(angle) * radius), context.rotate(angle + QUARTER_PI2), context.font = fontSpec, context.textAlign = "center", context.textBaseline = "middle", context.fillText(text, 0, 0), context.restore();
  }, speckle = (x, y, width, height, count, fillColor, alpha, size = 1.5) => {
    for (let index = 0; index < count; index++) color.fillStyle = fillColor, color.globalAlpha = alpha * random(), color.fillRect(x + random() * width, y + random() * height, 0.5 + random() * size, 0.5 + random() * size);
    color.globalAlpha = 1;
  };
  {
    let [x, y, size] = paintSlot("dial", "#22130a", 0.3, 0), cx = x + size / 2, cy = y + size / 2, radius = size / 2 - 6, glow = color.createRadialGradient(cx, cy + 40, 10, cx, cy, radius);
    glow.addColorStop(0, "#ffe6b0"), glow.addColorStop(0.55, "#ffc878"), glow.addColorStop(1, "#e58a34"), color.fillStyle = glow, color.beginPath(), color.arc(cx, cy, radius, 0, TAU), color.fill();
    let INK = "#2a1405", RED = "#8a1a08", startAngle = PI_E * 0.78, endAngle = PI_E * 2.22, angleAt = (value) => startAngle + (endAngle - startAngle) * value;
    color.strokeStyle = INK, color.fillStyle = INK, color.lineCap = "butt";
    for (let [ring, width] of [[radius - 8, 3], [radius - 62, 1.5], [radius - 118, 1.5], [70, 2]]) color.lineWidth = width, color.beginPath(), color.arc(cx, cy, ring, 0, TAU), color.stroke();
    for (let value = 0; value <= 110; value++) {
      let angle = angleAt(value / 110), tickEnd = radius - (value % 10 === 0 ? 40 : value % 5 === 0 ? 31 : 24);
      color.lineWidth = value % 10 === 0 ? 3 : 1.6, color.beginPath(), color.moveTo(cx + cos(angle) * (radius - 12), cy + sin(angle) * (radius - 12)), color.lineTo(cx + cos(angle) * tickEnd, cy + sin(angle) * tickEnd), color.stroke();
    }
    ["55", "60", "70", "80", "100", "120", "140", "160"].forEach((label, index) => arcText(color, label, cx, cy, radius - 51, angleAt(0.02 + index * 0.137), font(21, 700))), color.strokeStyle = RED, color.fillStyle = RED;
    for (let value = 0; value <= 60; value++) {
      let angle = angleAt(value / 60);
      color.lineWidth = value % 5 === 0 ? 2.4 : 1.2, color.beginPath(), color.moveTo(cx + cos(angle) * (radius - 66), cy + sin(angle) * (radius - 66)), color.lineTo(cx + cos(angle) * (radius - (value % 5 === 0 ? 82 : 74)), cy + sin(angle) * (radius - (value % 5 === 0 ? 82 : 74))), color.stroke();
    }
    ["6", "7", "9", "11", "13", "15", "18"].forEach((label, index) => arcText(color, label, cx, cy, radius - 98, angleAt(0.04 + index * 0.153), font(17, 700))), color.fillStyle = INK, ["PARIS", "ROMA", "WIEN", "LISBOA", "CAIRO", "OSLO", "RIO"].forEach((label, index) => arcText(color, label, cx, cy, radius - 134, angleAt(0.05 + index * 0.15), font(12, 700))), arcText(color, "KC", cx, cy, radius - 51, PI_E * 0.5 + 0.34, font(13, 700)), color.fillStyle = RED, arcText(color, "MC", cx, cy, radius - 98, PI_E * 0.5 + 0.42, font(12, 700)), color.fillStyle = INK, textAt("Vespera", cx, cy + 112, font(30, 600, SERIF, "italic"))(color), textAt("SUPERHETERODYNE", cx, cy + 140, font(10, 700), 2)(color);
    let shade = color.createRadialGradient(cx, cy, radius * 0.55, cx, cy, radius);
    shade.addColorStop(0, "rgba(60,20,0,0)"), shade.addColorStop(1, "rgba(60,20,0,0.42)"), color.fillStyle = shade, color.beginPath(), color.arc(cx, cy, radius, 0, TAU), color.fill();
  }
  {
    let [x, y, width, height] = paintSlot("ind", "#070605", 0.28, 0), cx = x + width / 2, cy = y + height - 18, AMBER = "#ffb055";
    color.strokeStyle = AMBER, color.lineWidth = 2.5;
    for (let radius of [204, 138]) color.beginPath(), color.arc(cx, cy, radius, PI_E, TAU), color.stroke();
    color.lineWidth = 2, color.beginPath(), color.moveTo(cx - 204, cy), color.lineTo(cx + 204, cy), color.stroke(), ["L", "8", "16", "24", "32", "40", "47"].forEach((label, index) => {
      let angle = PI_E + PI_E * (index + 0.5) / 7;
      color.fillStyle = index === 6 ? "#fff0c8" : AMBER, index === 6 && (color.save(), color.shadowColor = "#ffb055", color.shadowBlur = 14, arcText(color, label, cx, cy, 171, angle, font(40, 700, SERIF)), color.restore()), arcText(color, label, cx, cy, 171, angle, font(index === 6 ? 40 : 34, 700, SERIF));
    });
    for (let radius = 0; radius <= 7; radius++) {
      let angle = PI_E + PI_E * radius / 7;
      color.lineWidth = 3, color.beginPath(), color.moveTo(cx + cos(angle) * 204, cy + sin(angle) * 204), color.lineTo(cx + cos(angle) * 190, cy + sin(angle) * 190), color.stroke(), color.beginPath(), color.moveTo(cx + cos(angle) * 138, cy + sin(angle) * 138), color.lineTo(cx + cos(angle) * 150, cy + sin(angle) * 150), color.stroke();
    }
    for (let radius = 0; radius < 28; radius++) {
      let angle = PI_E + PI_E * (radius + 0.5) / 28;
      color.lineWidth = 1.5, color.beginPath(), color.moveTo(cx + cos(angle) * 138, cy + sin(angle) * 138), color.lineTo(cx + cos(angle) * 131, cy + sin(angle) * 131), color.stroke();
    }
    color.fillStyle = AMBER, textAt("FLOOR", cx, cy - 78, font(15, 700), 6)(color);
  }
  for (let [slot, up] of [["btnUp", 1], ["btnDn", 0]]) {
    let [x, y, size] = paintSlot(slot, "#0b0908", 0.25, 0), cx = x + size / 2, cy = y + size / 2, sign = up ? 1 : -1, arrowColor = up ? "#ffc070" : "#5a3a1c";
    color.strokeStyle = arrowColor, color.lineWidth = 5, color.beginPath(), color.arc(cx, cy, 36, 0, TAU), color.stroke(), color.fillStyle = up ? "#ffe2a8" : "#6a4826", color.beginPath(), color.moveTo(cx, cy - 20 * sign), color.lineTo(cx + 19, cy + 13 * sign), color.lineTo(cx - 19, cy + 13 * sign), color.closePath(), color.fill();
  }
  let brassPlate = (name) => {
    let [x, y, width, height] = paintSlot(name, "#cba660", 0.3, 1), gradient = color.createLinearGradient(x, y, x, y + height);
    gradient.addColorStop(0, "rgba(255,240,200,0.14)"), gradient.addColorStop(1, "rgba(60,35,0,0.14)"), color.fillStyle = gradient, color.fillRect(x, y, width, height);
    for (let index = 0; index < width * 1.2; index++) color.fillStyle = random() < 0.5 ? "rgba(255,245,215,0.05)" : "rgba(70,45,10,0.05)", color.fillRect(x, y + random() * height, width, 1);
    return [x, y, width, height];
  };
  {
    let [x, y, width, height] = brassPlate("plq");
    paintLayers("#231608", 0.7, 0, (context) => {
      context.lineWidth = 2, context.strokeRect(x + 7, y + 7, width - 14, height - 14), textAt("47", x + 62, y + height / 2 + 2, font(56, 700, SERIF))(context), textAt("SKY LOBBY", x + 168, y + 36, font(19, 700), 3)(context), textAt("HALCYON OUTPOST", x + 168, y + 62, font(11, 600), 2.5)(context), context.fillRect(x + 112, y + 49, 112, 1.5);
    }, 70);
  }
  {
    let [x, y, width, height] = brassPlate("rbadge");
    paintLayers("#231608", 0.7, 0, (context) => {
      context.lineWidth = 1.5, context.strokeRect(x + 5, y + 5, width - 10, height - 10), textAt("VESPERA", x + width / 2, y + height / 2 + 1, font(22, 700, SERIF), 7)(context);
    }, 70);
  }
  {
    let [x, y, width, height] = brassPlate("crest"), cx = x + width / 2;
    paintLayers("#231608", 0.7, 0, (context) => {
      context.lineWidth = 1.5, context.strokeRect(x + 5, y + 5, width - 10, height - 10), context.beginPath(), context.arc(cx, y + 44, 13, PI_E, TAU), context.fill();
      for (let index = 0; index < 9; index++) {
        let angle = PI_E + PI_E * (index + 0.5) / 9;
        context.lineWidth = 2, context.beginPath(), context.moveTo(cx + cos(angle) * 17, y + 44 + sin(angle) * 17), context.lineTo(cx + cos(angle) * (index % 2 ? 26 : 31), y + 44 + sin(angle) * (index % 2 ? 26 : 31)), context.stroke();
      }
      context.fillRect(cx - 44, y + 47, 88, 2), textAt("HALCYON", cx, y + 64, font(19, 700, SERIF), 5)(context), textAt("OUTPOST  \xB7  FIELD SERVICE", cx, y + 82, font(8, 700), 1.5)(context);
    }, 70);
  }
  {
    let [x, y, width, height] = paintSlot("name", "rgb(14,14,16)", 0.18, 0);
    paintLayers("#d8b266", 0.28, 1, (context) => {
      textAt("Morgenthal", x + 150, y + height / 2 + 1, font(40, 600, SERIF, "italic"))(context), textAt("& S\xD6HNE", x + 338, y + height / 2 + 4, font(22, 600, SERIF), 5)(context), context.fillRect(x + 262, y + height / 2 + 3, 16, 1.5);
    });
  }
  {
    let [x, y, width, height] = paintSlot("cbadge", "#c2c6ca", 0.3, 1);
    for (let index = 0; index < 90; index++) color.fillStyle = random() < 0.5 ? "rgba(255,255,255,0.07)" : "rgba(0,0,0,0.07)", color.fillRect(x, y + random() * height, width, 1);
    paintLayers("#16171a", 0.6, 0, (context) => {
      context.lineWidth = 2, context.strokeRect(x + 5, y + 5, width - 10, height - 10), textAt("NORDAL", x + width / 2, y + height / 2 + 1, font(24, 700), 5)(context);
    }, 80);
  }
  {
    let [x, y, width, height] = paintSlot("lock", "#141416", 0.5, 0);
    ["0", "4", "7"].forEach((digit, index) => {
      let left = x + 14 + index * 26;
      paintLayers("#3a3b40", 0.4, 0.6, (context) => context.fillRect(left, y + 16, 22, 48)), color.fillStyle = "rgba(0,0,0,0.45)", color.fillRect(left, y + 16, 22, 9), color.fillRect(left, y + 55, 22, 9), color.fillStyle = "#e8e6e0", textAt(digit, left + 11, y + 41, font(20, 700))(color);
    }), paintLayers("#b9bcc2", 0.3, 1, (context) => {
      context.beginPath(), context.arc(x + 108, y + 40, 11, 0, TAU), context.fill();
    }), color.fillStyle = "#101012", color.fillRect(x + 106, y + 33, 4, 14);
  }
  {
    let [x, y, width, height] = paintSlot("burl", "#6b3d18", 0.2, 0), halfW = width / 2, halfH = height / 2, noise = makeValueNoise(77), canvas = makeCanvas(halfW, halfH), context = canvas.getContext("2d"), imageData = context.createImageData(halfW, halfH), pixels = imageData.data;
    for (let row = 0; row < halfH; row++) for (let column = 0; column < halfW; column++) {
      let mirrored = column < halfW / 2 ? column : halfW - 1 - column, u = mirrored * 0.021, v = row * 0.0125, warpA = noise.fbm(u * 1.3 + 3, v * 1.3 + 7, 4), warpB = noise.fbm(u * 1.1 + 31, v * 1.6 + 2, 4), ring = sin((u * 1.6 + warpA * 10 + warpB * 5) * 3.3) * 0.5 + 0.5, fiber = noise.fbm(u * 16, v * 3 + warpA * 5, 3), knot = Math.pow(noise.fbm(u * 5.5 + 50, v * 5.5 + 50, 3), 3.2), tone = clamp(0.5 * ring + 0.34 * fiber + 0.22 * warpB - knot * 1.5 + 0.06, 0, 1), offset = (row * halfW + column) * 4;
      pixels[offset] = lerp(52, 176, tone), pixels[offset + 1] = lerp(25, 104, tone), pixels[offset + 2] = lerp(9, 44, tone), pixels[offset + 3] = 255;
    }
    context.putImageData(imageData, 0, 0), color.imageSmoothingQuality = "high", color.drawImage(canvas, x, y, width, height);
    for (let index = 0; index < 2600; index++) {
      let streakX = x + random() * width, streakY = y + random() * height;
      color.fillStyle = `rgba(30,12,2,${0.1 + random() * 0.18})`, color.fillRect(streakX, streakY, 1, 3 + random() * 9);
    }
    color.fillStyle = "rgba(20,8,0,0.55)", color.fillRect(x + width / 2 - 0.75, y, 1.5, height);
  }
  {
    let [x, y, width, height] = paintSlot("cloth", "#7a5d30", 0.86, 0), imageData = color.createImageData(width, height), pixels = imageData.data, bumpData = bump.createImageData(width / 2, height / 2);
    for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
      let threadX = column >> 2, threadY = row >> 2, isWarp = threadX + threadY & 1, profile = sin(isWarp ? (row & 3) / 3 * PI_E : (column & 3) / 3 * PI_E), diamond = Math.abs(column % 64 - 32) + Math.abs(row % 64 - 32), shade = diamond > 21 && diamond < 27 || diamond < 7 ? 0.7 : 1, color = threadX % 8 === 3 && !isWarp ? [205, 170, 96] : isWarp ? [150, 116, 60] : [104, 78, 40], light = (0.62 + 0.38 * profile) * shade * (0.92 + 0.16 * random()), offset = (row * width + column) * 4;
      if (pixels[offset] = color[0] * light, pixels[offset + 1] = color[1] * light, pixels[offset + 2] = color[2] * light, pixels[offset + 3] = 255, !(column & 1) && !(row & 1)) {
        let bumpOffset = ((row >> 1) * (width / 2) + (column >> 1)) * 4, level = 70 + 150 * profile;
        bumpData.data[bumpOffset] = bumpData.data[bumpOffset + 1] = bumpData.data[bumpOffset + 2] = level, bumpData.data[bumpOffset + 3] = 255;
      }
    }
    color.putImageData(imageData, x, y), bump.putImageData(bumpData, x / 2, y / 2);
  }
  {
    let [x, y, width, height] = paintSlot("back", "#5c452c", 0.92, 0);
    speckle(x, y, width, height, 9e3, "#2a1c0e", 0.5, 2.2), speckle(x, y, width, height, 5e3, "#9a7a52", 0.4, 2);
    for (let row = 0; row < 7; row++) for (let column = 0; column < 12; column++) {
      let holeX = x + 60 + column * 24 + row % 2 * 12, holeY = y + 60 + row * 22;
      color.fillStyle = "#080604", color.beginPath(), color.arc(holeX, holeY, 6.5, 0, TAU), color.fill(), color.strokeStyle = "rgba(160,130,90,0.35)", color.lineWidth = 1, color.beginPath(), color.arc(holeX, holeY + 0.8, 6.5, 0.2, PI_E - 0.2), color.stroke();
    }
    color.fillStyle = "#e4d6b2", color.fillRect(x + 82, y + 300, 220, 104), color.strokeStyle = "#3a2a16", color.lineWidth = 2, color.strokeRect(x + 88, y + 306, 208, 92), color.fillStyle = "#3a2412", textAt("Vespera", x + 192, y + 326, font(22, 600, SERIF, "italic"))(color), textAt("RADIO CORPORATION", x + 192, y + 346, font(9, 700), 2)(color), textAt("MODEL 37-C   \xB7   110-125 V ~ 50/60 C/S   \xB7   85 W", x + 192, y + 364, font(8, 700))(color), textAt("SERIAL No.  204417", x + 192, y + 380, font(10, 700), 1)(color), speckle(x + 82, y + 300, 220, 104, 500, "#8a6a3c", 0.35, 2);
    for (let [screwX, screwY] of [[18, 18], [width - 18, 18], [18, height - 18], [width - 18, height - 18], [width / 2, 18], [width / 2, height - 18]]) paintLayers("#9a9488", 0.45, 1, (context) => {
      context.beginPath(), context.arc(x + screwX, y + screwY, 7, 0, TAU), context.fill();
    }, 190), color.fillStyle = "#2a2622", color.fillRect(x + screwX - 6, y + screwY - 1, 12, 2);
  }
  {
    let [x, y, width, height] = paintSlot("zip", "#161618", 0.86, 0);
    for (let offset = 0; offset < width; offset += 2) color.fillStyle = `rgba(255,255,255,${0.03 + 0.03 * random()})`, color.fillRect(x + offset, y, 1, height);
    bump.fillStyle = grey(110), bump.fillRect(x, y, width, height);
    for (let index = 0; index < width / 8; index++) {
      let toothX = x + index * 8 + 1.5, alternate = index & 1;
      paintLayers("#a4a7ae", 0.36, 1, (context) => {
        context.fillRect(toothX, y + (alternate ? 9 : 13), 5, 10);
      }, 230), color.fillStyle = "rgba(255,255,255,0.35)", color.fillRect(toothX, y + (alternate ? 9 : 13), 5, 2), color.fillStyle = "rgba(0,0,0,0.4)", color.fillRect(toothX + 4, y + (alternate ? 9 : 13), 1, 10);
    }
  }
  {
    let [x, y, width, height] = DETAIL_SLOTS.stitch;
    color.clearRect(x - 4, y - 6, width + 8, height + 12), surface.fillStyle = packSurface(0.8, 0), surface.fillRect(x - 4, y - 6, width + 8, height + 12);
    for (let index = 0; index < width / 16; index++) {
      let stitchX = x + index * 16 + 8;
      paintLayers("#e2cf9c", 0.8, 0, (context) => {
        context.save(), context.translate(stitchX, y + height / 2), context.rotate(-0.16), context.beginPath(), context.roundRect(-5.5, -2.6, 11, 5.2, 2.4), context.fill(), context.restore();
      }, 215);
    }
  }
  for (let [name, fill, rough, metal] of [["satin", "rgb(15,15,17)", 0.36, 0], ["feltRed", "#8e1418", 1, 0], ["steel", "#b9bec4", 0.32, 1], ["copper", "#b87248", 0.38, 1], ["feltWhite", "#d9d3c2", 1, 0], ["darkWood", "#33200f", 0.55, 0], ["slot", "#050505", 0.9, 0], ["grey", "#5a5c60", 0.7, 0]]) paintSlot(name, fill, rough, metal);
  let paintBar = (x, y, width, height, edge, center) => {
    let gradient = color.createLinearGradient(x, 0, x + width, 0);
    gradient.addColorStop(0, edge), gradient.addColorStop(0.45, center), gradient.addColorStop(1, edge), color.fillStyle = gradient, color.fillRect(x, y, width, height);
  };
  {
    let [x, y] = DETAIL_SLOTS.tri;
    color.clearRect(x - 16, y - 16, 64, 64), surface.fillStyle = packSurface(0.3, 1), surface.fillRect(x - 16, y - 16, 64, 64);
    for (let offset of [5, 16, 27]) paintBar(x + offset - 3, y - 16, 6, 64, "#70757c", "#eef1f4");
  }
  {
    let [x, y] = DETAIL_SLOTS.bi;
    color.clearRect(x - 16, y - 16, 64, 64), surface.fillStyle = packSurface(0.4, 1), surface.fillRect(x - 16, y - 16, 64, 64);
    for (let offset of [7, 25]) paintBar(x + offset - 6, y - 16, 12, 64, "#5e2f18", "#e09a68");
  }
  {
    let [x, y] = DETAIL_SLOTS.wound;
    surface.fillStyle = packSurface(0.4, 1), surface.fillRect(x - 16, y - 16, 64, 64), paintBar(x, y - 16, 32, 64, "#58290f", "#e3a070"), color.fillStyle = "#58290f", color.fillRect(x - 16, y - 16, 16, 64), color.fillRect(x + 32, y - 16, 16, 64);
    for (let offset = -16; offset < 48; offset += 3) color.fillStyle = "rgba(40,14,0,0.35)", color.fillRect(x, y + offset, 32, 1);
  }
  {
    let [x, y, width, height] = DETAIL_SLOTS.tag;
    color.clearRect(x, y, width, height), surface.fillStyle = packSurface(0.9, 0), surface.fillRect(x, y, width, height);
    let traceTag = (context) => {
      context.beginPath(), context.moveTo(x + 44, y + 6), context.lineTo(x + width - 44, y + 6), context.lineTo(x + width - 8, y + 50), context.lineTo(x + width - 8, y + height - 16), context.quadraticCurveTo(x + width - 8, y + height - 6, x + width - 18, y + height - 6), context.lineTo(x + 18, y + height - 6), context.quadraticCurveTo(x + 8, y + height - 6, x + 8, y + height - 16), context.lineTo(x + 8, y + 50), context.closePath();
    };
    color.fillStyle = "#e6d9b8", traceTag(color), color.fill(), color.save(), traceTag(color), color.clip(), speckle(x, y, width, height, 1400, "#a08a5c", 0.3, 2.4), color.fillStyle = "#9c2a1a", color.fillRect(x + 8, y + 62, width - 16, 30), color.fillStyle = "#f2e6c8", textAt("HALCYON", x + width / 2, y + 78, font(19, 700, SERIF), 4)(color), color.fillStyle = "#4a3a22", textAt("CREW GEAR", x + width / 2, y + 106, font(10, 700), 2)(color), color.strokeStyle = "#7a6a48", color.lineWidth = 1;
    for (let lineY of [140, 172, 204]) color.beginPath(), color.moveTo(x + 20, y + lineY), color.lineTo(x + width - 20, y + lineY), color.stroke();
    color.fillStyle = "#6a5a3a", color.font = font(7, 700), color.textAlign = "left", color.fillText("NAME", x + 20, y + 148), color.fillText("ROOM", x + 20, y + 180), color.fillText("ONWARD TO", x + 20, y + 212), color.strokeStyle = "#1c2a55", color.lineWidth = 1.8, color.lineJoin = "round";
    for (let [lineY, words] of [[134, 9], [166, 4], [198, 7]]) {
      color.beginPath();
      let penX = x + 30;
      color.moveTo(penX, y + lineY);
      for (let index = 0; index < words * 3; index++) penX += 3.6 + random() * 2.5, color.lineTo(penX, y + lineY - 8 * random() + (index % 3 === 1 ? 5 : 0));
      color.stroke();
    }
    color.restore(), paintLayers("#c9a45e", 0.3, 1, (context) => {
      context.beginPath(), context.arc(x + width / 2, y + 30, 11, 0, TAU), context.arc(x + width / 2, y + 30, 6, 0, TAU, true), context.fill("evenodd");
    }), color.save(), color.globalCompositeOperation = "destination-out", color.beginPath(), color.arc(x + width / 2, y + 30, 6, 0, TAU), color.fill(), color.restore();
  }
  let paintScuffs = (x, y, width, height, count) => {
    for (let index = 0; index < count; index++) {
      color.strokeStyle = `rgba(${150 + random() * 60 | 0},${110 + random() * 40 | 0},${70 + random() * 30 | 0},${0.25 + random() * 0.4})`, color.lineWidth = 0.6 + random() * 1.6;
      let startX = x + random() * width, startY = y + random() * height, angle = random() * TAU, length = 3 + random() * 16;
      color.beginPath(), color.moveTo(startX, startY), color.lineTo(startX + cos(angle) * length, startY + sin(angle) * length), color.stroke();
    }
  };
  {
    let [x, y, width, height] = DETAIL_SLOTS.st1, cx = x + width / 2, cy = y + height / 2;
    color.clearRect(x, y, width, height), surface.fillStyle = packSurface(0.7, 0), surface.fillRect(x, y, width, height), color.save(), color.beginPath(), color.arc(cx, cy, 108, 0, TAU), color.clip(), color.fillStyle = "#0f5560", color.fillRect(x, y, width, height), color.fillStyle = "#efe2bd", color.beginPath(), color.arc(cx, cy, 74, 0, TAU), color.fill();
    let gradient = color.createLinearGradient(0, cy - 70, 0, cy + 30);
    gradient.addColorStop(0, "#f4b03a"), gradient.addColorStop(1, "#d6482a"), color.fillStyle = gradient, color.beginPath(), color.arc(cx, cy, 68, 0, TAU), color.fill(), color.fillStyle = "#f9df9a", color.beginPath(), color.arc(cx, cy + 12, 26, PI_E, TAU), color.fill(), color.strokeStyle = "#f9df9a", color.lineWidth = 3;
    for (let index = 0; index < 9; index++) {
      let angle = PI_E + PI_E * (index + 0.5) / 9;
      color.beginPath(), color.moveTo(cx + cos(angle) * 32, cy + 12 + sin(angle) * 32), color.lineTo(cx + cos(angle) * 62, cy + 12 + sin(angle) * 62), color.stroke();
    }
    color.fillStyle = "#0f3a4a", color.fillRect(cx - 70, cy + 12, 140, 60), color.strokeStyle = "#5fb8b4", color.lineWidth = 2;
    for (let index = 0; index < 4; index++) color.beginPath(), color.moveTo(cx - 60 + index * 9, cy + 24 + index * 11), color.lineTo(cx + 60 - index * 9, cy + 24 + index * 11), color.stroke();
    color.fillStyle = "#f3e7c4";
    let TITLE = "HALCYON STATION", SECTOR = "SECTOR 04";
    for (let index = 0; index < TITLE.length; index++) arcText(color, TITLE[index], cx, cy, 90, PI_E * 1.5 + (index - (TITLE.length - 1) / 2) * 0.132, font(17, 700));
    for (let index = 0; index < SECTOR.length; index++) {
      let angle = PI_E * 0.5 - (index - (SECTOR.length - 1) / 2) * 0.17;
      color.save(), color.translate(cx + cos(angle) * 91, cy + sin(angle) * 91), color.rotate(angle - QUARTER_PI2), color.font = font(17, 700), color.textAlign = "center", color.textBaseline = "middle", color.fillText(SECTOR[index], 0, 0), color.restore();
    }
    paintScuffs(x, y, width, height, 150), color.restore();
  }
  {
    let [x, y, width, height] = paintSlot("st2", "#eadcb6", 0.7, 0), gradient = color.createLinearGradient(0, y + 10, 0, y + height - 10);
    gradient.addColorStop(0, "#f0a030"), gradient.addColorStop(0.62, "#d2452a"), gradient.addColorStop(0.63, "#14345a"), gradient.addColorStop(1, "#0c2140"), color.fillStyle = gradient, color.fillRect(x + 10, y + 10, width - 20, height - 20), color.fillStyle = "#10161f", color.beginPath(), color.moveTo(x + 54, y + 106), color.lineTo(x + 262, y + 106), color.lineTo(x + 240, y + 132), color.lineTo(x + 76, y + 132), color.closePath(), color.fill(), color.fillRect(x + 96, y + 92, 130, 14);
    for (let offset of [116, 152, 188]) color.fillStyle = "#b3261a", color.fillRect(x + offset, y + 64, 18, 28), color.fillStyle = "#10161f", color.fillRect(x + offset, y + 64, 18, 7);
    color.fillStyle = "#f6e9c6", textAt("TRANSATLANTIQUE", x + width / 2, y + 36, font(21, 700), 3)(color), textAt("S.S. AURORE   \xB7   LE HAVRE \u2014 NEW YORK", x + width / 2, y + 160, font(11, 700), 1)(color), paintScuffs(x, y, width, height, 170);
  }
  {
    let [x, y, width, height] = DETAIL_SLOTS.st3, cx = x + width / 2;
    color.clearRect(x, y, width, height), surface.fillStyle = packSurface(0.7, 0), surface.fillRect(x, y, width, height);
    let traceShield = () => {
      color.beginPath(), color.moveTo(x + 14, y + 10), color.lineTo(x + width - 14, y + 10), color.lineTo(x + width - 14, y + 150), color.quadraticCurveTo(x + width - 14, y + 226, cx, y + height - 8), color.quadraticCurveTo(x + 14, y + 226, x + 14, y + 150), color.closePath();
    };
    color.save(), traceShield(), color.clip(), color.fillStyle = "#14233f", color.fillRect(x, y, width, height), color.fillStyle = "#e9a23a", color.beginPath(), color.arc(cx, y + 150, 42, PI_E, TAU), color.fill(), color.strokeStyle = "#e9a23a", color.lineWidth = 4;
    for (let index = 0; index < 11; index++) {
      let angle = PI_E + PI_E * (index + 0.5) / 11;
      color.beginPath(), color.moveTo(cx + cos(angle) * 50, y + 150 + sin(angle) * 50), color.lineTo(cx + cos(angle) * (index % 2 ? 76 : 92), y + 150 + sin(angle) * (index % 2 ? 76 : 92)), color.stroke();
    }
    color.fillStyle = "#c7772c", color.fillRect(x, y + 150, width, 6), color.fillStyle = "#f1dfb4", textAt("HALCYON", cx, y + 182, font(30, 700, SERIF), 4)(color), textAt("FRONTIER HABITAT", cx, y + 208, font(11, 700), 2.5)(color), textAt("47", cx, y + 236, font(20, 700, SERIF))(color), color.strokeStyle = "#d9b566", color.lineWidth = 5, traceShield(), color.stroke(), paintScuffs(x, y, width, height, 150), color.restore();
  }
  return { map: canvasTexture(canvas), orm: canvasTexture(surfaceCanvas, { srgb: false }), nrm: canvasTexture(heightCanvasToNormal(bumpCanvas, 2.4, false), { srgb: false }) };
}
function createMeshBuilder() {
  let positions = [], uvs = [], builder = { tri(a, b, c, uvA, uvB, uvC) {
    return positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]), uvA ? uvs.push(uvA[0], uvA[1], uvB[0], uvB[1], uvC[0], uvC[1]) : uvs.push(0, 0, 0, 0, 0, 0), builder;
  }, quad(a, b, c, uvA, uvB) {
    return uvB ? (builder.tri(a, b, c, [uvB[0], uvB[1]], [uvB[2], uvB[1]], [uvB[2], uvB[3]]), builder.tri(a, c, uvA, [uvB[0], uvB[1]], [uvB[2], uvB[3]], [uvB[0], uvB[3]])) : (builder.tri(a, b, c), builder.tri(a, c, uvA)), builder;
  }, obox(center, axisX, axisY, axisZ, faces = "xXyYzZ", uv) {
    let corner = (u, v, w) => [center[0] + u * axisX[0] + v * axisY[0] + w * axisZ[0], center[1] + u * axisX[1] + v * axisY[1] + w * axisZ[1], center[2] + u * axisX[2] + v * axisY[2] + w * axisZ[2]];
    return faces.includes("Y") && builder.quad(corner(-1, 1, 1), corner(1, 1, 1), corner(1, 1, -1), corner(-1, 1, -1), uv), faces.includes("y") && builder.quad(corner(-1, -1, -1), corner(1, -1, -1), corner(1, -1, 1), corner(-1, -1, 1), uv), faces.includes("X") && builder.quad(corner(1, -1, 1), corner(1, -1, -1), corner(1, 1, -1), corner(1, 1, 1), uv), faces.includes("x") && builder.quad(corner(-1, -1, -1), corner(-1, -1, 1), corner(-1, 1, 1), corner(-1, 1, -1), uv), faces.includes("Z") && builder.quad(corner(-1, -1, 1), corner(1, -1, 1), corner(1, 1, 1), corner(-1, 1, 1), uv), faces.includes("z") && builder.quad(corner(1, -1, -1), corner(-1, -1, -1), corner(-1, 1, -1), corner(1, 1, -1), uv), builder;
  }, geo(creaseAngle) {
    let geometry = new THREE.BufferGeometry();
    return geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3)), geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2)), geometry.computeVertexNormals(), creaseAngle ? creaseByAngle(geometry, creaseAngle) : geometry;
  } };
  return builder;
}
function loftSections(sections, { caps: caps = true, deg: deg = 45 } = {}) {
  let count = sections[0].length, positions = [], indices = [];
  for (let section of sections) for (let point of section) positions.push(point[0], point[1], point[2]);
  for (let ring = 0; ring < sections.length - 1; ring++) for (let index = 0; index < count; index++) {
    let a = ring * count + index, b = ring * count + (index + 1) % count, c = (ring + 1) * count + (index + 1) % count, d = (ring + 1) * count + index;
    indices.push(a, b, c, a, c, d);
  }
  let lastRing = (sections.length - 1) * count;
  for (let index = 1; index < count - 1; index++) indices.push(0, index + 1, index), indices.push(lastRing, lastRing + index, lastRing + index + 1);
  let geometry = new THREE.BufferGeometry();
  if (geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3)), geometry.setIndex(indices), geometry = geometry.toNonIndexed(), signedVolume(geometry) < 0 && flipGeometry(geometry), !caps) {
    let sidePositions = geometry.attributes.position.array.slice(0, sections.length > 1 ? (sections.length - 1) * count * 18 : 0);
    geometry = new THREE.BufferGeometry(), geometry.setAttribute("position", new THREE.BufferAttribute(sidePositions, 3));
  }
  return geometry.computeVertexNormals(), creaseByAngle(geometry, deg);
}
var chamferedSection = (halfX, level, chamfer = 4e-3, offsetX = 0, offsetZ = 0, halfZ = halfX) => {
  let innerX = Math.max(halfX - chamfer, halfX * 0.3), innerZ = Math.max(halfZ - chamfer, halfZ * 0.3);
  return [[halfX, -innerZ], [halfX, innerZ], [innerX, halfZ], [-innerX, halfZ], [-halfX, innerZ], [-halfX, -innerZ], [-innerX, -halfZ], [innerX, -halfZ]].map(([x, z]) => [x + offsetX, level, z + offsetZ]);
}, chamferedLoft = (levels, chamfer = 4e-3, deg = 40) => loftSections(levels.map(([halfX, level, offsetX, offsetZ]) => chamferedSection(halfX, level, chamfer, offsetX || 0, offsetZ || 0)), { deg: deg });
function paintSolidUv(source, slot) {
  let geometry = source.index ? source.toNonIndexed() : source, rect = detailUv(slot), u = (rect[0] + rect[2]) / 2, v = (rect[1] + rect[3]) / 2, count = geometry.attributes.position.count, uvs = new Float32Array(count * 2);
  for (let index = 0; index < count; index++) uvs[index * 2] = u, uvs[index * 2 + 1] = v;
  return geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2)), geometry;
}
var solidUvRect = (slot) => {
  let rect = detailUv(slot), u = (rect[0] + rect[2]) / 2, v = (rect[1] + rect[3]) / 2;
  return [u, v, u, v];
};
function projectDetailUv(source, project) {
  let geometry = source.index ? source.toNonIndexed() : source, positions = geometry.attributes.position, uvs = new Float32Array(positions.count * 2);
  for (let index = 0; index < positions.count; index++) {
    let pixel = project(positions.getX(index), positions.getY(index), positions.getZ(index));
    uvs[index * 2] = pixel[0] / DETAIL_ATLAS_W, uvs[index * 2 + 1] = 1 - pixel[1] / DETAIL_ATLAS_H;
  }
  return geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2)), geometry;
}
function detailPlane(width, height, slot, inset = 1, segW = 1, segH = 1) {
  let rect = detailUv(slot, inset), geometry = new THREE.PlaneGeometry(width, height, segW, segH), uvs = geometry.attributes.uv;
  for (let index = 0; index < uvs.count; index++) uvs.setXY(index, rect[0] + (rect[2] - rect[0]) * uvs.getX(index), rect[1] + (rect[3] - rect[1]) * uvs.getY(index));
  return geometry;
}
var extrudeAlongX = (profile, thickness, height, bevel, segments) => extrudeUpright(profile, thickness, height, bevel, segments).rotateY(-QUARTER_PI2).translate(thickness / 2, 0, 0), shapeFromPoints = (points) => new THREE.Shape(points.map((point) => vec2(point[0], point[1]))), offsetOutline = (points, distance) => points.map((point, index) => {
  let before = points[Math.max(0, index - 1)], after = points[Math.min(points.length - 1, index + 1)], dirX = after[0] - before[0], dirY = after[1] - before[1], length = Math.hypot(dirX, dirY) || 1;
  return [point[0] + dirY / length * distance, point[1] - dirX / length * distance];
}), deformAndCrease = (geometry, deform, deg = 50) => {
  let positions = geometry.attributes.position, point = new THREE.Vector3();
  for (let index = 0; index < positions.count; index++) point.fromBufferAttribute(positions, index), deform(point), positions.setXYZ(index, point.x, point.y, point.z);
  return creaseByAngle(geometry, deg);
};
function defineLobbyProps({ M: materials, def: define, lib: libraryMaterial, fine: fine }) {
  let lobbyAtlas = () => libraryMaterial("lobbyAtlas", () => {
    let atlas = makeDetailAtlas();
    return new THREE.MeshStandardMaterial({ map: atlas.map, roughnessMap: atlas.orm, metalnessMap: atlas.orm, normalMap: atlas.nrm, normalScale: new THREE.Vector2(0.8, 0.8), roughness: 1, metalness: 1, alphaTest: 0.5 });
  }), lobbyGlow = () => libraryMaterial("lobbyGlow", () => {
    let atlas = lobbyAtlas();
    return new THREE.MeshStandardMaterial({ map: atlas.map, color: 7368816, emissiveMap: atlas.map, emissive: 16777215, emissiveIntensity: 3.2, roughness: 0.3, metalness: 0 });
  });
  define("piano", null, (list) => {
    let black = materials.ceramicBlack, brass = materials.brass, atlas = lobbyAtlas(), wood = materials.woodLight, leather = fine("leatherBlack"), rimY0 = 0.588, rimY1 = 0.912, HALF_W = 0.752, RIM_T = 0.06, outline = splinePoints([[-HALF_W, -1.02], [-HALF_W, -1.3], [-HALF_W, -1.47], [-0.725, -1.585], [-0.62, -1.64], [-0.4, -1.652], [-0.12, -1.632], [0.08, -1.56], [0.215, -1.42], [0.285, -1.24], [0.335, -1.04], [0.405, -0.84], [0.52, -0.65], [0.645, -0.46], [0.725, -0.27], [HALF_W, -0.07], [HALF_W, 0.1]].map(([k, z]) => vec3(k, 0, z)), 64).map((k) => [clamp(k.x, -HALF_W, HALF_W), k.z]), cheek = [];
    for (let k of [90, 60, 30, 0]) cheek.push([0.557 + 0.022 * sin(degrees(k)), 0.778 + 0.022 * cos(degrees(k))]);
    cheek.push([0.52, 0.8]);
    for (let k of [90, 72, 54, 36, 18, 0]) cheek.push([0.47 - 0.072 * cos(degrees(k)), rimY1 - 0.112 * sin(degrees(k))]);
    cheek.push([0.396, rimY1], [0.3, rimY1]);
    let rim = [{ x: -HALF_W, z: 0.583, top: 0.775, d: 4e-3 }];
    for (let [z, top] of cheek) rim.push({ x: -HALF_W, z: z, top: top, d: 0 });
    for (let z of [0, -0.5]) rim.push({ x: -HALF_W, z: z, top: rimY1, d: 0 });
    for (let [z, top] of outline) rim.push({ x: z, z: top, top: rimY1, d: 0 });
    for (let [z, top] of [...cheek].reverse()) rim.push({ x: HALF_W, z: z, top: top, d: 0 });
    rim.push({ x: HALF_W, z: 0.583, top: 0.775, d: 4e-3 });
    let rimSection = (top, inset) => [[-RIM_T + inset, rimY0 + 4e-3 + inset], [-RIM_T + inset, top - 5e-3 - inset], [-RIM_T + 5e-3 + inset, top - inset], [-5e-3 - inset, top - inset], [-inset, top - 5e-3 - inset], [-inset, rimY0 + 4e-3 + inset], [-4e-3 - inset, rimY0 + inset], [-RIM_T + 4e-3 + inset, rimY0 + inset]];
    list.add(loftSections(rim.map((station, index) => {
      let prev = rim[Math.max(0, index - 1)], next = rim[Math.min(rim.length - 1, index + 1)], dx = next.x - prev.x, dz = next.z - prev.z, length = Math.hypot(dx, dz), nx = dz / length, nz = -dx / length;
      return rimSection(station.top, station.d).map(([offset, y]) => [station.x + nx * offset, y, station.z + nz * offset]);
    }), { deg: 50 }), black);
    let plan = [[-HALF_W, 0.372], [-HALF_W, 0], [-HALF_W, -0.5], ...outline, [HALF_W, 0.372]], underBoard = new THREE.ShapeGeometry(shapeFromPoints(offsetOutline(plan, -(RIM_T - 6e-3)).map(([x, z]) => [x, -z]))).rotateX(-QUARTER_PI2);
    list.add(underBoard, wood, [0, 0.832, 0], null, null, "z");
    {
      let underFace = flipGeometry(underBoard.clone().toNonIndexed());
      underFace.computeVertexNormals(), list.add(underFace, wood, [0, 0.616, 0], null, null, "z");
    }
    let bridge = splinePoints([[0.628, 0.096], [0.585, 0.082], [0.5, 0.03], [0.4, -0.07], [0.3, -0.2], [0.2, -0.36], [0.1, -0.53], [0, -0.7], [-0.12, -0.87], [-0.25, -1.02], [-0.38, -1.14], [-0.5, -1.22]].map(([x, z]) => vec3(x, 0, z)), 44), bassBridge = splinePoints([[-0.3, -1.33], [-0.15, -1.325], [0, -1.29], [0.07, -1.245]].map(([x, z]) => vec3(x, 0, z)), 10), plateEdge = splinePoints([[0.655, 0.06], [0.6, -0.015], [0.5, -0.09], [0.4, -0.19], [0.3, -0.32], [0.2, -0.47], [0.1, -0.64], [0, -0.8], [-0.12, -0.965], [-0.25, -1.11], [-0.38, -1.225], [-0.5, -1.3], [-0.64, -1.345]].map(([x, z]) => vec3(x, 0, z)), 26).map((x) => [x.x, x.z]);
    {
      let plate = shapeFromPoints(offsetOutline(plan, -(RIM_T + 6e-3)).map(([points, x]) => [points, -x])), addHole = (points) => plate.holes.push(new THREE.Path(points.map(([x, z]) => vec2(x, -z))));
      addHole([[-0.64, 0.145], [0.655, 0.145], ...plateEdge]), addHole([[-5e-3, -0.93], [0.085, -1.2], [0.105, -1.3], [0.07, -1.37], [0, -1.42], [-0.25, -1.45], [-0.47, -1.44], [-0.56, -1.4], [-0.5, -1.35], [-0.38, -1.275], [-0.25, -1.16], [-0.12, -1.015]]);
      for (let [x, z, radius] of [[0.53, -0.2, 0.042], [0.45, -0.4, 0.055], [0.33, -0.62, 0.06], [0.21, -0.86, 0.06], [0.185, -1.07, 0.038]]) addHole(Array.from({ length: 14 }, (unused, index) => [x + cos(index / 14 * TAU) * radius, z + sin(index / 14 * TAU) * radius]));
      list.add(extrudeFlat(plate, 0.014, 3e-3, 4, 1), brass, [0, 0.848, 0]);
    }
    let addStrut = (x0, z0, x1, z1, height = 0.04) => list.add(roundedBox(Math.hypot(x1 - x0, z1 - z0), height, 0.034, 0.012), brass, [(x0 + x1) / 2, 0.858 + height / 2, (z0 + z1) / 2], [0, Math.atan2(-(z1 - z0), x1 - x0), 0]);
    addStrut(-0.338, 0.15, 0.118, -1.215, 0.046), addStrut(0.095, 0.15, 0.092, -0.67), addStrut(0.385, 0.15, 0.39, -0.2), list.add(roundedBox(1.3, 0.03, 0.02, 8e-3), brass, [75e-4, 0.874, 0.152]);
    {
      let rimLine = offsetOutline(plan, -(RIM_T + 0.03));
      for (let index = 5; index < rimLine.length - 2; index += 6) list.add(sphereGeometry(8e-3, 8, 4, 0, TAU, 0, QUARTER_PI2), brass, [rimLine[index][0], 0.861, rimLine[index][1]]);
    }
    list.add(paintSolidUv(sweepProfile([[-0.014, 0], [-0.014, 0.047], [-0.011, 0.0495], [0.011, 0.0495], [0.014, 0.047], [0.014, 0]], bridge.map((k) => vec3(k.x, 0.832, k.z)), { closed: false }), "darkWood"), atlas, null, null, null, true), list.add(paintSolidUv(sweepProfile([[-0.016, 0], [-0.016, 0.056], [-0.013, 0.0585], [0.013, 0.0585], [0.016, 0.056], [0.016, 0]], bassBridge.map((k) => vec3(k.x, 0.832, k.z)), { closed: false }), "darkWood"), atlas, null, null, null, true);
    {
      let stringBuilder = createMeshBuilder(), damperFeltBuilder = createMeshBuilder(), damperBuilder = createMeshBuilder(), pinBuilder = createMeshBuilder(), steelUv = detailUv("tri"), copperUv = detailUv("bi"), woundUv = detailUv("wound"), steelRect = solidUvRect("steel"), feltRect = solidUvRect("feltRed"), addString = (from, to, thickness, uv) => {
        let dx = to[0] - from[0], dz = to[2] - from[2], length = Math.hypot(dx, dz), halfX = -dz / length * thickness / 2, halfZ = dx / length * thickness / 2;
        stringBuilder.quad([from[0] - halfX, from[1], from[2] - halfZ], [from[0] + halfX, from[1], from[2] + halfZ], [to[0] + halfX, to[1], to[2] + halfZ], [to[0] - halfX, to[1], to[2] - halfZ], uv);
      }, addPin = (x, z) => pinBuilder.obox([x, 0.875, z], [24e-4, 0, 24e-4], [0, 0.013, 0], [-24e-4, 0, 24e-4], "xXYzZ", steelRect), addDamper = (x, y, z, dirX, dirZ, length) => {
        damperBuilder.obox([x, y + 0.014, z], [-dirZ * 46e-4, 0, dirX * 46e-4], [0, 8e-3, 0], [dirX * length / 2, 0, dirZ * length / 2], "xXYzZ"), damperFeltBuilder.obox([x, y + 3e-3, z], [-dirZ * 4e-3, 0, dirX * 4e-3], [0, 3e-3, 0], [dirX * (length / 2 - 2e-3), 0, dirZ * (length / 2 - 2e-3)], "xXzZ", feltRect);
      }, bridgePoint = (x, z, slope) => {
        for (let index = 0; index < bridge.length - 1; index++) {
          let a = bridge[index], b = bridge[index + 1], sideA = a.x - (x + slope * (z - a.z)), sideB = b.x - (x + slope * (z - b.z));
          if (sideA * sideB <= 0) {
            let ratio = sideA / (sideA - sideB || 1);
            return [lerp(a.x, b.x, ratio), lerp(a.z, b.z, ratio)];
          }
        }
        return [x, z - 0.06];
      }, KEY_END_Z = 0.152;
      for (let key = 0; key < 68; key++) {
        let x = key < 30 ? lerp(-0.3, 0.065, key / 29) : key < 50 ? lerp(0.125, 0.352, (key - 30) / 19) : lerp(0.418, 0.612, (key - 50) / 17), slope = lerp(-0.14, 0, Math.pow(key / 67, 0.7)), [bridgeX, bridgeZ] = bridgePoint(x, KEY_END_Z, slope), norm = Math.hypot(slope, 1), dirX = -slope / norm * -1, dirZ = -1 / norm, pinZ = 0.205 + key % 3 * 0.028;
        if (addString([x, 0.8835, KEY_END_Z], [bridgeX + dirX * 0.105, 0.8835, bridgeZ + dirZ * 0.105], 66e-4, steelUv), addString([x, 0.878, pinZ], [x, 0.8835, KEY_END_Z + 8e-3], 66e-4, steelUv), addPin(x - 2e-3, pinZ), addPin(x + 2e-3, pinZ + 0.092), key < 48) {
          let damperAt = lerp(0.115, 0.04, key / 47);
          addDamper(x + dirX * damperAt, 0.8835, KEY_END_Z + dirZ * damperAt, dirX, dirZ, lerp(0.04, 0.02, key / 47));
        }
      }
      for (let key = 0; key < 20; key++) {
        let x = -0.615 + key * 0.24 / 19, target = bassBridge[Math.round(key / 19 * (bassBridge.length - 1))], dx = target.x - x, dz = target.z - KEY_END_Z, reach = Math.hypot(dx, dz), dirX = dx / reach, dirZ = dz / reach, pinZ = 0.21 + key % 2 * 0.03, isBass = key < 8;
        addString([x, 0.8925, KEY_END_Z], [target.x + dirX * 0.13, 0.8925, target.z + dirZ * 0.13], isBass ? lerp(5e-3, 36e-4, key / 7) : 86e-4, isBass ? woundUv : copperUv), addString([x, 0.879, pinZ], [x, 0.8925, KEY_END_Z + 8e-3], isBass ? 4e-3 : 86e-4, isBass ? woundUv : copperUv), addPin(x - (isBass ? 0 : 25e-4), pinZ), isBass || addPin(x + 25e-4, pinZ + 0.085), addDamper(x + dirX * 0.15, 0.8925, KEY_END_Z + dirZ * 0.15, dirX, dirZ, 0.046);
      }
      list.add(stringBuilder.geo(), atlas, null, null, null, true), list.add(pinBuilder.geo(), atlas, null, null, null, true), list.add(damperFeltBuilder.geo(), atlas, null, null, null, true), list.add(damperBuilder.geo(55), black);
      let feltBuilder = createMeshBuilder();
      feltBuilder.obox([75e-4, 0.8635, 0.176], [0.64, 0, 0], [0, 2e-3, 0], [0, 0, -8e-3], "xXYzZ", feltRect);
      for (let index = 0; index < plateEdge.length - 2; index++) {
        let point = plateEdge[index], next = plateEdge[index + 1];
        feltBuilder.quad([point[0], 0.8632, point[1] - 0.012], [point[0], 0.8632, point[1] - 0.034], [next[0], 0.8632, next[1] - 0.034], [next[0], 0.8632, next[1] - 0.012], feltRect);
      }
      list.add(feltBuilder.geo(), atlas, null, null, null, true);
    }
    list.add(boxGeometry(1.39, 0.082, 0.026), black, [0, 0.629, 0.273]);
    for (let [x0, z0, x1, z1] of [[-0.45, 0.26, -0.5, -1.56], [-0.05, 0.26, 0.02, -1.5], [0.36, 0.26, 0.3, -1.05], [0.6, 0.26, 0.6, -0.42]]) list.add(boxGeometry(Math.hypot(x1 - x0, z1 - z0), 0.07, 0.06), black, [(x0 + x1) / 2, 0.627, (z0 + z1) / 2], [0, Math.atan2(-(z1 - z0), x1 - x0), 0]);
    for (let index = 0; index < 9; index++) {
      let z = 0.1 - index * 0.185, halfWidth = index < 2 ? 0.66 : index < 4 ? 0.58 : index < 6 ? 0.46 : 0.36;
      list.add(boxGeometry(halfWidth * 2, 0.02, 0.022), wood, [lerp(0, -0.26, index / 8) + 0.02, 0.606, z], [0, 0.5, 0], null, "x");
    }
    let lidMatrix = new THREE.Matrix4().makeTranslation(-0.75, 0.93, 0).multiply(new THREE.Matrix4().makeRotationZ(0.6)).multiply(new THREE.Matrix4().makeTranslation(0.75, 0, 0)), lidOutline = offsetOutline([[-HALF_W, 0.13], [-HALF_W, 0], [-HALF_W, -0.5], ...outline.slice(0, -1), [HALF_W, 0.13]], 4e-3);
    list.at(lidMatrix, () => {
      list.add(extrudeFlat(shapeFromPoints(lidOutline.map(([x, z]) => [x, -z])), 0.03, 7e-3, 4, 2), black, [0, -6e-3, 0]), list.add(extrudeFlat(roundedRectShape(1.496, 0.196, 8e-3), 0.03, 7e-3, 4, 2), black, [0, 0.0255, 0.03]), list.rod(brass, [-0.735, 0.0248, 0.1345], [0.735, 0.0248, 0.1345], 42e-4, 8);
      for (let z of [-0.9, -0.2]) list.add(boxGeometry(3e-3, 0.024, 0.085), brass, [-0.7575, 8e-3, z]);
      list.add(creaseByAngle(latheGeometry([[0, 0], [0.016, 0], [0.019, -4e-3], [0.019, -9e-3], [0.012, -0.012], [9e-3, -5e-3], [0, -5e-3]], 14)), brass, [0.56, -6e-3, -0.3]);
    });
    for (let z of [-0.9, -0.2]) list.add(creaseByAngle(latheGeometry([[0, -0.05], [35e-4, -0.048], [58e-4, -0.044], [58e-4, 0.044], [35e-4, 0.048], [0, 0.05]], 10)), brass, [-0.7585, 0.927, z], [QUARTER_PI2, 0, 0]), list.add(boxGeometry(3e-3, 0.034, 0.085), brass, [-0.7535, 0.905, z]);
    {
      let top = vec3(0.56, -0.011, -0.3).applyMatrix4(lidMatrix), lidFoot = [0.612, 0.9, -0.3], dir = top.clone().sub(vec3(...lidFoot)).normalize(), joint = top.clone().addScaledVector(dir, -0.03);
      list.rod(black, lidFoot, [joint.x, joint.y, joint.z], 0.0105, 10, 85e-4), list.rod(brass, [joint.x, joint.y, joint.z], [top.x, top.y, top.z], 9e-3, 10, 65e-4), list.add(roundedBox(0.05, 0.024, 0.034, 5e-3), brass, [0.636, 0.886, -0.3]), list.add(cylinderGeometry(75e-4, 75e-4, 0.042, 8), brass, [0.612, 0.9, -0.3], [QUARTER_PI2, 0, 0]);
    }
    list.add(extrudeAlongX(shapeFromPoints([[0.28, 0.6], [0.586, 0.6], [0.586, 0.668], [0.28, 0.668]]), 1.39, 6e-3, 4, 2), black), list.add(extrudeAlongX(shapeFromPoints([[0.561, 0.668], [0.581, 0.668], [0.581, 0.701], [0.561, 0.701]]), 1.386, 4e-3, 4, 2), black);
    for (let side of [-1, 1]) list.add(roundedBox(0.08, 0.07, 0.165, 6e-3), black, [side * 0.6525, 0.701, 0.4805]);
    list.add(extrudeAlongX(shapeFromPoints([[0.3965, 0.7155], [0.3875, 0.842], [0.3855, 0.8475], [0.381, 0.85], [0.3695, 0.85], [0.374, 0.7155]]), 1.386, 25e-4, 4, 1), black), list.add(detailPlane(0.25, 0.0313, "name", 2), atlas, [0, 0.796, 0.3912], [-0.071, 0, 0], null, true), list.add(boxGeometry(1.384, 0.06, 0.03), black, [0, 0.882, 0.375]), list.add(boxGeometry(1.226, 0.04, 0.164), black, [0, 0.6895, 0.4715]), list.add(paintSolidUv(boxGeometry(1.226, 4e-3, 6e-3), "feltRed"), atlas, [0, 0.7135, 0.3995], null, null, true);
    {
      let keyBuilder = createMeshBuilder(), blackKeyBuilder = createMeshBuilder(), keyPitch = 1.224 / 52, random = seededRng(88), frontZ = 0.557, backZ = 0.398, satinUv = solidUvRect("satin");
      for (let index = 0; index < 52; index++) {
        let x0 = -0.612 + keyPitch * index + 55e-5, x1 = x0 + keyPitch - 11e-4, top = 0.712 + (random() - 0.5) * 5e-4, profile = [[backZ, top], [frontZ - 22e-4, top], [frontZ - 7e-4, top - 6e-4], [frontZ, top - 2e-3], [frontZ, top - 42e-4], [frontZ - 16e-4, top - 42e-4], [frontZ - 16e-4, 0.69]];
        for (let segment = 0; segment < profile.length - 1; segment++) keyBuilder.quad([x0, profile[segment][1], profile[segment][0]], [x0, profile[segment + 1][1], profile[segment + 1][0]], [x1, profile[segment + 1][1], profile[segment + 1][0]], [x1, profile[segment][1], profile[segment][0]]);
        keyBuilder.quad([x0, top, backZ], [x0, top - 28e-4, backZ], [x0, top - 28e-4, frontZ - 1e-3], [x0, top, frontZ - 1e-3]), keyBuilder.quad([x1, top, frontZ - 1e-3], [x1, top - 28e-4, frontZ - 1e-3], [x1, top - 28e-4, backZ], [x1, top, backZ]), keyBuilder.quad([x0, top - 4e-3, frontZ - 16e-4], [x0, 0.69, frontZ - 16e-4], [x0, 0.69, frontZ - 36e-4], [x0, top - 4e-3, frontZ - 36e-4]), keyBuilder.quad([x1, top - 4e-3, frontZ - 36e-4], [x1, 0.69, frontZ - 36e-4], [x1, 0.69, frontZ - 16e-4], [x1, top - 4e-3, frontZ - 16e-4]);
        let note = index % 7;
        if (index < 51 && [0, 2, 3, 5, 6].includes(note)) {
          let center = -0.612 + keyPitch * (index + 1) + [26e-4, 0, -22e-4, 22e-4, 0, -3e-3, 0][note], base = 0.7118, height = 0.0125 + (random() - 0.5) * 4e-4, rearZ = 0.4995, profile = [[-58e-4, 0], [-52e-4, height - 22e-4], [-38e-4, height], [38e-4, height], [52e-4, height - 22e-4], [58e-4, 0]];
          for (let segment = 0; segment < 5; segment++) {
            let a = profile[segment], b = profile[segment + 1], zA = rearZ - a[1] * 0.62, zB = rearZ - b[1] * 0.62;
            blackKeyBuilder.quad([center + a[0], base + a[1], backZ], [center + a[0], base + a[1], zA], [center + b[0], base + b[1], zB], [center + b[0], base + b[1], backZ], satinUv);
          }
          for (let segment = 1; segment < 5; segment++) blackKeyBuilder.tri([center + profile[0][0], base, rearZ], [center + profile[segment + 1 > 5 ? 5 : segment + 1][0], base + profile[segment + 1][1], rearZ - profile[segment + 1][1] * 0.62], [center + profile[segment][0], base + profile[segment][1], rearZ - profile[segment][1] * 0.62], satinUv, satinUv, satinUv);
        }
      }
      list.add(keyBuilder.geo(48), materials.plasticWhite), list.add(blackKeyBuilder.geo(38), atlas, null, null, null, true);
    }
    list.add(frameGeometry(1.376, 0.17, [[0, 0], [0, 0.011], [2e-3, 0.013], [0.026, 0.013], [0.028, 0.011], [0.028, 0]]), black, [0, 0.9, 0.22], [-QUARTER_PI2, 0, 0]);
    for (let side of [-1, 1]) list.add(boxGeometry(0.03, 0.013, 0.17), black, [side * 0.345, 0.9065, 0.22]);
    list.add(roundedBox(0.66, 0.014, 0.052, 4e-3), black, [0, 0.922, 0.25]), list.add(roundedBox(0.66, 9e-3, 8e-3, 3e-3), black, [0, 0.9325, 0.272]), list.at([0, 1.035, 0.2], [-0.3, 0, 0], () => {
      list.add(extrudeUpright(roundedRectShape(0.64, 0.25, 0.014), 0.012, 35e-4, 5, 2), black, [0, 0, -6e-3]);
      for (let side of [-1, 1]) list.add(cylinderGeometry(4e-3, 4e-3, 0.05, 8), brass, [side * 0.22, -0.127, -6e-3], [0, 0, QUARTER_PI2]);
      list.add(boxGeometry(0.016, 4e-3, 0.16), brass, [0, -0.02, -0.084], [0.62, 0, 0]);
    });
    let casterWheel = creaseByAngle(latheGeometry([[7e-3, -62e-4], [0.0235, -66e-4], [0.027, -3e-3], [0.027, 3e-3], [0.0235, 66e-4], [7e-3, 62e-4]], 14), 35), casterFork = extrudeAlongX(shapeFromPoints([[0.014, 0.054], [0.011, 0.043], [-6e-3, 0.0185], [-0.016, 0.0155], [-0.0245, 0.019], [-0.0275, 0.027], [-0.027, 0.04], [-0.021, 0.054]]), 75e-4, 15e-4, 4, 1);
    [[-0.62, 0.3, 0.5], [0.62, 0.3, -0.9], [-0.22, -1.32, 2.2]].forEach(([x, z, heading]) => {
      list.add(chamferedLoft([[0.064, 0.616], [0.064, 0.552], [0.058, 0.546], [0.058, 0.538], [0.05, 0.53], [0.0475, 0.522], [0.0312, 0.118]], 5e-3), black, [x, 0, z]), list.add(chamferedLoft([[0.029, 0.066], [0.0325, 0.07], [0.0335, 0.12], [0.0345, 0.124], [0.0345, 0.13], [0.0318, 0.133]], 4e-3), brass, [x, 0, z]), list.at([x, 0, z], [0, heading, 0], () => {
        list.add(creaseByAngle(latheGeometry([[0, 0.05], [0.012, 0.05], [0.019, 0.054], [0.02, 0.062], [0.016, 0.068], [0, 0.068]], 12)), brass), list.add(casterFork, brass);
        for (let side of [-1, 1]) list.add(casterWheel, brass, [side * 0.0112, 0.027, -0.016], [0, 0, QUARTER_PI2]), list.add(sphereGeometry(6e-3, 8, 4, 0, TAU, 0, QUARTER_PI2), brass, [side * 0.0172, 0.027, -0.016], [0, 0, -side * QUARTER_PI2]);
      });
    }), list.add(roundedBox(0.27, 0.036, 0.1, 6e-3), black, [0, 0.583, 0.36]);
    for (let side of [-1, 1]) list.add(chamferedLoft([[0.019, 0.16, side * 0.098], [0.0185, 0.2, side * 0.097], [0.0225, 0.52, side * 0.084], [0.027, 0.535, side * 0.083], [0.027, 0.567, side * 0.083]], 4e-3), black, [0, 0, 0.36]);
    list.add(extrudeFlat(roundedRectShape(0.29, 0.115, 0.03), 0.072, 7e-3, 6, 2), black, [0, 0.094, 0.37]), list.add(roundedBox(0.2, 0.034, 3e-3, 12e-4), brass, [0, 0.118, 0.4285]);
    let pedal = (() => {
      let shape = new THREE.Shape();
      return shape.moveTo(-75e-4, 0.02), shape.lineTo(-75e-4, -0.04), shape.quadraticCurveTo(-85e-4, -0.06, -0.0155, -0.074), shape.absarc(0, -0.0835, 0.0165, PI_E * 0.82, PI_E * 0.18 + PI_E, false), shape.quadraticCurveTo(85e-4, -0.06, 75e-4, -0.04), shape.lineTo(75e-4, 0.02), deformAndCrease(extrudeFlat(shape, 8e-3, 28e-4, 8, 2), (point) => {
        let ratio = clamp(point.z / 0.1, 0, 1);
        point.y -= 0.02 * ratio * ratio;
      });
    })();
    for (let offset of [-0.07, 0, 0.07]) list.add(pedal, brass, [offset, 0.112, 0.424]), list.add(paintSolidUv(boxGeometry(0.022, 0.016, 2e-3), "slot"), atlas, [offset, 0.118, 0.4302], null, null, true), list.rod(brass, [offset * 0.55, 0.166, 0.375], [offset * 0.55, 0.566, 0.365], 35e-4, 6);
    for (let offset of [-1, 1]) list.rod(brass, [offset * 0.11, 0.15, 0.325], [offset * 0.15, 0.598, 0.09], 55e-4, 8), list.add(sphereGeometry(9e-3, 8, 6), brass, [offset * 0.11, 0.15, 0.325]), list.add(roundedBox(0.03, 0.01, 0.03, 3e-3), brass, [offset * 0.15, 0.603, 0.088]);
    return list.at([0, 0, 1], () => {
      for (let sideX of [-1, 1]) for (let sideZ of [-1, 1]) list.add(chamferedLoft([[0.0185, 0.034], [0.0245, 0.36], [0.0255, 0.37], [0.0255, 0.41]], 3e-3), black, [sideX * 0.4, 0, sideZ * 0.13]), list.add(chamferedLoft([[0.0165, 0], [0.0185, 4e-3], [0.0195, 0.036], [0.0205, 0.04], [0.0205, 0.046], [0.019, 0.049]], 3e-3), brass, [sideX * 0.4, 0, sideZ * 0.13]);
      list.add(extrudeFlat(roundedRectShape(0.9, 0.36, 0.016), 0.058, 4e-3, 5, 2), black, [0, 0.402, 0]), list.add(extrudeFlat(roundedRectShape(0.912, 0.372, 0.02), 0.01, 4e-3, 5, 2), black, [0, 0.458, 0]);
      for (let sideX of [-1, 1]) list.add(creaseByAngle(latheGeometry([[0, 0], [0.012, 0], [0.012, 0.012], [0.03, 0.014], [0.033, 0.018], [0.033, 0.03], [0.029, 0.035], [0.012, 0.036], [0, 0.036]], 20)), black, [sideX * 0.45, 0.431, 0], [0, 0, -sideX * QUARTER_PI2]), list.add(creaseByAngle(latheGeometry([[0, 0.0355], [0.011, 0.0355], [0.01, 0.0385], [0, 0.0395]], 12)), brass, [sideX * 0.45, 0.431, 0], [0, 0, -sideX * QUARTER_PI2]);
      let SEAT_HALF_W = 0.442, SEAT_HALF_D = 0.172, SEAT_ROUND = 0.022, SEAT_TOP = 0.5335, TUFT_PITCH = 0.07, TUFT_ROW_PITCH = 0.1, seatStations = (half, step) => {
        let stations = [];
        for (let angle of [90, 60, 30]) stations.push([-half, -degrees(angle)]);
        let count = Math.round(2 * half / step);
        for (let index = 0; index <= count; index++) stations.push([-half + 2 * half * index / count, 0]);
        for (let angle of [30, 60, 90]) stations.push([half, degrees(angle)]);
        return stations;
      }, stationsX = seatStations(SEAT_HALF_W - SEAT_ROUND, TUFT_PITCH / 3), stationsZ = seatStations(SEAT_HALF_D - SEAT_ROUND, TUFT_ROW_PITCH / 4), positions = [], indices = [], rowSize = stationsX.length, tufts = [];
      for (let z of [-TUFT_ROW_PITCH, 0, TUFT_ROW_PITCH]) for (let x = -0.42; x <= 0.421; x += TUFT_PITCH) Math.abs(x) < 0.4 && Math.abs((Math.round(x / TUFT_PITCH) + Math.round(z / TUFT_ROW_PITCH)) % 2) === 0 && tufts.push([Math.round(x / TUFT_PITCH) * TUFT_PITCH, z]);
      for (let [flatZ, angleZ] of stationsZ) for (let [flatX, angleX] of stationsX) {
        let tanX = Math.abs(angleX) > 1.5 ? 1e6 * Math.sign(angleX) : Math.tan(angleX), tanZ = Math.abs(angleZ) > 1.5 ? 1e6 * Math.sign(angleZ) : Math.tan(angleZ), length = Math.hypot(tanX, 1, tanZ), y = SEAT_TOP - SEAT_ROUND + SEAT_ROUND / length;
        if (!angleX && !angleZ) {
          let fade = smoothRange(0, 0.06, Math.min(SEAT_HALF_W - SEAT_ROUND - Math.abs(flatX), SEAT_HALF_D - SEAT_ROUND - Math.abs(flatZ))), diagA = (flatX / TUFT_PITCH + flatZ / TUFT_ROW_PITCH) / 2, diagB = (-flatX / TUFT_PITCH + flatZ / TUFT_ROW_PITCH) / 2, dimple = 0;
          for (let tuft of tufts) dimple = Math.max(dimple, Math.exp(-((flatX - tuft[0]) ** 2 + (flatZ - tuft[1]) ** 2) / 42e-5));
          y += fade * (78e-4 * Math.pow(Math.abs(sin(PI_E * diagA) * sin(PI_E * diagB)), 0.55) - 42e-4 * dimple) + 3e-3 * (1 - (flatX / SEAT_HALF_W) ** 2) * (1 - (flatZ / SEAT_HALF_D) ** 2);
        }
        positions.push(flatX + SEAT_ROUND * tanX / length, y, flatZ + SEAT_ROUND * tanZ / length);
      }
      for (let row = 0; row < stationsZ.length - 1; row++) for (let column = 0; column < rowSize - 1; column++) {
        let a = row * rowSize + column, b = a + 1, c = a + rowSize, d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
      let seatGeometry = new THREE.BufferGeometry();
      seatGeometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3)), seatGeometry.setIndex(indices), seatGeometry.computeVertexNormals(), list.add(seatGeometry, leather);
      let seatRing = (y, grow = 0) => roundedRectPath(2 * SEAT_HALF_W + grow, 2 * SEAT_HALF_D + grow, SEAT_ROUND + grow / 2, y, 4).map((point) => [point.x, point.y, point.z]);
      list.add(loftSections([seatRing(SEAT_TOP - SEAT_ROUND), seatRing(SEAT_TOP - SEAT_ROUND - 0.02, 5e-3), seatRing(0.468)], { deg: 60 }), leather);
      for (let y of [SEAT_TOP - SEAT_ROUND - 15e-4, 0.4705]) list.add(tubeGeometry(roundedRectPath(2 * SEAT_HALF_W + 4e-3, 2 * SEAT_HALF_D + 4e-3, SEAT_ROUND + 2e-3, y, 4), 42e-4, 5, true), leather);
      for (let [tuftX, tuftZ] of tufts) list.add(sphereGeometry(0.0105, 8, 4, 0, TAU, 0, QUARTER_PI2), leather, [tuftX, SEAT_TOP - 35e-4, tuftZ], null, [1, 0.5, 1]);
    }), list.shift(0, 0, 0.23), makePropInfo("piano", [1.5, 1.78, 2.84], { surf: "wood", mass: 420, colliders: [makeCollider(-0.75, 0, -1.42, 0.75, 0.94, 0.83), makeCollider(-0.46, 0, 1.03, 0.46, 0.54, 1.42)] });
  });
  let archShape = (width, height, baseY = 0) => {
    let shape = new THREE.Shape();
    return shape.moveTo(-width / 2, baseY), shape.lineTo(width / 2, baseY), shape.lineTo(width / 2, baseY + height), shape.absarc(0, baseY + height, width / 2, 0, PI_E, false), shape.lineTo(-width / 2, baseY), shape;
  }, dialDisc = (radius, slot, segments = 28) => {
    let rect = detailUv(slot, 2), geometry = new THREE.CircleGeometry(radius, segments), uvs = geometry.attributes.uv;
    for (let index = 0; index < uvs.count; index++) uvs.setXY(index, rect[0] + (rect[2] - rect[0]) * uvs.getX(index), rect[1] + (rect[3] - rect[1]) * uvs.getY(index));
    return geometry;
  }, resamplePolygon = (points, spacing) => {
    let samples = [], count = points.length, carry = 0;
    for (let index = 0; index < count; index++) {
      let from = points[index], to = points[(index + 1) % count], length = from.distanceTo(to), along = carry;
      for (; along < length; ) samples.push(from.clone().lerp(to, along / length)), along += spacing;
      carry = along - length;
    }
    return samples;
  }, extrudeOutline = (points, halfDepth, slot, grow = 1e-3) => {
    let builder = createMeshBuilder(), rect = detailUv(slot, 1), count = points.length, center = new THREE.Vector3();
    for (let point of points) center.add(point);
    center.multiplyScalar(1 / count);
    for (let index = 0; index < count; index++) {
      let a = points[index], b = points[(index + 1) % count], ex = b.x - a.x, ey = b.y - a.y, length = Math.hypot(ex, ey) || 1, nx = ey / length, ny = -ex / length;
      nx * (a.x - center.x) + ny * (a.y - center.y) < 0 && (nx = -nx, ny = -ny);
      let outerA = [a.x + nx * grow, a.y + ny * grow], outerB = [b.x + nx * grow, b.y + ny * grow], corners = [[outerA[0], outerA[1], a.z - halfDepth], [outerB[0], outerB[1], a.z - halfDepth], [outerB[0], outerB[1], a.z + halfDepth], [outerA[0], outerA[1], a.z + halfDepth]], edge = [corners[1][0] - corners[0][0], corners[1][1] - corners[0][1]];
      edge[0] * ny - edge[1] * nx > 0 ? builder.quad(corners[1], corners[0], corners[3], corners[2], rect) : builder.quad(corners[0], corners[1], corners[2], corners[3], rect);
    }
    return builder.geo();
  }, roller = (radius, width, segments = 12) => creaseByAngle(latheGeometry([[0, -width / 2], [radius * 0.55, -width / 2], [radius * 0.62, -width / 2 + 2e-3], [radius - 4e-3, -width / 2 + 1e-3], [radius, -width / 2 + 5e-3], [radius, width / 2 - 5e-3], [radius - 4e-3, width / 2 - 1e-3], [radius * 0.62, width / 2 - 2e-3], [radius * 0.55, width / 2], [0, width / 2]], segments), 40).rotateZ(QUARTER_PI2);
  define("speaker", null, (list) => {
    let atlas = lobbyAtlas(), wood = materials.woodDark, brass = materials.brass, FRONT_Z = 0.172, GRILLE_Y = 0.6;
    for (let sideX of [-1, 1]) for (let sideZ of [-1, 1]) list.rod(wood, [sideX * 0.26, 0.09, sideZ * 0.12], [sideX * 0.283, 0.026, sideZ * 0.143], 0.024, 10, 0.0155, "y"), list.rod(brass, [sideX * 0.2815, 0.032, sideZ * 0.1415], [sideX * 0.287, 0, sideZ * 0.147], 0.0168, 10, 0.014);
    list.add(extrudeFlat(roundedRectShape(0.66, 0.38, 0.012), 0.03, 5e-3, 4), wood, [0, 0.08, 0], null, null, "x"), list.add(extrudeFlat(roundedRectShape(0.64, 0.362, 0.01), 0.014, 4e-3, 4), wood, [0, 0.108, 0], null, null, "x"), list.add(extrudeUpright(archShape(0.624, 0.712), 0.344, 0.012, 20), wood, [0, 0.108, -FRONT_Z], null, null, "y");
    {
      let frontShape = archShape(0.6, 0.7);
      frontShape.holes.push(new THREE.Path(archShape(0.53, 0.675, 0.03).getPoints(14))), list.add(extrudeUpright(frontShape, 0.012, 4e-3, 14), wood, [0, 0.12, FRONT_Z - 4e-3], null, null, "y"), list.add(projectDetailUv(new THREE.ShapeGeometry(archShape(0.53, 0.675, 0.03), 14), (x, y) => [452 + (x / 0.53 + 0.5) * 504, 4 + (1 - (y - 0.03) / 0.94) * 824]), atlas, [0, 0.12, FRONT_Z + 12e-4], null, null, true);
    }
    list.add(projectDetailUv(new THREE.ShapeGeometry(archShape(0.44, 0.2), 14), (x, y) => [962 + (x / 0.44 + 0.5) * 252, 2 + (1 - y / 0.42) * 252]), atlas, [0, GRILLE_Y, FRONT_Z + 3e-3], null, null, true);
    {
      let arch = [[-0.22, GRILLE_Y, FRONT_Z + 8e-3], [-0.22, GRILLE_Y + 0.2, FRONT_Z + 8e-3]];
      for (let index = 1; index < 12; index++) {
        let angle = PI_E - index / 12 * PI_E;
        arch.push([cos(angle) * 0.22, GRILLE_Y + 0.2 + sin(angle) * 0.22, FRONT_Z + 8e-3]);
      }
      arch.push([0.22, GRILLE_Y + 0.2, FRONT_Z + 8e-3], [0.22, GRILLE_Y, FRONT_Z + 8e-3]), list.add(tubeGeometry(arch, 9e-3, 6), brass);
      for (let index = 0; index < 9; index++) {
        let angle = degrees(18 + index * 18), dirX = cos(angle), dirY = sin(angle), reachX = 0.22 / Math.max(1e-3, Math.abs(dirX)), reach = reachX * dirY <= 0.2 ? reachX : 0.2 * dirY + Math.sqrt(0.04 * dirY * dirY + 84e-4);
        list.rod(brass, [dirX * 0.05, GRILLE_Y + dirY * 0.05, FRONT_Z + 7e-3], [dirX * (reach - 6e-3), GRILLE_Y + dirY * (reach - 6e-3), FRONT_Z + 7e-3], index % 2 ? 38e-4 : 52e-4, 6);
      }
      for (let radius of [0.058, 0.13]) list.add(torusGeometry(radius, 4e-3, 5, 16, PI_E), brass, [0, GRILLE_Y, FRONT_Z + 8e-3]);
      list.add(roundedBox(0.48, 0.02, 0.022, 6e-3), brass, [0, GRILLE_Y - 6e-3, FRONT_Z + 8e-3]);
    }
    list.add(detailPlane(0.09, 0.0193, "rbadge"), atlas, [0, GRILLE_Y - 0.045, FRONT_Z + 95e-4], null, null, true), list.keep("bulb", dialDisc(0.085, "dial"), lobbyGlow(), [0, 0.36, FRONT_Z + 6e-3], null, null, { uv: true }), list.add(creaseByAngle(latheGeometry([[0.083, 0], [0.104, 0], [0.106, 4e-3], [0.098, 0.012], [0.09, 0.013], [0.085, 9e-3], [0.083, 9e-3]], 28), 40), brass, [0, 0.36, FRONT_Z + 4e-3], [QUARTER_PI2, 0, 0]), list.add(boxGeometry(35e-4, 0.072, 2e-3), materials.blackMetal, [0.0165, 0.39, FRONT_Z + 0.0105], [0, 0, -0.5]), list.add(creaseByAngle(latheGeometry([[0, 0], [9e-3, 0], [9e-3, 3e-3], [5e-3, 6e-3], [0, 6e-3]], 10), 40), brass, [0, 0.36, FRONT_Z + 95e-4], [QUARTER_PI2, 0, 0]);
    let addKnob = (x, y, radius) => {
      list.add(creaseByAngle(latheGeometry([[0, 0], [radius * 1.25, 0], [radius * 1.25, 4e-3], [radius * 1.05, 6e-3]], 16), 40), brass, [x, y, FRONT_Z + 8e-3], [QUARTER_PI2, 0, 0]), list.add(creaseByAngle(latheGeometry([[radius, 4e-3], [radius * 0.96, 0.02], [radius * 0.82, 0.026], [radius * 0.5, 0.027], [radius * 0.46, 0.03], [0, 0.03]], 16), 35), materials.blackMetal, [x, y, FRONT_Z + 8e-3], [QUARTER_PI2, 0, 0]), list.add(boxGeometry(radius * 0.12, radius * 0.5, 2e-3), brass, [x, y + radius * 0.55, FRONT_Z + 0.0355]);
    };
    return addKnob(-0.19, 0.34, 0.027), addKnob(0.19, 0.34, 0.027), addKnob(-0.085, 0.238, 0.016), addKnob(0.085, 0.238, 0.016), list.add(roundedBox(0.5, 0.01, 0.01, 3e-3), brass, [0, 0.19, FRONT_Z + 8e-3]), list.add(detailPlane(0.5, 0.666, "back"), atlas, [0, 0.5, -FRONT_Z - 5e-4], [0, PI_E, 0], null, true), makePropInfo("speaker", [0.66, 1.14, 0.38], { surf: "wood", mass: 35, colliders: [makeCollider(-0.33, 0, -0.19, 0.33, 1.12, 0.19)], light: { pos: [0, 0.4, 0.3], color: 16751164, intensity: 0.5, range: 3 } });
  }), define("elevatorDoor", null, (list) => {
    let atlas = lobbyAtlas(), glow = lobbyGlow(), brass = materials.brass, black = materials.blackMetal;
    for (let side of [-1, 1]) {
      list.add(roundedBox(0.594, 2.2, 0.016, 3e-3), brass, [side * 0.3, 0, 0.01]), list.add(frameGeometry(0.594, 2.2, [[0, 0], [0, 5e-3], [4e-3, 8e-3], [0.042, 8e-3], [0.048, 3e-3], [0.048, 0]]), brass, [side * 0.3, 0, 0.016]), list.add(roundedBox(0.5, 0.05, 7e-3, 3e-3), brass, [side * 0.3, -0.36, 0.0205]);
      for (let index = 0; index < 9; index++) list.add(cylinderGeometry(0.024, 0.024, 0.6, 6), brass, [side * (0.076 + index * 0.056), -0.71, 0.0165], null, [1, 1, 0.28]);
      for (let index = 0; index < 6; index++) {
        let angle = degrees(9 + index * 15), dirX = cos(angle), dirY = sin(angle), inner = 0.31, outer = Math.min(0.49 / dirX, 1.3 / dirY) - 0.012, middle = (inner + outer) / 2;
        list.add(boxGeometry(outer - inner, 45e-4, 3e-3), black, [side * (0.05 + dirX * middle), -0.32 + dirY * middle, 0.0185], [0, 0, side * angle]);
      }
      for (let radius of [0.12, 0.2, 0.28]) list.add(torusGeometry(radius, 45e-4, 4, 10, QUARTER_PI2), brass, [side * 0.05, -0.32, 0.0185], [0, 0, side > 0 ? 0 : QUARTER_PI2]);
      for (let y of [0.99, 1.02]) list.add(boxGeometry(0.47, 4e-3, 3e-3), black, [side * 0.3, y, 0.0185]);
      list.add(roundedBox(0.022, 2.2, 0.05, 4e-3), black, [side * 0.611, 0, 0.025]), list.add(roundedBox(0.158, 0.15, 0.08, 5e-3), brass, [side * 0.69, -1.025, 0.04]);
    }
    list.add(boxGeometry(8e-3, 2.2, 0.012), black, [0, 0, 0.02]), list.add(roundedBox(1.22, 0.022, 0.05, 4e-3), black, [0, 1.111, 0.025]), list.add(sweepProfile([[-0.07, 0], [-0.07, 0.03], [-0.062, 0.038], [-0.05, 0.038], [-0.046, 0.05], [-0.02, 0.05], [-0.016, 0.062], [0.03, 0.062], [0.036, 0.07], [0.052, 0.07], [0.058, 0.062], [0.07, 0.05], [0.07, 0]], [[-0.69, -0.95, 0], [-0.69, 1.2, 0], [0.69, 1.2, 0], [0.69, -0.95, 0]], { closed: false, up: vec3(0, 0, 1), deg: 35 }), brass), list.add(roundedBox(1.6, 0.03, 0.085, 6e-3), brass, [0, 1.295, 0.0425]), list.add(roundedBox(1.55, 0.016, 0.078, 5e-3), brass, [0, 1.272, 0.039]), list.add(roundedBox(1.2, 0.012, 0.07, 3e-3), black, [0, -1.094, 0.035]);
    for (let z of [0.018, 0.034, 0.056]) list.add(boxGeometry(1.19, 3e-3, 5e-3), brass, [0, -1.0875, z]);
    {
      let arch = new THREE.Shape();
      arch.moveTo(0.19, 0), arch.absarc(0, 0, 0.19, 0, PI_E, false), arch.lineTo(0.19, 0), list.add(extrudeUpright(arch, 0.02, 4e-3, 14), brass, [0, 1.308, 0]), list.add(detailPlane(0.33, 0.1768, "ind"), glow, [0, 1.308 + 4e-3 + 0.0884, 0.0206], null, null, true);
      let hubY = 1.312 + 0.1768 * 18 / 240, angle = PI_E * (1 - 6.5 / 7);
      list.add(boxGeometry(0.108, 35e-4, 2e-3), brass, [cos(angle) * 0.056, hubY + sin(angle) * 0.056, 0.0225], [0, 0, angle]), list.add(cylinderGeometry(8e-3, 8e-3, 4e-3, 10), brass, [0, hubY, 0.0225], [QUARTER_PI2, 0, 0]);
    }
    list.add(roundedBox(0.1, 0.24, 0.012, 4e-3), brass, [0.92, 0, 6e-3]), list.add(detailPlane(0.036, 0.036, "btnUp", 3), glow, [0.92, 0.035, 0.0128], null, null, true), list.add(detailPlane(0.036, 0.036, "btnDn", 3), atlas, [0.92, -0.035, 0.0128], null, null, true);
    for (let y of [0.035, -0.035]) list.add(torusGeometry(0.0195, 3e-3, 5, 18), brass, [0.92, y, 0.0125]);
    list.add(detailPlane(0.076, 0.0285, "plq"), atlas, [0.92, 0.092, 0.0128], null, null, true), list.add(cylinderGeometry(7e-3, 7e-3, 4e-3, 10), black, [0.92, -0.092, 0.013], [QUARTER_PI2, 0, 0]);
    for (let side of [-1, 1]) for (let sideY of [-1, 1]) list.add(cylinderGeometry(35e-4, 35e-4, 3e-3, 6), black, [0.92 + side * 0.04, sideY * 0.108, 0.0125], [QUARTER_PI2, 0, 0]);
    return makePropInfo("elevatorDoor", [1.94, 2.6, 0.085], { surf: "metal", wall: true, mountY: 1.1, mass: 300, colliders: [makeCollider(-0.76, -1.1, 0, 0.76, 1.31, 0.07)] });
  }), define("luggageCart", null, (list) => {
    let brass = materials.brass, wood = materials.woodDark, rubber = materials.rubber;
    list.add(extrudeFlat(roundedRectShape(1.1, 0.6, 0.05), 0.05, 7e-3, 5), wood, [0, 0.16, 0], null, null, "x"), list.add(extrudeFlat(roundedRectShape(1.04, 0.54, 0.032), 0.021, 4e-3, 5), materials.carpetLobby, [0, 0.208, 0]), list.add(tubeGeometry(roundedRectPath(1.046, 0.546, 0.034, 0.2105, 4), 4e-3, 5, true), brass), list.add(tubeGeometry(roundedRectPath(1.13, 0.63, 0.075, 0.2, 4), 0.012, 6, true), brass);
    for (let [x, z] of [[-0.3, 0.315], [0.3, 0.315], [-0.3, -0.315], [0.3, -0.315], [0.565, 0.14], [0.565, -0.14], [-0.565, 0.14], [-0.565, -0.14]]) {
      let postX = Math.abs(x) > 0.5 ? Math.sign(x) * 0.54 : x, postZ = Math.abs(x) > 0.5 ? z : Math.sign(z) * 0.29;
      list.rod(brass, [postX, 0.195, postZ], [x, 0.2, z], 7e-3, 6);
    }
    let addCollar = (x, y, z, radius = 0.016, height = 0.03) => list.add(creaseByAngle(latheGeometry([[radius, -height / 2], [radius + 5e-3, -height / 2 + 3e-3], [radius + 7e-3, 0], [radius + 5e-3, height / 2 - 3e-3], [radius, height / 2]], 12), 40), brass, [x, y, z]);
    for (let side of [-1, 1]) {
      let x = side * 0.5;
      list.add(tubeGeometry(splinePoints([[x, 0.2, -0.27], [x, 0.9, -0.27], [x, 1.4, -0.26], [x, 1.66, -0.17], [x, 1.76, 0], [x, 1.66, 0.17], [x, 1.4, 0.26], [x, 0.9, 0.27], [x, 0.2, 0.27]], 30), 0.016, 7), brass);
      for (let sideZ of [-1, 1]) list.add(creaseByAngle(latheGeometry([[0.034, 0], [0.036, 4e-3], [0.036, 8e-3], [0.024, 0.016], [0.022, 0.05], [0.016, 0.052]], 14), 40), brass, [x, 0.208, sideZ * 0.27]), addCollar(x, 0.9, sideZ * 0.27), addCollar(x, 0.55, sideZ * 0.27, 0.016, 0.018);
      list.add(creaseByAngle(latheGeometry([[0.016, 0], [0.024, 6e-3], [0.02, 0.016], [0.012, 0.02], [0.012, 0.026], [0.024, 0.036], [0.03, 0.052], [0.026, 0.068], [0.012, 0.079], [0, 0.081]], 14), 40), brass, [x, 1.752, 0]), list.add(sphereGeometry(0.021, 10, 6), brass, [side * 0.37, 1.64, 0]), list.rod(brass, [side * 0.3, 1.755, 0], [side * 0.3, 1.645, 0], 6e-3, 6);
      for (let sideZ of [-1, 1]) {
        let x = side * 0.42, z = sideZ * 0.22;
        list.add(roller(0.05, 0.03, 12), rubber, [x, 0.05, z]), list.add(cylinderGeometry(0.02, 0.02, 0.034, 10), brass, [x, 0.05, z], [0, 0, QUARTER_PI2]);
        for (let side of [-1, 1]) list.add(creaseByAngle(new THREE.ExtrudeGeometry(new THREE.Shape([vec2(-0.022, 0), vec2(0.022, 0), vec2(0.03, 0.07), vec2(0.022, 0.1), vec2(-0.022, 0.1), vec2(-0.03, 0.07)]), { depth: 4e-3, bevelEnabled: false }), 30), brass, [x + side * 0.019 - 2e-3, 0.036, z], [0, QUARTER_PI2, 0]);
        list.add(roundedBox(0.046, 8e-3, 0.06, 3e-3), brass, [x, 0.138, z]), list.add(cylinderGeometry(0.03, 0.03, 0.012, 12), brass, [x, 0.151, z]);
      }
    }
    return list.rod(brass, [-0.5, 1.76, 0], [0.5, 1.76, 0], 0.014, 8), list.rod(brass, [-0.37, 1.64, 0], [0.37, 1.64, 0], 8e-3, 7), makePropInfo("luggageCart", [1.14, 1.83, 0.64], { surf: "metal", mass: 30, colliders: [makeCollider(-0.56, 0, -0.31, 0.56, 0.26, 0.31)] });
  }), define("suitcase", (list) => (list.variant | 0) % 3, (list, options) => {
    let variant = (options.variant | 0) % 3, atlas = lobbyAtlas(), brass = materials.brass;
    if (variant === 1) {
      let tan = fine("leatherTan"), black = fine("leatherBlack"), centerY = 0.215;
      list.add(softBoxGeometry(0.62, 0.42, 0.2, { r: 0.03, seg: [6, 4, 2], arc: 4, crown: { pz: 6e-3, nz: 6e-3 }, lump: 2e-3, seed: 21 }), tan, [0, centerY, 0]);
      for (let offsetY of [0.034, -0.092, 0.092]) list.add(sweepProfile([[-3e-3, -6e-3], [35e-4, -6e-3], [35e-4, 6e-3], [-3e-3, 6e-3]], roundedRectPath(offsetY === 0.034 ? 0.62 : 0.606, offsetY === 0.034 ? 0.42 : 0.406, offsetY === 0.034 ? 0.03 : 0.024, offsetY, 4, "xy"), { up: vec3(0, 0, 1), deg: 50 }), offsetY === 0.034 ? black : tan, [0, centerY, 0]);
      for (let x of [-0.17, 0.17]) list.add(sweepProfile([[-95e-4, -0.018], [95e-4, -0.018], [95e-4, 0.018], [-95e-4, 0.018]], roundedRectPath(0.2, 0.42, 0.03, x, 4, "zy"), { up: vec3(1, 0, 0), deg: 50 }), black, [0, centerY, 0]), list.add(frameGeometry(0.052, 0.04, [[0, 0], [0, 6e-3], [7e-3, 6e-3], [7e-3, 0]]), brass, [x, 0.3, 0.1085]), list.rod(brass, [x - 0.02, 0.3, 0.113], [x + 0.014, 0.3, 0.113], 22e-4, 5), list.add(roundedBox(0.044, 0.012, 7e-3, 2e-3), black, [x, 0.262, 0.111]), list.add(roundedBox(0.03, 0.044, 0.01, 3e-3), brass, [x * 0.42, 0.398, 0.1], [-0.1, 0, 0]);
      for (let sideX of [-1, 1]) for (let sideY of [-1, 1]) for (let sideZ of [-1, 1]) list.add(sphereGeometry(0.034, 8, 5), brass, [sideX * 0.288, centerY + sideY * 0.188, sideZ * 0.078], null, [1, 1, 0.85]);
      list.add(filletTube([[-0.075, 0.428, 0], [-0.062, 0.468, 0], [0.062, 0.468, 0], [0.075, 0.428, 0]], 75e-4, 0.024, 6), black, null, null, [1, 1, 1.7]);
      for (let side of [-1, 1]) list.add(roundedBox(0.026, 8e-3, 0.036, 3e-3), brass, [side * 0.075, 0.428, 0]), list.add(torusGeometry(0.011, 28e-4, 5, 10), brass, [side * 0.075, 0.438, 0], [0, QUARTER_PI2, 0]);
      return list.add(detailPlane(0.13, 0.13, "st1"), atlas, [-0.02, 0.2, 0.1068], [0, 0, 0.12], null, true), list.add(detailPlane(0.15, 0.095, "st2"), atlas, [0.07, 0.115, 0.1066], [0, 0, -0.2], null, true), list.add(detailPlane(0.1, 0.113, "st3"), atlas, [0.06, 0.25, -0.1068], [0, PI_E, 0.3], null, true), list.add(makeDoubleSided(detailPlane(0.05, 0.08, "tag")), atlas, [0.105, 0.385, 0.111], [0.12, 0, -0.3], null, true), makePropInfo("suitcase", [0.62, 0.47, 0.21], { surf: "fabric", dynamic: true, mass: 12 });
    }
    let [caseW, caseH, caseD, shellMat] = variant === 0 ? [0.46, 0.64, 0.27, materials.plasticBlack] : [0.36, 0.5, 0.22, materials.plasticWhite], CASTER_H = 0.055, midY = CASTER_H + caseH / 2, topY = CASTER_H + caseH, ribCount = variant === 0 ? 6 : 5, ribSpan = caseH - 0.1, rubber = materials.rubber, steel = materials.steel;
    list.add(softBoxGeometry(caseW, caseH, caseD, { r: 0.05, seg: [3, ribCount * 2, 2], arc: 4, crown: { pz: 4e-3, nz: 4e-3 }, sculpt: (point, normal, unit) => {
      Math.abs(normal.z) > 0.6 && (point.z -= Math.sign(normal.z) * 8e-3 * (1 - pleatWave(point.y + ribSpan / 2, ribSpan / ribCount, 0.3)) * (1 - Math.pow(Math.abs(unit[0]), 8)));
    } }), shellMat, [0, midY, 0]);
    {
      let seam = roundedRectPath(caseW, caseH, 0.05, 0, 5, "xy");
      list.add(sweepProfile([[-2e-3, -0.011], [2e-3, -0.011], [2e-3, 0.011], [-2e-3, 0.011]], seam, { up: vec3(0, 0, 1), deg: 50 }), rubber, [0, midY, 0]), list.add(extrudeOutline(resamplePolygon(seam, 0.03), 75e-4, "zip", 26e-4), atlas, [0, midY, 0], null, null, true);
      for (let offset of [0.04, -0.02]) list.add(roundedBox(0.012, 0.03, 6e-3, 2e-3), steel, [caseW / 2 + 6e-3, midY + offset, 6e-3], [0, 0, 0.2]), list.add(roundedBox(6e-3, 0.012, 0.012, 2e-3), steel, [caseW / 2 + 4e-3, midY + offset + 0.016, 0]);
    }
    for (let sideX of [-1, 1]) for (let sideZ of [-1, 1]) {
      let x = sideX * (caseW / 2 - 0.05), z = sideZ * (caseD / 2 - 0.045);
      for (let side of [-1, 1]) list.add(cylinderGeometry(0.027, 0.027, 0.012, 12), rubber, [x + side * 95e-4, 0.027, z], [0, 0, QUARTER_PI2]);
      list.add(cylinderGeometry(0.011, 0.011, 0.034, 8), steel, [x, 0.027, z], [0, 0, QUARTER_PI2]), list.add(roundedBox(0.05, 0.034, 0.058, 0.012), shellMat, [x, 0.066, z]), list.add(cylinderGeometry(6e-3, 6e-3, 0.03, 6), steel, [x, 0.045, z]);
    }
    let handleRise = variant === 0 ? 0.3 : 0.03, handleZ = -caseD / 2 + 0.05;
    list.add(roundedBox(0.25, 0.01, 0.056, 4e-3), shellMat, [0, topY + 1e-3, handleZ]);
    for (let side of [-1, 1]) list.add(cylinderGeometry(88e-4, 88e-4, handleRise * 0.55 + 0.012, 8), steel, [side * 0.08, topY + (handleRise * 0.55 + 0.012) / 2, handleZ]), variant === 0 && (list.add(cylinderGeometry(68e-4, 68e-4, handleRise * 0.5, 8), steel, [side * 0.08, topY + handleRise * 0.55 + handleRise * 0.25, handleZ]), list.add(cylinderGeometry(98e-4, 98e-4, 0.01, 8), rubber, [side * 0.08, topY + handleRise * 0.55 + 0.012, handleZ]));
    list.add(softBoxGeometry(0.2, 0.024, 0.032, { r: 0.011, seg: [3, 1, 1], arc: 2, crown: 2e-3 }), rubber, [0, topY + handleRise + 0.012, handleZ]), list.add(roundedBox(0.03, 4e-3, 0.012, 2e-3), steel, [0, topY + handleRise + 0.0245, handleZ]), list.add(filletTube([[-0.062, topY - 4e-3, 0.02], [-0.05, topY + 0.017, 0.02], [0.05, topY + 0.017, 0.02], [0.062, topY - 4e-3, 0.02]], 6e-3, 0.014, 6), rubber, null, null, [1, 1, 1], null), list.add(filletTube([[caseW / 2 - 4e-3, midY - 0.062, 0.03], [caseW / 2 + 0.014, midY - 0.05, 0.03], [caseW / 2 + 0.014, midY + 0.05, 0.03], [caseW / 2 - 4e-3, midY + 0.062, 0.03]], 6e-3, 0.014, 6), rubber);
    for (let y of [midY - caseH * 0.3, midY + caseH * 0.3]) list.add(cylinderGeometry(0.012, 0.014, 0.012, 8), rubber, [-caseW / 2 - 4e-3, y, -caseD * 0.25], [0, 0, QUARTER_PI2]);
    return list.add(roundedBox(0.074, 0.03, 6e-3, 3e-3), shellMat, [0, midY + caseH * 0.36, caseD / 2 + 3e-3]), list.add(detailPlane(0.064, 0.0224, "cbadge"), atlas, [0, midY + caseH * 0.36, caseD / 2 + 64e-4], null, null, true), list.add(detailPlane(0.044, 0.0275, "lock"), atlas, [caseW / 2 + 35e-4, midY + caseH * 0.22, 0.03], [0, QUARTER_PI2, 0], null, true), variant === 2 && (list.add(detailPlane(0.1, 0.063, "st2"), atlas, [0.03, midY - 0.06, caseD / 2 + 62e-4], [0, 0, 0.25], null, true), list.add(detailPlane(0.075, 0.085, "st3"), atlas, [-0.07, midY + 0.03, caseD / 2 + 62e-4], [0, 0, -0.15], null, true)), makePropInfo("suitcase", [caseW + 0.01, 0.055 + caseH + handleRise + 0.03, caseD + 0.02], { surf: "plastic", dynamic: true, mass: variant === 0 ? 14 : 8 });
  });
}
var PI_F = Math.PI, HALF_PI_F = PI_F / 2;
function gridGeometry(columns, rows, sample, { wrapU: wrapU = false, flip: flip = false } = {}) {
  let rowSize = wrapU ? columns : columns + 1, positions = new Float32Array(rowSize * (rows + 1) * 3), indices = [], point = new THREE.Vector3();
  for (let row = 0; row <= rows; row++) for (let column = 0; column < rowSize; column++) {
    sample(column, row, point);
    let offset = (row * rowSize + column) * 3;
    positions[offset] = point.x, positions[offset + 1] = point.y, positions[offset + 2] = point.z;
  }
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    let offset = row * rowSize + column, next = row * rowSize + (column + 1) % rowSize, below = offset + rowSize, belowNext = next + rowSize;
    flip ? indices.push(offset, below, next, next, below, belowNext) : indices.push(offset, next, below, next, belowNext, below);
  }
  let geometry = new THREE.BufferGeometry();
  return geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3)), geometry.setIndex(indices), geometry.computeVertexNormals(), geometry;
}
function chamferedBoard(width, height, depth, axis = "z", chamfer = 4e-3) {
  let shape = new THREE.Shape(), halfW = width / 2, halfH = height / 2;
  shape.moveTo(-halfW + chamfer, -halfH), shape.lineTo(halfW - chamfer, -halfH), shape.lineTo(halfW, -halfH + chamfer), shape.lineTo(halfW, halfH - chamfer), shape.lineTo(halfW - chamfer, halfH), shape.lineTo(-halfW + chamfer, halfH), shape.lineTo(-halfW, halfH - chamfer), shape.lineTo(-halfW, -halfH + chamfer), shape.closePath();
  let geometry = extrudeShape(shape, depth, 0).translate(0, 0, -depth / 2);
  return axis === "x" ? geometry.rotateY(HALF_PI_F) : axis === "y" && geometry.rotateX(-HALF_PI_F), creaseByAngle(geometry, 50);
}
function dropTriangles(geometry, keep) {
  let positions = geometry.attributes.position, indices = geometry.index.array, kept = [], test = (index) => keep(positions.getX(index), positions.getY(index), positions.getZ(index));
  for (let index = 0; index < indices.length; index += 3) test(indices[index]) && test(indices[index + 1]) && test(indices[index + 2]) || kept.push(indices[index], indices[index + 1], indices[index + 2]);
  return geometry.setIndex(kept), geometry;
}
function cushionGeometry(width, height, depth, options = {}) {
  let segsU = options.nu || 12, segsV = options.nv || segsU, plump = options.plump ?? 2.4, roundness = options.round ?? 0.6, pinch = options.pinch ?? 0.05, sag = options.sag || 0, lump = options.lump ?? 5e-3, seed = options.seed || 3, noise = makeValueNoise(seed), pucker = options.pucker ?? 0.2, puckers = options.npuck || 6, backRatio = options.back ?? 1, crease = options.crease ?? 0.22, wave = options.wave ?? 4e-3, droop = options.droop || 0, rowSize = segsU + 1, positions = [], indices = [], point = new THREE.Vector3(), coordinate = (index, count) => {
    let ratio = index / count * 2 - 1;
    return lerp(ratio, Math.sin(ratio * HALF_PI_F), 0.5);
  }, addVertex = (column, row, side) => {
    let u = coordinate(column, segsU), v = coordinate(row, segsV), absU = Math.abs(u), absV = Math.abs(v), puff = Math.pow(1 - Math.pow(absU, plump), roundness) * Math.pow(1 - Math.pow(absV, plump), roundness), basePuff = puff, nearV = Math.exp(-Math.pow((1 - absV) / 0.34, 2)), nearU = Math.exp(-Math.pow((1 - absU) / 0.34, 2));
    puff *= 1 + pucker * (nearV * (1 - nearU) * Math.cos(puckers * PI_F * u + side + seed) + nearU * (1 - nearV) * Math.cos(puckers * PI_F * v * height / width + 1.7 * side + seed));
    let edgeU = 1 - absU, edgeV = 1 - absV;
    puff *= 1 + crease * Math.cos(6 * Math.atan2(edgeV, edgeU) + seed * 1.3) * Math.exp(-(edgeU * edgeU + edgeV * edgeV) / 0.09), puff *= 1 - sag * v * 0.45;
    let bumps = (noise.fbm(u * 2.1 + 9 + side * 3.3, v * 2.1 + 4, 3) - 0.5) * 2 * lump, ripple = wave * Math.sin(u * 4.3 + v * 3.1 + seed) - droop * u * u * v * v, depthZ;
    return side > 0 ? depthZ = (depth / 2 + bumps) * puff : options.flat ? depthZ = -options.flat * (1 - Math.pow(1 - Math.min(1, basePuff * 1.45), 2.2)) : depthZ = -(depth / 2 + bumps) * puff * backRatio, point.set(u * width / 2 * (1 - pinch * (1 - v * v)) * (1 - sag * 0.05 * v), v * height / 2 * (1 - pinch * (1 - u * u)), ripple + depthZ), options.sculpt && options.sculpt(point, side, u, v), positions.push(point.x, point.y, point.z), positions.length / 3 - 1;
  }, front = [], back = [];
  for (let row = 0; row <= segsV; row++) for (let column = 0; column <= segsU; column++) front.push(addVertex(column, row, 1));
  for (let row = 0; row <= segsV; row++) for (let column = 0; column <= segsU; column++) back.push(column === 0 || row === 0 || column === segsU || row === segsV ? front[row * rowSize + column] : addVertex(column, row, -1));
  for (let row = 0; row < segsV; row++) for (let column = 0; column < segsU; column++) {
    let a = row * rowSize + column, b = a + 1, c = a + rowSize, d = c + 1;
    indices.push(front[a], front[b], front[c], front[b], front[d], front[c], back[a], back[c], back[b], back[b], back[c], back[d]);
  }
  let geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3)), geometry.setIndex(indices), geometry.computeVertexNormals();
  let edge = [], edgePoint = (column, row) => {
    let offset = front[row * rowSize + column] * 3;
    return { p: vec3(positions[offset], positions[offset + 1], positions[offset + 2]), ox: column === 0 ? -1 : column === segsU ? 1 : 0, oy: row === 0 ? -1 : row === segsV ? 1 : 0 };
  };
  for (let column = 0; column < segsU; column++) edge.push(edgePoint(column, 0));
  for (let column = 0; column < segsV; column++) edge.push(edgePoint(segsU, column));
  for (let column = segsU; column > 0; column--) edge.push(edgePoint(column, segsV));
  for (let column = segsV; column > 0; column--) edge.push(edgePoint(0, column));
  return geometry.userData.edge = edge, geometry;
}
var cushionPiping = (cushion, radius = 45e-4, sides = 4) => tubeGeometry(cushion.userData.edge.map((point) => point.p), radius, sides, true);
function cushionFlange(cushion, width, ruffle = 4e-3) {
  let edge = cushion.userData.edge, count = edge.length;
  return makeDoubleSided(gridGeometry(count, 2, (column, row, point) => {
    let source = edge[column % count], ratio = row / 2;
    point.set(source.p.x + source.ox * width * ratio, source.p.y + source.oy * width * ratio, source.p.z + ruffle * ratio * Math.sin(column * 1.9) - 6e-3 * ratio * ratio);
  }, { wrapU: true }));
}
function bolsterGeometry(halfHeight, radius, taper = 9e-3, startAngle = 0.9) {
  let radiusAt = (point) => halfHeight - taper + taper * point / 16, half = radius / 2, profile = [[-half + 6e-3, 0], [-half - 2e-3, 0.45], [-half - 4e-3, 0.8], [-half, 0.95], [-half + 0.014, 1], [-half * 0.5, 1.015], [0, 1.02], [half * 0.5, 1.015], [half - 0.014, 1], [half, 0.95], [half + 4e-3, 0.8], [half + 2e-3, 0.45], [half - 6e-3, 0]], place = (point, ring, step, size) => {
    let angle = startAngle + step / 16 * TAU, sample = profile[ring];
    point.set(sample[0], Math.max(Math.cos(angle) * size * sample[1], -halfHeight * 0.94), Math.sin(angle) * size * sample[1]);
  };
  return mergeAll([gridGeometry(16, profile.length - 1, (step, ring, unused) => place(unused, ring, step, radiusAt(step))), gridGeometry(1, profile.length - 1, (step, ring, unused) => place(unused, ring, 0, radiusAt(step ? 0 : 16)))], false);
}
function grainedBeam(width, depth, length) {
  let geometry = new THREE.BoxGeometry(width, length, depth).translate(0, length / 2, 0).toNonIndexed(), positions = geometry.attributes.position, normals = geometry.attributes.normal, uvs = geometry.attributes.uv;
  for (let index = 0; index < positions.count; index++) Math.abs(normals.getX(index)) > 0.5 ? uvs.setXY(index, positions.getY(index), positions.getZ(index) + 0.13) : Math.abs(normals.getZ(index)) > 0.5 ? uvs.setXY(index, positions.getY(index), positions.getX(index) + 0.31) : uvs.setXY(index, positions.getX(index), positions.getZ(index));
  return geometry;
}
function defineSoftFurniture({ M: materials, L: library, def: define, lib: libraryMaterial, mt: materialOr, fine: fine, P: props }) {
  define("cushion", (options) => materials[options.mat] ? options.mat : "velvetTeal", (list, options) => {
    let material = fine(materialOr(options.mat, "velvetTeal")), sink = 0.062, cushion = cushionGeometry(0.45, 0.45, 0.244, { nu: 12, plump: 2.5, pinch: 0.055, lump: 4e-3, seed: 5, flat: sink, droop: 0.014, npuck: 5, pucker: 0.2, wave: 3e-3 });
    return list.add(cushion, material, [0, sink, 0], [-HALF_PI_F, 0, 0]), list.add(cushionPiping(cushion, 5e-3, 4), material, [0, sink, 0], [-HALF_PI_F, 0, 0]), makePropInfo("cushion", [0.46, 0.17, 0.46], { surf: "fabric", dynamic: true, mass: 0.6 });
  }), define("sunLounger", null, (list) => {
    let cosBack = Math.cos(0.56), sinBack = Math.sin(0.56), HINGE_Z = -0.26, HINGE_Y = 0.325, wood = materials.woodLight, steel = materials.steel, fabric = materials.fabricCream, capShape = latheGeometry([[0, 32e-4], [45e-4, 24e-4], [65e-4, 0]], 6), addCap = (x, y, z, side) => list.add(capShape, steel, [x, y, z], [0, 0, -side * HALF_PI_F]), slatBar = (x) => chamferedBoard(0.062, 0.016, x, "x", 35e-4);
    for (let side of [-1, 1]) {
      let x = side * 0.3125;
      list.add(chamferedBoard(0.045, 0.058, 1.98, "z", 5e-3), wood, [x, 0.286, 0], null, null, "z"), list.add(deformVertices(chamferedBoard(0.045, 0.07, 0.256, "y", 5e-3), (vertex) => {
        vertex.z *= 0.8 + 0.2 * (vertex.y / 0.256 + 0.5);
      }), wood, [x, 0.134, 0.82], null, null, "y"), list.add(cylinderGeometry(0.017, 0.019, 7e-3, 6), materials.rubber, [x, 35e-4, 0.82]), list.add(deformVertices(chamferedBoard(0.045, 0.07, 0.212, "y", 5e-3), (vertex) => {
        vertex.z *= 0.72 + 0.28 * (vertex.y / 0.212 + 0.5);
      }), wood, [x, 0.156, -0.82], null, null, "y");
      for (let vertex of [0.82, -0.82]) for (let offset of [-0.017, 0.017]) addCap(side * 0.3355, 0.288, vertex + offset, side);
      for (let z of [-0.9675, 0.9675]) list.add(boxGeometry(3e-3, 0.03, 0.019), wood, [side * 0.3352, 0.287, z], null, null, "y");
      list.at([side * 0.258, 0.085, -0.82], [0, 0, HALF_PI_F], null, () => {
        for (let side of [-1, 1]) list.add(creaseByAngle(latheGeometry(side < 0 ? [[0.014, -0.012], [0.03, -0.0145], [0.071, -0.0145]] : [[0.071, 0.0145], [0.03, 0.0145], [0.014, 0.012]], 20), 40), wood, null, null, null, "x");
        list.add(latheGeometry([[0.069, -0.0155], [0.082, -0.0135], [0.085, -6e-3], [0.085, 6e-3], [0.082, 0.0135], [0.069, 0.0155]], 20), materials.rubber), list.add(creaseByAngle(latheGeometry([[6e-3, -0.02], [0.016, -0.018], [0.016, 0.018], [6e-3, 0.02]], 6), 40), steel);
      }), addCap(side * 0.3355, 0.085, -0.82, side);
    }
    list.rod(steel, [-0.335, 0.085, -0.82], [0.335, 0.085, -0.82], 55e-4, 6);
    for (let index of [-0.9675, 0.9675]) list.add(chamferedBoard(0.035, 0.05, 0.58, "x", 4e-3), wood, [0, 0.287, index], null, null, "x");
    for (let index of [-0.225, 0.37]) list.add(chamferedBoard(0.03, 0.036, 0.58, "x", 3e-3), wood, [0, 0.283, index], null, null, "x");
    for (let index = 0; index < 14; index++) list.add(boxGeometry(0.6, 0.016, 0.062), wood, [0, 0.323, -0.19 + index * 0.0885], null, null, "x");
    let quiltSculpt = (seams, buttons, reach) => (point, normal) => {
      for (let seam of seams) {
        let delta = point.z - seam, absDelta = Math.abs(delta);
        if (absDelta > reach * 1.5) continue;
        let weight = absDelta < reach * 0.5 ? 1 : 0.1;
        absDelta > reach * 0.5 && (point.z = seam + Math.sign(delta) * 0.021), point.x -= normal.x * 6e-3 * weight, point.y -= Math.max(0, normal.y) * 0.011 * weight;
      }
      if (normal.y > 0.5) for (let [buttonX, buttonZ] of buttons) {
        let dx = point.x - buttonX, dz = point.z - buttonZ, distance = Math.hypot(dx, dz);
        if (distance > 0.095) continue;
        if (distance < 1e-3) {
          point.y -= 0.012;
          continue;
        }
        let pulled = Math.max(0.03, 0.03 + (distance - 0.05) * 0.42);
        point.x = buttonX + dx / distance * pulled, point.z = buttonZ + dz / distance * pulled, point.y -= 0.012 * Math.exp(-Math.pow(pulled / 0.03, 2) * 1.25);
      }
    }, buttonShape = latheGeometry([[0.013, 0], [95e-4, 4e-3], [0, 6e-3]], 6), addMattress = (width, thickness, length, segments, seams, buttons, seed, noBottom) => {
      let reach = (length - 0.056) / segments, geometry = softBoxGeometry(width, thickness, length, { r: 0.028, seg: [8, 1, segments], arc: 2, crown: { py: 3e-3 }, plateau: 5, lump: 1e-3, lumpScale: 5, seed: seed, sculpt: quiltSculpt(seams, buttons, reach) });
      list.add(noBottom ? dropTriangles(geometry, (unused, y) => y < -thickness / 2 + 4e-3) : geometry, fabric);
      for (let side of [1, -1]) {
        let welt = 0.0302 * Math.SQRT1_2, halfX = width / 2 - 0.028, halfZ = length / 2 - 0.028, welY = side * (thickness / 2 - 0.028 + welt), path = [], seamLoop = (side) => {
          for (let seam of side < 0 ? [...seams].reverse() : seams) for (let step of side < 0 ? [2, 1, 0, -1, -2] : [-2, -1, 0, 1, 2]) {
            let depth = [1, 0.45, 0.04][Math.abs(step)];
            path.push(vec3(side * (halfX + welt - 42e-4 * depth), welY - 78e-4 * depth, seam + step * 0.019));
          }
        };
        for (let corner = 0; corner < 4; corner++) {
          let cx = (corner === 0 || corner === 3 ? 1 : -1) * halfX, cz = (corner < 2 ? 1 : -1) * halfZ;
          for (let step = 0; step <= 3; step++) {
            let angle = (corner + step / 3) * HALF_PI_F;
            path.push(vec3(cx + Math.cos(angle) * welt, welY, cz + Math.sin(angle) * welt));
          }
          corner === 1 && side > 0 && seamLoop(-1), corner === 3 && side > 0 && seamLoop(1);
        }
        list.add(tubeGeometry(path, 4e-3, 4, true), fabric);
      }
      for (let [x, z] of buttons) list.add(buttonShape, fabric, [x, thickness / 2 + 3e-3 - 0.0125, z]);
    };
    list.at([0, HINGE_Y, HINGE_Z], [0.56, 0, 0], null, () => {
      for (let side of [-1, 1]) list.add(chamferedBoard(0.04, 0.04, 0.78, "z", 4e-3), wood, [side * 0.27, -6e-3, -0.39], null, null, "z"), list.add(boxGeometry(0.014, 0.02, 0.032), steel, [side * 0.27, -0.035, -0.5]), list.add(cylinderGeometry(4e-3, 4e-3, 0.03, 6), steel, [side * 0.27, -0.038, -0.5], [0, 0, HALF_PI_F]);
      list.add(chamferedBoard(0.036, 0.04, 0.5, "x", 4e-3), wood, [0, -6e-3, -0.762], null, null, "x");
      for (let index = 0; index < 7; index++) list.add(slatBar(0.56), wood, [0, 0.012, -(0.085 + index * 0.1)], null, null, "x");
      list.at([0, 0.0635, -0.4], null, null, () => addMattress(0.6, 0.082, 0.78, 12, [0], [[-0.136, -0.181], [0.136, -0.181], [-0.136, 0.181], [0.136, 0.181]], 21));
      let pillow = cushionGeometry(0.42, 0.2, 0.1, { nu: 10, nv: 6, plump: 2.6, pinch: 0.04, lump: 3e-3, seed: 9, flat: 0.026, npuck: 5, pucker: 0.16, crease: 0.15 });
      list.add(pillow, fabric, [0, 0.13, -0.615], [-HALF_PI_F, 0, 0]), list.add(cushionPiping(pillow, 4e-3, 4), fabric, [0, 0.13, -0.615], [-HALF_PI_F, 0, 0]);
      for (let side of [-1, 1]) {
        let profile = [[0.128, -0.7], [0.113, -0.755], [0.104, -0.785], [0.082, -0.7975], [0.03, -0.797], [-0.03, -0.79], [-0.075, -0.787]];
        list.add(makeDoubleSided(gridGeometry(1, profile.length - 1, (column, row, point) => point.set(side * 0.12 + (column - 0.5) * 0.03, profile[row][0], profile[row][1]))), fabric);
      }
    });
    for (let side of [-1, 1]) {
      list.add(boxGeometry(0.03, 4e-3, 0.06), steel, [side * 0.3125, 0.317, HINGE_Z]), list.add(boxGeometry(5e-3, 0.026, 0.03), steel, [side * 0.2935, 0.326, HINGE_Z]), list.add(cylinderGeometry(55e-4, 55e-4, 0.05, 8), steel, [side * 0.283, HINGE_Y - 4e-3, HINGE_Z], [0, 0, HALF_PI_F]);
      let rack = new THREE.Shape();
      rack.moveTo(-0.93, 0.287), rack.lineTo(-0.63, 0.287), rack.lineTo(-0.63, 0.31), rack.lineTo(-0.645, 0.319);
      for (let notch of [-0.715, -0.775, -0.835, -0.895]) rack.lineTo(notch + 0.013, 0.319), rack.lineTo(notch + 4e-3, 0.305), rack.lineTo(notch - 6e-3, 0.305), rack.lineTo(notch - 0.013, 0.319);
      rack.lineTo(-0.93, 0.319), rack.closePath(), list.add(creaseByAngle(extrudeSideways(rack, 0.022, 0), 40), wood, [side * 0.279, 0, 0], null, null, "z");
    }
    let braceY = HINGE_Y + sinBack * 0.5 - 0.038 * cosBack, braceZ = HINGE_Z - cosBack * 0.5 - 0.038 * sinBack;
    return list.add(filletTube([[-0.27, braceY, braceZ], [-0.27, 0.312, -0.775], [0.27, 0.312, -0.775], [0.27, braceY, braceZ]], 6e-3, 0.022, 6, false, 3), steel), list.at([0, 0.3725, 0.37], null, null, () => addMattress(0.6, 0.082, 1.22, 18, [-0.194, 0.194], [-0.388, 0, 0.388].flatMap((index) => [[-0.136, index], [0.136, index]]), 11, true)), list.add(bolsterGeometry(0.062, 0.46), materials.velvetTeal, [0, 0.4745, 0.8], [0, 0.04, 0]), list.add(gridGeometry(16, 1, (index, ratio, point) => {
      let angle = 0.9 + index / 16 * TAU, radius = (0.062 - 9e-3 + 9e-3 * index / 16) * 1.02 + 15e-4;
      point.set((ratio - 0.5) * 0.05, Math.max(Math.cos(angle) * radius, -0.06), Math.sin(angle) * radius);
    }), fabric, [0, 0.4745, 0.8], [0, 0.04, 0]), makePropInfo("sunLounger", [0.68, 0.82, 2], { surf: "wood", mass: 22, colliders: [makeCollider(-0.34, 0, -1, 0.34, 0.42, 1), makeCollider(-0.34, 0.42, -0.98, 0.34, 0.78, -0.4)] });
  }), define("parasol", (options) => options.open === false ? "c" : "o", (list, options) => {
    let open = options.open !== false, wood = materials.woodLight, metal = materials.steel, fabric = materials.fabricCream, rubber = materials.rubber, RIBS = 8, APEX_Y = 2.58, EDGE_Y = 2.165, HUB_R = 0.03, CANOPY_R = 1.49;
    list.add(creaseByAngle(latheGeometry([[0.266, 0], [0.278, 8e-3], [0.28, 0.022], [0.277, 0.06], [0.264, 0.076], [0.24, 0.084], [0.07, 0.096]], 26), 32), materials.concrete), list.add(creaseByAngle(latheGeometry([[0.078, 0.094], [0.078, 0.101], [0.074, 0.105], [0.037, 0.105], [0.037, 0.3], [0.034, 0.305], [0.0235, 0.305]], 14), 40), metal);
    let y = latheGeometry([[0, 45e-4], [6e-3, 35e-4], [8e-3, 0]], 6);
    for (let index = 0; index < 4; index++) {
      let angle = (index + 0.5) * HALF_PI_F;
      list.add(y, metal, [Math.sin(angle) * 0.06, 0.105, Math.cos(angle) * 0.06]);
    }
    list.rod(metal, [0.03, 0.235, 0], [0.066, 0.235, 0], 5e-3, 6), list.add(creaseByAngle(latheGeometry([[0, 0], [0.017, 0], [0.023, 4e-3], [0.023, 0.014], [0.016, 0.02], [0, 0.021]], 7), 40), rubber, [0.058, 0.235, 0], [0, 0, -HALF_PI_F]);
    for (let index of [-1, 1]) list.add(filletTube([[-0.05, 0.08, 0], [-0.05, 0.122, 0], [0.05, 0.122, 0], [0.05, 0.08, 0]], 55e-4, 0.016, 5, false, 2), metal, [0, 0, index * 0.172]);
    list.add(cylinderGeometry(0.0235, 0.0235, 2.28, 12, true), wood, [0, 1.44, 0], null, null, "y"), list.add(creaseByAngle(latheGeometry([[0.0235, -0.05], [0.027, -0.045], [0.027, 0.045], [0.0235, 0.05]], 12), 40), metal, [0, 1.3, 0]);
    for (let index of [1.275, 1.325]) list.add(y, metal, [0.027, index, 0], [0, 0, -HALF_PI_F]);
    list.add(roundedBox(0.07, 0.125, 0.086, 0.014), metal, [0, 0.8, 0.01]), list.add(cylinderGeometry(0.012, 0.012, 0.012, 8), metal, [0, 0.79, 0.058], [HALF_PI_F, 0, 0]), list.add(roundedBox(0.016, 0.092, 7e-3, 3e-3), metal, [0.022, 0.76, 0.068], [0, 0, 0.65]), list.add(creaseByAngle(latheGeometry([[0, 0], [9e-3, 0], [0.012, 4e-3], [0.0125, 0.05], [9e-3, 0.056], [0, 0.056]], 8), 40), rubber, [0.046, 0.729, 0.071], [HALF_PI_F, 0, 0]), list.add(creaseByAngle(latheGeometry([[0.03, 2.6], [0.035, 2.607], [0.035, 2.616], [0.02, 2.628], [0.017, 2.642], [0.03, 2.66], [0.031, 2.672], [0.018, 2.695], [7e-3, 2.707], [3e-3, 2.71], [0, 2.71]], 12), 35), wood);
    let canopyY = (radius) => APEX_Y - (APEX_Y - EDGE_Y) * (radius - HUB_R) / (CANOPY_R - HUB_R), ribDir = (radius) => {
      let angle = radius / RIBS * TAU;
      return [Math.sin(angle), Math.cos(angle)];
    }, slider = roundedBox(0.036, 0.062, 0.03, 6e-3);
    if (open) {
      list.add(tubeGeometry([[0.012, 0.862, 0.03], [0.026, 1.2, 0.012], [0.034, 1.95 - 0.06, 6e-3]], 24e-4, 3, false, false), fabric), list.add(creaseByAngle(latheGeometry([[0.0235, 2.535], [0.04, 2.54], [0.052, 2.555], [0.052, 2.575], [0.044, 2.582], [0.044, 2.594], [0.03, 2.6]], 12), 40), wood), list.add(creaseByAngle(latheGeometry([[0.0235, -0.045], [0.036, -0.045], [0.04, -0.038], [0.04, -0.016], [0.052, -8e-3], [0.052, 0.014], [0.044, 0.02], [0.044, 0.034], [0.0235, 0.04]], 12), 40), wood, [0, 1.95, 0]), list.add(torusGeometry(0.053, 28e-4, 4, 16), metal, [0, 1.95 + 3e-3, 0], [HALF_PI_F, 0, 0]);
      let a = new THREE.Vector3(), b = new THREE.Vector3(), UP = vec3(0, 1, 0);
      for (let rib = 0; rib < RIBS; rib++) {
        let [dirX, dirZ] = ribDir(rib);
        a.set(dirX * HUB_R, APEX_Y, dirZ * HUB_R), b.set(dirX * CANOPY_R, EDGE_Y, dirZ * CANOPY_R);
        let along = b.clone().sub(a), length = along.length();
        list.addM(grainedBeam(0.02, 0.016, length), wood, frameMatrix(a, along, UP), true), list.addM(slider, fabric, frameMatrix(a.clone().addScaledVector(along, (length - 0.022) / length), along, UP));
        let strutR = 0.72, strutTop = vec3(dirX * strutR, canopyY(strutR) - 0.011, dirZ * strutR), strutBase = vec3(dirX * 0.04, 1.95 + 3e-3, dirZ * 0.04), strut = strutTop.clone().sub(strutBase);
        list.addM(grainedBeam(0.017, 0.013, strut.length()), wood, frameMatrix(strutBase, strut, UP), true), list.addM(boxGeometry(0.026, 0.034, 0.024), metal, frameMatrix(strutTop.clone().addScaledVector(strut, -0.012 / strut.length()), along, UP));
      }
      let canopyPoint = (rib, radius, target) => {
        let [dirX, dirZ] = ribDir(rib);
        return target.set(dirX * radius, canopyY(radius), dirZ * radius);
      }, addPanel = (rib, inner, outer, rings, columns, sag, lift, flatten = 1) => gridGeometry(columns, rings, (column, row, point) => {
        let v = row / rings, u = column / columns, radius = inner + (outer - inner) * v, arc = 4 * u * (1 - u);
        canopyPoint(rib, radius, a), canopyPoint(rib + 1, radius, b), point.lerpVectors(a, b, u), point.y = APEX_Y + (point.y - APEX_Y) * flatten + lift - sag * Math.pow(v, 1.25) * arc;
        let pinch = 1 - 0.022 * arc * Math.pow(v, 5);
        point.x *= pinch, point.z *= pinch;
      }, { flip: true }), parts = [];
      for (let rib = 0; rib < RIBS; rib++) {
        let panel = addPanel(rib, 0.25, 1.5, 7, 8, 0.06, 0.011), positions = panel.attributes.position, edgeStart = 7 * 9;
        parts.push(panel), parts.push(gridGeometry(16, 1, (column, row, point) => {
          let a = edgeStart + (column >> 1), b = edgeStart + (column + 1 >> 1), u = column / 16;
          if (point.set((positions.getX(a) + positions.getX(b)) / 2, (positions.getY(a) + positions.getY(b)) / 2, (positions.getZ(a) + positions.getZ(b)) / 2), row) {
            let grow = 1 + (4e-3 + 7e-3 * Math.sin(u * 9.4 + rib * 2.1)) / 1.45;
            point.x *= grow, point.z *= grow, point.y -= 0.088 + 0.04 * Math.pow(Math.abs(Math.sin(3 * PI_F * u)), 0.7);
          }
        }, { flip: true }));
        let under = addPanel(rib, 0.026, 0.37, 2, 3, 0.012, 0.046, 0.86), underPositions = under.attributes.position;
        parts.push(under), parts.push(gridGeometry(3, 1, (column, row, point) => {
          let index = 8 + column;
          point.set(underPositions.getX(index), underPositions.getY(index) - row * 0.032, underPositions.getZ(index)), row && (point.x *= 1.004, point.z *= 1.004);
        }, { flip: true }));
      }
      return list.add(makeDoubleSided(mergeAll(parts, false)), fabric), makePropInfo("parasol", [3, 2.71, 3], { surf: "fabric", mass: 35, colliders: [makeCollider(-0.06, 0, -0.06, 0.06, 2.6, 0.06), makeCollider(-0.28, 0, -0.28, 0.28, 0.1, 0.28)] });
    }
    let noise = makeValueNoise(17), APEX = 2.6, BOTTOM = 1, TIE_Y = 1.56, SEGMENTS = 32, RINGS = 16, pleat = (angle) => Math.atan2(0.78 * Math.sin(angle), 1 - 0.78 * Math.cos(angle)) / 0.895, furledRadius = (angle) => {
      let ratio = (APEX - angle) / (APEX - BOTTOM), radius = 0.03 + 0.105 * Math.pow(ratio, 0.8) + 0.018 * smoothRange(0.86, 1, ratio);
      return radius += 0.012 * Math.exp(-Math.pow((angle - 2.42) / 0.035, 2)) * (angle < 2.42 ? 0.3 : 1), radius * (1 - 0.3 * Math.exp(-Math.pow((angle - TIE_Y) / 0.085, 2)));
    }, furledPoint = (column, y, target, grow = 0) => {
      let ratio = (APEX - y) / (APEX - BOTTOM), angle = column / SEGMENTS * TAU, phase = angle * RIBS + 2.4 * ratio + 0.6 * Math.sin(ratio * 5), depth = (0.1 + 0.3 * ratio) * (1 - 0.7 * Math.exp(-Math.pow((y - TIE_Y) / 0.07, 2))), radius = furledRadius(y) * (1 + depth * pleat(phase)) + (noise.fbm(angle * 3 + 2, y * 6, 2) - 0.5) * 0.012 * ratio + grow;
      return target.set(Math.sin(angle) * radius, y, Math.cos(angle) * radius);
    }, heights = [...Array(RINGS + 1)].map((_, ring) => lerp(APEX, BOTTOM, Math.pow(ring / RINGS, 0.92)));
    heights[2] = 2.42, heights[10] = TIE_Y, heights.sort((a, b) => b - a);
    let hemWave = (column) => 0.03 * Math.cos(column / SEGMENTS * TAU * RIBS + 2.4) - 0.012;
    list.add(gridGeometry(SEGMENTS, RINGS, (column, row, point) => {
      furledPoint(column, heights[row], point), row === RINGS && (point.y += hemWave(column));
    }, { wrapU: true, flip: true }), fabric), list.add(gridGeometry(SEGMENTS, 1, (column, row, point) => {
      row ? point.set(0, BOTTOM + 0.2, 0) : (furledPoint(column, BOTTOM, point), point.y += hemWave(column));
    }, { wrapU: true, flip: true }), fabric), list.add(gridGeometry(SEGMENTS, 1, (column, row, point) => furledPoint(column, TIE_Y + (row ? -0.02 : 0.02), point, 4e-3), { wrapU: true, flip: true }), fabric);
    {
      let knot = furledPoint(4, TIE_Y, new THREE.Vector3(), 6e-3);
      list.add(roundedBox(0.034, 0.046, 8e-3, 3e-3), metal, [knot.x, knot.y, knot.z], [0, Math.atan2(knot.x, knot.z), 0]), list.add(makeDoubleSided(gridGeometry(1, 3, (column, row, point) => point.set(knot.x * (1 + 0.03 * row) + (column - 0.5) * 0.03, TIE_Y - 0.01 - row * 0.045, knot.z * (1.02 + 0.05 * row) + 0.012))), fabric);
    }
    for (let rib = 0; rib < RIBS; rib++) {
      let angle = (rib + 0.3) / RIBS * TAU, dirX = Math.sin(angle), dirZ = Math.cos(angle), hub = vec3(dirX * 0.07, 1.4, dirZ * 0.07), strut = vec3(dirX * 0.105, 1.062, dirZ * 0.105).sub(hub);
      list.addM(grainedBeam(0.02, 0.016, strut.length()), wood, frameMatrix(hub, strut, vec3(dirX, 0, dirZ)), true), list.addM(slider, fabric, frameMatrix(hub.clone().addScaledVector(strut, 1 - 0.02 / strut.length()), strut, vec3(dirX, 0, dirZ)));
    }
    return list.add(creaseByAngle(latheGeometry([[0.0235, 2.56], [0.034, 2.585], [0.03, 2.6]], 10), 40), wood), makePropInfo("parasol", [0.56, 2.71, 0.56], { surf: "fabric", mass: 35, colliders: [makeCollider(-0.1, 0, -0.1, 0.1, 2.6, 0.1), makeCollider(-0.28, 0, -0.28, 0.28, 0.1, 0.28)] });
  });
  function duvetGeometry(halfWidth, z0, z1, drop, { r: radius = 0.06, nx: nx = 24, nz: nz = 20, ne: ne = 7, quilt: quilt = 0, cellsX: cellsX = 6, cellsZ: cellsZ = 5, seed: seed = 5, fold: fold = 0.016, foot: foot = true, rumple: rumple = 0.01 } = {}) {
    let arc = PI_F * radius / 2, noise = makeValueNoise(seed), xs = [], zs = [];
    for (let index = ne; index >= 1; index--) xs.push(-halfWidth - (arc + drop) * Math.pow(index / ne, 1.2));
    for (let index = 0; index <= nx; index++) xs.push(-halfWidth + 2 * halfWidth * index / nx);
    for (let index = 1; index <= ne; index++) xs.push(halfWidth + (arc + drop) * Math.pow(index / ne, 1.2));
    for (let index = 0; index <= nz; index++) zs.push(z0 + (z1 - z0) * index / nz);
    if (foot) for (let index = 1; index <= ne; index++) zs.push(z1 + (arc + drop) * Math.pow(index / ne, 1.2));
    let bend = (distance) => distance <= 0 ? [0, 0] : distance < arc ? [radius * Math.sin(distance / radius), radius * (1 - Math.cos(distance / radius))] : [radius, radius + distance - arc];
    return gridGeometry(xs.length - 1, zs.length - 1, (column, row, point) => {
      let x = xs[column], z = zs[row], bendX = bend(Math.abs(x) - halfWidth), bendZ = bend(foot ? z - z1 : -1), fall = Math.max(bendX[1], bendZ[1]), fallRatio = clamp((fall - radius) / drop, 0, 1), px = Math.sign(x) * (Math.min(Math.abs(x), halfWidth) + bendX[0]), pz = Math.min(z, foot ? z1 : z) + bendZ[0], py = -fall;
      if (fall <= 1e-6) {
        let waveX = Math.abs(Math.sin(PI_F * (px + halfWidth) / (2 * halfWidth) * cellsX)), waveZ = Math.abs(Math.sin(PI_F * (pz - z0) / (z1 - z0) * cellsZ));
        py += quilt * Math.pow(waveX * waveZ, 0.45) + (noise.fbm(px * 1.7 + 3, pz * 1.7, 3) - 0.5) * 2 * rumple;
      } else {
        let onSide = bendX[1] > bendZ[1], waveZ = onSide ? pz : px, amount = fold * fallRatio * (0.55 + 0.9 * noise.noise(waveZ * 2.3 + 1.7, seed * 1.3)), sway = Math.sin(waveZ * 8.5 + noise.fbm(waveZ * 1.4 + 7, 1.5, 2) * 7) * amount + amount * 0.6 + 0;
        if (onSide ? px += Math.sign(x) * sway : pz += sway, bendX[1] > 0 && bendZ[1] > 0) {
          let corner = Math.min(bendX[1], bendZ[1]) / (radius + drop);
          px -= Math.sign(x) * 0.07 * corner, pz -= 0.07 * corner;
        }
      }
      point.set(px, py, pz);
    }, { flip: true });
  }
  define("bed", null, (list) => {
    let wood = materials.woodDark, linen = materials.bedLinen, charcoal = materials.fabricCharcoal, velvet = materials.velvetTeal, brass = materials.brass;
    list.add(boxGeometry(1.9, 0.05, 1.98), wood, [0, 0.025, 0]), list.add(sweepProfile([[-0.03, 0], [0, 0], [0, 0.012], [-4e-3, 0.016], [-4e-3, 0.2], [0, 0.204], [0, 0.238], [-6e-3, 0.25], [-0.03, 0.25]], [[-1.01, 0.05, 1.05], [1.01, 0.05, 1.05], [1.01, 0.05, -1.05], [-1.01, 0.05, -1.05]], { deg: 40 }), wood, null, null, null, "x"), list.add(boxGeometry(1.97, 0.02, 2.05), wood, [0, 0.288, 0]), list.add(sweepProfile([[-35e-4, 0], [12e-4, 0], [12e-4, 8e-3], [-35e-4, 8e-3]], [[-1.006, 0.262, 1.046], [1.006, 0.262, 1.046], [1.006, 0.262, -1.046], [-1.006, 0.262, -1.046]], { deg: 60 }), brass);
    for (let side of [-1, 1]) list.add(roundedBox(0.05, 0.07, 0.05, 4e-3), brass, [side * 0.992, 0.086, 1.032]);
    list.add(softBoxGeometry(1.94, 0.25, 2.02, { r: 0.06, seg: [6, 1, 6], arc: 4, crown: { py: 0.01 }, plateau: 4, lump: 2e-3, seed: 2 }), linen, [0, 0.42, 0]), list.add(pipingGeometry(1.94, 0.25, 2.02, 0.06, "tb", 5e-3, 4, 4), linen, [0, 0.42, 0]), list.add(duvetGeometry(0.985, -0.34, 1.02, 0.2, { r: 0.06, quilt: 0.013, seed: 5, fold: 0.017 }), linen, [0, 0.6, 0]), list.add(softBoxGeometry(2.07, 0.058, 0.3, { r: 0.0285, seg: [14, 1, 3], arc: 4, crown: { py: 9e-3 }, lump: 9e-3, lumpScale: 3.2, seed: 9 }), linen, [0, 0.606, -0.4], [0.035, 0, 0]), list.add(softBoxGeometry(2.09, 0.02, 0.17, { r: 9e-3, seg: [12, 1, 2], arc: 2, crown: { py: 3e-3 }, lump: 3e-3, lumpScale: 5, seed: 12 }), linen, [0, 0.642, -0.335], [0.02, 4e-3, 0]);
    for (let side of [-1, 1]) list.add(softBoxGeometry(0.02, 0.2, 0.3, { r: 9e-3, seg: [1, 3, 3], arc: 2, lump: 4e-3, seed: 14 + side }), linen, [side * 1.043, 0.52, -0.4], [0, 0, side * 0.05]);
    list.add(duvetGeometry(0.992, 0.42, 0.94, 0.3, { r: 0.068, nx: 20, nz: 6, ne: 6, seed: 21, fold: 0.012, foot: false, rumple: 4e-3 }), charcoal, [0, 0.63, 0]);
    for (let z of [0.42, 0.94]) list.add(tubeGeometry([[-0.99, 0.631, z], [-0.5, 0.633, z + 4e-3], [0, 0.631, z - 3e-3], [0.5, 0.633, z + 3e-3], [0.99, 0.631, z]], 6e-3, 5), charcoal);
    for (let side of [-1, 1]) {
      let pillow = cushionGeometry(0.74, 0.48, 0.2, { nu: 12, nv: 10, plump: 2.3, pinch: 0.035, lump: 6e-3, seed: 30 + side, sag: 0.25, npuck: 7, pucker: 0.14 }), at = [side * 0.47, 0.775, -0.905], turn = [-0.36, side * 0.03, side * -0.015];
      list.add(pillow, linen, at, turn), list.add(cushionFlange(pillow, 0.045, 4e-3), linen, at, turn);
      let cushion = cushionGeometry(0.46, 0.46, 0.17, { nu: 10, plump: 2.4, pinch: 0.05, lump: 6e-3, seed: 40 + side, sag: 0.2, npuck: 5, pucker: 0.18 }), cushionAt = [side * 0.34, 0.76, -0.72], cushionTurn = [-0.52, side * 0.14, side * 0.03];
      list.add(cushion, velvet, cushionAt, cushionTurn), list.add(cushionPiping(cushion, 45e-4, 4), velvet, cushionAt, cushionTurn);
    }
    {
      let bolster = cushionGeometry(0.7, 0.3, 0.15, { nu: 12, nv: 7, plump: 2.6, pinch: 0.03, lump: 4e-3, seed: 50, sag: 0.15, npuck: 6, pucker: 0.12 });
      list.add(bolster, charcoal, [0, 0.768, -0.585], [-0.62, 0, 0]), list.add(cushionPiping(bolster, 45e-4, 4), charcoal, [0, 0.768, -0.585], [-0.62, 0, 0]);
    }
    list.add(roundedBox(2.24, 1.2, 0.05, 8e-3), wood, [0, 0.62, -1.165], null, null, "x");
    let tufts = [];
    for (let row = 0; row <= 4; row++) for (let column = 0; column <= 8; column++) (column + row) % 2 === 0 && row > 0 && row < 4 && column > 0 && column < 8 && tufts.push([-1.016 + column * 0.254, -0.448 + row * 0.224]);
    list.add(softBoxGeometry(2.13, 0.996, 0.1, { r: 0.05, seg: [16, 8, 1], arc: 4, crown: { pz: 0.014 }, plateau: 5, lump: 2e-3, seed: 60, sculpt: (point, normal) => {
      normal.z > 0.3 && (point.z -= 0.026 * dentAt(point.x, point.y, tufts, 0.085));
    } }), charcoal, [0, 0.715, -1.095]), list.add(pipingGeometry(2.13, 0.996, 0.1, 0.05, "f", 55e-4, 5, 4), charcoal, [0, 0.715, -1.095]);
    for (let [x, y] of tufts) list.add(sphereGeometry(0.014, 7, 4), charcoal, [x, 0.715 + y, -1.0535], null, [1, 1, 0.5]);
    return list.add(sweepProfile([[-0.028, -0.062], [0.028, -0.062], [0.028, 0.055], [0.022, 0.062], [-0.022, 0.062], [-0.028, 0.055]], [[-1.092, 0.02, -1.118], [-1.092, 1.222, -1.118], [1.092, 1.222, -1.118], [1.092, 0.02, -1.118]], { closed: false, up: vec3(0, 0, 1), deg: 40 }), wood, null, null, null, "y"), list.add(roundedBox(2.24, 0.03, 0.15, 6e-3), wood, [0, 1.235, -1.115], null, null, "x"), makePropInfo("bed", [2.24, 1.25, 2.38], { surf: "fabric", mass: 140, colliders: [makeCollider(-1.03, 0, -1.05, 1.03, 0.64, 1.05), makeCollider(-1.12, 0, -1.19, 1.12, 1.25, -1.03)] });
  });
}
var PI_S = Math.PI, HALF_PI_S = PI_S / 2, PROP_ATLAS_W = 1024, PROP_ATLAS_H = 1024, turned = (points, segments = 20, deg = 38) => creaseByAngle(latheGeometry(points, segments), deg), propAtlasRect = (x, y, width, height) => atlasUv(x + 1, y + 1, width - 2, height - 2, PROP_ATLAS_W, PROP_ATLAS_H), PROP_SLOTS = { cartonA: propAtlasRect(0, 0, 320, 224), cartonB: propAtlasRect(320, 0, 320, 224), tinA: propAtlasRect(640, 0, 384, 128), tinB: propAtlasRect(640, 128, 384, 128), gauge: propAtlasRect(0, 232, 128, 128), label: propAtlasRect(128, 232, 192, 256), wet: propAtlasRect(320, 232, 256, 512), dial: propAtlasRect(576, 264, 96, 96), plate: propAtlasRect(576, 360, 160, 64), ctrl: propAtlasRect(576, 424, 224, 64), kraft: propAtlasRect(800, 264, 64, 64) }, remapUvs = (geometry, rect) => {
  let uvs = geometry.attributes.uv;
  for (let index = 0; index < uvs.count; index++) uvs.setXY(index, rect[0] + (rect[2] - rect[0]) * uvs.getX(index), rect[1] + (rect[3] - rect[1]) * uvs.getY(index));
  return geometry;
};
function makePropAtlas() {
  let canvas = makeCanvas(PROP_ATLAS_W, PROP_ATLAS_H), context = canvas.getContext("2d"), random = seededRng(515), SANS = '"Segoe UI", Arial, sans-serif', COND = 'Bahnschrift, "Arial Narrow", "Segoe UI", sans-serif', drawText = (text, x, y, font, color = "#111", align = "center") => {
    context.font = font, context.fillStyle = color, context.textAlign = align, context.textBaseline = "middle", context.fillText(text, x, y);
  };
  for (let [originX, brand, caption] of [[0, "HALCYON", "PROVISIONS  \xB7  12 \xD7 750 ml"], [320, "ORBITAL", "DRY GOODS  \xB7  KEEP DRY"]]) {
    context.fillStyle = "#a9824f", context.fillRect(originX, 0, 320, 224);
    for (let k = 0; k < 900; k++) context.fillStyle = `rgba(${60 + random() * 60 | 0},${40 + random() * 40 | 0},20,${0.04 + random() * 0.07})`, context.fillRect(originX + random() * 320, random() * 224, 6 + random() * 26, 1);
    context.fillStyle = "rgba(214,190,140,0.9)", context.fillRect(originX, 96, 320, 30), context.fillStyle = "rgba(60,40,20,0.25)", context.fillRect(originX, 96, 320, 1.5), context.fillRect(originX, 125, 320, 1.5), drawText(brand, originX + 160, 44, `800 34px ${COND}`, "#2a1c10"), drawText(caption, originX + 160, 74, `600 13px ${SANS}`, "#2a1c10"), context.strokeStyle = "#2a1c10", context.lineWidth = 2.5;
    for (let arrowX of [originX + 36, originX + 66]) context.beginPath(), context.moveTo(arrowX, 204), context.lineTo(arrowX, 150), context.moveTo(arrowX - 10, 162), context.lineTo(arrowX, 148), context.lineTo(arrowX + 10, 162), context.stroke();
    context.strokeRect(originX + 22, 140, 60, 70), context.strokeRect(originX + 236, 140, 60, 70), context.beginPath(), context.moveTo(originX + 254, 150), context.lineTo(originX + 278, 150), context.lineTo(originX + 272, 176), context.lineTo(originX + 260, 176), context.closePath(), context.moveTo(originX + 266, 176), context.lineTo(originX + 266, 198), context.moveTo(originX + 254, 200), context.lineTo(originX + 278, 200), context.stroke(), drawText("FRAGILE", originX + 160, 176, `800 20px ${COND}`, "#2a1c10");
  }
  context.fillStyle = "#a9824f", context.fillRect(800, 264, 64, 64);
  for (let [originY, labelColor, ovalColor, name, detail] of [[0, "#a8261a", "#f4e6c4", "POMODORO", "pelati \xB7 2,5 kg"], [128, "#e9dcb6", "#1f4a3a", "OLIVE VERDI", "in salamoia \xB7 2 kg"]]) {
    context.fillStyle = "#b9bcc0", context.fillRect(640, originY, 384, 128), context.fillStyle = labelColor, context.fillRect(640, originY + 14, 384, 100);
    for (let centerX of [736, 928]) context.fillStyle = ovalColor, context.beginPath(), context.ellipse(centerX, originY + 64, 78, 40, 0, 0, TAU), context.fill(), drawText(name, centerX, originY + 58, `800 22px ${COND}`, labelColor), drawText(detail, centerX, originY + 80, `600 11px ${SANS}`, labelColor);
    context.fillStyle = "rgba(0,0,0,0.25)";
    for (let index = 0; index < 8; index++) context.fillRect(640, originY + 2 + index * 1.5 * (index % 2), 384, 1);
  }
  context.fillStyle = "#16171a", context.fillRect(0, 232, 128, 128), context.fillStyle = "#f2efe6", context.beginPath(), context.arc(64, 296, 56, 0, TAU), context.fill(), context.lineWidth = 12, context.strokeStyle = "#c0261c", context.beginPath(), context.arc(64, 296, 40, PI_S * 0.8, PI_S * 1.25), context.stroke(), context.strokeStyle = "#2a9a44", context.beginPath(), context.arc(64, 296, 40, PI_S * 1.25, PI_S * 1.75), context.stroke(), context.strokeStyle = "#c0261c", context.beginPath(), context.arc(64, 296, 40, PI_S * 1.75, PI_S * 2.2), context.stroke(), context.strokeStyle = "#111", context.lineWidth = 4, context.beginPath(), context.moveTo(64, 296), context.lineTo(64 + Math.cos(PI_S * 1.5 + 0.12) * 44, 296 + Math.sin(PI_S * 1.5 + 0.12) * 44), context.stroke(), context.fillStyle = "#111", context.beginPath(), context.arc(64, 296, 6, 0, TAU), context.fill(), drawText("bar", 64, 326, `700 12px ${SANS}`);
  {
    context.fillStyle = "#f3f0e8", context.fillRect(128, 232, 192, 256), context.fillStyle = "#b3160f", context.fillRect(128, 232, 192, 52), drawText("FIRE", 224, 252, `800 26px ${COND}`, "#fff"), drawText("ABC POWDER  6 kg", 224, 273, `700 12px ${SANS}`, "#fff");
    for (let step = 0; step < 3; step++) {
      let y = 296 + step * 46;
      context.fillStyle = "#b3160f", context.fillRect(138, y, 38, 38), drawText(String(step + 1), 157, y + 20, `800 24px ${COND}`, "#fff"), drawText(["PULL THE PIN", "AIM AT THE BASE", "SQUEEZE \xB7 SWEEP"][step], 184, y + 12, `800 13px ${COND}`, "#111", "left"), context.fillStyle = "#555", context.fillRect(184, y + 23, 118, 2), context.fillRect(184, y + 29, 92, 2);
    }
    for (let [index, letter, color] of [[0, "A", "#2a9a44"], [1, "B", "#c0261c"], [2, "C", "#2a5aa8"]]) context.fillStyle = color, context.fillRect(140 + index * 58, 438, 50, 40), drawText(letter, 165 + index * 58, 459, `800 26px ${COND}`, "#fff");
  }
  context.fillStyle = "#e9b20e", context.fillRect(320, 232, 256, 512), drawText("CAUTION", 448, 302, `800 50px ${COND}`, "#15120a"), context.fillStyle = "#15120a", context.beginPath(), context.moveTo(448, 350), context.lineTo(546, 528), context.lineTo(350, 528), context.closePath(), context.fill(), context.fillStyle = "#e9b20e", context.beginPath(), context.moveTo(448, 382), context.lineTo(518, 512), context.lineTo(378, 512), context.closePath(), context.fill(), context.strokeStyle = "#15120a", context.fillStyle = "#15120a", context.lineWidth = 9, context.lineCap = "round", context.beginPath(), context.arc(470, 420, 9, 0, TAU), context.fill(), context.beginPath(), context.moveTo(462, 436), context.lineTo(438, 468), context.lineTo(412, 482), context.moveTo(438, 468), context.lineTo(460, 494), context.moveTo(456, 444), context.lineTo(432, 438), context.moveTo(458, 446), context.lineTo(482, 460), context.stroke(), context.lineWidth = 4, context.beginPath(), context.moveTo(398, 504), context.lineTo(498, 504), context.stroke(), drawText("WET", 448, 588, `800 64px ${COND}`, "#15120a"), drawText("FLOOR", 448, 652, `800 64px ${COND}`, "#15120a"), drawText("PISO MOJADO  \xB7  SOL MOUILL\xC9", 448, 708, `700 13px ${SANS}`, "#15120a");
  {
    context.fillStyle = "#0c0c0d", context.fillRect(576, 264, 96, 96), context.strokeStyle = "#e8e4da", context.lineWidth = 2;
    for (let tick = 0; tick <= 8; tick++) {
      let angle = PI_S * 0.75 + tick / 8 * PI_S * 1.5;
      context.beginPath(), context.moveTo(624 + Math.cos(angle) * 36, 312 + Math.sin(angle) * 36), context.lineTo(624 + Math.cos(angle) * (tick % 4 ? 41 : 45), 312 + Math.sin(angle) * (tick % 4 ? 41 : 45)), context.stroke();
    }
    drawText("OFF", 624, 352, `700 10px ${SANS}`, "#e8e4da"), context.fillStyle = "#c0261c", context.beginPath(), context.arc(660, 282, 3, 0, TAU), context.fill(), context.fillStyle = "#c9ccd0", context.fillRect(576, 360, 160, 64), context.strokeStyle = "#333", context.lineWidth = 1.5, context.strokeRect(580, 364, 152, 56), drawText("VULCANO", 656, 380, `800 20px ${COND}`, "#222"), drawText("MOD. 6B-90   GAS  G20   24 kW", 656, 400, `600 8px ${SANS}`, "#222"), drawText("N\xB0 47-01193", 656, 412, `600 8px ${SANS}`, "#222"), context.fillStyle = "#0b0c0e", context.fillRect(576, 424, 224, 64), drawText("\xB0C", 668, 456, `700 20px ${SANS}`, "#9fb4c4", "left");
    for (let index = 0; index < 3; index++) context.strokeStyle = "#8a8f96", context.lineWidth = 2, context.strokeRect(704 + index * 30, 444, 22, 22), drawText(["\u25B2", "\u25BC", "\u2744"][index], 715 + index * 30, 456, `600 12px ${SANS}`, "#c8ccd2");
    drawText("POLAR 1300", 600, 476, `700 9px ${SANS}`, "#8a8f96", "left");
  }
  return canvasTexture(canvas);
}
function defineServiceProps({ M: materials, def: define, lib: libraryMaterial }) {
  let atlasMaterial = () => libraryMaterial("serviceAtlas", () => new THREE.MeshStandardMaterial({ map: makePropAtlas(), roughness: 0.62, metalness: 0 })), yellowMaterial = () => libraryMaterial("yellow", () => new THREE.MeshStandardMaterial({ color: 15315470, roughness: 0.55 })), redMaterial = () => libraryMaterial("red", () => new THREE.MeshStandardMaterial({ color: 11015182, roughness: 0.28, metalness: 0.15 })), steel = materials.steel, chrome = materials.chrome, black = materials.blackMetal, addLeg = (list, x, z, height = 0.1, radius = 0.02) => list.add(turned([[0, 0], [radius * 0.9, 0], [radius * 1.1, 4e-3], [radius * 1.1, 0.014], [radius * 0.6, 0.02], [radius * 0.6, 0.034], [radius, 0.038], [radius, height]], 10), steel, [x, 0, z]), addHandle = (list, x, z, height, radius, barRadius = 7e-3) => {
    list.add(cylinderGeometry(barRadius, barRadius, radius, 8), chrome, [x, z, height + 0.03], [0, 0, HALF_PI_S]);
    for (let side of [-1, 1]) list.add(cylinderGeometry(barRadius * 0.8, barRadius * 0.8, 0.03, 6), chrome, [x + side * (radius / 2 - 0.02), z, height + 0.015], [HALF_PI_S, 0, 0]);
  }, addHinge = (list, x, y, z) => {
    list.add(cylinderGeometry(6e-3, 6e-3, 0.05, 6), steel, [x, y, z]), list.add(boxGeometry(0.022, 0.044, 3e-3), steel, [x, y, z - 4e-3]);
  };
  define("kitchenCounter", (options) => (options.len || 2).toFixed(2), (list, options) => {
    let length = options.len || 2, bays = Math.max(1, Math.round(length / 0.55)), bayWidth = length / bays, trimLength = length + 0.02;
    list.add(boxGeometry(length - 0.04, 0.1, 0.5), black, [0, 0.05, -0.06]);
    for (let index = 0; index <= bays; index++) addLeg(list, clamp(-length / 2 + bayWidth * index, -length / 2 + 0.04, length / 2 - 0.04), 0.245, 0.1, 0.018);
    list.add(roundedBox(length, 0.78, 0.64, 5e-3), steel, [0, 0.49, -0.02], null, null, "y"), list.add(sweepProfile([[-0.35, 0.88], [0.336, 0.88], [0.346, 0.884], [0.35, 0.894], [0.35, 0.908], [0.346, 0.917], [0.338, 0.92], [-0.318, 0.92], [-0.328, 0.923], [-0.33, 0.932], [-0.33, 1.036], [-0.334, 1.04], [-0.35, 1.04]], [[-trimLength / 2, 0, 0], [trimLength / 2, 0, 0]], { closed: false, deg: 34 }), steel, null, null, null, "x");
    for (let bay = 0; bay < bays; bay++) {
      let x = -length / 2 + bayWidth * (bay + 0.5), isVented = bays > 2 && bay % 4 === 1;
      list.add(roundedBox(bayWidth - 0.012, 0.15, 0.016, 4e-3), steel, [x, 0.785, 0.306], null, null, "x"), list.add(roundedBox(bayWidth - 0.012, 0.52, 0.016, 4e-3), steel, [x, 0.44, 0.306], null, null, "y"), list.add(boxGeometry(bayWidth - 0.02, 0.69, 4e-3), black, [x, 0.525, 0.298]), addHandle(list, x, 0.785, 0.314, bayWidth * 0.5), addHandle(list, x, 0.66, 0.314, bayWidth * 0.5);
      let handleX = x + (bay % 2 ? 1 : -1) * (bayWidth / 2 - 0.012);
      if (addHinge(list, handleX, 0.26, 0.318), addHinge(list, handleX, 0.62, 0.318), isVented) for (let slat = 0; slat < 7; slat++) list.add(boxGeometry(bayWidth * 0.6, 8e-3, 4e-3), black, [x, 0.25 + slat * 0.022, 0.3145]);
    }
    return makePropInfo("kitchenCounter", [length + 0.02, 1.04, 0.7], { surf: "metal", mass: 60 * length, colliders: [makeCollider(-length / 2, 0, -0.35, length / 2, 0.92, 0.35)] });
  }), define("stove", null, (list) => {
    let atlas = atlasMaterial();
    for (let sideX of [-1, 1]) for (let sideZ of [-1, 1]) addLeg(list, sideX * 0.4, sideZ * 0.32, 0.07, 0.024);
    list.add(roundedBox(0.9, 0.84, 0.76, 6e-3), steel, [0, 0.48, 0], null, null, "y"), list.add(roundedBox(0.88, 0.02, 0.62, 4e-3), black, [0, 0.908, 0.05]), list.add(frameGeometry(0.9, 0.66, [[0, 0], [0, 0.012], [4e-3, 0.016], [0.012, 0.016], [0.016, 0.01], [0.016, 0]]).rotateX(-HALF_PI_S), steel, [0, 0.905, 0.05]);
    for (let burner = 0; burner < 6; burner++) {
      let x = (burner % 3 - 1) * 0.28, z = burner < 3 ? -0.1 : 0.2;
      list.add(turned([[0, 0], [0.05, 0], [0.056, 4e-3], [0.056, 8e-3], [0.044, 0.012], [0.044, 0.016], [0.036, 0.02], [0.03, 0.02], [0.03, 0.017], [0, 0.017]], 14), black, [x, 0.918, z]), list.add(torusGeometry(0.071, 5e-3, 4, 16), black, [x, 0.924, z], [HALF_PI_S, 0, 0]);
      for (let turn of [0, HALF_PI_S, PI_S, -HALF_PI_S]) list.at([x, 0, z], [0, turn, 0], () => {
        list.add(boxGeometry(0.012, 0.016, 0.085), black, [0, 0.937, 0.085]), list.add(boxGeometry(0.262, 0.014, 0.012), black, [0, 0.932, 0.126]);
      });
    }
    list.add(roundedBox(0.9, 0.1, 0.035, 8e-3), steel, [0, 0.84, 0.392], [-0.25, 0, 0], null, "x");
    for (let knob = 0; knob < 7; knob++) list.at([-0.36 + knob * 0.12, 0.84, 0.4095], [HALF_PI_S - 0.25, 0, 0], () => {
      list.add(remapUvs(new THREE.CircleGeometry(0.03, 16), PROP_SLOTS.dial).rotateX(-HALF_PI_S), atlas, [0, 6e-4, 0], null, null, true), list.add(turned([[0.021, 1e-3], [0.023, 6e-3], [0.0215, 0.024], [0.018, 0.028], [0, 0.028]], 12), black), list.add(boxGeometry(5e-3, 6e-3, 0.036), steel, [0, 0.0285, 0]);
    });
    list.add(roundedBox(0.82, 0.52, 0.022, 6e-3), steel, [0, 0.45, 0.387], null, null, "x"), list.add(frameGeometry(0.56, 0.26, [[0, 0], [0, 5e-3], [4e-3, 8e-3], [0.014, 8e-3], [0.02, 3e-3], [0.02, 0]]), steel, [0, 0.48, 0.398]), list.add(roundedBox(0.52, 0.22, 6e-3, 2e-3), materials.screenOff, [0, 0.48, 0.399]), list.add(cylinderGeometry(0.011, 0.011, 0.72, 10), chrome, [0, 0.74, 0.435], [0, 0, HALF_PI_S]);
    for (let side of [-1, 1]) list.add(turned([[0.012, 0], [0.012, 4e-3], [75e-4, 8e-3], [75e-4, 0.04]], 8), chrome, [side * 0.33, 0.74, 0.397], [HALF_PI_S, 0, 0]), addHinge(list, side * 0.36, 0.2, 0.4);
    for (let slat = 0; slat < 5; slat++) list.add(boxGeometry(0.5, 6e-3, 4e-3), black, [0, 0.105 + slat * 0.014, 0.3795]);
    list.add(atlasPlane(0.085, 0.034, PROP_SLOTS.plate), atlas, [0.33, 0.13, 0.381], null, null, true), list.add(roundedBox(0.9, 0.4, 0.05, 8e-3), steel, [0, 1.1, -0.355], null, null, "x");
    for (let slat = 0; slat < 6; slat++) list.add(boxGeometry(0.7, 0.01, 4e-3), black, [0, 1 + slat * 0.024, -0.3285]);
    list.add(roundedBox(0.9, 0.022, 0.26, 6e-3), steel, [0, 1.3, -0.25], null, null, "x");
    for (let side of [-1, 1]) list.add(creaseByAngle(new THREE.ExtrudeGeometry(new THREE.Shape([vec2(0, 0), vec2(0.2, 0), vec2(0, -0.16)]), { depth: 4e-3, bevelEnabled: false }), 30), steel, [side * 0.44 - 2e-3, 1.289, -0.33], [0, -HALF_PI_S, 0]);
    return makePropInfo("stove", [0.9, 1.31, 0.82], { surf: "metal", mass: 150, colliders: [makeCollider(-0.45, 0, -0.38, 0.45, 0.94, 0.4), makeCollider(-0.45, 0.94, -0.38, 0.45, 1.31, -0.3)] });
  }), define("fridge", null, (list) => {
    let atlas = atlasMaterial();
    for (let sideX of [-1, 1]) for (let sideZ of [-1, 1]) addLeg(list, sideX * 0.58, sideZ * 0.32, 0.07, 0.026);
    list.add(roundedBox(1.3, 1.96, 0.76, 0.012), steel, [0, 1.04, -0.02], null, null, "y"), list.add(roundedBox(1.24, 0.17, 0.012, 4e-3), black, [0, 1.905, 0.362]);
    for (let slat = 0; slat < 9; slat++) list.add(boxGeometry(0.8, 7e-3, 0.016), steel, [0.18, 1.838 + slat * 0.0165, 0.371], [0.5, 0, 0]);
    list.add(atlasPlane(0.21, 0.06, PROP_SLOTS.ctrl), atlas, [-0.4, 1.905, 0.3686], null, null, true), list.add(roundedBox(0.07, 0.03, 4e-3, 1e-3), materials.bulbCool, [-0.47, 1.905, 0.3695]), list.add(boxGeometry(1.26, 0.07, 0.01), black, [0, 0.095, 0.362]);
    for (let side of [-1, 1]) {
      list.add(roundedBox(0.63, 1.68, 0.035, 0.012), steel, [side * 0.322, 0.97, 0.378], null, null, "y"), list.add(boxGeometry(0.618, 1.668, 6e-3), black, [side * 0.322, 0.97, 0.3595]), list.add(cylinderGeometry(0.012, 0.012, 0.62, 10), chrome, [side * 0.06, 1.1, 0.432]);
      for (let y of [0.83, 1.37]) list.add(roundedBox(0.022, 0.03, 0.045, 5e-3), chrome, [side * 0.06, y, 0.412]);
      for (let y of [0.24, 0.97, 1.7]) addHinge(list, side * 0.642, y, 0.392);
      list.add(turned([[0, 0], [9e-3, 0], [9e-3, 4e-3], [6e-3, 6e-3], [0, 6e-3]], 10), chrome, [side * 0.06, 0.62, 0.3955], [HALF_PI_S, 0, 0]);
    }
    return list.add(atlasPlane(0.09, 0.036, PROP_SLOTS.plate), atlas, [0.5, 1.72, 0.3962], null, null, true), makePropInfo("fridge", [1.3, 2.02, 0.84], { surf: "metal", mass: 220, colliders: [makeCollider(-0.65, 0, -0.4, 0.65, 2.02, 0.4)] });
  }), define("shelfRack", null, (list) => {
    let atlas = atlasMaterial(), white = materials.ceramicWhite;
    for (let sideX of [-1, 1]) for (let sideZ of [-1, 1]) {
      list.add(cylinderGeometry(0.013, 0.013, 1.78, 8), chrome, [sideX * 0.58, 0.93, sideZ * 0.2]), list.add(turned([[0, 0], [0.016, 0], [0.019, 4e-3], [0.019, 0.012], [8e-3, 0.018], [8e-3, 0.04]], 8), chrome, [sideX * 0.58, 0, sideZ * 0.2]), list.add(sphereGeometry(0.014, 8, 5), chrome, [sideX * 0.58, 1.82, sideZ * 0.2], null, [1, 0.7, 1]);
      for (let y of [0.14, 0.64, 1.14, 1.62]) list.add(turned([[0.013, -0.022], [0.019, -0.016], [0.017, 0.012], [0.013, 0.016]], 6), chrome, [sideX * 0.58, y, sideZ * 0.2]);
    }
    for (let y of [0.14, 0.64, 1.14, 1.62]) {
      list.add(roundedBox(1.18, 0.016, 0.42, 4e-3), steel, [0, y, 0], null, null, "x");
      for (let side of [-1, 1]) {
        list.rod(chrome, [-0.58, y + 0.03, side * 0.2], [0.58, y + 0.03, side * 0.2], 5e-3, 6), list.rod(chrome, [-0.58, y - 0.014, side * 0.205], [0.58, y - 0.014, side * 0.205], 5e-3, 6);
        let wire = [];
        for (let index = 0; index <= 12; index++) wire.push([-0.56 + index * 0.0933, y + (index % 2 ? 0.028 : -0.012), side * 0.2025]);
        list.add(tubeGeometry(wire, 28e-4, 3, false, false), chrome);
      }
      for (let side of [-1, 1]) list.rod(chrome, [side * 0.58, y + 0.03, -0.2], [side * 0.58, y + 0.03, 0.2], 5e-3, 6);
    }
    let addCarton = (width, height, depth, x, y, z, yaw, face) => {
      let geometry = new THREE.BoxGeometry(width, height, depth), uvs = geometry.attributes.uv;
      for (let vertex = 0; vertex < uvs.count; vertex++) {
        let side = vertex >> 2, rect = side === 4 || side === 5 ? face : side < 2 ? face === PROP_SLOTS.cartonA ? PROP_SLOTS.cartonB : PROP_SLOTS.cartonA : PROP_SLOTS.kraft;
        uvs.setXY(vertex, rect[0] + (rect[2] - rect[0]) * uvs.getX(vertex), rect[1] + (rect[3] - rect[1]) * uvs.getY(vertex));
      }
      list.add(geometry, atlas, [x, y, z], [0, yaw, 0], null, true);
    };
    addCarton(0.42, 0.3, 0.34, -0.3, 0.3, 0, 0, PROP_SLOTS.cartonA), addCarton(0.36, 0.24, 0.3, 0.22, 0.27, 0.01, 0.12, PROP_SLOTS.cartonB), addCarton(0.3, 0.2, 0.28, 0.32, 1.73, 0, -0.1, PROP_SLOTS.cartonA), addCarton(0.34, 0.16, 0.3, -0.28, 1.71, 0.01, 0, PROP_SLOTS.cartonB);
    let plates = [[0, 0]];
    for (let index = 0; index < 7; index++) plates.push([0.127, index * 0.025 + 4e-3], [0.136, index * 0.025 + 0.02]);
    plates.push([0, 0.18]);
    for (let x of [-0.4, -0.1]) list.add(turned(plates, 12, 30), white, [x, 0.648, 0]);
    list.add(turned([[0, 0], [0.14, 0], [0.15, 0.01], [0.15, 0.236], [0.156, 0.24], [0.156, 0.245], [0.146, 0.245], [0.144, 0.02], [0, 0.018]], 18), steel, [0.33, 0.648, 0]);
    for (let side of [-1, 1]) list.add(torusGeometry(0.032, 5e-3, 5, 10, PI_S), steel, [0.33 + side * 0.152, 0.84, 0], [HALF_PI_S, side * HALF_PI_S, 0]);
    for (let can = 0; can < 7; can++) {
      let x = -0.46 + can * 0.115, z = -0.08 + can % 2 * 0.1;
      list.add(turned([[0, 0], [0.05, 2e-3], [0.05, 0.128], [0.044, 0.127], [0, 0.127]], 10), steel, [x, 1.148, z]), list.add(remapUvs(new THREE.CylinderGeometry(0.0506, 0.0506, 0.1, 10, 1, true), can % 2 ? PROP_SLOTS.tinA : PROP_SLOTS.tinB), atlas, [x, 1.213, z], [0, can * 1.3, 0], null, true);
    }
    for (let jar = 0; jar < 4; jar++) list.add(turned([[0, 0], [0.055, 0], [0.06, 8e-3], [0.06, 0.128], [0.042, 0.146], [0.046, 0.156], [0.046, 0.168], [0, 0.17]], 10), white, [0.1 + jar * 0.13, 1.148, 0.1]);
    return makePropInfo("shelfRack", [1.2, 1.85, 0.46], { surf: "metal", mass: 70, colliders: [makeCollider(-0.6, 0, -0.23, 0.6, 1.85, 0.23)] });
  }), define("pot", (list) => (list.variant | 0) % 3, (list, options) => {
    let variant = (options.variant | 0) % 3, addRivet = (material, x, y, z) => list.add(sphereGeometry(45e-4, 6, 4), material, [x, y, z]);
    if (variant === 0) {
      list.add(turned([[0, 0], [0.146, 0], [0.152, 3e-3], [0.154, 0.012], [0.16, 0.016], [0.16, 0.214], [0.163, 0.221], [0.167, 0.224], [0.167, 0.2275], [0.161, 0.2275], [0.1545, 0.221], [0.154, 0.026], [0.146, 0.02], [0, 0.02]], 24), steel);
      for (let side of [-1, 1]) {
        list.add(filletTube([[side * 0.156, 0.17, -0.045], [side * 0.196, 0.172, -0.04], [side * 0.196, 0.172, 0.04], [side * 0.156, 0.17, 0.045]], 58e-4, 0.02, 6), steel);
        for (let z of [-0.045, 0.045]) list.add(roundedBox(6e-3, 0.022, 0.024, 2e-3), steel, [side * 0.161, 0.17, z]), addRivet(steel, side * 0.164, 0.17, z);
      }
      return makePropInfo("pot", [0.4, 0.23, 0.33], { surf: "metal", dynamic: true, mass: 2.5 });
    }
    return variant === 1 ? (list.add(turned([[0, 0], [0.088, 0], [0.094, 3e-3], [0.096, 0.01], [0.1, 0.014], [0.105, 0.108], [0.109, 0.113], [0.109, 0.116], [0.103, 0.116], [0.0985, 0.11], [0.0945, 0.022], [0.088, 0.018], [0, 0.018]], 20), steel), list.add(roundedBox(0.02, 0.03, 0.03, 4e-3), steel, [0.108, 0.094, 0]), addRivet(steel, 0.119, 0.1, 8e-3), addRivet(steel, 0.119, 0.1, -8e-3), list.add(deformVertices(softBoxGeometry(0.2, 0.014, 0.026, { r: 6e-3, seg: [5, 1, 1], arc: 2 }), (point) => {
      let ratio = point.x / 0.2 + 0.5;
      point.z *= 0.75 + 0.5 * ratio, point.y += 6e-3 * Math.sin(ratio * PI_S);
    }), materials.plasticBlack, [0.2, 0.1, 0], [0, 0, 0.12]), list.add(torusGeometry(8e-3, 25e-4, 4, 8), steel, [0.303, 0.1135, 0], [0, 0, 0.12]), makePropInfo("pot", [0.42, 0.13, 0.22], { surf: "metal", dynamic: true, mass: 1.2 })) : (list.add(turned([[0, 0], [0.108, 0], [0.118, 3e-3], [0.126, 9e-3], [0.146, 0.044], [0.15, 0.047], [0.15, 0.05], [0.144, 0.05], [0.14, 0.046], [0.121, 0.015], [0.11, 0.012], [0, 0.012]], 24), black), list.add(deformVertices(softBoxGeometry(0.2, 0.012, 0.028, { r: 5e-3, seg: [5, 1, 1], arc: 2 }), (point) => {
      let ratio = point.x / 0.2 + 0.5;
      point.z *= 1.15 - 0.45 * Math.abs(ratio - 0.6), point.y += 0.014 * ratio * ratio;
    }), black, [0.24, 0.057, 0], [0, 0, 0.14]), addRivet(black, 0.152, 0.049, 8e-3), addRivet(black, 0.152, 0.049, -8e-3), makePropInfo("pot", [0.5, 0.08, 0.3], { surf: "metal", dynamic: true, mass: 1.4 }));
  }), define("extinguisher", null, (list) => {
    let atlas = atlasMaterial(), red = redMaterial(), DEPTH = 0.085;
    list.add(roundedBox(0.1, 0.34, 6e-3, 2e-3), steel, [0, -0.02, 3e-3]);
    for (let y of [0.12, -0.16]) list.add(cylinderGeometry(6e-3, 6e-3, 4e-3, 6), black, [0, y, 75e-4], [HALF_PI_S, 0, 0]);
    return list.add(roundedBox(0.05, 0.03, DEPTH - 0.06, 4e-3), steel, [0, 0.04, (DEPTH - 0.06) / 2 + 4e-3]), list.add(torusGeometry(0.0685, 45e-4, 5, 22), steel, [0, 0.04, DEPTH], [HALF_PI_S, 0, 0], [1, 1, 3.2]), list.add(roundedBox(0.03, 0.022, 8e-3, 2e-3), steel, [0, 0.04, DEPTH + 0.071]), list.add(turned([[0, -0.214], [0.05, -0.214], [0.058, -0.22], [0.064, -0.22], [0.066, -0.214], [0.066, -0.2], [0.0665, -0.196], [0.0665, 0.086], [0.064, 0.108], [0.056, 0.132], [0.042, 0.152], [0.03, 0.162], [0.024, 0.166], [0.024, 0.18], [0, 0.18]], 22), red, [0, 0, DEPTH]), list.add(remapUvs(new THREE.CylinderGeometry(0.0672, 0.0672, 0.17, 12, 1, true, -0.95, 1.9), PROP_SLOTS.label), atlas, [0, -0.045, DEPTH], null, null, true), list.add(turned([[0.024, 0], [0.027, 3e-3], [0.027, 0.012], [0.02, 0.016], [0.02, 0.04], [0.014, 0.046], [0, 0.046]], 8, 30), black, [0, 0.178, DEPTH]), list.add(deformVertices(softBoxGeometry(0.13, 8e-3, 0.022, { r: 3e-3, seg: [4, 1, 1], arc: 2 }), (point) => {
      let ratio = point.x / 0.13 + 0.5;
      point.y += 0.012 * ratio * ratio;
    }), black, [0.045, 0.228, DEPTH], [0, 0, 0.06]), list.add(deformVertices(softBoxGeometry(0.12, 8e-3, 0.022, { r: 3e-3, seg: [4, 1, 1], arc: 2 }), (point) => {
      let ratio = point.x / 0.12 + 0.5;
      point.y += 0.03 * ratio * ratio;
    }), black, [0.04, 0.244, DEPTH], [0, 0, 0.2]), list.rod(steel, [4e-3, 0.234, DEPTH - 0.018], [4e-3, 0.234, DEPTH + 0.02], 22e-4, 5), list.add(torusGeometry(0.011, 18e-4, 4, 12), steel, [4e-3, 0.228, DEPTH + 0.03], [0, HALF_PI_S, 0]), list.add(turned([[0, 0], [0.017, 0], [0.018, 3e-3], [0.018, 0.012], [0.0155, 0.014]], 14), steel, [0, 0.2, DEPTH + 0.018], [HALF_PI_S, 0, 0]), list.add(remapUvs(new THREE.CircleGeometry(0.0155, 14), PROP_SLOTS.gauge), atlas, [0, 0.2, DEPTH + 0.0312], null, null, true), list.add(tubeGeometry(splinePoints([[-0.02, 0.2, DEPTH], [-0.06, 0.204, DEPTH + 8e-3], [-0.086, 0.15, DEPTH + 0.018], [-0.088, 0.02, DEPTH + 0.026], [-0.082, -0.1, DEPTH + 0.024], [-0.08, -0.14, DEPTH + 0.02]], 14), 8e-3, 6), black), list.add(cylinderGeometry(0.0105, 0.0105, 0.02, 8), steel, [-0.03, 0.201, DEPTH + 2e-3], [0, 0, HALF_PI_S]), list.add(turned([[0.0105, 0.03], [0.0105, 0.012], [0.012, 8e-3], [0.017, -0.03], [0.015, -0.032], [0, -0.03]], 10), black, [-0.08, -0.17, DEPTH + 0.02]), list.add(roundedBox(0.016, 0.02, 0.03, 3e-3), black, [-0.073, -0.1, DEPTH + 0.012]), makePropInfo("extinguisher", [0.19, 0.5, 0.16], { surf: "metal", wall: true, mountY: 1, mass: 9, colliders: [makeCollider(-0.1, -0.24, 0, 0.09, 0.27, 0.16)] });
  }), define("serviceTrolley", null, (list) => {
    let brass = materials.brass, wood = materials.woodDark, cream = materials.fabricCream;
    for (let sideX of [-1, 1]) for (let sideZ of [-1, 1]) {
      let x = sideX * 0.42, z = sideZ * 0.22;
      list.add(turned([[0.0125, 0.1], [0.0125, 0.2], [0.017, 0.204], [0.017, 0.236], [0.0125, 0.24], [0.0125, 0.808], [0.017, 0.812], [0.017, 0.84]], 10), brass, [x, 0, z]), list.add(sphereGeometry(0.04, 12, 8), chrome, [x, 0.04, z]), list.add(turned([[0.03, 0.05], [0.034, 0.06], [0.03, 0.078], [0.016, 0.09], [0.014, 0.102]], 12), brass, [x, 0, z]);
    }
    list.add(extrudeFlat(roundedRectShape(0.88, 0.48, 0.02), 0.022, 4e-3, 3), wood, [0, 0.209, 0], null, null, "x"), list.add(tubeGeometry(roundedRectPath(0.84, 0.44, 0.02, 0.27, 2), 6e-3, 6, true), brass);
    for (let x of [-1, 1]) for (let side of [-0.1, 0.1]) list.rod(brass, [x * 0.42, 0.23, side], [x * 0.42, 0.27, side], 4e-3, 5);
    for (let x of [-0.2, 0, 0.2]) for (let side of [-1, 1]) list.rod(brass, [x, 0.23, side * 0.22], [x, 0.27, side * 0.22], 4e-3, 5);
    list.add(extrudeFlat(roundedRectShape(0.9, 0.5, 0.02), 0.026, 4e-3, 3), wood, [0, 0.817, 0], null, null, "x"), list.add(softBoxGeometry(0.94, 0.02, 0.54, { r: 9e-3, seg: [8, 1, 4], arc: 2, lump: 15e-4, seed: 4 }), cream, [0, 0.852, 0]);
    let makeSkirt = (width, segments, seed) => makeDoubleSided(deformVertices(new THREE.PlaneGeometry(width, 0.26, segments, 3), (point) => {
      let drop = 0.5 - point.y / 0.26, corner = Math.pow(Math.abs(point.x) / (width / 2), 3);
      point.z = drop * drop * (0.014 * Math.sin(point.x * 21 + seed) + 9e-3 * Math.sin(point.x * 47 + seed * 2) + 0.01 * corner) + 4e-3 * drop, point.y -= 0.01 * corner * drop;
    }));
    for (let side of [-1, 1]) list.add(makeSkirt(0.94, 16, 1 + side), cream, [0, 0.73, side * 0.268], [0, side > 0 ? 0 : PI_S, 0]);
    for (let side of [-1, 1]) list.add(makeSkirt(0.54, 10, 4 + side), cream, [side * 0.468, 0.73, 0], [0, side * HALF_PI_S, 0]);
    list.add(filletTube([[-0.42, 0.835, -0.22], [-0.555, 0.955, -0.21], [-0.555, 0.955, 0.21], [-0.42, 0.835, 0.22]], 0.011, 0.05, 7), brass), list.add(turned([[0.17, 0.862], [0.173, 0.864], [0.173, 0.868], [0.166, 0.872], [0.158, 0.9], [0.134, 0.948], [0.096, 0.984], [0.05, 1.006], [0.016, 1.014], [0, 1.015]], 24, 30), chrome, [0.18, 0, 0]), list.add(turned([[6e-3, 1.012], [6e-3, 1.022], [0.014, 1.028], [0.016, 1.036], [0.01, 1.044], [0, 1.045]], 12), brass, [0.18, 0, 0]), list.add(turned([[0, 0.862], [0.066, 0.862], [0.072, 0.866], [0.1, 1.036], [0.104, 1.044], [0.104, 1.05], [0.097, 1.05], [0.094, 1.04], [0.067, 0.878], [0, 0.876]], 18), chrome, [-0.24, 0, 0.04]);
    for (let side of [-1, 1]) list.add(torusGeometry(0.018, 35e-4, 5, 10), chrome, [-0.24 + side * 0.106, 1, 0.04], [0, 0, 0]);
    return list.at([-0.228, 0.885, 0.032], [0.2, 0, -0.26], () => {
      list.add(turned([[0, 0], [0.036, 0], [0.036, 0.06], [0.03, 0.09], [0.016, 0.115], [0.0135, 0.15]], 12), chrome), list.add(turned([[0.0145, 0.118], [0.0155, 0.15], [0.017, 0.152], [0.017, 0.166], [0.012, 0.172], [0, 0.173]], 10), brass);
    }), makePropInfo("serviceTrolley", [1.1, 1.06, 0.56], { surf: "metal", dynamic: true, mass: 18 });
  }), define("trashBin", null, (list) => (list.add(turned([[0, 6e-3], [0.126, 6e-3], [0.132, 0.01], [0.1405, 0.04], [0.1415, 0.046], [0.1425, 0.2], [0.141, 0.205], [0.1425, 0.21], [0.1505, 0.59], [0.149, 0.595], [0.151, 0.6], [0.153, 0.618], [0.158, 0.626], [0.158, 0.636], [0.152, 0.645], [0.143, 0.645], [0.139, 0.636]], 28, 30), materials.steel, null, null, null, "x"), list.add(turned([[0.126, 0], [0.145, 3e-3], [0.1465, 0.034], [0.141, 0.04], [0.13, 0.012]], 28), materials.rubber), list.add(turned([[0.14, 0.632], [0.136, 0.642], [0.128, 0.642], [0.126, 0.632], [0.118, 0.07], [0.112, 0.06], [0, 0.06]], 24), black), makePropInfo("trashBin", [0.32, 0.65, 0.32], { surf: "metal", dynamic: true, mass: 5 }))), define("wetFloorSign", null, (list) => {
    let atlas = atlasMaterial(), yellow = yellowMaterial(), black = materials.plasticBlack, outline = new THREE.Shape();
    outline.moveTo(-0.142, 0.012), outline.quadraticCurveTo(-0.15, 0, -0.138, 0), outline.lineTo(0.138, 0), outline.quadraticCurveTo(0.15, 0, 0.142, 0.012), outline.lineTo(0.112, 0.604), outline.quadraticCurveTo(0.11, 0.62, 0.094, 0.62), outline.lineTo(-0.094, 0.62), outline.quadraticCurveTo(-0.11, 0.62, -0.112, 0.604), outline.lineTo(-0.142, 0.012);
    let slot = new THREE.Path();
    slot.absarc(-0.035, 0.57, 0.015, HALF_PI_S, PI_S * 1.5, false), slot.absarc(0.035, 0.57, 0.015, -HALF_PI_S, HALF_PI_S, false), outline.holes.push(slot);
    for (let yaw of [0, PI_S]) {
      let leafMatrix = new THREE.Matrix4().makeTranslation(0, 0.612, 0).multiply(new THREE.Matrix4().makeRotationY(yaw)).multiply(new THREE.Matrix4().makeRotationX(-0.2)).multiply(new THREE.Matrix4().makeTranslation(0, -0.62, 0));
      list.at(leafMatrix, () => {
        list.add(extrudeUpright(outline, 0.012, 3e-3, 5), yellow), list.add(sweepProfile([[-6e-3, 0], [6e-3, 0], [6e-3, 4e-3], [-6e-3, 4e-3]], [[-0.128, 0.03, 0.012], [-0.101, 0.535, 0.012], [0.101, 0.535, 0.012], [0.128, 0.03, 0.012]], { up: vec3(0, 0, 1), deg: 50 }), yellow), list.add(atlasPlane(0.196, 0.392, PROP_SLOTS.wet), atlas, [0, 0.283, 0.0126], null, null, true);
        for (let ribY of [0.16, 0.34]) list.add(boxGeometry(0.2 - ribY * 0.08, 8e-3, 6e-3), yellow, [0, ribY, -2e-3]);
        for (let side of [-1, 1]) list.add(roundedBox(0.03, 0.01, 0.016, 3e-3), black, [side * 0.11, 4e-3, 6e-3]);
      });
    }
    return list.add(roundedBox(0.16, 0.016, 0.03, 5e-3), black, [0, 0.616, 0]), list.add(cylinderGeometry(5e-3, 5e-3, 0.2, 6), black, [0, 0.607, 0], [0, 0, HALF_PI_S]), list.add(boxGeometry(0.018, 2e-3, 0.16), black, [0.06, 0.2, 0]), makePropInfo("wetFloorSign", [0.3, 0.62, 0.3], { surf: "plastic", dynamic: true, mass: 1.5 });
  });
}
function createPropRegistry(materials) {
  const registry = {};
  const context = createPropContext(materials, registry);
  for (const defineGroup of [defineSeating, defineTables, defineLighting, definePlanters, defineLobbyProps, defineSoftFurniture, defineServiceProps]) defineGroup(context);
  registry.names = Object.keys(registry).filter((name) => registry[name].hero);
  registry._ctx = context;
  return registry;
}


function disposeTextureSet(val, seen) {
  if (!val || typeof val !== 'object' || seen.has(val)) return;
  seen.add(val);
  if (val.isTexture) {
    val.dispose();
    return;
  }
  if (val.isMaterial) {
    for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'alphaMap', 'aoMap']) {
      if (val[k] && val[k].isTexture) disposeTextureSet(val[k], seen);
    }
    val.dispose();
    return;
  }
  if (Array.isArray(val)) {
    for (const item of val) disposeTextureSet(item, seen);
    return;
  }
  for (const k of Object.keys(val)) {
    if (k === 'timings') continue;
    disposeTextureSet(val[k], seen);
  }
}

const _sharedMaterialSets = new Map();

export function createHabitatMaterials({ anisotropy = 4, detail = false, floors = [0, 3.8], shared = true } = {}) {
  const effectiveDetail = globalThis.HABITAT_MAT_LITE ? false : !!detail;
  const cacheKey = shared && !effectiveDetail && floors[0] === 0 && floors[1] === 3.8
    ? `default:${anisotropy}`
    : null;
  if (cacheKey && _sharedMaterialSets.has(cacheKey)) {
    return _sharedMaterialSets.get(cacheKey);
  }
  const mats = buildMaterialSet({ anisotropy, floors, detail: effectiveDetail });
  mats.names = Object.keys(MATERIAL_KINDS);
  mats.isShared = Boolean(cacheKey);
  mats.dispose = () => {
    if (mats.isShared) return;
    const seen = new Set();
    for (const name of Object.keys(MATERIAL_KINDS)) {
      if (mats[name]) disposeTextureSet(mats[name], seen);
    }
    if (mats.textures) disposeTextureSet(mats.textures, seen);
  };
  if (cacheKey) _sharedMaterialSets.set(cacheKey, mats);
  return mats;
}

export function createHabitatFurniture({ materials = null, anisotropy = 4, detail = false } = {}) {
  const mats = materials || createHabitatMaterials({ anisotropy, detail });
  const ownsMaterials = !materials && !mats.isShared;
  const registry = createPropRegistry(mats);
  const names = [...registry.names];
  const createdExtras = new Set();

  return {
    materials: mats,
    names,
    create(name, opts = {}) {
      const builder = registry[name];
      if (typeof builder !== 'function' || !builder.hero) {
        throw new Error(`Unknown habitat furniture prop "${name}". Available: ${names.join(', ')}`);
      }
      const group = builder(opts);
      group.name = name;
      group.castShadow = true;
      group.receiveShadow = true;
      group.traverse((child) => {
        if (child.isMesh) {
          if (!child.userData.keep) {
            child.castShadow = true;
            child.receiveShadow = true;
          } else if (child.material && child.material !== mats[child.material.name]) {
            createdExtras.add(child.material);
          }
        }
      });
      const ud = group.userData || (group.userData = {});
      ud.propName = name;
      ud.surface = ud.surf || 'wood';
      ud.dynamic = Boolean(ud.dynamic);
      if (!Array.isArray(ud.size) || ud.size.length !== 3) {
        const box = new THREE.Box3().setFromObject(group);
        const sz = new THREE.Vector3();
        box.getSize(sz);
        ud.size = [sz.x, sz.y, sz.z];
      }
      return group;
    },
    dispose() {
      const ctx = registry._ctx;
      const seen = new Set();
      if (ctx && ctx._geoCache) {
        for (const cached of ctx._geoCache.values()) {
          for (const m of cached.meshes || []) m.geometry.dispose();
          for (const k of cached.keeps || []) k.geometry.dispose();
        }
        ctx._geoCache.clear();
      }
      if (ctx && ctx._matCache) {
        for (const m of ctx._matCache.values()) disposeTextureSet(m, seen);
        ctx._matCache.clear();
      }
      for (const m of createdExtras) disposeTextureSet(m, seen);
      createdExtras.clear();
      if (ownsMaterials && typeof mats.dispose === 'function') {
        mats.dispose();
      }
    },
  };
}
