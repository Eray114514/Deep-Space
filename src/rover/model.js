// ARGALI and STORK put together: which piece goes where, how the running gear
// folds as a wheel rises, and what is worth drawing from how far.
//
// Pieces come from assets/rover/*.glb (tools/blender/rover/export.py). A moving
// piece is drawn once, for the left side; the right side gets its reflection.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { finishTable } from './finishes.js';
import { createSurface, surfaceUniforms } from './surface.js';
import { releaseTable } from '../binary-asset.js';
import { AXLES, RADIUS } from './chassis.js';
import { DOCK } from './dock.js';

const { clamp, lerp } = THREE.MathUtils;
const MOVING = ['wheel', 'arm-low', 'arm-up', 'knuckle', 'strut-barrel', 'strut-rod', 'tie-rod'];
// pivots of the suspension across the hull (out from the middle, up), as drawn at rest
const LOW_IN = [.50, .655], LOW_OUT = [1.135, .475], UP_IN = [.64, .985], UP_OUT = [1.115, .845];
const TOP = [.905, 1.415], FOOT = [1.015, .545], HUB = [1.42, .62];
const RACK = [.62, .78], TIE = [1.135, .70], TIE_AHEAD = -.235;
const HINGE = [.9316, 2.435];
export const NEAR = 34, FAR = 105;

function mirrored(geometry) {
  const out = geometry.clone();
  for (const name of ['position', 'normal']) {
    const a = out.getAttribute(name);
    for (let i = 0; i < a.count; i++) a.setX(i, -a.getX(i));
  }
  const index = out.index.array;
  for (let i = 0; i < index.length; i += 3) { const t = index[i]; index[i] = index[i + 1]; index[i + 1] = t; }
  out.computeBoundingSphere();
  out.computeBoundingBox();
  return out;
}

const kits = new Map();
/** The pieces of one machine, loaded once. */
export function loadKit(name, options) {
  if (!kits.has(name)) {
    kits.set(name, releaseTable(`/assets/rover/${name}.glb`, options).then((data) => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(data, '/assets/rover/')).then(({ scene }) => {
      const pieces = new Map(), extras = scene.userData;
      scene.traverse((o) => {
        if (!o.isMesh) return;
        // GLTFLoader takes the dots out of names it hands to the animation system
        pieces.set(o.userData.name || o.name, o.geometry);
        o.material.dispose();
      });
      return { pieces, places: extras.places, points: extras.points, rows: finishTable(extras.finishes), finishes: extras.finishes, flipped: new Map() };
    }).catch((error) => { kits.delete(name); throw error; }));
  }
  return kits.get(name);
}

const PANE = .5;

/** What both machines share: pieces with three levels of detail and one set of lamps. */
export class Machine {
  constructor(kit, screen = null) {
    this.kit = kit;
    this.root = new THREE.Group();
    this.uniforms = surfaceUniforms();
    const { rows } = kit, { uniforms } = this;
    this.materials = {
      body: createSurface({ rows, uniforms }),
      cab: createSurface({ rows, uniforms, more: { uPane: { value: PANE } } }),   // behind the panes
      wheel: createSurface({ rows, uniforms, turning: true }),
      glass: createSurface({ rows, uniforms, kind: 'glass' }),
      ...(screen ? { screen: createSurface({ rows, uniforms, kind: 'screen', screen, more: { uPane: { value: PANE } } }) } : {}),
    };
    this.levels = { near: [], hull: [], far: [], inside: [], glass: [] };
    this.detail = '';
  }

  piece(name, flip = false) {
    const { pieces, flipped } = this.kit;
    const geometry = pieces.get(name);
    if (!geometry || !flip) return geometry;
    if (!flipped.has(name)) flipped.set(name, mirrored(geometry));
    return flipped.get(name);
  }

  /** Every level of one piece, under a node of its own. whole: small as it is, it is seen from far. */
  part(name, { flip = false, parent = this.root, inside = false, material = inside ? this.materials.cab : this.materials.body, whole = false } = {}) {
    const node = new THREE.Group();
    node.name = name;
    parent.add(node);
    const add = (suffix, level, m = material, shadow = true) => {
      const geometry = this.piece(name + suffix, flip);
      if (!geometry) return null;
      const mesh = new THREE.Mesh(geometry, m);
      mesh.name = name + suffix;
      mesh.castShadow = shadow;
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      node.add(mesh);
      this.levels[level].push(mesh);
      return mesh;
    };
    add('', inside ? 'inside' : 'hull', material, !inside);
    add('.fine', inside ? 'inside' : whole ? 'hull' : 'near', material, false);
    if (!inside) add('.far', 'far');
    add('.glass', 'glass', this.materials.glass, false);
    if (this.materials.screen) add('.screen', 'inside', this.materials.screen, false);
    return node;
  }

  /** `distance` of the eye; `within`: it is in the cab. */
  setDetail(distance, within = false) {
    this.far = distance;
    const detail = within ? 'within' : distance < NEAR ? 'near' : distance < FAR ? 'mid' : 'far';
    if (detail === this.detail) return;
    this.detail = detail;
    const { near, hull, far, inside, glass } = this.levels;
    for (const m of near) m.visible = detail === 'near' || detail === 'within';
    for (const m of hull) m.visible = detail !== 'far';
    for (const m of far) m.visible = detail === 'far';
    for (const m of inside) m.visible = detail !== 'far';
    for (const m of glass) m.visible = true;
  }

  setEnvironment(texture, intensity, fog) {
    this.materials.wheel.userData.rover.uniforms.uUp.value.copy(this.uniforms.uUp.value).multiplyScalar(.01);
    for (const m of Object.values(this.materials)) {
      if (m.envMap !== texture) { m.envMap = texture; m.needsUpdate = true; }
      m.envMapIntensity = intensity;
      if (fog !== undefined) m.fog = fog;
    }
  }

  dispose() {
    this.root.removeFromParent();
    for (const m of Object.values(this.materials)) m.dispose();
  }
}

const spin = (p, c, a) => { const s = Math.sin(a), k = Math.cos(a), x = p[0] - c[0], y = p[1] - c[1]; return [c[0] + x * k - y * s, c[1] + x * s + y * k]; };
const span = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const angle = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]);
const UPPER = span(UP_IN, UP_OUT), POST = span(LOW_OUT, UP_OUT), POST_AT = angle(LOW_OUT, UP_OUT), UP_AT = angle(UP_IN, UP_OUT), STRUT_AT = angle(FOOT, TOP);

/** The two wishbones and what hangs between them with the lower one turned by `a`. */
function linkage(a) {
  const low = spin(LOW_OUT, LOW_IN, a);
  const d = span(low, UP_IN), base = angle(UP_IN, low);
  const bend = Math.acos(clamp((UPPER * UPPER + d * d - POST * POST) / (2 * UPPER * d), -1, 1));
  const up = base + bend, top = [UP_IN[0] + UPPER * Math.cos(up), UP_IN[1] + UPPER * Math.sin(up)];
  const tilt = angle(low, top) - POST_AT;
  const hub = spin([low[0] + HUB[0] - LOW_OUT[0], low[1] + HUB[1] - LOW_OUT[1]], low, tilt);
  return { low, top, tilt, hub, upper: up - UP_AT };
}
// wheel travel to the angle of the lower arm
const TABLE = Array.from({ length: 65 }, (_, i) => { const a = lerp(-.62, .48, i / 64); return [linkage(a).hub[1] - HUB[1], a]; });
export function armAngle(travel) {
  let i = 1;
  while (i < 64 && TABLE[i][0] < travel) i++;
  const [y0, a0] = TABLE[i - 1], [y1, a1] = TABLE[i];
  return lerp(a0, a1, clamp((travel - y0) / (y1 - y0), 0, 1));
}

export class Argali extends Machine {
  constructor(kit, screen) {
    super(kit, screen);
    this.part('body');
    this.part('cabin', { inside: true });
    this.doors = [-1, 1].map((side) => {
      const out = { value: 0 }, material = createSurface({ rows: kit.rows, uniforms: this.uniforms, more: { uOpen: out } });
      this.materials[side > 0 ? 'doorR' : 'doorL'] = material;
      const door = new THREE.Group(), leaf = this.part('door', { flip: side > 0, parent: door, material });
      door.position.set(side * HINGE[0], HINGE[1], 0);
      leaf.position.set(-side * HINGE[0], -HINGE[1], 0);
      const marks = this.part(side > 0 ? 'door marks R' : 'door marks L', { parent: door });
      marks.position.copy(leaf.position);
      this.root.add(door);
      return { door, side, open: 0, out };
    });
    this.hands = {};
    for (const place of kit.places) {
      if (!['yoke', 'needle-charge', 'needle-power'].includes(place.part)) continue;
      const node = new THREE.Group();
      new THREE.Matrix4().fromArray(place.matrix).decompose(node.position, node.quaternion, node.scale);
      this.root.add(node);
      this.hands[place.part] = this.part(place.part, { parent: node, inside: true });
    }
    this.corners = [];
    for (let i = 0; i < 6; i++) {
      const side = i % 2 ? 1 : -1, axle = i >> 1, flip = side > 0;
      const corner = { side, axle, travel: 0, steer: 0 };
      for (const name of MOVING) {
        if (name === 'tie-rod' && axle === 1) continue;
        corner[name] = this.part(name, { flip, material: name === 'wheel' ? this.materials.wheel : this.materials.body });
      }
      this.corners.push(corner);
      this.poseCorner(corner, 0, 0, axle * 1.3 + (flip ? .8 : 0));
    }
    this.pose({ yoke: 0, charge: 86, power: 0 });
  }

  /** travel: metres up from rest; steer: radians, right positive; roll: radians the wheel has turned. */
  poseCorner(corner, travel, steer, roll) {
    const { side } = corner, z = AXLES[corner.axle];
    const arm = armAngle(clamp(travel, -.30, .23)), { low, tilt, hub, upper } = linkage(arm);
    // a piece drawn at rest, turned by `a` about its pivot `from`, which has moved to `to`
    const set = (node, from, to, a) => {
      node.rotation.set(0, 0, side * a);
      const s = Math.sin(a), c = Math.cos(a);
      node.position.set(side * (to[0] - (from[0] * c - from[1] * s)), to[1] - (from[0] * s + from[1] * c), z);
    };
    set(corner['arm-low'], LOW_IN, LOW_IN, arm);
    set(corner['arm-up'], UP_IN, UP_IN, upper);
    const foot = spin(FOOT, LOW_IN, arm), lean = angle(foot, TOP) - STRUT_AT;
    set(corner['strut-barrel'], TOP, TOP, lean);
    set(corner['strut-rod'], FOOT, foot, lean);
    // the knuckle turns about the line between its two joints
    _tilt.setFromAxisAngle(FORE, side * tilt);
    _axis.set(side * (UP_OUT[0] - LOW_OUT[0]), UP_OUT[1] - LOW_OUT[1], 0).normalize();
    _turn.setFromAxisAngle(_axis, -steer).premultiply(_tilt);
    const knuckle = corner.knuckle;
    knuckle.quaternion.copy(_turn);
    _pin.set(side * LOW_OUT[0], LOW_OUT[1], 0).applyQuaternion(_turn);
    knuckle.position.set(side * low[0] - _pin.x, low[1] - _pin.y, z - _pin.z);
    const wheel = corner.wheel;
    wheel.quaternion.setFromAxisAngle(SIDE, -roll).premultiply(_turn);
    wheel.position.set(side * (HUB[0] - LOW_OUT[0]), HUB[1] - LOW_OUT[1], 0).applyQuaternion(_turn);
    wheel.position.x += side * low[0]; wheel.position.y += low[1]; wheel.position.z += z;
    if (corner['tie-rod']) {
      const rod = corner['tie-rod'];
      _pin.set(side * (TIE[0] - LOW_OUT[0]), TIE[1] - LOW_OUT[1], TIE_AHEAD).applyQuaternion(_turn);
      const bx = side * (_pin.x + side * low[0]), by = _pin.y + low[1], bz = _pin.z;
      // its inner end slides with the rack, so that the rod keeps its length
      const reach = Math.hypot(TIE[0] - RACK[0], TIE[1] - RACK[1]), dy = by - RACK[1], dz = bz - TIE_AHEAD;
      const ax = bx - Math.sqrt(Math.max(.01, reach * reach - dy * dy - dz * dz));
      _axis.set(side * (TIE[0] - RACK[0]), TIE[1] - RACK[1], 0).normalize();
      rod.quaternion.setFromUnitVectors(_axis, _pin.set(side * (bx - ax), dy, dz).normalize());
      _pin.set(side * RACK[0], RACK[1], TIE_AHEAD).applyQuaternion(rod.quaternion);
      rod.position.set(side * ax - _pin.x, RACK[1] - _pin.y, z + TIE_AHEAD - _pin.z);
    }
  }

  follow(chassis) {
    this.corners.forEach((corner, i) => { const w = chassis.wheels[i]; this.poseCorner(corner, w.q, w.angle, w.turn); });
  }

  /** yoke: -1..1, right positive; charge: percent; power: kW */
  pose({ yoke, charge, power }) {
    this.hands.yoke.rotation.z = -yoke * .80;
    this.hands['needle-charge'].rotation.z = -(-133 + clamp(charge, 0, 100) * 2.66) * Math.PI / 180;
    this.hands['needle-power'].rotation.z = -(-133 + (clamp(power, -100, 300) + 100) * .665) * Math.PI / 180;
  }

  /** side: -1 left, 1 right; open: 0..1 */
  setDoor(side, open) {
    const leaf = this.doors[side > 0 ? 1 : 0];
    if (leaf.open === open) return;
    leaf.open = open;
    leaf.out.value = open;
    leaf.door.rotation.z = side * open * 1.74;
  }
}
const FORE = new THREE.Vector3(0, 0, 1), SIDE = new THREE.Vector3(1, 0, 0);
const _tilt = new THREE.Quaternion(), _turn = new THREE.Quaternion(), _axis = new THREE.Vector3(), _pin = new THREE.Vector3();

/** So much of a rope that its strands are seen: wound of six, each round and with a groove to the next. Down from its origin. */
function laidRope(wide) {
  const round = STRANDS * 6, rows = Math.round(LAID / LAY * 14), p = [], n = [], index = [];
  const at = (a, y) => { const k = (a - y / LAY * 2 * Math.PI) * STRANDS / (2 * Math.PI), u = 2 * (k - Math.floor(k)) - 1; return wide * (.60 + .42 * Math.sqrt(1 - .93 * u * u)); };
  for (let j = 0; j <= rows; j++) for (let i = 0; i < round; i++) {
    const a = i / round * 2 * Math.PI, y = -j / rows * LAID, r = at(a, y), da = (at(a + .02, y) - at(a - .02, y)) / (.04 * r), dy = (at(a, y + 5e-4) - at(a, y - 5e-4)) / 1e-3, l = Math.hypot(1, da, dy);
    p.push(Math.cos(a) * r, y, Math.sin(a) * r); n.push((Math.cos(a) + da * Math.sin(a)) / l, -dy / l, (Math.sin(a) - da * Math.cos(a)) / l);
    if (j) { const b = (i + 1) % round, q = j * round, o = q - round; index.push(o + i, o + b, q + i, o + b, q + b, q + i); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setIndex(index); return g;
}

// ---- the hoist ---------------------------------------------------------------
export { DOCK };
const CABLE = .017, LINE_WIDE = .0062, STRAP_WIDE = .008;
const CLIP = .72, ENDS = .386;                               // the hook of the middle line beside those of a car's; how far over its eye that goes into the line
const LAID = 2.6, LAY = .052, STRANDS = 6;                   // metres of that line which are seen from near: each strand of it, once round in so far
const LIFTS = [[.845, 2.565, -1.02], [.885, 2.322, 2.18]];  // eyes on the rover's roof
const EYES = [[.845, .13, -1.60], [.885, .13, 1.60]];       // where the lines leave the hoist
const POD = [3.35, .95, 3.15], LEG = [2.45, .60, 2.95], BRACE = [1.72, .545, 2.70], ANKLE = 3.365, STROKE = .92, GRIP = -1.02;
const TUCK = 1.53;                                           // how far a leg swings up to lie along the hull

export class Stork extends Machine {
  constructor(kit) {
    super(kit);
    this.part('body');
    this.pods = [];
    this.legs = [];
    for (const fore of [-1, 1]) for (const side of [-1, 1]) {
      const flip = side > 0;
      const pod = this.part('pod', { flip });
      pod.position.set(side * POD[0], POD[1], fore * POD[2]);
      const marks = this.part(flip ? 'pod marks R' : 'pod marks L');
      marks.position.copy(pod.position);
      this.pods.push({ pod, marks, side, fore });
      const leg = { side, fore, flip };
      for (const name of ['leg', 'foot', 'sole', 'brace', 'brace-rod']) leg[name] = this.part(name, { flip });
      this.legs.push(leg);
    }
    this.hooks = LIFTS.flatMap((_, i) => [-1, 1].map((side) => ({ side, i, node: this.part('hook', { flip: side > 0, whole: true }) })));
    const line = new THREE.CylinderGeometry(CABLE, CABLE, 1, 10, 1, true).translate(0, -.5, 0);
    const steel = kit.finishes.indexOf('cable');
    line.setAttribute('_paint', new THREE.BufferAttribute(new Uint8Array(line.attributes.position.count * 4).map((_, i) => [128, steel, 255, 0][i % 4]), 4, true));
    line.setAttribute('_glow', new THREE.BufferAttribute(new Uint8Array(line.attributes.position.count * 4), 4, true));
    this.lines = this.hooks.map(() => {
      const mesh = new THREE.Mesh(line, this.materials.body);
      mesh.castShadow = true;
      this.root.add(mesh);
      return mesh;
    });
    // one line down the middle, for what is lighter than a car, and the two straps of a board under it
    this.eye = this.part('hook', { whole: true }); this.eye.scale.setScalar(CLIP);
    this.thin = [LINE_WIDE, STRAP_WIDE, STRAP_WIDE].map((wide) => { const mesh = new THREE.Mesh(line, this.materials.body); mesh.castShadow = true; mesh.userData.wide = wide / CABLE; this.root.add(mesh); return mesh; });
    // and what somebody who goes up on it sees of it: the rope itself, and the ring at the belt that the hook is in
    const near = (geometry, finish) => {
      const count = geometry.attributes.position.count, k = kit.finishes.indexOf(finish); geometry.setAttribute('_paint', new THREE.BufferAttribute(new Uint8Array(count * 4).map((_, i) => [128, k, 255, 0][i % 4]), 4, true)); geometry.setAttribute('_glow', new THREE.BufferAttribute(new Uint8Array(count * 4), 4, true));
      const mesh = new THREE.Mesh(geometry, this.materials.body); mesh.castShadow = mesh.receiveShadow = true; mesh.visible = false; mesh.frustumCulled = false; this.root.add(mesh); return mesh;
    };
    this.rope = near(laidRope(LINE_WIDE * 1.04), 'steel'); this.ring = near(new THREE.TorusGeometry(.026, .0042, 12, 36).rotateY(Math.PI / 2), 'steel');
    this.setLegs(0);
    this.reel(null);
    this.sling(null);
  }

  #draw(mesh, from, to, less = 0, thick = 1) {
    const length = _pin.copy(to).sub(from).length(), wide = Math.max(thick, (this.far || 0) * .0008 / CABLE);
    mesh.position.copy(from); mesh.scale.set(wide, Math.max(.01, length - less), wide); mesh.quaternion.setFromUnitVectors(DOWN, _pin.divideScalar(Math.max(length, 1e-6)));
  }

  /**
   * The line in the middle: its hook hangs at `at`, in the hoist's own axes, and what hangs on that by two straps at `ends`.
   * Null: it is stowed. belt: where the belt is that it is hooked to, when there is somebody on it, or null.
   */
  sling(at, ends = null, belt = null) {
    this.eye.visible = !!at; this.thin.forEach((mesh, k) => { mesh.visible = !!at && (k === 0 || !!ends); });
    const close = !!at && (this.far || 0) < 26 && _axis.set(0, .10, 0).distanceTo(at) > LAID + 1; this.rope.visible = close; this.ring.visible = !!at && !!belt;
    if (!at) return;
    const ends_ = (ENDS - .03) * CLIP;
    this.eye.position.copy(at); this.#draw(this.thin[0], _axis.set(0, .10, 0), at, close ? ends_ + LAID : ends_, this.thin[0].userData.wide); this.eye.quaternion.copy(this.thin[0].quaternion);
    if (close) { this.rope.quaternion.copy(this.thin[0].quaternion); this.rope.position.set(0, ends_ + LAID, 0).applyQuaternion(this.rope.quaternion).add(at); }
    if (belt) { this.ring.position.copy(at).lerp(belt, .5); this.ring.quaternion.copy(this.eye.quaternion); }
    if (ends) ends.forEach((end, k) => this.#draw(this.thin[k + 1], at, end, 0, this.thin[k + 1].userData.wide));
  }

  /** down: 0 folded along the booms, 1 standing on them. */
  setLegs(down) {
    if (this.legsDown === down) return;
    this.legsDown = down;
    for (const leg of this.legs) {
      const { side, fore } = leg;
      // its hinge lies across: it swings up along the flank, towards the middle
      _tilt.setFromAxisAngle(SIDE, fore * (1 - down) * TUCK);
      const slide = (1 - THREE.MathUtils.smoothstep(down, .5, 1)) * STROKE;
      leg.leg.quaternion.copy(_tilt);
      leg.leg.position.set(side * LEG[0], LEG[1], fore * LEG[2]);
      leg.foot.quaternion.copy(_tilt);
      leg.foot.position.set(0, slide, 0).applyQuaternion(_tilt).add(leg.leg.position);
      // the sole folds back against the leg, its long toe to the outside when it stands
      leg.sole.position.set(0, slide - ANKLE, 0).applyQuaternion(_tilt).add(leg.leg.position);
      leg.sole.quaternion.setFromAxisAngle(SIDE, fore * (1 - down) * Math.PI);
      if (fore < 0) leg.sole.quaternion.multiply(_turn.setFromAxisAngle(DOWN, Math.PI));
      const grip = _pin.set(0, GRIP, 0).applyQuaternion(_tilt).add(leg.leg.position);
      const from = _axis.set(side * BRACE[0], BRACE[1], fore * BRACE[2]);
      _to.copy(grip).sub(from);
      leg.brace.position.copy(from);
      leg['brace-rod'].position.copy(grip);
      _turn.setFromUnitVectors(DOWN, _to.normalize());
      leg.brace.quaternion.copy(_turn);
      leg['brace-rod'].quaternion.copy(_turn);
    }
  }

  /** `rover`: matrix of the rover in the hoist's own axes, or null: then the hooks hang `out` metres down. */
  reel(rover, out = 0) {
    this.hooks.forEach(({ side, i, node }, k) => {
      const [x, y, z] = EYES[i], from = _axis.set(side * x, y, z), [lx, ly, lz] = LIFTS[i];
      if (rover) _to.set(side * lx, ly, lz).applyMatrix4(rover); else _to.set(from.x, from.y - .28 - out, from.z);
      node.position.copy(_to);
      const line = this.lines[k], length = _pin.copy(_to).sub(from).length();
      line.position.copy(from);
      // never thinner than the picture can carry, or it breaks into dashes
      const wide = Math.max(1, (this.far || 0) * .0008 / CABLE);
      line.scale.set(wide, Math.max(.01, length - .24), wide);
      line.quaternion.setFromUnitVectors(DOWN, _pin.divideScalar(Math.max(length, 1e-6)));
      node.quaternion.copy(line.quaternion);
    });
  }
}
const DOWN = new THREE.Vector3(0, -1, 0), _to = new THREE.Vector3();
export { RADIUS };
