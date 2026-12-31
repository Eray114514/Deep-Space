import { gpuScore } from './gpu-scores.js';
import { t } from './i18n/index.js';

export const GRAPHICS_SETTINGS_KEY = 'deep-space.graphics.v1';
export const GRAPHICS_SETTINGS_VERSION = 1;

export const QUALITY_PROFILES = Object.freeze({
  performance: Object.freeze({
    id: 'performance', scanSize: 256, groundAtlasSize: 1536, bareAtlasAcross: 8, scanDecodeLanes: 2,
    liteClouds: Object.freeze({ scale: 0.2, steps: 56, maxPixels: 82944 }), get label() { return t('quality.performance'); }, dprMin: 0.85, dprTarget: 0.9, dprMax: 1.0,
    shadowMap: 1024, shadowDistance: 180,
    sunCascades: Object.freeze({ splits: Object.freeze([180]), resolution: 512, terrainRange: 3600 }),
    indirectLight: Object.freeze({ stride: 0, taps: 0, traceSteps: 0 }),
    terrainScreenError: 1.35, grassRadius: 28, grassDensity: 0.62,
    gpuVegetation: Object.freeze({grassWideReach:102,grassReach:30,shrubReach:160,treeReach:2100,lodScale:0.44,grass:0.86,shrub:0.93,tree:1.03,variants:2}),
    treeDensity: 0.55, waterInteractionSize: 256, waterReflectionHz: 15,
    waterReflectionScale: 0.35, waterTransmissionScale: 0,
    parallaxDistance: 0, analyticSkyFallback: true,
    spaceRadianceResolution: 256, reflectionProbeResolution: 48,
  }),
  balanced: Object.freeze({
    id: 'balanced', scanSize: 512, groundAtlasSize: 2304, bareAtlasAcross: 12, scanDecodeLanes: 4,
    liteClouds: Object.freeze({ scale: 0.23, steps: 80, maxPixels: 129600 }), get label() { return t('quality.balanced'); }, dprMin: 0.95, dprTarget: 1.0, dprMax: 1.35,
    shadowMap: 2048, shadowDistance: 350,
    sunCascades: Object.freeze({ splits: Object.freeze([32, 720]), resolution: 768, terrainRange: 7200 }),
    indirectLight: Object.freeze({ stride: 4, taps: 3, traceSteps: 0 }),
    terrainScreenError: 1.0, grassRadius: 45, grassDensity: 0.82,
    gpuVegetation: Object.freeze({grassWideReach:210,grassReach:64,shrubReach:310,treeReach:3100,lodScale:0.72,grass:1.04,shrub:1.30,tree:1.24,variants:2}),
    treeDensity: 0.8, waterInteractionSize: 512, waterReflectionHz: 30,
    waterReflectionScale: 0.5, waterTransmissionScale: 0,
    parallaxDistance: 0, analyticSkyFallback: false,
    spaceRadianceResolution: 512, reflectionProbeResolution: 128,
  }),
  high: Object.freeze({
    id: 'high', scanSize: 768, groundAtlasSize: 3072, bareAtlasAcross: 16, scanDecodeLanes: 8,
    liteClouds: Object.freeze({ scale: 0.304, steps: 88, maxPixels: 259200 }), get label() { return t('quality.high'); }, dprMin: 0.95, dprTarget: 1, dprMax: 1.4,
    shadowMap: 2048, shadowDistance: 500,
    sunCascades: Object.freeze({ close: 3.5, splits: Object.freeze([20, 160, 1920]), resolution: 1280, terrainRange: 10500 }),
    indirectLight: Object.freeze({ stride: 3, taps: 5, traceSteps: 28 }),
    terrainScreenError: 0.85, grassRadius: 58, grassDensity: 0.91,
    gpuVegetation: Object.freeze({grassWideReach:285,grassReach:94,shrubReach:420,treeReach:3900,lodScale:0.88,grass:1.16,shrub:1.62,tree:1.31,variants:4}),
    treeDensity: 0.9, waterInteractionSize: 512, waterReflectionHz: 45,
    waterReflectionScale: 0.62, waterTransmissionScale: 0,
    parallaxDistance: 10, analyticSkyFallback: false,
    spaceRadianceResolution: 1024, reflectionProbeResolution: 256,
  }),
  ultra: Object.freeze({
    id: 'ultra', scanSize: 1024, groundAtlasSize: 4096, bareAtlasAcross: 18, scanDecodeLanes: 0,
    liteClouds: Object.freeze({ scale: 0.5, steps: 96, maxPixels: 940000 }), get label() { return t('quality.ultra'); }, dprMin: 0.9, dprTarget: 1.0, dprMax: 1.5,
    shadowMap: 2048, shadowDistance: 650,
    sunCascades: Object.freeze({ close: 3.5, splits: Object.freeze([16, 112, 520, 2304]), resolution: 1536, terrainRange: 12000 }),
    indirectLight: Object.freeze({ stride: 2, taps: 8, traceSteps: 48 }),
    terrainScreenError: 0.72, grassRadius: 70, grassDensity: 1,
    gpuVegetation: Object.freeze({grassWideReach:340,grassReach:120,shrubReach:520,treeReach:4400,lodScale:1,grass:1.20,shrub:1.75,tree:1.38,variants:4}),
    treeDensity: 1, waterInteractionSize: 1024, waterReflectionHz: 60,
    waterReflectionScale: 0.75, waterTransmissionScale: 0,
    parallaxDistance: 15, analyticSkyFallback: false,
    spaceRadianceResolution: 1024, reflectionProbeResolution: 256,
  }),
});

export const FSR_SCALES = Object.freeze({ auto: 1, native: 1, quality: 2 / 3, balanced: 1 / 1.7, performance: 0.5 });
const FSR_MODES = new Set([...Object.keys(FSR_SCALES), 'off']);
const QUALITY_VALUES = new Set(['auto', ...Object.keys(QUALITY_PROFILES)]);
// Store only the departures from a base preset. Unchanged groups still
// inherit the device recommendation and future updates to that preset.
export const DETAIL_GROUPS = ['terrain', 'trees', 'grass', 'shrubs', 'reach', 'treeReach', 'lod', 'rocks',
  'clouds', 'shadows', 'shadowRange', 'lighting', 'reflections'];
export const SWITCHES = ['ao', 'bloom'];

/** What is set above the preset advised for this computer. */
export function aboveAdvice({ quality, overrides }, advised) {
  const order = Object.keys(QUALITY_PROFILES), limit = order.indexOf(advised);
  const base = quality === 'auto' ? advised : quality;
  const above = (tier) => order.indexOf(tier) > limit;
  return {
    preset: above(base),
    // (only the lowest preset leaves the switches off)
    details: [...DETAIL_GROUPS.filter((key) => above(overrides[key] ?? base)),
      ...SWITCHES.filter((key) => limit === 0 && (overrides[key] ?? base !== 'performance'))],
  };
}

const RENDERER_VALUES = new Set(['auto', 'webgpu']);

export function resolveIndirectLight(profile, detailStage = 0) {
  const { stride, taps, traceSteps } = profile.indirectLight;
  if (!stride || detailStage >= 5 || (!taps && detailStage >= 4)) return {stride:0,taps:0,traceSteps:0};
  return {
    stride: stride + Number(detailStage >= 2),
    taps: taps ? Math.max(3, taps - 2 * Number(detailStage >= 1) - Number(detailStage >= 3)) : 0,
    traceSteps: detailStage >= 4 || !traceSteps ? 0 : traceSteps - 8 * Number(detailStage >= 1) - 6 * Number(detailStage >= 3),
  };
}

export function resolveSunCascades(profile, distance = profile.shadowDistance) {
  const { close = 0, splits, resolution, terrainRange } = profile.sunCascades;
  const scale = Math.min(1, distance / profile.shadowDistance);
  const reduced = splits.filter((_, i) => scale > 0.65 || splits.length <= 2 || i !== splits.length - 2);
  return {
    close: scale > 0.65 ? close : 0,
    splits: reduced.map((r, i) => i === 0 && reduced.length > 1 ? r : Math.round(r * scale)),
    resolution: Math.max(512, Math.round(resolution * scale / 256) * 256),
    terrainRange: Math.round(terrainRange * scale),
  };
}

// Set once at the start, the picture stays as it is: a frame rate that falls is
// no reason to blur what the player looks at. Giving way is for who asks for it.
export const defaultAdaptation = () => 'off';

export function sanitizeGraphicsSettings(value = {}) {
  const quality = QUALITY_VALUES.has(value.quality) ? value.quality : 'auto';
  const fsr = FSR_MODES.has(value.fsr) ? value.fsr : 'auto';
  const overrides = {};
  for (const key of DETAIL_GROUPS) {
    const tier = value.overrides?.[key];
    if (typeof tier === 'string' && Object.hasOwn(QUALITY_PROFILES, tier) && tier !== quality) overrides[key] = tier;
  }
  for (const key of SWITCHES) {
    const enabled = value.overrides?.[key];
    if (typeof enabled === 'boolean' && (quality === 'auto' || enabled !== (quality !== 'performance'))) {
      overrides[key] = enabled;
    }
  }
  const policy = value.adaptive;
  return {
    version: GRAPHICS_SETTINGS_VERSION, detailVersion: 3, renderer: 'auto', quality, fsr, overrides,
    adaptive: policy === 'off' || policy === 'full' || (policy === 'resolution' && fsr === 'auto')
      ? policy : defaultAdaptation(),
    target: [30, 45, 60].includes(value.target) ? value.target : 0,
    sharpness: Number.isInteger(value.sharpness) && value.sharpness >= 0 && value.sharpness <= 100
      ? value.sharpness : 55,
  };
}

// Resource-backed changes rebuild the surface fields or the cloud shader.
// WebGL inserts GTAO into the composer at startup. WebGPU can add it lazily.
const rebuildGroups = ['trees', 'grass', 'shrubs', 'treeReach', 'reach', 'lod', 'rocks', 'clouds'];
export function needsGraphicsRebuild(key) {
  return key === 'quality' || key === 'method' || rebuildGroups.includes(key);
}

export function presetRenderScale(settings, profile, stage = 0) {
  if (settings.fsr !== 'auto') return FSR_SCALES[settings.fsr] ?? 1;
  const ceiling = { performance: 0.5, balanced: 2 / 3, high: 0.83, ultra: 1 }[profile.id];
  return ceiling * FSR_SCALE_STEPS[Math.min(3, stage)];
}

// The pixels a frame is drawn with under the automatic preset, for a card of the
// score that goes with each. Past these a card has more to do than it can.
const PIXEL_BUDGETS = { performance: [1.05e6, 9], balanced: [1.6e6, 12], high: [2.4e6, 17], ultra: [2.9e6, 22] };
function pixelBudget(tier, score) {
  const [pixels, usual] = PIXEL_BUDGETS[tier];
  return pixels * (score ? Math.min(1.8, Math.max(0.75, score / usual)) : 1);
}

/** The one render scale a game is played at, unless the player has asked for it to give way. */
export function steadyRenderScale(settings, profile, pixels = 0) {
  const scale = presetRenderScale(settings, profile);
  if (settings.fsr !== 'auto' || !profile.automatic || !pixels) return scale;
  // Never under half, where fine leaves and grass can no longer be put together again.
  const least = Math.min(scale, 0.5);
  for (const share of fsrScaleSteps(pixels)) {
    const step = Math.max(least, share * scale);
    if (pixels * step * step <= profile.pixelBudget * 1.05) return step;
  }
  return least;
}

export function graphicsRestartNeeded(before, after) {
  return before.quality !== after.quality || (before.fsr === 'off') !== (after.fsr === 'off')
    || [...DETAIL_GROUPS, ...SWITCHES].some(key =>
      needsGraphicsRebuild(key) && before.overrides[key] !== after.overrides[key]);
}

export const FSR_SCALE_STEPS = Object.freeze([1, 0.85, 0.75, FSR_SCALES.quality]);

// A screen of 4K still has 1080 lines or more at these. Smaller ones would turn
// soft, and stop at the steps above.
const LARGE_SCREEN_STEPS = [FSR_SCALES.balanced, FSR_SCALES.performance];
const fsrScaleSteps = (pixels) => [...FSR_SCALE_STEPS, ...LARGE_SCREEN_STEPS.filter((scale) => pixels * scale * scale >= 1920 * 1080 * 0.95)];

// `pixels` are those of the display. `steps` are the render scales the governor
// goes down through before it gives up any effect.
export function adaptationPlan(settings, useFsr, pixels = 0, profile = null) {
  const scale = useFsr && settings.fsr === 'auto' && settings.adaptive !== 'off';
  const full = settings.adaptive === 'full';
  const ceiling = profile ? presetRenderScale(settings, profile) : 1;
  if (!scale) return { scale, steps: [profile ? steadyRenderScale(settings, profile, pixels) : 1], maxStage: full ? 5 : 0, allowDprSteps: full && !useFsr };
  let steps = fsrScaleSteps(pixels);
  // Large displays use the same absolute floor across all presets. Avoid
  // charging the governor for duplicate or unreachable steps.
  if (steps.length > FSR_SCALE_STEPS.length) {
    const floor = Math.min(ceiling, steps.at(-1));
    steps = [...steps.map(s => s * ceiling).filter(s => s > floor + 1e-6), floor];
  } else {
    steps = steps.map(s => s * ceiling);
  }
  return { scale, steps, maxStage: steps.length - 1 + (full ? 5 : 0), allowDprSteps: full && !useFsr };
}

// A frame budget for the adaptive governor, not a frame limiter. The
// flight weight fades at the edges of the local daytime cloud volume.
export function adaptiveFrameBudgetMs(tier, targetFps, cloudFlight = 0) {
  if (targetFps) return 1000 / targetFps;
  if (tier === 'performance') return 1000 / 30;
  if (tier === 'balanced') return 1000 / 45;
  return tier === 'ultra' ? 16.67 + (25 - 16.67) * cloudFlight : 16.67;
}

// Avoid starting at native 4K and waiting through three slow observation
// windows. This is only a starting point, never a ceiling on recovery.
export function initialScaleStage(settings, profile, pixels) {
  const { scale: adapts, steps } = adaptationPlan(settings, true, pixels, profile);
  if (!profile.automatic || !adapts) return 0;
  const budget = profile.id === 'ultra' ? 1920 * 1080 : profile.id === 'performance' ? 1280 * 720 : 1600 * 900;
  const step = steps.findIndex(scale => pixels * scale * scale <= budget * 1.05);
  return step < 0 ? steps.length - 1 : step;
}

export function readGraphicsSettings(storage = globalThis.localStorage) {
  try {
    const parsed = JSON.parse(storage?.getItem(GRAPHICS_SETTINGS_KEY) || 'null');
    if (parsed?.version !== GRAPHICS_SETTINGS_VERSION) return sanitizeGraphicsSettings();
    if (!parsed.detailVersion && parsed.overrides) {
      // The first menu stored each of these pairs as a single choice.
      const o = parsed.overrides;
      parsed.overrides = { shrubs: o.grass, treeReach: o.reach, shadowRange: o.shadows,
        reflections: o.lighting, ...o };
    }
    // Until version 3 giving way was the default, and stored as if it had been
    // chosen. Only who also set a frame rate to hold has asked for it.
    if (!(parsed.detailVersion >= 3) && !parsed.target) delete parsed.adaptive;
    return sanitizeGraphicsSettings(parsed);
  } catch {
    return sanitizeGraphicsSettings();
  }
}

export function writeGraphicsSettings(settings, storage = globalThis.localStorage) {
  const value = sanitizeGraphicsSettings(settings);
  storage?.setItem(GRAPHICS_SETTINGS_KEY, JSON.stringify(value));
  return value;
}

function urlQuality(params) {
  const value = params?.get?.('quality');
  if (value === 'low') return 'performance';
  // Historical QA links used high for Ultra. The menu stores the new high tier directly.
  if (value === 'high') return 'ultra';
  return QUALITY_VALUES.has(value) ? value : null;
}

function urlRenderer(params) {
  const value = params?.get?.('renderer');
  return RENDERER_VALUES.has(value) ? value : null;
}

export function resolveGraphicsSettings({ params = new URLSearchParams(), storage = globalThis.localStorage } = {}) {
  const saved = readGraphicsSettings(storage);
  const qualityOverride = urlQuality(params);
  const rendererOverride = urlRenderer(params);
  return {
    ...sanitizeGraphicsSettings({ ...(qualityOverride ? { quality: qualityOverride } : saved),
      fsr: FSR_MODES.has(params.get('fsr')) ? params.get('fsr') : saved.fsr }),
    renderer: rendererOverride || 'auto',
    source: {
      quality: qualityOverride ? 'url' : saved.quality !== 'auto' ? 'saved' : 'auto',
      renderer: rendererOverride ? 'url' : 'auto',
    },
  };
}

const amdOnProcessor = name => !/\bRX\b/i.test(name) && (
  /Radeon(?:\s*\(TM\))?\s*(?:R[2-7]\s*)?Graphics\b/i.test(name)
  || /Radeon(?:\s*\(TM\))?\s*(?:610|660|680|740|760|780|840|860|880|890)M\b/i.test(name)
  || /Vega\s*\d+|Vega Mobile/i.test(name)
  || /radeonsi.*\b(?:renoir|cezanne|barcelo|rembrandt|phoenix|hawk|strix|mendocino|lucien|picasso|raven|raphael|granite)\b/i.test(name));

// Classify the real WEBGL_debug_renderer_info / WebGPU adapter strings before
// mapping them to the renderer-independent quality profiles above.
export function classifyGpuTier(gpuName = '') {
  if (!gpuName) return 'unknown';
  if (/SwiftShader|llvmpipe|softpipe|lavapipe|Software Rasterizer|Microsoft Basic Render|Google SwiftShader|\bWARP\b/i.test(gpuName)) return 'low';

  // Firefox names a card of the same make in place of the real one.
  if (/or similar/i.test(gpuName) && !/Intel/i.test(gpuName)) return 'unknown';

  // Measured on an RTX 5080 Laptop, 22 on this scale, at 1080p: Ultra 23 to 44
  // frames a second, Balanced 46 to 70.
  const score = gpuScore(gpuName);
  if (score) return score >= 21 ? 'high' : score >= 15.5 ? 'mainstream' : 'mid';

  if (/NVIDIA|GeForce/i.test(gpuName)) {
    if (/GeForce\s*(?:MX\d{3}|940M|930M|920M)/i.test(gpuName)) return 'low';
    if (/GeForce\s*(?:GTX\s*)?(?:10[45]0|16[35]0)/i.test(gpuName)) return 'low';
    return 'mid';
  }

  if (/AMD|Radeon/i.test(gpuName)) {
    if (amdOnProcessor(gpuName)) return 'low';
    if (/RX\s*6[345]\d0/i.test(gpuName)) return 'low';
    if (/RX\s*5\d{3}/i.test(gpuName)) return /RX\s*57\d0/i.test(gpuName) ? 'mid' : 'low';
    if (/Radeon\s*(?:RX\s*)?[45]\d{2,3}/i.test(gpuName)) return 'low';
    return 'mid';
  }

  if (/Intel/i.test(gpuName)) {
    if (/Arc[^\d]*[AB]\d{3,4}/i.test(gpuName)) {
      return /Arc[^\d]*[AB][5-8]\d{2,3}/i.test(gpuName) ? 'mid' : 'low';
    }
    return 'low';
  }

  if (/\b(?:UHD|HD)\s*Graphics\b|\bIris(?:\(R\))?\s*(?:Xe|Plus|Pro)?\s*Graphics\b/i.test(gpuName)) {
    return 'low';
  }

  if (/Apple\s*M/i.test(gpuName)) {
    return /Apple\s*M[1-4]\s*(?:Pro|Max|Ultra)/i.test(gpuName) ? 'high' : 'mid';
  }
  return 'unknown';
}

export function isLowPowerGpu(gpuName = '') {
  return classifyGpuTier(gpuName) === 'low';
}

// Weak graphics that are part of the processor. The computer may well have a
// card of its own beside them, which a weak card tells nothing about.
export function isIntegratedGpu(gpuName = '') {
  if (!isLowPowerGpu(gpuName)) return false;
  if (/Intel|\b(?:UHD|HD|Iris)\b/i.test(gpuName)) return !/Arc[^\d]*[AB]\d{3,4}|\bxe\d?-hpg|Xe MAX/i.test(gpuName);
  return /AMD|Radeon/i.test(gpuName) && !/Radeon Pro/i.test(gpuName) && amdOnProcessor(gpuName);
}

// "ANGLE (NVIDIA, NVIDIA GeForce RTX 5080 Laptop GPU (0x…) Direct3D11 …)" → the model.
export function gpuModel(gpuName = '') {
  const name = gpuName.replace('ANGLE Metal Renderer: ', '').replace(/\((?:R|TM)\)/g, '');
  return /^ANGLE \([^,]+,\s*(.+?)\s*(?:\(0x[0-9a-f]+\)|Direct3D|OpenGL|Vulkan|Metal|,|\)$)/i.exec(name)?.[1] || name;
}

const presetOrder = Object.keys(QUALITY_PROFILES);
export function chooseAutomaticQuality(gpuName = '', { width = 1920, height = 1080, deviceMemory, measured } = {}) {
  const hardware = classifyGpuTier(gpuName);
  let index = { high: 3, mainstream: 2, mid: 1, low: 0 }[hardware] ?? (width * height > 3840 * 2160 ? 0 : 1);
  // Some browsers cap this hint at eight even on large machines.
  if (deviceMemory > 0 && deviceMemory < 8) index = Math.max(0, index - 1);
  const known = presetOrder.indexOf(measured);
  if (known >= 0) index = hardware === 'unknown' ? known : Math.min(index, known);
  return presetOrder[index];
}

export function resolveQualityProfile(settings, gpuName = '', display = {}) {
  const { quality: requested, overrides } = sanitizeGraphicsSettings(settings);
  const automatic = requested === 'auto';
  const id = automatic ? chooseAutomaticQuality(gpuName, display) : requested;
  const base = QUALITY_PROFILES[id];
  const group = key => QUALITY_PROFILES[overrides[key]] ?? base;
  const trees = group('trees'), grass = group('grass'), reach = group('reach');
  const clouds = group('clouds'), shadows = group('shadows'), range = group('shadowRange');
  const gi = group('lighting').indirectLight, ssr = group('reflections').indirectLight;
  // Both estimators write the same reduced-resolution buffer. A disabled
  // estimator contributes no samples and cannot force a finer grid.
  const stride = gi.stride && ssr.stride ? Math.min(gi.stride, ssr.stride) : gi.stride || ssr.stride;
  const splits = shadows.sunCascades.splits;
  const ratio = range.sunCascades.splits.at(-1) / splits.at(-1);
  const sunCascades = Object.freeze({
    resolution: shadows.sunCascades.resolution, terrainRange: range.sunCascades.terrainRange, close: shadows.sunCascades.close,
    splits: Object.freeze(splits.map((r, i) => i || splits.length === 1
      ? Math.round(r * ratio) : Math.min(r, Math.max(1, Math.floor(splits[1] * ratio * 0.5))))),
  });
  const gpuVegetation = Object.freeze({
    ...reach.gpuVegetation, grass: grass.gpuVegetation.grass, shrub: group('shrubs').gpuVegetation.shrub,
    treeReach: group('treeReach').gpuVegetation.treeReach,
    tree: trees.gpuVegetation.tree, lodScale: group('lod').gpuVegetation.lodScale,
    variants: group('lod').gpuVegetation.variants,
    fineBlades: group('grass').id !== 'performance',
  });
  return Object.freeze({
    ...base, requested, automatic, gpuVegetation, pixelBudget: pixelBudget(id, gpuScore(gpuName)),
    grassRadius: reach.grassRadius, grassDensity: grass.grassDensity, treeDensity: trees.treeDensity,
    leafMip: Number(trees.id === 'performance'),
    waterQuality: group('reflections').id, surfaceQuality: group('lighting').id, shadowQuality: group('shadows').id,
    stationDetail: { performance: 0.42, balanced: 0.68, high: 0.86, ultra: 1 }[group('lod').id],
    terrainQuality: group('terrain').id, terrainScreenError: group('terrain').terrainScreenError,
    rockReach: { performance: 0.65, balanced: 1, high: 1.1, ultra: 1.2 }[group('rocks').id],
    // how much of what grows on trees and stones is there to be met at arm's length: moss, ferns on the bark
    closeGrowth: { performance: 0, balanced: 0.45, high: 0.75, ultra: 1 }[group('shrubs').id],
    cloudQuality: clouds.id, liteClouds: clouds.liteClouds,
    sunCascades, shadowMap: shadows.shadowMap, shadowDistance: range.shadowDistance,
    indirectLight: Object.freeze({ stride, taps: gi.taps, traceSteps: ssr.traceSteps }),
    ao: overrides.ao ?? id !== 'performance', bloom: overrides.bloom ?? id !== 'performance',
  });
}

export function rendererParamsForSettings(settings, params = new URLSearchParams()) {
  const next = new URLSearchParams(params);
  if (!next.has('renderer')) next.set('renderer', 'auto');
  return next;
}
