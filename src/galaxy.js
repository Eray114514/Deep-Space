// The universe: a finite catalogue of 1,024 reachable star systems. Only the
// current system is fully instantiated (sun + planets + moons); the catalogue
// keeps every destination stable without manufacturing new stars beyond the
// authored galactic boundary.

import * as THREE from 'three';
import { makeRng } from './rng.js';
import { clamp } from './noise.js';
import { weatherHoursAt } from './world-clock.js';
import { Planet } from './planet.js';
import { landformReady, landformSpec, requestLandform } from './landform/world.js';
import { GasGiant } from './gas-giant.js';
import { BlackHole } from './black-hole.js';
import { createStarVisual } from './star.js';
import { BodyFrame, generateStellarSpec, generateSystemSpec, orbitalPosition, orbitalVelocity, orientationAt as bodyOrientationAt, seenStarRadius } from './astronomy.js';
import { buildGalaxyBackdrop, CELL, flightCatalog, GalaxyCatalog, HOME_SYSTEM_ID, SYSTEM_ENTRY } from './galaxy-layout.js';
import { buildCivilizationSites, civilizationSitesForSystem } from './civilization.js';
import { ArtificialHabitat, createCivilizationVisual, disposeCivilizationVisual } from './artificial-sites.js';
import { portEntriesFor } from './station/registry.js';
import { applySystemBodyTuning, getGalaxyConfig } from './world-config.js';
import { lightFadeEnd, DISK_FADE_WIDTH, LIGHT_FADE_WIDTH, inBodyEncounter } from './universe-scale.js';
import { adaptedStellarRgb, buildStellarLightField, moveStellarLightField, referenceStellarTemperature } from './stellar-radiometry.js';
import { SpaceRadiance } from './space-radiance.js';
import { GalacticSky, skyTransmission } from './galactic-sky.js';
import { buildStarflowGeometry, makeStarflowBackdropMaterial, makeStarflowStarMaterial } from './starflow.js';
import { webgpuPort } from './webgpu/registry.js';

export { CELL } from './galaxy-layout.js';

// seamless interstellar flight: approaching a star instantiates its system
// while its planets are still sub-pixel; the system you leave lingers until
// it is genuinely out of sight
const CANDIDATE_STEP = 2e9;
// the scale the shells round distant bodies are made with (atmosphere-webgl.js)
const SHELL_RADIANCE = 3.2;

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _extC = new THREE.Color();

// Every star in the sky is a real lattice star, drawn through starflow.js so
// a pulse or a warp streaks the actual sky instead of a screen overlay.

function glowTexture(size = 128, inner = 0.0, tight = false) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, size * 0.02, size / 2, size / 2, size / 2);
  if (tight) {
    // a compact corona: bright core, C1-smooth Gaussian tail to zero so close
    // system stars never exhibit a Mach-band circular edge against deep space
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.12, 'rgba(255,255,255,0.58)');
    g.addColorStop(0.32, 'rgba(255,255,255,0.14)');
    g.addColorStop(0.58, 'rgba(255,255,255,0.028)');
    g.addColorStop(0.80, 'rgba(255,255,255,0.004)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
  } else {
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.18, 'rgba(255,255,255,0.85)');
    g.addColorStop(0.5, `rgba(255,255,255,${0.18 + inner})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// cloudy blotch texture: dozens of soft blobs accumulated, then masked so
// the rim fades out — reads as nebula gas / a galaxy streak instead of the
// perfect-circle lens halo a plain radial gradient produces
function cloudTexture(rand, size = 256, band = false) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = band ? size / 2 : size;
  const H = canvas.height;
  const ctx = canvas.getContext('2d');
  const blobs = band ? 110 : 55;
  for (let i = 0; i < blobs; i++) {
    const bx = rand() * size;
    const by = band ? H * (0.5 + (rand() - 0.5) * 0.6) : rand() * H;
    const br = (band ? 0.04 + rand() * 0.1 : 0.06 + rand() * 0.15) * size;
    const g = ctx.createRadialGradient(bx, by, 0, bx, by, br);
    g.addColorStop(0, `rgba(255,255,255,${0.05 + rand() * 0.1})`);
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, H);
  }
  ctx.globalCompositeOperation = 'destination-in';
  if (band) {
    let g = ctx.createLinearGradient(0, 0, 0, H);      // soft vertical profile
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.5, 'rgba(0,0,0,1)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, H);
    g = ctx.createLinearGradient(0, 0, size, 0);       // ends fade → segments blend
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.25, 'rgba(0,0,0,1)');
    g.addColorStop(0.75, 'rgba(0,0,0,1)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, H);
  } else {
    const g = ctx.createRadialGradient(size / 2, H / 2, size * 0.08, size / 2, H / 2, size * 0.5);
    g.addColorStop(0, 'rgba(0,0,0,1)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, H);
  }
  return new THREE.CanvasTexture(canvas);
}

export class Universe {
  constructor(seedStr, scene, {
    galaxyId = 'milky-way', bodyTuning = null, blackHoleSystem = null,
    renderer = null, spaceRadianceResolution = 1024,
    deferSecondaryHomeBodies = false, initialHomeBodies = 1,
  } = {}) {
    this.seed = seedStr;
    this.galaxyId = galaxyId;
    this.bodyTuning = bodyTuning;
    this.blackHoleSystem = blackHoleSystem;
    this.scene = scene;
    this.group = new THREE.Group();           // current system lives here
    this.group.name = 'universe';
    this.group.userData.hasWorldLayerChildren = true;
    scene.add(this.group);

    this.glowTex = glowTexture();
    this.glowTexTight = glowTexture(128, 0, true);
    this.spaceRadiance = renderer ? new SpaceRadiance(renderer, seedStr, {
      width: spaceRadianceResolution,
    }) : null;
    if (this.spaceRadiance) scene.add(this.spaceRadiance.mesh);
    this.buildSkybox();

    this.nearStarsMesh = null;
    this.nearStarsList = [];
    this.candidates = [];              // stars close enough to fly to manually
    this.lastStarRebuild = new THREE.Vector3(Infinity, 0, 0);
    this.camPos = new THREE.Vector3();
    this.timeHours = 0;
    const seedCatalog = new GalaxyCatalog(seedStr);
    this.civilizationSites = buildCivilizationSites(seedStr, seedCatalog);
    this.catalog = flightCatalog(seedCatalog);
    const civilizationBySystem = new Map(this.civilizationSites.map((site) => [site.systemId, site]));
    for (const record of this.catalog.allSystems()) {
      record.civilizationTag = civilizationBySystem.get(record.id)?.type || null;
    }
    this.catalogStars = this.catalog.allSystems().map((record) => this.starFromRecord(record));
    this.catalogStarById = new Map(this.catalogStars.map((star) => [star.id, star]));
    this.buildFiniteBackdrop();

    this.specialDestinations = blackHoleSystem ? [{
      ...blackHoleSystem,
      kind: 'blackHole',
      pos: new THREE.Vector3(
        blackHoleSystem.positionCells[0] * CELL,
        blackHoleSystem.positionCells[1] * CELL,
        blackHoleSystem.positionCells[2] * CELL,
      ),
      color: new THREE.Color(0xffa45f),
      radius: 1.45e7,
    }] : [];

    this.homeStar = this.catalogStarById.get(HOME_SYSTEM_ID);
    this.catalogBackdrop = this.backdropMesh.geometry;
    const published = getGalaxyConfig();
    if (this.spaceRadiance && galaxyId === published.id && seedStr === published.seed) {
      const limit = spaceRadianceResolution <= 512 ? 4096 : 8192;
      this.galacticSky = new GalacticSky(this.catalog, Math.min(renderer.capabilities.maxTextureSize, limit));
    }
    this.system = null;
    this.fadingSystem = null;          // the system being left behind
    // Initial home-system bodies materialize behind the loading screen; keeping
    // fadeInPlanets false avoids compiling throwaway transparent terrain shaders.
    this.setSystem(this.homeStar, deferSecondaryHomeBodies, { fadeInPlanets: false });
    this.initialHomeBodies = deferSecondaryHomeBodies ? Math.max(1, Number(initialHomeBodies) || 1) : 0;
  }

  // The first bodies of the home system, once the land they stand on is solved.
  async buildHome({ deferRoots = false } = {}) {
    const system = this.system;
    await system.landSolved(deferRoots ? this.initialHomeBodies : undefined);
    while (!system.built && system.planets.length < this.initialHomeBodies) system.buildNext({ deferRoots });
  }

  // all live planets (current system + the one fading behind us)
  planets() {
    return this.fadingSystem
      ? this.system.planets.concat(this.fadingSystem.planets)
      : this.system.planets;
  }

  starFromRecord(record) {
    const pos = new THREE.Vector3(
      record.positionCells[0] * CELL,
      record.positionCells[1] * CELL,
      record.positionCells[2] * CELL,
    );
    const stellar = generateStellarSpec(this.seed, record);
    const primary = stellar.stars[0];
    return {
      ...record,
      pos,
      color: new THREE.Color(primary.color),
      radius: primary.radiusRender,
    };
  }

  starById(id) { return this.catalogStarById.get(id) || null; }
  allStars() { return this.catalogStars; }

  buildFiniteBackdrop() {
    const cellPositions = buildGalaxyBackdrop(this.seed, 20000, this.catalog.allSystems());
    // The projected disc can be nearly edge-on. Keep a sparse, fixed sky of
    // unresolved stars outside it, visible before, during and after a fold.
    const finite = cellPositions.length / 3;
    const count = finite + 4200;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const distant = new Float32Array(count);
    const sizes = new Float32Array(count);
    const alphas = new Float32Array(count);
    const rand = makeRng(`${this.seed}:space-backdrop:v1`);
    const tint = new THREE.Color();
    for (let i = 0; i < finite; i++) {
      positions[i * 3] = cellPositions[i * 3] * CELL;
      positions[i * 3 + 1] = cellPositions[i * 3 + 1] * CELL;
      positions[i * 3 + 2] = cellPositions[i * 3 + 2] * CELL;
      const warm = rand();
      tint.setHSL(warm < 0.72 ? 0.58 + rand() * 0.08 : 0.04 + rand() * 0.08,
        0.18 + rand() * 0.38, 0.62 + rand() * 0.32);
      colors[i * 3] = tint.r;
      colors[i * 3 + 1] = tint.g;
      colors[i * 3 + 2] = tint.b;
      sizes[i] = rand() < 0.94 ? 1 : 1.45 + rand() * 0.8;
      alphas[i] = 0.26 + Math.pow(rand(), 2.4) * 0.68;
    }
    const halo = makeRng(`${this.seed}:stellar-halo:v1`);
    for (let i = finite; i < count; i++) {
      const z = 2 * halo() - 1, az = 2 * Math.PI * halo(), r = Math.sqrt(1 - z * z);
      const magnitude = Math.pow(halo(), 3);
      positions.set([r * Math.cos(az), r * Math.sin(az), z], i * 3);
      distant[i] = 1;
      tint.setHSL(halo() < .78 ? .59 + .055 * halo() : .085, .32 + .3 * halo(), .72 + .24 * halo());
      tint.toArray(colors, i * 3);
      sizes[i] = 1.12 + 1.65 * magnitude;
      alphas[i] = .25 + .75 * magnitude;
    }
    const geometry = buildStarflowGeometry(positions, {
      aDistant: { array: distant, itemSize: 1 },
      aColor: { array: colors, itemSize: 3 },
      aSize: { array: sizes, itemSize: 1 },
      aAlpha: { array: alphas, itemSize: 1 },
    });
    this.backdropMaterial = makeStarflowBackdropMaterial();
    webgpuPort('starflow-backdrop')?.(this.backdropMaterial);
    this.backdropMesh = new THREE.Mesh(geometry, this.backdropMaterial);
    this.backdropMesh.frustumCulled = false;
    this.backdropMesh.renderOrder = -10;
    this.scene.add(this.backdropMesh);
  }

  buildSkybox() {
    const rand = makeRng(this.seed + ':skybox');
    // nebulae: big soft additive sprites at infinity (purely scenery — unlike
    // the stars, which are all real places)
    this.nebulas = new THREE.Group();
    const nCount = 4 + ((rand() * 3) | 0);
    for (let i = 0; i < nCount; i++) {
      // Restrained deep-sky nebulae: subtle whispers of cosmic color rather than
      // grey haze covering the black void.
      const mat = new THREE.SpriteMaterial({
        map: cloudTexture(rand), transparent: true, opacity: 0.012 + rand() * 0.014,
        color: new THREE.Color().setHSL(rand(), 0.62, 0.36),
        rotation: rand() * Math.PI * 2,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
      });
      webgpuPort('sprite-material')?.(mat);
      const spr = new THREE.Sprite(mat);
      _v.set(rand() * 2 - 1, (rand() * 2 - 1) * 0.5, rand() * 2 - 1).normalize().multiplyScalar(1.8e9);
      spr.position.copy(_v);
      const s = (0.9 + rand() * 1.4) * 5.2e8;
      spr.scale.set(s, s * (0.55 + rand() * 0.45), 1);   // gas clouds aren't round
      this.nebulas.add(spr);
    }
    // Delicate galactic dust glow complementing SpaceRadiance without fogging space.
    const bandTex = cloudTexture(rand, 256, true);
    const bandTilt = new THREE.Quaternion().setFromEuler(
      new THREE.Euler((rand() - 0.5) * 0.35, 0, (rand() - 0.5) * 0.35));
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(1.5e9, 3.0e8),
        new THREE.MeshBasicMaterial({
          map: bandTex, transparent: true, opacity: 0.008 + rand() * 0.008,
          color: new THREE.Color().setHSL(0.08 + rand() * 0.5, 0.28, 0.54),
          blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
          side: THREE.DoubleSide,
        }),
      );
      mesh.position.set(Math.cos(a) * 2.2e9, (rand() - 0.5) * 6e7, Math.sin(a) * 2.2e9)
        .applyQuaternion(bandTilt);
      mesh.lookAt(0, 0, 0);
      webgpuPort('basic-material')?.(mesh.material);
      this.nebulas.add(mesh);
    }
    this.nebulas.renderOrder = -9;
    this.scene.add(this.nebulas);
  }

  // deferred=true: the sun appears now, planets materialize one per
  // buildNext() call — spreads the cost over warp/approach frames
  setSystem(star, deferred = false, { fadeInPlanets = deferred, deferRoots = false } = {}) {
    // returning to the system we were just leaving? promote it back
    if (this.fadingSystem && this.fadingSystem.star.id === star.id) {
      const f = this.fadingSystem;
      this.fadingSystem = this.system;
      this.system = f;
      this.rebuildNearStars(star.pos);
      if (this.onSystemChange) this.onSystemChange(this.system);
      return this.system;
    }
    if (this.system) {
      this.disposeFading();
      if (this.camPos.distanceTo(this.system.star.pos) < this.system.fadeEnd) {
        this.fadingSystem = this.system;     // still visible behind us
      } else {
        this.system.dispose();
      }
    }
    this.system = new StarSystem(this, star, { deferred, fadeInPlanets, deferRoots, timeHours: this.timeHours });
    this.rebuildNearStars(star.pos);
    if (this.onSystemChange) this.onSystemChange(this.system);
    return this.system;
  }

  // Promote a system that was already built for a spatial-window preview.
  // Reusing the same scene graph keeps the destination planet's scale, LOD
  // and ephemeris continuous across the threshold instead of destroying it
  // and briefly showing an empty deferred system after traversal.
  adoptSystem(prepared) {
    if (!prepared || prepared.universe !== this) throw new Error('Cannot adopt a foreign star system');
    if (prepared === this.system) return prepared;
    if (this.system) {
      this.disposeFading();
      this.fadingSystem = this.system;
    }
    this.system = prepared;
    this.rebuildNearStars(prepared.star.pos);
    if (this.onSystemChange) this.onSystemChange(prepared);
    return prepared;
  }

  disposeFading() {
    if (!this.fadingSystem) return;
    if (this.onBeforeSystemDispose && this.onBeforeSystemDispose(this.fadingSystem) === false) return;
    this.fadingSystem.dispose();
    this.fadingSystem = null;
  }

  // Gather the finite catalogue. At 1,024 points it is cheaper and more stable
  // to keep the whole barred spiral visible than to rebuild a moving lattice.
  refreshCandidates(camPos) {
    this.lastStarRebuild.copy(camPos);
    // Include the entire next step, even on an oblique approach.
    this.candidates = this.nearStarsList.filter(s =>
      s.pos.distanceToSquared(camPos) <= (SYSTEM_ENTRY + CANDIDATE_STEP) ** 2);
  }

  rebuildNearStars(camPos) {
    const list = this.catalogStars.filter((star) => star.id !== this.system.star.id);
    for (const destination of this.specialDestinations) {
      if (destination.id !== this.system.star.id && !list.some((star) => star.id === destination.id)) {
        list.push(destination);
      }
    }
    this.nearStarsList = list;
    this.refreshCandidates(camPos);

    if (this.nearStarsMesh) {
      this.scene.remove(this.nearStarsMesh);
      this.nearStarsMesh.geometry.dispose();
    }
    const pos = new Float32Array(list.length * 3);
    const col = new Float32Array(list.length * 3);
    const siz = new Float32Array(list.length);
    list.forEach((s, i) => {
      pos[i * 3] = s.pos.x; pos[i * 3 + 1] = s.pos.y; pos[i * 3 + 2] = s.pos.z;
      col[i * 3] = s.color.r; col[i * 3 + 1] = s.color.g; col[i * 3 + 2] = s.color.b;
      siz[i] = s.radius / 6e6;           // true stellar radius scale
    });
    const geo = buildStarflowGeometry(pos, {
      aColor: { array: col, itemSize: 3 },
      aSize: { array: siz, itemSize: 1 },
    });
    if (!this.starMaterial) this.starMaterial = makeStarflowStarMaterial();
    webgpuPort('starflow-star')?.(this.starMaterial);
    this.nearStarsMesh = new THREE.Mesh(geo, this.starMaterial);
    this.nearStarsMesh.frustumCulled = false;
    this.nearStarsMesh.renderOrder = -8;
    this.scene.add(this.nearStarsMesh);
  }

  // ray pick a distant star (by angular proximity; near bright stars are
  // forgiving targets, far pinpricks demand more precision)
  pickStar(origin, dir) {
    let best = null, bestAng = Infinity;
    for (const s of this.nearStarsList) {
      _v.copy(s.pos).sub(origin);
      const dist = _v.length();
      if (dist < 4e8) continue;
      const ang = _v.normalize().angleTo(dir);
      const limit = dist < 3e10 ? 0.018 : 0.008;
      if (ang < limit && ang < bestAng) { bestAng = ang; best = s; }
    }
    return best;
  }

  update(camPos, allowSwap = false, timeHours = this.timeHours) {
    this.timeHours = timeHours;
    this.camPos.copy(camPos);
    this.system?.updateCelestial(timeHours);
    this.fadingSystem?.updateCelestial(timeHours);
    if (camPos.distanceToSquared(this.lastStarRebuild) > CANDIDATE_STEP ** 2) {
      this.refreshCandidates(camPos);
    }
    // the system behind us slips out of range
    if (this.fadingSystem && camPos.distanceTo(this.fadingSystem.star.pos) > this.fadingSystem.fadeEnd) {
      this.disposeFading();
    }
    // flying up to a dot makes it a real place: nearest star wins the camera
    if (allowSwap) {
      let best = null, bestD = Infinity;
      for (const s of this.candidates) {
        const d = camPos.distanceTo(s.pos);
        if (d < bestD) { bestD = d; best = s; }
      }
      if (best && best.id !== this.system.star.id && bestD < SYSTEM_ENTRY
          && !inBodyEncounter(this.system, camPos)) {
        this.setSystem(best, true);
      }
    }
  }

  // camera-relative placement: camera sits at scene origin, the universe moves.
  // With deferPorts the caller places every port itself, once its lens is final.
  relativizeSystem(sys, camPos, deferPorts = false) {
    const d = camPos.distanceTo(sys.star.pos);
    const tg = clamp((sys.fadeEnd - DISK_FADE_WIDTH - d) / DISK_FADE_WIDTH, 0, 1);
    const fade = tg * tg * (3 - 2 * tg);
    const nowSec = performance.now() * 0.001;
    const stellarField = sys.stellarLightFieldFrom(camPos);
    const totalLuminosity = sys.starViews.reduce(
      (sum, view) => sum + view.spec.luminositySolar, 0);
    const starFade = clamp((sys.fadeEnd - d) / LIGHT_FADE_WIDTH, 0, 1);
    const systemIntensity = 3.2 * clamp(Math.sqrt(totalLuminosity), 0.7, 2.2) * starFade;
    for (let index = 0; index < sys.starViews.length; index++) {
      const starView = sys.starViews[index];
      starView.group.position.copy(starView.positionUniv).sub(camPos);
      starView.light.position.copy(starView.group.position);
      starView.light.intensity = systemIntensity
        * (stellarField.sources[index]?.irradianceFraction || 0);
      starView.update(nowSec, fade, starView.eclipseVis ?? 1, this.pixelAngle);
    }
    for (const p of [...sys.planets, ...sys.compactObjects]) {
      p.starFade = starFade;
      p.group.position.copy(p.posUniv).sub(camPos);
      p.updateVisual?.(nowSec);
    }
    for (const site of sys.artificialSites || []) {
      if (typeof site.place === 'function') {
        if (!deferPorts) site.place(camPos, sys.starViews);
      } else if (!site.parentBody) site.group.position.copy(site.posUniv).sub(camPos);
    }
  }

  updateRelative(camPos, deferPorts = false) {
    this.relativizeSystem(this.system, camPos, deferPorts);
    if (this.fadingSystem) this.relativizeSystem(this.fadingSystem, camPos);
    if (this.nearStarsMesh) this.nearStarsMesh.position.copy(camPos).negate();
    if (this.backdropMesh) this.backdropMesh.position.copy(camPos).negate();
    // nebula/band opacity = star dimming × (for the band PLANES) an edge-on
    // fade — an additive plane viewed edge-on concentrates into a hard
    // bright line slicing the sky
    const dim = 1 - (this._starDim || 0);
    if (!this.nebulas.visible) return;
    for (const n of this.nebulas.children) {
      if (n.userData.baseOp === undefined) n.userData.baseOp = n.material.opacity;
      let k = 1;
      if (n.isMesh) {
        _v.copy(n.position).sub(camPos).normalize();
        _v2.set(0, 0, 1).applyQuaternion(n.quaternion);
        const face = Math.abs(_v.dot(_v2));
        k = face * face;
      }
      n.material.opacity = n.userData.baseOp * k * dim;
    }
  }

  // x: 0 in space → 1 with the sun on the horizon seen through atmosphere.
  // Extinction pulls the HDR disc under the bloom threshold and reddens it —
  // a horizon sun is an ember, not a flashbulb.
  setSunExtinction(x) {
    if (this.system) this.system.setSunExtinction(x);
    if (this.fadingSystem) this.fadingSystem.setSunExtinction(0);
  }

  setStarDimming(f, within = null) {
    // f: 0 in deep space -> 1 inside a bright daytime atmosphere
    // (nebula/band opacity is applied per-frame in updateRelative)
    // The air of a moon that stands near the sun glows all the way round it. By day
    // our own sky outshines that: it drew a thin ring there, like a bubble.
    for (const p of this.system?.planets || []) {
      const radiance = (p.atmoUniforms || p.atmoMesh?.material.uniforms)?.uRadianceScale;
      if (radiance) radiance.value = SHELL_RADIANCE * (p === within ? 1 : 1 - 0.88 * f);
    }
    if (this.starMaterial) this.starMaterial.uniforms.uDim.value = f;
    if (this.backdropMaterial) this.backdropMaterial.uniforms.uDim.value = f;
    this.spaceRadiance?.setDimming(f);
    this._starDim = f;
  }

  borrowArrivalSky(camera, origin, system) {
    const view = this.galacticSky?.preview(system.star);
    if (!view) return null;
    const radiance = this.spaceRadiance;
    const dim = radiance.material.uniforms.uDim.value;
    const stars = this.backdropMesh.geometry;
    const visible = this.nebulas.visible;
    const gain = skyTransmission(camera, origin, system);
    radiance.bindSkyView(view);
    radiance.setDimming(1 - gain);
    this.backdropMesh.geometry = view.stars;
    this.nebulas.visible = false;
    return () => {
      radiance.bindSkyView(this.skyView);
      radiance.setDimming(dim);
      this.backdropMesh.geometry = stars;
      this.nebulas.visible = visible;
    };
  }

  // Resolve the panorama and the point field together, after the final
  // camera pose (including a free photo camera), before the world draw.
  updateSky(camera, origin, dt, transitSky) {
    const sky = this.galacticSky;
    if (!sky) return transitSky;
    const view = sky.select(this.system.star);
    if (view !== this.skyView) {
      this.skyView = view;
      this.backdropMesh.geometry = view?.stars || this.catalogBackdrop;
      this.nebulas.visible = !view;
      this.spaceRadiance.setSkyView(view);
    }
    if (!view) return transitSky;
    const gain = sky.adapt(camera, origin, this.system, dt);
    // How long the film is held open for the sky alone (tools/cinema): 1 is what the eye sees.
    const open = this.skyExposure ?? 1;
    this.spaceRadiance.setDimming(1 - (1 - this._starDim) * gain * transitSky * open);
    // Resolved stars stay visible a little longer than the diffuse band.
    return transitSky * Math.pow(gain, .82) * Math.sqrt(open);
  }

  dispose() {
    if (this.fadingSystem) this.fadingSystem.dispose();
    this.fadingSystem = null;
    if (this.system) this.system.dispose();
    this.scene.remove(this.group, this.nebulas, this.backdropMesh, this.spaceRadiance?.mesh);
    if (this.nearStarsMesh) {
      this.scene.remove(this.nearStarsMesh);
      this.nearStarsMesh.geometry.dispose();
    }
    if (this.starMaterial) this.starMaterial.dispose();
    this.catalogBackdrop.dispose();
    this.galacticSky?.dispose();
    if (this.backdropMaterial) this.backdropMaterial.dispose();
    const seenTex = new Set();
    for (const n of this.nebulas.children) {
      const tex = n.material.map;
      if (tex && tex !== this.glowTex && !seenTex.has(tex)) { seenTex.add(tex); tex.dispose(); }
      n.material.dispose();
      if (n.geometry) n.geometry.dispose();
    }
    this.glowTex.dispose();
    this.glowTexTight.dispose();
    this.spaceRadiance?.dispose();
  }
}

// ============================================================================

export class StarSystem {
  constructor(universe, star, { deferred = false, fadeInPlanets = deferred, deferRoots = false, timeHours = 0 } = {}) {
    this.universe = universe;
    this.star = star;
    this.spec = applySystemBodyTuning(
      generateSystemSpec(universe.seed, star),
      (bodyId) => universe.bodyTuning?.(star.id, bodyId) || null,
    );
    this.name = this.spec.name;
    this.fadeEnd = lightFadeEnd(this.spec);
    this.catalogId = this.spec.catalogId;
    this.isHome = this.spec.isHome;
    // Lights and discs share the observer's adaptation to the system's
    // brightest star (see STELLAR_WHITE_ADAPTATION).
    const referenceK = referenceStellarTemperature(this.spec.stars);
    this.starViews = this.spec.stars.map((spec) => {
      const view = createStarVisual({
        spec,
        referenceK,
        positionUniv: star.pos,
        seed: `${universe.seed}:${this.catalogId}`,
      });
      universe.group.add(view.group, view.light);
      return view;
    });
    const primary = this.starViews[0];
    this.sunGroup = primary.group; this.sunMesh = primary.mesh; this.sunGlow = primary.glow; this.sunLight = primary.light;
    this.sunBaseC = primary.baseColor; this.glowBaseC = primary.glowBase; this.glowExt = 1;
    this._ext = -1;
    this.planets = [];
    this.compactObjects = [];
    this._specs = [...this.spec.bodies, ...(this.spec.compactObjects || [])];
    this.frames = new Map(this._specs.map((body) => [body.bodyId, new BodyFrame(body)]));
    this.bodyById = new Map();
    this.artificialSites = [];
    // Authored orbital ports, in the order their bodies were built. homePort
    // is the one the campaign opens in.
    this.ports = [];
    this.homePort = null;
    this._civilizationBuilt = false;
    this._buildIdx = 0;
    this._specOrder = new Map(this._specs.map((body, idx) => [body.bodyId, idx]));
    this._deferred = deferred;
    this._fadeInPlanets = fadeInPlanets;
    this._deferRoots = Boolean(deferRoots);
    // Land takes seconds to solve, so all of it is ordered here.
    this._land = new Map(this._specs.map((s) => [s.bodyId, landformSpec({ seed: s.seed, R: s.radius, type: s.type,
      formation: s.formation, tuning: universe.bodyTuning?.(star.id, s.bodyId) })]));
    if (deferred) for (const land of this._land.values()) if (land) requestLandform(land);
    this.updateCelestial(timeHours);
    if (!deferred) while (this.buildNext());
  }

  get built() { return this.bodyById.size >= this._specs.length; }

  // Whether a body, or whichever comes next, can be built without a long stop.
  landReady(bodyId = null) {
    this._advanceBuildIndex();
    const id = bodyId ?? this._specs[this._buildIdx]?.bodyId;
    return this.bodyById.has(id) || landformReady(this._land.get(id));
  }

  landSolved(count) {
    return Promise.all([...this._land.values()].slice(0, count).filter(Boolean).map(requestLandform));
  }

  _advanceBuildIndex() {
    while (this._buildIdx < this._specs.length && this.bodyById.has(this._specs[this._buildIdx].bodyId)) {
      this._buildIdx++;
    }
  }

  buildBody(bodyId, options = {}) {
    if (!bodyId) return null;
    if (this.bodyById.has(bodyId)) return this.bodyById.get(bodyId);
    const spec = this._specs.find((candidate) => candidate.bodyId === bodyId);
    if (!spec) return null;
    if (spec.parentId && !this.bodyById.has(spec.parentId)) {
      this.buildBody(spec.parentId, options);
    }
    return this._constructBody(spec, options);
  }

  buildNext(options = {}) {
    this._advanceBuildIndex();
    if (this.built || this._buildIdx >= this._specs.length) return false;
    const s = this._specs[this._buildIdx++];
    this._constructBody(s, options);
    this._advanceBuildIndex();
    return !this.built;
  }

  // The body itself, or the one it circles while that is still missing.
  nextToward(bodyId) {
    const spec = this._specs.find(s => s.bodyId === bodyId);
    return spec?.parentId && !this.bodyById.has(spec.parentId) ? this.nextToward(spec.parentId) : bodyId;
  }

  // A single, unregistered height field per system. A route change can
  // discard it without leaving a job or a GPU resource in a scene queue.
  stageNextWeather(bodyId = null, forecast = true) {
    this._advanceBuildIndex();
    const s = bodyId ? this._specs.find(spec => spec.bodyId === bodyId) : this._specs[this._buildIdx];
    if (!this.landReady(bodyId)) return false;
    if (!s || s.type === 'gasGiant' || s.type === 'iceGiant' || s.type === 'blackHole'
        || !(s.clouds?.coverage > .05)) return true;
    if (this.draft?.spec !== s) {
      this.draft = { spec: s, body: this.createPlanet(Planet, s, this.frames.get(s.bodyId), true, true) };
      this.draft.body.streamWeather = forecast;
      return false;
    }
    return this.draft.body.stageWeatherTerrain(performance.now() + 1.25);
  }

  createPlanet(Ctor, s, frame, deferRoots, streamWeather) {
    return new Ctor({
      seed: s.seed, name: s.name, catalogName: s.catalogName,
      posUniv: frame.position, type: s.type, isMoon: s.isMoon, radius: s.radius,
      atmosphere: s.atmosphere, clouds: s.clouds, equilibriumK: s.equilibriumK,
      fadeIn: this._fadeInPlanets, deferRoots: Boolean(deferRoots), streamWeather,
      sunDir: this.sunDirFrom(frame.position, _v).clone(),
      tuning: this.universe.bodyTuning?.(this.star.id, s.bodyId) || null,
      formation: s.formation, ringSystem: s.ringSystem,
    });
  }

  _constructBody(s, { deferRoots = this._deferRoots } = {}) {
    if (this.bodyById.has(s.bodyId)) return this.bodyById.get(s.bodyId);
    const frame = this.frames.get(s.bodyId);
    if (s.type === 'blackHole') {
      const blackHole = new BlackHole({ spec: s, posUniv: frame.position, fadeIn: this._fadeInPlanets, scene: this.universe.scene });
      blackHole.orbit = s.orbit;
      blackHole.orbitPeriodHours = s.orbit.periodHours;
      blackHole.positionAt = (time, out = new THREE.Vector3()) => this.positionAt(s.bodyId, time, out);
      blackHole.velocityAt = (time, out = new THREE.Vector3()) => this.velocityAt(s.bodyId, time, out);
      blackHole.frameVelocity.copy(frame.velocity);
      this.compactObjects.push(blackHole);
      this.bodyById.set(s.bodyId, blackHole);
      this._advanceBuildIndex();
      this.universe.group.add(blackHole.group);
      if (this.built) this.buildCivilization();
      return blackHole;
    }
    const Ctor = s.type === 'gasGiant' || s.type === 'iceGiant' ? GasGiant : Planet;
    const staged = this.draft?.spec === s ? this.draft.body : null;
    const planet = staged || this.createPlanet(Ctor, s, frame, deferRoots, false);
    if (staged) {
      this.draft = null;
      planet.posUniv.copy(frame.position);
      planet.sunDirWorld.copy(this.sunDirFrom(frame.position, _v));
      planet.stageWeatherTerrain(Infinity);
      planet.finishScene();
    }
    planet.bodyId = s.bodyId; planet.catalogName = s.catalogName; planet.properName = s.properName;
    planet.orbit = s.orbit; planet.rotationPeriodHours = s.rotationPeriodHours;
    planet.orbitPeriodHours = s.orbit.periodHours; planet.axialTilt = s.axialTilt;
    planet.equilibriumK = s.equilibriumK; planet.landable = s.landable; planet.frameVelocity = frame.velocity.clone();
    planet.spec = s;
    planet.positionAt = (time, out = new THREE.Vector3()) => this.positionAt(s.bodyId, time, out);
    planet.velocityAt = (time, out = new THREE.Vector3()) => this.velocityAt(s.bodyId, time, out);
    planet.orientationAt = (time, out = new THREE.Quaternion()) => bodyOrientationAt(s, time, out);
    planet.stellarDirectionsAt = (time) => {
      const position=planet.positionAt(time),inverse=planet.orientationAt(time).invert();
      return this.stellarLightFieldFrom(position,null,time).sources.map(source=>({
        id:source.id,
        direction:new THREE.Vector3().fromArray(source.direction).applyQuaternion(inverse).toArray(),
        irradianceFraction:source.irradianceFraction,
      }));
    };
    planet.settleAir?.();
    planet.orbitIndex = s.orbitIndex;
    if (s.parentId) planet.parentPlanet = this.bodyById.get(s.parentId) || null;
    planet.setFrame(frame.orientation);
    planet.setStellarLights?.(this.stellarLightFieldFrom(frame.position));
    planet.orbitLights = planet.stellarLightField;
    const order = this._specOrder.get(s.bodyId) ?? Infinity;
    let insertAt = this.planets.length;
    while (insertAt > 0 && (this._specOrder.get(this.planets[insertAt - 1].bodyId) ?? -1) > order) {
      insertAt--;
    }
    this.planets.splice(insertAt, 0, planet);
    this.bodyById.set(s.bodyId, planet);
    this._advanceBuildIndex();
    this.universe.group.add(planet.group);
    // Authored ports, independent of the 64 distributed frontier sites.
    // Publish each with its body so it is present even during a deferred
    // system build.
    for (const entry of portEntriesFor(this.star.id, s.bodyId)) {
      const port = entry.create(planet, this.universe.timeHours);
      this.ports.push(port);
      if (entry.opening) this.homePort = port;
      this.artificialSites.push(port);
      this.universe.group.add(port.group);
    }
    if (this.built) this.buildCivilization();
    return planet;
  }

  buildCivilization() {
    if (this._civilizationBuilt) return;
    this._civilizationBuilt = true;
    const records = civilizationSitesForSystem(this.universe.civilizationSites, this.star.id);
    for (const site of records) {
      let body = site.bodyId ? this.bodyById.get(site.bodyId) || null : null;
      if (site.type === 'hero-floating-city' && body?.isGasGiant) {
        const normal = new THREE.Vector3(...site.landingZone.normal).normalize();
        const offset = normal.multiplyScalar(body.R + body.atmoHeight * 0.52);
        const position = body.localPositionToWorld(offset, new THREE.Vector3());
        const habitat = new ArtificialHabitat(site, body, position, body.frameOrientation);
        habitat.parentOffset = offset;
        habitat.frameVelocity.copy(body.frameVelocity);
        this.planets.push(habitat);
        this.bodyById.set(habitat.bodyId, habitat);
        this.universe.group.add(habitat.group);
        body = habitat;
      }
      const visual = createCivilizationVisual(site, body);
      const entry = { site, group: visual, parentBody: body, posUniv: this.star.pos.clone() };
      if (body) {
        body.group.add(visual);
        body.civilizationSite = site;
        body.civilizationVisual = visual;
      } else {
        const angle = (site.id.charCodeAt(site.id.length - 1) % 13) / 13 * Math.PI * 2;
        entry.posUniv.add(new THREE.Vector3(
          Math.cos(angle) * 2.4e8,
          Math.sin(angle * 1.7) * 4e7,
          Math.sin(angle) * 2.4e8,
        ));
        this.universe.group.add(visual);
      }
      this.artificialSites.push(entry);
    }
  }

  positionAt(bodyId, timeHours, out = new THREE.Vector3()) {
    const spec = this._specs.find((body) => body.bodyId === bodyId);
    if (!spec) return out.copy(this.star.pos);
    orbitalPosition(spec.orbit, timeHours, out);
    if (spec.parentId) out.add(this.positionAt(spec.parentId, timeHours, new THREE.Vector3()));
    else out.add(this.star.pos);
    return out;
  }

  velocityAt(bodyId, timeHours, out = new THREE.Vector3()) {
    const spec = this._specs.find((body) => body.bodyId === bodyId);
    if (!spec) return out.set(0, 0, 0);
    orbitalVelocity(spec.orbit, timeHours, out);
    if (spec.parentId) out.add(this.velocityAt(spec.parentId, timeHours, new THREE.Vector3()));
    return out;
  }

  updateCelestial(timeHours) {
    if (this.spec.isBlackHoleSystem) {
      for (const view of this.starViews) {
        orbitalPosition(view.spec.orbit, timeHours, view.positionUniv).add(this.star.pos);
      }
    } else if (this.starViews.length === 1) {
      this.starViews[0].positionUniv.copy(this.star.pos);
    } else {
      const separation = orbitalPosition(this.spec.binaryOrbit, timeHours, _v);
      const a = this.starViews[0], b = this.starViews[1];
      const total = a.spec.massSolar + b.spec.massSolar;
      a.positionUniv.copy(this.star.pos).addScaledVector(separation, -b.spec.massSolar / total);
      b.positionUniv.copy(this.star.pos).addScaledVector(separation, a.spec.massSolar / total);
    }
    for (const spec of this._specs) {
      const frame = this.frames.get(spec.bodyId);
      const parentFrame = spec.parentId ? this.frames.get(spec.parentId) : null;
      frame.update(timeHours, parentFrame ? parentFrame.position : this.star.pos, parentFrame ? parentFrame.velocity : null);
      const body = this.bodyById.get(spec.bodyId);
      if (!body) continue;
      body.posUniv.copy(frame.position); body.frameVelocity.copy(frame.velocity);
      // Only mutate the ephemeris-owned field. A manual light override
      // or a new observer must never inherit another body's live buffers.
      if (body.orbitLights && body.stellarLightField === body.orbitLights) {
        moveStellarLightField(body.orbitLights, this.starViews, body.posUniv);
        body.setFrame(frame.orientation);
      } else {
        body.setFrame(frame.orientation);
        body.setStellarLights?.(this.stellarLightFieldFrom(body.posUniv));
        body.orbitLights = body.stellarLightField;
      }
      body.setWeatherTime?.(weatherHoursAt(timeHours));
    }
    for (const body of this.planets) if (body instanceof ArtificialHabitat) body.followParent();
    for (const port of this.ports) port.update(timeHours);
  }

  setSunExtinction(x) {
    if (Math.abs(x - this._ext) < 0.004) return;   // colors only change on need
    this._ext = x;
    for (const view of this.starViews) {
      view.setExtinction(x);
    }
  }

  sunDirFrom(pos, out) {
    return out.copy(this.dominantStarFrom(pos).positionUniv).sub(pos).normalize();
  }

  stellarLightFieldFrom(pos, visibility = null, timeHours = null) {
    let positions=null;
    if(Number.isFinite(timeHours)) {
      if(this.spec.isBlackHoleSystem)positions=this.starViews.map(view=>
        orbitalPosition(view.spec.orbit,timeHours,new THREE.Vector3()).add(this.star.pos));
      else if(this.starViews.length===1)positions=[this.star.pos];
      else {
        const separation=orbitalPosition(this.spec.binaryOrbit,timeHours,new THREE.Vector3());
        const a=this.starViews[0].spec.massSolar,b=this.starViews[1].spec.massSolar;
        positions=[this.star.pos.clone().addScaledVector(separation,-b/(a+b)),
          this.star.pos.clone().addScaledVector(separation,a/(a+b))];
      }
    }
    const field = buildStellarLightField(this.starViews.map((view, index) => ({
      id: view.spec.starId || `${this.catalogId}:star-${index}`,
      positionUniv: positions?.[index] || view.positionUniv,
      radius: seenStarRadius(view.spec, pos.distanceTo(positions?.[index] || view.positionUniv)),
      luminositySolar: view.spec.luminositySolar,
      temperatureK: view.spec.temperatureK,
      visibility: Array.isArray(visibility) ? visibility[index] ?? 1 : 1,
    })), pos);
    const totalLuminosity = this.starViews.reduce((sum, view) => sum + view.spec.luminositySolar, 0);
    field.radianceScale = 3.2 * clamp(Math.sqrt(totalLuminosity), 0.7, 2.2);
    return field;
  }

  dominantStarFrom(pos) {
    let best = this.starViews[0], bestFlux = -Infinity;
    for (const view of this.starViews) {
      const d2 = Math.max(1, view.positionUniv.distanceToSquared(pos));
      const flux = view.spec.luminositySolar / d2;
      if (flux > bestFlux) { bestFlux = flux; best = view; }
    }
    return best;
  }

  dispose() {
    this.draft = null;
    for (const port of this.ports) { port.disposed = true; port.downloads?.abort(); }
    for (const site of this.artificialSites) {
      if (!site.parentBody) {
        this.universe.group.remove(site.group);
        disposeCivilizationVisual(site.group);
      }
    }
    for (const p of this.planets) {
      this.universe.group.remove(p.group);
      p.dispose();
    }
    for (const view of this.starViews) {
      this.universe.group.remove(view.group, view.light);
      view.dispose();
    }
    for (const object of this.compactObjects) {
      this.universe.group.remove(object.group);
      object.dispose();
    }
  }
}
