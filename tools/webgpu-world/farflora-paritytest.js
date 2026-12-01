// World-material parity self-test: distant tree-field InstancedMesh materials
// (src/farflora.js: FarFlora applyTreeField MeshLambertMaterial + depthOnly
// customDepthMaterial across all 4 LOD tiers: horizon, far, mid, near; ported
// in src/webgpu/world/materials/farflora-wgsl.js) through the capture-replay
// framework (world-parity.js).
//   node tools/webgpu-world/farflora-paritytest.js [case-substring] [--raw]
//
// trees.atlas uses anisotropy = 4 at runtime; D3D11 (ANGLE WebGL) and D3D12
// (Dawn WebGPU) pick slightly different anisotropic filter taps on grazing-angle
// foliage cards, flipping ~0.014%-0.023% of binary alphaTest pixels (enough to
// push the binary alpha channel's meanAbs slightly above 1e-4 even though RGB
// passes with zero structure). By default both backends clone trees.atlas with
// anisotropy = 1 (like terrain-paritytest.js's --iso / --raw convention); pass
// --raw (or FF_RAW=1) to keep anisotropy = 4.
import { runWorldParity, report } from './world-parity.js';

const raw = process.argv.includes('--raw') || Boolean(process.env.FF_RAW);

// Deterministic forest landing + full synchronous FarFlora build/repack at a
// fixed planet-local woodland site (independent of boot clock or sun motion).
// Freezes FarFlora.update and fixes wind time, tile reveal epoch, wind vector,
// and one landing-site disturbance record so both backends hold identical
// instanceMatrix / aRand / aBorn buffers and uniform state.
const buildForestView = ({ camAlt, lookPitch, lookYaw, sunElevDeg, sunAzimDeg, tiers, withGroundShadow = false, withRevealDither = false, withDisturbance = false }) => `(async () => {
  NMS.land(0, 0, 'meadow');
  const { renderer, scene, camera, universe } = NMS._internals;
  const THREE = NMS._THREE;
  const planet = universe.system.planets[0];
  const ff = NMS._ff;

  if (renderer.isWebGPURenderer && ${withGroundShadow}) {
    const { portStandardMaterial } = await import('/src/webgpu/world/standard-wgsl.js');
    window.__ffPortStandard = portStandardMaterial;
  } else {
    window.__ffPortStandard = null;
  }

  // Deterministic dense-forest search starting from a fixed planet-local dir.
  const base = new THREE.Vector3(0.656, 0.0, 0.755).normalize();
  const up0 = base.clone();
  const e1 = new THREE.Vector3(-up0.z, 0, up0.x).normalize();
  const e2 = new THREE.Vector3().crossVectors(up0, e1);
  const at = (x, y) => new THREE.Vector3().copy(up0)
    .addScaledVector(e1, x / planet.R)
    .addScaledVector(e2, y / planet.R)
    .normalize();
  const wooded = (d) => {
    const h = planet.height(d, planet.fullMaxFreq);
    if (planet.hasLiquid && h < planet.seaLevel + 2) return null;
    if (planet.biomeAt(d, h) !== 'forest') return null;
    const cover = planet.woodlandCover(d, planet.landT(h), planet.landMoisture(d), planet.fullMaxFreq);
    return cover > 0.55 ? h : null;
  };
  let siteDir = null, siteH = 0;
  outer: for (let ring = 0; ring < 300; ring++) {
    const steps = ring === 0 ? 1 : 12;
    for (let k = 0; k < steps; k++) {
      const a = k / steps * Math.PI * 2 + ring * 0.7;
      const r = ring * 1500;
      const x = Math.cos(a) * r, y = Math.sin(a) * r;
      const d = at(x, y);
      const h = wooded(d);
      if (h == null) continue;
      if ([[300, 0], [-300, 0], [0, 300], [0, -300]].every(([ox, oy]) => wooded(at(x + ox, y + oy)) != null)) {
        siteDir = d;
        siteH = h;
        break outer;
      }
    }
  }
  if (!siteDir) throw new Error('farflora-paritytest: no dense forest found on planet 0');

  // Freeze FarFlora's per-frame update and rebuild deterministically at siteDir.
  const origUpdate = ff.__parityOrigUpdate || ff.update.bind(ff);
  ff.__parityOrigUpdate = origUpdate;
  ff.update = () => {};

  const camLocal = siteDir.clone().multiplyScalar(planet.R + siteH + ${camAlt});
  // Unless --raw is passed, clone trees.atlas with anisotropy=1 on both
  // backends so D3D11 vs D3D12 anisotropic filter taps do not flip binary
  // alphaTest edges.
  if (${!raw ? 'true' : 'false'} && planet.flora?.trees?.atlas) {
    const old = planet.flora.trees.atlas;
    const fresh = new THREE.DataTexture(new Uint8Array(old.image.data), old.image.width, old.image.height, THREE.RGBAFormat);
    fresh.colorSpace = THREE.SRGBColorSpace;
    fresh.wrapS = old.wrapS; fresh.wrapT = old.wrapT;
    fresh.magFilter = old.magFilter; fresh.minFilter = old.minFilter;
    fresh.generateMipmaps = true; fresh.anisotropy = 1; fresh.needsUpdate = true;
    planet.flora.trees.atlas = fresh;
  }
  ff.clear();
  ff.density = 1;
  ff.displayDensity = 1;
  ff.displayDensityTarget = 1;
  ff.setPlanet(planet);
  origUpdate(planet, camLocal, ${camAlt}, Infinity);

  // Stamp deterministic tile reveal epochs and repack once so aBorn/aRand/
  // instanceMatrix are bit-for-bit identical across boots.
  let tileIdx = 0;
  for (const t of ff.tiles.values()) {
    t.bornAt = ${withRevealDither} && (tileIdx % 3 === 1) ? -0.32 : -100;
    tileIdx++;
  }
  ff.repack(false);
  ff.setShadowRadius(${withGroundShadow} ? 900 : 300);

  // Build deterministic tangent basis at siteDir in planet-local space.
  const upL = siteDir.clone().normalize();
  const eastL = Math.abs(upL.y) < 0.93
    ? new THREE.Vector3(-upL.z, 0, upL.x).normalize()
    : new THREE.Vector3(1, 0, 0).projectOnPlane(upL).normalize();
  const northL = new THREE.Vector3().crossVectors(upL, eastL).normalize();

  window.__ffParitySite = {
    camLocal: camLocal.toArray(),
    groundLocal: siteDir.clone().multiplyScalar(planet.R + siteH).toArray(),
    upL: upL.toArray(),
    eastL: eastL.toArray(),
    northL: northL.toArray(),
    camAlt: ${camAlt},
    lookPitch: ${lookPitch},
    lookYaw: ${lookYaw},
    sunElevDeg: ${sunElevDeg},
    sunAzimDeg: ${sunAzimDeg},
    tiers: ${JSON.stringify(tiers)},
    withGroundShadow: ${withGroundShadow},
    withDisturbance: ${withDisturbance},
  };
})()`;

const selectFarFlora = `(scene, THREE) => {
  const { camera, universe } = NMS._internals;
  const planet = universe.system.planets[0];
  const ff = NMS._ff;
  const cfg = window.__ffParitySite;

  planet.group.updateMatrixWorld(true);
  const camLocal = new THREE.Vector3().fromArray(cfg.camLocal);
  const groundLocal = new THREE.Vector3().fromArray(cfg.groundLocal);
  const upL = new THREE.Vector3().fromArray(cfg.upL);
  const eastL = new THREE.Vector3().fromArray(cfg.eastL);
  const northL = new THREE.Vector3().fromArray(cfg.northL);

  // Camera look direction in planet-local space.
  const yaw = cfg.lookYaw;
  const pitch = cfg.lookPitch;
  const horizL = new THREE.Vector3()
    .addScaledVector(northL, Math.cos(yaw))
    .addScaledVector(eastL, Math.sin(yaw))
    .normalize();
  const fwdL = new THREE.Vector3()
    .addScaledVector(horizL, Math.cos(pitch))
    .addScaledVector(upL, Math.sin(pitch))
    .normalize();

  // Transform camera pose to world space using planet.group.matrixWorld.
  const mPlanet = planet.group.matrixWorld;
  const rotPlanet = new THREE.Matrix4().extractRotation(mPlanet);
  const camW = camLocal.clone().applyMatrix4(mPlanet);
  const fwdW = fwdL.clone().applyMatrix4(rotPlanet).normalize();
  const upW = upL.clone().applyMatrix4(rotPlanet).normalize();
  camera.position.copy(camW);
  camera.up.copy(upW);
  camera.lookAt(camW.clone().addScaledVector(fwdW, 100));
  camera.updateMatrixWorld(true);

  // Sun direction in planet-local and world space.
  const sunElev = cfg.sunElevDeg * Math.PI / 180;
  const sunAzim = cfg.sunAzimDeg * Math.PI / 180;
  const sunHorizL = new THREE.Vector3()
    .addScaledVector(northL, Math.cos(sunAzim))
    .addScaledVector(eastL, Math.sin(sunAzim))
    .normalize();
  const sunDirL = new THREE.Vector3()
    .addScaledVector(sunHorizL, Math.cos(sunElev))
    .addScaledVector(upL, Math.sin(sunElev))
    .normalize();
  const sunDirW = sunDirL.clone().applyMatrix4(rotPlanet).normalize();

  // Configure deterministic lights (sun directional light + shadow frustum,
  // hemisphere, ambient, disable transient point lights).
  let sunLight = null;
  scene.traverse((o) => {
    if (!o.isLight) return;
    if (o.isDirectionalLight && o.castShadow && !sunLight) {
      sunLight = o;
    } else if (o.isHemisphereLight) {
      o.visible = true;
      o.position.copy(upW);
      o.color.setRGB(0.45, 0.62, 0.88);
      o.groundColor.setRGB(0.18, 0.22, 0.12);
      o.intensity = 0.28;
      o.updateMatrixWorld(true);
    } else if (o.isAmbientLight) {
      o.visible = true;
      o.color.setRGB(0.08, 0.10, 0.12);
      o.intensity = 1.0;
    } else if (o.isPointLight) {
      o.intensity = 0;
    }
  });

  if (sunLight) {
    const focusL = groundLocal.clone().addScaledVector(horizL, cfg.withGroundShadow ? 32 : 80);
    const focusW = focusL.clone().applyMatrix4(mPlanet);
    sunLight.visible = true;
    // FF_NOSHADOW=1 isolates shading from the shadow path (diagnostic).
    sunLight.castShadow = ${process.env.FF_NOSHADOW ? 'false' : 'true'};
    sunLight.color.setRGB(1.0, cfg.sunElevDeg < 15 ? 0.72 : 0.96, cfg.sunElevDeg < 15 ? 0.44 : 0.88);
    sunLight.intensity = cfg.sunElevDeg < 15 ? 3.2 : 2.8;
    sunLight.target.position.copy(focusW);
    sunLight.position.copy(focusW).addScaledVector(sunDirW, 240);
    sunLight.target.updateMatrixWorld(true);
    sunLight.updateMatrixWorld(true);
    const sc = sunLight.shadow.camera;
    const span = cfg.withGroundShadow ? 95 : 160;
    sc.left = -span; sc.right = span; sc.top = span; sc.bottom = -span;
    sc.near = 10; sc.far = 560;
    sc.updateProjectionMatrix();
    sunLight.shadow.bias = -0.0005;
    sunLight.shadow.normalBias = 0.04;
    sunLight.shadow.radius = 2.5;
    sunLight.shadow.intensity = 1.0;
    // Keep the game's shadow map size: three r185 allocates the WebGL map once,
    // so changing mapSize here would leave WebGL with a mismatched map/viewport.
  }

  // Deterministic FarFlora uniforms (wind time, reveal epoch, env, disturbance).
  ff.uniforms.uCamL.value.copy(camLocal).sub(ff.origin);
  ff.uniforms.uAltK.value = 1.0;
  ff.uniforms.uTreeTime.value = 12.5;
  ff.uniforms.uRevealTime.value = 0.0;
  ff.uniforms.uTreeWind.value.set(0.8, 0.6, 1.35, 0.45);
  ff.setEnvironment(
    sunDirL,
    new THREE.Color(1.0, cfg.sunElevDeg < 15 ? 0.72 : 0.96, cfg.sunElevDeg < 15 ? 0.44 : 0.88),
    new THREE.Color(0.45, 0.62, 0.88),
    new THREE.Color(0.18, 0.22, 0.12),
    1.0,
    0.28,
  );
  for (let i = 0; i < ff.uniforms.uDistPos.value.length; i++) {
    ff.uniforms.uDistPos.value[i].set(1e9, 1e9, 1e9, 1);
    ff.uniforms.uDistData.value[i].set(0, 0, 0, 0);
  }
  if (cfg.withDisturbance) {
    const scarL = groundLocal.clone().addScaledVector(horizL, 38).sub(ff.origin);
    ff.uniforms.uDistPos.value[0].set(scarL.x, scarL.y, scarL.z, 18.0);
    ff.uniforms.uDistData.value[0].set(0.85, 0.0, 0, 0);
  }

  const targets = [];
  for (const { tier, meshes } of ff.tiers) {
    if (!cfg.tiers.includes(tier.name)) continue;
    for (const m of meshes) {
      m.visible = true;
      m.castShadow = Boolean(tier.shadow);
      m.receiveShadow = true;
      m.updateMatrixWorld(true);
      // Expose FarFlora uniforms on userData.shader so capture() serializes
      // and replay() validates/applies every uniform and atlas texture.
      if (!m.material.userData.shader) {
        m.material.userData.shader = { uniforms: { ...ff.uniforms, map: { value: m.material.map } } };
      }
      targets.push(m);
    }
  }

  // Optional tangent ground plane right under the forest to make tree shadow
  // silhouettes directly visible and numerically gated without terrain-sward jitter.
  if (cfg.withGroundShadow) {
    let ground = planet.group.getObjectByName('__ff_parity_ground');
    if (!ground) {
      const geo = new THREE.PlaneGeometry(360, 360, 1, 1);
      const mat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(0.42, 0.46, 0.34),
        roughness: 0.92,
        metalness: 0.0,
      });
      mat.name = 'ff-parity-ground';
      if (window.__ffPortStandard) window.__ffPortStandard(mat);
      ground = new THREE.Mesh(geo, mat);
      ground.name = '__ff_parity_ground';
      ground.castShadow = false;
      ground.receiveShadow = true;
      planet.group.add(ground);
    }
    const gPosL = groundLocal.clone().addScaledVector(horizL, 40).addScaledVector(upL, 0.6);
    ground.position.copy(gPosL);
    const basis = new THREE.Matrix4().makeBasis(eastL, northL, upL);
    ground.quaternion.setFromRotationMatrix(basis);
    ground.visible = true;
    ground.updateMatrixWorld(true);
    targets.push(ground);
  }

  return targets;
}`;

const CASES = [
  {
    name: 'farflora-day-near-mid',
    view: buildForestView({
      camAlt: 26,
      lookPitch: -0.22,
      lookYaw: 0.0,
      sunElevDeg: 44,
      sunAzimDeg: 135,
      tiers: ['near', 'mid'],
      withRevealDither: true,
      withDisturbance: true,
    }),
    settle: 2500,
    select: selectFarFlora,
  },
  {
    name: 'farflora-day-far-horizon',
    view: buildForestView({
      camAlt: 150,
      lookPitch: -0.18,
      lookYaw: 0.0,
      sunElevDeg: 42,
      sunAzimDeg: 140,
      tiers: ['far', 'horizon'],
      withRevealDither: true,
    }),
    settle: 2500,
    select: selectFarFlora,
  },
  {
    name: 'farflora-backlit',
    view: buildForestView({
      camAlt: 22,
      lookPitch: -0.08,
      lookYaw: 0.0,
      sunElevDeg: 9,
      sunAzimDeg: 4,
      tiers: ['horizon', 'far', 'mid', 'near'],
    }),
    settle: 2500,
    select: selectFarFlora,
  },
  {
    name: 'farflora-ground-shadow',
    view: buildForestView({
      camAlt: 28,
      lookPitch: -0.52,
      lookYaw: 0.0,
      sunElevDeg: 32,
      sunAzimDeg: 118,
      tiers: ['near', 'mid', 'far'],
      withGroundShadow: true,
    }),
    settle: 2500,
    select: selectFarFlora,
  },
];

const only = process.argv.slice(2).find((a) => !a.startsWith('--'));
let pass = true;
for (const c of CASES) {
  if (only && !c.name.includes(only)) continue;
  const r = await runWorldParity(c);
  r.view = c.name;
  pass = report(r) && pass;
}
console.log(pass ? 'farflora parity: PASS' : 'farflora parity: FAIL');
