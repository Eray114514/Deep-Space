// Articulated surface robot rigs: the "hound" quadruped and the "gull"
// ducted-fan drone — rigid-skinned procedural meshes, procedural gait / hover /
// gimbal animation, rotor and servo audio loops, and tactical AI (sight cone,
// hearing, attack tokens). See src/surface/robots.js for the spherical-planet
// tangent adapter.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { webgpuPort } from '../webgpu/registry.js';

const mergeAll = mergeGeometries;
function seededRng(seed = 1337) {
  let state = seed >>> 0, random = () => {
    state |= 0, state = state + 1831565813 | 0;
    let mixed = Math.imul(state ^ state >>> 15, 1 | state);
    return mixed = mixed + Math.imul(mixed ^ mixed >>> 7, 61 | mixed) ^ mixed, ((mixed ^ mixed >>> 14) >>> 0) / 4294967296;
  };
  return random.range = (min, max) => min + (max - min) * random(), random.int = (min, max) => Math.floor(min + (max - min + 1) * random()), random.pick = (min) => min[Math.floor(random() * min.length)], random.sign = () => random() < 0.5 ? -1 : 1, random.fork = () => seededRng(Math.floor(random() * 4294967296)), random;
}
var tmpNormal = new THREE.Vector3();
function bevelBox(width, height, depth, bevel = 0.02, origin = "center") {
  bevel = Math.min(bevel, width / 2 - 1e-4, height / 2 - 1e-4, depth / 2 - 1e-4);
  let geometry = new THREE.BoxGeometry(width, height, depth, 3, 3, 3), positions = geometry.attributes.position, normals = geometry.attributes.normal, uvs = geometry.attributes.uv, halfW = width / 2, halfH = height / 2, halfD = depth / 2, snapToBevel = (index, px) => {
    let magnitude = Math.abs(index), sign = Math.sign(index);
    return magnitude > px - 1e-5 ? sign * px : sign * (px - bevel);
  };
  for (let index = 0; index < positions.count; index++) {
    let px = snapToBevel(positions.getX(index), halfW), py = snapToBevel(positions.getY(index), halfH), pz = snapToBevel(positions.getZ(index), halfD), x = Math.max(-(halfW - bevel), Math.min(halfW - bevel, px)), y = Math.max(-(halfH - bevel), Math.min(halfH - bevel, py)), b = Math.max(-(halfD - bevel), Math.min(halfD - bevel, pz));
    if (tmpNormal.set(px - x, py - y, pz - b), tmpNormal.lengthSq() > 1e-10) {
      tmpNormal.normalize();
      let nx = normals.getX(index), ny = normals.getY(index), nz = normals.getZ(index);
      (Math.abs(px) > halfW - 1e-5 ? 1 : 0) + (Math.abs(py) > halfH - 1e-5 ? 1 : 0) + (Math.abs(pz) > halfD - 1e-5 ? 1 : 0) >= 2 ? (px = x + tmpNormal.x * bevel, py = y + tmpNormal.y * bevel, pz = b + tmpNormal.z * bevel, normals.setXYZ(index, tmpNormal.x, tmpNormal.y, tmpNormal.z)) : normals.setXYZ(index, nx, ny, nz);
    }
    positions.setXYZ(index, px, py, pz);
    let ax = Math.abs(normals.getX(index)), ay = Math.abs(normals.getY(index)), az = Math.abs(normals.getZ(index));
    ax >= ay && ax >= az ? uvs.setXY(index, pz, py) : ay >= ax && ay >= az ? uvs.setXY(index, px, pz) : uvs.setXY(index, px, py);
  }
  return origin === "bottom" && geometry.translate(0, height / 2, 0), geometry;
}
function cylinderGeometry(radiusTop, radiusBottom, height, segments = 16, openEnded = false, origin = "center") {
  let geometry = new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments, 1, openEnded), uvs = geometry.attributes.uv, positions = geometry.attributes.position, normals = geometry.attributes.normal, uvWidth = Math.PI * (radiusTop + radiusBottom);
  for (let index = 0; index < uvs.count; index++) Math.abs(normals.getY(index)) > 0.9 ? uvs.setXY(index, positions.getX(index), positions.getZ(index)) : uvs.setXY(index, uvs.getX(index) * uvWidth, positions.getY(index));
  return origin === "bottom" && geometry.translate(0, height / 2, 0), geometry;
}
function tubeGeometry(points, radius = 0.03, radialSegments = 8, closed = false, tension = 0) {
  let vectors = points.map((index) => index.isVector3 ? index : new THREE.Vector3(index[0], index[1], index[2])), curve = new THREE.CatmullRomCurve3(vectors, closed, "catmullrom", tension), length = curve.getLength(), tubularSegments = Math.max(2, Math.ceil(length / Math.max(0.08, radius * 3))), geometry = new THREE.TubeGeometry(curve, Math.min(tubularSegments, 400), radius, radialSegments, closed), uvs = geometry.attributes.uv;
  for (let index = 0; index < uvs.count; index++) uvs.setXY(index, uvs.getX(index) * length, uvs.getY(index) * Math.PI * 2 * radius);
  return geometry;
}
var placeMatrix = new THREE.Matrix4(), placeQuaternion = new THREE.Quaternion(), placeEuler = new THREE.Euler(), placePosition = new THREE.Vector3(), placeScale = new THREE.Vector3();
function transformGeometry(geometry, { p: position = [0, 0, 0], r: rotation = [0, 0, 0], s: scale = 1 } = {}) {
  return placeEuler.set(rotation[0], rotation[1], rotation[2]), placeQuaternion.setFromEuler(placeEuler), placePosition.set(position[0], position[1], position[2]), typeof scale == "number" ? placeScale.set(scale, scale, scale) : placeScale.set(scale[0], scale[1], scale[2]), placeMatrix.compose(placePosition, placeQuaternion, placeScale), geometry.applyMatrix4(placeMatrix), geometry;
}
var RigBuilder = class {
  constructor() {
    this.bones = [], this.index = {}, this.slots = {}, this.order = [];
  }
  bone(name, parent, x = 0, y = 0, z = 0) {
    let parentBone = parent ? this.bones[this.index[parent]] : null;
    if (parent && !parentBone) throw new Error("rig: unknown parent bone " + parent);
    let bone = { name: name, parent: parentBone ? parentBone.i : -1, local: [x, y, z], world: [x + (parentBone ? parentBone.world[0] : 0), y + (parentBone ? parentBone.world[1] : 0), z + (parentBone ? parentBone.world[2] : 0)], i: this.bones.length };
    return this.index[name] = bone.i, this.bones.push(bone), bone;
  }
  add(slot, boneName, geometry, color = [1, 1, 1], shade = true) {
    let bone = this.bones[this.index[boneName]];
    if (!bone) throw new Error("rig: unknown bone " + boneName);
    let part = geometry;
    part.attributes.normal || part.computeVertexNormals();
    for (let index of Object.keys(part.attributes)) index !== "position" && index !== "normal" && index !== "uv" && part.deleteAttribute(index);
    let vertexCount = part.attributes.position.count;
    part.attributes.uv || part.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(vertexCount * 2), 2)), part.translate(bone.world[0], bone.world[1], bone.world[2]);
    let colors = new Float32Array(vertexCount * 3), skinIndices = new Uint16Array(vertexCount * 4), skinWeights = new Float32Array(vertexCount * 4), normals = part.attributes.normal;
    for (let index = 0; index < vertexCount; index++) {
      let light = shade ? 0.74 + 0.26 * (normals.getY(index) * 0.5 + 0.5) : 1;
      colors[index * 3] = color[0] * light, colors[index * 3 + 1] = color[1] * light, colors[index * 3 + 2] = color[2] * light, skinIndices[index * 4] = bone.i, skinWeights[index * 4] = 1;
    }
    return part.setAttribute("color", new THREE.BufferAttribute(colors, 3)), part.setAttribute("skinIndex", new THREE.BufferAttribute(skinIndices, 4)), part.setAttribute("skinWeight", new THREE.BufferAttribute(skinWeights, 4)), this.slots[slot] || (this.slots[slot] = [], this.order.push(slot)), this.slots[slot].push(part), this;
  }
  build(slotOrder) {
    let slots = (slotOrder || this.order).filter((slot) => this.slots[slot] && this.slots[slot].length), parts = slots.map((slot) => {
      let list = this.slots[slot], source = list.some((item) => !item.index) ? list.map((item) => item.index ? item.toNonIndexed() : item) : list, mergedSlot = mergeAll(source, false);
      return mergedSlot.index ? mergedSlot.toNonIndexed() : mergedSlot;
    }), merged = mergeAll(parts, true);
    return merged.computeBoundingSphere(), merged.computeBoundingBox(), { geometry: merged, slots: slots, bones: this.bones, tris: merged.attributes.position.count / 3 };
  }
};
function instantiateRig(rig, materials, { castShadow: castShadow = true, receiveShadow: receiveShadow = true, radius: boundsRadius = 1.5, center: boundsCenter = [0, 0.5, 0], extra: extra = null } = {}) {
  let boneList = rig.bones.map((boneDef) => {
    let bone = new THREE.Bone();
    return bone.name = boneDef.name, bone.position.set(boneDef.local[0], boneDef.local[1], boneDef.local[2]), bone;
  });
  rig.bones.forEach((boneDef, bone) => {
    boneDef.parent >= 0 && boneList[boneDef.parent].add(boneList[bone]);
  });
  let group = new THREE.Group(), mesh = new THREE.SkinnedMesh(rig.geometry, rig.slots.map((boneDef) => materials[boneDef]));
  mesh.castShadow = castShadow, mesh.receiveShadow = receiveShadow, group.add(mesh), rig.bones.forEach((boneDef, bone) => {
    boneDef.parent < 0 && mesh.add(boneList[bone]);
  }), group.updateMatrixWorld(true);
  let skeleton = new THREE.Skeleton(boneList);
  mesh.bind(skeleton), mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(boundsCenter[0], boundsCenter[1], boundsCenter[2]), boundsRadius), mesh.boundingBox = new THREE.Box3(new THREE.Vector3(boundsCenter[0] - boundsRadius, boundsCenter[1] - boundsRadius, boundsCenter[2] - boundsRadius), new THREE.Vector3(boundsCenter[0] + boundsRadius, boundsCenter[1] + boundsRadius, boundsCenter[2] + boundsRadius));
  let bonesByName = {};
  boneList.forEach((bone) => {
    bonesByName[bone.name] = bone;
  });
  let instance = { group: group, mesh: mesh, bones: bonesByName, skeleton: skeleton, extraMesh: null };
  if (extra) {
    let extraMesh = new THREE.SkinnedMesh(extra.def.geometry, extra.def.slots.map((slot) => materials[slot]));
    extraMesh.castShadow = false, extraMesh.receiveShadow = false, extraMesh.renderOrder = 5, group.add(extraMesh), extraMesh.updateMatrixWorld(true), extraMesh.bind(skeleton, mesh.bindMatrix), extraMesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(boundsCenter[0], boundsCenter[1], boundsCenter[2]), extra.radius || boundsRadius), extraMesh.boundingBox = new THREE.Box3().setFromCenterAndSize(extraMesh.boundingSphere.center, new THREE.Vector3(1, 1, 1).multiplyScalar(2 * (extra.radius || boundsRadius))), instance.extraMesh = extraMesh;
  }
  return instance;
}
function solveLegIK(pose, targetX, targetY, targetZ, side, hipOffset, upperLength, lowerLength) {
  let planarSq = targetX * targetX + targetY * targetY, drop = Math.sqrt(Math.max(planarSq - hipOffset * hipOffset, 1e-6));
  pose.abd = Math.atan2(targetY, targetX) - Math.atan2(-drop, side * hipOffset), pose.abd > Math.PI ? pose.abd -= 2 * Math.PI : pose.abd < -Math.PI && (pose.abd += 2 * Math.PI);
  let distance = Math.hypot(drop, targetZ), maxReach = (upperLength + lowerLength) * 0.995, minReach = Math.abs(upperLength - lowerLength) + 0.03;
  pose.reach = distance / (upperLength + lowerLength), distance > maxReach ? distance = maxReach : distance < minReach && (distance = minReach);
  let aimAngle = Math.atan2(targetZ, drop), cosHip = (upperLength * upperLength + distance * distance - lowerLength * lowerLength) / (2 * upperLength * distance), cosKnee = (upperLength * upperLength + lowerLength * lowerLength - distance * distance) / (2 * upperLength * lowerLength), hipBend = Math.acos(cosHip < -1 ? -1 : cosHip > 1 ? 1 : cosHip), kneeBend = Math.acos(cosKnee < -1 ? -1 : cosKnee > 1 ? 1 : cosKnee);
  return pose.hip = hipBend - aimAngle, pose.knee = -(Math.PI - kneeBend), pose;
}
var WHITE_PAINT = [1.15, 1.15, 1.15], OFF_WHITE_PAINT = [0.95, 0.96, 0.97], ORANGE_PAINT = [1, 0.34, 0.08], DARK_PAINT = [0.1, 0.11, 0.12], RUBBER_BLACK = [0.035, 0.035, 0.038], YELLOW_PAINT = [1, 0.7, 0.07], PLAIN_METAL = [1, 1, 1], BRIGHT_METAL = [2.4, 2.5, 2.6], DARK_METAL = [0.45, 0.46, 0.48], CHROME = [9, 9, 9.6], BRASS = [5.5, 4, 1.6], HALF_PI = Math.PI / 2, roundedBox = (width, height, depth, bevel = 8e-3) => bevelBox(width, height, depth, bevel), place = (geometry, x, y, z, rx = 0, ry = 0, rz = 0, scale = 1) => transformGeometry(geometry, { p: [x, y, z], r: [rx, ry, rz], s: scale }), uprightCylinder = (radiusTop, radiusBottom, height, segments = 12) => cylinderGeometry(radiusTop, radiusBottom, height, segments), cylinderX = (radiusTop, radiusBottom, height, segments = 12) => transformGeometry(cylinderGeometry(radiusTop, radiusBottom, height, segments), { r: [0, 0, -HALF_PI] }), cylinderZ = (radiusTop, radiusBottom, height, segments = 12) => transformGeometry(cylinderGeometry(radiusTop, radiusBottom, height, segments), { r: [HALF_PI, 0, 0] }), strutStart = new THREE.Vector3(), strutEnd = new THREE.Vector3(), strutQuaternion = new THREE.Quaternion(), Y_AXIS = new THREE.Vector3(0, 1, 0), strutMatrix = new THREE.Matrix4(), UNIT_SCALE = new THREE.Vector3(1, 1, 1);
function strut(fromPoint, toPoint, startRadius, endRadius = startRadius, segments = 8) {
  strutStart.set(fromPoint[0], fromPoint[1], fromPoint[2]), strutEnd.set(toPoint[0], toPoint[1], toPoint[2]);
  let length = strutStart.distanceTo(strutEnd), geometry = cylinderGeometry(endRadius, startRadius, length, segments);
  return strutQuaternion.setFromUnitVectors(Y_AXIS, strutEnd.clone().sub(strutStart).normalize()), strutMatrix.compose(strutStart.clone().add(strutEnd).multiplyScalar(0.5), strutQuaternion, UNIT_SCALE), geometry.applyMatrix4(strutMatrix), geometry;
}
var ellipsoid = (radius, widthSegments = 14, heightSegments = 10, scaleX = 1, scaleY = 1, scaleZ = 1) => {
  let geometry = new THREE.SphereGeometry(radius, widthSegments, heightSegments);
  return geometry.scale(scaleX, scaleY, scaleZ), geometry;
}, boltAlongX = (x, y, z) => place(cylinderX(75e-4, 75e-4, 6e-3, 6), x, y, z), boltAlongY = (x, y, z) => place(uprightCylinder(75e-4, 75e-4, 6e-3, 6), x, y, z), boltAlongZ = (x, y, z) => place(cylinderZ(75e-4, 75e-4, 6e-3, 6), x, y, z), HOUND_DIMS = { stand: 0.72, L1: 0.4, L2: 0.42, l0: 0.075, hipX: 0.165, hipY: -0.01, hipZ: 0.4, footX: 0.275, footZ: [0.37, 0.37, -0.42, -0.42], legs: ["FL", "FR", "RL", "RR"], side: [1, -1, 1, -1], fore: [1, 1, -1, -1], muzzle: [0, 0, 0.43], eye: [0, 0, 0.14], footR: 0.046 };
function buildHoundRig() {
  let dims = HOUND_DIMS, rig = new RigBuilder();
  rig.bone("root", null, 0, 0, 0), rig.bone("body", "root", 0, dims.stand, 0), rig.bone("neck", "body", 0, 0.06, 0.49), rig.bone("head", "neck", 0, 0.13, 0.12), rig.bone("turret", "body", 0, 0.152, -0.03), rig.bone("gun", "turret", 0, 0.095, 0.02), rig.bone("antenna", "body", -0.105, 0.15, -0.46), rig.bone("beacon", "body", 0.105, 0.2, -0.455);
  for (let index = 0; index < 4; index++) {
    let slot = dims.legs[index], side = dims.side[index];
    rig.bone("abd" + slot, "body", side * dims.hipX, dims.hipY, dims.fore[index] * dims.hipZ), rig.bone("thigh" + slot, "abd" + slot, side * dims.l0, 0, 0), rig.bone("shin" + slot, "thigh" + slot, 0, -dims.L1, 0);
  }
  let addPart = (slot, bone, geometry, color, shade) => rig.add(slot, bone, geometry, color, shade);
  addPart("metal", "body", place(roundedBox(0.27, 0.2, 0.98, 0.02), 0, -0.01, 0), DARK_METAL), addPart("shell", "body", place(roundedBox(0.35, 0.05, 0.3, 0.014), 0, 0.125, 0.33), WHITE_PAINT), addPart("shell", "body", place(roundedBox(0.35, 0.05, 0.36, 0.014), 0, 0.125, -0.012), WHITE_PAINT), addPart("shell", "body", place(roundedBox(0.1, 0.052, 0.36, 0.01), 0, 0.126, -0.012 + 0), OFF_WHITE_PAINT);
  for (let index of [-0.15, 0.15]) for (let slot of [0.21, 0.45, -0.17, 0.145]) addPart("metal", "body", boltAlongY(index, 0.152, slot), BRIGHT_METAL);
  addPart("metal", "body", place(roundedBox(0.31, 0.03, 0.25, 6e-3), 0, 0.112, -0.335), PLAIN_METAL);
  for (let index = 0; index < 10; index++) addPart("metal", "body", place(roundedBox(7e-3, 0.062, 0.225, 2e-3), -0.126 + index * 0.028, 0.155, -0.335), BRIGHT_METAL);
  addPart("metal", "body", place(roundedBox(0.3, 0.012, 0.02, 3e-3), 0, 0.186, -0.24), DARK_METAL), addPart("metal", "body", place(roundedBox(0.3, 0.012, 0.02, 3e-3), 0, 0.186, -0.43), DARK_METAL);
  for (let index of [1, -1]) {
    addPart("shell", "body", place(roundedBox(0.032, 0.15, 0.31, 0.012), index * 0.15, 0.022, -0.075), WHITE_PAINT), addPart("shell", "body", place(roundedBox(0.032, 0.15, 0.135, 0.012), index * 0.15, 0.022, 0.1625), OFF_WHITE_PAINT), addPart("metal", "body", tubeGeometry([[index * 0.168, 0.06, 0.125], [index * 0.182, 0.06, 0.135], [index * 0.182, 0.06, 0.19], [index * 0.168, 0.06, 0.2]], 5e-3, 5), BRIGHT_METAL), addPart("shell", "body", place(roundedBox(0.034, 0.016, 0.135, 4e-3), index * 0.151, -0.035, 0.1625), YELLOW_PAINT), addPart("shell", "body", place(roundedBox(0.034, 0.042, 0.46, 8e-3), index * 0.151, -0.078, 0), ORANGE_PAINT), addPart("shell", "body", place(roundedBox(0.028, 0.1, 0.11, 8e-3), index * 0.146, 0.01, 0.305), DARK_PAINT);
    for (let slot = 0; slot < 4; slot++) addPart("metal", "body", place(roundedBox(4e-3, 0.012, 0.085, 1e-3), index * 0.161, -0.02 + slot * 0.022, 0.305), DARK_METAL);
    for (let slot of [-0.035, 0.08]) for (let side of [-0.21, 0.06, 0.115, 0.21]) addPart("metal", "body", boltAlongX(index * 0.167, slot, side), BRIGHT_METAL);
    addPart("metal", "body", tubeGeometry([[index * 0.135, 0.148, -0.19], [index * 0.135, 0.205, -0.16], [index * 0.135, 0.212, 0], [index * 0.135, 0.205, 0.43], [index * 0.135, 0.148, 0.465]], 0.0105, 6), BRIGHT_METAL);
    for (let slot of [0, 0.26]) addPart("metal", "body", place(uprightCylinder(8e-3, 8e-3, 0.06, 6), index * 0.135, 0.178, slot), BRIGHT_METAL);
    addPart("shell", "body", tubeGeometry([[index * 0.118, -0.105, -0.36], [index * 0.132, -0.118, -0.2], [index * 0.13, -0.112, 0.1], [index * 0.118, -0.1, 0.36]], 9e-3, 5), RUBBER_BLACK), addPart("metal", "body", place(new THREE.TorusGeometry(0.02, 5e-3, 5, 10), index * 0.17, 0.085, -0.335, 0, HALF_PI, 0), BRIGHT_METAL);
  }
  addPart("shell", "body", place(roundedBox(0.3, 0.15, 0.075, 0.018), 0, -5e-3, 0.505), ORANGE_PAINT), addPart("shell", "body", place(roundedBox(0.2, 0.07, 0.02, 6e-3), 0, 0.012, 0.545), DARK_PAINT);
  for (let index = 0; index < 6; index++) addPart("shell", "body", place(roundedBox(0.05, 0.034, 0.014, 3e-3), -0.125 + index * 0.05, -0.098, 0.538, 0, 0, 0), index % 2 ? DARK_PAINT : YELLOW_PAINT);
  for (let index of [-0.115, 0.115]) addPart("metal", "body", place(cylinderZ(0.021, 0.021, 0.014, 10), index, 0.012, 0.547), DARK_METAL), addPart("glow", "body", place(cylinderZ(0.015, 0.015, 4e-3, 10), index, 0.012, 0.556), [6.5, 4.6, 2.2], false);
  addPart("metal", "body", place(roundedBox(0.24, 0.095, 0.56, 0.02), 0, -0.145, 0), PLAIN_METAL), addPart("shell", "body", place(roundedBox(0.246, 0.03, 0.09, 6e-3), 0, -0.14, 0.12), ORANGE_PAINT), addPart("shell", "body", place(roundedBox(0.246, 0.03, 0.09, 6e-3), 0, -0.14, -0.12), ORANGE_PAINT), addPart("shell", "body", place(roundedBox(0.29, 0.15, 0.05, 0.014), 0, 0, -0.495), WHITE_PAINT), addPart("shell", "body", place(roundedBox(0.17, 0.05, 0.012, 4e-3), 0, 0.03, -0.523), DARK_PAINT), addPart("glow", "body", place(roundedBox(0.13, 0.012, 4e-3, 1e-3), 0, 0.03, -0.531), [5, 0.3, 0.1], false), addPart("metal", "body", place(cylinderZ(0.022, 0.022, 0.02, 10), 0.085, -0.035, -0.525), BRIGHT_METAL), addPart("metal", "body", place(new THREE.TorusGeometry(0.024, 6e-3, 5, 10), -0.07, -0.05, -0.528, HALF_PI, 0, 0), BRIGHT_METAL);
  for (let index of [-0.125, 0.125]) for (let slot of [-0.055, 0.055]) addPart("metal", "body", boltAlongZ(index, slot, -0.523), BRIGHT_METAL);
  addPart("shell", "body", tubeGeometry([[0.09, 0.15, -0.2], [0.13, 0.2, -0.16], [0.12, 0.2, -0.08], [0.09, 0.165, -0.05]], 9e-3, 5), RUBBER_BLACK), addPart("metal", "neck", strut([0, -0.02, -0.02], [0, 0.11, 0.1], 0.045, 0.036, 10), DARK_METAL);
  for (let index = 0; index < 3; index++) {
    let slot = 0.2 + index * 0.28;
    addPart("shell", "neck", strut([0, -0.02 + 0.13 * slot - 8e-3, -0.02 + 0.12 * slot - 75e-4], [0, -0.02 + 0.13 * slot + 8e-3, -0.02 + 0.12 * slot + 75e-4], 0.052, 0.052, 10), RUBBER_BLACK);
  }
  addPart("shell", "neck", place(roundedBox(0.13, 0.05, 0.1, 0.012), 0, -0.01, -0.03), WHITE_PAINT), addPart("shell", "neck", tubeGeometry([[0.05, -0.02, -0.04], [0.07, 0.05, 0.02], [0.06, 0.11, 0.07], [0.045, 0.12, 0.1]], 7e-3, 5), RUBBER_BLACK), addPart("shell", "head", place(roundedBox(0.19, 0.118, 0.25, 0.03), 0, 0, 0), WHITE_PAINT), addPart("shell", "head", place(roundedBox(0.168, 0.074, 0.03, 0.012), 0, -4e-3, 0.118), DARK_PAINT), addPart("lens", "head", place(roundedBox(0.128, 0.024, 6e-3, 2e-3), 0, 6e-3, 0.1345), [1, 1, 1], false);
  for (let index of [-0.056, 0.056]) addPart("metal", "head", place(cylinderZ(0.015, 0.015, 0.012, 10), index, -0.022, 0.132), DARK_METAL), addPart("metal", "head", place(cylinderZ(9e-3, 9e-3, 4e-3, 8), index, -0.022, 0.139), [0.1, 0.12, 0.2]);
  addPart("shell", "head", place(roundedBox(0.062, 8e-3, 0.2, 3e-3), 0, 0.06, -5e-3), ORANGE_PAINT), addPart("metal", "head", place(cylinderX(0.032, 0.032, 0.214, 12), 0, 0, -0.055), DARK_METAL);
  for (let index of [1, -1]) addPart("shell", "head", place(cylinderX(0.022, 0.022, 6e-3, 10), index * 0.108, 0, -0.055), ORANGE_PAINT);
  addPart("metal", "head", place(uprightCylinder(0.036, 0.036, 0.026, 14), 0, 0.072, -0.05), DARK_METAL), addPart("metal", "head", place(uprightCylinder(0.037, 0.037, 6e-3, 14), 0, 0.074, -0.05), [0.2, 0.3, 0.5]), addPart("metal", "head", place(roundedBox(0.12, 0.03, 0.13, 8e-3), 0, -0.068, 0.02), PLAIN_METAL);
  for (let index of [-0.08, 0.08]) for (let slot of [-0.09, 0.07]) addPart("metal", "head", boltAlongY(index, 0.061, slot), BRIGHT_METAL);
  addPart("metal", "turret", place(uprightCylinder(0.105, 0.118, 0.034, 18), 0, 0, 0), DARK_METAL), addPart("metal", "turret", place(roundedBox(0.18, 0.02, 0.16, 5e-3), 0, 0.026, 0), PLAIN_METAL);
  for (let index of [1, -1]) addPart("shell", "turret", place(roundedBox(0.028, 0.115, 0.15, 0.012), index * 0.078, 0.085, 5e-3), WHITE_PAINT), addPart("metal", "turret", place(cylinderX(0.022, 0.022, 8e-3, 10), index * 0.094, 0.095, 0.02), BRIGHT_METAL);
  addPart("shell", "gun", place(roundedBox(0.108, 0.086, 0.21, 0.016), 0, 0, -0.012), WHITE_PAINT), addPart("shell", "gun", place(roundedBox(0.11, 0.02, 0.212, 6e-3), 0, -0.022, -0.012), ORANGE_PAINT), addPart("metal", "gun", place(cylinderZ(0.035, 0.035, 0.11, 12), 0, 0, 0.145), DARK_METAL);
  for (let index = 0; index < 4; index++) addPart("metal", "gun", place(cylinderZ(0.039, 0.039, 8e-3, 12), 0, 0, 0.105 + index * 0.026), PLAIN_METAL);
  addPart("metal", "gun", place(cylinderZ(0.022, 0.024, 0.3, 12), 0, 0, 0.25), PLAIN_METAL), addPart("metal", "gun", place(cylinderZ(0.036, 0.036, 0.06, 10), 0, 0, 0.395), DARK_METAL), addPart("metal", "gun", place(roundedBox(0.08, 0.012, 0.025, 3e-3), 0, 0, 0.395), [0.15, 0.15, 0.15]), addPart("metal", "gun", place(cylinderX(0.056, 0.056, 0.06, 14), 0.084, -4e-3, -0.045), DARK_METAL), addPart("metal", "gun", place(cylinderX(0.02, 0.02, 0.066, 8), 0.084, -4e-3, -0.045), BRASS), addPart("metal", "gun", place(roundedBox(0.036, 0.036, 0.095, 8e-3), -0.03, 0.06, 0), DARK_METAL), addPart("glow", "gun", place(cylinderZ(0.011, 0.011, 3e-3, 8), -0.03, 0.06, 0.049), [1.6, 0.12, 0.05], false), addPart("shell", "gun", tubeGeometry([[0.05, -0.03, -0.11], [0.06, -0.07, -0.13], [0.04, -0.09, -0.1]], 8e-3, 5), RUBBER_BLACK), addPart("metal", "body", place(uprightCylinder(0.022, 0.026, 0.05, 10), 0.105, 0.175, -0.455), DARK_METAL), addPart("glow", "beacon", place(ellipsoid(0.02, 10, 6, 1, 1.25, 1), 0, 0.012, 0), [14, 5.5, 0.5], false), addPart("metal", "antenna", place(uprightCylinder(0.011, 0.014, 0.05, 8), 0, 0.025, 0), DARK_METAL), addPart("metal", "antenna", place(uprightCylinder(28e-4, 5e-3, 0.62, 5), 0, 0.36, 0), DARK_METAL), addPart("shell", "antenna", place(ellipsoid(9e-3, 6, 4), 0, 0.67, 0), ORANGE_PAINT);
  for (let index = 0; index < 4; index++) {
    let slot = dims.legs[index], side = dims.side[index], abdName = "abd" + slot, thighName = "thigh" + slot, shinName = "shin" + slot;
    addPart("metal", abdName, place(cylinderZ(0.06, 0.06, 0.17, 14), -side * 0.02, 0, 0), DARK_METAL), addPart("shell", abdName, place(roundedBox(0.11, 0.05, 0.155, 0.014), side * 0, 0.058, 0), WHITE_PAINT), addPart("metal", abdName, place(cylinderZ(0.03, 0.03, 0.18, 8), -side * 0.02, 0, 0), BRIGHT_METAL), addPart("shell", thighName, place(cylinderX(0.078, 0.078, 0.07, 18), 0, 0, 0), WHITE_PAINT), addPart("shell", thighName, place(cylinderX(0.081, 0.081, 0.016, 18), side * 0.012, 0, 0), ORANGE_PAINT), addPart("metal", thighName, place(cylinderX(0.048, 0.048, 0.082, 12), 0, 0, 0), DARK_METAL);
    for (let index = 0; index < 5; index++) {
      let angle = index * 1.2566;
      addPart("metal", thighName, boltAlongX(side * 0.039, Math.cos(angle) * 0.062, Math.sin(angle) * 0.062), BRIGHT_METAL);
    }
    addPart("shell", thighName, place(roundedBox(0.062, dims.L1 - 0.07, 0.1, 0.022), 0, -dims.L1 * 0.5 - 5e-3, 4e-3), WHITE_PAINT), addPart("metal", thighName, place(roundedBox(0.044, dims.L1 - 0.04, 0.06, 0.012), 0, -dims.L1 * 0.5, -0.035), DARK_METAL), addPart("shell", thighName, place(roundedBox(0.065, 0.045, 0.103, 0.01), 0, -0.145, 4e-3), ORANGE_PAINT), addPart("shell", thighName, place(roundedBox(0.064, 0.012, 0.102, 4e-3), 0, -0.26, 4e-3), DARK_PAINT), addPart("metal", thighName, strut([0, -0.06, -0.082], [0, -dims.L1 * 0.62, -0.078], 0.021, 0.021, 10), BRIGHT_METAL), addPart("metal", thighName, strut([0, -dims.L1 * 0.62, -0.078], [0, -dims.L1 + 0.025, -0.058], 9e-3, 9e-3, 6), CHROME), addPart("metal", thighName, place(roundedBox(0.05, 0.03, 0.035, 6e-3), 0, -0.055, -0.07), PLAIN_METAL), addPart("shell", thighName, tubeGeometry([[side * 0.036, -0.02, 0.05], [side * 0.044, -0.13, 0.062], [side * 0.042, -0.28, 0.058], [side * 0.034, -dims.L1 + 0.03, 0.035]], 65e-4, 5), RUBBER_BLACK), addPart("metal", thighName, place(cylinderX(0.05, 0.05, 0.086, 14), 0, -dims.L1, 0), DARK_METAL), addPart("shell", thighName, place(cylinderX(0.036, 0.036, 0.092, 12), 0, -dims.L1, 0), OFF_WHITE_PAINT), addPart("metal", shinName, place(uprightCylinder(0.03, 0.021, dims.L2 - 0.08, 10), 0, -(dims.L2 - 0.08) / 2 - 0.01, 0), DARK_METAL), addPart("shell", shinName, place(roundedBox(0.052, 0.21, 0.04, 0.014), 0, -0.14, 0.02), WHITE_PAINT), addPart("shell", shinName, place(roundedBox(0.054, 0.02, 0.042, 6e-3), 0, -0.215, 0.02), ORANGE_PAINT), addPart("metal", shinName, place(roundedBox(0.03, 0.06, 0.05, 8e-3), 0, -0.02, -0.03), PLAIN_METAL), addPart("metal", shinName, place(uprightCylinder(0.024, 0.03, 0.03, 10), 0, -dims.L2 + 0.085, 0), BRIGHT_METAL), addPart("shell", shinName, place(ellipsoid(dims.footR + 2e-3, 12, 8, 1, 0.86, 1.08), 0, -dims.L2 + dims.footR * 0.86, 4e-3), RUBBER_BLACK);
  }
  return rig.build(["shell", "metal", "glow", "lens"]);
}
var GULL_DIMS = { rotors: [[0.33, 0.035, 0.3], [-0.33, 0.035, 0.3], [0.33, 0.035, -0.3], [-0.33, 0.035, -0.3]], gimbal: [0, -0.095, 0.275], ball: [0, -0.072, 0], gun: [0, -0.085, -0.1], muzzle: [0, -0.032, 0.27], lamp: [0, -0.066, 0.025] };
function rotorDuctGeometry() {
  let profile = [[0.176, -0.036], [0.196, -0.032], [0.206, 0], [0.202, 0.03], [0.19, 0.04], [0.178, 0.032], [0.173, 0], [0.176, -0.036]].map((point) => new THREE.Vector2(point[0], point[1]));
  return new THREE.LatheGeometry(profile, 28);
}
function buildGullRig() {
  let dims = GULL_DIMS, bodyRig = new RigBuilder(), fxRig = new RigBuilder(), addBone = (name, parent, x, y, z) => {
    bodyRig.bone(name, parent, x, y, z), fxRig.bone(name, parent, x, y, z);
  };
  addBone("root", null, 0, 0, 0), addBone("body", "root", 0, 0, 0);
  for (let rotor = 0; rotor < 4; rotor++) addBone("rotor" + rotor, "body", dims.rotors[rotor][0], dims.rotors[rotor][1], dims.rotors[rotor][2]);
  addBone("gimbalYaw", "body", dims.gimbal[0], dims.gimbal[1], dims.gimbal[2]), addBone("ball", "gimbalYaw", dims.ball[0], dims.ball[1], dims.ball[2]), addBone("lamp", "ball", dims.lamp[0], dims.lamp[1], dims.lamp[2]), addBone("gun", "body", dims.gun[0], dims.gun[1], dims.gun[2]), addBone("strobeG", "body", 0, 0, 0), addBone("strobeR", "body", 0, 0, 0), addBone("strobeW", "body", 0, 0, 0);
  let addPart = (rotor, parent, geometry, color, shade) => bodyRig.add(rotor, parent, geometry, color, shade);
  addPart("shell", "body", place(ellipsoid(1, 20, 12, 0.118, 0.074, 0.27), 0, 0.02, 0), WHITE_PAINT), addPart("shell", "body", place(cylinderGeometry(1, 0.9, 1, 20), 0, 0.02, 0.165, HALF_PI, 0, 0, [0.094, 0.05, 0.06]), ORANGE_PAINT), addPart("shell", "body", place(cylinderGeometry(1, 1, 1, 20), 0, 0.02, -0.02, HALF_PI, 0, 0, [0.121, 0.012, 0.0765]), DARK_PAINT), addPart("shell", "body", place(roundedBox(0.118, 0.014, 0.2, 5e-3), 0, 0.089, -0.03), OFF_WHITE_PAINT), addPart("shell", "body", place(roundedBox(0.03, 6e-3, 0.2, 2e-3), 0, 0.0975, -0.03), ORANGE_PAINT);
  for (let sideX of [-0.05, 0.05]) for (let offsetZ of [-0.12, 0.06]) addPart("metal", "body", boltAlongY(sideX, 0.097, offsetZ), BRIGHT_METAL);
  addPart("metal", "body", place(roundedBox(0.175, 0.06, 0.37, 0.016), 0, -0.035, -5e-3), DARK_METAL), addPart("metal", "body", place(roundedBox(0.12, 0.075, 0.11, 0.014), 0, 5e-3, -0.265), PLAIN_METAL), addPart("shell", "body", place(roundedBox(0.124, 0.02, 0.03, 5e-3), 0, 0.03, -0.3), ORANGE_PAINT), addPart("glow", "body", place(roundedBox(0.05, 6e-3, 3e-3, 1e-3), 0, 0, -0.321), [0.3, 1.6, 0.4], false);
  for (let sideX of [1, -1]) {
    for (let offsetZ = 0; offsetZ < 4; offsetZ++) addPart("metal", "body", place(roundedBox(4e-3, 0.01, 0.06, 1e-3), sideX * 0.0885, -0.045 + offsetZ * 0.016, -0.06), [0.2, 0.2, 0.2]);
    addPart("metal", "body", tubeGeometry([[sideX * 0.075, -0.055, 0.13], [sideX * 0.135, -0.175, 0.16], [sideX * 0.135, -0.192, 0.11], [sideX * 0.135, -0.192, -0.14], [sideX * 0.135, -0.175, -0.19], [sideX * 0.075, -0.055, -0.15]], 85e-4, 6, false, 0.5), BRIGHT_METAL);
    for (let offsetZ of [0.07, -0.1]) addPart("shell", "body", place(cylinderZ(0.0135, 0.0135, 0.07, 8), sideX * 0.135, -0.192, offsetZ), RUBBER_BLACK);
    addPart("metal", "body", strut([sideX * 0.04, 0.07, -0.17], [sideX * 0.085, 0.37, -0.27], 4e-3, 2e-3, 5), DARK_METAL), addPart("metal", "body", place(uprightCylinder(8e-3, 0.01, 0.025, 6), sideX * 0.04, 0.078, -0.17), BRIGHT_METAL);
  }
  addPart("metal", "body", place(uprightCylinder(7e-3, 7e-3, 0.04, 6), 0, 0.105, 0.1), BRIGHT_METAL), addPart("shell", "body", place(uprightCylinder(0.034, 0.036, 0.018, 14), 0, 0.132, 0.1), WHITE_PAINT), addPart("metal", "body", place(roundedBox(0.07, 0.03, 0.09, 8e-3), 0, -0.075, 0.235), PLAIN_METAL);
  let ductGeometry = rotorDuctGeometry();
  for (let rotor = 0; rotor < 4; rotor++) {
    let [rotorX, rotorY, rotorZ] = dims.rotors[rotor], sideX = Math.sign(rotorX), sideZ = Math.sign(rotorZ);
    addPart("metal", "body", strut([sideX * 0.07, 0, sideZ * 0.09], [rotorX, rotorY - 0.05, rotorZ], 0.017, 0.015, 8), DARK_METAL), addPart("shell", "body", place(roundedBox(0.07, 0.045, 0.07, 0.014), sideX * 0.085, 0, sideZ * 0.1, 0, sideX * sideZ * 0.74, 0), WHITE_PAINT), addPart("shell", "body", tubeGeometry([[sideX * 0.09, 0.02, sideZ * 0.12], [sideX * 0.18, 0.012, sideZ * 0.19], [rotorX - sideX * 0.05, rotorY - 0.03, rotorZ - sideZ * 0.04]], 5e-3, 5), RUBBER_BLACK), addPart("metal", "body", place(uprightCylinder(0.04, 0.03, 0.075, 12), rotorX, rotorY - 0.05, rotorZ), DARK_METAL), addPart("metal", "body", place(uprightCylinder(0.042, 0.042, 0.012, 12), rotorX, rotorY - 0.02, rotorZ), BRIGHT_METAL), addPart("shell", "body", place(ductGeometry.clone(), rotorX, rotorY, rotorZ), WHITE_PAINT), addPart("shell", "body", place(new THREE.TorusGeometry(0.196, 85e-4, 6, 28), rotorX, rotorY + 0.036, rotorZ, HALF_PI, 0, 0), ORANGE_PAINT);
    for (let blade = 0; blade < 3; blade++) {
      let angle = blade * 2.094 + 0.5 + rotor;
      addPart("metal", "body", place(roundedBox(0.145, 7e-3, 0.016, 2e-3), rotorX + Math.cos(angle) * 0.105, rotorY - 0.022, rotorZ - Math.sin(angle) * 0.105, 0, angle, 0), DARK_METAL);
    }
    for (let blade = -1; blade <= 1; blade++) {
      let angle = Math.atan2(sideZ, sideX) + blade * 0.2;
      addPart("shell", "body", place(roundedBox(0.012, 0.05, 0.036, 3e-3), rotorX + Math.cos(angle) * 0.205, rotorY, rotorZ + Math.sin(angle) * 0.205, 0, -angle, 0), blade === 0 ? DARK_PAINT : YELLOW_PAINT);
    }
    addPart("metal", "rotor" + rotor, place(uprightCylinder(0.017, 0.02, 0.03, 8), 0, -2e-3, 0), BRIGHT_METAL), addPart("metal", "rotor" + rotor, place(roundedBox(0.158, 35e-4, 0.03, 1e-3), 0.088, 8e-3, 0, 0.22, 0, 0), DARK_METAL), addPart("metal", "rotor" + rotor, place(roundedBox(0.158, 35e-4, 0.03, 1e-3), -0.088, 8e-3, 0, -0.22, 0, 0), DARK_METAL), addPart("shell", "rotor" + rotor, place(roundedBox(0.02, 4e-3, 0.031, 1e-3), 0.158, 8e-3, 0, 0.22, 0, 0), YELLOW_PAINT), addPart("shell", "rotor" + rotor, place(roundedBox(0.02, 4e-3, 0.031, 1e-3), -0.158, 8e-3, 0, -0.22, 0, 0), YELLOW_PAINT);
    let discGeometry = new THREE.RingGeometry(0.03, 0.168, 24, 1);
    discGeometry.rotateX(-HALF_PI), fxRig.add("disc", "body", place(discGeometry, rotorX, rotorY + 8e-3, rotorZ), [1, 1, 1], false);
  }
  addPart("glow", "strobeR", place(ellipsoid(0.012, 8, 6), 0.33 + 0.215, 0.035, 0.3), [10, 0.4, 0.2], false), addPart("glow", "strobeR", place(ellipsoid(0.012, 8, 6), 0.33 + 0.215, 0.035, -0.3), [10, 0.4, 0.2], false), addPart("glow", "strobeG", place(ellipsoid(0.012, 8, 6), -0.33 - 0.215, 0.035, 0.3), [0.3, 9, 1], false), addPart("glow", "strobeG", place(ellipsoid(0.012, 8, 6), -0.33 - 0.215, 0.035, -0.3), [0.3, 9, 1], false), addPart("glow", "strobeW", place(ellipsoid(0.011, 8, 6), 0, 0.05, -0.325), [9, 9, 9], false), addPart("metal", "gimbalYaw", place(uprightCylinder(0.036, 0.036, 0.014, 12), 0, -4e-3, 0), DARK_METAL), addPart("metal", "gimbalYaw", place(roundedBox(0.156, 0.01, 0.03, 3e-3), 0, -0.014, 0), PLAIN_METAL);
  for (let rotor of [1, -1]) addPart("metal", "gimbalYaw", place(roundedBox(9e-3, 0.075, 0.03, 3e-3), rotor * 0.0735, -0.05, 0), PLAIN_METAL);
  addPart("metal", "ball", place(ellipsoid(0.06, 18, 12), 0, 0, 0), DARK_METAL), addPart("metal", "ball", place(cylinderX(0.013, 0.013, 0.142, 8), 0, 0, 0), BRIGHT_METAL), addPart("metal", "ball", place(cylinderZ(0.031, 0.036, 0.03, 14), 0, 4e-3, 0.048), PLAIN_METAL), addPart("lens", "ball", place(cylinderZ(0.025, 0.025, 4e-3, 14), 0, 4e-3, 0.0645), [1, 1, 1], false), addPart("metal", "ball", place(cylinderZ(0.012, 0.012, 0.01, 8), 0.03, 0.036, 0.04), [0.1, 0.12, 0.2]), addPart("metal", "ball", place(cylinderZ(0.019, 0.023, 0.045, 10), dims.lamp[0], dims.lamp[1], dims.lamp[2] - 0.022), DARK_METAL), addPart("glow", "lamp", place(cylinderZ(0.016, 0.016, 3e-3, 10), 0, 0, 1e-3), [11, 9.8, 7.6], false);
  {
    let coneGeometry = new THREE.ConeGeometry(1.25, 9, 20, 6, true);
    coneGeometry.translate(0, -9 / 2, 0), coneGeometry.rotateX(-HALF_PI), fxRig.add("cone", "lamp", coneGeometry, [1, 1, 1], false);
  }
  addPart("metal", "gun", place(roundedBox(0.05, 0.03, 0.05, 6e-3), 0, 0.012, 0), PLAIN_METAL), addPart("metal", "gun", place(cylinderX(0.012, 0.012, 0.07, 8), 0, -5e-3, 0), BRIGHT_METAL), addPart("metal", "gun", place(roundedBox(0.052, 0.046, 0.13, 8e-3), 0, -0.032, 0), PLAIN_METAL), addPart("shell", "gun", place(roundedBox(0.054, 0.012, 0.05, 3e-3), 0, -0.02, -0.03), ORANGE_PAINT);
  for (let barrelX of [-0.014, 0.014]) addPart("metal", "gun", place(cylinderZ(85e-4, 85e-4, 0.2, 8), barrelX, -0.032, 0.16), DARK_METAL), addPart("metal", "gun", place(cylinderZ(0.012, 0.012, 0.03, 8), barrelX, -0.032, 0.255), PLAIN_METAL);
  addPart("metal", "gun", place(roundedBox(0.045, 0.012, 0.012, 2e-3), 0, -0.032, 0.2), BRIGHT_METAL), addPart("metal", "gun", place(roundedBox(0.03, 0.05, 0.05, 6e-3), 0.04, -0.035, -0.02), DARK_METAL);
  let body = bodyRig.build(["shell", "metal", "glow", "lens"]), fx = fxRig.build(["disc", "cone"]);
  return body.extra = fx, body;
}
var GULL_TUNE = { hp: 45, boltDamage: 7, boltSpeed: 70, burst: 3, burstGap: 0.12, telegraph: 0.55, cooldown: [1.9, 3.3], rangeMin: 12, rangeMax: 25, altMin: 4, altMax: 8, maxSpeed: 8, patrolSpeed: 3, accel: 11, spreadFar: 0.065, spreadNear: 0.018, fireRange: 42, explodeRadius: 3, explodeDamage: 30 }, gullTune = GULL_TUNE, gullPoint = new THREE.Vector3(), unusedPointA = new THREE.Vector3(), rayDirection = new THREE.Vector3(), steering = new THREE.Vector3(), unusedPointB = new THREE.Vector3(), aimPoint = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0), DOWN = new THREE.Vector3(0, -1, 0), GULL_EYE_CALM = [8, 4, 0.7], GULL_EYE_ALERT = [14, 1, 0.35], angleDelta = (target, current) => {
  let delta = (target - current) % (Math.PI * 2);
  return delta > Math.PI ? delta -= Math.PI * 2 : delta < -Math.PI && (delta += Math.PI * 2), delta;
}, clampRange = (value, min, max) => value < min ? min : value > max ? max : value;
function createGull(fleet, rigDef, materials, index) {
  let game = fleet.G, rng = fleet.rng, lensMaterial = materials.lensBase.clone(), instance = instantiateRig(rigDef, { shell: materials.shell, metal: materials.metal, glow: materials.glow, lens: lensMaterial, disc: materials.disc, cone: materials.cone }, { radius: 0.9, center: [0, 0, 0], extra: { def: rigDef.extra, radius: 10 } }), bones = instance.bones;
  instance.group.rotation.order = "YXZ", instance.group.visible = false;
  let label = game.mats.label("G-" + String(index + 11), { color: "black", font: "stencil", distress: 0.35 }), labelWidth = 0.105, labelHeight = Math.min(0.045, labelWidth / (label.aspect || 3)), labelGeometry = new THREE.PlaneGeometry(labelWidth, labelHeight);
  labelGeometry.rotateX(-Math.PI / 2), labelGeometry.rotateY(Math.PI);
  let labelMesh = new THREE.Mesh(labelGeometry, label.material);
  labelMesh.position.set(0, 0.0985, -0.085), labelMesh.castShadow = false, labelMesh.receiveShadow = true, bones.body.add(labelMesh);
  let gull = { id: 0, type: "gull", pos: instance.group.position, alive: false, hp: gullTune.hp, active: false, rig: instance, lens: lensMaterial, vel: new THREE.Vector3(), yaw: 0, pitch: 0, roll: 0, home: new THREE.Vector3(), lastKnown: new THREE.Vector3(), sensor: new THREE.Vector3(), fwd: new THREE.Vector3(0, 0, 1), muzzle: new THREE.Vector3(), mode: "patrol", los: false, seeT: 0, noSeeT: 0, senseT: 0, exposure: 0, modeT: 0, passive: false, hasToken: false, orbitA: 0, orbitDir: 1, orbitR: 16, alt: 6, hoverY: 0, phase: 0, ceil: 1e9, ceilT: 0, flipT: 0, avoid: new THREE.Vector3(), atk: "idle", atkT: 0, cool: 1, shots: 0, smokeT: 0, feeler: 0, strobeT: 0, flare: 0, lensC: [GULL_EYE_CALM[0], GULL_EYE_CALM[1], GULL_EYE_CALM[2]], dieT: 0, spin: 0, lostRotor: 0, gy: 0, gp: 0, loop: null, sweep: 0, thr: 1, damage(amount, point, impulse, part) {
    return gull.alive ? (gull.hp -= amount, game.events.emit("enemy:hit", { enemy: gull, point: point, part: part || "body" }), impulse && (gull.vel.addScaledVector(impulse, Math.min(3, amount * 0.09)), gull.roll += (rng() - 0.5) * 0.5, gull.pitch += (rng() - 0.5) * 0.4), fleet.provoke(gull), gull.hp <= 0 ? (killGull(impulse), true) : false) : false;
  }, _activate(position, options = {}) {
    gull.active = true, gull.alive = true, gull.hp = gullTune.hp, gull.passive = !!options.passive, gull.pos.copy(position), gull.home.copy(position), gull.vel.set(0, 0, 0), gull.yaw = options.yaw ?? rng() * 6.283, gull.pitch = gull.roll = 0, gull.mode = options.state === "alert" ? "investigate" : "patrol", gull.modeT = 8, gull.lastKnown.copy(options.target || (game.player ? game.player.pos : position)), gull.los = false, gull.seeT = gull.noSeeT = 0, gull.exposure = 0, gull.senseT = rng() * 0.2, gull.hasToken = false, gull.orbitDir = rng() < 0.5 ? 1 : -1, gull.orbitR = gullTune.rangeMin + 2 + rng() * (gullTune.rangeMax - gullTune.rangeMin - 5), gull.alt = options.hover ?? gullTune.altMin + 0.8 + rng() * (gullTune.altMax - gullTune.altMin - 1.6), gull.hoverFixed = options.hover != null, gull.patrolR = options.patrolRadius ?? 4 + rng() * 5, gull.phase = rng() * 6.283, gull.orbitA = rng() * 6.283, gull.ceil = 1e9, gull.flipT = 3 + rng() * 4, gull.atk = "idle", gull.cool = 1 + rng() * 1.5, gull.dieT = 0, gull.spin = 0, gull.lostRotor = -1, gull.flare = 0, gull.thr = 1;
    for (let index = 0; index < 4; index++) bones["rotor" + index].scale.setScalar(1);
    if (bones.lamp.scale.setScalar(1), bones.body.rotation.set(0, 0, 0), instance.group.visible = true, instance.group.rotation.set(0, gull.yaw, 0), game.audio && game.audio.loop && !gull.loop) try {
      gull.loop = game.audio.loop("gull_rotor", { pos: gull.pos, gain: 0.5 });
    } catch {
      gull.loop = null;
    }
  }, _deactivate() {
    if (gull.active = false, gull.alive = false, instance.group.visible = false, fleet.releaseToken(gull), gull.loop) {
      try {
        gull.loop.stop();
      } catch {
      }
      gull.loop = null;
    }
  }, _raycast(origin, direction, maxDist, hit) {
    let ox = origin.x - gull.pos.x, oy = (origin.y - gull.pos.y + 0.03) * 2.3, oz = origin.z - gull.pos.z, vx = direction.x, vy = direction.y * 2.3, vz = direction.z, qa = vx * vx + vy * vy + vz * vz, qb = ox * vx + oy * vy + oz * vz, qc = ox * ox + oy * oy + oz * oz - 0.5 * 0.5, disc = qb * qb - qa * qc;
    if (disc < 0) return false;
    let hitDist = (-qb - Math.sqrt(disc)) / qa;
    return hitDist < 0 || hitDist > maxDist || hitDist >= hit.dist ? false : (hit.dist = hitDist, hit.part = "body", hit.enemy = gull, hit.point.copy(origin).addScaledVector(direction, hitDist), hit.normal.copy(hit.point).sub(gull.pos), hit.normal.y *= 2.3, hit.normal.normalize(), true);
  }, _update(dt) {
    gull.alive ? updateFlight(dt) : updateFalling(dt);
  } };
  function killGull(hitDirection) {
    gull.alive = false, fleet.releaseToken(gull), gull.dieT = 0, gull.lostRotor = Math.floor(rng() * 4), bones["rotor" + gull.lostRotor].scale.setScalar(1e-4), gullPoint.set(GULL_DIMS.rotors[gull.lostRotor][0], 0.05, GULL_DIMS.rotors[gull.lostRotor][2]).applyAxisAngle(UP, gull.yaw).add(gull.pos), game.fx.sparks(gullPoint, UP, 14), game.fx.debris(gullPoint, { count: 3 }), game.fx.smoke(gullPoint, { size: 0.5, life: 1 }), gull.spin = (rng() < 0.5 ? -1 : 1) * (5 + rng() * 3), gull.vel.y += 1.5, hitDirection && gull.vel.addScaledVector(hitDirection, 2.5), bones.lamp.scale.setScalar(1e-4), bones.strobeG.scale.setScalar(1e-4), bones.strobeR.scale.setScalar(1e-4), bones.strobeW.scale.setScalar(1e-4), lensMaterial.color.setRGB(0.3, 0.05, 0.02), game.events.emit("enemy:killed", { enemy: gull, pos: gull.pos, type: "gull" });
  }
  function updateFalling(dt) {
    gull.dieT += dt, gull.vel.y -= 9.5 * dt, gull.vel.x *= 1 - 0.4 * dt, gull.vel.z *= 1 - 0.4 * dt, gull.spin += Math.sign(gull.spin) * 7 * dt, gull.yaw += gull.spin * dt, gull.roll += gull.spin * 0.35 * dt, gull.pitch += 0.9 * dt;
    let speed = gull.vel.length(), step = speed * dt, crashed = gull.dieT > 5 || gull.pos.y < -3;
    if (!crashed && speed > 0.01) {
      rayDirection.copy(gull.vel).multiplyScalar(1 / speed);
      let hit = game.physics.raycast(gull.pos, rayDirection, step + 0.3);
      hit && (gull.pos.copy(hit.point).addScaledVector(hit.normal, 0.2), crashed = true);
    }
    crashed || gull.pos.addScaledVector(gull.vel, dt), instance.group.rotation.set(gull.pitch, gull.yaw, gull.roll);
    for (let index = 0; index < 4; index++) index !== gull.lostRotor && (bones["rotor" + index].rotation.y += (index % 3 === 0 ? 1 : -1) * 30 * Math.max(0.2, 1 - gull.dieT * 0.5) * dt);
    gull.smokeT -= dt, gull.smokeT <= 0 && (gull.smokeT = 0.045, game.fx.smoke(gull.pos, { size: 0.45, life: 1.3, color: 1381914, rise: 0.6 }), rng() < 0.5 && (gullPoint.set(rng() - 0.5, rng(), rng() - 0.5).normalize(), game.fx.sparks(gull.pos, gullPoint, 3))), gull.loop && (gull.loop.setPos(gull.pos), gull.loop.setPitch(Math.max(0.4, 1.25 - gull.dieT * 0.4)), gull.loop.setGain(0.5)), crashed && (game.fx.explosion(gull.pos, 1.2), game.combat && game.combat.explode && game.combat.explode(gull.pos, gullTune.explodeRadius, gullTune.explodeDamage, "enemy"), fleet.retire(gull));
  }
  function updateFlight(dt) {
    let player = game.player, time = fleet.t;
    gull.fwd.set(Math.sin(gull.yaw), 0, Math.cos(gull.yaw)), gull.sensor.set(0, -0.17, 0.27).applyAxisAngle(UP, gull.yaw).add(gull.pos), fleet.think(gull, dt, 0.4);
    let engaged = gull.mode === "engage", damaged = gull.hp < gullTune.hp * 0.5, speedLimit = gullTune.patrolSpeed, goalX, goalY, goalZ;
    if (engaged && player) {
      speedLimit = gullTune.maxSpeed;
      let attacking = gull.atk !== "idle";
      gull.flipT -= dt, gull.flipT <= 0 && (gull.flipT = 3 + rng() * 5, rng() < 0.6 && (gull.orbitDir = -gull.orbitDir), gull.orbitR = clampRange(gull.orbitR + (rng() - 0.5) * 6, gullTune.rangeMin + 1, gullTune.rangeMax - 2)), gull.noSeeT > 1.5 ? (goalX = gull.lastKnown.x, goalZ = gull.lastKnown.z, goalY = gull.lastKnown.y + gull.alt + 1, gull.orbitA = Math.atan2(gull.pos.z - gull.lastKnown.z, gull.pos.x - gull.lastKnown.x)) : (gull.orbitA += gull.orbitDir * (attacking ? 0.9 : 3.6) / gull.orbitR * dt, goalX = player.pos.x + Math.cos(gull.orbitA) * gull.orbitR, goalZ = player.pos.z + Math.sin(gull.orbitA) * gull.orbitR, goalY = player.pos.y + gull.alt);
    } else gull.mode === "investigate" || gull.mode === "search" ? (speedLimit = 5.5, gull.orbitA += 0.5 * dt, goalX = gull.lastKnown.x + Math.cos(gull.orbitA) * 4.5, goalZ = gull.lastKnown.z + Math.sin(gull.orbitA) * 4.5, goalY = gull.lastKnown.y + Math.min(gull.alt, 5.5)) : (gull.orbitA += 0.28 * dt * gull.orbitDir, goalX = gull.home.x + Math.cos(gull.orbitA) * gull.patrolR, goalZ = gull.home.z + Math.sin(gull.orbitA) * gull.patrolR, goalY = gull.hoverFixed ? gull.alt : gull.home.y);
    goalY > gull.ceil && (goalY = gull.ceil), !gull.hoverFixed && goalY < 2.2 && (goalY = 2.2), steering.set((goalX - gull.pos.x) * 2.2 - gull.vel.x * 2.4, (goalY - gull.pos.y) * 5 - gull.vel.y * 3.6, (goalZ - gull.pos.z) * 2.2 - gull.vel.z * 2.4), gull.feeler = (gull.feeler + 1) % 3;
    let groundSpeed = Math.hypot(gull.vel.x, gull.vel.z);
    if (gull.feeler === 0 && groundSpeed > 0.6) {
      rayDirection.set(gull.vel.x / groundSpeed, 0, gull.vel.z / groundSpeed);
      let lookAhead = 2.2 + groundSpeed * 0.5, hit = game.physics.raycast(gull.pos, rayDirection, lookAhead);
      if (hit) {
        let closeness = 1 - hit.dist / lookAhead;
        gull.avoid.copy(hit.normal).multiplyScalar(26 * closeness), gull.avoid.y += 9 * closeness, closeness > 0.5 && (gull.orbitDir = -gull.orbitDir, gull.flipT = 2.5);
      }
    } else if (gull.feeler === 1) {
      let hit = game.physics.raycast(gull.pos, DOWN, 2.4);
      hit && !gull.hoverFixed && (gull.avoid.y += (2.4 - hit.dist) * 10);
    } else if (gull.feeler === 2 && (gull.ceilT -= dt * 3, gull.ceilT <= 0)) {
      gull.ceilT = 0.35;
      let hit = game.physics.raycast(gull.pos, UP, 4);
      gull.ceil = hit ? gull.pos.y + hit.dist - 1.3 : 1e9;
    }
    steering.add(gull.avoid), gull.avoid.multiplyScalar(Math.exp(-6 * dt)), damaged && (steering.x += Math.sin(time * 7.3 + gull.phase) * 5, steering.z += Math.cos(time * 6.1 + gull.phase) * 5, steering.y += Math.sin(time * 9.7) * 3);
    let steerLength = steering.length();
    steerLength > gullTune.accel && steering.multiplyScalar(gullTune.accel / steerLength), gull.vel.addScaledVector(steering, dt);
    let speed = gull.vel.length();
    speed > speedLimit && (gull.vel.multiplyScalar(speedLimit / speed), speed = speedLimit);
    for (let axis = 0; axis < 3; axis++) {
      let axisSpeed = axis === 0 ? gull.vel.x : axis === 1 ? gull.vel.y : gull.vel.z;
      if (Math.abs(axisSpeed) < 0.02) continue;
      let sign = axisSpeed > 0 ? 1 : -1, clearance = axis === 1 ? 0.35 : 0.62;
      rayDirection.set(axis === 0 ? sign : 0, axis === 1 ? sign : 0, axis === 2 ? sign : 0);
      let hit = game.physics.raycast(gull.pos, rayDirection, Math.abs(axisSpeed) * dt + clearance);
      hit && (gull.vel.setComponent(axis, -axisSpeed * 0.25), gull.avoid.setComponent(axis, gull.avoid.getComponent(axis) - sign * 8), hit.dist < clearance && gull.pos.setComponent(axis, gull.pos.getComponent(axis) - sign * (clearance - hit.dist)));
    }
    if (gull.pos.addScaledVector(gull.vel, dt), !gull.hoverFixed) {
      let floorY = game.physics.groundHeight(gull.pos.x, gull.pos.z, gull.pos.y + 0.5) + 1.1;
      gull.pos.y < floorY && (gull.pos.y = floorY, gull.vel.y < 0 && (gull.vel.y = 0));
    }
    let faceYaw = gull.yaw;
    if ((engaged || gull.mode === "search" || gull.mode === "investigate") && player) {
      let focus = engaged && gull.noSeeT < 1.5 ? player.pos : gull.lastKnown;
      faceYaw = Math.atan2(focus.x - gull.pos.x, focus.z - gull.pos.z);
    } else groundSpeed > 0.4 && (faceYaw = Math.atan2(gull.vel.x, gull.vel.z));
    let yawError = angleDelta(faceYaw, gull.yaw);
    gull.yaw += clampRange(yawError, -3.2 * dt, 3.2 * dt);
    let cosYaw = Math.cos(gull.yaw), sinYaw = Math.sin(gull.yaw), forwardAccel = steering.x * sinYaw + steering.z * cosYaw, rightAccel = steering.x * cosYaw - steering.z * sinYaw, pitchTarget = clampRange(forwardAccel * 0.04, -0.42, 0.42), rollTarget = clampRange(-rightAccel * 0.04, -0.42, 0.42);
    damaged && (pitchTarget += Math.sin(time * 11 + gull.phase) * 0.1, rollTarget += Math.cos(time * 8.7 + gull.phase * 2) * 0.13);
    let blend = 1 - Math.exp(-7 * dt);
    gull.pitch += (pitchTarget - gull.pitch) * blend, gull.roll += (rollTarget - gull.roll) * blend, instance.group.rotation.set(gull.pitch, gull.yaw, gull.roll), bones.body.position.y = Math.sin(time * 2.1 + gull.phase) * 0.045 + Math.sin(time * 3.7 + gull.phase * 1.7) * 0.018, gull.thr += (1 + clampRange(steering.y * 0.03, -0.25, 0.4) + groundSpeed * 0.02 - gull.thr) * blend;
    let rotorStep = 41 * gull.thr * dt;
    bones.rotor0.rotation.y += rotorStep, bones.rotor1.rotation.y -= rotorStep * 1.03, bones.rotor2.rotation.y -= rotorStep * 0.98, bones.rotor3.rotation.y += rotorStep * 1.01;
    let strobePhase = (time * 0.9 + gull.phase * 0.1) % 1, strobeFlash = strobePhase < 0.05 || strobePhase > 0.13 && strobePhase < 0.18 ? 1 : 1e-4;
    if (bones.strobeR.scale.setScalar(strobeFlash), bones.strobeG.scale.setScalar(strobeFlash), bones.strobeW.scale.setScalar(strobePhase > 0.5 && strobePhase < 0.56 ? 1 : 1e-4), engaged && player) aimPoint.set(player.pos.x, player.pos.y + 1.1, player.pos.z);
    else if (gull.mode !== "patrol") gull.sweep += dt, aimPoint.set(gull.lastKnown.x + Math.sin(gull.sweep * 0.9) * 3, gull.lastKnown.y, gull.lastKnown.z + Math.cos(gull.sweep * 0.7) * 3);
    else {
      gull.sweep += dt;
      let sweepYaw = gull.yaw + Math.sin(gull.sweep * 0.5 + gull.phase) * 0.9;
      aimPoint.set(gull.pos.x + Math.sin(sweepYaw) * 5, gull.pos.y - (gull.hoverFixed ? 1.6 : 5), gull.pos.z + Math.cos(sweepYaw) * 5);
    }
    gullPoint.copy(aimPoint).sub(gull.sensor);
    let localX = gullPoint.x * cosYaw - gullPoint.z * sinYaw, localZ = gullPoint.x * sinYaw + gullPoint.z * cosYaw, localY = gullPoint.y, gimbalYawGoal = Math.atan2(localX, localZ), gimbalPitchGoal = clampRange(Math.atan2(-localY, Math.hypot(localX, localZ)), -0.5, 1.5), gimbalBlend = 1 - Math.exp(-9 * dt);
    gull.gy += angleDelta(gimbalYawGoal, gull.gy) * gimbalBlend, gull.gp += (gimbalPitchGoal - gull.gp) * gimbalBlend, bones.gimbalYaw.rotation.y = gull.gy, bones.ball.rotation.x = gull.gp - gull.pitch, bones.gun.rotation.x = clampRange(gull.gp, -0.2, 1.3) - gull.pitch;
    let eyeColor = engaged ? GULL_EYE_ALERT : GULL_EYE_CALM, eyeGain = 1 + gull.flare * 3.2 + (engaged ? 0 : Math.sin(time * 3 + gull.phase) * 0.15);
    for (let index = 0; index < 3; index++) gull.lensC[index] += (eyeColor[index] - gull.lensC[index]) * (1 - Math.exp(-8 * dt));
    if (lensMaterial.color.setRGB(gull.lensC[0] * eyeGain, gull.lensC[1] * eyeGain, gull.lensC[2] * eyeGain), gull.flare = Math.max(0, gull.flare - dt * 1.5), gull.muzzle.set(0, -0.12, 0.17).applyAxisAngle(UP, gull.yaw).add(gull.pos), gull.cool -= dt, gull.atk === "idle") engaged && gull.los && gull.cool <= 0 && player && player.alive && Math.abs(yawError) < 0.35 && gull.pos.distanceTo(player.pos) < gullTune.fireRange && fleet.requestToken(gull) && (gull.atk = "tele", gull.atkT = gullTune.telegraph, game.events.emit("enemy:telegraph", { enemy: gull, type: "gull", time: gullTune.telegraph, pos: gull.pos }));
    else if (gull.atk === "tele") gull.atkT -= dt, gull.flare = Math.min(1, gull.flare + dt * 4.5), engaged ? gull.atkT <= 0 && (gull.atk = "burst", gull.shots = gullTune.burst, gull.atkT = 0, gull.lead = 0.2 + rng() * 0.65) : (gull.atk = "idle", fleet.releaseToken(gull));
    else if (gull.atk === "burst" && (gull.atkT -= dt, gull.flare = 1, gull.atkT <= 0)) {
      if (gull.atkT = gullTune.burstGap, gull.shots--, player) {
        let distance = gull.muzzle.distanceTo(player.pos), leadTime = distance / gullTune.boltSpeed;
        aimPoint.set(player.pos.x + player.vel.x * leadTime * gull.lead, player.pos.y + 1.05, player.pos.z + player.vel.z * leadTime * gull.lead), rayDirection.copy(aimPoint).sub(gull.muzzle).normalize();
        let spread = (gullTune.spreadFar + (gullTune.spreadNear - gullTune.spreadFar) * gull.exposure) * (1 + fleet.playerSpeed * 0.45) * (damaged ? 1.5 : 1);
        rayDirection.x += (rng() - 0.5) * 2 * spread, rayDirection.y += (rng() - 0.5) * 2 * spread, rayDirection.z += (rng() - 0.5) * 2 * spread, rayDirection.normalize(), fleet.fireBolt(gull.muzzle, rayDirection, gull), game.fx.muzzleFlash(gull.muzzle, rayDirection, { scale: 0.55 }), game.events.emit("enemy:fire", { enemy: gull, pos: gull.muzzle, dir: rayDirection, type: "gull" }), gull.vel.addScaledVector(rayDirection, -0.35);
      }
      gull.shots <= 0 && (gull.atk = "idle", gull.cool = gullTune.cooldown[0] + rng() * (gullTune.cooldown[1] - gullTune.cooldown[0]), fleet.releaseToken(gull));
    }
    damaged && (gull.smokeT -= dt, gull.smokeT <= 0 && (gull.smokeT = 0.16, game.fx.smoke(gull.pos, { size: 0.3, life: 1.1, color: 2500652, rise: 0.8 }), rng() < 0.15 && game.fx.sparks(gull.pos, DOWN, 2))), gull.loop && (gull.loop.setPos(gull.pos), gull.loop.setPitch(0.85 + gull.thr * 0.2 + (damaged ? Math.sin(time * 13) * 0.05 : 0)));
  }
  return gull;
}
var HOUND_TUNE = { hp: 140, shotDamage: 5, burst: 4, burstGap: 0.11, telegraph: 0.5, cooldown: [1.8, 3], runSpeed: 4.5, stalkSpeed: 2, patrolSpeed: 1.5, accel: 7, turnRate: 2.5, rangeMin: 8, rangeMax: 18, spreadFar: 0.12, spreadNear: 0.045, lungeRange: 3, lungeDamage: 15, lungeCooldown: 3.5, lungeSpeed: 9.5, replan: 0.6, smokeBelow: 0.4 }, houndTune = HOUND_TUNE, houndDims = HOUND_DIMS, houndPoint = new THREE.Vector3(), houndPointB = new THREE.Vector3(), shotDirection = new THREE.Vector3(), probeStart = new THREE.Vector3(), tracerEnd = new THREE.Vector3(), targetPoint = new THREE.Vector3(), HOUND_UP = new THREE.Vector3(0, 1, 0), legPose = { abd: 0, hip: 0, knee: 0, reach: 0 }, HOUND_EYE_CALM = [8, 4, 0.7], HOUND_EYE_ALERT = [14, 1, 0.35], wrapAngle = (target, current) => {
  let delta = (target - current) % (Math.PI * 2);
  return delta > Math.PI ? delta -= Math.PI * 2 : delta < -Math.PI && (delta += Math.PI * 2), delta;
}, clamp = (value, min, max) => value < min ? min : value > max ? max : value, DIAGONAL_PAIRS = [[0, 3], [1, 2]];
function springStep(spring, target, stiffness, damping, dt) {
  return spring.v += ((target - spring.x) * stiffness - spring.v * damping) * dt, spring.x += spring.v * dt, spring.x;
}
function createHound(fleet, rigDef, materials, index) {
  let game = fleet.G, rng = fleet.rng, lensMaterial = materials.lensBase.clone(), instance = instantiateRig(rigDef, { shell: materials.shell, metal: materials.metal, glow: materials.glow, lens: lensMaterial }, { radius: 1.5, center: [0, 0.6, 0] }), bones = instance.bones;
  instance.group.visible = false;
  let hips = [], thighs = [], shins = [];
  for (let leg = 0; leg < 4; leg++) hips.push(bones["abd" + houndDims.legs[leg]]), thighs.push(bones["thigh" + houndDims.legs[leg]]), shins.push(bones["shin" + houndDims.legs[leg]]);
  let label = game.mats.label("H-" + String(index + 3).padStart(2, "0"), { color: "black", font: "stencil", distress: 0.3 }), labelWidth = 0.2, labelHeight = Math.min(0.085, labelWidth / (label.aspect || 3)), rightPlate = new THREE.PlaneGeometry(labelWidth, labelHeight);
  rightPlate.rotateY(Math.PI / 2), rightPlate.translate(0.1675, 0.03, -0.085);
  let leftPlate = new THREE.PlaneGeometry(labelWidth, labelHeight);
  leftPlate.rotateY(-Math.PI / 2), leftPlate.translate(-0.1675, 0.03, -0.085);
  let labelGeometry = fleet.mergeSimple([rightPlate, leftPlate]), labelMesh = new THREE.Mesh(labelGeometry, label.material);
  labelMesh.castShadow = false, labelMesh.receiveShadow = true, bones.body.add(labelMesh);
  let feet = [0, 1, 2, 3].map(() => ({ p: new THREE.Vector3(), from: new THREE.Vector3(), to: new THREE.Vector3(), slide: new THREE.Vector3() })), hound = { id: 0, type: "hound", pos: instance.group.position, alive: false, hp: houndTune.hp, active: false, rig: instance, lens: lensMaterial, feet: feet, yaw: 0, speed: 0, yawRate: 0, home: new THREE.Vector3(), lastKnown: new THREE.Vector3(), goal: new THREE.Vector3(), firePos: new THREE.Vector3(), firePlayer: new THREE.Vector3(), sensor: new THREE.Vector3(), fwd: new THREE.Vector3(0, 0, 1), muzzle: new THREE.Vector3(), headPos: new THREE.Vector3(), push: new THREE.Vector3(), mode: "patrol", los: false, seeT: 0, noSeeT: 0, senseT: 0, exposure: 0, modeT: 0, passive: false, hasToken: false, es: "move", esT: 0, cool: 1, shots: 0, bursts: 0, lungeCd: 0, path: null, wp: 0, planT: 0, hasGoal: false, waitT: 0, moveT: 0, stuckT: 0, sw: -1, swT: 0, swDur: 0.2, lastPair: 1, idleT: 0, lift: 0.08, sY: { x: 0, v: 0 }, sP: { x: 0, v: 0 }, sR: { x: 0, v: 0 }, sL: { x: 0, v: 0 }, sA: { x: 0, v: 0 }, sA2: { x: 0, v: 0 }, crouch: 0, tyaw: 0, tpitch: 0, hyaw: 0, hpitch: 0, flare: 0, lensC: [HOUND_EYE_CALM[0], HOUND_EYE_CALM[1], HOUND_EYE_CALM[2]], smokeT: 0, phase: 0, scan: 0, dieT: 0, vy: 0, dieRoll: 0, diePitch: 0, wreck: false, sink: 0, loop: null, prevSpeed: 0, maxSpeed: houndTune.patrolSpeed, damage(amount, point, impulse, part) {
    if (!hound.alive) return false;
    if (hound.hp -= amount, game.events.emit("enemy:hit", { enemy: hound, point: point, part: part || "body" }), impulse) {
      let cos = Math.cos(hound.yaw), sin = Math.sin(hound.yaw), strength = Math.min(1.6, amount / 28), forwardPush = impulse.x * sin + impulse.z * cos, sidePush = impulse.x * cos - impulse.z * sin;
      hound.sL.v += sidePush * 1.4 * strength, hound.sR.v += -sidePush * 3.2 * strength, hound.sP.v += forwardPush * 2.4 * strength * (part === "weak" ? 1.6 : 1), hound.sY.v -= 0.5 * strength;
    }
    return fleet.provoke(hound), hound.hp <= 0 ? (killHound(impulse), true) : false;
  }, _activate(position, options = {}) {
    hound.active = true, hound.alive = true, hound.wreck = false, hound.hp = houndTune.hp, hound.passive = !!options.passive, hound.sink = 0, hound.pos.copy(position), hound.pos.y = game.physics.groundHeight(position.x, position.z, position.y + 1), hound.home.copy(hound.pos), hound.yaw = options.yaw ?? rng() * 6.283, hound.speed = 0, hound.yawRate = 0, hound.push.set(0, 0, 0), hound.mode = options.state === "alert" ? "investigate" : "patrol", hound.modeT = 10, hound.modeSeen = hound.mode, hound.lastKnown.copy(options.target || (game.player ? game.player.pos : position)), hound.los = false, hound.seeT = hound.noSeeT = 0, hound.exposure = 0, hound.senseT = rng() * 0.2, hound.hasToken = false, hound.patrolR = options.patrolRadius ?? 7, hound.patrolLine = options.patrolLine || null, hound.patrolI = 0, hound.es = "move", hound.cool = 0.6 + rng(), hound.lungeCd = 0.3, hound.path = null, hound.hasGoal = false, hound.waitT = rng() * 1.5, hound.planT = 0, hound.sw = -1, hound.idleT = 0, hound.crouch = 0, hound.feelT = 0, hound.blocked = false, hound.flare = 0, hound.phase = rng() * 6.283, hound.dieT = 0, hound.tyaw = hound.hyaw = 0, hound.tpitch = hound.hpitch = 0;
    for (let spring of [hound.sY, hound.sP, hound.sR, hound.sL, hound.sA, hound.sA2]) spring.x = 0, spring.v = 0;
    for (let leg = 0; leg < 4; leg++) restFootPosition(feet[leg].p, leg, hound.pos.x, hound.pos.z, hound.yaw);
    if (bones.neck.rotation.set(0, 0, 0), bones.gun.rotation.set(0, 0, 0), instance.group.visible = true, poseBody(0.016), game.audio && game.audio.loop && !hound.loop) try {
      hound.loop = game.audio.loop("hound_servo", { pos: hound.pos, gain: 0 });
    } catch {
      hound.loop = null;
    }
  }, _deactivate() {
    if (hound.active = false, hound.alive = false, hound.wreck = false, instance.group.visible = false, fleet.releaseToken(hound), hound.loop) {
      try {
        hound.loop.stop();
      } catch {
      }
      hound.loop = null;
    }
  }, _raycast(origin, direction, maxDist, hit) {
    let hitAny = false;
    raySphere(origin, direction, hound.headPos, 0.155, maxDist, hit) && (hit.part = "weak", hit.enemy = hound, hitAny = true);
    let cos = Math.cos(hound.yaw), sin = Math.sin(hound.yaw), bodyY = hound.pos.y + houndDims.stand + hound.sY.x - hound.crouch;
    return houndPoint.set(hound.pos.x - sin * 0.45, bodyY + 0.03, hound.pos.z - cos * 0.45), houndPointB.set(hound.pos.x + sin * 0.47, bodyY + 0.03, hound.pos.z + cos * 0.47), rayCapsule(origin, direction, houndPoint, houndPointB, 0.27, maxDist, hit) && (hit.part = "body", hit.enemy = hound, hitAny = true), houndPoint.y = houndPointB.y = hound.pos.y + (bodyY - hound.pos.y) * 0.45, rayCapsule(origin, direction, houndPoint, houndPointB, 0.25, maxDist, hit) && (hit.part = "body", hit.enemy = hound, hitAny = true), hitAny;
  }, _update(origin) {
    hound.alive ? updateAlive(origin) : updateWreck(origin);
  } };
  function restFootPosition(out, leg, centerX, centerZ, yaw) {
    let localX = houndDims.side[leg] * houndDims.footX, localZ = houndDims.footZ[leg], cos = Math.cos(yaw), sin = Math.sin(yaw);
    return out.set(centerX + localX * cos + localZ * sin, 0, centerZ - localX * sin + localZ * cos), out;
  }
  function setGoal(point, force) {
    !force && hound.hasGoal && hound.goal.distanceToSquared(point) < 0.25 || (hound.goal.copy(point), hound.hasGoal = true, hound.planT = 0, hound.stuckT = 0);
  }
  function replanPath() {
    hound.planT = houndTune.replan + rng() * 0.15;
    let path = null;
    try {
      path = game.physics.nav.findPath(hound.pos, hound.goal);
    } catch {
      path = null;
    }
    hound.path = path && path.length ? path : null, hound.wp = 0, hound.path && hound.path.length > 1 && hound.path[0].distanceToSquared(hound.pos) < 0.36 && (hound.wp = 1);
  }
  function followPath(dt, speed) {
    if (!hound.hasGoal) return hound.maxSpeed = 0, true;
    hound.planT -= dt, hound.planT <= 0 && replanPath();
    let waypoint = hound.goal;
    if (hound.path) {
      for (; hound.wp < hound.path.length - 1 && Math.hypot(hound.path[hound.wp].x - hound.pos.x, hound.path[hound.wp].z - hound.pos.z) < 0.55; ) hound.wp++;
      waypoint = hound.path[Math.min(hound.wp, hound.path.length - 1)];
    }
    let goalDx = hound.goal.x - hound.pos.x, goalDz = hound.goal.z - hound.pos.z, goalDist = Math.hypot(goalDx, goalDz);
    if (goalDist < 0.45) return hound.hasGoal = false, hound.maxSpeed = 0, true;
    let toX = waypoint.x - hound.pos.x, toZ = waypoint.z - hound.pos.z;
    hound.wantYaw = Math.atan2(toX, toZ);
    let yawError = Math.abs(wrapAngle(hound.wantYaw, hound.yaw));
    return hound.maxSpeed = yawError > 1.1 ? 0 : Math.min(speed * (1 - yawError * 0.5), 0.4 + goalDist * 2.6), false;
  }
  function chooseFiringSpot() {
    let player = game.player;
    if (!player) return;
    let bestScore = 1 / 0, playerEye = player.eye || player.pos, scoreSpot = (point, bias) => {
      let range = Math.hypot(point.x - player.pos.x, point.z - player.pos.z);
      if (range < houndTune.rangeMin || range > houndTune.rangeMax || game.physics.nav.isWalkable && !game.physics.nav.isWalkable(point.x, point.z)) return;
      let score = Math.hypot(point.x - hound.pos.x, point.z - hound.pos.z) * 0.9 + bias + rng() * 3, relX = point.x - player.pos.x, relZ = point.z - player.pos.z;
      for (let other of fleet.list) {
        if (other === hound || !other.alive || other.type !== "hound" || other.mode !== "engage") continue;
        let otherPos = other.es === "move" ? other.firePos : other.pos, otherX = otherPos.x - player.pos.x, otherZ = otherPos.z - player.pos.z, alignment = (relX * otherX + relZ * otherZ) / (Math.hypot(relX, relZ) * Math.hypot(otherX, otherZ) + 1e-4);
        alignment > 0.86 && (score += 14 * (alignment - 0.86) / 0.14), Math.hypot(point.x - otherPos.x, point.z - otherPos.z) < 3 && (score += 16);
      }
      score >= bestScore || (targetPoint.set(point.x, point.y + 0.95, point.z), game.physics.lineOfSight(targetPoint, playerEye) || (score += 22), score < bestScore && (bestScore = score, hound.firePos.set(point.x, point.y, point.z)));
    }, coverPoints = game.level && game.level.coverPoints;
    if (coverPoints) for (let point = 0; point < coverPoints.length; point++) scoreSpot(coverPoints[point], -2);
    for (let index = 0; index < 7; index++) {
      let point = game.physics.nav.randomPoint(player.pos, houndTune.rangeMax);
      point && scoreSpot(point, 0);
    }
    let baseAngle = Math.atan2(hound.pos.z - player.pos.z, hound.pos.x - player.pos.x);
    for (let point = 0; point < 5; point++) {
      let angle = baseAngle + (rng() - 0.5) * 2.6, radius = houndTune.rangeMin + 1 + rng() * (houndTune.rangeMax - houndTune.rangeMin - 2);
      probeStart.set(player.pos.x + Math.cos(angle) * radius, player.pos.y, player.pos.z + Math.sin(angle) * radius), probeStart.y = game.physics.groundHeight(probeStart.x, probeStart.z, player.pos.y + 1), scoreSpot(probeStart, 1);
    }
    bestScore === 1 / 0 && hound.firePos.copy(hound.pos), hound.firePlayer.copy(player.pos), setGoal(hound.firePos, true), hound.es = "move", hound.esT = 0, hound.moveT = 0, hound.bursts = 0;
  }
  function updateAlive(dt) {
    let player = game.player, time = fleet.t;
    hound.fwd.set(Math.sin(hound.yaw), 0, Math.cos(hound.yaw)), hound.sensor.copy(hound.headPos), fleet.think(hound, dt, 0.55), hound.mode !== hound.modeSeen && (hound.modeSeen = hound.mode, hound.hasGoal = false, hound.path = null, hound.waitT = 0, hound.mode === "engage" ? chooseFiringSpot() : (hound.es === "tele" || hound.es === "burst") && (fleet.releaseToken(hound), hound.es = "move")), hound.wantYaw = hound.yaw, hound.maxSpeed = 0, hound.cool -= dt, hound.lungeCd -= dt;
    let lookAt = null, interest = null, crouchTarget = 0, lunging = false, playerDist = player ? Math.hypot(player.pos.x - hound.pos.x, player.pos.z - hound.pos.z) : 1e9;
    if (hound.mode === "patrol") {
      if (hound.hasGoal) followPath(dt, houndTune.patrolSpeed) && (hound.waitT = 1.5 + rng() * 3);
      else if (hound.waitT -= dt, hound.waitT <= 0) if (hound.patrolLine) hound.patrolI = (hound.patrolI + 1) % hound.patrolLine.length, setGoal(hound.patrolLine[hound.patrolI], true);
      else {
        let point = game.physics.nav.randomPoint(hound.home, hound.patrolR);
        point ? setGoal(point, true) : hound.waitT = 1;
      }
    } else if (hound.mode === "investigate" || hound.mode === "search") {
      interest = hound.lastKnown;
      let distance = Math.hypot(hound.lastKnown.x - hound.pos.x, hound.lastKnown.z - hound.pos.z);
      distance > 2.2 ? (setGoal(hound.lastKnown), followPath(dt, distance < 8 ? houndTune.stalkSpeed : houndTune.runSpeed)) : (hound.hasGoal = false, hound.scan += dt, hound.wantYaw = hound.yaw + Math.sin(hound.scan * 0.8) * 0.9, interest = null);
    } else if (player) {
      lookAt = player.pos, interest = player.pos;
      let aimYaw = Math.atan2(player.pos.x - hound.pos.x, player.pos.z - hound.pos.z);
      switch ((hound.es === "move" || hound.es === "aim" || hound.es === "cool") && playerDist < houndTune.lungeRange && hound.lungeCd <= 0 && player.alive && (hound.es = "wind", hound.esT = 0.28, fleet.releaseToken(hound), game.events.emit("enemy:telegraph", { enemy: hound, type: "hound", time: 0.28, pos: hound.pos, melee: true })), hound.es) {
        case "move": {
          hound.moveT += dt;
          let arrived = followPath(dt, houndTune.runSpeed), inRange = playerDist > houndTune.rangeMin - 1 && playerDist < houndTune.rangeMax + 2;
          arrived || hound.moveT > 1.4 && hound.los && inRange && rng() < dt * 0.7 || hound.moveT > 7 ? (hound.es = "aim", hound.esT = 0, hound.hasGoal = false) : player.pos.distanceToSquared(hound.firePlayer) > 49 && chooseFiringSpot();
          break;
        }
        case "aim":
        case "cool": {
          hound.wantYaw = aimYaw, hound.esT += dt, hound.los ? playerDist < houndTune.rangeMin - 3 && hound.esT > 0.8 ? chooseFiringSpot() : hound.cool <= 0 && player.alive && Math.abs(wrapAngle(aimYaw - hound.yaw, hound.tyaw)) < 0.14 && fleet.requestToken(hound) && (hound.es = "tele", hound.esT = houndTune.telegraph, game.events.emit("enemy:telegraph", { enemy: hound, type: "hound", time: houndTune.telegraph, pos: hound.pos })) : (hound.noSeeT > 1.1 || hound.esT > 3) && chooseFiringSpot();
          break;
        }
        case "tele": {
          hound.wantYaw = aimYaw, hound.esT -= dt, hound.flare = Math.min(1, hound.flare + dt * 5), crouchTarget = 0.05, hound.esT <= 0 && (hound.es = "burst", hound.shots = houndTune.burst, hound.esT = 0);
          break;
        }
        case "burst": {
          hound.wantYaw = aimYaw, hound.esT -= dt, hound.flare = 1, crouchTarget = 0.05, hound.esT <= 0 && (hound.esT = houndTune.burstGap, hound.shots--, fireShot(player)), hound.shots <= 0 && (fleet.releaseToken(hound), hound.cool = houndTune.cooldown[0] + rng() * (houndTune.cooldown[1] - houndTune.cooldown[0]), hound.bursts++, hound.bursts >= 1 + (rng() < 0.4 ? 1 : 0) ? chooseFiringSpot() : (hound.es = "cool", hound.esT = 0));
          break;
        }
        case "wind": {
          hound.wantYaw = aimYaw, hound.esT -= dt, crouchTarget = 0.16, hound.sP.v += 3 * dt, hound.esT <= 0 && (hound.es = "lunge", hound.esT = 0.36, hound.speed = houndTune.lungeSpeed, hound.yaw = aimYaw);
          break;
        }
        case "lunge": {
          lunging = true, hound.esT -= dt, hound.wantYaw = aimYaw, hound.maxSpeed = houndTune.lungeSpeed, hound.speed = houndTune.lungeSpeed, playerDist < 1.35 && player.alive && (player.damage(houndTune.lungeDamage, hound.pos), game.events.emit("enemy:melee", { enemy: hound, pos: hound.pos }), hound.esT = 0, hound.sP.v -= 4), hound.esT <= 0 && (hound.es = "recover", hound.esT = 0.55, hound.lungeCd = houndTune.lungeCooldown, hound.speed *= 0.3);
          break;
        }
        case "recover": {
          hound.esT -= dt, hound.wantYaw = aimYaw, hound.esT <= 0 && chooseFiringSpot();
          break;
        }
      }
    }
    let yawError = wrapAngle(hound.wantYaw, hound.yaw), yawRateTarget = clamp(yawError * 6, -houndTune.turnRate, houndTune.turnRate) * (lunging ? 2 : 1);
    hound.yawRate += (yawRateTarget - hound.yawRate) * (1 - Math.exp(-10 * dt)), hound.yaw += hound.yawRate * dt;
    let accel = hound.maxSpeed > hound.speed ? houndTune.accel : -houndTune.accel * 1.4;
    hound.prevSpeed = hound.speed, hound.speed = lunging ? hound.speed : clamp(hound.speed + accel * dt, 0, Math.max(hound.maxSpeed, 0)), !lunging && accel < 0 && hound.speed < hound.maxSpeed && (hound.speed = hound.maxSpeed);
    let sinYaw = Math.sin(hound.yaw), cosYaw = Math.cos(hound.yaw);
    for (let other of fleet.list) {
      if (other === hound || other.type !== "hound" || !other.active) continue;
      let offsetX = hound.pos.x - other.pos.x, offsetZ = hound.pos.z - other.pos.z, distance = Math.hypot(offsetX, offsetZ);
      if (distance < 1.7 && distance > 1e-3) {
        let force = (1.7 - distance) * 2.2 / distance;
        hound.push.x += offsetX * force * dt * 6, hound.push.z += offsetZ * force * dt * 6;
      }
    }
    if (player && !lunging && playerDist < 1.25 && playerDist > 1e-3) {
      let force = (1.25 - playerDist) * 3 / playerDist;
      hound.push.x += (hound.pos.x - player.pos.x) * force * dt * 6, hound.push.z += (hound.pos.z - player.pos.z) * force * dt * 6;
    }
    hound.push.multiplyScalar(Math.exp(-5 * dt));
    let nextX = hound.pos.x + (sinYaw * hound.speed + hound.push.x) * dt, nextZ = hound.pos.z + (cosYaw * hound.speed + hound.push.z) * dt, nav = game.physics.nav;
    if (hound.feelT -= dt, hound.feelT <= 0 && hound.speed > 0.3) {
      hound.feelT = 0.12, probeStart.set(hound.pos.x, hound.pos.y + 0.55, hound.pos.z), shotDirection.set(sinYaw, 0, cosYaw);
      let hit = game.physics.raycast(probeStart, shotDirection, 0.75 + hound.speed * 0.12);
      hound.blocked = !!hit;
    } else hound.speed <= 0.3 && (hound.blocked = false);
    (nav.isWalkable && !nav.isWalkable(nextX, nextZ) || hound.blocked && !lunging || hound.blocked && lunging && hound.esT < 0.3) && (hound.blocked ? (nextX = hound.pos.x + hound.push.x * dt, nextZ = hound.pos.z + hound.push.z * dt, hound.yawRate += (hound.phase > 3.14 ? 1 : -1) * 4 * dt) : nav.isWalkable(nextX, hound.pos.z) ? nextZ = hound.pos.z : nav.isWalkable(hound.pos.x, nextZ) ? nextX = hound.pos.x : (nextX = hound.pos.x, nextZ = hound.pos.z), hound.speed *= 0.6, hound.stuckT += dt, hound.stuckT > 0.5 && (hound.stuckT = 0, hound.planT = 0, hound.mode === "engage" && hound.es === "move" ? chooseFiringSpot() : hound.mode === "patrol" && (hound.hasGoal = false))), hound.pos.x = nextX, hound.pos.z = nextZ, hound.pos.y += (game.physics.groundHeight(nextX, nextZ, hound.pos.y + 0.6) - hound.pos.y) * (1 - Math.exp(-12 * dt)), updateGait(dt), hound.crouch += (crouchTarget - hound.crouch) * (1 - Math.exp(-12 * dt));
    let cos = Math.cos(hound.yaw), sin = Math.sin(hound.yaw), turretYaw = 0, turretPitch = 0, headYaw = 0, headPitch = 0.05, bodyY = hound.pos.y + houndDims.stand + hound.sY.x - hound.crouch;
    if (lookAt) {
      let offsetX = lookAt.x - hound.pos.x, offsetZ = lookAt.z - hound.pos.z, offsetY = lookAt.y + 1 - (bodyY + 0.25);
      turretYaw = Math.atan2(offsetX * cos - offsetZ * sin, offsetX * sin + offsetZ * cos), turretPitch = clamp(Math.atan2(-offsetY, Math.hypot(offsetX, offsetZ)), -0.9, 0.35);
    } else hound.scan += dt * 0.5, turretYaw = Math.sin(hound.scan * 0.9 + hound.phase) * 1.1;
    if (interest) {
      let offsetX = interest.x - hound.pos.x, offsetZ = interest.z - hound.pos.z, offsetY = interest.y + 1.2 - (bodyY + 0.2);
      headYaw = clamp(Math.atan2(offsetX * cos - offsetZ * sin, offsetX * sin + offsetZ * cos), -1.2, 1.2), headPitch = clamp(Math.atan2(-offsetY, Math.hypot(offsetX, offsetZ)), -0.6, 0.5);
    } else headYaw = Math.sin(fleet.t * 0.7 + hound.phase) * 0.5 + clamp(hound.yawRate * 0.25, -0.6, 0.6);
    let turnStep = clamp(4.5 * dt, 0, 1);
    hound.tyaw += clamp(wrapAngle(turretYaw, hound.tyaw), -turnStep, turnStep), hound.tpitch += (turretPitch - hound.tpitch) * (1 - Math.exp(-10 * dt));
    let headBlend = 1 - Math.exp(-7 * dt);
    hound.hyaw += (headYaw - hound.hyaw) * headBlend, hound.hpitch += (headPitch - hound.hpitch) * headBlend, poseBody(dt);
    let blinkPhase = (fleet.t * (hound.mode === "patrol" ? 0.8 : 2.2) + hound.phase) % 1;
    bones.beacon.scale.setScalar(blinkPhase < 0.12 || blinkPhase > 0.22 && blinkPhase < 0.3 ? 1 : 1e-4);
    let eyeTarget = hound.mode === "engage" ? HOUND_EYE_ALERT : HOUND_EYE_CALM, eyeGain = 1 + hound.flare * 3.5;
    for (let index = 0; index < 3; index++) hound.lensC[index] += (eyeTarget[index] - hound.lensC[index]) * (1 - Math.exp(-8 * dt));
    lensMaterial.color.setRGB(hound.lensC[0] * eyeGain, hound.lensC[1] * eyeGain, hound.lensC[2] * eyeGain), hound.flare = Math.max(0, hound.flare - dt * 2), hound.hp < houndTune.hp * houndTune.smokeBelow && (hound.smokeT -= dt, hound.smokeT <= 0 && (hound.smokeT = 0.2, houndPoint.set(hound.pos.x - sinYaw * 0.3, bodyY + 0.2, hound.pos.z - cosYaw * 0.3), game.fx.smoke(houndPoint, { size: 0.35, life: 1.3, color: 2303272, rise: 0.9 }), rng() < 0.2 && game.fx.sparks(houndPoint, HOUND_UP, 3))), hound.loop && (hound.loop.setPos(hound.pos), hound.loop.setGain(clamp(0.12 + hound.speed * 0.12 + Math.abs(hound.yawRate) * 0.1, 0, 0.8)), hound.loop.setPitch(0.8 + hound.speed * 0.08));
  }
  function fireShot(player) {
    let cos = Math.cos(hound.yaw + hound.tyaw), sin = Math.sin(hound.yaw + hound.tyaw);
    probeStart.setFromMatrixPosition(bones.gun.matrixWorld), (probeStart.lengthSq() < 1e-6 || Math.abs(probeStart.x - hound.pos.x) > 2) && probeStart.set(hound.pos.x, hound.pos.y + houndDims.stand + 0.25, hound.pos.z), targetPoint.set(player.pos.x, player.pos.y + 1, player.pos.z), shotDirection.copy(targetPoint).sub(probeStart).normalize(), hound.muzzle.copy(probeStart).addScaledVector(shotDirection, 0.43);
    let spread = (houndTune.spreadFar + (houndTune.spreadNear - houndTune.spreadFar) * hound.exposure) * (1 + fleet.playerSpeed * 0.3);
    shotDirection.x += (rng() - 0.5) * 2 * spread, shotDirection.y += (rng() - 0.5) * 2 * spread, shotDirection.z += (rng() - 0.5) * 2 * spread, shotDirection.normalize();
    let wallHit = game.physics.raycast(hound.muzzle, shotDirection, 200), hitDist = game.combat.enemyShot(hound.muzzle, shotDirection, { damage: houndTune.shotDamage, range: 200 }) ? hound.muzzle.distanceTo(targetPoint) : wallHit ? wallHit.dist : 90;
    tracerEnd.copy(hound.muzzle).addScaledVector(shotDirection, hitDist), game.fx.tracer(hound.muzzle, tracerEnd, { color: 16760944, speed: 260, width: 0.035 }), game.fx.muzzleFlash(hound.muzzle, shotDirection, { scale: 0.9 }), game.render && game.render.lightPool && game.render.lightPool.flash(hound.muzzle, 16756832, 22, 7, 0.05), game.events.emit("enemy:fire", { enemy: hound, pos: hound.muzzle, dir: shotDirection, type: "hound" }), hound.sP.v += 1.1, hound.sY.v -= 0.25;
  }
  function updateGait(dt) {
    let velocityX = Math.sin(hound.yaw) * hound.speed + hound.push.x, velocityZ = Math.cos(hound.yaw) * hound.speed + hound.push.z, moving = hound.speed > 0.15 || Math.abs(hound.yawRate) > 0.25;
    if (hound.sw < 0) {
      hound.idleT = moving ? 0 : hound.idleT + dt;
      let pace = hound.speed + Math.abs(hound.yawRate) * 0.5, swingTime = clamp(0.27 - pace * 0.026, 0.14, 0.27), bestPair = -1, worstError = 0;
      for (let pair = 0; pair < 2; pair++) {
        let error = 0;
        for (let leg of DIAGONAL_PAIRS[pair]) {
          restFootPosition(houndPoint, leg, hound.pos.x + velocityX * swingTime, hound.pos.z + velocityZ * swingTime, hound.yaw + hound.yawRate * swingTime);
          let distance = Math.hypot(houndPoint.x - feet[leg].p.x, houndPoint.z - feet[leg].p.z);
          distance > error && (error = distance);
        }
        pair !== hound.lastPair && (error *= 1.25), error > worstError && (worstError = error, bestPair = pair);
      }
      let threshold = moving ? 0.09 : hound.idleT > 0.25 ? 0.035 : 1e9;
      if (bestPair >= 0 && worstError > threshold) {
        hound.sw = bestPair, hound.swT = 0, hound.swDur = swingTime, hound.lift = 0.065 + Math.min(0.09, pace * 0.02);
        for (let leg of DIAGONAL_PAIRS[bestPair]) {
          let foot = feet[leg];
          foot.from.copy(foot.p), restFootPosition(foot.to, leg, hound.pos.x + velocityX * swingTime * 1.5, hound.pos.z + velocityZ * swingTime * 1.5, hound.yaw + hound.yawRate * swingTime * 1.5), foot.to.y = game.physics.groundHeight(foot.to.x, foot.to.z, hound.pos.y + 0.6);
        }
      }
    } else {
      hound.swT += dt / hound.swDur;
      let progress = hound.swT >= 1 ? 1 : hound.swT, eased = progress * progress * (3 - 2 * progress);
      for (let leg of DIAGONAL_PAIRS[hound.sw]) {
        let foot = feet[leg];
        foot.p.lerpVectors(foot.from, foot.to, eased), foot.p.y += Math.sin(Math.PI * progress) * hound.lift;
      }
      if (hound.swT >= 1) {
        let foot = feet[DIAGONAL_PAIRS[hound.sw][0]];
        game.events.emit("enemy:step", { pos: foot.p, type: "hound", enemy: hound, speed: hound.speed }), hound.sY.v -= 0.12 + hound.speed * 0.03, hound.lastPair = hound.sw, hound.sw = -1;
      }
    }
  }
  function poseBody(dt) {
    let cos = Math.cos(hound.yaw), sin = Math.sin(hound.yaw), frontY = (feet[0].p.y + feet[1].p.y) * 0.5, rearY = (feet[2].p.y + feet[3].p.y) * 0.5, leftY = (feet[0].p.y + feet[2].p.y) * 0.5, rightY = (feet[1].p.y + feet[3].p.y) * 0.5, heightOffset = (frontY + rearY) * 0.5 - hound.pos.y, accel = dt > 0 ? (hound.speed - hound.prevSpeed) / dt : 0, pitchTarget = Math.atan2(rearY - frontY, 0.8) * 0.6 + clamp(accel * 6e-3, -0.07, 0.07), rollTarget = Math.atan2(leftY - rightY, 0.55) * 0.6 + clamp(hound.yawRate * hound.speed * 0.02, -0.12, 0.12), bob = heightOffset * 0.45 - Math.min(0.05, hound.speed * 0.011);
    hound.alive || (pitchTarget = hound.diePitch, rollTarget = hound.dieRoll, bob = 0), hound.alive && (springStep(hound.sY, bob, 160, 17, dt), springStep(hound.sP, pitchTarget, 130, 15, dt), springStep(hound.sR, rollTarget, 130, 15, dt), springStep(hound.sL, 0, 110, 13, dt));
    let breathe = hound.alive ? Math.sin(fleet.t * 1.7 + hound.phase) * 4e-3 : 0, shiftX = hound.sL.x, height = houndDims.stand + hound.sY.x - hound.crouch + breathe, pitch = hound.sP.x, roll = hound.sR.x;
    instance.group.rotation.y = hound.yaw, bones.body.position.set(shiftX, height, 0), bones.body.rotation.set(pitch, 0, roll), bones.turret.rotation.y = hound.tyaw, bones.gun.rotation.x = hound.tpitch - pitch * 0.5, bones.head.rotation.set(hound.hpitch, hound.hyaw, 0), springStep(hound.sA, clamp(-accel * 0.03 - pitch, -0.6, 0.6), 60, 5, dt), springStep(hound.sA2, clamp(hound.yawRate * 0.12 - roll, -0.6, 0.6), 60, 5, dt), bones.antenna.rotation.set(hound.sA.x, 0, hound.sA2.x);
    let cosPitch = Math.cos(pitch), sinPitch = Math.sin(pitch), cosRoll = Math.cos(roll), sinRoll = Math.sin(roll);
    for (let leg = 0; leg < 4; leg++) {
      let foot = feet[leg].p, footDx = foot.x - hound.pos.x, footDy = foot.y + houndDims.footR * 0.6 - hound.pos.y, footDz = foot.z - hound.pos.z, localX = footDx * cos - footDz * sin - shiftX, localY = footDy - height, localZ = footDx * sin + footDz * cos, pitchedY = localY * cosPitch + localZ * sinPitch, pitchedZ = -localY * sinPitch + localZ * cosPitch, rolledX = localX * cosRoll + pitchedY * sinRoll, rolledY = -localX * sinRoll + pitchedY * cosRoll;
      solveLegIK(legPose, rolledX - houndDims.side[leg] * houndDims.hipX, rolledY - houndDims.hipY, pitchedZ - houndDims.fore[leg] * houndDims.hipZ, houndDims.side[leg], houndDims.l0, houndDims.L1, houndDims.L2 - houndDims.footR * 0.6), hips[leg].rotation.z = legPose.abd, thighs[leg].rotation.x = legPose.hip, shins[leg].rotation.x = legPose.knee;
    }
    instance.group.updateMatrixWorld(true), hound.headPos.setFromMatrixPosition(bones.head.matrixWorld);
  }
  function killHound(hitDirection) {
    hound.alive = false, fleet.releaseToken(hound), hound.dieT = 0, hound.vy = 0, hound.es = "move", bones.beacon.scale.setScalar(1e-4), hound.dieRoll = (rng() < 0.5 ? -1 : 1) * (0.25 + rng() * 0.3), hound.diePitch = (rng() - 0.5) * 0.25, hound.sR.v += hound.dieRoll * 3, hound.sP.v += (rng() - 0.5) * 2;
    for (let leg = 0; leg < 4; leg++) {
      let foot = feet[leg];
      hound.sw >= 0 && (foot.p.y = hound.pos.y);
      let yaw = hound.yaw, side = houndDims.side[leg] * (0.16 + rng() * 0.2), forward = houndDims.fore[leg] * (0.05 + rng() * 0.22) + (rng() - 0.5) * 0.1;
      foot.slide.set(side * Math.cos(yaw) + forward * Math.sin(yaw), 0, -side * Math.sin(yaw) + forward * Math.cos(yaw));
    }
    hound.sw = -1, hound.speed *= 0.3, houndPoint.copy(hound.headPos), game.fx.sparks(houndPoint, HOUND_UP, 16), game.fx.debris(houndPoint, { count: 4 }), game.events.emit("enemy:killed", { enemy: hound, pos: hound.pos, type: "hound" }), fleet.addWreck(hound);
  }
  function updateWreck(dt) {
    if (hound.sink > 0) {
      hound.sink += dt, hound.pos.y -= 0.22 * dt, hound.sink > 3.2 && fleet.retire(hound);
      return;
    }
    hound.dieT += dt;
    let age = hound.dieT;
    if (age < 2.2) {
      let restHeight = 0.215 - houndDims.stand;
      hound.vy -= 9.8 * dt * (age < 0.12 ? 0.3 : 1), hound.sY.x += hound.vy * dt, hound.sY.x < restHeight && (hound.sY.x = restHeight, hound.vy < -1.2 && (game.events.emit("enemy:step", { pos: hound.pos, type: "hound", enemy: hound, speed: 5, crash: true }), game.fx.dust(hound.pos, HOUND_UP)), hound.vy = -hound.vy * 0.22), springStep(hound.sP, hound.diePitch, 60, 9, dt), springStep(hound.sR, hound.dieRoll, 60, 9, dt), springStep(hound.sL, 0, 40, 8, dt);
      let decay = Math.exp(-3.2 * dt);
      for (let leg = 0; leg < 4; leg++) {
        let foot = feet[leg];
        foot.p.x += foot.slide.x * (1 - decay), foot.p.z += foot.slide.z * (1 - decay), foot.slide.multiplyScalar(decay);
      }
      hound.pos.x += Math.sin(hound.yaw) * hound.speed * dt, hound.pos.z += Math.cos(hound.yaw) * hound.speed * dt, hound.speed *= Math.exp(-5 * dt), hound.hpitch += (0.55 - hound.hpitch) * (1 - Math.exp(-5 * dt)), hound.hyaw += (hound.dieRoll - hound.hyaw) * (1 - Math.exp(-3 * dt)), hound.tpitch += (0.3 - hound.tpitch) * (1 - Math.exp(-4 * dt));
      let flicker = age < 1.2 ? Math.sin(age * 60) > 0.2 ? 1 - age / 1.2 : 0.05 : 0.02;
      lensMaterial.color.setRGB(6 * flicker + 0.05, 0.6 * flicker + 0.01, 0.2 * flicker), poseBody(dt);
    }
    if (age < 6.5) hound.smokeT -= dt, hound.smokeT <= 0 && (hound.smokeT = age < 2 ? 0.09 : 0.2, houndPoint.set(hound.pos.x + (rng() - 0.5) * 0.4, hound.pos.y + 0.42, hound.pos.z + (rng() - 0.5) * 0.4), game.fx.smoke(houndPoint, { size: 0.5 + rng() * 0.3, life: 1.8, color: 1513499, rise: 1.1 }), age < 4 && rng() < 0.55 && (houndPointB.set(rng() - 0.5, 1, rng() - 0.5).normalize(), game.fx.sparks(houndPoint, houndPointB, age < 1 ? 8 : 3)), age < 3.5 && rng() < 0.4 && game.fx.smoke(houndPoint, { size: 0.22, life: 0.45, color: 16742946, rise: 1.6 }));
    else if (!hound.wreck && (hound.wreck = true, hound.loop)) {
      try {
        hound.loop.stop();
      } catch {
      }
      hound.loop = null;
    }
    hound.loop && hound.loop.setGain(Math.max(0, 0.4 - age * 0.3));
  }
  return hound;
}
function raySphere(origin, direction, center, radius, maxDist, hit) {
  let ox = origin.x - center.x, oy = origin.y - center.y, oz = origin.z - center.z, qb = ox * direction.x + oy * direction.y + oz * direction.z, qc = ox * ox + oy * oy + oz * oz - radius * radius, disc = qb * qb - qc;
  if (disc < 0) return false;
  let hitDist = -qb - Math.sqrt(disc);
  return hitDist < 0 || hitDist > maxDist || hitDist >= hit.dist ? false : (hit.dist = hitDist, hit.point.copy(origin).addScaledVector(direction, hitDist), hit.normal.copy(hit.point).sub(center).normalize(), true);
}
var capsuleAxis = new THREE.Vector3(), capsuleOffset = new THREE.Vector3(), capsulePoint = new THREE.Vector3();
function rayCapsule(origin, direction, start, end, radius, maxDist, hit) {
  capsuleAxis.copy(end).sub(start), capsuleOffset.copy(origin).sub(start);
  let lengthSq = capsuleAxis.dot(capsuleAxis), along = capsuleAxis.dot(direction), axisDot = capsuleAxis.dot(capsuleOffset), rayDot = direction.dot(capsuleOffset), denom = lengthSq - along * along, fraction = denom > 1e-8 ? (axisDot - along * rayDot) / denom : 0;
  return fraction = fraction < 0 ? 0 : fraction > 1 ? 1 : fraction, capsulePoint.copy(start).addScaledVector(capsuleAxis, fraction), raySphere(origin, direction, capsulePoint, radius, maxDist, hit);
}
var ROBOT_TUNE = { gull: GULL_TUNE, hound: HOUND_TUNE, sightRange: 45, sightCone: 200, loseSight: 4, searchTime: 8, hearRadius: 45, maxTokens: 2, maxTokensCrowd: 3, tokenGap: 1.25, exposureUp: 0.1, exposureDown: 0.45, poolGulls: 10, poolHounds: 8, maxWrecks: 5, maxBolts: 32 }, SIGHT_COS = Math.cos(ROBOT_TUNE.sightCone / 2 * Math.PI / 180), boltEnd = new THREE.Vector3(), unusedPointC = new THREE.Vector3(), beamDirection = new THREE.Vector3(), boltQuaternion = new THREE.Quaternion(), boltMatrix = new THREE.Matrix4(), boltScale = new THREE.Vector3(1, 1, 1), Z_AXIS = new THREE.Vector3(0, 0, 1), unusedPointD = new THREE.Vector3(0, -1, 0), bodyBottom = new THREE.Vector3(), bodyTop = new THREE.Vector3();
var _cachedHoundRig = null;
var _cachedGullRig = null;
function getCachedHoundRig() { return _cachedHoundRig || (_cachedHoundRig = buildHoundRig()); }
function getCachedGullRig() { return _cachedGullRig || (_cachedGullRig = buildGullRig()); }
function createRobotFleet(game) {
  let rng = seededRng(+(game.params && game.params.eseed || 9001)), robots = [], wrecks = [], group = new THREE.Group();
  group.name = "enemies", game.scene.add(group);
  let glowSource = game.mats.emissive(16777215, 1), glowMaterial = glowSource && glowSource.isMeshBasicMaterial ? glowSource.clone() : new THREE.MeshBasicMaterial();
  glowMaterial.color.setRGB(1, 1, 1), glowMaterial.vertexColors = true, glowMaterial.needsUpdate = true;
  let lensSource = game.mats.emissive(16752704, 6), lensBase = lensSource && lensSource.isMeshBasicMaterial ? lensSource : new THREE.MeshBasicMaterial({ color: 16752704 }), toneMapped = glowSource && glowSource.toneMapped !== void 0 ? glowSource.toneMapped : true;
  let bakedReady = typeof game.mats.hasBaked !== "function" || (game.mats.hasBaked("armor_white") && game.mats.hasBaked("gunmetal"));
  let materials = { shell: bakedReady ? game.mats.get("armor_white", { triplanar: true, vertexColors: true }) : new THREE.MeshStandardMaterial({ color: 14212320, roughness: 0.42, metalness: 0.25, vertexColors: true }), metal: bakedReady ? game.mats.get("gunmetal", { triplanar: true, vertexColors: true }) : new THREE.MeshStandardMaterial({ color: 3817542, roughness: 0.38, metalness: 0.82, vertexColors: true }), glow: glowMaterial, lensBase: lensBase, disc: new THREE.MeshBasicMaterial({ color: 789775, transparent: true, opacity: 0.42, depthWrite: false, side: THREE.DoubleSide, toneMapped: toneMapped }), cone: new THREE.ShaderMaterial({ uniforms: { uColor: { value: new THREE.Color(1, 0.9, 0.74) }, uGain: { value: 0.085 } }, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }) }, fleet = { G: game, rng: rng, list: robots, t: 0, playerSpeed: 0, tokens: 0, tokenT: -9, lastType: "", wantT: { gull: -9, hound: -9 }, mergeSimple: (robot) => mergeAll(robot, false), requestToken(robot) {
    if (robot.hasToken) return true;
    let attackers = 0;
    for (let item of robots) item.alive && attackers++;
    let limit = attackers > 5 ? ROBOT_TUNE.maxTokensCrowd : ROBOT_TUNE.maxTokens, sinceLast = fleet.t - fleet.tokenT, otherType = robot.type === "gull" ? "hound" : "gull", yielding = fleet.lastType === robot.type && fleet.t - fleet.wantT[otherType] < 0.5 && sinceLast < ROBOT_TUNE.tokenGap * 2.2;
    return fleet.tokens >= limit || sinceLast < ROBOT_TUNE.tokenGap || yielding ? (fleet.wantT[robot.type] = fleet.t, false) : (fleet.tokens++, fleet.tokenT = fleet.t, fleet.lastType = robot.type, robot.hasToken = true, true);
  }, releaseToken(robot) {
    robot.hasToken && (robot.hasToken = false, fleet.tokens = Math.max(0, fleet.tokens - 1));
  }, think(robot, dt, alertDelay) {
    let player = game.player;
    if (robot.passive || !player) {
      robot.los = false;
      return;
    }
    if (robot.senseT -= dt, robot.senseT <= 0) {
      robot.senseT = 0.11 + rng() * 0.08;
      let seen = false;
      if (player.alive !== false) {
        let eye = player.eye || player.pos, toX = eye.x - robot.sensor.x, toY = eye.y - robot.sensor.y, toZ = eye.z - robot.sensor.z, distance = Math.hypot(toX, toY, toZ);
        if (distance < ROBOT_TUNE.sightRange) {
          let flatDist = Math.hypot(toX, toZ) || 1e-4, facing = (toX * robot.fwd.x + toZ * robot.fwd.z) / flatDist;
          (robot.mode === "engage" || facing > SIGHT_COS || distance < 3.5) && (seen = game.physics.lineOfSight(robot.sensor, eye));
        }
      }
      robot.los = seen;
    }
    robot.los ? (robot.seeT += dt, robot.noSeeT = 0, robot.lastKnown.copy(player.pos), robot.exposure = Math.min(1, robot.exposure + dt * ROBOT_TUNE.exposureUp)) : (robot.noSeeT += dt, robot.seeT = Math.max(0, robot.seeT - dt * 0.6), robot.exposure = Math.max(0, robot.exposure - dt * ROBOT_TUNE.exposureDown)), robot.mode === "engage" ? (robot.noSeeT > ROBOT_TUNE.loseSight || player.alive === false) && (robot.mode = "search", robot.modeT = ROBOT_TUNE.searchTime + rng() * 3, fleet.releaseToken(robot)) : robot.los && robot.seeT > (robot.mode === "patrol" ? alertDelay : alertDelay * 0.45) ? (robot.mode = "engage", robot.noSeeT = 0, game.events.emit("enemy:alert", { enemy: robot }), fleet.rally(robot.pos, 18, player.pos, robot)) : robot.mode !== "patrol" && (robot.modeT -= dt, robot.modeT <= 0 && (robot.mode = "patrol", robot.home.x = robot.pos.x, robot.home.z = robot.pos.z));
  }, rally(position, radius, target, source) {
    for (let other of robots) other === source || !other.alive || other.passive || other.mode === "engage" || other.pos.distanceToSquared(position) > radius * radius || (other.lastKnown.copy(target), other.mode = "investigate", other.modeT = 9 + rng() * 4);
  }, provoke(robot) {
    let player = game.player;
    !player || robot.passive || !robot.alive || (robot.mode !== "engage" && (robot.lastKnown.copy(player.pos), robot.mode = "investigate", robot.modeT = 10, robot.seeT = 1, robot.senseT = 0), fleet.rally(robot.pos, 20, player.pos, robot));
  }, fireBolt(origin, direction, shooter) {
    let bolt = null;
    for (let index = 0; index < bolts.length; index++) if (!bolts[index].on) {
      bolt = bolts[index];
      break;
    }
    bolt && (bolt.on = true, bolt.life = 1.3, bolt.pos.copy(origin), bolt.dir.copy(direction), bolt.from.copy(origin), bolt.len = 0);
  }, addWreck(robot) {
    for (wrecks.push(robot); wrecks.length > ROBOT_TUNE.maxWrecks; ) {
      let oldest = wrecks.shift();
      oldest.active && (oldest.sink = 1e-3);
    }
  }, retire(robot) {
    robot._deactivate();
    let index = robots.indexOf(robot);
    index >= 0 && robots.splice(index, 1), index = wrecks.indexOf(robot), index >= 0 && wrecks.splice(index, 1);
  } }, gullRig = getCachedGullRig(), houndRig = getCachedHoundRig(), gullPool = [], houndPool = [];
  webgpuPort('robot-cone')?.(materials.cone);
  webgpuPort('basic-material')?.(materials.disc);
  for (let index = 0; index < ROBOT_TUNE.poolGulls; index++) {
    let robot = createGull(fleet, gullRig, materials, index);
    gullPool.push(robot), group.add(robot.rig.group);
  }
  for (let index = 0; index < ROBOT_TUNE.poolHounds; index++) {
    let robot = createHound(fleet, houndRig, materials, index);
    houndPool.push(robot), group.add(robot.rig.group);
  }
  let bolts = [];
  for (let index = 0; index < ROBOT_TUNE.maxBolts; index++) bolts.push({ on: false, life: 0, len: 0, pos: new THREE.Vector3(), dir: new THREE.Vector3(), from: new THREE.Vector3() });
  let boltGeometry = new THREE.CylinderGeometry(0.016, 0.03, 1, 6, 1);
  boltGeometry.rotateX(Math.PI / 2), boltGeometry.translate(0, 0, -0.5);
  let boltSource = game.mats.emissive(16738858, 14), boltMaterial = boltSource && boltSource.isMeshBasicMaterial ? boltSource : new THREE.MeshBasicMaterial({ color: new THREE.Color(16738858).multiplyScalar(14) }), boltMesh = new THREE.InstancedMesh(boltGeometry, boltMaterial, ROBOT_TUNE.maxBolts);
  boltMesh.frustumCulled = false, boltMesh.castShadow = false, boltMesh.receiveShadow = false, boltMesh.count = 0, boltMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage), group.add(boltMesh);
  let impact = { point: new THREE.Vector3(), normal: new THREE.Vector3(), dist: 0, surface: "concrete", enemy: null, part: null, dir: new THREE.Vector3(), from: "enemy" };
  function updateBolts(dt) {
    let player = game.player, visible = 0;
    for (let index = 0; index < bolts.length; index++) {
      let bolt = bolts[index];
      if (!bolt.on) continue;
      let step = ROBOT_TUNE.gull.boltSpeed * dt;
      bolt.life -= dt;
      let hit = game.physics.raycast(bolt.pos, bolt.dir, step), travel = hit ? hit.dist : step, hitPlayer = false;
      if (player && player.alive !== false && (boltEnd.copy(bolt.pos).addScaledVector(bolt.dir, travel), bodyBottom.set(player.pos.x, player.pos.y + 0.35, player.pos.z), bodyTop.set(player.pos.x, player.pos.y + (player.crouching ? 1 : 1.5), player.pos.z), segmentSegmentDistSq(bolt.pos, boltEnd, bodyBottom, bodyTop) < 0.36 * 0.36 && (hitPlayer = true)), hitPlayer) {
        player.damage(ROBOT_TUNE.gull.boltDamage, bolt.from), bolt.on = false;
        continue;
      }
      if (hit) {
        impact.point.copy(hit.point), impact.normal.copy(hit.normal), impact.dist = hit.dist, impact.surface = hit.surface, impact.dir.copy(bolt.dir), game.events.emit("impact", impact), bolt.on = false;
        continue;
      }
      if (bolt.life <= 0) {
        bolt.on = false;
        continue;
      }
      bolt.pos.addScaledVector(bolt.dir, step), bolt.len = Math.min(1.5, bolt.len + step), boltQuaternion.setFromUnitVectors(Z_AXIS, bolt.dir), boltScale.set(1, 1, Math.max(0.2, bolt.len)), boltMatrix.compose(bolt.pos, boltQuaternion, boltScale), boltMesh.setMatrixAt(visible++, boltMatrix);
    }
    (visible || boltMesh.count) && (boltMesh.count = visible, boltMesh.instanceMatrix.needsUpdate = true);
  }
  let beamLight = null, lightRequested = false, beamTimer = 0, beamSpot = new THREE.Vector3(), beamStrength = 0;
  function updateSearchlight(dt) {
    if (!lightRequested) {
      lightRequested = true;
      try {
        beamLight = game.render && game.render.lightPool && game.render.lightPool.acquire ? game.render.lightPool.acquire() : null;
      } catch {
        beamLight = null;
      }
      beamLight && beamLight.light && (beamLight.light.color.setRGB(1, 0.9, 0.75), beamLight.light.distance = 9);
    }
    if (!beamLight || !beamLight.light) return;
    let nearest = null, nearestSq = 3600, cameraPos = game.camera ? game.camera.position : null;
    for (let drone of robots) {
      if (drone.type !== "gull" || !drone.alive) continue;
      let distanceSq = cameraPos ? drone.pos.distanceToSquared(cameraPos) : 0;
      distanceSq < nearestSq && (nearestSq = distanceSq, nearest = drone);
    }
    let intensity = 0;
    if (nearest) {
      if (beamTimer -= dt, beamTimer <= 0) {
        beamTimer = 0.1;
        let yaw = nearest.yaw + nearest.gy, cosPitch = Math.cos(nearest.gp);
        beamDirection.set(Math.sin(yaw) * cosPitch, -Math.sin(nearest.gp), Math.cos(yaw) * cosPitch).normalize();
        let hit = game.physics.raycast(nearest.sensor, beamDirection, 14);
        beamSpot.copy(nearest.sensor).addScaledVector(beamDirection, (hit ? hit.dist : 8) - 0.6), beamStrength = hit ? 1 : 0.3;
      }
      intensity = 26 * beamStrength, beamLight.light.position.lerp(beamSpot, 1 - Math.exp(-12 * dt));
    }
    beamLight.light.intensity += (intensity - beamLight.light.intensity) * (1 - Math.exp(-8 * dt));
  }
  let nextId = 1, alertCooldown = 0, api = { list: robots, TUNE: ROBOT_TUNE, spawn(type, position, options = {}) {
    let pool = type === "gull" ? gullPool : type === "hound" ? houndPool : null;
    if (!pool) return null;
    let robot = null;
    for (let item of pool) if (!item.active) {
      robot = item;
      break;
    }
    if (!robot && type === "hound" && wrecks.length) {
      let item = wrecks[0];
      fleet.retire(item), robot = item;
    }
    return robot ? (robot.id = nextId++, robots.push(robot), robot._activate(position, options), game.events.emit("enemy:spawn", { enemy: robot }), robot) : null;
  }, raycast(origin, direction, maxDist = 300) {
    let best = null;
    for (let index = 0; index < robots.length; index++) {
      let robot = robots[index];
      if (!robot.alive) continue;
      let toX = robot.pos.x - origin.x, toY = robot.pos.y + (robot.type === "hound" ? 0.6 : 0) - origin.y, toZ = robot.pos.z - origin.z, along = toX * direction.x + toY * direction.y + toZ * direction.z;
      along < -1.5 || along > maxDist + 1.5 || toX * toX + toY * toY + toZ * toZ - along * along > 1.7 || (best || (best = { dist: 1 / 0, point: new THREE.Vector3(), normal: new THREE.Vector3(), enemy: null, part: "body" }), robot._raycast(origin, direction, maxDist, best));
    }
    return best && best.enemy ? best : null;
  }, aliveCount() {
    let count = 0;
    for (let robot of robots) robot.alive && count++;
    return count;
  }, clear() {
    for (let item of gullPool) item.active && item._deactivate();
    for (let item of houndPool) item.active && item._deactivate();
    robots.length = 0, wrecks.length = 0, fleet.tokens = 0;
    for (let item of bolts) item.on = false;
    boltMesh.count = 0, beamLight && beamLight.light && (beamLight.light.intensity = 0);
  }, alert(position, radius = 40) {
    for (let robot of robots) !robot.alive || robot.passive || robot.mode === "engage" || robot.pos.distanceToSquared(position) > radius * radius || (robot.lastKnown.copy(position), robot.lastKnown.y = Math.max(0, position.y - 1.6), robot.mode === "patrol" && game.events.emit("enemy:alert", { enemy: robot, noise: true }), robot.mode = "investigate", robot.modeT = 9 + rng() * 4);
  }, update(dt) {
    if (dt <= 0) return;
    dt > 0.05 && (dt = 0.05), fleet.t += dt, alertCooldown -= dt;
    let player = game.player;
    if (player) {
      let speed = player.vel ? Math.hypot(player.vel.x, player.vel.z) : player.speed || 0;
      fleet.playerSpeed += (speed - fleet.playerSpeed) * (1 - Math.exp(-6 * dt));
    }
    for (let index = robots.length - 1; index >= 0; index--) robots[index]._update(dt);
    updateBolts(dt), updateSearchlight(dt);
  }, debug: { ctx: fleet, gulls: gullPool, hounds: houndPool, wrecks: wrecks, bolts: bolts, mats: materials, tris: { gull: gullRig.tris + gullRig.extra.tris, hound: houndRig.tris } } };
  return game.events.on("weapon:fire", (event) => {
    if (alertCooldown > 0) return;
    alertCooldown = 0.3;
    let origin = event && (event.origin || event.muzzle) || game.player && game.player.pos;
    origin && api.alert(origin, ROBOT_TUNE.hearRadius);
  }), game.events.on("explosion", (event) => {
    event && event.pos && api.alert(event.pos, 30);
  }), game.events.on("game:state", (event) => {
    event && event.state === "title" && api.clear();
  }), api;
}
var segmentDirA = new THREE.Vector3(), segmentDirB = new THREE.Vector3(), segmentOffset = new THREE.Vector3();
function segmentSegmentDistSq(startA, endA, startB, endB) {
  segmentDirA.copy(endA).sub(startA), segmentDirB.copy(endB).sub(startB), segmentOffset.copy(startA).sub(startB);
  let lenSqA = segmentDirA.dot(segmentDirA), lenSqB = segmentDirB.dot(segmentDirB), dotB = segmentDirB.dot(segmentOffset), paramA, paramB;
  if (lenSqA <= 1e-9 && lenSqB <= 1e-9) return segmentOffset.dot(segmentOffset);
  if (lenSqA <= 1e-9) paramA = 0, paramB = Math.min(1, Math.max(0, dotB / lenSqB));
  else {
    let dotA = segmentDirA.dot(segmentOffset);
    if (lenSqB <= 1e-9) paramB = 0, paramA = Math.min(1, Math.max(0, -dotA / lenSqA));
    else {
      let dotAB = segmentDirA.dot(segmentDirB), denom = lenSqA * lenSqB - dotAB * dotAB;
      paramA = denom > 1e-9 ? Math.min(1, Math.max(0, (dotAB * dotB - dotA * lenSqB) / denom)) : 0, paramB = (dotAB * paramA + dotB) / lenSqB, paramB < 0 ? (paramB = 0, paramA = Math.min(1, Math.max(0, -dotA / lenSqA))) : paramB > 1 && (paramB = 1, paramA = Math.min(1, Math.max(0, (dotAB - dotA) / lenSqA)));
    }
  }
  let gapX = segmentOffset.x + segmentDirA.x * paramA - segmentDirB.x * paramB, gapY = segmentOffset.y + segmentDirA.y * paramA - segmentDirB.y * paramB, gapZ = segmentOffset.z + segmentDirA.z * paramA - segmentDirB.z * paramB;
  return gapX * gapX + gapY * gapY + gapZ * gapZ;
}

export { createRobotFleet, ROBOT_TUNE, buildGullRig, buildHoundRig };
