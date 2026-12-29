// Loads the scanned ground (src/terrain-scan-manifest.js) into texture arrays
// for the terrain shader.
//
//   near.color    rgb = albedo (sRGB), a = height
//   near.detail   rg = tangent normal, b = roughness, a = ambient occlusion
//   aerial.color  rgb = albedo (sRGB)
//   aerial.detail rg = tangent normal, b = roughness
//
// Each array starts as one neutral texel per layer, so the terrain renders
// (as its plain palette) before the files arrive and if any are missing.
//
// A layer listed in the override manifest is replaced by a Megascans surface,
// one bundle file per layer (see tools/import-megascans-scan.mjs). Those are
// what the game is meant to look like; the shipped CC0 scans are what it falls
// back to when the asset site cannot be reached.
//
// Behind the near scans lie the pictures of the beds of a river's bar
// (shingle-bed.js), for the renderer that draws their stones as things too.
import { download } from './binary-asset.js';
import * as THREE from 'three';
import {
  NEAR_SCANS, AERIAL_SCANS, SCAN_DIRECTORY, NEAR_SIZE, AERIAL_SIZE,
  SCAN_OVERRIDES_PUBLISHED, SCAN_OVERRIDES_LOCAL,
} from './terrain-scan-manifest.js';
import { SHINGLE_BEDS, SHINGLE_DIRECTORY } from './shingle-bed.js';
import { webgpuPort } from './webgpu/registry.js';
import { releaseAfterUpload } from './release-pixels.js';

let overrideDirectory = null;
const BEDS = SHINGLE_BEDS.map((file) => ({ id: 'bed of ' + file, fallback: file, directory: SHINGLE_DIRECTORY }));

function placeholder(layers, texel, colorSpace) {
  const data = new Uint8Array(layers * 4);
  for (let i = 0; i < layers; i++) data.set(texel, i * 4);
  const texture = new THREE.DataArrayTexture(data, 1, 1, layers);
  texture.colorSpace = colorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

const means = (count) => Array.from({ length: count }, () => new THREE.Vector3(0.2, 0.2, 0.2));

export const terrainScans = {
  nearColor: { value: placeholder(NEAR_SCANS.length, [124, 124, 124, 128], THREE.SRGBColorSpace) },
  nearDetail: { value: placeholder(NEAR_SCANS.length, [128, 128, 230, 255], THREE.NoColorSpace) },
  aerialColor: { value: placeholder(AERIAL_SCANS.length, [124, 124, 124, 255], THREE.SRGBColorSpace) },
  aerialDetail: { value: placeholder(AERIAL_SCANS.length, [128, 128, 230, 255], THREE.NoColorSpace) },
  /** Mean linear albedo of each layer: the shader divides by it to keep a planet's own palette. */
  nearMean: { value: means(NEAR_SCANS.length) },
  aerialMean: { value: means(AERIAL_SCANS.length) },
  /** Per near layer: x = repeats per base tile, y = relief depth in metres, z = normal strength. */
  nearLay: { value: NEAR_SCANS.map((scan) => new THREE.Vector4(scan.tile, scan.relief, scan.bump, 0)) },
  /** 1 once the arrays hold scans; the shader is the plain palette at 0. */
  nearReady: { value: 0 },
  aerialReady: { value: 0 },
  status: { near: 'pending', aerial: 'pending', overrides: [], errors: [] },
};

const near = view => view.altitude < 1500;
const aerial = view => view.altitude < 85000;
async function pixels(url, size, options) {
  return decoded(await download(url, { ...options, format: 'blob' }), size);
}

async function decoded(blob, size) {
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = new OffscreenCanvas(size, size);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0, size, size);
  bitmap.close();
  return context.getImageData(0, 0, size, size).data;
}

/** A scan's maps, from the override directory when it is there, else the shipped ones. */
async function scanMaps(scan, size, withHeight, layers, layout, options) {
  const read = async (directory) => {
    const shipped = scan.fallback || scan.id;     // a layer with no scan of its own in the repository borrows one
    const [color, detail, hao] = await Promise.all([
      pixels(`${directory}${shipped}_color.webp`, size, options),
      pixels(`${directory}${shipped}_nrm.webp`, size, options),
      withHeight ? pixels(`${directory}${shipped}_hao.webp`, size, options) : null,
    ]);
    return { color, detail, hao };
  };
  const lay = layers?.[scan.id];       // the manifest lists what is overridden
  if (lay?.file) {
    try {
      // A bundle: 'DSG1', the byte lengths of three WebP images, then the images.
      const bytes = await download(overrideDirectory + lay.file, options);
      const head = new DataView(bytes, 0, 16);
      if (head.getUint32(0) !== 0x44534731) throw new Error(`${lay.file}: not a scan bundle`);
      const parts = [];
      for (let i = 0, at = 16; i < 3; i++) {
        const length = head.getUint32(4 + i * 4, true);
        parts.push(length ? new Blob([bytes.slice(at, at + length)], { type: 'image/webp' }) : null);
        at += length;
      }
      const [color, detail, hao] = await Promise.all(parts.map((part) => (part ? decoded(part, size) : null)));
      const maps = { color, detail, hao: withHeight ? hao : null };
      terrainScans.status.overrides.push(scan.id);
      // an override is a different scan: it may cover a different patch of ground
      const layer = NEAR_SCANS.indexOf(scan);
      if (lay && layer >= 0) {
        const slot = layout[layer];
        slot.set(lay.tile ?? slot.x, lay.relief ?? slot.y, lay.bump ?? slot.z, 0);
      }
      return maps;
    } catch (error) {
      terrainScans.status.errors.push(String(error?.message || error));   // and use the shipped scan
    }
  }
  return read(scan.directory ?? SCAN_DIRECTORY);
}

const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toSrgb = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

// Grade a scan so that its mean colour is the one the manifest asks for: each
// channel is scaled in linear light, through a table.
function graded(colour, tone) {
  let sum = [0, 0, 0], n = 0;
  for (let i = 0; i < colour.length; i += 256) { for (let k = 0; k < 3; k++) sum[k] += toLinear(colour[i + k] / 255); n++; }
  const tables = sum.map((total, k) => {
    const gain = Math.min(3, Math.max(0.33, toLinear(tone[k] / 255) / Math.max(total / n, 1e-4)));
    return Uint8Array.from({ length: 256 }, (_, v) => Math.round(255 * Math.min(1, toSrgb(toLinear(v / 255) * gain))));
  });
  for (let i = 0; i < colour.length; i += 4) { for (let k = 0; k < 3; k++) colour[i + k] = tables[k][colour[i + k]]; }
}

async function loadSet(scans, size, withHeight, colorSlot, detailSlot, meanSlot, maxAnisotropy, lanes, layers, signal) {
  const options = { signal, show: withHeight ? near : aerial };
  const layout = terrainScans.nearLay.value.map(v => v.clone());
  const means = meanSlot.value.map(v => v.clone());
  const layerBytes = size * size * 4;
  const color = new Uint8Array(layerBytes * scans.length);
  const detail = new Uint8Array(layerBytes * scans.length);
  async function loadLayer(scan, layer) {
    signal?.throwIfAborted();
    const base = layer * layerBytes;
    let maps;
    try {
      maps = await scanMaps(scan, size, withHeight, layers, layout, options);
    } catch (error) {
      signal?.throwIfAborted();
      // Even if both the override and the local layer are corrupt, do not
      // discard the rest of the array or shift any material indices.
      terrainScans.status.errors.push(scan.id + ': ' + error.message);
      color.fill(128, base, base + layerBytes);
      for (let i = base; i < base + layerBytes; i += 4) {
        detail[i] = detail[i + 1] = 128;
        detail[i + 2] = 210;
        detail[i + 3] = 255;
      }
      means[layer]?.setScalar(toLinear(128/255));
      return;
    }
    if (scan.tone) graded(maps.color, scan.tone);
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < layerBytes; i += 4) {
      color[base + i] = maps.color[i];
      color[base + i + 1] = maps.color[i + 1];
      color[base + i + 2] = maps.color[i + 2];
      color[base + i + 3] = maps.hao ? maps.hao[i] : 128;
      detail[base + i] = maps.detail[i];
      detail[base + i + 1] = maps.detail[i + 1];
      detail[base + i + 2] = maps.detail[i + 2];
      detail[base + i + 3] = maps.hao ? maps.hao[i + 1] : 255;
      if ((i & 0xfc) === 0) {       // one texel in 64 is plenty for a mean
        r += toLinear(maps.color[i] / 255); g += toLinear(maps.color[i + 1] / 255); b += toLinear(maps.color[i + 2] / 255); n++;
      }
    }
    means[layer]?.set(r / n, g / n, b / n);
  }
  if (lanes) {
    // Limit simultaneously decoded bitmaps while keeping their array indices stable.
    let next = 0;
    async function consume() {
      while (next < scans.length) {
        const layer = next++;
        await loadLayer(scans[layer], layer);
      }
    }
    await Promise.all(Array.from({ length: Math.min(lanes, scans.length) }, consume));
  } else {
    await Promise.all(scans.map(loadLayer));
  }
  const build = (data, colorSpace) => {
    const texture = new THREE.DataArrayTexture(data, size, size, scans.length);
    texture.colorSpace = colorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = maxAnisotropy;
    texture.needsUpdate = true;
    if (webgpuPort('world-renderer')) releaseAfterUpload(texture);
    return texture;
  };
  signal?.throwIfAborted();
  // Change the palette, relief and textures together, never midway through decoding.
  means.forEach((v, i) => meanSlot.value[i].copy(v));
  if (withHeight) layout.forEach((v, i) => terrainScans.nearLay.value[i].copy(v));
  const previous = [colorSlot.value, detailSlot.value];
  colorSlot.value = build(color, THREE.SRGBColorSpace);
  detailSlot.value = build(detail, THREE.NoColorSpace);
  for (const texture of previous) texture.dispose();
}

let configured = false;

export function configureTerrainScans(renderer, { id, scanSize = NEAR_SIZE, scanDecodeLanes = 0 } = {}, deferNear = false) {
  if (configured || typeof document === 'undefined' || typeof OffscreenCanvas === 'undefined') return;
  configured = true;
  const anisotropy = Math.min(8, renderer.capabilities?.getMaxAnisotropy?.() || 4);
  const status = terrainScans.status;
  const fail = (set) => (error) => {
    status[set] = 'failed';
    status.errors.push(String(error?.message || error));
    console.warn(`terrain scans (${set}): the terrain keeps its plain palette`, error);
  };
  // The manifest lists the overridden layers, so nothing is requested that is
  // not there. Under the development server they come from this machine;
  // ?scans=published takes them from the asset site as a player would, and
  // ?scans=cc0 shows the game without them.
  const choice = new URLSearchParams(globalThis.location?.search || '').get('scans');
  overrideDirectory = choice === 'cc0' ? null
    : globalThis.__NMS_DEV_SERVER__ && choice !== 'published' ? SCAN_OVERRIDES_LOCAL : SCAN_OVERRIDES_PUBLISHED;
  status.source = overrideDirectory;
  const ready = overrideDirectory ? download(overrideDirectory + 'manifest.json', {
    cache: 'no-cache', format: 'json', show: aerial,
  }).then(manifest => manifest?.layers, () => null) : Promise.resolve(null);
  const start = (key, scans, size, height) => {
    const temporary = new AbortController();
    const install = async (layers, fallback = false) => {
      await loadSet(scans, size, height, terrainScans[key + 'Color'], terrainScans[key + 'Detail'],
        terrainScans[key + 'Mean'], anisotropy, scanDecodeLanes, layers, fallback ? temporary.signal : undefined);
      terrainScans[key + 'Ready'].value = 1;
      status[key] = fallback ? 'fallback' : 'ready';
    };
    // This deadline starts a substitute, never ends the real transfer.
    const timer = overrideDirectory && setTimeout(() => {
      install(null, true).catch(error => { if (!temporary.signal.aborted) fail(key)(error); });
    }, 12000);
    ready.then(layers => {
      terrainScans.overrideLayers = layers || {};
      if (!layers) clearTimeout(timer);
      return install(layers);
    }).catch(fail(key)).finally(() => { clearTimeout(timer); temporary.abort(); });
  };
  const startNear = () => start('near', webgpuPort('world-renderer') ? [...NEAR_SCANS, ...BEDS] : NEAR_SCANS,
    Math.min(NEAR_SIZE, scanSize), true);
  start('aerial', AERIAL_SCANS, Math.min(AERIAL_SIZE, scanSize), false);
  // A station arrival starts hundreds of kilometres above the reach of
  // the near scans. Give the berth priority over the first descent.
  if (id === 'performance' || deferNear) return startNear;
  startNear();
}
