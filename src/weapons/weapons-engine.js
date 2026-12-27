// Procedural weapon & attachment geometry engine.
//
// Builds high-detail receivers, barrels, handguards, stocks, rails, moving
// parts, modular optics/muzzles/underbarrels, procedural camo/wear shaders, and
// the fragmentation grenade, paired with the shared first-person gloved hand
// rig (`./viewmodel-kit.js`).
// Includes a fast headless DataTexture + 2D raster shim when `document` is
// absent so pure-Node tests construct every weapon and camo with zero DOM.
import * as THREE from 'three';
import {
  mergeGeometries as Vn,
  mergeVertices as a9,
  toCreasedNormals as th,
} from 'three/addons/utils/BufferGeometryUtils.js';
import {
  applyDetailShader,
  SHARED_RAIN_WETNESS,
  countObjectTriangles,
} from './viewmodel-kit.js';
import { webgpuPort } from '../webgpu/registry.js';

const IS_HEADLESS = typeof document === 'undefined';

function parseCssRgba(style) {
  if (!style) return [255, 255, 255, 1];
  if (typeof style === 'object' && style._stops?.length) {
    return parseCssRgba(style._stops[0]);
  }
  const text = String(style).trim();
  if (text.startsWith('#')) {
    if (text.length === 4) {
      return [
        parseInt(text[1] + text[1], 16),
        parseInt(text[2] + text[2], 16),
        parseInt(text[3] + text[3], 16),
        1,
      ];
    }
    if (text.length >= 7) {
      return [
        parseInt(text.slice(1, 3), 16),
        parseInt(text.slice(3, 5), 16),
        parseInt(text.slice(5, 7), 16),
        1,
      ];
    }
  }
  const match = text.match(/rgba?\(([^)]+)\)/i);
  if (match) {
    const parts = match[1].split(',').map((value) => parseFloat(value.trim()));
    return [parts[0] || 0, parts[1] || 0, parts[2] || 0, parts.length > 3 ? parts[3] : 1];
  }
  return [255, 255, 255, 1];
}

function createHeadlessCanvas(askedWidth, askedHeight = askedWidth) {
  const width = Math.max(1, askedWidth | 0);
  const height = Math.max(1, askedHeight | 0);
  const buffer = new Uint8ClampedArray(width * height * 4);
  const stack = [];
  let offsetX = 0, offsetY = 0;
  let pathPts = [];

  const blendPixel = (px, py, r, g, b, a, blend) => {
    if (px < 0 || py < 0 || px >= width || py >= height || a <= 0) return;
    const at = (py * width + px) * 4;
    if (blend === 'lighter') {
      buffer[at] = Math.min(255, buffer[at] + r * a);
      buffer[at + 1] = Math.min(255, buffer[at + 1] + g * a);
      buffer[at + 2] = Math.min(255, buffer[at + 2] + b * a);
      buffer[at + 3] = Math.min(255, buffer[at + 3] + a * 255);
    } else if (blend === 'destination-out') {
      buffer[at + 3] = Math.max(0, buffer[at + 3] * (1 - a));
    } else {
      const inv = 1 - a;
      buffer[at] = r * a + buffer[at] * inv;
      buffer[at + 1] = g * a + buffer[at + 1] * inv;
      buffer[at + 2] = b * a + buffer[at + 2] * inv;
      buffer[at + 3] = Math.min(255, a * 255 + buffer[at + 3] * inv);
    }
  };

  const ctx = {
    canvas: null,
    fillStyle: '#000',
    strokeStyle: '#fff',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    font: '12px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save() {
      stack.push([offsetX, offsetY, this.fillStyle, this.strokeStyle, this.lineWidth, this.globalAlpha, this.globalCompositeOperation]);
    },
    restore() {
      const saved = stack.pop();
      if (saved) {
        [offsetX, offsetY, this.fillStyle, this.strokeStyle, this.lineWidth, this.globalAlpha, this.globalCompositeOperation] = saved;
      }
    },
    translate(dx, dy) { offsetX += dx; offsetY += dy; },
    rotate() {},
    scale() {},
    setTransform(a, b, c, d, e = 0, f = 0) { offsetX = e; offsetY = f; },
    resetTransform() { offsetX = 0; offsetY = 0; },
    beginPath() { pathPts = []; },
    closePath() { if (pathPts.length > 1) pathPts.push(pathPts[0]); },
    moveTo(x, y) { pathPts.push([x + offsetX, y + offsetY]); },
    lineTo(x, y) { pathPts.push([x + offsetX, y + offsetY]); },
    quadraticCurveTo(cx, cy, x, y) { pathPts.push([cx + offsetX, cy + offsetY], [x + offsetX, y + offsetY]); },
    bezierCurveTo(c1x, c1y, c2x, c2y, x, y) { pathPts.push([c1x + offsetX, c1y + offsetY], [c2x + offsetX, c2y + offsetY], [x + offsetX, y + offsetY]); },
    arc(x, y, r) { pathPts.push([x + offsetX - r, y + offsetY], [x + offsetX + r, y + offsetY]); },
    arcTo(x1, y1, x2, y2) { pathPts.push([x1 + offsetX, y1 + offsetY], [x2 + offsetX, y2 + offsetY]); },
    ellipse(x, y, radiusX) { pathPts.push([x + offsetX - radiusX, y + offsetY], [x + offsetX + radiusX, y + offsetY]); },
    rect(x, y, rectWidth, rectHeight) {
      pathPts.push([x + offsetX, y + offsetY], [x + offsetX + rectWidth, y + offsetY], [x + offsetX + rectWidth, y + offsetY + rectHeight], [x + offsetX, y + offsetY + rectHeight]);
    },
    roundRect(x, y, rectWidth, rectHeight) { this.rect(x, y, rectWidth, rectHeight); },
    clip() {},
    setLineDash() {},
    fill() {
      if (pathPts.length < 2) return;
      let minX = width, maxX = 0, minY = height, maxY = 0;
      for (const [px, py] of pathPts) {
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
      this.fillRect(minX - offsetX, minY - offsetY, Math.max(1, maxX - minX), Math.max(1, maxY - minY));
    },
    stroke() {
      if (pathPts.length < 2) return;
      const [r, g, b, a0] = parseCssRgba(this.strokeStyle);
      const a = Math.max(0, Math.min(1, a0 * this.globalAlpha));
      const op = this.globalCompositeOperation;
      for (let i = 0; i < pathPts.length - 1; i++) {
        const [x0, y0] = pathPts[i], [x1, y1] = pathPts[i + 1];
        const steps = Math.min(256, Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0))));
        for (let step = 0; step <= steps; step++) {
          const px = Math.round(x0 + (x1 - x0) * (step / steps));
          const py = Math.round(y0 + (y1 - y0) * (step / steps));
          blendPixel(px, py, r, g, b, a, op);
        }
      }
    },
    fillRect(rectX, rectY, rectWidth, rectHeight) {
      const [r, g, b, a0] = parseCssRgba(this.fillStyle);
      const a = Math.max(0, Math.min(1, a0 * this.globalAlpha));
      const op = this.globalCompositeOperation;
      const x0 = Math.max(0, Math.floor(rectX + offsetX));
      const y0 = Math.max(0, Math.floor(rectY + offsetY));
      const x1 = Math.min(width, Math.ceil(rectX + offsetX + rectWidth));
      const y1 = Math.min(height, Math.ceil(rectY + offsetY + rectHeight));
      if (a >= 0.999 && op === 'source-over') {
        for (let y = y0; y < y1; y++) {
          let row = (y * width + x0) * 4;
          for (let x = x0; x < x1; x++, row += 4) {
            buffer[row] = r; buffer[row + 1] = g; buffer[row + 2] = b; buffer[row + 3] = 255;
          }
        }
      } else {
        for (let y = y0; y < y1; y++) {
          for (let x = x0; x < x1; x++) blendPixel(x, y, r, g, b, a, op);
        }
      }
    },
    strokeRect(rectX, rectY, rectWidth, rectHeight) {
      this.beginPath();
      this.rect(rectX, rectY, rectWidth, rectHeight);
      this.closePath();
      this.stroke();
    },
    clearRect(rectX, rectY, rectWidth, rectHeight) {
      const x0 = Math.max(0, Math.floor(rectX + offsetX));
      const y0 = Math.max(0, Math.floor(rectY + offsetY));
      const x1 = Math.min(width, Math.ceil(rectX + offsetX + rectWidth));
      const y1 = Math.min(height, Math.ceil(rectY + offsetY + rectHeight));
      for (let y = y0; y < y1; y++) {
        buffer.fill(0, (y * width + x0) * 4, (y * width + x1) * 4);
      }
    },
    fillText(text, x, y) {
      const wTxt = Math.min(width, String(text).length * 6);
      this.fillRect(x, y - 4, wTxt, 8);
    },
    strokeText() {},
    measureText(text) {
      return { width: String(text).length * 7.5, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 };
    },
    createLinearGradient() {
      return { _stops: [], addColorStop(_o, col) { this._stops.push(col); } };
    },
    createRadialGradient() {
      return { _stops: [], addColorStop(_o, col) { this._stops.push(col); } };
    },
    createImageData(imageWidth, imageHeight) {
      return { width: imageWidth, height: imageHeight, data: new Uint8ClampedArray(imageWidth * imageHeight * 4) };
    },
    putImageData(image, dx = 0, dy = 0) {
      if (dx === 0 && dy === 0 && image.width === width && image.height === height) {
        buffer.set(image.data);
        return;
      }
      for (let y = 0; y < image.height; y++) {
        const destY = y + dy;
        if (destY < 0 || destY >= height) continue;
        for (let x = 0; x < image.width; x++) {
          const destX = x + dx;
          if (destX < 0 || destX >= width) continue;
          const from = (y * image.width + x) * 4;
          const into = (destY * width + destX) * 4;
          buffer[into] = image.data[from];
          buffer[into + 1] = image.data[from + 1];
          buffer[into + 2] = image.data[from + 2];
          buffer[into + 3] = image.data[from + 3];
        }
      }
    },
    getImageData(left = 0, top = 0, regionWidth = width, regionHeight = height) {
      if (left === 0 && top === 0 && regionWidth === width && regionHeight === height) {
        return { width: regionWidth, height: regionHeight, data: new Uint8ClampedArray(buffer) };
      }
      const out = new Uint8ClampedArray(regionWidth * regionHeight * 4);
      for (let y = 0; y < regionHeight; y++) {
        const sourceY = Math.min(height - 1, Math.max(0, top + y));
        for (let x = 0; x < regionWidth; x++) {
          const sourceX = Math.min(width - 1, Math.max(0, left + x));
          const from = (sourceY * width + sourceX) * 4;
          const into = (y * regionWidth + x) * 4;
          out[into] = buffer[from];
          out[into + 1] = buffer[from + 1];
          out[into + 2] = buffer[from + 2];
          out[into + 3] = buffer[from + 3];
        }
      }
      return { width: regionWidth, height: regionHeight, data: out };
    },
  };
  const canvas = {
    width,
    height,
    _buf: buffer,
    getContext() { return ctx; },
  };
  ctx.canvas = canvas;
  return canvas;
}

function makeCanvas(askedWidth, askedHeight = askedWidth) {
  if (!IS_HEADLESS) {
    const element = document.createElement('canvas');
    element.width = askedWidth;
    element.height = askedHeight;
    return element;
  }
  return createHeadlessCanvas(askedWidth, askedHeight);
}

function makeCanvasTexture(canvas) {
  if (!IS_HEADLESS) {
    return new THREE.CanvasTexture(canvas);
  }
  const texture = new THREE.DataTexture(
    new Uint8Array(canvas._buf.buffer, canvas._buf.byteOffset, canvas._buf.byteLength),
    canvas.width,
    canvas.height,
    THREE.RGBAFormat,
    THREE.UnsignedByteType
  );
  texture.needsUpdate = true;
  return texture;
}

var FULL_TURN_NADE = Math.PI * 2, DEG_UNIT_NADE = Math.PI / 180, clampNade = (value, min, max) => value < min ? min : value > max ? max : value, saturateNade = (value) => value < 0 ? 0 : value > 1 ? 1 : value, mixNade = (from, to, amount) => from + (to - from) * amount, rampNade = (edge0, edge1, value) => saturateNade((value - edge0) / (edge1 - edge0));
function makeRandom(seed = 1) {
  let state = seed >>> 0, random = () => {
    state = state + 1831565813 >>> 0;
    let mixed = state;
    return mixed = Math.imul(mixed ^ mixed >>> 15, mixed | 1), mixed ^= mixed + Math.imul(mixed ^ mixed >>> 7, mixed | 61), ((mixed ^ mixed >>> 14) >>> 0) / 4294967296;
  };
  return random.range = (min, max) => min + (max - min) * random(), random.int = (min, max) => Math.floor(min + (max - min + 1) * random()), random.pick = (items) => items[Math.floor(random() * items.length)], random.sign = () => random() < 0.5 ? -1 : 1, random;
}
function newCanvas(width, height = width) { return makeCanvas(width, height); }
function makeNoise(seed = 1) {
  let random = makeRandom(seed), permutation = new Uint8Array(512), table = Array.from({ length: 256 }, (_, index) => index);
  for (let i = 255; i > 0; i--) {
    let swapIndex = Math.floor(random() * (i + 1));
    [table[i], table[swapIndex]] = [table[swapIndex], table[i]];
  }
  for (let i = 0; i < 512; i++) permutation[i] = table[i & 255];
  let values = new Float32Array(256);
  for (let i = 0; i < 256; i++) values[i] = random();
  let lattice = (ix, iy) => values[permutation[(ix & 255) + permutation[iy & 255]] & 255], fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  function valueNoise(px, py, period = 0) {
    let cellX = Math.floor(px), cellY = Math.floor(py), fadeX = fade(px - cellX), fadeY = fade(py - cellY), x = cellX + 1, nextY = cellY + 1;
    period && (cellX = (cellX % period + period) % period, cellY = (cellY % period + period) % period, x = (x % period + period) % period, nextY = (nextY % period + period) % period);
    let corner00 = lattice(cellX, cellY), corner10 = lattice(x, cellY), y = lattice(cellX, nextY), corner11 = lattice(x, nextY);
    return mixNade(mixNade(corner00, corner10, fadeX), mixNade(y, corner11, fadeX), fadeY);
  }
  function fbm(px, py, octaves = 4, period = 0, gain = 0.5, lacunarity = 2) {
    let amplitude = 0.5, x = 0, norm = 0, cellPeriod = period;
    for (let octave = 0; octave < octaves; octave++) x += amplitude * valueNoise(px, py, cellPeriod), norm += amplitude, px *= lacunarity, py *= lacunarity, cellPeriod *= lacunarity, amplitude *= gain;
    return x / norm;
  }
  return { noise: valueNoise, fbm: fbm };
}
var WEAPON_STATS = { ar: { id: "ar", name: "KR-7 CARBINE", cls: "ASSAULT RIFLE", auto: true, rpm: 720, dmg: [31, 22], range: [20, 46], head: 1.55, mag: 30, reserve: 150, adsTime: 0.23, zoom: 1.34, sprintOut: 0.19, hip: [1.5, 5.2], ads: 0.05, pellets: 1, recoil: { v: 1.05, h: 0.4, rec: 6.5, climb: 0.55, first: 1.3, punch: 0.55 }, kick: 1.35, mobility: 1, adsMove: 1, casing: 0, flash: 1, shake: 0.11, impulse: 7 }, smg: { id: "smg", name: "VESPER 9", cls: "SUBMACHINE GUN", auto: true, rpm: 910, dmg: [25, 15], range: [11, 30], head: 1.4, mag: 32, reserve: 160, adsTime: 0.17, zoom: 1.22, sprintOut: 0.12, hip: [1.1, 4], ads: 0.09, pellets: 1, recoil: { v: 0.78, h: 0.56, rec: 8, climb: 0.5, first: 1.15, punch: 0.42 }, kick: 1, mobility: 1.06, adsMove: 1.15, casing: 1, flash: 0.8, shake: 0.085, impulse: 5 }, shotgun: { id: "shotgun", name: "M12 BREACHER", cls: "SHOTGUN", auto: false, rpm: 72, dmg: [23, 7], range: [7, 17], head: 1.2, mag: 6, reserve: 30, adsTime: 0.25, zoom: 1.14, sprintOut: 0.2, hip: [2.7, 3.6], ads: 2.1, pellets: 9, recoil: { v: 5.4, h: 1.5, rec: 4.5, climb: 0.35, first: 1, punch: 2.4 }, kick: 3, mobility: 0.98, adsMove: 1, casing: 2, flash: 1.5, shake: 0.42, impulse: 6, pump: true }, pistol: { id: "pistol", name: "STRIX 9", cls: "PISTOL", auto: false, rpm: 400, dmg: [40, 22], range: [13, 32], head: 1.5, mag: 15, reserve: 60, adsTime: 0.13, zoom: 1.16, sprintOut: 0.09, hip: [1.3, 3.6], ads: 0.12, pellets: 1, recoil: { v: 2.3, h: 0.62, rec: 8, climb: 0.3, first: 1, punch: 1.1 }, kick: 1.9, mobility: 1.08, adsMove: 1.2, casing: 1, flash: 0.8, shake: 0.14, impulse: 6 } }, PENETRABLE_SURFACES = /* @__PURE__ */ new Set(["wood", "plaster", "fabric", "plastic", "ceramic", "foliage", "carpet", "glass"]), scratchVecA = new THREE.Vector3(), scratchVecB = new THREE.Vector3(), scratchVecC = new THREE.Vector3(), scratchVecD = new THREE.Vector3(), scratchVecE = new THREE.Vector3(), scratchVecF = new THREE.Vector3(), scratchVecG = new THREE.Vector3(), scratchVecH = new THREE.Vector3(), rayHit = { t: 0, nx: 0, ny: 0, nz: 0, col: null }, bodyHit = { t: 0, body: null, nx: 0, ny: 0, nz: 0 }, glassHit = { t: 0, pane: null, a: 0, y: 0 };
var ATTACHMENT_SLOTS = ["optic", "muzzle", "underbarrel", "magazine", "stock"], SLOT_LABELS = { optic: "OPTIC", muzzle: "MUZZLE", underbarrel: "UNDERBARREL", magazine: "MAGAZINE", stock: "STOCK" }, ATTACHMENTS = { optic: { irons: { name: "IRON SIGHTS", desc: "Nothing between you and the target. Fastest to the eye.", mods: { adsTime: 0.93 } }, reflex: { name: "KITE REFLEX", desc: "Open red dot. Precise and quick.", mods: {} }, holo: { name: "HALO HOLOGRAPHIC", desc: "Wide window with a ring-and-dot reticle.", mods: { adsTime: 1.04, zoom: 1.05 } }, prism: { name: "VANTAGE 2.5\xD7", desc: "Magnified prism sight for the long lanes.", mods: { adsTime: 1.15, zoom: 1.7, adsMove: 0.9 } } }, muzzle: { none: { name: "FACTORY MUZZLE", desc: "Standard flash hider.", mods: {} }, suppressor: { name: "MONOLITH SUPPRESSOR", desc: "Quiet report and a hidden flash. Enemies hear you late.", mods: { range: 0.92, adsTime: 1.05, flash: 0.22 }, suppressed: true }, comp: { name: "PORTED COMPENSATOR", desc: "Vents gas upward to hold the muzzle down.", mods: { recoilV: 0.8 } }, brake: { name: "SLOTTED BRAKE", desc: "Kills side-to-side drift.", mods: { recoilH: 0.7 } }, choke: { name: "FULL CHOKE", desc: "Tighter pattern, longer reach.", mods: { hip: 0.72, range: 1.18 } } }, underbarrel: { none: { name: "NO UNDERBARREL", desc: "Bare handguard.", mods: {} }, vgrip: { name: "VERTICAL FOREGRIP", desc: "A firm hold that steadies sustained fire.", mods: { recoilV: 0.9, recoilH: 0.84, mobility: 0.985 } }, angled: { name: "ANGLED FOREGRIP", desc: "Snappier to the shoulder and out of a sprint.", mods: { adsTime: 0.91, sprintOut: 0.88 } }, laser: { name: "TAC LASER", desc: "Visible beam. Tightens hip fire.", mods: { hip: 0.74, sprintOut: 0.94 }, laser: true } }, magazine: { std: { name: "STANDARD MAG", desc: "Factory capacity.", mods: {} }, ext: { name: "EXTENDED MAG", desc: "Half again as many rounds; a little slower to handle.", mods: { mag: 1.5, reload: 1.1, adsTime: 1.04, mobility: 0.99 } }, fast: { name: "SPEED MAG", desc: "Flared well and a pull tab for faster changes.", mods: { reload: 0.8 } } }, stock: { std: { name: "FACTORY STOCK", desc: "Balanced.", mods: {} }, light: { name: "SKELETON STOCK", desc: "Light and fast; kicks harder.", mods: { mobility: 1.03, adsMove: 1.12, sprintOut: 0.88, recoilV: 1.08 } }, heavy: { name: "PADDED STOCK", desc: "Soaks up recoil at the cost of speed.", mods: { recoilV: 0.87, recoilH: 0.9, adsTime: 1.06 } } } }, SLOT_OPTIONS = { ar: { optic: ["reflex", "irons", "holo", "prism"], muzzle: ["none", "suppressor", "comp", "brake"], underbarrel: ["none", "vgrip", "angled", "laser"], magazine: ["std", "ext", "fast"], stock: ["std", "light", "heavy"] }, smg: { optic: ["irons", "reflex", "holo"], muzzle: ["none", "suppressor", "comp"], underbarrel: ["none", "vgrip", "laser"], magazine: ["std", "ext", "fast"], stock: ["std", "light"] }, shotgun: { optic: ["irons", "reflex"], muzzle: ["none", "choke", "brake"], underbarrel: ["none", "laser"], magazine: ["std", "ext"], stock: ["std", "heavy"] }, pistol: { optic: ["irons", "reflex"], muzzle: ["none", "suppressor", "comp"], underbarrel: ["none", "laser"], magazine: ["std", "ext"], stock: [] } }, CAMOS = [{ id: "factory", name: "FACTORY", tier: 0, need: null, desc: "As issued." }, { id: "dune", name: "DUNE", tier: 1, need: { kills: 5 }, desc: "Flat dark earth with worn edges." }, { id: "timberline", name: "TIMBERLINE", tier: 1, need: { kills: 15 }, desc: "Hand-sprayed woodland through netting." }, { id: "fracture", name: "FRACTURE", tier: 1, need: { kills: 30 }, desc: "Urban shards in three greys." }, { id: "tigerstripe", name: "TIGERSTRIPE", tier: 2, need: { headshots: 5 }, desc: "Black brushstrokes over olive and tan." }, { id: "topo", name: "EMBER TOPO", tier: 2, need: { headshots: 15 }, desc: "Burnt-orange contour lines on matte black." }, { id: "carbon", name: "CARBON WEAVE", tier: 2, need: { kills: 60 }, desc: "Twill-weave carbon under clear coat." }, { id: "damascus", name: "DAMASCUS", tier: 3, need: { kills: 100 }, desc: "Folded-steel waves, acid etched." }, { id: "gold", name: "SOLAR GOLD", tier: 3, need: { kills: 150, headshots: 30 }, desc: "Polished gold with engraved scrollwork." }, { id: "obsidian", name: "MOLTEN OBSIDIAN", tier: 4, need: { allGold: true }, desc: "Black glass with a slow ember glow in the cracks." }], WEAPON_IDS = ["ar", "smg", "shotgun", "pistol"], PRIMARY_IDS = ["ar", "smg", "shotgun"], BUILDS_STORAGE_KEY = "ds-weapon-builds-v1", PROFILE_STORAGE_KEY = "ds-weapon-profile-v1";
var degToRadNade = (degrees) => degrees * Math.PI / 180, vec3Nade = (px, py, pz) => new THREE.Vector3(px, py, pz), forwardVecNade = (px, py, pz) => new THREE.Vector3(px, py, -pz), lowDetailNade = false, nadeMatrix = new THREE.Matrix4(), nadeQuat = new THREE.Quaternion(), nadeVec = new THREE.Vector3(), NADE_UP = new THREE.Vector3(0, 1, 0);
function normalizeNadeGeometry(geometry) {
  geometry.index && (geometry = geometry.toNonIndexed()), geometry.attributes.normal || geometry.computeVertexNormals();
  let count = geometry.attributes.position.count;
  geometry.attributes.uv || geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  for (let name of Object.keys(geometry.attributes)) name !== "position" && name !== "normal" && name !== "uv" && name !== "color" && geometry.deleteAttribute(name);
  return geometry.attributes.color || geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(count * 3).fill(1), 3)), geometry.clearGroups(), geometry;
}
function scaleNadeUv(geometry, scaleU, scaleV) {
  let uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * scaleU, uv.getY(i) * scaleV);
  return geometry;
}
var nadePolygonArea = (points) => {
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    let here = points[i], next = points[(i + 1) % points.length];
    area += here[0] * next[1] - next[0] * here[1];
  }
  return area;
};
function traceNadeOutline(path, points) {
  let count = points.length;
  for (let i = 0; i < count; i++) {
    let point = points[i], prev = points[(i + count - 1) % count], next = points[(i + 1) % count], radius = lowDetailNade && (point[2] || 0) < 8e-3 ? 0 : point[2] || 0;
    if (radius > 0) {
      let lenPrev = Math.hypot(prev[0] - point[0], prev[1] - point[1]), lenNext = Math.hypot(next[0] - point[0], next[1] - point[1]), cutPrev = Math.min(radius, lenPrev * 0.48), cutNext = Math.min(radius, lenNext * 0.48), startX = point[0] + (prev[0] - point[0]) * cutPrev / lenPrev, startY = point[1] + (prev[1] - point[1]) * cutPrev / lenPrev, endX = point[0] + (next[0] - point[0]) * cutNext / lenNext, endY = point[1] + (next[1] - point[1]) * cutNext / lenNext;
      i === 0 ? path.moveTo(startX, startY) : path.lineTo(startX, startY), path.quadraticCurveTo(point[0], point[1], endX, endY);
    } else i === 0 ? path.moveTo(point[0], point[1]) : path.lineTo(point[0], point[1]);
  }
  path.closePath();
}
function makeNadeShape(outline, holes) {
  nadePolygonArea(outline) < 0 && (outline = outline.slice().reverse());
  let shape = new THREE.Shape();
  if (traceNadeOutline(shape, outline), holes) for (let hole of holes) {
    nadePolygonArea(hole) > 0 && (hole = hole.slice().reverse());
    let path = new THREE.Path();
    traceNadeOutline(path, hole), shape.holes.push(path);
  }
  return shape;
}
function markNadeBevelWear(geometry) {
  let positions = geometry.attributes.position, count = positions.count, wear = new Float32Array(count * 3).fill(1), va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
  for (let i = 0; i < count; i += 3) {
    va.fromBufferAttribute(positions, i), vb.fromBufferAttribute(positions, i + 1), vc.fromBufferAttribute(positions, i + 2), vb.sub(va), vc.sub(va), vb.cross(vc);
    let length = vb.length();
    if (length < 1e-12) continue;
    let slant = Math.abs(vb.z / length);
    slant > 0.12 && slant < 0.985 && wear.fill(2, i * 3, i * 3 + 9);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(wear, 3));
}
function extrudeNadeShape(outline, depth, options) {
  let bevel = lowDetailNade ? 0 : Math.min(options.b ?? 8e-4, depth * 0.45), geometry = new THREE.ExtrudeGeometry(makeNadeShape(outline, lowDetailNade && !options.keepHoles ? null : options.holes), { depth: depth - 2 * bevel, steps: 1, curveSegments: lowDetailNade ? 1 : options.cs ?? 4, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: options.bs ?? 1 });
  return bevel > 0 && markNadeBevelWear(geometry), options.soft && !lowDetailNade && (geometry = th(geometry, options.soft === true ? 0.85 : options.soft)), geometry.userData.b = bevel, geometry.userData.depth = depth - 2 * bevel, geometry;
}
function makeNadeProfileSolid(outline, depth, options = {}) {
  let geometry = extrudeNadeShape(outline, depth, options);
  return nadeMatrix.set(0, 0, 1, (options.x || 0) - geometry.userData.depth / 2, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 0, 1), normalizeNadeGeometry(geometry.applyMatrix4(nadeMatrix));
}
function strokeNadeOutline(path, width) {
  let left = [], right = [], count = path.length;
  for (let i = 0; i < count; i++) {
    let prev = path[Math.max(0, i - 1)], next = path[Math.min(count - 1, i + 1)], tx = next[0] - prev[0], ty = next[1] - prev[1], length = Math.hypot(tx, ty) || 1;
    tx /= length, ty /= length;
    let half = (path[i][2] ?? width) / 2;
    left.push([path[i][0] - ty * half, path[i][1] + tx * half]), right.push([path[i][0] + ty * half, path[i][1] - tx * half]);
  }
  return left.concat(right.reverse());
}
function makeNadeCrossCylinder(radius, length, options = {}) {
  let geometry = new THREE.CylinderGeometry(radius, radius, length, lowDetailNade ? 6 : options.seg || 12);
  return scaleNadeUv(geometry, Math.PI * 2 * radius, length), geometry.rotateZ(Math.PI / 2), geometry.translate(options.x || 0, options.y || 0, -(options.u || 0)), normalizeNadeGeometry(geometry);
}
function makeNadeUprightCylinder(radius, length, options = {}) {
  let geometry = new THREE.CylinderGeometry(options.r2 ?? radius, radius, length, lowDetailNade ? 6 : options.seg || 12);
  return scaleNadeUv(geometry, Math.PI * 2 * radius, length), geometry.translate(options.x || 0, (options.y || 0) + length / 2, -(options.u || 0)), normalizeNadeGeometry(geometry);
}
function createNadeBatcher() {
  let buckets = /* @__PURE__ */ new Map();
  return { add(material, ...geometries) {
    let key = lowDetailNade ? NADE_WORLD_KEY : material, bucket = buckets.get(key);
    bucket || buckets.set(key, bucket = []);
    let wear = material.userData.wear || 1, baseColor = material.userData.base;
    for (let geometry of geometries) {
      if (!geometry) continue;
      let colors = geometry.attributes.color.array;
      for (let i = 0; i < colors.length; i += 3) {
        let shade = colors[i] > 1.5 ? wear : 1;
        lowDetailNade ? (colors[i] = baseColor.r * shade, colors[i + 1] = baseColor.g * shade, colors[i + 2] = baseColor.b * shade) : colors[i] = colors[i + 1] = colors[i + 2] = shade;
      }
      bucket.push(geometry);
    }
  }, build(group, pivot) {
    for (let [material, bucket] of buckets) {
      let merged = bucket.length > 1 ? Vn(bucket, false) : bucket[0];
      pivot && merged.translate(-pivot.x, -pivot.y, -pivot.z);
      let drawMaterial = material === NADE_WORLD_KEY ? getNadeMaterials().world : material, mesh = new THREE.Mesh(merged, drawMaterial);
      mesh.castShadow = !drawMaterial.transparent, mesh.receiveShadow = !drawMaterial.transparent, drawMaterial.userData.keep && (mesh.userData.keep = true, mesh.name = drawMaterial.userData.keep), drawMaterial.transparent && (mesh.renderOrder = 2), group.add(mesh);
    }
    buckets.clear();
  } };
}
var NADE_WORLD_KEY = {};
function makeNadeDetailMaps(size, heightAt, strength, roughAt) {
  let heights = new Float32Array(size * size);
  for (let row = 0; row < size; row++) for (let column = 0; column < size; column++) heights[row * size + column] = heightAt(column, row);
  let normalCanvas = newCanvas(size), normalCtx = normalCanvas.getContext("2d"), normalImage = normalCtx.createImageData(size, size), roughCanvas = newCanvas(size), roughCtx = roughCanvas.getContext("2d"), roughImage = roughCtx.createImageData(size, size);
  for (let row = 0; row < size; row++) for (let column = 0; column < size; column++) {
    let offset = (row * size + column) * 4, slopeX = (heights[row * size + (column + 1) % size] - heights[row * size + (column + size - 1) % size]) * strength, x = (heights[(row + 1) % size * size + column] - heights[(row + size - 1) % size * size + column]) * strength, invLength = 1 / Math.hypot(slopeX, x, 1);
    normalImage.data[offset] = (-slopeX * invLength * 0.5 + 0.5) * 255, normalImage.data[offset + 1] = (x * invLength * 0.5 + 0.5) * 255, normalImage.data[offset + 2] = (invLength * 0.5 + 0.5) * 255, normalImage.data[offset + 3] = 255;
    let rough = Math.max(0, Math.min(1, roughAt ? roughAt(column, row, heights[row * size + column]) : 1)) * 255;
    roughImage.data[offset] = roughImage.data[offset + 1] = roughImage.data[offset + 2] = rough, roughImage.data[offset + 3] = 255;
  }
  normalCtx.putImageData(normalImage, 0, 0), roughCtx.putImageData(roughImage, 0, 0);
  let toTexture = (canvas) => {
    let texture = makeCanvasTexture(canvas);
    return texture.wrapS = texture.wrapT = THREE.RepeatWrapping, texture.anisotropy = 4, texture;
  };
  return { n: toTexture(normalCanvas), r: toTexture(roughCanvas) };
}
var cloneRepeatedNade = (texture, repeatU, repeatV = repeatU) => {
  let copy = texture.clone();
  return copy.repeat.set(repeatU, repeatV), copy.needsUpdate = true, copy;
}, unusedNadeCache = null;
function getNadeMaterials() { return getWeaponMaterials(); }
function buildGrenade() {
  let materials = getNadeMaterials(), batch = createNadeBatcher(), group = new THREE.Group();
  group.name = "grenade";
  let shell = new THREE.SphereGeometry(0.031, 64, 44), positions = shell.attributes.position, vertex = new THREE.Vector3(), smooth = (edge0, edge1, value) => {
    let ratio = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
    return ratio * ratio * (3 - 2 * ratio);
  };
  for (let i = 0; i < positions.count; i++) {
    vertex.fromBufferAttribute(positions, i);
    let around = Math.atan2(vertex.z, vertex.x) / (Math.PI * 2) + 0.5, down = Math.acos(Math.max(-1, Math.min(1, vertex.y / 0.031))) / Math.PI, cellU = around * 8 % 1, cellV = (down * 7 + 0.5) % 1, belt = smooth(0.1, 0.2, down) * smooth(0.1, 0.2, 1 - down), swell = Math.min(1 - belt + belt * smooth(0.02, 0.11, Math.min(cellU, 1 - cellU)), smooth(0.03, 0.16, Math.min(cellV, 1 - cellV)) + (1 - belt));
    vertex.multiplyScalar(1 - 0.095 * (1 - Math.min(1, swell))), vertex.y *= 1.13, positions.setXYZ(i, vertex.x, vertex.y, vertex.z);
  }
  shell.computeVertexNormals(), scaleNadeUv(shell, 0.19, 0.11), batch.add(materials.olive, normalizeNadeGeometry(shell)), batch.add(materials.steel, makeNadeUprightCylinder(0.0118, 7e-3, { y: 0.0325, seg: 14 }), makeNadeUprightCylinder(88e-4, 0.017, { y: 0.039, seg: 12 }), makeNadeUprightCylinder(0.0105, 4e-3, { y: 0.047, seg: 6 })), batch.add(materials.olive, makeNadeProfileSolid(strokeNadeOutline([[6e-3, 0.0572], [-0.013, 0.0572], [-0.027, 0.043], [-0.0345, 0.016], [-0.0345, -0.012]], 16e-4), 0.013, { b: 5e-4 })), batch.add(materials.steelBright, makeNadeCrossCylinder(12e-4, 0.026, { x: 4e-3, y: 0.0505, seg: 6 }));
  {
    let ring = new THREE.TorusGeometry(0.0105, 11e-4, 6, 18);
    ring.rotateY(Math.PI / 2), ring.rotateX(0.5), ring.translate(0.0175, 0.043, 4e-3), batch.add(materials.steelBright, normalizeNadeGeometry(ring));
  }
  return batch.build(group), group;
}
var toRadians = (degrees) => degrees * Math.PI / 180, vec3 = (x, y, z) => new THREE.Vector3(x, y, z), gunVec = (right, up, forward) => new THREE.Vector3(right, up, -forward), lowDetail = false, partMatrix = new THREE.Matrix4(), partQuat = new THREE.Quaternion(), partVec = new THREE.Vector3(), UP_AXIS = new THREE.Vector3(0, 1, 0);
function normalizeGeometry(geometry) {
  geometry.index && (geometry = geometry.toNonIndexed()), geometry.attributes.normal || geometry.computeVertexNormals();
  let count = geometry.attributes.position.count;
  geometry.attributes.uv || geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  for (let name of Object.keys(geometry.attributes)) name !== "position" && name !== "normal" && name !== "uv" && name !== "color" && geometry.deleteAttribute(name);
  return geometry.attributes.color || geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(count * 3).fill(1), 3)), geometry.clearGroups(), geometry;
}
function scaleUv(geometry, scaleU, scaleV) {
  let uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * scaleU, uv.getY(i) * scaleV);
  return geometry;
}
var polygonArea = (points) => {
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    let here = points[i], next = points[(i + 1) % points.length];
    area += here[0] * next[1] - next[0] * here[1];
  }
  return area;
};
function traceOutline(path, points) {
  let count = points.length;
  for (let i = 0; i < count; i++) {
    let point = points[i], prev = points[(i + count - 1) % count], next = points[(i + 1) % count], radius = lowDetail && (point[2] || 0) < 8e-3 ? 0 : point[2] || 0;
    if (radius > 0) {
      let lenPrev = Math.hypot(prev[0] - point[0], prev[1] - point[1]), lenNext = Math.hypot(next[0] - point[0], next[1] - point[1]), cutPrev = Math.min(radius, lenPrev * 0.48), cutNext = Math.min(radius, lenNext * 0.48), startX = point[0] + (prev[0] - point[0]) * cutPrev / lenPrev, startY = point[1] + (prev[1] - point[1]) * cutPrev / lenPrev, endX = point[0] + (next[0] - point[0]) * cutNext / lenNext, endY = point[1] + (next[1] - point[1]) * cutNext / lenNext;
      i === 0 ? path.moveTo(startX, startY) : path.lineTo(startX, startY), path.quadraticCurveTo(point[0], point[1], endX, endY);
    } else i === 0 ? path.moveTo(point[0], point[1]) : path.lineTo(point[0], point[1]);
  }
  path.closePath();
}
function makeShape(outline, holes) {
  polygonArea(outline) < 0 && (outline = outline.slice().reverse());
  let shape = new THREE.Shape();
  if (traceOutline(shape, outline), holes) for (let hole of holes) {
    polygonArea(hole) > 0 && (hole = hole.slice().reverse());
    let path = new THREE.Path();
    traceOutline(path, hole), shape.holes.push(path);
  }
  return shape;
}
function markBevelWear(geometry) {
  let positions = geometry.attributes.position, count = positions.count, wear = new Float32Array(count * 3).fill(1), va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
  for (let i = 0; i < count; i += 3) {
    va.fromBufferAttribute(positions, i), vb.fromBufferAttribute(positions, i + 1), vc.fromBufferAttribute(positions, i + 2), vb.sub(va), vc.sub(va), vb.cross(vc);
    let length = vb.length();
    if (length < 1e-12) continue;
    let slant = Math.abs(vb.z / length);
    slant > 0.12 && slant < 0.985 && wear.fill(2, i * 3, i * 3 + 9);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(wear, 3));
}
function extrudeShape(outline, depth, options) {
  let bevel = lowDetail ? 0 : Math.min(options.b ?? 8e-4, depth * 0.45), geometry = new THREE.ExtrudeGeometry(makeShape(outline, lowDetail && !options.keepHoles ? null : options.holes), { depth: depth - 2 * bevel, steps: 1, curveSegments: lowDetail ? 1 : options.cs ?? 4, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: options.bs ?? 1 });
  return bevel > 0 && markBevelWear(geometry), options.soft && !lowDetail && (geometry = th(geometry, options.soft === true ? 0.85 : options.soft)), geometry.userData.b = bevel, geometry.userData.depth = depth - 2 * bevel, geometry;
}
function makeProfileSolid(outline, depth, options = {}) {
  let geometry = extrudeShape(outline, depth, options);
  return partMatrix.set(0, 0, 1, (options.x || 0) - geometry.userData.depth / 2, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 0, 1), normalizeGeometry(geometry.applyMatrix4(partMatrix));
}
function makeSectionSolid(outline, depth, options = {}) {
  let mirrorOutline = (points) => points.map((point) => [-point[0], point[1], point[2]]), geometry = extrudeShape(mirrorOutline(outline), depth, { ...options, holes: options.holes ? options.holes.map(mirrorOutline) : null });
  if (partMatrix.set(-1, 0, 0, options.x || 0, 0, 1, 0, options.y || 0, 0, 0, -1, -((options.u || 0) + geometry.userData.b), 0, 0, 0, 1), options.swapUV) {
    let uv = geometry.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i), uv.getX(i));
  }
  return normalizeGeometry(geometry.applyMatrix4(partMatrix));
}
function makePlanSolid(outline, depth, options = {}) {
  let geometry = extrudeShape(outline, depth, options);
  return partMatrix.set(1, 0, 0, 0, 0, 0, 1, (options.y || 0) + geometry.userData.b, 0, -1, 0, 0, 0, 0, 0, 1), normalizeGeometry(geometry.applyMatrix4(partMatrix));
}
var rectOutline = (left, bottom, right, top, radius = 0) => [[left, bottom, radius], [right, bottom, radius], [right, top, radius], [left, top, radius]], capsuleOutline = (cx, cy, width, height) => rectOutline(cx - width / 2, cy - height / 2, cx + width / 2, cy + height / 2, height * 0.49), circleOutline = (cx, cy, radius, segments = 14) => Array.from({ length: segments }, (_, i) => [cx + Math.cos(i / segments * Math.PI * 2) * radius, cy + Math.sin(i / segments * Math.PI * 2) * radius]), octagonOutline = (apothem) => Array.from({ length: 8 }, (_, index) => {
  let angle = toRadians(22.5 + 45 * index), radius = apothem / Math.cos(toRadians(22.5));
  return [Math.cos(angle) * radius, Math.sin(angle) * radius];
});
function strokeOutline(path, width) {
  let left = [], right = [], count = path.length;
  for (let i = 0; i < count; i++) {
    let prev = path[Math.max(0, i - 1)], next = path[Math.min(count - 1, i + 1)], tx = next[0] - prev[0], ty = next[1] - prev[1], length = Math.hypot(tx, ty) || 1;
    tx /= length, ty /= length;
    let half = (path[i][2] ?? width) / 2;
    left.push([path[i][0] - ty * half, path[i][1] + tx * half]), right.push([path[i][0] + ty * half, path[i][1] - tx * half]);
  }
  return left.concat(right.reverse());
}
function makeBoreCylinder(radius, length, options = {}) {
  let segments = lowDetail ? Math.max(6, (options.seg || 16) >> 1) : options.seg || 16, geometry = new THREE.CylinderGeometry(options.r2 ?? radius, radius, length, segments, 1, !!options.open);
  return scaleUv(geometry, Math.PI * 2 * radius, length), geometry.rotateX(-Math.PI / 2), geometry.translate(options.x || 0, options.y || 0, -((options.u || 0) + length / 2)), normalizeGeometry(geometry);
}
function makeCrossCylinder(radius, length, options = {}) {
  let geometry = new THREE.CylinderGeometry(radius, radius, length, lowDetail ? 6 : options.seg || 12);
  return scaleUv(geometry, Math.PI * 2 * radius, length), geometry.rotateZ(Math.PI / 2), geometry.translate(options.x || 0, options.y || 0, -(options.u || 0)), normalizeGeometry(geometry);
}
function makeUprightCylinder(radius, length, options = {}) {
  let geometry = new THREE.CylinderGeometry(options.r2 ?? radius, radius, length, lowDetail ? 6 : options.seg || 12);
  return scaleUv(geometry, Math.PI * 2 * radius, length), geometry.translate(options.x || 0, (options.y || 0) + length / 2, -(options.u || 0)), normalizeGeometry(geometry);
}
function makeLatheSolid(profile, options = {}) {
  let geometry = new THREE.LatheGeometry(profile.map(([along, radius]) => new THREE.Vector2(Math.max(radius, 1e-5), along)), lowDetail ? 8 : options.seg || 20);
  return scaleUv(geometry, 0.06, 0.2), lowDetail || (geometry = th(geometry, options.crease ?? 0.6)), geometry.rotateX(-Math.PI / 2), geometry.translate(options.x || 0, options.y || 0, 0), normalizeGeometry(geometry);
}
var tiltAbout = (geometry, degrees, pivotY) => (geometry.translate(0, -pivotY, 0), geometry.rotateZ(toRadians(degrees)), geometry.translate(0, pivotY, 0), geometry), placeAt = (geometry, px, py, forward) => (geometry.translate(px, py, -forward), geometry);
function createPartBatcher() {
  let buckets = /* @__PURE__ */ new Map();
  return { add(material, ...geometries) {
    let key = lowDetail ? WORLD_KEY : material, bucket = buckets.get(key);
    bucket || buckets.set(key, bucket = []);
    let wear = material.userData.wear || 1, baseColor = material.userData.base;
    for (let geometry of geometries) {
      if (!geometry) continue;
      let colors = geometry.attributes.color.array;
      for (let i = 0; i < colors.length; i += 3) {
        let shade = colors[i] > 1.5 ? wear : 1;
        lowDetail ? (colors[i] = baseColor.r * shade, colors[i + 1] = baseColor.g * shade, colors[i + 2] = baseColor.b * shade) : colors[i] = colors[i + 1] = colors[i + 2] = shade;
      }
      bucket.push(geometry);
    }
  }, build(group, pivot) {
    for (let [material, bucket] of buckets) {
      let merged = bucket.length > 1 ? Vn(bucket, false) : bucket[0];
      pivot && merged.translate(-pivot.x, -pivot.y, -pivot.z);
      let drawMaterial = material === WORLD_KEY ? getWeaponMaterials().world : material, mesh = new THREE.Mesh(merged, drawMaterial);
      mesh.castShadow = !drawMaterial.transparent, mesh.receiveShadow = !drawMaterial.transparent, drawMaterial.userData.keep && (mesh.userData.keep = true, mesh.name = drawMaterial.userData.keep), drawMaterial.transparent && (mesh.renderOrder = 2), group.add(mesh);
    }
    buckets.clear();
  } };
}
var WORLD_KEY = {};
function makeDetailMaps(size, heightAt, strength, roughAt) {
  let heights = new Float32Array(size * size);
  for (let row = 0; row < size; row++) for (let column = 0; column < size; column++) heights[row * size + column] = heightAt(column, row);
  let normalCanvas = newCanvas(size), normalCtx = normalCanvas.getContext("2d"), normalImage = normalCtx.createImageData(size, size), roughCanvas = newCanvas(size), roughCtx = roughCanvas.getContext("2d"), roughImage = roughCtx.createImageData(size, size);
  for (let row = 0; row < size; row++) for (let column = 0; column < size; column++) {
    let offset = (row * size + column) * 4, slopeX = (heights[row * size + (column + 1) % size] - heights[row * size + (column + size - 1) % size]) * strength, x = (heights[(row + 1) % size * size + column] - heights[(row + size - 1) % size * size + column]) * strength, invLength = 1 / Math.hypot(slopeX, x, 1);
    normalImage.data[offset] = (-slopeX * invLength * 0.5 + 0.5) * 255, normalImage.data[offset + 1] = (x * invLength * 0.5 + 0.5) * 255, normalImage.data[offset + 2] = (invLength * 0.5 + 0.5) * 255, normalImage.data[offset + 3] = 255;
    let rough = Math.max(0, Math.min(1, roughAt ? roughAt(column, row, heights[row * size + column]) : 1)) * 255;
    roughImage.data[offset] = roughImage.data[offset + 1] = roughImage.data[offset + 2] = rough, roughImage.data[offset + 3] = 255;
  }
  normalCtx.putImageData(normalImage, 0, 0), roughCtx.putImageData(roughImage, 0, 0);
  let toTexture = (canvas) => {
    let texture = makeCanvasTexture(canvas);
    return texture.wrapS = texture.wrapT = THREE.RepeatWrapping, texture.anisotropy = 4, texture;
  };
  return { n: toTexture(normalCanvas), r: toTexture(roughCanvas) };
}
var cloneRepeated = (texture, repeatU, repeatV = repeatU) => {
  let copy = texture.clone();
  return copy.repeat.set(repeatU, repeatV), copy.needsUpdate = true, copy;
}, weaponMaterials = null;
function getWeaponMaterials() {
  if (weaponMaterials) return weaponMaterials;
  let noise = makeNoise(4107), random = makeRandom(99), size = 256, scratches = new Float32Array(size * size);
  for (let i = 0; i < 60; i++) {
    let px = random() * size, py = random() * size, angle = (random() - 0.5) * 0.9 + (random() < 0.5 ? 0 : 1.57), length = 4 + random() * 22, stepX = Math.cos(angle), z = Math.sin(angle), k = 0.25 + random() * 0.5;
    for (let step = 0; step < length; step++) scratches[((py | 0) + size) % size * size + ((px | 0) + size) % size] = k, px += stepX, py += z;
  }
  let grain = new Float32Array(size * size);
  for (let i = 0; i < grain.length; i++) grain[i] = random();
  let brushedMaps = makeDetailMaps(size, (col, row) => grain[row * size + col] * 0.55 + noise.fbm(col / 8, row / 8, 3, 32) * 0.9, 1.1, (col, row) => 0.8 + 0.26 * noise.fbm(col / 32 + 9, row / 32, 3, 8) - scratches[row * size + col] * 0.16), steelMaps = makeDetailMaps(size, (col, row) => noise.fbm(col / 2, row / 2, 2, 128) + grain[row * size + col] * 0.3, 1.8, (col, row) => 0.84 + 0.2 * noise.fbm(col / 32, row / 32 + 4, 3, 8) - scratches[row * size + col] * 0.14), polymerMaps = makeDetailMaps(size, (col, row) => {
    let blotch = noise.fbm(col / 3.2, row / 3.2, 2, size / 3.2);
    return blotch * blotch * 2.2;
  }, 2.6, (col, row) => 0.86 + 0.16 * noise.fbm(col / 32 + 2, row / 32, 2, size / 32)), gripMaps = makeDetailMaps(size, (col, row) => {
    let cellRow = Math.floor(row / 8), cellX = (col + (cellRow & 1) * 8 / 2) % 8 - 8 / 2, cellY = row % 8 - 8 / 2;
    return Math.max(0, 1 - Math.hypot(cellX, cellY) / 3.4);
  }, 4.5, (col, row, dot) => 0.95 - dot * 0.25), weaveMaps = makeDetailMaps(size, (col, row) => Math.sin(col * Math.PI / 4) * Math.sin(row * Math.PI / 4) * 0.5 + 0.5 + grain[row * size + col] * 0.35, 2.2, (col, row) => 0.9 + 0.1 * noise.noise(col / 16, row / 16, size / 16)), grainMaps = makeDetailMaps(size, (col, row) => (Math.sin((col + row) * Math.PI / 3) * 0.5 + 0.5) * 0.6 + noise.fbm(col / 32, row / 32, 3, 8) * 2.4 + grain[row * size + col] * 0.3, 2.4, () => 1), woodCanvas = newCanvas(512, 256), woodCtx = woodCanvas.getContext("2d"), woodImage = woodCtx.createImageData(512, 256);
  for (let row = 0; row < 256; row++) for (let col = 0; col < 512; col++) {
    let warp = noise.fbm(col / 200, row / 50, 3, 0) * 34, ring = Math.sin((row + warp) * 0.85 + noise.fbm(col / 110, row / 18, 2, 0) * 4) * 0.5 + 0.5, fibre = noise.fbm(col / 140, row / 2.2, 3, 0), tone = noise.fbm(col / 260 + 3, row / 90, 2, 0), z = Math.pow(ring, 2.2) * 0.16 + fibre * 0.52 + tone * 0.32, k = (row * 512 + col) * 4;
    woodImage.data[k] = 44 + z * 50, woodImage.data[k + 1] = 25 + z * 30, woodImage.data[k + 2] = 15 + z * 17, woodImage.data[k + 3] = 255;
  }
  woodCtx.putImageData(woodImage, 0, 0);
  let woodTexture = makeCanvasTexture(woodCanvas);
  woodTexture.wrapS = woodTexture.wrapT = THREE.RepeatWrapping, woodTexture.colorSpace = THREE.SRGBColorSpace, woodTexture.repeat.set(3.2, 9), woodTexture.anisotropy = 8;
  let camoCanvas = newCanvas(256), x = camoCanvas.getContext("2d"), camoImage = x.createImageData(256, 256), camoPalette = [[52, 54, 46], [70, 68, 54], [36, 39, 35], [88, 80, 62]];
  for (let row = 0; row < 256; row++) for (let col = 0; col < 256; col++) {
    let blotch = noise.fbm(col / 42, row / 30, 3, 0), patch = noise.fbm(col / 20 + 40, row / 26 + 7, 2, 0), swatch = camoPalette[blotch > 0.56 ? patch > 0.5 ? 3 : 1 : patch > 0.58 ? 2 : 0], offset = (row * 256 + col) * 4, z = 0.9 + grain[(row * 256 + col) % grain.length] * 0.2;
    camoImage.data[offset] = swatch[0] * z, camoImage.data[offset + 1] = swatch[1] * z, camoImage.data[offset + 2] = swatch[2] * z, camoImage.data[offset + 3] = 255;
  }
  x.putImageData(camoImage, 0, 0);
  let camoTexture = makeCanvasTexture(camoCanvas);
  camoTexture.wrapS = camoTexture.wrapT = THREE.RepeatWrapping, camoTexture.colorSpace = THREE.SRGBColorSpace, camoTexture.repeat.set(5, 5);
  let makeMaterial = (hex, metalness, roughness, maps, tile, bump, z = {}) => {
    let k = new THREE.MeshStandardMaterial({ color: hex, metalness: metalness, roughness: roughness, vertexColors: true, ...maps ? { normalMap: cloneRepeated(maps.n, tile), roughnessMap: cloneRepeated(maps.r, maps === gripMaps ? tile : 12), normalScale: new THREE.Vector2(bump, bump) } : {}, ...z });
    return k.userData.base = new THREE.Color(hex), k.userData.wear = z.wear || 1, delete k.wear, k;
  }, materials = { alu: makeMaterial(2434602, 0.62, 0.44, brushedMaps, 90, 0.2), aluLt: makeMaterial(3421755, 0.62, 0.42, brushedMaps, 90, 0.18), steel: makeMaterial(2829359, 0.88, 0.4, steelMaps, 80, 0.2), steelBright: makeMaterial(9409174, 1, 0.27, brushedMaps, 90, 0.16), poly: makeMaterial(1447447, 0, 0.6, polymerMaps, 60, 0.26), polyMag: makeMaterial(2303014, 0, 0.55, polymerMaps, 60, 0.24), polyFDE: makeMaterial(6706751, 0, 0.58, polymerMaps, 60, 0.22), gripFDE: makeMaterial(6246459, 0, 0.7, gripMaps, 34, 0.8), grip: makeMaterial(1315861, 0, 0.72, gripMaps, 34, 0.9), rubber: makeMaterial(855310, 0, 0.86, polymerMaps, 50, 0.4), brass: makeMaterial(12159548, 1, 0.26, brushedMaps, 90, 0.14), copper: makeMaterial(11823678, 1, 0.3, null), black: makeMaterial(263172, 0, 1, null), white: makeMaterial(14211282, 0, 0.6, null), red: makeMaterial(11871772, 0, 0.5, null), wood: makeMaterial(16777215, 0, 0.46, grainMaps, 0, 0, { map: woodTexture }), olive: makeMaterial(3883056, 0.25, 0.62, polymerMaps, 60, 0.3), trit: makeMaterial(1845786, 0, 0.4, null, 0, 0, { emissive: 9305978, emissiveIntensity: 2.6 }), fiber: makeMaterial(2754566, 0, 0.4, null, 0, 0, { emissive: 16726562, emissiveIntensity: 2.2 }), glove: makeMaterial(1382170, 0, 0.86, weaveMaps, 0, 0.8), gloveRub: makeMaterial(526602, 0, 0.56, polymerMaps, 0, 0.5), leather: makeMaterial(1447706, 0, 0.62, polymerMaps, 0, 0.7), strap: makeMaterial(2369066, 0, 0.9, weaveMaps, 0, 1), sleeve: makeMaterial(16777215, 0, 0.92, grainMaps, 0, 1, { map: camoTexture }), watch: makeMaterial(723724, 0, 0.5, null), world: new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.45, roughness: 0.5 }) }, wearByName = { alu: 2.6, aluLt: 2.2, steel: 2, steelBright: 1.25, poly: 1.3, polyMag: 1.35, polyFDE: 1.18, gripFDE: 1.1, grip: 1.2, brass: 1.15, wood: 1, olive: 1.5, gloveRub: 1.6 };
  for (let name in wearByName) materials[name].userData.wear = wearByName[name];
  materials.wood.userData.base = new THREE.Color(4204570), materials.sleeve.userData.base = new THREE.Color(3816498);
  for (let [name, tile] of [["glove", 260], ["gloveRub", 60], ["leather", 70], ["strap", 300], ["sleeve", 26]]) {
    let maps = { glove: weaveMaps, gloveRub: polymerMaps, leather: polymerMaps, strap: weaveMaps, sleeve: grainMaps }[name];
    materials[name].normalMap = cloneRepeated(maps.n, tile), materials[name].roughnessMap = cloneRepeated(maps.r, tile);
  }
  materials.wood.normalMap = cloneRepeated(brushedMaps.n, 46), materials.wood.normalScale.set(0.14, 0.14), materials.wood.roughnessMap = null;
  let markCanvas = newCanvas(1024, 512), markCtx = markCanvas.getContext("2d");
  markCtx.fillStyle = "#fff", markCtx.textBaseline = "middle";
  let markCells = {}, drawMark = (name, left, top, width, height, paint) => {
    markCtx.save(), markCtx.translate(left, top), paint(width, height), markCtx.restore(), markCells[name] = [left / 1024, 1 - (top + height) / 512, (left + width) / 1024, 1 - top / 512];
  }, markFont = (size, weight = 600) => `${weight} ${size}px Bahnschrift, "Segoe UI", Arial, sans-serif`;
  drawMark("ar", 0, 0, 384, 160, (markWidth) => {
    markCtx.font = markFont(74, 700), markCtx.fillText("KR-7", 8, 44), markCtx.font = markFont(30), markCtx.fillText("CAL 5.56 NATO", 10, 100), markCtx.fillText("SN GH07731", 10, 136), markCtx.strokeStyle = "#fff", markCtx.lineWidth = 4, markCtx.strokeRect(250, 14, 118, 58), markCtx.font = markFont(26, 700), markCtx.fillText("MK II", 272, 45);
  }), drawMark("smg", 384, 0, 384, 160, () => {
    markCtx.font = markFont(64, 700), markCtx.fillText("VESPER 9", 8, 42), markCtx.font = markFont(30), markCtx.fillText("9x19  PARABELLUM", 10, 98), markCtx.fillText("SN V9-20418", 10, 134);
  }), drawMark("sg", 0, 160, 448, 128, () => {
    markCtx.font = markFont(58, 700), markCtx.fillText("M12 BREACHER", 8, 40), markCtx.font = markFont(30), markCtx.fillText('12 GA  2\xBE" & 3"   SN B12-0932', 10, 96);
  }), drawMark("pistol", 448, 160, 448, 128, () => {
    markCtx.font = markFont(66, 700), markCtx.fillText("STRIX 9", 8, 44), markCtx.font = markFont(30), markCtx.fillText("9x19   GH-ARMS", 10, 100);
  }), drawMark("safe", 0, 300, 120, 44, () => {
    markCtx.font = markFont(34, 700), markCtx.fillText("SAFE", 4, 24);
  }), drawMark("semi", 128, 300, 120, 44, () => {
    markCtx.font = markFont(34, 700), markCtx.fillText("SEMI", 4, 24);
  }), drawMark("auto", 256, 300, 120, 44, () => {
    markCtx.font = markFont(34, 700), markCtx.fillText("AUTO", 4, 24);
  }), drawMark("picto", 384, 300, 200, 60, () => {
    markCtx.fillRect(8, 8, 36, 44), markCtx.clearRect(14, 14, 24, 32), markCtx.fillRect(22, 20, 8, 20);
    for (let i = 0; i < 3; i++) markCtx.fillRect(70 + i * 40, 8, 30, 44), markCtx.clearRect(75 + i * 40, 13, 20, 34), markCtx.fillRect(81 + i * 40, 18, 8, 24);
  }), drawMark("warn", 600, 300, 400, 44, () => {
    markCtx.font = markFont(24), markCtx.fillText("WARNING - REFER TO OPERATORS MANUAL", 4, 24);
  }), drawMark("nums", 0, 360, 60, 150, () => {
    markCtx.font = markFont(22, 700), [10, 20, 30].forEach((label, index) => markCtx.fillText(String(label), 6, 24 + index * 48));
  });
  let markTexture = makeCanvasTexture(markCanvas);
  return markTexture.anisotropy = 8, markTexture.colorSpace = THREE.SRGBColorSpace, materials.mark = new THREE.MeshStandardMaterial({ map: markTexture, color: 11843773, transparent: true, roughness: 0.5, metalness: 0.2, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }), materials.mark.userData = { base: new THREE.Color(6974576), wear: 1, cells: markCells }, materials.markRed = materials.mark.clone(), materials.markRed.color.set(12728874), materials.markRed.userData = materials.mark.userData, materials.lens = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, premultipliedAlpha: true, uniforms: { uDot: { value: 27e-4 }, uColor: { value: new THREE.Vector3(6, 0.3, 0.2) } } }), materials.lens.userData = { base: new THREE.Color(3149834), wear: 1, keep: "lens" }, weaponMaterials = materials;
}
function makeMarking(cell, width, height, px, py, forward, side, unusedArg) {
  let materials = getWeaponMaterials(), cellRect = materials.mark.userData.cells[cell], geometry = new THREE.PlaneGeometry(width, height), uvs = geometry.attributes.uv;
  for (let i = 0; i < uvs.count; i++) uvs.setXY(i, cellRect[0] + uvs.getX(i) * (cellRect[2] - cellRect[0]), cellRect[1] + uvs.getY(i) * (cellRect[3] - cellRect[1]));
  return geometry.rotateY(side < 0 ? -Math.PI / 2 : Math.PI / 2), geometry.translate(px, py, -forward), normalizeGeometry(geometry);
}
function makeRailSection(start, end, base, width = 0.0206) {
  if (lowDetail) return makeProfileSolid(rectOutline(start, base, end, base + 75e-4), width);
  let toothLength = 52e-4, slotDepth = 42e-4, toothHeight = 75e-4, outline = [[start, base], [start, base + slotDepth]];
  for (let at = start + 24e-4; at + toothLength < end - 12e-4; at += 0.01) outline.push([at, base + slotDepth], [at, base + toothHeight], [at + toothLength, base + toothHeight], [at + toothLength, base + slotDepth]);
  return outline.push([end, base + slotDepth], [end, base]), makeProfileSolid(outline, width, { b: 6e-4 });
}
function addCartridge(materials, batch, px, py, forward, caseLength, radius, tipLength) {
  batch.add(materials.brass, makeBoreCylinder(radius, caseLength, { x: px, y: py, u: forward, seg: 10 })), batch.add(materials.copper, makeLatheSolid([[forward + caseLength, radius * 0.98], [forward + caseLength + tipLength * 0.25, radius * 0.86], [forward + caseLength + tipLength * 0.7, radius * 0.5], [forward + caseLength + tipLength, radius * 0.08]], { x: px, y: py, seg: 10, crease: 1.2 }));
}
function addMovingPart(parent, parts, name, pivot) {
  let group = new THREE.Group();
  return group.name = name, group.position.copy(pivot), group.userData.keep = true, group.userData.rest = pivot.clone(), parent.add(group), parts[name] = group, group;
}
var fieldMatrix = new THREE.Matrix4(), fieldQuat = new THREE.Quaternion();
function boxField(center, halfSize, rounding = 0, quat = null) {
  let halfX = halfSize[0] - rounding, halfY = halfSize[1] - rounding, halfZ = halfSize[2] - rounding, centerX = center[0], centerY = center[1], centerZ = center[2], rotation = null;
  return quat && (fieldMatrix.makeRotationFromQuaternion(fieldQuat.copy(quat).invert()), rotation = fieldMatrix.elements.slice()), (px, py, pz) => {
    if (px -= centerX, py -= centerY, pz -= centerZ, rotation) {
      let y = rotation[0] * px + rotation[4] * py + rotation[8] * pz, rotatedY = rotation[1] * px + rotation[5] * py + rotation[9] * pz, rotatedZ = rotation[2] * px + rotation[6] * py + rotation[10] * pz;
      px = y, py = rotatedY, pz = rotatedZ;
    }
    let qx = Math.abs(px) - halfX, qy = Math.abs(py) - halfY, x = Math.abs(pz) - halfZ, outX = Math.max(qx, 0), outY = Math.max(qy, 0), outZ = Math.max(x, 0);
    return Math.sqrt(outX * outX + outY * outY + outZ * outZ) + Math.min(Math.max(qx, qy, x), 0) - rounding;
  };
}
function capsuleField(start, end, radius) {
  let ax = start[0], ay = start[1], az = start[2], abx = end[0] - ax, aby = end[1] - ay, abz = end[2] - az, invLengthSq = 1 / (abx * abx + aby * aby + abz * abz);
  return (px, py, pz) => {
    px -= ax, py -= ay, pz -= az;
    let along = (px * abx + py * aby + pz * abz) * invLengthSq;
    return along = along < 0 ? 0 : along > 1 ? 1 : along, px -= abx * along, py -= aby * along, pz -= abz * along, Math.sqrt(px * px + py * py + pz * pz) - radius;
  };
}
function cylinderField(start, end, radius, rounding = 0) {
  let ax = start[0], ay = start[1], az = start[2], axisX = end[0] - ax, axisY = end[1] - ay, axisZ = end[2] - az, length = Math.hypot(axisX, axisY, axisZ);
  return axisX /= length, axisY /= length, axisZ /= length, (px, py, pz) => {
    px -= ax, py -= ay, pz -= az;
    let along = px * axisX + py * axisY + pz * axisZ;
    px -= axisX * along, py -= axisY * along, pz -= axisZ * along;
    let radial = Math.sqrt(px * px + py * py + pz * pz) - (radius - rounding), x = Math.abs(along - length / 2) - (length / 2 - rounding), outRadial = Math.max(radial, 0), outAxial = Math.max(x, 0);
    return Math.sqrt(outRadial * outRadial + outAxial * outAxial) + Math.min(Math.max(radial, x), 0) - rounding;
  };
}
function polygonField(points) {
  let count = points.length, xs = new Float64Array(count), ys = new Float64Array(count);
  for (let i = 0; i < count; i++) xs[i] = points[i][0], ys[i] = points[i][1];
  return (px, py) => {
    let nearest = 1 / 0, sign = 1;
    for (let i = 0, prev = count - 1; i < count; prev = i, i++) {
      let edgeX = xs[prev] - xs[i], edgeY = ys[prev] - ys[i], relX = px - xs[i], relY = py - ys[i], along = (relX * edgeX + relY * edgeY) / (edgeX * edgeX + edgeY * edgeY);
      along = along < 0 ? 0 : along > 1 ? 1 : along;
      let offX = relX - edgeX * along, x = relY - edgeY * along, distSq = offX * offX + x * x;
      distSq < nearest && (nearest = distSq);
      let aboveStart = py >= ys[i], belowEnd = py < ys[prev], y = edgeX * relY > edgeY * relX;
      (aboveStart && belowEnd && y || !aboveStart && !belowEnd && !y) && (sign = -sign);
    }
    return sign * Math.sqrt(nearest);
  };
}
var roundedIntersect = (distA, distB, rounding) => {
  let outA = Math.max(distA + rounding, 0), outB = Math.max(distB + rounding, 0);
  return Math.sqrt(outA * outA + outB * outB) + Math.min(Math.max(distA + rounding, distB + rounding), 0) - rounding;
};
function profileField(points, width, options = {}) {
  let outline = polygonField(points), halfWidth = width / 2, centerX = options.x || 0, radius = options.r || 0;
  return (px, py, pz) => roundedIntersect(outline(-pz, py), Math.abs(px - centerX) - halfWidth, radius);
}
function sectionField(points, start, end, options = {}) {
  let outline = polygonField(points), middle = (start + end) / 2, halfLength = (end - start) / 2, radius = options.r || 0, offsetY = options.y || 0;
  return (px, py, pz) => roundedIntersect(outline(px, py - offsetY), Math.abs(-pz - middle) - halfLength, radius);
}
function prismField(sides, apothem, centerY, start, end, rounding = 0, phase = Math.PI / 8) {
  let points = [], radius = apothem / Math.cos(Math.PI / sides);
  for (let i = 0; i < sides; i++) {
    let angle = phase + i * 2 * Math.PI / sides;
    points.push([Math.cos(angle) * radius, Math.sin(angle) * radius]);
  }
  return sectionField(points, start, end, { y: centerY, r: rounding });
}
function unionField(...fields) {
  fields = fields.flat().filter(Boolean);
  let count = fields.length;
  return (px, py, pz) => {
    let nearest = 1 / 0;
    for (let i = 0; i < count; i++) {
      let distance = fields[i](px, py, pz);
      distance < nearest && (nearest = distance);
    }
    return nearest;
  };
}
var offsetField = (field, offX, offY, offZ) => (px, py, pz) => field(px - offX, py - offY, pz - offZ);
var DEG = Math.PI / 180, FULL_TURN = Math.PI * 2, shapeQuat = new THREE.Quaternion(), shapeEuler = new THREE.Euler(), shapeDir = new THREE.Vector3(), shapeMatrix = new THREE.Matrix4(), basisRight = new THREE.Vector3(), basisUp = new THREE.Vector3(), basisOut = new THREE.Vector3(), FORWARD_AXIS = new THREE.Vector3(0, 0, -1), softProfileSolid = (outline, depth, options = {}) => makeProfileSolid(outline, depth, { b: 0.5, ...options }), softSectionSolid = (outline, depth, options = {}) => makeSectionSolid(outline, depth, { b: 0.5, ...options }), softPlanSolid = (outline, depth, options = {}) => makePlanSolid(outline, depth, { b: 0.5, ...options }), boxOutline = (width, height, radius = 0, cx = 0, cy = 0) => [[cx - width / 2, cy - height / 2, radius], [cx + width / 2, cy - height / 2, radius], [cx + width / 2, cy + height / 2, radius], [cx - width / 2, cy + height / 2, radius]], regularPolygon = (sides, radius, phase = 0, cx = 0, cy = 0) => Array.from({ length: sides }, (_, index) => [cx + Math.cos(phase + index / sides * FULL_TURN) * radius, cy + Math.sin(phase + index / sides * FULL_TURN) * radius]);
function placeRotated(geometry, position, euler) {
  return euler && (shapeEuler.set(euler[0] * DEG, euler[1] * DEG, euler[2] * DEG, "XYZ"), geometry.applyQuaternion(shapeQuat.setFromEuler(shapeEuler))), position && geometry.translate(position[0], position[1], -position[2]), geometry;
}
var AXIS_DIRECTIONS = { "x+": [1, 0, 0], "x-": [-1, 0, 0], "y+": [0, 1, 0], "y-": [0, -1, 0], "u+": [0, 0, -1], "u-": [0, 0, 1] };
function aimAlong(geometry, direction, position) {
  let axis = typeof direction == "string" ? AXIS_DIRECTIONS[direction] : direction;
  return geometry.applyQuaternion(shapeQuat.setFromUnitVectors(FORWARD_AXIS, shapeDir.set(axis[0], axis[1], axis[2]).normalize())), position && geometry.translate(position[0], position[1], -position[2]), geometry;
}
var FACE_BASES = { L: [[-1, 0, 0], [0, 1, 0]], R: [[1, 0, 0], [0, 1, 0]], T: [[0, 1, 0], [0, 0, -1]], B: [[0, 0, 1], [0, 1, 0]], F: [[0, 0, -1], [0, 1, 0]], D: [[0, -1, 0], [0, 0, -1]] };
function mountOnFace(geometry, position, face, spin = 0) {
  let [faceNormal, faceUp] = typeof face == "string" ? FACE_BASES[face] : face;
  return basisOut.set(faceNormal[0], faceNormal[1], faceNormal[2]).normalize(), basisUp.set(faceUp[0], faceUp[1], faceUp[2]), basisUp.addScaledVector(basisOut, -basisUp.dot(basisOut)).normalize(), basisRight.crossVectors(basisUp, basisOut), spin && geometry.rotateZ(spin * DEG), geometry.applyMatrix4(shapeMatrix.makeBasis(basisRight, basisUp, basisOut)), position && geometry.translate(position[0], position[1], -position[2]), geometry;
}
var ZERO_UV = [0, 0], MeshBuilder = class {
  constructor() {
    this.p = [], this.n = [], this.t = [], this.c = [];
  }
  tri(va, vb, vc, normals, uvs, wear = 1) {
    let abx = vb[0] - va[0], aby = vb[1] - va[1], abz = vb[2] - va[2], acx = vc[0] - va[0], acy = vc[1] - va[1], acz = vc[2] - va[2], nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx, x = Math.hypot(nx, ny, nz);
    if (x < 1e-7) return;
    this.p.push(va[0], va[1], va[2], vb[0], vb[1], vb[2], vc[0], vc[1], vc[2]), normals ? this.n.push(normals[0][0], normals[0][1], normals[0][2], normals[1][0], normals[1][1], normals[1][2], normals[2][0], normals[2][1], normals[2][2]) : (nx /= x, ny /= x, nz /= x, this.n.push(nx, ny, nz, nx, ny, nz, nx, ny, nz));
    let uvA = uvs ? uvs[0] : ZERO_UV, uvB = uvs ? uvs[1] : ZERO_UV, uvC = uvs ? uvs[2] : ZERO_UV;
    this.t.push(uvA[0], uvA[1], uvB[0], uvB[1], uvC[0], uvC[1]), this.c.push(wear, wear, wear, wear, wear, wear, wear, wear, wear);
  }
  quad(va, vb, vc, vd, normals, uvs, wear = 1) {
    this.tri(va, vb, vd, normals && [normals[0], normals[1], normals[3]], uvs && [uvs[0], uvs[1], uvs[3]], wear), this.tri(vb, vc, vd, normals && [normals[1], normals[2], normals[3]], uvs && [uvs[1], uvs[2], uvs[3]], wear);
  }
  quadFacing(va, vb, vc, vd, facing, wear = 1, flip = false) {
    let abx = vb[0] - va[0], aby = vb[1] - va[1], abz = vb[2] - va[2], adx = vd[0] - va[0], ady = vd[1] - va[1], adz = vd[2] - va[2], nx = aby * adz - abz * ady, ny = abz * adx - abx * adz, x = abx * ady - aby * adx;
    nx * (facing[0] - va[0]) + ny * (facing[1] - va[1]) + x * (facing[2] - va[2]) >= 0 !== flip ? this.quad(va, vb, vc, vd, null, null, wear) : this.quad(va, vd, vc, vb, null, null, wear);
  }
  geo() {
    let geometry = new THREE.BufferGeometry();
    return geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(this.p), 3)), geometry.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(this.n), 3)), geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(this.t), 2)), geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(this.c), 3)), geometry;
  }
};
function revolveProfile(profile, options = {}) {
  let flute = options.flute || null, phases = flute ? flute.trap ? [0, 0, 1, 1] : [0, 1] : [0], segments = flute ? flute.n * phases.length : options.seg || 24, count = profile.length, creaseCos = Math.cos((options.crease ?? 32) * DEG), normals = [];
  for (let ring = 0; ring < count - 1; ring++) {
    let x = profile[ring + 1][0] - profile[ring][0], dRadius = profile[ring + 1][1] - profile[ring][1], length = Math.hypot(x, dRadius) || 1;
    normals.push([-dRadius / length, x / length]);
  }
  let maxRadius = 0;
  for (let point of profile) maxRadius = Math.max(maxRadius, point[1]);
  let mesh = new MeshBuilder(), centerX = options.x || 0, centerY = options.y || 0, ringPoint = (ring, x) => {
    let point = profile[ring], radius = Math.max(0, point[1] - (point[3] || 0) * phases[x % phases.length]), angle = x / segments * FULL_TURN;
    return [centerX + radius * Math.cos(angle), centerY + radius * Math.sin(angle), -point[0]];
  }, blendNormals = (normalA, x) => {
    let sumX = normalA[0] + x[0], sumY = normalA[1] + x[1], length = Math.hypot(sumX, sumY) || 1;
    return [sumX / length, sumY / length];
  }, distance = 0;
  for (let ring = 0; ring < count - 1; ring++) {
    let x = profile[ring], endPoint = profile[ring + 1], length = Math.hypot(endPoint[0] - x[0], endPoint[1] - x[1]), fluted = flute && ((x[3] || 0) > 0 || (endPoint[3] || 0) > 0), y = normals[ring], endNormal = normals[ring];
    ring > 0 && normals[ring - 1][0] * normals[ring][0] + normals[ring - 1][1] * normals[ring][1] > creaseCos && (y = blendNormals(normals[ring - 1], normals[ring])), ring < count - 2 && normals[ring + 1][0] * normals[ring][0] + normals[ring + 1][1] * normals[ring][1] > creaseCos && (endNormal = blendNormals(normals[ring + 1], normals[ring]));
    for (let seg = 0; seg < segments; seg++) {
      let cornerA = ringPoint(ring, seg), cornerB = ringPoint(ring + 1, seg), cornerC = ringPoint(ring + 1, seg + 1), cornerD = ringPoint(ring, seg + 1), angle0 = seg / segments * FULL_TURN, angle1 = (seg + 1) / segments * FULL_TURN, uvs = [[angle0 * maxRadius, distance], [angle0 * maxRadius, distance + length], [angle1 * maxRadius, distance + length], [angle1 * maxRadius, distance]], wear = endPoint[2] ? 2 : 1, normals = null;
      if (fluted) flute.wear && phases[seg % phases.length] === 0 && phases[(seg + 1) % phases.length] === 0 && (wear = 2);
      else if (!options.flat) {
        let cos0 = Math.cos(angle0), sin0 = Math.sin(angle0), cos1 = Math.cos(angle1), z = Math.sin(angle1);
        normals = [[y[1] * cos0, y[1] * sin0, -y[0]], [endNormal[1] * cos0, endNormal[1] * sin0, -endNormal[0]], [endNormal[1] * cos1, endNormal[1] * z, -endNormal[0]], [y[1] * cos1, y[1] * z, -y[0]]];
      }
      mesh.quad(cornerA, cornerB, cornerC, cornerD, normals, uvs, wear);
    }
    distance += length;
  }
  return mesh.geo();
}
var revolveReversed = (profile, options) => revolveProfile(profile, options).rotateX(Math.PI);
function makePlateSolid(outline, depth, options = {}) {
  let geometry = extrudeShape(outline, depth, { b: 0.3, ...options });
  return geometry.translate(0, 0, geometry.userData.b), normalizeGeometry(geometry);
}
function makeSlottedTube(spec) {
  let startAngle = spec.a00 ?? -90, step = spec.step || 15, bevel = spec.ch ?? 0.35, centerX = spec.x || 0, centerY = spec.y || 0, ports = spec.ports || [], radiusAt = spec.rFn || (() => spec.r), innerRadius = spec.ri, epsilon = 1e-4, bevelAngle = bevel / spec.r / DEG, sortedStops = (stops, min, max, tolerance) => {
    stops = stops.filter((stop) => stop >= min - tolerance && stop <= max + tolerance).map((stop) => Math.min(max, Math.max(min, stop))).sort((a, b) => a - b);
    let unique = [];
    for (let stop of stops) (!unique.length || stop - unique[unique.length - 1] > tolerance) && unique.push(stop);
    return unique;
  }, angles = [];
  for (let angle = 0; angle <= 360 + epsilon; angle += step) angles.push(startAngle + angle);
  let stations = [spec.u0, spec.u1];
  for (let port of ports) angles.push(port.a0, port.a1, port.a0 - bevelAngle, port.a1 + bevelAngle), stations.push(port.u0, port.u1, port.u0 - bevel, port.u1 + bevel);
  for (let angle of spec.breaks || []) angles.push(angle);
  angles = sortedStops(angles, startAngle, startAngle + 360, 0.05), stations = sortedStops(stations, spec.u0, spec.u1, 0.01);
  let isOpen = (angle, along) => ports.some((port) => angle > port.a0 && angle < port.a1 && along > port.u0 && along < port.u1), isNearPort = (angle, along) => ports.some((port) => angle >= port.a0 - 0.02 && angle <= port.a1 + 0.02 && along >= port.u0 - 2e-3 && along <= port.u1 + 2e-3), x = (angle, along, radius) => [centerX + radius * Math.cos(angle * DEG), centerY + radius * Math.sin(angle * DEG), -along], skinRadius = (angle, along) => radiusAt(angle) - (isNearPort(angle, along) ? bevel : 0), skinNormal = (angle, along) => {
    let radians = (angle + along * 0.05) * DEG, radius = radiusAt(angle + along * 0.05), slope = (radiusAt(angle + along * 0.05 + 0.02) - radiusAt(angle + along * 0.05 - 0.02)) / (0.04 * DEG), nx = slope * Math.sin(radians) + radius * Math.cos(radians), ny = -slope * Math.cos(radians) + radius * Math.sin(radians), length = Math.hypot(nx, ny);
    return [nx / length, ny / length, 0];
  }, outer = new MeshBuilder(), inner = new MeshBuilder(), center = [centerX, centerY];
  for (let i = 0; i < angles.length - 1; i++) {
    let angle0 = angles[i], angle1 = angles[i + 1], midAngle = (angle0 + angle1) / 2, normal0 = skinNormal(angle0, 1), normal1 = skinNormal(angle1, -1), cutNormal0 = [-Math.cos(angle0 * DEG), -Math.sin(angle0 * DEG), 0], cutNormal1 = [-Math.cos(angle1 * DEG), -Math.sin(angle1 * DEG), 0], outerStart = -1, flushOuter = (end) => {
      if (outerStart < 0) return;
      let z = stations[outerStart], k = stations[end];
      outer.quad(x(angle0, z, radiusAt(angle0)), x(angle0, k, radiusAt(angle0)), x(angle1, k, radiusAt(angle1)), x(angle1, z, radiusAt(angle1)), [normal0, normal0, normal1, normal1], [[angle0 * DEG * spec.r, z], [angle0 * DEG * spec.r, k], [angle1 * DEG * spec.r, k], [angle1 * DEG * spec.r, z]], 1), outerStart = -1;
    }, innerStart = -1, flushInner = (end) => {
      if (innerStart < 0) return;
      let z = stations[innerStart], k = stations[end];
      inner.quad(x(angle0, z, innerRadius), x(angle1, z, innerRadius), x(angle1, k, innerRadius), x(angle0, k, innerRadius), [cutNormal0, cutNormal1, cutNormal1, cutNormal0], null, 1), innerStart = -1;
    };
    for (let station = 0; station < stations.length - 1; station++) {
      let z = stations[station], k = stations[station + 1], midU = (z + k) / 2;
      if (isOpen(midAngle, midU)) {
        flushOuter(station), flushInner(station);
        continue;
      }
      if (innerStart < 0 && (innerStart = station), isNearPort(angle0, z) || isNearPort(angle0, k) || isNearPort(angle1, z) || isNearPort(angle1, k)) {
        flushOuter(station);
        let corners = [x(angle0, z, skinRadius(angle0, z)), x(angle0, k, skinRadius(angle0, k)), x(angle1, k, skinRadius(angle1, k)), x(angle1, z, skinRadius(angle1, z))], nearStart = isNearPort(angle0, z), nearEnd = isNearPort(angle1, k);
        nearStart !== nearEnd ? (outer.tri(corners[0], corners[1], corners[3], null, null, 2), outer.tri(corners[1], corners[2], corners[3], null, null, 2)) : (outer.tri(corners[0], corners[1], corners[2], null, null, 2), outer.tri(corners[0], corners[2], corners[3], null, null, 2));
      } else outerStart < 0 && (outerStart = station);
    }
    flushOuter(stations.length - 1), flushInner(stations.length - 1);
    for (let [cap, z, k] of [[spec.capRear, spec.u0, 1], [spec.capFront, spec.u1, -1]]) !cap || isOpen(midAngle, z + k * 0.01) || inner.quadFacing(x(angle0, z, skinRadius(angle0, z)), x(angle1, z, skinRadius(angle1, z)), x(angle1, z, innerRadius), x(angle0, z, innerRadius), [centerX, centerY, -(z - k * 100)], 1);
  }
  for (let port of ports) {
    let inside = x((port.a0 + port.a1) / 2, (port.u0 + port.u1) / 2, (spec.r + innerRadius) / 2);
    for (let i = 0; i < angles.length - 1; i++) {
      let from = angles[i], to = angles[i + 1];
      if (!(from < port.a0 - 0.02 || to > port.a1 + 0.02)) for (let edgeU of [port.u0, port.u1]) edgeU <= spec.u0 + 0.01 || edgeU >= spec.u1 - 0.01 || inner.quadFacing(x(from, edgeU, radiusAt(from) - bevel), x(to, edgeU, radiusAt(to) - bevel), x(to, edgeU, innerRadius), x(from, edgeU, innerRadius), inside, 1);
    }
    let from = Math.max(port.u0, spec.u0), to = Math.min(port.u1, spec.u1);
    for (let angle of [port.a0, port.a1]) inner.quadFacing(x(angle, from, radiusAt(angle) - bevel), x(angle, to, radiusAt(angle) - bevel), x(angle, to, innerRadius), x(angle, from, innerRadius), inside, 1);
  }
  return { outer: outer.geo(), inner: inner.geo() };
}
function makeRingFace(innerRadius, outerRadius, forward, facing = 1, options = {}) {
  if (innerRadius > outerRadius) {
    let swap = innerRadius;
    innerRadius = outerRadius, outerRadius = swap;
  }
  let segments = options.seg || 20, mesh = new MeshBuilder(), centerX = options.x || 0, centerY = options.y || 0, normal = [0, 0, -facing];
  for (let i = 0; i < segments; i++) {
    let angle0 = i / segments * FULL_TURN, angle1 = (i + 1) / segments * FULL_TURN, outer0 = [centerX + outerRadius * Math.cos(angle0), centerY + outerRadius * Math.sin(angle0), -forward], outer1 = [centerX + outerRadius * Math.cos(angle1), centerY + outerRadius * Math.sin(angle1), -forward], inner1 = [centerX + innerRadius * Math.cos(angle1), centerY + innerRadius * Math.sin(angle1), -forward], x = [centerX + innerRadius * Math.cos(angle0), centerY + innerRadius * Math.sin(angle0), -forward];
    facing > 0 ? mesh.quad(outer0, x, inner1, outer1, [normal, normal, normal, normal], null, options.flag || 1) : mesh.quad(outer0, outer1, inner1, x, [normal, normal, normal, normal], null, options.flag || 1);
  }
  return mesh.geo();
}
function makeLoft(rings, options = {}) {
  let ringCount = rings.length, pointCount = rings[0].length, positions = new Float32Array(ringCount * pointCount * 3), indices = [];
  for (let ring = 0; ring < ringCount; ring++) for (let x = 0; x < pointCount; x++) positions.set(rings[ring][x], (ring * pointCount + x) * 3);
  for (let ring = 0; ring < ringCount - 1; ring++) for (let x = 0; x < pointCount; x++) {
    let at = ring * pointCount + x, next = ring * pointCount + (x + 1) % pointCount, c = (ring + 1) * pointCount + (x + 1) % pointCount, y = (ring + 1) * pointCount + x;
    indices.push(at, next, y, next, c, y);
  }
  let geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3)), geometry.setIndex(indices), geometry.computeVertexNormals();
  let normals = geometry.attributes.normal, outward = 0;
  for (let ring = 0; ring < ringCount; ring++) {
    let x = 0, centerY = 0, centerZ = 0;
    for (let point of rings[ring]) x += point[0], centerY += point[1], centerZ += point[2];
    x /= pointCount, centerY /= pointCount, centerZ /= pointCount;
    for (let point = 0; point < pointCount; point++) {
      let y = rings[ring][point], index = ring * pointCount + point;
      outward += (y[0] - x) * normals.getX(index) + (y[1] - centerY) * normals.getY(index) + (y[2] - centerZ) * normals.getZ(index);
    }
  }
  let inward = outward < 0, mesh = new MeshBuilder(), normalAt = (index) => {
    let x = inward ? -1 : 1;
    return [normals.getX(index) * x, normals.getY(index) * x, normals.getZ(index) * x];
  }, lengths = rings.map((ring) => {
    let x = [0];
    for (let i = 0; i < pointCount; i++) {
      let here = ring[i], next = ring[(i + 1) % pointCount];
      x.push(x[i] + Math.hypot(next[0] - here[0], next[1] - here[1], next[2] - here[2]));
    }
    return x;
  }), meanLengths = lengths[0].map((_, x) => lengths.reduce((sum, ringLengths) => sum + ringLengths[x], 0) / ringCount), distance = 0;
  for (let ring = 0; ring < ringCount - 1; ring++) {
    let x = Math.hypot(rings[ring + 1][0][0] - rings[ring][0][0], rings[ring + 1][0][1] - rings[ring][0][1], rings[ring + 1][0][2] - rings[ring][0][2]), wear = options.flag ? options.flag(ring) : 1;
    for (let i = 0; i < pointCount; i++) {
      let next = (i + 1) % pointCount, y = ring * pointCount + i, indexB = ring * pointCount + next, indexC = (ring + 1) * pointCount + next, indexD = (ring + 1) * pointCount + i, pointA = rings[ring][i], pointB = rings[ring][next], pointC = rings[ring + 1][next], pointD = rings[ring + 1][i], uvs = [[meanLengths[i], distance], [meanLengths[i + 1], distance], [meanLengths[i + 1], distance + x], [meanLengths[i], distance + x]];
      inward ? mesh.quad(pointA, pointD, pointC, pointB, [normalAt(y), normalAt(indexD), normalAt(indexC), normalAt(indexB)], [uvs[0], uvs[3], uvs[2], uvs[1]], wear) : mesh.quad(pointA, pointB, pointC, pointD, [normalAt(y), normalAt(indexB), normalAt(indexC), normalAt(indexD)], uvs, wear);
    }
    distance += x;
  }
  for (let [cap, x, neighbor] of [[options.capA, rings[0], rings[1]], [options.capB, rings[ringCount - 1], rings[ringCount - 2]]]) {
    if (!cap) continue;
    let centre = [0, 0, 0], inner = [0, 0, 0];
    for (let y = 0; y < pointCount; y++) for (let axis = 0; axis < 3; axis++) centre[axis] += x[y][axis] / pointCount, inner[axis] += neighbor[y][axis] / pointCount;
    for (let y = 0; y < pointCount; y++) {
      let here = x[y], next = x[(y + 1) % pointCount], ax = here[0] - centre[0], ay = here[1] - centre[1], az = here[2] - centre[2], bx = next[0] - centre[0], by = next[1] - centre[1], bz = next[2] - centre[2], nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
      nx * (centre[0] - inner[0]) + ny * (centre[1] - inner[1]) + nz * (centre[2] - inner[2]) >= 0 ? mesh.tri(centre, here, next) : mesh.tri(centre, next, here);
    }
  }
  return mesh.geo();
}
function makeCable(points, radius, options = {}) {
  let curve = new THREE.CatmullRomCurve3(points.map((point) => new THREE.Vector3(point[0], point[1], -point[2])), false, "centripetal"), geometry = new THREE.TubeGeometry(curve, options.seg || points.length * 4, radius, options.radial || 6, false);
  return normalizeGeometry(geometry);
}
function tagRoundSurface(geometry, around, weight = 1, options = {}) {
  let positions = geometry.attributes.position, normals = geometry.attributes.normal, count = positions.count, coords = new Float32Array(count * 3), centerX = options.x || 0, centerY = options.y || 0;
  for (let i = 0; i < count; i += 3) {
    let sideFacing = true, angles = [0, 0, 0];
    for (let axis = 0; axis < 3; axis++) Math.abs(normals.getZ(i + axis)) > (options.cone ?? 0.6) && (sideFacing = false), angles[axis] = Math.atan2(positions.getY(i + axis) - centerY, positions.getX(i + axis) - centerX);
    if (!sideFacing) continue;
    let maxAngle = Math.max(angles[0], angles[1], angles[2]);
    for (let axis = 0; axis < 3; axis++) {
      maxAngle - angles[axis] > Math.PI && (angles[axis] += FULL_TURN);
      let radius = Math.hypot(positions.getX(i + axis) - centerX, positions.getY(i + axis) - centerY), x = FULL_TURN * (options.r || radius) / around;
      coords[(i + axis) * 3] = angles[axis] / FULL_TURN * around, coords[(i + axis) * 3 + 1] = -positions.getZ(i + axis) / x, coords[(i + axis) * 3 + 2] = weight;
    }
  }
  return geometry.setAttribute("aK", new THREE.BufferAttribute(coords, 3)), geometry;
}
function tagFlatSurface(geometry, scale, weight = 4, options = {}) {
  let positions = geometry.attributes.position, normals = geometry.attributes.normal, count = positions.count, coords = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) normals.getZ(i) < (options.minZ ?? 0.5) || (coords[i * 3] = positions.getX(i) / scale, coords[i * 3 + 1] = positions.getY(i) / scale, coords[i * 3 + 2] = weight);
  return geometry.setAttribute("aK", new THREE.BufferAttribute(coords, 3)), geometry;
}
function tintVertices(geometry, tintAt) {
  let positions = geometry.attributes.position, colors = geometry.attributes.color;
  for (let i = 0; i < positions.count; i++) {
    let tint = tintAt(positions.getX(i), positions.getY(i), positions.getZ(i));
    tint && colors.setXYZ(i, colors.getX(i) * tint[0], colors.getY(i) * tint[1], colors.getZ(i) * tint[2]);
  }
  return geometry;
}
var color = (hex) => new THREE.Color(hex), FINISHES = { steel: { c: color(2829359), m: 0.88, r: 0.4, wear: 2 }, oxide: { c: color(1513498), m: 0.85, r: 0.44, wear: 2.6 }, bright: { c: color(9409174), m: 1, r: 0.27, wear: 1.25 }, alu: { c: color(2434602), m: 0.62, r: 0.44, wear: 2.6 }, aluLt: { c: color(3421755), m: 0.62, r: 0.42, wear: 2.2 }, black: { c: color(263172), m: 1, r: 1, wear: 1 }, matte: { c: color(657931), m: 0.75, r: 0.8, wear: 1.5 }, rubber: { c: color(855310), m: 0.5, r: 0.84, wear: 1.15 }, poly: { c: color(1447447), m: 0, r: 0.6, wear: 1.3 }, brass: { c: color(12159548), m: 1, r: 0.28, wear: 1.15 }, ti: { c: color(9078144), m: 0.95, r: 0.34, wear: 1.2 }, soot: { c: color(789517), m: 0.35, r: 0.88, wear: 1.6 }, glass: { c: color(263946), m: 0, r: 0.05, wear: 1 }, amber: { c: color(2757126), m: 0, r: 0.06, wear: 1 }, redGlass: { c: color(3802371), m: 0, r: 0.08, wear: 1 }, white: { c: color(14211282), m: 0, r: 0.6, wear: 1 }, redPaint: { c: color(11871772), m: 0, r: 0.5, wear: 1 } }, glowFinish = (hex, glow) => ({ c: color(hex), m: 0, r: 0.4, wear: 1, e: glow }), hardwareMaterial = null;
function getHardwareMaterial() {
  if (hardwareMaterial) return hardwareMaterial;
  let materials = getWeaponMaterials(), material = new THREE.MeshStandardMaterial({ color: 16777215, metalness: 1, roughness: 1, vertexColors: true, normalMap: materials.steel.normalMap, roughnessMap: materials.steel.roughnessMap, normalScale: new THREE.Vector2(0.2, 0.2) });
  return material.onBeforeCompile = (shader) => {
  }, material.customProgramCacheKey = () => "gh-att-hard-1", material.name = "att:hardware", material.userData = { base: new THREE.Color(2829359), wear: 1 }, webgpuPort('weapon-finish')?.(material, 'att-hard'), hardwareMaterial = material;
}
var LABEL_GREY = "#b9bdc2", LABEL_WHITE = "#e6e3da", LABEL_RED = "#c9412f", LABEL_YELLOW = "#e2b320", labelMaterial = null;
function getLabelMaterial() {
  if (labelMaterial) return labelMaterial;
  let width = 2048, height = 1024, canvas = newCanvas(width, height), ctx = canvas.getContext("2d"), cells = {};
  ctx.textBaseline = "middle", ctx.fillStyle = LABEL_GREY, ctx.strokeStyle = LABEL_GREY;
  let labelFont = (size, weight = 600) => `${weight} ${size}px Bahnschrift, "Segoe UI", Arial, sans-serif`, cursorX = 0, cursorY = 0, rowHeight = 0, addLabel = (name, cellWidth, cellHeight, paint) => {
    if (cursorX + cellWidth > width && (cursorX = 0, cursorY += rowHeight + 4, rowHeight = 0), cursorY + cellHeight > height) throw new Error("attachments: label atlas is full at " + name);
    ctx.save(), ctx.translate(cursorX, cursorY), ctx.beginPath(), ctx.rect(0, 0, cellWidth, cellHeight), ctx.clip(), ctx.fillStyle = LABEL_GREY, ctx.strokeStyle = LABEL_GREY, ctx.lineWidth = 3, paint(cellWidth, cellHeight), ctx.restore(), cells[name] = [cursorX / width, 1 - (cursorY + cellHeight) / height, (cursorX + cellWidth) / width, 1 - cursorY / height, cellWidth / cellHeight], cursorX += cellWidth + 4, rowHeight = Math.max(rowHeight, cellHeight);
  }, writeText = (text, size, px, py, weight, fill) => {
    ctx.font = labelFont(size, weight), fill && (ctx.fillStyle = fill), ctx.fillText(text, px, py);
  }, drawArrow = (fromX, fromY, toX, toY, headSize = 7) => {
    let angle = Math.atan2(toY - fromY, toX - fromX);
    ctx.beginPath(), ctx.moveTo(fromX, fromY), ctx.lineTo(toX - Math.cos(angle) * headSize, toY - Math.sin(angle) * headSize), ctx.stroke(), ctx.beginPath(), ctx.moveTo(toX, toY), ctx.lineTo(toX - Math.cos(angle - 0.5) * headSize * 2, toY - Math.sin(angle - 0.5) * headSize * 2), ctx.lineTo(toX - Math.cos(angle + 0.5) * headSize * 2, toY - Math.sin(angle + 0.5) * headSize * 2), ctx.closePath(), ctx.fill();
  }, drawDial = (cx, cy, radius, count, majorEvery, tickLength, lineWidth = 3) => {
    for (let tick = 0; tick < count; tick++) {
      let angle = tick / count * FULL_TURN - Math.PI / 2, length = tick % majorEvery === 0 ? tickLength * 1.8 : tickLength;
      ctx.lineWidth = tick % majorEvery === 0 ? lineWidth * 1.4 : lineWidth, ctx.beginPath(), ctx.moveTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius), ctx.lineTo(cx + Math.cos(angle) * (radius - length), cy + Math.sin(angle) * (radius - length)), ctx.stroke();
    }
  }, drawArcText = (chars, cx, cy, radius, size, startAngle, step, weight = 700) => {
    ctx.font = labelFont(size, weight), ctx.textAlign = "center";
    for (let i = 0; i < chars.length; i++) {
      let angle = startAngle + i * step;
      ctx.save(), ctx.translate(cx + Math.sin(angle) * radius, cy - Math.cos(angle) * radius), ctx.rotate(angle), ctx.fillText(chars[i], 0, 0), ctx.restore();
    }
    ctx.textAlign = "left";
  };
  addLabel("kite", 300, 112, () => {
    writeText("KITE", 84, 6, 46, 700), writeText("RDS-2 \xB7 2 MOA", 26, 9, 94), ctx.lineWidth = 4, ctx.beginPath(), ctx.moveTo(214, 70), ctx.lineTo(250, 14), ctx.lineTo(286, 70), ctx.lineTo(250, 52), ctx.closePath(), ctx.stroke();
  }), addLabel("kiteSN", 300, 40, () => {
    writeText("SN KR2-118406   GH-ARMS", 24, 4, 22);
  }), addLabel("halo", 372, 112, () => {
    writeText("HALO", 84, 6, 46, 700), ctx.lineWidth = 5, ctx.beginPath(), ctx.arc(316, 44, 30, 0, FULL_TURN), ctx.stroke(), ctx.beginPath(), ctx.arc(316, 44, 5, 0, FULL_TURN), ctx.fill();
    for (let x = 0; x < 4; x++) {
      let angle = x * Math.PI / 2;
      ctx.beginPath(), ctx.moveTo(316 + Math.cos(angle) * 30, 44 + Math.sin(angle) * 30), ctx.lineTo(316 + Math.cos(angle) * 42, 44 + Math.sin(angle) * 42), ctx.stroke();
    }
    writeText("HOLOGRAPHIC WEAPON SIGHT", 22, 9, 96);
  }), addLabel("haloSN", 330, 64, () => {
    writeText("MODEL H1   SN 3310476", 24, 4, 18), writeText("GH-ARMS  \xB7  1\xD7 \xB7 68 MOA RING", 20, 4, 48);
  }), addLabel("vantage", 430, 104, () => {
    writeText("VANTAGE", 70, 6, 40, 700), writeText("2.5\xD732 PRISM  \xB7  FOV 12.4\xB0", 26, 9, 86);
  }), addLabel("vantSN", 300, 40, () => {
    writeText("SN VP25-01937", 26, 4, 22);
  }), addLabel("micro", 300, 76, () => {
    writeText("KITE\xB7MICRO", 46, 4, 26, 700), writeText("3.25 MOA   SN KM-55218", 20, 6, 60);
  }), addLabel("up", 120, 72, () => {
    writeText("UP", 40, 6, 38, 700), ctx.lineWidth = 5, ctx.beginPath(), ctx.arc(86, 40, 20, Math.PI * 0.9, Math.PI * 1.9), ctx.stroke(), drawArrow(100, 26, 106, 40, 6);
  }), addLabel("rt", 120, 72, () => {
    writeText("R", 40, 10, 38, 700), ctx.lineWidth = 5, ctx.beginPath(), ctx.arc(76, 40, 20, Math.PI * 0.9, Math.PI * 1.9), ctx.stroke(), drawArrow(90, 26, 96, 40, 6);
  }), addLabel("plus", 64, 64, () => {
    ctx.fillStyle = LABEL_WHITE, ctx.fillRect(12, 27, 40, 10), ctx.fillRect(27, 12, 10, 40);
  }), addLabel("minus", 64, 64, () => {
    ctx.fillStyle = LABEL_WHITE, ctx.fillRect(12, 27, 40, 10);
  }), addLabel("nv", 64, 64, () => {
    writeText("NV", 34, 8, 34, 700, LABEL_WHITE);
  }), addLabel("tri", 64, 64, () => {
    ctx.fillStyle = LABEL_WHITE, ctx.beginPath(), ctx.moveTo(32, 10), ctx.lineTo(56, 52), ctx.lineTo(8, 52), ctx.closePath(), ctx.fill();
  }), addLabel("ticks", 256, 256, () => {
    drawDial(128, 128, 124, 36, 3, 14), drawArcText("0369", 128, 128, 84, 34, 0, Math.PI / 2);
  }), addLabel("dial", 256, 256, () => {
    drawDial(128, 128, 124, 16, 2, 12, 4), drawArcText("0123456N", 128, 128, 88, 34, 0, FULL_TURN / 8);
  }), addLabel("modes", 256, 256, () => {
    ctx.fillStyle = LABEL_WHITE, ctx.strokeStyle = LABEL_WHITE, drawDial(128, 128, 122, 8, 2, 12, 5), ctx.font = labelFont(30, 700), ctx.textAlign = "center";
    let x = ["OFF", "VIS", "IR", "DUAL"];
    for (let i = 0; i < 4; i++) {
      let angle = -Math.PI * 0.42 + i * Math.PI * 0.28;
      ctx.save(), ctx.translate(128 + Math.sin(angle) * 84, 128 - Math.cos(angle) * 84), ctx.rotate(angle), ctx.fillText(x[i], 0, 0), ctx.restore();
    }
    ctx.textAlign = "left";
  }), addLabel("batt", 210, 44, () => {
    writeText("CR2032  3V  +", 28, 4, 24);
  }), addLabel("batt123", 210, 44, () => {
    writeText("CR123A  3V", 28, 4, 24);
  }), addLabel("focus", 200, 44, () => {
    writeText("\u2212   0   +", 34, 22, 23, 700, LABEL_WHITE);
  }), addLabel("lock", 200, 44, () => {
    ctx.fillStyle = LABEL_WHITE, ctx.strokeStyle = LABEL_WHITE, writeText("LOCK", 30, 70, 24, 700, LABEL_WHITE), drawArrow(60, 22, 8, 22, 8);
  }), addLabel("warnY", 320, 160, (width, height) => {
    ctx.fillStyle = LABEL_YELLOW, ctx.fillRect(0, 0, width, height), ctx.fillStyle = "#0c0c0c", ctx.strokeStyle = "#0c0c0c", ctx.fillRect(6, 6, width - 12, 34), writeText("DANGER", 30, 104, 24, 700, LABEL_YELLOW), ctx.fillStyle = "#0c0c0c", ctx.lineWidth = 3;
    for (let i = 0; i < 12; i++) {
      let angle = i / 12 * FULL_TURN;
      ctx.beginPath(), ctx.moveTo(50 + Math.cos(angle) * 10, 98 + Math.sin(angle) * 10), ctx.lineTo(50 + Math.cos(angle) * (i % 2 ? 26 : 36), 98 + Math.sin(angle) * (i % 2 ? 26 : 36)), ctx.stroke();
    }
    ctx.beginPath(), ctx.arc(50, 98, 7, 0, FULL_TURN), ctx.fill(), writeText("LASER RADIATION", 24, 100, 62, 700), writeText("AVOID DIRECT EYE", 21, 100, 90, 600), writeText("EXPOSURE", 21, 100, 114, 600), writeText("635 nm / 850 nm  <5 mW  CLASS 3R", 15, 100, 142, 600);
  }), addLabel("class", 236, 60, (width, height) => {
    ctx.fillStyle = LABEL_YELLOW, ctx.fillRect(0, 0, width, height), ctx.fillStyle = "#0c0c0c", writeText("CLASS 2 LASER PRODUCT", 19, 8, 20, 700), writeText("DO NOT STARE INTO BEAM", 17, 8, 43, 600);
  }), addLabel("mono", 560, 92, () => {
    writeText("MONOLITH", 78, 6, 44, 700), ctx.lineWidth = 4, ctx.strokeRect(404, 12, 96, 58), writeText("QD", 40, 424, 42, 700);
  }), addLabel("cal556", 300, 44, () => {
    writeText("CAL 5.56 NATO", 32, 4, 24);
  }), addLabel("cal9", 300, 44, () => {
    writeText("CAL 9\xD719 MM", 32, 4, 24);
  }), addLabel("cal12", 300, 44, () => {
    writeText("12 GAUGE", 32, 4, 24);
  }), addLabel("suppSN", 420, 44, () => {
    writeText("SN MS-04417   GH-ARMS", 30, 4, 24);
  }), addLabel("suppWarn", 520, 36, () => {
    writeText("ENSURE MOUNT IS LOCKED BEFORE FIRING", 22, 4, 19);
  }), addLabel("choke", 620, 52, () => {
    writeText("FULL  \xB7  .690  \xB7  12 GA  \xB7  STEEL OK", 36, 4, 28, 700);
  }), addLabel("comp", 170, 40, () => {
    writeText("PC-556", 30, 4, 22, 700);
  }), addLabel("brake", 170, 40, () => {
    writeText("SB-3M", 30, 4, 22, 700);
  }), addLabel("vfg", 250, 90, () => {
    ctx.lineWidth = 5, ctx.strokeRect(6, 8, 74, 70), writeText("GH", 46, 14, 45, 700), writeText("VFG-2", 48, 96, 44, 700);
  }), addLabel("afg", 250, 90, () => {
    ctx.lineWidth = 5, ctx.strokeRect(6, 8, 74, 70), writeText("GH", 46, 14, 45, 700), writeText("AFG-K", 48, 96, 44, 700);
  }), addLabel("tl1", 300, 84, () => {
    writeText("TL-1", 60, 4, 32, 700, LABEL_WHITE), writeText("TAC LASER  \xB7  VIS / IR", 22, 6, 68, 600, LABEL_WHITE);
  }), addLabel("fire", 110, 40, () => {
    writeText("FIRE", 32, 6, 22, 700, LABEL_WHITE);
  }), addLabel("el", 110, 44, () => {
    ctx.fillStyle = LABEL_WHITE, ctx.strokeStyle = LABEL_WHITE, writeText("EL", 30, 4, 24, 700, LABEL_WHITE), drawArrow(62, 34, 62, 8, 6), drawArrow(88, 8, 88, 36, 6);
  }), addLabel("wd", 110, 44, () => {
    ctx.fillStyle = LABEL_WHITE, ctx.strokeStyle = LABEL_WHITE, writeText("WD", 28, 4, 24, 700, LABEL_WHITE), drawArrow(64, 14, 104, 14, 6), drawArrow(104, 32, 64, 32, 6);
  }), addLabel("remote", 150, 36, () => {
    writeText("REMOTE", 26, 4, 20, 700, LABEL_WHITE);
  }), addLabel("redDot", 40, 40, () => {
    ctx.fillStyle = LABEL_RED, ctx.beginPath(), ctx.arc(20, 20, 15, 0, FULL_TURN), ctx.fill();
  }), addLabel("whiteDot", 40, 40, () => {
    ctx.fillStyle = LABEL_WHITE, ctx.beginPath(), ctx.arc(20, 20, 15, 0, FULL_TURN), ctx.fill();
  }), addLabel("line", 40, 40, () => {
    ctx.fillStyle = LABEL_WHITE, ctx.fillRect(0, 0, 40, 40);
  }), addLabel("redLine", 40, 40, () => {
    ctx.fillStyle = LABEL_RED, ctx.fillRect(0, 0, 40, 40);
  }), addLabel("whiteLine", 40, 40, () => {
    ctx.fillStyle = "#d9d4c6", ctx.fillRect(0, 0, 40, 40);
  }), addLabel("yelLine", 40, 40, () => {
    ctx.fillStyle = LABEL_YELLOW, ctx.fillRect(0, 0, 40, 40);
  });
  let texture = makeCanvasTexture(canvas);
  texture.anisotropy = 8, texture.colorSpace = THREE.SRGBColorSpace;
  let material = new THREE.MeshStandardMaterial({ map: texture, color: 16777215, transparent: true, roughness: 0.55, metalness: 0.15, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  return material.name = "att:marks", material.userData = { base: new THREE.Color(6974576), wear: 1, cells: cells }, labelMaterial = material;
}
function makeLabel(name, width, height) {
  let cell = getLabelMaterial().userData.cells[name];
  if (!cell) throw new Error("attachments: unknown label " + name);
  height || (height = width / cell[4]);
  let geometry = new THREE.PlaneGeometry(width, height), uvs = geometry.attributes.uv;
  for (let i = 0; i < uvs.count; i++) uvs.setXY(i, cell[0] + uvs.getX(i) * (cell[2] - cell[0]), cell[1] + uvs.getY(i) * (cell[3] - cell[1]));
  return geometry.translate(0, 0, 0.05), normalizeGeometry(geometry);
}
function makeWrappedLabel(name, radius, width, options = {}) {
  let cell = getLabelMaterial().userData.cells[name];
  if (!cell) throw new Error("attachments: unknown label " + name);
  let height = options.h || width / cell[4], angle = (options.phi ?? 180) * DEG, start = options.u || 0, centerX = options.x || 0, centerY = options.y || 0, skinRadius = radius + 0.05, mesh = new MeshBuilder(), alongAxis = options.along !== false, arcLength = alongAxis ? height : width, segments = Math.max(2, Math.ceil(arcLength / radius / (9 * DEG))), flip = Math.cos(angle) < -1e-6 || Math.abs(Math.cos(angle)) <= 1e-6 && options.flip ? 1 : -1;
  for (let x = 0; x < segments; x++) {
    let from = x / segments, to = (x + 1) / segments, corners = [];
    for (let [across, along] of alongAxis ? [[0, from], [1, from], [1, to], [0, to]] : [[from, 0], [to, 0], [to, 1], [from, 1]]) {
      let theta, forward;
      alongAxis ? (theta = angle - flip * (along - 0.5) * height / radius, forward = -start + flip * (across - 0.5) * width) : (theta = angle - (across - 0.5) * width / radius, forward = -(start + (along - 0.5) * height)), corners.push({ p: [centerX + skinRadius * Math.cos(theta), centerY + skinRadius * Math.sin(theta), forward], n: [Math.cos(theta), Math.sin(theta), 0], t: [cell[0] + across * (cell[2] - cell[0]), cell[1] + along * (cell[3] - cell[1])] });
    }
    for (let [pointA, pointB, pointC] of [[corners[0], corners[1], corners[2]], [corners[0], corners[2], corners[3]]]) {
      let abx = pointB.p[0] - pointA.p[0], aby = pointB.p[1] - pointA.p[1], abz = pointB.p[2] - pointA.p[2], acx = pointC.p[0] - pointA.p[0], acy = pointC.p[1] - pointA.p[1], acz = pointC.p[2] - pointA.p[2];
      (aby * acz - abz * acy) * pointA.n[0] + (abz * acx - abx * acz) * pointA.n[1] > 0 ? mesh.tri(pointA.p, pointB.p, pointC.p, [pointA.n, pointB.n, pointC.n], [pointA.t, pointB.t, pointC.t]) : mesh.tri(pointA.p, pointC.p, pointB.p, [pointA.n, pointC.n, pointB.n], [pointA.t, pointC.t, pointB.t]);
    }
  }
  return mesh.geo();
}
function paintVertices(geometry, red, green, blue, wearBoost) {
  let colors = geometry.attributes.color.array;
  for (let i = 0; i < colors.length; i += 3) {
    let boost = colors[i] > 1.5 ? wearBoost : 1;
    colors[i] = red * boost, colors[i + 1] = green * boost, colors[i + 2] = blue * boost;
  }
}
function createAttachmentParts(bodyMaterial) {
  let parts = { body: [], hard: [], mark: [], lens: [] }, wear = bodyMaterial && bodyMaterial.userData.wear || 1, builder = { body(...geometries) {
    for (let geometry of geometries.flat()) geometry && (paintVertices(geometry, 1, 1, 1, wear), parts.body.push(geometry));
    return builder;
  }, hard(look, ...geometries) {
    let finish = typeof look == "string" ? FINISHES[look] : look;
    if (!finish) throw new Error("attachments: unknown look " + look);
    for (let geometry of geometries.flat()) {
      if (!geometry) continue;
      paintVertices(geometry, finish.c.r, finish.c.g, finish.c.b, finish.wear || 1);
      let count = geometry.attributes.position.count, coords = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) coords[i * 3] = finish.m, coords[i * 3 + 1] = finish.r, coords[i * 3 + 2] = finish.e || 0;
      geometry.setAttribute("aMR", new THREE.BufferAttribute(coords, 3)), geometry.attributes.aK || geometry.setAttribute("aK", new THREE.BufferAttribute(new Float32Array(count * 3), 3)), parts.hard.push(geometry);
    }
    return builder;
  }, mark(...geometries) {
    for (let geometry of geometries.flat()) geometry && parts.mark.push(geometry);
    return builder;
  }, lens(...geometries) {
    for (let geometry of geometries.flat()) geometry && parts.lens.push(geometry);
    return builder;
  }, screw(position, face, options = {}) {
    let radius = options.r || 1.9, headHeight = options.h ?? 0.8, chamfer = Math.min(0.35, headHeight * 0.45, radius * 0.3), segments = options.seg || 10, drive = options.drive || "torx";
    builder.hard(options.look || "oxide", mountOnFace(revolveReversed([[0, radius], [headHeight - chamfer, radius], [headHeight, radius - chamfer, 1], [headHeight, 0]], { seg: segments }), position, face));
    let recess = null;
    if (drive === "hex") recess = regularPolygon(6, radius * 0.56, options.roll ? options.roll * DEG : 0.3);
    else if (drive === "torx") recess = Array.from({ length: 12 }, (_, index) => {
      let angle = index / 12 * FULL_TURN + 0.2, reach = index % 2 ? radius * 0.34 : radius * 0.62;
      return [Math.cos(angle) * reach, Math.sin(angle) * reach];
    });
    else if (drive === "slot") {
      let angle = (options.roll || 0) * DEG, cos = Math.cos(angle), sin = Math.sin(angle), halfLength = radius * 0.86, halfWidth = Math.max(0.22, radius * 0.16);
      recess = [[-halfLength, -halfWidth], [halfLength, -halfWidth], [halfLength, halfWidth], [-halfLength, halfWidth]].map(([px, py]) => [px * cos - py * sin, px * sin + py * cos]);
    }
    if (recess) {
      let shape = new THREE.Shape();
      shape.moveTo(recess[0][0], recess[0][1]);
      for (let i = 1; i < recess.length; i++) shape.lineTo(recess[i][0], recess[i][1]);
      shape.closePath();
      let geometry = new THREE.ShapeGeometry(shape);
      geometry.translate(0, 0, headHeight + 0.02), builder.hard("black", mountOnFace(normalizeGeometry(geometry), position, face));
    }
    return builder;
  }, stripe(position, face, length = 4.2, spin = 30, label = "redLine") {
    let decal = makeLabel(label, length, 0.55);
    return decal.translate(length * 0.32, 0, 0), builder.mark(mountOnFace(decal, position, face, spin)), builder;
  }, finish() {
    let result = { tris: 0, parts: {} };
    for (let name in parts) {
      if (!parts[name].length) {
        result[name] = null;
        continue;
      }
      let attributes = name === "body" ? ["position", "normal", "uv", "color"] : name === "hard" ? ["position", "normal", "uv", "color", "aMR", "aK"] : name === "mark" ? ["position", "normal", "uv"] : ["position", "normal", "aGlass"], geometries = parts[name].map((geometry) => {
        geometry.index && (geometry = geometry.toNonIndexed());
        for (let attribute of Object.keys(geometry.attributes)) attributes.includes(attribute) || geometry.deleteAttribute(attribute);
        for (let attribute of attributes) if (!geometry.attributes[attribute]) throw new Error(`attachments: ${name} part without ${attribute}`);
        return geometry.morphAttributes = {}, geometry.clearGroups(), geometry;
      }), merged = geometries.length > 1 ? Vn(geometries, false) : geometries[0];
      if (merged.scale(1e-3, 1e-3, 1e-3), merged.attributes.uv) {
        let uvs = merged.attributes.uv.array;
        for (let i = 0; i < uvs.length; i++) uvs[i] *= name === "mark" ? 1 : 1e-3;
      }
      merged.computeBoundingBox(), merged.computeBoundingSphere(), result[name] = merged, result.parts[name] = merged.attributes.position.count / 3, result.tris += result.parts[name];
    }
    return result;
  } };
  return builder;
}
function makeRailStrip(start, end, height, direction = 1, width = 20.6) {
  let outline = [[start, height + direction * 7.5], [start, height + direction * 3.3]];
  for (let at = start + 2.4; at + 5.2 < end - 1.2; at += 10) outline.push([at, height + direction * 3.3], [at, height], [at + 5.2, height], [at + 5.2, height + direction * 3.3]);
  return outline.push([end, height + direction * 3.3], [end, height + direction * 7.5]), softProfileSolid(outline, width, { b: 0.45 });
}
function addTopMount(parts, length, options = {}) {
  let halfWidth = options.hw || 14.3, top = options.top ?? 9, start = options.u0 ?? -length / 2;
  parts.body(softSectionSolid([[-10.4, 0], [-10.4, -5.4], [-12.4, -5.4, 0.5], [-16, -2.4, 0.8], [-16, 5.2, 0.8], [-halfWidth, 7.4, 0.5], [-halfWidth, top], [halfWidth, top], [halfWidth, 3.2], [10.4, 3.2], [10.4, 0]], length, { u: start, b: 0.5 }));
  let leverLength = length - (options.inset ?? 6);
  parts.body(softSectionSolid([[10.45, 2.9], [16.2, 2.9, 0.8], [16.2, -2.4, 0.8], [12.6, -5.4, 0.5], [10.45, -5.4]], leverLength, { u: start + (length - leverLength) / 2, b: 0.5 }));
}
function addHungMount(parts, length, railY, options = {}) {
  let halfWidth = options.hw || 14.3, deckY = railY - (options.depth ?? 9), start = options.u0 ?? -length / 2, mirrorY = (height) => railY - height, addPart = (geometry) => options.look ? parts.hard(options.look, geometry) : parts.body(geometry);
  addPart(softSectionSolid([[-10.4, mirrorY(0)], [-10.4, mirrorY(-5.4)], [-12.4, mirrorY(-5.4), 0.5], [-16, mirrorY(-2.4), 0.8], [-16, mirrorY(5.2), 0.8], [-halfWidth, mirrorY(7.4), 0.5], [-halfWidth, deckY], [halfWidth, deckY], [halfWidth, mirrorY(3.2)], [10.4, mirrorY(3.2)], [10.4, mirrorY(0)]], length, { u: start, b: 0.5 }));
  let leverLength = length - (options.inset ?? 6);
  addPart(softSectionSolid([[10.45, mirrorY(2.9)], [16.2, mirrorY(2.9), 0.8], [16.2, mirrorY(-2.4), 0.8], [12.6, mirrorY(-5.4), 0.5], [10.45, mirrorY(-5.4)]], leverLength, { u: start + (length - leverLength) / 2, b: 0.5 }));
}
function makeHexNut(acrossFlats, thickness, options = {}) {
  let radius = acrossFlats / 2 / Math.cos(Math.PI / 6), chamfer = Math.min(0.6, thickness * 0.3);
  return revolveProfile([[0, radius], [thickness - chamfer, radius], [thickness, radius - chamfer * 1.2, 1], [thickness, options.bore ?? 0]], { seg: 6, flat: true }).rotateX(Math.PI);
}
function roundedRectPoints(width, height, radius, segments = 5) {
  let points = [], halfWidth = width / 2, halfHeight = height / 2;
  radius = Math.min(radius, halfWidth, halfHeight);
  for (let [cornerX, cornerY, phase] of [[halfWidth - radius, halfHeight - radius, 0], [-halfWidth + radius, halfHeight - radius, 0.25], [-halfWidth + radius, -halfHeight + radius, 0.5], [halfWidth - radius, -halfHeight + radius, 0.75]]) for (let step = 0; step <= segments; step++) {
    let angle = (phase + step / segments * 0.25) * FULL_TURN;
    points.push([cornerX + Math.cos(angle) * radius, cornerY + Math.sin(angle) * radius]);
  }
  return points;
}
var circlePoints = (radius, segments = 28) => Array.from({ length: segments }, (_, i) => [Math.cos(i / segments * FULL_TURN) * radius, Math.sin(i / segments * FULL_TURN) * radius]);
function makeGlassGeometry(points, kind) {
  let positions = new Float32Array(points.length * 3), lookup = /* @__PURE__ */ new Map(), normalSums = [], indexOf = (point) => {
    let key = Math.round(point[0] * 1e4) + "," + Math.round(point[1] * 1e4) + "," + Math.round(point[2] * 1e4), index = lookup.get(key);
    return index === void 0 && (index = normalSums.length, lookup.set(key, index), normalSums.push([0, 0, 0])), index;
  }, indices = points.map(indexOf);
  for (let i = 0; i < points.length; i += 3) {
    let pointA = points[i], pointB = points[i + 1], pointC = points[i + 2], faceNormal = [(pointB[1] - pointA[1]) * (pointC[2] - pointA[2]) - (pointB[2] - pointA[2]) * (pointC[1] - pointA[1]), (pointB[2] - pointA[2]) * (pointC[0] - pointA[0]) - (pointB[0] - pointA[0]) * (pointC[2] - pointA[2]), (pointB[0] - pointA[0]) * (pointC[1] - pointA[1]) - (pointB[1] - pointA[1]) * (pointC[0] - pointA[0])];
    for (let corner = 0; corner < 3; corner++) {
      let x = normalSums[indices[i + corner]];
      x[0] += faceNormal[0], x[1] += faceNormal[1], x[2] += faceNormal[2];
    }
  }
  let normals = new Float32Array(points.length * 3), kinds = new Float32Array(points.length).fill(kind);
  points.forEach((point, index) => {
    positions.set(point, index * 3);
    let sum = normalSums[indices[index]], length = Math.hypot(sum[0], sum[1], sum[2]) || 1;
    normals.set([sum[0] / length, sum[1] / length, sum[2] / length], index * 3);
  });
  let geometry = new THREE.BufferGeometry();
  return geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3)), geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3)), geometry.setAttribute("aGlass", new THREE.BufferAttribute(kinds, 1)), geometry;
}
function makeLensSurface(shape, options = {}) {
  let rim = shape.r ? circlePoints(shape.r, shape.n || 28) : roundedRectPoints(shape.w, shape.h, shape.rc || 0, 5), centerX = options.x || 0, centerY = options.y || 0, winding = options.back ? 1 : -1, forward = -(options.u || 0), bulge = options.bulge || 0, rings = [0.5, 1], triangles = [], ringPoint = (index, scale) => {
    let point = rim[(index + rim.length) % rim.length];
    return [centerX + point[0] * scale, centerY + point[1] * scale, forward + winding * bulge * (1 - scale * scale)];
  }, addTriangle = (cornerA, cornerB, cornerC) => {
    options.back ? triangles.push(cornerA, cornerB, cornerC) : triangles.push(cornerA, cornerC, cornerB);
  }, apex = [centerX, centerY, forward + winding * bulge];
  for (let i = 0; i < rim.length; i++) {
    addTriangle(apex, ringPoint(i, rings[0]), ringPoint(i + 1, rings[0]));
    for (let ring = 0; ring < rings.length - 1; ring++) {
      let innerHere = ringPoint(i, rings[ring]), innerNext = ringPoint(i + 1, rings[ring]), outerNext = ringPoint(i + 1, rings[ring + 1]), outerHere = ringPoint(i, rings[ring + 1]);
      addTriangle(innerHere, outerHere, outerNext), addTriangle(innerHere, outerNext, innerNext);
    }
  }
  return makeGlassGeometry(triangles, options.kind ?? 0);
}
function makeLensRim(shape, thickness, options = {}) {
  let outer = shape.r ? circlePoints(shape.r, shape.n || 28) : roundedRectPoints(shape.w, shape.h, shape.rc || 0, 5), inner = shape.r ? circlePoints(shape.r - thickness, shape.n || 28) : roundedRectPoints(shape.w - 2 * thickness, shape.h - 2 * thickness, Math.max(0.2, (shape.rc || 0) - thickness), 5), centerX = options.x || 0, centerY = options.y || 0, points = [];
  for (let i = 0; i < outer.length; i++) {
    let next = (i + 1) % outer.length, outerA = [centerX + outer[i][0], centerY + outer[i][1], -options.u0], outerB = [centerX + outer[next][0], centerY + outer[next][1], -options.u0], innerB = [centerX + inner[next][0], centerY + inner[next][1], -options.u1], innerA = [centerX + inner[i][0], centerY + inner[i][1], -options.u1];
    options.back ? points.push(outerA, outerB, innerB, outerA, innerB, innerA) : points.push(outerA, innerB, outerB, outerA, innerA, innerB);
  }
  return makeGlassGeometry(points, 2);
}
var RETICLE_STYLES = { reflex: { ret: 0, color: [6.5, 0.32, 0.2], tint: [0.03, 0.07, 0.08, 0.045], coat: [1.05, 0.36, 0.13, 0.46], dims: [21e-4, 0, 0, 0] }, microdot: { ret: 0, color: [6.5, 0.32, 0.2], tint: [0.03, 0.07, 0.08, 0.04], coat: [1.05, 0.36, 0.13, 0.46], dims: [24e-4, 0, 0, 0] }, holo: { ret: 1, color: [6, 0.36, 0.22], tint: [0.03, 0.06, 0.045, 0.04], coat: [0.36, 0.62, 0.5, 0.34], dims: [0.015, 85e-5, 36e-4, 12e-4] }, prism: { ret: 2, color: [5, 0.42, 0.16], tint: [0.05, 0.05, 0.07, 0.03], coat: [0.5, 0.4, 0.8, 1], dims: [1, 0, 0, 0] } }, lensMaterials = /* @__PURE__ */ new Map();
function getLensMaterial(kind, options = {}) {
  let portal = kind === "prism" && options.portal !== false, key = kind + (kind === "prism" && !portal ? ":solid" : ""), material = lensMaterials.get(key);
  if (material) return material;
  let style = RETICLE_STYLES[kind];
  return material = new THREE.ShaderMaterial({ defines: kind === "prism" && !portal ? { RET: style.ret, NO_PORTAL: 1 } : { RET: style.ret }, uniforms: { uColor: { value: new THREE.Vector3(...style.color) }, uBright: { value: 1 }, uTint: { value: new THREE.Vector4(...style.tint) }, uCoat: { value: new THREE.Vector4(...style.coat) }, uRet: { value: new THREE.Vector4(...style.dims) }, uScope: { value: new THREE.Vector4(options.relief || 0.05, options.pupil || 75e-4, options.field || 0.24, 1) }, uCenter: { value: new THREE.Vector3(...options.center || [0, 0, 0]) }, uObjR: { value: options.objective && options.objective.r || 0.014 } }, ...portal ? { transparent: false, depthWrite: true, side: THREE.FrontSide, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor } : { transparent: true, depthWrite: false, side: THREE.DoubleSide, premultipliedAlpha: true } }), material.name = "att:lens:" + key, material.userData = { base: new THREE.Color(3149834), wear: 1, keep: "lens", portal: portal }, webgpuPort('weapon-lens')?.(material), lensMaterials.set(key, material), material;
}
function addEmitterPlate(parts, position, face, width, height = 0.9, spin = 0, look = "black") {
  let geometry = new THREE.PlaneGeometry(width, height);
  geometry.translate(0, 0, 0.03), parts.hard(look, mountOnFace(normalizeGeometry(geometry), position, face, spin));
}
var sideLetter = (sign) => sign > 0 ? "R" : "L";
function buildReflexSight() {
  let materials = getWeaponMaterials(), parts = createAttachmentParts(materials.aluLt), eyeHeight = 34.5;
  addTopMount(parts, 58);
  for (let at of [-20, 20]) parts.screw([16.2, 0.2, at], "R", { r: 2.6, h: 1.7, drive: "torx", seg: 12 }), parts.stripe([17.92, 0.2, at], "R", 3, at > 0 ? 40 : 155), parts.screw([-16, 0.6, at], "L", { r: 2, h: 0.45, drive: "none", seg: 8 });
  parts.body(softProfileSolid([[-29, 9], [29, 9], [29, 12.5, 1], [26.5, 14.5, 1], [-6, 14.5, 1.2], [-9.5, 19.5, 1.5], [-25, 19.5, 2], [-29, 15.5, 1.5]], 28.6, { b: 1.1 }));
  for (let side of [-1, 1]) parts.body(softProfileSolid([[-27.8, 10.2, 1], [-8.2, 10.2, 1], [-8.2, 13.4, 1], [-10.8, 18, 1.2], [-24.4, 18, 1.6], [-27.8, 14.8, 1.2]], 1.3, { x: side * 14.9, b: 0.45 }));
  for (let i = 0; i < 5; i++) parts.body(softProfileSolid(rectOutline(-3.6 + i * 2.6, 14.2, -2.3 + i * 2.6, 15.15), 20, { b: 0.3 }));
  for (let [at, label] of [[-22.6, "plus"], [-14.6, "minus"]]) parts.hard("rubber", mountOnFace(makePlateSolid(boxOutline(6.4, 4.8, 1.4), 1, { b: 0.4 }), [-15.55, 14.1, at], "L")), parts.mark(mountOnFace(makeLabel(label, 2.9), [-16.56, 14.1, at], "L"));
  for (let [at, roll] of [[-22.2, 20], [-13.8, 75]]) parts.screw([15.55, 14.1, at], "R", { r: 2.1, h: 0.45, drive: "slot", look: "steel", roll: roll }), parts.mark(mountOnFace(makeLabel("ticks", 7.4), [15.55, 14.1, at], "R"));
  {
    let position = [0, 19.5, -17.2];
    parts.hard("rubber", mountOnFace(revolveReversed([[0, 6.25], [0.35, 6.25]], { seg: 20 }), position, "T")), parts.hard("alu", mountOnFace(revolveReversed([[0.35, 5.7, 0, 0.32], [1.5, 5.7, 0, 0.32], [1.9, 5.25, 1]], { flute: { n: 20, wear: true } }), position, "T")), parts.hard("alu", mountOnFace(makePlateSolid(regularPolygon(18, 5.27), 0.75, { b: 0.15, holes: [boxOutline(7.8, 1.3, 0.3)] }).translate(0, 0, 1.15), position, "T", 18)), addEmitterPlate(parts, [0, 19.5 + 1.2, -17.2], "T", 7.8, 1.3, 18), parts.mark(mountOnFace(makeLabel("batt", 7.2), [-10.2, 19.5, -12.3], "T", 0));
  }
  parts.mark(mountOnFace(makeLabel("kite", 10.5), [0, 17.5, -27], [[0, 0.7071, 0.7071], [0, 0.7071, -0.7071]])), parts.mark(mountOnFace(makeLabel("kiteSN", 15), [0, 12, -29], "B"));
  {
    let position = [0, 17, -7.75], face = [[0, 0.573, -0.819], [0, 0.819, 0.573]];
    parts.hard("matte", mountOnFace(makePlateSolid(boxOutline(9.6, 3.9, 0.9), 0.3, { b: 0.12 }), position, face)), parts.hard("amber", mountOnFace(makePlateSolid(boxOutline(8, 2.6, 0.6), 0.25, { b: 0.1 }).translate(0, 0, 0.2), position, face)), parts.hard(glowFinish(16722450, 7), mountOnFace(makePlateSolid(regularPolygon(8, 0.5), 0.1, { b: 0 }).translate(0, 0, 0.46), position, face));
  }
  parts.body(softSectionSolid([[-20.5, 9, 1.2], [20.5, 9, 1.2], [20.5, 21, 1.5], [-20.5, 21, 1.5]], 18, { u: 9, b: 0.8 })), parts.body(softSectionSolid([[-20.5, 18], [20.5, 18], [20.5, 51.5, 7.5], [-20.5, 51.5, 7.5]], 9, { u: 13, b: 0.8, cs: 8, soft: 0.5, holes: [[[-17.5, 22, 4.5], [17.5, 22, 4.5], [17.5, 47, 4.5], [-17.5, 47, 4.5]]] })), parts.hard("rubber", softSectionSolid(boxOutline(37, 27, 5.5, 0, eyeHeight), 0.4, { u: 12.6, b: 0, holes: [boxOutline(35, 25, 4.5, 0, eyeHeight)] }));
  for (let side of [-1, 1]) {
    parts.hard("steel", softProfileSolid([[8.5, 10, 1], [26.6, 10, 1], [27.4, 42], [10, 42], [7.5, 24, 3]], 1.1, { x: side * 21.75, b: 0.35, holes: [[[11.8, 18, 2], [24.2, 18, 2], [24.6, 38, 2], [12.4, 38, 2]]] }));
    for (let at of [11.4, 24.6]) parts.hard("steel", mountOnFace(revolveReversed([[0, 2.5], [0.72, 2.5]], { seg: 8 }), [side * 20.5, 14, at], sideLetter(side))), parts.screw([side * 22.3, 14, at], sideLetter(side), { r: 1.8, h: 0.7, seg: 8 });
  }
  parts.hard("steel", softSectionSolid([[-22.3, 41], [-22.3, 48.4], [-16.2, 54.9], [16.2, 54.9], [22.3, 48.4], [22.3, 41], [21.2, 41], [21.2, 47.95], [15.75, 53.8], [-15.75, 53.8], [-21.2, 47.95], [-21.2, 41]], 17.4, { u: 10, b: 0.35 }));
  let frontPane = { w: 35.8, h: 25.8, rc: 4.9 }, rearPane = { w: 33.6, h: 23.6, rc: 3.8 };
  return parts.lens(makeLensSurface(rearPane, { y: eyeHeight, u: 18.5, back: false, bulge: 0.45, kind: 1 }), makeLensRim(frontPane, 1.1, { y: eyeHeight, u0: 18, u1: 18.5, back: false })), parts.lens(makeLensRim(frontPane, 1.1, { y: eyeHeight, u0: 17, u1: 16.5, back: true }), makeLensSurface(rearPane, { y: eyeHeight, u: 16.5, back: true, bulge: -0.3, kind: 0 })), { ...parts.finish(), bodyMat: materials.aluLt, paint: "metal", lensMat: getLensMaterial("reflex"), eye: [0, eyeHeight, -107], height: eyeHeight, zoom: 1, relief: 123.5, window: [33.6, 23.6], bolts: [-20, 20] };
}
function buildHoloSight() {
  let materials = getWeaponMaterials(), parts = createAttachmentParts(materials.aluLt), eyeHeight = 38;
  addTopMount(parts, 84, { top: 10 }), parts.hard("steel", aimAlong(revolveProfile([[0, 0], [0, 3.3], [0.5, 3.8, 1], [6.9, 3.8], [7.4, 3.3, 1], [7.4, 0]], { seg: 14 }), "y+", [-18.4, -3.9, -28])), parts.hard("steel", softPlanSolid([[-16.3, -30, 1], [-16.3, 20, 1], [-18.6, 23.5, 1.5], [-22.8, 22, 1.2], [-22.4, 14.5, 2.5], [-19.6, 8, 4], [-19.6, -30, 1]], 6.4, { y: -3.4, b: 0.7 }));
  for (let i = 0; i < 4; i++) parts.hard("steel", softSectionSolid(rectOutline(-23.3, -2.6, -22.5, 2.2), 0.8, { u: 15.2 + i * 1.7, b: 0.2 }));
  parts.screw([-18.4, 3.5, -28], "T", { r: 1.9, h: 0.4, drive: "slot", look: "bright", roll: 35 }), parts.mark(mountOnFace(makeLabel("lock", 9.5), [-19.65, -0.2, -8], "L")), parts.hard("steel", mountOnFace(makeHexNut(7.4, 3), [16.2, 0.2, -28], "R", 10)), parts.screw([19.2, 0.2, -28], "R", { r: 1.9, h: 0.5, drive: "slot", look: "bright", roll: 50 }), parts.screw([16.2, 0.2, 20], "R", { r: 2.6, h: 1.7, drive: "torx", seg: 12 }), parts.body(softProfileSolid([[-43, 10], [34.5, 10], [34.5, 24], [-18, 24, 2.5], [-43, 18, 2]], 34, { b: 0.8 })), parts.body(softSectionSolid([[-17, 10], [17, 10], [20.2, 13, 0.5], [20.2, 24.6, 1], [-20.2, 24.6, 1], [-20.2, 13, 0.5]], 31, { u: -16.5, b: 0.7 })), parts.body(aimAlong(revolveProfile([[-18.5, 0], [-18.5, 9.7], [-17.4, 10.8, 1], [18.5, 10.8]], { seg: 24 }), "x+", [0, 19.3, 34.5]));
  {
    let position = [18.8, 19.3, 34.5];
    parts.hard("rubber", aimAlong(revolveProfile([[-0.3, 10.3], [0.05, 10.3]], { seg: 24 }), "x+", position)), parts.hard("alu", aimAlong(revolveProfile([[0, 10.5], [0.7, 10.5], [0.9, 11.5, 1, 0.5], [5, 11.5, 0, 0.5], [5.9, 10.6, 1, 0], [5.9, 0]], { flute: { n: 24, wear: true } }), "x+", position)), addEmitterPlate(parts, [18.8 + 5.92, 19.3, 34.5], "R", 14, 1.7, 20), parts.hard("rubber", makeCable([[23.6, 30, 34.5], [26.5, 32.5, 31], [26, 31, 24.5], [21, 26.5, 19.5], [17.4, 22.5, 18.2]], 0.5, { seg: 14, radial: 5 })), parts.screw([17, 22.3, 18], "R", { r: 1.5, h: 0.6, drive: "hex" }), parts.mark(mountOnFace(makeLabel("batt123", 10), [-18.55, 19.3, 34.5], "L"));
  }
  for (let at of [-11, 11]) parts.screw([at, 24, 19.6], "T", { r: 1.6, h: 0.5, drive: "hex" });
  parts.body(softSectionSolid(boxOutline(37, 28.5, 3.5, 0, 38.25), 26, { u: -14, b: 0.8, cs: 6, soft: 0.5, holes: [boxOutline(31.8, 24, 2.2, 0, eyeHeight)] })), parts.hard("matte", softSectionSolid(boxOutline(31.8, 24, 2.2, 0, eyeHeight), 25.2, { u: -13.6, b: 0, holes: [boxOutline(31, 23.2, 1.9, 0, eyeHeight)] }));
  for (let side of [-1, 1]) {
    parts.body(softProfileSolid([[-16.5, 11.5, 1.2], [14.5, 11.5, 1.2], [14.5, 22, 1], [13.5, 50], [-15.5, 50], [-16.5, 22, 1]], 2.2, { x: side * 21.3, b: 0.6, holes: [[[-10.5, 29, 2.5], [8.5, 29, 2.5], [8.5, 46, 2.5], [-10.5, 46, 2.5]]] }));
    for (let at of [-12.5, 10.5]) parts.screw([side * 22.4, 17, at], sideLetter(side), { r: 2.1, h: 0.8 });
  }
  parts.body(softSectionSolid([[20.2, 49.5], [22.4, 49.5], [22.4, 51.6, 0.6], [17.6, 56.8, 0.6], [-17.6, 56.8, 0.6], [-22.4, 51.6, 0.6], [-22.4, 49.5], [-20.2, 49.5], [-20.2, 50.8], [-16.7, 54.6], [16.7, 54.6], [20.2, 50.8]], 29, { u: -15.5, b: 0.5 }));
  for (let at of [-12.2, -4.1, 4.1, 12.2]) parts.body(softSectionSolid([[at - 1.1, 56.5], [at + 1.1, 56.5], [at + 0.8, 57.8], [at - 0.8, 57.8]], 24, { u: -13, b: 0.3 }));
  parts.mark(mountOnFace(makeLabel("halo", 19), [-22.45, 23.2, -1], "L"), mountOnFace(makeLabel("haloSN", 17), [22.45, 23.4, -1], "R")), parts.body(softProfileSolid([[-40.8, 11.6, 1.4], [-17.6, 11.6, 1.4], [-17.6, 22.2, 1.4], [-40.8, 17.4, 1.4]], 1, { x: -17.5, b: 0.4 }));
  for (let [at, roll] of [[-35.4, 0], [-27, 180]]) parts.hard("rubber", mountOnFace(makePlateSolid(boxOutline(7, 4.6, 1.4), 1, { b: 0.4 }), [-18, 14.5, at], "L")), parts.mark(mountOnFace(makeLabel("tri", 2.6), [-19.01, 14.5, at], "L", roll));
  parts.hard("rubber", mountOnFace(revolveReversed([[0, 2.3], [0.7, 2.3], [1, 1.9, 1], [1, 0]], { seg: 12 }), [-18, 16.4, -20.6], "L")), parts.mark(mountOnFace(makeLabel("nv", 2.3), [-19.01, 16.4, -20.6], "L"));
  for (let [at, height, roll] of [[-35.5, 14.4, 25], [-25, 15.4, 70]]) parts.screw([17, height, at], "R", { r: 2.7, h: 0.7, drive: "slot", look: "steel", seg: 12, roll: roll }), parts.mark(mountOnFace(makeLabel("ticks", 8.6), [17, height, at], "R"));
  parts.mark(mountOnFace(makeLabel("up", 4.4), [17.05, 20.6, -22.5], "R")), parts.mark(mountOnFace(makeLabel("class", 14.5), [0, 13.9, -43], "B"));
  let frontPane = { w: 31, h: 23.2, rc: 1.9 }, rearPane = { w: 29.2, h: 21.4, rc: 1.2 };
  return parts.lens(makeLensSurface(rearPane, { y: eyeHeight, u: 9.3, back: false, kind: 1 }), makeLensRim(frontPane, 0.9, { y: eyeHeight, u0: 8.5, u1: 9.3, back: false })), parts.lens(makeLensRim(frontPane, 0.9, { y: eyeHeight, u0: -10.5, u1: -11.3, back: true }), makeLensSurface(rearPane, { y: eyeHeight, u: -11.3, back: true, kind: 0 })), { ...parts.finish(), bodyMat: materials.aluLt, paint: "metal", lensMat: getLensMaterial("holo"), eye: [0, eyeHeight, -121], height: eyeHeight, zoom: 1, relief: 109.7, window: [29.2, 21.4], bolts: [-28, 20] };
}
function buildPrismSight(portal = true) {
  let materials = getWeaponMaterials(), parts = createAttachmentParts(materials.aluLt), eyeHeight = 40, onAxis = { y: eyeHeight }, relief = 50, eyeRadius = 13.5;
  addTopMount(parts, 70, { top: 9 });
  for (let at of [-20, 20]) parts.hard("steel", mountOnFace(revolveReversed([[0, 5.4], [0.6, 5.4], [0.6, 0]], { seg: 14 }), [16.2, 0, at], "R")), parts.hard("steel", mountOnFace(makeHexNut(8.6, 3.6).translate(0, 0, 0.6), [16.2, 0, at], "R", 15 + at)), addEmitterPlate(parts, [16.2 + 4.22, 0, at], "R", 8.2, 1.3, 15 + at), parts.stripe([16.2 + 4.24, 0, at], "R", 5.2, 105 + at, "whiteLine"), parts.screw([-16, 0.6, at], "L", { r: 2.3, h: 0.5, drive: "none" });
  parts.body(softProfileSolid([[-33, 9], [33, 9], [29, 20.6, 2], [-29, 20.6, 2]], 22, { b: 0.8, holes: [rectOutline(-18, 12.2, 18, 16.8, 2.2)] })), parts.body(softSectionSolid([[-13, 20], [13, 20], [20, 27, 1], [20, 53, 1], [13, 60, 1], [-13, 60, 1], [-20, 53, 1], [-20, 27, 1]], 44, { u: -26, b: 1 }));
  for (let side of [-1, 1]) for (let edge of [-1, 1]) parts.screw([side * 15.2, eyeHeight + edge * 15.2, -26], "B", { r: 1.5, h: 0.5, drive: "hex" }), parts.screw([side * 15.2, eyeHeight + edge * 15.2, 18], "F", { r: 1.5, h: 0.5, drive: "hex" });
  parts.body(revolveProfile([[-36.4, 16.6], [-36, 17.6, 1], [-29.5, 17.6], [-28.5, 18.9, 1], [-26, 18.9]], { seg: 28, ...onAxis })), parts.hard("alu", revolveProfile([[-47.1, 17.6], [-46.7, 18.6, 1], [-46.2, 19.5, 0, 1], [-37.6, 19.5, 0, 1], [-37.1, 18.6, 0, 0], [-36.7, 17.6, 1]], { flute: { n: 14, trap: true, wear: true }, ...onAxis })), parts.hard("rubber", revolveProfile([[-53.4, 15.6], [-54.4, 16.5], [-54.6, 18.4], [-53.8, 19.5], [-48.4, 19.7], [-47.5, 18.9], [-47.2, 17.7]], { seg: 40, crease: 50, ...onAxis })), parts.hard("matte", revolveProfile([[-46, eyeRadius], [-46.6, eyeRadius + 0.9], [-49.5, 14.6], [-49.5, 15.1], [-53.4, 15.6]], { seg: 40, ...onAxis })), parts.mark(mountOnFace(makeLabel("whiteDot", 1.3), [0, eyeHeight + 17.62, -33], "T"), makeWrappedLabel("focus", 17.65, 9, { phi: 128, u: -32.6, y: eyeHeight })), parts.body(revolveProfile([[18, 17.4], [23, 17.4], [30.5, 19.7], [50.6, 19.7], [51, 20.1, 1], [53.2, 20.1], [54, 19.3, 1], [54, 17.7]], { seg: 28, ...onAxis })), parts.hard("matte", tagRoundSurface(revolveProfile([[54, 17.7], [50.2, 17.7], [50.2, 16.7], [47.4, 16.7], [47.4, 15.7], [44.6, 15.7], [44.6, 14.7], [44, 14.7]], { seg: 28, ...onAxis }), 150, 3, onAxis)), parts.mark(makeWrappedLabel("vantage", 19.72, 19, { phi: 150, u: 40.4, y: eyeHeight }), mountOnFace(makeLabel("vantSN", 13), [-11.05, 18.7, 0], "L"));
  for (let [position, direction, face, tickPosition, label] of [[[0, 60, -2], "y+", "T", [0, 60, 12.5], "up"], [[20, eyeHeight, -2], "x+", "R", [20, eyeHeight, 12.5], "rt"]]) {
    parts.body(aimAlong(revolveProfile([[0, 9.8], [2, 9.8], [2.6, 9.2, 1], [2.6, 8]], { seg: 20 }), direction, position)), parts.hard("alu", aimAlong(revolveProfile([[2.7, 8.3], [3.2, 8.3], [3.5, 9, 1, 0.75], [9.6, 9, 0, 0.75], [10.4, 8, 1, 0], [10.4, 0]], { flute: { n: 16, wear: true } }), direction, position));
    let dialAt = direction === "y+" ? [0, 70.4, -2] : [30.4, eyeHeight, -2];
    parts.mark(mountOnFace(makeLabel("ticks", 13), dialAt, face), mountOnFace(makeLabel(label, 5), direction === "y+" ? [0, 60, 13] : [20, eyeHeight, 13], face)), addEmitterPlate(parts, direction === "y+" ? [0, 70.42, -2] : [30.42, eyeHeight, -2], face, 5.4, 0.9, 0);
  }
  {
    let position = [-20, eyeHeight, -2];
    parts.body(aimAlong(revolveProfile([[0, 11.2], [1.4, 11.2], [1.9, 10.6, 1], [1.9, 9]], { seg: 22 }), "x-", position)), parts.hard("alu", aimAlong(revolveProfile([[2, 10], [2.4, 10], [2.7, 10.9, 1, 0.6], [7.8, 10.9, 0, 0.6], [8.6, 10, 1, 0], [8.6, 6.2], [9.2, 5.8, 1], [9.2, 0]], { flute: { n: 20, wear: true } }), "x-", position)), parts.mark(mountOnFace(makeLabel("dial", 19.4), [-28.6, eyeHeight, -2], "L")), addEmitterPlate(parts, [-29.22, eyeHeight, -2], "L", 8, 1.1, 30);
  }
  parts.lens(makeLensSurface({ r: eyeRadius, n: 40 }, { y: eyeHeight, u: -46, back: true, kind: 0, bulge: 0.5 })), parts.lens(makeLensSurface({ r: 14.7 }, { y: eyeHeight, u: 44, back: false, kind: 3, bulge: 1.4 }));
  let lensMaterial = getLensMaterial("prism", { portal: portal, center: [0, eyeHeight / 1e3, 0.046], relief: (relief + 10) / 1e3, pupil: 0.0115, field: 0.93 * eyeRadius / relief, objective: { r: 0.0147 } });
  return { ...parts.finish(), bodyMat: materials.aluLt, paint: "metal", lensMat: lensMaterial, eye: [0, eyeHeight, -46 - relief], height: eyeHeight, zoom: 2.5, relief: relief, window: [eyeRadius * 2, eyeRadius * 2], bolts: [-20, 20], portal: portal };
}
function buildMicroDot() {
  let materials = getWeaponMaterials(), parts = createAttachmentParts(materials.aluLt), eyeHeight = 17.3;
  parts.hard("steel", softProfileSolid([[-23.5, 0], [23.5, 0], [23.5, 1.5, 0.5], [22.9, 2.2], [-22.9, 2.2], [-23.5, 1.5, 0.5]], 27.2, { b: 0.4 })), parts.body(softProfileSolid([[-23, 2.2], [23, 2.2], [23, 5, 0.8], [21, 7.5, 0.8], [-6, 7.5, 0.8], [-9, 10.6, 1], [-20, 10.6, 1.5], [-23, 8, 1]], 26, { b: 0.6 })), parts.body(softSectionSolid([[-14, 4.6, 1], [14, 4.6, 1], [14, 24.5, 2.5], [9, 28, 2], [-9, 28, 2], [-14, 24.5, 2.5]], 10.5, { u: 9, b: 0.6, cs: 6, soft: 0.5, holes: [boxOutline(22.4, 15, 2.6, 0, eyeHeight)] }));
  for (let side of [-1, 1]) parts.body(softProfileSolid([[9.2, 7.5], [9.2, 21.5, 1.5], [-3.5, 7.5, 1]], 2.6, { x: side * 12.7, b: 0.6 })), parts.screw([side * 7.4, 7.5, 2.6], "T", { r: 2.3, h: 0.5, drive: "torx", seg: 12 }), parts.hard("rubber", mountOnFace(makePlateSolid(boxOutline(6, 3.4, 1.2), 0.8, { b: 0.3, bs: 2 }), [side * 13, 6.3, -15], sideLetter(side))), parts.mark(mountOnFace(makeLabel(side < 0 ? "plus" : "minus", 2.1), [side * 13.81, 6.3, -15], sideLetter(side)));
  parts.screw([0, 10.6, -14.5], "T", { r: 2.1, h: 0.35, drive: "slot", look: "steel", seg: 12, roll: 60 }), parts.mark(mountOnFace(makeLabel("ticks", 7.6), [0, 10.6, -14.5], "T")), parts.screw([13, 5, 3], "R", { r: 1.5, h: 0.4, drive: "slot", look: "steel", roll: 15 }), parts.mark(mountOnFace(makeLabel("micro", 9.6), [-14.05, 8.4, 14.25], "L"));
  for (let at of [-7, 7]) parts.body(softSectionSolid(rectOutline(at - 2.2, 3.4, at + 2.2, 9.2), 0.9, { u: -23.5, b: 0.3 }));
  {
    let position = [0, 9.05, -7.5], face = [[0, 0.696, -0.719], [0, 0.719, 0.696]];
    parts.hard("amber", mountOnFace(makePlateSolid(boxOutline(7, 2.2, 0.5), 0.25, { b: 0.1 }), position, face)), parts.hard(glowFinish(16722450, 7), mountOnFace(makePlateSolid(regularPolygon(8, 0.4), 0.1, { b: 0 }).translate(0, 0, 0.27), position, face));
  }
  return parts.lens(makeLensSurface({ w: 20.6, h: 13.2, rc: 1.8 }, { y: eyeHeight, u: 15.6, back: false, bulge: 0.3, kind: 1 }), makeLensRim({ w: 22.9, h: 15.5, rc: 2.9 }, 1.15, { y: eyeHeight, u0: 15, u1: 15.6, back: false })), parts.lens(makeLensRim({ w: 22.9, h: 15.5, rc: 2.9 }, 1.15, { y: eyeHeight, u0: 13.8, u1: 13.2, back: true }), makeLensSurface({ w: 20.6, h: 13.2, rc: 1.8 }, { y: eyeHeight, u: 13.2, back: true, bulge: -0.2, kind: 0 })), { ...parts.finish(), bodyMat: materials.aluLt, paint: "metal", lensMat: getLensMaterial("microdot"), eye: [0, eyeHeight, -265], height: eyeHeight, zoom: 1, relief: 278, window: [20.6, 13.2], bolts: [] };
}
var CALIBERS = { rifle: { bore: 3.3, rear: 10.6, lab: "cal556", supp: [19.5, 168], comp: 56, brake: 60, choke: 40 }, pistol: { bore: 5, rear: 9.6, lab: "cal9", supp: [17.5, 150], comp: 46, brake: 52, choke: 36 }, shotgun: { bore: 9.4, rear: 13, lab: "cal12", supp: [23.5, 190], comp: 62, brake: 68, choke: 43 } }, addCrownRing = (parts, caliber) => parts.hard("bright", revolveProfile([[0, caliber.rear - 1.3], [0.35, caliber.rear - 0.5, 1], [1.7, caliber.rear - 0.5], [2.05, caliber.rear - 1.3, 1]], { seg: 20 })), addBoreDisc = (parts, bore, forward) => parts.hard("black", makeRingFace(0.01, bore, forward, 1, { seg: 12 }));
function addPortSlot(parts, position, face, width, height, spin = 0) {
  let geometry = new THREE.PlaneGeometry(width, height);
  geometry.translate(0, 0, 0.03), parts.hard("black", mountOnFace(normalizeGeometry(geometry), position, face, spin));
}
function buildSuppressor(kind) {
  let caliber = CALIBERS[kind], materials = getWeaponMaterials(), parts = createAttachmentParts(materials.steel), [radius, length] = caliber.supp, rearRadius = caliber.rear;
  addCrownRing(parts, caliber), parts.hard("steel", softSectionSolid(regularPolygon(8, (rearRadius + 2.4) / Math.cos(Math.PI / 8), Math.PI / 8), 8.8, { u: 2.2, b: 0.6 })), parts.hard("steel", revolveProfile([[11.2, rearRadius + 2.6], [11.6, rearRadius + 4.4, 1], [12, rearRadius + 5.4, 0, 1.2], [18.4, rearRadius + 5.4, 0, 1.2], [18.9, rearRadius + 4.4, 0, 0], [19.4, rearRadius + 3, 1]], { flute: { n: 11, trap: true, wear: true } }));
  let collarEnd = 42, tubeEnd = length - 46, flatRadius = radius * 0.925, flatAngle = Math.acos(0.925) / DEG;
  parts.body(revolveProfile([[19.2, rearRadius + 3.2], [20.4, rearRadius + 4.4], [28.6, radius - 0.8], [30, radius, 1], [34, radius], [34.4, radius - 0.7, 1], [35.4, radius - 0.7], [35.8, radius, 1], [38, radius], [38.4, radius - 0.7, 1], [39.4, radius - 0.7], [39.8, radius, 1], [collarEnd, radius]], { seg: 24 }));
  let outline = [];
  for (let side = 0; side < 6; side++) {
    let middle = 90 + side * 60;
    for (let angle of [middle - flatAngle, middle + flatAngle, middle + 30]) outline.push([Math.cos(angle * DEG) * radius, Math.sin(angle * DEG) * radius]);
  }
  parts.body(softSectionSolid(outline, tubeEnd - collarEnd, { u: collarEnd, b: 0.5 })), parts.body(makeRingFace(flatRadius - 1.5, radius, collarEnd, 1, { seg: 24 }), makeRingFace(flatRadius - 1.5, radius, tubeEnd, -1, { seg: 24 }));
  let tube = revolveProfile([[tubeEnd, radius], [tubeEnd + 6, radius], [tubeEnd + 6.4, radius - 0.6, 1], [tubeEnd + 7.6, radius - 0.6], [tubeEnd + 8, radius, 1], [tubeEnd + 13, radius], [tubeEnd + 13.4, radius - 0.6, 1], [tubeEnd + 14.6, radius - 0.6], [tubeEnd + 15, radius, 1], [tubeEnd + 20, radius], [tubeEnd + 20.4, radius - 0.6, 1], [tubeEnd + 21.6, radius - 0.6], [tubeEnd + 22, radius, 1], [length - 13.6, radius], [length - 13, radius - 0.5, 1], [length - 13, radius - 1.6]], { seg: 24 });
  parts.body(tube);
  let heatTint = (heat) => heat <= 0 ? null : heat < 0.4 ? [1 + 0.05 * (heat / 0.4), 1 - 0.2 * (heat / 0.4), 1 - 0.5 * (heat / 0.4)] : heat < 0.75 ? [1.05 - 0.35 * ((heat - 0.4) / 0.35), 0.8 - 0.1 * ((heat - 0.4) / 0.35), 0.5 + 0.5 * ((heat - 0.4) / 0.35)] : [0.7 - 0.2 * ((heat - 0.75) / 0.25), 0.7 + 0.1 * ((heat - 0.75) / 0.25), 1 + 0.5 * ((heat - 0.75) / 0.25)];
  tintVertices(tube, (px, py, pz) => heatTint((-pz - (length - 44)) / 30));
  let endCap = revolveProfile([[length - 12.7, radius - 0.5], [length - 1.2, radius - 0.5], [length, radius - 1.7, 1], [length, radius - 5.2], [length - 0.5, radius - 5.8, 1], [length - 2.4, radius - 5.8], [length - 2.4, caliber.bore + 5.2], [length - 0.6, caliber.bore + 4.4, 1], [length - 0.6, caliber.bore + 1.1], [length - 1.7, caliber.bore, 1], [length - 17, caliber.bore]], { seg: 36 });
  parts.hard("ti", endCap), tintVertices(endCap, (px, py, pz) => {
    let radial = Math.hypot(px, py), depth = (radial - caliber.bore) / (radius - caliber.bore), along = -pz;
    return along < length - 3 ? [0.86 - 0.3 * Math.max(0, (along - (length - 12)) / 9), 0.72, 0.62 + 0.5 * Math.max(0, (along - (length - 12)) / 9)] : depth < 0.3 ? [0.32, 0.42, 0.95] : depth < 0.55 ? [0.62, 0.36, 0.78] : depth < 0.8 ? [0.98, 0.66, 0.34] : [0.95, 0.86, 0.7];
  }), addBoreDisc(parts, caliber.bore, length - 16.5);
  for (let i = 0; i < 4; i++) {
    let angle = (45 + i * 90) * DEG, slotRadius = (radius - 5.8 + caliber.bore + 5.2) / 2;
    addPortSlot(parts, [Math.cos(angle) * slotRadius, Math.sin(angle) * slotRadius, length - 2.38], "F", 3.2, 2, -(45 + i * 90));
  }
  let middle = (collarEnd + tubeEnd) / 2, surfaceFace = (degrees, flip) => [[Math.cos(degrees * DEG), Math.sin(degrees * DEG), 0], flip ? [-Math.sin(degrees * DEG), Math.cos(degrees * DEG), 0] : [Math.sin(degrees * DEG), -Math.cos(degrees * DEG), 0]], surfacePoint = (degrees, at) => [Math.cos(degrees * DEG) * flatRadius, Math.sin(degrees * DEG) * flatRadius, at], scale = radius / 19.5;
  return parts.mark(mountOnFace(makeLabel("mono", 46 * scale), surfacePoint(150, middle), surfaceFace(150, false))), parts.mark(mountOnFace(makeLabel(caliber.lab, 21 * scale), surfacePoint(90, middle + 18 * scale), surfaceFace(90, false)), mountOnFace(makeLabel("suppSN", 30 * scale), surfacePoint(90, middle - 12 * scale), surfaceFace(90, false))), parts.mark(mountOnFace(makeLabel("suppWarn", 44 * scale), surfacePoint(30, middle), surfaceFace(30, true))), { ...parts.finish(), bodyMat: materials.steel, paint: "metal", length: length, radius: radius, rear: rearRadius + 5.4 };
}
function buildCompensator(kind) {
  let caliber = CALIBERS[kind], materials = getWeaponMaterials(), parts = createAttachmentParts(materials.steel), length = caliber.comp, radius = caliber.rear + 0.6, innerRadius = caliber.bore + 2.2, boreRadius = caliber.bore + 0.3, rearRadius = radius + 0.9;
  addCrownRing(parts, caliber), parts.hard("steel", revolveProfile([[2.3, rearRadius - 1.4], [3.1, rearRadius, 1], [8.7, rearRadius], [9.5, rearRadius - 1.4, 1], [9.5, radius - 2.2]], { seg: 6, flat: true })), parts.body(revolveProfile([[9.7, radius - 2.2], [10.2, radius - 1.3, 1], [11, radius - 1.3], [11.3, radius - 1.9, 1], [11.9, radius - 1.9], [12.2, radius - 1.3, 1], [12.5, radius - 1.3], [13, radius, 1]], { seg: 24 }));
  let portStart = 13, portEnd = length - 4, portSpan = portEnd - portStart, ports = [], positions = [0.17, 0.42, 0.67].map((x) => portStart + portSpan * x), portLength = Math.max(4, portSpan * 0.115);
  for (let at of positions) ports.push({ a0: 52, a1: 128, u0: at - portLength / 2, u1: at + portLength / 2 });
  for (let angle of [-25, 155]) ports.push({ a0: angle, a1: angle + 50, u0: portStart + portSpan * 0.79, u1: portStart + portSpan * 0.95 });
  let tube = makeSlottedTube({ r: radius, ri: innerRadius, u0: portStart, u1: portEnd, ports: ports, step: 18, ch: 0.4 });
  parts.body(tube.outer), parts.hard("soot", tube.inner);
  for (let ratio of [0.295, 0.545, 0.74]) {
    let at = portStart + portSpan * ratio;
    parts.hard("soot", makeRingFace(boreRadius, innerRadius, at - 0.9, -1, { seg: 16 }), makeRingFace(boreRadius, innerRadius, at + 0.9, 1, { seg: 16 }));
  }
  return parts.hard("soot", makeRingFace(boreRadius, innerRadius, portStart + 0.4, 1, { seg: 16 })), parts.body(revolveProfile([[portEnd, radius], [length - 3.2, radius], [length - 0.9, radius - 1.5, 1], [length, radius - 2.3, 1], [length, boreRadius + 2.6], [length - 0.7, boreRadius + 1.9, 1], [length - 0.7, boreRadius + 1.1], [length - 1.6, boreRadius, 1]], { seg: 24 })), parts.hard("soot", revolveProfile([[length - 1.6, boreRadius], [portEnd - 0.2, boreRadius], [portEnd - 0.2, innerRadius]], { seg: 16 })), addBoreDisc(parts, boreRadius, portStart + 0.5), parts.mark(makeWrappedLabel("comp", radius, 9, { phi: 180, u: portStart + portSpan * 0.3 })), { ...parts.finish(), bodyMat: materials.steel, paint: "metal", length: length, radius: radius, rear: rearRadius };
}
function buildMuzzleBrake(kind) {
  let caliber = CALIBERS[kind], materials = getWeaponMaterials(), parts = createAttachmentParts(materials.steel), length = caliber.brake, radius = caliber.rear + 2, flatHeight = radius * 0.82, innerRadius = caliber.bore + 3.6, boreRadius = caliber.bore + 0.3;
  addCrownRing(parts, caliber), parts.body(softSectionSolid(regularPolygon(8, (radius - 1) / Math.cos(Math.PI / 8), Math.PI / 8), 10.4, { u: 2.3, b: 0.7 })), parts.body(revolveProfile([[12.6, radius - 2.6], [14.2, radius - 2.6]], { seg: 20 }));
  let portStart = 14.2, portEnd = length, portSpan = portEnd - portStart, ports = [], slots = 3, wall = portSpan * 0.085, slotLength = (portSpan - wall * (slots + 1)) / slots, flatEdge = Math.asin(flatHeight / radius) / DEG, radiusAt = (degrees) => {
    let sine = Math.abs(Math.sin(degrees * DEG));
    return sine * radius > flatHeight ? flatHeight / sine : radius;
  }, windows = [];
  for (let y = 0; y < slots; y++) {
    let from = portStart + wall + y * (slotLength + wall), to = from + slotLength;
    windows.push([from, to]);
    for (let angle of [-40, 140]) ports.push({ a0: angle, a1: angle + 80, u0: from, u1: to });
  }
  for (let y of [1, 2]) {
    let middle = (windows[y][0] + windows[y][1]) / 2;
    ports.push({ a0: 77, a1: 103, u0: middle - slotLength * 0.24, u1: middle + slotLength * 0.24 });
  }
  let tube = makeSlottedTube({ r: radius, ri: innerRadius, u0: portStart, u1: portEnd, ports: ports, step: 20, ch: 0.45, rFn: radiusAt, breaks: [flatEdge, 180 - flatEdge, 180 + flatEdge, -flatEdge], capRear: true, capFront: true });
  parts.body(tube.outer), parts.hard("soot", tube.inner);
  for (let y = 0; y < slots; y++) parts.hard("soot", makeRingFace(boreRadius, innerRadius, windows[y][0], 1, { seg: 16 }), makeRingFace(boreRadius, innerRadius, windows[y][1], -1, { seg: 16 }));
  return parts.hard("steel", revolveProfile([[portEnd, innerRadius + 0.02], [portEnd - 1.3, boreRadius + 0.9, 1], [portEnd - 2.6, boreRadius]], { seg: 16 })), addBoreDisc(parts, boreRadius, portStart + 1), parts.mark(mountOnFace(makeLabel("brake", 8.5), [0, flatHeight, (windows[0][0] + windows[0][1]) / 2], "T", -90)), { ...parts.finish(), bodyMat: materials.steel, paint: "metal", length: length, radius: radius, rear: radius };
}
function buildChoke(kind) {
  let caliber = CALIBERS[kind], materials = getWeaponMaterials(), parts = createAttachmentParts(materials.steel), length = caliber.choke, radius = caliber.rear, ringRadius = radius + 0.3, innerRadius = caliber.bore + 0.5;
  parts.body(revolveProfile([[0, radius - 1.2], [0, radius - 0.4], [2.6, radius - 0.4], [3, radius + 0.3, 1]], { seg: 28 }));
  let knurl = revolveProfile([[3, radius + 0.2], [3.5, radius + 1, 1], [12.3, radius + 1], [12.8, radius + 0.2, 1]], { seg: 32 });
  parts.hard("steel", tagRoundSurface(knurl, Math.round(FULL_TURN * (radius + 1) / 1.15), 1)), parts.hard("brass", revolveProfile([[12.9, radius - 0.3], [13.2, radius + 0.25, 1], [14.6, radius + 0.25], [14.9, radius - 0.3, 1]], { seg: 28 })), parts.body(revolveProfile([[15, radius - 0.3], [15.4, ringRadius, 1], [23, ringRadius]], { seg: 28 }));
  let ports = [], span = length - 23;
  for (let i = 0; i < 10; i++) ports.push({ a0: -81 + i * 36 - 6.5, a1: -81 + i * 36 + 6.5, u0: 23 + span * 0.1, u1: 23 + span * 0.4 }), ports.push({ a0: -63 + i * 36 - 6.5, a1: -63 + i * 36 + 6.5, u0: 23 + span * 0.52, u1: 23 + span * 0.82 });
  for (let angle of [-45, 45, 135, 225]) ports.push({ a0: angle - 7, a1: angle + 7, u0: length - 2.4, u1: length + 1 });
  let tube = makeSlottedTube({ r: ringRadius, ri: innerRadius, u0: 23, u1: length, ports: ports, step: 36, ch: 0.3, capFront: true });
  return parts.body(tube.outer), parts.hard("steel", tube.inner), parts.hard("bright", revolveProfile([[23, innerRadius], [0, innerRadius - 0.3]], { seg: 20 })), addBoreDisc(parts, innerRadius - 0.3, 0.2), parts.mark(makeWrappedLabel("choke", ringRadius, 34, { phi: 120, u: 19, along: false })), { ...parts.finish(), bodyMat: materials.steel, paint: "metal", length: length, radius: radius + 1, rear: radius + 1 };
}
var sideName = (sign) => sign > 0 ? "R" : "L";
function addSideInlay(parts, look, position, face, width, height, spin = 0) {
  let geometry = new THREE.PlaneGeometry(width, height);
  geometry.translate(0, 0, 0.03), parts.hard(look, mountOnFace(normalizeGeometry(geometry), position, face, spin));
}
function addUnderMount(parts, mount, length, options = {}) {
  let deck = mount === "rail" ? 0 : -7.5;
  if (mount !== "rail") {
    let strip = makeRailStrip(-30, 30, -7.5, 1);
    options.look ? parts.hard(options.look, strip) : parts.body(strip);
    for (let at of [-25, 25]) parts.screw([0, -7.5, at], "D", { r: 2.2, h: 0.3, drive: "hex", seg: 8 });
  }
  return addHungMount(parts, length, deck, options), deck;
}
function addClampKnob(parts, height, at, side, flute = { n: 10, wear: true }) {
  parts.hard("steel", aimAlong(revolveProfile([[0, 3.4], [0.9, 3.4], [1.1, 7.2, 1, 0.9], [5, 7.2, 0, 0.9], [5.8, 6.3, 1, 0], [5.8, 0]], { flute: flute }), side < 0 ? "x-" : "x+", [side * 16.1, height - 0.4, at])), addSideInlay(parts, "black", [side * 21.9, height - 0.4, at], sideName(side), 9.6, 1.5, 25), parts.hard("steel", mountOnFace(makeHexNut(7.6, 2.6), [-side * 16.1, height - 0.4, at], sideName(-side), 12));
}
function sampleSections(sections, at) {
  let index = 0;
  for (; index < sections.length - 2 && at > sections[index + 1][0]; ) index++;
  let before = sections[Math.max(0, index - 1)], start = sections[index], end = sections[index + 1], after = sections[Math.min(sections.length - 1, index + 2)], fraction = Math.min(1, Math.max(0, (at - start[0]) / (end[0] - start[0])));
  return start.map((value, column) => {
    if (column === 0) return at;
    let startSlope = (end[column] - before[column]) / (end[0] - before[0]) * (end[0] - start[0]), endSlope = (after[column] - start[column]) / (after[0] - start[0]) * (end[0] - start[0]), square = fraction * fraction, cube = square * fraction;
    return (2 * cube - 3 * square + 1) * start[column] + (cube - 2 * square + fraction) * startSlope + (-2 * cube + 3 * square) * end[column] + (cube - square) * endSlope;
  });
}
function buildVerticalGrip(mount = "mlok") {
  let materials = getWeaponMaterials(), parts = createAttachmentParts(materials.grip), deck = addUnderMount(parts, mount, 44, { look: "poly" });
  addClampKnob(parts, deck, 0, -1, { n: 8, trap: true, wear: true });
  let sections = [[9, 14.6, 21.6, 5], [12.5, 13.9, 19.2, 3.6], [17.5, 13, 16.8, 2.8], [30, 14, 17.7, 2.6], [50, 15.4, 19.4, 2.5], [68, 14.7, 18.5, 2.5], [79, 15.5, 19.5, 2.6], [84, 16, 20, 2.8], [86.4, 15.3, 19.3, 2.8]], stations = [9, 10.6, 12.5, 15, 17.5, 21];
  for (let i = 0; i <= 20; i++) stations.push(24 + i * 2.1);
  stations.push(69, 73, 77, 80.5, 83.2, 84.8, 86.4);
  let segments = 22, leanAt = (station) => -(station - 9) * 0.035, rings = [];
  stations.forEach((station) => {
    let [, halfWidth, halfDepth, squareness] = sampleSections(sections, station), groove = station >= 24 && station <= 66 ? Math.round((station - 24) / 2.1) % 2 * 0.95 : 0, ring = [];
    for (let seg = 0; seg < segments; seg++) {
      let angle = seg / segments * FULL_TURN, cosine = Math.cos(angle), sine = Math.sin(angle), exponent = 2 / squareness, px = halfWidth * Math.sign(cosine) * Math.pow(Math.abs(cosine), exponent) * (1 - 0.07 * Math.max(0, -sine)), pz = halfDepth * Math.sign(sine) * Math.pow(Math.abs(sine), exponent), fade = Math.min(1, Math.max(0, (Math.abs(sine) - 0.5) / 0.35)), shrink = 1 - groove * fade * fade * (3 - 2 * fade) / Math.hypot(px, pz);
      ring.push([px * shrink, deck - station, pz * shrink + leanAt(station)]);
    }
    rings.push(ring);
  }), parts.body(makeLoft(rings, { capB: true }));
  let bottomLean = leanAt(86.4), bottom = [0, deck - 86.3, -bottomLean];
  parts.hard("rubber", aimAlong(revolveProfile([[-0.6, 13.7], [0.1, 13.7]], { seg: 22 }), "y-", bottom)), parts.hard("poly", aimAlong(revolveProfile([[0, 13.2], [0.7, 13.2], [0.9, 14.3, 1, 0.55], [4.8, 14.3, 0, 0.55], [5.6, 13.5, 1, 0], [5.6, 0]], { flute: { n: 18, wear: true } }), "y-", bottom)), addSideInlay(parts, "black", [0, deck - 86.3 - 5.6, -bottomLean], "D", 15, 2.2);
  for (let side of [-1, 1]) parts.screw([side * 15.05, deck - 75.5, -leanAt(75.5)], sideName(side), { r: 1.5, h: 0.25, drive: "none", look: "steel", seg: 8 });
  parts.mark(mountOnFace(makeLabel("vfg", 13), [-15.42, deck - 45, -leanAt(45)], "L"));
  let field = unionField(boxField([0, (deck - 49) / 1e3, leanAt(49) / 1e3], [0.0154, 0.0405, 0.0194], 0.0148), boxField([0, (deck - 2) / 1e3, 0], [0.0162, 75e-4, 0.022], 1e-3));
  return field.hold = { at: [-0.0154, (deck - 46) / 1e3, leanAt(46) / 1e3], fingers: [0, 0.12, -1], palm: [1, 0, 0] }, { ...parts.finish(), bodyMat: materials.grip, paint: "furniture", grip: field, drop: 92 - deck, yR: deck };
}
function buildAngledGrip(mount = "mlok") {
  let materials = getWeaponMaterials(), parts = createAttachmentParts(materials.poly), deck = mount === "rail" ? 0 : -7.5;
  mount !== "rail" && parts.body(softProfileSolid(rectOutline(-61, -7.5, 61, 0, 1.2), 20.6, { b: 0.6 }));
  let dropPoints = (points) => points.map(([pz, py, radius]) => [pz, deck + py, radius]), bodyOutline = [[-62, -0.3, 2], [62, -0.3, 2], [62, -10, 3], [57, -19, 5], [49, -19.5, 4], [43, -13.5, 6], [30, -16, 10], [-30, -44, 12], [-42, -47, 7], [-55, -40, 8], [-62, -16, 6]], panelOutline = [[14, -4.5, 1.5], [58, -4.5, 2], [60, -9, 2], [22, -11.5, 2]];
  parts.body(softProfileSolid(dropPoints(bodyOutline), 31, { b: 2.6, bs: 3, soft: true, holes: [dropPoints([[-46, -9, 3.5], [-8, -9, 3.5], [-41, -30, 3.5]])] })), parts.body(softProfileSolid(dropPoints(panelOutline), 41, { b: 2.2, bs: 2, soft: true }));
  for (let side of [-1, 1]) {
    parts.body(softSectionSolid([[side * 10.4, deck - 4], [side * 10.4, deck + 5.2], [side * 12.4, deck + 5.2, 0.5], [side * 15.5, deck + 2.4, 0.8], [side * 15.5, deck - 4]], 112, { u: -56, b: 0.5 }));
    for (let i = 0; i < 5; i++) parts.body(softProfileSolid(rectOutline(24 + i * 6.5, deck - 4.7, 25.5 + i * 6.5, deck - 3.95), 4, { x: side * 18.1, b: 0.25 }));
  }
  for (let at of [-22, 38]) parts.screw([15.5, deck - 0.9, at], "R", { r: 2.4, h: 1.1, drive: "torx", seg: 12 }), parts.hard("steel", mountOnFace(makeHexNut(5.6, 1.5), [-15.5, deck - 0.9, at], "L", 8));
  for (let i = 0; i < 9; i++) {
    let offset = 9 + i * 6;
    parts.body(placeRotated(softProfileSolid(rectOutline(-0.9, -0.2, 0.9, 0.8), 21, { b: 0.3 }), [0, deck - 16 - 0.423 * offset, 30 - 0.906 * offset], [205, 0, 0]));
  }
  parts.mark(mountOnFace(makeLabel("afg", 13), [-15.56, deck - 20, 6], "L"));
  let toMetres = (points) => points.map(([pz, py]) => [pz / 1e3, (deck + py) / 1e3]), field = unionField(profileField(toMetres(bodyOutline), 0.031, { r: 26e-4 }), profileField(toMetres(panelOutline), 0.041, { r: 22e-4 }));
  return field.hold = { at: [0, (deck - 30) / 1e3, 0], fingers: [1, 0, 0], palm: [0, 0.906, 0.423] }, { ...parts.finish(), bodyMat: materials.poly, paint: "polymer", grip: field, drop: 47 - deck, yR: deck };
}
function buildTacLaser(mount = "mlok") {
  let materials = getWeaponMaterials(), parts = createAttachmentParts(materials.aluLt), deck = addUnderMount(parts, mount, 44, { depth: 6 }), below = (offset) => deck + offset;
  addClampKnob(parts, deck, 0, 1);
  let faceOutline = (inset, rounding) => [[-18 + inset, below(-5 - inset), rounding && 1.5], [18 - inset, below(-5 - inset), rounding && 1.5], [18 - inset, below(-26), rounding], [14.5 - inset * 0.6, below(-31 + inset), rounding], [-14.5 + inset * 0.6, below(-31 + inset), rounding], [-18 + inset, below(-26), rounding]];
  parts.body(softSectionSolid(faceOutline(0, 1), 58, { u: -29, b: 0.8 }));
  let visibleAt = [-9, below(-12.5)], infraredAt = [-9, below(-23.5)], torchAt = [7, below(-18)];
  parts.hard("alu", softSectionSolid(faceOutline(1, 0), 2.6, { u: 29, b: 0.4, holes: [regularPolygon(10, 3.5, 0, visibleAt[0], visibleAt[1]), regularPolygon(10, 3.5, 0, infraredAt[0], infraredAt[1]), regularPolygon(14, 7.3, 0, torchAt[0], torchAt[1])] })), parts.hard("redGlass", makeRingFace(0.01, 3.7, 29.9, 1, { x: visibleAt[0], y: visibleAt[1], seg: 10 })), parts.hard(glowFinish(16720916, 6), makeRingFace(0.01, 0.9, 30.05, 1, { x: visibleAt[0], y: visibleAt[1], seg: 8 })), parts.hard("glass", makeRingFace(0.01, 3.7, 29.9, 1, { x: infraredAt[0], y: infraredAt[1], seg: 10 })), parts.hard("bright", revolveProfile([[30.8, 7.4], [25.6, 2.3], [25.6, 0]], { seg: 14, x: torchAt[0], y: torchAt[1] })), parts.hard(glowFinish(16767108, 0.9), makeRingFace(0.01, 1.3, 25.9, 1, { x: torchAt[0], y: torchAt[1], seg: 4 }));
  for (let [at, radius, segments] of [[visibleAt, 3.5, 10], [infraredAt, 3.5, 10]]) parts.hard("steel", revolveProfile([[31.6, radius + 1.3], [32.5, radius + 1.3], [32.9, radius + 0.9, 1], [32.9, radius + 0.1], [31.6, radius + 0.1]], { seg: segments, x: at[0], y: at[1] }));
  parts.hard("steel", tagRoundSurface(revolveProfile([[31.6, 9], [33.2, 9], [33.7, 8.5, 1], [33.7, 7.4], [31.6, 7.4]], { seg: 16, x: torchAt[0], y: torchAt[1] }), 36, 2, { x: torchAt[0], y: torchAt[1] })), parts.hard("alu", softSectionSolid(faceOutline(1, 0), 2, { u: -31, b: 0.4 }));
  {
    let position = [7.5, below(-17.5), -31];
    parts.hard("steel", mountOnFace(revolveReversed([[0, 6.3], [0.8, 6.3], [1, 5.8, 1, 0.5], [4.2, 5.8, 0, 0.5], [4.8, 5.1, 1, 0], [4.8, 0]], { flute: { n: 9, wear: true } }), position, "B")), addSideInlay(parts, "white", [7.5, below(-17.5) + 2.5, -35.8], "B", 0.9, 4.4), parts.mark(mountOnFace(makeLabel("modes", 20.5), position, "B"));
  }
  {
    let position = [-10.5, below(-23), -31];
    parts.hard("steel", mountOnFace(revolveReversed([[0, 3.1], [1.2, 3.1], [1.5, 2.8, 1], [1.5, 1.7]], { seg: 10 }), position, "B")), parts.hard("rubber", mountOnFace(revolveReversed([[1, 2.3], [5.5, 2.3], [6.8, 1.5]], { seg: 8 }), position, "B")), parts.mark(mountOnFace(makeLabel("remote", 8.5), [-10.5, below(-17.4), -31], "B"));
  }
  for (let side of [-1, 1]) parts.screw([side * 14.6, below(-8.6), -31], "B", { r: 1.3, h: 0.4, drive: "hex", seg: 8 });
  parts.hard("rubber", mountOnFace(tagFlatSurface(makePlateSolid(boxOutline(26, 6.2, 2), 2.4, { b: 0.8 }), 1.7, 2), [-16, below(-1.4), 2], "L")), parts.hard("rubber", makeCable([[-18, below(-1.4), -11.3], [-18.9, below(-3.6), -19], [-19.7, below(-10), -28.6], [-18, below(-19), -37], [-13.2, below(-22.8), -39.6], [-10.5, below(-23), -37.6]], 1.2, { seg: 14, radial: 5 })), parts.hard("poly", softSectionSolid(rectOutline(-21.5, below(-12.2), -17.8, below(-7.6)), 3.2, { u: -30.2, b: 0.6 }));
  {
    let position = [-18, below(-15.5), -12];
    parts.hard("steel", mountOnFace(revolveReversed([[0, 6.7], [0.8, 6.7], [1.1, 6.3, 1], [1.1, 5.5]], { seg: 14 }), position, "L")), parts.hard("rubber", mountOnFace(revolveReversed([[0.2, 5.3], [1.5, 5.3], [2.3, 4.2], [2.5, 0]], { seg: 12, crease: 50 }), position, "L")), parts.mark(mountOnFace(makeLabel("fire", 6), [-18.05, below(-24.3), -12], "L"));
  }
  for (let [height, label] of [[-11, "el"], [-21.5, "wd"]]) parts.screw([-18.2, below(height), 15], "L", { r: 2.5, h: 0.7, drive: "hex", look: "brass", seg: 10 }), parts.mark(mountOnFace(makeLabel(label, 5.6), [-18.05, below(height), 23], "L"));
  parts.mark(mountOnFace(makeLabel("tl1", 11.5), [-18.05, below(-8.3), 2.5], "L"));
  {
    let position = [18, below(-16), 13];
    parts.hard("alu", mountOnFace(revolveReversed([[0, 6.6], [0.5, 6.6], [0.7, 7.2, 1, 0.45], [2.6, 7.2, 0, 0.45], [3.2, 6.5, 1, 0], [3.2, 0]], { flute: { n: 11, wear: true } }), position, "R")), addSideInlay(parts, "black", [21.2, below(-16), 13], "R", 9, 1.3, 35);
  }
  return parts.mark(mountOnFace(makeLabel("warnY", 17), [18.05, below(-15.5), -12], "R")), { ...parts.finish(), bodyMat: materials.aluLt, paint: "metal", laser: [visibleAt[0], visibleAt[1], 33], drop: 31 - deck, yR: deck };
}
var CAMO_TURN = Math.PI * 2, saturate = (value) => value < 0 ? 0 : value > 1 ? 1 : value, lerp = (from, to, amount) => from + (to - from) * amount, smoothRamp = (edge0, edge1, value) => {
  let ratio = (value - edge0) / (edge1 - edge0);
  return ratio = ratio < 0 ? 0 : ratio > 1 ? 1 : ratio, ratio * ratio * (3 - 2 * ratio);
};
function makeCamoRandom(seed = 1) {
  let state = seed >>> 0, random = () => {
    state = state + 1831565813 >>> 0;
    let mixed = state;
    return mixed = Math.imul(mixed ^ mixed >>> 15, mixed | 1), mixed ^= mixed + Math.imul(mixed ^ mixed >>> 7, mixed | 61), ((mixed ^ mixed >>> 14) >>> 0) / 4294967296;
  };
  return random.range = (min, max) => min + (max - min) * random(), random.int = (min, max) => Math.floor(min + (max - min + 1) * random()), random.pick = (items) => items[Math.floor(random() * items.length)], random.sign = () => random() < 0.5 ? -1 : 1, random;
}
function randomField(size, seed, target) {
  target = target || new Float32Array(size * size);
  let state = Math.imul(seed | 0, 2654435761) ^ 2654435769 | 0;
  state || (state = 1);
  for (let i = 0; i < target.length; i++) state ^= state << 13, state ^= state >>> 17, state ^= state << 5, target[i] = (state >>> 8) / 16777216;
  return target;
}
function addGradientNoise(target, size, cellsX, cellsY, seed, amplitude = 1) {
  let random = makeCamoRandom(seed), cells = cellsX * cellsY, gradientX = new Float32Array(cells), gradientY = new Float32Array(cells);
  for (let x = 0; x < cells; x++) {
    let angle = random() * CAMO_TURN;
    gradientX[x] = Math.cos(angle), gradientY[x] = Math.sin(angle);
  }
  let cell0 = new Int32Array(size), cell1 = new Int32Array(size), offset = new Float32Array(size), ease = new Float32Array(size);
  for (let x = 0; x < size; x++) {
    let position = x * cellsX / size, whole = Math.floor(position), fraction = position - whole;
    cell0[x] = whole % cellsX, cell1[x] = (whole + 1) % cellsX, offset[x] = fraction, ease[x] = fraction * fraction * fraction * (fraction * (fraction * 6 - 15) + 10);
  }
  let gain = amplitude * 1.5, out = 0;
  for (let x = 0; x < size; x++) {
    let position = x * cellsY / size, whole = Math.floor(position), fraction = position - whole, easeY = fraction * fraction * fraction * (fraction * (fraction * 6 - 15) + 10), fractionBack = fraction - 1, row0 = whole % cellsY * cellsX, row1 = (whole + 1) % cellsY * cellsX;
    for (let column = 0; column < size; column++) {
      let i00 = row0 + cell0[column], i10 = row0 + cell1[column], i01 = row1 + cell0[column], i11 = row1 + cell1[column], fx = offset[column], fxBack = fx - 1, easeX = ease[column], dot00 = gradientX[i00] * fx + gradientY[i00] * fraction, dot10 = gradientX[i10] * fxBack + gradientY[i10] * fraction, dot01 = gradientX[i01] * fx + gradientY[i01] * fractionBack, dot11 = gradientX[i11] * fxBack + gradientY[i11] * fractionBack, lower = dot00 + (dot10 - dot00) * easeX, upper = dot01 + (dot11 - dot01) * easeX;
      target[out++] += gain * (lower + (upper - lower) * easeY);
    }
  }
  return target;
}
function fbmField(size, cellsX, cellsY, octaves, seed, persistence = 0.5) {
  let field = new Float32Array(size * size), amplitude = 1, total = 0;
  for (let octave = 0; octave < octaves && !(cellsX > size / 2 || cellsY > size / 2); octave++) addGradientNoise(field, size, cellsX, cellsY, seed + octave * 131, amplitude), total += amplitude, amplitude *= persistence, cellsX *= 2, cellsY *= 2;
  let scale = 0.5 / total;
  for (let i = 0; i < field.length; i++) field[i] = field[i] * scale + 0.5;
  return field;
}
function fbmCapped(size, cellsX, cellsY, octaves, seed, persistence = 0.5, maxSize = 256) {
  return maxSize >= size ? fbmField(size, cellsX, cellsY, octaves, seed, persistence) : upscaleField(fbmField(maxSize, cellsX, cellsY, octaves, seed, persistence), maxSize, size);
}
function upscaleField(field, from, size, target) {
  target = target || new Float32Array(size * size);
  let step = from / size, index0 = new Int32Array(size), index1 = new Int32Array(size), blends = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    let sample = (i + 0.5) * step - 0.5, whole = Math.floor(sample);
    index0[i] = (whole + from) % from, index1[i] = (whole + 1 + from) % from, blends[i] = sample - whole;
  }
  let out = 0;
  for (let i = 0; i < size; i++) {
    let sample = (i + 0.5) * step - 0.5, whole = Math.floor(sample), blend = sample - whole, row0 = (whole + from) % from * from, row1 = (whole + 1 + from) % from * from;
    for (let column = 0; column < size; column++) {
      let v00 = field[row0 + index0[column]], v10 = field[row0 + index1[column]], v01 = field[row1 + index0[column]], v11 = field[row1 + index1[column]], blendX = blends[column], upper = v00 + (v10 - v00) * blendX, lower = v01 + (v11 - v01) * blendX;
      target[out++] = upper + (lower - upper) * blend;
    }
  }
  return target;
}
function boxBlur(field, size, radius, passes = 2) {
  let result = new Float32Array(field), across = new Float32Array(size * size), span = 2 * radius + 1, inverse = 1 / span, columnSums = new Float64Array(size);
  for (let pass = 0; pass < passes; pass++) {
    for (let row = 0; row < size; row++) {
      let rowStart = row * size, sum = 0;
      for (let offset = -radius; offset <= radius; offset++) sum += result[rowStart + (offset % size + size) % size];
      for (let column = 0; column < size; column++) {
        across[rowStart + column] = sum * inverse;
        let enter = column + radius + 1;
        enter >= size && (enter -= size);
        let leave = column - radius;
        leave < 0 && (leave += size), sum += result[rowStart + enter] - result[rowStart + leave];
      }
    }
    columnSums.fill(0);
    for (let offset = -radius; offset <= radius; offset++) {
      let rowStart = (offset % size + size) % size * size;
      for (let column = 0; column < size; column++) columnSums[column] += across[rowStart + column];
    }
    for (let row = 0; row < size; row++) {
      let rowStart = row * size, enterRow = row + radius + 1;
      enterRow >= size && (enterRow -= size);
      let leaveRow = row - radius;
      leaveRow < 0 && (leaveRow += size);
      let enterStart = enterRow * size, leaveStart = leaveRow * size;
      for (let x = 0; x < size; x++) result[rowStart + x] = columnSums[x] * inverse, columnSums[x] += across[enterStart + x] - across[leaveStart + x];
    }
  }
  return result;
}
function smoothField(field, size, passes = 1) {
  let result = new Float32Array(field), across = new Float32Array(size * size);
  for (let pass = 0; pass < passes; pass++) {
    for (let row = 0; row < size; row++) {
      let rowStart = row * size;
      across[rowStart] = (result[rowStart + size - 1] + 2 * result[rowStart] + result[rowStart + 1]) * 0.25;
      for (let column = 1; column < size - 1; column++) across[rowStart + column] = (result[rowStart + column - 1] + 2 * result[rowStart + column] + result[rowStart + column + 1]) * 0.25;
      across[rowStart + size - 1] = (result[rowStart + size - 2] + 2 * result[rowStart + size - 1] + result[rowStart]) * 0.25;
    }
    for (let row = 0; row < size; row++) {
      let rowStart = row * size, aboveStart = (row ? row - 1 : size - 1) * size, belowStart = (row < size - 1 ? row + 1 : 0) * size;
      for (let column = 0; column < size; column++) result[rowStart + column] = (across[aboveStart + column] + 2 * across[rowStart + column] + across[belowStart + column]) * 0.25;
    }
  }
  return result;
}
function warpField(field, size, shiftX, shiftY, amount, detail = null, detailAmount = 0) {
  let result = new Float32Array(size * size), mask = size - 1, index = 0;
  for (let row = 0; row < size; row++) for (let column = 0; column < size; column++, index++) {
    let px = column + (shiftX[index] - 0.5) * amount + (detail ? (detail[index] - 0.5) * detailAmount : 0) + size, py = row + (shiftY[index] - 0.5) * amount + size, cellX = Math.floor(px), cellY = Math.floor(py), fracX = px - cellX, fracY = py - cellY, column0 = cellX & mask, column1 = cellX + 1 & mask, row0 = (cellY & mask) * size, row1 = (cellY + 1 & mask) * size, v00 = field[row0 + column0], v10 = field[row0 + column1], v01 = field[row1 + column0], v11 = field[row1 + column1], upper = v00 + (v10 - v00) * fracX, lower = v01 + (v11 - v01) * fracX;
    result[index] = upper + (lower - upper) * fracY;
  }
  return result;
}
function percentile(values, fraction) {
  let stride = Math.max(1, Math.floor(values.length / 16384)), count = Math.floor(values.length / stride), samples = new Float32Array(count);
  for (let i = 0; i < count; i++) samples[i] = values[i * stride];
  return samples.sort(), samples[Math.min(count - 1, Math.max(0, Math.floor(fraction * count)))];
}
function makeBlackContext(size) { let canvas = makeCanvas(size, size), ctx = canvas.getContext("2d", { willReadFrequently: true }); return ctx.fillStyle = "#000", ctx.fillRect(0, 0, size, size), ctx; }
function drawWrapped(ctx, size, px, py, reach, draw) {
  for (let shiftY = -size; shiftY <= size; shiftY += size) if (!(py + shiftY + reach < 0 || py + shiftY - reach > size)) for (let shiftX = -size; shiftX <= size; shiftX += size) px + shiftX + reach < 0 || px + shiftX - reach > size || (ctx.save(), ctx.translate(shiftX, shiftY), draw(), ctx.restore());
}
function readChannels(ctx, size, channels = "r") {
  let pixels = ctx.getImageData(0, 0, size, size).data, fields = [];
  for (let channel of channels) {
    let offset = "rgba".indexOf(channel), field = new Float32Array(size * size);
    for (let at = 0, from = offset; at < field.length; at++, from += 4) field[at] = pixels[from] * (1 / 255);
    fields.push(field);
  }
  return fields;
}
function bakeNormalMap(height, size, strength, target, seed = 7, extraX = null, extraY = null) {
  let state = seed * 7919 + 13 | 0, offset = 0;
  for (let row = 0; row < size; row++) {
    let rowStart = row * size, belowStart = (row < size - 1 ? row + 1 : 0) * size, aboveStart = (row ? row - 1 : size - 1) * size;
    for (let column = 0; column < size; column++, offset += 4) {
      let left = column ? column - 1 : size - 1, right = column < size - 1 ? column + 1 : 0, slopeX = (height[rowStart + right] - height[rowStart + left]) * strength, slopeY = (height[belowStart + column] - height[aboveStart + column]) * strength;
      extraX && (slopeX += extraX[rowStart + column], slopeY += extraY[rowStart + column]);
      let inverseLength = 1 / Math.sqrt(slopeX * slopeX + slopeY * slopeY + 1);
      state ^= state << 13, state ^= state >>> 17, state ^= state << 5;
      let ditherA = (state & 255) / 255, ditherB = (state >>> 8 & 255) / 255;
      target[offset] = (-slopeX * inverseLength * 0.5 + 0.5) * 255 + ditherA, target[offset + 1] = (-slopeY * inverseLength * 0.5 + 0.5) * 255 + ditherB, target[offset + 2] = (inverseLength * 0.5 + 0.5) * 255 + 0.5, target[offset + 3] = 255;
    }
  }
  return target;
}
function buildCellPattern(size, perSide, seed, jitter, plateCount) {
  let random = makeCamoRandom(seed), cellSize = size / perSide, cellCount = perSide * perSide, siteX = new Float32Array(cellCount), siteY = new Float32Array(cellCount), plates = new Uint16Array(cellCount);
  for (let row = 0; row < perSide; row++) for (let column = 0; column < perSide; column++) siteX[row * perSide + column] = (column + 0.5 + (random() - 0.5) * jitter) * cellSize, siteY[row * perSide + column] = (row + 0.5 + (random() - 0.5) * jitter) * cellSize;
  if (plateCount) {
    let plateX = [], plateY = [];
    for (let i = 0; i < plateCount; i++) plateX.push(random() * size), plateY.push(random() * size);
    for (let cell = 0; cell < cellCount; cell++) {
      let nearest = 1e9, closest = 0;
      for (let plate = 0; plate < plateCount; plate++) {
        let gapX = Math.abs(siteX[cell] - plateX[plate]), gapY = Math.abs(siteY[cell] - plateY[plate]);
        gapX > size / 2 && (gapX = size - gapX), gapY > size / 2 && (gapY = size - gapY);
        let distSq = gapX * gapX + gapY * gapY;
        distSq < nearest && (nearest = distSq, closest = plate);
      }
      plates[cell] = closest;
    }
  }
  let aroundX = new Float32Array(cellCount * 9), aroundY = new Float32Array(cellCount * 9), aroundIds = new Int32Array(cellCount * 9);
  for (let row = 0; row < perSide; row++) for (let column = 0; column < perSide; column++) {
    let slot = (row * perSide + column) * 9;
    for (let stepY = -1; stepY <= 1; stepY++) for (let stepX = -1; stepX <= 1; stepX++, slot++) {
      let gridX = column + stepX, gridY = row + stepY, wrapX = (gridX + perSide) % perSide, wrapY = (gridY + perSide) % perSide, cell = wrapY * perSide + wrapX;
      aroundX[slot] = siteX[cell] + (gridX - wrapX) * cellSize, aroundY[slot] = siteY[cell] + (gridY - wrapY) * cellSize, aroundIds[slot] = cell;
    }
  }
  let ids = new Uint16Array(size * size), edges = new Float32Array(size * size), cracks = new Float32Array(size * size), vectorX = new Float32Array(size * size), vectorY = new Float32Array(size * size), pixel = 0;
  for (let py = 0; py < size; py++) {
    let cellRow = Math.min(perSide - 1, Math.floor(py / cellSize));
    for (let px = 0; px < size; px++, pixel++) {
      let cellColumn = Math.min(perSide - 1, Math.floor(px / cellSize)), start = (cellRow * perSide + cellColumn) * 9, best = 1e9, bestSlot = 0;
      for (let k = start; k < start + 9; k++) {
        let gapX = aroundX[k] - px, gapY = aroundY[k] - py, distSq = gapX * gapX + gapY * gapY;
        distSq < best && (best = distSq, bestSlot = k);
      }
      let nearestCell = aroundIds[bestSlot], siteAtX = aroundX[bestSlot], siteAtY = aroundY[bestSlot], plate = plates[nearestCell], toSiteX = siteAtX - siteX[nearestCell], toSiteY = siteAtY - siteY[nearestCell], base = nearestCell * 9, edgeDistance = 1e9, crackDistance = 1e9;
      for (let k = base; k < base + 9; k++) {
        let other = aroundIds[k];
        if (other === nearestCell) continue;
        let otherX = aroundX[k] + toSiteX, otherY = aroundY[k] + toSiteY, spanX = otherX - siteAtX, spanY = otherY - siteAtY, distance = (((siteAtX + otherX) * 0.5 - px) * spanX + ((siteAtY + otherY) * 0.5 - py) * spanY) / Math.sqrt(spanX * spanX + spanY * spanY);
        distance < edgeDistance && (edgeDistance = distance), plates[other] !== plate && distance < crackDistance && (crackDistance = distance);
      }
      ids[pixel] = nearestCell, edges[pixel] = edgeDistance, cracks[pixel] = crackDistance, vectorX[pixel] = px - siteAtX, vectorY[pixel] = py - siteAtY;
    }
  }
  return { id: ids, edge: edges, crack: cracks, vx: vectorX, vy: vectorY, plate: plates, cells: cellCount };
}
var makeTextureBuffers = (size) => ({ alb: new Uint8ClampedArray(size * size * 4), nrm: new Uint8ClampedArray(size * size * 4), orm: new Uint8ClampedArray(size * size * 4) });
function drawScratches(size, seed, { n: count = 60, len: lengths = [20, 200], alpha: alphas = [0.15, 1], width: widths = [0.8, 1.4], bias: bias = 0.6, scuffs: scuffCount = 0, scuffAlpha: scuffAlpha = 0.2 } = {}) {
  let ctx = makeBlackContext(size), random = makeCamoRandom(seed);
  ctx.globalCompositeOperation = "lighter", ctx.lineCap = "round";
  let scratch = (px, py, angle, length, alpha, width) => {
    let alongX = Math.cos(angle) * length / 2, alongY = Math.sin(angle) * length / 2, bend = (random() - 0.5) * length * 0.14;
    ctx.strokeStyle = `rgba(255,255,255,${alpha.toFixed(3)})`, ctx.lineWidth = width, drawWrapped(ctx, size, px, py, length / 2 + 6, () => {
      ctx.beginPath(), ctx.moveTo(px - alongX, py - alongY), ctx.quadraticCurveTo(px - Math.sin(angle) * bend, py + Math.cos(angle) * bend, px + alongX, py + alongY), ctx.stroke();
    });
  };
  for (let i = 0; i < count; i++) {
    let angle = random() < bias ? (random() - 0.5) * 0.5 + (random() < 0.5 ? 0 : Math.PI) : random() * CAMO_TURN, strength = random();
    scratch(random() * size, random() * size, angle, lengths[0] + (lengths[1] - lengths[0]) * random() * random(), alphas[0] + (alphas[1] - alphas[0]) * strength * strength * strength, widths[0] + (widths[1] - widths[0]) * random());
  }
  for (let i = 0; i < scuffCount; i++) {
    let px = random() * size, py = random() * size, angle = random() * CAMO_TURN, strokes = 8 + (random() * 22 | 0), spread = 6 + random() * 26, length = 14 + random() * 60, strength = scuffAlpha * (0.4 + random());
    for (let i = 0; i < strokes; i++) {
      let across = (random() - 0.5) * spread, along = (random() - 0.5) * length * 0.6;
      scratch(px - Math.sin(angle) * across + Math.cos(angle) * along, py + Math.cos(angle) * across + Math.sin(angle) * along, angle + (random() - 0.5) * 0.08, length * (0.4 + random() * 0.8), strength * (0.5 + random()), 0.8);
    }
  }
  return readChannels(ctx, size, "r")[0];
}
var wearCache = /* @__PURE__ */ new Map();
function getWearMasks(size) {
  let cached = wearCache.get(size);
  return cached || wearCache.set(size, cached = { S: drawScratches(size, 106, { n: 44, len: [16, 300], alpha: [0.12, 1], bias: 0.7, scuffs: 24, scuffAlpha: 0.18 }), chip: fbmField(size, 44, 44, 3, 1047, 0.62) }), cached;
}
function makeWearMask(size, seed, edges, amount = 0.94, scratchAmount = 1) {
  let { S: scratches, chip: chips } = getWearMasks(size), grain = fbmCapped(size, 6, 6, 3, seed), field = new Float32Array(size * size);
  for (let i = 0; i < field.length; i++) field[i] = grain[i] * 0.6 + chips[i] * 0.4;
  let floor = percentile(field, 0.02), scale = 1 / (percentile(field, 0.995) - floor);
  for (let i = 0; i < field.length; i++) {
    let value = (field[i] - floor) * scale;
    value = value < 0 ? 0 : value > 1 ? 1 : value, value *= amount * (edges ? 0.84 + 0.16 * edges[i] : 1);
    let scratch = scratches[i] * scratchAmount;
    field[i] = value > scratch ? value : scratch;
  }
  return field;
}
var PAINT_DEPTH = 0.1;
function paintDuneCamo(size = 1024) {
  let mmPerPixel = 200 / size, maps = makeTextureBuffers(size), { alb: albedo, orm: orm } = maps, mottle = fbmCapped(size, 3, 3, 4, 101), blotch = fbmCapped(size, 6, 6, 3, 102), patches = fbmCapped(size, 2, 3, 3, 103), streaks = fbmCapped(size, 1, 8, 2, 109), grain = randomField(size, 105), flecks = randomField(size, 108), scratches = getWearMasks(size).S, wear = makeWearMask(size, 104, patches), fine = smoothField(grain, size, 2), heights = new Float32Array(size * size), wearEdge = 1 - PAINT_DEPTH;
  for (let pixel = 0, offset = 0; pixel < heights.length; pixel++, offset += 4) {
    let patch = smoothRamp(0.55, 0.76, patches[pixel]), scratch = scratches[pixel], chip = wear[pixel], bare = smoothRamp(wearEdge - 0.05, wearEdge + 0.02, chip), shade = 0.8 + 0.24 * mottle[pixel] + 0.16 * streaks[pixel] + (grain[pixel] - 0.5) * 0.04 + (fine[pixel] - 0.5) * 0.09 - patch * 0.15;
    flecks[pixel] > 0.992 ? shade *= 0.88 : flecks[pixel] < 8e-3 && (shade *= 1.08);
    let drift = blotch[pixel] - 0.5;
    albedo[offset] = (119 + drift * 13) * shade + scratch * 22, albedo[offset + 1] = (106 + drift * 2) * shade + scratch * 20, albedo[offset + 2] = (83 - drift * 14) * shade + scratch * 16, albedo[offset + 3] = 255, orm[offset] = chip * 255, orm[offset + 1] = (0.62 - patch * 0.26 + (grain[pixel] - 0.5) * 0.07 - scratch * 0.2 + (streaks[pixel] - 0.5) * 0.14) * 255, orm[offset + 2] = 0, orm[offset + 3] = 255, heights[pixel] = -0.04 * bare - 0.025 * scratch + (fine[pixel] - 0.5) * 0.02;
  }
  return bakeNormalMap(heights, size, 1.6 / (2 * mmPerPixel), maps.nrm, 11), { N: size, tile: 0.2, ...maps };
}
function paintTimberlineCamo(size = 1024) {
  let mmPerPixel = 320 / size, pixelsPerMm = 1 / mmPerPixel, maps = makeTextureBuffers(size), { alb: albedo, orm: orm } = maps, random = makeCamoRandom(2207), warpA = fbmCapped(size, 3, 3, 4, 201), warpB = fbmCapped(size, 5, 5, 3, 202), patches = fbmCapped(size, 2, 3, 3, 203), grain = randomField(size, 204), stencil = makeBlackContext(size);
  stencil.globalCompositeOperation = "lighter";
  let softSpot = (px, py, radius, channel, alpha) => drawWrapped(stencil, size, px, py, radius, () => {
    let gradient = stencil.createRadialGradient(px, py, 0, px, py, radius);
    gradient.addColorStop(0, `rgba(${channel},${alpha})`), gradient.addColorStop(0.45, `rgba(${channel},${alpha * 0.72})`), gradient.addColorStop(1, `rgba(${channel},0)`), stencil.fillStyle = gradient, stencil.fillRect(px - radius, py - radius, radius * 2, radius * 2);
  }), centers = [];
  for (let i = 0; i < 400 && centers.length < 15; i++) {
    let px = random() * size, py = random() * size, clear = true;
    for (let other of centers) {
      let gapX = Math.abs(px - other[0]), gapY = Math.abs(py - other[1]);
      if (gapX > size / 2 && (gapX = size - gapX), gapY > size / 2 && (gapY = size - gapY), gapX * gapX + gapY * gapY < (62 * pixelsPerMm) ** 2) {
        clear = false;
        break;
      }
    }
    clear && centers.push([px, py]);
  }
  stencil.fillStyle = "rgb(0,255,0)";
  let drawLeaf = (length, width) => {
    stencil.beginPath(), stencil.moveTo(0, 0), stencil.bezierCurveTo(length * 0.25, -width, length * 0.7, -width * 0.8, length, 0), stencil.bezierCurveTo(length * 0.7, width * 0.8, length * 0.25, width, 0, 0), stencil.fill();
  };
  centers.forEach(([px, py], index) => {
    let angle = random() * CAMO_TURN, isFern = index % 3 !== 2, span = (isFern ? random.range(58, 92) : random.range(40, 58)) * pixelsPerMm, bend = random.range(-0.5, 0.5);
    drawWrapped(stencil, size, px, py, span, () => {
      if (stencil.save(), stencil.translate(px, py), stencil.rotate(angle), stencil.translate(-span / 2, 0), isFern) {
        let leaflets = Math.floor(span / (5.2 * pixelsPerMm));
        for (let i = 0; i <= leaflets; i++) {
          let along = i / leaflets, stemX = along * span, stemY = Math.sin(along * 2.2) * bend * span * 0.25, taper = Math.sin(Math.PI * Math.pow(along, 0.62)) * (1 - along * 0.35), leafLength = (5 + 17 * taper) * pixelsPerMm, leafWidth = (1.1 + 1.5 * taper) * pixelsPerMm;
          for (let side of [-1, 1]) stencil.save(), stencil.translate(stemX, stemY), stencil.rotate(side * (1.02 - along * 0.35) + bend * 0.3), drawLeaf(leafLength, leafWidth), stencil.restore();
        }
        stencil.fillRect(0, -0.6 * pixelsPerMm, span, 1.2 * pixelsPerMm);
      } else {
        let blades = 4 + (random() * 3 | 0);
        for (let i = 0; i < blades; i++) {
          let along = i / (blades - 1), side = i % 2 ? 1 : -1;
          stencil.save(), stencil.translate(along * span * 0.8, 0), stencil.rotate(i === blades - 1 ? 0 : side * random.range(0.55, 0.95)), drawLeaf(random.range(20, 30) * pixelsPerMm, random.range(4.5, 7) * pixelsPerMm), stencil.restore();
        }
        stencil.fillRect(0, -0.7 * pixelsPerMm, span * 0.8, 1.4 * pixelsPerMm);
      }
      stencil.restore();
    });
    let axisX = Math.cos(angle), axisY = Math.sin(angle);
    for (let step = -1; step <= 1; step++) softSpot(px + axisX * step * span * 0.3 + random.range(-8, 8) * pixelsPerMm, py + axisY * step * span * 0.3 + random.range(-8, 8) * pixelsPerMm, span * random.range(0.5, 0.68), "255,0,0", 0.85);
  });
  for (let i = 0; i < 9; i++) {
    let px = random() * size, py = random() * size;
    softSpot(px, py, random.range(38, 62) * pixelsPerMm, "0,0,255", 0.95), softSpot(px + random.range(-30, 30) * pixelsPerMm, py + random.range(-30, 30) * pixelsPerMm, random.range(26, 40) * pixelsPerMm, "0,0,255", 0.8);
  }
  let [haloMask, leafMask, brownMask] = readChannels(stencil, size, "rgb"), softLeaf = smoothField(leafMask, size, 2), scratches = getWearMasks(size).S, wear = makeWearMask(size, 205, patches, 0.955), netWidth = size / 45, netHeight = size / 26, SIN_60 = Math.sqrt(3) / 2, heights = new Float32Array(size * size), wearEdge = 1 - PAINT_DEPTH, patchLevel = percentile(warpA, 0.62), TAN = [142, 129, 93], BROWN = [82, 61, 43], GREEN = [70, 80, 45], DARK = [35, 43, 31], pixel = 0, offset = 0;
  for (let row = 0; row < size; row++) for (let column = 0; column < size; column++, pixel++, offset += 4) {
    let fleck = grain[pixel] - 0.5, brown = smoothRamp(patchLevel - 0.015, patchLevel + 0.06, warpA[pixel]), green = saturate(haloMask[pixel] * 1.45) * (1 - 0.94 * softLeaf[pixel]), dark = saturate(brownMask[pixel] * 1.5);
    if (dark > 0.01) {
      let warpedX = column + (warpA[pixel] - 0.5) * 110, warpedY = row + (warpB[pixel] - 0.5) * 110, netU = warpedX / netWidth, netV = warpedY / netHeight;
      netU -= Math.floor(netU), netV -= Math.floor(netV);
      let offsetU = netU + 0.5, offsetV = netV + 0.5;
      offsetU -= Math.floor(offsetU), offsetV -= Math.floor(offsetV), netU = Math.abs(netU - 0.5) * netWidth, netV = Math.abs(netV - 0.5) * netWidth * 1.7320508, offsetU = Math.abs(offsetU - 0.5) * netWidth, offsetV = Math.abs(offsetV - 0.5) * netWidth * 1.7320508;
      let hexNear = Math.max(netU, netU * 0.5 + netV * SIN_60), hexOffset = Math.max(offsetU, offsetU * 0.5 + offsetV * SIN_60), border = netWidth * 0.5 - Math.min(hexNear, hexOffset);
      dark *= 1 - (0.3 + 0.5 * warpB[pixel]) * (1 - smoothRamp(0.3, 4, border));
    }
    brown = saturate(brown + fleck * 0.5 * (4 * brown * (1 - brown))), green = saturate(green + fleck * 0.9 * (4 * green * (1 - green))), dark = saturate(dark + fleck * 0.9 * (4 * dark * (1 - dark)));
    let shade = 0.92 + 0.16 * warpB[pixel] + fleck * 0.05, scratch = scratches[pixel], gloss = smoothRamp(0.58, 0.8, patches[pixel]), red = TAN[0], greenLevel = TAN[1], blue = TAN[2];
    red += (BROWN[0] - red) * brown * 0.96, greenLevel += (BROWN[1] - greenLevel) * brown * 0.96, blue += (BROWN[2] - blue) * brown * 0.96, red += (GREEN[0] - red) * green, greenLevel += (GREEN[1] - greenLevel) * green, blue += (GREEN[2] - blue) * green, red += (DARK[0] - red) * dark, greenLevel += (DARK[1] - greenLevel) * dark, blue += (DARK[2] - blue) * dark;
    let light = shade * (1 - gloss * 0.06);
    albedo[offset] = red * light + scratch * 20, albedo[offset + 1] = greenLevel * light + scratch * 19, albedo[offset + 2] = blue * light + scratch * 16, albedo[offset + 3] = 255;
    let paintEdge = 4 * (green * (1 - green) + dark * (1 - dark));
    orm[offset] = wear[pixel] * 255, orm[offset + 1] = (0.72 + paintEdge * 0.12 - gloss * 0.24 + fleck * 0.06 - scratch * 0.2 + (warpB[pixel] - 0.5) * 0.12) * 255, orm[offset + 2] = 0, orm[offset + 3] = 255, heights[pixel] = 0.012 * (brown + green + dark) + paintEdge * fleck * 0.02 + fleck * 8e-3 - 0.045 * smoothRamp(wearEdge - 0.05, wearEdge + 0.02, wear[pixel]) - 0.025 * scratch;
  }
  return bakeNormalMap(heights, size, 1.7 / (2 * mmPerPixel), maps.nrm, 12), { N: size, tile: 0.32, ...maps };
}
function paintFractureCamo(size = 1024) {
  let mmPerPixel = 240 / size, pixelsPerMm = 1 / mmPerPixel, maps = makeTextureBuffers(size), { alb: albedo, orm: orm } = maps, random = makeCamoRandom(3301), ctx = makeBlackContext(size);
  ctx.globalCompositeOperation = "lighter";
  let ANGLES = [-0.56, 0.3, 1.24], scatterShards = (color, lengths, widths) => {
    let px = random() * size, py = random() * size, angle = random.pick(ANGLES) + random.range(-0.13, 0.13) + (random() < 0.5 ? Math.PI : 0), length = random.range(lengths[0], lengths[1]) * pixelsPerMm, width = random.range(widths[0], widths[1]) * pixelsPerMm, outline = random() < 0.35 ? [[-length / 2, random.range(-0.2, 0.2) * width], [length * random.range(-0.2, 0.25), width / 2], [length / 2, random.range(-0.5, 0.1) * width]] : [[-length / 2, random.range(-0.3, 0.3) * width], [length * random.range(-0.3, 0.05), width / 2], [length / 2, random.range(-0.1, 0.4) * width], [length * random.range(0, 0.35), -width / 2]];
    ctx.fillStyle = color, drawWrapped(ctx, size, px, py, length / 2 + 2, () => {
      ctx.save(), ctx.translate(px, py), ctx.rotate(angle), ctx.beginPath(), outline.forEach((k, i) => i ? ctx.lineTo(k[0], k[1]) : ctx.moveTo(k[0], k[1])), ctx.closePath(), ctx.fill(), ctx.restore();
    });
  };
  for (let i = 0; i < 92; i++) scatterShards("rgb(255,0,0)", [18, 62], [6, 19]);
  for (let i = 0; i < 70; i++) scatterShards("rgb(0,255,0)", [14, 50], [4, 14]);
  for (let i = 0; i < 30; i++) scatterShards("rgb(0,0,255)", [10, 30], [2.5, 7]);
  let [darkMask, lightMask, softMid] = readChannels(ctx, size, "rgb"), softDark = smoothField(darkMask, size, 1), softLight = smoothField(lightMask, size, 1), midMask = smoothField(softMid, size, 1), mottle = fbmCapped(size, 4, 4, 4, 302), patches = fbmCapped(size, 2, 3, 3, 303), grain = randomField(size, 304), scratches = getWearMasks(size).S, wear = makeWearMask(size, 305, patches, 0.93), heights = new Float32Array(size * size), wearEdge = 1 - PAINT_DEPTH, MID = [112, 119, 126], SHADOW = [68, 74, 83], BLACK = [30, 33, 40];
  for (let pixel = 0, offset = 0; pixel < heights.length; pixel++, offset += 4) {
    let shadow = darkMask[pixel], black = lightMask[pixel], light = softMid[pixel], fleck = grain[pixel] - 0.5, scratch = scratches[pixel], red = MID[0] + (SHADOW[0] - MID[0]) * shadow, greenLevel = MID[1] + (SHADOW[1] - MID[1]) * shadow, blue = MID[2] + (SHADOW[2] - MID[2]) * shadow;
    red += (BLACK[0] - red) * black, greenLevel += (BLACK[1] - greenLevel) * black, blue += (BLACK[2] - blue) * black, red += (MID[0] * 1.05 - red) * light, greenLevel += (MID[1] * 1.05 - greenLevel) * light, blue += (MID[2] * 1.05 - blue) * light;
    let shade = 0.9 + 0.2 * mottle[pixel] + fleck * 0.05, paleness = 1 - red / 118;
    albedo[offset] = red * shade + scratch * 34 * paleness, albedo[offset + 1] = greenLevel * shade + scratch * 34 * paleness, albedo[offset + 2] = blue * shade + scratch * 34 * paleness, albedo[offset + 3] = 255;
    let gloss = smoothRamp(0.58, 0.8, patches[pixel]);
    orm[offset] = wear[pixel] * 255, orm[offset + 1] = (0.56 - paleness * 0.1 - gloss * 0.18 + fleck * 0.06 - scratch * 0.2 + (mottle[pixel] - 0.5) * 0.14) * 255, orm[offset + 2] = 0, orm[offset + 3] = 255;
    let rimMid = 4 * softDark[pixel] * (1 - softDark[pixel]), rimDark = 4 * softLight[pixel] * (1 - softLight[pixel]), rimLight = 4 * midMask[pixel] * (1 - midMask[pixel]);
    heights[pixel] = 0.02 * (softDark[pixel] + softLight[pixel] + midMask[pixel]) + 0.03 * (rimMid * rimMid + rimDark * rimDark + rimLight * rimLight) - 0.045 * smoothRamp(wearEdge - 0.05, wearEdge + 0.02, wear[pixel]) - 0.022 * scratch + fleck * 6e-3;
  }
  return bakeNormalMap(heights, size, 2.2 / (2 * mmPerPixel), maps.nrm, 13), { N: size, tile: 0.24, ...maps };
}
function paintTigerStripeCamo(size = 1024) {
  let mmPerPixel = 300 / size, maps = makeTextureBuffers(size), { alb: albedo, orm: orm } = maps, warpA = fbmCapped(size, 2, 2, 3, 401), warpB = fbmCapped(size, 3, 2, 3, 402), ragged = new Float32Array(size * size);
  addGradientNoise(ragged, size, 3, 96, 412, 0.32), addGradientNoise(ragged, size, 7, 210, 413, 0.16);
  for (let i = 0; i < ragged.length; i++) ragged[i] += 0.5;
  let broadStripes = warpField(fbmCapped(size, 3, 9, 4, 403, 0.5, 512), size, warpA, warpB, 120, ragged, 40), thinStripes = warpField(fbmCapped(size, 6, 21, 4, 404, 0.5, 512), size, warpB, warpA, 170, ragged, 50), fine = new Float32Array(size * size);
  addGradientNoise(fine, size, 9, 240, 405, 0.55), addGradientNoise(fine, size, 21, 480, 406, 0.45);
  let mottle = fbmCapped(size, 4, 4, 3, 407), patches = fbmCapped(size, 2, 3, 3, 408), grain = randomField(size, 409), scratches = getWearMasks(size).S, wear = makeWearMask(size, 410, patches, 0.945), broadLevel = percentile(broadStripes, 0.42), thinLevel = percentile(thinStripes, 0.68), heights = new Float32Array(size * size), wearEdge = 1 - PAINT_DEPTH, TAN = [126, 112, 80], OLIVE = [68, 75, 44], BLACK = [21, 21, 20];
  for (let pixel = 0, offset = 0; pixel < heights.length; pixel++, offset += 4) {
    let fray = fine[pixel], fleck = grain[pixel] - 0.5, scratch = scratches[pixel], olive = smoothRamp(broadLevel - 3e-3, broadLevel + 6e-3, broadStripes[pixel] + fray * 0.012), thinSigned = thinStripes[pixel] - thinLevel + fray * 0.012, thinMask = smoothRamp(-3e-3, 5e-3, thinSigned), halo = thinMask * (1 - smoothRamp(0, 0.06, thinSigned)), feather = halo * saturate(-fray * 3.2 - 0.3), black = thinMask * (1 - 0.85 * feather), red = TAN[0] + (OLIVE[0] - TAN[0]) * olive, greenLevel = TAN[1] + (OLIVE[1] - TAN[1]) * olive, blue = TAN[2] + (OLIVE[2] - TAN[2]) * olive;
    red += (BLACK[0] - red) * black, greenLevel += (BLACK[1] - greenLevel) * black, blue += (BLACK[2] - blue) * black;
    let shade = 0.93 + 0.14 * mottle[pixel] + fleck * 0.04 + fray * 0.07 * (olive + black);
    albedo[offset] = red * shade + scratch * 24, albedo[offset + 1] = greenLevel * shade + scratch * 23, albedo[offset + 2] = blue * shade + scratch * 19, albedo[offset + 3] = 255;
    let gloss = smoothRamp(0.58, 0.8, patches[pixel]), roughness = 0.66 - olive * 0.1 - black * 0.26 + fray * 0.22 * (0.5 * olive + black) - gloss * 0.16 + fleck * 0.05 - scratch * 0.2;
    orm[offset] = wear[pixel] * 255, orm[offset + 1] = roughness * 255, orm[offset + 2] = 0, orm[offset + 3] = 255, heights[pixel] = (0.02 * olive + 0.05 * black) * (0.8 + fray * 1.1) + fleck * 6e-3 - 0.05 * smoothRamp(wearEdge - 0.05, wearEdge + 0.02, wear[pixel]) - 0.022 * scratch;
  }
  return bakeNormalMap(heights, size, 2 / (2 * mmPerPixel), maps.nrm, 14), { N: size, tile: 0.3, ...maps };
}
function paintTopoCamo(size = 1024) {
  let mmPerPixel = 200 / size, maps = makeTextureBuffers(size), { alb: albedo, orm: orm } = maps, elevation = fbmField(size, 3, 3, 3, 501, 0.4), mottle = fbmCapped(size, 4, 4, 3, 502), patches = fbmCapped(size, 2, 3, 3, 503), grain = randomField(size, 504), scratches = getWearMasks(size).S, wear = makeWearMask(size, 505, patches, 0.93), slope = new Float32Array(size * size);
  for (let row = 0, index = 0; row < size; row++) {
    let belowStart = (row < size - 1 ? row + 1 : 0) * size, aboveStart = (row ? row - 1 : size - 1) * size, rowStart = row * size;
    for (let column = 0; column < size; column++, index++) {
      let slopeX = (elevation[rowStart + (column < size - 1 ? column + 1 : 0)] - elevation[rowStart + (column ? column - 1 : size - 1)]) * 0.5, slopeY = (elevation[belowStart + column] - elevation[aboveStart + column]) * 0.5;
      slope[index] = Math.sqrt(slopeX * slopeX + slopeY * slopeY);
    }
  }
  let medianSlope = percentile(slope, 0.5), levels = Math.max(4, Math.round(1 / (5.5 / mmPerPixel * medianSlope))), minSlope = medianSlope * 0.22, floor = percentile(elevation, 0.03), scale = 1 / (percentile(elevation, 0.97) - floor), lines = new Float32Array(size * size);
  for (let i = 0; i < lines.length; i++) {
    let level = elevation[i] * levels, nearest = Math.round(level), distance = Math.abs(level - nearest) / (levels * (slope[i] > minSlope ? slope[i] : minSlope)), halfWidth = (nearest % 5 === 0 ? 0.42 : 0.2) / mmPerPixel;
    lines[i] = 1 - smoothRamp(halfWidth - 0.6, halfWidth + 0.6, distance);
  }
  let softLines = smoothField(lines, size, 1), heights = new Float32Array(size * size), wearEdge = 1 - PAINT_DEPTH, hexCell = size / 8, pixel = 0, offset = 0;
  for (let row = 0; row < size; row++) for (let column = 0; column < size; column++, pixel++, offset += 4) {
    let line = lines[pixel], fleck = grain[pixel] - 0.5, scratch = scratches[pixel], cellX = Math.abs((column + hexCell / 2) % hexCell - hexCell / 2), cellY = Math.abs((row + hexCell / 2) % hexCell - hexCell / 2), cross = cellX < 7 && cellY < 0.9 || cellY < 7 && cellX < 0.9 ? 1 : 0, seam = Math.max(1 - smoothRamp(0.4, 1.3, Math.min(cellX, cellY)), cross) * (1 - line), dot = saturate((elevation[pixel] - floor) * scale), shade = (0.72 + 0.62 * dot * dot) * (0.92 + 0.16 * mottle[pixel]) + fleck * 0.08, paintShade = 0.9 + 0.14 * mottle[pixel] + fleck * 0.05;
    albedo[offset] = lerp(19 * shade, 194 * paintShade, line) + scratch * 24, albedo[offset + 1] = lerp(20 * shade, 90 * paintShade, line) + scratch * 22, albedo[offset + 2] = lerp(24 * shade, 22 * paintShade, line) + scratch * 20, albedo[offset + 3] = 255;
    let gloss = smoothRamp(0.58, 0.8, patches[pixel]);
    orm[offset] = wear[pixel] * 255, orm[offset + 1] = (lerp(0.72 - seam * 0.34, 0.3, line) - gloss * 0.2 * (1 - line) + fleck * 0.06 - scratch * 0.2) * 255, orm[offset + 2] = 0, orm[offset + 3] = 255, heights[pixel] = 0.034 * softLines[pixel] + 8e-3 * seam + fleck * 6e-3 * (1 - line) - 0.045 * smoothRamp(wearEdge - 0.05, wearEdge + 0.02, wear[pixel]) - 0.022 * scratch;
  }
  return bakeNormalMap(heights, size, 2 / (2 * mmPerPixel), maps.nrm, 15), { N: size, tile: 0.2, ...maps };
}
function paintCarbonWeave(size = 1024) {
  let mmPerPixel = 96 / size, towPixels = size / 48, maps = makeTextureBuffers(size), { alb: albedo, orm: orm } = maps, warpX = fbmCapped(size, 2, 2, 2, 601), warpY = fbmCapped(size, 2, 2, 2, 602), mottle = fbmCapped(size, 3, 3, 2, 603), grain = randomField(size, 604), random = makeCamoRandom(605), STRANDS = 16, towShade = new Float32Array(48 * 2), strandShade = new Float32Array(48 * 2 * STRANDS);
  for (let i = 0; i < towShade.length; i++) towShade[i] = random();
  for (let i = 0; i < strandShade.length; i++) strandShade[i] = random();
  let heights = new Float32Array(size * size), anisotropy = new Uint8ClampedArray(size * size * 4), pixel = 0, offset = 0;
  for (let row = 0; row < size; row++) for (let column = 0; column < size; column++, pixel++, offset += 4) {
    let towU = (column + (warpX[pixel] - 0.5) * towPixels * 1.3) / towPixels + 48, towV = (row + (warpY[pixel] - 0.5) * towPixels * 1.3) / towPixels + 48, cellU = Math.floor(towU), cellV = Math.floor(towV), fracU = towU - cellU, fracV = towV - cellV, phase = ((cellU - cellV) % 4 + 4) % 4, across, along, tow;
    phase < 2 ? (across = fracU, along = 1 - phase + fracV, tow = cellU % 48) : (across = fracV, along = phase - 2 + fracU, tow = 48 + cellV % 48);
    let side = Math.abs(across * 2 - 1), sideSq = side * side, crown = 1 - sideSq * sideSq, rise = Math.sin(Math.PI * along * 0.5), lift = 0.5 + 0.5 * rise, strandAt = across * (STRANDS - 1), strand = Math.floor(strandAt), strandBlend = strandAt - strand, strandBase = tow * STRANDS + strand, strandValue = strandShade[strandBase] + (strandShade[strandBase + (strand < STRANDS - 1 ? 1 : 0)] - strandShade[strandBase]) * strandBlend;
    heights[pixel] = 0.11 * crown * lift + 0.02 * (strandValue - 0.5) * crown + (grain[pixel] - 0.5) * 4e-3;
    let edgeShade = sideSq * sideSq * sideSq * sideSq, shade = (0.45 + 0.55 * lift) * (1 - 0.8 * edgeShade) * (0.84 + 0.32 * towShade[tow]) * (0.9 + 0.2 * mottle[pixel]), sheen = 0.88 + 0.24 * strandValue;
    albedo[offset] = 70 * shade * sheen, albedo[offset + 1] = 72 * shade * sheen, albedo[offset + 2] = 78 * shade * sheen, albedo[offset + 3] = 255, orm[offset] = 0, orm[offset + 1] = (0.34 + edgeShade * 0.3 + (strandValue - 0.5) * 0.12) * 255, orm[offset + 2] = 255, orm[offset + 3] = 255, phase < 2 ? (anisotropy[offset] = 255, anisotropy[offset + 1] = 128) : (anisotropy[offset] = 128, anisotropy[offset + 1] = 255), anisotropy[offset + 2] = 255 * crown * (0.75 + 0.25 * lift), anisotropy[offset + 3] = 255;
  }
  return bakeNormalMap(heights, size, 1.3 / (2 * mmPerPixel), maps.nrm, 16), { N: size, tile: 0.096, ...maps, ani: anisotropy };
}
function paintDamascus(size = 1024) {
  let mmPerPixel = 200 / size, maps = makeTextureBuffers(size), { alb: albedo, orm: orm } = maps, warpA = fbmCapped(size, 2, 2, 3, 701), warpB = fbmCapped(size, 2, 3, 3, 702), warped = warpField(fbmField(size, 2, 3, 4, 703, 0.48), size, warpA, warpB, 150), patches = fbmCapped(size, 5, 9, 2, 704), grain = randomField(size, 705), mottle = fbmCapped(size, 3, 3, 3, 706), scratches = getWearMasks(size).S, layers = 38, tilt = 19, phase = new Float32Array(size * size);
  for (let row = 0, index = 0; row < size; row++) {
    let lean = tilt * row / size;
    for (let column = 0; column < size; column++, index++) phase[index] = layers * warped[index] + lean;
  }
  let heights = new Float32Array(size * size), random = makeCamoRandom(708), layerShade = new Float32Array(256);
  for (let i = 0; i < 256; i++) layerShade[i] = random();
  let pixel = 0, offset = 0;
  for (let row = 0; row < size; row++) {
    let belowStart = (row < size - 1 ? row + 1 : 0) * size, aboveStart = (row ? row - 1 : size - 1) * size, rowStart = row * size;
    for (let column = 0; column < size; column++, pixel++, offset += 4) {
      let slopeX = (phase[rowStart + (column < size - 1 ? column + 1 : 0)] - phase[rowStart + (column ? column - 1 : size - 1)]) * 0.5, slopeY = phase[belowStart + column] - phase[aboveStart + column];
      (row === 0 || row === size - 1) && (slopeY += tilt), slopeY *= 0.5;
      let gradient = Math.sqrt(slopeX * slopeX + slopeY * slopeY) * CAMO_TURN, layer = phase[pixel], jitter = (patches[pixel] - 0.5) * 1.1, wave = Math.sin(CAMO_TURN * layer) + jitter + 0.4 * Math.sin(CAMO_TURN * 2 * layer + 1.3), softness = Math.max(0.02, gradient * 1.1), bright = smoothRamp(-softness, softness, wave), fade = smoothRamp(0.5, 1.6, gradient);
      bright = bright + (0.55 - bright) * fade;
      let band = layerShade[Math.floor(layer) & 255], fleck = grain[pixel] - 0.5, scratch = scratches[pixel] * 0.5, shade = 0.9 + 0.16 * mottle[pixel], tone = 0.84 + 0.32 * band, red = (122 + band * 10) * tone, greenLevel = (117 + band * 4) * tone, blue = (112 - band * 8 + 8) * tone;
      albedo[offset] = lerp(red, 200 * shade, bright) + scratch * 60 * (1 - bright), albedo[offset + 1] = lerp(greenLevel, 197 * shade, bright) + scratch * 60 * (1 - bright), albedo[offset + 2] = lerp(blue, 190 * shade, bright) + scratch * 60 * (1 - bright), albedo[offset + 3] = 255, orm[offset] = scratch * 0.5 * 255, orm[offset + 1] = (lerp(0.5 + fleck * 0.16, 0.19 + fleck * 0.04, bright) + scratch * 0.1 * bright - scratch * 0.12 * (1 - bright)) * 255, orm[offset + 2] = 255, orm[offset + 3] = 255, heights[pixel] = 0.05 * bright + (1 - bright) * fleck * 0.014 - 0.012 * scratch;
    }
  }
  return bakeNormalMap(smoothField(heights, size, 1), size, 1.5 / (2 * mmPerPixel), maps.nrm, 17), { N: size, tile: 0.2, ...maps };
}
function paintGoldCamo(size = 2048) {
  let mmPerPixel = 180 / size, pixelsPerMm = 1 / mmPerPixel, maps = makeTextureBuffers(size), { alb: albedo, orm: orm } = maps, random = makeCamoRandom(8088), ctx = makeBlackContext(size);
  ctx.lineCap = "round", ctx.lineJoin = "round";
  let fillRaised = (outline) => {
    ctx.globalCompositeOperation = "source-over", outline > 0 && (ctx.strokeStyle = raised ? "rgb(0,0,255)" : "#000", ctx.lineWidth = outline * 2, ctx.stroke()), ctx.fillStyle = raised ? "rgb(255,0,255)" : "rgb(255,0,0)", ctx.fill();
  }, engrave = (width) => {
    ctx.globalCompositeOperation = "lighter", ctx.strokeStyle = "rgb(0,255,0)", ctx.lineWidth = width, ctx.stroke();
  }, hairline = 0.17 * pixelsPerMm, taken = [], raised = false, isFree = (px, py, radius) => {
    for (let other of taken) {
      let gapX = Math.abs(px - other[0]), gapY = Math.abs(py - other[1]);
      if (gapX > size / 2 && (gapX = size - gapX), gapY > size / 2 && (gapY = size - gapY), gapX * gapX + gapY * gapY < (radius + other[2]) * (radius + other[2])) return false;
    }
    return true;
  }, medals = [[size * 0.27, size * 0.3, 15.5 * pixelsPerMm], [size * 0.77, size * 0.8, 15.5 * pixelsPerMm]];
  for (let medal of medals) taken.push([medal[0], medal[1], medal[2] * 1.05]);
  let drawMedal = (px, py, radius) => {
    drawWrapped(ctx, size, px, py, radius * 1.1, () => {
      ctx.save(), ctx.translate(px, py), ctx.globalCompositeOperation = "multiply", ctx.fillStyle = "rgb(0,0,255)", ctx.beginPath(), ctx.arc(0, 0, radius * 1.035, 0, CAMO_TURN), ctx.fill(), ctx.globalCompositeOperation = "lighter", ctx.fillStyle = "rgb(0,0,255)", ctx.beginPath(), ctx.arc(0, 0, radius * 0.985, 0, CAMO_TURN), ctx.fill(), ctx.beginPath(), ctx.arc(0, 0, radius, 0, CAMO_TURN), ctx.arc(0, 0, radius * 0.925, 0, CAMO_TURN, true), fillRaised(hairline * 0.5);
      let beads = 46;
      for (let i = 0; i < beads; i++) {
        let angle = i / beads * CAMO_TURN;
        ctx.beginPath(), ctx.arc(Math.cos(angle) * radius * 0.868, Math.sin(angle) * radius * 0.868, radius * 0.036, 0, CAMO_TURN), fillRaised(0);
      }
      ctx.beginPath(), ctx.arc(0, 0, radius * 0.812, 0, CAMO_TURN), ctx.arc(0, 0, radius * 0.785, 0, CAMO_TURN, true), fillRaised(0);
      let spokes = 16;
      for (let i = 0; i < spokes * 2; i++) {
        let angle = i / (spokes * 2) * CAMO_TURN, isLong = i % 2 === 0, inner = radius * 0.25, outer = radius * (isLong ? 0.765 : 0.54), barb = radius * (isLong ? 0.052 : 0.036);
        ctx.save(), ctx.rotate(angle), ctx.beginPath(), ctx.moveTo(inner, -barb), ctx.lineTo(outer, 0), ctx.lineTo(inner, barb), ctx.closePath(), fillRaised(0), isLong && (ctx.beginPath(), ctx.moveTo(inner * 1.15, 0), ctx.lineTo(outer * 0.9, 0), engrave(0.12 * pixelsPerMm)), ctx.restore();
      }
      ctx.beginPath(), ctx.arc(0, 0, radius * 0.24, 0, CAMO_TURN), fillRaised(hairline * 0.6), ctx.beginPath(), ctx.arc(0, 0, radius * 0.165, 0, CAMO_TURN), engrave(0.2 * pixelsPerMm), ctx.beginPath(), ctx.arc(0, 0, radius * 0.963, 0, CAMO_TURN), engrave(0.16 * pixelsPerMm), ctx.restore();
    });
  }, CURL_TURNS = 1.6, LEAF_START = 1 / CURL_TURNS, curls = [];
  for (let [leafSize, tries] of [[10.5, 500], [8.6, 800], [7, 1200], [5.6, 2e3], [4.4, 3e3], [3.4, 4500], [2.7, 5e3]]) for (let i = 0; i < tries; i++) {
    let radius = leafSize * (0.93 + 0.14 * random()) * pixelsPerMm, px = random() * size, py = random() * size;
    if (!isFree(px, py, radius * 0.8)) continue;
    let clearance = 1e9, angle = random() * CAMO_TURN;
    for (let other of taken) {
      let gapX = other[0] - px, gapY = other[1] - py;
      gapX > size / 2 ? gapX -= size : gapX < -size / 2 && (gapX += size), gapY > size / 2 ? gapY -= size : gapY < -size / 2 && (gapY += size);
      let gap = Math.hypot(gapX, gapY) - other[2];
      gap < clearance && (clearance = gap, angle = Math.atan2(gapY, gapX));
    }
    let hand = curls.length % 2 ? 1 : -1;
    taken.push([px, py, radius]), curls.push({ x: px, y: py, R0: radius, hand: hand, a0: angle + hand * 2 });
  }
  let curlShape = (curl) => {
    let { R0: radius, hand: hand, a0: startAngle } = curl, outerRadius = radius * 0.8, radiusAt = (at) => at < 0 ? outerRadius * (1 - at * 1.5) : outerRadius * (0.9 * Math.pow(1 - at, 0.82) + 0.1);
    return { rad: radiusAt, wid: (at) => radius * (at < 0 ? 0.082 * Math.pow(Math.max(0, 1 + at / 0.2), 0.8) : 0.082 - 0.04 * at), pt: (at) => {
      let angle = startAngle + hand * at * CURL_TURNS * CAMO_TURN, radius = radiusAt(at);
      return [Math.cos(angle) * radius, Math.sin(angle) * radius, angle, radius];
    } };
  };
  for (let curl of curls) {
    let { wid: widthAt, pt: pointAt } = curlShape(curl), steps = 84;
    drawWrapped(ctx, size, curl.x, curl.y, curl.R0 * 1.25, () => {
      ctx.save(), ctx.translate(curl.x, curl.y);
      let outer = [], inner = [];
      for (let i = -17; i <= steps; i++) {
        let at = i / steps, point = pointAt(at), width = Math.max(0.2, widthAt(at)), nx = Math.cos(point[2]), ny = Math.sin(point[2]);
        outer.push([point[0] + nx * width, point[1] + ny * width]), inner.push([point[0] - nx * width, point[1] - ny * width]);
      }
      ctx.beginPath(), outer.forEach((point, index) => index ? ctx.lineTo(point[0], point[1]) : ctx.moveTo(point[0], point[1]));
      for (let i = inner.length - 1; i >= 0; i--) ctx.lineTo(inner[i][0], inner[i][1]);
      ctx.closePath(), fillRaised(hairline);
      let tip = pointAt(1);
      ctx.beginPath(), ctx.arc(tip[0], tip[1], curl.R0 * 0.115, 0, CAMO_TURN), fillRaised(hairline), ctx.beginPath();
      for (let i = -6; i < steps - 8; i++) {
        let point = pointAt(i / steps);
        i === -6 ? ctx.moveTo(point[0], point[1]) : ctx.lineTo(point[0], point[1]);
      }
      engrave(0.13 * pixelsPerMm), ctx.restore();
    });
  }
  for (let curl of curls) {
    let { rad: radiusAt, wid: widthAt, pt: pointAt } = curlShape(curl), { R0: curlSize, hand: hand } = curl, isSmall = curlSize < 4.6 * pixelsPerMm, leafCount = Math.round((isSmall ? 9 : 13) + curlSize / (1.6 * pixelsPerMm));
    drawWrapped(ctx, size, curl.x, curl.y, curlSize * 1.25, () => {
      ctx.save(), ctx.translate(curl.x, curl.y);
      for (let i = 0; i < leafCount; i++) {
        let at = -0.06 + (i + 0.5) / leafCount * 0.92, point = pointAt(at), width = widthAt(at), room = (at < LEAF_START ? curlSize * 1.2 : radiusAt(at - LEAF_START) - widthAt(at - LEAF_START) * 1.2) - point[3] - width;
        if (room < curlSize * 0.07) continue;
        let tilt = 0.92, leafLength = Math.min(room / Math.cos(tilt) * 0.98, curlSize * 0.62) * (0.9 + 0.2 * random()), leafWidth = Math.min(leafLength * 0.56, curlSize * 0.3);
        if (ctx.save(), ctx.translate(point[0] + Math.cos(point[2]) * width * 0.7, point[1] + Math.sin(point[2]) * width * 0.7), ctx.rotate(point[2] - hand * tilt), hand > 0 && ctx.scale(1, -1), ctx.beginPath(), ctx.moveTo(0, leafWidth * 0.28), ctx.bezierCurveTo(leafLength * 0.22, leafWidth * 0.62, leafLength * 0.72, leafWidth * 0.5, leafLength, -leafWidth * 0.28), ctx.bezierCurveTo(leafLength * 0.82, -leafWidth * 0.2, leafLength * 0.6, -leafWidth * 0.6, leafLength * 0.3, -leafWidth * 0.52), ctx.bezierCurveTo(leafLength * 0.12, -leafWidth * 0.46, 0, -leafWidth * 0.3, 0, leafWidth * 0.28), fillRaised(hairline), leafLength > 1.3 * pixelsPerMm && (ctx.beginPath(), ctx.moveTo(leafLength * 0.06, 0), ctx.quadraticCurveTo(leafLength * 0.5, leafWidth * 0.16, leafLength * 0.9, -leafWidth * 0.2), engrave(0.12 * pixelsPerMm)), leafLength > 2.6 * pixelsPerMm) for (let vein = 1; vein <= 2; vein++) {
          let at = 0.22 + vein * 0.2;
          ctx.beginPath(), ctx.moveTo(leafLength * at, leafWidth * 0.05), ctx.quadraticCurveTo(leafLength * (at + 0.1), -leafWidth * 0.2, leafLength * (at + 0.05), -leafWidth * 0.4), engrave(0.09 * pixelsPerMm);
        }
        ctx.restore();
      }
      ctx.restore();
    });
  }
  for (let i = 0; i < 4200; i++) {
    let radius = random.range(0.36, 0.62) * pixelsPerMm, px = random() * size, py = random() * size;
    isFree(px, py, radius + 0.5 * pixelsPerMm) && (taken.push([px, py, radius + 0.4 * pixelsPerMm]), drawWrapped(ctx, size, px, py, radius + hairline, () => {
      ctx.beginPath(), ctx.arc(px, py, radius, 0, CAMO_TURN), fillRaised(0);
    }));
  }
  raised = true;
  for (let medal of medals) drawMedal(medal[0], medal[1], medal[2]);
  let pixels = ctx.getImageData(0, 0, size, size).data, count = size * size, coverage = new Float32Array(count);
  for (let i = 0, at = 0; i < count; i++, at += 4) coverage[i] = pixels[at] * (1 / 255);
  let blurred = boxBlur(coverage, size, 2, 2), half = size >> 1, small = new Float32Array(half * half);
  for (let row = 0; row < half; row++) for (let column = 0; column < half; column++) {
    let at = row * 2 * size + column * 2;
    small[row * half + column] = (coverage[at] + coverage[at + 1] + coverage[at + size] + coverage[at + size + 1]) * 0.25;
  }
  let wide = upscaleField(boxBlur(small, half, 4, 2), half, size), grain = randomField(size, 801), mottle = fbmCapped(size, 3, 3, 3, 802), polish = upscaleField(getWearMasks(half).S, half, size), heights = new Float32Array(count);
  for (let pixel = 0, offset = 0; pixel < count; pixel++, offset += 4) {
    let raised = coverage[pixel], blur = blurred[pixel], wideBlur = wide[pixel], engraved = pixels[offset + 1] * (1 / 255) * raised, speck = grain[pixel] - 0.5, scratch = polish[pixel] * 0.45, relief = smoothRamp(0.3, 0.92, blur) * 0.55 + smoothRamp(0.35, 1, wideBlur) * 0.45, recess = 1 - smoothRamp(0.12, 0.5, blur), isMedal = pixels[offset + 2] > 128 ? 1 : 0;
    heights[pixel] = 0.17 * relief - 0.06 * engraved + recess * speck * (isMedal ? 0.035 : 0.085) - 5e-3 * scratch * raised;
    let edge = 4 * blur * (1 - blur), tarnish = saturate(recess * 0.7 + edge * 0.3 + engraved * 0.8), shade = 0.95 + 0.1 * mottle[pixel];
    albedo[offset] = lerp(250 * shade, 146, tarnish) - speck * 26 * recess, albedo[offset + 1] = lerp(203 * shade, 98, tarnish) - speck * 20 * recess, albedo[offset + 2] = lerp(108 * shade, 36, tarnish) - speck * 8 * recess, albedo[offset + 3] = 255;
    let roughness = lerp(0.12 + (mottle[pixel] - 0.5) * 0.1 + scratch * 0.3, 0.5 + speck * 0.22, saturate(recess + engraved * 0.85));
    orm[offset] = 0, orm[offset + 1] = roughness * 255, orm[offset + 2] = 255, orm[offset + 3] = 255;
  }
  return bakeNormalMap(heights, size, 1.2 / (2 * mmPerPixel), maps.nrm, 18), { N: size, tile: 0.18, ...maps };
}
function paintObsidianCamo(size = 1024) {
  let mmPerPixel = 200 / size, maps = makeTextureBuffers(size), { alb: albedo, orm: orm } = maps, half = size >> 1, pixelScale = mmPerPixel * 2, cells = buildCellPattern(half, 13, 901, 0.9, 20), random = makeCamoRandom(902), cellCount = cells.cells, tiltX = new Float32Array(cellCount), tiltY = new Float32Array(cellCount), bevel = new Float32Array(cellCount), originX = new Float32Array(cellCount), originY = new Float32Array(cellCount), ripple = new Float32Array(cellCount), glow = new Float32Array(cellCount), tone = new Float32Array(cellCount);
  for (let i = 0; i < cellCount; i++) {
    let angle = random() * CAMO_TURN, amount = 0.015 + 0.05 * random();
    tiltX[i] = Math.cos(angle) * amount, tiltY[i] = Math.sin(angle) * amount, bevel[i] = (random() < 0.8 ? 1 : -0.6) * (0.012 + 0.022 * random());
    let heading = random() * CAMO_TURN, distance = 13 + 9 * random();
    originX[i] = Math.cos(heading) * distance, originY[i] = Math.sin(heading) * distance, ripple[i] = random() < 0.55 ? 2.4 + 2.6 * random() : 0, glow[i] = random() < 0.08 ? 0.16 + 0.2 * random() : 0, tone[i] = random();
  }
  let slopeX = new Float32Array(half * half), slopeY = new Float32Array(half * half), glowMap = new Float32Array(half * half), toneMap = new Float32Array(half * half);
  for (let at = 0; at < slopeX.length; at++) {
    let cell = cells.id[at], offsetX = cells.vx[at] * pixelScale, offsetY = cells.vy[at] * pixelScale, fromX = offsetX - originX[cell], fromY = offsetY - originY[cell], distance = Math.hypot(fromX, fromY) + 1e-3, wave = ripple[cell] ? Math.sin(distance * CAMO_TURN / ripple[cell]) * 0.2 * Math.exp(-distance * 0.085) : 0;
    slopeX[at] = tiltX[cell] + offsetX * bevel[cell] + fromX / distance * wave, slopeY[at] = tiltY[cell] + offsetY * bevel[cell] + fromY / distance * wave, glowMap[at] = glow[cell], toneMap[at] = tone[cell];
  }
  let fullSlopeX = upscaleField(slopeX, half, size), fullSlopeY = upscaleField(slopeY, half, size), fullGlow = upscaleField(glowMap, half, size), fullTone = upscaleField(toneMap, half, size), edges = upscaleField(cells.edge, half, size), cracks = upscaleField(cells.crack, half, size), noiseA = fbmCapped(size, 2, 2, 3, 903), noiseB = fbmCapped(size, 2, 2, 2, 904), noiseC = fbmCapped(size, 9, 9, 2, 905), grain = randomField(size, 906), noiseD = fbmCapped(size, 4, 4, 3, 907), emissive = new Uint8ClampedArray(size * size * 4), heights = new Float32Array(size * size), lowLevel = percentile(noiseA, 0.22), highLevel = percentile(noiseA, 0.75), floor = percentile(noiseB, 0.01), scale = 1 / (percentile(noiseB, 0.99) - floor);
  for (let i = 0, offset = 0; i < heights.length; i++, offset += 4) {
    let crackAt = cracks[i] * pixelScale, edgeAt = edges[i] * pixelScale, speck = grain[i] - 0.5, crackWidth = 0.2 + 0.6 * noiseC[i] * noiseC[i], core = 1 - smoothRamp(crackWidth * 0.55, crackWidth * 1.25, crackAt), rim = 1 - smoothRamp(crackWidth, crackWidth + 0.8, crackAt), lip = 1 - smoothRamp(0, 0.35, edgeAt), hotness = smoothRamp(lowLevel, highLevel, noiseA[i]), ember = (1 - smoothRamp(crackWidth * 0.15, crackWidth * 0.95, crackAt)) * (0.25 + 0.75 * hotness), halo = crackAt < 6 ? Math.exp(-crackAt / 0.9) * hotness * 0.12 : 0;
    heights[i] = -0.4 * core - 0.05 * rim + 0.012 * lip;
    let tone = fullTone[i], sheen = 0.8 + 0.4 * noiseD[i], glow = fullGlow[i], red = (9 + tone * 7 + glow * 26) * sheen, green = (9 + tone * 2 + glow * 25) * sheen, blue = (11 - tone * 3 + glow * 26) * sheen;
    albedo[offset] = lerp(red, 30, core * 0.6) + speck * 2, albedo[offset + 1] = lerp(green, 22, core * 0.6) + speck * 2, albedo[offset + 2] = lerp(blue, 18, core * 0.6) + speck * 2, albedo[offset + 3] = 255, orm[offset] = 0, orm[offset + 1] = (0.055 + glow + core * 0.6 + lip * 0.08 + speck * 0.025) * 255, orm[offset + 2] = 0, orm[offset + 3] = 255, emissive[offset] = 255 * saturate(ember * 1.2 + halo * 2.2), emissive[offset + 1] = 255 * saturate(ember * ember * 0.6 + halo * 0.3), emissive[offset + 2] = 255 * saturate(ember * ember * ember * 0.2), emissive[offset + 3] = saturate((noiseB[i] - floor) * scale) * 255;
    let keep = 1 - core;
    fullSlopeX[i] *= keep, fullSlopeY[i] *= keep;
  }
  return bakeNormalMap(heights, size, 1.2 / (2 * mmPerPixel), maps.nrm, 19, fullSlopeX, fullSlopeY), { N: size, tile: 0.2, ...maps, emi: emissive };
}
var CAMO_PAINTERS = { dune: paintDuneCamo, timberline: paintTimberlineCamo, fracture: paintFractureCamo, tigerstripe: paintTigerStripeCamo, topo: paintTopoCamo, carbon: paintCarbonWeave, damascus: paintDamascus, gold: paintGoldCamo, obsidian: paintObsidianCamo };
var camoPaintMs = {}, PART_LOOKS = { metal: { detail: "spray", dN: 0.26, dR: 0.1, under: 3421242, underRM: [0.42, 0.65], bare: 11119794, bareRM: [0.42, 1], bareK: 0.86, edgeMul: 1, roughAdd: 0, metalMul: 1 }, polymer: { detail: "grain", dN: 0.5, dR: 0.12, under: 2828840, underRM: [0.55, 0], bare: 2828840, bareRM: [0.55, 0], bareK: 0, edgeMul: 0.8, roughAdd: 0.05, metalMul: 0.6 }, furniture: { detail: "stipple", dN: 0.9, dR: 0.14, under: 2039325, underRM: [0.66, 0], bare: 2039325, bareRM: [0.66, 0], bareK: 0, edgeMul: 0.7, roughAdd: 0.09, metalMul: 0.45 } }, CAMO_SPECS = { dune: { span: 0.062, at: [0.5, 0.5], all: { wear: [0.1, 0.34] } }, timberline: { span: 0.15, at: [0.42, 0.5], all: { wear: [0.1, 0.42] } }, fracture: { span: 0.105, at: [0.5, 0.5], all: { wear: [0.1, 0.3] } }, tigerstripe: { span: 0.125, at: [0.5, 0.5], all: { wear: [0.1, 0.34] } }, topo: { span: 0.075, at: [0.5, 0.5], all: { wear: [0.1, 0.3] } }, carbon: { span: 0.036, at: [0.5, 0.5], physical: true, all: { wear: [0, 0], clearcoat: 1, clearcoatRoughness: 0.035, dN: 0, dR: 0, anisotropy: 0.8 }, polymer: { clearcoat: 0.8, clearcoatRoughness: 0.09, dN: 0.16, dR: 0.06, metalMul: 1, roughAdd: 0.04 }, furniture: { clearcoat: 0.5, clearcoatRoughness: 0.2, dN: 0.5, dR: 0.1, metalMul: 1, roughAdd: 0.1 } }, damascus: { span: 0.075, at: [0.5, 0.5], all: { wear: [0.06, 0.3], under: 12172221, underRM: [0.26, 1], bareK: 0 }, metal: { detail: "hairline", dN: 0.12, dR: 0.1 }, polymer: { metalMul: 0.95, roughAdd: 0.05, dN: 0.34 }, furniture: { metalMul: 0.92, roughAdd: 0.09, dN: 0.6 } }, gold: { span: 0.066, at: [0.27, 0.3], all: { wear: [0, 0] }, metal: { detail: "hairline", dN: 0.07, dR: 0.16 }, polymer: { metalMul: 0.97, roughAdd: 0.05, dN: 0.26 }, furniture: { metalMul: 0.95, roughAdd: 0.09, dN: 0.36 } }, obsidian: { span: 0.085, at: [0.5, 0.5], physical: true, emissive: 4.6, all: { wear: [0, 0], ior: 2 }, metal: { detail: "hairline", dN: 0.04, dR: 0.05 }, polymer: { roughAdd: 0.2, dN: 0.12, ior: 1.7 }, furniture: { roughAdd: 0.3, dN: 0.4, ior: 1.6 } } }, camoSpec = (camo, part) => ({ ...PART_LOOKS[part], ...CAMO_SPECS[camo].all || {}, ...CAMO_SPECS[camo][part] || {} }), camoCache = /* @__PURE__ */ new Map(), lastRawCamo = null;
function getCamoEntry(camo) {
  let entry = camoCache.get(camo);
  return entry || camoCache.set(camo, entry = {}), entry;
}
function getRawCamo(camo) {
  let entry = getCamoEntry(camo);
  if (!entry.raw) {
    let started = performance.now();
    if (entry.raw = CAMO_PAINTERS[camo](256), camoPaintMs[camo] = performance.now() - started, entry.N = entry.raw.N, entry.tile = entry.raw.tile, getCamoCrop(camo), !entry.tex) {
      if (lastRawCamo && lastRawCamo !== camo) {
        let previous = camoCache.get(lastRawCamo);
        previous && !previous.tex && (previous.raw = null);
      }
      lastRawCamo = camo;
    }
  }
  return entry.raw;
}
function getCamoCrop(camo) {
  let entry = getCamoEntry(camo);
  if (entry.crop) return entry.crop;
  let raw = camo === "factory" ? paintFactoryCrop() : getRawCamo(camo);
  if (entry.crop) return entry.crop;
  let spec = CAMO_SPECS[camo] || { span: 0.05, at: [0.5, 0.5] }, fullSize = raw.N, mask = fullSize - 1, span = spec.span / raw.tile * fullSize, step = Math.max(1, Math.ceil(span / 512)), cropSize = Math.round(span / step), left = Math.round(spec.at[0] * fullSize - span / 2), top = Math.round(spec.at[1] * fullSize - span / 2), norm = 1 / (step * step), cropChannel = (source) => {
    if (!source) return null;
    let out = new Uint8ClampedArray(cropSize * cropSize * 4);
    for (let row = 0, at = 0; row < cropSize; row++) for (let column = 0; column < cropSize; column++, at += 4) {
      let red = 0, green = 0, blue = 0, alpha = 0;
      for (let sy = 0; sy < step; sy++) {
        let rowStart = (top + row * step + sy & mask) * fullSize;
        for (let sx = 0; sx < step; sx++) {
          let from = (rowStart + (left + column * step + sx & mask)) * 4;
          red += source[from], green += source[from + 1], blue += source[from + 2], alpha += source[from + 3];
        }
      }
      out[at] = red * norm, out[at + 1] = green * norm, out[at + 2] = blue * norm, out[at + 3] = alpha * norm;
    }
    return out;
  };
  return entry.crop = { n: cropSize, alb: cropChannel(raw.alb), nrm: cropChannel(raw.nrm), orm: cropChannel(raw.orm), emi: cropChannel(raw.emi) };
}
function getCamoTextures(camo) {
  let entry = getCamoEntry(camo);
  if (entry.tex) return entry.tex;
  let raw = getRawCamo(camo), toTexture = (pixels, srgb) => {
    let texture = new THREE.DataTexture(new Uint8Array(pixels.buffer), raw.N, raw.N, THREE.RGBAFormat, THREE.UnsignedByteType);
    return texture.wrapS = texture.wrapT = THREE.RepeatWrapping, texture.magFilter = THREE.LinearFilter, texture.minFilter = THREE.LinearMipmapLinearFilter, texture.generateMipmaps = true, texture.anisotropy = 8, texture.repeat.set(1 / raw.tile, 1 / raw.tile), srgb && (texture.colorSpace = THREE.SRGBColorSpace), texture.needsUpdate = true, texture;
  };
  return entry.tex = { map: toTexture(raw.alb, true), normalMap: toTexture(raw.nrm, false), orm: toTexture(raw.orm, false) }, raw.emi && (entry.tex.emissiveMap = toTexture(raw.emi, true)), raw.ani && (entry.tex.anisotropyMap = toTexture(raw.ani, false)), entry.raw = null, lastRawCamo === camo && (lastRawCamo = null), entry.tex;
}
var DETAIL_TILE = { spray: 0.032, grain: 0.04, stipple: 0.0324, hairline: 0.05, none: 1 }, detailTextures = {};
function getDetailTexture(kind) {
  if (detailTextures[kind]) return detailTextures[kind];
  let size = kind === "none" ? 2 : 256, heights = new Float32Array(size * size), roughness = new Float32Array(size * size).fill(0.5), depth = 1;
  if (kind === "spray") {
    let noise = randomField(size, 31), smooth = smoothField(noise, size, 1), mottle = fbmField(size, 90, 90, 2, 32);
    for (let i = 0; i < heights.length; i++) heights[i] = (smooth[i] - 0.5) * 1.3 + (mottle[i] - 0.5) * 2.2 + (noise[i] - 0.5) * 0.22, roughness[i] = 0.5 + (noise[i] - 0.5) * 0.5 + (mottle[i] - 0.5) * 0.9;
    depth = 1;
  } else if (kind === "grain") {
    let cells = fbmField(size, 104, 104, 2, 33), grain = randomField(size, 34);
    for (let i = 0; i < heights.length; i++) {
      let cell = cells[i] * 1.6 - 0.3;
      heights[i] = cell * cell * 2.4 + (grain[i] - 0.5) * 0.12, roughness[i] = 0.5 + (cells[i] - 0.5) * 1.2;
    }
    depth = 1.25;
  } else if (kind === "stipple") {
    let pitchX = size / 36, pitchY = size / 42, grain = randomField(size, 35);
    for (let row = 0, at = 0; row < size; row++) for (let column = 0; column < size; column++, at++) {
      let line = Math.floor(row / pitchY), offsetX = (column + (line & 1) * pitchX * 0.5) % pitchX / pitchX - 0.5, offsetY = row % pitchY / pitchY - 0.5, distance = Math.hypot(offsetX * pitchX, offsetY * pitchY) / (pitchX * 0.44), dot = distance < 1 ? Math.cos(distance * Math.PI * 0.5) : 0;
      heights[at] = dot * 2.6 + (grain[at] - 0.5) * 0.12, roughness[at] = 0.62 - dot * 0.3;
    }
    depth = 1;
  } else if (kind === "hairline") {
    let ctx = makeBlackContext(size), random = makeCamoRandom(36);
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < 1300; i++) {
      let px = random() * size, py = random() * size, angle = random() < 0.5 ? (random() - 0.5) * 0.7 : random() * CAMO_TURN, length = 20 + random() * random() * 300, alpha = 0.05 + 0.5 * random() * random() * random();
      ctx.strokeStyle = `rgba(255,255,255,${alpha.toFixed(3)})`, ctx.lineWidth = 0.7 + random() * 0.5, drawWrapped(ctx, size, px, py, length / 2 + 2, () => {
        ctx.beginPath(), ctx.moveTo(px - Math.cos(angle) * length / 2, py - Math.sin(angle) * length / 2), ctx.lineTo(px + Math.cos(angle) * length / 2, py + Math.sin(angle) * length / 2), ctx.stroke();
      });
    }
    let marks = readChannels(ctx, size, "r")[0];
    for (let i = 0; i < heights.length; i++) heights[i] = -marks[i] * 1.6, roughness[i] = 0.5 + Math.min(0.5, marks[i] * 0.9);
    depth = 1;
  }
  let pixels = new Uint8ClampedArray(size * size * 4);
  bakeNormalMap(heights, size, depth * 0.5, pixels, 3);
  for (let i = 0, at = 0; i < roughness.length; i++, at += 4) pixels[at + 2] = roughness[i] * 255, pixels[at + 3] = 255;
  let texture = new THREE.DataTexture(new Uint8Array(pixels.buffer), size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  return texture.wrapS = texture.wrapT = THREE.RepeatWrapping, texture.magFilter = THREE.LinearFilter, texture.minFilter = THREE.LinearMipmapLinearFilter, texture.generateMipmaps = true, texture.anisotropy = 4, texture.needsUpdate = true, detailTextures[kind] = texture;
}
var emberTime = { value: 0 }, camoMaterials = /* @__PURE__ */ new Map();
function patchCamoShader(material, uniforms, ember) {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
  }, material.customProgramCacheKey = () => "gh-camo-2" + (ember ? "-ember" : "");
}
function getCamoMaterial(camo, part = "metal") {
  if (camo === "factory" || !CAMO_SPECS[camo]) return null;
  PART_LOOKS[part] || (part = "metal");
  let key = camo + "|" + part, material = camoMaterials.get(key);
  if (material) return material;
  let spec = CAMO_SPECS[camo], wear = camoSpec(camo, part), textures = getCamoTextures(camo), entry = camoCache.get(camo), options = { map: textures.map, normalMap: textures.normalMap, roughnessMap: textures.orm, metalnessMap: textures.orm, roughness: 1, metalness: wear.metalMul, vertexColors: true, envMapIntensity: 1 };
  textures.emissiveMap && (options.emissiveMap = textures.emissiveMap, options.emissive = new THREE.Color(16777215), options.emissiveIntensity = spec.emissive), spec.physical ? (material = new THREE.MeshPhysicalMaterial(options), wear.clearcoat != null && (material.clearcoat = wear.clearcoat, material.clearcoatRoughness = wear.clearcoatRoughness), wear.ior != null && (material.ior = wear.ior), wear.anisotropy && textures.anisotropyMap && (material.anisotropy = wear.anisotropy, material.anisotropyMap = textures.anisotropyMap)) : material = new THREE.MeshStandardMaterial(options);
  let uniforms = { uDetailMap: { value: getDetailTexture(wear.dN || wear.dR ? wear.detail : "none") }, uDetail: { value: new THREE.Vector3(entry.tile / DETAIL_TILE[wear.detail], wear.dN, wear.dR) }, uWear: { value: new THREE.Vector3(wear.wear[0], wear.wear[1] * wear.edgeMul, wear.bareK) }, uUnderCol: { value: new THREE.Color(wear.under) }, uBareCol: { value: new THREE.Color(wear.bare) }, uWearRM: { value: new THREE.Vector4(wear.underRM[0], wear.underRM[1], wear.bareRM[0], wear.bareRM[1]) }, uRoughMA: { value: new THREE.Vector2(1, wear.roughAdd) }, uCamoTime: emberTime, uEmber: { value: new THREE.Vector4(2, 0.07, 0.55, 0.14) } };
  return patchCamoShader(material, uniforms, !!textures.emissiveMap), webgpuPort('weapon-finish')?.(material, 'camo'), material.name = "camo:" + key, material.userData.camo = camo, material.userData.part = part, material.userData.tile = entry.tile, camoMaterials.set(key, material), material;
}
function paintFactoryCrop() {
  let albedo = new Uint8ClampedArray(262144), normal = new Uint8ClampedArray(256 * 256 * 4), orm = new Uint8ClampedArray(256 * 256 * 4), grain = randomField(256, 5), mottle = fbmField(256, 4, 4, 4, 6), heights = new Float32Array(256 * 256);
  for (let i = 0, at = 0; i < heights.length; i++, at += 4) {
    let shade = 0.9 + 0.2 * mottle[i] + (grain[i] - 0.5) * 0.08;
    albedo[at] = 40 * shade, albedo[at + 1] = 41 * shade, albedo[at + 2] = 46 * shade, albedo[at + 3] = 255, orm[at] = mottle[i] * 200, orm[at + 1] = (0.42 + (grain[i] - 0.5) * 0.08) * 255, orm[at + 2] = 0.65 * 255, orm[at + 3] = 255, heights[i] = grain[i] * 0.01;
  }
  return bakeNormalMap(heights, 256, 1, normal, 4), { N: 256, tile: 0.06, alb: albedo, nrm: normal, orm: orm };
}
var triA = new THREE.Vector3(), triB = new THREE.Vector3(), triC = new THREE.Vector3(), edgeB = new THREE.Vector3(), faceNormal = new THREE.Vector3();
function projectBoxUvs(geometry, matrix = null) {
  let source = geometry.index ? geometry.toNonIndexed() : geometry, positions = source.attributes.position, uvs = new Float32Array(positions.count * 2), corners = [triA, triB, triC];
  for (let base = 0; base + 2 < positions.count; base += 3) {
    for (let i = 0; i < 3; i++) corners[i].fromBufferAttribute(positions, base + i), matrix && corners[i].applyMatrix4(matrix);
    faceNormal.subVectors(triB, triA).cross(edgeB.subVectors(triC, triA));
    let ax = Math.abs(faceNormal.x), ay = Math.abs(faceNormal.y), az = Math.abs(faceNormal.z);
    for (let i = 0; i < 3; i++) {
      let corner = corners[i], at = (base + i) * 2;
      ax >= ay && ax >= az ? (uvs[at] = corner.z, uvs[at + 1] = corner.y) : ay >= az ? (uvs[at] = corner.z, uvs[at + 1] = corner.x) : (uvs[at] = corner.x, uvs[at + 1] = corner.y);
    }
  }
  return source.setAttribute("uv", new THREE.BufferAttribute(uvs, 2)), source;
}
var attachmentStats = {}, attachmentCache = /* @__PURE__ */ new Map();
function buildAttachment(key, build) {
  let built = attachmentCache.get(key);
  if (!built) {
    let started = performance.now();
    built = build(), attachmentCache.set(key, built), attachmentStats[key] = { tris: built.tris, parts: built.parts, ms: performance.now() - started };
  }
  let group = new THREE.Group();
  group.name = "att_" + key, group.userData.keep = true, group.userData.attachment = key;
  let addMesh = (name, geometry, material, castShadow) => {
    if (!geometry) return null;
    let mesh = new THREE.Mesh(geometry, material);
    return mesh.name = name, mesh.castShadow = castShadow, mesh.receiveShadow = castShadow, group.add(mesh), mesh;
  }, body = addMesh("body", built.body, built.bodyMat, true);
  body && (body.userData.paint = built.paint, body.userData.factory = { geometry: built.body, material: built.bodyMat }), addMesh("hardware", built.hard, getHardwareMaterial(), true);
  let marks = addMesh("marks", built.mark, getLabelMaterial(), false);
  marks && (marks.renderOrder = 1);
  let lens = addMesh("lens", built.lens, built.lensMat, false);
  return lens && (lens.userData.keep = true, lens.renderOrder = built.portal ? -100 : 2), { c: built, group: group };
}
var mmToVector = (point) => new THREE.Vector3(point[0] / 1e3, point[1] / 1e3, -point[2] / 1e3);
function buildOptic(kind, options = {}) {
  let builder = { reflex: buildReflexSight, holo: buildHoloSight, prism: buildPrismSight, microdot: buildMicroDot }[kind];
  if (!builder) throw new Error("buildOptic: unknown optic " + kind);
  let solid = kind === "prism" && options.portal === false, { c: built, group: group } = buildAttachment("optic:" + kind + (solid ? ":solid" : ""), () => builder(!solid));
  return { kind: kind, group: group, eye: mmToVector(built.eye), height: built.height / 1e3, zoomHint: built.zoom, relief: built.relief / 1e3, window: [built.window[0] / 1e3, built.window[1] / 1e3], bolts: built.bolts.map((at) => -at / 1e3), tris: built.tris };
}
function buildMuzzle(kind, { caliber: caliber = "rifle" } = {}) {
  let builder = { suppressor: buildSuppressor, comp: buildCompensator, brake: buildMuzzleBrake, choke: buildChoke }[kind];
  if (!builder) throw new Error("buildMuzzle: unknown muzzle device " + kind);
  if (!CALIBERS[caliber]) throw new Error("buildMuzzle: unknown caliber " + caliber);
  let { c: built, group: group } = buildAttachment(`muzzle:${kind}:${caliber}`, () => builder(caliber));
  return { kind: kind, caliber: caliber, group: group, length: built.length / 1e3, radius: built.radius / 1e3, rear: built.rear / 1e3, tris: built.tris };
}
function buildUnderbarrel(kind, options = {}) {
  let builder = { vgrip: buildVerticalGrip, angled: buildAngledGrip, laser: buildTacLaser }[kind];
  if (!builder) throw new Error("buildUnderbarrel: unknown underbarrel " + kind);
  let mount = options.mount === "rail" ? "rail" : "mlok", { c: built, group: group } = buildAttachment(`under:${kind}:${mount}`, () => builder(mount)), result = { kind: kind, mount: mount, group: group, drop: built.drop / 1e3, tris: built.tris };
  return built.grip && (result.grip = built.grip), built.laser && (result.laser = mmToVector(built.laser), result.laserDir = new THREE.Vector3(0, 0, -1)), result;
}
var projectedGeometries = /* @__PURE__ */ new Map();
function getProjectedGeometry(geometry, matrix) {
  let key = geometry.uuid + "|" + Array.from(matrix.elements, (value) => Math.round(value * 1e5)).join(","), cached = projectedGeometries.get(key);
  if (!cached) {
    cached = new THREE.BufferGeometry();
    for (let name of ["position", "normal", "color"]) cached.setAttribute(name, geometry.attributes[name]);
    cached.boundingBox = geometry.boundingBox, cached.boundingSphere = geometry.boundingSphere, projectBoxUvs(cached, matrix), projectedGeometries.set(key, cached);
  }
  return cached;
}
function matrixToGunRoot(object) {
  let root = null;
  for (let node = object.parent; node; node = node.parent) if (node.name && node.name.startsWith("gun") || node.userData.gunRoot) {
    root = node;
    break;
  }
  let matrix = new THREE.Matrix4();
  if (!root) return matrix;
  for (let node = object; node && node !== root; node = node.parent) node.updateMatrix(), matrix.premultiply(node.matrix);
  return matrix;
}
function applyAttachmentCamo(attachment, camo, options = {}) {
  let group = attachment && attachment.isObject3D ? attachment : attachment.group, toGun = options.toGun || matrixToGunRoot(group);
  return group.traverse((node) => {
    if (!node.isMesh || !node.userData.paint) return;
    let factory = node.userData.factory, painted = camo && camo !== "factory" ? getCamoMaterial(camo, node.userData.paint) : null;
    if (!painted) {
      node.geometry = factory.geometry, node.material = factory.material;
      return;
    }
    node.geometry = getProjectedGeometry(factory.geometry, toGun), node.material = painted;
  }), group.userData.camo = camo || "factory", attachment;
}
var DEG_TO_RAD = Math.PI / 180, RADIANS_TURN = Math.PI * 2, farDetail = false, setFarDetail = (enabled) => {
  farDetail = !!enabled;
}, isFarDetail = () => farDetail, turnQuat = new THREE.Quaternion(), turnEuler = new THREE.Euler(), aimDir = new THREE.Vector3(), faceMatrix = new THREE.Matrix4(), faceRight = new THREE.Vector3(), faceUp = new THREE.Vector3(), faceOut = new THREE.Vector3(), sharpenCorners = (points) => points.map((point) => (point[2] || 0) < 2.5 ? [point[0], point[1]] : point), farOptions = (options) => ({ x: options.x, y: options.y, u: options.u, b: 0, cs: 1, holes: options.keepHoles ? options.holes : null, keepHoles: options.keepHoles }), gunProfile = (outline, depth, options = {}) => farDetail ? makeProfileSolid(sharpenCorners(outline), depth, farOptions(options)) : makeProfileSolid(outline, depth, { b: 0.5, soft: 0.5, cs: 2, ...options }), gunSection = (outline, depth, options = {}) => farDetail ? makeSectionSolid(sharpenCorners(outline), depth, farOptions(options)) : makeSectionSolid(outline, depth, { b: 0.5, soft: 0.5, cs: 2, ...options }), gunPlan = (outline, depth, options = {}) => farDetail ? makePlanSolid(sharpenCorners(outline), depth, farOptions(options)) : makePlanSolid(outline, depth, { b: 0.5, soft: 0.5, cs: 2, ...options }), rectPoints = (left, bottom, right, top, radius = 0) => [[left, bottom, radius], [right, bottom, radius], [right, top, radius], [left, top, radius]], boxPoints = (width, height, radius = 0, cx = 0, cy = 0) => [[cx - width / 2, cy - height / 2, radius], [cx + width / 2, cy - height / 2, radius], [cx + width / 2, cy + height / 2, radius], [cx - width / 2, cy + height / 2, radius]], polygonPoints = (sides, radius, phase = 0, cx = 0, cy = 0) => Array.from({ length: sides }, (_, index) => [cx + Math.cos(phase + index / sides * RADIANS_TURN) * radius, cy + Math.sin(phase + index / sides * RADIANS_TURN) * radius]);
function strokePoints(path, width) {
  let left = [], right = [], count = path.length;
  for (let i = 0; i < count; i++) {
    let prev = path[Math.max(0, i - 1)], next = path[Math.min(count - 1, i + 1)], tx = next[0] - prev[0], ty = next[1] - prev[1], length = Math.hypot(tx, ty) || 1;
    tx /= length, ty /= length;
    let half = (path[i][2] ?? width) / 2;
    left.push([path[i][0] - ty * half, path[i][1] + tx * half]), right.push([path[i][0] + ty * half, path[i][1] - tx * half]);
  }
  return left.concat(right.reverse());
}
function sampleProfile(keys, at) {
  let count = keys.length;
  if (at <= keys[0][0]) return keys[0].map((value, column) => column ? value : at);
  if (at >= keys[count - 1][0]) return keys[count - 1].map((value, column) => column ? value : at);
  let index = 0;
  for (; index < count - 2 && at > keys[index + 1][0]; ) index++;
  let before = keys[Math.max(0, index - 1)], start = keys[index], end = keys[index + 1], after = keys[Math.min(count - 1, index + 2)], span = end[0] - start[0], ratio = (at - start[0]) / span, square = ratio * ratio, cube = square * ratio;
  return start.map((value, column) => {
    if (column === 0) return at;
    let startSlope = (end[column] - before[column]) / (end[0] - before[0]) * span, endSlope = (after[column] - start[column]) / (after[0] - start[0]) * span;
    return (2 * cube - 3 * square + 1) * start[column] + (cube - 2 * square + ratio) * startSlope + (-2 * cube + 3 * square) * end[column] + (cube - square) * endSlope;
  });
}
function placeTilted(geometry, position, degrees, pivot) {
  return degrees && (pivot && geometry.translate(-pivot[0], -pivot[1], pivot[2]), turnEuler.set(degrees[0] * DEG_TO_RAD, degrees[1] * DEG_TO_RAD, degrees[2] * DEG_TO_RAD, "XYZ"), geometry.applyQuaternion(turnQuat.setFromEuler(turnEuler)), pivot && geometry.translate(pivot[0], pivot[1], -pivot[2])), position && geometry.translate(position[0], position[1], -position[2]), geometry;
}
var DIRECTIONS = { "x+": [1, 0, 0], "x-": [-1, 0, 0], "y+": [0, 1, 0], "y-": [0, -1, 0], "u+": [0, 0, -1], "u-": [0, 0, 1] }, FORWARD_VEC = new THREE.Vector3(0, 0, -1);
function aimGeometry(geometry, direction, position) {
  let axis = typeof direction == "string" ? DIRECTIONS[direction] : direction;
  return geometry.applyQuaternion(turnQuat.setFromUnitVectors(FORWARD_VEC, aimDir.set(axis[0], axis[1], axis[2]).normalize())), position && geometry.translate(position[0], position[1], -position[2]), geometry;
}
var MOUNT_FACES = { L: [[-1, 0, 0], [0, 1, 0]], R: [[1, 0, 0], [0, 1, 0]], T: [[0, 1, 0], [0, 0, -1]], B: [[0, 0, 1], [0, 1, 0]], F: [[0, 0, -1], [0, 1, 0]], D: [[0, -1, 0], [0, 0, -1]] };
function mountGeometry(geometry, position, face, spin = 0) {
  let [faceNormal, up] = typeof face == "string" ? MOUNT_FACES[face] : face;
  return faceOut.set(faceNormal[0], faceNormal[1], faceNormal[2]).normalize(), faceUp.set(up[0], up[1], up[2]), faceUp.addScaledVector(faceOut, -faceUp.dot(faceOut)).normalize(), faceRight.crossVectors(faceUp, faceOut), spin && geometry.rotateZ(spin * DEG_TO_RAD), geometry.applyMatrix4(faceMatrix.makeBasis(faceRight, faceUp, faceOut)), position && geometry.translate(position[0], position[1], -position[2]), geometry;
}
var rollAbout = (geometry, degrees, pivotY, pivotX = 0) => (geometry.translate(-pivotX, -pivotY, 0), geometry.rotateZ(degrees * DEG_TO_RAD), geometry.translate(pivotX, pivotY, 0), geometry);
var FaceBuilder = class {
  constructor() {
    this.p = [], this.n = [], this.c = [];
  }
  tri(va, vb, vc, normals, shade = 1) {
    let abx = vb[0] - va[0], aby = vb[1] - va[1], abz = vb[2] - va[2], acx = vc[0] - va[0], acy = vc[1] - va[1], acz = vc[2] - va[2], nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx, area = Math.hypot(nx, ny, nz);
    area < 1e-9 || (this.p.push(va[0], va[1], va[2], vb[0], vb[1], vb[2], vc[0], vc[1], vc[2]), normals ? this.n.push(normals[0][0], normals[0][1], normals[0][2], normals[1][0], normals[1][1], normals[1][2], normals[2][0], normals[2][1], normals[2][2]) : (nx /= area, ny /= area, nz /= area, this.n.push(nx, ny, nz, nx, ny, nz, nx, ny, nz)), this.c.push(shade, shade, shade, shade, shade, shade, shade, shade, shade));
  }
  quad(va, vb, vc, vd, normals, shade = 1) {
    this.tri(va, vb, vd, normals && [normals[0], normals[1], normals[3]], shade), this.tri(vb, vc, vd, normals && [normals[1], normals[2], normals[3]], shade);
  }
  geo() {
    let geometry = new THREE.BufferGeometry(), count = this.p.length / 3;
    return geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(this.p), 3)), geometry.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(this.n), 3)), geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(count * 2), 2)), geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(this.c), 3)), geometry;
  }
};
function revolveToolProfile(profile, options = {}) {
  let flute = !farDetail && options.flute ? options.flute : null, phases = flute ? flute.trap ? [0, 0, 1, 1] : [0, 1] : [0], segments = flute ? flute.n * phases.length : farDetail ? Math.max(6, (options.seg || 20) >> 1) : options.seg || 20, count = profile.length, creaseCos = Math.cos((options.crease ?? 32) * DEG_TO_RAD), arcStart = options.arc ? options.arc[0] * DEG_TO_RAD : 0, arcSpan = options.arc ? (options.arc[1] - options.arc[0]) * DEG_TO_RAD : RADIANS_TURN, normals = [];
  for (let ring = 0; ring < count - 1; ring++) {
    let x = profile[ring + 1][0] - profile[ring][0], dRadius = profile[ring + 1][1] - profile[ring][1], length = Math.hypot(x, dRadius) || 1;
    normals.push([-dRadius / length, x / length]);
  }
  let mesh = new FaceBuilder(), centerX = options.x || 0, centerY = options.y || 0, ringPoint = (ring, x) => {
    let point = profile[ring], radius = Math.max(0, point[1] - (flute ? (point[3] || 0) * phases[x % phases.length] : 0)), angle = arcStart + x / segments * arcSpan;
    return [centerX + radius * Math.cos(angle), centerY + radius * Math.sin(angle), -point[0]];
  }, blendNormals = (normalA, x) => {
    let sumX = normalA[0] + x[0], sumY = normalA[1] + x[1], length = Math.hypot(sumX, sumY) || 1;
    return [sumX / length, sumY / length];
  };
  for (let ring = 0; ring < count - 1; ring++) {
    let x = profile[ring], endPoint = profile[ring + 1], fluted = flute && ((x[3] || 0) > 0 || (endPoint[3] || 0) > 0), startNormal = normals[ring], endNormal = normals[ring];
    ring > 0 && normals[ring - 1][0] * normals[ring][0] + normals[ring - 1][1] * normals[ring][1] > creaseCos && (startNormal = blendNormals(normals[ring - 1], normals[ring])), ring < count - 2 && normals[ring + 1][0] * normals[ring][0] + normals[ring + 1][1] * normals[ring][1] > creaseCos && (endNormal = blendNormals(normals[ring + 1], normals[ring]));
    for (let seg = 0; seg < segments; seg++) {
      let cornerA = ringPoint(ring, seg), cornerB = ringPoint(ring + 1, seg), cornerC = ringPoint(ring + 1, seg + 1), cornerD = ringPoint(ring, seg + 1), angle0 = arcStart + seg / segments * arcSpan, angle1 = arcStart + (seg + 1) / segments * arcSpan, wear = endPoint[2] ? 2 : 1, normals = null;
      if (fluted) phases[seg % phases.length] === 0 && phases[(seg + 1) % phases.length] === 0 && (wear = 2);
      else if (!options.flat) {
        let cos0 = Math.cos(angle0), sin0 = Math.sin(angle0), cos1 = Math.cos(angle1), sin1 = Math.sin(angle1);
        normals = [[startNormal[1] * cos0, startNormal[1] * sin0, -startNormal[0]], [endNormal[1] * cos0, endNormal[1] * sin0, -endNormal[0]], [endNormal[1] * cos1, endNormal[1] * sin1, -endNormal[0]], [startNormal[1] * cos1, startNormal[1] * sin1, -startNormal[0]]];
      }
      mesh.quad(cornerA, cornerB, cornerC, cornerD, normals, wear);
    }
  }
  return mesh.geo();
}
function makePin(radius, start, end, options = {}) {
  let chamfer = farDetail ? 0 : Math.min(options.c ?? 0.3, radius * 0.5), innerRadius = options.ri || 0, profile = [[start, innerRadius], [start, radius - chamfer], [start + chamfer, radius, 1], [end - chamfer, radius], [end, radius - chamfer, 1], [end, innerRadius]];
  return innerRadius && profile.push([start, innerRadius]), revolveToolProfile(chamfer ? profile : [[start, innerRadius], [start, radius], [end, radius], [end, innerRadius]], { seg: options.seg || 12, x: options.x, y: options.y, crease: 20 });
}
var aimedPin = (radius, length, direction, position, options = {}) => aimGeometry(makePin(radius, 0, length, options), direction, position);
function triangulateFace(points) {
  let nx = 0, ny = 0, nz = 0, count = points.length;
  for (let i = 0; i < count; i++) {
    let here = points[i], next = points[(i + 1) % count];
    nx += (here[1] - next[1]) * (here[2] + next[2]), ny += (here[2] - next[2]) * (here[0] + next[0]), nz += (here[0] - next[0]) * (here[1] + next[1]);
  }
  faceOut.set(nx, ny, nz).normalize(), faceRight.set(Math.abs(faceOut.x) < 0.9 ? 1 : 0, Math.abs(faceOut.x) < 0.9 ? 0 : 1, 0), faceRight.addScaledVector(faceOut, -faceRight.dot(faceOut)).normalize(), faceUp.crossVectors(faceOut, faceRight);
  let flat = points.map((point) => new THREE.Vector2(point[0] * faceRight.x + point[1] * faceRight.y + point[2] * faceRight.z, point[0] * faceUp.x + point[1] * faceUp.y + point[2] * faceUp.z));
  return THREE.ShapeUtils.triangulateShape(flat, []);
}
function makeSkin(sections, options = {}) {
  let sectionCount = sections.length, pointCount = sections[0].length, faces = [];
  for (let section = 0; section < sectionCount - 1; section++) for (let at = 0; at < pointCount; at++) {
    let nextAt = (at + 1) % pointCount, cornerA = sections[section][at], cornerB = sections[section][nextAt], cornerC = sections[section + 1][nextAt], cornerD = sections[section + 1][at], flag = options.flag ? options.flag(section, at) : 1;
    typeof flag == "number" && (flag = [flag, 1]), faces.push([cornerA, cornerB, cornerD, flag[0], flag[1]], [cornerB, cornerC, cornerD, flag[0], flag[1]]);
  }
  for (let [cap, ring] of [[options.capA, sections[0]], [options.capB, sections[sectionCount - 1]]]) {
    if (!cap) continue;
    let x = typeof cap == "number" ? cap : 1;
    for (let triangle of triangulateFace(ring)) faces.push([ring[triangle[0]], ring[triangle[1]], ring[triangle[2]], 1, x, true]);
  }
  let centers = sections.map((section) => {
    let sum = [0, 0, 0];
    for (let x of section) sum[0] += x[0] / pointCount, sum[1] += x[1] / pointCount, sum[2] += x[2] / pointCount;
    return sum;
  }), orientation = 0, normalOf = (face) => {
    let pointA = face[0], pointB = face[1], pointC = face[2];
    return [(pointB[1] - pointA[1]) * (pointC[2] - pointA[2]) - (pointB[2] - pointA[2]) * (pointC[1] - pointA[1]), (pointB[2] - pointA[2]) * (pointC[0] - pointA[0]) - (pointB[0] - pointA[0]) * (pointC[2] - pointA[2]), (pointB[0] - pointA[0]) * (pointC[1] - pointA[1]) - (pointB[1] - pointA[1]) * (pointC[0] - pointA[0])];
  }, faceIndex = 0;
  for (let section = 0; section < sectionCount - 1; section++) for (let at = 0; at < pointCount * 2; at++) {
    let face = faces[faceIndex++], normal = normalOf(face), centre = centers[section];
    orientation += normal[0] * (face[0][0] - centre[0]) + normal[1] * (face[0][1] - centre[1]) + normal[2] * (face[0][2] - centre[2]);
  }
  let flipped = options.inside ? orientation > 0 : orientation < 0, middle = [centers[0][0], centers[0][1], centers[0][2]];
  sectionCount > 1 && (middle[0] = (centers[0][0] + centers[sectionCount - 1][0]) / 2, middle[1] = (centers[0][1] + centers[sectionCount - 1][1]) / 2, middle[2] = (centers[0][2] + centers[sectionCount - 1][2]) / 2);
  let positions = [], colors = [];
  for (let face of faces) {
    let pointA = face[0], pointB = face[1], pointC = face[2];
    if (face[5]) {
      let normal = normalOf(face);
      if (normal[0] * (pointA[0] - middle[0]) + normal[1] * (pointA[1] - middle[1]) + normal[2] * (pointA[2] - middle[2]) < 0 != !!options.inside) {
        let held = pointB;
        pointB = pointC, pointC = held;
      }
    } else if (flipped) {
      let held = pointB;
      pointB = pointC, pointC = held;
    }
    positions.push(pointA[0], pointA[1], pointA[2], pointB[0], pointB[1], pointB[2], pointC[0], pointC[1], pointC[2]);
    for (let corner = 0; corner < 3; corner++) colors.push(face[3], face[4], 0);
  }
  let geometry = new THREE.BufferGeometry();
  return geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(positions), 3)), geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(colors), 3)), geometry = th(geometry, farDetail ? 0.9 : options.crease ?? 0.6), geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count * 2), 2)), geometry.userData.aoBaked = true, geometry;
}
function markCorners(points, radius = 0.5) {
  if (farDetail) return points.map((point) => [point[0], point[1], 0]);
  let count = points.length, result = [];
  for (let i = 0; i < count; i++) {
    let here = points[i], prev = points[(i + count - 1) % count], next = points[(i + 1) % count], cornerRadius = here[2] ?? radius;
    if (!(cornerRadius > 0)) {
      result.push([here[0], here[1], 0]);
      continue;
    }
    let lenPrev = Math.hypot(prev[0] - here[0], prev[1] - here[1]), lenNext = Math.hypot(next[0] - here[0], next[1] - here[1]), cutPrev = Math.min(cornerRadius, lenPrev * 0.45), cutNext = Math.min(cornerRadius, lenNext * 0.45);
    result.push([here[0] + (prev[0] - here[0]) * cutPrev / lenPrev, here[1] + (prev[1] - here[1]) * cutPrev / lenPrev, 2], [here[0] + (next[0] - here[0]) * cutNext / lenNext, here[1] + (next[1] - here[1]) * cutNext / lenNext, 0]);
  }
  return result;
}
function insetPolygon(points, inset) {
  let count = points.length, result = [], area = 0;
  for (let i = 0; i < count; i++) {
    let here = points[i], next = points[(i + 1) % count];
    area += here[0] * next[1] - next[0] * here[1];
  }
  let winding = area > 0 ? 1 : -1;
  for (let i = 0; i < count; i++) {
    let here = points[i], prev = points[(i + count - 1) % count], next = points[(i + 1) % count], ax = here[0] - prev[0], ay = here[1] - prev[1], bx = next[0] - here[0], by = next[1] - here[1], lenA = Math.hypot(ax, ay) || 1, lenB = Math.hypot(bx, by) || 1;
    ax /= lenA, ay /= lenA, bx /= lenB, by /= lenB;
    let normalX = -(ay + by) * winding, normalY = (ax + bx) * winding, length = Math.hypot(normalX, normalY) || 1;
    normalX /= length, normalY /= length;
    let miter = inset / Math.max(0.35, -ay * winding * normalX + ax * winding * normalY);
    result.push([here[0] + normalX * miter, here[1] + normalY * miter, here[2]]);
  }
  return result;
}
function makeLoftedBody(sections, options = {}) {
  let rings = sections.map((section) => ({ u: section.u, pts: section.pts })), bevelStart = farDetail ? 0 : options.bevA || 0, bevelEnd = farDetail ? 0 : options.bevB || 0;
  if (bevelStart) {
    let first = rings[0];
    rings[0] = { u: first.u + bevelStart, pts: first.pts }, rings.unshift({ u: first.u, pts: insetPolygon(first.pts, bevelStart) });
  }
  if (bevelEnd) {
    let last = rings[rings.length - 1];
    rings[rings.length - 1] = { u: last.u - bevelEnd, pts: last.pts }, rings.push({ u: last.u, pts: insetPolygon(last.pts, bevelEnd) });
  }
  let loops = rings.map((section) => section.pts.map((point) => [point[0], point[1], -section.u])), count = rings.length;
  return makeSkin(loops, { capA: options.capA, capB: options.capB, crease: options.crease ?? 0.3, inside: options.inside, flag: (section, at) => [bevelStart && section === 0 || bevelEnd && section === count - 2 || rings[section].pts[at][2] === 2 || rings[section + 1].pts[at][2] === 2 ? 2 : 1, options.ao ? options.ao(section, at, rings[section].pts[at]) : 1] });
}
var makeExtrudedBody = (points, start, end, options = {}) => {
  let outline = markCorners(points, options.c ?? 0.5);
  return makeLoftedBody([{ u: start, pts: outline }, { u: end, pts: outline }], { capA: true, capB: true, bevA: options.b ?? 0.5, bevB: options.b ?? 0.5, ...options });
};
function makeFacingQuad(width, height, offset = 0.03) {
  let geometry = new THREE.PlaneGeometry(width, height);
  return geometry.translate(0, 0, offset), normalizeGeometry(geometry);
}
function makeFacingDisc(radius, segments = 12, offset = 0.03) {
  let geometry = new THREE.CircleGeometry(radius, farDetail ? 6 : segments);
  return geometry.translate(0, 0, offset), normalizeGeometry(geometry);
}
function makePlate(outline, depth, options = {}) {
  let geometry = farDetail ? extrudeShape(sharpenCorners(outline), depth, { b: 0, cs: 1 }) : extrudeShape(outline, depth, { b: 0.3, soft: 0.5, cs: 2, ...options });
  return geometry.translate(0, 0, geometry.userData.b), normalizeGeometry(geometry);
}
var creaseGeometry = (geometry, angle = 0.6) => th(geometry, angle), darken = (geometry, factor) => (geometry.userData.ao = (geometry.userData.ao ?? 1) * factor, geometry), markAlternate = (geometry) => (geometry.userData.alt = 1, geometry);
function bakeShade(geometry, shadeAt) {
  let positions = geometry.attributes.position, colors = geometry.attributes.color, baked = geometry.userData.aoBaked;
  for (let i = 0; i < positions.count; i++) colors.setY(i, (baked ? colors.getY(i) : 1) * shadeAt(positions.getX(i), positions.getY(i), -positions.getZ(i)));
  return geometry.userData.aoBaked = true, geometry;
}
var toColor = (hex) => new THREE.Color(hex), RIFLE_FINISHES = { steel: { c: toColor(5197645), m: 0.5, r: 0.56, wear: 1.7 }, oxide: { c: toColor(4342599), m: 0.55, r: 0.4, wear: 1.8 }, bright: { c: toColor(10724776), m: 1, r: 0.26, wear: 1.15 }, nib: { c: toColor(9407104), m: 1, r: 0.33, wear: 1.2 }, alu: { c: toColor(5395289), m: 0.3, r: 0.53, wear: 1.5 }, bronze: { c: toColor(8021320), m: 0.6, r: 0.4, wear: 1.5 }, black: { c: toColor(328966), m: 1, r: 1, wear: 1 }, shadow: { c: toColor(1184533), m: 1, r: 0.85, wear: 1.3 }, rubber: { c: toColor(4013118), m: 0, r: 0.88, wear: 1.1 }, poly: { c: toColor(4145220), m: 0, r: 0.56, wear: 1.3 }, fde: { c: toColor(9205591), m: 0, r: 0.64, wear: 1.2 }, orange: { c: toColor(12867354), m: 0, r: 0.55, wear: 1.1 }, brass: { c: toColor(12028735), m: 1, r: 0.3, wear: 1.15 }, copper: { c: toColor(11889730), m: 1, r: 0.32, wear: 1.1 }, white: { c: toColor(14079180), m: 0, r: 0.6, wear: 1 }, red: { c: toColor(11740700), m: 0, r: 0.5, wear: 1 } }, FLAT_COLORS = { metal: toColor(5395289), poly: toColor(4145220), furn: toColor(9205591) }, ALT_COLORS = { metal: toColor(4868945), poly: toColor(9205591), furn: toColor(9205591) };
function createRifleParts(options = {}) {
  let groups = { metal: [], poly: [], furn: [], hard: [], mark: [] }, painted = !!options.paint, addTo = (key) => (...geometries) => {
    for (let geometry of geometries.flat()) {
      if (!geometry) continue;
      geometry.index && (geometry = geometry.toNonIndexed());
      let colors = geometry.attributes.color.array, shade = geometry.userData.ao ?? 1, extra = null, baked = geometry.userData.aoBaked;
      if (farDetail && !painted) {
        let tint = (geometry.userData.alt ? ALT_COLORS : FLAT_COLORS)[key];
        for (let at = 0; at < colors.length; at += 3) {
          let value = shade * (baked ? colors[at + 1] : 1) * (extra ? extra[at / 3] : 1);
          colors[at] = tint.r * value, colors[at + 1] = tint.g * value, colors[at + 2] = tint.b * value;
        }
        groups.hard.push(geometry);
        continue;
      }
      for (let at = 0; at < colors.length; at += 3) colors[at] = colors[at] > 1.5 ? 2 : 1, colors[at + 1] = shade * (baked ? colors[at + 1] : 1) * (extra ? extra[at / 3] : 1), colors[at + 2] = geometry.userData.alt || 0;
      groups[key].push(geometry);
    }
    return builder;
  }, builder = { metal: addTo("metal"), poly: addTo("poly"), furn: addTo("furn"), hard(look, ...geometries) {
    let finish = typeof look == "string" ? RIFLE_FINISHES[look] : look;
    if (!finish) throw new Error("kr7: unknown look " + look);
    for (let geometry of geometries.flat()) {
      if (!geometry) continue;
      geometry.index && (geometry = geometry.toNonIndexed());
      let colors = geometry.attributes.color.array, count = colors.length / 3, shade = geometry.userData.ao ?? 1, extra = null, baked = geometry.userData.aoBaked, matte = farDetail ? null : new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        let isEdge = colors[i * 3] > 1.5, factor = shade * (baked ? colors[i * 3 + 1] : 1) * (extra ? extra[i] : 1) * (isEdge && !farDetail ? finish.wear : 1);
        colors[i * 3] = finish.c.r * factor, colors[i * 3 + 1] = finish.c.g * factor, colors[i * 3 + 2] = finish.c.b * factor, matte && (matte[i * 3] = finish.m, matte[i * 3 + 1] = finish.r * (isEdge ? 0.86 : 1), matte[i * 3 + 2] = isEdge ? 1 : 0);
      }
      matte && geometry.setAttribute("aMR", new THREE.BufferAttribute(matte, 3)), groups.hard.push(geometry);
    }
    return builder;
  }, mark(...geometries) {
    if (!farDetail) for (let geometry of geometries.flat()) geometry && groups.mark.push(geometry.index ? geometry.toNonIndexed() : geometry);
    return builder;
  }, empty() {
    return !groups.metal.length && !groups.poly.length && !groups.furn.length && !groups.hard.length && !groups.mark.length;
  }, finish() {
    let result = { tris: 0 };
    for (let key in groups) {
      if (!groups[key].length) {
        result[key] = null;
        continue;
      }
      let attributes = key === "hard" ? farDetail ? ["position", "normal", "color"] : ["position", "normal", "uv", "color", "aMR"] : key === "mark" ? ["position", "normal", "uv"] : ["position", "normal", "uv", "color"], geometries = groups[key].map((geometry) => {
        for (let name of Object.keys(geometry.attributes)) attributes.includes(name) || geometry.deleteAttribute(name);
        for (let name of attributes) if (!geometry.attributes[name]) throw new Error(`kr7: ${key} part without ${name}`);
        return geometry.morphAttributes = {}, geometry.clearGroups(), geometry;
      }), merged = geometries.length > 1 ? Vn(geometries, false) : geometries[0];
      merged.scale(1e-3, 1e-3, 1e-3), key !== "mark" && !(farDetail && key === "hard") && (merged = projectBoxUvs(merged)), result[key] = merged, result.tris += merged.attributes.position.count / 3;
    }
    return result;
  } };
  return builder;
}
function mergeRifleParts(sets) {
  let result = { tris: 0 };
  for (let key of ["metal", "poly", "furn", "hard", "mark"]) {
    let pieces = sets.map((set) => set && set[key]).filter(Boolean);
    result[key] = pieces.length ? pieces.length === 1 ? pieces[0] : Vn(pieces, false) : null, result[key] && (result.tris += result[key].attributes.position.count / 3);
  }
  return result;
}
var RIFLE_DEG = Math.PI / 180, rifleMaterials = null;
function makeWearTexture() {
  let noise = makeNoise(7707), random = makeRandom(31), pixels = new Uint8Array(256 * 256 * 4), scratches = new Float32Array(256 * 256);
  for (let i = 0; i < 150; i++) {
    let px = random() * 256, py = random() * 256, angle = (random() - 0.5) * 0.7 + (random() < 0.75 ? 0 : 1.57), length = 3 + random() * 26, stepX = Math.cos(angle), stepY = Math.sin(angle), strength = 0.35 + random() * 0.65;
    for (let step = 0; step < length; step++) {
      let at = ((py | 0) + 256) % 256 * 256 + ((px | 0) + 256) % 256;
      scratches[at] = Math.max(scratches[at], strength * (1 - Math.abs(step / length - 0.5) * 1.2)), px += stepX, py += stepY;
    }
  }
  for (let row = 0; row < 256; row++) for (let column = 0; column < 256; column++) {
    let offset = (row * 256 + column) * 4, blotch = noise.fbm(column / 20, row / 20, 4, 256 / 20), fine = noise.fbm(column / 3.1, row / 3.1, 2, Math.round(256 / 3.1)), wear = Math.min(1, blotch * 0.62 + fine * 0.3 + scratches[row * 256 + column] * 0.55);
    pixels[offset] = wear * 255, pixels[offset + 1] = noise.fbm(column / 34 + 5, row / 34, 3, 256 / 32) * 255, pixels[offset + 2] = noise.fbm(column / 60 + 11, row / 60 + 3, 3, Math.round(256 / 64)) * 255, pixels[offset + 3] = 255;
  }
  let texture = new THREE.DataTexture(pixels, 256, 256, THREE.RGBAFormat, THREE.UnsignedByteType);
  return texture.wrapS = texture.wrapT = THREE.RepeatWrapping, texture.magFilter = THREE.LinearFilter, texture.minFilter = THREE.LinearMipmapLinearFilter, texture.generateMipmaps = true, texture.anisotropy = 4, texture.needsUpdate = true, texture;
}
var cloneWithRepeat = (texture, repeat) => {
  let copy = texture.clone();
  return copy.repeat.set(repeat, repeat), copy.needsUpdate = true, copy;
};
function makeBodyMaterial(name, spec, wearMap) {
  let material = new THREE.MeshStandardMaterial({ color: spec.color, metalness: spec.metal, roughness: spec.rough, vertexColors: true, normalMap: cloneWithRepeat(spec.n, spec.nRep), roughnessMap: cloneWithRepeat(spec.r, 14), normalScale: new THREE.Vector2(spec.ns, spec.ns) }), uniforms = { uWearMap: { value: wearMap }, uWear: { value: new THREE.Vector4(spec.wear[0], spec.wear[1], spec.wear[2], spec.wearTile / spec.nRep) }, uBareCol: { value: new THREE.Color(spec.bare) }, uBareRM: { value: new THREE.Vector2(spec.bareRM[0], spec.bareRM[1]) }, uAltCol: { value: new THREE.Color(spec.alt ?? spec.color) }, uAltBare: { value: new THREE.Color(spec.altBare ?? spec.bare) }, uEdge: { value: new THREE.Vector2(spec.edge[0], spec.edge[1]) } };
  return material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
  }, material.customProgramCacheKey = () => "kr7-body-1", material.name = "kr7:" + name, material.userData = { base: new THREE.Color(spec.color), wear: 1, kr: uniforms }, webgpuPort('weapon-finish')?.(material, 'kr7-body'), material;
}
function makeRifleHardwareMaterial(materials, wearMap) {
  let material = new THREE.MeshStandardMaterial({ color: 16777215, metalness: 1, roughness: 1, vertexColors: true, normalMap: cloneWithRepeat(materials.steel.normalMap, 80), roughnessMap: cloneWithRepeat(materials.steel.roughnessMap, 14), normalScale: new THREE.Vector2(0.22, 0.22) }), uniforms = { uWearMap: { value: wearMap } };
  return material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
  }, material.customProgramCacheKey = () => "kr7-hard-1", material.name = "kr7:hardware", material.userData = { base: new THREE.Color(3881786), wear: 1 }, webgpuPort('weapon-finish')?.(material, 'kr7-hard'), material;
}
var RIFLE_GREY = "#c9ccd1", RIFLE_WHITE = "#ecebe4", RIFLE_RED = "#d6432e", RIFLE_DIM = "#8d9096";
function makeRifleMarkMaterial() {
  let canvas = newCanvas(2048, 1024), ctx = canvas.getContext("2d"), cells = {};
  ctx.textBaseline = "middle";
  let labelFont = (size, weight = 600) => `${weight} ${size}px Bahnschrift, "DIN Alternate", "Segoe UI", Arial, sans-serif`, cursorX = 0, cursorY = 0, rowHeight = 0, addLabel = (name, width, height, paint) => {
    cursorX + width > 2048 && (cursorX = 0, cursorY += rowHeight + 6, rowHeight = 0), ctx.save(), ctx.translate(cursorX, cursorY), ctx.beginPath(), ctx.rect(0, 0, width, height), ctx.clip(), ctx.fillStyle = RIFLE_GREY, ctx.strokeStyle = RIFLE_GREY, ctx.lineWidth = 3, ctx.textAlign = "left", paint(width, height), ctx.restore(), cells[name] = [cursorX / 2048, 1 - (cursorY + height) / 1024, (cursorX + width) / 2048, 1 - cursorY / 1024, width / height], cursorX += width + 6, rowHeight = Math.max(rowHeight, height);
  }, writeText = (text, size, px, py, weight, fill, spacing = 0) => {
    if (ctx.font = labelFont(size, weight), fill && (ctx.fillStyle = fill), !spacing) {
      ctx.fillText(text, px, py);
      return;
    }
    let cursor = px;
    for (let char of text) ctx.fillText(char, cursor, py), cursor += ctx.measureText(char).width + spacing;
  }, drawLogo = (px, py, radius, color = RIFLE_GREY) => {
    ctx.save(), ctx.strokeStyle = color, ctx.fillStyle = color, ctx.lineWidth = Math.max(2, radius * 0.11), ctx.beginPath(), ctx.arc(px, py, radius, 0, 6.2832), ctx.stroke(), ctx.beginPath(), ctx.arc(px, py + radius * 0.12, radius * 0.44, Math.PI, 0), ctx.closePath(), ctx.fill();
    for (let ray = 0; ray < 5; ray++) {
      let angle = Math.PI + (ray + 0.5) / 5 * Math.PI;
      ctx.beginPath(), ctx.moveTo(px + Math.cos(angle) * radius * 0.56, py + radius * 0.12 + Math.sin(angle) * radius * 0.56), ctx.lineTo(px + Math.cos(angle) * radius * 0.82, py + radius * 0.12 + Math.sin(angle) * radius * 0.82), ctx.stroke();
    }
    ctx.fillRect(px - radius * 0.66, py + radius * 0.3, radius * 1.32, radius * 0.11), ctx.fillRect(px - radius * 0.46, py + radius * 0.52, radius * 0.92, radius * 0.1), ctx.restore();
  }, drawRound = (px, py, height, color, filled = true) => {
    let width = height * 0.3;
    ctx.save(), ctx.fillStyle = color, ctx.strokeStyle = color, ctx.lineWidth = 4, ctx.beginPath(), ctx.moveTo(px - width / 2, py + height / 2), ctx.lineTo(px - width / 2, py - height * 0.12), ctx.quadraticCurveTo(px - width / 2, py - height * 0.36, px, py - height / 2), ctx.quadraticCurveTo(px + width / 2, py - height * 0.36, px + width / 2, py - height * 0.12), ctx.lineTo(px + width / 2, py + height / 2), ctx.closePath(), filled ? ctx.fill() : ctx.stroke(), ctx.restore();
  };
  addLabel("kr7", 760, 300, () => {
    drawLogo(84, 92, 62), writeText("KR-7", 150, 176, 84, 700), ctx.lineWidth = 5, ctx.strokeRect(574, 34, 168, 78), writeText("MK II", 46, 596, 76, 700), writeText("CAL 5.56\xD745 NATO", 50, 16, 206, 600, null, 2), writeText("HALCYON ARMS  \xB7  CORE FOUNDRY", 36, 18, 266, 500, RIFLE_DIM, 1.5);
  }), addLabel("sn", 420, 56, () => {
    writeText("SN GH07731", 46, 6, 30, 600, null, 3);
  }), addLabel("safe", 110, 110, () => {
    ctx.strokeStyle = RIFLE_WHITE, ctx.lineWidth = 6, ctx.strokeRect(8, 8, 94, 94), drawRound(55, 55, 66, RIFLE_WHITE), ctx.strokeStyle = RIFLE_WHITE, ctx.lineWidth = 8, ctx.beginPath(), ctx.moveTo(20, 90), ctx.lineTo(90, 20), ctx.stroke();
  }), addLabel("semi", 110, 110, () => {
    ctx.strokeStyle = RIFLE_RED, ctx.lineWidth = 6, ctx.strokeRect(8, 8, 94, 94), drawRound(55, 55, 66, RIFLE_RED);
  }), addLabel("auto", 110, 110, () => {
    ctx.strokeStyle = RIFLE_RED, ctx.lineWidth = 6, ctx.strokeRect(8, 8, 94, 94);
    for (let offset of [-24, 0, 24]) drawRound(55 + offset, 55, 62, RIFLE_RED);
  }), addLabel("dm", 260, 110, () => {
    let random = makeRandom(77), cells = 14, cell = 7;
    ctx.fillStyle = RIFLE_GREY;
    for (let row = 0; row < cells; row++) for (let column = 0; column < cells; column++) (column === 0 || row === cells - 1 || row === 0 && column % 2 === 0 || column === cells - 1 && row % 2 === 1 || column > 0 && row > 0 && row < cells - 1 && column < cells - 1 && random() < 0.5) && ctx.fillRect(6 + column * cell, 6 + row * cell, cell, cell);
    writeText("UID", 30, 116, 26, 700), writeText("1005-GH-07731", 22, 116, 60, 500), writeText("MFR 7GH42", 22, 116, 88, 500, RIFLE_DIM);
  }), addLabel("warn", 760, 44, () => {
    writeText("WARNING \u2014 REFER TO OPERATOR MANUAL BEFORE USE", 30, 4, 24, 500, null, 1);
  }), addLabel("proof", 150, 60, () => {
    ctx.lineWidth = 4, ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      let angle = i / 10 * 6.2832 - 1.5708, radius = i % 2 ? 9 : 22;
      ctx[i ? "lineTo" : "moveTo"](30 + Math.cos(angle) * radius, 30 + Math.sin(angle) * radius);
    }
    ctx.closePath(), ctx.stroke(), writeText("NP", 34, 62, 32, 700), ctx.strokeRect(112, 12, 30, 36);
  }), addLabel("brl", 620, 44, () => {
    writeText("5.56 NATO  1/7  CHF  GH 11\xB726", 32, 4, 24, 600, null, 2);
  }), addLabel("hg", 520, 44, () => {
    writeText("KR-7 MLR\xB710   M-LOK", 32, 4, 24, 600, null, 2);
  }), addLabel("torque", 300, 40, () => {
    writeText("35 IN\xB7LB  \u27F3", 28, 4, 22, 600, RIFLE_DIM, 1);
  }), addLabel("gas", 230, 60, () => {
    writeText("S", 40, 14, 32, 700, RIFLE_WHITE), writeText("N", 40, 98, 32, 700, RIFLE_WHITE), writeText("A", 40, 182, 32, 700, RIFLE_RED);
  }), addLabel("mag30", 420, 150, () => {
    drawLogo(46, 48, 34), writeText("KR\xB7MAG", 62, 98, 46, 700), writeText("30 RD  5.56\xD745", 40, 8, 116, 600, null, 1.5);
  }), addLabel("mag45", 420, 150, () => {
    drawLogo(46, 48, 34), writeText("KR\xB7MAG", 62, 98, 46, 700), writeText("45 RD  5.56\xD745", 40, 8, 116, 600, null, 1.5);
  }), addLabel("speed", 420, 70, () => {
    writeText("SPEED\xB7PLATE", 54, 6, 38, 700, RIFLE_WHITE, 2);
  }), addLabel("pane", 96, 256, (width, height) => {
    ctx.fillStyle = "rgba(14,16,20,0.36)", ctx.fillRect(0, 0, width, height);
    let shade = ctx.createLinearGradient(0, 0, width, 0);
    shade.addColorStop(0, "rgba(8,9,12,0.34)"), shade.addColorStop(0.3, "rgba(8,9,12,0)"), shade.addColorStop(0.72, "rgba(8,9,12,0)"), shade.addColorStop(1, "rgba(8,9,12,0.3)"), ctx.fillStyle = shade, ctx.fillRect(0, 0, width, height);
    let glint = ctx.createLinearGradient(0, 0, width, height * 0.5);
    glint.addColorStop(0.36, "rgba(205,215,230,0)"), glint.addColorStop(0.47, "rgba(205,215,230,0.13)"), glint.addColorStop(0.55, "rgba(205,215,230,0)"), ctx.fillStyle = glint, ctx.fillRect(0, 0, width, height), ctx.strokeStyle = "rgba(215,222,232,0.2)", ctx.lineWidth = 1.2, ctx.beginPath(), ctx.moveTo(22, 40), ctx.lineTo(58, 150), ctx.moveTo(64, 96), ctx.lineTo(80, 232), ctx.stroke();
  }), addLabel("stockn", 420, 56, () => {
    for (let i = 0; i < 6; i++) writeText(String(i + 1), 40, 14 + i * 68, 30, 700, RIFLE_WHITE);
  }), addLabel("roundel", 150, 150, () => {
    drawLogo(75, 75, 62);
  }), addLabel("gh", 300, 80, () => {
    writeText("GH-ARMS", 60, 6, 42, 700, null, 3);
  }), addLabel("arrow", 60, 60, () => {
    ctx.fillStyle = RIFLE_WHITE, ctx.beginPath(), ctx.moveTo(30, 6), ctx.lineTo(54, 52), ctx.lineTo(6, 52), ctx.closePath(), ctx.fill();
  }), addLabel("rdot", 60, 60, () => {
    ctx.fillStyle = RIFLE_RED, ctx.beginPath(), ctx.arc(30, 30, 24, 0, 6.2832), ctx.fill();
  }), addLabel("wdot", 60, 60, () => {
    ctx.fillStyle = RIFLE_WHITE, ctx.beginPath(), ctx.arc(30, 30, 24, 0, 6.2832), ctx.fill();
  }), addLabel("wline", 60, 60, () => {
    ctx.fillStyle = RIFLE_WHITE, ctx.fillRect(0, 0, 60, 60);
  }), addLabel("rline", 60, 60, () => {
    ctx.fillStyle = RIFLE_RED, ctx.fillRect(0, 0, 60, 60);
  }), addLabel("up", 190, 56, () => {
    writeText("UP", 40, 6, 30, 700, RIFLE_WHITE), ctx.strokeStyle = RIFLE_WHITE, ctx.lineWidth = 5, ctx.beginPath(), ctx.arc(120, 30, 18, Math.PI * 0.9, Math.PI * 1.95), ctx.stroke(), ctx.fillStyle = RIFLE_WHITE, ctx.beginPath(), ctx.moveTo(140, 22), ctx.lineTo(148, 36), ctx.lineTo(130, 34), ctx.closePath(), ctx.fill();
  }), addLabel("lr", 150, 56, () => {
    writeText("L", 40, 6, 30, 700, RIFLE_WHITE), writeText("R", 40, 116, 30, 700, RIFLE_WHITE), ctx.strokeStyle = RIFLE_WHITE, ctx.lineWidth = 5, ctx.beginPath(), ctx.moveTo(40, 30), ctx.lineTo(104, 30), ctx.stroke();
  }), addLabel("zero", 240, 44, () => {
    writeText("200 \xB7 300 \xB7 400", 30, 4, 24, 600, RIFLE_WHITE, 1);
  }), addLabel("push", 190, 44, () => {
    writeText("PUSH", 34, 6, 24, 700, RIFLE_DIM, 3);
  });
  for (let i = 2; i <= 44; i += 2) addLabel("t" + i, i < 10 ? 34 : 54, 44, () => {
    writeText(String(i), 40, 3, 24, 700, RIFLE_WHITE);
  });
  let texture = makeCanvasTexture(canvas);
  texture.anisotropy = 8, texture.colorSpace = THREE.SRGBColorSpace;
  let material = new THREE.MeshStandardMaterial({ map: texture, color: 16777215, transparent: true, roughness: 0.6, metalness: 0.1, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  return material.name = "kr7:marks", material.userData = { base: new THREE.Color(6974576), wear: 1, cells: cells }, material;
}
function getRifleMaterials() {
  if (rifleMaterials) return rifleMaterials;
  let materials = getWeaponMaterials(), wearMap = makeWearTexture(), tune = globalThis.WEAPON_TUNE || {}, tuned = (key, fallback) => tune[key] != null ? tune[key] : fallback, result = { metal: makeBodyMaterial("anodised", { color: tuned("cMetal", 5395289), metal: tuned("mMetal", 0.3), rough: tuned("rMetal", 0.4), n: materials.alu.normalMap, r: materials.alu.roughnessMap, nRep: 90, ns: 0.3, wear: [tuned("wFlat", 0.025), tuned("wEdge", 0.31), 0.8], edge: [0.55, 0.22], wearTile: 16, bare: 9409175, bareRM: [0.4, 1], alt: tuned("cMetal2", 4868945) }, wearMap), poly: makeBodyMaterial("polymer", { color: tuned("cPoly", 4145220), metal: 0, rough: tuned("rPoly", 0.52), n: materials.poly.normalMap, r: materials.poly.roughnessMap, nRep: 60, ns: 0.3, wear: [0.015, 0.2, 0.7], edge: [0.3, 0.18], wearTile: 13, bare: 6711147, bareRM: [0.42, 0], alt: tuned("cFde", 9205591), altBare: 11245690 }, wearMap), furn: makeBodyMaterial("furniture", { color: tuned("cFurn", 9205591), metal: 0, rough: tuned("rFurn", 0.68), n: materials.gripFDE.normalMap, r: materials.gripFDE.roughnessMap, nRep: 34, ns: 0.9, wear: [0.015, 0.18, 0.7], edge: [0.25, 0.15], wearTile: 13, bare: 11245690, bareRM: [0.5, 0] }, wearMap), hard: makeRifleHardwareMaterial(materials, wearMap), mark: makeRifleMarkMaterial(), world: new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.42, roughness: 0.56 }) };
  result.world.name = "kr7:world", result.world.userData = { base: new THREE.Color(3421755), wear: 1 };
  let studio = result.studio = { ...result }, retint = (material, color, altColor, altBare, metalness) => {
    let copy = material.clone();
    return copy.color.setHex(color), metalness != null && (copy.metalness = metalness), copy.userData = { ...material.userData, kr: { ...material.userData.kr, uAltCol: { value: new THREE.Color(altColor) }, uAltBare: { value: new THREE.Color(altBare) } } }, copy.onBeforeCompile = (shader) => {
      material.onBeforeCompile(shader), Object.assign(shader.uniforms, copy.userData.kr);
    }, copy.customProgramCacheKey = material.customProgramCacheKey, webgpuPort('weapon-finish')?.(copy, 'kr7-body'), copy;
  };
  return studio.metal = retint(result.metal, 3685185, 3356220, 10330278, 0.74), studio.poly = retint(result.poly, 2368550, 6182983, 8747368), studio.furn = retint(result.furn, 6182983, 6182983, 9667178), studio.hard = result.hard.clone(), studio.hard.color.setScalar(0.6), studio.hard.onBeforeCompile = result.hard.onBeforeCompile, studio.hard.customProgramCacheKey = result.hard.customProgramCacheKey, studio.hard.userData = result.hard.userData, rifleMaterials = result;
}
function makeRifleLabel(name, width, height) {
  let cell = getRifleMaterials().mark.userData.cells[name];
  if (!cell) throw new Error("kr7: unknown label " + name);
  height || (height = width / cell[4]);
  let geometry = new THREE.PlaneGeometry(width, height), uvs = geometry.attributes.uv;
  for (let i = 0; i < uvs.count; i++) uvs.setXY(i, cell[0] + uvs.getX(i) * (cell[2] - cell[0]), cell[1] + uvs.getY(i) * (cell[3] - cell[1]));
  return geometry.translate(0, 0, 0.05), normalizeGeometry(geometry);
}
function makeRifleWrappedLabel(name, radius, width, options = {}) {
  let cell = getRifleMaterials().mark.userData.cells[name];
  if (!cell) throw new Error("kr7: unknown label " + name);
  let height = options.h || width / cell[4], angle = (options.phi ?? 180) * RIFLE_DEG, start = options.u || 0, centerX = options.x || 0, centerY = options.y || 0, skinRadius = radius + 0.05, mesh = new FaceBuilder(), uvs = [], segments = Math.max(2, Math.ceil(height / radius / (10 * RIFLE_DEG))), flip = Math.cos(angle) < -1e-6 ? 1 : -1;
  for (let x = 0; x < segments; x++) {
    let corners = [];
    for (let [across, along] of [[0, x / segments], [1, x / segments], [1, (x + 1) / segments], [0, (x + 1) / segments]]) {
      let theta = angle - flip * (along - 0.5) * height / radius, forward = -start + flip * (across - 0.5) * width;
      corners.push({ p: [centerX + skinRadius * Math.cos(theta), centerY + skinRadius * Math.sin(theta), forward], n: [Math.cos(theta), Math.sin(theta), 0], t: [cell[0] + across * (cell[2] - cell[0]), cell[1] + along * (cell[3] - cell[1])] });
    }
    for (let [pointA, pointB, pointC] of [[corners[0], corners[1], corners[2]], [corners[0], corners[2], corners[3]]]) {
      let abx = pointB.p[0] - pointA.p[0], aby = pointB.p[1] - pointA.p[1], abz = pointB.p[2] - pointA.p[2], acx = pointC.p[0] - pointA.p[0], acy = pointC.p[1] - pointA.p[1], acz = pointC.p[2] - pointA.p[2];
      (aby * acz - abz * acy) * pointA.n[0] + (abz * acx - abx * acz) * pointA.n[1] > 0 ? (mesh.tri(pointA.p, pointB.p, pointC.p, [pointA.n, pointB.n, pointC.n]), uvs.push(...pointA.t, ...pointB.t, ...pointC.t)) : (mesh.tri(pointA.p, pointC.p, pointB.p, [pointA.n, pointC.n, pointB.n]), uvs.push(...pointA.t, ...pointC.t, ...pointB.t));
    }
  }
  let geometry = mesh.geo();
  return geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(uvs), 2)), geometry;
}
var RIFLE_DIMS = { B: 46, DECK: 24, TOP: 67, RT: 77, HG0: 163, HG1: 432, HGW: 19.5, CROWN: 452, FH: 50, RIB0: 163.23, PITCH: 10, RIB: 4.77, SIGHT: 35, TUBE: 14.8 }, slotCenter = (slot) => RIFLE_DIMS.RIB0 - 2.615 - RIFLE_DIMS.PITCH * slot;
function mirrorSection(points) {
  let mirrored = points.slice().reverse().map(([right, up]) => [-right, up, 0]);
  for (let i = 0; i < points.length; i++) points[i][2] === 2 && (mirrored[points.length - 2 - i][2] = 2);
  return points.map((point) => [point[0], point[1], point[2] || 0]).concat(mirrored);
}
var UPPER_PROFILE = [[15.2, 24], [15.2, 26], [16, 26.8], [16, 59.15, 2], [15.75, 59.75], [10.8, 64.7], [10.8, RIFLE_DIMS.TOP]], UPPER_FRONT_PROFILE = [[15.2, 24], [15.2, 26], [16, 26.8], [16, 51.65, 2], [15.75, 52.25], [11.5, 57.5], [10.8, 58.5]], upperSection = mirrorSection(UPPER_PROFILE), handguardOctagon = [[11, -19.5], [19.5, -11], [19.5, 9], [9, 19.5], [-9, 19.5], [-19.5, 9], [-19.5, -11], [-11, -19.5]], LOWER_REAR_OUTLINE = [[-48, 13, 4], [-18, 4, 6], [-4, -7, 4], [34, -7, 1.5], [40, -12, 1.5], [86, -12], [88, 14], [-34, 14], [-34, 38], [-48, 38]], LOWER_DECK_OUTLINE = [[-34, 24], [176, 24], [178, 12, 2], [171.5, 5, 3], [158, 5], [150, 13], [-30, 13], [-34, 16]], magwellBottom = (height) => -38 - (height - 88) * 0.11, MAGWELL_SIDE = [[86, 22], [160, 22], [160, 4], [157.6, magwellBottom(157.6)], [87.4, magwellBottom(87.4)], [86, -12]], GUARD_PATH = [[31.5, -20.6], [35.5, -26.5], [43, -37.5], [51, -42.8], [76, -43.6], [87.5, -36]], TRIGGER_PATH = [[61, -7], [58.8, -15], [57.4, -22], [57.6, -29], [59.8, -34.5]], GRIP_SHAPE = { c0: [14.5, -8], ax: [-0.2924, -0.9563], keys: [[-8, 1.5, 22.5, 12.3, 3.2], [6, 2.25, 23.25, 14.6, 3], [22, 0.6, 20.2, 15.9, 3.1], [44, 0, 20.5, 16.4, 3.5], [66, -0.1, 20.7, 15.9, 3.5], [80, 0.25, 21.6, 15.5, 2.8], [88, 0.5, 22.3, 15.7, 3]], s0: -8, s1: 88 }, gripTuned = false, sampleGrip = (station) => {
  if (!gripTuned) {
    gripTuned = true;
    let trim = (globalThis.WEAPON_TUNE && globalThis.WEAPON_TUNE.heel) ?? 4;
    for (let [key, weight] of [[4, 0.5], [5, 0.85], [6, 1]]) GRIP_SHAPE.keys[key][1] -= trim * weight, GRIP_SHAPE.keys[key][2] += trim * weight;
  }
  return sampleProfile(GRIP_SHAPE.keys, station);
}, gripSwells = null, getGripSwells = () => {
  if (gripSwells) return gripSwells;
  let tune = globalThis.WEAPON_TUNE || {}, gain = tune.swell ?? 1;
  return gripSwells = [[2, -0.5, 10, 0.45, (tune.sw1 ?? 3.6) * gain], [22, -0.35, 11, 0.4, (tune.sw2 ?? 2.2) * gain], [42, -0.6, 11, 0.4, (tune.sw3 ?? 0.4) * gain], [tune.sw4p ?? 60, tune.sw4q ?? -1, tune.sw4s ?? 12, tune.sw4c ?? 0.35, (tune.sw4 ?? 0) * gain]], gripSwells.g0 = tune.swg0 ?? 0.05, gripSwells.g1 = tune.swg1 ?? 0.3, gripSwells;
}, gripSwellAt = (station, height) => {
  let sum = 0, swells = getGripSwells(), fade = Math.min(1, Math.max(0, (swells.g0 - station) / swells.g1));
  if (fade <= 0) return 1;
  for (let swell of swells) {
    let acrossY = (height - swell[0]) / swell[2], alongS = (station - swell[1]) / swell[3];
    sum += swell[4] * Math.exp(-acrossY * acrossY - (alongS > 0 ? alongS * alongS : 0));
  }
  return 1 + sum * fade * fade * (3 - 2 * fade) / 16 * Math.min(1, Math.max(0, (height + 8) / 5)) * Math.min(1, Math.max(0, (88 - height) / 10));
};
var MAGAZINES = { std: { len: 113.4, rounds: 30, pad: 6.5 }, ext: { len: 176, rounds: 45, pad: 6.5 }, fast: { len: 113.4, rounds: 30, pad: 15 } }, MAG_CURVE_R = 419, MAG_HALF = 31.25, MAG_CENTRE = 121.25, MAG_TOP = 12, RIFLE_MAG_WIDTH = 22.4, magPoint = (arc, offset) => {
  let theta = arc / MAG_CURVE_R;
  return [MAG_CENTRE + MAG_CURVE_R * (1 - Math.cos(theta)) + offset * Math.cos(theta), -46 - MAG_CURVE_R * Math.sin(theta) + offset * Math.sin(theta)];
}, magPointAlias = (arc, offset) => magPoint(arc, offset);
function magazineOutline(kind) {
  let magazine = MAGAZINES[kind], segments = isFarDetail() ? 3 : Math.max(5, Math.round(magazine.len / 19)), points = [[MAG_CENTRE + MAG_HALF, MAG_TOP], [MAG_CENTRE + MAG_HALF, -46]];
  for (let i = 1; i <= segments; i++) points.push(magPoint(magazine.len * i / segments, MAG_HALF));
  for (let i = segments; i >= 1; i--) points.push(magPoint(magazine.len * i / segments, -MAG_HALF));
  return points.push([MAG_CENTRE - MAG_HALF, -46], [MAG_CENTRE - MAG_HALF, MAG_TOP]), points;
}
function floorplateOutline(kind) {
  let magazine = MAGAZINES[kind], isFast = kind === "fast";
  return [magPoint(magazine.len - 1.5, MAG_HALF + 2.4), magPoint(magazine.len + magazine.pad, MAG_HALF + (isFast ? 4.5 : 2.6)), magPoint(magazine.len + magazine.pad, -MAG_HALF - (isFast ? 3.5 : 2.2)), magPoint(magazine.len - 1.5, -MAG_HALF - 2)];
}
function magazineRibs(kind) {
  let magazine = MAGAZINES[kind], front = [], rear = [];
  for (let along = 4; along < magazine.len - 4; along += 12) front.push(magPoint(along, MAG_HALF + 0.9)), rear.push(magPoint(along, -MAG_HALF - 0.7));
  return front.push(magPoint(magazine.len - 4, MAG_HALF + 0.9)), rear.push(magPoint(magazine.len - 4, -MAG_HALF - 0.7)), { front: strokePoints(front, 2.6), fw: 9.5, rear: strokePoints(rear, 2.2), rw: 7 };
}
function magazineBase(kind) {
  let magazine = MAGAZINES[kind], length = magazine.len + magazine.pad, theta = length / MAG_CURVE_R;
  return { p: magPoint(length, 0), down: [Math.sin(theta), -Math.cos(theta)], len: length, hw: kind === "fast" ? 14.5 : 13.2 };
}
function addTopRail(builder, start, end, baseY, options = {}) {
  let railTop = RIFLE_DIMS.RT, neck = railTop - 3, put = options.alt ? (part) => builder.metal(markAlternate(part)) : (part) => builder.metal(part);
  if (isFarDetail()) {
    let points = [[start, baseY], [start, neck]];
    for (let tooth = Math.ceil((start + 0.6 - RIFLE_DIMS.RIB0) / RIFLE_DIMS.PITCH); RIFLE_DIMS.RIB0 + tooth * RIFLE_DIMS.PITCH + RIFLE_DIMS.RIB <= end - 0.4; tooth++) {
      let at = RIFLE_DIMS.RIB0 + tooth * RIFLE_DIMS.PITCH;
      points.push([at, neck], [at, railTop], [at + RIFLE_DIMS.RIB, railTop], [at + RIFLE_DIMS.RIB, neck]);
    }
    points.push([end, neck], [end, baseY]), put(gunProfile(points, 19.4));
    return;
  }
  let webPoints = [[-8.2, baseY], [8.2, baseY], [8.2, neck - 1.9], [10.1, neck], [-10.1, neck], [-8.2, neck - 1.9]];
  put(makeLoftedBody([{ u: start, pts: webPoints }, { u: end, pts: webPoints }], { capA: true, capB: true, bevA: options.bevA ?? 0.5, bevB: options.bevB ?? 0.5 }));
  let toothPoints = [[-10.1, neck], [10.1, neck], [10.35, neck + 0.25], [7.6, railTop], [-7.6, railTop], [-10.35, neck + 0.25]];
  for (let tooth = Math.ceil((start + 0.6 - RIFLE_DIMS.RIB0) / RIFLE_DIMS.PITCH); RIFLE_DIMS.RIB0 + tooth * RIFLE_DIMS.PITCH + RIFLE_DIMS.RIB <= end - 0.4; tooth++) {
    let at = RIFLE_DIMS.RIB0 + tooth * RIFLE_DIMS.PITCH;
    put(makeLoftedBody([{ u: at, pts: toothPoints }, { u: at + RIFLE_DIMS.RIB, pts: toothPoints }], { capA: true, capB: true, bevA: 0.35, bevB: 0.35 }));
  }
}
function addRailNumbers(builder, start, end, first) {
  let number = first;
  for (let i = 60; i >= -40; i--) {
    let at = slotCenter(i);
    at < start + 3 || at > end - 3 || i & 1 || (number <= 44 && builder.mark(mountGeometry(makeRifleLabel("t" + number, number < 10 ? 2.2 : 3.4, 2.9), [0, RIFLE_DIMS.RT - 3, at], "T", 90)), number += 2);
  }
}
var EJECT_PORT = { u0: 58, u1: 130, y0: 39, y1: 57.5, r: 13.2 };
function buildUpperReceiver(builder) {
  let section = upperSection, front = mirrorSection(UPPER_FRONT_PROFILE);
  if (builder.metal(makeLoftedBody([{ u: -34, pts: front }, { u: -15, pts: section }, { u: EJECT_PORT.u0, pts: section }], { capA: true, capB: 0.3, bevA: 0.6 })), isFarDetail()) builder.metal(makeLoftedBody([{ u: EJECT_PORT.u0, pts: section }, { u: EJECT_PORT.u1, pts: section }], {})), builder.hard("black", mountGeometry(makeFacingQuad(EJECT_PORT.u1 - EJECT_PORT.u0, EJECT_PORT.y1 - EJECT_PORT.y0, 0.25), [16, (EJECT_PORT.y0 + EJECT_PORT.y1) / 2, (EJECT_PORT.u0 + EJECT_PORT.u1) / 2], "R")), builder.hard("nib", mountGeometry(makeFacingQuad(EJECT_PORT.u1 - EJECT_PORT.u0 - 8, 9, 0.4), [16, RIFLE_DIMS.B + 2, (EJECT_PORT.u0 + EJECT_PORT.u1) / 2 - 2], "R"));
  else {
    let angle0 = Math.asin((EJECT_PORT.y0 - RIFLE_DIMS.B) / EJECT_PORT.r), angle1 = Math.asin((EJECT_PORT.y1 - RIFLE_DIMS.B) / EJECT_PORT.r) - RADIANS_TURN, steps = 22, ring = [[15.2, 24, 0], [15.2, 26, 0], [16, 26.8, 0], [16, EJECT_PORT.y0, 0]];
    for (let i = 0; i <= steps; i++) {
      let angle = angle0 + (angle1 - angle0) * i / steps;
      ring.push([Math.cos(angle) * EJECT_PORT.r, RIFLE_DIMS.B + Math.sin(angle) * EJECT_PORT.r, 9]);
    }
    ring.push([16, EJECT_PORT.y1, 0], ...section.slice(3)), builder.metal(makeLoftedBody([{ u: EJECT_PORT.u0, pts: ring }, { u: EJECT_PORT.u1, pts: ring }], { ao: (ringIndex, column, point) => point[2] === 9 ? 0.32 : 1, crease: 0.35 }));
  }
  builder.metal(makeLoftedBody([{ u: EJECT_PORT.u1, pts: section }, { u: 160, pts: section }], { capA: 0.3, capB: true, bevB: 0.6 }));
  let sideOutline = [[-30, 30, 1], [156, 30, 1.5], [156, 58.4, 1.5], [-14.5, 58.4, 1], [-30, 51.8, 1]], windowRear = [[-6, 36.5, 1.5], [84, 36.5, 1.5], [90, 42.5, 1.5], [90, 54, 1.5], [1, 54, 1.5], [-6, 47, 1.5]], windowFront = [[124, 36.5, 1.5], [150, 36.5, 1.5], [150, 54, 1.5], [124, 54, 1.5]];
  if (builder.metal(gunProfile(sideOutline, 1.2, { x: -16.6, b: 0.4, holes: [windowRear, windowFront] })), builder.metal(gunProfile(sideOutline, 1.2, { x: 16.6, b: 0.4, holes: [rectPoints(EJECT_PORT.u0 + 1.6, EJECT_PORT.y0 + 0.5, EJECT_PORT.u1 - 1.6, EJECT_PORT.y1 - 0.5, 2.2), [[-8, 36.5, 1.5], [30, 36.5, 1.5], [30, 46, 1.5], [22, 54, 1.5], [-8, 54, 1.5]]] })), isFarDetail() || (builder.metal(makeExtrudedBody([[-10.8, RIFLE_DIMS.TOP - 0.1], [10.8, RIFLE_DIMS.TOP - 0.1], [9.6, RIFLE_DIMS.TOP + 2.2], [-9.6, RIFLE_DIMS.TOP + 2.2]], -15, -11.4, { c: 0.3, b: 0.3 })), builder.mark(mountGeometry(makeRifleLabel("proof", 7.5), [-16.02, 45.5, 137], "L"), mountGeometry(makeRifleLabel("warn", 40), [17.22, 33.4, 96], "R"))), builder.metal(gunPlan([[16.4, 31], [16.4, 57.5], [23, 54.5, 1.5], [23, 49.5, 1.5]], 17.5, { y: 40.5, b: 1 })), builder.hard("steel", makePin(1.5, EJECT_PORT.u0 - 3, EJECT_PORT.u1 + 3, { x: COVER_ROD.x, y: COVER_ROD.y, seg: 8 })), !isFarDetail()) for (let collar of [EJECT_PORT.u0 - 3.4, EJECT_PORT.u1 + 2.2]) builder.hard("steel", makePin(2.1, collar, collar + 1.2, { x: COVER_ROD.x, y: COVER_ROD.y, seg: 8 }));
  isFarDetail() && buildDustCover(builder), addTopRail(builder, -11.5, 158, RIFLE_DIMS.TOP), isFarDetail() || addRailNumbers(builder, -11.5, 158, 2);
}
var COVER_ROD = { x: 17.9, y: EJECT_PORT.y0 - 1.3, u: (EJECT_PORT.u0 + EJECT_PORT.u1) / 2 };
function buildDustCover(builder) {
  let panels = [gunProfile(rectPoints(EJECT_PORT.u0 + 0.5, 19.2, EJECT_PORT.u1 - 0.5, 36.4, 2), 1.3, { x: 0, b: 0.4 })];
  isFarDetail() || panels.push(gunProfile(rectPoints(EJECT_PORT.u0 + 5, 22.4, EJECT_PORT.u1 - 5, 33.4, 1.5), 0.7, { x: 0.9, b: 0.3 }), gunProfile(rectPoints(91, 19.6, 97, 22.6, 0.8), 2.2, { x: 0.4, b: 0.3 }));
  for (let panel of panels) builder.metal(placeTilted(panel, [18.3, 0, 0], [0, 0, 7], [0, 37.7, 0]));
}
function buildBoltCarrier(builder) {
  let bore = RIFLE_DIMS.B;
  if (!isFarDetail()) {
    builder.hard("nib", revolveToolProfile([[36, 0], [36, 12.5], [104, 12.5], [106, 11.6, 1], [124, 11.6], [125.5, 10.4, 1], [125.5, 0]], { y: bore, seg: 16 }));
    for (let i = 0; i < 7; i++) builder.hard("steel", darken(mountGeometry(makeFacingQuad(1.3, 4.6, 0.05), [12.5, bore - 0.5, 78 + i * 3.4], "R"), 0.55));
    for (let at of [111, 116.5]) builder.hard("black", mountGeometry(makeFacingDisc(1.3, 8, 0.05), [10.05, bore + 5.84, at], [[0.86, 0.5, 0], [0, 0, -1]]));
    builder.hard("steel", revolveToolProfile([[125.5, 0], [125.5, 9.3], [143, 9.3], [144, 8.6, 1], [149, 8.6], [149, 0]], { y: bore, seg: 14 }));
    for (let tooth = 0; tooth < 7; tooth++) builder.hard("steel", rollAbout(gunProfile(rectPoints(143.5, bore + 7.6, 149, bore + 10.4), 3.4, { b: 0.4 }), tooth * 360 / 7 + 12, bore));
    builder.hard("oxide", gunProfile(rectPoints(133, bore - 2.6, 148.6, bore + 2.6, 0.6), 2.2, { x: 9.2, b: 0.4 }));
  }
}
function buildChamberRound(builder) {
  isFarDetail() || placeCartridge(builder, 0, RIFLE_DIMS.B, 149.2);
}
var CHARGE_HANDLE = { y0: 59.2, h: 5.2, u0: -51.5, u1: -41, hw: 24.5, hinge: [-8, 61.8, -43] }, latchOutline = (side) => [[side * 7, -41, 0.6], [side * 25.5, -41.6, 1.2], [side * 27.6, -45.2, 1.5], [side * 25, -46.6, 1], [side * 7, -44.4, 0.6]];
function buildChargingHandle(builder) {
  let top = CHARGE_HANDLE.y0;
  if (builder.hard("alu", gunPlan([[-5.5, 20], [5.5, 20], [5.5, -40.5], [7.5, -44.6, 1], [24.5, -46.6, 1.5], [24.5, -51.5, 3], [-24.5, -51.5, 3], [-24.5, -46.6, 1.5], [-7.5, -44.6, 1], [-5.5, -40.5]], CHARGE_HANDLE.h, { y: top, b: 0.9 })), builder.hard("steel", gunPlan(latchOutline(1), 4.2, { y: top + 0.5, b: 0.7 })), !isFarDetail()) {
    builder.hard("shadow", mountGeometry(makeFacingQuad(22, 3.2, 0.04), [0, top + CHARGE_HANDLE.h, -28], "T", 90));
    for (let i = 0; i < 5; i++) builder.hard("alu", gunProfile(rectPoints(-52.1, top + 0.9, -51.3, top + CHARGE_HANDLE.h - 0.9), 3, { x: -9 + i * 4.5, b: 0.25 }));
    for (let i = 0; i < 4; i++) builder.hard("steel", gunProfile(rectPoints(-41.9 - i * 0.07, top + 1.1, -40.9 - i * 0.07, top + 4.1), 1.3, { x: 14 + i * 2.6, b: 0.25 }));
    builder.hard("oxide", aimGeometry(makePin(1.5, 0, CHARGE_HANDLE.h + 0.5, { seg: 8 }), "y+", [8, top - 0.25, -43]));
  }
}
function buildChargingLatch(builder) {
  let top = CHARGE_HANDLE.y0;
  if (builder.hard("steel", gunPlan(latchOutline(-1), 4.2, { y: top + 0.5, b: 0.7 })), !isFarDetail()) {
    for (let i = 0; i < 4; i++) builder.hard("steel", gunProfile(rectPoints(-41.9 - i * 0.07, top + 1.1, -40.9 - i * 0.07, top + 4.1), 1.3, { x: -14 - i * 2.6, b: 0.25 }));
    builder.hard("oxide", aimGeometry(makePin(1.5, 0, CHARGE_HANDLE.h + 0.5, { seg: 8 }), "y+", [-8, top - 0.25, -43]));
  }
}
var LOWER_DIMS = { selector: [10, 12], catchPivot: [106, 23.4], magRel: [78, 6], trigPivot: [60.5, -7], takedown: [-20, 17], pivot: [166, 14.5], trigPin: [50, 3], hamPin: [29, 8], housingHW: 12.5, deckHW: 15.2, wellHW: 14.5, wellIn: 11.6, catchX: -20.8, magRelX: 16.4, selX: 16.7 };
function buildLowerReceiver(builder) {
  let housingHalf = LOWER_DIMS.housingHW, deckHalf = LOWER_DIMS.deckHW, wellHalf = LOWER_DIMS.wellHW;
  builder.metal(gunProfile(LOWER_REAR_OUTLINE, housingHalf * 2, { b: 0.9 })), builder.metal(gunProfile(LOWER_DECK_OUTLINE, deckHalf * 2, { b: 0.7 })), builder.metal(revolveToolProfile([[-48, 14.9], [-48, 17], [-47.2, 17.8, 1], [-34.8, 17.8], [-34, 17, 1], [-34, 14.9]], { y: RIFLE_DIMS.B, seg: 24 }));
  let windowRight = [[97, -29, 2], [150.5, -34.8, 2], [151.5, 13.5, 2], [105, 13.5, 4], [97, 5.5, 3]], windowLeft = [[97, -29, 2], [150.5, -34.8, 2], [151.5, -4, 2], [97, -4, 2]];
  for (let side of [-1, 1]) builder.metal(gunProfile(MAGWELL_SIDE, 1.9, { x: side * 12.55, b: 0.3 })), builder.metal(gunProfile(MAGWELL_SIDE, 1, { x: side * 14, b: 0.4, holes: [side < 0 ? windowRight : windowLeft] }));
  if (builder.metal(gunProfile([[155.2, 22], [160, 22], [160, 4], [157.6, magwellBottom(157.6)], [155.2, magwellBottom(155.2)]], wellHalf * 2, { b: 0.6 })), builder.metal(gunProfile([[86, 20], [89.2, 20], [89.2, magwellBottom(89.2)], [87.4, magwellBottom(87.4)], [86, -12]], wellHalf * 2, { b: 0.6 })), !isFarDetail()) {
    let lipRing = (front, rear, width, inset, drop) => {
      let ring = [], corners = [[width - drop, front - drop, 0], [rear + drop, front - drop, 90], [rear + drop, -front + drop, 180], [width - drop, -front + drop, 270]];
      for (let [cornerZ, cornerY, startDeg] of corners) for (let step = 0; step <= 4; step++) {
        let angle = (startDeg + 90 * step / 4) * DEG_TO_RAD, y = cornerZ + Math.cos(angle) * drop, py = cornerY + Math.sin(angle) * drop;
        ring.push([py, magwellBottom(y) + inset, -y]);
      }
      return ring;
    };
    builder.metal(makeSkin([lipRing(14.5, 86, 160, 9, 2.5), lipRing(14.6, 85.9, 160.2, 7, 2.6), lipRing(17, 83.6, 162.6, 0.6, 4), lipRing(16.6, 84, 162.2, 0, 3.8), lipRing(15.2, 85.4, 160.8, 0, 2.8), lipRing(11.7, 89.1, 155.3, 6.5, 1.2)], { crease: 0.5, flag: (ringIndex) => [ringIndex === 2 || ringIndex === 3 ? 2 : 1, ringIndex === 4 ? 0.55 : 1] }));
    for (let side of [-1, 1]) builder.hard("shadow", darken(gunProfile(rectPoints(89.4, -32, 155, 21), 0.2, { x: side * 11.55, b: 0 }), 0.6));
    builder.hard("black", gunProfile(rectPoints(89.4, 21, 155, 21.6), 23, { b: 0 }), gunSection(boxPoints(23.2, 52, 0, 0, -6), 0.2, { u: 89.3, b: 0 }), gunSection(boxPoints(23.2, 60, 0, 0, -10), 0.2, { u: 155, b: 0 })), builder.hard("steel", gunProfile(rectPoints(134, 18.6, 153, 20.4, 0.4), 14, { b: 0.3 }));
    for (let i = 0; i < 5; i++) builder.metal(gunProfile(rectPoints(159.6, -33 + i * 7.4, 161, -30.2 + i * 7.4), 22, { b: 0.45 }));
    for (let side of [-1, 1]) {
      let face = side > 0 ? "R" : "L";
      builder.metal(gunPlan([[side * 12.2, 62], [side * 14.4, 86.4], [side * 12.2, 86.4]], 24, { y: -11.5, b: 0.5 })), builder.metal(mountGeometry(makePlate(polygonPoints(10, 6.9), 0.9, { b: 0.35 }), [side * deckHalf, LOWER_DIMS.pivot[1], LOWER_DIMS.pivot[0]], face), mountGeometry(makePlate(polygonPoints(10, 6.9), 0.9, { b: 0.35 }), [side * deckHalf, LOWER_DIMS.takedown[1], LOWER_DIMS.takedown[0]], face)), builder.metal(gunProfile([[-10, -3.2, 1.2], [52, -8.4, 1.2], [64, -8.4, 1.2], [70, -1.5, 1], [-12, 3, 1]], 0.8, { x: side * (housingHalf + 0.4), b: 0.35 }));
    }
  }
  for (let side of [-1, 1]) {
    for (let [pinU, pinY] of [LOWER_DIMS.pivot, LOWER_DIMS.takedown]) builder.hard("oxide", aimedPin(3.7, 1.3, side > 0 ? "x+" : "x-", [side * (deckHalf + 0.7), pinY, pinU], { seg: 10, c: 0.45 })), !isFarDetail() && side < 0 && builder.hard("black", mountGeometry(makeFacingDisc(1.1, 8, 0.03), [side * (deckHalf + 2), pinY, pinU], "L"));
    if (!isFarDetail()) for (let [pinU, pinY] of [LOWER_DIMS.trigPin, LOWER_DIMS.hamPin]) builder.hard("oxide", aimedPin(1.95, 0.9, side > 0 ? "x+" : "x-", [side * (housingHalf + 0.1), pinY, pinU], { seg: 10, c: 0.3 }));
  }
  if (builder.metal(gunProfile(strokePoints(GUARD_PATH, 3.2), 15, { b: 0.9 })), !isFarDetail()) {
    builder.metal(mountGeometry(makePlate(polygonPoints(14, 7.6), 2.6, { b: 0.6, holes: [polygonPoints(10, 5)] }), [housingHalf, LOWER_DIMS.magRel[1], LOWER_DIMS.magRel[0]], "R")), builder.hard("shadow", mountGeometry(makeFacingDisc(5, 14, 0.05), [housingHalf, LOWER_DIMS.magRel[1], LOWER_DIMS.magRel[0]], "R"));
    for (let at of [98.5, 111.5]) builder.metal(gunProfile(rectPoints(at, 16.5, at + 3, 26.5, 0.8), 3.6, { x: -(deckHalf + 1.5), b: 0.5 }));
    builder.hard("oxide", makePin(1.1, 98, 115, { x: -(deckHalf + 1.8), y: LOWER_DIMS.catchPivot[1], seg: 6, c: 0 }));
    for (let side of [-1, 1]) {
      let face = side > 0 ? "R" : "L", [pivotU, pivotY] = LOWER_DIMS.selector, faceX = side * (housingHalf + 0.02);
      builder.metal(mountGeometry(makePlate(polygonPoints(12, 6.6), 0.7, { b: 0.3 }), [side * housingHalf, pivotY, pivotU], face)), builder.mark(mountGeometry(makeRifleLabel("safe", 4.6), [faceX, pivotY - 1.6, pivotU + 21.5], face), mountGeometry(makeRifleLabel("semi", 4.6), [side * (deckHalf + 0.02), pivotY + 7.6, pivotU], face), mountGeometry(makeRifleLabel("auto", 4.6), [faceX, pivotY - 5.6, pivotU - 15.5], face));
    }
    builder.mark(mountGeometry(makeRifleLabel("kr7", 44), [-(wellHalf - 1 + 0.02), -6.5, 125], "L"), mountGeometry(makeRifleLabel("sn", 21), [-(housingHalf + 0.02), 7.6, 48], "L")), builder.mark(mountGeometry(makeRifleLabel("dm", 17), [wellHalf - 1 + 0.02, -17, 124], "R"), mountGeometry(makeRifleLabel("gh", 15), [housingHalf + 0.02, 6.5, 43], "R"));
  }
}
function buildSelector(builder) {
  let [pivotU, pivotY] = LOWER_DIMS.selector, halfWidth = LOWER_DIMS.housingHW;
  for (let side of [-1, 1]) {
    let face = side > 0 ? "R" : "L", leverLength = side < 0 ? 21 : 14, direction = side < 0 ? 1 : -1;
    if (builder.hard("oxide", aimedPin(4.6, 3.4, side > 0 ? "x+" : "x-", [side * (halfWidth + 0.6), pivotY, pivotU], { seg: 10, c: 0.5 })), !isFarDetail()) {
      builder.hard("oxide", mountGeometry(makePlate([[-3 * direction, -3.2, 1], [leverLength * direction, -2.4, 1.6], [leverLength * direction, 2.4, 1.6], [-3 * direction, 3.2, 1]], 2.6, { b: 0.6 }), [side * (halfWidth + 1.6), pivotY, pivotU], face));
      for (let i = 0; i < 4; i++) builder.hard("oxide", mountGeometry(makePlate(boxPoints(1, 4.2, 0, direction * (leverLength - 2.2 - i * 2.2), 0), 0.6, { b: 0.2 }), [side * (halfWidth + 4.2), pivotY, pivotU], face));
      builder.mark(mountGeometry(makeRifleLabel("wline", 4.5, 0.7), [side * (halfWidth + 4.22), pivotY, pivotU - 5], face));
    }
  }
}
function buildBoltCatch(builder) {
  let catchX = LOWER_DIMS.catchX;
  if (builder.hard("steel", gunProfile([[100.5, 17.5, 1], [111, 17.5, 1], [112, 29, 1], [117, 33, 2], [117, 47, 3], [105, 51, 3], [99.5, 36, 2]], 3.2, { x: catchX + 1.6, b: 0.8 })), !isFarDetail()) {
    for (let i = 0; i < 5; i++) builder.hard("steel", gunProfile(rectPoints(103.5, 35.6 + i * 3, 115, 37 + i * 3), 0.9, { x: catchX - 0.3, b: 0.3 }));
    builder.hard("steel", gunProfile(rectPoints(101, 18.5, 110.5, 23.5), 1, { x: catchX - 0.2, b: 0.3 }));
  }
}
function buildMagRelease(builder) {
  let [releaseU, releaseY] = LOWER_DIMS.magRel, halfWidth = LOWER_DIMS.housingHW;
  if (builder.hard("steel", aimedPin(4.5, LOWER_DIMS.magRelX - halfWidth, "x+", [halfWidth, releaseY, releaseU], { seg: 12, c: 0.5 })), !isFarDetail()) {
    for (let i = 0; i < 4; i++) builder.hard("steel", gunProfile(rectPoints(releaseU - 3.6 + i * 2.1, releaseY - 3, releaseU - 2.7 + i * 2.1, releaseY + 3), 0.5, { x: LOWER_DIMS.magRelX + 0.15, b: 0.2 }));
    builder.hard("steel", gunProfile(rectPoints(70, releaseY - 3.3, 90.5, releaseY + 3.3, 1.2), 1.8, { x: -(halfWidth + 0.5), b: 0.5 })), builder.hard("oxide", aimedPin(1.5, 0.5, "x-", [-(halfWidth + 1.4), releaseY, releaseU], { seg: 8, c: 0.2 }));
  }
}
function buildTrigger(builder) {
  builder.hard("oxide", gunProfile(strokePoints(TRIGGER_PATH, 4.2), 6.6, { b: 1.3, bs: 2, soft: true }));
}
function buildPistolGrip(builder) {
  let stations = isFarDetail() ? [-8, 20, 50, 88] : [-8, -2, 6, 14, 22, 30, 38, 46, 54, 62, 70, 78, 84, 88], segments = isFarDetail() ? 10 : 24, rings = [], gripPoint = (station, across, along) => [along, GRIP_SHAPE.c0[1] + GRIP_SHAPE.ax[1] * station + GRIP_SHAPE.ax[0] * across, -(GRIP_SHAPE.c0[0] + GRIP_SHAPE.ax[0] * station - GRIP_SHAPE.ax[1] * across)];
  for (let station of stations) {
    let [, front, back, halfWidth, power] = sampleGrip(station), ring = [], x = 2 / power;
    for (let i = 0; i < segments; i++) {
      let angle = i / segments * RADIANS_TURN, cos = Math.cos(angle), sin = Math.sin(angle), cosPow = Math.sign(cos) * Math.pow(Math.abs(cos), x);
      ring.push(gripPoint(station, front + back * cosPow, halfWidth * gripSwellAt(cosPow, station) * Math.sign(sin) * Math.pow(Math.abs(sin), x)));
    }
    rings.push(ring);
  }
  if (!isFarDetail()) {
    let [, front, back, halfWidth] = sampleGrip(88), cap = [];
    for (let i = 0; i < segments; i++) {
      let angle = i / segments * RADIANS_TURN;
      cap.push(gripPoint(89.8, front + (back - 2.4) * Math.cos(angle), (halfWidth - 2.4) * Math.sin(angle)));
    }
    rings.push(cap);
  }
  if (builder.furn(makeSkin(rings, { capB: true, crease: 0.75 })), isFarDetail()) return;
  let skinPoint = (station, angle, lift) => {
    let [, front, back, halfWidth, power] = sampleGrip(station), exponent = 2 / power, cos = Math.cos(angle), sin = Math.sin(angle), across = back * Math.sign(cos) * Math.pow(Math.abs(cos), exponent), side = halfWidth * gripSwellAt(across / back, station) * Math.sign(sin) * Math.pow(Math.abs(sin), exponent), norm = Math.hypot(across / back, side / halfWidth) || 1;
    return gripPoint(station, front + across + lift * (across / back) / norm, side + lift * (side / halfWidth) / norm);
  }, skinPatch = (from, to, angle0, angle1, lift, alongSteps, aroundSteps, edgeShade = 1) => {
    let patch = new FaceBuilder(), vertex = (row, column) => skinPoint(from + (to - from) * row / alongSteps, angle0 + (angle1 - angle0) * column / aroundSteps, row === 0 || row === alongSteps || column === 0 || column === aroundSteps ? 0.05 : lift);
    for (let row = 0; row < alongSteps; row++) for (let column = 0; column < aroundSteps; column++) patch.quad(vertex(row, column), vertex(row, column + 1), vertex(row + 1, column + 1), vertex(row + 1, column), null, row === 0 || row === alongSteps - 1 || column === 0 || column === aroundSteps - 1 ? edgeShade : 1);
    return creaseGeometry(patch.geo(), 0.9);
  };
  for (let i = 0; i < 9; i++) builder.furn(skinPatch(26 + i * 6.2, 29.4 + i * 6.2, -0.62, 0.62, 0.9, 2, 4, 2));
  builder.hard("rubber", skinPatch(14, 80, Math.PI - 0.5, Math.PI + 0.5, 0.7, 11, 4, 2));
  let taperedPatch = (from, to, angle0, angle1, lift, alongSteps, aroundSteps, roundness = 3.2) => {
    let patch = new FaceBuilder(), midStation = (from + to) / 2, halfSpan = (to - from) / 2, midAngle = (angle0 + angle1) / 2, halfAngle = (angle1 - angle0) / 2, vertex = (row, column) => {
      let at = from + (to - from) * row / alongSteps, taper = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(at - midStation) / halfSpan, roundness)), 1 / roundness);
      return skinPoint(at, midAngle + halfAngle * (0.45 + 0.55 * taper) * (2 * column / aroundSteps - 1), row === 0 || row === alongSteps || column === 0 || column === aroundSteps ? 0.05 : lift);
    };
    for (let row = 0; row < alongSteps; row++) for (let column = 0; column < aroundSteps; column++) patch.quad(vertex(row, column), vertex(row, column + 1), vertex(row + 1, column + 1), vertex(row + 1, column), null, row === 0 || row === alongSteps - 1 || column === 0 || column === aroundSteps - 1 ? 2 : 1);
    return creaseGeometry(patch.geo(), 0.9);
  };
  for (let side of [1, -1]) {
    let sideAngle = side > 0 ? Math.PI / 2 : 3 * Math.PI / 2, from = side > 0 ? sideAngle - 0.56 : sideAngle - 0.66, to = side > 0 ? sideAngle + 0.66 : sideAngle + 0.56;
    builder.hard("rubber", taperedPatch(11, 70, from, to, 0.75, 14, 6));
    for (let at of [75.5, 79.5]) builder.furn(skinPatch(at, at + 1.9, from + 0.08, to - 0.08, 0.5, 2, 5, 2));
  }
  {
    let spot = skinPoint(40, 3 * Math.PI / 2 + 0.03, 0.82);
    builder.mark(mountGeometry(makeRifleLabel("roundel", 9.5), [spot[0], spot[1], -spot[2]], "L", 17));
  }
  let capCentre = gripPoint(89.9, sampleGrip(88)[1], 0), capBasis = [[0, GRIP_SHAPE.ax[1], -GRIP_SHAPE.ax[0]], [1, 0, 0]];
  builder.hard("poly", mountGeometry(makePlate(boxPoints(24, 19, 5), 0.8, { b: 0.3 }), [capCentre[0], capCentre[1], -capCentre[2]], capBasis)), builder.hard("oxide", mountGeometry(makePlate(polygonPoints(12, 2.6), 0.5, { b: 0.2 }), [capCentre[0], capCentre[1] - 0.7, -capCentre[2] - 0.2], capBasis));
}
function buildBarrel(builder, withHider) {
  let bore = RIFLE_DIMS.B, shadeUnderGuard = (geometry) => bakeShade(geometry, (skipX, skipY, station) => station > RIFLE_DIMS.HG0 && station < RIFLE_DIMS.HG1 - 4 ? 0.6 : 1);
  if (builder.hard("steel", revolveToolProfile([[160, 14], [160, 16.8, 1], [166.5, 16.8], [167, 14, 1]], { y: bore, seg: 20 })), builder.hard("steel", shadeUnderGuard(revolveToolProfile([[164, 12.6], [198, 12.6], [203, 10.6, 1], [317, 10.6], [318, 11.2], [348, 11.2], [349, 9.3, 1], [444, 9.3], [445, 9.8, 1], [RIFLE_DIMS.CROWN - 0.4, 9.8], [RIFLE_DIMS.CROWN, 9.3, 1], [RIFLE_DIMS.CROWN, 3.4]], { y: bore, seg: 18 }))), isFarDetail()) builder.hard("steel", gunProfile(rectPoints(319, bore + 7, 347, bore + 16), 13));
  else {
    builder.hard("steel", shadeUnderGuard(revolveToolProfile([[319, 11.2], [319, 13.4], [320, 14, 1], [345, 14], [346, 13.4, 1], [346, 11.2]], { y: bore, seg: 16 }))), builder.hard("steel", shadeUnderGuard(gunProfile([[318.5, bore + 7, 1], [347, bore + 7, 1], [347, bore + 16.4, 2], [322, bore + 16.4, 2], [318.5, bore + 13.5, 1]], 13.5, { b: 0.7 }))), builder.hard("oxide", shadeUnderGuard(revolveToolProfile([[346.5, 3.2], [347.5, 4.3, 1, 0.5], [354, 4.3, 0, 0.5], [354.8, 3.6, 1], [354.8, 0]], { y: bore + 12.2, flute: { n: 10 } }))), builder.hard("steel", shadeUnderGuard(revolveToolProfile([[296, 3.6], [297, 4.1, 1], [318.5, 4.1]], { y: bore + 12.2, seg: 10 })), shadeUnderGuard(makePin(2.4, 166, 297, { y: bore + 12.2, seg: 8, c: 0 })));
    for (let side of [-1, 1]) builder.hard("oxide", shadeUnderGuard(aimedPin(1.6, 0.6, side > 0 ? "x+" : "x-", [side * 6.6, bore + 12, 332], { seg: 8, c: 0.2 })));
    builder.mark(makeRifleWrappedLabel("brl", 9.3, 34, { phi: 148, u: 414, y: bore, h: 2.6 }));
  }
  withHider ? buildFlashHider(builder) : builder.hard("black", mountGeometry(makeFacingDisc(3.4, 10, 0.02), [0, bore, RIFLE_DIMS.CROWN], "F"));
}
function buildFlashHider(builder) {
  let bore = RIFLE_DIMS.B, crown = RIFLE_DIMS.CROWN, length = RIFLE_DIMS.FH;
  if (isFarDetail()) {
    builder.hard("steel", revolveToolProfile([[crown, 9.3], [crown + 2, 11.2], [crown + 11, 11.2], [crown + 12, 10.6], [crown + 17, 10.6], [crown + 18, 9.8], [crown + length - 3, 9.8], [crown + length, 8.4], [crown + length, 5.6], [crown + 18, 5.6]], { y: bore, seg: 12 }));
    return;
  }
  builder.hard("bright", revolveToolProfile([[crown, 8.4], [crown + 0.3, 9.6, 1], [crown + 1.7, 9.6], [crown + 2, 8.4, 1]], { y: bore, seg: 16 })), builder.hard("steel", gunSection(polygonPoints(8, 11.2 / Math.cos(Math.PI / 8), Math.PI / 8, 0, bore), 9, { u: crown + 2.1, b: 0.6 })), builder.hard("steel", revolveToolProfile([[crown + 11, 5.4], [crown + 11, 10.2], [crown + 11.6, 10.8, 1], [crown + 17, 10.8], [crown + 17.6, 10.3, 1], [crown + 17.6, 5.6]], { y: bore, seg: 20 })), builder.hard("black", revolveToolProfile([[crown + 17.5, 5.5], [crown + 9, 5.5], [crown + 9, 0]], { y: bore, seg: 12 }));
  for (let prong = 0; prong < 3; prong++) {
    let startAngle = (90 + prong * 120 - 36) * DEG_TO_RAD, endAngle = (90 + prong * 120 + 36) * DEG_TO_RAD, steps = 5, prongSection = (outer, inner, gap) => {
      let points = [];
      for (let i = 0; i <= steps; i++) {
        let angle = startAngle + gap + (endAngle - startAngle - 2 * gap) * i / steps;
        points.push([Math.cos(angle) * outer, bore + Math.sin(angle) * outer, 0]);
      }
      for (let i = steps; i >= 0; i--) {
        let angle = startAngle + gap + (endAngle - startAngle - 2 * gap) * i / steps;
        points.push([Math.cos(angle) * inner, bore + Math.sin(angle) * inner, i === 0 ? 0 : 9]);
      }
      return points;
    };
    builder.hard("steel", makeLoftedBody([{ u: crown + 17.2, pts: prongSection(10.3, 5.6, 0) }, { u: crown + length - 3, pts: prongSection(10, 5.6, 0.02) }, { u: crown + length, pts: prongSection(8.6, 6.4, 0.12) }], { capB: true, crease: 0.45, ao: (ringIndex, column, point) => point[2] === 9 ? 0.45 : 1 }));
  }
}
function buildHandguard(builder) {
  let bore = RIFLE_DIMS.B, wall = 2.6, start = RIFLE_DIMS.HG0, end = RIFLE_DIMS.HG1, octagon = handguardOctagon, shellPoints = octagon.map((point) => [point[0], point[1] + bore]);
  if (isFarDetail()) {
    let panel = (centre, halfWidth, halfHeight) => [[centre - halfWidth, -halfHeight], [centre + halfWidth, -halfHeight], [centre + halfWidth, halfHeight], [centre - halfWidth, halfHeight]];
    for (let side = 0; side < 8; side++) {
      let here = octagon[side], next = octagon[(side + 1) % 8], x = (here[0] + next[0]) / 2, midX = (here[1] + next[1]) / 2, midY = Math.hypot(next[0] - here[0], next[1] - here[1]), width = Math.hypot(x, midX), y = Math.atan2(midX, x), radius = Math.abs(x) < 1 && midX > 0, angle = Math.abs(midX) < 1 || Math.abs(x) < 1, isTop = radius ? null : angle ? [205, 245, 285, 325, 365, 405].map((isFlat) => panel(isFlat, 16, 3.5)) : midX > 0 ? [225, 265, 305, 345, 385].map((holes) => panel(holes, 13, 2.4)) : [245, 285, 325, 365].map((station) => panel(station, 11, 2.6)), shell = gunProfile(rectPoints(start + 21, -midY / 2, end, midY / 2), wall, { x: width - wall / 2, keepHoles: true, holes: isTop });
      shell.rotateZ(y), shell.translate(0, bore, 0), builder.metal(markAlternate(shell));
    }
    builder.metal(markAlternate(makeLoftedBody([{ u: start, pts: shellPoints }, { u: start + 21, pts: shellPoints }], { capA: true, capB: true }))), builder.metal(markAlternate(gunProfile([[start + 0.6, bore - 27.5], [start + 18, bore - 27.5], [start + 21, bore - 19.4], [start + 0.6, bore - 19.4]], 17))), addTopRail(builder, start + 0.6, end - 1, bore + 19.3, { alt: true });
    return;
  }
  let longSlot = (station) => rectPoints(station - 16, -3.5, station + 16, 3.5, 1.3), dotRow = (count, first, pitch, length, width, radius) => Array.from({ length: count }, (_, i) => rectPoints(first + i * pitch - length / 2, -width / 2, first + i * pitch + length / 2, width / 2, radius ?? width * 0.49)), holesStart = start + 21.2, holesEnd = end - 3.5;
  for (let side = 0; side < 8; side++) {
    let here = octagon[side], next = octagon[(side + 1) % 8], midX = (here[0] + next[0]) / 2, midY = (here[1] + next[1]) / 2, width = Math.hypot(next[0] - here[0], next[1] - here[1]) + 0.9, radius = Math.hypot(midX, midY), angle = Math.atan2(midY, midX), isTop = Math.abs(midX) < 1 && midY > 0, isFlat = Math.abs(midY) < 1 || Math.abs(midX) < 1, isUpperCorner = !isFlat && midY > 0, holes = isTop ? null : isFlat ? [205, 245, 285, 325, 365, 405].map(longSlot) : isUpperCorner ? dotRow(5, 225, 40, 26, 4.8, 1.6) : dotRow(4, 245, 40, 22, 5.2, 1.6), shell = gunProfile(rectPoints(holesStart, -width / 2, holesEnd, width / 2), wall, { x: radius - wall / 2, b: 0.55, cs: 1, holes: holes });
    bakeShade(shell, (depth) => depth < radius - wall + 0.4 ? 0.3 : 1), shell.rotateZ(angle), shell.translate(0, bore, 0), builder.metal(markAlternate(shell));
  }
  let innerPoints = octagon.map((point) => [point[0] * 0.84, point[1] * 0.84 + bore]);
  builder.metal(markAlternate(gunSection(shellPoints, 21, { u: start + 0.4, b: 0.6, holes: [innerPoints] }))), builder.metal(markAlternate(gunSection(shellPoints, 3.2, { u: end - 3.4, b: 0.7, holes: [polygonPoints(12, 15.2, 0, 0, bore)] }))), builder.metal(markAlternate(gunProfile([[start + 0.6, bore - 27.5, 1.5], [start + 18, bore - 27.5, 3], [start + 21, bore - 19.4], [start + 0.6, bore - 19.4]], 17, { b: 0.8 }))), builder.hard("black", gunProfile(rectPoints(start + 0.5, bore - 27.7, start + 19, bore - 19.6), 0.7, { b: 0 }));
  for (let at of [start + 5.5, start + 14]) builder.hard("oxide", aimedPin(3, 1.2, "x+", [8.5, bore - 23.6, at], { seg: 12, c: 0.4 }), aimedPin(3.3, 1, "x-", [-8.5, bore - 23.6, at], { seg: 6, c: 0.3 })), builder.hard("black", mountGeometry(makeFacingDisc(1.5, 6, 0.03), [9.7, bore - 23.6, at], "R"));
  for (let side of [-1, 1]) builder.metal(markAlternate(gunProfile([[150, 50, 1], [start + 1, 50], [start + 1, 59], [152, 59, 1.5]], 2, { x: side * 18.2, b: 0.6 }))), addSocket(builder, [side * 14.28, bore + 14.28, start + 11], [[side * 0.7071, 0.7071, 0], [0, 0, -1]]);
  builder.hard("oxide", aimedPin(4.5, 7.4, [-0.7071, 0.7071, 0], [-14.28, bore + 14.28, start + 11], { seg: 10, c: 0.5 }), makePin(4.9, SLING_LOOP.u - 3.1, SLING_LOOP.u + 3.1, { x: SLING_LOOP.x, y: SLING_LOOP.y, seg: 10, c: 0.8 })), builder.hard("bright", aimedPin(1.7, 0.5, [-0.7071, 0.7071, 0], [SLING_LOOP.x - 3.5, SLING_LOOP.y + 3.5, SLING_LOOP.u], { seg: 8, c: 0.15 })), builder.mark(mountGeometry(makeRifleLabel("hg", 19), [-19.55, bore + 4.5, start + 11], "L"), mountGeometry(makeRifleLabel("torque", 12), [19.55, bore - 6.5, start + 11], "R")), addTopRail(builder, start + 0.6, end - 1, bore + 19.3, { bevA: 0.3, alt: true }), addRailNumbers(builder, start + 0.6, end - 1, 20);
}
var SLING_LOOP = { x: -14.28 - 7.1, y: RIFLE_DIMS.B + 14.28 + 7.1, u: RIFLE_DIMS.HG0 + 11, drop: 23, half: 12.5 };
function buildSlingLoop(builder) {
  let { x: loopX, y: loopY, u: loopU, drop: drop, half: half } = SLING_LOOP, radius = 4.2, points = [];
  for (let [cornerU, cornerY, startDeg] of [[half - radius, -radius, 90], [half - radius, -drop + radius, 0], [-half + radius, -drop + radius, -90], [-half + radius, -radius, -180]]) for (let step = 0; step <= 3; step++) {
    let angle = (startDeg - step * 30) * DEG_TO_RAD;
    points.push(new THREE.Vector3(loopX, loopY + cornerY + Math.sin(angle) * radius, -(loopU + cornerU + Math.cos(angle) * radius)));
  }
  builder.hard("steel", normalizeGeometry(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, true, "centripetal", 0.5), isFarDetail() ? 12 : 32, 1.35, 5, true)));
}
function addSocket(builder, position, facing) {
  builder.hard("steel", mountGeometry(revolveToolProfile([[0, 6], [1, 6], [1.3, 5.7, 1], [1.3, 4.4], [0.2, 4.4]], { seg: 14 }).rotateX(Math.PI), position, facing)), builder.hard("black", mountGeometry(makeFacingDisc(4.4, 12, 0.2), position, facing));
}
function buildBufferTube(builder) {
  let bore = RIFLE_DIMS.B;
  if (builder.hard("alu", revolveToolProfile([[-232, 0], [-232, 13.6], [-231, 14.8, 1], [-56, 14.8]], { y: bore, seg: 20 })), builder.hard("steel", revolveToolProfile([[-60, 14.8], [-60, 18.4, 0, 1.6], [-59.4, 19.6, 1, 1.6], [-54.6, 19.6, 0, 1.6], [-54, 19.6], [-51.8, 19.6], [-51.4, 18.6, 1], [-51.4, 14.8]], { y: bore, flute: { n: 6, trap: true } })), builder.hard("steel", gunSection([[-17.5, bore - 27, 5], [17.5, bore - 27, 5], [19.5, bore, 3], [17.5, bore + 20.5, 6], [-17.5, bore + 20.5, 6], [-19.5, bore, 3]], 3, { u: -51.2, b: 0.7 })), !isFarDetail()) {
    for (let angle of [38, 142]) builder.hard("black", mountGeometry(makeFacingDisc(0.9, 6, 0.03), [Math.cos(angle * DEG_TO_RAD) * 16.5, bore + Math.sin(angle * DEG_TO_RAD) * 16.5, -51.2], "B"));
    for (let i = 0; i < 6; i++) builder.hard("black", mountGeometry(makeFacingDisc(2.1, 8, 0.02), [0, bore - 14.8, -92 - i * 19], "D"));
  }
}
var STOCK_OUTLINES = { std: [[-96, 67], [-268, 67], [-283, 58], [-284, -60], [-262, -63], [-196, -18], [-128, 26], [-96, 26]], light: [[-150, 67], [-262, 67], [-272, 60], [-272, -44], [-256, -46], [-166, 26], [-150, 26]], heavy: [[-92, 82], [-266, 82], [-296, 64], [-297, -72], [-262, -74], [-150, -22], [-110, 24], [-92, 24]] };
function buildButtPad(builder, outline, width, ridges) {
  if (builder.hard("rubber", gunProfile(outline, width, { b: 3.2, bs: 1, soft: true })), isFarDetail() || !ridges) return;
  let heights = outline.map((point) => point[1]), low = Math.min(...heights) + 9, high = Math.max(...heights) - 9, back = Math.min(...outline.map((point) => point[0]));
  for (let i = 0; i < ridges; i++) {
    let at = low + (high - low) * i / (ridges - 1);
    builder.hard("rubber", gunProfile(rectPoints(back - 0.7, at - 2.2, back + 0.8, at + 2.2), width - 9, { b: 0.45 }));
  }
}
function buildStock(builder, kind) {
  let bore = RIFLE_DIMS.B;
  if (kind === "light") {
    if (builder.metal(makeExtrudedBody(polygonPoints(8, 19.2 / Math.cos(Math.PI / 8), Math.PI / 8, 0, bore), -236, -150, { c: 0.8, b: 0.8 })), builder.metal(gunProfile([[-236, 66, 2], [-262, 66, 3], [-264, -44, 4], [-252, -46, 3], [-250, 30, 6], [-236, 30, 2]], 22, { b: 1.4, bs: 2, soft: 0.6 })), builder.metal(gunProfile(strokePoints([[-166, 31], [-206, 0], [-254, -37]], 7.5), 11, { b: 1, soft: 0.6 })), buildButtPad(builder, [[-263, 65, 2], [-271, 60, 4], [-272, -42, 4], [-264, -46, 2]], 24, 5), isFarDetail()) return;
    for (let at of [-162, -224]) builder.hard("oxide", aimedPin(2.6, 1.2, "x+", [19.2, bore - 7, at], { seg: 10, c: 0.4 }), aimedPin(2.9, 1, "x-", [-19.2, bore - 7, at], { seg: 6, c: 0.3 }));
    for (let i = 0; i < 3; i++) builder.hard("shadow", mountGeometry(makeFacingQuad(16, 5, 0.04), [-19.22, bore + 5, -176 - i * 21], "L"), mountGeometry(makeFacingQuad(16, 5, 0.04), [19.22, bore + 5, -176 - i * 21], "R"));
    addSocket(builder, [-11.05, 20, -243], "L"), addSocket(builder, [11.05, 20, -243], "R");
    return;
  }
  let isHeavy = kind === "heavy", tubeTop = isHeavy ? 68.5 : 67, front = isHeavy ? -92 : -96, rear = isHeavy ? -266 : -254;
  if (builder.poly(markAlternate(gunSection([[-17.5, 25, 3], [17.5, 25, 3], [20.8, 46, 6], [14.5, tubeTop, 8], [-14.5, tubeTop, 8], [-20.8, 46, 6]], front - rear + 2, { u: rear - 2, b: 1.6, bs: 2, cs: 3, soft: true }))), isHeavy) {
    builder.poly(markAlternate(gunProfile([[-108, 30, 3], [-266, 30, 3], [-266, -70, 6], [-248, -74, 5], [-160, -24, 12]], 30, { b: 3.2, bs: 2, soft: true, keepHoles: true, holes: [[[-196, 12, 4], [-250, 12, 4], [-250, -40, 5], [-232, -40, 5]]] }))), builder.poly(markAlternate(gunProfile([[-262, 70, 4], [-282, 70, 4], [-284, -72, 5], [-262, -74, 4]], 42, { b: 3, bs: 2, soft: true }))), buildButtPad(builder, [[-282, 68, 3], [-295.5, 62, 6], [-297, -66, 7], [-284, -72, 3]], 39, 6), builder.poly(markAlternate(gunSection([[-16.5, 71, 2], [16.5, 71, 2], [17.5, 76, 4], [11, 81, 5], [-11, 81, 5], [-17.5, 76, 4]], 104, { u: -236, b: 1.6, bs: 1, cs: 3, soft: true }))), builder.hard("rubber", gunSection([[-10.5, 80.4], [10.5, 80.4], [9.5, 82.6], [-9.5, 82.6]], 92, { u: -230, b: 0.8, soft: true }));
    for (let at of [-214, -154]) builder.hard("steel", aimGeometry(makePin(4.2, 0, 6, { seg: 10 }), "y+", [0, 66.5, at]));
    if (!isFarDetail()) {
      builder.hard("steel", aimGeometry(revolveToolProfile([[0, 3], [0.6, 8.8, 1, 0.9], [5.2, 8.8, 0, 0.9], [5.8, 7.6, 1], [5.8, 0]], { flute: { n: 14 } }), "x+", [20.2, 52, -184])), builder.metal(gunProfile(rectPoints(-246, -76.5, -206, -72.5, 1), 15, { b: 0.6 }));
      for (let i = 0; i < 3; i++) builder.metal(gunProfile(rectPoints(-243 + i * 12.6, -79.6, -237 + i * 12.6, -76.2, 0.4), 15, { b: 0.5 }));
    }
  } else builder.poly(markAlternate(gunProfile([[-126, 30, 3], [-256, 30, 3], [-256, -58, 6], [-242, -61, 5], [-190, -17, 14]], 27, { b: 3.2, bs: 2, soft: true, keepHoles: true, holes: [[[-212, 15, 4], [-246, 15, 4], [-246, -30, 5]]] }))), builder.poly(markAlternate(gunProfile([[-252, 68, 4], [-269, 68, 4], [-271, -61, 5], [-252, -63, 4]], 40, { b: 3, bs: 2, soft: true }))), buildButtPad(builder, [[-269, 66, 3], [-281.5, 61, 5], [-283, -57, 6], [-271, -61, 3]], 37, 6);
  if (!isFarDetail()) {
    builder.poly(markAlternate(gunProfile(strokePoints([[front - 14, 22.5], [front - 40, 15.5, 3.4], [front - 62, 16.5, 2.6]], 4), 15, { b: 1.2, soft: true }))), builder.hard("oxide", aimedPin(2.2, 36.4, "x+", [-18.2, 27.5, front - 14], { seg: 8, c: 0.3 }));
    for (let side of [-1, 1]) {
      for (let i = 0; i < 5; i++) builder.poly(markAlternate(gunProfile(rectPoints(front - 22 - i * 9, 37, front - 18 - i * 9, 51), 1, { x: side * 20.2, b: 0.45, soft: true })));
      addSocket(builder, [side * 20.7, 44, rear + 14], side > 0 ? "R" : "L");
    }
    builder.mark(mountGeometry(makeRifleLabel("roundel", 9), [-20.82, 45, front - 92], "L"), mountGeometry(makeRifleLabel("stockn", 30), [0, tubeTop + 0.03, front - 50], "T", 90));
  }
}
function placeCartridge(builder, centerX, centerY, start, shade, segments = 12) {
  let shaded = (geometry) => shade ? bakeShade(geometry, shade) : geometry;
  builder.hard("brass", shaded(revolveToolProfile([[start, 0], [start, 4.2], [start + 0.45, 4.75, 1], [start + 1.2, 4.75], [start + 1.5, 4.1], [start + 2.6, 4.1], [start + 3.1, 4.75], [start + 36.5, 4.5], [start + 39.8, 3.22], [start + 44.5, 3.2], [start + 44.7, 3, 1]], { x: centerX, y: centerY, seg: segments, crease: 50 }))), builder.hard("copper", shaded(revolveToolProfile([[start + 44.6, 2.84], [start + 46.2, 2.84], [start + 46.5, 2.7], [start + 46.9, 2.84], [start + 49, 2.72], [start + 52, 2.2], [start + 55, 1.35], [start + 56.9, 0.62], [start + 57.2, 0.5, 1], [start + 57.2, 0]], { x: centerX, y: centerY, seg: segments, crease: 60 }))), isFarDetail() || builder.hard("bright", mountGeometry(makeFacingDisc(2.1, 10, 0.03), [centerX, centerY, start], "B"), mountGeometry(makeFacingDisc(0.55, 6, 0.06), [centerX, centerY, start], "B"));
}
var ROUND_PITCH = 5.2, FIRST_ROUND_GAP = 15, roundAt = (index) => ROUND_PITCH * (index - 1) - (FIRST_ROUND_GAP + 46);
function getRoundLayout(kind) {
  let magazine = MAGAZINES[kind], start = 24, end = magazine.len - 20, first = 1, last = magazine.rounds;
  for (; roundAt(first) < start + 2.6; ) first++;
  for (; roundAt(last) > end - 2.6; ) last--;
  return { s0: start, s1: end, o0: 3, o1: 20, i0: first, i1: last, part: Math.round(magazine.rounds * 0.7) };
}
var placeOnMagazine = (geometry, along, across = 0, shiftX = 0) => {
  let point = along >= 0 ? magPoint(along, across) : [MAG_CENTRE + across, -46 - along];
  return placeTilted(geometry, [shiftX, point[1], point[0]], [along > 0 ? along / MAG_CURVE_R / DEG_TO_RAD : 0, 0, 0]);
}, curvedOutline = (from, to, inner, outer, corner = 0, steps = 8) => {
  let points = [];
  for (let i = 0; i <= steps; i++) points.push([...magPoint(from + (to - from) * i / steps, outer), i === 0 || i === steps ? corner : 0]);
  for (let i = steps; i >= 0; i--) points.push([...magPoint(from + (to - from) * i / steps, inner), i === 0 || i === steps ? corner : 0]);
  return points;
};
function buildMagazine(builder, kind) {
  let magazine = MAGAZINES[kind], width = RIFLE_MAG_WIDTH, tiltAt = (along) => along / MAG_CURVE_R / DEG_TO_RAD, layout = getRoundLayout(kind);
  builder.poly(gunProfile(magazineOutline(kind), width, { b: 2, bs: 2, soft: true, holes: isFarDetail() ? null : [curvedOutline(layout.s0, layout.s1, layout.o0, layout.o1, 3.2, Math.max(6, Math.round((layout.s1 - layout.s0) / 9)))] }));
  let plate = floorplateOutline(kind);
  if (kind === "fast") {
    if (builder.hard("bronze", gunProfile(plate.map((point, index) => [point[0], point[1], [1.2, 3.5, 3.5, 1.2][index]]), 29, { b: 1.4, bs: 2, soft: 0.6 })), !isFarDetail()) {
      let centre = magPoint(magazine.len + 8, 0), tilt = tiltAt(magazine.len + 8);
      for (let row = -1; row <= 1; row++) builder.hard("shadow", placeTilted(mountGeometry(makeFacingQuad(11, 4.2, 0.05), [14.52, 0, row * 16], "R"), [0, centre[1], centre[0]], [tilt, 0, 0]));
      builder.mark(placeTilted(mountGeometry(makeRifleLabel("speed", 34), [-14.52, 0, 0], "L"), [0, centre[1], centre[0]], [tilt, 0, 0]));
    }
  } else builder.poly(gunProfile(plate.map((point, index) => [point[0], point[1], [1, 2.2, 2.2, 1][index]]), 26.4, { b: 1.3, bs: 2, soft: true }));
  if (isFarDetail()) {
    builder.hard("brass", gunProfile(rectPoints(96, 9, 148, 15), 12));
    return;
  }
  let coreWidth = kind === "fast" ? 29 : 26.4, bottom = magazine.len + magazine.pad, basis = [[0, -Math.cos(bottom / MAG_CURVE_R), -Math.sin(bottom / MAG_CURVE_R)], [1, 0, 0]];
  builder.hard("shadow", gunProfile(strokePoints([magPoint(magazine.len - 1.7, -MAG_HALF - 1.95), magPoint(magazine.len - 1.7, MAG_HALF + 2.35)], 0.55), coreWidth + 0.16, { b: 0 }));
  {
    let centre = magPoint(bottom, 1.5), lower = magPoint(bottom, 18), upper = magPoint(bottom, -16);
    builder.hard("shadow", mountGeometry(makePlate(boxPoints(12.4, 17.6, 2.4), 0.12, { b: 0 }), [0, centre[1], centre[0]], basis)), builder.hard(kind === "fast" ? "alu" : "poly", mountGeometry(makePlate(boxPoints(10, 15.2, 1.8), 0.7, { b: 0.35 }), [0, centre[1], centre[0]], basis));
    for (let i = -1; i <= 1; i++) {
      let point = magPoint(bottom, 1.5 + i * 2.6);
      builder.hard("shadow", mountGeometry(makePlate(boxPoints(0.9, 10.6, 0), 0.74, { b: 0 }), [0, point[1], point[0]], basis));
    }
    builder.hard("black", mountGeometry(makeFacingDisc(1.5, 8, 0.05), [0, lower[1], lower[0]], basis)), builder.hard("shadow", mountGeometry(makePlate(boxPoints(4, 8, 0.8), 0.1, { b: 0 }), [0, upper[1], upper[0]], basis));
  }
  if (kind !== "fast") for (let offset of [-13, 0, 13]) builder.poly(placeOnMagazine(gunProfile(rectPoints(-3.6, -1.9, 3.6, 1.9, 0.9), coreWidth + 1.1, { b: 0.5, cs: 1, soft: true }), magazine.len + magazine.pad * 0.5 + 0.4, offset));
  for (let at = layout.s0 - 1; at <= magazine.len - 10.5; at += 6.4) builder.poly(placeOnMagazine(gunProfile(rectPoints(-3.6, -1.55, 3.6, 1.55, 1.3), width + 1.5, { b: 0.62, cs: 1, soft: true }), at, 25.6)), builder.poly(placeOnMagazine(gunProfile(rectPoints(-12.6, -1.55, 12.6, 1.55, 1.3), width + 1.5, { b: 0.62, cs: 1, soft: true }), at, -11.6));
  let ribs = magazineRibs(kind);
  builder.poly(gunProfile(ribs.front, ribs.fw, { b: 0.8, soft: true }), gunProfile(ribs.rear, ribs.rw, { b: 0.7, soft: true }));
  for (let at = 9; at <= magazine.len - 6; at += 4.3) builder.poly(placeOnMagazine(gunProfile(rectPoints(-1, -1, 1, 1, 0.4), 8.4, { b: 0.45, cs: 1 }), at, MAG_HALF + 1.5));
  {
    let centre = magPoint(12.5, 1);
    builder.mark(placeTilted(mountGeometry(makeRifleLabel(kind === "ext" ? "mag45" : "mag30", 26), [-(width / 2 + 0.03), 0, 0], "L"), [0, centre[1], centre[0]], [tiltAt(12.5), 0, 0]));
  }
  for (let side of [-1, 1]) {
    let face = side > 0 ? "R" : "L";
    for (let line = 0; line < 2; line++) for (let hole = 0; hole < 10; hole++) builder.hard("shadow", placeOnMagazine(mountGeometry(makeFacingDisc(0.8, 6, 0.05), [0, 0, 0], face), magazine.len - 4.2 - line * 2.9, -21 + hole * 4.6 + line * 2.3 - 1, side * width / 2));
    let count = Math.max(3, Math.round((layout.s1 - layout.s0) / 24)), pitch = (layout.s1 - layout.s0) / count;
    for (let i = 0; i < count; i++) {
      let centre = layout.s0 + pitch * (i + 0.5);
      builder.mark(placeOnMagazine(mountGeometry(makeRifleLabel("pane", layout.o1 - layout.o0 + 6, pitch + 1.2), [0, 0, 0], face), centre, (layout.o0 + layout.o1) / 2, side * (width / 2 - 1.55)));
    }
    builder.hard("shadow", mountGeometry(makePlate(side < 0 ? boxPoints(10.5, 5.4, 0.6) : boxPoints(6, 3.2, 0.6), 0.12, { b: 0 }), [side * width / 2, 6, side < 0 ? 97.2 : 99], face));
  }
  builder.hard("black", gunProfile(curvedOutline(layout.s0 - 4, layout.s1 + 4, layout.o0 - 4, layout.o1 + 4, 0, 6), 5.6, { b: 0 })), builder.hard("black", gunProfile(rectPoints(92.5, 11.6, 150.5, 12.1), 18, { b: 0 }));
  for (let side of [-1, 1]) builder.poly(gunSection([[side * 11.2, 10.5], [side * 11.2, 16.2, 1.5], [side * 7.2, 18, 0.6], [side * 6.6, 16.8], [side * 9.6, 15.2, 1], [side * 9.6, 10.5]], 47, { u: 91.5, b: 0.4 }));
  builder.poly(gunProfile(rectPoints(90, 10.5, 93.5, 17.2, 0.8), 20, { b: 0.6 })), builder.hard("orange", gunProfile([[94.5, 9.5], [150, 9.5], [150, 12.2, 1], [118, 13.6, 2], [94.5, 12.8, 1]], 13, { b: 0.8 })), builder.hard("orange", revolveToolProfile([[96, 3.6], [130, 3.4], [139, 2.4, 1], [146, 0.8]], { x: -2.6, y: 10.2, seg: 10, arc: [20, 160], crease: 40 }));
}
function buildTopRounds(builder) {
  if (isFarDetail()) return;
  let shade = (_, depth) => depth < 11.5 ? 0.35 : 1;
  placeCartridge(builder, 3, 15, 94.5, shade), placeCartridge(builder, -3, 9.8, 94.5, shade);
}
function buildMagazineFill(builder, kind, level) {
  if (isFarDetail()) return;
  let magazine = MAGAZINES[kind], layout = getRoundLayout(kind), lastRound = level === "full" ? layout.i1 : level === "part" ? Math.min(layout.i1, layout.part) : 0, shadeRound = (acrossX) => {
    let ratio = Math.min(1, Math.max(0, (Math.abs(acrossX) - 1.5) / 7.6));
    return 0.26 + 0.62 * ratio * ratio;
  };
  for (let i = layout.i0; i <= lastRound; i++) {
    let side = i & 1 ? 1 : -1;
    builder.hard("brass", placeOnMagazine(bakeShade(revolveToolProfile([[-1.5, 4.71], [9.75, 4.5], [13.05, 3.22, 1], [17.75, 3.2], [17.95, 3.02, 1]], { seg: 10, crease: 40 }), shadeRound), roundAt(i), 0, side * 4.4)), builder.hard("copper", placeOnMagazine(bakeShade(revolveToolProfile([[17.85, 2.84], [19.5, 2.84], [19.8, 2.7], [20.2, 2.84], [22.6, 2.66]], { seg: 10, crease: 60 }), shadeRound), roundAt(i), 0, side * 4.4));
  }
  if (level === "full") return;
  let followerAt = level === "part" ? roundAt(lastRound + 1) + 1.6 : layout.s0 - 7;
  if (level === "part") {
    builder.hard("orange", placeOnMagazine(gunProfile([[-14, -3.4, 0.8], [11, -3.4, 0.8], [11, 3, 1.2], [-14, 3, 1.2]], 18.6, { b: 0.7 }), followerAt + 0.4, 0));
    for (let side of [-1, 1]) for (let offset of [-9.5, 5.5]) builder.hard("orange", placeOnMagazine(gunProfile(rectPoints(-2.2, -9, 2.2, -3, 0.8), 1.6, { x: side * 8.5, b: 0.4 }), followerAt + 0.4, offset));
  }
  for (let side of [-1, 1]) {
    let points = [], count = 0;
    for (let at = followerAt + 6; at <= magazine.len - 5; at += 5.6, count++) points.push(magPoint(at, (count & 1) === (side > 0 ? 0 : 1) ? -13.5 : 9.5));
    points.length > 1 && builder.hard("bright", gunProfile(strokePoints(points, 4.6), 1.15, { x: side * 7.9, b: 0.3, cs: 1 }));
  }
}
var SIGHT_DIMS = { rearU: slotCenter(15), frontU: slotCenter(-25), hingeY: 6.2, apR: 3, arm: RIFLE_DIMS.SIGHT - 6.2 };
function addSightBase(builder, at, facing) {
  let railTop = RIFLE_DIMS.RT, baseU = at - 17, knobU = at + 13 * facing;
  if (builder.hard("alu", gunSection([[-10.5, railTop], [-10.5, railTop - 5.2], [-12.4, railTop - 5.2], [-14.2, railTop - 2.8], [-14.2, railTop + 3.2], [-11.8, railTop + 4.6], [11.8, railTop + 4.6], [14.2, railTop + 3.2], [14.2, railTop - 2.8], [12.4, railTop - 5.2], [10.5, railTop - 5.2], [10.5, railTop]], 34, { u: baseU, b: 0.5 })), !isFarDetail()) {
    builder.hard("oxide", aimedPin(2.7, 1.6, "x+", [14.2, railTop - 0.6, at - 9 * facing], { seg: 12, c: 0.4 }), aimedPin(3, 1.2, "x-", [-14.2, railTop - 0.6, at - 9 * facing], { seg: 6, c: 0.3 })), builder.hard("black", mountGeometry(makeFacingDisc(1.4, 6, 0.03), [15.82, railTop - 0.6, at - 9 * facing], "R"));
    for (let side of [-1, 1]) builder.hard("alu", gunProfile([[knobU - 3.2, railTop + 4.4], [knobU + 3.2, railTop + 4.4], [knobU + 3.2, railTop + 7.6], [knobU + 1.6, railTop + 9.2], [knobU - 1.6, railTop + 9.2], [knobU - 3.2, railTop + 7.6]], 3, { x: side * 9.7, b: 0.5 }));
    builder.hard("oxide", aimedPin(1.5, 23, "x+", [-11.5, railTop + SIGHT_DIMS.hingeY, knobU], { seg: 8, c: 0.3 }));
  }
}
function addSightArm(builder, parts, at, facing, keepUpright) {
  let pivotU = at + 13 * facing, foldAngle = (facing > 0 ? 1 : -1) * 88 * DEG_TO_RAD;
  for (let [look, geometry] of parts) keepUpright || geometry.rotateX(foldAngle), geometry.translate(0, RIFLE_DIMS.RT + SIGHT_DIMS.hingeY, -pivotU), builder.hard(look, geometry);
}
function buildRearSight(builder, armUp, part = "all") {
  let at = SIGHT_DIMS.rearU, armHeight = SIGHT_DIMS.arm, parts = [];
  part !== "arm" && addSightBase(builder, at, -1), part !== "base" && (parts.push(["alu", gunSection([[-8.6, -1.4], [-7.4, -2.6], [7.4, -2.6], [8.6, -1.4], [8.6, armHeight - 9], [6.6, armHeight + 3.6], [4.2, armHeight + 6.4], [-4.2, armHeight + 6.4], [-6.6, armHeight + 3.6], [-8.6, armHeight - 9]], 4.4, { u: -2.2, b: 0.6, keepHoles: true, holes: isFarDetail() ? [polygonPoints(8, 3.6, 0, 0, armHeight)] : [polygonPoints(20, 5, 0, 0, armHeight), [[-4.2, 3.6, 1.2], [4.2, 3.6, 1.2], [4.2, armHeight - 13, 1.2], [-4.2, armHeight - 13, 1.2]]] })]), isFarDetail() || (parts.push(["oxide", revolveToolProfile([[-2.6, SIGHT_DIMS.apR + 0.25], [-2.6, 4.8], [-2.2, 5.2, 1], [2.2, 5.2], [2.6, 4.8, 1], [2.6, 3.9], [-1.9, SIGHT_DIMS.apR, 1], [-2.6, SIGHT_DIMS.apR + 0.25]], { y: armHeight, seg: 24 })]), parts.push(["steel", aimGeometry(revolveToolProfile([[0, 2.2], [0.5, 4.4, 1, 0.5], [3.6, 4.4, 0, 0.5], [4.2, 3.6, 1], [4.2, 0]], { flute: { n: 9 } }), "x+", [8.6, armHeight - 2.5, 0])]), parts.push(["white", mountGeometry(makeFacingQuad(0.5, 2.2, 0.03), [0, armHeight + 5.2, 2.2], "B")])), addSightArm(builder, parts, at, -1, armUp));
}
function buildFrontSight(builder, armUp, part = "all") {
  let at = SIGHT_DIMS.frontU, armHeight = SIGHT_DIMS.arm, parts = [];
  if (part !== "arm" && addSightBase(builder, at, 1), part !== "base") {
    parts.push(["alu", gunSection([[-8.2, -1.4], [-7, -2.6], [7, -2.6], [8.2, -1.4], [8.2, armHeight - 12], [6.4, armHeight - 8.4], [-6.4, armHeight - 8.4], [-8.2, armHeight - 12]], 5, { u: -2.5, b: 0.6, keepHoles: true, holes: isFarDetail() ? null : [[[-4, 3.4, 1.2], [4, 3.4, 1.2], [4, armHeight - 15, 1.2], [-4, armHeight - 15, 1.2]]] })]);
    for (let side of [-1, 1]) parts.push(["alu", gunProfile([[-2.3, armHeight - 9], [2.3, armHeight - 9], [1.3, armHeight + 4.6], [-1.3, armHeight + 4.6]], 2.2, { x: side * 5.6, b: 0.5 })]);
    parts.push(["oxide", aimGeometry(makePin(1.15, 0, 8.6, { seg: 8, c: 0.2 }), "y+", [0, armHeight - 8.6, 0])]), isFarDetail() || parts.push(["oxide", aimGeometry(revolveToolProfile([[0, 3.3, 0, 0.4], [1.1, 3.3, 0, 0.4], [1.1, 1.2]], { flute: { n: 8 } }), "y+", [0, armHeight - 8.5, 0])]), addSightArm(builder, parts, at, 1, armUp);
  }
}
var DIMS = RIFLE_DIMS, mmToM = (point) => point / 1e3, mmPoints = (points) => points.map((point) => [point[0] / 1e3, point[1] / 1e3]), DEFAULT_BUILD = { camo: "factory", optic: "reflex", muzzle: "none", underbarrel: "none", magazine: "std", stock: "std" }, OPTIC_EYE_MM = { reflex: 8, holo: 7, prism: 6 }, OPTIC_ADS_DIST = { reflex: 0.062, holo: 0.076, prism: 0.05, irons: 0.052 }, UNDER_MOUNT_U = { vgrip: 292, angled: 286, laser: 385 }, normalizeBuild = (build) => {
  let config = { ...DEFAULT_BUILD, ...build || {} };
  return MAGAZINES[config.magazine] || (config.magazine = "std"), STOCK_OUTLINES[config.stock] || (config.stock = "std"), OPTIC_EYE_MM[config.optic] || (config.optic = config.optic === "irons" ? "irons" : "reflex"), UNDER_MOUNT_U[config.underbarrel] || (config.underbarrel = "none"), ["suppressor", "comp", "brake"].includes(config.muzzle) || (config.muzzle = "none"), config;
}, partCache = /* @__PURE__ */ new Map();
function getPartGeometry(key, build, lowDetail = false, pivot = null) {
  let cacheKey = (lowDetail ? "L:" : "H:") + key, result = partCache.get(cacheKey);
  if (!result) {
    setFarDetail(lowDetail);
    try {
      let builder = createRifleParts();
      build(builder), result = builder.finish();
    } finally {
      setFarDetail(false);
    }
    if (pivot) for (let look of ["metal", "poly", "furn", "hard", "mark"]) result[look] && result[look].translate(-pivot.x, -pivot.y, -pivot.z);
    for (let look of ["metal", "poly", "furn", "hard", "mark"]) result[look] && (result[look].computeBoundingBox(), result[look].computeBoundingSphere());
    partCache.set(cacheKey, result);
  }
  return result;
}
var bodyCache = /* @__PURE__ */ new Map();
function getBodyGeometry(config, ironsUp) {
  let noMuzzle = config.muzzle === "none", key = `${noMuzzle ? 1 : 0}|${config.stock}|${ironsUp ? 1 : 0}`, result = bodyCache.get(key);
  if (!result) {
    result = mergeRifleParts([getPartGeometry("upper", buildUpperReceiver), getPartGeometry("lower", buildLowerReceiver), getPartGeometry("grip", buildPistolGrip), getPartGeometry("barrel" + (noMuzzle ? ":fh" : ""), (builder) => buildBarrel(builder, noMuzzle)), getPartGeometry("handguard", buildHandguard), getPartGeometry("tube", buildBufferTube), getPartGeometry("stock:" + config.stock, (builder) => buildStock(builder, config.stock)), getPartGeometry("buisRB", (builder) => buildRearSight(builder, false, "base")), getPartGeometry("buisFB", (builder) => buildFrontSight(builder, false, "base"))]);
    for (let look of ["metal", "poly", "furn", "hard", "mark"]) result[look] && (result[look].computeBoundingBox(), result[look].computeBoundingSphere());
    bodyCache.set(key, result);
  }
  return result;
}
var useStudioLook = false;
function addPartMeshes(group, geometry, camo, shadows = false) {
  let materials = useStudioLook ? getRifleMaterials().studio : getRifleMaterials(), meshes = [], addMesh = (part, material, name) => {
    if (!part) return;
    let mesh = new THREE.Mesh(part, material);
    return mesh.name = name, mesh.castShadow = mesh.receiveShadow = shadows, group.add(mesh), meshes.push(mesh), mesh;
  };
  addMesh(geometry.metal, getCamoMaterial(camo, "metal") || materials.metal, "metal"), addMesh(geometry.poly, getCamoMaterial(camo, "polymer") || materials.poly, "poly"), addMesh(geometry.furn, getCamoMaterial(camo, "furniture") || materials.furn, "furn"), addMesh(geometry.hard, materials.hard, "hardware");
  let marks = addMesh(geometry.mark, materials.mark, "marks");
  return marks && (marks.renderOrder = 1, marks.castShadow = false), meshes;
}
var countTriangles = (object) => {
  let total = 0;
  return object.traverse((node) => {
    node.isMesh && !node.isSkinnedMesh && (total += (node.geometry.index ? node.geometry.index.count : node.geometry.attributes.position.count) / 3);
  }), Math.round(total);
}, PIVOTS = { bolt: gunVec(0, mmToM(DIMS.B), 0.094), chargingHandle: gunVec(0, 0.062, -0.045), selector: gunVec(0, mmToM(LOWER_DIMS.selector[1]), mmToM(LOWER_DIMS.selector[0])), boltCatch: gunVec(-0.0172, mmToM(LOWER_DIMS.catchPivot[1]), mmToM(LOWER_DIMS.catchPivot[0])), magRelease: gunVec(mmToM(LOWER_DIMS.housingHW), mmToM(LOWER_DIMS.magRel[1]), mmToM(LOWER_DIMS.magRel[0])), trigger: gunVec(0, mmToM(LOWER_DIMS.trigPivot[1]), mmToM(LOWER_DIMS.trigPivot[0])), mag: gunVec(0, -0.04, 0.122), chLatch: gunVec(mmToM(CHARGE_HANDLE.hinge[0]), mmToM(CHARGE_HANDLE.hinge[1]), mmToM(CHARGE_HANDLE.hinge[2])), dustCover: gunVec(mmToM(COVER_ROD.x), mmToM(COVER_ROD.y), mmToM(COVER_ROD.u)), slingLoop: gunVec(mmToM(SLING_LOOP.x), mmToM(SLING_LOOP.y), mmToM(SLING_LOOP.u)), buisRearArm: gunVec(0, mmToM(DIMS.RT + SIGHT_DIMS.hingeY), mmToM(SIGHT_DIMS.rearU - 13)), buisFrontArm: gunVec(0, mmToM(DIMS.RT + SIGHT_DIMS.hingeY), mmToM(SIGHT_DIMS.frontU + 13)) };
function getMountPoints(config) {
  let points = { ironsUp: config.optic === "irons" };
  return points.muzzleP = gunVec(0, mmToM(DIMS.B), mmToM(DIMS.CROWN)), points.underP = config.underbarrel !== "none" ? gunVec(0, mmToM(DIMS.B - DIMS.HGW), mmToM(UNDER_MOUNT_U[config.underbarrel])) : gunVec(0, mmToM(DIMS.B - DIMS.HGW), 0.3), points.opticP = gunVec(0, mmToM(DIMS.RT), mmToM(slotCenter(OPTIC_EYE_MM[config.optic] || 8))), points.adsDist = OPTIC_ADS_DIST[config.optic] || 0.07, points;
}
function buildRifle(options = {}) {
  if (options.detail === "world") return JJ(options);
  let config = normalizeBuild(options.build), mounts = getMountPoints(config), root = new THREE.Group(), parts = {};
  root.name = "gun_ar", useStudioLook = options.portal === false;
  let started = performance.now();
  addPartMeshes(root, getBodyGeometry(config, mounts.ironsUp), config.camo);
  let addMovingPart = (name, key, build, parent = root, pivot = null) => {
    let position = PIVOTS[name], group = new THREE.Group();
    return group.name = name, group.userData.keep = true, group.position.copy(position), pivot && group.position.sub(pivot), group.userData.rest = group.position.clone(), parent.add(group), parts[name] = group, addPartMeshes(group, getPartGeometry(key, build, false, position), config.camo), group;
  }, bolt = addMovingPart("bolt", "bolt", buildBoltCarrier);
  {
    let group = new THREE.Group();
    group.name = "chamberRound", group.userData.keep = true, group.userData.hidden = true, group.visible = false, group.userData.rest = new THREE.Vector3(), bolt.add(group), parts.chamberRound = group, addPartMeshes(group, getPartGeometry("chamberRound", buildChamberRound, false, PIVOTS.bolt), config.camo);
  }
  let handle = addMovingPart("chargingHandle", "ch", buildChargingHandle);
  addMovingPart("chLatch", "chLatch", buildChargingLatch, handle, PIVOTS.chargingHandle), addMovingPart("selector", "selector", buildSelector), addMovingPart("boltCatch", "boltCatch", buildBoltCatch), addMovingPart("magRelease", "magRelease", buildMagRelease), addMovingPart("trigger", "trigger", buildTrigger), addMovingPart("dustCover", "dustCover", buildDustCover), addMovingPart("slingLoop", "slingLoop", buildSlingLoop), addMovingPart("buisRearArm", "buisRA:" + mounts.ironsUp, (builder) => buildRearSight(builder, mounts.ironsUp, "arm")), addMovingPart("buisFrontArm", "buisFA:" + mounts.ironsUp, (builder) => buildFrontSight(builder, mounts.ironsUp, "arm"));
  let magazine = addMovingPart("mag", "mag:" + config.magazine, (builder) => buildMagazine(builder, config.magazine));
  {
    let group = new THREE.Group();
    group.name = "magRounds", group.userData.keep = true, group.userData.rest = new THREE.Vector3(), magazine.add(group), parts.magRounds = group, addPartMeshes(group, getPartGeometry("magRounds", buildTopRounds, false, PIVOTS.mag), config.camo);
  }
  for (let level of ["full", "part", "empty"]) {
    let name = "magFill" + level[0].toUpperCase() + level.slice(1), group = new THREE.Group();
    group.name = name, group.userData.keep = true, group.userData.rest = new THREE.Vector3(), level !== "full" && (group.userData.hidden = true, group.visible = false), magazine.add(group), parts[name] = group, addPartMeshes(group, getPartGeometry(`magFill:${config.magazine}:${level}`, (builder) => buildMagazineFill(builder, config.magazine, level), false, PIVOTS.mag), config.camo);
  }
  let mountNodes = {}, attachments = {};
  for (let [name, position] of [["optic", mounts.opticP], ["muzzle", mounts.muzzleP], ["underbarrel", mounts.underP]]) {
    let x = new THREE.Object3D();
    x.name = "mount_" + name, x.position.copy(position), x.userData.keep = true, root.add(x), mountNodes[name] = x;
  }
  config.optic !== "irons" && (attachments.optic = buildOptic(config.optic, { portal: options.portal !== false }), mountNodes.optic.add(attachments.optic.group)), config.muzzle !== "none" && (attachments.muzzle = buildMuzzle(config.muzzle, { caliber: "rifle" }), mountNodes.muzzle.add(attachments.muzzle.group)), config.underbarrel !== "none" && (attachments.underbarrel = buildUnderbarrel(config.underbarrel, { mount: "mlok" }), mountNodes.underbarrel.add(attachments.underbarrel.group));
  for (let name in attachments) applyAttachmentCamo(attachments[name], config.camo);
  let eyePoint = attachments.optic ? mounts.opticP.clone().add(attachments.optic.eye) : gunVec(0, mmToM(DIMS.RT + DIMS.SIGHT), mmToM(SIGHT_DIMS.rearU - 13) - OPTIC_ADS_DIST.irons), gun = { id: "ar", root: root, parts: parts, build: config, mounts: mountNodes, attachments: attachments, anchors: { muzzle: attachments.muzzle ? mounts.muzzleP.clone().add(vec3(0, 0, -attachments.muzzle.length)) : gunVec(0, mmToM(DIMS.B), mmToM(DIMS.CROWN + DIMS.FH)), eject: gunVec(0.019, 0.049, 0.096), ejectDir: vec3(0.86, 0.36, 0.36).normalize(), sight: eyePoint.clone().add(vec3(0, 0, -mounts.adsDist)), eye: eyePoint, gripR: new THREE.Object3D(), gripL: new THREE.Object3D() }, hip: { pos: vec3(0.112, -0.152, -0.275), rot: new THREE.Euler(0.03, 0.07, 0) }, adsDist: mounts.adsDist, zoomHint: attachments.optic ? attachments.optic.zoomHint : 1 };
  attachments.underbarrel && attachments.underbarrel.laser && (gun.anchors.laser = mounts.underP.clone().add(attachments.underbarrel.laser)), gun.anchors.gripR.name = "gripR", gun.anchors.gripL.name = "gripL", root.add(gun.anchors.gripR, gun.anchors.gripL);
  {
    let body = attachments.muzzle ? attachments.muzzle.group.children.find((node) => node.name === "body") : null, length = attachments.muzzle ? attachments.muzzle.length : mmToM(DIMS.FH), x = new THREE.Mesh(body ? body.geometry : getPartGeometry("fh", buildFlashHider).hard, makeHeatMaterial(attachments.muzzle ? 0 : -mmToM(DIMS.CROWN), length));
    x.name = "heat", webgpuPort('weapon-heat')?.(x.material), x.visible = false, x.renderOrder = 3, x.userData.keep = true, (attachments.muzzle ? mountNodes.muzzle : root).add(x), gun.heat = x;
  }
  gun.magLen = magazineBase(config.magazine).len / 1e3;
  gun.dims = { BORE: mmToM(DIMS.B), RAIL_TOP: mmToM(DIMS.RT), BOLT_TRAVEL: 0.058, CH_PULL: 0.055, magLen: gun.magLen };
  gun.tris = countTriangles(root);
  return gun;
}
function makeHeatMaterial(start, length) {
  return new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1, fog: false, uniforms: { uHeat: { value: 0 }, uZ: { value: new THREE.Vector2(start, length) } } });
}
var SMG_BORE_Y = 0.036, SMG_TUBE_Y = 0.0585, SMG_TUBE_R = 0.011, SMG_RECV_R = 0.019, SMG_RECV_BOTTOM = 0.016, SMG_RECV_AXIS_Y = 0.0505, SMG_RECV_TOP = SMG_RECV_AXIS_Y + SMG_RECV_R, SMG_SIGHT_Y = 0.0865, SMG_REAR_SIGHT_U = -0.031, SMG_GUARD_REAR = 0.172, SMG_GUARD_FRONT = 0.305, SMG_GUARD_R = 0.0205, SMG_GUARD_WALL = 28e-4, SMG_HANDLE_U = 0.292, SMG_HANDLE_ANGLE = 150, SMG_HANDLE_PULL = 0.08, SMG_HANDLE_LOCK = toRadians(-34), SMG_PORT_REAR = 0.066, SMG_PORT_FRONT = 0.12, SMG_PORT_BOTTOM = 0.03, SMG_PORT_TOP = 0.053, SMG_PORT_X = -8e-3, SMG_BOLT_TRAVEL = 0.046, SMG_MAG_U = 0.1165, SMG_MAG_CURVE = 1.35, SMG_CURVE_TOP = -0.022, SMG_MAG_DEPTH = 0.034, SMG_MAG_WIDTH = 0.0212, SMG_MAG_TOP_Y = 0.012, SMG_WELL_Y = -0.034, SMG_MAG_BOTTOM = { std: -0.158, ext: -0.218, fast: -0.158 }, SMG_RAIL_Y = 0.083, SMG_MUZZLE_U = 0.3525, SMG_UNDER_Y = SMG_BORE_Y - SMG_GUARD_R - 7e-3, SMG_UNDER_U = { vgrip: 0.226, laser: 0.288 }, stripFlags = (points) => points.map((point) => [point[0], point[1]]), smgArcPoints = (points, point, radius, startDeg, endDeg, steps) => Array.from({ length: steps + 1 }, (_, index) => {
  let angle = toRadians(startDeg + (endDeg - startDeg) * index / steps);
  return [points + Math.cos(angle) * radius, point + Math.sin(angle) * radius];
}), smgSection = (steps = 12) => [[-SMG_RECV_R, SMG_RECV_BOTTOM, 3e-3], [SMG_RECV_R, SMG_RECV_BOTTOM, 3e-3], ...smgArcPoints(0, SMG_RECV_AXIS_Y, SMG_RECV_R, 0, 180, steps)], smgPortSection = () => [[-SMG_RECV_R, SMG_RECV_BOTTOM, 3e-3], [SMG_RECV_R, SMG_RECV_BOTTOM, 3e-3], [SMG_RECV_R, SMG_PORT_BOTTOM], [SMG_PORT_X, SMG_PORT_BOTTOM], [SMG_PORT_X, SMG_PORT_TOP], [Math.sqrt(SMG_RECV_R * SMG_RECV_R - (SMG_PORT_TOP - SMG_RECV_AXIS_Y) ** 2), SMG_PORT_TOP], ...smgArcPoints(0, SMG_RECV_AXIS_Y, SMG_RECV_R, 9, 180, 19)], SMG_GRIP_OUTLINE = [[0.04, -0.01], [0.0405, -0.022, 3e-3], [0.033, -0.036, 6e-3], [0.011, -0.104, 8e-3], [-0.04, -0.1, 0.01], [-0.016, -0.034, 0.03], [-5e-3, -4e-3, 8e-3], [-0.018, 4e-3, 3e-3], [-0.016, 9e-3], [0.03, -6e-3]], SMG_HOUSING_OUTLINE = [[-0.058, 0.018, 2e-3], [0.0925, 0.018], [0.0925, -0.012, 2e-3], [0.04, -0.012], [0.034, -7e-3], [-4e-3, -7e-3], [-0.018, 4e-3, 6e-3], [-0.058, 0.013, 4e-3]], SMG_GUARD_PATH = strokeOutline([[0.037, -0.028], [0.046, -0.0425], [0.074, -0.0445], [0.0885, -0.038], [0.0905, -0.01]], 36e-4), SMG_TRIGGER_PATH = strokeOutline([[0.0665, -0.011], [0.0642, -0.018], [0.0628, -0.025], [0.063, -0.031], [0.0652, -0.0365]], 42e-4), SMG_WELL_OUTLINE = [[0.0955, 0.018], [0.1375, 0.018], [0.1392, -0.03, 2e-3], [0.0965, -0.0345, 2e-3]], SMG_WELL_OPEN = [[0.0955, 0.018], [0.1375, 0.018], [0.1392, -0.03, 2e-3], [0.1347, -0.0305], [0.1347, 0.0125], [0.0983, 0.0125], [0.0983, -0.0343], [0.0965, -0.0345, 2e-3]], SMG_WELL_TOP = [[0.0955, 0.018], [0.1375, 0.018], [0.138, -0.013, 3e-3], [0.0958, -0.016, 3e-3]], SMG_PADDLE_OUTLINE = [[0.094, -0.0345], [0.0975, -0.0345], [0.0978, -0.05], [0.0966, -0.06, 2e-3], [0.0936, -0.068, 2e-3], [0.0884, -0.0698, 15e-4], [0.0876, -0.0668, 15e-4], [0.0922, -0.0605, 2e-3], [0.0938, -0.05]], SMG_BUTT_OUTLINE = [[-0.168, 0.066, 6e-3], [-0.181, 0.062, 6e-3], [-0.183, -0.046, 8e-3], [-0.17, -0.052, 6e-3], [-0.1635, -0.02, 0.012], [-0.1635, 0.04, 0.012]], SMG_LIGHT_STOCK = [[-0.0745, 0.062], [-0.186, 0.066, 8e-3], [-0.191, -0.03, 8e-3], [-0.18, -0.036, 4e-3], [-0.0745, 0.026]], SMG_LIGHT_STOCK_HOLE = [[-0.084, 0.055], [-0.179, 0.0585, 5e-3], [-0.183, -0.022, 5e-3], [-0.178, -0.026, 3e-3], [-0.084, 0.034]], smgMagCentreAt = (height) => SMG_MAG_U + SMG_MAG_CURVE * Math.max(0, SMG_CURVE_TOP - height) ** 2;
function backStrapPoints(bottom, top = SMG_MAG_TOP_Y, step = 0.012) {
  let points = top > SMG_CURVE_TOP ? [[SMG_MAG_U, top]] : [];
  for (let i = Math.min(SMG_CURVE_TOP, top); i > bottom + 4e-3; i -= step) points.push([smgMagCentreAt(i), i]);
  return points.push([smgMagCentreAt(bottom), bottom]), points;
}
var getGripBackOutline = (kind) => strokeOutline(backStrapPoints(SMG_MAG_BOTTOM[kind] ?? SMG_MAG_BOTTOM.std), SMG_MAG_DEPTH);
function getGripFrame(kind) {
  let bottom = SMG_MAG_BOTTOM[kind] ?? SMG_MAG_BOTTOM.std, slope = 2 * SMG_MAG_CURVE * (SMG_CURVE_TOP - bottom), length = Math.hypot(slope, 1);
  return { o: [smgMagCentreAt(bottom), bottom], t: [slope / length, -1 / length], n: [1 / length, slope / length] };
}
var getGripBaseOutline = (kind) => {
  let frame = getGripFrame(kind), start = [frame.o[0] - frame.t[0] * 1e-3, frame.o[1] - frame.t[1] * 1e-3], end = [frame.o[0] + frame.t[0] * 42e-4, frame.o[1] + frame.t[1] * 42e-4];
  return strokeOutline([start, end], SMG_MAG_DEPTH + 52e-4);
}, GRIP_CHECKER = { r: 26e-4, d: 11e-4, w: 23e-4, c: 82e-4, wall: 9e-4, seam: -52e-4 }, smooth = (from, to, value) => {
  let ratio = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return ratio * ratio * (3 - 2 * ratio);
};
function gripBackPoint(px, depth, py, target = new THREE.Vector3()) {
  let slope = 2 * SMG_MAG_CURVE * Math.max(0, SMG_CURVE_TOP - py), length = Math.hypot(slope, 1);
  return target.set(px, py + depth * slope / length, -(smgMagCentreAt(py) + depth / length));
}
var gripTilt = (height) => Math.atan(2 * SMG_MAG_CURVE * Math.max(0, SMG_CURVE_TOP - height));
function gripSection(checker, seam) {
  let halfX = SMG_MAG_WIDTH / 2, halfZ = SMG_MAG_DEPTH / 2, cornerR = GRIP_CHECKER.r, section = [], addCorner = (centerX, centerZ, startDeg, sweepDeg) => {
    for (let i of [1, 2]) {
      let angle = toRadians(startDeg + sweepDeg * 30 * i);
      section.push([centerX + Math.cos(angle) * cornerR, centerZ + Math.sin(angle) * cornerR, 2]);
    }
  }, makeSide = () => {
    let side = [[halfZ - cornerR, 0, 2]];
    for (let center of [GRIP_CHECKER.c, -GRIP_CHECKER.c]) {
      for (let [along, out, flag] of [[1.4, 0, 1], [1, 0.05, 2], [0.55, 0.82, 1], [0, 1, 1], [-0.55, 0.82, 1], [-1, 0.05, 2], [-1.4, 0, 1]]) side.push([center + along * GRIP_CHECKER.w, out * checker * GRIP_CHECKER.d, checker > 0.5 ? flag : 1]);
      center > 0 && side.push([0, 0, 1]);
    }
    return side.push([-(halfZ - cornerR), 0, 2]), side;
  };
  for (let [along, out, flag] of makeSide()) section.push([halfX - out, along, flag]);
  addCorner(halfX - cornerR, -halfZ + cornerR, 0, -1), section.push([halfX - cornerR, -halfZ, 2]);
  for (let [along, out, flag] of [[17e-4, 0, 1], [8e-4, 0.8, 2], [0, 1, 1], [-8e-4, 0.8, 2], [-17e-4, 0, 1]]) section.push([GRIP_CHECKER.seam + along, -halfZ - 6e-4 * out * seam, seam > 0.5 ? flag : 1]);
  section.push([-halfX + cornerR, -halfZ, 2]), addCorner(-halfX + cornerR, -halfZ + cornerR, -90, -1);
  for (let [along, out, flag] of makeSide().reverse()) section.push([-halfX + out, along, flag]);
  return addCorner(-halfX + cornerR, halfZ - cornerR, 180, -1), section.push([-halfX + cornerR, halfZ, 2], [0, halfZ, 1], [halfX - cornerR, halfZ, 2]), addCorner(halfX - cornerR, halfZ - cornerR, 90, -1), section;
}
function buildGripShell(bottom) {
  let heights = [SMG_MAG_TOP_Y, -0.01, SMG_CURVE_TOP, -0.03, -0.036, -0.04, -0.044, -0.05];
  for (let height = -0.059; height > bottom + 0.024; height -= 9e-3) heights.push(height);
  heights.push(bottom + 0.018, bottom + 0.014, bottom + 0.01, bottom + 5e-3, bottom);
  let positions = [], colors = [], indices = [], point = new THREE.Vector3(), ringSize = 0;
  for (let height of heights) {
    let ring = gripSection(smooth(-0.036, -0.046, height) * smooth(bottom + 8e-3, bottom + 0.017, height), smooth(-0.03, -0.038, height) * smooth(bottom + 2e-3, bottom + 8e-3, height));
    ringSize = ring.length;
    for (let [px, pz, shade] of ring) gripBackPoint(px, pz, height, point), positions.push(point.x, point.y, point.z), colors.push(shade, shade, shade);
  }
  for (let i = 0; i < heights.length - 1; i++) for (let column = 0; column < ringSize; column++) {
    let at = i * ringSize + column, next = i * ringSize + (column + 1) % ringSize, above = at + ringSize, aboveNext = next + ringSize;
    indices.push(at, above, next, next, above, aboveNext);
  }
  let makeMesh = (positions, colors, indices) => {
    let geometry = new THREE.BufferGeometry();
    return geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3)), geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3)), geometry.setIndex(indices), geometry.computeVertexNormals(), geometry;
  }, geometry = makeMesh(positions, colors, indices);
  if (geometry.attributes.normal.getX(3 * ringSize) < 0) {
    for (let i = 0; i < indices.length; i += 3) {
      let swap = indices[i + 1];
      indices[i + 1] = indices[i + 2], indices[i + 2] = swap;
    }
    geometry = makeMesh(positions, colors, indices);
  }
  let innerSection = gripSection(0, 0), scaleX = (SMG_MAG_WIDTH / 2 - GRIP_CHECKER.wall) / (SMG_MAG_WIDTH / 2), scaleZ = (SMG_MAG_DEPTH / 2 - GRIP_CHECKER.wall) / (SMG_MAG_DEPTH / 2), rimPositions = [], rimColors = [], rimIndices = [], lipPositions = [], lipColors = [], lipIndices = [], lipDepth = 45e-4;
  innerSection.forEach(([px, pz], index) => {
    gripBackPoint(px, pz, SMG_MAG_TOP_Y, point), rimPositions.push(point.x, point.y, point.z), gripBackPoint(px * scaleX, pz * scaleZ, SMG_MAG_TOP_Y, point), rimPositions.push(point.x, point.y, point.z), rimColors.push(2, 2, 2, 2, 2, 2), lipPositions.push(point.x, point.y, point.z, point.x, point.y - lipDepth, point.z), lipColors.push(1, 1, 1, 1, 1, 1);
  });
  let count = innerSection.length;
  for (let i = 0; i < count; i++) {
    let at = 2 * i, next = 2 * ((i + 1) % count);
    rimIndices.push(at, at + 1, next, next, at + 1, next + 1), lipIndices.push(at, at + 1, next, next, at + 1, next + 1);
  }
  lipPositions.push(0, SMG_MAG_TOP_Y - lipDepth, -SMG_MAG_U), lipColors.push(1, 1, 1);
  for (let i = 0; i < count; i++) lipIndices.push(2 * count, 2 * ((i + 1) % count) + 1, 2 * i + 1);
  let y = (geometry, invert) => {
    geometry.computeVertexNormals();
    let normals = geometry.attributes.normal, sum = 0;
    for (let i = 0; i < normals.count; i++) sum += normals.getY(i);
    if (sum < 0 === invert) {
      let indices = geometry.index.array;
      for (let _ = 0; _ < indices.length; _ += 3) {
        let swap = indices[_ + 1];
        indices[_ + 1] = indices[_ + 2], indices[_ + 2] = swap;
      }
      geometry.computeVertexNormals();
    }
    return geometry;
  };
  return { body: normalizeGeometry(geometry), rim: normalizeGeometry(y(makeMesh(rimPositions, rimColors, rimIndices), true)), cavity: normalizeGeometry(y(makeMesh(lipPositions, lipColors, lipIndices), true)) };
}
function addSmgCartridge(materials, batch, centerX, centerY, start, segments = 14) {
  batch.add(materials.brass, makeLatheSolid([[start, 12e-4], [start, 49e-4 * 0.93], [start + 4e-4, 49e-4], [start + 13e-4, 49e-4], [start + 15e-4, 49e-4 * 0.86], [start + 24e-4, 49e-4 * 0.86], [start + 31e-4, 49e-4], [start + 0.019, 49e-4 * 0.985], [start + 0.019, 49e-4 * 0.91]], { x: centerX, y: centerY, seg: segments, crease: 0.9 })), batch.add(materials.copper, makeLatheSolid([[start + 0.0188, 49e-4 * 0.905], [start + 0.0212, 49e-4 * 0.9], [start + 0.024, 49e-4 * 0.8], [start + 0.0265, 49e-4 * 0.62], [start + 0.0283, 49e-4 * 0.4], [start + 0.0293, 49e-4 * 0.17], [start + 0.0295, 6e-5]], { x: centerX, y: centerY, seg: segments, crease: 1.4 }));
}
function makeOrientedDisc(radius, center, normal, offset, segments = 14) {
  let geometry = new THREE.CircleGeometry(radius, segments);
  return geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal)), geometry.translate(center.x + normal.x * offset, center.y + normal.y * offset, center.z + normal.z * offset), normalizeGeometry(geometry);
}
var SMG_DEFAULT_BUILD = { camo: "factory", optic: "irons", muzzle: "none", underbarrel: "none", magazine: "std", stock: "std" }, SMG_OPTIONS = { optic: ["irons", "reflex", "holo"], muzzle: ["none", "suppressor", "comp"], underbarrel: ["none", "vgrip", "laser"], magazine: ["std", "ext", "fast"], stock: ["std", "light"] };
function normalizeSmgBuild(build) {
  let config = { ...SMG_DEFAULT_BUILD, ...build || {} };
  for (let slot in SMG_OPTIONS) SMG_OPTIONS[slot].includes(config[slot]) || (config[slot] = SMG_OPTIONS[slot][0]);
  return config.camo || (config.camo = "factory"), config;
}
var smgBuildKey = (config) => [config.optic, config.muzzle, config.underbarrel, config.magazine, config.stock].join("."), statLabel = "", triStats = null, setStatLabel = (label) => {
  statLabel = label;
};
function createSmgBatcher() {
  let groups = /* @__PURE__ */ new Map();
  return { map: groups, add(material, ...geometries) {
    let list = groups.get(material);
    list || groups.set(material, list = []);
    for (let geometry of geometries) geometry && (list.push(geometry), triStats && (triStats[statLabel] = (triStats[statLabel] || 0) + (geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3));
  }, build(parent, pivot) {
    for (let [material, geometries] of groups) {
      let isCamo = !!material.userData.camo, tinted = isCamo || !!material.userData.finish, wear = material.userData.wear || 1;
      for (let geometry of geometries) {
        let colors = geometry.attributes.color.array;
        for (let at = 0; at < colors.length; at += 3) {
          let value = colors[at] > 1.5 ? tinted ? 2 : wear : 1;
          colors[at] = colors[at + 1] = colors[at + 2] = value;
        }
      }
      let merged = geometries.length > 1 ? Vn(geometries, false) : geometries[0];
      pivot && merged.translate(-pivot.x, -pivot.y, -pivot.z), isCamo && (merged = projectBoxUvs(merged, pivot ? new THREE.Matrix4().makeTranslation(pivot.x, pivot.y, pivot.z) : null));
      let mesh = new THREE.Mesh(merged, material);
      mesh.castShadow = !material.transparent, mesh.receiveShadow = !material.transparent, material.userData.keep && (mesh.userData.keep = true, mesh.name = material.userData.keep), material.transparent && (mesh.renderOrder = 2), parent.add(mesh);
    }
    groups.clear();
  } };
}
function makeSmgWearTexture() {
  let noise = makeNoise(9109), random = makeRandom(77), pixels = new Uint8Array(256 * 256 * 4), scratches = new Float32Array(256 * 256);
  for (let i = 0; i < 170; i++) {
    let px = random() * 256, py = random() * 256, angle = (random() - 0.5) * 0.6 + (random() < 0.8 ? 0 : 1.57), length = 3 + random() * 30, stepX = Math.cos(angle), stepY = Math.sin(angle), strength = 0.35 + random() * 0.65;
    for (let step = 0; step < length; step++) {
      let at = ((py | 0) + 256) % 256 * 256 + ((px | 0) + 256) % 256;
      scratches[at] = Math.max(scratches[at], strength * (1 - Math.abs(step / length - 0.5) * 1.2)), px += stepX, py += stepY;
    }
  }
  for (let row = 0; row < 256; row++) for (let column = 0; column < 256; column++) {
    let offset = (row * 256 + column) * 4, blotch = noise.fbm(column / 20, row / 20, 4, Math.round(256 / 20)), fine = noise.fbm(column / 3.1, row / 3.1, 2, Math.round(256 / 3.1));
    pixels[offset] = Math.min(1, blotch * 0.62 + fine * 0.3 + scratches[row * 256 + column] * 0.55) * 255, pixels[offset + 1] = noise.fbm(column / 34 + 5, row / 34, 3, Math.round(256 / 34)) * 255, pixels[offset + 2] = noise.fbm(column / 60 + 11, row / 60 + 3, 3, Math.round(256 / 60)) * 255, pixels[offset + 3] = Math.min(1, scratches[row * 256 + column] * 1.4) * 255;
  }
  let texture = new THREE.DataTexture(pixels, 256, 256, THREE.RGBAFormat, THREE.UnsignedByteType);
  return texture.wrapS = texture.wrapT = THREE.RepeatWrapping, texture.magFilter = THREE.LinearFilter, texture.minFilter = THREE.LinearMipmapLinearFilter, texture.generateMipmaps = true, texture.anisotropy = 4, texture.needsUpdate = true, texture;
}
function makeSmgFinishMaterial(name, spec, wearMap) {
  let material = new THREE.MeshStandardMaterial({ color: spec.color, metalness: spec.metal, roughness: spec.rough, vertexColors: true, normalMap: spec.n.normalMap, roughnessMap: spec.n.roughnessMap, normalScale: new THREE.Vector2(spec.ns, spec.ns) }), uniforms = { uWearMap: { value: wearMap }, uWear: { value: new THREE.Vector4(spec.wear[0], spec.wear[1], spec.wear[2] ?? 1, 1 / (spec.tile || 0.09)) }, uBareCol: { value: new THREE.Color(spec.bare) }, uBareRM: { value: new THREE.Vector2(spec.bareRM[0], spec.bareRM[1]) }, uEdge: { value: new THREE.Vector2(spec.edge[0], spec.edge[1]) }, uVar: { value: new THREE.Vector3(spec.tone ?? 0.3, spec.sheen ?? 0.45, spec.scratch ?? 0.25) } };
  return material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
  }, material.customProgramCacheKey = () => "smg-finish-1", material.name = "smg:" + name, material.userData = { base: new THREE.Color(spec.color).lerp(new THREE.Color(spec.bare), 0.06), wear: spec.worldWear ?? 1.5, finish: true, U: uniforms }, webgpuPort('weapon-finish')?.(material, 'smg'), material;
}
var smgMaterials = null;
function getSmgMaterials() {
  if (smgMaterials) return smgMaterials;
  let base = getWeaponMaterials(), wear = makeSmgWearTexture(), materials = { ...base }, tintCopy = (source, color, metalness, roughness, wearValue) => {
    let copy = source.clone();
    return copy.color.set(color), copy.metalness = metalness, copy.roughness = roughness, copy.userData = { base: new THREE.Color(color), wear: wearValue }, copy;
  };
  return materials.recv = makeSmgFinishMaterial("recv", { color: 3158582, metal: 0.22, rough: 0.58, n: base.alu, ns: 0.22, wear: [0.07, 0.5, 1], bare: 10132898, bareRM: [0.3, 1], edge: [0.42, 0.3], tile: 0.085, tone: 0.34, sheen: 0.55, scratch: 0.5 }, wear), materials.steel = makeSmgFinishMaterial("phos", { color: 3816512, metal: 0.42, rough: 0.64, n: base.steel, ns: 0.3, wear: [0.07, 0.5, 1], bare: 11119792, bareRM: [0.34, 1], edge: [0.5, 0.25], tile: 0.06, tone: 0.3, sheen: 0.4, scratch: 0.4 }, wear), materials.mag = makeSmgFinishMaterial("mag", { color: 3421754, metal: 0.38, rough: 0.6, n: base.alu, ns: 0.14, wear: [0.06, 0.44, 1], bare: 10264484, bareRM: [0.4, 1], edge: [0.35, 0.2], tile: 0.07, tone: 0.3, sheen: 0.45, scratch: 0.45 }, wear), materials.poly = makeSmgFinishMaterial("poly", { color: 3486771, metal: 0, rough: 0.64, n: base.poly, ns: 0.3, wear: [0.05, 0.36, 0.8], bare: 7894901, bareRM: [0.78, 0], edge: [0.4, 0.14], tile: 0.1, tone: 0.24, sheen: 0.36, scratch: 0.2 }, wear), materials.grip = makeSmgFinishMaterial("grip", { color: 3092013, metal: 0, rough: 0.76, n: base.grip, ns: 0.9, wear: [0.04, 0.3, 0.8], bare: 7631729, bareRM: [0.6, 0], edge: [0.35, 0.2], tile: 0.1, tone: 0.2, sheen: 0.5, scratch: 0.1 }, wear), materials.alu = makeSmgFinishMaterial("alu", { color: 3421754, metal: 0.35, rough: 0.5, n: base.alu, ns: 0.2, wear: [0.08, 0.6, 1], bare: 12764359, bareRM: [0.36, 1], edge: [0.5, 0.3], tile: 0.07, tone: 0.2, sheen: 0.4, scratch: 0.4 }, wear), materials.aluLt = materials.alu, materials.rubber = tintCopy(base.rubber, 2828841, 0, 0.9, 1.25), materials.pin = tintCopy(base.steelBright, 6974834, 0.9, 0.42, 1.2), smgMaterials = materials;
}
var smgDetails = null;
function getSmgDetails() {
  if (smgDetails) return smgDetails;
  let materials = getSmgMaterials(), canvas = newCanvas(512, 256), ctx = canvas.getContext("2d"), cells = {}, addCell = (name, left, top, width, height, paint) => {
    ctx.save(), ctx.translate(left, top), paint(width, height), ctx.restore(), cells[name] = [left / 512, 1 - (top + height) / 256, (left + width) / 512, 1 - top / 256];
  }, labelFont = (size, weight = 600) => `${weight} ${size}px Bahnschrift, "Segoe UI", Arial, sans-serif`, drawRound = (left, top, width, height) => {
    ctx.beginPath(), ctx.moveTo(left, top + height), ctx.lineTo(left, top + height * 0.38), ctx.quadraticCurveTo(left, top + height * 0.1, left + width / 2, top), ctx.quadraticCurveTo(left + width, top + height * 0.1, left + width, top + height * 0.38), ctx.lineTo(left + width, top + height), ctx.closePath(), ctx.fill();
  }, drawFrame = (width, height, color) => {
    ctx.strokeStyle = color, ctx.lineWidth = 5, ctx.beginPath(), ctx.roundRect(4, 4, width - 8, height - 8, 9), ctx.stroke();
  };
  addCell("safe", 0, 0, 96, 72, (width, height) => {
    drawFrame(width, height, "#e9e9e4"), ctx.fillStyle = "#e9e9e4", drawRound(38, 14, 20, 44), ctx.strokeStyle = "#e9e9e4", ctx.lineWidth = 5, ctx.beginPath(), ctx.moveTo(20, 56), ctx.lineTo(76, 16), ctx.stroke();
  }), addCell("semi", 96, 0, 96, 72, (width, height) => {
    drawFrame(width, height, "#d2301f"), ctx.fillStyle = "#d2301f", drawRound(38, 14, 20, 44);
  }), addCell("auto", 192, 0, 160, 72, (width, height) => {
    drawFrame(width, height, "#d2301f"), ctx.fillStyle = "#d2301f";
    for (let i = 0; i < 5; i++) drawRound(18 + i * 26, 14, 18, 44);
  }), ctx.fillStyle = "#fff", ctx.textBaseline = "middle", addCell("proof", 0, 80, 224, 48, () => {
    ctx.font = labelFont(30, 700), ctx.fillText("GH", 4, 26), ctx.beginPath(), ctx.moveTo(66, 38), ctx.lineTo(80, 10), ctx.lineTo(94, 38), ctx.closePath(), ctx.lineWidth = 3, ctx.strokeStyle = "#fff", ctx.stroke(), ctx.font = labelFont(26), ctx.fillText("11/26  N", 108, 26);
  }), addCell("made", 224, 80, 288, 48, () => {
    ctx.font = labelFont(20), ctx.fillText("HALCYON ARMS \xB7 ORBITAL WORKS", 4, 26);
  }), addCell("cal", 0, 136, 200, 44, () => {
    ctx.font = labelFont(30, 700), ctx.fillText("9 mm \xD7 19", 4, 24);
  }), addCell("n32", 208, 136, 64, 44, () => {
    ctx.font = labelFont(30, 700), ctx.fillText("32", 6, 24);
  }), addCell("n48", 272, 136, 64, 44, () => {
    ctx.font = labelFont(30, 700), ctx.fillText("48", 6, 24);
  }), addCell("drum", 0, 188, 256, 40, () => {
    ctx.font = labelFont(26, 700), ["1", "2", "3", "4"].forEach((label, index) => ctx.fillText(label, 10 + index * 64, 22));
  }), ["10", "20", "30", "40"].forEach((label, index) => addCell("w" + label, 264 + index * 60, 188, 56, 40, () => {
    ctx.font = labelFont(30, 700), ctx.fillText(label, 6, 22);
  })), addCell("dot", 352, 0, 32, 32, () => {
    ctx.beginPath(), ctx.arc(16, 16, 11, 0, 6.3), ctx.fill();
  }), addCell("line", 392, 0, 64, 16, () => {
    ctx.fillRect(2, 4, 60, 8);
  });
  let texture = makeCanvasTexture(canvas);
  texture.anisotropy = 8, texture.colorSpace = THREE.SRGBColorSpace;
  let material = new THREE.MeshStandardMaterial({ map: texture, color: 13224910, transparent: true, roughness: 0.55, metalness: 0.1, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  material.userData = { base: new THREE.Color(9079952), wear: 1, cells: cells };
  let weave = makeDetailMaps(64, (column, row) => 0.5 + 0.5 * Math.sin(column * Math.PI / 8 + Math.sin(row * Math.PI / 16) * 0.9), 3.2, () => 0.62), weld = getWeaponMaterials().steel.clone();
  weld.normalMap = cloneRepeated(weave.n, 170), weld.roughnessMap = cloneRepeated(weave.r, 170), weld.normalScale = new THREE.Vector2(1.1, 1.1), weld.color.set(6974834), weld.metalness = 0.7, weld.roughness = 0.5, weld.userData = { base: new THREE.Color(6974834), wear: 1.3 };
  let orange = getWeaponMaterials().poly.clone();
  return orange.color.set(11817498), orange.userData = { base: new THREE.Color(11817498), wear: 1.1 }, smgDetails = { mark: material, weld: weld, orange: orange };
}
function makeSmgDecal(name, width, height, centerX, centerY, station, side) {
  let cell = getSmgDetails().mark.userData.cells[name], geometry = new THREE.PlaneGeometry(width, height), uvs = geometry.attributes.uv;
  for (let i = 0; i < uvs.count; i++) uvs.setXY(i, cell[0] + uvs.getX(i) * (cell[2] - cell[0]), cell[1] + uvs.getY(i) * (cell[3] - cell[1]));
  return geometry.rotateY(side < 0 ? -Math.PI / 2 : Math.PI / 2), geometry.translate(centerX, centerY, -station), normalizeGeometry(geometry);
}
function makeRadialPin(radius, start, end, angle, station, segments = 12) {
  let geometry = makeCrossCylinder(radius, end - start, { x: (start + end) / 2, seg: segments });
  return geometry.rotateZ(toRadians(angle)), geometry.translate(0, SMG_TUBE_Y, -station), geometry;
}
function ringSector(outer, inner, angle0, angle1, steps = 20) {
  return [...smgArcPoints(0, 0, outer, angle0, angle1, steps), ...smgArcPoints(0, 0, inner, angle1, angle0, steps)];
}
function makeSlottedShroud(outer, inner, bottom, top, midY, radii, columns = 5, rows = 2) {
  let newBuffers = () => ({ p: [], n: [], u: [] }), buffers0 = newBuffers(), buffers1 = newBuffers(), pointA = new THREE.Vector3(), pointB = new THREE.Vector3(), pointC = new THREE.Vector3(), normalSum = new THREE.Vector3(), edgeB = new THREE.Vector3(), edgeC = new THREE.Vector3(), addTriangle = (buffers, vertexA, vertexB, vertexC) => {
    pointA.fromArray(vertexA.p), pointB.fromArray(vertexB.p), pointC.fromArray(vertexC.p), normalSum.fromArray(vertexA.n).add(edgeB.fromArray(vertexB.n)).add(edgeC.fromArray(vertexC.n));
    let flipped = edgeB.subVectors(pointB, pointA).cross(edgeC.subVectors(pointC, pointA)).dot(normalSum) < 0;
    for (let vertex of flipped ? [vertexA, vertexC, vertexB] : [vertexA, vertexB, vertexC]) buffers.p.push(...vertex.p), buffers.n.push(...vertex.n), buffers.u.push(...vertex.u);
  };
  for (let face = 0; face < 4; face++) {
    let faceAngle = face * Math.PI / 2, cos = Math.cos(faceAngle), sin = Math.sin(faceAngle), radius = radii[face], rotate = (px, py, pz) => [px * cos + pz * sin, py, -px * sin + pz * cos], addPanel = (halfWidth, side, buffers) => {
      let halfSpan = halfWidth * Math.SQRT1_2, outline = [];
      for (let z = 0; z < columns; z++) outline.push([-halfSpan + 2 * halfSpan * z / columns, bottom]);
      for (let z = 0; z < columns; z++) outline.push([halfSpan, bottom + (top - bottom) * z / columns]);
      for (let z = 0; z < columns; z++) outline.push([halfSpan - 2 * halfSpan * z / columns, top]);
      for (let z = 0; z < columns; z++) outline.push([-halfSpan, top - (top - bottom) * z / columns]);
      let count = outline.length, grid = [];
      for (let z = 0; z < count; z++) {
        let here = outline[z], px = here[0], py = here[1] - midY, dist = Math.hypot(px, py), arcRadius = px / dist * radius, arcY = midY + py / dist * radius, column = [];
        for (let i = 0; i <= rows; i++) {
          let atX = arcRadius + (here[0] - arcRadius) * i / rows, atY = arcY + (here[1] - arcY) * i / rows, depth = Math.sqrt(Math.max(halfWidth * halfWidth - atX * atX, 0));
          column.push({ p: rotate(atX, atY, depth), n: rotate(side * atX / halfWidth, 0, side * depth / halfWidth), u: [halfWidth * (Math.asin(atX / halfWidth) + faceAngle), atY] });
        }
        grid.push(column);
      }
      for (let z = 0; z < count; z++) for (let k = 0; k < rows; k++) {
        let next = (z + 1) % count;
        addTriangle(buffers, grid[z][k], grid[z][k + 1], grid[next][k + 1]), addTriangle(buffers, grid[z][k], grid[next][k + 1], grid[next][k]);
      }
    };
    addPanel(outer, 1, buffers0), addPanel(inner, -1, buffers1);
    let ringSteps = 20, ring = [];
    for (let i = 0; i <= ringSteps; i++) {
      let theta = i / ringSteps * Math.PI * 2, px = radius * Math.cos(theta), py = midY + radius * Math.sin(theta), inward = rotate(-Math.cos(theta), -Math.sin(theta), 0);
      ring.push([{ p: rotate(px, py, Math.sqrt(outer * outer - px * px)), n: inward, u: [i / ringSteps * 0.03, 0] }, { p: rotate(px, py, Math.sqrt(inner * inner - px * px)), n: inward, u: [i / ringSteps * 0.03, 2e-3] }]);
    }
    for (let i = 0; i < ringSteps; i++) addTriangle(buffers0, ring[i][0], ring[i][1], ring[i + 1][1]), addTriangle(buffers0, ring[i][0], ring[i + 1][1], ring[i + 1][0]);
  }
  let toGeometry = (buffers) => {
    let y = new THREE.BufferGeometry();
    return y.setAttribute("position", new THREE.Float32BufferAttribute(buffers.p, 3)), y.setAttribute("normal", new THREE.Float32BufferAttribute(buffers.n, 3)), y.setAttribute("uv", new THREE.Float32BufferAttribute(buffers.u, 2)), normalizeGeometry(y);
  };
  return { wall: toGeometry(buffers0), liner: toGeometry(buffers1) };
}
function buildSmg(options, detailed) {
  let materials = getSmgMaterials(), details = getSmgDetails(), gun = new THREE.Group(), parts = {}, body = createSmgBatcher();
  gun.name = "gun_smg";
  let bevelOptions = (opts = {}) => detailed ? opts : { ...opts, b: (opts.b ?? 8e-4) >= 14e-4 ? opts.b : 0, bs: 1, cs: 3, holes: opts.keepHoles ? opts.holes : null }, trimPoints = (points) => detailed ? points : points.map((point) => point[2] && point[2] < 3e-3 ? [point[0], point[1]] : point), sidePlate = (points, width, opts) => makeProfileSolid(trimPoints(points), width, bevelOptions(opts)), sectionSlab = (points, length, opts) => makeSectionSolid(trimPoints(points), length, bevelOptions(opts)), planSlab = (points, width, opts) => makePlanSolid(trimPoints(points), width, bevelOptions(opts)), roundOptions = (opts = {}, segments = 16) => detailed ? opts : { ...opts, seg: Math.max(6, (opts.seg || segments) >> 1) }, barrelRod = (radius, length, opts) => makeBoreCylinder(radius, length, roundOptions(opts, 16)), turned = (profile, opts) => makeLatheSolid(profile, roundOptions(opts, 20)), crossPin = (radius, length, opts) => makeCrossCylinder(radius, length, roundOptions(opts, 12)), uprightPin = (radius, length, opts) => makeUprightCylinder(radius, length, roundOptions(opts, 12)), camo = options.camo && options.camo !== "factory" ? options.camo : null, finishFor = (part, fallback) => camo && getCamoMaterial(camo, detailed ? part : "metal") || fallback, receiverMat = finishFor("metal", materials.recv), lowerMat = finishFor("polymer", materials.poly), gripMat = finishFor("furniture", materials.grip), magMat = finishFor("metal", materials.mag), addPart = (name, pivot, paint, always = false) => {
    if (!detailed) return always || paint(body), null;
    let group = addMovingPart(gun, parts, name, pivot), batch = createSmgBatcher();
    return paint(batch), batch.build(group, pivot), group;
  }, anchors = { gripR: new THREE.Object3D(), gripL: new THREE.Object3D() }, mountNodes = {};
  anchors.gripR.name = "gripR", anchors.gripL.name = "gripL", gun.add(anchors.gripR, anchors.gripL);
  let attached = {}, addMount = (name, position) => {
    let node = new THREE.Object3D();
    return node.name = "mount_" + name, node.position.copy(position), gun.add(node), mountNodes[name] = node, node;
  }, volumes = {}, supportHold = null, boundsOf = (attachment) => (attachment.group.updateMatrixWorld(true), new THREE.Box3().setFromObject(attachment.group)), mountAttachment = (attachment, node) => (node.add(attachment.group), camo && applyAttachmentCamo && applyAttachmentCamo(attachment, camo), attachment), boxAround = (bounds, offset, radius = 2e-3) => {
    let centre = bounds.getCenter(new THREE.Vector3()).add(offset), halfSize = bounds.getSize(new THREE.Vector3()).multiplyScalar(0.5);
    return boxField([centre.x, centre.y, centre.z], [halfSize.x, halfSize.y, halfSize.z], radius);
  };
  setStatLabel("receiver");
  let section = smgSection(detailed ? 20 : 10);
  if (detailed) {
    body.add(receiverMat, sectionSlab(section, SMG_PORT_REAR + 0.06, { u: -0.06, b: 0, soft: true }), sectionSlab(smgPortSection(), SMG_PORT_FRONT - SMG_PORT_REAR, { u: SMG_PORT_REAR, b: 0, soft: true }), sectionSlab(section, 0.17 - SMG_PORT_FRONT, { u: SMG_PORT_FRONT, b: 0, soft: true }));
    let cavityWidth = SMG_RECV_R - 15e-4 - SMG_PORT_X, cavityX = (SMG_PORT_X + SMG_RECV_R - 15e-4) / 2;
    body.add(materials.black, sidePlate(rectOutline(SMG_PORT_REAR, SMG_PORT_BOTTOM, SMG_PORT_FRONT, SMG_PORT_TOP), 4e-4, { x: SMG_PORT_X + 2e-4, b: 0 })), body.add(materials.black, sidePlate(rectOutline(SMG_PORT_REAR, SMG_PORT_BOTTOM, SMG_PORT_FRONT, SMG_PORT_BOTTOM + 4e-4), cavityWidth, { x: cavityX, b: 0 }), sidePlate(rectOutline(SMG_PORT_REAR, SMG_PORT_TOP - 4e-4, SMG_PORT_FRONT, SMG_PORT_TOP), cavityWidth, { x: cavityX, b: 0 })), body.add(materials.black, sectionSlab(rectOutline(SMG_PORT_X, SMG_PORT_BOTTOM, SMG_RECV_R - 15e-4, SMG_PORT_TOP), 4e-4, { u: SMG_PORT_REAR, b: 0 }), sectionSlab(rectOutline(SMG_PORT_X, SMG_PORT_BOTTOM, SMG_RECV_R - 15e-4, SMG_PORT_TOP), 4e-4, { u: SMG_PORT_FRONT - 4e-4, b: 0 })), body.add(receiverMat, sidePlate(rectOutline(SMG_PORT_REAR - 45e-4, SMG_PORT_BOTTOM - 4e-3, SMG_PORT_FRONT + 45e-4, SMG_PORT_TOP + 2e-3, 45e-4), 13e-4, { x: SMG_RECV_R + 2e-4, b: 5e-4, cs: 2, holes: [rectOutline(SMG_PORT_REAR, SMG_PORT_BOTTOM, SMG_PORT_FRONT, SMG_PORT_TOP, 2e-3)] })), body.add(receiverMat, sidePlate([[SMG_PORT_REAR - 0.02, SMG_PORT_BOTTOM + 4e-3, 3e-3], [SMG_PORT_REAR - 6e-3, SMG_PORT_BOTTOM + 2e-3, 2e-3], [SMG_PORT_REAR - 6e-3, SMG_PORT_TOP - 3e-3, 2e-3], [SMG_PORT_REAR - 0.02, SMG_PORT_TOP - 7e-3, 3e-3]], 3e-3, { x: SMG_RECV_R + 8e-4, b: 13e-4, bs: 2 })), body.add(materials.steel, barrelRod(92e-4, 9e-3, { y: SMG_BORE_Y, u: 0.1125, seg: 16 })), body.add(materials.black, barrelRod(53e-4, 4e-4, { y: SMG_BORE_Y, u: 0.1121, seg: 12 }));
    let addRib = (from, bottom, to, top, side, thickness = 13e-4) => sidePlate(rectOutline(from, to, bottom, top, (top - to) * 0.49), thickness, { x: side * (SMG_RECV_R + 2e-4), b: 6e-4, cs: 2 });
    body.add(receiverMat, addRib(-0.046, 0.152, 0.044, 0.0496, -1), addRib(-0.046, 0.058, 0.0245, 0.029, -1), addRib(-0.046, 0.04, 0.044, 0.0496, 1), addRib(0.13, 0.16, 0.0385, 0.0445, 1), addRib(-0.046, 0.058, 0.0245, 0.029, 1));
    for (let station of [-6e-3, 0.096]) for (let angle of [48, 132]) {
      let slot = sidePlate(rectOutline(station - 7e-3, -35e-4, station + 7e-3, 35e-4, 12e-4), 5e-4, { x: SMG_RECV_R + 5e-5, b: 0 });
      slot.translate(0, SMG_RECV_AXIS_Y, 0), body.add(materials.black, tiltAbout(slot, angle, SMG_RECV_AXIS_Y));
    }
    for (let [station, pinY] of [[0.14, 0.0235], [0.16, 0.0235], [0.15, 0.034]]) for (let side of [-1, 1]) body.add(materials.pin, crossPin(24e-4, 1e-3, { x: side * (SMG_RECV_R + 3e-4), y: pinY, u: station, seg: 8 }));
    body.add(materials.pin, crossPin(3e-3, 0.04, { y: 0.0225, u: -0.052, seg: 8 }), crossPin(44e-4, 12e-4, { x: -(SMG_RECV_R + 4e-4), y: 0.0225, u: -0.052, seg: 10 })), body.add(materials.mark, makeMarking("smg", 0.046, 0.019, -(SMG_RECV_R + 35e-5), 0.0335, 0.112, -1)), body.add(details.mark, makeSmgDecal("proof", 0.022, 47e-4, -(SMG_RECV_R + 35e-5), 0.0205, 0.076, -1), makeSmgDecal("made", 0.04, 66e-4, SMG_RECV_R + 35e-5, 0.0225, 0.094, 1));
    for (let side of [-1, 1]) body.add(details.weld, sidePlate(rectOutline(0.097, 0.0168, 0.136, 0.0186, 8e-4), 12e-4, { x: side * 0.0169, b: 5e-4 }));
  } else body.add(receiverMat, sectionSlab(section, 0.23, { u: -0.06, b: 0, soft: true })), body.add(materials.steelBright, sidePlate(rectOutline(SMG_PORT_REAR, SMG_PORT_BOTTOM, SMG_PORT_FRONT - 8e-3, SMG_PORT_TOP), 8e-4, { x: SMG_RECV_R, b: 0 }));
  {
    let centreY = (SMG_RECV_BOTTOM + SMG_RECV_TOP) / 2, scaleSection = (scale) => section.map((point) => [point[0] * scale, centreY + (point[1] - centreY) * (1 + (scale - 1) * 0.9), point[2]]);
    if (body.add(receiverMat, sectionSlab(scaleSection(1.05), 0.015, { u: -0.0745, b: detailed ? 16e-4 : 3e-3, bs: 2, soft: true })), detailed) {
      body.add(receiverMat, sectionSlab(scaleSection(1.05), 24e-4, { u: -0.0769, b: 1e-3, bs: 2, cs: 3, holes: [scaleSection(0.84)] })), body.add(receiverMat, sectionSlab(circleOutline(0, SMG_RECV_AXIS_Y, 0.0118, 24), 1e-3, { u: -0.0755, b: 5e-4, holes: [circleOutline(0, SMG_RECV_AXIS_Y, 79e-4, 20)] })), body.add(materials.steel, turned([[-0.0774, 1e-4], [-0.0774, 52e-4], [-0.0768, 63e-4], [-0.0745, 68e-4]], { y: SMG_RECV_AXIS_Y, seg: 20 })), body.add(materials.black, sidePlate(rectOutline(-0.07765, SMG_RECV_AXIS_Y - 6e-4, -0.0772, SMG_RECV_AXIS_Y + 6e-4), 86e-4, { b: 0 }));
      for (let angle of [45, 165, 285]) body.add(materials.black, barrelRod(7e-4, 3e-4, { x: Math.cos(toRadians(angle)) * 96e-4, y: SMG_RECV_AXIS_Y + Math.sin(toRadians(angle)) * 96e-4, u: -0.0758, seg: 6 }));
      body.add(details.weld, sectionSlab(scaleSection(1.062), 16e-4, { u: -0.0606, b: 6e-4, holes: [scaleSection(1)] }));
      for (let angle of [62, 118]) {
        let screw = uprightPin(19e-4, 5e-4, { y: SMG_RECV_AXIS_Y + SMG_RECV_R * 1.045 - 1e-4, u: -0.0672, seg: 8 });
        body.add(materials.black, tiltAbout(screw, angle - 90, SMG_RECV_AXIS_Y));
      }
      body.add(materials.steel, sidePlate([[-0.0736, 0.057, 1e-3], [-0.064, 0.057, 1e-3], [-0.064, 0.065, 2e-3], [-0.0736, 0.065, 2e-3]], 3e-3, { x: -(SMG_RECV_R * 1.05 + 12e-4), b: 8e-4, holes: [rectOutline(-0.0716, 0.059, -0.066, 0.063, 1e-3)] }));
      for (let side of [-1, 1]) body.add(materials.pin, barrelRod(21e-4, 8e-4, { x: side * 0.0222, y: 0.031, u: -0.0753, seg: 8 }));
      for (let [name, width, height, offsetX, offsetY] of [["proof", 0.0105, 23e-4, -92e-4, 0.0432], ["n32", 26e-4, 18e-4, 0.0112, 0.0436]]) {
        let cell = details.mark.userData.cells[name], geometry = new THREE.PlaneGeometry(width, height), uvs = geometry.attributes.uv;
        for (let i = 0; i < uvs.count; i++) uvs.setXY(i, cell[0] + uvs.getX(i) * (cell[2] - cell[0]), cell[1] + uvs.getY(i) * (cell[3] - cell[1]));
        geometry.translate(offsetX, offsetY, 0.0745 + 25e-5), body.add(details.mark, normalizeGeometry(geometry));
      }
    }
  }
  setStatLabel("bolt"), addPart("bolt", gunVec(4e-3, 0.0415, 0.085), (part) => {
    part.add(materials.steelBright, sidePlate(rectOutline(0.05, SMG_PORT_BOTTOM + 12e-4, 0.1045, SMG_PORT_TOP - 14e-4, 3e-3), 0.0236, { x: 42e-4, b: 3e-3, bs: 2, cs: 2, soft: true })), part.add(materials.steelBright, sidePlate(rectOutline(0.104, 0.0305, 0.1123, 0.0415), 0.015, { x: 35e-4, b: 16e-4 })), part.add(materials.steel, sidePlate(rectOutline(0.0975, 0.034, 0.1126, 0.0376), 16e-4, { x: 0.0114, b: 0 }), crossPin(15e-4, 14e-4, { x: 0.0116, y: 0.0358, u: 0.1, seg: 6 })), part.add(materials.black, sidePlate(capsuleOutline(0.079, 0.0462, 0.022, 34e-4), 4e-4, { x: 0.0161, b: 0, cs: 2 }), sidePlate(capsuleOutline(0.062, 0.0375, 0.01, 3e-3), 4e-4, { x: 0.0161, b: 0, cs: 2 }));
    for (let i = 0; i < 5; i++) part.add(materials.steel, sidePlate(rectOutline(0.066 + i * 42e-4, 0.034, 0.0676 + i * 42e-4, 0.042), 6e-4, { x: 0.0163, b: 0 }));
  }, true), addPart("chamberRound", gunVec(0, SMG_BORE_Y, 0.123), (part) => {
    addCartridge(materials, part, 0, SMG_BORE_Y, 0.1136, 0.019, 49e-4, 0.0105), part.add(materials.steelBright, barrelRod(19e-4, 3e-4, { y: SMG_BORE_Y, u: 0.1134, seg: 8 }));
  }, true), setStatLabel("tube");
  let barrelMat = finishFor("metal", materials.steel), tubeEnd = SMG_HANDLE_U - SMG_HANDLE_PULL - 6e-3, z = SMG_HANDLE_U + 7e-3, k = 15;
  if (body.add(barrelMat, barrelRod(SMG_TUBE_R, tubeEnd - 0.168, { y: SMG_TUBE_Y, u: 0.168, seg: 20 }), barrelRod(SMG_TUBE_R, 0.334 - z, { y: SMG_TUBE_Y, u: z, seg: 20 })), detailed ? (body.add(barrelMat, sectionSlab(ringSector(SMG_TUBE_R, SMG_TUBE_R - 19e-4, SMG_HANDLE_ANGLE + k, SMG_HANDLE_ANGLE - k + 360), z - (tubeEnd + 0.013), { u: tubeEnd + 0.013, y: SMG_TUBE_Y, b: 0, soft: true })), body.add(barrelMat, sectionSlab(ringSector(SMG_TUBE_R, SMG_TUBE_R - 19e-4, SMG_HANDLE_ANGLE + k, SMG_HANDLE_ANGLE + radToDeg(SMG_HANDLE_LOCK) - k + 360), 0.013, { u: tubeEnd, y: SMG_TUBE_Y, b: 0, soft: true })), body.add(materials.black, barrelRod(SMG_TUBE_R - 21e-4, z - tubeEnd, { y: SMG_TUBE_Y, u: tubeEnd, seg: 14 })), body.add(materials.steel, barrelRod(52e-4, z - tubeEnd, { y: SMG_TUBE_Y, u: tubeEnd, seg: 10 })), body.add(barrelMat, turned([[0.334, SMG_TUBE_R], [0.3372, SMG_TUBE_R - 1e-3], [0.3385, SMG_TUBE_R - 36e-4], [0.3385, 1e-4]], { y: SMG_TUBE_Y, seg: 20 })), body.add(barrelMat, turned([[0.1655, SMG_TUBE_R + 42e-4], [0.172, SMG_TUBE_R + 42e-4], [0.1765, SMG_TUBE_R + 8e-4], [0.1765, SMG_TUBE_R - 1e-3]], { y: SMG_TUBE_Y, seg: 20 })), body.add(details.weld, turned([[0.1762, SMG_TUBE_R + 2e-4], [0.1772, SMG_TUBE_R + 12e-4], [0.1784, SMG_TUBE_R + 2e-4]], { y: SMG_TUBE_Y, seg: 20, crease: 1.4 }))) : body.add(barrelMat, barrelRod(SMG_TUBE_R, z - tubeEnd, { y: SMG_TUBE_Y, u: tubeEnd, seg: 20 })), addPart("chargingHandle", gunVec(0, SMG_TUBE_Y, SMG_HANDLE_U), (part) => {
    if (part.add(materials.steel, makeRadialPin(36e-4, 45e-4, 0.0215, SMG_HANDLE_ANGLE, SMG_HANDLE_U, 10)), part.add(materials.poly, makeRadialPin(66e-4, 0.019, 0.0385, SMG_HANDLE_ANGLE, SMG_HANDLE_U, 14)), detailed) {
      for (let ringStation of [0.0218, 0.0262, 0.0306, 0.035]) part.add(materials.poly, makeRadialPin(72e-4, ringStation, ringStation + 22e-4, SMG_HANDLE_ANGLE, SMG_HANDLE_U, 10));
      part.add(materials.poly, makeRadialPin(52e-4, 0.0385, 0.0402, SMG_HANDLE_ANGLE, SMG_HANDLE_U, 12)), part.add(materials.steel, makeRadialPin(52e-4, 0.0166, 0.019, SMG_HANDLE_ANGLE, SMG_HANDLE_U, 12));
    }
  }), setStatLabel("front"), body.add(materials.steel, turned([[0.15, 95e-4], [0.3, 95e-4], [0.3, 8e-3], [0.3355, 8e-3], [0.3355, 98e-4], [0.3495, 98e-4], [SMG_MUZZLE_U, 88e-4], [SMG_MUZZLE_U, 48e-4], [0.325, 48e-4]], { y: SMG_BORE_Y })), body.add(barrelMat, sidePlate([[0.3135, SMG_BORE_Y - 0.0118, 3e-3], [0.3345, SMG_BORE_Y - 0.0118, 3e-3], [0.3345, SMG_TUBE_Y + 4e-3], [0.3135, SMG_TUBE_Y + 4e-3]], 0.015, { b: 16e-4, bs: 2 })), body.add(barrelMat, turned([[0.3125, SMG_TUBE_R], [0.3135, SMG_TUBE_R + 24e-4], [0.3345, SMG_TUBE_R + 24e-4], [0.3355, SMG_TUBE_R]], { y: SMG_TUBE_Y, seg: 20 }), turned([[0.3125, 98e-4], [0.3135, 0.0122], [0.3345, 0.0122], [0.3355, 98e-4]], { y: SMG_BORE_Y, seg: 18 })), options.optic === "irons") body.add(barrelMat, sidePlate([[0.3128, SMG_TUBE_Y + 85e-4], [0.3352, SMG_TUBE_Y + 85e-4], [0.334, SMG_SIGHT_Y - 0.0122, 1e-3], [0.314, SMG_SIGHT_Y - 0.0122, 1e-3]], 0.013, { b: 1e-3 })), body.add(barrelMat, sectionSlab(circleOutline(0, 0, 0.0128, detailed ? 24 : 12), 0.0135, { u: 0.3172, y: SMG_SIGHT_Y, keepHoles: true, holes: [circleOutline(0, 0, 0.0106, detailed ? 20 : 12)], b: 9e-4, soft: true })), body.add(materials.steel, sidePlate([[0.3224, SMG_SIGHT_Y - 0.0116], [0.3262, SMG_SIGHT_Y - 0.0116], [0.3256, SMG_SIGHT_Y], [0.3231, SMG_SIGHT_Y]], 2e-3, { b: 3e-4 }));
  else if (body.add(barrelMat, sidePlate([[0.3128, SMG_TUBE_Y + 85e-4], [0.3352, SMG_TUBE_Y + 85e-4], [0.3338, SMG_TUBE_Y + 0.014, 15e-4], [0.3142, SMG_TUBE_Y + 0.014, 15e-4]], 0.013, { b: 1e-3 })), detailed) for (let station of [0.3185, 0.3295]) body.add(materials.steel, uprightPin(19e-4, 6e-4, { y: SMG_TUBE_Y + 0.0138, u: station, seg: 8 }));
  if (detailed) {
    if (body.add(materials.black, barrelRod(48e-4, 5e-4, { y: SMG_BORE_Y, u: 0.3252, seg: 10 })), options.muzzle !== "suppressor") for (let i = 0; i < 3; i++) body.add(materials.steel, tiltAbout(placeAt(sidePlate(rectOutline(0.3375, 94e-4, 0.344, 0.0121), 58e-4, { b: 6e-4 }), 0, SMG_BORE_Y, 0), i * 120 + 60, SMG_BORE_Y));
    body.add(materials.pin, crossPin(22e-4, 0.0162, { y: SMG_TUBE_Y + 5e-4, u: 0.319, seg: 8 }), crossPin(22e-4, 0.0162, { y: SMG_BORE_Y - 6e-3, u: 0.329, seg: 8 })), body.add(details.weld, turned([[0.3108, SMG_TUBE_R + 2e-4], [0.3118, SMG_TUBE_R + 11e-4], [0.3128, SMG_TUBE_R + 2e-4]], { y: SMG_TUBE_Y, seg: 20, crease: 1.4 }));
  }
  let slings = {}, addSlingLoop = (name, across, height, station, ringRadius = 82e-4) => {
    body.add(materials.pin, crossPin(26e-4, 52e-4, { x: across + 2e-3, y: height, u: station, seg: 8 }), crossPin(4e-3, 12e-4, { x: across - 1e-3, y: height, u: station, seg: 8 }));
    let ring = new THREE.TorusGeometry(ringRadius, 13e-4, detailed ? 5 : 4, detailed ? 14 : 8);
    if (ring.rotateY(Math.PI / 2), ring.translate(0, -ringRadius + 12e-4, 0), !detailed) {
      ring.translate(across, height, -station), body.add(materials.pin, normalizeGeometry(ring));
      return;
    }
    let group = new THREE.Group();
    group.name = "sling_" + name, group.position.copy(gunVec(across, height, station)), group.userData.keep = true, gun.add(group);
    let batch = createSmgBatcher();
    batch.add(materials.pin, normalizeGeometry(ring)), batch.build(group), slings[name] = group;
  };
  addSlingLoop("slingF", -0.0102, SMG_BORE_Y + 0.0105, 0.324, 74e-4), addSlingLoop("slingR", -(SMG_RECV_R * 1.05 + 3e-3), 0.0445, -0.0672, 9e-3), setStatLabel("muzzle");
  let muzzleStation = SMG_MUZZLE_U;
  if (addMount("muzzle", gunVec(0, SMG_BORE_Y, SMG_MUZZLE_U)), options.muzzle === "none") {
    if (detailed) {
      body.add(materials.steel, turned([[0.3452, 98e-4], [0.346, 0.0107], [0.3512, 0.0107], [0.352, 98e-4]], { y: SMG_BORE_Y, seg: 18 }));
      for (let i = 0; i < 18; i++) body.add(materials.steel, tiltAbout(placeAt(sidePlate(rectOutline(0.3464, 0.0104, 0.3508, 0.0111), 12e-4, { b: 0 }), 0, SMG_BORE_Y, 0), i * 20, SMG_BORE_Y));
    }
  } else {
    let device = buildMuzzle(options.muzzle, { caliber: "pistol" }), deviceRadius = device.radius ?? 0.0175;
    if (muzzleStation = SMG_MUZZLE_U + device.length, options.muzzle === "suppressor") {
      let rearRadius = Math.min(0.0152, device.rear ?? 0.0152);
      if (body.add(materials.steel, turned([[0.329, 0.01], [0.3305, rearRadius], [0.35, rearRadius], [0.3525, rearRadius - 16e-4], [0.3525, 0.01]], { y: SMG_BORE_Y, seg: 20 })), detailed) {
        for (let i = 0; i < 12; i++) body.add(materials.steel, tiltAbout(placeAt(sidePlate(rectOutline(0.3325, rearRadius - 4e-4, 0.344, rearRadius + 6e-4), 26e-4, { b: 0 }), 0, SMG_BORE_Y, 0), i * 30, SMG_BORE_Y));
        for (let i = 0; i < 3; i++) body.add(materials.black, tiltAbout(placeAt(sidePlate(rectOutline(0.3455, rearRadius - 5e-5, 0.3505, rearRadius + 2e-4), 52e-4, { b: 0 }), 0, SMG_BORE_Y, 0), i * 120 + 60, SMG_BORE_Y));
      }
    }
    if (detailed) { mountAttachment(device, mountNodes.muzzle); attached.muzzle = device; }
    else if (options.muzzle === "suppressor") {
      let start = SMG_MUZZLE_U, end = muzzleStation, material = finishFor("metal", materials.steel);
      body.add(material, makeLatheSolid([[start - 2e-3, deviceRadius * 0.56], [start + 2e-3, deviceRadius * 0.78], [start + 0.016, deviceRadius * 0.78], [start + 0.018, deviceRadius], [start + 0.046, deviceRadius], [start + 0.047, deviceRadius * 0.93], [start + 0.05, deviceRadius * 0.93], [start + 0.051, deviceRadius], [end - 0.03, deviceRadius], [end - 0.029, deviceRadius * 0.93], [end - 0.026, deviceRadius * 0.93], [end - 0.025, deviceRadius], [end - 4e-3, deviceRadius], [end, deviceRadius * 0.84], [end, deviceRadius * 0.42], [end - 0.01, deviceRadius * 0.3]], { y: SMG_BORE_Y, seg: 12 })), body.add(materials.black, makeBoreCylinder(deviceRadius * 0.3, 5e-4, { y: SMG_BORE_Y, u: end - 0.01, seg: 8 }));
    } else {
      let start = SMG_MUZZLE_U, end = muzzleStation;
      body.add(finishFor("metal", materials.steel), makeLatheSolid([[start, deviceRadius * 0.8], [start + 3e-3, deviceRadius], [end - 3e-3, deviceRadius], [end, deviceRadius * 0.86], [end, 56e-4], [end - 0.012, 56e-4]], { y: SMG_BORE_Y, seg: 10 }));
      for (let row = 0; row < 3; row++) for (let angle of [62, 118]) {
        let port = makeProfileSolid(rectOutline(start + 8e-3 + row * 0.011, -26e-4, start + 0.014 + row * 0.011, 26e-4), 6e-4, { x: deviceRadius + 1e-4, b: 0 });
        port.rotateZ(toRadians(angle)), port.translate(0, SMG_BORE_Y, 0), body.add(materials.black, port);
      }
    }
    volumes.muzzle = cylinderField([0, SMG_BORE_Y, -SMG_MUZZLE_U], [0, SMG_BORE_Y, -muzzleStation], deviceRadius + 5e-4, 2e-3);
  }
  anchors.muzzle = gunVec(0, SMG_BORE_Y, muzzleStation), setStatLabel("handguard");
  let guardMat = lowerMat, panelWidth = 2 * SMG_GUARD_R * Math.tan(Math.PI / 8) + 22e-4;
  if (detailed) {
    let addPanel = (angle, holes, end = SMG_GUARD_FRONT - 4e-3) => {
      let panel = sidePlate(rectOutline(SMG_GUARD_REAR + 8e-3, -panelWidth / 2, end, panelWidth / 2), SMG_GUARD_WALL, { x: SMG_GUARD_R - SMG_GUARD_WALL / 2, b: 7e-4, cs: 2, holes: holes });
      return panel.rotateZ(toRadians(angle)), panel.translate(0, SMG_BORE_Y, 0), panel;
    }, longSlots = [capsuleOutline(0.213, 0, 0.032, 7e-3), capsuleOutline(0.265, 0, 0.032, 7e-3)], shortSlots = Array.from({ length: 6 }, (_, i) => capsuleOutline(0.1965 + i * 0.0186, 12e-4, 0.0115, 44e-4));
    for (let angle of [0, 180, 270]) body.add(guardMat, addPanel(angle, longSlots));
    for (let angle of [45, 135]) body.add(guardMat, addPanel(angle, shortSlots));
    for (let angle of [225, 315]) {
      body.add(guardMat, addPanel(angle, null));
      let cover = sidePlate(rectOutline(SMG_GUARD_REAR + 0.02, -7e-3, SMG_GUARD_FRONT - 0.018, 7e-3, 3e-3), 9e-4, { x: SMG_GUARD_R + 3e-4, b: 4e-4, cs: 2 });
      cover.rotateZ(toRadians(angle)), cover.translate(0, SMG_BORE_Y, 0), body.add(gripMat, cover);
    }
    body.add(guardMat, sectionSlab(octagonOutline(SMG_GUARD_R + 1e-3), 0.0125, { u: SMG_GUARD_REAR - 2e-3, y: SMG_BORE_Y, holes: [circleOutline(0, 0, 0.0104)], b: 1e-3 })), body.add(guardMat, sectionSlab(octagonOutline(SMG_GUARD_R + 7e-4), 52e-4, { u: SMG_GUARD_FRONT - 57e-4, y: SMG_BORE_Y, holes: [circleOutline(0, 0, 0.01)], b: 8e-4 }));
    for (let side of [-1, 1]) body.add(materials.steel, crossPin(3e-3, 14e-4, { x: side * (SMG_GUARD_R + 11e-4), y: SMG_BORE_Y - 5e-4, u: SMG_GUARD_REAR + 4e-3, seg: 10 }), crossPin(16e-4, 18e-4, { x: side * (SMG_GUARD_R + 11e-4), y: SMG_BORE_Y - 5e-4, u: SMG_GUARD_REAR + 4e-3, seg: 6 }));
    body.add(materials.alu, barrelRod(0.0145, SMG_GUARD_FRONT - SMG_GUARD_REAR - 0.022, { y: SMG_BORE_Y, u: SMG_GUARD_REAR + 0.011, seg: 12, open: true }));
  } else body.add(guardMat, sectionSlab(octagonOutline(SMG_GUARD_R), SMG_GUARD_FRONT - SMG_GUARD_REAR, { u: SMG_GUARD_REAR, y: SMG_BORE_Y, b: 0 }));
  if (options.underbarrel !== "laser" && (body.add(guardMat, sidePlate([[0.289, SMG_BORE_Y - SMG_GUARD_R + 6e-4], [0.3035, SMG_BORE_Y - SMG_GUARD_R + 6e-4], [0.305, SMG_BORE_Y - SMG_GUARD_R - 66e-4, 3e-3], [0.296, SMG_BORE_Y - SMG_GUARD_R - 66e-4, 3e-3]], 0.018, { b: 22e-4, bs: 2, soft: true })), volumes.handstop = boxField([0, SMG_BORE_Y - SMG_GUARD_R - 3e-3, -0.2975], [9e-3, 36e-4, 75e-4], 2e-3)), setStatLabel("under"), options.underbarrel !== "none") {
    let mountStation = SMG_UNDER_U[options.underbarrel] ?? 0.24, railY = SMG_BORE_Y - SMG_GUARD_R, mount = addMount("underbarrel", gunVec(0, SMG_UNDER_Y, mountStation)), mountPos = mount.position;
    {
      let rail = detailed ? makeRailSection(mountStation - 0.027, mountStation + 0.027, 0) : sidePlate(rectOutline(mountStation - 0.027, 0, mountStation + 0.027, 75e-4), 0.0206, { b: 0 });
      rail.rotateZ(Math.PI), rail.translate(0, railY + 5e-4, 0), body.add(materials.alu, rail);
    }
    if (detailed) for (let offset of [-0.019, 0.019]) body.add(materials.steel, uprightPin(26e-4, 12e-4, { y: railY - 1e-3, u: mountStation + offset, x: 0, seg: 6 }));
    let device = buildUnderbarrel(options.underbarrel, { mount: "rail" }), bounds = boundsOf(device), drop = device.drop ?? -bounds.min.y;
    if (device.laser && (anchors.laser = device.laser.clone().add(mountPos)), device.grip) {
      volumes.vgrip = offsetField(device.grip, mountPos.x, mountPos.y, mountPos.z);
      let hold = device.grip.hold;
      hold && (supportHold = { at: vec3(hold.at[0], hold.at[1], hold.at[2]).add(mountPos), fingers: vec3(hold.fingers[0], hold.fingers[1], hold.fingers[2]), palm: vec3(hold.palm[0], hold.palm[1], hold.palm[2]) });
    } else volumes.under = boxAround(bounds, mountPos);
    if (detailed) { mountAttachment(device, mount); attached.underbarrel = device; }
    else if (device.grip) {
      let material = finishFor("furniture", materials.grip), neckY = SMG_UNDER_Y - 0.012, gripEnd = SMG_UNDER_Y - drop;
      body.add(material, makeProfileSolid([[mountStation - 0.022, SMG_UNDER_Y], [mountStation + 0.022, SMG_UNDER_Y], [mountStation + 0.02, neckY, 3e-3], [mountStation - 0.02, neckY, 3e-3]], 0.032, { b: 16e-4 })), body.add(materials.pin, makeCrossCylinder(65e-4, 5e-3, { x: -0.0185, y: SMG_UNDER_Y - 65e-4, u: mountStation, seg: 8 }));
      let geometry = new THREE.LatheGeometry([[0.0146, 0], [0.0128, 6e-3], [0.0138, 0.022], [0.0152, 0.044], [0.0146, 0.064], [0.0158, neckY - gripEnd - 6e-3], [0.015, neckY - gripEnd], [1e-4, neckY - gripEnd]].map(([radius, height]) => new THREE.Vector2(radius, -height)).reverse(), 10);
      geometry.scale(0.98, 1, 1.26), geometry.rotateX(0.035), geometry.translate(0, neckY, -(mountStation - 1e-3)), body.add(material, normalizeGeometry(geometry));
    } else {
      let material = finishFor("metal", materials.aluLt), rear = -(bounds.max.z + mountPos.z), front = -(bounds.min.z + mountPos.z), topY = SMG_UNDER_Y - 6e-3, bottomY = bounds.min.y + mountPos.y, width = Math.min(0.04, bounds.max.x - bounds.min.x);
      body.add(material, makeProfileSolid([[rear, topY, 2e-3], [front, topY, 2e-3], [front, bottomY + 4e-3], [front - 4e-3, bottomY], [rear + 6e-3, bottomY], [rear, bottomY + 6e-3]], width, { b: 3e-3 })), body.add(material, makeProfileSolid(rectOutline(mountStation - 0.02, topY, mountStation + 0.02, SMG_UNDER_Y, 1e-3), 0.026, { b: 0 })), body.add(materials.pin, makeBoreCylinder(62e-4, 3e-3, { x: -9e-3, y: (topY + bottomY) / 2 - 1e-3, u: front - 5e-4, seg: 8 }), makeBoreCylinder(45e-4, 3e-3, { x: 8e-3, y: (topY + bottomY) / 2 - 1e-3, u: front - 5e-4, seg: 8 }), makeCrossCylinder(55e-4, 4e-3, { x: width / 2 + 15e-4, y: (topY + bottomY) / 2, u: mountStation + 4e-3, seg: 8 }));
    }
    volumes.urail = boxField([0, railY - 36e-4, -mountStation], [0.0103, 4e-3, 0.027], 6e-4);
  } else addMount("underbarrel", gunVec(0, SMG_BORE_Y - SMG_GUARD_R, 0.24));
  if (setStatLabel("housing"), body.add(lowerMat, sidePlate(SMG_HOUSING_OUTLINE, 0.033, { b: 16e-4, bs: 2 })), body.add(gripMat, sidePlate(SMG_GRIP_OUTLINE, 0.033, { b: 45e-4, bs: 2, cs: 3, soft: true })), body.add(lowerMat, sidePlate(SMG_GUARD_PATH, 0.014, { b: 11e-4, bs: 2, soft: true })), detailed) {
    for (let side of [-1, 1]) body.add(lowerMat, sidePlate([[-0.05, 0.01, 2e-3], [0.086, 0.0145, 2e-3], [0.086, 0.0165, 1e-3], [-0.05, 0.0165, 1e-3]], 1e-3, { x: side * 0.0166, b: 4e-4 })), body.add(materials.pin, crossPin(34e-4, 12e-4, { x: side * 0.0168, y: 0.0115, u: -0.049, seg: 10 }), crossPin(34e-4, 12e-4, { x: side * 0.0168, y: 0.0125, u: 0.0735, seg: 10 })), body.add(materials.pin, crossPin(17e-4, 8e-4, { x: side * 0.0167, y: -35e-4, u: 0.06, seg: 6 }), crossPin(17e-4, 8e-4, { x: side * 0.0167, y: 5e-4, u: 0.038, seg: 6 }));
    body.add(lowerMat, sidePlate([[0.012, -0.102, 3e-3], [-0.0395, -0.098, 4e-3], [-0.0405, -0.101, 2e-3], [0.0112, -0.105, 2e-3]], 0.03, { b: 14e-4, bs: 2 })), body.add(details.mark, makeSmgDecal("safe", 72e-4, 54e-4, -0.01665, 0.0118, 0.052, -1), makeSmgDecal("semi", 72e-4, 54e-4, -0.01665, 4e-3, 0.0525, -1), makeSmgDecal("auto", 0.011, 5e-3, -0.01665, -4e-3, 0.052, -1)), body.add(details.mark, makeSmgDecal("dot", 22e-4, 22e-4, 0.01665, 0.0118, 0.04, 1), makeSmgDecal("cal", 0.015, 33e-4, 0.01665, 8e-3, 5e-3, 1));
  }
  if (addPart("trigger", gunVec(0, -0.011, 0.066), (part) => {
    part.add(materials.steel, sidePlate(SMG_TRIGGER_PATH, 66e-4, { b: 13e-4, bs: 2, soft: true }));
  }), addPart("selector", gunVec(-0.0165, 8e-3, 0.02), (part) => {
    part.add(materials.steel, crossPin(55e-4, 3e-3, { x: -0.0172, y: 8e-3, u: 0.02, seg: 14 }), sidePlate([[0.016, 55e-4, 1e-3], [0.04, 9e-3, 15e-4], [0.04, 0.0125, 15e-4], [0.016, 0.0105, 1e-3]], 3e-3, { x: -0.0195, b: 1e-3 }));
    for (let i = 0; i < 3; i++) part.add(materials.steel, sidePlate(rectOutline(0.032 + i * 26e-4, 86e-4, 0.0332 + i * 26e-4, 0.0122), 8e-4, { x: -0.0212, b: 0 }));
    part.add(materials.steel, crossPin(46e-4, 22e-4, { x: 0.017, y: 8e-3, u: 0.02, seg: 12 }), sidePlate(rectOutline(0.0205, 74e-4, 0.0262, 86e-4, 4e-4), 6e-4, { x: 0.0183, b: 2e-4 }));
  }, true), setStatLabel("well"), detailed) {
    body.add(receiverMat, sidePlate(SMG_WELL_OPEN, 0.0292, { b: 12e-4 }));
    for (let side of [-1, 1]) body.add(receiverMat, sidePlate(SMG_WELL_TOP, 22e-4, { x: side * 0.0154, b: 1e-3 }));
    for (let side of [-1, 1]) body.add(receiverMat, sidePlate([[0.098, -0.0343], [0.135, -0.0305], [0.135, 0.0128], [0.098, 0.0128]], 32e-4, { x: side * 0.013, b: 3e-4 })), body.add(materials.black, sidePlate(rectOutline(0.0986, -0.012, 0.1344, 0.0122), 2e-4, { x: side * 0.01135, b: 0 })), body.add(receiverMat, sidePlate(rectOutline(0.104, -0.01, 0.1085, 0.0105, 16e-4), 1e-3, { x: side * 0.0167, b: 4e-4, cs: 2 }), sidePlate(rectOutline(0.124, -9e-3, 0.1285, 0.0105, 16e-4), 1e-3, { x: side * 0.0167, b: 4e-4, cs: 2 })), body.add(receiverMat, sidePlate([[0.0983, -0.0345], [0.1347, -0.0307], [0.1347, -0.0282], [0.0983, -0.032]], 12e-4, { x: side * 0.0119, b: 5e-4 }));
    body.add(materials.black, sidePlate(rectOutline(0.0986, 0.0118, 0.1344, 0.0124), 0.0228, { b: 0 })), body.add(materials.black, sectionSlab(rectOutline(-0.0113, -0.012, 0.0113, 0.0122), 2e-4, { u: 0.0985, b: 0 }), sectionSlab(rectOutline(-0.0113, -0.012, 0.0113, 0.0122), 2e-4, { u: 0.1343, b: 0 }));
    for (let i = 0; i < 4; i++) body.add(receiverMat, sidePlate(rectOutline(0.1392, -0.024 + i * 8e-3, 0.1404, -0.0205 + i * 8e-3), 0.02, { b: 0 }));
  } else body.add(receiverMat, sidePlate(SMG_WELL_OUTLINE, 0.0292, { b: 0 }), sidePlate(SMG_WELL_TOP, 0.033, { b: 0 }));
  if (options.magazine === "fast") {
    for (let side of [-1, 1]) body.add(lowerMat, sidePlate([[0.101, -0.02, 2e-3], [0.1405, -0.017, 2e-3], [0.143, -0.0368, 2e-3], [0.101, -0.0408, 2e-3]], 34e-4, { x: side * 0.0162, b: 12e-4 }));
    body.add(lowerMat, sidePlate([[0.1385, -0.016, 1e-3], [0.144, -0.016, 2e-3], [0.1462, -0.037, 2e-3], [0.1392, -0.0372, 1e-3]], 0.0358, { b: 14e-4 })), volumes.funnel = boxField([0, -0.0285, -0.1235], [0.0179, 0.012, 0.0228], 15e-4);
  }
  addPart("magPaddle", gunVec(0, -0.0362, 0.0958), (part) => {
    if (part.add(materials.steel, sidePlate(SMG_PADDLE_OUTLINE, 0.015, { b: 12e-4, bs: 2 }), crossPin(2e-3, 0.02, { y: -0.0362, u: 0.0958, seg: 8 })), detailed) for (let i = 0; i < 4; i++) part.add(materials.steel, sidePlate(rectOutline(0.0872 + i * 2e-4, -0.069 + i * 22e-4, 0.0886 + i * 1e-3, -0.068 + i * 22e-4), 0.013, { b: 0 }));
  }), addPart("magButton", gunVec(0.0165, 0.0105, 0.086), (part) => {
    part.add(materials.steel, crossPin(42e-4, 34e-4, { x: 0.0172, y: 0.0105, u: 0.086, seg: 14 }));
    for (let i = 0; i < 3; i++) part.add(materials.steel, sidePlate(rectOutline(0.0838 + i * 18e-4, 77e-4, 0.0846 + i * 18e-4, 0.0133), 4e-4, { x: 0.0191, b: 0 }));
  }, true), detailed && body.add(lowerMat, sidePlate(rectOutline(0.0795, 4e-3, 0.0925, 0.017, 3e-3), 12e-4, { x: 0.0168, b: 5e-4, holes: [circleOutline(0.086, 0.0105, 47e-4, 12)] })), setStatLabel("mag");
  let magKind = options.magazine, backOutline = getGripBackOutline(magKind), baseOutline = getGripBaseOutline(magKind), baseFrame = getGripFrame(magKind), bottomHeight = SMG_MAG_BOTTOM[magKind], magPivot = gunVec(0, SMG_WELL_Y, SMG_MAG_U), framePoint = (across, along) => [baseFrame.o[0] + baseFrame.n[0] * across + baseFrame.t[0] * along, baseFrame.o[1] + baseFrame.n[1] * across + baseFrame.t[1] * along], witnessHeights = (magKind === "ext" ? [-0.064, -0.104, -0.144, -0.184] : [-0.062, -0.094, -0.126]).filter((height) => height > bottomHeight + 0.022), backNormal = (height) => {
    let slope = 2 * SMG_MAG_CURVE * Math.max(0, SMG_CURVE_TOP - height), length = Math.hypot(slope, 1);
    return vec3(0, -slope / length, 1 / length);
  }, makeMagLabel = (name, width, height) => {
    let cell = details.mark.userData.cells[name], geometry = new THREE.PlaneGeometry(width, height), uvs = geometry.attributes.uv;
    for (let i = 0; i < uvs.count; i++) uvs.setXY(i, cell[0] + uvs.getX(i) * (cell[2] - cell[0]), cell[1] + uvs.getY(i) * (cell[3] - cell[1]));
    return geometry;
  }, magGroup = addPart("mag", magPivot, (part) => {
    let baseMat = magKind === "fast" ? lowerMat : magMat;
    if (detailed) {
      let shell = buildGripShell(bottomHeight), capDepth = (SMG_MAG_DEPTH + 52e-4) / 2;
      part.add(magMat, shell.body, shell.rim), part.add(materials.black, shell.cavity), part.add(magMat, sidePlate([framePoint(-SMG_MAG_DEPTH / 2 - 7e-4, -48e-4), framePoint(SMG_MAG_DEPTH / 2 + 7e-4, -48e-4), framePoint(SMG_MAG_DEPTH / 2 + 7e-4, -8e-4), framePoint(-SMG_MAG_DEPTH / 2 - 7e-4, -8e-4)], SMG_MAG_WIDTH + 14e-4, { b: 5e-4 })), part.add(baseMat, sidePlate([[...framePoint(-capDepth, -1e-3), 8e-4], [...framePoint(capDepth, -1e-3), 8e-4], [...framePoint(capDepth + 4e-4, 16e-4), 16e-4], [...framePoint(capDepth - 16e-4, 42e-4), 14e-4], [...framePoint(-capDepth + 12e-4, 42e-4), 14e-4], [...framePoint(-capDepth - 4e-4, 16e-4), 16e-4]], SMG_MAG_WIDTH + 34e-4, { b: 14e-4, bs: 2, soft: true }));
      {
        let corner = framePoint(45e-4, 42e-4), normal = vec3(0, baseFrame.t[1], -baseFrame.t[0]), position = gunVec(0, corner[1], corner[0]);
        part.add(materials.black, makeOrientedDisc(32e-4, position, normal, 8e-5)), part.add(materials.pin, makeOrientedDisc(25e-4, position, normal, 16e-5, 12));
      }
      part.add(materials.black, sidePlate(rectOutline(SMG_MAG_U - SMG_MAG_DEPTH / 2 - 22e-5, -0.0102, SMG_MAG_U - SMG_MAG_DEPTH / 2 + 3e-4, -58e-4), 74e-4, { b: 0 })), witnessHeights.forEach((height, index) => {
        let normal = backNormal(height), point = gripBackPoint(1e-3, -SMG_MAG_DEPTH / 2, height);
        part.add(materials.pin, makeOrientedDisc(24e-4, point, normal, 6e-5)), part.add(materials.black, makeOrientedDisc(185e-5, point, normal, 12e-5));
        for (let side of [-1, 1]) {
          let point = gripBackPoint(side * SMG_MAG_WIDTH / 2, 0, height), normal = vec3(side, 0, 0);
          part.add(materials.pin, makeOrientedDisc(24e-4, point, normal, 6e-5)), part.add(materials.black, makeOrientedDisc(185e-5, point, normal, 12e-5));
        }
        let label = makeMagLabel("w" + (index + 1) * 10, 4e-3, 29e-4), labelPoint = gripBackPoint(61e-4, -SMG_MAG_DEPTH / 2, height).addScaledVector(normal, 25e-5);
        label.rotateX(gripTilt(height)), label.translate(labelPoint.x, labelPoint.y, labelPoint.z), part.add(details.mark, normalizeGeometry(label));
      });
      for (let [name, width, height, across] of [[magKind === "ext" ? "n48" : "n32", 56e-4, 39e-4, 0.0108], ["cal", 0.015, 33e-4, -36e-4]]) {
        let labelHeight = bottomHeight + 7e-3, label = makeMagLabel(name, width, height), point = gripBackPoint(-SMG_MAG_WIDTH / 2 - 2e-4, across, labelHeight);
        label.rotateY(-Math.PI / 2), label.rotateX(gripTilt(labelHeight)), label.translate(point.x, point.y, point.z), part.add(details.mark, normalizeGeometry(label));
      }
      for (let side of [-1, 1]) part.add(magMat, sectionSlab([[side * 0.0106, 0.0116], [side * 0.0106, 0.0156, 3e-3], [side * 72e-4, 0.0186, 12e-4], [side * 56e-4, 0.0181], [side * 6e-3, 0.0171, 6e-4], [side * 94e-4, 0.015, 24e-4], [side * 97e-4, 0.0116]], 0.0152, { u: SMG_MAG_U - 0.0168, b: 4e-4, cs: 3 })), part.add(magMat, sectionSlab([[side * 0.0106, 0.0116], [side * 0.0106, 0.0149, 26e-4], [side * 84e-4, 0.0171, 1e-3], [side * 73e-4, 0.0166], [side * 76e-4, 0.0158, 5e-4], [side * 95e-4, 0.0141, 18e-4], [side * 97e-4, 0.0116]], 0.0112, { u: SMG_MAG_U - 16e-4, b: 4e-4, cs: 3 }));
      part.add(magMat, sidePlate(rectOutline(SMG_MAG_U - 0.017, 0.0114, SMG_MAG_U - 0.0142, 0.0176, 8e-4), SMG_MAG_WIDTH - 24e-4, { b: 6e-4 }));
    } else part.add(magMat, sidePlate(backOutline, SMG_MAG_WIDTH, { b: 16e-4, bs: 2, soft: true })), part.add(baseMat, sidePlate(baseOutline, SMG_MAG_WIDTH + 34e-4, { b: 14e-4, bs: 2 }));
    if (magKind === "fast") {
      part.add(materials.rubber, sidePlate([[...framePoint(-0.015, 35e-4), 3e-3], [...framePoint(0.015, 35e-4), 3e-3], [...framePoint(0.0125, 0.033), 9e-3], [...framePoint(-0.0125, 0.033), 9e-3]], 0.012, { b: 26e-4, bs: 2, soft: true, keepHoles: true, holes: [[[...framePoint(-85e-4, 0.01), 3e-3], [...framePoint(85e-4, 0.01), 3e-3], [...framePoint(7e-3, 0.0265), 5e-3], [...framePoint(-7e-3, 0.0265), 5e-3]]] }));
      let bandHeight = bottomHeight + 0.03;
      if (part.add(lowerMat, sidePlate(strokeOutline(backStrapPoints(bandHeight - 0.011, bandHeight + 4e-3, 4e-3), SMG_MAG_DEPTH + 4e-3), SMG_MAG_WIDTH + 46e-4, { b: 14e-4, bs: 2 })), detailed) for (let side of [-1, 1]) part.add(materials.steel, crossPin(22e-4, 12e-4, { x: side * (SMG_MAG_WIDTH / 2 + 26e-4), y: bandHeight - 35e-4, u: smgMagCentreAt(bandHeight - 35e-4) + 0.01, seg: 6 }), crossPin(22e-4, 12e-4, { x: side * (SMG_MAG_WIDTH / 2 + 26e-4), y: bandHeight - 35e-4, u: smgMagCentreAt(bandHeight - 35e-4) - 0.01, seg: 6 }));
    }
  });
  if (detailed) {
    let magIn = new THREE.Group();
    for (magIn.name = "magIn", magIn.userData.keep = true; magGroup.children.length; ) magIn.add(magGroup.children[0]);
    magGroup.add(magIn), slings.magIn = magIn;
    let rounds = new THREE.Group();
    rounds.name = "magRounds", rounds.userData.keep = true, rounds.userData.rest = new THREE.Vector3(), magIn.add(rounds), parts.magRounds = rounds;
    let batch = createSmgBatcher();
    addSmgCartridge(materials, batch, 26e-4, 0.0142, SMG_MAG_U - 0.0152), addSmgCartridge(materials, batch, -26e-4, 98e-4, SMG_MAG_U - 0.0152);
    for (let height of witnessHeights) {
      batch.add(materials.brass, makeOrientedDisc(175e-5, gripBackPoint(1e-3, -SMG_MAG_DEPTH / 2, height), backNormal(height), 18e-5, 10));
      for (let side of [-1, 1]) batch.add(materials.brass, makeOrientedDisc(175e-5, gripBackPoint(side * SMG_MAG_WIDTH / 2, 0, height), vec3(side, 0, 0), 18e-5, 10));
    }
    batch.build(rounds, magPivot);
    let follower = new THREE.Group();
    follower.name = "magFollower", follower.userData.keep = true, follower.userData.rest = new THREE.Vector3(), follower.userData.hidden = true, follower.visible = false, magIn.add(follower), parts.magFollower = follower;
    let followerBatch = createSmgBatcher();
    followerBatch.add(details.orange, sidePlate([[SMG_MAG_U - 0.015, 8e-3], [SMG_MAG_U + 0.0152, 8e-3], [SMG_MAG_U + 0.0152, 0.012, 1e-3], [SMG_MAG_U + 5e-3, 0.0144, 2e-3], [SMG_MAG_U - 0.015, 0.0156, 1e-3]], SMG_MAG_WIDTH - 52e-4, { b: 8e-4 })), followerBatch.add(details.orange, barrelRod(4e-3, 0.02, { x: 28e-4, y: 0.013, u: SMG_MAG_U - 0.0142, seg: 12 })), followerBatch.build(follower, magPivot);
  }
  setStatLabel("stock");
  let stockBatch = detailed ? createSmgBatcher() : body, stockPivot = gunVec(0, 0.031, -0.066);
  if (options.stock === "light") stockBatch.add(lowerMat, sidePlate(SMG_LIGHT_STOCK, 0.014, { b: 3e-3, bs: 2, soft: true, keepHoles: true, holes: [SMG_LIGHT_STOCK_HOLE] })), stockBatch.add(materials.rubber, sidePlate([[-0.188, 0.0655, 3e-3], [-0.194, 0.061, 3e-3], [-0.1958, -0.03, 4e-3], [-0.1905, -0.035, 3e-3]], 0.02, { b: 3e-3, bs: 2, soft: true })), body.add(materials.steel, crossPin(34e-4, 0.017, { y: 0.044, u: -0.076, seg: 8 })), volumes.stock = profileField(stripFlags(SMG_LIGHT_STOCK), 0.014, { r: 3e-3 });
  else {
    for (let side of [-1, 1]) stockBatch.add(materials.steel, barrelRod(42e-4, 0.19, { x: side * 0.0222, y: 0.031, u: -0.17, seg: 8 })), body.add(receiverMat, sidePlate(rectOutline(-0.058, 0.0245, 0.026, 0.0375, 3e-3), 4e-3, { x: side * 0.0206, b: 12e-4 })), detailed && stockBatch.add(materials.steel, barrelRod(48e-4, 3e-3, { x: side * 0.0222, y: 0.031, u: 0.0185, seg: 8 }));
    if (body.add(receiverMat, sidePlate(rectOutline(-0.0745, 0.024, -0.0605, 0.038, 2e-3), 0.054, { b: 14e-4 })), stockBatch.add(materials.steel, sidePlate(rectOutline(-0.1725, 0.0235, -0.16, 0.0385, 3e-3), 0.053, { b: 16e-4 })), stockBatch.add(lowerMat, sidePlate(SMG_BUTT_OUTLINE, 0.046, { b: 6e-3, bs: 2, cs: 3, soft: true })), detailed) {
      for (let i = 0; i < 6; i++) stockBatch.add(materials.rubber, sidePlate(rectOutline(-0.1846, -0.04 + i * 0.017, -0.1826, -0.032 + i * 0.017), 0.036, { b: 0 }));
      body.add(materials.steel, sidePlate([[-0.0745, 0.0252], [-0.0745, 0.0372], [-0.0768, 0.0366, 1e-3], [-0.0792, 0.0282, 15e-4], [-0.0786, 0.0252, 1e-3]], 0.013, { x: 0, b: 12e-4, bs: 2 }));
      for (let i = 0; i < 4; i++) body.add(materials.steel, sidePlate(rectOutline(-0.0796 + i * 65e-5, 0.0276 + i * 21e-4, -0.0786 + i * 65e-5, 0.0288 + i * 21e-4), 0.0118, { x: 0, b: 0 }));
      body.add(materials.pin, crossPin(15e-4, 0.015, { y: 0.0358, u: -0.0756, seg: 6 }));
    }
    volumes.stock = unionField(cylinderField([0.0222, 0.031, 0.17], [0.0222, 0.031, -0.02], 42e-4), cylinderField([-0.0222, 0.031, 0.17], [-0.0222, 0.031, -0.02], 42e-4), profileField(stripFlags(SMG_BUTT_OUTLINE), 0.046, { r: 6e-3 }));
  }
  if (detailed) {
    let stockGroup = new THREE.Group();
    stockGroup.name = "stock", stockGroup.position.copy(stockPivot), stockGroup.userData.keep = true, gun.add(stockGroup), stockBatch.build(stockGroup, stockPivot), slings.stock = stockGroup;
  }
  if (setStatLabel("sights"), options.optic === "irons") {
    body.add(materials.steel, sidePlate([[SMG_REAR_SIGHT_U - 0.021, SMG_RECV_TOP - 3e-3], [SMG_REAR_SIGHT_U + 0.019, SMG_RECV_TOP - 3e-3], [SMG_REAR_SIGHT_U + 0.017, SMG_RECV_TOP + 6e-3, 2e-3], [SMG_REAR_SIGHT_U - 0.019, SMG_RECV_TOP + 6e-3, 2e-3]], 0.022, { b: 12e-4 }));
    let turretBase = SMG_RECV_TOP + 6e-3, drumBottom = SMG_SIGHT_Y - 85e-4, drumTop = SMG_SIGHT_Y + 85e-4, drumRadius = 98e-4;
    if (body.add(materials.steel, uprightPin(drumRadius + 8e-4, drumBottom - turretBase, { y: turretBase, u: SMG_REAR_SIGHT_U, seg: 24 }), uprightPin(drumRadius + 6e-4, 34e-4, { y: drumTop, u: SMG_REAR_SIGHT_U, seg: 24, r2: drumRadius - 8e-4 })), detailed) {
      let shroud = makeSlottedShroud(drumRadius, drumRadius - 19e-4, drumBottom, drumTop, SMG_SIGHT_Y, [54e-4, 36e-4, 62e-4, 3e-3]);
      body.add(materials.steel, placeAt(shroud.wall, 0, 0, SMG_REAR_SIGHT_U)), body.add(materials.black, placeAt(shroud.liner, 0, 0, SMG_REAR_SIGHT_U));
      for (let i = 0; i < 20; i++) {
        let tooth = sidePlate(rectOutline(-6e-4, drumTop + 5e-4, 6e-4, drumTop + 3e-3), 8e-4, { x: drumRadius + 6e-4, b: 0 });
        tooth.rotateY(toRadians(i * 18)), tooth.translate(0, 0, -SMG_REAR_SIGHT_U), body.add(materials.steel, tooth);
      }
      body.add(materials.steel, uprightPin(3e-3, 1e-3, { y: drumTop + 32e-4, u: SMG_REAR_SIGHT_U, seg: 10 }));
      {
        let cell = details.mark.userData.cells.drum, cellWidth = (cell[2] - cell[0]) / 4;
        for (let i = 0; i < 4; i++) {
          let geometry = new THREE.PlaneGeometry(21e-4, 26e-4), uvs = geometry.attributes.uv;
          for (let at = 0; at < uvs.count; at++) uvs.setXY(at, cell[0] + cellWidth * (i + 0.02 + uvs.getX(at) * 0.52), cell[1] + uvs.getY(at) * (cell[3] - cell[1]));
          geometry.translate(0, SMG_SIGHT_Y + 68e-4, drumRadius + 22e-5), geometry.rotateY(-i * Math.PI / 2), geometry.translate(0, 0, -SMG_REAR_SIGHT_U), body.add(details.mark, normalizeGeometry(geometry));
        }
      }
      body.add(materials.white, sectionSlab(rectOutline(-4e-4, SMG_RECV_TOP + 12e-4, 4e-4, SMG_RECV_TOP + 5e-3), 4e-4, { u: SMG_REAR_SIGHT_U - 0.0204, b: 0 })), body.add(materials.steel, crossPin(3e-3, 4e-3, { x: 0.0125, y: SMG_RECV_TOP + 2e-3, u: SMG_REAR_SIGHT_U, seg: 10 }), crossPin(16e-4, 5e-3, { x: 0.0128, y: SMG_RECV_TOP + 2e-3, u: SMG_REAR_SIGHT_U, seg: 6 })), body.add(materials.white, sidePlate(rectOutline(SMG_REAR_SIGHT_U - 96e-4, SMG_RECV_TOP + 1e-3, SMG_REAR_SIGHT_U - 86e-4, SMG_RECV_TOP + 46e-4), 6e-4, { x: -0.0111, b: 0 }));
      for (let side of [-1, 1]) body.add(materials.steel, sidePlate(rectOutline(SMG_REAR_SIGHT_U - 0.0185, SMG_RECV_TOP + 0, SMG_REAR_SIGHT_U - 0.0125, SMG_RECV_TOP + 85e-4, 15e-4), 3e-3, { x: side * 92e-4, b: 1e-3 }));
    } else body.add(materials.steel, uprightPin(drumRadius, drumTop - drumBottom, { y: drumBottom, u: SMG_REAR_SIGHT_U, seg: 12 }));
    anchors.sight = gunVec(0, SMG_SIGHT_Y, SMG_REAR_SIGHT_U), volumes.rsight = boxField([0, SMG_RECV_TOP + 0.014, -SMG_REAR_SIGHT_U], [0.011, 0.016, 0.0115], 3e-3), addMount("optic", gunVec(0, SMG_RECV_TOP, 0.04));
  } else {
    let mountStation = options.optic === "holo" ? 0.034 : 0.024;
    body.add(materials.alu, sidePlate([[-0.05, SMG_RECV_TOP - 4e-3], [0.106, SMG_RECV_TOP - 4e-3], [0.106, SMG_RAIL_Y - 74e-4], [-0.05 + 4e-3, SMG_RAIL_Y - 74e-4, 2e-3], [-0.05, SMG_RAIL_Y - 0.011, 1e-3]], 0.0206, { b: 1e-3 })), body.add(materials.alu, detailed ? makeRailSection(-0.05 + 4e-3, 0.106, SMG_RAIL_Y - 75e-4) : sidePlate(rectOutline(-0.05 + 4e-3, SMG_RAIL_Y - 75e-4, 0.106, SMG_RAIL_Y), 0.0206, { b: 0 }));
    for (let station of [-0.03, 0.082]) body.add(materials.alu, sectionSlab(ringSector(SMG_RECV_R + 34e-4, SMG_RECV_R - 8e-4, -12, 192, detailed ? 10 : 6), 0.016, { u: station - 8e-3, y: SMG_RECV_AXIS_Y, b: 1e-3, soft: true })), detailed && body.add(materials.steel, crossPin(62e-4, 5e-3, { x: -(SMG_RECV_R + 58e-4), y: SMG_RECV_AXIS_Y + 3e-3, u: station, seg: 8 }), crossPin(36e-4, 3e-3, { x: SMG_RECV_R + 46e-4, y: SMG_RECV_AXIS_Y + 3e-3, u: station, seg: 8 }));
    let mount = addMount("optic", gunVec(0, SMG_RAIL_Y, mountStation)), mountPos = mount.position, optic = buildOptic(options.optic), bounds = boundsOf(optic);
    if (anchors.sight = optic.eye.clone().add(mountPos), anchors.sight.z -= SMG_ADS_DIST[options.optic] ?? 0.11, detailed) { mountAttachment(optic, mount); attached.optic = optic; }
    else {
      let rearU = -(bounds.max.z + mountPos.z), frontU = -(bounds.min.z + mountPos.z), window = optic.window || [0.03, 0.022], windowY = SMG_RAIL_Y + (optic.height ?? 0.035), halfW = window[0] / 2, halfH = window[1] / 2, rim = 45e-4, hoodLength = Math.min(0.03, (frontU - rearU) * 0.55), opticMat = finishFor("metal", materials.aluLt);
      if (options.optic === "holo") body.add(opticMat, makeProfileSolid([[rearU, SMG_RAIL_Y - 4e-3], [frontU, SMG_RAIL_Y - 4e-3], [frontU, SMG_RAIL_Y + 0.012], [frontU - 6e-3, SMG_RAIL_Y + 0.019], [rearU + 0.03, SMG_RAIL_Y + 0.019], [rearU + 0.022, SMG_RAIL_Y + 0.012], [rearU, SMG_RAIL_Y + 0.012]], 0.04, { b: 2e-3 })), body.add(opticMat, makeSectionSolid([[-halfW - rim, SMG_RAIL_Y + 0.016], [halfW + rim, SMG_RAIL_Y + 0.016], [halfW + rim, windowY + halfH + rim - 4e-3], [halfW + rim - 4e-3, windowY + halfH + rim], [-halfW - rim + 4e-3, windowY + halfH + rim], [-halfW - rim, windowY + halfH + rim - 4e-3]], hoodLength, { u: frontU - hoodLength - 4e-3, keepHoles: true, holes: [rectOutline(-halfW, windowY - halfH, halfW, windowY + halfH)], b: 0 })), body.add(opticMat, makeProfileSolid([[frontU - hoodLength - 4e-3, SMG_RAIL_Y + 0.019], [frontU - hoodLength - 0.02, SMG_RAIL_Y + 0.019], [frontU - hoodLength - 4e-3, windowY + halfH]], 3e-3, { x: halfW + rim - 15e-4, b: 0 }), makeProfileSolid([[frontU - hoodLength - 4e-3, SMG_RAIL_Y + 0.019], [frontU - hoodLength - 0.02, SMG_RAIL_Y + 0.019], [frontU - hoodLength - 4e-3, windowY + halfH]], 3e-3, { x: -(halfW + rim - 15e-4), b: 0 })), body.add(materials.pin, makeCrossCylinder(85e-4, 6e-3, { x: halfW + rim + 4e-3, y: SMG_RAIL_Y + 0.01, u: rearU + 0.014, seg: 8 }));
      else {
        body.add(opticMat, makeProfileSolid([[rearU, SMG_RAIL_Y - 4e-3], [frontU, SMG_RAIL_Y - 4e-3], [frontU, SMG_RAIL_Y + 0.01], [frontU - 4e-3, SMG_RAIL_Y + 0.013], [rearU + 0.02, SMG_RAIL_Y + 0.013], [rearU + 0.01, SMG_RAIL_Y + 0.02, 3e-3], [rearU, SMG_RAIL_Y + 0.018]], 0.036, { b: 18e-4 }));
        let lensFrame = makeSectionSolid([[-halfW - rim, SMG_RAIL_Y + 0.012], [halfW + rim, SMG_RAIL_Y + 0.012], [halfW + rim, windowY + halfH + rim - 5e-3], [halfW + rim - 5e-3, windowY + halfH + rim], [-halfW - rim + 5e-3, windowY + halfH + rim], [-halfW - rim, windowY + halfH + rim - 5e-3]], 6e-3, { u: 0, keepHoles: true, holes: [rectOutline(-halfW, windowY - halfH, halfW, windowY + halfH)], b: 0 });
        lensFrame.translate(0, -(SMG_RAIL_Y + 0.012), 0), lensFrame.rotateX(-0.14), lensFrame.translate(0, SMG_RAIL_Y + 0.012, -(frontU - 0.012)), body.add(opticMat, lensFrame);
      }
      body.add(materials.pin, makeCrossCylinder(52e-4, 5e-3, { x: -0.0205, y: SMG_RAIL_Y + 4e-3, u: (rearU + frontU) / 2 - 0.012, seg: 6 }), makeCrossCylinder(52e-4, 5e-3, { x: -0.0205, y: SMG_RAIL_Y + 4e-3, u: (rearU + frontU) / 2 + 0.014, seg: 6 }));
    }
  }
  return anchors.eject = gunVec(SMG_RECV_R + 1e-3, 0.0425, 0.094), anchors.ejectDir = vec3(0.88, 0.34, 0.33).normalize(), body.build(gun), { root: gun, parts: parts, anchors: anchors, mounts: mountNodes, attachments: attached, hold: supportHold, fx: slings, bins: body, MAGP: backOutline, MFLOOR: baseOutline, magPivot: magPivot };
}
var radToDeg = (angle) => angle * 180 / Math.PI, SMG_ADS_DIST = { irons: 0.135, reflex: 0.11, holo: 0.11 };
function buildSmgWeapon(options = {}) {
  let config = normalizeSmgBuild(options.build);
  triStats = {};
  let built = buildSmg(config, true), { root: root, parts: parts, anchors: anchors } = built, stats = triStats;
  triStats = null;
  return {
    id: "smg",
    root: root,
    parts: parts,
    build: config,
    anchors: anchors,
    mounts: built.mounts,
    attachments: built.attachments || {},
    triStats: stats,
    fx: built.fx,
    hold: built.hold,
    hip: { pos: vec3(0.112, -0.142, -0.3), rot: new THREE.Euler(0.03, 0.07, 0) },
    adsDist: SMG_ADS_DIST[config.optic] ?? 0.11,
    dims: { BORE: SMG_BORE_Y, TUBE: SMG_TUBE_Y, TR: SMG_TUBE_R, CH_U: SMG_HANDLE_U, CH_ANG: SMG_HANDLE_ANGLE, CH_PULL: SMG_HANDLE_PULL, CH_LOCK: SMG_HANDLE_LOCK, BOLT_TRAVEL: SMG_BOLT_TRAVEL, WELL_Y: SMG_WELL_Y, MAG_C0: SMG_MAG_U, magBottom: SMG_MAG_BOTTOM[config.magazine], SIGHT: SMG_SIGHT_Y, HG0: SMG_GUARD_REAR, HG1: SMG_GUARD_FRONT },
    tris: countTriangles(root),
  };
}
var BORE_Y = 0.0235, SLIDE_BASE_Y = 85e-4, SLIDE_TOP = 0.035, SLIDE_HALF = 0.0129, SLIDE_REAR = -0.04, SLIDE_FRONT = 0.137, FRAME_HALF = 0.0131, FRAME_TOP_Y = SLIDE_BASE_Y - 6e-4, SLIDE_FACE = 0.0215, BARREL_HOOD_END = 0.0565, PORT_TOP_Y = BORE_Y + 2e-3, SERRATION_TOP = SLIDE_TOP - 56e-4, SLIDE_PLATE = 9e-4, MAG_PIVOT_EXT = 0.042, RAKE_SLOPE = Math.tan(toRadians(16.5)), GRIP_BACK_Z0 = 21e-4, GRIP_DEPTH = 0.0332, MAG_WIDTH = 0.0222, MAG_TOP_Y = -5e-4, MAG_BOTTOM_Y = -0.101, gripBackAt = (height) => GRIP_BACK_Z0 + (height + 0.108) * RAKE_SLOPE, gripFrontAt = (height) => gripBackAt(height) - GRIP_DEPTH, outlineOnly = (points) => points.map((point) => [point[0], point[1]]), pistolLerp = (from, to, ratio) => from + (to - from) * ratio, slideSection = (halfWidth, chamfer = 0) => {
  let ratio = chamfer / 52e-4, side = 42e-4 * (1 - ratio);
  return [[-halfWidth, SLIDE_BASE_Y], [halfWidth, SLIDE_BASE_Y], [halfWidth, SLIDE_TOP - 52e-4, 5e-4], [halfWidth - side, SLIDE_TOP - chamfer, 5e-4], [-(halfWidth - side), SLIDE_TOP - chamfer, 5e-4], [-halfWidth, SLIDE_TOP - 52e-4, 5e-4]];
}, FRAME_OUTLINE = [[-3e-3, FRAME_TOP_Y], [0.132, FRAME_TOP_Y, 8e-4], [0.1328, 3e-3, 2e-3], [0.1314, -58e-4, 28e-4], [0.0964, -8e-3, 1e-3], [0.0946, -95e-4, 6e-4], [0.0445, -95e-4], [0.0438, -0.015], [-3e-3, -0.015]], PISTOL_GUARD_PATH = strokeOutline([[0.0225, -0.0293, 48e-4], [0.032, -0.0297, 48e-4], [0.044, -0.0306, 48e-4], [0.054, -0.0317, 48e-4], [0.064, -0.0346, 5e-3], [0.073, -0.037, 54e-4], [0.085, -0.037, 54e-4], [0.09, -0.0348, 54e-4], [0.0931, -0.0304, 54e-4], [0.0943, -0.024, 54e-4], [0.0946, -0.017, 54e-4], [0.0947, -85e-4, 54e-4]], 54e-4), TRIGGER_U = 0.068, BLADE_PATH = strokeOutline([[TRIGGER_U, -0.01], [TRIGGER_U - 11e-4, -0.015], [TRIGGER_U - 21e-4, -0.0202], [TRIGGER_U - 25e-4, -0.025], [TRIGGER_U - 16e-4, -0.0296]], 46e-4), RAIL_Y = -0.0128, RAIL_REAR = 0.101, RAIL_FRONT = 0.13, MAG_WIDTH_WIDE = 0.0206, GUARD_FRONT = 0.1225, RAIL_OUTLINE = (() => {
  let points = [[RAIL_REAR, -8e-3], [RAIL_FRONT, -62e-4], [RAIL_FRONT, RAIL_Y]];
  for (let station of [0.1225, 0.1143, 0.1061]) points.push([station + 22e-4, RAIL_Y], [station + 22e-4, RAIL_Y + 27e-4], [station - 22e-4, RAIL_Y + 27e-4], [station - 22e-4, RAIL_Y]);
  return points.push([RAIL_REAR, RAIL_Y]), points;
})(), getMagBase = (kind) => {
  let baseTop = kind === "ext" ? MAG_BOTTOM_Y - 0.021 : MAG_BOTTOM_Y - 1e-3, baseBottom = kind === "ext" ? MAG_BOTTOM_Y - 0.03 : MAG_BOTTOM_Y - 76e-4, collarY = MAG_BOTTOM_Y - 2e-4, body = [[gripBackAt(MAG_TOP_Y), MAG_TOP_Y], [gripBackAt(baseTop), baseTop], [gripFrontAt(baseTop), baseTop], [gripFrontAt(MAG_TOP_Y), MAG_TOP_Y]], plate = kind === "ext" ? [[gripBackAt(collarY) + 4e-3, collarY, 15e-4], [gripBackAt(baseBottom) + 62e-4, baseBottom + 4e-4, 4e-3], [gripFrontAt(baseBottom) - 22e-4, baseBottom, 4e-3], [gripFrontAt(collarY) - 12e-4, collarY, 15e-4]] : [[gripBackAt(collarY) + 46e-4, collarY, 15e-4], [gripBackAt(baseBottom) + 58e-4, baseBottom + 4e-4, 25e-4], [gripFrontAt(baseBottom) - 15e-4, baseBottom, 25e-4], [gripFrontAt(collarY) - 12e-4, collarY, 15e-4]];
  return { body: body, base: plate, yb: baseTop, y1: baseBottom, baseW: kind === "ext" ? 0.0258 : 0.025 };
};
function makeCurve(keys) {
  return (value) => {
    let count = keys.length;
    if (value <= keys[0][0]) return keys[0][1];
    if (value >= keys[count - 1][0]) return keys[count - 1][1];
    let at = 0;
    for (; value > keys[at + 1][0]; ) at++;
    let before = keys[Math.max(0, at - 1)], here = keys[at], next = keys[at + 1], after = keys[Math.min(count - 1, at + 2)], span = next[0] - here[0], ratio = (value - here[0]) / span, startSlope = (next[1] - before[1]) / (next[0] - before[0]) * span, endSlope = (after[1] - here[1]) / (after[0] - here[0]) * span, square = ratio * ratio, cube = square * ratio;
    return (2 * cube - 3 * square + 1) * here[1] + (cube - 2 * square + ratio) * startSlope + (-2 * cube + 3 * square) * next[1] + (cube - square) * endSlope;
  };
}
var gripBackCurve = makeCurve([[MAG_BOTTOM_Y, 86e-4], [-0.097, 82e-4], [-0.09, 0.0104], [-0.075, 0.0149], [-0.06, 0.0195], [-0.048, 0.023], [-0.038, 0.0262], [-0.032, 0.0296], [-0.025, 0.0372], [-0.017, 0.0432], [-0.01, 0.0445], [FRAME_TOP_Y, 0.0445]]), gripBackProfile = (height) => height > -0.01 ? 26e-4 : gripBackCurve(height), gripFrontProfile = makeCurve([[MAG_BOTTOM_Y, -0.0478], [-0.097, -0.0463], [-0.09, -0.0442], [-0.075, -0.0396], [-0.06, -0.034], [-0.045, -0.0272], [-0.03, -0.0198], [-0.019, -0.0125], [-0.0105, -72e-4], [-65e-4, -62e-4], [-37e-4, -85e-4], [-15e-4, -0.0135], [1e-4, -0.0215], [11e-4, -0.0296], [19e-4, -0.0338], [31e-4, -0.0345], [FRAME_TOP_Y, -0.0345]]), gripHalfWidth = makeCurve([[MAG_BOTTOM_Y, 0.0158], [-0.096, 0.015], [-0.075, 0.0151], [-0.045, 0.0148], [-0.028, 0.0141], [-0.015, 0.0133], [-6e-3, 0.0128], [FRAME_TOP_Y, 0.0128]]), gripBackRadius = makeCurve([[MAG_BOTTOM_Y, 7e-3], [-0.09, 76e-4], [-0.045, 7e-3], [-0.02, 45e-4], [-0.0125, 35e-4], [-0.01, 2e-3], [FRAME_TOP_Y, 2e-3]]), gripFrontRadius = makeCurve([[MAG_BOTTOM_Y, 0.0105], [-0.08, 0.0118], [-0.04, 0.0112], [-0.016, 8e-3], [-0.0105, 58e-4], [-45e-4, 6e-3], [-13e-4, 85e-4], [11e-4, 0.0118], [31e-4, 0.011], [FRAME_TOP_Y, 8e-3]]), scratchPoint = new THREE.Vector3(), tangentA = new THREE.Vector3(), tangentB = new THREE.Vector3();
function gripSurfacePoint(param, height, target) {
  let backZ = gripBackProfile(height), frontZ = gripFrontProfile(height), halfWidth = gripHalfWidth(height), backR = Math.min(gripBackRadius(height), halfWidth - 1e-4), frontR = Math.min(gripFrontRadius(height), halfWidth - 1e-4);
  if (backR + frontR > backZ - frontZ - 2e-4) {
    let scale = (backZ - frontZ - 2e-4) / (backR + frontR);
    backR *= scale, frontR *= scale;
  }
  param = (param % 8 + 8) % 8;
  let face = Math.floor(param), frac = param - face, quarter = Math.PI / 2, backCentre = backZ - backR, frontCentre = frontZ + frontR, backFlat = halfWidth - backR, frontFlat = halfWidth - frontR, across, along;
  switch (face) {
    case 0:
      across = backFlat + backR * Math.cos(frac * quarter), along = backCentre + backR * Math.sin(frac * quarter);
      break;
    case 1:
      across = backFlat * (1 - 2 * frac), along = backZ;
      break;
    case 2:
      across = -backFlat - backR * Math.sin(frac * quarter), along = backCentre + backR * Math.cos(frac * quarter);
      break;
    case 3:
      across = -halfWidth, along = backCentre + (frontCentre - backCentre) * frac;
      break;
    case 4:
      across = -frontFlat - frontR * Math.cos(frac * quarter), along = frontCentre - frontR * Math.sin(frac * quarter);
      break;
    case 5:
      across = -frontFlat * (1 - 2 * frac), along = frontZ;
      break;
    case 6:
      across = frontFlat + frontR * Math.sin(frac * quarter), along = frontCentre - frontR * Math.cos(frac * quarter);
      break;
    default:
      across = halfWidth, along = frontCentre + (backCentre - frontCentre) * frac;
  }
  return target.set(across, height, -along);
}
var GRIP_HEIGHTS = [MAG_BOTTOM_Y, -0.0985, -0.095, -0.09, -0.083, -0.075, -0.065, -0.055, -0.047, -0.04, -0.034, -0.026, -0.018, -0.0125, -85e-4, -55e-4, -33e-4, -17e-4, -5e-4, 5e-4, 13e-4, 21e-4, 33e-4, 52e-4, FRAME_TOP_Y];
function buildGripLoft(heights, counts) {
  let params = [];
  for (let face = 0; face < 8; face++) for (let i = 0; i < counts[face]; i++) params.push(face + i / counts[face]);
  let ringSize = params.length, positions = [], uvs = [], indices = [], point = new THREE.Vector3(), previous = new THREE.Vector3();
  for (let row = 0; row < heights.length; row++) {
    let dist = 0;
    for (let i = 0; i <= ringSize; i++) gripSurfacePoint(params[i % ringSize], heights[row], point), i && (dist += point.distanceTo(previous)), previous.copy(point), positions.push(point.x, point.y, point.z), uvs.push(dist, heights[row]);
  }
  for (let row = 0; row < heights.length - 1; row++) for (let column = 0; column < ringSize; column++) {
    let at = row * (ringSize + 1) + column, next = at + 1, above = at + ringSize + 1, aboveNext = above + 1;
    indices.push(at, next, above, next, aboveNext, above);
  }
  let geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3)), geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2)), geometry.setIndex(indices), geometry.computeVertexNormals();
  let normals = geometry.attributes.normal;
  for (let row = 0; row < heights.length; row++) {
    let first = row * (ringSize + 1), last = first + ringSize;
    point.fromBufferAttribute(normals, first).add(previous.fromBufferAttribute(normals, last)).normalize(), normals.setXYZ(first, point.x, point.y, point.z), normals.setXYZ(last, point.x, point.y, point.z);
  }
  return normalizeGeometry(geometry);
}
function buildGripCap(height, counts, flip, hole) {
  let shape = new THREE.Shape(), point = new THREE.Vector3(), started = true;
  for (let face = 0; face < 8; face++) for (let i = 0; i < counts[face]; i++) gripSurfacePoint(face + i / counts[face], height, point), started ? (shape.moveTo(point.x, point.z), started = false) : shape.lineTo(point.x, point.z);
  if (shape.closePath(), hole) {
    let path = new THREE.Path();
    path.moveTo(hole[0][0], hole[0][1]);
    for (let i = 1; i < hole.length; i++) path.lineTo(hole[i][0], hole[i][1]);
    path.closePath(), shape.holes.push(path);
  }
  let geometry = new THREE.ShapeGeometry(shape);
  if (geometry.rotateX(Math.PI / 2), geometry.translate(0, height, 0), flip) {
    let indices = geometry.index.array;
    for (let i = 0; i < indices.length; i += 3) {
      let swap = indices[i + 1];
      indices[i + 1] = indices[i + 2], indices[i + 2] = swap;
    }
    geometry.deleteAttribute("normal"), geometry.computeVertexNormals();
  }
  return normalizeGeometry(geometry);
}
function buildMagSleeve(length) {
  let start = MAG_BOTTOM_Y, end = MAG_BOTTOM_Y + length, halfWidth = MAG_WIDTH / 2 + 5e-4, inset = 6e-4, positions = [], addQuad = (cornerA, cornerB, cornerC, cornerD) => positions.push(...cornerA, ...cornerB, ...cornerC, ...cornerA, ...cornerC, ...cornerD), corner = (across, height, isBack) => [across, height, -(isBack ? gripBackAt(height) + inset : gripFrontAt(height) - inset)];
  addQuad(corner(-halfWidth, start, 1), corner(halfWidth, start, 1), corner(halfWidth, end, 1), corner(-halfWidth, end, 1)), addQuad(corner(halfWidth, start, 0), corner(-halfWidth, start, 0), corner(-halfWidth, end, 0), corner(halfWidth, end, 0)), addQuad(corner(-halfWidth, start, 0), corner(-halfWidth, start, 1), corner(-halfWidth, end, 1), corner(-halfWidth, end, 0)), addQuad(corner(halfWidth, start, 1), corner(halfWidth, start, 0), corner(halfWidth, end, 0), corner(halfWidth, end, 1)), addQuad(corner(-halfWidth, end, 1), corner(halfWidth, end, 1), corner(halfWidth, end, 0), corner(-halfWidth, end, 0));
  let geometry = new THREE.BufferGeometry();
  return geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3)), geometry.computeVertexNormals(), normalizeGeometry(geometry);
}
var LIP_HEIGHT = 14e-4, LIP_SPAN = 19e-4;
function buildMagLip() {
  let halfWidth = MAG_WIDTH / 2 + 5e-4, inset = 6e-4, lip = LIP_HEIGHT, bottom = MAG_BOTTOM_Y, top = MAG_BOTTOM_Y + LIP_SPAN, positions = [], addQuad = (cornerA, cornerB, cornerC, cornerD) => positions.push(...cornerA, ...cornerB, ...cornerC, ...cornerA, ...cornerC, ...cornerD), backLipZ = -(gripBackAt(bottom) + inset + lip), frontLipZ = -(gripFrontAt(bottom) - inset - lip), backTopZ = -(gripBackAt(top) + inset), frontTopZ = -(gripFrontAt(top) - inset);
  addQuad([-halfWidth - lip, bottom, backLipZ], [halfWidth + lip, bottom, backLipZ], [halfWidth, top, backTopZ], [-halfWidth, top, backTopZ]), addQuad([halfWidth + lip, bottom, frontLipZ], [-halfWidth - lip, bottom, frontLipZ], [-halfWidth, top, frontTopZ], [halfWidth, top, frontTopZ]), addQuad([-halfWidth - lip, bottom, frontLipZ], [-halfWidth - lip, bottom, backLipZ], [-halfWidth, top, backTopZ], [-halfWidth, top, frontTopZ]), addQuad([halfWidth + lip, bottom, backLipZ], [halfWidth + lip, bottom, frontLipZ], [halfWidth, top, frontTopZ], [halfWidth, top, backTopZ]);
  let geometry = new THREE.BufferGeometry();
  return geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3)), geometry.computeVertexNormals(), geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(positions.length).fill(2), 3)), normalizeGeometry(geometry);
}
function buildRoundedLoft(heights, halfWidthAt, cornerR = 3e-3, steps = 4) {
  let positions = [], uvs = [], indices = [], ring = 4 * (steps + 1), point = new THREE.Vector3(), pointB = new THREE.Vector3();
  for (let row = 0; row < heights.length; row++) {
    let height = heights[row], halfWidth = halfWidthAt(height), radius = Math.min(cornerR, halfWidth * 0.46), back = gripBackAt(height), front = gripFrontAt(height), dist = 0, lastX = 0, lastZ = 0;
    for (let i = 0; i <= ring; i++) {
      let quad = Math.floor(i % ring / (steps + 1)), angle = (quad + i % ring % (steps + 1) / steps) * Math.PI / 2, centreX = (quad === 0 || quad === 3 ? 1 : -1) * (halfWidth - radius), centreZ = quad < 2 ? back - radius : front + radius, px = centreX + radius * Math.cos(angle), pz = centreZ + radius * Math.sin(angle);
      i && (dist += Math.hypot(px - lastX, pz - lastZ)), lastX = px, lastZ = pz, positions.push(px, height, -pz), uvs.push(dist, height);
    }
  }
  for (let row = 0; row < heights.length - 1; row++) for (let column = 0; column < ring; column++) {
    let at = row * (ring + 1) + column, next = at + 1, above = at + ring + 1, aboveNext = above + 1;
    indices.push(at, next, above, next, aboveNext, above);
  }
  let geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3)), geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2)), geometry.setIndex(indices), geometry.computeVertexNormals();
  let normals = geometry.attributes.normal;
  for (let row = 0; row < heights.length; row++) {
    let first = row * (ring + 1), last = first + ring;
    point.fromBufferAttribute(normals, first).add(pointB.fromBufferAttribute(normals, last)).normalize(), normals.setXYZ(first, point.x, point.y, point.z), normals.setXYZ(last, point.x, point.y, point.z);
  }
  return normalizeGeometry(geometry);
}
var magSection = (height, halfWidth, inset = 0, radius = 26e-4) => [[-(halfWidth - inset), gripFrontAt(height) + inset, radius], [halfWidth - inset, gripFrontAt(height) + inset, radius], [halfWidth - inset, gripBackAt(height) - inset, radius], [-(halfWidth - inset), gripBackAt(height) - inset, radius]];
function orientedDisc(radius, length, center, axis, segments = 12) {
  let geometry = new THREE.CylinderGeometry(radius, radius, length, segments);
  return geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis)), geometry.translate(center.x, center.y, center.z), normalizeGeometry(geometry);
}
function addPistolRound(add, centerX, centerY, start, tilt = 0, segments = 14) {
  let tilted = (geometry) => (tilt && (geometry.translate(0, -centerY, start), geometry.rotateX(tilt), geometry.translate(0, centerY, -start)), geometry);
  add("brass", tilted(makeLatheSolid([[start, 4e-3], [start + 3e-4, 492e-5], [start + 12e-4, 492e-5], [start + 14e-4, 43e-4], [start + 22e-4, 43e-4], [start + 3e-3, 495e-5], [start + 0.0188, 482e-5], [start + 0.0191, 465e-5]], { x: centerX, y: centerY, seg: segments, crease: 0.8 }))), add("brass", tilted(orientedDisc(4e-3, 2e-4, gunVec(centerX, centerY, start + 8e-5), vec3(0, 0, 1), segments))), add("primer", tilted(orientedDisc(22e-4, 2e-4, gunVec(centerX, centerY, start - 6e-5), vec3(0, 0, 1), 10))), add("copper", tilted(makeLatheSolid([[start + 0.0189, 448e-5], [start + 0.0222, 446e-5], [start + 0.025, 405e-5], [start + 0.027, 33e-4], [start + 0.0284, 235e-5], [start + 0.0292, 135e-5], [start + 0.02955, 45e-5], [start + 0.02962, 2e-5]], { x: centerX, y: centerY, seg: segments, crease: 1.4 })));
}
function buildGripPanel(paramStart, paramEnd, low, high, columns, rows, bulge = 34e-5, sink = 3e-4) {
  let positions = [], uvs = [], indices = [], normal = new THREE.Vector3(), easeStep = (i, count) => 0.5 - 0.5 * Math.cos(Math.PI * i / count);
  for (let row = 0; row <= rows; row++) {
    let dist = 0;
    for (let x = 0; x <= columns; x++) {
      let easeAlong = easeStep(x, columns), easeUp = easeStep(row, rows), param = pistolLerp(paramStart, paramEnd, easeAlong), y = pistolLerp(low, high, easeUp);
      gripSurfacePoint(param, y, scratchPoint), gripSurfacePoint(param + 0.02, y, tangentA), gripSurfacePoint(param, y + 4e-4, tangentB), normal.crossVectors(tangentA.sub(scratchPoint), tangentB.sub(scratchPoint)).normalize();
      let swell = Math.pow((1 - Math.pow(Math.abs(2 * easeAlong - 1), 8)) * (1 - Math.pow(Math.abs(2 * easeUp - 1), 8)), 0.55);
      scratchPoint.addScaledVector(normal, -sink + (bulge + sink) * swell), x && (dist += Math.hypot(scratchPoint.x - positions[positions.length - 3], scratchPoint.z - positions[positions.length - 1])), positions.push(scratchPoint.x, scratchPoint.y, scratchPoint.z), uvs.push(dist, y);
    }
  }
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    let x = row * (columns + 1) + column, next = x + 1, above = x + columns + 1, aboveNext = above + 1;
    indices.push(x, next, above, next, aboveNext, above);
  }
  let geometry = new THREE.BufferGeometry();
  return geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3)), geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2)), geometry.setIndex(indices), geometry.computeVertexNormals(), normalizeGeometry(geometry);
}
var pistolCache = {}, unusedCache = null;
var pistolMaterials = null;
function getPistolMaterials() {
  if (pistolMaterials) return pistolMaterials;
  let materials = getWeaponMaterials(), tint = (source, color, extra = {}, wear = source.userData.wear) => {
    let copy = source.clone();
    return copy.color.set(color), Object.assign(copy, extra), copy.userData = { base: new THREE.Color(color), wear: wear }, copy;
  }, canvas = makeCanvas(512, 256);
  let ctx = canvas.getContext("2d"), cells = {};
  ctx.fillStyle = "#fff", ctx.textBaseline = "middle";
  let labelFont = (size, weight = 600) => `${weight} ${size}px Bahnschrift, "Segoe UI", Arial, sans-serif`, addLabel = (name, left, top, width, height, paint) => {
    ctx.save(), ctx.translate(left, top), paint(width, height), ctx.restore(), cells[name] = [left / 512, 1 - (top + height) / 256, (left + width) / 512, 1 - top / 256];
  };
  addLabel("maker", 0, 0, 400, 56, () => {
    ctx.font = labelFont(30), ctx.fillText("HALCYON ARMS  \xB7  CORE FOUNDRY", 6, 30);
  }), addLabel("serial", 0, 60, 230, 46, () => {
    ctx.font = labelFont(30, 700), ctx.fillText("SX9-04127", 6, 25);
  }), addLabel("hood", 240, 60, 130, 46, () => {
    ctx.font = labelFont(32, 700), ctx.fillText("9x19", 8, 25);
  }), ["5", "10", "15", "20"].forEach((label, index) => addLabel("n" + label, index * 64, 112, 64, 44, () => {
    ctx.font = labelFont(34, 700), ctx.fillText(label, 6, 24);
  })), addLabel("warn", 0, 162, 400, 40, () => {
    ctx.font = labelFont(22), ctx.fillText("READ MANUAL BEFORE USE", 6, 21), ctx.beginPath(), ctx.moveTo(330, 34), ctx.lineTo(348, 6), ctx.lineTo(366, 34), ctx.closePath(), ctx.lineWidth = 3, ctx.strokeStyle = "#fff", ctx.stroke();
  });
  let texture = makeCanvasTexture(canvas);
  texture.anisotropy = 8, texture.colorSpace = THREE.SRGBColorSpace;
  let marks = materials.mark.clone();
  return marks.map = texture, marks.userData = { base: new THREE.Color(6974576), wear: 1, cells: cells }, pistolMaterials = { slide: tint(materials.steel, 5593184, { roughness: 0.42, metalness: 0.5 }, 2.6), frame: tint(materials.poly, 4540236, { roughness: 0.6 }, 1.35), gripTex: tint(materials.grip, 4145220, {}, 1.15), base: tint(materials.polyMag, 4474443, {}, 1.35), ctrl: tint(materials.steel, 5658718, { roughness: 0.44, metalness: 0.5 }, 2.2), follower: tint(materials.red, 13128988, { roughness: 0.55 }, 1.1), mark: marks, magSteel: tint(materials.steel, 6448492, { roughness: 0.47, metalness: 0.45 }, 2.1), magLip: tint(materials.steel, 7106679, { roughness: 0.38, metalness: 0.6 }, 1.9), brass: tint(materials.brass, 12619839, { roughness: 0.24 }, 1.2), copper: tint(materials.copper, 12086336, { roughness: 0.28 }, 1), primer: tint(materials.steelBright, 11052186, { roughness: 0.3 }, 1) };
}
function makePistolDecal(name, width, height, centerX, centerY, station, side) {
  let cell = getPistolMaterials().mark.userData.cells[name], geometry = new THREE.PlaneGeometry(width, height), uvs = geometry.attributes.uv;
  for (let i = 0; i < uvs.count; i++) uvs.setXY(i, cell[0] + uvs.getX(i) * (cell[2] - cell[0]), cell[1] + uvs.getY(i) * (cell[3] - cell[1]));
  return side === "T" ? geometry.rotateX(-Math.PI / 2) : geometry.rotateY(side === "L" ? -Math.PI / 2 : Math.PI / 2), geometry.translate(centerX, centerY, -station), normalizeGeometry(geometry);
}
var PISTOL_PIVOTS = { slide: gunVec(0, 0.022, 0.05), barrel: gunVec(0, BORE_Y, 0.118), trigger: gunVec(0, -0.01, TRIGGER_U), trigBlade: gunVec(0, -0.019, TRIGGER_U), slideStop: gunVec(-FRAME_HALF, 3e-3, 0.06), magRelease: gunVec(-0.015, -0.0235, 0.024), mag: gunVec(0, MAG_TOP_Y, gripBackAt(MAG_TOP_Y) - GRIP_DEPTH / 2), magRounds: gunVec(0, MAG_TOP_Y, gripBackAt(MAG_TOP_Y) - GRIP_DEPTH / 2), magFollower: gunVec(0, MAG_TOP_Y, gripBackAt(MAG_TOP_Y) - GRIP_DEPTH / 2), chamberRound: gunVec(0, BORE_Y, 0.0222) }, GRIP_SEGMENTS = [6, 2, 6, 3, 7, 2, 7, 3], GRIP_SEGMENTS_LOW = [2, 1, 2, 1, 3, 1, 3, 1];
function buildPistolParts(addPart, config) {
  let materials = getWeaponMaterials(), skins = getPistolMaterials(), isWorld = config.lo, detailed = !isWorld, innerHalf = SLIDE_HALF - SLIDE_PLATE, sightTop = SLIDE_TOP + config.sightH, pick = (value) => isWorld ? 0 : value;
  {
    let addSlide = (material, ...geometries) => addPart("slide", material, ...geometries);
    if (isWorld) addSlide(skins.slide, makeSectionSolid(slideSection(SLIDE_HALF), SLIDE_FRONT - SLIDE_REAR, { u: SLIDE_REAR, b: 8e-4 }));
    else {
      config.optic ? addSlide(skins.slide, makeSectionSolid(slideSection(innerHalf), 0.012, { u: SLIDE_REAR, b: 1e-3 }), makeSectionSolid(slideSection(innerHalf, 22e-4), 0.048, { u: -0.028, b: 0 }), makeSectionSolid(slideSection(innerHalf), SLIDE_FACE - 0.02, { u: 0.02, b: 5e-4 })) : addSlide(skins.slide, makeSectionSolid(slideSection(innerHalf), SLIDE_FACE - SLIDE_REAR, { u: SLIDE_REAR, b: 1e-3 })), addSlide(skins.slide, makeSectionSolid([[-innerHalf, SLIDE_BASE_Y], [-innerHalf + 34e-4, SLIDE_BASE_Y], [-innerHalf + 34e-4, SLIDE_TOP - 42e-4], [-15e-4, SLIDE_TOP - 42e-4], [-15e-4, SLIDE_TOP], [-(innerHalf - 42e-4), SLIDE_TOP, 5e-4], [-innerHalf, SLIDE_TOP - 52e-4, 5e-4]], BARREL_HOOD_END - SLIDE_FACE, { u: SLIDE_FACE, b: 0 })), addSlide(skins.slide, makeSectionSolid([[innerHalf - 34e-4, SLIDE_BASE_Y], [innerHalf, SLIDE_BASE_Y], [innerHalf, PORT_TOP_Y], [innerHalf - 34e-4, PORT_TOP_Y]], BARREL_HOOD_END - SLIDE_FACE, { u: SLIDE_FACE, b: 0 })), addSlide(skins.slide, makeSectionSolid(slideSection(innerHalf), SLIDE_FRONT - BARREL_HOOD_END, { u: BARREL_HOOD_END, b: 13e-4, holes: [circleOutline(0, BORE_Y, 75e-4, 18), circleOutline(0, BORE_Y - 0.0118, 41e-4, 12)] }));
      let serrations = (start, count) => Array.from({ length: count }, (_, i) => {
        let at = start + i * 41e-4;
        return [[at, SLIDE_BASE_Y + 34e-4], [at + 19e-4, SLIDE_BASE_Y + 34e-4], [at + 65e-4, SERRATION_TOP - 26e-4], [at + 46e-4, SERRATION_TOP - 26e-4]];
      });
      for (let side of [-1, 1]) {
        let profile = [[SLIDE_REAR + 8e-4, SLIDE_BASE_Y + 4e-4, 6e-4]];
        side < 0 && profile.push([0.0715, SLIDE_BASE_Y + 4e-4], [0.0715, SLIDE_BASE_Y + 27e-4, 4e-4], [0.089, SLIDE_BASE_Y + 27e-4, 4e-4], [0.089, SLIDE_BASE_Y + 4e-4]), profile.push([SLIDE_FRONT - 0.012, SLIDE_BASE_Y + 4e-4, 1e-3], [SLIDE_FRONT - 0.016, SERRATION_TOP, 1e-3]), side > 0 && profile.push([BARREL_HOOD_END + 8e-4, SERRATION_TOP], [BARREL_HOOD_END + 8e-4, PORT_TOP_Y, 15e-4], [SLIDE_FACE - 8e-4, PORT_TOP_Y, 15e-4], [SLIDE_FACE - 8e-4, SERRATION_TOP]), profile.push([SLIDE_REAR + 8e-4, SERRATION_TOP, 6e-4]);
        let window = [[0.0668, SLIDE_BASE_Y + 62e-4, 12e-4], [0.0836, SLIDE_BASE_Y + 62e-4, 12e-4], [0.0872, SERRATION_TOP - 44e-4, 12e-4], [0.0704, SERRATION_TOP - 44e-4, 12e-4]];
        addSlide(skins.slide, makeProfileSolid(profile, SLIDE_PLATE, { x: side * (SLIDE_HALF - SLIDE_PLATE / 2), b: 28e-5, holes: [...serrations(-0.0362, 8), ...serrations(0.0895, 5), window] }));
      }
      for (let i = -3; i <= 3; i++) addSlide(skins.slide, makeProfileSolid(rectOutline(0.06, SLIDE_TOP - 2e-4, 0.1175, SLIDE_TOP + 32e-5), 8e-4, { x: i * 19e-4, b: 0 })), config.optic || addSlide(skins.slide, makeProfileSolid(rectOutline(-0.027, SLIDE_TOP - 2e-4, 0.0185, SLIDE_TOP + 32e-5), 8e-4, { x: i * 19e-4, b: 0 }));
      addSlide(skins.ctrl, makeSectionSolid(rectOutline(-5e-3, SLIDE_BASE_Y + 36e-4, 5e-3, SLIDE_TOP - 64e-4, 12e-4), 6e-4, { u: SLIDE_REAR - 4e-4, b: 2e-4 })), addSlide(materials.black, makeBoreCylinder(13e-4, 3e-4, { y: BORE_Y - 1e-3, u: SLIDE_REAR - 6e-4, seg: 10 })), addSlide(skins.ctrl, makeProfileSolid(rectOutline(-6e-3, BORE_Y + 15e-4, SLIDE_FACE + 1e-3, BORE_Y + 47e-4, 8e-4), 1e-3, { x: SLIDE_HALF + 2e-4, b: 3e-4 }), makeCrossCylinder(11e-4, 8e-4, { x: SLIDE_HALF + 5e-4, y: BORE_Y + 31e-4, u: 3e-3, seg: 8 })), addSlide(materials.mark, makeMarking("pistol", 0.046, 0.0131, -(SLIDE_HALF + 12e-5), 0.02, 0.03, -1)), addSlide(skins.mark, makePistolDecal("maker", 0.05, 7e-3, SLIDE_HALF + 12e-5, 0.015, 0.042, "R"));
    }
    if (addSlide(skins.ctrl, makeSectionSolid([[-88e-4, SLIDE_TOP - 4e-4], [88e-4, SLIDE_TOP - 4e-4], [88e-4, sightTop - 14e-4, 6e-4], [79e-4, sightTop, 4e-4], [22e-4, sightTop], [22e-4, sightTop - 44e-4], [-22e-4, sightTop - 44e-4], [-22e-4, sightTop], [-79e-4, sightTop, 4e-4], [-88e-4, sightTop - 14e-4, 6e-4]], 9e-3, { u: -0.0385, b: pick(4e-4) })), addSlide(skins.ctrl, makeProfileSolid([[0.1212, SLIDE_TOP - 4e-4], [0.1312, SLIDE_TOP - 4e-4], [0.13, sightTop], [0.123, sightTop]], 38e-4, { b: pick(4e-4) })), detailed) {
      for (let side of [-1, 1]) addSlide(materials.white, makeBoreCylinder(165e-5, 3e-4, { x: side * 54e-4, y: sightTop - 24e-4, u: -0.03868, seg: 12 })), addSlide(materials.trit, makeBoreCylinder(11e-4, 3e-4, { x: side * 54e-4, y: sightTop - 24e-4, u: -0.03885, seg: 10 }));
      addSlide(materials.white, makeBoreCylinder(165e-5, 3e-4, { y: sightTop - 24e-4, u: 0.12215, seg: 12 })), addSlide(materials.trit, makeBoreCylinder(11e-4, 3e-4, { y: sightTop - 24e-4, u: 0.12198, seg: 10 })), addSlide(skins.ctrl, makeProfileSolid(rectOutline(-0.0392, SLIDE_TOP - 4e-4, -0.0288, SLIDE_TOP + 9e-4, 4e-4), 0.0172, { b: 3e-4 }));
    }
  }
  {
    let addBarrel = (material, ...geometries) => addPart("barrel", material, ...geometries), muzzleU = config.threaded ? 0.1475 : SLIDE_FRONT + 14e-4;
    if (addBarrel(materials.steelBright, makeProfileSolid(rectOutline(SLIDE_FACE + 4e-4, BORE_Y - 4e-3, BARREL_HOOD_END - 4e-4, SLIDE_TOP - 4e-4, 1e-3), 0.0158, { b: pick(8e-4) })), addBarrel(materials.steelBright, makeBoreCylinder(71e-4, muzzleU - 16e-4 - BARREL_HOOD_END, { y: BORE_Y, u: BARREL_HOOD_END - 4e-4, seg: 18 })), addBarrel(materials.steelBright, makeLatheSolid([[muzzleU - 2e-3, 71e-4], [muzzleU - 6e-4, 71e-4], [muzzleU, 64e-4], [muzzleU, 52e-4], [muzzleU - 16e-4, 46e-4], [muzzleU - 0.02, 46e-4]], { y: BORE_Y, seg: isWorld ? 10 : 18 })), detailed) {
      if (addBarrel(materials.black, makeBoreCylinder(46e-4, 4e-4, { y: BORE_Y, u: muzzleU - 0.02, seg: 10 })), config.threaded) {
        let profile = [[SLIDE_FRONT + 52e-4, 71e-4]];
        for (let i = 0; i < 7; i++) profile.push([SLIDE_FRONT + 56e-4 + i * 6e-4, 74e-4], [SLIDE_FRONT + 59e-4 + i * 6e-4, 69e-4]);
        addBarrel(materials.steel, makeLatheSolid(profile, { y: BORE_Y, seg: 16 }));
      }
      addBarrel(materials.steelBright, makeProfileSolid([[SLIDE_FACE + 4e-4, BORE_Y - 4e-3], [SLIDE_FACE + 4e-4, BORE_Y - 0.01], [SLIDE_FACE - 5e-3, BORE_Y - 0.0128], [SLIDE_FACE - 5e-3, BORE_Y - 0.0108]], 9e-3, { b: 4e-4 })), addBarrel(materials.black, makeSectionSolid(circleOutline(0, BORE_Y, 5e-3, 14), 3e-4, { u: SLIDE_FACE + 2e-4, b: 0 })), addBarrel(skins.mark, makePistolDecal("hood", 0.0115, 41e-4, 795e-5, BORE_Y + 66e-4, 0.04, "R")), addPart("", skins.ctrl, makeBoreCylinder(3e-3, 0.079, { y: BORE_Y - 0.0118, u: 0.0585, seg: 10 }), makeBoreCylinder(3e-3, 12e-4, { y: BORE_Y - 0.0118, u: 0.1375, r2: 2e-3, seg: 10 })), addCartridge(materials, { add: (batch, ...geometries) => addPart("chamberRound", batch, ...geometries) }, 0, BORE_Y, 0.0224, 0.019, 49e-4, 0.0105), addPart("chamberRound", materials.brass, makeProfileSolid(rectOutline(SLIDE_FACE + 3e-4, SLIDE_TOP - 12e-4, SLIDE_FACE + 22e-4, SLIDE_TOP - 2e-4), 34e-4, { b: 0 }));
    }
  }
  {
    let addFrame = (material, ...geometries) => addPart("", material, ...geometries);
    if (isWorld) addFrame(skins.frame, makeProfileSolid(FRAME_OUTLINE, 2 * FRAME_HALF, { b: 0 }));
    else {
      for (let side of [-1, 1]) addFrame(skins.frame, makeProfileSolid(FRAME_OUTLINE, 18e-4, { x: side * (FRAME_HALF - 9e-4), b: 9e-4 }));
      addFrame(skins.frame, makeProfileSolid([[-3e-3, FRAME_TOP_Y - 2e-4], [gripFrontAt(FRAME_TOP_Y) - 6e-4, FRAME_TOP_Y - 2e-4], [-3e-3, -0.0112]], 2 * FRAME_HALF - 34e-4, { b: 0 })), addFrame(skins.frame, makeProfileSolid([[gripBackAt(FRAME_TOP_Y) + 6e-4, FRAME_TOP_Y - 2e-4], [0.1318, FRAME_TOP_Y - 2e-4], [0.1326, 3e-3], [0.1312, -56e-4], [0.0962, -78e-4], [0.0946, -93e-4], [gripBackAt(-95e-4) + 6e-4, -93e-4]], 2 * FRAME_HALF - 34e-4, { b: 0 }));
    }
    let counts = isWorld ? GRIP_SEGMENTS_LOW : GRIP_SEGMENTS, heights = isWorld ? [MAG_BOTTOM_Y, -0.096, -0.075, -0.047, -0.034, -0.0125, -65e-4, -15e-4, 11e-4, 31e-4, FRAME_TOP_Y] : GRIP_HEIGHTS;
    if (addFrame(skins.frame, buildGripLoft(heights, counts), buildGripCap(FRAME_TOP_Y, counts, true)), isWorld) addFrame(skins.frame, buildGripCap(MAG_BOTTOM_Y, counts, false));
    else {
      {
        let lipHalf = MAG_WIDTH / 2 + 5e-4 + LIP_HEIGHT, backZ = -(gripBackAt(MAG_BOTTOM_Y) + 6e-4 + LIP_HEIGHT), frontZ = -(gripFrontAt(MAG_BOTTOM_Y) - 6e-4 - LIP_HEIGHT);
        addFrame(skins.frame, buildGripCap(MAG_BOTTOM_Y, counts, false, [[-lipHalf, backZ], [lipHalf, backZ], [lipHalf, frontZ], [-lipHalf, frontZ]]), buildMagLip());
      }
      addFrame(materials.black, buildMagSleeve(0.04)), addFrame(skins.gripTex, buildGripPanel(2.62, 4.4, -0.0935, -0.04, 16, 14), buildGripPanel(6.6, 8.38, -0.0935, -0.033, 16, 14), buildGripPanel(0.72, 2.28, -0.0935, -0.042, 12, 12), buildGripPanel(4.74, 6.26, -0.0935, -0.022, 12, 14));
      for (let side of [-1, 1]) addFrame(skins.gripTex, makeProfileSolid([[0.087, -82e-4, 15e-4], [0.093, -74e-4, 15e-4], [0.12, -46e-4, 15e-4], [0.12, 26e-4, 15e-4], [0.087, 26e-4, 15e-4]], 6e-4, { x: side * (FRAME_HALF + 1e-4), b: 2e-4 }));
    }
    if (addFrame(skins.frame, makeProfileSolid(PISTOL_GUARD_PATH, 0.015, isWorld ? { b: 2e-3 } : { b: 26e-4, bs: 3, soft: true })), addFrame(skins.frame, makeProfileSolid(isWorld ? rectOutline(RAIL_REAR, RAIL_Y, RAIL_FRONT, -7e-3) : RAIL_OUTLINE, MAG_WIDTH_WIDE, { b: pick(14e-4) })), detailed) {
      addFrame(skins.ctrl, makeProfileSolid(rectOutline(0.074, -56e-4, 0.0835, -16e-4, 1e-3), 2 * FRAME_HALF + 14e-4, { b: 5e-4 }));
      for (let [station, height, radius] of [[TRIGGER_U, -68e-4, 17e-4], [0.06, 22e-4, 19e-4], [5e-3, -6e-3, 16e-4]]) addFrame(skins.ctrl, makeCrossCylinder(radius, 2 * FRAME_HALF + 5e-4, { y: height, u: station, seg: 10 }));
      addFrame(skins.mark, makePistolDecal("serial", 0.019, 38e-4, FRAME_HALF + 2e-4, 53e-4, 0.104, "R"), makePistolDecal("warn", 0.036, 36e-4, -(FRAME_HALF + 2e-4), 52e-4, 0.105, "L"));
    }
    let addSlideStop = (material, ...geometries) => addPart("slideStop", material, ...geometries);
    if (addSlideStop(skins.ctrl, makeProfileSolid([[0.061, 6e-4, 8e-4], [0.061, 5e-3, 8e-4], [0.045, 58e-4], [0.045, 2e-3]], 11e-4, { x: -(FRAME_HALF + 55e-5), b: pick(3e-4) })), addSlideStop(skins.ctrl, makeProfileSolid(rectOutline(0.03, 12e-4, 0.046, 68e-4, 12e-4), 18e-4, { x: -(FRAME_HALF + 9e-4), b: pick(6e-4) })), detailed) for (let i = 0; i < 4; i++) addSlideStop(skins.ctrl, makeProfileSolid(rectOutline(0.032 + i * 34e-4, 66e-4, 0.0333 + i * 34e-4, 73e-4), 15e-4, { x: -(FRAME_HALF + 9e-4), b: 2e-4 }));
    let addMagRelease = (material, ...geometries) => addPart("magRelease", material, ...geometries);
    if (addMagRelease(skins.ctrl, makeProfileSolid(rectOutline(0.0195, -0.0275, 0.0285, -0.0195, 2e-3), 3e-3, { x: -0.0146, b: pick(8e-4) })), detailed) for (let i = 0; i < 3; i++) addMagRelease(skins.ctrl, makeProfileSolid(rectOutline(0.0211 + i * 25e-4, -0.0262, 0.0219 + i * 25e-4, -0.0208), 5e-4, { x: -0.01625, b: 1e-4 }));
    addPart("trigger", skins.frame, makeProfileSolid(BLADE_PATH, 7e-3, isWorld ? { b: 0 } : { b: 15e-4, bs: 2, soft: true })), detailed && (addPart("trigger", skins.ctrl, makeCrossCylinder(15e-4, 74e-4, { y: -0.01, u: TRIGGER_U, seg: 8 })), addPart("trigBlade", skins.frame, makeProfileSolid(strokeOutline([[TRIGGER_U + 1e-3, -0.014], [TRIGGER_U + 1e-4, -0.02], [TRIGGER_U - 3e-4, -0.0266]], 2e-3), 2e-3, { b: 5e-4 })));
  }
  {
    let magBase = config.magP, addMag = (material, ...geometries) => addPart("mag", material, ...geometries), addMagRounds = (material, ...geometries) => addPart("magRounds", material, ...geometries);
    if (addMag(skins.base, makeProfileSolid(magBase.base, magBase.baseW, isWorld ? { b: 1e-3 } : { b: 22e-4, bs: 2, soft: true })), detailed) {
      let magHalf = MAG_WIDTH / 2, easeClamped = (value) => value <= 0 ? 0 : value >= 1 ? 1 : value * value * (3 - 2 * value), magHalfAt = (height) => magHalf + (68e-4 - magHalf) * easeClamped((height - -0.0265) / (-85e-4 - -0.0265)), heights = [magBase.yb];
      for (let height = magBase.yb + 0.012; height < -0.0265 - 6e-3; height += 0.014) heights.push(height);
      for (let i = 0; i <= 6; i++) heights.push(-0.0265 + (-85e-4 - -0.0265) * i / 6);
      heights.push(MAG_TOP_Y - 3e-3, MAG_TOP_Y), addMag(skins.magSteel, buildRoundedLoft(heights, magHalfAt));
      let lipY = MAG_TOP_Y, frontZ = gripFrontAt(lipY), rearZ = gripBackAt(lipY);
      addMag(skins.magLip, makePlanSolid(magSection(lipY, 68e-4), 12e-4, { y: lipY - 12e-4, b: 3e-4, holes: [magSection(lipY, 68e-4, 1e-3, 16e-4)] })), addMag(materials.black, makePlanSolid(magSection(lipY, 68e-4, 6e-4, 2e-3), 3e-4, { y: lipY - 26e-4, b: 0 })), addMag(skins.magLip, makeProfileSolid(rectOutline(frontZ, lipY - 1e-3, frontZ + 24e-4, lipY + 6e-3, 8e-4), 2 * 68e-4 - 12e-4, { b: 5e-4 }));
      for (let side of [-1, 1]) addMag(skins.magLip, makeSectionSolid([[side * 68e-4, lipY - 1e-3], [side * 68e-4, lipY + 44e-4, 22e-4], [side * 36e-4, lipY + 8e-3, 5e-4], [side * 31e-4, lipY + 71e-4, 3e-4], [side * (68e-4 - 1e-3), lipY + 38e-4, 16e-4], [side * (68e-4 - 1e-3), lipY - 1e-3]], 0.0236, { u: frontZ + 1e-3, b: 4e-4 }));
      let windowLow = -0.03, windowHigh = magBase.yb + 0.0105;
      addMag(skins.magSteel, makeProfileSolid([[gripBackAt(windowLow) - 68e-4, windowLow, 14e-4], [gripBackAt(windowLow) - 0.01, windowLow, 14e-4], [gripBackAt(windowHigh) - 0.01, windowHigh, 14e-4], [gripBackAt(windowHigh) - 68e-4, windowHigh, 14e-4]], MAG_WIDTH + 8e-4, { b: 4e-4 })), addMag(skins.magSteel, makeProfileSolid([[gripFrontAt(windowLow) + 0.0118, windowLow - 6e-3, 24e-4], [gripFrontAt(windowLow) + 62e-4, windowLow - 6e-3, 24e-4], [gripFrontAt(windowHigh) + 62e-4, windowHigh, 24e-4], [gripFrontAt(windowHigh) + 0.0118, windowHigh, 24e-4]], MAG_WIDTH + 5e-4, { b: 25e-5 }));
      for (let side of [-1, 1]) addMag(materials.black, makeProfileSolid(rectOutline(gripBackAt(-0.034) - 92e-4, -0.0374, gripBackAt(-0.034) - 36e-4, -0.032, 6e-4), 6e-4, { x: side * (MAG_WIDTH / 2 - 18e-5), b: 0 }));
      let numberMarks = magBase.yb < -0.11 ? [[-0.044, "5"], [-0.062, "10"], [-0.08, "15"], [-0.098, "20"]] : [[-0.044, "5"], [-0.062, "10"], [-0.08, "15"]];
      for (let [height, label] of numberMarks) {
        let station = gripFrontAt(height) + 9e-3;
        addMag(materials.black, makeCrossCylinder(23e-4, MAG_WIDTH + 75e-5, { y: height, u: station, seg: 14 })), addMagRounds(skins.brass, makeCrossCylinder(18e-4, MAG_WIDTH + 9e-4, { y: height, u: station, seg: 12 })), addMag(skins.mark, makePistolDecal("n" + label, 52e-4, 36e-4, MAG_WIDTH / 2 + 2e-4, height, station + 68e-4, "R"), makePistolDecal("n" + label, 52e-4, 36e-4, -(MAG_WIDTH / 2 + 2e-4), height, station + 68e-4, "L"));
      }
      {
        let holeAxis = vec3(0, Math.sin(Math.atan(RAKE_SLOPE)), Math.cos(Math.atan(RAKE_SLOPE)));
        for (let height = -0.036; height > magBase.yb + 0.012; height -= 0.011) {
          let holeCentre = gunVec(0, height, gripFrontAt(height));
          addMag(materials.black, orientedDisc(15e-4, 3e-4, holeCentre, holeAxis, 10)), addMagRounds(skins.brass, orientedDisc(105e-5, 5e-4, holeCentre, holeAxis, 8));
        }
      }
      for (let i = 0; i < 3; i++) addMag(skins.base, makeProfileSolid(rectOutline(gripFrontAt(magBase.y1 + 4e-3) + 6e-3, magBase.y1 + 2e-3 + i * 17e-4, gripBackAt(magBase.y1 + 4e-3) - 1e-3, magBase.y1 + 3e-3 + i * 17e-4, 4e-4), magBase.baseW + 8e-4, { b: 3e-4 }));
      {
        let centreU = (gripBackAt(magBase.y1) + gripFrontAt(magBase.y1)) / 2 + 2e-3, down = vec3(0, -1, 0);
        addMag(materials.black, orientedDisc(42e-4, 3e-4, gunVec(0, magBase.y1 - 3e-5, centreU), down, 16)), addMag(skins.ctrl, orientedDisc(32e-4, 5e-4, gunVec(0, magBase.y1 - 1e-4, centreU), down, 14)), addMag(skins.base, makeProfileSolid(rectOutline(centreU + 75e-4, magBase.y1 - 4e-4, centreU + 9e-3, magBase.y1 + 4e-4), magBase.baseW * 0.62, { b: 2e-4 }), makeProfileSolid(rectOutline(centreU - 9e-3, magBase.y1 - 4e-4, centreU - 75e-4, magBase.y1 + 4e-4), magBase.baseW * 0.62, { b: 2e-4 }));
      }
      let addToRounds = (name, geometry) => addMagRounds(skins[name], geometry);
      addPistolRound(addToRounds, 0, lipY + 3e-3, frontZ + 32e-4, 0.045, 18), addPistolRound(addToRounds, -8e-4, lipY - 687e-5, gripFrontAt(lipY - 687e-5) + 3e-3, 0.03, 10);
      let addFollower = (...geometries) => addPart("magFollower", skins.follower, ...geometries);
      addFollower(makeProfileSolid([[frontZ + 32e-4, lipY - 16e-4], [rearZ - 36e-4, lipY - 16e-4], [rearZ - 36e-4, lipY + 16e-4, 1e-3], [frontZ + 0.015, lipY + 46e-4, 3e-3], [frontZ + 32e-4, lipY + 5e-3, 1e-3]], 0.0106, { b: 9e-4, bs: 2, soft: true })), addFollower(makeProfileSolid([[frontZ + 45e-4, lipY + 46e-4], [rearZ - 6e-3, lipY + 12e-4], [rearZ - 6e-3, lipY + 24e-4, 6e-4], [frontZ + 0.015, lipY + 56e-4, 2e-3], [frontZ + 45e-4, lipY + 6e-3, 6e-4]], 3e-3, { b: 6e-4 })), addFollower(makeProfileSolid(rectOutline(rearZ - 0.0125, lipY + 4e-4, rearZ - 5e-3, lipY + 4e-3, 6e-4), 24e-4, { x: -42e-4, b: 5e-4 }));
    }
  }
}
var getTune = (name, fallback) => (globalThis.WEAPON_TUNE || {})[name] ?? fallback, pistolWorldCache = /* @__PURE__ */ new Map(), PISTOL_ADS = 0.26, FRAG_POSITION = gunVec(-0.12, -0.06, 0.02);
function normalizePistolBuild(build) {
  let config = build || {};
  return { camo: config.camo || "factory", optic: config.optic === "reflex" ? "reflex" : "irons", muzzle: config.muzzle === "suppressor" || config.muzzle === "comp" ? config.muzzle : "none", underbarrel: config.underbarrel === "laser" ? "laser" : "none", magazine: config.magazine === "ext" ? "ext" : "std" };
}
function buildPistol(options = {}) {
  let config = normalizePistolBuild(options.build), isWorld = options.detail === "world", started = performance.now(), optic = config.optic === "reflex" ? buildOptic("microdot") : null, muzzle = config.muzzle !== "none" ? buildMuzzle(config.muzzle, { caliber: "pistol" }) : null, laser = config.underbarrel === "laser" ? buildUnderbarrel("laser", { mount: "rail" }) : null, overhang = muzzle ? BORE_Y + muzzle.radius - SLIDE_TOP : 0, sightHeight = optic ? optic.height - 22e-4 - optic.window[1] / 6 : overhang > 3e-3 ? Math.min(0.0125, Math.max(0.01, overhang + 36e-4)) : 58e-4, partConfig = { lo: isWorld, optic: !!optic, threaded: !!muzzle, sightH: sightHeight, magP: getMagBase(config.magazine) }, muzzlePoint = gunVec(0, BORE_Y, muzzle ? 0.1475 : SLIDE_FRONT + 14e-4), opticPoint = gunVec(0, SLIDE_TOP - 22e-4, -4e-3), underPoint = gunVec(0, RAIL_Y, GUARD_FRONT), anchors = { muzzle: muzzle ? muzzlePoint.clone().add(vec3(0, 0, -muzzle.length)) : muzzlePoint.clone(), eject: gunVec(0.0105, 0.0315, 0.039), ejectDir: vec3(0.72, 0.58, 0.38).normalize(), sight: optic ? opticPoint.clone().add(optic.eye).add(vec3(0, 0, -PISTOL_ADS)) : gunVec(0, SLIDE_TOP + sightHeight - 4e-4, -0.0385), gripR: new THREE.Object3D(), gripL: new THREE.Object3D() };
  laser && laser.laser && (anchors.laser = underPoint.clone().add(laser.laser)), anchors.gripR.name = "gripR", anchors.gripL.name = "gripL";
  let hip = { pos: vec3(0.06, -0.062, -0.3), rot: new THREE.Euler(0.03, 0.07, -0.02) };
  if (isWorld) {
    let root = new THREE.Group();
    root.name = "gun_pistol";
    let cacheKey = [config.optic, config.muzzle, config.underbarrel, config.magazine, config.camo].join("."), cached = pistolWorldCache.get(cacheKey);
    if (!cached) {
      let materials = getPistolMaterials(), plain = [], painted = [], camoMaterial = getCamoMaterial(config.camo, "metal"), tint = new THREE.Color(), collect = (material, geometry, matrix) => {
        if (material.transparent) return;
        if (matrix && (geometry = geometry.clone().applyMatrix4(matrix)), camoMaterial && (material === materials.slide || material === materials.frame || material === materials.base)) {
          painted.push(geometry);
          return;
        }
        tint.copy(material.userData && material.userData.base && material.userData.base.isColor ? material.userData.base : material.color || tint.set(2105378)), material.emissive && material.emissiveIntensity > 1 && tint.copy(material.emissive);
        let colors = geometry.attributes.color.array;
        for (let at = 0; at < colors.length; at += 3) colors[at] = tint.r, colors[at + 1] = tint.g, colors[at + 2] = tint.b;
        plain.push(geometry);
      };
      buildPistolParts((part, material, ...geometries) => {
        if (!(part === "chamberRound" || part === "magRounds" || part === "magFollower")) for (let geometry of geometries) collect(material, geometry);
      }, partConfig);
      let shared = getWeaponMaterials(), railTop = SLIDE_TOP - 22e-4;
      muzzle && collect(shared.alu, makeBoreCylinder(muzzle.radius, muzzle.length, { y: BORE_Y, u: 0.1475, seg: 20 })), optic && (collect(shared.aluLt, makeProfileSolid(rectOutline(-0.0275, railTop, 0.019, railTop + 6e-3), 0.027, { b: 0 })), collect(shared.aluLt, makeSectionSolid([[-0.0135, railTop + 5e-3], [0.0135, railTop + 5e-3], [0.0135, railTop + 0.024], [95e-4, railTop + 0.028], [-95e-4, railTop + 0.028], [-0.0135, railTop + 0.024]], 8e-3, { u: 9e-3, b: 0, holes: [[[-0.0105, railTop + 0.0105], [0.0105, railTop + 0.0105], [0.0105, railTop + 0.024], [-0.0105, railTop + 0.024]]] }))), laser && collect(shared.alu, makeProfileSolid(rectOutline(GUARD_FRONT - 0.029, RAIL_Y - 0.031, GUARD_FRONT + 0.029, RAIL_Y + 5e-3, 4e-3), 0.036, { b: 0 })), cached = { plain: plain.length ? Vn(plain, false) : null, paint: painted.length ? projectBoxUvs(Vn(painted, false)) : null, cm: camoMaterial }, pistolWorldCache.set(cacheKey, cached);
    }
    if (cached.plain) {
      let mesh = new THREE.Mesh(cached.plain, getWeaponMaterials().world);
      mesh.castShadow = mesh.receiveShadow = true, root.add(mesh);
    }
    if (cached.paint) {
      let mesh = new THREE.Mesh(cached.paint, cached.cm);
      mesh.castShadow = mesh.receiveShadow = true, root.add(mesh);
    }
    return anchors.gripR.position.set(4e-3, -0.05, 0.012), anchors.gripL.position.set(-0.014, -0.062, -6e-3), root.add(anchors.gripR, anchors.gripL), { id: "pistol", root: root, anchors: anchors, hip: hip, adsDist: PISTOL_ADS, hands: null, clips: null, build: options.build || null, mounts: null, resetPose() {
    } };
  }
  let root = new THREE.Group(), parts = {}, batches = {}, materials = getPistolMaterials();
  root.name = "gun_pistol", buildPistolParts((part, material, ...geometries) => {
    (batches[part] || (batches[part] = createPartBatcher())).add(material, ...geometries);
  }, partConfig);
  for (let name of ["slide", "barrel", "trigger", "slideStop", "magRelease", "mag", "chamberRound"]) {
    let node = addMovingPart(root, parts, name, PISTOL_PIVOTS[name]);
    batches[name].build(node, PISTOL_PIVOTS[name]);
  }
  let addChildPart = (parent, name, hidden) => {
    let group = new THREE.Group();
    return group.name = name, group.userData.keep = true, group.userData.rest = PISTOL_PIVOTS[name].clone().sub(PISTOL_PIVOTS[parent]), group.position.copy(group.userData.rest), hidden && (group.userData.hidden = true, group.visible = false), parts[parent].add(group), parts[name] = group, batches[name].build(group, PISTOL_PIVOTS[name]), group;
  };
  addChildPart("trigger", "trigBlade"), addChildPart("mag", "magRounds"), addChildPart("mag", "magFollower", true);
  {
    let node = addMovingPart(root, parts, "frag", FRAG_POSITION);
    node.userData.hidden = true, node.visible = false, node.add(buildGrenade());
  }
  batches[""].build(root);
  let addMount = (parent, name, position) => {
    let node = new THREE.Object3D();
    return node.name = "mount_" + name, node.position.copy(position), parent !== root && node.position.sub(parent.userData.rest), parent.add(node), node;
  }, mountNodes = { optic: addMount(parts.slide, "optic", opticPoint), muzzle: addMount(parts.barrel, "muzzle", muzzlePoint), underbarrel: addMount(root, "underbarrel", underPoint) };
  if (optic && mountNodes.optic.add(optic.group), muzzle && mountNodes.muzzle.add(muzzle.group), laser && mountNodes.underbarrel.add(laser.group), config.camo !== "factory" && getCamoMaterial(config.camo, "metal")) {
    let camoParts = /* @__PURE__ */ new Map([[materials.slide, "metal"], [materials.frame, "polymer"], [materials.base, "polymer"], [materials.gripTex, "furniture"]]), rootInverse = new THREE.Matrix4(), toRoot = new THREE.Matrix4();
    root.updateMatrixWorld(true), rootInverse.copy(root.matrixWorld).invert(), root.traverse((node) => {
      !node.isMesh || !camoParts.has(node.material) || (node.geometry = projectBoxUvs(node.geometry, toRoot.multiplyMatrices(rootInverse, node.matrixWorld)), node.material = getCamoMaterial(config.camo, camoParts.get(node.material)));
    });
  }
  if (config.camo !== "factory") for (let attachment of [optic, muzzle, laser]) attachment && applyAttachmentCamo(attachment, config.camo);
  root.add(anchors.gripR, anchors.gripL);
  let gun = { id: "pistol", root: root, parts: parts, anchors: anchors, mounts: mountNodes, hip: hip, adsDist: PISTOL_ADS, build: options.build || null, underKind: config.underbarrel, opticKind: config.optic, magKind: config.magazine, magP: partConfig.magP, dims: { TRAVEL: MAG_PIVOT_EXT, BORE: BORE_Y, ST: SLIDE_TOP, SB: SLIDE_BASE_Y, sightH: sightHeight, mf: gripBackAt, mb: gripFrontAt, MT0: MAG_TOP_Y } };
  gun.setSlide = (travel) => {
    let movingParts = parts, ratio = Math.min(1, Math.max(0, (travel - 12e-4) / 45e-4)), ease = ratio * ratio * (3 - 2 * ratio);
    movingParts.slide.position.z = movingParts.slide.userData.rest.z + travel, movingParts.barrel.position.z = movingParts.barrel.userData.rest.z + Math.min(travel, 3e-3), movingParts.barrel.rotation.set(0.021 * ease, 0, 0), movingParts.chamberRound.position.z = movingParts.chamberRound.userData.rest.z + Math.min(travel, 0.03);
  };
  gun.attachments = {};
  if (optic) gun.attachments.optic = optic;
  if (muzzle) gun.attachments.muzzle = muzzle;
  if (laser) gun.attachments.underbarrel = laser;
  gun.tris = countTriangles(root);
  return gun;
}
var SHOTGUN = { BORE: 0.042, TUBEY: 0.0145, RW: 0.0195, RB: 45e-4, RT: 0.0585, U0: 0.022, U1: 0.228, RAIL0: 0.064, RAIL1: 0.174, RAILY: 0.059, PUMP0: 0.314, PUMP1: 0.474, STROKE: 0.082, BOLT: 0.076, UNLOCK: 6e-3, MUZ: 0.64, TUBE_STD: 0.552, TUBE_EXT: 0.626, PORT: { u0: 0.13, u1: 0.206, y0: 0.0315, y1: 0.0525 }, LOAD: { u0: 0.104, u1: 0.206, hw: 0.0136, top: 0.0538 }, SHELL: { r: 0.0101, len: 0.06, rim: 0.0112, head: 0.016 }, SHELL_REST: [0, 0.0145, 0.166], LIFT_PIVOT: [0, 6e-3, 0.06] }, { BORE: SG_BORE, TUBEY: SG_TUBE_Y, RW: SG_RECV_HALF, RB: SG_RECV_RADIUS, RT: SG_RECV_TOP, U0: SG_RECV_REAR, U1: SG_RECV_FRONT, RAIL0: SG_RAIL_REAR, RAIL1: SG_RAIL_FRONT, RAILY: SG_RAIL_Y, PUMP0: SG_PUMP_REAR, PUMP1: SG_PUMP_FRONT, MUZ: SG_MUZZLE, PORT: SG_PORT, LOAD: SG_LOAD, SHELL: SG_SHELL } = SHOTGUN, SG_RIB_Y = SG_RAIL_Y + 75e-4, SG_SIGHT_Y = SG_RIB_Y + 0.0125, SG_PUMP_R = 0.0236, SG_PUMP_WIDEN = 1.07, SG_PUMP_TOP = SG_TUBE_Y + 0.019, SG_TUNNEL_R = 0.0142, stripShellFlags = (points) => points.map((point) => [point[0], point[1]]), clampTo = (value, low, high) => value < low ? low : value > high ? high : value, sgSmooth = (from, to, value) => {
  let ratio = clampTo((value - from) / (to - from), 0, 1);
  return ratio * ratio * (3 - 2 * ratio);
};
function makeTrackCurve(keys) {
  let count = keys.length, channels = keys[0].length - 1;
  return (station, out = new Array(channels)) => {
    if (station <= keys[0][0]) {
      for (let channel = 0; channel < channels; channel++) out[channel] = keys[0][channel + 1];
      return out;
    }
    if (station >= keys[count - 1][0]) {
      for (let channel = 0; channel < channels; channel++) out[channel] = keys[count - 1][channel + 1];
      return out;
    }
    let at = 0;
    for (; station > keys[at + 1][0]; ) at++;
    let before = keys[Math.max(0, at - 1)], here = keys[at], next = keys[at + 1], after = keys[Math.min(count - 1, at + 2)], span = next[0] - here[0], ratio = (station - here[0]) / span, square = ratio * ratio, cube = square * ratio;
    for (let channel = 1; channel <= channels; channel++) {
      let startSlope = (next[channel] - before[channel]) / (next[0] - before[0]) * span, endSlope = (after[channel] - here[channel]) / (after[0] - here[0]) * span;
      out[channel - 1] = (2 * cube - 3 * square + 1) * here[channel] + (cube - 2 * square + ratio) * startSlope + (-2 * cube + 3 * square) * next[channel] + (cube - square) * endSlope;
    }
    return out;
  };
}
function loftSections(stations, sectionAt, options = {}) {
  let sections = stations.map((station, index) => sectionAt(station, index)), count = stations.length, ringSize = sections[0].length, dists = [0];
  for (let station = 1; station < count; station++) {
    let sum = 0;
    for (let point = 0; point < ringSize; point++) sum += Math.hypot(sections[station][point][0] - sections[station - 1][point][0], sections[station][point][1] - sections[station - 1][point][1], stations[station] - stations[station - 1]);
    dists.push(dists[station - 1] + sum / ringSize);
  }
  let length = dists[count - 1], positions = [], uvs = [], indices = [], girth = 0;
  {
    let middle = sections[count >> 1];
    for (let y = 0; y < ringSize; y++) {
      let here = middle[y], next = middle[(y + 1) % ringSize];
      girth += Math.hypot(here[0] - next[0], here[1] - next[1]);
    }
  }
  for (let row = 0; row < count; row++) for (let y = 0; y <= ringSize; y++) {
    let point = sections[row][y % ringSize];
    positions.push(point[0], point[1], -stations[row]), options.metric ? uvs.push(dists[row], y / ringSize * girth) : uvs.push(dists[row] / length, y / ringSize);
  }
  for (let row = 0; row < count - 1; row++) for (let y = 0; y < ringSize; y++) {
    let at = row * (ringSize + 1) + y, next = at + 1, above = at + ringSize + 1, aboveNext = above + 1;
    indices.push(at, above, next, next, above, aboveNext);
  }
  for (let [capped, ringIndex] of [[options.capA, 0], [options.capB, count - 1]]) {
    if (!capped) continue;
    let sumX = 0, sumY = 0;
    for (let point of sections[ringIndex]) sumX += point[0] / ringSize, sumY += point[1] / ringSize;
    let rimStart = positions.length / 3;
    for (let i = 0; i <= ringSize; i++) {
      let point = sections[ringIndex][i % ringSize];
      positions.push(point[0], point[1], -stations[ringIndex]), uvs.push(options.metric ? dists[ringIndex] : dists[ringIndex] / length, options.metric ? i / ringSize * girth : i / ringSize);
    }
    let centre = positions.length / 3;
    positions.push(sumX, sumY, -stations[ringIndex]), uvs.push(options.metric ? dists[ringIndex] : dists[ringIndex] / length, 0.5);
    for (let i = 0; i < ringSize; i++) ringIndex === 0 ? indices.push(centre, rimStart + i, rimStart + i + 1) : indices.push(centre, rimStart + i + 1, rimStart + i);
  }
  let geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3)), geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  let centreZ = 0, centreY = 0, centreX = 0;
  for (let at = 0; at < positions.length; at += 3) centreX += positions[at], centreY += positions[at + 1], centreZ += positions[at + 2];
  centreX /= positions.length / 3, centreY /= positions.length / 3, centreZ /= positions.length / 3;
  let volume = 0;
  for (let at = 0; at < indices.length; at += 3) {
    let indexA = indices[at] * 3, indexB = indices[at + 1] * 3, indexC = indices[at + 2] * 3, ax = positions[indexA] - centreX, ay = positions[indexA + 1] - centreY, az = positions[indexA + 2] - centreZ, bx = positions[indexB] - centreX, by = positions[indexB + 1] - centreY, bz = positions[indexB + 2] - centreZ, cx = positions[indexC] - centreX, cy = positions[indexC + 1] - centreY, cz = positions[indexC + 2] - centreZ;
    volume += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  if (volume < 0) for (let at = 0; at < indices.length; at += 3) {
    let swap = indices[at + 1];
    indices[at + 1] = indices[at + 2], indices[at + 2] = swap;
  }
  geometry.setIndex(indices), geometry = options.flat ? geometry.toNonIndexed() : th(geometry, options.crease ?? 0.75), options.flat && geometry.computeVertexNormals();
  let scratch = [0, 0];
  return { geo: geometry, at: (along, around, target) => {
    let dist = along * length, row = 0;
    for (; row < count - 2 && dists[row + 1] < dist; ) row++;
    let blend = dists[row + 1] > dists[row] ? clampTo((dist - dists[row]) / (dists[row + 1] - dists[row]), 0, 1) : 0, slot = (around % 1 + 1) % 1 * ringSize, left = Math.floor(slot) % ringSize, frac = slot - Math.floor(slot), right = (left + 1) % ringSize, ringA = sections[row], ringB = sections[row + 1];
    return scratch[0] = (ringA[left][0] * (1 - frac) + ringA[right][0] * frac) * (1 - blend) + (ringB[left][0] * (1 - frac) + ringB[right][0] * frac) * blend, scratch[1] = (ringA[left][1] * (1 - frac) + ringA[right][1] * frac) * (1 - blend) + (ringB[left][1] * (1 - frac) + ringB[right][1] * frac) * blend, target.set(scratch[0], scratch[1], -(stations[row] * (1 - blend) + stations[row + 1] * blend));
  }, L: length, per: girth };
}
function roundedProfile(spec, steps) {
  let points = [], halfWidth = spec[2], topDepth = spec[3], bottomDepth = spec[4], height = spec[0] - spec[1];
  if (topDepth + bottomDepth > height) {
    let scale = height / (topDepth + bottomDepth);
    topDepth *= scale, bottomDepth *= scale;
  }
  let topCentre = spec[0] - topDepth, bottomCentre = spec[1] + bottomDepth;
  for (let i = 0; i <= steps; i++) {
    let angle = Math.PI * i / steps, cos = Math.cos(angle), sin = Math.sin(angle);
    points.push([halfWidth * Math.sign(cos) * Math.pow(Math.abs(cos), 2 / spec[5]), topCentre + topDepth * Math.pow(sin, 2 / spec[5])]);
  }
  for (let i = 0; i <= steps; i++) {
    let angle = Math.PI * i / steps, cos = -Math.cos(angle), sin = Math.sin(angle);
    points.push([halfWidth * Math.sign(cos) * Math.pow(Math.abs(cos), 2 / spec[6]), bottomCentre - bottomDepth * Math.pow(sin, 2 / spec[6])]);
  }
  return points;
}
function halfWidthAtHeight(spec, height) {
  let topDepth = spec[3], bottomDepth = spec[4], span = spec[0] - spec[1];
  if (topDepth + bottomDepth > span) {
    let scale = span / (topDepth + bottomDepth);
    topDepth *= scale, bottomDepth *= scale;
  }
  let topCentre = spec[0] - topDepth, bottomCentre = spec[1] + bottomDepth;
  return height > spec[0] || height < spec[1] ? 0 : height > topCentre ? spec[2] * Math.pow(Math.max(0, 1 - Math.pow((height - topCentre) / topDepth, spec[5])), 1 / spec[5]) : height < bottomCentre ? spec[2] * Math.pow(Math.max(0, 1 - Math.pow((bottomCentre - height) / bottomDepth, spec[6])), 1 / spec[6]) : spec[2];
}
var STOCK_SECTIONS = [[-0.295, 0.0165, -0.101, 0.0208, 0.014, 0.014, 2.8, 2.8], [-0.25, 0.02, -0.09, 0.0208, 0.014, 0.015, 2.6, 2.5], [-0.2, 0.024, -0.079, 0.0204, 0.013, 0.016, 2.5, 2.4], [-0.15, 0.0272, -0.069, 0.0196, 0.012, 0.016, 2.5, 2.3], [-0.12, 0.0275, -0.07, 0.019, 0.012, 0.016, 2.5, 2.3], [-0.104, 0.025, -0.0745, 0.0188, 0.013, 0.015, 2.4, 2.3], [-0.09, 0.02, -0.081, 0.0187, 0.014, 0.013, 2.3, 2.4], [-0.078, 0.014, -0.085, 0.0186, 0.015, 0.012, 2.2, 2.6], [-0.066, 92e-4, -0.086, 0.0184, 0.016, 0.014, 2.2, 2.6], [-0.054, 68e-4, -0.081, 0.018, 0.016, 0.02, 2.2, 2.3], [-0.04, 6e-3, -0.067, 0.0176, 0.016, 0.023, 2.2, 2.2], [-0.026, 66e-4, -0.05, 0.0174, 0.0155, 0.023, 2.2, 2.2], [-0.012, 85e-4, -0.033, 0.0176, 0.015, 0.021, 2.2, 2.2], [0, 0.0128, -0.018, 0.0182, 0.014, 0.016, 2.4, 2.3], [0.01, 0.0215, -65e-4, 0.0192, 0.012, 0.01, 2.8, 2.8], [0.022, 0.033, 15e-4, 0.0187, 9e-3, 4e-3, 3.4, 3.6]], stockSectionAt = makeTrackCurve(STOCK_SECTIONS), STOCK_STATIONS = [-0.295, -0.272, -0.246, -0.218, -0.19, -0.165, -0.146, -0.132, -0.121, -0.112, -0.104, -0.097, -0.09, -0.083, -0.076, -0.069, -0.062, -0.055, -0.048, -0.041, -0.034, -0.027, -0.02, -0.013, -6e-3, 0, 5e-3, 0.01, 0.014, 0.018, 0.022], PUMP_GROOVES = 11, GROOVE_PITCH = 0.0128, GROOVE_START = SG_PUMP_REAR + 0.016;
function pumpRadiusAt(station) {
  let radius = SG_PUMP_R;
  for (let i = 0; i < PUMP_GROOVES; i++) {
    let dist = Math.abs(station - (GROOVE_START + i * GROOVE_PITCH));
    dist < 24e-4 && (radius -= 15e-4 * (1 - sgSmooth(5e-4, 24e-4, dist)));
  }
  let endDist = Math.min(station - SG_PUMP_REAR, SG_PUMP_FRONT - station);
  return endDist < 45e-4 && (radius -= 45e-4 * (1 - Math.sqrt(Math.max(0, 1 - Math.pow(1 - endDist / 45e-4, 2))))), radius;
}
function pumpSection(radius, angles) {
  let drop = SG_BORE - SG_TUBE_Y;
  return angles.map((angle) => {
    let cos = Math.cos(angle), sin = Math.sin(angle), wide = SG_PUMP_WIDEN * cos, reach = radius;
    if (sin > 0) {
      reach = Math.min(reach, (SG_PUMP_TOP - SG_TUBE_Y) / sin);
      let qa = wide * wide + sin * sin, qb = drop * drop * sin * sin - qa * (drop * drop - SG_TUNNEL_R * SG_TUNNEL_R);
      qb > 0 && (reach = Math.min(reach, (drop * sin - Math.sqrt(qb)) / qa));
    }
    return [SG_PUMP_WIDEN * reach * cos, SG_TUBE_Y + reach * sin];
  });
}
function pumpAngles(detailed) {
  let drop = SG_BORE - SG_TUBE_Y, lipAngle = Math.asin(clampTo((SG_PUMP_TOP - SG_TUBE_Y) / SG_PUMP_R, -1, 1)), tunnelAngle = Math.atan2((SG_PUMP_TOP - SG_TUBE_Y) * SG_PUMP_WIDEN, Math.sqrt(Math.max(1e-9, SG_TUNNEL_R * SG_TUNNEL_R - Math.pow(drop - (SG_PUMP_TOP - SG_TUBE_Y), 2)))), angles = [], addArc = (from, to, steps) => {
    for (let i = 0; i < steps; i++) angles.push(from + (to - from) * i / steps);
  }, left = Math.PI - lipAngle, right = lipAngle;
  return addArc(left, Math.PI + 0.35, detailed ? 4 : 2), addArc(Math.PI + 0.35, 2 * Math.PI - 0.35, detailed ? 12 : 5), addArc(2 * Math.PI - 0.35, 2 * Math.PI + right, detailed ? 4 : 2), addArc(right, tunnelAngle, detailed ? 2 : 1), addArc(tunnelAngle, Math.PI - tunnelAngle, detailed ? 5 : 2), addArc(Math.PI - tunnelAngle, left, detailed ? 2 : 1), angles;
}
function makeNoise3(seed) {
  let random = makeRandom(seed), table = new Float32Array(4096);
  for (let i = 0; i < 4096; i++) table[i] = random();
  let hash = (ix, iy, iz) => table[(Math.imul(ix, 73856093) ^ Math.imul(iy, 19349663) ^ Math.imul(iz, 83492791)) & 4095], ease = (value) => value * value * (3 - 2 * value), lerp = (from, to, ratio) => from + (to - from) * ratio, noise3 = (px, py, pz) => {
    let ix = Math.floor(px), iy = Math.floor(py), iz = Math.floor(pz), fx = ease(px - ix), fy = ease(py - iy), fz = ease(pz - iz);
    return lerp(lerp(lerp(hash(ix, iy, iz), hash(ix + 1, iy, iz), fx), lerp(hash(ix, iy + 1, iz), hash(ix + 1, iy + 1, iz), fx), fy), lerp(lerp(hash(ix, iy, iz + 1), hash(ix + 1, iy, iz + 1), fx), lerp(hash(ix, iy + 1, iz + 1), hash(ix + 1, iy + 1, iz + 1), fx), fy), fz);
  };
  return { noise: noise3, fbm: (px, py, pz, octaves) => {
    let amp = 0.5, sum = 0, total = 0;
    for (let i = 0; i < octaves; i++) sum += amp * noise3(px, py, pz), total += amp, px *= 2.03, py *= 2.03, pz *= 2.03, amp *= 0.5;
    return sum / total;
  } };
}
var getWoodTune = (name, fallback) => (globalThis.WEAPON_TUNE || {})[name] ?? fallback;
function woodTone(u, v, depth, noise, cut) {
  let du = u - 0.055 - depth * 0.09, dv = v + 0.11 * cut.off + depth * 0.22 * cut.skew, radius = Math.hypot(du, dv);
  radius += (noise.fbm(u * 6, v * 6, depth * 1.6, 3) - 0.5) * 0.075 + (noise.fbm(u * 30, v * 30, depth * 5, 2) - 0.5) * 4e-3;
  let rings = radius / 9e-3, frac = rings - Math.floor(rings), latewood = sgSmooth(0.25, 0.85, frac) * (1 - sgSmooth(0.85, 1, frac)), figure = noise.fbm(u * 44, v * 44, depth * 2.2, 4), patch = sgSmooth(0.46, 0.74, noise.fbm(u * 13 + 7, v * 13, depth * 1.2 + 3, 3)), streaks = sgSmooth(0.61, 0.66, noise.fbm(u * 90 + 3, v * 90, depth * 1, 3)), pores = sgSmooth(0.7, 0.9, noise.fbm(u * 900, v * 900, depth * 150, 2)) * (0.4 + 0.6 * frac), mask = sgSmooth(0.42, 0.72, noise.fbm(u * 7 + 11, v * 7, depth * 2.4, 2)), curl = (Math.sin(depth * 250 + noise.fbm(u * 16, v * 16, depth * 9, 2) * 28) * 0.5 + 0.5) * mask + 0.5 * (1 - mask), fine = noise.fbm(u * 420, v * 420, depth * 9, 2), mottle = noise.fbm(u * 9 + 2, v * 9, depth * 6 + 5, 3);
  return clampTo(0.58 + (figure - 0.5) * getWoodTune("ws", 0.36) + (mottle - 0.5) * 0.3 - latewood * getWoodTune("wl", 0.034) - patch * getWoodTune("wm", 0.2) - streaks * 0.17 - pores * 0.2 + (fine - 0.5) * 0.22 + (curl - 0.5) * 0.17 * cut.curl, 0, 1);
}
var WOOD_RAMP = [[19, 11, 7], [38, 22, 13], [61, 37, 22], [86, 54, 33], [110, 73, 47]];
function paintWoodTexture(width, height, pointAt, seed, cut) {
  let canvas = newCanvas(width, height), ctx = canvas.getContext("2d"), image = ctx.createImageData(width, height), pixels = image.data, point = new THREE.Vector3(), noise = makeNoise3(seed);
  for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
    pointAt((column + 0.5) / width, (row + 0.5) / height, point);
    let tone = woodTone(point.x, point.y, point.z, noise, cut) * (WOOD_RAMP.length - 1), band = Math.min(WOOD_RAMP.length - 2, Math.floor(tone)), ratio = tone - band, low = WOOD_RAMP[band], high = WOOD_RAMP[band + 1], at = (row * width + column) * 4;
    pixels[at] = low[0] + (high[0] - low[0]) * ratio, pixels[at + 1] = low[1] + (high[1] - low[1]) * ratio, pixels[at + 2] = low[2] + (high[2] - low[2]) * ratio, pixels[at + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  let texture = makeCanvasTexture(canvas);
  return texture.flipY = false, texture.colorSpace = THREE.SRGBColorSpace, texture.anisotropy = 8, texture.wrapS = THREE.ClampToEdgeWrapping, texture.wrapT = THREE.RepeatWrapping, texture;
}
var shotgunMaterials = null;
function getShotgunMaterials() {
  if (shotgunMaterials) return shotgunMaterials;
  let materials = getWeaponMaterials(), random = makeRandom(71), size = 256, tint = (source, color, roughness, wear, envIntensity = 1) => {
    let copy = source.clone();
    return copy.color.set(color), copy.roughness = roughness, copy.envMapIntensity = envIntensity, copy.userData = { base: new THREE.Color(color), wear: wear }, copy;
  }, grit = new Float32Array(size * size);
  for (let i = 0; i < grit.length; i++) grit[i] = random();
  let noise = makeNoise3(5), maps = makeDetailMaps(size, (column, row) => {
    let line = noise.noise(column / 18, row / 1.3, 0.5);
    return (line > 0.62 ? -(line - 0.62) * 3.2 : 0) + noise.noise(column / 60, row / 5, 9) * 0.25 + grit[row * size + column] * 0.05;
  }, 2.2, (column, row) => 0.42 + 0.3 * noise.noise(column / 18, row / 1.3, 0.5) + 0.12 * noise.noise(column / 40, row / 40, 4)), woodCache = {}, makeWood = (name, makeMap, repeatU, repeatV) => {
    if (woodCache[name]) return woodCache[name];
    let material = new THREE.MeshPhysicalMaterial({ map: makeMap(), roughness: 1, metalness: 0, clearcoat: getWoodTune("wcc", 0.34), clearcoatRoughness: getWoodTune("wcr", 0.3), normalMap: cloneRepeated(maps.n, repeatU, repeatV), normalScale: new THREE.Vector2(0.55, 0.55), roughnessMap: cloneRepeated(maps.r, repeatU, repeatV) });
    return material.userData = { base: new THREE.Color(4860437), wear: 1 }, woodCache[name] = material;
  }, checkerMaps = (() => {
    let tilt = toRadians(16), sin = Math.sin(tilt), cos = Math.cos(tilt), spacing = 1.45, lineWidth = 0.55, sinEdge = Math.sin(toRadians(32)), cosEdge = Math.cos(toRadians(32)), heights = new Float32Array(512 * 256), edgeMap = new Float32Array(512 * 256), wearMap = new Float32Array(512 * 256), checkerNoise = makeNoise3(41), originA = -73.7 / 2 * sin + 30 / 2 * cos, originB = 73.7 / 2 * sin + 30 / 2 * cos, triangleWave = (value) => 1 - Math.abs(2 * (value - Math.floor(value)) - 1);
    for (let row = 0; row < 256; row++) for (let column = 0; column < 512; column++) {
      let u = (column + 0.5) / 512 * 73.7, v = (row + 0.5) / 256 * 30, lineA = -u * sin + v * cos, lineB = u * sin + v * cos, edge = Math.min(13.4 - Math.abs(v - 30 / 2), (35.2 - Math.abs(u - 73.7 / 2)) * sinEdge - Math.abs(v - 30 / 2) * cosEdge), at = row * 512 + column;
      edgeMap[at] = edge;
      let wear = clampTo(1.15 * (1 - sgSmooth(0.8, 5.5, edge)) + 1.5 * sgSmooth(0.52, 0.78, checkerNoise.fbm(u * 0.16, v * 0.16, 2.5, 3)) - 0.15, 0, 1);
      wearMap[at] = wear;
      let groove = Math.min(triangleWave(lineA / spacing), triangleWave(lineB / spacing));
      heights[at] = edge < 0.25 ? 1 : edge < 0.8 ? 0.05 : Math.min(groove, 1 - 0.72 * wear);
    }
    let makeLayer = (srgb) => {
      let canvas = newCanvas(512, 256), ctx = canvas.getContext("2d");
      return { c: canvas, g: ctx, img: ctx.createImageData(512, 256), srgb: srgb };
    }, albedo = makeLayer(true), normal = makeLayer(false), rough = makeLayer(false), slopeU = lineWidth / (73.7 / 512), slopeV = lineWidth / (30 / 256);
    for (let row = 0; row < 256; row++) for (let column = 0; column < 512; column++) {
      let at = row * 512 + column, pixel = at * 4, level = heights[at], riseU = heights[row * 512 + Math.min(511, column + 1)] - heights[row * 512 + Math.max(0, column - 1)], riseV = heights[Math.min(255, row + 1) * 512 + column] - heights[Math.max(0, row - 1) * 512 + column], nx = -riseU * 0.5 * slopeU, ny = -riseV * 0.5 * slopeV, invLength = 1 / Math.hypot(nx, ny, 1);
      normal.img.data[pixel] = (nx * invLength * 0.5 + 0.5) * 255, normal.img.data[pixel + 1] = (ny * invLength * 0.5 + 0.5) * 255, normal.img.data[pixel + 2] = (invLength * 0.5 + 0.5) * 255, normal.img.data[pixel + 3] = 255;
      let rubbed = level >= 1 - 0.72 * wearMap[at] - 1e-4 && edgeMap[at] >= 0.8 ? wearMap[at] : 0, shade = 0.4 + 0.46 * level + 0.5 * rubbed, speckle = 0.92 + 0.16 * checkerNoise.noise(column * 0.9, row * 0.9, 7);
      albedo.img.data[pixel] = Math.min(255, 58 * shade * speckle), albedo.img.data[pixel + 1] = Math.min(255, 31 * shade * speckle), albedo.img.data[pixel + 2] = Math.min(255, 15 * shade * speckle), albedo.img.data[pixel + 3] = edgeMap[at] > 0.25 ? 255 : 0;
      let gloss = clampTo(0.92 - 0.42 * rubbed - 0.1 * level, 0.3, 1) * 255;
      rough.img.data[pixel] = rough.img.data[pixel + 1] = rough.img.data[pixel + 2] = gloss, rough.img.data[pixel + 3] = 255;
    }
    let finishLayer = (layer) => {
      layer.g.putImageData(layer.img, 0, 0);
      let texture = makeCanvasTexture(layer.c);
      return texture.flipY = false, texture.anisotropy = 8, layer.srgb && (texture.colorSpace = THREE.SRGBColorSpace), texture;
    }, chequerMat = new THREE.MeshStandardMaterial({ map: finishLayer(albedo), normalMap: finishLayer(normal), roughnessMap: finishLayer(rough), roughness: 1, metalness: 0, normalScale: new THREE.Vector2(1.9, 1.9), alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    return chequerMat.userData = { base: new THREE.Color(2889483), wear: 1 }, chequerMat;
  })(), shellMat = paintShellMaterial(), canvas = newCanvas(1024, 256), ctx = canvas.getContext("2d"), cells = {};
  ctx.fillStyle = "#fff", ctx.textBaseline = "middle";
  let labelFont = (size, weight = 600) => weight + " " + size + 'px Bahnschrift, "Segoe UI", Arial, sans-serif', addLabel = (name, left, top, width, height, paint) => {
    ctx.save(), ctx.translate(left, top), paint(width, height), ctx.restore(), cells[name] = [left / 1024, 1 - (top + height) / 256, (left + width) / 1024, 1 - top / 256];
  };
  addLabel("gauge", 0, 0, 640, 64, () => {
    ctx.font = labelFont(40, 700), ctx.fillText("12 GA", 6, 34), ctx.font = labelFont(30), ctx.fillText("FOR 2\xBE AND 3 INCH SHELLS", 150, 35);
  }), addLabel("maker", 0, 72, 800, 56, () => {
    ctx.font = labelFont(30), ctx.fillText("HALCYON ARMS  \xB7  ORBITAL WORKS  \xB7  CYL BORE  \xB7  STEEL SHOT OK", 6, 30);
  }), addLabel("proof", 0, 136, 200, 80, () => {
    ctx.lineWidth = 4, ctx.strokeStyle = "#fff", ctx.beginPath(), ctx.arc(38, 40, 28, 0, 6.283), ctx.stroke(), ctx.font = labelFont(30, 700), ctx.fillText("GH", 17, 42), ctx.strokeRect(84, 14, 52, 52), ctx.fillText("P", 100, 42), ctx.font = labelFont(24, 700), ctx.fillText("N", 152, 42);
  }), addLabel("safe", 220, 136, 150, 80, () => {
    ctx.font = labelFont(26, 700), ctx.fillText("PUSH", 4, 22), ctx.fillText("SAFE", 4, 56), ctx.beginPath(), ctx.moveTo(96, 40), ctx.lineTo(140, 40), ctx.lineTo(126, 28), ctx.moveTo(140, 40), ctx.lineTo(126, 52), ctx.lineWidth = 5, ctx.strokeStyle = "#fff", ctx.stroke();
  });
  let x = makeCanvasTexture(canvas);
  x.anisotropy = 8, x.colorSpace = THREE.SRGBColorSpace;
  let marks = materials.mark.clone();
  return marks.map = x, marks.userData = { base: new THREE.Color(6974576), wear: 1, cells: cells }, shotgunMaterials = { mark: marks, sgDecal: (name, width, centerX, centerY, station, side) => {
    let cell = cells[name], height = width * ((cell[3] - cell[1]) * 256) / ((cell[2] - cell[0]) * 1024), geometry = new THREE.PlaneGeometry(width, height), uvs = geometry.attributes.uv;
    for (let at = 0; at < uvs.count; at++) uvs.setXY(at, cell[0] + uvs.getX(at) * (cell[2] - cell[0]), cell[1] + uvs.getY(at) * (cell[3] - cell[1]));
    return geometry.rotateY(side < 0 ? -Math.PI / 2 : Math.PI / 2), geometry.translate(centerX, centerY, -station), normalizeGeometry(geometry);
  }, blued: tint(materials.steel, 2106153, getWoodTune("brg", 0.45), 2.1, getWoodTune("ben", 0.85)), bluedMatte: tint(materials.steel, 2303531, getWoodTune("mrg", 0.9), 2.1, 0.5), carrier: tint(materials.steel, 5001044, getWoodTune("crg", 0.85), 1.6, 0.6), tubeSteel: tint(materials.steel, 2369067, 0.38, 1.9), barrel: tint(materials.steel, 1908516, 0.34, 1.8), bolt: tint(materials.steelBright, 10132898, 0.24, 1.2), plate: tint(materials.alu, 1776671, getWoodTune("prg", 0.95), 2.4, getWoodTune("pen", 0.5)), pad: tint(materials.rubber, 789517, 0.9, 1), spacer: tint(materials.poly, 14209732, 0.6, 1), riser: tint(materials.leather, 1184532, 0.74, 1), wood: makeWood, chequer: checkerMaps, shell: shellMat, pores: maps };
}
var SHELL_ATLAS = { W: 1024, H: 512, SW: 640, LT: 0.07, DX: 939, DR: 82, DY: [86, 256, 426], SX0: 664, SX1: 836, FOLDS: 6 };
function paintShellMaterial() {
  let { W: width, H: height, SW: sideWidth, LT: rimTop, DX: discX, DR: discRadius, DY: discYs, SX0: stripLeft, SX1: stripRight, FOLDS: folds } = SHELL_ATLAS, random = makeRandom(1207), noise = makeNoise3(77), pxPerMetre = height / rimTop, uScale = sideWidth / (2 * Math.PI * SG_SHELL.r), capScale = discRadius / SG_SHELL.rim, rowAt = (station) => height - station * pxPerMetre, colorCanvas = newCanvas(width, height), colorCtx = colorCanvas.getContext("2d"), bumpCanvas = newCanvas(width, height), bumpCtx = bumpCanvas.getContext("2d"), roughCanvas = newCanvas(width, height), roughCtx = roughCanvas.getContext("2d"), roughMetal = (rough, metal) => `rgb(255,${Math.round(rough * 255)},${Math.round(metal * 255)})`, greyHeight = (level) => {
    let value = Math.round(128 + level * 127);
    return `rgb(${value},${value},${value})`;
  }, fontOf = (size, weight = 700) => `${weight} ${size}px Bahnschrift, "Segoe UI", Arial, sans-serif`;
  bumpCtx.fillStyle = greyHeight(0), bumpCtx.fillRect(0, 0, width, height), roughCtx.fillStyle = roughMetal(0.9, 0), roughCtx.fillRect(0, 0, width, height), colorCtx.fillStyle = "#1a1512", colorCtx.fillRect(0, 0, width, height);
  let headRow = rowAt(SG_SHELL.head), crimpRow = rowAt(0.0548);
  {
    let gradient = colorCtx.createLinearGradient(0, 0, 0, headRow);
    gradient.addColorStop(0, "#84120e"), gradient.addColorStop(0.22, "#a21811"), gradient.addColorStop(0.8, "#a61912"), gradient.addColorStop(1, "#8e1510"), colorCtx.fillStyle = gradient, colorCtx.fillRect(0, 0, sideWidth, headRow);
  }
  roughCtx.fillStyle = roughMetal(0.36, 0), roughCtx.fillRect(0, 0, sideWidth, headRow);
  let ribCount = 80, ribPitch = sideWidth / ribCount;
  for (let i = 0; i < ribCount; i++) {
    let ribX = i * ribPitch;
    colorCtx.fillStyle = `rgba(40,0,0,${0.16 + 0.1 * random()})`, colorCtx.fillRect(ribX, crimpRow - 6, 1.6, headRow - crimpRow + 6), colorCtx.fillStyle = "rgba(255,120,90,0.10)", colorCtx.fillRect(ribX + ribPitch * 0.5, crimpRow - 6, 1.4, headRow - crimpRow + 6), bumpCtx.fillStyle = greyHeight(-0.5), bumpCtx.fillRect(ribX, crimpRow - 4, 2, headRow - crimpRow + 4), bumpCtx.fillStyle = greyHeight(0.3), bumpCtx.fillRect(ribX + ribPitch * 0.45, crimpRow - 4, 2.4, headRow - crimpRow + 4);
  }
  colorCtx.fillStyle = "rgba(30,0,0,0.35)", colorCtx.fillRect(sideWidth * 0.5 - 1, 0, 1.5, headRow), bumpCtx.fillStyle = greyHeight(0.5), bumpCtx.fillRect(sideWidth * 0.5 - 1.5, 0, 3, headRow);
  for (let i = 0; i < 2 * folds; i++) {
    let foldX = (i + 0.5) / (2 * folds) * sideWidth, isValley = i % 2 === 0, gradient = colorCtx.createLinearGradient(0, crimpRow + 10, 0, 0);
    gradient.addColorStop(0, "rgba(40,0,0,0)"), gradient.addColorStop(0.3, isValley ? "rgba(40,0,0,0.5)" : "rgba(255,150,120,0.28)"), gradient.addColorStop(1, isValley ? "rgba(40,0,0,0.6)" : "rgba(255,150,120,0.34)"), colorCtx.fillStyle = gradient, colorCtx.fillRect(foldX - 1.5, 0, 3, crimpRow + 10), bumpCtx.fillStyle = greyHeight(isValley ? -0.8 : 0.6), bumpCtx.fillRect(foldX - 2, 0, 4, crimpRow + 4);
  }
  {
    let gradient = colorCtx.createLinearGradient(0, 0, 0, crimpRow);
    gradient.addColorStop(0, "rgba(255,190,170,0.20)"), gradient.addColorStop(1, "rgba(255,190,170,0)"), colorCtx.fillStyle = gradient, colorCtx.fillRect(0, 0, sideWidth, crimpRow);
  }
  let printColor = "#f2e2b4";
  for (let centreX of [sideWidth * 0.25, sideWidth * 0.75]) colorCtx.save(), colorCtx.translate(centreX, (crimpRow + headRow) / 2 + 4), colorCtx.rotate(-Math.PI / 2), colorCtx.textAlign = "center", colorCtx.textBaseline = "middle", colorCtx.fillStyle = printColor, colorCtx.font = fontOf(64, 800), colorCtx.fillText("00 BUCK", 0, -46), colorCtx.font = fontOf(33, 700), colorCtx.fillText("BREACHER  12 GA", 0, 8), colorCtx.font = fontOf(23, 600), colorCtx.fillText("2\xBE IN \xB7 9 PELLETS \xB7 1325 FPS", 0, 46), colorCtx.fillRect(-128, 70, 256, 5), colorCtx.font = fontOf(17, 600), colorCtx.fillText("GH-ARMS  LOT 24B-0932", 0, 92), colorCtx.restore(), roughCtx.save(), roughCtx.translate(centreX, (crimpRow + headRow) / 2 + 4), roughCtx.rotate(-Math.PI / 2), roughCtx.textAlign = "center", roughCtx.textBaseline = "middle", roughCtx.fillStyle = roughMetal(0.55, 0), roughCtx.font = fontOf(64, 800), roughCtx.fillText("00 BUCK", 0, -46), roughCtx.font = fontOf(33, 700), roughCtx.fillText("BREACHER  12 GA", 0, 8), roughCtx.restore();
  colorCtx.fillStyle = printColor, colorCtx.fillRect(0, crimpRow + 12, sideWidth, 3), colorCtx.fillRect(0, crimpRow + 19, sideWidth, 1.5), colorCtx.fillStyle = "rgba(40,0,0,0.5)", colorCtx.fillRect(0, headRow - 5, sideWidth, 5);
  for (let i = 0; i < 90; i++) {
    let px = random() * sideWidth, py = crimpRow + random() * (headRow - crimpRow), length = 6 + random() * 34, width = 0.6 + random() * 1.2;
    colorCtx.fillStyle = `rgba(255,205,190,${0.05 + 0.13 * random()})`, colorCtx.fillRect(px, py, width, length), roughCtx.fillStyle = roughMetal(0.6, 0), roughCtx.fillRect(px, py, width, length);
  }
  {
    let gradient = colorCtx.createLinearGradient(0, headRow, 0, height);
    gradient.addColorStop(0, "#c7a04e"), gradient.addColorStop(0.5, "#d8b662"), gradient.addColorStop(0.86, "#cfa954"), gradient.addColorStop(1, "#e6cb82"), colorCtx.fillStyle = gradient, colorCtx.fillRect(0, headRow, sideWidth, height - headRow);
  }
  roughCtx.fillStyle = roughMetal(0.3, 1), roughCtx.fillRect(0, headRow, sideWidth, height - headRow);
  for (let row = Math.floor(headRow); row < height; row++) {
    let grain = random();
    colorCtx.fillStyle = grain > 0.5 ? `rgba(255,240,190,${(grain - 0.5) * 0.22})` : `rgba(70,45,10,${(0.5 - grain) * 0.26})`, colorCtx.fillRect(0, row, sideWidth, 1), roughCtx.fillStyle = roughMetal(0.24 + 0.16 * grain, 1), roughCtx.fillRect(0, row, sideWidth, 1);
  }
  for (let i = 0; i < 60; i++) {
    let px = random() * sideWidth, py = headRow + random() * (height - headRow), radius = 5 + random() * 22, gradient = colorCtx.createRadialGradient(px, py, 0, px, py, radius);
    gradient.addColorStop(0, `rgba(96,62,22,${0.1 + 0.14 * random()})`), gradient.addColorStop(1, "rgba(96,62,22,0)"), colorCtx.fillStyle = gradient, colorCtx.fillRect(px - radius, py - radius, 2 * radius, 2 * radius);
  }
  for (let station of [0.0104, 0.0128]) {
    let row = rowAt(station);
    colorCtx.fillStyle = "rgba(60,36,6,0.55)", colorCtx.fillRect(0, row - 2, sideWidth, 4), colorCtx.fillStyle = "rgba(255,236,170,0.30)", colorCtx.fillRect(0, row + 2, sideWidth, 1.2), bumpCtx.fillStyle = greyHeight(-0.85), bumpCtx.fillRect(0, row - 2.5, sideWidth, 5), roughCtx.fillStyle = roughMetal(0.5, 1), roughCtx.fillRect(0, row - 2, sideWidth, 4), bumpCtx.strokeStyle = greyHeight(-0.2), bumpCtx.lineWidth = 1, bumpCtx.beginPath();
    for (let px = -8; px < sideWidth + 8; px += 4) bumpCtx.moveTo(px, row + 2.5), bumpCtx.lineTo(px + 5, row - 2.5);
    bumpCtx.stroke();
  }
  colorCtx.fillStyle = "rgba(50,30,6,0.5)", colorCtx.fillRect(0, headRow, sideWidth, 2.5), colorCtx.fillStyle = "rgba(255,240,180,0.35)", colorCtx.fillRect(0, headRow + 2.5, sideWidth, 1.5), bumpCtx.fillStyle = greyHeight(0.5), bumpCtx.fillRect(0, headRow, sideWidth, 4);
  {
    let row = rowAt(19e-4);
    colorCtx.fillStyle = "rgba(60,36,6,0.45)", colorCtx.fillRect(0, row - 2, sideWidth, 3), colorCtx.fillStyle = "rgba(255,244,200,0.45)", colorCtx.fillRect(0, row + 1, sideWidth, height - row), roughCtx.fillStyle = roughMetal(0.2, 1), roughCtx.fillRect(0, row + 1, sideWidth, height - row);
  }
  {
    let gradient = colorCtx.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, "#5a2a1c"), gradient.addColorStop(0.12, "#2b201b"), gradient.addColorStop(1, "#0d0c0b"), colorCtx.fillStyle = gradient, colorCtx.fillRect(stripLeft, 0, stripRight - stripLeft, height);
  }
  for (let i = 0; i < 260; i++) colorCtx.fillStyle = `rgba(${150 + 60 * random()},${130 + 50 * random()},${110 + 40 * random()},${0.03 + 0.07 * random()})`, colorCtx.fillRect(stripLeft + random() * (stripRight - stripLeft), random() * height, 1 + random() * 2, 4 + random() * 40);
  roughCtx.fillStyle = roughMetal(0.92, 0), roughCtx.fillRect(stripLeft - 8, 0, stripRight - stripLeft + 16, height);
  let onDisc = (disc, draw) => {
    for (let layer of [colorCtx, bumpCtx, roughCtx]) layer.save(), layer.translate(discX, discYs[disc]);
    draw();
    for (let layer of [colorCtx, bumpCtx, roughCtx]) layer.restore();
  }, fillRing = (layer, inner, outer, style) => {
    layer.fillStyle = style, layer.beginPath(), layer.arc(0, 0, outer, 0, 6.2832), layer.arc(0, 0, inner, 0, 6.2832, true), layer.fill("evenodd");
  }, paintHeadstamp = (disc, fired) => onDisc(disc, () => {
    let outerR = discRadius + 3, primerR = 31e-4 * capScale, pocketR = 38e-4 * capScale;
    {
      let gradient = colorCtx.createRadialGradient(0, 0, pocketR, 0, 0, outerR);
      gradient.addColorStop(0, "#caa552"), gradient.addColorStop(0.7, "#d6b560"), gradient.addColorStop(0.93, "#cda852"), gradient.addColorStop(1, "#ecd590"), fillRing(colorCtx, 0, outerR, gradient);
    }
    fillRing(roughCtx, 0, outerR, roughMetal(0.3, 1));
    for (let radius = pocketR; radius < outerR; radius += 1) {
      let grain = random();
      colorCtx.strokeStyle = grain > 0.5 ? `rgba(255,240,190,${(grain - 0.5) * 0.3})` : `rgba(70,45,10,${(0.5 - grain) * 0.3})`, colorCtx.lineWidth = 1, colorCtx.beginPath(), colorCtx.arc(0, 0, radius, 0, 6.2832), colorCtx.stroke(), roughCtx.strokeStyle = roughMetal(0.22 + 0.18 * grain, 1), roughCtx.lineWidth = 1, roughCtx.beginPath(), roughCtx.arc(0, 0, radius, 0, 6.2832), roughCtx.stroke();
    }
    let stampText = (text, angle, size) => {
      for (let [layer, style] of [[colorCtx, "rgba(58,36,8,0.82)"], [bumpCtx, greyHeight(-0.9)], [roughCtx, roughMetal(0.55, 1)]]) layer.save(), layer.rotate(angle), layer.translate(0, -71e-4 * capScale), layer.font = fontOf(size, 800), layer.textAlign = "center", layer.textBaseline = "middle", layer.fillStyle = style, layer.fillText(text, 0, 0), layer.restore();
    };
    stampText("12", 0, 25), stampText("12", Math.PI, 25), stampText("GH", Math.PI / 2, 21), stampText("GA", -Math.PI / 2, 21);
    for (let turns of [0.25, 0.75, 1.25, 1.75]) stampText("\u2605", turns * Math.PI, 13);
    fillRing(colorCtx, primerR, pocketR, "#3a2610"), fillRing(bumpCtx, primerR - 1, pocketR + 1, greyHeight(-0.9)), fillRing(colorCtx, primerR - 0.5, primerR + 2.2, fired ? "rgba(40,20,12,0.9)" : "rgba(150,26,18,0.85)"), fillRing(roughCtx, primerR, pocketR, roughMetal(0.7, 0.3));
    {
      let gradient = colorCtx.createRadialGradient(-primerR * 0.25, -primerR * 0.3, 0, 0, 0, primerR);
      gradient.addColorStop(0, "#f1eee6"), gradient.addColorStop(0.7, "#c9c6bd"), gradient.addColorStop(1, "#8f8c84"), fillRing(colorCtx, 0, primerR, gradient);
    }
    fillRing(roughCtx, 0, primerR, roughMetal(0.22, 1));
    {
      let gradient = bumpCtx.createRadialGradient(0, 0, 0, 0, 0, primerR);
      gradient.addColorStop(0, greyHeight(0.5)), gradient.addColorStop(1, greyHeight(0.1)), fillRing(bumpCtx, 0, primerR, gradient);
    }
    if (fired) {
      let dentX = 4e-4 * capScale, dentY = -3e-4 * capScale, dentR = 11e-4 * capScale;
      for (let [layer, core, edge] of [[colorCtx, "rgba(30,26,22,0.95)", "rgba(30,26,22,0)"], [bumpCtx, greyHeight(-1), greyHeight(0.2)]]) {
        let gradient = layer.createRadialGradient(dentX, dentY, 0, dentX, dentY, dentR);
        gradient.addColorStop(0, core), gradient.addColorStop(0.55, core), gradient.addColorStop(1, edge), layer.fillStyle = gradient, layer.beginPath(), layer.arc(dentX, dentY, dentR, 0, 6.2832), layer.fill();
      }
      {
        let soot = colorCtx.createRadialGradient(0, 0, pocketR, 0, 0, pocketR * 2.3);
        soot.addColorStop(0, "rgba(30,22,16,0.6)"), soot.addColorStop(1, "rgba(30,22,16,0)"), fillRing(colorCtx, pocketR, pocketR * 2.3, soot), fillRing(roughCtx, pocketR, pocketR * 1.8, roughMetal(0.7, 0.6));
      }
    }
  });
  paintHeadstamp(0, false), paintHeadstamp(2, true), onDisc(1, () => {
    let crimpR = discRadius * 0.72;
    {
      let gradient = colorCtx.createRadialGradient(0, 0, 0, 0, 0, crimpR);
      gradient.addColorStop(0, "#7c120d"), gradient.addColorStop(0.5, "#a51912"), gradient.addColorStop(1, "#b21c14"), fillRing(colorCtx, 0, crimpR, gradient);
    }
    fillRing(roughCtx, 0, crimpR, roughMetal(0.42, 0));
    {
      let gradient = bumpCtx.createRadialGradient(0, 0, 0, 0, 0, crimpR);
      gradient.addColorStop(0, greyHeight(-0.5)), gradient.addColorStop(1, greyHeight(0.2)), fillRing(bumpCtx, 0, crimpR, gradient);
    }
    for (let i = 0; i < folds; i++) {
      let angle = (i + 0.5) / folds * 6.2832;
      for (let [layer, style, lineWidth] of [[colorCtx, "rgba(34,0,0,0.75)", 2.4], [bumpCtx, greyHeight(-1), 4.5]]) layer.save(), layer.rotate(angle), layer.strokeStyle = style, layer.lineWidth = lineWidth, layer.lineCap = "round", layer.beginPath(), layer.moveTo(1.5, 0), layer.lineTo(crimpR * 0.93, 0), layer.stroke(), layer.restore();
      colorCtx.save(), colorCtx.rotate(angle + 0.5 / folds * 6.2832);
      let gradient = colorCtx.createLinearGradient(0, 0, crimpR, 0);
      gradient.addColorStop(0.2, "rgba(255,170,140,0)"), gradient.addColorStop(0.75, "rgba(255,170,140,0.26)"), gradient.addColorStop(1, "rgba(255,170,140,0.05)"), colorCtx.strokeStyle = gradient, colorCtx.lineWidth = 7, colorCtx.beginPath(), colorCtx.moveTo(crimpR * 0.2, 0), colorCtx.lineTo(crimpR * 0.95, 0), colorCtx.stroke(), colorCtx.restore();
    }
    fillRing(colorCtx, 0, 4.5, "#2a0503"), fillRing(bumpCtx, 0, 5, greyHeight(-1));
  });
  let bumpData = bumpCtx.getImageData(0, 0, width, height).data, normalCanvas = newCanvas(width, height), normalCtx = normalCanvas.getContext("2d"), normalImage = normalCtx.createImageData(width, height), normalData = normalImage.data, colorImage = colorCtx.getImageData(0, 0, width, height), colorData = colorImage.data, heightAt = (px, py) => bumpData[(Math.min(height - 1, Math.max(0, py)) * width + Math.min(width - 1, Math.max(0, px))) * 4] / 255;
  for (let row = 0; row < height; row++) for (let column = 0; column < width; column++) {
    let at = (row * width + column) * 4, stretch = column < sideWidth ? uScale / pxPerMetre : 1, riseU = (heightAt(column + 1, row) - heightAt(column - 1, row)) * 2.2 * stretch, riseV = (heightAt(column, row + 1) - heightAt(column, row - 1)) * 2.2, invLength = 1 / Math.hypot(riseU, riseV, 1);
    normalData[at] = (-riseU * invLength * 0.5 + 0.5) * 255, normalData[at + 1] = (riseV * invLength * 0.5 + 0.5) * 255, normalData[at + 2] = (invLength * 0.5 + 0.5) * 255, normalData[at + 3] = 255;
    let shade = 0.94 + 0.12 * noise.fbm(column / 40, row / 40, 3.3, 3);
    colorData[at] *= shade, colorData[at + 1] *= shade, colorData[at + 2] *= shade;
  }
  normalCtx.putImageData(normalImage, 0, 0), colorCtx.putImageData(colorImage, 0, 0);
  let toTexture = (canvas, srgb) => {
    let texture = makeCanvasTexture(canvas);
    return srgb && (texture.colorSpace = THREE.SRGBColorSpace), texture.anisotropy = 8, texture;
  }, roughMap = toTexture(roughCanvas, false), material = new THREE.MeshStandardMaterial({ map: toTexture(colorCanvas, true), normalMap: toTexture(normalCanvas, false), normalScale: new THREE.Vector2(0.9, 0.9), roughnessMap: roughMap, metalnessMap: roughMap, roughness: 1, metalness: 1 });
  return material.name = "shell", material.userData = { base: new THREE.Color(9050644), wear: 1 }, material;
}
var shellCache = {};
function getShellGeometry(fired = false) {
  let key = fired ? "fired" : "live";
  if (shellCache[key]) return shellCache[key];
  let { W: atlasWidth, H: atlasHeight, SW: sideWidth, LT: rimTop, DX: discX, DR: discRadius, DY: discYs, SX0: stripLeft, SX1: stripRight, FOLDS: folds } = SHELL_ATLAS, segments = 6 * folds, length = SG_SHELL.len, radius = SG_SHELL.r, rimRadius = SG_SHELL.rim, wallRadius = radius + 3e-4, fullTurn = Math.PI * 2, positions = [], uvs = [], indices = [], foldShape = (segment) => 0.5 + 0.5 * Math.cos((segment / segments * folds - 0.5) * fullTurn), addWallRing = (station, ringRadius, pinch = 0) => {
    let start = positions.length / 3;
    for (let i = 0; i <= segments; i++) {
      let angle = i / segments * fullTurn, reach = ringRadius + pinch * (0.35 - foldShape(i));
      positions.push(Math.cos(angle) * reach, Math.sin(angle) * reach, length / 2 - station), uvs.push((1 - i / segments) * sideWidth / atlasWidth, station / rimTop);
    }
    return start;
  }, addCapRing = (disc, station, radius, pleatDepth = 0, uvRadius = radius) => {
    let start = positions.length / 3;
    for (let i = 0; i <= segments; i++) {
      let angle = i / segments * fullTurn, cos = Math.cos(angle), sin = Math.sin(angle);
      positions.push(cos * radius, sin * radius, length / 2 - station + pleatDepth * foldShape(i)), uvs.push((discX + cos * uvRadius / rimRadius * discRadius) / atlasWidth, 1 - (discYs[disc] - sin * uvRadius / rimRadius * discRadius) / atlasHeight);
    }
    return start;
  }, addStripRing = (station, radius, pinch = 0) => {
    let start = positions.length / 3;
    for (let i = 0; i <= segments; i++) {
      let angle = i / segments * fullTurn, reach = radius + pinch * (0.35 - foldShape(i));
      positions.push(Math.cos(angle) * reach, Math.sin(angle) * reach, length / 2 - station), uvs.push((stripLeft + (stripRight - stripLeft) * i / segments) / atlasWidth, 1 - (0.07 - station) / 0.045);
    }
    return start;
  }, joinRings = (ringA, ringB) => {
    for (let i = 0; i < segments; i++) indices.push(ringA + i, ringA + i + 1, ringB + i, ringA + i + 1, ringB + i + 1, ringB + i);
  }, addFan = (ring, station, centreU, centreV, flipped = false) => {
    let centre = positions.length / 3;
    positions.push(0, 0, length / 2 - station), uvs.push(centreU, centreV);
    for (let i = 0; i < segments; i++) flipped ? indices.push(centre, ring + i + 1, ring + i) : indices.push(centre, ring + i, ring + i + 1);
  }, joinChain = (rings) => {
    for (let i = 0; i < rings.length - 1; i++) joinRings(rings[i], rings[i + 1]);
  }, primerDisc = fired ? 2 : 0, rimU = discX / atlasWidth, discV = (disc) => 1 - discYs[disc] / atlasHeight;
  {
    let discRings = [];
    fired && discRings.push(addCapRing(primerDisc, 75e-5, 7e-4)), discRings.push(addCapRing(primerDisc, fired ? 12e-5 : -4e-5, 16e-4), addCapRing(primerDisc, 8e-5, 3e-3), addCapRing(primerDisc, 4e-4, 325e-5), addCapRing(primerDisc, 4e-4, 37e-4), addCapRing(primerDisc, 0, 4e-3), addCapRing(primerDisc, 0, rimRadius - 5e-4), addCapRing(primerDisc, 45e-5, rimRadius)), addFan(discRings[0], fired ? 95e-5 : -8e-5, rimU, discV(primerDisc), true), joinChain(discRings);
  }
  let wallRings = [addWallRing(45e-5, rimRadius), addWallRing(145e-5, rimRadius), addWallRing(185e-5, wallRadius + 12e-5), addWallRing(22e-4, wallRadius), addWallRing(0.01, wallRadius), addWallRing(0.0104, wallRadius - 16e-5), addWallRing(0.0108, wallRadius), addWallRing(0.0124, wallRadius), addWallRing(0.0128, wallRadius - 16e-5), addWallRing(0.0132, wallRadius), addWallRing(SG_SHELL.head - 3e-4, wallRadius), addWallRing(SG_SHELL.head, wallRadius - 12e-5), addWallRing(SG_SHELL.head + 1e-4, radius), addWallRing(0.035, radius), addWallRing(0.0548, radius)];
  if (fired) {
    wallRings.push(addWallRing(0.06, radius, 12e-5), addWallRing(0.065, radius + 1e-4, 42e-5), addWallRing(0.0688, radius + 3e-4, 62e-5), addWallRing(0.07, radius + 1e-4, 66e-5)), joinChain(wallRings);
    let innerRings = [addStripRing(0.07, radius - 5e-4, 6e-4), addStripRing(0.065, radius - 7e-4, 3e-4), addStripRing(0.05, radius - 8e-4), addStripRing(0.03, radius - 8e-4), addStripRing(0.0292, radius - 3e-3)];
    joinRings(wallRings[wallRings.length - 1], innerRings[0]), joinChain(innerRings), addFan(innerRings[innerRings.length - 1], 0.0286, (stripLeft + stripRight) / 2 / atlasWidth, 0.02);
  } else {
    wallRings.push(addWallRing(0.057, radius - 5e-4), addWallRing(0.0586, radius - 16e-4), addWallRing(0.05955, radius - 3e-3, 2e-4)), joinChain(wallRings);
    let foldRings = [addCapRing(1, 0.05955, radius - 3e-3, 0, 8e-3), addCapRing(1, 0.0596, 54e-4, 5e-4, 6e-3), addCapRing(1, 0.0593, 36e-4, 85e-5, 4e-3), addCapRing(1, 0.0588, 18e-4, 7e-4, 2e-3), addCapRing(1, 0.0582, 6e-4, 0, 7e-4)];
    {
      let from = wallRings[wallRings.length - 1] * 3, to = foldRings[0] * 3;
      for (let i = 0; i < (segments + 1) * 3; i++) positions[to + i] = positions[from + i];
    }
    joinChain(foldRings), addFan(foldRings[foldRings.length - 1], 0.0576, rimU, discV(1));
  }
  let volume = 0;
  for (let at = 0; at < indices.length; at += 3) {
    let first = indices[at] * 3, second = indices[at + 1] * 3, third = indices[at + 2] * 3;
    volume += positions[first] * (positions[second + 1] * positions[third + 2] - positions[second + 2] * positions[third + 1]) - positions[first + 1] * (positions[second] * positions[third + 2] - positions[second + 2] * positions[third]) + positions[first + 2] * (positions[second] * positions[third + 1] - positions[second + 1] * positions[third]);
  }
  if (volume < 0) for (let at = 0; at < indices.length; at += 3) {
    let swap = indices[at + 1];
    indices[at + 1] = indices[at + 2], indices[at + 2] = swap;
  }
  let geometry = new THREE.BufferGeometry();
  return geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3)), geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2)), geometry.setIndex(indices), geometry = th(geometry, 0.8), shellCache[key] = geometry;
}
function shellSection(topY, steps) {
  let shoulder = Math.min(0.0125, (topY - SG_RECV_RADIUS) * 0.45), shoulderY = topY - shoulder, lowerSteps = steps > 2 ? 2 : 1, inset = 7e-4, bottomLeft = [[-SG_RECV_HALF, SG_RECV_RADIUS + 22e-4 + inset]], bottomRight = [[SG_RECV_HALF - 22e-4 - inset, SG_RECV_RADIUS]], topRight = [[SG_RECV_HALF, shoulderY - inset]], topLeft = [[-75e-4 + inset, topY]];
  for (let step = 0; step <= lowerSteps; step++) {
    let angle = Math.PI * (1 + 0.5 * step / lowerSteps);
    bottomLeft.push([-SG_RECV_HALF + 22e-4 + 22e-4 * Math.cos(angle), SG_RECV_RADIUS + 22e-4 + 22e-4 * Math.sin(angle)]);
  }
  for (let step = 0; step <= lowerSteps; step++) {
    let angle = Math.PI * (1.5 + 0.5 * step / lowerSteps);
    bottomRight.push([SG_RECV_HALF - 22e-4 + 22e-4 * Math.cos(angle), SG_RECV_RADIUS + 22e-4 + 22e-4 * Math.sin(angle)]);
  }
  for (let step = 0; step <= steps; step++) {
    let angle = Math.PI / 2 * step / steps;
    topRight.push([75e-4 + (SG_RECV_HALF - 75e-4) * Math.cos(angle), shoulderY + shoulder * Math.sin(angle)]);
  }
  for (let step = 0; step <= steps; step++) {
    let angle = Math.PI / 2 * (1 + step / steps);
    topLeft.push([-75e-4 + (SG_RECV_HALF - 75e-4) * Math.cos(angle), shoulderY + shoulder * Math.sin(angle)]);
  }
  return bottomLeft.push([-SG_RECV_HALF + 22e-4 + inset, SG_RECV_RADIUS]), bottomRight.push([SG_RECV_HALF, SG_RECV_RADIUS + 22e-4 + inset]), topRight.push([75e-4 - inset, topY]), topLeft.push([-SG_RECV_HALF, shoulderY - inset]), { BL: bottomLeft, BR: bottomRight, SR: topRight, SL: topLeft, ys: shoulderY, sh: shoulder, xf: 75e-4 };
}
var shellOutline = (topY, steps) => {
  let parts = shellSection(topY, steps);
  return [...parts.BL, ...parts.BR, ...parts.SR, ...parts.SL];
}, receiverTopAt = (station) => station >= 0.066 ? SG_RECV_TOP : SG_RECV_TOP - (SG_RECV_TOP - 0.0343) * Math.pow((0.066 - station) / 0.044, 2.2), unusedShellCache = /* @__PURE__ */ new Map(), unusedFlag = true, SG_DEFAULT_BUILD = { camo: "factory", optic: "irons", muzzle: "none", underbarrel: "none", magazine: "std", stock: "std" };
function buildShotgun(options = {}) {
  let config = { ...SG_DEFAULT_BUILD, ...(options.build || {}) };
  let z = assembleShotgun(config, true);
  z.build = config;
  z.dims = z.dim;
  z.attachments = {};
  if (z.optic) z.attachments.optic = z.optic;
  for (let attachment of z.fitted || []) {
    if (attachment === z.optic) continue;
    if (attachment.caliber) z.attachments.muzzle = attachment;
    else z.attachments.underbarrel = attachment;
  }
  z.tris = countTriangles(z.root);
  return z;
}
function assembleShotgun(config, detailed) {
  let materials = getWeaponMaterials(), skins = getShotgunMaterials(), root = new THREE.Group(), parts = {};
  root.name = "gun_shotgun";
  let bodyBatch = createPartBatcher(), steelBatch = createPartBatcher(), bevelOptions = (opts) => detailed ? opts : { ...opts, b: 0, soft: false, cs: 1, bs: 1 }, sidePlate = (points, width, opts = {}) => makeProfileSolid(points, width, bevelOptions(opts)), sectionSlab = (points, length, opts = {}) => makeSectionSolid(points, length, bevelOptions(opts)), planSlab = (points, width, opts = {}) => makePlanSolid(points, width, bevelOptions(opts)), roundCount = (count) => detailed ? count : Math.max(8, Math.round(count * 0.6)), camo = config.camo && config.camo !== "factory" ? config.camo : null, fitted = [], addPart = (name, pivot, build, hidden = false) => {
    let group = addMovingPart(root, parts, name, pivot);
    hidden && (group.userData.hidden = true, group.visible = false);
    let batch = createPartBatcher(), children = build(batch, group) || [];
    batch.build(group, pivot);
    for (let child of children) child.position.sub(pivot), group.add(child);
    return group;
  }, arcSteps = detailed ? 6 : 3;
  {
    let shape = shellSection(SG_RECV_TOP, arcSteps), loadHalf = SG_LOAD.hw, loadTop = SG_LOAD.top, section = [...shape.BL, ...shape.BR, ...shape.SR, ...shape.SL], softOptions = { b: 0, soft: true }, addBlued = (geometry) => steelBatch.add(skins.blued, projectBoxUvs(geometry)), stations = detailed ? Array.from({ length: 23 }, (_, i) => 0.022 + 0.044 * i / 22) : [0.022, 0.03, 0.042, 0.054, 0.066];
    if (addBlued(normalizeGeometry(loftSections(stations, (station) => shellOutline(receiverTopAt(station), arcSteps), { metric: true, capA: true, crease: 0.9 }).geo)), addBlued(sectionSlab(section, SG_LOAD.u0 - 0.066, { ...softOptions, u: 0.066 })), detailed) {
      addBlued(sectionSlab([[-loadHalf, SG_RECV_RADIUS], ...shape.BL.slice().reverse(), ...shape.SL.slice().reverse(), ...shape.SR.slice().reverse(), ...shape.BR.slice().reverse(), [loadHalf, SG_RECV_RADIUS], [loadHalf, loadTop], [-loadHalf, loadTop]], SG_PORT.u0 - SG_LOAD.u0, { ...softOptions, u: SG_LOAD.u0 }));
      let angle = Math.asin((SG_PORT.y1 - shape.ys) / shape.sh), corner = [shape.xf + (SG_RECV_HALF - shape.xf) * Math.cos(angle), SG_PORT.y1], upper = shape.SR.filter((point) => point[1] > SG_PORT.y1 + 1e-5);
      addBlued(sectionSlab([[-loadHalf, SG_RECV_RADIUS], ...shape.BL.slice().reverse(), ...shape.SL.slice().reverse(), ...upper.reverse(), corner, [loadHalf, SG_PORT.y1], [loadHalf, loadTop], [-loadHalf, loadTop]], SG_PORT.u1 - SG_PORT.u0, { ...softOptions, u: SG_PORT.u0 })), addBlued(sectionSlab([[loadHalf, SG_RECV_RADIUS], ...shape.BR, [SG_RECV_HALF, SG_PORT.y0], [loadHalf, SG_PORT.y0]], SG_PORT.u1 - SG_PORT.u0, { ...softOptions, u: SG_PORT.u0 })), steelBatch.add(skins.blued, sidePlate(strokeOutline([[SG_PORT.u0 - 12e-4, SG_PORT.y0 - 12e-4], [SG_PORT.u1 + 12e-4, SG_PORT.y0 - 12e-4]], 12e-4), 14e-4, { x: SG_RECV_HALF - 4e-4, b: 6e-4 })), steelBatch.add(skins.blued, sidePlate(rectOutline(SG_PORT.u0 - 18e-4, SG_PORT.y0 - 16e-4, SG_PORT.u0, SG_PORT.y1 - 1e-3, 6e-4), 14e-4, { x: SG_RECV_HALF - 4e-4, b: 6e-4 }), sidePlate(rectOutline(SG_PORT.u1, SG_PORT.y0 - 16e-4, SG_PORT.u1 + 18e-4, SG_PORT.y1 - 1e-3, 6e-4), 14e-4, { x: SG_RECV_HALF - 4e-4, b: 6e-4 })), bodyBatch.add(materials.black, sidePlate(rectOutline(SG_LOAD.u0, SG_RECV_RADIUS + 4e-4, SG_LOAD.u1, loadTop), 3e-4, { x: -loadHalf + 3e-4, b: 0 }), sidePlate(rectOutline(SG_LOAD.u0, SG_RECV_RADIUS + 4e-4, SG_PORT.u0, loadTop), 3e-4, { x: loadHalf - 3e-4, b: 0 }), sidePlate(rectOutline(SG_PORT.u0, SG_RECV_RADIUS + 4e-4, SG_PORT.u1, SG_PORT.y0), 3e-4, { x: loadHalf - 3e-4, b: 0 })), bodyBatch.add(materials.black, sidePlate(rectOutline(SG_LOAD.u0, loadTop - 6e-4, SG_LOAD.u1, loadTop - 3e-4), 2 * loadHalf, { b: 0 }), sectionSlab(rectOutline(-loadHalf, SG_RECV_RADIUS, loadHalf, loadTop), 3e-4, { u: SG_LOAD.u0 + 2e-4, b: 0 }), sectionSlab(rectOutline(-loadHalf, SG_RECV_RADIUS, loadHalf, loadTop), 3e-4, { u: SG_LOAD.u1 - 6e-4, b: 0 })), bodyBatch.add(skins.bolt, makeLatheSolid([[SG_LOAD.u1 - 8e-4, 0.0103], [SG_LOAD.u1 - 3e-3, 0.0112], [SG_LOAD.u1 - 3e-3, 0.0138]], { y: SG_BORE, seg: 16 })), bodyBatch.add(materials.steel, makeLatheSolid([[SG_LOAD.u1 - 8e-4, 0.0105], [SG_LOAD.u1 - 22e-4, 0.0112], [SG_LOAD.u1 - 22e-4, 0.0128]], { y: SG_TUBE_Y, seg: 16 }));
      for (let side of [-1, 1]) bodyBatch.add(skins.bolt, sidePlate(rectOutline(SG_LOAD.u1 - 0.016, SG_TUBE_Y - 3e-3, SG_LOAD.u1 - 1e-3, SG_TUBE_Y + 3e-3, 1e-3), 12e-4, { x: side * (loadHalf - 12e-4), b: 4e-4 }));
    } else addBlued(sectionSlab(section, SG_LOAD.u1 - SG_LOAD.u0, { ...softOptions, u: SG_LOAD.u0 }));
    if (addBlued(sectionSlab(section, SG_RECV_FRONT - SG_LOAD.u1, { ...softOptions, u: SG_LOAD.u1 })), detailed) {
      for (let [left, start, right, end] of [[-0.0173, SG_LOAD.u0, -loadHalf - 1e-4, SG_LOAD.u1], [loadHalf + 1e-4, SG_LOAD.u0, 0.0173, SG_LOAD.u1], [-0.0173, SG_LOAD.u1, 0.0173, SG_RECV_FRONT - 4e-4]]) steelBatch.add(skins.bluedMatte, projectBoxUvs(planSlab(rectOutline(left, start, right, end), 25e-5, { y: SG_RECV_RADIUS - 25e-5, b: 0 })));
      steelBatch.add(skins.blued, sectionSlab(shellOutline(SG_RECV_TOP - 12e-4, arcSteps).map((point) => [point[0] * 0.95, SG_RECV_RADIUS + 1e-3 + (point[1] - SG_RECV_RADIUS) * 0.965]), 22e-4, { u: SG_RECV_FRONT - 2e-4, b: 8e-4 }));
      for (let [station, height] of [[0.058, 0.0165], [0.118, 0.02]]) bodyBatch.add(materials.steel, makeCrossCylinder(26e-4, 2 * SG_RECV_HALF + 6e-4, { y: height, u: station, seg: 10 }));
      for (let side of [-1, 1]) bodyBatch.add(materials.black, makeCrossCylinder(11e-4, 2e-4, { x: side * (SG_RECV_HALF + 35e-5), y: 0.0165, u: 0.058, seg: 6 }), makeCrossCylinder(11e-4, 2e-4, { x: side * (SG_RECV_HALF + 35e-5), y: 0.02, u: 0.118, seg: 6 }));
      bodyBatch.add(materials.mark, makeMarking("sg", 0.07, 0.02, -(SG_RECV_HALF + 25e-5), 0.033, 0.156, -1)), bodyBatch.add(skins.mark, skins.sgDecal("gauge", 0.062, SG_RECV_HALF + 25e-5, 0.0185, 0.08, 1), skins.sgDecal("proof", 0.012, SG_RECV_HALF + 25e-5, 0.04, 0.214, 1), skins.sgDecal("proof", 0.011, -(SG_RECV_HALF + 25e-5), 0.013, 0.212, -1));
      {
        let decal = skins.sgDecal("maker", 0.098, 0, 0, 0, -1);
        decal.translate(0, 0, 0), decal.rotateZ(toRadians(-38)), decal.translate(-0.0124 * Math.cos(toRadians(38)) - 1e-4, SG_BORE + 0.0124 * Math.sin(toRadians(38)) + 1e-4, -0.33), bodyBatch.add(skins.mark, decal);
      }
      for (let i = 0; i < 12; i++) bodyBatch.add(materials.black, planSlab(rectOutline(-68e-4, SG_RAIL_FRONT + 65e-4 + i * 38e-4, 68e-4, SG_RAIL_FRONT + 78e-4 + i * 38e-4), 2e-4, { y: SG_RECV_TOP - 5e-5, b: 0 }));
    }
    if (steelBatch.add(skins.blued, sidePlate(rectOutline(SG_RAIL_REAR - 3e-3, SG_RECV_TOP - 4e-3, SG_RAIL_FRONT + 3e-3, SG_RAIL_Y + 2e-4, 1e-3), 0.0176, { b: 8e-4 })), steelBatch.add(skins.blued, detailed ? makeRailSection(SG_RAIL_REAR, SG_RAIL_FRONT, SG_RAIL_Y) : sidePlate(rectOutline(SG_RAIL_REAR, SG_RAIL_Y, SG_RAIL_FRONT, SG_RIB_Y), 0.0206)), detailed) for (let station of [SG_RAIL_REAR + 0.02, SG_RAIL_FRONT - 0.02]) bodyBatch.add(materials.steel, makeUprightCylinder(24e-4, 6e-4, { y: SG_RAIL_Y + 42e-4, u: station + 74e-4, seg: 6 }));
  }
  addPart("bolt", gunVec(0, SG_BORE, 0.16), (batch) => {
    detailed && (batch.add(skins.bolt, makeLatheSolid([[0.128, 0.01], [0.13, 0.0115], [0.201, 0.0115], [0.2032, 0.0106], [0.2032, 1e-4]], { y: SG_BORE, seg: 16 })), batch.add(materials.steel, sidePlate(rectOutline(0.176, SG_BORE - 32e-4, 0.2032, SG_BORE + 32e-4, 8e-4), 16e-4, { x: 0.0112, b: 5e-4 })), batch.add(materials.black, sidePlate(rectOutline(0.176, SG_BORE - 4e-3, 0.1765, SG_BORE + 4e-3), 4e-4, { x: 0.01165, b: 0 }), sidePlate(rectOutline(0.13, SG_BORE + 12e-4, 0.168, SG_BORE + 2e-3), 4e-4, { x: 0.01158, b: 0 }), sidePlate(rectOutline(0.13, SG_BORE - 6e-3, 0.16, SG_BORE - 52e-4), 4e-4, { x: 0.01012, b: 0 })), batch.add(materials.steel, sidePlate(rectOutline(0.138, SG_BORE + 6e-3, 0.172, SG_BORE + 0.0104, 1e-3), 9e-3, { b: 6e-4 })), batch.add(materials.steel, sidePlate([[0.112, SG_BORE - 0.0165], [0.196, SG_BORE - 0.0165], [0.2, SG_BORE - 0.0105], [0.112, SG_BORE - 0.0105]], 0.02, { b: 8e-4 })), batch.add(materials.black, makeBoreCylinder(52e-4, 4e-4, { y: SG_BORE, u: 0.2031, seg: 10 })));
  }), addPart("lifter", gunVec(...SHOTGUN.LIFT_PIVOT), (batch) => {
    if (!detailed) return;
    let floorY = 5e-3, topY = 68e-4;
    batch.add(skins.carrier, planSlab([[-0.0114, 0.108, 1e-3], [0.0114, 0.108, 1e-3], [0.0114, 0.196, 3e-3], [4e-3, 0.2015, 2e-3], [4e-3, 0.16, 2e-3], [-4e-3, 0.16, 2e-3], [-4e-3, 0.2015, 2e-3], [-0.0114, 0.196, 3e-3]], topY - floorY, { y: floorY, b: 4e-4 })), batch.add(materials.black, planSlab(rectOutline(-4e-3, 0.16, 4e-3, 0.2015), 2e-4, { y: topY - 1e-4, b: 0 })), batch.add(materials.steel, makeCrossCylinder(19e-4, 2 * SG_LOAD.hw, { y: 6e-3, u: 0.1085, seg: 8 }));
    for (let i = 0; i < 3; i++) batch.add(materials.black, planSlab(rectOutline(-85e-4, 0.118 + i * 6e-3, 85e-4, 0.1192 + i * 6e-3), 2e-4, { y: floorY - 2e-4, b: 0 }));
  });
  let segments = detailed ? 17 : 9, guardPoints = strokeOutline(Array.from({ length: segments }, (_, at) => {
    let angle = Math.PI * (1 + at / (segments - 1)), cos = Math.cos(angle), sin = Math.abs(Math.sin(angle));
    return [0.0618 + 0.0318 * Math.sign(cos) * Math.pow(Math.abs(cos), 2 / 2.7), 22e-4 - 0.0342 * Math.pow(sin, 2 / 2.7)];
  }), 36e-4), triggerPath = strokeOutline([[0.0668, 16e-4], [0.0646, -5e-3], [0.0632, -0.012], [0.0634, -0.0182], [0.0656, -0.0238]], 44e-4);
  steelBatch.add(skins.plate, sidePlate([[0.0245, 2e-4, 1e-3], [0.1035, 2e-4, 1e-3], [0.1035, 48e-4], [0.0245, 48e-4]], 0.03, { b: 1e-3 })), steelBatch.add(skins.plate, sidePlate(guardPoints, 0.0158, { b: 11e-4, bs: 2 })), addPart("trigger", gunVec(0, 12e-4, 0.0668), (batch) => {
    batch.add(materials.steel, sidePlate(triggerPath, 64e-4, { b: 13e-4, bs: 2, soft: true }));
  }), addPart("safety", gunVec(0, -3e-3, 0.0385), (batch) => {
    detailed && (batch.add(materials.steel, makeCrossCylinder(36e-4, 0.033, { x: -12e-4, y: -3e-3, u: 0.0385, seg: 12 })), batch.add(materials.red, makeCrossCylinder(365e-5, 16e-4, { x: -0.0148, y: -3e-3, u: 0.0385, seg: 12 })));
  }), detailed && bodyBatch.add(skins.plate, makeCrossCylinder(5e-3, 0.0318, { y: -3e-3, u: 0.0385, seg: 12 })), addPart("actionRelease", gunVec(-75e-4, 5e-4, 0.0985), (batch) => {
    if (detailed) {
      batch.add(materials.steel, sidePlate([[0.095, 12e-4], [0.101, 12e-4], [0.1016, -48e-4, 12e-4], [0.0962, -6e-3, 12e-4]], 74e-4, { x: -72e-4, b: 8e-4 }));
      for (let i = 0; i < 3; i++) batch.add(materials.black, sidePlate(rectOutline(0.0966 + i * 15e-4, -61e-4, 0.0972 + i * 15e-4, -57e-4), 66e-4, { x: -72e-4, b: 0 }));
    }
  }), bodyBatch.add(skins.barrel, makeLatheSolid([[0.2262, 0.0138], [0.25, 0.0138], [0.262, 0.0124], [0.6, 0.0116], [SG_MUZZLE - 16e-4, 0.0114], [SG_MUZZLE, 0.0106], [SG_MUZZLE, 94e-4]], { y: SG_BORE, seg: roundCount(20) })), bodyBatch.add(materials.black, makeLatheSolid([[SG_MUZZLE, 94e-4], [SG_MUZZLE - 15e-4, 92e-4], [SG_MUZZLE - 0.045, 92e-4], [SG_MUZZLE - 0.045, 1e-4]], { y: SG_BORE, seg: roundCount(16) })), detailed && bodyBatch.add(skins.barrel, makeLatheSolid([[0.25, 0.0138], [0.25, 0.0146], [0.256, 0.0146], [0.2575, 0.0138]], { y: SG_BORE, seg: 20 }));
  {
    let sightY = SG_SIGHT_Y + 16e-4, muzzleTopY = SG_BORE + 0.0113;
    if (bodyBatch.add(materials.steel, makeLatheSolid([[0.604, 0.0116], [0.605, 0.0136], [0.631, 0.0136], [0.632, 0.0116]], { y: SG_BORE, seg: roundCount(18) })), bodyBatch.add(materials.steel, sidePlate([[0.6045, muzzleTopY], [0.6315, muzzleTopY], [0.63, sightY - 5e-3], [0.6235, sightY, 1e-3], [0.617, sightY, 1e-3], [0.606, muzzleTopY + 6e-3]], 4e-3, { b: 7e-4 })), detailed) {
      for (let side of [-1, 1]) bodyBatch.add(materials.steel, sidePlate([[0.605, muzzleTopY - 1e-3], [0.631, muzzleTopY - 1e-3], [0.63, sightY - 1e-3, 2e-3], [0.623, sightY + 32e-4, 3e-3], [0.613, sightY + 1e-3, 3e-3], [0.6055, muzzleTopY + 5e-3]], 22e-4, { x: side * 86e-4, b: 8e-4 }));
      bodyBatch.add(materials.steel, sidePlate(rectOutline(0.605, muzzleTopY - 1e-3, 0.631, muzzleTopY + 34e-4, 1e-3), 0.0194, { b: 8e-4 })), bodyBatch.add(materials.fiber, makeBoreCylinder(16e-4, 0.01, { y: SG_SIGHT_Y - 2e-4, u: 0.6162, seg: 10 }));
    }
  }
  let isExtended = config.magazine === "ext", tubeEnd = isExtended ? SHOTGUN.TUBE_EXT : SHOTGUN.TUBE_STD;
  steelBatch.add(skins.tubeSteel, makeBoreCylinder(0.0125, SHOTGUN.TUBE_STD - 0.2275, { y: SG_TUBE_Y, u: 0.2275, seg: roundCount(18) }));
  let addTubeClamp = (station, length) => {
    let spacing = SG_BORE - SG_TUBE_Y, angle = Math.acos(spacing / 2 / 0.0156), outline = [], steps = detailed ? 10 : 5;
    for (let i = 0; i <= steps; i++) {
      let theta = -Math.PI / 2 + angle + (2 * Math.PI - 2 * angle) * i / steps;
      outline.push([0.0156 * Math.cos(theta), SG_BORE + 0.0156 * Math.sin(theta)]);
    }
    for (let i = 1; i < steps; i++) {
      let theta = Math.PI / 2 + angle + (2 * Math.PI - 2 * angle) * i / steps;
      outline.push([0.0156 * Math.cos(theta), SG_TUBE_Y + 0.0156 * Math.sin(theta)]);
    }
    return sectionSlab(outline, length, { u: station, b: 9e-4, holes: detailed ? [circleOutline(0, SG_BORE, 0.0117, 14), circleOutline(0, SG_TUBE_Y, 0.0124, 14)] : null });
  };
  bodyBatch.add(materials.steel, addTubeClamp(0.529, 0.011)), detailed && bodyBatch.add(materials.steel, makeCrossCylinder(26e-4, 0.035, { y: (SG_BORE + SG_TUBE_Y) / 2, u: 0.5345, seg: 6 }), makeCrossCylinder(42e-4, 2e-3, { x: 0.0172, y: (SG_BORE + SG_TUBE_Y) / 2, u: 0.5345, seg: 6 }), makeCrossCylinder(42e-4, 2e-3, { x: -0.0172, y: (SG_BORE + SG_TUBE_Y) / 2, u: 0.5345, seg: 6 }));
  let addTubeCap = (batch, material, station) => {
    if (batch.add(material, makeLatheSolid([[station, 0.0125], [station, 0.0142], [station + 14e-4, 0.0147], [station + 0.013, 0.0147], [station + 0.0152, 0.0138], [station + 0.017, 0.0118], [station + 0.017, 1e-4]], { y: SG_TUBE_Y, seg: roundCount(18) })), !!detailed) {
      for (let i = 0; i < 18; i++) bodyBatch.add(materials.black, tiltAbout(placeAt(sidePlate(rectOutline(station + 22e-4, 0.01472, station + 0.0122, 0.0149), 11e-4, { b: 0 }), 0, SG_TUBE_Y, 0), i * 20, SG_TUBE_Y));
      bodyBatch.add(materials.steel, makeUprightCylinder(26e-4, 6e-3, { y: SG_TUBE_Y - 0.0205, u: station + 8e-3, seg: 8 }), makeCrossCylinder(4e-3, 3e-3, { y: SG_TUBE_Y - 0.0222, u: station + 8e-3, seg: 10 })), addPart("swivelF", gunVec(0, SG_TUBE_Y - 0.0222, station + 8e-3), (batch) => {
        let torus = new THREE.TorusGeometry(72e-4, 11e-4, 6, 16);
        torus.rotateY(Math.PI / 2), torus.translate(0, SG_TUBE_Y - 0.0222 - 66e-4, -(station + 8e-3)), batch.add(materials.steel, normalizeGeometry(torus));
      });
    }
  };
  if (!isExtended) addTubeCap(steelBatch, skins.tubeSteel, SHOTGUN.TUBE_STD);
  else {
    let stdEnd = SHOTGUN.TUBE_STD;
    if (steelBatch.add(skins.tubeSteel, makeLatheSolid([[stdEnd - 1e-3, 0.0125], [stdEnd, 0.015], [stdEnd + 0.0125, 0.015], [stdEnd + 0.014, 0.0131], [tubeEnd, 0.0131]], { y: SG_TUBE_Y, seg: roundCount(18) })), detailed) for (let i = 0; i < 6; i++) bodyBatch.add(materials.black, tiltAbout(placeAt(sidePlate(rectOutline(stdEnd + 2e-3, 0.01502, stdEnd + 0.0105, 0.0152), 42e-4, { b: 0 }), 0, SG_TUBE_Y, 0), i * 60, SG_TUBE_Y));
    bodyBatch.add(materials.steel, addTubeClamp(0.588, 0.01)), detailed && bodyBatch.add(materials.steel, makeCrossCylinder(26e-4, 0.035, { y: (SG_BORE + SG_TUBE_Y) / 2, u: 0.593, seg: 6 }), makeCrossCylinder(42e-4, 2e-3, { x: 0.0172, y: (SG_BORE + SG_TUBE_Y) / 2, u: 0.593, seg: 6 }), makeCrossCylinder(42e-4, 2e-3, { x: -0.0172, y: (SG_BORE + SG_TUBE_Y) / 2, u: 0.593, seg: 6 })), addTubeCap(steelBatch, skins.tubeSteel, tubeEnd);
  }
  let pumpLoft = null;
  addPart("pump", gunVec(0, SG_TUBE_Y, (SG_PUMP_REAR + SG_PUMP_FRONT) / 2), (batch) => {
    let angles = pumpAngles(detailed), stations = [], rings = [SG_PUMP_REAR, SG_PUMP_REAR + 12e-4, SG_PUMP_REAR + 28e-4, SG_PUMP_REAR + 46e-4];
    for (let i = 0; i < PUMP_GROOVES; i++) {
      let station = GROOVE_START + i * GROOVE_PITCH;
      detailed ? rings.push(station - 24e-4, station - 6e-4, station + 6e-4, station + 24e-4) : rings.push(station - 24e-4, station, station + 24e-4);
    }
    rings.push(SG_PUMP_FRONT - 46e-4, SG_PUMP_FRONT - 28e-4, SG_PUMP_FRONT - 12e-4, SG_PUMP_FRONT), stations.push(SG_PUMP_REAR, ...rings, SG_PUMP_FRONT);
    let endRadius = 0.0139;
    if (pumpLoft = loftSections(stations, (station, index) => pumpSection(index === 0 || index === stations.length - 1 ? endRadius : pumpRadiusAt(station), angles), { crease: 0.62 }), batch.add(materials.steel, makeBoreCylinder(0.0137, SG_PUMP_FRONT - SG_PUMP_REAR + 4e-3, { y: SG_TUBE_Y, u: SG_PUMP_REAR - 2e-3, seg: roundCount(16), open: true })), batch.add(materials.steel, makeLatheSolid([[SG_PUMP_FRONT - 5e-4, 0.0137], [SG_PUMP_FRONT - 5e-4, 0.0166], [SG_PUMP_FRONT + 42e-4, 0.0166], [SG_PUMP_FRONT + 55e-4, 0.015], [SG_PUMP_FRONT + 55e-4, 0.0128]], { y: SG_TUBE_Y, seg: roundCount(16) })), batch.add(materials.steel, makeLatheSolid([[SG_PUMP_REAR - 0.01, 0.0128], [SG_PUMP_REAR - 0.01, 0.0152], [SG_PUMP_REAR - 85e-4, 0.016], [SG_PUMP_REAR + 5e-4, 0.016], [SG_PUMP_REAR + 5e-4, 0.0137]], { y: SG_TUBE_Y, seg: roundCount(16) })), detailed) for (let i = 0; i < 4; i++) batch.add(materials.black, tiltAbout(placeAt(sidePlate(rectOutline(SG_PUMP_FRONT + 8e-4, 0.01662, SG_PUMP_FRONT + 36e-4, 0.0168), 46e-4, { b: 0 }), 0, SG_TUBE_Y, 0), i * 90 + 45, SG_TUBE_Y));
    for (let side of [-1, 1]) batch.add(materials.steel, sidePlate([[0.199, SG_TUBE_Y + 15e-4, 1e-3], [SG_PUMP_REAR - 4e-3, SG_TUBE_Y + 15e-4], [SG_PUMP_REAR - 4e-3, SG_TUBE_Y + 0.0105], [0.26, SG_TUBE_Y + 0.0105, 4e-3], [0.252, SG_TUBE_Y + 9e-3, 3e-3], [0.199, SG_TUBE_Y + 9e-3, 1e-3]], 21e-4, { x: side * 0.01415, b: 6e-4 }));
  });
  {
    let pivot = parts.pump.userData.rest, geometry = pumpLoft.geo;
    geometry.translate(-pivot.x, -pivot.y, -pivot.z);
    let mesh = new THREE.Mesh(geometry, detailed && !camo ? skins.wood("forend", () => paintWoodTexture(128, 64, pumpLoft.at, 23, { off: 1.25, skew: -0.7, curl: 0.6 }), 22, 9) : null);
    mesh.name = "forend", mesh.userData.base = 4860437, parts.pump.add(mesh), fitted.push([mesh, "furniture", pivot]);
  }
  let isHeavy = config.stock === "heavy", buttEnd = isHeavy ? -0.327 : -0.311;
  {
    let steps = detailed ? 12 : 6, loft = loftSections(detailed ? STOCK_STATIONS : [-0.295, -0.24, -0.19, -0.15, -0.124, -0.102, -0.085, -0.069, -0.053, -0.037, -0.021, -6e-3, 7e-3, 0.022], (station) => roundedProfile(stockSectionAt(station), steps), { crease: 0.9 }), mesh = new THREE.Mesh(loft.geo, detailed && !camo ? skins.wood("stock", () => paintWoodTexture(256, 256, loft.at, 11, { off: 1, skew: 1, curl: 1 }), 46, 18) : null);
    mesh.name = "stock", mesh.userData.base = 4860437, root.add(mesh), fitted.push([mesh, "furniture", null]);
    let buttSpec = stockSectionAt(-0.295), midY = (buttSpec[0] + buttSpec[1]) / 2, buttSection = (scale) => roundedProfile(buttSpec, steps).map((point) => [point[0] * scale, midY + (point[1] - midY) * (1 - (1 - scale) * 0.4)]);
    bodyBatch.add(skins.spacer, normalizeGeometry(loftSections([-0.295, -0.2972], () => buttSection(1.004), { metric: true, crease: 0.9 }).geo));
    let padStations = isHeavy ? [-0.2972, -0.319, -0.324, -0.3262, buttEnd] : [-0.2972, -0.305, -0.3086, -0.3104, buttEnd], padScales = [1, 0.992, 0.972, 0.93, 0.8];
    if (bodyBatch.add(skins.pad, normalizeGeometry(loftSections(padStations, (station, index) => buttSection(padScales[index]), { metric: true, capB: true, crease: 0.9 }).geo)), detailed) {
      for (let i = 0; i < 7; i++) bodyBatch.add(skins.pad, sidePlate(rectOutline(buttEnd - 1e-3, buttSpec[1] + 0.012 + i * 0.0145, buttEnd + 8e-4, buttSpec[1] + 0.019 + i * 0.0145, 6e-4), 0.03, { b: 5e-4 }));
      if (isHeavy) for (let side of [-1, 1]) for (let i = 0; i < 3; i++) bodyBatch.add(materials.black, sidePlate(rectOutline(-0.3165, buttSpec[1] + 0.024 + i * 0.03, -0.303, buttSpec[1] + 0.04 + i * 0.03, 3e-3), 3e-4, { x: side * (buttSpec[2] * 0.994 + 1e-4), b: 0 }));
      if (bodyBatch.add(materials.steel, makeUprightCylinder(26e-4, 0.0165, { y: -0.102, u: -0.236, seg: 8 }), makeUprightCylinder(48e-4, 16e-4, { y: -0.0885, u: -0.236, seg: 12 }), makeCrossCylinder(4e-3, 3e-3, { y: -0.101, u: -0.236, seg: 10 })), addPart("swivelR", gunVec(0, -0.101, -0.236), (batch) => {
        let torus = new THREE.TorusGeometry(85e-4, 11e-4, 6, 16);
        torus.rotateY(Math.PI / 2), torus.translate(0, -0.101 - 78e-4, 0.236), batch.add(materials.steel, normalizeGeometry(torus));
      }), !camo) for (let side of [-1, 1]) {
        let cornerA = [-4e-3, -5e-3], cornerB = [-0.05, -0.0625], cornerC = [-0.076, -0.052], cornerD = [-0.036, 0], columns = 18, rows = 8, positions = [], uvs = [], indices = [], section = new Array(7), edge = [cornerB[0] - cornerA[0], cornerB[1] - cornerA[1]], edgeLength = Math.hypot(edge[0], edge[1]);
        edge[0] /= edgeLength, edge[1] /= edgeLength;
        let tiltAngle = toRadians(17), axisA = [edge[0] * Math.sin(tiltAngle) + edge[1] * Math.cos(tiltAngle), edge[1] * Math.sin(tiltAngle) - edge[0] * Math.cos(tiltAngle)], axisB = [edge[0] * Math.sin(tiltAngle) - edge[1] * Math.cos(tiltAngle), edge[1] * Math.sin(tiltAngle) + edge[0] * Math.cos(tiltAngle)], checkPitch = 135e-5;
        for (let row = 0; row <= rows; row++) for (let column = 0; column <= columns; column++) {
          let across = column / columns, down = row / rows, bulge = 4e-3 * Math.sin(Math.PI * across), px = (cornerA[0] + (cornerB[0] - cornerA[0]) * across) * (1 - down) + (cornerD[0] + (cornerC[0] - cornerD[0]) * across) * down + bulge * (down - 0.5) * 0.6, py = (cornerA[1] + (cornerB[1] - cornerA[1]) * across) * (1 - down) + (cornerD[1] + (cornerC[1] - cornerD[1]) * across) * down, half = halfWidthAtHeight(stockSectionAt(px, section), py) + 16e-5;
          positions.push(side * half, py, -px), uvs.push(across, down);
        }
        for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
          let at = row * (columns + 1) + column, next = at + 1, above = at + columns + 1, aboveNext = above + 1;
          side > 0 ? indices.push(at, next, above, next, aboveNext, above) : indices.push(at, above, next, next, above, aboveNext);
        }
        let geometry = new THREE.BufferGeometry();
        if (geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3)), geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2)), geometry.setIndex(indices), geometry.computeVertexNormals(), geometry.attributes.normal.getX(0) * side < 0) {
          for (let i = 0; i < indices.length; i += 3) {
            let swap = indices[i + 1];
            indices[i + 1] = indices[i + 2], indices[i + 2] = swap;
          }
          geometry.setIndex(indices), geometry.computeVertexNormals();
        }
        let mesh = new THREE.Mesh(geometry, skins.chequer);
        mesh.name = "chequer", root.add(mesh);
      }
    }
    if (isHeavy) {
      let stations = detailed ? [-0.262, -0.258, -0.25, -0.22, -0.18, -0.145, -0.13, -0.122, -0.118] : [-0.262, -0.25, -0.19, -0.13, -0.118], spec = new Array(7), riserSection = (station) => {
        let shape = stockSectionAt(station, spec), blend = sgSmooth(0, 0.014, Math.min(station - -0.262, -0.118 - station)), bottomY = shape[0] - 0.036, halfWidth = shape[2] + 16e-4 + 3e-3 * blend, topY = shape[0] + 2e-3 + 0.0105 * blend, crown = 0.0125, steps = detailed ? 10 : 4, points = [[halfWidth, bottomY]];
        for (let i = 0; i <= steps; i++) {
          let angle = Math.PI * i / steps, cos = Math.cos(angle);
          points.push([halfWidth * Math.sign(cos) * Math.pow(Math.abs(cos), 2 / 2.7), topY - crown + crown * Math.pow(Math.sin(angle), 2 / 2.7)]);
        }
        return points.push([-halfWidth, bottomY], [-shape[2] * 0.9, bottomY], [shape[2] * 0.9, bottomY]), points;
      };
      if (bodyBatch.add(skins.riser, normalizeGeometry(loftSections(stations, riserSection, { metric: true, capA: true, capB: true, crease: 1 }).geo)), detailed) for (let station of [-0.238, -0.142]) {
        let shape = stockSectionAt(station, spec);
        bodyBatch.add(materials.strap, normalizeGeometry(loftSections([station - 0.011, station + 0.011], (_) => roundedProfile([shape[0] + 0.015, shape[1] - 12e-4, shape[2] + 62e-4, shape[3] + 4e-3, shape[4], 2.4, shape[6]], 8), { metric: true, crease: 0.9 }).geo));
      }
    }
  }
  let underStation = 0.5225, underY = SG_TUBE_Y - 0.0125 - 8e-3, mounts = { optic: new THREE.Object3D(), muzzle: new THREE.Object3D(), underbarrel: new THREE.Object3D() };
  mounts.optic.position.copy(gunVec(0, SG_RIB_Y, SG_RAIL_REAR + 0.06)), mounts.muzzle.position.copy(gunVec(0, SG_BORE, SG_MUZZLE)), mounts.underbarrel.position.copy(gunVec(0, underY, underStation));
  for (let name in mounts) mounts[name].name = "mount_" + name, root.add(mounts[name]);
  let anchors = { muzzle: gunVec(0, SG_BORE, SG_MUZZLE), eject: gunVec(SG_RECV_HALF + 3e-3, SG_BORE, 0.17), ejectDir: vec3(0.86, 0.36, 0.36).normalize(), sight: gunVec(0, SG_SIGHT_Y, SG_RAIL_REAR + 0.012), gripR: new THREE.Object3D(), gripL: new THREE.Object3D() };
  anchors.gripR.name = "gripR", anchors.gripL.name = "gripL", root.add(anchors.gripR, anchors.gripL);
  let adsDist = 0.13, optic = null, sights = [];
  if (config.optic === "reflex") adsDist = 0.1, optic = buildOptic("reflex"), mounts.optic.add(optic.group), sights.push(optic), anchors.sight = mounts.optic.position.clone().add(optic.eye), anchors.sight.z -= adsDist;
  else {
    let sightStation = SG_RAIL_REAR + 2e-3, halfWidth = 0.0105;
    if (bodyBatch.add(materials.steel, sidePlate([[sightStation - 4e-3, SG_RAIL_Y + 12e-4, 1e-3], [sightStation + 0.024, SG_RAIL_Y + 12e-4, 1e-3], [sightStation + 0.024, SG_RIB_Y + 22e-4], [sightStation + 0.018, SG_RIB_Y + 4e-3, 2e-3], [sightStation - 4e-3, SG_RIB_Y + 4e-3, 2e-3]], 0.024, { b: 12e-4 })), detailed) {
      bodyBatch.add(materials.steel, sectionSlab(circleOutline(0, 0, 82e-4, 24), 32e-4, { u: sightStation + 9e-3, y: SG_SIGHT_Y, holes: [circleOutline(0, 0, 58e-4, 20)], b: 6e-4 }));
      for (let side of [-1, 1]) bodyBatch.add(materials.steel, sidePlate([[sightStation - 2e-3, SG_RIB_Y + 3e-3], [sightStation + 0.022, SG_RIB_Y + 3e-3], [sightStation + 0.02, SG_SIGHT_Y + 5e-3, 4e-3], [sightStation + 0.01, SG_SIGHT_Y + 0.01, 4e-3], [sightStation + 2e-3, SG_SIGHT_Y + 5e-3, 4e-3]], 2e-3, { x: side * 0.0112, b: 8e-4 }));
      bodyBatch.add(materials.steel, makeCrossCylinder(5e-3, 5e-3, { x: halfWidth + 3e-3, y: SG_RIB_Y + 9e-3, u: sightStation + 0.01, seg: 12 }), makeCrossCylinder(36e-4, 36e-4, { x: -0.0148, y: SG_RAIL_Y + 38e-4, u: sightStation + 0.01, seg: 6 }));
      for (let i = 0; i < 8; i++) {
        let angle = i * Math.PI / 4;
        bodyBatch.add(materials.black, makeCrossCylinder(7e-4, 52e-4, { x: halfWidth + 3e-3, y: SG_RIB_Y + 9e-3 + 5e-3 * Math.sin(angle), u: sightStation + 0.01 + 5e-3 * Math.cos(angle), seg: 4 }));
      }
    } else bodyBatch.add(materials.steel, sectionSlab(circleOutline(0, 0, 9e-3, 8), 36e-4, { u: sightStation + 9e-3, y: SG_SIGHT_Y }));
  }
  if (config.muzzle === "choke" || config.muzzle === "brake") {
    let device = buildMuzzle(config.muzzle, { caliber: "shotgun" });
    anchors.muzzle = gunVec(0, SG_BORE, SG_MUZZLE + device.length), detailed ? (mounts.muzzle.add(device.group), sights.push(device)) : bodyBatch.add(materials.steel, makeLatheSolid([[SG_MUZZLE - 2e-3, 0.0114], [SG_MUZZLE, device.radius], [SG_MUZZLE + device.length - 4e-3, device.radius], [SG_MUZZLE + device.length, device.radius - 3e-3], [SG_MUZZLE + device.length, 95e-4]], { y: SG_BORE, seg: 10 }));
  } else if (detailed) {
    bodyBatch.add(materials.steel, makeLatheSolid([[SG_MUZZLE - 0.0125, 0.01155], [SG_MUZZLE - 0.012, 0.0125], [SG_MUZZLE - 3e-3, 0.0125], [SG_MUZZLE - 2e-3, 0.01145]], { y: SG_BORE, seg: 20 }));
    for (let i = 0; i < 18; i++) bodyBatch.add(materials.black, tiltAbout(placeAt(sidePlate(rectOutline(SG_MUZZLE - 0.0108, 0.01252, SG_MUZZLE - 42e-4, 0.0127), 1e-3, { b: 0 }), 0, SG_BORE, 0), i * 20, SG_BORE));
  }
  if (config.underbarrel === "laser") {
    for (let station of [underStation - 0.0245, underStation + 0.0235]) bodyBatch.add(materials.steel, makeLatheSolid([[station - 45e-4, 0.0125], [station - 45e-4, 0.0146], [station - 33e-4, 0.0152], [station + 33e-4, 0.0152], [station + 45e-4, 0.0146], [station + 45e-4, 0.0125]], { y: SG_TUBE_Y, seg: roundCount(18) })), detailed && bodyBatch.add(materials.steel, makeCrossCylinder(24e-4, 0.033, { y: SG_TUBE_Y - 0.0168, u: station, seg: 6 }), makeCrossCylinder(4e-3, 2e-3, { x: 0.0172, y: SG_TUBE_Y - 0.0168, u: station, seg: 6 }), makeCrossCylinder(4e-3, 2e-3, { x: -0.0172, y: SG_TUBE_Y - 0.0168, u: station, seg: 6 }));
    bodyBatch.add(materials.steel, sidePlate([[underStation - 0.031, underY + 62e-4, 1e-3], [underStation + 0.03, underY + 62e-4, 1e-3], [underStation + 0.03, underY, 12e-4], [underStation - 0.031, underY, 12e-4]], 0.023, { b: 9e-4 }));
    for (let side of [-1, 1]) bodyBatch.add(materials.steel, sidePlate(rectOutline(underStation - 0.029, underY + 4e-3, underStation + 0.028, SG_TUBE_Y - 4e-3, 1e-3), 22e-4, { x: side * 0.0142, b: 7e-4 }));
    {
      let laser = buildUnderbarrel("laser", { mount: "mlok" });
      mounts.underbarrel.add(laser.group), sights.push(laser), anchors.laser = mounts.underbarrel.position.clone().add(laser.laser);
    }
  }
  if (detailed) {
    let liveShell = getShellGeometry(false), firedShell = getShellGeometry(true);
    {
      let geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 4e-4, 0, 0, 0, 4e-4, 0], 3)), geometry.setAttribute("normal", new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1], 3)), geometry.setAttribute("uv", new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0], 2));
      let mesh = new THREE.Mesh(geometry, skins.shell);
      mesh.name = "shellWarm", mesh.position.copy(gunVec(0, SG_BORE, 0.15)), root.add(mesh);
    }
    for (let name of ["shell", "hull", "liftShell"]) {
      let node = addMovingPart(root, parts, name, gunVec(...SHOTGUN.SHELL_REST));
      node.userData.hidden = true, node.visible = false;
      let mesh = new THREE.Mesh(name === "hull" ? firedShell : liveShell, skins.shell);
      mesh.name = name + "Mesh", node.add(mesh);
    }
  }
  if (detailed) {
    let node = addMovingPart(root, parts, "frag", gunVec(0, -0.075, 0.17));
    node.userData.hidden = true, node.visible = false;
    let frag = buildGrenade();
    frag.name = "fragMesh", node.add(frag);
  }
  let painted = new THREE.Group();
  painted.name = "painted", steelBatch.build(painted), root.add(painted);
  for (let mesh of painted.children) fitted.push([mesh, "metal", null]);
  bodyBatch.build(root);
  let z = { id: "shotgun", root: root, parts: parts, anchors: anchors, mounts: mounts, hip: { pos: vec3(getWoodTune("hx", 0.104), getWoodTune("hy", -0.118), getWoodTune("hz", -0.33)), rot: new THREE.Euler(getWoodTune("hrx", 0.035), getWoodTune("hry", 0.095), getWoodTune("hrz", 0.09)) }, adsDist: adsDist, painted: fitted, optic: optic, fitted: sights, dim: { ...SHOTGUN, TGUARD: guardPoints, TRIG: triggerPath, tubeEnd: tubeEnd, IRON: SG_SIGHT_Y, RAILTOP: SG_RIB_Y, ext: isExtended, heavy: isHeavy, padEnd: buttEnd } };
  if (detailed && camo) {
    applyShotgunCamo(z, camo);
    for (let attachment of sights) applyAttachmentCamo(attachment, camo);
  }
  return z;
}
function applyShotgunCamo(gun, camo) {
  let matrix = new THREE.Matrix4();
  for (let [mesh, part, offset] of gun.painted) {
    let material = getCamoMaterial(camo, part);
    material && (mesh.geometry = projectBoxUvs(mesh.geometry.clone(), offset ? matrix.makeTranslation(offset.x, offset.y, offset.z) : null), mesh.geometry.attributes.color || mesh.geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(mesh.geometry.attributes.position.count * 3).fill(1), 3)), mesh.material = material);
  }
}


// ---------------------------------------------------------------- exports

function patchWeaponMaterialsForWetness(root, wetUniform = SHARED_RAIN_WETNESS) {
  root.traverse((obj) => {
    obj.frustumCulled = false;
    if (!obj.isMesh || !obj.material) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!mat || (!mat.isMeshStandardMaterial && !mat.isMeshPhysicalMaterial)) continue;
      if (mat.transparent || mat.alphaTest > 0) continue;
      const hasCustomShader =
        Boolean(mat.onBeforeCompile && mat.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile)
        && !mat.userData?._vmDetailPatched;
      const detailKind = hasCustomShader ? -1 : (mat.metalness > 0.35 ? 1 : 2);
      applyDetailShader(mat, detailKind, wetUniform);
    }
  });
}

const GUN_BUILDERS = {
  ar: buildRifle,
  smg: buildSmgWeapon,
  shotgun: buildShotgun,
  pistol: buildPistol,
};

export const WEAPON_SPECS = WEAPON_STATS;
export const WEAPON_ATTACHMENTS = ATTACHMENTS;
export const WEAPON_CAMOS = CAMOS;

export function buildWeaponOptic(kind, opts = {}) {
  return buildOptic(kind, opts);
}

export function buildWeaponMuzzle(kind, opts = {}) {
  return buildMuzzle(kind, opts);
}

export function buildWeaponUnderbarrel(kind, opts = {}) {
  return buildUnderbarrel(kind, opts);
}

export function getWeaponCamoMaterial(camoId, surface = 'metal') {
  return getCamoMaterial(camoId, surface);
}

export function buildProceduralWeapon(kind, buildSpec = {}, { wetUniform = SHARED_RAIN_WETNESS } = {}) {
  const fn = GUN_BUILDERS[kind];
  if (!fn) throw new Error(`buildProceduralWeapon: unknown weapon kind "${kind}"`);
  const built = fn({ detail: 'view', build: buildSpec });
  // Hide unused bundled frag child inside shotgun/pistol view roots (standalone buildFragGrenade is exported).
  if (built.parts?.frag) {
    built.parts.frag.parent?.remove(built.parts.frag);
    delete built.parts.frag;
  }
  patchWeaponMaterialsForWetness(built.root, wetUniform);
  const tris = countObjectTriangles(built.root);
  return {
    id: built.id,
    kind,
    build: built.build,
    root: built.root,
    parts: built.parts,
    anchors: built.anchors,
    mounts: built.mounts,
    attachments: built.attachments || {},
    dims: built.dims || built.dim || {},
    hip: built.hip,
    adsDist: built.adsDist,
    setSlide: built.setSlide || null,
    heat: built.heat || null,
    tris,
  };
}

const _fragGrenadeCache = new WeakMap();

export function buildFragGrenade({ wetUniform = SHARED_RAIN_WETNESS } = {}) {
  let cached = _fragGrenadeCache.get(wetUniform);
  if (!cached) {
    const root = buildGrenade();
    root.name = 'frag-grenade';
    patchWeaponMaterialsForWetness(root, wetUniform);
    const tris = countObjectTriangles(root);
    cached = { root, tris };
    _fragGrenadeCache.set(wetUniform, cached);
  }
  return { root: cached.root.clone(true), tris: cached.tris };
}
