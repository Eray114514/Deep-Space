import { download } from './binary-asset.js';
import * as THREE from 'three';
import { releaseAfterUpload } from './release-pixels.js';
import { makeRng } from './rng.js';
import { eclipseFraction, generateStellarSpec, seenStarRadius } from './astronomy.js';
import { clamp, smoothstep } from './noise.js';
import { buildStarflowGeometry } from './starflow.js';
import { HOME_SYSTEM_ID } from './galaxy-layout.js';
import { projectStarlight, stellarDisc } from './galactic-light.js';

// The stars of the sky stand in space, the same ones for every system: those
// near by shift against the rest from one to the next, and the figures made of
// distant bright ones hold for many systems around. Kept in cubes of the
// catalogue's cells, each with its own stream, so any place can be asked for:
// small cubes of ordinary stars close by, and wide ones of the few that are
// seen from right across the galaxy, which most of the bright ones are.
const ALL_SKY = 14500;
const LAYERS = [{ cube: 2.6, reach: 10, each: 6, gain: 1 }, { cube: 13, reach: 10, each: 6, gain: 260 }];
function fieldAround(seed, [cx, cy, cz]) {
  const found = [];
  for (const { cube, reach, each, gain } of LAYERS) {
    const ix = Math.floor(cx / cube), iy = Math.floor(cy / cube), iz = Math.floor(cz / cube), far = (reach * cube) ** 2;
    for (let i = -reach; i <= reach; i++) for (let j = -reach; j <= reach; j++) for (let k = -reach; k <= reach; k++) {
      if (i * i + j * j + k * k > (reach + 1) ** 2) continue;
      const rand = makeRng(`${seed}:field:${cube}:${ix + i},${iy + j},${iz + k}`);
      for (let n = 0; n < each; n++) {
        const x = (ix + i + rand()) * cube - cx, y = (iy + j + rand()) * cube - cy, z = (iz + k + rand()) * cube - cz;
        const d = x * x + y * y + z * z, bright = gain * (rand() + 2e-3) ** -1.5, warm = rand();
        if (d < far && d > .01) found.push({ x, y, z, d, warm, seen: bright / d });
      }
    }
  }
  return found.sort((a, b) => b.seen - a.seen).slice(0, ALL_SKY);
}

// Foreground points stay independent from the diffuse light so that they
// follow the same lens and transit effects as the navigable catalogue.
export function galacticStars(seed, star) {
  const home = star.id === HOME_SYSTEM_ID;
  const [x, y, z] = star.positionCells;
  const altitude = home ? 0 : y;
  const discWeight = 1 - smoothstep(2, 10, Math.abs(altitude));
  const tilt = lon => -Math.atan2(altitude, Math.max(14, -x * Math.cos(lon) - z * Math.sin(lon)));
  // The all-sky population can add two lens wings per point. Stars
  // in the thin layer and clusters never reach that brightness.
  const capacity = (ALL_SKY + 1) * 3 + 12500 + 95 * 61;
  const positions = new Float32Array(3 * capacity), colors = new Float32Array(3 * capacity);
  const sizes = new Float32Array(capacity), alphas = new Float32Array(capacity);
  let count = 0;
  function addPoint(x, y, z, flux, t) {
    function point(size, light) {
      const i = count * 3;
      positions[i] = x;
      positions[i + 1] = y;
      positions[i + 2] = z;
      colors[i] = 1 + .68 * t;
      colors[i + 1] = 1 - .27 * Math.abs(t);
      colors[i + 2] = 1 - 1.08 * t;
      sizes[count] = size;
      alphas[count++] = light;
    }
    // Keep a tight white-hot core. Only the brightest stars get the faint
    // extended wings of the lens response, using the same motion and depth.
    point(1.05 + Math.min(1.48, Math.sqrt(flux) * .94), flux);
    if (flux > .56) point(5 + flux, .024 * flux);
    if (flux > 1.45) point(13 + flux, .0032 * flux);
  }
  // By rank, so that a crowded place and an empty one have skies as bright.
  const field = fieldAround(seed, star.positionCells);
  field.forEach((s, i) => {
    const near = 1 / Math.sqrt(s.d);
    addPoint(s.x * near, s.y * near, s.z * near, .022 / (.045 + (i + .5) / field.length) ** 1.58, s.warm - .56);
  });
  // The third star of a system, if it has one: far off, but brighter than all of these.
  const third = generateStellarSpec(seed, star).companion;
  if (third) addPoint(...third.direction, 4.2 + 2 * smoothstep(.002, .3, third.luminositySolar), third.temperatureK < 3900 ? .4 : .22);
  // The rest is too far away to look different from anywhere in the disc: one
  // stream for the whole galaxy, only leaned over with the height above it.
  const rand = makeRng(seed + ':sky:band');
  const addStar = (lon, lat, flux) => { const r = Math.cos(lat); addPoint(r * Math.cos(lon), Math.sin(lat), r * Math.sin(lon), flux, rand() - .56); };
  // The thinner, more distant population has a much fainter bright limit.
  for (let i = 0; i < 12500 * discWeight; i++) {
    const lon = rand() * 2 * Math.PI;
    const lat = (rand() + rand() + rand() - 1.5) * .36;
    addStar(lon, lat + tilt(lon), .016 / (.083 + rand()) ** 1.35);
  }
  const clusters = makeRng(seed + ':sky:clusters');
  for (let i = 0; i < 95 * discWeight; i++) {
    const lon = clusters() * 2 * Math.PI, lat = (clusters() - clusters()) * .46 + tilt(lon);
    const radius = .008 + .045 * clusters(), members = 10 + Math.floor(52 * clusters());
    for (let j = 0; j < members; j++) {
      const a = clusters() * 2 * Math.PI, d = radius * clusters() ** 1.3;
      addStar(lon + d * Math.cos(a), lat + d * Math.sin(a), .017 + .32 * clusters() ** 5);
    }
  }
  return buildStarflowGeometry(positions.subarray(0, 3 * count), {
    aDistant: { array: new Float32Array(count).fill(1), itemSize: 1 },
    aColor: { array: colors.subarray(0, 3 * count), itemSize: 3 },
    aSize: { array: sizes.subarray(0, count), itemSize: 1 },
    aAlpha: { array: alphas.subarray(0, count), itemSize: 1 },
  });
}

const delta = new THREE.Vector3();
const sun = new THREE.Vector3();
const eye = new THREE.Vector3();
const inverse = new THREE.Quaternion();
const occluders = [];

// Integrate lit coverage in the lens, rather than metering the centre of
// a disc. At low orbit its centre is usually well outside the frame.
function planetLight(body, tx, ty) {
  delta.copy(body.posUniv).sub(eye);
  const radius = Math.min(1, body.R / Math.max(1, delta.length()));
  if (radius < .025) return 0;
  delta.normalize().applyQuaternion(inverse);
  if (delta.z > radius) return 0;
  sun.copy(body.sunDirWorld).applyQuaternion(inverse);
  const axis = sun.dot(delta);
  const limb = Math.sqrt(1 - radius * radius);
  const feather = radius * Math.max(tx / 11, ty / 7);
  let sum = 0;
  for (let j = -3; j <= 3; j++) {
    const y = j * 2 * ty / 7;
    for (let i = -5; i <= 5; i++) {
      const x = i * 2 * tx / 11;
      const inv = 1 / Math.sqrt(1 + x * x + y * y);
      const mu = (x * delta.x + y * delta.y - delta.z) * inv;
      if (mu <= limb - feather) continue;
      // Ray-sphere intersection and surface illumination, in units of
      // observer-to-centre distance. Feather the limb over a sample.
      const t = mu - Math.sqrt(Math.max(0, mu * mu - limb * limb));
      const incidence = (t * (x * sun.x + y * sun.y - sun.z) * inv - axis) / radius;
      sum += smoothstep(limb - feather, limb + feather, mu) * Math.sqrt(clamp(incidence, 0, 1));
    }
  }
  return sum / 77;
}

function inLens(direction, angle, halfX, halfY) {
  direction.applyQuaternion(inverse);
  const x = Math.abs(direction.x) * Math.cos(halfX) + direction.z * Math.sin(halfX);
  const y = Math.abs(direction.y) * Math.cos(halfY) + direction.z * Math.sin(halfY);
  if (direction.z > Math.sin(angle)) return 0;
  const feather = Math.sin(angle) + .06;
  return 1 - smoothstep(-feather, feather, Math.max(x, y));
}

// A faint-light response below the range of the normal glare meter. Avoid
// feeding the sky back into its own meter, or lifting the ship in dark shots.
export function skyTransmission(camera, origin, system) {
  eye.copy(origin).add(camera.position);
  inverse.copy(camera.quaternion).invert();
  const tx = 1 / camera.projectionMatrix.elements[0], ty = 1 / camera.projectionMatrix.elements[5];
  let glare = 0;
  let count = 0;
  for (const body of system.planets) {
    glare += 15 * planetLight(body, tx, ty);
    const blocker = occluders[count++] ||= {};
    blocker.position = body.posUniv;
    blocker.radius = body.R;
  }
  occluders.length = count;
  for (const view of system.starViews) {
    delta.copy(view.positionUniv).sub(eye);
    const dist = Math.max(1, delta.length()), radius = seenStarRadius(view.spec, dist);
    const angle = Math.asin(Math.min(1, radius / dist));
    const weight = inLens(delta.normalize(), angle, Math.atan(tx), Math.atan(ty));
    if (!weight) continue;
    const visibility = eclipseFraction(eye, view.positionUniv, radius, occluders);
    // (what it lights up of the eye goes by how bright it is, and not by how small it is drawn)
    glare += 55 * smoothstep(.0004, .005, Math.max(angle, .4 * view.spec.radiusRender / dist)) * weight * visibility;
  }
  return 1 / (1 + glare);
}

function releaseView(view) {
  view?.stars.dispose();
  view?.columns?.dispose();
}

// Keep only the active sky and the next arrival. Load the common dust
// plate on departure, so a player who stays home never pays for it.
export class GalacticSky {
  constructor(catalog, maxWidth) {
    this.catalog = catalog;
    this.maxWidth = maxWidth;
    this.maps = new Map();
    this.downloads = new AbortController();
    this.gain = null;
    this.prepare(catalog.getSystem(HOME_SYSTEM_ID));
  }

  load(plate) {
    if (!this.maps.has(plate)) {
      // An image element would be decoded by the frame that first draws it, for most of a second.
      const map = new THREE.Texture();
      download(`/assets/sky/${plate}.webp`, { format: 'blob', signal: this.downloads.signal,
        show: scene => scene.altitude > 12000 && (this.incoming?.map === map || this.incoming?.cap === map),
      }).then(blob => createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })).then(async image => {
        const { width, height } = image;
        if (width > this.maxWidth) {
          const full = image;
          image = await createImageBitmap(full, { premultiplyAlpha: 'none', resizeQuality: 'high',
            resizeWidth: this.maxWidth, resizeHeight: Math.round(height * this.maxWidth / width) });
          full.close();
        }
        if (this.disposed) return image.close();
        map.image = image;
        // The home plate is also the source of the local reflection probe.
        if (plate !== 'home') releaseAfterUpload(map);
        map.needsUpdate = true;
        if (plate !== 'home') await this.upload?.(map);
        map.userData.ready = true;
      }, () => !this.disposed && console.warn(`Sky plate ${plate} unavailable, retaining the procedural sky.`));
      map.name = 'galactic-' + plate;
      map.flipY = false;
      if (plate !== 'cap') map.wrapS = THREE.RepeatWrapping;
      this.maps.set(plate, map);
    }
    return this.maps.get(plate);
  }

  prepare(star) {
    if (star.id === this.active?.id || star.id === this.incoming?.id) return;
    const home = star.id === HOME_SYSTEM_ID;
    const map = this.load(home ? 'home' : 'dust');
    const cap = home ? null : this.load('cap');
    if (!home) this.disc ||= stellarDisc(this.catalog);
    releaseView(this.incoming);
    this.incoming = {
      id: star.id, map, cap,
      stars: galacticStars(this.catalog.seed, star),
      light: home ? null : projectStarlight(this.disc, star.positionCells),
    };
  }

  // Portal views can borrow a prepared sky without consuming it, retiring
  // the source stars or resetting the main camera's exposure history.
  preview(star) {
    const view = this.incoming;
    if (star.id !== view?.id || !view.map.userData.ready || (view.cap && !view.cap.userData.ready)) return null;
    return view;
  }

  select(star) {
    if (star.id === this.active?.id) return this.active;
    if (star.id !== this.incoming?.id) this.prepare(star);
    if (!this.preview(star)) return null;
    releaseView(this.active);
    this.active = this.incoming;
    this.incoming = null;
    this.gain = null;
    return this.active;
  }

  adapt(camera, origin, system, dt) {
    const target = skyTransmission(camera, origin, system);
    if (this.gain == null) this.gain = target;
    const rate = target < this.gain ? 6 : 1.65;
    this.gain += (target - this.gain) * -Math.expm1(-rate * Math.min(Math.max(dt, 0), .1));
    return this.gain;
  }

  dispose() {
    this.disposed = true;
    this.downloads.abort();
    releaseView(this.active);
    releaseView(this.incoming);
    for (const map of this.maps.values()) map.dispose();
  }
}
