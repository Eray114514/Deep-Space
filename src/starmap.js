// Star map: two-level navigation chart. The galaxy level plots star systems
// only — picking one descends into the system preview (sysview.js), where
// planets are inspected and the route is committed. Rendering for the system
// level lives in sysview.js; this module owns DOM, state and the galaxy scene.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { makeRng } from './rng.js';
import { generateSystemSpec } from './astronomy.js';
import { surfaceTemperatureK } from './surface-climate.js';
import { generateCelestialNames } from './names.js';
import { SystemView } from './sysview.js';
import { arrivalOptions, coordinateAxis } from './arrival-target.js';
import { surfaceGravity } from './universe-scale.js';
import { portEntriesFor } from './station/registry.js';
import { buildGalaxyBackdrop, CELL, GALAXY_LAYOUT_VERSION, GALAXY_RADIUS_CELLS } from './galaxy-layout.js';
import { applySystemBodyTuning } from './world-config.js';
import { registerPadSurface } from './pad-state.js';
import { inputDevice, onInputDevice, padGlyph } from './key-glyphs.js';
import { applyDom, formatNumber, isChinese, onLanguageChange, say, t } from './i18n/index.js';
import { localName } from './i18n/names.js';
import { saves } from './saves.js';
import { Places } from './atlas/places.js';
import { closePanel, openPanel, turnPage } from './panel-motion.js';
import { hourAt, placeName } from './atlas/wrist.js';

const _padRight = new THREE.Vector3();
const _padUp = new THREE.Vector3();
const _padMove = new THREE.Vector3();

const AU = 149_597_870_700;
const STAR_LIMIT = 320;
const GALAXY_DEFAULT_DISTANCE = 22;
const GALAXY_MIN_DISTANCE = 5;
const OVERVIEW_FADE_START = 52;
const OVERVIEW_FADE_END = 112;
const GALAXY_BACKDROP_COUNT = 20000;
const TYPE_COLORS = {
  lush: 0x52d7a4, ocean: 0x4ea7ff, desert: 0xe2aa65, ice: 0xb8e7ff,
  lava: 0xff6848, barren: 0x9da7ad, toxic: 0xb5e45d, exotic: 0xe47cff,
  gasGiant: 0xd29b68, iceGiant: 0x68c7df,
  blackHole: 0xffb36a,
};
const typeLabel = type => (TYPE_COLORS[type] ? t(`map.type.${type}`) : type);

function overviewMix(distance) {
  const t = THREE.MathUtils.clamp(
    (distance - OVERVIEW_FADE_START) / (OVERVIEW_FADE_END - OVERVIEW_FADE_START), 0, 1);
  return t * t * (3 - 2 * t);
}

function physicalStarClass(star) {
  const code = star.spectralClass?.[0] || 'G', kind = star.spectralClass?.endsWith('III') ? 'III' : code;
  return { code, label: 'OBAFGKMD'.includes(code) ? t(`map.starClass.${kind}`) : t('name.star'), temp: `${formatNumber(Math.round(star.temperatureK))} K` };
}

function distanceText(metres) {
  if (metres < 1e9) return t('map.thousandKm', { n: (metres / 1e6).toFixed(0) });
  if (metres < AU * 0.15) return t('map.millionKm', { n: (metres / 1e9).toFixed(2) });
  return `${(metres / AU).toFixed(3)} AU`;
}

function navigationStatus(preview) {
  // `alert` marks the statuses the panel shows as a hazard.
  const status = (id, alert = false) => ({ name: t(`map.status.${id}`), advisory: t(`map.advisory.${id}`), alert });
  if (preview.isBlackHoleSystem) return status('blackHole', true);
  const primaries = preview.bodies.filter((body) => !body.isMoon);
  const habitable = primaries.filter((body) => body.type === 'lush' || body.type === 'ocean').length;
  const anomalies = primaries.filter((body) => ['exotic', 'toxic', 'lava', 'blackHole'].includes(body.type)).length;
  const giants = primaries.filter((body) => body.type === 'gasGiant' || body.type === 'iceGiant').length;
  if (preview.isHome) return status('home');
  if (anomalies >= 2) return status('quarantine', true);
  if (habitable > 0) return status('survey');
  if (giants >= 2) return status('prospect');
  return status('unclaimed');
}

const SITE_TYPES = new Set(['hero-city-world', 'hero-floating-city', 'ring-station', 'spine-dock',
  'cluster-hub', 'research-outpost', 'mining-outpost', 'relay-outpost']);
function civilizationLabel(type) {
  return SITE_TYPES.has(type) ? t(`map.site.${type}`) : null;
}

// Ids of the words under map.water.
const WATER_PROFILE = {
  lush: 'safe', ocean: 'ocean', desert: 'underground', ice: 'frozen',
  lava: 'none', barren: 'none', toxic: 'polluted', exotic: 'unknown',
  gasGiant: 'none', iceGiant: 'none',
};
const PHENOMENA = ['lensing', 'xray', 'jet', 'delay', 'disc'];
const SIGHTS = 5;          // how many places a world begins with
const angleBetween = (a, b) => Math.acos(THREE.MathUtils.clamp(a.x * b.x + a.y * b.y + a.z * b.z, -1, 1));
const clockAt = (hour) => `${String(Math.floor(hour)).padStart(2, '0')}:${String(Math.floor(hour % 1 * 60)).padStart(2, '0')}`;
const playMapSound = (name) => window.dispatchEvent(new CustomEvent('ui-sound', { detail: name }));

function bodyProfile(body) {
  if (body.type === 'blackHole') {
    const [unit, suffix] = t('format.largeUnit');
    const large = value => (value ? formatNumber(Math.round(value / unit), { useGrouping: unit === 1 }) + suffix : '—');
    const mass = body.blackHole?.massSolar;
    return {
      gravity: t('map.hole.gravity'),
      temperature: t('map.hole.temperature', { k: formatNumber(Math.round(body.blackHole?.discTemperatureK || 0)) }),
      atmosphere: t('map.hole.atmosphere'),
      magnetosphere: t('map.hole.field', { spin: body.blackHole?.spin.toFixed(2) ?? '—' }),
      water: t('map.water.none'),
      size: t('map.hole.traits', { mass: large(mass), radius: large(mass && body.blackHole.eventHorizonKm) }),
      type: typeLabel('blackHole'),
    };
  }
  const giant = body.type === 'gasGiant' || body.type === 'iceGiant';
  const k = surfaceTemperatureK(body);
  const tempLabel = t(`map.temp.${k > 620 ? 'extreme' : k > 350 ? 'hot' : k >= 235 && k <= 330 ? 'mild' : k > 190 ? 'cold' : 'bitter'}`);
  return {
    gravity: `${surfaceGravity(body.radius, body.isMoon, body.type).toFixed(2)} g`,
    temperature: `${Math.round(k)} K · ${tempLabel}`,
    atmosphere: body.atmosphere?.composition
      ? `${body.atmosphere.composition.join(' / ')}${body.atmosphere.pressureBar == null ? '' : ` · ${body.atmosphere.pressureBar.toFixed(3)} bar`}${body.atmosphere.state ? ` · ${localName(body.atmosphere.state)}` : ''}${body.clouds ? ` · ${localName(body.clouds.regime)}${body.clouds.coverage > 0.05 ? ` (${body.clouds.condensates.map(localName).join(' / ')})` : ''}` : ''}`
      : t('map.vacuum'),
    magnetosphere: body.magnetosphere
      ? `${localName(body.magnetosphere.label)} · ${localName(body.magnetosphere.origin)} · ${t('map.earths', { n: body.magnetosphere.strengthEarth.toFixed(2) })}`
      : giant ? t('map.strong') : t('map.noData'),
    water: t(`map.water.${WATER_PROFILE[body.type] || 'unclear'}`),
    size: null,
    type: typeLabel(body.type),
  };
}

function previewSystem(seed, star, currentSystem) {
  const spec = currentSystem?.star.id === star.id
    ? currentSystem.spec
    : applySystemBodyTuning(
      generateSystemSpec(seed, star),
      (bodyId) => currentSystem?.universe?.bodyTuning?.(star.id, bodyId) || null,
    );
  const allBodies = [...spec.bodies, ...(spec.compactObjects || [])];
  const indexById = new Map(allBodies.map((body, index) => [body.bodyId, index]));
  return {
    name: spec.name, properName: spec.properName, catalogId: spec.catalogId,
    systemId: spec.systemId, isHome: spec.isHome, isBlackHoleSystem: !!spec.isBlackHoleSystem,
    star, stars: spec.stars, binaryOrbit: spec.binaryOrbit, companion: spec.companion,
    bodies: allBodies.map((body, index) => ({
      ...body, index,
      parentSpec: body.parentId ? indexById.get(body.parentId) : -1,
      orbitSpec: body.orbit,
      orbit: body.orbit.renderRadius,
    })),
  };
}

function disposeObject(root) {
  root.traverse((object) => {
    // THREE.Sprite uses one module-level shared geometry. Disposing it from a
    // scene teardown destroys the vertex buffer for every sprite created
    // afterwards, including SystemView's stellar halos.
    if (object.geometry && !object.isSprite) object.geometry.dispose();
    if (object.material) {
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) material.dispose();
    }
  });
}

function makePointTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  const context = canvas.getContext('2d');
  const gradient = context.createRadialGradient(16, 16, 0, 16, 16, 16);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.34, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.48, 'rgba(255,255,255,.82)');
  gradient.addColorStop(0.68, 'rgba(255,255,255,.12)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 32, 32);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  return texture;
}

// Target reticle: a broken ring with four outboard ticks, drawn in the
// cream HUD accent rather than a plain cyan circle.
function makeSelectionTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  const c = size / 2;
  context.lineCap = 'butt';
  context.strokeStyle = 'rgba(0,0,0,.55)';
  context.lineWidth = 7;
  const drawRing = () => {
    for (let i = 0; i < 4; i++) {
      const start = i * Math.PI / 2 + 0.2;
      context.beginPath();
      context.arc(c, c, 38, start, start + Math.PI / 2 - 0.4);
      context.stroke();
    }
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2;
      context.beginPath();
      context.moveTo(c + Math.cos(a) * 46, c + Math.sin(a) * 46);
      context.lineTo(c + Math.cos(a) * 58, c + Math.sin(a) * 58);
      context.stroke();
    }
  };
  drawRing();
  context.strokeStyle = 'rgba(240,236,220,.96)';
  context.lineWidth = 3;
  drawRing();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  return texture;
}

// Stellar glow: a tight bright core with an exponential skirt. Tinted per
// instance, so one texture serves every spectral class.
function makeGlowTexture(size = 128) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  const c = size / 2;
  const gradient = context.createRadialGradient(c, c, 0, c, c, c);
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    const a = Math.min(1, 0.62 * Math.exp(-t * 3.1) * (1 - t) ** 2 + 0.55 * Math.exp(-t * 16));
    gradient.addColorStop(t, `rgba(255,255,255,${a.toFixed(4)})`);
  }
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  return texture;
}

function blurGrid(src, n, radius, passes = 3) {
  let a = src;
  let b = new Float32Array(n * n);
  const norm = 1 / (radius * 2 + 1);
  for (let pass = 0; pass < passes; pass++) {
    for (let y = 0; y < n; y++) {
      const row = y * n;
      let acc = 0;
      for (let x = -radius; x <= radius; x++) acc += a[row + Math.min(n - 1, Math.max(0, x))];
      for (let x = 0; x < n; x++) {
        b[row + x] = acc * norm;
        acc += a[row + Math.min(n - 1, x + radius + 1)] - a[row + Math.max(0, x - radius)];
      }
    }
    for (let x = 0; x < n; x++) {
      let acc = 0;
      for (let y = -radius; y <= radius; y++) acc += b[Math.min(n - 1, Math.max(0, y)) * n + x];
      for (let y = 0; y < n; y++) {
        a[y * n + x] = acc * norm;
        acc += b[Math.min(n - 1, y + radius + 1) * n + x] - b[Math.max(0, y - radius) * n + x];
      }
    }
  }
  return a;
}

// Galactic haze, baked once from the same backdrop cells that draw the
// overview arms: a broad warm bulge, cool arm nebulosity and dark dust lanes.
// Static, one textured quad, no per-frame cost.
function makeNebulaTexture(cells, seed, extentCells, n = 512) {
  const fine = new Float32Array(n * n);
  const scale = n / (extentCells * 2);
  for (let i = 0; i < cells.length; i += 3) {
    const x = Math.floor((cells[i] + extentCells) * scale);
    const y = Math.floor((cells[i + 2] + extentCells) * scale);
    if (x < 0 || y < 0 || x >= n || y >= n) continue;
    fine[y * n + x] += 1;
  }
  const broad = blurGrid(Float32Array.from(fine), n, 14, 3);
  const arms = blurGrid(fine, n, 4, 3);
  let maxBroad = 1e-6;
  let maxArms = 1e-6;
  for (let i = 0; i < n * n; i++) {
    if (broad[i] > maxBroad) maxBroad = broad[i];
    if (arms[i] > maxArms) maxArms = arms[i];
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = n;
  const context = canvas.getContext('2d');
  const image = context.createImageData(n, n);
  const data = image.data;
  const noiseSeed = 1 + ((makeRng(`${seed}:starmap-nebula`)() * 997) | 0);
  const hash = (x, y) => {
    const s = Math.sin(x * 127.1 + y * 311.7 + noiseSeed * 74.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const valueNoise = (x, y) => {
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
    return (a + (b - a) * u) + ((c + (d - c) * u) - (a + (b - a) * u)) * v;
  };
  const fbm = (x, y) => {
    let sum = 0, amp = 0.55, freq = 1;
    for (let o = 0; o < 4; o++) { sum += valueNoise(x * freq, y * freq) * amp; freq *= 2.07; amp *= 0.5; }
    return sum;
  };
  const warm = [1.0, 0.78, 0.52];
  const cool = [0.42, 0.62, 0.92];
  const violet = [0.62, 0.48, 0.86];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      const gx = (x / n) * 2 - 1;
      const gy = (y / n) * 2 - 1;
      const radius = Math.hypot(gx, gy);
      const b = Math.sqrt(broad[i] / maxBroad);
      const a = Math.pow(arms[i] / maxArms, 0.7);
      const bulge = Math.exp(-(radius * radius) / 0.018);
      const coreMix = 1 - THREE.MathUtils.smoothstep(radius, 0.04, 0.42);
      const n1 = fbm(gx * 7 + 3.1, gy * 7 - 1.7);
      const lane = THREE.MathUtils.smoothstep(Math.abs(n1 - 0.5), 0.0, 0.2);
      const dust = 0.55 + 0.45 * lane;
      const tintMix = THREE.MathUtils.smoothstep(fbm(gx * 3 - 4.2, gy * 3 + 2.6), 0.42, 0.7);
      const edge = 1 - THREE.MathUtils.smoothstep(radius, 0.78, 0.98);
      const glow = Math.min(1.1, (b * 0.55 + a * 0.75) * dust * edge + bulge * 0.62);
      for (let k = 0; k < 3; k++) {
        const armTint = cool[k] + (violet[k] - cool[k]) * tintMix;
        const tint = armTint + (warm[k] - armTint) * Math.min(1, coreMix * 0.9 + bulge);
        data[i * 4 + k] = Math.min(255, tint * glow * 138);
      }
      data[i * 4 + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  return texture;
}

// Faint polar reference grid in the galactic plane: rings every sixth of
// the disk radius and thirty-degree spokes, fading towards the rim.
function makeGalacticGrid(radius) {
  const positions = [];
  const colors = [];
  const push = (x0, z0, x1, z1, a0, a1) => {
    positions.push(x0, 0, z0, x1, 0, z1);
    colors.push(a0, a0, a0, a1, a1, a1);
  };
  const rings = 6;
  for (let r = 1; r <= rings; r++) {
    const rr = radius * r / rings;
    const alpha = r === rings ? 0.16 : 0.085;
    const segments = 96 + r * 24;
    for (let s = 0; s < segments; s++) {
      const a0 = s / segments * Math.PI * 2;
      const a1 = (s + 1) / segments * Math.PI * 2;
      push(Math.cos(a0) * rr, Math.sin(a0) * rr, Math.cos(a1) * rr, Math.sin(a1) * rr, alpha, alpha);
    }
    // degree ticks on the rim ring
    if (r === rings) {
      for (let t = 0; t < 72; t++) {
        const a = t / 72 * Math.PI * 2;
        const len = t % 6 === 0 ? 2.4 : 1.1;
        push(Math.cos(a) * rr, Math.sin(a) * rr, Math.cos(a) * (rr + len), Math.sin(a) * (rr + len), 0.2, 0.2);
      }
    }
  }
  for (let s = 0; s < 12; s++) {
    const a = s / 12 * Math.PI * 2;
    const inner = radius / rings * 0.5;
    const steps = 12;
    for (let k = 0; k < steps; k++) {
      const r0 = inner + (radius - inner) * k / steps;
      const r1 = inner + (radius - inner) * (k + 1) / steps;
      const f0 = 0.075 * (1 - k / steps * 0.6);
      const f1 = 0.075 * (1 - (k + 1) / steps * 0.6);
      push(Math.cos(a) * r0, Math.sin(a) * r0, Math.cos(a) * r1, Math.sin(a) * r1, f0, f1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
    color: 0xd8dee0, vertexColors: true, transparent: true, opacity: 1,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false,
  }));
  lines.name = 'galactic-grid';
  lines.renderOrder = -2;
  return lines;
}

// Local survey range rings around the ship's current system, with short
// cardinal ticks so the zoomed-in chart still reads as an instrument.
function makeRangeRings(radii) {
  const positions = [];
  for (const radius of radii) {
    const segments = 160;
    for (let s = 0; s < segments; s++) {
      if (s % 8 === 7) continue; // dashed
      const a0 = s / segments * Math.PI * 2;
      const a1 = (s + 1) / segments * Math.PI * 2;
      positions.push(Math.cos(a0) * radius, 0, Math.sin(a0) * radius, Math.cos(a1) * radius, 0, Math.sin(a1) * radius);
    }
    for (let t = 0; t < 4; t++) {
      const a = t * Math.PI / 2;
      positions.push(Math.cos(a) * (radius - 0.35), 0, Math.sin(a) * (radius - 0.35),
        Math.cos(a) * (radius + 0.35), 0, Math.sin(a) * (radius + 0.35));
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
    color: 0xe8e4d6, transparent: true, opacity: 0.1,
    blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false,
  }));
  lines.name = 'range-rings';
  lines.renderOrder = -1;
  return lines;
}

function makeSoftDisc(size = 256, rgb = '215,200,170') {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, `rgba(${rgb},.5)`);
  g.addColorStop(0.35, `rgba(${rgb},.16)`);
  g.addColorStop(1, `rgba(${rgb},0)`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Screen-space miniature relativistic black-hole glyph for the galaxy chart:
// dark event-horizon core, asymmetric Doppler photon ring, and subtle warm halo,
// keeping the exact cartographic scale discipline of ordinary star sprites.
function makeBlackHoleMarkerTexture(size = 128) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const c = size * 0.5;
  ctx.clearRect(0, 0, size, size);

  const halo = ctx.createRadialGradient(c, c, size * 0.14, c, c, size * 0.48);
  halo.addColorStop(0, 'rgba(255, 208, 152, 0.34)');
  halo.addColorStop(0.38, 'rgba(232, 146, 78, 0.14)');
  halo.addColorStop(1, 'rgba(20, 12, 8, 0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, size, size);

  ctx.save();
  ctx.translate(c, c);
  ctx.rotate(-0.22);

  // Subtle equatorial accretion sweep
  const discGrad = ctx.createLinearGradient(-size * 0.38, 0, size * 0.38, 0);
  discGrad.addColorStop(0, 'rgba(255, 244, 222, 0)');
  discGrad.addColorStop(0.24, 'rgba(255, 245, 224, 0.85)');
  discGrad.addColorStop(0.5, 'rgba(255, 206, 142, 0.55)');
  discGrad.addColorStop(0.78, 'rgba(226, 124, 58, 0.48)');
  discGrad.addColorStop(1, 'rgba(180, 74, 28, 0)');
  ctx.strokeStyle = discGrad;
  ctx.lineWidth = size * 0.036;
  ctx.beginPath();
  ctx.ellipse(0, 0, size * 0.34, size * 0.085, 0, 0, Math.PI * 2);
  ctx.stroke();

  // Pure dark event-horizon shadow core
  ctx.fillStyle = '#030507';
  ctx.beginPath();
  ctx.arc(0, 0, size * 0.155, 0, Math.PI * 2);
  ctx.fill();

  // Crisp asymmetric photon ring
  const ringGrad = ctx.createLinearGradient(-size * 0.2, -size * 0.08, size * 0.2, size * 0.08);
  ringGrad.addColorStop(0, '#fff7e6');
  ringGrad.addColorStop(0.45, '#f6cb8e');
  ringGrad.addColorStop(1, '#cf7638');
  ctx.strokeStyle = ringGrad;
  ctx.lineWidth = size * 0.028;
  ctx.beginPath();
  ctx.arc(0, 0, size * 0.168, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  return texture;
}

export class StarMap {
  constructor({ getUniverse, getNav, getSeed, getState, getTime, onRequestClose, onWarpTarget, onPortTarget, getCourse = () => null, onClearCourse,
    charts = null, worlds = null, places = null, getHere = null, onGoal = null }) {
    this.getUniverse = getUniverse;
    this.getNav = getNav;
    this.getSeed = getSeed;
    this.getState = getState;
    this.getTime = getTime || (() => 0);
    this.onRequestClose = onRequestClose;
    this.onWarpTarget = onWarpTarget;
    this.onPortTarget = onPortTarget;
    this.getCourse = getCourse;
    this.onClearCourse = onClearCourse;
    this.charts = charts; this.worlds = worlds; this.places = places; this.getHere = getHere; this.onGoal = onGoal;
    this.isOpen = false;
    this.mode = 'galaxy';
    this.filter = 'all';
    this.selectedStar = null;
    this.selectedPlanet = null;
    this.previewCache = new Map();
    this.discoverySeed = null;
    this.visitedSystems = new Set();
    this.pointerStart = null;
    this.clock = new THREE.Clock();
    this.overviewActive = false;
    this.overviewAmount = 0;
    this.labelIdentityCache = new Map();

    this.buildDOM();
    // Defer WebGL2 context creation until the star map / system view is actually
    // opened so boot only allocates a single WebGL2 context for the main scene.
    this.renderer = null;
    this.rendererReady = false;
    this.rendererInitError = null;
    this.rendererInit = Promise.resolve();
    this.sysview = null;
    this._canvasEventsBound = false;
    this._contextLost = false;
    this._onContextLost = (event) => {
      event.preventDefault();
      this._contextLost = true;
    };
    this._onContextRestored = () => {
      this._contextLost = false;
    };
    this.bindUI();
  }

  // ---- DOM ------------------------------------------------------------------
  buildDOM() {
    const root = document.createElement('section');
    root.id = 'starmap-overlay';
    root.className = 'hidden mode-galaxy';
    root.innerHTML = `
      <main class="sm-viewport">
        <div id="sm-stage"></div>
        <div id="sm-canvas"></div>
        <div id="sm-sysview"></div>
        <div id="sm-label-layer"></div>
      </main>
      <div id="sm-ui">
        <div id="sm-leftHud" class="hudAnchor">
          <nav id="sm-modeBar" aria-label="星图层级" data-i18n-aria="map.levels">
            <button id="sm-back" class="modeBack" type="button" aria-label="返回飞行" data-i18n-aria="map.backFlight"><kbd>Esc</kbd><span id="sm-railLabel" data-i18n="map.cockpit">驾驶舱</span></button>
            <div class="modeTabs">
              <button type="button" class="modeTab" data-sm-tab="galaxy" aria-label="银河图" data-i18n-aria="map.galaxyTab" data-i18n="map.galaxyTab">银河图</button>
              <span class="modeSep" aria-hidden="true"></span>
              <button type="button" class="modeTab" data-sm-tab="system" aria-label="星系预览" data-i18n-aria="map.systemPreview"><span data-i18n="map.systemTab">星系</span><b id="sm-tabSystem"></b></button>
            </div>
          </nav>
          <section id="sm-sysPanel" class="panel">
            <div class="head"><span data-i18n="map.systemHead">系统</span><span id="sm-targetCode">—</span></div>
            <div class="identity">
              <div><div class="eyebrow" id="sm-catalog">—</div><div class="sysName" id="sm-targetName" data-i18n="map.selectSystem">选择恒星系</div></div>
              <div class="level"><strong data-i18n="map.spectral">谱型</strong><span id="sm-class">·</span></div>
            </div>
            <div id="sm-systemGlyph"></div>
            <div id="sm-survey"><div class="label" data-i18n="map.beenTo">到访过的天体</div><div class="bar" id="sm-surveyBar"></div><div class="barValue" id="sm-surveyValue">—</div></div>
            <div id="sm-galaxyMeta">
              <div class="metaRows">
                <div class="metaRow"><span data-i18n="map.distance">航行距离</span><b id="sm-distance">—</b></div>
                <div class="metaRow"><span data-i18n="map.bodies">天体数量</span><b id="sm-planets">—</b></div>
                <div class="metaRow"><span data-i18n="map.surfaceTemp">表面温度</span><b id="sm-temperature">—</b></div>
              </div>
            </div>
          </section>
          <section id="sm-galaxyTools" class="panel">
            <div class="toolHead"><span data-i18n="map.search">星图检索</span><span class="toolCount" data-i18n="map.catalogued">已编目 <b id="sm-count">—</b></span></div>
            <label class="searchField">
              <svg class="searchIcon" viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.6"/><path d="M12.8 12.8L17.4 17.4"/></svg>
              <input id="sm-search" type="search" maxlength="32" autocomplete="off" spellcheck="false" placeholder="搜索星系名称或编号" data-i18n-placeholder="map.searchHint" aria-label="搜索星系" data-i18n-aria="map.searchLabel" />
            </label>
            <div class="toolFilters" role="tablist" aria-label="星系筛选" data-i18n-aria="map.filters">
              <button class="active" type="button" role="tab" aria-selected="true" data-sm-filter="all" data-i18n="map.filter.all">全部</button>
              <button type="button" role="tab" aria-selected="false" data-sm-filter="habitable" data-i18n="map.filter.habitable">宜居</button>
              <button type="button" role="tab" aria-selected="false" data-sm-filter="anomaly" data-i18n="map.filter.anomaly">异常</button>
              <button type="button" role="tab" aria-selected="false" data-sm-filter="frontier" data-i18n="map.filter.frontier">边界</button>
              <button type="button" role="tab" aria-selected="false" data-sm-filter="blackHole" data-i18n="map.filter.blackHole">黑洞</button>
            </div>
            <div class="toolMeta">
              <div class="toolReadout"><span data-i18n="map.currentSystem">当前星系</span><b id="sm-sector">—</b></div>
              <div class="toolReadout"><span data-i18n="map.results">筛选结果</span><b id="sm-match">—</b></div>
            </div>
          </section>
          <section id="sm-planetLeft" class="panel planetInfo" aria-hidden="true">
            <div class="detailTitle"><div class="name" id="sm-detailName">—</div><div class="system"><span id="sm-detailSystem">—</span><b id="sm-detailBeen"></b></div></div>
            <div class="detailRows">
              <div class="detailRow"><span data-i18n="map.row.type">类型</span><span id="sm-detailType">—</span></div>
              <div class="detailRow"><span data-i18n="map.row.gravity">重力</span><span id="sm-detailGravity">—</span></div>
              <div class="detailRow"><span data-i18n="map.row.temperature">温度</span><span id="sm-detailTemperature">—</span></div>
              <div class="detailRow"><span data-i18n="map.row.atmosphere">大气层</span><span id="sm-detailAtmosphere">—</span></div>
              <div class="detailRow"><span data-i18n="map.row.magnetosphere">磁层</span><span id="sm-detailMagnetosphere">—</span></div>
              <div class="detailRow"><span data-i18n="map.row.water">水</span><span id="sm-detailWater">—</span></div>
            </div>
            <div class="arrivalPicker" hidden>
              <label data-i18n="map.arrivalPoint">抵达位置<select id="sm-arrival" aria-label="抵达位置" data-i18n-aria="map.arrivalPoint"></select></label>
              <div class="arrivalCoords" hidden>
                <label data-i18n="map.latitude">北纬<input type="number" step="any" min="-90" max="90" value="0" required aria-label="纬度，南纬为负" data-i18n-aria="map.latitudeAria"></label>
                <label data-i18n="map.longitude">东经<input type="number" step="any" min="-180" max="180" value="0" required aria-label="经度，西经为负" data-i18n-aria="map.longitudeAria"></label>
                <small data-i18n="map.coordNote">南纬、西经输入负数</small>
              </div>
            </div>
            <div class="routeActionWrap">
              <button id="sm-routeAction" type="button" aria-label="导航至当前星球" data-i18n-aria="map.navigateHere">
                <span class="routeIcon" aria-hidden="true">
                  <svg viewBox="0 0 32 24" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <circle cx="5" cy="18" r="2.5" stroke="currentColor" stroke-width="1.6"/>
                    <circle cx="27" cy="5" r="2.5" stroke="currentColor" stroke-width="1.6"/>
                    <path d="M7.5 17.1L13.2 11.4H20.1L24.5 7.2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
                    <path d="M20.7 6.9H24.8V11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
                  </svg>
                </span>
                <span class="routeActionLabel" data-i18n="map.navigate">导航</span>
                <kbd class="routeKey">X</kbd>
              </button>
            </div>
          </section>
        </div>
        <div id="sm-rightHud" class="hudAnchor">
          <section id="sm-faction" class="panel">
            <div class="small" data-i18n="map.jurisdiction">管辖 / 航行状态</div>
            <div class="panelRule"></div>
            <div class="big" id="sm-factionName">—</div>
            <div class="factionSub"><i aria-hidden="true"></i><span id="sm-factionSub" data-i18n="map.status.standard">标准星系入口</span></div>
          </section>
          <section id="sm-ports" class="panel" aria-label="本星系空间站" data-i18n-aria="map.stations" hidden>
            <div class="portHead"><span data-i18n="map.stations">本星系空间站</span><span id="sm-portAction"></span></div>
            <div id="sm-portList"></div>
          </section>
          <section id="sm-planetRight" class="panel planetInfo" aria-hidden="true">
            <div class="sightHead"><span data-i18n="map.sights">这里能看到什么</span><small id="sm-sightCount"></small></div>
            <div id="sm-sights"></div>
            <p id="sm-sightNote"></p>
          </section>
        </div>
        <div id="sm-bottomHud" class="hudAnchor">
          <div id="sm-controls"></div>
        </div>
        <div id="sm-crosshair"></div>
        <div id="sm-navArrow"></div>
        <div id="sm-nameTag"></div>
        <div id="sm-hoverMark" hidden><span id="sm-hoverName"></span></div>
      </div>
      <div id="sm-loading"><div class="loadBox"><div class="loadTitle" data-i18n="map.loadTitle">系统星图</div><div class="loadBar"><i></i></div></div></div>`;
    document.body.appendChild(root);
    this.root = root;
    say(root, () => t('map.title'), 'ariaLabel');
    applyDom(root);
    onLanguageChange(() => this.relabel());
    // Browser QA hook. Kept on the owned overlay rather than window so a
    // disposed/rebuilt universe cannot leave a stale global controller.
    Object.defineProperty(root, '__starMapController', { value: this, configurable: true });
    registerPadSurface('starmap', this);
    onInputDevice(() => { if (this.isOpen) this.updateHints(); });
    const $ = (selector) => root.querySelector(selector);
    this.els = {
      canvas: $('#sm-canvas'), sysviewHost: $('#sm-sysview'), labelLayer: $('#sm-label-layer'),
      back: $('#sm-back'), railLabel: $('#sm-railLabel'),
      targetCode: $('#sm-targetCode'), catalog: $('#sm-catalog'), targetName: $('#sm-targetName'),
      classBox: $('#sm-class'), glyph: $('#sm-systemGlyph'),
      surveyBar: $('#sm-surveyBar'), surveyValue: $('#sm-surveyValue'),
      galaxyMeta: $('#sm-galaxyMeta'), distance: $('#sm-distance'), planets: $('#sm-planets'),
      temperature: $('#sm-temperature'),
      galaxyTools: $('#sm-galaxyTools'), search: $('#sm-search'), sector: $('#sm-sector'), count: $('#sm-count'),
      match: $('#sm-match'), tabSystem: $('#sm-tabSystem'), modeBar: $('#sm-modeBar'),
      planetLeft: $('#sm-planetLeft'), planetRight: $('#sm-planetRight'),
      detailName: $('#sm-detailName'), detailSystem: $('#sm-detailSystem'),
      detailSurveyValue: $('#sm-detailSurveyValue'), detailSurveyBar: $('#sm-detailSurveyBar'),
      detailType: $('#sm-detailType'), detailGravity: $('#sm-detailGravity'),
      detailTemperature: $('#sm-detailTemperature'), detailAtmosphere: $('#sm-detailAtmosphere'),
      detailMagnetosphere: $('#sm-detailMagnetosphere'), detailWater: $('#sm-detailWater'),
      routeAction: $('#sm-routeAction'),
      arrival: $('#sm-arrival'),
      sights: $('#sm-sights'), sightCount: $('#sm-sightCount'), sightNote: $('#sm-sightNote'), detailBeen: $('#sm-detailBeen'),
      factionName: $('#sm-factionName'), factionSub: $('#sm-factionSub'), faction: $('#sm-faction'),
      ports: $('#sm-ports'), portList: $('#sm-portList'), portAction: $('#sm-portAction'),
      controls: $('#sm-controls'),
      leftHud: $('#sm-leftHud'), rightHud: $('#sm-rightHud'), bottomHud: $('#sm-bottomHud'),
      navArrow: $('#sm-navArrow'), nameTag: $('#sm-nameTag'),
      hoverMark: $('#sm-hoverMark'), hoverName: $('#sm-hoverName'),
      loading: $('#sm-loading'),
    };
  }

  // ---- galaxy renderer --------------------------------------------------------
  ensureRenderer() {
    if (this.renderer) return this.rendererReady;
    try {
      this.buildRenderer();
      this.bindCanvasEvents();
      return this.rendererReady;
    } catch (error) {
      this.rendererReady = false;
      this.rendererInitError = error;
      console.error('Star map renderer failed to initialize.', error);
      return false;
    }
  }

  ensureSysview() {
    if (this.sysview) return this.sysview;
    try {
      this.sysview = new SystemView({
        host: this.els.sysviewHost,
        labelHost: this.els.labelLayer,
        navArrow: this.els.navArrow,
        nameTag: this.els.nameTag,
        onSelect: (body) => this.onBodySelect(body),
        onPlace: (body, dir) => this.choosePlace({ id: 'spot', sort: 'spot', kind: null, dir }), onMark: (id) => this.chooseMark(id),
        charts: this.charts, worlds: this.worlds,
        describeBody: (body) => (TYPE_COLORS[body.type] ? typeLabel(body.type) : ''),
        getPanels: overview => [...this.root.querySelectorAll('.panel:not([hidden]), #sm-modeBar')]
          .filter(panel => panel.getClientRects().length && (!panel.classList.contains('planetInfo') || (!overview && panel.classList.contains('active'))))
          .map(panel => panel.getBoundingClientRect()),
        pixelRatioCap: 1.25,
      });
      return this.sysview;
    } catch (error) {
      console.error('System preview renderer failed to initialize.', error);
      return null;
    }
  }

  buildRenderer() {
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x0c1112, 0.0026);
    this.camera = new THREE.PerspectiveCamera(42, 1, 0.1, 500);
    this.camera.position.set(0, 118, 0.01);
    this.camera.up.set(0, 0, -1);
    this.renderer = new THREE.WebGLRenderer({
      antialias: true, alpha: true, powerPreference: 'high-performance',
    });
    this.renderer.domElement.addEventListener('webglcontextlost', this._onContextLost, false);
    this.renderer.domElement.addEventListener('webglcontextrestored', this._onContextRestored, false);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.els.canvas.appendChild(this.renderer.domElement);
    this.rendererReady = true;
    this.rendererInitError = null;
    this.rendererInit = Promise.resolve();
    this.starTexture = makePointTexture();
    this.selectionTexture = makeSelectionTexture();
    this.softTexture = makeSoftDisc();
    this.blackHoleMarkerTexture = makeBlackHoleMarkerTexture();
    this.glowTexture = makeGlowTexture();

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.075;
    this.controls.enableRotate = false;
    this.controls.enablePan = true;
    this.controls.screenSpacePanning = true;
    this.controls.panSpeed = 1.05;
    this.controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
    this.controls.mouseButtons.RIGHT = THREE.MOUSE.PAN;
    this.controls.zoomSpeed = 1.35;
    this.controls.minDistance = GALAXY_MIN_DISTANCE;
    this.controls.maxDistance = 170;
    // Keep the chart projection anchored while zooming. Cursor-anchored dolly
    // mutates OrbitControls.target, making a selected system appear to slide
    // across the galaxy even when its world coordinate is unchanged.
    this.controls.zoomToCursor = false;
    this.controls.target.set(0, 0, 0);

    this.world = new THREE.Group();
    this.scene.add(this.world);
    this.scene.add(new THREE.AmbientLight(0x82b8ce, 0.75));
    const key = new THREE.DirectionalLight(0xbfeeff, 2.2);
    key.position.set(20, 36, 18);
    this.scene.add(key);

    this._resize = () => this.resize();
    window.addEventListener('resize', this._resize);
  }

  bindUI() {
    this.els.back.addEventListener('pointerenter', () => playMapSound('ui_hover'));
    this.els.back.addEventListener('click', () => this.goBack());
    for (const tab of this.root.querySelectorAll('[data-sm-tab]')) {
      tab.addEventListener('pointerenter', () => {
        if (tab.dataset.smTab !== this.mode && !tab.disabled) playMapSound('ui_hover');
      });
      tab.addEventListener('click', () => {
        const target = tab.dataset.smTab;
        if (target === this.mode || this._viewTransition) return;
        if (target === 'galaxy') this.setMode('galaxy');
        else if (this.selectedStar) this.enterSystem();
      });
    }
    for (const button of this.root.querySelectorAll('[data-sm-filter]')) {
      button.addEventListener('pointerenter', () => playMapSound('ui_hover'));
      button.addEventListener('click', () => {
        playMapSound('ui_click');
        this.filter = button.dataset.smFilter;
        this.root.querySelectorAll('[data-sm-filter]').forEach((item) => {
          item.classList.toggle('active', item === button);
          item.setAttribute('aria-selected', item === button ? 'true' : 'false');
        });
        if (this.mode === 'galaxy') this.buildGalaxy(true);
      });
    }
    this.els.search.addEventListener('input', () => {
      if (this.mode === 'galaxy') this.buildGalaxy(true);
    });
    // The game's window-level key handler swallows every key while the map
    // is open (preventDefault), so typing must not bubble out of the field.
    this.els.search.addEventListener('keydown', (event) => {
      if (event.code === 'Tab') return;
      event.stopPropagation();
      if (event.code === 'Escape') {
        event.preventDefault();
        if (this.els.search.value) {
          this.els.search.value = '';
          if (this.mode === 'galaxy') this.buildGalaxy(true);
        } else this.els.search.blur();
      } else if (event.code === 'Enter') {
        this.els.search.blur();
      }
    });
    // A detail panel may appear under the pointer after a pick. Keep the
    // next wheel gesture on the target unless the readings need scrolling.
    for (const panel of [this.els.planetLeft, this.els.planetRight]) {
      panel.addEventListener('wheel', event => {
        const rows = event.target.closest('.detailRows');
        if (rows && rows.scrollHeight > rows.clientHeight) return;
        if (this.mode === 'system') this.sysview?.handleWheel(event);
      }, { passive: false });
    }
    const picker = this.els.arrival.closest('.arrivalPicker');
    picker.addEventListener('keydown', event => {
      if (event.code === 'Escape') { event.target.blur(); event.stopPropagation(); return; }
      if (event.code === 'KeyX') return;
      event.stopPropagation();
      if (event.code === 'Enter' && event.target.tagName === 'INPUT') this.warpToSelection();
    });
    picker.querySelector('.arrivalCoords').addEventListener('input', () => this.typedPlace());
    this.els.arrival.addEventListener('change', () => {
      const manual = this.arrivals[this.els.arrival.selectedIndex]?.kind === 'coordinates';
      picker.querySelector('.arrivalCoords').hidden = !manual;
      if (!manual && this.place) { this.place = null; this.updateSights(); }
      this.els.planetLeft.classList.toggle('editingCoords', manual);
    });
    this.els.routeAction.addEventListener('pointerenter', () => {
      if (!this.els.routeAction.disabled) playMapSound('ui_hover');
    });
    this.els.routeAction.addEventListener('click', (event) => {
      event.stopPropagation();
      playMapSound('ui_click');
      this.warpToSelection();
    });
  }

  // Coordinates typed by hand are a place like any other.
  typedPlace() {
    const [lat, lon] = this.els.planetLeft.querySelectorAll('.arrivalCoords input'), dir = coordinateAxis(lat.valueAsNumber, lon.valueAsNumber); if (!dir) return;
    this.place = { id: 'spot', sort: 'spot', kind: null, dir }; this.sysview?.lookTo(dir); this.updateSights(); this.updateRouteAction();
  }

  bindCanvasEvents() {
    if (this._canvasEventsBound || !this.renderer) return;
    this._canvasEventsBound = true;
    const canvas = this.renderer.domElement;
    canvas.addEventListener('pointerdown', (event) => {
      if (document.activeElement === this.els.search) this.els.search.blur();
      this.pointerStart = { x: event.clientX, y: event.clientY };
    });
    canvas.addEventListener('pointerup', (event) => {
      if (!this.pointerStart) return;
      const moved = Math.hypot(event.clientX - this.pointerStart.x, event.clientY - this.pointerStart.y);
      this.pointerStart = null;
      if (moved < 7) this.pick(event);
    });
    canvas.addEventListener('pointermove', (event) => {
      if (this.mode !== 'galaxy' || this._viewTransition || this.pointerStart) {
        this.els.hoverMark.hidden = true;
        return;
      }
      const hit = this.pickStarAt(event);
      if (!hit) {
        this.els.hoverMark.hidden = true;
        this._lastHoverStar = null;
        return;
      }
      if (hit.star !== this._lastHoverStar) {
        this._lastHoverStar = hit.star;
        playMapSound('ui_hover');
      }
      // 预热 preview 缓存，减少点击时的生成延迟
      this.systemPreview(hit.star);
      this.els.hoverMark.hidden = false;
      this.els.hoverName.textContent = localName(this.systemLabelIdentity(hit.star).properName);
      this.els.hoverMark.style.transform = `translate3d(${hit.sx.toFixed(1)}px,${hit.sy.toFixed(1)}px,0)`;
    });
    canvas.addEventListener('pointerleave', () => {
      this.els.hoverMark.hidden = true;
      this._lastHoverStar = null;
    });
  }

  handleKey(event) {
    if (event.code === 'Escape') { this.goBack(); return; }
    if (!this.els.ports.hidden && this.canPlan()) {
      const buttons = [...this.els.portList.children];
      const index = buttons.indexOf(document.activeElement);
      if (event.code === 'ArrowDown' || event.code === 'ArrowUp') {
        const next = event.code === 'ArrowDown' ? index + 1 : (index < 0 ? buttons.length : index) - 1;
        buttons[(next + buttons.length) % buttons.length].focus({ preventScroll: true });
        playMapSound('ui_hover');
        return;
      }
      if (index >= 0 && event.code === 'Enter' && !event.repeat) {
        buttons[index].click();
        return;
      }
    }
    if (this.mode === 'system') {
      if (event.code === 'KeyX') { this.warpToSelection(); return; }
      if (event.code === 'KeyV' && this.sysview && !event.repeat) {
        this.sysview.setLabelsVisible(!this.sysview.labelsVisible);
        this.updateHints();
      }
      if (event.code === 'KeyQ') this.onBodySelect(null);
      if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
        const bodies = this.sysview?.inOrder();
        if (!bodies?.length || (this._viewTransition && !this._viewTransition.systemBuilt)) return;
        const step = event.code === 'ArrowLeft' ? -1 : 1;
        const index = this.selectedPlanet ? bodies.findIndex(r => r.body === this.selectedPlanet) : (step > 0 ? -1 : 0);
        this.onBodySelect(bodies[(index + bodies.length + step) % bodies.length].body);
      }
    } else {
      if (event.code === 'KeyQ') this.resetGalaxyView();
    }
  }

  // Back is one step out, also from the world the map was opened on. The map's own key closes it from anywhere.
  get toGalaxy() { return this.mode === 'system'; }

  goBack() {
    if (this.toGalaxy) this.setMode('galaxy');
    else this.onRequestClose?.();
  }

  _clearTransition({ suspendSysview = false } = {}) {
    this._viewTransition = null;
    this.root.classList.remove('sm-transitioning-in', 'sm-transitioning-out');
    this.els.canvas.style.opacity = '';
    this.els.sysviewHost.style.opacity = '';
    if (this.controls) this.controls.enabled = true;
    if (suspendSysview) this.sysview?.suspend();
  }

  /** at: { bodyId, dir }, the world one is in the air of: the map opens on it, turned to where one is. */
  open(at = null) {
    if (this.isOpen) return;
    if (!this.ensureRenderer()) return;
    this.isOpen = true;
    this._clearTransition({ suspendSysview: true });
    openPanel(this.root, { kind: 'map' });
    document.body.classList.add('starmap-open');
    playMapSound('ui_click');
    this.previewCache.clear();
    this.refreshDiscoveryState();
    this.markSystemVisited(this.getUniverse().system.star.id);
    this.mode = 'galaxy';
    this.root.classList.add('mode-galaxy');
    this.root.classList.remove('mode-system');
    this.selectedStar = this.getUniverse().system.star;
    this.sysview?.suspend();
    this.sysview?.setLabelsVisible(true);
    this.onBodySelect(null);
    this.updateRail();
    this.updateHints();
    this.els.loading.classList.toggle('done', !at);
    this.resize();
    this.buildGalaxy(true);
    this.selectStar(this.selectedStar, false);
    this.clock.start();
    this.animate();
    if (at) { this.enterSystem(at); return; }
    // Start compilation after the galaxy has painted. Keep the 3D preview
    // out of the game's startup path, including the home dossier.
    requestAnimationFrame(() => {
      if (this.isOpen && this.mode === 'galaxy') this.ensureSysview()?.prewarm();
    });
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this._clearTransition();
    // (its worlds and their names are still in the picture while it goes)
    const { mode } = this;
    closePanel(this.root, { kind: 'map', done: () => { if (mode === 'system') this.sysview?.suspend(); } });
    document.body.classList.remove('starmap-open');
    this.els.hoverMark.hidden = true;
    this._lastHoverStar = null;
    this.els.loading.classList.add('done');
    cancelAnimationFrame(this.raf);
  }

  // Full teardown for hot-reload / context-loss recovery. close() is the
  // in-game "hide and pause" path; dispose() actually releases GPU memory
  // so a stale map renderer does not linger across a session rebuild.
  dispose() {
    cancelAnimationFrame(this.raf);
    if (this._resize) window.removeEventListener('resize', this._resize);
    // Tear down the embedded system viewer first — it owns its own WebGL
    // renderer, composer, and precompiled planet materials.
    this.sysview?.dispose();
    this.sysview = null;
    // Free the galaxy-level renderer + its textures + controls. OrbitControls
    // attaches listeners to renderer.domElement, so dispose order matters:
    // controls.dispose() must run before renderer.dispose() releases the
    // canvas those listeners target.
    this.controls?.dispose();
    this.starTexture?.dispose();
    this.selectionTexture?.dispose();
    this.softTexture?.dispose();
    this.blackHoleMarkerTexture?.dispose();
    this.glowTexture?.dispose();
    this.nebulaTexture?.dispose();
    this.nebulaTexture = null;
    this._backdropCache = null;
    if (this.world) disposeObject(this.world);
    if (this.renderer) {
      this.renderer.domElement.removeEventListener('webglcontextlost', this._onContextLost, false);
      this.renderer.domElement.removeEventListener('webglcontextrestored', this._onContextRestored, false);
      this.renderer.dispose();
      this.renderer.forceContextLoss?.();
      this.renderer.domElement.remove();
      this.renderer = null;
      this.rendererReady = false;
    }
    this._canvasEventsBound = false;
    this.previewCache.clear();
    this.visitedSystems.clear();
  }

  setMode(mode) {
    if (mode === 'system') { this.enterSystem(); return; }
    if (this.mode === 'galaxy') return;
    const focusStar = this.selectedStar || this.getUniverse().system.star;
    const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const hadSystemScene = (this.sysview?.world?.children?.length || 0) > 0;
    this._clearTransition({ suspendSysview: false });
    this.mode = 'galaxy';
    this.root.classList.add('mode-galaxy');
    this.root.classList.remove('mode-system');
    this.els.loading.classList.add('done');
    this.selectedStar = focusStar;
    this.onBodySelect(null);
    playMapSound('ui_click');
    this.updateRail();
    this.updateHints();
    this.resize();
    if (!this.globalStarLight) this.buildGalaxy(false);
    this.selectStar(this.selectedStar, false);
    this.updateGalaxyOverview(true);
    this.updateMapLabels();
    this._turnPanels(-1);
    const starPos = this.globalPositionById?.get(focusStar.id)?.clone() || new THREE.Vector3();
    if (!reduced && hadSystemScene) {
      this.controls.enabled = false;
      this.root.classList.add('sm-transitioning-out');
      this.els.canvas.style.opacity = '0';
      this.els.sysviewHost.style.opacity = '1';
      this.sysview?.beginOutro();
      this.controls.target.copy(starPos);
      this.camera.position.set(starPos.x, 3.2, starPos.z + 0.01);
      this.controls.update();
      this._viewTransition = {
        kind: 'to-galaxy',
        startedAt: performance.now(),
        duration: 0.44,
        fromDist: 3.2,
        toDist: GALAXY_DEFAULT_DISTANCE,
        fromTarget: starPos.clone(),
        toTarget: starPos.clone(),
      };
    } else {
      this.sysview?.suspend();
      this.resetGalaxyView(starPos);
    }
  }

  _turnPanels(by) { turnPage(this.root, { of: '#sm-sysPanel > *, #sm-galaxyTools, #sm-faction, #sm-ports', by }); }

  async enterSystem(at = null) {
    if (this.mode === 'system' || !this.selectedStar) return;
    const selectedStar = this.selectedStar;
    const starPos = this.globalPositionById?.get(selectedStar.id)?.clone() || this.controls.target.clone();
    const fromTarget = this.controls.target.clone();
    const fromDist = Math.max(GALAXY_MIN_DISTANCE * 0.6, this.camera.position.distanceTo(fromTarget));
    const reduced = !!at || typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    this._clearTransition({ suspendSysview: false });
    this.mode = 'system';
    this.els.hoverMark.hidden = true;
    this._lastHoverStar = null;
    this.root.classList.remove('mode-galaxy');
    this.root.classList.add('mode-system');
    if (!at) playMapSound('ui_click');
    if (!reduced) {
      this.controls.enabled = false;
      this.root.classList.add('sm-transitioning-in');
      this.els.canvas.style.opacity = '1';
      this.els.sysviewHost.style.opacity = '0';
      this._viewTransition = {
        kind: 'to-system',
        startedAt: performance.now(),
        duration: 0.50,
        fromDist,
        toDist: 2.2,
        fromTarget,
        toTarget: starPos,
        systemBuilt: false,
      };
    }
    this.updateRail();
    this.updateHints();
    this.resize();
    this._turnPanels(1);
    // 让浏览器先渲染一帧潜入过渡，再构建 3D 星系场景，避免点击瞬间卡顿
    await new Promise((resolve) => requestAnimationFrame(() => resolve()));
    if (this.mode !== 'system' || this.selectedStar !== selectedStar) return;
    const sysview = this.ensureSysview();
    if (!sysview) {
      this._clearTransition();
      this.els.loading.classList.add('done');
      return;
    }
    await sysview.suspend();
    if (this.mode !== 'system' || this.selectedStar !== selectedStar) return;
    await sysview.readyPromise;
    if (this.mode !== 'system' || this.selectedStar !== selectedStar) return;
    if (!sysview.rendererReady) {
      this._clearTransition();
      this.els.loading.classList.add('done');
      console.error('System preview renderer did not initialize.', sysview.rendererInitError);
      return;
    }
    const preview = this.systemPreview(selectedStar);
    sysview.prewarm();
    sysview.buildSystem(preview, this.getTime());
    this.updateSystemPanel(preview);
    const world = at && preview.bodies.find((body) => body.bodyId === at.bodyId) || null;
    this.onBodySelect(world);
    this.resize();
    if (world) sysview.settle(at.dir);
    sysview.frame(0);
    if (!reduced) sysview.beginIntro();
    if (this._viewTransition?.kind === 'to-system') {
      this._viewTransition.startedAt = performance.now();
      this._viewTransition.systemBuilt = true;
    }
    this.els.loading.classList.add('done');
  }

  updateRail() {
    say(this.els.railLabel, this.toGalaxy ? t('map.backGalaxy') : t('map.backCockpit'));
    delete this.els.back.dataset.i18nAria;
    this.els.back.setAttribute('aria-label', this.toGalaxy ? t('map.backGalaxy') : t('map.backFlight'));
    for (const tab of this.root.querySelectorAll('[data-sm-tab]')) {
      const active = tab.dataset.smTab === this.mode;
      tab.classList.toggle('active', active);
      tab.setAttribute('aria-current', active ? 'page' : 'false');
    }
    this.updateModeTabTarget();
  }

  updateModeTabTarget() {
    if (!this.els.tabSystem) return;
    const star = this.selectedStar;
    const name = star ? this.systemLabelIdentity(star).properName : '';
    this.els.tabSystem.textContent = name ? ` · ${localName(name)}` : '';
  }

  updateHints() {
    if (inputDevice() === 'pad') return this.updatePadHints();
    const hints = this.mode === 'system'
      ? [[t('map.hint.rotateDrag'), 'LMB'], ...(this.sysview?.selected?.globe ? [[t('map.hint.pickPlace'), 'LMB']] : []), [t('map.hint.zoom'), '↕'], [t('map.hint.nextPlanet'), '← →'],
        [this.selectedStar?.id === this.getUniverse().system.star.id ? t('map.lock') : t('map.lockStar'), 'X'],
        [this.sysview?.labelsVisible === false ? t('map.hint.showNames') : t('map.hint.hideNames'), 'V'], [t('map.hint.overview'), 'Q'], [t(this.toGalaxy ? 'map.hint.toGalaxy' : 'map.hint.back'), 'Esc']]
      : [[t('map.hint.clickStar'), 'LMB'], [t('map.hint.dragMap'), 'LMB'], [t('map.hint.wheelZoom'), '↕'], [t('map.hint.reset'), 'Q'], [t('map.hint.back'), 'Esc']];
    this.els.controls.replaceChildren();
    for (const [label, key] of hints) {
      const action = this.mode === 'system' && ['Q', 'V', 'Esc'].includes(key);
      const el = document.createElement(action ? 'button' : 'span');
      el.className = 'hint';
      el.innerHTML = `${label} <b class="key">${key}</b>`;
      if (action) el.addEventListener('click', () => this.handleKey({ code: key === 'Esc' ? 'Escape' : 'Key' + key }));
      this.els.controls.appendChild(el);
    }
  }

  // Words drawn from data are laid down again in the new language.
  relabel() {
    this.updateRail();
    this.updateHints();
    this.sysview?.relabel();
    if (!this.renderer) return;
    this.buildGalaxy(false);
    if (!this.selectedStar) return;
    const body = this.selectedPlanet;
    this.selectStar(this.selectedStar, false);
    this.selectedPlanet = null;
    this.onBodySelect(body);
  }

  // ---- data -------------------------------------------------------------------
  /** What is kept of it has been added to from another computer. */
  rediscover() { this.discoverySeed = null; this.refreshDiscoveryState(); }
  refreshDiscoveryState() {
    const seed = this.getSeed();
    const universe = this.getUniverse();
    const discoveryKey = `deep-space:${universe.galaxyId}:catalog-v${GALAXY_LAYOUT_VERSION}:${seed}:visited-systems`;
    if (this.discoverySeed === discoveryKey) return;
    this.discoverySeed = discoveryKey;
    try {
      const saved = JSON.parse(saves.getItem(discoveryKey) || '[]');
      this.visitedSystems = new Set(Array.isArray(saved) ? saved : []);
    } catch {
      this.visitedSystems = new Set();
    }
  }

  markSystemVisited(id) {
    this.refreshDiscoveryState();
    if (this.visitedSystems.has(id)) return;
    this.visitedSystems.add(id);
    try {
      saves.setItem(this.discoverySeed, JSON.stringify([...this.visitedSystems]));
    } catch { /* private browsing can deny persistence */ }
  }

  /** How many of a system's worlds have been set foot on. */
  beenTo(preview) {
    return preview.bodies.filter((body) => this.places?.been(Places.key(preview.systemId, body.bodyId))).length;
  }

  // Short fact sheet for one body, used by the hero screen's home-world dossier.
  bodyDossier(star, bodyName) {
    const preview = this.systemPreview(star);
    const body = preview.bodies.find((entry) => entry.name === bodyName)
      || preview.bodies.find((entry) => !entry.isMoon);
    if (!body) return null;
    const profile = bodyProfile(body);
    const atmosphere = body.atmosphere?.composition
      ? `${body.atmosphere.composition.slice(0, 3).join(' / ')}${body.atmosphere.pressureBar == null ? '' : ` · ${body.atmosphere.pressureBar.toFixed(2)} bar`}`
      : t('map.vacuum');
    const moons = preview.bodies.filter((entry) => entry.isMoon && entry.parentSpec === body.index).length;
    return {
      name: localName(body.name),
      system: localName(preview.properName || preview.name),
      catalog: preview.catalogId || '',
      type: profile.type,
      gravity: profile.gravity,
      temperature: profile.temperature,
      atmosphere,
      moons: moons ? t('map.moonCount', { n: moons }) : t('map.life.none'),
    };
  }

  systemPreview(star) {
    if (!this.previewCache.has(star.id)) {
      this.previewCache.set(star.id, previewSystem(this.getSeed(), star, this.getUniverse().system));
    }
    return this.previewCache.get(star.id);
  }

  candidates() {
    const universe = this.getUniverse();
    const nav = this.getNav();
    const current = universe.system.star;
    const nearest = [current, ...universe.nearStarsList]
      .sort((a, b) => a.pos.distanceToSquared(nav.pos) - b.pos.distanceToSquared(nav.pos))
      .slice(0, Math.max(1, STAR_LIMIT - universe.specialDestinations.length));
    const source = [...nearest];
    for (const destination of universe.specialDestinations) {
      if (!source.some((star) => star.id === destination.id)) source.push(destination);
    }
    const query = this.els.search.value.trim().toLocaleLowerCase();
    const maxDistance = source.length ? source[source.length - 1].pos.distanceTo(nav.pos) : 1;
    return source.filter((star) => {
      const preview = this.systemPreview(star);
      const types = preview.bodies.filter((body) => !body.isMoon).map((body) => body.type);
      const dist = star.pos.distanceTo(nav.pos);
      if (query && !preview.name.toLocaleLowerCase().includes(query) && !localName(preview.name).toLocaleLowerCase().includes(query) && !star.id.includes(query)) return false;
      if (this.filter === 'habitable' && !types.some((type) => type === 'lush' || type === 'ocean')) return false;
      if (this.filter === 'anomaly' && !types.some((type) => type === 'exotic' || type === 'lava' || type === 'toxic' || type === 'blackHole')) return false;
      if (this.filter === 'frontier' && dist < maxDistance * 0.58) return false;
      if (this.filter === 'blackHole' && !preview.isBlackHoleSystem) return false;
      return true;
    });
  }

  globalCandidates() {
    const universe = this.getUniverse();
    const source = [...(universe.allStars?.() || universe.nearStarsList)];
    for (const destination of universe.specialDestinations) {
      if (!source.some((star) => star.id === destination.id)) source.push(destination);
    }
    return source;
  }

  systemLabelIdentity(star) {
    const cached = this.labelIdentityCache.get(star.id);
    if (cached) return cached;
    const universe = this.getUniverse();
    let identity;
    if (universe.system.star.id === star.id) {
      identity = {
        properName: universe.system.spec.properName,
        catalogId: universe.system.spec.catalogId,
        isBlackHoleSystem: false,
      };
    } else {
      const destination = universe.specialDestinations.find((item) => item.id === star.id);
      if (destination) {
        identity = {
          properName: destination.systemName || destination.name,
          catalogId: destination.catalogId || star.id,
          isBlackHoleSystem: true,
        };
      } else {
        const names = generateCelestialNames(this.getSeed(), star, 0, 0).system;
        identity = {
          properName: names.zh,
          catalogId: names.catalogId,
          isBlackHoleSystem: false,
        };
      }
    }
    this.labelIdentityCache.set(star.id, identity);
    return identity;
  }

  galaxyLabelCandidates(localStars, globalStars) {
    const selected = new Map(localStars.map((star) => [star.id, star]));
    const buckets = new Map();
    for (const star of globalStars) {
      if (star.kind === 'blackHole' || star.civilizationTag || this.visitedSystems.has(star.id)) {
        selected.set(star.id, star);
        continue;
      }
      const position = this.globalPositionById.get(star.id);
      const key = `${Math.floor((position.x + 84) / 9)},${Math.floor((position.z + 84) / 9)}`;
      const previous = buckets.get(key);
      if (!previous || position.lengthSq() < previous.position.lengthSq()) {
        buckets.set(key, { star, position });
      }
    }
    for (const { star } of buckets.values()) selected.set(star.id, star);
    return [...selected.values()];
  }

  // ---- galaxy level -------------------------------------------------------------
  resetWorld() {
    disposeObject(this.world);
    this.scene.remove(this.world);
    this.world = new THREE.Group();
    this.scene.add(this.world);
    this.labelData = [];
    this.els.labelLayer.replaceChildren();
  }

  resetGalaxyView(focus = null) {
    const target = focus || new THREE.Vector3();
    this.camera.position.set(target.x, target.y + GALAXY_DEFAULT_DISTANCE, target.z + 0.01);
    this.camera.up.set(0, 0, -1);
    this.controls.target.copy(target);
    this.controls.update();
  }

  buildGalaxy(resetView = false) {
    this.resetWorld();
    const current = this.getUniverse().system.star;
    const stars = this.candidates();
    const globalStars = this.globalCandidates();
    const globalScale = 78 / (GALAXY_RADIUS_CELLS * CELL);
    this.localStars = stars;
    this.globalStars = globalStars;
    this.globalMapPositions = globalStars.map((star) => {
      const delta = star.pos.clone().sub(current.pos).multiplyScalar(globalScale);
      // The navigation chart is a top-down projection. Catalogue height is
      // formation data, not a second screen-space offset.
      return new THREE.Vector3(delta.x, 0, delta.z);
    });
    this.globalPositionById = new Map(
      globalStars.map((star, index) => [star.id, this.globalMapPositions[index]]));
    this.localMapPositions = stars.map((star) => this.globalPositionById.get(star.id).clone());
    // Every real system remains visible and pickable at every zoom level. The
    // local catalogue is only a visual emphasis layer; it must never take over
    // interaction ownership from the complete galaxy catalogue.
    this.visibleStars = globalStars;
    this.mapPositions = this.globalMapPositions;

    const makeStarLayer = (layerStars, positions, pixelSize, opacity) => {
      // Instanced UV-bearing quads preserve a single draw call and keep the
      // star sprites crisp at every DPI.
      const geometry = new THREE.PlaneGeometry(1, 1);
      geometry.rotateX(-Math.PI / 2);
      // vertexColors must stay false: PlaneGeometry has no color attribute, so
      // enabling it makes the shader sample a default (0,0,0) and zero out
      // vColor — even instanceColor cannot recover from that, rendering every
      // star sprite black. instanceColor is applied via USE_INSTANCING_COLOR,
      // which is independent of vertexColors.
      const material = new THREE.MeshBasicMaterial({
        map: this.starTexture,
        transparent: true, opacity, blending: THREE.AdditiveBlending,
        depthWrite: false, fog: false, toneMapped: false,
      });
      const discs = new THREE.InstancedMesh(geometry, material, layerStars.length);
      const matrix = new THREE.Matrix4();
      const scale = new THREE.Vector3(1, 1, 1);
      const zeroScale = new THREE.Vector3(0, 0, 0);
      const rotation = new THREE.Quaternion();
      for (let i = 0; i < layerStars.length; i++) {
        matrix.compose(positions[i], rotation, layerStars[i].kind === 'blackHole' ? zeroScale : scale);
        discs.setMatrixAt(i, matrix);
        discs.setColorAt(i, layerStars[i].color.clone().lerp(new THREE.Color(0xffffff), 0.32));
      }
      discs.instanceMatrix.needsUpdate = true;
      if (discs.instanceColor) discs.instanceColor.needsUpdate = true;
      discs.frustumCulled = false;
      discs.userData.stars = layerStars;
      discs.userData.starPositions = positions;
      discs.userData.pixelSize = pixelSize;
      discs.userData.worldSize = 0;
      this.world.add(discs);
      return discs;
    };
    this.globalStarLight = makeStarLayer(globalStars, this.globalMapPositions, 5.6, 0.92);
    this.localStarLight = makeStarLayer(stars, this.localMapPositions, 7.4, 0.28);
    this.starGlow = this.buildStarGlowLayer(globalStars, this.globalMapPositions);
    // Search / filter feedback on the chart itself: systems that do not match
    // recede to embers, matches keep their full glow. Picking is unaffected.
    if (this.filter !== 'all' || this.els.search.value.trim()) {
      const matches = new Set(stars.map((star) => star.id));
      const tint = new THREE.Color();
      for (let i = 0; i < globalStars.length; i++) {
        if (matches.has(globalStars[i].id)) continue;
        this.globalStarLight.getColorAt(i, tint);
        this.globalStarLight.setColorAt(i, tint.multiplyScalar(0.3));
        this.starGlow.getColorAt(i, tint);
        this.starGlow.setColorAt(i, tint.multiplyScalar(0.12));
      }
      this.globalStarLight.instanceColor.needsUpdate = true;
      this.starGlow.instanceColor.needsUpdate = true;
    }

    // The backdrop sampler sorts neighbours per anchor; it depends only on the
    // seed, so filtering and searching must not rebuild it.
    const backdropKey = `${this.getSeed()}:${GALAXY_LAYOUT_VERSION}`;
    if (this._backdropCache?.key !== backdropKey) {
      this.nebulaTexture?.dispose();
      this.nebulaTexture = null;
      this._backdropCache = {
        key: backdropKey,
        cells: buildGalaxyBackdrop(
          this.getSeed(), GALAXY_BACKDROP_COUNT, this.getUniverse().catalog.allSystems()),
      };
    }
    const backdropCells = this._backdropCache.cells;
    const backdropPositions = new Float32Array(backdropCells.length);
    const currentCells = current.pos.clone().multiplyScalar(1 / CELL);
    for (let i = 0; i < backdropCells.length; i += 3) {
      backdropPositions[i] = (backdropCells[i] - currentCells.x) * CELL * globalScale;
      backdropPositions[i + 1] = 0;
      backdropPositions[i + 2] = (backdropCells[i + 2] - currentCells.z) * CELL * globalScale;
    }
    const backdropGeometry = new THREE.BufferGeometry();
    backdropGeometry.setAttribute('position', new THREE.BufferAttribute(backdropPositions, 3));
    const backdropColors = new Float32Array(backdropCells.length);
    const coolArm = new THREE.Color(0x9fc9da);
    const warmCore = new THREE.Color(0xf1cf9d);
    const backdropColor = new THREE.Color();
    for (let i = 0; i < backdropCells.length; i += 3) {
      const radius = Math.hypot(backdropCells[i], backdropCells[i + 2]) / GALAXY_RADIUS_CELLS;
      const coreMix = 1 - THREE.MathUtils.smoothstep(radius, 0.08, 0.46);
      backdropColor.copy(coolArm).lerp(warmCore, coreMix * 0.78);
      backdropColors[i] = backdropColor.r;
      backdropColors[i + 1] = backdropColor.g;
      backdropColors[i + 2] = backdropColor.b;
    }
    backdropGeometry.setAttribute('color', new THREE.BufferAttribute(backdropColors, 3));
    this.galaxyBackdrop = new THREE.Points(backdropGeometry, new THREE.PointsMaterial({
      size: 1.16, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false,
    }));
    this.world.add(this.galaxyBackdrop);

    // Authored destinations remain clearly identifiable at every zoom level
    // using a screen-space miniature relativistic glyph rather than oversized
    // world-space rings that swallow neighboring star systems.
    for (const destination of this.getUniverse().specialDestinations) {
      const localIndex = stars.findIndex((star) => star.id === destination.id);
      const globalIndex = globalStars.findIndex((star) => star.id === destination.id);
      if (localIndex < 0 || globalIndex < 0) continue;
      const marker = new THREE.Group();
      marker.position.copy(this.localMapPositions[localIndex]);
      marker.userData.localPosition = this.localMapPositions[localIndex];
      marker.userData.globalPosition = this.globalMapPositions[globalIndex];
      marker.name = `special-destination:${destination.id}`;
      const emblem = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.blackHoleMarkerTexture,
        transparent: true,
        depthWrite: false,
        fog: false,
        toneMapped: false,
      }));
      emblem.renderOrder = 4;
      marker.add(emblem);
      this.world.add(marker);
      this.centralMarker = marker;
    }

    // Galactic frame: baked haze under the disk, a polar reference grid on
    // the galactic plane, and range rings around the ship's own system.
    const galaxyRadius = GALAXY_RADIUS_CELLS * CELL * globalScale;
    const galacticCenter = new THREE.Vector3(-currentCells.x * CELL * globalScale, 0, -currentCells.z * CELL * globalScale);
    const nebulaExtentCells = GALAXY_RADIUS_CELLS * 1.18;
    if (!this.nebulaTexture) {
      this.nebulaTexture = makeNebulaTexture(backdropCells, this.getSeed(), nebulaExtentCells);
    }
    const nebulaSize = nebulaExtentCells * 2 * CELL * globalScale;
    const nebulaGeometry = new THREE.PlaneGeometry(nebulaSize, nebulaSize);
    nebulaGeometry.rotateX(-Math.PI / 2);
    this.nebula = new THREE.Mesh(nebulaGeometry, new THREE.MeshBasicMaterial({
      map: this.nebulaTexture, transparent: true, opacity: 0.5,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false,
    }));
    this.nebula.position.set(galacticCenter.x, -2.6, galacticCenter.z);
    this.nebula.renderOrder = -4;
    this.world.add(this.nebula);

    this.galacticGrid = makeGalacticGrid(galaxyRadius);
    this.galacticGrid.position.set(galacticCenter.x, -0.05, galacticCenter.z);
    this.world.add(this.galacticGrid);
    this.rangeRings = makeRangeRings([4, 8, 14]);
    this.rangeRings.position.y = -0.04;
    this.world.add(this.rangeRings);

    // Distant field stars well below the disk: they parallax against the
    // chart while panning, which is what gives the flat map its depth.
    if (!this._deepFieldCache) {
      const rand = makeRng(`${this.getSeed()}:starmap-deep-field`);
      const count = 2600;
      const positions = new Float32Array(count * 3);
      const colors = new Float32Array(count * 3);
      const tint = new THREE.Color();
      for (let i = 0; i < count; i++) {
        positions[i * 3] = (rand() - 0.5) * 420;
        positions[i * 3 + 1] = -60 - rand() * 50;
        positions[i * 3 + 2] = (rand() - 0.5) * 420;
        tint.setHSL(rand() < 0.5 ? 0.6 : 0.09, 0.25, 0.32 + rand() * 0.32);
        colors[i * 3] = tint.r; colors[i * 3 + 1] = tint.g; colors[i * 3 + 2] = tint.b;
      }
      this._deepFieldCache = { positions, colors };
    }
    const deepGeometry = new THREE.BufferGeometry();
    deepGeometry.setAttribute('position', new THREE.BufferAttribute(this._deepFieldCache.positions, 3));
    deepGeometry.setAttribute('color', new THREE.BufferAttribute(this._deepFieldCache.colors, 3));
    this.deepField = new THREE.Points(deepGeometry, new THREE.PointsMaterial({
      size: 1.3, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0.7,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false,
    }));
    this.deepField.frustumCulled = false;
    this.deepField.renderOrder = -5;
    this.world.add(this.deepField);

    if (resetView) {
      const focusedResult = stars.length <= 3 && this.localMapPositions.length
        ? this.localMapPositions.reduce((sum, point) => sum.add(point), new THREE.Vector3())
          .multiplyScalar(1 / this.localMapPositions.length)
        : null;
      this.resetGalaxyView(focusedResult);
    }
    this.els.count.textContent = `${globalStars.filter((star) => star.kind !== 'blackHole').length} / 1024`;
    this.els.sector.textContent = localName(this.systemLabelIdentity(current).properName);
    const filtered = this.filter !== 'all' || this.els.search.value.trim();
    this.els.match.textContent = filtered ? t('map.systems', { n: stars.length }) : t('map.nearby', { n: stars.length });
    this.buildGalaxyLabels(this.galaxyLabelCandidates(stars, globalStars), current);
    this.updateSelectionMarker();
    this.updateGalaxyOverview(true);
  }

  updateGalaxyOverview(force = false) {
    if (!this.localStarLight || !this.globalStarLight || !this.galaxyBackdrop) return;
    const distance = this.camera.position.distanceTo(this.controls.target);
    const amount = overviewMix(distance);
    this.overviewAmount = amount;
    this.globalStarLight.material.opacity = THREE.MathUtils.lerp(0.92, 0.98, amount);
    this.localStarLight.material.opacity = 0.28 * (1 - amount);
    this.galaxyBackdrop.material.opacity = 0.46 * amount;
    if (this.starGlow) {
      this.starGlow.userData.pixelSize = THREE.MathUtils.lerp(52, 15, amount);
      this.starGlow.material.opacity = THREE.MathUtils.lerp(0.9, 0.5, amount);
      this.updateStarLayerScale(this.starGlow, distance);
    }
    if (this.nebula) this.nebula.material.opacity = THREE.MathUtils.lerp(0.34, 0.62, amount);
    if (this.galacticGrid) this.galacticGrid.material.opacity = THREE.MathUtils.lerp(0.2, 0.6, amount);
    if (this.rangeRings) this.rangeRings.material.opacity = 0.11 * (1 - amount);
    this.updateStarLayerScale(this.globalStarLight, distance);
    this.updateStarLayerScale(this.localStarLight, distance);
    this.updateSelectionMarkerScale(distance);
    if (this.centralMarker) {
      const worldPerPixel = 2 * distance * Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5))
        / Math.max(1, this.renderer.domElement.clientHeight);
      this.centralMarker.position.copy(this.centralMarker.userData.globalPosition);
      this.centralMarker.scale.setScalar(worldPerPixel * THREE.MathUtils.lerp(24, 19, amount));
    }
    const active = amount >= 0.55;
    const activeChanged = active !== this.overviewActive;
    this.overviewActive = active;
    this.visibleStars = this.globalStars;
    this.mapPositions = this.globalMapPositions;
    if (force || activeChanged) {
      this.els.count.textContent = `${this.globalStars.filter((star) => star.kind !== 'blackHole').length} / 1024`;
    }
  }

  updateStarLayerScale(layer, distance) {
    if (!layer?.userData.starPositions?.length) return;
    const worldPerPixel = 2 * distance * Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5))
      / Math.max(1, this.renderer.domElement.clientHeight);
    const worldSize = worldPerPixel * layer.userData.pixelSize;
    const oldSize = layer.userData.worldSize;
    if (oldSize && Math.abs(worldSize - oldSize) / oldSize < 0.006) return;
    layer.userData.worldSize = worldSize;
    const matrix = new THREE.Matrix4();
    const rotation = new THREE.Quaternion();
    const scale = new THREE.Vector3(worldSize, worldSize, worldSize);
    const zeroScale = new THREE.Vector3(0, 0, 0);
    const layerStars = layer.userData.stars;
    const factors = layer.userData.sizeFactors;
    for (let i = 0; i < layer.userData.starPositions.length; i++) {
      if (factors) scale.setScalar(worldSize * factors[i]);
      matrix.compose(
        layer.userData.starPositions[i],
        rotation,
        layerStars?.[i]?.kind === 'blackHole' ? zeroScale : scale,
      );
      layer.setMatrixAt(i, matrix);
    }
    layer.instanceMatrix.needsUpdate = true;
  }

  // Soft spectral glow under every catalogue star. Size follows the
  // primary's rendered radius (log scale), colour stays saturated so the
  // chart reads red dwarfs from blue giants at a glance.
  buildStarGlowLayer(layerStars, positions) {
    const geometry = new THREE.PlaneGeometry(1, 1);
    geometry.rotateX(-Math.PI / 2);
    const material = new THREE.MeshBasicMaterial({
      map: this.glowTexture, transparent: true, opacity: 0.7,
      blending: THREE.AdditiveBlending, depthWrite: false, fog: false, toneMapped: false,
    });
    const glow = new THREE.InstancedMesh(geometry, material, layerStars.length);
    const radii = layerStars.map((star) => Math.max(1, star.radius || 7e8));
    const sorted = [...radii].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] || 7e8;
    const factors = new Float32Array(layerStars.length);
    const color = new THREE.Color();
    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < layerStars.length; i++) {
      const rel = Math.log2(radii[i] / median);
      factors[i] = THREE.MathUtils.clamp(1 + rel * 0.32, 0.62, 1.75);
      const brightness = THREE.MathUtils.clamp(0.85 + rel * 0.2, 0.6, 1.25);
      color.copy(layerStars[i].color || white).lerp(white, 0.12).multiplyScalar(brightness);
      glow.setColorAt(i, color);
    }
    if (glow.instanceColor) glow.instanceColor.needsUpdate = true;
    glow.frustumCulled = false;
    glow.renderOrder = -1;
    glow.userData.stars = layerStars;
    glow.userData.starPositions = positions;
    glow.userData.pixelSize = 46;
    glow.userData.worldSize = 0;
    glow.userData.sizeFactors = factors;
    this.world.add(glow);
    return glow;
  }

  updateSelectionMarkerScale(distance) {
    const marker = this.world?.getObjectByName('selection-marker');
    if (!marker) return;
    const worldPerPixel = 2 * distance * Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5))
      / Math.max(1, this.renderer.domElement.clientHeight);
    marker.scale.setScalar(worldPerPixel * 34);
  }

  buildGalaxyLabels(stars, current) {
    const detailedIds = new Set(this.localStars.map((star) => star.id));
    const candidates = stars
      .map((star, index) => {
        const identity = this.systemLabelIdentity(star);
        const detailed = detailedIds.has(star.id) || identity.isBlackHoleSystem;
        const preview = detailed ? this.systemPreview(star) : null;
        const special = identity.isBlackHoleSystem;
        const priority = special ? 1000
          : star.id === this.selectedStar?.id ? 900
          : star.id === current.id ? 800
          : star.civilizationTag ? 140
          : this.visitedSystems.has(star.id) ? 80
          : 10;
        const position = this.globalPositionById.get(star.id);
        return { star, index, identity, preview, priority, position, distance: position.lengthSq() };
      })
      .sort((a, b) => b.priority - a.priority || a.distance - b.distance);
    this.labelData = candidates.map(({ star, identity, preview, priority, position }) => {
      const button = document.createElement('div');
      button.className = 'sm-map-label';
      button.innerHTML = '<i></i><strong></strong><small></small>';
      button.children[0].style.setProperty('--label-color', `#${star.color.getHexString()}`);
      button.children[1].textContent = localName(identity.properName);
      button.children[2].textContent = star.id === current.id
        ? t('map.here')
        : identity.isBlackHoleSystem
          ? t('map.labelHole')
          : star.civilizationTag
            ? t('map.labelSite', { site: civilizationLabel(star.civilizationTag) })
          : preview
            ? `${physicalStarClass(preview.stars[0]).code} · ${t('map.planets', { n: preview.bodies.filter((b) => !b.isMoon).length })}`
            : identity.catalogId;
      button.classList.toggle('current', star.id === current.id);
      button.classList.toggle('selected', star.id === this.selectedStar?.id);
      button.classList.toggle('black-hole', identity.isBlackHoleSystem);
      button.classList.toggle('notable', priority >= 80);
      button.setAttribute('role', 'button');
      button.setAttribute('aria-label', identity.isBlackHoleSystem ? `${localName(identity.properName)} · ${t('map.onlyHole')}` : localName(identity.properName));
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        this.selectStar(star, false);
        this.enterSystem();
      });
      this.els.labelLayer.appendChild(button);
      return {
        button, position, star,
        width: identity.isBlackHoleSystem ? 178 : Math.min(176, 26 + localName(identity.properName).length * (isChinese() ? 12.5 : 7.5)),
        height: star.id === current.id ? 36 : 32,
        compactHeight: 18,
        priority,
      };
    });
  }

  updateMapLabels() {
    if (!this.labelData?.length) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const point = new THREE.Vector3();
    const projected = [];
    const cameraDistance = this.camera.position.distanceTo(this.controls.target);
    // Labels stay legible (>= ~11px subtitles at 1080p); zooming out thins
    // them through the budget and collision pass instead of shrinking text.
    const labelScale = 1;
    // A chart, not a directory: at the default range only names show and only
    // about sixteen of them; the class/planet line appears on hover, on the
    // selected and current systems, and everywhere once zoomed in close.
    const labelBudget = Math.round(THREE.MathUtils.clamp(3 + 300 / Math.max(1, cameraDistance), 8, 30));
    const detailed = cameraDistance < 12;
    this.root.classList.toggle('labels-detailed', detailed);
    this.root.style.setProperty('--galaxy-label-scale', labelScale.toFixed(3));
    for (const item of this.labelData) {
      point.copy(item.position).project(this.camera);
      const x = (point.x * 0.5 + 0.5) * rect.width;
      const y = (-point.y * 0.5 + 0.5) * rect.height;
      const visible = point.z > -1 && point.z < 1
        && x > rect.width * 0.06 && y > rect.height * 0.08
        && x + item.width < rect.width * 0.96 && y + item.height < rect.height * 0.9;
      item.button.hidden = !visible;
      if (!visible) continue;
      projected.push({ item, x, y });
    }
    projected.sort((a, b) => (b.item.priority || 0) - (a.item.priority || 0));
    const occupied = [];
    for (const blocker of [this.els.leftHud, this.els.modeBar]) {
      const bounds = blocker?.getBoundingClientRect();
      if (!bounds || bounds.width < 2 || bounds.height < 2) continue;
      occupied.push({
        left: bounds.left - rect.left - 10,
        top: bounds.top - rect.top - 10,
        right: bounds.right - rect.left + 10,
        bottom: bounds.bottom - rect.top + 10,
      });
    }
    const blockerCount = occupied.length;
    let placedLabels = 0;
    for (const entry of projected) {
      const { item, x, y } = entry;
      const full = detailed || item.button.matches('.current, .selected, .black-hole');
      const halfHeight = (full ? item.height : item.compactHeight) * 0.5;
      const box = { left: x - 6, top: y - halfHeight - 3, right: x + item.width, bottom: y + halfHeight + 3 };
      const overlaps = (other) => !(box.right < other.left || box.left > other.right
        || box.bottom < other.top || box.top > other.bottom);
      const blockedByPanel = occupied.slice(0, blockerCount).some(overlaps);
      const labelCollision = occupied.slice(blockerCount).some(overlaps);
      const overBudget = placedLabels >= labelBudget && (item.priority || 0) < 80;
      if (blockedByPanel || overBudget || (labelCollision && (item.priority || 0) < 80)) {
        item.button.hidden = true;
        continue;
      }
      item.button.hidden = false;
      placedLabels++;
      occupied.push(box);
      item.button.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) translateY(-50%) scale(var(--galaxy-label-scale))`;
    }
  }

  updateSelectionMarker() {
    const old = this.world.getObjectByName('selection-marker');
    if (old) {
      this.world.remove(old);
      if (old.geometry && !old.isSprite) old.geometry.dispose();
      old.material.dispose();
    }
    if (this.mode !== 'galaxy' || !this.selectedStar || !this.visibleStars) return;
    const index = this.visibleStars.findIndex((star) => star.id === this.selectedStar.id);
    if (index < 0) return;
    const marker = new THREE.Sprite(new THREE.SpriteMaterial({
      color: 0xffffff, map: this.selectionTexture,
      transparent: true, opacity: 0.84, blending: THREE.AdditiveBlending,
      depthWrite: false, fog: false, toneMapped: false,
    }));
    marker.name = 'selection-marker';
    marker.position.copy(this.mapPositions[index]);
    const distance = this.camera.position.distanceTo(this.controls.target);
    const worldPerPixel = 2 * distance * Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5))
      / Math.max(1, this.renderer.domElement.clientHeight);
    marker.scale.setScalar(worldPerPixel * 34);
    this.world.add(marker);
  }

  selectStar(star, focus = true) {
    this.selectedStar = star;
    this.selectedPlanet = null;
    if (this.mode === 'galaxy' && this.labelData?.length) {
      const currentId = this.getUniverse().system.star.id;
      for (const item of this.labelData) {
        const special = this.systemLabelIdentity(item.star).isBlackHoleSystem;
        item.priority = special ? 1000
          : item.star.id === star.id ? 900
          : item.star.id === currentId ? 800
          : this.visitedSystems.has(item.star.id) ? 80
          : 10;
        item.button.classList.toggle('selected', item.star.id === star.id);
      }
      this.updateMapLabels();
    }
    const preview = this.systemPreview(star);
    const cls = preview.isBlackHoleSystem
      ? { code: 'BH', label: t('map.holeSystem'), temp: t('map.holeTemp') }
      : physicalStarClass(preview.stars[0]);
    const distance = star.pos.distanceTo(this.getNav().pos);
    const primaryCount = preview.bodies.filter((body) => !body.isMoon && body.type !== 'blackHole').length;
    const moonCount = preview.bodies.length - primaryCount;
    const compactCount = preview.bodies.filter((body) => body.type === 'blackHole').length;
    const isCurrent = star.id === this.getUniverse().system.star.id;
    this.updatePorts(isCurrent);
    const status = navigationStatus(preview);
    const been = this.beenTo(preview), worlds = preview.bodies.filter((body) => body.type !== 'blackHole').length;

    this.els.targetCode.textContent = `${preview.catalogId} // ${cls.code}-CLASS`;
    this.els.catalog.textContent = preview.isBlackHoleSystem ? t('map.gravityZone')
      : preview.companion ? t('map.triple') : preview.stars.length > 1 ? t('map.binary') : t('map.single');
    const siteLabel = civilizationLabel(star.civilizationTag);
    say(this.els.targetName, siteLabel ? `${localName(preview.properName)} · ${siteLabel}` : localName(preview.properName));
    this.els.classBox.textContent = cls.code;
    this.els.classBox.style.background = preview.isBlackHoleSystem
      ? '#e8bd82'
      : `#${preview.stars[0] ? new THREE.Color(preview.stars[0].color).getHexString() : '17e31a'}`;
    this.els.classBox.style.color = '#041007';
    this.els.surveyValue.textContent = `${been} / ${worlds}`;
    this.els.surveyBar.style.setProperty('--survey-progress', `${worlds ? 100 * been / worlds : 0}%`);
    this.els.factionName.textContent = siteLabel ? t('map.faction') : status.name;
    const advisoryText = siteLabel ? t('map.registered', { site: siteLabel }) : status.advisory;
    if (this.els.factionSub) say(this.els.factionSub, advisoryText);
    this.els.faction.dataset.tone = preview.isBlackHoleSystem || status.alert
      ? 'hazard'
      : (preview.isHome || siteLabel) ? 'core' : 'normal';
    this.buildGlyph(preview);
    this.els.distance.textContent = isCurrent ? t('map.here') : distanceText(distance);
    this.els.planets.textContent = [t('map.planets', { n: primaryCount }), t('map.moonsShort', { n: moonCount - compactCount }),
      compactCount ? t('map.compact', { n: compactCount }) : ''].filter(Boolean).join(' / ');
    this.els.temperature.textContent = cls.temp;
    this.updateSelectionMarker();
    this.updateModeTabTarget();
    if (focus && this.mode === 'galaxy' && this.visibleStars) {
      const index = this.visibleStars.findIndex((item) => item.id === star.id);
      if (index >= 0) this.controls.target.lerp(this.mapPositions[index], 0.75);
    }
    if (this.mode === 'system') this.updateSystemPanel(preview);
  }

  updatePorts(isCurrent) {
    const { ports, portList, portAction } = this.els;
    const universe = this.getUniverse(), { homeStar } = universe, away = isCurrent && homeStar && universe.system.star.id !== homeStar.id;
    // far from home the way back is always here
    const local = away ? [{ site: { id: 'home', name: '天阙港' }, home: homeStar, bay: { id: '' } }] : isCurrent && this.onPortTarget ? universe.system.ports : null;
    portList.replaceChildren();
    ports.hidden = !local?.length;
    if (ports.hidden) return;
    const flying = this.canPlan();
    say(ports.querySelector('.portHead span'), t(away ? 'map.homeward' : 'map.stations'));
    portAction.textContent = flying ? this.lockWord() : t('map.afterTakeoff');
    for (const { site, planet, bay, home } of local) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.port = site.id;
      button.setAttribute('aria-pressed', String(this.getCourse()?.port?.site.id === site.id));
      button.disabled = !flying;
      button.setAttribute('aria-label', t('map.navigateTo', { name: `${localName(site.name)} ${bay.id}` }));
      const icon = site.type === 'orbital-yard'
        ? '<path d="M4 10 11 5h10l7 5-2 10-5 7 2-14H9l2 14-5-7zM16 1v4m0 8v17m-3-10h6"/>'
        : '<ellipse cx="16" cy="16" rx="14" ry="6"/><path d="M2 16v3c0 8 28 8 28 0v-3M16 2v28m-3-16V7h6v7M6 17l10 2 10-2"/>';
      button.innerHTML = `<svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">${icon}</svg>
        <span><strong></strong><small></small></span><b></b>
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 15 15 3H5m10 0v10"/></svg>`;
      button.querySelector('strong').textContent = localName(site.name);
      button.querySelector('small').textContent = home ? t('map.homeAt', { star: this.systemLabelIdentity(home).properName && localName(this.systemLabelIdentity(home).properName) })
        : `${t('map.orbitOf', { planet: localName(planet.name) })}  ·  ${site.altitude / 1000} km`;
      button.querySelector('b').textContent = bay.id;
      button.addEventListener('pointerenter', () => { if (!button.disabled) playMapSound('ui_hover'); });
      button.addEventListener('click', () => {
        if (!this.canPlan()) return;
        playMapSound('ui_click');
        if (home) this.onWarpTarget?.(home, 'planet-0', null); else this.onPortTarget(site.id);
      });
      portList.appendChild(button);
    }
  }

  buildGlyph(preview) {
    const allPrimaries = preview.bodies.filter((body) => !body.isMoon);
    const compact = allPrimaries.find((body) => body.type === 'blackHole');
    const primaries = allPrimaries.filter((body) => body.type !== 'blackHole');
    const starColor = new THREE.Color(preview.stars[0]?.color ?? 0xffffff);
    const binary = !preview.isBlackHoleSystem && preview.stars.length > 1;
    const companion = binary ? `--companion:#${new THREE.Color(preview.stars[1].color).getHexString()}` : '';
    const slots = [57, 31.5, 68, 22, 78, 12, 86];
    const parts = [];
    if (preview.isBlackHoleSystem) {
      const mainAttrs = compact
        ? ` role="button" data-glyph-index="${compact.index}" aria-label="${localName(compact.name)}"`
        : '';
      parts.push(`<i class="gMain gMainBh"${mainAttrs}></i>`);
      preview.stars.slice(0, 6).forEach((capturedStar, i) => {
        const cHex = new THREE.Color(capturedStar.color).getHexString();
        const size = 12 + Math.min(5, (capturedStar.radiusRender / 7e6) * 5);
        parts.push(`<i class="gNode gCapturedStar" aria-label="${capturedStar.displayName ? localName(capturedStar.displayName) : t('map.companion')}" style="left:${slots[i] ?? 86}%;width:${size.toFixed(0)}px;height:${size.toFixed(0)}px;background:#${cHex};border-color:#fff6e5;box-shadow:0 0 8px #${cHex}88"></i>`);
      });
    } else {
      parts.push(`<i class="gMain${binary ? ' gBinary' : ''}" style="background:#${starColor.getHexString()};${companion}"></i>`);
      primaries.forEach((body, i) => {
        const moons = preview.bodies.filter(b => b.parentSpec === body.index).length;
        const size = Math.min(22, 7 + Math.sqrt(body.radius / 300000) * 7);
        const color = new THREE.Color(TYPE_COLORS[body.type] || 0x9ea7aa);
        const left = 20 + (i + 0.5) * 78 / primaries.length;
        parts.push(`<button class="gPlanet" data-glyph-index="${body.index}" aria-label="${localName(body.name)}"
          style="left:${left}%;--disc:${size.toFixed(1)}px;--type:#${color.getHexString()}">
          <i>${'<b></b>'.repeat(moons)}</i></button>`);
      });
    }
    const summary = preview.isBlackHoleSystem ? t('map.holeSummary', { n: preview.stars.length })
      : `${t('map.planetCount', { n: primaries.length })}  ·  ${t('map.moonTotal', { n: preview.bodies.length - primaries.length })}`;
    this.els.glyph.innerHTML = parts.join('') + '<div class="glyphCaption"></div>';
    this.glyphSummary = summary;
    this.updateGlyphCaption(null);
    for (const node of this.els.glyph.querySelectorAll('[data-glyph-index]')) {
      const body = preview.bodies[Number(node.dataset.glyphIndex)];
      node.addEventListener('pointerenter', () => {
        playMapSound('ui_hover');
        this.updateGlyphCaption(body);
        if (this.mode === 'system') this.sysview?.setHover(body);
      });
      node.addEventListener('pointerleave', () => {
        this.updateGlyphCaption(this.selectedPlanet);
        this.sysview?.setHover(null);
      });
      node.addEventListener('click', async () => {
        if (this.mode !== 'system') await this.enterSystem();
        if (this.isOpen && this.mode === 'system' && this.sysview?.preview === preview) this.onBodySelect(body);
      });
    }
  }

  updateGlyphCaption(body) {
    const caption = this.els.glyph.querySelector('.glyphCaption');
    if (caption) caption.textContent = body ? `${localName(body.name)}  ·  ${typeLabel(body.type)}` : this.glyphSummary;
  }

  updateSystemPanel(preview) {
    // identity fields were already filled by selectStar; nothing else per-frame
    this.els.detailSystem.textContent = localName(preview.name);
  }

  onBodySelect(body) {
    const changed = body && body !== this.selectedPlanet;
    this.selectedPlanet = body;
    this.updateGlyphCaption(body);
    for (const node of this.els.glyph.querySelectorAll('[data-glyph-index]')) {
      node.setAttribute('aria-pressed', String(Number(node.dataset.glyphIndex) === body?.index));
    }
    if (changed) playMapSound('ui_click');
    const has = !!body;
    for (const panel of [this.els.planetLeft, this.els.planetRight]) {
      panel.classList.toggle('active', has);
      panel.setAttribute('aria-hidden', has ? 'false' : 'true');
    }
    this.sysview?.selectBody(body);
    if (inputDevice() === 'pad') this.updatePadHints();
    if (changed || !body) {
      const { arrival } = this.els;
      const id = this.selectedStar?.id;
      this.arrivals = arrivalOptions(body, id, this.getUniverse().civilizationSites,
        body ? portEntriesFor(id, body.bodyId) : []);
      arrival.replaceChildren(...this.arrivals.map(item => new Option(localName(item.label), item.kind)));
      arrival.closest('.arrivalPicker').hidden = !this.arrivals.length;
      arrival.dispatchEvent(new Event('change'));
    }
    this.updateRouteAction();
    if (!has) return;
    const profile = bodyProfile(body), key = this.worldKey(body);
    this.els.detailName.textContent = localName(body.name);
    this.els.detailBeen.textContent = this.places?.been(key) ? t('map.beenHere') : '';
    this.els.detailType.textContent = profile.type;
    this.els.detailGravity.textContent = profile.gravity;
    this.els.detailTemperature.textContent = profile.temperature;
    this.els.detailAtmosphere.textContent = profile.atmosphere;
    this.els.detailMagnetosphere.textContent = profile.magnetosphere;
    this.els.detailWater.textContent = profile.water;
    if (changed) { this.place = null; this.sightsDrawn = null; }
    this.updateSights();
  }

  worldKey(body = this.selectedPlanet) { return body && Places.key(this.selectedStar.id, body.bodyId); }

  // ---- places on a world ----------------------------------------------------------

  // The marks of the world that is looked at: the same as on the wrist's map of it.
  marksHere() {
    const key = this.worldKey(), marks = key && this.places ? this.places.of(key).map((p) => ({ ...p, name: placeName(p.kind) })) : [], here = this.getHere?.(), goal = this.places?.goalOn(key);
    if (here?.key === key) for (const sort of ['self', 'ship', 'rover']) if (here[sort]) marks.push({ id: sort, sort, kind: sort, name: t(sort === 'self' ? 'wrist.youAreHere' : `wrist.${sort}`), dir: here[sort], way: sort === 'self' ? here.facing : null });
    const there = goal && marks.find((m) => angleBetween(m.dir, goal) < 1e-3); if (there) there.sort = 'goal';
    else if (goal) marks.push({ id: 'goal', sort: 'goal', kind: this.places.goal.kind, name: placeName(this.places.goal.kind), dir: goal });
    if (this.place?.id === 'spot') marks.push({ ...this.place, name: t('place.spot') });
    return marks;
  }

  chooseMark(id) { const mark = this.marksHere().find((m) => m.id === id); if (mark) this.choosePlace(mark, true); }

  /** A place on the selected world becomes where the flight there will end. */
  choosePlace(place, turn = false) {
    this.place = place; playMapSound('ui_click');
    const { arrival, planetLeft } = this.els, index = this.arrivals.findIndex((a) => a.kind === 'coordinates');
    if (index >= 0) {
      arrival.selectedIndex = index; arrival.dispatchEvent(new Event('change'));
      const [lat, lon] = planetLeft.querySelectorAll('.arrivalCoords input');
      lat.value = (Math.asin(THREE.MathUtils.clamp(place.dir.y, -1, 1)) * 180 / Math.PI).toFixed(3); lon.value = (Math.atan2(-place.dir.z, place.dir.x) * 180 / Math.PI).toFixed(3);
    }
    if (turn) this.sysview?.lookTo(place.dir);
    this.sightsDrawn = null; this.updateSights(); this.updateRouteAction();
  }

  // The list beside the globe. Drawn again when there is something new to say.
  updateSights() {
    const body = this.selectedPlanet; if (!body) return;
    const { sights, sightCount, sightNote } = this.els, key = this.worldKey(), solid = !['blackHole', 'gasGiant', 'iceGiant'].includes(body.type);
    const record = this.sysview?.selected, chart = record?.body === body ? record.chart : null;
    if (solid && this.places && chart?.faces && this.places.needsSurvey(key)) {
      if (chart.found) this.places.begin(key, chart.found); else this.charts?.survey(chart, [], SIGHTS);
    }
    const marks = solid ? this.marksHere() : [], sun = record?.body === body && solid ? this.sysview.sunOver() : null, looking = solid && this.places?.needsSurvey(key);
    const drawn = JSON.stringify([key, looking, this.place?.id, marks.map((m) => [m.id, m.sort, m.dir.x, m.way?.x])]); if (drawn === this.sightsDrawn) return;
    if (!this.sightsDrawn) this.updateHints();
    this.sightsDrawn = drawn; this.sysview?.setMarks(marks.map((m) => ({ ...m, on: m.id === this.place?.id })));
    const rows = solid ? marks.filter((m) => !['spot', 'self', 'rover', 'ship'].includes(m.id)).map((m) => ({ id: m.id, sort: m.sort, name: m.name, on: m.id === this.place?.id,
      size: m.figure ? `${formatNumber(Math.round(m.figure))} m` : '', hour: sun ? clockAt(hourAt(m.dir, sun)) : '' }))
      : body.type === 'blackHole' ? PHENOMENA.map((id) => ({ name: t(`map.resource.${id}`) }))
        : this.arrivals.filter((a) => ['storm', 'dayStorm', 'gap'].includes(a.kind)).map((a) => ({ id: a.kind, sort: 'first', name: localName(a.label), on: this.arrivals[this.els.arrival.selectedIndex] === a }));
    sights.replaceChildren(...rows.map((row) => {
      const el = document.createElement(row.id ? 'button' : 'div'); el.className = `sight is-${row.sort ?? 'plain'}${row.on ? ' is-on' : ''}`; if (row.id) { el.type = 'button'; el.dataset.mark = row.id; }
      el.innerHTML = '<i></i><b></b><span></span><time></time>'; el.querySelector('b').textContent = row.name; el.querySelector('span').textContent = row.size ?? ''; el.querySelector('time').textContent = row.hour ?? '';
      if (row.id) el.addEventListener('click', () => {
        if (solid) return this.chooseMark(row.id);
        this.els.arrival.selectedIndex = this.arrivals.findIndex((a) => a.kind === row.id); this.els.arrival.dispatchEvent(new Event('change')); this.sightsDrawn = null; this.updateSights(); this.updateRouteAction(); playMapSound('ui_click');
      });
      return el;
    }));
    sightCount.textContent = solid && rows.length && sun ? t('map.localHour') : '';
    say(sightNote, body.type === 'blackHole' ? bodyProfile(body).size : looking ? t('map.charting') : solid ? t('map.sightNote') : '');
  }

  updateRouteAction() {
    const isCurrent = this.selectedStar && this.selectedStar.id === this.getUniverse().system.star.id;
    const hasTarget = !!this.selectedPlanet;
    // Another star is a destination of its own.
    const canWarp = (hasTarget || this.selectedStar && !isCurrent) && this.canPlan();
    const label = this.els.routeAction.querySelector('.routeActionLabel');
    if (this.canMark()) {
      this.els.routeAction.disabled = false; say(label, t(this.markedAlready() ? 'wrist.unsetGoal' : 'wrist.setGoal'));
      this.els.routeAction.setAttribute('aria-label', label.textContent); return;
    }
    this.els.routeAction.disabled = !canWarp;
    say(label, isCurrent && !hasTarget ? t('map.pickPlanet')
      : !this.canPlan() ? t('map.backToShip')
        : !hasTarget ? this.planning() ? t('map.plan') : t('map.lockNearStar')
          : this.selectedPlanet.type === 'blackHole' && !this.planning() ? t('map.lockSafe') : this.lockWord());
    if (canWarp && this.courseSelected()) label.textContent = t('map.cancelCourse');
    delete this.els.routeAction.dataset.i18nAria;
    this.els.routeAction.setAttribute('aria-label', label.textContent);
  }

  // Before the ship flies, what is chosen here is where she will make for; under way it is her course.
  planning() { return this.getState() !== 'space'; }
  canPlan() { return ['space', 'hangar', 'walk', 'shipwalk', 'landed'].includes(this.getState()); }
  lockWord() { return t(this.planning() ? 'map.plan' : 'map.lock'); }

  // On foot a place of the world one stands on can be marked, to walk, drive or fly to.
  canMark() { return !!this.place && this.getState() !== 'space' && this.getHere?.()?.key === this.worldKey(); }
  markedAlready() { const goal = this.places.goalOn(this.worldKey()); return !!goal && angleBetween(goal, this.place.dir) < 1e-3; }

  selectedArrival() {
    const selected = this.selectedPlanet && this.arrivals?.[this.els.arrival.selectedIndex];
    return selected && selected.kind !== 'disk' ? selected : null;
  }

  // Whether the locked course is exactly what the panel shows. Coordinates
  // can be retyped, so choosing them always sets a new course.
  courseSelected() {
    const course = this.getCourse(), arrival = this.selectedArrival();
    if (course?.star && course.star.id !== this.selectedStar?.id || !course?.star && this.selectedStar?.id !== this.getUniverse().system.star.id) return false;
    return !!course && (course.star ? course.bodyId || undefined : (course.body || course.hole)?.bodyId) === this.selectedPlanet?.bodyId
      && arrival?.kind !== 'coordinates' && (course.destination?.label ?? null) === (arrival?.label ?? null);
  }

  warpToSelection() {
    if (!this.selectedStar) return;
    if (this.canMark()) {
      this.onGoal?.(this.markedAlready() ? null : { key: this.worldKey(), kind: this.place.kind, dir: this.place.dir });
      playMapSound('ui_click'); this.sightsDrawn = null; this.updateSights(); this.updateRouteAction(); return;
    }
    if (this.selectedStar.id === this.getUniverse().system.star.id && !this.selectedPlanet) return;
    if (!this.canPlan()) return;
    if (this.courseSelected()) {
      this.onClearCourse?.();
      this.updateRouteAction();
      return;
    }
    const selected = this.selectedArrival();
    const destination = selected && { ...selected };
    if (destination?.kind === 'coordinates') {
      const [lat, lon] = this.els.planetLeft.querySelectorAll('.arrivalCoords input');
      if (!lat.reportValidity() || !lon.reportValidity()) return;
      destination.latitude = lat.valueAsNumber;
      destination.longitude = lon.valueAsNumber;
      if (this.place) { destination.label = placeName(this.place.kind); destination.place = true; this.onGoal?.({ key: this.worldKey(), kind: this.place.kind, dir: this.place.dir }, true); }
    }
    this.onWarpTarget?.(this.selectedStar, this.selectedPlanet?.bodyId || null, destination);
  }

  pickStarAt(event, maxPixelDist = 28) {
    if (!this.visibleStars?.length || !this.mapPositions?.length) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    const projected = new THREE.Vector3();
    let best = null;
    let bestDist = Infinity;
    for (let i = 0; i < this.visibleStars.length; i++) {
      projected.copy(this.mapPositions[i]).project(this.camera);
      if (projected.z < -1 || projected.z > 1) continue;
      const sx = (projected.x * 0.5 + 0.5) * rect.width;
      const sy = (-projected.y * 0.5 + 0.5) * rect.height;
      const d = Math.hypot(sx - px, sy - py);
      if (d < bestDist && d <= maxPixelDist) {
        bestDist = d;
        best = { star: this.visibleStars[i], sx, sy };
      }
    }
    return best;
  }

  pick(event) {
    const hit = this.pickStarAt(event);
    if (!hit) return;
    this.selectStar(hit.star, false);
    this.enterSystem();
  }

  // ---- controller ---------------------------------------------------------------
  // Galaxy: the left stick slides the map under a fixed centre reticle, the
  // triggers (or right stick) zoom, and A opens the system under the reticle.
  // System: either stick orbits, the triggers zoom, the d-pad steps through
  // bodies and A sets course. Returns the buttons it used (gamepad.js).
  padFrame(s, dt) {
    const used = new Set();
    if (!this.isOpen || this._viewTransition || !this.renderer) return used;
    const A = 0, X = 2, Y = 3, LB = 4, UP = 12, DOWN = 13, LEFT = 14, RIGHT = 15;
    if (this.mode === 'galaxy') {
      if (this._padReticle) {
        this._padReticle.classList.remove('is-body');
        for (const k of ['width', 'height', 'margin']) this._padReticle.style[k] = '';
      }
      const camera = this.camera;
      const target = this.controls.target;
      const reach = camera.position.distanceTo(target);
      if (s.lx || s.ly) {
        const m = Math.hypot(s.lx, s.ly);
        const k = (m ** 1.5 / m) * reach * 0.9 * dt;
        const right = _padRight.setFromMatrixColumn(camera.matrixWorld, 0);
        const up = _padUp.setFromMatrixColumn(camera.matrixWorld, 1);
        _padMove.copy(right).multiplyScalar(s.lx * k).addScaledVector(up, -s.ly * k);
        target.add(_padMove);
        camera.position.add(_padMove);
      }
      const zoom = s.rt - s.lt - s.ry;
      if (Math.abs(zoom) > 0.02) {
        _padMove.subVectors(camera.position, target);
        const next = THREE.MathUtils.clamp(reach * Math.exp(-zoom * dt * 1.9),
          this.controls.minDistance, this.controls.maxDistance);
        camera.position.copy(target).add(_padMove.setLength(next));
      }
      const rect = this.renderer.domElement.getBoundingClientRect();
      const box = this.root.getBoundingClientRect();
      const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
      this.padReticle();
      this._padReticle.style.left = `${cx - box.left}px`;
      this._padReticle.style.top = `${cy - box.top}px`;
      // A generous radius: the reticle is the cursor, and a stick is coarse.
      const hit = this.pickStarAt({ clientX: cx, clientY: cy }, 40);
      this._padReticle.classList.toggle('is-locked', !!hit);
      if (hit) {
        if (hit.star !== this._lastHoverStar) {
          this._lastHoverStar = hit.star;
          playMapSound('ui_hover');
          this.systemPreview(hit.star);
        }
        this.els.hoverMark.hidden = false;
        this.els.hoverName.textContent = localName(this.systemLabelIdentity(hit.star).properName);
        this.els.hoverMark.style.transform = `translate3d(${hit.sx.toFixed(1)}px,${hit.sy.toFixed(1)}px,0)`;
      } else if (this._lastHoverStar) {
        this._lastHoverStar = null;
        this.els.hoverMark.hidden = true;
      }
      // The cross goes along the filters.
      const along = (s.edge(RIGHT) ? 1 : 0) - (s.edge(LEFT) ? 1 : 0);
      used.add(LEFT).add(RIGHT);
      if (along) {
        const filters = [...this.root.querySelectorAll('[data-sm-filter]')], on = filters.findIndex((el) => el.classList.contains('active'));
        filters[(on + along + filters.length) % filters.length].click();
      }
      if (s.edge(A)) {
        used.add(A);
        if (hit) {
          playMapSound('ui_click');
          this.selectStar(hit.star, false);
          this.enterSystem();
        }
      }
      return used;
    }
    if (this.mode === 'system' && this.sysview) {
      const sv = this.sysview, selected = this.selectedPlanet;
      // A globe with ground is turned by either stick under a reticle that stays in its middle.
      const globe = !!selected && sv.selected?.body === selected && !!sv.selected.globe;
      const x = THREE.MathUtils.clamp(s.rx + (globe ? s.lx : 0), -1, 1), y = THREE.MathUtils.clamp(s.ry + (globe ? s.ly : 0), -1, 1);
      // Right stick turns the view; triggers zoom.
      const m = Math.hypot(x, y);
      if (m) {
        const k = (m ** 1.6 / m) * dt;
        sv.padOrbit(x * k * 2.1, y * k * 1.4);
      }
      const zoom = s.rt - s.lt;
      if (Math.abs(zoom) > 0.02) sv.padZoom(Math.exp(-zoom * dt * 1.7));
      // Left stick points at a body: the highlight jumps to the nearest one
      // on screen in that direction, and repeats while held.
      const lm = Math.hypot(s.lx, s.ly);
      const pick = this._padPick || (this._padPick = { dir: null, next: 0 });
      const now = performance.now();
      if (lm > 0.55 && !globe) {
        const angle = Math.atan2(s.ly, s.lx);
        const same = pick.dir !== null && Math.abs(Math.atan2(Math.sin(angle - pick.dir), Math.cos(angle - pick.dir))) < 0.6;
        if (!same || now >= pick.next) {
          const body = sv.padStep(s.lx, s.ly);
          if (body) {
            playMapSound('ui_hover');
            this.updateGlyphCaption(body);
          }
          pick.next = now + (same ? 300 : 460);
          pick.dir = angle;
        }
      } else if (lm < 0.35) pick.dir = null;
      const hover = sv.padHover;
      // The reticle frames the highlighted body until it is selected, and then lies on its ground.
      const reticle = this._padReticle || this.padReticle();
      const frames = hover && hover !== selected, spot = frames ? sv.padMarker(hover) : globe ? sv.padMarker(selected) : null;
      const middle = globe && !frames ? sv.middle() : null;
      reticle.classList.toggle('is-body', !!spot);
      reticle.classList.toggle('is-locked', !!middle?.id);
      if (spot) {
        const host = this.els.sysviewHost.getBoundingClientRect();
        const box = this.root.getBoundingClientRect();
        const size = frames ? Math.round(Math.max(30, Math.min(220, spot.r * 2.6 + 18))) : 34;
        Object.assign(reticle.style, {
          left: `${host.left - box.left + spot.x}px`, top: `${host.top - box.top + spot.y}px`,
          width: `${size}px`, height: `${size}px`, margin: `${-size / 2}px 0 0 ${-size / 2}px`,
        });
      }
      // (a station in the list keeps the focus until a stick is moved)
      if (Math.max(m, lm) > 0.5 && this.els.portList?.contains(document.activeElement)) document.activeElement.blur();
      const portFocused = this.els.portList?.contains(document.activeElement);
      if (s.edge(A) && !portFocused) {
        used.add(A);
        if (frames) this.onBodySelect(hover);
        else if (middle?.id) this.chooseMark(middle.id);
        else if (middle) this.choosePlace({ id: 'spot', sort: 'spot', kind: null, dir: middle.dir });
      }
      // Up and down go from one place on it to the next, as the list has them, and on to the stations.
      const down = (s.edge(DOWN) ? 1 : 0) - (s.edge(UP) ? 1 : 0);
      if (selected) used.add(UP).add(DOWN);
      if (down && selected) {
        const rows = [...this.els.sights.querySelectorAll('button.sight')], ports = this.els.ports.hidden ? [] : [...this.els.portList.querySelectorAll('button:not(:disabled)')], all = [...rows, ...ports];
        const on = portFocused ? all.indexOf(document.activeElement) : rows.findIndex((el) => (this.place ? el.dataset.mark === this.place.id : el.classList.contains('is-on')));
        const next = all[on < 0 ? (down > 0 ? 0 : all.length - 1) : (on + down + all.length) % all.length];
        if (ports.includes(next)) next.focus({ focusVisible: true }); else if (next) { if (portFocused) document.activeElement.blur(); next.click(); }
      }
      // X sets the course, as it does on the wrist's map (Y did, and still does).
      if (s.edge(X) || s.edge(Y)) {
        used.add(X).add(Y);
        if (!this.els.routeAction.disabled && !this.els.routeAction.hidden) this.els.routeAction.click();
      }
      if (s.edge(LB)) {
        used.add(LB);
        this.onBodySelect(null);
        sv.setHover(null);
        this.updateGlyphCaption(null);
      }
    }
    return used;
  }

  padReticle() {
    if (!this._padReticle) {
      this._padReticle = document.createElement('div');
      this._padReticle.id = 'sm-pad-reticle';
      this._padReticle.setAttribute('aria-hidden', 'true');
      this.root.appendChild(this._padReticle);
    }
    return this._padReticle;
  }

  updatePadHints() {
    const g = (button) => padGlyph(button);
    const stick = (side) => padGlyph(null, { stick: side });
    const here = this.selectedStar?.id === this.getUniverse().system.star.id;
    const globe = !!this.sysview?.selected?.globe;
    const hints = this.mode === 'system'
      ? [...(globe ? [[t('map.hint.rotate'), stick('L') + stick('R')], [t('map.hint.pickPlace'), g('A')], [t('map.hint.nextPlace'), g('UP') + g('DOWN')]]
        : [[t('map.hint.point'), stick('L')], [t('map.hint.select'), g('A')], [t('map.hint.rotate'), stick('R')]]),
        [t('map.hint.nextPlanet'), g('LEFT') + g('RIGHT')], [here ? t('map.lock') : t('map.lockStar'), g('X')], [t('map.hint.zoom'), g('LT') + g('RT')],
        [this.sysview?.labelsVisible === false ? t('map.hint.showNames') : t('map.hint.hideNames'), g('RS')], [t('map.hint.overview'), g('LB')], [t(this.toGalaxy ? 'map.hint.toGalaxy' : 'map.hint.back'), g('B')]]
      : [[t('map.hint.pickAtReticle'), g('A')], [t('map.hint.moveMap'), stick('L')], [t('map.hint.zoom'), g('LT') + g('RT')],
        [t('map.hint.filter'), g('LEFT') + g('RIGHT')], [t('map.hint.reset'), g('LB')], [t('map.hint.back'), g('B')]];
    this.els.controls.replaceChildren();
    for (const [label, glyphs] of hints) {
      const el = document.createElement('span');
      el.className = 'hint';
      el.innerHTML = `${label} <span class="kg">${glyphs}</span>`;
      this.els.controls.appendChild(el);
    }
  }

  // ---- frame / layout -----------------------------------------------------------
  resize() {
    if (!this.renderer) return;
    const w = Math.max(1, this.els.canvas.clientWidth || this.root.clientWidth || innerWidth);
    const h = Math.max(1, this.els.canvas.clientHeight || this.root.clientHeight || innerHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.updateResponsiveLayout(w, h);
    if (this.mode === 'system' || this._viewTransition) this.sysview?.resize();
  }

  updateResponsiveLayout(w = innerWidth, h = innerHeight) {
    // 1536×960 design baseline: scale the HUD uniformly, never per-panel
    const rawScale = Math.min(w / 1536, h / 960);
    const hudScale = THREE.MathUtils.clamp(rawScale, 0.62, 1);
    const markerScale = THREE.MathUtils.clamp(0.82 + hudScale * 0.18, 0.90, 1);
    this.root.style.setProperty('--hud-scale', hudScale.toFixed(4));
    this.root.style.setProperty('--marker-scale', markerScale.toFixed(4));

    const side = Math.max(14, 34 * hudScale);
    const top = Math.max(48, 76 * hudScale);
    const bottom = Math.max(10, 26 * hudScale);
    this.els.leftHud.style.left = `${side}px`;
    this.els.leftHud.style.top = `${top}px`;
    this.els.rightHud.style.right = `${side}px`;
    this.els.rightHud.style.top = `${top}px`;
    this.els.bottomHud.style.right = `${side}px`;
    this.els.bottomHud.style.bottom = `${bottom}px`;

    this.root.classList.toggle('hudCompact', h < 820);
    this.root.classList.toggle('hudNarrow', w < 1080);

    // detail panels pin their bottom edge to the safety line above the hints
    const detailsBottom = Math.max(top + 540 * hudScale, h - Math.max(66, 74 * hudScale));
    const localBottom = (detailsBottom - top) / hudScale;
    const leftDetailTop = 278;
    const leftDetailHeight = THREE.MathUtils.clamp(localBottom - leftDetailTop, 338, 560);
    this.els.planetLeft.style.top = `${leftDetailTop}px`;
    this.els.planetLeft.style.height = `${leftDetailHeight}px`;
    this.els.rightHud.style.height = `${localBottom}px`;
    // galaxy tools sit below the (taller) galaxy-mode system panel
    this.els.galaxyTools.style.top = '392px';
  }

  animate() {
    if (!this.isOpen) return;
    this.raf = requestAnimationFrame(() => this.animate());
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const tr = this._viewTransition;
    if (tr) {
      const elapsed = (performance.now() - tr.startedAt) / 1000;
      const p = THREE.MathUtils.clamp(elapsed / Math.max(0.001, tr.duration), 0, 1);
      const easeOut = 1 - Math.pow(1 - p, 3);
      const zoomMix = p * p * (3 - 2 * p);
      const dist = tr.fromDist * Math.pow(tr.toDist / tr.fromDist, zoomMix);
      this.controls.target.lerpVectors(tr.fromTarget, tr.toTarget, easeOut);
      this.camera.position.set(this.controls.target.x, this.controls.target.y + dist, this.controls.target.z + 0.01);
      this.camera.up.set(0, 0, -1);
      this.camera.lookAt(this.controls.target);
      this.updateGalaxyOverview();
      if (tr.kind === 'to-system') {
        const galaxyAlpha = 1 - THREE.MathUtils.smoothstep(p, 0.16, 0.88);
        const sysAlpha = tr.systemBuilt ? THREE.MathUtils.smoothstep(p, 0.12, 0.92) : 0;
        this.els.canvas.style.opacity = galaxyAlpha.toFixed(3);
        this.els.sysviewHost.style.opacity = sysAlpha.toFixed(3);
        if (this.rendererReady && !this._contextLost && galaxyAlpha > 0.005) this.renderer.render(this.scene, this.camera);
        if (tr.systemBuilt) this.sysview?.frame(dt);
        if (p >= 1 && tr.systemBuilt) this._clearTransition({ suspendSysview: false });
      } else {
        const sysAlpha = 1 - THREE.MathUtils.smoothstep(p, 0.0, 0.68);
        const galaxyAlpha = THREE.MathUtils.smoothstep(p, 0.10, 0.86);
        this.els.sysviewHost.style.opacity = sysAlpha.toFixed(3);
        this.els.canvas.style.opacity = galaxyAlpha.toFixed(3);
        this.updateMapLabels();
        if (sysAlpha > 0.005) this.sysview?.frame(dt);
        if (this.rendererReady && !this._contextLost) this.renderer.render(this.scene, this.camera);
        if (p >= 1) {
          this.resetGalaxyView(tr.toTarget);
          this._clearTransition({ suspendSysview: true });
        }
      }
      return;
    }
    if (this.mode === 'galaxy') {
      this.controls.update();
      this.updateGalaxyOverview();
      this.updateMapLabels();
      if (this.rendererReady && !this._contextLost) this.renderer.render(this.scene, this.camera);
    } else {
      this.sysview?.frame(dt);
      if (this.selectedPlanet && (this.sightsIn = (this.sightsIn ?? 0) - dt) < 0) { this.sightsIn = 0.25; this.updateSights(); }
    }
  }
}
