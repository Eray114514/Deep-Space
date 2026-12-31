// A step of the walker, told to the ground that keeps it (ground-tracks.js).
import * as THREE from 'three';
import { groundTracks } from './ground-tracks.js';
import { snowLies, snowSink } from './snow-depth.js';

const SNOWY = 0.35;      // from here on it keeps a print (snowSink)
const _up = new THREE.Vector3(), _way = new THREE.Vector3(), _foot = new THREE.Vector3();

/** What of it keeps a print at this place: 'dust', 'snow', a number from dry (0) to damp (1) sand, or null. And how far over the sea. */
export function groundUnder(planet, dir) {
  const h = planet.height(dir, planet.fullMaxFreq), rise = planet.hasLiquid && planet.liquid !== 'lava' ? h - planet.seaLevel : Infinity;
  if (planet.bare) return { ground: planet.bare.spec?.form === 'ice' ? 'snow' : 'dust', rise: Infinity };
  if (planet.landform && planet.fieldAt ? snowLies(planet, dir, h) > SNOWY : planet.biomeAt?.(dir, h) === 'snow') return { ground: 'snow', rise };
  // (a shore dries over the first half metre: sandLaid in sand-wgsl.js)
  return { ground: Math.min(Math.max((0.55 - rise) / 0.35, 0), 1), rise };
}

export function treadGround(walk, gait, hard = 0.4) {
  const planet = walk.planet; if (!planet || walk.swimming || walk.waterDepth > 0.25) return;
  _up.copy(walk.posLocal).normalize(); const { ground, rise } = groundUnder(planet, _up); if (ground == null) return;
  // the way they go, or the way they look when they stand
  if (walk.hSpeed.lengthSq() > 0.09) _way.copy(walk.hSpeed);
  else { _way.set(0, 0, -1).applyQuaternion(walk.quat); _way.addScaledVector(_up, -_way.dot(_up)); if (_way.lengthSq() < 1e-4) _way.set(0, 1, 0).applyQuaternion(walk.quat); }
  groundTracks.setPlanet(planet.bodyId || planet.seed); _foot.copy(_up).multiplyScalar(walk.posLocal.length() - walk.eyeHeight);
  const step = { at: _foot, way: _way, ground, rise, sunk: ground === 'snow' ? snowSink(planet, _up, planet.height(_up, planet.fullMaxFreq)) : 0 }; if (gait === 'land') groundTracks.land({ ...step, hard }); else groundTracks.tread({ ...step, gait });
}
