// What is put before the sun and round it (src/eclipse.js), told by numbers.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import '../src/webgpu/world/materials/index.js';
import { EclipseSky, limbAir } from '../src/eclipse.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z), AU = 4.2e9, R = 7.4e6;
const spec = { radiusRender: 1.46e7 }, light = { sources: [{ irradianceFraction: 1 }], radianceScale: 3.2 };
const star = { spec, positionUniv: V(AU, 0, 0), baseColor: new THREE.Color(1, .92, .84), group: new THREE.Group() };
const world = (R, at, extra = {}) => ({ R, posUniv: at, group: new THREE.Group(), atmoDensity: .9, atmoModel: { profile: { rayleighScaleHeightMeters: 5760 } }, isGasGiant: true, ...extra });
const giant = world(R, V(0, 0, 0)), moon = world(1.2e6, V(-5.9e7, 0, 0), { isGasGiant: false });
const system = { starViews: [star], planets: [giant, moon], stellarLightFieldFrom: () => light };
const scene = new THREE.Scene(), sky = new EclipseSky(scene);
// `apart`: how far the sun stands from the middle of the giant, in degrees; from the ground of the moon, sun high
const look = (apart, options = {}) => {
  const a = apart * Math.PI / 180, far = 5.9e7;
  star.positionUniv.set(-far + AU * Math.cos(a), AU * Math.sin(a), 0);
  const eye = V(-far, 0, 0); moon.posUniv.set(-far - 1.2e6 * .4, -1.2e6 * Math.sqrt(1 - .16), 0);
  return sky.update(system, eye, { nearest: moon, pixel: .001, air: 1, ...options });
};
const crown = () => sky.crowns[0]?.mesh.visible ? sky.crowns[0].uniforms.uSun.value.y : 0, dusk = () => sky.dusks[0]?.mesh.visible ? sky.dusks[0].uniforms.uSun.value.w : 0;

// Its limb stands in the sky long before it takes the sun; the crown and the dusk come only with the shadow.
assert.equal(look(64).rims, 0);
assert.deepEqual(look(9), { rims: 1, crowns: 0, dusk: 0 });
assert.equal(look(3).crowns, 1);
assert.ok(crown() > .99 && dusk() > .04);
assert.equal(sky.rims[0].mesh.parent, giant.group);

// Going in, both only ever grow, and never by a jump that the eye would see.
let was = [0, 0];
for (let apart = 7.6; apart > 6.6; apart -= .0004) {     // (a tenth of a second or less, for any moon)
  look(apart); const now = [crown(), dusk() / .05];
  for (const k of [0, 1]) assert.ok(now[k] >= was[k] - 1e-6 && now[k] - was[k] < .06, `${k ? 'dusk' : 'crown'} at ${apart.toFixed(3)}: ${was[k]} -> ${now[k]}`);
  was = now;
}
// While another sun is up it stays day: next to nothing of the crown, no dusk, and the limb still made out.
{
  const other = { spec, positionUniv: V(0, 0, 0), baseColor: new THREE.Color(1, .92, .84), group: new THREE.Group() };
  system.starViews = [star, other]; light.sources = [{ irradianceFraction: .5 }, { irradianceFraction: .5 }];
  other.positionUniv.set(-5.9e7, AU * .8, AU * .6); look(3);
  assert.ok(crown() > .01 && crown() < .05 && dusk() === 0 && sky.rims[0].uniforms.uSun.value.w > .4, 'by the light of the other');
  other.positionUniv.set(-5.9e7, -AU * .8, AU * .6); look(3); assert.ok(crown() > .99 && dusk() > .04, 'the other is down');
  system.starViews = [star]; light.sources = [{ irradianceFraction: 1 }]; look(3);
}
// Out in space there is no dusk; and no rim without air.
assert.deepEqual(look(3, { air: 0 }), { rims: 1, crowns: 1, dusk: 0 });
assert.equal(limbAir({ R, atmoDensity: 0 }), null);
giant.atmoDensity = 0; assert.equal(look(3).rims, 0);
console.log('PASS: eclipse sky (limb, crown and dusk come and go without a jump)');
