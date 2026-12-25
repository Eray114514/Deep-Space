import * as THREE from 'three';
import { t } from './i18n/index.js';

export const PHOTO_RADIUS = Object.freeze({
  walk: 24,
  skydive: 30,
  shipwalk: 40,
  landed: 48,
  space: 160,
});

export const PHOTO_SPEED = Object.freeze({
  walk: 2.5,
  skydive: 3,
  shipwalk: 2.5,
  landed: 4,
  space: 12,
});

export const FOV_MIN = 8;
export const FOV_MAX = 100;
const PITCH_MAX = (89 * Math.PI) / 180;
const ROLL_MAX = (45 * Math.PI) / 180;
const SENSOR_HALF_HEIGHT_MM = 12;

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _xAxis = new THREE.Vector3();
const _yAxis = new THREE.Vector3();
const _zAxis = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _targetVel = new THREE.Vector3();
const _offset = new THREE.Vector3();
const _radial = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _invRef = new THREE.Quaternion();
const _qLocal = new THREE.Quaternion();
const _qEuler = new THREE.Quaternion();
const _euler = new THREE.Euler(0, 0, 0, 'YXZ');

function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

export function focalLengthFromFov(vfovDeg) {
  const fov = clamp(Number(vfovDeg) || 62, FOV_MIN, FOV_MAX);
  const halfRad = (fov * Math.PI) / 360;
  return SENSOR_HALF_HEIGHT_MM / Math.tan(halfRad);
}

export function fovFromFocalLength(mm) {
  const focal = Math.max(0.5, Number(mm) || 20);
  const vfov = (2 * Math.atan(SENSOR_HALF_HEIGHT_MM / focal) * 180) / Math.PI;
  return clamp(vfov, FOV_MIN, FOV_MAX);
}

export function cropRect(w, h, aspect = null) {
  const cw = Math.max(1, Math.round(Number(w) || 1));
  const ch = Math.max(1, Math.round(Number(h) || 1));
  if (aspect == null || !Number.isFinite(aspect) || aspect <= 0) {
    return { x: 0, y: 0, w: cw, h: ch };
  }
  const viewAspect = cw / ch;
  if (viewAspect > aspect) {
    const rw = clamp(Math.round(ch * aspect), 1, cw);
    const x = Math.floor((cw - rw) / 2);
    return { x, y: 0, w: rw, h: ch };
  }
  const rh = clamp(Math.round(cw / aspect), 1, ch);
  const y = Math.floor((ch - rh) / 2);
  return { x: 0, y, w: cw, h: rh };
}

function cleanFilePart(value) {
  if (value == null) return '';
  return String(value)
    .trim()
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '')
    .trim();
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function photoFileName({ system = '', body = '' } = {}, date = new Date()) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const stamp = `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
  const sys = cleanFilePart(system);
  const bod = cleanFilePart(body);
  return [t('app.name'), sys, bod, stamp].filter(Boolean).join('-') + '.png';
}

function buildTangentBasis(up, quaternion, outQuat) {
  if (up && up.lengthSq() > 1e-10) _yAxis.copy(up).normalize();
  else _yAxis.set(0, 1, 0);

  // Project camera forward (-Z) onto the tangent plane perpendicular to up.
  _fwd.set(0, 0, -1).applyQuaternion(quaternion);
  _v1.copy(_fwd).addScaledVector(_yAxis, -_fwd.dot(_yAxis));
  if (_v1.lengthSq() < 1e-8) {
    // Camera points nearly along +/-up: fall back to camera -Y or +X, then world axes.
    _v2.set(0, -1, 0).applyQuaternion(quaternion);
    _v1.copy(_v2).addScaledVector(_yAxis, -_v2.dot(_yAxis));
  }
  if (_v1.lengthSq() < 1e-8) {
    _v2.set(1, 0, 0).applyQuaternion(quaternion);
    _v1.copy(_v2).addScaledVector(_yAxis, -_v2.dot(_yAxis));
  }
  if (_v1.lengthSq() < 1e-8) {
    _v2.set(0, 0, -1);
    _v1.copy(_v2).addScaledVector(_yAxis, -_v2.dot(_yAxis));
  }
  if (_v1.lengthSq() < 1e-8) {
    _v2.set(1, 0, 0);
    _v1.copy(_v2).addScaledVector(_yAxis, -_v2.dot(_yAxis));
  }
  _v1.normalize();
  _zAxis.copy(_v1).negate();
  _xAxis.crossVectors(_yAxis, _zAxis).normalize();
  _zAxis.crossVectors(_xAxis, _yAxis).normalize();
  _mat.makeBasis(_xAxis, _yAxis, _zAxis);
  outQuat.setFromRotationMatrix(_mat);
}

export class PhotoCameraRig {
  constructor() {
    this.position = new THREE.Vector3();
    this.center = new THREE.Vector3();
    this.velocity = new THREE.Vector3();
    this.upRef = new THREE.Vector3(0, 1, 0);
    this.refQuat = new THREE.Quaternion();
    this._quat = new THREE.Quaternion();

    this.targetYaw = 0;
    this.targetPitch = 0;
    this.targetRoll = 0;
    this.yaw = 0;
    this.pitch = 0;
    this.roll = 0;

    this.fov = 62;
    this.radius = PHOTO_RADIUS.space;
    this.speed = PHOTO_SPEED.space;
    this._home = null;
  }

  begin({
    position,
    quaternion,
    up,
    center,
    radius = PHOTO_RADIUS.space,
    fov = 62,
    speed = PHOTO_SPEED.space,
  }) {
    this.position.copy(position);
    this.center.copy(center || position);
    this.velocity.set(0, 0, 0);
    this.radius = Math.max(0.5, Number(radius) || PHOTO_RADIUS.space);
    this.speed = Math.max(0.1, Number(speed) || PHOTO_SPEED.space);
    this.fov = clamp(Number(fov) || 62, FOV_MIN, FOV_MAX);

    const srcQuat = quaternion || _qEuler.identity();
    buildTangentBasis(up, srcQuat, this.refQuat);
    this.upRef.copy(_yAxis);

    _invRef.copy(this.refQuat).invert();
    _qLocal.copy(_invRef).multiply(srcQuat).normalize();
    _euler.setFromQuaternion(_qLocal, 'YXZ');

    this.yaw = _euler.y;
    this.pitch = _euler.x;
    this.roll = _euler.z;
    this.targetYaw = this.yaw;
    this.targetPitch = this.pitch;
    this.targetRoll = this.roll;

    this._home = {
      position: this.position.clone(),
      yaw: this.yaw,
      pitch: this.pitch,
      roll: this.roll,
      fov: this.fov,
    };
  }

  look(dx, dy, viewportH = 900) {
    void viewportH;
    const sens = 0.0032 * (this.fov / 62);
    this.targetYaw -= (Number(dx) || 0) * sens;
    this.targetPitch = clamp(this.targetPitch - (Number(dy) || 0) * sens, -PITCH_MAX, PITCH_MAX);
  }

  setRoll(deg) {
    const rad = ((Number(deg) || 0) * Math.PI) / 180;
    this.targetRoll = clamp(rad, -ROLL_MAX, ROLL_MAX);
  }

  nudgeRoll(deltaDeg) {
    const rad = ((Number(deltaDeg) || 0) * Math.PI) / 180;
    this.targetRoll = clamp(this.targetRoll + rad, -ROLL_MAX, ROLL_MAX);
  }

  setFov(fovDeg) {
    this.fov = clamp(Number(fovDeg) || 62, FOV_MIN, FOV_MAX);
  }

  zoomBy(factor) {
    const k = Number(factor);
    if (!Number.isFinite(k) || k <= 0) return;
    this.fov = clamp(this.fov * k, FOV_MIN, FOV_MAX);
  }

  pan(dxPx, dyPx) {
    const scale = 0.01 * Math.max(0.25, this.speed / PHOTO_SPEED.walk);
    const q = this.quaternion;
    _right.set(1, 0, 0).applyQuaternion(q);
    _up.set(0, 1, 0).applyQuaternion(q);
    this.position.addScaledVector(_right, -(Number(dxPx) || 0) * scale);
    this.position.addScaledVector(_up, (Number(dyPx) || 0) * scale);
    this._clampPosition();
  }

  _clampPosition() {
    _offset.copy(this.position).sub(this.center);
    const dist = _offset.length();
    if (dist <= this.radius) return false;
    _radial.copy(_offset).multiplyScalar(1 / dist);
    this.position.copy(this.center).addScaledVector(_radial, this.radius);
    const outward = this.velocity.dot(_radial);
    if (outward > 0) this.velocity.addScaledVector(_radial, -outward);
    return true;
  }

  constrain(newPos) {
    if (!newPos) return;
    this.position.copy(newPos);
    this.velocity.set(0, 0, 0);
  }

  reset() {
    if (!this._home) return;
    this.position.copy(this._home.position);
    this.velocity.set(0, 0, 0);
    this.yaw = this._home.yaw;
    this.pitch = this._home.pitch;
    this.roll = this._home.roll;
    this.targetYaw = this._home.yaw;
    this.targetPitch = this._home.pitch;
    this.targetRoll = this._home.roll;
    this.fov = this._home.fov;
  }

  update(dt, {
    forward = 0,
    right = 0,
    up = 0,
    boost = false,
    fine = false,
    speedMul = 1,
  } = {}) {
    const step = clamp(Number(dt) || 0, 0, 0.1);
    if (step > 0) {
      const angAlpha = 1 - Math.exp(-20 * step);
      this.yaw += (this.targetYaw - this.yaw) * angAlpha;
      this.pitch += (this.targetPitch - this.pitch) * angAlpha;
      this.roll += (this.targetRoll - this.roll) * angAlpha;
    }

    const q = this.quaternion;
    _fwd.set(0, 0, -1).applyQuaternion(q);
    _right.set(1, 0, 0).applyQuaternion(q);
    _targetVel
      .set(0, 0, 0)
      .addScaledVector(_fwd, Number(forward) || 0)
      .addScaledVector(_right, Number(right) || 0)
      .addScaledVector(this.upRef, Number(up) || 0);
    if (_targetVel.lengthSq() > 1) _targetVel.normalize();
    const rate = this.speed * (Number(speedMul) || 1) * (boost ? 4 : 1) * (fine ? 0.25 : 1);
    _targetVel.multiplyScalar(rate);

    if (step > 0) {
      const velAlpha = 1 - Math.exp(-8 * step);
      this.velocity.lerp(_targetVel, velAlpha);
    }

    _offset.copy(this.position).sub(this.center);
    const preDist = _offset.length();
    if (preDist > 0.9 * this.radius && preDist > 1e-6) {
      _radial.copy(_offset).multiplyScalar(1 / preDist);
      const outward = this.velocity.dot(_radial);
      if (outward > 0) {
        const t = clamp((preDist - 0.9 * this.radius) / (0.1 * this.radius), 0, 1);
        this.velocity.addScaledVector(_radial, -outward * t);
      }
    }

    if (step > 0) {
      this.position.addScaledVector(this.velocity, step);
    }
    const clamped = this._clampPosition();
    return {
      clamped,
      distance: this.distance,
      radius: this.radius,
    };
  }

  get quaternion() {
    _euler.set(this.pitch, this.yaw, this.roll, 'YXZ');
    _qEuler.setFromEuler(_euler);
    return this._quat.copy(this.refQuat).multiply(_qEuler).normalize();
  }

  get distance() {
    return this.position.distanceTo(this.center);
  }
}
