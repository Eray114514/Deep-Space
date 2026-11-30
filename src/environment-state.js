import { clamp, smoothstep } from './noise.js';

export function createEnvironmentState() {
  return {
    atmosphere: 0, gameplayAtmosphere: 0, cameraHeight: Infinity, solarElevation: 1,
    directTransmittance: 1, skyIrradiance: 0, opticalDepth: 0,
    aerialPerspective: 0, cloudDensity: 0, underwater: false,
    day: 1, twilight: 0, night: 0, eclipse: 0, sunset: 0,
    surfaceAlbedo: 0.18, proximity: 0, exposure: 1.02,
  };
}

export function updateEnvironmentState(state, {
  cameraHeight = Infinity, atmosphereHeight = 0, atmosphereDensity = 0,
  solarElevation = 1, eclipse = 0, cloudDensity = 0, underwater = false,
  surfaceAlbedo = 0.18, proximity = 0, canopyCover = 0, inUmbra = false,
  dt = 1 / 60,
} = {}) {
  const heightK = atmosphereHeight > 0
    ? clamp(cameraHeight / atmosphereHeight, 0, 1.5) : 1.5;
  // Flight handling may deliberately begin across the broad authored shell,
  // but visible sky radiance follows the physical gas column above the
  // camera. Tying both to atmoHeight made a 90–120 km gameplay envelope paint
  // the entire background blue while the camera was still far above clouds.
  const gameplayAtmosphere = (1 - smoothstep(0.02, 1.08, heightK))
    * atmosphereDensity;
  const altitude = Math.max(0, cameraHeight);
  const rayleighColumn = Math.exp(-altitude / 8000);
  const mieColumn = Math.exp(-altitude / 1200);
  const atmosphere = clamp((rayleighColumn * 0.84 + mieColumn * 0.16)
    * atmosphereDensity, 0, 1.5);
  const tangentBoost = 1 + 3.5 * (1 - Math.abs(clamp(solarElevation, -1, 1)));
  const opticalDepth = atmosphere * tangentBoost;
  const directTransmittance = Math.exp(-opticalDepth * 0.34) * (1 - eclipse * 0.92);
  const day = smoothstep(-0.18, 0.24, solarElevation) * (0.04 + 0.96 * (1 - eclipse));
  const twilight = smoothstep(-0.26, -0.04, solarElevation)
    * (1 - smoothstep(0.02, 0.22, solarElevation)) * (1 - eclipse * 0.85);
  const night = clamp(1 - smoothstep(-0.18, 0.06, solarElevation) * (0.06 + 0.94 * (1 - eclipse)), 0, 1);
  const sunset = atmosphere * (1 - smoothstep(0.08, 0.34, solarElevation))
    * smoothstep(-0.22, -0.03, solarElevation) * (1 - eclipse * 0.85);
  const skyIrradiance = atmosphere * (0.03 + day * 0.97);

  // Calibrated cinema eye adaptation:
  //  - High-albedo worlds & snowfields pull exposure DOWN so highlights keep full relief
  //  - Dense forest canopy lifts exposure gently so dappled understory stays breathable
  //  - Twilight & moonlit night open the iris ONLY when actually inside atmosphere or
  //    planetary umbra (NEVER in sunlit orbit over the night hemisphere, preventing A20 blow-out!)
  //  - Deep space stays crisp around 1.00 so the cosmos remains rich velvet black
  const nearWorld = clamp(proximity, 0, 1);
  const atmoUnit = Math.min(atmosphere, 1);
  const albedoExcess = clamp((surfaceAlbedo - 0.19) / 0.42, -0.22, 1.15);
  const litPlanet = nearWorld * smoothstep(-0.15, 0.28, solarElevation) * (1 - eclipse * 0.8);
  const brightSurfaceTrim = albedoExcess * litPlanet * (0.34 + atmoUnit * 0.16);
  const canopyLift = clamp(canopyCover, 0, 1) * day * atmoUnit * 0.22;
  const goldenLift = sunset * 0.08 + twilight * atmoUnit * 0.20;
  // Gate night dark-adaptation strictly on atmospheric immersion or true orbital umbra
  const darkGate = Math.max(smoothstep(0.05, 0.32, atmoUnit), inUmbra ? 1 : 0)
    * smoothstep(0.32, 0.88, nearWorld);
  const nightAdapt = night * darkGate * (0.24 + atmoUnit * 0.26);
  const underwaterLift = underwater ? 0.12 : 0;

  const targetExposure = clamp(
    1.04 - skyIrradiance * 0.06 - brightSurfaceTrim + canopyLift + goldenLift + nightAdapt + underwaterLift,
    0.56,
    1.56,
  );
  // Faster iris adaptation on large scene transitions / bright scenes, natural dark adaptation
  const speed = Math.abs(targetExposure - state.exposure) > 0.35
    ? 2.8
    : targetExposure > state.exposure ? 1.15 : 1.85;
  const adapt = 1 - Math.exp(-Math.max(0, dt) * speed);

  Object.assign(state, {
    atmosphere, gameplayAtmosphere, cameraHeight, solarElevation, directTransmittance,
    skyIrradiance, opticalDepth, aerialPerspective: 1 - Math.exp(-opticalDepth * 0.22),
    cloudDensity, underwater, day, twilight, night, eclipse, sunset,
    surfaceAlbedo, proximity: nearWorld,
    exposure: state.exposure + (targetExposure - state.exposure) * adapt,
  });
  return state;
}
