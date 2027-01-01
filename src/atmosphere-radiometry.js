import * as THREE from 'three';
import { resolveAtmosphereModel } from './atmosphere-chemistry.js';
import { aerosolLoad } from './atmosphere-pass-webgl.js';
import { levelAir } from './atmosphere-physics.js';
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

// Irradiance where no sun, sky or neighbour reaches.
export const STARLIGHT = 0.026;

const _toBody = new THREE.Vector3();
const _bodyColor = new THREE.Color();
const _white = new THREE.Color(1, 1, 1);

// Share of sunlight below which a body in the sky no longer lights the ground.
const FAINTEST_MOON = 1e-5;

// The body whose sunlit side sends most light to a point: where it stands, and
// its light as a share of the sunlight that falls there. Lambert sphere, with
// its cloud cover. With `up` only bodies over that horizon count. A moon that is drawn farther out
// than it was sown (MOON_APART) lights the night as it would from there.
const apartFrom = (a, b) => (b.parentPlanet === a ? b.orbit?.apart : a.parentPlanet === b ? a.orbit?.apart : 1) ?? 1;
export function brightestNeighbour(planet, bodies, point, sunDirWorld, out, up = null) {
  let best = FAINTEST_MOON;
  out.body = null;
  for (const body of bodies) {
    if (body === planet || !body?.posUniv || body.type === 'artificialHabitat') continue;
    _toBody.copy(body.posUniv).sub(point);
    const distance = Math.max(body.R, _toBody.length());
    const size = Math.min(1, body.R / distance * apartFrom(planet, body));
    if (size * size < best) continue;
    _toBody.multiplyScalar(1 / distance);
    const risen = up ? smoothstep(0.05, 0.3, _toBody.dot(up)) : 1;
    if (risen <= 0) continue;
    const phaseAngle = Math.acos(clamp(-_toBody.dot(sunDirWorld), -1, 1));
    const lit = (Math.sin(phaseAngle) + (Math.PI - phaseAngle) * Math.cos(phaseAngle)) / Math.PI;
    if (body.isGasGiant) _bodyColor.copy(body.skyColorLin).multiplyScalar(0.55);
    else planetMeanAlbedo(body, _bodyColor).lerp(_white, 0.55 * (body.cloudCoverage || 0));
    _bodyColor.multiplyScalar(lit * risen * size * size * 2 / 3);
    const flux = _bodyColor.r * 0.2126 + _bodyColor.g * 0.7152 + _bodyColor.b * 0.0722;
    if (flux <= best) continue;
    best = flux;
    out.body = body;
    out.flux = flux;
    out.lit = lit;
    out.direction.copy(_toBody);
    out.color.copy(_bodyColor);
  }
  return out.body && out;
}
const _moon = { body: null, flux: 0, lit: 0, direction: new THREE.Vector3(), color: new THREE.Color() };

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
export function computeSolarTransmittance(model, altitudeMeters, sunMu, out = new THREE.Color(), haze = 1) {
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
    const path = ds * levelAir(profile.levelPath, (radius * opticalMu + t) / sr);
    tauR += Math.exp(-sh * invR) * path;
    tauM += Math.exp(-sh * invM) * path;
    const oz = 1 - Math.abs(sh - oCenter) * invOHalf;
    if (oz > 0) tauO += oz * path;
  }

  tauM *= haze;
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
  const moon = planet && Array.isArray(planets)
    ? brightestNeighbour(planet, planets, camPosUniv, sunDirWorld, _moon, upWorld) : null;
  frame.moonFlux = moon ? moon.flux : 0;
  if (moon) {
    frame.hasRealMoon = true;
    frame.moonPhase = moon.lit;
    frame.moonDirectionWorld.copy(moon.direction);
    // The eye loses colour at night: silver-blue, with a hint of the body.
    const luma = Math.max(1e-9, moon.color.r * 0.2126 + moon.color.g * 0.7152 + moon.color.b * 0.0722);
    frame.moonColor.setRGB(0.54, 0.72, 1.0).lerp(_c.copy(moon.color).multiplyScalar(0.85 / luma), 0.18);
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
    airOverhead: new THREE.Color(0, 0, 0),    // optical depth of all the air above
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
    moonFlux: 0,
    nightLight: 0.22,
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
    // The clear sky over the observer, from the pass that draws it (a frame old)
    openSky: null,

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
    const vis = smoothstep(planet.R - penumbra * 0.35, planet.R + penumbra * 1.25, perp);
    // Low over the ground the limb is the horizon itself: the shadow comes up as the star
    // goes under. Taken whole from there it put out seven eighths of a sunset in one frame.
    return 1 - (1 - vis) * smoothstep(0, 0.045, -along / rObs);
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
  primaryVis = eclipseVis,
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
    computeSolarTransmittance(model, altitude, sunElev, frame.sunTransmittance, aerosolLoad(planet, altitude));
    // (and how much of it stands overhead, for what is seen through it and not computed there: a world mirrored in water)
    const over = computeSolarTransmittance(model, altitude, 0.4, frame.airOverhead, aerosolLoad(planet, altitude));
    for (const key of ['r', 'g', 'b']) over[key] = -0.45 * Math.log(Math.max(over[key], 1e-4));
  } else if (planet) {
    // Airless body or orbital space: geometric horizon cutoff near surface, umbra in orbit
    const hVis = altitude < planet.R * 0.08
      ? smoothstep(-0.02, 0.03, sunElev)
      : 1;
    frame.sunTransmittance.setRGB(hVis, hVis, hVis); frame.airOverhead.setRGB(0, 0, 0);
  } else {
    frame.sunTransmittance.setRGB(1, 1, 1); frame.airOverhead.setRGB(0, 0, 0);
  }

  // Overcast cloud damping of direct sun
  const cloudDirectDamp = 1 - frame.overcast * 0.52;
  const primaryFrac = primary?.irradianceFraction ?? 1;
  // (eclipseVis never falls to nothing, and is of all the stars together. What the first of them
  // throws straight down does: with that left in, trees stood lit on ground as black as night)
  const rawSunFlux = radScale * primaryFrac * clamp(primaryVis, 0, 1) * selfBodyVis * cloudDirectDamp;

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
  // Moon and stars take over in nautical dusk, as in the air (nightShare in
  // atmosphere-transport-wgsl.js), and only once every sun is that low.
  const highestSun = Math.max(sunElev, frame.openSky?.sunMu ?? -1);
  const darkness = (1 - smoothstep(-0.26, -0.07, highestSun)) ** 2;
  const night = planet ? clamp(1 - (1 - darkness) * (0.08 + 0.92 * eclipseVis), 0, 1) : 0;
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
  // Eyes adapted to the dark read light in ratios. Starlight alone sculpts the
  // ground at 0.22; a full moon adds four fifths to that, and the planet over a
  // moon, a hundred times its light, doubles it again.
  const moonStrength = (0.22 + 0.135 * Math.max(0, Math.log10(Math.max(frame.moonFlux, 1e-9) / FAINTEST_MOON)))
    * (1 - frame.overcast * 0.42);
  frame.nightLight = moonStrength;
  // Moon/night key seamlessly takes over as direct sun falls below twilight threshold
  const moonGate = darkness + (1 - combinedEclipseVis) * 0.55 * smoothstep(-0.02, 0.15, sunElev);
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
  // At noon the colours are the planet's own. Towards dusk they change as the
  // sky that is drawn does (src/atmosphere-sky-light.js), channel by channel.
  const open = frame.openSky;
  const left = open ? null : [0, 0, 0].fill(smoothstep(-0.10, 0.28, sunElev));
  const skyDayEnergy = atmoUnit * (0.06 + 0.94 * (open ? eclipseVis : combinedEclipseVis));
  const nightSkyBoost = atmoUnit * (0.35 + 0.65 * nearWorld) * frame.night;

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
    .multiply(_c2.fromArray(left ?? open.zenith))
    .multiplyScalar(skyDayEnergy);
  addScaledColor(frame.skyZenith, frame.nightSkyZenith, nightSkyBoost);

  // Horizon to the side of the sun, and towards it
  frame.skyHorizon.copy(planetSky)
    .lerp(_c2.setRGB(0.88, 0.91, 0.95), 0.28)
    .multiplyScalar(skyDayEnergy * 1.12);
  frame.skyHorizonSun.copy(frame.skyHorizon).multiply(_c2.fromArray(left ?? open.sunward));
  frame.skyHorizon.multiply(_c2.fromArray(left ?? open.horizon));
  addScaledColor(frame.skyHorizonSun, frame.nightSkyHorizon, nightSkyBoost);
  addScaledColor(frame.skyHorizon, frame.nightSkyHorizon, nightSkyBoost);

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
