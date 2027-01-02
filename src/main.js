import { selectStellarOccluders, SOFT_SHADE } from './stellar-occlusion.js';
// Entry point: renderer, the state machine (space flight → fly-to → landing →
// walking → takeoff → warp), camera-relative rendering (the camera never
// leaves the origin — the universe moves around it, so float precision holds
// from interstellar space down to boot level), and the ambience pass
// (atmosphere, fog, day/night, star dimming).

import { Autopilot, followBody } from './autopilot.js';
import { tallestForm } from './vegetation/tree-form.js';
import { pickedKind } from './vegetation/tree-lanes.js';
import * as THREE from 'three';
import { geometryPages } from './geometry-pages.js';
import { StarSystem, Universe } from './galaxy.js';
import { Departure, dockGuidance, berthToWorld, worldToBerth } from './station/departure.js';
import { berthCourse } from './voyage-berth.js';
import { restBerth, wakeBerth } from './station/berth-buffers.js';
import { portPulseRange } from './station/contact.js';
import { GUN, ShipCannon } from './ship-cannon.js';
import { FILM, homeStay } from './station/home.js';
import { HomeSounds } from './station/home-sounds.js';
import { Opening, Waking } from './station/opening.js';
import { StationArrival, SHIFT_HOURS, TITLE_HOURS } from './station/arrival.js';
import { OPENING_SITE, findPort, nearestPort } from './station/registry.js';
import { closePanel, openPanel } from './panel-motion.js';
import { FleetViewer } from './station/fleet.js';
import { computeBlackHoleBasis } from './black-hole.js';
import { flushChunkQueue, pendingChunks, setGridCells, lodStats, lodStatsReset, setPxPerRad,
  configureTerrainStreaming, setTerrainScreenError } from './quadtree.js';
import { DRIVE } from './flight-drive.js';
import { DriveTeller } from './drive-call.js';
import { GiantOcclusion, giantApproachRange, prepareGiantVolume } from './giant-volume.js';
import { driveClearance, giantCruiseFrame, giantRingFrame } from './giant-environment.js';
import { SpaceControls, WalkControls, keys,
  pulseBurstDistance, waterDropAt } from './controls.js';
import { TerrainFollow } from './flight-terrain-follow.js';
import { PULSE_TIMING, emptyTransitChannels, pulseChannels, pulseChargeFromHold, pulseChargeScaling,
  pulseDisplacement, transitIntensity,
  warpApproachRemaining, warpChannels, warpDepartureTravel, warpPlan } from './transit.js';
import { setStarflowViewport, starflowUniforms } from './starflow.js';
import { Scatter } from './scatter.js';
import { FarFlora } from './farflora.js';
import { raiseTrees } from './vegetation/tree-nursery.js';
import { RockField } from './rock-field.js';
import { PlantField } from './plant-field.js';
import { GpuScatter, GpuFarFlora } from './vegetation/gpu-field.js';
import { feedTextures } from './vegetation/texture-feed.js';
import { updatePlantFootprints } from './vegetation/plant-footprints.js';
import { createSurfaceWarmupScene } from './surface-warmup.js';
import { compileRenderVariant, createCompileCamera } from './render-prewarm.js';
import { compilePrograms } from './program-preparation.js';
import { compileDestinationVariant, compileWorldPublicationVariant, worldPublicationRevision } from './destination-preparation.js';
import { captureWorldPublication } from './world-publication.js';
import { FrameWorkBudget } from './frame-work-budget.js';
import { PresentedFrameStats } from './presented-frame-stats.js';
import { AdaptiveQualityGovernor, FrameGpuTimer } from './adaptive-quality.js';
import { landingDescentProgress, SHIP_LANDING_PROFILE,
  SkyDome, Ship, SHIP_FOREGROUND_LAYER,
  SHIP_INTERIOR_LAYER } from './effects.js';
import { loadShipModel, loadShipProbes } from './halcyon/ship/model.js';
import { loadCabinProp } from './halcyon/ship/cabin-props.js';
import { ShipAudio } from './halcyon/ship/ship-audio.js';
import { ShipView, SHIP_WALK_EYE_HEIGHT, applyOpticalZoomFov } from './ship-view.js';
import { getShipCollisionShape, resolveParkedShipCollision as resolveShipCollision } from './ship-collision.js';
import {
  GEAR_GROUND_Y,
  GEAR_PADS,
  evaluateTripodPad,
  findLandingSite,
  searchLandingSite,
  createLandingSequence,
  createHoverEntrySequence,
  findRecallSite,
  findDropSite,
  createRecallFlyInSequence,
  createAutoDepartSequence,
  createStandAsideSequence,
  createTakeoffSequence,
} from './ship-landing.js';
import { viewOfParked } from './landing-camera.js';
import { crownBase } from './vegetation/tree-strikes.js';
import { LandingWash } from './landing-wash.js';
import { ShipLights } from './ship-lights.js';
import { ShipFloat, evaluateFloatPad, hasFloatableSea, hullSeaLift, seaLiftAt } from './ship-float.js';
import { Spacewalk } from './spacewalk.js';
import { SkydiveController } from './skydive.js';
import { bare, jumpWords } from './skydive/air.js';
import { WEAPON_FOREGROUND_LAYER, SKYDIVE_RIG_LAYER, BODY_SHADE_LAYER } from './render-layers.js';
import {
  FOLIAGE_DAY, FOLIAGE_SUN_DIR, FOLIAGE_SUN_RADIANCE, FOLIAGE_SKY_FILL,
  setWeatherWind, tickShaders,
} from './shaders.js';
import { UI } from './ui.js';
import { NetworkWatch } from './binary-asset.js';
import { installGameShell, enterFullscreen } from './game-shell.js';
import { berthOf, leaveNote, recall, takeNote, whereabouts } from './come-back.js';
import { setLookContext } from './input-remap.js';
import { installGamepad, rumble } from './gamepad.js';
import { pad as padState } from './pad-state.js';
import { readSave, writeSave, restoredGiantPosition, restoredAltitude, SAVES_ENABLED } from './game-save.js';
import { describeSave } from './save-label.js';
import { DISK_FADE_WIDTH, arrivalRadius, frameGiantArrival } from './universe-scale.js';
import { approachObstacles, revealOffset } from './planet-approach.js';
import { ARRIVAL_FACTOR } from './voyage-route.js';
import { voyageChannels } from './voyage-wake.js';
import { createVoyageStars } from './voyage-stars.js';
import { createVoyageVeil } from './voyage-veil.js';
import { WorldCourse } from './world-course.js';
import { WorldSights, stormAhead } from './world-sights.js';
import { holdsShip } from './world-flight.js';
import { coordinateAxis } from './arrival-target.js';
import { trueFall } from './atlas/falls.js';
import { Navigator, etaText } from './voyage-nav.js';
import { celsius, coursePlace, wayPlace, distanceText, groundPlace, landingPlace, skyName, goalWords, starDistanceText, systemPlace, voyagePlace, worldKind, worldPlace } from './hud-readings.js';
import { keyText, onInputDevice } from './key-glyphs.js';
import { gamePrefs, tutorialHintsEnabled } from './game-prefs.js';
import { clamp, lerp, smoothstep } from './noise.js';
import { makeWord } from './names.js';
import { TimeWarp } from './time-warp.js';
import { SkyWatch } from './sky-watch.js';
import { openTo } from './sky-events.js';
import { CelestialClock, TIME_SCALE, eclipseFraction, generateSystemSpec, orbitalPosition, orientationAt, seenStarRadius } from './astronomy.js';
import { VERSION } from './version.js';
import { FlightAudio } from './audio.js';
import { BackgroundMusic } from './music.js';
import { ShipRadio } from './radio.js';
import { ShipRadioUI } from './radio-ui.js';
import { StarMap } from './starmap.js';
import { WalkHud } from './walk-hud.js';
import { WristInGame } from './atlas/in-game.js';
import { FieldCamera } from './field-camera.js';
import { Surveyor, subjectName } from './survey/surveyor.js';
import { falling } from './survey/sight.js';
import { HOME_SYSTEM_ID, lightYearsBetween } from './galaxy-layout.js';
import { Farshore } from './farshore/in-game.js';
import { screenMark } from './screen-mark.js';
import { PICK, Pointing, SkyPickView, groundAlong, inSight } from './sky-pick.js';
import { firstMorning } from './farshore/record.js';
import { office } from './station/dispatch-office.js';
import { wear } from './halcyon/ship/livery.js';
import { Album } from './album.js';
import { AccountPage } from './account/page.js';
import { outline } from './account/keys.js';
import { OpeningHint, SavesPage } from './saves-page.js';
import { saves } from './saves.js';
import { Account } from './account/sync.js';
import { sightOf } from './survey/sight.js';
import { goalName, placeName, wayTo } from './atlas/wrist.js';
import { ChartCard } from './atlas/chart-card.js';
import { Charts } from './atlas/charts.js';
import { Places } from './atlas/places.js';
import { SystemWorlds } from './atlas/system-worlds.js';
import { SpacePortal, lanePortalProfile, lanePortalSize } from './portal/space-portal.js';
import { manualCrossing } from './portal/navigation.js';
import { PortalView } from './portal/portal-view.js';
import { SurfaceWeapons, SURFACE_WEAPONS } from './surface-weapons.js';
import { SurveyUnits } from './surface/robots.js';
import { SurfaceGameplay } from './surface/surface-gameplay.js';
import { buildFragGrenade } from './weapons/weapons-engine.js';
import { ACTIVE_GALAXY_ID, applySystemBodyTuning, getGalaxyConfig, resolveBodyTuning } from './world-config.js';
import { resolveRendererPolicy } from './renderer-policy.js';
import { createGameRenderer, installDeviceRecovery } from './renderer-runtime.js';
import { showGraphicsNotice } from './graphics-notice.js';
import { programsComing, shareThreads } from './webgpu/shader-lease.js';
import { WebGPUFramePipeline, inertPassLog, installUnmigratedMaterialGuard, unmigratedReport } from './webgpu/frame.js';
import { SurfaceShadowGrid } from './surface-shadow-grid.js';
import { airSampleShare } from './atmosphere-quadrature.js';
import { materialBudget } from './webgpu/world/material-budget.js';
import { groundView } from './webgpu/world/ground-pages.js';
import { giantAtlas, SMALL } from './webgpu/world/giant-atlas.js';
import { QUALITY_PROFILES, classifyGpuTier, adaptationPlan, steadyRenderScale, initialScaleStage, graphicsRestartNeeded, chooseAutomaticQuality, isLowPowerGpu, rendererParamsForSettings, resolveGraphicsSettings,
  adaptiveFrameBudgetMs, resolveQualityProfile, resolveSunCascades, resolveIndirectLight, readGraphicsSettings, writeGraphicsSettings } from './graphics-settings.js';
import { createEnvironmentState, updateEnvironmentState } from './environment-state.js';
import {
  createLightingFrame, updateLightingFrame, planetMeanAlbedo, planetSelfShadowVisibility, brightestNeighbour,
} from './atmosphere-radiometry.js';
import { SceneRadianceState } from './scene-radiance.js';
import { waterInteraction } from './water-interaction.js';
import { oceanClockJumped } from './ocean-clock.js';
import { realSecondsAt, weatherHoursAt } from './world-clock.js';
import { surfaceInteraction } from './surface-interaction.js';
import { groundTracks } from './ground-tracks.js';
import { MotorPool } from './rover/rover.js';
import { BoardRun } from './surface/board/run.js';
import { BoardRace } from './surface/race/race.js';
import { Planner } from './surface/race/planner.js';
import { Records } from './surface/race/records.js';
import { RaceShow } from './surface/race/show.js';
import { RaceHud } from './surface/race/race-hud.js';
import { RaceSound } from './surface/race/race-sound.js';
import { regulars } from './surface/race/regulars.js';
import { bikeRace as bikeKit } from './surface/ibex/race-item.js';
import { skiGear } from './surface/ski/gear.js';
import { skiRace as skiKit } from './surface/ski/race-item.js';
import { RaceMeet } from './surface/race/meet.js';
import { IbexRun } from './surface/ibex/run.js';
import { Outings } from './surface/outings.js';
import { treadGround } from './tread-ground.js';
import { SuitPlumes, SuitWash } from './surface/suit-plumes.js';
import { vegetationDisturbance } from './vegetation/disturbance.js';
import { TreeDebris } from './vegetation/tree-debris.js';
import { TreesFelt } from './vegetation/trees-felt.js';
import { RingEncounter } from './ring-encounter.js';
import { EclipseSky } from './eclipse.js';
import { woodCharts } from './vegetation/understorey-light.js';
import { configureSurfaceMaterials, surfaceMaterialStatus } from './surface-materials.js';
import { configureTerrainScans, terrainScans } from './terrain-scan-layers.js';
import { restoreFilm, updateWeatherFilm, weatherFilm, wetBackdrop } from './weather/precipitation.js';
import { WeatherEffects } from './weather-effects.js';
import { rainDrift, weatherClearance } from './weather/wind.js';
import { GlassRain } from './weather/glass-rain.js';
import { orientSkyLight, shapeDaylightFill, outdoorExposureGain } from './webgpu/world/daylight-fill.js';
import { UnderwaterSystem, computeUnderwaterEnvironment } from './underwater.js';
import { atmosphereBody } from './cloud/atmosphere-body.js';
import { ASPECT_OPTIONS, PhotoMode } from './photo-mode.js';
import { composeFlightShot, encodeView, decodeView, viewLink, shotOptics } from './flight-shot.js';
import { cropRect, photoFileName, PHOTO_RADIUS, PHOTO_SPEED } from './photo-camera.js';
import { isChinese, onLanguageChange, say, t, words } from './i18n/index.js';
import { latinName, localName } from './i18n/names.js';

window.deepSpaceBoot?.begun();
// Phones and tablets stop here for good (#mobile-gate in index.html).
if (window.deepSpaceGate) await window.deepSpaceGate;

import { PlanetLife } from './life/index.js';
import { Waterfalls } from './waterfalls/index.js';
import { stirWater } from './water-stir.js';
import { DustDevils } from './dust-devils.js';
import { Fumes } from './fumes.js';
const qs = new URLSearchParams(location.search);
// The materials of trees and grass add a light of the sky from every side to that of
// the hemisphere, as much again: their shaded sides were as light as the lit ones.
const PLANT_SKY = 0.3;
const graphicsSettings = resolveGraphicsSettings({ params: qs });
const rendererPolicy = resolveRendererPolicy(rendererParamsForSettings(graphicsSettings, qs));

// ---- error surface (also read by the headless test harness) ---------------
const errBox = document.getElementById('err');
window.addEventListener('error', (e) => {
  errBox.classList.remove('hidden');
  errBox.textContent += `${e.message} @ ${e.filename}:${e.lineno}\n`;
});

document.body.classList.toggle('debug-hud', qs.get('debug') === '1');
const DEV_SERVER = window.__NMS_DEV_SERVER__ === true;
// The offline driver is supplied by the local capture page only.
const captureDriver = DEV_SERVER && window.__NMS_CAPTURE__;
const IS_LOCAL_HOST = location.hostname === '127.0.0.1'
  || location.hostname === 'localhost'
  || location.hostname === '[::1]'
  || location.hostname === '::1';
const DEV_INFINITE_PULSE = DEV_SERVER
  && IS_LOCAL_HOST
  && window.__NMS_DEV_INFINITE_PULSE__ === true
  && qs.get('infinitePulse') !== '0';
const WORLD_LAB = DEV_SERVER && qs.get('worldlab') === '1';
const GALAXY = getGalaxyConfig(WORLD_LAB ? qs.get('galaxy') || ACTIVE_GALAXY_ID : ACTIVE_GALAXY_ID);
const GALAXY_ID = GALAXY.id;
const CANONICAL_WORLD_SEED = GALAXY.seed;
document.body.classList.toggle('dev-runtime', DEV_SERVER);
let SEED = WORLD_LAB && qs.get('seed') ? qs.get('seed') : CANONICAL_WORLD_SEED;
if (!WORLD_LAB && qs.has('seed')) {
  const canonicalUrl = new URL(location.href);
  canonicalUrl.searchParams.delete('seed');
  history.replaceState(null, '', canonicalUrl);
}
function createUniverse(seed, { deferSecondaryHomeBodies = false } = {}) {
  const initialPlanetIdx = qs.has('planet') ? Math.max(0, Number(qs.get('planet')) || 0) : 0;
  return new Universe(seed, scene, {
    galaxyId: GALAXY_ID,
    blackHoleSystem: GALAXY.blackHoleSystem,
    bodyTuning: (systemId, bodyId) => resolveBodyTuning({
      galaxyId: GALAXY_ID,
      seed,
      systemId,
      bodyId,
      worldLabParams: WORLD_LAB ? qs : null,
    }),
    renderer,
    spaceRadianceResolution: QUALITY_PROFILE.spaceRadianceResolution,
    deferSecondaryHomeBodies,
    initialHomeBodies: initialPlanetIdx + 1,
  });
}
window.NMS_NOLOCK = qs.get('nolock') === '1';
const BUILD_MS = Number(qs.get('buildms')) || 0;
let debugBuildBudgetMs = BUILD_MS;
// ?freeze=1: stop scenery-in-motion (waves, sway, cloud drift) so the seam
// test can pixel-compare static frames — any residual change is LOD activity
const FREEZE = qs.get('freeze') === '1';
document.getElementById('version').textContent = 'v' + VERSION;
console.info(`深空 v${VERSION}`);

// Hybrid Windows devices report a touch screen while the player is using a
// mouse. Pointer Lock follows what was last pressed, not what the hardware has.
let pointerLockInput = true;
window.addEventListener('pointerdown', (event) => {
  pointerLockInput = event.pointerType !== 'touch';
}, true);

// ---- renderer ---------------------------------------------------------------
const rendererOptions = {
  powerPreference: qs.get('gpu') === 'low' ? 'low-power' : 'high-performance',
};
let rendererRuntime;
// (a script that is lost here would look like a graphics card that cannot do it)
await window.deepSpaceBoot?.whole;
try {
  rendererRuntime = await createGameRenderer(rendererPolicy, rendererOptions);
} catch (error) {
  console.error('The game cannot be drawn:', error);
  showGraphicsNotice(error.code, error.message);
  await new Promise(() => {});
}
const renderer = rendererRuntime.renderer;
installUnmigratedMaterialGuard(renderer);
vegetationDisturbance.patches = false;
renderer.debug.checkShaderErrors = qs.get('shaderchecks') === '1';
const actualRendererBackend = rendererRuntime.backend;
const gpuName = rendererRuntime.gpuName;
configureSurfaceMaterials(renderer);
const qualityDisplay = { width: window.innerWidth, height: window.innerHeight, deviceMemory: navigator.deviceMemory };
const measurementKey = 'deep-space.graphics.measured.v1.' + gpuName + '.' + Math.round(Math.log2(window.innerWidth * window.innerHeight * devicePixelRatio ** 2));
try { qualityDisplay.measured = localStorage.getItem(measurementKey); } catch {}
const RECOMMENDED_QUALITY = chooseAutomaticQuality(gpuName, qualityDisplay);
const LOW_POWER_GPU = isLowPowerGpu(gpuName);
const AUTO_LOW_GPU = graphicsSettings.quality === 'auto' && LOW_POWER_GPU;
// Keep the initial device recommendation stable across viewport resizes.
let QUALITY_PROFILE = captureDriver?.profile ?? resolveQualityProfile(graphicsSettings, gpuName, qualityDisplay);
const QUALITY_LOW = QUALITY_PROFILE.id === 'performance';
let stageNearScans = configureTerrainScans(renderer, QUALITY_PROFILE, true);
materialBudget.leafMip = QUALITY_PROFILE.leafMip;
materialBudget.compactWater = QUALITY_PROFILE.waterQuality === 'performance';
materialBudget.compact = QUALITY_PROFILE.surfaceQuality === 'performance' && QUALITY_PROFILE.shadowQuality === 'performance';
groundView.economical = QUALITY_PROFILE.terrainQuality === 'performance';
groundView.atlasSize = QUALITY_PROFILE.groundAtlasSize;
groundView.bareAcross = QUALITY_PROFILE.bareAtlasAcross;
const groundPageBudgets = { performance: 1, balanced: 2, high: 4, ultra: Infinity };
groundView.frameLimit = groundPageBudgets[QUALITY_PROFILE.terrainQuality];
window.deepSpaceRun?.({ quality: QUALITY_PROFILE.id });
// Chunk vertex density is never a performance-tier casualty. The scheduler
// reduces distant screen error and effect ranges while the player's near field
// retains the authored highest LOD.
setGridCells(24);
const streamBudgets = { performance: [2, 0.12], balanced: [4, 0.07], high: [6, 0.04], ultra: [Infinity, 0] };
configureTerrainStreaming(...streamBudgets[QUALITY_PROFILE.id]);
renderer.stationShadowScale = QUALITY_PROFILE.sunCascades.resolution / QUALITY_PROFILES.ultra.sunCascades.resolution;
setTerrainScreenError(QUALITY_PROFILE.terrainScreenError, QUALITY_PROFILE.terrainQuality === 'performance');
// updateStyle=false: style.css owns the canvas box (100% of #app). Letting
// three.js write inline px sizes here would freeze the world at the boot
// viewport and leave black bands after F11 / a window resize.
renderer.setSize(window.innerWidth, window.innerHeight, false);
const MAX_DPR = QUALITY_PROFILE.dprMax;
const DESKTOP_DPR_FLOOR = QUALITY_PROFILE.dprMin;
const useFsr = graphicsSettings.fsr !== 'off', scalesWithPreset = useFsr;
const displayDpr = () => window.devicePixelRatio || 1;
const displayPixels = () => window.innerWidth * window.innerHeight * displayDpr() ** 2;
const startupStage = scalesWithPreset ? initialScaleStage(graphicsSettings, QUALITY_PROFILE, displayPixels()) : 0;
let adaptation = adaptationPlan(graphicsSettings, scalesWithPreset, displayPixels(), QUALITY_PROFILE);
let fsrScale = adaptation.steps[startupStage] ?? adaptation.steps[0];
function computeCeilingDpr(width = window.innerWidth, height = window.innerHeight) {
  if (scalesWithPreset) return Math.min(displayDpr(), 4096 / Math.max(width, height));
  const base = Math.min(Math.max(window.devicePixelRatio || 1, QUALITY_PROFILE.dprTarget), MAX_DPR);
  if (!QUALITY_PROFILE.automatic) return base;
  // Cap automatic pixel budget near native QHD (~3.87M pixels) so HiDPI 2K/4K
  // panels stay sharp without silently multiplying 8 full-screen HDR passes.
  const maxAutoPixels = 2560 * 1440 * 1.05;
  const pixelCap = Math.sqrt(maxAutoPixels / Math.max(1, width * height));
  return clamp(Math.min(base, Math.max(1.0, pixelCap)), DESKTOP_DPR_FLOOR, MAX_DPR);
}
let renderDpr = computeCeilingDpr() * (scalesWithPreset ? fsrScale : 1);
renderer.setPixelRatio(useFsr ? displayDpr() : renderDpr);
// Physical water refraction needs the opaque scene buffer, but sampling it at
// full supersampled DPR would render a second 3200x1800 4x-MSAA scene at
// 1440p Ultra. The quality-profile scale keeps a 1280x720 source while
// wave-normal bicubic filtering hides sub-pixel loss in the refracted floor.
// Water can disable its transmission, but cockpit glass still needs a valid
// shared transmission target. Zero here creates a 0×0 framebuffer for glass.
renderer.transmissionResolutionScale = QUALITY_PROFILE.waterTransmissionScale || 0.5;
renderer.toneMapping = THREE.AgXToneMapping;
renderer.toneMappingExposure = 1.1;
renderer.shadowMap.enabled = true;
// r183 aliases the removed PCFSoft path to PCF on the first shadow render.
// Selecting the effective mode up front keeps prewarmed and live hull shader
// keys identical instead of recompiling every PBR material on Hero start.
renderer.shadowMap.type = THREE.PCFShadowMap;
document.getElementById('app').appendChild(renderer.domElement);
console.info(`Renderer: ${renderer.constructor.name}/${actualRendererBackend}`, gpuName);

// A driver reset, or the machine waking up, can take the graphics device away
// for good. The world is made again by loading the page again; should that not
// hold for long, the player is told instead of going round in circles.
let contextLost = false;
installDeviceRecovery(renderer, (reason) => {
  if (contextLost) return;
  contextLost = true;
  console.error('graphics device lost:', reason);
  if (captureDriver) return;
  const KEY = 'deep-space-device-lost';
  let last = 0;
  try { last = Number(sessionStorage.getItem(KEY)) || 0; sessionStorage.setItem(KEY, String(Date.now())); } catch { /* storage is shut */ }
  // What the driver could not get may be room for the programs it was making.
  const outOfMemory = /E_OUTOFMEMORY|out of memory/i.test(reason);
  try { if (outOfMemory) sessionStorage.setItem('deep-space-one-by-one', '1'); } catch { /* storage is shut */ }
  if (Date.now() - last < 180000) {
    const settings = readGraphicsSettings();
    showGraphicsNotice(outOfMemory ? 'webgpu-memory' : 'webgpu-lost', reason, { light: settings.quality !== 'performance' }).then((choice) => {
      if (choice !== 'light') return;
      writeGraphicsSettings({ ...settings, quality: 'performance', overrides: {} });
      location.reload();
    });
    return;
  }
  const notice = document.getElementById('performance-notice');
  if (notice) { notice.textContent = t('gpu.reloading'); notice.classList.remove('hidden'); }
  leaveNote(here());
  setTimeout(() => location.reload(), 1200);
});

// Release auxiliary WebGL contexts cleanly on tab close / reload so repeated
// refreshes do not accumulate active GPU contexts in Chromium.
window.addEventListener('pagehide', (event) => {
  if (event.persisted) return;
  try { starMap?.dispose?.(); } catch {}
});

const scene = new THREE.Scene();
const shadowOnlyLayers = new THREE.Layers();
const planetLife = new PlanetLife(scene, qs.get('life'));
const waterfalls = qs.get('falls') !== '0' ? new Waterfalls(scene) : null;
const dustDevils = qs.get('devils') !== '0' ? new DustDevils(scene) : null;
const fumes = qs.get('fumes') !== '0' ? new Fumes(scene) : null;
scene.fog = new THREE.FogExp2(0x000000, 0.0);
// The native lens is 62°; the player may widen or narrow it in Settings.
let BASE_FOV = 62;
gamePrefs.subscribe((prefs) => { BASE_FOV = 62 + prefs.display.fov; });
// Inspection only. No input binding or persisted camera preference.
let explorerObserver = null;
const observerTarget = new THREE.Vector3();
const observerForward = new THREE.Vector3();
const observerUp = new THREE.Vector3();
const observerRight = new THREE.Vector3();

function placeExplorerCamera(body, observer) {
  const q = body.root.quaternion;
  const a = body.facing + (observer.azimuth || 0);
  observerUp.set(0, 1, 0).applyQuaternion(q);
  observerForward.set(-Math.sin(a), 0, -Math.cos(a)).applyQuaternion(q);
  observerRight.crossVectors(observerForward, observerUp);
  observerTarget.copy(body.root.position).addScaledVector(observerUp, observer.height ?? 1)
    .addScaledVector(observerForward, observer.offset ?? 0);
  camera.position.copy(observerTarget).addScaledVector(observerForward, -(observer.distance ?? 2.8))
    .addScaledVector(observerRight, observer.side ?? .35).addScaledVector(observerUp, observer.rise ?? .42);
  _mObserver.lookAt(camera.position, observerTarget, observerUp);
  camera.quaternion.setFromRotationMatrix(_mObserver);
}
const _mObserver = new THREE.Matrix4();
const camera = new THREE.PerspectiveCamera(BASE_FOV, window.innerWidth / window.innerHeight, 0.12, 1.2e11);
scene.add(camera);

const ambient = new THREE.AmbientLight(0x506080, 0.09);
const hemi = new THREE.HemisphereLight(0x88aaff, 0x223311, 0);
// Portal renders temporarily hide the live environment lights. This neutral
// space fill exactly matches ambience() outside an atmosphere, so the same
// destination mesh keeps the same light response on both sides of the seam.
const riftPortalAmbient = new THREE.AmbientLight(0x506080, 0.025);
riftPortalAmbient.visible = false;
scene.add(riftPortalAmbient);
// Subtle personal suit work-light at night: illuminates immediate ground at
// the player's boots without floodlighting HALCYON VII or washing out moonlight.
const headlamp = new THREE.PointLight(0xffe6c4, 0, 26, 1.8);
// The beam of that lamp, thrown from just before the face, so that it goes past the hands and the suit.
// (headlamp itself is what spills about whoever wears it)
const headbeam = new THREE.PointLight(0xfff1dd, 0, 160, 1.3);
headbeam.userData.cone = new THREE.Vector3(0, 0, -1); headbeam.userData.half = 1.05;
const BEAM = { light: 240, print: 400 };   // (and no brighter than the picture bears, however far that is opened up)
let lampShare = 0, lampReach = 0;
const _lampWay = new THREE.Vector3(), _lampUp = new THREE.Vector3();
scene.add(ambient, hemi, headlamp, headbeam);

// near a surface the (shadowless) point sun crossfades into this
// shadow-casting directional light that follows the camera
const sunShadow = new THREE.DirectionalLight(0xffffff, 0);
const sunCascades = qs.get('csm') !== '0' ? {
  active: false, ...resolveSunCascades(QUALITY_PROFILE),
  debug: { index: 1, density: 2 }[qs.get('csmdebug')] || 0,
} : null;
if (sunCascades) sunShadow.shadow.cascades = sunCascades;
const surfaceShadowGrid = new SurfaceShadowGrid();
sunShadow.castShadow = true;
// Keep sunShadow permanently visible (with intensity=0 and shadow.autoUpdate=false
// outside surface range) so orbit, approach, low flight and walking share one
// unified world shader program key instead of stalling ~3.5 s on first descent.
sunShadow.visible = true;
sunShadow.shadow.mapSize.set(4, 4);
sunShadow.shadow.autoUpdate = false;
sunShadow.shadow.needsUpdate = true;
sunShadow.shadow.camera.near = 100;
sunShadow.shadow.camera.far = 8500;
sunShadow.shadow.camera.left = sunShadow.shadow.camera.bottom = -QUALITY_PROFILE.shadowDistance;
sunShadow.shadow.camera.right = sunShadow.shadow.camera.top = QUALITY_PROFILE.shadowDistance;
sunShadow.shadow.bias = -0.0002;
sunShadow.shadow.normalBias = 2.0;
scene.add(sunShadow, sunShadow.target);
let shadowBlend = 0;
let activeShadowOctave = 1;
const sunDirCam = new THREE.Vector3(0, 1, 0);
let warmedSurfacePlanet = null;
const warmedApproaches = new WeakSet();
const warmedGlobes = new WeakSet();
const warmedWorlds = new WeakSet();
let worldsWarming = 0;
let surfacePipelinesReady = true;
const surfaceBootstrapMeshes = [];
const surfaceBootstrapGroup = new THREE.Group();
let surfaceBootstrapPending = false;
const surfaceBootstrapTarget = new THREE.RenderTarget(2, 2, { depthBuffer: true });
let surfaceBootstrapStats=null;
let shipPipelinesWarmed = false;
let shipPipelineWarmPending = false;
let postPipelinesWarmPending = false;
let weaponPipelinesWarmPending = false;
let weaponPipelinesWarmed = false;
let walkGameplayWarmPending = false;
let heroTransitionActive = false;
let arrival = null;
let startupWarmStartedAt = performance.now();
const STARTUP_WARM_BUDGET_MS = QUALITY_LOW ? 1800 : 24000;
const STARTUP_SHADER_BUDGET_MS = 24000;
const startupCompile = new AbortController();
// Shader compilation may consume most of the general warm-up deadline on a
// cold browser profile.  Give the visible terrain/water LOD a separate,
// bounded settling window so control is not handed over during a morph.  The
// low tier remains tightly capped to avoid trapping integrated GPUs on the
// loading screen.
const STARTUP_TERRAIN_GRACE_MS = QUALITY_LOW ? 650 : 3500;
let startupPrewarmExpired = false;
// A driver that is still handing programs back is slow, not stuck: what is given
// up on here would be compiled in the middle of the opening shot instead. It
// gives them back in lots, with twenty seconds and more between two of them.
const STARTUP_COMPILE_SILENCE_MS = 40000, STARTUP_COMPILE_LIMIT_MS = 150000;
function startupStillCompiling() {
  const now = performance.now();
  return !QUALITY_LOW && programsComing.count > 0 && now - programsComing.at < STARTUP_COMPILE_SILENCE_MS
    && now - startupWarmStartedAt < STARTUP_COMPILE_LIMIT_MS;
}
function startupTerrainReady() {
  const planet = universe?.system?.planets?.[0];
  if (!planet || planet.isGasGiant) return true;
  const terrain = planet.lod?.debugStats?.();
  const water = planet.waterLod?.debugStats?.() || null;
  // orbitLevelCap is a ceiling, not a minimum: at 1.72R screen-space error
  // naturally settles below orbitLevelCap once pending===0 and activeMorphs===0.
  const settled = (stats, forceMin = 0) => !stats
    || (stats.visibleMaxLevel >= forceMin
      && stats.activeMorphs === 0 && stats.pending === 0);
  return settled(terrain, planet.lod?._forceLevel ?? 0)
    && settled(water, planet.waterLod?._forceLevel ?? 0);
}

function disposeSurfaceBootstrap() {
  for (const mesh of surfaceBootstrapMeshes.splice(0)) {
    mesh.removeFromParent();
    if (mesh.isInstancedMesh) mesh.dispose();
    else mesh.geometry.dispose();
  }
  surfaceBootstrapGroup.removeFromParent();
  surfaceBootstrapTarget.dispose();
}

function releaseStartupPrewarm(reason) {
  if (startupPrewarmExpired) return;
  startupPrewarmExpired = true;
  startupCompile.abort();
  surfaceBootstrapPending = false;
  surfacePipelinesReady = true;
  postPipelinesWarmPending = false;
  weaponPipelinesWarmPending = false;
  walkGameplayWarmPending = false;
  for (const mesh of surfaceBootstrapMeshes) mesh.visible = false;
  surfaceBootstrapStats||={skipped:true,reason,cpuMs:0,calls:0,meshes:surfaceBootstrapMeshes.length};
  disposeSurfaceBootstrap();
  renderer.debug.checkShaderErrors = qs.get('shaderchecks') === '1';
  console.warn(`startup shader prewarm released: ${reason}`);
}

function finishSurfaceBootstrap() {
  if (!surfaceBootstrapPending || contextLost) return;
  if(loadingCleared) {releaseStartupPrewarm('loading mask already released');return;}
  surfaceBootstrapPending = false;
  const savedTarget = renderer.getRenderTarget();
  const savedFace=renderer.getActiveCubeFace(),savedMip=renderer.getActiveMipmapLevel();
  const savedAutoClear = renderer.autoClear;
  const warmup=createSurfaceWarmupScene(scene,surfaceBootstrapGroup,camera,sunShadow);
  const started=performance.now(),calls=renderer.info.render.calls;
  try {
    // All materials and attributes are production representatives; only the
    // warmup light maps and colour target are tiny. Never draw the whole live
    // scene here: that submitted every planet/asset and full-size shadow map.
    for (const mesh of surfaceBootstrapMeshes) mesh.visible = true;
    renderer.autoClear = true;
    renderer.setRenderTarget(surfaceBootstrapTarget);
    renderer.clear(true, true, false);
    renderer.render(warmup.scene, camera);
  } catch (error) {
    console.warn('surface bootstrap render failed', error);
  } finally {
    for (const mesh of surfaceBootstrapMeshes) mesh.visible = false;
    surfaceBootstrapStats={cpuMs:performance.now()-started,
      calls:renderer.info.render.calls-calls,meshes:surfaceBootstrapMeshes.length,
      shadowMapSizes:warmup.lights.filter(l=>l.shadow).map(l=>l.shadow.mapSize.toArray()),
      privateScene:true};
    warmup.dispose();
    renderer.setRenderTarget(savedTarget,savedFace,savedMip);
    renderer.autoClear = savedAutoClear;
  }
  // Ship compilation takes ship.group and the world light list; it never
  // owns these representatives. Do not retain their geometry after warmup.
  disposeSurfaceBootstrap();
  // All startup shaders were checked while the loading mask was active.
  // Querying program logs for every later LOD/GLB variant forces ANGLE to
  // synchronously finish compilation on the flight frame.
  renderer.debug.checkShaderErrors = qs.get('shaderchecks') === '1';
  surfacePipelinesReady = true;
}

// The ground and the sea of every world of the system have programs of their own, and a
// shot that sweeps the sky meets them all. The frame that first draws with one of them
// waits for it, for seconds when it is new to the machine. So compile them as soon as a
// world has ground to show, before the loading screen is lifted if it is still up.
const laid = (lod) => !lod?.roots || lod.roots.every((root) => root.mesh);
function prewarmWorlds() {
  if (QUALITY_LOW || !nodePipeline.prewarm || !universe.system?.built) return;
  for (const world of universe.system.planets) {
    if (warmedWorlds.has(world) || world.isGasGiant || !laid(world.lod) || !laid(world.waterLod)) continue;
    warmedWorlds.add(world);
    worldsWarming++;
    // The full-light variants belong to the cockpit and low approach.
    // The station camera is outside, and never close enough to use them.
    const orbital = Boolean(arrival && !loadingCleared);
    nodePipeline.prepare(() => nodePipeline.prewarm(world.group, camera, { programsOnly: true, orbital }))
      .catch(error => console.warn('world prewarm failed', error))
      .finally(() => { worldsWarming--; });
  }
}

// Whether each world of the system has the programs it is drawn with.
function worldsReady() {
  return QUALITY_LOW || !nodePipeline.prewarm || !worldsWarming
    && universe.system.planets.every((world) => world.isGasGiant || warmedWorlds.has(world));
}

function prewarmSurfacePipelines(planet, extraPlanets = null) {
  // The live vegetation families now exist on this body. Wait for their
  // native color and shadow variants before releasing the scatter warm-up.
  if (loadingCleared && planet && nodePipeline.prewarm) {
    if (surfacePipelinesReady && !warmedApproaches.has(planet)) {
      warmedApproaches.add(planet);
      surfacePipelinesReady = false;
      nodePipeline.prepare(() => nodePipeline.prewarm(planet.group, camera))
        .catch(error => console.warn('surface approach prewarm failed', error))
        .finally(() => { surfacePipelinesReady = true; });
    }
    return;
  }
  // The low tier intentionally skips the expensive asynchronous surface
  // warm-up.  Mark the shared topology as accounted for so the regular frame
  // loop does not start that compile one frame later and recreate the same
  // renderer/program race on integrated GPUs.
  if (QUALITY_LOW) {
    if (planet && !warmedSurfacePlanet) warmedSurfacePlanet = planet;
    renderer.debug.checkShaderErrors = qs.get('shaderchecks') === '1';
    return;
  }
  // Terrain/water/prop shader topology is shared between terrestrial bodies;
  // uniforms and generated textures carry the per-planet variation.  One
  // representative warm-up is therefore enough.  Recompiling when a nearby
  // moon briefly becomes the closest body can overlap the live frame and
  // leave Three.js without a currentProgram while it polls isReady().
  if (!planet || warmedSurfacePlanet) return;
  // Serialize startup scene preparation; readiness itself owns program identities.
  if (!surfacePipelinesReady) return;
  // The private target is a startup-only cache warmer. Once the first playable
  // frame has been released (or its budget expired), later planets compile on
  // demand; re-entering this path would wait on an already-disposed target and
  // could hide surface props forever on a slow adapter.
  if (loadingCleared || startupPrewarmExpired) {
    warmedSurfacePlanet = planet;
    surfacePipelinesReady = true;
    return;
  }
  warmedSurfacePlanet = planet;
  surfacePipelinesReady = false;
  scene.add(surfaceBootstrapGroup);

  const surfaceSources = new Map();
  const candidatePlanets = (extraPlanets?.length ? extraPlanets : [planet])
    .filter((body) => body && !body.isGasGiant && body.group);
  for (const body of candidatePlanets) {
    body.group.traverse((object) => {
      if (!object.isMesh || !object.geometry?.getAttribute?.('aLocal')
        || !object.material) return;
      const attributes = Object.entries(object.geometry.attributes)
        .map(([name, value]) => {
          const stride = value.isInterleavedBufferAttribute ? value.data.stride : value.itemSize;
          return `${name}:${value.itemSize}:${stride}`;
        })
        .sort()
        .join('|');
      const materials = Array.isArray(object.material)
        ? object.material : [object.material];
      for (const material of materials) {
        const topology = typeof material.customProgramCacheKey === 'function'
          ? material.customProgramCacheKey() : material.uuid;
        const key = `${material.type}|${topology}|${attributes}|${object.castShadow ? 1 : 0}|${material.transparent ? 1 : 0}`;
        if (!surfaceSources.has(key)) surfaceSources.set(key, { object, material });
      }
    });
  }
  for (const { object: source, material } of surfaceSources.values()) {
    const geometry = source.geometry.clone();
    // Without it the ground would be compiled in a form no tile is ever drawn in.
    geometry.gridMorph = source.geometry.gridMorph;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.userData.lodMorph = 0;
    mesh.position.set(0, 0, 0);
    mesh.frustumCulled = false;
    mesh.castShadow = source.castShadow || !material.transparent;
    mesh.customDepthMaterial=source.customDepthMaterial;
    mesh.customDistanceMaterial=source.customDistanceMaterial;
    mesh.onBeforeRender=source.onBeforeRender;
    mesh.onBeforeShadow=source.onBeforeShadow;
    mesh.receiveShadow = source.receiveShadow;
    mesh.visible = false;
    surfaceBootstrapGroup.add(mesh);
    surfaceBootstrapMeshes.push(mesh);
  }
  const instancedSources = [
    ...Object.values(scatter.meshes),
    ...(farFlora.meshes || []),
  ];
  for (const source of instancedSources) {
    const mesh = new THREE.InstancedMesh(source.geometry, source.material, 1);
    mesh.setMatrixAt(0, new THREE.Matrix4());
    if (source.instanceColor) mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    mesh.position.set(0, 0, 0);
    mesh.frustumCulled = false;
    mesh.castShadow = source.castShadow;
    mesh.customDepthMaterial=source.customDepthMaterial;
    mesh.customDistanceMaterial=source.customDistanceMaterial;
    mesh.receiveShadow=source.receiveShadow;
    mesh.onBeforeRender=source.onBeforeRender;
    mesh.onBeforeShadow=source.onBeforeShadow;
    mesh.visible = false;
    surfaceBootstrapGroup.add(mesh);
    surfaceBootstrapMeshes.push(mesh);
  }

  // compileAsync gathers programs synchronously, then lets ANGLE finish them
  // through KHR_parallel_shader_compile. Temporarily exposing the real shadow
  // light makes the cached surface variants match the eventual ground pass.
  const signal = startupCompile.signal;
  const compilation = nodePipeline.prepare(() => {
    const lightWasVisible = sunShadow.visible;
    const lightIntensity = sunShadow.intensity;
    const savedTarget = renderer.getRenderTarget();
    const savedFace = renderer.getActiveCubeFace(), savedMip = renderer.getActiveMipmapLevel();
    sunShadow.visible = true;
    sunShadow.intensity = 1e-7;
    try {
      // The private warm draw and the composer use linear offscreen programs.
      // A default-framebuffer compile prepares a different output/tone-map key.
      renderer.setRenderTarget(surfaceBootstrapTarget);
      return compilePrograms(renderer, surfaceBootstrapGroup, camera, scene, {signal});
    } finally {
      renderer.setRenderTarget(savedTarget, savedFace, savedMip);
      sunShadow.visible = lightWasVisible;
      sunShadow.intensity = lightIntensity;
    }
  }, { signal, label: 'startup-surface', isCurrent: () => !startupPrewarmExpired && !loadingCleared });

  // The private render also warms the native depth/distance variants using
  // each representative's production deformation materials and draw hooks.
  compilation.then(() => {
    if (!startupPrewarmExpired) surfaceBootstrapPending = true;
  }).catch((error) => {
    if (startupPrewarmExpired) return;
    surfacePipelinesReady = true;
    disposeSurfaceBootstrap();
    console.warn('surface pipeline prewarm failed', error);
  });
}

// Boarding moves the parked hull and the walker's body into the foreground and
// cabin layers, and shows the hand effects for the first time. Gather their
// programs ahead, so stepping onto the ramp compiles nothing.
function prewarmAboard() {
  if (!ship.heroLoaded || !nodePipeline.prewarm || !foregroundPass) return;
  const foreground = ship.foregroundOnly, layers = [...foregroundPass.layers];
  const body = surfaceGameplay.fpBody, bodyLayer = body?._layer;
  ship.setForegroundOnly(true);
  configureShipForegroundLightingLayers();
  body?.setLayer(ship.separateInterior ? SHIP_INTERIOR_LAYER : SHIP_FOREGROUND_LAYER);
  foregroundPass.setLayers([SHIP_FOREGROUND_LAYER, SHIP_INTERIOR_LAYER]);
  try {
    // Only the hull and the walker's arms changed layer. Traversing the
    // whole scene also compiles every hidden world in cabin lighting.
    const warm = root => nodePipeline.prewarm(root, camera, { programsOnly: true });
    return Promise.all([warm(ship.group), body?.root && warm(body.root)]);
  } finally {
    foregroundPass.setLayers(layers);
    if (bodyLayer !== undefined) body.setLayer(bodyLayer);
    ship.setForegroundOnly(foreground);
  }
}

function prewarmLoadedShipPipelines() {
  if (ship.heroLoadFailed) { shipPipelinesWarmed = true;return; }
  if (!ship.heroLoaded || shipPipelinesWarmed || shipPipelineWarmPending || !surfacePipelinesReady) return;
  if (startupPrewarmExpired) { shipPipelinesWarmed = true;return; }
  shipPipelineWarmPending = true;
  surfacePipelinesReady = false;
  const signal = startupCompile.signal;
  const options = { signal, label: 'startup-ship', isCurrent: () => !startupPrewarmExpired };
  const compileLayer = (layer, buffer) => nodePipeline.prepare(() => {
    // Select the current buffers/light domains after admission, not while a
    // queued job could still be invalidated by resize or a later simulation.
    configureShipForegroundLightingLayers();
    const foreground = ship.foregroundOnly, sunVisible = sunShadow.visible;
    try {
      if (layer === 0) { ship.setForegroundOnly(false);sunShadow.visible = true; }
      return compileRenderVariant(renderer, ship.group, camera, scene, {
        layer, target: nodePipeline.composer[buffer], shadowLight: layer === 0 ? sunShadow : null, signal,
      });
    } finally {
      ship.setForegroundOnly(foreground);
      sunShadow.visible = sunVisible;
    }
  }, options);
  const prepare = async () => {
    await nodePipeline.prepare(() => {
      const textures = new Set();
      ship.group.traverse(object => {
        if (!object.isMesh) return;
        for (const material of [object.material].flat()) {
          for (const slot of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap']) {
            if (material?.[slot]) textures.add(material[slot]);
          }
        }
      });
      for (const texture of textures) renderer.initTexture(texture);
    }, options);
    await compileLayer(SHIP_FOREGROUND_LAYER, 'readBuffer');
    await compileLayer(SHIP_INTERIOR_LAYER, 'readBuffer');
    // Parked hull/interior need the production WORLD light and HDR families too.
    await compileLayer(0, 'writeBuffer');
    await compileLayer(SHIP_INTERIOR_LAYER, 'writeBuffer');
    await nodePipeline.prepare(prewarmAboard, options);
  };
  void prepare().then(() => {
    if (!startupPrewarmExpired) {
      shipPipelinesWarmed = true;
      if (typeof prewarmVoyageWake === 'function') prewarmVoyageWake();
    }
  }).catch(error => {
    if (!startupPrewarmExpired) console.warn('ship pipeline prewarm failed', error);
  }).finally(() => {
    shipPipelineWarmPending = false;
    surfacePipelinesReady = true;
  });
}

function prewarmPostPipelines() {
  const signal = startupCompile.signal;
  const isCurrent = () => !startupPrewarmExpired && !loadingCleared;
  postPipelinesWarmPending = true;
  void nodePipeline.prewarmPostPasses({ signal, isCurrent }).catch((error) => {
    if (!startupPrewarmExpired) console.warn('post-pass prewarm failed', error);
  }).finally(() => {
    postPipelinesWarmPending = false;
  });
}

async function prewarmGameplayPipelines() {
  if (startupPrewarmExpired) return;
  const signal = startupCompile.signal;
  const isCurrent = () => !startupPrewarmExpired && !loadingCleared;
  if (!parallelOpening) prewarmPostPipelines();
  prewarmVoyageWake(isCurrent);
  // Warm sky sprites and star/Milky Way backdrop on all tiers so spool camera
  // turns never link SpriteMaterial or backdrop shaders mid-frame.
  void nodePipeline.prepare(() => {
    const skyObjects = [
      universe.nebulas,
      universe.backdropMesh,
      universe.spaceRadiance?.mesh,
      universe.nearStarsMesh,
      ...(universe.system?.starViews?.map((view) => view.group) || []),
      ...(universe.system?.planets?.map((planet) => planet.atmoMesh) || []),
    ].filter(Boolean);
    if (!skyObjects.length) return;
    const sunVis = sunShadow.visible, sunInt = sunShadow.intensity;
    sunShadow.visible = true;
    sunShadow.intensity = 0;
    try {
      return Promise.all(skyObjects.map((obj) => compileRenderVariant(renderer, obj, camera, scene, {
        layer: 0, target: nodePipeline.composer.readBuffer, shadowLight: sunShadow, signal,
      })));
    } finally {
      sunShadow.visible = sunVis;
      sunShadow.intensity = sunInt;
    }
  }, { signal, label: 'startup-sky', isCurrent }).catch((error) => {
    if (!startupPrewarmExpired) console.warn('sky prewarm failed', error);
  });

  if (parallelOpening) await yieldOpening();
  // A station arrival cannot use a weapon or a parachute. Prepare them
  // as soon as the orbital camera is live, without holding the first draw.
  if (parallelOpening && arrival) {
    const afterTitle = () => {
      if (contextLost || signal.aborted) return;
      if (!loadingCleared) { setTimeout(afterTitle, 150); return; }
      // A cockpit can see even a distant world in full light. Start
      // those variants now, under the same pacing as outdoor gear.
      const world = nodePipeline.world;
      if (world && nodePipeline.indirectLight?.enabled) {
        const previous = world.unhurried;
        world.unhurried = true;
        try {
          // The hall comes first: it is lit in full from its first frame.
          for (const root of [universe.system.homePort?.group, ship.group]) if (root) {
            nodePipeline.prepare(() => nodePipeline.prewarm(root, camera, { programsOnly: true }))
              .catch(error => console.warn('hall prewarm failed', error));
          }
          for (const body of universe.system.planets) {
            if (body.isGasGiant) continue;
            nodePipeline.prepare(() => nodePipeline.prewarm(body.group, camera, { programsOnly: true }))
              .catch(error => console.warn('cockpit world prewarm failed', error));
          }
          nodePipeline.prepare(() => nodePipeline.prewarm(scene, camera, { programsOnly: true }))
            .catch(error => console.warn('scene prewarm failed', error));
        } finally { world.unhurried = previous; }
      }
      void prewarmOutdoor(true);
    };
    afterTitle();
  } else await prewarmOutdoor(false);
  await prewarmWalkAndShip();
}

async function prewarmOutdoor(background) {
  const signal = startupCompile.signal;
  const isCurrent = () => !startupPrewarmExpired && !contextLost && (background || !loadingCleared);
  // Only enumeration touches the live masks. Pace new shader texts once
  // the camera is on screen and restore the old policy before returning.
  const prepare = (work, options) => nodePipeline.prepare(() => {
    const world = nodePipeline.world;
    if (!world || !background) return work();
    const previous = world.unhurried;
    world.unhurried = true;
    try { return work(); } finally { world.unhurried = previous; }
  }, options);
  if (!weaponPipelinesWarmed && !weaponPipelinesWarmPending && surfaceWeapons?.rig) {
    weaponPipelinesWarmPending = true;
    const warmWeapons = async () => {
      if (parallelOpening) await weaponModels;
      if (!isCurrent()) return;
      await prepare(() => {
        if (!parallelOpening) surfaceWeapons.prewarmModels(0, QUALITY_LOW ? 1 : undefined);
        const rigVis = surfaceWeapons.rig.visible;
        const lightVis = surfaceWeapons.lighting?.root?.visible;
        const prevModelVis = surfaceWeapons.models.map((m) => m?.group?.visible ?? false);
        try {
          surfaceWeapons.rig.visible = true;
          for (const m of surfaceWeapons.models) {
            if (m?.group) m.group.visible = true;
          }
          if (surfaceWeapons.lighting?.root) surfaceWeapons.lighting.root.visible = true;
          // Seed the outdoor weapon PMREM probe during startup so entering walk
          // mode on an atmospheric planet never blocks ~600 ms on PMREMGGXConvolution.
          if (!background || !surfaceWeapons.lighting?.skyProbe?.target?.texture) {
            surfaceWeapons.updateLighting(sceneRadiance,
              { day: 1, atmosphere: 1, skyIrradiance: 0.5, sunset: 0 }, new THREE.Vector3(0, 1, 0));
            surfaceWeapons.prepareLighting();
            surfaceWeapons.updateLighting(sceneRadiance, environmentState, new THREE.Vector3(0, 1, 0));
          }
          return compileRenderVariant(renderer, surfaceWeapons.rig, camera, scene, {
            layer: WEAPON_FOREGROUND_LAYER, target: nodePipeline.composer.readBuffer, signal,
          });
        } finally {
          surfaceWeapons.rig.visible = rigVis;
          surfaceWeapons.models.forEach((m, i) => {
            if (m?.group) m.group.visible = prevModelVis[i];
          });
          if (surfaceWeapons.lighting?.root && lightVis !== undefined) surfaceWeapons.lighting.root.visible = lightVis;
        }
      }, { signal, label: 'startup-weapons', isCurrent });
      if (startupPrewarmExpired || loadingCleared) return;
      // Perform one tiny 2x2 HalfFloat draw of the default slot-0 viewmodel
      // through its real foreground viewCamera under the loading mask so
      // ANGLE/D3D11 uploads VBOs/textures and builds RGBA16F PSOs before
      // the player ever steps out of the ship.
      await nodePipeline.prepare(() => {
        const active = surfaceWeapons.models[surfaceWeapons.index];
        if (!active?.group || !surfaceWeapons.viewCamera) return;
        const rigVis = surfaceWeapons.rig.visible;
        const lightVis = surfaceWeapons.lighting?.root?.visible;
        const prevModelVis = surfaceWeapons.models.map((m) => m?.group?.visible ?? false);
        const hiddenWorldRoots = [];
        const savedCulled = [];
        const hideWorldOnly = (list) => {
          if (!list) return;
          for (let i = 0; i < list.length; i++) {
            const child = list[i];
            if (!child.visible) continue;
            if (child.userData?.worldLayerOnly) {
              child.visible = false;
              hiddenWorldRoots.push(child);
            } else if (child.userData?.hasWorldLayerChildren) {
              hideWorldOnly(child.children);
            }
          }
        };
        const target = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, depthBuffer: true });
        const viewCam = surfaceWeapons.viewCamera;
        const oldMask = viewCam.layers.mask;
        const oldTarget = renderer.getRenderTarget();
        const oldFace = renderer.getActiveCubeFace(), oldMip = renderer.getActiveMipmapLevel();
        const oldAutoClear = renderer.autoClear;
        try {
          hideWorldOnly(scene.children);
          surfaceWeapons.rig.visible = true;
          surfaceWeapons.models.forEach((m, i) => {
            if (m?.group) m.group.visible = i === surfaceWeapons.index;
          });
          if (surfaceWeapons.lighting?.root) surfaceWeapons.lighting.root.visible = true;
          active.group.traverse((o) => {
            if (o.isMesh && o.frustumCulled) {
              savedCulled.push(o);
              o.frustumCulled = false;
            }
          });
          renderer.autoClear = true;
          renderer.setRenderTarget(target);
          renderer.clear(true, true, false);
          viewCam.layers.set(WEAPON_FOREGROUND_LAYER);
          renderer.render(scene, viewCam);
        } finally {
          for (const o of savedCulled) o.frustumCulled = true;
          for (const root of hiddenWorldRoots) root.visible = true;
          viewCam.layers.mask = oldMask;
          surfaceWeapons.rig.visible = rigVis;
          surfaceWeapons.models.forEach((m, i) => {
            if (m?.group) m.group.visible = prevModelVis[i];
          });
          if (surfaceWeapons.lighting?.root && lightVis !== undefined) surfaceWeapons.lighting.root.visible = lightVis;
          renderer.setRenderTarget(oldTarget, oldFace, oldMip);
          renderer.autoClear = oldAutoClear;
          target.dispose();
        }
      }, { signal, label: 'startup-weapons-pso', isCurrent });
    };
    void warmWeapons().then(() => {
      if (!startupPrewarmExpired) weaponPipelinesWarmed = true;
    }).catch((error) => {
      if (!startupPrewarmExpired) console.warn('weapon prewarm failed', error);
    }).finally(() => {
      weaponPipelinesWarmPending = false;
    });
  }

  if (parallelOpening) await yieldOpening();
  if (skydiveCtl?.rig?.root) {
    void prepare(() => {
      const rootVis = skydiveCtl.rig.root.visible;
      const canopyVis = skydiveCtl.rig.canopy.visible;
      try {
        skydiveCtl.rig.root.visible = true;
        skydiveCtl.rig.canopy.visible = true;
        // (the second one is of the wing on the ground)
        const first = compileRenderVariant(renderer, skydiveCtl.rig.root, camera, scene, {
          layer: SKYDIVE_RIG_LAYER, target: nodePipeline.composer.readBuffer, signal,
        });
        skydiveCtl.rig.setLayer(0);
        const second = compileRenderVariant(renderer, skydiveCtl.rig.root, camera, scene, {
          layer: 0, target: nodePipeline.composer.readBuffer, signal,
        });
        return Promise.all([first, second]);
      } finally {
        skydiveCtl.rig.setLayer(SKYDIVE_RIG_LAYER);
        skydiveCtl.rig.root.visible = rootVis;
        skydiveCtl.rig.canopy.visible = canopyVis;
      }
    }, { signal, label: 'startup-skydive', isCurrent }).catch(() => {});
  }

}

async function prewarmWalkAndShip() {
  const signal = startupCompile.signal;
  const isCurrent = () => !startupPrewarmExpired && !loadingCleared;
  if (!walkGameplayWarmPending && surfaceGameplay?.campRoot && surveyUnits?.root) {
    walkGameplayWarmPending = true;
    const warmWalkGameplay = async () => {
      await surveyUnits.materials?.prepareAsync?.(['armor_white', 'gunmetal']);
      if (startupPrewarmExpired || loadingCleared) return;
      await nodePipeline.prepare(() => {
        const campVis = surfaceGameplay.campRoot.visible;
        const fpVis = surfaceGameplay.fpBody?.root?.visible;
        const surveyVis = surveyUnits.root.visible;
        const sunVis = sunShadow.visible;
        const sunInt = sunShadow.intensity;
        const hiddenSurveyChildren = [];
        const civVisual = universe.system?.planets?.[0]?.civilizationVisual || null;
        const civVis = civVisual?.visible;
        try {
          // (its furniture is drawn by hand and takes over ten seconds)
          if (surfaceGameplay.campEnabled) {
            surfaceGameplay._ensureCampAssets();
            surfaceGameplay._populateCampDynamicProps();
          }
          if (!surveyUnits.fleet) surveyUnits.ensureFleet();
          if (!surfaceWeapons.lighting?.skyProbe?.target?.texture) {
            const rigVis = surfaceWeapons.rig.visible;
            const lightVis = surfaceWeapons.lighting?.root?.visible;
            try {
              surfaceWeapons.rig.visible = true;
              if (surfaceWeapons.lighting?.root) surfaceWeapons.lighting.root.visible = true;
              surfaceWeapons.updateLighting(sceneRadiance,
                { day: 1, atmosphere: 1, skyIrradiance: 0.5, sunset: 0 }, new THREE.Vector3(0, 1, 0));
              surfaceWeapons.prepareLighting();
              surfaceWeapons.updateLighting(sceneRadiance, environmentState, new THREE.Vector3(0, 1, 0));
            } finally {
              surfaceWeapons.rig.visible = rigVis;
              if (surfaceWeapons.lighting?.root && lightVis !== undefined) surfaceWeapons.lighting.root.visible = lightVis;
            }
          }
          const envTex = surfaceWeapons.lighting?.skyProbe?.target?.texture || null;
          if (envTex) {
            for (const m of surfaceGameplay.envMaterials) m.envMap = envTex;
            for (const m of surveyUnits.envMaterials) m.envMap = envTex;
          }
          surfaceGameplay.campRoot.visible = true;
          if (surfaceGameplay.fpBody?.root) surfaceGameplay.fpBody.root.visible = true;
          surveyUnits.root.traverse((o) => {
            if (!o.visible) { hiddenSurveyChildren.push(o); o.visible = true; }
          });
          if (civVisual) civVisual.visible = true;
          sunShadow.visible = true;
          sunShadow.intensity = 1e-7;
          const targets = [
            surfaceGameplay.campRoot,
            surfaceGameplay.fpBody?.root,
            surveyUnits.root,
            civVisual,
          ].filter(Boolean);
          const tasks = targets.map((obj) => compileRenderVariant(renderer, obj, camera, scene, {
            layer: 0, target: nodePipeline.composer.readBuffer, shadowLight: sunShadow, signal,
          }));
          if (surfaceGameplay.fpBody?.root) {
            const interiorLayer = ship.separateInterior ? SHIP_INTERIOR_LAYER : SHIP_FOREGROUND_LAYER;
            const prevLayer = surfaceGameplay.fpBody._layer;
            configureShipForegroundLightingLayers();
            surfaceGameplay.fpBody.setLayer(interiorLayer);
            try {
              tasks.push(compileRenderVariant(renderer, surfaceGameplay.fpBody.root, camera, scene, {
                layer: interiorLayer, target: nodePipeline.composer.readBuffer, signal,
              }));
            } finally {
              surfaceGameplay.fpBody.setLayer(prevLayer);
            }
          }
          return Promise.all(tasks);
        } finally {
          surfaceGameplay.campRoot.visible = campVis;
          if (surfaceGameplay.fpBody?.root && fpVis !== undefined) surfaceGameplay.fpBody.root.visible = fpVis;
          for (const o of hiddenSurveyChildren) o.visible = false;
          surveyUnits.root.visible = surveyVis;
          if (civVisual && civVis !== undefined) civVisual.visible = civVis;
          sunShadow.visible = sunVis;
          sunShadow.intensity = sunInt;
        }
      }, { signal, label: 'startup-walk-gameplay', isCurrent });
      if (startupPrewarmExpired || loadingCleared) return;
      // compileRenderVariant() only compiles forward shaders; WebGLShadowMap's
      // MeshDepthMaterial variants (notably SkinnedMesh + map for fpBody and
      // survey robots, InstancedMesh debris, and static camp casters) are only
      // created during shadowMap.render(). Warm one representative mesh per
      // unique shadow-depth variant into a 2x2 shadow map under the loading
      // mask so stepping onto the surface never stalls on getProgramParameter.
      await nodePipeline.prepare(() => {
        const shadowGroup = new THREE.Group();
        const seen = new Set();
        const instancedProxies = [];
        const civVisual = universe.system?.planets?.[0]?.civilizationVisual || null;
        const roots = [
          surfaceGameplay.fpBody?.root,
          surfaceGameplay.campRoot,
          surveyUnits.root,
          civVisual,
          ship.heroLoaded ? ship.group : null,
        ].filter(Boolean);
        const shadowKey = (object, material) => {
          const custom = object.customDepthMaterial;
          const customKey = typeof custom?.customProgramCacheKey === 'function'
            ? custom.customProgramCacheKey() : (custom ? custom.uuid : '');
          return [
            object.isSkinnedMesh ? 1 : 0,
            object.isInstancedMesh ? (object.instanceColor ? 2 : 1) : 0,
            material?.map ? 1 : 0,
            material?.alphaMap ? 1 : 0,
            (material?.alphaTest > 0 || material?.alphaToCoverage) ? 1 : 0,
            (material?.displacementMap && material?.displacementScale !== 0) ? 1 : 0,
            material?.shadowSide ?? material?.side ?? 0,
            object.geometry?.attributes?.normal ? 1 : 0,
            object.geometry?.morphAttributes?.position ? 1 : 0,
            customKey,
          ].join(':');
        };
        for (const root of roots) {
          root.traverse((object) => {
            if (!object.isMesh || !object.castShadow || !object.geometry || !object.material) return;
            const mats = Array.isArray(object.material) ? object.material : [object.material];
            const keys = mats.map((m) => shadowKey(object, m));
            if (keys.every((k) => seen.has(k))) return;
            for (const k of keys) seen.add(k);
            let proxy = null;
            if (object.isSkinnedMesh && object.skeleton) {
              proxy = new THREE.SkinnedMesh(object.geometry, object.material);
              proxy.bind(object.skeleton, object.bindMatrix);
            } else if (object.isInstancedMesh) {
              proxy = new THREE.InstancedMesh(object.geometry, object.material, 1);
              proxy.setMatrixAt(0, new THREE.Matrix4());
              if (object.instanceColor) proxy.setColorAt(0, new THREE.Color(1, 1, 1));
              instancedProxies.push(proxy);
            } else {
              proxy = new THREE.Mesh(object.geometry, object.material);
            }
            proxy.position.set(0, 0, 0);
            proxy.castShadow = true;
            proxy.receiveShadow = false;
            proxy.frustumCulled = false;
            if (object.customDepthMaterial) {
              proxy.customDepthMaterial = object.customDepthMaterial;
              proxy.onBeforeShadow = object.onBeforeShadow;
            }
            if (object.customDistanceMaterial) proxy.customDistanceMaterial = object.customDistanceMaterial;
            shadowGroup.add(proxy);
          });
        }
        if (!shadowGroup.children.length) return;
        const target = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, depthBuffer: true });
        const warmup = createSurfaceWarmupScene(scene, shadowGroup, camera, sunShadow);
        const savedTarget = renderer.getRenderTarget();
        const savedFace = renderer.getActiveCubeFace(), savedMip = renderer.getActiveMipmapLevel();
        const savedAutoClear = renderer.autoClear;
        try {
          renderer.autoClear = true;
          renderer.setRenderTarget(target);
          renderer.clear(true, true, false);
          renderer.render(warmup.scene, camera);
        } finally {
          warmup.dispose();
          for (const p of instancedProxies) p.dispose();
          shadowGroup.clear();
          target.dispose();
          renderer.setRenderTarget(savedTarget, savedFace, savedMip);
          renderer.autoClear = savedAutoClear;
        }
      }, { signal, label: 'startup-walk-shadows', isCurrent });
    };
    void warmWalkGameplay().catch((error) => {
      if (!startupPrewarmExpired) console.warn('walk gameplay prewarm failed', error);
    }).finally(() => {
      walkGameplayWarmPending = false;
    });
  }

  // Kick off ANGLE background FXC compilation for all ship pass variants right
  // alongside surface/post/weapon shaders so ship compilation never sits idle
  // behind startup-surface; prewarmLoadedShipPipelines() still runs its live
  // resource/readiness sequence afterwards, hitting warm cached programs.
  if (ship.heroLoaded && !shipPipelinesWarmed && !shipPipelineWarmPending) {
    const shipVariants = [
      [SHIP_FOREGROUND_LAYER, 'readBuffer'],
      [SHIP_INTERIOR_LAYER, 'readBuffer'],
      [0, 'writeBuffer'],
      [SHIP_INTERIOR_LAYER, 'writeBuffer'],
    ];
    for (const [layer, buffer] of shipVariants) {
      if (parallelOpening) await yieldOpening();
      void nodePipeline.prepare(() => {
        configureShipForegroundLightingLayers();
        const foreground = ship.foregroundOnly, sunVisible = sunShadow.visible;
        try {
          if (layer === 0) { ship.setForegroundOnly(false); sunShadow.visible = true; }
          return compileRenderVariant(renderer, ship.group, camera, scene, {
            layer, target: nodePipeline.composer[buffer], shadowLight: layer === 0 ? sunShadow : null, signal,
          });
        } finally {
          ship.setForegroundOnly(foreground);
          sunShadow.visible = sunVisible;
        }
      }, { signal, label: 'startup-ship-parallel', isCurrent }).catch(() => {});
    }
  }
}

// The jets that lift her burn first as she leaves her berth, and nobody waits for them while loading.
let liftJetsAsked = false;
function prewarmLiftJets() {
  if (liftJetsAsked || !loadingCleared || !shipPipelinesWarmed || !nodePipeline.prewarm || !foregroundPass) return;
  liftJetsAsked = true;
  void nodePipeline.prepare(() => {
    const layers = [...foregroundPass.layers];
    foregroundPass.setLayers([...new Set([...layers, SHIP_FOREGROUND_LAYER])]);
    try {
      const ask = mesh => nodePipeline.prewarm(mesh, camera, { programsOnly: true });
      return Promise.all([landingWash.warm(ask), shipLights.warm(ask)]);
    } finally { foregroundPass.setLayers(layers); }
  }, { label: 'lift-jets' }).catch(error => console.warn('lift jet prewarm failed', error));
}

// Drawn on the ship's own layer. Linked while loading, never on the jump.
function prewarmVoyageWake(isCurrent = () => !startupPrewarmExpired) {
  const wake = ship.wake?.mesh;
  if (startupPrewarmExpired || !wake) return;
  const signal = startupCompile.signal;
  void nodePipeline.prepare(() => {
    configureShipForegroundLightingLayers();
    const { visible } = wake, view = createCompileCamera(camera, SHIP_FOREGROUND_LAYER);
    const target = renderer.getRenderTarget();
    const face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
    wake.visible = true;
    try {
      renderer.setRenderTarget(nodePipeline.composer.readBuffer);
      return compilePrograms(renderer, wake, view, scene, { signal });
    } finally {
      renderer.setRenderTarget(target, face, mip);
      wake.visible = visible;
    }
  }, { signal, label: 'voyage-wake', isCurrent }).catch((error) => {
    if (!startupPrewarmExpired) console.warn('voyage wake prewarm failed', error);
  });
}

function configureShipForegroundLightingLayers() {
  // The ship owns a calibrated exterior rig driven by the shared LightingFrame
  // and outdoor/space PMREM. Keeping world ambient, hemi, headlamp, terrain
  // shadow lights or star points on its foreground pass double-lights the hull
  // and makes shadowless sources flood the cabin.
  for (const light of [ambient, hemi, headlamp, headbeam]) {
    light.layers.disable(SHIP_FOREGROUND_LAYER);
    light.layers.disable(SHIP_INTERIOR_LAYER);
  }
  sunShadow.layers.disable(SHIP_FOREGROUND_LAYER);
  sunShadow.layers.disable(SHIP_INTERIOR_LAYER);
  for (const view of universe.system?.starViews || []) {
    view.light.layers.disable(SHIP_FOREGROUND_LAYER);
    view.light.layers.disable(SHIP_INTERIOR_LAYER);
  }
  for (const view of universe.fadingSystem?.starViews || []) {
    view.light.layers.disable(SHIP_FOREGROUND_LAYER);
    view.light.layers.disable(SHIP_INTERIOR_LAYER);
  }
}

// ---- post chain -------------------------------------------
// ?vclouds=0 shows the plain cloud decks instead of the marched clouds.
const CLOUDS_ENABLED = qs.get('vclouds') !== '0';
let effectiveWaterReflectionHz = QUALITY_PROFILE.waterReflectionHz;
let effectiveShadowDistance = QUALITY_PROFILE.shadowDistance;
const MAIN_PIPELINE_OPTIONS = Object.freeze({
  indirectLight: { ...resolveIndirectLight(QUALITY_PROFILE), debug: qs.get('lightdebug'),
    diffuse: qs.get('post')!=='0' && qs.get('ssgi')!=='0', reflections: qs.get('post')!=='0' && qs.get('ssr')!=='0' },
  liteClouds: CLOUDS_ENABLED,
  liteCloudOptions: QUALITY_PROFILE.liteClouds,
  bloomEnabled: qs.get('post') !== '0' && QUALITY_PROFILE.bloom,
  bloomStrength: 0.21,
  bloomRadius: 0.32,
  bloomThreshold: 1.38,
  gtaoEnabled: qs.get('post') !== '0' && qs.get('gtao') !== '0' && QUALITY_PROFILE.ao,
  foregroundLayer: SHIP_FOREGROUND_LAYER,
  interiorLayer: SHIP_INTERIOR_LAYER,
  foregroundMsaa: (QUALITY_LOW || qs.get('fgmsaa') === '0') ? 0 : 4,
  realisticGrade: true,
  starGlare: true,
});
const nodePipeline = new WebGPUFramePipeline(renderer, scene, camera, MAIN_PIPELINE_OPTIONS);
if (useFsr) {
  await nodePipeline.enableFsr(qs.get('fsrdebug'));
  nodePipeline.fsrSharpness = graphicsSettings.sharpness ? graphicsSettings.sharpness / 100 : null;
}
const atmospherePass = nodePipeline.atmospherePass;
atmospherePass.setVisualEnabled(qs.get('atmosphere') !== '0');
const warpDrivePass = nodePipeline.warp;
const foregroundPass = nodePipeline.foregroundPass;
const parkedInteriorPass = nodePipeline.parkedInteriorPass;
const bloomPass = nodePipeline.bloom;
const gradePass_ = nodePipeline.grade;
let usePost = qs.get('post') !== '0';
let riftPortal = null;
let portalView = null;
let pipelineResizePending = false;
let pendingRenderDpr = null;
let pendingViewportResize = false;
function pipelineResourcesBusy() {
  return shipPipelineWarmPending || postPipelinesWarmPending || weaponPipelinesWarmPending
    || heroTransitionActive || !surfacePipelinesReady;
}
function sizePost(force = false) {
  if (!force && pipelineResourcesBusy()) {
    pipelineResizePending = true;
    return false;
  }
  if (pendingRenderDpr !== null) {
    renderDpr = pendingRenderDpr;
    pendingRenderDpr = null;
    pendingViewportResize = true;
  }
  if (scalesWithPreset) renderDpr = Math.min(displayDpr() * fsrScale, 4096 / Math.max(window.innerWidth, window.innerHeight));
  if (pendingViewportResize) {
    pendingViewportResize = false;
    renderer.setPixelRatio(useFsr ? displayDpr() : renderDpr);
    renderer.setSize(window.innerWidth, window.innerHeight, false);
  }
  nodePipeline.setSize(window.innerWidth, window.innerHeight, renderDpr, useFsr ? displayDpr() : renderDpr);
  setStarflowViewport(window.innerWidth * renderDpr, window.innerHeight * renderDpr);
  portalView?.setSize(window.innerWidth, window.innerHeight, renderDpr);
  pipelineResizePending = false;
  return true;
}

sizePost(true);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  // Defer backing-store reallocation until right before a real world draw so
  // resizing never leaves a blank cleared canvas on screen for a frame.
  pendingViewportResize = true;
  pipelineResizePending = true;
  updateStarProj();
});

function setRenderDpr(next, { defer = false } = {}) {
  // The hero ship is a high-frequency foreground asset; dropping below the
  // display's normal desktop scaling makes its wing silhouette visibly stair-
  // stepped even with post AA. Low quality remains an explicit opt-in.
  // Adaptive quality used to drop a 1.5x HiDPI laptop to 0.9 (36% of the
  // native pixels) as soon as a landed view missed 60 fps, which read as a
  // blurry image. Keep resolution, the most visible budget, within a share of
  // the display's native ratio; the other adaptive levers still apply.
  const nativeShare = QUALITY_PROFILE.id === 'ultra' ? 0.8 : QUALITY_LOW ? 0 : 0.7;
  const qualityFloor = Math.max(QUALITY_PROFILE.dprMin, computeCeilingDpr() * nativeShare);
  const qualityCeiling = Math.max(qualityFloor, MAX_DPR);
  const dpr = scalesWithPreset ? Math.min(displayDpr() * fsrScale, 4096 / Math.max(window.innerWidth, window.innerHeight)) : clamp(next, qualityFloor, qualityCeiling);
  if (defer) {
    if (Math.abs(dpr - renderDpr) < 0.04) {
      pendingRenderDpr = null;
      return;
    }
    if (pendingRenderDpr !== null && Math.abs(dpr - pendingRenderDpr) < 0.04) return;
    pendingRenderDpr = dpr;
    pipelineResizePending = true;
    return;
  }
  pendingRenderDpr = null;
  if (Math.abs(dpr - renderDpr) < 0.04) {
    if (pendingViewportResize && !pipelineResourcesBusy()) sizePost();
    return;
  }
  renderDpr = dpr;
  pendingViewportResize = true;
  sizePost();
}

// star sprites need the projection factor to match suns' true angular size;
// the LOD's seam accounting needs the same pixels-per-radian scale
function updateStarProj() {
  const pxPerRad = window.innerHeight / (2 * Math.tan(BASE_FOV * Math.PI / 360));
  setPxPerRad(pxPerRad);
  if (universe.starMaterial) {
    universe.starMaterial.uniforms.uProj.value = pxPerRad;
  }
}

// ---- navigation state -------------------------------------------------------
// nav.pos lives in universe coordinates (JS doubles); the camera itself stays
// at the scene origin and the world is repositioned around it every frame.
const nav = {
  pos: new THREE.Vector3(),
  quat: new THREE.Quaternion(),
  vel: new THREE.Vector3(),
};
let state = 'space';
let departure = null;
let focusPlanet = null;
let nearest = null;
let nearestAlt = Infinity;
const giantTelemetry = {};
const giantWind = new THREE.Vector3();
const giantRadial = new THREE.Vector3();
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let referenceBody = null;
const referenceBodyPos = new THREE.Vector3();
// 上一帧 referenceBody 的本体系朝向，用于低空悬停时把飞船挂靠到行星
// 自转坐标系。referenceBodyFrameValid 在连续跟踪同一颗天体时为真，
// 切换目标的下一帧跳过一次增量以避免方向突变。
const referenceBodyFramePrev = new THREE.Quaternion();
let referenceBodyFrameValid = false;
let frameNo = 0;
let lastBuildFrame = 0;
let loadingCleared = false;
// Displayed loading bar progress (0..1). Only moves forward — driven by
// discrete startup milestones in tickLoading so the bar reflects real
// pipeline readiness instead of an infinite CSS sweep.
let loadingProgress = 0;
let paused = false;
let pointerLockRequest = null;
let timeWarp = null;
let photoEntry = null;
// The lens at the walker's own eye, and whoever keeps what either lens takes (below, by the wrist's map)
let fieldCamera = null, surveyor = null, album = null;
// The board every ship carries a copy of, and where one means to go once the ship flies: { star, bodyId, destination, port, label }
let farshore = null, flightPlan = null;
const screenUp = () => !!radioUI?.isOpen || !!farshore?.isOpen;      // a page lies over the picture, and the game goes on behind it
const _photoCamWorld = new THREE.Vector3();
const _photoCamQuat = new THREE.Quaternion();
let boostVisual = 0;
let pulseVisual = 0;
const PULSE_FUEL_MAX = 140;
const PULSE_FUEL_COST = 18;
let pulseFuel = PULSE_FUEL_MAX;
let pulseActive = false;
// The newest pulse owns the displacement; earlier pulses that were chained
// after their jump keep finishing their release visuals as echoes.
let pulseBurst = null;
const pulseEchoes = [];
let pulseRechargeDelay = 0;
// One transit timeline (pulse and/or warp) drives starflow, the transit pass,
// FOV, the camera kick and the hull light. See transit.js.
const transitChannels = emptyTransitChannels();
let warpTransit = null;
let transitHold = null; // NMS.holdTransit visual lab
const transitAxisWorld = new THREE.Vector3(0, 0, -1);
const transitAxisView = new THREE.Vector3(0, 0, -1);
const transitAxisTarget = new THREE.Vector3(0, 0, -1);
const transitColorA = new THREE.Color(1, 0.92, 0.82);
const transitColorB = new THREE.Color(0.75, 0.85, 1);
const transitHullLight = new THREE.PointLight(0xbcd4ff, 0, 0, 0);
transitHullLight.layers.set(SHIP_FOREGROUND_LAYER);
scene.add(transitHullLight);
const transitHullAmbient = new THREE.HemisphereLight(0x5f86ff, 0x1a2a66, 0);
transitHullAmbient.layers.set(SHIP_FOREGROUND_LAYER);
scene.add(transitHullAmbient);
let weaponVisual = 0;
let weaponTrigger = false;
let starMap = null;
let pendingRoute = null;
let farCrossing = null; // a course to another star, half way there
let warpPreparedSystem = null;
let transferredPreparedDestination = null;
let warpPreparationToken = 0;
let warpCompile = new AbortController();
let warpPreparedWaterWarmState = 'idle';
let warpPreparedWaterWarmPlanet = null;
let warpPreparedWaterWarmMesh = null;
let warpPreparedWaterWarmError = null;
let warpPreparedLodWarmState = 'idle';
let warpPreparedLodWarmPlanet = null;
let warpPreparedLodWarmError = null;
let warpPreparedRiftStructureState = 'idle';
let warpPreparedRiftStructurePromise = null;
let warpPreparedRiftWarmState = 'idle';
let warpPreparedRiftWarmError = null;
let warpRevealBody = null;
let warpRevealCameraOffset = null;
let warpRevealActive = false;
let systemBuildResumeAt = 0;
let deferredSystemBuildActive = false;
let deferredWorldPublication = null;
let lastWorldPublicationSnapshot = null;
const deferredSystemWarmQueue = [];
let riftRoute = null;
let riftPreviewSystem = null;
let retiredRiftSystem = null;
let riftPreviewReady = false;
const INITIAL_ORBIT_FACTOR = 1.72;
// Full-page hero framing. The old 1.3R/0.72rad limb close-up yaws the planet
// almost entirely out of frame (angular radius 50° vs 41° yaw), leaving a
// dark sliver on the WebGL baseline — it read as a black start page. Frame
// like the standard orbit instead: planet owns the right two thirds at full
// brightness, menu owns the left.
const HERO_CLOSE_FACTOR = 1.72;
const HERO_PULLBACK_SECONDS = 2.8;
// Start-page framing: keep the planet's disc centred ~18° right of view so
// the lit side stays clearly visible while the menu owns the left column.
const HERO_YAW = 0.32;
const riftEntranceUniv = new THREE.Vector3();
const riftTargetUniv = new THREE.Vector3();
const riftPreviewOriginUniv = new THREE.Vector3();
const riftOrientation = new THREE.Quaternion();
const riftAssistQuat = new THREE.Quaternion();
let snowAcc = 0;
// Snow coverage at the player's current foot position, refreshed by the walk
// dial pass (~7 Hz). Consumed by the music director to switch to the alpine
// theme on habitable snowfields.
let currentWalkSnowWeight = 0;
// How much of the sun a cloud takes from where the walker stands. The shade
// itself is laid over the picture; what is mirrored in it has to be told.
const cloudBeforeSun = (walker) => cloudBefore(walker, walker.planet?.sunDirLocal);
function cloudBefore({ planet, posLocal }, way) {
  const clouds = nodePipeline.cloudPass;
  if (!way || !clouds?.enabled || clouds.activePlanet !== planet) return 0;
  const rise = _v4.copy(posLocal).normalize().dot(way);
  const over = clouds.weatherSampleAt(_v4.copy(posLocal).addScaledVector(way, 1500 / Math.max(rise, .2)));
  return over ? smoothstep(.35, .70, over.cover) : 0;
}

// ---- world ------------------------------------------------------------------
let scenicVisit = null, visitError = '';
if (location.hash.startsWith('#view=')) {
  try { scenicVisit = decodeView(location.hash); } catch (e) { visitError = e.message; }
}
// What the page before this one left behind, when it was only to be drawn otherwise (come-back.js).
let comingBack = scenicVisit ? null : takeNote();
const SHOW_HERO = !scenicVisit && !comingBack && qs.get('nohero') !== '1' && !window.NMS_NOLOCK;
const stationOpening = SHOW_HERO && !qs.has('scene');
// (the title looks at its world from orbit: the ground close by is prepared behind it)
nodePipeline.highOpening = () => (stationOpening || Boolean(arrival)) && !loadingCleared;
if (!stationOpening && !QUALITY_LOW && stageNearScans) {
  stageNearScans();
  stageNearScans = null;
}
const fixedTime = scenicVisit?.hours ?? comingBack?.hours ?? (qs.has('time') ? Number(qs.get('time')) : null);
// With voyage saves disabled every launch starts a new shift at Tianque.
// The title holds its own hour, and the hangar opens at SHIFT_HOURS, without
// reading or overwriting the previous voyage's clock.
const openingHours = stationOpening && !SAVES_ENABLED ? TITLE_HOURS : null;
const initialHours = Number.isFinite(fixedTime) ? fixedTime : openingHours;
let celestialClock = new CelestialClock(SEED, {
  initialHours,
  persist: initialHours === null,
  frozen: FREEZE || !!scenicVisit,
});
let universe = createUniverse(SEED, { deferSecondaryHomeBodies: true });
// The ship is fetched while the land of the home system is being solved.
const shipAssets = Promise.all([loadShipModel(), loadShipProbes(renderer)]);
shipAssets.catch(() => {});
// Give the compositor and terrain workers a turn even when a busy graphics
// queue is holding up animation frames.
const yieldOpening = () => globalThis.scheduler?.yield?.() ?? new Promise(resolve => setTimeout(resolve, 0));
const parallelOpening = !QUALITY_LOW;
async function buildOpeningRoots() {
  // A single real tile gives the driver the final layout. Start its long
  // compile while the workers still have the other faces and seas to make.
  let ground = stationOpening && universe.system.planets[0]?.lod;
  while (pendingChunks()) {
    if (!flushChunkQueue(12, true)) {
      await new Promise(resolve => setTimeout(resolve, 4));
      continue;
    }
    const tile = ground && ground.roots.find(root => root.mesh)?.mesh;
    if (tile) {
      ground = null;
      nodePipeline.prepare(() => nodePipeline.prewarm(tile, camera, { programsOnly: true }))
        .catch(error => console.warn('opening terrain prewarm failed', error));
    }
    await yieldOpening();
  }
}
window.deepSpaceBoot?.stage?.('loading.terrain', 0.1);
await universe.buildHome({ deferRoots: parallelOpening });
// Reuse the port's latched request at the arrival gate, including its retry
// on a failed transfer. Its download can overlap the home terrain workers.
if (stationOpening) universe.system.homePort?.prepare();
const firstRoots = parallelOpening ? buildOpeningRoots() : null;
// Upload the very same immutable maps before the driver queue fills with
// material programs. GroundPages.attach is idempotent on later compilation.
function primeOpeningGround(planet) {
  planet.terrainMaterial?.userData.wgslWorld?.ground?.attach(renderer.backend.device);
}
if (parallelOpening) for (const planet of universe.system.planets) primeOpeningGround(planet);
universe.timeHours = celestialClock.hours;
universe.system.updateCelestial(celestialClock.hours);
const sceneRadiance = new SceneRadianceState(renderer, scene, universe, {
  enabled: true,
  probeResolution: QUALITY_PROFILE.reflectionProbeResolution,
});
const sceneBuildBudget=new FrameWorkBudget();
const PLANT_STREAM_FLOOR_MS = 0.6;
const gpuVegetation=qs.get('gpuveg')!=='0';
let scatter = new (gpuVegetation ? GpuScatter : Scatter)({
  profile: QUALITY_PROFILE.gpuVegetation,
  grassRadius: QUALITY_PROFILE.grassRadius,
  grassDensity: QUALITY_PROFILE.grassDensity,
  streamBudgetMs: QUALITY_LOW ? 1.15 : 1.8,
});
// far tier: proxy trees to the horizon (?farflora=0 spares SwiftShader tests)
const FARFLORA = qs.get('farflora') !== '0';
let farFlora = new (gpuVegetation ? GpuFarFlora : FarFlora)({
  profile: QUALITY_PROFILE.gpuVegetation,
  cascadeShadows: Boolean(sunCascades),
  density: QUALITY_PROFILE.treeDensity,
  streamBudgetMs: QUALITY_LOW ? 0.85 : 1.25,
});
// (threads grow the trees of the first planet while the rest is being set up)
const warmForestAtBoot = !QUALITY_LOW && !stationOpening;
const homeTrees = warmForestAtBoot && universe.system.planets[0] && !universe.system.planets[0].isGasGiant
  ? raiseTrees(universe.system.planets[0]) : null;
// scanned stones, boulders and crags (?rocks=0 leaves the ground bare)
let rockField = new RockField({ reach: QUALITY_PROFILE.rockReach, growth: QUALITY_PROFILE.closeGrowth, streamBudgetMs: QUALITY_LOW ? 0.6 : 1 });
// scanned ferns, flowers and tussocks (?plants=0 leaves the ground to the grass)
let plantField = new PlantField({ reach: QUALITY_LOW ? 0.6 : 1, growth: QUALITY_PROFILE.closeGrowth, streamBudgetMs: QUALITY_LOW ? 0.5 : 0.9 });
const skyDome = new SkyDome(scene);
const weatherEffects = new WeatherEffects(scene);
const underwaterEffects = new UnderwaterSystem();
scene.add(underwaterEffects.group);
// ?rain=0..1 forces surface rain intensity (captures and rain tuning).
const RAIN_OVERRIDE = qs.has('rain') ? THREE.MathUtils.clamp(Number(qs.get('rain')) || 0, 0, 1) : null;
const glassRain = new GlassRain();
const rainFrame = {
  dt: 0, camera, renderer, origin: new THREE.Vector3(), displacement: new THREE.Vector3(),
  sunDir: new THREE.Vector3(0, 1, 0), sunColor: new THREE.Color(), ambient: new THREE.Color(),
  groundSampler: null,
  rockSampler(side, forward, span, heights) {
    rainBody.worldOffsetToLocal(side, _rainA);
    rainBody.worldOffsetToLocal(forward, _rainB);
    return rockField.rainHeights(rainBody,rainLocal,_rainA,_rainB,span,heights);
  },
};
const RAIN_GAIN = qs.has('rainGain') ? Number(qs.get('rainGain')) || 1 : 1;
const _rainAmbFallback = new THREE.Color(0.4, 0.45, 0.5);
const rainPrevLocal = new THREE.Vector3(), rainLocal = new THREE.Vector3();
const rainUp = new THREE.Vector3(), rainWind = new THREE.Vector3(), rainMotion = new THREE.Vector3();
const _rainA = new THREE.Vector3(), _rainB = new THREE.Vector3(), _rainC = new THREE.Vector3();
let rainPrevBody = null;
let rainBody = null;
// Terrain height under a 7x7 grid around the walker, as local y relative to
// the eye, in the rain's tangent frame. Drives splash placement and lets drops
// stop at the ground instead of falling through it.
function sampleRainGround(side, up, forward, out, span, grid) {
  const p = rainBody;
  if (!p?.height || !p.worldOffsetToLocal) return false;
  const pos = rainLocal, r0 = pos.length();
  const floor = Math.max(p.surfaceRadius(_rainC.copy(pos).normalize()), p.seaRadius || 0);
  if (Math.abs(floor - r0) > 12) return false;
  p.worldOffsetToLocal(side, _rainA);
  p.worldOffsetToLocal(forward, _rainB);
  for (let j = 0; j < grid; j++) {
    for (let i = 0; i < grid; i++) {
      const x = (i / (grid - 1) * 2 - 1) * span, z = (j / (grid - 1) * 2 - 1) * span;
      _rainC.copy(pos).addScaledVector(_rainA, x).addScaledVector(_rainB, z).normalize();
      out[j * grid + i] = Math.max(p.seaRadius || 0, p.R + p.height(_rainC, p.fullMaxFreq)) - r0;
    }
  }
  return true;
}
function prepareRainFrame(dt, body) {
  rainFrame.dt = dt;
  rainFrame.flashScale = gamePrefs.get().game.dimLightning ? 0.13 : 1;
  rainFrame.flashDir ??= new THREE.Vector3();
  if (activeWeather?.flash) {
    const f = activeWeather.flash;
    body.localOffsetToWorld(_rainA.set(f.x,f.y,f.z).multiplyScalar(body.R + (activeWeather.cloudBaseMeters || 1800)),
      rainFrame.flashDir).add(body.posUniv).sub(nav.pos).normalize();
  }
  camera.getWorldPosition(rainFrame.origin);
  rainFrame.displacement.set(0, 0, 0);
  body.worldPositionToLocal(nav.pos, rainLocal);
  if (rainPrevBody !== body) weatherEffects.rainFx.level = 0;
  rainLocal.add(body.worldOffsetToLocal(rainFrame.origin, _rainA));
  if (rainPrevBody === body && dt > 0) {
    _rainA.copy(rainLocal).sub(rainPrevLocal);
    if (_rainA.length() < 3 + dt * 2000) body.localOffsetToWorld(_rainA, rainFrame.displacement);
  }
  rainPrevLocal.copy(rainLocal);
  rainPrevBody = rainBody = body;
  rainFrame.groundSampler = sampleRainGround;
  rainFrame.drips = !envUnderwater && body === nearest && ship.group.position.lengthSq() < 96 * 96;
  rainFrame.leaf = 0;
  if (state === 'walk' && activeWeather?.precipitation > 0.01) {
    _rainC.copy(rainLocal).normalize();
    // The walking collision query already contains the nearby tree roots.
    // Use individual crowns so moving out into a gap opens up the shower.
    if (farFlora.planet === body && farFlora.trunks) {
      for (const tree of farFlora.trunks) {
        const height = (farFlora.trunkSpecies?.[tree.species]?.height || 16) * tree.height;
        _rainA.copy(rainLocal).sub(tree.root);
        const rise = _rainA.dot(tree.up);
        if (rise < 0 || rise > height) continue;
        const radius = clamp(0.24 * height, 0.7, 5.3);
        const distance = _rainA.addScaledVector(tree.up,-rise).length();
        rainFrame.leaf = Math.max(rainFrame.leaf,1 - smoothstep(radius * 0.58,radius,distance));
      }
    } else if (body.biomeAt?.(_rainC,rainLocal.length()-body.R) === 'forest') rainFrame.leaf = 0.42;
  }
  rainFrame.sunDir.copy(body?.sunDirWorld || _up);
  // Open daylight planetary scenes are bright, so raindrops take their ambient
  // from the live fog/sky colour at a higher gain to stay legible.
  const sunUp = THREE.MathUtils.clamp(rainFrame.sunDir.dot(rainUp) * 4 + 0.3, 0, 1);
  rainFrame.sunColor.setRGB(1, 0.93, 0.82).multiplyScalar(RAIN_GAIN * 5 * envDay * sunUp);
  rainFrame.ambient.copy(scene.fog?.color || _rainAmbFallback).multiplyScalar(RAIN_GAIN * 1.4)
    .addScalar(RAIN_GAIN * 0.03);
  return rainFrame;
}
const [shipModel, shipProbes] = await shipAssets;
if (parallelOpening) await yieldOpening();
const ship = new Ship(scene, {
  model: shipModel,
  probes: shipProbes,
  yieldTask: yieldOpening,
  anisotropy: Math.min(16, renderer.getMaxAnisotropy?.()
    ?? renderer.capabilities?.getMaxAnisotropy?.()
    ?? 1),
  renderer,
  radiance: sceneRadiance,
});
await ship.entryReady;
const shipView = new ShipView(ship, camera);
const inFlight = () => state === 'space' || !!shipView.helm;
const flightPose = () => shipView.helm ?? nav;
const dispatchMarker = document.getElementById('dispatch-marker');
const dispatchPoint = new THREE.Vector3();
const berthMarker = document.getElementById('berth-marker');
let berthPromptUntil = 0;
// The port the player is in or closest to. A berth sequence keeps its own
// port until release, so nothing on the deck can hand over to another one.
function currentPort() {
  return departure?.port || arrival?.port || nearestPort(universe.system?.ports, nav.pos);
}
// Radius beyond which no query needs to look at a port's structure.
const portReach = (port) => port.reach ?? 54000;
// Range over which the chase camera lets go of its station composition.
const STATION_FRAMING = [85000, 175000];
function updateBerthMarker(port) {
  berthMarker.hidden = true;
  if (arrival || state !== 'space' || !port || paused || starMap?.isOpen || pulseBurst || riftRoute || ship.debugHidden) return;
  berthToWorld(port, dispatchPoint.set(0, 0, 0), dispatchPoint).sub(nav.pos);
  const distance = dispatchPoint.length();
  if (distance > 140000 || distance < 45) return;
  // Keep sightseeing clear. On return distinguish the far side of the
  // station from a direct approach to the pressure lock.
  const lane = port.bay.approach.range;
  if (distance > lane && shipView.chaseLookActive()) return;
  const behind = worldToBerth(port,nav.pos,_v).z < -100;
  dispatchPoint.sub(camera.position).applyQuaternion(_q.copy(camera.quaternion).invert());
  const facing = -dispatchPoint.z;
  const projection = camera.projectionMatrix.elements;
  const x = dispatchPoint.x*projection[0], y = dispatchPoint.y*projection[5];
  const edge = Math.max(Math.abs(x)/.81,Math.abs(y)/.69);
  const outside = facing <= edge;
  if (outside) {
    // A stopped pilot needs a bearing most when the gate is behind
    // them. Suppress it on departure, resume once they brake or call L.
    if (nav.vel.lengthSq()>300**2 || (distance<lane && nav.vel.lengthSq()>25**2
      && performance.now()>=berthPromptUntil)) return;
    const aft = edge < .035 * distance;
    dispatchPoint.set(aft ? .81 : x/edge, aft ? 0 : y/edge,0);
    berthMarker.style.setProperty('--bearing', (aft ? 0 : Math.atan2(-y,x))+'rad');
  } else dispatchPoint.set(x/facing,y/facing,0);
  berthMarker.classList.toggle('offscreen',outside);
  berthMarker.style.left = (dispatchPoint.x + 1) * 50 + '%';
  berthMarker.style.top = (1 - dispatchPoint.y) * 50 + '%';
  const label = port.bay.id + (behind ? ' ' + t('berth.behind') + '  ·  ' : '  ·  ') +
    (distance < 1000 ? Math.round(distance)+' m' : (distance/1000).toFixed(1)+' km');
  if (berthMarker.textContent!==label) berthMarker.textContent=label;
  berthMarker.hidden = false;
}
const fleet = new FleetViewer({ ship, onClose() {
  clearFlightInput();
  if (!document.hidden && !fleetEscHeld) void requestGameplayPointerLock();
}, paints: {
  worn: () => farshore?.record.look.ship ?? 'works', wear: (id) => farshore?.wear('ship', id),
  can: (livery) => !!farshore?.may(livery),
  why: ({ needs }) => (needs.job ? t('fleet.lockedSandpiper') : t('fleet.locked', { n: needs.standing })),
} });

// Escape also releases the browser's pointer lock. Reacquire only after
// keyup, so the same physical press cannot dismiss both the dialog and play.
let fleetEscHeld = false;
window.addEventListener('keydown', e => {
  if (e.key !== 'Escape' || !(fleet.isOpen || fleetEscHeld)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  fleetEscHeld = true;
  fleet.close();
}, true);
window.addEventListener('keyup', e => {
  if (e.key !== 'Escape' || !fleetEscHeld) return;
  fleetEscHeld = false;
  if (!document.hidden && !paused && !fleet.isOpen && state === 'hangar') void requestGameplayPointerLock();
}, true);
window.addEventListener('blur', () => { fleetEscHeld = false; });

function jumpOnDeck() {
  if (!arrival && !paused && !fleet.isOpen && departure.jump()) surfaceGameplay.onWalkJump();
}

function openDispatch() {
  if (arrival || paused || fleet.isOpen || screenUp() || state !== 'hangar' || !departure.atDispatch()) return;
  departure.velocity.setScalar(0); farshore.open('work');
}
// The bed to get out of, the lift to be sent for: true if there was something.
function useHome() {
  if (state !== 'hangar' || arrival || paused || fleet.isOpen || screenUp() || homeNight) return false;
  const offer = departure.offer(); if (!offer) return false; offer.do(departure); return true;
}
function dockRamp() {
  shipView.toggleRamp(departure.bodyPos);
}
function openShipFile() {
  clearFlightInput();
  dispatchMarker.hidden = true;
  fleet.open(departure.port);
  if (document.pointerLockElement) document.exitPointerLock();
}

function updateDispatchMarker() {
  dispatchMarker.hidden = true;
  // Keep the marker just above the physical bezel, in the berth's frame.
  if (state !== 'hangar' || arrival || paused || !departure.dispatchBearing(dispatchPoint)) return;
  dispatchPoint.applyQuaternion(_q.copy(camera.quaternion).invert());
  if (dispatchPoint.z >= 0) return;
  dispatchPoint.applyMatrix4(camera.projectionMatrix);
  if (Math.abs(dispatchPoint.x) > .91 || Math.abs(dispatchPoint.y) > .85) return;
  dispatchMarker.style.left = (dispatchPoint.x + 1) * 50 + '%';
  dispatchMarker.style.top = (1 - dispatchPoint.y) * 50 + '%';
  dispatchMarker.hidden = false;
}
shipView.onHint = (text) => { if (!paused && !starMap?.isOpen) ui.setHint(text, true); };
shipView.onStep = (info) => audio.cabinStep(info);
const skydiveCtl = new SkydiveController(renderer.domElement, scene, {
  onLoad: () => audio.cue('chute-load'),
  onBeat: (name, loud) => { if (name === 'open') audio.cue('chute-open'); else audio.jumpWind?.beat(name, loud); },
  onAadWarning: () => audio.cue('aad-warn'),
  onTrunk: (speed) => rumble(Math.min(1, .25 + speed / 14), 160, .6),
  strikes: vegetationDisturbance.trees,
  onBurn: () => surfaceGameplay.onSuitKick(),
  onLand: ({ planet, posLocal, viewDir, carryHoriz, impact = 0.5, water, bare: onJets }) => {
    if (onJets) surfaceGameplay.onWalkLand(impact); else audio.cue(water ? 'water-splash' : 'chute-land');
    walkCtl.enter(planet, posLocal, viewDir);
    walkCtl.hSpeed.copy(carryHoriz);
    walkCtl.grounded = !water;
    walkCtl.absorbLanding(water ? impact * 0.4 : impact);
    planet.localPositionToWorld(walkCtl.posLocal, nav.pos);
    nav.quat.copy(planet.frameOrientation).multiply(walkCtl.quat);
    setState('walk');
  },
});
riftPortal = new SpacePortal(lanePortalProfile());
const voyageVeil = createVoyageVeil(scene);
voyageVeil.steps = { performance: 14, balanced: 22, ultra: 38 }[QUALITY_PROFILE.id] || 30;
const voyageStars = createVoyageStars(scene);
voyageStars.steps = { performance: 32, balanced: 52, ultra: 76 }[QUALITY_PROFILE.id] || 60;
nodePipeline.setVoyageShell(ship.wake.shell);
nodePipeline.setEntryPlasma?.(ship.plasma);
if (parallelOpening) {
  await yieldOpening();
  prewarmPostPipelines();
  await yieldOpening();
}
// Assemble the contact grids while the loading screen is still up. The
// first walk, splash or shower near the hull otherwise scans every triangle.
if (ship.ext?.hull) getShipCollisionShape(ship);
const veilSuns = [];
portalView = new PortalView({
  mainCamera: camera,
  // Full resolution: at the crossing the two views trade their cloud
  // reconstruction buffers, which only works when both are the same size.
  resolutionScale: 1,
  createPipeline: (viewCamera) => {
    // Same production chain and quality as the main view.
    const pipeline = new WebGPUFramePipeline(renderer, scene, viewCamera,
      { ...MAIN_PIPELINE_OPTIONS, gtaoEnabled: false });
    if (pipeline.cloudPass && nodePipeline.cloudPass) {
      pipeline.cloudPass.setQuality({
        scale: nodePipeline.cloudPass.scale,
        baseScale: nodePipeline.cloudPass.baseScale,
      });
    }
    return pipeline;
  },
});
portalView.setSize(window.innerWidth, window.innerHeight, renderDpr);
const audio = new FlightAudio();
const homeSounds = new HomeSounds(audio), waking = new Waking();
nodePipeline.setWaking?.(waking);
const shipAudio = new ShipAudio(audio);
const music = new BackgroundMusic();
const radio = new ShipRadio();
radio.subscribe(() => {
  music.setExternalOverride(radio.isOverridingBgm());
});
// Unlock the shared AudioContext on first user gesture, then bind the music
// and radio buses to the same context (avoids opening extra AudioContexts).
function unlockAudio() {
  audio.unlock();
  if (audio.ctx && !music.ready) music.attach(audio.ctx);
  if (audio.ctx && !radio.ready) radio.attach(audio.ctx);
}
// ARGALI and its hoist (?rover=0 leaves them in orbit)
let motorPool = null, boardRun = null, skiRun = null, bikeRun = null, boardRace = null, skiRace = null, bikeRace = null, raceHud = null, raceMeet = null;
/** Of what is ridden in the open, the one that somebody is on, or on the way to. */
const astride = () => (bikeRun?.stage ? bikeRun : skiRun?.stage ? skiRun : boardRun);
/** And the races that are had on it. */
const racing = () => (bikeRun?.stage ? bikeRace : skiRun?.stage ? skiRace : boardRace);
// All that is sent down for whoever walks, and ridden: what is asked of any of them is asked here (surface/outings.js)
const outings = new Outings();
const surfaceWeapons = new SurfaceWeapons(scene, camera, renderer.domElement, {
  cascadeShadows: Boolean(sunCascades),
  worldFill: { hemi, ambient },
  canUse: () => state === 'walk' && !paused && !starMap?.isOpen && !outings.aboard && !outings.picking && !fieldCamera?.active
    && (document.pointerLockElement === renderer.domElement || window.NMS_NOLOCK),
  // gunshot, reload foley and dry click are procedural synthesized sounds
  onEvent: (type, data, def) => audio.weaponEvent(type, data, def),
  renderer,
});
// Build the viewmodels while trees and roots are still in workers. Their
// canvas readbacks would otherwise wait behind all the world uploads.
const weaponModels = parallelOpening ? surfaceWeapons.prepareModels(yieldOpening) : null;
weaponModels?.catch(() => {}); // warmWeapons reports failures after setup.
// HALCYON survey units (quadruped dog and drone, patrol-only) share the
// surface procedural material library; prewarmed in idle time (below).
const surveyUnits = new SurveyUnits({
  scene,
  materials: surfaceWeapons.materials,
  getSfx: () => (audio.ready ? audio.sfx : null),
  getEnvironment: () => ({
    texture: surfaceWeapons.lighting.environmentTexture || surfaceWeapons.lighting.skyProbe?.target?.texture,
    intensity: surfaceWeapons.lighting.reflectionScale ?? 1,
  }),
});
const surfaceGameplay = new SurfaceGameplay({
  scene,
  camera,
  onCampFootprint: gpuVegetation ? updatePlantFootprints : null,
  materials: surfaceWeapons.materials,
  getAudio: () => audio,
  getEnvironment: () => ({
    texture: surfaceWeapons.lighting.environmentTexture || surfaceWeapons.lighting.skyProbe?.target?.texture,
    intensity: surfaceWeapons.lighting.reflectionScale ?? 1,
  }),
  grenadeFactory: () => buildFragGrenade(),
});
surfaceWeapons.shotResolver = (eye, dir, def) => surfaceGameplay.resolveShot(eye, dir, {
  planet: walkCtl.planet || nearest,
  navPos: nav.pos,
  surveyUnits,
  damage: def?.damage ?? 28,
  impulse: def?.impulse ?? 6,
  maxRange: 180,
});
surfaceWeapons.onGrenade = () => surfaceGameplay.throwGrenade({
  planet: walkCtl.planet || nearest,
  navPos: nav.pos,
  eyeWorld: camera.getWorldPosition(new THREE.Vector3()),
  dirWorld: camera.getWorldDirection(new THREE.Vector3()),
  playerVelLocal: walkCtl.hSpeed,
});
// Build the robots in idle time after startup on hardware GPUs so the first
// landing does not stall.
{
  const scheduleSurveyPrewarm = (delayMs = 8000) => {
    setTimeout(() => {
      if (surveyUnits.fleet || surveyUnits.prewarming) return;
      const busy = () => !loadingCleared || paused || starMap?.isOpen || pendingRoute
        || !inFlight() || transitHoldsQuality() || deferredSystemBuildActive;
      if (busy()) {
        scheduleSurveyPrewarm(2500);
        return;
      }
      const run = () => {
        if (busy()) {
          scheduleSurveyPrewarm(2500);
          return;
        }
        void surveyUnits.prewarm({
          renderer,
          camera,
          scene,
          target: nodePipeline.composer?.readBuffer || null,
          prepare: (work) => nodePipeline.prepare(work, {
            label: 'survey-robots',
            isCurrent: () => !busy(),
          }),
        });
      };
      if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 4000 }); else run();
    }, delayMs);
  };
  scheduleSurveyPrewarm(8000);
}
// Hands and optics sit closer than the world camera's 0.12 m near plane, so
// the weapon layer renders through the rig's own view camera.
foregroundPass.setLayerCamera(WEAPON_FOREGROUND_LAYER, surfaceWeapons.viewCamera);
// The jump rig is a viewmodel too: cap its horizontal field of view so a 21:9
// window shows the same sleeves and gloves as 16:9 instead of stretching them,
// and let it come closer than the world near plane.
const SKYDIVE_RIG_MAX_HFOV = 96 * Math.PI / 180;
const skydiveViewCamera = new THREE.PerspectiveCamera(BASE_FOV, camera.aspect, 0.01, 60);
skydiveViewCamera.name = 'skydive-rig-view-camera';
camera.add(skydiveViewCamera);
foregroundPass.setLayerCamera(SKYDIVE_RIG_LAYER, skydiveViewCamera);
function syncSkydiveViewCamera() {
  const aspect = camera.aspect;
  const cap = 2 * Math.atan(Math.tan(SKYDIVE_RIG_MAX_HFOV / 2) / aspect) * 180 / Math.PI;
  const fov = (explorerObserver || photoMode.active) ? camera.fov : Math.min(camera.fov, cap);
  if (skydiveViewCamera.fov !== fov || skydiveViewCamera.aspect !== aspect) {
    skydiveViewCamera.fov = fov;
    skydiveViewCamera.aspect = aspect;
    skydiveViewCamera.updateProjectionMatrix();
  }
}
let warpIntensity = 0;
let envInAtmo = 0;       // exported by the ambience pass for audio/effects
let envDay = 1;
let forestCover = 0;
let activeWeather = null;
let weatherHeight = Infinity;
let envUnderwater = false;
let envSubDepth = 0;
let underwaterPlanetKey = null;
let devHeadlampEnabled = true;
// The lamp on the walker's head. By itself it comes on only where the night is black, with no
// moon up that is worth the name; whoever switches it has their way until the next day.
let lampWanted = null, lampLit = 0, blackNight = false;
const lampOn = () => lampWanted ?? blackNight;
function switchLamp() {
  if (outings.aboard && !astride()?.aboard || walkCtl.swimming) return;
  lampWanted = !lampOn(); walkHud.calls.use('lamp'); audio.sfx?.play?.('rover_hook', { gain: .16, pitch: 2.3 });
}
const environmentState = createEnvironmentState();
const lightingFrame = createLightingFrame();
if (nodePipeline.indirectLight) nodePipeline.indirectLight.lightingFrame = lightingFrame;
const _albedoTmp = new THREE.Color();
const _foliageRadTmp = new THREE.Color();
const prevNavPos = new THREE.Vector3();
const _velActual = new THREE.Vector3();

// ---- temps ------------------------------------------------------------------
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _shipUp = new THREE.Vector3();
const _shipFwd = new THREE.Vector3();
const _shipRight = new THREE.Vector3();
const _ex4 = new THREE.Vector4();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _v5 = new THREE.Vector3();
const _up = new THREE.Vector3();
const flightStepStart = new THREE.Vector3();
const flightPath = new THREE.Vector3();
let hazardCheck = 0;
let structureAhead = false;

const flightProbeWorld = new THREE.Vector3();
const flightProbeLocal = new THREE.Vector3();
// Low-level terrain following (cushion, pitch assist, speed ceiling) and how
// often the swept clamp below still had to catch the camera.
const terrainFollow = new TerrainFollow();
// A hull parked on open water rides the swell (ship-float.js).
const shipFloat = new ShipFloat();
// Lowest the flight camera may ride above open water (metres).
const FLIGHT_EYE_OVER_WATER = 1.6;
// Live sea surface above the mean sea radius under the flying hull, sampled
// once a frame by updateWaterInteraction.
let flightSeaLift = 0;

// Radius of the liquid surface a flying hull may not pass, or null over a dry
// world. Water carries the hull; lava and ice only stop it.
function flightLiquidRadius(planet) {
  if (!planet?.hasLiquid || !Number.isFinite(planet.seaRadius) || !(planet.seaRadius > 0)) return null;
  return planet.seaRadius + (hasFloatableSea(planet) ? flightSeaLift : 0);
}

function setShipAfloat(planet, landing) {
  ship.afloat = Boolean(landing?.afloat);
  if (ship.afloat) shipFloat.begin(planet, landing.padLocal, landing.parkedLocalQuat);
  else shipFloat.end();
}

function clearShipAfloat() {
  ship.afloat = false;
  shipFloat.end();
}

// The parked pose of a floating hull is rewritten in place each frame. A
// scripted landing or recall aims at that same pose, so while one runs only
// its height follows the sea; a liftoff owns the hull outright.
function updateShipFloat(dt) {
  if (!ship.afloat) return;
  if (!ship.parkedLocal || !ship.parkedLocalQuat || ship.parkedPlanet !== shipFloat.planet
    || ship.hoverMode || ship.orbitalStandby) {
    clearShipAfloat();
    return;
  }
  if (state === 'takeoff') return;
  shipFloat.update(dt, ship, { heaveOnly: state === 'landing' || recallInFlight || Boolean(ship.landingPose) });
}

function shipWaterSplash(planet, shipLocal, strength = 1) {
  if (!hasFloatableSea(planet) || !shipLocal) return;
  waterInteraction.setPlanet(planet.seed);
  waterInteraction.inject(
    new THREE.Vector3().copy(shipLocal).normalize().multiplyScalar(planet.seaRadius),
    { strength: 1.7 * strength, speed: 8.8, foam: 1.25 * strength, kind: 'impact' });
}
let flightTerrainContacts = 0;
let terrainFollowEnabled = true;   // dev A/B switch: NMS.setTerrainFollow(false)
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _sky = new THREE.Color();
const _c2 = new THREE.Color();
const _zenithMul = new THREE.Color(0.3, 0.42, 0.78);
const _horC = new THREE.Color();
const _cloudCol = new THREE.Color();
const _warmA = new THREE.Color();
const _warmB = new THREE.Color();
let envSunset = 0;
let skyOvercast = 0;
let sunShaftDebug = { reason: 'not-updated', strength: 0 };
let envEclipse = 0;

function lookQuatAt(fromUniv, targetUniv, out, upHint) {
  _m.lookAt(fromUniv, targetUniv, upHint || _v3.set(0, 1, 0));
  return out.setFromRotationMatrix(_m);
}

// quaternion standing on `up`, looking along the horizon toward fwdHint
function horizonQuat(up, fwdHint, out) {
  _v.copy(fwdHint).projectOnPlane(up);
  if (_v.lengthSq() < 1e-4) _v.set(up.y, up.z, -up.x).projectOnPlane(up);
  _v.normalize();
  _v2.crossVectors(_v, up).normalize();        // right
  _v3.crossVectors(_v2, _v);                   // cam up
  _m.makeBasis(_v2, _v3, _v.negate());
  return out.setFromRotationMatrix(_m);
}

// ---- tweens -----------------------------------------------------------------
const tweens = [];
function addTween(dur, fn, onDone, { realTime = false, timeLimit = null, rate = null } = {}) {
  const tween = {
    t: 0,
    dur,
    fn,
    onDone,
    realTime,
    timeLimit,
    rate,
    startedAt: realTime ? performance.now() : 0,
  };
  tweens.push(tween);
  return () => {
    const index = tweens.indexOf(tween);
    if (index < 0) return false;
    tweens.splice(index, 1);
    return true;
  };
}
function stepTweens(dt) {
  const now = performance.now();
  for (let i = tweens.length - 1; i >= 0; i--) {
    const tw = tweens[i];
    tw.t = tw.realTime ? (now - tw.startedAt) / 1000 : tw.t + dt * (tw.rate ? tw.rate(dt) : 1);
    if (tw.timeLimit) tw.t = Math.min(tw.t, tw.timeLimit());
    const k = clamp(tw.t / tw.dur, 0, 1);
    tw.fn(k);
    if (k >= 1) {
      tweens.splice(i, 1);
      if (tw.onDone) tw.onDone(Math.max(0, tw.t - tw.dur));
    }
  }
}
const easeInOut = (t) => t * t * (3 - 2 * t);

// ---- controls -----------------------------------------------------------------
const voyageStep = new THREE.Vector3();
const spaceCtl = new SpaceControls(renderer.domElement, nav);
const autopilot = new Autopilot();
let standAfterPulse = false;
const pilotLocal = new THREE.Vector3();
const pilotEnv = {
  body: null, obstacles: [], canopy: 0,
  ground(direction) {
    nearest.worldOffsetToLocal(direction, pilotLocal);
    return Math.max(nearest.surfaceRadius(pilotLocal), nearest.hasLiquid ? nearest.seaRadius : -Infinity);
  },
};
// A course picked on the map, and the voyage that follows it.
const voyageWorld = {
  system: null,
  scale: celestialClock.scale,
  hours: () => celestialClock.hours,
  stars: () => universe.allStars(),
  speed: () => spaceCtl.speed,
  lens: () => ({ fov: BASE_FOV + shipView.fovOffset(), aspect: camera.aspect }),
  exit: departureCorridor,
};
// The name of the world she has come to, and of its star.
function nameArrival(goal) {
  const { system } = universe, body = goal.body ?? system.bodyById.get(goal.bodyId);
  ui.showArrival(body?.name || system.name, system.name, () => t('arrival.voyage'), { struck: true });
}
const voyageNav = new Navigator({
  ctl: spaceCtl,
  nav,
  world() {
    voyageWorld.system = universe.system;
    voyageWorld.scale = celestialClock.scale;
    return voyageWorld;
  },
  hint: text => ui.setHint(text || spaceControlHint, false),
  prepare: prepareCourse,
  failed: () => deferredWorldPublication?.state === 'build-failed',
  cue: kind => audio.cue(kind),
  release: releaseFarCourse,
  standing(goal) { nameArrival(goal); goal.named = true; },
  arrived(goal) {
    if (goal.port) focusPlanet = spaceCtl.focus = goal.port.planet;
    if (!goal.star) {
      ui.setHint(captionsSpeak() && !goal.destination ? spaceControlHint : goal.named ? '' : t('arrival.arrivedAt', { name: localName(goal.label) }), false);
      // What is looked at from one spot is flown to as far as that.
      if (goal.destination && goal.body) queueMicrotask(() => { if (state === 'space' && nearest === goal.body && !spaceCtl.voyage && placeHere()?.view) worldCourse.engage(nav, true); });
      return;
    }
    const { system } = universe, body = system.bodyById.get(goal.bodyId);
    if (!goal.named) nameArrival(goal);
    // The rest of the way to one place on it is a flight of its own.
    if (goal.destination && body) queueMicrotask(() => {
      if (state === 'space' && universe.system === system && !spaceCtl.voyage) setCourse({ body, destination: goal.destination }, true);
    });
  },
});
// A place on the world below is flown to over that world (world-course.js), and not by a voyage.
const placeSpot = { body: null, dir: new THREE.Vector3(), mark: null, view: null };
function placeHere() {
  const body = spaceCtl.program?.body ?? nearest, key = worldPlaces.goal && body && !body.isGasGiant ? Places.key(universe.system?.star?.id, body.bodyId) : null;
  if (!key || !worldPlaces.goalOn(key)) return null;
  // (an old goal that leads to no water is another one from here on)
  const fall = wristMap.sight(body), dir = worldPlaces.goalOn(key); if (!dir) return null; const view = fall ?? raceMeet?.view(body, dir) ?? null;
  placeSpot.body = body; placeSpot.dir.set(dir.x, dir.y, dir.z); placeSpot.mark = worldPlaces.goal; placeSpot.view = view;
  return placeSpot;
}
const placeHereName = () => goalName(worldPlaces.goal?.kind);
const etaWords = (seconds) => (seconds < 95 ? t('time.inSeconds', { n: Math.max(5, 5 * Math.round(seconds / 5)) }) : t('time.inMinutes', { n: Math.round(seconds / 60) }));
const worldCourse = new WorldCourse({
  ctl: spaceCtl, place: placeHere,
  clear() {
    const body = spaceCtl.program?.body ?? nearest, pose = flightPose();
    return body?.hasLiquid ? Math.min(nearestAlt, pose.pos.distanceTo(body.posUniv) - body.seaRadius) : nearestAlt;
  },
  said(kind) {
    if (kind === 'engaged') {
      const { seconds } = worldCourse.way(flightPose());
      ui.setHint(() => t('way.engaged', { name: placeHereName(), eta: etaWords(seconds) }) + (state === 'space' ? t('way.takeBack') : ''), false);
    } else ui.setHint(() => t('way.' + kind), false);
  },
  arrived: () => wristMap.arrive(true),
});
// What comes up ahead on the way over a world, and is worth turning aside for (Y).
const worldKeyHere = () => Places.key(universe.system?.star?.id, spaceCtl.world?.body.bodyId);
const worldSights = new WorldSights({
  ask: (question, then) => worldCharts.seek('ahead', worldKeyHere(), spaceCtl.world.body, question, then),
  marks: () => worldPlaces.of(worldKeyHere()).map(({ dir }) => dir),
  storm: (up, way, reach) => { const { body } = spaceCtl.world; return body.atmoMesh && body.weatherField ? stormAhead(body, up, way, reach) : null; },
  heard: ({ kind }) => ui.setHint(() => t('way.sight', { name: placeName(kind) }) + ' · ' + t('way.sightKey', { key: '<b>Y</b>' }), false),
});
function turnToSight() {
  const { sight } = worldSights; if (!sight || !spaceCtl.world || paused) return false;
  worldSights.drop(); voyageNav.clear();
  // (the program, where it has the stick, sees that she is bound elsewhere and turns)
  wristMap.goal({ key: worldKeyHere(), kind: sight.kind, dir: sight.dir.clone() }, true);
  if (!spaceCtl.program) ui.setHint(() => t('way.bound', { name: placeHereName() }), false);
  return true;
}
ship.sleep = { prompt: () => (canSleep() ? t('cabin.sleep', { eta: etaWords(worldCourse.way(shipView.helm).seconds) }) : ''), go: () => sleepOnTheWay() };
// The way there can be slept through, in the bunk: the night goes by outside, and she is there.
let sleeping = null;
const canSleep = () => !!spaceCtl.program && !!shipView.helm && !sleeping && worldCourse.way(shipView.helm)?.seconds > 45;
function sleepOnTheWay() {
  const { seconds } = worldCourse.way(shipView.helm);
  sleeping = { stage: 'dark', at: performance.now(), seconds, hours: seconds * TIME_SCALE / 3600, name: placeHereName(), spot: shipView.walkPos.clone() };
  ui.fadeTo(1, '#000', 1100);
}
// Says 'put' in the frame she is set down there, and 'awake' in the next, when what is under her has been measured.
function updateSleep(helm) {
  if (!sleeping) return null;
  const now = performance.now(), { stage, at } = sleeping, over = now - at;
  if (shipView.walkPos) shipView.walkPos.copy(sleeping.spot);
  if (stage === 'dark' && over > 1250) {
    // (it may have been taken off her meanwhile)
    if (!spaceCtl.program || !helm) { sleeping = null; ui.fadeTo(0, '#000', 900); return null; }
    const to = celestialClock.hours + sleeping.hours; aimWeather(to); celestialClock.set(to);
    sleeping.stage = 'there'; sleeping.at = now;
  } else if (stage === 'there') {
    const { program } = spaceCtl; if (!program || !helm) { sleeping = null; aimWeather(null); ui.fadeTo(0, '#000', 900); return null; }
    const { body, place, end } = program, pose = WorldCourse.settle({ body, place, end }, worldCourse.from, { pos: new THREE.Vector3(), quat: new THREE.Quaternion() });
    body.localPositionToWorld(pose.pos, helm.pos); helm.quat.copy(body.frameOrientation).multiply(pose.quat); helm.vel.set(0, 0, 0);
    spaceCtl.resetDrive(); nodePipeline.invalidateTemporalHistory('slept');
    sleeping.stage = 'put'; return 'put';
  } else if (stage === 'put') {
    worldCourse.release(); wristMap.arrive(true);
    sleeping.stage = 'waking'; sleeping.at = now; return 'awake';
  } else if (stage === 'waking' && over > 1600 && (pendingChunks() < 8 || over > 9000)) {
    aimWeather(null); ui.fadeTo(0, '#000', 2200);
    const { name, hours } = sleeping; sleeping = null;
    ui.setHint(() => t('way.asleep', { name, time: hours < 1 ? t('time.spanMinutes', { n: Math.max(1, Math.round(hours * 60)) }) : t('time.spanHours', { n: hours.toFixed(1) }) }), false);
  }
  return null;
}
spaceCtl.holdingPosition = () => Boolean(riftRoute && !riftRoute.anchorLocked && !riftRoute.arrived);
function canUseViewZoom() {
  return !paused && !fleet.isOpen
    && !starMap?.isOpen
    && !screenUp()
    && !pendingRoute
    && !document.body.classList.contains('hero-active')
    && state !== 'warp'
    && state !== 'boarding';
}
shipView.canFreeLook = () => !arrival && !paused && !starMap?.isOpen && !screenUp() && !wristMap.map.wanted && (
  state === 'space'
  || (shipView.isCockpit() && (state === 'warp' || state === 'landed' || state === 'takeoff' || state === 'landing'))
);
shipView.canResetZoom = canUseViewZoom;
shipView.onResetZoom = () => { if (motorPool) motorPool.ride.zoomTo = 1; boardRun?.usual(); skiRun?.usual(); bikeRun?.usual(); };
/** The rover is driven and seen from behind: the wheel sets how far. From its seat it is a lens, as everywhere. */
function roverFromBehind() { return state === 'walk' && motorPool?.ride.stage === 'drive' && motorPool.ride.view === 'chase'; }
/** Whoever is seen from behind, whatever it is they ride: what the wheel sets how far from. */
function seenFromBehind() { return roverFromBehind() ? motorPool.ride : state === 'walk' && astride()?.aboard && !astride().eye.first ? astride() : null; }
// Only G looks ahead for a clear acceleration corridor. The mechanical
// engines never read the distance to the station.
let cruiseFrame = null;
spaceCtl.forecast = (ctl, pose = ctl.nav) => {
  const { course } = ctl;
  course.scan(pose, course.axis, ctl.speed, universe.planets(), cruiseFrame, celestialClock.scale);
  const sys = universe.system;
  // The ephemeris is ready before the terrain workers or station meshes.
  if (!sys.built) course.pendingBodies(pose, sys.frames, sys.bodyById);
  for (const star of sys.starViews) {
    course.sphere(pose, star.positionUniv, star.spec.radiusRender * 1.52, star.spec.displayName || t('name.star'));
  }
  for (const bh of sys.compactObjects) course.sphere(pose, bh.posUniv, bh.R * 2.85, bh.name);
  for (const port of sys.ports) {
    const distance = pose.pos.distanceTo(port.posUniv);
    const reach = portReach(port);
    const name = port.site?.name || t('name.station');
    // Reserve room to slow down before querying individual moving structures.
    if (distance > reach + 100000) course.sphere(pose, port.posUniv, reach, name, true);
    else {
      const range = distance + reach;
      const hit = portPulseRange(port, pose, course.axis, range, !!shipView.helm || shipView.isCockpit(), 'forecast');
      if (hit < range) course.obstacle(hit, name, true);
    }
  }
};
spaceCtl.canSteer = () => !shipView.freeLookActive();
// While the ship's program has the stick, the mouse is for looking out.
shipView.handsOff = () => state === 'space' && !!spaceCtl.program;
// And seen from behind, the eye keeps the edge of the world in the picture, which sinks as she
// rises: a climb is not all sky, nor is a crossing.
shipView.levelling = () => {
  const { program, world } = spaceCtl; if (!program || !world || state !== 'space') return 0;
  const nose = Math.asin(clamp(_v.set(0, 0, -1).applyQuaternion(nav.quat).dot(spaceCtl.surfaceUp), -1, 1));
  return -clamp(nose + Math.acos(world.R / (world.R + Math.max(0, world.high))) - .24, 0, .66);
};
spaceCtl.steerScale = () => (shipView.isCockpit() ? shipView.fpLookScale() : 1);
spaceCtl.onWheel = (e) => {
  if (!canUseViewZoom()) return false;
  const ridden = seenFromBehind(); if (ridden) { ridden.stretch((e.deltaY || 0) * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 120 : 1)); return true; }
  const mode = (state === 'hangar' || state === 'walk' || state === 'skydive' || state === 'spacewalk' || state === 'shipwalk' || shipView.isCockpit())
    ? 'fp'
    : 'chase';
  return shipView.consumeWheel(e, { mode });
};
const walkCtl = new WalkControls(renderer.domElement, {
  lookScale: () => surfaceWeapons.lookScale * shipView.fpLookScale() * (fieldCamera?.lookScale ?? 1),
  onLook: (movementX, movementY) => surfaceWeapons.onLookDelta(movementX, movementY),
  resolveCollision: (ctl, prev) => {
    resolveParkedShipCollision(ctl, prev);
    farFlora.resolveTrees?.(ctl);
    rockField.resolveWalk(ctl);
    surfaceGameplay.resolveWalkCollision(ctl);
    outings.keepOut(ctl);
  },
  onStep: (info) => { surfaceGameplay.onWalkStep({ ...info, planet: walkCtl.planet }); treadGround(walkCtl, info.running ? 'run' : info.crouching ? 'crouch' : 'walk'); },
  onJump: () => surfaceGameplay.onWalkJump(),
  onLand: (impact01) => { surfaceGameplay.onWalkLand(impact01); treadGround(walkCtl, 'land', impact01); },
  onSlide: (phase) => surfaceGameplay.onWalkSlide(phase),
  onKick: (afloat) => { surfaceGameplay.onSuitKick(); if (afloat) audio.cue('water-splash'); },
  onDry: () => surfaceGameplay.onSuitDry(),
  // Dropping into the sea from a ramp, a rock or a jump.
  onSplash: () => {
    if (walkCtl.planet) audio.cue('water-splash');
  },
  onStroke: (info) => {
    surfaceGameplay.onSwimStroke(info);
  },
});

// Abort any pulse: finish its remaining displacement visuals as an echo, but
// never move the ship again (landing, rifts and pressure protection call this).
function cancelPulseBurst() {
  if (!pulseBurst) return;
  if (pulseBurst.charging) audio.pulseCharge?.(-1);
  pulseActive = false;
  if (pulseBurst.elapsed > PULSE_TIMING.jumpStart) pulseEchoes.push(pulseBurst);
  pulseBurst = null;
}

// Space press. A tap folds the base reach; holding parks the fold just
// before the jump and charges it (see transit.js), released in
// releasePulseCharge(). Debug/test callers pass hold=false for a plain tap.
function triggerPulse({ hold = false } = {}) {
  if (state !== 'space' || paused || pendingRoute || riftRoute) return false;
  // Chaining is allowed once the previous jump has landed; its release keeps
  // playing as an echo so the new charge picks up from the current visuals.
  if (pulseBurst && pulseBurst.elapsed < PULSE_TIMING.retrigger) return false;
  if (!DEV_INFINITE_PULSE && pulseFuel + 1e-6 < PULSE_FUEL_COST) {
    ui.setHint(t('pulse.noFuel', { n: PULSE_FUEL_COST }), false);
    return false;
  }
  if (spaceCtl.fieldSpeed > 0 || spaceCtl.voyage) {
    ui.setHint(spaceCtl.voyage ? t('pulse.leaveVoyage') : t('pulse.leaveCruise'), false);
    return false;
  }
  worldCourse.release('taken');
  spaceCtl.cruise = false;
  if (pulseBurst) pulseEchoes.push(pulseBurst);
  pulseBurst = {
    elapsed: 0, progress: 0,
    direction: new THREE.Vector3(0, 0, -1).applyQuaternion(nav.quat).normalize(),
    distance: pulseBurstDistance(spaceCtl.speedScale, nearestAlt, !!nearest),
    charging: hold, holdTime: 0, charge: 0, power: 1,
  };
  pulseActive = true;
  pulseRechargeDelay = DEV_INFINITE_PULSE ? 0 : 1.4;
  audio.pulseCharge?.(0);
  if (!hold) releasePulseCharge();
  return !!pulseBurst;
}

// The most charge the remaining fuel can pay for.
function affordablePulseCharge() {
  if (DEV_INFINITE_PULSE) return 1;
  const scale = pulseFuel / PULSE_FUEL_COST;
  return clamp((scale - 1) / 1.5, 0, 1);
}

function releasePulseCharge() {
  const burst = pulseBurst;
  if (!burst || !burst.charging && burst.released) return;
  const charge = burst.charging ? Math.min(pulseChargeFromHold(burst.holdTime), affordablePulseCharge()) : 0;
  const scaling = pulseChargeScaling(charge);
  burst.charging = false;
  burst.released = true;
  burst.charge = charge;
  burst.power = scaling.power;
  // The fold goes where the nose points at release, as far as the charge reaches.
  burst.direction.set(0, 0, -1).applyQuaternion(nav.quat).normalize();
  const port = currentPort();
  // The transit scale includes empty gaps between structures.
  // A fold can use that space, subject to the actual forward sweep below.
  const foldScale = port && nav.pos.distanceToSquared(port.posUniv)<(portReach(port)+6000)**2
    ? Math.max(260,spaceCtl.speedScale) : spaceCtl.speedScale;
  const baseDistance = pulseBurstDistance(foldScale, nearestAlt, !!nearest);
  burst.distance = baseDistance * scaling.distance;
  if (nearest && Number.isFinite(nearestAlt)) {
    // A charged fold never carries the ship deeper than a third of its
    // altitude toward terrain; the swept clearance probe handles the rest.
    const toward = Math.max(0, -burst.direction.dot(_v.copy(nav.pos).sub(nearest.posUniv).normalize()));
    if (toward > 0.05) burst.distance = Math.min(burst.distance, Math.max(80, nearestAlt * 0.33 / toward + 100));
  }
  const reach = portPulseRange(port,nav,burst.direction,burst.distance,shipView.isCockpit());
  if (reach < 30) {
    audio.pulseCharge?.(-1);
    cancelPulseBurst();
    ui.setHint(t('pulse.blocked'), false);
    return;
  }
  if (reach < burst.distance) {
    burst.distance = reach;
    // Keep the tap cost, but only spend charge that actually extended
    // the jump. Invert the distance curve used by pulseChargeScaling.
    const spent = Math.pow(Math.max(0,(reach/baseDistance-1)/7),1/1.4);
    scaling.fuel = pulseChargeScaling(Math.min(spent,charge)).fuel;
    ui.setHint(t('pulse.shortened', { m: Math.floor(reach) }), false);
  }
  if (DEV_INFINITE_PULSE) {
    pulseFuel = PULSE_FUEL_MAX;
    pulseRechargeDelay = 0;
  } else {
    pulseFuel = Math.max(0, pulseFuel - PULSE_FUEL_COST * scaling.fuel);
    pulseRechargeDelay = 1.4;
  }
  audio.pulseCharge?.(-1);
  audio.cue('pulse', { power: scaling.power, charge, delay: Math.max(0, PULSE_TIMING.jumpStart - burst.elapsed) });
}

const TRANSIT_REST = Object.freeze(emptyTransitChannels());
const transitInverseView = new THREE.Quaternion();
const transitEndColor = new THREE.Color();
const TRANSIT_COOL = new THREE.Color(0.55, 0.7, 1.0);

// Sample the pulse and warp timelines into one set of channels.
function updateTransitChannels(dt) {
  Object.assign(transitChannels, TRANSIT_REST);
  // Any path that abandons a warp tween (new universe, debug teleports) also
  // abandons its timeline.
  if (warpTransit && state !== 'warp') warpTransit = null;
  // Fold visuals belong to flight; landing, walking or the cabin end them.
  if (!inFlight() && state !== 'warp') {
    pulseEchoes.length = 0;
    if (pulseBurst) cancelPulseBurst();
  }
  if (transitHold) {
    if (transitHold.kind === 'pulse') pulseChannels(transitHold.t, transitChannels, transitHold.pulse);
    else warpChannels(transitHold.t, transitHold.plan, transitChannels);
    pulseVisual = transitHold.kind === 'pulse' ? transitIntensity(transitChannels) : 0;
    warpIntensity = transitChannels.warp;
    transitAxisWorld.set(0, 0, -1).applyQuaternion(nav.quat);
    return;
  }
  for (let i = pulseEchoes.length - 1; i >= 0; i--) {
    const echo = pulseEchoes[i];
    echo.elapsed += dt;
    if (echo.elapsed >= PULSE_TIMING.total) pulseEchoes.splice(i, 1);
    else pulseChannels(echo.elapsed, transitChannels, echo);
  }
  if (pulseBurst) pulseChannels(pulseBurst.elapsed, transitChannels, pulseBurst);
  pulseVisual = transitIntensity(transitChannels);
  if (warpTransit) warpChannels(warpTransit.t, warpTransit.plan, transitChannels);
  const voyage = state === 'space' ? spaceCtl.voyage : null;
  if (voyage) voyageChannels(voyage, transitChannels);
  else if (inFlight() && !pulseBurst && !pulseEchoes.length) {
    // Over a world there is a country to look at, and no jump: the air only trembles.
    const calm = spaceCtl.world ? .22 : 1, field = spaceCtl.fieldLoad * calm;
    const age = spaceCtl.fieldTime;
    const onset = age > 0 ? calm * calm * Math.sin(Math.PI * Math.min(1, age / 1.6)) ** 2 : 0;
    // Refract the unobstructed scene. No stellar streaks or opaque tunnel.
    transitChannels.fold = .038 * field + .11 * onset;
    transitChannels.blur = .09 * field + .15 * onset;
    transitChannels.shockRadius = Math.min(1, age / 1.6) * .85;
    transitChannels.shockAmp = .21 * onset;
    transitChannels.kick = onset * .85;
    transitChannels.hull = .22 * field + .45 * onset + .13 * spaceCtl.charge;
    transitChannels.fov = 3.2 * field + 1.2 * onset;
  }
  warpIntensity = warpTransit
    ? clamp(Math.max(transitChannels.warp, transitChannels.tunnel), 0, 1) : 0;
  if (warpTransit) {
    // The two stellar frames can have entirely different world bearings.
    // In either frame the vanishing point stays on the pilot's flight axis.
    transitAxisWorld.set(0, 0, -1).applyQuaternion(nav.quat);
    return;
  }
  if (pulseBurst) transitAxisTarget.copy(pulseBurst.direction);
  else if (pulseEchoes.length) transitAxisTarget.copy(pulseEchoes.at(-1).direction);
  else if (voyage?.flying) transitAxisTarget.copy(voyage.axis);
  else transitAxisTarget.set(0, 0, -1).applyQuaternion(flightPose().quat);
  // A chained pulse after a turn swings the vanishing point over.
  transitAxisWorld.lerp(transitAxisTarget, 1 - Math.exp(-dt * 10)).normalize();
}

// Metres one pixel covers a metre from the eye, for lines of constant width.
const voyageLensState = { pixel: .001, cockpit: false };
function voyageLens() {
  voyageLensState.pixel = 2 * Math.tan(camera.fov * Math.PI / 360) / Math.max(1, window.innerHeight);
  voyageLensState.cockpit = shipView.isCockpit();
  return voyageLensState;
}

// The sun left behind and the one ahead, for as long as they are only light.
const beacons = [0, 1].map(() => ({ direction: new THREE.Vector3(), color: null, radius: 0, strength: 0 }));
function starBeacons({ from, far }) {
  [from, far].forEach((system, i) => {
    const beacon = beacons[i], distance = beacon.direction.copy(system.starViews[0].positionUniv || system.star.pos).sub(nav.pos).length();
    beacon.direction.divideScalar(distance);
    beacon.color = system.starViews[0].baseColor;
    beacon.radius = .42 * system.star.radius / distance;
    // Its own disc takes over inside its system, see Universe.relativizeSystem,
    // but not before it is large enough to be seen.
    const own = system === universe.system
      ? smoothstep(0, 1, (system.fadeEnd - DISK_FADE_WIDTH - distance) / DISK_FADE_WIDTH)
        * smoothstep(.006, .02, system.star.radius / distance) : 0;
    const near = Math.log10(distance);
    beacon.strength = (1 - own) * (.5 + 1.0 * smoothstep(11.4, 9.9, near) + 1.1 * smoothstep(10.1, 9.2, near));
  });
  return beacons;
}

// Push the channels into starflow, the transit pass and the hull light. Runs
// after the camera pose is final for this frame.
function applyTransitVisuals(dt = 1 / 60) {
  const ch = transitChannels;
  transitInverseView.copy(camera.quaternion).invert();
  transitAxisView.copy(transitAxisWorld).applyQuaternion(transitInverseView).normalize();
  starflowUniforms.uFlowAxis.value.copy(transitAxisView);
  starflowUniforms.uStreak.value = ch.streak;
  starflowUniforms.uAberr.value = ch.aberr;
  starflowUniforms.uDoppler.value = ch.doppler;
  const crossing = state === 'space' && spaceCtl.voyage?.plan?.cross ? spaceCtl.voyage : null;
  starflowUniforms.uTravel.value.copy(transitAxisView).multiplyScalar(crossing ? crossing.speed * crossing.deep / 60 : 0);

  transitEndColor.copy(transitColorA).lerp(transitColorB, ch.colorMix);
  // Both lights stay in the scene permanently (intensity 0 at rest): toggling
  // visibility would change the light count and recompile every hull program
  // on the first frame of a pulse or warp.
  transitHullLight.intensity = 0;
  transitHullAmbient.intensity = 0;
  if (ch.hull > 0.002 && (inFlight() || state === 'warp')) {
    // Sweep the light back over the shoulders on release. The hull and
    // cockpit stay sharp because the optical pass only sees the world.
    const pulse = pulseVisual * (1 - ch.warp);
    transitHullLight.position.set(0, 12, -36 + pulse * 48).applyQuaternion(nav.quat).add(ship.group.position);
    transitHullLight.color.setRGB(.28, .66, 1).lerp(transitEndColor, .32);
    transitHullLight.intensity = ch.hull * (1.25 + pulse * 3.6);
    transitHullAmbient.color.setRGB(.18, .35, .76).lerp(transitEndColor, .14);
    transitHullAmbient.intensity = ch.hull * .32 * pulse;
  } else if (riftRoute && riftPortal?.isVisible && state === 'space') {
    // The far side's starlight spills through the open fold onto the hull,
    // brightest as the ship slips through, so the hull is already lit by the
    // destination when it crosses.
    const where = riftPortal.locate(_v.copy(nav.pos));
    const reach = Math.max(riftPortal.halfWidth, riftPortal.halfHeight) * 2.2;
    const near = Math.max(0, 1 - Math.abs(where.z) / reach) * Math.max(0, 1 - Math.max(0, where.radial - 1) * 2);
    const spill = riftPortal.openness * (0.25 + 0.75 * near * near);
    transitHullLight.position.copy(riftPortal.source.position).sub(nav.pos);
    const discharge = riftPortal.open.flash + .32 * riftPortal.open.tension;
    transitHullLight.color.copy(riftSpill).lerp(TRANSIT_COOL, Math.min(1, .2 + discharge));
    transitHullLight.intensity = spill * 2.2 + discharge * 2.8;
    transitHullAmbient.color.copy(riftSpill);
    transitHullAmbient.intensity = spill * near * 0.35;
  }

  if (state === 'space' && spaceCtl.voyage && ch.hull > .002) {
    // Inside the veil the hull goes dark, edged by the light at its bow.
    const { glow, rush, surge, flare } = spaceCtl.voyage;
    transitHullLight.position.set(0, 7 + 5 * surge, -34 + 10 * rush + 24 * surge).applyQuaternion(nav.quat).add(ship.group.position);
    transitHullLight.color.setRGB(.42, .70, 1);
    transitHullLight.intensity = 1.4 * glow + .40 * rush + 2.8 * surge + 1.4 * flare;
    transitHullAmbient.color.setRGB(.24, .32, .56);
    transitHullAmbient.intensity = .05 * glow + .10 * rush + .3 * surge;
    if (ship.sun) ship.sun.intensity *= 1 - .45 * rush;
    if (crossing?.deep > .01) {
      // Between two suns only the stars that pass close by light the hull.
      const { light } = voyageStars, k = crossing.deep * (1 - .6 * surge) * Math.min(1, light.power);
      transitHullLight.position.lerp(_v.copy(light.direction).multiplyScalar(60).add(ship.group.position), k);
      transitHullLight.color.lerp(light.color, k);
      transitHullLight.intensity = lerp(transitHullLight.intensity, 1.1 * light.power, k);
      transitHullAmbient.intensity += .16 * crossing.deep;
    }
  }
  if (inFlight() && spaceCtl.heat > .005) {
    // Lit from the shock under her bow, and faintly all round by the gas going by.
    const heat = spaceCtl.heat, gust = ship.plasma.gust;
    transitHullLight.position.set(0, -11, -31).applyQuaternion(flightPose().quat).add(ship.group.position);
    transitHullLight.color.setRGB(1, .46, .34);
    transitHullLight.intensity = 2.0 * heat * (.86 + .28 * gust);
    transitHullAmbient.color.setRGB(1, .30, .30);
    transitHullAmbient.intensity = .20 * heat * (.9 + .2 * gust);
  }
  veilSuns.length = 0;
  if (state === 'space') for (const view of universe.system?.starViews || []) {
    veilSuns.push({ direction: _v.copy(view.group.position).sub(camera.position).normalize().clone(), color: view.baseColor });
  }
  voyageStars.update(dt, crossing, { camera, axis: transitAxisWorld, pixel: voyageLens().pixel, suns: crossing ? starBeacons(crossing.goal) : [] });
  voyageVeil.update(dt, state === 'space' ? spaceCtl.voyage : null, { camera, axis: transitAxisWorld, suns: veilSuns });
  if (ship.plasma?.active) {
    ship.ext.group.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();
    const reach = nearest ? _v.copy(nav.pos).sub(nearest.posUniv).length() : 0;
    ship.plasma.view(camera, ship.ext.group.matrixWorld, {
      cockpit: shipView.isCockpit(), day: envDay, up: nearest && _v.divideScalar(reach), rim: -Math.sqrt(Math.max(0, 1 - (nearest?.R / reach) ** 2)),
    });
  }
  if (ship.wake?.shell.active) {
    ship.ext.group.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();
    ship.wake.shell.view(camera, ship.ext.group.matrixWorld, {
      cockpit: shipView.isCockpit(), height: renderer.domElement.height, axis: transitAxisWorld, suns: veilSuns,
    });
  }
  const active = ch.blur > 0.002 || ch.fold > 0.002 || ch.shockAmp > 0.002
    || ch.flash > 0.002 || ch.tunnel > 0.002;
  warpDrivePass.enabled = active;
  if (!active) {
    if (inFlight() && (spaceCtl.voyage || spaceCtl.cruise && spaceCtl.charge > 0)) warpDrivePass.prepareDrive?.();
    return;
  }
  const u = warpDrivePass.uniforms;
  const time = clock.elapsedTime;
  const tanHalf = Math.tan(camera.fov * Math.PI / 360);
  u.uTime.value = time;
  u.uAspect.value = camera.aspect;
  if (transitAxisView.z < -0.05) {
    u.uCenter.value.set(
      clamp(0.5 + 0.5 * (transitAxisView.x / -transitAxisView.z) / (tanHalf * camera.aspect), 0, 1),
      clamp(0.5 + 0.5 * (transitAxisView.y / -transitAxisView.z) / tanHalf, 0, 1));
  } else {
    u.uCenter.value.set(0.5, 0.5);
  }
  u.uBlur.value = ch.blur;
  u.uFold.value = ch.fold;
  u.uShockR.value = ch.shockRadius;
  u.uShockAmp.value = ch.shockAmp;
  u.uFlash.value = ch.flash;
  u.uEcho.value.set(ch.echoRadius, ch.echoAmp);
  u.uColorA.value.copy(transitColorA);
  u.uColorB.value.copy(transitColorB);
  u.uColorMix.value = ch.colorMix;
}

document.addEventListener('mousemove',e=>{
  if (!arrival && !fleet.isOpen && state==='hangar' && !paused && document.pointerLockElement===renderer.domElement) {
    departure.look(e.movementX,e.movementY);
  } else if (state==='takeoff' && departure && !paused && !shipView.freeLookActive()
    && (document.pointerLockElement===renderer.domElement || window.NMS_NOLOCK)) {
    departure.aimExit(e.movementX,e.movementY);
  }
});
renderer.domElement.addEventListener('pointerdown', () => {
  unlockAudio();
  if ((state === 'hangar' || state === 'walk' || state === 'skydive' || state === 'spacewalk' || state === 'shipwalk' || state === 'landed') && !document.pointerLockElement
    && !window.NMS_NOLOCK && pointerLockInput) {
    renderer.domElement.requestPointerLock();
  }
});

if (qs.get('rover') !== '0') {
  motorPool = new MotorPool({
    scene, front: SHIP_FOREGROUND_LAYER, walk: walkCtl, audio, rocks: rockField, flora: farFlora, struck: vegetationDisturbance.trees,
    grass: surfaceInteraction, tracks: groundTracks,
    ship: () => (ship.parkedPlanet && ship.parkedLocal && !ship.orbitalStandby && (recallInFlight || state === 'landing' || ship.parkAmt > 0.98)
      ? { planet: ship.parkedPlanet, local: ship.parkedLocal, turn: ship.parkedLocalQuat, model: ship, view: shipView } : null),
    cut: () => nodePipeline.invalidateTemporalHistory('rover-view-cut'),
  });
  const far = (craft) => distanceText(craft.spot(walkCtl.planet).distanceTo(walkCtl.posLocal));
  outings.add('rover', motorPool, { call: () => motorPool.call(state), about(t) {
    const at = motorPool.spot(walkCtl.planet), { calling } = motorPool;
    return { name: t('wrist.rover'), label: t('wrist.rover'), note: calling === 'coming' ? t('wrist.coming') : at ? far(motorPool) : t('wrist.inOrbit'), can: calling === 'call' || calling === 'bring' };
  }, keys: 'rover' });
  // (what is ridden on the snow: one board, or a pair of skis)
  const onSnow = (id, gear) => {
    const run = outings.add(id, new BoardRun({
      scene, front: SHIP_FOREGROUND_LAYER, walk: walkCtl, audio, rocks: rockField, flora: farFlora, struck: vegetationDisturbance.trees, tracks: groundTracks, pool: motorPool, ship: motorPool.parkedShip, gear,
      slopes: (planet) => worldPlaces.runs(Places.key(universe.system?.star?.id, planet.bodyId)), cut: () => nodePipeline.invalidateTemporalHistory('board-view-cut'),
    }), { keys: 'board', call: () => run.call(), about(t, full) {
      const out = run.spot(walkCtl.planet), at = full || out ? run.about() : {};
      return { name: t(`${id}.name`), label: t(out && at.can ? `${id}.putAway` : `${id}.name`), note: at.why === 'board.coming' ? t('wrist.coming') : at.why ? t(at.why) : out ? far(run) : t('wrist.inOrbit'), can: !!at.can };
    } }); return run;
  };
  boardRun = onSnow('board'); skiRun = onSnow('ski', skiGear);
  const records = new Records(), keyOf = (planet) => Places.key(universe.system?.star?.id, planet.bodyId);
  boardRace = new BoardRace({ run: boardRun, free: racewayFree, records, keyOf, audio, nameOf: (planet) => planet.name, show: new RaceShow(scene, { front: SHIP_FOREGROUND_LAYER }),
    planner: new Planner({ rocks: rockField, flora: farFlora, keyOf, known: (planet) => worldPlaces.runs(keyOf(planet)), ridden: (planet) => records.on(keyOf(planet)) }) });
  skiRace = new BoardRace({ run: skiRun, kit: skiKit, free: racewayFree, records, keyOf, audio, nameOf: (planet) => planet.name, show: new RaceShow(scene, { front: SHIP_FOREGROUND_LAYER, kit: skiKit }),
    planner: new Planner({ kit: skiKit, rocks: rockField, flora: farFlora, keyOf, known: (planet) => worldPlaces.runs(keyOf(planet)), ridden: (planet) => records.on(keyOf(planet), 'ski') }) });
  boardRace.who = regulars; boardRace.sounds = new RaceSound(audio).tells; raceHud = new RaceHud(boardRace);
  bikeRun = outings.add('bike', new IbexRun({
    scene, front: SHIP_FOREGROUND_LAYER, walk: walkCtl, audio, rocks: rockField, flora: farFlora, struck: vegetationDisturbance.trees, tracks: groundTracks, pool: motorPool, ship: motorPool.parkedShip,
    cut: () => nodePipeline.invalidateTemporalHistory('bike-view-cut'), look: () => BASE_FOV,
  }), { keys: 'bike', call: () => bikeRun.call(), about(t, full) {
    const out = bikeRun.spot(walkCtl.planet), at = full || out ? bikeRun.about() : {};
    return { name: t('bike.name'), label: t(out && at.can ? 'bike.putAway' : 'bike.name'), note: at.why === 'bike.coming' ? t('wrist.coming') : at.why ? t(at.why) : out ? far(bikeRun) : t('wrist.inOrbit'), can: !!at.can };
  } });
  bikeRace = new BoardRace({ run: bikeRun, kit: bikeKit, free: racewayFree, records, keyOf, audio, nameOf: (planet) => planet.name, show: new RaceShow(scene, { front: SHIP_FOREGROUND_LAYER, kit: bikeKit }),
    planner: new Planner({ kit: bikeKit, rocks: rockField, flora: farFlora, keyOf, ridden: (planet) => records.on(keyOf(planet), 'bike') }) });
  bikeRace.who = skiRace.who = regulars; bikeRace.sounds = skiRace.sounds = boardRace.sounds; boardRace.warm = skiRace.warm = bikeRace.warm = false;
  const meetAt = new THREE.Vector3(), whereIAm = { planet: null, at: meetAt, foot: false };
  raceMeet = new RaceMeet({
    asked: () => farshore?.forum.races() ?? [], key: keyOf, races: { board: boardRace, ski: skiRace, bike: bikeRace }, free: racewayFree,
    here() {
      const foot = state === 'walk' && !!walkCtl.planet, planet = foot ? walkCtl.planet : ['space', 'landed', 'landing', 'takeoff', 'skydive', 'shipwalk', 'boarding'].includes(state) ? nearest : null;
      if (!loadingCleared || arrival || timeWarp || !planet?.height || planet.isGasGiant || spaceCtl.voyage) return null;
      whereIAm.planet = planet; whereIAm.foot = foot; if (foot) meetAt.copy(walkCtl.posLocal); else planet.worldPositionToLocal(nav.pos, meetAt); return whereIAm;
    },
    known: (planet) => rockField.planet === planet && !!rockField.roles && (!planet.flora || farFlora.planet === planet),
    idle: () => walkCtl.grounded && !walkCtl.swimming && !surfaceWeapons.armed && !wristMap.map.awake && !fieldCamera?.active && !photoMode.active && !screenUp() && !outings.aboard,
    barren: (id) => farshore.noRace(id),
  });
}
window.addEventListener('keydown', (e) => {
  unlockAudio();
  if (arrival || fleet.isOpen) return;
  if (pendingRoute && !manualCrossing) {
    // Don't admit another command while the destination is being built.
    e.preventDefault();
    if (e.code === 'Escape' && !e.repeat) clearPendingRoute();
    return;
  }
  if (e.code === 'KeyM' || e.code === 'Tab') {
    e.preventDefault();
    if (starMap?.isOpen) closeStarMap();
    else if (!paused && (e.code === 'Tab' ? wristPlace() : wristPlace() && wristPlace() !== 'seat') && !outings.aboard) {
      // It is worn wherever one is. In the seat M is the ship's chart; with no hand free for the wrist, it is that everywhere.
      if (!e.repeat && !wristMap.key(null, e) && (e.code === 'KeyM' || !wristWorld())) openStarMap();
    }
    else if (!paused && !['warp', 'landing', 'takeoff', 'skydive', 'spacewalk'].includes(state)) openStarMap();
    return;
  }
  if (starMap?.isOpen) {
    starMap.handleKey(e);
    e.preventDefault();
    return;
  }
  if (radioUI?.isOpen) {
    radioUI.handleKey(e);
    return;
  }
  if (farshore?.isOpen) return;
  if (!e.repeat && e.code === 'KeyN' && (state === 'walk' && !outings.aboard || state === 'hangar') && !paused && !photoMode.active && wristMap.key('radio')) return;
  if (!e.repeat && e.code === 'KeyN' && !pendingRoute && !photoMode.active && canUseRadio()) {
    const gfxHidden = document.getElementById('graphics-settings-panel')?.classList.contains('hidden') !== false;
    if (!paused || (!pauseOverlay.classList.contains('hidden') && gfxHidden)) {
      e.preventDefault();
      unlockAudio();
      radioUI.open();
      return;
    }
  }
  if (!e.repeat && !paused && !pendingRoute && !photoMode.active && canUseRadio()) {
    if (e.code === 'BracketLeft') {
      e.preventDefault();
      unlockAudio();
      radio.prev();
      radioUI.flashMiniDeck();
      return;
    }
    if (e.code === 'BracketRight') {
      e.preventDefault();
      unlockAudio();
      radio.next();
      radioUI.flashMiniDeck();
      return;
    }
    if (e.code === 'KeyK') {
      e.preventDefault();
      unlockAudio();
      const on = radio.togglePower();
      radioUI.flashMiniDeck();
      if (!on && state !== 'walk') ui.setHint(() => t('radio.offHint'), false);
      return;
    }
  }
  if (pendingRoute && state === 'space' && (e.code === 'Digit1' || e.code === 'Numpad1')) {
    e.preventDefault();
    beginSelectedWarp();
    return;
  }
  if (pendingRoute && state === 'space' && (e.code === 'Digit2' || e.code === 'Numpad2')) {
    e.preventDefault();
    beginSelectedRift();
    return;
  }
  if (!e.repeat && state === 'landing' && !paused && (e.code === 'KeyL' || e.code === 'KeyV')) landingHurried = true;
  else if (!e.repeat && e.code === 'KeyL' && (state === 'walk' || state === 'spacewalk')) { if (!paused && !motorPool?.lights()) switchLamp(); }
  else if (!e.repeat && e.code === 'KeyL') tryLand({ hover: e.shiftKey });
  if (!e.repeat && e.code === 'KeyY' && state === 'walk' && !paused && !astride()?.stage) motorPool?.call(state);
  if (!e.repeat && e.code === 'KeyR' && state === 'walk' && !paused && astride()?.aboard) astride().haul();
  if (!e.repeat && e.code === 'KeyV' && state === 'walk' && !paused && outings.view()) shipView.fpZoomTarget = 1;
  if (!e.repeat && e.code === 'Space' && state === 'hangar' && !paused) {
    e.preventDefault();
    jumpOnDeck();
  }
  if (!e.repeat && e.code === 'Space' && state === 'space') {
    e.preventDefault();
    triggerPulse({ hold: true });
  }
  if (!e.repeat && e.code === 'Space' && state === 'landed' && !paused) {
    e.preventDefault();
    if (shipView.seatT >= 1) launchParkedShip();
  }
  if (!e.repeat && e.code === 'Space' && state === 'skydive' && !paused) {
    e.preventDefault();
    skydiveCtl.deployParachute({ automatic: false });
  }
  if (!e.repeat && (e.code === 'Backspace' || e.code === 'Digit0' || e.code === 'Numpad0') && canUseViewZoom()) {
    if (shipView.isFirstPersonZoomed() || shipView.isChaseZoomed() || seenFromBehind()) {
      shipView.resetZoom();
    }
  }
  if (!e.repeat && e.code === 'KeyV'
    && (state === 'space' || state === 'warp' || state === 'landed' || state === 'takeoff') && !paused) {
    shipView.toggleView({ scriptedHull: state === 'landed' || state === 'takeoff' });
    nodePipeline.invalidateTemporalHistory('ship-view-cut');
    ui.setCockpitView(shipView.isCockpit());
    if (state === 'space') ui.setHint(spaceControlHint, false);
  }
  if (!e.repeat && e.code === 'KeyF' && !paused) {
    if (state === 'spacewalk') { if (spacewalk.goHome()) ui.setHint(() => t('eva.homing'), false); return; }
    if (state === 'walk' && outings.use()) return;
    if (useHome()) return;
    if (state === 'hangar' && departure.atDispatch()) return openDispatch();
    if (state==='hangar' && departure.nearRamp()) dockRamp();
    else if (state === 'space' && spaceCtl.voyage) {
      ui.setHint(() => t('voyage.noLeaveSeat'), false);
    } else if (state === 'space' && (shipView.isCockpit() || spaceCtl.program)) {
      // (from outside one is back in the seat first)
      if (!shipView.isCockpit()) { shipView.toggleView(); nodePipeline.invalidateTemporalHistory('ship-view-cut'); ui.setCockpitView(true); }
      if (pulseBurst) standAfterPulse = true;
      else leaveHelm();
    } else if (state === 'landing' && ship.hoverMode) {
      standAfterHover = true;
    } else if (state === 'landed' && shipView.seatT >= 1) {
      if (shipView.standUp(nav, { landed: true })) setState('shipwalk');
    } else if (state === 'shipwalk') {
      if (sleeping) return;
      if (shipView.helm && shipView.walkPos.z > ship.def.dims.rampControlZ) requestCabinRamp();
      else shipView.interact(nav);
    } else if (state === 'skydive') {
      skydiveCtl.deployParachute({ automatic: false });
    } else if (state === 'walk' && isNearExteriorRamp()) {
      shipView.toggleRamp();
    } else if (state === 'walk') takePicked();
  }
  if (!e.repeat && e.code === 'KeyX') requestBrake();
  if (!e.repeat && e.code === 'KeyG' && holdDrive()) return;
  if (!e.repeat && e.code === 'KeyG' && state === 'walk' && !paused && astride()?.aboard) racing().press();
  if (!e.repeat && e.code === 'KeyE' && !paused) {
    if (state==='hangar' && departure.nearRamp()) dockRamp();
    else if (state === 'walk' && !outings.aboard && isNearExteriorRamp()) shipView.toggleRamp();
    else if (state === 'shipwalk' && shipView.walkPos.z > ship.def.dims.rampControlZ) requestCabinRamp();
  }
  if (!e.repeat && e.code === 'KeyT' && state === 'walk') recallShip();
  if (!e.repeat && e.code === 'KeyT' && state === 'space') pressProgram();
  if (!e.repeat && e.code === 'KeyY' && (state === 'space' || state === 'shipwalk')) turnToSight();
  if (!e.repeat && e.code === 'KeyP') {
    if (tracking) { e.preventDefault(); stopTracking(); return; }
    const gfxHidden = document.getElementById('graphics-settings-panel')?.classList.contains('hidden') !== false;
    if (!paused || (!pauseOverlay.classList.contains('hidden') && gfxHidden)) {
      e.preventDefault();
      takePictures(e);
      return;
    }
  }
  if (!e.repeat && e.code === 'KeyH' && !paused) {
    document.body.classList.toggle('hide-hud');
  }
  if (e.code === 'KeyB' && !e.repeat && !paused && ship.lampsKept && (state !== 'walk' || eyeAboard() || parkedShipDistance() < 80)) {
    const lit = shipLights.toggle(); ship.emit?.('switch', [0, .6, -9]);
    ui.setHint(() => t(lit ? 'ship.lampsOn' : 'ship.lampsOff'), false);
  }
  if (e.code === 'Escape' && !e.repeat && !e.defaultPrevented) {
    if (pendingRoute && state === 'space') {
      clearPendingRoute();
    } else if (paused) {
      resumeGame();
    } else if (departure || !['warp', 'landing', 'takeoff'].includes(state)) {
      pauseGame();
    }
  }
});

window.addEventListener('cancel-fold-route', () => {
  if (riftRoute && !riftRoute.arrived) cancelRiftRoute();
  else if (pendingRoute) clearPendingRoute();
});

// ---- UI ---------------------------------------------------------------------
installGameShell();
installGamepad({ canvas: () => renderer.domElement });
const FOOT_LOOK_STATES = new Set(['walk', 'shipwalk', 'hangar', 'skydive', 'spacewalk', 'boarding']);
setLookContext(() => (FOOT_LOOK_STATES.has(state) ? 'walk' : 'flight'));
const ui = new UI({
  worldLab: WORLD_LAB,
  galaxyName: GALAXY.name,
  onEnterHero: () => {
    // The splash "点击进入" click is the first user gesture — unlock audio
    // here so the hero start page already has sound, and the later "开始游戏"
    // click only needs to handle pointer lock + the pull-back cinematic.
    enterFullscreen();
    unlockAudio();
    audio.setPaused(false);
    music.setPaused(false);
  },
  onStart: async () => {
    // Pointer Lock must be requested in the original click gesture. Audio
    // was already unlocked when the player entered the hero start page.
    const lockAttempt = requestGameplayPointerLock();
    // Fullscreen consumes the click's activation, so it follows the lock.
    enterFullscreen();
    if (arrival) {
      heroTransitionActive = true;
      clearFlightInput();
      spaceCtl.enabled = false;
      arrival.start();
      await lockAttempt;
      return;
    }
    // One-shot cinematic: pull the camera back from the home planet's limb to
    // the full-orbit spawn frame while the ship slides into formation.
    startHeroPullBack(() => {
      // A denied initial request falls back to the next canvas click; controls
      // must be enabled so that click can actually reach SpaceControls.
      spaceCtl.enabled = state === 'space';
      // The ship has slid into formation — fade cockpit chrome in now instead
      // of snapping it on at the start of the pull-back.
      ui.revealChrome();
    });
    await lockAttempt;
  },
  onLand: () => { if (state === 'landing') landingHurried = true; else tryLand(); },
  onRouteWarp: () => beginSelectedWarp(),
  onRouteRift: () => beginSelectedRift(),
  onRouteCancel: () => clearPendingRoute(),
  onContinue: () => continueVoyage(),
  onApplyGraphics: (settings) => {
    const restart = graphicsRestartNeeded(graphicsSettings, settings);
    const saved = writeGraphicsSettings(settings);
    // An explicit player change takes precedence over a launch shortcut.
    const url = new URL(location.href);
    if (url.searchParams.has('quality') || url.searchParams.has('fsr')) {
      url.searchParams.delete('quality');
      url.searchParams.delete('fsr');
      history.replaceState(history.state, '', url);
    }
    if (restart) {
      leaveNote(here());
      setTimeout(() => location.reload(), 180);
      return;
    }
    const reset = graphicsSettings.fsr !== saved.fsr || graphicsSettings.adaptive !== saved.adaptive
      || graphicsSettings.target !== saved.target;
    // A live change can replace temporal targets without a window resize.
    menuFramesLeft = 6;
    const detailChanged = JSON.stringify(graphicsSettings.overrides) !== JSON.stringify(saved.overrides);
    Object.assign(graphicsSettings, saved);
    if (detailChanged) {
      QUALITY_PROFILE = resolveQualityProfile(saved, gpuName, qualityDisplay);
      applyTerrainDetail(QUALITY_PROFILE);
      if (QUALITY_PROFILE.ao && !nodePipeline.gtaoPass && qs.get('post') !== '0' && qs.get('gtao') !== '0') {
        nodePipeline.gtaoPass = nodePipeline.post.ensureGtao(camera);
      }
      // Preserve current adaptive reductions. Switching a light must not
      // temporarily promote all the other effects to their maximum level.
      if (!reset) applyAdaptiveStage(adaptiveStage);
      nodePipeline.invalidateTemporalHistory('graphics-detail');
    }
    if (useFsr) nodePipeline.fsrSharpness = saved.sharpness ? saved.sharpness / 100 : null;
    if (reset) {
      adaptation = adaptationPlan(saved, scalesWithPreset, displayPixels(), QUALITY_PROFILE);
      adaptiveGovernor.maxStage = adaptation.maxStage;
      adaptiveGovernor.allowDprSteps = adaptation.allowDprSteps;
      adaptiveGovernor.setTargetFrameMs(targetFrameTime());
      resetAdaptiveQuality();
    }
  },
});
// Surface a clickable low-power GPU hint on the hero start page and inside
// graphics settings regardless of manual quality preset, so the player can
// always discover the discrete-GPU setup tutorial when running on integrated
// or software graphics.
ui.setHeroPerfHint(LOW_POWER_GPU, gpuName, { quality: graphicsSettings.quality });
ui.setGraphicsSettings(graphicsSettings, QUALITY_PROFILE, {
  gpu: gpuName,
  lowPowerGpu: LOW_POWER_GPU,
  recommendedQuality: RECOMMENDED_QUALITY,
  renderScale: (draft) => steadyRenderScale(draft, resolveQualityProfile(draft, gpuName, qualityDisplay), displayPixels()),
});
// The maps of worlds and the marks on them: one set, for the star map and for the wrist.
const worldCharts = new Charts(new ChartCard(() => renderer.backend?.device ?? null)), worldPlaces = new Places();
starMap = new StarMap({
  getUniverse: () => universe,
  getNav: () => nav,
  getSeed: () => SEED,
  getState: () => state,
  getTime: () => celestialClock.hours,
  onRequestClose: () => closeStarMap(),
  onPortTarget: id => {
    const port = findPort(universe.system.ports, id);
    if (!port) return;
    closeStarMap();
    if (state !== 'space') return setPlan({ star: universe.system.star, port, label: `${port.site.name} · ${port.bay.id}` });
    setCourse({ port });
  },
  charts: worldCharts, places: worldPlaces,
  worlds: new SystemWorlds({ live: (starId, bodyId) => universe.system?.star.id === starId ? universe.system.bodyById.get(bodyId) : null,
    tuning: (starId, bodyId) => universe.bodyTuning?.(starId, bodyId) }),
  getHere: () => wristMap.standing(),
  onGoal: (goal, flown) => wristMap.goal(goal, flown),
  getCourse: () => voyageNav.goal ?? planned(),
  onClearCourse: () => {
    voyageNav.clear(); flightPlan = null;
    if (state === 'space') ui.setHint(spaceControlHint, false);
  },
  onWarpTarget: (star, bodyId = null, destination = null) => {
    closeStarMap(star.id === universe.system.star.id || !manualCrossing);
    if (state === 'space') headFor(star, bodyId, destination); else setPlan({ star, bodyId, destination });
  },
});
/** The ship is flying: her course is set, or laid out where there is a choice of ways. */
function headFor(star, bodyId = null, destination = null) {
  const { system } = universe;
  if (star.id !== system.star.id) return setPendingRoute(star, bodyId, destination);
  let target = system.bodyById.get(bodyId);
  if (!target && bodyId) {
    target = system.buildBody(bodyId, { deferRoots: true });
    if (target && !target.isBlackHole) {
      target.group.visible = false;
      deferredSystemWarmQueue.push({ system, body: target });
    }
  }
  if (target) setCourse(target.isBlackHole ? { hole: target } : { body: target, destination });
}

// ---- where one means to go, chosen before the ship flies --------------------------
/** plan: { star, bodyId, destination } or { star, port }. It becomes her course once she is under way. */
function setPlan(plan) {
  const spec = generateSystemSpec(SEED, plan.star), body = plan.bodyId && [...spec.bodies].find(({ bodyId }) => bodyId === plan.bodyId);
  flightPlan = { ...plan, name: plan.port?.site.name ?? body?.name ?? spec.name, label: plan.label ?? [body?.name ?? spec.name, plan.destination?.label].filter(Boolean).join(' · ') };
  ui.setHint(() => t('course.planned', { name: localName(flightPlan?.label ?? '') }), false); farshore?.redraw();
}
// The same as the star map asks for a course
function planned() {
  if (!flightPlan) return null; const { star, bodyId, destination, port, label } = flightPlan, here = star.id === universe.system.star.id;
  return { label, destination, ...(port ? { port } : here ? { body: { bodyId } } : { star, bodyId }) };
}
/** In a frame of flight with the helm one's own. */
function followPlan() {
  if (!flightPlan || state !== 'space' || departure || arrival || !spaceCtl.enabled || pendingRoute || riftRoute || voyageNav.goal || shipView.helm) return;
  const { star, bodyId, destination, port } = flightPlan; flightPlan = null; if (port) setCourse({ port }); else headFor(star, bodyId, destination); farshore?.redraw();
}
function requestBrake() {
  if (state !== 'space' || paused || starMap?.isOpen || pendingRoute) return;
  if (riftRoute && !riftRoute.arrived) cancelRiftRoute();
  else if (spaceCtl.enabled) {
    const cruise = spaceCtl.cruise || spaceCtl.voyage;
    worldCourse.release('taken');
    spaceCtl.toggleBrake();
    if (cruise) ui.setHint(spaceControlHint, false);
  }
}
// The drive key: to the locked destination when there is one, else straight
// ahead at cruise. True when the navigator answered it.
const driveTeller = new DriveTeller();
const driveClear = () => driveClearance(nearest, nearestAlt);
// A short press is for the drive; held down, what one looks at becomes the destination (below). Where there
// is nothing to choose it does not wait to see which of them it is.
let driveDown = 0;
function holdDrive() {
  if (state !== 'space' || paused || !spaceCtl.enabled || spaceCtl.voyage || spaceCtl.program || spaceCtl.fieldSpeed > 0 || pulseBurst || riftRoute || pendingRoute || arrival) return pressDrive();
  driveDown = performance.now();
  return false;
}
window.addEventListener('keyup', (e) => {
  if (e.code !== 'KeyG' || !driveDown) return;
  const held = pointing.held; driveDown = 0;
  if (held) takePicked(); else pressDrive();
});
window.addEventListener('blur', () => { driveDown = 0; });
function pressDrive() {
  if (state !== 'space' || paused || !spaceCtl.enabled || pulseBurst || riftRoute || pendingRoute) return false;
  worldCourse.release('taken');
  if (!spaceCtl.cruise && voyageNav.toggle()) return true;
  if (!spaceCtl.cruise && !spaceCtl.world && driveClear() < DRIVE.takeover) {
    ui.setHint(() => t('hint.needClearance'), false);
    driveTeller.refused();
  } else {
    spaceCtl.toggleCruise();
    ui.setHint(spaceControlHint, false);
  }
  return false;
}
// The ship's program: it takes her to the place on this world that is marked, and lets go
// again when the key is pressed once more or a hand is laid on the controls.
function pressProgram() {
  if (state !== 'space' || paused || !spaceCtl.enabled || pulseBurst || riftRoute || pendingRoute || spaceCtl.voyage) return;
  if (spaceCtl.program) worldCourse.release('taken');
  else if (!placeHere() && voyageNav.goal) voyageNav.toggle();
  else worldCourse.engage(nav);
}
const pauseOverlay = document.getElementById('pause-overlay');
const pausePanel = pauseOverlay.querySelector('.pause-panel');
const pauseStatus = document.getElementById('pause-status');
const resumeButton = document.getElementById('resume-btn');
const hoverButton = document.getElementById('pause-hover-btn');
const radioButton = document.getElementById('pause-radio-btn');
const photoButton = document.getElementById('pause-photo-btn');
function isShipRadioState(s = state) {
  return ['space', 'landing', 'landed', 'takeoff', 'warp', 'shipwalk'].includes(s);
}
/** At the wheel of the rover, which has the same set in its dash. */
function atRoverWheel() {
  return state === 'walk' && motorPool?.ride.stage === 'drive';
}
function canUseRadio() {
  return loadingCleared
    && !document.body.classList.contains('hero-active')
    && !arrival && !fleet.isOpen && !starMap?.isOpen && !photoMode.active
    && (isShipRadioState(state) || atRoverWheel() || state === 'walk' && wristMap.suitRadio);
}
const MOUSE_STATES = ['space', 'hangar', 'walk', 'skydive', 'spacewalk', 'shipwalk', 'landed'];
let radioEscHeld = false;
const radioUI = new ShipRadioUI({
  radio,
  onUserGesture: unlockAudio,
  onOpen: () => pageRaised(),
  onClose: ({ restoreInput = true } = {}) => pageLowered(restoreInput && !radioEscHeld),
});
/** A page has been laid over the picture: the hands are the reader's, and the game goes on. */
function pageRaised() {
  if (paused) {
    paused = false;
    presentedFrames.setPaused(false, performance.now());
    closePanel(pauseOverlay, { kind: 'pause' });
    ui.showGraphicsSettings?.(false);
    audio.setPaused(false);
    music.setPaused(false);
    radio.setGamePaused(false);
  }
  clearFlightInput();
  spaceCtl.enabled = false;
  shipView.clearFreeLook();
  ui.setCrosshair(false);
  if (document.pointerLockElement) document.exitPointerLock();
}
async function pageLowered(restoreInput = true) {
  clearFlightInput();
  spaceCtl.enabled = state === 'space' && !paused && !starMap?.isOpen;
  ui.setCrosshair(state === 'space' || state === 'walk' || state === 'skydive');
  if (restoreInput) await takeMouse();
}
async function takeMouse() {
  if (document.hidden || paused || window.NMS_NOLOCK || !pointerLockInput || document.pointerLockElement || !MOUSE_STATES.includes(state)) return;
  try { await renderer.domElement.requestPointerLock(); } catch { /* next click can reacquire */ }
}
// Escape also releases browser pointer lock; hold recovery until keyup so
// closing the radio drawer with Esc never leaks into pauseGame().
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !(radioUI.isOpen || radioEscHeld)) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  radioEscHeld = true;
  radioUI.close({ restoreInput: false });
}, true);
window.addEventListener('keyup', (e) => {
  if (e.key !== 'Escape' || !radioEscHeld) return;
  radioEscHeld = false;
  if (!screenUp() && !starMap?.isOpen && !fleet.isOpen) void takeMouse();
}, true);
window.addEventListener('blur', () => { radioEscHeld = false; });
radioButton?.addEventListener('click', () => {
  if (!canUseRadio()) return;
  unlockAudio();
  radioUI.open();
});
hoverButton.addEventListener('click', async () => {
  if (paused && await resumeGame()) tryLand({ hover: true });
});
document.getElementById('pause-album-btn')?.addEventListener('click', () => { if (paused) openAlbum('photos'); });
photoButton?.addEventListener('click', () => {
  if (paused) takePictures();
});

function nearbyBlackHole(position = nav.pos) {
  let closest = null;
  let distance = Infinity;
  for (const object of universe.system?.compactObjects || []) {
    const d = position.distanceTo(object.posUniv);
    if (d < distance) { closest = object; distance = d; }
  }
  return closest && distance < closest.spec.accretionRadius * 7 ? closest : null;
}

let starThermalHintAt = 0;
let starThermalZoneActive = false;

function nearbyStar(position = nav.pos) {
  let bestView = null;
  let bestRatio = Infinity;
  let bestDist = Infinity;
  for (const view of universe.system?.starViews || []) {
    const r = Math.max(view.spec.radiusRender || 1, 1);
    const d = position.distanceTo(view.positionUniv);
    const ratio = d / r;
    if (ratio < bestRatio) {
      bestView = view;
      bestRatio = ratio;
      bestDist = d;
    }
  }
  return bestView ? { view: bestView, dist: bestDist, ratio: bestRatio } : null;
}

resumeButton.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || !paused) return;
  // Pointer Lock can cancel the click that follows pointerdown. Complete the
  // whole resume transaction from the trusted pointer gesture so the cursor
  // can never be captured while the pause surface remains open.
  resumeGame();
});

// Camera-relative mining ray against the deterministic procedural surface.
// It intentionally reports only the contact distance for now; a future mining
// system can use the same value to select deposits and apply extraction work.
function surfaceBeamDistance(maxDistance = 72) {
  const planet = walkCtl.planet;
  if (state !== 'walk' || !planet) return maxDistance;
  _v.set(0, 0, -1).applyQuaternion(nav.quat);
  planet.worldOffsetToLocal(_v, _v2).normalize();
  for (let distance = 1.5; distance <= maxDistance; distance += 1.5) {
    _v3.copy(walkCtl.posLocal).addScaledVector(_v2, distance);
    const radius = _v3.length();
    _up.copy(_v3).multiplyScalar(1 / Math.max(radius, 1));
    if (radius <= planet.surfaceRadius(_up)) return distance;
  }
  return maxDistance;
}
resumeButton.addEventListener('click', (event) => {
  // Keyboard activation has no pointerdown and reports detail === 0.
  if (event.detail === 0) resumeGame();
});
document.getElementById('pause-map-btn').addEventListener('click', async () => {
  if (paused) {
    paused = false;
    presentedFrames.setPaused(false,performance.now());
    closePanel(pauseOverlay, { kind: 'pause' });
    audio.setPaused(true);
    // Opening the star map from the pause menu should restore BGM (which was
    // paused by pauseGame) and let the director switch to the starmap theme.
    music.setPaused(false);
    radio.setGamePaused(false);
  }
  openStarMap();
});

// What the sky over whoever plays is going to do (src/sky-watch.js).
const skyWatch = new SkyWatch({
  spec: () => universe.system?.spec, hours: () => celestialClock.hours,
  fits: (id) => { const body = universe.system.bodyById.get(id); return !!body?.height && !body.isGasGiant; },
  lands: (id, dir, sun) => {
    const body = universe.system.bodyById.get(id); if (!body?.height) return true;
    return !(body.hasLiquid && body.height(dir, 256) <= body.seaLevel + 2) && (!sun || openTo(sun, dir, body.R, (d) => Math.max(body.height(d, 2048), body.hasLiquid ? body.seaLevel : -Infinity)));
  },
});

// Which world of the catalogue the sky is seen from, and where on it: { world, id, up }.
function underTheSky(body) {
  const known = (id) => universe.system?.spec?.bodies?.some((spec) => spec.bodyId === id);
  // Floating habitats are not catalogue bodies; observe from the parent world instead.
  const world = known(body?.bodyId) ? body : known(body?.parentPlanet?.bodyId) ? body.parentPlanet : null;
  if (!world) return null;
  const local = state === 'walk' && walkCtl.planet === world ? walkCtl.posLocal
    : (state === 'landed' || state === 'shipwalk') && ship.parkedPlanet === world && ship.parkedLocal ? ship.parkedLocal
      : world.worldPositionToLocal(world === body ? nav.pos : body.posUniv, new THREE.Vector3());
  return { world, id: world.bodyId, up: local.clone().normalize() };
}
const skyOverMe = () => underTheSky(walkCtl.planet || ship.parkedPlanet || nearest || focusPlanet);

function localSolarTimeAt(body, worldPosition = null) {
  if (!body) return null;
  const surface = worldPosition
    ? body.worldPositionToLocal(worldPosition, new THREE.Vector3()).normalize()
    : new THREE.Vector3(1, 0, 0);
  const sun = body.sunDirLocal.clone();
  surface.y = 0; sun.y = 0;
  if (surface.lengthSq() < 1e-7 || sun.lengthSq() < 1e-7) return body.sunDirLocal.y >= 0 ? 12 : 0;
  surface.normalize(); sun.normalize();
  const angle = Math.atan2(new THREE.Vector3().crossVectors(sun, surface).y, sun.dot(surface));
  return ((12 + angle * 12 / Math.PI) % 24 + 24) % 24;
}

// Words for whoever asked: under the buttons of the pause menu, or in the picture.
const answer = (words) => (paused ? say(pauseStatus, words) : ui.setHint(words, false));
const fromNow = (hours) => { const wait = Math.max(1, hours - celestialClock.hours); return wait < 48 ? t('time.inHours', { n: Math.round(wait) }) : t('time.inDays', { n: Math.round(wait / 24) }); };
const howMuch = (hidden) => (hidden > 0.985 ? t('time.much.all') : t('time.much.part', { percent: Math.round(hidden * 100) }));

function waitForSolarEvent(kind) {
  const at = skyOverMe(), target = at && skyWatch.horizon(at, kind);
  if (target == null) { answer(() => t(at ? 'time.noHorizon' : 'time.noBody')); return false; }
  return beginTimeWarp(kind, at.world, target);
}

// To the hour of the next eclipse, where one is seen from here. Where none is, to the place
// from which one is: it becomes what the traveller is bound for ('goal').
function waitForEclipse() {
  const at = skyOverMe(), next = at && skyWatch.eclipse(at), away = next?.away ?? next?.other;
  if (next?.here) {
    const { arrive, deep, by } = next.here, look = () => t('time.lookUp', { by: localName(by.name), way: t('way.' + wayTo(at.up, at.world.sunDirLocal, 1).way) });
    if (arrive > celestialClock.hours + 0.15) return beginTimeWarp('eclipse', at.world, arrive, look);
    if (deep > celestialClock.hours - 0.1) { answer(look); return true; }
  }
  if (!away) { answer(() => t(at ? 'time.noEclipse' : 'time.noBody')); return false; }
  const world = next.other ? universe.system.bodyById.get(next.other.id) : at.world, { deep, hidden, by } = away;
  const words = () => t(next.other ? 'time.eclipseElsewhere' : 'time.eclipseAway', { distance: distanceText(at.up.angleTo(away.dir) * at.world.R), world: localName(world.name),
    when: fromNow(deep), by: localName(by.name), much: howMuch(hidden) });
  wristMap.bind({ key: Places.key(universe.system.star?.id, world.bodyId), kind: 'eclipse', dir: away.dir, event: { deep, hidden, by: by.bodyId } }, words);
  if (paused) say(pauseStatus, words);
  return next.other ? true : 'goal';
}

document.getElementById('wait-sunrise-btn').addEventListener('click', () => waitForSolarEvent('sunrise'));
document.getElementById('wait-sunset-btn').addEventListener('click', () => waitForSolarEvent('sunset'));
document.getElementById('wait-eclipse-btn').addEventListener('click', waitForEclipse);

function clearFlightInput() {
  for (const code in keys) keys[code] = false;
  spaceCtl.boosting = false;
  spaceCtl.firing = false;
  spaceCtl.firePressed = false;
  spaceCtl.clearTransientInput(inFlight());
  cancelPulseBurst();
  spaceCtl.wheelImpulse = 0;
  // The starmap freezes simulation. Releasing controls must not stop the ship.
  walkCtl.hSpeed.set(0, 0, 0);
}

// The world whose air the ship is in, or whose ground it stands on: a map opened aboard is of
// that world. On foot the wrist has the map of it, and this one is of the galaxy.
function worldAbout() {
  if (!['space', 'landed', 'shipwalk'].includes(state)) return null;
  const planet = state === 'space' ? nearest : ship.parkedPlanet || nearest;
  if (!planet?.bodyId || planet.isBlackHole || nearestAlt >= Math.max(planet.atmoHeight || 0, planet.R * .02)) return null;
  return { bodyId: planet.bodyId, dir: wristMap.standing()?.self ?? null };
}

function openStarMap() {
  if (pendingRoute || departure && !['hangar', 'landed'].includes(state) || arrival || !starMap || starMap.isOpen || paused || riftRoute?.arrived || ['warp', 'landing', 'takeoff', 'skydive', 'spacewalk'].includes(state)) return;
  if (radioUI.isOpen) radioUI.close({ restoreInput: false });
  if (farshore?.isOpen) farshore.close();
  if (riftRoute) cancelRiftRoute();
  cancelTimeWarp();
  clearFlightInput();
  spaceCtl.enabled = false;
  audio.setPaused(true);
  ui.setCrosshair(false);
  starMap.open(worldAbout());
  // Turning onto a route can bring an unseen departure port into view.
  // Prime its already-loaded shell while the map covers the flight camera.
  prewarmHomePort(currentPort());
  if (document.pointerLockElement) document.exitPointerLock();
}

async function closeStarMap(restoreInput = true) {
  if (!starMap?.isOpen) return;
  starMap.close();
  clearFlightInput();
  audio.setPaused(false);
  spaceCtl.enabled = state === 'space';
  ui.setCrosshair(state === 'space' || state === 'walk' || state === 'skydive');
  if (restoreInput) await takeMouse();
}

window.addEventListener('ui-sound', (event) => audio.playUi?.(event.detail));

function photoAnchorBodyForState() {
  // An armed shutter advances the weather clock. At atmospheric altitudes
  // the paused aircraft and the free lens must share the same rotating frame.
  if (inFlight() && !(nearest && nearestAlt < nearest.atmoHeight * 0.24)) return null;
  const candidate = state === 'walk' ? walkCtl.planet
    : state === 'skydive' ? skydiveCtl.planet
      : (state === 'landed' || state === 'shipwalk') ? (ship.parkedPlanet || nearest)
        : nearest;
  return candidate && universe.planets().includes(candidate) ? candidate : null;
}

function formatSolarClock(hours) {
  if (!Number.isFinite(hours)) return '—';
  const wrapped = ((hours % 24) + 24) % 24;
  const hh = Math.floor(wrapped);
  const mm = Math.floor((wrapped - hh) * 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

// Scenic visits use a separate game instance with a non-persistent clock.
// No player inventory, route, progress or credentials travel with the lens.
let tracking = null, cutFrame = 0;
const viewScratch = new THREE.Vector3();

function validateScenery(v) {
  const star = universe.starById(v.system);
  if (!star) throw Error(t('visit.noSystem'));
  const spec = star.id === universe.system.star.id ? universe.system.spec : generateSystemSpec(SEED,star);
  const target = spec.bodies.find(b => b.bodyId === v.body);
  if (!target) throw Error(t('visit.noBody'));
  if (Math.hypot(...v.eye) < target.radius * 0.65) throw Error(t('visit.inside'));
  return localName(spec.name) + ' · ' + localName(target.name || v.body);
}

function shareScenery(full, fov = 62) {
  const body = photoEntry?.body || nearest;
  if (!body?.bodyId || SEED !== CANONICAL_WORLD_SEED) return null;
  const place = delta => body.worldPositionToLocal(viewScratch.copy(nav.pos).add(delta),new THREE.Vector3())
    .toArray().map(x => Number(x.toFixed(3)));
  const orient = q => body.frameOrientation.clone().invert().multiply(q).normalize()
    .toArray().map(x => Number(x.toFixed(8)));
  const include = full && ship.group.visible && ship.group.position.distanceTo(camera.position) < 8000;
  const data = {
    body: body.bodyId, system: universe.system.star.id, hours: celestialClock.hours,
    eye: place(camera.position), q: orient(camera.quaternion), fov: full ? camera.fov : fov,
    mode: full ? photoMode.shot.mode : 'free', target: full ? photoMode.shot.target : 'limb',
    phase: full ? photoMode.shot.phase : 0,
    weather: [weatherFilm.uFilm.value.x,weatherFilm.uGlassWet.value.x,weatherFilm.uRainBody.value.w,
      weatherFilm.uGlassWet.value.z].map(x => Number(x.toFixed(5))),
    optics: full ? shotOptics(photoMode.settings) : { showShip: false },
    ...(include ? { hull: place(ship.group.position), hq: orient(ship.group.quaternion), gear: ship.gearT || 0, sweep: ship.sweepAngle || 0 } : {}),
  };
  return viewLink(encodeView(data));
}

function photoReady(settled = false) {
  const body = photoEntry?.body || nearest;
  if (!loadingCleared || frameNo <= cutFrame + 2 || !universe.system.built) return false;
  if (!body?.lod || body.isGasGiant) return true;
  const terrain = body.lod.debugStats?.();
  return !terrain || ((!settled || !terrain.activeMorphs) && terrain.visibleMaxLevel >= (body.lod._forceLevel || 0) &&
    (terrain.pending < 5 || frameNo > cutFrame + 36));
}

function setShotCamera(shot, dt, live) {
  if (shot.mode === 'free' || shot.still) return;
  if (shot.mode === 'orbit') shot.phase = (shot.phase + dt) % 32;
  const ratio = ASPECT_OPTIONS.find(o => o.key === photoMode.settings.aspect)?.ratio;
  const crop = cropRect(camera.aspect * 1000,1000,ratio);
  const frame = composeFlightShot({
    ...shot, ship, system: universe.system, nav, body: photoEntry?.body || nearest,
    aspect: live ? camera.aspect : crop.w / 1000, frameHeight: live ? 1 : crop.h / 1000,
    fov: live ? shot.fov : photoMode.rig.fov, elapsed: shot.phase,
  });
  const a = shot.previous && !['wing','engine','gear','tripod'].includes(shot.mode)
    ? 1 - Math.exp(-dt * 13) : 1;
  if (a < 1 && shot.previous.eye.distanceTo(frame.eye) < 280) {
    frame.eye.lerp(shot.previous.eye, 1-a);
    frame.rotation.slerp(shot.previous.rotation,1-a);
  }
  shot.previous = frame;
  camera.position.copy(frame.eye);
  camera.quaternion.copy(frame.rotation);
  camera.fov = frame.fov;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
}

function stopTracking() {
  if (!tracking) return;
  document.body.classList.toggle('hide-hud',tracking.hideHud);
  ship.debugHidden = tracking.hidden;
  ship.group.visible = !ship.debugHidden && !ship.orbitalStandby;
  camera.fov = tracking.restoreFov;
  camera.updateProjectionMatrix();
  tracking.notice?.remove();
  tracking = null;
  nodePipeline.invalidateTemporalHistory('leave-tracking');
}

function startTracking() {
  if (photoMode.shot.mode === 'free' || !['space','landed'].includes(state) || scenicVisit) {
    photoMode._showToast(t('photo.trackInShip'));
    return;
  }
  const shot = { ...photoMode.shot, fov: photoMode.rig.fov, hidden: photoEntry.shipHidden,
    restoreFov: photoEntry.fov, hideHud: photoEntry.hideHud };
  exitPhotoMode();
  tracking = shot;
  document.body.classList.add('hide-hud');
  ship.debugHidden = shot.mode === 'landmark';
  const notice = document.createElement('button');
  notice.className = 'pm-tracking-notice';
  say(notice, () => t('photo.backToCockpit'));
  notice.addEventListener('click',stopTracking);
  document.body.append(notice);
  tracking.notice = notice;
  setTimeout(() => notice.remove(),2400);
}

function restoreScenery(v) {
  validateScenery(v);
  if (universe.system.star.id !== v.system) universe.setSystem(universe.starById(v.system),false,{ fadeInPlanets: false });
  const sys = universe.system;
  while (!sys.built) sys.buildNext();
  sys.updateCelestial(v.hours);
  const body = sys.bodyById.get(v.body);
  if (!body || (['pair','landmark'].includes(v.mode) && v.target === 'port' && !sys.ports.length)) throw Error(t('visit.noTarget'));
  const eye = new THREE.Vector3().fromArray(v.eye);
  if (!body.isGasGiant) {
    const floor = Math.max(body.surfaceRadius(eye.clone().normalize()),body.seaRadius || 0);
    if (eye.length() < floor - 16) throw Error(t('visit.underground'));
    if (eye.length() < floor + 0.35) eye.setLength(floor + 0.35);
  }
  body.localPositionToWorld(eye,nav.pos);
  nav.quat.copy(body.frameOrientation).multiply(new THREE.Quaternion().fromArray(v.q)).normalize();
  nav.vel.set(0,0,0);
  universe.updateRelative(nav.pos);
  focusPlanet = spaceCtl.focus = body;
  spaceCtl.enabled = false;
  ship.debugHidden = !v.hull;
  v.anchor = body;
  v.pose = nav.quat.clone();
  v.position = nav.pos.clone();
  if (v.hull) {
    v.shipPos = body.localPositionToWorld(new THREE.Vector3().fromArray(v.hull),new THREE.Vector3()).sub(nav.pos);
    v.shipQuat = body.frameOrientation.clone().multiply(new THREE.Quaternion().fromArray(v.hq)).normalize();
  }
}

function openVisit() {
  const v = scenicVisit;
  if (!v || v.started || !loadingCleared || !v.anchor || !canEnterPhotoMode()) return;
  v.started = true;
  nav.pos.copy(v.position);
  nav.quat.copy(v.pose);
  camera.position.setScalar(0);
  camera.quaternion.copy(v.pose);
  camera.fov = v.fov;
  if (v.weather) restoreFilm(v.anchor,v.weather);
  enterPhotoMode();
  photoMode.setSettings({ ...v.optics, fov: v.fov, showShip: !!v.hull });
  photoMode.director.set({ mode: v.mode, target: v.target, phase: v.phase, still: true, tripod: {} });
  photoMode._showToast((v.build !== VERSION ? t('visit.otherBuild') : '') + t('visit.back'));
}

/** On foot the eye is the lens, and one walks with it; anywhere else, or asked for by name, it flies free. */
function takePictures(event = null) {
  if (!paused && wristMap?.after(() => takePictures())) return true;
  if (!fieldCamera || !onFootWithHands()) return enterPhotoMode();
  if (paused) { void resumeGame().then((ok) => { if (ok) fieldCamera.raise(); }); return true; }
  return fieldCamera.key(event) || enterPhotoMode();
}
const onFootWithHands = () => state === 'walk' && !!walkCtl.planet && !departure && !arrival && !scenicVisit && !photoMode.active && !outings.aboard && !outings.picking && !astride()?.stage
  && !walkCtl.swimming && walkCtl.swimBlend < .05;

function canEnterPhotoMode() {
  return loadingCleared
    && !document.body.classList.contains('hero-active')
    && !arrival && !fleet.isOpen && !starMap?.isOpen
    && !pendingRoute && !riftRoute && !pulseBurst
    && !departure && !contextLost && Boolean(universe?.system)
    && ['space', 'walk', 'landed', 'shipwalk', 'skydive', 'spacewalk'].includes(state);
}

// The photo controller owns the temporary fields. Gameplay references
// (including collision queries) still use these same bindings.
function applyTerrainDetail(profile) {
  materialBudget.leafMip = profile.leafMip;
  materialBudget.compactWater = profile.waterQuality === 'performance';
  materialBudget.compact = profile.surfaceQuality === 'performance' && profile.shadowQuality === 'performance';
  setTerrainScreenError(profile.terrainScreenError, profile.terrainQuality === 'performance');
  groundView.frameLimit = groundPageBudgets[profile.terrainQuality];
  const economical = profile.terrainQuality === 'performance';
  if (groundView.economical === economical) return;
  groundView.economical = economical;
  for (const body of universe.planets()) body.terrainMaterial?.userData.wgslWorld?.setEconomical?.(economical);
}

function photoQualityContext() {
  const base = QUALITY_PROFILE, stage = adaptiveStage, locked = adaptiveQualityLocked;
  const effects = qs.get('post') !== '0' && qs.get('gtao') !== '0';
  return {
    base, overrides: graphicsSettings.overrides, pipeline: nodePipeline, camera, effects,
    fields: { scatter, farFlora, rockField, plantField },
    terrain: universe.planets().flatMap(p => [p.lod, p.waterLod]).filter(lod => lod?.roots),
    available: () => !pipelineResourcesBusy() && pendingRenderDpr === null,
    streaming: () => !photoReady(true) || pendingChunks() || frameNo - lastBuildFrame < 4
      || nearest?.nearWaterPatch?.debugStats?.().pending || geometryPages.pending,
    apply(profile, fields) {
      const restore = profile === base;
      adaptiveQualityLocked = restore ? locked : true;
      QUALITY_PROFILE = profile;
      atmospherePass.airSamples = airSampleShare(profile.liteClouds.steps);
      ({ scatter, farFlora, rockField, plantField } = fields);
      applyTerrainDetail(profile);
      applyAdaptiveStage(restore ? stage : 0, { detailsOnly: true });
      nodePipeline.invalidateTemporalHistory('photo-quality');
    },
  };
}

const photoMode = new PhotoMode({
  host: {
    share: shareScenery,
    canArm: () => !scenicVisit && !!photoEntry?.body?.weatherField?.synoptic
      && nearestAlt < photoEntry.body.atmoHeight * 0.22,
    validateView: validateScenery,
    cut: () => { cutFrame = frameNo; nodePipeline.invalidateTemporalHistory('shot-cut'); },
    ready: photoReady,
    preview: photoQualityContext,
    track: startTracking,
    context: () => {
      const body = photoEntry?.body || nearest || null;
      let timeLabel = t('save.orbit');
      if (body && !body.isGasGiant) {
        const camWorld = _photoCamWorld.copy(nav.pos).add(camera.position);
        const h = localSolarTimeAt(body, camWorld);
        if (h != null) timeLabel = t('time.local', { time: formatSolarClock(h) });
      }
      return {
        system: localName(universe.system?.name || ''),
        body: localName(body?.name || ''),
        timeLabel,
      };
    },
    timeAvailable: () => {
      const body = photoEntry?.body;
      return Boolean(body && !body.isGasGiant
        && ['walk', 'skydive', 'spacewalk', 'landed', 'shipwalk'].includes(photoEntry?.state));
    },
    timeDisabledReason: () => t('photo.timeOnSurface'),
    setTimeFraction: (fraction) => {
      const body = photoEntry?.body;
      if (!body || body.isGasGiant || !photoEntry) return t('save.orbit');
      const period = Math.max(1, body.spec?.rotationPeriodHours || body.rotationPeriodHours || 24);
      const h = photoEntry.hours + fraction * period;
      waterInteraction.clear();
      underwaterEffects.clearSpray();
      celestialClock.set(h);
      universe.update(nav.pos, false, h);
      if (photoEntry.state === 'walk' && walkCtl.planet === body) {
        walkCtl.planet.localPositionToWorld(walkCtl.posLocal, nav.pos);
        nav.quat.copy(walkCtl.planet.frameOrientation).multiply(walkCtl.quat);
      } else if (photoEntry.state === 'skydive' && skydiveCtl.planet === body) {
        skydiveCtl.planet.localPositionToWorld(skydiveCtl.posLocal, nav.pos);
        nav.quat.copy(skydiveCtl.planet.frameOrientation).multiply(skydiveCtl.quat);
      } else if ((photoEntry.state === 'landed' || photoEntry.state === 'shipwalk')
        && ship.parkedPlanet === body && ship.parkedLocal) {
        ship.parkedPlanet.localPositionToWorld(ship.parkedLocal, ship.parkedPosUniv);
        ship.parkedQuat.copy(ship.parkedPlanet.frameOrientation).multiply(ship.parkedLocalQuat);
        shipView.tick(0, {
          nav,
          boardedViaRamp: false,
          landed: !ship.orbitalStandby && !!ship.parkedPosUniv && ship.parkAmt > 0.98,
          seatedOnPad: photoEntry.state === 'landed',
          planet: ship.parkedPlanet,
        });
      }
      universe.updateRelative(nav.pos);
      body.localPositionToWorld(photoMode.rig.position, _photoCamWorld);
      const solar = localSolarTimeAt(body, _photoCamWorld);
      return solar != null ? t('time.local', { time: formatSolarClock(solar) }) : t('save.orbit');
    },
    hasPlayer: () => ['walk', 'skydive', 'spacewalk', 'shipwalk', 'landed'].includes(photoEntry?.state || state),
    hasShip: () => !ship.orbitalStandby,
    onExit: () => exitPhotoMode(),
    inHand: () => photoEntry?.state === 'walk' && !!fieldCamera && !scenicVisit && !outings.aboard && !astride()?.stage && !walkCtl.swimming,
    takeInHand: () => exitPhotoMode(() => fieldCamera.raise()),
    seen: (tan) => surveyor.seen(tan),
    keep: (shot) => surveyor.keep(shot),
  },
});

function enterPhotoMode() {
  stopTracking();
  cutFrame = frameNo;
  if (photoMode.active) return true;
  if (!canEnterPhotoMode()) {
    if (loadingCleared && !document.body.classList.contains('hero-active')
      && !arrival && !fleet.isOpen && !starMap?.isOpen) {
      ui.setHint(() => t('photo.unavailable'), true);
    }
    return false;
  }
  if (radioUI.isOpen) radioUI.close({ restoreInput: false });
  if (farshore?.isOpen) farshore.close();
  if (paused) {
    ui.showGraphicsSettings?.(false);
    closePanel(pauseOverlay, { kind: 'pause' });
    music.setPaused(false);
    radio.setGamePaused(false);
  } else {
    pauseGame({ overlay: false });
  }
  cancelTimeWarp();
  clearFlightInput();

  const body = photoAnchorBodyForState();
  const camWorld = new THREE.Vector3().copy(nav.pos).add(camera.position);
  const seaBody = body || (nearest && !nearest.isGasGiant ? nearest : null);
  const underwater = Boolean(
    envUnderwater
    || (seaBody && hasDiveableOcean(seaBody) && camWorld.distanceTo(seaBody.posUniv) < seaBody.seaRadius),
  );
  photoEntry = {
    hideHud: document.body.classList.contains('hide-hud'),
    shipHidden: ship.debugHidden,
    skydiveRigVisible: Boolean(skydiveCtl.rig?.root.visible),
    fov: camera.fov,
    hours: celestialClock.hours,
    clockPersist: celestialClock.persist,
    body,
    seaBodyId: seaBody && hasDiveableOcean(seaBody) ? seaBody.bodyId : null,
    underwater,
    state,
  };

  celestialClock.persist = false;
  const posAnchor = new THREE.Vector3();
  const quatAnchor = new THREE.Quaternion();
  const upAnchor = new THREE.Vector3();
  const centerAnchor = new THREE.Vector3();
  if (body) {
    body.worldPositionToLocal(camWorld, posAnchor);
    body.worldPositionToLocal(nav.pos, centerAnchor);
    const invFrame = new THREE.Quaternion().copy(body.frameOrientation).invert();
    quatAnchor.copy(invFrame).multiply(camera.quaternion).normalize();
    upAnchor.copy(posAnchor).normalize();
  } else {
    posAnchor.copy(camWorld);
    centerAnchor.copy(nav.pos);
    quatAnchor.copy(camera.quaternion).normalize();
    upAnchor.set(0, 1, 0).applyQuaternion(camera.quaternion).normalize();
  }

  const radius = PHOTO_RADIUS[state] ?? PHOTO_RADIUS.space;
  const speed = PHOTO_SPEED[state] ?? PHOTO_SPEED.space;
  const grade = gradePass_?.uniforms ? {
    contrast: gradePass_.uniforms.uContrast?.value ?? 0,
    vignette: gradePass_.uniforms.uVignette?.value ?? 0,
    grain: gradePass_.uniforms.uGrain?.value ?? 0,
    aberration: gradePass_.uniforms.uAberration?.value ?? 0,
  } : {};

  photoMode.open({
    position: posAnchor,
    quaternion: quatAnchor,
    up: upAnchor,
    center: centerAnchor,
    radius,
    fov: camera.fov,
    speed,
    grade,
  });
  document.body.classList.add('photo-mode', 'hide-hud');
  if (skydiveCtl.rig) skydiveCtl.rig.root.userData.external = true;
  nodePipeline.invalidateTemporalHistory('photo-mode-enter');
  return true;
}

/** then: once the game goes on. */
function exitPhotoMode(then = null) {
  if (!photoMode.active) return false;
  const entry = photoEntry;
  if (scenicVisit?.started) {
    // Opened from a view link. Never overwrite another session's save.
    window.close();
    if (!window.closed) location.replace(location.pathname);
    return true;
  }
  photoMode.close();
  photoMode.restoreGrade(gradePass_?.uniforms);
  if (entry) {
    ship.debugHidden = entry.shipHidden;
    ship.group.visible = !ship.debugHidden && !ship.orbitalStandby;
    if (skydiveCtl.rig) skydiveCtl.rig.root.visible = entry.skydiveRigVisible;
    if (Math.abs(celestialClock.hours - entry.hours) > 1e-6) {
      waterInteraction.clear();
      underwaterEffects.clearSpray();
      celestialClock.set(entry.hours);
      universe.update(nav.pos, false, entry.hours);
      universe.updateRelative(nav.pos);
    }
    celestialClock.persist = entry.clockPersist;
    camera.fov = entry.fov;
    camera.updateProjectionMatrix();
    document.body.classList.toggle('hide-hud', entry.hideHud);
  }
  document.body.classList.remove('photo-mode');
  if (skydiveCtl.rig) skydiveCtl.rig.root.userData.external = !!explorerObserver;
  photoEntry = null;
  nodePipeline.invalidateTemporalHistory('photo-mode-exit');
  clearFlightInput();
  resumeGame().then((ok) => {
    if (!ok && paused) {
      openPanel(pauseOverlay, { kind: 'pause' });
      ui.pauseMenu?.reset({ focus: true });
    } else then?.();
  });
  return true;
}

function applyPhotoCamera(rawDt) {
  // A scripted orbit must hold its shutter pose for the history to settle.
  const step = photoMode.holdingPreview ? 0 : clamp(rawDt, 0, 0.1);
  if (!photoMode.holdingPreview) photoMode.update(step);
  const entry = photoEntry;
  const anchorBody = entry?.body && universe.planets().includes(entry.body) ? entry.body : null;

  if (anchorBody) {
    anchorBody.localPositionToWorld(photoMode.rig.position, _photoCamWorld);
    _photoCamQuat.copy(anchorBody.frameOrientation).multiply(photoMode.rig.quaternion).normalize();
  } else {
    _photoCamWorld.copy(photoMode.rig.position);
    _photoCamQuat.copy(photoMode.rig.quaternion);
  }

  const clampBody = anchorBody
    || (nearest && !nearest.isGasGiant && typeof nearest.altitudeAt === 'function' ? nearest : null);
  if (clampBody) {
    _v2.copy(_photoCamWorld).sub(clampBody.posUniv);
    let r = _v2.length();
    if (r > 1) {
      _v3.copy(_v2).multiplyScalar(1 / r);
      const alt = clampBody.altitudeAt(_v2);
      const surfaceR = r - alt;
      let adjusted = false;
      const hasOcean = hasDiveableOcean(clampBody)
        && (!entry?.seaBodyId || entry.seaBodyId === clampBody.bodyId);
      if (hasOcean && entry?.underwater) {
        const minR = surfaceR + 0.35;
        const maxR = Math.max(minR, clampBody.seaRadius - 0.25);
        if (r < minR) { r = minR; adjusted = true; }
        else if (r > maxR) { r = maxR; adjusted = true; }
      } else {
        const minR = hasOcean
          ? Math.max(surfaceR + 0.35, clampBody.seaRadius + 0.25)
          : surfaceR + 0.35;
        if (r < minR) { r = minR; adjusted = true; }
      }
      if (adjusted) {
        _photoCamWorld.copy(clampBody.posUniv).addScaledVector(_v3, r);
        if (anchorBody) {
          anchorBody.worldPositionToLocal(_photoCamWorld, _v);
          photoMode.rig.constrain(_v);
        } else {
          photoMode.rig.constrain(_photoCamWorld);
        }
      }
    }
  }

  camera.position.copy(_photoCamWorld).sub(nav.pos);
  camera.quaternion.copy(_photoCamQuat);
  camera.fov = photoMode.rig.fov;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);

  try {
    setShotCamera(photoMode.shot,step,false);
  } catch (error) {
    photoMode.director.reset();
    photoMode._showToast(error.message);
    photoMode.setSettings({ showShip: true });
  }
  if (photoMode.armed && activeWeather?.flash?.power > 0.09 && photoReady() && !photoMode._captureBusy) {
    photoMode.director.disarm();
    photoMode.requestCapture({ clean: true }).catch(e => photoMode._showToast(e.message));
  }
  if (!photoMode.settings.showPlayer || (state === 'space' && !photoMode.settings.showShip)) {
    surfaceGameplay.fpBody.root.visible = false;
    if (skydiveCtl.rig) skydiveCtl.rig.root.visible = false;
  } else if (skydiveCtl.rig && entry) {
    skydiveCtl.rig.root.visible = entry.skydiveRigVisible;
  }
  ship.debugHidden = Boolean(entry?.shipHidden) || !photoMode.settings.showShip;
  ship.group.visible = !ship.debugHidden && !ship.orbitalStandby;
}

function pauseGame({ overlay = true } = {}) {
  stopTracking();
  if (paused) return;
  // The start page owns the screen; opening the pause surface while it is
  // fading out (or still up) creates the two overlays stacked on top of each
  // other.  Wait until the hand-off to flight is complete.
  if (document.body.classList.contains('hero-active')) return;
  if (radioUI.isOpen) radioUI.close({ restoreInput: false });
  if (farshore?.isOpen) farshore.close();
  if (pulseBurst?.charging) cancelPulseBurst();
  cancelTimeWarp();
  paused = true;
  presentedFrames.setPaused(true,performance.now());
  spaceCtl.enabled = false;
  shipView.clearFreeLook();
  if (overlay) {
    hoverButton.disabled = !canStartJumpHover();
    hoverButton.classList.toggle('hidden', hoverButton.disabled);
    if (radioButton) {
      radioButton.disabled = !canUseRadio();
      radioButton.classList.toggle('hidden', radioButton.disabled);
      const label = radioButton.querySelector('[data-i18n]');
      label.dataset.i18n = atRoverWheel() ? 'menu.radioRover' : 'menu.radio';
      label.textContent = t(label.dataset.i18n);
    }
    if (photoButton) {
      photoButton.disabled = !canEnterPhotoMode();
      photoButton.classList.toggle('hidden', photoButton.disabled);
    }
    describePause();
    openPanel(pauseOverlay, { kind: 'pause' });
    ui.pauseMenu?.reset({ focus: true });
    pausePanel.classList.remove('is-acquiring');
    music.setPaused(true);
    radio.setGamePaused(true);
  }
  audio.setPaused(true);
  if (document.pointerLockElement) document.exitPointerLock();
}

function requestGameplayPointerLock() {
  if (window.NMS_NOLOCK || !pointerLockInput || !(departure || ['space', 'walk', 'skydive', 'spacewalk', 'shipwalk', 'landed'].includes(state))) return Promise.resolve(true);
  if (document.pointerLockElement === renderer.domElement) return Promise.resolve(true);
  if (pointerLockRequest) return pointerLockRequest;
  pausePanel.classList.add('is-acquiring');
  say(pauseStatus, () => t('pause.acquiring'));
  pointerLockRequest = new Promise((resolve) => {
    let settled = false;
    const finish = (locked) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      document.removeEventListener('pointerlockchange', onChange);
      document.removeEventListener('pointerlockerror', onError);
      pointerLockRequest = null;
      resolve(locked);
    };
    const onChange = () => {
      if (document.pointerLockElement === renderer.domElement) finish(true);
    };
    const onError = () => finish(false);
    const timeout = setTimeout(() => finish(document.pointerLockElement === renderer.domElement), 1800);
    document.addEventListener('pointerlockchange', onChange);
    document.addEventListener('pointerlockerror', onError, { once: true });
    try {
      const request = renderer.domElement.requestPointerLock();
      request?.catch(onError);
    } catch { onError(); }
  });
  return pointerLockRequest;
}

async function resumeGame() {
  if (!paused) return true;
  let locked = await requestGameplayPointerLock();
  if (locked && !window.NMS_NOLOCK && pointerLockInput && ['space', 'hangar', 'walk', 'skydive', 'spacewalk', 'shipwalk', 'landed'].includes(state)) {
    // Some Chromium builds briefly report a successful lock and release it in
    // the following rendering task. Keep the game paused until ownership is
    // stable, so cursor-hidden/controller-disabled can never leak to play.
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    locked = document.pointerLockElement === renderer.domElement;
  }
  pausePanel.classList.remove('is-acquiring');
  if (!locked) {
    say(pauseStatus, () => t('pause.noLock'));
    return false;
  }
  paused = false;
  // (a new page is never full screen by itself)
  if (afterReturn) { afterReturn = false; enterFullscreen(); }
  presentedFrames.setPaused(false,performance.now());
  spaceCtl.enabled = state === 'space';
  closePanel(pauseOverlay, { kind: 'pause' });
  audio.setPaused(false);
  music.setPaused(false);
  radio.setGamePaused(false);
  unlockAudio();
  return true;
}

// ---- pause context, voyage save, return to title -------------------------
// The state code beside each context; its words are under pause.context.
const PAUSE_CONTEXT = {
  hangar: 'DOCKED',
  shipwalk: 'CABIN',
  landed: 'LANDED',
  walk: 'SURFACE',
  skydive: 'DESCENT',
};
function currentBody() {
  if (walkCtl.active && walkCtl.planet) return walkCtl.planet;
  if (ship.parkedPlanet) return ship.parkedPlanet;
  return nearest && nearestAlt < nearest.R * 4 ? nearest : null;
}
function describePause() {
  const context = departure ? 'hangar' : PAUSE_CONTEXT[state] ? state : 'flight';
  say(document.getElementById('pause-title'), () => t(`pause.context.${context}.title`));
  say(resumeButton.querySelector('.menu-item-label'), () => t(`pause.context.${context}.resume`));
  say(document.getElementById('pause-state-label'), () => t(`pause.context.${context}.state`));
  document.getElementById('pause-state-code').textContent = PAUSE_CONTEXT[context] || 'HOLD';
  const body = departure ? null : currentBody();
  const berthed = departure && (departure.port === universe.system?.homePort ? () => t('pause.homePort') : departure.port.site.name);
  const system = universe.system?.name, place = departure ? berthed : body?.name;
  say(pauseStatus, () => [system, place].map(part => localName(words(part))).filter(Boolean).join('  ·  '));
  // Ephemeris skips need a world under the ship, not a station berth.
  // On foot all but the game's own business is on the wrist.
  const onFoot = state === 'walk' && !outings.aboard, timeSection = document.querySelector('.pause-time');
  timeSection.hidden = Boolean(departure) || onFoot;
  for (const id of ['pause-map-btn', 'pause-album-btn']) document.getElementById(id).classList.toggle('hidden', onFoot);
  if (onFoot) for (const button of [radioButton, photoButton]) button?.classList.add('hidden');
  document.getElementById('pause-wrist-note').hidden = !onFoot;
  for (const button of timeSection.querySelectorAll('button')) button.disabled = timeSection.hidden;
  armQuit(false);
}

const quitButton = document.getElementById('pause-menu-btn');
let quitArmed = false;
function armQuit(armed) {
  quitArmed = armed;
  quitButton.classList.toggle('is-armed', armed);
  say(quitButton.querySelector('.menu-item-label'), () => (armed ? t('menu.quitConfirm') : t('menu.quit')));
  const saving = gamePrefs.get().game.autosave && Boolean(captureProgress());
  const note = () => (!SAVES_ENABLED ? t('pause.startsAt', { name: localName(OPENING_SITE.name) }) : saving ? t('pause.willSave') : t('pause.wontSave'));
  say(quitButton.querySelector('small'), armed ? note : '');
}
quitButton.addEventListener('click', () => {
  if (!quitArmed) return armQuit(true);
  persistProgress('menu', { quiet: true });
  const fade = document.getElementById('fade');
  fade.style.transition = 'opacity .32s';
  fade.style.opacity = '1';
  audio.setPaused(true);
  music.setPaused(true);
  setTimeout(() => location.reload(), 340);
});

// ---- the same place in a new page ------------------------------------------------
/** Where things stand, for the page that comes after this one; null where that is the title. */
function here() {
  if (scenicVisit || visitError || arrival || !loadingCleared || document.body.classList.contains('hero-active')) return null;
  try {
    return whereabouts({ system: universe.system, hours: celestialClock.hours, state, nav, ship, view: shipView, walker: walkCtl, departure, near: nearest,
      moving: Boolean(spaceCtl.voyage || spaceCtl.program || spaceCtl.fieldSpeed > 0 || pulseBurst || riftRoute) });
  } catch (error) { console.warn('no way back from here', error); return null; }
}

/** Everything where it was, before the picture is uncovered. Throws if there is no such place any more. */
function putBack(note) {
  if (universe.system.star.id !== note.system) universe.setSystem(universe.starById(note.system), false, { fadeInPlanets: false });
  const sys = universe.system;
  while (!sys.built) sys.buildNext();
  sys.updateCelestial(note.hours);
  nav.vel.setScalar(0);
  if (note.place === 'port') {
    const port = sys.ports.find(({ site }) => site.id === note.port);
    if (!port) throw Error('no such port');
    nav.pos.copy(port.posUniv); nav.quat.copy(port.group.quaternion); focusPlanet = spaceCtl.focus = port.planet; universe.updateRelative(nav.pos);
    note.waits = port.prepare().then(() => { if (!port.hall) throw Error('the berth is not to be had'); return openHome(port); }).then(() => { note.berth = port; });
    note.waits.catch((error) => { console.warn('not back in port', error); location.reload(); });
    return;
  }
  const body = sys.bodyById.get(note.body);
  if (!body) throw Error('no such world');
  note.world = body; focusPlanet = spaceCtl.focus = body;
  standBack(note);
  prevNavPos.copy(nav.pos); referenceBody = body; referenceBodyPos.copy(body.posUniv); referenceBodyFramePrev.copy(body.frameOrientation); referenceBodyFrameValid = true;
}

function standBack(note) {
  const body = note.world, { local, pos, quat, look } = recall(note, body);
  abortTransits(); tweens.length = 0;
  nav.pos.copy(pos); nav.quat.copy(quat); nav.vel.setScalar(0); spaceCtl.resetDrive();
  if (note.ship && !note.ship.standby) {
    layShip(body, berthOf(note, body));
    shipView.rampTarget = shipView.rampT = note.ship.ramp ? 1 : 0;
  } else if (note.place !== 'flight') { ship.parkedPlanet = body; standShipBy(); }
  if (note.place === 'foot') {
    const up = local.clone().normalize(), least = body.surfaceRadius(up) + 1.7;
    if (!(local.length() < least + 4)) local.copy(up).multiplyScalar(Math.max(least, body.seaRadius || 0));
    walkCtl.enter(body, local, look); walkCtl.update(.001);
    body.localPositionToWorld(walkCtl.posLocal, nav.pos); nav.quat.copy(body.frameOrientation).multiply(walkCtl.quat);
    setState('walk');
  } else if (note.place === 'aboard') {
    shipView.enterShipwalk(ship.parkedPosUniv, ship.parkedQuat, note.deck);
    if (note.seat) { shipView.releaseToCockpit(); if (!note.inCockpit) shipView.forceChase(); setState('landed'); } else { shipView.viewMode = 'cockpit'; setState('shipwalk'); }
  } else {
    ship.shipQuat?.copy(nav.quat); shipView.releaseToCockpit(); if (!note.inCockpit) shipView.forceChase();
    setState('space');
  }
  universe.updateRelative(nav.pos);
}

// Once a frame behind the cover. The pages of the ground and what grows on it have a moment to come in
// where one will stand; then it is as it was, and waits for the player.
function settleBack() {
  const note = comingBack;
  if (note.berth && !departure) {
    startDeparture(note.berth);
    const { stay } = note.berth;
    if (note.room && stay) { departure.yaw = note.yaw; departure.pitch = note.pitch; stay.putBack(departure, note.room); }
    else if (note.seat || note.deck) {
      shipView.enterShipwalk(ship.parkedPosUniv, ship.parkedQuat, note.deck);
      if (note.seat) { shipView.releaseToCockpit(); if (!note.inCockpit) shipView.forceChase(); setState('landed'); } else { shipView.viewMode = 'cockpit'; setState('shipwalk'); }
    } else if (note.eye) { departure.eye.fromArray(note.eye); departure.yaw = note.yaw; departure.pitch = note.pitch; departure.walk(0, {}); }
  }
  if (note.world || departure) note.since ??= performance.now();
}
// (the lowest quality opens before its ground is all there: somebody who was standing on it gets a little longer)
const backAgain = () => !comingBack || comingBack.since < performance.now() - (QUALITY_LOW && !departure && pendingChunks() > 0 ? 7000 : 1500);
function returned() {
  const note = comingBack; comingBack = null; if (!note) return;
  if (note.place === 'flight') { const { pos, quat, vel } = recall(note, note.world); nav.pos.copy(pos); nav.quat.copy(quat); nav.vel.copy(vel); ship.shipQuat?.copy(quat); universe.updateRelative(nav.pos); prevNavPos.copy(nav.pos); }
  afterReturn = true; roundSince = roundBusy = performance.now(); pauseGame();
}
let afterReturn = false;
// One comes back to a pause, and a pause is a picture that stands still. But the ground is still coming in
// then, and what draws it, and the eye still opening: the picture goes on until all are done, and then it stands.
let roundSince = null, roundBusy = 0;
function comingRound() {
  if (roundSince === null) return false;
  const now = performance.now();
  if (pendingChunks() > 0 || programsComing.count > 0) roundBusy = now;
  if (!afterReturn || !paused || now - roundBusy > 4000 || now - roundSince > 120000) roundSince = null;
  return roundSince !== null;
}

// A save is only where the ship is; everything else regenerates from seeds.
function captureProgress() {
  if (scenicVisit || visitError) return null;
  const system = universe.system;
  if (!system?.star || !loadingCleared || departure || arrival
    || document.body.classList.contains('hero-active')) return null;
  if (['warp', 'landing', 'takeoff', 'boarding'].includes(state)) return null;
  let body = null, mode = 'orbit', alt = 2.5;
  const dir = new THREE.Vector3();
  if (walkCtl.active && walkCtl.planet) {
    body = walkCtl.planet; dir.copy(walkCtl.posLocal); mode = 'surface';
  } else if (ship.parkedPlanet && ship.parkedLocal) {
    body = ship.parkedPlanet; dir.copy(ship.parkedLocal); mode = 'surface';
  } else if (nearest) {
    // At the outer edge a shepherd moon can be closer than the giant.
    // Keep an in-ring save attached to the belt, not to the passing moon.
    body = giantRingFrame(system.planets, nav.pos, 1000) || nearest;
    body.worldPositionToLocal(nav.pos, dir);
    alt = clamp(nearestAlt / body.R, 0.02, 8);
  }
  const bodyIndex = body ? system.planets.indexOf(body) : -1;
  const base = { systemId: system.star.id, systemName: system.name,
    bodyId: body?.bodyId, radiusMeters: body?.R };
  // A direction + altitude loses both the centre and the sign of a dive.
  if (bodyIndex >= 0 && body.isGasGiant && dir.length() < body.R * 1.018) {
    return { ...base, bodyIndex, bodyName: body.name, mode: 'giant', local: dir.toArray() };
  }
  if (bodyIndex < 0 || dir.lengthSq() < 1e-12) return { ...base, bodyIndex: 0, mode: 'orbit', dir: null, alt: 2.5 };
  const clearanceMeters = mode === 'orbit' && !body.isGasGiant
    ? Math.min(nearestAlt, dir.length() - (body.seaRadius || 0)) : undefined;
  if (body.isGasGiant) alt = dir.length() / body.R - 1;
  dir.normalize();
  return {
    ...base, bodyIndex, bodyName: body.name, mode, clearanceMeters,
    dir: dir.toArray(),
    // A surface save resumes in low flight over the spot, ~6 km up.
    alt: mode === 'surface' ? 6000 / body.R : alt,
  };
}
let lastSaveAt = 0;
function persistProgress(reason, { quiet = false } = {}) {
  if (!gamePrefs.get().game.autosave) return false;
  const save = captureProgress();
  if (!save || !writeSave({ ...save, reason })) return false;
  lastSaveAt = performance.now();
  if (!quiet) ui.flashSaved();
  return true;
}
let autosaveTimer = 0;
function scheduleAutosave(reason) {
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => persistProgress(reason), 1800);
}
setInterval(() => {
  if (!paused && performance.now() - lastSaveAt > 120000) persistProgress('interval', { quiet: true });
}, 30000);
window.addEventListener('pagehide', () => persistProgress('exit', { quiet: true }));

function resumeBody(save) {
  const system = universe.system;
  if (!SAVES_ENABLED || !save || system?.star.id !== save.systemId) return false;
  const id = save.bodyId ?? system.spec.bodies[save.bodyIndex]?.bodyId;
  const body = system.bodyById.get(id) ?? system.buildBody(id, { deferRoots: true });
  if (!body || !system.planets.includes(body)) return false;
  if (save.mode !== 'giant') {
    if (!save.dir || !body.surfaceRadius && !body.isGasGiant) return false;
    const axis = new THREE.Vector3().fromArray(save.dir);
    if (!axis.lengthSq()) return false;
    const altitude = restoredAltitude(save, body, axis.normalize());
    if (!window.NMS.teleport(system.planets.indexOf(body), altitude,
      { dir: save.dir, horizon: save.mode === 'surface' })) return false;
  } else {
    const local = new THREE.Vector3();
    if (!body.isGasGiant || !restoredGiantPosition(save, body, local)) return false;
    const dir = local.lengthSq() < 1 ? new THREE.Vector3(0, 0, 1) : local.clone().normalize();
    if (!window.NMS.teleport(system.planets.indexOf(body), 0, { dir: dir.toArray() })) return false;
    body.localPositionToWorld(local, nav.pos);
    // Start at rest, facing the nearest exit, including at the origin.
    lookQuatAt(nav.pos, body.localOffsetToWorld(dir).multiplyScalar(1000).add(nav.pos), nav.quat);
    ship.shipQuat?.copy(nav.quat);
  }
  spaceCtl.resetDrive();
  // The ephemeris advances before controls on the next frame. Bind now
  // so the first orbital step cannot carry the planet away from the save.
  prevNavPos.copy(nav.pos);
  referenceBody = body;
  referenceBodyPos.copy(body.posUniv);
  referenceBodyFramePrev.copy(body.frameOrientation);
  referenceBodyFrameValid = true;
  return true;
}

// Title-screen "继续航行": put the ship back where the save says. A save in
// another system starts at home and jumps there, as the drive would.
function continueVoyage() {
  const save = readSave();
  heroTransitionActive = false;
  if (arrival) { arrival.releaseFrame(); arrival = null; }
  ship.introOffset.set(0, 0, 0);
  universe.system.updateCelestial(celestialClock.hours);
  const sameSystem = save && save.systemId === universe.system.star?.id;
  const resumed = sameSystem && resumeBody(save);
  const index = resumed ? universe.system.planets.indexOf(focusPlanet)
    : sameSystem && universe.system.planets[save.bodyIndex] ? save.bodyIndex : 0;
  if (!resumed) window.NMS.teleport(index, sameSystem ? save.alt : 2.5,
    sameSystem && save.dir ? { dir: save.dir, horizon: save.mode === 'surface' } : {});
  const lockAttempt = requestGameplayPointerLock();
  enterFullscreen();
  spaceCtl.enabled = true;
  ui.revealChrome();
  ui.setHint(spaceControlHint, false);
  const star = save && !sameSystem ? universe.starById(save.systemId) : null;
  const body = universe.system.planets[index];
  if (!star && body) {
    ui.showLocation({
      eyebrow: () => t('arrival.resume'),
      title: () => localName(body.name || universe.system.name),
      sub: () => `${resumed && save.mode === 'giant' ? t('save.clouds') : save?.mode === 'surface' ? t('arrival.lowAltitude') : t('save.orbit')} · ${localName(universe.system.name)}`,
    });
  }
  if (star) setTimeout(() => {
    if (state === 'space') warpTo(star, save.bodyId ?? null, null, null, save);
  }, 900);
  return lockAttempt;
}

const TIME_WARP_LABELS = {
  sunrise: () => t('time.next.sunrise'),
  sunset: () => t('time.next.sunset'),
  eclipse: () => t('time.next.eclipse'),
};

// To the hour `target`. reached: words for when it is there.
async function beginTimeWarp(kind, body, target, reached = () => t(`time.reached.${kind}`)) {
  const resumed = await resumeGame();
  if (!resumed) return;
  const wait = target - celestialClock.hours;
  const course = new TimeWarp({ start: celestialClock.hours, target, ...skyOver(body) });
  const scale = Math.max(600, course.rate);
  celestialClock.scale = scale;
  aimWeather(target);
  timeWarp = { kind, target, scale, course, reached, label: TIME_WARP_LABELS[kind], at: performance.now() };
  ui.setTimeWarp(true, { label: timeWarp.label, progress: 0, scale });
  const next = timeWarp.label, when = fromNow(target);
  ui.setHint(() => t(kind !== 'eclipse' && wait > 96 ? 'time.skippingFar' : 'time.skipping', { event: next(), when }), true);
}

// Where the sun stands over the reader's head, hour by hour, from the ephemeris alone.
function skyOver(body) {
  const specs = universe.system?.spec?.bodies || [];
  const of = (id) => specs.find((spec) => spec.bodyId === id);
  const world = of(body.bodyId) ? body : body.parentPlanet;
  const spec = world && of(world.bodyId);
  if (!spec || universe.system.spec.isBlackHoleSystem) return {};
  const parent = spec.parentId ? of(spec.parentId) : null;
  const here = state === 'walk' && walkCtl.planet === body ? walkCtl.posLocal
    : (state === 'landed' || state === 'shipwalk') && ship.parkedPlanet === body && ship.parkedLocal ? ship.parkedLocal
      : world.worldPositionToLocal(nav.pos, new THREE.Vector3());
  const at = new THREE.Vector3(), about = new THREE.Vector3(), turn = new THREE.Quaternion();
  return {
    up: here.clone().normalize().toArray(),
    spin: spec.rotationPeriodHours,
    sun: (hours) => {
      orbitalPosition(spec.orbit, hours, at);
      if (parent) at.add(orbitalPosition(parent.orbit, hours, about));
      return at.negate().normalize().applyQuaternion(orientationAt(spec, hours, turn).invert()).toArray();
    },
  };
}

// The weather forecasts cannot be generated as fast as a skip crosses
// them. Point each stream at the destination for the length of the skip.
function aimWeather(hours) {
  for (const planet of universe.system?.planets || []) planet.weatherStream?.aim(hours === null ? null : weatherHoursAt(hours));
}

function cancelTimeWarp(message = '') {
  if (!timeWarp) return;
  timeWarp = null;
  aimWeather(null);
  celestialClock.scale = TIME_SCALE;
  ui.setTimeWarp(false);
  if (message) ui.setHint(message, true);
}

function updateTimeWarp() {
  if (!timeWarp) return;
  // By the clock on the wall, whatever the frames do: on a card that has more than it can
  // carry the sky comes on in bigger steps, and still gets there in its time.
  const { course } = timeWarp, now = performance.now();
  if (!paused) celestialClock.hours = course.step(Math.min(0.4, (now - timeWarp.at) / 1000));
  timeWarp.at = now;
  if (course.done) {
    const completed = timeWarp;
    celestialClock.set(completed.target);
    timeWarp = null;
    aimWeather(null);
    celestialClock.scale = TIME_SCALE;
    ui.setTimeWarp(false);
    ui.setHint(completed.reached, false);
    return;
  }
  ui.setTimeWarp(true, { label: timeWarp.label, progress: course.progress, scale: timeWarp.scale });
}

document.addEventListener('pointerlockchange', () => {
  if (fleet.isOpen || fleetEscHeld || screenUp() || radioEscHeld || boardEscHeld) return;
  if (!document.pointerLockElement && !window.NMS_NOLOCK && !document.hidden && (wristMap.released() || fieldCamera?.released())) return;
  if (document.pointerLockElement === renderer.domElement && !paused && !starMap?.isOpen) {
    spaceCtl.enabled = state === 'space' && !arrival;
    return;
  }
  // Browsers can consume Escape to release the mouse without sending a key.
  if (!window.NMS_NOLOCK && pointerLockInput && !document.pointerLockElement
      && !paused && !starMap?.isOpen && !pendingRoute && !riftRoute
      && (departure || state === 'space' || state === 'walk' || state === 'skydive' || state === 'spacewalk' || state === 'shipwalk' || state === 'landed')) {
    pauseGame();
  }
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    // Minimizing or resizing a browser window can transiently mark the page
    // hidden.  The star map is already an input-gated, audio-paused mode, so
    // closing it and opening the flight pause screen destroys the player's
    // navigation context for no safety benefit.
    if (starMap?.isOpen || fleet.isOpen || screenUp()) {
      clearFlightInput();
      return;
    }
    if (!paused && (departure || !['warp', 'landing', 'takeoff'].includes(state))) pauseGame();
    return;
  }
  if (starMap?.isOpen) requestAnimationFrame(() => starMap.resize());
});

// universe → app notifications (system handoffs during warp / manual flight)
function wireUniverse(u) {
  vegetationDisturbance.configurePersistence({
    storageKey: `deep-space:${GALAXY_ID}:${SEED}:landing-scars-v1`,
  });
  u.onSystemChange = (sys) => ui.setSystem(sys.name);
  u.onBeforeSystemDispose = (sys) => {
    if ((walkCtl.planet && sys.planets.includes(walkCtl.planet))
      || (ship.parkedPlanet && sys.planets.includes(ship.parkedPlanet))) return false; // not under our feet
    if (focusPlanet && sys.planets.includes(focusPlanet)) {
      focusPlanet = null;
      spaceCtl.focus = null;
    }
    if (scatter.planet && sys.planets.includes(scatter.planet)) scatter.clear();
    return true;
  };
  updateStarProj();
}

// Full control legends are a tutorial: first sessions only (Settings > 游戏).
function spaceControlHint() {
  if (!tutorialHintsEnabled()) return '';
  if (spaceCtl.voyage) return (spaceCtl.voyage.between ? '' : t('hint.leaveVoyage')) + t('hint.voyage');
  if (spaceCtl.program) return t('hint.program');
  if (spaceCtl.cruise && spaceCtl.world) return t('hint.worldCruise') + (placeHere() ? t('hint.programKey') : '');
  if (spaceCtl.cruise) {
    const fast = shipView.isCockpit() ? 'SHIFT' : 'RMB/SHIFT';
    return t('hint.cruise', { fast });
  }
  return t('hint.flight', { look: t('hint.look') }) + (shipView.isCockpit() ? t('hint.wrist') : '');
}

let landedRequireKeyRelease = false;
let takeoffEngineBoost = 0;
let recallInFlight = false;
let footWords = '';
function setState(s) {
  if (s === 'space') {
    spaceCtl.clearTransientInput(state === 'shipwalk' && !!autopilot.mode && !ship.parkedPosUniv);
    berthPromptUntil = 0;
  }
  const prevState = state;
  state = s;
  if (s !== prevState && (s === 'landed' || (s === 'walk' && prevState === 'skydive')
    || (s === 'space' && (prevState === 'takeoff' || prevState === 'warp')))) scheduleAutosave(s);
  if (s !== prevState) terrainFollow.reset();
  if (prevState === 'takeoff') groundWordsAfter = performance.now() + 8000;
  const rampCrossing = (s === 'shipwalk' && (prevState === 'walk' || prevState === 'hangar'))
    || ((s === 'walk' || s === 'hangar') && prevState === 'shipwalk');
  if (!rampCrossing && (s === 'warp' || s === 'boarding'
    || s === 'walk' || prevState === 'walk' || prevState === 'shipwalk')) {
    shipView.resetZoom({ immediate: s === 'warp' });
  }
  if (s !== 'space' && riftRoute && !riftRoute.arrived) cancelRiftRoute();
  document.body.classList.toggle('walking', s === 'walk');
  if (s !== 'space') {
    cancelPulseBurst();
    spaceCtl.firing = false;
    spaceCtl.firePressed = false;
    spaceCtl.clearTransientInput(!!shipView.helm);
    shipView.clearFreeLook({ resetAngles: !shipView.isCockpit() });
  }
  spaceCtl.enabled = s === 'space' && !starMap?.isOpen;
  ui.setCrosshair(s === 'walk' || s === 'space');
  if (s === 'walk') snowAcc = 1;
  // Landing, parked cockpit/chase, cabin walk, warp and takeoff all preserve
  // whichever camera mode the pilot chose.
  ui.setCockpitView(shipView.isCockpit());
  if (s === 'walk') ui.setHudMode('walk');
  else if (s === 'skydive') ui.setHudMode('skydive');
  else if (s === 'hangar' || s === 'shipwalk' || s === 'spacewalk' || s === 'boarding') ui.setHudMode('shipwalk');
  else if (s === 'landing' && !shipView.isCockpit()) ui.setHudMode('cinematic-landing');
  else ui.setHudMode('space');

  // Any state that is not shipwalk means the camera is no longer a person
  // inside the hull — release the interior's ownership of nav so the
  // flight physics / cinematic tweens can write it freely.
  if (s !== 'landing') {
    shipView.landingFovBlend = null;
    shipView.landingLens = null;
    shipView.suppressCockpitSway = false;
  }
  if (s !== 'landing' && s !== 'takeoff' && !recallInFlight) engineScript = null;
  standAfterPulse = false;
  if (s !== 'shipwalk' && s !== 'spacewalk') releaseHelm();
  shipView.outside = s === 'spacewalk';
  if (s !== 'spacewalk' && spacewalk.active) spacewalk.exit();
  if (s !== 'shipwalk' && shipView.shipwalk) {
    shipView.shipwalk = false;
    shipView.seatT = 1;
  }
  if (s !== 'skydive' && skydiveCtl.active) skydiveCtl.exit();
  if (s !== 'shipwalk' && s !== 'hangar' && s !== 'landed' && s !== 'walk' && s !== 'skydive' && s !== 'spacewalk') ui.setInteractPrompt('');
  const landed = !!ship.parkedPosUniv && ship.parkAmt > 0.98;
  const hover = ship.hoverMode, cockpit = shipView.isCockpit();
  const jumpHint = () => (hover === 'high'
    ? t(jumpWords('hint.rampJump', ship.parkedPlanet))
    : (landed ? t(hover ? 'hint.rampDrop' : 'hint.rampWalk') : ''));
  const boardingWords = () => t('hint.boarding');
  const warpWords = () => t('hint.warp');
  const hints = {
    space: spaceControlHint,
    landing: () => (hover
      ? t('hint.hovering')
      : (cockpit ? t('hint.landingCockpit') : t('hint.landing'))),
    walk: () => t('hint.walk'),
    shipwalk: () => t('hint.cabin') + jumpHint(),
    boarding: boardingWords,
    takeoff: () => t(hover ? 'hint.leaveHoverView' : 'hint.takeoffView'),
    warp: warpWords,
    spacewalk: () => t('eva.hint'),
  };
  if (!tutorialHintsEnabled()) delete hints.walk, delete hints.shipwalk;
  if (s === 'shipwalk' && shipView.helm) hints.shipwalk = pilotHint(hints.shipwalk);
  // The dock already owns the ramp, door and takeoff prompts. Don't
  // superimpose the generic surface landing tutorial on top of them.
  ui.setHint(departure ? '' : hints[s] || '', !['space', 'walk', 'shipwalk', 'landed', 'skydive', 'spacewalk'].includes(s));
}

// ---- actions ------------------------------------------------------------------
// Pick a destination. The ship stays where it is until the drive key.
function setCourse(goal, depart = false) {
  const { body, hole, port, destination } = goal;
  if (destination?.kind === 'coordinates' && overWorld(body)) return bindPlace(body, destination, depart);
  goal.label = port ? `${port.site.name} · ${port.bay.id}`
    : (body || hole).name + (destination ? ' · ' + destination.label : '');
  if (port) goal.berth = berthCourse(port, (way, far) => portPulseRange(port, nav, way, far, shipView.isCockpit(), 'step') >= far);
  if (hole) {
    goal.direction = from => shapeBlackHoleApproachDirection(from, hole.spec);
    goal.distance = blackHoleArrivalDistance(hole.spec);
  }
  if (!voyageNav.lock(goal)) return;
  focusPlanet = spaceCtl.focus = body || port?.planet || null;
  if (depart) voyageNav.engage();
  else ui.setHint(captionsSpeak() ? spaceControlHint : () => t('course.locked', { name: localName(goal.label), action: t('course.pressG') }), false);
}

const overWorld = body => !!body && holdsShip(body, flightPose().pos.distanceTo(body.posUniv) - body.R);
// One place on the world she is over: a mark to fly to, and with `depart` the program sets out at once.
function bindPlace(body, { latitude, longitude }, depart = false) {
  const key = Places.key(universe.system?.star?.id, body.bodyId), dir = coordinateAxis(latitude, longitude), known = worldPlaces.goalOn(key);
  voyageNav.clear();
  if (!known || dir.dot(known) < 1 - 1e-8) wristMap.goal({ key, kind: null, dir }, true);
  if (depart && worldCourse.engage(nav, true)) return;
  ui.setHint(() => t('way.bound', { name: placeHereName() }), false);
}

// The same for another star. Its system is built from now on, also under way.
function setFarCourse(star, bodyId = null, destination = null, depart = false) {
  const target = routeArrival(star, bodyId), spec = generateSystemSpec(SEED, star);
  const goal = { star, spec, bodyId, destination, from: universe.system,
    route: { star, bodyId, target }, label: bodyId && target.bodyName ? `${target.bodyName} · ${spec.name}` : spec.name,
    // Everything the new sky and the first look at the destination need.
    ready: () => goal.far === universe.system || goal.overdue || (!bodyId || goal.far.bodyById.has(bodyId))
      && warpLaunchReady() && (!universe.galacticSky || !!universe.galacticSky.preview(star))
      && !goal.far.bodyById.get(bodyId)?.waitingForWeather?.(),
    cross: () => { farCrossing = goal; return true; } };
  const hole = bodyId && [...spec.compactObjects || []].find(body => body.bodyId === bodyId && body.type === 'blackHole');
  if (hole) {
    goal.direction = from => shapeBlackHoleApproachDirection(from, hole);
    goal.distance = blackHoleArrivalDistance(hole);
  }
  if (!voyageNav.lock(goal)) return;
  focusPlanet = spaceCtl.focus = null;
  if (depart) voyageNav.engage();
  else ui.setHint(captionsSpeak() ? spaceControlHint : () => t('course.locked', { name: localName(goal.label), action: t('course.pressG') }), false);
}

function releaseFarCourse(goal) {
  if (farCrossing === goal) farCrossing = null;
  if (goal.far && goal.far === warpPreparedSystem) disposePreparedWarpSystem();
  goal.released = true;
}

// Half way, out of the light of both suns: the system ahead becomes the one we are
// in. Nothing in view changes but the sky, which is dark for that moment.
function crossStars() {
  const goal = farCrossing, { voyage } = spaceCtl;
  farCrossing = null;
  if (voyage?.goal !== goal || !takePreparedDestination(goal.route, 'voyage')) return;
  const { far } = goal;
  const body = goal.bodyId ? far.bodyById.get(goal.bodyId) || far.buildBody(goal.bodyId, { deferRoots: true }) : null;
  adoptPreparedSystem(far, body);
  goal.system = far;
  if (body?.isGasGiant && nodePipeline.world) prepareExterior(prepareGiantVolume(body));
  focusPlanet = spaceCtl.focus = body && !body.isBlackHole ? body : null;
  // Leave the frame time to the destination until we are there.
  const left = 1000 * voyage.remaining;
  systemBuildResumeAt = performance.now() + left + 1500;
  setTimeout(() => {
    if (universe.system === far) for (const p of far.planets) p.deferWeatherStream = false;
  }, left + 2500);
}

// Where the marker of a course to another star points.
const farMark = { posUniv: null, R: 0 };
function farTarget({ far, star, bodyId }) {
  const frame = bodyId && far?.frames.get(bodyId);
  farMark.posUniv = frame ? frame.position : star.pos;
  farMark.R = frame ? frame.spec.radius : star.radius;
  return farMark;
}

// Have the destination ready by the time it comes into view.
function prepareCourse(goal) {
  const { body, port } = goal;
  if (goal.star) {
    if (goal.far && goal.far === warpPreparedSystem) return;
    if (goal.far === universe.system) {
      // Let go of on the far side: from here on it is a course like any other.
      const near = goal.far.bodyById.get(goal.bodyId);
      if (near && !spaceCtl.voyage) { goal[near.isBlackHole ? 'hole' : 'body'] = near; goal.star = null; }
      return;
    }
    prepareWarpDestination(goal.route);
    goal.far = warpPreparedSystem;
    return;
  }
  if (port) {
    port.prepare().then(() => {
      const { voyage } = spaceCtl;
      if (port.hall || voyageNav.goal?.port !== port && voyage?.goal.port !== port || state !== 'space') return;
      if (voyage?.goal.port === port) voyage.leave();
      ui.setHint(() => t('berth.failed', { name: localName(`${port.site.name} · ${port.bay.id}`) }), false);
    });
    return;
  }
  if (!body || body.group.visible) return;
  // After a moon reveal, even its parent may still be hidden.
  const i = deferredSystemWarmQueue.findIndex(e => e.system === universe.system && e.body === body);
  if (i > 0) deferredSystemWarmQueue.unshift(deferredSystemWarmQueue.splice(i, 1)[0]);
  systemBuildResumeAt = 0;
}

// Free sky out of a yard: the nose first, then the berth's own ways out, then
// straight away from it, then any axis.
// Null away from ports, false when every way is closed.
function departureCorridor() {
  const port = universe.system.ports.find(p => p.posUniv.distanceTo(nav.pos) < portReach(p));
  if (!port) return null;
  const length = portReach(port) * 1.4;
  const axes = [[0, 0, -1], [0, 1, 0], [0, -1, 0], [1, 0, 0], [-1, 0, 0], [0, 0, 1]]
    .map(axis => new THREE.Vector3(...axis).applyQuaternion(nav.quat));
  const gate = berthToWorld(port, new THREE.Vector3(), new THREE.Vector3());
  axes.splice(1, 0, ...(port.bay?.exits ?? []).map(way => berthToWorld(port, new THREE.Vector3(...way), new THREE.Vector3()).sub(gate).normalize()),
    nav.pos.clone().sub(port.posUniv).normalize());
  for (const direction of axes) {
    if (portPulseRange(port, nav, direction, length, shipView.isCockpit(), 'step') >= length) return { direction, length };
  }
  return false;
}

function shipFootprintRange(planet, centerDir, localQuat) {
  const center = centerDir.clone().multiplyScalar(planet.R);
  const offset = new THREE.Vector3();
  const sampleDir = new THREE.Vector3();
  let min = Infinity;
  let max = -Infinity;
  for (const [x, z] of SHIP_LANDING_PROFILE.footprint) {
    offset.set(x, 0, z).applyQuaternion(localQuat);
    sampleDir.copy(center).add(offset).normalize();
    const height = planet.height(sampleDir, planet.fullMaxFreq);
    min = Math.min(min, height);
    max = Math.max(max, height);
  }
  return { min, max };
}

function resolveParkedShipCollision(controller, previousPosition) {
  resolveShipCollision(ship, shipView, controller, previousPosition, { recallInFlight });
}

// Set the ship down on flat, dry tripod-conforming ground ~22 m from where the
// player spawns (used by NMS.land deterministic surface fixtures).
function shipPadFree(planet, local, turn) {
  return outings.clearForShip(planet, local, turn, ship);
}

function parkShipNear(planet, landDir) {
  const up = landDir.clone();
  const e1 = new THREE.Vector3();
  if (Math.abs(up.y) < 0.93) e1.set(up.z, 0, -up.x).normalize();
  else e1.set(0, -up.z, up.y).normalize();
  const e2 = new THREE.Vector3().crossVectors(up, e1);
  const cand = new THREE.Vector3();
  const landH = planet.height(up, planet.fullMaxFreq);
  let bestEval = null, bestScore = Infinity;
  for (const rad of [22, 28, 34, 40]) {
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      cand.copy(up)
        .addScaledVector(e1, (Math.cos(a) * rad) / planet.R)
        .addScaledVector(e2, (Math.sin(a) * rad) / planet.R)
        .normalize();
      const candidateForward = cand.clone().sub(up).projectOnPlane(cand).normalize();
      if (candidateForward.lengthSq() < 1e-4) candidateForward.copy(e1);
      const evalRes = evaluateTripodPad(planet, cand, candidateForward, { horizonQuat });
      if (!evalRes || !shipPadFree(planet, evalRes.padLocal, evalRes.parkedLocalQuat)) continue;
      const candH = evalRes.padLocal.length() - planet.R;
      const playerDistance = Math.hypot(rad, candH - landH);
      if (playerDistance > BOARD_DISTANCE - 3) continue;
      const score = evalRes.slopeDeg * 0.16 + rad * 0.03 + Math.abs(candH - landH) * 0.08 + evalRes.rampDelta * 0.35;
      if (score < bestScore) {
        bestScore = score;
        bestEval = evalRes;
      }
    }
    if (bestEval && bestScore < 1.3) break;
  }
  const dryFound = Boolean(bestEval);
  if (!bestEval && hasFloatableSea(planet)) {
    // Nowhere dry within reach: the ship waits on the water instead.
    for (const rad of [22, 30, 40]) {
      for (let k = 0; k < 12 && !bestEval; k++) {
        const a = (k / 12) * Math.PI * 2;
        cand.copy(up)
          .addScaledVector(e1, (Math.cos(a) * rad) / planet.R)
          .addScaledVector(e2, (Math.sin(a) * rad) / planet.R)
          .normalize();
        const candidateForward = cand.clone().sub(up).projectOnPlane(cand).normalize();
        if (candidateForward.lengthSq() < 1e-4) candidateForward.copy(e1);
        bestEval = evaluateFloatPad(planet, cand, candidateForward, { horizonQuat });
        if (bestEval && !shipPadFree(planet, bestEval.padLocal, bestEval.parkedLocalQuat)) bestEval = null;
      }
      if (bestEval) break;
    }
  }
  if (!bestEval) {
    cand.copy(up).addScaledVector(e1, 22 / planet.R).normalize();
    const candidateForward = cand.clone().sub(up).projectOnPlane(cand).normalize();
    if (candidateForward.lengthSq() < 1e-4) candidateForward.copy(e1);
    const bestQuat = horizonQuat(cand, candidateForward, new THREE.Quaternion());
    bestEval = findLandingSite(planet, cand.clone().multiplyScalar(planet.R + landH + 40), bestQuat, {
      horizonQuat,
      allowSubmerged: true,
      forceFallback: true,
      clearPad: (local, turn) => shipPadFree(planet, local, turn),
    });
    if (!bestEval.landable) return;
  }
  layShip(planet, bestEval);
  return { ...bestEval, dryFound };
}

/** On the ground or on the water, as a landing leaves her. pad: evaluateTripodPad, evaluateFloatPad or berthOf. */
function layShip(planet, bestEval) {
  ship.orbitalStandby = false;
  ship.hoverMode = null;
  ship.gearOffsets = bestEval.gearOffsets || [0, 0, 0];
  ship.parkedPlanet = planet;
  ship.parkedLocal = bestEval.padLocal;
  ship.parkedLocalQuat = bestEval.parkedLocalQuat;
  ship.setParked(bestEval.padUniv, bestEval.parkedWorldQuat);
  ship.parkAmt = 1;
  setShipAfloat(planet, bestEval);
  if (!bestEval.afloat) {
    const parkFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(bestEval.parkedLocalQuat);
    vegetationDisturbance.setPlanet(planet.bodyId || planet.seed, planet);
    const padGround = groundPointUnder(planet, bestEval.padLocal, new THREE.Vector3());
    vegetationDisturbance.addScar(padGround, LANDING_SCAR_RADIUS, {
      fwd: parkFwd,
      planet,
      instant: true,
      hull: { at: bestEval.padLocal, turn: bestEval.parkedLocalQuat },
    });
  }
}

const LANDING_CLEARANCE_METERS = 420;

function canStartJumpHover(helm = null) {
  if ((!helm && state !== 'space') || !nearest || nearest.isGasGiant || nearest.landable === false
    || pulseBurst || riftRoute || starMap?.isOpen) return false;
  const eye = helm?.pos ?? nav.pos;
  const agl = landingClearanceMeters(nearest, eye);
  const datum = eye.distanceTo(nearest.posUniv) - nearest.R;
  return agl >= 45 && (agl < LANDING_CLEARANCE_METERS || datum < nearest.atmoHeight);
}

function requestCabinRamp() {
  if (!shipView.helm || shipView.rampTarget > .5) return shipView.toggleRamp();
  if (shipView.seatT < 1 || autopilot.rampRequested) return;
  if (spaceCtl.program) { worldCourse.release(); spaceCtl.releaseToAutopilot(); }
  autopilot.requestRamp();
  ui.setHint(() => t('pilot.ramp'), false);
  lastPilotMode = 'stopping';
}

function lowerRampAtRest(helm) {
  if (!autopilot.rampReady(helm, spaceCtl.fieldSpeed)) return;
  autopilot.rampRequested = false;
  if (canStartJumpHover(helm)) {
    // Freeze the existing hull transform in the body's frame. Replaying a
    // landing camera here would move the walker back to the pilot's seat.
    shipView.syncAnchor(nav);
    const { anchorPos, anchorQuat } = shipView;
    ship.orbitalStandby = recallInFlight = false;
    ship.hoverMode = 'high';
    ship.gearOffsets = [0, 0, 0];
    clearShipAfloat();
    ship.parkedPlanet = nearest;
    ship.parkedLocal = nearest.worldPositionToLocal(anchorPos, new THREE.Vector3());
    ship.parkedLocalQuat = nearest.frameOrientation.clone().invert().multiply(anchorQuat);
    ship.setParked(anchorPos, anchorQuat);
    ship.finishLanding();
    releaseHelm();
    nav.vel.setScalar(0);
    spaceCtl.clearTransientInput();
    ui.setHint(() => t('pilot.hover') + t(jumpWords('hint.rampJump', ship.parkedPlanet)), false);
  }
  shipView.toggleRamp();
}

function hasDiveableOcean(planet) {
  return Boolean(planet?.hasLiquid
    && (planet.liquid === 'water' || planet.liquid === 'toxic')
    && Number.isFinite(planet.seaRadius));
}

function landingClearanceMeters(planet, worldPos = nav.pos, terrainAlt = nearestAlt) {
  if (!planet || planet.isGasGiant || planet.landable === false) return Infinity;
  if (!hasDiveableOcean(planet)) return terrainAlt;
  const seaClearance = worldPos.distanceTo(planet.posUniv) - planet.seaRadius;
  return Math.min(terrainAlt, seaClearance);
}

let scriptedFlightSpd = 0;
// Pressing the key again plays the rest of a landing faster, without a cut.
let landingHurried = false, landingPace = 1;
const paceLanding = (dt) => landingPace += ((landingHurried ? 2.2 : 1) - landingPace) * (1 - Math.exp(-dt * 4));
// What the ship's engines are doing in a scripted manoeuvre, for its drive,
// the sound and the ground under it: { lift, drive, height } or null.
let engineScript = null;
// What carries her at this moment, the same way: the manoeuvre, or the jets she
// hangs on while somebody is out, or too little speed for the wings to do it.
const heldUp = { lift: 0, drive: 0, height: 0 }, _hullAt = new THREE.Vector3(), _hullUp = new THREE.Vector3();
function holdingUp() {
  if (engineScript) return engineScript;
  let lift = 0, height = 1e3;
  if (ship.hoverMode && ship.parkedLocal) {
    lift = 1;
    if (ship.hoverMode === 'extract') height = 2.4;
  } else if (shipView.helm) {
    // (nothing pulls on her where there is nothing under her but space)
    lift = shipView.spaceBeyond() ? 0 : Math.max(0, autopilot.lift); height = pilotEnv.altitude;
  } else if (departure) {
    lift = departure.lift; height = departure.clearance;
  } else if (state === 'space' && !spaceCtl.voyage && nearestAlt < 2500 && nearest && !nearest.isGasGiant && nearest.type !== 'artificialHabitat') {
    lift = 0.9 * (1 - smoothstep(12, 45, nav.vel.length())) * (1 - smoothstep(1500, 2500, nearestAlt)) * (1 - terrainFollow.stats.afloat);
    if (lift > 0.02) {
      const at = nearest.worldPositionToLocal(_hullUp.copy(nav.pos).add(ship.group.position), _hullAt), up = at.length();
      height = up - nearest.surfaceRadius(_hullUp.copy(at).multiplyScalar(1 / up)) - landingWash.drop - 0.71;
      // (what is left of a cloud lies where she came from)
      if (landingWash.active) height += at.distanceTo(landingWash.padLocal);
    }
  }
  if (!(lift > 0.02)) return null;
  heldUp.lift = lift; heldUp.height = height;
  return heldUp;
}
// The rest of a touchdown once the player has the ship back: (dt) => goes on.
let landingAfter = null;
let landingWash = new LandingWash(scene, SHIP_FOREGROUND_LAYER);
let previousWash = null;
const shipLights = new ShipLights(scene);
const _lampLocal = new THREE.Vector3(), _lampDir = new THREE.Vector3(), _lampAt = new THREE.Vector3(), _lampAway = new THREE.Vector3(), _lampPlace = new THREE.Vector3();
let lampsTold = false, darkTold = false, darkFor = 0;
// How far the light of the ship goes before it strikes the ground.
function lampStrikes(way) {
  if (!nearest) return 2500;   // (they die away after the world is left)
  _lampDir.copy(way).applyQuaternion(nearest._invFrame);
  let from = 0, was = 1;
  for (let d = 7; d < 2400; d *= 1.7) {
    _lampAt.copy(_lampLocal).addScaledVector(_lampDir, d); const r = _lampAt.length();
    const over = r - Math.max(nearest.surfaceRadius(_lampAt.divideScalar(r), nearest.R / (0.12 * d)), nearest.hasLiquid ? nearest.seaRadius : 0);
    if (over < 0) return from + (d - from) * was / (was - over);
    from = d; was = over;
  }
  return 2500;
}
function updateShipLights(dt) {
  const flying = inFlight() || shipView.helm, parked = !flying && ship.parkAmt > .6 && ship.exteriorMode === 'parked';
  const active = !!nearest && !nearest.isGasGiant && nearest.type !== 'artificialHabitat' && !departure && !arrival && state !== 'hangar' && !envUnderwater
    && ship.group.visible && !spaceCtl.voyage && (!parked || ship.parkedPlanet === nearest);
  ship.lampsKept = active || shipLights.level > 0;
  if (!ship.lampsKept) return;
  let high = Infinity;
  if (nearest) {
    _lampPlace.copy(nav.pos).sub(nearest.posUniv);
    nearest.worldPositionToLocal(_lampAt.copy(nav.pos).add(ship.group.position), _lampLocal);
    const r = _lampLocal.length(); _lampDir.copy(_lampLocal).divideScalar(r);
    high = r - Math.max(nearest.surfaceRadius(_lampDir), nearest.hasLiquid ? nearest.seaRadius : 0);
    nearest.localOffsetToWorld(_lampDir, _lampAway);
  }
  shipLights.update(dt, { ship, active, parked, hover: ship.exteriorMode === 'hover', high, speed: flying ? spaceCtl.speed : 0, up: _lampAway, far: lampStrikes,
    night: 1 - envDay, air: ship.airDensity ?? 0, mist: weatherFilm.uMist.value.w, rain: weatherFilm.uFilm.value.y, fog: scene.fog.density, exposure: renderer.toneMappingExposure, place: _lampPlace, eye: camera.position });
  if (!lampsTold && flying && state === 'space' && shipLights.auto && shipLights.dark && shipLights.level > .9) { lampsTold = true; ui.setHint(() => t('ship.lampsLit'), false); }
}
// Once a night, to somebody out in the dark without a light.
function tellOfTheLamp(dt) {
  if (envDay > .5) darkTold = false;
  const wants = state === 'walk' && !darkTold && !lampOn() && envDay < .1 && !outings.aboard && !walkCtl.swimming && !walkHud.calls.used.has('lamp') && !eyeAboard();
  darkFor = wants ? darkFor + dt : 0;
  if (darkFor > 2) { darkTold = true; ui.setHint(() => t('walk.lampHint'), false); }
}
function beginLandingWash(planet, pad, fwd, options) {
  // A second call can already be on its way while dust still hangs over
  // the first pad. Leave that cloud where it is and reuse its slot next time.
  if (landingWash.active && landingWash.planet === planet && landingWash.padLocal.distanceToSquared(pad) >= 25) {
    const spare = previousWash ?? new LandingWash(scene, SHIP_FOREGROUND_LAYER);
    previousWash = landingWash;
    landingWash = spare;
    landingWash.stop();
    // (the nozzles are the same, and as hot as they were)
    landingWash.thrust = previousWash.thrust; landingWash.metal = previousWash.metal;
    previousWash.thrust = previousWash.metal = 0;
  }
  landingWash.begin(planet, pad, fwd, options);
}
const washLight = { sun: new THREE.Vector3(), key: new THREE.Color(), sky: new THREE.Color(), bounce: new THREE.Color(), lamp: 0 };
// The very lights the ground is drawn with, for what drifts over it.
function outdoorLight() {
  washLight.sun.copy(lightingFrame.keyDirectionWorld);
  washLight.key.copy(sunShadow.color).multiplyScalar(sunShadow.intensity);
  washLight.sky.copy(hemi.color).multiplyScalar(hemi.intensity); washLight.bounce.copy(hemi.groundColor).multiplyScalar(hemi.intensity);
  _warmA.copy(ambient.color).multiplyScalar(ambient.intensity); washLight.sky.add(_warmA); washLight.bounce.add(_warmA);
  washLight.lamp = ship.approachLight ?? 0;
  return washLight;
}
function updateLandingWash(dt, inFront) {
  const jets = holdingUp();
  // The jets are part of the ship and drawn with her, unless the eye is in the pilot's seat.
  const layer = inFront || ship.foregroundOnly ? SHIP_FOREGROUND_LAYER : 0;
  const seen = ship.group.visible && (state === 'walk' || state === 'skydive' || state === 'spacewalk' || !shipView.isCockpit());
  if (landingWash.active || previousWash?.active) {
    outdoorLight();
    const context = { nav, ship, light: washLight, inFront, seen, layer };
    previousWash?.update(dt, null, context);
    landingWash.update(dt, jets, context);
  }
  // Over a deck or high up there is nothing to stir up, only the jets themselves;
  // the bay holds its air until the door is open.
  if (!landingWash.active && (jets || landingWash.lit || landingWash.jets?.visible)) {
    landingWash.drive(dt, ship, jets?.lift ?? 0, jets?.height ?? 99,
      departure ? 1 - departure.port.aperture : smoothstep(0.02, 0.3, ship.airDensity ?? 0), layer, seen);
  }
}
let _landingProbe = null;
let _landingProbeAt = -1;
let _landingProbeBody = null;
let _landingProbeLandable = true;
let _landingProbeAfloat = false;
let _landingProbePad = null;
let groundWordsAfter = 0;   // just off the ground nobody asks about the ground
const _landingProbePos = new THREE.Vector3(Infinity, Infinity, Infinity);

function evaluateFlightLanding(planet, find = findLandingSite) {
  // The hull lands, not the camera forty metres behind it.
  const shipLocal = planet.worldPositionToLocal(_v4.copy(nav.pos).add(ship.group.position), new THREE.Vector3());
  const shipLocalQuat = planet.frameOrientation.clone().invert()
    .multiply(nav.quat).normalize();
  return find(planet, shipLocal, shipLocalQuat, {
    horizonQuat,
    velocity: planet.worldOffsetToLocal(nav.vel, _v3),
    floatPad: hasFloatableSea(planet)
      ? (dir, fwd) => evaluateFloatPad(planet, dir, fwd, { horizonQuat }) : null,
    clearPad: (local, turn) => rockField.clearPad(planet, local) && shipPadFree(planet, local, turn),
    // (asked in passing it only matters whether there is a place at all)
    trees: find === findLandingSite ? (centre, radius) => treesNear(planet, centre, radius) : null,
  });
}

// Standing trunks round a point, for the cameras that watch a landing; with the
// `felled` ones too, as they lie.
function treesNear(planet, centre, radius, felled = false) {
  if (!planet.flora || farFlora.planet !== planet || !farFlora.field?.nearby) return [];
  const species = farFlora.speciesForField(planet);
  const found = [];
  for (const { root, up, height, width, species: kind, id, variation: lot } of farFlora.field.nearby(centre, radius, 1, farFlora.density)) {
    const tree = { root, axis: up, height: (species[kind]?.height ?? 16) * height, crown: (species[kind]?.width ?? 8) * width * 0.5, radius: (species[kind]?.trunkRadius ?? 0.3) * width, base: species[kind] ? crownBase(species[kind]) : 0.3, lot };
    const down = vegetationDisturbance.trees?.poseOf(id);
    if (down) {
      if (!felled) continue;
      const rod = down.b || down.a, way = new THREE.Vector3().fromArray(rod.s);
      // one still on its way over will lie the way it was struck, propped on its limbs
      if (down.dir && way.dot(up) > 0.45) way.fromArray(down.dir).addScaledVector(up, 0.36).normalize();
      tree.axis = way.normalize();
      tree.root = new THREE.Vector3().fromArray(rod.p0).add(root).addScaledVector(way, -rod.foot);
    }
    found.push(tree);
  }
  return found;
}

shipView.pickParkedView = (from) => {
  const planet = ship.parkedPlanet;
  if (!planet || !ship.parkedLocal || state === 'takeoff' || ship.hoverMode || ship.afloat) return null;
  return viewOfParked(planet, ship, treesNear(planet, ship.parkedLocal, 62, true), { zoom: shipView.chaseZoom, from });
};

function probeCanTripodLand(planet) {
  const now = performance.now();
  if (_landingProbeBody !== planet || _landingProbeAt < 0) _landingProbe = _landingProbePad = null;
  if (!_landingProbe) {
    if (_landingProbeBody === planet
      && now - _landingProbeAt < 180
      && _landingProbePos.distanceToSquared(nav.pos) < 9) {
      return _landingProbeLandable;
    }
    _landingProbeAt = now;
    _landingProbeBody = planet;
    _landingProbePos.copy(nav.pos);
    _landingProbe = evaluateFlightLanding(planet, searchLandingSite);
  }
  // Broken ground takes ten or twenty milliseconds to search, and low over it
  // the ship asks again every few frames: the answer may come some frames later.
  while (_landingProbe && performance.now() - now < 0.8) {
    const { done, value: res } = _landingProbe.next();
    if (!done) continue;
    _landingProbe = null;
    _landingProbeLandable = Boolean(res?.landable);
    _landingProbeAfloat = Boolean(res?.landable && res.afloat);
    _landingProbePad = res?.landable ? res : null;
  }
  return _landingProbeLandable;
}

let standAfterHover = false;

/**
 * To a stop in the air: at a height, for a jump with the parachute, or over a `site` too
 * rough to stand on, so low that one steps off the ramp.
 */
function enterHover(planet, minClearance = 92, site = null) {
  standAfterHover = false;
  shipView.closeRamp();
  ship.orbitalStandby = false;
  ship.hoverMode = site ? 'extract' : 'high';
  ship.gearOffsets = [0, 0, 0];
  clearShipAfloat();
  recallInFlight = false;

  const seq = createHoverEntrySequence({
    planet,
    ship,
    shipView,
    nav,
    camera,
    horizonQuat,
    minClearance,
    site,
    trees: (centre, radius) => treesNear(planet, centre, radius),
    onCockpitReached: () => {
      ui.setCockpitView(true);
      ui.setHudMode('space');
    },
  });

  ship.parkedPlanet = planet;
  ship.parkedLocal = seq.hoverLocal;
  ship.parkedLocalQuat = seq.hoverLocalQuat;
  ship.setParked(seq.hoverUniv, seq.hoverWorldQuat);
  if (site) beginLandingWash(planet, groundPointUnder(planet, seq.hoverLocal, new THREE.Vector3()), new THREE.Vector3(0, 0, -1).applyQuaternion(seq.hoverLocalQuat));

  const entrySpd = clamp(nav.vel.length(), 35, 220);
  scriptedFlightSpd = entrySpd;
  landingHurried = false; landingPace = 1;
  seq.step(0);
  setState('landing');
  ui.showLand(false);
  nav.vel.set(0, 0, 0);
  addTween(seq.duration, (k) => {
    engineScript = seq.step(k);
    scriptedFlightSpd = entrySpd * (1 - k);
  }, () => {
    engineScript = null;
    scriptedFlightSpd = 0;
    ship.finishLanding();
    nodePipeline.cloudPass?.resetHistory();
    shipView.viewMode = 'cockpit';
    shipView.viewBlend = 1;
    shipView.parkedCamBlend = 1;
    shipView.freeYaw = 0;
    shipView.freePitch = 0;
    shipView.landingFovBlend = null;
    shipView.suppressCockpitSway = false;
    shipView.resetLookSway(nav.quat);
    landedRequireKeyRelease = Boolean(keys.KeyW || keys.Space);
    setState('landed');
    if (standAfterHover && shipView.standUp(nav, { landed: true })) setState('shipwalk');
    standAfterHover = false;
  }, { rate: paceLanding });
}

// Seamless landing or atmospheric hover entry (zero camera cuts):
// - Below 420 m over landable terrain: 3-pad tripod landing into `landed`.
// - Below 420 m over open water: the hull settles onto the surface and floats,
//   gear stowed, riding the swell (ship-float.js).
// - Below 420 m over ground too steep or rough to stand on: hangs over it with the
//   ramp a step above the slope (`hoverMode = 'extract'`, as when it fetches somebody),
//   to jump down from. Only where not even that is possible it stays high.
// - Above the landing band L arrests flight at the pilot's chosen altitude.
//   Shift+L (also in the pause menu) requests that same hover over a low pad.
function tryLand({ hover = false } = {}) {
  if (state !== 'space' || paused || pendingRoute || starMap?.isOpen || pulseBurst || riftRoute) return;
  if (spaceCtl.voyage) return void ui.setHint(() => t('voyage.landFirst'), false);
  if (spaceCtl.fieldSpeed > 0) return;
  worldCourse.release('taken');
  const port = currentPort();
  const guidance = dockGuidance(port,nav,shipView);
  if (guidance !== null) {
    if (guidance) {
      if (port.retryBerth) port.prepare();
      // Keep using live alignment and speed instead of pinning a stale
      // second instruction while the pilot turns onto the approach.
      berthPromptUntil = performance.now() + 8000;
      return;
    }
    cancelTimeWarp();
    departure = new Departure(port,ship,shipView,nav,true);
    // (a port one comes to from another star is a new one: its lift and the ring above are fetched on the way in)
    void openHome(port);
    setState('takeoff');
    return;
  }
  if (!nearest || nearest.isGasGiant || nearest.landable === false) return;
  const clearance = landingClearanceMeters(nearest, nav.pos, nearestAlt);
  const jump = hover || clearance >= LANDING_CLEARANCE_METERS;
  if (jump ? !canStartJumpHover() : nav.vel.length() >= 4000) {
    if (jump && clearance < 45) ui.setHint(() => t(jumpWords('hover.tooLow', nearest)), false);
    return;
  }

  const planet = nearest;
  if (!window.NMS_NOLOCK && pointerLockInput && !document.pointerLockElement) requestGameplayPointerLock();

  if (jump) {
    enterHover(planet, clearance);
    return;
  }

  const landing = evaluateFlightLanding(planet);

  if (!landing.landable) {
    const site = findDropSite(planet, ship, nav, {
      horizonQuat, rampTipAt: (k) => shipView.rampTipAt(k),
      trees: (centre, radius) => treesNear(planet, centre, radius), clearPad: (local, turn) => shipPadFree(planet, local, turn),
    });
    enterHover(planet, 92, site);
    if (!site) ui.setHint(() => t(jumpWords('hover.noRoom', planet)), false);
    else if (site.drop > 3) ui.setHint(() => t('hover.highStep', { m: Math.round(site.drop) }), false);
    return;
  }

  shipView.closeRamp();
  ship.orbitalStandby = false;
  ship.hoverMode = null;
  recallInFlight = false;
  ship.parkedPlanet = planet;
  ship.parkedLocal = landing.padLocal;
  ship.parkedLocalQuat = landing.parkedLocalQuat;
  ship.setParked(landing.padUniv, landing.parkedWorldQuat);
  const afloat = Boolean(landing.afloat);
  setShipAfloat(planet, landing);

  const landingFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(landing.parkedLocalQuat);
  vegetationDisturbance.setPlanet(planet.bodyId || planet.seed, planet);
  const padGround = groundPointUnder(planet, landing.padLocal, new THREE.Vector3());
  const landingScar = afloat ? null : vegetationDisturbance.addScar(padGround, LANDING_SCAR_RADIUS, {
    fwd: landingFwd,
    planet,
    hull: { at: landing.padLocal, turn: landing.parkedLocalQuat },
  });

  const seq = createLandingSequence({
    planet,
    ship,
    shipView,
    nav,
    camera,
    landing,
    trees: (centre, radius) => treesNear(planet, centre, radius),
    strikes: vegetationDisturbance.trees,
    clearPad: local => rockField.clearPad(planet, local),
    onTouchdown: () => {
      if (!afloat) { audio.cue('touchdown'); return; }
      audio.cue('water-splash');
      shipWaterSplash(planet, landing.padLocal, 1);
    },
    onNoseDown: () => audio.cue('gear-load'),
  });
  beginLandingWash(planet, padGround, landingFwd, { afloat });

  const entrySpd = clamp(nav.vel.length(), 45, 220);
  scriptedFlightSpd = entrySpd;
  landingHurried = false; landingPace = 1;
  seq.step(0);
  setState('landing');
  ui.showLand(false);
  nav.vel.set(0, 0, 0);
  addTween(seq.duration, (k) => {
    engineScript = seq.step(k);
    const { descent, wash, reach } = engineScript;
    scriptedFlightSpd = entrySpd * (1 - k) * (1 - descent);
    if (!landingScar) return;
    vegetationDisturbance.setFell(landingScar, (descent - 0.05) / 0.80);
    vegetationDisturbance.setScarBlast(landingScar, smoothstep(0.02, 0.38, descent) * (1 - smoothstep(0.84, 1.0, k)));
    vegetationDisturbance.setDownwash(padGround, reach, wash * (1 - smoothstep(0.88, 1.0, k) * 0.75));
  }, () => {
    if (landingScar) vegetationDisturbance.setFell(landingScar, 1);
    engineScript = null;
    scriptedFlightSpd = 0;
    // Watched from outside, it stays outside: the camera walks back to its
    // place behind the ship.
    if (!seq.wasCockpit) shipView.returnFromObserver();
    landingAfter = seq.after;
    nodePipeline.cloudPass?.resetHistory();
    shipView.viewBlend = 1;
    if (seq.wasCockpit) shipView.parkedCamBlend = 1;
    shipView.freeYaw = 0;
    shipView.freePitch = 0;
    shipView.landingFovBlend = null;
    shipView.suppressCockpitSway = false;
    shipView.resetLookSway(nav.quat);
    landedRequireKeyRelease = Boolean(keys.KeyW || keys.Space);
    setState('landed');
  }, { rate: paceLanding });
}

const BOARD_DISTANCE = 60;
const _rampLocalProbe = new THREE.Vector3();
const _rampBaseQuat = new THREE.Quaternion();
const _rampInvQuat = new THREE.Quaternion();
const _rampEuler = new THREE.Euler();
const _rollRightA = new THREE.Vector3();
const _rollRightB = new THREE.Vector3();
const _rollUpB = new THREE.Vector3();

function residualRollBetween(actualQuat, levelQuat) {
  _rollRightA.set(1, 0, 0).applyQuaternion(actualQuat);
  _rollRightB.set(1, 0, 0).applyQuaternion(levelQuat);
  _rollUpB.set(0, 1, 0).applyQuaternion(levelQuat);
  return Math.atan2(_rollRightA.dot(_rollUpB), _rollRightA.dot(_rollRightB));
}

function playerShipLocal(out = _rampLocalProbe) {
  if (!ship.parkedPlanet || !ship.parkedLocal || !ship.parkedLocalQuat) return null;
  if (state === 'walk' && walkCtl.planet === ship.parkedPlanet) {
    _rampInvQuat.copy(ship.parkedLocalQuat).invert();
    return out.copy(walkCtl.posLocal).sub(ship.parkedLocal).applyQuaternion(_rampInvQuat);
  }
  return null;
}

function isNearExteriorRamp() {
  if (state !== 'walk' || recallInFlight || ship.orbitalStandby || ship.parkAmt < 0.98) return false;
  const p = playerShipLocal();
  if (!p) return false;
  return Math.abs(p.x) < 3.4 && p.z > ship.def.dims.rampHingeZ - 0.8 && p.z < ship.def.dims.rampHingeZ + 8.6
    && Math.abs(p.y) < 4.5 && !shipView.rampOccupied(p);
}

function exteriorRampPrompt() {
  if (!isNearExteriorRamp()) return '';
  const p = _rampLocalProbe;
  if (shipView.rampTarget < 0.5) return t('prompt.openRamp');
  if (!shipView.rampWalkable(true)) return t('prompt.rampOpening');
  if (p.z > shipView.rampTipLocal().z - 0.35) {
    return ship.hoverMode === 'extract'
      ? t('prompt.boardHover')
      : ship.afloat ? t('prompt.boardSwim')
        : t('prompt.boardWalk');
  }
  return '';
}

// Continuous walk -> shipwalk handoff when walking up the open cargo ramp.
function tryEnterShipFromRamp() {
  if (state !== 'walk' || recallInFlight || ship.orbitalStandby
      || !walkCtl.planet || walkCtl.planet !== ship.parkedPlanet
      || !ship.parkedLocal || ship.parkAmt < 0.98 || !shipView.rampWalkable(true)) {
    return false;
  }
  const p = playerShipLocal();
  if (!p || !shipView.canBoardRamp(p.x, p.z)) return false;
  const deckY = shipView.rampFloorY(p.z, p.x);
  const feet = p.y - walkCtl.eyeHeight;
  if (Math.abs(feet - deckY) > 0.95) return false;
  const planet = walkCtl.planet;
  planet.localPositionToWorld(walkCtl.posLocal, nav.pos);
  nav.quat.copy(planet.frameOrientation).multiply(walkCtl.quat);

  shipView.walkFrameQuat(ship.parkedQuat, _rampBaseQuat, { landed: true, planet });
  _rampInvQuat.copy(_rampBaseQuat).invert();
  _q.copy(_rampInvQuat).multiply(nav.quat).normalize();
  _rampEuler.setFromQuaternion(_q, 'YXZ');
  const eyeOffset = p.y - (SHIP_WALK_EYE_HEIGHT + deckY);
  const velocity = walkCtl.hSpeed.clone().applyQuaternion(_rampInvQuat.copy(ship.parkedLocalQuat).invert());

  walkCtl.exit();
  shipView.enterFromRamp(ship.parkedPosUniv, ship.parkedQuat, {
    x: p.x, z: p.z,
    yaw: _rampEuler.y,
    pitch: _rampEuler.x,
    roll: _rampEuler.z,
    eyeOffset,
    velocity,
    stepPhase: walkCtl._stepPhase,
    running: walkCtl.running,
  });
  setState('shipwalk');
  return true;
}

/** Where nobody is aboard and she is in the way: up by herself, to wait there till she is called. Whether she goes. */
function sendShipUp() {
  if (state !== 'walk' || recallInFlight || ship.rises || ship.orbitalStandby || ship.hoverMode === 'high'
    || !ship.parkedPlanet || !ship.parkedLocal || ship.parkAmt < 0.98) return false;
  const planet = ship.parkedPlanet, pad = ship.parkedLocal, hovers = Boolean(ship.hoverMode);
  const ground = hovers || ship.afloat ? null : groundPointUnder(planet, pad, new THREE.Vector3());
  landingAfter?.(Infinity); landingAfter = null;
  surveyUnits.recall();
  if (shipView.rampTarget > 0.5) ship.emit('ramp-close', [0, 1.2, ship.def.dims.rampHingeZ]);
  if (ship.afloat) { audio.cue('water-splash'); shipWaterSplash(planet, pad, 0.8); }
  beginLandingWash(planet, ground || groundPointUnder(planet, pad, new THREE.Vector3()),
    new THREE.Vector3(0, 0, -1).applyQuaternion(ship.parkedLocalQuat), { afloat: ship.afloat });
  const way = hovers ? createAutoDepartSequence({ planet, ship, shipView }) : createStandAsideSequence({ planet, ship, shipView });
  const rises = ship.rises = { height: 0 };
  // (called back, or flown off in, before she is gone: another has the hull then)
  const hers = () => ship.rises === rises && ship.parkedLocal === pad && !recallInFlight;
  way.step(0);
  addTween(way.duration, (k) => {
    if (!hers()) { if (ship.rises === rises) ship.rises = null; return; }
    engineScript = way.step(k);
    rises.height = engineScript.risen;
    if (ground) vegetationDisturbance.setDownwash(ground, DOWNWASH_RADIUS, Math.min(1, engineScript.lift) * Math.exp(-Math.max(0, rises.height) / 16) * 0.95);
  }, () => {
    const gone = hers();
    if (ship.rises === rises) ship.rises = null;
    if (!gone) return;
    engineScript = null;
    standShipBy();
  });
  return true;
}

/** Whether nothing stands on the way down; a ship that does is sent up. */
const SHIP_ROOM = 34, SHIP_OVERHEAD = 14;
function racewayFree(course, planet) {
  if (ship.rises) return ship.rises.height > SHIP_OVERHEAD;
  if (ship.parkedPlanet !== planet || !ship.parkedLocal || ship.orbitalStandby || recallInFlight) return true;
  const { chart, line, start, end } = course, at = chart.fromLocal(ship.parkedLocal, new THREE.Vector3());
  let near = Infinity;
  for (let s = start.s - 8; s < start.s + course.long + 40 && s < line.long; s += 8) { const p = line.at(s); near = Math.min(near, Math.hypot(p.x - at.x, p.z - at.z)); }
  if (near > SHIP_ROOM || ship.parkedLocal.angleTo(course.dir) * planet.R > course.long + 400 || !sendShipUp()) return true;
  return false;
}

function standShipBy() {
  ship.landingPose = null;
  ship.orbitalStandby = true;
  ship.hoverMode = null;
  ship.parkedLocal = null;
  ship.parkedLocalQuat = null;
  ship.parkedPosUniv = null;
  ship.parkAmt = 0;
}

function scheduleHoverShipAutoDepart(planet) {
  let departed = false;
  addTween(1.8, () => {}, () => {
    if (departed || ship.hoverMode !== 'high' || ship.parkedPlanet !== planet) return;
    if (state === 'shipwalk' || state === 'landed' || state === 'landing') return;
    departed = true;
    ship.emit('ramp-close', [0, 1.2, ship.def.dims.rampHingeZ]);
    const autoSeq = createAutoDepartSequence({ planet, ship, shipView });
    addTween(autoSeq.duration, (k) => {
      if (ship.hoverMode !== 'high' || recallInFlight) return;
      engineScript = autoSeq.step(k);
    }, () => {
      if (!recallInFlight) engineScript = null;
      if (ship.hoverMode !== 'high' || recallInFlight) return;
      standShipBy();
    });
  });
}

// Whether there is nothing but space beyond the open door, and the ship lies still in it.
shipView.spaceBeyond = () => {
  const { helm } = shipView; if (!helm || canStartJumpHover(helm) || envUnderwater) return false;
  if (nearest && (nearest.isGasGiant ? nearest.environment.upWeight(nearestAlt) > 0 : nearestAlt < Math.max(nearest.atmoHeight || 0, 4000))) return false;
  return helm.vel.lengthSq() < .3;
};
const spacewalk = new Spacewalk(renderer.domElement, {
  lookScale: () => shipView.fpLookScale(),
  onTouch: (hard) => audio.sfx?.play?.('rover_hook', { gain: Math.min(.4, .08 + hard * .06), pitch: .55 }),
  onLeash: () => ui.setHint(() => t('eva.leash'), false),
});
// Off the end of the ramp, out of the pull of the deck: the ship keeps her place by herself.
function stepOutside() {
  const { walkPos: p, walkVelocity: v } = shipView;
  shipView.pendingSurfaceExit = false;
  spacewalk.enter(ship, shipView, { yaw: shipView.walkYaw, pitch: shipView.walkPitch,
    pos: _v.set(p.x, SHIP_WALK_EYE_HEIGHT + shipView.rampFloorY(p.z, p.x) + shipView.eyeOffset, p.z), vel: _v2.set(v.x * .7, .18, Math.max(.9, v.z * .7)) });
  setState('spacewalk');
  return true;
}
// Where somebody outside is, from where the ship is.
function updateSpacewalk(dt) {
  if (!shipView.helm) return setState('space');
  spacewalk.update(dt);
  const { anchorPos, anchorQuat } = shipView;
  if (spacewalk.aboard) {
    shipView.enterFromRamp(anchorPos, anchorQuat, spacewalk.landing());
    setState('shipwalk');
    return;
  }
  nav.pos.copy(spacewalk.pos).applyQuaternion(anchorQuat).add(anchorPos);
  // (a station by which she lies is as solid as she is)
  const port = currentPort(), room = port?.clearance(nav.pos) ?? Infinity;
  if (room < 1) {
    const away = _v.set(0, 0, 0);
    for (const axis of ['x', 'y', 'z']) { _v2.copy(nav.pos); _v2[axis] += .25; away[axis] = port.clearance(_v2) - room; }
    if (away.lengthSq() > 1e-8) { away.normalize(); nav.pos.addScaledVector(away, Math.min(1 - room, .5)); spacewalk.stopAgainst(away.applyQuaternion(_q.copy(anchorQuat).invert()), Math.min(1 - room, .5)); }
  }
  nav.quat.copy(anchorQuat).multiply(spacewalk.eye);
}
// What a world gives back of its sun to somebody off it in space, as a share of the light from
// below that is on record, which is that of its land close to: by how much of the view it takes up.
const shine = { land: new THREE.Color(.50, .58, .68), share: new THREE.Color() };
function worldshine() {
  const { share, land } = shine; share.setRGB(0, 0, 0); if (!nearest) return shine;
  const r = _v.copy(nav.pos).sub(nearest.posUniv).length(), lit = .5 + .5 * _v.divideScalar(r).dot(nearest.sunDirWorld);
  const much = lightingFrame.keyIntensity * .5 * lit * Math.min(1, nearest.R / r) ** 2;
  for (const c of ['r', 'g', 'b']) share[c] = much * land[c] * lightingFrame.keyColor[c] / Math.max(hemi.groundColor[c] * hemi.intensity, 1e-6);
  // (the suit takes the ground at its feet half as often again by the root of this)
  const luma = Math.max(1e-6, share.r * .2126 + share.g * .7152 + share.b * .0722), root = (Math.sqrt(2.25 + 4 * luma) - 1.5) / 2;
  share.multiplyScalar(root * root / luma);
  return shine;
}
function spacewalkPrompt() {
  if (spacewalk.homing) return t('eva.back');
  return spacewalk.away > 30 ? t('eva.away', { m: Math.round(spacewalk.away) }) : '';
}

// Continuous shipwalk -> walk (or skydive when hovering high!) handoff when
// stepping off the end of the open cargo ramp.
function handOffRampExitToSurface() {
  if (state === 'shipwalk' && shipView.pendingSurfaceExit && shipView.helm) return stepOutside();
  if (state !== 'shipwalk' || !shipView.pendingSurfaceExit || !ship.parkedPlanet) return false;
  shipView.pendingSurfaceExit = false;
  const planet = ship.parkedPlanet;
  const posLocal = planet.worldPositionToLocal(nav.pos, new THREE.Vector3());
  const localCamQ = _q.copy(planet.frameOrientation).invert().multiply(nav.quat).normalize();
  const viewDir = new THREE.Vector3(0, 0, -1).applyQuaternion(localCamQ).normalize();

  const run = shipView.running;
  const carryLocal = shipView.walkVelocity.clone().applyQuaternion(ship.parkedLocalQuat);

  const posR = posLocal.length();
  const upDir = _v2.copy(posLocal).multiplyScalar(1 / Math.max(posR, 1));
  const surfaceR = planet.hasLiquid && Number.isFinite(planet.seaRadius)
    ? Math.max(planet.surfaceRadius(upDir), planet.seaRadius)
    : planet.surfaceRadius(upDir);
  const dropClearance = posR - surfaceR - walkCtl.eyeHeight;

  if (ship.hoverMode === 'high' || dropClearance > 8.5) {
    // HALO / hover jump! Leap clear of the aft ramp lip into freefall.
    // (the same legs throw one no higher where less pulls one back)
    const spring = bare(planet) ? Math.sqrt(Math.min(1, planet.gravity / 9.8)) : 1;
    const aftPush = new THREE.Vector3(0, (run ? 5.8 : 4.6) * spring, run ? 6.8 : 5.2).applyQuaternion(ship.parkedLocalQuat);
    carryLocal.add(aftPush);
    skydiveCtl.enter(planet, posLocal, viewDir, carryLocal);
    if (skydiveCtl.bare) surfaceGameplay.onWalkJump(); else audio.cue('chute-exit');
    planet.localPositionToWorld(skydiveCtl.posLocal, nav.pos);
    nav.quat.copy(planet.frameOrientation).multiply(skydiveCtl.quat);
    setState('skydive');
    scheduleHoverShipAutoDepart(planet);
    return true;
  }

  walkCtl.enter(planet, posLocal, viewDir);
  const carryRoll = residualRollBetween(localCamQ, walkCtl.quat);
  if (Math.abs(carryRoll) > 1e-4) {
    walkCtl._rollTilt = carryRoll;
    walkCtl.updateQuat();
  }
  walkCtl.hSpeed.copy(carryLocal).projectOnPlane(upDir);
  walkCtl._stepPhase = shipView.stepPhase;
  walkCtl.running = run;
  walkCtl.grounded = !(ship.hoverMode && dropClearance > 0.5);
  planet.localPositionToWorld(walkCtl.posLocal, nav.pos);
  nav.quat.copy(planet.frameOrientation).multiply(walkCtl.quat);
  setState('walk');
  return true;
}

function parkedShipDistance() {
  if (ship.orbitalStandby || !ship.parkedPosUniv) return Infinity;
  return ship.parkedPosUniv.distanceTo(nav.pos);
}

// Cinematic out-of-sight fly-in recall (`T`): relocates the ship outside the
// player's camera frustum, sweeps in tail-first toward the clearing the player
// is facing (or executes a low-altitude Hot Extraction hover with the open
// cargo ramp resting right above a steep slope when no flat ground exists),
// and automatically opens the rear cargo ramp so the player can run aboard!
function recallShip() {
  if (state !== 'walk' || !walkCtl.planet || recallInFlight) return false;
  const planet = walkCtl.planet;
  const up = _v.copy(walkCtl.posLocal).normalize();
  walkCtl.frame(up, _v2, _v3); // east in _v2, north in _v3
  const lookFwd = new THREE.Vector3()
    .copy(_v3).multiplyScalar(Math.cos(walkCtl.yaw))
    .addScaledVector(_v2, Math.sin(walkCtl.yaw))
    .normalize();

  const trees = treesNear(planet, walkCtl.posLocal, 95);
  const target = findRecallSite(planet, walkCtl.posLocal, lookFwd, {
    horizonQuat,
    trees,
    rampTipAt: (t) => shipView.rampTipAt(t),
    clearPad: (local, turn) => shipPadFree(planet, local, turn),
    // (or in the middle of a leap out of the water)
    floatPad: (walkCtl.swimming || walkCtl.waterDepth > walkCtl.standEyeHeight) && hasFloatableSea(planet)
      ? (dir, fwd) => evaluateFloatPad(planet, dir, fwd, { horizonQuat }) : null,
  });
  if (!target) return false;

  recallInFlight = true;
  ship.rises = null;
  surveyUnits.recall();
  ship.orbitalStandby = false;
  ship.hoverMode = target.mode === 'hover-extract' ? 'extract' : null;
  ship.gearOffsets = target.gearOffsets || [0, 0, 0];
  ship.parkedPlanet = planet;
  ship.parkedLocal = target.padLocal;
  ship.parkedLocalQuat = target.parkedLocalQuat;
  ship.setParked(target.padUniv, target.parkedWorldQuat);
  setShipAfloat(planet, target);

  const flyIn = createRecallFlyInSequence({
    planet,
    ship,
    shipView,
    playerPosLocal: walkCtl.posLocal,
    playerLookFwd: lookFwd,
    target,
    trees,
    treesAt: (centre, radius) => treesNear(planet, centre, radius),
    strikes: vegetationDisturbance.trees,
    onTouchdown: () => {
      if (target.afloat) {
        audio.cue('water-splash');
        shipWaterSplash(planet, target.padLocal, 1);
      } else if (target.mode === 'landed') audio.cue('touchdown');
    },
    onNoseDown: () => audio.cue('gear-load'),
  });
  const recallFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(target.parkedLocalQuat);
  const padGround = groundPointUnder(planet, target.padLocal, new THREE.Vector3());
  vegetationDisturbance.setPlanet(planet.bodyId || planet.seed, planet);
  const recallScar = target.mode === 'landed' && !target.afloat
    ? vegetationDisturbance.addScar(padGround, LANDING_SCAR_RADIUS, { fwd: recallFwd, planet, hull: { at: target.padLocal, turn: target.parkedLocalQuat } })
    : null;

  beginLandingWash(planet, padGround, recallFwd, { afloat: target.afloat });
  audio.cue('recall-flyin');
  const { afloat: onWater, mode: how } = target;
  ui.setHint(() => (onWater
    ? t('recall.water')
    : how === 'hover-extract'
      ? t('recall.hover')
      : t('recall.land')), true);

  // The trees it brings down fall past whoever called it.
  const { trees: strikes } = vegetationDisturbance;
  if (strikes) strikes.person = walkCtl.posLocal;
  flyIn.step(0);
  addTween(flyIn.duration, (k) => {
    if (!recallInFlight) return;
    engineScript = flyIn.step(k);
    const { descent, wash, reach } = engineScript;
    if (recallScar) {
      vegetationDisturbance.setFell(recallScar, (descent - 0.05) / 0.80);
      vegetationDisturbance.setScarBlast(recallScar, smoothstep(0.02, 0.38, descent) * (1 - smoothstep(0.84, 1.0, k)));
    }
    if (target.mode === 'landed' || descent > 0) {
      vegetationDisturbance.setDownwash(padGround, reach, wash * (1 - smoothstep(0.88, 1.0, k) * 0.75));
    }
  }, () => {
    if (strikes) strikes.person = null;
    if (!recallInFlight) return;
    if (recallScar) vegetationDisturbance.setFell(recallScar, 1);
    recallInFlight = false;
    engineScript = null;
    if (target.mode === 'landed') landingAfter = flyIn.after; else ship.finishLanding();
    nodePipeline.cloudPass?.resetHistory();
    shipView.openRamp();
    shipView.rampMax = shipView.groundClampedRampMax();
    shipView.rampT = Math.min(shipView.rampT, shipView.rampMax);
  });
  return true;
}

// Assisted ramp boarding (NMS.board debug helper): opens the
// cargo ramp and glides into the hold.
function boardShip() {
  if (state !== 'walk' || !walkCtl.planet) return false;
  const dist = parkedShipDistance();
  if (dist > BOARD_DISTANCE) {
    ui.setHint(() => t('ship.tooFar', { distance: Number.isFinite(dist) ? Math.round(dist) + ' m' : t('ship.distanceUnknown') }), true);
    audio.cue('denied');
    return false;
  }
  const planet = walkCtl.planet;
  const startLocal = planet.worldPositionToLocal(nav.pos, new THREE.Vector3());
  const startLocalQuat = planet._invFrame.clone().multiply(nav.quat);
  const spawnLocal = new THREE.Vector3(0, SHIP_WALK_EYE_HEIGHT, ship.def.dims.holdEndZ - 1.6);
  const targetLocal = ship.parkedLocal.clone()
    .add(spawnLocal.clone().applyQuaternion(ship.parkedLocalQuat));
  const targetLocalQuat = shipView.walkFrameQuat(
    ship.parkedLocalQuat,
    new THREE.Quaternion(),
    { landed: true, planet },
  );
  walkCtl.exit();
  nav.vel.set(0, 0, 0);
  setState('boarding');
  audio.cue('board');
  shipView.openRamp();
  addTween(0.9, (k) => {
    const e = easeInOut(k);
    planet.localPositionToWorld(_v.lerpVectors(startLocal, targetLocal, e), nav.pos);
    nav.quat.copy(planet.frameOrientation)
      .multiply(_q.copy(startLocalQuat).slerp(targetLocalQuat, e));
  }, () => {
    const anchorPos = planet.localPositionToWorld(ship.parkedLocal, new THREE.Vector3());
    const anchorQuat = planet.frameOrientation.clone().multiply(ship.parkedLocalQuat);
    shipView.enterShipwalk(anchorPos, anchorQuat, { z: spawnLocal.z, yaw: 0 });
    setState('shipwalk');
  });
  return true;
}

// Assisted exit helper (NMS.exitShip debug helper).
function exitShip() {
  if (state !== 'shipwalk' || !ship.parkedPosUniv) return false;
  const planet = ship.parkedPlanet;
  if (!planet || ship.parkAmt < 0.98) return false;
  if (shipView.walkPos.z < ship.def.dims.rampControlZ) {
    ui.setHint(() => t('ship.walkToRamp'), true);
    return false;
  }
  if (shipView.rampTarget < 0.5) shipView.toggleRamp();
  const startLocal = planet.worldPositionToLocal(nav.pos, new THREE.Vector3());
  const startLocalQuat = planet._invFrame.clone().multiply(nav.quat);
  const exitShipLocal = new THREE.Vector3(0, -SHIP_LANDING_PROFILE.bounds.minY, shipView.rampTipLocal().z + 2.6);
  const exitLocal = ship.parkedLocal.clone()
    .add(exitShipLocal.applyQuaternion(ship.parkedLocalQuat));
  const exitDir = exitLocal.clone().normalize();
  exitLocal.copy(exitDir).multiplyScalar(walkCtl.eyeRadiusAt(planet, exitDir));
  const toShip = _v.copy(ship.parkedLocal).sub(exitLocal)
    .projectOnPlane(exitDir).normalize();
  const exitLocalQuat = horizonQuat(exitDir, toShip, new THREE.Quaternion());
  setState('boarding');
  shipView.shipwalk = false;
  audio.cue('board');
  addTween(0.8, (k) => {
    const e = easeInOut(k);
    planet.localPositionToWorld(_v.lerpVectors(startLocal, exitLocal, e), nav.pos);
    nav.quat.copy(planet.frameOrientation)
      .multiply(_q.copy(startLocalQuat).slerp(exitLocalQuat, e));
  }, () => {
    const toShipDone = _v.copy(ship.parkedLocal).sub(exitLocal)
      .projectOnPlane(exitDir).normalize();
    walkCtl.enter(planet, exitLocal.clone(), toShipDone);
    planet.localPositionToWorld(walkCtl.posLocal, nav.pos);
    nav.quat.copy(planet.frameOrientation).multiply(walkCtl.quat);
    setState('walk');
  });
  return true;
}

// Player-controlled liftoff from the pilot's seat of a parked ship (`landed`).
// Preserves whichever view (1st-person cockpit or 3rd-person chase) is active,
// seals the cargo ramp, retracts landing gear and hands off smoothly to `space`.
function launchParkedShip() {
  outings.farewell();
  if (departure && state==='landed') {
    if (!departure.launch()) return false;
    setState('takeoff');
    return true;
  }
  if (state !== 'landed' || !ship.parkedPlanet || !ship.parkedLocal) return false;
  const planet = ship.parkedPlanet;
  if (shipView.rampTarget > 0.5) {
    shipView.closeRamp();
    ship.emit('ramp-close', [0, 1.2, ship.def.dims.rampHingeZ]);
  } else {
    shipView.closeRamp();
  }
  surveyUnits.recall();
  const highHover = ship.hoverMode === 'high';
  if (highHover && shipView.isCockpit()) {
    // Sync nav to this frame's planet-locked hover pose before releasing the
    // hold so planetary orbit/rotation during this tick never drops altitude.
    if (ship.parkedPosUniv) {
      shipView.evalParkedCameraLocal(planet, _v, _q);
      nav.pos.copy(ship.parkedPosUniv).add(_v.applyQuaternion(ship.parkedQuat));
      nav.quat.copy(ship.parkedQuat).multiply(_q);
    }
    ship.landingPose = null;
    ship.hoverMode = null;
    ship.parkedPlanet = null;
    ship.parkedLocal = null;
    ship.parkedLocalQuat = null;
    ship.parkedPosUniv = null;
    ship.parkAmt = 0;
    nav.vel.set(0, 0, 0);
    setState('space');
    return true;
  }
  const launchGround = highHover || ship.afloat
    ? null : groundPointUnder(planet, ship.parkedLocal, new THREE.Vector3());
  if (ship.afloat) {
    audio.cue('water-splash');
    shipWaterSplash(planet, ship.parkedLocal, 0.8);
  }
  landingAfter?.(Infinity); landingAfter = null;
  const fromWater = ship.afloat;
  if (!highHover) beginLandingWash(planet, launchGround || groundPointUnder(planet, ship.parkedLocal, new THREE.Vector3()), new THREE.Vector3(0, 0, -1).applyQuaternion(ship.parkedLocalQuat), { afloat: fromWater });
  const seq = createTakeoffSequence({ planet, ship, shipView, nav });
  seq.step(0);
  takeoffEngineBoost = highHover ? 0 : 0.25;
  scriptedFlightSpd = highHover ? 0 : 4;
  setState('takeoff');
  addTween(seq.duration, (k) => {
    engineScript = seq.step(k);
    if (launchGround || fromWater) {
      const { lift, drive } = engineScript;
      takeoffEngineBoost = 0.05 + 0.04 * Math.min(1, lift) + 0.88 * drive;
      scriptedFlightSpd = lerp(4, 130, smoothstep(0.45, 1.0, k));
    }
    if (launchGround) {
      const { lift, height } = engineScript;
      vegetationDisturbance.setDownwash(launchGround, DOWNWASH_RADIUS, Math.min(1, lift) * Math.exp(-Math.max(0, height) / 16) * 0.95);
    }
  }, (late) => {
    takeoffEngineBoost = 0;
    engineScript = null;
    scriptedFlightSpd = 0;
    seq.finish();
    // the rest of this frame is already flown, or the world stops for it
    nav.pos.addScaledVector(nav.vel, late);
    clearShipAfloat();
    ship.landingPose = null;
    ship.hoverMode = null;
    ship.orbitalStandby = false;
    ship.gearOffsets = [0, 0, 0];
    ship.parkedPlanet = null;
    ship.parkedLocal = null;
    ship.parkedLocalQuat = null;
    ship.parkedPosUniv = null;
    ship.parkAmt = 0;
    setState('space');
  });
  return true;
}

const NO_KEYS = Object.freeze({});
const roverScene = { radio, state: '', paused: false, front: false, nav, light: null, night: 0, air: 0, rain: 0, environment: null, intensity: 1, zoom: 1, distance: 0, temperature: 12,
  clock: () => { const h = localSolarTimeAt(motorPool.patch.planet, nav.pos) ?? 12; return `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor(h % 1 * 60)).padStart(2, '0')}`; } };
// Where the hall of the home port keeps them: left of the way to the ramp, nose to whoever comes in.
const hallPlaces = new Map(), hallBlocked = new WeakSet();
function roverHall() {
  const port = departure?.port, bay = port?.bay;
  if (!port?.group || !port.hall || bay.id !== 'A01') return null;
  let place = hallPlaces.get(port);
  if (!place) {
    place = { group: port.group, gate: port.gatePose(bay.id), sill: bay.sill, x: 18.5, z: -149, yaw: 0 };
    hallPlaces.set(port, place);
    const block = (x0, z0, x1, z1) => bay.walk.blocks.push({ min: [place.x + x0, place.z + z0], max: [place.x + x1, place.z + z1] });
    if (!hallBlocked.has(bay)) { hallBlocked.add(bay); block(-2.15, -3.8, 2.15, 3.8); for (const x of [-2.45, 2.45]) for (const z of [-2.37, 3.53]) block(x - .8, z - .8, x + .8, z + .8); }
  }
  return place;
}
// What the suit's jets show and sound like (surface/jets.js)
const suitPlumes = new SuitPlumes(scene), suitWash = new SuitWash(scene);
let suitKicks = 0, suitHeat = 0;
function flySuit(dt, body) {
  if (state === 'spacewalk') {
    // (the pack's own thrust goes along the back; what holds one still is too little to be seen)
    const along = clamp(spacewalk.push.y * .4 - spacewalk.push.z, 0, 1), power = paused ? 0 : along * 1.1;
    if (!paused) suitPlumes.update(dt, body.root.visible ? body.root : null, power, 0, 1, 1e4, _v.set(0, 1, 0).applyQuaternion(body.root.quaternion));
    if (!paused) suitHeat += (Math.min(1, power) - suitHeat) * (1 - Math.exp(-dt * (power > suitHeat ? 4 : .7)));
    body.heatJets?.(suitHeat, suitHeat * .82);
    // it is heard through the suit
    audio.sfx?.loop('suit_burn', paused ? 0 : .11 * spacewalk.power ** .7, .06);
    return;
  }
  if (skydiveCtl.bare) {
    // Nothing else holds whoever jumps where there is no air; heard through the suit, as out in space
    const { planet, posLocal, descent } = skydiveCtl, power = paused ? 0 : skydiveCtl.jets, over = skydiveCtl.agl;
    if (!paused) {
      suitPlumes.update(dt, body.root.visible ? body.root : null, power, 0, 1 - envDay, over, _v.copy(posLocal).normalize().applyQuaternion(planet.frameOrientation));
      suitWash.update(dt, { planet, at: posLocal, over, power: descent.thrust > 1 ? power : 0, kicked: false, light: outdoorLight(), nav, gravity: planet.gravity, reach: 11, sheet: true });
      suitHeat += (Math.min(1, power) - suitHeat) * (1 - Math.exp(-dt * (power > suitHeat ? 4 : .7)));
    }
    body.heatJets?.(suitHeat, suitHeat * .82);
    audio.sfx?.loop('suit_burn', .30 * Math.min(1, power) ** 1.2, power > 0 ? .04 : .12);
    return;
  }
  // (on the board only the pack's two, and the ride says how hard)
  const { mounted } = roverScene, up = state === 'walk' && walkCtl.planet && (mounted || !outings.aboard && !walkCtl.swimming), { jets } = walkCtl, power = up && !paused ? mounted ? mounted.pack * 1.45 : jets.power : 0;
  if (!paused) suitPlumes.update(dt, up && body.root.visible ? body.root : null, mounted ? { back: power } : power, Math.min(1, walkCtl.planet?.atmoDensity || 0), 1 - envDay * envInAtmo, mounted ? mounted.over : walkCtl.overGround, up ? _v.copy(walkCtl.posLocal).normalize().applyQuaternion(walkCtl.planet.frameOrientation) : null);
  if (!paused && !mounted && (power > 0.02 || suitWash.dust.live)) suitWash.update(dt, { planet: up ? walkCtl.planet : null, at: walkCtl.posLocal, over: walkCtl.overGround, power, kicked: jets.kicks !== suitKicks, light: outdoorLight(), nav, gravity: walkCtl.planet?.gravity ?? 9.8 });
  suitKicks = jets.kicks;
  // the throats take a moment to glow, and some seconds to go dark
  if (!paused) suitHeat += (Math.min(1, power) - suitHeat) * (1 - Math.exp(-dt * (power > suitHeat ? 4 : .7)));
  body.heatJets?.(suitHeat, mounted ? 0 : suitHeat * .82);
  audio.sfx?.loop('suit_burn', 0.34 * Math.min(1, power) ** 1.4, power > 0 ? 0.03 : 0.09);
}
function updateMotorPool(dt) {
  if (!motorPool?.ready) {
    if (motorPool && (state === 'walk' || loadingCleared && (departure || arrival?.ready))) { motorPool.load(); motorPool.update(dt, roverScene); }
    return;
  }
  const afoot = state === 'walk' ? walkCtl.planet : null, planet = afoot ?? motorPool.patch.planet, c = roverScene;
  // Left behind in another system it goes back up, once: it is in orbit from then on, and may be asked for.
  outings.leave((there) => !universe.system?.planets?.includes(there) && !universe.system?.bodies?.includes?.(there));
  c.state = state; c.paused = paused; c.light = outdoorLight(); c.hall = roverHall();
  if (planet) {
    const high = _v.copy(planet.sunDirLocal).dot(_v2.copy(afoot ? walkCtl.posLocal : motorPool.stand.local).normalize());
    c.night = 1 - clamp((high + 0.04) / 0.2, 0, 1); c.air = Math.min(1, planet.atmoDensity || 0);
  }
  c.rain = weatherFilm.uFilm.value.x; c.environment = sceneRadiance.outdoorEnvironment || sceneRadiance.spaceEnvironment || null; c.intensity = sceneRadiance.environmentIntensity ?? 1;
  c.zoom = Math.tan(BASE_FOV * Math.PI / 360) / Math.tan(camera.fov * Math.PI / 360);
  motorPool.update(dt, c);
  updateBoard(dt, c);
  const aboard = outings.aboard && state === 'walk';
  if (aboard) ui.setCrosshair(false);
  else if (roverScene.aboard && state === 'walk' && !paused) ui.setCrosshair(true);
  if (roverScene.aboard !== aboard) shipView.fpZoomTarget = 1;
  roverScene.aboard = aboard;
  // in the cab its own instruments say it all
  roverScene.dash = aboard && motorPool.aboard && motorPool.ride.view === 'cab';
  outings.tell(state === 'walk' && fieldCamera?.wanted ? 'camera' : null);
}
// It is fetched once there is snow under one's boots, and is on the card before it is asked for.
let boardWarm = false, raceWarm = false, skiWarm = false, skiRaceWarm = false, bikeWarm = false, bikeRaceWarm = false;
function updateBoard(dt, c) {
  if (!boardRun.loading && state === 'walk' && !paused && walkCtl.sunk > .012) boardRun.load();
  if (boardRun.ready && !boardWarm) boardWarm = boardRun.roots.every(prepareExterior);
  else if (boardWarm && !raceWarm) { void boardRace.show.load(); if (boardRace.show.ready) boardRace.warm = raceWarm = boardRace.roots.every(prepareExterior); }
  // (the skis and the bicycle once they have been asked for)
  if (skiRun.ready && !skiWarm) skiWarm = skiRun.roots.every(prepareExterior);
  else if (skiWarm && !skiRaceWarm && (skiRun.aboard || skiRace.agreed)) { void skiRace.show.load(); if (skiRace.show.ready) skiRace.warm = skiRaceWarm = skiRace.roots.every(prepareExterior); }
  if (bikeRun.ready && !bikeWarm) bikeWarm = bikeRun.roots.every(prepareExterior);
  else if (bikeWarm && !bikeRaceWarm && (bikeRun.aboard || bikeRace.agreed)) { void bikeRace.show.load(); if (bikeRace.show.ready) bikeRace.warm = bikeRaceWarm = bikeRace.roots.every(prepareExterior); }
  if (!paused) raceMeet.update(dt);
  boardRun.update(dt, c); skiRun.update(dt, c); bikeRun.update(dt, c);
  c.mounted = state === 'walk' ? astride().mount(nav) : null;
  boardVeil(Math.max(...[boardRun, boardRace, skiRun, skiRace, bikeRun, bikeRace].map((one) => one.black)));
}
// The blink of an eye on the way up the hill, for whoever would rather be there.
let blink = null;
function boardVeil(much) {
  if (!blink) { if (!(much > 0)) return; blink = document.createElement('div'); blink.style.cssText = 'position:absolute;inset:0;background:#000;pointer-events:none'; document.getElementById('app').append(blink); }
  blink.style.opacity = much.toFixed(3); blink.style.visibility = much > 0 ? 'visible' : 'hidden';
}

// Debug/capture utility (NMS.takeoff, used by screenshot.js and seamtest.js):
// launches straight up from the camera's current position or parked ship.
function takeoff(planet = walkCtl.planet ?? skydiveCtl.planet ?? ship.parkedPlanet, launchPos = nav.pos.clone(), launchUp = null) {
  outings.farewell();
  if (state === 'landed' && ship.parkedPlanet && !launchUp) return launchParkedShip();
  if (!planet) return false;
  if (walkCtl.active) walkCtl.exit();
  if (skydiveCtl.active) skydiveCtl.exit();
  shipView.closeRamp();
  surveyUnits.recall();
  recallInFlight = false;
  const startLocal = planet.worldPositionToLocal(launchPos, new THREE.Vector3());
  const upLocal = launchUp
    ? planet.worldOffsetToLocal(launchUp, new THREE.Vector3()).normalize()
    : startLocal.clone().normalize();
  const endLocal = startLocal.clone().addScaledVector(upLocal, 420);
  const localQuat = planet._invFrame.clone().multiply(nav.quat);
  planet.localPositionToWorld(startLocal, nav.pos);
  const launchGround = groundPointUnder(planet, startLocal, new THREE.Vector3());
  ship.landingPose = null;
  ship.hoverMode = null;
  ship.orbitalStandby = false;
  ship.gearOffsets = [0, 0, 0];
  ship.parkedPlanet = null;
  ship.parkedLocal = null;
  ship.parkedLocalQuat = null;
  ship.parkedPosUniv = null;
  ship.parkAmt = 0;
  setState('takeoff');
  addTween(1.5, (k) => {
    planet.localPositionToWorld(_v.lerpVectors(startLocal, endLocal, easeInOut(k)), nav.pos);
    vegetationDisturbance.setDownwash(launchGround, DOWNWASH_RADIUS, 1 - k);
    nav.quat.copy(planet.frameOrientation).multiply(localQuat);
  }, () => {
    setState('space');
    planet.localOffsetToWorld(upLocal, nav.vel).multiplyScalar(140);
  });
  return true;
}

function selectRouteBody(systemSpec, bodyId = null) {
  const systemBodies = [...systemSpec.bodies, ...(systemSpec.compactObjects || [])];
  const bodies = new Map(systemBodies.map((body) => [body.bodyId, body]));
  const body = bodyId ? bodies.get(bodyId) : null;
  if (body) return body;

  const typePriority = { lush: 7, ocean: 6, desert: 4, ice: 3, barren: 2, exotic: 2, toxic: 1, lava: 0 };
  const primaries = systemBodies.filter((candidate) => !candidate.isMoon);
  const landable = primaries.filter((candidate) => candidate.landable !== false);
  const candidates = landable.length ? landable : primaries;
  return candidates.reduce((best, candidate) => {
    if (!best) return candidate;
    const candidateScore = (typePriority[candidate.type] ?? 1) * 1e7 + candidate.radius;
    const bestScore = (typePriority[best.type] ?? 1) * 1e7 + best.radius;
    return candidateScore > bestScore ? candidate : best;
  }, null);
}

function blackHoleArrivalDistance(body) {
  return body.type === 'blackHole'
    ? body.accretionRadius * 2.15
    : arrivalRadius(body.type, body.radius, ARRIVAL_FACTOR);
}

function shapeBlackHoleApproachDirection(direction, spec) {
  const basis = computeBlackHoleBasis(spec);
  const planar = direction.clone().projectOnPlane(basis.normal);
  if (planar.lengthSq() < 1e-4) planar.copy(basis.forward);
  planar.normalize();
  const sign = direction.dot(basis.normal) < -0.05 ? -1 : 1;
  const elev = clamp(Math.abs(direction.dot(basis.normal)), 0.115, 0.155);
  return planar.multiplyScalar(Math.sqrt(1 - elev * elev))
    .addScaledVector(basis.normal, sign * elev)
    .normalize();
}

function approachBlackHole(blackHole) {
  const rawDir = nav.pos.clone().sub(blackHole.posUniv);
  if (rawDir.lengthSq() < 1) rawDir.set(0.28, 0.24, 1);
  const direction = shapeBlackHoleApproachDirection(rawDir.normalize(), blackHole.spec);
  nav.pos.copy(blackHole.posUniv).addScaledVector(direction, blackHoleArrivalDistance(blackHole.spec));
  nav.vel.set(0, 0, 0);
  lookQuatAt(nav.pos, blackHole.posUniv, nav.quat);
  focusPlanet = null;
  spaceCtl.focus = null;
  ui.setHint(() => t('arrival.blackHole', { name: localName(blackHole.name) }), true);
  return true;
}

function routeArrival(star, bodyId = null, forwardHint = null) {
  const systemSpec = applySystemBodyTuning(
    generateSystemSpec(SEED, star),
    (targetBodyId) => universe.bodyTuning?.(star.id, targetBodyId) || null,
  );
  const systemBodies = [...systemSpec.bodies, ...(systemSpec.compactObjects || [])];
  const bodies = new Map(systemBodies.map((body) => [body.bodyId, body]));
  const body = selectRouteBody(systemSpec, bodyId);
  const center = star.pos.clone();
  if (body) {
    const resolvePosition = (spec, out = new THREE.Vector3()) => {
      orbitalPosition(spec.orbit, celestialClock.hours, out);
      if (spec.parentId) out.add(resolvePosition(bodies.get(spec.parentId)));
      else out.add(star.pos);
      return out;
    };
    resolvePosition(body, center);
  }
  let approach;
  if (body) {
    // Enter from the star-facing hemisphere. A technically correct nightside
    // insertion turned the destination into a planet-sized black silhouette,
    // which read as a failed traversal. A small polar bias keeps a readable
    // horizon without sacrificing the physically lit approach.
    approach = star.pos.clone().sub(center);
    if (approach.lengthSq() < 1) {
      approach = forwardHint
        ? forwardHint.clone().normalize().negate()
        : nav.pos.clone().sub(center).normalize();
    }
    approach.normalize();
    const polarBias = new THREE.Vector3(0, 1, 0).projectOnPlane(approach);
    if (polarBias.lengthSq() < 0.01) polarBias.set(1, 0, 0).projectOnPlane(approach);
    approach.addScaledVector(polarBias.normalize(), 0.16).normalize();
    frameGiantArrival(approach, body);
    if (body.type === 'blackHole') {
      approach.copy(shapeBlackHoleApproachDirection(approach, body));
    }
  } else {
    approach = forwardHint
      ? forwardHint.clone().normalize().negate()
      : nav.pos.clone().sub(center).normalize();
  }
  if (approach.lengthSq() < 0.5) approach.set(0, 0, 1);
  const clearance = body ? blackHoleArrivalDistance(body) : Math.max(star.radius * 72, 1.4e9);
  return {
    center,
    entry: center.clone().addScaledVector(approach, clearance),
    bodyId: body?.bodyId || null,
    bodyName: body?.name || null,
    bodyRadius: body?.type === 'blackHole' ? body.accretionRadius : body?.radius || null,
  };
}

function setPendingRoute(star, bodyId = null, destination = null) {
  if (!manualCrossing) return setFarCourse(star, bodyId, destination);
  clearPendingRoute(false);
  voyageNav.clear();
  const target = routeArrival(star, bodyId);
  if (destination) target.destination = destination;
  pendingRoute = { star, bodyId: target.bodyId };
  pendingRoute.target = target;
  const label = target.bodyName ? `${target.bodyName} · ${generateSystemSpec(SEED, star).name}`
    : generateSystemSpec(SEED, star).name;
  pendingRoute.label = label;
  spaceCtl.enabled = false;
  ui.setCrosshair(false);
  prepareWarpDestination(pendingRoute);
  ui.showRouteChoice(true, label);
  ui.setHint(() => t('route.chooseHint'), true);
}

function clearPreparedWaterWarmMesh() {
  if (warpPreparedWaterWarmMesh) scene.remove(warpPreparedWaterWarmMesh);
  warpPreparedWaterWarmMesh = null;
  warpPreparedWaterWarmPlanet = null;
}

function resetPreparedDestinationWarmState() {
  clearPreparedWaterWarmMesh();
  warpPreparedWaterWarmState = 'idle';
  warpPreparedWaterWarmError = null;
  warpPreparedLodWarmState = 'idle';
  warpPreparedLodWarmPlanet = null;
  warpPreparedLodWarmError = null;
  warpPreparedRiftStructureState = 'idle';
  warpPreparedRiftStructurePromise = null;
  warpPreparedRiftWarmState = 'idle';
  warpPreparedRiftWarmError = null;
}

function disposePreparedWarpSystem() {
  warpPreparationToken++;
  warpCompile.abort();warpCompile = new AbortController();
  transferredPreparedDestination = null;
  resetPreparedDestinationWarmState();
  if (!warpPreparedSystem) return;
  warpPreparedSystem.dispose();
  warpPreparedSystem = null;
}

function preparedDestinationIsActive(token, route, prepared) {
  if (token !== warpPreparationToken) return false;
  if ((pendingRoute === route || voyageNav.goal?.route === route) && warpPreparedSystem === prepared) return true;
  return transferredPreparedDestination?.token === token
    && transferredPreparedDestination.route === route
    && transferredPreparedDestination.system === prepared;
}

function takePreparedDestination(route, owner) {
  if (!route || warpPreparedSystem?.star.id !== route.star.id) return null;
  const prepared = warpPreparedSystem;
  warpPreparedSystem = null;
  // Transfer both the scene graph and its in-flight GPU preparation. Cancelling
  // the token here used to stop terrain/water compilation exactly when the rift
  // button was clicked, moving all cold production work to the crossing frame.
  transferredPreparedDestination = {
    token: warpPreparationToken,
    route,
    system: prepared,
    owner,
  };
  return prepared;
}

function primePreparedBodyTextures(body, system) {
  // Read the live texture references only after admission: weather replacement
  // can dispose an atlas while this upload waits behind the preceding frame.
  void nodePipeline.prepare(() => {
    for (const texture of [body?.cloudShadowTex, body?.cloudWeatherHiTex, body?.ringMesh?.material?.map]) {
      if (texture) renderer.initTexture(texture);
    }
  }, { label: 'destination-textures', isCurrent: () => !!system && (
    universe.system === system || warpPreparedSystem === system || riftPreviewSystem === system
    || transferredPreparedDestination?.system === system
  ) }).catch(error => {
    if (!['obsolete', 'aborted', 'context-lost', 'disposed'].includes(error?.code)) console.warn('Destination texture preparation failed:', error);
  });
}

// The air of a world flown past takes 50 ms to work out. Until it is, the shell
// that stands for it from afar stays.
const airTables = new WeakMap();
function airReady(body) {
  if (!body?.atmoMesh || body === atmospherePass.activePlanet || airTables.get(body)) return true;
  if (!airTables.has(body)) {
    airTables.set(body, false);
    void atmospherePass.prewarmPlanetProfileAsync(body, { sliceRows: 4 }).then(() => airTables.set(body, true));
  }
  return false;
}

function nearestPublishedBody(bodies, position) {
  let nearestBody = null, distance = Infinity;
  for (const body of bodies) {
    if (body.group?.visible === false) continue;
    const candidate = position.distanceTo(body.posUniv) - body.R;
    if (candidate < distance) { distance = candidate;nearestBody = body; }
  }
  return nearestBody;
}

function worldPublicationConfig(publication) {
  return { scene, camera, universeRoot: universe.group, ship,
    target: nodePipeline.composer.readBuffer, shadowLight: sunShadow, publication };
}

async function prepareWorldPublication(publication, system) {
  let revision = null;
  const signal = nodePipeline.programPreparation.signal;
  // A world that has not been drawn yet does not know how far off it is. Taken to be at hand
  // it wants the whole program of its ground, and in a new system all the others wait for that.
  for (const world of system.planets) if (world.group?.visible === false) {
    world.terrainMaterial?.userData.wgslWorld?.seenFrom?.(nav.pos.distanceTo(world.posUniv));
  }
  for (const shadows of [false, true]) {
    const observed = await nodePipeline.prepare(() => compileWorldPublicationVariant(renderer,
      { ...worldPublicationConfig(publication), shadows }, { signal }),
    { signal, label: 'world-publication', isCurrent: () => universe.system === system && state !== 'warp' && !contextLost });
    if (revision !== null && observed !== revision) {
      throw Object.assign(new Error('WORLD dependencies changed between preparation families'), { code: 'publication-stale' });
    }
    revision = observed;
  }
  return revision;
}

function finishDeferredSystemMaterialPreparation(publication, system) {
  deferredSystemBuildActive = false;
  if (universe.system !== system) return;
  const delay = publication?.state === 'pending' ? Math.min(2000, 120 * 2 ** Math.min(publication.attempts, 4)) : 120;
  systemBuildResumeAt = Math.max(systemBuildResumeAt, performance.now() + delay);
}

async function runDeferredSystemPublication(system, body = null) {
  if (deferredSystemBuildActive) return false;
  if (!body && !deferredWorldPublication && system.stageNextWeather?.() === false) return false;
  deferredSystemBuildActive = true;
  let publication;
  try {
    if (deferredWorldPublication && deferredWorldPublication.system !== system) {
      deferredWorldPublication.abandon();deferredWorldPublication = null;
    }
    publication = deferredWorldPublication || captureWorldPublication(system,
      { body, build: body ? null : () => system.buildNext({ deferRoots: true }) });
    deferredWorldPublication = publication;
    if (publication.waitingForSurface) return false;
    const committed = await publication.publish(() => prepareWorldPublication(publication, system), {
      isCurrent: () => universe.system === system,
      canPublish: () => state !== 'warp' && !contextLost,
      getRevision: () => worldPublicationRevision(renderer, worldPublicationConfig(publication)),
    });
    if ((committed || publication.state === 'obsolete') && deferredWorldPublication === publication) deferredWorldPublication = null;
    if (publication.state === 'build-failed' && universe.system === system) {
      console.error('Deferred WORLD construction failed:', publication.lastError);
    }
    return committed;
  } catch (error) {
    if (universe.system === system && !['obsolete', 'aborted', 'context-lost', 'publication-stale'].includes(error?.code)) {
      const message = `${error?.code || ''}:${String(error?.message || error)}`;
      if (!publication || publication.reportedError !== message) {
        if (publication) publication.reportedError = message;
        console.error('Deferred WORLD publication failed:', error);
      }
    }
    return false;
  } finally {
    if (universe.system === system && publication) lastWorldPublicationSnapshot = publication.snapshot();
    finishDeferredSystemMaterialPreparation(publication, system);
  }
}

// Unparented stations share Universe.group with every live/prepared system;
// their owning system must explicitly carry them across visibility boundaries.
function standaloneSiteGroups(system) {
  return (system?.artificialSites || []).filter(site => !site.parentBody && site.group).map(site => site.group);
}

// Terrain readiness and the destination warm frame both ask for the LOD
// upload; within one route preparation the two production families are
// compiled once. A new route (token) always starts its own upload.
const preparedLodUploads = new WeakMap();
function uploadPreparedLodMeshesOnce(targetBody, prepared, token, route) {
  const key = prepared || targetBody;
  if (!key) return uploadPreparedLodMeshes(targetBody, prepared, token, route);
  const cached = preparedLodUploads.get(key);
  if (cached && cached.token === token && cached.body === targetBody) return cached.job;
  const job = uploadPreparedLodMeshes(targetBody, prepared, token, route);
  const entry = { token, body: targetBody, job };
  preparedLodUploads.set(key, entry);
  job.catch(() => { if (preparedLodUploads.get(key) === entry) preparedLodUploads.delete(key); });
  return job;
}

async function uploadPreparedLodMeshes(targetBody, prepared, token, route) {
  if (!targetBody?.group) return;
  const signal = warpCompile.signal;
  // WORLD arrival and near-surface shadow lighting have different program keys.
  // Each family gets its own shared preparation slot and current HDR target.
  for (const shadows of [false, true]) await nodePipeline.prepare(() => {
    const { world } = nodePipeline;
    if (world) world.unhurried = true;
    try {
      return compileDestinationVariant(renderer, {
        scene, camera, universeRoot: universe.group, body: targetBody,
        destination: prepared, ship, shadowLight: sunShadow,
        target: nodePipeline.composer.readBuffer, shadows,
        exclude: [surfaceBootstrapGroup],
      }, { signal });
    } finally {
      if (world) world.unhurried = false;
    }
  }, { signal, label: 'destination-lod', isCurrent: () => preparedDestinationIsActive(token, route, prepared) });
}

async function prewarmPreparedRiftStructure(token, route, prepared) {
  // The fold has no mesh or private shader family any more: its composite is
  // compiled with the startup post passes and its far side reuses the
  // production programs the destination warm frame already linked.
  if (preparedDestinationIsActive(token, route, prepared)) warpPreparedRiftStructureState = 'complete';
}


async function renderPreparedDestinationWarmFrame(targetBody, route, prepared, token) {
  if(!preparedDestinationIsActive(token,route,prepared))return false;
  const signal = warpCompile.signal;
  try {
    return await nodePipeline.prepare((draw) => {
      const visibility = [];
      const rememberVisibility = (object, visible) => {
        if (!object || visibility.some((state) => state.object === object)) return;
        visibility.push({ object, visible: object.visible });
        object.visible = visible;
      };
      for (const system of [universe.system, universe.fadingSystem]) {
        if (!system || system === prepared) continue;
        for (const view of system.starViews) {
          rememberVisibility(view.group, false);
          rememberVisibility(view.light, false);
        }
        for (const body of [...system.planets, ...system.compactObjects]) {
          rememberVisibility(body.group, false);
        }
        for (const group of standaloneSiteGroups(system)) rememberVisibility(group, false);
      }
      for (const view of prepared.starViews) {
        rememberVisibility(view.group, true);
        rememberVisibility(view.light, true);
      }
      for (const body of [...prepared.planets, ...prepared.compactObjects]) {
        rememberVisibility(body.group, body === targetBody);
      }
      for (const group of standaloneSiteGroups(prepared)) rememberVisibility(group, true);

      const cameraState = {
        position: camera.position.clone(),
        quaternion: camera.quaternion.clone(),
        fov: camera.fov,
      };
      const shadowState = {
        visible: sunShadow.visible,
        intensity: sunShadow.intensity,
        autoUpdate: sunShadow.shadow?.autoUpdate,
      };
      const previousAtmospherePlanet = atmospherePass.activePlanet || null;
      const oldTarget = renderer.getRenderTarget();
      const oldFace = renderer.getActiveCubeFace(), oldMip = renderer.getActiveMipmapLevel();
      const oldMrt = renderer.getMRT?.();
      const presentationPasses = [nodePipeline.foregroundPass, nodePipeline.parkedInteriorPass,
        nodePipeline.gtaoPass, nodePipeline.warp, nodePipeline.bloom, nodePipeline.grade,
        nodePipeline.smaa].filter(pass => pass?.enabled);
      const targetQuat = lookQuatAt(route.target.entry, route.target.center, new THREE.Quaternion());

      try {
        // This private frame only prepares the destination world. Running
        // display AA here links a different final-pass program for the HDR
        // buffer. The player only ever sees that pass on the display target.
        for (const pass of presentationPasses) pass.enabled = false;
        prepared.updateCelestial?.(celestialClock.hours);
        universe.relativizeSystem?.(prepared, route.target.entry);
        camera.quaternion.copy(targetQuat);
        camera.updateMatrixWorld(true);
        sunShadow.visible = true;
        sunShadow.intensity = 0;
        if (sunShadow.shadow) sunShadow.shadow.autoUpdate = false;
        nodePipeline.setActiveAtmosphere(targetBody, route.target.entry);
        renderer.setRenderTarget(surfaceBootstrapTarget);
        renderer.setMRT?.(null);
        // Program linking does not allocate the complete production attachments
        // or upload every binding. Exercise a real offscreen frame before entry.
        if(draw()===false)throw Error('Destination warm frame was not submitted');
      } finally {
        for (const pass of presentationPasses) pass.enabled = true;
        // That draw ran the production graph from the destination's arrival pose
        // into a private target with most of the scene masked out. Its pixels are a
        // valid warm-up for the GPU pipeline and complete nonsense as temporal
        // history for the frame the player actually sees next.
        try {
          renderer.setRenderTarget(oldTarget, oldFace, oldMip);
          renderer.setMRT?.(oldMrt);
          nodePipeline.setActiveAtmosphere(previousAtmospherePlanet, nav.pos);
        } finally {
          camera.position.copy(cameraState.position);
          camera.quaternion.copy(cameraState.quaternion);
          camera.fov = cameraState.fov;
          camera.updateProjectionMatrix();
          camera.updateMatrixWorld(true);
          sunShadow.visible = shadowState.visible;
          sunShadow.intensity = shadowState.intensity;
          if (sunShadow.shadow) sunShadow.shadow.autoUpdate = shadowState.autoUpdate;
          if (universe.system) universe.relativizeSystem?.(universe.system, nav.pos);
          for (const state of visibility) state.object.visible = state.visible;
        }
      }
      return true;
    }, { signal, label: 'destination-private-frame',
      isCurrent: () => preparedDestinationIsActive(token, route, prepared) });
  } catch (error) {
    if (!preparedDestinationIsActive(token, route, prepared)) return false;
    throw error;
  }
}

async function prewarmPreparedRiftPortal(targetBody, token, route, prepared) {
  if (!preparedDestinationIsActive(token, route, prepared)) return;
  if (warpPreparedRiftWarmState === 'compiling'
      || warpPreparedRiftWarmState === 'complete') return;
  if (!targetBody?.group || !route?.target?.entry) {
    if (preparedDestinationIsActive(token, route, prepared)) warpPreparedRiftWarmState = 'complete';
    return;
  }
  warpPreparedRiftWarmState = 'compiling';
  try {
    await uploadPreparedLodMeshesOnce(targetBody, prepared, token, route);
    if (!preparedDestinationIsActive(token, route, prepared)) return;
    // WebGPU already compiled the live temporal variants above. A private
    // colour-only draw would synchronously compile a second set of terrain
    // and water pipelines that stellar flight never presents.
    if (manualCrossing) {
      await renderPreparedDestinationWarmFrame(targetBody, route, prepared, token);
    }
    if (!preparedDestinationIsActive(token, route, prepared)) return;
    warpPreparedRiftWarmState = 'complete';
    warpPreparedRiftWarmError = null;
  } catch (error) {
    if (!preparedDestinationIsActive(token, route, prepared)) return;
    warpPreparedRiftWarmState = 'failed';
    warpPreparedRiftWarmError = String(error?.message || error);
    console.error('Destination portal pipeline prewarm failed:', error);
  }
}


function prewarmPreparedLod(targetBody, token, route, prepared) {
  if (!preparedDestinationIsActive(token, route, prepared)) return;
  // Gas/ice giants expose a countChunks-only LOD facade for diagnostics, not
  // a terrain quadtree. They still need their destination portal prewarmed.
  if (typeof targetBody?.lod?.update !== 'function' || !route?.target?.entry) {
    warpPreparedLodWarmState = 'complete';
    void prewarmPreparedRiftPortal(targetBody, token, route, prepared);
    return;
  }

  const worldOffset = route.target.entry.clone().sub(targetBody.posUniv);
  const camLocal = targetBody.worldOffsetToLocal(worldOffset, new THREE.Vector3());
  const terrain = targetBody.lod;
  const water = targetBody.waterLod || null;
  const originalTerrainPriority = terrain.startupPriority;
  const originalWaterPriority = water?.startupPriority;
  const originalTerrainBuildPriority = terrain.buildPriority;
  const originalWaterBuildPriority = water?.buildPriority;
  let stablePasses = 0;
  let previousSignature = '';
  warpPreparedLodWarmPlanet = targetBody;
  warpPreparedLodWarmState = 'warming';
  warpPreparedLodWarmError = null;
  terrain.startupPriority = true;
  terrain.buildPriority = -1e6;
  if (water) {
    water.startupPriority = true;
    water.buildPriority = -1e6;
  }

  const restorePriority = () => {
    terrain.startupPriority = originalTerrainPriority;
    terrain.buildPriority = originalTerrainBuildPriority;
    if (water) {
      water.startupPriority = originalWaterPriority;
      water.buildPriority = originalWaterBuildPriority;
    }
  };
  const finish = (state, error = null) => {
    restorePriority();
    if (!preparedDestinationIsActive(token, route, prepared)) return;
    warpPreparedLodWarmState = state;
    warpPreparedLodWarmError = error;
  };

  const step = () => {
    if (!preparedDestinationIsActive(token, route, prepared)) {
      restorePriority();
      return;
    }
    const inTransit = transferredPreparedDestination?.system === prepared;
    if (inTransit && transferredPreparedDestination.owner !== 'warp'
        && warpPreparedRiftWarmState === 'complete') {
      // Once the crossing-critical root set and exact production pipelines are
      // warm, return the remaining LOD work to the ordinary 1.6 ms frame
      // scheduler. Continuing 12–14 ms route slices made the visible opening
      // judder even though it no longer helped the hand-off.
      restorePriority();
      warpPreparedLodWarmState = 'deferred';
      return;
    }
    try {
      const sliceStartedAt = performance.now();
      do {
        // Drive the hidden destination from the exact arrival camera. Each
        // update exposes the next quadtree frontier; the bounded scheduler
        // slice refines it while still hidden behind the departure sky.
        terrain.focused = true;
        terrain.update(camLocal, 1);
        if (water) {
          water.focused = true;
          water.update(camLocal, 1);
        }
        flushChunkQueue(inTransit ? 1.2 : QUALITY_LOW ? 2.5 : 4);
        terrain.update(camLocal, 1);
        water?.update(camLocal, 1);

        const terrainRootsReady = terrain.roots.every((root) => !!root.mesh);
        const waterRootsReady = !water || water.roots.every((root) => !!root.mesh);
        if (warpPreparedRiftWarmState === 'waiting'
            && terrainRootsReady && waterRootsReady) {
          // Root geometry is sufficient to establish every production shader
          // and render context. Continue refining deeper LODs in parallel while
          // the already-warm passage opens, instead of withholding control for
          // hundreds of high-orbit chunks.
          void prewarmPreparedRiftPortal(targetBody, token, route, prepared);
        }

        const terrainStats = terrain.debugStats();
        const waterStats = water?.debugStats() || null;
        const signature = JSON.stringify([
          terrainStats.visibleLevels,
          waterStats?.visibleLevels || null,
          terrainStats.pending,
          waterStats?.pending || 0,
        ]);
        const ready = terrainStats.pending === 0
          && terrainStats.activeMorphs === 0
          && (!waterStats || (waterStats.pending === 0 && waterStats.activeMorphs === 0));
        stablePasses = ready && signature === previousSignature ? stablePasses + 1 : 0;
        previousSignature = signature;
        if (stablePasses >= 2) {
          warpPreparedLodWarmState = 'uploading';
          uploadPreparedLodMeshesOnce(targetBody, prepared, token, route)
            .then(() => {
              finish('complete');
              if (preparedDestinationIsActive(token, route, prepared)
                  && warpPreparedRiftWarmState === 'waiting') {
                return prewarmPreparedRiftPortal(targetBody, token, route, prepared);
              }
              return null;
            })
            .catch((error) => {
              restorePriority();
              if (!preparedDestinationIsActive(token, route, prepared)) return;
              const message = String(error?.message || error);
              console.error('Destination terrain GPU upload failed:', error);
              finish('failed', message);
              if (preparedDestinationIsActive(token, route, prepared)) {
                warpPreparedRiftWarmState = 'failed';
                warpPreparedRiftWarmError = message;
              }
            });
          return;
        }
      } while (!inTransit && performance.now() - sliceStartedAt < (QUALITY_LOW ? 3 : 4.5));
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(step);
      else setTimeout(step, 0);
    } catch (error) {
      const message = String(error?.message || error);
      console.error('Destination terrain LOD prewarm failed:', error);
      finish('failed', message);
      if (preparedDestinationIsActive(token, route, prepared)
          && warpPreparedRiftWarmState === 'waiting') {
        void prewarmPreparedRiftPortal(targetBody, token, route, prepared);
      }
    }
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(step);
  else setTimeout(step, 0);
}

async function prewarmPreparedWater(targetBody, token, route, prepared) {
  if (!preparedDestinationIsActive(token, route, prepared)) return;
  if (!targetBody?.waterLod) {
    warpPreparedWaterWarmState = 'complete';
    warpPreparedWaterWarmError = null;
    return;
  }
  if (!targetBody.waterLod.roots?.some((root) => root.mesh)) {
    // Never mark water preparation complete before a water root mesh exists:
    // otherwise the portal opens showing bare seabed and triggers a cold water
    // shader compile stall right on arrival.
    const worldOffset = route?.target?.entry
      ? route.target.entry.clone().sub(targetBody.posUniv)
      : new THREE.Vector3(0, targetBody.R * 3, 0);
    const camLocal = targetBody.worldOffsetToLocal?.(worldOffset, new THREE.Vector3()) || worldOffset;
    targetBody.waterLod.focused = true;
    targetBody.waterLod.update(camLocal, 1);
    if (typeof flushChunkQueue === 'function') flushChunkQueue(10);
    if (!targetBody.waterLod.roots?.some((root) => root.mesh)) {
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => void prewarmPreparedWater(targetBody, token, route, prepared));
      } else {
        setTimeout(() => void prewarmPreparedWater(targetBody, token, route, prepared), 16);
      }
      return;
    }
  }
  const signal = warpCompile.signal;
  warpPreparedWaterWarmState = 'compiling';
  try {
    // Compile both the live scene fog/shadow/hemi variant AND the portal far-view
    // variant so crossing never stalls on a cold water shader link.
    await nodePipeline.prepare(() => {
      const source = targetBody?.waterLod?.roots?.find((root) => root.mesh)?.mesh || null;
      if (!source?.material) return;

      const mesh = new THREE.Mesh(source.geometry, source.material);
      mesh.name = 'Prepared destination water pipeline warmer';
      mesh.userData.lodMorph = source.userData.lodMorph ?? 0;
      mesh.layers.mask = source.layers.mask;
      mesh.frustumCulled = false;
      mesh.castShadow = source.castShadow;
      mesh.receiveShadow = source.receiveShadow;
      mesh.visible = true;
      // A later masked production frame executes real physical-water fragments.
      // Keep coverage tiny so the calibration draw cannot visibly alter the route
      // scene or monopolize fill rate after asynchronous pipeline compilation.
      mesh.position.set(0, 0, -8);
      mesh.scale.setScalar(2e-7);
      scene.add(mesh);
      warpPreparedWaterWarmMesh = mesh;
      warpPreparedWaterWarmPlanet = targetBody;
      warpPreparedWaterWarmState = 'compiling';

      const lightVisibility = new Map([...(universe.system?.starViews || []), ...prepared.starViews]
        .map(view => [view.light, view.light.visible]));
      const shadowWasVisible = sunShadow.visible;
      const savedTarget = renderer.getRenderTarget?.();
      const savedFace = renderer.getActiveCubeFace?.() ?? 0;
      const savedMip = renderer.getActiveMipmapLevel?.() ?? 0;
      let compilation;
      try {
        for (const view of universe.system?.starViews || []) view.light.visible = false;
        for (const view of prepared.starViews) view.light.visible = true;
        sunShadow.visible = true;
        if (renderer.setRenderTarget && nodePipeline.composer?.readBuffer) {
          renderer.setRenderTarget(nodePipeline.composer.readBuffer);
        }
        compilation = compilePrograms(renderer, mesh, camera, scene, {signal});
      } finally {
        if (renderer.setRenderTarget && nodePipeline.composer?.readBuffer) {
          renderer.setRenderTarget(savedTarget, savedFace, savedMip);
        }
        sunShadow.visible = shadowWasVisible;
        for (const [light, visible] of lightVisibility) light.visible = visible;
        mesh.removeFromParent();
      }
      return compilation;
    }, { signal, label: 'destination-water', isCurrent: () => preparedDestinationIsActive(token, route, prepared) });
    if (!preparedDestinationIsActive(token, route, prepared)) return;
    clearPreparedWaterWarmMesh();
    warpPreparedWaterWarmState = 'complete';
    warpPreparedWaterWarmError = null;
  } catch (error) {
    if (!preparedDestinationIsActive(token, route, prepared)) return;
    clearPreparedWaterWarmMesh();
    warpPreparedWaterWarmError = String(error?.message || error);
    warpPreparedWaterWarmState = 'failed';
    console.error('Destination water pipeline prewarm failed:', error);
  }
}

function prepareWarpDestination(route) {
  // Retire the previous rift source while the route protocol owns the screen,
  // never on a live flight or threshold frame.
  disposeRetiredRiftSystem();
  disposePreparedWarpSystem();
  if (!route?.star || route.star.id === universe.system?.star?.id) return;
  const token = warpPreparationToken;
  if (universe.galacticSky) universe.galacticSky.upload = map => nodePipeline.prepare(() => renderer.initTexture(map),
    { label: 'sky-plate', isCurrent: () => !contextLost }).catch(() => {});
  universe.galacticSky?.prepare(route.star);
  const prepared = new StarSystem(universe, route.star, {
    deferred: true,
    fadeInPlanets: false,
    deferRoots: true,
    timeHours: celestialClock.hours,
  });
  warpPreparedSystem = prepared;
  warpPreparedRiftWarmState = 'waiting';
  warpPreparedRiftWarmError = null;
  warpPreparedRiftStructurePromise = prewarmPreparedRiftStructure(
    token,
    route,
    prepared,
  );
  for (const view of prepared.starViews) {
    view.group.visible = false;
    view.light.visible = false;
  }
  const hideBuiltBodies = () => {
    for (const body of [...prepared.planets, ...prepared.compactObjects]) {
      body.group.visible = false;
    }
    for (const group of standaloneSiteGroups(prepared)) group.visible = false;
  };
  const step = () => {
    if (!preparedDestinationIsActive(token, route, prepared)) return;
    if (!prepared.landReady(route.bodyId)) { setTimeout(step, 40); return; }
    if (route.bodyId && typeof prepared.buildBody === 'function') {
      const next = prepared.nextToward(route.bodyId);
      // A course waits for the clouds a worker makes, a jump wants them at once.
      const course = voyageNav.goal?.route === route;
      if (!prepared.landReady(next) || prepared.stageNextWeather(next, course) === false) { setTimeout(step, 4); return; }
      const beforeIds = new Set(prepared.bodyById.keys());
      prepared.buildBody(next, { deferRoots: true });
      for (const body of [...prepared.planets, ...prepared.compactObjects]) {
        if (!beforeIds.has(body.bodyId)) {
          body.deferWeatherStream = !course;
          primePreparedBodyTextures(body, prepared);
        }
      }
      hideBuiltBodies();
    } else {
      const startedAt = performance.now();
      do {
        const previousBodyCount = prepared.planets.length + prepared.compactObjects.length;
        prepared.buildNext();
        const bodies = [...prepared.planets, ...prepared.compactObjects];
        if (bodies.length > previousBodyCount) {
          const newest = bodies.at(-1);
          if (newest) newest.deferWeatherStream = true;
          primePreparedBodyTextures(newest, prepared);
        }
        hideBuiltBodies();
        if (route.bodyId && prepared.bodyById.has(route.bodyId)) break;
        if (!route.bodyId) break;
      } while (!prepared.built && performance.now() - startedAt < 3.5);
    }
    if (!route.bodyId || prepared.bodyById.has(route.bodyId) || prepared.built) {
      const targetBody = route.bodyId ? prepared.bodyById.get(route.bodyId) : (prepared.planets[0] || null);
      if (targetBody?.isGasGiant && nodePipeline.world) prepareExterior(targetBody.mesh);
      // Pre-bind destination stellar occluders BEFORE shader prewarm so arrival
      // never flips STELLAR_UNION_OCCLUSION and forces a synchronous recompile.
      if (targetBody?.setStellarOccluders) {
        const blockers = prepared.planets.filter((body) => body !== targetBody);
        targetBody.setStellarOccluders(selectStellarOccluders(targetBody, blockers, prepared.starViews || []));
      }
      if (targetBody && !targetBody.isGasGiant && targetBody.type !== 'artificialHabitat'
          && typeof atmospherePass !== 'undefined' && typeof warpCompile !== 'undefined') {
        void atmospherePass?.prewarmPlanetProfileAsync?.(targetBody, { signal: warpCompile.signal, sliceRows: 4 });
      }
      warpPreparedWaterWarmPlanet = targetBody;
      warpPreparedWaterWarmState = 'waiting';
      warpPreparedLodWarmPlanet = targetBody;
      warpPreparedLodWarmState = 'waiting';
      prewarmPreparedLod(targetBody, token, route, prepared);
      // Wait until water roots are built before capturing the water program,
      // reusing the warm HDR variant once ready.
      const scheduleWaterWarm = () => {
        if (!preparedDestinationIsActive(token, route, prepared)) return;
        const rootsPending = targetBody?.waterLod?.roots?.some((root) => !root.mesh);
        if (rootsPending && typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(scheduleWaterWarm);
          return;
        }
        void prewarmPreparedWater(targetBody, token, route, prepared);
      };
      setTimeout(scheduleWaterWarm, 0);
      // Keep synchronous construction out of the stellar flight sequence.
      if (route.warpRequested) scheduleQueuedWarpLaunch(route, token, prepared);
      return;
    }
    setTimeout(step, 0);
  };
  setTimeout(step, 0);
}

function warpLaunchReady() {
  const settled = (state) => state === 'complete' || state === 'failed';
  return settled(warpPreparedRiftWarmState) && settled(warpPreparedWaterWarmState);
}

function scheduleQueuedWarpLaunch(route, token, prepared) {
  if (route.warpLaunchScheduled) return;
  route.warpLaunchScheduled = true;
  const check = () => {
    if (!preparedDestinationIsActive(token, route, prepared)
        || pendingRoute !== route || !route.warpRequested || state !== 'space') return;
    if (route.bodyId && !prepared.built && !prepared.bodyById.has(route.bodyId)) {
      setTimeout(check, 16);
      return;
    }
    // Present one fully live route frame after the last preparation slice.
    // Starting warp in the same callback would attribute that completed work
    // to the first cinematic RAF interval even though starflow had not begun.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (pendingRoute === route && route.warpRequested && state === 'space') {
        beginSelectedWarp();
      }
    }));
  };
  setTimeout(check, 0);
}

function disposeRiftPreview() {
  if (!riftPreviewSystem) return;
  if (transferredPreparedDestination?.system === riftPreviewSystem) {
    warpPreparationToken++;
    warpCompile.abort();warpCompile = new AbortController();
    transferredPreparedDestination = null;
    resetPreparedDestinationWarmState();
  }
  riftPreviewSystem.dispose();
  riftPreviewSystem = null;
  riftPreviewReady = false;
}

function disposeRetiredRiftSystem() {
  if (!retiredRiftSystem) return;
  retiredRiftSystem.dispose();
  retiredRiftSystem = null;
}

function setRiftPreviewVisible(
  visible,
  previewSystem = riftPreviewSystem,
  targetBodyId = riftRoute?.arrival?.bodyId || null,
) {
  if (!previewSystem) return;
  for (const view of previewSystem.starViews) {
    view.group.visible = visible;
    view.light.visible = visible;
  }
  for (const body of [...previewSystem.planets, ...previewSystem.compactObjects]) {
    body.group.visible = visible && (!targetBodyId || body.bodyId === targetBodyId);
  }
  for (const group of standaloneSiteGroups(previewSystem)) group.visible = visible;
}

// ---- 弦界航道: a fold between two places ------------------------------------
// The far side is drawn by a second production pipeline (PortalView) from the
// camera mapped through the opening and composited per pixel into the main
// view (PortalCompositePass). Before the crossing the far side is the
// destination; after it, the departure system seen through the closing fold.
const riftCameraUniv = new THREE.Vector3();
const riftFarCameraUniv = new THREE.Vector3();
const riftFarQuat = new THREE.Quaternion();
const riftPrevCameraUniv = new THREE.Vector3();
const riftSpill = new THREE.Color();
let riftBackSystem = null;
let riftFarBodyId = null;

function riftFarSystem() {
  return riftRoute?.arrived ? riftBackSystem : riftPreviewSystem;
}

function nearestBodyOf(system, position, includeHidden = false) {
  let best = null, bestDistance = Infinity;
  for (const body of system?.planets || []) {
    if (!includeHidden && !body.group.visible) continue;
    const d = position.distanceTo(body.posUniv) - (body.R || 0);
    if (d < bestDistance) { bestDistance = d; best = body; }
  }
  return best;
}

// Hide the near world, reveal the far one, and place the shared sky and
// lights for the far camera. Returns the matching restore.
function setupRiftFarScene(pipeline, far, farCamera, focusBody) {
  const visibility = [];
  const starPositions = [];
  let restoreSky;
  let fog = scene.fog;
  let fogTaken = false;
  const hide = (object, visible = false) => {
    if (!object) return;
    visibility.push(object, object.visible);
    object.visible = visible;
  };
  const restore = () => {
    restoreSky?.();
    for (let i = visibility.length - 2; i >= 0; i -= 2) visibility[i].visible = visibility[i + 1];
    visibility.length = 0;
    if (fogTaken) scene.fog = fog;
    for (const [mesh, position] of starPositions) mesh.position.copy(position);
    starPositions.length = 0;
    // The far view borrowed medium bindings; hand the near planet's back
    // before the main view consumes them.
    const live = atmospherePass?.activePlanet;
  };
  try {
    for (const system of [universe.system, universe.fadingSystem]) {
      if (!system || system === far) continue;
      for (const view of system.starViews) { hide(view.group); hide(view.light); }
      for (const body of [...system.planets, ...system.compactObjects]) hide(body.group);
      for (const group of standaloneSiteGroups(system)) hide(group);
    }
    for (const view of far.starViews) { hide(view.group, true); hide(view.light, true); }
    for (const body of [...far.planets, ...far.compactObjects]) {
      hide(body.group, riftRoute?.arrived || body === focusBody);
    }
    for (const group of standaloneSiteGroups(far)) hide(group, true);
    for (const object of [ship.group, cannon.fx.mesh, sunShadow, headlamp, headbeam,
      skyDome.mesh, hemi, ambient]) hide(object);
    for (const mesh of Object.values(scatter?.meshes || {})) hide(mesh);
    hide(riftPortalAmbient, true);
    fog = scene.fog;
    fogTaken = true;
    scene.fog = null;
    for (const mesh of [universe.nearStarsMesh, universe.backdropMesh]) {
      if (!mesh) continue;
      starPositions.push([mesh, mesh.position.clone()]);
      mesh.position.copy(farCamera).negate();
    }
    restoreSky = universe.borrowArrivalSky(portalView.camera, farCamera, far);
    pipeline.setActiveAtmosphere(focusBody?.isGasGiant || focusBody?.type === 'artificialHabitat'
      ? null : focusBody, farCamera);
  } catch (error) {
    restore();
    throw error;
  }
  return restore;
}

// Draw the far side from `farCamera` (universe position) and `farQuat`.
function renderRiftFarView(far, farCamera, farQuat, dt = 1 / 60) {
  portalView.syncCamera(farQuat);
  far.updateCelestial(celestialClock.hours);
  const focusBody = riftRoute?.arrived
    ? nearestBodyOf(far, farCamera, true)
    : far.bodyById.get(riftFarBodyId) || null;
  for (const planet of far.planets) {
    if (!planet.group.visible && planet !== focusBody && !riftRoute?.arrived) continue;
    _v.copy(farCamera).sub(planet.posUniv);
    planet.update(_v, dt, planet === focusBody, 0);
  }
  if (focusBody?.setWaterEnvironment && focusBody.skyColor) {
    if (!focusBody.skyColorLin) focusBody.skyColorLin = focusBody.skyColor.clone();
    _v.copy(farCamera).sub(focusBody.posUniv);
    const farUp = _v.lengthSq() > 1e-6 ? _v.normalize() : _v.set(0, 1, 0);
    const sunDirFar = focusBody.sunDirWorld || _v2.set(0, 1, 0);
    const sunElevFar = farUp.dot(sunDirFar);
    const farDay = smoothstep(-0.18, 0.24, sunElevFar);
    const farSunset = clamp(1 - Math.abs(sunElevFar) / 0.26, 0, 1);
    _horC.copy(focusBody.skyColorLin).lerp(_warmB.setRGB(1.08, 0.105, 0.018), clamp(farSunset * 0.82, 0, 1));
    _c2.copy(focusBody.skyColorLin).multiply(_zenithMul).lerp(_warmA.setRGB(0.12, 0.018, 0.07), farSunset * 0.5);
    focusBody.setWaterEnvironment(_c2, _horC, farDay, farSunset);
  }
  for (const object of far.compactObjects) object.updateVisual?.(performance.now() * 0.001);
  universe.relativizeSystem(far, farCamera);
  return portalView.render({
    origin: farCamera,
    context: far,
    timeEpoch: celestialClock.epoch,
    setup: (pipeline) => setupRiftFarScene(pipeline, far, farCamera, focusBody),
  });
}

function renderRiftPortal() {
  const composite = nodePipeline.portalComposite;
  if (!riftRoute && pendingRoute?.target && warpPreparedSystem && !pendingRoute.warpRequested
      && !pendingRoute.farPrograms && warpPreparedRiftWarmState === 'complete') {
    void prewarmRiftFarView(pendingRoute, warpPreparedSystem);
  }
  if (!riftRoute || !riftPortal.isVisible) {
    composite.enabled = false;
    return;
  }
  const far = riftFarSystem();
  if (!far) { composite.enabled = false; return; }
  if (!riftRoute.arrived) syncRiftDestination();
  riftCameraUniv.copy(nav.pos).add(camera.position);
  const eyeAcross = riftPortal.shape === 'plane' && riftPortal.crossing(nav.pos, riftCameraUniv) >= 0;
  if (riftRoute.arrived && !riftPortal.needsBackView(riftCameraUniv, camera, eyeAcross)) {
    composite.enabled = false;
    return;
  }
  riftPortal.mapPosition(riftCameraUniv, riftFarCameraUniv);
  riftPortal.mapQuaternion(camera.quaternion, riftFarQuat);
  let rendered = false;
  // Once the destination itself is warm, link the far view's programs off
  // the frame; the far image fades in when they are ready.
  if (!riftRoute.arrived && riftFarWarmState === 'idle' && riftDestinationPreparationReady()
    && (!riftFarBodyId || far.bodyById.has(riftFarBodyId))) {
    void prewarmRiftFarView(riftRoute, far);
  }
  const farWarm = riftFarWarmState === 'complete' || riftFarWarmState === 'failed';
  if ((riftPortal.open.y > 0.004 || riftPortal.open.x > 0.02)
      && (riftRoute.arrived || (farWarm && riftDestinationPreparationReady()))) {
    try {
      rendered = renderRiftFarView(far, riftFarCameraUniv, riftFarQuat);
      if (rendered) riftRoute.farDrawFailures = 0;
    } catch (error) {
      // A failed far draw must not take the flight loop with it: the lease has
      // already restored the near world, and the opening shows only its light.
      if (!riftRoute.farDrawFailures) console.error('Portal far view failed:', error);
      riftRoute.farDrawFailures = (riftRoute.farDrawFailures || 0) + 1;
    }
  }
  if (!riftRoute.arrived) {
    const target = riftFarBodyId ? far.bodyById.get(riftFarBodyId) : null;
    const targetPresent = !riftFarBodyId || Boolean(target) || Boolean(far.built);
    const terrainRootsReady = !target?.lod?.roots?.length || target.lod.roots.every((root) => !!root.mesh);
    const waterRootsReady = !target?.waterLod?.roots?.length || target.waterLod.roots.every((root) => !!root.mesh);
    const rootsReady = terrainRootsReady && waterRootsReady;
    riftPreviewReady = rendered && targetPresent && rootsReady && riftDestinationPreparationReady();
  }
  riftPortal.writeComposite(composite.uniforms, nav.pos);
  composite.uniforms.tPortal.value = portalView.texture;
  composite.uniforms.uPortalReady.value = rendered ? 1 : 0;
  composite.uniforms.uEyeAcross.value = rendered && eyeAcross ? 1 : 0;
  composite.uniforms.uFarLight.value.copy(riftSpill);
  composite.enabled = true;
}

function clearPendingRoute(restoreInput = true, keepPreparedWarp = false) {
  const hadRoute = !!pendingRoute;
  pendingRoute = null;
  if (!keepPreparedWarp) disposePreparedWarpSystem();
  ui.showRouteChoice(false);
  ui.setDestinationMarker({ show: false });
  if (hadRoute && restoreInput && state === 'space') {
    ui.setHint(spaceControlHint, false);
    spaceCtl.enabled = true;
    ui.setCrosshair(true);
    requestGameplayPointerLock();
  }
}

function beginSelectedWarp() {
  if (!pendingRoute || state !== 'space') return;
  const route = pendingRoute;
  route.warpRequested = true;
  if (warpPreparedSystem?.star.id === route.star.id && route.bodyId
      && !warpPreparedSystem.built && !warpPreparedSystem.bodyById.has(route.bodyId)) {
    if (manualCrossing) ui.setWarpPreparing(true);
    scheduleQueuedWarpLaunch(route, warpPreparationToken, warpPreparedSystem);
    return;
  }
  const prepared = takePreparedDestination(route, 'warp');
  requestGameplayPointerLock();
  emitFoldNav('clear', '');
  ui.beginTravel();
  clearPendingRoute(false, true);
  warpTo(route.star, route.bodyId, prepared, route.target);
}

let foldNavPhase = 'clear';
let foldNavLabel = '';
function emitFoldNav(phase, label = '') {
  const nextLabel = String(label || '');
  if (phase === foldNavPhase && nextLabel === foldNavLabel) return;
  foldNavPhase = phase;
  foldNavLabel = nextLabel;
  if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent('fold-nav', {
      detail: { phase, label: nextLabel },
    }));
  }
}

function cancelRiftRoute(message = () => t('rift.cancelled')) {
  if (!riftRoute || riftRoute.arrived) return false;
  disposeRiftPreview();
  if (riftBackSystem) { riftBackSystem.dispose(); riftBackSystem = null; }
  riftRoute = null;
  riftFarBodyId = null;
  riftPortal.phase = 'closed';
  riftPortal.open = { x: 0, y: 0, tension: 0, flash: 0 };
  nodePipeline.portalComposite.enabled = false;
  nodePipeline.portalComposite.uniforms.tPortal.value = null;
  portalView?.pipeline?.setActiveAtmosphere?.(null, nav.pos);
  portalView?.release?.();
  riftFarWarmToken++;
  riftFarWarmState = 'idle';
  ui.endTravel();
  if (state === 'space' && !paused) {
    spaceCtl.enabled = true;
    ui.setCrosshair(true);
  }
  emitFoldNav('clear', '');
  ui.setHint(message);
  return true;
}

function beginSelectedRift() {
  if (!manualCrossing || !pendingRoute || state !== 'space' || riftRoute) return;
  // The route can be chosen entirely through DOM buttons, without ever
  // touching the flight canvas or keyboard. Unlock inside this trusted click
  // path so both the opening tear and post-crossing seal are always audible.
  unlockAudio();
  const route = pendingRoute;
  const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(nav.quat).normalize();
  const arrival = routeArrival(route.star, route.bodyId, forward);
  arrival.offset = arrival.entry.clone().sub(arrival.center);
  arrival.quat = lookQuatAt(arrival.entry, arrival.center, new THREE.Quaternion());
  const prepared = takePreparedDestination(route, 'rift');
  requestGameplayPointerLock();
  clearPendingRoute(false, true);
  ui.endTravel();
  spaceCtl.enabled = true;
  ui.setCrosshair(true);
  // The lane forms ahead of the ship and scales with the active flight speed
  // scale so its angular size stays balanced from low orbit to deep space.
  const reach = clamp(spaceCtl.speedScale * 1.6, 2200, 80000);
  if (riftPortal.shape === 'sphere') {
    riftPortal.profile.radius = clamp(reach * 0.16, 300, 12000);
  } else {
    Object.assign(riftPortal.profile, lanePortalSize(reach));
  }
  riftRoute = {
    ...route,
    arrival,
    arrived: false,
    anchorLocked: false,
    previewPreloaded: !!prepared,
    previewBuildFrame: -1,
    openStarted: false,
    pendingCrossing: false,
    heldVelocity: null,
    closeAt: 0,
    reach,
  };
  nav.vel.set(0, 0, 0);
  spaceCtl.clearTransientInput();
  spaceCtl.wheelImpulse = 0;
  spaceCtl.firing = false;
  riftFarBodyId = arrival.bodyId;
  riftOrientation.copy(nav.quat);
  riftEntranceUniv.copy(nav.pos).addScaledVector(forward, reach);
  if (riftPortal.shape === 'sphere') {
    const arrivalForward = new THREE.Vector3(0, 0, -1).applyQuaternion(arrival.quat);
    riftTargetUniv.copy(arrival.entry).addScaledVector(arrivalForward, -riftPortal.radius);
  } else {
    riftTargetUniv.copy(arrival.entry);
  }
  riftPreviewOriginUniv.copy(arrival.entry);
  riftPortal.setFrames(riftEntranceUniv, riftOrientation, riftTargetUniv, arrival.quat);
  cancelPulseBurst();
  spaceCtl.boosting = false;
  universe.galacticSky?.prepare(route.star);
  riftPreviewSystem = prepared || new StarSystem(universe, route.star, {
    deferred: true,
    fadeInPlanets: false,
    timeHours: celestialClock.hours,
  });
  for (const body of [...riftPreviewSystem.planets, ...riftPreviewSystem.compactObjects]) {
    if ('appear' in body && body.appear < 1) {
      body.appear = 1;
      body.applyAppear?.();
    }
  }
  riftPreviewReady = false;
  setRiftPreviewVisible(false);
  const farStar = riftPreviewSystem.starViews?.[0]?.light?.color;
  riftSpill.copy(farStar || route.star.color || new THREE.Color(1, 1, 1));
  const programsValid = route.farPrograms
    && route.farPrograms.system === riftPreviewSystem
    && (route.farPrograms.state === 'complete'
      || (route.farPrograms.state === 'compiling' && route.farPrograms.token === riftFarWarmToken));
  if (programsValid) {
    riftFarWarmState = route.farPrograms.state;
  } else {
    riftRoute.farPrograms = null;
    riftFarWarmState = 'idle';
  }
  emitFoldNav('sync', route.label || '');
  startRiftOpening();
  if (riftFarWarmState === 'idle' && riftDestinationPreparationReady()
      && (!riftFarBodyId || riftPreviewSystem.bodyById.has(riftFarBodyId))) {
    void prewarmRiftFarView(riftRoute, riftPreviewSystem);
  }
}

let riftFarWarmState = 'idle';
let riftFarWarmToken = 0;

// Link the far view's programs for the exact far scene while waiting to open:
// lease the destination exactly as the far draw will, collect its materials
// synchronously and let the driver compile them in parallel.
async function prewarmRiftFarView(route, prepared) {
  const token = ++riftFarWarmToken;
  const record = { state: 'compiling', token, system: prepared };
  route.farPrograms = record;
  if (riftRoute === route) riftFarWarmState = record.state;
  const signal = warpCompile.signal;
  const arrival = route.arrival || route.target;
  const current = () => token === riftFarWarmToken
    && ((pendingRoute === route && !route.warpRequested) || (riftRoute?.farPrograms === record && !riftRoute.arrived));
  try {
    const pipeline = portalView.ensure();
    await nodePipeline.prepare(() => {
      const quat = lookQuatAt(arrival.entry, arrival.center, new THREE.Quaternion());
      portalView.syncCamera(quat);
      prepared.updateCelestial(celestialClock.hours);
      universe.relativizeSystem(prepared, arrival.entry);
      const focusBody = prepared.bodyById.get(route.bodyId || arrival.bodyId) || null;
      const previousTarget = renderer.getRenderTarget();
      const face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
      const restore = setupRiftFarScene(pipeline, prepared, arrival.entry, focusBody);
      try {
        // Three's compile() visits materials in hidden subtrees as well.
        // Enumerate only the live far-side drawables, retaining their mesh
        // types and the exact lighting/environment of the leased scene.
        const meshes = [];
        scene.traverseVisible(object => {
          if (object.material && object.layers.test(portalView.camera.layers)) meshes.push(object);
        });
        const drawables = {
          traverse: visit => meshes.forEach(visit),
          traverseVisible() {}, // lights are gathered from the target scene
        };
        renderer.setRenderTarget(pipeline.composer.readBuffer);
        return compilePrograms(renderer, drawables, portalView.camera, scene, { signal });
      } finally {
        renderer.setRenderTarget(previousTarget, face, mip);
        restore();
      }
    }, { signal, label: 'portal-programs', isCurrent: current });
    if (current()) {
      record.state = 'complete';
      if (riftRoute?.farPrograms === record) riftFarWarmState = record.state;
    } else if (route.farPrograms === record && record.state === 'compiling') {
      record.state = 'idle';
      if (riftRoute?.farPrograms === record) riftFarWarmState = 'idle';
    }
  } catch (error) {
    if (!current()) {
      if (route.farPrograms === record && record.state === 'compiling') {
        record.state = 'idle';
        if (riftRoute?.farPrograms === record) riftFarWarmState = 'idle';
      }
      return;
    }
    record.state = 'failed';
    if (riftRoute?.farPrograms === record) riftFarWarmState = record.state;
    console.warn('Portal far-view preparation failed:', error);
  }
}

function startRiftOpening() {
  if (!riftRoute || riftRoute.arrived || riftRoute.openStarted) return;
  riftRoute.openStarted = true;
  riftPortal.beginOpening();
  audio.cue('rift-open');
  ui.setHint('');
}

function riftDestinationPreparationReady() {
  if (riftRoute && !riftRoute.previewPreloaded) {
    const target = riftFarBodyId ? riftPreviewSystem?.bodyById.get(riftFarBodyId) : null;
    return Boolean(!riftFarBodyId || target || riftPreviewSystem?.built);
  }
  const settled = (value) => value === 'complete' || value === 'failed';
  return settled(warpPreparedWaterWarmState)
    && settled(warpPreparedRiftWarmState);
}

function syncRiftDestination() {
  if (!riftRoute || !riftPreviewSystem || !riftRoute.arrival.bodyId) return;
  riftPreviewSystem.updateCelestial(celestialClock.hours);
  let body = riftPreviewSystem.bodyById.get(riftRoute.arrival.bodyId);
  if (!body && !riftPreviewSystem.built && riftRoute.previewBuildFrame !== frameNo && riftPreviewSystem.landReady()) {
    riftRoute.previewBuildFrame = frameNo;
    const previousBodyCount = riftPreviewSystem.planets.length
      + riftPreviewSystem.compactObjects.length;
    riftPreviewSystem.buildNext();
    for (const group of standaloneSiteGroups(riftPreviewSystem)) group.visible = false;
    const bodies = [...riftPreviewSystem.planets, ...riftPreviewSystem.compactObjects];
    const builtBody = bodies.length > previousBodyCount ? bodies.at(-1) : null;
    if (builtBody) {
      builtBody.group.visible = false;
      if ('appear' in builtBody && builtBody.appear < 1) {
        builtBody.appear = 1;
        builtBody.applyAppear?.();
      }
      primePreparedBodyTextures(builtBody, riftPreviewSystem);
    }
    body = riftPreviewSystem.bodyById.get(riftRoute.arrival.bodyId);
  }
  if (!body) return;
  if ('appear' in body && body.appear < 1) {
    body.appear = 1;
    body.applyAppear?.();
  }
  if (typeof riftPreviewReady !== 'undefined' && !riftPreviewReady && typeof flushChunkQueue === 'function') {
    const terrainRootsMissing = body.lod?.roots?.some((root) => !root.mesh);
    const waterRootsMissing = body.waterLod?.roots?.some((root) => !root.mesh);
    if (terrainRootsMissing || waterRootsMissing) {
      const worldOffset = _v.copy(riftRoute.arrival.entry).sub(body.posUniv);
      const camLocal = body.worldOffsetToLocal?.(worldOffset, _v2) || worldOffset;
      if (terrainRootsMissing) {
        body.lod.focused = true;
        body.lod.update(camLocal, 1);
      }
      if (waterRootsMissing) {
        body.waterLod.focused = true;
        body.waterLod.update(camLocal, 1);
      }
      flushChunkQueue(12);
    }
  }
  riftRoute.arrival.center.copy(body.posUniv);
  riftRoute.arrival.entry.copy(body.posUniv).add(riftRoute.arrival.offset);
  if (typeof riftPortal !== 'undefined' && riftPortal?.shape === 'sphere') {
    const arrivalForward = _v2.set(0, 0, -1).applyQuaternion(riftRoute.arrival.quat);
    riftTargetUniv.copy(riftRoute.arrival.entry).addScaledVector(arrivalForward, -riftPortal.radius);
  } else {
    riftTargetUniv.copy(riftRoute.arrival.entry);
  }
  riftPreviewOriginUniv.copy(riftRoute.arrival.entry);
}

function updateSightMarker(dt) {
  const body = spaceCtl.world?.body, pose = flightPose();
  worldSights.update(dt, { world: state === 'space' || state === 'shipwalk' && shipView.helm ? spaceCtl.world : null, pose, speed: spaceCtl.speedOf(pose), left: worldCourse.way(pose)?.left,
    busy: !!(spaceCtl.voyage || pendingRoute || riftRoute || timeWarp || sleeping || paused || spaceCtl.program?.phase === 'near') });
  const { sight } = worldSights;
  if (!sight || !body || state !== 'space') return ui.setSightMarker({ show: false });
  body.localPositionToWorld(_v.copy(sight.dir).multiplyScalar(sight.radius), _v);
  ui.setSightMarker({ show: true, name: placeName(sight.kind) + (sight.figure ? ` ${Math.round(sight.figure)} m` : ''),
    distance: distanceText(_v.distanceTo(nav.pos)) + ' · ' + t('way.sightKey', { key: keyText('KeyY') }), ...onScreen(_v) });
}

function updateDestinationMarker() {
  const { goal } = voyageNav, { voyage } = spaceCtl;
  // One place on the world below: where it is, not where the world's middle is.
  const place = state === 'space' && !voyage && !pendingRoute && !goal ? boundHere(nearest) : null;
  if (place) return showDestination(place.at, { name: place.name, metres: place.metres, tail: wayTail() });
  const target = goal && (goal.body || goal.hole || goal.port || goal.star && farTarget(goal));
  // Between two systems the star itself shows the way.
  if (voyage?.between || (!pendingRoute && !target) || state !== 'space' || goal?.port && nav.pos.distanceTo(target.posUniv) < 140000) {
    ui.setDestinationMarker({ show: false });
    return;
  }
  const direction = (pendingRoute ? pendingRoute.target.center : target.posUniv).clone().sub(nav.pos);
  const distance = direction.length();
  // A disc that fills the view needs no pointer.
  if (distance < 1 || !pendingRoute && voyage && (target.R || 0) / distance > .1) {
    ui.setDestinationMarker({ show: false });
    return;
  }
  showDestination(pendingRoute ? pendingRoute.target.center : target.posUniv, { name: localName(pendingRoute?.label || goal.label),
    metres: distance - (pendingRoute ? 0 : target.R || 0), lightYears: pendingRoute ? 0 : lightYearsTo(goal),
    tail: pendingRoute || captionsSpeak() ? '' : voyage?.flying ? ' · ' + etaText(voyage.remaining) : voyage ? '' : ' · ' + t('marker.go', { key: keyText('KeyG') }) });
}

// What the mark says of the way to it: how long the program takes, or by hand when to start down.
function wayTail() {
  const way = !wristMap.before && worldCourse.way(nav); if (!way) return '';
  if (spaceCtl.program) return ' · ' + etaText(way.seconds);
  if (way.down !== null && (spaceCtl.cruise || spaceCtl.speed > 1000)) return ' · ' + (way.down > 1000 ? t('way.downIn', { distance: distanceText(way.down) }) : t('way.downNow'));
  return captionsSpeak() ? '' : ' · ' + t('way.key', { key: keyText('KeyT') });
}

// (the system changes half way there: what it was before that stays with the goal)
const lightYearsTo = (goal) => goal.star && universe.system?.star && goal.star.id !== universe.system.star.id ? goal.lightYears = lightYearsBetween(universe.system.star, goal.star) : 0;

function showDestination(at, { name, metres, lightYears = 0, tail }) {
  // (from the seat what is ten degrees and more below the bow lies behind the instruments)
  const way = _v.copy(at).sub(nav.pos).applyQuaternion(_q.copy(nav.quat).invert()), hidden = shipView.isCockpit() && way.z < 0 && -way.y > .19 * Math.hypot(way.x, way.z) && Math.abs(way.x) < -way.z;
  ui.setDestinationMarker({ show: true, name, distance: (lightYears ? starDistanceText(lightYears) : distanceText(metres)) + tail, hidden, ...onScreen(at) });
}

// Where a place in the world is on the screen, or at the edge of it one has to turn to.
// ---- where one looks is where one goes (src/sky-pick.js) -------------------------
const pointing = new Pointing(), skyPickView = new SkyPickView(document.getElementById('destination-marker').parentElement);
const pickLook = new THREE.Vector3(), pickWas = new THREE.Vector3(), pickLocal = new THREE.Vector3(), pickUp = new THREE.Vector3(), pickFree = new Map();
let pickStars = null, picked = null, pickTurn = 0;

/** The stars that are not too far to be thought of from here. */
function starsAbout() {
  const { system, nearStarsList } = universe;
  if (pickStars?.system !== system) pickStars = { system, list: nearStarsList.map((star) => ({ id: 'star:' + star.id, goal: { star }, far: lightYearsBetween(system.star, star), colour: '#' + star.color.getHexString() })).sort((a, b) => a.far - b.far).slice(0, 220) };
  return pickStars.list;
}
function* skyThings(stars) {
  const { system } = universe, under = state === 'walk' ? walkCtl.planet : nearest && nearestAlt < nearest.R * 1.2 ? nearest : null;
  if (stars) for (const star of starsAbout()) yield { ...star, at: star.goal.star.pos };
  for (const body of [...system.planets, ...system.compactObjects]) if (body !== under) yield { id: body.bodyId, goal: body.isBlackHole ? { hole: body } : { body }, at: body.posUniv, wide: body.R, colour: '#eaf1f2' };
  for (const port of system.ports) yield { id: 'port:' + port.site.id, goal: { port }, at: port.posUniv, colour: '#ece8d4' };
}
// Is a cloud before it, or anything of the ground? One at a time: what is asked of the ground adds up.
function outOfSight(thing, planet, local) {
  const known = pickFree.get(thing.id), now = performance.now(); if (known && now - known.at < 4000) return known.hidden;
  if (pickTurn) return known?.hidden ?? true;
  pickTurn = 1; const way = planet.worldPositionToLocal(thing.at, pickUp).sub(local).normalize(), fine = Math.min(planet.fullMaxFreq, 16384);
  // (told coarsely the ground may come out some metres over whoever stands on it)
  const under = Math.max(0, planet.R + planet.height(_v.copy(local).normalize(), fine) - local.length() + 1);
  const hidden = cloudBefore(walkCtl, way) > .9 || groundAlong(local, way, (dir) => planet.R + planet.height(dir, fine) - 1 - under, planet.R + Math.max(2500, (planet.hAmp || 0) * 1.3)) !== null; pickFree.set(thing.id, { hidden, at: now }); return hidden;
}
const handsFree = () => !surfaceWeapons.armed && !outings.aboard && !outings.picking && !astride()?.stage && !fieldCamera?.active && !walkCtl.swimming && !isNearExteriorRamp();

// Said on the first few flights, once one has been under way for a while with nowhere to go.
const PICK_TOLD = 'deepspace.pick-told.v1'; let pickIdle = 0, pickTold = false;
function tellPick(dt) {
  if (pickTold) return; pickIdle = state === 'space' && !paused && spaceCtl.enabled && !spaceCtl.voyage && !voyageNav.goal && !flightPlan && !boundHere(nearest) && !screenUp() && !ui.titleUp && nearestAlt > 3000 ? pickIdle + dt : 0;
  if (pickIdle < 25) return; pickTold = true; let times = 0; try { times = Number(localStorage.getItem(PICK_TOLD)) || 0; if (times < 3) localStorage.setItem(PICK_TOLD, String(times + 1)); } catch { /* private mode */ }
  if (times < 3) ui.setHint(() => t('pick.hint', { key: keyText('KeyG') }), false);
}

function updateSkyPick(dt) {
  tellPick(dt);
  const aboard = state === 'space', planet = aboard ? nearest : walkCtl.planet, held = aboard && driveDown && !paused && performance.now() - driveDown > PICK.hold * 1000;
  if (state !== 'walk' && !held && !pointing.on) return;
  pickLook.set(0, 0, -1).applyQuaternion(aboard ? camera.quaternion : nav.quat); const turned = pickLook.angleTo(pickWas); pickWas.copy(pickLook);
  const calm = state === 'walk' && !!planet && !paused && !departure && !photoMode.active && !wristMap.map.awake && !screenUp() && !timeWarp && !starMap?.isOpen && !ui.titleUp && walkCtl.hSpeed.length() < 1.2 && walkCtl.pitch > .09 && handsFree();
  const on = pointing.update(dt, { free: calm, turned, held });
  if (!on) { if (picked || skyPickView.on) { picked = null; pickFree.clear(); skyPickView.on = false; skyPickView.draw(false); } return; }
  skyPickView.on = true; pickTurn = 0;
  const local = planet?.worldPositionToLocal(nav.pos, pickLocal), dark = envInAtmo < .5 || envDay < .28;
  const things = []; for (const thing of skyThings(dark)) { const way = _v.copy(thing.at).sub(nav.pos), d = way.length(); if (thing.goal.port && aboard && d < 14e4) continue; way.divideScalar(d); const wide = thing.wide ? Math.asin(Math.min(1, thing.wide / d)) : 0;
    // (by day one sees no more of the sky than the moons in it)
    if (way.dot(pickLook) < .8 || !aboard && !dark && wide < .004) continue; things.push({ ...thing, d, way: way.clone(), wide }); }
  // (what is behind the world one is at is not in the sky)
  if (planet) { const to = _v2.copy(planet.posUniv).sub(nav.pos), d = to.length(), half = Math.asin(Math.min(1, planet.R / d)); to.divideScalar(d); for (let k = things.length; k--;) if (things[k].goal.body !== planet && things[k].d > d && things[k].way.angleTo(to) < half) things.splice(k, 1); }
  const { chosen, shown } = inSight(things, pickLook, pointing.chosen), seen = aboard ? shown : shown.filter((thing) => !outOfSight(thing, planet, local));
  pointing.chosen = chosen; picked = seen.find(({ id }) => id === chosen) ?? null;
  // From the ship, what is no star and no world is the ground below.
  if (!picked && aboard && planet && !planet.isGasGiant && planet.landable !== false && nearestAlt < planet.R * 1.2) {
    const way = _v2.copy(pickLook).applyQuaternion(_q.copy(planet.frameOrientation).invert()), t = groundAlong(local, way, (dir) => Math.max(planet.surfaceRadius(dir), planet.seaRadius || 0), planet.R + Math.max(2500, (planet.hAmp || 0) * 1.3));
    if (t !== null) { const spot = local.clone().addScaledVector(way, t); picked = { id: 'ground', goal: { ground: planet, dir: spot.clone().normalize() }, d: t, at: planet.localPositionToWorld(spot, new THREE.Vector3()), colour: '#ece8d4' }; seen.unshift(picked); }
  }
  const marks = seen.map((thing) => ({ ...onScreen(thing.at), colour: thing.colour, chosen: thing === picked })).filter(({ out }) => !out);
  skyPickView.draw(true, marks, picked && { ...onScreen(picked.at), ...pickedWords(picked) });
}
function pickedWords({ goal, d, far }) {
  const to = flightPlan ?? voyageNav.goal, sameStar = (to?.star?.id ?? universe.system.star.id) === (goal.star?.id ?? universe.system.star.id), chosen = !!to && sameStar && (goal.star ? !to.bodyId && !!to.star : goal.port ? to.port === goal.port : !goal.ground && (to.bodyId ?? (to.body ?? to.hole)?.bodyId) === (goal.body ?? goal.hole)?.bodyId);
  const act = chosen ? t('pick.taken') : state === 'space' ? t('pick.release') : t('pick.take', { key: keyText('KeyF') });
  if (goal.ground) return { name: t('pick.ground'), note: [localName(goal.ground.name), distanceText(d)].join(' · '), act };
  const { star } = goal, spec = star && farshore.worlds.spec(star.id), words = star && !spec ? { name: localName(star.name ?? star.id), kind: '' } : goalWords(star ? { star, spec } : goal);
  return { name: words.name, note: [words.kind, star ? starDistanceText(far) : distanceText(Math.max(0, d - (goal.body?.R || goal.hole?.R || 0)))].filter(Boolean).join(' · '), act };
}
/** What is meant becomes the destination. */
function takePicked() {
  if (!picked || !pointing.on && !pointing.held) return false;
  const { star, body, hole, port, ground, dir } = picked.goal, here = universe.system.star; audio.playUi?.('ui_click');
  picked = null; pointing.stop(); pointing.held = false; skyPickView.on = false; skyPickView.draw(false);
  if (ground) bindPlace(ground, { latitude: Math.asin(clamp(dir.y, -1, 1)) * 180 / Math.PI, longitude: Math.atan2(-dir.z, dir.x) * 180 / Math.PI });
  else if (port) { if (state === 'space') setCourse({ port }); else setPlan({ star: here, port, label: `${port.site.name} · ${port.bay.id}` }); }
  else if (state === 'space') headFor(star ?? here, star ? null : (body ?? hole).bodyId); else setPlan({ star: star ?? here, bodyId: star ? null : (body ?? hole).bodyId });
  return true;
}

function onScreen(at) {
  const way = at.clone().sub(nav.pos).normalize().applyQuaternion((state === 'space' ? camera.quaternion : nav.quat).clone().invert());
  const { x, y, out, turn } = screenMark(way, Math.tan(camera.fov * Math.PI / 360), camera.aspect);
  return { x: (x * .5 + .5) * window.innerWidth, y: (.5 - y * .5) * window.innerHeight, out, turn };
}

// ---- the words in the two lower corners: here, and where to -------------------
const captionDir = new THREE.Vector3(), captionBow = new THREE.Vector3(), captionQuat = new THREE.Quaternion();
const eta = { goal: null, at: 0, from: new THREE.Vector3(), seconds: null };
const ground = { pad: undefined, body: null, from: new THREE.Vector3(), words: null };
let captionBody = null, captionLow = false;
const captionsSpeak = () => ui.shipHud.captions.live;

// Planning a voyage takes a few milliseconds and the answer hardly changes.
function secondsTo(goal, distance) {
  const now = performance.now();
  // Without an answer (another star's system still being built) ask again soon.
  if (eta.goal !== goal || (eta.seconds ? now - eta.at > 5000 && eta.from.distanceTo(nav.pos) > distance * .03 : now - eta.at > 2000)) {
    eta.goal = goal;
    eta.at = now;
    eta.from.copy(nav.pos);
    eta.seconds = voyageNav.estimate();
  }
  return eta.seconds;
}

function groundWords(weather) {
  const pad = _landingProbePad;
  if (ground.body !== nearest || ground.pad !== pad || !pad && ground.from.distanceTo(nav.pos) > 4) {
    ground.body = nearest;
    ground.pad = pad;
    ground.from.copy(nav.pos);
    captionQuat.copy(nearest.frameOrientation).invert().multiply(nav.quat);
    ground.words = landingPlace(nearest, { pad, weather,
      below: nearest.worldPositionToLocal(nav.pos, captionDir), ahead: captionBow.set(0, 0, -1).applyQuaternion(captionQuat) });
  }
  return ground.words;
}

// The world that fills the view, not the nearest one: a small moon passing by
// a planet's orbit is closer than the planet. In at four radii, out at five.
function bodyHere() {
  let best = null, least = 4;
  for (const body of universe.system.planets) {
    const radii = (nav.pos.distanceTo(body.posUniv) / body.R - 1) * (body === captionBody ? .8 : 1);
    if (radii < least) { best = body; least = radii; }
  }
  return best;
}

// The forecast knows the great masses of air. What stands overhead, and whether
// its rain gets down, is asked of the clouds as they are drawn.
const skySpot = new THREE.Vector3(), skyEast = new THREE.Vector3(), skyNorth = new THREE.Vector3(), skyAt = new THREE.Vector3();
function skyHere(planet) {
  if (planet !== nearest || !activeWeather) return null;
  const clouds = nodePipeline.cloudPass;
  if (RAIN_OVERRIDE !== null || activeWeather.fixture || !clouds?.enabled || clouds.activePlanet !== planet) return activeWeather;
  const overhead = clouds.weatherSampleAt(planet.worldPositionToLocal(nav.pos, skySpot));
  if (!overhead) return activeWeather;
  skyEast.set(skySpot.z, 0, -skySpot.x);
  if (skyEast.lengthSq() < 1) skyEast.set(1, 0, 0);
  skyNorth.crossVectors(skySpot, skyEast.normalize()).normalize();
  let coverage = overhead.cover;   // the most of it within a few miles
  for (const [east, north] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    coverage = Math.max(coverage, clouds.weatherSampleAt(skyAt.copy(skySpot).addScaledVector(skyEast, east * 6000).addScaledVector(skyNorth, north * 6000)).cover);
  }
  return Object.assign(Object.create(activeWeather), { coverage,
    precipitation: (activeWeather.precipitation || 0) * smoothstep(.55, .80, overhead.cover) });
}

function hereWords() {
  const body = captionBody = bodyHere();
  if (!body) return systemPlace(universe.system, nav.pos);
  const local = body.worldPositionToLocal(nav.pos, captionDir), radius = local.length(), near = body === nearest;
  const at = { direction: local.divideScalar(radius), hours: localSolarTimeAt(body, nav.pos), weather: near ? skyHere(body) : null,
    home: body.isMoon ? body.parentPlanet?.name : universe.system.name };
  if (near && !body.isGasGiant && nearestAlt < 12000) {
    at.height = body.height(captionDir, body.fullMaxFreq);
    const clear = radius - body.R - Math.max(at.height, body.hasLiquid ? body.seaLevel : -Infinity);
    captionLow = clear < (captionLow ? 4200 : 3000);
  } else captionLow = false;
  return captionLow && groundPlace(body, at) || worldPlace(body, at);
}

function updateCaptions(dt, overGround) {
  const outside = ['space', 'landed', 'takeoff'].includes(state) && !shipView.isCockpit() && !departure && !riftRoute && !pendingRoute
    && !document.body.classList.contains('station-orbit');
  if (!ui.shipHud.captions.due(dt, outside)) return;
  const { voyage } = spaceCtl, { goal } = voyageNav, flying = state === 'space';
  // As far as the marker says; between two systems, and on the way to one spot, there is the drive's own count.
  const far = to => {
    const spot = to.destination?.place && to.body === nearest && wristMap.bound(nearest, nav.pos); if (spot) return spot.metres;
    const mark = to.body || to.hole || to.port || farTarget(to), off = nav.pos.distanceTo(mark.posUniv) - (mark.R || 0);
    return to.port && off < 140000 ? berthToWorld(to.port, _v.set(0, 0, 0), _v).distanceTo(nav.pos) : off;
  };
  let course = null;
  if (flying && goal && !voyage) {
    const distance = far(goal);
    course = coursePlace(goal, { distance, lightYears: lightYearsTo(goal), seconds: secondsTo(goal, distance) });
  } else if (flying && !voyage && !goal) {
    const place = wristMap.bound(nearest, nav.pos), way = place && !wristMap.before && worldCourse.way(nav);
    if (way) course = wayPlace({ name: place.name, world: localName(nearest.name), distance: place.metres, ...way, flown: !!spaceCtl.program });
  }
  // Bright behind the corners by day in the air, and over the lit side of a world.
  const over = nearest ? 1 - smoothstep(.5, 3, nearestAlt / nearest.R) : 0;
  ui.shipHud.captions.update({
    place: hereWords(), course,
    voyage: flying && voyage?.plan ? voyagePlace(voyage, { distance: voyage.between || voyage.goal.destination?.place ? voyage.distance : far(voyage.goal), lightYears: voyage.goal.lightYears ?? lightYearsTo(voyage.goal) }) : null,
    ground: flying && overGround && performance.now() > groundWordsAfter ? groundWords(activeWeather) : null,
  }, envDay * Math.max(envInAtmo, .7 * over));
}

// ---- on foot: where one is, how to get the rover and the ship, what the gun has ----
const walkHud = new WalkHud();
onInputDevice(() => walkHud.redraw());
onLanguageChange(() => walkHud.redraw());
const walkGround = { wait: 0, place: null, up: new THREE.Vector3() };
const shipMark = { eye: new THREE.Vector3() }, roverMark = { eye: new THREE.Vector3() }, goalMark = { eye: new THREE.Vector3() };
let shipLeft = false;

/** `mark.eye` from the universe to the lens; the mark stands `lift` metres over the place. */
function seenFromLens(mark, lift) {
  mark.eye.addScaledVector(walkGround.up, lift).sub(nav.pos).sub(camera.position).applyQuaternion(_q.copy(camera.quaternion).invert());
  return mark;
}

function updateWalkHud(dt) {
  const planet = state === 'walk' ? walkCtl.planet : null;
  document.body.classList.toggle('weapon-out', !!planet && surfaceWeapons.armed && !outings.aboard && !walkCtl.swimming);
  if (!planet) { shipLeft = false; walkGround.place = null; walkGround.wait = 0; return walkHud.update(dt, null); }
  if (paused) return;
  const { aboard, picking } = outings, cab = aboard && roverScene.dash, riding = !!astride()?.stage;
  const direction = _v.copy(walkCtl.posLocal).normalize();
  walkGround.up.copy(planet.localPositionToWorld(walkCtl.posLocal, _v2)).sub(planet.posUniv).normalize();
  if ((walkGround.wait -= dt) <= 0) {
    walkGround.wait = .5;
    walkGround.place = groundPlace(planet, { direction, height: planet.height(direction, planet.fullMaxFreq), hours: localSolarTimeAt(planet, nav.pos) ?? 12,
      weather: skyHere(planet) });
  }

  const wrist = wristMap.map.wanted || wristMap.map.active || !!fieldCamera?.active;      // (either has the picture to itself)
  const shipFar = parkedShipDistance(), parked = Number.isFinite(shipFar) && !recallInFlight && !ship.rises;
  // Back beside it, or it beside the walker: the way in is worth a word again.
  if (recallInFlight || shipFar > BOARD_DISTANCE) shipLeft = true;
  const callShip = { key: 'T', say: t('walk.callShip'), far: parked ? shipFar : 0 };
  const rover = riding ? null : motorPool?.calling;
  if (surfaceWeapons.armed) walkHud.calls.use('gun');
  if (wristMap.map.wanted) walkHud.calls.use('wrist');
  const calls = cab || wrist ? {} : {
    wrist: aboard || walkCtl.swimming ? null : { key: 'Tab', say: t('wrist.open') },
    ship: recallInFlight ? { say: t('walk.shipComing'), coming: true }
      : shipFar > BOARD_DISTANCE ? callShip : shipLeft && !aboard && !riding ? { say: t('walk.boardRamp') } : null,
    rover: rover === 'coming' ? { say: t('walk.roverComing'), coming: true }
      : rover ? { key: 'Y', say: t(rover === 'call' ? 'walk.callRover' : 'walk.bringRover') } : null,
    lift: astride()?.lift(t) ?? null, race: astride()?.aboard ? racing().call(t) : null,
    // (offered once it is dark, and there while it burns)
    lamp: walkCtl.swimming || riding && !astride()?.aboard || !lampOn() && envDay > .16 ? null : { key: 'L', say: t(lampOn() ? 'walk.lampOff' : 'walk.lampOn') },
    gun: !surfaceWeapons.armed && !aboard && !walkCtl.swimming && tutorialHintsEnabled() && !walkHud.calls.used.has('gun')
      ? { key: 'G', say: t('walk.drawWeapon') } : null,
  };

  const marks = {};
  if (parked && shipFar > BOARD_DISTANCE && ship.parkedPlanet === planet) {
    shipMark.eye.copy(ship.parkedPosUniv);
    shipMark.distance = shipFar;
    shipMark.act = `[T] ${t('walk.callShip')}`;
    marks.ship = seenFromLens(shipMark, 7);
  }
  const roverSpot = motorPool?.aboard ? null : motorPool?.spot(planet), roverFar = roverSpot?.distanceTo(walkCtl.posLocal) ?? 0;
  if (roverFar > 14) {
    planet.localPositionToWorld(roverSpot, roverMark.eye);
    roverMark.distance = roverFar;
    roverMark.act = rover === 'bring' ? `[Y] ${t('walk.bringRover')}` : '';
    marks.rover = seenFromLens(roverMark, 3.2);
  }
  const bound = boundHere(planet);
  if (bound) {
    goalMark.eye.copy(bound.at);
    goalMark.distance = bound.metres;
    goalMark.act = bound.name;
    marks.goal = seenFromLens(goalMark, 6);
  }
  if (wrist || racing()?.on) for (const id in marks) delete marks[id];      // (in a race there is one place to go)

  let gun = null;
  if (surfaceWeapons.armed && !aboard && !walkCtl.swimming) {
    const index = surfaceWeapons.pendingIndex >= 0 ? surfaceWeapons.pendingIndex : surfaceWeapons.index;
    const def = SURFACE_WEAPONS[index], model = surfaceWeapons.models[index], vm = model?.viewmodel;
    gun = { index, names: GUN_NAMES, size: def.magSize, ammo: model?.ammo ?? def.magSize,
      // shells go in one by one and are counted as they do
      load: vm?.isReloading() && !def.isShotgun ? smoothstep(.3, .85, vm.reloadProgress()) : null,
      frags: surfaceGameplay.grenadeCount, maxFrags: surfaceGameplay.maxGrenades, key: tutorialHintsEnabled() ? 'Q' : '' };
  }
  const { elements } = camera.projectionMatrix;
  walkHud.update(dt, { place: walkGround.place, light: envDay * envInAtmo, calls, marks, lens: [elements[0], elements[5]], gun,
    hold: cab || picking || wrist || surfaceWeapons.ads || surfaceGameplay.hud.hurt || document.getElementById('location-card')?.classList.contains('is-shown') });
  if (raceHud) { raceHud.race = racing(); raceHud.update(dt, camera, nav); }
}
const GUN_NAMES = SURFACE_WEAPONS.map(({ short }) => short);

/** What the mark in the picture points at on this world: the place one is bound for, or the start of a race one was asked to. */
const startMark = { name: '', at: null, metres: 0 };
function boundHere(planet) {
  const bound = wristMap.bound(planet, nav.pos), start = planet && raceMeet?.mark(planet, nav.pos), dir = bound && start ? worldPlaces.goalOn(worldPlaces.goal.key) : null;
  return start && (!bound || raceMeet.isAt(planet, dir)) ? Object.assign(startMark, start, { name: t('race.start') }) : bound;
}

// ---- the map on the wrist, and the marks on it (src/atlas/) ----------------------
const wristHere = new THREE.Vector3(), wristFacing = new THREE.Vector3(), wristSide = new THREE.Vector3(), wristUp = new THREE.Vector3();
const _wristTurn = new THREE.Quaternion();
const besideMe = (local) => ({ dir: local.clone().normalize() });
function emptyHands() {
  const vm = surfaceWeapons.models[surfaceWeapons.index]?.viewmodel;
  if (surfaceWeapons.armed) surfaceWeapons.toggleHolster();
  return !surfaceWeapons.armed && (!vm || vm.isHolstered());
}
/** Where whoever wears it stands: on the ground, in port, in the cabin or in the seat; null with no arm to raise. */
function wristPlace() {
  if (state === 'walk') return walkCtl.planet ? 'ground' : null;
  if (state === 'hangar') return departure && (!departure.stay?.lying || departure.stay.seated) ? 'port' : null;      // (not flat on one's back)
  if (state === 'shipwalk') return shipView.shipwalk && shipView.seatT >= 1 && !sleeping ? 'cabin' : null;
  return (state === 'space' || state === 'landed') && shipView.isCockpit() && shipView.seatT >= 1 ? 'seat' : null;
}
/** The world that is on it: the one stood on, or the solid one that is nearest. It does not change while it is looked at. */
let wristShows = null;
function wristWorld() {
  const place = wristPlace(), solid = (planet) => !!planet?.height && !planet.isGasGiant && !planet.isBlackHole; if (!place) return null;
  if (place === 'ground') return walkCtl.planet; if (departure) return departure.port.planet;
  if (state === 'landed' || !shipView.helm && ship.parkedPosUniv) return solid(ship.parkedPlanet) ? ship.parkedPlanet : null;
  if (wristMap?.map.wanted && universe.planets().includes(wristShows)) return wristShows;
  let least = Infinity; wristShows = null;
  for (const planet of universe.planets()) if (solid(planet)) { const far = nav.pos.distanceTo(planet.posUniv) - planet.R; if (far < least) { least = far; wristShows = planet; } }
  return wristShows;
}
const wristFree = () => !paused && !arrival && loadingCleared && !starMap?.isOpen && !screenUp() && !fleet.isOpen && !album?.isOpen && !photoMode.active && !pendingRoute && !riftRoute && !pulseBurst && !timeWarp;
function handsBusy() { keys.ShiftLeft = keys.ShiftRight = keys.MouseRight = false; surfaceWeapons.releaseInput(); shipView.fpZoomTarget = 1; }
const wristMap = new WristInGame({
  charts: worldCharts, places: worldPlaces,
  starMap: () => openStarMap(), photo: () => takePictures(), album: () => openAlbum('survey'), callShip: () => recallShip(), callGear: (id) => outings.call(id) ?? false,
  shore: { press: (id) => farshore.press(id) }, name: () => farshore.name(), aboard: () => isShipRadioState(),
  wait: (kind) => (kind === 'eclipse' ? waitForEclipse() : waitForSolarEvent(kind)),
  radio, hearRadio: unlockAudio, radioPanel: () => { unlockAudio(); radioUI.open(); },
  holdMouse: () => { if (!screenUp() && !starMap?.isOpen && !album?.isOpen) void takeMouse(); },
  say: (words) => ui.setHint(words, false),
  eye: () => nav.pos,
  world: (key) => universe.system?.planets.find((planet) => planet.height && !planet.isGasGiant && Places.key(universe.system.star?.id, planet.bodyId) === key) ?? null,
  shown: (scene) => nodePipeline.post?.holo.ahead(scene),
  course: (body, dir, label) => setCourse({ body, destination: { kind: 'coordinates', label, place: true,
    latitude: Math.asin(clamp(dir.y, -1, 1)) * 180 / Math.PI, longitude: Math.atan2(-dir.z, dir.x) * 180 / Math.PI } }),
  standing() {
    const foot = state === 'walk' && !!walkCtl.planet, planet = foot ? walkCtl.planet : nearest;
    if (!loadingCleared || !planet || planet.isGasGiant || planet.isBlackHole || !foot && !(nearestAlt < planet.R)) return null;
    const up = planet.worldPositionToLocal(nav.pos, new THREE.Vector3()).normalize(), facing = new THREE.Vector3(0, 0, -1).applyQuaternion(nav.quat).applyQuaternion(_wristTurn.copy(planet.frameOrientation).invert());
    return { planet, foot, up, facing: facing.projectOnPlane(up).normalize() };
  },
  flown: () => !!spaceCtl.program,
  where() {
    const foot = state === 'walk' && !!walkCtl.planet, planet = foot ? walkCtl.planet : nearest;
    if (!loadingCleared || paused || arrival || departure || timeWarp || !planet || planet.isGasGiant || planet.isBlackHole || !planet.height || !['walk', 'space', 'landed'].includes(state)) return null;
    planet.worldPositionToLocal(nav.pos, wristUp).normalize();
    return { planet, up: wristUp, foot, high: foot ? 0 : nearestAlt, flying: state === 'space' && spaceCtl.enabled && !voyageNav.goal && !spaceCtl.voyage };
  },
  stop: () => pauseGame(),
  wrist: {
    stopped: () => paused,
    key: (planet) => Places.key(universe.system?.star?.id, planet.bodyId),
    place: wristPlace,
    planet: wristWorld, portHour: () => (state === 'hangar' && departure?.port.stay ? departure.port.stay.clock / 60 % 24 : null),
    here: () => (state === 'walk' ? wristHere.copy(walkCtl.posLocal) : wristWorld()?.worldPositionToLocal(nav.pos, wristHere) ?? wristHere.set(1, 0, 0)).normalize(),
    high: () => { const planet = wristWorld(); return planet ? Math.max(0, nav.pos.distanceTo(planet.posUniv) - planet.R) : 0; },
    facing() {
      if (state !== 'walk') {
        const planet = wristWorld(); if (!planet) return wristFacing.set(0, 0, 1); planet.worldPositionToLocal(nav.pos, wristUp).normalize();
        return wristFacing.set(0, 0, -1).applyQuaternion(nav.quat).applyQuaternion(_wristTurn.copy(planet.frameOrientation).invert()).projectOnPlane(wristUp).normalize();
      }
      walkCtl.frame(wristHere.copy(walkCtl.posLocal).normalize(), wristSide, wristFacing);
      return wristFacing.multiplyScalar(Math.cos(walkCtl.yaw)).addScaledVector(wristSide, Math.sin(walkCtl.yaw));
    },
    ready() {
      const place = wristPlace(); if (!place || !wristFree() || fieldCamera?.active || !wristWorld()) return false;
      return place === 'ground' ? !outings.aboard && !astride()?.stage && !outings.picking && !walkCtl.swimming && !walkCtl.sliding && walkCtl.grounded : place !== 'port' || departure.grounded;
    },
    holds() {
      const place = wristPlace(); if (!place || !wristFree()) return false;
      return place !== 'ground' || !outings.aboard && !astride()?.stage && !outings.picking && !walkCtl.swimming && !walkCtl.sliding && !walkCtl.running && walkCtl.vR > -7;
    },
    shore: { first: () => !!farshore?.first(wristPlace()), card: () => farshore.card(), tile: () => farshore?.tile() ?? '', turn: () => !!farshore?.turn() },
    empty: emptyHands,
    // whoever wears it turns round, by so many pixels of the mouse
    look(dx, dy) { if (state === 'walk') walkCtl.look(dx, dy); else if (state === 'hangar') departure.look(dx, dy); else if (state === 'shipwalk') shipView.lookOnDeck(dx, dy); },
    raised: () => { handsBusy(); departure?.stay?.light(); },
    arm: () => surfaceGameplay.fpBody?.wrist ?? null,
    gain: () => 1 / Math.max(renderer.toneMappingExposure, 1e-3),
    // when each thing that can be waited for comes: { id, note, dim }
    waits() {
      const at = skyOverMe(), rise = at && skyWatch.horizon(at, 'sunrise'), set = at && skyWatch.horizon(at, 'sunset'), next = at ? skyWatch.eclipse(at, 6) : {}, away = next?.away ?? next?.other;
      const of = (hour) => (hour == null ? t('wrist.never') : fromNow(hour));
      return [{ id: 'sunrise', note: of(rise), dim: rise == null }, { id: 'sunset', note: of(set), dim: set == null },
        { id: 'eclipse', dim: !next?.here && !away, note: !next ? t('wrist.eclipseLooking') : next.here ? t('wrist.eclipseHere', { when: fromNow(next.here.deep), by: localName(next.here.by.name) }) : t(away ? 'wrist.eclipseAway' : 'wrist.eclipseNone') }];
    },
    eclipse: ({ deep, hidden, by }) => (celestialClock.hours > deep ? null : { when: fromNow(deep), much: `${localName(universe.system.bodyById.get(by)?.name ?? '')} · ${Math.round(hidden * 100)}%` }),
    cue: (kind) => audio.playUi?.(kind === 'hover' ? 'ui_hover' : 'ui_click'),
    name: (planet) => localName(planet.name), kind: worldKind,
    weather(dir) {
      const planet = wristWorld(); if (!planet) return null;
      const at = wristUp.set(dir.x, dir.y, dir.z), here = planet === nearest && nearestAlt < 9000 && at.distanceTo(planet.worldPositionToLocal(nav.pos, _v).normalize()) * planet.R < 9000;
      const air = here ? skyHere(planet) : planet.weatherAt?.(at); if (!air) return null;
      const { value, unit } = celsius(air.temperatureK ?? planet.temperatureK ?? 273); return [`${value} ${unit}`, skyName(planet, air)].filter(Boolean).join(' · ');
    },
    ship() {
      if (state !== 'walk') return {};
      if (recallInFlight) return { note: t('wrist.coming') };
      if (ship.orbitalStandby || !ship.parkedPosUniv) return { note: t('wrist.inOrbit'), can: true };
      const far = parkedShipDistance(); if (ship.parkedPlanet !== walkCtl.planet || !ship.parkedLocal) return { can: true };
      return { ...besideMe(ship.parkedLocal), note: far < BOARD_DISTANCE ? t('wrist.aboard') : distanceText(far), can: far > BOARD_DISTANCE };
    },
    // the page of this world in the survey: what has been photographed, and what is still to be
    book() {
      const world = wristWorld(), key = world && Places.key(universe.system.star?.id, world.bodyId);
      const page = surveyor.page(world && { key, planet: world, system: universe.system, marks: worldPlaces.of(key), raw: worldPlaces.needsSurvey(key) }), { got, all, lines } = surveyor.survey.page(page?.key, page?.sheet ?? []);
      return { name: localName(page?.name ?? ''), got, all, standing: surveyor.survey.standing, lines: lines.filter(({ stated }) => stated).map(({ line, by }) => ({ name: subjectName(by ?? line), got: !!by })) };
    },
    gear: (full) => (state === 'walk' ? outings.gear(walkCtl.planet, t, full) : []),
  },
}, { camera, canvas: renderer.domElement });

// ---- pictures taken on foot, and the survey (src/field-camera.js, src/survey/) --
const surveyBody = () => (state === 'walk' && walkCtl.planet) || photoEntry?.body || nearest;
surveyor = new Surveyor({
  world() {
    const planet = surveyBody(); if (!universe.system?.built || !planet || planet.isBlackHole || !planet.bodyId || nav.pos.distanceTo(planet.posUniv) > planet.R * 60) return null;
    const key = Places.key(universe.system.star?.id, planet.bodyId), raw = !planet.isGasGiant && worldPlaces.needsSurvey(key);
    if (raw) worldCharts.of(key, planet, true, true);
    return { key, planet, system: universe.system, marks: worldPlaces.of(key), raw };
  },
  sight(tan) {
    const planet = surveyBody(); if (!planet || planet.isBlackHole || !universe.system?.built) return null;
    return sightOf({ camera, tan, planet, system: universe.system, nav: nav.pos, sky: planet === nearest ? skyHere(planet) : null, hidden: envEclipse, key: lightingFrame.keyIsMoon ? null : lightingFrame.keyDirectionWorld,
      hour: localSolarTimeAt(planet, nav.pos) ?? 12, marks: planet.isGasGiant ? [] : worldPlaces.of(Places.key(universe.system.star?.id, planet.bodyId)), life: planetLife });
  },
  told() {
    const planet = surveyBody(), foot = state === 'walk' && !!walkCtl.planet;
    return { world: planet?.name || universe.system?.name || '', place: foot ? walkGround.place?.name ?? null : null, hours: planet && !planet.isGasGiant ? localSolarTimeAt(planet, nav.pos) : null };
  },
  meet: (key, thing) => { wristMap.done(thing.kind); if (worldPlaces.meet(key, thing, thing.dir)) wristMap.map.model = null; },
});
// The album lies over everything, and the game waits under it: from the wrist it is gone back
// to on foot, from the pause menu to the menu.
let albumFrom = null;
function openAlbum(tab) {
  if (album.isOpen || photoMode.active || starMap?.isOpen || screenUp() || !loadingCleared || document.body.classList.contains('hero-active')) return;
  albumFrom = paused ? 'pause' : 'game';
  if (!paused) pauseGame({ overlay: false });
  clearFlightInput(); if (document.pointerLockElement) document.exitPointerLock();
  album.open(tab);
}
album = new Album({
  canPost: () => !!state && ['hangar', 'walk', 'shipwalk', 'landed', 'space'].includes(state), posted: (id) => farshore.forum.posted(id), post: (photo) => farshore.post(photo),
  closed(byEscape, then) {
    // (what opens in its place has the game go on)
    if (then) { then(); return; }
    if (albumFrom === 'pause') { ui.pauseMenu?.reset({ focus: true }); return; }
    const on = () => resumeGame().then((ok) => { if (!ok && paused) { openPanel(pauseOverlay, { kind: 'pause' }); ui.pauseMenu?.reset({ focus: true }); } });
    // (the mouse is not to be had again while Escape is down)
    if (!byEscape) on(); else window.addEventListener('keyup', on, { once: true });
  },
  canGo: (key, kind) => worldPlaces.of(key).some((p) => p.kind === kind),
  go(key, kind) {
    const up = wristMap.standing()?.self, list = worldPlaces.of(key).filter((p) => p.kind === kind), far = ({ dir }) => (up ? -(dir.x * up.x + dir.y * up.y + dir.z * up.z) : 0);
    const place = list.sort((a, b) => far(a) - far(b))[0]; if (place) wristMap.goal({ key, kind, dir: place.dir });
  },
}, { surveyor });
fieldCamera = new FieldCamera({
  stopped: () => paused, stop: () => pauseGame(),
  ready: () => onFootWithHands() && !paused && !starMap?.isOpen && !screenUp() && !wristMap.map.awake,
  holds: () => onFootWithHands() && !starMap?.isOpen && !screenUp() && !pendingRoute,
  empty: emptyHands, raised: () => { handsBusy(); departure?.stay?.light(); },
  settled: () => photoReady(),        // (the ground has all it asked for; it does not move while nothing does)
  freeLens: () => enterPhotoMode(),
  gun: (index) => (index < 0 ? surfaceWeapons.toggleHolster() : surfaceWeapons.take(index)),
  key: (code) => { if (!wristMap.key(code === 'KeyN' ? 'radio' : null) && code === 'KeyM') openStarMap(); },
  holdMouse: () => { if (state === 'walk' && !paused && !document.pointerLockElement && !window.NMS_NOLOCK && pointerLockInput) renderer.domElement.requestPointerLock()?.catch?.(() => {}); },
  told: () => surveyor.g.told(), would: (seen) => farshore.would(surveyor.page()?.key, seen),
  share: (fov) => shareScenery(false, fov),
  fileName: () => photoFileName({ system: localName(universe.system?.name || ''), body: localName(surveyBody()?.name || '') }, new Date()),
  say: (words) => ui.setHint(words, false),
  cue: (kind) => audio.playUi?.(kind === 'shutter' ? 'shutter' : kind === 'hover' ? 'ui_hover' : 'ui_click'),
}, { canvas: renderer.domElement, surveyor });

// ---- Farshore: what is asked of one, and what is done about it (src/farshore/) ----------
const bodyKey = (body) => (body?.bodyId ? Places.key(universe.system.star?.id, body.bodyId) : null);
const whereabout = () => (state === 'walk' ? walkCtl.planet : departure?.port.planet ?? ((state === 'landed' || state === 'shipwalk') && ship.parkedPlanet || bodyHere()));
/** What is meant by a place of a kind on a world: the one that is named, or the nearest that is known. */
function placeFor({ star, body, kind = null, dir = null }) {
  const named = Array.isArray(dir) ? { x: dir[0], y: dir[1], z: dir[2] } : dir; if (!kind) return named;
  const key = Places.key(star, body), stood = wristMap.standing(), up = stood?.key === key ? stood.self : null, far = ({ dir: d }) => (up ? -(d.x * up.x + d.y * up.y + d.z * up.z) : 0);
  const known = kind === 'falls' || !named ? worldPlaces.of(key).filter((place) => place.kind === kind).sort((a, b) => far(a) - far(b)).map((place) => place.dir) : [];
  const [at, ...others] = named ? [named, ...known] : known, world = kind === 'falls' && star === universe.system?.star.id ? universe.system.bodyById.get(body) : null;
  // A waterfall is one where water comes down (on a world of another star that is asked once one is there)
  return at && world?.landform ? trueFall(world, at, others)?.site.dir ?? null : at ?? null;
}
let boardEscHeld = false;
window.addEventListener('keyup', (e) => { if (e.key === 'Escape' && boardEscHeld) { boardEscHeld = false; if (!screenUp() && !starMap?.isOpen && !fleet.isOpen) void takeMouse(); } }, true);
window.addEventListener('blur', () => { boardEscHeld = false; });
const NEVER = { grass: false, falling: null, night: false, low: false, still: false, up: false, homeward: false, lamp: false };
farshore = new Farshore({
  seed: SEED, home: Places.key(HOME_SYSTEM_ID, 'planet-0'), star: () => universe.system?.star ?? null, spec: () => universe.system?.spec ?? null,
  starById: (id) => universe.catalog.getSystem(id), nearest: (cells, n) => universe.catalog.nearestSystems(cells, n),
  asks: () => gamePrefs.get().game.asks !== false, idle: () => walkCtl.grounded && !walkCtl.running && !walkCtl.sliding && !walkCtl.swimming,
  when: (hour) => fromNow(hour - farshore.record.hours + celestialClock.hours), far: distanceText,      // (Farshore counts its own hours)
  around() {
    const planet = walkCtl.planet, at = state === 'walk' && planet && skyOverMe(); if (!at) return null; const next = skyWatch.eclipse(at, 2); if (next === undefined) return undefined;
    const now = celestialClock.hours, key = bodyKey(planet), up = _v.copy(walkCtl.posLocal).normalize(), until = (hour) => (hour == null ? null : hour - now);
    return { key, star: universe.system.star.id, body: planet.bodyId, world: planet.name, hours: farshore.record.hours, eclipse: next.here ? until(next.here.deep) : null, sunset: until(skyWatch.horizon(at, 'sunset')), sunrise: until(skyWatch.horizon(at, 'sunrise')),
      falling: falling(skyHere(planet)), near: worldPlaces.of(key).filter(({ kind }) => kind).map(({ kind, dir }) => ({ kind, dir, far: Math.acos(clamp(dir.x * up.x + dir.y * up.y + dir.z * up.z, -1, 1)) * planet.R })) };
  },
  live: () => loadingCleared && !paused && !arrival && !document.body.classList.contains('hero-active'), hours: () => celestialClock.hours,
  // a word would not be in the way: not with the hands full, nor in the last of a landing
  calm: () => !ui.titleUp && !wristMap.map.awake && !screenUp() && !fieldCamera?.active && !photoMode.active && !outings.aboard && !astride()?.stage && !surfaceWeapons.armed && !spaceCtl.voyage && !timeWarp && !sleeping
    && ['hangar', 'walk', 'shipwalk', 'landed', 'space'].includes(state) && !(state === 'space' && nearestAlt < 400),
  say: (words) => ui.setHint(words, false), wristUp: () => wristMap.map.awake,
  cue: (kind) => (kind === 'pen' || kind === 'stamp' ? homeSounds.play(kind) : kind === 'dm' ? homeSounds.play('message') : audio.playUi?.(kind === 'done' ? 'ui_click' : 'ui_hover')),
  key: () => bodyKey(whereabout()), near: whereabout, foot: () => state === 'walk' && !!walkCtl.planet && !outings.aboard,
  standing() {
    const planet = walkCtl.planet; if (!planet || state !== 'walk') return NEVER;
    const dir = _v.copy(walkCtl.posLocal).normalize(), high = planet.height(dir, planet.fullMaxFreq), dry = !planet.hasLiquid || high > planet.seaLevel + .2, biome = planet.biomeAt?.(dir, high);
    // (the high country goes by the name of rock, and has grass on it well above where that begins)
    const grows = dry && (['grass', 'forest', 'dryland'].includes(biome) || biome === 'rock' && ['lush', 'ocean'].includes(planet.type) && planet.landT(high) < .56 && planet.groundAt(dir).rock < .2);
    const home = universe.catalog.getSystem(HOME_SYSTEM_ID)?.positionCells, { positionCells: from } = universe.system.star; let homeward = false;
    if (home && from && universe.system.star.id !== HOME_SYSTEM_ID) homeward = _v2.set(home[0] - from[0], home[1] - from[1], home[2] - from[2]).normalize().dot(camera.getWorldDirection(_v)) > .985;
    return { grass: grows, falling: falling(skyHere(planet)), night: envDay < .1, low: walkCtl.crouching, still: walkCtl.grounded && walkCtl.hSpeed.length() < .12, up: walkCtl.pitch > .42, homeward, lamp: lampOn() };
  },
  canGo(at) {
    if (!farshore.worlds.body(at.star, at.body)) return false; const here = at.star === universe.system.star.id && whereabout()?.bodyId === at.body;
    return !here || !!placeFor(at);
  },
  go(at) {
    const star = universe.starById(at.star), key = Places.key(at.star, at.body), dir = placeFor(at), kind = dir ? at.kind ?? null : null, here = at.star === universe.system.star.id && whereabout()?.bodyId === at.body; if (!star) return;
    const name = dir && at.named ? at.named[isChinese() ? 0 : 1] : null, label = placeName(kind, name), destination = dir && { kind: 'coordinates', label, place: true, latitude: Math.asin(clamp(dir.y, -1, 1)) * 180 / Math.PI, longitude: Math.atan2(-dir.z, dir.x) * 180 / Math.PI };
    if (dir) wristMap.goal({ key, kind, dir, name }, !here || state === 'space');
    if (here && state !== 'space') return; if (state === 'space') headFor(star, at.body, destination || null); else setPlan({ star, bodyId: at.body, destination: destination || null });
  },
  // at: a job, or null for anywhere at all. exact: this very place, and not another on the same world
  bound(at, exact = false) {
    if (!at) return !!(worldPlaces.goal || voyageNav.goal || flightPlan); const { goal } = voyageNav, key = Places.key(at.star, at.body), dir = exact && placeFor(at);
    // (one bound for a waterfall is sent on to where the water is, a little way off)
    if (dir) { const to = worldPlaces.goalOn(key); return !!to && (at.kind === 'falls' && worldPlaces.goal.kind === 'falls' || to.dot(_v.copy(dir).normalize()) > 1 - 1e-8); }
    return worldPlaces.goal?.key === key || flightPlan?.star.id === at.star && flightPlan.bodyId === at.body
      || !!goal && (goal.star?.id ?? universe.system.star.id) === at.star && (goal.star ? goal.bodyId : goal.body?.bodyId) === at.body;
  },
  opened: () => pageRaised(),
  // (what is opened in its place wants the mouse left free)
  closed(byEscape, then) { boardEscHeld = byEscape && !window.NMS_NOLOCK; void pageLowered(!byEscape && !then); then?.(); },
  file: () => (state === 'hangar' && departure?.atDispatch() ? { label: t('dock.shipFile'), run: () => farshore.close(false, openShipFile) } : null),
  boards: (what) => { departure?.port.stay?.rename(); office.tell({ ...what, to: flightPlan ? latinName(flightPlan.name).toUpperCase() : '' }); },
  // the place one stands at, to be called something
  spot() { const stood = state === 'walk' && wristMap.standing(); return stood ? { key: stood.key, dir: { x: stood.self.x, y: stood.self.y, z: stood.self.z }, world: walkCtl.planet.name } : null; },
}, { surveyor, places: worldPlaces });
for (const race of [boardRace, skiRace, bikeRace]) race?.onPlaced((told) => farshore.placed(told));
for (const race of [boardRace, skiRace, bikeRace]) race?.onFinish((told) => farshore.raced({ ...told, world: walkCtl.planet?.name ?? race.planet?.name ?? '', long: race.course?.long ?? 0 }));

// The cloud save. What another computer has added is read again by everybody who keeps some of it.
function gameChanged(another = false) {
  const coatOf = () => farshore.record.look.ship ?? 'works', was = coatOf();
  surveyor.survey.reload(); worldPlaces.reload(); boardRace?.book.reload(); farshore.reload(another); starMap.rediscover();
  if (shipDressed && coatOf() !== was) wear(ship, coatOf());
}
let begun = false; window.addEventListener('game-user-start', () => { begun = true; }, { once: true });
const account = new Account({ playing: (slot) => begun && slot === saves.active, taken(slot) { if (slot === saves.active) gameChanged(); savesPage?.tell(); } });
const cloudPage = new AccountPage(account, () => savesPage?.tell()); account.start();

// Several games side by side (src/saves.js). Another one can only be taken up on the title.
const keptGames = {
  saves, about: (slot) => outline(saves.of(slot)), picture: (slot) => surveyor.film.last(slot), synced: () => account.on, cloud: cloudPage, full: () => savesPage.open(),
  begin(slot, once = false) { if (slot !== saves.active || once) { saves.use(slot, { once }); gameChanged(true); } document.getElementById('hero-start-btn').click(); },
  drop(slot) { account.drop(slot); void surveyor.film.clear(slot); if (slot === saves.active) gameChanged(true); },
};
var savesPage = new SavesPage(document.getElementById('hero-saves-btn'), keptGames, document.getElementById('hero-start-btn'));
// (whoever was here before the opening was made again is told of it once, and may go and see it in a game of its own)
const openingHint = new OpeningHint(document.getElementById('hero-opening-hint'), keptGames);

let shipDressed = false;
function updateWrist(dt) {
  if (!shipDressed && ship.ext?.group) { shipDressed = true; const { ship: chosen } = farshore.record.look; if (chosen && chosen !== 'works') wear(ship, chosen); }
  camera.updateMatrixWorld();
  wristMap.update(dt);
  const up = wristMap.map.wanted || wristMap.map.active;
  farshore.update(dt);
  followPlan();
  document.body.classList.toggle('wrist-up', up);
  if (nodePipeline.post) nodePipeline.post.hologram = wristMap.map.active && !photoMode.active ? wristMap.map.scene : null;
}

function finishRiftCrossing() {
  const route = riftRoute;
  // Carry the exact camera pose through the opening: position, heading and
  // velocity are mapped, nothing is re-aimed or pulled onto the axis.
  const crossedFromPending = !!route.pendingCrossing;
  route.pendingCrossing = false;
  if (route.heldVelocity) {
    if (nav.vel.lengthSq() < route.heldVelocity.lengthSq()) nav.vel.copy(route.heldVelocity);
    route.heldVelocity = null;
  }
  if (crossedFromPending && riftPortal.profile.shape !== 'sphere') {
    const localBefore = riftPortal.toSourceLocal(nav.pos, _v);
    if (localBefore.z >= 0) {
      _v2.set(0, 0, -1).applyQuaternion(riftOrientation);
      nav.pos.addScaledVector(_v2, localBefore.z + 1);
    }
  }
  riftPortal.mapPosition(nav.pos, _v);
  nav.pos.copy(_v);
  riftPortal.mapPosition(prevNavPos, prevNavPos);
  riftPortal.mapQuaternion(nav.quat, riftAssistQuat);
  nav.quat.copy(riftAssistQuat);
  riftPortal.mapDirection(nav.vel, _v);
  nav.vel.copy(_v);
  if (typeof shipView !== 'undefined' && shipView) {
    if (shipView.prevQuat) {
      riftPortal.mapQuaternion(shipView.prevQuat, riftAssistQuat);
      shipView.prevQuat.copy(riftAssistQuat);
    }
    if (shipView.viewBlend < 1 && shipView.viewBlendFrom) {
      riftPortal.mapDirection(shipView.viewBlendFrom.p, shipView.viewBlendFrom.p);
      riftPortal.mapQuaternion(shipView.viewBlendFrom.q, riftAssistQuat);
      shipView.viewBlendFrom.q.copy(riftAssistQuat);
    }
    if (shipView.shipwalk && !(typeof ship !== 'undefined' && ship?.parkedPosUniv)) {
      riftPortal.mapPosition(shipView.anchorPos, shipView.anchorPos);
      riftPortal.mapQuaternion(shipView.anchorQuat, riftAssistQuat);
      shipView.anchorQuat.copy(riftAssistQuat);
    }
  }
  if (typeof transitAxisWorld !== 'undefined') {
    riftPortal.mapDirection(transitAxisWorld, transitAxisWorld);
  }
  if (typeof pulseEchoes !== 'undefined') {
    for (const echo of pulseEchoes) {
      if (echo?.direction) riftPortal.mapDirection(echo.direction, echo.direction);
    }
  }
  const destination = universe.adoptSystem(riftPreviewSystem);
  riftPreviewSystem = null;
  transferredPreparedDestination = null;
  // The departure system leaves the live universe but stays drawable: it is
  // what the closing fold now shows behind the ship.
  riftBackSystem = universe.fadingSystem;
  universe.fadingSystem = null;
  for (const view of riftBackSystem?.starViews || []) {
    view.group.visible = false;
    view.light.visible = false;
  }
  for (const body of [...(riftBackSystem?.planets || []), ...(riftBackSystem?.compactObjects || [])]) {
    body.group.visible = false;
  }
  for (const group of standaloneSiteGroups(riftBackSystem)) group.visible = false;
  destination.updateCelestial(celestialClock.hours);
  for (const view of destination.starViews) {
    view.group.visible = true;
    view.light.visible = true;
  }
  for (const group of standaloneSiteGroups(destination)) group.visible = true;
  const arrivalBody = destination.bodyById.get(route.arrival.bodyId) || null;
  deferredSystemWarmQueue.length = 0;
  for (const body of [...destination.planets, ...destination.compactObjects]) {
    const visibleAtHandoff = body === arrivalBody;
    body.group.visible = visibleAtHandoff;
    if (!visibleAtHandoff) deferredSystemWarmQueue.push({ system: destination, body });
  }
  systemBuildResumeAt = performance.now() + 1800;
  if (typeof setTimeout === 'function') {
    setTimeout(() => {
      if (universe.system === destination) {
        for (const p of destination.planets || []) p.deferWeatherStream = false;
      }
    }, 2000);
  }
  universe.relativizeSystem(destination, nav.pos);

  // This frame's reference body was resolved before the crossing; hand the
  // frame to the arrival body now so the medium is not rebound to the
  // departure planet and the swapped cloud history survives.
  nearest = typeof arrivalBody?.altitudeAt === 'function' ? arrivalBody : null;
  focusPlanet = nearest;
  spaceCtl.focus = nearest;
  const mainAtmoBody = nearest?.isGasGiant || nearest?.type === 'artificialHabitat'
    ? null : nearest;
  riftPortal.swapSides();
  // The two views trade worlds; the cloud reconstruction goes with them.
  const farPipeline = portalView?.pipeline;
  if (farPipeline) {
    // Trade first: the main view takes the far view's reconstruction of the
    // arrival planet, the far view takes the departure planet's. Binding the
    // media afterwards then finds each cloud pass already on its own planet.
    const backBody = nearestBodyOf(riftBackSystem, riftEntranceUniv, true);
    const farAtmoBody = backBody?.isGasGiant || backBody?.type === 'artificialHabitat'
      ? null : backBody;
    const backCamPos = riftPortal.mapPosition(nav.pos, _v3);
    nodePipeline.cloudPass?.exchangeTemporalState(farPipeline.cloudPass);
    for (const cp of [nodePipeline.cloudPass, farPipeline.cloudPass]) {
      if (!cp?.target?.textures) continue;
      const ru = cp.resolveMaterial?.uniforms;
      if (ru) {
        if (ru.tCurrent) ru.tCurrent.value = cp.target.textures[0];
        if (ru.tCurrentAux) ru.tCurrentAux.value = cp.target.textures[1];
      }
      const cu = cp.compositeMaterial?.uniforms;
      if (cu) {
        if (cu.tCloudAux) cu.tCloudAux.value = cp.target.textures[1];
        if (cu.tShaft) cu.tShaft.value = cp.target.textures[2];
      }
    }
    nodePipeline.setActiveAtmosphere(mainAtmoBody, nav.pos);
    farPipeline.setActiveAtmosphere(farAtmoBody, backCamPos);
  } else {
    nodePipeline.setActiveAtmosphere?.(mainAtmoBody, nav.pos);
  }
  // Reset frame correspondence across the fold jump
  // without calling invalidateTemporalHistory(), which would wipe the
  // swapped LiteCloudPass temporal history.
  nodePipeline.frameState?.invalidate?.('rift-handoff');
  if (!farPipeline?.cloudPass) nodePipeline.cloudPass?.resetHistory?.();
  riftSpill.copy(riftBackSystem?.starViews?.[0]?.light?.color || new THREE.Color(1, 1, 1));
  route.arrived = true;
  route.closeAt = clock.elapsedTime + (riftPortal.profile.persistent ? Infinity : 0.65);
  if (typeof emitFoldNav === 'function') emitFoldNav('clear', '');
  audio.cue('rift-close');
  setState('space');
  ui.showArrival(arrivalBody?.name || destination.name, destination.name, () => t('arrival.rift'));
}

function riftThresholdCrossing(portal, prev, curr) {
  if (portal.isOpen) return portal.crossing(prev, curr);
  if (portal.profile.shape !== 'plane') return -1;
  const a = portal.toSourceLocal(prev, _v2);
  const b = portal.toSourceLocal(curr, _v3);
  if (a.z <= 0 || Math.sign(a.z) === Math.sign(b.z) || a.z === b.z) return -1;
  const t = a.z / (a.z - b.z);
  const x = (a.x + (b.x - a.x) * t) / Math.max(portal.halfWidth, 1e-3);
  const y = (a.y + (b.y - a.y) * t) / Math.max(portal.halfHeight, 1e-3);
  const inside = Math.hypot(x, y) <= portal.contour(Math.atan2(y, x)) * 0.985;
  return inside ? t : -1;
}

function updateRiftRoute(dt) {
  if (!riftRoute) return;
  if (!riftRoute.arrived) {
    if (riftRoute.farDrawFailures >= 3) {
      cancelRiftRoute(() => t('rift.noView'));
      return;
    }
    if (!riftRoute.openStarted && typeof startRiftOpening === 'function') {
      if (typeof emitFoldNav === 'function') emitFoldNav('sync', riftRoute.label || '');
      startRiftOpening();
    }
    syncRiftDestination();
    if (riftFarBodyId && riftPreviewSystem?.built && !riftPreviewSystem.bodyById.has(riftFarBodyId)) {
      cancelRiftRoute(() => t('rift.noTarget'));
      return;
    }
    if (riftFarWarmState === 'compiling') {
      const record = riftRoute.farPrograms;
      riftFarWarmState = record?.token === riftFarWarmToken ? record.state : 'idle';
    }
    if (riftFarWarmState === 'idle' && riftDestinationPreparationReady()
        && (!riftFarBodyId || riftPreviewSystem?.bodyById.has(riftFarBodyId))
        && typeof prewarmRiftFarView === 'function') {
      void prewarmRiftFarView(riftRoute, riftPreviewSystem);
    }
  }
  // Hold at the drawn glowing seam if the first far-view frame has not rendered
  // yet, so the opening never tears into a black aperture.
  let portalDt = dt;
  if (riftPortal.phase === 'opening' && !riftPreviewReady) {
    const seamCap = riftPortal.profile.openSeconds * (riftPortal.profile.seamFraction * 0.95);
    if (riftPortal.clock >= seamCap) portalDt = 0;
    else portalDt = Math.min(dt, Math.max(0, seamCap - riftPortal.clock));
  }
  const wasSlit = riftPortal.phase === 'opening' && riftPortal.openness < .04;
  riftPortal.update(portalDt, clock.elapsedTime);
  if (wasSlit && riftPortal.openness >= .04) audio.cue('rift-tear');
  if (!riftRoute.arrived) {
    // Keep the lane anchored in world/reference space from click onwards.
    riftPortal.setFrames(riftEntranceUniv, riftOrientation, riftTargetUniv, riftRoute.arrival.quat);
    const readyToCross = riftPortal.isOpen && riftPreviewReady;
    if (!riftRoute.anchorLocked) {
      if (!readyToCross) {
        const activity = riftPreviewReady ? 'rift.opening'
          : riftFarWarmState === 'compiling' ? 'rift.linking' : 'rift.syncing';
        ui.setFoldActivity?.(() => t('rift.steadying', { activity: t(activity) }));
      }
      if (readyToCross) {
        riftRoute.anchorLocked = true;
        if (typeof emitFoldNav === 'function') emitFoldNav('open', riftRoute.label || '');
        ui.endTravel?.();
        if (state === 'space' && !paused) {
          spaceCtl.enabled = true;
          ui.setCrosshair?.(true);
        }
      }
    }
    const crossingT = typeof riftThresholdCrossing === 'function'
      ? riftThresholdCrossing(riftPortal, prevNavPos, nav.pos)
      : riftPortal.crossing(prevNavPos, nav.pos);
    if (crossingT >= 0) {
      if (readyToCross) {
        finishRiftCrossing();
        return;
      }
      // Support immediate forward input during load: save momentum and hold
      // just on the near side of the anchored portal so crossing cannot miss.
      if (!riftRoute.heldVelocity) riftRoute.heldVelocity = nav.vel.clone();
      else if (nav.vel.lengthSq() > riftRoute.heldVelocity.lengthSq()) riftRoute.heldVelocity.copy(nav.vel);
      riftRoute.pendingCrossing = true;
      _v.lerpVectors(prevNavPos, nav.pos, Math.max(0, crossingT * 0.98));
      nav.pos.copy(_v);
      const holdLocal = riftPortal.toSourceLocal(nav.pos, _v2);
      if (holdLocal.z < 1) {
        _v3.set(0, 0, 1).applyQuaternion(riftOrientation);
        nav.pos.addScaledVector(_v3, 1 - holdLocal.z);
      }
      nav.vel.set(0, 0, 0);
      const heading = riftRoute.label;
      ui.setHint(() => t('rift.crossing', { name: localName(heading) }), true);
    } else if (riftRoute.pendingCrossing) {
      const loc = riftPortal.locate(nav.pos);
      if (loc.radial > .985 || loc.z > Math.max(50, riftRoute.reach * 0.05)) {
        riftRoute.pendingCrossing = false;
        riftRoute.heldVelocity = null;
      } else if (readyToCross) {
        finishRiftCrossing();
        return;
      } else if (loc.z < 1) {
        _v3.set(0, 0, 1).applyQuaternion(riftOrientation);
        nav.pos.addScaledVector(_v3, 1 - loc.z);
        nav.vel.set(0, 0, 0);
      }
    } else if (riftPortal.shape === 'plane' && riftPortal.locate(nav.pos).z < -.75 * riftRoute.reach) {
      // A pilot who went around the opening and kept flying has left it behind.
      cancelRiftRoute(() => t('rift.left'));
    }
  } else if (clock.elapsedTime >= riftRoute.closeAt && riftPortal.isOpen) {
    riftPortal.beginClosing();
  } else if (!riftPortal.isVisible) {
    // The fold has healed: the departure world is no longer visible anywhere.
    retiredRiftSystem = riftBackSystem;
    riftBackSystem = null;
    nodePipeline.portalComposite.enabled = false;
    nodePipeline.portalComposite.uniforms.tPortal.value = null;
    portalView?.pipeline?.setActiveAtmosphere?.(null, nav.pos);
    portalView?.release?.();
    riftFarWarmState = 'idle';
    riftRoute = null;
    if (typeof emitFoldNav === 'function') emitFoldNav('clear', '');
  }
}


// A system built out of sight becomes the live one. Only `reveal` shows at once, if given.
function adoptPreparedSystem(system, reveal = null) {
  for (const view of system.starViews) view.group.visible = view.light.visible = true;
  for (const group of standaloneSiteGroups(system)) group.visible = true;
  deferredSystemWarmQueue.length = 0;
  for (const body of [...system.planets, ...system.compactObjects]) {
    body.group.visible = !reveal || body === reveal;
    if (!body.group.visible) deferredSystemWarmQueue.push({ system, body });
  }
  const destination = universe.adoptSystem(system);
  transferredPreparedDestination = null;
  // Keeping the departure system as Universe.fadingSystem would change the
  // active light count and force every destination PBR program to compile a
  // combined-light variant on this frame. Park it and dispose it later.
  retiredRiftSystem = universe.fadingSystem;
  universe.fadingSystem = null;
  for (const view of retiredRiftSystem?.starViews || []) view.group.visible = view.light.visible = false;
  for (const body of [...(retiredRiftSystem?.planets || []), ...(retiredRiftSystem?.compactObjects || [])]) body.group.visible = false;
  for (const group of standaloneSiteGroups(retiredRiftSystem)) group.visible = false;
  return destination;
}

// The shortcut of the tools and of an old save: into another system without the
// flight. Players go there by voyage, see setFarCourse.
function warpTo(star, preferBodyId = null, preparedSystem = null, preparedArrival = null, resumeSave = null) {
  if (state !== 'space') return;
  cancelPulseBurst();
  setState('warp');
  universe.galacticSky?.prepare(star);
  warpRevealBody = null;
  warpRevealCameraOffset = null;
  warpRevealActive = false;
  focusPlanet = null;
  spaceCtl.focus = null;
  const startPos = nav.pos.clone();
  const startQuat = nav.quat.clone();
  // Safe stellar arrival point; replaced by the hero body once the
  // destination system exists.
  const arriveDir = startPos.clone().sub(star.pos).normalize();
  const starArrivalDistance = Math.max(star.radius * 72, 1.4e9);
  const endPos = star.pos.clone().addScaledVector(arriveDir, starArrivalDistance);
  const lookTarget = star.pos.clone();
  const approachDir = arriveDir.clone();
  let approachDistance = starArrivalDistance * 14;
  const plan = warpPlan(startPos.distanceTo(endPos));
  const departDir = star.pos.clone().sub(startPos).normalize();
  const departQuat = lookQuatAt(startPos, star.pos, new THREE.Quaternion());
  // The spool covers real distance (nearby bodies visibly fall behind), but
  // never far enough to run into one.
  let spoolDistance = 6e6;
  for (const body of universe.planets()) {
    const toBody = body.posUniv.clone().sub(startPos);
    const along = toBody.dot(departDir);
    if (along <= 0) continue;
    const miss = toBody.addScaledVector(departDir, -along).length();
    const clearRadius = body.R + Math.max(body.atmoHeight || 0, body.hAmp || 0) * 1.5;
    if (miss < clearRadius * 1.2) {
      spoolDistance = Math.min(spoolDistance, Math.max(0, along - clearRadius * 1.3) * 0.5);
    }
  }
  // The tunnel's light drifts from the departure star's colour to the
  // destination star's colour.
  const departColor = universe.system?.star?.color || star.color;
  if (departColor) transitColorA.copy(departColor).lerp(TRANSIT_COOL, 0.25);
  if (star.color) transitColorB.copy(star.color).lerp(TRANSIT_COOL, 0.25);
  warpTransit = { t: 0, plan };
  nav.vel.set(0, 0, 0);
  audio.cue('warp-spool');
  let swapped = false;
  let enterCued = false;
  let exitCued = false;
  let arrivalPlanetName = null;
  let arrivalSystem = null, arrivalSpec = null;

  const swapDestination = () => {
    swapped = true;
    warpTransit.swapped = true;
    let destination;
    if (preparedSystem?.star.id === star.id) {
      destination = adoptPreparedSystem(preparedSystem, preparedSystem.bodyById.get(preferBodyId));
      preparedSystem = null;
    } else {
      destination = universe.setSystem(star, true, { fadeInPlanets: false, deferRoots: true });
    }
    // The queued launch prepares this body. Direct debugging jumps can
    // bypass the queue, so build just the missing target in that case.
    if (preferBodyId && !destination.bodyById.has(preferBodyId) && typeof destination.buildBody === 'function') {
      destination.buildBody(preferBodyId, { deferRoots: true });
    } else {
      for (let guard = 0; preferBodyId && !destination.bodyById.has(preferBodyId) && !destination.built && guard < 64; guard++) {
        destination.buildNext();
      }
    }
    const hero = preferBodyId ? destination._specs.find(spec => spec.bodyId === preferBodyId) : null;
    if (hero) {
      const heroPos = destination.frames.get(hero.bodyId).position;
      warpRevealBody = destination.bodyById.get(hero.bodyId) || null;
      // Also cover an unprepared target, e.g. a moon with a giant parent
      // or departure from a system with no giant to compile against.
      if (warpRevealBody?.isGasGiant && nodePipeline.world) {
        prepareExterior(prepareGiantVolume(warpRevealBody));
      }
      approachDir.copy(preparedArrival?.bodyId === hero.bodyId
        ? preparedArrival.entry.clone().sub(preparedArrival.center).normalize()
        : startPos.clone().sub(heroPos).normalize());
      arrivalSystem = destination;
      arrivalSpec = hero;
      let arrivalDistance = blackHoleArrivalDistance(hero);
      if (hero.type !== 'blackHole') {
        const light = destination.sunDirFrom(heroPos, new THREE.Vector3());
        const lead = (plan.total - plan.swapAt) * celestialClock.scale / 3600;
        const offset = revealOffset(warpRevealBody, approachDir, light, arrivalDistance,
          approachObstacles(destination, hero, lead), BASE_FOV + shipView.fovOffset(), camera.aspect);
        arrivalDistance = offset.length();
        approachDir.copy(offset).normalize();
      }
      warpRevealCameraOffset = approachDir.clone().multiplyScalar(arrivalDistance);
      // The silhouette should already be legible through the first opening.
      // A shorter run-in also spreads its apparent growth across the exit.
      approachDistance = arrivalDistance * (hero.type === 'blackHole' ? 7 : 9);
      arrivalPlanetName = hero.name;
    }
    // The camera pose jumps across the galaxy while the tunnel is opaque;
    // temporal history from the departure frame must not be reprojected.
    nodePipeline.invalidateTemporalHistory?.('warp-handoff');
  };

  addTween(plan.total, (k) => {
    const t = k * plan.total;
    warpTransit.t = t;
    if (preparedSystem && preferBodyId && !preparedSystem.bodyById.has(preferBodyId)
        && !preparedSystem.built) {
      const beforeIds = new Set(preparedSystem.bodyById.keys());
      if (typeof preparedSystem.buildBody === 'function') {
        preparedSystem.buildBody(preferBodyId, { deferRoots: true });
      } else {
        preparedSystem.buildNext();
      }
      for (const group of standaloneSiteGroups(preparedSystem)) group.visible = false;
      for (const builtBody of [...preparedSystem.planets, ...preparedSystem.compactObjects]) {
        if (!beforeIds.has(builtBody.bodyId)) {
          builtBody.group.visible = false;
          builtBody.deferWeatherStream = true;
          primePreparedBodyTextures(builtBody, preparedSystem);
        }
      }
    }
    if (!enterCued && t >= plan.entryStart + 0.6) {
      enterCued = true;
      audio.cue('warp-enter');
      // A cross-system save has no prepared destination. WebGPU shares
      // both weather pipelines across giants, so a local one can supply
      // their layout under the tunnel without loading the other system.
      if (nodePipeline.world && preferBodyId) {
        const giant = preparedSystem?.bodyById.get(preferBodyId)
          ?? (resumeSave?.mode === 'giant' && universe.planets().find(p => p.isGasGiant));
        if (giant?.isGasGiant) prepareExterior(prepareGiantVolume(giant));
      }
    }
    if (t < plan.swapAt) {
      nav.quat.copy(startQuat).slerp(departQuat, smoothstep(0.05, 1.5, t));
      nav.pos.copy(startPos).addScaledVector(departDir, spoolDistance * warpDepartureTravel(t, plan));
      return;
    }
    const handoffFrame = !swapped;
    if (handoffFrame) swapDestination();
    if (arrivalSpec) {
      const heroPos = arrivalSystem.frames.get(arrivalSpec.bodyId).position;
      lookTarget.copy(heroPos);
      endPos.copy(heroPos).add(warpRevealCameraOffset);
    }
    nav.pos.copy(endPos).addScaledVector(approachDir, approachDistance * warpApproachRemaining(t, plan));
    lookQuatAt(nav.pos, lookTarget, nav.quat);
    // The stellar handoff changes the navigation basis instantaneously.
    // The cockpit differentiates successive quaternions for head inertia.
    if (handoffFrame) shipView.prevQuat.copy(nav.quat);
    // The destination's medium and ocean come alive inside the opaque tunnel,
    // well before the exit opens, so nothing pops while the planet grows.
    if (t >= plan.swapAt + 0.6 && warpRevealBody) warpRevealActive = true;
    if (!exitCued && t >= plan.exitStart - 0.2) {
      exitCued = true;
      audio.cue('warp-exit');
    }
  }, () => {
    warpTransit = null;
    warpIntensity = 0;
    camera.fov = BASE_FOV + shipView.fovOffset();
    camera.updateProjectionMatrix();
    let arrivalDisplayName = universe.system.name;
    if (arrivalSpec?.type === 'blackHole') {
      const blackHole = universe.system.bodyById.get(arrivalSpec.bodyId);
      if (blackHole) {
        approachBlackHole(blackHole);
        arrivalDisplayName = blackHole.name;
      }
    } else if (arrivalPlanetName) {
      const arrivalPlanet = universe.system.bodyById.get(arrivalSpec.bodyId);
      if (arrivalPlanet) {
        // Already facing it: the approach ran along this exact line.
        focusPlanet = arrivalPlanet;
        spaceCtl.focus = arrivalPlanet;
        arrivalDisplayName = arrivalPlanet.name;
      }
    } else {
      const entered = universe.system.name;
      ui.setHint(() => t('arrival.systemEntry', { name: localName(entered) }), true);
    }
    // Never complete unrelated bodies in this callback: constructors and their
    // root terrain meshes are synchronous and would hitch the first free frame.
    setState('space');
    // Water is withheld only while the transit owns the reveal.
    warpRevealBody?.waterLod?.setVisible(true);
    warpRevealBody = null;
    warpRevealCameraOffset = null;
    warpRevealActive = false;
    systemBuildResumeAt = performance.now() + 4500;
    const arrivedSys = universe.system;
    if (typeof setTimeout === 'function') {
      setTimeout(() => {
        if (universe.system === arrivedSys) {
          for (const p of arrivedSys?.planets || []) p.deferWeatherStream = false;
        }
      }, 4200);
    }
    ui.showArrival(arrivalDisplayName, universe.system.name, () => t('arrival.warp'));
    // Wait until the warp tween has released its camera and timeline.
    if (resumeSave) queueMicrotask(() => resumeBody(resumeSave));
    else if (preparedArrival?.destination && arrivalSpec) {
      const planet = arrivedSys.bodyById.get(arrivalSpec.bodyId);
      queueMicrotask(() => {
        if (planet && arrivedSys === universe.system && state === 'space') {
          setCourse({ body: planet, destination: preparedArrival.destination }, true);
        }
      });
    }
  }, {
    // Continue advecting fog and lighting at cruise until the first destination
    // frame is ready. Release from this same timeline instant on the next tick.
    timeLimit: () => preparedSystem && transferredPreparedDestination?.system === preparedSystem && !warpLaunchReady()
      ? plan.swapAt - .01 : Infinity,
  });
}

// Drop every transit in flight (new universe, debug relocation).
// Debug relocations and resets abandon every transit in flight: timelines,
// cinematic UI, lens and an open fold.
function abortTransits() {
  resetTransitState();
  ui.endTravel();
  camera.fov = BASE_FOV + shipView.fovOffset();
  camera.updateProjectionMatrix();
  if (riftRoute) {
    disposeRiftPreview();
    if (riftBackSystem) { riftBackSystem.dispose(); riftBackSystem = null; }
    riftRoute = null;
    riftPortal.phase = 'closed';
    riftPortal.open = { x: 0, y: 0, tension: 0, flash: 0 };
    nodePipeline.portalComposite.enabled = false;
    nodePipeline.portalComposite.uniforms.tPortal.value = null;
    portalView?.pipeline?.setActiveAtmosphere?.(null, nav.pos);
    portalView?.release?.();
    riftFarWarmToken++;
    riftFarWarmState = 'idle';
  }
  emitFoldNav('clear', '');
  if (state === 'warp') setState('space');
}

function transitHoldsQuality() {
  return !!(warpTransit || pulseBurst || pulseEchoes.length || riftRoute || transitHold || state === 'warp');
}

function resetTransitState() {
  if (pulseBurst?.charging) audio.pulseCharge?.(-1);
  pulseBurst = null;
  pulseEchoes.length = 0;
  pulseActive = false;
  warpTransit = null;
  warpIntensity = 0;
  warpRevealBody?.waterLod?.setVisible(true);
  warpRevealBody = null;
  warpRevealCameraOffset = null;
  warpRevealActive = false;
}

function newUniverse(seed) {
  resetTransitState();
  if (!WORLD_LAB) return false;
  const requestedSeed = String(seed || '').trim();
  SEED = requestedSeed || (makeWord(Math.random, 2, 3).toUpperCase() + '-' + ((Math.random() * 999) | 0));
  const url = new URL(location.href);
  url.searchParams.set('seed', SEED);
  history.replaceState(null, '', url);
  if (walkCtl.active) walkCtl.exit();
  if (document.pointerLockElement) document.exitPointerLock();
  tweens.length = 0;
  clearPendingRoute(false);
  ui.endTravel();
  riftPortalAmbient.visible = false;
  disposeRiftPreview();
  riftRoute = null;
  riftPortal.phase = 'closed';
  riftPortal.open = { x: 0, y: 0, tension: 0, flash: 0 };
  nodePipeline.portalComposite.enabled = false;
  nodePipeline.portalComposite.uniforms.tPortal.value = null;
  portalView?.pipeline?.setActiveAtmosphere?.(null, nav.pos);
  portalView?.release?.();
  riftFarWarmToken++;
  riftFarWarmState = 'idle';
  emitFoldNav('clear', '');
  if (riftBackSystem) { riftBackSystem.dispose(); riftBackSystem = null; }
  scatter.clear();
  universe.dispose();
  ship.parkedPlanet = null;
  ship.parkedLocal = null;
  ship.parkedPosUniv = null;
  celestialClock.save();
  celestialClock = new CelestialClock(SEED, {
    initialHours: Number.isFinite(fixedTime) ? fixedTime : null,
    persist: !Number.isFinite(fixedTime),
    frozen: FREEZE,
  });
  universe = createUniverse(SEED);
  universe.timeHours = celestialClock.hours;
  universe.system.updateCelestial(celestialClock.hours);
  sceneRadiance.setUniverse(universe);
  ship.setSpaceEnvironment(sceneRadiance.spaceEnvironment);
  wireUniverse(universe);
  focusPlanet = null;
  spaceCtl.focus = null;
  warpIntensity = 0;
  camera.fov = BASE_FOV;
  camera.updateProjectionMatrix();
  setState('space');
  spawn();
  return SEED;
}

// ---- spawn --------------------------------------------------------------------
const homePortWarmKeys = new WeakMap();
const exteriorWarmups = new WeakMap();
// Keep the first interactive frames clear of background compilation.
let exteriorGraceFrames = 12;

const stagedMeshes = new WeakSet();
const preparedGiantSystems = new WeakSet();
function stageStaticMesh(world, root, budget) {
  if (!root || stagedMeshes.has(root)) return true;
  try {
    if (world.stageStaticGeometry(root, budget)) stagedMeshes.add(root);
  } catch (error) {
    stagedMeshes.add(root);
    console.warn('Static resource staging failed', error);
  }
  return false;
}

// ARGALI and its hoist are fetched on the way down, and are on the card before anybody calls them.
function stageRover(world, budget) {
  if (!motorPool) return true;
  if (!motorPool.ready) { motorPool.load(); return true; }
  for (const root of [motorPool.car.root, motorPool.hoist.root]) {
    if (!prepareExterior(root) || !stageStaticMesh(world, root, budget)) return false;
  }
  return true;
}

function prepareExterior(root) {
  const warm = exteriorWarmups.get(root);
  if (warm) return !warm.pending;
  const state = { pending: true, done: false };
  exteriorWarmups.set(root, state);
  nodePipeline.prepare(() => nodePipeline.prewarm(root, camera, { programsOnly: true }))
    .catch(error => {
      state.done = true;
      console.warn('Exterior prewarm failed', error);
    })
    .finally(() => { state.pending = false; });
  return false;
}

// Only speculate after a playable frame. Process at most one resource
// layer at a time, yielding to terrain, water and plant uploads.
function stageApproachResources(ports, world, planet, alt) {
  const budget = Math.min(1024 * 1024, 4 * 1024 * 1024 - world.uploadBytes);
  if (budget < 4) return;
  // An explicit course gives us several seconds before the yard comes into
  // view. Use that time for its static buffers, including the sealed hall.
  // Waiting for visible meshes would upload the whole deck as the door opens.
  const inbound = spaceCtl.voyage?.goal.port;
  if (inbound) {
    const port = inbound;
    if (port.disposed) return;
    wakeBerth(port);
    // Taking the carriage from chase view also reveals the cabin and pilot
    // for the first time on a cold approach. Stage their bind poses too.
    for (const root of [port.structure?.root, port.services?.root, port.hall,
      ship.group, surfaceGameplay.fpBody?.root]) {
      if (!root || stagedMeshes.has(root)) continue;
      if (prepareExterior(root)) stageStaticMesh(world, root, budget);
      return;
    }
    return;
  }
  for (const port of ports) {
    if (port.disposed || !port.group.visible) continue;
    const range = nav.pos.distanceTo(port.posUniv);
    if (state === 'walk') restBerth(port, world, stagedMeshes, range);
    else if (state === 'space' && range < 2250000 &&
        wakeBerth(port, root => stageStaticMesh(world, root, budget))) return;
  }
  // Compile the shared disk before it fills the view, even if the player
  // is facing away. Allow the fastest approach time to prepare the volume
  // without holding up a visible ring while its pipeline is compiling.
  if (inFlight() && planet?.isGasGiant && !exteriorWarmups.has(planet.mesh)) {
    prepareExterior(planet.mesh);
    return;
  }
  // A moon can stay nearest well into the giant's visible range. First
  // sight only builds the current lighting variant. Warm both before
  // proximity or a cockpit change can replace it mid-dive.
  if (inFlight() && universe.system) for (const body of universe.system.planets) {
    if (!body.isGasGiant || !body.group.visible) continue;
    if (body.volume?.visible) {
      if (!exteriorWarmups.has(body.volume)) {
        prepareExterior(body.volume);
        return;
      }
      continue;
    }
    const radial = giantRadial.subVectors(nav.pos, body.posUniv);
    const distance = radial.length();
    const closing = -radial.dot(spaceCtl.travelVelocity) / Math.max(1, distance);
    if (distance - body.R >= giantApproachRange(body.R, closing)) continue;
    const volume = prepareGiantVolume(body);
    if (prepareExterior(volume) && !stageStaticMesh(world, volume, budget)) return;
  }
  if (inFlight() && ringEncounter.glow.mesh) prepareExterior(ringEncounter.glow.mesh);
  if (inFlight()) prepareExterior(cannon.prepare());
  const ringed = inFlight() && universe.system?.planets.find(body => body.ring?.debris.mesh.visible);
  if (ringed && ringed.ring.debris.stageApproach(prepareExterior,
      part => stageStaticMesh(world, part, budget))) return;
  const cloud = nodePipeline.post?.cloud;
  if (inFlight() && alt < 160000 && cloud?.enabled && cloud.activePlanet === planet
      && cloud.volume?.stageGrid()) return;
  for (const port of ports) {
    const root = port.structure?.root;
    if (!root?.visible || !port.group.visible || port.disposed) continue;
    const warm = exteriorWarmups.get(root);
    if (warm?.done || warm?.pending) continue;
    // Avoid allocating an off-world shell when flying over the opposite
    // hemisphere. This is a prefetch hint only, never a visibility test.
    const p = port.planet;
    const horizon = Math.sqrt(Math.max(0, nav.pos.distanceToSquared(p.posUniv) - p.R ** 2));
    const reach = 2 * (port.reach || 54000);
    const orbital = Math.sqrt(Math.max(0, (p.R + port.site.altitude + reach) ** 2 - p.R ** 2));
    if (nav.pos.distanceTo(port.posUniv) > horizon + orbital + reach) continue;
    if (!warm) prepareExterior(root);
    else {
      try {
        warm.done = world.stageStaticGeometry(root, budget);
      } catch (error) {
        warm.done = true;
        console.warn('Exterior staging failed', error);
      }
    }
    return;
  }
  if (planet && !planet.isGasGiant && planet.landable !== false && alt < 320000 && inFlight()) {
    // The survey suit and the active weapon have immutable bind-pose
    // geometry. Prepare only the sections used on first exit.
    const suit = surfaceGameplay.fpBody;
    if ((suit?.loaded && !stageStaticMesh(world, suit.root, budget))
        || !stageStaticMesh(world, surfaceWeapons.models[surfaceWeapons.index]?.group, budget)
        || !stageStaticMesh(world, surveyUnits.fleet && surveyUnits.root, budget)
        || !stageRover(world, budget)) return;
  }
  // With the immediate approach clear, compile one representative of
  // the system's shared weather program. No texture or mesh uploads here.
  const system = universe.system;
  if (inFlight() && system?.built && !preparedGiantSystems.has(system)) {
    preparedGiantSystems.add(system);
    const giant = system.planets.find(body => body.isGasGiant);
    if (giant) prepareExterior(giant.mesh);
  }
}

// The clouds of a giant are worked out once, about a second of the card's time spread over
// the frames before it is near. Until then its bands stand in for them.
function tendGiants(seconds) {
  const device = renderer.backend?.device;
  if (!device || !nodePipeline.world) return;
  const goal = spaceCtl.voyage?.goal, bound = goal?.body ?? goal?.far?.bodyById.get(goal.bodyId) ?? (state === 'warp' ? warpRevealBody : null);
  const giants = universe.planets().filter((body) => body.isGasGiant);
  if (bound?.isGasGiant && !giants.includes(bound)) giants.push(bound);
  if (!giants.length) return;
  const covered = !loadingCleared || paused || state === 'warp';
  const steps = covered ? 10 : seconds > .024 ? 1 : nearest?.isGasGiant && !nearest.atlas && nearestAlt < 6 * nearest.R ? 4 : 2;
  giantAtlas(device).tend(giants, nav.pos, bound, steps, QUALITY_PROFILE.id === 'performance' ? SMALL : undefined);
}

// The opening ends in the hall, at a cut. What the first picture of it needs goes over to
// the card on the way there, a little in every frame.
// Going out: the outside of the port is on the card before the doors show it.
function stageOutside(world, port) {
  const budget = Math.min(1024 * 1024, 4 * 1024 * 1024 - world.uploadBytes);
  if (budget < 4) return;
  for (const root of [port.structure?.root, port.services?.root]) {
    if (!root || stagedMeshes.has(root)) continue;
    if (prepareExterior(root)) stageStaticMesh(world, root, budget);
    return;
  }
}

function stageHall(world, port) {
  const budget = Math.min(2 * 1024 * 1024, 4 * 1024 * 1024 - world.uploadBytes);
  if (budget < 4) return;
  for (const root of [port.stay?.ring, port.hall, port.services?.root, port.structure?.root, ship.group]) {
    if (!stageStaticMesh(world, root, budget)) return;
  }
}

function prewarmHomePort(port) {
  if (!port?.group || !nodePipeline.prewarm) return;
  const key = [
    Boolean(port.structure),
    Boolean(port.services),
    Boolean(port.hall),
    Boolean(port.districts),
    Boolean(nodePipeline.fsrEnabled),
    Boolean(nodePipeline.indirectLight?.enabled),
  ].join('|');
  if (homePortWarmKeys.get(port) === key) return;
  homePortWarmKeys.set(port, key);
  nodePipeline.prepare(() => nodePipeline.prewarm(port.group, camera))
    .catch((error) => {
      if (homePortWarmKeys.get(port) === key) homePortWarmKeys.delete(port);
      console.warn('Home port prewarm failed', error);
    });
}

// Out of the port at once, by no door: for what sets one down somewhere else.
function quitPort() {
  if (!departure) return;
  departure.port.aperture = 0; departure.port.padZ = null;
  shipView.stationRampLimit = null; ship.gearOffsets = [0, 0, 0]; departure = null;
}

// ---- the cabin in the ring, and the lift between it and A01 (src/station/home.js) ----------
let homeNight = null, homeCame = false;
const opening = new Opening({
  waking, sounds: homeSounds, ready: () => loadingCleared && !arrival && !paused, cut: () => nodePipeline.invalidateTemporalHistory('woken'),
  cloak(hidden) { if (hidden) ui.beginTravel(); else if (document.body.classList.contains('travel-cinematic')) ui.endTravel(); },
  lines: () => { const { name } = departure.port.planet; return { name: localName(name).replace(/(?<=..)星$/, ''), latin: latinName(name).toUpperCase(), place: t('home.where') }; },
});
/** In bed, at the start of a game. */
function wakeUp(stay, first = firstMorning(farshore.forum)) { stay.first = first; if (first) openingHint.seen(); homeCame = false; opening.start(stay, departure, first); }
function openHome(port) {
  // (&home=0: straight to the stores, for whoever tests the deck)
  return port.homeReady ??= (port.rooms && port.bay.id === 'A01' && qs.get('home') !== '0' ? homeStay(port, {
    sound(kind) { homeSounds.play(kind); if (kind === 'cabin-open') farshore.forum.hasten('hello-survey', 'hello-name'); },
    seated: () => farshore.forum.hasten('hello-name'), busy: () => wristMap.map.awake || screenUp(),
    awake: () => loadingCleared, changed: () => nodePipeline.invalidateTemporalHistory('lift'), sleep: sleepAtHome, photos: () => surveyor.film.list(), plate: () => ({ name: farshore.forum.name === '2291' ? '' : farshore.forum.name, english: !isChinese() }),
    left() { nodePipeline.invalidateTemporalHistory('lift'); if (!homeCame) { homeCame = true; showBerth(departure.port); } },
  }) : Promise.resolve(null)).then((stay) => { if (stay) prewarmHome(stay); return stay; }, (error) => { console.warn('The living ring is not to be had', error); return null; }).then((stay) => { port.homeCame = true; return stay; });
}
function prewarmHome(stay) {
  if (!nodePipeline.prewarm) return; const was = [stay.ring.visible, stay.home.root.visible]; stay.ring.visible = stay.home.root.visible = true;
  nodePipeline.prepare(() => nodePipeline.prewarm(stay.ring, camera))?.catch?.((error) => console.warn('Home prewarm failed', error)); [stay.ring.visible, stay.home.root.visible] = was;
}
function showBerth({ site, bay, planet }) {
  ui.showLocation({ title: () => localName(site.name), sub: () => t('berth.sub', { bay: bay.id, planet: localName(planet?.name || ''), system: localName(universe.system?.name || '') }) });
}
// A night's sleep: the sky goes on, and what is written meanwhile is there in the morning.
function sleepAtHome() {
  if (homeNight || !departure?.stay) return; homeNight = { at: performance.now(), stage: 'dark' }; ui.fadeTo(1, '#000', 1100);
}
function updateHome(dt) {
  const stay = departure?.port.stay ?? null, inside = state === 'hangar' && !!stay?.inside;
  if (ship.homeHidden !== !!stay?.away) { ship.homeHidden = !!stay?.away; ship.debugHidden = ship.homeHidden; }
  homeSounds.update(paused || !inside ? 0 : stay.bed ? .8 : 1, { shut: inside ? 1 - stay.doors.cabin * .7 : 1, speed: inside ? stay.speed : 0 }); opening.update(dt);
  if (!homeNight) return; const over = performance.now() - homeNight.at;
  if (homeNight.stage === 'dark' && over > 1250) {
    if (stay?.inside) { celestialClock.set(celestialClock.hours + 8); stay.liedown(departure, { night: .8, slept: 8 }); nodePipeline.invalidateTemporalHistory('slept'); }
    homeNight = { at: performance.now(), stage: 'waking' };
  } else if (homeNight.stage === 'waking' && over > 500) { ui.fadeTo(0, '#000', 1500); homeNight = null; }
}

function startDeparture(port) {
  clearFlightInput();
  nav.vel.set(0, 0, 0);
  departure=new Departure(port,ship,shipView,nav);
  departure.walk(0,keys);
  setState('hangar');
  universe.updateRelative(nav.pos);
  nodePipeline.invalidateTemporalHistory('station-entry');
  prewarmHomePort(port);
  // Behind the closed airlock, in case the start-up pass ran out of time.
  nodePipeline.prepare(prewarmAboard)?.catch?.((error) => console.warn('aboard prewarm failed', error));
}

function frameArrival() {
  // (the cabin is waited for in the dark, but not for ever)
  if (arrival.shot === 'threshold' && !arrival.port.homeCame && (arrival.waited = (arrival.waited ?? performance.now())) > performance.now() - 15000) {
    openHome(arrival.port); arrival.pose(nav, camera.aspect);
  } else if (arrival.shot === 'threshold') {
    // Both changes of reference frame are hidden by the closed picture.
    // The title preview must never write its lighting time to the save.
    referenceBodyFrameValid = false;
    if (openingHours !== null) {
      celestialClock.set(SHIFT_HOURS);
      universe.system.updateCelestial(SHIFT_HOURS);
    }
    startDeparture(arrival.port);
    if (arrival.port.stay) wakeUp(arrival.port.stay);
    arrival.enter(departure);
  }
  if (arrival.shot === 'stores') {
    arrival.settle(departure);
  } else if (arrival.shot === 'done') {
    arrival.settle(departure);
    arrival.releaseFrame();
    arrival = null;
    heroTransitionActive = false;
    ui.revealChrome();
    if (!departure.stay) showBerth(departure.port);
  } else {
    arrival.pose(nav, camera.aspect);
  }
}

function spawn(hero = false) {
  const sys = universe.system;
  const planet = sys.planets[0];
  const sunDir = sys.sunDirFrom(planet.posUniv, _v).clone();
  const side = _v2.crossVectors(sunDir, _v3.set(0, 1, 0)).normalize();
  const dir = sunDir.clone().addScaledVector(side, 0.85).normalize();
  const factor = hero ? HERO_CLOSE_FACTOR : INITIAL_ORBIT_FACTOR;
  nav.pos.copy(planet.posUniv).addScaledVector(dir, planet.R * factor);
  lookQuatAt(nav.pos, planet.posUniv, nav.quat);
  // Hero framing: yaw right so the planet's arc owns the right half of the
  // screen and the menu owns the left. Too small a yaw parks the planet dead
  // centre behind the buttons; too large pushes it out of frame.
  nav.quat.multiply(_q.setFromAxisAngle(_v3.set(0, 1, 0), hero ? HERO_YAW : 0.18));
  nav.vel.set(0, 0, 0);
  focusPlanet = planet;
  spaceCtl.focus = planet;
  // The ship waits off-screen during the start page; startHeroPullBack slides
  // it into formation as the camera pulls back.
  if (hero) ship.introOffset?.set(110, -62, 48);
  ui.setSystem(sys.name);
  setState('space');
}

// Seamless one-shot: from the limb close-up back out to the full planet while
// the ship slides into formation. Runs inside the click gesture's call chain
// so pointer lock requested in onDone still counts as user-activated.
function startHeroPullBack(onDone) {
  heroTransitionActive = true;
  const planet = universe.system.planets[0];
  const startPos = nav.pos.clone();
  const startQuat = nav.quat.clone();
  const dir = _v.copy(startPos).sub(planet.posUniv).normalize().clone();
  const endPos = planet.posUniv.clone().addScaledVector(dir, planet.R * INITIAL_ORBIT_FACTOR);
  const endQuat = lookQuatAt(endPos, planet.posUniv, new THREE.Quaternion())
    .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.18));
  const lastCenter = planet.posUniv.clone();
  // The ship was parked off-screen by spawn(hero); the pull-back slides it in.
  addTween(HERO_PULLBACK_SECONDS, (k) => {
    // Keep the shot anchored on the live planet (it drifts on its ephemeris).
    const shift = planet.posUniv.clone().sub(lastCenter);
    startPos.add(shift); endPos.add(shift); lastCenter.copy(planet.posUniv);
    const e = easeInOut(k);
    nav.pos.lerpVectors(startPos, endPos, e);
    nav.quat.copy(startQuat).slerp(endQuat, e);
    // Move from the first frame with zero start/end acceleration. The old
    // 40% dead interval made the ship appear to pause and then pop into motion.
    const sk = k * k * k * (k * (k * 6 - 15) + 10);
    ship.introOffset.set(110 * (1 - sk), -62 * (1 - sk), 48 * (1 - sk));
  }, () => {
    ship.introOffset.set(0, 0, 0);
    heroTransitionActive = false;
    onDone?.();
  }, { realTime: true });
}

// ---- ambience: atmosphere entry, sky color, fog, star dimming ------------------
const _shine = { body: null, flux: 0, lit: 0, direction: new THREE.Vector3(), color: new THREE.Color() };

// Which bodies of its system can stand between p and its stars.
function shadeByNeighbours(p, system) {
  if (!p.setEclipseOccluder) return;
  const star = system.dominantStarFrom(p.posUniv);
  const sunward = _v3.copy(star.positionUniv).sub(p.posUniv);
  const starDistance = Math.max(1, sunward.length());
  sunward.multiplyScalar(1 / starDistance);
  const starAngle = Math.asin(clamp(seenStarRadius(star.spec, starDistance) / starDistance, 0, 0.999999));
  let occluder = null, bestScore = Infinity;
  for (const body of system.planets) {
    if (body === p) continue;
    const offset = _v2.copy(body.posUniv).sub(p.posUniv);
    const along = offset.dot(sunward);
    if (along <= body.R || along >= starDistance) continue;
    const perpendicular = _v.copy(offset).addScaledVector(sunward, -along).length();
    if (perpendicular > p.R + body.R * (1 + SOFT_SHADE * (p.shadeSoft || 0)) + along * starAngle) continue;
    const score = (perpendicular - body.R - along * starAngle) / p.R;
    if (score >= bestScore) continue;
    bestScore = score;
    occluder = { centerLocal: p.worldOffsetToLocal(offset, _v4), radius: body.R, starAngularRadius: starAngle };
  }
  const fixture = DEV_SERVER && p.devEclipseFixture;
  if (fixture) {
    const tangent = _v.copy(sunward)
      .cross(Math.abs(sunward.y) < 0.9 ? _v5.set(0, 1, 0) : _v5.set(1, 0, 0)).normalize();
    const center = _v2.copy(sunward).multiplyScalar(fixture.distance).addScaledVector(tangent, fixture.offset || 0);
    occluder = { centerLocal: p.worldOffsetToLocal(center, _v4), radius: fixture.radius,
      starAngularRadius: fixture.starAngularRadius ?? starAngle };
  }
  p.setEclipseOccluder(occluder);
  p.setStellarOccluders?.(fixture ? [occluder] : selectStellarOccluders(p, system.planets, system.starViews));
}

const eclipseSky = new EclipseSky(scene);
// Every world in view is lit by its own stars, can lose them to its own
// eclipses, and gets light from its own neighbours. Only the ground underfoot
// follows the scene's lamps, fill and fog, which are set up for where the
// camera stands. The two agree at the height where one takes over.
function lightWorlds(inAtmo, surfaceAlt) {
  const grounded = shadowBlend > 0 || inAtmo > 1e-3 || scene.fog.density > 0;
  const leaving = (1 - smoothstep(1e-4, 1e-3, inAtmo)) * smoothstep(7200, 14000, surfaceAlt);
  const pixels = window.innerHeight * renderDpr / Math.tan(camera.fov * Math.PI / 360) * 0.5;
  universe.pixelAngle = 1 / pixels;
  eclipseSky.update(universe.system, nav.pos, { nearest, pixel: 1 / pixels, seconds: performance.now() * 0.001, air: clamp(environmentState.atmosphere * 1.6, 0, 1) });
  for (const system of [universe.system, universe.fadingSystem]) {
    for (const p of system?.planets || []) {
      const underfoot = p === nearest;
      p.setOwnSun?.(!(underfoot && grounded), underfoot ? leaving : 1);
      if (p.R * pixels < 0.4 * nav.pos.distanceTo(p.posUniv)) continue;
      if (!underfoot) shadeByNeighbours(p, system);
      if (p.ownSun) p.setPlanetshine(brightestNeighbour(p, system.planets, p.posUniv, p.sunDirWorld, _shine));
    }
  }
}

function ambience(dt = 1 / 60) {
  let inAtmo = 0, day = 1, skyStrength = 0;
  const prevUnderwaterPlanet = underwaterPlanetKey;
  const wasUnderwater = envUnderwater && prevUnderwaterPlanet === nearest?.seed;
  underwaterPlanetKey = nearest?.seed ?? null;
  envEclipse = 0;
  envUnderwater = false;
  envSubDepth = 0;
  activeWeather = null;
  forestCover = 0;
  weatherHeight = Infinity;
  scene.fog.density = 0;
  if (nearest) {
    const p = nearest;
    _up.copy(nav.pos).sub(p.posUniv).normalize();
    const sunDir = nearest.sunDirWorld || universe.system.sunDirFrom(nav.pos, _v);
    const blockers = universe.system.planets
      .filter((body) => body !== p)
      .map((body) => ({ position: body.posUniv, radius: body.R }));
    let totalFlux = 0, litFlux = 0, clearLitFlux = 0;
    for (const view of universe.system.starViews) {
      const delta = _v2.copy(view.positionUniv).sub(nav.pos);
      const flux = view.spec.luminositySolar / Math.max(1, delta.lengthSq());
      const directDay = smoothstep(-0.22, 0.28, _up.dot(delta.normalize()));
      const visibility = eclipseFraction(nav.pos, view.positionUniv,
        seenStarRadius(view.spec, view.positionUniv.distanceTo(nav.pos)), blockers);
      view.eclipseVis = visibility;
      totalFlux += flux;
      clearLitFlux += flux * directDay;
      litFlux += flux * directDay * (0.08 + visibility * 0.92);
    }
    day = totalFlux > 0 ? clamp(litFlux / totalFlux, 0, 1) : 0;
    envEclipse = clearLitFlux > 0 ? clamp(1 - litFlux / clearLitFlux, 0, 1) : 0;
    // Camera visibility drives exposure only. Passing it into the planet's
    // light field darkens every world point when the camera enters an umbra,
    // and applies eclipse extinction twice in shaders with local occlusion.
    p.setStellarLights?.(universe.system.stellarLightFieldFrom(p.posUniv));
    // Planet-wide eclipse lighting is evaluated at each surface sample. The
    // camera scalar above remains useful for exposure, but must never darken
    // the whole globe or masquerade as a screen-space satellite decal.
    shadeByNeighbours(p, universe.system);
    const sunElev = _up.dot(sunDir);

    const transitOffset = _v2.copy(nav.pos).sub(p.posUniv);
    const transit = p.cloudTransit && Number.isFinite(transitOffset.lengthSq()) ? p.cloudTransit(transitOffset) : 0;
    const weatherDirection = p.worldOffsetToLocal?.(_up, _v3).normalize() || _up;
    activeWeather = p.weatherAt?.(weatherDirection) || null;
    p.surfaceAerosol = clamp((activeWeather?.humidity ?? 0.5) * 1.8
      + (activeWeather?.coverage ?? 0) * 0.45 + (activeWeather?.precipitation ?? 0) * 0.8, 0, 3);
    const eyeWater = p.sampleWaterSurface?.(p.worldPositionToLocal(nav.pos, _v2),
      p.weatherHours, { normal: false });
    if (eyeWater) eyeWater.clearance += waterDropAt(p);   // the water that is drawn there
    envUnderwater = !!eyeWater?.wet && eyeWater.clearance < (wasUnderwater ? 0.12 : -0.08);
    envSubDepth = envUnderwater ? Math.max(0, -(eyeWater?.clearance || 0)) : 0;
    if (wasUnderwater !== envUnderwater && prevUnderwaterPlanet === p.seed
      && p.hasLiquid && p.liquid !== 'lava' && !timeWarp) {
      waterInteraction.setPlanet(p.seed);
      const splashLocal = eyeWater?.direction
        ? _v3.copy(eyeWater.direction).multiplyScalar(p.seaRadius)
        : _v2.normalize().multiplyScalar(p.seaRadius);
      waterInteraction.inject(splashLocal, {
        strength: envUnderwater ? 1.15 : 0.9,
        speed: 6.2,
        foam: envUnderwater ? 0.95 : 0.72,
        kind: 'impact',
      });
      underwaterEffects.emitSplash(_v3.set(0, 0, 0), _up, {
        count: envUnderwater ? 34 : 22,
        speed: envUnderwater ? 8.5 : 6.0,
        size: 3.6,
      });
    }
    const cameraHeight = nav.pos.distanceTo(p.posUniv) - p.R;
    weatherHeight = weatherClearance(p, nearestAlt, cameraHeight);
    const proximity = clamp(p.R / Math.max(p.R, nav.pos.distanceTo(p.posUniv)), 0, 1);
    planetMeanAlbedo(p, _albedoTmp);
    let surfaceAlbedo = clamp(
      _albedoTmp.r * 0.2126 + _albedoTmp.g * 0.7152 + _albedoTmp.b * 0.0722,
      0.04, 0.85,
    );
    let canopyCover = 0;
    if (!p.isGasGiant && !envUnderwater && nearestAlt < 800) {
      const hLocal = p.height(weatherDirection, 64);
      if (p.colorAt) {
        p.colorAt(weatherDirection, hLocal, 0, 64, _albedoTmp);
        const localLuma = clamp(
          _albedoTmp.r * 0.2126 + _albedoTmp.g * 0.7152 + _albedoTmp.b * 0.0722,
          0.04, 0.90,
        );
        const localW = 0.62 * (1 - smoothstep(120, 800, Math.max(0, nearestAlt)));
        surfaceAlbedo = lerp(surfaceAlbedo, localLuma, localW);
      }
      if (nearestAlt < 34 && p.biomeAt?.(weatherDirection, hLocal) === 'forest') {
        canopyCover = 0.88 * (1 - smoothstep(12, 34, Math.max(0, nearestAlt)));
      }
    }
    forestCover = canopyCover;
    const selfVis = planetSelfShadowVisibility(p, nav.pos, sunDir);
    updateEnvironmentState(environmentState, {
      // The gas column is referenced to the body's datum, not the seabed.
      // Ground clearance made sea-level sunset radiance fade over deep ocean.
      cameraHeight,
      atmosphereHeight: p.atmoHeight,
      atmosphereDensity: p.atmoDensity,
      solarElevation: sunElev,
      eclipse: envEclipse,
      cloudDensity: transit,
      underwater: envUnderwater,
      surfaceAlbedo,
      proximity,
      canopyCover,
      inUmbra: selfVis < 0.25,
      dt,
    });
    inAtmo = environmentState.atmosphere;
    day = environmentState.day;
    envSunset = environmentState.sunset;
    skyOvercast = 0;

    // skyColor/liquidColor come from `new THREE.Color(hex)`, which already
    // decodes sRGB into the linear working space. The `Lin` copies exist only
    // so the per-frame path does not clone; they must not re-decode.
    if (!p.skyColorLin) p.skyColorLin = p.skyColor.clone();
    skyStrength = environmentState.skyIrradiance * 0.92;
    _sky.copy(p.skyColorLin).multiplyScalar(skyStrength);
    _sky.lerp(_warmA.setRGB(1.0, 0.14, 0.018)
      .multiplyScalar(Math.max(skyStrength, 0.14)), clamp(envSunset * 0.9, 0, 1));

    // Global FogExp2 no longer impersonates the atmosphere. The atmospheric
    // shells own transmittance + in-scattering; scene fog is strictly local.
    let fogDensity = 0, rainShare = 0;
    // Do not turn cloud proximity into global screen fog. The WebGPU volume
    // integrates extinction only along rays that actually cross vapour and
    // clips those rays against opaque scene depth. The old FogExp2 shortcut
    // was the abrupt blue/white pseudo-loading screen during descent.
    if (activeWeather && weatherHeight < p.atmoHeight * 0.24) {
      const surfaceAir = 1 - smoothstep(p.atmoHeight * 0.04, p.atmoHeight * 0.24,
        Math.max(0, weatherHeight));
      const spray = (activeWeather.storm || 0) * (0.65 + 0.35 * activeWeather.gust);
      const weatherFog = (activeWeather.fog * 0.00022
        + weatherEffects.rainFx.level ** 1.6 * (0.0011 + 0.0026 * spray)) * surfaceAir;
      rainShare = smoothstep(0.02, 0.16, weatherEffects.rainFx.level);
      fogDensity = Math.max(fogDensity, weatherFog);
      const overcast = clamp(activeWeather.coverage * 0.42
        + activeWeather.precipitation * 0.36 + 0.26 * (activeWeather.storm || 0) * weatherEffects.rainFx.level, 0, 0.95);
      skyOvercast = overcast;
      // (no brighter than the deck it hangs under: a hill in the rain stands darker
      // than the sky behind it, or as bright, by night too)
      _sky.lerp(_cloudCol.setRGB(0.42, 0.48, 0.58)
        .multiplyScalar((0.03 + 0.13 * smoothstep(0, 0.15, day) + day * 0.52) * (1 - 0.28 * rainShare)), overcast);
    }

    const stellarFieldForFrame = p.stellarLightField
      || universe.system.stellarLightFieldFrom(nav.pos);
    updateLightingFrame(lightingFrame, {
      planet: p,
      planets: universe.system.planets,
      camPosUniv: nav.pos,
      stellarField: stellarFieldForFrame,
      environment: environmentState,
      eclipseVis: 1 - envEclipse,
      primaryVis: universe.system.starViews[0]?.eclipseVis,
      overcast: skyOvercast,
      cameraAltitude: Math.max(0, cameraHeight),
    });

    lightingFrame.deckCover = activeWeather?.coverage ?? 0;
    lightingFrame.deckVeil = activeWeather?.highMask ?? 0;
    if (p.isGasGiant) p.environment.lightInterior(lightingFrame, p.air);
    orientSkyLight(hemi, lightingFrame);
    let underwaterEnv = null;
    if (envUnderwater) {
      underwaterEnv = computeUnderwaterEnvironment(p, {
        subDepth: envSubDepth,
        day,
        sunset: envSunset,
      });
      _sky.setRGB(...underwaterEnv.fogColor);
      fogDensity = underwaterEnv.fogDensity;
      skyStrength = 1;
    }

    // Drops send every colour back alike: a hill behind rain goes the grey of the
    // deck above it, not the blue of an open sky (rainSkyLight, lite-cloud-wgsl.js).
    if (rainShare > 0 && !underwaterEnv) {
      const grey = 0.2126 * _sky.r + 0.7152 * _sky.g + 0.0722 * _sky.b, star = lightingFrame.sunRawColor;
      const light = 0.2126 * star.r + 0.7152 * star.g + 0.0722 * star.b;
      _sky.lerp(_cloudCol.copy(star).multiplyScalar(grey / Math.max(light, 1e-4)), 0.86 * rainShare);
    }
    scene.fog.color.copy(_sky);
    scene.fog.density = fogDensity;
    // Cloud ambient (uAmbC) intentionally stays at its construction-time value
    // (skyColor × 0.58). The rewrite-era per-frame override below darkened the
    // volume clouds toward black in orbit and night-side views; the legacy
    // WebGL contract keeps a fixed neutral skylight, matching 51c7c11.

    // valley mist tracks the live fog/sky tint (sunset mist comes free)
    const tsh = p.terrainMaterial.userData.shader;
    if (tsh && tsh.uniforms.uMistColor) {
      tsh.uniforms.uMistColor.value.copy(_sky).multiplyScalar(1.06);
    }

    // Unified hemispheric sky fill & ground bounce: terrain owns its physical
    // surfaceSkyIrradiance(), while trees, grass, rocks, props and parked ships
    // read hemi/ambient — driving both from lightingFrame keeps shadow hue and
    // brightness locked across noon, golden hour, twilight and moonlit night.
    const clearSpace = 1 - Math.max(0, inAtmo);
    if (underwaterEnv) {
      hemi.intensity = underwaterEnv.hemiIntensity;
      hemi.color.setRGB(...underwaterEnv.hemiSky);
      hemi.groundColor.setRGB(...underwaterEnv.hemiGround);
    } else {
      const atmoRoot = Math.sqrt(Math.max(0, Math.min(inAtmo, 1.2)));
      const shadowMax = Math.max(
        lightingFrame.shadowTint.r, lightingFrame.shadowTint.g, lightingFrame.shadowTint.b, 0.001,
      );
      hemi.color.copy(lightingFrame.shadowTint).multiplyScalar(1 / shadowMax);
      const bounceScale = 1 / shadowMax;
      hemi.groundColor.copy(lightingFrame.groundBounce).multiplyScalar(bounceScale);
      const moonSkyFill = lightingFrame.night * smoothstep(0.30, 0.88, lightingFrame.proximity)
        * (0.045 + lightingFrame.moonIntensity * 0.14);
      const spaceFill = (0.018 + (lightingFrame.inPlanetUmbra ? 0 : 0.012)) * clearSpace;
      hemi.intensity = spaceFill + atmoRoot * shadowMax * 0.72 + moonSkyFill;
      shapeDaylightFill(hemi, lightingFrame);
      // where there is no haze, sunlit dust is all that lights a shaded side
      if (p.bare) hemi.groundColor.multiplyScalar(lerp(2.6, 1, clamp(inAtmo, 0, 1)));
    }

    // the sky dome: horizon glow, deeper zenith, sun halo
    _horC.copy(p.skyColorLin).lerp(_warmB.setRGB(1.08, 0.105, 0.018),
      clamp(envSunset * 0.82, 0, 1));
    _c2.copy(p.skyColorLin).multiply(_zenithMul)
      .lerp(_warmA.setRGB(0.12, 0.018, 0.07), envSunset * 0.5);
    if (skyOvercast > 0.01) {
      _horC.lerp(_cloudCol.setRGB(0.24, 0.27, 0.33), skyOvercast * 0.72);
      _c2.lerp(_cloudCol.setRGB(0.09, 0.105, 0.14), skyOvercast * 0.82);
    }
    p.setWaterEnvironment?.(_c2, _horC, day, envSunset);
    // This dome only paints background pixels; it never overlays terrain.
    // The volume shell still owns aerial perspective and limb scattering,
    // while this low-frequency term restores a readable zenith below it.
    const altitudeFraction = nearestAlt / Math.max(p.atmoHeight, 1);
    const skyBackdrop = envUnderwater ? 0
      : clamp(Math.min(inAtmo, 1) * (0.08 + 0.92 * day) * 0.42
        + envSunset * 0.28, 0, 0.72);
    skyDome.update(_up, sunDir, _horC, _c2, skyBackdrop, envSunset,
      smoothstep(0.28, 0.72, altitudeFraction), p.stellarLightField);
  } else {
    orientSkyLight(hemi, null);
    hemi.intensity = 0.014;
    hemi.color.setRGB(0.18, 0.24, 0.38);
    hemi.groundColor.setRGB(0.035, 0.045, 0.07);
    envSunset = 0;
    skyOvercast = 0;
    updateEnvironmentState(environmentState, { dt });
    updateLightingFrame(lightingFrame, {
      planet: null,
      planets: universe.system?.planets || null,
      camPosUniv: nav.pos,
      stellarField: universe.system?.stellarLightFieldFrom(nav.pos) || null,
      environment: environmentState,
      eclipseVis: 1,
      overcast: 0,
      cameraAltitude: Infinity,
    });
    skyDome.update(_up, _up, _sky, _sky, 0, 0);
  }
  // Space is always the clear background. Sky colour is rendered only by
  // atmospheric scattering, so crossing a shell can never replace the whole
  // framebuffer with opaque blue.
  renderer.setClearColor(0x000000);
  renderer.setClearAlpha(0);
  // Stars come out only once the sky itself goes dark (nautical twilight),
  // not when direct sunlight starts to fade: with the sun 6 degrees up the
  // sky is still bright. A lit sky hides them completely while the air
  // column above is more than ~15 km of Earth air; inAtmo is that column
  // (about 0.77 on a lowland meadow), not a visibility, so using it as the
  // weight left a quarter of every star and the galaxy band on a noon sky.
  const skyLit = nearest ? Math.max(day, 1 - (environmentState.night ?? 1)) : 0;
  const skyVeil = smoothstep(0.004, 0.12, inAtmo);
  // Fourth power: with the sun a degree or two down the sky is still
  // bright, and the galaxy band showed through it as a dotted streak.
  const skyDark = (1 - skyLit) * (1 - skyLit);
  const starsThrough = skyDark * skyDark;
  universe.setStarDimming(clamp(skyVeil * (1 - starsThrough), 0, 1), nearest);
  // a horizon sun seen through air dims and reddens — otherwise sunsets are
  // a white bloom explosion swallowing a third of the sky
  universe.setSunExtinction(nearest
    ? clamp(envSunset + (1 - environmentState.directTransmittance) * 0.18, 0, 1) : 0);
  // Subtle short-range personal work-light on foot at night: softly fills
  // boots/ground right at the player without washing out HALCYON VII or moonlight
  // It is worn on the head: it goes where that is while a board is ridden and seen from
  // behind, throws farther the faster that runs, and is let down gently in a cab.
  const onBoard = astride()?.aboard ? astride() : null;
  const lampDay = state === 'spacewalk' ? 0 : day;     // (there is no dusk out there: a lamp is a lamp)
  lampShare = state !== 'walk' && state !== 'spacewalk' ? 0 : THREE.MathUtils.damp(lampShare, outings.aboard && !onBoard ? 0 : 1, 3, dt);
  lampReach = THREE.MathUtils.damp(lampReach, onBoard ? smoothstep(3, 16, onBoard.ride.speed) : 0, 1.2, dt);
  const ahead = _lampWay.set(0, -.07, -1).normalize().applyQuaternion(nav.quat);
  if (onBoard) onBoard.lampAt(nav, headlamp.position, ahead); else headlamp.position.set(0, 0, 0);
  headlamp.distance = 26 + 50 * lampReach;
  if (lampDay > .5) lampWanted = null;
  blackNight = day < (blackNight ? .18 : .08) && lightingFrame.nightLight < (blackNight ? .32 : .26);
  lampLit = THREE.MathUtils.damp(lampLit, lampOn() ? 1 : 0, lampWanted === null ? 2.2 : 9, dt);
  headlamp.intensity = devHeadlampEnabled && lampDay < 0.4 ? (0.4 - lampDay) * 16 * lampShare * lampLit * (1 + 2.5 * lampReach) : 0;
  const { cone } = headbeam.userData;
  cone.lerp(ahead, lampLit < .02 ? 1 : 1 - Math.exp(-14 * dt)).normalize();
  headbeam.position.copy(headlamp.position).addScaledVector(cone, .6);
  // (looking at what is close before them the eyes narrow: it is not a white patch about the boots)
  const steep = nearest ? -cone.dot(_lampUp.copy(nav.pos).sub(nearest.posUniv).normalize()) : 0;
  const close = Math.min(1, .34 / Math.max(steep, .05)) ** 1.5;
  headbeam.intensity = headlamp.intensity > 0 ? close * lampShare * lampLit * smoothstep(.4, .12, lampDay) * (1 + lampReach) * Math.min(BEAM.light, BEAM.print / Math.max(renderer.toneMappingExposure, 1e-3)) : 0;
  const atmosphereRoot = Math.sqrt(Math.max(0, inAtmo));
  // Keep isotropic ambient minimal; directional hemi + IBL + GTAO provide sculptural fill
  const nightStarFloor = lightingFrame.night * smoothstep(0.35, 0.88, lightingFrame.proximity) * 0.016;
  ambient.intensity = 0.008 * (1 - atmosphereRoot)
    + atmosphereRoot * (0.012 + day * 0.036 + envSunset * 0.016)
    + nightStarFloor;
  envInAtmo = inAtmo;
  envDay = day;
  // hand the sun over to the shadow-casting light near the ground
  const shadowSurfaceAlt = nearest?.hasLiquid
    ? Math.min(nearestAlt, Math.max(0, nav.pos.distanceTo(nearest.posUniv) - nearest.seaRadius))
    : nearestAlt;
  shadowBlend = nearest && !nearest.isGasGiant ? 1 - smoothstep(3200, 7200, shadowSurfaceAlt) : 0;
  if (nearest && shadowBlend > 0) {
    sunDirCam.copy(lightingFrame.keyDirectionWorld);
  }
  lightWorlds(inAtmo, shadowSurfaceAlt);
  const radianceMode = state === 'hangar' ? 'interior'
    : eyeAboard() ? state === 'shipwalk' || shipView.shipwalk ? 'interior' : 'cockpit'
    : nearest ? 'planet' : 'space';
  const stellarField = nearest?.stellarLightField
    || universe.system.stellarLightFieldFrom(nav.pos);
  sceneRadiance.update(dt, {
    environment: environmentState,
    stellarField,
    lightingFrame,
    mode: radianceMode,
  });
  // The meter reads linear HDR before the display transform. Give it the
  // baseline only, never the adapted exposure from the previous frame.
  // (from aboard: for the world beyond the glass and the open door, not for the cabin)
  const within = (radianceMode === 'cockpit' || radianceMode === 'interior') && Boolean(nearest) && !envUnderwater && Boolean(nodePipeline.windowExposure);
  const outside = within ? 'planet' : radianceMode;
  const opened = Math.max(outdoorExposureGain(lightingFrame, outside), bareGroundGain(outside));
  const reference = sceneRadiance.exposure * opened;
  // Exposure opens for a dusk sky, not for the stars behind it.
  universe.setStarDimming(clamp(1 - (1 - skyVeil * (1 - starsThrough)) / opened, 0, 1), nearest);
  const atmosphere = clamp(inAtmo * day, 0, 1);
  const openAir = outside === 'planet' && !envUnderwater
    ? clamp(environmentState.atmosphere * 1.6, 0, 1) * day : 0;
  const daylight = within ? 0 : openAir;
  // Above the air the film is exposed for the lit side of the world below:
  // dark seas, white cloud, few stars beside it. That is for the world alone.
  // A ship, a station and its halls keep their own tones, except down on
  // ground without air, where all stands in the one light.
  const orbitPrint = outside === 'planet' && !envUnderwater ? sunlitWorldBelow() * (1 - clamp(environmentState.atmosphere * 1.6, 0, 1)) : 0;
  const dayPrint = Math.max(0, openAir * smoothstep(0.95, 0.995, lightingFrame.proximity) * (1 - 0.7 * lightingFrame.sunset) - orbitPrint);
  const grounded = 1 - smoothstep(200, 3000, nearestAlt);
  // Down the ramp the eye goes over to the light outside, and the picture to its print.
  const door = !within || state === 'hangar' ? 1 : radianceMode === 'interior' ? shipView.outOfDoor() : 0;
  if (gradePass_?.uniforms.uDaylight) {
    gradePass_.uniforms.uDaylight.value = door * (dayPrint + orbitPrint * grounded);
    gradePass_.uniforms.uOrbit.value = door * orbitPrint * grounded;
  }
  const deep = outside === 'planet' ? nearest?.bare?.deep ?? 0 : 0;
  const film = nodePipeline.windowExposure?.(dt, within ? { reference, deep, cabin: sceneRadiance.exposure, door, daylight: openAir,
    day: dayPrint, orbit: orbitPrint, reach: nearestAlt, near: grounded } : null) ?? reference;
  nodePipeline.setSuns?.(universe.system.starViews.map(({ group }) => group.position));
  renderer.toneMappingExposure = film
    * (nodePipeline.starAdaptation?.(dt, { atmosphere, reference: film, daylight, deep }) ?? 1);
  roverScene.exposure = renderer.toneMappingExposure;   // before what the player or a photograph adds to it
  nodePipeline.worldPrint?.(gradePass_?.enabled && orbitPrint > 0
    ? { dt, exposure: renderer.toneMappingExposure, orbit: orbitPrint * (1 - grounded), reach: nearestAlt } : null);
  const keepProbeWarm = state === 'walk' || state === 'shipwalk' || state === 'landed' || state === 'boarding';
  surfaceWeapons.updateLighting(sceneRadiance, environmentState,
    nearest ? _v.copy(nav.pos).sub(nearest.posUniv).normalize() : null,
    { keepProbeWarm, opened, roof: state === 'walk' ? woodCharts.uniforms.uWoodStand.value.w : 0 });
  skydiveCtl.lightingFrame = lightingFrame;
  skydiveCtl.worldFill = hemi;
  // Moonlight and night sky of the ground underfoot, not of a world the
  // pass draws for its size in the view.
  atmospherePass.setLightingFrame?.(atmospherePass.activePlanet === nearest ? lightingFrame : null, {
    sunShadowPreTransmitted: shadowBlend > 0.02,
  });
  if (nodePipeline.gtaoPass) {
    const gtaoActive = usePost && QUALITY_PROFILE.ao && Boolean(nearest) && !nearest.isGasGiant
      && !envUnderwater && nearestAlt < 420;
    nodePipeline.gtaoPass.enabled = gtaoActive;
    if (gtaoActive) nodePipeline.gtaoPass.setLightingFrame(lightingFrame);
  }
  // Player brightness: up to half a stop of exposure compensation.
  renderer.toneMappingExposure *= 2 ** (gamePrefs.get().display.brightness / 20);
  if (photoMode.active) {
    renderer.toneMappingExposure *= photoMode.exposureScale();
  } else if (fieldCamera?.active) renderer.toneMappingExposure *= fieldCamera.gain;
  // DEV optical A/B owns only the output exposure while held. The normal
  // radiance controller continues updating above and resumes on release.
  if (DEV_SERVER && devWaterWakeFixture?.held
    && Number.isFinite(devWaterWakeFixture.heldExposure)) {
    renderer.toneMappingExposure = devWaterWakeFixture.heldExposure;
  }
}

// Seen from aboard: from the seat, or on foot in the cabin. (The view keeps its
// seat while the pilot walks about outside.) A camera with a way of its own is
// aboard only as long as it is within the hull.
const _eyeInHull = new THREE.Vector3(), _hullTurn = new THREE.Quaternion();
function eyeAboard() {
  if (state === 'walk' || state === 'skydive' || state === 'spacewalk' || !(state === 'shipwalk' || shipView.shipwalk || shipView.isCockpit())) return false;
  if (state !== 'boarding' && !photoMode.active && !tracking && !explorerObserver) return true;
  const D = ship.def.dims;
  const { x, y, z } = _eyeInHull.copy(camera.position).sub(ship.group.position).applyQuaternion(_hullTurn.copy(ship.group.quaternion).invert());
  return Math.abs(x) < 2.3 && y > -0.3 && y < 3.6 && z > D.cockpitFrontZ && z < D.holdEndZ;
}

// How far a world, by its size in the view and its phase, sets the exposure:
// of all in sight the one that does so most, or it would change at a stroke
// where another becomes the nearest. Near the ground only that one counts.
function sunlitWorldBelow() {
  const aloft = smoothstep(0.1, 1, nearestAlt / nearest.R);
  let most = 0;
  for (const world of universe.system.planets) {
    const share = world === nearest ? 1 : aloft;
    const away = _v.copy(nav.pos).sub(world.posUniv), far = away.length();
    const size = share * smoothstep(0.03, 0.2, world.R / far);
    if (size > most) most = Math.max(most, size * smoothstep(-0.98, -0.6, away.dot(world.sunDirWorld) / far));
  }
  return most;
}

// Under a thin sky, or high over a small world, the eye goes by the ground: the
// lower the sun over it, the wider it opens.
function bareGroundGain(mode) {
  if (!nearest?.bare || mode !== 'planet') return 1;
  const sun = lightingFrame.sunDirectionWorld.dot(lightingFrame.worldUp);
  const opened = clamp((0.72 / Math.max(0.05, sun)) ** 0.6, 1.12, 2.3) ** (1 - 0.6 * clamp(lightingFrame.atmosphere * 1.6, 0, 1));
  const gain = 1 + (opened - 1) * smoothstep(-0.12, 0.03, sun) * (1 - smoothstep(40000, 260000, nearestAlt));
  return gain + (0.62 - gain) * brightWorldAhead();
}

// Dust sends back a tenth of the light and cloud two thirds: exposed for the dust, a great
// world over the horizon is a white disc. Whoever looks up at one sees it, and the ground dark.
function brightWorldAhead() {
  camera.getWorldDirection(_v2);
  let most = 0;
  for (const world of universe.system.planets) {
    if (world === nearest || world.bare) continue;
    const to = _v.copy(world.posUniv).sub(nav.pos), far = to.length(), size = world.R / far;
    const lit = smoothstep(-0.7, 0.2, -to.dot(world.sunDirWorld) / far);
    most = Math.max(most, lit * smoothstep(0.06, 0.3, size) * smoothstep(0.3, 0.85, _v2.dot(to) / far + 0.5 * size));
  }
  return most;
}

let previousWaterSeconds = null;
let devWaterWakeFixture = null;
let waterContact = 0;
let waterSurfaceHeight = Infinity;
let waterTangentSpeed = 0;
const waterLocal = new THREE.Vector3();
const waterVelocity = new THREE.Vector3();
const waterWakePoint = new THREE.Vector3();
const waterShipCenter = new THREE.Vector3();
const waterShipWorld = new THREE.Vector3();

function updateDevWaterWakeFixture() {
  if (!DEV_SERVER || !devWaterWakeFixture) return;
  const fixture = devWaterWakeFixture;
  const elapsed = (performance.now() - fixture.startedAt) / 1000;
  if (elapsed > fixture.duration) {
    if (fixture.clockWasFrozen !== undefined) celestialClock.frozen = fixture.clockWasFrozen;
    devWaterWakeFixture = null;
    return;
  }
  const travelTime = Math.max(0, elapsed - fixture.settleTime);
  const movementSpeed = fixture.muted || fixture.held ? 0 : fixture.speed;
  fixture.direction.copy(fixture.origin)
    .addScaledVector(fixture.tangent, travelTime * movementSpeed / fixture.planet.R).normalize();
  fixture.motion.copy(fixture.tangent)
    .addScaledVector(fixture.direction, -fixture.tangent.dot(fixture.direction)).normalize();
  fixture.planet.localPositionToWorld(
    fixture.direction.clone().multiplyScalar(
      fixture.planet.seaRadius + fixture.height + (fixture.cameraToKeel || 0),
    ), nav.pos);
  fixture.planet.localOffsetToWorld(fixture.motion.clone()
    .multiplyScalar(travelTime > 0 || fixture.muted ? fixture.speed : 0), nav.vel);
  nav.quat.copy(fixture.planet.frameOrientation)
    .multiply(horizonQuat(fixture.direction, fixture.motion, fixture.rotation));
  // Keep enough horizon in the normal chase composition to show that the
  // pressure field begins at the stern and opens across the surface. The
  // former near-nadir fixture camera hid that attachment point behind the
  // foreground hull and turned both shoulders into unrelated white stamps.
  nav.quat.multiply(_q.setFromAxisAngle(_v3.set(1, 0, 0), fixture.pitch ?? (fixture.height > 15 ? -0.22 : -0.34)));
}

function updateWaterInteraction(dt) {
  const seconds = realSecondsAt(celestialClock.hours);
  if (oceanClockJumped(previousWaterSeconds, seconds, dt) || timeWarp) {
    waterInteraction.clear();
    underwaterEffects.clearSpray();
  }
  previousWaterSeconds = seconds;
  if (!devWaterWakeFixture?.held) waterInteraction.update(dt);
  waterContact = 0;
  waterSurfaceHeight = Infinity;
  waterTangentSpeed = 0;
  const p = nearest;
  if (!p?.hasLiquid || (p.liquid !== 'water' && p.liquid !== 'toxic')) {
    flightSeaLift = 0;
    waterInteraction.setPlanet(null);
    return;
  }
  waterInteraction.setPlanet(p.seed);
  if (timeWarp) return;
  p.worldPositionToLocal(nav.pos, waterLocal);
  // The visible hull is a real camera-relative transform, not the camera
  // origin. Sample its centre and keel so wake contact agrees with the ship
  // the player sees skimming the surface.
  waterShipWorld.copy(nav.pos).add(ship.group.position);
  p.worldPositionToLocal(waterShipWorld, waterShipCenter);
  const hullSurface = p.sampleWaterSurface(waterShipCenter, p.weatherHours, { normal: false });
  if (hullSurface?.wet && inFlight() && hullSurface.clearance < 80) {
    // The flying hull answers to the swell averaged along its length, eased
    // as a heavy hull would take it.
    _v4.set(0, 0, -1).applyQuaternion(flightPose().quat);
    p.worldOffsetToLocal(_v4, _v4);
    const lift = hullSeaLift(p, waterShipCenter, _v4);
    flightSeaLift += (lift - flightSeaLift) * (1 - Math.exp(-Math.max(dt, 0) * 3.5));
  } else {
    flightSeaLift = hullSurface?.wet && Number.isFinite(hullSurface.height) ? hullSurface.height : 0;
  }
  const hullHeight = hullSurface?.wet ? hullSurface.clearance - 2.4 : Infinity;
  const waterHeight = inFlight()
    ? hullHeight : (p.sampleWaterSurface(waterLocal, p.weatherHours, { normal: false })?.clearance ?? Infinity);
  waterSurfaceHeight = waterHeight;

  if (inFlight() && waterHeight > -12 && waterHeight < 54) {
    p.worldOffsetToLocal(captureDriver?.manual ? captureDriver.velocity : nav.vel, waterVelocity);
    _up.copy(waterShipCenter).normalize();
    waterVelocity.addScaledVector(_up, -waterVelocity.dot(_up));
    const tangentSpeed = waterVelocity.length();
    waterTangentSpeed = tangentSpeed;
    // The bow pushes the shoulders apart before the keel arrives. Downwash
    // weakens with distance from the *moving* surface and vanishes on a dive.
    const reach = 25 + 29 * smoothstep(25, 240, tangentSpeed);
    waterContact = smoothstep(8, 118, tangentSpeed) * (1 - smoothstep(2, reach, waterHeight))
      * smoothstep(-12, -2, waterHeight);
    if (waterContact > 0.01 && !devWaterWakeFixture?.muted && !devWaterWakeFixture?.held) {
      waterVelocity.normalize();
      waterWakePoint.copy(hullSurface.direction).multiplyScalar(p.seaRadius)
        .addScaledVector(waterVelocity, 9).normalize().multiplyScalar(p.seaRadius);
      waterInteraction.skim(waterWakePoint, waterVelocity, tangentSpeed, waterContact);
      return;
    }
  }
  if (!devWaterWakeFixture?.held) waterInteraction.endSkim();
  if (state === 'walk' && walkCtl.planet === p) {
    // posLocal is the eye, so subtract the controller's actual eye height.
    // The old hard-coded 1.45 m left the sampled "feet" 25 cm in the air and
    // made a 0.9 m wade report negative depth, suppressing every foot ripple.
    const feetRadius = walkCtl.posLocal.length() - walkCtl.eyeHeight + 0.08;
    const footSurface = p.sampleWaterSurface(walkCtl.posLocal, p.weatherHours, { normal: false });
    const waterDepth = footSurface?.wet ? footSurface.surfaceRadius - feetRadius : 0;
    const immersion = smoothstep(0.02, 0.3, waterDepth)
      * (1 - smoothstep(2.6, 5.2, waterDepth));
    const treading = smoothstep(0.35, 1.15, waterDepth) * (1 - smoothstep(2.4, 4.5, waterDepth)) * 0.24;
    // (what the body does to the water: water-stir.js)
    waterContact = walkCtl.swimming ? 1 : Math.max(immersion, treading);
  }
}

let surfacePressureTimer = 0;
const LANDING_SCAR_RADIUS = 30;
const DOWNWASH_RADIUS = 36;
const HOVER_DOWNWASH_ALT = 45;

function groundPointUnder(planet, local, out) {
  _up.copy(local).normalize();
  return out.copy(_up).multiplyScalar(planet.surfaceRadius(_up));
}

const downwashPoint = new THREE.Vector3();
function updateSurfaceInteraction(dt) {
  surfaceInteraction.update(dt);
  groundTracks.update(dt);
  // (the air along the ground is the same that carries the dust)
  const wash = previousWash?.active && previousWash.flow.breeze > landingWash.flow.breeze ? previousWash : landingWash;
  if (wash.active && !wash.flow.airless) vegetationDisturbance.wash.blow(wash.padLocal, wash.flow);
  vegetationDisturbance.update(dt);
  const p = nearest;
  if (!p || p.isGasGiant || p.type === 'artificialHabitat') {
    surfaceInteraction.setPlanet(null);
    vegetationDisturbance.setPlanet(null);
    return;
  }
  surfaceInteraction.setPlanet(p.bodyId || p.seed);
  vegetationDisturbance.setPlanet(p.bodyId || p.seed, p);
  // a ship hovering low pushes everything beneath it away
  if (captureDriver?.manual) {
    captureDriver.wash(p, vegetationDisturbance, landingWash);
  } else if (inFlight() && nearestAlt < HOVER_DOWNWASH_ALT) {
    groundPointUnder(p, p.worldPositionToLocal(flightPose().pos, downwashPoint), downwashPoint);
    const k = 1 - nearestAlt / HOVER_DOWNWASH_ALT;
    vegetationDisturbance.setDownwash(downwashPoint, DOWNWASH_RADIUS, k * k);
  } else if (ship.hoverMode && ship.parkedPlanet === p && ship.parkedLocal) {
    groundPointUnder(p, ship.parkedLocal, downwashPoint);
    const k = 1 - (ship.parkedLocal.length() - downwashPoint.length()) / HOVER_DOWNWASH_ALT;
    if (k > 0) vegetationDisturbance.setDownwash(downwashPoint, DOWNWASH_RADIUS, k * k);
  }
  surfacePressureTimer -= dt;
  if (surfacePressureTimer > 0) return;
  p.worldPositionToLocal(flightPose().pos, waterWakePoint);
  _up.copy(waterWakePoint).normalize();
  waterWakePoint.copy(_up).multiplyScalar(p.surfaceRadius(_up));
  if (state === 'walk' && walkCtl.hSpeed.length() > 0.18) {
    surfacePressureTimer = 0.11;
    surfaceInteraction.inject(waterWakePoint, 1.65, 0.9, 1.25);
  } else if (inFlight() && nearestAlt < 24 && nav.vel.length() > 18) {
    surfacePressureTimer = 0.09;
    surfaceInteraction.inject(waterWakePoint, 8.5, 0.82, 0.72);
  }
}

// The hull against the trees, wherever it is and whatever flies it: all this
// asks for is where the ship really is this frame.
const hullLocal = new THREE.Vector3(), hullTurnLocal = new THREE.Quaternion(), eyeLocal = new THREE.Vector3();
const treeDebris = new TreeDebris(scene), treesFelt = new TreesFelt(audio);
const ringEncounter = new RingEncounter(scene, audio, treesFelt, SHIP_FOREGROUND_LAYER);
const cannon = new ShipCannon(scene, audio, treesFelt), gunLine = new THREE.Vector3();
// A port in the line of fire holds the gun.
function gunBlocked() {
  const port = nearestPort(universe.system?.ports, nav.pos);
  if (!port || nav.pos.distanceTo(port.posUniv) > portReach(port) + GUN.reach) return false;
  if (portPulseRange(port, flightPose(), gunLine, GUN.reach, true, 'forecast') >= GUN.reach) return false;
  ui.setHint(() => t('hud.gunHeld'), false);
  return true;
}
// The light that the dust of this ground throws back to the eye.
function gunSoil(out, body) {
  const sun = Math.max(0, _v.copy(nav.pos).sub(body.posUniv).normalize().dot(lightingFrame.keyDirectionWorld)), key = .30 * sun;
  planetMeanAlbedo(body, _albedoTmp);
  out.set(..._albedoTmp.toArray().map((a, i) => Math.max(a, .06) * (key * lightingFrame.keyColor.toArray()[i] + .5 * hemi.intensity * hemi.color.toArray()[i])), 1);
}
function strikeTrees(dt) {
  const { trees } = vegetationDisturbance, p = nearest;
  const flying = p && !p.isGasGiant && p.type !== 'artificialHabitat' && ship.group.visible;
  if (flying) {
    p.worldPositionToLocal(_v.copy(nav.pos).add(ship.group.position), hullLocal);
    hullTurnLocal.copy(p._invFrame).multiply(ship.group.quaternion).normalize();
  }
  if (vegetationDisturbance.wash.follow(flying ? hullLocal : null, shipView.rampTipLocal())) vegetationDisturbance.revision++;
  const car = p ? motorPool?.among(p) : null;
  trees.drive(car?.local ?? null, car?.quat);
  const hit = trees.sweep(flying ? hullLocal : null, hullTurnLocal, paused ? 0 : dt, inFlight());
  // every stem takes a little of the ship's way, and a great one that holds throws it back
  if (flying && inFlight()) {
    const hull = flightPose();
    if (hit.slow) hull.vel.multiplyScalar(1 - Math.min(0.04, hit.slow));
    if (hit.held) {
      hull.vel.add(_v.fromArray(hit.push).applyQuaternion(p.frameOrientation));
      hull.pos.add(_v.fromArray(hit.shift).applyQuaternion(p.frameOrientation));
      if (shipView.helm) nav.pos.add(_v);
    }
    if (shipView.helm) shipView.syncAnchor(nav);
  }
  if (p) p.worldPositionToLocal(_v.copy(nav.pos).add(camera.position), eyeLocal);
  const inside = shipView.isCockpit() && state !== 'walk';
  if (p) treesFelt.update(paused ? 0 : dt, trees, eyeLocal, _v.setFromMatrixColumn(camera.matrixWorld, 0).applyQuaternion(p._invFrame), { inside: inside || Boolean(motorPool?.shut), afoot: state === 'walk' });
  if (flying && !inside && !ship.parkedPlanet) treesFelt.knock(ship.group);
  treeDebris.update(paused ? 0 : dt, trees, vegetationDisturbance.downwash, p?.isGasGiant ? null : p, eyeLocal, (anchor, mesh) => {
    p.localPositionToWorld(anchor, mesh.position).sub(nav.pos);
    mesh.quaternion.copy(p.frameOrientation); mesh.updateMatrixWorld(true);
  });
  // and against the rocks of a ring
  const free = inFlight() && ship.group.visible && !spaceCtl.fieldSpeed && !spaceCtl.voyage?.flying;
  ringEncounter.update(paused ? 0 : dt, universe.planets(), { ship: ship.group, nav, hull: flightPose(), free, inside,
    right: _v2.setFromMatrixColumn(camera.matrixWorld, 0) });
  if (ringEncounter.events.length && shipView.helm) shipView.syncAnchor(nav);
  if (!flying && !inside && ringEncounter.last) treesFelt.knock(ship.group);
  cannon.update(paused ? 0 : dt, { trigger: weaponTrigger && free, blocked: gunBlocked, body: referenceBody ?? nearest, among: ringEncounter.here,
    ship: ship.group, nav, dir: gunLine.set(0, 0, -1).applyQuaternion(flightPose().quat), inside,
    right: _v2.setFromMatrixColumn(camera.matrixWorld, 0), gain: 1 / Math.max(renderer.toneMappingExposure, 1e-3), soil: gunSoil });
}

// ---- main loop --------------------------------------------------------------------
const clock = new THREE.Clock();
let statAcc = 0;
let devFpsElapsed = 0;
let devFpsFrames = 0;
let perfEmaMs = 16.7;
let adaptiveStage = startupStage;
let adaptiveQualityLocked = false;
let adaptiveStableSince = 0;
const targetFrameTime = () => {
  const clouds = nodePipeline.cloudPass;
  // Only the WebGPU cloud pass publishes the local flight volume.
  const flight = inFlight() && clouds?.enabled && clouds.activePlanet
    ? clouds.marchUniforms?.uFlightGrid?.value ?? 0 : 0;
  return adaptiveFrameBudgetMs(QUALITY_PROFILE.id, graphicsSettings.target, flight);
};
const frameGpuTimer = new FrameGpuTimer(renderer);
const adaptiveGovernor = new AdaptiveQualityGovernor({
  targetFrameMs: targetFrameTime(),
  maxStage: adaptation.maxStage,
  allowDprSteps: adaptation.allowDprSteps,
  initialNow: performance.now(),
});
// A window that grows to fill a large screen gets the lower render scales with
// it, and loses them again. The effects given up so far stay as they are.
window.addEventListener('resize', () => {
  const before = adaptation.steps.length, scale = adaptation.steps[0];
  adaptation = adaptationPlan(graphicsSettings, scalesWithPreset, displayPixels(), QUALITY_PROFILE);
  const more = adaptation.steps.length - before;
  if (!more && adaptation.steps[0] === scale) return;
  adaptiveGovernor.maxStage = adaptation.maxStage;
  applyAdaptiveStage(adaptiveStage >= before ? adaptiveStage + more : Math.min(adaptiveStage, adaptation.steps.length - 1), { defer: true });
});
const presentedFrames = new PresentedFrameStats({initialTime:performance.now()});
let latestRenderCalls = 0;
let latestRenderTriangles = 0;

function performanceSnapshot() {
  return presentedFrames.snapshot();
}

function resetPerformanceStats() {
  presentedFrames.reset(performance.now(),{paused});
  perfEmaMs = 16.7;
  return true;
}

// Evaluate delivered frames during sustained play. Keep resource-backed changes
// for the next launch so a slow machine never rebuilds the scene mid-flight.
const hardwareTiers = Object.keys(QUALITY_PROFILES);
// Below this a preset is too much for the computer. Falling short of the
// screen's own rate is not: the player keeps the picture they were advised.
const PLAYABLE_FPS = 30;
let refusalTold = false;
let sampleSeconds = 0, slowSeconds = 0, fastSeconds = 0, recommendationGiven = false;
function observePreset(ms) {
  if (recommendationGiven || paused || photoMode.active || document.hidden || !loadingCleared
      || (!inFlight() && !['walk', 'hangar'].includes(state)) || arrival || departure?.stay || transitHoldsQuality()) return;
  const tiers = hardwareTiers, index = tiers.indexOf(QUALITY_PROFILE.id);
  const seconds = Math.min(ms, 250) / 1000;
  sampleSeconds += seconds;
  if (ms > 1150 / PLAYABLE_FPS) slowSeconds += seconds;
  if (ms < 17.5) fastSeconds += seconds;
  if (sampleSeconds < 35) return;
  let next = index;
  if (index && slowSeconds > sampleSeconds * 0.8) next--;
  else if (index < 3 && !qualityDisplay.measured && QUALITY_PROFILE.automatic
      && classifyGpuTier(gpuName) === 'unknown' && fastSeconds > sampleSeconds * 0.95) next++;
  sampleSeconds = slowSeconds = fastSeconds = 0;
  if (next === index) return;
  recommendationGiven = true;
  if (QUALITY_PROFILE.automatic) {
    try { localStorage.setItem(measurementKey, tiers[next]); } catch {}
  }
  if (next < index) ui.setHint(() => t(QUALITY_PROFILE.automatic ? 'perf.nextPreset' : 'perf.lowerPreset',
    { tier: QUALITY_PROFILES[tiers[next]].label }), false);
}

function resetAdaptiveQuality() {
  const now = performance.now();
  adaptiveStableSince = now;
  frameGpuTimer.reset();
  adaptiveGovernor.reset(now);
  applyAdaptiveStage(0);
  setRenderDpr(computeCeilingDpr());
  return true;
}

function setShadowDistance(distance) {
  effectiveShadowDistance = distance;
  const scale = QUALITY_PROFILE.sunCascades.resolution / QUALITY_PROFILES.ultra.sunCascades.resolution;
  if (renderer.stationShadowScale !== scale) {
    renderer.stationShadowScale = scale;
    for (const system of [universe.system, universe.fadingSystem]) for (const port of system?.ports ?? []) {
      port.shadows?.dispose();
      port.shellSun?.dispose();
      port.shadows = port.shellSun = null;
      const uniforms = port.material?.uniforms;
      if (uniforms?.farSun) uniforms.farSun.value = uniforms.nearSun.value = uniforms.midSun.value = null;
    }
  }
  if (sunCascades) Object.assign(sunCascades, resolveSunCascades(QUALITY_PROFILE, distance));
  sunShadow.shadow.camera.left = sunShadow.shadow.camera.bottom = -distance;
  sunShadow.shadow.camera.right = sunShadow.shadow.camera.top = distance;
  sunShadow.shadow.camera.updateProjectionMatrix();
}

function applyAdaptiveStage(stage, { defer = false, detailsOnly = false } = {}) {
  const automaticScale = adaptation.scale;
  adaptiveStage = clamp(Math.round(stage), 0, adaptation.maxStage);
  if (scalesWithPreset && !detailsOnly) fsrScale = adaptation.steps[Math.min(adaptiveStage, adaptation.steps.length - 1)];
  const detailStage = automaticScale ? Math.max(0, adaptiveStage - adaptation.steps.length + 1) : adaptiveStage;
  const indirect = resolveIndirectLight(QUALITY_PROFILE, detailStage);
  nodePipeline.indirectLight?.setQuality(indirect);
  portalView?.pipeline?.indirectLight?.setQuality(indirect);
  if (departure?.port) prewarmHomePort(departure.port);
  effectiveWaterReflectionHz = QUALITY_PROFILE.waterReflectionHz
    * (detailStage >= 2 ? 0.5 : 1);
  // Scale internal cloud raymarch buffer without modifying MARCH_STEPS define
  // (avoids any mid-flight shader recompilation).
  if (nodePipeline.cloudPass && QUALITY_PROFILE.liteClouds) {
    const cloudScaleFactor = detailStage >= 3 ? 0.76 : detailStage >= 1 ? 0.88 : 1.0;
    const scale = QUALITY_PROFILE.liteClouds.scale * cloudScaleFactor;
    nodePipeline.cloudPass.setQuality({ scale });
    portalView?.pipeline?.cloudPass?.setQuality({ scale });
  }
  const adaptiveGrassScale = detailStage >= 5 ? 0.52 : detailStage >= 2 ? 0.76 : 1;
  if (gpuVegetation) {
    scatter.grassBudget=adaptiveGrassScale;
    const lodScale=QUALITY_PROFILE.gpuVegetation.lodScale*(detailStage>=5 ? 0.75 : detailStage>=2 ? 0.88 : 1);
    scatter.field.lodScale=farFlora.field.lodScale=lodScale;
  } else {
    scatter.setGrassDensity(QUALITY_PROFILE.grassDensity * adaptiveGrassScale);
  }
  setShadowDistance(QUALITY_PROFILE.shadowDistance * (detailStage >= 5 ? 0.62 : detailStage >= 2 ? 0.80 : 1));
  farFlora.setDisplayDensity(detailStage >= 5 ? 0.48 : detailStage >= 3 ? 0.72 : 1);
  if (detailsOnly) return;
  const ceilingDpr = computeCeilingDpr();
  if (scalesWithPreset) {
    setRenderDpr(displayDpr() * fsrScale, { defer });
  } else if (adaptiveStage >= 5) {
    setRenderDpr(Math.max(0.85, QUALITY_PROFILE.dprMin), { defer });
  } else if (adaptiveStage >= 4) {
    setRenderDpr(Math.max(QUALITY_PROFILE.dprMin, ceilingDpr - 0.08), { defer });
  } else {
    setRenderDpr(ceilingDpr, { defer });
  }
}

function stageWaterAttribute(attribute, index = false) {
  nodePipeline.world.gpuBuffer(attribute, index ? GPUBufferUsage.INDEX : GPUBufferUsage.VERTEX);
}

// The simulation can advance while the previous GPU frame is in flight. Every
// ordinary auxiliary draw shares the main graph's admission and final fence.
// Startup may submit only its private warm draw, before the world graph is ready.
const rigidWorldObjects = new Map();
const giantOcclusion = new GiantOcclusion();
const hiddenBayBodies = [];
let closedBay = false;
function renderWorldFrame() {
  let rendered = false;
  nodePipeline.submitFrame((draw) => {
    renderer.info.reset();
    if (typeof sceneRadiance !== 'undefined' && sceneRadiance.enabled) {
      sceneRadiance.prepareEnvironment();
      ship.setExteriorEnvironment?.(sceneRadiance.outdoorEnvironment || sceneRadiance.spaceEnvironment);
    }
    surfaceWeapons.prepareLighting();
    renderRiftPortal();
    surfaceWeapons.renderScopeView(renderer);
    finishSurfaceBootstrap();
    if (pipelineResizePending && !pipelineResourcesBusy()) sizePost();
    // Behind the loading card the first picture waits for its programs. Once somebody is
    // looking nothing holds it: a plant whose program is still being made is left out, and
    // comes in when it is there. (Racing down to the ground used to stop the picture.)
    if ((!surfacePipelinesReady && !loadingCleared) || shipPipelineWarmPending) {
      return;
    }
    const photoActive = typeof photoMode !== 'undefined' && photoMode.active;
    bloomPass.enabled = usePost && QUALITY_PROFILE.bloom;
    if (gradePass_) {
      gradePass_.enabled = (usePost && !QUALITY_LOW) || photoActive;
      gradePass_.uniforms.uTime.value = DEV_SERVER && devWaterWakeFixture?.held
        ? devWaterWakeFixture.heldGradeTime : FREEZE ? 0 : clock.elapsedTime;
      if (photoActive) photoMode.applyGrade(gradePass_.uniforms);
    }
    rigidWorldObjects.set(ship.group, ship.foregroundOnly ? foregroundPass : nodePipeline.renderPass);
    try {
      if (nearest?.isGasGiant && inFlight() && !photoActive && !arrival && !riftRoute) {
        giantOcclusion.begin(universe, nearest);
      }
      // Changing what supports the feet isn't a cut. The berth and the hold
      // also share their light passes from the first covered arrival frame.
      const indoors = state === 'hangar' || state === 'shipwalk';
      const onFoot = indoors || state === 'walk';
      const enclosure = indoors ? 'cabin' : !onFoot && state !== 'skydive' && state !== 'spacewalk' && shipView.isCockpit() ? 'cockpit' : null;
      // Both ports have an opaque shutter. Only cull the outside once it has
      // actually closed around the eye, and restore the scene before simulation.
      closedBay = state === 'hangar' && !photoActive && !arrival
        && !!departure?.port.inBay && !departure.port.away && departure.port.aperture === 0;
      if (closedBay) {
        nodePipeline.post.closedBay = true;
        for (const body of universe.system.planets) {
          if (!body.group.visible) continue;
          hiddenBayBodies.push(body.group);
          body.group.visible = false;
        }
      }
      rendered = draw({ origin: nav.pos, context: universe.system, timeEpoch: celestialClock.epoch,
        cameraMode: onFoot ? 'foot' : state + '/' + shipView.viewMode, enclosure,
        rigidObjects: rigidWorldObjects, underwater: envUnderwater,
        parkedShip: state === 'walk' && !envUnderwater ? ship : null });
    } finally {
      if (closedBay) {
        nodePipeline.post.closedBay = closedBay = false;
        for (const group of hiddenBayBodies) group.visible = true;
        hiddenBayBodies.length = 0;
      }
      giantOcclusion.restore();
    }
    if (rendered && photoActive) photoMode.afterDraw(renderer.domElement);
    else if (rendered && fieldCamera?.active) fieldCamera.afterDraw(renderer.domElement);
  });
  return rendered;
}

// Finish only requested, invisible meshes in a GPU wait. LOD selection,
// publication and morphing remain synchronous with the simulation tick.
function streamWhileWaiting(budgetMs) {
  if (paused || contextLost || document.hidden) return false;
  if (flushChunkQueue(budgetMs)) lastBuildFrame = frameNo;
  return pendingChunks() > 0;
}

// Leave the last complete world frame with the compositor. Menu input,
// settings comparisons and the controller have their own event loops.
let menuFramesLeft = 2;
function frame(rafTs) {
  // Do not block DOM input on a cold pipeline or an upload to its busy
  // queue. The compositor retains the previous frame until the GPU is ready.
  if (paused && photoMode.preparingGpu) {
    requestAnimationFrame(frame);
    return;
  }
  if (captureDriver?.hold && loadingCleared) {
    captureDriver.manual = true;
    return;
  }
  const menu = loadingCleared && !heroTransitionActive && !photoMode.active
    && !captureDriver && !scenicVisit && !contextLost
    && (paused || ui.els.graphicsPanel?.classList.contains('hidden') === false);
  if (!menu) menuFramesLeft = 2;
  else if (pendingViewportResize || pipelineResizePending) menuFramesLeft = 6;
  else if (menuFramesLeft === 0 && !comingRound()) {
    // Consume wall time so resuming at the next refresh is a normal step.
    clock.getDelta();
    requestAnimationFrame(frame);
    return;
  } else menuFramesLeft = Math.max(0, menuFramesLeft - 1);
  try {
    updateFrame(rafTs);
  } finally {
    if (nodePipeline.framePacer?.schedule) {
      const stream = loadingCleared && !debugBuildBudgetMs && pendingChunks() > 0;
      nodePipeline.framePacer.schedule(frame, stream ? streamWhileWaiting : null);
    } else requestAnimationFrame(frame);
  }
}

// Preserve the pilot's order of operations: station hull, fold and terrain
// assist, swept ground contact, then the compact object and stellar cushions.
function guardFlight(nav, dt, port, portRange, voyaging, terrainFollowing) {
  if (!ship.debugHidden && portRange < 90000) {
    port.guardFlight(flightStepStart, nav, !!shipView.helm || shipView.isCockpit());
  }
  if (!shipView.helm) finishManualStep(dt, port, terrainFollowing);
  // Sweep the camera's whole frame step against procedural terrain. Checking
  // only last frame's altitude allowed a low-FPS step to enter or cross a
  // narrow ridge before the next correction.
  if (nearest && !nearest.isGasGiant && !(voyaging && nearestAlt > 60000)) {
    const travel = flightStepStart.distanceTo(nav.pos);
    const steps = Math.min(12, Math.max(1, Math.ceil(travel / 3)));
    // The sea is a floor as well. The eye sits well above the keel, so it
    // may come closer to the water than to rock: the hull floats below it.
    const liquidRadius = flightLiquidRadius(nearest);
    const liquidFloor = liquidRadius === null ? -Infinity : liquidRadius - 3 + FLIGHT_EYE_OVER_WATER;
    for (let i = 1; i <= steps; i++) {
      flightProbeWorld.lerpVectors(flightStepStart, nav.pos, i / steps);
      nearest.worldPositionToLocal(flightProbeWorld, flightProbeLocal);
      const radius = flightProbeLocal.length();
      _up.copy(flightProbeLocal).multiplyScalar(1 / Math.max(radius, 1));
      const groundRadius = Math.max(nearest.surfaceRadius(_up), liquidFloor,
        radius + rockField.cliffHeight(nearest, flightProbeLocal));
      const clearance = radius - groundRadius;
      if (i === steps) nearestAlt = clearance;
      if (clearance >= 3) continue;
      const safeRadius = groundRadius + 3;
      nearest.localPositionToWorld(_up.multiplyScalar(safeRadius), nav.pos);
      nearest.localOffsetToWorld(_up.normalize(), _v);
      const inward = Math.min(0, nav.vel.dot(_v));
      nav.vel.addScaledVector(_v, -inward);
      nearestAlt = 3;
      flightTerrainContacts++;
      break;
    }
  }
  const nearBh = nearbyBlackHole(nav.pos);
  if (nearBh) {
    _v.copy(nav.pos).sub(nearBh.posUniv);
    const bhDist = _v.length();
    const minSafeRadius = nearBh.R * 2.85;
    if (bhDist < minSafeRadius) {
      if (bhDist < 1) _v.set(0, 0.25, 1);
      _v.normalize();
      nav.pos.copy(nearBh.posUniv).addScaledVector(_v, minSafeRadius * 1.06);
      nav.vel.addScaledVector(_v, Math.max(1800, -nav.vel.dot(_v) + 1800));
      ui.setHint(() => t('hazard.blackHole'), true);
      cancelPulseBurst();
    }
  }
  // Sightseeing-friendly stellar thermal cushion & corona exclusion barrier:
  // never clips into the photosphere, never damages shields, lets players
  // glide smoothly along the corona and solar prominences.
  const nearStar = nearbyStar(nav.pos);
  if (nearStar && nearStar.ratio < 3.0 && !voyaging) {
    const starView = nearStar.view;
    const starR = starView.spec.radiusRender;
    const minSafeR = starR * 1.52;
    const cushionR = starR * 1.95;
    const thermalR = starR * 2.65;
    _v.copy(nav.pos).sub(starView.positionUniv);
    const d = _v.length();
    if (d < 1) _v.set(0, 0.2, 1);
    else _v.multiplyScalar(1 / d);
    const radialSpeed = nav.vel.dot(_v);
    const nowMs = performance.now();

    if (pulseBurst && d < starR * 1.85 && pulseBurst.direction.dot(_v) < -0.15) {
      cancelPulseBurst();
    }
    if (d < minSafeR) {
      nav.pos.copy(starView.positionUniv).addScaledVector(_v, minSafeR);
      if (radialSpeed < 650) {
        nav.vel.addScaledVector(_v, 650 - radialSpeed);
      }
      cancelPulseBurst();
      if (nowMs - starThermalHintAt > 3500) {
        ui.setHint(() => t('hazard.corona'), true);
        starThermalHintAt = nowMs;
      }
      starThermalZoneActive = true;
    } else if (d < cushionR) {
      if (radialSpeed < 0) {
        const dampT = 1 - smoothstep(minSafeR, cushionR, d);
        nav.vel.addScaledVector(_v, -radialSpeed * clamp(dampT * dt * 6.5, 0, 0.92));
      }
      if (!starThermalZoneActive && nowMs - starThermalHintAt > 4000) {
        ui.setHint(() => t('hazard.coronaEnter', { name: localName(starView.spec.displayName) }), true);
        starThermalHintAt = nowMs;
      }
      starThermalZoneActive = true;
    } else if (d < thermalR) {
      if (!starThermalZoneActive && nowMs - starThermalHintAt > 5000) {
        ui.setHint(() => t('hazard.coronaNear', { name: localName(starView.spec.displayName) }), true);
        starThermalHintAt = nowMs;
      }
      starThermalZoneActive = true;
    } else {
      starThermalZoneActive = false;
    }
  } else {
    starThermalZoneActive = false;
  }
}

function finishManualStep(dt, port, terrainFollowing) {
  // Sweep along the velocity vector, even in reverse or free-look. Only
  // warn, never brake because of an empty bounding volume or the camera.
  const speed = spaceCtl.speed;
  const warningRange = spaceCtl.stopDistance + speed * 2;
  if (!port || nav.pos.distanceToSquared(port.posUniv) > (warningRange + portReach(port)) ** 2 || speed < 3 || pulseBurst || spaceCtl.voyage) {
    structureAhead = false;
    hazardCheck = 0;
  } else if ((hazardCheck -= dt) <= 0) {
    hazardCheck = .16;
    flightPath.copy(spaceCtl.travelVelocity).normalize();
    structureAhead = portPulseRange(port, nav, flightPath,
      warningRange, shipView.isCockpit(), 'forecast') < warningRange;
  }
  if (pulseBurst?.charging && !keys.Space) {
    releasePulseCharge();
  }
  if (pulseBurst?.charging) {
    // Holding: the fold waits just before the jump while the charge builds.
    pulseBurst.holdTime += dt;
    pulseBurst.elapsed = Math.min(PULSE_TIMING.hold, pulseBurst.elapsed + dt);
    pulseBurst.charge = Math.min(pulseChargeFromHold(pulseBurst.holdTime), affordablePulseCharge());
    audio.pulseCharge?.(pulseBurst.charge);
  } else if (pulseBurst) {
    // A fold, not a sprint: almost all of the distance is covered inside the
    // short window where the starflow is longest (see transit.js).
    pulseBurst.elapsed += dt;
    pulseBurst.charge = Math.max(0, pulseBurst.charge - dt * 4.5);
    const progress = pulseDisplacement(pulseBurst.elapsed);
    const step = pulseBurst.distance * Math.max(0, progress - pulseBurst.progress);
    const safeStep = portPulseRange(port,nav,pulseBurst.direction,step,shipView.isCockpit(),'step');
    nav.pos.addScaledVector(pulseBurst.direction,safeStep);
    if (safeStep < step) {
      cancelPulseBurst();
    } else {
      pulseBurst.progress = progress;
      if (pulseBurst.elapsed >= PULSE_TIMING.total) pulseBurst = null;
    }
    pulseActive = !!pulseBurst;
  }
  if (terrainFollowing) {
    terrainFollow.update(nearest, nav, dt, {
      cockpit: shipView.isCockpit(),
      playerPitchRate: spaceCtl.angularVelocity.x,
      thrustPose: ship.thrustPose,
      liquidRadius: flightLiquidRadius(nearest),
      floatable: hasFloatableSea(nearest),
      liftCommand: spaceCtl.liftCommand,
      thrusting: Math.abs(spaceCtl.throttleInput) > 0.05 || spaceCtl.boostLevel > 0,
    });
  } else {
    terrainFollow.reset();
  }
}

function flightEnvironment(helm) {
  const env = pilotEnv, p = nearest;
  if ((env.body?.planet ?? null) !== p) {
    env.body = p ? { planet: p, posUniv: p.posUniv, R: p.R, gas: p.isGasGiant,
      airHeight: p.atmoMesh || p.isGasGiant ? p.atmoHeight : 0, seaRadius: p.hasLiquid ? p.seaRadius : -Infinity } : null;
    env.canopy = 0;
    env.forest = null;
  }
  if (p?.flora?.trees && env.forest !== p.flora.trees) {
    env.forest = p.flora.trees;
    for (const [i, tree] of farFlora.speciesForField(p).entries()) {
      if (tree) env.canopy = Math.max(env.canopy, tree.height * tallestForm(pickedKind(i)));
    }
  }
  env.field = spaceCtl.fieldSpeed > 0;
  env.altitude = p?.hasLiquid ? Math.min(nearestAlt, helm.pos.distanceTo(p.posUniv) - p.seaRadius) : nearestAlt;
  if (autopilot.obstacleTime <= .1) {
    const list = env.obstacles, sys = universe.system;
    list.length = 0;
    for (const port of sys.ports) list.push({ centre: port.posUniv, radius: portReach(port), clearance: point => port.clearance(point) });
    for (const star of sys.starViews) list.push({ centre: star.positionUniv, radius: star.spec.radiusRender * 1.95 });
    for (const hole of sys.compactObjects) list.push({ centre: hole.posUniv, radius: hole.R * 2.85 });
    for (const body of universe.planets()) {
      const ring = body.ringSpec;
      if (!ring?.present || !body.ringNormalLocal) continue;
      list.push({ centre: body.posUniv, radius: ring.outerR, inner: ring.innerR, thickness: 1200,
        normal: body.ringNormalLocal.clone().applyQuaternion(body.frameOrientation) });
    }
  }
  return env;
}

let lastPilotMode;
function pilotMode() {
  if (spaceCtl.program) return 'way';
  if (spaceCtl.fieldSpeed > 0) return 'field';
  if (autopilot.stopping && shipView.helm.vel.length() > .1) return 'stopping';
  return autopilot.mode;
}

function pilotHint(keys) {
  const mode = lastPilotMode = pilotMode();
  const speed = Math.round(shipView.helm.vel.length());
  const way = mode === 'way' && worldCourse.way(flightPose()), name = way && placeHereName();
  return () => t(`pilot.${mode}`, { speed, name, eta: way ? etaWords(way.seconds) : '' }) + (keys ? ' · ' + keys() : '');
}

function releaseHelm() {
  shipView.helm = null;
  autopilot.reset();
  pilotEnv.body = pilotEnv.forest = null;
  pilotEnv.obstacles.length = 0;
}

function leaveHelm() {
  standAfterPulse = false;
  // At speed with somewhere to go, the ship goes on there by herself.
  if (!spaceCtl.program && spaceCtl.cruise) worldCourse.engage(nav, true);
  if (!shipView.standUp(nav)) return;
  if (!spaceCtl.program) spaceCtl.releaseToAutopilot();
  autopilot.engage(shipView.helm, flightEnvironment(shipView.helm));
  setState('shipwalk');
}

function flyUnattended(dt, helm) {
  const woken = updateSleep(helm);
  if (woken === 'put') return;
  const port = currentPort();
  const range = port?.clearance(helm.pos) ?? Infinity;
  flightStepStart.copy(helm.pos);
  if (spaceCtl.program || woken) {
    // The same controls as ever, with nobody's hand on them.
    if (!woken) {
      aboutFlight(helm);
      spaceCtl.nav = helm;
      worldCourse.fly(dt, helm, false);
      if (spaceCtl.program) spaceCtl.update(dt);
      spaceCtl.nav = nav;
    }
    if (spaceCtl.program) {
      guardFlight(helm, dt, port, range, false, false);
      if (pilotMode() !== lastPilotMode) ui.setHint(pilotHint(), false);
      return;
    }
    spaceCtl.releaseToAutopilot();
    autopilot.engage(helm, flightEnvironment(helm));
    lastPilotMode = pilotMode();
  }
  const env = flightEnvironment(helm);
  if (nearest) spaceCtl.surfaceUp.subVectors(helm.pos, nearest.posUniv).normalize();
  spaceCtl.atmosphereFactor = nearest?.atmoMesh ? 1 - smoothstep(.42, 1.12, nearestAlt / Math.max(1, nearest.atmoHeight)) : 0;
  spaceCtl.density = nearest?.atmoMesh ? clamp(nearest.atmoDensity, 0, 1.4) : 0;
  autopilot.update(helm, env, dt);
  if (env.field) {
    const course = spaceCtl.course;
    course.reset();
    course.axis.copy(spaceCtl.fieldAxis);
    spaceCtl.forecast(spaceCtl, helm);
    const room = Math.max(1, Math.min(course.wall, course.ring) - 2000 - helm.vel.length() * 3);
    spaceCtl.exitBrake = Math.max(spaceCtl.exitBrake, spaceCtl.fieldSpeed ** 2 / (2 * room));
  }
  spaceCtl.updateField(dt, helm);
  guardFlight(helm, dt, port, range, false, false);
  spaceCtl.throttleInput = autopilot.drive;
  spaceCtl.liftInput = autopilot.lift;
  if (autopilot.rampRequested) lowerRampAtRest(helm);
  else if (pilotMode() !== lastPilotMode) ui.setHint(pilotHint(), false);
}

// What the controls are told of the air and the world about them, ahead of every step.
function aboutFlight(pose) {
  spaceCtl.atmosphereFactor = nearest?.atmoMesh
    ? 1 - smoothstep(0.42, 1.12, nearestAlt / Math.max(nearest.atmoHeight, 1))
    : 0;
  if (nearest) {
    // Altitude sets fold reach. Manual thrust is independent of this scale.
    const h = Math.max(nearest.atmoHeight, 1);
    const alt = Math.max(0, nearestAlt);
    const upWeight = nearest.isGasGiant ? nearest.environment.upWeight(nearestAlt) : 1;
    if (upWeight > 0) spaceCtl.surfaceUp.copy(pose.pos).sub(nearest.posUniv).normalize();
    // Blend in across the atmosphere and become firm near terrain. This is
    // a roll-only correction; pitch and heading remain player-controlled.
    spaceCtl.horizonAssist = upWeight * (1 - smoothstep(0.16, 0.95, alt / h));
    const surfaceScale = clamp(38 + Math.pow(alt, 0.58) * 0.32, 38, 620);
    const orbitalScale = clamp(650 + alt * 0.018, 650, 220000);
    const orbitalBlend = smoothstep(0.72, 3.5, alt / h);
    spaceCtl.speedScale = lerp(surfaceScale, orbitalScale, orbitalBlend);
  } else {
    spaceCtl.speedScale = 220000;
    spaceCtl.horizonAssist = 0;
  }
  spaceCtl.atmoHeight = nearest?.atmoMesh ? nearest.atmoHeight : 0;
  spaceCtl.density = nearest?.atmoMesh ? clamp(nearest.atmoDensity, 0, 1.4) : 0;
  spaceCtl.altitude = driveClearance(nearest, nearestAlt);
  const over = worldCourse.tell(spaceCtl.program?.body ?? nearest, pose);
  // Crossing a world at speed she keeps its horizon under her, higher than its air reaches.
  if (over && (spaceCtl.program || spaceCtl.cruise)) spaceCtl.horizonAssist = Math.max(spaceCtl.horizonAssist, .8 * (1 - smoothstep(.6, 1.2, over.high / over.R)));
}

function followFlightFrame(pose, encounter) {
  const body = referenceBody;
  cruiseFrame = body;
  const dq = followBody(pose, body, referenceBodyPos, _v,
    referenceBodyFrameValid ? referenceBodyFramePrev : null, encounter, _q);
  if (dq) {
    spaceCtl.fieldAxis.applyQuaternion(dq);
    if (shipView.helm) autopilot.rotate(dq);
  }
  if (riftRoute && !riftRoute.arrived) {
    riftEntranceUniv.add(_v);
    prevNavPos.add(_v);
    if (dq) {
      riftEntranceUniv.sub(body.posUniv).applyQuaternion(dq).add(body.posUniv);
      riftOrientation.premultiply(dq);
      prevNavPos.sub(body.posUniv).applyQuaternion(dq).add(body.posUniv);
    }
  }
}

// The title and the first look round the hall are watched, and most of what is still to be
// compiled is for later. When nothing more of it is owed, programs go through all at once again.
let openingShares = false;
function shareOpening() {
  if (!arrival) return;
  openingShares = true;
  shareThreads(2);
}

function updateFrame(rafTs) {
  const shot = captureDriver?.manual ? captureDriver : null;
  if (scenicVisit) {
    if (!scenicVisit.started && scenicVisit.anchor) {
      nav.pos.copy(scenicVisit.position);
      nav.quat.copy(scenicVisit.pose);
      nav.vel.setScalar(0);
    }
    openVisit();
  }
  const frameCpuStart = performance.now();
  if (nodePipeline.world) nodePipeline.world.uploadBytes = 0;
  const realDt = shot ? shot.dt : clock.getDelta();
  // Frames requested by a menu still take the normal render path with
  // simulation time frozen when paused.
  // The controller's quick wheel slows the world while it is open.
  const rawDt = paused || fieldCamera?.open ? 0 : realDt * padState.timeScale;     // (nothing stirs while the shutter is open)
  // Keep slow-frame input responsive without allowing a tab-resume spike to
  // tunnel through terrain. A 100 ms ceiling still gives stable collision at
  // the browser game's supported low-quality floor.
  const dt = shot ? realDt : clamp(rawDt, 0.0001, 0.1);
  frameNo++;
  // The map owns an opaque full-screen WebGL surface and its own RAF. Rendering
  // the universe underneath doubled GPU work for pixels nobody could see.
  if (starMap?.isOpen || fleet.isOpen) {
    presentedFrames.suspend(performance.now());
    // Even though the 3D universe is skipped while the star map covers the
    // screen, the BGM director must still run so it can switch to the starmap
    // theme (and back when the map closes).
    const heroActiveMap = document.body.classList.contains('hero-active');
    radio.setHeroActive(heroActiveMap);
    radio.setInShip(isShipRadioState(state));
    radioUI.setAvailable(false);
    music.setExternalOverride(radio.isOverridingBgm());
    music.update({
      dt: rawDt,
      state,
      heroActive: heroActiveMap,
      starmapOpen: !!starMap?.isOpen,
    });
    return;
  }

  // Advance the universe clock only during active play. The world
  // is updated before controls so a walker remains attached to the moving body.
  const preview = arrival && (arrival.shot === 'orbit' || arrival.shot === 'gate');
  if (arrival && !document.hidden) arrival.tick(dt);
  if (photoMode.active && photoMode.armed && !scenicVisit) {
    // Only the ephemeris advances while armed. The aircraft stays paused.
    celestialClock.hours += Math.min(0.1,realDt) * celestialClock.scale / 3600;
  }
  celestialClock.update(rawDt, !photoMode.active && !preview);
  updateTimeWarp();
  worldCourse.update(dt);
  // Sample both ends of this tick in the same frame. Even at G speed
  // a lateral moon can be nearest for most of a giant approach. Keep
  // actual proximity separate for the HUD, collision and braking.
  const pose = flightPose();
  const encounter = !arrival && !riftRoute && inFlight()
    && (giantRingFrame(universe.planets(), pose.pos) || (spaceCtl.cruise &&
      giantCruiseFrame(universe.planets(), nearest, pose.pos, flightPath.set(0, 0, -1).applyQuaternion(pose.quat))));
  if (encounter) {
    referenceBody = encounter;
    referenceBodyPos.copy(encounter.posUniv);
    referenceBodyFramePrev.copy(encounter.frameOrientation);
    referenceBodyFrameValid = true;
  }
  // Under way the voyage carries its own frame from body to body.
  const voyaging = !arrival && state === 'space' && spaceCtl.voyage?.flying;
  const followFrame = !shot && !arrival && !voyaging && inFlight() && referenceBody
    && pose.pos.distanceTo(referenceBodyPos) < Math.max(referenceBody.R * 10, referenceBody.atmoHeight * 5);
  if (farCrossing) crossStars();
  // Bound for one star, the ship passes others without stopping.
  universe.update(pose.pos, !arrival && !spaceCtl.voyage?.plan?.cross && inFlight(), preview ? TITLE_HOURS : celestialClock.hours);
  const { far } = spaceCtl.voyage?.goal || voyageNav.goal || {};
  if (far && far === warpPreparedSystem) far.updateCelestial(celestialClock.hours);
  if (shot) engineScript = shot.place();
  if (preview && !arrival.reduced) arrival.port.seconds += arrival.idle;
  if (arrival) frameArrival();
  if (departure) {
    departure.attach();
    if (state==='hangar' && paused) departure.walk(0,keys);
  }
  cruiseFrame = null;
  if (voyaging) spaceCtl.voyage.place(nav);
  if (followFrame && universe.planets().includes(referenceBody)) {
    followFlightFrame(pose, encounter);
  }
  updateShipFloat(paused ? 0 : dt);
  if (ship.parkedPlanet && universe.planets().includes(ship.parkedPlanet)
      && ship.parkedLocal && ship.parkedPosUniv && !ship.orbitalStandby) {
    ship.parkedPlanet.localPositionToWorld(ship.parkedLocal, ship.parkedPosUniv);
    ship.parkedQuat.copy(ship.parkedPlanet.frameOrientation).multiply(ship.parkedLocalQuat);
  }
  if (landingAfter && !landingAfter(paused ? 0 : dt)) landingAfter = null;
  if (paused && state === 'walk' && walkCtl.planet && universe.planets().includes(walkCtl.planet)) {
    walkCtl.planet.localPositionToWorld(walkCtl.posLocal, nav.pos);
    nav.quat.copy(walkCtl.planet.frameOrientation).multiply(walkCtl.quat);
  } else if (paused && state === 'skydive' && skydiveCtl.active && skydiveCtl.planet
      && universe.planets().includes(skydiveCtl.planet)) {
    skydiveCtl.planet.localPositionToWorld(skydiveCtl.posLocal, nav.pos);
    nav.quat.copy(skydiveCtl.planet.frameOrientation).multiply(skydiveCtl.quat);
  }

  // nearest body & altitude
  nearest = state === 'walk' && walkCtl.planet ? walkCtl.planet
    : state === 'skydive' && skydiveCtl.planet ? skydiveCtl.planet
    : (state === 'landed' || state === 'shipwalk' || state === 'landing' || state === 'takeoff')
      && ship.parkedPlanet && universe.planets().includes(ship.parkedPlanet)
      ? ship.parkedPlanet : null;
  // A black-hole destination is a compact object, not a planet: it has no
  // terrain frame and must never become the flight reference body.
  if (state === 'warp' && typeof warpRevealBody?.altitudeAt === 'function') nearest = warpRevealBody;
  if (!nearest) nearest = nearestPublishedBody(universe.planets(), pose.pos);
  if (nearest) {
    _v.copy(pose.pos).sub(nearest.posUniv);
    nearestAlt = nearest.altitudeAt(_v);
  } else nearestAlt = Infinity;
  const prevRef = referenceBody;
  referenceBody = nearest;
  if (nearest) {
    referenceBodyPos.copy(nearest.posUniv);
    referenceBodyFramePrev.copy(nearest.frameOrientation);
  }
  // 仅在连续跟踪同一颗天体时启用自转跟随，目标切换的本帧跳过增量。
  referenceBodyFrameValid = !!nearest && nearest === prevRef;

  // controls / state integration — skipped while paused so player input and
  // any dt-driven drift stay disconnected from the frozen simulation.
  let boardedViaRamp = false;
  if (!shot && !paused && !arrival && state === 'space') {
    aboutFlight(nav);
    // A place chosen from far off is one over this world, once she is here.
    if (spaceCtl.world && !spaceCtl.voyage && voyageNav.goal?.body === spaceCtl.world.body && voyageNav.goal.destination?.kind === 'coordinates') bindPlace(voyageNav.goal.body, voyageNav.goal.destination);
    // Distance-adaptive fold reach near stars so skimming a 18,000+ km corona
    // conveys monumental scale instead of zipping through in two seconds.
    const nearStarBefore = nearbyStar();
    if (nearStarBefore && nearStarBefore.ratio < 14) {
      const starR = nearStarBefore.view.spec.radiusRender;
      const starClearance = Math.max(0, nearStarBefore.dist - starR * 1.52);
      const starScale = clamp(1400 + starClearance * 0.02, 1400, 220000);
      spaceCtl.speedScale = Math.min(spaceCtl.speedScale, starScale);
    }
    const port = currentPort();
    const portRange = port?.clearance(nav.pos) ?? Infinity;
    if (portRange < 90000) {
      spaceCtl.speedScale = Math.min(spaceCtl.speedScale, 28 + portRange * 0.095);
    }
    pulseActive = !!pulseBurst;
    // Terrain following applies low over solid ground, even without air,
    // and never while the controller is holding position.
    const terrainFollowing = terrainFollowEnabled && !voyaging && !!nearest && !nearest.isGasGiant
      && nearestAlt < 5500 && !spaceCtl.holdingPosition?.();
    spaceCtl.speedCeiling = terrainFollowing ? terrainFollow.speedCeiling : Infinity;
    // Only flying under conventional power picks up shear. Let the
    // dampers hold a stationary ship and give X and G full authority.
    if (nearest?.isGasGiant && nearestAlt < .06 * nearest.R && !spaceCtl.holdingPosition()
        && !spaceCtl.cruise && !spaceCtl.fieldSpeed && !spaceCtl.braking && !pulseBurst && !spaceCtl.voyage) {
      const flow = nearest.environment.sample(nearest.worldPositionToLocal(nav.pos, _v), null, giantTelemetry);
      nearest.localOffsetToWorld(flow.wind, giantWind);
      const coupling = smoothstep(5, 65, nav.vel.length()) * (1 - Math.exp(-dt * .025));
      nav.vel.lerp(giantWind, coupling);
    }
    flightStepStart.copy(nav.pos);
    const wasCruising = spaceCtl.cruise;
    worldCourse.fly(dt, nav, true);
    spaceCtl.update(dt);
    if (wasCruising && !spaceCtl.cruise && !spaceCtl.program) ui.setHint(spaceControlHint, false);
    voyageNav.update(dt);
    voyageStep.copy(nav.pos);
    guardFlight(nav, dt, port, portRange, voyaging, terrainFollowing);
    if (standAfterPulse && !pulseBurst && !spaceCtl.voyage) leaveHelm();
    // Whatever ground or structure pushed back stays with the voyage.
    if (spaceCtl.voyage?.flying) spaceCtl.voyage.absorb(_v.copy(nav.pos).sub(voyageStep), dt);
  } else if (!paused && !arrival && state==='hangar') {
    const wasGrounded=departure.grounded;
    wristMap.steady(departure, dt);
    const boarded=departure.walk(dt,keys);
    if (!wasGrounded && departure.grounded) surfaceGameplay.onWalkLand();
    if (boarded) {
      boardedViaRamp=true;
      setState('shipwalk');
    }
  } else if (!paused && departure && state==='takeoff') {
    const docking=departure.returning;
    const touched=departure.touched;
    const released=docking ? departure.dock(dt) : departure.advance(dt,keys);
    if (docking && departure.touched && !touched) { audio.cue('touchdown'); audio.cue('gear-load'); }
    scriptedFlightSpd=departure.speed;
    takeoffEngineBoost=docking ? 0 : THREE.MathUtils.smoothstep(departure.elapsed,5.6,7.8)*(.12+.46*departure.speed/95);
    if (released && docking) {
      landedRequireKeyRelease=Boolean(keys.KeyW || keys.Space);
      setState('landed');
    } else if (released) {
      const {throttle,boost,exitStick}=departure;
      departure=null;
      boostVisual=Math.max(boostVisual,takeoffEngineBoost);   // the drives burn on as they were
      takeoffEngineBoost=scriptedFlightSpd=0;
      setState('space');
      spaceCtl.resumeLaunch(throttle,boost,exitStick);
      // The first time out of the gate has the name of the game over it.
      if (!farshore.record.out) { farshore.record.out = 1; farshore.record.save(); ui.showFilmTitle(); }
      else if (!shipView.isCockpit() && tutorialHintsEnabled()) {
        ui.setHint(() => t('hint.launched'));
      }
    }
  } else if (!paused && state === 'landed') {
    if (landedRequireKeyRelease && !keys.KeyW && !keys.Space) landedRequireKeyRelease = false;
    if (!landedRequireKeyRelease && shipView.seatT >= 1 && (keys.KeyW || keys.Space)) {
      launchParkedShip();
    }
  } else if (!paused && shipView.helm) {
    flyUnattended(dt, shipView.helm);
  } else if (!paused && state === 'skydive') {
    cancelPulseBurst();
    skydiveCtl.update(dt);
    if (skydiveCtl.active && skydiveCtl.planet) {
      skydiveCtl.planet.localPositionToWorld(skydiveCtl.posLocal, nav.pos);
      nav.quat.copy(skydiveCtl.planet.frameOrientation).multiply(skydiveCtl.quat);
    }
  } else if (!paused && state === 'walk') {
    cancelPulseBurst();
    // (with the radio's panel open its keys are not the car's: she rolls on by herself)
    wristMap.steady(walkCtl, dt);
    const minded = !screenUp() && !starMap?.isOpen; if (!outings.carry(dt, minded ? keys : NO_KEYS, minded)) walkCtl.update(dt);
    walkCtl.planet.localPositionToWorld(walkCtl.posLocal, nav.pos);
    nav.quat.copy(walkCtl.planet.frameOrientation).multiply(walkCtl.quat);
    boardedViaRamp = !outings.aboard && tryEnterShipFromRamp();
  }
  // Export parked-seat and interior-walk nav BEFORE stepTweens, LOD, scatter,
  // farFlora and ambience read nav.pos; otherwise planetary orbital motion
  // (~300–650 m/frame at 60x cosmic time) leaves vegetation and terrain one
  // frame behind the rendered camera, misclassifying nearby trees into 8.5x
  // far foliage cards that slice through the cabin and dither-flicker with dt.
  const shipLanded = !ship.orbitalStandby && !!ship.parkedPosUniv && ship.parkAmt > 0.98;
  if (!paused && state === 'shipwalk') wristMap.steady(shipView, dt, 'walkPitch');
  shipView.tick(paused ? 0 : dt, {
    nav,
    boardedViaRamp,
    landed: shipLanded,
    seatedOnPad: state === 'landed',
    planet: ship.parkedPlanet,
  });
  if (state === 'spacewalk') updateSpacewalk(paused ? 0 : dt);
  if (state === 'shipwalk' && ship.afloat && ship.parkedPlanet) {
    const body = ship.parkedPlanet;
    body.localPositionToWorld(walkCtl.keepOverWater(body, body.worldPositionToLocal(nav.pos, _v)), nav.pos);
  }
  if (!skydiveCtl.active && skydiveCtl.rig) {
    skydiveCtl.settle(paused ? 0 : dt, nav, universe.planets());
    skydiveCtl.showRampPose(state === 'shipwalk' && shipView.shipwalk && shipView.seatT >= 1 && ship.hoverMode === 'high'
      ? shipView.rampPush : 0, ship.parkedPlanet, nav, nearestAlt);
  }
  if (state === 'shipwalk' && shipView.pendingSurfaceExit && !paused) {
    if (departure) {
      departure.leaveShip();
      setState('hangar');
    } else handOffRampExitToSurface();
  } else if (state === 'shipwalk' && !shipView.shipwalk && !paused) {
    if (shipLanded) {
      landedRequireKeyRelease = Boolean(keys.KeyW || keys.Space);
      setState('landed');
    } else {
      setState('space');
    }
  }
  ship.liftDemand = holdingUp()?.lift ?? 0;
  // Gameplay/collision tweens use the bounded simulation delta. The title
  // pull-back is explicitly wall-clock driven, so a temporary shader/LOD long
  // frame cannot stretch a 2.8 s shot into a 13 s apparent freeze.
  stepTweens(dt);
  updateRiftRoute(dt);
  updateDestinationMarker();
  updateSightMarker(dt);
  updateSkyPick(dt);

  // The ship reactor recharges pulse energy after a short thermal cooldown.
  // Recharge continues while landed so pulse fuel can never become a dead-end
  // resource that requires restarting the session.
  if (DEV_INFINITE_PULSE) {
    pulseFuel = PULSE_FUEL_MAX;
    pulseRechargeDelay = 0;
  } else if (!pulseActive) {
    pulseRechargeDelay = Math.max(0, pulseRechargeDelay - dt);
    if (pulseRechargeDelay <= 0 && pulseFuel < PULSE_FUEL_MAX) {
      pulseFuel = Math.min(PULSE_FUEL_MAX, pulseFuel + dt * 7.0);
    }
  }

  weaponTrigger = state === 'space' && (spaceCtl.firing || spaceCtl.firePressed);
  spaceCtl.firePressed = false;

  const exitBoost = state === 'takeoff' && departure ? departure.boost : 0;
  const boostTarget = state === 'space' ? spaceCtl.boostLevel : exitBoost;
  boostVisual += (boostTarget - boostVisual) * (1 - Math.exp(-dt * (boostTarget ? 7.5 : 8.5)));
  weaponVisual += ((weaponTrigger ? 1 : 0) - weaponVisual) * (1 - Math.exp(-dt * 16));
  updateTransitChannels(dt);
  if (state === 'warp') {
    // The warp timeline owns the lens outright; it is already continuous.
    camera.fov = BASE_FOV + shipView.fovOffset() + transitChannels.fov;
    camera.updateProjectionMatrix();
  } else if (state === 'skydive') {
    const skydiveTarget = applyOpticalZoomFov(BASE_FOV + skydiveCtl.fovOffset(), shipView.fpZoom);
    const skydiveRate = shipView.isFirstPersonZoomed() ? 16 : 7.5;
    camera.fov += (skydiveTarget - camera.fov) * (1 - Math.exp(-dt * skydiveRate));
    camera.updateProjectionMatrix();
  } else if (state === 'spacewalk') {
    camera.fov += (applyOpticalZoomFov(BASE_FOV, shipView.fpZoom) - camera.fov) * (1 - Math.exp(-dt * (shipView.isFirstPersonZoomed() ? 16 : 6)));
    camera.updateProjectionMatrix();
  } else if (state === 'walk' && outings.aboard) {
    // (on foot the lens is the weapons', which are put away in here)
    const lens = seenFromBehind() ? 1 : shipView.fpZoom;
    camera.fov += (applyOpticalZoomFov(BASE_FOV + outings.fov, lens) - camera.fov) * (1 - Math.exp(-dt * (shipView.isFirstPersonZoomed() ? 16 : 5)));
    camera.updateProjectionMatrix();
  } else if (state === 'space' || state === 'hangar' || state === 'shipwalk' || state === 'landed' || state === 'landing' || state === 'takeoff') {
    const riftFov = riftRoute && !riftRoute.arrived ? riftPortal.open.flash * 3.0 : 0;
    const fpLens = state === 'hangar' || shipView.shipwalk || shipView.isCockpit();
    // A voyage shapes its own lens to a few hundredths of a second.
    let fovResponse = state === 'space' && spaceCtl.voyage?.flying ? 60 : (pulseBurst || pulseEchoes.length) ? 30
      : (state === 'landing' && (shipView.landingFovBlend !== null || shipView.landingLens !== null)) ? 18 : 6.2;
    const fovSpeedLimit = DRIVE.boostLimit;
    const speedRatio = state === 'space'
      ? clamp(nav.vel.length() / Math.max(fovSpeedLimit, 1), 0, 1) : 0;
    const cockpitView = shipView.isCockpit();
    const highSpeed = state === 'space' ? smoothstep(360, 2400, nav.vel.length()) : 0;
    const cruiseFov = Math.pow(speedRatio, 1.35) * (cockpitView ? 1.9 : 2.8)
      + highSpeed * (cockpitView ? 3 : 4.2);
    // Under power she pulls the lens open and it swings to rest; a voyage has a lens of its own.
    const pulled = state === 'space' && !spaceCtl.voyage ? ship.weight?.lens : null;
    const boostFov = boostVisual * (cockpitView ? .6 : 1) + (pulled ? pulled.x * (cockpitView ? .5 : 1) : 0);
    if (pulled) fovResponse = Math.max(fovResponse, Math.min(24, 3 * Math.abs(pulled.v)));
    const rawTargetFov = state === 'hangar' ? (opening.film ? FILM.fov : BASE_FOV)
      : BASE_FOV + shipView.fovOffset() + boostFov + cruiseFov + transitChannels.fov + riftFov;
    const targetFov = fpLens ? applyOpticalZoomFov(rawTargetFov, shipView.fpZoom) * wristMap.map.lens() : rawTargetFov;
    if (fpLens && (shipView.isFirstPersonZoomed() || (state !== 'space' && Math.abs(targetFov - camera.fov) > .35))) {
      fovResponse = Math.max(fovResponse, 16);
    }
    if (opening.sudden) fovResponse = 1e4;
    // just out of a hangar, under power already: the lens has a second or two to open
    if (state === 'space' && ship.formationTime > 1 && ship.flightFormationBlend < 1) fovResponse = Math.min(fovResponse, 1.7);
    camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-dt * fovResponse));
    camera.updateProjectionMatrix();
  }
  document.body.classList.toggle('weapon-firing', weaponVisual > 0.12);

  // Deterministic development fixture: keep a constant-altitude tangent run
  // long enough for terrain/water LODs and the wake lifecycle to settle.
  updateDevWaterWakeFixture();
  if (shot) shot.lens();

  // Refresh altitude against the final post-control / post-tween nav.pos so
  // terrain LOD, scatter, farFlora and ambience never see pre-step coordinates.
  if (nearest) {
    _v.copy(nav.pos).sub(nearest.posUniv);
    nearestAlt = nearest.altitudeAt(_v);
  } else nearestAlt = Infinity;

  // true frame velocity (a warp moves nav.pos directly, not via nav.vel)
  if (frameNo > 2) _velActual.copy(nav.pos).sub(prevNavPos).multiplyScalar(1 / dt);
  // Building may add a final planet, habitats and sites under existing bodies.
  // Keep that entire registered batch hidden until its future WORLD is ready.
  if (deferredWorldPublication && deferredWorldPublication.system !== universe.system) {
    deferredWorldPublication.abandon();deferredWorldPublication = null;lastWorldPublicationSnapshot = null;
  }
  if (state !== 'warp' && performance.now() >= systemBuildResumeAt && !spaceCtl.voyage?.plan?.cross
      && universe.system && !deferredSystemBuildActive) {
    const system = universe.system;
    while (deferredSystemWarmQueue.length
        && deferredSystemWarmQueue[0].system !== system) deferredSystemWarmQueue.shift();
    if (deferredWorldPublication?.state !== 'build-failed') {
      const queued = deferredWorldPublication ? null : deferredSystemWarmQueue.shift();
      if (deferredWorldPublication || queued || !system.built) void runDeferredSystemPublication(system, queued?.body || null);
    }
  }

  const nearTerrain = nearest && nearestAlt < Math.max(nearest.atmoHeight * 2.4, 90000);
  const heavySurfaceBacklog = nearTerrain && nearest?.lod && pendingChunks(nearest.lod) > 12;
  // In narrow coastal valleys a coarse land triangle can cross the entire
  // channel. Let the shoreline catch up during a high-quality descent.
  const shorelineBacklog = heavySurfaceBacklog && !QUALITY_LOW && nearest.hasLiquid && nearestAlt < 18000;
  // When the player is near or on the ground and the terrain chunk directly
  // underfoot has not reached its target LOD yet, temporarily boost the build
  // slice so grass, trees, and feet never sit below a coarse triangle sheet.
  // Give the column underneath a head start on steep approaches. Keep the
  // true eye for culling and morphs, only advance local subdivision.
  const descentLead = nearTerrain && inFlight() && nearestAlt < 20000
    ? clamp(-spaceCtl.travelVelocity.dot(spaceCtl.surfaceUp) * 1.8, 0, Math.max(0, nearestAlt * .55)) : 0;
  const groundLodCatchup = nearTerrain && nearest?.lod && nearestAlt - descentLead < 2500
    && nearest.lod.groundLodDeficit > 0;
  const terrainBuildMs=debugBuildBudgetMs || (!loadingCleared
    ? QUALITY_LOW ? 5.5 : parallelOpening ? 24 : 110
    // Prepared meshes need only bounds and publication. Leave room for
    // newly visible GPU buffers, instead of spending the old noise budget.
    : heavySurfaceBacklog && nearest.lod.parallelSampling ? (groundLodCatchup ? 6 : 4.2)
    : groundLodCatchup ? (QUALITY_LOW ? 8 : 14)
    : shorelineBacklog ? 9 : heavySurfaceBacklog ? 4.2 : state === 'walk' ? 2.6 : nearTerrain ? 3.4 : 1.6);
  const waterBuildMs=nearest?.nearWaterPatch?.preferredBudget(nav.pos.distanceTo(nearest.posUniv)-nearest.seaRadius,dt)||0;
  // Share the existing surface allowance with the two scan producers.
  // Reserve only active rings. Spare time flows forward to live work.
  const floor = PLANT_STREAM_FLOOR_MS;
  const farMs = FARFLORA ? farFlora.streamBudgetMs : 0;
  sceneBuildBudget.begin(terrainBuildMs + waterBuildMs + scatter.streamBudgetMs + farMs, {
    terrain: terrainBuildMs, near: floor, far: FARFLORA ? floor : 0,
    rocks: rockField.planet ? floor : 0, plants: plantField.planet ? floor : 0,
  });
  // Render adapters consume the already-updated simulation frames.
  for (const p of universe.planets()) {
    // While the tunnel owns the frame, only the selected reveal body may
    // request terrain or volume work. Other destination bodies remain valid
    // scene objects but cannot consume frame time merely because the spline
    // crosses their orbit on the way in. The reveal body itself waits for the
    // braking window; before then its full globe is hidden by starflow and even
    // coarse LOD work is wasted frame time.
    if (state === 'warp' && warpRevealBody
        && (p !== warpRevealBody || !warpRevealActive)) continue;
    if (state === 'warp' && p === warpRevealBody && warpRevealCameraOffset) {
      // The spline starts many astronomical units away and approaches from the
      // same authored reveal side. Driving LOD from the instantaneous spline
      // position merges the route-prewarmed shell, then rebuilds it during the
      // final seconds. Keep the selected planet on its exact arrival camera
      // until control is returned to the player.
      _v.copy(warpRevealCameraOffset);
    } else {
      _v.copy(nav.pos).sub(p.posUniv);
    }
    p.lod.descentLead = p === nearest ? descentLead : 0;
    if (p === nearest && p.lod.viewForward && !p.noMorph) {
      // Last presented lens is intentional: it includes cockpit sway and
      // the free photo camera. The outer guard band leads quick turns.
      const m=camera.projectionMatrix.elements;
      const forward=p.lod.viewForward.set(0,0,-1).applyQuaternion(camera.quaternion);
      p.worldOffsetToLocal(forward,forward);
      p.lod.viewCone=1/Math.hypot(1,1/m[0],1/m[5]);
      p.lod.focalPx = .5 * window.innerHeight * (QUALITY_PROFILE.id === 'ultra' ? computeCeilingDpr() : renderDpr) * m[5];
      p.lod.opticalZoom = THREE.MathUtils.smoothstep(m[5], 1.85, 5);
    }
    p.lod.startupPriority = !loadingCleared && p === nearest;
    if (p.waterLod) {
      p.waterLod.startupPriority = !loadingCleared && p === nearest;
      if (p.nearWaterPatch) {
        p.nearWaterPatch.stageAttribute = nodePipeline.world?.gpuBuffer ? stageWaterAttribute : null;
      }
    }
    // While the loading screen covers the canvas, settle finished LOD morphs
    // without waiting 0.7 s per level of invisible geomorph animation.
    const lodDt = !loadingCleared || shot?.settling ? 2.0
      : photoMode.previewing ? Math.min(0.1, realDt) : dt;
    if (p.isGasGiant) p.dimLightning = gamePrefs.get().game.dimLightning || reduceMotion.matches;
    p.update(_v, lodDt, p === nearest, (p.isGasGiant && paused) || FREEZE || photoMode.active ? 0 : dt,sceneBuildBudget);
    // The destination ocean's first WebGPU production draw can synchronously
    // specialize the full physical water pipeline for nearly a second. During
    // stellar warp the planet is still covered by starflow and atmospheric
    // reveal, so keep only water LOD hidden until the first ordinary space
    // frame. Terrain, atmosphere, clouds and rings remain visible throughout.
    if (state === 'warp' && p === warpRevealBody) p.waterLod?.setVisible(warpRevealActive);
  }
  prewarmWorlds();
  tendGiants(realDt);
  if (nearest && !nearest.isGasGiant) {
    _v.copy(nav.pos).sub(nearest.posUniv);
    nearest.worldOffsetToLocal(_v, _v);
    nearest.terrainMaterial?.userData?.wgslWorld?.syncScars?.(_v, nearest.bodyId || nearest.seed);
    // Once the game is on the screen no frame stands still for a program of the full light.
    nodePipeline.lightWaits = loadingCleared && !shot;
    // From a ninth of its radius down a world is lit in full, and its ground and sea have
    // other programs for that. The frame that first draws with one waits for it, for
    // seconds when it is new to the machine. Compile them while the world is far off.
    if (loadingCleared && nodePipeline.prewarm && nearestAlt < 3 * nearest.R && !warmedGlobes.has(nearest)) {
      warmedGlobes.add(nearest);
      nodePipeline.prepare(() => nodePipeline.prewarm(nearest.group, camera, { programsOnly: true }))
        .catch(error => console.warn('globe prewarm failed', error));
    }
    const openingOrbit = loadingCleared && arrival && !QUALITY_LOW;
    if (stageNearScans && (openingOrbit || nearestAlt < 160000)) {
      stageNearScans();
      stageNearScans = null;
    }
    // A selected course can change many times in the map. Only grow the
    // destination after the drive engages, or on entering a low orbit.
    const goal = spaceCtl.voyage?.goal;
    const destination = goal?.body || goal?.far?.bodyById.get(goal.bodyId);
    const prepareLeaves = gpuVegetation && FARFLORA && loadingCleared && !arrival;
    if (destination?.lod && destination !== nearest && !destination.isGasGiant
        && destination.type !== 'artificialHabitat' && !destination.flora && !destination.nursery) {
      raiseTrees(destination, prepareLeaves);
    }
    const approaching = loadingCleared && !arrival && nearestAlt < nearest.R;
    if ((openingOrbit || approaching || nearestAlt < 300000)
        && !nearest.flora && !nearest.nursery && nearest.type !== 'artificialHabitat') {
      raiseTrees(nearest, prepareLeaves);
    }
    // Keep the normal hidden high-altitude field. Stagger the two uploads
    // and let the existing approach prewarm see the actual near meshes.
    if (openingOrbit && gpuVegetation && (nearest.nursery || nearest.flora)) {
      if (FARFLORA && farFlora.planet !== nearest) farFlora.setPlanet(nearest);
      else if (scatter.planet !== nearest) scatter.setPlanet(nearest);
    }
    if (loadingCleared && !arrival && inFlight() && !paused) {
      if (nearestAlt < 98000) rockField.prepareApproach(nearest);
      if (nearestAlt < 38000) plantField.prepareApproach(nearest);
    }
    // Plant streams always get a small floor. A water-patch overrun on a
    // coastal frame used to leave them a zero grant frame after frame, so the
    // grass ring or the forest stopped filling in until the player stopped.
    if (gpuVegetation) {
      const scale=renderer.domElement.height*Math.abs(camera.projectionMatrix.elements[5])/1200;
      scatter.field.focalScale=farFlora.field.focalScale=scale;
    }
    sceneBuildBudget.run('near',scatter.streamBudgetMs,
      budget=>scatter.update(nearest?.type === 'artificialHabitat' ? null : nearest, _v, nearestAlt,
        budget), floor);
    if (scatter.planet) {
      prewarmSurfacePipelines(scatter.planet);
      if (!surfacePipelinesReady) {
        for (const mesh of Object.values(scatter.meshes)) mesh.visible = false;
      }
    }
    if (FARFLORA) feedTextures(renderer);
    if (FARFLORA) sceneBuildBudget.run('far', farFlora.streamBudgetMs, budget => {
      farFlora.update(nearest?.type === 'artificialHabitat' ? null : nearest, _v, nearestAlt,
        budget);
      if (budget > 0) farFlora.stageApproach?.(nodePipeline.world, nearestAlt);
    }, floor);
    rockField.clearing = ship.parkedPlanet && ship.parkedLocal && !ship.orbitalStandby
      ? { planet: ship.parkedPlanet, at: ship.parkedLocal, radius: 15, amount: ship.parkAmt } : null;
    sceneBuildBudget.run('rocks',rockField.streamBudgetMs,
      budget=>rockField.update(nearest?.type === 'artificialHabitat' ? null : nearest, _v, nearestAlt,
        budget), floor);
    sceneBuildBudget.run('plants',plantField.streamBudgetMs,
      budget=>plantField.update(nearest?.type === 'artificialHabitat' ? null : nearest, _v, nearestAlt,
        budget), floor);
    scatter.floor?.update(scatter, rockField, plantField, _v, nearestAlt);
    scatter.scrub?.update(scatter, rockField, _v, nearestAlt);
  } else {
    if (scatter.planet) scatter.clear();
    if (farFlora.planet) farFlora.clear();
    if (rockField.planet || rockField.visit) rockField.clear();
    if (plantField.planet || plantField.visit) plantField.clear();
  }

  ambience(roundSince === null ? dt : clamp(realDt, .0001, .1));
  if (nearest && activeWeather && weatherHeight < nearest.atmoHeight * 0.22) {
    setWeatherWind(activeWeather.wind,
      clamp((activeWeather.wind?.speed || 0) / 11, 0, 1.8),
      activeWeather.gust || 0);
    rainUp.copy(nav.pos).sub(nearest.posUniv).normalize();
    const cloudPass = nodePipeline.cloudPass;
    const liteSample = cloudPass?.enabled && cloudPass.activePlanet === nearest
      ? cloudPass.weatherSampleAt(nearest.worldPositionToLocal(nav.pos, _v4))
      : null;
    const camDatumAlt = nav.pos.distanceTo(nearest.posUniv) - nearest.R;
    const hasClouds = Boolean(nearest.cloudBands?.length);
    const surfaceAlt = nearest.weatherField?.surfaceAt?.(
      nearest.worldOffsetToLocal(rainUp, _v4).normalize(),
    ) ?? 0;
    // Rain and snow only fall from the local cloud base downward: never above
    // the cloud layer, never underwater, and never out of cloudless sky.
    const cloudBaseAlt = liteSample
      ? liteSample.cloudBaseAlt
      : hasClouds
        ? Math.max(250, surfaceAlt + (activeWeather.cloudBaseMeters || 1200) + 200)
        : Math.min(nearest.atmoHeight * 0.08, 3000);
    rainDrift(_v2, activeWeather, weatherHeight, cloudBaseAlt - camDatumAlt + weatherHeight);
    nearest.localOffsetToWorld(_v2, rainWind);
    const underCloud = envUnderwater
      ? 0
      : 1 - smoothstep(cloudBaseAlt - 100, cloudBaseAlt + 200, camDatumAlt);
    const forcedRain = RAIN_OVERRIDE !== null || Boolean(activeWeather.fixture);
    const cloudCoverGate = forcedRain || !liteSample
      ? (hasClouds || forcedRain ? 1 : 0)
      : smoothstep(0.55, 0.80, liteSample.cover);
    // The global atlas stores liquid supply. Match the remote curtain's response.
    const supply = activeWeather.precipitation || 0;
    const fall = clamp((cloudBaseAlt - camDatumAlt) / Math.max(500, cloudBaseAlt - surfaceAlt), 0, 1);
    const reach = 0.52 + 0.76 * smoothstep(0.018, 0.25, supply);
    const shaft = smoothstep(0.018, 0.42, supply) * (1 - smoothstep(reach - 0.38, reach + 0.38, fall));
    const surfaceWeather = envInAtmo * underCloud * cloudCoverGate;
    const fxWeather = RAIN_OVERRIDE !== null && activeWeather
      ? Object.assign(Object.create(activeWeather), { precipitationKind: 'rain', precipitation: RAIN_OVERRIDE })
      : !forcedRain && activeWeather.precipitationKind === 'rain'
        ? Object.assign(Object.create(activeWeather), { precipitation: Math.max(supply * 0.82, shaft) }) : activeWeather;
    weatherEffects.update(fxWeather, rainUp, rainWind, clock.elapsedTime, surfaceWeather,
      prepareRainFrame(paused ? 0 : dt, nearest));
  } else {
    rainPrevBody = null;
    rainWind.set(0,0,0);
    rainUp.set(0,1,0);
    setWeatherWind(null, 0, 0);
    weatherEffects.update(null, _up.set(0, 1, 0), _v3.set(1, 0, 0),
      clock.elapsedTime, 0, { dt, origin: camera.getWorldPosition(_v4) });
  }
  surfaceWeapons.setWetness(weatherEffects.state.rainVisible ? weatherEffects.state.precipitation : 0, dt);
  updateSurfaceInteraction(dt);
  // land / hover / HALO skydive prompt
  const clearanceForLand = state === 'space' && nearest && !nearest.isGasGiant && nearest.landable !== false
    && spaceCtl.speed < 4000
    ? landingClearanceMeters(nearest, nav.pos, nearestAlt)
    : Infinity;
  const inLowLandBand = clearanceForLand < LANDING_CLEARANCE_METERS && nav.vel.length() < 90;
  let landPromptCode = 'LAND — walk the surface (L)';
  if (inLowLandBand && !probeCanTripodLand(nearest)) landPromptCode = 'HOVER_RUGGED';
  else if (inLowLandBand && _landingProbeAfloat) landPromptCode = 'FLOAT — set down on the water (L)';
  const framePort = currentPort();
  const berth = !paused && state==='space' && !spaceCtl.voyage && !pulseBurst && !riftRoute && !starMap?.isOpen && !ship.debugHidden
    ? dockGuidance(framePort,nav,shipView) : null;
  const retryBerth = berth !== null && framePort.retryBerth;
  const berthAction = retryBerth ? t('berth.retry') : berth === '' ? t('berth.land') : '';
  if (!paused) updateCaptions(dt, inLowLandBand);
  ui.showLand(!paused && inLowLandBand && !captionsSpeak(),
    berthAction ? framePort.bay.id+'  ·  '+berthAction : landPromptCode);

  const roverHint = state === 'walk' ? outings.hint(t) : null;
  document.body.classList.toggle('rover-ride', atRoverWheel());
  document.body.classList.toggle('rover-seat', state === 'walk' && motorPool?.ride.stage === 'drive' && motorPool.ride.view !== 'chase');
  // How to call the rover and the ship stands in the corner (updateWalkHud).
  // Down here is only what is going on just now.
  const footing = state !== 'walk' ? '' : roverHint !== null ? 'rover' : recallInFlight ? 'recall' : walkCtl.swimming ? 'swim' : '';
  if (footing === 'rover') ui.setHint(roverHint, !!roverHint);
  else if (state === 'walk' && footing !== footWords) {
    if (footing === 'swim' && tutorialHintsEnabled()) ui.setHint(() => t('hint.swim'), false);
    else if (footing !== 'recall') ui.setHint('', false);
  }
  footWords = footing;

  // chunk builds: a per-frame millisecond budget (overridable for slow
  // software-rendered test environments via ?buildms=)
  // Build the opening planet behind the loading mask. Previously the mask was
  // released with only the six root faces present, so the player watched the
  // whole planet change shape for the first seconds of flight. This larger
  // startup budget is bounded by STARTUP_WARM_BUDGET_MS and never applies to
  // interactive frames.
  // High-tier devices can spend a larger slice while the loading mask is up;
  // this finishes the same final orbit mesh sooner instead of deferring work
  // into playable frames. Keep the low tier conservative for integrated GPUs.
  const built = sceneBuildBudget.run('terrain',terrainBuildMs,
    !loadingCleared && parallelOpening ? ms => flushChunkQueue(ms, true) : flushChunkQueue);
  if (built > 0) lastBuildFrame = frameNo;

  ship.updateInterior(paused ? 0 : dt, shipView, ship.telemetry);
  const livePorts=universe.system?.ports || [];
  if (!paused) for (const retiringPort of livePorts) {
    if (!retiringPort.departed) continue;
    retiringPort.closeTime=Math.min(6,retiringPort.closeTime+dt);
    retiringPort.aperture=1-THREE.MathUtils.smootherstep(retiringPort.closeTime,0,6);
    if (!retiringPort.aperture) retiringPort.departed=false;
  }
  // Place the ports once the cockpit / photo lens is final.
  universe.updateRelative(nav.pos, true);
  camera.position.set(0, 0, 0);
  camera.quaternion.copy(nav.quat);
  // cockpit dressing (free look + throttle shake + rotational sway)
  if (state === 'space' || state === 'warp' || state === 'landed' || state === 'takeoff' || state === 'landing') {
    shipView.applyCockpitLook(camera,
      clamp(boostVisual + nav.vel.length() / 7e5, 0, 1), envInAtmo);
  }
  const surfaceShotDistance = state === 'walk' ? surfaceBeamDistance(120) : 120;
  // Survey units patrol the parked ship while you are on its planet (on foot
  // or aboard, when actually landed on the ground); taking off or hovering recalls them.
  const onGroundAroundShip = state === 'walk' || state === 'shipwalk' || state === 'landed' || state === 'boarding';
  if (surveyUnits.materials && ship.parkedPlanet && ship.parkedLocal
    && !ship.hoverMode && !ship.afloat && !ship.orbitalStandby && !recallInFlight && !ship.rises
    && onGroundAroundShip
    && (state !== 'walk' || walkCtl.planet === ship.parkedPlanet)) {
    surveyUnits.deploy(ship.parkedPlanet, ship.parkedLocal, ship.parkedLocalQuat);
  } else if (surveyUnits.deployed
    && (!ship.parkedPlanet || ship.hoverMode || ship.afloat || ship.orbitalStandby || recallInFlight || ship.rises
      || !onGroundAroundShip)) {
    surveyUnits.recall();
  }
  if (surveyUnits.deployed) {
    surveyUnits.update(dt, {
      navPos: nav.pos,
      cameraWorld: camera.getWorldPosition(_rainA),
      cameraQuat: camera.quaternion,
      paused,
      exposure: renderer.toneMappingExposure,
    });
  }
  // A walk starts with empty hands and its end puts any weapon away; pausing only freezes.
  const walkFov = applyOpticalZoomFov(BASE_FOV + (motorPool?.ride.fov ?? 0) + (astride()?.fov ?? 0), shipView.fpZoom) * wristMap.map.lens();
  if (!paused) fieldCamera.update(dt, walkFov);
  surfaceWeapons.update(dt, state === 'walk' && walkCtl.swimBlend < 0.25 && !outings.aboard, surfaceShotDistance, {
    paused,
    onFoot: state === 'walk',
    speed: walkCtl.hSpeed.length(),
    grounded: walkCtl.grounded,
    velY: walkCtl.vR,
    sprinting: walkCtl.running,
    crouching: walkCtl.crouching,
    move: walkCtl.moveInput,
    baseFov: fieldCamera.active ? fieldCamera.fov : walkFov,
  });
  surfaceGameplay.update(dt, {
    state,
    aboard: outings.aboard,
    paused,
    planet: walkCtl.planet || nearest,
    navPos: nav.pos,
    walkCtl,
    ship,
    shipView,
    recallInFlight,
    surfaceWeapons,
    weaponsList: SURFACE_WEAPONS,
    rainWetness: surfaceWeapons.wetness,
    sunDirWorld: lightingFrame.keyDirectionWorld,
    sunColor: lightingFrame.keyColor,
    skyColor: lightingFrame.shadowTint,
    deferFpBody: true,
  });
  document.body.classList.toggle('surface-ads', state === 'walk' && surfaceWeapons.ads);

  // sun → shadow-light crossfade (after updateRelative, which sets intensities).
  // Keep sunShadow.visible = true at all altitudes so the world program key
  // never flips between orbit and surface; disable shadow.autoUpdate and zero
  // intensity outside surface range so orbit pays zero shadow draw/sample cost.
  sunShadow.visible = true;
  // Only stage the imminent terrain caster set. Neither the light nor
  // its maps become active before the normal handover.
  if (sunCascades) {
    sunCascades.approaching = false;
    if (nearest && !nearest.isGasGiant && shadowBlend <= .02 && nearestAlt < 10500
        && sunCascades.terrainRange > 0) {
      sunDirCam.copy(lightingFrame.keyDirectionWorld);
      if (_v.copy(nav.pos).sub(nearest.posUniv).normalize().dot(sunDirCam) > -.02) {
        sunCascades.approaching = true;
        sunCascades.origin = nav.pos;
        sunCascades.body = nearest;
        sunShadow.position.copy(sunDirCam).multiplyScalar(4000);
      }
    }
  }
  if (shadowBlend > 0.02) {
    if (sunShadow.shadow.mapSize.x !== QUALITY_PROFILE.shadowMap) {
      sunShadow.shadow.map?.dispose();
      sunShadow.shadow.map = null;
      sunShadow.shadow.mapSize.set(QUALITY_PROFILE.shadowMap, QUALITY_PROFILE.shadowMap);
    }
    sunShadow.shadow.autoUpdate = true;
    const dominantView = universe.system.dominantStarFrom(nearest?.posUniv || nav.pos);
    const sysLight = dominantView.light;
    sunDirCam.copy(lightingFrame.keyDirectionWorld);
    sunShadow.intensity = lightingFrame.keyIntensity * shadowBlend;
    sunShadow.color.copy(lightingFrame.keyColor);
    // Hysteresis-stabilized 2x octave shadow radius steps keep SurfaceShadowGrid's
    // sub-texel phase locked within each altitude band while covering 0..6.5 km flight.
    // On foot / landed, tighten the frustum to 110..180 m so tree shadows get
    // ~16-21 cm texels (3-4x sharper than the 650 m flight frustum) with tight
    // depth precision and no chunky shimmering blocks around trunks.
    const groundedShadow = state === 'walk' || (state === 'shipwalk' && !inFlight()) || state === 'landed';
    const shadowClearance = nearest?.hasLiquid
      ? Math.min(nearestAlt, Math.max(0, nav.pos.distanceTo(nearest.posUniv) - nearest.seaRadius))
      : nearestAlt;
    if (groundedShadow || shadowClearance < 115) activeShadowOctave = 1;
    else if (shadowClearance > 1850) activeShadowOctave = 8;
    else if (shadowClearance > 1450) activeShadowOctave = activeShadowOctave === 8 ? 8 : 4;
    else if (shadowClearance > 560) activeShadowOctave = 4;
    else if (shadowClearance > 440) activeShadowOctave = activeShadowOctave >= 4 ? 4 : 2;
    else if (shadowClearance > 145) activeShadowOctave = 2;
    else activeShadowOctave = activeShadowOctave >= 2 ? 2 : 1;
    const groundedCap = QUALITY_PROFILE.shadowMap >= 2048 ? 180 : 110;
    const activeShadowRadius = groundedShadow
      ? Math.min(effectiveShadowDistance, groundedCap)
      : Math.min(4800, effectiveShadowDistance * activeShadowOctave);
    const lightDist = groundedShadow
      ? Math.max(1400, activeShadowRadius * 3.0)
      : Math.max(4000, activeShadowRadius * 2.5);
    const farDist = groundedShadow
      ? Math.max(3000, activeShadowRadius * 6.5)
      : Math.max(8500, activeShadowRadius * 5.5);
    if (sunShadow.shadow.camera.far !== farDist) {
      sunShadow.shadow.camera.far = farDist;
      sunShadow.shadow.camera.updateProjectionMatrix();
    }
    // Calibrate depth bias in world metres (not fixed NDC fraction across
    // 3..26 km far planes) and keep normalBias proportional to shadow texel
    // size so tree shadows stay rooted at their trunks instead of floating.
    const shadowRange = Math.max(1000, farDist - sunShadow.shadow.camera.near);
    const shadowTexel = (2 * activeShadowRadius) / Math.max(512, QUALITY_PROFILE.shadowMap);
    sunShadow.shadow.bias = -0.16 / shadowRange;
    sunShadow.shadow.normalBias = Math.max(0.10, shadowTexel * 0.45);
    sunShadow.shadow.radius = groundedShadow ? 2.0 : 1.5;
    sunShadow.position.copy(sunDirCam).multiplyScalar(lightDist);
    sunShadow.target.position.set(0, 0, 0);
    surfaceShadowGrid.update(sunShadow, nav.pos, nearest.posUniv,
      activeShadowRadius, renderer.capabilities.maxTextureSize, nearest);
    if (sunCascades) {
      sunCascades.active = true;
      sunCascades.haste = Boolean(timeWarp);
      sunCascades.origin = nav.pos;
      sunCascades.body = nearest;
      sunCascades.hull = ship.group;
      sunCascades.blend = shadowBlend;
      const elevation = _v.copy(nav.pos).sub(nearest.posUniv).normalize().dot(sunDirCam);
      sunCascades.treeReach = 45 / Math.max(0.025, elevation);
      // Mountains cast all day. A cliff steeper than the sun is high has a
      // dark side at noon too, seen from the valley as much as from the air.
      sunCascades.terrainWeight = smoothstep(-0.02, 0.075, elevation);
    }
    if (FARFLORA && farFlora.planet === nearest) farFlora.setShadowRadius(activeShadowRadius);
    sysLight.intensity *= 1 - shadowBlend;
    // In binary/multi-star systems, secondary star point lights stay on Layer 0
    // and would shine straight through the planet onto parked ships/trees unless
    // horizon-gated and attenuated near the surface.
    if (nearest && universe.system?.starViews?.length > 1) {
      const localUp = _v.copy(nav.pos).sub(nearest.posUniv).normalize();
      for (const view of universe.system.starViews) {
        if (view === dominantView || !view?.light) continue;
        const starDir = _v2.copy(view.positionUniv).sub(nav.pos).normalize();
        const starElev = localUp.dot(starDir);
        const horizVis = smoothstep(-0.02, 0.14, starElev);
        view.light.intensity *= horizVis * (1 - shadowBlend * 0.72);
        // (one that stands close by the first is shaded by what shades that)
        view.light.userData.withSun = shadowBlend * smoothstep(0.64, 0.87, starDir.dot(sunDirCam)) * smoothstep(0.02, 0.10, localUp.dot(sunDirCam));
      }
    }
    if (universe.fadingSystem) universe.fadingSystem.sunLight.intensity *= 1 - shadowBlend;
  } else {
    for (const view of universe.system?.starViews || []) view.light.userData.withSun = 0;
    sunShadow.intensity = 0;
    sunShadow.shadow.autoUpdate = false;
    if (sunCascades) {
      sunCascades.active = false;
      if (!sunCascades.approaching) sunCascades.body = null;
    }
  }
  if (nearest?.isGasGiant && nearestAlt < 0.06 * nearest.R) {
    // The exterior and cockpit cannot receive an unattenuated star
    // through the far side of the giant. Keep a little diffuse fill.
    const air = nearest.air;
    const up = _v.copy(nav.pos).sub(nearest.posUniv).normalize();
    for (const view of universe.system.starViews) {
      const mu = up.dot(_v2.copy(view.positionUniv).sub(nav.pos).normalize());
      const visibility = smoothstep(-0.15, 0.04, mu);
      view.light.intensity *= air.sunlight * lerp(visibility, 1, smoothstep(0, 0.06, nearestAlt / nearest.R));
    }
    const fill = 1 - air.sunlight;
    const deep = smoothstep(.008, .035, -nearestAlt / nearest.R);
    hemi.intensity = lerp(hemi.intensity, .22 + .38 * deep + .42 * air.flash, fill);
    hemi.color.lerp(_warmA.setRGB(.42, .55, .76).lerp(lightingFrame.skyZenith, deep), fill);
    hemi.groundColor.lerp(_warmB.setRGB(.42, .25, .22).lerp(lightingFrame.groundBounce, deep), fill);
  }
  if (nearest && !nearest.isGasGiant) {
    const sunElevDot = _v.copy(nav.pos).sub(nearest.posUniv).normalize().dot(nearest.sunDirWorld);
    const daySun = smoothstep(-0.08, 0.20, sunElevDot);
    FOLIAGE_DAY.value = daySun;
    FOLIAGE_SUN_DIR.value.copy(lightingFrame.keyDirectionWorld).normalize();
    _foliageRadTmp.copy(lightingFrame.keyColor)
      .multiplyScalar(clamp(lightingFrame.keyIntensity / 2.2, 0, 1.45));
    FOLIAGE_SUN_RADIANCE.value.copy(_foliageRadTmp);
    FOLIAGE_SKY_FILL.value.copy(lightingFrame.shadowTint)
      .multiplyScalar(PLANT_SKY * (0.35 + 0.65 * Math.min(1, lightingFrame.atmosphere)));
    if (FARFLORA && farFlora.planet === nearest && typeof farFlora.setEnvironment === 'function') {
      const keyDirLocal = nearest.worldOffsetToLocal
        ? nearest.worldOffsetToLocal(lightingFrame.keyDirectionWorld, _v2).normalize()
        : nearest.sunDirLocal;
      const rawKeyFlux = clamp(lightingFrame.keyIntensity / 2.4, 0, 1.35);
      const keyFlux = lightingFrame.keyIsMoon ? rawKeyFlux * 0.50 : rawKeyFlux;
      farFlora.setEnvironment(keyDirLocal, lightingFrame.keyColor, hemi.color, hemi.groundColor,
        keyFlux, PLANT_SKY * hemi.intensity);
    }
  } else {
    FOLIAGE_DAY.value = 1;
  }

  const trueSpd = _velActual.length();
  // Manual flight velocity is relative to the currently followed body. Using
  // absolute universe displacement here made a zero-speed hover inherit the
  // planet's rotation and falsely trigger continuous atmospheric buffeting.
  const flightSpd = shot ? shot.speed : inFlight() ? spaceCtl.speed
    : state === 'skydive' ? skydiveCtl.airspeed
    : (state === 'landed' || state === 'shipwalk' || state === 'walk' || state==='hangar') ? 0
    : (state === 'landing' || state === 'takeoff') ? scriptedFlightSpd
    : trueSpd;


  const wasShipForeground = ship.foregroundOnly;
  // Below zero: the main drive is shut down, not idling.
  ship.scriptIdle = shot ? shot.drive : landingAfter || engineScript?.touched ? -1 : engineScript ? 0 : undefined;
  ship.inWorld = Boolean(ship.landingPose) && !ship.hoverMode && (state === 'walk' || !shipView.isCockpit())
    && (engineScript ? Boolean(engineScript.inWorld) : state !== 'landing' && state !== 'takeoff');
  // From aboard, the parked ship too is drawn over the land outside, which has an
  // exposure of its own (post/glare/window-exposure.js).
  ship.eyeAboard = Boolean(nodePipeline.windowExposure && ship.parkedPosUniv) && !ship.landingPose
    && (state === 'hangar' || (state === 'landed' || state === 'shipwalk') && eyeAboard());
  const aboardOnPad = ship.eyeAboard && ship.hoverMode !== 'high';
  // Its own lights turn into those of the place before it is handed over to them.
  ship.worldShare = engineScript?.worldShare ?? (aboardOnPad ? 1 : 0);
  ship.cloudShade = 1 - 0.7 * smoothstep(0.3, 0.8, activeWeather?.coverage ?? 0);
  // Compute ship-local lateral/vertical velocity slip for natural IFCS chase camera inertia.
  let slipX = 0, slipY = 0;
  if (state === 'space' && flightSpd > 1e-3) {
    const slipScale = 1 / Math.max(140, flightSpd * 0.55);
    _v.set(1, 0, 0).applyQuaternion(nav.quat);
    _v2.set(0, 1, 0).applyQuaternion(nav.quat);
    slipX = clamp(nav.vel.dot(_v) * slipScale, -1, 1);
    slipY = clamp(nav.vel.dot(_v2) * slipScale, -1, 1);
  }
  // the ship flies just ahead of the camera whenever we're in flight
  ship.onFlightDeck=!!departure;
  if (scenicVisit?.shipPos) { ship.sweepAngle = scenicVisit.sweep; ship.gearT = scenicVisit.gear; }
  ship.update(
    dt,
    flightPose(),
    state === 'spacewalk' ? state : shipView.helm ? 'space' : state === 'hangar' ? 'boarding' : state,
    flightSpd,
    warpIntensity,
    Math.max(boostVisual, pulseVisual * 1.3, state === 'takeoff' ? takeoffEngineBoost : engineScript ? 0.6 * engineScript.drive : 0),
    {
      voyage: spaceCtl.voyage,
      lens: voyageLens(),
      field: spaceCtl.fieldLoad,
      ice: spaceCtl.world ? .55 : 1,       // (over a world the country below is the thing to look at)
      travel: state === 'space' ? spaceCtl.travelVelocity : null,
      altitude: nearestAlt,
      dust: giantRingFrame(universe.planets(), nav.pos) ? 1
        : nearest ? .45 + .35 * Math.exp(-Math.max(0, nearestAlt) / (1.5 * nearest.R)) : .45,
      heat: spaceCtl.heat,
      vapour: spaceCtl.vapour,
      throttle: spaceCtl.throttleInput,
      push: state === 'space' && !shipView.helm ? spaceCtl.push : 0,
      kick: state === 'space' && !spaceCtl.voyage ? spaceCtl.boostKick : 0,
      work: state === 'space' && !spaceCtl.voyage ? spaceCtl.working : 1,
      strafe: spaceCtl.strafeInput,
      lift: spaceCtl.liftInput,
      strafeCommand: spaceCtl.strafeCommand,
      liftCommand: spaceCtl.liftCommand,
      // Signed speed for the display only. The A01 carriage moves the
      // hull directly while nav.vel belongs to the scripted camera.
      berthBoost: exitBoost ? boostVisual : 0,
      berthSpeed: state === 'takeoff' && departure
        ? departure.speed * (departure.returning ? -1 : 1) : null,
      folding: !!pulseBurst,
      boosting: boostTarget > 0,
      yaw: spaceCtl.lookInput.yaw,
      pitch: spaceCtl.lookInput.pitch,
      angVelX: spaceCtl.angularVelocity.x,
      angVelY: spaceCtl.angularVelocity.y,
      angVelZ: spaceCtl.angularVelocity.z,
      slipX,
      slipY,
    },
    camera,
  );
  if (DEV_SERVER && devWaterWakeFixture?.cameraLead) {
    devWaterWakeFixture.planet.localOffsetToWorld(devWaterWakeFixture.motion, _v).normalize();
    ship.group.position.addScaledVector(_v, devWaterWakeFixture.cameraLead);
  }
  // first-person modes re-place the hull around the camera
  shipView.applyShipPose(dt, nav, state==='hangar'?'boarding':state);
  // Keep the parked ship's two approach light slots in the foreground
  // variant during prewarm. The lamps themselves remain at zero intensity.
  if (preview) for (const { pool } of ship.ext?.approachLamps || []) pool.visible = true;
  if (wasShipForeground && !ship.foregroundOnly) {
    nodePipeline.cloudPass?.resetHistory();
  }
  // Ground-effect hull clearance in 3rd-person low-altitude flight: nav.pos
  // sits 6.5 m above and 30 m behind the formation hull, so pitching down near
  // the ground would otherwise push the hull below terrain before pressing L.
  if (state === 'space' && shipView.viewBlend < 0.99 && nearest && !nearest.isGasGiant
      && !envUnderwater && nearestAlt < 85 && !(DEV_SERVER && devWaterWakeFixture)) {
    _v.copy(nav.pos).add(ship.group.position);
    nearest.worldPositionToLocal(_v, _v2);
    const rawHullR = _v2.length();
    _v3.copy(_v2).multiplyScalar(1 / Math.max(rawHullR, 1));
    const minHullR = nearest.surfaceRadius(_v3) - GEAR_GROUND_Y + 0.75;
    const skimT = 1 - smoothstep(minHullR, minHullR + 9.5, rawHullR);
    if (skimT > 0.001) {
      if (rawHullR < minHullR) {
        _v2.copy(_v3).multiplyScalar(minHullR);
        nearest.localPositionToWorld(_v2, _v);
        ship.group.position.copy(_v).sub(nav.pos);
      }
      const localQ = _q.copy(nearest._invFrame).multiply(ship.group.quaternion).normalize();
      const fwdLocal = _v4.set(0, 0, -1).applyQuaternion(localQ);
      if (fwdLocal.dot(_v3) < 0.04) {
        fwdLocal.addScaledVector(_v3, -fwdLocal.dot(_v3)).normalize();
        if (fwdLocal.lengthSq() > 0.5) {
          const levelLocalQ = horizonQuat(_v3, fwdLocal, _rampInvQuat);
          localQ.slerp(levelLocalQ, skimT * 0.88);
          ship.group.quaternion.copy(nearest.frameOrientation).multiply(localQ).normalize();
        }
      }
    }
  }
  strikeTrees(dt);
  // Place the ship lights and their shadow camera from this frame's final
  // hull, including any scripted landing or flight formation offsets.
  ship.updateAmbient(environmentState,
    nearest ? _v.copy(nav.pos).sub(nearest.posUniv).normalize() : null,
    nearest ? nearest.R / Math.max(nearest.R, nav.pos.distanceTo(nearest.posUniv)) : 0,
    lightingFrame);
  ship.updateLighting(sceneRadiance);
  if (departure) departure.illuminate();
  updateHome(dt);
  // Third-person chase camera: elastic spring lag, acceleration surge, and
  // free-look orbit (decoupled from nav.quat while ship physics follow nav.quat).
  updateWaterInteraction(dt);
  const [framingNear, framingFar] = framePort?.framing || STATION_FRAMING;
  const stationFraming = state === 'space' && framePort
    ? 1 - THREE.MathUtils.smootherstep(nav.pos.distanceTo(framePort.posUniv), framingNear, framingFar) : 0;
  document.body.classList.toggle('station-orbit', stationFraming > .5 && Math.abs(shipView.freeYaw) > .72);
  shipView.applyChaseCamera(camera, nav, {
    stationFraming,
    dt: paused ? 0 : dt,
    planet: nearest,
    nearestAlt,
    state,
    angVel: spaceCtl.angularVelocity,
    skim: waterContact,
    boost: boostVisual,
    boostKick: spaceCtl.boostKick,
    heat: spaceCtl.heat,
    throttle: spaceCtl.throttleInput,
    strafe: spaceCtl.strafeCommand,
  });
  treesFelt.shake(camera, shipView.isCockpit());
  ui.setCrosshair((state === 'walk' || state === 'space') && !shipView.chaseLookActive());
  // Atmospheric buffeting is coherent, not per-frame random noise. Applied
  // additively after chase camera so it never overwrites orbit/elastic offsets.
  if (shipView.helm) {
    const load = Math.abs(autopilot.drive) + .4 * Math.abs(autopilot.lift);
    camera.position.addScaledVector(_v.set(0, 1, 0).applyQuaternion(shipView.anchorQuat),
      .002 * load * Math.sin(clock.elapsedTime * 41));
  }
  if (envInAtmo > 0.05 && flightSpd > 180 && inFlight()) {
    const cockpitScale = shipView.ownsCamera() ? 0.18 : 1;
    const freeLookScale = shipView.chaseLookActive() ? 0.3 : 1;
    const speedK = Math.min(1, (flightSpd - 180) / 3000);
    // In a burning entry the blows come with the flaring of the gas.
    const blows = inFlight() ? 1 + spaceCtl.heat * (1.5 * (ship.plasma?.gust ?? .5) - .45) : 1;
    const amp = speedK * envInAtmo * (.084 + boostVisual * .048) * cockpitScale * freeLookScale * blows;
    const t = clock.elapsedTime;
    camera.position.x += Math.sin(t * 17.3) * amp;
    camera.position.y += Math.sin(t * 21.7 + 1.2) * amp * 0.65;
    camera.position.z += Math.sin(t * 13.1 + 2.4) * amp * 0.35;
    if (envInAtmo > 0.12 && !shipView.ownsCamera()) {
      const rotAmp = speedK * envInAtmo * (.0011 + boostVisual * .00068) * freeLookScale;
      _q.setFromEuler(_rampEuler.set(
        Math.sin(t * 19.1 + 0.7) * rotAmp * 0.6,
        Math.sin(t * 15.7 + 2.1) * rotAmp * 0.45,
        Math.sin(t * 23.3) * rotAmp,
        'YXZ',
      ));
      camera.quaternion.multiply(_q).normalize();
    }
  }
  // The drives are bolted to all of it: a blow as they catch, and a hum for as long as they pull.
  const tremor = state === 'space' && gamePrefs.get().game.cameraShake && !spaceCtl.voyage ? ship.weight?.tremor ?? 0 : 0;
  if (tremor > .004) {
    const t = clock.elapsedTime, amp = tremor * tremor * .0042 + tremor * .0011;
    const lookScale = shipView.chaseLookActive() ? .4 : 1;
    camera.quaternion.multiply(_q.setFromEuler(_rampEuler.set(
      amp * lookScale * (Math.sin(t * 71) + .6 * Math.sin(t * 113 + 1)),
      amp * lookScale * .7 * (Math.sin(t * 83 + 2) + .5 * Math.sin(t * 127)),
      amp * lookScale * .8 * Math.sin(t * 59 + .6), 'YXZ'))).normalize();
  }
  // Transit kick: one low-frequency push back into the seat (cockpit) or away
  // from the hull (chase), applied after the hull is placed so it reads as
  // the ship surging, never as a shaking image.
  if (Math.abs(transitChannels.kick) > 1e-4 && (state === 'space' || state === 'warp')) {
    const kickScale = shipView.isCockpit() ? 0.14 : 1.8;
    camera.position.add(_v.set(0, 0, transitChannels.kick * kickScale).applyQuaternion(camera.quaternion));
  }
  if (Math.abs(transitChannels.nod) > 1e-5 && state === 'space') camera.rotateX(transitChannels.nod);
  applyTransitVisuals(dt);
  if (scenicVisit?.shipPos) {
    ship.group.position.copy(scenicVisit.shipPos);
    ship.group.quaternion.copy(scenicVisit.shipQuat);
    ship.gearT = scenicVisit.gear;
    ship.sweepAngle = scenicVisit.sweep;
    ship.group.updateMatrixWorld(true);
  }
  updateMotorPool(dt);
  const outputHeight = window.innerHeight * (QUALITY_PROFILE.id === 'ultra' ? computeCeilingDpr() : renderDpr);
  const externalView = !!explorerObserver || photoMode.active || !!tracking || !!shot;
  const insideView = shipView.ownsCamera() || shipView.viewBlend < 1 || shipView.rampT > .01 || state === 'landing';
  // Only a regular chase mount is already final here. Skip the skeleton
  // when looking straight at the opaque spine. Observers still need the
  // pose to place their lens, so defer their glass decision until then.
  const chaseReady = state === 'space' && ship.foregroundOnly && !insideView && !externalView;
  if (chaseReady) shipView.syncCanopyCoat(outputHeight);
  // Sync the player after ship.update & shipView.applyShipPose so
  // ship-local seated/shipwalk poses match the final hull transform & layer.
  surfaceGameplay.updateFirstPersonBody(dt, {
    departure,
    finder: !!fieldCamera?.active,
    clouded: state === 'walk' && (explorerObserver || photoMode.active) ? cloudBeforeSun(walkCtl) : 0,
    external: externalView,
    pilotOccluded: chaseReady && shipView.canopyReveal <= .001,
    radiance: sceneRadiance,
    skydiveCtl,
    spacewalk, worldshine: state === 'spacewalk' ? worldshine() : null,
    state,
    paused,
    planet: walkCtl.planet || nearest,
    navPos: nav.pos,
    walkCtl,
    ship,
    shipView,
    surfaceWeapons,
    weaponsList: SURFACE_WEAPONS,
    rudder: clamp((spaceCtl.lookInput.yaw || 0) + spaceCtl.strafeCommand * 0.6, -1, 1),
    daylight: clamp(envDay * envInAtmo, 0, 1),
    sprinting: Boolean(keys.ShiftLeft || keys.ShiftRight),
    rover: state === 'walk' ? motorPool?.driver() ?? null : null,
    mount: roverScene.mounted,
    wrist: wristMap.map.gesture,
  });
  if (!paused && !timeWarp) stirWater(dt, {
    device: renderer.backend?.device, scene, light: outdoorLight(), planet: nearest, origin: nav.pos,
    walker: state === 'walk' && walkCtl.planet === nearest && !outings.aboard ? { control: walkCtl, body: surfaceGameplay.fpBody } : null,
    rover: motorPool, robots: [surveyUnits, surfaceGameplay.outpostRobots],
    ship: ship.group.visible && !departure && !arrival ? { group: ship.group, model: ship, afloat: ship.afloat, thrust: Math.max(landingWash.active ? landingWash.thrust : 0, inFlight() ? .6 * (1 - smoothstep(12, 60, nav.vel.length())) : 0) } : null,
  });
  const explorer = surfaceGameplay.fpBody;
  flySuit(dt, explorer);
  if (explorerObserver && explorer.root.visible) {
    placeExplorerCamera(explorer, explorerObserver);
  } else if (explorer.root.visible && !outings.aboard && (state === 'hangar' || state === 'walk' || (state === 'shipwalk' && shipView.seatT >= 1))) {
    // View-only motion, driven by the same planted feet indoors and out.
    const weight = explorer.wMove * (1 - explorer.wSlide) * (1 - explorer.wAir)
      * (state === 'walk' && surfaceWeapons.ads ? .15 : 1);
    if (shipLanded && (state === 'hangar' || state === 'shipwalk')) {
      const p = state === 'hangar' ? departure.bodyPos : shipView.walkPos;
      const lift = shipView.rampEyeLift(p.x, p.z, departure ? GEAR_GROUND_Y : null);
      camera.position.addScaledVector(_v.set(0, 1, 0).applyQuaternion(ship.group.quaternion), lift * (1 - explorer.wAir));
    }
    camera.position.addScaledVector(_v.set(0, 1, 0).applyQuaternion(explorer.root.quaternion),
      .013 * weight * explorer.rise);
    camera.rotateZ(.003 * weight * explorer.sway);
  }
  if (shot) shot.lens();
  else if (photoMode.active) applyPhotoCamera(realDt);
  // Live framing uses the simulated ship pose and leaves piloting input intact.
  else if (tracking) {
    if (!['space','landing','takeoff','landed'].includes(state) || departure || arrival) stopTracking();
    else {
      try { setShotCamera(tracking,dt,true); }
      catch (error) { stopTracking(); ui.setHint(error.message,true); }
    }
  }
  starflowUniforms.uSky.value = universe.updateSky(camera, nav.pos, realDt, transitChannels.sky ?? 1);
  ship.chooseHull(camera, outputHeight);
  if (!chaseReady) shipView.syncCanopyCoat(outputHeight);
  if (geometryPages.pages.size) geometryPages.update(camera, outputHeight);
  if (livePorts.length) {
    // The chase and cockpit lenses have different native fields of view.
    // A seat change alone must not request the zoom detail tier.
    const nativeFov = state === 'space' && !photoMode.active ? BASE_FOV + shipView.fovOffset() : BASE_FOV;
    const magnification = camera.projectionMatrix.elements[5] * Math.tan(nativeFov*Math.PI/360);
    // A port out of sight returns from both calls at once.
    for (const port of livePorts) {
      port.detailPixels = QUALITY_PROFILE.stationDetail ?? 1;
      port.place(nav.pos, universe.system.starViews, magnification, camera);
      // The native depth pass bypasses Three's lost-device guard. Never
      // allocate its buffers on a dead device when the hangar opens.
      if (!renderer._isDeviceLost) port.drawShadows(renderer, camera, nodePipeline.world);
    }
  }
  // contextual F/E prompt inside the hull, in the pilot's seat, skydiving, or at the exterior ramp
  updateDispatchMarker();
  updateBerthMarker(framePort);
  updateWrist(paused ? 0 : dt);
  updateWalkHud(dt);
  const interactText = paused ? ''
    : state === 'hangar' ? homeNight ? '' : [departure.stay?.seated && farshore.rung && !wristMap.map.awake ? t('home.wrist') : '', departure.prompt()].filter(Boolean).join('\u2003\u2003')
    : departure && state==='takeoff' ? departure.flightPrompt()
    : berthAction ? '[L] '+framePort.bay.id+'  ·  '+berthAction
    : berth && (!berthMarker.hidden || performance.now() < berthPromptUntil) ? berth
    : departure && state==='landed' ? t('prompt.berthed')
    : state === 'skydive' ? skydiveCtl.interactPrompt()
    : state === 'spacewalk' ? spacewalkPrompt()
    : state === 'shipwalk' ? sleeping ? '' : shipView.interactPrompt(shipLanded)
    : state === 'landed' && shipView.seatT >= 1
      ? (ship.hoverMode === 'high'
        ? t(jumpWords('prompt.seatHigh', ship.parkedPlanet))
        : t(ship.hoverMode ? 'prompt.seatLow' : 'prompt.seatLanded'))
    : state === 'walk' ? outings.prompt(t) || (outings.aboard ? '' : exteriorRampPrompt())
    : '';
  ui.setInteractPrompt(interactText);
  let zoomText = '';
  if (!paused && canUseViewZoom() && seenFromBehind()) {
    const { zoom } = seenFromBehind();
    if (Math.abs(zoom - 1) > .03) zoomText = `${t('zoom.distance')} <b>${zoom.toFixed(2)}×</b> · ${t('zoom.reset')}`;
  } else if (!paused && canUseViewZoom()) {
    const fpMode = state === 'hangar' || state === 'walk' || state === 'skydive' || state === 'spacewalk' || state === 'shipwalk' || shipView.isCockpit();
    if (fpMode && shipView.fpZoom > 1.03) {
      zoomText = `${t('zoom.view')} <b>${shipView.fpZoom.toFixed(1)}×</b> · ${t('zoom.reset')}`;
    } else if (!fpMode && Math.abs(shipView.chaseZoom - 1) > 0.03) {
      zoomText = `${t('zoom.distance')} <b>${shipView.chaseZoom.toFixed(2)}×</b> · ${t('zoom.reset')}`;
    }
  }
  ui.setZoomIndicator(zoomText);
  underwaterEffects.update({
    dt: devWaterWakeFixture?.held ? 0 : dt,
    sprayHidden: !!devWaterWakeFixture?.opticalHidden,
    sprayScale: renderer.domElement.height * Math.abs(camera.projectionMatrix.elements[5]) / 1200,
    keelClearance: waterSurfaceHeight,
    underwater: envUnderwater,
    planet: nearest,
    subDepth: envSubDepth,
    day: envDay,
    sunset: envSunset,
    upDir: nearest ? _up.copy(nav.pos).sub(nearest.posUniv).normalize() : null,
    sunDirWorld: nearest?.sunDirWorld || null,
    cameraPosUniv: nav.pos,
    shipOffset: inFlight() ? ship.group.position : null,
    shipVel: inFlight() ? nav.vel : null,
    waterContact: inFlight() ? waterContact : 0,
    pixelRatio: renderer.getPixelRatio(),
  });
  nearest?.liquidMat?.userData?.syncWaterInteractionTexture?.();
  // DEV optical A/B: hide only the packed render count, never field state.
  if (DEV_SERVER && devWaterWakeFixture?.opticalHidden) {
    const count = nearest?.liquidMat?.userData?.waterUniforms?.uRippleCount;
    if (count) count.value = 0;
  }
  nearest?.liquidMat?.userData?.syncOceanField?.();
  prewarmLoadedShipPipelines();
  prewarmLiftJets();
  const jumpCloudPass = nodePipeline.cloudPass;
  const exteriorShot = tracking || (photoMode.active && photoMode.shot.mode !== 'free');
  const aboardWeather = !exteriorShot && (shipView.isCockpit() || shipView.shipwalk);
  const localWeather = nearest && activeWeather && weatherHeight < nearest.atmoHeight * 0.22 && !envUnderwater;
  if (jumpCloudPass) jumpCloudPass.sampleListener = skydiveCtl.active || !!(localWeather && state !== 'walk');
  const volumeMist = jumpCloudPass?.enabled && jumpCloudPass.activePlanet === nearest
    ? jumpCloudPass.listenerDensity : environmentState.cloudDensity;
  planetLife?.update(nearest, weatherHeight, envUnderwater ? null : activeWeather, weatherHoursAt(celestialClock.hours),
    nav.pos, camera, ship.group, flightSpd, state === 'walk', Boolean(shot || photoMode.active), walkCtl.running, jumpCloudPass, treesNear, shot, plantField);
  if (!envUnderwater) waterfalls?.update(nearest, { nav: nav.pos, camera, time: realSecondsAt(celestialClock.hours), wind: activeWeather?.wind, light: outdoorLight(), dt, whole: Boolean(shot) });
  dustDevils?.update(nearest, { nav: nav.pos, camera, time: realSecondsAt(celestialClock.hours), light: outdoorLight(), whole: Boolean(shot) });
  fumes?.update(nearest, { nav: nav.pos, camera, time: realSecondsAt(celestialClock.hours), wind: activeWeather?.wind, light: outdoorLight(), whole: Boolean(shot) });
  const rain = weatherEffects.rainFx;
  const shelter = rain.bindShip(ship, rain.group.visible && ship.group.position.lengthSq() < 96 * 96
    ? getShipCollisionShape(ship) : null, aboardWeather && state !== 'walk');
  weatherFilm.uStrikeDir.value.copy(activeWeather?.flash && rainFrame.flashDir ? rainFrame.flashDir : rainUp);
  rainMotion.copy(inFlight() ? nav.vel : _rainA.set(0,0,0));
  updateWeatherFilm(paused ? 0 : dt, localWeather ? nearest : null, ship, rainMotion, rainUp, rainWind,
    activeWeather, localWeather ? rain.level : 0, localWeather ? volumeMist : 0,
    localWeather ? weatherEffects.state.lightning : 0, rainFrame.ambient);
  rockField.setWetness(weatherFilm.uFilm.value.x);
  weatherFilm.uAwning.value = localWeather && ship.parkAmt > 0.97 && !ship.hoverMode &&
    ship.group.position.lengthSq() < 4900 ? 1 : 0;
  if (weatherFilm.uAwning.value > 0) {
    ship.group.updateWorldMatrix(true,false);
    weatherFilm.uViewToHull.value.copy(ship.group.matrixWorld).invert().multiply(camera.matrixWorld);
  }
  const glassWet = glassRain.update(paused ? 0 : dt, ship, {
    body: nearest, rain: localWeather ? rain.level : 0, mist: localWeather ? Math.min(1, volumeMist * 1.8) : 0,
    velocity: rainMotion, wind: rainWind, up: rainUp, cold: (activeWeather?.temperatureK ?? 290) < 273.15,
    seen: aboardWeather && ship.foregroundOnly && state !== 'walk', clear: 1 - smoothstep(0.35, 0.85, activeWeather?.coverage ?? 0),
  });
  wetBackdrop.enabled = glassWet || !!(aboardWeather && ship.foregroundOnly && weatherFilm.uGlassWet.value.x > 0) || landingWash.burn > 0
    || !!ship.ext?.exhaust?.shimmers(camera.position);
  const storm = localWeather && activeWeather.flash;
  const giantAir = nearest?.isGasGiant && nearestAlt < .023 * nearest.R && inFlight() ? nearest.air : null;
  const cell = giantAir ? nearest.environment.interior : null;
  const load = giantAir ? smoothstep(25, 1200, flightSpd) : 0;
  const insideHull = state === 'shipwalk' ? 1 - shipView.outOfDoor() : 0;
  const cabin = giantAir ? (shipView.ownsCamera() ? .84 : .37)
    : state === 'shipwalk' ? insideHull * (1 - .73 * ship.rampT) : state !== 'walk' && aboardWeather ? .85 : 0;
  const squall = weatherFilm.uSquall.value;
  const buffet = giantAir ? giantAir.shearLoad * (.16 + .76 * load) + .21 * cell.energy
    : localWeather && inFlight() && !ship.hoverMode
    ? smoothstep(36, 185, rainMotion.length())
      * clamp(volumeMist * (0.82 + 1.88 * activeWeather.gust) + rain.level * (0.09 + 0.85 * squall), 0, 1) : 0;
  shipView.buffet = THREE.MathUtils.damp(shipView.buffet || 0, buffet, 5, dt);
  waterfalls?.hear(audio, camera, cabin, paused || state === 'title');
  audio.weather({
    dt, body: localWeather || giantAir ? nearest : null, cabin, covered: Math.max(shelter,rainFrame.leaf || 0), seated: shipView.isCockpit(),
    forest: state === 'walk' && !envUnderwater ? forestCover * envDay * envInAtmo : 0,
    rain: localWeather ? rain.level : 0, turbulence: shipView.buffet, squall,
    pressure: giantAir?.pressure ?? 0,
    wind: giantAir ? 11 * giantAir.shearLoad + 9 * load * giantAir.immersion
      : localWeather ? activeWeather.wind.speed * (1 - smoothstep(0.04, 0.2, weatherHeight / nearest.atmoHeight)) : 0,
    lightning: cell ? cell.energy : storm ? activeWeather.lightning : 0,
    distance: cell ? cell.distance : storm?.distance,
    pan: cell ? nearest.localOffsetToWorld(cell.direction, giantWind).dot(_rainA.set(1,0,0).applyQuaternion(camera.quaternion))
      : storm ? rainFrame.flashDir.dot(_rainA.set(1,0,0).applyQuaternion(camera.quaternion)) : 0,
  });
  weatherEffects.state.shelter = shelter;
  weatherEffects.state.wetness = weatherFilm.uFilm.value.x;
  weatherEffects.state.glassWet = weatherFilm.uGlassWet.value.x;
  skydiveCtl.cloud = skydiveCtl.active
    ? (jumpCloudPass?.enabled ? jumpCloudPass.listenerDensity : environmentState.cloudDensity) : 0;
  audio.update({
    state: shipView.helm ? 'space' : state,
    speed: flightSpd,
    atmosphere: envInAtmo,
    canopy: skydiveCtl.active ? skydiveCtl.deployT : 0,
    cloud: skydiveCtl.cloud,
    brake: Math.max(skydiveCtl.brakeLeft || 0, skydiveCtl.brakeRight || 0), wind: skydiveCtl.wind,
    boosting: (state === 'space' ? spaceCtl.boostLevel > .1 : boostVisual > .12) && !spaceCtl.voyage,
    work: state === 'space' ? spaceCtl.working : 1, kick: state === 'space' ? spaceCtl.boostKick : 0,
    strain: state === 'space' && !spaceCtl.voyage ? ship.weight?.tremor ?? 0 : 0,
    voyage: state === 'space' ? spaceCtl.voyage : null,
    field: spaceCtl.fieldLoad, spool: spaceCtl.charge, heat: spaceCtl.heat, gust: ship.plasma?.gust,
    warp: warpIntensity, cockpit: shipView.ownsCamera(),
    jets: shipView.helm && autopilot.lift > .32
      ? { load: autopilot.lift, height: pilotEnv.altitude, distance: 45 }
      : engineScript ? { load: engineScript.lift + 0.7 * engineScript.drive, height: engineScript.height, distance: shipView.isCockpit() && state !== 'walk' ? 30 : ship.group.position.length() }
        // hanging in the air: a steady note, muffled by the hull for whoever is aboard
        : ship.hoverMode && ship.parkedLocal ? { load: 0.72, height: heldUp.height, distance: state === 'walk' || state === 'skydive' ? ship.group.position.length() : 55 }
          : motorPool?.jets || null,
    rift: riftRoute ? riftPortal.openness * (riftRoute.arrived ? 0.35 : 1) : 0,
    water: waterContact,
    underwater: envUnderwater,
    paused,
  });
  // the ship's own sounds: cabin bed while aboard, events placed in ship space
  {
    const seated = shipView.isCockpit() && !shipView.shipwalk;
    const inPilotFlow = state === 'space' || state === 'landed' || state === 'landing' || state === 'takeoff';
    const aboard = inPilotFlow && seated ? 1 : insideHull;
    let listener = { x: 0, z: ship.def.dims.eyeZ, yaw: 0 };
    if (shipView.shipwalk) {
      listener = { x: shipView.walkPos.x, z: shipView.walkPos.z, yaw: shipView.walkYaw };
    } else if (state === 'hangar') {
      listener = { x: departure.bodyPos.x, z: departure.bodyPos.z, yaw: departure.yaw };
    } else if (state === 'walk' && ship.parkedPosUniv) {
      const p = playerShipLocal();
      if (p) {
        _rampInvQuat.copy(ship.parkedQuat).invert();
        _q.copy(_rampInvQuat).multiply(nav.quat).normalize();
        _rampEuler.setFromQuaternion(_q, 'YXZ');
        listener = { x: p.x, z: p.z, yaw: _rampEuler.y };
      }
    }
    shipAudio.update({
      aboard,
      seated: seated && inPilotFlow,
      listener,
      cabin: ship.cabinLightT ?? 1,
      paused,
      events: ship.events,
    });
  }
  // Background music director: resolves multi-track pools, biome day/night &
  // alpine snow hysteresis, civilization landmarks, underwater/gas-giant dives,
  // rift/warp transits, and surface robot combat (+ 5 s cooldown linger).
  {
    const heroActive = document.body.classList.contains('hero-active');
    let blackHoleRatio = Infinity;
    for (const object of universe.system?.compactObjects || []) {
      const accR = object.spec?.accretionRadius;
      if (accR > 0) {
        const ratio = nav.pos.distanceTo(object.posUniv) / accR;
        if (ratio < blackHoleRatio) blackHoleRatio = ratio;
      }
    }
    const scorePlanet = state === 'walk' ? walkCtl.planet
      : (state === 'landing' || ((state === 'landed' || state === 'shipwalk') && shipLanded))
        ? (ship.parkedPlanet || nearest)
        : nearest;
    let scoreSnowWeight = state === 'walk' ? currentWalkSnowWeight : 0;
    if (state !== 'walk' && scorePlanet && (scorePlanet.type === 'lush' || scorePlanet.type === 'ocean')
      && (state === 'landing' || ((state === 'landed' || state === 'shipwalk') && shipLanded))
      && ship.parkedLocal) {
      _v.copy(ship.parkedLocal).normalize();
      scoreSnowWeight = Math.max(0, scorePlanet.snowWeightAt?.(_v, scorePlanet.height(_v, 64)) || 0);
    }
    let civilizationSiteType = null;
    let civilizationDistance = Infinity;
    if (scorePlanet?.type === 'artificialHabitat') {
      civilizationSiteType = 'hero-floating-city';
      civilizationDistance = Math.max(0, nav.pos.distanceTo(scorePlanet.posUniv) - (scorePlanet.R || 0));
    } else if (scorePlanet?.civilizationSite?.landingZone?.normal) {
      civilizationSiteType = scorePlanet.civilizationSite.type;
      const n = scorePlanet.civilizationSite.landingZone.normal;
      _v.set(n[0], n[1], n[2]).normalize();
      _v.multiplyScalar(scorePlanet.surfaceRadius ? scorePlanet.surfaceRadius(_v) : scorePlanet.R);
      scorePlanet.localPositionToWorld(_v, _v2);
      civilizationDistance = nav.pos.distanceTo(_v2);
    }
    let nearOrbitalStation = false;
    if (inFlight()) {
      for (const entry of universe.system?.artificialSites || []) {
        if (!entry.parentBody && entry.posUniv && nav.pos.distanceTo(entry.posUniv) < 320000) {
          nearOrbitalStation = true;
          break;
        }
      }
    }
    const outpostRobots = surfaceGameplay?.outpostRobots;
    const surfaceCombat = Boolean(
      state === 'walk'
      && outpostRobots?.deployed
      && !outpostRobots.friendly
      && outpostRobots.units.some((u) => u.alive && !u.passive && (
        u.mode === 'engage'
        || u.mode === 'search'
        || (outpostRobots.player?.pos && u.pos.distanceToSquared(outpostRobots.player.pos) < 46 * 46)
      )),
    );
    const gasGiantAltRatio = nearest?.isGasGiant && nearest.atmoHeight > 0
      ? nearestAlt / nearest.atmoHeight
      : null;
    const muffledCabin = Boolean(
      shipLanded
      && (state === 'landed' || state === 'shipwalk')
      && !shipView.rampOpen(),
    );

    radio.setHeroActive(heroActive);
    radio.setInShip((isShipRadioState(state) && !arrival) || (state === 'walk' && (Boolean(motorPool?.aboard) || wristMap.suitRadio)));
    radioUI.setPlace(atRoverWheel(), atRoverWheel() && motorPool.ride.view === 'cab');
    radioUI.setAvailable(canUseRadio());
    music.setExternalOverride(radio.isOverridingBgm());
    music.update({
      dt: rawDt,
      state: spaceCtl.voyage?.flying && spaceCtl.voyage.plan.cross ? 'warp' : state,
      heroActive,
      starmapOpen: !!starMap?.isOpen,
      routeChoiceOpen: Boolean(pendingRoute && !pendingRoute.warpRequested && !riftRoute),
      riftActive: Boolean(riftRoute && !riftRoute.arrived),
      nearBlackHole: blackHoleRatio < 7.0,
      blackHoleRatio: Number.isFinite(blackHoleRatio) ? blackHoleRatio : null,
      gasGiantAltRatio,
      underwater: envUnderwater,
      surfaceCombat,
      planetType: scorePlanet?.type || null,
      planetKey: scorePlanet?.bodyId || scorePlanet?.seed || null,
      shipLanded,
      snowWeight: scoreSnowWeight,
      dayFactor: envDay,
      civilizationSiteType,
      civilizationDistance,
      nearOrbitalStation,
      atFlightDeck: Boolean(arrival?.started || departure),
      muffledCabin,
    });
  }

  // HUD
  const boostSpeedLimit = spaceCtl.boostLimit + (Math.max(DRIVE.cruiseLimit, spaceCtl.targetSpeed)
    - DRIVE.boostLimit) * spaceCtl.fieldLoad;
  // A pulse moves the ship without adding persistent velocity.
  const pulseDisplaySpeed = state === 'space' && pulseBurst
    ? lerp(nav.vel.length(), Math.max(_velActual.length(), boostSpeedLimit * (1 + pulseVisual * 1.8)),
      smoothstep(0, 0.15, pulseVisual))
    : 0;
  const spd = state === 'walk' ? walkCtl.hSpeed.length()
    : state === 'skydive' ? skydiveCtl.airspeed
    : state === 'landed' ? 0
    : (state === 'landing' || state === 'takeoff') ? scriptedFlightSpd
    : inFlight() ? Math.max(spaceCtl.speed, pulseDisplaySpeed)
    : _velActual.length();
  const diving = nearest?.isGasGiant && nearestAlt < nearest.atmoHeight;
  // The locked body is what the altimeter measures on the way there, but not
  // once the ship is down about another one: there it is that ground that counts.
  const telemetryBody = state === 'space' && focusPlanet && !diving && !(nearest && nearestAlt < nearest.R)
    ? focusPlanet : nearest;
  let telemetryAltitude = telemetryBody
    ? telemetryBody.altitudeAt(_v.copy(flightPose().pos).sub(telemetryBody.posUniv)) : Infinity;
  let altitudeReference = t('hud.altitudeSurface');
  if (telemetryBody?.isGasGiant) {
    const axis = telemetryBody.worldOffsetToLocal(spaceCtl.travelVelocity, _v2);
    const height = telemetryBody.environment.sample(telemetryBody.worldPositionToLocal(flightPose().pos, _v),
      axis, giantTelemetry).cloudHeight;
    if (diving) {
      giantRadial.subVectors(flightPose().pos, nearest.posUniv);
      giantTelemetry.radialSpeed = giantRadial.dot(spaceCtl.travelVelocity) / Math.max(1, giantRadial.length());
      giantRadial.applyQuaternion(_q.copy(camera.quaternion).invert());
    }
    altitudeReference = height < 0 ? t('hud.belowClouds') : t('hud.aboveClouds');
    telemetryAltitude = Math.abs(height);
  } else if (telemetryBody?.oceanSurface && telemetryAltitude < 100000) {
    const surface = telemetryBody.sampleWaterSurface(
      telemetryBody.worldPositionToLocal(flightPose().pos, _v), telemetryBody.weatherHours, { normal: false });
    if (surface?.wet) {
      altitudeReference = surface.clearance < 0 ? t('hud.depth') : t('hud.seaAltitude');
      telemetryAltitude = Math.abs(surface.clearance);
    }
  }
  ui.setAltitude(telemetryAltitude < 2e7 ? Math.max(0, telemetryAltitude) : null, spd, altitudeReference);
  const showDrive = state === 'space' && !pulseBurst && !arrival && !riftRoute && !pendingRoute;
  if (showDrive) flightPath.copy(spaceCtl.travelVelocity).applyQuaternion(_q.copy(camera.quaternion).invert());
  ui.shipHud.setGiantCourse(showDrive && diving ? giantTelemetry : null, giantRadial, gamePrefs.get().game.giantExit);
  ui.shipHud.setFlightPath(showDrive, flightPath, camera, spaceCtl, structureAhead,
    diving ? giantTelemetry.exit : null);
  // A pulse is over in a moment; the key stands where it stood.
  if (!pulseBurst) {
    ui.shipHud.setDriveCall(driveTeller.update(dt, showDrive && spaceCtl.enabled ? { ctl: spaceCtl, clearance: driveClear(),
      goal: voyageNav.goal ? localName(voyageNav.goal.label) : '', speed: spd, deck: shipView.isCockpit() } : null));
  }
  ui.setFlightTelemetry({
    speed: spd,
    speedLimit: boostSpeedLimit,
    boost: boostVisual,
    atmosphere: envInAtmo,
    pulse: pulseVisual,
    pulseFuel,
    pulseFuelMax: PULSE_FUEL_MAX,
    pulseInfinite: DEV_INFINITE_PULSE,
    pulseRecharging: !pulseActive && pulseRechargeDelay <= 0 && pulseFuel < PULSE_FUEL_MAX - 0.005,
  });
  _v.set(0, 0, -1).applyQuaternion(nav.quat);
  const headingDeg = Math.atan2(_v.x, -_v.z) * 180 / Math.PI;
  ui.setHeading(headingDeg);
  // cockpit displays read the same numbers the HUD shows
  {
    const t = ship.telemetry ??= {};
    const attitude = ship.group.quaternion;
    _shipFwd.set(0, 0, -1).applyQuaternion(attitude);
    t.speed = ship.parkedLocal && !ship.landingPose ? 0 : spd;
    t.alt = telemetryAltitude;
    t.heading = (Math.atan2(_shipFwd.x, -_shipFwd.z) * 180 / Math.PI + 360) % 360;
    t.shield = ringEncounter.shield.level; t.gun = t.hull = 1;
    t.body = telemetryBody?.name || '';
    t.mail = office.state.news; t.jobs = farshore.forum.taken.length;
    t.system = universe.system?.name || '';
    t.mode = shipView.helm ? 'auto' : state;
    t.gear = ship.gearT || 0;
    t.ramp = ship.rampT || 0;
    t.fuel = PULSE_FUEL_MAX > 0 ? pulseFuel / PULSE_FUEL_MAX : 1;
    t.atmosphere = envInAtmo;
    if (nearest) {
      _shipUp.copy(flightPose().pos).sub(nearest.posUniv).normalize();
      _shipRight.set(1, 0, 0).applyQuaternion(attitude);
      t.pitch = Math.asin(clamp(_shipFwd.dot(_shipUp), -1, 1));
      t.roll = Math.atan2(-_shipRight.dot(_shipUp), _shipFwd.set(0, 1, 0).applyQuaternion(attitude).dot(_shipUp));
    } else {
      t.pitch = 0;
      t.roll = 0;
    }
  }

  // Snow about the walker, for the music director. The alpine theme is only
  // eligible on habitable worlds (handled in pickTrack); on other types the
  // value stays at 0 so their own ambience takes precedence.
  if (state === 'walk' && walkCtl.planet && (snowAcc += dt) >= .15) {
    snowAcc = 0;
    const p = walkCtl.planet;
    _up.copy(walkCtl.posLocal).normalize();
    currentWalkSnowWeight = (p.type === 'lush' || p.type === 'ocean')
      ? Math.max(0, p.snowWeightAt?.(_up, p.height(_up, 64)) || 0)
      : 0;
  }
  // Only the opaque tunnel between the system hand-off and the exit may drop
  // the local medium. During the spool the departure planet is still in full
  // view and must keep its atmosphere, ocean and clouds.
  const warpMediumHidden = state === 'warp' && !!warpTransit?.swapped && !warpRevealActive;
  // Underwater optics are owned by Beer-Lambert water fog, seabed caustics,
  // Snell's window, and underwater shafts — never aerial haze or sky clouds.
  const localAtmospherePlanet = (warpMediumHidden || envUnderwater) ? null
    : nodePipeline.cloudPass && inFlight()
      ? atmosphereBody(universe.planets(), nearest, atmospherePass.activePlanet, nav.pos, camera)
      : nearest;
  nodePipeline.setActiveAtmosphere(localAtmospherePlanet?.isGasGiant
    || localAtmospherePlanet?.type === 'artificialHabitat' || voyaging && !airReady(localAtmospherePlanet)
    ? null : localAtmospherePlanet, nav.pos);
  // The cockpit hull and the first-person weapon rig share the depth-cleared
  // foreground layer. Walking parks the ship back in world space, but the gun
  // still owns this pass; tying it only to ship.foregroundOnly hid all four
  // weapon models after landing.
  // The dust of a landing goes there too, in front of the clouds.
  const washInFront = (landingWash.active || previousWash?.active || outings.stirring) && !inFlight() && (state === 'walk' || !shipView.isCockpit());
  // Its shadow is on the ground all the same, from low flight on: it must not pop up when a landing starts.
  // So is that of the walker's head, which the eye is inside of.
  shadowOnlyLayers.set(BODY_SHADE_LAYER);
  if (ship.foregroundOnly && (aboardOnPad || (state === 'walk' || !shipView.isCockpit())
    && (ship.landingPose ? ship.hoverMode !== 'high' : inFlight() && nearestAlt < 160))) shadowOnlyLayers.mask |= ship.group.layers.mask;
  scene.userData.shadowLayers = shadowOnlyLayers;
  foregroundPass.enabled = ship.foregroundOnly || washInFront || surfaceWeapons.rig.visible || skydiveCtl.inFront;
  // During scripted surface manoeuvres (recall fly-in, landing, liftoff, hover
  // departure) keep the ship on ForegroundPass AFTER LiteCloudPass so clouds
  // never paste over the moving hull, while retaining the opaque scene depth
  // buffer so mountains, ridges and trees still properly occlude the ship.
  // Flying through a wood or a ring is the same: what stands before the hull or falls over it hides it.
  // And so is the ramp, let down on the ground.
  const keepSceneDepthForShip = (Boolean(ship.landingPose) || state==='hangar' || (inFlight() && (vegetationDisturbance.trees.near.length > 0 || ringEncounter.among))
      || (aboardOnPad && shipView.rampT > 0.01))
    && !nodePipeline.portalComposite.enabled
    && !nodePipeline.warp.enabled
    && (state === 'hangar' || state === 'walk' || state === 'skydive' || state === 'spacewalk' || !shipView.isCockpit());
  const keepSceneDepth = keepSceneDepthForShip || washInFront && !nodePipeline.portalComposite.enabled && !nodePipeline.warp.enabled;
  foregroundPass.clearDepth = !keepSceneDepth;
  ringEncounter.front(keepSceneDepth && foregroundPass.enabled ? SHIP_FOREGROUND_LAYER : 0);
  updateLandingWash(paused ? 0 : dt, keepSceneDepth && foregroundPass.enabled);
  updateShipLights(paused ? 0 : dt);
  if (!paused) tellOfTheLamp(dt);
  roverScene.front = keepSceneDepth && foregroundPass.enabled;
  // Keep the seat and glazing together when a scripted camera takes over.
  // A settled view from astern still skips the entire interior pass.
  const canopyReveal = shipView.canopyReveal ?? 0;
  const needsForegroundInterior = ship.foregroundOnly && (insideView || canopyReveal > 0.001);
  // The canopy shows the real flight deck whenever it is drawn behind it and
  // its baked stand-in otherwise (see GLASS_COAT).
  const canopyStandIn = ship.mats?.glassCoat?.userData.glassInterior;
  if (canopyStandIn) canopyStandIn.value = !ship.foregroundOnly || insideView ? 0 : 1 - canopyReveal;
  const deckDrawn = !ship.foregroundOnly || needsForegroundInterior;
  ship.setCanopyBehindDrawn?.(deckDrawn);
  if (deckDrawn) ship.int?.showCabin(eyeAboard() || shipView.rampT > .01
    || photoMode.active || !!explorerObserver, shipView.throughStairs);
  if (surfaceGameplay.fpBodyMode === 'seated' && (!deckDrawn || !ship.group.visible || !ship.int?.group.visible)) {
    explorer.root.visible = false;
  }
  const foregroundLayers = needsForegroundInterior
    ? [SHIP_FOREGROUND_LAYER, SHIP_INTERIOR_LAYER]
    : [SHIP_FOREGROUND_LAYER];
  if (!explorerObserver && !photoMode.active && surfaceWeapons.rig.visible) foregroundLayers.push(WEAPON_FOREGROUND_LAYER);
  if (skydiveCtl.inFront) foregroundLayers.push(SKYDIVE_RIG_LAYER);
  foregroundPass.setLayers(foregroundLayers);
  syncSkydiveViewCamera();
  if (parkedInteriorPass) parkedInteriorPass.enabled = !ship.foregroundOnly;
  configureShipForegroundLightingLayers();

  statAcc += dt;
  if (statAcc > 0.5) {
    statAcc = 0;
    // The detailed counter is hidden outside ?debug=1. Recursing through every
    // terrain and water node anyway caused a regular 2 Hz CPU spike that was
    // visible in 1% lows despite contributing no player-facing UI.
    if (document.body.classList.contains('debug-hud')) {
      const info = { calls: latestRenderCalls, triangles: latestRenderTriangles };
      let terrainChunks = 0, waterChunks = 0;
      let terrainPending = 0, waterPending = 0;
      for (const p of universe.planets()) {
        terrainChunks += p.lod.countChunks();
        terrainPending += pendingChunks(p.lod);
        if (p.waterLod) {
          waterChunks += p.waterLod.countChunks();
          waterPending += pendingChunks(p.waterLod);
        }
      }
      ui.setStats(`${performanceSnapshot().averageFps.toFixed(0)} fps · ${info.calls} draws · ${(info.triangles / 1e6).toFixed(2)} Mtri · ${terrainChunks}/${waterChunks} terrain/water · ${terrainPending}/${waterPending} queued · ${activeBolts} bolts · ${renderDpr.toFixed(2)}×`);
    }
  }

  const adaptiveReady = loadingCleared
    && surfacePipelinesReady && !shipPipelineWarmPending
    && !postPipelinesWarmPending && !weaponPipelinesWarmPending && !walkGameplayWarmPending
    && !heroTransitionActive && !FREEZE;
  if (!adaptiveReady) {
    adaptiveStableSince = performance.now();
    adaptiveGovernor.markNotReady(adaptiveStableSince);
  }

  if (!FREEZE && !photoMode.active && !(DEV_SERVER && devWaterWakeFixture?.held)) tickShaders(dt);
  // Capture owns admission. Finish any missing geometry before the one
  // presentation that may advance temporal histories for this tick.
  if (shot) return;
  if (QUALITY_LOW && !surfacePipelinesReady
    && performance.now() - startupWarmStartedAt >= STARTUP_SHADER_BUDGET_MS) {
    releaseStartupPrewarm('low-tier startup deadline exceeded');
  }
  // Skip the actual GPU work while the WebGL context is lost — Three.js
  // no-ops render() anyway, but skipping avoids noise from the post chain
  // trying to read stale render targets. The context-lost HUD hint is
  // surfaced from the listener.
  const menuReady = !arrival || (arrival.ready && arrival.shot === 'orbit');
  let worldRendered = false;
  if (!contextLost) {
    const startupDeferWorldDraw = !loadingCleared && (
      postPipelinesWarmPending || weaponPipelinesWarmPending || walkGameplayWarmPending
      || (!QUALITY_LOW && (!startupTerrainReady() || pendingChunks() > 0)
        && performance.now() - startupWarmStartedAt < STARTUP_WARM_BUDGET_MS + STARTUP_TERRAIN_GRACE_MS)
    );
    if (startupDeferWorldDraw) {
      nodePipeline.submitFrame(() => {
        finishSurfaceBootstrap();
      });
    } else if (!nodePipeline.framePacer?.canSubmit || nodePipeline.framePacer.canSubmit()) {
      worldRendered = frameGpuTimer.measure(() => renderWorldFrame(), {
        skip: Boolean(nodePipeline.profiler),
      });
      if (worldRendered) {
        if (loadingCleared && !arrival && !paused && (inFlight() || state === 'walk')
            && nodePipeline.world?.stageStaticGeometry) {
          if (exteriorGraceFrames > 0) exteriorGraceFrames--;
          else stageApproachResources(livePorts, nodePipeline.world, nearest, nearestAlt);
        } else if (loadingCleared && arrival && nodePipeline.world?.stageStaticGeometry) stageHall(nodePipeline.world, arrival.port);
        else if (loadingCleared && departure && !paused && nodePipeline.world?.stageStaticGeometry) stageOutside(nodePipeline.world, departure.port);
        nodePipeline.framePacer?.submittedFrame?.();
      }
    }
    if(worldRendered) {
      if (arrival && !document.hidden) {
        const shot = arrival.shot;
        arrival.present(arrival.pending);
        if (shot !== arrival.shot && arrival.shot === 'orbit') {
          nodePipeline.invalidateTemporalHistory('station-gate');
        }
      }
      // A paced-out RAF is simulation time, not another presented frame.
      // Keep severe stalls and the full interval across skipped callbacks.
      const frameEndNow = performance.now();
      const timing=presentedFrames.present(frameEndNow);
      if(timing!==null) {
        if(timing.recorded) {
          observePreset(timing.elapsedMs);
          perfEmaMs+=(Math.min(timing.activeMs,100)-perfEmaMs)*.025;
          const preFrameSpinMs = Number.isFinite(rafTs)
            ? clamp(frameCpuStart - rafTs, 0, Math.max(0, timing.activeMs - 1))
            : 0;
          const rawCpuBusyMs = preFrameSpinMs + Math.max(0, frameEndNow - frameCpuStart);
          const renderCpuMs = Math.max(0.2, rawCpuBusyMs - (sceneBuildBudget.spentMs || 0));
          const streamingActive = Boolean(
            (nearest?.lod && pendingChunks(nearest.lod) > 4)
            || (nearest?.waterLod && pendingChunks(nearest.waterLod) > 4)
            || nearest?.nearWaterPatch?.build
          );
          adaptiveGovernor.setTargetFrameMs(targetFrameTime());
          const decision = adaptiveGovernor.update({
            now: frameEndNow,
            ready: adaptiveReady,
            // A transit is a short covered cinematic: stepping quality inside it
            // would drop the nearby world's resolution in view of the camera
            // and reallocate every target mid-flight (a visible hitch).
            locked: !adaptation.maxStage || adaptiveQualityLocked || transitHoldsQuality(),
            streaming: streamingActive,
            cloudQueueMs: adaptation.scale && adaptiveStage < 2 && nodePipeline.cloudPass?.volume
                && nodePipeline.cloudPass.marchUniforms.uFlightGrid.value > 0.5
              ? nodePipeline.framePacer?.completionMs : 0,
            activeMs: timing.activeMs,
            cpuWorkMs: renderCpuMs,
            gpuWorkMs: frameGpuTimer.latestMs(),
            stage: adaptiveStage,
            renderDpr,
            ceilingDpr: computeCeilingDpr(),
            dprMin: QUALITY_PROFILE.dprMin,
          });
          if (decision.action === 'stage') applyAdaptiveStage(decision.stage, { defer: true });
          else if (decision.action === 'dpr') setRenderDpr(decision.dpr, { defer: true });
        }
        if(DEV_SERVER) {
          devFpsElapsed+=timing.elapsedMs/1000;devFpsFrames++;
          if(devFpsElapsed>=.45) {
            ui.setDevFps(devFpsFrames/devFpsElapsed);devFpsElapsed=0;devFpsFrames=0;
          }
        }
      }
      const info=renderer.info.render;
      latestRenderCalls=info.calls;latestRenderTriangles=info.triangles;
    }
  }
  prevNavPos.copy(nav.pos);
  // startupTerrainReady walks both quadtrees. Never run this opening
  // gate (or snapshot cloud preparation) in a playable flight.
  if (loadingCleared) {
    if (openingShares && !arrival && !programsComing.count) {
      openingShares = false;
      shareThreads(Infinity);
    }
    return;
  }
  const startupAssetsReady = ship.heroLoadSettled
    && (shipPipelinesWarmed || ship.heroLoadFailed);
  const startupTerrainTimedOut = performance.now() - startupWarmStartedAt
    >= STARTUP_WARM_BUDGET_MS + STARTUP_TERRAIN_GRACE_MS;
  const startupSystemReady = Boolean(universe.system?.built)
    && pendingChunks() === 0;
  // High/Ultra never hands control over with an active opening-planet build
  // queue. The old timeout merely hid the loading screen while hundreds of
  // GPU uploads moved into the hero shot. Performance tier keeps a bounded
  // escape hatch for adapters where quality is explicitly secondary.
  const terrainReady = (startupTerrainReady() && startupSystemReady)
    || (QUALITY_LOW && startupTerrainTimedOut);
  if (comingBack) settleBack();
  if (!loadingCleared) {
    // Stage-weighted target — only moves forward. Each milestone contributes
    // a fixed slice so the bar reflects real pipeline readiness instead of an
    // infinite CSS sweep that resets to zero.
    let target = 0;
    if (frameNo >= 3) target += 0.15;
    if (surfacePipelinesReady) target += 0.3;
    if (startupAssetsReady) target += 0.2;
    if (terrainReady) target += 0.2;
    // A gate draw can happen before the station is assembled. Keep the
    // last part for the first actual menu view and its outstanding worlds.
    if (worldRendered && menuReady && worldsReady()) target += 0.15;
    if (loadingProgress < target) {
      loadingProgress += (target - loadingProgress) * Math.min(1, dt * 5);
      if (loadingProgress > target) loadingProgress = target;
    }
    ui.setLoadingProgress(loadingProgress);
  }
  if (!loadingCleared && menuReady && frameNo >= 3 && surfacePipelinesReady
    && !postPipelinesWarmPending && !weaponPipelinesWarmPending && !walkGameplayWarmPending
    && startupAssetsReady && terrainReady && worldRendered && worldsReady() && backAgain()) {
    if (!shipPipelinesWarmed) {
      for (const mesh of surfaceBootstrapMeshes.splice(0)) {
        mesh.removeFromParent();
        if (mesh.isInstancedMesh) mesh.dispose();
        else mesh.geometry.dispose();
      }
    }
    loadingProgress = 1;
    ui.setLoadingProgress(1);
    loadingCleared = true;
    shareOpening();
    window.deepSpaceBoot?.done(true);
    window.deepSpaceRun?.({ phase: 'playing' });
    ui.setLoading(false);
    for (const p of universe.system?.planets || []) p.deferWeatherStream = false;
    returned();
  } else if (!loadingCleared && (!arrival || arrival.ready) && backAgain() && Boolean(universe.system?.built)
    && performance.now() - startupWarmStartedAt
      > STARTUP_SHADER_BUDGET_MS + STARTUP_TERRAIN_GRACE_MS + 3000
    && !startupStillCompiling()) {
    // Keep the older escape for unrelated startup stages, but never reveal an
    // empty canvas while a required cloud program still owns readiness. Its
    // own deadline/failure remains explicit; it is not a completed world draw.
    if(!surfacePipelinesReady||surfaceBootstrapPending||postPipelinesWarmPending||weaponPipelinesWarmPending||walkGameplayWarmPending)
      releaseStartupPrewarm('loading mask safety deadline exceeded');
    // Aborting a warmup is not a presented title frame. On a slow cold
    // boot keep the opaque cover through the gate and first orbital draw.
    if (arrival && (!menuReady || !worldRendered)) return;
    console.warn('loading mask forced clear by safety-net timeout');
    loadingProgress = 1;
    ui.setLoadingProgress(1);
    loadingCleared = true;
    shareOpening();
    window.deepSpaceBoot?.done(true);
    window.deepSpaceRun?.({ phase: 'playing' });
    ui.setLoading(false);
    for (const p of universe.system?.planets || []) p.deferWeatherStream = false;
    returned();
  }
}

// Build up to planet-1 (pelagic ocean world) first so both terrestrial water
// topologies exist, compute full-system stellarOccluders from ephemeris frames
// so STELLAR_UNION_OCCLUSION matches the built system, then kick off all async
// ANGLE C++ FXC shader compiles BEFORE building the remaining secondary bodies!
if (parallelOpening) {
  await firstRoots;
  await universe.system.landSolved();
}
while (universe.system && !universe.system.built && universe.system.planets.length < 3) {
  universe.system.buildNext({ deferRoots: parallelOpening });
  if (parallelOpening) primeOpeningGround(universe.system.planets.at(-1));
  if (parallelOpening) await yieldOpening();
}
if (parallelOpening) await buildOpeningRoots();
for (let i = 1; i < (universe.system?.planets?.length || 0); i++) {
  universe.system.planets[i].deferWeatherStream = true;
}
wireUniverse(universe);
spawn(SHOW_HERO);
if (scenicVisit) {
  try { restoreScenery(scenicVisit); }
  catch (e) {
    visitError = e.message;
    scenicVisit = null;
    spawn(false);
  }
}
if (comingBack) {
  // (the note is used up: what cannot be found again leaves the title)
  try { putBack(comingBack); } catch (error) { console.warn('not back', error); location.reload(); await new Promise(() => {}); }
}
if (visitError) {
  const warning = document.createElement('dialog');
  warning.textContent = t('visit.failed', { error: visitError });
  const back = document.createElement('button');
  back.textContent = t('menu.quit');
  back.onclick = () => location.replace(location.pathname);
  warning.oncancel = () => location.replace(location.pathname);
  warning.append(back);
  document.body.append(warning);
  warning.showModal();
}
ui.setLoading(true, () => t('loading.title'));
const network = new NetworkWatch();
setInterval(() => {
  if (!loadingCleared) return;
  if (loadingCleared && !refusalTold && programsComing.refused.length) {
    refusalTold = true;
    ui.setPerformanceNotice(() => t('gpu.refused'), 20000);
  }
  ui.setNetworkNotice(network.sample({
    playing: !document.body.classList.contains('hero-active'),
    altitude: nearest?.isGasGiant ? Infinity : nearestAlt,
    planet: nearest,
    onFoot: state === 'walk',
  }));
}, 500);
// Bootstrap shows the pre-hero splash (clean "Deep Space" title card) behind
// the loading veil; a click dissolves into the full hero start page.
ui.showSplash(SHOW_HERO);
ui.setContinue(SHOW_HERO && readSave() ? () => describeSave(readSave()) : null);
if (SHOW_HERO) {
  spaceCtl.enabled = false;
  const port = universe.system?.homePort;
  if (port && stationOpening) {
    arrival = new StationArrival(port, document.getElementById('arrival-cut'),
      window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    // Keep HALCYON behind the camera, within the full-detail LOD. Hiding
    // its group also removes the cabin lights from traverseVisible during
    // startup, forcing a completely new set of shaders on the first step.
    ship.introOffset.set(0, 0, -143);
    universe.system.updateCelestial(TITLE_HOURS);
    arrival.pose(nav, camera.aspect);
    port.prepare().then(() => {
      if (!arrival || arrival.port !== port) return;
      if (port.hall && port.structure && !ship.heroLoadFailed) {
        prewarmHomePort(port);
        arrival.ready = true;
        void openHome(port);
      } else {
        arrival = null;
        universe.system.updateCelestial(celestialClock.hours);
        spawn(true);
        spaceCtl.enabled = false;
      }
    });
  }
}
const bootstrapSurfacePlanet = universe.system.planets[0];
nearest = bootstrapSurfacePlanet || null;
if (nearest) {
  _v.copy(nav.pos).sub(nearest.posUniv);
  nearestAlt = nearest.altitudeAt(_v);
}
ambience(0);
if (bootstrapSurfacePlanet && universe.system?._specs?.length > universe.system.planets.length) {
  const ephemerisBodies = universe.system._specs.map((s) => (
    universe.system.bodyById.get(s.bodyId)
      || { posUniv: universe.system.frames.get(s.bodyId)?.position || new THREE.Vector3(), R: s.radius || 1000 }
  ));
  bootstrapSurfacePlanet.setStellarOccluders?.(
    selectStellarOccluders(bootstrapSurfacePlanet, ephemerisBodies, universe.system.starViews));
}
if (bootstrapSurfacePlanet && !bootstrapSurfacePlanet.isGasGiant) {
  nodePipeline.setActiveAtmosphere(bootstrapSurfacePlanet, nav.pos);
  if (warmForestAtBoot) {
    window.deepSpaceBoot?.stage?.('loading.forest', 0.32);
    await homeTrees;
    if (parallelOpening) await yieldOpening();
    scatter.setPlanet(bootstrapSurfacePlanet);
    for (const mesh of Object.values(scatter.meshes)) mesh.visible = false;
    if (FARFLORA) farFlora.setPlanet(bootstrapSurfacePlanet);
    if (parallelOpening) await yieldOpening();
    if (farFlora.meshes) for (const mesh of farFlora.meshes) mesh.visible = false;
  }
  if (QUALITY_LOW) {
    renderer.debug.checkShaderErrors = qs.get('shaderchecks') === '1';
  } else {
    prewarmSurfacePipelines(bootstrapSurfacePlanet, universe.system?.planets || null);
  }
}
window.deepSpaceBoot?.stage?.('loading.orbit', 0.42, programsComing);
skydiveCtl.prepareRig();
await prewarmGameplayPipelines();
prewarmLoadedShipPipelines();
while (universe.system && !universe.system.built) {
  universe.system.buildNext({ deferRoots: parallelOpening });
  const latest = universe.system.planets.at(-1);
  if (latest && latest !== bootstrapSurfacePlanet) latest.deferWeatherStream = true;
  if (parallelOpening) await yieldOpening();
}
wireUniverse(universe);
startupWarmStartedAt = performance.now();
// The driver can hold presentation while compiling the first large
// programs. Keep publishing completed worker tiles between those frames,
// without drawing, advancing the simulation or moving the loading gates.
function streamOpening() {
  if (loadingCleared || contextLost) return;
  const building = !document.hidden && !paused && pendingChunks() > 0;
  if (building && flushChunkQueue(5, true)) lastBuildFrame = frameNo;
  setTimeout(streamOpening, building ? 8 : 32);
}
if (parallelOpening) setTimeout(streamOpening, 8);
if (captureDriver) Object.assign(captureDriver, {
  migration: planetLife?.layers.goose,
  updateFrame, renderWorldFrame, clock, celestialClock, universe, nav, camera, ship,
  scatter, pendingChunks, flushChunkQueue, geometryPages,
});
frame();

// ---- debug / test API (used by tools/screenshot.js) ----------------------------

window.NMS = {
  version: VERSION,
  radio: {
    open: () => { unlockAudio(); return radioUI.open(); },
    close: (opts) => radioUI.close(opts),
    toggle: () => { unlockAudio(); return radioUI.toggle(); },
    setPower: (on) => { unlockAudio(); radio.setPower(on); return radio.getState(); },
    playTrack: (id) => { unlockAudio(); radio.playTrack(id); return radio.getState(); },
    next: () => { unlockAudio(); radio.next(); return radio.getState(); },
    prev: () => { unlockAudio(); radio.prev(); return radio.getState(); },
    setMode: (mode) => { radio.setMode(mode); return radio.getState(); },
    setVolume: (v) => { radio.setVolume(v); return radio.getState(); },
    setMuted: (m) => { radio.setMuted(m); return radio.getState(); },
    setAcousticMode: (m) => { radio.setAcousticMode(m); return radio.getState(); },
    setLyricsVisible: (v) => { radioUI.setLyricsVisible(v); return radioUI.showLyrics; },
    isOpen: () => radioUI.isOpen,
    state: () => radio.getState(),
    bgmState: () => ({
      current: music.current,
      currentPool: music.currentPool,
      externalOverride: music.externalOverride,
    }),
  },
  get _ff() { return farFlora; },           // debug handle (headless diagnostics)
  get _rocks() { return rockField; },
  get _plants() { return plantField; },
  _walk: walkCtl,
  _renderer: renderer,
  _pipeline: nodePipeline,  // debug handle (headless diagnostics)
  _THREE: THREE,
  _planet(i = 0) {
    while (universe.system && !universe.system.built && universe.system.planets.length <= i) {
      universe.system.buildNext();
    }
    return universe.system?.planets[i] || null;
  },
  get booted() {
    return loadingCleared;
  },
  get state() { return state; },
  terrainFollowState() {
    return { ...terrainFollow.stats, speedCeiling: spaceCtl.speedCeiling, clampContacts: flightTerrainContacts };
  },
  setTerrainFollow(value = true) {
    if (!DEV_SERVER) return null;
    terrainFollowEnabled = !!value;
    terrainFollow.reset();
    return terrainFollowEnabled;
  },
  surfaceWarmupState() {return {ready:surfacePipelinesReady,pending:surfaceBootstrapPending,
    expired:startupPrewarmExpired,remainingMeshes:surfaceBootstrapMeshes.length,stats:surfaceBootstrapStats};},
  geometryPageStats() { return geometryPages.snapshot(); },
  sceneBuildState() {return sceneBuildBudget.snapshot();},
  warpPreparationState() {
    const prepared = warpPreparedSystem || transferredPreparedDestination?.system || null;
    const route = pendingRoute || transferredPreparedDestination?.route || null;
    return {
      routeStarId: route?.star?.id || null,
      targetBodyId: route?.bodyId || null,
      preparedStarId: prepared?.star?.id || null,
      builtBodies: prepared?.bodyById?.size || 0,
      totalBodies: prepared?._specs?.length || 0,
      targetReady: !!(route?.bodyId && prepared?.bodyById?.has(route.bodyId)),
      lodWarmState: warpPreparedLodWarmState,
      lodReady: warpPreparedLodWarmState === 'complete'
        || warpPreparedLodWarmState === 'idle',
      lodWarmError: warpPreparedLodWarmError,
      terrain: warpPreparedLodWarmPlanet?.lod?.debugStats?.() || null,
      waterLod: warpPreparedLodWarmPlanet?.waterLod?.debugStats?.() || null,
      waterWarmState: warpPreparedWaterWarmState,
      waterReady: warpPreparedWaterWarmState === 'complete'
        || warpPreparedWaterWarmState === 'idle',
      waterWarmError: warpPreparedWaterWarmError,
      // Backward-compatible aliases for existing diagnostics. The state now
      // represents the confirmed water-pipeline root cause, not local volume.
      volumeWarmState: warpPreparedWaterWarmState,
      volumeReady: warpPreparedWaterWarmState === 'complete'
        || warpPreparedWaterWarmState === 'idle',
      riftStructureWarmState: warpPreparedRiftStructureState,
      riftWarmState: warpPreparedRiftWarmState,
      riftReady: riftDestinationPreparationReady(),
      riftWarmError: warpPreparedRiftWarmError,
      built: prepared?.built || false,
    };
  },
  resetPerformanceStats,
  resetAdaptiveQuality,
  setTemporalAA: (enabled, options = {}) => nodePipeline.setTemporalAAEnabled(enabled, options),
  temporalState: () => nodePipeline.temporalState(),
  setAdaptiveQualityLocked(value = true) {
    adaptiveQualityLocked = !!value;
    return adaptiveQualityLocked;
  },
  setHeadlampEnabled(value = true) {
    if (!DEV_SERVER) return null;
    devHeadlampEnabled = !!value;
    return devHeadlampEnabled;
  },
  setWeatherFixture(i, name = null) {
    if (!DEV_SERVER) return null;
    const planet = universe.system.planets[i];
    if (!planet?.setWeatherFixture) return null;
    planet.setWeatherFixture(name);
    return this.weatherState(i);
  },
  setEclipseFixture(i, fixture = null) {
    if (!DEV_SERVER) return null;
    const planet = universe.system.planets[i];
    if (!planet?.setEclipseOccluder) return null;
    planet.devEclipseFixture = fixture ? {
      distance: Math.max(planet.R * 1.05, Number(fixture.distance) || planet.R * 3.5),
      radius: Math.max(1, Number(fixture.radius) || planet.R * 0.18),
      offset: Number(fixture.offset) || 0,
      starAngularRadius: Number.isFinite(Number(fixture.starAngularRadius))
        ? Math.max(0, Number(fixture.starAngularRadius)) : undefined,
    } : null;
    return planet.devEclipseFixture;
  },
  weatherState(i = null, direction = null) {
    const planet = Number.isInteger(i) ? universe.system.planets[i] : nearest;
    if (!planet?.weatherAt) return null;
    let localDirection;
    if (direction) localDirection = new THREE.Vector3(...direction).normalize();
    else if (planet === nearest) {
      localDirection = planet.worldPositionToLocal(nav.pos, new THREE.Vector3()).normalize();
    } else localDirection = new THREE.Vector3(0, 1, 0);
    return {
      ...planet.weatherAt(localDirection),
      hours: planet.weatherHours,
      fingerprint: planet.weatherFingerprint?.(64),
      effects: planet === nearest ? { ...weatherEffects.state } : null,
    };
  },
  stellarState(i = null) {
    const planet = Number.isInteger(i) ? universe.system.planets[i] : nearest;
    const field = planet?.stellarLightField;
    if (!field) return null;
    return {
      count: field.sources.length,
      dominantIndex: field.dominantIndex,
      sources: field.sources.map((source) => ({
        id: source.id,
        direction: source.worldDirection.toArray(),
        localDirection: source.localDirection.toArray(),
        color: source.colorValue.toArray(),
        irradiance: source.irradianceFraction,
        visibility: source.visibility,
      })),
    };
  },
  atmosphereState() {
    const profile = atmospherePass.profileState?.profile || null;
    return {
      activeBodyId: atmospherePass.activePlanet?.bodyId || null,
      enabled: atmospherePass.visualEnabled,
      meshHidden: atmospherePass.activePlanet?.atmoMesh?.visible === false,
      opticalTop: profile?.topAltitudeMeters || 0,
      rayleighScaleHeight: profile?.rayleighScaleHeightMeters || 0,
      mieScaleHeight: profile?.mieScaleHeightMeters || 0,
      densityScale: atmospherePass.profileState?.densityScale || 0,
      depthReady: !!atmospherePass.material.uniforms.tSceneDepth.value,
    };
  },
  setAtmosphereVisible(value = true) {
    atmospherePass.setVisualEnabled(value);
    return atmospherePass.visualEnabled;
  },
  setCloudsVisible(value = true, i = 0) {
    const planet = universe.system.planets[i];
    if (!planet) return false;
    planet.cloudVisualEnabled = !!value;
    return planet.cloudVisualEnabled;
  },
  waterState(i = 0) {
    const planet = universe.system.planets[i];
    if (!planet?.waterLod) return null;
    const profile = planet.liquidMat?.userData?.waterProfile || null;
    return {
      global: planet.waterLod.debugStats(),
      near: planet.nearWaterPatch?.debugStats?.() || null,
      profile,
      ocean: planet.oceanAt(planet.worldPositionToLocal(nav.pos,
        new THREE.Vector3()).normalize()),
    };
  },
  surfaceState(i = null) {
    const planet = Number.isInteger(i) ? universe.system.planets[i] : nearest;
    if (!planet) return null;
    const localDirection = planet.worldPositionToLocal(nav.pos, new THREE.Vector3()).normalize();
    const height = planet.height(localDirection, planet.fullMaxFreq || 128);
    return {
      direction: localDirection.toArray(),
      height,
      hAmp: planet.hAmp,
      seaLevel: planet.seaLevel ?? null,
      snowLine: planet.pal?.snowLine ?? null,
      capLat: planet.pal?.capLat ?? null,
      biome: planet.biomeAt?.(localDirection, height) || null,
      snowWeight: planet.snowWeightAt?.(localDirection, height) || 0,
      terrainColor: planet.colorAt
        ? planet.colorAt(localDirection, height, 0, planet.fullMaxFreq || 128,
          new THREE.Color()).toArray()
        : null,
    };
  },
  lightingState() {
    return {
      ambient: ambient.intensity,
      hemisphere: hemi.intensity,
      headlamp: headlamp.intensity,
      sunShadow: sunShadow.intensity,
      stars: universe.system.starViews.map((view) => view.light.intensity),
    };
  },
  renderLookState() {
    let cabinBake = ship.int?.group?.userData?.interiorIrradiance || null;
    if (!cabinBake && ship.bakedLight && ship.int?.group) {
      cabinBake = ship.int.group.userData.offlineInteriorIrradiance;
      if (!cabinBake) {
        let meshes = 0, vertices = 0, litVertices = 0, maxIrradiance = 0;
        const boundMaterials = new Set();
        ship.int.group.traverse((object) => {
          if (!object.isMesh) return;
          const attr = object.geometry?.getAttribute?.('aCabinIrradiance');
          if (attr) {
            meshes++;
            vertices += attr.count;
            for (let i = 0; i < attr.count; i++) {
              const peak = Math.max(attr.getX(i), attr.getY(i), attr.getZ(i));
              if (peak > 1e-4) litVertices++;
              if (peak > maxIrradiance) maxIrradiance = peak;
            }
          }
          const mats = Array.isArray(object.material) ? object.material : object.material ? [object.material] : [];
          for (const mat of mats) {
            if (mat?.userData?.interiorIrradiance) boundMaterials.add(mat);
          }
        });
        cabinBake = {
          offline: true,
          fixtures: ship.int.lights?.length || 0,
          meshes,
          vertices,
          litVertices,
          maxIrradiance: +maxIrradiance.toFixed(4),
          boundMaterials: boundMaterials.size,
        };
        ship.int.group.userData.offlineInteriorIrradiance = cabinBake;
      }
    }
    return {
      production: true,
      toneMapping: renderer.toneMapping,
      exposure: renderer.toneMappingExposure,
      grade: gradePass_ ? {
        aberration: gradePass_.uniforms.uAberration.value,
        vignette: gradePass_.uniforms.uVignette.value,
        grain: gradePass_.uniforms.uGrain.value,
      } : null,
      cabinBake,
      meter: nodePipeline.post?.glare?.debugState?.() ?? null,
      ...sceneRadiance.debugState(),
    };
  },
  setRenderLookIsolation(mode = 'all') {
    if (!DEV_SERVER) return null;
    return sceneRadiance.setIsolation(mode);
  },
  setBuildBudget(milliseconds = 0) {
    if (!DEV_SERVER) return null;
    debugBuildBudgetMs = clamp(Number(milliseconds) || 0, 0, 1000);
    return debugBuildBudgetMs;
  },
  get paused() { return paused; },
  seed: () => SEED,
  galaxy: () => ({ id: GALAXY_ID, name: GALAXY.name }),
  frame: () => frameNo,
  idle() {
    return frameNo > 10 && pendingChunks() === 0 && farFlora.pending() === 0
      && !nearest?.nearWaterPatch?.debugStats?.().pending
      && frameNo - lastBuildFrame > 8;
  },
  stats() {
    let terrainChunks = 0, waterChunks = 0;
    let terrainPending = 0, waterPending = 0;
    for (const p of universe.planets()) {
      terrainChunks += p.lod.countChunks();
      terrainPending += pendingChunks(p.lod);
      if (p.waterLod) {
        waterChunks += p.waterLod.countChunks();
        waterPending += pendingChunks(p.waterLod);
      }
    }
    const nearWater = nearest?.nearWaterPatch?.debugStats?.() || null;
    return {
      frame: frameNo, calls: latestRenderCalls, tris: latestRenderTriangles,
      chunks: terrainChunks + waterChunks,
      terrainChunks, waterChunks, terrainPending, waterPending,
      nearWater,
      pending: pendingChunks(), state, alt: nearestAlt,
      paused, boost: boostVisual, fov: camera.fov, audio: audio.ready,
      pulse: pulseActive, pulseVisual, pulseFuel: Math.round(pulseFuel * 10) / 10, pulseInfinite: DEV_INFINITE_PULSE,
      transit: warpTransit ? { t: warpTransit.t, total: warpTransit.plan.total } : null,
      transitChannels: { ...transitChannels },
      firing: spaceCtl.firing, bolts: cannon.flying, shots: cannon.count,
      cosmicHours: celestialClock.hours, timeScale: celestialClock.scale,
      dayLight: envDay, eclipse: envEclipse, environment: { ...environmentState },
      gpu: gpuName, dpr: renderDpr,
      rendererRequested: rendererPolicy.requested,
      rendererBackend: actualRendererBackend,
      rendererReason: rendererRuntime.reason,
      webgpuAvailable: rendererPolicy.webgpuAvailable,
      adapterInfo: null,
      quality: QUALITY_PROFILE.id,
      qualityRequested: graphicsSettings.quality,
      graphicsOverrides: { ...graphicsSettings.overrides },
      graphicsDetail: {
        terrain: QUALITY_PROFILE.terrainScreenError, ao: QUALITY_PROFILE.ao, bloom: QUALITY_PROFILE.bloom,
        diffuse: !!nodePipeline.indirectLight?.diffuse, reflections: !!nodePipeline.indirectLight?.reflections,
        treeReach: QUALITY_PROFILE.gpuVegetation.treeReach, grassReach: QUALITY_PROFILE.gpuVegetation.grassReach,
      },
      adaptiveMode: graphicsSettings.adaptive, adaptiveMaxStage: adaptation.maxStage,
      adaptiveTargetMs: adaptiveGovernor.targetFrameMs,
      fsrScale: useFsr ? fsrScale : null, fsrSharpness: useFsr ? nodePipeline.fsrSharpness : null,
      qualityAutomatic: QUALITY_PROFILE.automatic,
      shadowMap: QUALITY_PROFILE.shadowMap,
      shadowDistance: effectiveShadowDistance,
      sunCascades: sunCascades?.active ? { splits: sunCascades.splits, resolution: sunCascades.resolution,
        terrainRange: sunCascades.terrainRange, terrainWeight: sunCascades.terrainWeight } : null,
      waterInteractionSize: QUALITY_PROFILE.waterInteractionSize,
      waterTransmissionScale: renderer.transmissionResolutionScale,
      waterReflectionHz: effectiveWaterReflectionHz,
      adaptiveStage,
      adaptiveGovernor: adaptiveGovernor.snapshot(),
      waterInteractions: waterInteraction.activeCount(),
      waterContact,
      waterSurfaceHeight,
      waterTangentSpeed,
      surfaceInteractions: surfaceInteraction.activeCount(),
      surfaceMaterials: surfaceMaterialStatus(),
      terrainScans: terrainScans.status,
      terrainQueue: pendingChunks(),
      grass: scatter.meshes ? Object.entries(scatter.meshes)
        .filter(([name]) => name.startsWith('grass'))
        .reduce((sum, [, mesh]) => sum + (gpuVegetation ? mesh.vegetationDrawn||0 : mesh.count), 0) : 0,
      grassLods: scatter.meshes ? Object.fromEntries(Object.entries(scatter.meshes)
        .filter(([name]) => name.startsWith('grass'))
        .map(([name, mesh]) => [name, gpuVegetation ? mesh.vegetationDrawn||0 : mesh.count])) : {},
      grassField: scatter.debugStats(),
      trees: scatter.meshes ? Object.entries(scatter.meshes)
        .filter(([name]) => name.startsWith('tree'))
        .reduce((sum, [, mesh]) => sum + (mesh?.count || 0), 0) : 0,
      ...performanceSnapshot(),
      renderPacing: nodePipeline.framePacer?.snapshot() || null,
      worldPublication: deferredWorldPublication?.snapshot() || lastWorldPublicationSnapshot,
      far: farFlora.meshes ? farFlora.meshes[0].count + farFlora.meshes[1].count : 0,
    };
  },
  waterField() {
    if (!DEV_SERVER || !nearest?.hasLiquid) return [];
    const origin = nearest.worldPositionToLocal(nav.pos, new THREE.Vector3())
      .normalize().multiplyScalar(nearest.seaRadius);
    const forward = devWaterWakeFixture?.motion || new THREE.Vector3(0, 0, 0);
    const radial = origin.clone().normalize();
    const side = new THREE.Vector3().crossVectors(radial, forward).normalize();
    nearest.group.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);
    return waterInteraction.positions.map((position, i) => {
      const data = waterInteraction.data[i];
      const delta = position.clone().sub(origin);
      const screen = nearest.group.localToWorld(position.clone()).project(camera);
      return {
        active: data.z > 0.001,
        age: data.x,
        strength: data.z,
        foam: data.w,
        distance: delta.length(),
        forward: delta.dot(forward),
        side: delta.dot(side),
        screen: [screen.x, screen.y, screen.z],
      };
    }).filter((entry) => entry.active);
  },
  planets() {
    return universe.system.planets.map((p, i) => ({
      i, bodyId: p.bodyId, name: p.name, catalogName: p.catalogName,
      type: p.type, typeLabel: p.typeLabel, R: Math.round(p.R), isMoon: !!p.isMoon,
      isGasGiant: !!p.isGasGiant, landable: p.landable !== false && !p.isGasGiant,
      rotationPeriodHours: p.spec?.rotationPeriodHours ?? null,
      orbitPeriodHours: p.spec?.orbit?.periodHours ?? null,
      axialTiltDeg: p.spec ? p.spec.axialTilt * 180 / Math.PI : null,
      equilibriumK: p.spec?.equilibriumK ?? null,
      atmosphere: p.spec?.atmosphere ?? null,
      magnetosphere: p.spec?.magnetosphere ?? null,
      clouds: p.spec?.clouds ?? null,
      seaLevel: p.hasLiquid ? p.seaLevel : null,
      cloudCoverage: p.cloudCoverage || 0,
      tuning: p.tuning ? { ...p.tuning } : {},
      localSolarTime: localSolarTimeAt(p, p === nearest ? nav.pos : null),
      hasLiquid: p.hasLiquid, liquid: p.liquid,
      cloudAlt: p.cloudBands && p.cloudBands.length ? Math.round(p.cloudBands[0].r - p.R) : 0,
    }));
  },
  // place the camera near planet i at alt = R*altFactor, on the sunlit side
  teleport(i, altFactor = 2.5, opts = {}) {
    const p = universe.system.planets[i];
    if (!p) return false;
    quitPort();
    abortTransits();
    nodePipeline.invalidateTemporalHistory('teleport');
    tweens.length = 0;
    if (walkCtl.active) walkCtl.exit();
    setState('space');
    terrainFollow.reset();
    const sunDir = p.sunDirLocal.clone();
    let dir = opts.dir ? new THREE.Vector3(...opts.dir).normalize()
      : p.isGasGiant
        ? sunDir.clone().add(new THREE.Vector3(0.31, 0.13, 0.19)).normalize()
        : p.scenicDir(sunDir).lerp(sunDir, 0.55).normalize();
    p.localPositionToWorld(dir.clone().multiplyScalar(p.R + p.R * altFactor), nav.pos);
    nav.vel.set(0, 0, 0);
    if (opts.horizon) {
      // opts.forward (body-local) picks the heading; the default flies across the light
      if (opts.forward) _v2.set(...opts.forward).normalize();
      else _v2.crossVectors(dir, sunDir).normalize();
      nav.quat.copy(p.frameOrientation).multiply(horizonQuat(dir, _v2, new THREE.Quaternion()));
      // negative pitch looks down at the terrain
      nav.quat.multiply(_q.setFromAxisAngle(_v3.set(1, 0, 0), opts.pitch ?? -0.18));
    } else {
      lookQuatAt(nav.pos, p.posUniv, nav.quat);
    }
    focusPlanet = p; spaceCtl.focus = p;
    _landingProbeAt = -1;
    recallInFlight = false;
    ship.landingPose = null;
    ship.hoverMode = null;
    ship.orbitalStandby = false;
    ship.parkedPlanet = null;
    ship.parkedLocal = null;
    ship.parkedLocalQuat = null;
    ship.parkedPosUniv = null;
    ship.parkAmt = 0;
    ship.shipQuat?.copy(nav.quat);
    return true;
  },
  approachStar(index = 0, factor = 2.4, opts = {}) {
    const view = universe.system?.starViews?.[index];
    if (!view) return false;
    abortTransits();
    nodePipeline.invalidateTemporalHistory('teleport');
    tweens.length = 0;
    if (walkCtl.active) walkCtl.exit();
    setState('space');
    const dir = opts.dir
      ? new THREE.Vector3(...opts.dir).normalize()
      : new THREE.Vector3(0.72, 0.22, 0.66).normalize();
    const dist = Math.max(view.spec.radiusRender * 1.58, view.spec.radiusRender * factor);
    nav.pos.copy(view.positionUniv).addScaledVector(dir, dist);
    nav.vel.set(0, 0, 0);
    lookQuatAt(nav.pos, view.positionUniv, nav.quat);
    if (opts.yaw) nav.quat.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), opts.yaw));
    if (opts.pitch) nav.quat.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), opts.pitch));
    focusPlanet = null;
    spaceCtl.focus = null;
    ship.landingPose = null;
    ship.hoverMode = null;
    ship.orbitalStandby = false;
    ship.parkedPlanet = null;
    ship.parkAmt = 0;
    ship.shipQuat?.copy(nav.quat);
    return true;
  },
  // hover low over a sunlit stretch of coastline, facing out to sea —
  // the water-depth-gradient showcase (a scenic dir is often inland)
  coast(i, alt = 1400) {
    const p = universe.system.planets[i];
    if (!p || !p.hasLiquid) return false;
    abortTransits();
    tweens.length = 0;
    if (walkCtl.active) walkCtl.exit();
    setState('space');
    const sunDir = p.sunDirLocal.clone();
    const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), s = new THREE.Vector3();
    const cand = new THREE.Vector3(), seaward = new THREE.Vector3();
    let best = null, bestScore = -Infinity;
    const rr = 2500 / p.R;
    const ring = (u, cb) => {          // 8 samples 2.5 km around u
      if (Math.abs(u.y) < 0.93) e1.set(u.z, 0, -u.x).normalize();
      else e1.set(0, -u.z, u.y).normalize();
      e2.crossVectors(u, e1);
      for (let j = 0; j < 8; j++) {
        const a = (j / 8) * Math.PI * 2, cx = Math.cos(a), cy = Math.sin(a);
        s.copy(u).addScaledVector(e1, cx * rr).addScaledVector(e2, cy * rr).normalize();
        cb(p.height(s, 64) < p.seaLevel, cx, cy);
      }
    };
    for (let k = 0; k < 1400; k++) {
      const y = 1 - (2 * (k + 0.5)) / 1400;
      const r = Math.sqrt(1 - y * y), ga = k * 2.399963229728653;
      cand.set(Math.cos(ga) * r, y, Math.sin(ga) * r);
      if (cand.dot(sunDir) < 0.2) continue;                 // day side only
      let wet = 0;
      ring(cand, (w) => { if (w) wet++; });
      const score = -Math.abs(wet - 4) * 1.5 + cand.dot(sunDir);
      if (score > bestScore) { bestScore = score; best = cand.clone(); }
    }
    if (!best || bestScore < -3.5) return false;
    seaward.set(0, 0, 0);
    ring(best, (w, cx, cy) => {        // e1/e2 are best's frame after this
      if (w) seaward.addScaledVector(e1, cx).addScaledVector(e2, cy);
    });
    if (seaward.lengthSq() < 0.01) seaward.copy(e1);
    nodePipeline.invalidateTemporalHistory('teleport');
    p.localPositionToWorld(best.clone().multiplyScalar(p.R + p.seaLevel + alt), nav.pos);
    nav.vel.set(0, 0, 0);
    nav.quat.copy(p.frameOrientation).multiply(horizonQuat(best, seaward, new THREE.Quaternion()));
    nav.quat.multiply(_q.setFromAxisAngle(_v3.set(1, 0, 0), -0.32));
    focusPlanet = p; spaceCtl.focus = p;
    _landingProbeAt = -1;
    recallInFlight = false;
    ship.landingPose = null;
    ship.hoverMode = null;
    ship.orbitalStandby = false;
    ship.parkedPlanet = null;
    ship.parkedLocal = null;
    ship.parkedLocalQuat = null;
    ship.parkedPosUniv = null;
    ship.parkAmt = 0;
    ship.shipQuat?.copy(nav.quat);
    return true;
  },
  // instantly stand on planet i at its scenic spot (no pointer lock).
  // bias picks the lighting: 'sunset' lands on the terminator ring, 'night'
  // on the far side (headlamp comes on), 'meadow' seeks flat vegetated
  // ground facing the tree line, default lands in full daylight.
  land(i, yawDeg = 0, bias = null) {
    if (typeof yawDeg === 'string') { bias = yawDeg; yawDeg = 0; }
    if (!Number.isFinite(yawDeg)) yawDeg = 0;
    const p = universe.system.planets[i];
    if (!p || p.isGasGiant || p.landable === false) return false;
    abortTransits();
    nodePipeline.invalidateTemporalHistory('teleport');
    window.NMS_NOLOCK = true;
    tweens.length = 0;
    if (p.type === 'artificialHabitat') {
      const dir = p.scenicDir();
      parkShipNear(p, dir);
      const local = dir.clone().multiplyScalar(p.surfaceRadius(dir) + 1.7);
      const forward = new THREE.Vector3().crossVectors(p.sunDirLocal, dir).normalize();
      if (forward.lengthSq() < 0.1) forward.set(1, 0, 0);
      walkCtl.enter(p, local, forward);
      walkCtl.yaw += yawDeg * Math.PI / 180;
      walkCtl.update(0.001);
      p.localPositionToWorld(walkCtl.posLocal, nav.pos);
      nav.quat.copy(p.frameOrientation).multiply(walkCtl.quat);
      focusPlanet = p; spaceCtl.focus = p;
      setState('walk');
      return true;
    }
    const sunDir = p.sunDirLocal.clone();
    const meadow = bias === 'meadow';
    const snowy = bias === 'snow';
    const avoidSnow = (meadow || bias === 'sunset') && p.type !== 'ice';
    let prefer = sunDir, ring = null;
    if (bias === 'night') prefer = sunDir.clone().negate();
    else if (bias === 'sunset') { prefer = null; ring = sunDir; }
    let dir = p.scenicDir(prefer, ring);
    if (avoidSnow && p.snowWeightAt(dir, p.height(dir, 128)) > 0.16) {
      let bestClear = null, bestClearScore = -Infinity;
      for (let k = 0; k < 1800; k++) {
        const y = 1 - (2 * (k + 0.5)) / 1800;
        const r = Math.sqrt(1 - y * y), ga = k * 2.399963229728653;
        _v.set(Math.cos(ga) * r, y, Math.sin(ga) * r);
        const h = p.height(_v, 128);
        if ((p.hasLiquid && h < p.seaLevel + 4)
          || p.snowWeightAt(_v, h) > 0.12) continue;
        const lightScore = bias === 'sunset'
          ? 1 - Math.abs(_v.dot(sunDir))
          : Math.max(0, _v.dot(sunDir));
        const biome = p.biomeAt(_v, h);
        const biomeScore = ['grass', 'forest', 'dryland', 'slime', 'weird'].includes(biome)
          ? 1 : 0;
        const score = lightScore * 12 + biomeScore * 4 - Math.abs(h) / Math.max(p.hAmp, 1);
        if (score > bestClearScore) {
          bestClearScore = score;
          bestClear = _v.clone();
        }
      }
      if (bestClear) dir.copy(bestClear);
    }
    if (snowy) {
      let bestSnow = null, bestSnowScore = -Infinity;
      const snowProbe = new THREE.Vector3(), snowTangent = new THREE.Vector3();
      for (let k = 0; k < 1800; k++) {
        const y = 1 - (2 * (k + 0.5)) / 1800;
        const r = Math.sqrt(1 - y * y), ga = k * 2.399963229728653;
        _v.set(Math.cos(ga) * r, y, Math.sin(ga) * r);
        const h = p.height(_v, p.fullMaxFreq);
        if (p.snowWeightAt(_v, h) <= 0.35 || (p.hasLiquid && h < p.seaLevel + 2)) continue;
        if (Math.abs(_v.y) < 0.93) snowTangent.set(_v.z, 0, -_v.x).normalize();
        else snowTangent.set(0, -_v.z, _v.y).normalize();
        const nearH = p.height(snowProbe.copy(_v).addScaledVector(snowTangent, 18 / p.R).normalize(), p.fullMaxFreq);
        const slopePenalty = Math.abs(nearH - h) / 18;
        const score = _v.dot(sunDir) * 4 - Math.abs(h) / Math.max(p.hAmp, 1) - slopePenalty * 8;
        if (score > bestSnowScore) { bestSnowScore = score; bestSnow = _v.clone(); }
      }
      if (bestSnow) dir = bestSnow;
    }
    // scenicDir scores the REGION at km scale — it cannot see the cliff wall
    // 20 m from the spawn. Micro-refine within ~500 m: flat footing plus at
    // least one open view of sun-LIT faces (sun behind the shoulder), and
    // remember which yaw that was. At sunset the view is pinned into the sun.
    // Same frame convention as WalkControls: east = Y×up, north = up×east.
    const frame = (u, a, b) => {
      if (Math.abs(u.y) < 0.93) a.set(u.z, 0, -u.x).normalize();
      else a.set(0, -u.z, u.y).normalize();
      b.crossVectors(u, a);
    };
    const e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
    const cand = new THREE.Vector3(), probe = new THREE.Vector3(), sunH = new THREE.Vector3();
    const bestSpot = dir.clone();
    let bestSpotScore = -Infinity, bestYaw = 0;
    // meadow: cast a much wider net — the scenic region often centres on a
    // scarp, and the nearest flat vegetated ground can be a km away
    const CANDS = meadow ? 48 : 24;
    for (let ci = 0; ci < CANDS; ci++) {
      const rr = (meadow ? 0.02 : 0.005) * Math.sqrt(ci / CANDS), ga = ci * 2.399963229728653;
      frame(dir, e1, e2);
      cand.copy(dir).addScaledVector(e1, Math.cos(ga) * rr).addScaledVector(e2, Math.sin(ga) * rr).normalize();
      const sampleFreq = snowy ? p.fullMaxFreq : 128;
      const h = p.height(cand, sampleFreq);
      if (p.hasLiquid && h - p.seaLevel < 2) continue;
      if (snowy && p.snowWeightAt(cand, h) <= 0.28) continue;
      if (avoidSnow && p.snowWeightAt(cand, h) > 0.16) continue;
      frame(cand, e1, e2);
      sunH.copy(sunDir).addScaledVector(cand, -sunDir.dot(cand));
      if (sunH.lengthSq() > 1e-4) sunH.normalize(); else sunH.set(0, 0, 0);
      const st = 10 / p.R;
      const hx = p.height(probe.copy(cand).addScaledVector(e1, st).normalize(), sampleFreq);
      const hy = p.height(probe.copy(cand).addScaledVector(e2, st).normalize(), sampleFreq);
      const hnx = p.height(probe.copy(cand).addScaledVector(e1, -st).normalize(), sampleFreq);
      const hny = p.height(probe.copy(cand).addScaledVector(e2, -st).normalize(), sampleFreq);
      let score = -(Math.abs(hx - h) + Math.abs(hy - h) + Math.abs(hnx - h) + Math.abs(hny - h))
        * (snowy ? 4.5 : meadow ? 2.0 : 1.2);   // flat footing
      // don't spawn INSIDE a grove — trees are invisible to height probes;
      // clearing edges score naturally (view keeps the trees, feet stay free)
      p.extrasAt(cand, h, 128, _ex4);
      score -= _ex4.x * (meadow ? 2 : 14);
      if (meadow) {
        const b = p.biomeAt(cand, h);
        score += (b === 'grass' || b === 'forest' || b === 'dryland'
          || b === 'slime' || b === 'weird') ? 10 : -10;
      }
      const pinSun = bias === 'sunset' && sunH.lengthSq() > 0.5;
      let yawBest = 0, yawScore = -Infinity;
      for (let k = 0, kn = pinSun ? 1 : 8; k < kn; k++) {
        const yaw = pinSun ? Math.atan2(sunH.dot(e1), sunH.dot(e2)) : (k / 8) * Math.PI * 2;
        const fx = Math.cos(yaw), fy = Math.sin(yaw);
        let s = 0;
        if (pinSun) {
          // the sun sits at elevation ~0.11 — the SKYLINE toward it must stay
          // lower. Walk the whole ray: point probes miss ridges between them.
          let maxEl = -1, waterSteps = 0;
          for (let dd = 250; dd <= 6000; dd += 250) {
            probe.copy(cand).addScaledVector(e2, fx * dd / p.R).addScaledVector(e1, fy * dd / p.R).normalize();
            const probeHeight = p.height(probe, 128);
            const el = (probeHeight - h) / dd;
            if (el > maxEl) maxEl = el;
            if (p.hasLiquid && probeHeight < p.seaLevel + 3) waterSteps++;
          }
          s = -Math.max(0, maxEl - 0.06) * 400 - waterSteps * 0.55;
        } else {
          for (const dd of [120, 350, 900]) {
            probe.copy(cand).addScaledVector(e2, fx * dd / p.R).addScaledVector(e1, fy * dd / p.R).normalize();
            s += (h - p.height(probe, 128)) / dd;      // terrain falls away = open
          }
          s -= (fx * e2.dot(sunH) + fy * e1.dot(sunH)) * 1.9;   // lit faces ahead
          if (meadow) {
            // and face the vegetation: forest mask sampled a few steps out
            for (const dd of [70, 180]) {
              probe.copy(cand).addScaledVector(e2, fx * dd / p.R).addScaledVector(e1, fy * dd / p.R).normalize();
              p.extrasAt(probe, p.height(probe, 128), 128, _ex4);
              s += _ex4.x * 2.2;
            }
          }
        }
        if (s > yawScore) { yawScore = s; yawBest = yaw; }
      }
      score += yawScore * (snowy ? 1.25 : 8);   // snow QA favours safe footing over drama
      if (score > bestSpotScore) { bestSpotScore = score; bestSpot.copy(cand); bestYaw = yawBest; }
    }
    dir.copy(bestSpot);
    shipView.closeRamp();
    shipView.rampT = 0;
    parkShipNear(p, dir);
    const ground = p.surfaceRadius(dir);
    _v2.copy(dir).multiplyScalar(ground + 1.7);
    _v3.crossVectors(sunDir, dir).normalize();
    if (_v3.lengthSq() < 0.1) _v3.set(1, 0, 0);
    walkCtl.enter(p, _v2, _v3);
    if (yawDeg === 0) {
      walkCtl.yaw = bestYaw;
      if (bias === 'sunset') walkCtl.pitch = 0.02;   // keep the low sun in frame
    }
    walkCtl.yaw += yawDeg * Math.PI / 180;
    walkCtl.update(0.001);
    p.localPositionToWorld(walkCtl.posLocal, nav.pos);
    nav.quat.copy(p.frameOrientation).multiply(walkCtl.quat);
    focusPlanet = p;
    spaceCtl.focus = p;
    setState('walk');
    return true;
  },
  // stand at one chosen place on planet i, the ship set down beside it exactly
  // as land() leaves it. Fixtures that need a particular spot use this: a
  // walker dropped far from the ship is drawn against a world still in orbit.
  landAt(i, dirArray, forwardArray = null) {
    const p = universe.system.planets[i];
    if (!p || p.isGasGiant || p.landable === false || !Array.isArray(dirArray)) return false;
    quitPort();
    abortTransits();
    nodePipeline.invalidateTemporalHistory('teleport');
    window.NMS_NOLOCK = true;
    tweens.length = 0;
    const dir = new THREE.Vector3().fromArray(dirArray).normalize();
    shipView.closeRamp();
    shipView.rampT = 0;
    parkShipNear(p, dir);
    _v2.copy(dir).multiplyScalar(p.surfaceRadius(dir) + 1.7);
    if (Array.isArray(forwardArray)) _v3.fromArray(forwardArray).projectOnPlane(dir).normalize();
    else _v3.crossVectors(p.sunDirLocal, dir).normalize();
    if (!(_v3.lengthSq() > 0.1)) _v3.set(dir.y, dir.z, dir.x).cross(dir).normalize();
    walkCtl.enter(p, _v2, _v3);
    walkCtl.update(0.001);
    p.localPositionToWorld(walkCtl.posLocal, nav.pos);
    nav.quat.copy(p.frameOrientation).multiply(walkCtl.quat);
    focusPlanet = p;
    spaceCtl.focus = p;
    setState('walk');
    return true;
  },
  /** As the settings page does it, which may begin the page anew. */
  applyGraphics(patch) { ui.cb.onApplyGraphics({ ...graphicsSettings, ...patch }); },
  // stand on the seabed of planet i, eyes underwater (water-depth checks).
  // Picks a sunlit spot ~15 m down so light still reads through the surface.
  dive(i) {
    const p = universe.system.planets[i];
    if (!p || !p.hasLiquid || (p.liquid !== 'water' && p.liquid !== 'toxic')) return false;
    // The deterministic flight-wake fixture temporarily owns nav.pos. A
    // subsequent dive is a new camera fixture and must release that ownership,
    // otherwise the wake updater pulls the walker back above the sea.
    if (devWaterWakeFixture?.clockWasFrozen !== undefined) {
      celestialClock.frozen = devWaterWakeFixture.clockWasFrozen;
    }
    devWaterWakeFixture = null;
    window.NMS_NOLOCK = true;
    tweens.length = 0;
    const sunDir = p.sunDirLocal.clone();
    const want = Math.max(12, Math.min(p.hAmp * 0.25, 18));
    let best = null, bestScore = -Infinity;
    for (let k = 0; k < 900; k++) {           // golden-spiral sphere sweep
      const y = 1 - (2 * (k + 0.5)) / 900;
      const r = Math.sqrt(1 - y * y), ga = k * 2.399963229728653;
      _v.set(Math.cos(ga) * r, y, Math.sin(ga) * r);
      // FULL band: octaves past 128 move terrain by ±tens of metres, which
      // is the entire dive depth — coarse sampling kept surfacing us
      const depth = p.seaLevel - p.height(_v, p.fullMaxFreq);
      if (depth < 10) continue;
      const score = -Math.abs(depth - want) + _v.dot(sunDir) * 25;
      if (score > bestScore) { bestScore = score; best = _v.clone(); }
    }
    if (!best) return false;
    parkShipNear(p, best);
    const ground = p.surfaceRadius(best);
    _v2.copy(best).multiplyScalar(ground + 1.7);
    _v3.crossVectors(sunDir, best).normalize();
    if (_v3.lengthSq() < 0.1) _v3.set(1, 0, 0);
    walkCtl.enter(p, _v2, _v3);
    walkCtl.buoyant = false;                  // the one way under: this fixture
    walkCtl.pitch = 0.3;                      // tilt up toward the surface glow
    walkCtl.update(0.001);
    p.localPositionToWorld(walkCtl.posLocal, nav.pos);
    nav.quat.copy(p.frameOrientation).multiply(walkCtl.quat);
    focusPlanet = p; spaceCtl.focus = p;
    setState('walk');
    return true;
  },
  // afloat in open water on planet i, `aft` metres behind the stern of the
  // ship riding the swell, facing it (or the open sea with `away`)
  swim(i, { depth = 30, dir = null, aft = 30, side = 0, away = false } = {}) {
    const p = universe.system.planets[i];
    if (!p || !hasFloatableSea(p)) return false;
    devWaterWakeFixture = null;
    window.NMS_NOLOCK = true;
    tweens.length = 0;
    const sunDir = p.sunDirLocal.clone();
    let best = dir ? new THREE.Vector3().fromArray(dir).normalize() : null, bestScore = -Infinity;
    for (let k = 0; k < 900 && !dir; k++) {
      const y = 1 - (2 * (k + 0.5)) / 900;
      const r = Math.sqrt(1 - y * y), ga = k * 2.399963229728653;
      _v.set(Math.cos(ga) * r, y, Math.sin(ga) * r);
      const d = p.seaLevel - p.height(_v, p.fullMaxFreq);
      if (d < 8) continue;
      const score = -Math.abs(d - depth) * 0.2 + _v.dot(sunDir) * 25;
      if (score > bestScore) { bestScore = score; best = _v.clone(); }
    }
    if (!best) return false;
    parkShipNear(p, best);
    if (ship.afloat) {
      best.set(side, 0, ship.def.dims.rampHingeZ + aft).applyQuaternion(ship.parkedLocalQuat)
        .add(ship.parkedLocal).normalize();
    }
    _v2.copy(best).multiplyScalar(walkCtl.eyeRadiusAt(p, best));
    _v3.copy(ship.parkedLocal).sub(_v2).projectOnPlane(best).normalize();
    if (_v3.lengthSq() < 0.1) _v3.set(1, 0, 0).projectOnPlane(best).normalize();
    if (away) _v3.negate();
    walkCtl.enter(p, _v2, _v3);
    walkCtl.update(0.001);
    p.localPositionToWorld(walkCtl.posLocal, nav.pos);
    nav.quat.copy(p.frameOrientation).multiply(walkCtl.quat);
    focusPlanet = p; spaceCtl.focus = p;
    setState('walk');
    return true;
  },
  swimState() {
    const p = walkCtl.planet;
    const water = p ? walkCtl.sampleWater(p, walkCtl.posLocal) : null;
    return {
      swimming: walkCtl.swimming,
      blend: +walkCtl.swimBlend.toFixed(3),
      phase: +walkCtl.swimPhase.toFixed(3),
      move: +walkCtl.swimMove.toFixed(3),
      sprint: +walkCtl.swimSprint.toFixed(3),
      grounded: walkCtl.grounded,
      depth: +walkCtl.waterDepth.toFixed(3),
      eyeAboveWater: water ? +(walkCtl.posLocal.length() - water.surfaceRadius).toFixed(3) : null,
      speed: +walkCtl.hSpeed.length().toFixed(3),
      underwater: envUnderwater,
      weaponShown: surfaceWeapons.rig.visible,
    };
  },
  // aim the walker at the parked ship (testing the landing pad)
  faceShip() {
    const targetUniv = (recallInFlight && ship.landingPose?.posUniv)
      ? ship.landingPose.posUniv
      : ship.parkedPosUniv;
    if (state !== 'walk' || !targetUniv) return false;
    const p = walkCtl.planet;
    p.worldPositionToLocal(targetUniv, _v).sub(walkCtl.posLocal);
    _up.copy(walkCtl.posLocal).normalize();
    const e1 = new THREE.Vector3();
    if (Math.abs(_up.y) < 0.93) e1.set(_up.z, 0, -_up.x).normalize();
    else e1.set(0, -_up.z, _up.y).normalize();
    const e2 = new THREE.Vector3().crossVectors(_up, e1);
    walkCtl.yaw = Math.atan2(_v.dot(e1), _v.dot(e2));
    // pitch to where the ship actually IS — flat pads can sit well below
    // a scenic cliff-perch spawn (slightly above so it rides the lower third)
    const dh = Math.hypot(_v.dot(e1), _v.dot(e2));
    walkCtl.pitch = clamp(Math.atan2(_v.dot(_up), Math.max(dh, 1)) + 0.05, -0.9, 0.35);
    walkCtl.update(0.001);
    return true;
  },
  get rover() { return motorPool; },
  get snowboard() { return boardRun; },
  get skis() { return skiRun; },
  get race() { return racing(); },
  get bike() { return bikeRun; },
  get outings() { return outings; },
  /** Sets ARGALI down by the walker at once: metres ahead, metres to the right, turned by degrees from where they look. */
  parkRover({ ahead = 9, right = 0, turn = 90 } = {}) {
    if (state !== 'walk' || !motorPool) return false;
    return motorPool.load().then(() => motorPool.put(ahead, right, turn * Math.PI / 180));
  },
  lookYaw(deg) {
    if (state === 'walk') { walkCtl.yaw += deg * Math.PI / 180; walkCtl.update(0.001); }
    else if (state === 'skydive') { skydiveCtl.yaw += deg * Math.PI / 180; skydiveCtl.updateQuat(); }
    else if (state === 'shipwalk') shipView.walkYaw += deg * Math.PI / 180;
    else nav.quat.multiply(_q.setFromAxisAngle(_v3.set(0, 1, 0), -deg * Math.PI / 180));
  },
  lookPitch(deg) {
    if (state === 'walk') { walkCtl.pitch = clamp(walkCtl.pitch + deg * Math.PI / 180, -1.45, 1.45); walkCtl.update(0.001); }
    else if (state === 'skydive') {
      const minPitch = skydiveCtl.phase === 'canopy' ? -0.62 : -1.48;
      skydiveCtl.pitch = clamp(skydiveCtl.pitch + deg * Math.PI / 180, minPitch, 1.46);
      skydiveCtl.updateQuat();
    }
    else if (state === 'shipwalk') shipView.walkPitch = clamp(
      shipView.walkPitch + deg * Math.PI / 180, -1.4, 1.4);
    else nav.quat.multiply(_q.setFromAxisAngle(_v3.set(1, 0, 0), deg * Math.PI / 180));
  },
  // Set a course and leave at once: a planet index, a body id or a port id.
  flyTo: (id, destination = null, depart = true) => {
    const { system } = universe;
    const port = findPort(system.ports, id);
    const body = system.planets[id] || system.bodyById.get(id);
    if (!port && !body || state !== 'space') return false;
    setCourse(port ? { port } : body.isBlackHole ? { hole: body } : { body, destination }, depart);
    return true;
  },
  // The same for another star, and a body there.
  flyToStar(id, bodyId = null, depart = true) {
    const star = universe.allStars().find(s => s.id === id);
    if (!star || star.id === universe.system.star.id || state !== 'space') return false;
    setFarCourse(star, bodyId, null, depart);
    return true;
  },
  // A mark at a place on the world below ([x, y, z] in its own frame), and the ship's program set to it.
  flyOver(dir, depart = true) {
    if (!nearest || state !== 'space') return false;
    voyageNav.clear();
    wristMap.goal({ key: Places.key(universe.system?.star?.id, nearest.bodyId), kind: null, dir: new THREE.Vector3(...dir).normalize() }, true);
    worldCourse.tell(nearest, nav);
    return depart ? worldCourse.engage(nav) : true;
  },
  get worldFlight() {
    const { program, world } = spaceCtl, pose = flightPose(), way = worldCourse.way(pose);
    return { program: program?.phase ?? null, over: !!world, high: world?.high ?? null, pace: world?.pace ?? null, clear: worldCourse.g.clear(), speed: spaceCtl.speedOf(pose), cruise: spaceCtl.cruise,
      left: way?.left ?? null, seconds: way?.seconds ?? null, down: way?.down ?? null, heat: spaceCtl.heat, pending: nearest?.lod ? pendingChunks(nearest.lod) : 0 };
  },
  get voyage() { return spaceCtl.voyage; },
  get course() { return voyageNav.goal; },
  get wrist() { return wristMap; },
  tryLand, takeoff, boardShip, recallShip,
  launch: () => launchParkedShip(),
  board: () => boardShip(),
  exitShip: () => exitShip(),
  shipDistance: () => parkedShipDistance(),
  skydiveState: () => ({
    headYaw: skydiveCtl.yaw - skydiveCtl.glideYaw,
    active: skydiveCtl.active,
    phase: skydiveCtl.phase,
    agl: +skydiveCtl.agl.toFixed(2),
    airspeed: +skydiveCtl.airspeed.toFixed(2),
    deployT: +skydiveCtl.deployT.toFixed(3),
    canopyVisible: !!skydiveCtl.rig?.canopy.visible && skydiveCtl.active,
    handsVisible: !!skydiveCtl.rig?.root.visible,
    sinkRate: skydiveCtl.sinkRate || 0,
    brakeLeft: skydiveCtl.brakeLeft || 0,
    brakeRight: skydiveCtl.brakeRight || 0,
    cloud: skydiveCtl.cloud || 0,
    aadTriggered: skydiveCtl.aadTriggered,
    collapsing: skydiveCtl.collapsing,
  }),
  shipLandingState: () => {
    const padGaps = [];
    if (ship.parkedPlanet && ship.parkedLocal && ship.parkedLocalQuat && !ship.hoverMode && !ship.orbitalStandby) {
      for (let i = 0; i < GEAR_PADS.length; i++) {
        const [px, pz] = GEAR_PADS[i];
        const padY = GEAR_GROUND_Y + (ship.gearOffsets?.[i] || 0);
        const worldPt = _v.set(px, padY, pz).applyQuaternion(ship.parkedLocalQuat).add(ship.parkedLocal);
        const r = worldPt.length();
        const dir = worldPt.multiplyScalar(1 / Math.max(r, 1));
        padGaps.push(+(r - ship.parkedPlanet.surfaceRadius(dir)).toFixed(4));
      }
    }
    return {
      hoverMode: ship.hoverMode,
      orbitalStandby: ship.orbitalStandby,
      recallInFlight,
      gearOffsets: [...(ship.gearOffsets || [0, 0, 0])].map((v) => +v.toFixed(4)),
      padGaps,
      gearT: +(ship.gearT ?? 0).toFixed(3),
      parkAmt: +ship.parkAmt.toFixed(3),
      afloat: Boolean(ship.afloat),
      // Parked hull origin above the live sea under it (afloat: the waterline
      // sits 0.65 m under the deck) and how far it has heeled.
      aboveSea: ship.parkedPlanet && ship.parkedLocal && hasFloatableSea(ship.parkedPlanet)
        ? +(ship.parkedLocal.length() - ship.parkedPlanet.seaRadius
          - seaLiftAt(ship.parkedPlanet, ship.parkedLocal)).toFixed(3) : null,
      heel: ship.afloat ? +Math.hypot(shipFloat.pitch, shipFloat.roll).toFixed(4) : 0,
    };
  },
  // HALCYON first-person layer: exposed for the playtest harness.
  shipViewState: () => ({
    viewMode: shipView.viewMode,
    viewBlend: +shipView.viewBlend.toFixed(3),
    parkedCamBlend: +shipView.parkedCamBlend.toFixed(3),
    shipwalk: shipView.shipwalk,
    walkPos: shipView.walkPos.toArray(),
    walkYaw: shipView.walkYaw,
    rampT: +shipView.rampT.toFixed(3),
    rampTarget: shipView.rampTarget,
    rampWalkable: shipView.rampWalkable(!!ship.parkedPosUniv && ship.parkAmt > 0.98),
    seatT: +shipView.seatT.toFixed(3),
    freeYaw: +shipView.freeYaw.toFixed(4),
    freePitch: +shipView.freePitch.toFixed(4),
    fpZoom: +shipView.fpZoom.toFixed(3),
    fpZoomTarget: +shipView.fpZoomTarget.toFixed(3),
    chaseZoom: +shipView.chaseZoom.toFixed(3),
    chaseZoomTarget: +shipView.chaseZoomTarget.toFixed(3),
    freeLookActive: shipView.freeLookActive(),
    freeLookLocked: shipView.freeLookLocked,
  }),
  shipViewDebug: {
    setViewMode(m) {
      if (state === 'space' || state === 'landed' || state === 'takeoff') {
        shipView.viewMode = m;
        shipView.viewBlend = 1;
        shipView.parkedCamBlend = 1;
        ui.setCockpitView(shipView.isCockpit());
      }
      return shipView.viewMode;
    },
    teleportNearSeat() {
      if (shipView.shipwalk) {
        shipView.walkPos.set(0, 0, ship.def.dims.seatZ + 1.46);
        shipView.walkYaw = Math.PI;
      }
    },
    teleportNearRamp() {
      if (shipView.shipwalk) {
        shipView.walkPos.set(0, 0, ship.def.dims.holdEndZ - 1.4);
        shipView.walkYaw = Math.PI;
      }
    },
    toggleRamp() { shipView.rampTarget = shipView.rampTarget > 0.5 ? 0 : 1; },
  },
  nearStars: () => universe.nearStarsList
    .map((s) => ({ id: s.id, dist: Math.round(s.pos.distanceTo(nav.pos)), pos: s.pos.toArray() }))
    .sort((a, b) => a.dist - b.dist).slice(0, 50),
  starCount: () => universe.nearStarsList.length,
  time: () => celestialClock.snapshot(),
  setTimeFrozen(value = true) {
    if (!DEV_SERVER) return false;
    celestialClock.frozen = !!value;
    return celestialClock.snapshot();
  },
  setTime(hours) {
    waterInteraction.clear();
    underwaterEffects.clearSpray();
    celestialClock.set(hours);
    universe.update(nav.pos, false, celestialClock.hours);
    universe.updateRelative(nav.pos);
    return celestialClock.snapshot();
  },
  setSunAltitude(i, degrees, { faceSun = false } = {}) {
    if (!DEV_SERVER) return null;
    const p = universe.system.planets[i];
    if (!p || p.isGasGiant) return null;
    if (!walkCtl.active || walkCtl.planet !== p) this.land(i, 0, 'sunset');
    const target = Math.sin(clamp(Number(degrees) || 0, -89, 89) * Math.PI / 180);
    const start = celestialClock.hours;
    const period = Math.max(1, p.spec?.rotationPeriodHours || 24);
    let bestTime = start, bestError = Infinity, bestElevation = 0;
    for (let sample = 0; sample <= 720; sample++) {
      const hours = start + period * sample / 720;
      celestialClock.set(hours);
      universe.update(nav.pos, false, hours);
      const localUp = walkCtl.posLocal.clone().normalize();
      const elevation = localUp.dot(p.sunDirLocal);
      const error = Math.abs(elevation - target);
      if (error < bestError) {
        bestError = error;
        bestTime = hours;
        bestElevation = elevation;
      }
    }
    celestialClock.set(bestTime);
    universe.update(nav.pos, false, bestTime);
    if (faceSun) {
      const localUp = walkCtl.posLocal.clone().normalize();
      const sunHorizon = p.sunDirLocal.clone()
        .addScaledVector(localUp, -p.sunDirLocal.dot(localUp));
      if (sunHorizon.lengthSq() > 1e-4) {
        walkCtl.enter(p, walkCtl.posLocal, sunHorizon.normalize());
        walkCtl.pitch = 0.02;
        walkCtl.update(0.001);
      }
    }
    p.localPositionToWorld(walkCtl.posLocal, nav.pos);
    nav.quat.copy(p.frameOrientation).multiply(walkCtl.quat);
    universe.updateRelative(nav.pos);
    return {
      hours: bestTime,
      requestedDegrees: degrees,
      actualDegrees: Math.asin(clamp(bestElevation, -1, 1)) * 180 / Math.PI,
      faceSun,
    };
  },
  setLocalSunAltitude(i, degrees, {
    faceSun = false,
    azimuthHint = null,
    framingOffsetDegrees = 0,
  } = {}) {
    if (!DEV_SERVER) return null;
    const p = universe.system.planets[i];
    if (!p || p.isGasGiant) return null;
    // Change the light for a visual A/B without silently choosing a different
    // beach. Preserve camera position and orientation in the rotating body
    // frame while searching one local day for the requested solar elevation.
    const localPosition = p.worldPositionToLocal(nav.pos, new THREE.Vector3());
    const localOrientation = p.frameOrientation.clone().invert().multiply(nav.quat);
    const localUp = localPosition.clone().normalize();
    const target = Math.sin(clamp(Number(degrees) || 0, -89, 89) * Math.PI / 180);
    const start = celestialClock.hours;
    const period = Math.max(1, p.spec?.rotationPeriodHours || 24);
    const preferredAzimuth = Array.isArray(azimuthHint)
      ? new THREE.Vector3(...azimuthHint).addScaledVector(localUp,
        -new THREE.Vector3(...azimuthHint).dot(localUp)).normalize() : null;
    let bestTime = start, bestError = Infinity, bestElevation = 0;
    let alignedTime = start, alignedError = Infinity, alignedElevation = 0;
    for (let sample = 0; sample <= 720; sample++) {
      const hours = start + period * sample / 720;
      celestialClock.set(hours);
      universe.update(nav.pos, false, hours);
      const elevation = localUp.dot(p.sunDirLocal);
      const error = Math.abs(elevation - target);
      if (error < bestError) {
        bestError = error;
        bestTime = hours;
        bestElevation = elevation;
      }
      if (preferredAzimuth) {
        const sunHorizon = p.sunDirLocal.clone()
          .addScaledVector(localUp, -elevation);
        if (sunHorizon.lengthSq() > 1e-5
          && sunHorizon.normalize().dot(preferredAzimuth) > 0
          && error < alignedError) {
          alignedError = error;
          alignedTime = hours;
          alignedElevation = elevation;
        }
      }
    }
    if (alignedError < Infinity) {
      bestTime = alignedTime;
      bestError = alignedError;
      bestElevation = alignedElevation;
    }
    celestialClock.set(bestTime);
    universe.update(nav.pos, false, bestTime);
    p.localPositionToWorld(localPosition, nav.pos);
    nav.quat.copy(p.frameOrientation).multiply(localOrientation);
    if (faceSun) {
      const sunHorizon = p.sunDirLocal.clone()
        .addScaledVector(localUp, -p.sunDirLocal.dot(localUp));
      if (sunHorizon.lengthSq() > 1e-4) {
        sunHorizon.normalize().applyAxisAngle(localUp,
          clamp(Number(framingOffsetDegrees) || 0, -24, 24) * Math.PI / 180);
        const targetLocal = localPosition.clone()
          .addScaledVector(sunHorizon, 18000)
          .addScaledVector(localUp, -120);
        const targetWorld = p.localPositionToWorld(targetLocal, new THREE.Vector3());
        lookQuatAt(nav.pos, targetWorld, nav.quat,
          p.localOffsetToWorld(localUp, new THREE.Vector3()).normalize());
      }
    }
    nav.vel.set(0, 0, 0);
    universe.updateRelative(nav.pos);
    focusPlanet = p;
    spaceCtl.focus = p;
    // The next render's moving-frame assist must see this as the new baseline;
    // otherwise it applies the entire orbital time jump a second time.
    referenceBody = p;
    referenceBodyPos.copy(p.posUniv);
    referenceBodyFramePrev.copy(p.frameOrientation);
    referenceBodyFrameValid = true;
    return {
      hours: bestTime,
      requestedDegrees: degrees,
      actualDegrees: Math.asin(clamp(bestElevation, -1, 1)) * 180 / Math.PI,
      faceSun,
      azimuthAligned: alignedError < Infinity,
    };
  },
  setAtmosphereAltitude(i, metres, opts = {}) {
    if (!DEV_SERVER) return false;
    const p = universe.system.planets[i];
    return p ? this.teleport(i, Math.max(0, Number(metres) || 0) / p.R,
      { horizon: true, pitch: -0.12, ...opts }) : false;
  },
  setContinuousAtmosphereAltitude(i, metres, opts = {}) {
    if (!DEV_SERVER) return null;
    const p = universe.system.planets[i];
    if (!p || p.isGasGiant) return null;
    // A deterministic continuous-flight fixture: unlike teleport(), this does
    // not clear control state, reset LOD telemetry, or replace the scene. The
    // browser playtest calls it once per animation frame so the ordinary
    // render/update/chunk scheduler sees every intermediate altitude with the
    // normal HUD and post stack still active.
    const localDir = opts.dir
      ? new THREE.Vector3(...opts.dir).normalize()
      : p.worldPositionToLocal(nav.pos, new THREE.Vector3()).normalize();
    const altitude = Number.isFinite(opts.clearance)
      ? Math.max(p.height(localDir, p.fullMaxFreq), p.hasLiquid ? p.seaLevel : -Infinity) + Math.max(0, opts.clearance)
      : Math.max(0, Number(metres) || 0);
    p.localPositionToWorld(localDir.clone().multiplyScalar(p.R + altitude), nav.pos);
    nav.vel.set(0, 0, 0);
    const sunDir = p.sunDirLocal.clone();
    const forward = opts.forward
      ? new THREE.Vector3(...opts.forward)
        .addScaledVector(localDir, -new THREE.Vector3(...opts.forward).dot(localDir))
      : new THREE.Vector3().crossVectors(localDir, sunDir);
    if (forward.lengthSq() < 1e-5) {
      forward.crossVectors(localDir,
        Math.abs(localDir.y) < 0.9 ? _v2.set(0, 1, 0) : _v2.set(1, 0, 0));
    }
    forward.normalize();
    if (opts.surfaceTargetDirection || opts.surfaceTarget) {
      // The continuous visual gate needs to follow an actual coast rather than
      // a signed pitch convention. Aim at a point on the authored surface a
      // distance ahead that shrinks with altitude: orbital frames still read
      // as a globe, while the final kilometres retain water, shore and inland
      // relief together in the ordinary flight camera.
      let targetDir;
      if (opts.surfaceTargetDirection) {
        // Absolute authored target used by the oblique descent gate. The
        // camera may traverse hundreds of kilometres laterally while every
        // frame continues to look at the exact same coastal landmark.
        targetDir = new THREE.Vector3(...opts.surfaceTargetDirection).normalize();
      } else {
        const surfaceForward = new THREE.Vector3(...opts.surfaceTarget)
          .addScaledVector(localDir, -new THREE.Vector3(...opts.surfaceTarget).dot(localDir));
        if (surfaceForward.lengthSq() < 1e-5) surfaceForward.copy(forward);
        surfaceForward.normalize();
        const lookAhead = clamp(Number(opts.surfaceTargetDistance) || 5200, 1800, 52000);
        targetDir = localDir.clone()
          .addScaledVector(surfaceForward, lookAhead / p.R).normalize();
      }
      const targetLocal = targetDir.clone().multiplyScalar(p.surfaceRadius(targetDir) + 45);
      const targetWorld = p.localPositionToWorld(targetLocal, new THREE.Vector3());
      const cameraUpWorld = p.localOffsetToWorld(localDir, new THREE.Vector3()).normalize();
      lookQuatAt(nav.pos, targetWorld, nav.quat, cameraUpWorld);
    } else {
      nav.quat.copy(p.frameOrientation)
        .multiply(horizonQuat(localDir, forward, new THREE.Quaternion()));
      nav.quat.multiply(_q.setFromAxisAngle(_v3.set(1, 0, 0), opts.pitch ?? -0.18));
    }
    focusPlanet = p;
    spaceCtl.focus = p;
    return { altitude, dir: localDir.toArray(), forward: forward.toArray() };
  },
  setWaterWake(i, { height = 8, speed = 180, cameraLead = 35, pitch } = {}) {
    if (DEV_SERVER && devWaterWakeFixture?.clockWasFrozen !== undefined) {
      celestialClock.frozen = devWaterWakeFixture.clockWasFrozen;
    }
    if (!DEV_SERVER || !this.coast(i, height)) return false;
    const p = universe.system.planets[i];
    const local = p.worldPositionToLocal(nav.pos, new THREE.Vector3());
    const up = local.normalize();
    const axisA = new THREE.Vector3().crossVectors(up,
      Math.abs(up.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize();
    const axisB = new THREE.Vector3().crossVectors(up, axisA);
    const candidate = new THREE.Vector3();
    let waterDir = null;
    let bestWaterDepth = 0;
    // (a shelf can be wide: look farther out by longer steps)
    waterSearch: for (let radius = 360; radius <= 160000; radius += Math.max(360, 0.06 * radius)) {
      for (let sample = 0; sample < 48; sample++) {
        const angle = sample / 48 * Math.PI * 2;
        candidate.copy(up)
          .addScaledVector(axisA, Math.cos(angle) * radius / p.R)
          .addScaledVector(axisB, Math.sin(angle) * radius / p.R).normalize();
        const candidateDepth = p.seaLevel - p.height(candidate, p.fullMaxFreq);
        if (candidateDepth > bestWaterDepth) {
          bestWaterDepth = candidateDepth;
          waterDir = candidate.clone();
          if (candidateDepth >= 55) break waterSearch;
        }
      }
    }
    if (!waterDir || bestWaterDepth < 5) return false;
    // `height` is the requested visible keel clearance. The camera/control
    // origin sits above and behind the foreground hull, so place that origin
    // high enough for the actual formation transform to skim rather than
    // letting a depth-independent foreground ship pass through the sea.
    const cameraToKeel = 15.25;
    p.localPositionToWorld(
      waterDir.multiplyScalar(p.seaRadius + height + cameraToKeel), nav.pos,
    );
    up.copy(waterDir).normalize();
    const tangentA = new THREE.Vector3().crossVectors(up,
      Math.abs(up.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize();
    let tangent = tangentA.clone();
    const tangentB = new THREE.Vector3().crossVectors(up, tangentA).normalize();
    let safestDepth = -Infinity;
    for (let heading = 0; heading < 24; heading++) {
      const angle = heading / 24 * Math.PI * 2;
      const direction = new THREE.Vector3().copy(tangentA).multiplyScalar(Math.cos(angle))
        .addScaledVector(tangentB, Math.sin(angle)).normalize();
      let pathDepth = Infinity;
      for (let distance = 120; distance <= 1200; distance += 120) {
        candidate.copy(up).addScaledVector(direction, distance / p.R).normalize();
        pathDepth = Math.min(pathDepth, p.seaLevel - p.height(candidate, p.fullMaxFreq));
      }
      if (pathDepth > safestDepth) {
        safestDepth = pathDepth;
        tangent = direction;
      }
    }
    nav.quat.copy(p.frameOrientation).multiply(horizonQuat(up, tangent, new THREE.Quaternion()));
    nav.quat.multiply(_q.setFromAxisAngle(_v3.set(1, 0, 0), height > 15 ? -0.22 : -0.34));
    const wakeCenter = up.clone().multiplyScalar(p.seaRadius).addScaledVector(tangent, 47.5);
    waterInteraction.setPlanet(p.seed);
    waterInteraction.inject(wakeCenter, {
      strength: 0.82,
      speed: 8.5,
      foam: 0.5,
      direction: tangent,
      kind: 'wake',
    });
    // Give the deterministic capture a small radial lift so the ship remains
    // above the surface long enough to observe the generated wake. Normal
    // gameplay still uses the actual flight controller and gravity.
    p.localOffsetToWorld(_v2.copy(tangent).multiplyScalar(speed).addScaledVector(up, 82), nav.vel);
    devWaterWakeFixture = {
      planet: p,
      origin: up.clone(),
      tangent: tangent.clone().normalize(),
      direction: up.clone(),
      motion: tangent.clone().normalize(),
      rotation: new THREE.Quaternion(),
      height,
      cameraToKeel,
      // Pull the deterministic chase camera farther astern so the Kelvin
      // shoulders remain between camera and hull instead of crossing behind
      // the camera within 0.2 s at 150 m/s. Ordinary flight keeps the authored
      // 30 m formation; this offset exists only while the DEV_SERVER fixture
      // owns the trajectory.
      cameraLead,
      pitch,
      speed,
      startedAt: performance.now(),
      // Hold still while the deterministic fixture's terrain and 32 m near
      // patch finish streaming. The art gate explicitly releases motion;
      // letting an eight-second timer run during LOD settlement meant the
      // ship had already stopped and every wake impulse had decayed before
      // the first evidence frame was captured.
      settleTime: Infinity,
      duration: Infinity,
    };
    return true;
  },
  startWaterWake() {
    if (!DEV_SERVER || !devWaterWakeFixture) return false;
    if (devWaterWakeFixture.clockWasFrozen !== undefined) {
      celestialClock.frozen = devWaterWakeFixture.clockWasFrozen;
      delete devWaterWakeFixture.clockWasFrozen;
    }
    devWaterWakeFixture.opticalHidden = false;
    delete devWaterWakeFixture.heldExposure;
    devWaterWakeFixture.origin.copy(devWaterWakeFixture.direction);
    devWaterWakeFixture.startedAt = performance.now();
    devWaterWakeFixture.settleTime = 0;
    devWaterWakeFixture.duration = 12;
    devWaterWakeFixture.muted = false;
    devWaterWakeFixture.held = false;
    waterInteraction.clear();
    underwaterEffects.clearSpray();
    return true;
  },
  holdWaterWake() {
    if (!DEV_SERVER || !devWaterWakeFixture) return false;
    if (!devWaterWakeFixture.held) {
      devWaterWakeFixture.heldExposure = renderer.toneMappingExposure;
      devWaterWakeFixture.heldGradeTime = gradePass_?.uniforms.uTime.value ?? clock.elapsedTime;
    }
    // Freeze the simulation snapshot before an optical A/B capture. Muting
    // only after taking the on-frame lets the moving camera see different
    // water, which overwhelms the wake signal with unrelated surface motion.
    devWaterWakeFixture.origin.copy(devWaterWakeFixture.direction);
    devWaterWakeFixture.startedAt = performance.now();
    devWaterWakeFixture.held = true;
    devWaterWakeFixture.duration = Infinity;
    if (devWaterWakeFixture.clockWasFrozen === undefined) {
      devWaterWakeFixture.clockWasFrozen = celestialClock.frozen;
    }
    celestialClock.frozen = true;
    return true;
  },
  muteWaterWake(muted = true) {
    if (!DEV_SERVER || !devWaterWakeFixture) return false;
    // Require an explicit held packet; optical toggles cannot alter trajectory,
    // clock, injection, contents, or age as a side effect.
    if (!devWaterWakeFixture.held) return false;
    devWaterWakeFixture.opticalHidden = !!muted;
    return true;
  },
  advanceWaterWake(seconds) {
    if (!DEV_SERVER || !devWaterWakeFixture?.held
      || !Number.isFinite(seconds) || seconds < 0 || seconds > 8) return false;
    waterInteraction.update(seconds);
    underwaterEffects.advanceSpray(seconds, devWaterWakeFixture.planet.gravity);
    return true;
  },
  waterWakeDebug() {
    if (!DEV_SERVER || !devWaterWakeFixture) return null;
    return {
      held: !!devWaterWakeFixture.held,
      opticalHidden: !!devWaterWakeFixture.opticalHidden,
      hours: celestialClock.hours,
      oceanSeconds: devWaterWakeFixture.planet.liquidMat?.userData?.waterUniforms?.uOceanTime?.value,
      position: nav.pos.toArray(), quaternion: nav.quat.toArray(),
      cameraPosition: camera.position.toArray(), cameraQuaternion: camera.quaternion.toArray(),
      exposure: renderer.toneMappingExposure,
      gradeTime: gradePass_?.uniforms.uTime.value,
      cursor: waterInteraction.cursor,
      field: waterInteraction.positions.map((position, i) => ({
        position: position.toArray(), data: waterInteraction.data[i].toArray(),
        direction: waterInteraction.directions[i].toArray(),
      })),
    };
  },
  setWade(i, {
    depth = 0.9,
    overview = false,
    overviewHeight = 64,
    look = 'land',
  } = {}) {
    if (!DEV_SERVER) return false;
    const p = universe.system.planets[i];
    if (!p || !p.hasLiquid || (p.liquid !== 'water' && p.liquid !== 'toxic')) return false;
    if (devWaterWakeFixture?.clockWasFrozen !== undefined) {
      celestialClock.frozen = devWaterWakeFixture.clockWasFrozen;
    }
    devWaterWakeFixture = null;
    window.NMS_NOLOCK = true;
    tweens.length = 0;
    const targetDepth = clamp(Number(depth) || 0.9, 0.45, 2);
    const center = new THREE.Vector3();
    const edge = new THREE.Vector3();
    const mid = new THREE.Vector3();
    const axisA = new THREE.Vector3();
    const axisB = new THREE.Vector3();
    const gradientProbe = new THREE.Vector3();
    let best = null, bestLand = null, bestError = Infinity, bestScore = -Infinity;
    let bestCurvature = 0;
    let bestLandHeight = 0, bestSeaDepth = 0;
    let bestLandRelief = 0, bestHinterlandRelief = 0;
    // A 900 km body leaves tens of kilometres between global Fibonacci
    // samples, so looking for an exact one-metre depth by chance is not a
    // shoreline solver. Find a local segment that brackets the requested
    // depth, then bisect it on the sphere.
    for (let k = 0; k < 1800; k++) {
      const y = 1 - (2 * (k + 0.5)) / 1800;
      const r = Math.sqrt(1 - y * y), ga = k * 2.399963229728653;
      center.set(Math.cos(ga) * r, y, Math.sin(ga) * r);
      const centerDepth = p.seaLevel - p.height(center, p.fullMaxFreq);
      axisA.crossVectors(center,
        Math.abs(center.y) < 0.9 ? _v2.set(0, 1, 0) : _v2.set(1, 0, 0)).normalize();
      axisB.crossVectors(center, axisA).normalize();
      for (let sample = 0; sample < 12; sample++) {
        const angle = sample / 12 * Math.PI * 2;
        edge.copy(center)
          .addScaledVector(axisA, Math.cos(angle) * 24000 / p.R)
          .addScaledVector(axisB, Math.sin(angle) * 24000 / p.R).normalize();
        let edgeDepth = p.seaLevel - p.height(edge, p.fullMaxFreq);
        if ((centerDepth - targetDepth) * (edgeDepth - targetDepth) > 0) continue;
        // Preserve the coarse bracketing endpoint on the landward side. The
        // final bisection endpoints are centimetres apart and cannot provide
        // a stable QA camera heading.
        const landAnchor = (centerDepth < edgeDepth ? center : edge).clone();
        let a = center.clone(), b = edge.clone();
        let aDepth = centerDepth;
        for (let step = 0; step < 24; step++) {
          mid.copy(a).add(b).normalize();
          const midDepth = p.seaLevel - p.height(mid, p.fullMaxFreq);
          if ((aDepth - targetDepth) * (midDepth - targetDepth) <= 0) {
            b.copy(mid);
            edgeDepth = midDepth;
          } else {
            a.copy(mid);
            aDepth = midDepth;
          }
        }
        const actualDepth = p.seaLevel - p.height(mid, p.fullMaxFreq);
        const error = Math.abs(actualDepth - targetDepth);
        const sunlight = mid.dot(p.sunDirLocal);
        const weather = p.weatherAt?.(mid);
        // Production clouds remain enabled in every final capture, but the
        // deterministic coast should not intentionally descend through the
        // opaque core of a weather cell. Prefer a naturally open interval so
        // the same bay and hinterland remain readable from orbit to shore.
        const cloudObscuration = clamp((weather?.coverage || 0) * 0.72
          + (weather?.lowMask || 0) * 0.18
          + (weather?.stratusMask || 0) * 0.24, 0, 1);
        // A valid one-metre contour can still be kilometres of ruler-straight
        // beach. Sample along its local tangent and prefer a coastline whose
        // zero contour bends within the overview footprint. This changes only
        // deterministic QA placement; it does not author a fake test coast.
        const candidateLandward = landAnchor.clone()
          .addScaledVector(mid, -landAnchor.dot(mid)).normalize();
        const candidateTangent = new THREE.Vector3()
          .crossVectors(mid, candidateLandward).normalize();
        let curvature = 0;
        for (const distance of [-900, -450, 450, 900]) {
          gradientProbe.copy(mid)
            .addScaledVector(candidateTangent, distance / p.R).normalize();
          curvature += Math.abs((p.seaLevel
            - p.height(gradientProbe, p.fullMaxFreq)) - targetDepth);
        }
        curvature *= 0.25;
        gradientProbe.copy(mid)
          .addScaledVector(candidateLandward, 320 / p.R).normalize();
        const landHeight = p.height(gradientProbe, p.fullMaxFreq) - p.seaLevel;
        gradientProbe.copy(mid)
          .addScaledVector(candidateLandward, -320 / p.R).normalize();
        const seaDepth = p.seaLevel - p.height(gradientProbe, p.fullMaxFreq);
        gradientProbe.copy(mid)
          .addScaledVector(candidateLandward, 1400 / p.R).normalize();
        const landRelief = p.height(gradientProbe, p.fullMaxFreq) - p.seaLevel;
        gradientProbe.copy(mid)
          .addScaledVector(candidateLandward, 3600 / p.R).normalize();
        const hinterlandRelief = p.height(gradientProbe, p.fullMaxFreq) - p.seaLevel;
        const shelfRead = smoothstep(1.5, 7.0, Math.min(landHeight, seaDepth))
          * (1 - smoothstep(28, 65, Math.max(landHeight, seaDepth)));
        const latitudeFit = 1 - smoothstep(0.48, 0.76, Math.abs(mid.y));
        const readableRelief = smoothstep(7, 18, landHeight)
          * (1 - smoothstep(46, 78, landHeight));
        const scenicRelief = smoothstep(180, 950,
          Math.max(landRelief, hinterlandRelief));
        const coastRead = overview
          ? Math.min(curvature / 14, 1) * 0.9 + shelfRead * 0.65
            + latitudeFit * 0.42 + readableRelief * 0.38 + scenicRelief * 2.8 : 0;
        const score = sunlight * (overview ? 0.35 : 1) + coastRead - error * 4
          - cloudObscuration * (overview ? 2.7 : 0.35)
          - Math.max(0, landHeight - 68) * 0.018;
        if (score > bestScore) {
          bestScore = score;
          bestError = error;
          bestCurvature = curvature;
          bestLandHeight = landHeight;
          bestSeaDepth = seaDepth;
          bestLandRelief = landRelief;
          bestHinterlandRelief = hinterlandRelief;
          best = mid.clone();
          bestLand = landAnchor;
        }
        if (!overview && bestError < 0.015 && sunlight > 0.55
          && (!overview || (bestCurvature > 5 && shelfRead > 0.72
            && Math.abs(mid.y) < 0.62))) break;
      }
      if (!overview && bestError < 0.015 && bestScore > 0.55
        && (!overview || (bestCurvature > 5 && Math.abs(best.y) < 0.62
          && bestLandHeight > 1.5 && bestLandHeight < 42
          && bestSeaDepth > 1.5 && bestSeaDepth < 42))) break;
    }
    if (!best) return false;
    // Resolve the *local* uphill direction. The 24 km bracket endpoint only
    // tells us which side eventually reaches land; a non-monotonic coast can
    // cross that segment several times, so it is not a reliable camera axis.
    axisA.crossVectors(best,
      Math.abs(best.y) < 0.9 ? _v2.set(0, 1, 0) : _v2.set(1, 0, 0)).normalize();
    axisB.crossVectors(best, axisA).normalize();
    const gradientStep = 80 / p.R;
    const hAp = p.height(gradientProbe.copy(best).addScaledVector(axisA, gradientStep).normalize(),
      p.fullMaxFreq);
    const hAn = p.height(gradientProbe.copy(best).addScaledVector(axisA, -gradientStep).normalize(),
      p.fullMaxFreq);
    const hBp = p.height(gradientProbe.copy(best).addScaledVector(axisB, gradientStep).normalize(),
      p.fullMaxFreq);
    const hBn = p.height(gradientProbe.copy(best).addScaledVector(axisB, -gradientStep).normalize(),
      p.fullMaxFreq);
    const landward = axisA.clone().multiplyScalar(hAp - hAn)
      .addScaledVector(axisB, hBp - hBn);
    if (landward.lengthSq() < 1e-6) {
      landward.copy(bestLand).addScaledVector(best, -bestLand.dot(best));
    }
    landward.normalize();
    if (overview) {
      // Visual QA needs a readable patch of both materials. A real wading eye
      // is less than a metre above the water and collapses the entire shore
      // transition to the horizon, so provide a stationary oblique drone view
      // over the exact same solved coastline. The lateral offset is deliberate:
      // looking exactly along the beach normal reduced a curved procedural
      // coast to a horizontal colour strip and hid the wet/swash structure.
      if (walkCtl.active) walkCtl.exit();
      setState('space');
      const lateral = new THREE.Vector3().crossVectors(best, landward).normalize();
      const cameraDir = best.clone()
        .addScaledVector(landward, -260 / p.R)
        .addScaledVector(lateral, -520 / p.R).normalize();
      const targetDir = best.clone()
        .addScaledVector(landward, 360 / p.R)
        .addScaledVector(lateral, 80 / p.R).normalize();
      const resolvedOverviewHeight = clamp(Number(overviewHeight) || 64, 24, 120);
      const cameraLocal = cameraDir.clone().multiplyScalar(
        p.seaRadius + resolvedOverviewHeight,
      );
      p.localPositionToWorld(cameraLocal, nav.pos);
      nav.vel.set(0, 0, 0);
      const targetLocal = targetDir.clone().multiplyScalar(p.surfaceRadius(targetDir) + 2);
      const targetWorld = p.localPositionToWorld(targetLocal, new THREE.Vector3());
      // Aim at the solved land point directly. Reconstructing this with a
      // horizon quaternion plus a signed pitch inverted on some rotating
      // frames and put the camera under the terrain instead of over the coast.
      lookQuatAt(nav.pos, targetWorld, nav.quat);
      focusPlanet = p;
      spaceCtl.focus = p;
      return {
        requestedDepth: targetDepth,
        actualDepth: p.seaLevel - p.height(best, p.fullMaxFreq),
        overview: true,
        overviewHeight: resolvedOverviewHeight,
        direction: best.toArray(),
        landward: landward.toArray(),
        cameraDepth: p.seaLevel - p.height(cameraDir, p.fullMaxFreq),
        targetHeight: p.height(targetDir, p.fullMaxFreq) - p.seaLevel,
        shoreCurvature: bestCurvature,
        latitude: Math.asin(clamp(best.y, -1, 1)),
        landHeight320: bestLandHeight,
        seaDepth320: bestSeaDepth,
        landHeight1400: bestLandRelief,
        landHeight3600: bestHinterlandRelief,
      };
    }
    _v2.copy(best).multiplyScalar(p.surfaceRadius(best) + 1.7);
    // Face the resolved coast so the fixture demonstrates the wet band and
    // shore break instead of placing both outside the screenshot.
    _v3.copy(landward);
    if (look === 'sea') _v3.negate();
    if (_v3.lengthSq() < 0.1) _v3.crossVectors(p.sunDirLocal, best).normalize();
    if (_v3.lengthSq() < 0.1) _v3.set(1, 0, 0);
    walkCtl.enter(p, _v2, _v3);
    // The sea-facing fixture deliberately includes the close shelf below the
    // player's boots as well as the horizon. A purely grazing view is almost
    // all aerial perspective and cannot demonstrate shallow-water depth,
    // caustic breakup or the terrain visible through the water column.
    walkCtl.pitch = look === 'land' ? -0.38 : -0.34;
    walkCtl.update(0.001);
    p.localPositionToWorld(walkCtl.posLocal, nav.pos);
    nav.quat.copy(p.frameOrientation).multiply(walkCtl.quat);
    focusPlanet = p;
    spaceCtl.focus = p;
    setState('walk');
    // Entering the solved shallows displaces water even before the first full
    // stride; this also gives the ripple field a stable initial condition.
    waterInteraction.setPlanet(p.seed);
    waterInteraction.inject(best.clone().multiplyScalar(p.seaRadius),
      { strength: 0.38, speed: 4.8, foam: 0.28 });
    return {
      requestedDepth: targetDepth,
      actualDepth: p.seaLevel - p.height(best, p.fullMaxFreq),
      overview: false,
      direction: best.toArray(),
      landward: landward.toArray(),
      look,
    };
  },
  setWalkDirection(direction) {
    if (!DEV_SERVER || state !== 'walk' || !walkCtl.planet || !Array.isArray(direction)) return false;
    const p = walkCtl.planet;
    const dir = new THREE.Vector3().fromArray(direction).normalize();
    walkCtl.posLocal.copy(dir).multiplyScalar(p.surfaceRadius(dir) + walkCtl.eyeHeight);
    walkCtl.previousPosLocal.copy(walkCtl.posLocal);
    walkCtl.hSpeed.set(0, 0, 0);
    walkCtl.vR = 0;
    walkCtl.grounded = true;
    walkCtl.updateQuat();
    p.localPositionToWorld(walkCtl.posLocal, nav.pos);
    nav.quat.copy(p.frameOrientation).multiply(walkCtl.quat);
    return true;
  },
  advanceTime(hours) {
    celestialClock.advance(hours);
    universe.update(nav.pos, false, celestialClock.hours);
    universe.updateRelative(nav.pos);
    return celestialClock.snapshot();
  },
  referenceState() {
    const p = walkCtl.active ? walkCtl.planet : nearest;
    if (!p) return null;
    const playerLocal = p.worldPositionToLocal(nav.pos, new THREE.Vector3());
    const playerDir = playerLocal.clone().normalize();
    const terrainRadius = p.surfaceRadius(playerDir);
    scene.updateMatrixWorld(true);
    const downWorld = playerDir.clone().applyQuaternion(p.frameOrientation).negate();
    const terrainMeshes = p.group.children.filter((object) => object.isMesh
      && object.visible && object.geometry?.getAttribute('aLocal'));
    const ray = new THREE.Raycaster(camera.position, downWorld, 0, 20);
    const hit = ray.intersectObjects(terrainMeshes, false)[0] || null;
    return {
      bodyId: p.bodyId,
      state,
      playerLocal: playerLocal.toArray(),
      playerWorld: nav.pos.toArray(),
      eyeClearance: playerLocal.length() - terrainRadius,
      renderedEyeClearance: hit?.distance ?? null,
      terrainRadius,
      frameOrientation: p.frameOrientation.toArray(),
      shipLocal: ship.parkedPlanet === p && ship.parkedLocal ? ship.parkedLocal.toArray() : null,
      shipWorld: ship.parkedPlanet === p && ship.parkedPosUniv ? ship.parkedPosUniv.toArray() : null,
      shipDistance: parkedShipDistance(),
      pending: pendingChunks(),
      lod: p.lod.debugStats(),
    };
  },
  nextEvent(bodyId, kind = 'sunrise') {
    const body = universe.system.planets.find((p) => p.bodyId === bodyId || p.name === bodyId);
    if (!body || !['sunrise', 'sunset', 'eclipse'].includes(kind)) return null;
    const at = underTheSky(body);
    return !at ? null : kind === 'eclipse' ? skyWatch.eclipse(at).here?.arrive ?? null : skyWatch.horizon(at, kind);
  },
  system: () => ({
    id: universe.system.star.id,
    name: universe.system.name,
    properName: universe.system.spec.properName,
    catalogId: universe.system.spec.catalogId,
    isBlackHoleSystem: !!universe.system.spec.isBlackHoleSystem,
    generationVersion: universe.system.spec.generationVersion,
    habitableZoneAU: universe.system.spec.habitableZoneAU,
    snowLineAU: universe.system.spec.snowLineAU,
    stars: universe.system.spec.stars.map((star, index) => ({
      starId: star.starId, name: star.displayName, component: star.component,
      spectralClass: star.spectralClass, massSolar: star.massSolar,
      radiusSolar: star.radiusSolar, radiusRender: star.radiusRender, temperatureK: star.temperatureK,
      luminositySolar: star.luminositySolar,
      position: universe.system.starViews[index].positionUniv.toArray(),
    })),
    bodies: universe.system.spec.bodies.map((body) => ({
      bodyId: body.bodyId, parentId: body.parentId, name: body.name,
      catalogName: body.catalogName, type: body.type, radius: body.radius,
      landable: body.landable, equilibriumK: body.equilibriumK,
      atmosphere: body.atmosphere,
      magnetosphere: body.magnetosphere, clouds: body.clouds,
      rotationPeriodHours: body.rotationPeriodHours, axialTilt: body.axialTilt,
      orbit: { ...body.orbit },
      position: universe.system.positionAt(body.bodyId, celestialClock.hours).toArray(),
      velocity: universe.system.velocityAt(body.bodyId, celestialClock.hours).toArray(),
    })),
    compactObjects: (universe.system.spec.compactObjects || []).map((body) => ({
      bodyId: body.bodyId, name: body.name, catalogName: body.catalogName,
      type: body.type, radius: body.radius, accretionRadius: body.accretionRadius,
      blackHole: body.blackHole, orbit: { ...body.orbit },
      position: universe.system.positionAt(body.bodyId, celestialClock.hours).toArray(),
    })),
    planets: universe.system.planets.length,
    fading: universe.fadingSystem ? universe.fadingSystem.star.id : null,
  }),
  snowAudit(i, samples = 1200) {
    const p = universe.system.planets[i];
    if (!p || p.isGasGiant) return null;
    let snow = 0, violations = 0, treePotential = 0;
    const d = new THREE.Vector3(), ex = new THREE.Vector4();
    for (let k = 0; k < samples; k++) {
      const y = 1 - (2 * (k + 0.5)) / samples;
      const r = Math.sqrt(1 - y * y), ga = k * 2.399963229728653;
      d.set(Math.cos(ga) * r, y, Math.sin(ga) * r);
      const h = p.height(d, 128), snowy = p.snowWeightAt(d, h) > 0.28;
      if (!snowy) continue;
      snow++;
      const biome = p.biomeAt(d, h);
      if (biome !== 'snow' && biome !== 'ice' && biome !== 'lava' && biome !== 'rock') violations++;
      p.extrasAt(d, h, 128, ex);
      if (biome === 'snow' && ex.x > 0) treePotential++;
    }
    return { samples, snow, violations, treePotential };
  },
  cloudAudit(i, samples = 4096) {
    const p = universe.system.planets[i];
    return p?.cloudAudit ? p.cloudAudit(samples) : null;
  },
  // park the camera anywhere in universe coords (testing manual flight)
  setPosition(x, y, z, lookX, lookY, lookZ) {
    abortTransits();
    nodePipeline.invalidateTemporalHistory('teleport');
    tweens.length = 0;
    if (walkCtl.active) walkCtl.exit();
    setState('space');
    nav.pos.set(x, y, z);
    nav.vel.set(0, 0, 0);
    if (lookX !== undefined) lookQuatAt(nav.pos, _v.set(lookX, lookY, lookZ), nav.quat);
    return true;
  },
  warpToStar(id) {
    let s = id ? [...universe.nearStarsList, ...universe.specialDestinations].find((x) => x.id === id) : null;
    if (!s) {
      let best = Infinity;
      for (const st of universe.nearStarsList) {
        const d = st.pos.distanceTo(nav.pos);
        if (d < best) { best = d; s = st; }
      }
    }
    if (s) warpTo(s);
    return s ? s.id : null;
  },
  openStarMap: () => { openStarMap(); return true; },
  closeStarMap: () => { closeStarMap(false); return true; },
  get starMapOpen() { return !!starMap?.isOpen; },
  selectStarMapTarget(id) {
    const star = [...universe.nearStarsList, ...universe.specialDestinations].find((item) => item.id === id);
    if (!star || !starMap?.isOpen) return null;
    starMap.selectStar(star, false);
    return star.id;
  },
  beginPreparedWarp() {
    beginSelectedWarp();
    return state === 'warp';
  },
  blackHoleDestination: () => universe.specialDestinations[0]
    ? { id: universe.specialDestinations[0].id, name: universe.specialDestinations[0].name, position: universe.specialDestinations[0].pos.toArray() }
    : null,
  warpToBlackHole() {
    const destination = universe.specialDestinations[0];
    if (!destination) return false;
    warpTo(destination, 'black-hole-0');
    return true;
  },
  setStarMapMode(mode) {
    if (!starMap?.isOpen || !['galaxy', 'system'].includes(mode)) return false;
    starMap.setMode(mode);
    return true;
  },
  ...(WORLD_LAB ? {
    setSeed: (seed) => newUniverse(seed),
    randomizeWorld: () => newUniverse(),
  } : {}),
  pos: () => nav.pos.toArray(),
  quat: () => nav.quat.toArray(),
  alt: () => nearestAlt,
  walkSpeed: () => walkCtl.hSpeed.length(),
  ...(DEV_SERVER ? {
    // Poses are in the station frame, or in a berth's frame when `bay` names
    // one. `portId` is a site id or alias; the opening port by default.
    stationView(eye = [-47400, 49100, 63500], aim = [0, -5700, 0], roll = -1.10, bay = null, portId = null) {
      const port = portId ? findPort(universe.system?.ports, portId) : universe.system?.homePort;
      if (!port || !this.teleport(Math.max(0, universe.system.planets.indexOf(port.planet)), 0.35)) return false;
      const q = port.group.quaternion;
      const gate = bay ? port.gatePose(bay) : null;
      const target = new THREE.Vector3(...aim);
      nav.pos.set(...eye);
      if (gate) {
        nav.pos.applyQuaternion(gate.quaternion).add(gate.position);
        target.applyQuaternion(gate.quaternion).add(gate.position);
      }
      nav.pos.applyQuaternion(q).add(port.posUniv);
      target.applyQuaternion(q).add(port.posUniv);
      lookQuatAt(nav.pos, target, nav.quat, new THREE.Vector3(0, 1, 0).applyQuaternion(q));
      nav.quat.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), roll));
      ship.shipQuat?.copy(nav.quat);
      referenceBody = port.planet;
      referenceBodyPos.copy(referenceBody.posUniv);
      referenceBodyFramePrev.copy(referenceBody.frameOrientation);
      referenceBodyFrameValid = true;
      universe.updateRelative(nav.pos);
      return true;
    },
    inspectExplorer(view = null) {
      explorerObserver = view ? { ...view } : null;
      if (skydiveCtl.rig) skydiveCtl.rig.root.userData.external = !!view;
    },
  } : {}),
  warp: () => warpIntensity,
  pulseFuel: () => pulseFuel,
  riftState: () => ({
    active: !!riftRoute,
    arrived: !!riftRoute?.arrived,
    anchorLocked: !!riftRoute?.anchorLocked,
    openStarted: !!riftRoute?.openStarted,
    pendingCrossing: !!riftRoute?.pendingCrossing,
    phase: riftPortal.phase,
    shape: riftPortal.shape,
    halfWidth: riftPortal.halfWidth,
    halfHeight: riftPortal.halfHeight,
    radius: riftPortal.radius,
    reach: riftRoute?.reach ?? null,
    open: riftPortal.openness,
    seam: riftPortal.open.x,
    tension: riftPortal.open.tension,
    burst: riftPortal.open.flash,
    visible: riftPortal.isVisible,
    composite: nodePipeline.portalComposite.enabled,
    farRendered: !!portalView.rendered,
    farWarmState: riftFarWarmState,
    foldNavPhase,
    audioCue: audio.lastCue,
    // metres in front of the opening (+) along its normal; null after crossing
    distanceToThreshold: riftRoute && !riftRoute.arrived ? riftPortal.locate(nav.pos).z : null,
    destinationLight: riftPreviewSystem?.starViews.map((view) => view.light.intensity)
      || universe.system?.starViews.map((view) => view.light.intensity) || [],
    previewVolume: (() => {
      const target = riftPreviewSystem?.bodyById.get(riftRoute?.arrival?.bodyId);
      if (!target) return null;
      return {
        bodyId: target.bodyId,
        preloaded: !!riftRoute?.previewPreloaded,
        ready: riftPreviewReady,
        preparation: warpPreparedRiftWarmState,
        radius: target.R || 0,
        cloudCoverage: target.cloudCoverage || 0,
        farAtmosphereBody: portalView.pipeline?.atmospherePass.activePlanet?.bodyId || null,
        farCloudBody: portalView.pipeline?.cloudPass?.activePlanet?.bodyId || null,
      };
    })(),
  }),
  approachRift(distance = 38, offsetOrX = 0, offsetY = 0) {
    if (!riftRoute || riftRoute.arrived || !riftRoute.anchorLocked) return false;
    const opts = typeof offsetOrX === 'object' && offsetOrX !== null
      ? offsetOrX : { x: Number(offsetOrX) || 0, y: Number(offsetY) || 0 };
    // distance is measured from the mouth's surface (0 for plane, radius for sphere)
    const surface = riftPortal.shape === 'sphere' ? riftPortal.radius : 0;
    nav.pos.set(Number(opts.x) || 0, Number(opts.y) || 0, surface + Number(distance))
      .applyQuaternion(riftOrientation).add(riftEntranceUniv);
    if (opts.yaw || opts.pitch || opts.roll) {
      nav.quat.copy(riftOrientation).multiply(_q.setFromEuler(
        new THREE.Euler(Number(opts.pitch) || 0, Number(opts.yaw) || 0, Number(opts.roll) || 0, 'YXZ'),
      ));
    }
    nav.vel.set(0, 0, 0);
    return true;
  },
  cancelRift() {
    return cancelRiftRoute();
  },
  setPulse(active) {
    return !!active && triggerPulse();
  },
  // Visual lab: freeze the transit look at one timeline instant without
  // moving the ship (fixed-camera captures of every phase).
  holdTransit(kind = 'warp', t = 0, distance = 5e12) {
    if (!['pulse', 'warp'].includes(kind)) return false;
    transitHold = { kind, t: Number(t), plan: warpPlan(typeof distance === 'number' ? distance : 5e12),
      pulse: typeof distance === 'object' ? distance : {} };
    return { kind, t: transitHold.t, total: kind === 'pulse' ? PULSE_TIMING.total : transitHold.plan.total,
      plan: kind === 'warp' ? { ...transitHold.plan } : null };
  },
  releaseTransit() {
    transitHold = null;
    return true;
  },
  fireWeapon() {
    if (state !== 'space') return false;
    spaceCtl.firePressed = true;
    return true;
  },
  surfaceWeapon(index) {
    surfaceWeapons.take(Number(index));
    return true;
  },
  surfaceReload: () => surfaceWeapons.reload(),
  throwGrenade: () => surfaceGameplay.throwGrenade({
    planet: walkCtl.planet || nearest,
    navPos: nav.pos,
    eyeWorld: camera.getWorldPosition(new THREE.Vector3()),
    dirWorld: camera.getWorldDirection(new THREE.Vector3()),
    playerVelLocal: walkCtl.hSpeed,
  }),
  spawnCombatEncounter: (opts = {}) => surfaceGameplay.spawnCombatEncounter({
    planet: walkCtl.planet || nearest,
    playerLocal: walkCtl.posLocal,
    ...opts,
  }),
  surfaceGameplayState: () => surfaceGameplay.stats(),
  surfaceWeaponState: () => {
    const activeModel = surfaceWeapons.ensureModel(surfaceWeapons.index);
    return {
      index: surfaceWeapons.index,
      weaponId: SURFACE_WEAPONS[surfaceWeapons.index].id,
      weaponName: SURFACE_WEAPONS[surfaceWeapons.index].name,
      weaponCount: SURFACE_WEAPONS.length,
      ammo: activeModel.ammo,
      rendered: surfaceWeapons.rig.visible
        && activeModel.group.visible
        && foregroundPass.enabled,
      assetLoaded: true,
      reloading: surfaceWeapons.reloadT > 0,
      reloadProgress: surfaceWeapons.reloadDuration > 0
        ? 1 - surfaceWeapons.reloadT / surfaceWeapons.reloadDuration : 0,
      magazine: activeModel.magazine?.position.toArray() || null,
      ads: surfaceWeapons.ads,
      equip: activeModel.viewmodel.equipState(),
      stance: walkCtl.stance,
      crouching: walkCtl.crouching,
      sliding: walkCtl.sliding,
      grenades: surfaceGameplay.grenadeCount,
      scopeEyeBox: activeModel.opticGlass?.material?.uniforms?.eyeBox?.value ?? null,
    };
  },
  async surfaceScopeSample() {
    if (!SURFACE_WEAPONS[surfaceWeapons.index].hasScope) return null;
    const size = 32;
    const pixels = await renderer.readRenderTargetPixelsAsync(
      surfaceWeapons.scopeTarget,
      (surfaceWeapons.scopeTarget.width - size) / 2,
      (surfaceWeapons.scopeTarget.height - size) / 2,
      size,
      size,
    );
    let luminance = 0;
    let litPixels = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const [r, g, b] = [0, 1, 2].map((k) => 255 * THREE.DataUtils.fromHalfFloat(pixels[i + k]));
      const value = r * 0.2126 + g * 0.7152 + b * 0.0722;
      luminance += value;
      if (value > 4) litPixels++;
    }
    return { luminance: luminance / (size * size), litPixels, totalPixels: size * size };
  },
  // seam accounting: unmorphed LOD level changes with their apparent size
  lod: () => ({ ...lodStats }),
  lodReset: () => { lodStatsReset(); return true; },
  shipVisible(v) { ship.debugHidden = !v; ship.group.visible = v; return true; },
  photo: {
    open: () => enterPhotoMode(),
    close: () => exitPhotoMode(),
    state: () => photoMode.debugState(),
    set: (patch) => { photoMode.setSettings(patch); return photoMode.debugState(); },
    input: (patch) => { photoMode.debugInput(patch); return photoMode.debugState(); },
    look: (dx, dy) => { photoMode.rig.look(dx, dy, window.innerHeight); return photoMode.debugState(); },
    toggleUi: (force = null) => { photoMode.toggleUiHidden(force); return photoMode.debugState(); },
    async capture(opts = {}) {
      const res = await photoMode.requestCapture({ download: false, ...opts });
      const bmp = await createImageBitmap(res.blob);
      const c = document.createElement('canvas');
      c.width = bmp.width;
      c.height = bmp.height;
      const ctx = c.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      bmp.close?.();
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      let sum = 0;
      let count = 0;
      const step = Math.max(1, Math.floor((c.width * c.height) / 4096));
      for (let i = 0; i < data.length; i += 4 * step) {
        sum += (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
        count++;
      }
      return {
        width: res.width,
        height: res.height,
        fileName: res.fileName,
        size: res.blob.size,
        meanLuma: count > 0 ? sum / count : 0,
      };
    },
  },
  // internals, for the headless diagnosis harness
  // Every call main.js made on a not-yet-migrated WebGPU pass stand-in.
  // Which loading-mask gate is still closed (boot diagnosis on new backends).
  startupGates() {
    return {
      frameNo, surfacePipelinesReady, surfaceBootstrapPending, postPipelinesWarmPending,
      weaponPipelinesWarmPending, walkGameplayWarmPending, shipPipelinesWarmed,
      heroLoadSettled: ship.heroLoadSettled, terrainReady: startupTerrainReady(),
      systemBuilt: Boolean(universe.system?.built), pendingChunks: pendingChunks(), loadingCleared,
    };
  },
  /** Load a fine prop from assets/props/halcyon/ into the cabin (ship space, metres). */
  placeCabinProp(name, options = {}) {
    return loadCabinProp(ship, name, options).then((object) => object && {
      name: object.name, ...object.userData.cabinProp,
    });
  },
  webgpuInert() {
    return { passes: Object.fromEntries([...inertPassLog].sort((a, b) => b[1] - a[1])), materials: unmigratedReport() };
  },
  // Authored ports of the current system. `current` is the one the player is in or nearest to.
  ports() {
    const current = currentPort();
    return (universe.system?.ports || []).map(port => ({
      ...port.site, bay: port.bay.id, body: port.planet?.name || null,
      opening: port === universe.system.homePort, current: port === current,
      range: port.posUniv.distanceTo(nav.pos), loaded: Boolean(port.structure), hangar: Boolean(port.hall),
    }));
  },
  // The live port object for a site id or alias, or the current one.
  port: (id = null) => (id ? findPort(universe.system?.ports, id) : currentPort()),
  get _internals() {
    return { cannon, ringEncounter, shipLights, spacewalk, photoMode, photoBody: photoEntry?.body ?? null,
      worldPlaces,
      worldSights,
      farshore,
      fleet,
      worldCharts,
      arrival,
      fieldCamera,
      surveyor,
      departure,
      opening,
      glassRain,
      universe,
      nodePipeline,
      portalView,
      riftPortal,
      scene,
      renderer,
      nav,
      camera,
      ship,
      shipView,
      sceneRadiance,
      spaceCtl,
      starMap,
      riftPreviewSystem,
      walkCtl,
      weatherEffects,
      underwaterEffects,
      audio,
      surveyUnits,
      surfaceGameplay,
      surfaceWeapons,
      skydiveCtl,
      skydiveViewCamera,
    };
  },
};

// Reproducible visual-QA poses. These are opt-in URL states and never alter
// the normal campaign start.
if (qs.get('scene') === 'walk') {
  window.NMS.land(Number(qs.get('planet') || 0), Number(qs.get('yaw') || 0), qs.get('bias') || 'meadow');
  if (qs.get('face') === 'ship') window.NMS.faceShip();
}

// &port=<site id or alias> selects the port for both station scenes.
if (DEV_SERVER && qs.get('scene') === 'hangar') {
  const port=(qs.has('port') && findPort(universe.system.ports,qs.get('port'))) || universe.system.homePort;
  await port.prepare();
  if (port.hall && port.structure) { startDeparture(port); void openHome(port); }
}
// &fresh=1: as on the first morning.
if (DEV_SERVER && qs.get('scene') === 'home') {
  const port = universe.system.homePort, first = qs.get('fresh') === '1';
  await port.prepare(); const stay = await openHome(port); startDeparture(port);
  if (stay) wakeUp(stay, first);
}
if (DEV_SERVER && qs.get('scene') === 'station') {
  const id=qs.get('port');
  const view=(eye,aim,roll,bay=null)=>window.NMS.stationView(eye,aim,roll,bay,id);
  if (qs.get('view') === 'A01') view([-34, 24, 197], [-8, 3, 0], 0, 'A01');
  else if (qs.get('view') === 'B01') view([-216, 85, 694], [0, 0, 0], 0, 'B01');
  else if (qs.get('view') === 'bay') view([-34, 24, 197], [-8, 3, 0], 0, window.NMS.port(id)?.bay.id);
  else if (qs.get('view') === 'bridge') view([2250,1080,15250],[900,100,16850],-.14);
  else if (qs.get('view') === 'arc') view([17670,5510,37440],[10560,370,33290],-.18);
  else if (qs.get('view') === 'orbit') view([62500,52100,-48700],[0,-4100,0],-.6);
  else view();
}

if (DEV_SERVER && qs.get('scene') === 'bay-approach') {
  const { coastalApproach } = await import('./coastal-approach.js');
  const course = coastalApproach(universe.system.planets[0]);
  const pose = course.pose(17000, 0, 8500, -0.54, 0);
  window.NMS.teleport(0, 0.01, pose);
  window.NMS.setLocalSunAltitude(0, 26, { azimuthHint: course.along });
  window.NMS.setContinuousAtmosphereAltitude(0, 0, pose);
}

if (DEV_SERVER && qs.get('scene') === 'river-approach' && universe.system.planets[0]?.coastalDrainage) {
  const { riverApproach } = await import('./coastal-approach.js');
  const course = riverApproach(universe.system.planets[0]);
  const pose = course.pose(-6500, 800, 5200, -0.30, 0);
  window.NMS.teleport(0, 0.01, pose);
  window.NMS.setLocalSunAltitude(0, 32, { azimuthHint: course.along });
  window.NMS.setContinuousAtmosphereAltitude(0, 0, pose);
}

// Over the grassland looking along its woodland edge. Keep the heading and
// solar phase fixed when comparing individual heights on this slope.
if (DEV_SERVER && qs.get('scene') === 'meadow-flight') {
  const pose = {
    dir: [0.728242993, -0.254944453, 0.636133217],
    forward: [-0.684938586, -0.234444805, 0.689851264],
    clearance: Math.max(1, Number(qs.get('alt') ?? 150) || 150),
    pitch: -0.49,
  };
  window.NMS.setTime(29.667732);
  window.NMS.teleport(0, 0.001, pose);
  window.NMS.setContinuousAtmosphereAltitude(0, 0, pose);
}

if (qs.get('scene') === 'lowflight') {
  window.NMS.coast(Number(qs.get('planet') || 0), Number(qs.get('alt') || 800));
}

if (qs.get('scene') === 'orbit') {
  window.NMS.teleport(Number(qs.get('planet') || 0), Number(qs.get('factor') || 0.12));
}

if (qs.get('scene') === 'surfaceflight') {
  window.NMS.land(Number(qs.get('planet') || 0), Number(qs.get('yaw') || 0), qs.get('bias') || 'meadow');
  const p = walkCtl.planet;
  if (p) {
    const up = walkCtl.posLocal.clone().normalize();
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(nav.quat)
      .applyQuaternion(p.frameOrientation.clone().invert()).projectOnPlane(up).normalize();
    walkCtl.exit();
    p.localPositionToWorld(up.clone().multiplyScalar(
      p.surfaceRadius(up) + Number(qs.get('alt') || 18)), nav.pos);
    nav.quat.copy(p.frameOrientation).multiply(horizonQuat(up, forward, new THREE.Quaternion()));
    nav.vel.set(0, 0, 0);
    setState('space');
  }
}
