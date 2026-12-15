import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  FOV_MAX,
  FOV_MIN,
  PHOTO_RADIUS,
  PHOTO_SPEED,
  PhotoCameraRig,
  cropRect,
  focalLengthFromFov,
  fovFromFocalLength,
  photoFileName,
} from '../src/photo-camera.js';

// 1. Focal length & FOV conversion
const fl396 = focalLengthFromFov(39.6);
assert.ok(Math.abs(fl396 - 33.33) < 0.15, `expected ~33.3mm for 39.6 deg, got ${fl396}`);
for (const fov of [FOV_MIN, 18, 39.6, 62, 85, FOV_MAX]) {
  const back = fovFromFocalLength(focalLengthFromFov(fov));
  assert.ok(Math.abs(back - fov) < 1e-6, `roundtrip failed for ${fov}: got ${back}`);
}

// 2. cropRect on 1920x1080
{
  const r239 = cropRect(1920, 1080, 2.39);
  assert.equal(r239.x, 0);
  assert.equal(r239.w, 1920);
  assert.equal(r239.h, 803);
  assert.ok(Math.abs(r239.y - 138) <= 1, `expected y~138, got ${r239.y}`);

  const r11 = cropRect(1920, 1080, 1);
  assert.deepEqual(r11, { x: 420, y: 0, w: 1080, h: 1080 });

  const r916 = cropRect(1920, 1080, 9 / 16);
  assert.equal(r916.w, 608);
  assert.equal(r916.h, 1080);
  assert.equal(r916.y, 0);
  assert.equal(r916.x, Math.floor((1920 - 608) / 2));

  const rNull = cropRect(1920, 1080, null);
  assert.deepEqual(rNull, { x: 0, y: 0, w: 1920, h: 1080 });
}

// 3. PhotoCameraRig radius clamp, roll-preserving entry, pitch clamp, reset
{
  const rig = new PhotoCameraRig();
  const up = new THREE.Vector3(0.3, 0.9, -0.31622776).normalize();
  const initQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.35, -1.12, 0.42, 'YXZ'));
  const center = new THREE.Vector3(100, -50, 25);
  const startPos = center.clone().add(new THREE.Vector3(1, 0.5, -0.5));

  rig.begin({
    position: startPos,
    quaternion: initQuat,
    up,
    center,
    radius: 10,
    fov: 54,
    speed: 6,
  });

  // Roll-preserving entry has zero jump (< 1e-6 rad)
  const angleErr = rig.quaternion.angleTo(initQuat);
  assert.ok(angleErr < 1e-6, `initial quaternion jump too large: ${angleErr}`);

  // Forward + boost for 10 s must stay inside radius 10 and report clamped
  let clamped = false;
  for (let i = 0; i < 200; i++) {
    const res = rig.update(0.05, { forward: 1, boost: true });
    if (res.clamped) clamped = true;
  }
  assert.ok(clamped, 'expected camera rig to clamp at boundary');
  assert.ok(rig.distance <= 10.0001, `expected distance <= 10.0001, got ${rig.distance}`);

  // Extreme vertical look clamps pitch to ±89 deg
  rig.look(0, -100000, 900);
  for (let i = 0; i < 40; i++) rig.update(0.05, {});
  const maxRad = (89 * Math.PI) / 180 + 1e-4;
  assert.ok(rig.pitch <= maxRad && rig.pitch >= -maxRad, `pitch exceeded ±89 deg: ${rig.pitch}`);

  rig.look(0, 200000, 900);
  for (let i = 0; i < 40; i++) rig.update(0.05, {});
  assert.ok(rig.pitch <= maxRad && rig.pitch >= -maxRad, `negative pitch exceeded ±89 deg: ${rig.pitch}`);

  // Reset restores exact home snapshot
  rig.setFov(24);
  rig.reset();
  assert.ok(rig.position.distanceTo(startPos) < 1e-6, 'reset did not restore position');
  assert.ok(rig.quaternion.angleTo(initQuat) < 1e-6, 'reset did not restore quaternion');
  assert.equal(rig.fov, 54, 'reset did not restore fov');
}

// 4. File naming & sanitization
{
  const d = new Date(2026, 11, 15, 8, 5, 9);
  assert.equal(
    photoFileName({ system: '  天枢/星系:A*  ', body: '瑞亚?星<1>|' }, d),
    '深空-天枢星系A-瑞亚星1-20261215-080509.png',
  );
  assert.equal(
    photoFileName({ system: '天枢星系', body: '' }, d),
    '深空-天枢星系-20261215-080509.png',
  );
  assert.equal(
    photoFileName({}, d),
    '深空-20261215-080509.png',
  );
}

// Sanity check exported tables
assert.equal(PHOTO_RADIUS.walk, 24);
assert.equal(PHOTO_RADIUS.space, 160);
assert.equal(PHOTO_SPEED.walk, 2.5);
assert.equal(PHOTO_SPEED.space, 12);

console.log('photocameratest: ALL PASSED');
