// Registration point for WGSL world-material ports (Gemini batch 2,
// docs/webgpu-gemini-prompt-2.md). Each port module exports a function that
// tags a material with userData.wgslWorld (see ../wgsl-mesh.js); register it
// here under the name its source file asks for with webgpuPort('<name>').
// Imported by ../index.js, which only loads on the WebGPU backend.
// import { registerWebGPUPort } from '../../registry.js';
import { registerWebGPUPort, registerWorldProgram } from '../../registry.js';
import { portRoverSurface } from './rover-wgsl.js';
import { portRoverDust, portRoverMarker, portRoverPlume, portRoverShade } from './rover-fx-wgsl.js';
import { portStarPhotosphere, portStarProminences, portStarCorona } from './star-wgsl.js';
registerWebGPUPort('rover-surface', portRoverSurface);
registerWebGPUPort('rover-dust', portRoverDust);
registerWebGPUPort('rover-marker', portRoverMarker);
registerWebGPUPort('rover-shade', portRoverShade);
registerWebGPUPort('rover-plume', portRoverPlume);
registerWebGPUPort('star-photosphere', portStarPhotosphere);
registerWebGPUPort('star-prominences', portStarProminences);
registerWebGPUPort('star-corona', portStarCorona);
import { portStarflowStar, portStarflowBackdrop } from './starflow-wgsl.js';
registerWebGPUPort('starflow-star', portStarflowStar);
registerWebGPUPort('starflow-backdrop', portStarflowBackdrop);
import { portBlackHoleVolume } from './black-hole-volume-wgsl.js';
registerWebGPUPort('black-hole-volume', portBlackHoleVolume);
import { portGasGiantMaterial } from './gas-giant-wgsl.js';
registerWebGPUPort('gas-giant', portGasGiantMaterial);
import { portGiantVolume } from './giant-volume-wgsl.js';
registerWebGPUPort('giant-volume', portGiantVolume);
import { portAtmosphereShell } from './atmosphere-shell-wgsl.js';
registerWebGPUPort('atmosphere-shell', portAtmosphereShell);
import { portPlanetaryRing, portRingDebris, portRingDust } from './planetary-ring-wgsl.js';
registerWebGPUPort('planetary-ring', portPlanetaryRing);
registerWebGPUPort('ring-debris', portRingDebris);
registerWebGPUPort('ring-dust', portRingDust);
import { portTerrainMaterial } from './terrain-wgsl.js';
import { portBareGround } from './bare-ground-wgsl.js';
registerWebGPUPort('terrain', (material, planet) => planet?.bare ? portBareGround(material, planet) : portTerrainMaterial(material, planet));
import { portOceanMaterial } from './ocean-wgsl.js';
registerWebGPUPort('ocean', portOceanMaterial);
import { portCloudField } from './cloud-field-wgsl.js';
registerWebGPUPort('cloud-field', portCloudField);
import { portArtificialSiteMaterial } from './artificial-sites-wgsl.js';
registerWebGPUPort('artificial-site-pbr', portArtificialSiteMaterial);
import { portShipBarrier } from './ship-fx-wgsl.js';
registerWebGPUPort('ship-barrier', portShipBarrier);
import { portFlightFlow } from './flight-flow-wgsl.js';
registerWebGPUPort('flight-flow', portFlightFlow);
import { portVoyageClouds, portVoyageLines, portVoyageStars, portVoyageVeil, portVoyageWake } from './voyage-wgsl.js';
registerWebGPUPort('voyage-wake', portVoyageWake);
registerWebGPUPort('voyage-lines', portVoyageLines);
registerWebGPUPort('voyage-veil', portVoyageVeil);
registerWebGPUPort('voyage-stars', portVoyageStars);
registerWebGPUPort('voyage-clouds', portVoyageClouds);
import { portShipExhaust } from './ship-exhaust-wgsl.js';
registerWebGPUPort('ship-exhaust', portShipExhaust);
import { portLandingWash, portLandingBits, portLiftJets } from './landing-wash-wgsl.js';
registerWebGPUPort('landing-wash', portLandingWash);
import { portWaterfall, portFallMist } from './waterfall-wgsl.js';
import { portFumes } from './fumes-wgsl.js';
registerWebGPUPort('waterfall', portWaterfall);
registerWebGPUPort('fall-mist', portFallMist);
import { portDustDevil } from './dust-devil-wgsl.js';
registerWebGPUPort('dust-devil', portDustDevil);
registerWebGPUPort('fumes', portFumes);
registerWebGPUPort('landing-bits', portLandingBits);
registerWebGPUPort('lift-jets', portLiftJets);
import { portShipGlass } from './ship-glass-wgsl.js';
registerWebGPUPort('ship-glass', portShipGlass);
import { portGlassDrops, portGlassMist } from './glass-rain-wgsl.js';
registerWebGPUPort('glass-drops', portGlassDrops);
registerWebGPUPort('glass-mist', portGlassMist);
import { portShipScreen } from './ship-screen-wgsl.js';
registerWebGPUPort('ship-screen', portShipScreen);
import { portSurfaceFx } from './surface-fx-wgsl.js';
registerWebGPUPort('surface-fx', portSurfaceFx);
import { portSkyDome } from './sky-dome-wgsl.js';
registerWebGPUPort('sky-dome', portSkyDome);
import { portRainDrops, portRainSplashes } from './rain-wgsl.js';
registerWebGPUPort('rain-drops', portRainDrops);
registerWebGPUPort('rain-splashes', portRainSplashes);
import { portDestructibleGlass } from './destructible-glass-wgsl.js';
registerWebGPUPort('destructible-glass', portDestructibleGlass);
import { portSurfaceMaterial } from './surface-material-wgsl.js';
registerWebGPUPort('surface-material', portSurfaceMaterial);
import { createSurfaceBake } from '../../bake/surface-bake.js';
registerWebGPUPort('surface-bake', createSurfaceBake);
import { portFurnitureSurface, portFurnitureFoliage, portFurnitureCrystal } from './furniture-wgsl.js';
registerWebGPUPort('furniture-surface', portFurnitureSurface);
registerWebGPUPort('furniture-foliage', portFurnitureFoliage);
registerWebGPUPort('furniture-crystal', portFurnitureCrystal);
import { portFurnitureLeaf } from './furniture-leaf-wgsl.js';
registerWorldProgram('gh-leaf-atlas', portFurnitureLeaf);
import {
  portPac9Detail,
  portPac9RedDot,
  portViewmodelMuzzleFlash,
  portViewmodelDetail,
  portViewmodelOpticLens,
  portViewmodelScopeDisplay,
  portViewmodelTacticalLaser,
} from './viewmodel-wgsl.js';
registerWebGPUPort('viewmodel-pac9-detail', portPac9Detail);
registerWebGPUPort('viewmodel-pac9-reddot', portPac9RedDot);
registerWebGPUPort('viewmodel-muzzle-flash', portViewmodelMuzzleFlash);
registerWebGPUPort('viewmodel-detail', portViewmodelDetail);
registerWebGPUPort('viewmodel-optic-lens', portViewmodelOpticLens);
registerWebGPUPort('viewmodel-scope-display', portViewmodelScopeDisplay);
registerWebGPUPort('viewmodel-tactical-laser', portViewmodelTacticalLaser);
import { portWeaponFinish, portWeaponLens, portWeaponHeat } from './weapons-engine-wgsl.js';
registerWebGPUPort('weapon-finish', portWeaponFinish);
registerWebGPUPort('weapon-lens', portWeaponLens);
registerWebGPUPort('weapon-heat', portWeaponHeat);
import { portFarFlora } from './farflora-wgsl.js';
registerWebGPUPort('farflora', portFarFlora, { bindingScope: 'pass' });
import { portPlantVoxels } from './plant-voxels-wgsl.js';
registerWebGPUPort('plant-voxels', portPlantVoxels, { bindingScope: 'pass' });
import { portPlantShade } from './plant-shade-wgsl.js';
registerWebGPUPort('plant-shade', portPlantShade, { bindingScope: 'pass' });
import { portUnderwaterShaft, portUnderwaterSnow, portUnderwaterSpray } from './underwater-wgsl.js';
registerWebGPUPort('underwater-shaft', portUnderwaterShaft);
registerWebGPUPort('underwater-snow', portUnderwaterSnow);
registerWebGPUPort('underwater-spray', portUnderwaterSpray);
import { portSkydiveRig } from './skydive-rig-wgsl.js';
registerWebGPUPort('skydive-rig', portSkydiveRig);
import { portRobotCone } from './robots-wgsl.js';
registerWebGPUPort('robot-cone', portRobotCone);
import { portExplorerSuit } from './explorer-suit-wgsl.js';
registerWebGPUPort('explorer-suit', portExplorerSuit);
import { portOperatorBody, portK9Main, portK9Fx } from './k9-body-wgsl.js';
registerWebGPUPort('k9-operator-body', portOperatorBody);
registerWebGPUPort('k9-main', portK9Main);
registerWebGPUPort('k9-fx', portK9Fx);
import { portScatter } from './scatter-wgsl.js';
registerWebGPUPort('scatter', portScatter, { bindingScope: 'pass' });
import { portRockMaterial } from './rock-wgsl.js';
registerWebGPUPort('rock', portRockMaterial);
import { portShoreMaterial } from './shore-wgsl.js';
registerWebGPUPort('shore', portShoreMaterial);
import { portShipSurface } from './ship-surface-wgsl.js';
registerWebGPUPort('ship-surface', portShipSurface);
