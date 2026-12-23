// Vegetation disturbance: what the ship's downwash and landing footprint do to
// grass, shrubs and scanned ground plants, and where the trees it strikes are kept.
//
// Kinds of record, all anchored to the planet surface:
//
//   scar      an oriented landing site (center, ship forward axis, radius,
//             deterministic seed): what stood under the three feet stays pressed
//             into the ground, and bushes the hull has stood on stay bowed.
//             Scars persist per planet across reloads (canonical IDs +
//             positions only; bounded cap). The WebGL 2 fallback also fells
//             its trees by them.
//   downwash  one transient disc under a hovering, landing or departing ship,
//             for the crowns of the trees round it.
//   wash      the wind along the ground there and what every patch of grass does
//             in it, and the room under a hull that stands on it (wash-field.js).
//             It is over when they are.
//
// Trees themselves are struck one by one by the hull (`trees`, tree-strikes.js).
//
// Positions are planet-local doubles. Each consumer (tree field, scatter deck,
// scanned plants, terrain far canopy) has its own render origin and asks for
// origin-relative copies. Shaders read DISTURBANCE_CAP vec4 tuples:
//   uDistPos[i]    xyz relative centre, w radius
//   uDistData[i]   scars: x fell (0..1), y live blast (0..1), z age (sec), w seed
//                  downwash: x 0, y push (0..1), z 0, w 0
//   uDistFwd[i]    xyz ship forward (-Z) tangent unit vector, w hasTerrainPatch (0/1)
//   uDistRight[i]  xyz ship right (+X) tangent unit vector, w hullClear (0/1)
//   [WASH_SLOT]    Pos: the middle of the wash field, w 1 while anything moves in it; Fwd, Right: its axes (aft, right)
//   [HULL_SLOT]    Pos: the hull's origin where it stands or comes to stand, w 1 if any; Fwd, Right: aft and right;
//                  Data: metres it is over that place, the lip of its ramp (height, z), 1 once it has stood there
//   uDistTerrain   for the trees of WebGL 2 only. RGBA32F DataTexture (SCAR_PATCH_RES x SCAR_CAP*SCAR_PATCH_RES):
//                  r = exact CPU TerrainHeightField height relative to scar center
//                  tangent plane (includes curvature), g = dh/dsx, b = dh/dsz, a = valid.

import * as THREE from 'three';
import { TreeStrikes } from './tree-strikes.js';
import { WashField } from './wash-field.js';

export const SCAR_CAP = 8;
export const WASH_SLOT = SCAR_CAP + 1, HULL_SLOT = SCAR_CAP + 2;   // (SCAR_CAP itself is the downwash)
export const DISTURBANCE_CAP = SCAR_CAP + 3;
export const SCAR_PATCH_RES = 36;
export const SCAR_PATCH_HALF = 76;
export const TOTAL_PERSISTED_SCARS_CAP = 48;
export const SETTLED_AGE = 20;
const FAR = 1e9;
const STORAGE_VERSION = 1;

const _up = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _pt = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _gPt = new THREE.Vector3();

function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
function smoothstep(e0, e1, x) {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}
function mix(a, b, t) { return a + (b - a) * t; }

function defaultTangent(up, out) {
  if (Math.abs(up.y) < 0.93) out.set(-up.z, 0, up.x).normalize();
  else out.set(1, 0, 0).addScaledVector(up, -up.x).normalize();
  return out;
}

function deterministicSeed(v) {
  const x = Math.round(v.x * 2) * 12.9898 + Math.round(v.y * 2) * 78.233 + Math.round(v.z * 2) * 37.719;
  const s = Math.sin(x) * 43758.5453123;
  return s - Math.floor(s);
}

function buildBasis(center, fwdHint) {
  const up = center.clone().normalize();
  if (up.lengthSq() < 0.5) up.set(0, 1, 0);
  const fwd = new THREE.Vector3();
  if (fwdHint && Number.isFinite(fwdHint.x)) {
    fwd.copy(fwdHint).addScaledVector(up, -fwdHint.dot(up));
  }
  if (fwd.lengthSq() < 1e-6) defaultTangent(up, fwd);
  else fwd.normalize();
  // Right-handed Halcyon frame: +X = right = (-Z) x (+Y) = fwd x up, +Z = aft = -fwd
  const right = new THREE.Vector3().crossVectors(fwd, up).normalize();
  return { up, fwd, right };
}

function groundSurfaceRadius(planet, dir) {
  if (typeof planet.surfaceRadius === 'function') return planet.surfaceRadius(dir);
  if (typeof planet.height === 'function') return planet.R + planet.height(dir, planet.fullMaxFreq ?? 1e9);
  return planet.R || 0;
}

// Bake a SCAR_PATCH_RES x SCAR_PATCH_RES RGBA32F height & gradient patch from
// the CPU TerrainHeightField authority around `scar.center`.
export function bakeScarTerrainPatch(scar, planet) {
  if (!planet || (!planet.surfaceRadius && !planet.height)) return null;
  const N = SCAR_PATCH_RES;
  const half = SCAR_PATCH_HALF;
  const step = (2 * half) / (N - 1);
  const patch = new Float32Array(N * N * 4);
  const heights = new Float32Array(N * N);
  const { center, up, fwd, right } = scar;
  for (let iz = 0; iz < N; iz++) {
    const sz = -half + iz * step; // +sz = aft = -fwd
    for (let ix = 0; ix < N; ix++) {
      const sx = -half + ix * step; // +sx = starboard = +right
      _pt.copy(center).addScaledVector(right, sx).addScaledVector(fwd, -sz);
      const len = _pt.length();
      if (len < 1e-3) { heights[iz * N + ix] = 0; continue; }
      _dir.copy(_pt).multiplyScalar(1 / len);
      const rSurf = groundSurfaceRadius(planet, _dir);
      _gPt.copy(_dir).multiplyScalar(rSurf);
      // Height relative to scar center's tangent plane (includes planetary curvature).
      heights[iz * N + ix] = _gPt.sub(center).dot(up);
    }
  }
  for (let iz = 0; iz < N; iz++) {
    const iz0 = Math.max(0, iz - 1), iz1 = Math.min(N - 1, iz + 1);
    const dz = Math.max(1e-3, (iz1 - iz0) * step);
    for (let ix = 0; ix < N; ix++) {
      const ix0 = Math.max(0, ix - 1), ix1 = Math.min(N - 1, ix + 1);
      const dx = Math.max(1e-3, (ix1 - ix0) * step);
      const o = (iz * N + ix) * 4;
      patch[o] = heights[iz * N + ix];
      patch[o + 1] = (heights[iz * N + ix1] - heights[iz * N + ix0]) / dx;
      patch[o + 2] = (heights[iz1 * N + ix] - heights[iz0 * N + ix]) / dz;
      patch[o + 3] = 1;
    }
  }
  return patch;
}

// Sample a scar's baked RGBA32F terrain patch at scar-local (sx, sz).
export function sampleScarPatch(patch, sx, sz) {
  if (!patch) return { h: 0, gx: 0, gz: 0, valid: false };
  const N = SCAR_PATCH_RES;
  const u = clamp((sx / SCAR_PATCH_HALF) * 0.5 + 0.5, 0, 1) * (N - 1);
  const v = clamp((sz / SCAR_PATCH_HALF) * 0.5 + 0.5, 0, 1) * (N - 1);
  const ix0 = Math.min(N - 2, Math.floor(u));
  const iz0 = Math.min(N - 2, Math.floor(v));
  const fx = u - ix0, fz = v - iz0;
  const at = (ix, iz) => (iz * N + ix) * 4;
  const o00 = at(ix0, iz0), o10 = at(ix0 + 1, iz0), o01 = at(ix0, iz0 + 1), o11 = at(ix0 + 1, iz0 + 1);
  const bilerp = (k) => mix(mix(patch[o00 + k], patch[o10 + k], fx), mix(patch[o01 + k], patch[o11 + k], fx), fz);
  return { h: bilerp(0), gx: bilerp(1), gz: bilerp(2), valid: patch[o00 + 3] > 0.5 };
}

// ---- Shared mathematical model (mirrored identically in WGSL & GLSL) ----

// Halcyon VII oriented hull + wing + open rear ramp walkway half-width (metres).
// Ship-local: -Z = nose (-20.75 m), +Z = aft/ramp (+15.15..+20.5 m + exit apron), +/-X = wings (±11.9 m).
function createTerrainDataTexture() {
  const data = new Float32Array(SCAR_PATCH_RES * SCAR_PATCH_RES * SCAR_CAP * 4);
  const tex = new THREE.DataTexture(data, SCAR_PATCH_RES, SCAR_PATCH_RES * SCAR_CAP, THREE.RGBAFormat, THREE.FloatType);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.name = 'vegetation-disturbance-terrain';
  tex.needsUpdate = true;
  return tex;
}

export class VegetationDisturbance {
  constructor({ storage = null, storageKey = null } = {}) {
    this.planetId = null;
    this.planet = null;
    this.scarsByPlanet = new Map();
    this.scars = [];
    // what happens to the trees themselves, wherever the game places them on the graphics card
    this.trees = new TreeStrikes();
    this.downwash = { center: new THREE.Vector3(), radius: 1, push: 0, refreshed: false };
    this.wash = new WashField();
    // the ground round every scar is only asked for by the trees of WebGL 2
    this.patches = true;
    this.revision = 0;
    this.storage = storage;
    this.storageKey = storageKey;
    this.terrainTex = createTerrainDataTexture();
    this._terrainDirty = true;
    this._saveOrder = []; // [{ planetId, scar }] oldest first for global cap
    if (this.storage && this.storageKey) this.loadPersisted();
  }

  configurePersistence({ storageKey, storage = (typeof localStorage !== 'undefined' ? localStorage : null) } = {}) {
    if (this.storageKey === storageKey && this.storage === storage) return;
    this.storageKey = storageKey || null;
    this.storage = storage || null;
    this.scarsByPlanet.clear();
    this._saveOrder = [];
    this.scars = [];
    if (this.storage && this.storageKey) this.loadPersisted();
    if (this.planetId != null) {
      if (!this.scarsByPlanet.has(this.planetId)) this.scarsByPlanet.set(this.planetId, []);
      this.scars = this.scarsByPlanet.get(this.planetId);
      if (this.planet) this.ensurePatches(this.planet);
    }
    this._terrainDirty = true;
    this.revision++;
  }

  serialize() {
    const planets = {};
    for (const [planetId, list] of this.scarsByPlanet.entries()) {
      if (!list.length) continue;
      planets[planetId] = list.map((s) => ({
        c: [s.center.x, s.center.y, s.center.z],
        f: [s.fwd.x, s.fwd.y, s.fwd.z],
        r: s.radius,
        s: +s.seed.toFixed(6),
        h: s.hullClear ? 1 : 0,
      }));
    }
    return { v: STORAGE_VERSION, planets, trees: this.trees.serialize() };
  }

  savePersisted() {
    this._sinceSave = 0;
    this.trees.unsaved = false;
    if (!this.storage || !this.storageKey) return;
    try {
      this.storage.setItem(this.storageKey, JSON.stringify(this.serialize()));
    } catch { /* private browsing or quota exceeded */ }
  }

  loadPersisted() {
    if (!this.storage || !this.storageKey) return;
    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.v !== STORAGE_VERSION || typeof parsed.planets !== 'object') return;
      this.trees.load(parsed.trees);
      for (const [planetId, entries] of Object.entries(parsed.planets)) {
        if (!Array.isArray(entries)) continue;
        const list = [];
        for (const e of entries.slice(-SCAR_CAP)) {
          if (!Array.isArray(e?.c) || e.c.length !== 3 || !e.c.every(Number.isFinite)) continue;
          const center = new THREE.Vector3(e.c[0], e.c[1], e.c[2]);
          const fwdHint = Array.isArray(e.f) && e.f.length === 3 && e.f.every(Number.isFinite)
            ? new THREE.Vector3(e.f[0], e.f[1], e.f[2]) : null;
          const basis = buildBasis(center, fwdHint);
          const radius = Number.isFinite(e.r) ? clamp(e.r, 8, 80) : 30;
          const seed = Number.isFinite(e.s) ? (e.s - Math.floor(e.s)) : deterministicSeed(center);
          const scar = {
            center, radius,
            up: basis.up, fwd: basis.fwd, right: basis.right,
            seed,
            hullClear: e.h !== 0,
            fell: 1,
            blast: 0,
            blastRefreshed: false,
            age: SETTLED_AGE,
            live: false,
            persisted: true,
            patch: null,
          };
          list.push(scar);
          this._saveOrder.push({ planetId, scar });
        }
        if (list.length) this.scarsByPlanet.set(planetId, list);
      }
      this._enforceGlobalCap();
    } catch { /* ignore corrupted storage */ }
  }

  _enforceGlobalCap() {
    while (this._saveOrder.length > TOTAL_PERSISTED_SCARS_CAP) {
      const oldest = this._saveOrder.shift();
      const list = this.scarsByPlanet.get(oldest.planetId);
      if (!list) continue;
      const idx = list.indexOf(oldest.scar);
      if (idx >= 0) {
        list.splice(idx, 1);
        if (oldest.planetId === this.planetId) this._terrainDirty = true;
      }
    }
  }

  ensurePatches(planet) {
    if (!this.patches || !planet || (!planet.surfaceRadius && !planet.height)) return;
    let bakedAny = false;
    for (const scar of this.scars) {
      if (scar.patch) continue;
      scar.patch = bakeScarTerrainPatch(scar, planet);
      if (scar.patch) bakedAny = true;
    }
    if (bakedAny) {
      this._terrainDirty = true;
      this.revision++;
    }
  }

  syncTerrainTexture() {
    if (!this._terrainDirty) return;
    this._terrainDirty = false;
    const dst = this.terrainTex.image.data;
    const slice = SCAR_PATCH_RES * SCAR_PATCH_RES * 4;
    dst.fill(0);
    for (let i = 0; i < SCAR_CAP; i++) {
      const scar = this.scars[i];
      if (scar?.patch) dst.set(scar.patch, i * slice);
    }
    this.terrainTex.needsUpdate = true;
  }

  setPlanet(planetId, planet = null) {
    const changed = planetId !== this.planetId;
    if (planet) this.planet = planet;
    else if (changed) this.planet = null;
    if (changed) {
      this.planetId = planetId;
      if (planetId != null && !this.scarsByPlanet.has(planetId)) this.scarsByPlanet.set(planetId, []);
      this.scars = planetId == null ? [] : this.scarsByPlanet.get(planetId);
      this.downwash.push = 0;
      this.wash.clear();
      this._terrainDirty = true;
      this.revision++;
    }
    this.trees.setWorld(planetId, this.planet);
    if (planetId != null && this.planet) this.ensurePatches(this.planet);
  }

  // A new landing site. Returns the record; the caller drives `fell` / `blast` for live landings.
  // `hull`: { at, turn }, planet-local, how the ship is going to stand there.
  addScar(center, radius, { fwd = null, planet = null, instant = false, hullClear = true, hull = null } = {}) {
    const p = planet || this.planet;
    if (hull) this.wash.settle(hull.at, hull.turn);
    const grounded = center.clone();
    if (p && (p.surfaceRadius || p.height) && grounded.lengthSq() > 1) {
      _dir.copy(grounded).normalize();
      grounded.copy(_dir).multiplyScalar(groundSurfaceRadius(p, _dir));
    }
    // Re-landing on essentially the exact same spot refreshes that scar instead of duplicating it.
    const existingIdx = this.scars.findIndex((s) => s.center.distanceToSquared(grounded) < 25);
    if (existingIdx >= 0) {
      const old = this.scars.splice(existingIdx, 1)[0];
      const soIdx = this._saveOrder.findIndex((e) => e.scar === old);
      if (soIdx >= 0) this._saveOrder.splice(soIdx, 1);
    }
    const basis = buildBasis(grounded, fwd);
    const scar = {
      center: grounded,
      radius,
      up: basis.up,
      fwd: basis.fwd,
      right: basis.right,
      seed: deterministicSeed(grounded),
      hullClear: Boolean(hullClear),
      fell: instant ? 1 : 0,
      blast: 0,
      blastRefreshed: false,
      age: instant ? SETTLED_AGE : 0,
      live: !instant,
      persisted: Boolean(instant),
      patch: p && this.patches ? bakeScarTerrainPatch({ center: grounded, ...basis }, p) : null,
    };
    this.scars.push(scar);
    if (this.planetId != null) this._saveOrder.push({ planetId: this.planetId, scar });
    if (this.scars.length > SCAR_CAP) {
      const evicted = this.scars.shift();
      const idx = this._saveOrder.findIndex((e) => e.scar === evicted);
      if (idx >= 0) this._saveOrder.splice(idx, 1);
    }
    this._enforceGlobalCap();
    this._terrainDirty = true;
    this.revision++;
    if (instant) {
      // nobody saw this ship land: the trees went down under it all the same
      if (scar.hullClear) this.trees.stand(grounded.clone().addScaledVector(basis.up, 2.4),
        new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(basis.right, basis.up, basis.fwd.clone().negate())));
      this.savePersisted();
    }
    return scar;
  }

  setFell(scar, fell, { instant = false } = {}) {
    const next = Math.max(scar.fell, Math.min(1, fell));
    const changed = next !== scar.fell || (instant && (scar.age < SETTLED_AGE || scar.live));
    if (!changed) return;
    scar.fell = next;
    if (instant) {
      scar.age = SETTLED_AGE;
      scar.blast = 0;
      scar.live = false;
    } else if (!scar.live) {
      scar.age = next >= 1 ? SETTLED_AGE : next * 4.5;
    }
    if (!scar.persisted && scar.fell >= 0.35) {
      scar.persisted = true;
      this.savePersisted();
    }
    this.revision++;
  }

  // Active landing blast wind turbulence on a scar (0..1); fades out cleanly after touchdown.
  setScarBlast(scar, blast) {
    if (!scar) return;
    const next = clamp(blast, 0, 1);
    scar.blastRefreshed = true;
    if (Math.abs(next - scar.blast) < 1e-4) return;
    scar.blast = next;
    this.revision++;
  }

  // Call every frame the downwash should exist; it fades out once the calls stop.
  setDownwash(center, radius, push) {
    this.downwash.center.copy(center);
    this.downwash.radius = radius;
    this.downwash.push = clamp(push, 0, 1);
    this.downwash.refreshed = true;
    this.revision++;
  }

  update(dt) {
    const step = Math.min(0.1, Math.max(0, dt || 0));
    if (!this.downwash.refreshed && this.downwash.push > 0) {
      this.downwash.push = Math.max(0, this.downwash.push - step * 0.8);
      this.revision++;
    }
    // (without word of the air along the ground, that is what there is of it)
    if (this.downwash.refreshed && !this.wash.source.on) this.wash.blow(this.downwash.center, null, this.downwash.push);
    this.downwash.refreshed = false;
    if (this.wash.update(step)) this.revision++;
    // the trees that went down, once there is quiet to write them down in
    this._sinceSave = (this._sinceSave || 0) + step;
    if (this.trees.unsaved && this._sinceSave > (this.trees.live.length ? 20 : 3)) this.savePersisted();

    for (const scar of this.scars) {
      if (!scar.live) continue;
      let dirty = false;
      if (scar.fell > 0.005 || scar.blast > 0.005 || scar.age > 0) {
        const nextAge = Math.min(SETTLED_AGE, scar.age + step);
        if (nextAge !== scar.age) { scar.age = nextAge; dirty = true; }
      }
      if (!scar.blastRefreshed && scar.blast > 0) {
        scar.blast = Math.max(0, scar.blast - step * 1.15);
        dirty = true;
      }
      scar.blastRefreshed = false;
      if (scar.fell >= 0.999 && scar.blast <= 0 && scar.age >= 7.5) {
        scar.age = SETTLED_AGE;
        scar.live = false;
        if (!scar.persisted) { scar.persisted = true; this.savePersisted(); }
        dirty = true;
      }
      if (dirty) this.revision++;
    }
  }

  // Fill shader arrays relative to `origin` for the plants of `planetId`.
  copyRelative(positions, data, origin, planetId, fwds = null, rights = null) {
    this.syncTerrainTexture();
    const active = planetId != null && planetId === this.planetId;
    for (let i = 0; i <= SCAR_CAP; i++) {
      const record = !active ? null
        : i < SCAR_CAP ? this.scars[i]
        : (this.downwash.push > 0 ? this.downwash : null);
      if (!record) {
        positions[i].set(FAR, FAR, FAR, 1);
        data[i].set(0, 0, 0, 0);
        if (fwds) fwds[i].set(0, 0, -1, 0);
        if (rights) rights[i].set(1, 0, 0, 0);
        continue;
      }
      positions[i].set(record.center.x - origin.x, record.center.y - origin.y,
        record.center.z - origin.z, record.radius);
      if (i < SCAR_CAP) {
        data[i].set(record.fell, record.blast, record.age, record.seed);
        if (fwds) fwds[i].set(record.fwd.x, record.fwd.y, record.fwd.z, record.patch ? 1 : 0);
        if (rights) rights[i].set(record.right.x, record.right.y, record.right.z, record.hullClear ? 1 : 0);
      } else {
        data[i].set(0, record.push, 0, 0);
        if (fwds) fwds[i].set(0, 0, -1, 0);
        if (rights) rights[i].set(1, 0, 0, 0);
      }
    }
    const { wash } = this, { hull } = wash;
    const frame = (i, on, at, aft, right) => {
      positions[i].set(at.x - origin.x, at.y - origin.y, at.z - origin.z, on ? 1 : 0);
      if (fwds) fwds[i].set(aft.x, aft.y, aft.z, 0);
      if (rights) rights[i].set(right.x, right.y, right.z, 0);
    };
    frame(WASH_SLOT, active && wash.active, wash.centre, wash.aft, wash.right); data[WASH_SLOT].set(0, 0, 0, 0);
    frame(HULL_SLOT, active && hull.on, hull.at, hull.aft, hull.right); data[HULL_SLOT].set(hull.lift, hull.tipY, hull.tipZ, hull.stood ? 1 : 0);
  }

}

export const vegetationDisturbance = new VegetationDisturbance();

// Length of the populated prefix, including any holes. Never move a scar
// to another slot: that slot indexes its height patch. Hover is separate.
export function scarSpan(data) {
  for (let i = SCAR_CAP - 1; i >= 0; i--) {
    const d = data?.[i];
    if (d && (d.x > 0 || d.y > 0 || d.z > 0)) return i + 1;
  }
  return 0;
}

export function disturbanceUniforms() {
  return {
    uDistPos: { value: Array.from({ length: DISTURBANCE_CAP }, () => new THREE.Vector4(FAR, FAR, FAR, 1)) },
    uDistData: { value: Array.from({ length: DISTURBANCE_CAP }, () => new THREE.Vector4()) },
    uDistFwd: { value: Array.from({ length: DISTURBANCE_CAP }, () => new THREE.Vector4(0, 0, -1, 0)) },
    uDistRight: { value: Array.from({ length: DISTURBANCE_CAP }, () => new THREE.Vector4(1, 0, 0, 0)) },
    uDistTerrain: { value: vegetationDisturbance.terrainTex },
    uWash: { value: vegetationDisturbance.wash.texture },
  };
}

// WebGL 2 GLSL fallback shared by trees, shrubs and grass. Uses the same oriented
// ship footprint, ragged boundary, pendulum curve and CPU terrain patch (texelFetch)
// so WebGL 2 never errors and agrees closely with the primary WebGPU WGSL shaders.
export const DISTURBANCE_GLSL = /* glsl */`
uniform vec4 uDistPos[${DISTURBANCE_CAP}];
uniform vec4 uDistData[${DISTURBANCE_CAP}];
uniform vec4 uDistFwd[${DISTURBANCE_CAP}];
uniform vec4 uDistRight[${DISTURBANCE_CAP}];
uniform highp sampler2D uDistTerrain;
mat3 gPlantBend;

float distShipHalfWidth(float sz) {
  float noseToCabin = mix(3.8, 5.2, smoothstep(-22.0, -10.0, sz));
  float mainBody = mix(noseToCabin, 9.2, smoothstep(-8.5, -3.5, sz));
  float wingAdd = 4.6 * smoothstep(2.5, 6.0, sz) * (1.0 - smoothstep(14.0, 17.5, sz));
  return mix(mainBody + wingAdd, 4.4, smoothstep(18.5, 21.5, sz));
}

vec3 distShipFootprint(float sx, float sz, float r) {
  float zMin = -22.2;
  float zMax = 24.8;
  float cz = clamp(sz, zMin, zMax);
  float hw = distShipHalfWidth(cz);
  float signX = (sx > 0.08 || (abs(sx) <= 0.08 && r >= 0.5)) ? 1.0 : -1.0;
  float dx = abs(sx) - hw;
  float dzNose = zMin - sz;
  float dzAft = sz - zMax;
  float dz = max(dzNose, dzAft);
  if (dx < 0.0 && dz < 0.0) {
    float penX = -dx;
    float penZ = -dz;
    if (penX <= penZ + 1.5) {
      float tipZ = (sz > 0.0 ? 1.0 : -1.0) * smoothstep(5.0, 0.0, penZ);
      vec2 o = normalize(vec2(signX, tipZ * 0.45));
      return vec3(o.x, o.y, -penX);
    }
    float outZ = dzAft > dzNose ? 1.0 : -1.0;
    vec2 o = normalize(vec2(signX * 0.25 * smoothstep(4.5, 0.0, penX), outZ));
    return vec3(o.x, o.y, -penZ);
  }
  float ox = max(dx, 0.0) * signX;
  float oz = dz > 0.0 ? (dzAft > dzNose ? 1.0 : -1.0) * dz : 0.0;
  float dist = length(vec2(ox, oz));
  vec2 dir = dist > 1e-3 ? vec2(ox, oz) / dist : vec2(signX, 0.0);
  return vec3(dir.x, dir.y, dist);
}

float distScarRagged(float sx, float sz, float seed, float r) {
  float phi = atan(sz, sx);
  float s = seed * 6.2831853;
  return 1.0
    + 0.22 * sin(phi * 2.0 + s * 1.3)
    + 0.16 * sin(phi * 3.0 - s * 2.7 + 1.1)
    + 0.11 * cos(phi * 5.0 + s * 4.1 - 0.6)
    + 0.18 * (r - 0.5);
}

vec4 distSampleTerrain(int idx, float sx, float sz) {
  float res = ${SCAR_PATCH_RES}.0;
  float u = clamp((sx / ${SCAR_PATCH_HALF}.0) * 0.5 + 0.5, 0.0, 1.0) * (res - 1.0);
  float v = clamp((sz / ${SCAR_PATCH_HALF}.0) * 0.5 + 0.5, 0.0, 1.0) * (res - 1.0);
  int ix0 = min(int(res) - 2, int(floor(u)));
  int iz0 = min(int(res) - 2, int(floor(v)));
  float fx = u - float(ix0);
  float fz = v - float(iz0);
  int rowBase = idx * ${SCAR_PATCH_RES};
  vec4 t00 = texelFetch(uDistTerrain, ivec2(ix0, rowBase + iz0), 0);
  vec4 t10 = texelFetch(uDistTerrain, ivec2(ix0 + 1, rowBase + iz0), 0);
  vec4 t01 = texelFetch(uDistTerrain, ivec2(ix0, rowBase + iz0 + 1), 0);
  vec4 t11 = texelFetch(uDistTerrain, ivec2(ix0 + 1, rowBase + iz0 + 1), 0);
  return mix(mix(t00, t10, fx), mix(t01, t11, fx), fz);
}

float distPendulum(float u, float r) {
  if (u <= 0.0) return 0.0;
  if (u < 1.0) return u * u * (0.28 + 0.72 * u);
  float v = u - 1.0;
  float rebound = 0.0;
  if (v < 0.28) {
    float b1 = v / 0.28;
    rebound = (0.068 + 0.032 * r) * 4.0 * b1 * (1.0 - b1);
  } else if (v < 0.46) {
    float b2 = (v - 0.28) / 0.18;
    rebound = (0.022 + 0.012 * r) * 4.0 * b2 * (1.0 - b2);
  }
  return 1.0 - rebound;
}

// Grass and shrubs: the lean of plantDisturbance for as long as a ship blows on them,
vec4 plantWash(vec3 base, vec3 upW, float most, float time) {
  vec3 off = base - uDistPos[${SCAR_CAP}].xyz;
  off -= upW * dot(off, upW);
  float d = length(off);
  float wash = uDistData[${SCAR_CAP}].y * (1.0 - smoothstep(0.0, uDistPos[${SCAR_CAP}].w, d));
  return vec4(d > 1e-3 ? off / d : vec3(1.0, 0.0, 0.0), most * wash * (0.8 + 0.2 * sin(d * 0.9 - time * 9.0)));
}
// and pressed down for as long as one stands on them.
float plantUnderHull(vec3 base, float r) {
  float lift = uDistData[${HULL_SLOT}].x;
  if (uDistPos[${HULL_SLOT}].w < 0.5 || lift > 3.0) return 0.0;
  vec3 off = base - uDistPos[${HULL_SLOT}].xyz;
  vec3 fp = distShipFootprint(dot(off, uDistRight[${HULL_SLOT}].xyz), dot(off, uDistFwd[${HULL_SLOT}].xyz), r);
  return (1.0 - smoothstep(-1.6, 0.2, fp.z)) * (1.0 - smoothstep(0.4, 3.0, lift));
}

// lean direction (unit, horizontal) and angle in radians (used by WebGL trees)
vec4 plantDisturbance(vec3 base, vec3 upW, float r, float fallAngle, float scarReach) {
  vec3 lean = vec3(0.0);
  float angle = 0.0;
  for (int i = 0; i <= ${SCAR_CAP}; i++) {
    vec3 off = base - uDistPos[i].xyz;
    float radius = uDistPos[i].w;
    if (i < ${SCAR_CAP}) {
      if (uDistData[i].x <= 1e-4 && uDistData[i].y <= 1e-4 && uDistData[i].z <= 1e-4) continue;
      vec3 fwd = uDistFwd[i].xyz;
      vec3 right = uDistRight[i].xyz;
      float sx = dot(off, right);
      float sz = -dot(off, fwd);
      if (sx * sx + sz * sz > (radius + 42.0) * (radius + 42.0)) continue;
      vec3 fp = uDistRight[i].w > 0.5
        ? distShipFootprint(sx, sz, r)
        : vec3(length(vec2(sx, sz)) > 1e-3 ? vec2(sx, sz) / length(vec2(sx, sz)) : vec2(1.0, 0.0), length(vec2(sx, sz)));
      float ragged = distScarRagged(sx, sz, uDistData[i].w, r);
      float outerReach = radius * 0.66 * scarReach * ragged;
      float insideHull = 1.0 - smoothstep(0.8, 3.6, fp.z);
      float inSwath = 1.0 - smoothstep(outerReach * 0.55, outerReach, fp.z);
      float tFail = fp.z < 2.5 ? (0.12 + 0.16 * r) : (0.35 + 0.036 * max(0.0, fp.z) + 0.42 * r);
      float p = distPendulum((uDistData[i].z - tFail) / 1.25, r);
      float targetA = mix(fallAngle * inSwath, 1.50, insideHull);
      // Adjust target angle to local terrain slope when terrain patch is available
      vec3 worldDir = normalize(right * fp.x - fwd * fp.y);
      if (uDistFwd[i].w > 0.5 && (inSwath > 0.01 || insideHull > 0.01)) {
        vec4 tInfo = distSampleTerrain(i, sx, sz);
        float slopeAlong = tInfo.y * fp.x + tInfo.z * fp.y;
        targetA = clamp(targetA - atan(slopeAlong), 0.15, 2.25) * max(inSwath, insideHull);
      }
      float scarA = targetA * max(p, smoothstep(0.0, 0.8, uDistData[i].x) * 0.22 * max(inSwath, insideHull));
      float blastA = uDistData[i].y * (1.0 - smoothstep(0.0, outerReach + 12.0, max(0.0, fp.z))) * fallAngle * 0.45;
      float a = max(scarA, blastA);
      if (a > angle) { angle = a; lean = worldDir; }
    } else {
      off -= upW * dot(off, upW);
      float d = length(off);
      vec3 dir = d > 1e-3 ? off / d : vec3(1.0, 0.0, 0.0);
      float wash = uDistData[i].y * (1.0 - smoothstep(0.0, radius, d));
      float washAngle = fallAngle * 0.52 * wash;
      if (washAngle > angle) { angle = washAngle; lean = dir; }
    }
  }
  return vec4(lean, angle);
}

// Oriented hull + ramp flatten factor (0..1) — flattens plants flush against the
// ground without scaling trees to zero.
float plantPadCrush(vec3 base, vec3 upW, float r, float innerFrac, float outerFrac) {
  float crush = 0.0;
  for (int i = 0; i < ${SCAR_CAP}; i++) {
    if (uDistData[i].x <= 1e-4 && uDistData[i].z <= 1e-4) continue;
    vec3 off = base - uDistPos[i].xyz;
    vec3 fwd = uDistFwd[i].xyz;
    vec3 right = uDistRight[i].xyz;
    float sx = dot(off, right);
    float sz = -dot(off, fwd);
    float radius = uDistPos[i].w;
    if (sx * sx + sz * sz > (radius + 36.0) * (radius + 36.0)) continue;
    vec3 fp = uDistRight[i].w > 0.5
      ? distShipFootprint(sx, sz, r)
      : vec3(1.0, 0.0, length(vec2(sx, sz)) - radius * innerFrac);
    float pad = 1.0 - smoothstep(0.5, 3.2 + (outerFrac - innerFrac) * 8.0, fp.z);
    float t = clamp((uDistData[i].z - (0.2 + 0.25 * r)) / 0.85, 0.0, 1.0);
    float prog = max(t * t * (3.0 - 2.0 * t), smoothstep(0.35, 0.9, uDistData[i].x));
    crush = max(crush, pad * prog);
  }
  return crush;
}

// rotation about the plant's base: tip moves toward the local lean direction
mat3 plantBendMatrix(vec4 dist, mat3 instanceRotation) {
  if (dist.w < 1e-4) return mat3(1.0);
  vec3 l = transpose(instanceRotation) * dist.xyz;
  l.y = 0.0;
  float ll = length(l);
  if (ll < 1e-4) return mat3(1.0);
  l /= ll;
  vec3 axis = normalize(cross(vec3(0.0, 1.0, 0.0), l));
  float c = cos(dist.w), s = sin(dist.w), t = 1.0 - c;
  return mat3(
    t * axis.x * axis.x + c,          t * axis.x * axis.y + s * axis.z, t * axis.x * axis.z - s * axis.y,
    t * axis.x * axis.y - s * axis.z, t * axis.y * axis.y + c,          t * axis.y * axis.z + s * axis.x,
    t * axis.x * axis.z + s * axis.y, t * axis.y * axis.z - s * axis.x, t * axis.z * axis.z + c);
}
`;
