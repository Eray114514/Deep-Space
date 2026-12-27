// Articulated K9 robotic quadruped, Colonist humanoid rig, and first-person
// player rig (`fpbody`). Pure-Node safe and logarithmic-depth
// compatible (all meshes use `MeshStandardMaterial` / `ShaderMaterial` with
// `#include <logdepthbuf_...>` preserved).

import * as THREE from 'three';
import { mergeGeometries, mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { webgpuPort } from '../webgpu/registry.js';

const mergeAll = mergeGeometries;
const weldVertices = mergeVertices;
const creaseNormals = toCreasedNormals;

var TAU = Math.PI * 2, DEG_TO_RAD = Math.PI / 180, clamp = (value, min, max) => value < min ? min : value > max ? max : value, saturate = (value) => value < 0 ? 0 : value > 1 ? 1 : value, lerp = (a, b, t) => a + (b - a) * t, linearStep = (a, b, x) => saturate((x - a) / (b - a));
var smoothStep = (current, target, rate) => {
  let ratio = linearStep(current, target, rate);
  return ratio * ratio * (3 - 2 * ratio);
}, damp = (current, target, rate, dt) => lerp(current, target, 1 - Math.exp(-rate * dt)), easeOutCubic = (value) => 1 - Math.pow(1 - saturate(value), 3), smooth01 = (value) => (value = saturate(value), value * value * (3 - 2 * value));
function angleDelta(from, to) {
  let delta = (to - from) % TAU;
  return delta > Math.PI ? delta -= TAU : delta < -Math.PI && (delta += TAU), delta;
}
var dampAngle = (current, target, rate, dt) => current + angleDelta(current, target) * (1 - Math.exp(-rate * dt));
function seededRng(seed = 1) {
  let state = seed >>> 0, random = () => {
    state = state + 1831565813 >>> 0;
    let n = state;
    return n = Math.imul(n ^ n >>> 15, n | 1), n ^= n + Math.imul(n ^ n >>> 7, n | 61), ((n ^ n >>> 14) >>> 0) / 4294967296;
  };
  return random.range = (min, max) => min + (max - min) * random(), random.int = (min, max) => Math.floor(min + (max - min + 1) * random()), random.pick = (list) => list[Math.floor(random() * list.length)], random.sign = () => random() < 0.5 ? -1 : 1, random;
}
function createCanvas(width, height = width) {
  if (typeof document !== 'undefined' && document && typeof document.createElement === 'function') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  return null;
}
function createValueNoise(seed = 1) {
  let random = seededRng(seed), perm = new Uint8Array(512), shuffled = Array.from({ length: 256 }, (x, y) => y);
  for (let x = 255; x > 0; x--) {
    let y = Math.floor(random() * (x + 1));
    [shuffled[x], shuffled[y]] = [shuffled[y], shuffled[x]];
  }
  for (let x = 0; x < 512; x++) perm[x] = shuffled[x & 255];
  let values = new Float32Array(256);
  for (let index = 0; index < 256; index++) values[index] = random();
  let lattice = (x, y) => values[perm[(x & 255) + perm[y & 255]] & 255], fade = (x) => x * x * x * (x * (x * 6 - 15) + 10);
  function noise(x, y, period = 0) {
    let ix = Math.floor(x), iy = Math.floor(y), tx = fade(x - ix), ty = fade(y - iy), ix1 = ix + 1, iy1 = iy + 1;
    period && (ix = (ix % period + period) % period, iy = (iy % period + period) % period, ix1 = (ix1 % period + period) % period, iy1 = (iy1 % period + period) % period);
    let v00 = lattice(ix, iy), v10 = lattice(ix1, iy), v01 = lattice(ix, iy1), v11 = lattice(ix1, iy1);
    return lerp(lerp(v00, v10, tx), lerp(v01, v11, tx), ty);
  }
  function fbm(x, y, octaves = 4, period = 0, gain = 0.5, lacunarity = 2) {
    let amplitude = 0.5, sum = 0, weight = 0, wrap = period;
    for (let octave = 0; octave < octaves; octave++) sum += amplitude * noise(x, y, wrap), weight += amplitude, x *= lacunarity, y *= lacunarity, wrap *= lacunarity, amplitude *= gain;
    return sum / weight;
  }
  return { noise: noise, fbm: fbm };
}
var roundUvTmp = new THREE.Vector3();
function roundedUvCoord(faceDir, normal, uvAxis, projectAxis, radius, sideLength) {
  let arcLength = 2 * Math.PI * radius / 4, centerLength = Math.max(sideLength - 2 * radius, 0), halfAngle = Math.PI / 4;
  roundUvTmp.copy(normal), roundUvTmp[projectAxis] = 0, roundUvTmp.normalize();
  let arcRatio = 0.5 * arcLength / (arcLength + centerLength), angleRatio = 1 - roundUvTmp.angleTo(faceDir) / halfAngle;
  return Math.sign(roundUvTmp[uvAxis]) === 1 ? angleRatio * arcRatio : centerLength / (arcLength + centerLength) + arcRatio + arcRatio * (1 - angleRatio);
}
var RoundedBoxGeometry = class Box extends THREE.BoxGeometry {
  constructor(width = 1, height = 1, depth = 1, segments = 2, radius = 0.1) {
    let sideSegments = segments * 2 + 1;
    if (radius = Math.min(width / 2, height / 2, depth / 2, radius), super(1, 1, 1, sideSegments, sideSegments, sideSegments), this.type = "RoundedBoxGeometry", this.parameters = { width: width, height: height, depth: depth, segments: segments, radius: radius }, sideSegments === 1) return;
    let source = this.toNonIndexed();
    this.index = null, this.attributes.position = source.attributes.position, this.attributes.normal = source.attributes.normal, this.attributes.uv = source.attributes.uv;
    let position = new THREE.Vector3(), normal = new THREE.Vector3(), inner = new THREE.Vector3(width, height, depth).divideScalar(2).subScalar(radius), positions = this.attributes.position.array, normals = this.attributes.normal.array, uvs = this.attributes.uv.array, faceVertices = positions.length / 6, faceDir = new THREE.Vector3(), halfSegment = 0.5 / sideSegments;
    for (let offset = 0, uvOffset = 0; offset < positions.length; offset += 3, uvOffset += 2) switch (position.fromArray(positions, offset), normal.copy(position), normal.x -= Math.sign(normal.x) * halfSegment, normal.y -= Math.sign(normal.y) * halfSegment, normal.z -= Math.sign(normal.z) * halfSegment, normal.normalize(), positions[offset + 0] = inner.x * Math.sign(position.x) + normal.x * radius, positions[offset + 1] = inner.y * Math.sign(position.y) + normal.y * radius, positions[offset + 2] = inner.z * Math.sign(position.z) + normal.z * radius, normals[offset + 0] = normal.x, normals[offset + 1] = normal.y, normals[offset + 2] = normal.z, Math.floor(offset / faceVertices)) {
      case 0:
        faceDir.set(1, 0, 0), uvs[uvOffset + 0] = roundedUvCoord(faceDir, normal, "z", "y", radius, depth), uvs[uvOffset + 1] = 1 - roundedUvCoord(faceDir, normal, "y", "z", radius, height);
        break;
      case 1:
        faceDir.set(-1, 0, 0), uvs[uvOffset + 0] = 1 - roundedUvCoord(faceDir, normal, "z", "y", radius, depth), uvs[uvOffset + 1] = 1 - roundedUvCoord(faceDir, normal, "y", "z", radius, height);
        break;
      case 2:
        faceDir.set(0, 1, 0), uvs[uvOffset + 0] = 1 - roundedUvCoord(faceDir, normal, "x", "z", radius, width), uvs[uvOffset + 1] = roundedUvCoord(faceDir, normal, "z", "x", radius, depth);
        break;
      case 3:
        faceDir.set(0, -1, 0), uvs[uvOffset + 0] = 1 - roundedUvCoord(faceDir, normal, "x", "z", radius, width), uvs[uvOffset + 1] = 1 - roundedUvCoord(faceDir, normal, "z", "x", radius, depth);
        break;
      case 4:
        faceDir.set(0, 0, 1), uvs[uvOffset + 0] = 1 - roundedUvCoord(faceDir, normal, "x", "y", radius, width), uvs[uvOffset + 1] = 1 - roundedUvCoord(faceDir, normal, "y", "x", radius, height);
        break;
      case 5:
        faceDir.set(0, 0, -1), uvs[uvOffset + 0] = roundedUvCoord(faceDir, normal, "x", "y", radius, width), uvs[uvOffset + 1] = 1 - roundedUvCoord(faceDir, normal, "y", "x", radius, height);
        break;
    }
  }
  static fromJSON(data) {
    return new Box(data.width, data.height, data.depth, data.segments, data.radius);
  }
};
var wearNoise = createValueNoise(5519), TWO_PI = Math.PI * 2, meshPoint = new THREE.Vector3(), meshNormal = new THREE.Vector3(), vertexColor = new THREE.Color(), normalMatrix = new THREE.Matrix3(), emptyMesh = () => ({ p: [], n: [], uv: [], idx: [] }), pendingCaps = [];
function queueCap(part, first, offset, count, { dir: direction = [0, 1, 0], face: face = null, depth: depth = 0.02, color: color = 2105376, shrink: shrink = 0, opts: opts = {} } = {}) {
  let ring = [], skin = [];
  for (let index = 0; index < count; index++) {
    let vertex = first + offset + index;
    ring.push([part.p[vertex * 3], part.p[vertex * 3 + 1], part.p[vertex * 3 + 2]]), skin.push([part.si[vertex * 4], part.sw[vertex * 4], part.si[vertex * 4 + 1], part.sw[vertex * 4 + 1]]);
  }
  pendingCaps.push({ ring: ring, skin: skin, dir: direction, face: face || direction, depth: depth, color: color, shrink: shrink, opts: opts });
}
function flushCaps(builder) {
  for (let cap of pendingCaps) {
    let count = cap.ring.length, dir = cap.dir, cx = 0, cy = 0, cz = 0;
    for (let point of cap.ring) cx += point[0], cy += point[1], cz += point[2];
    cx /= count, cy /= count, cz /= count;
    let rings = 3, mesh = gridMesh(rings, count, (row, column, out) => {
      let point = cap.ring[column % count], s = row / rings, scale = Math.cos(s * Math.PI / 2) * (1 - cap.shrink * Math.min(1, row)), rise = cap.depth * Math.sin(s * Math.PI / 2);
      out[0] = cx + (point[0] - cx) * scale + dir[0] * rise, out[1] = cy + (point[1] - cy) * scale + dir[1] * rise, out[2] = cz + (point[2] - cz) * scale + dir[2] * rise;
    }, { wrapJ: true });
    {
      let center = [mesh.p[0], mesh.p[1], mesh.p[2]], stride = count + 1, ringStart = [mesh.p[stride * 3], mesh.p[stride * 3 + 1], mesh.p[stride * 3 + 2]], next = [mesh.p[3], mesh.p[4], mesh.p[5]], ax = ringStart[0] - center[0], ay = ringStart[1] - center[1], az = ringStart[2] - center[2], bx = next[0] - center[0], by = next[1] - center[1], bz = next[2] - center[2], face = cap.face;
      if ((ay * bz - az * by) * face[0] + (az * bx - ax * bz) * face[1] + (ax * by - ay * bx) * face[2] < 0) {
        for (let index = 0; index < mesh.idx.length; index += 3) {
          let swap = mesh.idx[index + 1];
          mesh.idx[index + 1] = mesh.idx[index + 2], mesh.idx[index + 2] = swap;
        }
        for (let index = 0; index < mesh.n.length; index++) mesh.n[index] = -mesh.n[index];
      }
    }
    let stride = count + 1;
    builder.add(mesh, { color: cap.color, rough: 0.92, nrm: 0.6, surf: 0, ao: 0.55, ...cap.opts, weights: (px, py, pz, out, index) => {
      let skin = cap.skin[index % stride % count];
      out[0] = skin[0], out[1] = skin[1], out[2] = skin[2], out[3] = skin[3];
    } });
  }
  pendingCaps.length = 0;
}
function toMeshData(geometry, uvScale = 1) {
  let mesh = emptyMesh(), positions = geometry.attributes.position, normals = geometry.attributes.normal, uvs = geometry.attributes.uv;
  for (let index = 0; index < positions.count; index++) mesh.p.push(positions.getX(index), positions.getY(index), positions.getZ(index)), mesh.n.push(normals.getX(index), normals.getY(index), normals.getZ(index)), mesh.uv.push(uvs ? uvs.getX(index) * uvScale : 0, uvs ? uvs.getY(index) * uvScale : 0);
  if (geometry.index) {
    let indices = geometry.index;
    for (let index = 0; index < indices.count; index++) mesh.idx.push(indices.getX(index));
  } else for (let index = 0; index < positions.count; index++) mesh.idx.push(index);
  return geometry.dispose(), mesh;
}
function applyMeshMatrix(mesh, matrix) {
  let mirrored = matrix.determinant() < 0;
  normalMatrix.getNormalMatrix(matrix);
  for (let index = 0; index < mesh.p.length; index += 3) meshPoint.set(mesh.p[index], mesh.p[index + 1], mesh.p[index + 2]).applyMatrix4(matrix), mesh.p[index] = meshPoint.x, mesh.p[index + 1] = meshPoint.y, mesh.p[index + 2] = meshPoint.z, meshNormal.set(mesh.n[index], mesh.n[index + 1], mesh.n[index + 2]).applyMatrix3(normalMatrix).normalize(), mesh.n[index] = meshNormal.x, mesh.n[index + 1] = meshNormal.y, mesh.n[index + 2] = meshNormal.z;
  if (mirrored) for (let index = 0; index < mesh.idx.length; index += 3) {
    let swap = mesh.idx[index + 1];
    mesh.idx[index + 1] = mesh.idx[index + 2], mesh.idx[index + 2] = swap;
  }
  return mesh;
}
var composeEuler = new THREE.Euler(), composeQuat = new THREE.Quaternion();
function composeMatrix(px = 0, py = 0, pz = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  return new THREE.Matrix4().compose(new THREE.Vector3(px, py, pz), composeQuat.setFromEuler(composeEuler.set(rx, ry, rz, "YXZ")), new THREE.Vector3(sx, sy, sz));
}
var placeMesh = (mesh, ...transform) => applyMeshMatrix(mesh, composeMatrix(...transform));
function mirrorMesh(mesh) {
  let copy = { p: mesh.p.slice(), n: mesh.n.slice(), uv: mesh.uv.slice(), idx: mesh.idx.slice() };
  for (let index = 0; index < copy.p.length; index += 3) copy.p[index] = -copy.p[index], copy.n[index] = -copy.n[index];
  for (let index = 0; index < copy.idx.length; index += 3) {
    let swap = copy.idx[index + 1];
    copy.idx[index + 1] = copy.idx[index + 2], copy.idx[index + 2] = swap;
  }
  return copy;
}
function chamferBoxMesh(width, height, depth, chamfer = 4e-3) {
  chamfer = Math.min(chamfer, width * 0.4, height * 0.4, depth * 0.4);
  let mesh = emptyMesh(), halfW = width / 2, halfH = height / 2, halfD = depth / 2, cache = {}, vertex = (sx, sy, sz, face) => {
    let key = "" + sx + sy + sz + face;
    if (cache[key] !== void 0) return cache[key];
    let px = sx * (halfW - (face === 0 ? 0 : chamfer)), py = sy * (halfH - (face === 1 ? 0 : chamfer)), pz = sz * (halfD - (face === 2 ? 0 : chamfer));
    return mesh.p.push(px, py, pz), mesh.n.push(face === 0 ? sx : 0, face === 1 ? sy : 0, face === 2 ? sz : 0), mesh.uv.push(face === 0 ? pz : px, face === 1 ? pz : py), cache[key] = mesh.p.length / 3 - 1;
  }, addFace = (sx, sy, sz, face, key) => {
    let pos = mesh.p, e1x = pos[sy * 3] - pos[sx * 3], e1y = pos[sy * 3 + 1] - pos[sx * 3 + 1], e1z = pos[sy * 3 + 2] - pos[sx * 3 + 2], e2x = pos[sz * 3] - pos[sx * 3], e2y = pos[sz * 3 + 1] - pos[sx * 3 + 1], e2z = pos[sz * 3 + 2] - pos[sx * 3 + 2];
    (e1y * e2z - e1z * e2y) * key[0] + (e1z * e2x - e1x * e2z) * key[1] + (e1x * e2y - e1y * e2x) * key[2] >= 0 ? (mesh.idx.push(sx, sy, sz), face !== void 0 && mesh.idx.push(sx, sz, face)) : (mesh.idx.push(sx, sz, sy), face !== void 0 && mesh.idx.push(sx, face, sz));
  }, SIGNS = [-1, 1];
  for (let axis = 0; axis < 3; axis++) for (let side of SIGNS) {
    let corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([first, second]) => {
      let corner = [0, 0, 0];
      return corner[axis] = side, corner[(axis + 1) % 3] = first, corner[(axis + 2) % 3] = second, vertex(corner[0], corner[1], corner[2], axis);
    }), normal = [0, 0, 0];
    normal[axis] = side, addFace(corners[0], corners[1], corners[2], corners[3], normal);
  }
  for (let axis = 0; axis < 3; axis++) for (let side of SIGNS) for (let otherSide of SIGNS) {
    let axisB = (axis + 1) % 3, axisC = (axis + 2) % 3, lo = [0, 0, 0], hi = [0, 0, 0];
    lo[axis] = -1, lo[axisB] = side, lo[axisC] = otherSide, hi[axis] = 1, hi[axisB] = side, hi[axisC] = otherSide;
    let normal = [0, 0, 0];
    normal[axisB] = side, normal[axisC] = otherSide, addFace(vertex(lo[0], lo[1], lo[2], axisB), vertex(hi[0], hi[1], hi[2], axisB), vertex(hi[0], hi[1], hi[2], axisC), vertex(lo[0], lo[1], lo[2], axisC), normal);
  }
  for (let sx of SIGNS) for (let sy of SIGNS) for (let sz of SIGNS) addFace(vertex(sx, sy, sz, 0), vertex(sx, sy, sz, 1), vertex(sx, sy, sz, 2), void 0, [sx, sy, sz]);
  return mesh;
}
var boxMesh = (width, height, depth, bevel = 8e-3, segments = 1) => segments === 1 && Math.max(width, height, depth) < 0.075 ? chamferBoxMesh(width, height, depth, bevel * 0.7) : toMeshData(new RoundedBoxGeometry(width, height, depth, segments, Math.min(bevel, width * 0.49, height * 0.49, depth * 0.49)), Math.max(width, height, depth)), plainBoxMesh = (width, height, depth) => toMeshData(new THREE.BoxGeometry(width, height, depth), Math.max(width, height, depth)), cylinderMesh = (radiusTop, radiusBottom, height, sides = 10, openEnded = false, thetaStart = 0, thetaLength = TWO_PI) => toMeshData(new THREE.CylinderGeometry(radiusTop, radiusBottom, height, sides, 1, openEnded, thetaStart, thetaLength), height), sphereMesh = (radius, widthSegments = 12, heightSegments = 8, phiStart = 0, phiLength = TWO_PI, thetaStart = 0, thetaLength = Math.PI) => toMeshData(new THREE.SphereGeometry(radius, widthSegments, heightSegments, phiStart, phiLength, thetaStart, thetaLength), radius * 3);
var gridSample = [0, 0, 0], gridUv = [0, 0];
function gridMesh(rows, cols, sample, { wrapJ: wrapJ = false, flip: flip = false, uvFn: uvFn = null } = {}) {
  let mesh = emptyMesh(), stride = cols + 1, points = new Float32Array((rows + 1) * stride * 3);
  for (let row = 0; row <= rows; row++) for (let col = 0; col <= cols; col++) {
    sample(row, wrapJ && col === cols ? 0 : col, gridSample);
    let offset = (row * stride + col) * 3;
    points[offset] = gridSample[0], points[offset + 1] = gridSample[1], points[offset + 2] = gridSample[2];
  }
  let getPoint = (row, col, out) => {
    let offset = (row * stride + col) * 3;
    return out.set(points[offset], points[offset + 1], points[offset + 2]);
  }, tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), tangentU = new THREE.Vector3(), tangentV = new THREE.Vector3(), normal = new THREE.Vector3(), lengthV = 0, lengthU = new Float32Array(stride);
  for (let row = 0; row <= rows; row++) {
    for (let col = 0; col <= cols; col++) {
      let prevRow = Math.max(row - 1, 0), nextRow = Math.min(row + 1, rows), prevCol = col - 1, nextCol = col + 1;
      if (wrapJ ? (prevCol < 0 && (prevCol = cols - 1), nextCol > cols && (nextCol = 1)) : (prevCol = Math.max(prevCol, 0), nextCol = Math.min(nextCol, cols)), tangentU.subVectors(getPoint(nextRow, col, tmpA), getPoint(prevRow, col, tmpB)), tangentV.subVectors(getPoint(row, nextCol, tmpA), getPoint(row, prevCol, tmpB)), normal.crossVectors(tangentU, tangentV), normal.lengthSq() < 1e-16) {
        let safeRow = row === 0 ? 1 : row === rows ? rows - 1 : row;
        tangentU.subVectors(getPoint(Math.min(safeRow + 1, rows), col, tmpA), getPoint(Math.max(safeRow - 1, 0), col, tmpB)), tangentV.subVectors(getPoint(safeRow, nextCol, tmpA), getPoint(safeRow, prevCol, tmpB)), normal.crossVectors(tangentU, tangentV), normal.lengthSq() < 1e-16 && normal.set(0, 1, 0);
      }
      normal.normalize(), flip && normal.multiplyScalar(-1);
      let offset = (row * stride + col) * 3;
      mesh.p.push(points[offset], points[offset + 1], points[offset + 2]), mesh.n.push(normal.x, normal.y, normal.z), uvFn ? (uvFn(row, col, gridUv), mesh.uv.push(gridUv[0], gridUv[1])) : (col > 0 ? lengthU[col] = lengthU[col - 1] + getPoint(row, col, tmpA).distanceTo(getPoint(row, col - 1, tmpB)) : lengthU[0] = 0, mesh.uv.push(lengthU[col], lengthV));
    }
    row < rows && (lengthV += getPoint(row + 1, cols >> 1, tmpA).distanceTo(getPoint(row, cols >> 1, tmpB)));
  }
  for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
    let a0 = row * stride + col, a1 = a0 + stride, b0 = a0 + 1, b1 = a1 + 1;
    flip ? mesh.idx.push(a0, b0, a1, b0, b1, a1) : mesh.idx.push(a0, a1, b0, b0, a1, b1);
  }
  return mesh;
}
function loftMesh(path, profileAt, { closed: closed = false, capA: capA = true, capB: capB = true } = {}) {
  let mesh = emptyMesh(), pathCount = path.length, profiles = [], travelled = 0;
  for (let index = 0; index < pathCount; index++) {
    let node = path[index], profile = profileAt(index), profileCount = profile.length;
    index > 0 && (travelled += Math.hypot(node.p[0] - path[index - 1].p[0], node.p[1] - path[index - 1].p[1], node.p[2] - path[index - 1].p[2]));
    let perimeter = 0;
    for (let point = 0; point <= profileCount; point++) {
      let corner = profile[point % profileCount];
      if (point > 0) {
        let previous = profile[point - 1];
        perimeter += Math.hypot(corner[0] - previous[0], corner[1] - previous[1]);
      }
      mesh.p.push(node.p[0] + node.b[0] * corner[0] + node.n[0] * corner[1], node.p[1] + node.b[1] * corner[0] + node.n[1] * corner[1], node.p[2] + node.b[2] * corner[0] + node.n[2] * corner[1]);
      let nx = node.b[0] * corner[2] + node.n[0] * corner[3], ny = node.b[1] * corner[2] + node.n[1] * corner[3], nz = node.b[2] * corner[2] + node.n[2] * corner[3], length = Math.hypot(nx, ny, nz) || 1;
      mesh.n.push(nx / length, ny / length, nz / length), mesh.uv.push(travelled, perimeter);
    }
    profiles.push(profile);
  }
  let ringSize = profiles[0].length, stride = ringSize + 1, spans = closed ? pathCount : pathCount - 1;
  for (let index = 0; index < spans; index++) {
    let next = (index + 1) % pathCount;
    for (let profile = 0; profile < ringSize; profile++) {
      let a0 = index * stride + profile, a1 = next * stride + profile, b0 = a0 + 1, b1 = a1 + 1;
      mesh.idx.push(a0, b0, a1, b0, b1, a1);
    }
  }
  if (!closed) {
    let addCap = (index, side) => {
      let node = path[index], profile = profiles[index], base = mesh.p.length / 3, normal = [node.b[1] * node.n[2] - node.b[2] * node.n[1], node.b[2] * node.n[0] - node.b[0] * node.n[2], node.b[0] * node.n[1] - node.b[1] * node.n[0]], cx = 0, cy = 0;
      for (let point of profile) cx += point[0], cy += point[1];
      cx /= ringSize, cy /= ringSize;
      let addPoint = (px, py) => {
        mesh.p.push(node.p[0] + node.b[0] * px + node.n[0] * py, node.p[1] + node.b[1] * px + node.n[1] * py, node.p[2] + node.b[2] * px + node.n[2] * py), mesh.n.push(normal[0] * side, normal[1] * side, normal[2] * side), mesh.uv.push(px, py);
      };
      addPoint(cx, cy);
      for (let point of profile) addPoint(point[0], point[1]);
      for (let point = 0; point < ringSize; point++) {
        let first = base + 1 + point, second = base + 1 + (point + 1) % ringSize;
        side > 0 ? mesh.idx.push(base, first, second) : mesh.idx.push(base, second, first);
      }
    };
    capA && addCap(0, -1), capB && addCap(pathCount - 1, 1);
  }
  return mesh;
}
function roundRectProfile(xMin, xMax, yMin, yMax, radius, segments = 2) {
  radius = Math.min(radius, (xMax - xMin) * 0.49, (yMax - yMin) * 0.49);
  let points = [], addCorner = (cx, cy, start) => {
    for (let step = 0; step <= segments; step++) {
      let angle = start + Math.PI / 2 * (step / segments), cos = Math.cos(angle), sin = Math.sin(angle);
      points.push([cx + cos * radius, cy + sin * radius, cos, sin]);
    }
  };
  return addCorner(xMax - radius, yMax - radius, 0), addCorner(xMin + radius, yMax - radius, Math.PI / 2), addCorner(xMin + radius, yMin + radius, Math.PI), addCorner(xMax - radius, yMin + radius, Math.PI * 1.5), points;
}
function circleProfile(radius, segments = 6, centerX = 0, centerY = 0, scaleX = 1) {
  let points = [];
  for (let index = 0; index < segments; index++) {
    let angle = TWO_PI * index / segments, cos = Math.cos(angle), sin = Math.sin(angle);
    points.push([centerX + cos * radius * scaleX, centerY + sin * radius, cos, sin]);
  }
  return points;
}
function tubeMesh(points, radius, sides = 6, capped = true) {
  let path = [], count = points.length, tangent = new THREE.Vector3(), side = new THREE.Vector3(), normal = new THREE.Vector3(), reference = new THREE.Vector3(0, 1, 0);
  for (let index = 0; index < count; index++) {
    let prev = points[Math.max(index - 1, 0)], next = points[Math.min(index + 1, count - 1)];
    tangent.set(next[0] - prev[0], next[1] - prev[1], next[2] - prev[2]).normalize(), index === 0 ? (Math.abs(tangent.y) > 0.9 && reference.set(1, 0, 0), side.crossVectors(tangent, reference).normalize()) : side.addScaledVector(tangent, -side.dot(tangent)).normalize(), normal.crossVectors(tangent, side), path.push({ p: points[index], b: [side.x, side.y, side.z], n: [normal.x, normal.y, normal.z] });
  }
  let radiusAt = typeof radius == "function" ? radius : () => radius;
  return loftMesh(path, (index) => circleProfile(radiusAt(index / (count - 1)), sides), { capA: capped, capB: capped });
}
function makeSplineTable(rows) {
  let count = rows.length, width = rows[0].length;
  return (at, out) => {
    let segment = 0;
    for (; segment < count - 2 && at > rows[segment + 1][0]; ) segment++;
    let row0 = rows[Math.max(segment - 1, 0)], row1 = rows[segment], row2 = rows[segment + 1], row3 = rows[Math.min(segment + 2, count - 1)], span = row2[0] - row1[0], t = Math.min(Math.max((at - row1[0]) / span, 0), 1), t2 = t * t, t3 = t2 * t;
    for (let column = 1; column < width; column++) {
      let slope0 = segment > 0 ? (row2[column] - row0[column]) / (row2[0] - row0[0]) * span : row2[column] - row1[column], slope1 = segment < count - 2 ? (row3[column] - row1[column]) / (row3[0] - row1[0]) * span : row2[column] - row1[column];
      out[column - 1] = (2 * t3 - 3 * t2 + 1) * row1[column] + (t3 - 2 * t2 + t) * slope0 + (-2 * t3 + 3 * t2) * row2[column] + (t3 - t2) * slope1;
    }
    return out;
  };
}
function superellipseRadius(cos, sin, halfWidth, frontDepth, backDepth, exponent = 2.2) {
  let depth = sin >= 0 ? frontDepth : backDepth;
  return Math.pow(Math.pow(Math.abs(cos) / halfWidth, exponent) + Math.pow(Math.abs(sin) / depth, exponent), -1 / exponent);
}
var MeshBuilder = class {
  constructor() {
    this.p = [], this.n = [], this.uv = [], this.col = [], this.aux = [], this.aux2 = [], this.si = [], this.sw = [], this.idx = [], this.fp = [];
  }
  get count() {
    return this.p.length / 3;
  }
  add(mesh, { color: color = 8421504, rough: rough = 0.85, metal: metal = 0, glow: glow = 0, nrm: normalStrength = 1, camo: camo = 0, surf: surface = 1, bone: boneIndex = 0, weights: weights = null, m: matrix = null, ao: ao = 1, mottle: mottle = 0.14, fp: fpFlag = 0 } = {}) {
    let original = matrix ? mesh.p.slice() : mesh.p;
    matrix && applyMeshMatrix(mesh, matrix);
    let base = this.count, vertexCount = mesh.p.length / 3, skin = [0, 1, 0, 0], flatColor = typeof color == "number";
    flatColor && vertexColor.setHex(color);
    for (let index = 0; index < vertexCount; index++) {
      let px = original[index * 3], py = original[index * 3 + 1], pz = original[index * 3 + 2];
      this.p.push(mesh.p[index * 3], mesh.p[index * 3 + 1], mesh.p[index * 3 + 2]), this.n.push(mesh.n[index * 3], mesh.n[index * 3 + 1], mesh.n[index * 3 + 2]), this.uv.push(mesh.uv[index * 2] || 0, mesh.uv[index * 2 + 1] || 0), flatColor || vertexColor.setHex(color(px, py, pz, index));
      let ox = mesh.p[index * 3], oy = mesh.p[index * 3 + 1], oz = mesh.p[index * 3 + 2], shade = glow > 0 ? 1 : 1 + mottle * (wearNoise.fbm(ox * 19 + oz * 11 + 3.1, oy * 19 - oz * 13 + 7.7, 3) - 0.5) * 2;
      this.col.push(vertexColor.r * shade, vertexColor.g * shade, vertexColor.b * shade), this.aux.push(glow, Math.min(1, rough * (glow > 0 ? 1 : 1.04 - 0.5 * (shade - 1))), metal, typeof ao == "function" ? ao(px, py, pz, index) : ao), this.aux2.push(normalStrength, camo, surface), this.fp.push(fpFlag), weights ? (skin[0] = 0, skin[1] = 1, skin[2] = 0, skin[3] = 0, weights(px, py, pz, skin, index), this.si.push(skin[0], skin[2], 0, 0), this.sw.push(skin[1], skin[3], 0, 0)) : (this.si.push(boneIndex, 0, 0, 0), this.sw.push(1, 0, 0, 0));
    }
    for (let index = 0; index < mesh.idx.length; index++) this.idx.push(mesh.idx[index] + base);
    return this;
  }
  bakeAO({ cell: cell = 0.016, strength: strength = 1.25 } = {}) {
    let positions = this.p, normals = this.n, vertexCount = this.count, minX = 1e9, minY = 1e9, minZ = 1e9, maxX = -1e9, maxY = -1e9, maxZ = -1e9;
    for (let index = 0; index < positions.length; index += 3) minX = Math.min(minX, positions[index]), maxX = Math.max(maxX, positions[index]), minY = Math.min(minY, positions[index + 1]), maxY = Math.max(maxY, positions[index + 1]), minZ = Math.min(minZ, positions[index + 2]), maxZ = Math.max(maxZ, positions[index + 2]);
    let padding = 0.1;
    minX -= padding, minY -= padding, minZ -= padding;
    let sizeX = Math.ceil((maxX + padding - minX) / cell), sizeY = Math.ceil((maxY + padding - minY) / cell), sizeZ = Math.ceil((maxZ + padding - minZ) / cell), density = new Float32Array(sizeX * sizeY * sizeZ), swapBuffer = new Float32Array(sizeX * sizeY * sizeZ), splat = (px, py, pz, amount) => {
      let ix = Math.floor((px - minX) / cell), iy = Math.floor((py - minY) / cell), iz = Math.floor((pz - minZ) / cell);
      ix >= 0 && iy >= 0 && iz >= 0 && ix < sizeX && iy < sizeY && iz < sizeZ && (density[(iz * sizeY + iy) * sizeX + ix] += amount);
    }, indices = this.idx, cellArea = cell * cell;
    for (let index = 0; index < indices.length; index += 3) {
      let i0 = indices[index] * 3, i1 = indices[index + 1] * 3, i2 = indices[index + 2] * 3, e1x = positions[i1] - positions[i0], e1y = positions[i1 + 1] - positions[i0 + 1], e1z = positions[i1 + 2] - positions[i0 + 2], e2x = positions[i2] - positions[i0], e2y = positions[i2 + 1] - positions[i0 + 1], e2z = positions[i2 + 2] - positions[i0 + 2], area = 0.5 * Math.hypot(e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x), steps = Math.max(1, Math.min(6, Math.ceil(Math.sqrt(area / cellArea) * 1.5))), weight = area / cellArea / (steps * (steps + 1) / 2);
      for (let row = 0; row < steps; row++) for (let col = 0; col < steps - row; col++) {
        let s = (row + 0.33) / steps, t = (col + 0.33) / steps;
        splat(positions[i0] + e1x * s + e2x * t, positions[i0 + 1] + e1y * s + e2y * t, positions[i0 + 2] + e1z * s + e2z * t, weight);
      }
    }
    for (let index = 0; index < density.length; index++) density[index] = Math.min(density[index], 1.5);
    let blurAxis = (source, target, step, size, unused) => {
      for (let index = 0; index < source.length; index++) {
        let cursor = Math.floor(index / step) % size, before = cursor > 0 ? source[index - step] : 0, after = cursor < size - 1 ? source[index + step] : 0;
        target[index] = (before + 2 * source[index] + after) * 0.25;
      }
    };
    for (let source = 0; source < 2; source++) {
      blurAxis(density, swapBuffer, 1, sizeX), blurAxis(swapBuffer, density, sizeX, sizeY), blurAxis(density, swapBuffer, sizeX * sizeY, sizeZ);
      let previous = density;
      density = swapBuffer, swapBuffer = previous;
    }
    let sample = (px, py, pz) => {
      let gx = (px - minX) / cell - 0.5, gy = (py - minY) / cell - 0.5, gz = (pz - minZ) / cell - 0.5, ix = Math.floor(gx), iy = Math.floor(gy), iz = Math.floor(gz);
      if (ix < 0 || iy < 0 || iz < 0 || ix >= sizeX - 1 || iy >= sizeY - 1 || iz >= sizeZ - 1) return 0;
      let fx = gx - ix, fy = gy - iy, fz = gz - iz, base = (iz * sizeY + iy) * sizeX + ix, sliceStride = sizeX * sizeY, d00 = density[base] * (1 - fx) + density[base + 1] * fx, d10 = density[base + sizeX] * (1 - fx) + density[base + sizeX + 1] * fx, d01 = density[base + sliceStride] * (1 - fx) + density[base + sliceStride + 1] * fx, d11 = density[base + sliceStride + sizeX] * (1 - fx) + density[base + sliceStride + sizeX + 1] * fx;
      return (d00 * (1 - fy) + d10 * fy) * (1 - fz) + (d01 * (1 - fy) + d11 * fy) * fz;
    };
    for (let index = 0; index < vertexCount; index++) {
      let px = positions[index * 3], py = positions[index * 3 + 1], pz = positions[index * 3 + 2], nx = normals[index * 3], ny = normals[index * 3 + 1], nz = normals[index * 3 + 2], occlusion = 0;
      occlusion += sample(px + nx * 0.03, py + ny * 0.03, pz + nz * 0.03) * 1, occlusion += sample(px + nx * 0.055, py + ny * 0.055, pz + nz * 0.055) * 0.8, occlusion += sample(px + nx * 0.09, py + ny * 0.09, pz + nz * 0.09) * 0.6, occlusion += sample(px + nx * 0.05, py + ny * 0.05 + 0.04, pz + nz * 0.05) * 0.5;
      let factor = Math.max(0.3, 1 - Math.max(occlusion - 0.1, 0) * strength);
      this.aux[index * 4 + 3] *= factor;
    }
    return this;
  }
  build() {
    let t = new THREE.BufferGeometry();
    return t.setAttribute("position", new THREE.Float32BufferAttribute(this.p, 3)), t.setAttribute("normal", new THREE.Float32BufferAttribute(this.n, 3)), t.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2)), t.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3)), t.setAttribute("aux", new THREE.Float32BufferAttribute(this.aux, 4)), t.setAttribute("aux2", new THREE.Float32BufferAttribute(this.aux2, 3)), t.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(this.si, 4)), t.setAttribute("skinWeight", new THREE.Float32BufferAttribute(this.sw, 4)), t.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1)), t.computeBoundingSphere(), t.computeBoundingBox(), t.userData.fp = Uint8Array.from(this.fp), t;
  }
};
var JOINT = { head: 0, neck: 1, chest: 2, pelvis: 3, lShoulder: 4, lElbow: 5, lHand: 6, rShoulder: 7, rElbow: 8, rHand: 9, lHip: 10, lKnee: 11, lFoot: 12, rHip: 13, rKnee: 14, rFoot: 15 }, J = JOINT, SPINE_LENGTH = 0.34, CHEST_TO_NECK = 0.2, NECK_TO_HEAD = 0.14, SHOULDER_X = 0.19, CHEST_DEPTH = 0.14, HIP_X = 0.095, HIP_JOINT_DEPTH = 0.05, UPPER_ARM = 0.3, FOREARM = 0.31, CUFF_DISTANCE = 0.255, THIGH = 0.44, SHIN = 0.42, LEG_LENGTH = THIGH + SHIN, ANKLE_HEIGHT = 0.095, HEEL_BACK = 0.058, BALL_FORWARD = 0.125;
var REST_POSE = [[0, 1.685, 0], [0, 1.545, 0], [0, 1.345, 0], [0, 1.005, 0], [-SHOULDER_X, 1.485, 0], [-0.21, 1.1857, 0], [-0.22, 0.8759, 0], [SHOULDER_X, 1.485, 0], [0.21, 1.1857, 0], [0.22, 0.8759, 0], [-HIP_X, 0.955, 0], [-0.1, 0.515, 0], [-0.1, 0.095, 0], [HIP_X, 0.955, 0], [0.1, 0.515, 0], [0.1, 0.095, 0]], SQRT_HALF = Math.SQRT1_2, BIND_POSE = [[0, 1.685, 0], [0, 1.545, 0], [0, 1.345, 0], [0, 1.005, 0], [-SHOULDER_X, 1.485, 0], [-SHOULDER_X - UPPER_ARM * SQRT_HALF, 1.485 - UPPER_ARM * SQRT_HALF, 0], [-SHOULDER_X - (UPPER_ARM + FOREARM) * SQRT_HALF, 1.485 - (UPPER_ARM + FOREARM) * SQRT_HALF, 0], [SHOULDER_X, 1.485, 0], [SHOULDER_X + UPPER_ARM * SQRT_HALF, 1.485 - UPPER_ARM * SQRT_HALF, 0], [SHOULDER_X + (UPPER_ARM + FOREARM) * SQRT_HALF, 1.485 - (UPPER_ARM + FOREARM) * SQRT_HALF, 0], [-HIP_X, 0.955, 0], [-HIP_X, 0.515, 0], [-HIP_X, 0.095, 0], [HIP_X, 0.955, 0], [HIP_X, 0.515, 0], [HIP_X, 0.095, 0]], restDistance = (from, to) => Math.hypot(REST_POSE[from][0] - REST_POSE[to][0], REST_POSE[from][1] - REST_POSE[to][1], REST_POSE[from][2] - REST_POSE[to][2]), RAGDOLL_LINKS = [[J.pelvis, J.chest, SPINE_LENGTH], [J.chest, J.neck, CHEST_TO_NECK], [J.neck, J.head, NECK_TO_HEAD], [J.lShoulder, J.lElbow, UPPER_ARM], [J.lElbow, J.lHand, FOREARM], [J.rShoulder, J.rElbow, UPPER_ARM], [J.rElbow, J.rHand, FOREARM], [J.lHip, J.lKnee, THIGH], [J.lKnee, J.lFoot, SHIN], [J.rHip, J.rKnee, THIGH], [J.rKnee, J.rFoot, SHIN], ...[[J.chest, J.lShoulder], [J.chest, J.rShoulder], [J.neck, J.lShoulder], [J.neck, J.rShoulder], [J.lShoulder, J.rShoulder], [J.pelvis, J.lHip], [J.pelvis, J.rHip], [J.lHip, J.rHip], [J.lShoulder, J.pelvis], [J.rShoulder, J.pelvis], [J.lHip, J.chest], [J.rHip, J.chest], [J.head, J.chest], [J.lShoulder, J.rHip], [J.rShoulder, J.lHip]].map(([from, to]) => [from, to, restDistance(from, to)])], JOINT_RADII = new Float32Array([0.12, 0.07, 0.16, 0.15, 0.08, 0.06, 0.055, 0.08, 0.06, 0.055, 0.1, 0.07, 0.07, 0.1, 0.07, 0.07]), BONE = { pelvis: 0, spine: 1, chest: 2, neck: 3, head: 4, shH: 5, uarm0: 6, uarm: 7, elbH: 8, farm: 9, farmTw: 10, hand: 11, hipH: 19, thigh0: 20, thigh: 21, kneeH: 22, shin: 23, foot: 24, toe: 25, mag: 33 }, ARM_STRIDE = 7, LEG_STRIDE = 7, BONE_COUNT = 34, Vector3 = THREE.Vector3, newVector = () => new Vector3(), UP_AXIS = new Vector3(0, 1, 0), pelvisPos = newVector(), chestPos = newVector(), neckPos = newVector(), headPos = newVector(), hipAxis = newVector(), spineAxis = newVector(), hipFront = newVector(), shoulderAxis = newVector(), chestUp = newVector(), chestFront = newVector(), waistSide = newVector(), waistFront = newVector(), neckSide = newVector(), neckUp = newVector(), neckFront = newVector(), headSide = newVector(), headUpDir = newVector(), headBack = newVector(), jointA = newVector(), jointB = newVector(), jointC = newVector(), upperDir = newVector(), lowerDir = newVector(), restDir = newVector(), restSide = newVector(), upperSide = newVector(), upperFront = newVector(), twistSide = newVector(), twistFront = newVector(), lowerSide = newVector(), lowerFront = newVector(), bendAxis = newVector(), halfDir = newVector(), tmpAxis = newVector(), tmpAxisB = newVector(), rolledFront = newVector(), flipAxis = newVector(), stretchDir = newVector(), axisX = newVector(), axisY = newVector(), axisZ = newVector(), originPos = newVector(), tmpRotation = new THREE.Quaternion(), rotationSpare = new THREE.Quaternion(), tmpBasis = new THREE.Matrix4();
function readJoint(joints, index, out) {
  let offset = index * 3;
  return out.set(joints[offset], joints[offset + 1], joints[offset + 2]);
}
function safeNormalize(vector, fallback) {
  let lengthSq = vector.lengthSq();
  return lengthSq < 1e-12 ? vector.copy(fallback) : vector.multiplyScalar(1 / Math.sqrt(lengthSq));
}
function orthonormalize(vector, axis, fallback) {
  return vector.addScaledVector(axis, -vector.dot(axis)), vector.lengthSq() < 1e-6 && (vector.copy(fallback).addScaledVector(axis, -fallback.dot(axis)), vector.lengthSq() < 1e-6 && (vector.set(1, 0, 0).addScaledVector(axis, -axis.x), vector.lengthSq() < 1e-6 && vector.set(0, 0, 1).addScaledVector(axis, -axis.z))), vector.normalize();
}
function setBasis(matrix, axisX, axisY, axisZ, origin) {
  let m = matrix.elements;
  m[0] = axisX.x, m[1] = axisX.y, m[2] = axisX.z, m[3] = 0, m[4] = axisY.x, m[5] = axisY.y, m[6] = axisY.z, m[7] = 0, m[8] = axisZ.x, m[9] = axisZ.y, m[10] = axisZ.z, m[11] = 0, m[12] = origin.x, m[13] = origin.y, m[14] = origin.z, m[15] = 1;
}
function swingVector(from, to, vector, out) {
  let dot = from.dot(to);
  if (dot < -0.9995) {
    flipAxis.set(from.y, -from.x, 0), flipAxis.lengthSq() < 1e-6 && flipAxis.set(0, from.z, -from.y), flipAxis.normalize();
    let twice = 2 * flipAxis.dot(vector);
    return out.set(flipAxis.x * twice - vector.x, flipAxis.y * twice - vector.y, flipAxis.z * twice - vector.z);
  }
  let cx = from.y * to.z - from.z * to.y, cy = from.z * to.x - from.x * to.z, cz = from.x * to.y - from.y * to.x, scale = (cx * vector.x + cy * vector.y + cz * vector.z) / (1 + dot), rx = vector.x * dot + (cy * vector.z - cz * vector.y) + cx * scale, ry = vector.y * dot + (cz * vector.x - cx * vector.z) + cy * scale, rz = vector.z * dot + (cx * vector.y - cy * vector.x) + cz * scale;
  return out.set(rx, ry, rz);
}
function foldAngle(angle, limit) {
  let magnitude = Math.abs(angle);
  return magnitude <= limit ? angle : Math.sign(angle) * limit * (Math.PI - magnitude) / (Math.PI - limit);
}
var smoothRamp = (edge0, edge1, x) => {
  let ratio = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return ratio * ratio * (3 - 2 * ratio);
};
function setStretchBasis(matrix, axisX, axisY, axisZ, origin, stretchAxis, scale) {
  let m = matrix.elements, extra = scale - 1, along = stretchAxis.dot(axisX) * extra;
  m[0] = axisX.x + stretchAxis.x * along, m[1] = axisX.y + stretchAxis.y * along, m[2] = axisX.z + stretchAxis.z * along, m[3] = 0, along = stretchAxis.dot(axisY) * extra, m[4] = axisY.x + stretchAxis.x * along, m[5] = axisY.y + stretchAxis.y * along, m[6] = axisY.z + stretchAxis.z * along, m[7] = 0, along = stretchAxis.dot(axisZ) * extra, m[8] = axisZ.x + stretchAxis.x * along, m[9] = axisZ.y + stretchAxis.y * along, m[10] = axisZ.z + stretchAxis.z * along, m[11] = 0, m[12] = origin.x, m[13] = origin.y, m[14] = origin.z, m[15] = 1;
}
function solveLimbBones(joints, rootIndex, midIndex, endIndex, isLeg, twistLimit, matrices, base) {
  readJoint(joints, rootIndex, jointA), readJoint(joints, midIndex, jointB), readJoint(joints, endIndex, jointC), safeNormalize(upperDir.subVectors(jointB, jointA), restDir), safeNormalize(lowerDir.subVectors(jointC, jointB), upperDir), safeNormalize(halfDir.addVectors(restDir, upperDir), upperDir), swingVector(restDir, halfDir, restSide, axisX), orthonormalize(axisX, halfDir, restSide), axisZ.crossVectors(axisX, halfDir);
  let cosHalf = Math.max(restDir.dot(halfDir), 0.8);
  stretchDir.subVectors(upperDir, restDir), stretchDir.lengthSq() > 1e-8 ? (stretchDir.normalize(), setStretchBasis(matrices[base], axisX, halfDir, axisZ, jointA, stretchDir, 1 / cosHalf)) : setBasis(matrices[base], axisX, halfDir, axisZ, jointA), swingVector(restDir, upperDir, restSide, upperSide), orthonormalize(upperSide, upperDir, restSide), upperFront.crossVectors(upperSide, upperDir), setBasis(matrices[base + 1], upperSide, upperDir, upperFront, jointA), isLeg ? bendAxis.crossVectors(lowerDir, upperDir) : bendAxis.crossVectors(upperDir, lowerDir);
  let bend = bendAxis.length(), twist = 0;
  bend > 1e-4 && (bendAxis.multiplyScalar(1 / bend), twist = foldAngle(Math.atan2(tmpAxis.crossVectors(upperSide, bendAxis).dot(upperDir), upperSide.dot(bendAxis)), twistLimit) * smoothRamp(0.02, 0.2, bend));
  let cos = Math.cos(twist), sin = Math.sin(twist);
  tmpAxis.crossVectors(upperDir, upperSide), twistSide.copy(upperSide).multiplyScalar(cos).addScaledVector(tmpAxis, sin), twistFront.crossVectors(twistSide, upperDir), setBasis(matrices[base + 2], twistSide, upperDir, twistFront, jointA), swingVector(upperDir, lowerDir, twistSide, lowerSide), orthonormalize(lowerSide, lowerDir, twistSide), lowerFront.crossVectors(lowerSide, lowerDir), safeNormalize(halfDir.addVectors(upperDir, lowerDir), upperDir), swingVector(upperDir, halfDir, twistSide, axisX), orthonormalize(axisX, halfDir, twistSide), axisZ.crossVectors(axisX, halfDir);
  let cosHalfLower = Math.max(upperDir.dot(halfDir), 0.64);
  setStretchBasis(matrices[base + 3], axisX, halfDir, axisZ, jointB, axisZ, 1 / cosHalfLower), setBasis(matrices[base + 4], lowerSide, lowerDir, lowerFront, jointB);
}
function poseSkeleton(joints, aim, matrices) {
  readJoint(joints, J.pelvis, pelvisPos), readJoint(joints, J.chest, chestPos), readJoint(joints, J.neck, neckPos), readJoint(joints, J.head, headPos), safeNormalize(chestUp.subVectors(neckPos, chestPos), UP_AXIS), readJoint(joints, J.lShoulder, jointA), readJoint(joints, J.rShoulder, jointB), orthonormalize(shoulderAxis.subVectors(jointB, jointA), chestUp, tmpAxis.set(1, 0, 0)), chestFront.crossVectors(shoulderAxis, chestUp), safeNormalize(spineAxis.subVectors(chestPos, pelvisPos), chestUp), readJoint(joints, J.lHip, jointA), readJoint(joints, J.rHip, jointB), orthonormalize(hipAxis.subVectors(jointB, jointA), spineAxis, shoulderAxis), hipFront.crossVectors(hipAxis, spineAxis), setBasis(matrices[BONE.pelvis], hipAxis, spineAxis, hipFront, pelvisPos), tmpAxis.copy(shoulderAxis).addScaledVector(spineAxis, -shoulderAxis.dot(spineAxis));
  let sideLength = tmpAxis.length(), waistTwist = 0;
  sideLength > 1e-4 && (waistTwist = foldAngle(Math.atan2(tmpAxisB.crossVectors(hipAxis, tmpAxis).dot(spineAxis), hipAxis.dot(tmpAxis)), 2) * 0.5 * smoothRamp(0.05, 0.4, sideLength)), tmpAxisB.crossVectors(spineAxis, hipAxis), waistSide.copy(hipAxis).multiplyScalar(Math.cos(waistTwist)).addScaledVector(tmpAxisB, Math.sin(waistTwist)), waistFront.crossVectors(waistSide, spineAxis), setBasis(matrices[BONE.spine], waistSide, spineAxis, waistFront, pelvisPos), setBasis(matrices[BONE.chest], shoulderAxis, chestUp, chestFront, chestPos), safeNormalize(neckUp.subVectors(headPos, neckPos), chestUp), neckUp.add(chestUp), safeNormalize(neckUp, chestUp), orthonormalize(neckSide.copy(shoulderAxis), neckUp, shoulderAxis), neckFront.crossVectors(neckSide, neckUp), setBasis(matrices[BONE.neck], neckSide, neckUp, neckFront, neckPos), aim && aim.headFwd ? (headBack.copy(aim.headFwd).multiplyScalar(-1), headUpDir.copy(aim.headUp), orthonormalize(headUpDir, headBack, neckUp), headSide.crossVectors(headUpDir, headBack), setBasis(matrices[BONE.head], headSide, headUpDir, headBack, headPos)) : setBasis(matrices[BONE.head], neckSide, neckUp, neckFront, headPos);
  for (let side = 0; side < 2; side++) {
    let sign = side ? 1 : -1, base = BONE.shH + side * ARM_STRIDE;
    restDir.copy(shoulderAxis).multiplyScalar(sign * SQRT_HALF).addScaledVector(chestUp, -SQRT_HALF), restSide.copy(shoulderAxis).multiplyScalar(SQRT_HALF).addScaledVector(chestUp, sign * SQRT_HALF), solveLimbBones(joints, side ? J.rShoulder : J.lShoulder, side ? J.rElbow : J.lElbow, side ? J.rHand : J.lHand, false, 2.3, matrices, base), axisX.copy(lowerFront).multiplyScalar(sign), axisZ.copy(lowerSide).multiplyScalar(-sign), originPos.copy(jointC);
    let weight = aim ? aim.handW[side] : 0;
    weight > 1e-3 ? (tmpBasis.makeBasis(axisX, lowerDir, axisZ), tmpRotation.setFromRotationMatrix(tmpBasis), tmpRotation.slerp(aim.handQ[side], weight), axisX.set(1, 0, 0).applyQuaternion(tmpRotation), axisY.set(0, 1, 0).applyQuaternion(tmpRotation), axisZ.set(0, 0, 1).applyQuaternion(tmpRotation), originPos.lerp(aim.handP[side], weight), setBasis(matrices[base + 6], axisX, axisY, axisZ, originPos)) : setBasis(matrices[base + 6], axisX, lowerDir, axisZ, originPos), tmpAxis.copy(axisX).multiplyScalar(sign), tmpAxis.addScaledVector(lowerDir, -tmpAxis.dot(lowerDir));
    let twistLength = tmpAxis.length(), twist = 0;
    twistLength > 0.05 && (twist = foldAngle(Math.atan2(tmpAxisB.crossVectors(lowerFront, tmpAxis).dot(lowerDir), lowerFront.dot(tmpAxis)), 2) * 0.55 * smoothRamp(0.05, 0.4, twistLength));
    let cos = Math.cos(twist), sin = Math.sin(twist);
    tmpAxisB.crossVectors(lowerDir, lowerSide), axisX.copy(lowerSide).multiplyScalar(cos).addScaledVector(tmpAxisB, sin), axisZ.crossVectors(axisX, lowerDir), setBasis(matrices[base + 5], axisX, lowerDir, axisZ, jointB);
  }
  for (let side = 0; side < 2; side++) {
    let sign = BONE.hipH + side * LEG_STRIDE;
    restDir.copy(spineAxis).multiplyScalar(-1), restSide.copy(hipAxis), solveLimbBones(joints, side ? J.rHip : J.lHip, side ? J.rKnee : J.lKnee, side ? J.rFoot : J.lFoot, true, 1.75, matrices, sign);
    let toeCos = 0.94, toeSin = 0.342;
    tmpAxis.copy(lowerFront).multiplyScalar(toeCos).addScaledVector(lowerDir, toeSin), tmpAxisB.copy(lowerDir).multiplyScalar(-toeCos).addScaledVector(lowerFront, toeSin);
    let toeBend = 0;
    if (aim && aim.footW > 1e-3) {
      let weight = aim.footW;
      tmpAxis.lerp(aim.footF[side], weight), tmpAxisB.lerp(aim.footU[side], weight), safeNormalize(tmpAxisB, UP_AXIS), toeBend = aim.toeBend[side] * weight;
    }
    if (orthonormalize(tmpAxis, tmpAxisB, lowerFront), axisZ.copy(tmpAxis).multiplyScalar(-1), axisX.crossVectors(tmpAxisB, axisZ), setBasis(matrices[sign + 5], axisX, tmpAxisB, axisZ, jointC), originPos.copy(jointC).addScaledVector(tmpAxis, BALL_FORWARD).addScaledVector(tmpAxisB, -ANKLE_HEIGHT + 0.03), toeBend !== 0) {
      let cos = Math.cos(toeBend), sin = Math.sin(toeBend);
      rolledFront.copy(tmpAxis).multiplyScalar(cos).addScaledVector(tmpAxisB, sin), tmpAxisB.multiplyScalar(cos).addScaledVector(tmpAxis, -sin), axisZ.copy(rolledFront).multiplyScalar(-1);
    }
    setBasis(matrices[sign + 6], axisX, tmpAxisB, axisZ, originPos);
  }
  return aim && aim.magM ? matrices[BONE.mag].copy(aim.magM) : matrices[BONE.mag].makeScale(0, 0, 0).setPosition(chestPos), matrices;
}
function bindMatrices() {
  let joints = new Float32Array(48);
  for (let index = 0; index < 16; index++) joints[index * 3] = BIND_POSE[index][0], joints[index * 3 + 1] = BIND_POSE[index][1], joints[index * 3 + 2] = BIND_POSE[index][2];
  let matrices = [];
  for (let index = 0; index < BONE_COUNT; index++) matrices.push(new THREE.Matrix4());
  poseSkeleton(joints, null, matrices);
  for (let index = 0; index < 2; index++) {
    let base = BONE.hipH + index * LEG_STRIDE, foot = BIND_POSE[index ? J.rFoot : J.lFoot];
    matrices[base + 5].makeTranslation(foot[0], foot[1], foot[2]), matrices[base + 6].makeTranslation(foot[0], foot[1] - ANKLE_HEIGHT + 0.03, foot[2] - BALL_FORWARD);
  }
  return matrices[BONE.mag].identity(), matrices;
}
var TAU2 = Math.PI * 2, clampNum = (value, min, max) => value < min ? min : value > max ? max : value, smoothEdge = (edge0, edge1, x) => {
  let s = clampNum((x - edge0) / (edge1 - edge0), 0, 1);
  return s * s * (3 - 2 * s);
}, gaussian = (x, sigma) => Math.exp(-(x * x) / (sigma * sigma)), clothNoise = createValueNoise(4107), CAMO_SCHEMES = [
  { camoA: 0xcfd5da, camoB: 0x8d9aa5, camoC: 0xe3e7ea, camoD: 0x5d7280, shirt: 0xd4d9dd, gaiter: 0x3b4d59, mask: 0x1b242c, gear: 0x2c3e4a, gearLt: 0x455c6b, gearDk: 0x19232b, web: 0x3d515e, helmet: 0xdce2e6, hard: 0x1a222a, boot: 0x262c32, sole: 0x0d1014, glove: 0x242c34, knuckle: 0x435360, metal: 0x62707a, pad: 0x2c3c48, mag: 0x1c242b, lens: 0x35e0ff, glow: 0x35e0ff, glowK: 4.2, dust: 0x8f8a80 },
  { camoA: 0xb97e2e, camoB: 0x7a5320, camoC: 0xd1983e, camoD: 0x4e463c, shirt: 0xb57729, gaiter: 0x453d34, mask: 0x1e1c1a, gear: 0x383632, gearLt: 0x545048, gearDk: 0x1c1b18, web: 0x4a453c, helmet: 0xd69d2c, hard: 0x1d1c1a, boot: 0x332b22, sole: 0x0e0d0c, glove: 0x2e2923, knuckle: 0x4c443a, metal: 0x686258, pad: 0x36322c, mag: 0x22201d, lens: 0xffaa2b, glow: 0xffaa2b, glowK: 4.5, dust: 0x928572 },
  { camoA: 0x2b313b, camoB: 0x1b2028, camoC: 0x3a424f, camoD: 0x232830, shirt: 0x242932, gaiter: 0x2d323c, mask: 0x12151a, gear: 0x1e222a, gearLt: 0x323844, gearDk: 0x111419, web: 0x2a2f3a, helmet: 0x222730, hard: 0x101318, boot: 0x191c22, sole: 0x0a0b0e, glove: 0x1a1e24, knuckle: 0x2e3440, metal: 0x48505c, pad: 0x1f242d, mag: 0x15181f, lens: 0xff4d2a, glow: 0xff4d2a, glowK: 5.2, dust: 0x7c7872 },
], PELVIS_SECTIONS = [[0.834, 4e-3, 4e-3, 5e-3, 4e-3, 2], [0.842, 4e-3, 0.046, 0.054, 0.044, 2], [0.87, 4e-3, 0.098, 0.09, 0.072, 2.1], [0.905, 4e-3, 0.15, 0.118, 0.094, 2.2], [0.94, 4e-3, 0.174, 0.128, 0.106, 2.3], [0.99, 2e-3, 0.171, 0.12, 0.11, 2.3], [1.045, 0, 0.16, 0.106, 0.11, 2.3], [1.09, 0, 0.154, 0.1, 0.108, 2.3]], TORSO_SECTIONS = [[1.05, 0, 0.153, 0.099, 0.107, 2.3], [1.13, 0, 0.15, 0.1, 0.108, 2.3], [1.21, 2e-3, 0.157, 0.108, 0.114, 2.4], [1.29, 4e-3, 0.167, 0.116, 0.124, 2.5], [1.37, 6e-3, 0.173, 0.12, 0.128, 2.5], [1.43, 8e-3, 0.176, 0.118, 0.12, 2.4], [1.48, 0.01, 0.168, 0.108, 0.098, 2.3], [1.515, 0.01, 0.12, 0.094, 0.078, 2.2], [1.545, 8e-3, 0.074, 0.074, 0.064, 2], [1.57, 6e-3, 0.06, 0.062, 0.058, 2]], HEAD_SECTIONS = [[1.56, 4e-3, 0.056, 0.06, 0.056, 2], [1.59, -4e-3, 0.06, 0.062, 0.07, 2], [1.606, -8e-3, 0.064, 0.066, 0.09, 2.1], [1.626, -0.01, 0.07, 0.074, 0.098, 2.2], [1.65, -0.01, 0.075, 0.084, 0.101, 2.2], [1.676, -0.01, 0.078, 0.094, 0.1, 2.2], [1.705, -0.01, 0.079, 0.1, 0.099, 2.2], [1.74, -8e-3, 0.078, 0.101, 0.098, 2.1], [1.775, -6e-3, 0.068, 0.092, 0.084, 2], [1.798, -4e-3, 0.044, 0.06, 0.054, 2], [1.808, -4e-3, 4e-3, 6e-3, 6e-3, 2]], pelvisSpline = makeSplineTable(PELVIS_SECTIONS), torsoSpline = makeSplineTable(TORSO_SECTIONS), headSpline = makeSplineTable(HEAD_SECTIONS), sectionScratch = [0, 0, 0, 0, 0];
function sectionPoint(spline, y, angle, offset, out) {
  spline(y, sectionScratch);
  let pointAt = (angle, out) => {
    let sin = Math.sin(angle), cos = -Math.cos(angle), radius = superellipseRadius(sin, cos, sectionScratch[1], sectionScratch[2], sectionScratch[3], sectionScratch[4]);
    out[0] = radius * sin, out[1] = sectionScratch[0] + radius * cos;
  }, center = [0, 0], before = [0, 0], after = [0, 0];
  pointAt(angle, center), pointAt(angle - 0.02, before), pointAt(angle + 0.02, after);
  let tx = after[0] - before[0], ty = after[1] - before[1], length = Math.hypot(tx, ty) || 1;
  tx /= length, ty /= length;
  let nx = ty, ny = -tx;
  return out[0] = center[0] + nx * offset, out[1] = y, out[2] = center[1] + ny * offset, out[3] = nx, out[4] = ny, out;
}
function torsoTopHeight(x, z) {
  let isInside = (iteration) => {
    torsoSpline(iteration, sectionScratch);
    let dz = z - sectionScratch[0], depth = dz >= 0 ? sectionScratch[2] : sectionScratch[3];
    return Math.pow(Math.abs(x) / sectionScratch[1], sectionScratch[4]) + Math.pow(Math.abs(dz) / depth, sectionScratch[4]) <= 1;
  }, low = 1.4, high = 1.57;
  if (!isInside(low)) return low;
  for (let iteration = 0; iteration < 16; iteration++) {
    let mid = (low + high) / 2;
    isInside(mid) ? low = mid : high = mid;
  }
  return low;
}
var torsoPoint = (y, angle, offset, out) => sectionPoint(y < 1.07 ? pelvisSpline : torsoSpline, y, angle, offset, out), headPoint = (y, angle, offset, out) => sectionPoint(headSpline, y, angle, offset, out);
function strapPath(angle, topY, bottomY, steps, offset, spline = null) {
  let path = [], point = [0, 0, 0, 0, 0];
  for (let step = 0; step <= steps; step++) {
    let y = bottomY + (topY - bottomY) * (step / steps);
    spline ? sectionPoint(spline, angle, y, offset, point) : torsoPoint(angle, y, offset, point), path.push({ p: [point[0], point[1], point[2]], b: [0, 1, 0], n: [point[3], 0, point[4]], az: y });
  }
  return path;
}
var LEG_SECTIONS = [[-0.075, -4e-3, 0, 0.084, 0.086, 0.094], [0, 4e-3, -4e-3, 0.097, 0.098, 0.106], [0.08, 4e-3, 0, 0.096, 0.1, 0.099], [0.2, 2e-3, 4e-3, 0.088, 0.095, 0.088], [0.32, 0, 4e-3, 0.077, 0.083, 0.075], [0.4, 0, 4e-3, 0.069, 0.074, 0.067], [0.44, 0, 4e-3, 0.067, 0.071, 0.065], [0.5, 0, 0, 0.065, 0.065, 0.068], [0.58, 0, -4e-3, 0.064, 0.058, 0.074], [0.68, 0, -2e-3, 0.059, 0.055, 0.066], [0.722, 0, 0, 0.058, 0.056, 0.062], [0.755, 0, 2e-3, 0.063, 0.063, 0.065], [0.775, 0, 2e-3, 0.059, 0.059, 0.06], [0.788, 0, 2e-3, 0.047, 0.047, 0.048]], ARM_SECTIONS = [[-0.055, -0.01, 0, 0.044, 0.05, 0.05], [0, 4e-3, 0, 0.058, 0.062, 0.061], [0.06, 3e-3, 0, 0.058, 0.061, 0.06], [0.15, 0, 2e-3, 0.055, 0.058, 0.056], [0.25, 0, 0, 0.049, 0.05, 0.051], [0.3, 0, -2e-3, 0.047, 0.046, 0.051], [0.36, 0, 0, 0.047, 0.048, 0.047], [0.45, 0, 0, 0.041, 0.04, 0.04], [0.515, 0, 0, 0.036, 0.034, 0.034], [0.545, 0, 0, 0.035, 0.033, 0.033]], legSpline = makeSplineTable(LEG_SECTIONS), armSpline = makeSplineTable(ARM_SECTIONS);
function limbPoint(spline, s, angle, offset, inflate, out) {
  spline(s, sectionScratch);
  let cos = Math.cos(angle), sin = Math.sin(angle), radius = superellipseRadius(cos, sin, sectionScratch[2], sectionScratch[3], sectionScratch[4], 2.1) + inflate;
  return out[0] = sectionScratch[0] * offset + radius * cos, out[1] = s, out[2] = sectionScratch[1] + radius * sin, out[3] = cos, out[4] = sin, out;
}
var legPoint = (s, angle, offset, side, out) => limbPoint(legSpline, s, angle, offset, side, out), armPoint = (s, angle, offset, side, out) => limbPoint(armSpline, s, angle, offset, side, out), rampStep = (edge0, edge1, x) => clampNum((x - edge0) / (edge1 - edge0), 0, 1);
function setSkinPair(out, boneA, boneB, blend) {
  blend = blend * blend * (3 - 2 * blend), out[0] = boneA, out[1] = 1 - blend, out[2] = boneB, out[3] = blend;
}
function legSkin(s, side, out) {
  let base = side * LEG_STRIDE, thigh = THIGH;
  s < 0 ? setSkinPair(out, BONE.pelvis, BONE.hipH + base, rampStep(-0.06, 0, s)) : s < 0.085 ? setSkinPair(out, BONE.hipH + base, BONE.thigh0 + base, rampStep(0, 0.085, s)) : s < thigh - 0.085 ? setSkinPair(out, BONE.thigh0 + base, BONE.thigh + base, rampStep(0.1, 0.3, s)) : s < thigh ? setSkinPair(out, BONE.thigh + base, BONE.kneeH + base, rampStep(thigh - 0.08, thigh, s)) : setSkinPair(out, BONE.kneeH + base, BONE.shin + base, rampStep(thigh, thigh + 0.08, s));
}
function armSkin(s, side, out) {
  let base = side * ARM_STRIDE, upper = UPPER_ARM;
  s < -0.012 ? setSkinPair(out, BONE.shH + base, BONE.uarm0 + base, rampStep(-0.055, -0.012, s)) : s < upper - 0.07 ? setSkinPair(out, BONE.uarm0 + base, BONE.uarm + base, rampStep(0.09, 0.21, s)) : s < upper ? setSkinPair(out, BONE.uarm + base, BONE.elbH + base, rampStep(upper - 0.065, upper, s)) : s < upper + 0.07 ? setSkinPair(out, BONE.elbH + base, BONE.farm + base, rampStep(upper, upper + 0.065, s)) : setSkinPair(out, BONE.farm + base, BONE.farmTw + base, rampStep(upper + 0.08, upper + 0.2, s));
}
function torsoSkin(y, out) {
  y < 1.125 ? setSkinPair(out, BONE.pelvis, BONE.spine, rampStep(1.03, 1.11, y)) : y < 1.5 ? setSkinPair(out, BONE.spine, BONE.chest, rampStep(1.2, 1.34, y)) : setSkinPair(out, BONE.chest, BONE.neck, rampStep(1.525, 1.57, y));
}
function clothWrinkle(layers, phase) {
  return (y, angle) => {
    let sin = Math.sin(angle), cos = Math.cos(angle), turn = angle / TAU2, sum = (clothNoise.fbm(y * 13 + phase, turn * 8, 3, 8) - 0.5) * 35e-4;
    for (let l = 0; l < layers.length; l++) {
      let c = layers[l], h = c.mask(y, sin, cos);
      if (h < 2e-3) continue;
      let f = (clothNoise.noise(y * (c.wf || 9) + phase * 1.7 + l * 3.1, turn * 8, 8) - 0.5) * c.warp, u = 0.5 + 0.5 * Math.sin(TAU2 * (y / c.lam + c.k * turn + f));
      sum += c.amp * h * (Math.pow(u, c.sharp || 1.6) - 0.42);
    }
    return sum;
  };
}
function subdivide(from, to, step) {
  let values = [], count = Math.max(1, Math.round((to - from) / step));
  for (let i = 0; i <= count; i++) values.push(from + (to - from) * i / count);
  return values;
}
function limbFrame(jointA, jointB, e, s) {
  let head = BIND_POSE[jointA], tail = BIND_POSE[jointB], axis = new THREE.Vector3(tail[0] - head[0], tail[1] - head[1], tail[2] - head[2]).normalize(), hint = new THREE.Vector3(0, 0, -1), side = new THREE.Vector3().crossVectors(axis, hint);
  return new THREE.Matrix4().makeBasis(side, axis, hint).setPosition(head[0], head[1], head[2]);
}
var LIMB_FRAMES = { legL: limbFrame(JOINT.lHip, JOINT.lKnee), legR: limbFrame(JOINT.rHip, JOINT.rKnee), armL: limbFrame(JOINT.lShoulder, JOINT.lElbow), armR: limbFrame(JOINT.rShoulder, JOINT.rElbow) };
function sweepSection(spline, heights, segments, { side: side = 1, seam: seam = 0, disp: displace = null, e: exponent = 2.1, torso: torso = false } = {}) {
  let dispList = [], heightList = [], mesh = gridMesh(heights.length - 1, segments, (row, column, out) => {
    let y = heights[row];
    spline(y, sectionScratch);
    let angle = seam + TAU2 * column / segments, cos = Math.cos(angle), sin = Math.sin(angle), radius, offset = 0;
    torso ? radius = superellipseRadius(cos, sin, sectionScratch[1], sectionScratch[2], sectionScratch[3], sectionScratch[4]) : radius = superellipseRadius(cos, sin, sectionScratch[2], sectionScratch[3], sectionScratch[4], exponent), displace && (offset = displace(y, angle), radius += offset), torso ? (out[0] = radius * cos, out[1] = y, out[2] = sectionScratch[0] + radius * sin) : (out[0] = sectionScratch[0] * side + radius * cos, out[1] = y, out[2] = sectionScratch[1] + radius * sin);
  }, { wrapJ: true });
  for (let row = 0; row < heights.length; row++) for (let column = 0; column <= segments; column++) {
    let out = heights[row], y = seam + TAU2 * (column % segments) / segments;
    heightList.push(out), dispList.push(displace ? displace(out, y) : 0);
  }
  return mesh.s = heightList, mesh.d = dispList, mesh;
}
function buildBody(builder, colors) {
  pendingCaps.length = 0;
  let capColor = new THREE.Color(colors.shirt).multiplyScalar(0.7).getHex(), shadeByFold = (mesh, gain = 26) => (px, py, pz, index) => clampNum(0.86 + gain * mesh.d[index], 0.55, 1), blendHex = (colorA, colorB, amount) => {
    let mixed = new THREE.Color(colorA), c = new THREE.Color(colorB);
    return mixed.lerp(c, amount), mixed.getHex();
  };
  {
    let wrinkle = clothWrinkle([{ amp: 5e-3, lam: 0.045, k: 0, warp: 0.9, mask: (py, pz) => smoothEdge(0.9, 0.96, py) * smoothEdge(1.05, 1, py) * (0.5 + 0.5 * Math.max(-pz, 0)) }, { amp: 4e-3, lam: 0.06, k: 2, warp: 0.7, mask: (py) => smoothEdge(0.86, 0.92, py) * smoothEdge(1, 0.94, py) }], 3.3), mesh = sweepSection(pelvisSpline, subdivide(0.834, 1.09, 0.0142), 32, { torso: true, seam: Math.PI / 2, disp: wrinkle }), base = builder.count;
    builder.add(mesh, { color: 16777215, camo: 1, surf: 0, rough: 0.9, ao: shadeByFold(mesh), weights: (py, pz, px, skin) => torsoSkin(pz, skin) }), queueCap(builder, base, mesh.p.length / 3 - 33, 32, { dir: [0, -1, 0], face: [0, 1, 0], depth: 0.035, shrink: 0.06, color: capColor });
  }
  {
    let wrinkle = clothWrinkle([{ amp: 6e-3, lam: 0.038, k: 0, warp: 1, mask: (py) => smoothEdge(1.07, 1.1, py) * smoothEdge(1.22, 1.15, py) }, { amp: 4e-3, lam: 0.07, k: 1, warp: 0.8, mask: (py) => smoothEdge(1.2, 1.3, py) * smoothEdge(1.5, 1.42, py) }], 7.1), mesh = sweepSection(torsoSpline, subdivide(1.05, 1.57, 0.02), 30, { torso: true, seam: Math.PI / 2, disp: wrinkle }), base = builder.count;
    builder.add(mesh, { color: colors.shirt, camo: 0, surf: 0, rough: 0.92, nrm: 0.7, ao: shadeByFold(mesh), weights: (py, pz, px, skin) => torsoSkin(pz, skin) }), queueCap(builder, base, mesh.p.length / 3 - 31, 30, { dir: [0, 1, 0], depth: 0.02, color: colors.shirt, opts: { nrm: 0.7 } });
  }
  for (let leg = 0; leg < 2; leg++) {
    let side = leg ? 1 : -1, knee = THIGH, wrinkle = clothWrinkle([{ amp: 75e-4, lam: 0.034, k: 0, warp: 0.9, sharp: 1.4, mask: (s, cos) => gaussian(s - knee, 0.085) * (0.25 + 0.75 * smoothEdge(0.25, -0.5, cos)) }, { amp: 5e-3, lam: 0.03, k: 0, warp: 0.7, mask: (s, cos) => gaussian(s - (knee - 0.1), 0.045) * smoothEdge(0, 0.6, cos) }, { amp: 55e-4, lam: 0.15, k: side, warp: 1.1, wf: 6, sharp: 2, mask: (s) => smoothEdge(0.03, 0.12, s) * smoothEdge(knee - 0.04, knee - 0.14, s) }, { amp: 6e-3, lam: 0.05, k: -2 * side, warp: 0.6, mask: (s, cos, sin) => smoothEdge(-0.05, 0.02, s) * smoothEdge(0.17, 0.08, s) * smoothEdge(-0.2, 0.5, cos) }, { amp: 5e-3, lam: 0.12, k: -side, warp: 1, wf: 6, sharp: 1.8, mask: (s) => smoothEdge(knee + 0.07, knee + 0.14, s) * smoothEdge(0.7, 0.62, s) }, { amp: 75e-4, lam: 0.027, k: 0, warp: 1.1, sharp: 1.3, mask: (s) => smoothEdge(0.63, 0.7, s) * smoothEdge(0.785, 0.765, s) }], 11 + leg * 5.3), heights = [...subdivide(-0.075, 0.06, 0.027), ...subdivide(0.078, 0.33, 0.0194), ...subdivide(0.345, 0.54, 0.0139), ...subdivide(0.556, 0.665, 0.0218), ...subdivide(0.68, 0.788, 0.0135)];
    const segments = 26, mesh = sweepSection(legSpline, heights, segments, { side: side, seam: leg ? Math.PI : 0, disp: wrinkle });
    const vertexColor = (px, py, pz, index) => {
      let s = mesh.s[index], dust = 0.28 * gaussian(s - knee, 0.07) * smoothEdge(-0.02, 0.05, pz) + 0.22 * smoothEdge(0.6, 0.78, s) + 0.1 * (clothNoise.fbm(s * 9 + leg * 7, px * 30, 2) - 0.5);
      return blendHex(16777215, colors.dust, clampNum(dust, 0, 0.5));
    }, frame = leg ? LIMB_FRAMES.legR : LIMB_FRAMES.legL, heightList = mesh.s, base = builder.count;
    builder.add(mesh, { color: vertexColor, camo: 1, surf: 0,
      rough: .9, ao: shadeByFold(mesh), m: frame, weights: (px, py, pz, skin, index) => legSkin(heightList[index], leg, skin) });
    queueCap(builder, base, 0, segments, { dir: [0, 1, 0], depth: 0.03, color: 16777215, opts: { camo: 1, rough: 0.9 } });
  }
  for (let arm = 0; arm < 2; arm++) {
    let side = arm ? 1 : -1, elbow = UPPER_ARM, wrinkle = clothWrinkle([{ amp: 6e-3, lam: 0.03, k: 0, warp: 0.9, sharp: 1.4, mask: (s, cos) => gaussian(s - elbow, 0.07) * (0.3 + 0.7 * smoothEdge(-0.3, 0.5, cos)) }, { amp: 45e-4, lam: 0.11, k: side, warp: 1, wf: 7, sharp: 1.9, mask: (s) => smoothEdge(0.04, 0.1, s) * smoothEdge(elbow - 0.03, elbow - 0.1, s) }, { amp: 4e-3, lam: 0.09, k: -side, warp: 1, wf: 7, sharp: 1.8, mask: (s) => smoothEdge(elbow + 0.05, elbow + 0.1, s) * smoothEdge(0.5, 0.44, s) }, { amp: 5e-3, lam: 0.024, k: 0, warp: 1, mask: (s) => smoothEdge(0.44, 0.48, s) * smoothEdge(0.545, 0.525, s) }, { amp: 5e-3, lam: 0.04, k: 2 * side, warp: 0.7, mask: (s) => smoothEdge(-0.05, 0, s) * smoothEdge(0.09, 0.03, s) }], 23 + arm * 3.7), heights = [...subdivide(-0.055, 0.06, 0.0192), ...subdivide(0.076, 0.22, 0.018), ...subdivide(0.232, 0.37, 0.0125), ...subdivide(0.384, 0.545, 0.0161)];
    const mesh = sweepSection(armSpline, heights, 20, { side: side, seam: arm ? Math.PI : 0, disp: wrinkle }), heightList = mesh.s, dustColor = (px, py, pz, index) => blendHex(16777215, colors.dust, clampNum(0.22 * gaussian(heightList[index] - elbow, 0.06) * smoothEdge(-0.01, -0.04, pz) + 0.08 * (clothNoise.fbm(heightList[index] * 11 + arm * 3, px * 40, 2) - 0.5), 0, 0.4));
    builder.add(mesh, { color: dustColor, camo: 1, surf: 0, rough: .9, ao: shadeByFold(mesh), m: arm ? LIMB_FRAMES.armR : LIMB_FRAMES.armL, weights: (px, py, pz, skin, index) => armSkin(heightList[index], arm, skin) });
  }
  {
    let facialRelief = (y, angle) => {
      let front = -Math.sin(angle), sideness = Math.abs(Math.cos(angle)), forward = Math.max(front, 0), offset = 0.021 * gaussian(y - 1.668, 0.021) * Math.pow(forward, 14);
      return offset += 4e-3 * gaussian(y - 1.642, 0.012) * Math.pow(forward, 6), offset += 6e-3 * gaussian(y - 1.612, 0.016) * Math.pow(forward, 5), offset -= 8e-3 * gaussian(y - 1.694, 0.016) * Math.pow(forward, 2) * smoothEdge(0.25, 0.6, sideness) * smoothEdge(0.95, 0.7, sideness), offset += 4e-3 * gaussian(y - 1.68, 0.03) * smoothEdge(0.2, 0.7, forward) * smoothEdge(0.2, 0.6, sideness), offset += (clothNoise.fbm(y * 40, angle * 3, 2, 0) - 0.5) * 2e-3, offset += 18e-4 * Math.sin(y * 160 + sideness * 14) * gaussian(y - 1.63, 0.03) * smoothEdge(0.2, 0.8, forward), offset;
    }, mesh = sweepSection(headSpline, [...subdivide(1.56, 1.6, 0.02), ...subdivide(1.608, 1.7, 92e-4), ...subdivide(1.715, 1.808, 0.0155)], 30, { torso: true, seam: Math.PI / 2, disp: facialRelief });
    builder.add(mesh, { fp: 1, color: colors.mask, camo: 0, surf: 0, rough: 0.88, nrm: 0.8, weights: (px, py, pz, skin) => setSkinPair(skin, BONE.neck, BONE.head, rampStep(1.575, 1.61, py)) });
  }
  {
    let rows = [[1.5, 6e-3, 0.086, 0.078, 0.09, 2], [1.522, 4e-3, 0.098, 0.09, 0.108, 2], [1.552, 2e-3, 0.096, 0.09, 0.11, 2], [1.582, 0, 0.086, 0.084, 0.102, 2], [1.606, -2e-3, 0.076, 0.076, 0.094, 2], [1.622, -4e-3, 0.066, 0.068, 0.084, 2]], wrinkle = clothWrinkle([{ amp: 0.011, lam: 0.034, k: 1, warp: 1.5, wf: 14, sharp: 1.3, mask: () => 1 }, { amp: 6e-3, lam: 0.021, k: -2, warp: 1.2, wf: 20, mask: () => 1 }], 41), mesh = sweepSection(makeSplineTable(rows), subdivide(1.5, 1.622, 87e-4), 34, { torso: true, seam: Math.PI / 2, disp: wrinkle });
    builder.add(mesh, { fp: 1, color: colors.gaiter, camo: 0.55, surf: 0, rough: 0.95, ao: shadeByFold(mesh, 22), weights: (px, py, pz, skin) => {
      setSkinPair(skin, BONE.chest, BONE.neck, rampStep(1.55, 1.64, py));
    } });
  }
}
var toRadians = (degrees) => degrees * Math.PI / 180, vec3 = (x, y, z) => new THREE.Vector3(x, y, z), vec3Forward = (x, y, z) => new THREE.Vector3(x, y, -z), LOW_DETAIL = false, extrudeMatrix = new THREE.Matrix4(), quatSpare = new THREE.Quaternion(), vectorSpareA = new THREE.Vector3(), vectorSpareB = new THREE.Vector3(0, 1, 0);
function standardAttributes(geometry) {
  geometry.index && (geometry = geometry.toNonIndexed()), geometry.attributes.normal || geometry.computeVertexNormals();
  let count = geometry.attributes.position.count;
  geometry.attributes.uv || geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  for (let key of Object.keys(geometry.attributes)) key !== "position" && key !== "normal" && key !== "uv" && key !== "color" && geometry.deleteAttribute(key);
  return geometry.attributes.color || geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(count * 3).fill(1), 3)), geometry.clearGroups(), geometry;
}
var signedArea = (points) => {
  let area = 0;
  for (let index = 0; index < points.length; index++) {
    let point = points[index], next = points[(index + 1) % points.length];
    area += point[0] * next[1] - next[0] * point[1];
  }
  return area;
};
function traceRounded(path, points) {
  let count = points.length;
  for (let index = 0; index < count; index++) {
    let point = points[index], prev = points[(index + count - 1) % count], next = points[(index + 1) % count], radius = LOW_DETAIL && (point[2] || 0) < 8e-3 ? 0 : point[2] || 0;
    if (radius > 0) {
      let lenPrev = Math.hypot(prev[0] - point[0], prev[1] - point[1]), lenNext = Math.hypot(next[0] - point[0], next[1] - point[1]), cutPrev = Math.min(radius, lenPrev * 0.48), cutNext = Math.min(radius, lenNext * 0.48), inX = point[0] + (prev[0] - point[0]) * cutPrev / lenPrev, inY = point[1] + (prev[1] - point[1]) * cutPrev / lenPrev, outX = point[0] + (next[0] - point[0]) * cutNext / lenNext, outY = point[1] + (next[1] - point[1]) * cutNext / lenNext;
      index === 0 ? path.moveTo(inX, inY) : path.lineTo(inX, inY), path.quadraticCurveTo(point[0], point[1], outX, outY);
    } else index === 0 ? path.moveTo(point[0], point[1]) : path.lineTo(point[0], point[1]);
  }
  path.closePath();
}
function makeShape(points, holes) {
  signedArea(points) < 0 && (points = points.slice().reverse());
  let shape = new THREE.Shape();
  if (traceRounded(shape, points), holes) for (let hole of holes) {
    signedArea(hole) > 0 && (hole = hole.slice().reverse());
    let path = new THREE.Path();
    traceRounded(path, hole), shape.holes.push(path);
  }
  return shape;
}
function tagBevelFaces(geometry) {
  let position = geometry.attributes.position, count = position.count, colors = new Float32Array(count * 3).fill(1), pa = new THREE.Vector3(), pb = new THREE.Vector3(), pc = new THREE.Vector3();
  for (let index = 0; index < count; index += 3) {
    pa.fromBufferAttribute(position, index), pb.fromBufferAttribute(position, index + 1), pc.fromBufferAttribute(position, index + 2), pb.sub(pa), pc.sub(pa), pb.cross(pc);
    let length = pb.length();
    if (length < 1e-12) continue;
    let facing = Math.abs(pb.z / length);
    facing > 0.12 && facing < 0.985 && colors.fill(2, index * 3, index * 3 + 9);
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
}
function extrudeShape(points, depth, options) {
  let bevel = LOW_DETAIL ? 0 : Math.min(options.b ?? 8e-4, depth * 0.45), geometry = new THREE.ExtrudeGeometry(makeShape(points, LOW_DETAIL && !options.keepHoles ? null : options.holes), { depth: depth - 2 * bevel, steps: 1, curveSegments: LOW_DETAIL ? 1 : options.cs ?? 4, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: options.bs ?? 1 });
  return bevel > 0 && tagBevelFaces(geometry), options.soft && !LOW_DETAIL && (geometry = creaseNormals(geometry, options.soft === true ? 0.85 : options.soft)), geometry.userData.b = bevel, geometry.userData.depth = depth - 2 * bevel, geometry;
}
function sidePlate(points, width, options = {}) {
  let geometry = extrudeShape(points, width, options);
  return extrudeMatrix.set(0, 0, 1, (options.x || 0) - geometry.userData.depth / 2, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 0, 1), standardAttributes(geometry.applyMatrix4(extrudeMatrix));
}
function frontPlate(points, depth, options = {}) {
  let mirrorX = (list) => list.map((point) => [-point[0], point[1], point[2]]), geometry = extrudeShape(mirrorX(points), depth, { ...options, holes: options.holes ? options.holes.map(mirrorX) : null });
  if (extrudeMatrix.set(-1, 0, 0, options.x || 0, 0, 1, 0, options.y || 0, 0, 0, -1, -((options.u || 0) + geometry.userData.b), 0, 0, 0, 1), options.swapUV) {
    let uvs = geometry.attributes.uv;
    for (let index = 0; index < uvs.count; index++) uvs.setXY(index, uvs.getY(index), uvs.getX(index));
  }
  return standardAttributes(geometry.applyMatrix4(extrudeMatrix));
}
function topPlate(points, depth, options = {}) {
  let geometry = extrudeShape(points, depth, options);
  return extrudeMatrix.set(1, 0, 0, 0, 0, 0, 1, (options.y || 0) + geometry.userData.b, 0, -1, 0, 0, 0, 0, 0, 1), standardAttributes(geometry.applyMatrix4(extrudeMatrix));
}
var DEG = Math.PI / 180, FULL_TURN = Math.PI * 2, partQuaternion = new THREE.Quaternion(), partEuler = new THREE.Euler(), partDirection = new THREE.Vector3(), basisMatrix = new THREE.Matrix4(), basisX = new THREE.Vector3(), basisY = new THREE.Vector3(), basisZ = new THREE.Vector3(), FORWARD = new THREE.Vector3(0, 0, -1), softSidePlate = (points, depth, options = {}) => sidePlate(points, depth, { b: 0.5, ...options }), softFrontPlate = (points, depth, options = {}) => frontPlate(points, depth, { b: 0.5, ...options }), softTopPlate = (points, depth, options = {}) => topPlate(points, depth, { b: 0.5, ...options }), rectPoints = (width, height, radius = 0, cx = 0, cy = 0) => [[cx - width / 2, cy - height / 2, radius], [cx + width / 2, cy - height / 2, radius], [cx + width / 2, cy + height / 2, radius], [cx - width / 2, cy + height / 2, radius]], circlePoints = (count, radius, phase = 0, cx = 0, cy = 0) => Array.from({ length: count }, (unused, index) => [cx + Math.cos(phase + index / count * FULL_TURN) * radius, cy + Math.sin(phase + index / count * FULL_TURN) * radius]);
function movePart(geometry, position, eulerDeg) {
  return eulerDeg && (partEuler.set(eulerDeg[0] * DEG, eulerDeg[1] * DEG, eulerDeg[2] * DEG, "XYZ"), geometry.applyQuaternion(partQuaternion.setFromEuler(partEuler))), position && geometry.translate(position[0], position[1], -position[2]), geometry;
}
var AXIS_VECTORS = { "x+": [1, 0, 0], "x-": [-1, 0, 0], "y+": [0, 1, 0], "y-": [0, -1, 0], "u+": [0, 0, -1], "u-": [0, 0, 1] };
function aimAlong(geometry, axis, position) {
  let vector = typeof axis == "string" ? AXIS_VECTORS[axis] : axis;
  return geometry.applyQuaternion(partQuaternion.setFromUnitVectors(FORWARD, partDirection.set(vector[0], vector[1], vector[2]).normalize())), position && geometry.translate(position[0], position[1], -position[2]), geometry;
}
var FACE_AXES = { L: [[-1, 0, 0], [0, 1, 0]], R: [[1, 0, 0], [0, 1, 0]], T: [[0, 1, 0], [0, 0, -1]], B: [[0, 0, 1], [0, 1, 0]], F: [[0, 0, -1], [0, 1, 0]], D: [[0, -1, 0], [0, 0, -1]] };
function orientToFace(geometry, position, face, roll = 0) {
  let [normal, up] = typeof face == "string" ? FACE_AXES[face] : face;
  return basisZ.set(normal[0], normal[1], normal[2]).normalize(), basisY.set(up[0], up[1], up[2]), basisY.addScaledVector(basisZ, -basisY.dot(basisZ)).normalize(), basisX.crossVectors(basisY, basisZ), roll && geometry.rotateZ(roll * DEG), geometry.applyMatrix4(basisMatrix.makeBasis(basisX, basisY, basisZ)), position && geometry.translate(position[0], position[1], -position[2]), geometry;
}
var ZERO_UV = [0, 0], TriBuilder = class {
  constructor() {
    this.p = [], this.n = [], this.t = [], this.c = [];
  }
  tri(pa, pb, pc, normals, uvs, shade = 1) {
    let e1x = pb[0] - pa[0], e1y = pb[1] - pa[1], e1z = pb[2] - pa[2], e2x = pc[0] - pa[0], e2y = pc[1] - pa[1], e2z = pc[2] - pa[2], nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x, length = Math.hypot(nx, ny, nz);
    if (length < 1e-7) return;
    this.p.push(pa[0], pa[1], pa[2], pb[0], pb[1], pb[2], pc[0], pc[1], pc[2]), normals ? this.n.push(normals[0][0], normals[0][1], normals[0][2], normals[1][0], normals[1][1], normals[1][2], normals[2][0], normals[2][1], normals[2][2]) : (nx /= length, ny /= length, nz /= length, this.n.push(nx, ny, nz, nx, ny, nz, nx, ny, nz));
    let uvA = uvs ? uvs[0] : ZERO_UV, uvB = uvs ? uvs[1] : ZERO_UV, uvC = uvs ? uvs[2] : ZERO_UV;
    this.t.push(uvA[0], uvA[1], uvB[0], uvB[1], uvC[0], uvC[1]), this.c.push(shade, shade, shade, shade, shade, shade, shade, shade, shade);
  }
  quad(pa, pb, pc, pd, normals, uvs, shade = 1) {
    this.tri(pa, pb, pd, normals && [normals[0], normals[1], normals[3]], uvs && [uvs[0], uvs[1], uvs[3]], shade), this.tri(pb, pc, pd, normals && [normals[1], normals[2], normals[3]], uvs && [uvs[1], uvs[2], uvs[3]], shade);
  }
  quadFacing(pa, pb, pc, pd, outward, shade = 1, flip = false) {
    let e1x = pb[0] - pa[0], e1y = pb[1] - pa[1], e1z = pb[2] - pa[2], e2x = pd[0] - pa[0], e2y = pd[1] - pa[1], e2z = pd[2] - pa[2], nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    nx * (outward[0] - pa[0]) + ny * (outward[1] - pa[1]) + nz * (outward[2] - pa[2]) >= 0 !== flip ? this.quad(pa, pb, pc, pd, null, null, shade) : this.quad(pa, pd, pc, pb, null, null, shade);
  }
  geo() {
    let geometry = new THREE.BufferGeometry();
    return geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(this.p), 3)), geometry.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(this.n), 3)), geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(this.t), 2)), geometry.setAttribute("color", new THREE.BufferAttribute(new Float32Array(this.c), 3)), geometry;
  }
};
function latheMesh(profile, options = {}) {
  let flute = options.flute || null, fluteShape = flute ? flute.trap ? [0, 0, 1, 1] : [0, 1] : [0], segments = flute ? flute.n * fluteShape.length : options.seg || 24, count = profile.length, creaseCos = Math.cos((options.crease ?? 32) * DEG), normals = [];
  for (let index = 0; index < count - 1; index++) {
    let dz = profile[index + 1][0] - profile[index][0], dr = profile[index + 1][1] - profile[index][1], length = Math.hypot(dz, dr) || 1;
    normals.push([-dr / length, dz / length]);
  }
  let maxRadius = 0;
  for (let point of profile) maxRadius = Math.max(maxRadius, point[1]);
  let builder = new TriBuilder(), centerX = options.x || 0, centerY = options.y || 0, pointAt = (ring, seg) => {
    let point = profile[ring], radius = Math.max(0, point[1] - (point[3] || 0) * fluteShape[seg % fluteShape.length]), angle = seg / segments * FULL_TURN;
    return [centerX + radius * Math.cos(angle), centerY + radius * Math.sin(angle), -point[0]];
  }, averageNormal = (normalA, normalB) => {
    let nx = normalA[0] + normalB[0], ny = normalA[1] + normalB[1], length = Math.hypot(nx, ny) || 1;
    return [nx / length, ny / length];
  }, run = 0;
  for (let ring = 0; ring < count - 1; ring++) {
    let point = profile[ring], next = profile[ring + 1], length = Math.hypot(next[0] - point[0], next[1] - point[1]), v = flute && ((point[3] || 0) > 0 || (next[3] || 0) > 0), normal0 = normals[ring], normal1 = normals[ring];
    ring > 0 && normals[ring - 1][0] * normals[ring][0] + normals[ring - 1][1] * normals[ring][1] > creaseCos && (normal0 = averageNormal(normals[ring - 1], normals[ring])), ring < count - 2 && normals[ring + 1][0] * normals[ring][0] + normals[ring + 1][1] * normals[ring][1] > creaseCos && (normal1 = averageNormal(normals[ring + 1], normals[ring]));
    for (let segment = 0; segment < segments; segment++) {
      let pa = pointAt(ring, segment), pb = pointAt(ring + 1, segment), pc = pointAt(ring + 1, segment + 1), pd = pointAt(ring, segment + 1), angle0 = segment / segments * FULL_TURN, angle1 = (segment + 1) / segments * FULL_TURN, uvs = [[angle0 * maxRadius, run], [angle0 * maxRadius, run + length], [angle1 * maxRadius, run + length], [angle1 * maxRadius, run]], shade = next[2] ? 2 : 1, normals = null;
      if (v) flute.wear && fluteShape[segment % fluteShape.length] === 0 && fluteShape[(segment + 1) % fluteShape.length] === 0 && (shade = 2);
      else if (!options.flat) {
        let cos0 = Math.cos(angle0), sin0 = Math.sin(angle0), cos1 = Math.cos(angle1), sin1 = Math.sin(angle1);
        normals = [[normal0[1] * cos0, normal0[1] * sin0, -normal0[0]], [normal1[1] * cos0, normal1[1] * sin0, -normal1[0]], [normal1[1] * cos1, normal1[1] * sin1, -normal1[0]], [normal0[1] * cos1, normal0[1] * sin1, -normal0[0]]];
      }
      builder.quad(pa, pb, pc, pd, normals, uvs, shade);
    }
    run += length;
  }
  return builder.geo();
}
function pipeThrough(points, radius, options = {}) {
  let curve = new THREE.CatmullRomCurve3(points.map((point) => new THREE.Vector3(point[0], point[1], -point[2])), false, "centripetal"), geometry = new THREE.TubeGeometry(curve, options.seg || points.length * 4, radius, options.radial || 6, false);
  return standardAttributes(geometry);
}
var CIRCLE = Math.PI * 2, PI = Math.PI, clampTo = (value, min, max) => value < min ? min : value > max ? max : value, smoothBand = (edge0, edge1, x) => {
  let ratio = clampTo((x - edge0) / (edge1 - edge0), 0, 1);
  return ratio * ratio * (3 - 2 * ratio);
}, bell = (distance, width) => Math.exp(-(distance * distance) / (width * width)), rampTo = (edge0, edge1, x) => clampTo((x - edge0) / (edge1 - edge0), 0, 1), wrapPi = (angle) => (angle = (angle + PI) % CIRCLE, angle < 0 && (angle += CIRCLE), angle - PI), gearNoise = createValueNoise(905), surfaceScratch = [0, 0, 0, 0, 0], skullScratch = [0, 0, 0, 0, 0, 0], quadProfile = (xMin, xMax, yMin, yMax) => [[xMax, yMax, 0.7, 0.7], [xMin, yMax, -0.7, 0.7], [xMin, yMin, -0.7, -0.7], [xMax, yMin, 0.7, -0.7]];
function mountOnSurface(mesh, point, lift = 0, pitch = 0, roll = 0, yaw = 0) {
  return placeMesh(mesh, point[0] + point[3] * lift, point[1], point[2] + point[4] * lift, pitch, Math.atan2(-point[3], -point[4]) + yaw, roll);
}
function mountAlongNormal(mesh, position, normal, offset = 0) {
  let back = new THREE.Vector3(-normal[0], -normal[1], -normal[2]).normalize(), up = new THREE.Vector3(0, 1, 0), side = new THREE.Vector3().crossVectors(up, back).normalize(), top = new THREE.Vector3().crossVectors(back, side);
  return applyMeshMatrix(mesh, new THREE.Matrix4().makeBasis(side, top, back).setPosition(position[0] + normal[0] * offset, position[1] + normal[1] * offset, position[2] + normal[2] * offset));
}
function ringPath(pointAt, height, offset, extra, steps, from = 0, to = CIRCLE) {
  let path = [], closed = to - from >= CIRCLE - 1e-6, count = closed ? steps : steps + 1;
  for (let index = 0; index < count; index++) {
    let angle = to - (to - from) * (index / steps), point = pointAt(height, angle, offset, extra, [0, 0, 0, 0, 0]);
    path.push({ p: [point[0], point[1], point[2]], b: [0, 1, 0], n: [point[3], 0, point[4]] });
  }
  return path;
}
var SKULL = { yc: 1.706, cz: 4e-3, a: 0.109, bb: 0.134, bf: 0.13, ry: 0.122 };
function skullPoint(azimuth, elevation, offset, out) {
  let sin = Math.sin(azimuth), cos = -Math.cos(azimuth), radius = superellipseRadius(sin, cos, SKULL.a, SKULL.bb, SKULL.bf, 2.25), cosElevation = Math.pow(Math.max(Math.cos(elevation), 0), 0.85), sinElevation = Math.sin(elevation), x = radius * cosElevation * sin, y = SKULL.ry * sinElevation, z = radius * cosElevation * cos, nx = x / (SKULL.a * SKULL.a), ny = y / (SKULL.ry * SKULL.ry), nz = z / (cos >= 0 ? SKULL.bb * SKULL.bb : SKULL.bf * SKULL.bf), length = Math.hypot(nx, ny, nz) || 1;
  return nx /= length, ny /= length, nz /= length, out[0] = x + nx * offset, out[1] = SKULL.yc + y + ny * offset, out[2] = SKULL.cz + z + nz * offset, out[3] = nx, out[4] = ny, out[5] = nz, out;
}
var helmetRimHeight = (azimuth) => {
  let absAngle = Math.abs(wrapPi(azimuth));
  return 1.744 - 8e-3 * smoothBand(0.6, 1.2, absAngle) - 0.062 * smoothBand(1.95, 2.5, absAngle);
}, elevationAtHeight = (y) => Math.asin(clampTo((y - SKULL.yc) / SKULL.ry, -0.99, 0.99));
function skullPatch(azimuthFrom, azimuthTo, elevationFrom, elevationTo, offset, rows = 3, cols = 4) {
  return gridMesh(rows, cols, (row, col, out) => {
    skullPoint(azimuthFrom + (azimuthTo - azimuthFrom) * col / cols, elevationFrom + (elevationTo - elevationFrom) * row / rows, offset, skullScratch), out[0] = skullScratch[0], out[1] = skullScratch[1], out[2] = skullScratch[2];
  });
}
function skullPath(azimuthTo, azimuthFrom, steps, heightAt, offset) {
  let path = [];
  for (let index = 0; index <= steps; index++) {
    let azimuth = azimuthFrom + (azimuthTo - azimuthFrom) * (index / steps);
    skullPoint(azimuth, elevationAtHeight(heightAt(azimuth)), offset, skullScratch);
    let length = Math.hypot(skullScratch[3], skullScratch[5]) || 1;
    path.push({ p: [skullScratch[0], skullScratch[1], skullScratch[2]], b: [0, 1, 0], n: [skullScratch[3] / length, 0, skullScratch[5] / length] });
  }
  return path;
}
var pendingRims = [];
function queueRim(builder, mesh, rows, cols, base, thickness, options) {
  let stride = cols + 1, border = [];
  for (let index = 0; index <= cols; index++) border.push(index);
  for (let index = 1; index <= rows; index++) border.push(index * stride + cols);
  for (let index = cols - 1; index >= 0; index--) border.push(rows * stride + index);
  for (let index = rows - 1; index >= 1; index--) border.push(index * stride);
  let positionAt = (index) => [mesh.p[index * 3], mesh.p[index * 3 + 1], mesh.p[index * 3 + 2]], normalAt = (index) => [mesh.n[index * 3], mesh.n[index * 3 + 1], mesh.n[index * 3 + 2]], centerX = 0, centerY = 0, centerZ = 0;
  for (let index of border) {
    let vertex = positionAt(index);
    centerX += vertex[0], centerY += vertex[1], centerZ += vertex[2];
  }
  centerX /= border.length, centerY /= border.length, centerZ /= border.length;
  let rim = { p: [], n: [], uv: [], idx: [] }, sources = [];
  for (let index = 0; index < border.length; index++) {
    let vertex = border[index], nextVertex = border[(index + 1) % border.length], p0 = positionAt(vertex), p1 = positionAt(nextVertex), n0 = normalAt(vertex), n1 = normalAt(nextVertex), in1 = [p1[0] - n1[0] * thickness, p1[1] - n1[1] * thickness, p1[2] - n1[2] * thickness], in0 = [p0[0] - n0[0] * thickness, p0[1] - n0[1] * thickness, p0[2] - n0[2] * thickness], edgeX = p1[0] - p0[0], edgeY = p1[1] - p0[1], edgeZ = p1[2] - p0[2], downX = in0[0] - p0[0], downY = in0[1] - p0[1], downZ = in0[2] - p0[2], nx = edgeY * downZ - edgeZ * downY, ny = edgeZ * downX - edgeX * downZ, nz = edgeX * downY - edgeY * downX, length = Math.hypot(nx, ny, nz) || 1;
    nx /= length, ny /= length, nz /= length;
    let outward = nx * ((p0[0] + p1[0]) / 2 - centerX) + ny * ((p0[1] + p1[1]) / 2 - centerY) + nz * ((p0[2] + p1[2]) / 2 - centerZ) >= 0, sign = outward ? 1 : -1, start = rim.p.length / 3;
    for (let point of [p0, p1, in1, in0]) rim.p.push(point[0], point[1], point[2]), rim.n.push(nx * sign, ny * sign, nz * sign), rim.uv.push(0, 0);
    sources.push(vertex, nextVertex, nextVertex, vertex), outward ? rim.idx.push(start, start + 1, start + 2, start, start + 2, start + 3) : rim.idx.push(start, start + 2, start + 1, start, start + 3, start + 2);
  }
  let skins = sources.map((index) => [builder.si[(base + index) * 4], builder.sw[(base + index) * 4], builder.si[(base + index) * 4 + 1], builder.sw[(base + index) * 4 + 1]]);
  return { pt: rim, opts: { ...options, weights: (px, py, pz, skin, index) => {
    let source = skins[index];
    skin[0] = source[0], skin[1] = source[1], skin[2] = source[2], skin[3] = source[3];
  } } };
}
function flushParts(builder, colors) {
  flushCaps(builder);
  for (let rim of pendingRims) builder.add(rim.pt, rim.opts);
  pendingRims.length = 0;
}
function buildGear(builder, colors) {
  pendingRims.length = 0;
  let bind = bindMatrices(), addPart = (mesh, options) => builder.add(mesh, options), fabric = (color, extra) => ({ color: color, rough: 0.82, surf: 1, nrm: 1, ...extra }), hardSurface = (color, extra) => ({ color: color, rough: 0.5, surf: 1, nrm: 0.12, ...extra }), glowing = (extra) => ({ color: colors.glow, glow: colors.glowK, rough: 0.3, nrm: 0, ...extra }), GEAR_COLORS = { knit: 2895665, suede: 7298373, panel: 8021321, rubber: 1250067 }, strap = (path, xMin, xMax, yMin, yMax, radius = 4e-3, steps = 1, options) => loftMesh(path, () => radius > 0 ? roundRectProfile(xMin, xMax, yMin, yMax, radius, steps) : quadProfile(xMin, xMax, yMin, yMax), options), chestBone = { bone: BONE.chest }, chestHeight = 1.33, strapOffset = 6e-3, strapThickness = 0.032;
  {
    let shoulderStrap = (azimuth, height, topY) => {
      let path = strapPath(chestHeight, azimuth - 1.06, azimuth + 1.06, 16, strapOffset);
      return loftMesh(path, (index) => {
        let delta = Math.abs(wrapPi(path[index].az - azimuth));
        return roundRectProfile(height - chestHeight, topY - 0.085 * smoothBand(0.45, 1.06, delta) - chestHeight, 0, strapThickness, 0.011, 2);
      });
    };
    addPart(shoulderStrap(0, 1.15, 1.47), fabric(colors.gear, chestBone)), addPart(shoulderStrap(PI, 1.145, 1.474), fabric(colors.gear, chestBone));
    for (let side of [1, -1]) {
      let angleFrom = side > 0 ? 0.98 : -(PI - 0.98), angleTo = side > 0 ? PI - 0.98 : -0.98;
      addPart(strap(strapPath(1.235, angleFrom, angleTo, 10, 3e-3), -0.078, 0.072, 0, 0.015, 5e-3, 1), fabric(colors.gear, chestBone));
      for (let height of [1.185, 1.225, 1.265]) addPart(strap(strapPath(1.235, angleFrom + 0.06, angleTo - 0.06, 8, 0.018), height - 1.235 - 0.012, height - 1.235 + 0.012, 0, 32e-4, 0), fabric(colors.web, chestBone));
      addPart(mountOnSurface(boxMesh(0.03, 0.046, 0.012, 4e-3), torsoPoint(1.235, side * 1.09, 0.022, surfaceScratch)), hardSurface(colors.hard, chestBone));
    }
    for (let index = 0; index < 5; index++) {
      let x = 1.185 + index * 0.042;
      addPart(strap(strapPath(chestHeight, PI - 0.9, PI + 0.9, 8, strapOffset + strapThickness), x - chestHeight - 0.0125, x - chestHeight + 0.0125, 0, 34e-4, 0), fabric(colors.web, chestBone));
    }
    {
      torsoPoint(chestHeight, PI, strapOffset + strapThickness, surfaceScratch);
      let path = [];
      for (let index = 0; index <= 8; index++) {
        let t = index / 8, x = -0.05 + 0.1 * t, arch = 0.014 * Math.sin(PI * t);
        path.push({ p: [x, 1.432 + arch * 0.5, surfaceScratch[2] + 2e-3 + arch], b: [0, 1, 0], n: [0, 0, 1] });
      }
      addPart(strap(path, -0.013, 0.013, 0, 5e-3, 2e-3, 1), fabric(colors.gearDk, chestBone)), addPart(mountOnSurface(boxMesh(0.15, 0.04, 6e-3, 2e-3), torsoPoint(1.398, PI, strapOffset + strapThickness + 3e-3, surfaceScratch)), fabric(colors.gearDk, { ...chestBone, surf: 0 })), addPart(mountOnSurface(plainBoxMesh(0.125, 0.022, 4e-3), torsoPoint(1.398, PI, strapOffset + strapThickness + 7e-3, surfaceScratch)), glowing(chestBone));
    }
    addPart(strap(strapPath(chestHeight, -0.6, 0.6, 8, strapOffset + strapThickness), 1.385 - chestHeight, 1.452 - chestHeight, 0, 4e-3, 2e-3, 1), fabric(colors.gearDk, { ...chestBone, surf: 0 })), addPart(mountOnSurface(plainBoxMesh(0.085, 0.018, 4e-3), torsoPoint(1.425, 0.26, strapOffset + strapThickness + 55e-4, surfaceScratch)), glowing(chestBone)), addPart(mountOnSurface(boxMesh(0.05, 0.03, 5e-3, 2e-3), torsoPoint(1.418, -0.26, strapOffset + strapThickness + 55e-4, surfaceScratch)), fabric(colors.gearLt, chestBone)), addPart(strap(strapPath(chestHeight, -0.92, 0.92, 10, strapOffset + strapThickness), 1.158 - chestHeight, 1.325 - chestHeight, 0, 6e-3, 3e-3, 1), fabric(colors.gearLt, chestBone));
    let pouchOpts = { ...chestBone, fp: 2 };
    for (let azimuth of [-0.52, 0, 0.52]) {
      let offset = strapOffset + strapThickness + 6e-3;
      addPart(mountOnSurface(boxMesh(0.071, 0.112, 0.036, 9e-3), torsoPoint(1.222, azimuth, offset + 0.017, surfaceScratch)), fabric(colors.gear, pouchOpts)), addPart(mountOnSurface(boxMesh(0.071, 0.018, 0.038, 4e-3), torsoPoint(1.174, azimuth, offset + 0.018, surfaceScratch)), fabric(colors.gearDk, pouchOpts)), addPart(mountOnSurface(boxMesh(0.058, 0.062, 0.021, 5e-3), torsoPoint(1.294, azimuth, offset + 0.018, surfaceScratch), 0, -0.05), hardSurface(colors.mag, { ...pouchOpts, rough: 0.42 })), addPart(mountOnSurface(plainBoxMesh(0.05, 4e-3, 0.0225), torsoPoint(1.307, azimuth, offset + 0.018, surfaceScratch), 0, -0.05), hardSurface(colors.metal, { ...pouchOpts, rough: 0.35, metal: 0.6 }));
      let point = torsoPoint(1.276, azimuth, offset, [0, 0, 0, 0, 0]), points = [];
      for (let index = 0; index <= 6; index++) {
        let t = index / 6, angle = PI * t;
        points.push([0, 0.058 * Math.sin(angle) * 1.02, -0.0185 - 0.0185 * Math.cos(angle)]);
      }
      addPart(mountOnSurface(tubeMesh(points, 26e-4, 4, false), point, 0, 0, 0), fabric(colors.hard, pouchOpts)), addPart(mountOnSurface(boxMesh(0.014, 0.024, 4e-3, 15e-4), torsoPoint(1.348, azimuth, offset + 0.018, surfaceScratch), 0, -0.25), fabric(colors.web, pouchOpts));
    }
    for (let side of [1, -1]) {
      let sideX = side * 0.094, frontPoint = torsoPoint(1.452, side * 0.62, strapOffset + strapThickness * 0.5, [0, 0, 0, 0, 0]), backPoint = torsoPoint(1.455, PI - side * 0.62, strapOffset + strapThickness * 0.5, [0, 0, 0, 0, 0]), profile = [[1.44, frontPoint[2] - 4e-3], [1.476, frontPoint[2] + 0.01]];
      for (let index = 0; index <= 7; index++) {
        let z = frontPoint[2] + 0.034 + (backPoint[2] - 0.034 - (frontPoint[2] + 0.034)) * index / 7;
        profile.push([torsoTopHeight(Math.abs(sideX), z) + 2e-3, z]);
      }
      profile.push([1.48, backPoint[2] - 0.01], [1.44, backPoint[2] + 4e-3]);
      let dense = [];
      for (let index = 0; index < profile.length * 2 - 1; index++) {
        let from = profile[index >> 1], to = profile[Math.min(index + 1 >> 1, profile.length - 1)];
        dense.push({ y: (from[0] + to[0]) / 2, z: (from[1] + to[1]) / 2 });
      }
      let path = dense.map((item, index) => {
        let prev = dense[Math.max(index - 1, 0)], next = dense[Math.min(index + 1, dense.length - 1)], dirY = next.y - prev.y, dirZ = next.z - prev.z, length = Math.hypot(dirY, dirZ) || 1;
        dirY /= length, dirZ /= length;
        let blend = smoothBand(1.47, 1.5, item.y), roll = Math.atan((torsoTopHeight(Math.abs(sideX) + 0.02, item.z) - torsoTopHeight(Math.abs(sideX) - 0.02, item.z)) / 0.04) * side * blend * 0.85, cos = Math.cos(roll), sin = Math.sin(roll);
        return { p: [sideX, item.y, item.z], b: [cos, sin, 0], n: [-dirZ * sin, dirZ * cos, -dirY * cos] };
      });
      addPart(strap(path, -0.028, 0.028, 0, 9e-3, 3e-3, 1), fabric(colors.gear, chestBone)), addPart(strap(path.slice(5, path.length - 5), -0.031, 0.031, 6e-3, 0.015, 5e-3, 1), fabric(colors.gearDk, chestBone)), addPart(placeMesh(boxMesh(0.044, 0.026, 0.012, 4e-3), sideX, 1.468, frontPoint[2] - 6e-3, -0.45, 0, 0), hardSurface(colors.hard, chestBone)), addPart(placeMesh(boxMesh(0.03, 0.05, 5e-3, 2e-3), sideX, 1.428, frontPoint[2] - 0.017, -0.12, 0, 0), fabric(colors.web, chestBone));
    }
    {
      let point = torsoPoint(1.275, -2.06, 0.018, [0, 0, 0, 0, 0]);
      addPart(mountOnSurface(boxMesh(0.064, 0.14, 0.038, 8e-3), point, 0.02), fabric(colors.gear, chestBone)), addPart(mountOnSurface(boxMesh(0.056, 0.05, 0.036, 6e-3), torsoPoint(1.352, -2.06, 0.018, surfaceScratch), 0.02), hardSurface(colors.hard, chestBone));
      let radioX = point[0] + point[3] * 0.02 - 0.012, radioZ = point[2] + point[4] * 0.02;
      addPart(placeMesh(cylinderMesh(7e-3, 8e-3, 0.03, 7), radioX, 1.39, radioZ), hardSurface(colors.hard, chestBone)), addPart(placeMesh(cylinderMesh(6e-3, 6e-3, 0.014, 7), radioX + 0.03, 1.384, radioZ), hardSurface(colors.metal, { ...chestBone, metal: 0.5 })), addPart(tubeMesh([[radioX, 1.4, radioZ], [radioX - 2e-3, 1.47, radioZ + 4e-3], [radioX - 8e-3, 1.56, radioZ + 0.016], [radioX - 0.02, 1.66, radioZ + 0.04]], (t) => 42e-4 - 18e-4 * t, 5), hardSurface(colors.hard, { ...chestBone, rough: 0.6, fp: 1 }));
    }
    addPart(mountOnSurface(boxMesh(0.055, 0.095, 0.036, 0.01), torsoPoint(1.245, 2.02, 0.036, surfaceScratch)), fabric(colors.gearLt, chestBone)), addPart(mountOnSurface(boxMesh(0.057, 0.03, 0.038, 6e-3), torsoPoint(1.283, 2.02, 0.037, surfaceScratch)), fabric(colors.gear, chestBone)), addPart(mountOnSurface(placeMesh(cylinderMesh(0.029, 0.029, 0.105, 12), 0, 0, 0), torsoPoint(1.25, 1.42, 0.047, surfaceScratch)), fabric(colors.gear, chestBone)), addPart(mountOnSurface(placeMesh(cylinderMesh(0.021, 0.024, 0.02, 10), 0, 0.062, 0), torsoPoint(1.25, 1.42, 0.047, surfaceScratch)), hardSurface(colors.metal, { ...chestBone, metal: 0.5, rough: 0.4 })), addPart(placeMesh(boxMesh(0.034, 0.046, 0.02, 6e-3), -0.094, 1.405, -0.158, -0.2, 0.1, 0), hardSurface(colors.hard, chestBone));
  }
  {
    let waistOpts = { bone: BONE.pelvis }, beltPath = (offset) => {
      let path = strapPath(1.062, -PI, PI, 40, offset);
      return path.pop(), path;
    };
    addPart(strap(beltPath(2e-3), -0.036, 0.036, 0, 9e-3, 4e-3, 1, { closed: true }), fabric(colors.gearDk, waistOpts)), addPart(strap(beltPath(0.011), -0.024, 0.024, 0, 6e-3, 2e-3, 1, { closed: true }), fabric(colors.gear, waistOpts)), addPart(mountOnSurface(boxMesh(0.054, 0.042, 0.014, 5e-3), torsoPoint(1.062, 0, 0.022, surfaceScratch)), hardSurface(colors.metal, { ...waistOpts, metal: 0.7, rough: 0.38 })), addPart(mountOnSurface(boxMesh(0.024, 0.03, 0.017, 4e-3), torsoPoint(1.062, 0, 0.023, surfaceScratch)), hardSurface(colors.hard, waistOpts)), addPart(strap(strapPath(1.062, PI - 0.34, PI + 0.34, 5, 0.0175), -9e-3, 9e-3, 0, 3e-3, 0), glowing(waistOpts));
    {
      let point = torsoPoint(1.03, 1.5, 0.017, [0, 0, 0, 0, 0]);
      addPart(mountOnSurface(boxMesh(0.07, 0.1, 0.012, 4e-3), point, 6e-3, 0, 0), hardSurface(colors.hard, waistOpts)), addPart(mountOnSurface(placeMesh(boxMesh(0.088, 0.165, 0.042, 0.012), 8e-3, -0.085, 0, 0, 0, 0.14), point, 0.034), hardSurface(colors.hard, { ...waistOpts, rough: 0.42 })), addPart(mountOnSurface(placeMesh(boxMesh(0.04, 0.085, 0.03, 8e-3), 0.045, 0.045, 0, 0, 0, 0.34), point, 0.034), hardSurface(colors.mag, { ...waistOpts, rough: 0.55 })), addPart(mountOnSurface(placeMesh(boxMesh(0.105, 0.03, 0.027, 6e-3), 5e-3, 0.012, 0, 0, 0, 0.14), point, 0.034), hardSurface(colors.metal, { ...waistOpts, metal: 0.6, rough: 0.35 })), addPart(mountOnSurface(placeMesh(boxMesh(0.02, 0.05, 0.05, 4e-3), -0.02, -0.03, 0, 0, 0, 0.14), point, 0.056), hardSurface(colors.hard, waistOpts));
    }
    for (let angle of [-0.6, -0.93]) addPart(mountOnSurface(boxMesh(0.031, 0.082, 0.027, 6e-3), torsoPoint(1.048, angle, 0.031, surfaceScratch)), hardSurface(colors.hard, { ...waistOpts, rough: 0.45 })), addPart(mountOnSurface(boxMesh(0.023, 0.022, 0.015, 3e-3), torsoPoint(1.096, angle, 0.031, surfaceScratch)), hardSurface(colors.mag, waistOpts));
    addPart(mountOnSurface(boxMesh(0.078, 0.118, 0.034, 8e-3), torsoPoint(1.036, -1.52, 0.034, surfaceScratch)), fabric(colors.gear, waistOpts)), addPart(mountOnSurface(boxMesh(0.062, 0.04, 0.022, 4e-3), torsoPoint(1.108, -1.52, 0.034, surfaceScratch)), hardSurface(colors.mag, { ...waistOpts, rough: 0.42 })), addPart(mountOnSurface(placeMesh(cylinderMesh(0.034, 0.034, 0.115, 10), 0, 0, 0, 0, 0, PI / 2), torsoPoint(1.02, -2.5, 0.045, surfaceScratch)), fabric(colors.gearLt, waistOpts)), addPart(mountOnSurface(boxMesh(0.03, 0.075, 6e-3, 2e-3), torsoPoint(1.03, -2.5, 0.082, surfaceScratch)), fabric(colors.web, waistOpts)), addPart(mountOnSurface(boxMesh(0.13, 0.09, 0.058, 0.016), torsoPoint(1.04, 2.56, 0.046, surfaceScratch)), fabric(colors.gearLt, waistOpts)), addPart(mountOnSurface(boxMesh(0.132, 0.02, 0.06, 6e-3), torsoPoint(1.058, 2.56, 0.047, surfaceScratch)), fabric(colors.gear, waistOpts)), addPart(mountOnSurface(boxMesh(0.022, 0.03, 4e-3, 1e-3), torsoPoint(1.03, 2.56, 0.078, surfaceScratch)), fabric(6954262, waistOpts));
  }
  for (let leg = 0; leg < 2; leg++) {
    const rows = 6, cols = 7;
    const side = leg ? 1 : -1, frame = leg ? LIMB_FRAMES.legR : LIMB_FRAMES.legL, surface = [0, 0, 0, 0, 0];
    const skin = (px, py, pz, index) => legSkin(py, leg, index);
    const pad = (scale, offset, depth) => gridMesh(rows, cols, (row, col, out) => {
      const u = -1 + 2 * col / cols, h = -1 + 2 * row / rows;
      const arch = Math.sqrt(Math.max(1 - Math.abs(u) ** 2.6, 0) * Math.max(1 - Math.abs(h) ** 2.6, 0));
      const height = depth * arch * (1 + .45 * Math.exp(-u * u / .1) * (1 - h * h));
      legPoint(THIGH + .002 + h * .058 * scale, PI / 2 + u * .84 * scale, side, offset + height, surface);
      out[0] = surface[0];
      out[1] = surface[1];
      out[2] = surface[2];
    });
    {
      let padOuter = pad(1, 5e-3, 0.013), base = builder.count;
      addPart(padOuter, hardSurface(colors.pad, { m: frame, weights: skin, rough: 0.62, nrm: 0.3 })), pendingRims.push(queueRim(builder, padOuter, rows, cols, base, 9e-3, hardSurface(colors.pad, { rough: 0.7, nrm: 0.3, ao: 0.7 })));
      let padInner = pad(1.12, 25e-4, 6e-3), innerBase = builder.count;
      addPart(padInner, fabric(colors.gearDk, { m: frame, weights: skin })), pendingRims.push(queueRim(builder, padInner, rows, cols, innerBase, 65e-4, fabric(colors.gearDk, { ao: 0.6 })));
    }
    addPart(strap(ringPath(legPoint, THIGH + 0.074, side, 3e-3, 18), -0.011, 0.011, 0, 4e-3, 0, 1, { closed: true }), fabric(colors.gearDk, { m: frame, weights: skin }));
    let frontAngle = leg ? 0 : PI;
    addPart(strap(ringPath(legPoint, 0.235, side, 2e-3, 7, frontAngle - 0.82, frontAngle + 0.82), -0.075, 0.075, 0, 0.02, 8e-3, 1), { color: 16777215, camo: 1, surf: 0, rough: 0.9, m: frame, weights: skin }), addPart(strap(ringPath(legPoint, 0.18, side, 0.018, 7, frontAngle - 0.86, frontAngle + 0.86), -0.026, 0.026, 0, 7e-3, 3e-3, 1), { color: 15263976, camo: 1, surf: 0, rough: 0.9, m: frame, weights: skin }), addPart(strap(ringPath(legPoint, 0.18, side, 0.0255, 5, frontAngle - 0.62, frontAngle + 0.62), -8e-3, 8e-3, 0, 3e-3, 0), glowing({ m: frame, weights: skin }));
  }
  for (let arm = 0; arm < 2; arm++) {
    let side = arm ? 1 : -1, frame = arm ? LIMB_FRAMES.armR : LIMB_FRAMES.armL, elbow = UPPER_ARM, stride = arm * ARM_STRIDE, surface = [0, 0, 0, 0, 0], skin = (px, py, pz, out) => armSkin(py, arm, out), armPad = (scale, radiusOffset, thickness) => gridMesh(5, 6, (row, col, out) => {
      let across = -1 + 2 * col / 6, along = -1 + 2 * row / 5, arch = Math.pow(Math.max(1 - Math.pow(Math.abs(across), 2.6), 0), 0.5) * Math.pow(Math.max(1 - Math.pow(Math.abs(along), 2.6), 0), 0.5);
      armPoint(elbow + 8e-3 + along * 0.046 * scale, -PI / 2 + across * 0.8 * scale, side, radiusOffset + thickness * arch, surface), out[0] = surface[0], out[1] = surface[1], out[2] = surface[2];
    });
    addPart(armPad(1, 45e-4, 0.01), hardSurface(colors.pad, { m: frame, weights: skin, rough: 0.62, nrm: 0.3 })), addPart(armPad(1.1, 25e-4, 5e-3), fabric(colors.gearDk, { m: frame, weights: skin }));
    let frontAngle = arm ? 0 : PI;
    addPart(strap(ringPath(armPoint, 0.118, side, 2e-3, 7, frontAngle - 1, frontAngle + 1), -0.052, 0.052, 0, 7e-3, 3e-3, 1), { color: 15790320, camo: 1, surf: 0, rough: 0.9, m: frame, weights: skin }), addPart(strap(ringPath(armPoint, 0.105, side, 9e-3, 7, frontAngle - 0.92, frontAngle + 0.92), -0.033, 0.033, 0, 3e-3, 0), fabric(colors.gearDk, { surf: 0, m: frame, weights: skin })), addPart(strap(ringPath(armPoint, 0.105, side, 0.012, 6, frontAngle - 0.8, frontAngle + 0.8), -0.021, 0.021, 0, 35e-4, 0), glowing({ m: frame, weights: skin }));
  }
  for (let d = 0; d < 2; d++) {
    let m = bind[BONE.hand + d * ARM_STRIDE], handOpts = { bone: BONE.hand + d * ARM_STRIDE, m }, shape = d ? { f: [[40, 62, 30], [62, 88, 48], [64, 90, 50], [66, 92, 52]], th: [[0.036, -0.02, -4e-3], [0.054, 4e-3, 0.016], [0.052, 0.034, 0.034], [0.042, 0.058, 0.042]] } : { f: [[52, 74, 40], [60, 82, 44], [62, 84, 46], [64, 86, 48]], th: [[0.036, -0.02, -4e-3], [0.056, 2e-3, 0.018], [0.057, 0.032, 0.038], [0.05, 0.058, 0.05]] }, sided = (mesh) => d ? mesh : mirrorMesh(mesh), knuckles = [[0.031, 0.046], [95e-4, 0.05], [-0.0125, 0.047], [-0.033, 0.04]], segments = [[0.045, 0.027, 0.023], [0.05, 0.03, 0.024], [0.046, 0.028, 0.023], [0.036, 0.022, 0.021]], splay = [5, 0, -4, -10];
    addPart(sided(placeMesh(boxMesh(0.088, 0.102, 0.031, 0.013), 0, -4e-3, -0.0125)), { color: (px, py, pz) => pz > -0.0125 ? GEAR_COLORS.suede : GEAR_COLORS.knit, rough: 0.95, surf: 0, nrm: 0.9, ...handOpts }), addPart(sided(placeMesh(boxMesh(0.078, 0.024, 8e-3, 4e-3), 0, 0.037, -0.0295)), hardSurface(GEAR_COLORS.rubber, { ...handOpts, rough: 0.78 })), addPart(sided(placeMesh(boxMesh(0.05, 0.032, 5e-3, 2e-3), 2e-3, -0.02, -0.0295)), fabric(GEAR_COLORS.panel, { ...handOpts, surf: 0, rough: 0.95 }));
    for (let finger = 0; finger < 4; finger++) {
      let points = [], radius = 0.0125 - finger * 4e-4, spread = splay[finger] * PI / 180, py = knuckles[finger][1], pz = -0.012, px = knuckles[finger][0], curl = 0;
      points.push([px, py - 0.012, pz]), points.push([px, py, pz]);
      for (let joint = 0; joint < 3; joint++) {
        let nextCurl = curl + shape.f[finger][joint] * PI / 180, length = segments[finger][joint], midCurl = (curl + nextCurl) / 2, dirA = [Math.sin(spread) * Math.cos(midCurl), Math.cos(spread) * Math.cos(midCurl), Math.sin(midCurl)];
        px += dirA[0] * 6e-3, py += dirA[1] * 6e-3, pz += dirA[2] * 6e-3, points.push([px, py, pz]);
        let dirB = [Math.sin(spread) * Math.cos(nextCurl), Math.cos(spread) * Math.cos(nextCurl), Math.sin(nextCurl)];
        px += dirB[0] * (length - 6e-3), py += dirB[1] * (length - 6e-3), pz += dirB[2] * (length - 6e-3), points.push([px, py, pz]), curl = nextCurl;
      }
      addPart(sided(tubeMesh(points, (joint) => radius * (1 - 0.2 * joint), 7, true)), { color: finger === 0 ? GEAR_COLORS.panel : GEAR_COLORS.knit, rough: 0.92, surf: 0, nrm: 0.9, ...handOpts });
    }
    {
      let thumb = shape.th;
      addPart(sided(tubeMesh([[0.02, -0.036, -0.012], thumb[0], thumb[1], thumb[2], thumb[3]], (t) => 0.0155 - 45e-4 * t, 7, true)), { color: GEAR_COLORS.suede, rough: 0.95, surf: 0, nrm: 0.8, ...handOpts });
    }
    let wristSkin = (px, py, pz, out) => {
      let blend = rampTo(-0.09, -0.045, py);
      out[0] = BONE.farmTw + d * ARM_STRIDE, out[1] = 1 - blend, out[2] = BONE.hand + d * ARM_STRIDE, out[3] = blend;
    }, wristSpline = makeSplineTable([[-0.105, 0, 0, 0.0385, 0.037, 0.037], [-0.085, 0, 0, 0.04, 0.038, 0.038], [-0.055, 0, 0, 0.036, 0.031, 0.031], [-0.04, 0, 0, 0.038, 0.022, 0.022]]), wristMesh = gridMesh(5, 12, (row, col, out) => {
      let height = -0.105 + 0.065 * row / 5, angle = CIRCLE * col / 12, section = [0, 0, 0, 0, 0];
      wristSpline(height, section);
      let cos = Math.cos(angle), sin = Math.sin(angle), radius = superellipseRadius(cos, sin, section[2], section[3], section[4], 2.2);
      out[0] = radius * cos, out[1] = height, out[2] = -0.012 + radius * sin;
    }, { wrapJ: true });
    addPart(sided(wristMesh), { color: GEAR_COLORS.knit, rough: 0.92, surf: 0, nrm: 1, m, weights: wristSkin }), addPart(sided(placeMesh(boxMesh(0.034, 0.026, 6e-3, 2e-3), 0, -0.078, -0.051)), fabric(GEAR_COLORS.panel, { m, weights: wristSkin, surf: 0 }));
  }
  for (let foot = 0; foot < 2; foot++) {
    let footX = foot ? HIP_X : -HIP_X, stride = foot * LEG_STRIDE, footBone = BONE.foot + stride, toeBone = BONE.toe + stride, shinBone = BONE.shin + stride, footSkin = (px, py, pz, out) => {
      if (py > 0.1) {
        let blend = smoothBand(0.1, 0.165, py);
        out[0] = footBone, out[1] = 1 - blend, out[2] = shinBone, out[3] = blend;
      } else {
        let blend = smoothBand(-(BALL_FORWARD - 0.03), -(BALL_FORWARD + 0.03), pz);
        out[0] = footBone, out[1] = 1 - blend, out[2] = toeBone, out[3] = blend;
      }
    }, soleSpline = makeSplineTable([[-0.214, 0.01, 0.02], [-0.198, 0.034, 0.04], [-0.165, 0.046, 0.05], [-0.115, 0.05, 0.056], [-0.065, 0.048, 0.078], [-0.025, 0.045, 0.108], [0.03, 0.043, 0.112], [0.066, 0.036, 0.104], [0.084, 0.012, 0.06]]), stations = [];
    for (let index = 0; index <= 16; index++) stations.push(-0.214 + 0.298 * (index / 16));
    let sole = [0, 0], bootMesh = gridMesh(16, 12, (index, col, out) => {
      soleSpline(stations[index], sole);
      let angle = CIRCLE * col / 12, cos = Math.cos(angle), sin = Math.sin(angle), halfHeight = sole[1], halfWidth = sole[0], radius = superellipseRadius(cos, sin, halfWidth, halfHeight * 0.72, halfHeight * 0.28, 2.5);
      out[0] = footX + radius * cos, out[1] = 0.022 + halfHeight * 0.28 + radius * sin, out[2] = stations[index];
    }, { wrapJ: true, flip: true }), bootColor = (px, py, pz) => pz < -0.148 + 0.01 * Math.cos((px - footX) * 60) || pz > 0.04 && py < 0.095 ? colors.sole : colors.boot;
    {
      let base = builder.count;
      addPart(bootMesh, { color: bootColor, rough: 0.62, surf: 0, nrm: 0.45, weights: footSkin }), queueCap(builder, base, 0, 12, { dir: [0, 0, -1], depth: 6e-3, color: colors.sole }), queueCap(builder, base, 16 * 13, 12, { dir: [0, 0, 1], depth: 6e-3, color: colors.boot });
    }
    let ankleSpline = makeSplineTable([[0.085, 0.01, 0.045, 0.052, 0.06, 2.2], [0.12, 0.011, 0.045, 0.051, 0.054, 2.2], [0.16, 0.012, 0.046, 0.05, 0.049, 2.2], [0.2, 0.012, 0.049, 0.051, 0.048, 2.2], [0.218, 0.012, 0.052, 0.054, 0.051, 2.2], [0.229, 0.012, 0.047, 0.049, 0.046, 2.2]]), ankleHeights = [0.085, 0.105, 0.125, 0.145, 0.165, 0.185, 0.2, 0.21, 0.218, 0.224, 0.229], ankleSection = [0, 0, 0, 0, 0], ankleMesh = gridMesh(ankleHeights.length - 1, 14, (index, col, out) => {
      ankleSpline(ankleHeights[index], ankleSection);
      let angle = CIRCLE * col / 14, cos = Math.cos(angle), sin = Math.sin(angle), radius = superellipseRadius(cos, sin, ankleSection[1], ankleSection[2], ankleSection[3], ankleSection[4]);
      out[0] = footX + radius * cos, out[1] = ankleHeights[index], out[2] = ankleSection[0] + radius * sin;
    }, { wrapJ: true });
    {
      let base = builder.count;
      addPart(ankleMesh, { color: (col, height) => height > 0.205 ? colors.gearDk : colors.boot, rough: 0.66, surf: 0, nrm: 0.45, weights: footSkin }), queueCap(builder, base, (ankleHeights.length - 1) * 15, 14, { dir: [0, -1, 0], face: [0, 1, 0], depth: 0.012, shrink: 0.05, color: colors.gearDk });
    }
    let outsoleStations = [-0.218, -0.21, -0.19, -0.15, -0.1, -0.05, -0.036, -0.03, 6e-3, 0.012, 0.04, 0.07, 0.082, 0.088].slice().reverse().map((pz) => ({ p: [footX, 0, pz], b: [-1, 0, 0], n: [0, 1, 0], z: pz })), outsole = loftMesh(outsoleStations, (z) => {
      let k = outsoleStations[z].z;
      soleSpline(clampTo(k, -0.214, 0.084), sole);
      let halfW = Math.max(sole[0] + 5e-3, 0.012) * (k < -0.212 || k > 0.085 ? 0.6 : 1), lift = 0.014 * smoothBand(-0.15, -0.218, k) + (k > -0.033 && k < 9e-3 ? 0.011 : 0);
      return roundRectProfile(-halfW, halfW, lift, 0.03 + 0.012 * smoothBand(-0.17, -0.218, k), 6e-3, 1);
    });
    addPart(outsole, { color: colors.sole, rough: 0.95, nrm: 0.5, surf: 1, weights: footSkin });
    for (let side of [-1, 1]) for (let treadZ of [-0.185, -0.155, -0.125, -0.095, -0.065, 0.025, 0.05, 0.073]) soleSpline(treadZ, sole), addPart(placeMesh(plainBoxMesh(8e-3, 0.016, 0.017), footX + side * (sole[0] + 6e-3), 9e-3 + 0.012 * smoothBand(-0.15, -0.218, treadZ), treadZ), { color: colors.sole, rough: 0.95, nrm: 0.3, weights: footSkin });
    let laceAnchor = (t, out) => {
      if (t < 0.45) {
        let pz = -0.118 + t / 0.45 * 0.088;
        soleSpline(pz, sole), out[0] = footX, out[1] = 0.022 + sole[1] + 15e-4, out[2] = pz, out[3] = 0, out[4] = 0.5;
      } else {
        let pz = 0.128 + (t - 0.45) / 0.55 * 0.082;
        ankleSpline(pz, ankleSection), out[0] = footX, out[1] = pz, out[2] = ankleSection[0] - ankleSection[3] - 2e-3, out[3] = 1, out[4] = 0;
      }
      return out;
    }, laceFrom = [0, 0, 0, 0, 0], laceTo = [0, 0, 0, 0, 0];
    for (let index = 0; index < 8; index++) {
      laceAnchor(index / 8, laceFrom), laceAnchor((index + 1) / 8, laceTo);
      let widthA = 0.016, widthB = 0.016;
      for (let side of [-1, 1]) addPart(tubeMesh([[footX + side * widthA, laceFrom[1] - 3e-3, laceFrom[2]], [footX, (laceFrom[1] + laceTo[1]) / 2 + 2e-3 * laceFrom[4], (laceFrom[2] + laceTo[2]) / 2 - 3e-3 * laceFrom[3]], [footX - side * widthB, laceTo[1] - 3e-3, laceTo[2]]], 21e-4, 4, false), { color: colors.hard, rough: 0.8, nrm: 0.4, weights: footSkin });
    }
    addPart(tubeMesh([[footX, 0.2, 0.064], [footX, 0.218, 0.073], [footX, 0.236, 0.066], [footX, 0.226, 0.058]], 35e-4, 4, false), fabric(colors.gearDk, { weights: footSkin }));
  }
  {
    let headOpts = { bone: BONE.head }, rows = 9, cols = 34, dome = gridMesh(rows, cols, (row, col, out) => {
      let azimuth = CIRCLE * col / cols, rimElevation = elevationAtHeight(helmetRimHeight(azimuth)), t = row / rows, elevation = rimElevation + (PI / 2 - 0.02 - rimElevation) * (1 - Math.pow(1 - t, 1.25));
      skullPoint(azimuth, elevation, 0, skullScratch);
      let bulge = 25e-4 * bell(Math.abs(wrapPi(azimuth)) - 1.45, 0.5) * bell(elevation - 0.45, 0.25);
      out[0] = skullScratch[0] + skullScratch[3] * bulge, out[1] = skullScratch[1] + skullScratch[4] * bulge, out[2] = skullScratch[2] + skullScratch[5] * bulge;
    }, { wrapJ: true });
    addPart(dome, { color: (px, py, pz) => {
      let noise = gearNoise.fbm(px * 22 + 3, (py + pz) * 22, 3);
      return noise > 0.56 ? colors.gearLt : noise < 0.4 ? colors.gearDk : colors.helmet;
    }, rough: 0.62, surf: 1, nrm: 0.25, ...headOpts });
    {
      let rimPath = skullPath(-PI, PI, 40, helmetRimHeight, 5e-4);
      rimPath.pop(), addPart(loftMesh(rimPath, () => circleProfile(48e-4, 5), { closed: true }), hardSurface(colors.hard, { ...headOpts, rough: 0.7 }));
    }
    addPart(gridMesh(1, cols, (row, col, out) => {
      let azimuth = CIRCLE * col / cols;
      skullPoint(azimuth, elevationAtHeight(helmetRimHeight(azimuth)) + 0, -row * 0.014, skullScratch), out[0] = skullScratch[0], out[1] = skullScratch[1] - row * 4e-3, out[2] = skullScratch[2];
    }, { wrapJ: true, flip: true }), hardSurface(colors.hard, { ...headOpts, rough: 0.9 }));
    for (let side of [1, -1]) {
      let azimuthA = side > 0 ? 0.78 : -2.05, azimuthB = side > 0 ? 2.05 : -0.78;
      addPart(strap(skullPath(azimuthA, azimuthB, 9, (azimuth) => helmetRimHeight(azimuth) + 0.019, 1e-3), -0.012, 0.012, 0, 9e-3, 3e-3, 1), hardSurface(colors.hard, headOpts)), addPart(strap(skullPath(side > 0 ? 1 : -1.85, side > 0 ? 1.85 : -1, 6, (azimuth) => helmetRimHeight(azimuth) + 0.019, 95e-4), -4e-3, 4e-3, 0, 2e-3, 0), hardSurface(colors.metal, headOpts)), skullPoint(side * 1.93, elevationAtHeight(helmetRimHeight(side * 1.93) + 0.019), 0.011, skullScratch), addPart(mountAlongNormal(plainBoxMesh(0.046, 0.013, 4e-3), skullScratch, [skullScratch[3], skullScratch[4], skullScratch[5]]), glowing(headOpts)), addPart(skullPatch(side * 1.1, side * 1.78, 0.42, 0.78, 18e-4), fabric(colors.gearDk, { ...headOpts, surf: 0 }));
    }
    addPart(skullPatch(-0.42, 0.42, 0.96, 1.36, 18e-4, 3, 5), fabric(colors.gearDk, { ...headOpts, surf: 0 })), addPart(skullPatch(PI - 0.4, PI + 0.4, 0.5, 0.86, 18e-4, 3, 5), fabric(colors.gearDk, { ...headOpts, surf: 0 })), skullPoint(0, 0.6, 0, skullScratch), addPart(mountAlongNormal(boxMesh(0.046, 0.052, 0.014, 5e-3), skullScratch, [skullScratch[3], skullScratch[4], skullScratch[5]], 5e-3), hardSurface(colors.hard, headOpts)), addPart(mountAlongNormal(boxMesh(0.03, 0.03, 0.016, 3e-3), skullScratch, [skullScratch[3], skullScratch[4], skullScratch[5]], 6e-3), hardSurface(colors.metal, { ...headOpts, metal: 0.5, rough: 0.4 }));
    for (let side of [-1, 1]) {
      skullPoint(side * 0.2, 0.6 + 0.2, 0, skullScratch);
      let brow = [skullScratch[0], skullScratch[1], skullScratch[2]];
      skullPoint(side * 0.95, 0.5, 2e-3, skullScratch), addPart(tubeMesh([[brow[0], brow[1], brow[2] - 4e-3], [(brow[0] + skullScratch[0]) / 2, (brow[1] + skullScratch[1]) / 2 + 8e-3, (brow[2] + skullScratch[2]) / 2 - 0.012], [skullScratch[0], skullScratch[1], skullScratch[2]]], 2e-3, 4, false), hardSurface(colors.hard, { ...headOpts, rough: 0.8 }));
    }
    skullPoint(PI, 0.36, 0, skullScratch), addPart(mountAlongNormal(boxMesh(0.088, 0.05, 0.026, 9e-3), skullScratch, [skullScratch[3], skullScratch[4], skullScratch[5]], 0.011), fabric(colors.gear, headOpts)), skullPoint(PI, 0.02, 4e-3, skullScratch), addPart(skullPatch(PI - 0.36, PI + 0.36, -0.085, 0.085, 35e-4, 2, 5), glowing(headOpts));
    for (let side of [1, -1]) addPart(placeMesh(boxMesh(0.036, 0.088, 0.068, 0.015, 2), side * 0.1015, 1.688, 0.016), hardSurface(colors.hard, { ...headOpts, rough: 0.48 })), addPart(placeMesh(boxMesh(0.016, 0.074, 0.056, 7e-3), side * 0.082, 1.688, 0.016), fabric(colors.gearDk, { ...headOpts, surf: 0 })), addPart(placeMesh(boxMesh(6e-3, 0.05, 0.036, 2e-3), side * 0.121, 1.69, 0.016), hardSurface(colors.metal, { ...headOpts, rough: 0.42 })), addPart(placeMesh(cylinderMesh(6e-3, 6e-3, 0.012, 6), side * 0.118, 1.664, 0.036, 0, 0, PI / 2), hardSurface(colors.metal, headOpts)), addPart(tubeMesh([[side * 0.106, 1.728, 0.016], [side * 0.112, 1.745, 0.02], [side * 0.111, 1.757, 0.022]], 4e-3, 5, false), hardSurface(colors.hard, headOpts));
    addPart(tubeMesh([[-0.108, 1.668, -0.012], [-0.106, 1.652, -0.05], [-0.088, 1.642, -0.086], [-0.05, 1.638, -0.108]], 3e-3, 5, false), hardSurface(colors.hard, headOpts)), addPart(placeMesh(sphereMesh(0.011, 8, 6), -0.044, 1.638, -0.11, 0, 0, 0, 1.3, 1, 1), fabric(colors.hard, { ...headOpts, surf: 0, rough: 0.95 }));
    {
      let visorPath = [];
      for (let index = 0; index <= 16; index++) {
        let azimuth = 1.13 - 2.26 * index / 16;
        headPoint(1.699, azimuth, 3e-3, surfaceScratch), visorPath.push({ p: [surfaceScratch[0], surfaceScratch[1], surfaceScratch[2]], b: [0, 1, 0], n: [surfaceScratch[3], 0, surfaceScratch[4]], az: azimuth });
      }
      let taper = (index) => 1 - 0.55 * smoothBand(0.75, 1.13, Math.abs(index));
      addPart(loftMesh(visorPath, (index) => {
        let azimuth = visorPath[index].az, scale = taper(azimuth);
        return roundRectProfile((-0.031 + 0.013 * bell(azimuth, 0.17)) * scale, 0.031 * scale, 0, 0.021, 8e-3, 2);
      }), hardSurface(colors.hard, { ...headOpts, rough: 0.55 }));
      let visorFace = visorPath.slice(1, 16);
      addPart(loftMesh(visorFace, (index) => {
        let azimuth = visorFace[index].az, scale = taper(azimuth);
        return roundRectProfile((-0.021 + 0.013 * bell(azimuth, 0.17)) * scale, 0.022 * scale, 0.019, 0.0232, 2e-3, 1);
      }), { color: 461067, rough: 0.1, nrm: 0, ...headOpts });
      let lensPath = visorPath.slice(2, 15);
      addPart(loftMesh(lensPath, (index) => {
        let azimuth = taper(lensPath[index].az);
        return quadProfile(35e-4 * azimuth, 0.0165 * azimuth, 0.0228, 0.0246);
      }), { color: colors.lens, glow: colors.glowK, rough: 0.2, nrm: 0, ...headOpts });
      let strapRing = skullPath(1.22, CIRCLE - 1.22, 22, (index) => 1.712 + 0.036 * smoothBand(1.2, 1.7, Math.abs(wrapPi(index))), 3e-3);
      addPart(strap(strapRing, -0.014, 0.014, 0, 3e-3, 0), fabric(colors.gearDk, { ...headOpts, surf: 0 }));
      for (let index of [1, -1]) addPart(placeMesh(boxMesh(0.012, 0.034, 0.03, 4e-3), index * 0.094, 1.703, -0.052, 0, index * -0.5, 0), hardSurface(colors.hard, headOpts));
    }
    for (let side of [1, -1]) addPart(tubeMesh([[side * 0.088, 1.735, -0.03], [side * 0.086, 1.69, -0.052], [side * 0.074, 1.645, -0.064], [side * 0.045, 1.612, -0.082], [side * 0.016, 1.603, -0.094]], 32e-4, 5, false), fabric(colors.gearDk, headOpts)), addPart(tubeMesh([[side * 0.09, 1.7, 0.07], [side * 0.084, 1.655, 0.03], [side * 0.074, 1.645, -0.064]], 28e-4, 4, false), fabric(colors.gearDk, headOpts));
    addPart(placeMesh(boxMesh(0.05, 0.02, 0.03, 8e-3), 0, 1.602, -0.094, 0.25, 0, 0), fabric(colors.gearDk, headOpts)), addPart(placeMesh(boxMesh(0.016, 0.022, 8e-3, 2e-3), -0.078, 1.652, -0.062, 0, 0.9, 0), hardSurface(colors.hard, headOpts));
  }
  addPart(boxMesh(0.022, 0.118, 0.06, 5e-3), hardSurface(colors.mag, { bone: BONE.mag, rough: 0.42 }));
}
var TAU_TEXTURE = Math.PI * 2, smoothStepTexture = (edge0, edge1, x) => {
  let ratio = Math.min(Math.max((x - edge0) / (edge1 - edge0), 0), 1);
  return ratio * ratio * (3 - 2 * ratio);
};
function heightToNormals(heights, size, strength, out, channel) {
  for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) {
    let left = (col + size - 1) % size, right = (col + 1) % size, above = (row + size - 1) % size, below = (row + 1) % size, gradX = (heights[row * size + right] - heights[row * size + left]) * strength, gradY = (heights[below * size + col] - heights[above * size + col]) * strength, invLength = 1 / Math.hypot(gradX, gradY, 1), offset = (row * size + col) * 4 + channel;
    out[offset] = Math.round((-gradX * invLength * 0.5 + 0.5) * 255), out[offset + 1] = Math.round((-gradY * invLength * 0.5 + 0.5) * 255);
  }
}
var weaveNormalCache = null;
function weaveNormalTexture() {
  if (weaveNormalCache) return weaveNormalCache;
  let size = 1024, data = new Uint8Array(size * size * 4), heights = new Float32Array(size * size), noise = createValueNoise(311);
  for (let i = 0; i < size; i++) for (let a = 0; a < size; a++) {
    let nu = a / size, nv = i / size, height = 0.3 * Math.sin(TAU_TEXTURE * (a + i) / 6) + 0.22 * Math.sin(TAU_TEXTURE * a / 4) * Math.sin(TAU_TEXTURE * i / 4), cellX = a % 32, cellY = i % 32;
    height += 0.75 * Math.max(Math.max(0, 1 - Math.abs(cellX - 1.5) / 1.6), Math.max(0, 1 - Math.abs(cellY - 1.5) / 1.6));
    let noiseA = noise.fbm(nu * 7, nv * 7, 4, 7), noiseB = noise.fbm(nu * 13 + 5.3, nv * 13 + 1.7, 3, 13);
    height += 5.5 * (1 - Math.abs(2 * noiseA - 1)) + 2.2 * noiseB, heights[i * size + a] = height;
  }
  heightToNormals(heights, size, 0.55, data, 0);
  for (let i = 0; i < size; i++) for (let a = 0; a < size; a++) {
    let nu = a / size, nv = i / size, cell = 8, cellX = Math.floor(a / cell), cellY = Math.floor(i / cell), localX = a % cell / cell - 0.5, localY = i % cell / cell - 0.5, weave = cellX + cellY & 1 ? Math.cos(Math.PI * localY) * (0.75 + 0.25 * Math.cos(TAU_TEXTURE * localX)) : Math.cos(Math.PI * localX) * (0.75 + 0.25 * Math.cos(TAU_TEXTURE * localY));
    weave = weave * 1.5 + 1.4 * noise.fbm(nu * 24 + 9.1, nv * 24 + 4.4, 3, 24) + 2 * noise.fbm(nu * 5 + 2.1, nv * 5 + 7.7, 3, 5), heights[i * size + a] = weave;
  }
  heightToNormals(heights, size, 0.6, data, 2);
  let texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  return texture.wrapS = texture.wrapT = THREE.RepeatWrapping, texture.repeat.set(4, 4), texture.generateMipmaps = true, texture.minFilter = THREE.LinearMipmapLinearFilter, texture.magFilter = THREE.LinearFilter, texture.anisotropy = 8, texture.needsUpdate = true, weaveNormalCache = texture;
}
var camoCache = [null, null, null];
function camoTexture(scheme, colors) {
  if (camoCache[scheme]) return camoCache[scheme];
  let size = 512, data = new Uint8Array(size * size * 4), noise = createValueNoise(71 + scheme * 13), palette = [colors.camoA, colors.camoB, colors.camoC, colors.camoD].map((row) => [row >> 16 & 255, row >> 8 & 255, row & 255]);
  for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) {
    let nu = col / size, nv = row / size, warpX = noise.fbm(nu * 4 + 3.1, nv * 4 + 8.2, 3, 4) - 0.5, warpY = noise.fbm(nu * 4 + 9.4, nv * 4 + 2.6, 3, 4) - 0.5, blotchA = noise.fbm(nu * 5 + warpX * 1.6, nv * 9 + warpY * 1.6, 4, 0), blotchB = noise.fbm(nu * 8 + 4.7 + warpY * 1.2, nv * 13 + 1.3 + warpX * 1.2, 3, 0), flecks = noise.fbm(nu * 26 + 2.2, nv * 34 + 6.1, 2, 0), red = palette[0][0], green = palette[0][1], blue = palette[0][2], mixColor = (color, weight) => {
      red += (color[0] - red) * weight, green += (color[1] - green) * weight, blue += (color[2] - blue) * weight;
    };
    mixColor(palette[2], smoothStepTexture(0.565, 0.585, blotchA)), mixColor(palette[3], smoothStepTexture(0.57, 0.59, blotchB)), mixColor(palette[1], smoothStepTexture(0.435, 0.415, blotchA)), mixColor(palette[1], smoothStepTexture(0.69, 0.71, flecks) * 0.9), mixColor(palette[2], smoothStepTexture(0.27, 0.25, flecks) * 0.8);
    let offset = (row * size + col) * 4, shade = 0.94 + 0.12 * noise.fbm(nu * 3 + 1.1, nv * 3 + 5.5, 3, 3);
    data[offset] = Math.min(255, red * shade), data[offset + 1] = Math.min(255, green * shade), data[offset + 2] = Math.min(255, blue * shade), data[offset + 3] = Math.round(255 * Math.min(1, Math.max(0, 0.5 + 1.6 * (noise.fbm(nu * 9 + 7.7, nv * 9 + 3.3, 4, 9) - 0.5))));
  }
  let margin = 40, source = data.slice(), sample = (row, col, weightX) => source[((col + size) % size * size + (row + size) % size) * 4 + weightX];
  for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) {
    let weightX = col < margin ? 0.5 * (1 - col / margin) : col >= size - margin ? 0.5 * (1 - (size - 1 - col) / margin) : 0, weightY = row < margin ? 0.5 * (1 - row / margin) : row >= size - margin ? 0.5 * (1 - (size - 1 - row) / margin) : 0;
    if (!(weightX === 0 && weightY === 0)) for (let channel = 0; channel < 4; channel++) {
      let s00 = sample(col, row, channel), s10 = sample(size - 1 - col, row, channel), s01 = sample(col, size - 1 - row, channel), s11 = sample(size - 1 - col, size - 1 - row, channel);
      data[(row * size + col) * 4 + channel] = (s00 * (1 - weightX) + s10 * weightX) * (1 - weightY) + (s01 * (1 - weightX) + s11 * weightX) * weightY;
    }
  }
  let texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  return texture.colorSpace = THREE.SRGBColorSpace, texture.wrapS = texture.wrapT = THREE.RepeatWrapping, texture.repeat.set(1 / 0.44, 1 / 0.44), texture.generateMipmaps = true, texture.minFilter = THREE.LinearMipmapLinearFilter, texture.magFilter = THREE.LinearFilter, texture.anisotropy = 8, texture.needsUpdate = true, camoCache[scheme] = texture;
}
function patchOperatorMaterial(material) {
  return material.onBeforeCompile = (shader) => {
    shader.uniforms.ghRim = material.userData.rim, shader.uniforms.ghFill = material.userData.fill;
  }, material.customProgramCacheKey = () => "gh-operator-7", webgpuPort('k9-operator-body')?.(material), material;
}
var rimFillColor = { value: new THREE.Vector3(0.34, 0.39, 0.43) }, rimLightParams = { value: new THREE.Vector4(0.05, 0.064, 0.078, 2.8) }, HEADLESS = typeof document > "u", bodyMaterialCache = [null, null, null];
function makeNodeFlatTex(r, g, b, srgb = false) {
  const arr = new Uint8Array(16 * 16 * 4);
  for (let index = 0; index < 16 * 16 * 4; index += 4) {
    arr[index] = r; arr[index + 1] = g; arr[index + 2] = b; arr[index + 3] = 255;
  }
  const tex = new THREE.DataTexture(arr, 16, 16, THREE.RGBAFormat);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}
function bodyMaterial(team, colors) {
  if (bodyMaterialCache[team]) return bodyMaterialCache[team];
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1 });
  if (HEADLESS) {
    const base = colors.camoA;
    material.map = makeNodeFlatTex((base >> 16) & 255, (base >> 8) & 255, base & 255, true);
    material.normalMap = makeNodeFlatTex(128, 128, 128, false);
  } else {
    material.map = camoTexture(team, colors);
    material.normalMap = weaveNormalTexture();
  }
  material.userData.rim = rimLightParams;
  material.userData.fill = rimFillColor;
  bodyMaterialCache[team] = patchOperatorMaterial(material);
  return bodyMaterialCache[team];
}
function makeFadeMaterial(material) {
  let clone = material.clone();
  return clone.userData.rim = material.userData.rim, clone.userData.fill = material.userData.fill, clone.transparent = true, clone.depthWrite = true, patchOperatorMaterial(clone);
}
var JOINTS = JOINT, Vec3 = THREE.Vector3, SHOULDER_YAW = 0.4, HIP_REST_YAW = 0.26, LIMB_MAX_REACH = 0.945, LIMB_MIN_REACH = 0.5, CROUCH_PELVIS_Y = 0.565, FOREARM_TO_CUFF = FOREARM - CUFF_DISTANCE, SPEED_KEYS = [0, 0.5, 1, 1.4, 1.8, 2.4, 3, 3.6, 4.5, 5.5, 6.5, 8], DUTY_BY_SPEED = [0.66, 0.64, 0.6, 0.56, 0.48, 0.4, 0.345, 0.305, 0.26, 0.228, 0.205, 0.18], CADENCE_BY_SPEED = [0.75, 0.85, 1.05, 1.28, 1.42, 1.5, 1.54, 1.58, 1.64, 1.74, 1.86, 2.05], GAIT_SPEEDS = [0.6, 1.4, 2.4, 4.5, 6.5], SWING_LIFT_EARLY = [0.17, 0.2, 0.28, 0.4, 0.5], SWING_LIFT_MID = [0.125, 0.135, 0.2, 0.31, 0.39], SWING_LIFT_LATE = [0.11, 0.115, 0.15, 0.195, 0.235], SWING_OVERREACH = [0.02, 0.04, 0.055, 0.07, 0.085], SWING_X_EARLY = [0.1, 0.1, 0.02, -0.03, -0.04], SWING_X_MID = [0.03, 0.03, 0.03, 0.04, 0.08], HEEL_STRIKE_PITCH = [0.2, 0.26, 0.16, 0.08, -0.05], PUSH_OFF_PITCH = [0.6, 0.8, 0.95, 1.08, 1.15], PELVIS_Y_BY_SPEED = [0.908, 0.905, 0.915, 0.93, 0.925], STEP_AHEAD = [0.47, 0.46, 0.36, 0.3, 0.27];
function sampleCurve(keys, values, x) {
  if (x <= keys[0]) return values[0];
  for (let index = 1; index < keys.length; index++) if (x <= keys[index]) return values[index - 1] + (values[index] - values[index - 1]) * (x - keys[index - 1]) / (keys[index] - keys[index - 1]);
  return values[values.length - 1];
}
var smooth01c = (value) => (value = value < 0 ? 0 : value > 1 ? 1 : value, value * value * (3 - 2 * value)), SWING_KNOTS = [0, 0.3, 0.55, 0.84, 1], bodyGeometryCache = [null, null, null], inverseBindCache = null;
function bodyGeometry(team) {
  if (bodyGeometryCache[team]) return bodyGeometryCache[team];
  let builder = new MeshBuilder(), colors = CAMO_SCHEMES[team];
  buildBody(builder, colors), buildGear(builder, colors), builder.bakeAO();
  let visibleCount = builder.idx.length;
  flushParts(builder, colors);
  let geometry = builder.build();
  return geometry.setDrawRange(0, visibleCount), geometry.userData.triangles = visibleCount / 3, bodyGeometryCache[team] = geometry;
}
function inverseBindMatrices() {
  return inverseBindCache || (inverseBindCache = bindMatrices().map((matrix) => matrix.clone().invert())), inverseBindCache;
}
var WORLD_UP = new Vec3(0, 1, 0), UNIT_VEC = new Vec3(1, 1, 1), IDENTITY = new THREE.Matrix4(), newVec = () => new Vec3(), scratch = { fwd: newVec(), right: newVec(), pf: newVec(), pr: newVec(), D: newVec(), aimUp: newVec(), velDir: newVec(), lat: newVec(), home: newVec(), base: newVec(), lean: newVec(), spine: newVec(), nd: newVec(), hd: newVec(), m: newVec(), mr: newVec(), F: newVec(), Rv: newVec(), cdir: newVec(), ndir: newVec(), hdir: newVec(), sh: newVec(), hip: newVec(), mid: newVec(), dirT: newVec(), SL: newVec(), SR: newVec(), HL: newVec(), HR: newVec(), kL: newVec(), kR: newVec(), fL: newVec(), fR: newVec(), eL: newVec(), eR: newVec(), wL: newVec(), wR: newVec(), pocket: newVec(), Ga: newVec(), Gs: newVec(), gx: newVec(), gy: newVec(), gz: newVec(), cu: newVec(), cfw: newVec(), pole: newVec(), mag: newVec(), pouch: newVec(), palmL: newVec(), palmR: newVec(), a0: newVec(), a1: newVec(), v0: newVec(), v1: newVec(), v2: newVec(), eye: newVec() }, limbAxis = newVec(), limbPole = newVec(), tmpQuatA = new THREE.Quaternion(), tmpQuatB = new THREE.Quaternion(), tmpQuatC = new THREE.Quaternion(), tmpMatrix = new THREE.Matrix4(), footOffset = [0, 0], swingSample = [0, 0, 0], gunBounds = new THREE.Box3(), nowMs = () => typeof performance < "u" ? performance.now() : Date.now(), RECOIL = { ar: { imp: 42, back: 0.032, rise: 0.045, sh: 0.01, rock: 0.35, pump: false }, smg: { imp: 30, back: 0.02, rise: 0.03, sh: 6e-3, rock: 0.2, pump: false }, shotgun: { imp: 78, back: 0.05, rise: 0.1, sh: 0.022, rock: 2.2, pump: true }, pistol: { imp: 46, back: 0.02, rise: 0.15, sh: 4e-3, rock: 0.25, pump: false } }, RESIDUAL_BONES = [BONE.head, BONE.hand, BONE.hand + 7, BONE.foot, BONE.foot + 7, BONE.toe, BONE.toe + 7];
function makePoseFrame() {
  return { P: newVec(), C: newVec(), N: newVec(), H: newVec(), sh: newVec(), hip: newVec(), AL: newVec(), AR: newVec(), KL: newVec(), KR: newVec() };
}
var POSE_KEYS = ["P", "C", "N", "H", "sh", "hip", "AL", "AR", "KL", "KR"], poseA = makePoseFrame(), poseB = makePoseFrame(), poseC = makePoseFrame(), poseD = makePoseFrame(), poseE = makePoseFrame();
function normalizeOr(vector, fallback) {
  let lengthSq = vector.lengthSq();
  return lengthSq < 1e-10 ? vector.copy(fallback) : vector.multiplyScalar(1 / Math.sqrt(lengthSq));
}
function orthogonalizeOr(vector, axis, fallback) {
  return vector.addScaledVector(axis, -vector.dot(axis)), vector.lengthSq() < 1e-6 && (vector.copy(fallback).addScaledVector(axis, -fallback.dot(axis)), vector.lengthSq() < 1e-6 && (vector.set(1, 0, 0).addScaledVector(axis, -axis.x), vector.lengthSq() < 1e-6 && vector.set(0, 0, 1).addScaledVector(axis, -axis.z))), vector.normalize();
}
function solveTwoBone(root, target, upper, lower, pole, outMid, outEnd, maxRatio, minRatio = 0) {
  limbAxis.subVectors(target, root);
  let distance = limbAxis.length();
  distance < 1e-5 ? (limbAxis.set(0, -1, 0), distance = 1e-5) : limbAxis.multiplyScalar(1 / distance);
  let reach = clamp(distance, Math.max(Math.abs(upper - lower) + 0.03, (upper + lower) * minRatio), (upper + lower) * maxRatio), along = (upper * upper - lower * lower + reach * reach) / (2 * reach), height = Math.sqrt(Math.max(upper * upper - along * along, 0));
  limbPole.copy(pole).addScaledVector(limbAxis, -pole.dot(limbAxis)), limbPole.lengthSq() < 1e-8 && (limbPole.set(limbAxis.y, -limbAxis.x, 0), limbPole.lengthSq() < 1e-8 && limbPole.set(0, 0, 1)), limbPole.normalize(), outMid.copy(root).addScaledVector(limbAxis, along).addScaledVector(limbPole, height), outEnd.copy(root).addScaledVector(limbAxis, reach);
}
function writeJoint(array, index, vector) {
  let offset = index * 3;
  array[offset] = vector.x, array[offset + 1] = vector.y, array[offset + 2] = vector.z;
}
function quatFromBasis(quaternion, axisX, axisY, axisZ) {
  return tmpMatrix.makeBasis(axisX, axisY, axisZ), quaternion.setFromRotationMatrix(tmpMatrix);
}
function footPivotOffset(pitch, out) {
  if (pitch >= 0) {
    let cos = Math.cos(pitch), sin = Math.sin(pitch);
    out[0] = -HEEL_BACK + HEEL_BACK * cos - ANKLE_HEIGHT * sin, out[1] = HEEL_BACK * sin + ANKLE_HEIGHT * cos;
  } else {
    let cos = Math.cos(pitch), sin = -Math.sin(pitch);
    out[0] = BALL_FORWARD - BALL_FORWARD * cos + ANKLE_HEIGHT * sin, out[1] = BALL_FORWARD * sin + ANKLE_HEIGHT * cos;
  }
  return out;
}
function swingSpline(values, slope0, slope1, u, midSlope) {
  let segment = 0;
  for (; segment < 3 && u > SWING_KNOTS[segment + 1]; ) segment++;
  let span = SWING_KNOTS[segment + 1] - SWING_KNOTS[segment], t = (u - SWING_KNOTS[segment]) / span, t2 = t * t, t3 = t2 * t, tangent0 = segment === 0 ? slope0 : (values[segment + 1] - values[segment - 1]) / (SWING_KNOTS[segment + 1] - SWING_KNOTS[segment - 1]), tangent1 = segment === 3 ? slope1 : (values[segment + 2] - values[segment]) / (SWING_KNOTS[segment + 2] - SWING_KNOTS[segment]);
  return midSlope !== void 0 && (segment === 3 ? tangent0 = midSlope : segment === 2 && (tangent1 = midSlope)), (2 * t3 - 3 * t2 + 1) * values[segment] + (t3 - 2 * t2 + t) * tangent0 * span + (-2 * t3 + 3 * t2) * values[segment + 1] + (t3 - t2) * tangent1 * span;
}
var makeFoot = () => ({ mode: 0, plant: newVec(), dir: new Vec3(0, 0, -1), pitch: 0, toe: 0, ankle: newVec(), off: newVec(), u0: 0, pitchOff: 0, dir0: new Vec3(0, 0, -1), gy0: 0, from: newVec(), to: newVec(), fromPitch: 0, t: 1, dur: 0.2, lift: 0.06, k0: 0, pitch0: 0, rel: newVec(), prevA: newVec(), bo: newVec(), X: new Float32Array(5), Y: new Float32Array(5), Pk: new Float32Array(5), mx0: 0, my0: 0, mx1: 0, my1: 0, l0: 0, l1: 0, stance: false, ext: 0, knee: 0, k: 0 }), Operator = class {
  constructor({ team: team = 0, gunFactory: gunFactory = null, ground: ground = null, seed: seedVal = 1 } = {}) {
    this.ground = ground, this.team = Math.max(0, Math.min(2, team | 0)), this._seed = seedVal, this.gunFactory = gunFactory, this.root = new THREE.Group(), this.root.name = "operator", this.joints = new Float32Array(48), this.bones = RAGDOLL_LINKS, this.JOINT_RADIUS = JOINT_RADII, this.hit = [{ part: "head", a: newVec(), b: newVec(), r: 0.13 }, { part: "torso", a: newVec(), b: newVec(), r: 0.24 }, { part: "legs", a: newVec(), b: newVec(), r: 0.2 }], this._mat = bodyMaterial(this.team, CAMO_SCHEMES[this.team]), this._fadeMat = null, this._opacity = 1, this._mats = [], this._bones = [];
    for (let index = 0; index < BONE_COUNT; index++) {
      this._mats.push(new THREE.Matrix4());
      let bone = new THREE.Bone();
      bone.matrixAutoUpdate = false, this.root.add(bone), this._bones.push(bone);
    }
    let mesh = this.body = new THREE.SkinnedMesh(bodyGeometry(this.team), this._mat);
    mesh.name = "body", mesh.castShadow = true, mesh.receiveShadow = true, mesh.frustumCulled = false, mesh.matrixAutoUpdate = false, mesh.bind(new THREE.Skeleton(this._bones, inverseBindMatrices().map((matrix) => matrix.clone())), IDENTITY), this.root.add(mesh), this.triangles = mesh.geometry.userData.triangles, this.gun = null, this.weaponId = null, this.gunPos = newVec(), this.gunQuat = new THREE.Quaternion(), this._gripR = new Vec3(0.017, -0.04, 0.012), this._gripL = new Vec3(-0.03, 0.01, -0.3), this._muzzle = new Vec3(0, 0.04, -0.6), this._gripRq = new THREE.Quaternion(), this._gripLq = new THREE.Quaternion(), this._sight = new Vec3(0, 0.11, -0.05), this._stock = 0.28, this._pistol = false, this.jointVel = new Float32Array(48), this._pj = new Float32Array(48), this._pjOk = false, this._yo = 0, this._py = 0, this.wEngage = 1, this._hy = 0, this._hp = 0, this._br = ((this._seed * 1.6180339) % 1) * 6, this._exert = 0, this._pumpT = -1, this._throwT = -1, this._airT = 0, this._aimX = 0, this._aimZ = -1, this._peak = 0, this._resOn = 0, this._res = { t0: 0, q: [], p: [], last: [] };
    for (let index = 0; index < 7; index++) this._res.q.push(new THREE.Quaternion()), this._res.p.push(newVec()), this._res.last.push(new THREE.Matrix4());
    this._defaultGrips(), this._hint = { headFwd: new Vec3(0, 0, -1), headUp: new Vec3(0, 1, 0), handQ: [new THREE.Quaternion(), new THREE.Quaternion()], handP: [newVec(), newVec()], handW: [0, 0], footF: [new Vec3(0, 0, -1), new Vec3(0, 0, -1)], footU: [new Vec3(0, 1, 0), new Vec3(0, 1, 0)], footW: 0, toeBend: [0, 0], magM: null }, this._magM = new THREE.Matrix4(), this.time = ((this._seed * 2.7182818) % 1) * 10, this._live = false, this._hinted = false, this._wasDP = false, this._wasAir = false, this._prev = newVec(), this.vel = newVec(), this.acc = newVec(), this.off = HIP_REST_YAW, this.back = false, this.phase = 0, this.gaitOn = false, this.stepCool = 0, this.feet = [makeFoot(), makeFoot()], this.wCrouch = 0, this.wSlide = 0, this.wDive = 0, this.wProne = 0, this.wSprint = 0, this.wAir = 0, this.wReload = 0, this.wMove = 0, this.reloadT = 0, this.axis = new Vec3(0, 0, -1), this._kick = { x: 0, v: 0 }, this._land = { x: 0, v: 0 }, this.drop = 0, this.vy = 0, this._leanX = { x: 0, v: 0 }, this._leanZ = { x: 0, v: 0 }, this._flX = { x: 0, v: 0 }, this._flZ = { x: 0, v: 0 }, this._flT = { x: 0, v: 0 }, this._shift = 0, this._ground = 0, this._pvd = new Vec3(0, 0, -1), this._warp = -1, this.g = { duty: 0.6, f: 1, Lc: 0.5, xl: 0.2, thHS: 0.2, phO: 0.8, k1: 0.2, k2: 0.5, ya: 0.2, yb: 0.13, yc: 0.11, re: 0.04, xa: 0.1, xb: 0.03, rk: 0, dsw: 0.5, moveK: 0 };
    for (let index = 0; index < 16; index++) this.joints[index * 3] = REST_POSE[index][0], this.joints[index * 3 + 1] = REST_POSE[index][1], this.joints[index * 3 + 2] = REST_POSE[index][2];
    this.renderFromJoints();
  }
  _defaultGrips() {
    let forward = new Vec3(0, -0.37, -0.93).normalize(), up = new Vec3(-1, 0, 0), right = new Vec3().crossVectors(forward, up);
    quatFromBasis(this._gripRq, right, forward, up);
    let gripDir = new Vec3(0.62, 0, -0.78).normalize(), gripUp = new Vec3(0.25, 0.97, 0);
    gripUp.addScaledVector(gripDir, -gripUp.dot(gripDir)).normalize(), quatFromBasis(this._gripLq, new Vec3().crossVectors(gripDir, gripUp), gripDir, gripUp);
  }
  setWeapon(weaponId) {
    if (this.gun && (this._restoreGunMaterials(), this.root.remove(this.gun.root), this.gun = null), this.weaponId = weaponId, !this.gunFactory) return;
    let gun = this.gunFactory(weaponId);
    if (!gun || !gun.root) return;
    gun.root.position.set(0, 0, 0), gun.root.quaternion.identity(), gun.root.scale.set(1, 1, 1), gun.root.updateMatrix(), gun.root.updateMatrixWorld(true), gunBounds.setFromObject(gun.root), this._stock = clamp(gunBounds.max.z, 0.22, 0.34), this.root.add(gun.root), gun.root.updateWorldMatrix(true, true);
    let anchors = gun.anchors || {};
    this._defaultGrips();
    let toLocal = tmpMatrix.copy(gun.root.matrixWorld).invert(), inverseRotation = gun.root.getWorldQuaternion(tmpQuatC).invert(), hasGripQuat = false;
    if (anchors.gripR) {
      anchors.gripR.getWorldPosition(this._gripR).applyMatrix4(toLocal);
      let quat = anchors.gripR.quaternion;
      Math.abs(quat.lengthSq() - 1) < 1e-3 && Math.abs(quat.w) < 0.9999 && this._gripRq.copy(quat);
    }
    if (anchors.gripL) {
      anchors.gripL.getWorldPosition(this._gripL).applyMatrix4(toLocal);
      let quat = anchors.gripL.quaternion;
      Math.abs(quat.lengthSq() - 1) < 1e-3 && Math.abs(quat.w) < 0.9999 && (this._gripLq.copy(quat), hasGripQuat = true);
    }
    if (anchors.muzzle && this._muzzle.copy(anchors.muzzle), anchors.sight ? this._sight.copy(anchors.sight) : this._sight.set(0, 0.11, -0.05), this._pistol = this._gripL.distanceTo(this._gripR) < 0.12, this._pistol && !hasGripQuat) {
      let axis = scratch.v0.set(0, -0.68, -0.73).normalize(), up = scratch.v1.set(1, 0, 0);
      up.addScaledVector(axis, -up.dot(axis)).normalize(), quatFromBasis(this._gripLq, scratch.v2.crossVectors(axis, up), axis, up);
    }
    gun.root.matrixAutoUpdate = false, gun.root.traverse((quat) => {
      quat.isMesh && (quat.castShadow = true);
    }), this.gun = gun, this._placeGun(), this._opacity < 1 && this.setOpacity(this._opacity);
  }
  dropWeapon() {
    let gun = this.gun;
    return gun ? (this._restoreGunMaterials(), this.root.remove(gun.root), gun.root.matrixAutoUpdate = true, gun.root.position.copy(this.gunPos), gun.root.quaternion.copy(this.gunQuat), gun.root.scale.set(1, 1, 1), gun.root.updateMatrix(), this.gun = null, gun.root) : null;
  }
  _placeGun() {
    if (!this.gun) return;
    let gun = this.gun.root;
    gun.matrix.compose(this.gunPos, this.gunQuat, UNIT_VEC), gun.matrixWorldNeedsUpdate = true;
  }
  kick() {
    let recoil = RECOIL[this.weaponId] || RECOIL.ar;
    this._kick.v = Math.min(this._kick.v + recoil.imp, recoil.imp * 1.7), this._flX.v -= this._aimX * recoil.rock, this._flZ.v -= this._aimZ * recoil.rock, recoil.pump && (this._pumpT = 0);
  }
  throwGrenade() {
    return this._throwT < 0 && (this._throwT = 0), 0.3;
  }
  flinch(direction, strength = 1) {
    let power = clamp(strength, 0, 2) * 5.5, dirX = 0, dirZ = 0;
    if (direction) {
      let length = Math.hypot(direction.x, direction.z);
      length > 1e-4 && (dirX = direction.x / length, dirZ = direction.z / length);
    }
    if (dirX === 0 && dirZ === 0) {
      let angle = ((this.time * 12.9898) % 1) * TAU;
      dirX = Math.cos(angle), dirZ = Math.sin(angle);
    }
    this._flX.v += dirX * power, this._flZ.v += dirZ * power, this._flT.v += (((this.time * 78.233) % 1) < 0.5 ? -1 : 1) * power * 0.8;
  }
  reset() {
    this._live = false, this._wasDP = false, this._wasAir = false, this.wCrouch = this.wSlide = this.wDive = this.wProne = this.wSprint = this.wAir = this.wReload = this.wMove = 0, this._pumpT = this._throwT = -1, this._yo = 0, this._hy = this._hp = 0, this._resOn = 0, this._pjOk = false, this.wEngage = 1, this._exert = 0, this.reloadT = 0, this.drop = 0, this._kick.x = this._kick.v = 0, this._land.x = this._land.v = 0, this._leanX.x = this._leanX.v = this._leanZ.x = this._leanZ.v = 0, this._flX.x = this._flX.v = this._flZ.x = this._flZ.v = this._flT.x = this._flT.v = 0, this._shift = 0;
  }
  getMuzzle(out) {
    return out.copy(this._muzzle).applyQuaternion(this.gunQuat).add(this.gunPos);
  }
  getHead(out) {
    return readJoint(this.joints, JOINTS.head, out);
  }
  setOpacity(opacity) {
    if (opacity = clamp(opacity, 0, 1), this._opacity = opacity, opacity >= 1) {
      this.body.material = this._mat, this._restoreGunMaterials();
      return;
    }
    this._fadeMat || (this._fadeMat = makeFadeMaterial(this._mat)), this._fadeMat.opacity = opacity, this.body.material = this._fadeMat, this.gun && this.gun.root.traverse((node) => {
      !node.isMesh || Array.isArray(node.material) || (node.userData._ghSolid || (node.userData._ghSolid = node.material, node.material = node.material.clone(), node.material.transparent = true), node.material.opacity = opacity);
    });
  }
  _restoreGunMaterials() {
    this.gun && this.gun.root.traverse((node) => {
      node.isMesh && node.userData._ghSolid && (node.material.dispose(), node.material = node.userData._ghSolid, delete node.userData._ghSolid);
    });
  }
  dispose() {
    this._restoreGunMaterials(), this.root.parent && this.root.parent.remove(this.root), this._fadeMat && (this._fadeMat.dispose(), this._fadeMat = null), this.body.skeleton.dispose(), this.gun = null;
  }
  _gy(px, pz, py) {
    if (!this.ground) return py;
    let height = this.ground(px, pz, py + 0.5);
    return height > py - 0.7 && height < py + 0.52 ? height : py;
  }
  _homeFoot(side, position, forward, right, crouch, out) {
    let sign = side ? 1 : -1, ahead = side ? lerp(-0.12, -0.22, crouch) : lerp(0.13, 0.2, crouch);
    return out.copy(position).addScaledVector(right, sign * lerp(0.15, 0.17, crouch)).addScaledVector(forward, ahead);
  }
  _teleport(state, forward, right) {
    let speed = state.speed || 0;
    this._prev.copy(state.pos), this.vel.set(0, 0, 0).addScaledVector(forward, -(state.moveZ || 0) * speed).addScaledVector(right, (state.moveX || 0) * speed), this.acc.set(0, 0, 0), this.vy = 0, this.gaitOn = false, this.back = false, this.off = HIP_REST_YAW, this.drop = 0;
    let cos = Math.cos(this.off), sin = Math.sin(this.off);
    scratch.pf.copy(forward).multiplyScalar(cos).addScaledVector(right, sin), scratch.pr.copy(right).multiplyScalar(cos).addScaledVector(forward, -sin);
    for (let index = 0; index < 2; index++) {
      let foot = this.feet[index];
      this._homeFoot(index, state.pos, scratch.pf, scratch.pr, state.stance === "crouch" ? 1 : 0, foot.plant), foot.dir.copy(scratch.pf), foot.mode = 0, foot.pitch = 0, foot.toe = 0, foot.t = 1, foot.plant.y = this._gy(foot.plant.x, foot.plant.z, state.pos.y), foot.ankle.copy(foot.plant), foot.ankle.y += ANKLE_HEIGHT;
    }
    this.axis.copy(forward), this._live = true;
  }
  _gaitParams(speed, crouch, sprint, back, strafe) {
    let gait = this.g, duty = sampleCurve(SPEED_KEYS, DUTY_BY_SPEED, speed), cadence = sampleCurve(SPEED_KEYS, CADENCE_BY_SPEED, speed);
    crouch > 1e-3 && (duty = lerp(duty, Math.max(duty, 0.54), crouch), cadence *= 1 + 0.1 * crouch), cadence *= 1 + 0.26 * back + 0.45 * strafe, gait.duty = duty, gait.f = cadence, gait.Lc = speed * duty / cadence, gait.dsw = speed * (1 - duty) / cadence, gait.rk = smoothStep(0.53, 0.4, duty), gait.moveK = smoothStep(0.3, 1.2, speed);
    let liftScale = (1 - 0.45 * crouch) * (1 - 0.4 * back);
    return gait.xl = gait.Lc * (sampleCurve(GAIT_SPEEDS, STEP_AHEAD, speed) + 0.25 * back + 0.12 * strafe), gait.thHS = sampleCurve(GAIT_SPEEDS, HEEL_STRIKE_PITCH, speed) * gait.moveK, gait.phO = sampleCurve(GAIT_SPEEDS, PUSH_OFF_PITCH, speed) * gait.moveK * (1 - 0.25 * crouch), gait.k1 = lerp(0.2, 0.14, gait.rk), gait.k2 = lerp(0.52, 0.34, gait.rk), gait.ya = sampleCurve(GAIT_SPEEDS, SWING_LIFT_EARLY, speed) * liftScale + 0.05 * sprint, gait.yb = sampleCurve(GAIT_SPEEDS, SWING_LIFT_MID, speed) * liftScale + 0.04 * sprint, gait.yc = sampleCurve(GAIT_SPEEDS, SWING_LIFT_LATE, speed) * liftScale, gait.re = sampleCurve(GAIT_SPEEDS, SWING_OVERREACH, speed) * (1 - 0.6 * back), gait.xa = sampleCurve(GAIT_SPEEDS, SWING_X_EARLY, speed), gait.xb = sampleCurve(GAIT_SPEEDS, SWING_X_MID, speed), gait;
  }
  _stPitch(phase, direction) {
    let gait = this.g, ahead = direction > 0 ? direction : 0, behind = direction < 0 ? -direction : 0, heelPitch = gait.thHS * ahead - 0.24 * behind * gait.moveK;
    return phase < gait.k1 ? heelPitch * (1 - smooth01c(phase / gait.k1)) : phase < gait.k2 ? 0 : -gait.phO * lerp(0.4, 1, ahead) * Math.pow((phase - gait.k2) / (1 - gait.k2), 1.6);
  }
  _buildSwing(foot, direction, scale) {
    let gait = this.g, eps = 0.02, swingRatio = (1 - gait.duty) / gait.duty, pitchEnd = this._stPitch(1, direction), pitchLate = this._stPitch(1 - eps, direction), pitchStart = this._stPitch(0, direction), pitchEarly = this._stPitch(eps, direction);
    footPivotOffset(pitchEnd, footOffset);
    let endX = footOffset[0], endY = footOffset[1];
    footPivotOffset(pitchLate, footOffset);
    let lateX = footOffset[0], lateY = footOffset[1];
    footPivotOffset(pitchStart, footOffset);
    let startX = footOffset[0], startY = footOffset[1];
    footPivotOffset(pitchEarly, footOffset);
    let earlyX = footOffset[0], earlyY = footOffset[1], liftOffX = gait.xl - gait.Lc, fromX = liftOffX + endX * direction, fromY = endY, toX = gait.xl + startX * direction, toY = startY;
    foot.mx0 = Math.max((fromX - (liftOffX + gait.Lc * eps + lateX * direction)) / eps * swingRatio, -0.9), foot.my0 = (endY - lateY) / eps * swingRatio, foot.mx1 = (gait.xl - gait.Lc * eps + earlyX * direction - toX) / eps * swingRatio * 0.55, foot.my1 = (earlyY - startY) / eps * swingRatio - 0.25;
    let forwardness = Math.max(direction, 0);
    foot.X[0] = fromX, foot.Y[0] = fromY, foot.X[1] = fromX + gait.xa * lerp(0.4, 1, forwardness) + 0.06 * (1 - forwardness), foot.Y[1] = Math.max(gait.ya * lerp(0.55, 1, forwardness), fromY + 0.025), foot.X[2] = gait.xb, foot.Y[2] = Math.max(gait.yb * lerp(0.6, 1, forwardness), ANKLE_HEIGHT + 0.03), foot.X[3] = toX + gait.re * lerp(0.3, 1, forwardness), foot.Y[3] = Math.max(gait.yc * lerp(0.75, 1, forwardness), toY + 0.015), foot.X[4] = toX, foot.Y[4] = toY, foot.Pk[0] = pitchEnd, foot.Pk[1] = pitchEnd - (0.1 + 0.25 * gait.rk) * forwardness, foot.Pk[2] = lerp(-0.15, -0.6, gait.rk) * lerp(0.3, 1, forwardness), foot.Pk[3] = lerp(pitchStart + 0.03, -0.1, gait.rk * forwardness), foot.Pk[4] = pitchStart, foot.l0 = endX * scale, foot.l1 = startX * scale;
  }
  _evalSwing(foot, u, out) {
    return out[0] = swingSpline(foot.X, foot.mx0, foot.mx1, u, 0), out[1] = swingSpline(foot.Y, foot.my0, foot.my1, u), out[2] = swingSpline(foot.Pk, 0, 0, u), out;
  }
  update(dt, state) {
    if (!state || state.dead || !state.pos) return;
    dt = clamp(dt, 1e-4, 0.05), this.time += dt;
    let engage = this.wEngage = damp(this.wEngage, state.engage === void 0 || state.engage ? 1 : 0, 6, dt);
    this._pumpT >= 0 && (this._pumpT += dt, this._pumpT > 0.62 && (this._pumpT = -1)), this._throwT >= 0 && (this._throwT += dt, this._throwT > 0.85 && (this._throwT = -1));
    let position = state.pos, yaw = state.yaw || 0, pitch = clamp(state.pitch || 0, -1.45, 1.45), stance = state.stance || "stand", sinYaw = Math.sin(yaw), cosYaw = Math.cos(yaw), forward = scratch.fwd.set(-sinYaw, 0, -cosYaw), right = scratch.right.set(cosYaw, 0, -sinYaw);
    (!this._live || position.distanceToSquared(this._prev) > 2.25) && (this._teleport(state, forward, right), this._yo = 0, this._py = position.y, this._pjOk = false);
    {
      let stepY = position.y - this._py;
      this._py = position.y, !state.airborne && !this._wasAir && Math.abs(stepY) > 0.03 && Math.abs(stepY) < 0.6 && (this._yo = clamp(this._yo - stepY, -0.45, 0.45)), this._yo = damp(this._yo, 0, this._yo > 0 ? 16 : 10, dt);
    }
    this._ground = position.y;
    let velocity = this.vel, velX = (position.x - this._prev.x) / dt, velZ = (position.z - this._prev.z) / dt, velY = clamp((position.y - this._prev.y) / dt, -14, 14);
    this.vy = damp(this.vy, velY, 14, dt), this._prev.copy(position);
    let prevX = velocity.x, prevZ = velocity.z, velBlend = 1 - Math.exp(-22 * dt);
    velocity.x += (velX - velocity.x) * velBlend, velocity.z += (velZ - velocity.z) * velBlend;
    let accBlend = 1 - Math.exp(-7 * dt);
    this.acc.x += (clamp((velocity.x - prevX) / dt, -30, 30) - this.acc.x) * accBlend, this.acc.z += (clamp((velocity.z - prevZ) / dt, -30, 30) - this.acc.z) * accBlend;
    let speed = Math.hypot(velocity.x, velocity.z);
    this._peak = Math.max(speed, damp(this._peak, speed, 6, dt));
    let upright = stance !== "dive" && stance !== "prone" && stance !== "slide", airborne = !!state.airborne && upright, airW = this.wAir = damp(this.wAir, airborne ? 1 : 0, airborne ? 14 : 18, dt), crouchW = this.wCrouch = damp(this.wCrouch, stance === "crouch" ? 1 : 0, 11, dt), sprintW = this.wSprint = damp(this.wSprint, state.sprint && stance === "stand" && speed > 2.5 ? 1 : 0, 8, dt);
    this.wSlide = damp(this.wSlide, stance === "slide" ? 1 : 0, 13, dt), this.wDive = damp(this.wDive, stance === "dive" ? 1 : 0, 13, dt), this.wProne = damp(this.wProne, stance === "prone" ? 1 : 0, 10, dt);
    let reloadW = this.wReload = damp(this.wReload, state.reloading ? 1 : 0, 9, dt);
    state.reloading ? this.reloadT += dt : reloadW < 0.02 && (this.reloadT = 0), this._exert = damp(this._exert, sprintW > 0.5 ? 1 : 0, sprintW > 0.5 ? 0.45 : 0.16, dt), this._br += (1.9 + 2.6 * this._exert) * dt;
    let slideW = this.wSlide, diveW = this.wDive, proneW = this.wProne, lieSum = slideW + diveW + proneW;
    lieSum > 1 && (slideW /= lieSum, diveW /= lieSum, proneW /= lieSum, lieSum = 1);
    let standW = 1 - lieSum, forwardSpeed = velocity.x * forward.x + velocity.z * forward.z, sideSpeed = velocity.x * right.x + velocity.z * right.z, moveW = this.wMove = smoothStep(0.4, 1.4, speed), runW = smoothStep(2, 4, speed), yawTarget = HIP_REST_YAW * (1 - sprintW);
    if (speed > 0.5) {
      let moveAngle = Math.atan2(sideSpeed, forwardSpeed), absAngle = Math.abs(moveAngle);
      this.back ? absAngle < 1.75 && (this.back = false) : absAngle > 2.05 && (this.back = true);
      let maxTurn = lerp(0.72, 1.35, sprintW), turnTarget = this.back ? clamp(angleDelta(Math.PI, moveAngle), -0.72, 0.72) : clamp(moveAngle, -maxTurn, maxTurn);
      yawTarget = lerp(yawTarget, turnTarget, moveW);
    } else this.back = false;
    this.off = dampAngle(this.off, yawTarget, 9, dt);
    let cosOff = Math.cos(this.off), sinOff = Math.sin(this.off), pelvisForward = scratch.pf.copy(forward).multiplyScalar(cosOff).addScaledVector(right, sinOff), pelvisRight = scratch.pr.copy(right).multiplyScalar(cosOff).addScaledVector(forward, -sinOff), moveDir = scratch.velDir;
    speed > 0.05 ? moveDir.set(velocity.x / speed, 0, velocity.z / speed) : moveDir.copy(pelvisForward);
    let moveSide = scratch.lat.set(-moveDir.z, 0, moveDir.x), backW = this.back ? moveW : 0, cosPitch = Math.cos(pitch), sinPitch = Math.sin(pitch), aimDir = scratch.D.copy(forward).multiplyScalar(cosPitch).addScaledVector(WORLD_UP, sinPitch), aimUp = scratch.aimUp.crossVectors(right, aimDir), lying = stance === "dive" || stance === "prone";
    state.axis ? this.axis.copy(state.axis) : lying && !this._wasDP ? this.axis.copy(speed > 0.8 ? moveDir : forward) : stance === "dive" && speed > 1.5 && (scratch.v0.copy(this.axis).lerp(moveDir, 1 - Math.exp(-6 * dt)), scratch.v0.lengthSq() > 1e-4 && this.axis.copy(scratch.v0).normalize()), this._wasDP = lying;
    let strafe = moveW * (1 - Math.abs(pelvisForward.dot(moveDir))), gait = this._gaitParams(speed, crouchW, sprintW, backW, strafe), duty = gait.duty, grounded = standW > 0.5 && !airborne, feet = this.feet;
    if (airborne && !this._wasAir) {
      for (let index = 0; index < 2; index++) {
        let foot = feet[index];
        foot.rel.subVectors(foot.ankle, position), foot.mode = 0;
      }
      this.gaitOn = false, this._airT = 0;
    }
    if (airborne && (this._airT += dt), !airborne && this._wasAir) {
      this._land.v -= clamp(-this.vy, 0, 11) * 0.5 + 0.3;
      for (let index = 0; index < 2; index++) {
        let foot = feet[index], groundY = this._gy(foot.ankle.x, foot.ankle.z, position.y);
        foot.mode = 3, foot.from.copy(foot.ankle), foot.fromPitch = foot.pitch, foot.t = 0, foot.dur = 0.07, foot.lift = 0, foot.bo.set(0, 0, 0), foot.to.set(foot.ankle.x, groundY + ANKLE_HEIGHT, foot.ankle.z), foot.plant.set(foot.ankle.x, groundY, foot.ankle.z);
      }
    }
    this._wasAir = airborne;
    let wasWalking = this.gaitOn, replant = this._pvd.dot(moveDir) < 0.9;
    if (this._pvd.copy(moveDir), grounded && speed > (this.gaitOn ? 0.3 : 0.5)) {
      if (!this.gaitOn) {
        replant = true;
        let leftAlong = (feet[0].ankle.x - position.x) * moveDir.x + (feet[0].ankle.z - position.z) * moveDir.z, rightAlong = (feet[1].ankle.x - position.x) * moveDir.x + (feet[1].ankle.z - position.z) * moveDir.z, halfDuty = 0.25 * duty;
        this.phase = leftAlong < rightAlong ? (halfDuty + 0.5) % 1 : halfDuty, this.gaitOn = true;
      }
      if (this.phase = (this.phase + gait.f * dt) % 1, this._warp >= 0) {
        let phaseB = (this.phase + this._warp * 0.5) % 1;
        phaseB < duty && (this.phase = (this.phase + duty - phaseB + 2e-3) % 1, replant = true);
      }
    } else this.gaitOn = false;
    wasWalking && !this.gaitOn && grounded && (this._land.v -= Math.min(0.9, 0.17 * this._peak)), this._warp = -1, this.stepCool -= dt;
    let toeOut = lerp(0.14, 0.05, moveW), sideDot = pelvisRight.dot(moveSide), forwardDot = pelvisRight.dot(moveDir), halfWidth = lerp(0.105, 0.072, gait.rk), widthSign = (sideDot < 0 ? -1 : 1) * Math.max(Math.abs(sideDot), 0.068 / halfWidth), home = scratch.home, base = scratch.base, footDir = scratch.dirT;
    for (let index = 0; index < 2; index++) {
      let foot = feet[index], other = feet[1 - index], sign = index ? 1 : -1;
      {
        let c1 = Math.cos(toeOut * sign), s1 = Math.sin(toeOut * sign);
        footDir.copy(pelvisForward).multiplyScalar(c1).addScaledVector(pelvisRight, s1);
      }
      this._homeFoot(index, position, pelvisForward, pelvisRight, crouchW, home), home.y = this._gy(home.x, home.z, position.y), foot.stance = false;
      let prevX = foot.ankle.x, prevY = foot.ankle.y, prevZ = foot.ankle.z;
      if (!grounded) {
        if (airborne) {
          let rise = smoothStep(-2.5, 1.5, this.vy), tuck = 1 - smooth01c(this._airT / 0.15), leading = index === 0;
          scratch.a0.copy(pelvisRight).multiplyScalar(sign * 0.11).addScaledVector(pelvisForward, leading ? lerp(0.1, 0.2, rise) : lerp(-0.04, -0.22, rise)), scratch.a0.y = ANKLE_HEIGHT + (leading ? lerp(0.07, 0.34, rise) : lerp(0.05, 0.3, rise)), scratch.a0.y = lerp(scratch.a0.y, ANKLE_HEIGHT + 0.03, tuck), scratch.a0.addScaledVector(pelvisForward, -0.12 * tuck * (leading ? 0.5 : 1)), foot.rel.lerp(scratch.a0, 1 - Math.exp(-(12 + 10 * tuck) * dt)), foot.ankle.copy(position).add(foot.rel), foot.pitch = damp(foot.pitch, lerp(lerp(-0.1, -0.55, rise), -0.95, tuck), 14, dt), foot.toe = 0, foot.dir.lerp(footDir, 1 - Math.exp(-10 * dt)), normalizeOr(foot.dir, footDir);
        } else foot.plant.copy(home), foot.dir.copy(pelvisForward), foot.mode = 0, foot.pitch = 0, foot.toe = 0, foot.t = 1, foot.ankle.copy(home), foot.ankle.y += ANKLE_HEIGHT;
        foot.prevA.set(prevX, prevY, prevZ);
        continue;
      }
      let footPhase = (this.phase + index * 0.5) % 1, landing = foot.mode === 3;
      if (this.gaitOn && !(landing && footPhase < duty)) {
        let dirAlong = footDir.dot(moveDir), dirSide = footDir.dot(moveSide);
        if (base.copy(position).addScaledVector(moveSide, sign * halfWidth * widthSign).addScaledVector(moveDir, sign * HIP_X * forwardDot), footPhase < duty) {
          let progress = footPhase / duty;
          foot.mode !== 1 && (foot.mode === 2 && (foot.plant.copy(base).addScaledVector(moveDir, gait.xl - gait.Lc * progress), foot.plant.y = this._gy(foot.plant.x, foot.plant.z, position.y), foot.dir.copy(footDir)), foot.mode = 1, foot.k0 = progress, foot.pitch0 = foot.pitch);
          let footPitch = this._stPitch(progress, foot.dir.dot(moveDir));
          foot.k0 > 0.02 && (footPitch = lerp(foot.pitch0, footPitch, smooth01c((progress - foot.k0) / Math.max(1 - foot.k0, 0.05) * 3))), foot.pitch = footPitch, foot.toe = footPitch < 0 ? Math.min(-footPitch, 0.95) : 0, foot.k = progress, footPivotOffset(footPitch, footOffset), foot.ankle.copy(foot.plant).addScaledVector(foot.dir, footOffset[0]), foot.ankle.y += footOffset[1], foot.stance = true;
        } else {
          let progress = (footPhase - duty) / (1 - duty);
          this._buildSwing(foot, dirAlong, dirSide), this._evalSwing(foot, progress, swingSample);
          let starting = foot.mode !== 2;
          starting && (foot.mode = 2, foot.dir0.copy(foot.dir), foot.gy0 = foot.plant.y);
          let targetGround = this._gy(base.x + moveDir.x * gait.xl, base.z + moveDir.z * gait.xl, position.y), baseY = lerp(foot.gy0, targetGround, smooth01c(progress * 1.3)) + 0.55 * Math.abs(targetGround - foot.gy0) * Math.sin(Math.PI * Math.min(progress * 1.15, 1)), sideOffset = lerp(foot.l0, foot.l1, smooth01c(progress));
          scratch.v0.copy(base).addScaledVector(moveDir, swingSample[0]).addScaledVector(moveSide, sideOffset), scratch.v0.y = baseY + swingSample[1];
          let offsetFade = 1 - smooth01c((progress - foot.u0) / Math.max(Math.min(0.5, 0.92 - foot.u0), 0.04));
          scratch.v1.copy(scratch.v0).addScaledVector(foot.off, offsetFade), (starting || replant) && (scratch.v1.copy(foot.ankle).multiplyScalar(2).sub(foot.prevA), foot.off.subVectors(scratch.v1, scratch.v0), foot.u0 = progress, foot.pitchOff = foot.pitch - swingSample[2], offsetFade = 1), foot.ankle.copy(scratch.v1), foot.pitch = swingSample[2] + foot.pitchOff * offsetFade, foot.toe = Math.max(0, -foot.pitch) * (1 - smooth01c(progress / 0.18)) * 0.9, foot.dir.copy(foot.dir0).lerp(footDir, smooth01c((progress - foot.u0) / Math.max(0.75 - foot.u0, 0.05))), normalizeOr(foot.dir, footDir);
        }
      } else {
        if (foot.mode === 2) {
          foot.mode = 3, foot.from.copy(foot.ankle), foot.fromPitch = foot.pitch, foot.t = 0;
          let distance = Math.hypot(home.x - foot.ankle.x, home.z - foot.ankle.z);
          foot.dur = clamp(0.1 + distance * 0.3, 0.12, 0.3), foot.lift = 0.02 + 0.06 * Math.min(distance, 1), foot.bo.copy(this._pvd).multiplyScalar(Math.min(0.26, 0.055 * this._peak)), foot.to.copy(home).add(foot.bo), foot.to.y += ANKLE_HEIGHT, foot.dir0.copy(foot.dir);
        } else foot.mode === 1 && (foot.mode = 0);
        if (foot.mode === 3) {
          foot.t = Math.min(1, foot.t + dt / foot.dur);
          let ease = smooth01c(foot.t);
          !this.gaitOn && foot.lift > 0 && (foot.to.copy(home).add(foot.bo), foot.to.y += ANKLE_HEIGHT), foot.ankle.lerpVectors(foot.from, foot.to, ease), foot.ankle.y += foot.lift * Math.sin(Math.PI * foot.t), foot.pitch = lerp(foot.fromPitch, 0, ease) - 0.3 * foot.lift / 0.08 * Math.sin(Math.PI * foot.t), foot.toe = 0, foot.lift > 0 && (foot.dir.copy(foot.dir0).lerp(footDir, ease), normalizeOr(foot.dir, footDir)), foot.t >= 1 && (foot.mode = 0, foot.pitch = 0, foot.plant.copy(foot.to), foot.plant.y -= ANKLE_HEIGHT);
        } else {
          let crouchHeel = index === 1 ? crouchW * (1 - moveW) : 0;
          foot.pitch = damp(foot.pitch, -0.8 * crouchHeel, 14, dt), foot.toe = Math.max(0, -foot.pitch), footPivotOffset(foot.pitch, footOffset), foot.ankle.copy(foot.plant).addScaledVector(foot.dir, footOffset[0]), foot.ankle.y += footOffset[1];
          let offX = foot.plant.x - home.x, offZ = foot.plant.z - home.z;
          if (!this.gaitOn && (offX * offX + offZ * offZ > 0.0225 || Math.abs(foot.plant.y - home.y) > 0.08 || foot.dir.dot(pelvisForward) < 0.82) && other.mode === 0 && this.stepCool <= 0) {
            foot.mode = 3, foot.from.copy(foot.ankle), foot.fromPitch = foot.pitch, foot.t = 0, foot.dir0.copy(foot.dir), foot.bo.set(0, 0, 0);
            let distance = Math.sqrt(offX * offX + offZ * offZ);
            foot.dur = clamp(0.17 + distance * 0.3, 0.18, 0.32), foot.lift = 0.045 + 0.07 * Math.min(distance, 0.6), foot.to.copy(home), foot.to.y += ANKLE_HEIGHT, this.stepCool = foot.dur + 0.06;
          }
          foot.stance = true;
        }
      }
      foot.prevA.set(prevX, prevY, prevZ);
    }
    let stand = poseA, pelvisY = lerp(sampleCurve(GAIT_SPEEDS, PELVIS_Y_BY_SPEED, speed), CROUCH_PELVIS_Y + 0.045 * moveW, crouchW) - (8e-3 * (1 - moveW) + 0.02 * backW + 0.06 * strafe) * (1 - crouchW) + 6e-3 * sprintW, idleSway = Math.sin(this.time * 0.23 + this._br * 0.05) * (1 - moveW) * (1 - 0.6 * crouchW), sideShift = Math.sin(this.time * 0.63) * 8e-3 * (1 - moveW) + 0.017 * idleSway, hipTwist = 0, hipRoll = 0.03 * idleSway, bob = 0;
    if (this.gaitOn) {
      let phase = this.phase, midPhase = lerp((duty - 0.5) * 0.5, 0.45 * duty, gait.rk);
      bob = -(lerp(0.016, 0.021 + 6e-3 * sprintW + 3e-3 * runW, gait.rk) * Math.abs(2 * gait.rk - 1) * (1 - 0.4 * crouchW)) * Math.cos(2 * TAU * (phase - midPhase)) * moveW;
      let swingCos = Math.cos(TAU * (phase - duty * 0.5));
      sideShift -= lerp(0.022, 0.01, gait.rk) * swingCos * moveW, hipRoll = lerp(0.05, 0.035, gait.rk) * swingCos * moveW, hipTwist = lerp(0.08, 0.17 + 0.05 * sprintW, gait.rk) * Math.cos(TAU * phase) * moveW * (1 - 0.5 * backW) * (sideDot < 0 ? -1 : 1);
    }
    {
      let target = 0;
      this.gaitOn || (feet[0].mode === 3 ? target = 0.035 : feet[1].mode === 3 && (target = -0.035)), this._shift = damp(this._shift, target, 12, dt);
    }
    {
      let spring = this._land, accel = -spring.x * 150 - spring.v * 17;
      spring.v += accel * dt, spring.x = clamp(spring.x + spring.v * dt, -0.3, 0.05);
    }
    pelvisY += bob + Math.sin(this._br) * 3e-3 * (1 - moveW) + this._land.x + 0.03 * (1 - engage) * (1 - moveW) * (1 - crouchW), stand.P.copy(position).addScaledVector(pelvisRight, sideShift + this._shift).addScaledVector(forward, -0.06 * crouchW), stand.P.y += pelvisY + this._yo;
    {
      let cos = Math.cos(hipTwist), sin = Math.sin(hipTwist);
      stand.hip.copy(pelvisRight).multiplyScalar(cos).addScaledVector(pelvisForward, -sin), stand.hip.y -= hipRoll, stand.hip.normalize();
    }
    {
      let leanX = this._leanX, leanZ = this._leanZ, flinchX = this._flX, flinchZ = this._flZ, twist = this._flT, targetX = clamp(this.acc.x, -14, 14) * 95e-4, targetZ = clamp(this.acc.z, -14, 14) * 95e-4, accel = (targetX - leanX.x) * 170 - leanX.v * 13;
      leanX.v += accel * dt, leanX.x += leanX.v * dt, accel = (targetZ - leanZ.x) * 170 - leanZ.v * 13, leanZ.v += accel * dt, leanZ.x += leanZ.v * dt, accel = -flinchX.x * 260 - flinchX.v * 17, flinchX.v += accel * dt, flinchX.x = clamp(flinchX.x + flinchX.v * dt, -0.3, 0.3), accel = -flinchZ.x * 260 - flinchZ.v * 17, flinchZ.v += accel * dt, flinchZ.x = clamp(flinchZ.x + flinchZ.v * dt, -0.3, 0.3), accel = -twist.x * 240 - twist.v * 16, twist.v += accel * dt, twist.x = clamp(twist.x + twist.v * dt, -0.35, 0.35);
    }
    let lean = scratch.lean.copy(forward).multiplyScalar(0.14 + 0.32 * crouchW + 0.06 * sprintW - 0.26 * pitch * (1 - 0.5 * crouchW));
    lean.addScaledVector(moveDir, Math.min(speed, 7) * (0.02 + 0.034 * sprintW) * (this.back ? 0.25 : 1) * moveW), lean.x += this._leanX.x + this._flX.x, lean.z += this._leanZ.x + this._flZ.x;
    let spineDir = scratch.spine.copy(WORLD_UP).add(lean).normalize();
    stand.P.addScaledVector(lean, -0.1), stand.C.copy(stand.P).addScaledVector(spineDir, SPINE_LENGTH);
    let breath = Math.sin(this._br) * (1 + 1.9 * this._exert), throwT = this._throwT, throwW = throwT < 0 ? 0 : smooth01c(throwT / 0.12) * (1 - smooth01c((throwT - 0.6) / 0.24)), windUp = throwT < 0 ? 0 : smooth01c(throwT / 0.24) * (1 - smooth01c((throwT - 0.26) / 0.1)), followThrough = throwT < 0 ? 0 : smooth01c((throwT - 0.26) / 0.1) * (1 - smooth01c((throwT - 0.5) / 0.25)), lowered = Math.max((1 - engage) * (1 - sprintW), throwW * 0.85) * (1 - reloadW), neckDir = scratch.nd.copy(spineDir).addScaledVector(WORLD_UP, 0.35).addScaledVector(forward, -0.12 * pitch).normalize();
    stand.N.copy(stand.C).addScaledVector(neckDir, CHEST_TO_NECK);
    let shoulderYaw = lerp(this._pistol ? 0.1 : SHOULDER_YAW, this.off * 0.75, sprintW) - hipTwist * lerp(0.5, 1.5, sprintW) + this._flT.x - 0.6 * windUp + 0.5 * followThrough;
    stand.sh.copy(right).multiplyScalar(Math.cos(shoulderYaw)).addScaledVector(forward, -Math.sin(shoulderYaw)), stand.sh.y += hipRoll * 0.6, stand.sh.normalize();
    let headDir = scratch.hd.copy(WORLD_UP).addScaledVector(forward, 0.3 - 0.4 * pitch).addScaledVector(right, 0.2 * (1 - sprintW)).normalize();
    stand.H.copy(stand.N).addScaledVector(headDir, NECK_TO_HEAD);
    for (let side = 0; side < 2; side++) (side ? stand.AR : stand.AL).copy(feet[side].ankle);
    {
      let needDrop = 0;
      for (let side = 0; side < 2; side++) {
        let sign = side ? 1 : -1, ankle = side ? stand.AR : stand.AL, px = stand.P.x + stand.hip.x * sign * HIP_X - spineDir.x * HIP_JOINT_DEPTH, pz = stand.P.z + stand.hip.z * sign * HIP_X - spineDir.z * HIP_JOINT_DEPTH, py = stand.P.y + stand.hip.y * sign * HIP_X - spineDir.y * HIP_JOINT_DEPTH, offX = ankle.x - px, offZ = ankle.z - pz, reach = LEG_LENGTH * (LIMB_MAX_REACH - 6e-3), maxHipY = ankle.y + Math.sqrt(Math.max(reach * reach - offX * offX - offZ * offZ, 0.02));
        py - maxHipY > needDrop && (needDrop = py - maxHipY), py - maxHipY > 0.05 && feet[side].mode === 1 && feet[side].k > 0.3 && (this._warp = side);
      }
      needDrop = Math.min(needDrop, 0.38) * (1 - airW), this.drop = needDrop > this.drop ? Math.min(needDrop, this.drop + Math.max(2.4 * dt, (needDrop - this.drop) * 0.45)) : damp(this.drop, needDrop, 9, dt), stand.P.y -= this.drop, stand.C.y -= this.drop, stand.N.y -= this.drop, stand.H.y -= this.drop;
    }
    let kneeSpread = 0.2 + 0.5 * crouchW;
    stand.KL.copy(pelvisForward).addScaledVector(feet[0].dir, 0.6).addScaledVector(pelvisRight, -kneeSpread).addScaledVector(WORLD_UP, 0.12), stand.KR.copy(pelvisForward).addScaledVector(feet[1].dir, 0.6).addScaledVector(pelvisRight, kneeSpread).addScaledVector(WORLD_UP, 0.12);
    let pose = poseE;
    for (let index = 0; index < POSE_KEYS.length; index++) {
      let key = POSE_KEYS[index];
      pose[key].copy(stand[key]).multiplyScalar(standW);
    }
    if (slideW > 1e-3) {
      let sliding = poseB, slideDir = scratch.m.copy(speed > 0.5 ? moveDir : pelvisForward), slideSide = scratch.mr.set(-slideDir.z, 0, slideDir.x);
      sliding.P.copy(position).addScaledVector(slideDir, -0.06), sliding.P.y += 0.3, scratch.spine.copy(WORLD_UP).multiplyScalar(0.8).addScaledVector(slideDir, -0.6).addScaledVector(forward, 0.12).normalize(), sliding.C.copy(sliding.P).addScaledVector(scratch.spine, SPINE_LENGTH), scratch.nd.copy(scratch.spine).addScaledVector(WORLD_UP, 0.6).addScaledVector(forward, 0.25).normalize(), sliding.N.copy(sliding.C).addScaledVector(scratch.nd, CHEST_TO_NECK), scratch.hd.copy(WORLD_UP).addScaledVector(forward, 0.3 - 0.5 * pitch).addScaledVector(right, 0.25).normalize(), sliding.H.copy(sliding.N).addScaledVector(scratch.hd, NECK_TO_HEAD), sliding.sh.copy(right).multiplyScalar(Math.cos(SHOULDER_YAW)).addScaledVector(forward, -Math.sin(SHOULDER_YAW)), sliding.hip.copy(slideSide), sliding.AL.copy(position).addScaledVector(slideDir, 0.72).addScaledVector(slideSide, -0.07), sliding.AL.y += 0.12, sliding.AR.copy(position).addScaledVector(slideDir, 0.26).addScaledVector(slideSide, 0.15), sliding.AR.y += 0.1, sliding.KL.copy(WORLD_UP).multiplyScalar(0.5).addScaledVector(slideDir, 0.4).addScaledVector(slideSide, -0.3), sliding.KR.copy(WORLD_UP).addScaledVector(slideDir, 0.3).addScaledVector(slideSide, 0.35);
      for (let index = 0; index < POSE_KEYS.length; index++) {
        let key = POSE_KEYS[index];
        pose[key].addScaledVector(sliding[key], slideW);
      }
    }
    if (diveW + proneW > 1e-3) {
      let axis = this.axis, along = forward.dot(axis), belly = scratch.F.copy(forward).addScaledVector(axis, -along).addScaledVector(WORLD_UP, -along).normalize(), flank = scratch.Rv.crossVectors(belly, axis).normalize();
      if (diveW > 1e-3) {
        let diving = poseC, rise = clamp(this.vy / Math.max(speed, 3), -0.6, 0.6), bodyDir = scratch.a0.copy(axis).addScaledVector(WORLD_UP, rise).normalize();
        diving.P.copy(position).addScaledVector(axis, -0.12), diving.P.y += 0.32, scratch.spine.copy(bodyDir).addScaledVector(WORLD_UP, 0.08).normalize(), diving.C.copy(diving.P).addScaledVector(scratch.spine, SPINE_LENGTH), scratch.nd.copy(bodyDir).addScaledVector(WORLD_UP, 0.2).normalize(), diving.N.copy(diving.C).addScaledVector(scratch.nd, CHEST_TO_NECK), scratch.hd.copy(bodyDir).multiplyScalar(0.75).addScaledVector(WORLD_UP, 0.45).addScaledVector(forward, 0.3).normalize(), diving.H.copy(diving.N).addScaledVector(scratch.hd, NECK_TO_HEAD), diving.sh.copy(flank), diving.hip.copy(flank), diving.AL.copy(diving.P).addScaledVector(bodyDir, -0.8).addScaledVector(flank, -0.12).addScaledVector(belly, -0.02), diving.AR.copy(diving.P).addScaledVector(bodyDir, -0.76).addScaledVector(flank, 0.13).addScaledVector(belly, -0.11), diving.KL.copy(belly).addScaledVector(axis, 0.3), diving.KR.copy(belly).addScaledVector(axis, 0.3);
        for (let index = 0; index < POSE_KEYS.length; index++) {
          let key = POSE_KEYS[index];
          pose[key].addScaledVector(diving[key], diveW);
        }
      }
      if (proneW > 1e-3) {
        let prone = poseD, upright = Math.max(0, belly.y), level = 1 - Math.abs(belly.y);
        prone.P.copy(position).addScaledVector(axis, -0.12), prone.P.y += 0.13 + 0.04 * level, scratch.spine.copy(axis).addScaledVector(WORLD_UP, 0.2 + 0.25 * upright).normalize(), prone.C.copy(prone.P).addScaledVector(scratch.spine, SPINE_LENGTH), scratch.nd.copy(axis).multiplyScalar(1 - 0.4 * upright).addScaledVector(WORLD_UP, 0.4 + 0.4 * upright).normalize(), prone.N.copy(prone.C).addScaledVector(scratch.nd, CHEST_TO_NECK), scratch.hd.copy(axis).multiplyScalar(0.7 - upright).addScaledVector(WORLD_UP, 0.6 + 0.3 * upright).addScaledVector(forward, 0.2).normalize(), prone.H.copy(prone.N).addScaledVector(scratch.hd, NECK_TO_HEAD), prone.sh.copy(flank), prone.hip.copy(flank);
        let reach = lerp(0.76, 0.6, upright), spread = 0.14 + 0.05 * upright, handY = position.y + lerp(0.07, 0.09, upright) + 0.04 * level;
        prone.AL.copy(prone.P).addScaledVector(axis, -reach).addScaledVector(flank, -spread), prone.AL.y = handY, prone.AR.copy(prone.P).addScaledVector(axis, -reach * 0.92).addScaledVector(flank, spread), prone.AR.y = handY, prone.KL.copy(belly).multiplyScalar(0.3 + upright).addScaledVector(flank, -(1 - upright) * 0.8), prone.KR.copy(belly).multiplyScalar(0.3 + upright).addScaledVector(flank, (1 - upright) * 0.8);
        for (let index = 0; index < POSE_KEYS.length; index++) {
          let key = POSE_KEYS[index];
          pose[key].addScaledVector(prone[key], proneW);
        }
      }
    }
    let joints = this.joints, floorY = position.y + 0.04, hint = this._hint, spineUp = normalizeOr(scratch.cdir.subVectors(pose.C, pose.P), WORLD_UP);
    pose.C.copy(pose.P).addScaledVector(spineUp, SPINE_LENGTH);
    let chestUp = normalizeOr(scratch.ndir.subVectors(pose.N, pose.C), spineUp);
    pose.N.copy(pose.C).addScaledVector(chestUp, CHEST_TO_NECK);
    let shoulderSide = orthogonalizeOr(scratch.sh.copy(pose.sh), chestUp, right), hipSide = orthogonalizeOr(scratch.hip.copy(pose.hip), spineUp, pelvisRight), chestTop = scratch.mid.copy(pose.C).addScaledVector(chestUp, CHEST_DEPTH), kickSpring = this._kick;
    {
      let accel = -kickSpring.x * 300 - kickSpring.v * 34;
      kickSpring.v += accel * dt, kickSpring.x = clamp(kickSpring.x + kickSpring.v * dt, -0.3, 1.6);
    }
    let kickAmount = kickSpring.x, recoil = RECOIL[this.weaponId] || RECOIL.ar, pumpT = this._pumpT, pump = pumpT < 0 ? 0 : smooth01c((pumpT - 0.1) / 0.15) * (1 - smooth01c((pumpT - 0.3) / 0.2)), shoulderL = scratch.SL.copy(chestTop).addScaledVector(shoulderSide, -SHOULDER_X), shoulderR = scratch.SR.copy(chestTop).addScaledVector(shoulderSide, SHOULDER_X);
    shoulderR.addScaledVector(aimDir, -recoil.sh * kickAmount * (1 - sprintW)), shoulderL.addScaledVector(chestUp, 4e-3 * breath), shoulderR.addScaledVector(chestUp, 4e-3 * breath), scratch.v0.copy(pose.P).addScaledVector(spineUp, -HIP_JOINT_DEPTH);
    let hipL = scratch.HL.copy(scratch.v0).addScaledVector(hipSide, -HIP_X), hipR = scratch.HR.copy(scratch.v0).addScaledVector(hipSide, HIP_X);
    solveTwoBone(hipL, pose.AL, THIGH, SHIN, pose.KL, scratch.kL, scratch.fL, LIMB_MAX_REACH, LIMB_MIN_REACH), solveTwoBone(hipR, pose.AR, THIGH, SHIN, pose.KR, scratch.kR, scratch.fR, LIMB_MAX_REACH, LIMB_MIN_REACH);
    let reloadDur = state.reloadDur || (this.weaponId === "shotgun" ? 2.6 : 2.2), shotgun = this.weaponId === "shotgun", reload = clamp(this.reloadT / (reloadDur - 0.12), 0, 1), reloadBlend = reloadW, tilt = reloadBlend * (1 - smoothStep(0.86, 1, reload)), gunTarget = scratch.Ga;
    if (this._pistol) gunTarget.addVectors(shoulderL, shoulderR).multiplyScalar(0.5).addScaledVector(aimDir, 0.43 - 0.03 * kickAmount - 0.14 * tilt).addScaledVector(aimUp, 0.165 - this._sight.y + 3e-3 * breath - 0.06 * tilt);
    else {
      let pocket = scratch.pocket.copy(shoulderR).addScaledVector(shoulderSide, -0.105).addScaledVector(aimDir, 0.012);
      gunTarget.copy(pocket).addScaledVector(aimDir, this._stock - 0.014 - recoil.back * kickAmount - 0.04 * tilt).addScaledVector(aimUp, 0.15 - this._sight.y + 3e-3 * breath - 0.05 * tilt).addScaledVector(right, -0.02 * tilt);
    }
    if (gunTarget.y += this._land.x * 0.35, scratch.gz.copy(aimDir).multiplyScalar(-1), quatFromBasis(tmpQuatA, right, aimUp, scratch.gz), tmpQuatC.setFromAxisAngle(scratch.v1.set(1, 0, 0), recoil.rise * kickAmount + 0.3 * tilt + 0.05 * Math.sin(reload * 40) * reloadBlend * smoothStep(0.7, 0.74, reload) * smoothStep(0.8, 0.76, reload)), tmpQuatA.multiply(tmpQuatC), tmpQuatC.setFromAxisAngle(scratch.v1.set(0, 0, 1), -0.05 + 0.55 * tilt + 0.12 * pump), tmpQuatA.multiply(tmpQuatC), sprintW > 1e-3) {
      let up = scratch.cu.copy(chestUp), front = scratch.cfw.crossVectors(up, shoulderSide), bob = this.gaitOn ? Math.sin(2 * TAU * this.phase) : 0, sway = this.gaitOn ? Math.sin(TAU * this.phase) : 0;
      scratch.Gs.copy(pose.C).addScaledVector(shoulderSide, 0.1 + 0.03 * sway).addScaledVector(up, -0.05 + 0.02 * bob).addScaledVector(front, 0.21), scratch.gz.copy(front).multiplyScalar(-0.5).addScaledVector(shoulderSide, 0.62).addScaledVector(up, -0.6 - 0.07 * sway).normalize(), scratch.gy.copy(up).multiplyScalar(0.45).addScaledVector(shoulderSide, 0.55).addScaledVector(front, -0.25), scratch.gx.crossVectors(scratch.gy, scratch.gz).normalize(), scratch.gy.crossVectors(scratch.gz, scratch.gx), quatFromBasis(tmpQuatB, scratch.gx, scratch.gy, scratch.gz), this.gunPos.lerpVectors(gunTarget, scratch.Gs, sprintW), this.gunQuat.copy(tmpQuatA).slerp(tmpQuatB, sprintW);
    } else this.gunPos.copy(gunTarget), this.gunQuat.copy(tmpQuatA);
    lowered > 1e-3 && (scratch.gz.copy(forward).multiplyScalar(-0.75).addScaledVector(WORLD_UP, 0.66).addScaledVector(right, 0.26).normalize(), scratch.gx.crossVectors(WORLD_UP, scratch.gz).normalize(), scratch.gy.crossVectors(scratch.gz, scratch.gx), quatFromBasis(tmpQuatB, scratch.gx, scratch.gy, scratch.gz), scratch.Gs.copy(shoulderR).addScaledVector(shoulderSide, this._pistol ? -0.19 : -0.11).addScaledVector(WORLD_UP, this._pistol ? -0.24 : -0.07).addScaledVector(scratch.gz, -(this._pistol ? 0.3 : this._stock - 0.03)), this.gunPos.lerp(scratch.Gs, lowered), this.gunQuat.slerp(tmpQuatB, lowered));
    {
      let aimWeight = this._pistol ? 0 : (1 - sprintW) * (1 - 0.6 * tilt) * standW * (1 - lowered), eyePos = scratch.eye.copy(this._sight).applyQuaternion(this.gunQuat).add(this.gunPos).addScaledVector(aimDir, -0.085);
      eyePos.addScaledVector(right, -0.031).addScaledVector(aimUp, -0.014).addScaledVector(aimDir, -0.086);
      let toEye = normalizeOr(scratch.v0.subVectors(eyePos, pose.N), chestUp), headUpDir = scratch.hdir.subVectors(pose.H, pose.N);
      normalizeOr(headUpDir, chestUp), headUpDir.lerp(toEye, 0.85 * aimWeight), normalizeOr(headUpDir, chestUp);
      for (let iteration = 0; iteration < 2; iteration++) {
        let tilt = headUpDir.dot(chestUp);
        tilt < 0.8 && (headUpDir.addScaledVector(chestUp, (0.8 - tilt) * 1.6), headUpDir.normalize());
      }
      pose.H.copy(pose.N).addScaledVector(headUpDir, NECK_TO_HEAD);
      let lookYaw = 0, lookPitch = 0;
      state.aimYaw !== void 0 && (lookYaw = clamp(angleDelta(yaw, state.aimYaw), -0.6, 0.6)), state.look ? lookYaw = clamp(angleDelta(yaw, Math.atan2(-(state.look.x - position.x), -(state.look.z - position.z))), -1.1, 1.1) : engage < 0.6 && (lookYaw += (1 - engage) * (0.5 * Math.sin(this.time * 0.47 + this._br * 0.11) + 0.18 * Math.sin(this.time * 1.31)), lookPitch = (1 - engage) * 0.09 * Math.sin(this.time * 0.33)), this._hy = damp(this._hy, lookYaw, 7, dt), this._hp = damp(this._hp, lookPitch, 5, dt);
      {
        let cos = Math.cos(this._hy), sin = Math.sin(this._hy), gazePitch = pitch * lerp(0.4, 1, engage) + this._hp, cosPitch = Math.cos(gazePitch);
        hint.headFwd.copy(forward).multiplyScalar(cos * cosPitch).addScaledVector(right, -sin * cosPitch).addScaledVector(WORLD_UP, Math.sin(gazePitch) + 0.02 * kickAmount - 0.25 * tilt);
      }
      sprintW > 0.01 && hint.headFwd.lerp(scratch.v1.copy(moveDir).addScaledVector(WORLD_UP, -0.08), 0.5 * sprintW), normalizeOr(hint.headFwd, forward), hint.headUp.copy(WORLD_UP).addScaledVector(headUpDir, 0.9).addScaledVector(right, 0.1 * aimWeight), Math.abs(hint.headUp.dot(hint.headFwd)) > 0.98 && hint.headUp.copy(headUpDir);
    }
    let gunRot = this.gunQuat;
    hint.handQ[1].copy(gunRot).multiply(this._gripRq), hint.handQ[0].copy(gunRot).multiply(this._gripLq);
    let handR = scratch.palmR.copy(this._gripR).applyQuaternion(gunRot).add(this.gunPos), handL = scratch.palmL.copy(this._gripL).applyQuaternion(gunRot).add(this.gunPos), freeHand = 0;
    if (hint.magM = null, reloadBlend > 1e-3) {
      this._pistol ? scratch.mag.set(0, this._gripR.y - 0.085, this._gripR.z + 0.012) : scratch.mag.set(0, this._gripR.y - 0.105, this._gripR.z - 0.11), scratch.mag.applyQuaternion(gunRot).add(this.gunPos), scratch.pouch.copy(pose.P).addScaledVector(pelvisForward, 0.1).addScaledVector(pelvisRight, -0.19).addScaledVector(spineUp, 0.02), scratch.v2.copy(pose.C).addScaledVector(shoulderSide, -0.06).addScaledVector(scratch.cfw.crossVectors(chestUp, shoulderSide), 0.2).addScaledVector(spineUp, -0.1), scratch.a1.set(-0.03, 0.02, -0.06).applyQuaternion(gunRot).add(this.gunPos);
      let reach = scratch.v0;
      if (shotgun) {
        scratch.mag.set(0, this._gripR.y - 0.035, this._gripR.z - 0.13).applyQuaternion(gunRot).add(this.gunPos);
        let cycle = clamp(reload / 0.86, 0, 0.9999) * 4, stroke = cycle - Math.floor(cycle);
        reload >= 0.86 ? reach.lerpVectors(scratch.mag, handL, smooth01c((reload - 0.86) / 0.14)) : stroke < 0.42 ? reach.lerpVectors(cycle < 1 ? handL : scratch.mag, scratch.pouch, smooth01c(stroke / 0.42)) : stroke < 0.86 ? reach.lerpVectors(scratch.pouch, scratch.mag, smooth01c((stroke - 0.42) / 0.44)) : reach.copy(scratch.mag).addScaledVector(scratch.v1.set(0, 0, -1).applyQuaternion(gunRot), 0.03 * smooth01c((stroke - 0.86) / 0.14));
      } else reload < 0.12 ? reach.lerpVectors(handL, scratch.mag, smooth01c(reload / 0.12)) : reload < 0.18 ? reach.copy(scratch.mag) : reload < 0.36 ? reach.lerpVectors(scratch.mag, scratch.pouch, smooth01c((reload - 0.18) / 0.18)) : reload < 0.5 ? reach.lerpVectors(scratch.pouch, scratch.v2, smooth01c((reload - 0.36) / 0.14)) : reload < 0.56 ? reach.copy(scratch.v2) : reload < 0.72 ? reach.lerpVectors(scratch.v2, scratch.mag, smooth01c((reload - 0.56) / 0.16)) : reload < 0.78 ? reach.copy(scratch.mag) : reload < 0.86 ? reach.lerpVectors(scratch.mag, scratch.a1, smooth01c((reload - 0.78) / 0.08)) : reach.lerpVectors(scratch.a1, handL, smooth01c((reload - 0.86) / 0.14));
      freeHand = reloadBlend * smoothStep(0.02, 0.1, reload) * (1 - smoothStep(0.9, 1, reload)), handL.lerp(reach, reloadBlend), !shotgun && reload > 0.5 && reload < 0.745 && reloadBlend > 0.5 && (tmpQuatB.copy(gunRot), reload < 0.6 && tmpQuatB.slerp(tmpQuatC.setFromUnitVectors(scratch.v1.set(0, 1, 0), spineUp), 1 - (reload - 0.5) / 0.1), this._magM.compose(scratch.v1.copy(handL).addScaledVector(WORLD_UP, 0.03), tmpQuatB, UNIT_VEC), hint.magM = this._magM);
    }
    if (pump > 0 && handL.addScaledVector(scratch.v1.set(0, 0, 1).applyQuaternion(gunRot), 0.085 * pump), throwW > 1e-3) {
      scratch.v0.copy(shoulderL).addScaledVector(forward, -0.2).addScaledVector(WORLD_UP, 0.2).addScaledVector(shoulderSide, -0.1), scratch.v2.copy(shoulderL).addScaledVector(forward, 0.5).addScaledVector(WORLD_UP, 0.22).addScaledVector(shoulderSide, 0.05), scratch.v1.copy(shoulderL).addScaledVector(forward, 0.34).addScaledVector(WORLD_UP, -0.25).addScaledVector(shoulderSide, 0.12);
      let z0 = scratch.a1;
      throwT < 0.26 ? z0.lerpVectors(handL, scratch.v0, smooth01c(throwT / 0.24)) : throwT < 0.36 ? z0.lerpVectors(scratch.v0, scratch.v2, (throwT - 0.26) / 0.1) : throwT < 0.52 ? z0.lerpVectors(scratch.v2, scratch.v1, smooth01c((throwT - 0.36) / 0.16)) : z0.lerpVectors(scratch.v1, handL, smooth01c((throwT - 0.52) / 0.3)), handL.copy(z0), freeHand = Math.max(freeHand, throwW);
    }
    if (freeHand < 0.999 && !this._pistol) {
      let maxReach = (UPPER_ARM + CUFF_DISTANCE) * 0.9;
      scratch.v1.set(0, 0, 1).applyQuaternion(gunRot);
      for (let iteration = 0; iteration < 3; iteration++) {
        scratch.v2.set(0, -FOREARM_TO_CUFF, 0).applyQuaternion(hint.handQ[0]).add(handL).sub(shoulderL);
        let distance = scratch.v2.length();
        if (distance <= maxReach) break;
        let facing = scratch.v2.dot(scratch.v1) / distance;
        handL.addScaledVector(scratch.v1, Math.min((distance - maxReach) / Math.max(-facing, 0.35), 0.12) * (1 - freeHand));
      }
    }
    hint.handW[1] = standW > 0.5 ? 1 : standW * 2, hint.handW[0] = hint.handW[1] * (1 - freeHand), hint.handP[1].copy(handR), hint.handP[0].copy(handL);
    let wristR = scratch.wR.set(0, -FOREARM_TO_CUFF, 0).applyQuaternion(hint.handQ[1]).add(handR), wristL = scratch.wL.set(0, -FOREARM_TO_CUFF, 0).applyQuaternion(hint.handQ[0]).add(handL);
    freeHand > 1e-3 && wristL.lerp(scratch.v1.copy(handL).addScaledVector(scratch.v2.subVectors(handL, shoulderL).normalize(), -FOREARM_TO_CUFF), freeHand);
    let lyingWeight = diveW + proneW;
    scratch.pole.copy(WORLD_UP).multiplyScalar(-1).addScaledVector(shoulderSide, 0.62).addScaledVector(aimDir, -0.25), lyingWeight > 1e-3 && scratch.pole.lerp(scratch.v1.copy(chestUp).multiplyScalar(-1).addScaledVector(WORLD_UP, -0.3).addScaledVector(shoulderSide, 0.2), lyingWeight), solveTwoBone(shoulderR, wristR, UPPER_ARM, CUFF_DISTANCE, scratch.pole, scratch.eR, scratch.v0, 0.985), scratch.v1.subVectors(scratch.v0, scratch.eR).normalize(), scratch.a0.copy(scratch.eR).addScaledVector(scratch.v1, FOREARM), scratch.pole.copy(WORLD_UP).multiplyScalar(-1).addScaledVector(shoulderSide, -0.38).addScaledVector(aimDir, 0.05), lyingWeight > 1e-3 && scratch.pole.lerp(scratch.v1.copy(chestUp).multiplyScalar(-1).addScaledVector(WORLD_UP, -0.3).addScaledVector(shoulderSide, -0.2), lyingWeight), solveTwoBone(shoulderL, wristL, UPPER_ARM, CUFF_DISTANCE, scratch.pole, scratch.eL, scratch.v0, 0.985), scratch.v1.subVectors(scratch.v0, scratch.eL).normalize(), scratch.a1.copy(scratch.eL).addScaledVector(scratch.v1, FOREARM), scratch.eL.y < floorY && (scratch.eL.y = floorY), scratch.eR.y < floorY && (scratch.eR.y = floorY), scratch.kL.y < floorY && (scratch.kL.y = floorY), scratch.kR.y < floorY && (scratch.kR.y = floorY), writeJoint(joints, JOINTS.head, pose.H), writeJoint(joints, JOINTS.neck, pose.N), writeJoint(joints, JOINTS.chest, pose.C), writeJoint(joints, JOINTS.pelvis, pose.P), writeJoint(joints, JOINTS.lShoulder, shoulderL), writeJoint(joints, JOINTS.lElbow, scratch.eL), writeJoint(joints, JOINTS.lHand, scratch.a1), writeJoint(joints, JOINTS.rShoulder, shoulderR), writeJoint(joints, JOINTS.rElbow, scratch.eR), writeJoint(joints, JOINTS.rHand, scratch.a0), writeJoint(joints, JOINTS.lHip, hipL), writeJoint(joints, JOINTS.lKnee, scratch.kL), writeJoint(joints, JOINTS.lFoot, scratch.fL), writeJoint(joints, JOINTS.rHip, hipR), writeJoint(joints, JOINTS.rKnee, scratch.kR), writeJoint(joints, JOINTS.rFoot, scratch.fR), hint.footW = standW;
    for (let side = 0; side < 2; side++) {
      let foot = feet[side], cos = Math.cos(foot.pitch), sin = Math.sin(foot.pitch);
      hint.footU[side].copy(WORLD_UP).multiplyScalar(cos).addScaledVector(foot.dir, -sin), hint.footF[side].copy(foot.dir).multiplyScalar(cos).addScaledVector(WORLD_UP, sin), hint.toeBend[side] = foot.toe;
      let hip = side ? hipR : hipL, ankle = side ? scratch.fR : scratch.fL, knee = side ? scratch.kR : scratch.kL;
      foot.ext = hip.distanceTo(ankle) / LEG_LENGTH, scratch.v0.subVectors(hip, knee), scratch.v1.subVectors(ankle, knee), foot.knee = Math.acos(clamp(scratch.v0.dot(scratch.v1) / (THIGH * SHIN), -1, 1));
    }
    {
      let velocities = this.jointVel, previous = this._pj, invDt = this._pjOk ? 1 / dt : 0;
      for (let offset = 0; offset < 48; offset += 3) {
        let vx = (joints[offset] - previous[offset]) * invDt - velocity.x * (invDt ? 1 : 0), vy = (joints[offset + 1] - previous[offset + 1]) * invDt, vz = (joints[offset + 2] - previous[offset + 2]) * invDt - velocity.z * (invDt ? 1 : 0), magnitude = Math.hypot(vx, vy, vz), damping = (magnitude > 4 ? 4 / magnitude : 1) * 0.7;
        velocities[offset] = velocity.x + vx * damping, velocities[offset + 1] = vy * damping, velocities[offset + 2] = velocity.z + vz * damping, previous[offset] = joints[offset], previous[offset + 1] = joints[offset + 1], previous[offset + 2] = joints[offset + 2];
      }
      this._pjOk = true;
    }
    this._aimX = forward.x, this._aimZ = forward.z, this._hinted = true, this.renderFromJoints(), this._hinted = false;
  }
  get hints() {
    return this._hint;
  }
  renderHinted() {
    this._hinted = true, this.renderFromJoints(), this._hinted = false;
  }
  renderFromJoints() {
    let joints = this.joints, hinted = this._hinted, matrices = this._mats, bones = this._bones;
    if (hinted) poseSkeleton(joints, this._hint, matrices), this._resOn = 1;
    else {
      let residual = this._res;
      if (this._resOn === 1) for (let index = 0; index < 7; index++) residual.last[index].copy(matrices[RESIDUAL_BONES[index]]);
      if (poseSkeleton(joints, null, matrices), this._resOn === 1) {
        for (let index = 0; index < 7; index++) tmpMatrix.copy(matrices[RESIDUAL_BONES[index]]).invert().multiply(residual.last[index]), tmpMatrix.decompose(residual.p[index], residual.q[index], scratch.v0);
        this._resOn = 2, residual.t0 = nowMs();
      }
      if (this._resOn === 2) {
        let blend = 1 - smooth01c((nowMs() - residual.t0) / 340);
        if (blend <= 0) this._resOn = 0;
        else for (let index = 0; index < 7; index++) tmpQuatA.identity().slerp(residual.q[index], blend), scratch.v0.copy(residual.p[index]).multiplyScalar(blend), tmpMatrix.compose(scratch.v0, tmpQuatA, UNIT_VEC), matrices[RESIDUAL_BONES[index]].multiply(tmpMatrix);
      }
    }
    for (let index = 0; index < BONE_COUNT; index++) {
      let bone = bones[index];
      bone.matrix.copy(matrices[index]), bone.matrixWorldNeedsUpdate = true;
    }
    this.gun && !hinted && (tmpQuatA.setFromRotationMatrix(matrices[BONE.hand + 7]), this.gunQuat.copy(tmpQuatA).multiply(tmpQuatB.copy(this._gripRq).invert()), this.gunPos.setFromMatrixPosition(matrices[BONE.hand + 7]).sub(scratch.v0.copy(this._gripR).applyQuaternion(this.gunQuat))), this._placeGun();
    let hitboxes = this.hit, pelvis = readJoint(joints, JOINTS.pelvis, scratch.a0), neck = readJoint(joints, JOINTS.neck, scratch.a1), head = readJoint(joints, JOINTS.head, scratch.v0);
    scratch.v1.subVectors(head, neck), normalizeOr(scratch.v1, WORLD_UP), hitboxes[0].a.copy(neck).addScaledVector(scratch.v1, 0.07), hitboxes[0].b.copy(head).addScaledVector(scratch.v1, 0.03), hitboxes[1].a.copy(pelvis), hitboxes[1].b.copy(neck), readJoint(joints, JOINTS.lFoot, scratch.v1), readJoint(joints, JOINTS.rFoot, scratch.v2), hitboxes[2].a.addVectors(scratch.v1, scratch.v2).multiplyScalar(0.5), hitboxes[2].b.copy(pelvis);
  }
};
var OPERATOR_INTERNALS = { ik2: solveTwoBone, rock: footPivotOffset, herm5: swingSpline, tab: sampleCurve, safeNorm: normalizeOr, ortho: orthogonalizeOr, quatFromBasis: quatFromBasis, G_V: SPEED_KEYS, G_DUTY: DUTY_BY_SPEED, G_FREQ: CADENCE_BY_SPEED, S_V: GAIT_SPEEDS, S_YA: SWING_LIFT_EARLY, S_YB: SWING_LIFT_MID, S_YC: SWING_LIFT_LATE, S_RE: SWING_OVERREACH, S_XA: SWING_X_EARLY, S_XB: SWING_X_MID, S_TH: HEEL_STRIKE_PITCH, S_PH: PUSH_OFF_PITCH, S_KL: STEP_AHEAD };
var DOG = { bodyLen: 0.8, bodyW: 0.24, bodyH: 0.16, hipZ: 0.3, hipX: 0.125, hipOut: 0.075, upper: 0.32, lower: 0.34, foot: 0.035, stand: 0.56, rest: 0.13, tail: 0.11 }, LEG_NAMES = ["FL", "FR", "HL", "HR"], sideSign = (index) => index % 2 === 0 ? -1 : 1, isFrontLeg = (index) => index < 2, DOG_BONES = [{ name: "body", parent: -1, at: [0, DOG.stand, 0] }, ...LEG_NAMES.flatMap((name, index) => [{ name: "hip" + name, parent: 0, at: [sideSign(index) * DOG.hipX, 0, isFrontLeg(index) ? -DOG.hipZ : DOG.hipZ] }, { name: "upper" + name, parent: 1 + index * 3, at: [sideSign(index) * DOG.hipOut, 0, 0] }, { name: "lower" + name, parent: 2 + index * 3, at: [0, -DOG.upper, 0] }]), { name: "neck", parent: 0, at: [0, 0.05, -0.4] }, { name: "head", parent: 13, at: [0, 0.06, -0.1] }, { name: "jaw", parent: 14, at: [0, -0.03, -0.06] }, { name: "earL", parent: 14, at: [-0.05, 0.045, 0.02] }, { name: "earR", parent: 14, at: [0.05, 0.045, 0.02] }, { name: "tail1", parent: 0, at: [0, 0.07, 0.38] }, { name: "tail2", parent: 18, at: [0, 0.07, 0.085] }, { name: "tail3", parent: 19, at: [0, 0.07, 0.085] }], DOG_BONE = Object.fromEntries(DOG_BONES.map((name, index) => [name.name, index])), DOG_BONE_COUNT = DOG_BONES.length, DOG_LIMITS = { a: [-0.45, 0.9], p: [-2.7, 1.7], k: [0.08, 2.8], neckYaw: 1.2, neckPitch: [-1.1, 0.9], headYaw: 0.9, headPitch: [-0.9, 0.8], headRoll: 0.6, jaw: [0, 0.75], ear: [-0.9, 0.7] };
function makeDogPose() {
  return { pos: new THREE.Vector3(0, DOG.stand, 0), quat: new THREE.Quaternion(), leg: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]], neck: [0, 0], head: [0, 0, 0], jaw: 0, ears: [0, 0], tail: [[0, 0], [0, 0], [0, 0]] };
}
function copyDogPose(out, source) {
  out.pos.copy(source.pos), out.quat.copy(source.quat);
  for (let index = 0; index < 4; index++) out.leg[index][0] = source.leg[index][0], out.leg[index][1] = source.leg[index][1], out.leg[index][2] = source.leg[index][2];
  out.neck[0] = source.neck[0], out.neck[1] = source.neck[1], out.head[0] = source.head[0], out.head[1] = source.head[1], out.head[2] = source.head[2], out.jaw = source.jaw, out.ears[0] = source.ears[0], out.ears[1] = source.ears[1];
  for (let index = 0; index < 3; index++) out.tail[index][0] = source.tail[index][0], out.tail[index][1] = source.tail[index][1];
  return out;
}
function createDogBones() {
  let bones = DOG_BONES.map((def) => {
    let bone = new THREE.Bone();
    return bone.name = def.name, bone.position.set(def.at[0], def.at[1], def.at[2]), bone;
  });
  return DOG_BONES.forEach((def, index) => {
    def.parent >= 0 && bones[def.parent].add(bones[index]);
  }), bones;
}
var DOG_X_AXIS = new THREE.Vector3(1, 0, 0), DOG_Z_AXIS = new THREE.Vector3(0, 0, 1), dogEuler = new THREE.Euler(0, 0, 0, "YXZ");
function applyDogPose(bones, pose) {
  bones[0].position.copy(pose.pos), bones[0].quaternion.copy(pose.quat);
  for (let index = 0; index < 4; index++) {
    let [roll, upper, knee] = pose.leg[index], base = 1 + index * 3;
    bones[base].quaternion.setFromAxisAngle(DOG_Z_AXIS, sideSign(index) * roll), bones[base + 1].quaternion.setFromAxisAngle(DOG_X_AXIS, upper), bones[base + 2].quaternion.setFromAxisAngle(DOG_X_AXIS, knee);
  }
  bones[DOG_BONE.neck].quaternion.setFromEuler(dogEuler.set(pose.neck[1], pose.neck[0], 0, "YXZ")), bones[DOG_BONE.head].quaternion.setFromEuler(dogEuler.set(pose.head[1], pose.head[0], pose.head[2], "YXZ")), bones[DOG_BONE.jaw].quaternion.setFromAxisAngle(DOG_X_AXIS, -pose.jaw), bones[DOG_BONE.earL].quaternion.setFromAxisAngle(DOG_X_AXIS, pose.ears[0]), bones[DOG_BONE.earR].quaternion.setFromAxisAngle(DOG_X_AXIS, pose.ears[1]);
  for (let index = 0; index < 3; index++) bones[DOG_BONE.tail1 + index].quaternion.setFromEuler(dogEuler.set(pose.tail[index][1], pose.tail[index][0], 0, "YXZ"));
}
var clampDog = (value, min, max) => value < min ? min : value > max ? max : value;
function dogFootPosition(leg, angles, out) {
  let side = sideSign(leg), roll = angles[0] * side, upper = angles[1], lower = angles[1] + angles[2], offset = side * DOG.hipOut, dropY = -DOG.upper * Math.cos(upper) - DOG.lower * Math.cos(lower), reachZ = -DOG.upper * Math.sin(upper) - DOG.lower * Math.sin(lower), cos = Math.cos(roll), sin = Math.sin(roll);
  return out.set(side * DOG.hipX + offset * cos - dropY * sin, offset * sin + dropY * cos, (isFrontLeg(leg) ? -DOG.hipZ : DOG.hipZ) + reachZ);
}
function solveDogLeg(leg, target, out) {
  let side = sideSign(leg), upperLen = DOG.upper, lowerLen = DOG.lower, toX = target.x - side * DOG.hipX, toY = target.y, toZ = target.z - (isFrontLeg(leg) ? -DOG.hipZ : DOG.hipZ), radial = Math.max(Math.hypot(toX, toY), DOG.hipOut + 1e-4), angle = Math.atan2(toX, -toY), roll = side * (angle - Math.asin(clampDog(side * DOG.hipOut / radial, -1, 1)));
  roll = clampDog(roll, DOG_LIMITS.a[0], DOG_LIMITS.a[1]);
  let planeY = -Math.sqrt(Math.max(1e-8, radial * radial - DOG.hipOut * DOG.hipOut)), distance = Math.hypot(planeY, toZ), clamped = clampDog(distance, Math.abs(upperLen - lowerLen) + 0.02, upperLen + lowerLen - 4e-3), pitch = Math.atan2(-toZ, -planeY), hipBend = Math.acos(clampDog((upperLen * upperLen + clamped * clamped - lowerLen * lowerLen) / (2 * upperLen * clamped), -1, 1)), kneeBend = Math.acos(clampDog((upperLen * upperLen + lowerLen * lowerLen - clamped * clamped) / (2 * upperLen * lowerLen), -1, 1));
  return out[0] = roll, out[1] = clampDog(pitch - hipBend, DOG_LIMITS.p[0], DOG_LIMITS.p[1]), out[2] = clampDog(Math.PI - kneeBend, DOG_LIMITS.k[0], DOG_LIMITS.k[1]), Math.abs(distance - clamped);
}
var footTarget = new THREE.Vector3();
function standingPose(pose = makeDogPose(), height = DOG.stand, splay = 0.02) {
  pose.pos.set(0, height, 0), pose.quat.identity();
  for (let leg = 0; leg < 4; leg++) solveDogLeg(leg, footTarget.set(sideSign(leg) * (DOG.hipX + DOG.hipOut + splay), -height + DOG.foot, isFrontLeg(leg) ? -DOG.hipZ : DOG.hipZ), pose.leg[leg]);
  return pose.neck[0] = 0, pose.neck[1] = 0.25, pose.head[0] = 0, pose.head[1] = -0.15, pose.head[2] = 0, pose.jaw = 0, pose.ears[0] = pose.ears[1] = 0.15, pose.tail[0][0] = pose.tail[1][0] = pose.tail[2][0] = 0, pose.tail[0][1] = 0.1, pose.tail[1][1] = 0.05, pose.tail[2][1] = 0, pose;
}
function restingPose(pose = makeDogPose()) {
  pose.pos.set(0, DOG.rest, 0), pose.quat.identity();
  for (let leg = 0; leg < 4; leg++) solveDogLeg(leg, footTarget.set(sideSign(leg) * (DOG.hipX + DOG.hipOut + 0.03), -DOG.rest + DOG.foot, (isFrontLeg(leg) ? -DOG.hipZ : DOG.hipZ) + 0.24), pose.leg[leg]);
  return pose.neck[0] = 0, pose.neck[1] = -0.3, pose.head[0] = 0, pose.head[1] = -0.15, pose.head[2] = 0, pose.jaw = 0, pose.ears[0] = pose.ears[1] = -0.8, pose.tail[0][0] = pose.tail[1][0] = pose.tail[2][0] = 0, pose.tail[0][1] = -1.5, pose.tail[1][1] = -0.9, pose.tail[2][1] = -0.5, pose;
}
var DOG_HITBOXES = [{ part: "torso", bone: "body", a: [0, 0.01, -0.29], b: [0, 0.01, 0.29], r: 0.175 }, { part: "head", bone: "head", a: [0, 0, -0.03], b: [0, 0, -0.15], r: 0.105 }];
function makeDogHitboxes() {
  return DOG_HITBOXES.map((hitbox) => ({ part: hitbox.part, a: new THREE.Vector3(), b: new THREE.Vector3(), r: hitbox.r }));
}
function updateDogHitboxes(bones, out) {
  for (let index = 0; index < DOG_HITBOXES.length; index++) {
    let def = DOG_HITBOXES[index], matrix = bones[DOG_BONE[def.bone]].matrixWorld;
    out[index].a.set(def.a[0], def.a[1], def.a[2]).applyMatrix4(matrix), out[index].b.set(def.b[0], def.b[1], def.b[2]).applyMatrix4(matrix);
  }
  return out;
}
var TAU_DOG = Math.PI * 2, dogTextureCache = null, DOG_HEADLESS = typeof document > "u";
function tiledTexture(data, size, srgb = false) {
  let texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  return texture.wrapS = texture.wrapT = THREE.RepeatWrapping, texture.generateMipmaps = true, texture.minFilter = THREE.LinearMipmapLinearFilter, texture.magFilter = THREE.LinearFilter, texture.anisotropy = 8, srgb && (texture.colorSpace = THREE.SRGBColorSpace), texture.needsUpdate = true, texture;
}
function heightToNormals2(heights, size, strength, out, channel) {
  for (let row = 0; row < size; row++) for (let col = 0; col < size; col++) {
    let left = (col + size - 1) % size, right = (col + 1) % size, above = (row + size - 1) % size, below = (row + 1) % size, gradX = (heights[row * size + right] - heights[row * size + left]) * strength, gradY = (heights[below * size + col] - heights[above * size + col]) * strength, invLength = 1 / Math.hypot(gradX, gradY, 1), offset = (row * size + col) * 4 + channel;
    out[offset] = Math.round((-gradX * invLength * 0.5 + 0.5) * 255), out[offset + 1] = Math.round((-gradY * invLength * 0.5 + 0.5) * 255);
  }
}
function tileNoise(size, cells, octaves, rng, gain = 0.5) {
  let out = new Float32Array(size * size), amplitude = 1, total = 0;
  for (let index = 0; index < octaves; index++, cells *= 2, amplitude *= gain) {
    let grid = new Float32Array(cells * cells);
    for (let index = 0; index < grid.length; index++) grid[index] = rng();
    let cell0 = new Int32Array(size), cell1 = new Int32Array(size), weight = new Float32Array(size);
    for (let index = 0; index < size; index++) {
      let position = index / size * cells, floor = Math.floor(position), frac = position - floor;
      cell0[index] = floor % cells, cell1[index] = (floor + 1) % cells, weight[index] = frac * frac * (3 - 2 * frac);
    }
    for (let index = 0; index < size; index++) {
      let row0 = cell0[index] * cells, row1 = cell1[index] * cells, fy = weight[index], rowOffset = index * size;
      for (let col = 0; col < size; col++) {
        let v00 = grid[row0 + cell0[col]], v10 = grid[row0 + cell1[col]], v01 = grid[row1 + cell0[col]], v11 = grid[row1 + cell1[col]], fx = weight[col], top = v00 + (v10 - v00) * fx;
        out[rowOffset + col] += amplitude * (top + (v01 + (v11 - v01) * fx - top) * fy);
      }
    }
    total += amplitude;
  }
  for (let index = 0; index < out.length; index++) out[index] /= total;
  return out;
}
function dogDetailTexture() {
  let data = new Uint8Array(262144), heights = new Float32Array(256 * 256), rng = seededRng(77), grain = new Float32Array(256 * 256);
  for (let index = 0; index < grain.length; index++) grain[index] = rng();
  {
    let coarse = tileNoise(256, 51, 2, rng), fine = tileNoise(256, 116, 1, rng);
    for (let cellX = 0; cellX < heights.length; cellX++) heights[cellX] = coarse[cellX] * 1.5 + fine[cellX] * 0.55 + grain[cellX] * 0.22;
  }
  heightToNormals2(heights, 256, 1.5, data, 0);
  let cell = 16;
  for (let index = 0; index < 256; index++) for (let col = 0; col < 256; col++) {
    let cellX = Math.floor(col / cell), cellY = Math.floor(index / cell), localU = col % cell / cell - 0.5, localV = index % cell / cell - 0.5, vertical = (cellX + cellY & 3) < 2, across = vertical ? localU : localV, along = vertical ? localV : localU, weave = Math.cos(across * Math.PI) * 1 + 0.16 * Math.cos(along * Math.PI * 0.9) + 0.07 * Math.sin((vertical ? col : index) * 2.4 + grain[index * 256 + col] * 2);
    heights[index * 256 + col] = weave + (vertical ? 0.12 : 0);
  }
  return heightToNormals2(heights, 256, 1.25, data, 2), tiledTexture(data, 256);
}
function dogMaskTexture() {
  let data = new Uint8Array(262144), rng = seededRng(1234), noiseA = tileNoise(256, 6, 4, rng), noiseB = tileNoise(256, 21, 3, rng), noiseC = tileNoise(256, 30, 3, rng), noiseD = tileNoise(256, 52, 2, rng), noiseE = tileNoise(256, 4, 4, rng), noiseF = tileNoise(256, 9, 3, rng), scratches = new Float32Array(256 * 256);
  for (let scratch = 0; scratch < 150; scratch++) {
    let px = rng() * 256, py = rng() * 256, angle = rng() * TAU_DOG, length = 5 + rng() * rng() * 70, dirX = Math.cos(angle), dirY = Math.sin(angle), strength = 0.35 + rng() * 0.65, curve = (rng() - 0.5) * 0.02, stepX = dirX, stepY = dirY;
    for (let step = 0; step < length; step++) {
      let pixel = ((py | 0) + 256) % 256 * 256 + ((px | 0) + 256) % 256;
      scratches[pixel] = Math.max(scratches[pixel], strength * (1 - Math.abs(step / length - 0.5) * 1.2)), px += stepX, py += stepY;
      let turned = stepX - stepY * curve;
      stepY = stepY + stepX * curve, stepX = turned;
    }
  }
  let cellCount = 9, cellSize = 256 / cellCount, jitterX = new Float32Array(cellCount * cellCount), jitterY = new Float32Array(cellCount * cellCount);
  for (let row = 0; row < cellCount * cellCount; row++) jitterX[row] = 0.15 + rng() * 0.7, jitterY[row] = 0.15 + rng() * 0.7;
  for (let row = 0; row < 256; row++) for (let col = 0; col < 256; col++) {
    let index = row * 256 + col, offset = index * 4, value = noiseA[index] * 0.65 + noiseB[index] * 0.35;
    data[offset] = Math.max(0, Math.min(255, (0.5 + (value - 0.5) * 2.3) * 255));
    let grime = noiseC[index] * 0.62 + (1 - Math.abs(2 * noiseD[index] - 1)) * 0.38, wear = Math.max(0, Math.min(1, (grime - 0.52) * 3 + 0.5));
    data[offset + 1] = Math.max(0, Math.min(255, Math.max(wear * 0.86, scratches[row * 256 + col]) * 255));
    let patchA = noiseE[index], ridge = 1 - Math.abs(2 * noiseF[index] - 1);
    data[offset + 2] = Math.max(0, Math.min(255, (0.5 + (patchA * 0.7 + ridge * 0.3 - 0.5) * 2.4) * 255));
    let gx = col / cellSize, gy = row / cellSize, cx = Math.floor(gx), cy = Math.floor(gy), nearest = 9, second = 9;
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      let ix = ((cx + ox) % cellCount + cellCount) % cellCount, iy = ((cy + oy) % cellCount + cellCount) % cellCount, cell = iy * cellCount + ix, toX = cx + ox + jitterX[cell] - gx, toY = cy + oy + jitterY[cell] - gy, distance = Math.hypot(toX, toY);
      distance < nearest ? (second = nearest, nearest = distance) : distance < second && (second = distance);
    }
    let edge = (second - nearest) * cellSize;
    data[offset + 3] = Math.max(0, Math.min(255, (1 - edge / 1.6) * 255));
  }
  return tiledTexture(data, 256);
}
var MARK_WHITE = "#e4e1d6", MARK_YELLOW = "#e0b21c", MARK_BLACK = "#131313", MARK_RED = "#c23a2a", MARK_GREY = "#9a9da1";
function dogMarkingAtlas() {
  let cells = {};
  if (DOG_HEADLESS) return { tex: null, cells: new Proxy({}, { get: () => [0, 0, 0, 0, 1] }) };
  let canvas = createCanvas(2048, 1024), ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.clearRect(0, 0, 2048, 1024), ctx.textBaseline = "middle";
  let fontOf = (name, width = 700) => `${width} ${name}px Bahnschrift, "Segoe UI", Arial, sans-serif`, cursorX = 8, cursorY = 8, rowHeight = 0, addCell = (name, width, height, draw) => {
    if (cursorX + width > 2044 && (cursorX = 8, cursorY += rowHeight + 8, rowHeight = 0), cursorY + height > 1024) throw new Error("k9: marking atlas is full at " + name);
    ctx.save(), ctx.translate(cursorX, cursorY), ctx.beginPath(), ctx.rect(0, 0, width, height), ctx.clip(), ctx.fillStyle = MARK_WHITE, ctx.strokeStyle = MARK_WHITE, ctx.lineWidth = 4, ctx.textAlign = "left", draw(width, height), ctx.restore(), cells[name] = [cursorX / 2048, 1 - (cursorY + height) / 1024, (cursorX + width) / 2048, 1 - cursorY / 1024, width / height], cursorX += width + 8, rowHeight = Math.max(rowHeight, height);
  }, drawText = (text, size, x, y, weight = 700, color = null, spacing = 0) => {
    if (ctx.font = fontOf(size, weight), color && (ctx.fillStyle = color), spacing) try {
      ctx.letterSpacing = spacing + "px";
    } catch {
    }
    if (ctx.fillText(text, x, y), spacing) try {
      ctx.letterSpacing = "0px";
    } catch {
    }
  }, stencilText = (text, size, x, y, unused, spacing = 4) => {
    drawText(text, size, x, y, 700, MARK_WHITE, spacing), ctx.save(), ctx.globalCompositeOperation = "destination-out";
    let width = ctx.measureText(text).width + spacing * text.length;
    for (let index = 0.5; index < text.length; index++) ctx.fillRect(x + width * index / text.length - size * 0.035, y - size * 0.6, size * 0.07, size * 1.2);
    ctx.restore();
  }, drawBolt = (x, y, size, color) => {
    ctx.fillStyle = color, ctx.beginPath(), ctx.moveTo(x + 0.18 * size, y - 0.5 * size), ctx.lineTo(x - 0.28 * size, y + 0.06 * size), ctx.lineTo(x - 0.02 * size, y + 0.06 * size), ctx.lineTo(x - 0.2 * size, y + 0.5 * size), ctx.lineTo(x + 0.3 * size, y - 0.1 * size), ctx.lineTo(x + 0.04 * size, y - 0.1 * size), ctx.closePath(), ctx.fill();
  }, drawWarning = (x, y, size, fill, stroke) => {
    ctx.beginPath(), ctx.moveTo(x, y - size * 0.58), ctx.lineTo(x + size * 0.6, y + size * 0.46), ctx.lineTo(x - size * 0.6, y + size * 0.46), ctx.closePath(), ctx.fillStyle = fill, ctx.fill(), ctx.lineJoin = "round", ctx.lineWidth = size * 0.09, ctx.strokeStyle = stroke, ctx.stroke();
  }, drawArrow = (x0, y0, x1, y1, head = 10) => {
    let angle = Math.atan2(y1 - y0, x1 - x0);
    ctx.beginPath(), ctx.moveTo(x0, y0), ctx.lineTo(x1 - Math.cos(angle) * head, y1 - Math.sin(angle) * head), ctx.stroke(), ctx.beginPath(), ctx.moveTo(x1, y1), ctx.lineTo(x1 - Math.cos(angle - 0.5) * head * 2, y1 - Math.sin(angle - 0.5) * head * 2), ctx.lineTo(x1 - Math.cos(angle + 0.5) * head * 2, y1 - Math.sin(angle + 0.5) * head * 2), ctx.closePath(), ctx.fill();
  }, drawStripes = (width, height, pitch = 44) => {
    ctx.fillStyle = MARK_YELLOW, ctx.fillRect(0, 0, width, height), ctx.fillStyle = MARK_BLACK;
    for (let x = -height; x < width + height; x += pitch) ctx.beginPath(), ctx.moveTo(x, height), ctx.lineTo(x + pitch / 2, height), ctx.lineTo(x + pitch / 2 + height, 0), ctx.lineTo(x + height, 0), ctx.closePath(), ctx.fill();
  };
  addCell("brand", 760, 150, (width, height) => {
    stencilText("GH-ARMS", 104, 6, 80, width, 5), ctx.fillStyle = MARK_WHITE, ctx.fillRect(578, 26, 8, 104), drawText("K9", 92, 604, 62, 700, MARK_WHITE), drawText("UNIT", 40, 608, 122, 700, MARK_WHITE, 6);
  }), addCell("unit", 500, 190, () => {
    stencilText("K9-07", 150, 6, 100, 0, 6);
  }), addCell("unitSm", 240, 84, () => {
    drawText("K9-07", 76, 4, 44, 700, MARK_WHITE, 2);
  }), addCell("chev", 150, 150, () => {
    ctx.lineWidth = 16, ctx.lineJoin = "miter";
    for (let index = 0; index < 3; index++) ctx.beginPath(), ctx.moveTo(20, 46 + index * 36), ctx.lineTo(75, 14 + index * 36), ctx.lineTo(130, 46 + index * 36), ctx.stroke();
  }), addCell("plate", 520, 230, (width, height) => {
    ctx.fillStyle = "#b9b3a2", ctx.fillRect(0, 0, width, height), ctx.strokeStyle = MARK_BLACK, ctx.lineWidth = 4, ctx.strokeRect(8, 8, width - 16, height - 16), drawText("GH-ARMS  TACTICAL ROBOTICS", 28, 22, 34, 700, MARK_BLACK), ctx.fillStyle = MARK_BLACK, ctx.fillRect(22, 54, width - 44, 3), drawText("MODEL", 19, 22, 80, 600, MARK_BLACK), drawText('K9-MK2 "WARDEN"', 26, 130, 80, 700, MARK_BLACK), drawText("SERIAL", 19, 22, 114, 600, MARK_BLACK), drawText("GH-K9-004177", 26, 130, 114, 700, MARK_BLACK), drawText("MASS", 19, 22, 148, 600, MARK_BLACK), drawText("31.4 kg", 26, 130, 148, 700, MARK_BLACK), drawText("IP67", 26, 300, 148, 700, MARK_BLACK), drawText("BUS", 19, 22, 182, 600, MARK_BLACK), drawText("58 V DC   40 A MAX", 26, 130, 182, 700, MARK_BLACK), drawText("MFD 2031-08   LOT 17   PROPERTY OF GH-ARMS", 16, 22, 210, 600, MARK_BLACK);
  }), addCell("hv", 440, 200, (width, height) => {
    ctx.fillStyle = MARK_YELLOW, ctx.fillRect(0, 0, width, height), ctx.strokeStyle = MARK_BLACK, ctx.lineWidth = 6, ctx.strokeRect(6, 6, width - 12, height - 12), drawWarning(84, 104, 120, MARK_YELLOW, MARK_BLACK), drawBolt(84, 112, 62, MARK_BLACK), drawText("DANGER", 50, 168, 52, 700, MARK_BLACK), drawText("HIGH VOLTAGE", 34, 168, 100, 700, MARK_BLACK), drawText("50 kV SHOCK HEAD", 22, 168, 138, 600, MARK_BLACK), drawText("KEEP CLEAR OF JAW", 22, 168, 166, 600, MARK_BLACK);
  }), addCell("pinch", 400, 110, (width, height) => {
    ctx.fillStyle = MARK_YELLOW, ctx.fillRect(0, 0, width, height), ctx.strokeStyle = MARK_BLACK, ctx.lineWidth = 5, ctx.strokeRect(5, 5, width - 10, height - 10), drawWarning(58, 58, 78, MARK_YELLOW, MARK_BLACK), drawText("!", 44, 49, 62, 700, MARK_BLACK), drawText("PINCH POINT", 34, 116, 40, 700, MARK_BLACK), drawText("KEEP HANDS CLEAR", 22, 116, 78, 600, MARK_BLACK);
  }), addCell("hazard", 512, 56, (width, height) => drawStripes(width, height)), addCell("nostep", 250, 70, () => {
    ctx.lineWidth = 5, ctx.strokeRect(4, 4, 242, 62), drawText("NO STEP", 44, 22, 37, 700, MARK_WHITE, 3);
  }), addCell("lift", 240, 90, () => {
    drawText("LIFT", 54, 76, 30, 700, MARK_WHITE, 4), drawText("HERE", 30, 80, 70, 700, MARK_WHITE, 6), ctx.lineWidth = 9, drawArrow(34, 82, 34, 12, 12);
  }), addCell("chg", 330, 130, () => {
    ctx.lineWidth = 5, ctx.beginPath(), ctx.arc(58, 64, 46, 0, TAU_DOG), ctx.stroke(), drawBolt(58, 64, 58, MARK_WHITE), drawText("CHARGE", 44, 122, 40, 700, MARK_WHITE, 2), drawText("58 V DC  20 A", 30, 124, 80, 700, MARK_WHITE), drawText("DC ONLY", 22, 124, 110, 600, MARK_WHITE, 3);
  }), addCell("batt", 440, 120, () => {
    drawText("BP-58", 66, 6, 38, 700, MARK_WHITE, 2), drawText("LI-ION  58 V  12.4 Ah  720 Wh", 24, 8, 84, 600, MARK_WHITE), drawText("GH-ARMS  \xB7  DO NOT CRUSH OR PUNCTURE", 17, 8, 108, 600, MARK_WHITE), ctx.lineWidth = 4, ctx.strokeRect(330, 10, 98, 52), ctx.fillRect(428, 26, 8, 20), drawText("+", 40, 366, 36, 700, MARK_WHITE);
  }), addCell("laser", 400, 96, (width, height) => {
    ctx.fillStyle = MARK_YELLOW, ctx.fillRect(0, 0, width, height), ctx.fillStyle = MARK_BLACK, ctx.fillRect(5, 5, width - 10, 30), drawText("CAUTION", 24, 150, 21, 700, MARK_YELLOW, 3), drawText("CLASS 1 LASER PRODUCT", 23, 12, 54, 700, MARK_BLACK), drawText("LIDAR 905 nm \xB7 IR ILLUMINATOR 850 nm", 16, 12, 80, 600, MARK_BLACK);
  }), addCell("estop", 190, 190, (width, height) => {
    ctx.fillStyle = MARK_YELLOW, ctx.beginPath(), ctx.arc(95, 95, 92, 0, TAU_DOG), ctx.fill(), ctx.fillStyle = MARK_BLACK, ctx.font = fontOf(24, 700), ctx.textAlign = "center";
    let legend = "EMERGENCY STOP \xB7 EMERGENCY STOP \xB7 ";
    for (let index = 0; index < legend.length; index++) {
      let angle = index / legend.length * TAU_DOG;
      ctx.save(), ctx.translate(95 + Math.sin(angle) * 72, 95 - Math.cos(angle) * 72), ctx.rotate(angle), ctx.fillText(legend[index], 0, 0), ctx.restore();
    }
  }), addCell("belt", 300, 60, () => {
    drawText("BELT TENSION  45 N", 26, 4, 20, 700, MARK_GREY), drawText("CHECK EVERY 200 H", 18, 4, 46, 600, MARK_GREY, 1);
  }), addCell("torque", 240, 40, () => {
    drawText("M5 \xB7 6.5 Nm \xB7 LOCTITE 243", 18, 4, 21, 600, MARK_GREY);
  }), addCell("sn", 300, 44, () => {
    drawText("SN GH-K9-004177", 28, 4, 23, 700, MARK_GREY, 1);
  }), addCell("gh", 150, 110, () => {
    ctx.lineWidth = 7, ctx.strokeRect(6, 6, 138, 98), drawText("GH", 72, 26, 58, 700, MARK_WHITE);
  }), addCell("ghEng", 300, 70, () => {
    drawText("GH-ARMS", 54, 4, 38, 700, MARK_GREY, 4);
  }), addCell("arrowFwd", 150, 70, () => {
    ctx.lineWidth = 10, drawArrow(12, 35, 136, 35, 14);
  }), addCell("fwd", 250, 70, () => {
    drawText("FWD", 46, 6, 37, 700, MARK_WHITE, 6), ctx.lineWidth = 9, drawArrow(130, 35, 240, 35, 12);
  }), addCell("ant", 230, 54, () => {
    drawText("ANT \xB7 2.4 / 5.8 GHz", 22, 4, 28, 600, MARK_WHITE);
  }), addCell("vent", 300, 54, () => {
    drawText("HOT SURFACE", 30, 54, 28, 700, MARK_YELLOW, 2), drawWarning(24, 28, 42, MARK_YELLOW, MARK_BLACK), drawText("!", 22, 19, 32, 700, MARK_BLACK);
  }), addCell("idx", 60, 60, () => {
    ctx.fillStyle = MARK_WHITE, ctx.beginPath(), ctx.moveTo(30, 6), ctx.lineTo(54, 54), ctx.lineTo(6, 54), ctx.closePath(), ctx.fill();
  }), addCell("white", 48, 48, (width, height) => {
    ctx.fillStyle = MARK_WHITE, ctx.fillRect(0, 0, width, height);
  }), addCell("redLine", 48, 48, (width, height) => {
    ctx.fillStyle = MARK_RED, ctx.fillRect(0, 0, width, height);
  }), addCell("yel", 48, 48, (width, height) => {
    ctx.fillStyle = MARK_YELLOW, ctx.fillRect(0, 0, width, height);
  }), addCell("legFL", 150, 70, () => {
    drawText("FL", 54, 8, 37, 700, MARK_WHITE, 4);
  }), addCell("legFR", 150, 70, () => {
    drawText("FR", 54, 8, 37, 700, MARK_WHITE, 4);
  }), addCell("legHL", 150, 70, () => {
    drawText("HL", 54, 8, 37, 700, MARK_WHITE, 4);
  }), addCell("legHR", 150, 70, () => {
    drawText("HR", 54, 8, 37, 700, MARK_WHITE, 4);
  }), addCell("cam", 260, 44, () => {
    drawText("STEREO \xB7 IR \xB7 LIDAR", 22, 4, 23, 600, MARK_GREY, 1);
  }), addCell("skid", 380, 60, () => {
    drawText("SKID PLATE  \xB7  REPLACE AT WEAR MARK", 19, 4, 20, 600, MARK_GREY), ctx.fillStyle = MARK_GREY, ctx.fillRect(4, 40, 360, 4);
  }), addCell("qr", 120, 120, (width, height) => {
    ctx.fillStyle = MARK_WHITE, ctx.fillRect(0, 0, width, height);
    let rng = seededRng(5);
    ctx.fillStyle = MARK_BLACK;
    for (let row = 0; row < 12; row++) for (let col = 0; col < 12; col++) rng() < 0.48 && ctx.fillRect(12 + col * 8, 12 + row * 8, 8, 8);
    for (let [px, py] of [[12, 12], [76, 12], [12, 76]]) ctx.fillStyle = MARK_BLACK, ctx.fillRect(px, py, 32, 32), ctx.fillStyle = MARK_WHITE, ctx.fillRect(px + 6, py + 6, 20, 20), ctx.fillStyle = MARK_BLACK, ctx.fillRect(px + 11, py + 11, 10, 10);
  });
  let texture = new THREE.CanvasTexture(canvas);
  return texture.anisotropy = 8, texture.colorSpace = THREE.SRGBColorSpace, texture.channel = 1, texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping, texture.premultiplyAlpha = true, { tex: texture, cells: cells };
}
function dogTextures() {
  if (dogTextureCache) return dogTextureCache;
  const startMs = typeof performance !== 'undefined' ? performance.now() : 0;
  const detail = DOG_HEADLESS ? makeNodeFlatTex(128, 128, 128, false) : dogDetailTexture();
  const mask = DOG_HEADLESS ? makeNodeFlatTex(128, 64, 128, false) : dogMaskTexture();
  const atlas = dogMarkingAtlas();
  const marksTex = atlas.tex || makeNodeFlatTex(0, 0, 0, true);
  if (!atlas.tex) marksTex.image.data.fill(0);
  dogTextureCache = {
    detail: detail,
    mask: mask,
    marks: marksTex,
    cells: atlas.cells,
    parts: [0, 0, 0],
    ms: (typeof performance !== 'undefined' ? performance.now() : 0) - startMs,
    bytes: 0,
  };
  return dogTextureCache;
}
var dogSidePlate = (points, depth, options = {}) => sidePlate(points, depth, { b: 0.8, cs: 2, ...options }), dogFrontPlate = (points, depth, options = {}) => frontPlate(points, depth, { b: 0.8, cs: 2, ...options }), dogTopPlate = (points, depth, options = {}) => topPlate(points, depth, { b: 0.8, cs: 2, ...options }), dogRectPoints = (width, height, radius = 0, cx = 0, cy = 0) => [[cx - width / 2, cy - height / 2, radius], [cx + width / 2, cy - height / 2, radius], [cx + width / 2, cy + height / 2, radius], [cx - width / 2, cy + height / 2, radius]], dogCirclePoints = (count, radius, phase = 0, cx = 0, cy = 0) => Array.from({ length: count }, (unused, index) => [cx + Math.cos(phase + index / count * FULL_TURN) * radius, cy + Math.sin(phase + index / count * FULL_TURN) * radius]), clampRange = (value, min, max) => value < min ? min : value > max ? max : value, smoothstepDog = (edge0, edge1, x) => {
  let ratio = clampRange((x - edge0) / (edge1 - edge0), 0, 1);
  return ratio * ratio * (3 - 2 * ratio);
};
function aimedLathe(profile, axis, position, options = {}) {
  return aimAlong(latheMesh(profile, { seg: 16, ...options }), axis, position);
}
function chamferRod(radius, from, to, axis, position, options = {}) {
  let chamfer = options.c ?? Math.min(1.2, radius * 0.12), cap0 = options.cap0 !== false, cap1 = options.cap1 !== false, profile = [];
  return cap0 && profile.push([from, options.bore || 0]), profile.push([from, radius - chamfer], [from + chamfer, radius, 1], [to - chamfer, radius], [to, radius - chamfer, 1]), cap1 && profile.push([to, options.bore || 0]), aimedLathe(profile, axis, position, options);
}
function skinRings(rings, options = {}) {
  let ringCount = rings.length, pointCount = rings[0].length, closed = options.closed !== false, creaseCos = Math.cos((options.crease ?? 34) * DEG), columns = closed ? pointCount : pointCount - 1, faceNormals = new Float32Array((ringCount - 1) * columns * 3), centerX = 0, centerY = 0, centerZ = 0;
  for (let ring of rings) for (let point of ring) centerX += point[0], centerY += point[1], centerZ += point[2];
  centerX /= ringCount * pointCount, centerY /= ringCount * pointCount, centerZ /= ringCount * pointCount;
  let winding = 0;
  for (let x = 0; x < ringCount - 1; x++) for (let g = 0; g < columns; g++) {
    let p0 = rings[x][g], p1 = rings[x][(g + 1) % pointCount], p2 = rings[x + 1][(g + 1) % pointCount], p3 = rings[x + 1][g], d1x = p2[0] - p0[0], d1y = p2[1] - p0[1], d1z = p2[2] - p0[2], d2x = p3[0] - p1[0], d2y = p3[1] - p1[1], d2z = p3[2] - p1[2], nx = d1y * d2z - d1z * d2y, ny = d1z * d2x - d1x * d2z, nz = d1x * d2y - d1y * d2x, length = Math.hypot(nx, ny, nz) || 1;
    nx /= length, ny /= length, nz /= length;
    let offset = (x * columns + g) * 3;
    faceNormals[offset] = nx, faceNormals[offset + 1] = ny, faceNormals[offset + 2] = nz, winding += nx * ((p0[0] + p2[0]) / 2 - centerX) + ny * ((p0[1] + p2[1]) / 2 - centerY) + nz * ((p0[2] + p2[2]) / 2 - centerZ);
  }
  let flip = options.flip != null ? options.flip : winding < 0, sign = flip ? -1 : 1, builder = new TriBuilder(), vertexNormal = (ringIndex, column, faceRing, faceCol) => {
    let offset = (faceRing * columns + faceCol) * 3, nx = faceNormals[offset], ny = faceNormals[offset + 1], nz = faceNormals[offset + 2], sumX = 0, sumY = 0, sumZ = 0;
    for (let dr = -1; dr <= 0; dr++) for (let dc = -1; dc <= 0; dc++) {
      let ring = ringIndex + dr, col = column + dc;
      if (ring < 0 || ring >= ringCount - 1) continue;
      if (closed) col = (col + columns) % columns;
      else if (col < 0 || col >= columns) continue;
      let other = (ring * columns + col) * 3;
      faceNormals[other] * nx + faceNormals[other + 1] * ny + faceNormals[other + 2] * nz > creaseCos && (sumX += faceNormals[other], sumY += faceNormals[other + 1], sumZ += faceNormals[other + 2]);
    }
    let length = Math.hypot(sumX, sumY, sumZ) || 1;
    return [sumX / length * sign, sumY / length * sign, sumZ / length * sign];
  };
  for (let ring = 0; ring < ringCount - 1; ring++) for (let column = 0; column < columns; column++) {
    let next = (column + 1) % pointCount, p0 = rings[ring][column], p1 = rings[ring][next], p2 = rings[ring + 1][next], p3 = rings[ring + 1][column], shade = p0[3] && p3[3] || options.flagRing && options.flagRing(ring) ? 2 : 1, normals = [vertexNormal(ring, column, ring, column), vertexNormal(ring, column + 1, ring, column), vertexNormal(ring + 1, column + 1, ring, column), vertexNormal(ring + 1, column, ring, column)];
    flip ? builder.quad(p0, p3, p2, p1, [normals[0], normals[3], normals[2], normals[1]], null, shade) : builder.quad(p0, p1, p2, p3, normals, null, shade);
  }
  for (let [enabled, ring, neighbor] of [[options.capA, rings[0], rings[1]], [options.capB, rings[ringCount - 1], rings[ringCount - 2]]]) {
    if (!enabled) continue;
    let center = [0, 0, 0], neighborCenter = [0, 0, 0];
    for (let index = 0; index < pointCount; index++) for (let point = 0; point < 3; point++) center[point] += ring[index][point] / pointCount, neighborCenter[point] += neighbor[index][point] / pointCount;
    for (let index = 0; index < pointCount; index++) {
      let point = ring[index], pointB = ring[(index + 1) % pointCount], ax = point[0] - center[0], ay = point[1] - center[1], az = point[2] - center[2], bx = pointB[0] - center[0], by = pointB[1] - center[1], bz = pointB[2] - center[2], nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
      nx * (center[0] - neighborCenter[0]) + ny * (center[1] - neighborCenter[1]) + nz * (center[2] - neighborCenter[2]) >= 0 ? builder.tri(center, point, pointB) : builder.tri(center, pointB, point);
    }
  }
  return builder.geo();
}
var skinRingsForward = (rings, options) => skinRings(rings.map((ring) => ring.map((point) => [point[0], point[1], -point[2], point[3]])), options);
function chamferRectRing(width, height, corner, depth, plane = "xy", centerX = 0, centerY = 0, radii = null) {
  let halfW = width / 2, halfH = height / 2, r4 = radii || [corner, corner, corner, corner];
  return [[halfW, halfH - r4[0], 1], [halfW - r4[0], halfH, 0], [-halfW + r4[1], halfH, 1], [-halfW, halfH - r4[1], 0], [-halfW, -halfH + r4[2], 1], [-halfW + r4[2], -halfH, 0], [halfW - r4[3], -halfH, 1], [halfW, -halfH + r4[3], 0]].map((point) => {
    let px = centerX + point[0], py = centerY + point[1];
    return plane === "xy" ? [px, py, depth, point[2]] : plane === "xu" ? [px, depth, py, point[2]] : [depth, py, px, point[2]];
  });
}
function shellPlate(stations, thickness = 6, options = {}) {
  let chamfer = options.c ?? 1.6, half = options.half || 0, count = stations.length, direction = Math.sign(stations[count - 1].u - stations[0].u) || 1, crossSection = (station, along, inset) => {
    let outline = half ? station.P.map((point) => [point[0] * half, point[1]]) : [...station.P.map((point) => [point[0], point[1]]), ...station.P.slice().reverse().map((point) => [-point[0], point[1]])];
    half < 0 && outline.reverse();
    let size = outline.length, wall = station.t ?? thickness, inner = [];
    for (let index = 0; index < size; index++) {
      let prevA = outline[Math.max(0, index - 1)], prevB = outline[Math.max(0, index - 1) + 1], nextA = outline[Math.min(size - 2, index)], nextB = outline[Math.min(size - 2, index) + 1], n0x = -(prevB[1] - prevA[1]), n0y = prevB[0] - prevA[0], n1x = -(nextB[1] - nextA[1]), n1y = nextB[0] - nextA[0], len0 = Math.hypot(n0x, n0y) || 1, len1 = Math.hypot(n1x, n1y) || 1;
      n0x /= len0, n0y /= len0, n1x /= len1, n1y /= len1;
      let sumX = n0x + n1x, sumY = n0y + n1y, sumLength = Math.hypot(sumX, sumY) || 1;
      sumX /= sumLength, sumY /= sumLength;
      let miter = wall / Math.max(0.5, sumX * n0x + sumY * n0y);
      inner.push([outline[index][0] + sumX * miter, outline[index][1] + sumY * miter]);
    }
    if (inset) for (let index = 0; index < size; index++) {
      let dirX = inner[index][0] - outline[index][0], dirY = inner[index][1] - outline[index][1], length = Math.hypot(dirX, dirY) || 1;
      outline[index] = [outline[index][0] + dirX / length * inset, outline[index][1] + dirY / length * inset], inner[index] = [inner[index][0] - dirX / length * inset * 0.5, inner[index][1] - dirY / length * inset * 0.5];
    }
    let moveToward = (from, to, distance) => {
      let dirX = to[0] - from[0], dirY = to[1] - from[1], length = Math.hypot(dirX, dirY) || 1;
      return [from[0] + dirX / length * distance, from[1] + dirY / length * distance];
    }, outerA = moveToward(outline[0], outline[1], chamfer), innerA = moveToward(outline[0], inner[0], chamfer), outerB = moveToward(outline[size - 1], outline[size - 2], chamfer), innerB = moveToward(outline[size - 1], inner[size - 1], chamfer), ring = [];
    ring.push([innerA[0], innerA[1], along, 1], [outerA[0], outerA[1], along, 0]);
    for (let index = 1; index < size - 1; index++) ring.push([outline[index][0], outline[index][1], along, 0]);
    ring.push([outerB[0], outerB[1], along, 1], [innerB[0], innerB[1], along, 1]);
    for (let index = size - 1; index >= 0; index--) ring.push([inner[index][0], inner[index][1], along, index === 0 ? 1 : 0]);
    return ring.m = size, ring;
  }, rings = [crossSection(stations[0], stations[0].u, chamfer)];
  for (let station = 0; station < count; station++) rings.push(crossSection(stations[station], station === 0 ? stations[0].u + direction * chamfer : station === count - 1 ? stations[station].u - direction * chamfer : stations[station].u, 0));
  rings.push(crossSection(stations[count - 1], stations[count - 1].u, chamfer));
  let ringCount = rings.length, outside = skinRingsForward(rings, { crease: options.crease ?? 30, flip: direction > 0, flagRing: (station) => station === 0 || station === ringCount - 2 }), builder = new TriBuilder();
  for (let [ring, facing] of [[rings[0], -direction], [rings[ringCount - 1], direction]]) {
    let half = ring.m, size = ring.length, front = ring.slice(0, half + 2), back = [ring[size - 1]];
    for (let index = 0; index < half; index++) back.push(ring[size - 1 - index]);
    back.push(ring[half + 2]);
    let flipZ = (index) => [index[0], index[1], -index[2]], normals = [[0, 0, -facing], [0, 0, -facing], [0, 0, -facing], [0, 0, -facing]];
    for (let index = 0; index < half + 1; index++) {
      let p0 = flipZ(front[index]), p1 = flipZ(front[index + 1]), p2 = flipZ(back[index + 1]), p3 = flipZ(back[index]), e1x = p1[0] - p0[0], e1y = p1[1] - p0[1], e2x = p3[0] - p0[0], e2y = p3[1] - p0[1];
      e1x * e2y - e1y * e2x > 0 == -facing > 0 ? builder.quad(p0, p1, p2, p3, normals, null, 1) : builder.quad(p0, p3, p2, p1, normals, null, 1);
    }
  }
  return [outside, builder.geo()];
}
function beltOutline(x0, y0, r0, x1, y1, r1, segments = 8) {
  let spanX = x1 - x0, spanY = y1 - y0, distance = Math.hypot(spanX, spanY), angle = Math.atan2(spanY, spanX), tangent = Math.acos(clampRange((r0 - r1) / distance, -1, 1)), points = [];
  for (let index = 0; index <= segments; index++) {
    let theta = angle + tangent + (FULL_TURN - 2 * tangent) * index / segments;
    points.push([x0 + Math.cos(theta) * r0, y0 + Math.sin(theta) * r0]);
  }
  let endSegments = Math.max(2, Math.round(segments * 0.75));
  for (let index = 0; index <= endSegments; index++) {
    let theta = angle - tangent + 2 * tangent * index / endSegments;
    points.push([x1 + Math.cos(theta) * r1, y1 + Math.sin(theta) * r1]);
  }
  return points;
}
function hexHead(flats = 5, height = 2.2, rotation = 0.3) {
  let radius = flats / 2 / Math.cos(Math.PI / 6), builder = new TriBuilder(), apex = [0, 0, height];
  for (let index = 0; index < 6; index++) {
    let angleA = rotation + index / 6 * FULL_TURN, angleB = rotation + (index + 1) / 6 * FULL_TURN, baseA = [Math.cos(angleA) * radius, Math.sin(angleA) * radius, 0], baseB = [Math.cos(angleB) * radius, Math.sin(angleB) * radius, 0], topA = [baseA[0] * 0.9, baseA[1] * 0.9, height], topB = [baseB[0] * 0.9, baseB[1] * 0.9, height];
    builder.quad(baseA, baseB, topB, topA, null, null, 2), builder.tri(apex, topA, topB, null, null, 1);
  }
  return builder.geo();
}
var hexToRgbArray = (hex) => {
  let color = new THREE.Color(hex);
  return [color.r, color.g, color.b];
}, makeLook = (hex, color, rough, extra = {}) => ({ c: hexToRgbArray(hex), m: color, r: rough, nrm: 0.3, weave: 0, wear: 0.05, edge: 0.5, dust: 0.25, paint: 0, team: 0, ...extra }), LOOKS = { armor: makeLook(16777215, 0, 0.5, { nrm: 0.34, paint: 1, wear: 0.05, edge: 0.36, dust: 0.14 }), armorDk: makeLook(10132122, 0, 0.56, { nrm: 0.34, paint: 1, wear: 0.05, edge: 0.36, dust: 0.16 }), frame: makeLook(4540235, 0.72, 0.46, { nrm: 0.16, wear: 0.02, edge: 0.24, dust: 0.16 }), frameDk: makeLook(3750461, 0.6, 0.55, { nrm: 0.2, wear: 0.03, edge: 0.5, dust: 0.3 }), metal: makeLook(11843256, 1, 0.33, { nrm: 0.1, wear: 0, edge: 0.25, dust: 0.1 }), steel: makeLook(7303540, 0.95, 0.38, { nrm: 0.14, wear: 0.02, edge: 0.4, dust: 0.12 }), oxide: makeLook(4276804, 0.85, 0.44, { nrm: 0.14, wear: 0.04, edge: 0.4, dust: 0.1 }), carbon: makeLook(4013633, 0.3, 0.3, { nrm: 0, weave: 1, wear: 0.02, edge: 0.3, dust: 0.14 }), rubber: makeLook(3750202, 0, 0.9, { nrm: 0.8, wear: 0, edge: 0, dust: 0.3 }), sleeve: makeLook(3947582, 0, 0.78, { nrm: 0.7, wear: 0, edge: 0, dust: 0.2 }), hv: makeLook(13081118, 0, 0.55, { nrm: 0.3, wear: 0, edge: 0, dust: 0.3 }), poly: makeLook(4342598, 0, 0.62, { nrm: 0.4, wear: 0.03, edge: 0.3, dust: 0.18 }), glass: makeLook(3816770, 0, 0.06, { nrm: 0, wear: 0, edge: 0, dust: 0.08 }), coat: makeLook(5913190, 0.6, 0.08, { nrm: 0, wear: 0, edge: 0, dust: 0.05 }), ceramic: makeLook(14276300, 0, 0.28, { nrm: 0.1, wear: 0, edge: 0, dust: 0.35 }), brass: makeLook(12159548, 1, 0.3, { nrm: 0.1, wear: 0, edge: 0.2, dust: 0.15 }), tungsten: makeLook(9277331, 1, 0.26, { nrm: 0.1, wear: 0, edge: 0.2, dust: 0.05 }), red: makeLook(11871772, 0, 0.45, { nrm: 0.2, wear: 0.04, edge: 0.5, dust: 0.2 }), lamp: makeLook(5790044, 0, 0.35, { nrm: 0, wear: 0, edge: 0, dust: 0.05 }), stripe: makeLook(16777215, 0, 0.5, { nrm: 0.34, paint: 1, wear: 0.1, edge: 0.5, dust: 0.14, team: 1 }) }, lookVariant = (name, overrides) => ({ ...LOOKS[name], ...overrides }), ATTR_STRIDE = 16, PartBuffer = class {
  constructor(name) {
    this.name = name, this.n = 0, this.cap = 0, this.pos = this.nrm = this.col = this.uv = this.uv1 = this.at = null, this.grow(3e3);
  }
  grow(capacity) {
    if (capacity <= this.cap) return;
    let next = Math.max(capacity, this.cap * 2), resize = (old, size) => {
      let grown = new Float32Array(next * size);
      return old && grown.set(old.subarray(0, this.n * size)), grown;
    };
    this.pos = resize(this.pos, 3), this.nrm = resize(this.nrm, 3), this.col = resize(this.col, 3), this.uv = resize(this.uv, 2), this.uv1 = resize(this.uv1, 2), this.at = resize(this.at, ATTR_STRIDE), this.cap = next;
  }
  get tris() {
    return this.n / 3;
  }
  put(look, geometry, options = {}) {
    let preset = typeof look == "string" ? LOOKS[look] : look;
    if (!preset) throw new Error("k9: unknown look " + look);
    for (let piece of Array.isArray(geometry) ? geometry : [geometry]) {
      if (!piece) continue;
      let flat = piece.index ? piece.toNonIndexed() : piece, positions = flat.attributes.position, normals = flat.attributes.normal, colors = flat.attributes.color, uvs = flat.attributes.uv, count = positions.count;
      this.grow(this.n + count);
      let base = options.color || preset.c;
      for (let index = 0; index < count; index++) {
        let dest = this.n + index, px = positions.getX(index), py = positions.getY(index), pz = positions.getZ(index);
        this.pos[dest * 3] = px, this.pos[dest * 3 + 1] = py, this.pos[dest * 3 + 2] = pz, this.nrm[dest * 3] = normals.getX(index), this.nrm[dest * 3 + 1] = normals.getY(index), this.nrm[dest * 3 + 2] = normals.getZ(index);
        let red = base[0], green = base[1], blue = base[2];
        if (options.tint) {
          let tint = options.tint(px, py, pz);
          tint && (red *= tint[0], green *= tint[1], blue *= tint[2]);
        }
        this.col[dest * 3] = red, this.col[dest * 3 + 1] = green, this.col[dest * 3 + 2] = blue;
        let edge = colors && colors.getX(index) > 1.5, offset = dest * ATTR_STRIDE, attrs = this.at;
        attrs[offset] = options.m ?? preset.m, attrs[offset + 1] = options.r ?? preset.r, attrs[offset + 2] = options.noAO ? -(options.ao ?? 1) : options.ao ?? 1, attrs[offset + 3] = options.nrm ?? preset.nrm, attrs[offset + 4] = Math.min(1, (options.wear ?? preset.wear) + (edge ? options.edge ?? preset.edge : 0)), attrs[offset + 5] = options.dust ?? preset.dust, attrs[offset + 6] = preset.weave, attrs[offset + 7] = preset.paint, attrs[offset + 8] = options.glow || 0, attrs[offset + 9] = options.order || 0, attrs[offset + 10] = options.alert || 0, attrs[offset + 11] = options.self || 0, attrs[offset + 12] = 0, attrs[offset + 13] = options.bias || 0, attrs[offset + 14] = options.team ?? preset.team, attrs[offset + 15] = 0, options.uv1 && (this.uv1[dest * 2] = uvs.getX(index), this.uv1[dest * 2 + 1] = uvs.getY(index));
      }
      for (let index = 0; index < count; index += 3) {
        let dest = this.n + index, pos = this.pos, e1x = pos[dest * 3 + 3] - pos[dest * 3], e1y = pos[dest * 3 + 4] - pos[dest * 3 + 1], e1z = pos[dest * 3 + 5] - pos[dest * 3 + 2], e2x = pos[dest * 3 + 6] - pos[dest * 3], e2y = pos[dest * 3 + 7] - pos[dest * 3 + 1], e2z = pos[dest * 3 + 8] - pos[dest * 3 + 2], crossX = Math.abs(e1y * e2z - e1z * e2y), crossY = Math.abs(e1z * e2x - e1x * e2z), crossZ = Math.abs(e1x * e2y - e1y * e2x), axis = crossX >= crossY && crossX >= crossZ ? 0 : crossY >= crossZ ? 1 : 2;
        for (let corner = 0; corner < 3; corner++) {
          let offset = (dest + corner) * 3;
          this.uv[(dest + corner) * 2] = axis === 0 ? pos[offset + 2] : pos[offset], this.uv[(dest + corner) * 2 + 1] = axis === 1 ? pos[offset + 2] : pos[offset + 1];
        }
      }
      this.n += count;
    }
    return this;
  }
  bakeAO(options = {}) {
    let shade = bakeVoxelAO(this.pos, this.nrm, 0, this.n, options.cell || 4, (index) => this.at[index * ATTR_STRIDE + 2] < 0, options.strength ?? 1);
    for (let index = 0; index < this.n; index++) {
      let offset = index * ATTR_STRIDE + 2;
      this.at[offset] = Math.abs(this.at[offset]) * shade[index];
    }
    return this.baked = true, this;
  }
};
function bakeVoxelAO(positions, normals, start, count, cell, skip, strength = 1) {
  let result = new Float32Array(count).fill(1);
  if (!count) return result;
  let minX = 1e9, minY = 1e9, minZ = 1e9, maxX = -1e9, maxY = -1e9, maxZ = -1e9;
  for (let index = start * 3, offset = (start + count) * 3; index < offset; index += 3) positions[index] < minX && (minX = positions[index]), positions[index] > maxX && (maxX = positions[index]), positions[index + 1] < minY && (minY = positions[index + 1]), positions[index + 1] > maxY && (maxY = positions[index + 1]), positions[index + 2] < minZ && (minZ = positions[index + 2]), positions[index + 2] > maxZ && (maxZ = positions[index + 2]);
  let padding = 2;
  minX -= padding * cell, minY -= padding * cell, minZ -= padding * cell;
  let sizeX = Math.ceil((maxX - minX) / cell) + padding + 1, sizeY = Math.ceil((maxY - minY) / cell) + padding + 1, sizeZ = Math.ceil((maxZ - minZ) / cell) + padding + 1, voxels = new Uint8Array(sizeX * sizeY * sizeZ), invCell = 1 / cell;
  for (let index = start; index < start + count; index += 3) {
    let offset = index * 3, ax = positions[offset], ay = positions[offset + 1], az = positions[offset + 2], e1x = positions[offset + 3] - ax, e1y = positions[offset + 4] - ay, e1z = positions[offset + 5] - az, e2x = positions[offset + 6] - ax, e2y = positions[offset + 7] - ay, e2z = positions[offset + 8] - az, longest = Math.max(Math.hypot(e1x, e1y, e1z), Math.hypot(e2x, e2y, e2z), Math.hypot(e1x - e2x, e1y - e2y, e1z - e2z)), steps = Math.max(1, Math.ceil(longest * invCell * 1.25)), step = 1 / steps;
    for (let row = 0; row <= steps; row++) for (let col = 0; col <= steps - row; col++) {
      let s = row * step, t = col * step, vx = (ax + e1x * s + e2x * t - minX) * invCell | 0, vy = (ay + e1y * s + e2y * t - minY) * invCell | 0, vz = (az + e1z * s + e2z * t - minZ) * invCell | 0;
      voxels[(vz * sizeY + vy) * sizeX + vx] = 1;
    }
  }
  let directions = [[0, 0, 1, 1]];
  for (let index = 0; index < 6; index++) {
    let angle = index / 6 * FULL_TURN;
    directions.push([Math.cos(angle) * 0.74, Math.sin(angle) * 0.74, 0.67, 0.75]);
  }
  for (let index = 0; index < 4; index++) {
    let angle = (index + 0.5) / 4 * FULL_TURN;
    directions.push([Math.cos(angle) * 0.38, Math.sin(angle) * 0.38, 0.92, 0.9]);
  }
  let totalWeight = 0;
  for (let index of directions) totalWeight += index[3];
  let reaches = [0.4, 1.5, 3, 5, 8], reachCount = reaches.length, lift = 1.75 * cell;
  for (let index = 0; index < count; index++) {
    if (skip && skip(start + index)) continue;
    let offset = (start + index) * 3, nx = normals[offset], ny = normals[offset + 1], nz = normals[offset + 2], tx, ty, tz;
    Math.abs(nx) < 0.8 ? (tx = 0, ty = -nz, tz = ny) : (tx = nz, ty = 0, tz = -nx);
    let length = Math.hypot(tx, ty, tz) || 1;
    tx /= length, ty /= length, tz /= length;
    let bx = ny * tz - nz * ty, by = nz * tx - nx * tz, bz = nx * ty - ny * tx, originX = (positions[offset] + nx * lift - minX) * invCell, originY = (positions[offset + 1] + ny * lift - minY) * invCell, originZ = (positions[offset + 2] + nz * lift - minZ) * invCell, blocked = 0;
    for (let ray = 0; ray < directions.length; ray++) {
      let dir = directions[ray], rayX = tx * dir[0] + bx * dir[1] + nx * dir[2], rayY = ty * dir[0] + by * dir[1] + ny * dir[2], rayZ = tz * dir[0] + bz * dir[1] + nz * dir[2];
      for (let step = 0; step < reachCount; step++) {
        let reach = reaches[step], vx = originX + rayX * reach | 0, vy = originY + rayY * reach | 0, vz = originZ + rayZ * reach | 0;
        if (vx < 0 || vy < 0 || vz < 0 || vx >= sizeX || vy >= sizeY || vz >= sizeZ) break;
        if (voxels[(vz * sizeY + vy) * sizeX + vx]) {
          blocked += dir[3] * (1 - step / (reachCount + 1.5));
          break;
        }
      }
    }
    result[index] = clampRange(1 - Math.pow(blocked / totalWeight, 0.85) * 1.15 * strength, 0.22, 1);
  }
  return result;
}
var DogAssembly = class {
  constructor(restPose) {
    this.rest = restPose, this.items = [], this.n = 0;
  }
  place(restPose, bone, options = {}) {
    return this.items.push({ part: restPose, bone: bone, mx: !!options.mx, mz: !!options.mz }), this.n += restPose.n, this;
  }
  build(glowSpots = [], aoBones = []) {
    let total = this.n, positions = new Float32Array(total * 3), normals = new Float32Array(total * 3), colors = new Float32Array(total * 3), uvs = new Float32Array(total * 2), uvs1 = new Float32Array(total * 2), matA = new Uint8Array(total * 4), matB = new Uint8Array(total * 4), fxA = new Uint8Array(total * 4), fxB = new Uint8Array(total * 4), skinIndex = new Uint8Array(total * 4), skinWeight = new Uint8Array(total * 4), toByte = (value) => value <= 0 ? 0 : value >= 1 ? 255 : value * 255 + 0.5 | 0, occlusion = new Float32Array(total), noAO = new Uint8Array(total), aoRanges = /* @__PURE__ */ new Map(), cursor = 0;
    for (let item of this.items) {
      if (aoBones.includes(item.bone) && !item.part.baked) {
        let range = aoRanges.get(item.bone) || [cursor, cursor];
        if (range[1] !== cursor && aoRanges.has(item.bone)) throw new Error("k9: AO group of bone " + item.bone + " is not contiguous");
        range[1] = cursor + item.part.n, aoRanges.set(item.bone, range);
      }
      let part = item.part, partCount = part.n, origin = this.rest[item.bone], flipX = item.mx ? -1 : 1, flipZ = item.mz ? -1 : 1, flipWinding = item.mx !== item.mz, spots = glowSpots.filter((index) => index.bone === item.bone);
      for (let range = 0; range < partCount; range++) {
        let source = flipWinding ? range - range % 3 + [0, 2, 1][range % 3] : range, dest = cursor + range, px = part.pos[source * 3] * flipX, py = part.pos[source * 3 + 1], pz = part.pos[source * 3 + 2] * flipZ;
        positions[dest * 3] = px * 1e-3 + origin[0], positions[dest * 3 + 1] = py * 1e-3 + origin[1], positions[dest * 3 + 2] = pz * 1e-3 + origin[2], normals[dest * 3] = part.nrm[source * 3] * flipX, normals[dest * 3 + 1] = part.nrm[source * 3 + 1], normals[dest * 3 + 2] = part.nrm[source * 3 + 2] * flipZ, colors[dest * 3] = part.col[source * 3], colors[dest * 3 + 1] = part.col[source * 3 + 1], colors[dest * 3 + 2] = part.col[source * 3 + 2], uvs[dest * 2] = part.uv[source * 2] * 1e-3, uvs[dest * 2 + 1] = part.uv[source * 2 + 1] * 1e-3, uvs1[dest * 2] = part.uv1[source * 2], uvs1[dest * 2 + 1] = part.uv1[source * 2 + 1];
        let offset = source * ATTR_STRIDE, attrs = part.at;
        matA[dest * 4] = toByte(attrs[offset]), matA[dest * 4 + 1] = toByte(attrs[offset + 1]), occlusion[dest] = Math.abs(attrs[offset + 2]), noAO[dest] = attrs[offset + 2] < 0 ? 1 : 0, matA[dest * 4 + 3] = toByte(attrs[offset + 3]), matB[dest * 4] = toByte(attrs[offset + 4]), matB[dest * 4 + 1] = toByte(attrs[offset + 5]), matB[dest * 4 + 2] = toByte(attrs[offset + 6]), matB[dest * 4 + 3] = toByte(attrs[offset + 7]), fxA[dest * 4] = toByte(attrs[offset + 8]), fxA[dest * 4 + 1] = toByte(attrs[offset + 9]), fxA[dest * 4 + 2] = toByte(attrs[offset + 10]), fxA[dest * 4 + 3] = toByte(attrs[offset + 11]);
        let glow = 0;
        for (let spot of spots) {
          let distance = Math.hypot(px - spot.p[0], py - spot.p[1], pz - spot.p[2]), amount = (1 - smoothstepDog(spot.r * 0.3, spot.r, distance)) * (spot.k ?? 1);
          amount > glow && (glow = amount);
        }
        fxB[dest * 4] = toByte(glow), fxB[dest * 4 + 1] = toByte(attrs[offset + 13]), fxB[dest * 4 + 2] = toByte(attrs[offset + 14]), fxB[dest * 4 + 3] = 0, skinIndex[dest * 4] = item.bone, skinWeight[dest * 4] = 255;
      }
      cursor += partCount;
    }
    for (let [, range] of aoRanges) {
      let shade = bakeVoxelAO(positions, normals, range[0], range[1] - range[0], 4e-3, (index) => noAO[index] === 1);
      for (let index = range[0]; index < range[1]; index++) occlusion[index] *= shade[index - range[0]];
    }
    for (let index = 0; index < total; index++) matA[index * 4 + 2] = toByte(occlusion[index]);
    let geometry = new THREE.BufferGeometry(), byteAttr = (array) => new THREE.BufferAttribute(array, 4, true);
    return geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3)), geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3)), geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2)), geometry.setAttribute("uv1", new THREE.BufferAttribute(uvs1, 2)), geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3)), geometry.setAttribute("aMat", byteAttr(matA)), geometry.setAttribute("aMat2", byteAttr(matB)), geometry.setAttribute("aFx", byteAttr(fxA)), geometry.setAttribute("aFx2", byteAttr(fxB)), geometry.setAttribute("skinIndex", new THREE.BufferAttribute(skinIndex, 4, false)), geometry.setAttribute("skinWeight", byteAttr(skinWeight)), geometry;
  }
};
var DOG_MM = { hipX: DOG.hipX * 1e3, hipZ: DOG.hipZ * 1e3, hipOut: DOG.hipOut * 1e3, upper: DOG.upper * 1e3, lower: DOG.lower * 1e3, foot: DOG.foot * 1e3 }, hexRgb = (hex) => {
  let color = new THREE.Color(hex);
  return [color.r, color.g, color.b];
}, LAMP_GREEN = hexRgb(5570438), LAMP_AMBER = hexRgb(16753210), LAMP_RED = hexRgb(16722456), EAR_TILT = 0.9;
function addMarking(part, atlas, name, width, position, face, look, options = {}) {
  let cell = atlas[name];
  if (!cell) throw new Error("k9: unknown marking " + name);
  let height = options.h || width / cell[4], plane = new THREE.PlaneGeometry(width, height), uvs = plane.attributes.uv;
  for (let index = 0; index < uvs.count; index++) uvs.setXY(index, cell[0] + uvs.getX(index) * (cell[2] - cell[0]), cell[1] + uvs.getY(index) * (cell[3] - cell[1]));
  plane.translate(0, 0, options.lift ?? 0.3), part.put(look, orientToFace(standardAttributes(plane), position, face, options.roll || 0), { uv1: true, bias: 1, noAO: true, ao: options.ao ?? 1, edge: 0, ...options.put });
}
function addStripe(part, width, height, position, face, options = {}) {
  let plane = new THREE.PlaneGeometry(width, height);
  plane.translate(0, 0, options.lift ?? 0.3), part.put("stripe", orientToFace(standardAttributes(plane), position, face, options.roll || 0), { bias: 1, noAO: true, edge: 0, wear: options.wear ?? 0.16 });
}
var addBolt = (part, position, face, options = {}) => part.put(options.look || "oxide", orientToFace(hexHead(options.af || 5, options.h || 2.2, options.rot ?? 0.3), position, face), { noAO: !!options.noAO }), domeCap = (radius, position, options = {}) => {
  let segments = options.n || 6, from = options.a0 ?? 0, to = options.a1 ?? Math.PI, profile = [];
  for (let index = 0; index <= segments; index++) {
    let angle = from + (to - from) * index / segments;
    profile.push([-Math.cos(angle) * radius, Math.sin(angle) * radius]);
  }
  return aimedLathe(profile, options.dir || "y+", position, { seg: options.seg || 12, crease: 60 });
}, boxAt = (width, height, depth, position) => standardAttributes(new THREE.BoxGeometry(width, height, depth)).translate(position[0], position[1], -position[2]);
function wedgeRib(z0, z1, z2, baseY, topY, width, centerX) {
  let builder = new TriBuilder(), a0 = [centerX - width / 2, baseY, -z0], a1 = [centerX - width / 2, baseY, -z1], a2 = [centerX - width / 2 + width * 0.2, topY, -z2], b0 = [centerX + width / 2, baseY, -z0], b1 = [centerX + width / 2, baseY, -z1], b2 = [centerX + width / 2 - width * 0.2, topY, -z2], middle = [centerX, (baseY + topY) / 2, -(z0 + z1) / 2];
  builder.quadFacing(a0, a1, b1, b0, middle, 1, true), builder.quadFacing(a0, a2, b2, b0, middle, 2, true), builder.quadFacing(a1, a2, b2, b1, middle, 2, true);
  for (let [p0, p1, p2] of [[a0, a1, a2], [b0, b1, b2]]) (p1[1] - p0[1]) * (p2[2] - p0[2]) - (p1[2] - p0[2]) * (p2[1] - p0[1]) > 0 == p0[0] > centerX ? builder.tri(p0, p1, p2) : builder.tri(p0, p2, p1);
  return builder.geo();
}
function buildDogTorso(atlas) {
  let core = new PartBuffer("core"), leg = new PartBuffer("quad"), end = new PartBuffer("end"), flank = new PartBuffer("side");
  core.put("frame", dogFrontPlate([[-70, -56], [-56, -70], [56, -70], [70, -56], [70, 42], [56, 56], [-56, 56], [-70, 42]], 744, { u: -372, b: 1.6 })), core.put("frame", dogSidePlate([[358, -68], [386, -22, 3], [386, 22, 2], [362, 22]], 112, { b: 1.6 })), core.put("armor", dogSidePlate([[400, 6, 2], [389, 6, 1.5], [340, -72, 1.5], [353, -76, 2]], 118, { b: 1.8 })), core.put("frame", dogSidePlate([[-360, -66], [-390, -40, 3], [-390, 40, 3], [-362, 56]], 116, { b: 1.6 })), core.put("armor", dogSidePlate([[-390, 34, 2], [-398, 30, 2], [-398, -34, 2], [-390, -40, 2]], 122, { b: 1.6 }));
  for (let side of [-1, 1]) {
    core.put("frame", dogSidePlate([[366, 12], [392, 13, 5], [397, 22, 5], [393, 31, 4], [366, 37]], 11, { x: side * 50, b: 1.4, cs: 1 }));
    for (let z of [374, 388]) addBolt(core, [side * 55.5, 23, z], side > 0 ? "R" : "L", { af: 6, h: 2 });
  }
  core.put("frameDk", dogSidePlate([[366, 10], [393, 10, 4], [393, 18], [366, 22]], 90, { b: 1, cs: 1 })), core.put("poly", skinRingsForward([chamferRectRing(118, 16, 5, -200, "xy", 0, -79), chamferRectRing(150, 42, 9, -178, "xy", 0, -92), chamferRectRing(150, 42, 9, 178, "xy", 0, -92), chamferRectRing(118, 16, 5, 200, "xy", 0, -79)], { capA: true, capB: true, crease: 40 }));
  let skid = lookVariant("steel", { wear: 0.3, edge: 0.6, dust: 0.4, r: 0.5 });
  core.put(skid, dogTopPlate([[-58, -168, 14], [58, -168, 14], [66, -120], [66, 120], [58, 168, 14], [-58, 168, 14], [-66, 120], [-66, -120]], 5, { y: -118.5, b: 1.2, cs: 1, holes: [dogRectPoints(12, 62, 0, 0, -92), dogRectPoints(12, 62, 0, 0, 92), dogCirclePoints(6, 6, 0, -34, 0), dogCirclePoints(6, 6, 0, 34, 0)] }));
  for (let side of [-1, 1]) core.put(lookVariant("steel", { wear: 0.5, edge: 0.5, dust: 0.4, r: 0.48 }), dogSidePlate([[-156, -118], [-144, -127, 3], [144, -127, 3], [156, -118]], 11, { x: side * 47, b: 1.5, cs: 1 }));
  for (let [side, z] of [[-56, -150], [56, -150], [-56, 150], [56, 150]]) addBolt(core, [side, -118.5, z], "D", { af: 7, h: 2 });
  addMarking(core, atlas, "skid", 96, [0, -118.5, 30], "D", skid);
  let profile = [[120, 31], [120, 50], [116.5, 60], [111, 68], [104.5, 73], [97, 76]];
  core.put("armor", shellPlate([{ u: -130, P: profile }, { u: 130, P: profile }], 7)), core.put("poly", dogFrontPlate([[-57, 74], [57, 74], [57, 97, 5], [50, 104, 5], [-50, 104, 5], [-57, 97, 5]], 190, { u: -110, b: 2, cs: 1 }), { r: 0.5 }), core.put("frameDk", boxAt(86, 2, 150, [0, 104.6, -17])), addMarking(core, atlas, "batt", 104, [0, 105.6, -26], "T", "frameDk"), addMarking(core, atlas, "qr", 20, [-36, 105.6, 34], "T", "frameDk");
  for (let index = 0; index < 5; index++) core.put("lamp", boxAt(7, 1.6, 3.2, [-24 + index * 12, 104.4, 70]), index < 4 ? { self: 1, order: 0.04 + index * 0.05, color: LAMP_GREEN, noAO: true } : { noAO: true });
  core.put("red", dogSidePlate([[80, 84], [86, 84, 1.5], [86, 96, 1.5], [80, 96]], 26, { b: 1, cs: 1 })), core.put("frame", boxAt(44, 22, 3, [0, 89, 81.5]));
  for (let index of [-1, 1]) core.put("poly", boxAt(3, 10, 9, [index * 6.5, 109, -101]));
  core.put("frame", dogTopPlate([[-46, -198, 5], [46, -198, 5], [46, -142, 5], [-46, -142, 5]], 7, { y: 78, b: 1.5, cs: 1, holes: [dogRectPoints(76, 42, 0, 0, -170)] })), core.put("frameDk", boxAt(80, 1, 46, [0, 78.9, -170]), { ao: 0.45, noAO: true });
  let heatTint = (z) => {
    let heat = Math.exp(-(z * z) / 900);
    return [1 + 0.25 * heat, 0.86 + 0.1 * (1 - heat), 0.62 + 0.75 * (1 - heat) * 0.5];
  };
  for (let index = 0; index < 5; index++) core.put(lookVariant("steel", { r: 0.34 }), dogSidePlate([[-188 + index * 9.4, 80.5], [-186.4 + index * 9.4, 80.5], [-181.4 + index * 9.4, 85.6], [-183 + index * 9.4, 85.6]], 76, { b: 0.3 }), { tint: heatTint });
  addMarking(core, atlas, "vent", 46, [-70, 78.3, -170], "T", "armor", { roll: 90 }), core.put(lookVariant("steel", { r: 0.42 }), pipeThrough([[0, 76, -212], [0, 92, -216], [0, 101, -230], [0, 101, -306], [0, 92, -320], [0, 76, -324]], 5.2, { seg: 12, radial: 6 })), core.put("rubber", chamferRod(7.4, -300, -236, "u+", [0, 101, 0], { seg: 8, c: 1.2 }));
  for (let index of [-212, -324]) core.put("frame", chamferRod(10, 0, 4.5, "y+", [0, 78, index], { seg: 8, c: 1 }));
  addMarking(core, atlas, "lift", 40, [-32, 78.3, -268], "T", "armor", { roll: 90 }), core.put("frame", chamferRod(15, 0, 6, "y+", [0, 71, -380], { seg: 10, c: 1.5 })), addMarking(core, atlas, "ant", 44, [-40, 78.3, -352], "T", "armor", { roll: 180 }), core.put("metal", aimedLathe([[0, 19], [5, 19], [6.5, 17.5, 1], [6.5, 14], [-3, 13], [-3, 0]], "u-", [0, -4, -398], { seg: 12 })), core.put("lamp", aimedLathe([[6.9, 17], [6.9, 14.6]], "u-", [0, -4, -398], { seg: 12 }), { self: 0.35, order: 0.3, color: LAMP_AMBER, noAO: true });
  for (let index = 0; index < 3; index++) {
    let angle = index / 3 * FULL_TURN + 0.5;
    core.put("brass", chamferRod(2, -3, 3, "u-", [Math.cos(angle) * 6.5, -4 + Math.sin(angle) * 6.5, -398], { seg: 5, c: 0.6 }));
  }
  addMarking(core, atlas, "chg", 30, [41, -24, -398], "B", "armor"), core.put("red", aimedLathe([[0, 6], [5, 6], [6, 11], [10, 12, 1], [12, 9, 1], [12, 0]], "u-", [-41, -8, -398], { seg: 10 })), addMarking(core, atlas, "estop", 34, [-41, -8, -398], "B", "armor"), addMarking(core, atlas, "plate", 36, [41, -3, -398], "B", "armor", { lift: 0.5 });
  for (let side of [-1, 1]) core.put("lamp", boxAt(28, 6, 1.6, [side * 41, 23.5, -398.6]), { glow: 1, order: 0.62, noAO: true });
  let sensorFace = [[0, -0.497, -0.868], [0, 1, 0]], facePoint = (x, y) => [x, y, 400 - 47 * (6 - y) / 82];
  addMarking(core, atlas, "unitSm", 54, facePoint(0, -46), sensorFace, "armor", { lift: 0.6 });
  for (let side of [-1, 1]) core.put("glass", orientToFace(aimedLathe([[0, 7], [1.6, 7], [2.2, 6.2, 1], [2.2, 0]], "u-", [0, 0, 0], { seg: 10 }), facePoint(side * 40, -20), sensorFace));
  core.put("lamp", orientToFace(standardAttributes(new THREE.BoxGeometry(62, 3.6, 1.6)), facePoint(0, -8), sensorFace), { glow: 1, order: 0.45, noAO: true }), flank.put("armorDk", dogSidePlate([[-128, 27, 3], [128, 27, 3], [128, -28, 3], [106, -52, 5], [-106, -52, 5], [-128, -28, 3]], 9, { x: 115.5, b: 1.6, cs: 1, holes: [dogRectPoints(62, 30, 0, -80, -10), dogRectPoints(122, 7.4, 0, 44, 13)] })), flank.put("frameDk", boxAt(2, 38, 70, [107, -10, -80]), { ao: 0.4, noAO: true });
  for (let index = 0; index < 5; index++) {
    let y = 1 - index * 6.2;
    flank.put(lookVariant("steel", { r: 0.36 }), dogFrontPlate([[108.5, y + 1.5], [118.6, y - 4.2], [118.6, y - 5.7], [108.5, y]], 60, { u: -110, b: 0.3 }), { tint: () => [1.06, 0.9, 0.74] });
  }
  flank.put("lamp", boxAt(3, 5.6, 120, [115.8, 13, 44]), { glow: 1, order: 0.3, noAO: true }), flank.put("frameDk", boxAt(1.5, 11, 126, [111.5, 13, 44]), { noAO: true, ao: 0.5 });
  for (let [z, y] of [[-120, 19], [120, 19], [-120, -24], [120, -24], [0, -44]]) addBolt(flank, [120, y, z], "R", { af: 5.5, h: 1.8 });
  {
    let profile = [[-62, 76], [-62, 80.2]];
    for (let y = -59.6; y + 5.2 < 61; y += 10) profile.push([y, 80.2], [y, 83.5], [y + 5.2, 83.5], [y + 5.2, 80.2]);
    profile.push([62, 80.2], [62, 76]), flank.put(lookVariant("frame", { wear: 0.14, edge: 0.7 }), dogSidePlate(profile, 20.6, { x: 80, b: 0 }));
  }
  let hipX = DOG_MM.hipX, hubX = 138, hubEnd = 251;
  leg.put("frame", aimedLathe([[hubX, 0], [hubX, 35], [hubX + 5, 41, 1], [hubX + 30, 41], [hubX + 30, 44], [hubX + 56, 44], [hubX + 56, 40.5], [hubX + 66, 40.5], [hubX + 66, 44], [hubEnd - 15, 44]], "u+", [hipX, 0, 0], { seg: 14 })), leg.put("metal", aimedLathe([[hubEnd - 15, 44], [hubEnd - 15, 47], [hubEnd - 2, 47], [hubEnd, 45, 1], [hubEnd, 30]], "u+", [hipX, 0, 0], { seg: 14 })), leg.put("frame", dogFrontPlate([[62, -30], [98, -36], [104, -8], [104, 30], [62, 36]], 96, { u: 146, b: 1.6 })), leg.put("metal", chamferRod(7.5, 0, 7, "u-", [hipX - 4, -22, hubX], { seg: 7, c: 1 })), leg.put("sleeve", pipeThrough([[64, -62, 96], [86, -58, 108], [108, -44, 118], [hipX - 4, -26, 124], [hipX - 4, -22, 132]], 4.6, { seg: 8, radial: 5 }));
  for (let angle of [0.6, 2.2, 3.9, 5.4]) addBolt(leg, [hipX + Math.cos(angle) * 26, Math.sin(angle) * 26, hubX], "B", { af: 5, h: 2 });
  let shoulderA = [[146, 42], [145, 47], [139.5, 54.5], [130, 61], [102, 72.5], [60, 78]], shoulderB = [[76, 45], [76, 56], [72, 64], [66, 71], [58, 76], [46, 78]];
  end.put("armor", shellPlate([{ u: 136, P: shoulderA }, { u: 196, P: shoulderA }, { u: 221, P: [[104, 41], [104, 54], [97, 63], [86, 70], [71, 76], [53, 78]] }, { u: 235, P: shoulderB }, { u: 368, P: shoulderB }, { u: 390, P: [[56, 46], [56, 53], [53, 60], [48, 66], [42, 70], [34, 72]] }], 6));
  for (let side of [-1, 1]) {
    for (let z of [143, 189]) addBolt(end, [side * 50, 78, z], "T", { af: 6, h: 2 });
    end.put("rubber", orientToFace(standardAttributes(new THREE.BoxGeometry(22, 40, 1.4)).translate(0, 0, 0.5), [side * 116, 66.75, 166], [[side * 0.38, 0.925, 0], [0, 0, -1]]), { nrm: 1 });
  }
  return end.put("armorDk", dogFrontPlate([[-17, 77.5], [17, 77.5], [13, 81.5], [-13, 81.5]], 96, { u: 270, b: 1 })), { core: core, quad: leg, end: end, side: flank };
}
function markDogTorso(part, atlas) {
  addMarking(part, atlas, "brand", 132, [-120, -32, 20], "L", "armorDk"), addMarking(part, atlas, "brand", 132, [120, -32, -20], "R", "armorDk"), addMarking(part, atlas, "hazard", 60, [-120, -6, 96], "L", "armorDk", { h: 5 }), addMarking(part, atlas, "hazard", 60, [120, -6, 96], "R", "armorDk", { h: 5 }), addMarking(part, atlas, "unit", 70, [0, 78.3, 166], "T", "armor"), part.put("lamp", boxAt(8, 1.6, 70, [0, 81.9, 318]), { glow: 1, order: 0.4, noAO: true });
  for (let side of [-1, 1]) {
    for (let z of [104, -104]) addMarking(part, atlas, "pinch", 36, [side * 120, -22, z], side > 0 ? "R" : "L", "armorDk");
    for (let z of [166, -166]) addMarking(part, atlas, "nostep", 32, [side * 116, 66.75, z], [[side * 0.38, 0.925, 0], [0, 0, side > 0 ? -1 : 1]], "rubber", { roll: side > 0 ? -90 : 90, lift: 1.5 });
    for (let z of [148, -148]) {
      let profile = [[146, 42], [145, 47], [139.5, 54.5], [130, 61], [102, 72.5], [60, 78], [0, 78]];
      for (let i = 0; i < profile.length - 1; i++) {
        let p0 = profile[i], p1 = profile[i + 1], dirX = p1[0] - p0[0], dirY = p1[1] - p0[1], length = Math.hypot(dirX, dirY);
        addStripe(part, 20, length, [side * (p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2, z], [[side * dirY / length, -dirX / length, 0], [side * dirX / length, dirY / length, 0]], { lift: 0.4 });
      }
    }
  }
}
function buildDogLegs() {
  let hip = new PartBuffer("hip"), upper = new PartBuffer("upper"), lower = new PartBuffer("lower"), upperLen = DOG_MM.upper, lowerLen = DOG_MM.lower;
  hip.put("frame", aimedLathe([[-15, 0], [-15, 40], [-11, 45.5, 1], [28, 45.5], [28, 42.5], [33, 42.5], [33, 45.5], [36, 45.5]], "x+", [0, 0, 0], { seg: 16 })), hip.put("metal", aimedLathe([[36, 45.5], [36, 48.5], [47, 48.5], [49.5, 46.5, 1], [49.5, 36]], "x+", [0, 0, 0], { seg: 16 })), hip.put("metal", aimedLathe([[20, 38], [44, 38], [46.5, 42, 1], [48.5, 42]], "u-", [0, 0, 0], { seg: 12 }));
  {
    let arc = [];
    for (let index = 0; index <= 8; index++) {
      let angle = (-42 + 162 * index / 8) * DEG;
      arc.push([Math.cos(angle) * 58, Math.sin(angle) * 58]);
    }
    for (let index = 8; index >= 0; index--) {
      let angle = (-42 + 162 * index / 8) * DEG;
      arc.push([Math.cos(angle) * 52, Math.sin(angle) * 52]);
    }
    hip.put(lookVariant("armor", { team: 0.92 }), dogSidePlate(arc, 58, { x: 17, b: 1.6, soft: 0.5 }));
  }
  for (let [offset, angle] of [[0, 20], [34, 20], [0, 100], [34, 100]]) addBolt(hip, [offset, Math.sin(angle * DEG) * 58, Math.cos(angle * DEG) * 58], [[0, Math.sin(angle * DEG), -Math.cos(angle * DEG)], [1, 0, 0]], { af: 5.5, h: 1.8 });
  upper.put("frame", aimedLathe([[-24, 36], [-24, 44], [-21.5, 46.5, 1], [13, 46.5], [15, 44.5, 1]], "x+", [0, 0, 0], { seg: 16 })), upper.put("frame", aimedLathe([[15, 44.5], [20, 44.5], [20, 41], [26, 41], [26, 44.5], [32, 44.5], [32, 41], [38, 41], [38, 44.5], [43, 44.5], [47, 41.5, 1], [52, 38], [56, 33, 1], [56, 31.5]], "x+", [0, 0, 0], { seg: 16 })), upper.put("lamp", aimedLathe([[55.4, 31.5], [56.4, 30.6], [56.4, 25.4], [55.4, 24.5]], "x+", [0, 0, 0], { seg: 16 }), { glow: 1, order: 0.5, noAO: true }), upper.put("metal", aimedLathe([[55.4, 24.5], [57, 23], [58.5, 21, 1], [58.5, 0]], "x+", [0, 0, 0], { seg: 16 }));
  for (let arc = 0; arc < 5; arc++) {
    let a = arc / 5 * FULL_TURN + 0.3;
    addBolt(upper, [58.5, Math.sin(a) * 14, Math.cos(a) * 14], "R", { af: 4.6, h: 1.6, noAO: true });
  }
  upper.put("armor", dogSidePlate(beltOutline(0, 0, 41, 0, -upperLen, 31, 7), 17, { x: 23, b: 1.8, soft: 0.5 })), upper.put("armorDk", dogSidePlate(beltOutline(0, -34, 24, 0, -upperLen, 19, 5), 3, { x: 32.6, b: 1.2, soft: 0.5 })), upper.put("lamp", boxAt(1.6, 64, 4.2, [34.6, -150, 0]), { glow: 1, order: 0.55, noAO: true });
  for (let [offsetZ, offsetY] of [[14, -78], [-14, -78], [11, -236], [-11, -236]]) addBolt(upper, [34.1, offsetY, offsetZ], "R", { af: 4.6, h: 1.6 });
  upper.put("metal", chamferRod(15, 31.5, 37, "x+", [0, -upperLen, 0], { seg: 10, c: 1.2 })), addBolt(upper, [37, -upperLen, 0], "R", { af: 8, h: 2.4 }), upper.put("carbon", dogSidePlate(beltOutline(0, 0, 39, 0, -upperLen, 29, 7), 12, { x: -19, b: 1.5, soft: 0.5 })), upper.put("metal", chamferRod(13, 25, 28.5, "x-", [0, -upperLen, 0], { seg: 10, c: 1.2 })), upper.put("carbon", dogSidePlate([[-36, -24], [35, -24], [31, -128], [-6, -168], [-25, -262], [-33, -258]], 27.5, { x: 0.75, b: 1.2 })), upper.put("sleeve", pipeThrough([[0, -8, -41], [0, -70, -39.4], [0, -180, -37.8], [0, -256, -36.4], [0, -290, -27]], 3.5, { seg: 8, radial: 5 })), upper.put("frame", boxAt(27, 8, 5, [0.75, -120, -40.2])), upper.put("frame", boxAt(27, 8, 5, [0.75, -225, -38.6])), lower.put("frame", aimedLathe([[-13, 0], [-13, 24.5], [-11.5, 26.5, 1], [11.5, 26.5], [13, 24.5, 1], [13, 0]], "x+", [0, 0, 0], { seg: 12 })), lower.put("carbon", skinRingsForward([chamferRectRing(22, 42, 4, -6, "xu", 0, -1), chamferRectRing(22, 55, 5, -56, "xu", 0, -9.5), chamferRectRing(21, 45, 5, -138, "xu", 0, -6.5), chamferRectRing(20, 29, 4, -232, "xu", 0, -0.5), chamferRectRing(20, 26, 4, -296, "xu", 0, 0)], { capA: true, capB: true, crease: 40 })), lower.put("armor", skinRingsForward([chamferRectRing(27, 30, 5, -178, "xu", 0, 1.5), chamferRectRing(31, 37, 6, -184, "xu", 0, 1.5), chamferRectRing(31, 38, 6, -262, "xu", 0, 0.5), chamferRectRing(28, 33, 5, -290, "xu", 0, 0)], { capA: true, capB: true, crease: 40 }), { dust: 0.35 }), lower.put("lamp", boxAt(1.4, 44, 3.4, [15.6, -224, 0]), { glow: 1, order: 0.7, noAO: true }), lower.put("metal", aimedLathe([[-52, 15.5], [-49, 17.5, 1], [-41, 19], [-38, 21.5], [-34, 21.5], [-32.5, 20, 1]], "y-", [0, -lowerLen, 0], { seg: 12 }));
  {
    let footRadius = DOG_MM.foot, profile = [[-33, 19.5]], depth = 2.2;
    for (let [degrees, groove] of [[56, 0], [74, 0], [92, 0], [104, 0], [106, 1], [111, 1], [113, 0], [124, 0], [126, 1], [131, 1], [133, 0], [146, 0], [160, 0], [172, 0], [180, 0]]) {
      let theta = degrees * DEG, radius = footRadius - groove * depth;
      profile.push([-Math.cos(theta) * radius, Math.max(0, Math.sin(theta) * radius)]);
    }
    lower.put("rubber", aimedLathe(profile, "y-", [0, -lowerLen, 0], { seg: 16, crease: 50 }), { tint: (px, py) => {
      let blend = smoothstepDog(-lowerLen - 8, -lowerLen - 34, py);
      return [1 + 0.9 * blend, 1 + 0.8 * blend, 1 + 0.65 * blend];
    }, dust: 0.5 });
  }
  return lower.put("sleeve", pipeThrough([[0, -12, -24], [0, -56, -40], [0, -138, -32], [0, -170, -22.5], [0, -188, -15]], 3.2, { seg: 8, radial: 5 })), lower.put("frame", boxAt(12, 6, 8, [0, -98, -35])), { hip: hip, upper: upper, lower: lower };
}
function markDogLeg(leg, atlas) {
  let hipMarks = new PartBuffer("hipMarks"), upperMarks = new PartBuffer("upperMarks"), side = sideSign(leg), front = isFrontLeg(leg) ? 1 : -1, angle = 62 * DEG;
  return addMarking(hipMarks, atlas, "leg" + LEG_NAMES[leg], 27, [side * 17, Math.sin(angle) * 58, front * Math.cos(angle) * 58], [[0, Math.sin(angle), -front * Math.cos(angle)], [0, Math.cos(angle), front * Math.sin(angle)]], lookVariant("armor", { team: 0.92 }), { lift: 0.5 }), addMarking(upperMarks, atlas, "belt", 46, [side * 34.1, -212, 0], side > 0 ? "R" : "L", "armorDk", { roll: side > 0 ? -90 : 90, lift: 0.25 }), { hipM: hipMarks, upM: upperMarks };
}
function buildDogHead(atlas) {
  let neck = new PartBuffer("neck"), head = new PartBuffer("head"), jaw = new PartBuffer("jaw"), ear = new PartBuffer("ear");
  neck.put(lookVariant("frame", { r: 0.3 }), domeCap(38, [0, 0, 0], { dir: "x+", n: 7, seg: 12 }));
  let neckDir = new THREE.Vector3(0, 60, -100).normalize(), tilt = (geometry) => (geometry.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), neckDir)), geometry);
  neck.put("frame", tilt(skinRingsForward([chamferRectRing(50, 44, 9, 20, "xy"), chamferRectRing(40, 38, 8, 44, "xy"), chamferRectRing(28, 28, 7, 62, "xy"), chamferRectRing(26, 26, 6, 80, "xy")], { capA: true, capB: true }))), neck.put("armor", shellPlate([{ u: 24, P: [[29, -6], [29, 13], [23, 23.5], [11, 27.5]] }, { u: 46, P: [[24, -5], [24, 11], [19, 19.5], [9, 23]] }, { u: 62, P: [[17.5, -4], [17.5, 7], [14, 13.5], [7, 16.5]] }], 4, { c: 1.2 }).map(tilt)), neck.put("rubber", tilt(aimedLathe([[64, 14], [68, 17], [72, 15.5], [76, 18], [80, 16.5], [82.5, 17.5], [84, 17]], "u+", [0, 0, 0], { seg: 12, crease: 80 })), { r: 0.8 });
  for (let side of [-1, 1]) neck.put("sleeve", tilt(pipeThrough([[side * 30, -15, 4], [side * 25, -19, 26], [side * 18, -17, 48], [side * 13, -13, 66]], 3.6, { seg: 6, radial: 5 })));
  head.put("frame", domeCap(38, [0, 0, 0], { dir: "x+", n: 7, seg: 14 })), head.put("frame", dogSidePlate([[26, -28], [64, -28], [70, 2], [74, 4], [74, 34], [84, 37], [78, 46], [40, 50], [-8, 50], [14, 8], [14, -16]], 94, { b: 1.6, cs: 1 })), head.put("frame", dogSidePlate([[-24, 50, 3], [-24, 43], [-6, 30], [0, 50]], 72, { b: 1.4, cs: 1 })), head.put("frame", dogSidePlate([[0, -16], [0, 6], [16, 6], [28, -28], [10, -28]], 54, { b: 1.4 }));
  let browProfile = [[60, -8], [60, 26], [57, 38], [50, 48], [40, 54], [26, 56]];
  head.put("armor", shellPlate([{ u: -26, P: [[35, 46], [35.5, 47.5], [34, 50], [31, 52.5], [26, 55], [17, 56]] }, { u: -8, P: [[52, 33], [53, 38], [51.5, 43.5], [47, 49], [39, 54], [25.5, 56]] }, { u: 10, P: [[59.5, 6], [60, 26], [57, 38], [50, 48], [40, 54], [26, 56]] }, { u: 23, P: browProfile }, { u: 38, P: browProfile }, { u: 50, P: [[58, 33], [58, 35], [55.5, 41], [49, 48], [39, 53], [25, 55]] }, { u: 70, P: [[56, 35], [56, 37], [53, 41], [47, 46], [37, 50], [24, 52]] }, { u: 87, P: [[50, 36], [50, 37.5], [47, 40], [42, 43], [33, 46], [21, 47]] }], 5));
  for (let side of [-1, 1]) head.put("armorDk", dogSidePlate([[34, -26.5, 2], [63, -26.5, 2], [68.5, 1, 2], [42, 1, 2]], 5, { x: side * 49.5, b: 1.2, cs: 1 }));
  head.put("frame", skinRingsForward([chamferRectRing(82, 36, 5, 62, "xy", 0, -10), chamferRectRing(70, 28, 5, 110, "xy", 0, -14), chamferRectRing(58, 21, 5, 146, "xy", 0, -17.5), chamferRectRing(52, 15, 5, 157, "xy", 0, -20.5)], { capA: false, capB: true, crease: 40 })), head.put("armor", shellPlate([{ u: 71, P: [[43, -13], [43, -2], [39, 5], [30, 9.5], [16, 11]] }, { u: 110, P: [[37, -15.5], [37, -7], [33, -0.5], [25, 3], [13.5, 4.2]] }, { u: 152, P: [[31, -18], [31, -12.5], [27.5, -8], [20.5, -5.5], [11, -4.8]] }], 4, { c: 1.2 })), head.put("glass", dogFrontPlate(dogRectPoints(30, 11, 4.5, 0, -15.5), 4, { u: 155.5, b: 1.4, cs: 2 }), { noAO: true }), head.put("frameDk", boxAt(92, 30, 2, [0, 19, 75]), { ao: 0.5, noAO: true });
  for (let side of [-1, 1]) {
    head.put("frame", aimedLathe([[0, 10], [6, 10], [7.2, 8.8, 1], [7.2, 7.4]], "u+", [side * 36, 19, 75], { seg: 12 })), head.put("coat", aimedLathe([[6.4, 7.4], [7.6, 3.8], [8, 0]], "u+", [side * 36, 19, 75], { seg: 12, crease: 80 }), { noAO: true, color: hexRgb(3554133) });
    for (let ledColumn = 0; ledColumn < 3; ledColumn++) for (let ledRow = 0; ledRow < 2; ledRow++) head.put("lamp", boxAt(2.4, 2.4, 1.2, [side * (7 + ledColumn * 4), 30.6 - ledRow * 4, 76.6]), { self: 0.06, order: 0.25, color: LAMP_RED, noAO: true });
  }
  for (let side = 0; side < 5; side++) head.put("lamp", boxAt(8.8, 3.2, 2.6, [(side - 2) * 10.2, 19, 77.3]), { glow: 1, order: 0.1 + Math.abs(side - 2) * 0.12, noAO: true });
  for (let side of [-1, 1]) head.put("lamp", boxAt(1.6, 3.2, 14, [side * 46.2, 19, 66]), { glow: 0.8, order: 0.4, noAO: true });
  head.put("frame", aimedLathe([[0, 5], [4, 5], [4.8, 4.2, 1], [4.8, 3.2]], "u+", [0, 9.5, 75], { seg: 8 })), head.put("coat", aimedLathe([[4.4, 3.2], [4.9, 0]], "u+", [0, 9.5, 75], { seg: 8, crease: 80 }), { noAO: true, color: hexRgb(3107672) }), head.put("metal", aimedLathe([[0, 21.5], [2, 21.5], [3, 20, 1]], "y+", [0, 55, 8], { seg: 14 })), head.put("glass", aimedLathe([[3, 19], [9.5, 19]], "y+", [0, 55, 8], { seg: 14 }), { noAO: true }), head.put("armor", aimedLathe([[9.5, 20], [10.5, 20.6, 1], [11.5, 20], [13.5, 14, 1], [13.5, 5]], "y+", [0, 55, 8], { seg: 14 })), head.put("metal", chamferRod(5, 13.5, 15, "y+", [0, 55, 8], { seg: 6, c: 0.6 }));
  for (let side of [-1, 1]) head.put("metal", chamferRod(11, 0, 15, side > 0 ? "x+" : "x-", [side * 43, 45, -20], { seg: 10, c: 1.2 }));
  head.put("frame", dogSidePlate([[62, -27], [110, -27], [110, -44.5, 3], [66, -44.5, 3]], 48, { b: 1.4, cs: 1 }), { alert: 0.02 });
  for (let side of [-1, 1]) head.put("ceramic", aimedLathe([[0, 7], [3.5, 7], [3.5, 5.4], [7, 5.4], [7, 7], [10.5, 7], [10.5, 5.4], [13.5, 5.4], [15, 4.2], [15, 0]], "u+", [side * 16, -37, 110], { seg: 8 }), { alert: 0.03 }), head.put("tungsten", aimedLathe([[15, 2.4], [22, 2.4], [26.5, 0.5], [26.5, 0]], "u+", [side * 16, -37, 110], { seg: 6, crease: 50 }), { alert: 1, noAO: true }), head.put("hv", pipeThrough([[side * 26.5, -40, 104], [side * 28.5, -40, 86], [side * 28, -36, 66], [side * 27, -27, 54]], 2.6, { seg: 5, radial: 5 }));
  for (let side = 0; side < 5; side++) head.put("steel", wedgeRib(150.5, 155.5, 153, -27.8, -32.6, 7.5, (side - 2) * 10.4));
  for (let side of [-1, 1]) head.put("frame", chamferRod(8.5, 0, 4, side > 0 ? "x+" : "x-", [side * 47, -30, 60], { seg: 8, c: 1 })), addBolt(head, [side * 51, -30, 60], side > 0 ? "R" : "L", { af: 6, h: 1.8 });
  for (let side of [-1, 1]) jaw.put("armorDk", movePart(dogSidePlate([[-14, -2, 3], [-14, -13, 4], [-3, -24, 4], [83, -27, 3], [98, -17, 3], [98, -3.5, 1.5], [-8, -1.5]], 6, { x: 0, b: 1.3, cs: 1 }), [side * 41, 0, 0], [0, side * 7.85, 0]));
  jaw.put("frame", dogTopPlate([[-37, -6], [37, -6], [26, 92], [-26, 92]], 6, { y: -26.5, b: 1 }), { alert: 0.016 }), jaw.put("frame", dogSidePlate([[86, -24], [98, -16.5], [98, -4], [92, -4], [92, -13], [84, -19.5]], 50, { b: 1 }));
  for (let side = 0; side < 4; side++) jaw.put("steel", wedgeRib(92.6, 97.6, 95, -4.2, 0.8, 7.5, (side - 1.5) * 10.4));
  jaw.put("brass", boxAt(40, 1.4, 46, [0, -19.8, 42]), { alert: 0.03 });
  for (let side of [-1, 1]) jaw.put("metal", chamferRod(4.6, 0, 4.6, side > 0 ? "x+" : "x-", [side * 41.5, 0, 0], { seg: 8, c: 0.8 })), addBolt(jaw, [side * 37.9, -14, 45], [[side * 0.99, 0, -0.137], [0, 1, 0]], { af: 4.5, h: 1.5 });
  let earTilt = (geometry) => movePart(geometry, null, [EAR_TILT / DEG, 0, 0]);
  return ear.put("armor", earTilt(dogSidePlate([[-13, -12, 6], [20, -13, 4], [100, -5, 4], [104, 3, 4], [82, 12, 6], [-6, 14, 8]], 6.5, { x: 13, b: 1.5, cs: 1 }))), ear.put("glass", earTilt(dogSidePlate([[26, -7], [88, -2], [78, 5.5], [28, 7]], 1.2, { x: 16.7, b: 0.4 })), { noAO: true }), ear.put("lamp", earTilt(boxAt(1.4, 2.4, 56, [16.8, 10.2, 48])), { glow: 1, order: 0.8, noAO: true }), ear.put("metal", earTilt(chamferRod(9, 16, 18.5, "x+", [0, 0, 0], { seg: 8, c: 1 }))), ear.put("frame", earTilt(chamferRod(12, 2.5, 9.8, "x+", [0, 0, 0], { seg: 10, c: 1 }))), { neck: neck, head: head, jaw: jaw, ear: ear };
}
function markDogHead(part, atlas) {
  addMarking(part, atlas, "laser", 30, [-34, 55, 26], [[-0.141, 0.99, 0], [0, 0, -1]], "armor", { roll: 90, lift: 0.5 }), addMarking(part, atlas, "ghEng", 32, [-60.3, 12, 32], "L", "armor"), addMarking(part, atlas, "ghEng", 32, [60.3, 12, 32], "R", "armor"), addMarking(part, atlas, "hv", 24, [-52.2, -13, 50], "L", "armorDk"), addMarking(part, atlas, "hv", 24, [52.2, -13, 50], "R", "armorDk");
}
function buildDogTail() {
  let tail1 = new PartBuffer("tail1"), tail2 = new PartBuffer("tail2"), tail3 = new PartBuffer("tail3"), length = Math.hypot(70, 85), axis = [0, 70 / length, 85 / length], profile = [[0, 9]];
  for (let index = 0; index < 6; index++) profile.push([3 + index * 5.2, 9.2], [5.6 + index * 5.2, 6.4]);
  return profile.push([35, 9], [38, 6, 1], [42, 4.4]), tail1.put("steel", aimedLathe(profile, axis, [0, 0, 0], { seg: 10, crease: 70 }), { r: 0.36 }), tail1.put("poly", aimedLathe([[42, 3.3], [length - 6, 2.9]], axis, [0, 0, 0], { seg: 7 }), { nrm: 0.2, r: 0.4 }), tail1.put("metal", aimedLathe([[length - 6, 4.6], [length + 4, 4.6]], axis, [0, 0, 0], { seg: 8 })), tail2.put("poly", aimedLathe([[4, 2.8], [length - 5, 2.4]], axis, [0, 0, 0], { seg: 7 }), { nrm: 0.2, r: 0.4 }), tail2.put("metal", aimedLathe([[length - 5, 4], [length + 3.5, 4]], axis, [0, 0, 0], { seg: 8 })), tail3.put("poly", aimedLathe([[3.5, 2.3], [length - 16, 1.9]], axis, [0, 0, 0], { seg: 6 }), { nrm: 0.2, r: 0.4 }), tail3.put("metal", aimedLathe([[length - 16, 3.4], [length - 11, 3.4]], axis, [0, 0, 0], { seg: 8 })), tail3.put("lamp", aimedLathe([[length - 11, 4.4], [length - 3, 4.4], [length, 2.4], [length + 0.6, 0]], axis, [0, 0, 0], { seg: 8, crease: 70 }), { glow: 1, order: 0.92, noAO: true }), { t1: tail1, t2: tail2, t3: tail3 };
}
var DOG_GLOW_SPOTS = [{ bone: DOG_BONE.body, p: [-110, 72, -180], r: 170 }, { bone: DOG_BONE.body, p: [120, 0, 30], r: 150 }, { bone: DOG_BONE.head, p: [-52, 34, -40], r: 90 }, { bone: DOG_BONE.upperFR, p: [32, -150, 0], r: 120 }, { bone: DOG_BONE.body, p: [40, 78, 250], r: 150 }, { bone: DOG_BONE.lowerHL, p: [-16, -210, 0], r: 110 }, { bone: DOG_BONE.body, p: [0, -118, -40], r: 150 }].map((spot, index) => ({ ...spot, k: 1 - index * 0.07, at: +(0.2 + index * 0.05).toFixed(2) })), dogModelCache = null;
function buildDogModel(atlas) {
  if (dogModelCache) return dogModelCache;
  let startMs = typeof performance < "u" ? performance.now() : 0, rest = DOG_BONES.map(() => [0, 0, 0]);
  DOG_BONES.forEach((bone, index) => {
    let parent = bone.parent >= 0 ? rest[bone.parent] : [0, 0, 0];
    rest[index] = [parent[0] + bone.at[0], parent[1] + bone.at[1], parent[2] + bone.at[2]];
  });
  let assembly = new DogAssembly(rest), stats = { parts: {} }, tally = (part, copies = 1) => (stats.parts[part.name] = part.tris * copies, part.tris * copies), torso = buildDogTorso(atlas), marks = new PartBuffer("marks");
  markDogTorso(marks, atlas), assembly.place(torso.core, DOG_BONE.body), assembly.place(marks, DOG_BONE.body), assembly.place(torso.side, DOG_BONE.body), assembly.place(torso.side, DOG_BONE.body, { mx: true }), assembly.place(torso.end, DOG_BONE.body), assembly.place(torso.end, DOG_BONE.body, { mz: true });
  for (let mirrorX of [false, true]) for (let mirrorZ of [false, true]) assembly.place(torso.quad, DOG_BONE.body, { mx: mirrorX, mz: mirrorZ });
  stats.body = tally(torso.core) + tally(marks) + tally(torso.side, 2) + tally(torso.end, 2) + tally(torso.quad, 4);
  let legs = buildDogLegs();
  legs.hip.bakeAO(), legs.upper.bakeAO(), legs.lower.bakeAO();
  for (let leg = 0; leg < 4; leg++) {
    let mirrorX = sideSign(leg) < 0, mirrorZ = !isFrontLeg(leg), marks = markDogLeg(leg, atlas);
    assembly.place(legs.hip, 1 + leg * 3, { mx: mirrorX, mz: mirrorZ }), assembly.place(marks.hipM, 1 + leg * 3), assembly.place(legs.upper, 2 + leg * 3, { mx: mirrorX }), assembly.place(marks.upM, 2 + leg * 3), assembly.place(legs.lower, 3 + leg * 3, { mx: mirrorX });
  }
  stats.legs = tally(legs.hip, 4) + tally(legs.upper, 4) + tally(legs.lower, 4);
  let headParts = buildDogHead(atlas), headMarks = new PartBuffer("headMarks");
  markDogHead(headMarks, atlas), headParts.neck.bakeAO(), headParts.jaw.bakeAO(), headParts.ear.bakeAO(), assembly.place(headParts.neck, DOG_BONE.neck), assembly.place(headParts.head, DOG_BONE.head), assembly.place(headMarks, DOG_BONE.head), assembly.place(headParts.jaw, DOG_BONE.jaw), assembly.place(headParts.ear, DOG_BONE.earR), assembly.place(headParts.ear, DOG_BONE.earL, { mx: true }), stats.head = tally(headParts.neck) + tally(headParts.head) + tally(headMarks) + tally(headParts.jaw) + tally(headParts.ear, 2);
  let tailParts = buildDogTail();
  assembly.place(tailParts.t1, DOG_BONE.tail1), assembly.place(tailParts.t2, DOG_BONE.tail2), assembly.place(tailParts.t3, DOG_BONE.tail3), stats.tail = tailParts.t1.tris + tailParts.t2.tris + tailParts.t3.tris;
  let geometry = assembly.build(DOG_GLOW_SPOTS, [DOG_BONE.body, DOG_BONE.head]);
  return stats.tris = geometry.attributes.position.count / 3, stats.ms = +((typeof performance < "u" ? performance.now() : 0) - startMs).toFixed(1), dogModelCache = { geometry: geometry, stats: stats, rest: rest };
}
var DOG_TEAMS = [
  { glow: 0x35e0ff, hot: 0xd8f8ff, shell: 0xd8e2ec, stripe: 0x1b8ec7, k: 1.05 },
  { glow: 0xff591e, hot: 0xffd978, shell: 0x38363a, stripe: 0xc93b28, k: 1.25 }
];
function patchDogMain(material) {
  return material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, material.userData.u);
  }, typeof window < "u" && window.K9_DEBUG_AO && (material.defines = { ...material.defines || {}, K9_DEBUG_AO: 1 }), material.customProgramCacheKey = () => "gh-k9-main-4" + (material.defines && material.defines.K9_DEBUG_AO ? "ao" : ""), webgpuPort('k9-main')?.(material), material;
}
function patchDogFx(material) {
  return material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, material.userData.u);
  }, material.customProgramCacheKey = () => "gh-k9-fx-3", webgpuPort('k9-fx')?.(material), material;
}
function makeDogMaterials() {
  let textures = dogTextures(), uniforms = { uK9State: { value: new THREE.Vector4(1, 0, 0, 0) }, uK9Team: { value: new THREE.Color() }, uK9Hot: { value: new THREE.Color() }, uK9Shell: { value: new THREE.Color() }, uK9Paint: { value: new THREE.Color() }, uK9Glow: { value: 1 }, uK9Mask: { value: textures.mask }, uK9Zap: { value: new THREE.Vector2(0, 0) }, uK9Fade: { value: 1 }, ghRim: rimLightParams, ghFill: rimFillColor }, main = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1 });
  textures.detail && (main.normalMap = textures.detail, main.map = textures.marks), main.userData.u = uniforms, main.name = "k9:main", patchDogMain(main);
  let fx = new THREE.MeshStandardMaterial({ color: 724240, roughness: 0.07, metalness: 0, transparent: true, depthWrite: false, premultipliedAlpha: true, fog: false });
  return fx.userData.u = uniforms, fx.name = "k9:fx", patchDogFx(fx), { main: main, fx: fx, u: uniforms };
}
var VISOR = { y0: 2.6, y1: 35.6, rake: 5, plan: [[-58.4, 49], [-56.5, 66], [-47, 79], [-25, 86.4], [0, 88.2], [25, 86.4], [47, 79], [56.5, 66], [58.4, 49]] }, PRONG_TIP = [16, -37, 136.5], dogCardCache = null;
function buildDogCards(rest) {
  if (dogCardCache) return dogCardCache;
  let positions = [], normals = [], uvs = [], cards = [], skinIndices = [], indices = [], head = rest[DOG_BONE.head], plan = VISOR.plan, count = plan.length, lengths = [0];
  for (let index = 1; index < count; index++) lengths.push(lengths[index - 1] + Math.hypot(plan[index][0] - plan[index - 1][0], plan[index][1] - plan[index - 1][1]));
  for (let index = 0; index < count; index++) {
    let prev = plan[Math.max(0, index - 1)], next = plan[Math.min(count - 1, index + 1)], tanX = next[0] - prev[0], tanY = next[1] - prev[1], length = Math.hypot(tanX, tanY);
    tanX /= length, tanY /= length;
    let nx = -tanY, ny = tanX, u = lengths[index] / lengths[count - 1] * 2 - 1;
    for (let [y, v, rake] of [[VISOR.y0, -1, 0], [VISOR.y1, 1, VISOR.rake]]) {
      positions.push(head[0] + (plan[index][0] - nx * rake) * 1e-3, head[1] + y * 1e-3, head[2] - (plan[index][1] - ny * rake) * 1e-3);
      let scale = 1 / Math.hypot(nx, ny, 0.15);
      normals.push(nx * scale, 0.15 * scale, -ny * scale), uvs.push(u, v), cards.push(0, 0, 0, 0), skinIndices.push(DOG_BONE.head, 0, 0, 0);
    }
    if (index < count - 1) {
      let base = index * 2;
      indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
    }
  }
  let f = (bone, offset, kind, width, height, phase, normal = [0, 0, -1]) => {
    let base = positions.length / 3, origin = rest[bone];
    for (let [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) positions.push(origin[0] + offset[0], origin[1] + offset[1], origin[2] + offset[2]), normals.push(normal[0], normal[1], normal[2]), uvs.push(su, sv), cards.push(kind, width, height, phase), skinIndices.push(bone, 0, 0, 0);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  f(DOG_BONE.head, [0, 0.019, -0.09], 1, 0.12, 0.05, 0), f(DOG_BONE.tail3, [0, 0.07, 0.085], 2, 0.032, 0.032, 0.37), f(DOG_BONE.body, [-0.125, 0.013, -0.044], 1, 0.11, 0.035, 0, [-1, 0, 0]), f(DOG_BONE.body, [0.125, 0.013, -0.044], 1, 0.11, 0.035, 0, [1, 0, 0]), f(DOG_BONE.head, [-PRONG_TIP[0] * 1e-3, PRONG_TIP[1] * 1e-3, -PRONG_TIP[2] * 1e-3], 3, 0.017, 0.017, 0.1), f(DOG_BONE.head, [PRONG_TIP[0] * 1e-3, PRONG_TIP[1] * 1e-3, -PRONG_TIP[2] * 1e-3], 3, 0.017, 0.017, 0.6);
  let geometry = new THREE.BufferGeometry(), vertexCount = positions.length / 3, weights = new Float32Array(vertexCount * 4);
  for (let index = 0; index < vertexCount; index++) weights[index * 4] = 1;
  return geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3)), geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3)), geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2)), geometry.setAttribute("aCard", new THREE.Float32BufferAttribute(cards, 4)), geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(skinIndices, 4)), geometry.setAttribute("skinWeight", new THREE.BufferAttribute(weights, 4)), geometry.setIndex(indices), dogCardCache = geometry;
}
var inverseScratch = new THREE.Matrix4();
function followBoneSphere(mesh, bone, radius) {
  let sphere = new THREE.Sphere(new THREE.Vector3(), radius), center = new THREE.Vector3();
  return Object.defineProperty(sphere, "center", { get: () => center.setFromMatrixPosition(bone.matrixWorld).applyMatrix4(inverseScratch.copy(mesh.matrixWorld).invert()) }), sphere;
}
var nowSeconds = () => (typeof performance < "u" ? performance.now() : Date.now()) * 1e-3;
function buildDogSkin({ team: team = 0, bones: bones }) {
  let startSeconds = nowSeconds(), textures = dogTextures(), model = buildDogModel(textures.cells), materials = makeDogMaterials(), rest = model.rest, uniforms = materials.u, inverses = DOG_BONES.map((bone, index) => new THREE.Matrix4().makeTranslation(-rest[index][0], -rest[index][1], -rest[index][2])), skeleton = new THREE.Skeleton(bones, inverses), bindMatrix = new THREE.Matrix4(), mesh = new THREE.SkinnedMesh(model.geometry, materials.main);
  mesh.name = "k9:mesh", mesh.bind(skeleton, bindMatrix), mesh.castShadow = true, mesh.receiveShadow = true, mesh.boundingSphere = followBoneSphere(mesh, bones[DOG_BONE.body], 1.05), mesh.onBeforeRender = () => {
    uniforms.uK9State.value.w = nowSeconds() % 4096;
  };
  let fxMesh = new THREE.SkinnedMesh(buildDogCards(rest), materials.fx);
  fxMesh.name = "k9:fx", fxMesh.bind(skeleton, bindMatrix), fxMesh.castShadow = false, fxMesh.receiveShadow = false, fxMesh.renderOrder = 3, fxMesh.boundingSphere = followBoneSphere(fxMesh, bones[DOG_BONE.body], 1.05), bones[DOG_BONE.body].add(fxMesh);
  let addSocket = (bone, px, py, pz, name) => {
    let socket = new THREE.Object3D();
    return socket.name = "k9:" + name, socket.position.set(px, py, pz), bones[bone].add(socket), socket;
  }, sockets = { visor: addSocket(DOG_BONE.head, 0, 0.019, -0.089, "visor"), prongL: addSocket(DOG_BONE.head, -PRONG_TIP[0] * 1e-3, PRONG_TIP[1] * 1e-3, -PRONG_TIP[2] * 1e-3, "prongL"), prongR: addSocket(DOG_BONE.head, PRONG_TIP[0] * 1e-3, PRONG_TIP[1] * 1e-3, -PRONG_TIP[2] * 1e-3, "prongR"), mouth: addSocket(DOG_BONE.head, 0, -0.037, -0.125, "mouth"), antennaTip: addSocket(DOG_BONE.tail3, 0, 0.07, 0.085, "antennaTip"), vents: addSocket(DOG_BONE.body, 0, 0.088, 0.17, "vents"), ventL: addSocket(DOG_BONE.body, -0.121, -0.01, 0.08, "ventL"), ventR: addSocket(DOG_BONE.body, 0.121, -0.01, 0.08, "ventR"), sparks: DOG_GLOW_SPOTS.map((spot, index) => {
    let socket = addSocket(spot.bone, spot.p[0] * 1e-3, spot.p[1] * 1e-3, spot.p[2] * 1e-3, "spark" + index);
    return socket.userData.threshold = spot.at, socket;
  }) };
  sockets.ventL.rotation.z = Math.PI / 2, sockets.ventR.rotation.z = -Math.PI / 2;
  let skin = { mesh: mesh, extras: [fxMesh], sockets: sockets, skeleton: skeleton, team: team, triangles: model.stats.tris + fxMesh.geometry.index.count / 3, drawCalls: 2, info: { ...model.stats, textureMs: textures.ms, textureParts: textures.parts, textureBytes: textures.bytes, buildMs: 0 }, setTeam(x) {
    let palette = DOG_TEAMS[x ? 1 : 0];
    skin.team = x ? 1 : 0, uniforms.uK9Team.value.setHex(palette.glow), uniforms.uK9Hot.value.setHex(palette.hot), uniforms.uK9Shell.value.setHex(palette.shell), uniforms.uK9Paint.value.setHex(palette.stripe), uniforms.uK9Glow.value = palette.k;
  }, setPower(x) {
    uniforms.uK9State.value.x = x < 0 ? 0 : x > 1 ? 1 : x;
  }, setAlert(x) {
    uniforms.uK9State.value.y = x < 0 ? 0 : x > 1 ? 1 : x;
  }, setDamage(x) {
    uniforms.uK9State.value.z = x < 0 ? 0 : x > 1 ? 1 : x;
  }, setCharge(x) {
    uniforms.uK9Zap.value.x = x < 0 ? 0 : x > 1 ? 1 : x;
  }, setShock(x) {
    uniforms.uK9Zap.value.y = x < 0 ? 0 : x > 1 ? 1 : x;
  }, setFade(x) {
    x = x < 0 ? 0 : x > 1 ? 1 : x, uniforms.uK9Fade.value = x, mesh.castShadow = x > 0.4;
  }, dispose() {
    materials.main.dispose(), materials.fx.dispose(), skeleton.dispose(), fxMesh.parent && fxMesh.parent.remove(fxMesh);
  } };
  return skin.setTeam(team), skin.info.buildMs = (nowSeconds() - startSeconds) * 1e3, skin;
}
var TAU_ANIM = Math.PI * 2, clampAnim = (value, min, max) => value < min ? min : value > max ? max : value, clamp01 = (value) => value < 0 ? 0 : value > 1 ? 1 : value, mix = (from, to, amount) => from + (to - from) * amount, smooth01d = (value) => (value = value < 0 ? 0 : value > 1 ? 1 : value, value * value * (3 - 2 * value)), smoothStepAnim = (edge0, edge1, x) => smooth01d((x - edge0) / (edge1 - edge0)), smootherStep01 = (value) => (value = value < 0 ? 0 : value > 1 ? 1 : value, value * value * value * (value * (value * 6 - 15) + 10)), dampAnim = (value, target, rate, dt) => value + (target - value) * (1 - Math.exp(-rate * dt)), fract = (value) => value - Math.floor(value), wrapUnit = (value) => value - Math.floor(value + 0.5), wrapAngle = (value) => (value = (value + Math.PI) % TAU_ANIM, value < 0 && (value += TAU_ANIM), value - Math.PI), linearRamp = (value, min, max) => value <= min ? 0 : value >= max ? 1 : (value - min) / (max - min), smoothRamp2 = (value, min, max) => smooth01d(linearRamp(value, min, max));
function springResponse(x, start, end, zeta = 0.5) {
  if (x <= start) return 0;
  let ratio = (x - start) / (end - start);
  if (ratio >= 2) return 1;
  let omega = 4 / zeta, omegaD = omega * Math.sqrt(1 - zeta * zeta);
  return 1 - Math.exp(-zeta * omega * ratio) * (Math.cos(omegaD * ratio) + zeta * omega / omegaD * Math.sin(omegaD * ratio));
}
function easeOvershoot(x, start, end, overshoot = 0.06) {
  let ratio = (x - start) / (end - start);
  return ratio <= 0 ? 0 : ratio < 0.8 ? (1 + overshoot) * smootherStep01(ratio / 0.8) : 1 + overshoot * (1 - smootherStep01((ratio - 0.8) / 0.45));
}
var sineBump = (x, start, end) => {
  let ratio = linearRamp(x, start, end), sine = Math.sin(Math.PI * ratio);
  return sine * sine;
};
function sampleTable(keys, values, x) {
  let count = keys.length;
  if (x <= keys[0]) return values[0];
  if (x >= keys[count - 1]) return values[count - 1];
  let index = 1;
  for (; keys[index] < x; ) index++;
  return values[index - 1] + (values[index] - values[index - 1]) * (x - keys[index - 1]) / (keys[index] - keys[index - 1]);
}
function stepSpring(spring, target, omega, zeta, dt) {
  let f = 1 + 2 * dt * zeta * omega, w2 = dt * omega * omega, hw2 = dt * w2, invDet = 1 / (f + hw2), position = (f * spring.x + dt * spring.v + hw2 * target) * invDet;
  return spring.v = (spring.v + w2 * (target - spring.x)) * invDet, spring.x = position, position;
}
var makeSpring = (value = 0) => ({ x: value, v: 0 }), hash1 = (value) => {
  let hashed = Math.sin(value * 127.1 + 311.7) * 43758.5453;
  return hashed - Math.floor(hashed);
};
function noise1(x, seed = 0) {
  let cell = Math.floor(x), frac = x - cell, eased = frac * frac * (3 - 2 * frac);
  return mix(hash1(cell + seed * 57.3), hash1(cell + 1 + seed * 57.3), eased) * 2 - 1;
}
function nextRandom(state) {
  return state.s = Math.imul(state.s, 1103515245) + 12345 >>> 1 & 1073741823, state.s / 1073741824;
}
var hypot2 = (a, b) => Math.sqrt(a * a + b * b);
var WALK_PHASES = [0.25, 0.75, 0, 0.5], TROT_PHASES = [0.5, 1, 0, 0.5], GALLOP_PHASES = [0.62, 0.52, 0, 0.1], WALK_SPEEDS = [0, 0.3, 0.8, 1.6, 2.6], WALK_CADENCE = [0.78, 0.92, 1.38, 1.92, 2.4], WALK_DUTY = [0.8, 0.78, 0.7, 0.62, 0.56], TROT_SPEEDS = [0, 1, 2, 3, 4.2, 5.5, 7], TROT_CADENCE = [1.5, 1.75, 2.12, 2.48, 2.86, 3.15, 3.4], TROT_DUTY = [0.58, 0.56, 0.5, 0.44, 0.38, 0.34, 0.31], GALLOP_SPEEDS = [4, 5.5, 7, 8.5, 9.5, 11], GALLOP_CADENCE = [2.3, 2.5, 2.75, 3, 3.15, 3.4], GALLOP_DUTY = [0.32, 0.27, 0.23, 0.205, 0.19, 0.175], MAX_STRIDE = 0.6;
function setGaitParams(out, speed, trot, gallop) {
  let walkFreq = sampleTable(WALK_SPEEDS, WALK_CADENCE, speed), trotFreq = sampleTable(TROT_SPEEDS, TROT_CADENCE, speed), gallopFreq = sampleTable(GALLOP_SPEEDS, GALLOP_CADENCE, speed), walkDuty = sampleTable(WALK_SPEEDS, WALK_DUTY, speed), trotDuty = sampleTable(TROT_SPEEDS, TROT_DUTY, speed), gallopDuty = sampleTable(GALLOP_SPEEDS, GALLOP_DUTY, speed), freq = mix(mix(walkFreq, trotFreq, trot), gallopFreq, gallop), duty = mix(mix(walkDuty, trotDuty, trot), gallopDuty, gallop), minFreq = speed * duty / MAX_STRIDE;
  freq < minFreq && (freq = minFreq), out.f = freq, out.duty = duty;
  let walkLift = 0.035 + 0.03 * Math.min(1, speed / 1.4), trotLift = 0.07 + 0.035 * Math.min(1, speed / 4.2), gallopLift = 0.13 + 0.05 * Math.min(1, (speed - 5) / 4.5);
  out.lift = mix(mix(walkLift, trotLift, trot), gallopLift, gallop), out.crouch = mix(0.012 * trot, 0.065, gallop), out.narrow = mix(0.03 * trot, 0.045, gallop), out.reach = 0.07 * gallop;
  for (let index = 0; index < 4; index++) out.off[index] = mix(mix(WALK_PHASES[index], TROT_PHASES[index], trot), GALLOP_PHASES[index], gallop);
  return out;
}
var makeGaitParams = () => ({ f: 1, duty: 0.7, lift: 0.05, crouch: 0, narrow: 0, reach: 0, off: [0.25, 0.75, 0, 0.5] });
var FOOT_STANCE = 0, FOOT_SWING = 1, FOOT_STEP = 2, FOOT_FREE = 3, FOOT_POSED = 4, LEG_MAX = DOG.upper + DOG.lower - 4e-3, STANCE_HALF_WIDTH = DOG.hipX + DOG.hipOut, TURN_RADIUS = hypot2(STANCE_HALF_WIDTH, DOG.hipZ), LEG_COMFORT = LEG_MAX * 0.93, REACH_LIMIT = 0.95, LEG_MIN = 0.125, SIN_HIP_LIMIT = Math.sin(DOG_LIMITS.a[0] + 0.035), COS_HIP_LIMIT = Math.cos(DOG_LIMITS.a[0] + 0.035), Vector3D = THREE.Vector3, footScratch = new Vector3D(), pullScratch = new Vector3D(), quatSpareB = new THREE.Quaternion(), bodyEuler = new THREE.Euler(0, 0, 0, "YXZ");
function trapezoidEase(x, easeIn = 0.16, easeOut = 0.22) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  let scale = 1 / (1 - 0.5 * (easeIn + easeOut));
  if (x < easeIn) {
    let ratio = x / easeIn;
    return scale * easeIn * (ratio * ratio * ratio - 0.5 * ratio * ratio * ratio * ratio);
  }
  if (x > 1 - easeOut) {
    let ratio = (1 - x) / easeOut;
    return 1 - scale * easeOut * (ratio * ratio * ratio - 0.5 * ratio * ratio * ratio * ratio);
  }
  return scale * (x - 0.5 * easeIn);
}
var SWING_APEX = 0.4, SWING_RISE_SLOPE = 2.3, SWING_FALL_SLOPE = 1;
function swingLift(progress) {
  if (progress <= 0 || progress >= 1) return 0;
  if (progress < SWING_APEX) {
    let ratio = progress / SWING_APEX, r2 = ratio * ratio, r3 = r2 * ratio;
    return (r3 - 2 * r2 + ratio) * SWING_RISE_SLOPE + (-2 * r3 + 3 * r2);
  }
  let ratioB = (progress - SWING_APEX) / (1 - SWING_APEX), q2 = ratioB * ratioB, s = q2 * ratioB;
  return 2 * s - 3 * q2 + 1 - (s - q2) * SWING_FALL_SLOPE;
}
var DogFoot = class {
  constructor(index) {
    this.i = index, this.side = sideSign(index), this.front = isFrontLeg(index), this.mode = FOOT_STANCE, this.pos = new Vector3D(), this.g = 0, this.gs = 0, this.k = 0, this.u = 0, this.p0 = new Vector3D(), this.p1 = new Vector3D(), this.g0 = 0, this.g1 = 0, this.qx = 1e9, this.qz = 1e9, this.locked = false, this.lift = 0.06, this.tRem = 0, this.wait = 0, this.nog = false, this.strain = false, this.landed = false, this.from = new Vector3D(), this.to = new Vector3D(), this.t = 0, this.dur = 0.2, this.sLift = 0.04, this.over = 0, this.str = 0.2, this.hold = 0, this.rel = new Vector3D(), this.relV = new Vector3D(), this.relT = new Vector3D(), this.freeW = 24, this.bs = new Vector3D(), this.bsP = new Vector3D(), this.ang = [0, 0, 0], this.angV = [0, 0, 0], this.angT = [0, 0, 0], this.poseW = 14, this.floor = false, this.load = 0, this.loadK = 1, this.reach = 0, this.reachP = 0, this.miss = 0, this.inM = 1, this.home = new Vector3D(), this.down = false;
  }
}, DogMotion = class {
  constructor({ ground: ground = null, clear: clear = null, seed: seed = 1 } = {}) {
    this.ground = ground, this.clear = clear, this.state = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vy: 0, vz: 0, grounded: true, mode: "folded", lookAt: null, hp: 1, alert: 0 }, this.pose = makeDogPose(), this.P_STAND = standingPose(), this.P_FOLD = restingPose(), this.legs = [new DogFoot(0), new DogFoot(1), new DogFoot(2), new DogFoot(3)], this.G = makeGaitParams(), this.rng = { s: seed * 2654435761 >>> 2 & 1073741823 }, this.seed = seed, this.onStep = null, this._c = new Vector3D(), this.live = false, this.time = seed * 7.31, this.mode = "none", this.px = 0, this.py = 0, this.pz = 0, this.pyaw = 0, this.vx = 0, this.vz = 0, this.vyM = 0, this.ax = 0, this.az = 0, this.wy = 0, this.speed = 0, this.sEff = 0, this.peak = 0, this.sy = 0, this.cy = 1, this.dirx = 0, this.dirz = -1, this.gaitOn = false, this.Phi = 0, this.trotOn = false, this.gallopOn = false, this.trotK = 0, this.gallopK = 0, this.settleT = 0, this.spread = 0.02, this.brx = 0, this.brz = 0, this.cadence = 1, this.air = false, this.airT = 0, this.landT = 9, this.skid = 0, this.limpLeg = -1, this.limpK = 0, this.slopeK = 0, this.idt = 60, this.gOK = true, this.vF = 0, this.vR = 0, this.latK = 0, this.goal = { h: DOG.stand, x: 0, z: 0, pitch: 0, roll: 0, yaw: 0, terrain: 1, sink: 0.2, gait: true, settle: true, idle: 1, gaze: 0, gazeW: 26, gazeYaw: 0, gazePitch: 0, neck: 0.25, stab: 1, tilt: 0, headRoll: 0, headYaw: 0, headPitch: 0, script: 0, sNeck: [0, 0], sHead: [0, 0, 0], ears: [0.15, 0.15], earW: 34, tail: [[0, 0.1], [0, 0.05], [0, 0]], tailW: 20, tailZ: 0.24, wag: 0, jaw: 0, power: 1, alert: 0, charge: 0, shock: 0 }, this.supY = makeSpring(), this.supP = makeSpring(), this.supR = makeSpring(), this.supT = 0, this.supV = 0, this.hv = makeSpring(), this.pt = makeSpring(), this.rl = makeSpring(), this.sx = makeSpring(), this.sz = makeSpring(), this.yw = makeSpring(), this.loadAvg = 0, this.gPitch = 0, this.gRoll = 0, this.gX = 0, this.aX = makeSpring(), this.aY = makeSpring(), this.aZ = makeSpring(), this.gaitK = 0, this.bobS = makeSpring(), this.slope = 0, this.io = [makeSpring(), makeSpring(), makeSpring(), makeSpring(), makeSpring(), makeSpring()], this.fin = new Float64Array(6), this.finV = new Float64Array(6), this.finS = new Float64Array(6), this.rawP = new Float64Array(6), this.blend = 0, this.ioW = 17, this.finOk = false, this.bpos = new Vector3D(0, DOG.stand, 0), this.bq = new THREE.Quaternion(), this.bqi = new THREE.Quaternion(), this.bodyW = new Vector3D(0, DOG.stand, 0), this.pitch = 0, this.roll = 0, this.yawOff = 0, this.free = false, this.fq = new THREE.Quaternion(), this.idleX = makeSpring(), this.idleTx = 0, this.idleT = 2 + nextRandom(this.rng) * 3, this.pawLeg = -1, this.pawT = 0, this.effort = 0, this.gaitName = "stand";
  }
  gy(px, pz) {
    let state = this.state, baseY = state.y;
    if (!this.ground) return this.gOK = true, baseY;
    let distance = hypot2(px - state.x, pz - state.z), reach = Math.min(0.2 + 0.72 * distance, 0.85), height = this.ground(px, pz, baseY + reach);
    return height <= baseY + reach + 0.06 && height >= baseY - Math.min(0.3 + 0.8 * distance, 0.66) ? height - baseY > 0.24 && this.ground(0.5 * (px + state.x), 0.5 * (pz + state.z), baseY + reach) - baseY < 0.5 * (height - baseY) - 0.2 ? (this.gOK = false, baseY) : (this.gOK = true, height) : (this.gOK = false, baseY);
  }
  homeAt(foot, centerX, centerZ, yaw, out) {
    let cos = Math.cos(yaw), sin = Math.sin(yaw), gait = this.G, side = foot.side * (STANCE_HALF_WIDTH + this.spread - gait.narrow + 0.045 * this.latK), ahead = (foot.front ? -DOG.hipZ : DOG.hipZ) - gait.reach - 0.07 * this.slope;
    return out.x = centerX + side * cos + ahead * sin, out.z = centerZ - side * sin + ahead * cos, out;
  }
  toWorld(point) {
    let state = this.state, px = point.x, pz = point.z;
    return point.x = state.x + px * this.cy + pz * this.sy, point.y += state.y, point.z = state.z - px * this.sy + pz * this.cy, point;
  }
  toLocal(point) {
    let state = this.state, px = point.x - state.x, pz = point.z - state.z;
    return point.x = px * this.cy - pz * this.sy, point.y -= state.y, point.z = px * this.sy + pz * this.cy, point;
  }
  footOfPose(index, pose, out) {
    return this.toWorld(dogFootPosition(index, pose.leg[index], out).applyQuaternion(pose.quat).add(pose.pos));
  }
  plant(foot, px, pz) {
    foot.mode = FOOT_STANCE, foot.g = this.gy(px, pz), foot.gs = foot.g, foot.pos.set(px, foot.g + DOG.foot, pz), foot.k = 0.5, foot.down = true;
  }
  step(foot, px, pz, duration = 0.18, lift = 0.05, overshoot = 0, strength = 0.2, hold = 0) {
    foot.from.copy(foot.pos), foot.g0 = foot.mode === FOOT_STANCE ? foot.g : foot.gs, foot.to.set(px, 0, pz), foot.g1 = this.gy(px, pz), foot.mode = FOOT_STEP, foot.t = 0, foot.dur = duration, foot.sLift = lift, foot.over = overshoot, foot.str = strength, foot.hold = hold, foot.down = false;
  }
  freeLeg(foot, px, py, pz, stiffness = 24) {
    foot.mode !== FOOT_FREE && (foot.rel.copy(foot.bs), foot.relV.subVectors(foot.bs, foot.bsP).multiplyScalar(this.idt), foot.relV.lengthSq() > 64 && foot.relV.setLength(8), foot.mode = FOOT_FREE, foot.down = false), foot.relT.set(px, py, pz), foot.freeW = stiffness;
  }
  poseLeg(foot, roll, upperAngle, kneeAngle, stiffness = 14, floor = false) {
    if (foot.mode !== FOOT_POSED) {
      let current = this.pose.leg[foot.i];
      foot.ang[0] = current[0], foot.ang[1] = current[1], foot.ang[2] = current[2], foot.angV[0] = foot.angV[1] = foot.angV[2] = 0, foot.mode = FOOT_POSED, foot.down = false;
    }
    foot.angT[0] = roll, foot.angT[1] = upperAngle, foot.angT[2] = kneeAngle, foot.poseW = stiffness, foot.floor = floor;
  }
  land(foot, duration = 0.06, strength = 0.5, offsetX = 0, offsetZ = 0) {
    foot.mode !== FOOT_STANCE && (foot.mode === FOOT_STEP && foot.t > 0.5 || this.step(foot, foot.pos.x + offsetX, foot.pos.z + offsetZ, duration, 0, 0, strength));
  }
  touch(foot, impact) {
    if (foot.mode = FOOT_STANCE, foot.k = 0, foot.down = true, foot.pos.y = foot.g + DOG.foot, foot.gs = foot.g, impact > 0) {
      let force = impact * (0.35 + 0.65 * this.gallopK);
      this.hv.v -= 0.16 * force, this.pt.v += (foot.front ? -0.5 : 0.42) * force, this.rl.v -= foot.side * 0.3 * force, this.onStep && this.onStep(foot.i, this._c.set(foot.pos.x, foot.g, foot.pos.z), impact);
    }
  }
  snap() {
    let state = this.state;
    this.px = state.x, this.py = state.y, this.pz = state.z, this.pyaw = state.yaw, this.vx = state.vx || 0, this.vz = state.vz || 0, this.vyM = 0, this.ax = this.az = 0, this.wy = 0, this.peak = 0, this.sy = Math.sin(state.yaw), this.cy = Math.cos(state.yaw), this.gaitOn = false, this.trotOn = this.gallopOn = false, this.trotK = this.gallopK = 0, this.slopeK = 0;
    for (let item of this.legs) item.reach = item.reachP = 0.8, item.strain = false, item.landed = false, item.nog = false;
    setGaitParams(this.G, 0, 0, 0);
    for (let item of this.legs) this.homeAt(item, state.x, state.z, state.yaw, footScratch), this.plant(item, footScratch.x, footScratch.z), item.load = 0, item.bs.set(item.side * STANCE_HALF_WIDTH, -DOG.stand + DOG.foot, item.front ? -DOG.hipZ : DOG.hipZ), item.bsP.copy(item.bs);
    for (let item of ["supP", "supR", "hv", "pt", "rl", "sx", "sz", "yw", "idleX", "aX", "aY", "aZ", "bobS"]) this[item].x = 0, this[item].v = 0;
    this.slope = 0, this.supY.x = state.y, this.supY.v = 0, this.supT = state.y, this.supV = 0;
    for (let item of this.io) item.x = 0, item.v = 0;
    this.loadAvg = this.gPitch = this.gRoll = this.gX = this.gaitK = 0, this.blend = 0, this.air = false, this.free = false, this.live = true, this.finOk = false;
  }
  kin(dt) {
    let state = this.state;
    this.idt = 1 / dt;
    let moveX = state.x - this.px, moveY = state.y - this.py, moveZ = state.z - this.pz;
    this.sy = Math.sin(state.yaw), this.cy = Math.cos(state.yaw);
    let blend = 1 - Math.exp(-30 * dt), prevVx = this.vx, prevVz = this.vz;
    this.vx += (moveX / dt - this.vx) * blend, this.vz += (moveZ / dt - this.vz) * blend;
    let accBlend = 1 - Math.exp(-9 * dt);
    this.ax += (clampAnim((this.vx - prevVx) / dt, -42, 42) - this.ax) * accBlend, this.az += (clampAnim((this.vz - prevVz) / dt, -42, 42) - this.az) * accBlend, this.vyM = dampAnim(this.vyM, clampAnim(moveY / dt, -15, 15), 20, dt), this.wy = dampAnim(this.wy, clampAnim(wrapAngle(state.yaw - this.pyaw) / dt, -12, 12), 24, dt), this.px = state.x, this.py = state.y, this.pz = state.z, this.pyaw = state.yaw;
    let speed = hypot2(this.vx, this.vz);
    if (this.speed = speed, this.vF = -(this.vx * this.sy + this.vz * this.cy), this.vR = this.vx * this.cy - this.vz * this.sy, speed > 0.25) {
      let blend = 1 - Math.exp(-12 * dt);
      this.dirx += (this.vx / speed - this.dirx) * blend, this.dirz += (this.vz / speed - this.dirz) * blend;
    }
    let prevPeak = this.peak;
    this.peak = Math.max(speed, dampAnim(prevPeak, speed, 4, dt));
    let braking = clamp01((this.peak - speed - 0.5) / 2) * Math.min(0.2, 0.042 * this.peak), length = hypot2(this.dirx, this.dirz) || 1;
    this.brx = this.dirx / length * braking, this.brz = this.dirz / length * braking;
  }
  gait(dt) {
    let timing = this.G, goal = this.goal, feet = this.legs, state = this.state, speed = this.sEff = Math.max(this.speed, Math.abs(this.wy) * TURN_RADIUS * 0.9);
    this.trotOn ? speed < 1.85 && (this.trotOn = false) : speed > 2.25 && (this.trotOn = true), this.gallopOn ? speed < 5.2 && (this.gallopOn = false) : speed > 5.9 && (this.gallopOn = true), this.trotK = dampAnim(this.trotK, this.trotOn ? 1 : 0, 9, dt), this.gallopK = dampAnim(this.gallopK, this.gallopOn ? 1 : 0, 7, dt), setGaitParams(timing, speed, this.trotK, this.gallopK);
    let turnFreq = Math.abs(this.wy) * timing.duty / 0.95;
    if (timing.f < turnFreq && (timing.f = turnFreq), this.speed > 0.05) {
      let forwardRatio = this.vF / this.speed, sideRatio = this.vR / this.speed, strideFreq = this.speed * timing.duty * hypot2(forwardRatio / (0.6 - 0.27 * this.slopeK), sideRatio / 0.33);
      timing.f < strideFreq && (timing.f = strideFreq), this.latK = Math.abs(sideRatio);
    } else this.latK = 0;
    timing.f *= this.cadence;
    let freq = timing.f, duty = timing.duty, walking = goal.gait && !this.air && speed > (this.gaitOn ? 0.1 : 0.22);
    walking && !this.gaitOn ? this.gaitStart() : !walking && this.gaitOn && (this.gaitOn = false, this.settleT = 0.1 + 0.02 * Math.min(this.peak, 6)), this.gaitOn && (this.Phi = fract(this.Phi + freq * dt));
    let minStance = this.gallopK > 0.4 ? 0 : this.trotK > 0.5 ? duty > 0.5 ? 2 : 0 : 2, stance = 0;
    for (let index = 0; index < 4; index++) feet[index].mode === FOOT_STANCE && stance++;
    let limp = this.limpK;
    for (let worst = 0; worst < 4; worst++) {
      let foot = feet[worst], limping = worst === this.limpLeg ? limp : 0;
      if (this.homeAt(foot, state.x, state.z, state.yaw, foot.home), foot.mode === FOOT_STANCE) if (foot.gs = foot.g, this.skid > 0 && (foot.pos.x += this.vx * dt * this.skid, foot.pos.z += this.vz * dt * this.skid), this.gaitOn) {
        let phaseError = wrapUnit(fract(this.Phi + timing.off[worst]) - foot.k * duty);
        foot.k += dt * freq / duty * (1 + clampAnim(phaseError * 5, -0.6, 1.2)) * (1 + 0.9 * limping);
        let wave = foot.k < 1 ? Math.sin(Math.PI * foot.k) : 0;
        foot.load = wave * wave * foot.loadK * (1 - 0.55 * limping), foot.reach + Math.max(0, foot.reach - foot.reachP) * 1.3 > 0.972 && (foot.strain = true), (foot.strain || (foot.k >= 1 || foot.reach > REACH_LIMIT && foot.k > 0.3) && stance - 1 >= minStance) && (this.liftoff(foot), stance--);
      } else foot.load = dampAnim(foot.load, 0, 14, dt), foot.strain && goal.settle && this.settleT > 0 && (this.settleT = 0);
      else if (foot.mode === FOOT_SWING) {
        let phaseError = this.gaitOn ? wrapUnit(fract(this.Phi + timing.off[worst]) - (duty + foot.u * (1 - duty))) : 0, wave = limping > 0 ? 1 - 0.55 * limping * Math.exp(-((foot.u - 0.42) * (foot.u - 0.42)) / 0.012) : 1, swingRate = Math.max(freq, 1.6) / (1 - duty) * (1 + clampAnim(phaseError * 2.5, -0.3, 0.45)) * wave;
        if (foot.u += dt * swingRate, this.swing(foot, (1 - foot.u) / swingRate, limping), foot.load = 0, foot.u >= 1) if (foot.nog) foot.u = 0.999, foot.locked = false;
        else {
          if (Math.abs(foot.pos.x - foot.p1.x) + Math.abs(foot.pos.z - foot.p1.z) > 0.02) {
            let height = this.gy(foot.pos.x, foot.pos.z);
            this.gOK && (foot.g = height);
          }
          footScratch.set(foot.pos.x - this.bodyW.x, foot.g + DOG.foot - this.bodyW.y, foot.pos.z - this.bodyW.z);
          {
            let height = footScratch.x, offsetZ = footScratch.z;
            footScratch.x = height * this.cy - offsetZ * this.sy, footScratch.z = height * this.sy + offsetZ * this.cy;
          }
          this.legD(foot, footScratch.applyQuaternion(this.bqi)) > LEG_MAX * 0.968 && foot.wait < 0.25 ? (foot.u = 0.999, foot.g1 = foot.g, foot.locked = false, foot.wait += dt) : (this.touch(foot, clampAnim((0.2 + 0.085 * speed) * (1 - 0.4 * limping), 0, 1)), stance++);
        }
      } else foot.mode === FOOT_STEP ? (this.stepLeg(foot, dt), foot.load = 0, foot.mode === FOOT_STANCE && stance++) : (foot.load = 0, foot.gs = state.y);
    }
    if (!this.gaitOn && goal.settle && !this.air && (this.settleT -= dt, this.settleT <= 0)) {
      let forwardRatio = 0.075, pick = -1, moving = 0;
      for (let foot = 0; foot < 4; foot++) {
        let distance = feet[foot];
        if (distance.mode !== FOOT_STANCE) {
          (distance.mode === FOOT_STEP || distance.mode === FOOT_SWING) && moving++;
          continue;
        }
        let error = hypot2(distance.pos.x - distance.home.x, distance.pos.z - distance.home.z);
        (distance.reach > 0.94 || distance.strain) && (error += 0.2), error > forwardRatio && (forwardRatio = error, pick = foot);
      }
      if (pick >= 0 && moving === 0) {
        let phaseError = feet[pick], wave = Math.min(forwardRatio, 0.4);
        this.step(phaseError, phaseError.home.x + (nextRandom(this.rng) - 0.5) * 0.02, phaseError.home.z + (nextRandom(this.rng) - 0.5) * 0.02, clampAnim(0.15 + 0.3 * wave, 0.16, 0.28), 0.03 + 0.11 * wave, 0, 0.18 + 0.4 * wave), this.settleT = phaseError.dur + 0.03 + nextRandom(this.rng) * 0.05;
      }
    }
    this.skid = dampAnim(this.skid, 0, 16, dt), this.skid < 0.02 && (this.skid = 0), this.gaitName = this.gaitOn ? this.gallopK > 0.5 ? "gallop" : this.trotK > 0.5 ? "trot" : "walk" : "stand";
  }
  gaitStart() {
    let timing = this.G, feet = this.legs, state = this.state, duty = timing.duty, best = 1e9, first = 2;
    for (let index = 0; index < 4; index++) {
      let foot = feet[index];
      if (foot.mode !== FOOT_STANCE) continue;
      let relX = foot.home.x - state.x, relZ = foot.home.z - state.z, velX = this.vx + this.wy * relZ, velZ = this.vz - this.wy * relX, length = hypot2(velX, velZ) || 1, along = ((foot.pos.x - foot.home.x) * velX + (foot.pos.z - foot.home.z) * velZ) / length - (foot.front ? 0 : 0.012) - (index === 2 ? 4e-3 : 0);
      along < best && (best = along, first = index);
    }
    this.Phi = fract(duty - timing.off[first] + 1e-4);
    for (let index = 0; index < 4; index++) {
      let foot = feet[index];
      if (foot.mode !== FOOT_STANCE) continue;
      let phase = fract(this.Phi + timing.off[index]);
      foot.k = phase < duty ? phase / duty : phase - duty < 0.06 ? 1 : 0.72;
    }
    this.gaitOn = true;
  }
  liftoff(foot) {
    foot.mode = FOOT_SWING, foot.u = 0, foot.p0.copy(foot.pos), foot.g0 = foot.g, foot.g1 = foot.g, foot.qx = 1e9, foot.locked = false, foot.down = false, foot.wait = 0, foot.lift = this.G.lift * (foot.i === this.limpLeg ? 1 - 0.45 * this.limpK : 1);
  }
  swing(foot, timeLeft, limp) {
    let timing = this.G, state = this.state, phase = foot.u;
    if (foot.tRem = timeLeft > 0 ? timeLeft : 0, !foot.locked) {
      let lead = timeLeft + (this.gaitOn ? 0.5 * timing.duty / timing.f * (1 - 0.4 * limp) : 0);
      this.homeAt(foot, state.x + this.vx * lead, state.z + this.vz * lead, state.yaw + this.wy * lead, foot.p1), foot.p1.x += this.brx, foot.p1.z += this.brz;
      let shiftX = foot.p1.x - foot.qx, shiftZ = foot.p1.z - foot.qz;
      shiftX * shiftX + shiftZ * shiftZ > 6e-4 && (foot.g1 = this.gy(foot.p1.x, foot.p1.z), foot.nog = !this.gOK, foot.qx = foot.p1.x, foot.qz = foot.p1.z), phase > 0.8 && (foot.locked = true, foot.g1 = this.gy(foot.p1.x, foot.p1.z), foot.nog = !this.gOK);
    }
    let rise = foot.g1 - foot.g0, slope = clampAnim(rise / 0.15, -1, 1), absRise = Math.abs(rise), step = absRise < 0.2 ? absRise : 0.2, gallop = this.gallopK, progress = trapezoidEase(slope > 0 ? (phase - 0.16 * slope) / (1 - 0.16 * slope) : slope < 0 ? phase / (1 + 0.18 * slope) : phase, 0.16 + 0.2 * gallop, 0.22 + 0.12 * gallop);
    foot.pos.x = foot.p0.x + (foot.p1.x - foot.p0.x) * progress, foot.pos.z = foot.p0.z + (foot.p1.z - foot.p0.z) * progress, foot.gs = rise >= 0 ? foot.g0 + step * smoothStepAnim(0, 0.24, phase) + (absRise - step) * smoothStepAnim(0.05, 0.7, progress) : foot.g0 - (absRise - step) * smoothStepAnim(0.25, 0.9, progress) - step * smoothStepAnim(0.72, 1, phase);
    let sine = Math.sin(Math.PI * phase), lift = gallop > 0.01 ? swingLift(phase) * (1 - gallop) + sine * sine * gallop : swingLift(phase);
    if (foot.pos.y = foot.gs + DOG.foot + (foot.lift + Math.min(0.11, 0.3 * Math.abs(rise))) * lift, rise !== 0 || this.slopeK > 0.05) {
      let floor = this.gy(foot.pos.x, foot.pos.z) + DOG.foot + 0.014 * sine;
      this.gOK && foot.pos.y < floor && (foot.pos.y = floor);
    }
    foot.g = foot.g1;
  }
  stepLeg(foot, dt) {
    if (foot.hold > 0 && foot.t >= 0.5 && (foot.hold -= dt, foot.hold > 0)) return;
    foot.t += dt / foot.dur;
    let ratio = foot.t < 1 ? foot.t : 1, eased = smooth01d(ratio), progress = eased + foot.over * Math.sin(Math.PI * ratio) * eased;
    foot.pos.x = foot.from.x + (foot.to.x - foot.from.x) * progress, foot.pos.z = foot.from.z + (foot.to.z - foot.from.z) * progress, foot.gs = foot.g0 + (foot.g1 - foot.g0) * eased;
    let startHeight = foot.from.y - foot.g0 - DOG.foot;
    if (foot.pos.y = foot.gs + DOG.foot + startHeight * (1 - eased) + (foot.sLift + 0.45 * Math.abs(foot.g1 - foot.g0)) * swingLift(ratio), foot.t >= 1) {
      if (foot.g = foot.g1, Math.abs(foot.pos.x - foot.to.x) + Math.abs(foot.pos.z - foot.to.z) > 0.02) {
        let height = this.gy(foot.pos.x, foot.pos.z);
        this.gOK && (foot.g = height);
      }
      this.touch(foot, foot.str), foot.k = 0.5;
    }
  }
  body(dt) {
    let state = this.state, feet = this.legs, timing = this.G, goal = this.goal, frontGround = 0.5 * (feet[0].gs + feet[1].gs), rearGround = 0.5 * (feet[2].gs + feet[3].gs), leftGround = 0.5 * (feet[0].gs + feet[2].gs), rightGround = 0.5 * (feet[1].gs + feet[3].gs);
    if (this.air) this.supY.x = state.y, this.supY.v = 0, this.supT = state.y, this.supV = 0, stepSpring(this.supP, 0, 14, 1, dt), stepSpring(this.supR, 0, 14, 1, dt);
    else {
      let ground = 0.5 * (frontGround + rearGround), blend = 1 - Math.exp(-8 * dt);
      this.supV += (clampAnim((ground - this.supT) / dt, -3, 3) - this.supV) * blend, this.supT = ground;
      let omega = mix(30, 11, smoothStepAnim(1.5, 3.5, this.speed));
      stepSpring(this.supY, ground + this.supV * (2 / omega), omega, 1, dt), stepSpring(this.supP, Math.atan2(frontGround - rearGround, 2 * DOG.hipZ) * 0.88, 16, 1, dt), stepSpring(this.supR, Math.atan2(rightGround - leftGround, 2 * STANCE_HALF_WIDTH) * 0.32, 12, 1, dt);
    }
    this.slope = dampAnim(this.slope, this.air ? 0 : clampAnim((frontGround - rearGround) / 0.36, -1, 1), 7, dt), this.slopeK = Math.abs(this.slope);
    let frontLoad = feet[0].load + feet[1].load, rearLoad = feet[2].load + feet[3].load, leftLoad = feet[0].load + feet[2].load, rightLoad = feet[1].load + feet[3].load, totalLoad = frontLoad + rearLoad;
    this.gaitK = dampAnim(this.gaitK, this.gaitOn ? 1 : 0, this.gaitOn ? 5 : 9, dt), this.loadAvg = dampAnim(this.loadAvg, totalLoad, 1.5 * timing.f, dt);
    let trot = this.trotK, gallop = this.gallopK, gaitBlend = this.gaitK;
    stepSpring(this.bobS, -mix(mix(8e-3, 0.014, trot), 0.03, gallop) * (totalLoad - this.loadAvg) * gaitBlend, 14 * timing.f, 0.8, dt), this.gPitch = dampAnim(this.gPitch, mix(mix(0.016, 6e-3, trot), 0.1, gallop) * (rearLoad - frontLoad) * gaitBlend, 7 * timing.f, dt), this.gRoll = dampAnim(this.gRoll, mix(mix(0.028, 8e-3, trot), 0.018, gallop) * (rightLoad - leftLoad) * gaitBlend, 9 * timing.f, dt), this.gX = dampAnim(this.gX, mix(0.016, 3e-3, Math.max(trot, gallop)) * (rightLoad - leftLoad) * gaitBlend, 6 * timing.f, dt);
    let accForward = -(this.ax * this.sy + this.az * this.cy), accRight = this.ax * this.cy - this.az * this.sy, accSize = hypot2(accForward, accRight), airScale = this.air ? 0.25 : 1;
    stepSpring(this.pt, clampAnim(accForward * 0.0105, -0.2, 0.13) * airScale, 15.5, 0.42, dt), stepSpring(this.rl, clampAnim(-accRight * 0.017, -0.3, 0.3) * airScale, 16.5, 0.45, dt), stepSpring(this.hv, -Math.min(0.03, accSize * 16e-4) * airScale, 19, 0.42, dt), stepSpring(this.sx, clampAnim(-accRight * 11e-4, -0.03, 0.03) * airScale, 18, 0.5, dt), stepSpring(this.sz, clampAnim(accForward * 13e-4, -0.035, 0.035) * airScale, 18, 0.5, dt), stepSpring(this.yw, clampAnim(this.wy * 0.024, -0.13, 0.13), 17, 0.6, dt);
    let idleWeight = goal.idle * (1 - smoothStepAnim(0.15, 0.9, this.sEff)), time = this.time;
    stepSpring(this.idleX, this.idleTx * idleWeight, 4.2, 0.8, dt);
    let breath = Math.sin(time * 1.75), swayA = noise1(time * 2.3, this.seed), swayB = noise1(time * 1.9 + 40, this.seed), breathY = idleWeight * (45e-4 * breath + 13e-4 * swayA), breathPitch = idleWeight * (6e-3 * Math.sin(time * 1.75 - 0.9) + 4e-3 * swayB), breathRoll = idleWeight * 4e-3 * noise1(time * 1.3 + 80, this.seed) - this.idleX.x * 1.1, target = poseScratch, localX = goal.x + this.sx.x + this.gX + this.idleX.x, localZ = goal.z + this.sz.x;
    target[0] = state.x + localX * this.cy + localZ * this.sy, target[1] = this.supY.x + goal.h + this.bobS.x + this.hv.x + breathY - 0.11 * this.slopeK * goal.terrain, target[2] = state.z - localX * this.sy + localZ * this.cy, target[3] = goal.pitch + this.supP.x * goal.terrain + this.pt.x + this.gPitch + breathPitch, target[4] = goal.roll + this.supR.x * goal.terrain + this.rl.x + this.gRoll + breathRoll, target[5] = goal.yaw + this.yw.x;
    let springs = this.io, output = this.fin, outputVel = this.finV, carriedVel = this.finS, previousRaw = this.rawP, blendMode = this.finOk ? this.blend : 0;
    if (blendMode === 2) for (let channel = 0; channel < 6; channel++) carriedVel[channel] = outputVel[channel], springs[channel].x = output[channel] + outputVel[channel] * dt - target[channel], springs[channel].v = 0;
    else if (blendMode === 1) for (let channel = 0; channel < 6; channel++) springs[channel].v = carriedVel[channel] - (target[channel] - previousRaw[channel]) / dt;
    this.blend = blendMode === 2 ? 1 : 0;
    for (let channel = 0; channel < 6; channel++) {
      blendMode !== 2 && stepSpring(springs[channel], 0, this.ioW, 1, dt);
      let value = target[channel] + springs[channel].x;
      outputVel[channel] = this.finOk ? (value - output[channel]) / dt : 0, output[channel] = value, previousRaw[channel] = target[channel];
    }
    if (this.finOk = true, !this.free && goal.terrain > 0.5) {
      let floor = this.supY.x + goal.h - goal.sink, excess = floor - output[1];
      excess > 0 && (output[1] = floor - 0.04 * (1 - Math.exp(-excess / 0.04)));
    }
    this.toLocal(this.bpos.set(output[0], output[1], output[2])), this.pitch = output[3], this.roll = output[4], this.yawOff = output[5], this.free ? this.bq.copy(this.fq) : this.bq.setFromEuler(bodyEuler.set(output[3], output[5], output[4], "YXZ"));
  }
  legD(foot, point) {
    let toX = point.x - foot.side * DOG.hipX, toZ = point.z - (foot.front ? -DOG.hipZ : DOG.hipZ), planarSq = toX * toX + point.y * point.y - DOG.hipOut * DOG.hipOut;
    return Math.sqrt((planarSq > 1e-8 ? planarSq : 1e-8) + toZ * toZ);
  }
  solve(dt) {
    let feet = this.legs, pose = this.pose;
    for (let index = 0; index < 4; index++) {
      let foot = feet[index];
      if (foot.mode !== FOOT_FREE) continue;
      let stiffness = foot.freeW, rel = foot.rel, relVel = foot.relV, relTarget = foot.relT;
      springScratch.x = rel.x, springScratch.v = relVel.x, stepSpring(springScratch, relTarget.x, stiffness, 0.82, dt), rel.x = springScratch.x, relVel.x = springScratch.v, springScratch.x = rel.y, springScratch.v = relVel.y, stepSpring(springScratch, relTarget.y, stiffness, 0.82, dt), rel.y = springScratch.x, relVel.y = springScratch.v, springScratch.x = rel.z, springScratch.v = relVel.z, stepSpring(springScratch, relTarget.z, stiffness, 0.82, dt), rel.z = springScratch.x, relVel.z = springScratch.v;
    }
    this.bqi.copy(this.bq).invert();
    let pullX = 0, pullY = 0, pullZ = 0;
    for (let index = 0; index < 4; index++) {
      let foot = feet[index], weight = 1;
      if (foot.mode === FOOT_STANCE || foot.mode === FOOT_STEP) footScratch.copy(foot.pos);
      else if (foot.mode === FOOT_SWING && foot.u > 0.3 && !foot.nog) footScratch.set(foot.p1.x - this.vx * foot.tRem, foot.g1 + DOG.foot, foot.p1.z - this.vz * foot.tRem), weight = smoothStepAnim(0.3, 0.75, foot.u);
      else continue;
      this.toLocal(footScratch).sub(this.bpos).applyQuaternion(this.bqi);
      let distance = this.legD(foot, footScratch);
      if (distance <= LEG_COMFORT) continue;
      let excess = distance - LEG_COMFORT, amount = (excess < 0.025 ? excess * excess / 0.05 : Math.min(excess - 0.0125, 0.2)) / distance * weight;
      pullScratch.set((footScratch.x - foot.side * STANCE_HALF_WIDTH) * amount, footScratch.y * amount, (footScratch.z - (foot.front ? -DOG.hipZ : DOG.hipZ)) * amount).applyQuaternion(this.bq), pullX += pullScratch.x, pullY += pullScratch.y, pullZ += pullScratch.z;
    }
    let maxPull = 0.14, length = Math.sqrt(pullX * pullX + pullY * pullY + pullZ * pullZ);
    if (length > maxPull) {
      let index = maxPull / length;
      pullX *= index, pullY *= index, pullZ *= index;
    }
    stepSpring(this.aX, pullX, 42, 1, dt), stepSpring(this.aY, pullY, 42, 1, dt), stepSpring(this.aZ, pullZ, 42, 1, dt), this.bpos.x += this.aX.x, this.bpos.y += this.aY.x, this.bpos.z += this.aZ.x, pose.pos.copy(this.bpos), pose.quat.copy(this.bq), this.toWorld(this.bodyW.copy(this.bpos));
    for (let index = 0; index < 4; index++) {
      let foot = feet[index], angles = pose.leg[index];
      if (foot.bsP.copy(foot.bs), foot.mode === FOOT_POSED) {
        for (let value = 0; value < 3; value++) springScratch.x = foot.ang[value], springScratch.v = foot.angV[value], stepSpring(springScratch, foot.angT[value], foot.poseW, 0.7, dt), foot.ang[value] = springScratch.x, foot.angV[value] = springScratch.v, angles[value] = springScratch.x;
        if (dogFootPosition(index, angles, foot.bs), foot.floor) {
          this.toWorld(footScratch.copy(foot.bs).applyQuaternion(this.bq).add(this.bpos));
          let value = this.gy(footScratch.x, footScratch.z) + DOG.foot;
          footScratch.y < value && (footScratch.y = value, this.toLocal(footScratch).sub(this.bpos).applyQuaternion(this.bqi), solveDogLeg(index, footScratch, angles), foot.bs.copy(footScratch));
        }
        this.toWorld(foot.pos.copy(foot.bs).applyQuaternion(this.bq).add(this.bpos)), foot.reach = 0;
        continue;
      }
      if (foot.strain = false, foot.mode === FOOT_FREE) {
        if (foot.bs.copy(foot.rel), this.fit(foot, foot.bs), this.toWorld(foot.pos.copy(foot.bs).applyQuaternion(this.bq).add(this.bpos)), this.air && this.airT > 0.15) {
          let value = this.gy(foot.pos.x, foot.pos.z);
          this.gOK && foot.pos.y < value + DOG.foot && (foot.g = value, this.touch(foot, 1), foot.landed = true, this.skid < 0.9 && (this.skid = 0.9), this.toLocal(foot.bs.copy(foot.pos)).sub(this.bpos).applyQuaternion(this.bqi));
        }
      } else if (this.toLocal(foot.bs.copy(foot.pos)).sub(this.bpos).applyQuaternion(this.bqi), foot.mode === FOOT_STANCE) {
        let value = this.legD(foot, foot.bs), margin = this.inward(foot, foot.bs);
        (value > LEG_MAX * 0.972 || margin - (foot.inM < 1 ? Math.max(0, foot.inM - margin) * 1.3 : 0) < 0.012) && (foot.strain = true), foot.inM = margin;
      } else if ((foot.mode === FOOT_SWING || foot.mode === FOOT_STEP) && (foot.inM = 1, this.fit(foot, foot.bs) && (this.toWorld(foot.pos.copy(foot.bs).applyQuaternion(this.bq).add(this.bpos)), this.slopeK > 0.05 && foot.mode === FOOT_SWING))) {
        let value = this.gy(foot.pos.x, foot.pos.z) + DOG.foot;
        this.gOK && foot.pos.y < value && (foot.pos.y = value, this.toLocal(foot.bs.copy(foot.pos)).sub(this.bpos).applyQuaternion(this.bqi));
      }
      foot.miss = solveDogLeg(index, foot.bs, angles), foot.reachP = foot.reach, foot.reach = this.legD(foot, foot.bs) / LEG_MAX, foot.mode === FOOT_STANCE && (angles[0] <= DOG_LIMITS.a[0] + 1e-4 || angles[0] >= DOG_LIMITS.a[1] - 1e-4 || angles[1] <= DOG_LIMITS.p[0] + 1e-4 || angles[1] >= DOG_LIMITS.p[1] - 1e-4 || angles[2] <= DOG_LIMITS.k[0] + 1e-4 || angles[2] >= DOG_LIMITS.k[1] - 1e-4) && (foot.strain = true);
    }
  }
  inward(foot, point) {
    let depth = -point.y;
    return depth < 0.06 ? 1 : foot.side * point.x - DOG.hipX - (DOG.hipOut * COS_HIP_LIMIT + (depth + DOG.hipOut * SIN_HIP_LIMIT) / COS_HIP_LIMIT * SIN_HIP_LIMIT);
  }
  fit(foot, point) {
    let clamped = false;
    point.y > -0.085 && (point.y = -0.085, clamped = true);
    let distance = this.legD(foot, point);
    if (distance < LEG_MIN) {
      let sideX = foot.side * STANCE_HALF_WIDTH, hipZ = foot.front ? -DOG.hipZ : DOG.hipZ;
      if (distance > 0.03) {
        let scale = LEG_MIN / distance;
        point.x = sideX + (point.x - sideX) * scale, point.y *= scale, point.z = hipZ + (point.z - hipZ) * scale;
      } else point.y = -LEG_MIN - 0.02;
      clamped = true, distance = this.legD(foot, point);
    }
    if (distance > LEG_MAX * 0.985) {
      let sideX = LEG_MAX * 0.985 / distance, hipZ = foot.side * STANCE_HALF_WIDTH, scale = foot.front ? -DOG.hipZ : DOG.hipZ;
      point.x = hipZ + (point.x - hipZ) * sideX, point.y *= sideX, point.z = scale + (point.z - scale) * sideX, clamped = true;
    }
    let inward = this.inward(foot, point);
    return inward < 0 && (point.x -= foot.side * inward, clamped = true), clamped;
  }
}, poseScratch = new Float64Array(6), springScratch = { x: 0, v: 0 };
var GAZE_AHEAD = 0, GAZE_LOOK_AT = 1, GAZE_SCAN = 2, GAZE_FIXED = 3, Vec3C = THREE.Vector3, vecScratchA = new Vec3C(), vecScratchB = new Vec3C(), eulerScratch = new THREE.Euler(0, 0, 0, "YXZ"), quatScratchA = new THREE.Quaternion(), quatScratchB = new THREE.Quaternion(), quatScratchC = new THREE.Quaternion(), NECK_ORIGIN = new Vec3C(0, 0.05, -0.4), HEAD_OFFSET = new Vec3C(0, 0.06, -0.1), TAIL_ORIGIN = new Vec3C(0, 0.07, 0.38), TAIL_STIFFNESS_SCALE = [1, 0.84, 0.7], TAIL_DRIVE = [2.6, 3.8, 5], TAIL_WAG_SCALE = [0.45, 0.8, 1];
function initDogExpression(dog) {
  dog.gzY = makeSpring(), dog.gzP = makeSpring(), dog.latY = 0, dog.latP = 0, dog.gzOk = false, dog.tiltS = makeSpring(), dog.headY = 0, dog.np = 0.25, dog.hpPrev = 0, dog.hpV = 0, dog.ear = [makeSpring(0.15), makeSpring(0.15)], dog.jawS = makeSpring(), dog.tailS = [{ y: makeSpring(), p: makeSpring(0.1) }, { y: makeSpring(), p: makeSpring(0.05) }, { y: makeSpring(), p: makeSpring() }], dog.tb = new Vec3C(), dog.tbV = new Vec3C(), dog.tbA = new Vec3C(), dog.tbOk = false, dog.scanT = 0.4, dog.scanYaw = 0, dog.scanPitch = -0.05, dog.scanSweep = 0, dog.curious = 0, dog.curSide = 1, dog.hadLook = false, dog.twitchT = 1.5, dog.headPos = new Vec3C();
}
function snapExpression(dog, goal) {
  dog.gzOk = false, dog.tbOk = false, dog.ear[0].x = goal.ears[0], dog.ear[1].x = goal.ears[1], dog.ear[0].v = dog.ear[1].v = 0, dog.jawS.x = goal.jaw, dog.jawS.v = 0;
  for (let index = 0; index < 3; index++) dog.tailS[index].y.x = goal.tail[index][0], dog.tailS[index].p.x = goal.tail[index][1], dog.tailS[index].y.v = dog.tailS[index].p.v = 0;
  dog.tiltS.x = dog.tiltS.v = 0, dog.np = goal.neck[1], dog.curious = 0;
}
function updateDogHeadTail(dog, dt) {
  let state = dog.state, goal = dog.goal, pose = dog.pose, heading = state.yaw + dog.yawOff;
  vecScratchA.copy(NECK_ORIGIN).applyQuaternion(dog.bq).add(dog.bpos);
  let gazeYaw, gazePitch;
  if (goal.gaze === GAZE_LOOK_AT && state.lookAt) {
    dog.toLocal(vecScratchB.copy(state.lookAt));
    let dx = vecScratchB.x - vecScratchA.x, dy = vecScratchB.y - (vecScratchA.y + 0.07), dz = vecScratchB.z - (vecScratchA.z - 0.08);
    gazeYaw = state.yaw + Math.atan2(-dx, -dz), gazePitch = Math.atan2(dy, hypot2(dx, dz)), !dog.hadLook && goal.alert < 0.6 && (dog.curious = 1.1, dog.curSide = nextRandom(dog.rng) < 0.5 ? -1 : 1), dog.hadLook = true;
  } else if (dog.hadLook = false, goal.gaze === GAZE_SCAN) {
    if (dog.scanT -= dt, dog.scanT <= 0) {
      let roll = nextRandom(dog.rng);
      dog.scanYaw = roll < 0.22 ? (nextRandom(dog.rng) - 0.5) * 0.3 : (nextRandom(dog.rng) - 0.5) * 1.9, dog.scanPitch = -0.1 + (nextRandom(dog.rng) - 0.5) * 0.3, dog.scanSweep = nextRandom(dog.rng) < 0.3 ? nextRandom(dog.rng) < 0.5 ? -0.45 : 0.45 : 0, dog.scanT = 0.55 + nextRandom(dog.rng) * 1.9, nextRandom(dog.rng) < 0.22 && (dog.curious = 0.9, dog.curSide = dog.scanYaw > 0 ? 1 : -1);
    }
    dog.scanYaw = clampAnim(dog.scanYaw + dog.scanSweep * dt, -1.05, 1.05), gazeYaw = heading + dog.scanYaw, gazePitch = dog.scanPitch;
  } else goal.gaze === GAZE_FIXED ? (gazeYaw = heading + goal.gazeYaw, gazePitch = goal.gazePitch) : (gazeYaw = heading + clampAnim(dog.wy * 0.17, -0.75, 0.75), gazePitch = -0.05 - 0.04 * dog.gallopK);
  gazeYaw = heading + clampAnim(wrapAngle(gazeYaw - heading), -2, 2), gazePitch = clampAnim(gazePitch, -1.25, 1.1), dog.gzOk || (dog.gzY.x = dog.latY = gazeYaw, dog.gzP.x = dog.latP = gazePitch, dog.gzY.v = dog.gzP.v = 0, dog.gzOk = true, dog.headY = -1e9);
  let deadband = goal.gaze === GAZE_FIXED ? 0 : 0.03;
  (Math.abs(wrapAngle(gazeYaw - dog.latY)) > deadband || Math.abs(gazePitch - dog.latP) > deadband) && (dog.latY = gazeYaw, dog.latP = gazePitch), stepSpring(dog.gzY, dog.gzY.x + wrapAngle(dog.latY - dog.gzY.x), goal.gazeW, 0.68, dt), stepSpring(dog.gzP, dog.latP, goal.gazeW, 0.74, dt);
  {
    let offset = wrapAngle(dog.gzY.x - heading);
    offset > 2.05 ? dog.gzY.x = heading + 2.05 : offset < -2.05 && (dog.gzY.x = heading - 2.05);
  }
  dog.curious = Math.max(0, dog.curious - dt), stepSpring(dog.tiltS, goal.tilt + dog.curSide * 0.3 * smoothStepAnim(0, 0.25, dog.curious), 15, 0.5, dt), quatScratchA.setFromEuler(eulerScratch.set(dog.gzP.x + goal.headPitch, wrapAngle(dog.gzY.x - state.yaw) + goal.headYaw, dog.tiltS.x + goal.headRoll, "YXZ")), quatScratchB.copy(dog.bqi).multiply(quatScratchA), eulerScratch.setFromQuaternion(quatScratchB, "YXZ");
  let localYaw = eulerScratch.y, localPitch = eulerScratch.x;
  dog.np = dampAnim(dog.np, goal.neck, 9, dt);
  let neckYaw = clampAnim(localYaw * 0.5, -DOG_LIMITS.neckYaw, DOG_LIMITS.neckYaw), neckPitch = clampAnim(dog.np + 0.4 * localPitch, DOG_LIMITS.neckPitch[0], DOG_LIMITS.neckPitch[1]);
  quatScratchC.setFromEuler(eulerScratch.set(neckPitch, neckYaw, 0, "YXZ")), vecScratchB.copy(HEAD_OFFSET).applyQuaternion(quatScratchC).add(NECK_ORIGIN).applyQuaternion(dog.bq).add(dog.bpos);
  let headWorldY = vecScratchB.y + state.y;
  dog.headY < -1e8 && (dog.headY = headWorldY), dog.headY = dampAnim(dog.headY, headWorldY, 7, dt), goal.stab > 0 && (neckPitch = clampAnim(neckPitch + clampAnim((dog.headY - headWorldY) / 0.085, -0.4, 0.4) * 0.85 * goal.stab, DOG_LIMITS.neckPitch[0], DOG_LIMITS.neckPitch[1]), quatScratchC.setFromEuler(eulerScratch.set(neckPitch, neckYaw, 0, "YXZ"))), quatScratchB.premultiply(quatScratchC.invert()), eulerScratch.setFromQuaternion(quatScratchB, "YXZ");
  let headYaw = clampAnim(eulerScratch.y, -DOG_LIMITS.headYaw, DOG_LIMITS.headYaw), headPitch = clampAnim(eulerScratch.x, DOG_LIMITS.headPitch[0], DOG_LIMITS.headPitch[1]), headRoll = clampAnim(eulerScratch.z, -DOG_LIMITS.headRoll, DOG_LIMITS.headRoll), script = goal.script;
  script !== 0 ? (pose.neck[0] = mix(neckYaw, goal.sNeck[0], script), pose.neck[1] = clampAnim(mix(neckPitch, goal.sNeck[1], script), DOG_LIMITS.neckPitch[0], DOG_LIMITS.neckPitch[1]), headYaw = mix(headYaw, goal.sHead[0], script), headPitch = clampAnim(mix(headPitch, goal.sHead[1], script), DOG_LIMITS.headPitch[0], DOG_LIMITS.headPitch[1]), headRoll = mix(headRoll, goal.sHead[2], script)) : (pose.neck[0] = neckYaw, pose.neck[1] = neckPitch), pose.head[0] = headYaw, pose.head[1] = headPitch, pose.head[2] = headRoll;
  let totalPitch = dog.pitch + pose.neck[1] + headPitch;
  dog.hpV = dampAnim(dog.hpV, (totalPitch - dog.hpPrev) / dt, 30, dt), dog.hpPrev = totalPitch, dog.twitchT -= dt, dog.twitchT <= 0 && (dog.twitchT = 1.1 + nextRandom(dog.rng) * 3.2, goal.idle > 0.3 && (dog.ear[nextRandom(dog.rng) < 0.5 ? 0 : 1].v += (nextRandom(dog.rng) < 0.6 ? -1 : 1) * (5 + nextRandom(dog.rng) * 5)));
  for (let index = 0; index < 2; index++) {
    let ear = dog.ear[index];
    ear.v -= clampAnim(dog.hpV, -12, 12) * 9 * dt + dog.tiltS.v * (index ? -1 : 1) * 5 * dt, stepSpring(ear, goal.ears[index], goal.earW, 0.3, dt), ear.x < DOG_LIMITS.ear[0] ? (ear.x = DOG_LIMITS.ear[0], ear.v < 0 && (ear.v *= -0.3)) : ear.x > DOG_LIMITS.ear[1] && (ear.x = DOG_LIMITS.ear[1], ear.v > 0 && (ear.v *= -0.3)), pose.ears[index] = ear.x;
  }
  stepSpring(dog.jawS, goal.jaw, 52, 0.6, dt), pose.jaw = clampAnim(dog.jawS.x, DOG_LIMITS.jaw[0], DOG_LIMITS.jaw[1]), dog.toWorld(vecScratchA.copy(TAIL_ORIGIN).applyQuaternion(dog.bq).add(dog.bpos)), dog.tbOk || (dog.tb.copy(vecScratchA), dog.tbV.set(0, 0, 0), dog.tbA.set(0, 0, 0), dog.tbOk = true);
  let velX = (vecScratchA.x - dog.tb.x) / dt, velY = (vecScratchA.y - dog.tb.y) / dt, velZ = (vecScratchA.z - dog.tb.z) / dt, blend = 1 - Math.exp(-26 * dt);
  dog.tbA.x += (clampAnim((velX - dog.tbV.x) / dt, -70, 70) - dog.tbA.x) * blend, dog.tbA.y += (clampAnim((velY - dog.tbV.y) / dt, -70, 70) - dog.tbA.y) * blend, dog.tbA.z += (clampAnim((velZ - dog.tbV.z) / dt, -70, 70) - dog.tbA.z) * blend, dog.tbV.set(velX, velY, velZ), dog.tb.copy(vecScratchA), vecScratchB.set(dog.tbA.x * dog.cy - dog.tbA.z * dog.sy, dog.tbA.y, dog.tbA.x * dog.sy + dog.tbA.z * dog.cy).applyQuaternion(dog.bqi);
  let forward = -(dog.vx * dog.sy + dog.vz * dog.cy), droop = 34e-4 * forward * Math.abs(forward), wag = goal.wag, wagPhase = dog.time * 17;
  for (let index = 0; index < 3; index++) {
    let ear = dog.tailS[index], stiffness = goal.tailW * TAIL_STIFFNESS_SCALE[index], drive = TAIL_DRIVE[index] * (1.25 - goal.tailZ);
    ear.y.v += -vecScratchB.x * drive * dt, ear.p.v += (vecScratchB.y * 0.77 - vecScratchB.z * 0.64) * drive * dt, stepSpring(ear.y, goal.tail[index][0] + wag * TAIL_WAG_SCALE[index] * 0.42 * Math.sin(wagPhase - index * 0.9), stiffness, goal.tailZ, dt), stepSpring(ear.p, goal.tail[index][1] + droop * (0.5 + 0.35 * index), stiffness, goal.tailZ, dt), ear.y.x = clampAnim(ear.y.x, -1.2, 1.2), ear.p.x = clampAnim(ear.p.x, -1.75, 1.3), pose.tail[index][0] = ear.y.x, pose.tail[index][1] = ear.p.x;
  }
}
var DOG_DURATIONS = { deploy: 1.7, windup: 0.28, takedown: 0.75, stagger: 0.35, die: 1.4, blast: 1.4, expire: 2.3, bark: 0.8, sit: 0.6, stand: 0.42 }, Vec3B = THREE.Vector3, targetScratch = new Vec3B(), vecScratchD = new Vec3B(), vecScratchE = new Vec3B(), vecScratchF = new Vec3B(), quatScratchD = new THREE.Quaternion(), quatScratchE = new THREE.Quaternion(), eulerScratchB = new THREE.Euler(0, 0, 0, "YXZ"), crossedTime = (time, step, at) => time >= at && time - step < at, isGroundMode = (mode) => mode === "idle" || mode === "move" || mode === "stagger", hipZOfLeg = (front) => front ? -DOG.hipZ : DOG.hipZ, PAW_REST_Y = -(DOG.stand - DOG.foot), SIT_STEP_TIMES = [0, 0.09, 0.3, 0.42], SIT_STEP_ORDER = [2, 3, 0, 1], UNLOCK_ORDER = [3, 2, 1, 0], TAP_ORDER = [0, 3, 1, 2], STAGGER_ORDER_A = [1, 2, 0, 3], STAGGER_ORDER_B = [0, 3, 1, 2], EXPIRE_SIT_TIMES = [0, 0.1, 0.32, 0.44], EXPIRE_FOLD_TIMES = [1, 1.13, 1.3, 1.43], EXPIRE_TAIL_DROOP = [0.4, 0.2, 0.1], SPRAWL_POSES = [[-0.4, 0.9, 0.5], [0.05, 0.9, 1.7], [-0.3, -1.3, 2.2], [0, -0.3, 0.9]];
function initDogBehavior(dog) {
  dog.modeT = 0, dog.prevMode = "none", dog.deployT = -1, dog.barkT = -1, dog.barkLeg = 0, dog.standT = 9, dog.dieT = -1, dog.dieKind = "shot", dog.dieSide = 1, dog.dieDur = DOG_DURATIONS.die, dog.frozen = false, dog.stillT = 0, dog.hitL = { x: 0, z: 1, ok: false }, dog.flinchT = 9, dog.blinkT = 0, dog.alertK = 0, dog.leapPitch = 0, dog.leapH = 0.45, dog.vyLast = 0, dog.scriptK = 0, dog.sig = { power: 0, alert: 0, damage: 0, charge: 0, shock: 0 }, dog.bp = new Vec3B(), dog.bv = new Vec3B(), dog.bw = new Vec3B(), dog.bounces = 0, dog.blastRest = 0, dog.pawDur = 1, dog.shakeT = -1;
}
function localToWorldXZ(dog, localX, localZ, out) {
  let state = dog.state;
  return out.x = state.x + localX * dog.cy + localZ * dog.sy, out.z = state.z - localX * dog.sy + localZ * dog.cy, out;
}
function hitDog(dog, direction, strength = 1) {
  let power = clampAnim(strength, 0.15, 2), hitX = 0, hitZ = 1;
  if (direction) {
    let localX = direction.x * dog.cy - direction.z * dog.sy, localZ = direction.x * dog.sy + direction.z * dog.cy, length = hypot2(localX, localZ);
    length > 1e-4 && (hitX = localX / length, hitZ = localZ / length);
  }
  dog.hitL.x = hitX, dog.hitL.z = hitZ, dog.hitL.ok = true, dog.sx.v += hitX * 0.85 * power, dog.sz.v += hitZ * 0.85 * power, dog.rl.v -= hitX * 3.6 * power, dog.pt.v += hitZ * 2.6 * power, dog.hv.v -= 0.4 * power, dog.yw.v += hitX * hitZ * 2.2 * power, dog.gzOk && (dog.gzY.v -= hitX * 7 * power, dog.gzP.v -= 3.5 * power), dog.ear[0].v -= 13 * power, dog.ear[1].v -= 13 * power, dog.flinchT = 0, dog.blinkT = 0.07, dog.limpLeg < 0 && (dog.limpLeg = (hitZ > 0.2 ? 0 : 2) + (hitX > 0 ? 0 : 1));
}
function barkDog(dog) {
  if (dog.mode !== "idle" && dog.mode !== "move") return 0;
  dog.barkT = 0;
  let leg = nextRandom(dog.rng) < 0.5 ? 0 : 1;
  return dog.state.lookAt && (dog.toLocal(targetScratch.copy(dog.state.lookAt)), Math.abs(targetScratch.x) > 0.3 && (leg = targetScratch.x > 0 ? 0 : 1)), dog.barkLeg = leg, dog.hv.v -= 0.3, dog.pt.v -= 0.5, DOG_DURATIONS.bark;
}
function deployDog(dog) {
  return dog.deployT = 0, dog.dieT = -1, dog.frozen = false, DOG_DURATIONS.deploy;
}
function killDog(dog, direction, kind = "shot") {
  if (dog.dieKind = kind === "blast" || kind === "expire" ? kind : "shot", dog.dieT = 0, dog.frozen = false, dog.stillT = 0, dog.deadClear = 0, dog.dieDur = dog.dieKind === "blast" ? DOG_DURATIONS.blast : dog.dieKind === "expire" ? DOG_DURATIONS.expire : DOG_DURATIONS.die, direction) {
    let localX = direction.x * dog.cy - direction.z * dog.sy, localZ = direction.x * dog.sy + direction.z * dog.cy, length = hypot2(localX, localZ);
    length > 1e-4 && (dog.hitL.x = localX / length, dog.hitL.z = localZ / length, dog.hitL.ok = true);
  }
  return dog.dieSide = Math.abs(dog.hitL.x) > 0.25 && dog.hitL.ok ? dog.hitL.x > 0 ? 1 : -1 : nextRandom(dog.rng) < 0.5 ? -1 : 1, dog.dieInit = false, dog.dieDur;
}
function resetDogBehavior(dog) {
  dog.live = false, dog.mode = "none", dog.modeT = 0, dog.deployT = -1, dog.barkT = -1, dog.dieT = -1, dog.frozen = false, dog.standT = 9, dog.limpLeg = -1, dog.limpK = 0, dog.hitL.ok = false, dog.free = false, dog.air = false, dog.pawLeg = -1, dog.alertK = 0, dog.scriptK = 0, dog.sig.power = dog.sig.alert = dog.sig.damage = dog.sig.charge = dog.sig.shock = 0, dog.shakeT = -1;
}
function updateDogBehavior(dog, dt) {
  let state = dog.state, goal = dog.goal, mode = state.mode;
  if (mode !== dog.mode) {
    let prevMode = dog.mode;
    dog.prevMode = prevMode, dog.mode = mode, dog.modeT = 0, enterDogMode(dog, mode, prevMode);
  } else dog.modeT += dt;
  dog.alertK = dampAnim(dog.alertK, state.alert, 8, dt), dog.flinchT += dt, dog.blinkT -= dt, setIdleGoal(dog);
  let airborne = mode === "leap" || !state.grounded && isGroundMode(mode);
  if (airborne && !dog.air) {
    dog.air = true, dog.airT = 0, dog.blend = 2, dog.leapPitch = dog.pitch, dog.leapH = dog.fin[1] - dog.supY.x;
    for (let foot of dog.legs) foot.landed = false;
  } else !airborne && dog.air && (dog.air = false, dog.blend = 2, isGroundMode(mode) && landFromLeap(dog));
  let script = 0;
  switch (mode) {
    case "deploy":
      script = poseDeploy(dog, dt);
      break;
    case "sit":
      poseSit(dog, easeOvershoot(dog.modeT, 0.1, 0.52, 0.05), dog.modeT, dt, true);
      break;
    case "windup":
      poseWindup(dog, dt);
      break;
    case "leap":
      poseLeap(dog, dt, 0.85, true);
      break;
    case "takedown":
      poseTakedown(dog, dt);
      break;
    case "dead":
      script = poseDeath(dog, dt);
      break;
    default:
      poseLocomotion(dog, dt, mode);
  }
  if (dog.scriptK = script >= 0 ? dampAnim(dog.scriptK, script, 16, dt) : -script, goal.script = dog.scriptK, mode !== "dead") {
    dog.flinchT < 0.22 && (goal.ears[0] = Math.min(goal.ears[0], -0.8), goal.ears[1] = Math.min(goal.ears[1], -0.8));
    let injured = smoothStepAnim(0.38, 0.16, state.hp);
    dog.limpK = dampAnim(dog.limpK, injured, 3, dt), injured > 0 && dog.limpLeg < 0 && (dog.limpLeg = Math.floor(nextRandom(dog.rng) * 4) & 3);
    let limp = dog.limpK;
    if (limp > 0.01 && mode !== "deploy") {
      let side = dog.limpLeg & 1 ? 1 : -1;
      goal.roll += side * 0.05 * limp, goal.x -= side * 0.016 * limp, goal.neck -= 0.24 * limp, goal.headPitch -= 0.07 * limp, goal.h -= 0.02 * limp, goal.ears[0] -= 0.35 * limp, goal.ears[1] -= 0.15 * limp, goal.tail[0][1] += 0.3 * limp, goal.tail[1][1] += 0.15 * limp;
      let flickerA = noise1(dog.time * 21, dog.seed + 3), flickerB = noise1(dog.time * 5.3, dog.seed + 9);
      flickerA > 0.45 - 0.25 * limp && flickerB > -0.2 && (goal.power *= 0.25 + 0.3 * nextRandom(dog.rng));
    }
    dog.blinkT > 0 && (goal.power *= 0.3), dog.shakeT >= 0 && updateShake(dog, dt);
  } else dog.shakeT = -1;
  let signals = dog.sig;
  signals.power = goal.power, signals.alert = goal.alert, signals.charge = goal.charge, signals.shock = goal.shock, signals.damage = mode === "dead" ? Math.max(signals.damage, dog.dieKind === "expire" ? 0 : dog.dieKind === "blast" ? 1 : 0.8) : smoothStepAnim(0.8, 0.12, state.hp);
}
function setIdleGoal(dog) {
  let goal = dog.goal, state = dog.state, gait = dog.G, alert = dog.alertK, gallop = dog.gallopK, trot = dog.trotK;
  goal.h = DOG.stand - gait.crouch - 0.012 * alert, goal.x = goal.z = goal.pitch = goal.roll = goal.yaw = 0, goal.terrain = 1, goal.sink = 0.2, goal.gait = true, goal.settle = true, goal.idle = 1, goal.gaze = state.lookAt ? GAZE_LOOK_AT : dog.sEff > 0.45 ? GAZE_AHEAD : GAZE_SCAN, goal.gazeW = 26 + 8 * alert, goal.gazeYaw = goal.gazePitch = 0, goal.neck = 0.25 + 0.1 * alert - 0.06 * trot - 0.3 * gallop, goal.stab = 1, goal.tilt = 0, goal.headRoll = goal.headYaw = goal.headPitch = 0, goal.ears[0] = goal.ears[1] = mix(mix(0.15, 0.5, alert), -0.75, gallop), goal.earW = 34, goal.tail[0][0] = goal.tail[1][0] = goal.tail[2][0] = 0, goal.tail[0][1] = mix(mix(0.1, -0.22, alert), 0.42, gallop), goal.tail[1][1] = 0.05 + 0.1 * gallop, goal.tail[2][1] = 0.04 * gallop, goal.tailW = 20, goal.tailZ = 0.24, goal.wag = 0, goal.jaw = 0, goal.power = 1, goal.alert = state.alert, goal.charge = 0, goal.shock = 0, dog.cadence = 1, dog.spread = 0.02;
}
function enterDogMode(dog, mode, prevMode) {
  let state = dog.state, feet = dog.legs;
  if (prevMode === "none" || prevMode === "folded") if (dog.snap(), mode === "deploy") {
    for (let foot of feet) dog.footOfPose(foot.i, dog.P_FOLD, targetScratch), dog.plant(foot, targetScratch.x, targetScratch.z);
    snapExpression(dog, dog.P_FOLD), dog.scriptK = 1, dog.deployT < 0 && (dog.deployT = 0);
  } else snapExpression(dog, dog.P_STAND), dog.scriptK = 0;
  else isGroundMode(mode) && isGroundMode(prevMode) || (dog.blend = 2);
  switch (prevMode === "sit" && isGroundMode(mode) && (dog.standT = 0), prevMode === "deploy" && (dog.deployT = -1), mode !== "idle" && mode !== "move" && (dog.barkT = -1, lowerPaw(dog)), mode) {
    case "windup":
      for (let hit of feet) hit.mode !== FOOT_STANCE && dog.land(hit, 0.05, 0.4);
      break;
    case "takedown": {
      for (let foot of feet) localToWorldXZ(dog, foot.side * (foot.front ? 0.29 : 0.25), foot.front ? -0.55 : 0.37, targetScratch), dog.step(foot, targetScratch.x, targetScratch.z, foot.mode === FOOT_STANCE ? 0.09 : foot.front ? 0.04 : 0.07, foot.mode === FOOT_STANCE ? 0.03 : 0, 0, foot.front ? 1 : 0.7);
      dog.hv.v -= 0.4, dog.pt.v -= 0.8, dog.finV[1] *= 0.3, dog.finV[3] *= 0.1;
      break;
    }
    case "stagger": {
      let foot = dog.hitL, strength = 1;
      dog.sx.v += foot.x * 1.5 * strength, dog.sz.v += foot.z * 1.5 * strength, dog.rl.v -= foot.x * 4.5, dog.pt.v += foot.z * 3.6, dog.hv.v -= 0.7, dog.yw.v += (nextRandom(dog.rng) - 0.5) * 5, dog.gzOk && (dog.gzY.v -= foot.x * 10, dog.gzP.v -= 6), dog.blinkT = 0.1, dog.settleT = 0;
      break;
    }
    case "dead":
      dog.dieT < 0 && (dog.dieT = 1e3, dog.dieKind = "shot", dog.dieDur = DOG_DURATIONS.die, dog.dieInit = false);
      break;
  }
}
function poseLocomotion(dog, dt, mode) {
  let state = dog.state, goal = dog.goal, feet = dog.legs;
  if (dog.air) {
    poseLeap(dog, dt, 0.5, false);
    return;
  }
  dog.landT += dt;
  let still = dog.sEff < 0.15;
  if (mode === "stagger") {
    let time = dog.modeT, duration = DOG_DURATIONS.stagger;
    goal.h -= 0.07 * sineBump(time, 0, duration * 1.1), goal.idle = 0, dog.cadence = 1.45, dog.spread = 0.05, goal.ears[0] = goal.ears[1] = -0.8, goal.jaw = 0.32 * sineBump(time, 0, 0.26), goal.neck -= 0.2 * sineBump(time, 0, duration);
    for (let index = 0; index < 4; index++) if (crossedTime(time, dt, index * 0.065)) {
      let leg = dog.hitL.x >= 0 ? STAGGER_ORDER_A[index] : STAGGER_ORDER_B[index], foot = feet[leg];
      foot.mode === FOOT_STANCE && !dog.gaitOn && (localToWorldXZ(dog, dog.hitL.x * 0.13, dog.hitL.z * 0.13, targetScratch), dog.step(foot, foot.home.x + targetScratch.x - state.x, foot.home.z + targetScratch.z - state.z, 0.1, 0.05, 0, 0.5));
    }
    (time > 0.03 && time < 0.07 || time > 0.14 && time < 0.17) && (goal.power *= 0.35);
    return;
  }
  if (mode === "idle" && still && dog.barkT < 0) {
    if (dog.idleT -= dt, dog.idleT <= 0 && (nextRandom(dog.rng) < 0.5 || dog.limpK > 0.2 ? dog.idleTx = (nextRandom(dog.rng) < 0.5 ? -1 : 1) * (0.012 + 0.014 * nextRandom(dog.rng)) : dog.pawLeg < 0 && (dog.pawLeg = nextRandom(dog.rng) < 0.5 ? 0 : 1, dog.pawT = 0, dog.pawDur = 1 + nextRandom(dog.rng) * 1.4, dog.idleTx = -feet[dog.pawLeg].side * 0.022), dog.idleT = 2.2 + nextRandom(dog.rng) * 3.8), goal.gaze === GAZE_SCAN) {
      let side = dog.scanYaw > 0 ? 0 : 1;
      goal.ears[side] += 0.38, goal.ears[1 - side] += 0.08;
    }
    state.lookAt && dog.alertK < 0.25 && (dog.toLocal(targetScratch.copy(state.lookAt)), targetScratch.x * targetScratch.x + targetScratch.z * targetScratch.z < 9 && (goal.wag = 0.45, goal.tail[0][1] -= 0.2));
  }
  if (dog.pawLeg >= 0) {
    let foot = feet[dog.pawLeg];
    dog.pawT += dt, !still || mode !== "idle" || dog.pawT > dog.pawDur || dog.barkT >= 0 ? lowerPaw(dog) : dog.pawT > 0.28 && (foot.mode === FOOT_STANCE || foot.mode === FOOT_FREE) && dog.freeLeg(foot, foot.side * (STANCE_HALF_WIDTH - 5e-3), PAW_REST_Y + 0.085, hipZOfLeg(true) + 0.055, 12);
  }
  if (dog.barkT >= 0) {
    dog.barkT += dt;
    let time = dog.barkT, duration = DOG_DURATIONS.bark, foot = feet[dog.barkLeg], calm = 1 - smoothStepAnim(0.5, 1.3, dog.sEff), amount = smoothRamp2(time, 0.05, 0.2) * (1 - smoothRamp2(time, duration - 0.2, duration)) * calm;
    goal.h -= 0.075 * amount, goal.z -= 0.06 * amount, goal.pitch -= 0.045 * amount, goal.idle = 1 - smoothStepAnim(0, 0.05, time) * (1 - smoothRamp2(time, duration - 0.1, duration)), calm > 0.5 && (goal.gait = false, goal.settle = false), goal.gazeW = 44, goal.neck = mix(goal.neck, -0.14, amount), goal.alert = Math.max(goal.alert, 1 - smoothRamp2(time, duration - 0.15, duration + 0.2)), goal.ears[0] = goal.ears[1] = 0.68, goal.earW = 46, goal.tail[0][1] = mix(goal.tail[0][1], 0.66, amount), goal.tail[1][1] = mix(goal.tail[1][1], 0.03, amount), goal.tail[2][1] = 0, goal.tailW = 46, goal.tailZ = 0.85, goal.jaw = 0.45 * (sineBump(time, 0.03, 0.14) + sineBump(time, 0.2, 0.31) + sineBump(time, 0.37, 0.48)), time > 0.07 && time < duration - 0.22 && calm > 0.5 ? (foot.mode === FOOT_STANCE || foot.mode === FOOT_FREE) && dog.freeLeg(foot, foot.side * (STANCE_HALF_WIDTH - 0.012), PAW_REST_Y + 0.075 + 0.165, hipZOfLeg(true) + 0.05, 22) : foot.mode === FOOT_FREE && dog.step(foot, foot.home.x, foot.home.z, 0.13, 0, 0, 0.3), time >= duration && (dog.barkT = -1);
  }
  dog.standT < DOG_DURATIONS.stand + 0.2 && (dog.standT += dt, poseSit(dog, 1 - easeOvershoot(dog.standT, 0, DOG_DURATIONS.stand, 0.04), 0, dt, false)), mode === "move" && (goal.idle = 0.6);
}
function lowerPaw(dog) {
  if (dog.pawLeg < 0) return;
  let foot = dog.legs[dog.pawLeg];
  dog.pawLeg = -1, dog.idleTx = 0, foot.mode === FOOT_FREE && dog.step(foot, foot.home.x, foot.home.z, 0.15, 0, 0, 0.16);
}
function poseSit(dog, amount, time, dt, withSteps) {
  let goal = dog.goal, feet = dog.legs, state = dog.state;
  if (goal.h = mix(goal.h, 0.4, amount), goal.z += 0.06 * amount, goal.pitch += 0.62 * amount, !withSteps) return;
  goal.gait = false, goal.settle = false, goal.idle = 0.6;
  let times = SIT_STEP_TIMES, order = SIT_STEP_ORDER;
  for (let index = 0; index < 4; index++) if (crossedTime(time, dt, times[index]) || time === 0 && index === 0) {
    let foot = feet[order[index]];
    localToWorldXZ(dog, foot.side * (foot.front ? 0.21 : 0.25), foot.front ? -0.36 : 0.22, targetScratch), dog.step(foot, targetScratch.x, targetScratch.z, 0.13, foot.mode === FOOT_STANCE ? 0.03 : 0, 0, 0.15);
  }
  goal.neck = mix(goal.neck, -0.3, amount), goal.ears[0] = 0.42, goal.ears[1] = 0.3, goal.tail[0][1] = mix(goal.tail[0][1], -0.5, amount), goal.tail[1][1] = 0.1, goal.tail[2][1] = 0.1, state.lookAt && dog.alertK < 0.3 && time > 0.5 && (goal.wag = 0.55 + 0.45 * Math.max(0, noise1(dog.time * 0.6, dog.seed + 5)), noise1(dog.time * 0.33, dog.seed + 2) > 0.35 && (goal.tilt = 0.26 * (noise1(dog.time * 0.2, dog.seed) > 0 ? 1 : -1)));
}
function poseWindup(dog, dt) {
  let goal = dog.goal, time = dog.modeT, progress = clamp01(time / DOG_DURATIONS.windup);
  goal.gait = dog.sEff > 0.7, goal.idle = 0, goal.h -= 0.2 * smoothRamp2(progress, 0, 0.72), goal.z += 0.085 * smoothRamp2(progress, 0, 0.7), goal.pitch += -0.065 * sineBump(progress, 0, 0.6) + 0.2 * smoothRamp2(progress, 0.42, 1), goal.roll += 7e-3 * progress * Math.sin(time * 138), goal.gazeW = 44, goal.neck = mix(goal.neck, -0.1, smoothRamp2(progress, 0, 0.5)), goal.stab = 0.5, goal.ears[0] = goal.ears[1] = -0.7, goal.earW = 46, goal.tail[0][1] = 0.62, goal.tail[1][1] = 0.1, goal.tail[2][1] = 0.05, goal.tail[2][0] = 0.1 * progress * Math.sin(time * 88), goal.tailW = 40, goal.tailZ = 0.6, goal.jaw = 0.55 * smoothRamp2(progress, 0.15, 0.9), goal.charge = progress, goal.alert = 1;
}
var FRONT_PAW_RISE = [0.16, -0.17, -0.82], FRONT_PAW_PEAK = [0.15, -0.27, -0.52], FRONT_PAW_FALL = [0.19, -0.49, -0.61], REAR_PAW_RISE = [0.17, -0.27, 0.86], REAR_PAW_PEAK = [0.17, -0.31, 0.6], REAR_PAW_FALL = [0.2, -0.46, 0.22];
function poseLeap(dog, dt, pitchScale, leaping) {
  let state = dog.state, goal = dog.goal, feet = dog.legs;
  dog.airT += dt;
  let velY = state.vy !== 0 || state.vx !== 0 || state.vz !== 0 ? state.vy : dog.vyM, speed = Math.max(hypot2(state.vx, state.vz), dog.speed);
  dog.vyLast = velY;
  let vertical = clampAnim(velY / 3.2, -1, 1), rising = vertical > 0 ? vertical : 0, falling = vertical < 0 ? -vertical : 0;
  dog.leapPitch = dampAnim(dog.leapPitch, clampAnim(Math.atan2(velY, Math.max(speed, 1.4)) * pitchScale, -0.55, 0.72), 15, dt), dog.leapH = dampAnim(dog.leapH, 0.45, 7, dt), goal.pitch = dog.leapPitch, goal.h = dog.leapH, goal.terrain = 0, goal.gait = false, goal.settle = false, goal.idle = 0;
  for (let index = 0; index < 4; index++) {
    let foot = feet[index];
    if (foot.mode !== FOOT_FREE && (foot.landed && foot.reach > 0.9 && (foot.landed = false), foot.mode === FOOT_POSED || foot.landed || (foot.front ? dog.airT < 0.025 : foot.reach < 0.9 && dog.airT < 0.1 && foot.mode === FOOT_STANCE))) continue;
    let fromPose = foot.front ? vertical >= 0 ? FRONT_PAW_RISE : FRONT_PAW_FALL : vertical >= 0 ? REAR_PAW_RISE : REAR_PAW_FALL, peakPose = foot.front ? FRONT_PAW_PEAK : REAR_PAW_PEAK, tuck = rising + falling, stagger = (foot.side > 0 ? 0.035 : -0.035) * (foot.front ? 1 : -1);
    dog.freeLeg(foot, foot.side * mix(peakPose[0], fromPose[0], tuck), mix(peakPose[1], fromPose[1], tuck), mix(peakPose[2], fromPose[2], tuck) + stagger, leaping ? 30 : 22);
  }
  leaping && (goal.gazeW = 44, goal.neck = 0.02, goal.stab = 0, goal.jaw = 0.7 * smoothRamp2(dog.airT, 0, 0.12), goal.charge = 1, goal.alert = 1, goal.tail[2][0] = 0.12 * Math.sin(dog.time * 70)), goal.ears[0] = goal.ears[1] = -0.85, goal.tail[0][1] = 0.55, goal.tail[1][1] = 0.15, goal.tail[2][1] = 0.05, goal.tailZ = 0.3;
}
function landFromLeap(dog) {
  let impact = clampAnim(-Math.min(dog.vyLast, 0), 0, 9);
  for (let foot of dog.legs) foot.mode !== FOOT_STANCE && dog.land(foot, foot.front ? 0.03 : 0.065, 1);
  dog.hv.v -= 0.25 + 0.12 * impact, dog.pt.v -= 0.5 + 0.3 * impact, dog.landT = 0, dog.skid = clampAnim(dog.speed / 7, 0, 0.8);
}
function poseTakedown(dog, dt) {
  let goal = dog.goal, time = dog.modeT, duration = DOG_DURATIONS.takedown, scale = duration / 0.75;
  goal.gait = false, goal.settle = false, goal.idle = 0, goal.sink = 0.09;
  let shake = Math.max(sineBump(time, 0.09 * scale, 0.23 * scale), sineBump(time, 0.28 * scale, 0.42 * scale), sineBump(time, 0.46 * scale, 0.6 * scale)), release = smoothRamp2(time, duration - 0.15, duration);
  for (let index = 0; index < 3; index++) crossedTime(time, dt, (0.09 + 0.19 * index) * scale) && (dog.hv.v += 0.55, dog.pt.v += 0.9);
  goal.h = 0.43 + 0.03 * shake + 0.07 * release, goal.z = -0.06 * (1 - release), goal.pitch = -0.24 + 0.05 * shake + 0.18 * release, goal.roll = 0.03 * shake * Math.sin(time * 195), goal.yaw = 0.018 * shake * Math.sin(time * 171), goal.x = 4e-3 * shake * Math.sin(time * 233), dog.spread = 0.05, goal.gazeW = 44, goal.neck = -0.25 + 0.3 * release, goal.stab = 0, goal.headYaw = 0.13 * shake * Math.sin(time * 57), goal.headRoll = 0.1 * shake * Math.sin(time * 57 + 1.1), goal.jaw = mix(0.7, 0.1, smoothRamp2(time, 0.02, 0.07)) + 0.03 * shake * Math.sin(time * 201) + 0.32 * sineBump(time, duration - 0.15, duration - 0.01), goal.ears[0] = goal.ears[1] = -0.85, goal.tail[0][1] = -0.45, goal.tail[1][1] = -0.1, goal.tail[2][1] = 0, goal.tail[1][0] = 0.1 * shake * Math.sin(time * 150), goal.tail[2][0] = 0.16 * shake * Math.sin(time * 150 + 1), goal.tailW = 46, goal.tailZ = 0.5, goal.shock = shake, goal.charge = 1 - time / duration, goal.alert = 1;
}
var DEPLOY_CUES = { relay: 0, whine: [0.02, 0.55], unlock: [0.1, 0.17, 0.24, 0.31], lift1: [0.36, 0.5], lift2: [0.53, 0.65], head: 0.62, ears: [0.71, 0.75], antenna: 0.78, taps: [0.8, 0.83, 0.86, 0.89], shake: [0.91, 1] }, SHAKE_DURATION = 0.4, SHAKE_FREQ = 8.5;
function poseDeploy(dog, dt) {
  let state = dog.state, goal = dog.goal, feet = dog.legs, duration = DOG_DURATIONS.deploy, cues = DEPLOY_CUES;
  if (dog.deployT === 0 && (dog.hv.v += 0.12), dog.deployT += dt, dog.deployT >= duration) return poseLocomotion(dog, dt, "idle"), 0;
  let progress = dog.deployT / duration, step = dt / duration;
  goal.gait = false, goal.settle = false, goal.idle = smoothRamp2(progress, 0.8, 1), goal.terrain = smoothRamp2(progress, 0.55, 0.75);
  let power = progress < 0.02 ? 0 : progress < 0.04 ? 0.55 : progress < 0.065 ? 0 : progress < 0.08 ? 0.8 : progress < 0.12 ? 0.12 : mix(0.15, 0.62, smoothRamp2(progress, 0.12, 0.55));
  power = Math.max(power, smoothRamp2(progress, cues.head, cues.head + 0.07)), goal.power = power;
  let buzz = sineBump(progress, 0, 0.13), order = UNLOCK_ORDER;
  for (let index = 0; index < 4; index++) if (crossedTime(progress, step, cues.unlock[index])) {
    let foot = feet[order[index]];
    localToWorldXZ(dog, foot.side * 0.05, -0.035, targetScratch), dog.step(foot, foot.pos.x + targetScratch.x - state.x, foot.pos.z + targetScratch.z - state.z, 0.062 * duration, 0.06, 0.5, 0.16), dog.rl.v += foot.side * 1.5, dog.pt.v += foot.front ? 0.9 : -0.9, dog.hv.v += 0.22;
  }
  let rise1 = easeOvershoot(progress, cues.lift1[0], cues.lift1[1], 0.07), rise2 = easeOvershoot(progress, cues.lift2[0], cues.lift2[1], 0.055), settle = smoothRamp2(progress, 0.03, 0.1) * (1 - rise1);
  goal.h = DOG.rest + 0.022 * settle + (0.33 - DOG.rest) * rise1 + (DOG.stand - 0.33) * rise2 + 3e-3 * buzz * Math.sin(progress * 335), goal.pitch = -0.3 * rise1 + 0.3 * rise2 + 0.012 * buzz * Math.sin(progress * 290), goal.roll = 0.022 * buzz * Math.sin(progress * 255);
  let taps = TAP_ORDER, tapTime = 0.046;
  for (let index = 0; index < 4; index++) if (crossedTime(progress, step, cues.taps[index] - tapTime)) {
    let foot = feet[taps[index]];
    dog.step(foot, foot.home.x, foot.home.z, tapTime * duration, 0.05, 0, 0.26);
  }
  if (crossedTime(progress, step, cues.shake[0] - 6e-3) && (dog.shakeT = 0), goal.sNeck[0] = 0, goal.sNeck[1] = dog.P_FOLD.neck[1], goal.sHead[0] = 0, goal.sHead[1] = dog.P_FOLD.head[1], goal.sHead[2] = 0, goal.stab = smoothRamp2(progress, 0.72, 0.8), progress < 0.975 || !state.lookAt ? (goal.gaze = GAZE_FIXED, goal.gazeYaw = 0, goal.gazePitch = 0) : (goal.gaze = GAZE_LOOK_AT, goal.gazeW = 46), goal.neck = 0.25 + 0.1 * smoothRamp2(progress, 0.95, 1), goal.ears[0] = progress < cues.ears[0] ? -0.8 : 0.4 + 0.22 * smoothRamp2(progress, 0.97, 1), goal.ears[1] = progress < cues.ears[1] ? -0.8 : 0.4 + 0.1 * smoothRamp2(progress, 0.97, 1), goal.earW = 48, progress < cues.antenna) {
    for (let index = 0; index < 3; index++) goal.tail[index][1] = dog.P_FOLD.tail[index][1];
    goal.tailW = 30, goal.tailZ = 1;
  } else goal.tail[0][1] = -0.3, goal.tail[1][1] = -0.05, goal.tail[2][1] = 0, goal.tailW = 26, goal.tailZ = mix(0.09, 0.24, smoothRamp2(progress, 0.86, 1));
  return crossedTime(progress, step, cues.antenna) && (dog.tailS[0].p.v += 5, dog.tailS[1].p.v += 9, dog.tailS[2].p.v += 13, dog.tailS[2].y.v += 3), goal.jaw = 0.22 * sineBump(progress, 0.66, 0.74), 1 - springResponse(progress, cues.head, cues.head + 0.13, 0.45);
}
var shakeEnvelope = (time, start) => smoothRamp2(time, start, start + 0.045) * (1 - smoothRamp2(time, start + 0.13, start + SHAKE_DURATION - 0.08));
function updateShake(dog, t) {
  let goal = dog.goal, time = dog.shakeT, omega = TAU_ANIM * SHAKE_FREQ;
  if (dog.shakeT += t, time > SHAKE_DURATION + 0.12) {
    dog.shakeT = -1;
    return;
  }
  let shakeHead = shakeEnvelope(time, 0), shakeBody = shakeEnvelope(time, 0.035), shakeTail = shakeEnvelope(time, 0.08), phase = omega * time;
  goal.headRoll += 0.36 * shakeHead * Math.sin(phase), goal.headYaw += 0.1 * shakeHead * Math.sin(phase + 1.2), goal.roll += 0.085 * shakeBody * Math.sin(phase - 0.035 * omega), goal.yaw += 0.03 * shakeBody * Math.sin(phase - 0.035 * omega + 0.8), goal.x += 6e-3 * shakeBody * Math.sin(phase - 0.035 * omega + 0.4), goal.ears[0] += 0.35 * shakeHead * Math.sin(phase + 1.6), goal.ears[1] -= 0.35 * shakeHead * Math.sin(phase + 1.6);
  for (let index = 0; index < 3; index++) goal.tail[index][0] += 0.5 * shakeTail * Math.sin(phase - 0.08 * omega - index * 0.8);
}
var BODY_HULL_POINTS = [[-0.12, -0.08, -0.4], [0.12, -0.08, -0.4], [-0.12, 0.08, -0.4], [0.12, 0.08, -0.4], [-0.12, -0.08, 0.4], [0.12, -0.08, 0.4], [-0.12, 0.08, 0.4], [0.12, 0.08, 0.4], [-0.2, 0, -0.3, 0.062], [0.2, 0, -0.3, 0.062], [-0.2, 0, 0.3, 0.062], [0.2, 0, 0.3, 0.062]];
function lowestBodyPoint(quat) {
  let lowest = 1e9;
  for (let index = 0; index < BODY_HULL_POINTS.length; index++) {
    let point = BODY_HULL_POINTS[index];
    vecScratchE.set(point[0], point[1], point[2]).applyQuaternion(quat);
    let height = vecScratchE.y - (point[3] || 0);
    height < lowest && (lowest = height);
  }
  return lowest;
}
function poseDeath(dog, dt) {
  let goal = dog.goal;
  return dog.dieT += dt, goal.gait = false, goal.settle = false, goal.idle = 0, goal.alert = dog.state.alert, goal.stab = 0, dog.dieKind === "blast" ? poseBlastDeath(dog, dt) : dog.dieKind === "expire" ? poseExpire(dog, dt) : poseShotDeath(dog, dt);
}
function curlDeadLegs(dog, fallSide, stiffness, only = -1) {
  for (let leg of dog.legs) {
    if (only >= 0 && leg.i !== only) continue;
    let under = leg.side === fallSide, front = leg.front;
    under ? dog.poseLeg(leg, 0.02, front ? 0.7 : -0.5, front ? 1.25 : 1.6, stiffness, true) : dog.poseLeg(leg, -0.42, front ? 0.25 : -0.8, front ? 0.85 : 1.25, stiffness, true);
  }
}
function poseShotDeath(dog, dt) {
  let goal = dog.goal, feet = dog.legs, time = dog.dieT, fallSide = dog.dieSide, timeScale = DOG_DURATIONS.die / 1.6, progress = time / timeScale;
  if (!dog.dieInit) {
    dog.dieInit = true;
    for (let foot of feet) foot.mode !== FOOT_STANCE && foot.mode !== FOOT_POSED && dog.land(foot, 0.05, 0.3);
  }
  let buckle = springResponse(progress, 0.04, 0.3, 0.55), drop = springResponse(progress, 0.24, 0.5, 0.6), settle = springResponse(progress, 0.42, 0.62, 0.5), bounce = smoothRamp2(progress, 0.64, 0.86) * (1 - smoothRamp2(progress, 1, 1.1)), roll = springResponse(progress, 1, 1.26, 0.5), twitch = smoothRamp2(progress, 0.7, 0.98) * (1 - smoothRamp2(progress, 1, 1.04)), height = DOG.stand - 0.12 * buckle - 0.17 * drop - 0.12 * settle, pitch = 0.14 * buckle - 0.26 * drop + 0.12 * settle, lean = -fallSide * (0.28 * buckle + 0.08 * drop - 0.16 * settle);
  height += 0.15 * bounce, pitch += 0.36 * bounce, lean += fallSide * 0.1 * bounce, height -= 0.02 * roll, lean -= fallSide * 0.86 * roll;
  let tremor = twitch * (0.4 + 0.6 * noise1(time * 9, dog.seed));
  if (goal.h = height + 4e-3 * tremor * Math.sin(time * 77), goal.pitch = pitch + 0.012 * tremor * Math.sin(time * 83), goal.roll = lean + 0.018 * tremor * Math.sin(time * 71), goal.x = fallSide * 0.05 * roll, goal.terrain = 1 - smoothRamp2(progress, 0, 0.5), crossedTime(progress, dt / timeScale, 0.52) && (dog.hv.v -= 0.5, dog.onStep && dog.onStep(feet[fallSide > 0 ? 1 : 0].i, dog._c.copy(feet[fallSide > 0 ? 1 : 0].pos), 0.9)), crossedTime(progress, dt / timeScale, 1.16) && (dog.hv.v -= 0.35, dog.rl.v -= fallSide * 1.2, dog.onStep && dog.onStep(feet[fallSide > 0 ? 3 : 2].i, dog._c.copy(feet[fallSide > 0 ? 3 : 2].pos), 1)), progress >= 1 && curlDeadLegs(dog, fallSide, progress < 1.3 ? 11 : 7), crossedTime(progress, dt / timeScale, 1.4)) {
    let foot = feet[fallSide > 0 ? 0 : 1];
    foot.angV[1] += 5, foot.angV[2] -= 6;
  }
  let limp = smoothRamp2(progress, 1.02, 1.45);
  goal.gaze = GAZE_FIXED, goal.gazeYaw = fallSide * 0.25 * (buckle - bounce), goal.gazePitch = -0.35 * drop * (1 - bounce) + 0.3 * bounce, goal.gazeW = 18, goal.neck = 0.25 - 0.5 * drop * (1 - bounce) + 0.2 * bounce, goal.sNeck[0] = -fallSide * 0.25, goal.sNeck[1] = -0.75, goal.sHead[0] = -fallSide * 0.2, goal.sHead[1] = -0.35, goal.sHead[2] = fallSide * 0.35, goal.ears[0] = goal.ears[1] = mix(-0.8, -0.55, limp), goal.ears[fallSide > 0 ? 1 : 0] -= 0.2, goal.earW = mix(34, 12, limp), goal.tail[0][1] = mix(0.3, 0.75, roll), goal.tail[1][1] = mix(0.1, 0.4, roll), goal.tail[2][1] = mix(0, 0.3, roll), goal.tail[0][0] = -fallSide * 0.3 * roll, goal.tailW = mix(20, 9, roll), goal.tailZ = 0.4, goal.jaw = 0.25 * buckle * (1 - bounce) + 0.15 * limp;
  let flickerN = noise1(time * 26, dog.seed + 1);
  return goal.power = progress < 0.6 ? flickerN > 0.2 ? 0.35 : 0.9 : progress < 1.02 ? flickerN > -0.1 ? 0.25 + 0.5 * twitch : 0.85 : (1 - smoothRamp2(progress, 1.05, 1.5)) * (flickerN > 0.3 ? 0.15 : 0.6), progress > 1.52 && (goal.power = 0), settleCorpse(dog, dt, progress > 1 ? 1 : 0, progress >= 1.6), limp;
}
function poseExpire(dog, dt) {
  let state = dog.state, goal = dog.goal, feet = dog.legs, timeScale = DOG_DURATIONS.expire / 2.3, time = dog.dieT / timeScale, step = dt / timeScale, folded = dog.P_FOLD;
  if (!dog.dieInit) {
    dog.dieInit = true;
    for (let index of feet) index.mode !== FOOT_STANCE && index.mode !== FOOT_POSED && dog.land(index, 0.06, 0.3);
  }
  let sit = clamp01(springResponse(time, 0.08, 0.56, 0.7)), lie = smoothRamp2(time, 1.12, 1.86), sitTimes = EXPIRE_SIT_TIMES, order = SIT_STEP_ORDER;
  for (let index = 0; index < 4; index++) if (crossedTime(time, step, sitTimes[index]) || dog.dieT === dt && index === 0) {
    let foot = feet[order[index]];
    foot.mode !== FOOT_POSED && (localToWorldXZ(dog, foot.side * (foot.front ? 0.21 : 0.25), foot.front ? -0.36 : 0.22, targetScratch), dog.step(foot, targetScratch.x, targetScratch.z, 0.15, 0.03, 0, 0.15));
  }
  let tuckTimes = EXPIRE_FOLD_TIMES;
  for (let index = 0; index < 4; index++) if (crossedTime(time, step, tuckTimes[index])) {
    let foot = feet[order[index]];
    foot.mode !== FOOT_POSED && (dog.footOfPose(foot.i, folded, targetScratch), dog.step(foot, targetScratch.x, targetScratch.z, 0.2, 0.035, 0, 0.14));
  }
  if (goal.h = mix(mix(DOG.stand, 0.4, sit), DOG.rest, lie), goal.z = 0.06 * sit * (1 - lie), goal.pitch = 0.62 * sit * (1 - lie), goal.terrain = 1 - lie, time > 1.9) for (let index of feet) dog.poseLeg(index, folded.leg[index.i][0], folded.leg[index.i][1], folded.leg[index.i][2], 16, false);
  let droop = smoothRamp2(time, 0.5, 1);
  goal.gaze = GAZE_FIXED, goal.gazeYaw = 0, goal.gazePitch = -0.5 * droop, goal.gazeW = 7, goal.neck = mix(0.25, -0.6, droop), goal.sNeck[0] = 0, goal.sNeck[1] = folded.neck[1], goal.sHead[0] = 0, goal.sHead[1] = folded.head[1], goal.sHead[2] = 0, goal.ears[0] = goal.ears[1] = mix(0.1, -0.8, smoothRamp2(time, 0.5, 1.5)), goal.earW = 14;
  let curlTail = smoothRamp2(time, 1.3, 2.05);
  for (let index = 0; index < 3; index++) goal.tail[index][1] = mix(EXPIRE_TAIL_DROOP[index], folded.tail[index][1], curlTail), goal.tail[index][0] = 0;
  goal.tailW = 12, goal.tailZ = 0.9;
  let pulse = 0.5 + 0.5 * Math.sin(time * 9);
  return goal.power = time < 2 ? mix(1, 0.18, smoothRamp2(time, 0, 1.6)) * (0.55 + 0.45 * pulse) : time < 2.1 ? 0 : time < 2.16 ? 0.4 : 0, time >= 2.3 && (goal.power = 0, dog.stillT += dt, dog.stillT > 0.5 && (snapToFolded(dog), dog.frozen = true)), smoothRamp2(time, 1.5, 2);
}
function snapToFolded(dog) {
  let pose = dog.pose, folded = dog.P_FOLD;
  pose.pos.copy(folded.pos), pose.quat.copy(folded.quat);
  for (let index = 0; index < 4; index++) for (let joint = 0; joint < 3; joint++) pose.leg[index][joint] = folded.leg[index][joint];
  pose.neck[0] = folded.neck[0], pose.neck[1] = folded.neck[1], pose.head[0] = folded.head[0], pose.head[1] = folded.head[1], pose.head[2] = folded.head[2], pose.jaw = 0, pose.ears[0] = folded.ears[0], pose.ears[1] = folded.ears[1];
  for (let index = 0; index < 3; index++) pose.tail[index][0] = folded.tail[index][0], pose.tail[index][1] = folded.tail[index][1];
}
function poseBlastDeath(dog, dt) {
  let state = dog.state, goal = dog.goal, feet = dog.legs, time = dog.dieT, pos = dog.bp, vel = dog.bv, spin = dog.bw, hitDir = dog.hitL;
  if (!dog.dieInit) {
    dog.dieInit = true, pos.copy(dog.bpos);
    let velForward = dog.vx * dog.cy - dog.vz * dog.sy, velRight = dog.vx * dog.sy + dog.vz * dog.cy;
    vel.set(hitDir.x * 2.5 + velForward * 0.45, 3.5, hitDir.z * 2.5 + velRight * 0.45), dog.fq.copy(dog.bq), dog.free = true, dog.air = true, dog.bounces = 0, dog.blastRest = 0, spin.set(hitDir.z * 8.5 + (nextRandom(dog.rng) - 0.5) * 3, (nextRandom(dog.rng) - 0.5) * 6, -hitDir.x * 8.5 + (nextRandom(dog.rng) - 0.5) * 3);
    for (let leg of feet) dog.poseLeg(leg, nextRandom(dog.rng) * 0.7 - 0.1, nextRandom(dog.rng) * 2 - 1.2, 0.3 + nextRandom(dog.rng) * 1.6, 10, false);
    for (let leg of dog.io) leg.x = 0, leg.v = 0;
    dog.blend = 0;
    for (let leg of ["hv", "pt", "rl", "sx", "sz", "yw", "idleX"]) dog[leg].x = 0, dog[leg].v = 0;
  }
  let grounded = false;
  if (dog.blastRest < 1) {
    vel.y -= 9.81 * dt, dog.clear && (dog.toWorld(vecScratchE.copy(pos)), dog.toWorld(vecScratchF.set(pos.x + vel.x * dt * 3 + Math.sign(vel.x) * 0.25, pos.y, pos.z + vel.z * dt * 3 + Math.sign(vel.z) * 0.25)), dog.clear(vecScratchE, vecScratchF) || (vel.x *= -0.3, vel.z *= -0.3, spin.multiplyScalar(0.6))), pos.addScaledVector(vel, dt);
    let spinRate = spin.length();
    spinRate > 1e-4 && (quatScratchD.setFromAxisAngle(vecScratchD.copy(spin).multiplyScalar(1 / spinRate), spinRate * dt), dog.fq.premultiply(quatScratchD).normalize()), dog.toWorld(vecScratchE.copy(pos));
    let groundY = dog.gy(vecScratchE.x, vecScratchE.z) - state.y, penetration = groundY + 0.012 - (pos.y + lowestBodyPoint(dog.fq));
    vecScratchE.set(0, 0, -1).applyQuaternion(dog.fq), vecScratchF.set(1, 0, 0).applyQuaternion(dog.fq), quatScratchE.setFromEuler(eulerScratchB.set(0, Math.atan2(-vecScratchE.x, -vecScratchE.z), vecScratchF.y < 0 ? -1.05 : 1.05, "YXZ")), quatScratchD.copy(quatScratchE).multiply(vecScratchD.set(0, 0, 0) && dog.bqi.copy(dog.fq).invert()), quatScratchD.w < 0 && (quatScratchD.x = -quatScratchD.x, quatScratchD.y = -quatScratchD.y, quatScratchD.z = -quatScratchD.z, quatScratchD.w = -quatScratchD.w);
    let angle = 2 * Math.acos(Math.min(1, quatScratchD.w)), sine = Math.sqrt(1 - Math.min(1, quatScratchD.w * quatScratchD.w));
    if (penetration > 0) {
      if (grounded = true, pos.y += penetration, vel.y < 0) {
        let impact = -vel.y;
        vel.y = impact > 1.3 ? impact * 0.28 : 0, impact > 1.3 && (dog.bounces++, spin.multiplyScalar(0.55), dog.onStep && dog.onStep(0, dog.toWorld(dog._c.copy(pos)), 1));
      }
      let drag = Math.exp(-6 * dt);
      if (vel.x *= drag, vel.z *= drag, sine > 1e-4) {
        let impact = 55 * angle / sine * dt;
        spin.x += quatScratchD.x * impact, spin.y += quatScratchD.y * impact, spin.z += quatScratchD.z * impact;
      }
      spin.multiplyScalar(Math.exp(-7.5 * dt)), dog.bounces > 0 && vel.lengthSq() < 0.09 && spin.lengthSq() < 0.5 && angle < 0.1 && (dog.blastRest += dt * 5);
    } else spin.multiplyScalar(Math.exp(-0.25 * dt));
    (dog.blastRest >= 1 || time > DOG_DURATIONS.blast + 1.2) && (dog.blastRest = 1, vel.set(0, 0, 0), spin.set(0, 0, 0));
  } else grounded = true;
  goal.x = pos.x, goal.h = pos.y, goal.z = pos.z, goal.terrain = 0;
  let bounced = dog.bounces > 0;
  bounced && (vecScratchF.set(1, 0, 0).applyQuaternion(dog.fq), sprawlLegs(dog, vecScratchF.y < 0 ? 1 : -1));
  let rest = bounced ? smoothRamp2(time, 0.5, 1.2) : 0;
  goal.sNeck[0] = mix(0.6 * Math.sin(time * 9), 0.35, rest), goal.sNeck[1] = mix(-0.2 + 0.4 * Math.sin(time * 7), -0.55, rest), goal.sHead[0] = mix(0.5 * Math.sin(time * 11), 0.3, rest), goal.sHead[1] = mix(0.3 * Math.sin(time * 8), -0.3, rest), goal.sHead[2] = mix(0.4 * Math.sin(time * 6), 0.4, rest), goal.ears[0] = -0.3 + 0.4 * Math.sin(time * 13) * (1 - rest), goal.ears[1] = -0.6, goal.earW = 16, goal.tail[0][1] = 0.3, goal.tail[1][1] = 0.3, goal.tail[2][1] = 0.2, goal.tail[0][0] = 0.4, goal.tailW = 10, goal.tailZ = 0.3, goal.jaw = 0.4;
  let noise = noise1(time * 31, dog.seed + 4);
  return goal.power = time < 0.06 ? 1 : time < 0.9 ? (noise > 0.25 ? 0.7 : 0.05) * (1 - time / 0.9) : 0, settleCorpse(dog, dt, 0, dog.blastRest >= 1 && time >= DOG_DURATIONS.blast), -1;
}
function sprawlLegs(dog, side) {
  for (let leg of dog.legs) {
    let angles = SPRAWL_POSES[side > 0 ? leg.i : leg.i ^ 1];
    dog.poseLeg(leg, angles[0], angles[1], angles[2], 9, true);
  }
}
function settleCorpse(dog, dt, target, resting) {
  dog.deadClear = dampAnim(dog.deadClear || 0, target, 10, dt), resting && (dog.stillT += dt, dog.stillT > 0.7 && (dog.frozen = true));
}
function liftCorpse(dog) {
  if (dog.deadClear <= 0 || dog.free) return;
  let excess = 0.012 - (dog.bpos.y + lowestBodyPoint(dog.bq));
  excess > 0 && (dog.bpos.y += excess * dog.deadClear);
}
var headQuat = new THREE.Quaternion(), neckQuat = new THREE.Quaternion();
function keepHeadAboveGround(dog) {
  let pose = dog.pose;
  for (let pass = 0; pass < 3; pass++) {
    neckQuat.setFromEuler(eulerScratchB.set(pose.neck[1], pose.neck[0], 0, "YXZ")), headQuat.setFromEuler(eulerScratchB.set(pose.head[1], pose.head[0], pose.head[2], "YXZ"));
    let lowest = 1e9;
    for (let corner = 0; corner < 4; corner++) vecScratchE.set(corner & 1 ? 0.06 : -0.06, corner & 2 ? 0.05 : -0.06, -0.2).applyQuaternion(headQuat), vecScratchE.x += 0, vecScratchE.y += 0.06, vecScratchE.z -= 0.1, vecScratchE.applyQuaternion(neckQuat), vecScratchE.y += 0.05, vecScratchE.z -= 0.4, vecScratchE.applyQuaternion(dog.bq), vecScratchE.y < lowest && (lowest = vecScratchE.y);
    let excess = 0.012 - (dog.bpos.y + lowest);
    if (excess <= 1e-3) break;
    let up = vecScratchE.set(0, 1, 0).applyQuaternion(dog.bqi.copy(dog.bq).invert());
    pose.neck[1] = clampAnim(pose.neck[1] + excess / 0.28 * (up.y >= 0 ? 1 : -1) * Math.max(0.35, Math.abs(up.y)), -1.1, 0.9), Math.abs(up.x) > 0.5 && (pose.neck[0] = clampAnim(pose.neck[0] + excess / 0.28 * (up.x > 0 ? -1 : 1), -1.2, 1.2));
  }
}
var DOG_SPEEDS = { walk: 1.6, trot: 4.2, gallop: 9.5 }, nextDogSeed = 1;
function createDog({ team: team = 0, ground: ground = null, clear: clear = null, seed: seed = 0 } = {}) {
  let root = new THREE.Group();
  root.name = "k9", root.rotation.order = "YXZ";
  let bones = createDogBones();
  root.add(bones[0]);
  let skin = buildDogSkin({ team: team, bones: bones });
  skin.mesh && !skin.mesh.parent && root.add(skin.mesh);
  for (let extra of skin.extras || []) extra && !extra.parent && root.add(extra);
  let motion = new DogMotion({ ground: ground, clear: clear, seed: seed || nextDogSeed++ });
  initDogExpression(motion), initDogBehavior(motion);
  let state = motion.state, signals = motion.sig, pose = motion.pose, lastPower = -1, lastAlert = -1, lastDamage = -1, lastCharge = -1, lastShock = -1, syncSignals = () => {
    Math.abs(signals.power - lastPower) > 4e-3 && skin.setPower(lastPower = signals.power), Math.abs(signals.alert - lastAlert) > 4e-3 && skin.setAlert(lastAlert = signals.alert), Math.abs(signals.damage - lastDamage) > 4e-3 && skin.setDamage(lastDamage = signals.damage), skin.setCharge && Math.abs(signals.charge - lastCharge) > 4e-3 && skin.setCharge(lastCharge = signals.charge);
    let shock = signals.shock * dog.shockGain;
    skin.setShock && Math.abs(shock - lastShock) > 4e-3 && skin.setShock(lastShock = shock);
  }, fold = () => {
    copyDogPose(pose, motion.P_FOLD), snapExpression(motion, motion.P_FOLD);
    for (let item of motion.legs) item.down = false, item.mode = 4;
    signals.power = signals.alert = signals.charge = signals.shock = 0;
  };
  fold(), applyDogPose(bones, pose);
  let hitVolumes = makeDogHitboxes(), applyHit = (item, strength = 1) => {
    hitDog(motion, item, strength);
  };
  hitVolumes.forEach((volume, index) => {
    applyHit[index] = volume;
  }), Object.defineProperty(applyHit, "length", { value: hitVolumes.length }), applyHit[Symbol.iterator] = () => hitVolumes[Symbol.iterator]();
  let dog = { root: root, bones: bones, state: state, team: team, timing: DOG_DURATIONS, cues: DEPLOY_CUES, triangles: skin.triangles, model: skin, hit: applyHit, hitVolumes: hitVolumes, flinch: applyHit, anchors: { body: bones[DOG_BONE.body], head: bones[DOG_BONE.head], jaw: bones[DOG_BONE.jaw], tail: bones[DOG_BONE.tail3] }, onStep: null, gait: "stand", effort: 0, signals: signals, feet: motion.legs, pose: pose, _rig: motion, shockGain: 1, setTeam(value) {
    dog.team = value, skin.setTeam(value);
  }, setOpacity(value) {
    skin.setFade && skin.setFade(value);
  }, reset() {
    skin.setFade && skin.setFade(1), resetDogBehavior(motion), state.mode = "folded", state.hp = 1, state.alert = 0, signals.damage = 0, fold(), syncSignals();
  }, deploy() {
    return deployDog(motion);
  }, bark() {
    return barkDog(motion);
  }, die(direction, kind = "shot") {
    return killDog(motion, direction, kind);
  }, update(dt) {
    let current = state;
    if (root.position.set(current.x, current.y, current.z), current.mode === "folded" ? root.rotation.set(current.pitch || 0, current.yaw, current.roll || 0) : root.rotation.set(0, current.yaw, 0), dt > 0 ? dt > 0.05 && (dt = 0.05) : dt = 1e-4, motion.onStep = dog.onStep, current.mode === "folded") motion.mode !== "folded" && (motion.mode = "folded", motion.live = false, motion.dieT = -1, motion.frozen = false, fold()), dog.gait = "stand", dog.effort = 0;
    else if (!motion.frozen) {
      if (!motion.live || motion.mode === "folded" || motion.mode === "none") motion.px = current.x, motion.py = current.y, motion.pz = current.z, motion.pyaw = current.yaw;
      else {
        let dx = current.x - motion.px, dz = current.z - motion.pz;
        dx * dx + dz * dz > 6.25 && (motion.snap(), snapExpression(motion, pose));
      }
      motion.time += dt, motion.kin(dt), updateDogBehavior(motion, dt), motion.gait(dt), motion.body(dt), current.mode === "dead" && liftCorpse(motion), motion.solve(dt), updateDogHeadTail(motion, dt), current.mode === "dead" && keepHeadAboveGround(motion), dog.gait = motion.gaitName;
      let effort = Math.min(1, motion.sEff / 9 + (motion.air ? 0.5 : 0) + signals.charge * 0.5 + signals.shock * 0.6 + (motion.shakeT >= 0 ? 0.5 : 0) + (current.mode === "deploy" ? 0.45 : 0.04));
      dog.effort = motion.effort += (effort - motion.effort) * Math.min(1, dt * 10);
    }
    syncSignals(), applyDogPose(bones, pose), root.updateMatrixWorld(true), updateDogHitboxes(bones, hitVolumes);
  } };
  return skin.setTeam(team), syncSignals(), dog;
}


// =============================================================================
// Public Surface Controllers: SurveyK9, ColonistRig
// =============================================================================

const _tmpV0 = new THREE.Vector3();
const _tmpV1 = new THREE.Vector3();
const _tmpV2 = new THREE.Vector3();
const _tmpV3 = new THREE.Vector3();
const _tmpQ1 = new THREE.Quaternion();

function readVec3(src, out = new THREE.Vector3()) {
  if (!src) return out.set(0, 0, 0);
  if (Array.isArray(src)) return out.set(Number(src[0]) || 0, Number(src[1]) || 0, Number(src[2]) || 0);
  return out.set(Number(src.x) || 0, Number(src.y) || 0, Number(src.z) || 0);
}

function rayCapsuleIntersect(ro, rd, a, b, radius, maxDist) {
  // Analytical ray vs capsule [a, b] with radius
  const bax = b.x - a.x, bay = b.y - a.y, baz = b.z - a.z;
  const oax = ro.x - a.x, oay = ro.y - a.y, oaz = ro.z - a.z;
  const baba = bax * bax + bay * bay + baz * baz;
  const bard = bax * rd.x + bay * rd.y + baz * rd.z;
  const baoa = bax * oax + bay * oay + baz * oaz;
  const rdoa = rd.x * oax + rd.y * oay + rd.z * oaz;
  const oaoa = oax * oax + oay * oay + oaz * oaz;

  if (baba < 1e-8) {
    // Degenerate sphere at a
    const h = rdoa * rdoa - (oaoa - radius * radius);
    if (h < 0) return -1;
    const t = -rdoa - Math.sqrt(h);
    return t > 1e-3 && t <= maxDist ? t : -1;
  }

  const qa = baba - bard * bard;
  const qb = baba * rdoa - baoa * bard;
  const qc = baba * oaoa - baoa * baoa - radius * radius * baba;
  const h = qb * qb - qa * qc;
  if (h >= 0 && Math.abs(qa) > 1e-8) {
    const t = (-qb - Math.sqrt(h)) / qa;
    const y = baoa + t * bard;
    if (y > 0 && y < baba && t > 1e-3 && t <= maxDist) return t;
    const ocx = y <= 0 ? oax : ro.x - b.x;
    const ocy = y <= 0 ? oay : ro.y - b.y;
    const ocz = y <= 0 ? oaz : ro.z - b.z;
    const bCap = rd.x * ocx + rd.y * ocy + rd.z * ocz;
    const cCap = ocx * ocx + ocy * ocy + ocz * ocz - radius * radius;
    const hCap = bCap * bCap - cCap;
    if (hCap >= 0) {
      const tCap = -bCap - Math.sqrt(hCap);
      if (tCap > 1e-3 && tCap <= maxDist) return tCap;
    }
  }
  return -1;
}

// -----------------------------------------------------------------------------
// 1. SurveyK9 — Articulated quadrupedal K9 robot unit
// -----------------------------------------------------------------------------

export class SurveyK9 {
  constructor({
    variant = 'halcyon',
    position = [0, 0, 0],
    yaw = 0,
    hp = 220,
    seed = 1,
    groundHeight = null,
    startFolded = false,
  } = {}) {
    this.variant = variant === 'rogue' ? 'rogue' : 'halcyon';
    this.maxHp = Math.max(1, Number(hp) || 220);
    this.hp = this.maxHp;
    this.alive = true;
    this.seed = seed;
    this.groundHeight = typeof groundHeight === 'function' ? groundHeight : (_x, _z) => 0;

    this._unit = createDog({
      team: this.variant === 'rogue' ? 1 : 0,
      ground: (x, z) => this._sampleGround(x, z),
      seed,
    });

    this.root = this._unit.root;
    this.root.name = `survey-k9-${this.variant}`;
    this.root.castShadow = true;
    this.root.receiveShadow = true;

    this.mesh = this._unit.model.mesh;
    this.visorMesh = this._unit.model.extras?.[0] || null;
    this.skeleton = this._unit.model.skeleton;
    this.bones = this._unit.bones;
    this.triangles = this._unit.triangles;

    // Named articulated joints
    this.core = this.bones[DOG_BONE.body];
    this.neck = this.bones[DOG_BONE.neck];
    this.head = this.bones[DOG_BONE.head];
    this.jaw = this.bones[DOG_BONE.jaw];
    this.ears = [this.bones[DOG_BONE.earL], this.bones[DOG_BONE.earR]];
    this.tail = [this.bones[DOG_BONE.tail1], this.bones[DOG_BONE.tail2], this.bones[DOG_BONE.tail3]];
    this.legs = LEG_NAMES.map((tag, idx) => ({
      name: tag,
      hip: this.bones[1 + idx * 3],
      upper: this.bones[2 + idx * 3],
      lower: this.bones[3 + idx * 3],
    }));
    this.parts = {
      core: this.core,
      neck: this.neck,
      head: this.head,
      jaw: this.jaw,
      ears: this.ears,
      legs: this.legs,
      tail: this.tail,
    };

    // Hitboxes ('head' weakpoint + 'body')
    this.hitboxes = {
      head: {
        part: 'head',
        weakpoint: true,
        multiplier: 2.0,
        a: new THREE.Vector3(),
        b: new THREE.Vector3(),
        radius: 0.115,
      },
      body: {
        part: 'body',
        weakpoint: false,
        multiplier: 1.0,
        a: new THREE.Vector3(),
        b: new THREE.Vector3(),
        radius: 0.185,
      },
    };

    const startPos = readVec3(position);
    const groundY = this._sampleGround(startPos.x, startPos.z);
    const st = this._unit.state;
    st.x = startPos.x;
    st.y = Math.max(startPos.y, groundY);
    st.z = startPos.z;
    st.yaw = Number(yaw) || 0;
    st.vx = 0;
    st.vy = 0;
    st.vz = 0;
    st.grounded = true;
    st.hp = 1;
    st.alert = this.variant === 'rogue' ? 0.65 : 0.1;

    this._vx = 0;
    this._vz = 0;
    this.gait = 'stand';

    if (startFolded) {
      st.mode = 'folded';
      this._unit.update(1 / 60);
    } else {
      st.mode = 'idle';
      this._unit._rig.snap();
      snapExpression(this._unit._rig, this._unit._rig.P_STAND);
      this._unit.update(1 / 60);
    }
    this._syncHitboxes();
  }

  _sampleGround(x, z) {
    const h = this.groundHeight ? this.groundHeight(x, z) : 0;
    return Number.isFinite(h) ? h : 0;
  }

  _syncHitboxes() {
    const vols = this._unit.hitVolumes;
    if (vols && vols.length >= 2) {
      this.hitboxes.body.a.copy(vols[0].a);
      this.hitboxes.body.b.copy(vols[0].b);
      this.hitboxes.head.a.copy(vols[1].a);
      this.hitboxes.head.b.copy(vols[1].b);
    }
  }

  setVariant(variant) {
    this.variant = variant === 'rogue' ? 'rogue' : 'halcyon';
    this._unit.setTeam(this.variant === 'rogue' ? 1 : 0);
  }

  deploy() {
    if (!this.alive) return 0;
    this._unit.state.mode = 'deploy';
    return this._unit.deploy();
  }

  bark() {
    if (!this.alive) return 0;
    if (this._unit.state.mode === 'folded') this._unit.state.mode = 'idle';
    return this._unit.bark();
  }

  raycast(origin, dir, maxDist = 200) {
    if (!this.alive) return null;
    const ro = readVec3(origin, _tmpV0);
    const rd = readVec3(dir, _tmpV1);
    if (rd.lengthSq() < 1e-8) return null;
    rd.normalize();

    this._syncHitboxes();
    let best = null;
    let bestT = maxDist;

    for (const hb of [this.hitboxes.head, this.hitboxes.body]) {
      const t = rayCapsuleIntersect(ro, rd, hb.a, hb.b, hb.radius, bestT);
      if (t > 0 && t < bestT) {
        bestT = t;
        const point = new THREE.Vector3().copy(ro).addScaledVector(rd, t);
        const mid = new THREE.Vector3().addVectors(hb.a, hb.b).multiplyScalar(0.5);
        const normal = new THREE.Vector3().subVectors(point, mid);
        if (normal.lengthSq() < 1e-6) normal.copy(rd).negate();
        else normal.normalize();
        best = {
          dist: t,
          point,
          normal,
          surface: 'metal',
          part: hb.part,
          weakpoint: hb.weakpoint,
          multiplier: hb.multiplier,
          target: this,
        };
      }
    }
    return best;
  }

  damage(amount = 25, opts = {}) {
    if (!this.alive) return { hp: 0, alive: false, killed: false };
    const dmg = Math.max(0, Number(amount) || 0);
    this.hp = Math.max(0, this.hp - dmg);
    const st = this._unit.state;
    st.hp = this.hp / this.maxHp;
    st.alert = Math.min(1, st.alert + 0.55);

    const hitDir = opts && opts.hitDir ? readVec3(opts.hitDir, _tmpV2) : null;
    if (this.hp <= 0) {
      this.alive = false;
      st.mode = 'dead';
      this._vx = 0;
      this._vz = 0;
      this._unit.die(hitDir, opts?.blast ? 'blast' : 'shot');
      return { hp: 0, alive: false, killed: true };
    }

    this._unit.flinch(hitDir, clampScalar(dmg / 35, 0.25, 1.8));
    return { hp: this.hp, alive: true, killed: false };
  }

  update(dt, {
    targetPos = null,
    groundHeight = null,
    lookAt = null,
    speed = null,
    alert = null,
    bark = false,
  } = {}) {
    if (!(dt > 0) || !Number.isFinite(dt)) return;
    if (typeof groundHeight === 'function') this.groundHeight = groundHeight;
    const stepDt = Math.min(dt, 0.05);
    const st = this._unit.state;

    if (this.alive) {
      if (alert !== null && alert !== undefined) st.alert = clampScalar(Number(alert) || 0, 0, 1);
      st.lookAt = lookAt ? readVec3(lookAt, new THREE.Vector3()) : null;
      if (bark) this.bark();

      if (st.mode !== 'folded' && st.mode !== 'deploy') {
        if (targetPos) {
          const tgt = readVec3(targetPos, _tmpV0);
          const dx = tgt.x - st.x;
          const dz = tgt.z - st.z;
          const dist = Math.hypot(dx, dz);
          if (dist > 0.22) {
            // K9 forward axis is -Z in local coordinates
            const desiredYaw = Math.atan2(-dx, -dz);
            const yawErr = angleDelta(st.yaw, desiredYaw);
            const maxTurn = (dist > 4 ? 7.5 : 10.5) * stepDt;
            st.yaw += clampScalar(yawErr, -maxTurn, maxTurn);

            const desiredSpeed = speed !== null && speed !== undefined
              ? Math.max(0, Number(speed))
              : dist > 7.5
                ? DOG_SPEEDS.gallop * 0.9
                : dist > 2.6
                  ? DOG_SPEEDS.trot
                  : DOG_SPEEDS.walk;
            const align = Math.max(0.2, Math.cos(Math.min(Math.PI * 0.5, Math.abs(yawErr))));
            const fwdSpeed = Math.min(desiredSpeed, dist * 3.2) * align;
            const tvx = -Math.sin(st.yaw) * fwdSpeed;
            const tvz = -Math.cos(st.yaw) * fwdSpeed;
            const blend = 1 - Math.exp(-14 * stepDt);
            this._vx += (tvx - this._vx) * blend;
            this._vz += (tvz - this._vz) * blend;
            st.x += this._vx * stepDt;
            st.z += this._vz * stepDt;
            st.mode = 'move';
          } else {
            const brake = Math.exp(-16 * stepDt);
            this._vx *= brake;
            this._vz *= brake;
            st.x += this._vx * stepDt;
            st.z += this._vz * stepDt;
            st.mode = Math.hypot(this._vx, this._vz) > 0.12 ? 'move' : 'idle';
          }
        } else {
          const brake = Math.exp(-14 * stepDt);
          this._vx *= brake;
          this._vz *= brake;
          st.x += this._vx * stepDt;
          st.z += this._vz * stepDt;
          if (st.mode === 'move' && Math.hypot(this._vx, this._vz) < 0.08) st.mode = 'idle';
        }
      }

      st.vx = this._vx;
      st.vz = this._vz;
      const gY = this._sampleGround(st.x, st.z);
      st.y = damp(st.y, gY, 22, stepDt);
      st.grounded = true;
    }

    this._unit.update(stepDt);
    this.gait = this._unit.gait;
    this._syncHitboxes();
  }

  dispose() {
    if (this.root && this.root.parent) this.root.parent.remove(this.root);
    this._unit.model.dispose();
  }
}

function clampScalar(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

// -----------------------------------------------------------------------------
// 2. ColonistRig — Articulated humanoid explorer / engineer / security rig
// -----------------------------------------------------------------------------

const ROLE_TO_INDEX = {
  explorer: 0,
  engineer: 1,
  security: 2,
};

export class ColonistRig {
  constructor({
    role = 'explorer',
    position = [0, 0, 0],
    yaw = 0,
    pose = 'idle',
    patrolRadius = 4.5,
    seed = 1,
    groundHeight = null,
    armed = null,
  } = {}) {
    this.role = ROLE_TO_INDEX[role] !== undefined ? role : 'explorer';
    this.roleIndex = ROLE_TO_INDEX[this.role];
    this.armed = armed !== null ? Boolean(armed) : this.role === 'security';
    this.groundHeight = typeof groundHeight === 'function' ? groundHeight : (_x, _z) => 0;
    this.seed = seed;

    this._op = new Operator({
      team: this.roleIndex,
      ground: (x, z) => this._sampleGround(x, z),
      seed,
    });

    this.root = this._op.root;
    this.root.name = `colonist-${this.role}`;
    this.body = this._op.body;
    this.skeleton = this.body.skeleton;
    this.bones = this._op._bones;
    this.triangles = this._op.triangles;
    this.hitboxes = this._op.hit;

    this.home = readVec3(position);
    this.home.y = this._sampleGround(this.home.x, this.home.z);
    this.position = this.home.clone();
    this.yaw = Number(yaw) || 0;
    this.pitch = 0;
    this.pose = pose || 'idle';
    this.patrolRadius = Math.max(0.8, Number(patrolRadius) || 4.5);

    // Deterministic patrol waypoints around home
    const prng = seededRng((seed * 4999 + 17) >>> 0);
    this._waypoints = Array.from({ length: 4 }, (_, idx) => {
      const ang = (idx / 4) * Math.PI * 2 + prng.range(-0.35, 0.35);
      const rad = this.patrolRadius * prng.range(0.65, 1.0);
      return new THREE.Vector3(
        this.home.x + Math.cos(ang) * rad,
        0,
        this.home.z + Math.sin(ang) * rad
      );
    });
    this._wpIndex = 0;
    this._wpWait = 0;

    this._state = {
      pos: this.position.clone(),
      yaw: this.yaw,
      pitch: 0,
      speed: 0,
      moveX: 0,
      moveZ: 0,
      stance: this.pose === 'crouch' ? 'crouch' : 'stand',
      sprint: false,
      airborne: false,
      reloading: false,
      engage: this.armed,
      look: null,
    };

    this.update(1 / 60);
  }

  _sampleGround(x, z) {
    const h = this.groundHeight ? this.groundHeight(x, z) : 0;
    return Number.isFinite(h) ? h : 0;
  }

  setPose(pose) {
    this.pose = pose || 'idle';
  }

  _applyUnarmedRelaxedArms() {
    // Give unarmed explorers/engineers natural relaxed side-hanging arms with walk pendulum swing
    const op = this._op;
    const j = op.joints;
    const crouchK = op.wCrouch;
    const moveK = op.gaitOn ? Math.min(1, op.vel.length() / 1.8) : 0;
    const swing = op.gaitOn ? Math.sin(TAU * op.phase) * 0.16 * moveK : 0;
    const breath = Math.sin(op.time * 1.4) * 0.008;

    const sy = Math.sin(this.yaw);
    const cy = Math.cos(this.yaw);
    const fwd = _tmpV0.set(-sy, 0, -cy);
    const right = _tmpV1.set(cy, 0, -sy);

    for (let side = 0; side < 2; side++) {
      const sgn = side ? 1 : -1;
      const shIdx = side ? JOINT.rShoulder : JOINT.lShoulder;
      const elIdx = side ? JOINT.rElbow : JOINT.lElbow;
      const hdIdx = side ? JOINT.rHand : JOINT.lHand;

      const sh = _tmpV2.set(j[shIdx * 3], j[shIdx * 3 + 1], j[shIdx * 3 + 2]);
      const armSwing = (side ? swing : -swing) + crouchK * 0.16;
      const outX = 0.045 + 0.03 * crouchK + breath;
      const dropY = -(UPPER_ARM + FOREARM) * (0.91 - 0.12 * crouchK);
      const wrist = _tmpV3
        .copy(sh)
        .addScaledVector(right, sgn * outX)
        .addScaledVector(fwd, armSwing)
        .setY(sh.y + dropY);

      const pole = new THREE.Vector3()
        .copy(fwd)
        .multiplyScalar(-0.7)
        .addScaledVector(right, sgn * 0.65)
        .setY(-0.2)
        .normalize();
      const elbowOut = new THREE.Vector3();
      const handOut = new THREE.Vector3();
      solveTwoBone(sh, wrist, UPPER_ARM, FOREARM, pole, elbowOut, handOut, 0.985);

      writeJoint(j, elIdx, elbowOut);
      writeJoint(j, hdIdx, handOut);
      op._hint.handW[side] = 0;
    }
    op.renderHinted();
  }

  update(dt, {
    pose = null,
    targetPos = null,
    lookAt = null,
    groundHeight = null,
    speed = null,
  } = {}) {
    if (!(dt > 0) || !Number.isFinite(dt)) return;
    if (pose) this.pose = pose;
    if (typeof groundHeight === 'function') this.groundHeight = groundHeight;
    const stepDt = Math.min(dt, 0.05);

    let activePose = this.pose;
    let moveSpeed = 0;
    let moveZ = 0;

    if (activePose === 'walk') {
      const desired = speed !== null && speed !== undefined ? Math.max(0, Number(speed)) : 1.55;
      if (targetPos) {
        const tgt = readVec3(targetPos, _tmpV0);
        const dx = tgt.x - this.position.x;
        const dz = tgt.z - this.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist > 0.18) {
          const desiredYaw = Math.atan2(-dx, -dz);
          this.yaw += clampScalar(angleDelta(this.yaw, desiredYaw), -7 * stepDt, 7 * stepDt);
          moveSpeed = Math.min(desired, dist * 3.0);
          moveZ = 1;
        }
      } else {
        moveSpeed = desired;
        moveZ = 1;
      }
    } else if (activePose === 'patrol') {
      if (this._wpWait > 0) {
        this._wpWait -= stepDt;
      } else {
        const wp = this._waypoints[this._wpIndex];
        const dx = wp.x - this.position.x;
        const dz = wp.z - this.position.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= 0.25) {
          this._wpIndex = (this._wpIndex + 1) % this._waypoints.length;
          this._wpWait = 1.1;
        } else {
          const desiredYaw = Math.atan2(-dx, -dz);
          this.yaw += clampScalar(angleDelta(this.yaw, desiredYaw), -6 * stepDt, 6 * stepDt);
          moveSpeed = speed !== null && speed !== undefined ? Math.max(0, Number(speed)) : 1.45;
          moveZ = 1;
        }
      }
    }

    if (moveSpeed > 0) {
      this.position.x += -Math.sin(this.yaw) * moveSpeed * stepDt;
      this.position.z += -Math.cos(this.yaw) * moveSpeed * stepDt;
    }
    this.position.y = damp(this.position.y, this._sampleGround(this.position.x, this.position.z), 20, stepDt);

    const st = this._state;
    st.pos.copy(this.position);
    st.yaw = this.yaw;
    st.pitch = this.pitch;
    st.speed = moveSpeed;
    st.moveX = 0;
    st.moveZ = moveZ;
    st.stance = activePose === 'crouch' ? 'crouch' : 'stand';
    st.sprint = moveSpeed > 3.6;
    st.airborne = false;
    st.engage = this.armed;
    st.look = lookAt ? readVec3(lookAt, _tmpV1).clone() : null;

    this._op.update(stepDt, st);
    if (!this.armed) this._applyUnarmedRelaxedArms();
  }

  dispose() {
    this._op.dispose();
  }
}
