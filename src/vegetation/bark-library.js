// Loads the scanned bark (./bark-catalog.js) into two texture arrays for the
// tree materials, one layer to a bark and a last one of earth:
//
//   color    rgb = albedo (sRGB), a = height
//   detail   rg = tangent normal (OpenGL), b = roughness, a = ambient occlusion
//
// The arrays start as one neutral texel per layer, so trees render (in the
// plain colour of their bark) before the files arrive. A game that cannot
// reach them, or has waited long enough, paints the styles of ./tree-atlas.js
// into the layers instead, a layer at a time between frames: it then has bark
// without relief, until the files do arrive.
import * as THREE from 'three';
import { BARKS, BARK_GROWN, BARK_SIZE, BARK_LOCAL, BARK_OPEN, BARK_PUBLISHED, EARTH_SCAN } from './bark-catalog.js';
import { paintBark } from './tree-atlas.js';
import { webgpuPort } from '../webgpu/registry.js';
import { releaseAfterUpload } from '../release-pixels.js';

const NEUTRAL = 124;                       // sRGB byte of the placeholder albedo
const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const NEUTRAL_LINEAR = toLinear(NEUTRAL / 255);
const FALLBACK = [256, 512];               // texels around and along of a painted layer
const PATIENCE_MS = 12000;                 // how long trees wait in plain colour for the scans
const LAYERS = BARKS.length + 1;

function arrayTexture(data, width, height, colorSpace, anisotropy = 1) {
  const texture = new THREE.DataArrayTexture(data, width, height, LAYERS);
  texture.colorSpace = colorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  if (width > 1) {
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = anisotropy;
    if (webgpuPort('world-renderer')) releaseAfterUpload(texture);
  }
  texture.needsUpdate = true;
  return texture;
}
function placeholder(texel, colorSpace) {
  const data = new Uint8Array(LAYERS * 4);
  for (let i = 0; i < LAYERS; i++) data.set(texel, i * 4);
  return arrayTexture(data, 1, 1, colorSpace);
}

export const barkLibrary = {
  color: { value: placeholder([NEUTRAL, NEUTRAL, NEUTRAL, 128], THREE.SRGBColorSpace) },
  detail: { value: placeholder([128, 128, 235, 255], THREE.NoColorSpace) },
  /** Mean linear albedo of each layer: the shader divides by its luminance, so a tree's own bark colour stays the anchor. */
  mean: { value: BARKS.map(() => new THREE.Vector3(NEUTRAL_LINEAR, NEUTRAL_LINEAR, NEUTRAL_LINEAR)) },
  /** Per layer: x = relief depth in metres (0 where the layer has no height or normal map). */
  lay: { value: BARKS.map(() => new THREE.Vector4(0, 0, 0, 0)) },
  /** 1 once the arrays hold bark. */
  ready: { value: 0 },
  status: { state: 'idle', source: null, scanned: [], painted: [], errors: [] },
};

async function decoded(blob, width, height = width) {
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return context.getImageData(0, 0, width, height).data;
}

// albedo, normal and height with occlusion, each RGBA, as one layer of the arrays
function lay(color, detail, layer, [albedo, normal, relief], roughness) {
  const base = layer * albedo.length;
  for (let i = 0; i < albedo.length; i += 4) {
    color[base + i] = albedo[i]; color[base + i + 1] = albedo[i + 1]; color[base + i + 2] = albedo[i + 2];
    color[base + i + 3] = relief[i];
    detail[base + i] = normal[i]; detail[base + i + 1] = normal[i + 1]; detail[base + i + 2] = roughness ?? normal[i + 2];
    detail[base + i + 3] = relief[i + 1];
  }
}
// a layer that did not arrive keeps the plain colour of the placeholder
function layPlain(color, detail, layer, bytes) {
  for (let i = layer * bytes, end = i + bytes; i < end; i += 4) {
    color[i] = color[i + 1] = color[i + 2] = NEUTRAL; color[i + 3] = 128;
    detail[i] = detail[i + 1] = 128; detail[i + 2] = 235; detail[i + 3] = 255;
  }
}
async function layEarth(color, detail, width, height) {
  try {
    lay(color, detail, EARTH_SCAN.layer, await Promise.all(['color', 'nrm', 'hao'].map(async (map) => {
      const response = await fetch(`${EARTH_SCAN.scan}_${map}.webp`);
      if (!response.ok) throw new Error(`${response.url}: ${response.status}`);
      return decoded(await response.blob(), width, height);
    })), 245);
  } catch (error) {
    barkLibrary.status.errors.push(String(error?.message || error));
    layPlain(color, detail, EARTH_SCAN.layer, width * height * 4);
  }
}

// A bundle: 'DSB1', the byte lengths of three WebP images, then the images.
async function bundle(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const bytes = await response.arrayBuffer();
  const head = new DataView(bytes, 0, 16);
  if (head.getUint32(0) !== 0x44534231) throw new Error(`${url}: not a bark bundle`);
  const parts = [];
  for (let i = 0, at = 16; i < 3; i++) {
    const length = head.getUint32(4 + i * 4, true);
    parts.push(new Blob([bytes.slice(at, at + length)], { type: 'image/webp' }));
    at += length;
  }
  return Promise.all(parts.map((part) => decoded(part, BARK_SIZE)));
}

function publish(color, detail, width, height, anisotropy) {
  const previous = [barkLibrary.color.value, barkLibrary.detail.value];
  barkLibrary.color.value = arrayTexture(color, width, height, THREE.SRGBColorSpace, anisotropy);
  barkLibrary.detail.value = arrayTexture(detail, width, height, THREE.NoColorSpace, anisotropy);
  for (const texture of previous) texture.dispose();
  barkLibrary.ready.value = 1;
}

// What a directory of bundles lists: id -> { url, mean }.
async function listed(directory) {
  const response = await fetch(`${directory}manifest.json`, { cache: 'no-cache' });
  const { barks = {} } = response.ok ? await response.json() : {};
  return Object.fromEntries(Object.entries(barks).map(([id, { file, mean }]) => [id, { url: directory + file, mean }]));
}

async function loadScans(entries, anisotropy) {
  const status = barkLibrary.status;
  const layerBytes = BARK_SIZE * BARK_SIZE * 4;
  const color = new Uint8Array(layerBytes * LAYERS), detail = new Uint8Array(layerBytes * LAYERS);
  const loaded = [];
  await Promise.all([layEarth(color, detail, BARK_SIZE, BARK_SIZE), ...BARKS.map(async (bark, layer) => {
    try {
      const entry = entries[bark.id];
      if (!entry) throw new Error(`${bark.id}: not published`);
      lay(color, detail, layer, await bundle(entry.url));
      loaded.push([layer, entry.mean, bark.relief]);
      status.scanned.push(bark.id);
    } catch (error) {
      status.errors.push(String(error?.message || error));
      layPlain(color, detail, layer, layerBytes);
      loaded.push([layer, [NEUTRAL_LINEAR, NEUTRAL_LINEAR, NEUTRAL_LINEAR], 0]);
    }
  })]);
  // the few that ship with the game do not make a wood: without the others, paint them all
  if (BARKS.every((bark) => bark.cc0 || bark.grown || !status.scanned.includes(bark.id))) { status.scanned.length = 0; return false; }
  publish(color, detail, BARK_SIZE, BARK_SIZE, anisotropy);
  for (const [layer, mean, relief] of loaded) {
    barkLibrary.mean.value[layer].fromArray(mean);
    barkLibrary.lay.value[layer].set(relief, 0, 0, 0);
  }
  return true;
}

// No scans: the painted styles, one layer between frames at a time.
async function paintLayers(anisotropy) {
  const status = barkLibrary.status;
  const [width, height] = FALLBACK;
  const layerBytes = width * height * 4;
  const color = new Uint8Array(layerBytes * LAYERS), detail = new Uint8Array(layerBytes * LAYERS);
  for (let i = 0; i < detail.length; i += 4) { detail[i] = detail[i + 1] = 128; detail[i + 2] = 235; detail[i + 3] = 255; }
  const pause = () => new Promise((resolve) => (globalThis.requestIdleCallback
    ? requestIdleCallback(resolve, { timeout: 400 }) : setTimeout(resolve, 30)));
  const means = [];
  for (const [layer, bark] of BARKS.entries()) {
    await pause();
    if (status.state === 'scanned') return;
    const { data, mean } = paintBark(bark.fallback, 7001 + layer * 101, width, height);
    color.set(data, layer * layerBytes);
    means.push(mean);
  }
  await layEarth(color, detail, width, height);
  if (status.state === 'scanned') return;
  publish(color, detail, width, height, anisotropy);
  means.forEach((mean, layer) => barkLibrary.mean.value[layer].fromArray(mean));
  status.painted = BARKS.map((bark) => bark.id);
  status.state = 'painted';
}

let started = false;

// Begins loading on the first call; the tree field calls it when it is given a world.
export function configureBark(renderer) {
  if (started || typeof document === 'undefined' || typeof OffscreenCanvas === 'undefined') return;
  started = true;
  const anisotropy = Math.min(8, renderer?.capabilities?.getMaxAnisotropy?.() || 8);
  const status = barkLibrary.status;
  // Under the development server the bundles come from this machine;
  // ?bark=published takes them from the asset site as a player would, and
  // ?bark=0 shows the game without them.
  const choice = new URLSearchParams(globalThis.location?.search || '').get('bark');
  const directory = choice === '0' ? null
    : globalThis.__NMS_DEV_SERVER__ && choice !== 'published' ? BARK_LOCAL : BARK_PUBLISHED;
  status.source = directory;
  status.state = 'loading';
  let painting = null;
  const paint = () => {
    painting ??= paintLayers(anisotropy).catch((error) => {
      status.errors.push(String(error?.message || error));
      console.warn('bark: trees keep the plain colour of their bark', error);
    });
  };
  if (!directory) { paint(); return; }
  // No deadline on the requests themselves: a slow line still ends in scanned
  // bark. Trees that have waited long enough get the painted bark meanwhile.
  const patience = setTimeout(paint, PATIENCE_MS);
  Promise.all([listed(BARK_OPEN).catch(() => ({})), listed(BARK_GROWN).catch(() => ({})), listed(directory)])
    .then(([open, grown, scans]) => loadScans({ ...open, ...grown, ...scans }, anisotropy))
    .catch((error) => { status.errors.push(String(error?.message || error)); return false; })
    .then((scanned) => {
      clearTimeout(patience);
      if (scanned) status.state = 'scanned';
      else paint();
    });
}
