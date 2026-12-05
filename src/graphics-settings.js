export const GRAPHICS_SETTINGS_KEY = 'deep-space.graphics.v1';
export const GRAPHICS_SETTINGS_VERSION = 1;

export const QUALITY_PROFILES = Object.freeze({
  performance: Object.freeze({
    id: 'performance', liteClouds: Object.freeze({ scale: 0.34, steps: 56, maxPixels: 260000 }), label: '性能', dprMin: 0.85, dprTarget: 0.9, dprMax: 1.0,
    volumeScale: 0.45, cloudSteps: 48, cloudStepsWebGPU: 24, shadowMap: 1024, shadowDistance: 180,
    sunCascades: Object.freeze({ splits: Object.freeze([32, 720]), resolution: 768, terrainRange: 6000 }),
    indirectLight: Object.freeze({ stride: 0, taps: 0, traceSteps: 0 }),
    terrainScreenError: 1.35, grassRadius: 28, grassDensity: 0.62,
    gpuVegetation: Object.freeze({grassWideReach:170,grassReach:54,shrubReach:260,treeReach:3000,lodScale:0.80,grass:1.04,shrub:1.25,tree:1.10,variants:2}),
    treeDensity: 0.55, waterInteractionSize: 256, waterReflectionHz: 15,
    waterReflectionScale: 0.35, waterTransmissionScale: 0,
    parallaxDistance: 0, analyticSkyFallback: true,
    spaceRadianceResolution: 512, reflectionProbeResolution: 64,
    adaptiveOrder: ['volumeScale', 'cloudSteps', 'waterReflectionHz', 'grassDensity',
      'shadowDistance', 'treeDensity', 'dpr'],
  }),
  balanced: Object.freeze({
    id: 'balanced', liteClouds: Object.freeze({ scale: 0.42, steps: 80, maxPixels: 400000 }), label: '均衡', dprMin: 0.95, dprTarget: 1.0, dprMax: 1.35,
    volumeScale: 0.6, cloudSteps: 80, cloudStepsWebGPU: 40, shadowMap: 2048, shadowDistance: 350,
    sunCascades: Object.freeze({ splits: Object.freeze([24, 192, 1440]), resolution: 1024, terrainRange: 9000 }),
    indirectLight: Object.freeze({ stride: 3, taps: 5, traceSteps: 32 }),
    terrainScreenError: 1.0, grassRadius: 45, grassDensity: 0.82,
    gpuVegetation: Object.freeze({grassWideReach:260,grassReach:84,shrubReach:380,treeReach:3800,lodScale:0.92,grass:1.12,shrub:1.5,tree:1.24,variants:4}),
    treeDensity: 0.8, waterInteractionSize: 512, waterReflectionHz: 30,
    waterReflectionScale: 0.5, waterTransmissionScale: 0,
    parallaxDistance: 0, analyticSkyFallback: false,
    spaceRadianceResolution: 1024, reflectionProbeResolution: 128,
    adaptiveOrder: ['volumeScale', 'cloudSteps', 'waterReflectionHz', 'grassDensity',
      'shadowDistance', 'treeDensity', 'dpr'],
  }),
  ultra: Object.freeze({
    id: 'ultra', liteClouds: Object.freeze({ scale: 0.5, steps: 96, maxPixels: 940000 }), label: '极致', dprMin: 0.9, dprTarget: 1.0, dprMax: 1.5,
    volumeScale: 0.75, cloudSteps: 124, cloudStepsWebGPU: 56, shadowMap: 2048, shadowDistance: 650,
    sunCascades: Object.freeze({ splits: Object.freeze([16, 112, 520, 2304]), resolution: 1536, terrainRange: 12000 }),
    indirectLight: Object.freeze({ stride: 2, taps: 8, traceSteps: 48 }),
    terrainScreenError: 0.72, grassRadius: 70, grassDensity: 1,
    gpuVegetation: Object.freeze({grassWideReach:340,grassReach:120,shrubReach:520,treeReach:4400,lodScale:1,grass:1.20,shrub:1.75,tree:1.38,variants:4}),
    treeDensity: 1, waterInteractionSize: 1024, waterReflectionHz: 60,
    waterReflectionScale: 0.75, waterTransmissionScale: 0,
    parallaxDistance: 15, analyticSkyFallback: false,
    spaceRadianceResolution: 1024, reflectionProbeResolution: 256,
    adaptiveOrder: ['volumeScale', 'cloudSteps', 'waterReflectionHz', 'grassDensity',
      'shadowDistance', 'treeDensity', 'dpr'],
  }),
});

const FSR_MODES = new Set(['auto', 'native', 'quality', 'off']);
const QUALITY_VALUES = new Set(['auto', 'performance', 'balanced', 'ultra']);
const RENDERER_VALUES = new Set(['auto', 'webgl', 'webgpu']);

export function resolveIndirectLight(profile, detailStage = 0) {
  const { stride, taps, traceSteps } = profile.indirectLight;
  if (!stride || detailStage >= 5) return {stride:0,taps:0,traceSteps:0};
  return {
    stride: stride + Number(detailStage >= 2),
    taps: Math.max(3,taps - 2*Number(detailStage >= 1) - Number(detailStage >= 3)),
    traceSteps: detailStage >= 4 ? 0 : traceSteps - 8*Number(detailStage >= 1) - 6*Number(detailStage >= 3),
  };
}

export function resolveSunCascades(profile, distance = profile.shadowDistance) {
  const { splits, resolution, terrainRange } = profile.sunCascades;
  const scale = Math.min(1, distance / profile.shadowDistance);
  const reduced = splits.filter((_, i) => scale > 0.65 || splits.length <= 2 || i !== splits.length - 2);
  return {
    splits: reduced.map((r, i) => i === 0 ? r : Math.round(r * scale)),
    resolution: Math.max(512, Math.round(resolution * scale / 256) * 256),
    terrainRange: Math.round(terrainRange * scale),
  };
}

export function sanitizeGraphicsSettings(value = {}) {
  return {
    version: GRAPHICS_SETTINGS_VERSION,
    fsr: FSR_MODES.has(value.fsr) ? value.fsr : 'auto',
    quality: QUALITY_VALUES.has(value.quality) ? value.quality : 'auto',
    // Renderer is not a player preference. Keep the field for V1 migration
    // and diagnostics, but discard any previously saved manual backend.
    renderer: 'auto',
  };
}

export function readGraphicsSettings(storage = globalThis.localStorage) {
  try {
    const parsed = JSON.parse(storage?.getItem(GRAPHICS_SETTINGS_KEY) || 'null');
    return parsed?.version === GRAPHICS_SETTINGS_VERSION
      ? sanitizeGraphicsSettings(parsed) : sanitizeGraphicsSettings();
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
    ...sanitizeGraphicsSettings({ quality: qualityOverride || saved.quality,
      fsr: FSR_MODES.has(params.get('fsr')) ? params.get('fsr') : saved.fsr }),
    renderer: rendererOverride || 'auto',
    source: {
      quality: qualityOverride ? 'url' : saved.quality !== 'auto' ? 'saved' : 'auto',
      renderer: rendererOverride ? 'url' : 'auto',
    },
  };
}

// Classify the real WEBGL_debug_renderer_info / WebGPU adapter strings before
// mapping them to the renderer-independent quality profiles above.
export function classifyGpuTier(gpuName = '') {
  if (!gpuName) return 'unknown';
  if (/SwiftShader|llvmpipe|softpipe|lavapipe|Software Rasterizer|Microsoft Basic Render|Google SwiftShader|\bWARP\b/i.test(gpuName)) return 'low';

  if (/NVIDIA|GeForce/i.test(gpuName)) {
    if (/GeForce\s*(?:MX\d{3}|940M|930M|920M)/i.test(gpuName)) return 'low';
    if (/GeForce\s*(?:GTX\s*)?(?:10[45]0|16[35]0)/i.test(gpuName)) return 'low';
    if (/GeForce\s*(?:GTX\s*)?(?:1060|1070|1660)/i.test(gpuName)) return 'mid';
    if (/GeForce\s*(?:GTX\s*)?1080/i.test(gpuName)) return 'high';
    if (/RTX\s*20\d0/i.test(gpuName)) {
      return /RTX\s*20[89]0/i.test(gpuName) ? 'high' : 'mid';
    }
    if (/RTX\s*30\d0/i.test(gpuName)) {
      return /RTX\s*30(?:90|80)/i.test(gpuName) && !/Laptop/i.test(gpuName)
        ? 'high' : 'mid';
    }
    if (/RTX\s*40\d0/i.test(gpuName)) {
      if (/RTX\s*40(?:90|80)/i.test(gpuName) || /RTX\s*4070\s*Ti/i.test(gpuName)) return 'high';
      return /Laptop/i.test(gpuName) ? 'mid' : 'high';
    }
    if (/RTX\s*50[789]0/i.test(gpuName)) return 'high';
    if (/RTX\s*50[56]0/i.test(gpuName)) return /Laptop/i.test(gpuName) ? 'mid' : 'high';
    return 'mid';
  }

  if (/AMD|Radeon/i.test(gpuName)) {
    if (!/\bRX\b/i.test(gpuName) && (
      /Radeon(?:\s*\(TM\))?\s*(?:R[2-7]\s*)?Graphics\b/i.test(gpuName)
      || /Radeon(?:\s*\(TM\))?\s*(?:610|660|680|740|760|780|840|860|880|890)M\b/i.test(gpuName)
      || /Vega\s*\d+|Vega Mobile/i.test(gpuName)
      || /radeonsi.*\b(?:renoir|cezanne|barcelo|rembrandt|phoenix|hawk|strix|mendocino|lucien|picasso|raven|raphael|granite)\b/i.test(gpuName)
    )) return 'low';
    if (/RX\s*9\d{3}/i.test(gpuName)) return 'high';
    if (/RX\s*7\d{3}/i.test(gpuName)) return /RX\s*79\d0/i.test(gpuName) ? 'high' : 'mid';
    if (/RX\s*6\d{3}/i.test(gpuName)) {
      if (/RX\s*6[45]\d0/i.test(gpuName)) return 'low';
      if (/RX\s*6(?:[89]\d0|95\d)/i.test(gpuName)) return 'high';
      return 'mid';
    }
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

export function chooseAutomaticQuality(gpuName = '', { width = 1920, height = 1080 } = {}) {
  const tier = classifyGpuTier(gpuName);
  if (tier === 'high') return 'ultra';
  if (tier === 'low') return 'performance';
  if (tier === 'unknown' && width * height > 3840 * 2160) return 'performance';
  return 'balanced';
}

export function resolveQualityProfile(settings, gpuName = '', display = {}) {
  const requested = sanitizeGraphicsSettings(settings).quality;
  const id = requested === 'auto' ? chooseAutomaticQuality(gpuName, display) : requested;
  return Object.freeze({ ...QUALITY_PROFILES[id], requested, automatic: requested === 'auto' });
}

export function rendererParamsForSettings(settings, params = new URLSearchParams()) {
  const next = new URLSearchParams(params);
  if (!next.has('renderer')) next.set('renderer', 'auto');
  return next;
}
