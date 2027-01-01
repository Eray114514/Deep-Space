import * as THREE from 'three';
import { Rig, Pose, REST, mounted } from './rig.js';
import { Gait, TAU, wrap, ease, under } from './gait.js';
import { airborne, carriedArm, chestTurn, hangArm, handTurn, seated, sliding, spine, turned, twisted } from './posture.js';
import { swimming } from './swim.js';
import { Hands, reaching } from './hands.js';
import { Wrist } from './wrist.js';
import { explorerModel } from './model.js';
import { FootShade } from './foot-shade.js';
import { explorerGloveMaterial, explorerSuitMaterial, paintForWebGL } from './suit-finish.js';
import { webgpuPort } from '../../webgpu/registry.js';
import { PACE } from '../../locomotion.js';
import { BODY_SHADE_LAYER } from '../../render-layers.js';

// The player's own body: seen looking down, from photo mode, and as a shadow.

const V = THREE.Vector3, Q = THREE.Quaternion;
const { clamp, lerp, smoothstep } = THREE.MathUtils;
const Y = new V(0, 1, 0), X = new V(1, 0, 0);
const CROUCH_EYE = 1.08;
const LOWEST = 1.45;             // radians below level that a walker can look
const EYE = .125;                 // the eyes are this far ahead of the helmet's ball
// Behind the breastplate and round the shoulders the suit is open, where the
// collar and the caps are that nobody sees of themselves (from the ribs).
const OPEN = [[0, 1.424, -.115], [-.13, 1.465, -.100], [.13, 1.465, -.100], [-.23, 1.441, -.095], [.23, 1.441, -.095], [-.28, 1.461, -.100], [.28, 1.461, -.100]].map((p) => new V(...p).sub(REST.chest));
const read = (v, out) => (Array.isArray(v) ? out.fromArray(v) : v ? out.copy(v) : out.set(0, 0, 0));

export class FirstPersonBody {
  constructor({ scene = null, groundHeight = null } = {}) {
    this.enabled = true;
    this.groundHeight = typeof groundHeight === 'function' ? groundHeight : null;
    this.root = new THREE.Group();
    this.root.name = 'fpbody';
    this.root.visible = false;
    scene?.add(this.root);
    this.rig = new Rig();
    this.root.add(...this.rig.bones);
    this.skeleton = this.rig.skeleton;
    this.bones = this.rig.bones;
    this.material = explorerSuitMaterial();
    this.light = this.material.userData.light;

    // The pieces are there from the start, empty until the suit has come.
    const section = (name) => {
      const mesh = new THREE.SkinnedMesh(blank, this.material);
      mesh.name = name;
      mesh.frustumCulled = false;
      mesh.matrixAutoUpdate = false;
      mesh.receiveShadow = true;
      mesh.bind(this.skeleton, new THREE.Matrix4());
      this.root.add(mesh);
      return mesh;
    };
    this.mesh = section('explorer-suit');
    this.arms = section('explorer-sleeves');
    this.upper = section('explorer-helmet');
    this.pack = section('explorer-pack');
    // What casts the shadow: an outline of far fewer triangles, which no eye is
    // shown. (WebGL has no layer for that, and casts the suit itself.)
    const shades = ['lower', 'arms', 'upper', 'pack'];
    this.shades = webgpuPort('explorer-suit') ? shades.map((name) => {
      const mesh = section(`explorer-${name}-shade`);
      mesh.receiveShadow = false;
      mesh.layers.set(BODY_SHADE_LAYER);
      return mesh;
    }) : null;
    this.footShade = new FootShade();
    this.root.add(this.footShade.mesh);
    this.castShadow = true;
    this.gloveMaterial = explorerGloveMaterial(this.material);
    this.hands = new Hands(this.root, this.gloveMaterial, !!this.shades);
    this.wrist = new Wrist();
    this.jets = {};
    this.triangles = 0;
    // how far the last picture was taken from (the renderer tells each thing it draws)
    this.off = 0;
    this.mesh.onBeforeRender = (_renderer, _scene, camera) => { this.off = _a.setFromMatrixPosition(camera.matrixWorld).distanceTo(_b.setFromMatrixPosition(this.root.matrixWorld)); };
    this.ready = explorerModel().then((parts) => {
      if (!this.shades) for (const [name, g] of Object.entries(parts)) if (!name.endsWith('-shade') && name !== 'jets') (g.near || [g]).flat().forEach(paintForWebGL);
      this.parts = parts;
      this.hands.dress(parts, this.material);
      this._detail(false);
      // Four jets, under the pack and down the calves: each a node named for
      // where it is (jet.back.L), looking along its -z the way it blows.
      for (const jet of parts.jets) this.jets[jet.name] = Object.assign(mounted(this.bones.find((b) => b.name === jet.bone), jet), { radius: jet.radius });
      this.shades?.forEach((mesh, i) => { mesh.geometry = parts[`${shades[i]}-shade`]; });
      this.loaded = true;
      this.root.traverse((o) => { if (o.isMesh && !o.name.endsWith('-shade')) this.triangles += (o.geometry.index?.count || 0) / 3; });
    });
    this.ready.catch((error) => console.warn('Explorer suit failed to load', error));

    this.external = false;
    this.gait = new Gait();
    this.pose = new Pose();
    this.other = new Pose();
    this._up = new V(0, 1, 0);
    // the ground about, and what the light from below comes to by it (setLighting)
    this._land = new THREE.Color(0, 0, 0);
    this._share = new THREE.Color(1, 1, 1);
    this._basisQuat = new Q();
    this._invBasisQuat = new Q();
    this._anchorWorld = new V();
    this._localPos = new V();        // the walker's feet, in the flat frame
    this._root = new V();            // the ground under the hips, likewise
    this._prevRoot = new V();
    this.vel = new V();
    this.acc = new V();
    this.motion = {};
    this._layer = 0;
    this._frameMode = 'tangent';
    this.reset();
  }

  reset() {
    this._live = false;
    this.time = 0;
    this.wCrouch = this.wSlide = this.wSeat = this.wSwim = this.wSprint = this.wAir = this.wMove = this.wReach = 0;
    this.phase = 0;
    this.drop = this.dropVel = 0;
    this.airTime = 0;
    this.airSide = 1;
    this.swimLie = this.treadPhase = 0;
    this.air = { vy: 0, speed: 0, air: 0, side: 1 }; this.airGather = 14;
    this.fallSpeed = 0;
    this.back = EYE;
    this.behind = 0;
    this.over = { way: null, left: 0, frame: new THREE.Matrix4(), was: new Pose(), from: new Pose() };
    this.lean = this.bank = 0;
    this.down = 0;
    this.raise = this.rise = this.sway = 0;
    this._hasAnchor = false;
    this.eased = [0, 0];
    this.gait.reset();
    this.wrist.reset(this);
  }

  get castShadow() { return this._casts; }
  set castShadow(on) {
    this._casts = !!on;
    for (const mesh of this.shades || [this.mesh, this.arms, this.upper, this.pack]) mesh.castShadow = this._casts;
  }

  /** How hot the throats of the jets are, 0 to 1: those of the pack, and those of the calves. */
  heatJets(back, calf = back) { this.light.heat.value.set(back, back, calf, calf); }

  setLayer(layer) {
    const next = layer | 0;
    if (this._layer === next) return;
    this._layer = next;
    this.root.traverse((o) => { if (!o.name.endsWith('-shade')) o.layers.set(next); });
    for (const model of this.hands.models.values()) model.mask = this.root.layers.mask;
  }

  setLighting({ indoor = false, deckFill = 0, cabinLight = 1, daylight = 0, inCockpit = false, envMap = null, envMapRotation = null, envMapIntensity = 1, clouded = 0, land = null, share = null } = {}) {
    const { fill, rim, sky, gnd, sun, room, cloud } = this.light;
    room.value = indoor ? 1 : 0;
    cloud.value = clouded;
    if (land) this._land.copy(land); else this._land.setRGB(0, 0, 0);
    if (share) this._share.copy(share); else this._share.setRGB(1, 1, 1);
    if (!indoor) {
      // Out of doors the sky and the ground are light enough.
      for (const { value } of [fill, rim, sky, gnd]) value.set(0, 0, 0);
      sun.value = 1;
    } else {
      const cabin = .12 + .88 * clamp(Number(cabinLight) || 0, 0, 1), day = inCockpit ? clamp(Number(daylight) || 0, 0, 1) : 0;
      const k = inCockpit ? .28 * cabin + .34 * day : .34 * cabin + deckFill;
      fill.value.set(.24 * k, .25 * k, .28 * k);
      rim.value.set(.09 * k + .08 * day, .11 * k + .11 * day, .15 * k + .15 * day);
      sky.value.set(.11 * k + .10 * day, .13 * k + .12 * day, .16 * k + .16 * day);
      gnd.value.set(.04 * k, .04 * k, .05 * k);
      sun.value = .90;
    }
    for (const m of [this.material, this.gloveMaterial]) {
      if (m.envMap !== envMap) { m.envMap = envMap; m.needsUpdate = true; }
      m.envMapIntensity = envMap ? envMapIntensity : 1;
      if (envMap && envMapRotation) m.envMapRotation.copy(envMapRotation);
      else m.envMapRotation.set(0, 0, 0);
    }
  }

  // The flat frame is carried round the planet with the walker.
  _carry(up) {
    if (up) {
      read(up, _a);
      if (_a.lengthSq() > 1e-8) {
        _a.normalize();
        if (this._up.dot(_a) < -.999) {
          _b.set(1, 0, 0);
          if (Math.abs(this._up.dot(_b)) > .9) _b.set(0, 0, 1);
          _b.addScaledVector(this._up, -_b.dot(this._up)).normalize();
          _q.setFromAxisAngle(_b, Math.PI);
        } else _q.setFromUnitVectors(this._up, _a);
        this._basisQuat.premultiply(_q).normalize();
        this._up.copy(_a);
      }
    }
    this._invBasisQuat.copy(this._basisQuat).invert();
  }

  _ground = (x, z) => {
    const flat = this._localPos.y;
    if (!this.groundHeight) return flat;
    const h = this.groundHeight(x, z);
    return Number.isFinite(h) && h > flat - .9 && h < flat + .7 ? h : flat;
  };

  // The frame's origin has moved: the boots stay where they are in the world.
  _rebase(offset, turn) {
    const yaw = 2 * Math.atan2(turn.y, turn.w);
    for (const b of this.gait.boots) {
      for (const p of [b.at, b.from, b.to]) p.applyQuaternion(turn).add(offset);
      b.dir += yaw; b.fromDir += yaw; b.toDir += yaw;
    }
    this.gait.yaw += yaw; this.gait.heading += yaw;
    for (const p of [this._root, this._prevRoot, this._localPos]) p.applyQuaternion(turn).add(offset);
    this.vel.applyQuaternion(turn); this.acc.applyQuaternion(turn);
  }

  update(dt, {
    state = 'walk', pos = null, external = false, foregroundArms = false, reach = null, release = 0, held = null, dive = null, mount = null, head = null, loose = null, armLayer = null,
    lookYaw = 0, renderPos = null, frameQuat = null, frameSpace = 'ship', frameOrigin = null, localPos = null, seatPose = null,
    swim = null, eyeHeight = null, yaw = 0, pitch = 0, up = null, forward = null, velocity = null, onGround, grounded = true,
    crouch, crouching = false, sprint, sprinting = false, slide, sliding: slides = false, slideDir = null, vy = 0,
    inCockpit = false, skydiving = false, ads = 0, hasScope = false, groundHeight = null, beat = null, stride = null, water = 0, snow = 0, fov = 62, wrist = null, eyeAt = null,
  } = {}) {
    const seat = seatPose?.pivot ? seatPose : null;
    const sit = seat ? clamp(seat.blend !== undefined ? Number(seat.blend) : 1, 0, 1) : 0;
    const framed = !!(frameQuat && frameOrigin && localPos), mode = framed ? frameSpace || 'ship' : 'tangent';
    const changed = mode !== this._frameMode;
    if (changed) {
      this._frameMode = mode;
      this._live = this._live && !!velocity && !dive && this.wSeat === 0;
      this._hasAnchor = false;
      this.groundHeight = null;
    }
    if (typeof groundHeight === 'function') this.groundHeight = groundHeight;
    else if (framed) this.groundHeight = null;

    const soon = this._live ? 1 - Math.exp(-2.5 * dt) : 1;
    this.light.share.value.lerp(this._share, soon);
    this.light.land.value.lerp(this._land, soon);

    // Nothing of the body is in a magnified sight; whoever watches keeps it all.
    const scoped = !external && (Number(ads) || 0) > .6 && !!hasScope;
    const shown = this.enabled && (state === 'walk' || state === 'shipwalk' || dive || (seat && sit > 1e-3))
      && !(inCockpit && !seat) && !skydiving && !scoped;
    if (!shown) {
      this.root.visible = false;
      this._live = false; this.over.way = null; this.over.left = 0;
      this.wSeat = 0;
      if (this.wrist.awake) this.wrist.reset(this);
      return;
    }
    this.root.visible = true;
    this.external = external;
    this._detail(external && this.off > (this.away ? 6 : 7));
    this._soak(dt || 0, water, swim && !dive && !seat ? clamp(Number(swim.blend) || 0, 0, 1) : 0);
    this.framed = framed;
    this.wSwim = swim && !dive && !seat ? clamp(Number(swim.blend) || 0, 0, 1) : 0;
    this.motion = { held, seat, pitch, lookYaw, dive, mount, loose, reach, release, swim: this.wSwim > 1e-3 ? swim : null };
    // the seat's back has the place of the pack
    // Seen from within, the head and the arms a tool is drawn with are shadow only.
    const armed = !external && (held || foregroundArms);
    this.upper.visible = external || !framed || !!mount;
    this.upper.layers.set(external ? this._layer : BODY_SHADE_LAYER);
    this.pack.visible = sit < .5;
    this.arms.visible = !armed || !framed;
    // (a jumper's are with the harness, in its own view)
    this.arms.layers.set(armed ? BODY_SHADE_LAYER : armLayer ?? this._layer);
    if (this.shades) {
      const [, arms, upper, pack] = this.shades;
      arms.visible = this.arms.visible; upper.visible = this.upper.visible; pack.visible = this.pack.visible;
    }

    const paused = !(dt > 1e-6 && Number.isFinite(dt)), step = paused ? 0 : Math.min(dt, .1);
    this.time += step;
    this._raising = this.wrist.ask(step, wrist, this);
    if (this._raising) this._view = { pitch: clamp(Number(pitch) || 0, -1.5, 1.5), yaw, eye: Number(eyeAt?.[0] ?? eyeHeight ?? lerp(PACE.eye, CROUCH_EYE, this.wCrouch)), ahead: Number(eyeAt?.[1]) || 0, fov, dt: step, head };

    if (framed) {
      if (changed && this._live) {
        _q.copy(frameQuat).invert().multiply(this._basisQuat);
        read(localPos, _a).addScaledVector(velocity, -step).sub(_b.copy(this._localPos).applyQuaternion(_q));
        this._rebase(_a, _q);
      }
      read(localPos, this._localPos);
      this._basisQuat.copy(frameQuat).normalize();
      this._invBasisQuat.copy(this._basisQuat).invert();
      this._up.set(0, 1, 0).applyQuaternion(this._basisQuat).normalize();
      this.root.quaternion.copy(this._basisQuat);
      this.root.position.copy(this._localPos).applyQuaternion(this._basisQuat).add(frameOrigin);
    } else {
      const world = read(pos, _c);
      this._carry(up);
      if (velocity) {
        read(velocity, _a).applyQuaternion(this._invBasisQuat);
        if (!paused && this._live) { this._localPos.x += _a.x * step; this._localPos.z += _a.z * step; }
      } else {
        if (!this._hasAnchor) { this._anchorWorld.copy(world); this._hasAnchor = true; }
        this._localPos.subVectors(world, this._anchorWorld).applyQuaternion(this._invBasisQuat);
      }
      if (this._localPos.lengthSq() > 4096) {
        this._anchorWorld.copy(world);
        this._rebase(_a.copy(this._localPos).negate(), _q.identity());
        this._localPos.set(0, 0, 0);
      }
      this.root.position.copy(renderPos ? read(renderPos, _a) : world);
      this.root.quaternion.copy(this._basisQuat);
    }

    if (forward) {
      read(forward, _a).applyQuaternion(this._invBasisQuat);
      if (_a.x * _a.x + _a.z * _a.z > 1e-8) yaw = Math.atan2(-_a.x, -_a.z);
    }
    pitch = clamp(Number(pitch) || 0, -1.5, 1.5);
    const pose = this.pose;
    this.wSeat = sit;
    for (let i = 0; i < 2; i++) pose.shrug[i].identity();

    if (dive) {
      this.facing = yaw;
      pose.copy(dive.pose);
      // (it is told about the eye)
      const eye = -this._localPos.y;
      for (const p of [pose.pelvis, ...pose.ankle]) p.y += eye;
      turned(pose.headQ, -clamp(pitch * .7, -.8, .6), clamp(-lookYaw, -1.1, 1.1));
      this._lay(yaw, _a.set(0, 0, 0));
      this.footShade.update(this.gait.boots, this.rig.at.ankle, 0, 0);
      return;
    }

    // On something that is ridden: whoever steers it says how the body stands.
    if (mount) {
      this.facing = 0;
      pose.copy(mount.pose);
      this._goOver('mount', 0, _a.set(0, 0, 0), step);
      this._lay(0, _a.set(0, 0, 0));
      this.footShade.update(this.gait.boots, this.rig.at.ankle, 0, 0);
      this._live = false; this.airTime = this.wAir = this.wReach = this.wCrouch = this.wSlide = this.drop = this.dropVel = 0;
      return;
    }

    const onFoot = onGround !== undefined ? !!onGround : !!grounded;
    const isSlide = (slide !== undefined ? !!slide : !!slides) && !framed;
    const isCrouch = (crouch !== undefined ? !!crouch : !!crouching) && !isSlide;
    const eye = eyeHeight !== null && eyeHeight !== undefined ? Number(eyeHeight) : lerp(PACE.eye, CROUCH_EYE, this.wCrouch);
    this.facing = yaw;
    this.wCrouch += ((isCrouch ? 1 : 0) - this.wCrouch) * ease(11, step);
    this.wSlide += ((isSlide ? 1 : 0) - this.wSlide) * ease(isSlide ? 11 : 9, step);

    // The hips are set back from the eye by as much as the body leans.
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    this._root.set(this._localPos.x + sin * this.back, this._localPos.y, this._localPos.z + cos * this.back);
    if (!this._live || this._root.distanceToSquared(this._prevRoot) > 4) {
      this._prevRoot.copy(this._root);
      this.vel.set(0, 0, 0); this.acc.set(0, 0, 0);
      this.gait.reset();
      this.gait.stand(this._root, yaw, this._ground, this.wCrouch);
      this.gait.yaw = yaw;
      this._live = true;
    }
    if (!paused) {
      // The walker's own speed; without one, how far it came
      // (aboard, it is told in the frame that carries both, as the place is)
      if (velocity) { read(velocity, _a); if (!framed) _a.applyQuaternion(this._invBasisQuat); _a.setY(0); }
      else _a.subVectors(this._root, this._prevRoot).divideScalar(step).setY(0);
      if (sit > 0) _a.set(0, 0, 0);
      _b.copy(this.vel);
      this.vel.lerp(_a, ease(velocity ? 40 : 22, step));
      _b.subVectors(this.vel, _b).divideScalar(step).clampLength(0, 30);
      this.acc.lerp(_b, ease(7, step));
    }
    this._prevRoot.copy(this._root);
    const speed = Math.hypot(this.vel.x, this.vel.z);

    // Off the ground and on to it again
    const flying = !onFoot && this.wSwim < .5 && sit <= 0;
    if (flying) {
      if (this.airTime === 0) this.airSide = this.gait.boots[0].at.distanceToSquared(this._root) > 0 && this._ahead(this.gait.boots[0], yaw) > this._ahead(this.gait.boots[1], yaw) ? -1 : 1;
      // A kick of the jets changes how it goes from one moment to the next; limbs have weight and
      // come after. What falls at the pull of a world they follow as it is.
      const climb = Number(vy) || 0, first = this.airTime === 0;
      this.airTime += step;
      const most = 21 * step, vyLimbs = first ? climb : this.air.vy + clamp(climb - this.air.vy, -most, most);
      if (first) this.airGather = lerp(5, 14, smoothstep(Math.abs(climb), .8, 3.6));
      Object.assign(this.air, { vy: vyLimbs, speed: first ? speed : lerp(this.air.speed, speed, ease(5, step)), air: this.airTime, side: this.airSide });
      this.fallSpeed = Math.min(this.fallSpeed, Number(vy) || 0);
    } else if (this.airTime > 0) {
      if (this.wSwim < .5 && this.airTime > .09) {
        this._plant(yaw);
        const going = speed > 1.2;
        if (going) this.gait.land(this.airSide > 0 ? 1 : 0, this._root, this.vel);
        this.dropVel += clamp(-this.fallSpeed * (going ? .55 : .92), 0, 5.4);
      }
      this.airTime = 0;
      this.fallSpeed = 0;
    }
    this.wAir += ((flying && this.airTime > .05 ? 1 : 0) - this.wAir) * ease(flying ? this.airGather : 22, step);
    this.wReach += ((flying && this.airTime > .05 ? 1 : 0) - this.wReach) * ease(flying ? Math.min(9, this.airGather) : 6.5, step);
    // (a stiff spring: a long frame is taken in several steps, or it throws the whole body up and down)
    for (let left = step; left > 1e-5; left -= .02) {
      const h = Math.min(left, .02);
      this.dropVel += (-150 * this.drop - 21 * this.dropVel) * h;
      this.drop = clamp(this.drop + this.dropVel * h, -.03, .34);
    }

    if (sit > 0) {
      this._seat(seat);
      for (let i = 0; i < 2; i++) {
        const b = this.gait.boots[i];
        b.at.copy(this.other.ankle[i]).setY(0).applyAxisAngle(Y, Number(seat.yaw) || 0).add(_a.fromArray(seat.pivot));
        b.at.y = this._localPos.y;
        b.dir = Number(seat.yaw) || 0; b.pitch = 0; b.swing = false; b.stood = 1;
      }
      this.gait.on = false;
    } else if (!flying && this.wSwim < .9 && !isSlide) {
      this.gait.deep = snow;
      if (!paused) this.gait.update(step, { root: this._root, vel: this.vel, yaw, ground: this._ground, crouch: this.wCrouch, beat, stride });
    } else {
      // In the air the stride is held as it was, and otherwise let go of.
      const { moving, run } = this.gait, keep = flying ? 1 : Math.exp(-9 * step);
      this.gait.stand(this._root, yaw, this._ground, 0);
      this.gait.yaw = yaw;
      this.gait.moving = moving * keep;
      this.gait.run = run * keep;
    }
    if (sit > 0) for (const b of this.gait.boots) this.gait.solve(b, this._ground, step, 0);

    const g = this.gait;
    this.phase = g.phase;
    this.wMove = g.moving;
    this.wSprint = g.run;
    // (as for one who looks at their feet, always: did the hips go back only then, the legs would
    // swing after them, and a boot come off the ground, each time the head goes down)
    const down = external ? 0 : 1;
    this.down += (down - this.down) * ease(12, step);

    this.stands = !flying && !isSlide && this.wSwim < .5;
    this._upright(step, { yaw, pitch, lookYaw, speed, eye, sit, water });
    if (this.wAir > .002 || this.wReach > .002) {
      const o = this.other.copy(pose);
      airborne(o, { ...this.air, time: this.time, hip: eye - PACE.eye + .940 }, _chest);
      if (!external) this._underEye(o, eye, this.down);
      pose.mix(o, this.wAir, { arms: this.wReach });
    }
    if (this.wSlide > .002) {
      const o = this.other.copy(pose);
      const way = slideDir ? read(slideDir, _a).applyQuaternion(this._invBasisQuat) : null;
      const aside = way && way.lengthSq() > .05 ? clamp(wrap(Math.atan2(-way.x, -way.z) - yaw), -1.1, 1.1) : 0;
      sliding(o, { aside, speed, time: this.time, eye, ground: this._under(yaw) }, _chest);
      turned(o.headQ, -clamp(pitch * .8, -.9, .6));
      pose.mix(o, this.wSlide);
    }
    if (sit <= 0 && this.wSwim < .002) {
      // Between one way of holding the feet and another they may not go under.
      const at = this._under(yaw);
      for (let i = 0; i < 2; i++) pose.ankle[i].y += Math.max(0, under(pose.ankle[i], pose.foot[i], pose.toe[i], at));
    }
    if (this.wSwim > .002) {
      const o = this.other.copy(pose);
      let aside = 0;
      if (speed > .3) { const off = wrap(Math.atan2(-this.vel.x, -this.vel.z) - yaw); aside = clamp(Math.abs(off) > 1.9 ? 0 : off, -1, 1) * .8 * (swim.move || 0); }
      this.swimAside = (this.swimAside || 0) + (aside - (this.swimAside || 0)) * ease(4, step);
      // It takes a kick to lie flat, and a moment to sit up again.
      this.swimLie = this._live && this.wSwim > .05 ? this.swimLie + ((swim.move || 0) - this.swimLie) * ease(5.5, step) : swim.move || 0;
      this.treadPhase = (this.treadPhase + step * (.55 + .17 * (swim.move || 0))) % 1;
      swimming(o, { ...swim, move: this.swimLie, tread: this.treadPhase, surface: Number.isFinite(swim.surface) ? swim.surface : eye - .20, eyeZ: -this.back, pitch, external, aside: this.swimAside }, _chest);
      pose.mix(o, this.wSwim);
    }
    if (this._raising) this.wrist.posture(pose, this);
    if (!external && sit <= 0) this._outOfSight(pose, step, eye, fov); else this._stood = false;
    if (sit > 0) {
      // Up out of the chair: the body goes over the feet, then straightens
      this._seat(seat, pitch);
      _b.fromArray(seat.pivot).sub(this._root);
      _q.setFromAxisAngle(Y, (Number(seat.yaw) || 0) - yaw);
      const o = this.other;
      _b.applyAxisAngle(Y, -yaw);
      for (const p of [o.pelvis, ...o.ankle]) p.applyQuaternion(_q).add(_b);
      for (const p of o.knee) p.applyQuaternion(_q);
      for (const r of [o.pelvisQ, o.headQ, ...o.foot]) r.premultiply(_q);
      const rises = Number.isFinite(seat.rise), lift = rises ? sit : smoothstep(sit, 0, 1);
      const fold = rises ? 0 : Math.sin(Math.PI * lift) * .42;
      pose.mix(o, lift);
      if (fold > .01) pose.waistQ.multiply(_q.setFromAxisAngle(X, -fold));
    }
    _a.subVectors(this._root, this._localPos);
    // (out of a chair one is free to go before one stands quite straight)
    if (sit > 0 && !Number.isFinite(seat.rise)) this.over.way = null; else this._goOver(sit > 0 ? 'seat' : 'walk', yaw, _a, step);
    this._lay(yaw, _a);
    this.footShade.update(g.boots, this.rig.at.ankle, this._localPos.y, (1 - this.wSwim) * (1 - sit) * (1 - .7 * this.wSlide));
  }

  _ahead(b, yaw) { return -(b.at.x - this._root.x) * Math.sin(yaw) - (b.at.z - this._root.z) * Math.cos(yaw); }
  _under(yaw) {
    return (v) => {
      const x = this._root.x + v.x * Math.cos(yaw) + v.z * Math.sin(yaw), z = this._root.z - v.x * Math.sin(yaw) + v.z * Math.cos(yaw);
      return clamp(this._ground(x, z) - this._localPos.y, -.35, .35);
    };
  }

  // Come down on the feet as they are held, not where they left from.
  _plant(yaw) {
    const g = this.gait;
    for (let i = 0; i < 2; i++) {
      const b = g.boots[i], a = this.pose.ankle[i];
      b.at.set(this._root.x + a.x * Math.cos(yaw) + a.z * Math.sin(yaw), 0, this._root.z - a.x * Math.sin(yaw) + a.z * Math.cos(yaw));
      b.dir = yaw - b.side * .1; b.pitch = 0; b.swing = false; b.u = 1; b.stood = .1;
      g.level(b, b.at, this._ground, b.tilt);
    }
    g.on = false;
    g.yaw = yaw;
  }

  // What has been in the water is dark until it has dried, and shines until that has run off.
  _soak(dt, water, swimming) {
    const w = this.light.wet.value, to = swimming > .5 ? 2.1 : water > .02 ? water + .07 : 0;
    if (to > 0) { w.x = to > w.x || w.y < .1 ? to : w.x + (to - w.x) * ease(.05, dt); w.y = w.z = 1; }
    else { w.y = Math.max(0, w.y - dt / 90); w.z = Math.max(0, w.z - dt / 16); }
    w.w = swimming > .5 || water > 1.05 ? 1 : Math.max(0, w.w - dt / 30);
  }

  // Some metres off a third of the triangles draws the same picture.
  _detail(away) {
    const { parts } = this;
    if (!parts || away === this.away) return;
    this.away = away;
    for (const [mesh, name] of [[this.mesh, 'lower'], [this.arms, 'arms'], [this.upper, 'upper'], [this.pack, 'pack']]) mesh.geometry = parts[away ? `${name}-far` : name];
    this.hands.gloves.forEach((mesh, i) => { mesh.geometry = parts.gloves[away ? 'far' : 'near'][i]; });
  }

  // Walking, running, standing and going low: feet first, then the rest.
  _upright(dt, { yaw, pitch, lookYaw, speed, eye, sit, water }) {
    const { pose, gait: g, wCrouch: k, external } = this;
    const m = g.moving, run = g.run * m, p = g.phase * TAU, t = this.time;
    const way = 1 - 2 * g.back, low = k * (1 - g.kneel), kneel = k * g.kneel;
    // As people go at this pace, in steps so much longer than theirs were
    const longer = g.step / g.stride.step, more = clamp(Math.pow(longer, .6), .35, 1.2) * clamp(speed / Math.min(.85, g.stride.pace), .3, 1), S = g.stride.at(g.phase, more), M = S.mid;

    const press = reaching(this.motion.reach, this._localPos, yaw), thrown = this.motion.release || 0;

    // Lean: into the pace, the slope, and against being pushed
    const fwd = this.vel.x * -Math.sin(yaw) + this.vel.z * -Math.cos(yaw);
    const push = this.acc.x * -Math.sin(yaw) + this.acc.z * -Math.cos(yaw), aside = this.acc.x * Math.cos(yaw) - this.acc.z * Math.sin(yaw);
    let slope = 0;
    if (speed > .4 && this.groundHeight) {
      const dx = this.vel.x / speed * .45, dz = this.vel.z / speed * .45;
      slope = clamp((this._ground(this._root.x + dx, this._root.z + dz) - this._ground(this._root.x - dx, this._root.z - dz)) / .9, -.8, .8);
    }
    g.slope += (slope - g.slope) * ease(6, dt);
    const climb = Math.max(0, g.slope), descend = Math.max(0, -g.slope);
    let lean = .015 * (1 - m) + clamp(push * .016, -.21, .17)
      + climb * .42 * m - descend * .22 * m + .74 * low + .24 * kneel + this.drop * 1.5;
    lean += .06 * press.w + .10 * thrown;
    if (external) lean += Math.max(0, -pitch - .5) * .30 * (1 - k);
    this.lean += (lean - this.lean) * ease(9, dt);
    this.bank += (clamp(aside * .020 + g.turn * speed * .012, -.20, .20) - this.bank) * ease(7, dt);

    // one leg carries most of it, and now and then the other takes over
    const breath = Math.sin(t * 1.55), shift = Math.tanh(2.6 * Math.sin(t * .16 + .9)) + .06 * Math.sin(t * .47), rest = (1 - m) * (1 - k);
    const L = this.lean, share = lerp(.40, .52, k), going = m * (1 - kneel);
    turned(pose.pelvisQ, L * share, g.hipYaw, this.bank * .5 + .070 * shift * rest).multiply(twisted(_q, M, 3, going));
    // The ribs answer the hips and keep to the way the eyes go
    // (and a shoulder goes after the hand that reaches or throws)
    const ribs = g.hipYaw * .32 + (press.i ? .24 : -.24) * press.w - .34 * thrown;
    turned(_chest, L - .008 * breath * (1 - m * .5), ribs, this.bank - .048 * shift * rest).multiply(twisted(_q, M, 6, going));
    _r.copy(pose.pelvisQ).slerp(_chest, lerp(.5, .66, k));
    pose.waistQ.copy(pose.pelvisQ).invert().multiply(_r);
    pose.chestQ.copy(_r).invert().multiply(_chest);

    // Hips: as high as walking leaves them, never higher than the legs reach
    const bob = M[1] - S.still(1);
    this.rise = clamp(bob * lerp(62, 48, g.run), -1.7, 1.7); this.sway = clamp(-M[0] * 50, -1, 1);   // how the head goes, for the view
    let hip = lerp(.951, S.still(1) - .008 - .05 * clamp(longer - 1, 0, .6), m) + bob * m;
    hip = lerp(hip, .545 + bob * m, low);
    hip = lerp(hip, .515, kneel);
    hip -= this.drop + descend * .06 * m + climb * .13 * m + clamp(-this.lean * .35, 0, .06);
    const dip = Math.max(0, lerp(PACE.eye, CROUCH_EYE, k) - eye - .015) * (1 - this.wSlide);
    hip -= dip * .8;
    pose.pelvis.set(M[0] * going + .050 * shift * rest, hip + .05 + .0025 * breath * rest, .10 * Math.sin(L) + .045 * k + M[2] * going);
    // where the sockets are, in the flat frame, to see what the boots allow
    const c = Math.cos(yaw), s = Math.sin(yaw);
    for (let i = 0; i < 2; i++) {
      _a.set((i ? 1 : -1) * REST.hip.x, -.05, 0).applyQuaternion(pose.pelvisQ).add(pose.pelvis);
      _hips[i].set(this._root.x + _a.x * c + _a.z * s, _a.y - pose.pelvis.y, this._root.z - _a.x * s + _a.z * c);
    }
    const want = pose.pelvis.y + this._localPos.y, top = sit > 0 || !this.stands ? want : g.ceiling(_hips, want + .05), d = top - want;
    // eased where the one takes over from the other
    let over = d < -.02 ? d : d > .02 ? 0 : -((.02 - d) ** 2) / .08;
    // (a leg that is short of its boot lets go of it before the body goes down after it)
    over = Math.max(over, -.24);
    // nor does it drop at once: a boot may be a moment late on the ground
    const sunk = this.sink || 0, by = (over - sunk) * ease(over < sunk ? 45 : 14, dt || 1);
    this.sink = this._live ? sunk + clamp(by, -.9 * dt, .8 * dt) : sunk + by;
    pose.pelvis.y = want + this.sink - this._localPos.y;

    // Seen from inside, the shoulders keep under and behind the eye.
    let back = EYE + this._spineAhead(pose);
    if (!external) { this._underEye(pose, eye, this.down); back = EYE + .13; }
    back = clamp(back, .08, .55);
    this.back += (lerp(EYE + .10 * run, back, Math.max(k, .5)) + (external ? 0 : this.behind) - this.back) * (this._live ? ease(5, dt) : 1);

    // Head: on what is looked at, with a little of the body in it
    chestTurn(pose, _chest);
    const nod = .012 * breath * rest;
    turned(pose.headQ, -clamp(pitch * .86 + nod, -1.15, .85), clamp(-lookYaw, -1.2, 1.2) - clamp(g.turn * .02, -.12, .12) + .02 * Math.sin(t * .43) * rest, this.bank * .35);
    for (let c = 0; c < 3; c++) _turns[c] = M[9 + c] - S.still(9 + c);
    pose.headQ.multiply(twisted(_q, _turns, 0, going * .6));

    // Feet
    for (let i = 0; i < 2; i++) {
      const b = g.boots[i];
      _a.copy(b.ankle).sub(this._root);
      pose.ankle[i].set(_a.x * c - _a.z * s, _a.y, _a.x * s + _a.z * c);
      pose.foot[i].setFromAxisAngle(Y, -yaw).multiply(b.quat);
      pose.toe[i] = b.toe;
      const turnOut = wrap(b.dir - yaw) * .55 + g.hipYaw * .45;
      const side = i ? 1 : -1;
      pose.knee[i].set(-Math.sin(turnOut) + side * lerp(.05, .22, k), 0, -Math.cos(turnOut));
      if (going > .002) { const K = S.leg[i]; pose.knee[i].lerp(_a.set(K[2] + side * .10 * low, K[3], K[4]).normalize().applyAxisAngle(Y, turnOut - K[1] * .55), going); }
      if (k > .01 && !i) pose.knee[i].y += .1 * kneel;
      // At ease nobody stands with both feet alike: the right one rests a little ahead
      // and turned out. It is set down so, and stays till it is next lifted.
      if (b.swing || !this._live) this.eased[i] += (rest - this.eased[i]) * (this._live ? ease(12, dt) : 1);
      const eased = this.eased[i];
      if (eased > .002) {
        const out = (i ? .15 : .02) * eased;
        pose.ankle[i].x += (i ? .014 : -.004) * eased; pose.ankle[i].z += (i ? -.038 : .010) * eased;
        pose.foot[i].premultiply(_q.setFromAxisAngle(Y, -side * out));
        pose.knee[i].applyAxisAngle(Y, -side * out);
      }
    }

    // Arms as they were carried; held some way of their own low, and in water
    const lift = smoothstep(water, .62, 1.05) * (1 - this.wSwim);
    this.raise += (lift - this.raise) * ease(5, dt);
    turned(_level, L * .25, ribs * .6);
    // (and higher the faster: they were recorded at an easier run)
    const free = m * (1 - k) * (1 - this.raise), fast = g.run * smoothstep(speed, 3.6, 5.6);
    for (let i = 0; i < 2; i++) {
      const side = i ? 1 : -1, drive = side * Math.cos(p - .16) * way;
      const idle = Math.sin(t * .9 + i * 2.1) * .014;
      const joints = {
        raise: -.05 + idle, out: .125 + .012 * breath * rest - .03 * side * shift * rest, bend: .30, inward: .10, roll: .12, curl: i ? .49 : .44,
      };
      // Low, the hands come up before the body; on the knee one rests on it
      const crouched = { raise: .20 + .22 * drive * m, out: .24, bend: .98 + .1 * drive * m, inward: .34, roll: .55, curl: .5 };
      const knee = i ? { raise: .34, out: .24, bend: .60, inward: .30, roll: .6, curl: .35 } : { raise: .12, out: .17, bend: 1.16, inward: .02, roll: 1.25, curl: .22 };
      const wade = { raise: .20 + .16 * drive * m, out: 1.08, bend: .72, inward: -.62, roll: 1.35, curl: .22 };
      for (const key in joints) joints[key] = lerp(lerp(lerp(joints[key], crouched[key], low), knee[key], kneel), wade[key], this.raise);
      joints.out += this.drop * 1.3; joints.bend += this.drop * 1.5; joints.raise += this.drop * .5;
      hangArm(pose, i, joints, _level, _chest);
      pose.shrug[i].identity();
      if (free > .002) carriedArm(pose, i, S.arm[i], { raise: this.drop * .5 + .20 * fast, out: .07 + this.drop * 1.3 + .10 * descend, bend: this.drop * 1.5 + .34 * fast, curl: lerp(.42, .85, g.run) }, free);
    }
  }

  _spineAhead(pose) { return -spine(pose, _b).z - pose.pelvis.z + REST.head.z; }

  _underEye(pose, eye, down) {
    spine(pose, _b);
    const high = pose.pelvis.y + _b.y + .107 - eye;
    if (high > 0) pose.pelvis.y -= high;
    pose.pelvis.z = -this.back + .115 + .10 * down - _b.z;
  }

  // The body keeps far enough behind the eye that the lower edge of the picture,
  // looking at the feet and so past straight down, does not come to where the suit is
  // open; whichever way it looks now, or the body would lurch as the head goes down.
  _outOfSight(pose, dt, eye, fov) {
    spine(pose, _b);
    chestTurn(pose, _q);
    _c.subVectors(REST.head, REST.chest).applyQuaternion(_q);
    const past = clamp(LOWEST + (fov / 2 + 4) * Math.PI / 180 - Math.PI / 2, 0, .8), tan = Math.tan(past);
    let need = 0;
    for (const p of OPEN) {
      _a.copy(p).applyQuaternion(_q).add(_b).sub(_c).add(pose.pelvis);
      need = Math.max(need, Math.max(0, eye - _a.y) * tan - (_a.z + this.back));
    }
    need = past > 0 ? Math.min(need, .45) : 0;
    this.behind += (need - this.behind) * (this._stood ? ease(5, dt) : 1); this._stood = true;
    pose.pelvis.z += this.behind;
  }

  _seat(seat, pitch = 0) {
    const o = this.other;
    seated(o, seat, (Number.isFinite(seat.floorY) ? seat.floorY : seat.pivot[1] ?? seat.pivot.y) - (seat.pivot[1] ?? seat.pivot.y), this.time, _chest, !this.external);
    turned(o.headQ, -clamp(pitch * .7, -.7, .5), clamp(-this.motion.lookYaw, -1.2, 1.2));
    const up = smoothstep(Number(seat.rise) || 0, .45, .95);   // (let go of the chair the arms come forward past the hips)
    for (let i = 0; i < 2; i++) hangArm(o, i, { raise: lerp(.5, .24, up), out: .2, bend: lerp(1.1, .52, up), inward: .1, roll: lerp(1.2, .5, up), curl: lerp(.2, .42, up) }, _q.identity(), _chest);
  }

  // From a walker to somebody who rides, and back, the body is told by another: what it was
  // the frame before is let go of in a moment, or its limbs would jump.
  _goOver(way, yaw, origin, dt) {
    const o = this.over, frame = _m.compose(_c.copy(origin), _q.setFromAxisAngle(Y, yaw), ONE).premultiply(_n.compose(this.root.position, this.root.quaternion, ONE));
    if (o.way && o.way !== way) {
      _n.copy(frame).invert().multiply(o.frame).decompose(_b, _r, _c); o.left = _b.length() < 1.2 ? GOES : 0;
      const { was } = o; for (const p of [was.pelvis, ...was.ankle]) p.applyQuaternion(_r).add(_b);
      for (const q of [was.pelvisQ, was.headQ, ...was.foot]) q.premultiply(_r); for (const k of was.knee) k.applyQuaternion(_r);
      o.from.copy(was);
    }
    o.way = way; o.frame.copy(frame);
    if (o.left > 0) { o.left -= dt; const k = 1 - Math.max(0, o.left) / GOES; this.pose.mix(o.from, 1 - k * k * (3 - 2 * k)); }
    o.was.copy(this.pose);
  }

  _lay(yaw, origin) {
    this.hands.hold(this, this.pose, origin, yaw);
    if (this._raising) { this._view.yaw = yaw; this.wrist.aim(this.pose, this, origin, this._view); }
    this.rig.lay(this.pose, origin, yaw, this.hands.grips, this._raising ? this.wrist.raise : null);
    this.light.bent.value.copy(this.rig.bent);
    this.hands.follow(this);
    this.root.updateMatrixWorld(true);
    if (this._raising) this.wrist.settle(this);
  }

  dispose() {
    this.root.parent?.remove(this.root);
    this.hands.dispose();
    this.skeleton.dispose();
  }
}

const blank = new THREE.BufferGeometry();
blank.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
blank.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(9), 3));
blank.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(6), 2));
blank.setAttribute('kind', new THREE.BufferAttribute(new Uint8Array(12), 4, true));
blank.setAttribute('fold', new THREE.BufferAttribute(new Int16Array(12), 4, true));
blank.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint8Array(12), 4));
blank.setAttribute('skinWeight', new THREE.BufferAttribute(new Uint8Array(12).fill(64), 4, true));
blank.setIndex([0, 1, 2]);

const GOES = .42, ONE = new V(1, 1, 1), _m = new THREE.Matrix4(), _n = new THREE.Matrix4();     // seconds from one way to the other
const _turns = [0, 0, 0], _a = new V(), _b = new V(), _c = new V(), _q = new Q(), _r = new Q(), _chest = new Q(), _level = new Q(), _hips = [new V(), new V()];
