// The water close about the eye, as rings of a mesh that goes with it.
//
// The near patch (near-water-patch.js) lies still on the planet with four metres
// between its corners. That does for the swell. A wave of the wind is ten metres
// long, and stands before the next one: seen from a man's height it is the waves'
// own outline that makes a sea of it. These rings are a hand wide at one's feet
// and as wide as the patch's cells where they give over to it.
//
// The mesh holds no places, only which way each corner lies from the eye and which
// ring it is on. The vertex shader does the rest (ocean-wgsl.js): it alone knows
// how the sea lies this frame.
import * as THREE from 'three';

export const SEA_RINGS = 440, SEA_SPOKES = 768;
const REACH = 340, HIGHEST = 130;   // metres

let shared;
function geometry() {
  if (shared) return shared;
  const row = SEA_SPOKES + 1, position = new Float32Array((SEA_RINGS + 1) * row * 3), index = new Uint32Array(SEA_RINGS * SEA_SPOKES * 6);
  for (let i = 0, p = 0; i <= SEA_RINGS; i++) for (let j = 0; j < row; j++) {
    const a = (j % SEA_SPOKES) / SEA_SPOKES * Math.PI * 2;
    position[p++] = Math.cos(a); position[p++] = Math.sin(a); position[p++] = i / SEA_RINGS;
  }
  // From the feet outwards, so that a near wave hides the far ones before they are lit
  for (let i = 0, p = 0; i < SEA_RINGS; i++) for (let j = 0; j < SEA_SPOKES; j++) {
    const a = i * row + j, b = a + 1, c = a + row, d = c + 1;
    index[p++] = a; index[p++] = b; index[p++] = c; index[p++] = b; index[p++] = d; index[p++] = c;
  }
  shared = new THREE.BufferGeometry();
  shared.setAttribute('position', new THREE.BufferAttribute(position, 3));
  shared.setIndex(new THREE.BufferAttribute(index, 1));
  shared.boundingSphere = new THREE.Sphere(new THREE.Vector3(), Infinity);
  return shared;
}

const _toward = new THREE.Vector3(), _up = new THREE.Vector3(), _x = new THREE.Vector3(), _y = new THREE.Vector3(), _at = new THREE.Vector3();

export class SeaRings {
  constructor(planet, material, patch) {
    this.planet = planet; this.patch = patch;
    this.state = material.userData.seaRing = { reach: 0, bend: 1.7, toward: new THREE.Vector3(), shore: 0,
      // how deep the sea is where it was last asked, and by how much more with every metre on
      deep: 30, at: new THREE.Vector3(), fall: new THREE.Vector3() };
    this.mesh = new THREE.Mesh(geometry(), material);
    this.mesh.name = `sea-rings:${planet.name}`;
    this.mesh.visible = false; this.mesh.frustumCulled = false;
    this.mesh.castShadow = false; this.mesh.receiveShadow = true; this.mesh.renderOrder = 1;
    this.mesh.userData.stands = true; this.mesh.raycast = () => {};
    planet.group.add(this.mesh);
    this.look = 0;
  }

  update(eye, focused, dt = 1 / 60) {
    const height = eye.length() - this.planet.seaRadius, { state, patch } = this;
    const on = focused && height < HIGHEST && height > -3 && patch.mesh.visible && !patch._showingSurvey && state.ready === true;
    state.reach = on ? REACH : 0;
    // How wide the inner rings are is a matter of how far below the eye they are
    const bend = Math.min(40, Math.max(0.9, height)); state.bend += (bend - state.bend) * Math.min(1, dt * 6);
    this.mesh.visible = on;
    if (!on || (this.look -= dt) > 0) return;
    // Waves turn in towards a shore: which way it lies, from the bed about the eye
    this.look = 0.5;
    _up.copy(eye).normalize(); _x.crossVectors(Math.abs(_up.y) < 0.9 ? _y.set(0, 1, 0) : _y.set(1, 0, 0), _up).normalize(); _y.crossVectors(_up, _x);
    const r = this.planet.seaRadius, sea = this.planet.seaLevel;
    const bed = (x, y) => this.planet.height(_at.copy(_up).multiplyScalar(r).addScaledVector(_x, x).addScaledVector(_y, y).normalize(), this.planet.fullMaxFreq) - sea;
    const here = bed(0, 0), east = bed(140, 0), west = bed(-140, 0), north = bed(0, 140), south = bed(0, -140), held = (h) => Math.min(12, Math.max(-60, h));
    state.deep = -here; state.at.copy(_up).multiplyScalar(r); state.fall.copy(_x).multiplyScalar((west - east) / 280).addScaledVector(_y, (south - north) / 280);
    const a = held(east) - held(west), b = held(north) - held(south), l = Math.hypot(a, b);
    _toward.copy(_x).multiplyScalar(a).addScaledVector(_y, b);
    const near = l > 0.5 ? Math.min(1, l / 6) * Math.min(1, Math.max(0, 1 - (-held(here) - 14) / 40)) : 0;
    if (l > 0.5) state.toward.copy(_toward.multiplyScalar(1 / l));
    state.shore = 0.85 * near;
  }

  dispose() { this.planet.group.remove(this.mesh); }
}
