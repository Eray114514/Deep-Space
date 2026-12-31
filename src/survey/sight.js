// What a lens has before it, put the way look.js asks for it: the eye, the picture and the
// sky over it, all in the frame of the world that is stood on or flown past.
import { Vector3 } from 'three';

const V = Vector3, _a = new V(), _b = new V(), _at = new V();
const plain = ({ x, y, z }) => ({ x, y, z });
const WET = .06, STORM = .55, GALE = .7;

/** What comes down there, in the words of the survey. */
export function falling(sky) {
  if (!sky || !((sky.precipitation || 0) > WET)) return sky?.storm > GALE ? 'storm' : null;
  if (sky.precipitationKind === 'snow') return 'snow';
  return sky.storm > STORM ? 'storm' : 'rain';
}

/**
 * camera: its turn, position (from `nav`) and up; tan: half the width and the height of the picture, as tangents;
 * planet, system, nav: the universe; sky: the weather overhead, hidden: how much of the sun is, key: where its light comes from, hour: of the day there;
 * marks: Places.of(); life: PlanetLife.
 */
export function sightOf({ camera, tan, planet, system, nav, sky = null, hidden = 0, hour = 12, marks = [], life = null, key = null }) {
  const local = (dir) => plain(planet.worldOffsetToLocal(dir, new V()).normalize());
  const lens = _at.copy(nav).add(camera.position), eye = planet.worldPositionToLocal(lens, new V()), r = eye.length(), giant = !!planet.isGasGiant;
  const up = eye.clone().multiplyScalar(1 / r), axis = (x, y, z) => local(_a.set(x, y, z).applyQuaternion(camera.quaternion));
  const ahead = axis(0, 0, -1), right = axis(1, 0, 0), above = axis(0, 1, 0);
  const ground = giant || !planet.height ? 0 : Math.max(planet.height(up, planet.fullMaxFreq), planet.hasLiquid ? planet.seaLevel : -Infinity), floor = r - planet.R - ground;
  const sun = _b.copy(planet.sunDirLocal).normalize().clone(), suns = system.starViews.map(({ positionUniv }) => local(_a.copy(positionUniv).sub(lens)));
  const bodies = [], extra = [];
  for (const body of system.planets) {
    if (body === planet) continue;
    const off = _a.copy(body.posUniv).sub(lens), far = off.length(), dir = local(off), light = _b.copy(system.starViews[0].positionUniv).sub(body.posUniv).normalize().dot(off) / far;
    // its lit share: full where the light comes from behind the eye
    bodies.push({ kind: body.parentPlanet === planet ? 'moon' : planet.parentPlanet === body ? 'parent' : body.isMoon && body.parentPlanet === planet.parentPlanet ? 'moon' : 'planet', id: body.bodyId, dir, size: body.R / far, lit: (1 - light) / 2 });
  }
  const zoom = .5 / tan[1], inside = (d, hem = 1) => { const z = d.x * ahead.x + d.y * ahead.y + d.z * ahead.z; return z > 0 && Math.abs(d.x * right.x + d.y * right.y + d.z * right.z) < z * tan[0] * hem && Math.abs(d.x * above.x + d.y * above.y + d.z * above.z) < z * tan[1] * hem; };
  if (life?.p === planet && life.root.visible) {
    const near = (list, reach) => { let n = 0; for (let i = 0; i < list.length; i += 3) { const d = { x: list[i], y: list[i + 1], z: list[i + 2] }; if (inside(d) && Math.hypot(d.x, d.y, d.z) < reach * zoom) n++; } return n; };
    if (near(life.sighted.geese, 420) >= 5) extra.push({ kind: 'geese' });
    if (near(life.sighted.birds, 150) >= 2) extra.push({ kind: 'birds' });
    const { night, optics } = life, high = ahead.x * up.x + ahead.y * up.y + ahead.z * up.z;
    if (night?.curtain.visible && night.uniforms.phase.value.x > .10 && high + tan[1] * .8 > .12) extra.push({ kind: 'aurora' });
    if (night?.trail.visible && inside(night.uniforms.path.value)) extra.push({ kind: 'meteor' });
    if (optics?.active & 1) {
      // the arch stands 42 degrees about the point across from the sun
      const side = _a.crossVectors(up, sun).normalize(), top = _b.crossVectors(sun, side).normalize(); let n = 0;
      for (let i = 0; i <= 24; i++) { const a = i / 24 * Math.PI, c = Math.cos(a) * .669, s = Math.sin(a) * .669, d = { x: -sun.x * .743 + side.x * c + top.x * s, y: -sun.y * .743 + side.y * c + top.y * s, z: -sun.z * .743 + side.z * c + top.z * s }; if (d.x * up.x + d.y * up.y + d.z * up.z > 0 && inside(d)) n++; }
      if (n >= 3) extra.push({ kind: 'rainbow' });
    }
  }
  for (const port of system.ports ?? []) {
    const at = port.posUniv ?? port.position; if (!at) continue;
    const off = _a.copy(at).sub(lens), far = off.length(); if (far < 4e5 && inside(local(off)) && (port.radius || 900) / far > .012 / zoom) extra.push({ kind: 'station', id: port.id ?? port.name });
  }
  const { ringSystem: ring } = planet;
  return {
    field: giant ? null : planet, R: planet.R, eye: plain(eye), up: plain(up), right, above, ahead, tan, floor, giant, air: planet.atmoDensity > .02,
    marks, sun: plain(sun), key: key && local(key), morning: hour < 12, hidden, suns, bodies, ring: ring?.present ? [ring.innerRadiusRatio, ring.outerRadiusRatio] : null,
    cover: sky?.coverage ?? 0, falling: falling(sky), extra, full: planet.fullMaxFreq,
  };
}

/** What sheetOf() asks of a world. */
export function worldFacts(planet, system, marks) {
  const kin = system.planets.filter((body) => body.parentPlanet === planet).length;
  return { giant: !!planet.isGasGiant, kinds: marks.filter(({ sort }) => sort === 'first').map(({ kind }) => kind), air: planet.atmoDensity > .02, wet: !!planet.weatherField?.synoptic && !!planet.hasLiquid,
    alive: (planet.type === 'lush' || planet.type === 'ocean') && planet.liquid === 'water', rings: !!planet.ringSystem?.present, moons: kin, parent: !!planet.parentPlanet, suns: system.starViews.length };
}
