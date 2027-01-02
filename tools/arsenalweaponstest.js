// Pure-Node checks of what a tool in the hand is made with: the arm that is put on it,
// the light its glass reads, and the 48 kHz stereo sounds of what it hits.
//   node tools/arsenalweaponstest.js
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import {
  createRightHandRig,
  SHARED_LENS_SUN,
  SHARED_LENS_SKY,
  setLensEnvironment,
} from '../src/weapons/viewmodel-kit.js';
import {
  WEAPON_SOUND_TABLE,
  renderWeaponSound,
} from '../src/weapons/weapon-sfx.js';
import { explorerModel } from '../src/surface/explorer/model.js';
import { ToolArm } from '../src/surface/explorer/tool-arm.js';

// The suit and its gloves come as files: hand them over as the page would get them.
globalThis.fetch = async (path) => new Response(readFileSync(new URL('../assets/explorer/' + path.split('?')[0].split('/').at(-1), import.meta.url)));

let passed = 0;
let failed = 0;

function check(ok, msg) {
  if (ok) {
    passed++;
    console.log(`PASS: ${msg}`);
  } else {
    failed++;
    console.error(`FAIL: ${msg}`);
  }
}

// ----------------------------------------------------------------------------
// 1. Shared Viewmodel Kit & Lens Environment
// ----------------------------------------------------------------------------
console.log('\n--- 1. Viewmodel Kit ---');
{
  // The arm that is put on a hand's node: the wrist where the node has it, bones of
  // the suit's own lengths, and nothing torn at the elbow.
  const { group, setTriggerFinger } = createRightHandRig();
  const parts = await explorerModel();
  const plain = new THREE.MeshBasicMaterial(), arm = new ToolArm(group, { parts, suit: plain, glove: plain });
  const reach = arm.elbow.distanceTo(new THREE.Vector3(0, 0, .022));
  check(Math.abs(reach - .278) < 1e-3 && Math.abs(arm.shoulder.distanceTo(arm.elbow) - .30) < 1e-3, `the arm has its own lengths (${reach.toFixed(3)} m to the elbow)`);
  const tip = (pull) => { setTriggerFinger(pull); arm.update(); return arm.fingers.joints.at[0][3].clone(); };
  check(tip(0).distanceTo(tip(1)) > .02, 'the trigger finger goes with the trigger');
  const { index, attributes: { position } } = arm.sleeve.geometry, v = new THREE.Vector3(), box = new THREE.Box3();
  for (let i = 0; i < index.count; i++) box.expandByPoint(arm.sleeve.applyBoneTransform(index.getX(i), v.fromBufferAttribute(position, index.getX(i))));
  const size = box.getSize(v).length();
  check(index.count > 9000 && size > .35 && size < .75, `one sleeve of the suit, ${index.count / 3} triangles, ${size.toFixed(2)} m across`);

  const sun = SHARED_LENS_SUN.dir;
  setLensEnvironment({
    sunDir: [0.2, 0.8, 0.5],
    sunColor: [1.0, 0.92, 0.78],
    skyZenith: [0.08, 0.18, 0.42],
    skyHorizon: [0.85, 0.58, 0.36],
    skyHorizonAway: [0.18, 0.26, 0.38],
    worldUp: [0, 1, 0],
  });
  check(
    SHARED_LENS_SUN.dir === sun && Math.abs(sun.y - .8 / Math.hypot(.2, .8, .5)) < 1e-6
      && Math.abs(SHARED_LENS_SKY.zenith.b - 0.42) < 1e-6,
    'setLensEnvironment updates SHARED_LENS_SUN and SHARED_LENS_SKY where the glass reads them'
  );

}

// ----------------------------------------------------------------------------
// 2. Synthesized Stereo 48 kHz Weapon Audio (`WEAPON_SOUND_TABLE`)
// ----------------------------------------------------------------------------
console.log('\n--- 2. Synthesized Weapon Audio ---');

const EXPECTED_SOUNDS = ['blast', 'glass_crack', 'glass_shatter', 'hitmarker'];
check(Object.keys(WEAPON_SOUND_TABLE).join() === EXPECTED_SOUNDS.join(), 'nothing is kept that nobody plays');

for (const soundName of EXPECTED_SOUNDS) {
  const rendered = renderWeaponSound(soundName, 0);
  const renderedV1 = renderWeaponSound(soundName, 1);
  const validStruct = Boolean(
    rendered
      && rendered.sr === 48000
      && Array.isArray(rendered.ch)
      && rendered.ch.length === 2
      && rendered.ch[0] instanceof Float32Array
      && rendered.ch[1] instanceof Float32Array
      && rendered.ch[0].length === rendered.ch[1].length
      && rendered.ch[0].length > 1000
      && renderedV1
  );

  let nonFinite = 0;
  let peak = 0;
  let sumL = 0;
  let sumR = 0;
  if (validStruct) {
    const [L, R] = rendered.ch;
    for (let i = 0; i < L.length; i++) {
      const l = L[i], r = R[i];
      if (!Number.isFinite(l) || !Number.isFinite(r)) nonFinite++;
      const al = Math.abs(l), ar = Math.abs(r);
      if (al > peak) peak = al;
      if (ar > peak) peak = ar;
      sumL += l * l;
      sumR += r * r;
    }
  }
  const len = validStruct ? rendered.ch[0].length : 1;
  const rmsL = Math.sqrt(sumL / len);
  const rmsR = Math.sqrt(sumR / len);

  check(
    validStruct && nonFinite === 0 && rmsL > 0.004 && rmsR > 0.004 && peak > 0.1 && peak <= 1.000001,
    `SFX ${soundName}: 48 kHz stereo (${(len / 48000).toFixed(2)}s), rmsL=${rmsL.toFixed(3)}, rmsR=${rmsR.toFixed(3)}, peak=${peak.toFixed(3)} <= 1.0`
  );
}

console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
