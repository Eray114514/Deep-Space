import * as THREE from 'three';
import { keys } from './controls.js';
import { padWalkStick } from './pad-state.js';
import { createSkydiveRig } from './skydive-rig.js';
import { BEATS, OPENING, step, openingSeconds, automaticHeight } from './skydive/opening.js';
import { Motion, leap } from './skydive/motion.js';
import { LandingGround, LandingSea } from './skydive/ground.js';
import { Boughs } from './skydive/boughs.js';
import { thinness } from './skydive/air.js';
import { Descent } from './skydive/descent.js';
import { Floater } from './spacewalk/float.js';
import { handTurn } from './surface/explorer/posture.js';
import { t } from './i18n/index.js';

const X_AXIS = new THREE.Vector3(1, 0, 0);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);

const _horizontal = new THREE.Vector3();
const _u = new THREE.Vector3();
const _east = new THREE.Vector3();
const _north = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _viewDir = new THREE.Vector3();
const _camRight = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _p = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _qBank = new THREE.Quaternion();
const _push = new THREE.Vector3(), _way = new THREE.Vector3(), _spin = new THREE.Vector3();

const CHUTE_NECK = THREE.MathUtils.degToRad(26), FALL_NECK = THREE.MathUtils.degToRad(34);
const LET_GO = .95;                       // seconds after the feet are down that the loops are let go of
const LEFT_BEHIND = 90;                   // metres: past this and out of sight the wing is not kept

function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
function lerp(a, b, t) { return a + (b - a) * t; }
function damp(a, b, lambda, dt) { return lerp(a, b, 1 - Math.exp(-lambda * dt)); }
const around = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** What of an opening is heard, and when on its clock. */
const RECORDED = .47;                     // seconds into its recording that the wing takes the weight
const HEARD = [['throw', BEATS.throw, .5], ['pin', BEATS.catch, .7], ['load', BEATS.stretch, 1], ['slip', BEATS.slips[0], .45], ['slip', BEATS.slips[1], .6], ['slip', BEATS.slips[2], .8],
  ['tip', BEATS.tips[0], .7], ['tip', BEATS.tips[1], .8], ['loops', BEATS.toggles[1] - .12, .5]];

export class SkydiveController {
  constructor(dom, scene, {
    onDeploy = null,
    onAadWarning = null,
    onLoad = null,
    onLand = null,
    onBeat = null,
    onTrunk = null,
    strikes = null,
    onBurn = null,
  } = {}) {
    this.dom = dom;
    this.scene = scene;
    this.onDeploy = onDeploy;
    this.onLoad = onLoad;
    this.onAadWarning = onAadWarning;
    this.onLand = onLand;
    this.onBeat = onBeat;
    this.onTrunk = onTrunk;
    this.onBurn = onBurn;                // the jets light, where there is no air
    this.sag = 0; this.turned = 0; this.borne = 0;
    this.strikes = strikes;             // the trees that are run into (TreeStrikes)
    this.boughs = new Boughs();

    this.active = false;
    this.planet = null;
    this.phase = 'idle'; // 'idle' | 'freefall' | 'canopy' | 'drop', which is where there is no air
    this.thin = 0;                        // how little air there is, or null: none (src/skydive/air.js)
    this.descent = new Descent();
    this.floater = new Floater();         // the body, when nothing but the jets holds it
    this.frameQuat = new THREE.Quaternion();
    this.underfoot = 0;
    this.posLocal = new THREE.Vector3();
    this.velLocal = new THREE.Vector3();
    this.yaw = 0;
    this.pitch = -0.18;
    this.glideYaw = 0;
    this.motion = new Motion();
    this.pull = -1;                       // seconds on the opening's clock (src/skydive/opening.js)
    this.pullRate = 1;
    this.deployT = 0;                     // the same as a share of the whole
    this.gaze = 0;                        // how far the eye is drawn up to the wing as it opens
    this.agl = 0;
    this.airspeed = 0;
    this.aadTriggered = false;
    this.time = 0;
    this.eyeHeight = 1.70;
    this.quat = new THREE.Quaternion();

    this.frameAxis = Y_AXIS;
    this.rig = null;
    this.lightingFrame = null;
    this.worldFill = null;
    this.cloud = 0;
    this.velocity = new THREE.Vector3();    // in the heading's axes: right, up, behind
    this.heading = new THREE.Quaternion();
    this.body = new THREE.Quaternion();
    this.offset = new THREE.Vector3();
    this.hang = this.motion;
    this.jump = { sight: new THREE.Quaternion(), tuck: 0, slow: 0, lean: 0, brace: 0, buffet: 0 };
    this.ramp = { ...this.shown(), jump: { tuck: 0, slow: 0, lean: 0, brace: 0, buffet: 0 }, hang: { roll: 0, pitch: 0, torso: 0, legs: 0, lag: 0 },
      heading: new THREE.Quaternion(), body: new THREE.Quaternion(), posLocal: new THREE.Vector3(), velocity: new THREE.Vector3(), offset: this.offset, pull: -1 };
    this.ready = 0;                       // how far the arms are on their way from a run to a leap
    // The wing where it came down
    this.lying = null;

    this._drag = null;
    this._onMove = (e) => {
      if (!this.active) return;
      let mx = 0, my = 0;
      if (document.pointerLockElement) {
        mx = e.movementX;
        my = e.movementY;
      } else if (this._drag && this._drag.id === e.pointerId) {
        mx = e.clientX - this._drag.x;
        my = e.clientY - this._drag.y;
        this._drag.x = e.clientX;
        this._drag.y = e.clientY;
      } else {
        return;
      }
      this.yaw += mx * 0.0024;
      const minPitch = this.phase === 'canopy' ? -0.62 : -1.48;
      this.pitch = clamp(this.pitch - my * 0.0024, minPitch, 1.46);
      // whoever looks about for themselves is not turned to the wing
      this.minded = Math.max(0, this.minded - Math.hypot(mx, my) * .004);
    };
    this.minded = 1;
    this._onDown = (e) => {
      if (this.active && !document.pointerLockElement && !this._drag) {
        try { dom.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
        this._drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      }
    };
    this._onUp = (e) => { if (this._drag && this._drag.id === e.pointerId) this._drag = null; };
    dom.addEventListener('pointermove', this._onMove);
    dom.addEventListener('pointerdown', this._onDown);
    dom.addEventListener('pointerup', this._onUp);
    dom.addEventListener('pointercancel', this._onUp);
  }

  frame(up, east, north) {
    east.crossVectors(this.frameAxis, up).normalize();
    north.crossVectors(up, east);
  }

  prepareRig() {
    if (this.rig) return;
    this.rig = createSkydiveRig();
    this.scene.add(this.rig.root);
  }

  /** What the rig is told that does not change with the way it is shown. */
  shown() { return { planet: null, phase: 'ramp', aspect: 1.6, time: 0, agl: 0, brakeLeft: 0, brakeRight: 0, gust: 0, tips: [0, 0], shock: 0, cloud: 0, worldFill: null, lightingFrame: null }; }
  get aspect() { return this.dom.clientWidth / Math.max(1, this.dom.clientHeight); }
  get brakeLeft() { return this.motion.brakeLeft; }
  get brakeRight() { return this.motion.brakeRight; }
  get dive() { return this.motion.dive; }
  get gust() { return this.motion.gust; }
  get tips() { return this.motion.tips; }
  get shock() { return this.motion.shock; }
  /** The wing is on the ground, or on its way there. */
  get collapsing() { return !!this.lying; }
  /** Falling where there is no air: no wing, no wind, only the jets of the suit. */
  get bare() { return this.active && this.thin === null; }
  /** What the jets of the suit give, 0 to 1.35. */
  get jets() { return this.bare ? this.descent.power : 0; }
  /** How much of the wind of home there is to hear. */
  get wind() { return !this.active ? 1 : this.thin === null ? 0 : 1 - .62 * this.thin; }
  /** Drawn before all else, in the jumper's own view: not when it lies on the ground. */
  get inFront() { return !!this.rig?.root.visible && !this.lying; }
  /** How firmly the hands still have the loops, once the feet are down. */
  get holding() { return this.lying ? 1 - step(this.lying.t, .45, LET_GO + .15) : 0; }

  showRampPose(progress, planet, nav, altitude) {
    if (this.active || !this.rig || this.lying) return;
    const pose = this.ramp;
    if (!progress || !planet || thinness(planet) === null) {
      this.rig.root.visible = false;
      pose.planet = null;
      return;
    }
    this.ready = Math.min(1, progress * 2.5);
    pose.planet = planet;
    pose.time = (progress - 1) * .65;
    planet.worldPositionToLocal(nav.pos, pose.posLocal);
    pose.body.copy(planet.frameOrientation).invert().multiply(nav.quat);
    pose.heading.copy(pose.body);
    pose.agl = altitude;
    this.rig.update(pose, 0, this.aspect, this.lightingFrame);
  }

  enter(planet, posLocal, viewDir, initialVelLocal = null) {
    this.endCollapse();
    this.active = true;
    this.planet = planet;
    this.thin = thinness(planet);
    this.phase = this.thin === null ? 'drop' : 'freefall';
    this.posLocal.copy(posLocal);
    if (initialVelLocal) this.velLocal.copy(initialVelLocal);
    else this.velLocal.set(0, 0, 0);

    _u.copy(posLocal).normalize();
    this.frameAxis = Math.abs(_u.y) < .93 ? Y_AXIS : X_AXIS;
    this.frame(_u, _east, _north);
    _fwd.copy(viewDir).projectOnPlane(_u).normalize();
    if (_fwd.lengthSq() < 0.05) _fwd.copy(_north);
    this.yaw = Math.atan2(_fwd.dot(_east), _fwd.dot(_north));
    this.glideYaw = this.yaw;
    this.pitch = clamp(Math.asin(clamp(viewDir.dot(_u), -1, 1)), -1.45, 1.42);
    this.aadTriggered = false;
    this.time = 0;
    this.pull = -1;
    this.deployT = 0;
    this.gaze = 0;
    this.minded = 1;
    this.motion.reset(-this.velLocal.dot(_u), 0, 0);
    // off the ramp upright, and only then over on to the air
    this.motion.torso = .12;
    this.sinkRate = this.motion.down;
    this.airspeed = this.velLocal.length();
    this.prepareRig();
    this.measureClearance();
    if (this.bare) {
      this.rig.root.visible = false;
      this.descent.reset(this.sinkRate); this.floater.reset(); this.turned = this.sag = this.borne = 0;
      this.updateQuat();
      this.poseDrop(0);
      return;
    }
    this.updateQuat();
    this.syncRig(0);
  }

  exit() {
    this.active = false;
    this.planet = null;
    this.phase = 'idle';
    this.rig.root.visible = false;
    this.rig.canopy.visible = false;
    this._drag = null;
    this.airspeed = 0;
  }

  deployParachute({ automatic = false } = {}) {
    if (!this.active || this.phase !== 'freefall') return false;
    this.phase = 'canopy';
    this.pull = 0;
    this.deployT = 0.001;
    this.openSeconds = openingSeconds(this.motion.down, this.agl, this.gravity, this.thin);
    this.pullRate = OPENING / this.openSeconds;
    this.minded = 1;
    this.yaw = this.glideYaw + clamp(around(this.yaw - this.glideYaw), -CHUTE_NECK, CHUTE_NECK);
    this.aadTriggered = automatic;
    this.rig.root.visible = true;
    if (automatic) this.onAadWarning?.();
    this.onDeploy?.({ automatic, agl: this.agl });
    return true;
  }

  /** A wing is flown by one pull nearly everywhere; the less there is to hold it, the more the world's own is felt. */
  get gravity() {
    const own = this.planet?.gravity || 9.8;
    return this.thin === null ? own : lerp(clamp(own, 6.8, 14.2), clamp(own, 1.5, 14.2), this.thin);
  }

  measureClearance() {
    if (!this.planet) return 0;
    const r = this.posLocal.length();
    _u.copy(this.posLocal).multiplyScalar(1 / Math.max(r, 1));
    const surfaceR = this.planet.hasLiquid && Number.isFinite(this.planet.seaRadius)
      ? Math.max(this.planet.surfaceRadius(_u), this.planet.seaRadius)
      : this.planet.surfaceRadius(_u);
    this.agl = Math.max(0, r - surfaceR);
    this.underfoot = surfaceR;
    return surfaceR;
  }

  fovOffset() {
    if (!this.active) return 0;
    if (this.bare) return 7 * step(this.sinkRate, 12, 260) - 2.5 * Math.min(1, this.descent.power) * (1 - step(this.descent.over, .4, 1.4));
    if (this.phase === 'freefall') {
      // Wind rush of the leap itself, before airspeed has built up.
      const rush = 5 * Math.sin(Math.PI * THREE.MathUtils.smoothstep(this.time, 0, 1.3));
      return 8 * clamp((this.airspeed - 8) / 58, 0, 1) + 7 * this.motion.dive + rush;
    }
    // Wide while it is still a fall, drawn in by the blow, and at ease under the wing.
    const slowed = step(this.pull, BEATS.stretch, BEATS.slips[2]);
    return lerp(9.5, 3.0, slowed) - 4.5 * this.motion.shock;
  }

  interactPrompt() {
    if (!this.active) return '';
    const meters = Math.max(0, Math.round(this.agl));
    const altitude = `${meters} m AGL`;
    if (this.bare) {
      const going = `${altitude}   ·   ${Math.max(0, Math.round(this.sinkRate))} m/s`;
      return `${going}   ·   ${t(this.descent.landing ? 'drop.landing' : 'drop.keys')}`;
    }
    if (this.phase === 'freefall') return `${altitude}   ·   ${t(this.thin > .3 ? 'dive.keysThin' : 'dive.keys')}`;
    if (this.aadTriggered && this.deployT < 0.95) {
      return t('dive.aad', { m: meters });
    }
    if (meters < 25) return `${altitude}   ·   ${t('dive.flare')}`;
    return `${altitude}   ·   ${t('dive.steer')}`;
  }

  updateQuat() {
    const m = this.motion;
    if (this.bare) { this.lookDrop(); return; }
    if (this.phase === 'canopy') {
      this.yaw = this.glideYaw + clamp(this.yaw - this.glideYaw, -CHUTE_NECK, CHUTE_NECK);
    } else if (this.phase === 'freefall') {
      const headOffset = around(this.yaw - this.glideYaw);
      if (Math.abs(headOffset) > FALL_NECK) this.glideYaw = this.yaw - clamp(headOffset, -FALL_NECK, FALL_NECK);
    }
    _u.copy(this.posLocal).normalize();
    this.frame(_u, _east, _north);
    _fwd.copy(_north).multiplyScalar(Math.cos(this.yaw)).addScaledVector(_east, Math.sin(this.yaw));
    // The stream on the helmet: a hum at speed, a slower wandering in rough air.
    const s = this.time, calm = 1 - step(this.pull, BEATS.stretch, BEATS.slips[2]), rush = m.buffet * calm;
    const tremor = rush * (Math.sin(s * 31.0) * .0020 + Math.sin(s * 53.3 + 1.1) * .0012 + Math.sin(s * 12.7 + .4) * .0022);
    const rattle = (1 - calm) * (1 - step(this.pull, BEATS.tips[1], BEATS.toggles[1])) * (Math.sin(s * 41) * .0034 + Math.sin(s * 27.7) * .003);
    const { tip, roll: exitRoll } = this.exitMotion();
    const hung = m.hung ? 1 : 0;
    let look = this.pitch;
    // Snatched upright, the head goes with it, to where the slider is coming down the lines.
    this.gaze = step(this.pull, BEATS.stretch + .10, BEATS.stretch + .86) * (1 - step(this.pull, BEATS.slips[2] + .16, BEATS.toggles[1] + .30)) * this.minded;
    look = lerp(look, Math.max(look, 1.12), this.gaze);
    const effPitch = clamp(look + tremor + rattle + m.nod - tip - .29 * m.dive * (1 - hung) + .45 * m.pitch * hung, -1.49, 1.47);
    this.seen = effPitch;
    _viewDir.copy(_fwd).multiplyScalar(Math.cos(effPitch)).addScaledVector(_u, Math.sin(effPitch));
    _camRight.crossVectors(_viewDir, _u);
    if (_camRight.lengthSq() < 1e-6) _camRight.set(1, 0, 0);
    _camRight.normalize();
    _camUp.crossVectors(_camRight, _viewDir);
    _m.makeBasis(_camRight, _camUp, _fwd.copy(_viewDir).negate());
    this.quat.setFromRotationMatrix(_m);
    const roll = m.bank + exitRoll + .72 * m.roll + rush * (Math.sin(s * 9.1) * .0045 + Math.sin(s * 23.9 + 2) * .0018) + m.shock * .05 * Math.sin(s * 33);
    if (Math.abs(roll) > 1e-5) this.quat.multiply(_qBank.setFromAxisAngle(Z_AXIS, -roll));
  }

  // No air: the picture is still, but for what the jets shake and the way they lean one.
  lookDrop() {
    _u.copy(this.posLocal).normalize();
    this.frame(_u, _east, _north);
    const d = this.descent, s = this.time, shake = Math.min(1, d.power) * (d.thrust > 1 ? 1 : .6);
    const look = this.seen = clamp(this.pitch + shake * (Math.sin(s * 47) * .0011 + Math.sin(s * 29.3 + 1) * .0014) + this.sag, -1.49, 1.47);
    _fwd.copy(_north).multiplyScalar(Math.cos(this.yaw)).addScaledVector(_east, Math.sin(this.yaw));
    _right.crossVectors(_fwd, _u).normalize();
    this.quat.setFromRotationMatrix(_m.makeBasis(_right, _u, _p.copy(_fwd).negate()))
      .multiply(_q.setFromAxisAngle(X_AXIS, look))
      .multiply(_qBank.setFromAxisAngle(Z_AXIS, -.07 * d.leanAside + shake * .0016 * Math.sin(s * 37)));
  }

  /** The body under the eye: upright on its jets, head down when it drives, limbs late behind it. */
  poseDrop(dt) {
    const d = this.descent, burns = Math.min(1, d.thrust / (this.gravity + 8)), external = !!this.rig?.root.userData.external;
    _u.copy(this.posLocal).normalize();
    this.frame(_u, _east, _north);
    this.level(this.heading, this.glideYaw);
    this.frameQuat.copy(this.planet.frameOrientation).multiply(this.heading)
      .multiply(_q.setFromAxisAngle(Z_AXIS, -.24 * d.leanAside))
      .multiply(_q.setFromAxisAngle(X_AXIS, -.26 * d.leanAhead - d.over));
    const spin = this.turned; this.turned = 0;
    this.floater.update(dt, {
      push: _push.set(.5 * d.leanAside, 1.1 * burns, -.25 * d.leanAhead), way: _way.set(0, 0, 0),
      spin: _spin.set(-d.overV, dt > 0 ? spin / dt : 0, 0), external,
      // legs under one for the burn and for the ground, and off the ramp as one ran
      stand: Math.max(.62 * burns, .8 * step(-this.agl, -9, -2), 1 - step(this.time, .1, 1.1)) * (1 - step(d.over, .2, 1.2)),
    });
    // Borne up by the jets, the arms go out to keep the balance, palms down.
    this.borne = damp(this.borne, d.over < .6 && this.time > .6 ? Math.min(1, burns * 1.6) : 0, 4.5, dt);
    if (this.borne > .001) for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1, g = this.floater.grips[i], sway = Math.sin(this.time * 2.3 + i * 2.2), shake = Math.sin(this.time * 31 + i * 1.7) * .004;
      _p.set(side * (external ? .52 : .40) - .05 * d.leanAside, -.37 + .018 * sway + shake + .09 * side * d.leanAside, external ? -.12 : -.40);
      g.p.lerp(_p, this.borne);
      g.q.slerp(handTurn(_q, _way.set(side * .22, .10 + .04 * sway, -1), _spin.set(side * .22, 1, .12)), this.borne);
      g.pole.lerp(_p.set(side, -.45, .5), this.borne); g.curl = lerp(g.curl, .16, this.borne); this.floater.pose.curl[i] = g.curl;
    }
  }

  /** One frame of a fall with nothing to hold it but the jets. */
  drop(dt) {
    const d = this.descent, p = this.planet, { fore, side } = this.controls(), was = this.glideYaw;
    const left = around(this.yaw - this.glideYaw) * Math.exp(-2.2 * dt);
    this.glideYaw = this.yaw - clamp(left, -FALL_NECK, FALL_NECK); this.turned += around(this.glideYaw - was);
    _u.copy(this.posLocal).normalize();
    this.frame(_u, _east, _north);
    _fwd.copy(_north).multiplyScalar(Math.cos(this.yaw)).addScaledVector(_east, Math.sin(this.yaw));
    _right.crossVectors(_fwd, _u).normalize();
    d.down = -this.velLocal.dot(_u); d.ahead = this.velLocal.dot(_fwd); d.aside = this.velLocal.dot(_right);
    // (what stands in the way a second on counts as well)
    const across = Math.hypot(d.ahead, d.aside);
    let rise = 0;
    if (across > 2 && this.agl < 1500) {
      _p.copy(this.posLocal).addScaledVector(_fwd, d.ahead * 1.2).addScaledVector(_right, d.aside * 1.2).normalize();
      rise = p.surfaceRadius(_p) - this.underfoot;
    }
    const lit = d.lit > 0;
    d.update(dt, { fore, side, brake: !!keys.Space, drive: !!(keys.ShiftLeft || keys.ShiftRight || keys.MouseRight), g: this.gravity, agl: this.agl - this.eyeHeight, rise });
    if (!lit && d.lit > 0 && d.thrust + d.over > 1) this.onBurn?.();
    this.sag = damp(this.sag, -.05 * Math.min(1, d.thrust / 22), 5, dt);
    this.velLocal.copy(_fwd).multiplyScalar(d.ahead).addScaledVector(_right, d.aside).addScaledVector(_u, -d.down);
    _horizontal.copy(_fwd).multiplyScalar(d.ahead).addScaledVector(_right, d.aside);
    this.sinkRate = d.down; this.airspeed = this.velLocal.length();
    this.posLocal.addScaledVector(this.velLocal, dt);
    const surfaceR = this.measureClearance(), touchR = surfaceR + this.eyeHeight;
    if (this.posLocal.length() <= touchR) { this.touch(p, surfaceR, touchR); return; }
    this.updateQuat();
    this.poseDrop(dt);
  }

  // The leap off the ramp: a short hop, then the head and shoulders roll
  // forward into the airstream before the arch flattens belly-to-earth.
  exitMotion() {
    const { tip, roll } = leap(this.time), env = 1 - step(this.pull, 0, BEATS.stretch);
    return { tip: tip * env, roll: roll * env };
  }

  /** Level, and turned to `yaw`: x to its right, y up, z behind. */
  level(out, yaw) {
    _fwd.copy(_north).multiplyScalar(Math.cos(yaw)).addScaledVector(_east, Math.sin(yaw));
    _right.crossVectors(_fwd, _u).normalize();
    return out.setFromRotationMatrix(_m.makeBasis(_right, _u, _fwd.negate()));
  }

  syncRig(dt) {
    const m = this.motion, exit = this.exitMotion(), hung = m.hung ? 1 : 0;
    _u.copy(this.posLocal).normalize();
    this.frame(_u, _east, _north);
    this.level(this.heading, this.glideYaw);
    // The harness hangs along the lines once they are tight, and lies on the air till then.
    this.body.copy(this.heading)
      .multiply(_q.setFromAxisAngle(Z_AXIS, -(hung ? m.roll : m.bank * 1.7 + exit.roll * 1.3)))
      .multiply(_q.setFromAxisAngle(X_AXIS, hung ? m.pitch : -exit.tip * .95 - .32 * m.dive));
    this.velocity.set(m.aside, -m.down, -m.ahead);
    const j = this.jump;
    j.tuck = m.dive; j.slow = m.slow; j.lean = m.lean; j.buffet = Math.min(1.6, m.buffet);
    j.stride = m.hung ? undefined : this.time;
    j.sight.copy(this.body).invert().multiply(this.quat);
    j.brace = this.pull > BEATS.toggles[1] ? step(-this.agl, -13, -3.2) : 0;
    // The eye drops in the harness as it takes the weight.
    this.offset.set(0, .075 * m.shock * hung, .02 * m.shock * hung).applyQuaternion(this.body).applyQuaternion(this.planet.frameOrientation);
    this.rig.update(this, dt, this.aspect, this.lightingFrame);
  }

  controls() {
    const padStick = padWalkStick();
    return {
      fore: clamp((keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0) + (padStick?.y || 0), -1, 1),
      side: clamp((keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0) + (padStick?.x || 0), -1, 1),
    };
  }

  update(dt) {
    if (!this.active || !this.planet) return;
    this.time += dt;
    if (this.bare) { this.drop(dt); return; }
    const p = this.planet, m = this.motion, g = this.gravity, { fore, side } = this.controls();

    let r = this.posLocal.length();
    _u.copy(this.posLocal).multiplyScalar(1 / Math.max(r, 1));
    this.frame(_u, _east, _north);

    if (this.phase === 'freefall') {
      // Head free-look leads while the skydiver's torso aerodynamically banks
      // and weathervanes into the new heading with natural rotational inertia
      // (never snapping 1:1 with the camera, yet aligning for straight dives).
      const headOffset = around(this.yaw - this.glideYaw);
      const followRate = lerp(.65, 3.6, step(Math.abs(headOffset), .25, .55));
      const left = clamp(headOffset * Math.exp(-followRate * dt), -FALL_NECK, FALL_NECK);
      this.glideYaw = this.yaw - left;
    }

    // Speeds are kept in the planet's axes from frame to frame, and flown in the heading's.
    _fwd.copy(_north).multiplyScalar(Math.cos(this.glideYaw)).addScaledVector(_east, Math.sin(this.glideYaw));
    _right.crossVectors(_fwd, _u).normalize();
    m.down = -this.velLocal.dot(_u); m.ahead = this.velLocal.dot(_fwd); m.aside = this.velLocal.dot(_right);

    if (this.phase === 'canopy') {
      const before = this.pull;
      this.pull += dt * (this.pull < OPENING ? this.pullRate : 1);
      this.deployT = Math.min(1, Math.max(.001, this.pull / OPENING));
      const open = Math.max(.001, BEATS.stretch - RECORDED * this.pullRate);
      if (before < open && this.pull >= open) this.onBeat?.('open', 1);
      for (const [name, at, loud] of HEARD) if (before < at && this.pull >= at) { if (name === 'load') this.onLoad?.(); this.onBeat?.(name, loud); }
      // looking down through the arms is for the fall
      if (this.pitch < -0.62) this.pitch = damp(this.pitch, -0.62, 5.5, dt);
    }
    m.update(dt, { pull: this.pull, rate: this.pull < OPENING ? this.pullRate : 1, fore, side, off: around(this.yaw - this.glideYaw), g, agl: this.agl, thin: this.thin, cloud: Math.max(this.cloud || 0, .9 * this.boughs.met.leaves) });

    if (this.phase === 'freefall') {
      if (this.agl <= automaticHeight(m.down, g, this.thin) && m.down > 5) this.deployParachute({ automatic: true });
    } else {
      // Steering toggles yaw both the parafoil heading and the suspended jumper.
      this.glideYaw += m.turn * dt;
      this.yaw += m.turn * dt;
      _fwd.copy(_north).multiplyScalar(Math.cos(this.glideYaw)).addScaledVector(_east, Math.sin(this.glideYaw));
      _right.crossVectors(_fwd, _u).normalize();
    }
    _horizontal.copy(_fwd).multiplyScalar(m.ahead).addScaledVector(_right, m.aside);
    this.velLocal.copy(_horizontal).addScaledVector(_u, -m.down);
    this.airspeed = this.velLocal.length();
    this.sinkRate = m.down;
    this.posLocal.addScaledVector(this.velLocal, dt);
    this.throughTrees(dt);

    r = this.posLocal.length();
    _u.copy(this.posLocal).multiplyScalar(1 / Math.max(r, 1));
    const surfaceR = this.measureClearance();
    const touchR = surfaceR + this.eyeHeight;

    if (r <= touchR) { this.touch(p, surfaceR, touchR); return; }
    this.updateQuat();
    this.syncRig(dt);
  }

  /** A trunk in the way, and the leaves he comes down through. */
  throughTrees(dt) {
    const m = this.motion, v = this.velLocal, met = this.boughs.meet(this.strikes, this.posLocal, v, _u, _fwd, { agl: this.agl, eye: this.eyeHeight, dt });
    if (!met.leaves && !met.wing && !met.turn && !met.blow) return;
    // a wing among branches does not stay full, and one that stands against a stem swings round it
    m.soft = Math.max(m.soft, Math.min(.72, .8 * met.wing));
    if (this.phase === 'canopy') { this.glideYaw += met.turn * .95 * dt; this.yaw += met.turn * .95 * dt; }
    if (met.blow) {
      m.knock(met.knock.dot(_fwd), met.knock.dot(_right));
      this.strikes?.shake(met.trunk.tree.plant, met.trunk.way, .3 * met.blow, met.trunk.up);
      this.onTrunk?.(met.blow);
    }
    if (met.rustle) this.strikes?.brushed(met.rustle.tree, this.posLocal, v, met.rustle.size);
    _horizontal.copy(v).addScaledVector(_u, -v.dot(_u));
    this.sinkRate = -v.dot(_u);
    this.airspeed = v.length();
  }

  touch(planet, surfaceR, touchR) {
    this.posLocal.copy(_u).multiplyScalar(touchR);
    this.agl = 0;
    this.updateQuat();
    const landedPos = this.posLocal.clone(), landedCarry = _horizontal.clone().multiplyScalar(0.55);
    const underWing = this.phase === 'canopy' && this.pull > BEATS.stretch;
    const impact = clamp((this.sinkRate - 1.5) / 9, .15, 1);
    const bare = this.bare, water = (planet.liquid === 'water' || planet.liquid === 'toxic') && surfaceR === planet.seaRadius;
    _u.copy(this.posLocal).normalize();
    this.frame(_u, _east, _north);
    // (from where the eye was looking, swing and all, so that the horizon does not jump)
    const landedViewDir = _fwd.copy(_north).multiplyScalar(Math.cos(this.yaw))
      .addScaledVector(_east, Math.sin(this.yaw))
      .multiplyScalar(Math.cos(clamp(this.seen, -0.6, 0.6)))
      .addScaledVector(_u, Math.sin(clamp(this.seen, -0.6, 0.6)))
      .normalize().clone();
    if (underWing) {
      this.syncRig(0);
      this.beginCollapse(planet, water);
    }
    this.exit();
    this.onLand?.({ planet, posLocal: landedPos, viewDir: landedViewDir, carryHoriz: landedCarry, impact, water, bare });
  }

  // Touchdown follow-through: the wing stalls behind the jumper and comes down
  // where the feet did; the hands let the loops go, and it stays there.
  beginCollapse(planet, water = false) {
    const m = this.motion, place = _u.clone().multiplyScalar(this.posLocal.length() - this.eyeHeight), turn = this.heading.clone();
    // It has the speed that the feet have just lost, and goes on over the head to come down
    // ahead; hauled down till it stood in the air, it falls back.
    const drift = new THREE.Vector3(.30 * Math.sin(this.time * 3.1), 0, m.ahead > 3.2 ? -.62 : .55), carry = new THREE.Vector3(m.aside, -.4 * m.down, -m.ahead);
    this.lying = { planet, place, turn, t: 0, time: this.time, water, turnBody: new THREE.Quaternion(), eye: new THREE.Vector3(), at: new THREE.Vector3(), quat: new THREE.Quaternion() };
    const foot = place.length(), at = new THREE.Vector3();
    const there = (x, z) => at.set(x, 0, z).applyQuaternion(turn).add(place);
    const land = water
      ? new LandingSea((x, z) => (planet.sampleWaterSurface?.(there(x, z), planet.weatherHours, { normal: false })?.surfaceRadius ?? planet.seaRadius) - foot, 13)
      : new LandingGround((x, z) => planet.surfaceRadius(there(x, z).normalize()) - foot, 13, [drift.x * 4, drift.z * 6]);
    this.lying.land = land;
    this.rig.touchdown({ ground: (x, z) => land.height(x, z), water, drift, carry });
  }

  /** Every frame that no one is under it. `nav`: the eye, in the world. */
  settle(dt, nav, planets = null) {
    const l = this.lying;
    if (!l) return;
    if (this.active || (planets && !planets.includes(l.planet))) { this.endCollapse(); return; }
    const before = l.t; l.t += dt; l.time += dt;
    l.land.on(l.water ? 5 : 8, dt);
    l.planet.localPositionToWorld(l.place, l.at).sub(nav.pos);
    const far = l.at.length();
    if (far > LEFT_BEHIND * 4 || (far > LEFT_BEHIND && _p.set(0, 0, -1).applyQuaternion(nav.quat).dot(l.at) < 0)) { this.endCollapse(); return; }
    l.quat.copy(l.planet.frameOrientation).multiply(l.turn);
    _q.copy(l.quat).invert();
    l.eye.copy(l.at).negate().applyQuaternion(_q);
    // whichever way the shoulders are turned by now
    _p.set(0, 0, -1).applyQuaternion(nav.quat).applyQuaternion(_q);
    if (_p.x * _p.x + _p.z * _p.z > .02) l.turnBody.setFromAxisAngle(Y_AXIS, Math.atan2(-_p.x, -_p.z));
    const stirred = this.rig.stirring, near = Math.max(0, 1 - far / 26);
    this.rig.lie(dt, { eye: l.eye, body: l.turnBody, place: l.at, turn: l.quat, time: l.time, lightingFrame: this.lightingFrame, ctl: { time: l.time, cloud: 0, planet: l.planet, posLocal: l.place, worldFill: this.worldFill } });
    if (near > 0) {
      if (before < 1.45 && l.t >= 1.45) this.onBeat?.('down', near);
      if (stirred < .45 && this.rig.stirring >= .45) this.onBeat?.('billow', near);
    }
  }

  endCollapse() {
    if (!this.lying) return;
    this.lying = null;
    if (this.rig && !this.active) {
      this.rig.root.visible = false;
      this.rig.canopy.visible = false;
    }
  }

  dispose() {
    this.dom.removeEventListener('pointermove', this._onMove);
    this.dom.removeEventListener('pointerdown', this._onDown);
    this.dom.removeEventListener('pointerup', this._onUp);
    this.dom.removeEventListener('pointercancel', this._onUp);
    if (this.rig) {
      this.scene.remove(this.rig.root);
      this.rig.dispose();
    }
  }
}
