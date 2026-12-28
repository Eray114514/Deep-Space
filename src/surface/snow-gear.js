// PTARMIGAN: what is worn on snow. A board with two seats for the boots and two
// small engines in its split tail, a pair of skis with one engine each, their
// poles, and the snow an edge throws up. Not in the game yet: nothing imports
// this but tools/rover-lab.page.js.
//
// Pieces come from assets/rover/slope.glb (tools/blender/rover/slope.py): nose
// to -Z, the base of what lies flat at y = 0.
import * as THREE from 'three';
import { Machine } from '../rover/model.js';
import { WheelDust } from '../rover/dust.js';

const { clamp, lerp, smoothstep } = THREE.MathUtils;
const X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();

/** Where the exporter stood the pieces of a kind, in the order it drew them. */
const placesOf = (kit, part) => kit.places.filter((p) => p.part === part).map((p) => new THREE.Matrix4().fromArray(p.matrix));
const set = (node, matrix) => { matrix.decompose(node.position, node.quaternion, node.scale); node.userData.rest = node.quaternion.clone(); return node; };

export class SnowBoard extends Machine {
  constructor(kit) {
    super(kit);
    this.root.name = 'snowboard';
    this.part('board', { whole: true });
    const [backs, clasps] = [placesOf(kit, 'back'), placesOf(kit, 'clasp')];
    // front, then rear; a boot stands on `sole`, its toes to -Z
    this.seats = placesOf(kit, 'binding').map((place, k) => {
      const seat = set(this.part('binding', { whole: true }), place), into = _m.copy(place).invert().clone();
      const back = set(this.part('back', { parent: seat, whole: true }), into.clone().multiply(backs[k])), clasp = set(this.part('clasp', { parent: seat, whole: true }), into.clone().multiply(clasps[k]));
      const sole = new THREE.Object3D(); sole.name = 'sole'; sole.position.y = kit.points.sole; seat.add(sole);
      return { node: seat, back, clasp, sole };
    });
    this.nozzles = placesOf(kit, 'nozzle').map((place) => this.#jet(set(this.part('nozzle', { whole: true }), place)));
  }

  /** A flame starts at `jet` and leaves along its -Z. */
  #jet(node) { return jetIn(node, .042); }

  /** One seat: `open` lets the clasp up and the boot out, `fold` lays the back down for carrying. */
  seat(k, { open = 0, fold = 0 } = {}) {
    const { back, clasp } = this.seats[k];
    clasp.quaternion.copy(clasp.userData.rest).multiply(_q.setFromAxisAngle(Z, 1.75 * open));
    back.quaternion.copy(back.userData.rest).multiply(_q.setFromAxisAngle(X, -1.38 * fold));
  }

  /** Both bells: `down` in radians from straight aft, `turn` one against the other. */
  aim(down = .20, turn = 0) {
    this.nozzles.forEach((n, i) => n.quaternion.setFromAxisAngle(X, down + (i ? -turn : turn)));
  }
}

/** The mouth of a bell, and which way it blows. */
function jetIn(node, mouth) {
  const jet = new THREE.Object3D(); jet.name = 'jet'; jet.position.z = mouth; jet.rotation.y = Math.PI; node.add(jet); node.userData.jet = jet;
  return node;
}

export class Skis extends Machine {
  constructor(kit) {
    super(kit);
    this.root.name = 'skis';
    this.pair = [-1, 1].map((side) => { const node = this.part('ski', { whole: true }); node.position.x = side * .115; return node; });
    this.poles = [-1, 1].map((side) => { const node = this.part('pole', { whole: true }); node.position.set(side * .42, 0, -.22); return node; });
    const [at, way] = kit.points.skiJet;
    this.jets = this.pair.map((ski) => { const jet = new THREE.Object3D(); _a.fromArray(way); jet.position.fromArray(at).addScaledVector(_a, .034); jet.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, -1), _a); ski.add(jet); return jet; });
  }
}

/**
 * The snow an edge throws up: a sheet that leaves the edge along its whole
 * length and falls in an arc, the clods that fly out ahead of it, and the
 * powder that comes off it and hangs.
 * In the frame of `patch`, like the dust of the wheels.
 */
export class EdgeSpray {
  constructor(scene) {
    this.sheet = new WheelDust(scene, { count: 420, kind: 'spray' }); this.powder = new WheelDust(scene, { count: 160, kind: 'snow' }); this.grain = new WheelDust(scene, { count: 1100, kind: 'grain' });
    this.sheet.colour.setRGB(.97, .98, 1); this.powder.colour.setRGB(.94, .96, .99); this.grain.colour.setRGB(1.25, 1.25, 1.25);
    this.due = [0, 0, 0];
  }

  /**
   * from, to: the ends of the edge that is in the snow; velocity: of the board;
   * out: along the snow, away from the turn; press: 0..1, how hard it is pushed sideways.
   */
  update(dt, { from, to, velocity, out, up, press }, patch, light, gravity) {
    const { sheet, powder, grain } = this, fast = velocity.length(), slip = clamp(press, 0, 1), rate = slip * smoothstep(fast, 1.5, 14);
    this.due[0] += dt * rate * 620; this.due[1] += dt * rate * 70; this.due[2] += dt * rate * 1050;
    while (this.due[0] >= 1) {
      this.due[0]--;
      const u = Math.sqrt(sheet.random()), hard = (.55 + .45 * u) * (.65 + .5 * sheet.random());      // most of it from behind the back foot
      _a.lerpVectors(from, to, u).addScaledVector(out, .02);
      _b.copy(velocity).multiplyScalar(lerp(.30, .52, sheet.random())).addScaledVector(out, hard * (1.2 + .26 * fast) * slip).addScaledVector(up, hard * (.9 + .16 * fast) * slip);
      sheet.puff(_a.x, _a.y, _a.z, _b.x, _b.y, _b.z, .5 + .5 * slip, .45 + .5 * sheet.random() * slip);
    }
    while (this.due[1] >= 1) {
      this.due[1]--;
      _a.lerpVectors(from, to, .5 + .5 * powder.random()).addScaledVector(out, .3 + .5 * powder.random()).addScaledVector(up, .15);
      _b.copy(velocity).multiplyScalar(.22).addScaledVector(out, 1.6 * powder.random()).addScaledVector(up, .4);
      powder.puff(_a.x, _a.y, _a.z, _b.x, _b.y, _b.z, .34 * slip, .8);
    }
    while (this.due[2] >= 1) {
      this.due[2]--;
      const u = Math.sqrt(grain.random()), hard = .5 + 1.0 * grain.random() ** 1.6;
      _a.lerpVectors(from, to, u).addScaledVector(out, .03);
      _b.copy(velocity).multiplyScalar(lerp(.35, .66, grain.random())).addScaledVector(out, hard * (1.5 + .30 * fast) * slip).addScaledVector(up, hard * (1.1 + .20 * fast) * slip * (.6 + .6 * grain.random()));
      grain.puff(_a.x, _a.y, _a.z, _b.x, _b.y, _b.z, 1.2, .4 + 1.5 * grain.random() ** 3);
    }
    for (const d of [sheet, powder, grain]) d.update(dt, null, patch, light, gravity);
  }
}
