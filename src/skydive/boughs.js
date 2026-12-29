import * as THREE from 'three';

// Coming down among trees: a trunk stops whoever flies into it and lets him slip
// round it, and the leaves of a crown take of his speed while he goes through.
// The shapes are the ones the ship and the car run into (TreeStrikes.describe).

const HIGH = 75;                       // metres off the ground above which there is no tree to meet
const ABOUT = 24, FRESH = 10;          // metres: how far around they are asked for, and how far one goes before they are asked for again
const WIDE = .32, WING = 6.4;          // half of a man's width; how far over his head the wing is
const GIVES = .22;                     // of the speed he goes into a trunk with, what he comes off it with
const EVERY = 1.1;                     // metres of leaves from one rustle to the next
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const _off = new THREE.Vector3(), _out = new THREE.Vector3(), _step = new THREE.Vector3(), _foot = new THREE.Vector3();

/** How deep in the leaves of `tree` a point is that stands `off` from its foot: 0 outside, 1 well inside. */
export function leavesAt(tree, off) {
  const h = off.x * tree.up[0] + off.y * tree.up[1] + off.z * tree.up[2], low = tree.base * tree.height, tall = tree.height - low;
  const v = 2 * (h - low) / tall - 1;
  if (v < -1 || v > 1) return 0;
  const aside = Math.max(0, off.lengthSq() - h * h) / (tree.crown * tree.crown);
  return clamp(1.7 * (1 - v * v - aside), 0, 1);
}

export class Boughs {
  constructor() { this.trees = []; this.about = null; this.brushed = 0; this.met = { leaves: 0, wing: 0, turn: 0, blow: 0, knock: new THREE.Vector3(), trunk: null, rustle: null }; }

  /** The trees around the ground under him, as the field has them now. */
  gather(strikes, at) {
    const forest = strikes?.forest, field = forest?.field, known = this.about;
    if (!field?.cells?.length || forest.planet !== strikes.planet) { this.trees = []; this.about = null; return; }
    if (known && known.revision === field.revision && known.boxes === field.boxVersion && known.density === forest.density && known.at.distanceToSquared(at) < FRESH * FRESH) return;
    const species = forest.speciesForField(strikes.planet);
    this.trees = field.nearby(at, ABOUT, 1, forest.density).map((plant) => {
      const tree = strikes.describe(plant, species[plant.species]);
      if (tree) tree.plant = plant;
      return tree;
    }).filter(Boolean);
    this.about = { at: at.clone(), revision: field.revision, boxes: field.boxVersion, density: forest.density };
  }

  /**
   * After a step of `dt` that brought him to `pos` (his eyes) at `vel`: both are put right.
   * Returns what he met: `leaves` around him and `wing` around the wing, 0 to 1; the `knock` a trunk
   * gave him (m/s), and `turn`, which way it is shorter round it (1 to the right of `ahead`).
   */
  meet(strikes, pos, vel, up, ahead, { agl, eye, dt }) {
    const { met } = this;
    met.leaves = met.wing = met.turn = met.blow = 0; met.knock.set(0, 0, 0); met.trunk = met.rustle = null;
    if (agl > HIGH || !(dt > 0)) return met;
    if (strikes) this.gather(strikes, _foot.copy(pos).addScaledVector(up, -agl - eye));
    if (!this.trees.length) return met;
    const way = vel.length() * dt, steps = clamp(Math.ceil(way / .25), 1, 16);
    pos.addScaledVector(vel, -dt);
    for (let i = 0; i < steps; i++) {
      pos.addScaledVector(vel, dt / steps);
      for (const tree of this.trees) this.trunk(strikes, tree, pos, vel, ahead, up, eye);
    }
    let deep = null;
    for (const tree of this.trees) {
      if (tree.plant && strikes?.poseOf(tree.plant.id)) continue;
      _off.copy(pos).sub(tree.root).addScaledVector(up, -.35 * eye);
      const leaves = leavesAt(tree, _off);
      if (leaves > met.leaves) { met.leaves = leaves; deep = tree; }
      met.wing = Math.max(met.wing, leavesAt(tree, _off.addScaledVector(up, WING)));
    }
    if (met.leaves > 0) {
      const down = vel.dot(up);
      vel.addScaledVector(up, -down).multiplyScalar(Math.exp(-1.6 * met.leaves * dt)).addScaledVector(up, down * Math.exp(-1.1 * met.leaves * dt));
      this.brushed += met.leaves * way;
      if (this.brushed > EVERY) { this.brushed = 0; met.rustle = { tree: deep, size: clamp(met.leaves * way / dt / 11, .25, 1.5) }; }
    }
    return met;
  }

  trunk(strikes, tree, pos, vel, ahead, up, eye) {
    _off.copy(pos).sub(tree.root);
    const h = _off.x * tree.up[0] + _off.y * tree.up[1] + _off.z * tree.up[2];
    if (h < 0 || h - eye > .92 * tree.height) return;
    _out.set(tree.up[0], tree.up[1], tree.up[2]).multiplyScalar(-h).add(_off);
    const far = _out.length(), reach = WIDE + tree.radius * (1 - .8 * clamp((h - .5 * eye) / tree.height, 0, 1));
    if (far >= reach) return;
    // (one that went over does not stand here, and of one that broke there is the stump)
    const struck = tree.plant ? strikes?.poseOf(tree.plant.id) : null;
    if (struck && !(struck.broke > h - eye)) return;
    if (far < 1e-4) _out.copy(vel).addScaledVector(up, -vel.dot(up)).negate().normalize(); else _out.multiplyScalar(1 / far);
    pos.addScaledVector(_out, reach - far);
    const { met } = this, into = -vel.dot(_out);
    met.turn = _step.crossVectors(ahead, up).dot(_out) >= 0 ? 1 : -1;
    if (ahead.dot(_out) > .2) met.turn = 0;
    if (into <= 0) return;
    const hard = into > 1.2 ? 1 + GIVES : 1;
    vel.addScaledVector(_out, into * hard); met.knock.addScaledVector(_out, into * hard);
    if (into > met.blow && into > 1.2) { met.blow = into; met.trunk = { tree, way: _out.clone().negate(), up: Math.max(.3, h - .4 * eye) }; }
  }
}
