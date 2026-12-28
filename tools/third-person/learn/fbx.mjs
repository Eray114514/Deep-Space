// A take of the O3DE MotionMatching gem (Apache-2.0 or MIT), read once and kept
// as plain numbers: node tools/third-person/learn/fbx.mjs Walk1 [...]
// Metres, y up, -z ahead and x to the right, as the game has it.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import * as THREE from '../../../node_modules/three/build/three.module.js';

const DIR = 'assets-src/mocap/o3de', KEPT = `${DIR}/kept`;
export const JOINTS = { hips: 'C_pelvis_JNT', low: 'C_spine_01_JNT', mid: 'C_spine_02_JNT', high: 'C_spine_03_JNT', chest: 'C_spine_04_JNT', neck: 'C_neck_01_JNT', head: 'C_head_JNT', ...Object.fromEntries(['L', 'R'].flatMap((s) => [['collar', 'clavicle'], ['shoulder', 'arm'], ['elbow', 'elbow'], ['hand', 'wrist'], ['knuckle', 'middle_root'], ['thumb', 'thumb_01'], ['hip', 'leg'], ['knee', 'knee'], ['ankle', 'foot'], ['toe', 'toe']].map(([k, n]) => [`${k}${s}`, `${s}_${n}_JNT`]))) };
const names = Object.keys(JOINTS);

async function convert(file) {
  globalThis.window ??= globalThis;
  const { FBXLoader } = await import('../../../node_modules/three/examples/jsm/loaders/FBXLoader.js');
  const b = readFileSync(`${DIR}/${file}.fbx`), g = new FBXLoader().parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), '');
  const clip = g.animations[0], byName = {}; g.traverse((o) => { byName[o.name] ??= o; });
  // only the bones that lead to one of these
  const keep = new Set(); for (const n of names) for (let o = byName[JOINTS[n]]; o; o = o.parent) keep.add(o);
  g.traverse((o) => { if (keep.has(o)) o.children = o.children.filter((c) => keep.has(c)); });
  const n = Math.round(clip.duration * 60) + 1, out = new Float32Array(names.length * 7 * (n + 1)), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  const put = (f) => { g.updateMatrixWorld(true); names.forEach((k, j) => { byName[JOINTS[k]].matrixWorld.decompose(p, q, s); out.set([p.x / 100, p.y / 100, p.z / 100, q.x, q.y, q.z, q.w], (f * names.length + j) * 7); }); };
  put(0); // as it is bound
  const mixer = new THREE.AnimationMixer(g); mixer.clipAction(clip).play();
  for (let f = 0; f < n; f++) { mixer.setTime(Math.min(f / 60, clip.duration - 1e-4)); put(f + 1); }
  mkdirSync(KEPT, { recursive: true }); writeFileSync(`${KEPT}/${file}.bin`, Buffer.from(out.buffer));
}

/** { n, at: { joint: [x, y, z, ...] }, turn: { joint: [...] }, bound: { at, turn } }, half way round so that -z is ahead. */
export function kept(file) {
  const b = readFileSync(`${KEPT}/${file}.bin`), d = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), J = names.length, n = d.length / 7 / J - 1;
  const V = THREE.Vector3, Q = THREE.Quaternion, at = {}, turn = {}, bound = { at: {}, turn: {} }, half = new Q(0, 1, 0, 0);
  names.forEach((k, j) => {
    const place = (f) => { const i = (f * J + j) * 7; return new V(-d[i], d[i + 1], -d[i + 2]); }, round = (f) => { const i = (f * J + j) * 7; return half.clone().multiply(new Q(d[i + 3], d[i + 4], d[i + 5], d[i + 6])); };
    bound.at[k] = place(0); bound.turn[k] = round(0);
    at[k] = Array.from({ length: n }, (_, f) => place(f + 1)); turn[k] = Array.from({ length: n }, (_, f) => round(f + 1));
  });
  return { file, n, dt: 1 / 60, at, turn, bound };
}
export const have = (file) => existsSync(`${KEPT}/${file}.bin`);
if (process.argv[1]?.endsWith('fbx.mjs')) for (const f of process.argv.slice(2)) if (!have(f)) { await convert(f); console.log('kept', f); }
