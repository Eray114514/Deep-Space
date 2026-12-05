// Loads the scanned ground (src/terrain-scan-manifest.js) into texture arrays
// for the terrain shader.
//
//   near.color    rgb = albedo (sRGB), a = height
//   near.detail   rg = tangent normal, b = roughness, a = ambient occlusion
//   aerial.color  rgb = albedo (sRGB)
//   aerial.detail rg = tangent normal, b = roughness
//
// Each array starts as one neutral texel per layer, so the terrain renders
// (as its plain palette) before the files arrive and if any are missing. A
// layer listed in /assets/fab/scan/manifest.json replaces the shipped one.
// That directory is not in the repository (Megascans may not be redistributed)
// and is only looked for under the development server: a published build uses
// the shipped scans alone, so the game must look right with those.
import * as THREE from 'three';
import { NEAR_SCANS, AERIAL_SCANS, SCAN_DIRECTORY, NEAR_SIZE, AERIAL_SIZE } from './terrain-scan-manifest.js';

const OVERRIDE_DIRECTORY = '/assets/fab/scan/';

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

async function pixels(url, size) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const bitmap = await createImageBitmap(await response.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = new OffscreenCanvas(size, size);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0, size, size);
  bitmap.close();
  return context.getImageData(0, 0, size, size).data;
}

/** A scan's maps, from the override directory when it is there, else the shipped ones. */
async function scanMaps(scan, size, withHeight) {
  const read = async (directory) => {
    const [color, detail, hao] = await Promise.all([
      pixels(`${directory}${scan.id}_color.webp`, size),
      pixels(`${directory}${scan.id}_nrm.webp`, size),
      withHeight ? pixels(`${directory}${scan.id}_hao.webp`, size) : null,
    ]);
    return { color, detail, hao };
  };
  if (terrainScans.overrideLayers?.[scan.id]) {       // the manifest lists what is overridden
    try {
      const maps = await read(OVERRIDE_DIRECTORY);
      terrainScans.status.overrides.push(scan.id);
      // an override is a different scan: it may cover a different patch of ground
      const lay = terrainScans.overrideLayers?.[scan.id];
      const layer = NEAR_SCANS.indexOf(scan);
      if (lay && layer >= 0) {
        const slot = terrainScans.nearLay.value[layer];
        slot.set(lay.tile ?? slot.x, lay.relief ?? slot.y, lay.bump ?? slot.z, 0);
      }
      return maps;
    } catch { /* not overridden: use the shipped scan */ }
  }
  return read(SCAN_DIRECTORY);
}

const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

async function loadSet(scans, size, withHeight, colorSlot, detailSlot, meanSlot, maxAnisotropy) {
  const layerBytes = size * size * 4;
  const color = new Uint8Array(layerBytes * scans.length);
  const detail = new Uint8Array(layerBytes * scans.length);
  await Promise.all(scans.map(async (scan, layer) => {
    const maps = await scanMaps(scan, size, withHeight);
    const base = layer * layerBytes;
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
    meanSlot.value[layer].set(r / n, g / n, b / n);
  }));
  const build = (data, colorSpace) => {
    const texture = new THREE.DataArrayTexture(data, size, size, scans.length);
    texture.colorSpace = colorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = maxAnisotropy;
    texture.needsUpdate = true;
    return texture;
  };
  const previous = [colorSlot.value, detailSlot.value];
  colorSlot.value = build(color, THREE.SRGBColorSpace);
  detailSlot.value = build(detail, THREE.NoColorSpace);
  for (const texture of previous) texture.dispose();
}

let configured = false;

export function configureTerrainScans(renderer) {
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
  // not there. ?scans=cc0 skips it: what the game looks like without the
  // local Megascans.
  const shippedOnly = !globalThis.__NMS_DEV_SERVER__
    || new URLSearchParams(globalThis.location?.search || '').get('scans') === 'cc0';
  const probe = shippedOnly ? Promise.resolve(null)
    : fetch(`${OVERRIDE_DIRECTORY}manifest.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  probe.then((manifest) => {
    terrainScans.overrideLayers = manifest?.layers || {};
    loadSet(NEAR_SCANS, NEAR_SIZE, true, terrainScans.nearColor, terrainScans.nearDetail, terrainScans.nearMean, anisotropy)
      .then(() => { terrainScans.nearReady.value = 1; status.near = 'ready'; }, fail('near'));
    loadSet(AERIAL_SCANS, AERIAL_SIZE, false, terrainScans.aerialColor, terrainScans.aerialDetail, terrainScans.aerialMean, anisotropy)
      .then(() => { terrainScans.aerialReady.value = 1; status.aerial = 'ready'; }, fail('aerial'));
  });
}
