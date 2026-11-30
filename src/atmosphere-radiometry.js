import * as THREE from 'three';
import { resolveAtmosphereModel } from './atmosphere-chemistry.js';
import { clamp, smoothstep } from './noise.js';

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _c = new THREE.Color();
const _c2 = new THREE.Color();

function addScaledColor(dst, src, scale) {
  dst.r += src.r * scale;
  dst.g += src.g * scale;
  dst.b += src.b * scale;
  return dst;
}

const profileCache = new WeakMap();

export function cachedAtmosphereModel(planet) {
  if (!planet || planet.isGasGiant || planet.type === 'artificialHabitat') return null;
  let entry = profileCache.get(planet);
  if (!entry) {
    entry = resolveAtmosphereModel(planet);
    profileCache.set(planet, entry);
  }
  return entry;
}

export function planetMeanAlbedo(planet, out = new THREE.Color()) {
  const pal = planet?.palU;
  if (!pal) return out.setRGB(0.18, 0.20, 0.16);
  const avg = (colors, count) => {
    let r = 0, g = 0, b = 0;
    const n = Math.max(1, Math.min(colors?.length || 0, Math.round(count || 0)));
    for (let i = 0; i < n; i++) {
      const c = colors[i];
      r += c?.r ?? 0.18;
      g += c?.g ?? 0.20;
      b += c?.b ?? 0.16;
    }
    return [r / n, g / n, b / n];
  };
  const land = avg(pal.landC, pal.landN);
  if (!pal.hasSea) return out.setRGB(land[0], land[1], land[2]);
  const sea = avg(pal.seaC, pal.seaN);
  const landW = planet.type === 'ocean' ? 0.18 : planet.type === 'ice' ? 0.65 : 0.45;
  const seaW = 1 - landW;
  return out.setRGB(
    land[0] * landW + sea[0] * seaW,
    land[1] * landW + sea[1] * seaW,
    land[2] * landW + sea[2] * seaW,
  );
}

function raySphereExit(radius, mu, topRadius) {
  const b = radius * mu;
  const disc = b * b + topRadius * topRadius - radius * radius;
  if (disc < 0) return 0;
  const root = Math.sqrt(disc);
  const far = -b + root;
  return far > 0 ? far : 0;
}

/**
 * Exact 16-step atmospheric solar transmittance matching AtmospherePass &
 * surface-atmosphere.js (Rayleigh + Mie extinction + Ozone absorption).
 */
export function computeSolarTransmittance(model, altitudeMeters, sunMu, out = new THREE.Color()) {
  if (!model || !model.hasSignificantAtmosphere || model.densityScale <= 1e-4) {
    return out.setRGB(1, 1, 1);
  }
  const { profile, densityScale } = model;
  const alt = clamp(altitudeMeters, 0, profile.topAltitudeMeters);
  if (alt >= profile.topAltitudeMeters * 0.999) return out.setRGB(1, 1, 1);

  const radius = profile.groundRadiusMeters + alt;
  const horizonMu = -Math.sqrt(Math.max(0, 1 - (profile.groundRadiusMeters / radius) ** 2));
  // Smooth solar disc extinction across the geometric horizon (~1.5 deg band)
  const horizonVis = smoothstep(horizonMu - 0.018, horizonMu + 0.024, sunMu);
  if (horizonVis <= 1e-4) return out.setRGB(0, 0, 0);

  const opticalMu = Math.max(sunMu, horizonMu + 0.002);
  const dist = raySphereExit(radius, opticalMu, profile.topRadiusMeters);
  if (dist <= 1e-3) return out.setRGB(horizonVis, horizonVis, horizonVis);

  const steps = 16;
  const invR = 1 / profile.rayleighScaleHeightMeters;
  const invM = 1 / profile.mieScaleHeightMeters;
  const oCenter = profile.ozoneCenterMeters;
  const invOHalf = 1 / profile.ozoneHalfWidthMeters;
  const bR = profile.rayleigh;
  const bM = profile.mie.extinction;
  const bO = profile.ozoneAbsorption;

  let tauR = 0, tauM = 0, tauO = 0;
  let prev = 0;
  for (let i = 0; i < steps; i++) {
    // Quadratic clustering near the observer where density is exponential
    const u = (i + 1) / steps;
    const next = dist * u * u;
    const ds = next - prev;
    const t = (prev + next) * 0.5;
    prev = next;
    const sr = Math.sqrt(radius * radius + t * t + 2 * radius * t * opticalMu);
    const sh = Math.max(0, sr - profile.groundRadiusMeters);
    tauR += Math.exp(-sh * invR) * ds;
    tauM += Math.exp(-sh * invM) * ds;
    const oz = 1 - Math.abs(sh - oCenter) * invOHalf;
    if (oz > 0) tauO += oz * ds;
  }

  const od0 = (bR[0] * tauR + bM[0] * tauM + bO[0] * tauO) * densityScale;
  const od1 = (bR[1] * tauR + bM[1] * tauM + bO[1] * tauO) * densityScale;
  const od2 = (bR[2] * tauR + bM[2] * tauM + bO[2] * tauO) * densityScale;
  return out.setRGB(
    Math.exp(-Math.min(50, od0)) * horizonVis,
    Math.exp(-Math.min(50, od1)) * horizonVis,
    Math.exp(-Math.min(50, od2)) * horizonVis,
  );
}

/**
 * Resolve the strongest illuminated celestial night source (sibling moon or
 * parent body above the local horizon), or synthesize a stable high-angle
 * starlight/galactic-core night key direction so night relief is always sculpted.
 */
function resolveMoonLight(planet, planets, camPosUniv, upWorld, sunDirWorld, frame) {
  let bestScore = 0;
  let bestBody = null;
  let bestDir = _v;
  let bestPhase = 0;

  if (planet && Array.isArray(planets)) {
    for (const body of planets) {
      if (!body || body === planet || !body.posUniv) continue;
      // Only consider nearby moons/parents within reasonable angular apparent size
      _v2.copy(body.posUniv).sub(camPosUniv);
      const dist = _v2.length();
      if (dist <= body.R * 1.05 || dist > 1.2e9) continue;
      _v2.multiplyScalar(1 / dist);
      const elev = _v2.dot(upWorld);
      if (elev < 0.08) continue;
      // Phase: fraction of moon's camera-facing disk illuminated by the sun
      const phase = clamp(0.5 - 0.5 * _v2.dot(sunDirWorld), 0, 1);
      const angular = (body.R / dist);
      const score = angular * (0.25 + 0.75 * phase) * smoothstep(0.08, 0.35, elev);
      if (score > bestScore) {
        bestScore = score;
        bestBody = body;
        bestDir.copy(_v2);
        bestPhase = phase;
      }
    }
  }

  if (bestBody && bestScore > 0.0012) {
    frame.hasRealMoon = true;
    frame.moonPhase = bestPhase;
    frame.moonDirectionWorld.copy(bestDir).normalize();
    // Subtle lunar/parent albedo tint mixed into classic silver-blue moonlight
    planetMeanAlbedo(bestBody, _c);
    const luma = Math.max(0.05, _c.r * 0.2126 + _c.g * 0.7152 + _c.b * 0.0722);
    _c.multiplyScalar(0.85 / luma);
    frame.moonColor.setRGB(0.54, 0.72, 1.0).lerp(_c, 0.18);
  } else {
    frame.hasRealMoon = false;
    frame.moonPhase = 0.72;
    // Construct a consistent high-elevation (~42 deg) celestial night key
    // oriented across the camera's local horizon opposite the sunken sun so
    // terrain, tree canopies, clouds, and hull plates catch crisp sculptural rim light.
    _v2.copy(sunDirWorld).addScaledVector(upWorld, -sunDirWorld.dot(upWorld));
    if (_v2.lengthSq() < 1e-5) {
      if (Math.abs(upWorld.y) < 0.9) _v2.set(0, 1, 0).cross(upWorld);
      else _v2.set(1, 0, 0).cross(upWorld);
    }
    _v2.normalize();
    // Rotate 145 deg around local up for dramatic 3/4 cross-key modeling
    _v3.crossVectors(upWorld, _v2).normalize();
    frame.moonDirectionWorld
      .copy(upWorld).multiplyScalar(0.66)
      .addScaledVector(_v2, -0.58)
      .addScaledVector(_v3, 0.48)
      .normalize();
    frame.moonColor.setRGB(0.56, 0.74, 1.0);
  }

  if (planet?.worldOffsetToLocal) {
    planet.worldOffsetToLocal(frame.moonDirectionWorld, frame.moonDirectionLocal).normalize();
  } else {
    frame.moonDirectionLocal.copy(frame.moonDirectionWorld);
  }
}

export function createLightingFrame() {
  return {
    // Primary star (with exact atmospheric transmittance & eclipse)
    sunDirectionWorld: new THREE.Vector3(0, 1, 0),
    sunDirectionLocal: new THREE.Vector3(0, 1, 0),
    sunRawColor: new THREE.Color(1, 0.95, 0.88),
    sunTransmittance: new THREE.Color(1, 1, 1),
    sunColor: new THREE.Color(1, 0.95, 0.88),
    sunIntensity: 3.2,
    sunElevation: 1,
    sunVisibility: 1,
    planetEclipse: 0,

    // Celestial night key (moon or starlight/galactic key)
    moonDirectionWorld: new THREE.Vector3(0.4, 0.7, 0.5).normalize(),
    moonDirectionLocal: new THREE.Vector3(0.4, 0.7, 0.5).normalize(),
    moonColor: new THREE.Color(0.62, 0.77, 1.0),
    moonIntensity: 0,
    moonPhase: 0.72,
    hasRealMoon: false,

    // Active unified directional key (seamless handoff sun -> moon for shadows & foreground)
    keyDirectionWorld: new THREE.Vector3(0, 1, 0),
    keyColor: new THREE.Color(1, 0.95, 0.88),
    keyIntensity: 3.2,
    keyIsMoon: false,

    // Atmospheric sky & bounce palette (all in linear working space)
    worldUp: new THREE.Vector3(0, 1, 0),
    skyZenith: new THREE.Color(0.14, 0.32, 0.72),
    skyHorizon: new THREE.Color(0.52, 0.72, 0.95),
    skyHorizonSun: new THREE.Color(0.82, 0.88, 0.98),
    groundAlbedo: new THREE.Color(0.18, 0.20, 0.16),
    groundBounce: new THREE.Color(0.08, 0.10, 0.06),
    shadowTint: new THREE.Color(0.28, 0.44, 0.76),
    nightSkyZenith: new THREE.Color(0.012, 0.022, 0.048),
    nightSkyHorizon: new THREE.Color(0.028, 0.048, 0.088),
    planetShine: new THREE.Color(0, 0, 0),

    // Normalized lighting regime weights
    atmosphere: 0,
    day: 1,
    twilight: 0,
    night: 0,
    sunset: 0,
    overcast: 0,
    surfaceAlbedoLuma: 0.18,
    proximity: 0,
    inPlanetUmbra: false,
    radianceScale: 3.2,
  };
}

export function planetSelfShadowVisibility(planet, camPosUniv, sunDirWorld) {
  if (!planet || !camPosUniv || !sunDirWorld) return 1;
  _v.copy(camPosUniv).sub(planet.posUniv);
  const rObs = _v.length();
  const along = _v.dot(sunDirWorld);
  if (along < 0 && rObs > planet.R * 0.995) {
    const perpSq = Math.max(0, rObs * rObs - along * along);
    const perp = Math.sqrt(perpSq);
    const penumbra = Math.max(planet.R * 0.018, 2500);
    return smoothstep(planet.R - penumbra * 0.35, planet.R + penumbra * 1.25, perp);
  }
  return 1;
}

/**
 * Single authoritative lighting solver for the entire frame.
 * Every consumer (world lights, terrain, vegetation, clouds, atmosphere,
 * ship exterior, weapons, skydive rig, exposure) reads from this frame.
 */
export function updateLightingFrame(frame, {
  planet = null,
  planets = null,
  camPosUniv = null,
  stellarField = null,
  environment = null,
  eclipseVis = 1,
  overcast = 0,
  cameraAltitude = Infinity,
} = {}) {
  const primary = stellarField?.sources?.[0] || null;
  const radScale = stellarField?.radianceScale ?? 3.2;
  frame.radianceScale = radScale;
  frame.overcast = clamp(overcast || 0, 0, 0.85);

  // Raw star direction & color
  if (primary?.worldDirection?.isVector3) frame.sunDirectionWorld.copy(primary.worldDirection).normalize();
  else if (Array.isArray(primary?.worldDirection)) frame.sunDirectionWorld.fromArray(primary.worldDirection).normalize();
  else if (planet?.sunDirWorld) frame.sunDirectionWorld.copy(planet.sunDirWorld).normalize();
  else frame.sunDirectionWorld.set(0.3, 0.8, 0.4).normalize();

  if (primary?.colorValue?.isColor) frame.sunRawColor.copy(primary.colorValue);
  else if (primary?.color?.isColor) frame.sunRawColor.copy(primary.color);
  else frame.sunRawColor.setRGB(1.0, 0.96, 0.90);

  if (planet?.sunDirLocal) frame.sunDirectionLocal.copy(planet.sunDirLocal).normalize();
  else frame.sunDirectionLocal.copy(frame.sunDirectionWorld);

  // Local planet frame & proximity
  if (planet && camPosUniv) {
    frame.worldUp.copy(camPosUniv).sub(planet.posUniv);
    const dist = Math.max(planet.R, frame.worldUp.length());
    frame.worldUp.multiplyScalar(1 / Math.max(1e-6, dist));
    frame.proximity = clamp(planet.R / dist, 0, 1);
    planetMeanAlbedo(planet, frame.groundAlbedo);
  } else {
    frame.worldUp.set(0, 1, 0);
    frame.proximity = 0;
    frame.groundAlbedo.setRGB(0.18, 0.20, 0.16);
  }

  frame.surfaceAlbedoLuma = clamp(
    frame.groundAlbedo.r * 0.2126 + frame.groundAlbedo.g * 0.7152 + frame.groundAlbedo.b * 0.0722,
    0.04, 0.85,
  );

  const sunElev = planet ? frame.worldUp.dot(frame.sunDirectionWorld) : 0.75;
  frame.sunElevation = sunElev;

  const atmo = clamp(environment?.atmosphere ?? 0, 0, 1.5);
  const atmoUnit = clamp(atmo, 0, 1);
  frame.atmosphere = atmo;

  // Check geometric planetary shadow (umbra/penumbra) at observer position!
  // This catches orbital night-side views (e.g. A20) where the camera sits
  // behind planet `p` itself, in addition to moons/other planets via eclipseVis.
  const selfBodyVis = planetSelfShadowVisibility(planet, camPosUniv, frame.sunDirectionWorld);
  const combinedEclipseVis = clamp(eclipseVis * selfBodyVis, 0, 1);
  frame.planetEclipse = 1 - combinedEclipseVis;
  frame.inPlanetUmbra = selfBodyVis < 0.25;

  // Exact atmospheric solar transmittance at current altitude & elevation
  const model = cachedAtmosphereModel(planet);
  const altitude = Number.isFinite(cameraAltitude) ? Math.max(0, cameraAltitude) : Infinity;
  if (planet && model && altitude < model.profile.topAltitudeMeters * 1.15) {
    computeSolarTransmittance(model, altitude, sunElev, frame.sunTransmittance);
  } else if (planet) {
    // Airless body or orbital space: geometric horizon cutoff near surface, umbra in orbit
    const hVis = altitude < planet.R * 0.08
      ? smoothstep(-0.02, 0.03, sunElev)
      : 1;
    frame.sunTransmittance.setRGB(hVis, hVis, hVis);
  } else {
    frame.sunTransmittance.setRGB(1, 1, 1);
  }

  // Overcast cloud damping of direct sun
  const cloudDirectDamp = 1 - frame.overcast * 0.52;
  const primaryFrac = primary?.irradianceFraction ?? 1;
  const rawSunFlux = radScale * primaryFrac * combinedEclipseVis * cloudDirectDamp;

  // Full linear direct sun radiance arriving at the observer
  frame.sunColor.copy(frame.sunRawColor).multiply(frame.sunTransmittance);
  const sunPeak = Math.max(frame.sunColor.r, frame.sunColor.g, frame.sunColor.b);
  if (sunPeak > 1e-5) {
    // Split into normalized chromaticity (for DirectionalLight.color) and scalar intensity
    frame.sunColor.multiplyScalar(1 / sunPeak);
    frame.sunIntensity = rawSunFlux * sunPeak;
  } else {
    frame.sunColor.setRGB(1, 0.55, 0.22);
    frame.sunIntensity = 0;
  }

  // Day / twilight / night regime weights
  const dayRaw = planet
    ? smoothstep(-0.08, 0.24, sunElev) * (0.04 + 0.96 * combinedEclipseVis)
    : 1;
  const twilight = planet
    ? smoothstep(-0.24, -0.04, sunElev) * (1 - smoothstep(0.02, 0.22, sunElev)) * combinedEclipseVis
    : 0;
  const night = planet
    ? clamp(1 - smoothstep(-0.18, 0.05, sunElev) * (0.08 + 0.92 * combinedEclipseVis), 0, 1)
    : 0;
  const sunset = planet
    ? atmoUnit * smoothstep(-0.14, -0.01, sunElev) * (1 - smoothstep(0.06, 0.30, sunElev)) * combinedEclipseVis
    : 0;

  frame.day = dayRaw;
  frame.twilight = twilight;
  frame.night = night;
  frame.sunset = sunset;
  frame.sunVisibility = clamp(sunPeak * combinedEclipseVis, 0, 1);

  // Resolve celestial moonlight / night key
  resolveMoonLight(planet, planets, camPosUniv, frame.worldUp, frame.sunDirectionWorld, frame);
  // Moonlight acts near/on a planetary surface (smoothly fades out in deep space)
  const nearWorld = planet ? smoothstep(0.35, 0.88, frame.proximity) : 0;
  const moonStrength = (frame.hasRealMoon ? 0.24 + 0.16 * frame.moonPhase : 0.22)
    * (1 - frame.overcast * 0.42);
  // Moon/night key seamlessly takes over as direct sun falls below twilight threshold
  const moonGate = smoothstep(-0.01, -0.11, sunElev) + (1 - combinedEclipseVis) * 0.55 * smoothstep(-0.02, 0.15, sunElev);
  frame.moonIntensity = clamp(moonGate, 0, 1) * nearWorld * moonStrength;

  // Unified dominant directional key (for shadow map, ship exterior, weapons, skydive)
  if (frame.sunIntensity >= frame.moonIntensity * 1.05 && frame.sunIntensity > 0.008) {
    frame.keyIsMoon = false;
    frame.keyDirectionWorld.copy(frame.sunDirectionWorld);
    frame.keyColor.copy(frame.sunColor);
    frame.keyIntensity = frame.sunIntensity;
  } else if (frame.moonIntensity > 0.004) {
    frame.keyIsMoon = true;
    frame.keyDirectionWorld.copy(frame.moonDirectionWorld);
    frame.keyColor.copy(frame.moonColor);
    frame.keyIntensity = frame.moonIntensity;
  } else {
    frame.keyIsMoon = false;
    frame.keyDirectionWorld.copy(frame.sunDirectionWorld);
    frame.keyColor.copy(frame.sunColor);
    frame.keyIntensity = frame.sunIntensity;
  }

  // ---- Sky zenith, horizon, shadow tint, and ground bounce ----
  const planetSky = planet?.skyColorLin || planet?.skyColor || _c.setRGB(0.24, 0.50, 0.92);
  const skyDayEnergy = atmoUnit * (0.04 + 0.96 * smoothstep(-0.10, 0.28, sunElev)) * (0.06 + 0.94 * combinedEclipseVis);
  const nightSkyBoost = atmoUnit * (0.35 + 0.65 * nearWorld) * (0.55 + 0.45 * frame.night);

  // Night sky colors: rich velvety midnight sapphire-indigo, subtly tinted by planet chemistry
  frame.nightSkyZenith.setRGB(0.010, 0.020, 0.046).lerp(
    _c2.copy(planetSky).multiplyScalar(0.045), 0.28,
  ).multiplyScalar(0.5 + 0.5 * nearWorld);
  frame.nightSkyHorizon.setRGB(0.026, 0.046, 0.090).lerp(
    _c2.copy(planetSky).multiplyScalar(0.085), 0.32,
  ).multiplyScalar(0.5 + 0.5 * nearWorld);

  // Daytime zenith (deeper saturated Rayleigh sapphire/planet sky)
  frame.skyZenith.copy(planetSky)
    .multiply(_c2.setRGB(0.32, 0.46, 0.78))
    .lerp(_c2.setRGB(0.08, 0.07, 0.20), clamp(sunset * 0.65 + twilight * 0.78, 0, 0.85))
    .multiplyScalar(skyDayEnergy);
  addScaledColor(frame.skyZenith, frame.nightSkyZenith, nightSkyBoost);

  // Anti-solar / general horizon
  frame.skyHorizon.copy(planetSky)
    .lerp(_c2.setRGB(0.88, 0.91, 0.95), 0.28)
    .lerp(_c2.setRGB(0.32, 0.16, 0.26), clamp(sunset * 0.58 + twilight * 0.72, 0, 0.85))
    .multiplyScalar(skyDayEnergy * 1.12);
  addScaledColor(frame.skyHorizon, frame.nightSkyHorizon, nightSkyBoost);

  // Solar-azimuth horizon (blazing warm gold-amber at golden hour, coral-crimson at twilight)
  frame.skyHorizonSun.copy(frame.skyHorizon)
    .lerp(_c2.setRGB(1.18, 0.36, 0.08).multiplyScalar(Math.max(skyDayEnergy, 0.24 * twilight + 0.12)),
      clamp(sunset * 0.88 + twilight * 0.62, 0, 0.92));

  if (frame.overcast > 0.01) {
    const overcastLum = 0.03 + skyDayEnergy * 0.42;
    _c2.setRGB(0.42, 0.47, 0.54).multiplyScalar(overcastLum);
    frame.skyZenith.lerp(_c2, frame.overcast * 0.75);
    frame.skyHorizon.lerp(_c2, frame.overcast * 0.72);
    frame.skyHorizonSun.lerp(_c2, frame.overcast * 0.68);
  }

  // Cool sky-tinted shadow fill (rich blue in daylight, violet-indigo at dusk, silver-indigo at night)
  frame.shadowTint.copy(frame.skyZenith).multiplyScalar(0.62);
  addScaledColor(frame.shadowTint, frame.skyHorizon, 0.38);

  // Ground albedo bounce (lit by actual transmitted sun + sky + moonlight!)
  const directGroundFlux = frame.sunIntensity * Math.max(0, sunElev) * 0.34
    + frame.moonIntensity * 0.26;
  const skyGroundFlux = (frame.skyZenith.r * 0.21 + frame.skyZenith.g * 0.72 + frame.skyZenith.b * 0.07) * 0.65;
  frame.groundBounce.copy(frame.groundAlbedo)
    .multiply(
      _c2.copy(frame.sunColor).multiplyScalar(directGroundFlux * (frame.keyIsMoon ? 0.15 : 1.0))
        .add(_c.copy(frame.shadowTint).multiplyScalar(0.55 + skyGroundFlux * 0.4)),
    );
  // Subtle moonlit ground bounce at night
  if (frame.night > 0.01) {
    addScaledColor(frame.groundBounce, frame.nightSkyHorizon, frame.night * nearWorld * 0.24);
  }

  // Orbital planetshine: sunlit portion of nearby planet reflecting onto the ship's underside
  if (planet && camPosUniv) {
    // litFace: how sunlit the sub-satellite hemisphere of the planet is
    const litFace = smoothstep(-0.22, 0.55, sunElev) * (0.05 + 0.95 * combinedEclipseVis);
    const solidAngle = frame.proximity * frame.proximity;
    const shineGain = solidAngle * litFace * (0.28 + frame.surfaceAlbedoLuma * 0.85);
    frame.planetShine.copy(frame.groundAlbedo)
      .lerp(planetSky, clamp(planet.atmoDensity || 0, 0, 1) * 0.32)
      .multiplyScalar(shineGain);
  } else {
    frame.planetShine.setRGB(0, 0, 0);
  }

  return frame;
}
