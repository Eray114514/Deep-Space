// Procedural outpost prop & spaceport megastructure geometry builders
// (36 industrial props + 5 standalone megastructures).
// See src/surface/props.js for the public palette & Node-safe material adapter.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
const mergeAll = mergeGeometries;
function seededRng(seed = 1337) {
  let state = seed >>> 0, random = () => {
    state |= 0, state = state + 1831565813 | 0;
    let value = Math.imul(state ^ state >>> 15, 1 | state);
    return value = value + Math.imul(value ^ value >>> 7, 61 | value) ^ value, ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
  return random.range = (min, max) => min + (max - min) * random(), random.int = (min, max) => Math.floor(min + (max - min + 1) * random()), random.pick = (min) => min[Math.floor(random() * min.length)], random.sign = () => random() < 0.5 ? -1 : 1, random.fork = () => seededRng(Math.floor(random() * 4294967296)), random;
}
function boxGeometry(width, height, depth, anchor = "center") {
  let geometry = new THREE.BoxGeometry(width, height, depth), uvs = geometry.attributes.uv, positions = geometry.attributes.position, normals = geometry.attributes.normal;
  for (let index = 0; index < uvs.count; index++) {
    let absX = Math.abs(normals.getX(index)), absY = Math.abs(normals.getY(index)), px = positions.getX(index), py = positions.getY(index), pz = positions.getZ(index);
    absX > 0.5 ? uvs.setXY(index, pz, py) : absY > 0.5 ? uvs.setXY(index, px, pz) : uvs.setXY(index, px, py);
  }
  return anchor === "bottom" && geometry.translate(0, height / 2, 0), geometry;
}
function cylinderGeometry(radiusTop, radiusBottom, height, segments = 16, openEnded = false, anchor = "center") {
  let geometry = new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments, 1, openEnded), uvs = geometry.attributes.uv, positions = geometry.attributes.position, normals = geometry.attributes.normal, halfCircum = Math.PI * (radiusTop + radiusBottom);
  for (let index = 0; index < uvs.count; index++) Math.abs(normals.getY(index)) > 0.9 ? uvs.setXY(index, positions.getX(index), positions.getZ(index)) : uvs.setXY(index, uvs.getX(index) * halfCircum, positions.getY(index));
  return anchor === "bottom" && geometry.translate(0, height / 2, 0), geometry;
}
function tubeGeometry(points, radius = 0.03, radialSegments = 8, closed = false, tension = 0) {
  let path = points.map((point) => point.isVector3 ? point : new THREE.Vector3(point[0], point[1], point[2])), curve = new THREE.CatmullRomCurve3(path, closed, "catmullrom", tension), length = curve.getLength(), segments = Math.max(2, Math.ceil(length / Math.max(0.08, radius * 3))), geometry = new THREE.TubeGeometry(curve, Math.min(segments, 400), radius, radialSegments, closed), uvs = geometry.attributes.uv;
  for (let index = 0; index < uvs.count; index++) uvs.setXY(index, uvs.getX(index) * length, uvs.getY(index) * Math.PI * 2 * radius);
  return geometry;
}
var partMatrix = new THREE.Matrix4(), partQuat = new THREE.Quaternion(), partEuler = new THREE.Euler(), partPosition = new THREE.Vector3(), partScale = new THREE.Vector3();
function transformGeometry(geometry, { p: position = [0, 0, 0], r: rotation = [0, 0, 0], s: scale = 1 } = {}) {
  return partEuler.set(rotation[0], rotation[1], rotation[2]), partQuat.setFromEuler(partEuler), partPosition.set(position[0], position[1], position[2]), typeof scale == "number" ? partScale.set(scale, scale, scale) : partScale.set(scale[0], scale[1], scale[2]), partMatrix.compose(partPosition, partQuat, partScale), geometry.applyMatrix4(partMatrix), geometry;
}
function paintVertices(geometry, color) {
  let positions = geometry.attributes.position, count = positions.count, colors = new Float32Array(count * 3);
  for (let index = 0; index < count; index++) {
    let rgb = typeof color == "function" ? color(positions.getX(index), positions.getY(index), positions.getZ(index)) : color;
    colors[index * 3] = rgb[0], colors[index * 3 + 1] = rgb[1], colors[index * 3 + 2] = rgb[2];
  }
  return geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3)), geometry;
}
function mergeParts(parts) {
  let list = parts.filter(Boolean).map((part) => (part.attributes.uv || part.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(part.attributes.position.count * 2), 2)), part.attributes.normal || part.computeVertexNormals(), part));
  if (!list.length) return new THREE.BufferGeometry();
  let hasColor = list.some((part) => part.attributes.color), prepared = list.map((part) => {
    let geometry = (part.index, part);
    if (hasColor && !geometry.attributes.color) {
      let fill = new Float32Array(geometry.attributes.position.count * 3).fill(1);
      geometry.setAttribute("color", new THREE.BufferAttribute(fill, 3));
    }
    for (let key of Object.keys(geometry.attributes)) ["position", "normal", "uv", "color"].includes(key) || geometry.deleteAttribute(key);
    return geometry;
  }), allIndexed = prepared.every((part) => part.index), noneIndexed = prepared.every((part) => !part.index), compatible = allIndexed || noneIndexed ? prepared : prepared.map((part) => part.index ? part.toNonIndexed() : part);
  return mergeAll(compatible, false) || new THREE.BufferGeometry();
}
function shadowMesh(geometry, material, { cast: cast = true, recv: receive = true } = {}) {
  let mesh = new THREE.Mesh(geometry, material);
  return mesh.castShadow = cast, mesh.receiveShadow = receive, mesh;
}
var PROP_SPECS = { container20: [6.06, 2.59, 2.44, "paint_red", "metal"], container40: [12.19, 2.59, 2.44, "paint_blue", "metal"], container40hc: [12.19, 2.9, 2.44, "paint_green", "metal"], jersey_barrier: [3, 0.81, 0.6, "concrete", "concrete"], light_mast: [0.5, 14, 0.5, "steel_galv", "metal"], fence_panel: [3, 2.4, 0.08, "chainlink", "metal"], guard_booth: [2.6, 2.7, 2.2, "paint_white", "metal"], gate_arm: [5, 1.1, 0.3, "hazard_stripes", "metal"], bollard_mooring: [0.7, 0.6, 0.7, "steel_dark", "metal"], bollard_post: [0.17, 1, 0.17, "paint_yellow", "metal"], relay_node: [1.2, 2.4, 0.8, "paint_grey", "metal"], shelf_rack: [2.7, 4.2, 1.1, "paint_orange", "metal"], stairs_metal: [3, 2.6, 1, "diamond_plate", "metal"], catwalk: [3, 1.1, 1.2, "diamond_plate", "metal"], reefer_unit: [0.5, 2.3, 2.3, "paint_white", "metal"], barrel: [0.6, 0.9, 0.6, "paint_blue", "metal"], pallet: [1.2, 0.144, 1, "wood_pallet", "wood"], pallet_stack: [1.2, 1.15, 1, "wood_pallet", "wood"], crate_wood: [1.1, 1, 0.9, "wood_pallet", "wood"], crate_stack: [1.2, 1.9, 1, "wood_pallet", "wood"], ibc_tote: [1.2, 1.16, 1, "plastic_grey", "metal"], forklift: [3.4, 2.2, 1.25, "paint_yellow", "metal"], cable_reel: [1.3, 1.3, 0.8, "wood_dark", "wood"], tire_stack: [0.8, 1, 0.8, "tire", "rubber"], dumpster: [1.9, 1.35, 1.1, "paint_green", "metal"], generator: [2.2, 1.4, 1, "paint_yellow", "metal"], jerry_can: [0.35, 0.47, 0.17, "paint_green", "metal"], traffic_cone: [0.36, 0.7, 0.36, "plastic_red", "rubber"], gas_cylinders: [0.9, 1.6, 0.5, "steel_dark", "metal"], tarp_cargo: [2.4, 1.5, 1.4, "tarp", "dirt"], sandbags: [2, 0.9, 0.6, "tarp", "dirt"], toolbox_cart: [0.9, 0.95, 0.5, "plastic_red", "metal"], floodlight_stand: [1, 2.2, 1, "paint_yellow", "metal"], cardboard_boxes: [1, 0.8, 0.8, "cardboard", "wood"], pipe_stack: [6, 0.9, 1.2, "steel_rust", "metal"], sign_post: [0.6, 2.4, 0.08, "paint_white", "metal"] }, propBuilders = {};
function registerProp(name, builder) {
  propBuilders[name] = builder;
}
function createPropFactory(context) {
  return { names: () => Object.keys(PROP_SPECS), has: (name) => !!PROP_SPECS[name], build(name, options = {}) {
    if (propBuilders[name]) try {
      let built = propBuilders[name](context, options);
      if (built) return built.userData.prop = name, built;
    } catch (built) {
      console.error(`[props] builder "${name}" threw`, built);
    }
    let spec = PROP_SPECS[name] || [1, 1, 1, "concrete", "concrete"];
    PROP_SPECS[name] || console.warn(`[props] unknown prop "${name}"`);
    let group = new THREE.Group();
    return group.add(shadowMesh(boxGeometry(spec[0], spec[1], spec[2], "bottom"), context.mats.get(spec[3]))), group.userData.colliders = [{ min: [-spec[0] / 2, 0, -spec[2] / 2], max: [spec[0] / 2, spec[1], spec[2] / 2], surface: spec[4] }], group.userData.size = [spec[0], spec[1], spec[2]], group.userData.prop = name, group;
  } };
}
function seededRandom(seed) {
  let state = (seed | 0) * 2654435761 | 0;
  return () => {
    state = state + 1831565813 | 0;
    let value = Math.imul(state ^ state >>> 15, 1 | state);
    return value = value + Math.imul(value ^ value >>> 7, 61 | value) ^ value, ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}
function hash2(x, y) {
  let value = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return value - Math.floor(value);
}
function valueNoise2(x, y) {
  let cellX = Math.floor(x), cellY = Math.floor(y), fx = x - cellX, fy = y - cellY, ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy), v00 = hash2(cellX, cellY), v10 = hash2(cellX + 1, cellY), v01 = hash2(cellX, cellY + 1), v11 = hash2(cellX + 1, cellY + 1);
  return v00 + (v10 - v00) * ux + (v01 - v00) * uy + (v00 - v10 - v01 + v11) * ux * uy;
}
var clamp01 = (value) => Math.max(0, Math.min(1, value)), smoothStep = (value, edge1, x) => {
  let ratio = clamp01((x - value) / (edge1 - value));
  return ratio * ratio * (3 - 2 * ratio);
}, mixColor = (from, to, amount) => [from[0] + (to[0] - from[0]) * amount, from[1] + (to[1] - from[1]) * amount, from[2] + (to[2] - from[2]) * amount];
function bevelBox(width, height, depth, bevel = 0.01, anchor = "center") {
  bevel = Math.max(5e-4, Math.min(bevel, width / 2 - 1e-4, height / 2 - 1e-4, depth / 2 - 1e-4));
  let halfW = width / 2, halfH = height / 2, halfD = depth / 2, positions = new Float32Array(72), normals = new Float32Array(72), uvs = new Float32Array(48), vertexIndex = (sx, sy, sz, axis) => ((sx > 0 ? 1 : 0) + (sy > 0 ? 2 : 0) + (sz > 0 ? 4 : 0)) * 3 + axis;
  for (let sx of [-1, 1]) for (let sy of [-1, 1]) for (let sz of [-1, 1]) {
    let corners = [[sx * halfW, sy * (halfH - bevel), sz * (halfD - bevel)], [sx * (halfW - bevel), sy * halfH, sz * (halfD - bevel)], [sx * (halfW - bevel), sy * (halfH - bevel), sz * halfD]], faceNormals = [[sx, 0, 0], [0, sy, 0], [0, 0, sz]];
    for (let face = 0; face < 3; face++) {
      let slot = vertexIndex(sx, sy, sz, face);
      positions.set(corners[face], slot * 3), normals.set(faceNormals[face], slot * 3), face === 0 ? (uvs[slot * 2] = corners[face][2], uvs[slot * 2 + 1] = corners[face][1]) : face === 1 ? (uvs[slot * 2] = corners[face][0], uvs[slot * 2 + 1] = corners[face][2]) : (uvs[slot * 2] = corners[face][0], uvs[slot * 2 + 1] = corners[face][1]);
    }
  }
  let indices = [], addTriangle = (a, b, c) => {
    let d = positions[a * 3], ay = positions[a * 3 + 1], az = positions[a * 3 + 2], abx = positions[b * 3] - d, aby = positions[b * 3 + 1] - ay, abz = positions[b * 3 + 2] - az, acx = positions[c * 3] - d, acy = positions[c * 3 + 1] - ay, acz = positions[c * 3 + 2] - az, nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx, centerX = d + (abx + acx) / 3, centerY = ay + (aby + acy) / 3, centerZ = az + (abz + acz) / 3;
    nx * centerX + ny * centerY + nz * centerZ >= 0 ? indices.push(a, b, c) : indices.push(a, c, b);
  }, addQuad = (a, b, c, d) => {
    addTriangle(a, b, c), addTriangle(a, c, d);
  }, CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  for (let sx of [-1, 1]) addQuad(...CORNERS.map(([s1, s2]) => vertexIndex(sx, s1, s2, 0))), addQuad(...CORNERS.map(([s1, s2]) => vertexIndex(s1, sx, s2, 1))), addQuad(...CORNERS.map(([s1, s2]) => vertexIndex(s1, s2, sx, 2)));
  for (let sx of [-1, 1]) for (let s1 of [-1, 1]) addQuad(vertexIndex(-1, sx, s1, 1), vertexIndex(1, sx, s1, 1), vertexIndex(1, sx, s1, 2), vertexIndex(-1, sx, s1, 2)), addQuad(vertexIndex(sx, -1, s1, 0), vertexIndex(sx, 1, s1, 0), vertexIndex(sx, 1, s1, 2), vertexIndex(sx, -1, s1, 2)), addQuad(vertexIndex(sx, s1, -1, 0), vertexIndex(sx, s1, 1, 0), vertexIndex(sx, s1, 1, 1), vertexIndex(sx, s1, -1, 1));
  for (let sx of [-1, 1]) for (let s1 of [-1, 1]) for (let s2 of [-1, 1]) addTriangle(vertexIndex(sx, s1, s2, 0), vertexIndex(sx, s1, s2, 1), vertexIndex(sx, s1, s2, 2));
  let geometry = new THREE.BufferGeometry();
  return geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3)), geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3)), geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2)), geometry.setIndex(indices), anchor === "bottom" && geometry.translate(0, height / 2, 0), geometry;
}
function fixWinding(positions, uvs, start, end, center, inward) {
  let flux = 0;
  for (let offset = start; offset < end; offset += 9) {
    let abx = positions[offset + 3] - positions[offset], aby = positions[offset + 4] - positions[offset + 1], abz = positions[offset + 5] - positions[offset + 2], acx = positions[offset + 6] - positions[offset], acy = positions[offset + 7] - positions[offset + 1], acz = positions[offset + 8] - positions[offset + 2], nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx;
    flux += nx * ((positions[offset] + positions[offset + 3] + positions[offset + 6]) / 3 - center[0]) + ny * ((positions[offset + 1] + positions[offset + 4] + positions[offset + 7]) / 3 - center[1]) + nz * ((positions[offset + 2] + positions[offset + 5] + positions[offset + 8]) / 3 - center[2]);
  }
  if (flux < 0 != !!inward) for (let offset = start; offset < end; offset += 9) {
    for (let axis = 0; axis < 3; axis++) {
      let temp = positions[offset + 3 + axis];
      positions[offset + 3 + axis] = positions[offset + 6 + axis], positions[offset + 6 + axis] = temp;
    }
    let uvStart = offset / 3 * 2;
    for (let aby = 0; aby < 2; aby++) {
      let abz = uvs[uvStart + 2 + aby];
      uvs[uvStart + 2 + aby] = uvs[uvStart + 4 + aby], uvs[uvStart + 4 + aby] = abz;
    }
  }
}
function loftProfile(profile, levels, mapPoint, { closed: closed = false, center: center = null, inward: inward = false, caps: caps = false } = {}) {
  let positions = [], uvs = [], count = profile.length, segments = closed ? count : count - 1, arc = [0];
  for (let index = 0; index < segments; index++) {
    let from = profile[index], to = profile[(index + 1) % count];
    arc.push(arc[index] + Math.hypot(to[0] - from[0], to[1] - from[1]));
  }
  for (let level = 0; level < levels.length - 1; level++) {
    let lower = levels[level], upper = levels[level + 1];
    for (let segment = 0; segment < segments; segment++) {
      let p0 = profile[segment], p1 = profile[(segment + 1) % count], v00 = mapPoint(p0[0], p0[1], lower, level), v10 = mapPoint(p1[0], p1[1], lower, level), v11 = mapPoint(p1[0], p1[1], upper, level + 1), v01 = mapPoint(p0[0], p0[1], upper, level + 1);
      positions.push(...v00, ...v10, ...v11, ...v00, ...v11, ...v01), uvs.push(arc[segment], lower, arc[segment + 1], lower, arc[segment + 1], upper, arc[segment], lower, arc[segment + 1], upper, arc[segment], upper);
    }
  }
  let sideEnd = positions.length, centroid = null, getCenter = () => {
    if (center) return center;
    if (!centroid) {
      centroid = [0, 0, 0];
      for (let index = 0; index < sideEnd; index += 3) centroid[0] += positions[index], centroid[1] += positions[index + 1], centroid[2] += positions[index + 2];
      let scale = 3 / sideEnd;
      centroid[0] *= scale, centroid[1] *= scale, centroid[2] *= scale;
    }
    return centroid;
  };
  if (fixWinding(positions, uvs, 0, sideEnd, getCenter(), inward), caps && closed) {
    let sumX = 0, sumY = 0;
    for (let point of profile) sumX += point[0], sumY += point[1];
    sumX /= count, sumY /= count;
    for (let capLevel of [0, levels.length - 1]) {
      let capStart = positions.length, levelValue = levels[capLevel], middle = mapPoint(sumX, sumY, levelValue, capLevel);
      for (let index = 0; index < count; index++) {
        let p0 = profile[index], p1 = profile[(index + 1) % count];
        positions.push(...middle, ...mapPoint(p0[0], p0[1], levelValue, capLevel), ...mapPoint(p1[0], p1[1], levelValue, capLevel)), uvs.push(sumX, sumY, p0[0], p0[1], p1[0], p1[1]);
      }
      fixWinding(positions, uvs, capStart, positions.length, getCenter(), inward);
    }
  }
  let geometry = new THREE.BufferGeometry();
  return geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(positions), 3)), geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(uvs), 2)), geometry.computeVertexNormals(), geometry;
}
function corrugationDepth(position, period, depth, flat, slope) {
  let phase = position % period;
  phase < 0 && (phase += period);
  let low = period - flat - 2 * slope;
  return phase <= flat ? 0 : phase < flat + slope ? -depth * (phase - flat) / slope : phase <= flat + slope + low ? -depth : -depth * (1 - (phase - flat - slope - low) / slope);
}
function corrugationProfile(start, end, period, depth, flat, slope, origin = start) {
  let low = period - flat - 2 * slope, knees = [0, flat, flat + slope, flat + slope + low], samples = [start], first = Math.floor((start - origin) / period) - 1, last = Math.ceil((end - origin) / period) + 1;
  for (let cycle = first; cycle <= last; cycle++) for (let knee of knees) {
    let position = origin + cycle * period + knee;
    position > start + 1e-4 && position < end - 1e-4 && samples.push(position);
  }
  return samples.push(end), samples.map((cycle) => [cycle, corrugationDepth(cycle - origin, period, depth, flat, slope)]);
}
function roundedPlate(width, height, segments = 5) {
  let outline = [], radius = Math.min(width, height) / 2, halfW = width / 2 - radius, halfH = height / 2 - radius;
  for (let corner = 0; corner < 4; corner++) for (let step = 0; step <= segments; step++) {
    let angle = (corner + step / segments) * Math.PI / 2;
    outline.push([Math.cos(angle) * radius + (corner === 0 || corner === 3 ? halfW : -halfW), Math.sin(angle) * radius + (corner < 2 ? halfH : -halfH)]);
  }
  let positions = [], uvs = [];
  for (let corner = 0; corner < outline.length; corner++) {
    let current = outline[corner], next = outline[(corner + 1) % outline.length];
    positions.push(0, 0, 0, current[0], current[1], 0, next[0], next[1], 0), uvs.push(0.5, 0.5, current[0] / width + 0.5, current[1] / height + 0.5, next[0] / width + 0.5, next[1] / height + 0.5);
  }
  let geometry = new THREE.BufferGeometry();
  return geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(positions), 3)), geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(uvs), 2)), geometry.computeVertexNormals(), geometry;
}
function planeGeometry(width, height) {
  return new THREE.PlaneGeometry(width, height);
}
function tiledPlane(width, height) {
  let geometry = new THREE.PlaneGeometry(width, height), uvs = geometry.attributes.uv;
  for (let index = 0; index < uvs.count; index++) uvs.setXY(index, uvs.getX(index) * width, uvs.getY(index) * height);
  return geometry;
}
function facetGeometry(geometry) {
  let flat = geometry.index ? geometry.toNonIndexed() : geometry;
  return flat.computeVertexNormals(), flat;
}
function sphereGeometry(radius, widthSegments = 10, heightSegments = 6, phiLength = Math.PI * 2, thetaStart = 0, thetaLength = Math.PI) {
  return new THREE.SphereGeometry(radius, widthSegments, heightSegments, 0, phiLength, thetaStart, thetaLength);
}
function latheGeometry(points, segments = 16) {
  return new THREE.LatheGeometry(points.map((point) => new THREE.Vector2(point[0], point[1])), segments);
}
var tmpEuler = new THREE.Euler(), tmpQuat = new THREE.Quaternion(), tmpMatrix = new THREE.Matrix4(), tmpPosition = new THREE.Vector3(), UNIT_SCALE = new THREE.Vector3(1, 1, 1);
function place(geometry, x = 0, y = 0, z = 0, rotation = null) {
  return rotation ? (tmpEuler.set(rotation[0], rotation[1], rotation[2]), tmpQuat.setFromEuler(tmpEuler)) : tmpQuat.identity(), tmpPosition.set(x, y, z), tmpMatrix.compose(tmpPosition, tmpQuat, UNIT_SCALE), geometry.applyMatrix4(tmpMatrix), geometry;
}
function poseMatrix(x = 0, y = 0, z = 0, rotation = null) {
  return rotation ? (tmpEuler.set(rotation[0], rotation[1], rotation[2]), tmpQuat.setFromEuler(tmpEuler)) : tmpQuat.identity(), tmpPosition.set(x, y, z), new THREE.Matrix4().compose(tmpPosition, tmpQuat, UNIT_SCALE);
}
var PropBuilder = class {
  constructor(context) {
    this.G = context, this.buckets = /* @__PURE__ */ new Map(), this.stack = [], this.m = null, this.defCol = /* @__PURE__ */ new Map();
  }
  M(name, options) {
    return this.G.mats.get(name, options);
  }
  push(name) {
    return this.stack.push(this.m), this.m = this.m ? this.m.clone().multiply(name) : name.clone(), this;
  }
  pop() {
    return this.m = this.stack.pop(), this;
  }
  add(material, geometry, color, noShadow) {
    this.m && geometry.applyMatrix4(this.m);
    let vertexColor = color || this.defCol.get(material);
    vertexColor && paintVertices(geometry, vertexColor);
    let bucket = this.buckets.get(material);
    return bucket || (bucket = { mat: material, geos: [], cast: !noShadow }, this.buckets.set(material, bucket)), bucket.geos.push(geometry), geometry;
  }
  box(material, width, height, depth, x, y, z, options = {}) {
    return this.add(material, place(options.r === 0 ? boxGeometry(width, height, depth) : bevelBox(width, height, depth, options.r || Math.min(0.012, Math.min(width, height, depth) * 0.25)), x, y, z, options.rot), options.col);
  }
  cyl(material, radiusTop, radiusBottom, height, x, y, z, options = {}) {
    let geometry = cylinderGeometry(radiusTop, radiusBottom, height, options.seg || 12, !!options.open);
    return options.flat && (geometry = facetGeometry(geometry)), this.add(material, place(geometry, x, y, z, options.rot), options.col);
  }
  tube(material, points, radius, options = {}) {
    return this.add(material, tubeGeometry(points, radius, options.seg || 6, false, options.tension === void 0 ? 0.5 : options.tension), options.col);
  }
  bar(material, from, to, radius, options = {}) {
    let direction = new THREE.Vector3(to[0] - from[0], to[1] - from[1], to[2] - from[2]), length = direction.length(), geometry = cylinderGeometry(options.r2 === void 0 ? radius : options.r2, radius, length, options.seg || 6, !options.caps), rotation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
    return geometry.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2), rotation, UNIT_SCALE)), this.add(material, geometry, options.col);
  }
  beam(material, from, to, width, depth, options = {}) {
    let direction = new THREE.Vector3(to[0] - from[0], to[1] - from[1], to[2] - from[2]), length = direction.length(), geometry = options.r === 0 ? boxGeometry(width, length, depth) : bevelBox(width, length, depth, options.r || Math.min(width, depth) * 0.2), rotation = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
    return options.twist && rotation.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), options.twist)), geometry.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2), rotation, UNIT_SCALE)), this.add(material, geometry, options.col);
  }
  decal(decal, height, x, y, z, rotation, width) {
    return this.add(decal.material, place(planeGeometry(width || height * decal.aspect, height), x, y, z, rotation), null, true);
  }
  parts() {
    let list = [];
    for (let bucket of this.buckets.values()) list.push({ mat: bucket.mat, geo: mergeParts(bucket.geos), cast: bucket.cast });
    return list;
  }
  group(overrides) {
    return meshesFromParts(this.parts(), overrides);
  }
};
function meshesFromParts(parts, overrides) {
  let group = new THREE.Group();
  for (let part of parts) {
    let mesh = new THREE.Mesh(part.geo, overrides && overrides.get(part.mat) || part.mat);
    mesh.castShadow = part.cast, mesh.receiveShadow = true, group.add(mesh);
  }
  return group;
}
function finishProp(object, name, size, colliders) {
  return object.userData.size = size, object.userData.colliders = colliders, object.name = name, object;
}
var markingCache = /* @__PURE__ */ new WeakMap();
function labelMaterial(context, text, style) {
  let cache = markingCache.get(context.mats);
  cache || (cache = /* @__PURE__ */ new Map(), markingCache.set(context.mats, cache));
  let key = "L|" + text + "|" + JSON.stringify(style || {});
  if (!cache.has(key)) {
    let label;
    try {
      label = context.mats.label(text, style || {});
    } catch {
      label = null;
    }
    cache.set(key, label && label.material ? label : { material: context.mats.get("paint_white"), aspect: Math.max(1, text.length * 0.6) });
  }
  return cache.get(key);
}
function decalMaterial(context, name) {
  let cache = markingCache.get(context.mats);
  cache || (cache = /* @__PURE__ */ new Map(), markingCache.set(context.mats, cache));
  let key = "D|" + name;
  if (!cache.has(key)) {
    let decal;
    try {
      decal = context.mats.decal(name);
    } catch {
      decal = null;
    }
    cache.set(key, decal && decal.material ? decal : { material: context.mats.get("paint_white"), aspect: 1 });
  }
  return cache.get(key);
}
var CONTAINER_WIDTH = 2.438, CONTAINER_DATA = { container20: { type: "22G1", gross: "30,480", tare: "2,230", net: "28,250", cu: "33.2", def: "red" }, container40: { type: "42G1", gross: "32,500", tare: "3,750", net: "28,750", cu: "67.7", def: "blue" }, container40hc: { type: "45G1", gross: "32,500", tare: "3,940", net: "28,560", cu: "76.3", def: "green" } }, CONTAINER_IDS = ["SLTU 482915 7", "HBMU 307144 2", "NRDU 665201 9", "OKTU 119873 4", "VSLU 850362 1", "TQLU 274590 6"], LOGO_KEYS = ["logo_a", "logo_b", "logo_c", "logo_d"], CONTAINER_COLORS = ["red", "blue", "green", "yellow", "orange", "white", "grey", "teal"], BODY_PAINT = { body: true }, CONTAINER_VARIANTS = 6, containerCache = /* @__PURE__ */ new Map(), CORNER_LENGTH = 0.178, CORNER_HEIGHT = 0.118, CORNER_WIDTH = 0.162, SIDE_CORRUGATION = { P: 0.278, d: 0.036, fo: 0.072, sl: 0.068 }, ROOF_CORRUGATION = { P: 0.209, d: 0.02, fo: 0.09, sl: 0.03 }, END_CORRUGATION = { P: 0.25, d: 0.042, fo: 0.07, sl: 0.06 };
function buildContainerShell(context, type, variant, doorOpen, wear) {
  let length = PROP_SPECS[type][0], height = PROP_SPECS[type][1], data = CONTAINER_DATA[type], random = seededRandom(1e3 + variant * 77 + type.length * 13), builder = new PropBuilder(context), galvanized = builder.M("steel_galv"), wood = builder.M("wood_pallet"), halfW = CONTAINER_WIDTH / 2, halfL = length / 2, sideInner = halfW - 0.012, backX = -halfL + 0.085, doorX = halfL - 0.135, floorY = 0.167, topY = height - 0.06, dents = [], dentCount = Math.round((1 + random() * 2.4) * (0.4 + wear)), DOOR_ZONES = [[-halfL * 0.75, -halfL * 0.05], [halfL - 2.2, halfL]];
  for (let index = 0; index < dentCount; index++) {
    let side = random() < 0.5 ? 1 : -1, along = 0, tries = 0;
    do
      along = (random() * 2 - 1) * (halfL - 0.9), tries++;
    while (tries < 8 && DOOR_ZONES.some((zone) => along > zone[0] - 0.4 && along < zone[1] + 0.4 && random() < 0.9));
    dents.push({ side: side, x: side * along, y: 0.45 + random() * 1.3, r: 0.22 + random() * 0.3, depth: 0.025 + random() * 0.04 });
  }
  let rustStreaks = [], streakCount = Math.round(length / 2.2 * (0.5 + wear) * (0.6 + random()));
  for (let index = 0; index < streakCount * 2; index++) rustStreaks.push({ side: index % 2 ? 1 : -1, x: (random() * 2 - 1) * (halfL - 0.3), w: 0.05 + random() * 0.12, k: 0.4 + random() * 0.6 });
  let GRIME = [0.5, 0.44, 0.38], RUST_TINT = [0.62, 0.38, 0.24], noiseOffset = variant * 9.7, shade = (px, py, pz) => {
    let tone = 1 + (valueNoise2(px * 0.9 + noiseOffset, py * 1.7 + pz * 0.4) - 0.5) * 0.16 * (0.5 + wear);
    tone *= 0.94 + 0.06 * valueNoise2(px * 6.1 + pz * 3.3, py * 5 + noiseOffset);
    let color = [tone, tone, tone], grime = smoothStep(0.62, 0.02, py) * (0.45 + 0.5 * wear) * (0.75 + 0.5 * valueNoise2(px * 2.3 + pz, noiseOffset));
    return color = mixColor(color, [GRIME[0] * tone, GRIME[1] * tone, GRIME[2] * tone], Math.min(1, grime)), color;
  };
  builder.defCol.set(BODY_PAINT, shade);
  let pointAt = (px, py, side) => {
    let depth = 0;
    for (let dent of dents) if (dent.side === side) {
      let distance = Math.hypot(px - dent.x, (py - dent.y) * 0.9) / dent.r;
      if (distance < 1) {
        let falloff = 1 - distance * distance;
        depth += dent.depth * falloff * falloff;
      }
    }
    return depth;
  }, DARK = [0.035, 0.035, 0.04];
  for (let endX of [-1, 1]) for (let level of [0, 1]) for (let sideZ of [-1, 1]) {
    let cx = endX * (halfL - CORNER_LENGTH / 2), cy = level ? height - CORNER_HEIGHT / 2 : CORNER_HEIGHT / 2, cz = sideZ * (halfW - CORNER_WIDTH / 2);
    builder.box(BODY_PAINT, CORNER_LENGTH, CORNER_HEIGHT, CORNER_WIDTH, cx, cy, cz, { r: 0.012 }), builder.add(BODY_PAINT, place(roundedPlate(0.078, 0.052, 3), cx, cy, sideZ * (halfW + 12e-4), [0, sideZ > 0 ? 0 : Math.PI, 0]), DARK), builder.add(BODY_PAINT, place(roundedPlate(0.064, 0.05, 3), endX * (halfL + 12e-4), cy, cz, [0, endX * Math.PI / 2, 0]), DARK), level && builder.add(BODY_PAINT, place(roundedPlate(0.124, 0.064, 3), cx, height + 12e-4, cz, [-Math.PI / 2, 0, 0]), DARK);
  }
  for (let side of [-1, 1]) builder.box(BODY_PAINT, 0.085, height - 2 * CORNER_HEIGHT + 0.01, 0.15, -halfL + 0.0465, height / 2, side * (halfW - 0.079), { r: 0.014 }), builder.box(BODY_PAINT, 0.14, height - 2 * CORNER_HEIGHT + 0.01, 0.056, halfL - 0.074, height / 2, side * (halfW - 0.032), { r: 0.012 }), builder.box(BODY_PAINT, length - 0.2, 0.062, 0.062, -0.02, height - 0.031, side * (halfW - 0.035), { r: 8e-3 }), builder.box(BODY_PAINT, length - 0.2, 0.158, 0.05, -0.02, 0.012 + 0.079, side * (halfW - 0.029), { r: 8e-3 });
  if (builder.box(BODY_PAINT, 0.062, 0.062, CONTAINER_WIDTH - 0.2, -halfL + 0.035, height - 0.031, 0, { r: 8e-3 }), builder.box(BODY_PAINT, 0.05, 0.158, CONTAINER_WIDTH - 0.2, -halfL + 0.029, 0.091, 0, { r: 8e-3 }), builder.box(BODY_PAINT, 0.13, 0.12, CONTAINER_WIDTH - 0.12, halfL - 0.072, height - 0.06, 0, { r: 0.01 }), builder.box(BODY_PAINT, 0.13, 0.158, CONTAINER_WIDTH - 0.12, halfL - 0.072, 0.091, 0, { r: 0.01 }), builder.box(BODY_PAINT, 0.03, 0.012, CONTAINER_WIDTH - 0.4, halfL - 0.012, height - 0.125, 0, { r: 3e-3, rot: [0, 0, -0.5] }), type === "container20") for (let side of [-1, 1]) for (let offset of [-1.025, 1.025]) {
    builder.add(BODY_PAINT, place(planeGeometry(0.36, 0.112), offset, 0.075, side * (halfW - 35e-4), [0, side > 0 ? 0 : Math.PI, 0]), DARK), builder.box(BODY_PAINT, 0.46, 0.018, 0.012, offset, 0.142, side * (halfW - 2e-3), { r: 3e-3 });
    for (let end of [-1, 1]) builder.box(BODY_PAINT, 0.018, 0.13, 0.01, offset + end * 0.19, 0.078, side * (halfW - 3e-3), { r: 3e-3 });
  }
  let LEVELS = [floorY, 0.44, 1.25, height - 0.5, topY], samples = corrugationProfile(backX, doorX, SIDE_CORRUGATION.P, SIDE_CORRUGATION.d, SIDE_CORRUGATION.fo, SIDE_CORRUGATION.sl, backX + 0.02);
  for (let side of [-1, 1]) {
    let panel = loftProfile(samples, LEVELS, (px, py, pz) => [px, pz, side * (sideInner + py - pointAt(px, pz, side))], { center: [0, height / 2, 0] });
    panel.computeVertexNormals();
    let positions = panel.attributes.position, colors = new Float32Array(positions.count * 3);
    for (let index = 0; index < positions.count; index++) {
      let x = positions.getX(index), y = positions.getY(index), z = positions.getZ(index), color = shade(x, y, z), recess = sideInner - Math.abs(z), shadow = smoothStep(8e-3, 0.034, recess);
      color = [color[0] * (1 - 0.17 * shadow), color[1] * (1 - 0.18 * shadow), color[2] * (1 - 0.18 * shadow)];
      let rustBand = smoothStep(height - 0.75, topY, y);
      if (rustBand > 0) {
        for (let streak of rustStreaks) if (streak.side === side) {
          let across = Math.abs(x - streak.x) / streak.w;
          across < 1 && (color = mixColor(color, [color[0] * RUST_TINT[0], color[1] * RUST_TINT[1], color[2] * RUST_TINT[2]], rustBand * rustBand * streak.k * (1 - across * across) * (0.45 + 0.55 * wear)));
        }
      }
      let dent = pointAt(x, y, side);
      dent > 4e-3 && (color = mixColor(color, [color[0] * 0.66, color[1] * 0.46, color[2] * 0.36], Math.min(0.8, dent * 22))), colors[index * 3] = color[0], colors[index * 3 + 1] = color[1], colors[index * 3 + 2] = color[2];
    }
    panel.setAttribute("color", new THREE.BufferAttribute(colors, 3)), builder.buckets.get(BODY_PAINT).geos.push(panel);
  }
  for (let side of [-1, 1]) for (let end of length > 7 ? [-1, 1] : [1]) {
    let ventX = side * end * (halfL - 0.62), ventY = height - 0.165, ventZ = side * (sideInner - 4e-3);
    builder.box(BODY_PAINT, 0.24, 0.1, 0.03, ventX, ventY, ventZ, { r: 8e-3 });
    for (let slot = -1; slot <= 1; slot++) builder.add(BODY_PAINT, place(planeGeometry(0.18, 0.012), ventX, ventY + slot * 0.026, side * (sideInner + 0.0116), [0, side > 0 ? 0 : Math.PI, 0]), DARK);
  }
  {
    let samples = corrugationProfile(-halfW + 0.155, halfW - 0.155, END_CORRUGATION.P, END_CORRUGATION.d, END_CORRUGATION.fo, END_CORRUGATION.sl, -halfW + 0.155 + 0.03), panel = loftProfile(samples, [floorY, 1.25, topY], (px, py, pz) => [-(halfL - 0.014 + py), pz, px], { center: [0, height / 2, 0] }), faceX = -(halfL - 0.014);
    builder.add(BODY_PAINT, panel, (px, py, pz) => {
      let color = shade(px, py, pz), shadow = smoothStep(8e-3, 0.038, px - faceX);
      return [color[0] * (1 - 0.17 * shadow), color[1] * (1 - 0.18 * shadow), color[2] * (1 - 0.18 * shadow)];
    });
  }
  {
    let samples = corrugationProfile(-halfL + 0.07, halfL - 0.13, ROOF_CORRUGATION.P, ROOF_CORRUGATION.d, ROOF_CORRUGATION.fo, ROOF_CORRUGATION.sl, -halfL + 0.1), roofY = height - 8e-3, panel = loftProfile(samples, length > 7 ? [-(halfW - 0.066), halfW - 0.066] : [-(halfW - 0.066), 0, halfW - 0.066], (px, py, pz) => [px, roofY + py + (Math.abs(pz) < 0.01 ? 6e-3 : 0), pz], { center: [0, height / 2, 0] });
    builder.add(BODY_PAINT, panel, (px, py, pz) => {
      let tone = 0.78 + 0.3 * valueNoise2(px * 0.8 + noiseOffset, pz * 1.1), shadow = smoothStep(4e-3, 0.018, roofY - py);
      return [tone * (1 - 0.25 * shadow), tone * (1 - 0.3 * shadow) * 0.97, tone * (1 - 0.32 * shadow) * 0.94];
    });
  }
  let open = doorOpen > 0.03, floorTop = 0.172;
  if (open) {
    let shadeInside = (px, py, pz) => {
      let light = (0.16 + 0.62 * smoothStep(-halfL, halfL, px) * smoothStep(-halfL, halfL, px)) * (0.8 + 0.2 * smoothStep(0.2, 1.4, py));
      return [light, light, light];
    }, samples = corrugationProfile(backX, doorX, SIDE_CORRUGATION.P, SIDE_CORRUGATION.d, SIDE_CORRUGATION.fo, SIDE_CORRUGATION.sl, backX + 0.02);
    for (let side of [-1, 1]) builder.add(BODY_PAINT, loftProfile(samples, [floorTop, topY - 0.02], (px, py, pz) => [px, pz, side * (sideInner + py - 4e-3)], { center: [0, height / 2, 0], inward: true }), shadeInside);
    builder.add(BODY_PAINT, place(planeGeometry(doorX - backX, 2 * sideInner), (backX + doorX) / 2, topY - 0.03, 0, [Math.PI / 2, 0, 0]), shadeInside), builder.add(BODY_PAINT, place(planeGeometry(2 * sideInner, topY - floorTop), backX + 0.03, (floorTop + topY) / 2, 0, [0, Math.PI / 2, 0]), shadeInside);
    let floor = tiledPlane(doorX - backX + 0.1, 2 * sideInner - 0.02);
    builder.add(wood, place(floor, (backX + doorX) / 2 + 0.05, floorTop, 0, [-Math.PI / 2, 0, 0]), (px) => {
      let light = 0.3 + 0.6 * smoothStep(-halfL, halfL, px) ** 2;
      return [light, light * 0.97, light * 0.93];
    }), builder.box(galvanized, 0.05, 6e-3, 2 * sideInner - 0.1, halfL - 0.11, floorTop + 1e-3, 0, { r: 2e-3 });
  }
  let doorBottom = 0.175, doorTop = height - 0.124, doorHeight = doorTop - doorBottom, leafWidth = halfW - 0.058 - 4e-3, hingeX = halfL - 0.066, leafShade = (px, py, pz) => shade(px, py, pz), handles = [];
  for (let side of [1, -1]) {
    let angle = doorOpen * (side > 0 ? 1 : 0.88) * THREE.MathUtils.degToRad(side > 0 ? 112 : 100), hingeZ = side * (halfW - 0.058);
    builder.push(poseMatrix(hingeX, 0, hingeZ, [0, -side * angle, 0]));
    let toZ = (offset) => -side * offset, midY = (doorBottom + doorTop) / 2;
    builder.box(BODY_PAINT, 0.034, doorHeight, leafWidth - 6e-3, 0, midY, toZ(leafWidth / 2), { r: 8e-3, col: leafShade });
    let ribs = type === "container40hc" ? 7 : 6, ribStart = doorBottom + 0.085, ribEnd = doorTop - 0.085, pitch = (ribEnd - ribStart) / ribs, low = 0.019, high = 0.031, profile = [];
    for (let rib = 0; rib < ribs; rib++) {
      let y = ribStart + rib * pitch;
      profile.push([y, low], [y + 0.022, low], [y + 0.05, high], [y + pitch - 0.05, high], [y + pitch - 0.022, low]);
    }
    profile.push([ribEnd, low]), builder.add(BODY_PAINT, loftProfile(profile, [0.075, leafWidth - 0.085], (py, pz, along) => [pz, py, toZ(along)], { center: [-1, midY, toZ(leafWidth / 2)] }), (py, pz, along) => shade(py, pz, along));
    let ribY = (rib) => ribStart + (rib + 0.5) * pitch, DARK_STEEL = [0.05, 0.05, 0.05];
    builder.box(BODY_PAINT, 0.022, doorHeight + 0.012, 0.018, 4e-3, midY, toZ(leafWidth + 1e-3), { r: 0, col: DARK_STEEL }), builder.box(BODY_PAINT, 0.022, 0.016, leafWidth, 4e-3, doorTop + 4e-3, toZ(leafWidth / 2), { r: 0, col: DARK_STEEL }), builder.box(BODY_PAINT, 0.022, 0.016, leafWidth, 4e-3, doorBottom - 4e-3, toZ(leafWidth / 2), { r: 0, col: DARK_STEEL });
    let ribCount = type === "container40hc" ? 5 : 4;
    for (let rib = 0; rib < ribCount; rib++) {
      let ribHeight = doorBottom + 0.16 + rib * (doorHeight - 0.32) / (ribCount - 1);
      builder.box(BODY_PAINT, 0.012, 0.062, 0.15, 0.021, ribHeight, toZ(0.085), { r: 0 }), builder.cyl(galvanized, 0.013, 0.013, 0.086, 0.026, ribHeight, toZ(-2e-3), { seg: 6, open: true });
    }
    for (let rib of [0.31, 0.83]) {
      builder.cyl(galvanized, 0.0155, 0.0155, doorHeight + 0.2, 0.052, midY, toZ(rib), { seg: 7, open: true });
      for (let side of [-1, 1]) builder.add(galvanized, place(boxGeometry(0.03, 0.045, 0.085), 0.052 - 4e-3, midY + side * (doorHeight / 2 + 0.065), toZ(rib))), builder.box(BODY_PAINT, 0.03, 0.05, 0.075, 0.052 - 0.012, midY + side * (doorHeight / 2 - 0.035), toZ(rib), { r: 0 });
      for (let clampY of [doorBottom + doorHeight * 0.3, doorBottom + doorHeight * 0.72]) builder.box(BODY_PAINT, 0.026, 0.04, 0.07, 0.052 - 0.012, clampY, toZ(rib), { r: 0 });
      let handleY = 1.02 + (rib > 0.5 ? 0 : 0.13), swing = rib > 0.5 ? -1 : 1;
      builder.box(galvanized, 0.02, 0.05, 0.05, 0.052 + 8e-3, handleY, toZ(rib), { r: 0 }), builder.box(galvanized, 0.011, 0.032, 0.36, 0.052 + 0.016, handleY, toZ(rib + swing * 0.19), { r: 4e-3 }), builder.box(BODY_PAINT, 0.03, 0.07, 0.05, 0.052 - 8e-3, handleY, toZ(rib + swing * 0.33), { r: 0 }), builder.box(galvanized, 0.012, 0.085, 0.012, 0.052 + 0.012, handleY + 5e-3, toZ(rib + swing * 0.33), { r: 0 });
    }
    let faceX = 0.031 + 25e-4, faceTurn = [0, Math.PI / 2, 0], addMarking = (rod, ribHeight, handleY, swing, side) => {
      let width = ribHeight * rod.aspect;
      side && width > side && (ribHeight *= side / width, width = side), builder.add(rod.material, place(planeGeometry(width, ribHeight), faceX, handleY, toZ(swing), faceTurn), null, true);
    };
    if (side < 0) {
      addMarking(labelMaterial(context, CONTAINER_IDS[variant % CONTAINER_IDS.length], { color: "white", font: "stencil", distress: 0.3 }), 0.115, ribY(ribs - 1), leafWidth / 2, leafWidth - 0.24), addMarking(labelMaterial(context, data.type, { color: "white", font: "stencil", distress: 0.3 }), 0.1, ribY(ribs - 2), leafWidth / 2 + 0.2, 0.4);
      let style = { color: "white", font: "sans", distress: 0.2 };
      addMarking(labelMaterial(context, "MAX GROSS " + data.gross + " KG", style), 0.052, ribY(ribs - 3) + 0.062, leafWidth / 2 - 0.01, 0.44), addMarking(labelMaterial(context, "TARE " + data.tare + " KG   NET " + data.net + " KG", style), 0.045, ribY(ribs - 3), leafWidth / 2 - 0.01, 0.44), addMarking(labelMaterial(context, "CU.CAP. " + data.cu + " CU.M", style), 0.045, ribY(ribs - 3) - 0.062, leafWidth / 2 - 0.01, 0.44);
    } else addMarking(decalMaterial(context, LOGO_KEYS[variant % 4]), 0.2, ribY(ribs - 1), leafWidth / 2, leafWidth - 0.36), addMarking(decalMaterial(context, "csc_plate"), 0.17, ribY(1), leafWidth / 2 + 0.05, 0.36), type === "container40hc" && addMarking(decalMaterial(context, "caution_stripes"), 0.1, doorTop - 0.04, leafWidth / 2, leafWidth - 0.1);
    if (builder.pop(), open) for (let panel = 0; panel < 3; panel++) {
      let from = leafWidth * panel / 3, to = leafWidth * (panel + 1) / 3, start = [hingeX + Math.sin(angle) * from, hingeZ - side * Math.cos(angle) * from], end = [hingeX + Math.sin(angle) * to, hingeZ - side * Math.cos(angle) * to];
      handles.push({ min: [Math.min(start[0], end[0]) - 0.03, doorBottom, Math.min(start[1], end[1]) - 0.03], max: [Math.max(start[0], end[0]) + 0.03, doorTop, Math.max(start[1], end[1]) + 0.03], surface: "metal" });
    }
  }
  for (let side of [1, -1]) for (let rod of [0.31, 0.83]) for (let end of [-1, 1]) {
    let z = side * (halfW - 0.058) - side * rod;
    builder.add(BODY_PAINT, place(boxGeometry(0.035, 0.05, 0.11), halfL - 0.03, end > 0 ? height - 0.07 : 0.115, z));
  }
  let addSideMarking = (label, side, x, y, B, maxWidth) => {
    let width = B * label.aspect;
    maxWidth && width > maxWidth && (B *= maxWidth / width, width = maxWidth);
    let left = x - width / 2, right = x + width / 2, alongFrom = side > 0 ? left : -right, alongTo = side > 0 ? right : -left, samples = corrugationProfile(Math.max(backX, alongFrom), Math.min(doorX, alongTo), SIDE_CORRUGATION.P, SIDE_CORRUGATION.d, SIDE_CORRUGATION.fo, SIDE_CORRUGATION.sl, backX + 0.02), bottom = y - B / 2, top = y + B / 2, patch = loftProfile(samples, [bottom, top], (px, py, pz) => [px, pz, side * (sideInner + py + 3e-3 - pointAt(px, pz, side))], { center: [0, height / 2, 0] }), positions = patch.attributes.position, uvs = patch.attributes.uv;
    for (let index = 0; index < positions.count; index++) {
      let ratio = (positions.getX(index) - alongFrom) / (alongTo - alongFrom);
      uvs.setXY(index, side > 0 ? ratio : 1 - ratio, (positions.getY(index) - bottom) / B);
    }
    return builder.add(label.material, patch, null, true), width;
  }, idLabel = labelMaterial(context, CONTAINER_IDS[variant % CONTAINER_IDS.length], { color: "white", font: "stencil", distress: 0.3 }), typeLabel = labelMaterial(context, data.type, { color: "white", font: "stencil", distress: 0.3 }), logo = decalMaterial(context, LOGO_KEYS[variant % 4]);
  for (let side of [-1, 1]) {
    let maxHeight = Math.min(height * 0.4, 1.05), width = Math.min(maxHeight * logo.aspect, type === "container20" ? 2.2 : 3.4);
    addSideMarking(logo, side, type === "container20" ? -0.75 : -halfL * 0.42, height * 0.52, width / logo.aspect, width);
    let idWidth = Math.min(0.14 * idLabel.aspect, 1.9);
    addSideMarking(idLabel, side, halfL - 0.3 - idWidth / 2, height - 0.32, 0.14, 1.9);
    let typeWidth = Math.min(0.11 * typeLabel.aspect, 0.6);
    addSideMarking(typeLabel, side, halfL - 0.3 - typeWidth / 2, height - 0.52, 0.11, 0.6);
    let streaks = Math.round((1 + random() * 2) * (0.4 + wear) * (length > 7 ? 1.6 : 1));
    for (let index = 0; index < streaks; index++) {
      let streak = decalMaterial(context, random() < 0.6 ? "rust_run" : "grime_streak"), height = 0.5 + random() * 0.7, streakWidth = Math.min(0.5, Math.max(0.16, height * streak.aspect));
      addSideMarking({ material: streak.material, aspect: streakWidth / height }, side, (random() * 2 - 1) * (halfL - 0.6), topY - height / 2 - 5e-3, height);
    }
  }
  return open ? handles.push({ min: [-halfL, 0, -halfW], max: [halfL, floorTop, halfW], surface: "wood" }, { min: [-halfL, height - 0.09, -halfW], max: [halfL, height, halfW], surface: "metal" }, { min: [-halfL, 0, -halfW], max: [halfL, height, -halfW + 0.07], surface: "metal" }, { min: [-halfL, 0, halfW - 0.07], max: [halfL, height, halfW], surface: "metal" }, { min: [-halfL, 0, -halfW], max: [-halfL + 0.07, height, halfW], surface: "metal" }) : handles.push({ min: [-halfL, 0, -halfW], max: [halfL, height, halfW], surface: "metal" }), { parts: builder.parts(), colliders: handles };
}
function buildContainer(context, type, options = {}) {
  let data = CONTAINER_DATA[type], seed = options.seed === void 0 ? 0 : Math.abs(Math.floor(options.seed)), variant = seed % CONTAINER_VARIANTS, doors = Math.round(THREE.MathUtils.clamp(options.doors || 0, 0, 1) * 10) / 10, wear = Math.round(THREE.MathUtils.clamp(options.wear === void 0 ? 0.5 : options.wear, 0, 1) * 2) / 2, key = type + "|" + variant + "|" + doors + "|" + wear, cache = containerCache.get(context.mats);
  cache || (cache = /* @__PURE__ */ new Map(), containerCache.set(context.mats, cache)), cache.has(key) || cache.set(key, buildContainerShell(context, type, variant, doors, wear));
  let shell = cache.get(key), color = options.color;
  CONTAINER_COLORS.includes(color) || (color = options.seed === void 0 ? data.def : CONTAINER_COLORS[(seed * 7 + 3) % CONTAINER_COLORS.length]);
  let group = meshesFromParts(shell.parts, /* @__PURE__ */ new Map([[BODY_PAINT, context.mats.get("paint_" + color, { vertexColors: true })]])), spec = PROP_SPECS[type];
  return group.userData.color = color, group.userData.doors = doors, finishProp(group, type, [spec[0], spec[1], spec[2]], shell.colliders.map((collider) => ({ min: collider.min.slice(), max: collider.max.slice(), surface: collider.surface })));
}
var specSize = (key) => PROP_SPECS[key].slice(0, 3), PI = Math.PI;
function buildJerseyBarrier(context, options = {}) {
  let builder = new PropBuilder(context), seed = options.seed | 0, random = seededRandom(seed + 11), offset = seed * 3.7, concrete = builder.M("concrete", { vertexColors: true }), outline = [[-0.3, 0], [0.3, 0], [0.3, 0.076], [0.127, 0.33], [0.1, 0.57], [0.077, 0.79], [0.06, 0.81], [-0.06, 0.81], [-0.077, 0.79], [-0.1, 0.57], [-0.127, 0.33], [-0.3, 0.076]], levels = [-1.5, -1.47];
  for (let x = -1.25; x <= 1.26; x += 0.25) levels.push(x);
  levels.push(1.47, 1.5);
  let chips = [];
  for (let index = 0; index < 7; index++) chips.push([(random() * 2 - 1) * 1.5, random() * 0.8, 0.08 + random() * 0.14, random() < 0.5 ? 1 : -1]);
  let shell = loftProfile(outline, levels, (x, py, pz) => {
    let flare = Math.abs(pz) > 1.49 ? 1 : 0;
    return [pz, py - flare * 0.022 * (py / 0.81), x * (1 - flare * 0.09)];
  }, { closed: true, caps: true });
  builder.add(concrete, shell, (px, vy, vz) => {
    let tone = 0.86 + 0.2 * valueNoise2(px * 1.3 + offset, vy * 3 + vz * 2) + 0.08 * valueNoise2(px * 7, vy * 9 + offset), color = [tone, tone * 0.99, tone * 0.97];
    color = mixColor(color, [tone * 0.5, tone * 0.48, tone * 0.44], smoothStep(0.3, 0, vy) * 0.8);
    let patch = smoothStep(0.55, 0.8, valueNoise2(px * 4.5 + offset, 3.3)) * smoothStep(0.25, 0.8, vy);
    color = mixColor(color, [tone * 0.62, tone * 0.6, tone * 0.56], patch * 0.6);
    let band = smoothStep(0.6, 0.85, valueNoise2(px * 2.1 + offset * 2, vz * 3)) * smoothStep(0.2, 0.33, vy) * smoothStep(0.62, 0.4, vy);
    color = mixColor(color, [0.22, 0.22, 0.22], band * 0.65);
    for (let chip of chips) if (Math.sign(vz || 1) === chip[3]) {
      let distance = Math.hypot(px - chip[0], vy - chip[1]) / chip[2];
      distance < 1 && (color = mixColor(color, [1.12, 1.1, 1.05], (1 - distance) * 0.7));
    }
    return Math.abs(px) > 1.4 && (color = mixColor(color, [1.08, 1.06, 1.02], 0.4 * valueNoise2(vy * 9, vz * 9 + offset))), color;
  });
  let DARK = [0.05, 0.05, 0.05];
  for (let side of [-1, 1]) for (let x of [-0.85, 0.85]) builder.add(concrete, place(planeGeometry(0.3, 0.058), x, 0.03, side * 0.3008, [0, side > 0 ? 0 : PI, 0]), DARK), builder.box(concrete, 0.34, 0.012, 0.012, x, 0.064, side * 0.3, { r: 3e-3, col: [0.7, 0.7, 0.68] });
  for (let x of [-0.9, 0.9]) builder.tube(builder.M("steel_rust"), [[x - 0.05, 0.8, 0], [x - 0.04, 0.85, 0], [x + 0.04, 0.85, 0], [x + 0.05, 0.8, 0]], 8e-3, { seg: 5 });
  if (options.stripe) {
    let side = builder.M("hazard_stripes");
    builder.add(side, place(tiledPlane(2.9, 0.118), 0, 0.8125, 0, [-PI / 2, 0, 0]));
    for (let sideSign of [-1, 1]) builder.add(side, place(tiledPlane(2.9, 0.2), 0, 0.68, sideSign * 0.0905, [sideSign > 0 ? -0.108 : 0.108, sideSign > 0 ? 0 : PI, 0]));
  }
  return finishProp(builder.group(), "jersey_barrier", specSize("jersey_barrier"), [{ min: [-1.5, 0, -0.3], max: [1.5, 0.33, 0.3], surface: "concrete" }, { min: [-1.5, 0.33, -0.13], max: [1.5, 0.81, 0.13], surface: "concrete" }]);
}
function addFloodHead(builder, bracket, housing, lens, x, y, z, yaw, tilt) {
  builder.push(poseMatrix(x, y, z, [0, yaw, 0])), builder.push(poseMatrix(0, 0, 0, [0, 0, tilt])), builder.box(housing, 0.1, 0.34, 0.46, 0.09, 0, 0, { r: 0.014 }), builder.add(lens, place(planeGeometry(0.4, 0.28), 0.1415, 0, 0, [0, PI / 2, 0]), null, true), builder.box(housing, 0.012, 0.018, 0.47, 0.146, 0.156, 0, { r: 0 }), builder.box(housing, 0.012, 0.018, 0.47, 0.146, -0.156, 0, { r: 0 }), builder.box(housing, 0.012, 0.33, 0.018, 0.146, 0, 0.222, { r: 0 }), builder.box(housing, 0.012, 0.33, 0.018, 0.146, 0, -0.222, { r: 0 }), builder.box(housing, 0.09, 8e-3, 0.48, 0.17, 0.175, 0, { r: 0, rot: [0, 0, -0.12] });
  for (let index = -3; index <= 3; index++) builder.add(housing, place(boxGeometry(0.045, 0.3, 8e-3), 0.02, 0, index * 0.062));
  builder.pop(), builder.box(bracket, 0.03, 0.05, 0.56, 0.02, -0.02, 0, { r: 4e-3 });
  for (let index of [-1, 1]) builder.box(bracket, 0.1, 0.05, 0.012, 0.05, -0.02, index * 0.275, { r: 0, rot: [0, 0, tilt * 0.5] });
  builder.pop();
}
function buildLightMast(context, options = {}) {
  let builder = new PropBuilder(context), galvanized = builder.M("steel_galv"), concrete = builder.M("concrete", { vertexColors: true }), darkSteel = builder.M("steel_dark"), lampGlow = context.mats.emissive(16769981, options.on === false ? 0.02 : 8);
  builder.box(concrete, 0.8, 0.32, 0.8, 0, 0.16, 0, { r: 0.03, col: (px, py, pz) => {
    let tone = 0.62 + 0.36 * smoothStep(0, 0.3, py) + 0.1 * valueNoise2(px * 5, pz * 5);
    return [tone, tone, tone * 0.97];
  } }), builder.box(galvanized, 0.5, 0.03, 0.5, 0, 0.335, 0, { r: 6e-3 });
  for (let index = 0; index < 8; index++) {
    let angle = (index + 0.5) * PI / 4, cx = Math.cos(angle) * 0.215, cz = Math.sin(angle) * 0.215;
    builder.cyl(galvanized, 0.014, 0.014, 0.1, cx, 0.38, cz, { seg: 6 }), builder.cyl(galvanized, 0.027, 0.027, 0.024, cx, 0.362, cz, { seg: 6, flat: true });
  }
  let base = 0.35, top = 13.3, baseRadius = 0.168, topRadius = 0.07, radiusAt = (y) => baseRadius + (topRadius - baseRadius) * (y - base) / (top - base), sections = [[base, 4.75, 0], [4.6, 9.15, 7e-3], [9, top, 0.014]];
  for (let [from, to, flange] of sections) builder.cyl(galvanized, radiusAt(to) + flange, radiusAt(from) + flange, to - from, 0, (from + to) / 2, 0, { seg: 8, flat: true, open: true, rot: [0, PI / 8, 0] });
  for (let index = 0; index < 4; index++) {
    let angle = index * PI / 2;
    builder.box(galvanized, 0.012, 0.2, 0.12, Math.cos(angle) * 0.2, 0.45, -Math.sin(angle) * 0.2, { r: 0, rot: [0, angle + PI / 2, 0] });
  }
  builder.cyl(galvanized, 0.2, 0.2, 0.02, 0, 0.36, 0, { seg: 8, rot: [0, PI / 8, 0] }), builder.cyl(galvanized, 0.09, 0.09, 0.03, 0, top, 0, { seg: 8, rot: [0, PI / 8, 0] });
  let faceZ = radiusAt(1.05) * 0.924;
  builder.box(galvanized, 0.13, 0.52, 0.012, 0, 1.05, faceZ + 5e-3, { r: 4e-3 }), builder.box(darkSteel, 0.03, 0.045, 0.012, 0.04, 1.05, faceZ + 0.013, { r: 3e-3 }), builder.decal(decalMaterial(context, "hazard_voltage"), 0.09, -0.01, 1.2, faceZ + 0.0125, null), builder.tube(darkSteel, [[-0.3, 0.3, 0.28], [-0.3, 0.52, 0.28], [-0.24, 0.72, 0.2], [-0.1, 0.8, 0.1]], 0.024, { seg: 6 }), builder.cyl(darkSteel, 0.034, 0.034, 0.03, -0.3, 0.335, 0.28, { seg: 8 }), builder.bar(galvanized, [0.1, 3, -0.13], [0.42, 3, -0.13], 0.012), builder.bar(galvanized, [0.1, 3, 0.13], [0.42, 3, 0.13], 0.012), builder.bar(galvanized, [0.42, 3, -0.16], [0.42, 3, 0.16], 0.012, { caps: true }), builder.bar(galvanized, [0.42, 3, -0.13], [0.42, 3.09, -0.13], 0.012, { caps: true }), builder.bar(galvanized, [0.42, 3, 0.13], [0.42, 3.09, 0.13], 0.012, { caps: true }), builder.cyl(galvanized, radiusAt(3) + 0.012, radiusAt(3) + 0.012, 0.05, 0, 3, 0, { seg: 8, rot: [0, PI / 8, 0] });
  let step = 0;
  for (let y = 3.45; y < 12.9; y += 0.38, step++) {
    let side = step % 2 ? 1 : -1;
    builder.bar(galvanized, [0, y, side * radiusAt(y) * 0.8], [0, y, side * (radiusAt(y) + 0.15)], 9e-3, { seg: 5, caps: true });
  }
  let armY = top + 0.12;
  builder.box(galvanized, 0.1, 0.1, 1.9, 0, armY, 0, { r: 0.012 }), builder.box(galvanized, 0.5, 0.07, 0.07, 0, armY + 0.085, 0.55, { r: 0.01 }), builder.box(galvanized, 0.5, 0.07, 0.07, 0, armY + 0.085, -0.55, { r: 0.01 }), builder.beam(galvanized, [0, top - 0.5, 0.08], [0, armY - 0.03, 0.7], 0.04, 0.04), builder.beam(galvanized, [0, top - 0.5, -0.08], [0, armY - 0.03, -0.7], 0.04, 0.04);
  for (let z of [-0.55, 0.55]) addFloodHead(builder, galvanized, darkSteel, lampGlow, 0.22, armY - 0.14, z, 0, -0.62), addFloodHead(builder, galvanized, darkSteel, lampGlow, -0.22, armY - 0.14, z, PI, -0.62);
  builder.box(darkSteel, 0.16, 0.2, 0.12, 0, top - 0.25, -0.14, { r: 0.01 }), builder.bar(galvanized, [0, armY, 0], [0, 14, 0], 0.012, { r2: 3e-3, seg: 5, caps: true });
  let group = builder.group();
  group.userData.lamps = [];
  for (let z of [-0.55, 0.55]) for (let side of [-1, 1]) group.userData.lamps.push({ pos: [side * 0.34, armY - 0.22, z], dir: [side * 0.81, -0.58, 0], color: 16769981 });
  return finishProp(group, "light_mast", specSize("light_mast"), [{ min: [-0.4, 0, -0.4], max: [0.4, 0.32, 0.4], surface: "concrete" }, { min: [-0.17, 0.32, -0.17], max: [0.17, 14, 0.17], surface: "metal" }]);
}
function buildFencePanel(context, options = {}) {
  let builder = new PropBuilder(context), random = seededRandom((options.seed | 0) + 5), galvanized = builder.M("steel_galv"), concrete = builder.M("concrete", { vertexColors: true }), mesh = builder.M("chainlink", { doubleSide: true }), posts = options.posts || "both", lean = options.lean === 1 ? 1 : -1, postXs = posts === "both" ? [-1.5, 1.5] : posts === "left" ? [-1.5] : posts === "right" ? [1.5] : [];
  for (let x of postXs) {
    builder.box(concrete, 0.32, 0.09, 0.32, x, 0.035, 0, { r: 0.02, col: (px, py) => {
      let shade = 0.6 + 0.4 * smoothStep(0, 0.08, py);
      return [shade, shade, shade];
    } }), builder.cyl(galvanized, 0.03, 0.03, 2.02, x, 1.05, 0, { seg: 8, open: true }), builder.cyl(galvanized, 0.05, 0.05, 0.012, x, 0.086, 0, { seg: 8 }), builder.bar(galvanized, [x, 2.02, 0], [x, 2.4 - 0.02, lean * 0.36], 0.019, { seg: 6, caps: true }), builder.cyl(galvanized, 0.034, 0.034, 0.05, x, 2.03, 0, { seg: 8 });
    for (let y of [0.2, 1.05, 1.9]) builder.cyl(galvanized, 0.034, 0.034, 0.03, x, y, 0, { seg: 8, open: true });
  }
  builder.bar(galvanized, [-1.5, 2, 0.036], [1.5, 2, 0.036], 0.021, { seg: 7 });
  for (let y of [0.09, 1.02]) builder.bar(galvanized, [-1.5, y, 0.012], [1.5, y, 0.012], 35e-4, { seg: 4 });
  builder.box(galvanized, 8e-3, 1.9, 0.02, -1.462, 1.03, 0.012, { r: 0 }), builder.box(galvanized, 8e-3, 1.9, 0.02, 1.462, 1.03, 0.012, { r: 0 });
  let netting = new THREE.PlaneGeometry(2.92, 1.93, 6, 3), positions = netting.attributes.position, uvs = netting.attributes.uv;
  for (let index = 0; index < positions.count; index++) {
    let x = positions.getX(index), y = positions.getY(index);
    uvs.setXY(index, x + 1.5, y + 1), positions.setZ(index, 0.012 + 0.02 * (valueNoise2(x * 1.3 + (options.seed | 0), y * 1.5) - 0.5) * (1 - Math.abs(x) / 1.46));
  }
  netting.computeVertexNormals(), builder.add(mesh, place(netting, 0, 1.025, 0));
  for (let strand = 0; strand < 3; strand++) {
    let reach = 0.3 + strand * 0.33, y = 2.02 + reach * 0.36, z = lean * reach * 0.36;
    builder.bar(galvanized, [-1.5, y, z], [1.5, y, z], 32e-4, { seg: 4 });
    for (let barbX = -1.42 + strand % 2 * 0.09; barbX < 1.45; barbX += 0.18) builder.add(galvanized, place(boxGeometry(4e-3, 0.032, 4e-3), barbX, y, z, [random() * 3, 0, 0.8 + random()]));
  }
  for (let index = 0; index < 5; index++) builder.add(galvanized, place(boxGeometry(0.012, 0.012, 0.03), -1.2 + index * 0.6, 2, 0.02));
  return finishProp(builder.group(), "fence_panel", specSize("fence_panel"), [{ min: [-1.5, 0, -0.04], max: [1.5, 2.4, 0.04], surface: "metal" }]);
}
function buildGuardBooth(context, options = {}) {
  let builder = new PropBuilder(context), seed = options.seed | 0, offset = seed * 1.3, width = 2.6, depth = 2.2, halfW = width / 2, halfD = depth / 2, paint = builder.M("paint_" + (["white", "grey", "teal"].includes(options.color) ? options.color : "white"), { vertexColors: true }), darkSteel = builder.M("steel_dark"), galvanized = builder.M("steel_galv"), glass = builder.M("glass", { doubleSide: true }), wood = builder.M("wood_dark"), plastic = builder.M("polymer_black"), shade = (px, py, pz) => {
    let tone = (0.9 + 0.14 * valueNoise2(px * 2 + offset, py * 2 + pz)) * (0.6 + 0.4 * smoothStep(0.1, 0.7, py)) * (1 - 0.25 * smoothStep(2.25, 2.45, py));
    return [tone, tone * 0.985, tone * 0.96];
  };
  builder.defCol.set(paint, shade);
  let floorY = 0.12, sillY = 1, headY = 2.08, roofY = 2.42;
  builder.box(darkSteel, width, 0.12, depth, 0, 0.06, 0, { r: 0.015 });
  for (let z of [-0.7, 0.7]) builder.box(darkSteel, width + 0.06, 0.06, 0.1, 0, 0.03, z, { r: 0.01 });
  for (let sideX of [-1, 1]) for (let sideZ of [-1, 1]) builder.box(paint, 0.09, roofY - floorY, 0.09, sideX * (halfW - 0.045), (roofY + floorY) / 2, sideZ * (halfD - 0.045), { r: 0.012 });
  let doorLeft = 0.3, doorRight = 1.12, addWall = (z, facing) => {
    let spans = facing > 0 ? [[-halfW + 0.09, doorLeft - 0.04]] : [[-halfW + 0.09, halfW - 0.09]];
    for (let [from, to] of spans) {
      builder.box(paint, to - from, sillY - floorY, 0.05, (from + to) / 2, (sillY + floorY) / 2, z, { r: 6e-3 }), builder.box(paint, to - from, 0.05, 0.075, (from + to) / 2, sillY + 0.01, z + facing * 5e-3, { r: 8e-3 }), builder.box(glass, to - from, headY - sillY - 0.03, 8e-3, (from + to) / 2, (sillY + headY) / 2 + 0.01, z, { r: 0 });
      let panes = to - from > 1.6 ? 2 : 1;
      for (let index = 1; index <= panes; index++) builder.box(paint, 0.04, headY - sillY, 0.05, from + (to - from) * index / (panes + 1), (sillY + headY) / 2, z, { r: 6e-3 });
      for (let index = 1; index < 3; index++) builder.box(paint, 6e-3, sillY - floorY - 0.04, 0.056, from + (to - from) * index / 3, (sillY + floorY) / 2, z, { r: 0 });
    }
    builder.box(paint, width - 0.18, roofY - headY, 0.05, 0, (roofY + headY) / 2, z, { r: 6e-3 });
  };
  addWall(halfD - 0.03, 1), addWall(-halfD + 0.03, -1);
  for (let side of [-1, 1]) {
    let x = side * (halfW - 0.03);
    builder.box(paint, 0.05, sillY - floorY, depth - 0.18, x, (sillY + floorY) / 2, 0, { r: 6e-3 }), builder.box(paint, 0.075, 0.05, depth - 0.18, x + side * 5e-3, sillY + 0.01, 0, { r: 8e-3 }), builder.box(glass, 8e-3, headY - sillY - 0.03, depth - 0.18, x, (sillY + headY) / 2 + 0.01, 0, { r: 0 }), builder.box(paint, 0.05, headY - sillY, 0.04, x, (sillY + headY) / 2, 0, { r: 6e-3 }), builder.box(paint, 0.05, roofY - headY, depth - 0.18, x, (roofY + headY) / 2, 0, { r: 6e-3 });
  }
  let frontZ = halfD - 0.03;
  builder.box(paint, 0.05, headY - floorY, 0.07, doorLeft - 0.015, (headY + floorY) / 2, frontZ, { r: 6e-3 }), builder.box(paint, 0.05, headY - floorY, 0.07, doorRight + 0.015, (headY + floorY) / 2, frontZ, { r: 6e-3 }), builder.box(paint, halfW - 0.09 - doorRight - 0.04, headY - floorY, 0.05, (halfW - 0.09 + doorRight + 0.04) / 2, (headY + floorY) / 2, frontZ, { r: 6e-3 });
  let doorWidth = doorRight - doorLeft - 0.02, doorX = (doorLeft + doorRight) / 2;
  builder.box(paint, doorWidth, sillY - floorY - 0.01, 0.04, doorX, (sillY + floorY) / 2, frontZ + 5e-3, { r: 6e-3 }), builder.box(paint, doorWidth, 0.07, 0.04, doorX, headY - 0.04, frontZ + 5e-3, { r: 6e-3 });
  for (let side of [-1, 1]) builder.box(paint, 0.07, headY - sillY, 0.04, doorX + side * (doorWidth / 2 - 0.035), (sillY + headY) / 2, frontZ + 5e-3, { r: 6e-3 });
  builder.box(glass, doorWidth - 0.12, headY - sillY - 0.08, 8e-3, doorX, (sillY + headY) / 2 - 0.02, frontZ + 5e-3, { r: 0 }), builder.box(galvanized, doorWidth - 0.06, 0.22, 4e-3, doorX, floorY + 0.14, frontZ + 0.027, { r: 0 }), builder.box(galvanized, 0.03, 0.14, 0.02, doorLeft + 0.09, 1.05, frontZ + 0.035, { r: 4e-3 }), builder.bar(galvanized, [doorLeft + 0.09, 1, frontZ + 0.06], [doorLeft + 0.2, 1, frontZ + 0.06], 9e-3, { caps: true });
  for (let height of [0.4, 1.75]) builder.cyl(galvanized, 0.012, 0.012, 0.1, doorRight + 2e-3, height, frontZ + 0.03, { seg: 6 });
  builder.box(darkSteel, 0.9, 0.03, 0.3, doorX, 0.105, halfD + 0.15, { r: 6e-3 }), builder.box(paint, width + 0.36, 0.1, depth + 0.4, 0, roofY + 0.05, 0, { r: 0.02, col: (px, py, pz) => {
    let tone = 0.72 + 0.2 * valueNoise2(px * 1.5, pz * 1.5 + offset);
    return [tone, tone, tone * 0.97];
  } }), builder.box(darkSteel, width + 0.3, 0.03, depth + 0.34, 0, roofY + 0.112, 0, { r: 0.01 });
  for (let side of [-1, 1]) builder.box(galvanized, width + 0.36, 0.06, 0.08, 0, roofY - 5e-3, side * (halfD + 0.2 + 0.03), { r: 0.012 });
  builder.tube(galvanized, [[-halfW - 0.16, roofY - 0.03, halfD + 0.23], [-halfW - 0.1, roofY - 0.2, halfD + 0.1], [-halfW - 0.03, roofY - 0.4, halfD + 0.03], [-halfW - 0.03, 0.2, halfD + 0.03], [-halfW - 0.1, 0.06, halfD + 0.1]], 0.03, { seg: 6, tension: 0.2 });
  let unitX = -halfW - 0.17;
  builder.box(paint, 0.3, 0.52, 0.78, unitX, 0.62, -0.25, { r: 0.02 }), builder.add(paint, place(roundedPlate(0.44, 0.44, 6), unitX - 0.151, 0.62, -0.14, [0, -PI / 2, 0]), [0.06, 0.06, 0.06]);
  for (let index = -3; index <= 3; index++) builder.add(darkSteel, place(boxGeometry(6e-3, 8e-3, Math.sqrt(0.22 * 0.22 - (index * 0.06) ** 2) * 2), unitX - 0.154, 0.62 + index * 0.06, -0.14));
  builder.cyl(darkSteel, 0.05, 0.05, 0.012, unitX - 0.156, 0.62, -0.14, { seg: 8, rot: [0, 0, PI / 2] });
  for (let offsetZ of [-0.55, 0.05]) builder.beam(darkSteel, [-halfW, 0.32, offsetZ], [unitX - 0.1, 0.34, offsetZ], 0.03, 0.03, { r: 0 });
  builder.tube(builder.M("rubber"), [[unitX + 0.05, 0.86, 0.14], [unitX + 0.06, 1, 0.2], [-halfW - 0.02, 1.25, 0.24], [-halfW - 0.02, 2.2, 0.24]], 0.014, { seg: 5 }), builder.add(builder.M("floor_epoxy"), place(tiledPlane(width - 0.1, depth - 0.1), 0, 0.122, 0, [-PI / 2, 0, 0])), builder.box(wood, 0.6, 0.04, depth - 0.3, -halfW + 0.4, 0.76, 0, { r: 8e-3 });
  for (let offsetZ of [-0.85, 0.85]) builder.box(darkSteel, 0.5, 0.64, 0.03, -halfW + 0.4, 0.44, offsetZ, { r: 5e-3 });
  builder.box(plastic, 0.05, 0.32, 0.5, -halfW + 0.3, 1.02, -0.3, { r: 0.01, rot: [0, 0.25, 0] }), builder.add(context.mats.emissive(9418984, 1.6), place(planeGeometry(0.45, 0.27), -halfW + 0.3 + 0.027, 1.02, -0.3 - 7e-3, [0, PI / 2 + 0.25, 0]), null, true), builder.box(plastic, 0.05, 0.1, 0.06, -halfW + 0.28, 0.83, -0.3, { r: 8e-3 }), builder.box(plastic, 0.18, 0.015, 0.22, -halfW + 0.28, 0.787, -0.3, { r: 4e-3 }), builder.box(plastic, 0.14, 0.02, 0.42, -halfW + 0.52, 0.79, -0.25, { r: 4e-3 }), builder.box(plastic, 0.46, 0.07, 0.46, -halfW + 1, 0.5, -0.2, { r: 0.02, rot: [0, 0.3, 0] }), builder.box(plastic, 0.07, 0.55, 0.42, -halfW + 1.22, 0.86, -0.13, { r: 0.02, rot: [0, 0.3, -0.12] }), builder.cyl(darkSteel, 0.025, 0.025, 0.36, -halfW + 1, 0.3, -0.2, { seg: 6 });
  for (let index = 0; index < 5; index++) {
    let angle = index * PI * 0.4;
    builder.beam(darkSteel, [-halfW + 1, 0.16, -0.2], [-halfW + 1 + Math.cos(angle) * 0.26, 0.14, -0.2 + Math.sin(angle) * 0.26], 0.03, 0.025, { r: 0 });
  }
  builder.box(darkSteel, 0.2, 0.07, 0.1, doorX, headY + 0.19, halfD + 0.03, { r: 0.012 }), builder.add(context.mats.emissive(16767398, options.on === false ? 0.02 : 5), place(planeGeometry(0.17, 0.05), doorX, headY + 0.152, halfD + 0.035, [PI / 2, 0, 0]), null, true), builder.decal(labelMaterial(context, "GATE CONTROL", { color: "black", font: "stencil", distress: 0.2 }), 0.1, -0.45, (roofY + headY) / 2, halfD - 3e-3, null, 0.9), builder.decal(decalMaterial(context, "berth4"), 0.34, halfW - 3e-3, 0.56, 0.3, [0, PI / 2, 0]), builder.decal(decalMaterial(context, "no_entry"), 0.2, doorX, 0.72, frontZ + 0.0265, null), builder.decal(decalMaterial(context, "grime_streak"), 0.7, -0.6, 0.55, halfD - 3e-3, null, 0.3), builder.decal(decalMaterial(context, "rust_run"), 0.6, -halfW + 3e-3 - 0, 0.6, 0.55, [0, -PI / 2, 0], 0.25);
  let group = builder.group();
  return group.userData.lamps = [{ pos: [doorX, headY + 0.14, halfD + 0.04], dir: [0, -1, 0.2], color: 16767398 }], finishProp(group, "guard_booth", specSize("guard_booth"), [{ min: [-halfW, 0, -halfD], max: [halfW, 2.54, halfD], surface: "metal" }]);
}
function buildGateArm(context, options = {}) {
  let builder = new PropBuilder(context), open = THREE.MathUtils.clamp(options.open || 0, 0, 1), orange = builder.M("paint_orange", { vertexColors: true }), white = builder.M("paint_white"), red = builder.M("paint_red"), darkSteel = builder.M("steel_dark"), galvanized = builder.M("steel_galv"), yellow = builder.M("paint_yellow"), postX = -2.5 + 0.19, pivotY = 0.92;
  builder.box(builder.M("concrete"), 0.5, 0.06, 0.46, postX, 0.03, 0, { r: 0.015 }), builder.box(orange, 0.36, 1, 0.3, postX, 0.56, 0, { r: 0.02, col: (side, py) => {
    let shade = 0.6 + 0.4 * smoothStep(0.05, 0.5, py);
    return [shade, shade, shade];
  } }), builder.box(darkSteel, 0.4, 0.04, 0.34, postX, 1.075, 0, { r: 0.012 }), builder.box(orange, 0.3, 0.6, 0.012, postX, 0.5, 0.151, { r: 4e-3, col: [0.9, 0.9, 0.9] }), builder.cyl(galvanized, 0.012, 0.012, 0.016, postX + 0.1, 0.5, 0.16, { seg: 6, rot: [PI / 2, 0, 0] }), builder.decal(decalMaterial(context, "hazard_general"), 0.14, postX, 0.9, 0.153, null), builder.decal(decalMaterial(context, "caution_stripes"), 0.08, postX, 0.12, 0.153, null, 0.34), builder.cyl(darkSteel, 0.03, 0.03, 0.05, postX, 1.12, 0, { seg: 8 }), builder.add(context.mats.emissive(16734750, 2.2), place(cylinderGeometry(0.026, 0.026, 0.045, 8), postX, 1.165, 0), null, true), builder.push(poseMatrix(postX, pivotY, 0, [0, 0, open * 1.48])), builder.cyl(darkSteel, 0.075, 0.075, 0.36, 0, 0, 0, { seg: 10, rot: [PI / 2, 0, 0] });
  for (let side of [-1, 1]) builder.box(darkSteel, 0.62, 0.11, 0.012, 0.05, 0, side * 0.175, { r: 4e-3 });
  builder.box(darkSteel, 0.3, 0.16, 0.3, -0.33, -0.02, 0, { r: 0.02 });
  let armLength = 4.62, armStart = 0.12, stripes = 9, stripeLength = armLength / stripes;
  for (let index = 0; index < stripes; index++) builder.box(index % 2 ? white : red, stripeLength + 1e-3, 0.1 - index * 3e-3, 0.05, armStart + stripeLength * (index + 0.5), 0, 0, { r: 8e-3 });
  builder.box(darkSteel, 0.03, 0.11, 0.06, armStart + armLength + 0.012, 0, 0, { r: 8e-3 }), builder.add(context.mats.emissive(16722450, 1.5), place(boxGeometry(0.05, 0.03, 0.054), armStart + armLength - 0.5, 0.058, 0), null, true), builder.pop();
  let restX = 2.5 - 0.1;
  builder.box(builder.M("concrete"), 0.3, 0.05, 0.3, restX, 0.025, 0, { r: 0.012 }), builder.cyl(yellow, 0.04, 0.04, 0.8, restX, 0.45, 0, { seg: 8 }), builder.box(yellow, 0.14, 0.02, 0.16, restX, 0.855, 0, { r: 5e-3 });
  for (let side of [-1, 1]) builder.box(yellow, 0.14, 0.14, 0.014, restX, 0.93, side * 0.073, { r: 4e-3 });
  builder.cyl(galvanized, 0.07, 0.07, 0.01, restX, 0.055, 0, { seg: 8 });
  let colliders = [{ min: [postX - 0.2, 0, -0.17], max: [postX + 0.2, 1.1, 0.17], surface: "metal" }, { min: [restX - 0.07, 0, -0.08], max: [restX + 0.07, 1, 0.08], surface: "metal" }];
  return open < 0.5 && colliders.push({ min: [postX, pivotY - 0.07, -0.04], max: [restX, pivotY + 0.07, 0.04], surface: "metal" }), finishProp(builder.group(), "gate_arm", specSize("gate_arm"), colliders);
}
function buildMooringBollard(context, options = {}) {
  let builder = new PropBuilder(context), offset = (options.seed | 0) * 2.1, darkSteel = builder.M("steel_dark", { vertexColors: true }), rust = builder.M("steel_rust"), shade = (px, py, pz) => {
    let band = smoothStep(0.3, 0.4, py) * smoothStep(0.47, 0.4, py), tone = 0.75 + 0.4 * valueNoise2(px * 6 + offset, pz * 6 + py * 4) + band * 0.9;
    return [tone, tone * 0.97, tone * 0.93];
  };
  builder.defCol.set(darkSteel, shade), builder.cyl(darkSteel, 0.34, 0.35, 0.045, 0, 0.0225, 0, { seg: 20 }), builder.cyl(rust, 0.37, 0.37, 6e-3, 0, 3e-3, 0, { seg: 20 });
  for (let index = 0; index < 6; index++) {
    let angle = index * PI / 3 + 0.3;
    builder.cyl(rust, 0.026, 0.026, 0.03, Math.cos(angle) * 0.285, 0.058, Math.sin(angle) * 0.285, { seg: 6, flat: true }), builder.cyl(rust, 0.013, 0.013, 0.022, Math.cos(angle) * 0.285, 0.08, Math.sin(angle) * 0.285, { seg: 6 });
  }
  builder.add(darkSteel, latheGeometry([[0.25, 0.045], [0.21, 0.08], [0.165, 0.16], [0.145, 0.27], [0.15, 0.36], [0.17, 0.43], [0.19, 0.5], [0.17, 0.57], [0.1, 0.6], [0, 0.602]], 18)), builder.cyl(darkSteel, 0.105, 0.115, 0.5, 0, 0.485, 0, { seg: 14, open: true, rot: [0, 0, PI / 2] });
  for (let side of [-1, 1]) {
    let cap = sphereGeometry(0.108, 14, 8);
    cap.scale(0.55, 1, 1), builder.add(darkSteel, place(cap, side * 0.25, 0.485, 0)), builder.cyl(darkSteel, 0.125, 0.125, 0.03, side * 0.235, 0.485, 0, { seg: 14, rot: [0, 0, PI / 2] });
  }
  return finishProp(builder.group(), "bollard_mooring", specSize("bollard_mooring"), [{ min: [-0.3, 0, -0.22], max: [0.3, 0.6, 0.22], surface: "metal" }]);
}
function buildBollardPost(context, options = {}) {
  let builder = new PropBuilder(context), offset = (options.seed | 0) * 1.7, yellow = builder.M("paint_yellow", { vertexColors: true }), galvanized = builder.M("steel_galv"), radius = 0.083, isBand = (y) => y > 0.6 && y < 0.69 || y > 0.78 && y < 0.87, levels = [0.012, 0.3, 0.6, 0.6001, 0.69, 0.6901, 0.78, 0.7801, 0.87, 0.8701, 0.955];
  for (let index = 0; index < levels.length - 1; index++) {
    let from = levels[index], to = levels[index + 1];
    if (to - from < 1e-3) continue;
    let band = isBand((from + to) / 2);
    builder.cyl(yellow, radius, radius, to - from, 0, (from + to) / 2, 0, { seg: 14, open: true, col: (px, py, pz) => {
      if (band) return [0.05, 0.05, 0.05];
      let tone = (0.55 + 0.45 * smoothStep(0, 0.35, py)) * (0.9 + 0.2 * valueNoise2(px * 30 + offset, py * 6 + pz * 30));
      return [tone, tone * 0.97, tone * 0.9];
    } });
  }
  let cap = sphereGeometry(radius, 14, 5, PI * 2, 0, PI / 2);
  cap.scale(1, 0.55, 1), builder.add(yellow, place(cap, 0, 0.955, 0), [0.95, 0.93, 0.88]), builder.cyl(galvanized, 0.085, 0.085, 0.012, 0, 6e-3, 0, { seg: 4, rot: [0, PI / 4, 0] }), builder.box(galvanized, 0.17, 0.012, 0.17, 0, 6e-3, 0, { r: 4e-3 });
  for (let sideX of [-1, 1]) for (let sideZ of [-1, 1]) builder.cyl(galvanized, 0.011, 0.011, 0.012, sideX * 0.066, 0.017, sideZ * 0.066, { seg: 6 });
  return builder.cyl(yellow, radius + 6e-3, radius + 6e-3, 0.02, 0, 0.022, 0, { seg: 14, open: true, col: [0.5, 0.48, 0.42] }), finishProp(builder.group(), "bollard_post", specSize("bollard_post"), [{ min: [-0.085, 0, -0.085], max: [0.085, 1, 0.085], surface: "metal" }]);
}
var SIGN_DECALS = ["hazard_general", "no_entry", "hazard_voltage", "berth4", "arrow", "hazard_flammable"], SIGN_TEXTS = ["AUTHORISED PERSONNEL ONLY", "NO PEDESTRIANS", "HI-VIS AND HELMET", "AUTOMATED VEHICLES", "KEEP CLEAR"];
function buildSignPost(context, options = {}) {
  let builder = new PropBuilder(context), seed = options.seed | 0, galvanized = builder.M("steel_galv"), aluminium = builder.M("aluminium"), white = builder.M("paint_white"), yellow = builder.M("paint_yellow"), sign = SIGN_DECALS.includes(options.sign) ? options.sign : SIGN_DECALS[seed % SIGN_DECALS.length];
  builder.box(builder.M("concrete"), 0.3, 0.07, 0.3, 0, 0.03, 0, { r: 0.015 }), builder.box(galvanized, 0.05, 2.38, 0.05, 0, 1.2, 0, { r: 6e-3 }), builder.box(galvanized, 0.058, 0.012, 0.058, 0, 2.395, 0, { r: 4e-3 }), builder.box(galvanized, 0.13, 0.012, 0.13, 0, 0.07, 0, { r: 3e-3 });
  let tilt = (seed % 5 - 2) * 6e-3;
  builder.push(poseMatrix(0, 0, 0, [0, 0, tilt])), builder.box(aluminium, 0.6, 0.6, 4e-3, 0, 2.02, 0.031, { r: 15e-4 }), builder.box(sign.startsWith("hazard") ? yellow : white, 0.58, 0.58, 2e-3, 0, 2.02, 0.034, { r: 8e-4 }), builder.decal(decalMaterial(context, sign), 0.5, 0, 2.02, 0.0362, null, 0.5), builder.box(aluminium, 0.6, 0.22, 4e-3, 0, 1.56, 0.031, { r: 15e-4 }), builder.box(white, 0.58, 0.2, 2e-3, 0, 1.56, 0.034, { r: 8e-4 }), builder.decal(labelMaterial(context, options.text || SIGN_TEXTS[seed % SIGN_TEXTS.length], { color: "black", font: "sans", distress: 0.15 }), 0.07, 0, 1.56, 0.0362, null, 0.52);
  for (let braceY of [1.85, 2.2, 1.56]) builder.box(galvanized, 0.5, 0.03, 0.012, 0, braceY, 0.024, { r: 0 }), builder.box(galvanized, 0.09, 0.04, 0.07, 0, braceY, -2e-3, { r: 4e-3 });
  for (let [px, py] of [[-0.26, 2.28], [0.26, 2.28], [-0.26, 1.76], [0.26, 1.76]]) builder.cyl(galvanized, 8e-3, 8e-3, 4e-3, px, py, 0.0365, { seg: 6, rot: [PI / 2, 0, 0] });
  return builder.pop(), finishProp(builder.group(), "sign_post", specSize("sign_post"), [{ min: [-0.03, 0, -0.03], max: [0.03, 2.4, 0.03], surface: "metal" }, { min: [-0.3, 1.44, 0.02], max: [0.3, 2.33, 0.04], surface: "metal", bulletOnly: true }]);
}
function buildFloodStand(context, options = {}) {
  let builder = new PropBuilder(context), seed = options.seed | 0, random = seededRandom(seed + 3), yellow = builder.M("paint_yellow"), darkSteel = builder.M("steel_dark"), aluminium = builder.M("aluminium"), rubber = builder.M("rubber"), lampGlow = context.mats.emissive(16773596, options.on === false ? 0.02 : 10);
  builder.cyl(aluminium, 0.021, 0.021, 1.1, 0, 0.75, 0, { seg: 8, open: true }), builder.cyl(aluminium, 0.016, 0.016, 0.9, 0, 1.6, 0, { seg: 8, open: true }), builder.cyl(darkSteel, 0.03, 0.03, 0.06, 0, 1.3, 0, { seg: 8 }), builder.bar(darkSteel, [0.03, 1.3, 0], [0.085, 1.3, 0], 8e-3, { caps: true }), builder.box(darkSteel, 0.02, 0.03, 0.05, 0.09, 1.3, 0, { r: 5e-3 }), builder.cyl(darkSteel, 0.032, 0.032, 0.07, 0, 0.82, 0, { seg: 8 }), builder.cyl(darkSteel, 0.03, 0.03, 0.05, 0, 0.36, 0, { seg: 8 });
  for (let leg = 0; leg < 3; leg++) {
    let angle = leg * PI * 2 / 3 + 0.5, cos = Math.cos(angle), sin = Math.sin(angle);
    builder.bar(aluminium, [cos * 0.035, 0.82, sin * 0.035], [cos * 0.5, 0.025, sin * 0.5], 0.013, { seg: 6 }), builder.bar(aluminium, [cos * 0.03, 0.36, sin * 0.03], [cos * 0.3, 0.37, sin * 0.3], 8e-3, { seg: 5 }), builder.add(rubber, place(sphereGeometry(0.028, 8, 5), cos * 0.5, 0.02, sin * 0.5));
  }
  builder.box(darkSteel, 0.05, 0.04, 0.72, 0, 2.03, 0, { r: 8e-3 });
  for (let side of [-1, 1]) {
    builder.push(poseMatrix(0.03, 2.03, side * 0.2, [0, side * -0.12, 0])), builder.push(poseMatrix(0, 0, 0, [0, 0, -0.22])), builder.box(yellow, 0.075, 0.24, 0.32, 0.06, 0.02, 0, { r: 0.012 }), builder.add(lampGlow, place(planeGeometry(0.28, 0.2), 0.0985, 0.02, 0, [0, PI / 2, 0]), null, true), builder.box(darkSteel, 0.012, 0.25, 0.012, 0.1, 0.02, 0.157, { r: 0 }), builder.box(darkSteel, 0.012, 0.25, 0.012, 0.1, 0.02, -0.157, { r: 0 }), builder.box(darkSteel, 0.012, 0.012, 0.33, 0.1, 0.143, 0, { r: 0 }), builder.box(darkSteel, 0.012, 0.012, 0.33, 0.1, -0.103, 0, { r: 0 });
    for (let fin = -3; fin <= 3; fin++) builder.add(darkSteel, place(boxGeometry(0.035, 0.2, 6e-3), 8e-3, 0.02, fin * 0.043));
    builder.tube(yellow, [[0.05, 0.14, -0.1], [0.05, 0.2, -0.06], [0.05, 0.2, 0.06], [0.05, 0.14, 0.1]], 8e-3, { seg: 5 }), builder.pop(), builder.pop();
  }
  let yaw = random() * PI * 2, cosYaw = Math.cos(yaw), sinYaw = Math.sin(yaw);
  builder.tube(rubber, [[0, 2, 0.03], [-0.03, 1.7, 0.04], [0.035, 1.25, 0.02], [-0.03, 0.9, 0.03], [0.05, 0.5, 0.06], [0.12, 0.08, 0.1], [0.25, 0.012, 0.16], [0.3 + cosYaw * 0.3, 0.012, 0.2 + sinYaw * 0.3], [0.2 + cosYaw * 0.75 - sinYaw * 0.2, 0.012, 0.1 + sinYaw * 0.75 + cosYaw * 0.2], [cosYaw * 1.2, 0.012, sinYaw * 1.2]], 0.011, { seg: 5 }), builder.box(yellow, 0.09, 0.05, 0.06, cosYaw * 1.24, 0.026, sinYaw * 1.24, { r: 0.01, rot: [0, -yaw, 0] });
  let group = builder.group();
  return group.userData.lamps = [{ pos: [0.14, 2.03, 0], dir: [0.976, -0.218, 0], color: 16773596 }], finishProp(group, "floodlight_stand", specSize("floodlight_stand"), [{ min: [-0.12, 0, -0.12], max: [0.12, 2.2, 0.12], surface: "metal" }]);
}
var propSize = (key) => PROP_SPECS[key].slice(0, 3), PI_B = Math.PI;
function buildStairs(context, options = {}) {
  let builder = new PropBuilder(context), treadPlate = builder.M("diamond_plate"), darkSteel = builder.M("steel_dark"), yellow = builder.M("paint_yellow"), galvanized = builder.M("steel_galv"), stepCount = 12, riseHeight = 0.2, treadDepth = 0.2, startX = -1.5, halfW = 0.5, endX = startX + stepCount * treadDepth, colliders = [];
  for (let index = 0; index < stepCount; index++) {
    let top = (index + 1) * riseHeight, left = startX + index * treadDepth;
    builder.box(treadPlate, 0.25, 0.03, 0.9, left + 0.125, top - 0.015, 0, { r: 5e-3 }), builder.box(yellow, 0.035, 0.034, 0.9, left + 0.016, top - 0.015, 0, { r: 6e-3 });
    for (let side of [-1, 1]) builder.box(darkSteel, 0.2, 0.05, 0.01, left + 0.13, top - 0.05, side * 0.452, { r: 0 });
    colliders.push({ min: [left, 0, -halfW], max: [left + treadDepth, top, halfW], surface: "metal" });
  }
  for (let index of [-1, 1]) {
    builder.beam(darkSteel, [startX + 0.07, 0.13, index * 0.465], [endX + 0.04, 2.5, index * 0.465], 0.24, 0.014, { r: 4e-3 }), builder.box(galvanized, 0.3, 0.012, 0.12, startX + 0.06, 6e-3, index * 0.465, { r: 0 });
    for (let offset of [-0.08, 0.1]) builder.cyl(galvanized, 0.012, 0.012, 0.02, startX + 0.06 + offset, 0.02, index * 0.5, { seg: 6 });
  }
  let deckY = (stepCount + 1) * riseHeight;
  builder.box(treadPlate, 0.64, 0.035, 0.96, endX + 0.3, deckY - 0.0175, 0, { r: 5e-3 }), builder.box(yellow, 0.035, 0.038, 0.96, endX + 0.016, deckY - 0.0175, 0, { r: 6e-3 });
  for (let index of [-1, 1]) builder.box(darkSteel, 0.66, 0.16, 0.06, endX + 0.3, deckY - 0.115, index * 0.47, { r: 8e-3 });
  builder.box(darkSteel, 0.06, 0.16, 0.96, 1.47, deckY - 0.115, 0, { r: 8e-3 }), builder.box(darkSteel, 0.06, 0.12, 0.9, endX + 0.02, deckY - 0.1, 0, { r: 8e-3 });
  for (let index of [-1, 1]) builder.box(darkSteel, 0.08, deckY - 0.19, 0.08, 1.44, (deckY - 0.19) / 2, index * 0.45, { r: 8e-3 }), builder.box(galvanized, 0.18, 0.012, 0.18, 1.44, 6e-3, index * 0.45, { r: 0 }), builder.beam(darkSteel, [1.44, 1.5, index * 0.45], [endX + 0.1, deckY - 0.2, index * 0.45], 0.05, 0.05, { r: 6e-3 });
  builder.beam(darkSteel, [1.44, 0.15, -0.42], [1.44, 2.2, 0.42], 0.045, 8e-3, { r: 0 }), builder.beam(darkSteel, [1.44, 0.15, 0.42], [1.44, 2.2, -0.42], 0.045, 8e-3, { r: 0 }), builder.box(darkSteel, 0.06, 0.06, 0.82, 1.44, 1.2, 0, { r: 6e-3 }), colliders.push({ min: [endX, deckY - 0.2, -halfW], max: [1.5, deckY, halfW], surface: "metal" });
  for (let index of [-1, 1]) colliders.push({ min: [1.4, 0, index * 0.45 - 0.04], max: [1.48, deckY - 0.2, index * 0.45 + 0.04], surface: "metal" });
  let heightAt = (index) => (index - startX) / treadDepth * riseHeight + riseHeight;
  for (let index of [-1, 1]) {
    let sideZ = index * 0.485, posts = [[startX + 0.1, heightAt(startX + 0.1)], [startX + 0.9, heightAt(startX + 0.9) - 0.1], [startX + 1.7, heightAt(startX + 1.7) - 0.1], [endX + 0.03, deckY], [1.47, deckY]];
    for (let [px, py] of posts) builder.bar(yellow, [px, py - 0.12, sideZ], [px, py + 1, sideZ], 0.019, { seg: 7 }), builder.box(darkSteel, 0.07, 0.1, 0.012, px, py - 0.1, sideZ - index * 0.012, { r: 0 });
    for (let rail of [1, 0.52]) {
      let radius = rail === 1 ? 0.021 : 0.016;
      builder.bar(yellow, [posts[0][0], posts[0][1] + rail, sideZ], [posts[3][0], posts[3][1] + rail, sideZ], radius, { seg: 7 }), builder.bar(yellow, [posts[3][0], posts[3][1] + rail, sideZ], [posts[4][0], posts[4][1] + rail, sideZ], radius, { seg: 7 }), builder.add(yellow, place(sphereGeometry(radius * 1.05, 7, 5), posts[3][0], posts[3][1] + rail, sideZ)), builder.add(yellow, place(sphereGeometry(radius * 1.05, 7, 5), posts[0][0], posts[0][1] + rail, sideZ)), builder.add(yellow, place(sphereGeometry(radius * 1.05, 7, 5), posts[4][0], posts[4][1] + rail, sideZ));
    }
    builder.box(darkSteel, 0.6, 0.1, 8e-3, endX + 0.3, deckY + 0.05, index * 0.476, { r: 0 }), colliders.push({ min: [endX, deckY, sideZ - 0.03], max: [1.5, deckY + 1.02, sideZ + 0.03], surface: "metal" });
  }
  return finishProp(builder.group(), "stairs_metal", propSize("stairs_metal"), colliders);
}
function buildCatwalk(context, options = {}) {
  let builder = new PropBuilder(context), darkSteel = builder.M("steel_dark"), yellow = builder.M("paint_yellow"), galvanized = builder.M("steel_galv"), rails = options.rails || "both", sides = rails === "both" ? [-1, 1] : rails === "left" ? [-1] : rails === "right" ? [1] : [], deckY = 0.05;
  for (let z = -0.51; z <= 0.511; z += 0.034) builder.add(galvanized, place(boxGeometry(2.98, 0.03, 4e-3), 0, deckY - 0.015, z));
  for (let x = -1.45; x <= 1.451; x += 0.1) builder.add(galvanized, place(boxGeometry(6e-3, 6e-3, 1.04), x, deckY - 4e-3, 0));
  for (let side of [-1, 1]) builder.add(galvanized, place(boxGeometry(2.99, 0.032, 5e-3), 0, deckY - 0.016, side * 0.525)), builder.add(galvanized, place(boxGeometry(5e-3, 0.032, 1.05), side * 1.493, deckY - 0.016, 0));
  for (let side of [-1, 1]) builder.box(darkSteel, 3, 0.18, 0.06, 0, deckY - 0.09, side * 0.565, { r: 8e-3 });
  for (let side of [-1.45, -0.5, 0.5, 1.45]) builder.box(darkSteel, 0.05, 0.1, 1.08, side, deckY - 0.085, 0, { r: 6e-3 });
  let colliders = [{ min: [-1.5, deckY - 0.08, -0.6], max: [1.5, deckY, 0.6], surface: "metal" }];
  for (let side of sides) {
    let sideZ = side * 0.565;
    builder.box(darkSteel, 3, 0.1, 8e-3, 0, deckY + 0.05, side * 0.535, { r: 0 });
    for (let postX of [-1.42, 0, 1.42]) builder.box(yellow, 0.045, 1.07, 0.045, postX, deckY + 0.52, sideZ, { r: 6e-3 }), builder.box(darkSteel, 0.09, 0.012, 0.09, postX, deckY + 6e-3, sideZ, { r: 0 });
    builder.bar(yellow, [-1.5, deckY + 1.05, sideZ], [1.5, deckY + 1.05, sideZ], 0.021, { seg: 7, caps: true }), builder.bar(yellow, [-1.5, deckY + 0.55, sideZ], [1.5, deckY + 0.55, sideZ], 0.016, { seg: 6, caps: true }), colliders.push({ min: [-1.5, deckY, sideZ - 0.035], max: [1.5, deckY + 1.05, sideZ + 0.035], surface: "metal" });
  }
  return finishProp(builder.group(), "catwalk", propSize("catwalk"), colliders);
}
function addPallet(builder, material, x, y, z) {
  for (let index = -2; index <= 2; index++) builder.add(material, place(boxGeometry(0.14 + (index === 0 ? 0.02 : 0), 0.022, 1), x + index * 0.2525, y + 0.133, z));
  for (let index of [-1, 0, 1]) builder.add(material, place(boxGeometry(1.15, 0.022, 0.1), x, y + 0.111, z + index * 0.45));
  for (let index of [-1, 0, 1]) for (let column of [-1, 0, 1]) builder.add(material, place(boxGeometry(0.14, 0.078, 0.1), x + column * 0.505, y + 0.061, z + index * 0.45));
  for (let index of [-1, 0, 1]) builder.add(material, place(boxGeometry(1.15, 0.022, 0.1), x, y + 0.011, z + index * 0.45));
}
function addPalletLoad(builder, mats, kind, x, y, z, random) {
  addPallet(builder, mats.wood, x, y, z);
  let top = y + 0.144;
  if (kind === "cartons") {
    let layers = 2 + Math.floor(random() * 2), boxHeight = 0.36;
    for (let layer = 0; layer < layers; layer++) for (let column of [-1, 1]) for (let row of [-1, 1]) layer === layers - 1 && random() < 0.25 || (builder.box(mats.card, 0.53, boxHeight - 6e-3, 0.46, x + column * 0.272 + (random() - 0.5) * 0.02, top + boxHeight * (layer + 0.5), z + row * 0.237 + (random() - 0.5) * 0.02, { r: 8e-3, rot: [0, (random() - 0.5) * 0.05, 0] }), builder.add(mats.tape, place(boxGeometry(0.535, 2e-3, 0.05), x + column * 0.272, top + boxHeight * (layer + 1) - 4e-3, z + row * 0.237)));
    for (let sideX of [-0.3, 0.3]) builder.add(mats.poly, place(boxGeometry(0.016, layers * boxHeight + 4e-3, 2e-3), x + sideX, top + layers * boxHeight / 2, z + 0.475)), builder.add(mats.poly, place(boxGeometry(0.016, layers * boxHeight + 4e-3, 2e-3), x + sideX, top + layers * boxHeight / 2, z - 0.475));
  } else if (kind === "wrapped") {
    let height = 0.9 + random() * 0.25;
    builder.box(mats.card, 1.08, height, 0.92, x, top + height / 2, z, { r: 0.012 }), builder.box(mats.wrap, 1.1, height + 0.012, 0.94, x, top + height / 2 + 2e-3, z, { r: 0.03 });
    for (let sideX of [-1, 1]) for (let sideZ of [-1, 1]) builder.box(mats.card, 0.05, height * 0.96, 0.05, x + sideX * 0.535, top + height / 2, z + sideZ * 0.455, { r: 4e-3 });
    builder.decal(labelMaterial(builder.G, "LOT " + (1e3 + Math.floor(random() * 8999)), { color: "black", font: "sans", distress: 0.1 }), 0.06, x + 0.2, top + height * 0.7, z + 0.474, null, 0.3);
  } else if (kind === "drums") {
    for (let column of [-1, 1]) for (let row of [-1, 1]) {
      let px = x + column * 0.285, pz = z + row * 0.24, drum = random() < 0.3 ? mats.drum2 : mats.drum;
      builder.cyl(drum, 0.225, 0.225, 0.86, px, top + 0.43, pz, { seg: 14, open: true });
      for (let hoop of [0.29, 0.58]) builder.cyl(drum, 0.233, 0.233, 0.022, px, top + hoop, pz, { seg: 14, open: true });
      builder.cyl(drum, 0.232, 0.232, 0.02, px, top + 0.85, pz, { seg: 14, open: true }), builder.cyl(drum, 0.232, 0.232, 0.02, px, top + 0.01, pz, { seg: 14, open: true }), builder.add(mats.dark, place(roundedPlate(0.44, 0.44, 4), px, top + 0.845, pz, [-PI_B / 2, 0, 0])), builder.cyl(mats.dark, 0.03, 0.03, 0.02, px + 0.13, top + 0.855, pz, { seg: 6 });
    }
    builder.add(mats.poly, place(boxGeometry(1.04, 0.03, 2e-3), x, top + 0.6, z + 0.468)), builder.add(mats.poly, place(boxGeometry(1.04, 0.03, 2e-3), x, top + 0.6, z - 0.468));
  } else if (kind === "pallets") {
    let count = 2 + Math.floor(random() * 4);
    for (let index = 0; index < count; index++) addPallet(builder, mats.wood, x + (random() - 0.5) * 0.04, top + index * 0.146, z + (random() - 0.5) * 0.04);
  }
}
function buildShelfRack(context, options = {}) {
  let builder = new PropBuilder(context), seed = options.seed | 0, random = seededRandom(seed + 21), blue = builder.M("paint_blue", { vertexColors: true }), orange = builder.M("paint_orange"), galvanized = builder.M("steel_galv"), mats = { wood: builder.M("wood_pallet"), card: builder.M("cardboard"), tape: builder.M("polymer_tan"), poly: builder.M("polymer_black"), wrap: builder.M("glass_dirty"), drum: builder.M("plastic_blue"), drum2: builder.M("paint_red"), dark: builder.M("steel_dark") }, height = 4.2, halfW = 1.305, halfD = 0.5, DARK = [0.04, 0.04, 0.05];
  for (let side of [-1, 1]) {
    for (let end of [-1, 1]) {
      builder.box(blue, 0.09, height, 0.07, side * halfW, height / 2, end * halfD, { r: 8e-3, col: (offset, shade) => {
        let tone = 0.7 + 0.3 * smoothStep(0, 0.5, shade);
        return [tone, tone, tone];
      } }), builder.box(galvanized, 0.14, 0.01, 0.12, side * halfW, 5e-3, end * halfD, { r: 0 });
      for (let offset of [-0.05, 0.05]) builder.cyl(galvanized, 0.01, 0.01, 0.02, side * halfW + offset, 0.016, end * halfD, { seg: 6 });
      for (let offset = 0.12; offset < height - 0.05; offset += 0.1) for (let shade of [-0.022, 0.022]) builder.add(blue, place(planeGeometry(0.014, 0.034), side * halfW + shade, offset, end * (halfD + 0.0356), [0, end > 0 ? 0 : PI_B, 0]), DARK);
    }
    let braceYs = [0.2, 1.1, 2, 2.9, 3.8];
    for (let end = 0; end < braceYs.length; end++) builder.box(blue, 0.03, 0.03, 2 * halfD - 0.07, side * halfW, braceYs[end], 0, { r: 0 }), end < braceYs.length - 1 && builder.beam(blue, [side * halfW, braceYs[end], end % 2 ? halfD - 0.04 : -halfD + 0.04], [side * halfW, braceYs[end + 1], end % 2 ? -halfD + 0.04 : halfD - 0.04], 0.03, 0.03, { r: 0 });
    builder.box(builder.M("paint_yellow"), 0.14, 0.4, 0.02, side * halfW, 0.2, halfD + 0.06, { r: 6e-3 });
  }
  let levels = [1.45, 2.86];
  for (let levelY of levels) {
    for (let side of [-1, 1]) {
      builder.box(orange, 2 * halfW - 0.09, 0.12, 0.05, 0, levelY, side * (halfD + 0.01), { r: 8e-3 });
      for (let end of [-1, 1]) builder.box(orange, 0.012, 0.2, 0.065, end * (halfW - 0.051), levelY - 0.02, side * (halfD + 5e-3), { r: 0 });
    }
    for (let px of [-0.85, 0, 0.85]) builder.add(galvanized, place(boxGeometry(0.04, 0.025, 2 * halfD), px, levelY + 0.045, 0));
    for (let pz = -0.45; pz <= 0.451; pz += 0.1) builder.add(galvanized, place(boxGeometry(2 * halfW - 0.1, 5e-3, 5e-3), 0, levelY + 0.062, pz));
    for (let px = -1.2; px <= 1.201; px += 0.2) builder.add(galvanized, place(boxGeometry(5e-3, 5e-3, 2 * halfD + 0.04), px, levelY + 0.066, 0));
  }
  builder.decal(labelMaterial(context, "BAY " + String.fromCharCode(65 + seed % 6) + "-" + (10 + seed % 40), { color: "black", font: "sans", distress: 0.1 }), 0.07, 0, levels[0], halfD + 0.0365, null, 0.34), builder.decal(labelMaterial(context, "MAX 2000 KG / LEVEL", { color: "black", font: "sans", distress: 0.1 }), 0.045, 0.6, levels[1], halfD + 0.0365, null, 0.5);
  let LOADS = ["cartons", "wrapped", "drums", "cartons", "wrapped", "pallets", "none"];
  return [0, levels[0] + 0.068, levels[1] + 0.068].forEach((shelfY, level) => {
    for (let side of [-1, 1]) {
      let load = LOADS[Math.floor(random() * LOADS.length)];
      level === 2 && load === "drums" && (load = "wrapped"), load !== "none" && addPalletLoad(builder, mats, load, side * 0.615 + (random() - 0.5) * 0.03, shelfY, (random() - 0.5) * 0.05, random);
    }
  }), finishProp(builder.group(), "shelf_rack", propSize("shelf_rack"), [{ min: [-1.35, 0, -0.55], max: [1.35, 4.2, 0.55], surface: "metal" }]);
}
function buildReeferUnit(context, options = {}) {
  let builder = new PropBuilder(context), seed = options.seed | 0, offset = seed * 2.3, white = builder.M("paint_white", { vertexColors: true }), darkSteel = builder.M("steel_dark"), galvanized = builder.M("steel_galv"), grey = builder.M("paint_grey"), brass = builder.M("brass"), rubber = builder.M("rubber"), aluminium = builder.M("aluminium"), shade = (px, py, pz) => {
    let tone = (0.86 + 0.18 * valueNoise2(pz * 2 + offset, py * 2)) * (0.62 + 0.38 * smoothStep(0, 0.6, py));
    return [tone, tone * 0.985, tone * 0.955];
  };
  builder.defCol.set(white, shade);
  let DARK = [0.05, 0.05, 0.055];
  options.flip || builder.push(poseMatrix(0, 0, 0, [0, PI_B, 0]));
  let faceX = 0.13;
  builder.box(white, 0.38, 2.3, 2.3, -0.06, 1.15, 0, { r: 0.012 });
  for (let side of [-1, 1]) builder.box(white, 0.12, 2.3, 0.09, 0.19, 1.15, side * 1.105, { r: 0.012 });
  builder.box(white, 0.12, 0.09, 2.12, 0.19, 2.255, 0, { r: 0.012 }), builder.box(white, 0.12, 0.1, 2.12, 0.19, 0.05, 0, { r: 0.012 }), builder.box(white, 0.1, 0.06, 2.12, 0.18, 1.42, 0, { r: 0.01 }), builder.box(white, 0.1, 0.06, 2.12, 0.18, 0.9, 0, { r: 0.01 });
  for (let side of [0.3, 0.9, 1.5, 2.1]) for (let py of [-1, 1]) builder.cyl(galvanized, 0.014, 0.014, 0.012, 0.255, side, py * 1.105, { seg: 6, rot: [0, 0, PI_B / 2] });
  for (let side of [-0.8, -0.3, 0.3, 0.8]) for (let py of [0.05, 2.255]) builder.cyl(galvanized, 0.014, 0.014, 0.012, 0.255, py, side, { seg: 6, rot: [0, 0, PI_B / 2] });
  for (let side of [-1, 1]) {
    let fanZ = side * 0.53, fanY = 1.83;
    builder.add(white, place(roundedPlate(0.66, 0.66, 6), faceX + 4e-3, fanY, fanZ, [0, PI_B / 2, 0]), DARK), builder.cyl(white, 0.335, 0.345, 0.1, faceX + 0.05, fanY, fanZ, { seg: 20, open: true, rot: [0, 0, PI_B / 2] }), builder.cyl(white, 0.36, 0.36, 0.014, faceX + 6e-3, fanY, fanZ, { seg: 20, open: true, rot: [0, 0, PI_B / 2] });
    for (let blade = 0; blade < 3; blade++) builder.add(darkSteel, place(boxGeometry(0.012, 0.6, 0.12), faceX + 0.04, fanY, fanZ, [blade * PI_B / 3 + side * 0.4, 0.5, 0]));
    builder.cyl(darkSteel, 0.07, 0.07, 0.06, faceX + 0.05, fanY, fanZ, { seg: 10, rot: [0, 0, PI_B / 2] });
    for (let blade = 0; blade < 8; blade++) {
      let angle = blade * PI_B / 4;
      builder.add(galvanized, place(boxGeometry(5e-3, 0.66, 5e-3), faceX + 0.098, fanY, fanZ, [angle, 0, 0]));
    }
    for (let radius of [0.12, 0.22, 0.32]) builder.cyl(galvanized, radius, radius, 6e-3, faceX + 0.1, fanY, fanZ, { seg: 20, open: true, rot: [0, 0, PI_B / 2] });
  }
  builder.decal(labelMaterial(context, "KELVAR  MARINE  REFRIGERATION", { color: "black", font: "sans", distress: 0.2 }), 0.05, 0.2505, 2.255, 0, [0, PI_B / 2, 0], 1.2);
  for (let side of [-1, 1]) {
    builder.add(white, place(planeGeometry(0.98, 0.44), faceX + 4e-3, 1.16, side * 0.53, [0, PI_B / 2, 0]), DARK);
    for (let slat = 0; slat < 9; slat++) builder.box(white, 0.06, 6e-3, 0.98, faceX + 0.035, 0.965 + slat * 0.049, side * 0.53, { r: 0, rot: [0, 0, -0.75] });
    builder.box(white, 0.05, 0.46, 0.03, faceX + 0.03, 1.16, side * 0.53, { r: 5e-3 });
  }
  builder.add(white, place(planeGeometry(1, 0.76), faceX + 4e-3, 0.49, -0.53, [0, PI_B / 2, 0]), DARK), builder.cyl(darkSteel, 0.15, 0.15, 0.46, faceX + 0.1, 0.36, -0.58, { seg: 14, open: true, rot: [PI_B / 2, 0, 0] });
  for (let end of [-1, 1]) {
    let cap = sphereGeometry(0.15, 14, 6);
    cap.scale(1, 1, 0.45), builder.add(darkSteel, place(cap, faceX + 0.1, 0.36, -0.58 + end * 0.23));
  }
  builder.box(darkSteel, 0.26, 0.03, 0.5, faceX + 0.1, 0.19, -0.58, { r: 6e-3 }), builder.cyl(aluminium, 0.07, 0.07, 0.4, faceX + 0.07, 0.5, -0.17, { seg: 10 }), builder.tube(brass, [[faceX + 0.1, 0.5, -0.5], [faceX + 0.1, 0.68, -0.5], [faceX + 0.08, 0.78, -0.4], [faceX + 0.08, 0.8, -0.2], [faceX + 0.07, 0.72, -0.17]], 0.012, { seg: 6 }), builder.tube(brass, [[faceX + 0.12, 0.42, -0.36], [faceX + 0.14, 0.6, -0.33], [faceX + 0.1, 0.84, -0.34], [faceX + 0.06, 0.88, -0.6], [faceX + 0.03, 0.88, -0.9]], 9e-3, { seg: 6 }), builder.tube(brass, [[faceX + 0.1, 0.36, -0.82], [faceX + 0.1, 0.36, -0.93], [faceX + 0.06, 0.6, -0.96], [faceX + 0.04, 0.86, -0.96]], 0.012, { seg: 6 }), builder.box(builder.M("paint_red"), 0.04, 0.05, 0.05, faceX + 0.12, 0.6, -0.33, { r: 8e-3 });
  let panelZ = 0.55;
  builder.box(grey, 0.11, 0.56, 0.74, faceX + 0.055, 0.5, panelZ, { r: 0.012 }), builder.box(grey, 0.012, 0.5, 0.68, faceX + 0.114, 0.5, panelZ, { r: 4e-3 }), builder.add(darkSteel, place(planeGeometry(0.26, 0.11), faceX + 0.1215, 0.66, panelZ - 0.1, [0, PI_B / 2, 0])), builder.add(context.mats.emissive(16757850, 2.4), place(planeGeometry(0.15, 0.05), faceX + 0.122, 0.665, panelZ - 0.06, [0, PI_B / 2, 0]), null, true), builder.add(context.mats.emissive(5832570, 3), place(planeGeometry(0.014, 0.014), faceX + 0.122, 0.66, panelZ - 0.2, [0, PI_B / 2, 0]), null, true);
  for (let row = 0; row < 4; row++) for (let column = 0; column < 2; column++) builder.box(darkSteel, 8e-3, 0.03, 0.03, faceX + 0.122, 0.5 - column * 0.045, panelZ - 0.04 - row * 0.045, { r: 3e-3 });
  return builder.box(builder.M("paint_red"), 0.03, 0.09, 0.03, faceX + 0.13, 0.42, panelZ + 0.22, { r: 6e-3 }), builder.cyl(galvanized, 0.012, 0.012, 0.1, faceX + 0.124, 0.5, panelZ + 0.325, { seg: 6 }), builder.decal(decalMaterial(context, "hazard_voltage"), 0.11, faceX + 0.1215, 0.64, panelZ + 0.2, [0, PI_B / 2, 0]), builder.tube(rubber, [[faceX + 0.06, 0.78, panelZ + 0.2], [faceX + 0.06, 0.95, panelZ + 0.25], [faceX + 0.05, 1.4, panelZ + 0.5], [faceX + 0.05, 1.5, panelZ - 0]], 0.012, { seg: 5 }), builder.tube(rubber, [[faceX + 0.06, 0.78, panelZ - 0.2], [faceX + 0.06, 0.92, panelZ - 0.3], [faceX + 0.05, 0.93, -0.1]], 0.01, { seg: 5 }), builder.cyl(galvanized, 0.022, 0.022, 0.04, faceX + 0.06, 0.2, panelZ + 0.2, { seg: 8 }), builder.tube(rubber, [[faceX + 0.06, 0.2, panelZ + 0.2], [faceX + 0.08, 0.12, panelZ + 0.1], [faceX + 0.1, 0.16, panelZ - 0.15], [faceX + 0.1, 0.2, panelZ - 0.3], [faceX + 0.1, 0.13, panelZ - 0.36], [faceX + 0.09, 0.12, panelZ - 0.1], [faceX + 0.09, 0.14, panelZ + 0.05]], 0.016, { seg: 6 }), builder.box(builder.M("paint_blue"), 0.07, 0.07, 0.12, faceX + 0.09, 0.14, panelZ + 0.1, { r: 0.015 }), builder.decal(decalMaterial(context, "grime_streak"), 0.8, 0.2512, 0.5, -1.105, [0, PI_B / 2, 0], 0.08), options.flip || builder.pop(), finishProp(builder.group(), "reefer_unit", propSize("reefer_unit"), [{ min: [-0.25, 0, -1.15], max: [0.25, 2.3, 1.15], surface: "metal" }]);
}
var PI_C = Math.PI, AMBER_LIGHT = new THREE.Color(16752680), RED_LIGHT = new THREE.Color(16721940), WARM_LIGHT = new THREE.Color(16767392);
function buildRelayNode(context, options = {}) {
  let seed = options.seed | 0, offset = seed * 1.9, id = options.id || options.label || "ABC"[seed % 3], builder = new PropBuilder(context), doorBuilder = new PropBuilder(context), ledBuilder = new PropBuilder(context), spare = new PropBuilder(context), grey = builder.M("paint_grey", { vertexColors: true }), darkSteel = builder.M("steel_dark"), galvanized = builder.M("steel_galv"), aluminium = builder.M("aluminium"), rubber = builder.M("rubber"), concrete = builder.M("concrete", { vertexColors: true }), shade = (px, py, pz) => {
    let tone = (0.88 + 0.2 * valueNoise2(px * 3 + offset, py * 3 + pz * 2)) * (0.6 + 0.4 * smoothStep(0.16, 0.7, py));
    return [tone, tone, tone * 0.98];
  };
  builder.defCol.set(grey, shade), doorBuilder.defCol.set(grey, (px, py, pz) => {
    let tone = 0.9 + 0.14 * valueNoise2(px * 4 + offset, py * 3);
    return [tone, tone, tone];
  });
  let DARK = [0.035, 0.035, 0.04], EMISSIVE = { em: true };
  builder.box(concrete, 1.36, 0.16, 0.96, 0, 0.08, 0, { r: 0.025, col: (px, py, pz) => {
    let tone = 0.6 + 0.38 * smoothStep(0, 0.15, py) + 0.1 * valueNoise2(px * 5, pz * 5);
    return [tone, tone, tone * 0.97];
  } }), builder.decal(decalMaterial(context, "caution_stripes"), 0.1, 0, 0.085, 0.4815, null, 1.2);
  for (let sideX of [-1, 1]) for (let sideZ of [-1, 1]) builder.cyl(galvanized, 0.016, 0.016, 0.03, sideX * 0.44, 0.185, sideZ * 0.36, { seg: 6 }), builder.box(galvanized, 0.1, 0.012, 0.1, sideX * 0.44, 0.166, sideZ * 0.36, { r: 0 });
  let left = -0.5, right = 0.5, floorY = 0.18, roofY = 1.62, backZ = -0.3, frontZ = 0.3, wall = 0.025, midY = (floorY + roofY) / 2, height = roofY - floorY;
  builder.box(grey, 1, height, wall, 0, midY, backZ + wall / 2, { r: 6e-3 });
  for (let side of [-1, 1]) builder.box(grey, wall, height, 0.6, side * (0.5 - wall / 2), midY, 0, { r: 6e-3 });
  builder.box(grey, 1, wall, 0.6, 0, floorY + wall / 2, 0, { r: 6e-3 }), builder.box(grey, 1, wall, 0.6, 0, roofY - wall / 2, 0, { r: 6e-3 }), builder.box(grey, wall, height, 0.58, 0, midY, 0, { r: 4e-3 }), builder.box(grey, 1, 0.12, wall, 0, roofY - 0.06, frontZ - wall / 2, { r: 6e-3 }), builder.box(grey, 1, 0.07, wall, 0, floorY + 0.035, frontZ - wall / 2, { r: 6e-3 }), builder.box(darkSteel, 1.04, 0.04, 0.64, 0, floorY - 0.01, 0, { r: 8e-3 }), builder.box(grey, 1.12, 0.05, 0.74, 0, roofY + 0.025, 0.01, { r: 0.012 });
  for (let side of [-1, 1]) builder.tube(galvanized, [[side * 0.4 - 0.04, roofY + 0.05, 0.2], [side * 0.4 - 0.03, roofY + 0.1, 0.2], [side * 0.4 + 0.03, roofY + 0.1, 0.2], [side * 0.4 + 0.04, roofY + 0.05, 0.2]], 8e-3, { seg: 5 });
  let darkShade = (px, py, pz) => [0.16, 0.16, 0.17];
  builder.add(grey, place(planeGeometry(0.45, height - 0.06), -0.25, midY, backZ + wall + 2e-3), darkShade), builder.add(grey, place(planeGeometry(0.55, height - 0.06), left + wall + 2e-3, midY, 0, [0, PI_C / 2, 0]), darkShade), builder.add(grey, place(planeGeometry(0.55, height - 0.06), -wall / 2 - 2e-3, midY, 0, [0, -PI_C / 2, 0]), darkShade);
  for (let shelf = 0; shelf < 5; shelf++) {
    let y = 0.42 + shelf * 0.22;
    builder.box(darkSteel, 0.42, 0.17, 0.4, -0.25, y, -0.05, { r: 8e-3 }), builder.box(aluminium, 0.4, 0.02, 0.012, -0.25, y + 0.06, 0.152, { r: 0 });
    for (let index = 0; index < 4; index++) ledBuilder.add(EMISSIVE, place(planeGeometry(0.012, 0.012), -0.41 + index * 0.035, y - 0.04, 0.1512));
    for (let index = 0; index < 3; index++) builder.add(darkSteel, place(roundedPlate(0.03, 0.022, 2), -0.2 + index * 0.06, y - 0.03, 0.1512), DARK);
  }
  let cables = [rubber, rubber, rubber];
  for (let index = 0; index < 4; index++) builder.tube(cables[index % 3], [[-0.2 + index % 3 * 0.06, 0.39 + index * 0.22, 0.15], [-0.14 + index % 3 * 0.05, 0.36 + index * 0.22, 0.24], [-0.07, 0.55 + index * 0.22, 0.22], [-0.2 + (index + 1) % 3 * 0.06, 0.61 + index * 0.22, 0.15]], 7e-3, { seg: 5 });
  let doorWidth = 0.474, doorHeight = 1.3, doorY = 0.9, addDoor = (target, x, hingeRight) => {
    let cx = x + doorWidth / 2, z = 0;
    target.box(grey, doorWidth, doorHeight, 0.024, cx, doorY, z, { r: 6e-3 }), target.box(grey, doorWidth - 0.07, doorHeight - 0.07, 6e-3, cx, doorY, z + 0.013, { r: 3e-3 });
    for (let y of [doorY + 0.36, doorY - 0.4]) {
      target.add(grey, place(planeGeometry(doorWidth - 0.14, 0.3), cx, y, z + 0.0165), DARK);
      for (let slat = 0; slat < 7; slat++) target.box(grey, doorWidth - 0.13, 0.034, 5e-3, cx, y - 0.125 + slat * 0.042, z + 0.027, { r: 0, rot: [0.75, 0, 0] });
      target.box(grey, 0.02, 0.31, 0.02, cx - (doorWidth - 0.13) / 2, y, z + 0.022, { r: 3e-3 }), target.box(grey, 0.02, 0.31, 0.02, cx + (doorWidth - 0.13) / 2, y, z + 0.022, { r: 3e-3 });
    }
    let handleX = hingeRight ? x + 0.07 : x + doorWidth - 0.07;
    target.box(darkSteel, 0.045, 0.2, 0.02, handleX, doorY - 0.02, z + 0.026, { r: 6e-3 }), target.box(galvanized, 0.028, 0.13, 0.018, handleX, doorY + 0, z + 0.042, { r: 6e-3 }), target.cyl(galvanized, 0.012, 0.012, 0.012, handleX, doorY - 0.09, z + 0.04, { seg: 8, rot: [PI_C / 2, 0, 0] });
    let hingeX = hingeRight ? x + doorWidth : x;
    for (let y of [doorY - 0.5, doorY, doorY + 0.5]) target.cyl(galvanized, 0.011, 0.011, 0.09, hingeX, y, z + 0.016, { seg: 6 });
  };
  builder.push(poseMatrix(0, 0, frontZ - 4e-3)), addDoor(builder, 0.013, true), builder.decal(labelMaterial(context, "RELAY " + id, { color: "yellow", font: "stencil", distress: 0.15 }), 0.12, 0.013 + doorWidth / 2, doorY + 0.02, 0.018, null, doorWidth - 0.1), builder.decal(labelMaterial(context, "HARBORMASTER UPLINK", { color: "white", font: "sans", distress: 0.15 }), 0.034, 0.013 + doorWidth / 2, doorY - 0.1, 0.018, null, doorWidth - 0.1), builder.decal(decalMaterial(context, "hazard_voltage"), 0.13, 0.013 + doorWidth / 2 + 0.1, doorY + 0.14, 0.018, null), builder.pop();
  let doorPos = [-0.487, 0, frontZ - 4e-3];
  addDoor(doorBuilder, 0, false), doorBuilder.decal(decalMaterial(context, "hazard_general"), 0.13, doorWidth / 2, doorY + 0.1, 0.018, null), doorBuilder.box(grey, doorWidth - 0.1, 0.03, 0.014, doorWidth / 2, doorY + 0.55, -0.018, { r: 3e-3 }), doorBuilder.box(grey, doorWidth - 0.1, 0.03, 0.014, doorWidth / 2, doorY - 0.55, -0.018, { r: 3e-3 }), doorBuilder.box(grey, 0.03, 1.1, 0.014, 0.07, doorY, -0.018, { r: 3e-3 }), doorBuilder.box(grey, 0.03, 1.1, 0.014, doorWidth - 0.07, doorY, -0.018, { r: 3e-3 }), doorBuilder.box(darkSteel, 0.24, 0.3, 0.02, doorWidth / 2, doorY - 0.05, -0.02, { r: 4e-3 }), doorBuilder.add(labelMaterial(context, "WIRING DIAGRAM  SLT-R4", { color: "white", font: "sans", distress: 0.1 }).material, place(planeGeometry(0.2, 0.03), doorWidth / 2, doorY + 0.03, -0.0305, [0, PI_C, 0]), null, true);
  for (let y of [doorY + 0.36, doorY - 0.4]) doorBuilder.add(grey, place(planeGeometry(doorWidth - 0.14, 0.3), doorWidth / 2, y, -0.0125, [0, PI_C, 0]), DARK);
  doorBuilder.decal(labelMaterial(context, "ISOLATE BEFORE SERVICE", { color: "white", font: "sans", distress: 0.15 }), 0.03, doorWidth / 2, doorY - 0.03, 0.018, null, doorWidth - 0.1);
  for (let side of [-1, 1]) {
    builder.box(aluminium, 0.012, 0.98, 0.5, side * 0.506, 1.06, 0, { r: 3e-3 });
    for (let fin = -6; fin <= 6; fin++) builder.add(aluminium, place(boxGeometry(0.06, 0.94, 7e-3), side * 0.54, 1.06, fin * 0.038));
    builder.box(grey, 0.075, 0.03, 0.52, side * 0.54, 1.56, 0, { r: 6e-3 });
  }
  for (let index = 0; index < 3; index++) {
    let z = -0.17 + index * 0.17, y = 0.44 - index * 0.02, endX = 0.86 + index * 0.07;
    builder.tube(rubber, [[0.5, y, z], [0.6, y, z], [0.72 + index * 0.04, y - 0.06, z], [endX - 0.02, 0.16, z + 0.02], [endX, -0.03, z + 0.02]], 0.04, { seg: 8, tension: 0.4 }), builder.cyl(galvanized, 0.055, 0.055, 0.05, 0.515, y, z, { seg: 8, flat: true, rot: [0, 0, PI_C / 2] }), builder.cyl(galvanized, 0.06, 0.066, 0.03, endX, 0.015, z + 0.02, { seg: 8 });
  }
  builder.tube(rubber, [[-0.3, 0.35, backZ], [-0.3, 0.33, backZ - 0.1], [-0.34, 0.2, backZ - 0.2], [-0.5, 0.165, backZ - 0.3], [-0.9, 0.02, backZ - 0.36], [-1.5, 0.018, backZ - 0.2]], 0.022, { seg: 6 }), builder.box(darkSteel, 0.3, 0.22, 0.1, 0.2, 0.75, backZ - 0.05, { r: 0.012 }), builder.tube(rubber, [[0.2, 0.86, backZ - 0.06], [0.2, 1.2, backZ - 0.04], [-0.1, 1.55, backZ - 0.03], [-0.3, 1.66, -0.16]], 0.012, { seg: 5 });
  let mastX = -0.3, mastZ = -0.14, mastBase = roofY + 0.05, mastTop = 2.5, legs = [0, 1, 2].map((index) => [mastX + Math.cos(index * 2.094 + 0.52) * 0.085, mastZ + Math.sin(index * 2.094 + 0.52) * 0.085]);
  builder.box(galvanized, 0.24, 0.012, 0.24, mastX, mastBase + 6e-3, mastZ, { r: 0 });
  for (let index = 0; index < 3; index++) {
    let from = legs[index], to = legs[(index + 1) % 3];
    builder.bar(galvanized, [from[0], mastBase, from[1]], [from[0], mastTop, from[1]], 0.011, { seg: 6 });
    let sections = 5, rise = (mastTop - mastBase) / sections;
    for (let level = 0; level < sections; level++) builder.bar(galvanized, [from[0], mastBase + level * rise, from[1]], [to[0], mastBase + (level + 1) * rise, to[1]], 5e-3, { seg: 4 }), builder.bar(galvanized, [from[0], mastBase + (level + 1) * rise, from[1]], [to[0], mastBase + (level + 1) * rise, to[1]], 5e-3, { seg: 4 });
  }
  builder.cyl(galvanized, 0.11, 0.11, 0.014, mastX, mastTop + 7e-3, mastZ, { seg: 10 }), builder.cyl(darkSteel, 0.05, 0.06, 0.1, mastX, mastTop + 0.06, mastZ, { seg: 10 });
  let addAntenna = (x, z, tipY) => {
    builder.cyl(darkSteel, 0.016, 0.02, 0.07, x, roofY + 0.085, z, { seg: 8 }), builder.cyl(galvanized, 0.011, 0.011, 0.06, x, roofY + 0.15, z, { seg: 6 }), builder.bar(darkSteel, [x, roofY + 0.17, z], [x + 0.02, tipY, z - 0.015], 5e-3, { r2: 18e-4, seg: 5, caps: true });
  };
  addAntenna(0.4, -0.24, 3.15), addAntenna(0.26, -0.24, 2.72), builder.cyl(darkSteel, 0.03, 0.03, 0.26, 0.42, roofY + 0.18, 0.18, { seg: 8 }), builder.add(darkSteel, place(sphereGeometry(0.03, 8, 4, PI_C * 2, 0, PI_C / 2), 0.42, roofY + 0.31, 0.18));
  let dish = latheGeometry([[0, 0], [0.06, 6e-3], [0.12, 0.024], [0.18, 0.054], [0.215, 0.078], [0.222, 0.078], [0.185, 0.05], [0.12, 0.016], [0.06, -3e-3], [0, -0.01]], 18);
  dish.computeVertexNormals(), spare.add(aluminium, place(dish, 0, 0.3, 0.02, [PI_C / 2 - 0.12, 0, 0])), spare.cyl(aluminium, 0.022, 0.03, 0.2, 0, 0.1, 0, { seg: 8 }), spare.box(aluminium, 0.07, 0.1, 0.06, 0, 0.26, -0.02, { r: 0.01 });
  for (let index of [0.5, 2.6, 4.7]) spare.bar(aluminium, [Math.cos(index) * 0.2, 0.3 + Math.sin(index) * 0.2, 0.09], [0, 0.325, 0.25], 45e-4, { seg: 4 });
  spare.cyl(aluminium, 0.022, 0.016, 0.05, 0, 0.325, 0.25, { seg: 8, rot: [PI_C / 2, 0, 0] });
  let dishPos = [mastX, mastTop + 0.11, mastZ];
  builder.box(darkSteel, 0.9, 0.07, 0.03, 0, roofY - 0.06, frontZ + 0.012, { r: 8e-3 }), ledBuilder.add(EMISSIVE, place(planeGeometry(0.84, 0.036), 0, roofY - 0.06, frontZ + 0.0275));
  for (let index = 1; index < 6; index++) builder.add(darkSteel, place(boxGeometry(8e-3, 0.05, 6e-3), -0.42 + index * 0.14, roofY - 0.06, frontZ + 0.028));
  builder.box(darkSteel, 0.6, 0.06, 0.03, 0, roofY - 0.06, backZ - 0.012, { r: 8e-3 }), ledBuilder.add(EMISSIVE, place(planeGeometry(0.54, 0.03), 0, roofY - 0.06, backZ - 0.0275, [0, PI_C, 0]));
  for (let index of [-1, 1]) builder.box(darkSteel, 0.03, 1.2, 0.03, index * 0.5, 0.86, frontZ, { r: 8e-3, rot: [0, PI_C / 4, 0] }), ledBuilder.add(EMISSIVE, place(planeGeometry(0.014, 1.14), index * 0.5, 0.86, frontZ + 0.0215, [0, index * PI_C / 4, 0]).translate(index * 0.0152, 0, 0)), ledBuilder.add(EMISSIVE, place(planeGeometry(0.014, 0.9), index * 0.5715, 1.06, 0.262, [0, index * PI_C / 2, 0]));
  for (let index of [-1, 1]) builder.box(darkSteel, 0.03, 0.06, 0.46, index * 0.587, roofY - 0.01, 0, { r: 8e-3 }), ledBuilder.add(EMISSIVE, place(planeGeometry(0.4, 0.032), index * 0.6025, roofY - 0.01, 0, [0, index * PI_C / 2, 0]));
  builder.cyl(darkSteel, 0.028, 0.028, 0.02, mastX + 0.2, roofY + 0.06, mastZ, { seg: 8 }), builder.bar(galvanized, [mastX + 0.2, roofY + 0.06, mastZ], [mastX + 0.2, 2.64, mastZ], 9e-3, { seg: 6 }), ledBuilder.add(EMISSIVE, place(cylinderGeometry(0.045, 0.045, 0.1, 10), mastX + 0.2, 2.69, mastZ)), builder.cyl(darkSteel, 0.05, 0.05, 0.014, mastX + 0.2, 2.747, mastZ, { seg: 10 }), builder.cyl(darkSteel, 0.05, 0.05, 0.014, mastX + 0.2, 2.633, mastZ, { seg: 10 }), builder.decal(decalMaterial(context, "rust_run"), 0.5, 0.5135, 0.3, 0.2, [0, PI_C / 2, 0], 0.14), builder.decal(decalMaterial(context, "grime_streak"), 0.6, -0.2, 1.2, backZ - 1e-3, [0, PI_C, 0], 0.2);
  let group = builder.group(), dynamic = new THREE.Group();
  dynamic.userData.noMerge = true, dynamic.name = "relay_dynamic", group.add(dynamic);
  let lamp = context.mats.emissive(16752680, 4);
  lamp = lamp.clone();
  let lampMesh = new THREE.Mesh(mergeParts(ledBuilder.buckets.get(EMISSIVE).geos), lamp);
  lampMesh.userData.noMerge = true, dynamic.add(lampMesh);
  let doorMeshes = doorBuilder.group().children.slice();
  for (let door of doorMeshes) door.position.set(doorPos[0], doorPos[1], doorPos[2]), door.userData.noMerge = true, dynamic.add(door);
  let spinMeshes = spare.group().children.slice();
  for (let mesh of spinMeshes) mesh.position.set(dishPos[0], dishPos[1], dishPos[2]), mesh.userData.noMerge = true, dynamic.add(mesh);
  let color = new THREE.Color(), setLamp = (mesh, intensity) => {
    if (lamp.userData && typeof lamp.userData.setEmissive == "function") {
      lamp.userData.setEmissive(mesh, intensity);
      return;
    }
    lamp.emissive && lamp.emissive.isColor && lamp.isMeshStandardMaterial ? (lamp.emissive.copy(mesh), lamp.emissiveIntensity = intensity) : lamp.uniforms && lamp.uniforms.color && lamp.uniforms.color.value && lamp.uniforms.color.value.isColor ? (lamp.uniforms.color.value.copy(mesh).multiplyScalar(intensity), lamp.uniforms.intensity && (lamp.uniforms.intensity.value = 1)) : lamp.color && lamp.color.isColor && lamp.color.copy(mesh).multiplyScalar(intensity);
  }, state = "live", clock = seed % 7 * 0.9, cutTime = 0, spin = 0.7, doorAngle = 0, doorSpeed = 0, doorTarget = 0, data = group.userData;
  if (data.state = state, data.beacon = [mastX + 0.2, 2.68, mastZ], data.interact = [0, 1, 0.75], data.emissiveMaterial = lamp, data.level = 0, data.setState = (source) => {
    source !== "live" && source !== "cutting" && source !== "cut" || source !== state && (state = source, data.state = source, source === "cut" && (cutTime = 0, doorTarget = 1.32, doorSpeed = 2.5), source === "live" && (doorTarget = 0));
  }, data.update = (next) => {
    next = Math.min(next || 0, 0.1), clock += next;
    let level = 0, tint = AMBER_LIGHT, spinTarget = 0.7;
    if (state === "live") level = 5.5 + 3 * Math.sin(clock * 2.2);
    else if (state === "cutting") {
      let flash = Math.sin(clock * 2 * PI_C * 5.5) > 0;
      level = flash ? 9 : 0.5, tint = flash ? WARM_LIGHT : AMBER_LIGHT, spinTarget = 2.6 + Math.sin(clock * 9) * 1.5;
    } else if (cutTime += next, tint = RED_LIGHT, spinTarget = 0, cutTime < 0.3) level = 9;
    else if (cutTime < 2.6) {
      let fade = 1 - (cutTime - 0.3) / 2.3;
      level = 7 * fade * fade * (Math.sin(cutTime * 37) * Math.sin(cutTime * 13.3) > -0.2 ? 1 : 0.08);
    } else level = 0;
    if (data.level = level, setLamp(color.copy(tint), level), spin += (spinTarget - spin) * Math.min(1, next * (state === "cut" ? 1.6 : 3)), Math.abs(spin) > 1e-3) for (let part of spinMeshes) part.rotateY(spin * next);
    if (Math.abs(doorTarget - doorAngle) > 1e-4 || Math.abs(doorSpeed) > 1e-3) {
      doorSpeed += (-(doorAngle - doorTarget) * 30 - doorSpeed * 3.2) * next;
      let angle = doorAngle + doorSpeed * next;
      angle < 0 && (angle = 0, doorSpeed = Math.abs(doorSpeed) * 0.3), angle > 1.9 && (angle = 1.9, doorSpeed = -Math.abs(doorSpeed) * 0.4);
      let delta = angle - doorAngle;
      doorAngle = angle;
      for (let door of doorMeshes) door.rotateY(-delta);
    }
  }, options.state === "cut") {
    data.setState("cut");
    for (let dt = 0; dt < 80; dt++) data.update(0.05);
  } else options.state === "cutting" && data.setState("cutting"), data.update(0), state === "live" && setLamp(color.copy(AMBER_LIGHT), 6);
  return finishProp(group, "relay_node", PROP_SPECS.relay_node.slice(0, 3), [{ min: [-0.68, 0, -0.48], max: [0.68, 0.16, 0.48], surface: "concrete" }, { min: [-0.57, 0.16, -0.32], max: [0.57, 1.67, 0.33], surface: "metal" }, { min: [-0.42, 1.67, -0.26], max: [-0.18, 2.5, -0.02], surface: "metal", bulletOnly: true }]);
}
var PI_D = Math.PI, HALF_PI = Math.PI / 2, clampBetween = (value, min, max) => Math.min(max, Math.max(min, value));
function hash3(x, y, z) {
  let hashed = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647);
  return hashed = Math.imul(hashed ^ hashed >>> 13, 1274126177), ((hashed ^ hashed >>> 16) >>> 0) / 4294967296;
}
function valueNoise3(x, y = 0, z = 0) {
  let cellX = Math.floor(x), cellY = Math.floor(y), cellZ = Math.floor(z), fx = x - cellX, fy = y - cellY, fz = z - cellZ;
  fx = fx * fx * (3 - 2 * fx), fy = fy * fy * (3 - 2 * fy), fz = fz * fz * (3 - 2 * fz);
  let mix = (from, to, amount) => from + (to - from) * amount;
  return mix(mix(mix(hash3(cellX, cellY, cellZ), hash3(cellX + 1, cellY, cellZ), fx), mix(hash3(cellX, cellY + 1, cellZ), hash3(cellX + 1, cellY + 1, cellZ), fx), fy), mix(mix(hash3(cellX, cellY, cellZ + 1), hash3(cellX + 1, cellY, cellZ + 1), fx), mix(hash3(cellX, cellY + 1, cellZ + 1), hash3(cellX + 1, cellY + 1, cellZ + 1), fx), fy), fz);
}
function makeGeometry(positions, normals, uvs, indices) {
  let geometry = new THREE.BufferGeometry();
  return geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(positions), 3)), normals && geometry.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(normals), 3)), geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(uvs), 2)), indices && geometry.setIndex(indices), normals || geometry.computeVertexNormals(), geometry;
}
function latheProfile(points, segments = 16) {
  let count = points.length, positions = [], normals = [], uvs = [], indices = [], normalR = [], normalY = [], arcs = [], maxRadius = 0, arc = 0;
  for (let row = 0; row < count; row++) {
    let column = 0, ny = 0;
    if (row > 0) {
      let dr = points[row][0] - points[row - 1][0], dy = points[row][1] - points[row - 1][1], length = Math.hypot(dr, dy);
      length > 1e-6 && (column += dr / length, ny += dy / length, arc += length);
    }
    if (row < count - 1) {
      let dr = points[row + 1][0] - points[row][0], dy = points[row + 1][1] - points[row][1], length = Math.hypot(dr, dy);
      length > 1e-6 && (column += dr / length, ny += dy / length);
    }
    let nx = Math.hypot(column, ny) || 1;
    normalR.push(ny / nx), normalY.push(-column / nx), arcs.push(arc), maxRadius = Math.max(maxRadius, points[row][0]);
  }
  for (let row = 0; row < count; row++) for (let column = 0; column <= segments; column++) {
    let angle = column / segments * PI_D * 2, cos = Math.cos(angle), sin = Math.sin(angle);
    positions.push(points[row][0] * cos, points[row][1], points[row][0] * sin), normals.push(normalR[row] * cos, normalY[row], normalR[row] * sin), uvs.push(column / segments * PI_D * 2 * maxRadius, arcs[row]);
  }
  for (let row = 0; row < count - 1; row++) if (!(Math.hypot(points[row + 1][0] - points[row][0], points[row + 1][1] - points[row][1]) < 1e-6)) for (let column = 0; column < segments; column++) {
    let first = row * (segments + 1) + column, below = first + segments + 1, belowNext = below + 1, next = first + 1;
    points[row][0] > 1e-6 && indices.push(first, below, next), points[row + 1][0] > 1e-6 && indices.push(below, belowNext, next);
  }
  return makeGeometry(positions, normals, uvs, indices);
}
function chamferBoxGeometry(width, height, depth, bevel = 8e-3, anchor = "center") {
  let half = [width / 2, height / 2, depth / 2];
  bevel = Math.min(bevel, half[0] * 0.9, half[1] * 0.9, half[2] * 0.9);
  let positions = [], normals = [], uvs = [], indices = [];
  for (let corner = 0; corner < 8; corner++) for (let axis = 0; axis < 3; axis++) {
    let signs = [corner & 1 ? 1 : -1, corner & 2 ? 1 : -1, corner & 4 ? 1 : -1], point = [0, 1, 2].map((k) => signs[k] * (half[k] - (k !== axis ? bevel : 0)));
    positions.push(point[0], point[1], point[2]), normals.push(axis === 0 ? signs[0] : 0, axis === 1 ? signs[1] : 0, axis === 2 ? signs[2] : 0), axis === 0 ? uvs.push(point[2], point[1]) : axis === 1 ? uvs.push(point[0], point[2]) : uvs.push(point[0], point[1]);
  }
  let vertexIndex = (first, second) => first * 3 + second, addTriangle = (first, second, third, nx, ny, nz) => {
    let abx = positions[second * 3] - positions[first * 3], aby = positions[second * 3 + 1] - positions[first * 3 + 1], abz = positions[second * 3 + 2] - positions[first * 3 + 2], acx = positions[third * 3] - positions[first * 3], acy = positions[third * 3 + 1] - positions[first * 3 + 1], acz = positions[third * 3 + 2] - positions[first * 3 + 2];
    (aby * acz - abz * acy) * nx + (abz * acx - abx * acz) * ny + (abx * acy - aby * acx) * nz >= 0 ? indices.push(first, second, third) : indices.push(first, third, second);
  };
  for (let axis = 0; axis < 3; axis++) {
    let axisB = (axis + 1) % 3, axisC = (axis + 2) % 3;
    for (let side of [0, 1]) {
      let corners = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([sb, sc]) => side << axis | sb << axisB | sc << axisC), normal = [0, 0, 0];
      normal[axis] = side ? 1 : -1, addTriangle(vertexIndex(corners[0], axis), vertexIndex(corners[1], axis), vertexIndex(corners[2], axis), ...normal), addTriangle(vertexIndex(corners[0], axis), vertexIndex(corners[2], axis), vertexIndex(corners[3], axis), ...normal);
    }
    for (let side of [0, 1]) for (let sideC of [0, 1]) {
      let base = side << axisB | sideC << axisC, end = base | 1 << axis, normal2 = [0, 0, 0];
      normal2[axisB] = side ? 1 : -1, normal2[axisC] = sideC ? 1 : -1, addTriangle(vertexIndex(base, axisB), vertexIndex(end, axisB), vertexIndex(end, axisC), ...normal2), addTriangle(vertexIndex(base, axisB), vertexIndex(end, axisC), vertexIndex(base, axisC), ...normal2);
    }
  }
  for (let corner = 0; corner < 8; corner++) addTriangle(vertexIndex(corner, 0), vertexIndex(corner, 1), vertexIndex(corner, 2), corner & 1 ? 1 : -1, corner & 2 ? 1 : -1, corner & 4 ? 1 : -1);
  let geometry = makeGeometry(positions, normals, uvs, indices);
  return anchor === "bottom" && geometry.translate(0, height / 2, 0), geometry;
}
function roundedBoxGeometry(width, height, depth, radius = 0.03, widthSegments = 3, heightSegments = 3, depthSegments = 3, anchor = "center") {
  let geometry = new THREE.BoxGeometry(width, height, depth, widthSegments, heightSegments, depthSegments), positions = geometry.attributes.position, normals = geometry.attributes.normal, uvs = geometry.attributes.uv, halfW = width / 2, halfH = height / 2, halfD = depth / 2;
  radius = Math.min(radius, halfW * 0.95, halfH * 0.95, halfD * 0.95);
  let spread = (value, half, segments) => {
    if (Math.abs(value) > half - 1e-6 || segments < 3) return value;
    let step = 2 * half / segments;
    return value * (half - radius) / (half - step);
  }, direction = new THREE.Vector3();
  for (let index = 0; index < positions.count; index++) {
    let px = spread(positions.getX(index), halfW, widthSegments), py = spread(positions.getY(index), halfH, heightSegments), pz = spread(positions.getZ(index), halfD, depthSegments), coreX = clampBetween(px, -(halfW - radius), halfW - radius), coreY = clampBetween(py, -(halfH - radius), halfH - radius), coreZ = clampBetween(pz, -(halfD - radius), halfD - radius);
    direction.set(px - coreX, py - coreY, pz - coreZ), (Math.abs(px) > halfW - 1e-5 ? 1 : 0) + (Math.abs(py) > halfH - 1e-5 ? 1 : 0) + (Math.abs(pz) > halfD - 1e-5 ? 1 : 0) >= 2 && direction.lengthSq() > 1e-12 && (direction.normalize(), px = coreX + direction.x * radius, py = coreY + direction.y * radius, pz = coreZ + direction.z * radius, normals.setXYZ(index, direction.x, direction.y, direction.z)), positions.setXYZ(index, px, py, pz);
    let ax = Math.abs(normals.getX(index)), ay = Math.abs(normals.getY(index)), az = Math.abs(normals.getZ(index));
    ax >= ay && ax >= az ? uvs.setXY(index, pz, py) : ay >= ax && ay >= az ? uvs.setXY(index, px, pz) : uvs.setXY(index, px, py);
  }
  return anchor === "bottom" && geometry.translate(0, height / 2, 0), geometry;
}
function deformVertices(geometry, deform) {
  let positions = geometry.attributes.position, point = new THREE.Vector3();
  for (let index = 0; index < positions.count; index++) point.fromBufferAttribute(positions, index), deform(point, index), positions.setXYZ(index, point.x, point.y, point.z);
  return geometry;
}
function smoothNormals(geometry) {
  let positions = geometry.attributes.position, indices = geometry.index, count = positions.count, sums = /* @__PURE__ */ new Map(), keyOf = (index) => Math.round(positions.getX(index) * 2e3) + "," + Math.round(positions.getY(index) * 2e3) + "," + Math.round(positions.getZ(index) * 2e3), keys = new Array(count);
  for (let index = 0; index < count; index++) keys[index] = keyOf(index);
  let pa = new THREE.Vector3(), pb = new THREE.Vector3(), pc = new THREE.Vector3(), total = indices ? indices.count : count;
  for (let index = 0; index < total; index += 3) {
    let ia = indices ? indices.getX(index) : index, ib = indices ? indices.getX(index + 1) : index + 1, ic = indices ? indices.getX(index + 2) : index + 2;
    pa.fromBufferAttribute(positions, ia), pb.fromBufferAttribute(positions, ib), pc.fromBufferAttribute(positions, ic), pb.sub(pa), pc.sub(pa), pb.cross(pc);
    for (let vertex of [ia, ib, ic]) {
      let sum = sums.get(keys[vertex]);
      sum || (sum = [0, 0, 0], sums.set(keys[vertex], sum)), sum[0] += pb.x, sum[1] += pb.y, sum[2] += pb.z;
    }
  }
  let normals = new Float32Array(count * 3);
  for (let index = 0; index < count; index++) {
    let sum = sums.get(keys[index]) || [0, 1, 0], length = Math.hypot(sum[0], sum[1], sum[2]) || 1;
    normals[index * 3] = sum[0] / length, normals[index * 3 + 1] = sum[1] / length, normals[index * 3 + 2] = sum[2] / length;
  }
  return geometry.setAttribute("normal", new THREE.BufferAttribute(normals, 3)), geometry;
}
function flipGeometry(geometry) {
  if (geometry.index) {
    let array = geometry.index.array;
    for (let offset = 0; offset < array.length; offset += 3) {
      let temp = array[offset + 1];
      array[offset + 1] = array[offset + 2], array[offset + 2] = temp;
    }
  } else for (let name of Object.keys(geometry.attributes)) {
    let attribute = geometry.attributes[name], size = attribute.itemSize, array = attribute.array;
    for (let vertex = 0; vertex < attribute.count; vertex += 3) for (let component = 0; component < size; component++) {
      let temp = array[(vertex + 1) * size + component];
      array[(vertex + 1) * size + component] = array[(vertex + 2) * size + component], array[(vertex + 2) * size + component] = temp;
    }
  }
  let normals = geometry.attributes.normal.array;
  for (let index = 0; index < normals.length; index++) normals[index] = -normals[index];
  return geometry;
}
function removeGroup(geometry, groupIndex) {
  let group = geometry.groups[groupIndex];
  if (!group) return geometry;
  let indices = Array.from(geometry.index.array);
  indices.splice(group.start, group.count), geometry.setIndex(indices);
  for (let other of geometry.groups) other.start > group.start && (other.start -= group.count);
  return group.count = 0, geometry;
}
var strutQuat = new THREE.Quaternion(), UP_AXIS = new THREE.Vector3(0, 1, 0), strutDirection = new THREE.Vector3(), strutMatrix = new THREE.Matrix4();
function strutGeometry(from, to, radius = 0.02, segments = 6, capped = false, radiusTop = radius) {
  strutDirection.set(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
  let length = strutDirection.length();
  strutDirection.normalize();
  let geometry = cylinderGeometry(radiusTop, radius, length, segments, !capped);
  return strutQuat.setFromUnitVectors(UP_AXIS, strutDirection), strutMatrix.compose(new THREE.Vector3((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2), strutQuat, new THREE.Vector3(1, 1, 1)), geometry.applyMatrix4(strutMatrix), geometry;
}
function extrudeOutline(points, depth, { soft: soft = 0.6, caps: caps = true } = {}) {
  let count = points.length, positions = [], normals = [], uvs = [], indices = [], halfDepth = depth / 2, edgeNormals = [], perimeter = 0, arcs = [0];
  for (let index = 0; index < count; index++) {
    let from = points[index], to = points[(index + 1) % count], dx = to[0] - from[0], dy = to[1] - from[1], length = Math.hypot(dx, dy) || 1;
    edgeNormals.push([dy / length, -dx / length]), perimeter += length, arcs.push(perimeter);
  }
  let vertexNormal = (edge, neighbor) => {
    let own = edgeNormals[edge], other = edgeNormals[(neighbor + count) % count];
    if (own[0] * other[0] + own[1] * other[1] > Math.cos(soft)) {
      let sx = own[0] + other[0], sy = own[1] + other[1], length = Math.hypot(sx, sy) || 1;
      return [sx / length, sy / length];
    }
    return own;
  };
  for (let index = 0; index < count; index++) {
    let from = points[index], to = points[(index + 1) % count], normalFrom = vertexNormal(index, index - 1), normalTo = vertexNormal(index, index + 1), base = positions.length / 3;
    positions.push(from[0], from[1], halfDepth, from[0], from[1], -halfDepth, to[0], to[1], -halfDepth, to[0], to[1], halfDepth), normals.push(normalFrom[0], normalFrom[1], 0, normalFrom[0], normalFrom[1], 0, normalTo[0], normalTo[1], 0, normalTo[0], normalTo[1], 0), uvs.push(arcs[index], halfDepth, arcs[index], -halfDepth, arcs[index + 1], -halfDepth, arcs[index + 1], halfDepth), indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  if (caps) {
    let triangles = THREE.ShapeUtils.triangulateShape(points.map((point) => new THREE.Vector2(point[0], point[1])), []);
    for (let side of [1, -1]) {
      let base = positions.length / 3;
      for (let point2 of points) positions.push(point2[0], point2[1], side * halfDepth), normals.push(0, 0, side), uvs.push(point2[0], point2[1]);
      for (let tri of triangles) side > 0 ? indices.push(base + tri[0], base + tri[1], base + tri[2]) : indices.push(base + tri[0], base + tri[2], base + tri[1]);
    }
  }
  return makeGeometry(positions, normals, uvs, indices);
}
function ribbonGeometry(points, offset, doubleSided = true) {
  let count = points.length, positions = [], uvs = [], indices = [], arc = 0, width = Math.hypot(offset[0], offset[1], offset[2]) * 2;
  for (let index = 0; index < count; index++) index && (arc += Math.hypot(points[index][0] - points[index - 1][0], points[index][1] - points[index - 1][1], points[index][2] - points[index - 1][2])), positions.push(points[index][0] - offset[0], points[index][1] - offset[1], points[index][2] - offset[2], points[index][0] + offset[0], points[index][1] + offset[1], points[index][2] + offset[2]), uvs.push(arc, 0, arc, width);
  for (let index = 0; index < count - 1; index++) {
    let base = index * 2;
    indices.push(base, base + 1, base + 3, base, base + 3, base + 2);
  }
  let front = makeGeometry(positions, null, uvs, indices);
  if (!doubleSided) return front;
  let back = front.clone(), indices2 = back.index.array;
  for (let index = 0; index < indices2.length; index += 3) {
    let base = indices2[index + 1];
    indices2[index + 1] = indices2[index + 2], indices2[index + 2] = base;
  }
  let normals = back.attributes.normal.array;
  for (let index = 0; index < normals.length; index++) normals[index] = -normals[index];
  return mergeParts([front, back]);
}
function flatPlane(width, height) {
  return new THREE.PlaneGeometry(width, height);
}
function curvedPlane(radius, arcWidth, height, segments = 4) {
  let positions = [], normals = [], uvs = [], indices = [];
  for (let index = 0; index <= segments; index++) {
    let angle = (index / segments - 0.5) * arcWidth / radius, sin = Math.sin(angle), cos = Math.cos(angle);
    positions.push(radius * sin, -height / 2, radius * cos, radius * sin, height / 2, radius * cos), normals.push(sin, 0, cos, sin, 0, cos), uvs.push(index / segments, 0, index / segments, 1);
  }
  for (let index = 0; index < segments; index++) {
    let angle = index * 2;
    indices.push(angle, angle + 2, angle + 3, angle, angle + 3, angle + 1);
  }
  return makeGeometry(positions, normals, uvs, indices);
}
function torusGeometry(radius, tube, radialSegments = 6, tubularSegments = 12, arc = PI_D * 2) {
  let geometry = new THREE.TorusGeometry(radius, tube, radialSegments, tubularSegments, arc), uvs = geometry.attributes.uv;
  for (let index = 0; index < uvs.count; index++) uvs.setXY(index, uvs.getX(index) * arc * radius, uvs.getY(index) * 2 * PI_D * tube);
  return geometry;
}
function ballGeometry(radius, widthSegments = 8, heightSegments = 6) {
  let geometry = new THREE.SphereGeometry(radius, widthSegments, heightSegments), uvs = geometry.attributes.uv;
  for (let index = 0; index < uvs.count; index++) uvs.setXY(index, uvs.getX(index) * 2 * PI_D * radius, uvs.getY(index) * PI_D * radius);
  return geometry;
}
function tintVertices(geometry, tint) {
  let count = geometry.attributes.position.count, colors = geometry.attributes.color;
  if (colors || (colors = new THREE.BufferAttribute(new Float32Array(count * 3).fill(1), 3), geometry.setAttribute("color", colors)), tint === 1 || tint == null) return geometry;
  let array = colors.array;
  if (typeof tint == "function") {
    let positions = geometry.attributes.position;
    for (let index = 0; index < count; index++) {
      let value = tint(positions.getX(index), positions.getY(index), positions.getZ(index));
      typeof value == "number" ? (array[index * 3] *= value, array[index * 3 + 1] *= value, array[index * 3 + 2] *= value) : (array[index * 3] *= value[0], array[index * 3 + 1] *= value[1], array[index * 3 + 2] *= value[2]);
    }
    return geometry;
  }
  let red = typeof tint == "number" ? tint : tint[0], green = typeof tint == "number" ? tint : tint[1], blue = typeof tint == "number" ? tint : tint[2];
  for (let index = 0; index < count; index++) array[index * 3] *= red, array[index * 3 + 1] *= green, array[index * 3 + 2] *= blue;
  return geometry;
}
var PAINT_VARIANTS = { red: ["paint_red", 1], blue: ["paint_blue", 1], green: ["paint_green", 1], yellow: ["paint_yellow", 1], orange: ["paint_orange", 1], white: ["paint_white", 1], grey: ["paint_grey", 1], teal: ["paint_teal", 1], rust: ["steel_rust", 1], black: ["paint_grey", [0.2, 0.2, 0.22]], olive: ["paint_green", [0.75, 0.8, 0.45]] };
function pickPaint(name, fallback = "blue") {
  return PAINT_VARIANTS[name] || PAINT_VARIANTS[fallback];
}
var unusedMatrix = new THREE.Matrix4(), kitQuat = new THREE.Quaternion(), kitEuler = new THREE.Euler(), kitPosition = new THREE.Vector3(), kitScale = new THREE.Vector3();
function transformMatrix({ p: position = [0, 0, 0], r: rotation = [0, 0, 0], s: scale = 1 } = {}) {
  return kitEuler.set(rotation[0], rotation[1], rotation[2]), kitQuat.setFromEuler(kitEuler), kitPosition.set(position[0], position[1], position[2]), typeof scale == "number" ? kitScale.set(scale, scale, scale) : kitScale.set(scale[0], scale[1], scale[2]), new THREE.Matrix4().compose(kitPosition, kitQuat, kitScale);
}
var PropKit = class {
  constructor(context, name, seed = 1) {
    this.G = context, this.name = name, this.seed = Math.abs(seed | 0), this.rng = seededRng((this.seed + 1) * 7919 + name.length * 131), this.b = /* @__PURE__ */ new Map(), this.stack = [new THREE.Matrix4()];
  }
  push(transform) {
    return this.stack.push(this.stack[this.stack.length - 1].clone().multiply(transformMatrix(transform))), this;
  }
  pop() {
    return this.stack.pop(), this;
  }
  mat(name, options) {
    return this.G.mats.get(name, { vertexColors: true, ...options || {} });
  }
  add(material, geometry, transform, tint = 1, { raw: raw = false, cast: cast = true } = {}) {
    let resolved = typeof material == "string" ? this.mat(material) : material;
    transform && transformGeometry(geometry, transform), geometry.applyMatrix4(this.stack[this.stack.length - 1]), raw || tintVertices(geometry, tint);
    let key = resolved.uuid + (cast ? "c" : "n"), bucket = this.b.get(key);
    return bucket || (bucket = { mat: resolved, geos: [], raw: raw, cast: cast }, this.b.set(key, bucket)), bucket.geos.push(geometry), this;
  }
  decal(decal, width, transform, height) {
    return this.add(decal.material, flatPlane(width, height || width / (decal.aspect || 1)), transform, 1, { raw: true, cast: false });
  }
  label(text, style, width, height, transform) {
    let label = this.G.mats.label(text, style), fitted = Math.min(width, height * (label.aspect || 1));
    return this.add(label.material, flatPlane(fitted, fitted / (label.aspect || 1)), transform, 1, { raw: true, cast: false });
  }
  cdecal(decal, radius, arcWidth, transform, height) {
    return this.add(decal.material, curvedPlane(radius, arcWidth, height || arcWidth / (decal.aspect || 1)), transform, 1, { raw: true, cast: false });
  }
  finish({ size: size, colliders: colliders, grime: grime = 1, surface: surface } = {}) {
    let group = new THREE.Group(), offset = this.seed * 3.71;
    for (let bucket of this.b.values()) {
      let geometry = mergeParts(bucket.geos);
      if (!bucket.raw && grime > 0 && geometry.attributes.color) {
        let positions = geometry.attributes.position, normals = geometry.attributes.normal, colors = geometry.attributes.color.array;
        for (let index = 0; index < positions.count; index++) {
          let px = positions.getX(index), py = positions.getY(index), pz = positions.getZ(index), ny = normals.getY(index), noiseA = valueNoise3(px * 1.9 + offset, py * 1.9, pz * 1.9 + 5.3), noiseB = valueNoise3(px * 9 + 2.1, py * 9 + offset, pz * 9), shade = (0.82 + 0.18 * noiseA) * (0.92 + 0.08 * noiseB) * (0.76 + 0.24 * clampBetween(ny * 0.6 + 0.62, 0, 1)), low = clampBetween(1 - py / 0.2, 0, 1);
          shade *= 1 - 0.42 * low * low * (0.55 + 0.45 * noiseB), shade = 1 + (shade - 1) * grime, colors[index * 3] *= shade, colors[index * 3 + 1] *= shade * (1 - 0.05 * low * grime), colors[index * 3 + 2] *= shade * (1 - 0.12 * low * grime);
        }
      }
      let mesh = new THREE.Mesh(geometry, bucket.mat);
      mesh.castShadow = bucket.cast, mesh.receiveShadow = true, group.add(mesh);
    }
    let spec = PROP_SPECS[this.name] || [1, 1, 1, "", "metal"], dims = size || [spec[0], spec[1], spec[2]];
    return group.userData.size = dims, group.userData.colliders = colliders || [{ min: [-dims[0] / 2, 0, -dims[2] / 2], max: [dims[0] / 2, dims[1], dims[2] / 2], surface: surface || spec[4] }], group;
  }
};
var prototypeCache = /* @__PURE__ */ new WeakMap();
function cloneCached(context, key, build) {
  let map = prototypeCache.get(context.mats);
  if (!map) {
    map = /* @__PURE__ */ new Map();
    prototypeCache.set(context.mats, map);
  }
  let proto = map.get(key);
  if (!proto) {
    proto = build();
    map.set(key, proto);
  }
  return proto.clone(true);
}
var smoothStepUnit = (edge0, edge1, x) => {
  let ratio = clampBetween((x - edge0) / (edge1 - edge0), 0, 1);
  return ratio * ratio * (3 - 2 * ratio);
};
function offsetPlane(width, height, offsetU = 0, offsetV = 0) {
  let geometry = new THREE.PlaneGeometry(width, height), uvs = geometry.attributes.uv, positions = geometry.attributes.position;
  for (let index = 0; index < uvs.count; index++) uvs.setXY(index, positions.getX(index) + offsetU, positions.getY(index) + offsetV);
  return geometry;
}
var FACE_ROTATIONS = { pz: [0, 0, 0], nz: [0, PI_D, 0], px: [0, HALF_PI, 0], nx: [0, -HALF_PI, 0] };
function barrelProfile(open) {
  let profile = [[0, 0.016], [0.262, 0.016], [0.262, 0.016], [0.268, 2e-3], [0.288, 0], [0.295, 8e-3], [0.295, 0.022], [0.284, 0.034]];
  for (let ridge of [0.305, 0.595]) profile.push([0.283, ridge - 0.03], [0.291, ridge - 0.018], [0.297, ridge], [0.291, ridge + 0.018], [0.283, ridge + 0.03]);
  return profile.push([0.284, 0.866], [0.295, 0.878], [0.295, 0.892], [0.288, 0.9], [0.268, 0.898]), open ? profile.push([0.268, 0.898], [0.272, 0.888], [0.272, 0.03], [0.272, 0.03], [0, 0.03]) : profile.push([0.262, 0.884], [0.262, 0.884], [0, 0.884]), profile;
}
function buildBarrel(context, options, seed) {
  let kit = new PropKit(context, "barrel", seed), random = kit.rng, segments = 22, [paint, paintTint] = pickPaint(options.color, "blue");
  options.lying && kit.push({ p: [-0.45, 0.297, 0], r: [0, 0, -HALF_PI] });
  let body = latheProfile(barrelProfile(!!options.open), segments), dents = [];
  for (let index = 0; index < 2 + seed % 2; index++) dents.push([random() * PI_D * 2, random.range(0.12, 0.78), random.range(0.07, 0.13), random.range(6e-3, 0.014)]);
  deformVertices(body, (point) => {
    let radius = Math.hypot(point.x, point.z);
    if (radius < 0.27) return;
    let angle = Math.atan2(point.z, point.x);
    for (let dent of dents) {
      let delta = Math.abs(angle - dent[0]) % (PI_D * 2);
      delta > PI_D && (delta = PI_D * 2 - delta);
      let distance = Math.hypot(delta * 0.285, point.y - dent[1]);
      if (distance < dent[2]) {
        let scale = 1 - dent[3] * (0.5 + 0.5 * Math.cos(PI_D * distance / dent[2])) / radius;
        point.x *= scale, point.z *= scale;
      }
    }
  }), body.computeVertexNormals();
  let normals = body.attributes.normal, rings = body.attributes.position.count / (segments + 1);
  for (let ring = 0; ring < rings; ring++) {
    let start = ring * (segments + 1), end = start + segments, nx = normals.getX(start) + normals.getX(end), ny = normals.getY(start) + normals.getY(end), nz = normals.getZ(start) + normals.getZ(end), length = Math.hypot(nx, ny, nz) || 1;
    normals.setXYZ(start, nx / length, ny / length, nz / length), normals.setXYZ(end, nx / length, ny / length, nz / length);
  }
  let noiseOffset = seed * 2.37, rusty = options.color === "rust";
  return kit.add(paint, body, null, (px, py, pz) => {
    let radius = Math.hypot(px, pz), angle = Math.atan2(pz, px);
    if (radius < 0.27) {
      let shade = py > 0.5 ? 0.62 + 0.3 * valueNoise3(px * 9 + noiseOffset, pz * 9) : 0.6;
      return [shade, shade, shade];
    }
    let rust = Math.pow(valueNoise3(angle * 2.6 + noiseOffset, 3.1), 2.2), ribDistance = py > 0.6 ? (0.88 - py) / 0.28 : py > 0.31 ? (0.6 - py) / 0.29 : (0.31 - py) / 0.31, darken = 1 - 0.55 * rust * (1 - 0.6 * clampBetween(ribDistance, 0, 1)), chip = (radius > 0.289 ? 1 : 0) * (0.35 + 0.65 * valueNoise3(angle * 7 + noiseOffset, py * 20)), color = [darken * (1 - 0.25 * chip), darken * (1 - 0.42 * chip), darken * (1 - 0.55 * chip)];
    return typeof paintTint != "number" && (color[0] *= paintTint[0], color[1] *= paintTint[1], color[2] *= paintTint[2]), color;
  }), options.open || (kit.add("steel_galv", cylinderGeometry(0.036, 0.038, 0.016, 8), { p: [0.17, 0.891, 0.02] }, 0.8), kit.add("steel_galv", cylinderGeometry(0.017, 0.018, 0.014, 8), { p: [-0.16, 0.89, -0.08] }, 0.8)), !rusty && seed % 3 !== 2 && kit.cdecal(context.mats.decal("hazard_flammable"), 0.2855, 0.15, { p: [0, 0.455, 0], r: [0, 0.9 + seed, 0] }), seed % 2 === 0 && kit.cdecal(context.mats.label("UN 1202", { color: rusty || options.color === "white" || options.color === "yellow" ? "black" : "white", font: "stencil", distress: 0.5 }), 0.2855, 0.2, { p: [0, 0.74, 0], r: [0, 2.6 + seed, 0] }), kit.finish(options.lying ? { size: [0.9, 0.6, 0.6] } : {});
}
function addPalletBoards(kit, random, { broken: broken = false, stamp: stamp = true, bevel: bevel = false } = {}) {
  let board = bevel ? (color, variation, corner) => chamferBoxGeometry(color, variation, corner, 4e-3) : (color, variation, corner) => boxGeometry(color, variation, corner), woodTint = () => {
    let value = random.range(0.62, 1), warm = random.range(0.9, 1);
    return [value, value * (0.93 + 0.07 * warm), value * (0.82 + 0.18 * warm)];
  }, jitter = (range = 3e-3) => random.range(-range, range);
  for (let [z, width] of [[-0.45, 0.1], [0, 0.145], [0.45, 0.1]]) kit.add("wood_pallet", board(1.2, 0.022, width), { p: [jitter(), 0.011, z + jitter()], r: [0, jitter(6e-3), 0] }, woodTint());
  let outline = (width, depth, chamfer = 0.012) => [[-width / 2 + chamfer, -depth / 2], [width / 2 - chamfer, -depth / 2], [width / 2, -depth / 2 + chamfer], [width / 2, depth / 2 - chamfer], [width / 2 - chamfer, depth / 2], [-width / 2 + chamfer, depth / 2], [-width / 2, depth / 2 - chamfer], [-width / 2, -depth / 2 + chamfer]];
  for (let x of [-0.5275, 0, 0.5275]) for (let z of [-0.45, 0, 0.45]) kit.add("wood_pallet", extrudeOutline(outline(0.145, z === 0 ? 0.145 : 0.1), 0.078, { caps: false, soft: 0 }), { p: [x + jitter(), 0.061, z + jitter()], r: [-HALF_PI, jitter(0.03), 0] }, woodTint().map((channel) => channel * 0.8));
  for (let x of [-0.5275, 0, 0.5275]) kit.add("wood_pallet", board(0.145, 0.022, 1), { p: [x + jitter(), 0.111, jitter()], r: [0, jitter(6e-3), 0] }, woodTint());
  if ([[-0.4275, 0.145], [-0.215, 0.1], [0, 0.145], [0.215, 0.1], [0.4275, 0.145]].forEach(([z, width], index) => {
    broken && index === 3 || kit.add("wood_pallet", board(1.2, 0.022, width), { p: [jitter(), 0.133, z + jitter(6e-3)], r: [jitter(4e-3), jitter(8e-3), 0] }, woodTint());
  }), stamp) {
    let stampLabel = kit.G.mats.label("EUR", { color: "black", font: "sans", distress: 0.6 });
    kit.decal(stampLabel, 0.085, { p: [-0.5275, 0.062, 0.5015] }), kit.decal(stampLabel, 0.085, { p: [0.5275, 0.062, -0.5015], r: [0, PI_D, 0] });
  }
}
function buildPallet(context, options, seed) {
  let kit = new PropKit(context, "pallet", seed);
  return addPalletBoards(kit, kit.rng, { broken: !!options.broken, bevel: true }), kit.finish();
}
function buildPalletStack(context, options) {
  let kit = new PropKit(context, "pallet_stack", options.seed || 0), random = kit.rng, count = clampBetween(options.count | 0 || 8, 1, 12);
  for (let index = 0; index < count; index++) {
    let top = index === count - 1;
    kit.push({ p: [index ? random.range(-0.028, 0.028) : 0, index * 0.144, index ? random.range(-0.022, 0.022) : 0], r: [0, random.range(-0.035, 0.035) + (random() < 0.3 ? PI_D : 0) + (top ? random.range(-0.06, 0.06) : 0), 0] }), addPalletBoards(kit, random, { broken: !top && random() < 0.2, stamp: index % 3 === 0, bevel: top }), kit.pop();
  }
  return kit.finish({ size: [1.2, count * 0.144, 1] });
}
function addCrate(kit, width, height, depth, { detail: detail = true, label: label = "FRAGILE", code: code = "B4-117", skids: skids = true } = {}) {
  let random = kit.rng, context = kit.G, board = 0.022, rail = 0.07, skidHeight = skids ? 0.07 : 0, bodyHeight = height - skidHeight, midY = skidHeight + bodyHeight / 2, woodTint = (z = 1) => {
    let value = random.range(0.7, 1) * z;
    return [value, value * random.range(0.92, 1), value * random.range(0.82, 0.95)];
  }, plank = detail ? (sx, sy, sz) => chamferBoxGeometry(sx, sy, sz, 4e-3) : (sx, sy, sz) => boxGeometry(sx, sy, sz);
  if (skids) for (let x of [-(width / 2 - 0.13), 0, width / 2 - 0.13]) kit.add("wood_pallet", chamferBoxGeometry(0.09, skidHeight, depth - 0.02, 6e-3), { p: [x, skidHeight / 2, 0] }, woodTint(0.6));
  kit.add("wood_dark", boxGeometry(width - 2 * board - 0.012, bodyHeight - board - 0.012, depth - 2 * board - 0.012), { p: [0, skidHeight + (bodyHeight - board - 0.012) / 2 + 2e-3, 0] }, 0.25);
  let rows = Math.max(3, Math.round(bodyHeight / 0.125)), rowHeight = bodyHeight / rows;
  for (let row = 0; row < rows; row++) {
    let y = skidHeight + rowHeight * (row + 0.5);
    for (let [face, span, offset] of [["pz", width, depth / 2 - board], ["nz", width, depth / 2 - board], ["px", depth, width / 2 - board], ["nx", depth, width / 2 - board]]) {
      let inset = offset - random.range(0, 4e-3), position = face === "pz" ? [0, y, inset] : face === "nz" ? [0, y, -inset] : face === "px" ? [inset, y, 0] : [-inset, y, 0];
      kit.add("wood_pallet", offsetPlane(span - 0.03, rowHeight - 5e-3, random() * 3, random() * 3), { p: position, r: FACE_ROTATIONS[face] }, woodTint());
    }
  }
  let slats = Math.max(3, Math.round(depth / 0.13)), slatWidth = (depth - 0.02) / slats;
  for (let index = 0; index < slats; index++) kit.add("wood_pallet", offsetPlane(width - 0.03, slatWidth - 5e-3, random() * 3, random() * 3), { p: [0, height - board - random.range(0, 3e-3), -depth / 2 + 0.01 + slatWidth * (index + 0.5)], r: [-HALF_PI, 0, 0] }, woodTint());
  let braceAngle = Math.atan2(bodyHeight - 2 * rail, width - 2 * rail), braceLength = Math.hypot(width - 2 * rail, bodyHeight - 2 * rail);
  for (let side of [1, -1]) {
    let z = side * (depth / 2 - board / 2);
    kit.add("wood_pallet", plank(width, rail, board), { p: [0, skidHeight + rail / 2, z] }, woodTint(0.85)), kit.add("wood_pallet", plank(width, rail, board), { p: [0, height - rail / 2, z] }, woodTint(0.85));
    for (let end of [1, -1]) kit.add("wood_pallet", plank(rail, bodyHeight - 2 * rail, board), { p: [end * (width / 2 - rail / 2), midY, z] }, woodTint(0.85));
    detail && kit.add("wood_pallet", chamferBoxGeometry(braceLength, rail * 0.85, board * 0.8, 4e-3), { p: [0, midY, side * (depth / 2 - board * 0.6)], r: [0, 0, side * braceAngle] }, woodTint(0.8));
    let x = side * (width / 2 - board / 2), sideDepth = depth - 2 * board;
    for (let end of [1, -1]) kit.add("wood_pallet", plank(board, bodyHeight, rail), { p: [x, midY, end * (sideDepth / 2 - rail / 2)] }, woodTint(0.85));
    kit.add("wood_pallet", plank(board, rail, sideDepth - 2 * rail), { p: [x, skidHeight + rail / 2, 0] }, woodTint(0.85)), kit.add("wood_pallet", plank(board, rail, sideDepth - 2 * rail), { p: [x, height - rail / 2, 0] }, woodTint(0.85)), kit.add("wood_pallet", plank(width, board, rail), { p: [0, height - board / 2, side * (depth / 2 - rail / 2)] }, woodTint(0.85)), kit.add("wood_pallet", plank(rail, board, depth - 2 * rail), { p: [side * (width / 2 - rail / 2), height - board / 2, 0] }, woodTint(0.85));
  }
  detail && kit.add("wood_pallet", chamferBoxGeometry(rail, board, depth - 2 * rail, 4e-3), { p: [0, height - board / 2, 0] }, woodTint(0.85));
  let plate = 0.085, plateTint = () => {
    let value = random.range(0.55, 0.9);
    return [value, value * 0.9, value * 0.8];
  };
  for (let side of [1, -1]) for (let sideZ of [1, -1]) for (let upper of detail ? [1, 0] : [1]) {
    let y = upper ? height - plate / 2 : skidHeight + plate / 2, tint = plateTint();
    kit.add("steel_galv", boxGeometry(plate, plate, 3e-3), { p: [side * (width / 2 - plate / 2), y, sideZ * (depth / 2 + 15e-4)] }, tint), kit.add("steel_galv", boxGeometry(3e-3, plate, plate), { p: [side * (width / 2 + 15e-4), y, sideZ * (depth / 2 - plate / 2)] }, tint), upper && kit.add("steel_galv", boxGeometry(plate, 3e-3, plate), { p: [side * (width / 2 - plate / 2), height + 15e-4, sideZ * (depth / 2 - plate / 2)] }, tint);
  }
  let frontZ = depth / 2 - board + 3e-3, labelHeight = Math.min(0.11, bodyHeight * 0.15);
  label && (kit.label(label, { color: "black", font: "stencil", distress: 0.25 }, width * 0.4, labelHeight, { p: [-width * 0.2, height - rail - labelHeight * 0.95, frontZ] }), kit.label(label, { color: "black", font: "stencil", distress: 0.25 }, width * 0.4, labelHeight, { p: [width * 0.2, height - rail - labelHeight * 0.95, -frontZ], r: [0, PI_D, 0] }), kit.decal(context.mats.decal("arrow"), Math.min(0.14, bodyHeight * 0.2), { p: [width * 0.27, skidHeight + rail + bodyHeight * 0.16, frontZ], r: [0, 0, HALF_PI] })), code && kit.label(code, { color: "black", font: "stencil", distress: 0.3 }, depth * 0.5, labelHeight * 0.9, { p: [width / 2 - board + 3e-3, midY + bodyHeight * 0.12, 0], r: FACE_ROTATIONS.px }), detail && kit.decal(context.mats.decal("logo_b"), Math.min(0.2, bodyHeight * 0.25), { p: [-(width / 2 - board + 3e-3), midY - bodyHeight * 0.05, 0], r: FACE_ROTATIONS.nx });
}
function buildWoodCrate(context, options) {
  let kit = new PropKit(context, "crate_wood", options.seed || 0);
  return addCrate(kit, 1.1, 1, 0.9, { label: options.label === void 0 ? ["FRAGILE", "THIS SIDE UP", "KEEP DRY", "MACHINE PARTS"][kit.seed % 4] : options.label, code: options.code || "B4-" + [117, 204, 318][kit.seed % 3] }), kit.finish();
}
function buildCrateStack(context, options) {
  let kit = new PropKit(context, "crate_stack", options.seed || 0), random = kit.rng;
  addCrate(kit, 1.2, 0.95, 1, { label: "HEAVY", code: "SLT 04" + kit.seed % 2 });
  let lower = { x: random.range(-0.1, 0.02), z: random.range(-0.05, 0.05), th: (random() < 0.5 ? -1 : 1) * random.range(0.1, 0.16), L: 0.86, W: 0.72 };
  kit.push({ p: [lower.x, 0.95, lower.z], r: [0, lower.th, 0] }), addCrate(kit, lower.L, 0.6, lower.W, { detail: false, skids: false, label: "FRAGILE", code: "B4-204" }), kit.pop();
  let upper = { x: lower.x + random.range(-0.05, 0.05), z: lower.z + random.range(-0.04, 0.04), th: random.range(-0.12, 0.12) };
  kit.push({ p: [upper.x, 1.55, upper.z], r: [0, upper.th, 0] }), addCrate(kit, 0.55, 0.35, 0.45, { detail: false, skids: false, label: "", code: "" }), kit.pop();
  let depthAt = (x, crate, angle, half, side) => {
    let local = (x - crate.x - side * half * Math.sin(angle)) / Math.cos(angle);
    return crate.z - local * Math.sin(angle) + side * half * Math.cos(angle);
  };
  for (let x of [-0.2, 0.17]) {
    let path = [], strap = (side) => [[x, 0.09, side * 0.506], [x, 0.956, side * 0.506], [x, 1.556, depthAt(x, lower, lower.th, lower.W / 2, side) + side * 6e-3], [x, 1.906, depthAt(x, upper, upper.th, 0.225, side) + side * 6e-3]];
    path.push(...strap(1), ...strap(-1).reverse()), kit.add("paint_orange", ribbonGeometry(path, [0.02, 0, 0]), null, [1, 0.8, 0.5]), kit.add("steel_worn", chamferBoxGeometry(0.06, 0.09, 0.025, 6e-3), { p: [x, 0.62, 0.5 + 0.016] }, 0.8), kit.add("steel_dark", strutGeometry([x - 0.035, 0.66, 0.53], [x + 0.035, 0.66, 0.53], 8e-3, 6, true), null, 0.8);
  }
  return kit.finish();
}
function buildIbcTote(context, options) {
  let kit = new PropKit(context, "ibc_tote", options.seed || 0), random = kit.rng, shade = () => random.range(0.75, 1);
  for (let side of [-0.44, 0, 0.44]) kit.add("steel_galv", boxGeometry(1.2, 0.028, 0.1), { p: [0, 0.014, side] }, shade());
  for (let side of [-0.54, 0, 0.54]) for (let across of [-0.44, 0, 0.44]) kit.add("steel_galv", chamferBoxGeometry(0.12, 0.074, 0.1, 8e-3), { p: [side, 0.065, across] }, shade() * 0.85);
  for (let side of [-0.48, 0.48]) kit.add("steel_galv", chamferBoxGeometry(1.2, 0.03, 0.04, 6e-3), { p: [0, 0.115, side] }, shade());
  for (let side of [-0.58, 0.58]) kit.add("steel_galv", chamferBoxGeometry(0.04, 0.03, 0.92, 6e-3), { p: [side, 0.115, 0] }, shade());
  kit.add("steel_galv", boxGeometry(1.12, 0.012, 0.92), { p: [0, 0.124, 0] }, 0.6);
  let width = 1.1, height = 0.95, depth = 0.9, midY = 0.13 + height / 2, shell = roundedBoxGeometry(width, height, depth, 0.07, 8, 6, 8);
  deformVertices(shell, (point) => {
    let nx = point.x / (width / 2), ny = point.y / (height / 2), nz = point.z / (depth / 2), faceX = Math.cos(HALF_PI * ny) * Math.cos(HALF_PI * nz), faceY = Math.cos(HALF_PI * nx) * Math.cos(HALF_PI * nz), faceZ = Math.cos(HALF_PI * nx) * Math.cos(HALF_PI * ny);
    Math.abs(nx) > 0.9 && (point.x += Math.sign(nx) * (0.016 * faceX + 4e-3 * Math.abs(Math.sin(point.y * PI_D / 0.22)) * faceX)), Math.abs(nz) > 0.9 && (point.z += Math.sign(nz) * (0.016 * faceZ + 4e-3 * Math.abs(Math.sin(point.y * PI_D / 0.22)) * faceZ)), ny > 0.9 && (point.y += 0.012 * faceY - 0.01 * Math.max(0, 1 - Math.hypot(point.x, point.z) / 0.3));
  }), smoothNormals(shell);
  let waterline = 0.13 + height * random.range(0.45, 0.8), offset = kit.seed * 1.3, plastic = kit.mat("plastic_grey", { color: 14278096 });
  kit.add(plastic, shell, { p: [0, midY, 0] }, (px, py, pz) => {
    let fill = smoothStepUnit(waterline - 0.03, waterline + 0.03, py + 0.02 * valueNoise3(px * 3 + offset, pz * 3)), dirt = 0.9 + 0.1 * valueNoise3(px * 6, py * 6 + offset, pz * 6);
    return [dirt * (0.52 + 0.48 * fill), dirt * (0.6 + 0.4 * fill), dirt * (0.66 + 0.34 * fill)];
  }), kit.add(plastic, cylinderGeometry(0.12, 0.125, 0.03, 14), { p: [0, 0.13 + height + 5e-3, 0] }, 0.9), kit.add("plastic_red", latheProfile([[0.105, 0], [0.105, 0.042], [0.105, 0.042], [0.09, 0.05], [0, 0.05]], 14), { p: [0, 0.13 + height + 0.015, 0] }, 0.9);
  for (let index = 0; index < 8; index++) {
    let angle = index * PI_D / 4;
    kit.add("plastic_red", boxGeometry(0.012, 0.04, 0.02), { p: [Math.cos(angle) * 0.108, 0.13 + height + 0.036, Math.sin(angle) * 0.108], r: [0, -angle, 0] }, 0.8);
  }
  let halfW = 0.575, halfD = 0.475, cageBottom = 0.13, cageTop = 1.1, tube = 0.011;
  for (let height of [0.2, 0.42, 0.64, 0.86, cageTop]) {
    let radius = height === cageTop ? 0.014 : tube;
    for (let side of [1, -1]) kit.add("steel_galv", strutGeometry([-halfW, height, side * halfD], [halfW, height, side * halfD], radius, 5), null, shade()), kit.add("steel_galv", strutGeometry([side * halfW, height, -halfD], [side * halfW, height, halfD], radius, 5), null, shade());
  }
  for (let side of [1, -1]) {
    for (let offset = -0.46; offset <= 0.461; offset += 0.184) kit.add("steel_galv", strutGeometry([offset, cageBottom, side * (halfD - 0.012)], [offset, cageTop, side * (halfD - 0.012)], tube, 5), null, shade());
    for (let offset = -0.36; offset <= 0.361; offset += 0.18) kit.add("steel_galv", strutGeometry([side * (halfW - 0.012), cageBottom, offset], [side * (halfW - 0.012), cageTop, offset], tube, 5), null, shade());
    kit.add("steel_galv", strutGeometry([side * 0.28, cageTop + 0.01, -halfD], [side * 0.28, cageTop + 0.01, halfD], 0.013, 5), null, shade());
  }
  return kit.add("aluminium", chamferBoxGeometry(0.42, 0.3, 4e-3, 15e-4), { p: [-0.1, 0.72, halfD + 0.014] }, 0.85), kit.label("IBC 1000 L", { color: "black", font: "sans", distress: 0.2 }, 0.36, 0.06, { p: [-0.1, 0.8, halfD + 0.0175] }), kit.decal(context.mats.decal(["hazard_flammable", "hazard_general"][kit.seed % 2]), 0.15, { p: [-0.19, 0.67, halfD + 0.0175] }), kit.decal(context.mats.decal("numbers_0_9"), 0.2, { p: [0, 0.66, halfD + 0.0175] }), kit.decal(context.mats.decal("leak_stain"), 0.3, { p: [halfW + 4e-3, 0.3, 0.02], r: FACE_ROTATIONS.px }), kit.add("polymer_black", strutGeometry([0.52, 0.2, 0], [0.575, 0.2, 0], 0.05, 10, true), null, 1), kit.add("plastic_red", strutGeometry([0.575, 0.2, 0], [0.598, 0.2, 0], 0.045, 10, true), null, 0.9), kit.add("plastic_red", chamferBoxGeometry(0.02, 0.022, 0.13, 5e-3), { p: [0.55, 0.262, 0.02], r: [0, 0.4, 0] }, 0.9), kit.add("polymer_black", cylinderGeometry(0.012, 0.012, 0.03, 6), { p: [0.55, 0.245, 0] }), kit.finish();
}
function plankDisc(radius, count, random, unused = 0) {
  let planks = [], plankWidth = 2 * radius / count;
  for (let index = 0; index < count; index++) {
    let x0 = -radius + index * plankWidth + 3e-3, x1 = -radius + (index + 1) * plankWidth - 3e-3, xs = [x0, (x0 + x1) / 2, x1], positions = [], normals = [], uvs = [], indices = [], halfChord = (x) => Math.sqrt(Math.max(0, radius * radius - x * x)), offsetU = random() * 2, offsetV = random() * 2;
    for (let x of xs) positions.push(x, -halfChord(x), 0, x, halfChord(x), 0), normals.push(0, 0, 1, 0, 0, 1), uvs.push(-halfChord(x) + offsetU, x + offsetV, halfChord(x) + offsetU, x + offsetV);
    indices.push(0, 2, 3, 0, 3, 1, 2, 4, 5, 2, 5, 3);
    let geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(positions), 3)), geometry.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(normals), 3)), geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(uvs), 2)), geometry.setIndex(indices), planks.push(geometry);
  }
  return planks;
}
function buildCableReel(context, options) {
  let kit = new PropKit(context, "cable_reel", options.seed || 0), random = kit.rng, radius = 0.65, axleY = radius, halfWidth = 0.4, flange = 0.045, woodTint = (y = 1) => {
    let blockHeight2 = random.range(0.7, 1) * y;
    return [blockHeight2, blockHeight2 * random.range(0.93, 1), blockHeight2 * random.range(0.85, 0.97)];
  }, roll = random.range(-0.5, 0.5);
  kit.push({ p: [0, axleY, 0], r: [0, 0, roll] });
  for (let side of [1, -1]) {
    for (let plank of plankDisc(radius - 4e-3, 9, random)) kit.add("wood_dark", plank, { p: [0, 0, side * (halfWidth + random.range(0, 3e-3))], r: [0, side > 0 ? 0 : PI_D, 0] }, woodTint());
    for (let plank of plankDisc(radius - 4e-3, 9, random)) kit.add("wood_dark", plank, { p: [0, 0, side * (halfWidth - flange)], r: [0, side > 0 ? PI_D : 0, HALF_PI] }, woodTint(0.8));
    kit.add("wood_dark", cylinderGeometry(radius, radius, flange, 24, true), { p: [0, 0, side * (halfWidth - flange / 2)], r: [HALF_PI, 0, 0] }, woodTint(0.75)), kit.add("steel_dark", cylinderGeometry(0.105, 0.105, 8e-3, 12), { p: [0, 0, side * (halfWidth + 6e-3)], r: [HALF_PI, 0, 0] }, 0.9), kit.add("polymer_black", cylinderGeometry(0.04, 0.04, 4e-3, 10), { p: [0, 0, side * (halfWidth + 0.0105)], r: [HALF_PI, 0, 0] }, 0.3);
    for (let plank = 0; plank < 6; plank++) {
      let angle = plank * PI_D / 3 + 0.3;
      kit.add("steel_galv", cylinderGeometry(0.017, 0.017, 0.014, 6), { p: [Math.cos(angle) * 0.3, Math.sin(angle) * 0.3, side * (halfWidth + 6e-3)], r: [HALF_PI, 0, 0] }, random.range(0.5, 0.9));
    }
    kit.label(side > 0 ? "NYY-J 4x95 mm2  500 m" : "HALCYON TERMINAL", { color: "white", font: "stencil", distress: 0.45 }, 0.7, 0.085, { p: [0, 0.4, side * (halfWidth + 6e-3)], r: [0, side > 0 ? 0 : PI_D, 0] }), side > 0 && kit.decal(context.mats.decal("arrow"), 0.2, { p: [0.36, -0.2, halfWidth + 6e-3], r: [0, 0, -1.2] });
  }
  let turns = 16, half = halfWidth - flange, pitch = 2 * half / turns, cableRadius = 0.47, profile = [];
  for (let index = 0; index <= turns; index++) profile.push([cableRadius - 0.017, -half + index * pitch]), index < turns && profile.push([cableRadius, -half + (index + 0.5) * pitch]);
  let offset = kit.seed * 0.7;
  kit.add("rubber", latheProfile(profile, 20), { r: [HALF_PI, 0, 0] }, (px, py, pz) => 0.7 + 0.5 * valueNoise3(Math.atan2(py, px) * 2 + offset, pz * 30)), kit.pop();
  let sideZ = 0.2, path = [];
  for (let angle = 1.9; angle >= -0.25; angle -= 0.36) path.push([Math.cos(angle) * (cableRadius + 0.012), axleY + Math.sin(angle) * (cableRadius + 0.012), sideZ + (1.9 - angle) * 0.02]);
  path.push([0.53, 0.3, sideZ + 0.05], [0.56, 0.08, sideZ + 0.06], [0.5, 0.024, sideZ + 0.02], [0.3, 0.022, sideZ - 0.1], [0.05, 0.022, sideZ - 0.02], [-0.2, 0.022, sideZ + 0.06], [-0.38, 0.022, sideZ - 0.05]), kit.add("rubber", tubeGeometry(path, 0.02, 6, false, 0.5), null, 0.9), kit.add("brass", strutGeometry([-0.38, 0.022, sideZ - 0.05], [-0.41, 0.022, sideZ - 0.07], 0.014, 6, true), null, 0.9);
  for (let z of [halfWidth - flange / 2, -(halfWidth - flange / 2)]) kit.add("wood_pallet", extrudeOutline([[0.14, 0], [0.37, 0], [0.37, 0.1]], 0.1, { soft: 0 }), { p: [0, 0, z] }, woodTint(0.8)), kit.add("wood_pallet", extrudeOutline([[-0.37, 0], [-0.14, 0], [-0.37, 0.1]], 0.1, { soft: 0 }), { p: [0, 0, z] }, woodTint(0.8));
  return kit.finish();
}
function tireGeometry(radius, width, innerRadius, segments = 20) {
  let wall = radius - innerRadius, groove = Math.min(0.011, wall * 0.08), profile = [[innerRadius, width * 0.18], [innerRadius + wall * 0.45, width * 0.035], [radius - wall * 0.2, width * 0.02], [radius - wall * 0.06, width * 0.07], [radius, width * 0.17], [radius, width * 0.17], [radius, width * 0.355], [radius - groove, width * 0.385], [radius, width * 0.415], [radius, width * 0.585], [radius - groove, width * 0.615], [radius, width * 0.645], [radius, width * 0.83], [radius, width * 0.83], [radius - wall * 0.06, width * 0.93], [radius - wall * 0.2, width * 0.98], [innerRadius + wall * 0.45, width * 0.965], [innerRadius, width * 0.82], [innerRadius, width * 0.82], [innerRadius, width * 0.18]], geometry = latheProfile(profile, segments), uvs = geometry.attributes.uv, count = profile.length, arcs = [0];
  for (let index = 1; index < count; index++) arcs.push(arcs[index - 1] + Math.hypot(profile[index][0] - profile[index - 1][0], profile[index][1] - profile[index - 1][1]));
  let treadCenter = (arcs[8] + arcs[9]) / 2, treadHalf = treadCenter - arcs[4], sideLength = arcs[4] - arcs[0], repeats = Math.max(1, Math.round(2 * PI_D * radius / 0.5)) * 0.5;
  for (let row = 0; row < count; row++) {
    let offset = row >= count - 2 ? -(treadHalf + sideLength) : arcs[row] - treadCenter, distance = Math.abs(offset), tv = Math.sign(offset) * (distance <= treadHalf + 1e-6 ? distance / treadHalf * 0.126 : 0.126 + Math.min(1, (distance - treadHalf) / sideLength) * 0.022);
    for (let column = 0; column <= segments; column++) uvs.setXY(row * (segments + 1) + column, column / segments * repeats, tv);
  }
  return geometry;
}
function buildTireStack(context, options) {
  let kit = new PropKit(context, "tire_stack", options.seed || 0), random = kit.rng, count = clampBetween(options.count | 0 || 4, 1, 5);
  for (let index = 0; index < count; index++) {
    let tire = tireGeometry(0.39, 0.25, 0.215, count > 4 ? 16 : 20), transform = { p: [index ? random.range(-0.022, 0.022) : 0, index * 0.25 - (index ? 4e-3 : 0), index ? random.range(-0.022, 0.022) : 0], r: [0, random() * 6, 0] }, shade = random.range(0.75, 1), offset = index * 3.1;
    kit.add("tire", tire, transform, (px, py, pz) => {
      let radius = Math.hypot(px - transform.p[0], pz - transform.p[2]);
      return shade * (radius < 0.23 ? 0.5 : 0.8 + 0.2 * valueNoise3(Math.atan2(pz, px) * 3 + offset, radius * 30));
    });
  }
  return kit.finish({ size: [0.8, count * 0.25, 0.8] });
}
function buildJerryCan(context, options, seed) {
  let kit = new PropKit(context, "jerry_can", seed), [paint, paintTint] = pickPaint(options.color, "olive"), body = roundedBoxGeometry(0.336, 0.36, 0.156, 0.022, 3, 3, 3, "bottom"), slope = (x, y) => y > 0.3 && x > 0.04 ? y - (x - 0.04) * 0.5 : y;
  deformVertices(body, (point) => {
    point.y = slope(point.x, point.y), Math.abs(point.z) > 0.07 && Math.abs(point.x) < 0.14 && point.y > 0.04 && point.y < 0.3 && (point.z *= 1.02);
  }), body.computeVertexNormals(), kit.add(paint, body, null, paintTint), kit.add(paint, extrudeOutline([[-0.172, 0], [0.172, 0], [0.172, 0.297], [0.045, 0.364], [-0.172, 0.364]], 7e-3, { soft: 0 }), null, typeof paintTint == "number" ? 0.8 : paintTint.map((point) => point * 0.8));
  let handleW = 0.24, handleH = 0.2, handleX = -0.025, handleY = 0.165, braceLength = Math.hypot(handleW, handleH) - 0.02, braceAngle = Math.atan2(handleH, handleW);
  for (let side of [1, -1]) {
    let z = side * 0.079;
    for (let end of [1, -1]) kit.add(paint, chamferBoxGeometry(handleW, 0.016, 7e-3, 3e-3), { p: [handleX, handleY + end * handleH / 2, z] }, paintTint);
    for (let end of [1, -1]) kit.add(paint, chamferBoxGeometry(0.016, handleH, 7e-3, 3e-3), { p: [handleX + end * handleW / 2, handleY, z] }, paintTint);
    for (let end of [1, -1]) kit.add(paint, chamferBoxGeometry(braceLength, 0.018, 8e-3, 3e-3), { p: [handleX, handleY, z], r: [0, 0, end * braceAngle] }, paintTint);
  }
  for (let z of [-0.042, 0, 0.042]) kit.add(paint, tubeGeometry([[-0.135, 0.35, z], [-0.125, 0.42, z], [-0.09, 0.44, z], [-0.02, 0.44, z], [0.01, 0.42, z], [0.02, 0.35, z]], 0.0105, 5, false, 0.5), null, paintTint);
  let spoutBase = [0.1, 0.33, 0], spoutDir = [0.42, 0.9, 0], along = (distance) => [spoutBase[0] + spoutDir[0] * distance, spoutBase[1] + spoutDir[1] * distance, 0];
  return kit.add(paint, strutGeometry(along(-0.02), along(0.07), 0.03, 8, true), null, paintTint), kit.add("steel_dark", strutGeometry(along(0.07), along(0.1), 0.036, 8, true), null, 0.9), kit.add("steel_galv", chamferBoxGeometry(0.07, 8e-3, 0.02, 2e-3), { p: along(0.108), r: [0, 0, -0.44] }, 0.8), kit.decal(context.mats.decal("hazard_flammable"), 0.055, { p: [0.125, 0.25, 0.0795] }), kit.decal(context.mats.decal("hazard_flammable"), 0.055, { p: [-0.125, 0.25, -0.0795], r: [0, PI_D, 0] }), kit.finish();
}
function buildTrafficCone(context, options, seed) {
  let kit = new PropKit(context, "traffic_cone", seed), random = kit.rng, offset = seed * 4.1;
  options.lying && (kit.push({ p: [-0.34, 0.18, 0], r: [0, random() * 6, 0] }), kit.push({ r: [0, 0, -HALF_PI + 0.16] }));
  let radiusAt = (y) => 0.128 + (0.031 - 0.128) * (y - 0.05) / (0.685 - 0.05);
  kit.add("rubber", chamferBoxGeometry(0.36, 0.03, 0.36, 8e-3, "bottom"), null, 0.9);
  let grime = (px, py, pz) => {
    let noise = valueNoise3(Math.atan2(pz, px) * 3 + offset, py * 14);
    return noise > 0.68 ? 0.45 : 0.85 + 0.15 * noise;
  }, ring = (from, to, below = [], above = []) => latheProfile([...below, [radiusAt(from), from], [radiusAt(to), to], ...above], 16), orange = kit.mat("plastic_red", { color: 12734234 }), white = kit.mat("plastic_grey", { color: 13224386 });
  return kit.add(orange, ring(0.05, 0.36, [[0.165, 0.03], [0.15, 0.04], [0.136, 0.05]]), null, grime), kit.add(white, ring(0.36, 0.5), null, (px, py, pz) => 0.85 * grime(px, py, pz)), kit.add(orange, ring(0.5, 0.56), null, grime), kit.add(white, ring(0.56, 0.61), null, (px, py, pz) => 0.85 * grime(px, py, pz)), kit.add(orange, ring(0.61, 0.685, [], [[0.028, 0.696], [0.018, 0.7], [0.018, 0.7], [0, 0.7]]), null, grime), options.lying && (kit.pop(), kit.pop()), kit.finish(options.lying ? { size: [0.72, 0.36, 0.36] } : {});
}
function buildGasCylinders(context, options) {
  let kit = new PropKit(context, "gas_cylinders", options.seed || 0), random = kit.rng, segments = 12, shade = () => random.range(0.6, 0.9);
  kit.add("diamond_plate", chamferBoxGeometry(0.9, 0.016, 0.5, 4e-3, "bottom"), null, 0.8);
  for (let side of [-0.43, 0.43]) kit.add("steel_dark", chamferBoxGeometry(0.04, 1.14, 0.04, 5e-3), { p: [side, 0.585, -0.225] }, shade()), kit.add("steel_dark", chamferBoxGeometry(0.036, 0.036, 0.43, 5e-3), { p: [side, 1.06, -0.01] }, shade()), kit.add("steel_dark", chamferBoxGeometry(0.036, 0.036, 0.43, 5e-3), { p: [side, 0.3, -0.01] }, shade()), kit.add("steel_dark", chamferBoxGeometry(0.036, 0.32, 0.036, 5e-3), { p: [side, 0.16, 0.19] }, shade()), kit.add("steel_galv", torusGeometry(0.016, 4e-3, 4, 8), { p: [side - Math.sign(side) * 0, 1.06, 0.215], r: [0, HALF_PI, 0] }, 0.8);
  for (let side of [0.45, 1.06]) kit.add("steel_dark", chamferBoxGeometry(0.9, 0.04, 0.036, 5e-3), { p: [0, side, -0.225] }, shade());
  kit.add("paint_yellow", chamferBoxGeometry(0.3, 0.2, 4e-3, 1e-3), { p: [0, 0.76, -0.245] }, 0.9), kit.decal(context.mats.decal("hazard_flammable"), 0.15, { p: [0, 0.76, -0.2475], r: [0, PI_D, 0] });
  let BODIES = [["paint_red", 1], ["paint_white", 1], ["paint_blue", 1], ["paint_yellow", 1], ["paint_grey", 0.5]], SHOULDERS = [["paint_grey", 0.75], ["paint_grey", 0.55], ["paint_red", [0.55, 0.4, 0.4]], ["paint_blue", 0.8]];
  for (let index = 0; index < 3; index++) {
    let x = (index - 1) * 0.272, scale = 1 - random.range(0, 0.05), radius = 0.115, shoulder = BODIES[(kit.seed + index * 2) % BODIES.length], body = SHOULDERS[(kit.seed + index) % SHOULDERS.length], offset = index * 5.3 + kit.seed, yaw = random() * 6;
    kit.push({ p: [x, 0.016, 0.015 + random.range(-0.01, 0.01)], r: [0, yaw, 0], s: [1, scale, 1] }), kit.add(body[0], latheProfile([[0, 0.012], [0.095, 0.012], [0.095, 0.012], [0.1, 0], [0.111, 0], [radius, 8e-3], [radius, 0.4], [radius, 0.8], [radius, 1.22]], segments), null, (px, py, pz) => {
      let noise = valueNoise3(Math.atan2(pz, px) * 3 + offset, py * 5), dim = noise > 0.7 ? 0.55 : 1, base = typeof body[1] == "number" ? [body[1], body[1], body[1]] : body[1];
      return [base[0] * dim, base[1] * dim * (noise > 0.7 ? 0.85 : 1), base[2] * dim * (noise > 0.7 ? 0.7 : 1)];
    }), kit.add(shoulder[0], latheProfile([[radius, 1.22], [0.111, 1.285], [0.098, 1.34], [0.075, 1.385], [0.052, 1.41], [0.04, 1.42]], segments), null, shoulder[1]), kit.add("steel_dark", latheProfile([[0.04, 1.42], [0.057, 1.42], [0.057, 1.42], [0.057, 1.448], [0.057, 1.448], [0.05, 1.452], [0.053, 1.53], [0.046, 1.565], [0.026, 1.585], [0, 1.588]], segments), null, 0.8);
    for (let angle of [0, PI_D]) kit.add("polymer_black", cylinderGeometry(0.016, 0.016, 4e-3, 6), { p: [Math.cos(angle) * 0.052, 1.5, Math.sin(angle) * 0.052], r: [0, -angle, HALF_PI] }, 0.2);
    index !== 1 && kit.cdecal(context.mats.decal(index ? "hazard_general" : "hazard_flammable"), radius + 15e-4, 0.1, { p: [0, 1.08, 0], r: [0, random.range(-0.5, 0.5) - yaw, 0] }), kit.cdecal(context.mats.label(["ACETYLENE", "OXYGEN", "ARGON", "PROPANE"][(kit.seed + index) % 4], { color: "white", font: "stencil", distress: 0.4 }), radius + 15e-4, 0.2, { p: [0, 0.86, 0], r: [0, random.range(-0.4, 0.4) - yaw, 0] }), kit.pop();
  }
  let links = 19, heightAt = (ratio) => {
    let height = 0.215;
    for (let slot = -1; slot <= 1; slot++) {
      let dx = ratio - slot * 0.272;
      Math.abs(dx) < 0.115 && (height = Math.max(height, 0.015 + Math.sqrt(0.123 * 0.123 - dx * dx) + 0));
    }
    return Math.max(height, 0.1);
  };
  for (let index = 0; index < links; index++) {
    let ratio = index / (links - 1), x = -0.425 + 0.85 * ratio, z = Math.max(heightAt(x), heightAt(x - 0.03), heightAt(x + 0.03)) + 4e-3, y = 1.05 - 0.035 * Math.sin(PI_D * (ratio * 3 % 1)) - 0.01;
    kit.add("steel_galv", torusGeometry(0.017, 45e-4, 3, 6), { p: [x, y, z], r: [index % 2 ? HALF_PI : 0.15, 0, 0], s: [1.35, 1, 1] }, random.range(0.6, 0.95));
  }
  return kit.finish();
}
function buildPipeStack(context, options) {
  let kit = new PropKit(context, "pipe_stack", options.seed || 0), random = kit.rng, radius = 0.1365, wall = 0.012, blockHeight = 0.08, segments = 14, woodTint = (level = 1) => {
    let height = random.range(0.6, 0.95) * level;
    return [height, height * 0.95, height * 0.86];
  };
  for (let x of [-2.2, 0, 2.2]) {
    kit.add("wood_dark", chamferBoxGeometry(0.11, blockHeight, 1.2, 8e-3), { p: [x + random.range(-0.1, 0.1), blockHeight / 2, 0], r: [0, random.range(-0.03, 0.03), 0] }, woodTint());
    for (let side of [1, -1]) kit.add("wood_pallet", extrudeOutline(side > 0 ? [[0, 0], [0.158, 0], [0.158, 0.1]] : [[-0.158, 0], [0, 0], [-0.158, 0.1]], 0.1, { soft: 0 }), { p: [x, blockHeight, side * 0.44], r: [0, -HALF_PI, 0] }, woodTint(0.9));
  }
  let rows = [4, 3, 2], rowRise = 2 * radius * Math.sin(PI_D / 3);
  rows.forEach((count, row) => {
    for (let index = 0; index < count; index++) {
      let z = (index - (count - 1) / 2) * 2 * radius, centerY = blockHeight + radius + row * rowRise, length = random.range(5.78, 5.92), shift = random.range(-3, 3 - length) * 0.999 + 0, y = Math.max(-3, Math.min(3 - length, shift)) + length / 2, paint = random() < 0.7 ? "steel_rust" : "steel_dark", noise = random() * 50, shade = random.range(0.75, 1), geometry = new THREE.CylinderGeometry(radius, radius, length, segments, 4, true);
      {
        let uvs = geometry.attributes.uv, positions = geometry.attributes.position;
        for (let vertex = 0; vertex < uvs.count; vertex++) uvs.setXY(vertex, uvs.getX(vertex) * 2 * PI_D * radius, positions.getY(vertex));
      }
      let transform = { p: [y, centerY, z], r: [random() * 6, 0, HALF_PI] };
      kit.add(paint, geometry, transform, (px, py, pz) => shade * (0.75 + 0.35 * valueNoise3(px * 1.3 + noise, pz * 9, py * 9)));
      let inner = flipGeometry(cylinderGeometry(radius - wall, radius - wall, length - 2e-3, segments, true));
      kit.add("steel_rust", inner, transform, (px) => 0.16 + 0.5 * smoothStepUnit(length / 2 + Math.abs(y) - 0.9, length / 2 + Math.abs(y) + 0.2, Math.abs(px - y) + Math.abs(y)));
      for (let end of [1, -1]) kit.add(paint, latheProfile(end > 0 ? [[radius, 0], [radius - wall, 0]] : [[radius - wall, 0], [radius, 0]], segments), { p: [y + end * length / 2, centerY, z], r: [0, 0, -HALF_PI] }, shade * 1.1);
    }
  });
  for (let x of [-1.35, 1.5]) {
    let spacing = 2 * radius, top = blockHeight + radius + 2 * rowRise + radius + 4e-3, path = [], corners = [[-(1.5 * spacing + radius + 4e-3), blockHeight + radius], [-(0.5 * spacing + radius * 0.5 + 4e-3), blockHeight + radius + 2 * rowRise + radius * 0.87], [-0.5 * spacing, top], [0.5 * spacing, top], [0.5 * spacing + radius * 0.5 + 4e-3, blockHeight + radius + 2 * rowRise + radius * 0.87], [1.5 * spacing + radius + 4e-3, blockHeight + radius], [1.5 * spacing, blockHeight - 4e-3], [-1.5 * spacing, blockHeight - 4e-3], [-(1.5 * spacing + radius + 4e-3), blockHeight + radius]];
    for (let point of corners) path.push([x, point[1], point[0]]);
    kit.add("steel_dark", ribbonGeometry(path, [0.016, 0, 0]), null, 0.7), kit.add("steel_galv", chamferBoxGeometry(0.04, 0.012, 0.05, 3e-3), { p: [x, top + 5e-3, 0.03] }, 0.8);
  }
  return kit.cdecal(context.mats.label("API 5L X52  273.1 x 12.5  HEAT 40719", { color: "white", font: "stencil", distress: 0.5 }), radius + 2e-3, 0.2, { p: [0.9, blockHeight + radius + 2 * rowRise, radius], r: [-HALF_PI + 0.9, 0, HALF_PI] }, 1.6), kit.finish();
}
function registerCargoProps(register) {
  register("barrel", (context, options = {}) => {
    let variant = Math.abs(options.seed | 0) % 4;
    return cloneCached(context, `barrel|${options.color}|${!!options.lying}|${!!options.open}|${variant}`, () => buildBarrel(context, options, variant));
  }), register("pallet", (context, options = {}) => {
    let variant = Math.abs(options.seed | 0) % 4;
    return cloneCached(context, `pallet|${!!options.broken}|${variant}`, () => buildPallet(context, options, variant));
  }), register("pallet_stack", (context, options = {}) => buildPalletStack(context, options)), register("crate_wood", (context, options = {}) => buildWoodCrate(context, options)), register("crate_stack", (context, options = {}) => buildCrateStack(context, options)), register("ibc_tote", (context, options = {}) => buildIbcTote(context, options)), register("cable_reel", (context, options = {}) => buildCableReel(context, options)), register("tire_stack", (context, options = {}) => buildTireStack(context, options)), register("jerry_can", (context, options = {}) => {
    let variant = Math.abs(options.seed | 0) % 2;
    return cloneCached(context, `jerry|${options.color}|${variant}`, () => buildJerryCan(context, options, variant));
  }), register("traffic_cone", (context, options = {}) => {
    let variant = Math.abs(options.seed | 0) % 3;
    return cloneCached(context, `cone|${!!options.lying}|${variant}`, () => buildTrafficCone(context, options, variant));
  }), register("gas_cylinders", (context, options = {}) => buildGasCylinders(context, options)), register("pipe_stack", (context, options = {}) => buildPipeStack(context, options));
}
var smoothStepCargo = (edge0, edge1, x) => {
  let ratio = clampBetween((x - edge0) / (edge1 - edge0), 0, 1);
  return ratio * ratio * (3 - 2 * ratio);
};
function shiftedPlane(width, height, offsetU = 0, offsetV = 0) {
  let geometry = new THREE.PlaneGeometry(width, height), uvs = geometry.attributes.uv, positions = geometry.attributes.position;
  for (let index = 0; index < uvs.count; index++) uvs.setXY(index, positions.getX(index) + offsetU, positions.getY(index) + offsetV);
  return geometry;
}
function buildTarpCargo(context, options) {
  let kit = new PropKit(context, "tarp_cargo", options.seed || 0), random = kit.rng, offset = kit.seed * 1.7, deckY = 0.144, loads = [[-1.06, -0.12, -0.58, 0.58, random.range(0.98, 1.12)], [-0.06, 1.06, -0.58, 0.12, random.range(1.32, 1.42)], [0.02, 0.62, 0.16, 0.58, random.range(0.72, 0.86)], [0.66, 1.06, 0.18, 0.56, random.range(0.5, 0.62)]];
  for (let palletX of [-0.6, 0.6]) kit.push({ p: [palletX, 0, 0], r: [0, 0, 0] }), addPalletBoards(kit, random, { stamp: false }), kit.pop();
  for (let load of loads) {
    let width = load[1] - load[0], depth = load[3] - load[2], height = load[4] - deckY, cx = (load[0] + load[1]) / 2, cz = (load[2] + load[3]) / 2, shade = random.range(0.7, 0.95);
    kit.add("wood_pallet", chamferBoxGeometry(width, height, depth, 6e-3), { p: [cx, deckY + height / 2, cz] }, [shade, shade * 0.95, shade * 0.88]), kit.add("wood_pallet", boxGeometry(width + 0.012, 0.07, depth + 0.012), { p: [cx, deckY + 0.04, cz] }, shade * 0.75);
  }
  let uvScale = 1.9, columns = 22, rows = 14, minX = -1.125, maxX = 1.125, minZ = -0.645, maxZ = 0.645, skirtRings = 5, heightAt = (x, z) => {
    let height = 0.3;
    for (let load of loads) {
      let dx = Math.max(load[0] - x, 0, x - load[1]), dz = Math.max(load[2] - z, 0, z - load[3]), distance = Math.hypot(dx, dz);
      height = Math.max(height, load[4] - 0.95 * distance - 0.9 * distance * distance);
    }
    return height + 0.016 + 0.022 * valueNoise3(x * 5 + offset, z * 5) + 8e-3 * Math.sin(x * 23 + z * 7 + offset) + 6e-3 * Math.sin(z * 31 - x * 5);
  }, positions = [], uvs = [], indices = [], vertexAt = (column, row) => row * (columns + 1) + column;
  for (let row = 0; row <= rows; row++) for (let column = 0; column <= columns; column++) {
    let px = minX + (maxX - minX) * column / columns, pz = minZ + (maxZ - minZ) * row / rows;
    positions.push(px, heightAt(px, pz), pz), uvs.push(px * uvScale, pz * uvScale);
  }
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    let a0 = vertexAt(column, row), a1 = vertexAt(column + 1, row), a2 = vertexAt(column + 1, row + 1), a3 = vertexAt(column, row + 1);
    indices.push(a0, a3, a1, a1, a3, a2);
  }
  let border = [];
  for (let index = 0; index < columns; index++) border.push([index, 0, 0, -1]);
  for (let index = 0; index < rows; index++) border.push([columns, index, 1, 0]);
  for (let index = columns; index > 0; index--) border.push([index, rows, 0, 1]);
  for (let index = rows; index > 0; index--) border.push([0, index, -1, 0]);
  let borderCount = border.length, gridCount = (columns + 1) * (rows + 1), borderIds = /* @__PURE__ */ new Map(), foldSeed = random() * borderCount;
  border.forEach((edge, index) => {
    borderIds.set(edge[0] + "," + edge[1], index);
    let isCorner = (edge[0] === 0 || edge[0] === columns) && (edge[1] === 0 || edge[1] === rows), nx = edge[2], nz = edge[3];
    isCorner && (nx = edge[0] === 0 ? -0.707 : 0.707, nz = edge[1] === 0 ? -0.707 : 0.707);
    let vertex = vertexAt(edge[0], edge[1]), px = positions[vertex * 3], py = positions[vertex * 3 + 1], pz = positions[vertex * 3 + 2], fold = Math.abs(index - foldSeed);
    fold = Math.min(fold, borderCount - fold);
    let hemY = 0.17 + 0.07 * Math.sin(index * 0.55 + offset) + 0.07 * valueNoise3(index * 0.31 + offset, 2.2) + 0.3 * Math.exp(-fold * fold / 14), phase = random() * 6;
    for (let ring = 1; ring <= skirtRings; ring++) {
      let ratio = ring / skirtRings, y = py + (hemY - py) * (0.25 * ratio + 0.75 * ratio * ratio) - (ring === 1 ? 0.02 : 0), pinch = (edge[0] === 5 || edge[0] === 16) && edge[2] === 0 ? 0.035 * Math.sin(Math.PI * ratio) : 0, wave = ratio * (0.04 * Math.sin(index * 1.7 + phase * 0.2) + 0.028 * Math.sin(index * 0.83 + 1.3 + offset)) + 0.02 * ratio * valueNoise3(index * 0.8, ring * 0.9 + offset) - pinch, out = (ring === 1 ? 0.028 : 0.04 + 0.03 * ratio) + wave + (isCorner ? 0.012 * ratio : 0), fx = clampBetween(px + nx * out, -1.2, 1.2), fz = clampBetween(pz + nz * out, -0.7, 0.7), drop = py - y;
      positions.push(fx, y, fz), uvs.push((px + nx * (out + drop)) * uvScale, (pz + nz * (out + drop)) * uvScale);
    }
  });
  let ringVertex = (column, ring) => ring === 0 ? vertexAt(border[column][0], border[column][1]) : gridCount + column * skirtRings + (ring - 1);
  for (let column = 0; column < borderCount; column++) for (let ring = 0; ring < skirtRings; ring++) {
    let next = (column + 1) % borderCount, a0 = ringVertex(column, ring), a1 = ringVertex(next, ring), a2 = ringVertex(next, ring + 1), a3 = ringVertex(column, ring + 1);
    indices.push(a0, a1, a3, a1, a2, a3);
  }
  let geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(positions), 3)), geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(uvs), 2)), geometry.setIndex(indices), geometry.computeVertexNormals();
  let normals = geometry.attributes.normal, posAttr = geometry.attributes.position, liftPoint = (index, lift) => [posAttr.getX(index) + normals.getX(index) * lift, posAttr.getY(index) + normals.getY(index) * lift, posAttr.getZ(index) + normals.getZ(index) * lift], straps = [];
  for (let column of [5, 16]) {
    let path = [], left = borderIds.get(column + ",0"), right = borderIds.get(column + "," + rows);
    path.push([posAttr.getX(ringVertex(left, skirtRings)), 0.11, -0.52]);
    for (let step = skirtRings; step >= 1; step--) path.push(liftPoint(ringVertex(left, step), 7e-3));
    for (let step = 0; step <= rows; step++) path.push(liftPoint(vertexAt(column, step), 7e-3));
    for (let step = 1; step <= skirtRings; step++) path.push(liftPoint(ringVertex(right, step), 7e-3));
    path.push([posAttr.getX(ringVertex(right, skirtRings)), 0.11, 0.52]), straps.push(path);
  }
  let ropeRow = 6, ropePath = [], ropeLeft = borderIds.get("0," + ropeRow), ropeRight = borderIds.get(columns + "," + ropeRow);
  ropePath.push([-1.1, 0.1, posAttr.getZ(ringVertex(ropeLeft, skirtRings))]);
  for (let step = skirtRings; step >= 1; step -= 2) ropePath.push(liftPoint(ringVertex(ropeLeft, step), 0.012));
  for (let step = 0; step <= columns; step += 2) ropePath.push(liftPoint(vertexAt(step, ropeRow), 0.012));
  for (let step = 1; step <= skirtRings; step += 2) ropePath.push(liftPoint(ringVertex(ropeRight, step), 0.012));
  ropePath.push([1.1, 0.1, posAttr.getZ(ringVertex(ropeRight, skirtRings))]), kit.add(kit.mat("tarp", { doubleSide: true }), geometry, null, (px, py, pz) => {
    let broad = valueNoise3(px * 2.3 + offset, py * 2.3, pz * 2.3), fine = valueNoise3(px * 11, py * 11, pz * 11 + offset);
    return (0.72 + 0.28 * broad) * (0.9 + 0.1 * fine) * (0.8 + 0.2 * smoothStepCargo(0.15, 0.6, py));
  });
  for (let strap of straps) {
    kit.add("paint_orange", ribbonGeometry(strap, [0.024, 0, 0]), null, [1, 0.82, 0.5]);
    let buckle = strap[strap.length - 4];
    kit.add("steel_worn", chamferBoxGeometry(0.065, 0.1, 0.03, 6e-3), { p: [buckle[0], buckle[1], buckle[2] + 0.014], r: [0.25, 0, 0] }, 0.8), kit.add("steel_dark", chamferBoxGeometry(0.02, 0.09, 0.012, 3e-3), { p: [buckle[0] + 0.03, buckle[1] + 0.06, buckle[2] + 0.04], r: [0.9, 0, 0] }, 0.8);
  }
  kit.add("rope", tubeGeometry(ropePath, 9e-3, 4, false, 0.5), null, 0.85);
  let dims = [2.4, 1.5, 1.4], topY = Math.max(...loads.map((load) => load[4])) + 0.04;
  return kit.finish({ size: dims, colliders: [{ min: [-1.2, 0, -0.7], max: [1.2, topY, 0.7], surface: "dirt" }] });
}
function sandbagGeometry(width, height, depth, random) {
  let geometry = removeGroup(roundedBoxGeometry(width, height, depth, Math.min(height * 0.46, 0.075), 3, 3, 3), 3), offset = random() * 9, twist = random.range(-0.05, 0.05), sag = random.range(0.4, 1);
  return deformVertices(geometry, (point) => {
    let nx = point.x / (width / 2), nz = point.z / (depth / 2), ny = point.y / (height / 2), pinch = 1 - 0.22 * Math.pow(Math.abs(nx), 2.5);
    point.z *= pinch * (ny < 0 ? 1.05 : 1), point.y = (point.y + height / 2) * (1 - 0.3 * Math.pow(Math.abs(nx), 3)) - height / 2, ny > 0 && (point.y += 0.016 * Math.cos(HALF_PI * nx) * Math.cos(HALF_PI * nz)), point.y -= sag * 0.018 * Math.abs(nx) * Math.abs(nx) * (ny > -0.9 ? 1 : 0) + twist * point.x * 0.3;
    let noise = valueNoise3(point.x * 9 + offset, point.y * 9, point.z * 9 + offset) - 0.5;
    point.x += noise * 0.014, point.z += noise * 0.016, ny > -0.9 && (point.y += noise * 0.014);
  }), smoothNormals(geometry);
}
function buildSandbags(context, options) {
  let kit = new PropKit(context, "sandbags", options.seed || 0), random = kit.rng, layerHeight = 0.18, courses = clampBetween(options.courses | 0 || 5, 1, 7), fabric = kit.mat(SANDBAG_FABRIC[0], SANDBAG_FABRIC[1]), addBag = (width, depth, position, yaw) => {
    let height = layerHeight * random.range(1.02, 1.12), shade = random() < 0.3 ? random.range(0.55, 0.75) : random.range(0.82, 1), offset = random() * 30, transform = { p: [position[0] + random.range(-0.012, 0.012), position[1] + height / 2 - 4e-3, position[2] + random.range(-0.012, 0.012)], r: [random.range(-0.03, 0.03), yaw + random.range(-0.06, 0.06), 0] };
    kit.add(fabric, sandbagGeometry(width, height, depth, random), transform, (px, py, pz) => {
      let noise = valueNoise3(px * 7 + offset, py * 7, pz * 7);
      return [shade * (0.85 + 0.15 * noise), shade * (0.84 + 0.15 * noise), shade * (0.8 + 0.16 * noise)];
    });
    for (let px of [1, -1]) kit.add(fabric, ribbonGeometry([[px * (width / 2 - 4e-3), random.range(-8e-3, 8e-3), -depth * 0.27], [px * (width / 2 - 2e-3), random.range(-8e-3, 8e-3), depth * 0.27]], [px * 9e-3, 1e-3, 0]), transform, shade * 0.9);
  };
  for (let course = 0; course < courses; course++) {
    let y = course * layerHeight, top = course === courses - 1;
    if (course % 2 === 0) for (let column = 0; column < 3; column++) for (let side of [1, -1]) top && column === 2 && side === 1 && courses > 2 || addBag(0.655, 0.3, [(column - 1) * 0.655, y, side * 0.148], 0);
    else for (let column = 0; column < 5; column++) top && column === 0 && courses > 2 || addBag(0.585, 0.385, [(column - 2) * 0.392, y, 0], HALF_PI);
  }
  return kit.finish({ size: [2, courses * layerHeight, 0.6], surface: "dirt" });
}
var SANDBAG_FABRIC = ["glove_fabric", { color: 9207134 }];
function addCardboardBox(kit, width, height, depth, transform, { crush: crush = 0, damp: damp = 0.3, open: open = false, tape: tape = true, label: label = "", arrow: arrow = false, tint: tint = 1 } = {}) {
  let random = kit.rng, context = kit.G, offset = random() * 40;
  kit.push(transform);
  let squash = (point) => {
    if (!crush) return;
    let ratio = clampBetween(point.y / height, 0, 1), ratioSq = ratio * ratio;
    point.y -= crush * height * 0.32 * ratioSq * (0.55 + 0.45 * Math.cos(PI_D * point.x / width * 0.9 + 0.5)) * (0.8 + 0.2 * Math.cos(PI_D * point.z / depth)), point.z *= 1 + 0.1 * crush * Math.sin(PI_D * ratio), point.x += 0.12 * crush * height * ratio + 0.02 * crush * Math.sin(PI_D * ratio) * Math.sign(point.x);
  }, geometry = roundedBoxGeometry(width, height, depth, 7e-3, 4, 5, 4, "bottom");
  open && removeGroup(geometry, 2), crush && (deformVertices(geometry, squash), smoothNormals(geometry));
  let waterline = damp * height, shadeAt = (px, py, pz) => {
    let noise = valueNoise3(px * 6 + offset, py * 3, pz * 6 + offset), wet = smoothStepCargo(waterline - 0.03, waterline + 0.04, py + 0.08 * (noise - 0.5)), shade = (0.86 + 0.14 * valueNoise3(px * 13, py * 13 + offset, pz * 13)) * tint;
    return [shade * (0.5 + 0.5 * wet), shade * (0.47 + 0.53 * wet), shade * (0.42 + 0.58 * wet)];
  };
  {
    let positions = geometry.attributes.position, colors = new Float32Array(positions.count * 3);
    for (let index = 0; index < positions.count; index++) {
      let color = shadeAt(positions.getX(index), positions.getY(index), positions.getZ(index));
      colors[index * 3] = color[0], colors[index * 3 + 1] = color[1], colors[index * 3 + 2] = color[2];
    }
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  }
  kit.add("cardboard", geometry);
  let lift = 25e-4;
  if (open) {
    let flapDepth = Math.min(0.16, height * 0.6);
    kit.add("cardboard", shiftedPlane(width - 0.012, depth - 0.012), { p: [0, height - flapDepth, 0], r: [-HALF_PI, 0, 0] }, 0.45 * tint);
    for (let [angle, span, offset] of [[0, width, depth / 2], [PI_D, width, depth / 2], [HALF_PI, depth, width / 2], [-HALF_PI, depth, width / 2]]) kit.add("cardboard", flipGeometry(shiftedPlane(span - 0.012, flapDepth)), { p: [Math.sin(angle) * (offset - 6e-3), height - flapDepth / 2, Math.cos(angle) * (offset - 6e-3)], r: [0, angle, 0] }, 0.55 * tint);
    let unusedFlap = (x, y, angle) => {
      let sin = Math.sin(angle), cos = Math.cos(angle);
      return [x, y, sin, cos];
    };
    for (let side of [1, -1]) {
      let angle = random.range(0.3, 1.9), length = depth / 2 - 0.01;
      kit.add("cardboard", ribbonGeometry([[0, height, side * depth / 2], [0, height + Math.sin(angle) * length * 0.5, side * (depth / 2 + Math.cos(angle) * length * 0.5)], [0, height + Math.sin(angle) * length, side * (depth / 2 + Math.cos(angle) * length + 0.01)]], [width / 2 - 4e-3, 0, 0]), null, 0.9 * tint);
    }
    for (let side of [1, -1]) {
      let angle = random.range(0.9, 2.3), length = depth / 2 - 0.02;
      kit.add("cardboard", ribbonGeometry([[side * width / 2, height, 0], [side * (width / 2 + Math.cos(angle) * length), height + Math.sin(angle) * length, 0]], [0, 0, depth / 2 - 4e-3]), null, 0.82 * tint);
    }
  } else if (tape) {
    let path = [];
    path.push([-width / 2 - lift, height - 0.075, 0]);
    for (let index = 0; index <= 8; index++) path.push([(-0.5 + index / 8) * (width + 2 * lift), height + lift, 0]);
    path.push([width / 2 + lift, height - 0.075, 0]);
    let scratch = new THREE.Vector3();
    for (let point of path) scratch.set(point[0], point[1], point[2]), squash(scratch), point[0] = scratch.x, point[1] = scratch.y + (crush ? 4e-3 : 0), point[2] = scratch.z;
    kit.add("polymer_tan", ribbonGeometry(path, [0, 0, 0.025], false), null, 0.9);
  }
  let frontZ = depth / 2 + lift, labelHeight = Math.min(0.055, height * 0.2);
  if (label && !crush && (kit.label(label, { color: "black", font: "sans", distress: 0.3 }, width * 0.6, labelHeight, { p: [-width * 0.1, height * 0.62, frontZ] }), kit.add("paint_white", shiftedPlane(0.11, 0.075), { p: [width * 0.26, height * 0.3, frontZ - 1e-3] }, 0.9, { cast: false }), kit.decal(context.mats.decal("numbers_0_9"), 0.095, { p: [width * 0.26, height * 0.3, frontZ + 6e-4] })), arrow && !crush) for (let side of [1, -1]) kit.decal(context.mats.decal("arrow"), Math.min(0.09, height * 0.3), { p: [side * (width / 2 + lift), height * 0.55, side * depth * 0.2], r: [0, side * HALF_PI, HALF_PI] });
  kit.pop();
}
function buildCardboardBoxes(context, options) {
  let kit = new PropKit(context, "cardboard_boxes", options.seed || 0), random = kit.rng, jitter = () => random.range(-0.015, 0.015), shade = () => random.range(0.82, 1);
  return addCardboardBox(kit, 0.5, 0.38, 0.44, { p: [-0.23 + jitter(), 0, -0.16 + jitter()], r: [0, random.range(-0.05, 0.05), 0] }, { damp: 0.45, label: "FRAGILE", arrow: true, tint: shade() }), addCardboardBox(kit, 0.42, 0.33, 0.4, { p: [0.26 + jitter(), 0, -0.17 + jitter()], r: [0, random.range(-0.08, 0.08), 0] }, { damp: 0.5, label: "KEEP DRY", tint: shade() }), addCardboardBox(kit, 0.46, 0.28, 0.4, { p: [-0.24 + jitter(), 0.38, -0.15 + jitter()], r: [0, random.range(-0.2, 0.2), 0] }, { crush: 1, damp: 0.75, tint: shade() * 0.92 }), addCardboardBox(kit, 0.33, 0.26, 0.32, { p: [0.27 + jitter(), 0.33, -0.18 + jitter()], r: [0, random.range(-0.3, 0.3), 0] }, { open: true, damp: 0.1, label: "", arrow: true, tint: shade() }), addCardboardBox(kit, 0.3, 0.16, 0.24, { p: [-0.26 + jitter(), 0.565, -0.16 + jitter()], r: [0.03, random.range(-0.5, 0.5), -0.09] }, { damp: 0.2, label: "HX-2291", tint: shade() }), addCardboardBox(kit, 0.36, 0.26, 0.3, { p: [0.06 + jitter(), 0.105, 0.2], r: [0.62, random.range(-0.25, 0.25), 0] }, { damp: 0.9, crush: 0.25, tint: shade() * 0.85 }), kit.finish();
}
function registerSoftProps(register) {
  register("tarp_cargo", (context, options = {}) => buildTarpCargo(context, options)), register("sandbags", (context, options = {}) => buildSandbags(context, options)), register("cardboard_boxes", (context, options = {}) => buildCardboardBoxes(context, options));
}
var beamQuat = new THREE.Quaternion(), BEAM_UP = new THREE.Vector3(0, 1, 0), beamDirection = new THREE.Vector3(), beamMatrix = new THREE.Matrix4();
function beamGeometry(from, to, width, depth, radius = 6e-3, sharp = false) {
  beamDirection.set(to[0] - from[0], to[1] - from[1], to[2] - from[2]);
  let length = beamDirection.length();
  beamDirection.normalize();
  let geometry = sharp ? boxGeometry(width, length, depth) : chamferBoxGeometry(width, length, depth, radius);
  return beamQuat.setFromUnitVectors(BEAM_UP, beamDirection), beamMatrix.compose(new THREE.Vector3((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2), beamQuat, new THREE.Vector3(1, 1, 1)), geometry.applyMatrix4(beamMatrix), geometry;
}
var ensureCounterClockwise = (points) => {
  let area = 0;
  for (let index = 0; index < points.length; index++) {
    let from = points[index], to = points[(index + 1) % points.length];
    area += from[0] * to[1] - to[0] * from[1];
  }
  return area < 0 ? points.slice().reverse() : points;
};
function addForkliftWheel(kit, x, radius, width, z, side, rimRadius, segments, unused, random) {
  let geometry = tireGeometry(radius, width, rimRadius, segments);
  kit.push({ p: [x, radius, side > 0 ? z - width / 2 : -(z - width / 2)], r: [side > 0 ? HALF_PI : -HALF_PI, 0, 0] }), kit.push({ r: [0, random() * 6, 0] });
  let offset = random() * 20;
  kit.add("tire", geometry, null, (px, py, pz) => {
    let radial = Math.hypot(px, pz);
    return radial < rimRadius + 0.01 ? 0.45 : 0.78 + 0.22 * valueNoise3(Math.atan2(pz, px) * 3 + offset, radial * 30);
  });
  let face = width * 0.8;
  kit.add("paint_yellow", latheProfile([[rimRadius + 6e-3, face + 0.012], [rimRadius - 0.012, face + 0.016], [rimRadius - 0.03, face - 0.02], [rimRadius * 0.62, face - 0.05], [rimRadius * 0.5, face - 0.02], [rimRadius * 0.42, face - 0.012], [0, face - 0.012]], 14), null, (px, py, pz) => Math.hypot(px, pz) > rimRadius * 0.7 ? [0.55, 0.5, 0.42] : [0.8, 0.78, 0.7]), kit.add("steel_dark", latheProfile([[0, width * 0.2], [rimRadius + 4e-3, width * 0.2]], 10), null, 0.4), kit.add("steel_dark", cylinderGeometry(rimRadius * 0.2, rimRadius * 0.24, 0.035, 8), { p: [0, face, 0] }, 0.7);
  for (let index = 0; index < 6; index++) {
    let angle = index * PI_D / 3;
    kit.add("steel_galv", cylinderGeometry(0.011, 0.012, 0.016, 6), { p: [Math.cos(angle) * rimRadius * 0.33, face - 6e-3, Math.sin(angle) * rimRadius * 0.33] }, random.range(0.5, 0.8));
  }
  kit.pop(), kit.pop();
}
function buildForklift(context, options) {
  let kit = new PropKit(context, "forklift", options.seed || 0), random = kit.rng, lift = clampBetween(+options.forksUp || 0, 0, 1), mastRise = lift * 1.5, halfRise = mastRise / 2, [paint, paintTint] = pickPaint(options.color, "yellow"), shade = (side = 1) => typeof paintTint == "number" ? paintTint * side : paintTint.map((fender) => fender * side), DARK = "steel_dark", darkShade = () => random.range(0.68, 0.95), number = options.number || ["04", "07", "12", "22"][kit.seed % 4], frontRadius = 0.33, frontWidth = 0.23, frontX = 0.22, frontZ = 0.47, rearRadius = 0.27, rearWidth = 0.18, rearX = -1.1, rearZ = 0.46;
  for (let side of [1, -1]) addForkliftWheel(kit, frontX, frontRadius, frontWidth, frontZ, side, 0.195, 24, 0, random), addForkliftWheel(kit, rearX, rearRadius, rearWidth, rearZ, side, 0.155, 20, 0, random);
  kit.add(DARK, strutGeometry([frontX, frontRadius, -0.4], [frontX, frontRadius, 0.4], 0.07, 8), null, 0.5), kit.add(DARK, chamferBoxGeometry(0.12, 0.1, 0.78, 0.01), { p: [rearX, rearRadius, 0] }, 0.5), kit.add(DARK, chamferBoxGeometry(1.95, 0.34, 0.68, 0.02), { p: [-0.425, 0.37, 0] }, 0.55);
  for (let side of [1, -1]) {
    kit.add(paint, chamferBoxGeometry(0.6, 0.3, 0.17, 0.02), { p: [-0.47, 0.4, side * 0.42] }, shade(0.92)), kit.add("diamond_plate", chamferBoxGeometry(0.3, 0.012, 0.16, 3e-3), { p: [-0.32, 0.556, side * 0.42] }, 0.7), kit.add(DARK, cylinderGeometry(0.03, 0.03, 0.02, 8), { p: [-0.62, 0.56, side * 0.42] }, 0.6);
    let fender = [], inner = frontRadius + 0.035, outer = frontRadius + 0.06;
    for (let step = 0; step <= 7; step++) {
      let angle = 0.12 + (PI_D - 0.5) * step / 7;
      fender.push([frontX + Math.cos(angle) * outer, frontRadius + Math.sin(angle) * outer]);
    }
    for (let step = 7; step >= 0; step--) {
      let angle = 0.12 + (PI_D - 0.5) * step / 7;
      fender.push([frontX + Math.cos(angle) * inner, frontRadius + Math.sin(angle) * inner]);
    }
    kit.add(paint, extrudeOutline(fender, 0.27, { soft: 0.7 }), { p: [0, 0, side * 0.475] }, shade(0.95));
  }
  kit.add("diamond_plate", boxGeometry(0.66, 0.016, 0.68), { p: [0.2, 0.548, 0] }, 0.6);
  for (let sideZ of [-0.12, 0.1]) kit.add("rubber", chamferBoxGeometry(0.1, 0.02, 0.07, 6e-3), { p: [0.33, 0.6, sideZ], r: [0, 0, 0.5] }, 0.8);
  let weight = roundedBoxGeometry(0.62, 0.63, 1.12, 0.12, 3, 3, 3);
  deformVertices(weight, (point) => {
    if (point.y > 0.1) {
      let ratio = (point.y - 0.1) / 0.215;
      point.x += 0.03 * ratio * (point.x < 0 ? 1 : 0);
    }
  }), kit.add(paint, smoothNormals(weight), { p: [-1.39, 0.915, 0] }, shade(0.97)), kit.add(paint, chamferBoxGeometry(0.56, 0.37, 0.64, 0.05), { p: [-1.4, 0.43, 0] }, shade(0.85)), kit.add("hazard_stripes", chamferBoxGeometry(0.014, 0.085, 0.84, 4e-3), { p: [-1.702, 0.77, 0] }, 0.95), kit.label(number, { color: "black", font: "stencil", distress: 0.35 }, 0.4, 0.2, { p: [-1.703, 0.96, 0], r: [0, -HALF_PI, 0] });
  for (let side of [1, -1]) kit.add(context.mats.emissive(16722450, 0.16), chamferBoxGeometry(0.012, 0.05, 0.11, 4e-3), { p: [-1.69, 1.1, side * 0.37] }, 1, { raw: true }), kit.add(DARK, chamferBoxGeometry(0.016, 0.066, 0.126, 4e-3), { p: [-1.684, 1.1, side * 0.37] }, 0.4), kit.label("HALCYON", { color: "black", font: "sans", distress: 0.3 }, 0.42, 0.085, { p: [-1.39, 0.99, side * 0.5625], r: [0, side > 0 ? 0 : PI_D, 0] }), kit.add(DARK, chamferBoxGeometry(0.06, 0.05, 0.02, 4e-3), { p: [-1.67, 0.44, side * 0.05] }, 0.5);
  kit.add("steel_worn", cylinderGeometry(0.02, 0.02, 0.13, 8), { p: [-1.68, 0.44, 0] }, 0.7), kit.add(paint, chamferBoxGeometry(0.98, 0.46, 0.94, 0.04), { p: [-0.59, 0.79, 0] }, shade());
  for (let side of [1, -1]) {
    kit.label(number, { color: "black", font: "stencil", distress: 0.35 }, 0.3, 0.19, { p: [-0.84, 0.8, side * 0.4715], r: [0, side > 0 ? 0 : PI_D, 0] }), kit.add(DARK, boxGeometry(0.34, 0.2, 4e-3), { p: [-0.36, 0.8, side * 0.47] }, 0.2);
    for (let index = 0; index < 5; index++) kit.add(paint, boxGeometry(0.34, 0.03, 6e-3), { p: [-0.36, 0.72 + index * 0.04, side * 0.474], r: [side * 0.5, 0, 0] }, shade(0.85));
  }
  kit.add(DARK, chamferBoxGeometry(0.4, 0.05, 0.4, 0.01), { p: [-0.54, 1.045, 0] }, 0.5);
  let seat = roundedBoxGeometry(0.46, 0.1, 0.46, 0.04, 3, 3, 3);
  deformVertices(seat, (point) => {
    point.y > 0 && (point.y -= 0.018 * Math.cos(point.x * 5) * Math.cos(point.z * 5));
  }), kit.add("rubber", smoothNormals(seat), { p: [-0.53, 1.115, 0] }, 1);
  let backrest = roundedBoxGeometry(0.1, 0.5, 0.44, 0.04, 3, 4, 3);
  deformVertices(backrest, (point) => {
    point.x > 0 && (point.x -= 0.02 * Math.cos(point.z * 5.5));
  }), kit.add("rubber", smoothNormals(backrest), { p: [-0.8, 1.39, 0], r: [0, 0, 0.16] }, 1);
  for (let side of [1, -1]) kit.add(DARK, beamGeometry([-0.78, 1.08, side * 0.24], [-0.82, 1.3, side * 0.24], 0.03, 0.012, 4e-3), null, 0.5);
  kit.add(paint, extrudeOutline([[0.2, 0.55], [0.54, 0.55], [0.54, 1], [0.46, 1.12], [0.3, 1.14], [0.21, 1.02]], 0.7, { soft: 0.5 }), null, shade());
  let dashAngle = Math.atan2(0.12, 0.09);
  kit.push({ p: [0.253, 1.082, 0], r: [0, 0, dashAngle] }), kit.add(DARK, chamferBoxGeometry(0.012, 0.13, 0.44, 4e-3), { p: [-6e-3, 0, 0] }, 0.45), kit.add(context.mats.emissive(9429168, 0.3), flatPlane(0.09, 0.05), { p: [-0.0135, 0.01, 0.1], r: [0, -HALF_PI, 0] }, 1, { raw: true, cast: false }), kit.decal(context.mats.decal("csc_plate"), 0.09, { p: [-0.0135, 0, -0.12], r: [0, -HALF_PI, 0] }), kit.add("plastic_red", cylinderGeometry(0.016, 0.016, 0.02, 8), { p: [-0.02, 0, 0.19], r: [0, 0, HALF_PI] }, 0.9), kit.add("steel_bare", cylinderGeometry(9e-3, 9e-3, 0.02, 6), { p: [-0.018, -0.03, -0.01], r: [0, 0, HALF_PI] }, 0.9), kit.pop();
  let column = [0.3, 1.1, 0.04], wheelHub = [0.1, 1.31, 0.04];
  kit.add(DARK, strutGeometry(column, wheelHub, 0.024, 8), null, 0.5), kit.push({ p: wheelHub, r: [0, 0, Math.atan2(wheelHub[1] - column[1], wheelHub[0] - column[0])] }), kit.add("rubber", torusGeometry(0.165, 0.014, 6, 18), { r: [0, HALF_PI, 0] }, 1);
  for (let spoke = 0; spoke < 3; spoke++) {
    let angle = spoke * PI_D * 2 / 3 + 0.5;
    kit.add(DARK, strutGeometry([-0.01, 0, 0], [0, Math.cos(angle) * 0.16, Math.sin(angle) * 0.16], 9e-3, 5), null, 0.5);
  }
  kit.add(DARK, cylinderGeometry(0.035, 0.04, 0.03, 10), { p: [-5e-3, 0, 0], r: [0, 0, HALF_PI] }, 0.5), kit.add("rubber", cylinderGeometry(0.016, 0.014, 0.045, 8), { p: [0.03, 0.16, 0.02], r: [0, 0, HALF_PI] }, 1), kit.pop();
  for (let lever = 0; lever < 3; lever++) {
    let z = -0.2 - lever * 0.055, foot = [0.33, 1.12, z], knob = [0.25 - lever * 0.012, 1.3 - lever * 0.01, z - 0.01];
    kit.add("steel_bare", strutGeometry(foot, knob, 7e-3, 5), null, 0.8), kit.add("rubber", ballGeometry(0.02, 7, 5), { p: knob }, 1);
  }
  {
    let from = [0.3, 1.1, 0.27], to = [0.2, 1.24, 0.29];
    kit.add("steel_bare", strutGeometry(from, to, 8e-3, 5), null, 0.8), kit.add("plastic_red", cylinderGeometry(0.016, 0.016, 0.07, 7), { p: to, r: [0, 0, 0.6] }, 0.9);
  }
  let roofY = 2.045, posts = [];
  for (let side of [1, -1]) {
    let front = [0.47, 1.08, side * 0.4], frontTop = [0.27, roofY, side * 0.46], rear = [-1, 1, side * 0.44], rearTop = [-0.95, roofY, side * 0.46];
    kit.add(DARK, beamGeometry(front, frontTop, 0.06, 0.05, 0.01), null, darkShade()), kit.add(DARK, beamGeometry(rear, rearTop, 0.06, 0.05, 0.01), null, darkShade()), kit.add(DARK, beamGeometry([0.3, roofY, side * 0.46], [-0.98, roofY, side * 0.46], 0.05, 0.06, 0.01), null, darkShade()), kit.add(DARK, chamferBoxGeometry(0.09, 0.012, 0.08, 3e-3), { p: [0.47, 1.085, side * 0.4] }, 0.5), kit.add(DARK, chamferBoxGeometry(0.09, 0.012, 0.08, 3e-3), { p: [-1, 1.024, side * 0.44] }, 0.5);
    let lampX = 0.36, lampY = 1.66;
    kit.add(DARK, roundedBoxGeometry(0.085, 0.1, 0.13, 0.02, 3, 3, 3), { p: [lampX + 0.045, lampY, side * 0.47] }, 0.45), kit.add(context.mats.emissive(16773330, 0.7), chamferBoxGeometry(6e-3, 0.075, 0.105, 2e-3), { p: [lampX + 0.089, lampY, side * 0.47] }, 1, { raw: true }), kit.add(DARK, strutGeometry([0.385, 1.5, side * 0.42], [0.42, 1.52, side * 0.57], 8e-3, 5), null, 0.5), kit.add(DARK, chamferBoxGeometry(0.022, 0.17, 0.1, 6e-3), { p: [0.42, 1.52, side * 0.573], r: [0, side * 0.25, 0] }, 0.5), kit.add("steel_bare", boxGeometry(2e-3, 0.15, 0.084), { p: [0.408, 1.52, side * 0.57], r: [0, side * 0.25, 0] }, 1), posts.push({ min: [-1.03, 1, side > 0 ? 0.41 : -0.5], max: [-0.92, roofY, side > 0 ? 0.5 : -0.41], surface: "metal" }, { min: [0.24, 1.08, side > 0 ? 0.37 : -0.5], max: [0.5, roofY, side > 0 ? 0.5 : -0.37], surface: "metal" });
  }
  for (let index of [0.28, -0.96]) kit.add(DARK, chamferBoxGeometry(0.05, 0.06, 0.92, 0.01), { p: [index, roofY, 0] }, darkShade());
  for (let index = 0; index < 8; index++) kit.add(DARK, chamferBoxGeometry(0.03, 0.028, 0.9, 6e-3), { p: [-0.83 + index * 0.139, roofY + 0.012, 0] }, darkShade());
  kit.add(DARK, tubeGeometry([[0.44, 1.2, 0.44], [0.47, 1.25, 0.49], [0.41, 1.55, 0.5], [0.36, 1.6, 0.455]], 0.011, 5, false, 0.5), null, 0.5), kit.add(DARK, cylinderGeometry(0.045, 0.05, 0.03, 10), { p: [-0.86, roofY + 0.045, 0.3] }, 0.5), kit.add(context.mats.emissive(16747026, 0.9), latheProfile([[0.04, 0], [0.04, 0.06], [0.03, 0.082], [0, 0.09]], 10), { p: [-0.86, roofY + 0.06, 0.3] }, 1, { raw: true });
  let tankX = -1.4, tankY = 1.23 + 0.05 + 0.155;
  for (let side of [-0.2, 0.2]) kit.add(DARK, chamferBoxGeometry(0.3, 0.07, 0.04, 8e-3), { p: [tankX, 1.262, side] }, 0.5), kit.add(DARK, cylinderGeometry(0.159, 0.159, 0.035, 16, true), { p: [tankX, tankY, side], r: [HALF_PI, 0, 0] }, 0.35);
  kit.add("steel_galv", latheProfile([[0, -0.37], [0.08, -0.36], [0.132, -0.33], [0.155, -0.27], [0.155, 0.27], [0.132, 0.33], [0.08, 0.36], [0, 0.37]], 16), { p: [tankX, tankY, 0], r: [HALF_PI, 0, 0] }, (px, py, pz) => 0.8 + 0.2 * valueNoise3(px * 8, py * 8, pz * 8)), kit.add("steel_galv", cylinderGeometry(0.09, 0.09, 0.07, 12, true), { p: [tankX, tankY, 0.39], r: [HALF_PI, 0, 0] }, 0.7), kit.add("steel_galv", cylinderGeometry(0.02, 0.02, 0.05, 8), { p: [tankX, tankY, 0.39], r: [HALF_PI, 0, 0] }, 0.9), kit.add("rubber", tubeGeometry([[tankX, tankY, 0.41], [tankX + 0.05, tankY - 0.02, 0.46], [tankX + 0.2, tankY - 0.15, 0.44], [-1.07, 1.1, 0.38], [-1, 0.98, 0.36]], 0.012, 5, false, 0.5), null, 1), kit.push({ p: [tankX, tankY, 0], r: [0, 0, 0.7] }), kit.cdecal(context.mats.decal("hazard_flammable"), 0.157, 0.12, { p: [0, 0, -0.05], r: [-HALF_PI, 0, 0] }), kit.cdecal(context.mats.label("LPG", { color: "red", font: "stencil", distress: 0.3 }), 0.157, 0.16, { p: [0, 0, 0.14], r: [-HALF_PI, 0, 0] }), kit.pop();
  let mastX = 0.6, mastX2 = 0.73, mastZ = 0.375, mastBottom = 0.08, mastTop = 2.02;
  for (let side of [1, -1]) {
    let z = side * mastZ, section = [[mastX, z], [mastX2, z], [mastX2, z - side * 0.065], [mastX2 - 0.014, z - side * 0.065], [mastX2 - 0.014, z - side * 0.014], [mastX + 0.014, z - side * 0.014], [mastX + 0.014, z - side * 0.065], [mastX, z - side * 0.065]];
    kit.add(DARK, extrudeOutline(ensureCounterClockwise(section.map((point) => [point[0], -point[1]])), mastTop - mastBottom, { soft: 0 }), { p: [0, (mastBottom + mastTop) / 2, 0], r: [-HALF_PI, 0, 0] }, darkShade()), kit.add(DARK, chamferBoxGeometry(0.085, 1.86, 0.036, 6e-3), { p: [0.665, 0.13 + halfRise + 0.93, side * 0.335] }, darkShade() * 1.25), kit.decal(context.mats.decal("hazard_general"), 0.1, { p: [0.665, 1.3, side * (mastZ + 2e-3)], r: [0, side > 0 ? 0 : PI_D, 0] });
    let from = [0.36, 0.66, side * 0.3], to = [0.6, 0.86, side * 0.33], middle = [0.5, 0.777, side * 0.317];
    kit.add(DARK, strutGeometry(from, middle, 0.034, 8, true), null, 0.55), kit.add("steel_bare", strutGeometry(middle, to, 0.018, 6), null, 1);
    let chainZ = side * 0.13, topY = 1.9 + halfRise, pulley = 0.055, chain = [[0.725, 0.5 + mastRise, chainZ], [0.725, topY, chainZ]];
    for (let index = 0.5; index < PI_D; index += 0.55) chain.push([0.67 + Math.cos(index) * pulley, topY + Math.sin(index) * pulley, chainZ]);
    chain.push([0.615, topY, chainZ], [0.615, 1, chainZ]);
    let link = 0;
    for (let index = 0; index < chain.length - 1; index++) {
      let from2 = chain[index], to2 = chain[index + 1], length = Math.hypot(to2[0] - from2[0], to2[1] - from2[1]), count = Math.max(1, Math.round(length / 0.058));
      for (let step = 0; step < count; step++, link++) {
        let ratio = step / count, ratio2 = (step + 0.86) / count, at = (ratioAt) => [from2[0] + (to2[0] - from2[0]) * ratioAt, from2[1] + (to2[1] - from2[1]) * ratioAt, chainZ];
        kit.add("steel_worn", beamGeometry(at(ratio), at(ratio2), 0.011, link % 2 ? 0.034 : 0.022, 0, true), null, link % 2 ? 0.55 : 0.75);
      }
    }
    kit.add(DARK, cylinderGeometry(pulley - 6e-3, pulley - 6e-3, 0.04, 12), { p: [0.67, topY, chainZ], r: [HALF_PI, 0, 0] }, 0.7);
  }
  kit.add(DARK, chamferBoxGeometry(0.04, 0.09, 0.78, 8e-3), { p: [mastX - 0.012, 1.96, 0] }, darkShade()), kit.add(DARK, chamferBoxGeometry(0.04, 0.12, 0.78, 8e-3), { p: [mastX - 0.012, 0.42, 0] }, darkShade()), kit.add(DARK, chamferBoxGeometry(0.07, 0.09, 0.66, 8e-3), { p: [0.665, 1.99 + halfRise, 0] }, darkShade()), kit.add(DARK, cylinderGeometry(0.048, 0.048, 1.15, 10), { p: [0.645, 0.72, 0] }, 0.6), kit.add(DARK, cylinderGeometry(0.055, 0.055, 0.05, 10), { p: [0.645, 1.3, 0] }, 0.5), kit.add("steel_bare", cylinderGeometry(0.027, 0.027, 0.64 + halfRise, 8, true), { p: [0.645, 1.31 + (0.64 + halfRise) / 2, 0] }, 1), kit.label("MAX 2500 kg", { color: "yellow", font: "stencil", distress: 0.3 }, 0.5, 0.05, { p: [mastX - 0.033, 0.42, 0], r: [0, -HALF_PI, 0] });
  for (let side of [0.21, 0.245]) kit.add("rubber", tubeGeometry([[0.6, 1.25, side], [0.59, 1.65 + halfRise * 0.6, side], [0.655, 1.86 + halfRise, side + 5e-3], [0.735, 1.6 + halfRise * 1.2, side], [0.74, 0.56 + mastRise, side]], 0.011, 5, false, 0.5), null, 1);
  kit.push({ p: [0, mastRise, 0] });
  let carriageY = 0.06;
  for (let side of [carriageY + 0.12, carriageY + 0.5]) kit.add(DARK, chamferBoxGeometry(0.04, 0.1, 1.02, 8e-3), { p: [0.755, side, 0] }, darkShade());
  kit.add("hazard_stripes", boxGeometry(3e-3, 0.06, 0.4), { p: [0.7765, carriageY + 0.5, 0] }, 0.9);
  for (let side of [1, -1]) kit.add(DARK, chamferBoxGeometry(0.03, 0.5, 0.06, 6e-3), { p: [0.745, carriageY + 0.31, side * 0.3] }, darkShade()), kit.add(DARK, chamferBoxGeometry(0.11, 0.36, 0.022, 5e-3), { p: [0.685, carriageY + 0.31, side * 0.305] }, darkShade()), kit.add(DARK, chamferBoxGeometry(0.03, 0.78, 0.04, 6e-3), { p: [0.755, carriageY + 0.94, side * 0.5] }, darkShade()), kit.add("steel_worn", cylinderGeometry(0.04, 0.04, 0.03, 10), { p: [0.67, carriageY + 0.2, side * 0.325], r: [HALF_PI, 0, 0] }, 0.7);
  kit.add(DARK, chamferBoxGeometry(0.03, 0.04, 1.04, 6e-3), { p: [0.755, carriageY + 1.33, 0] }, darkShade()), kit.add(DARK, chamferBoxGeometry(0.02, 0.03, 1, 4e-3), { p: [0.755, carriageY + 0.94, 0] }, darkShade());
  for (let side = -2; side <= 2; side++) kit.add(DARK, chamferBoxGeometry(0.02, 0.76, 0.02, 4e-3), { p: [0.755, carriageY + 0.94, side * 0.165] }, darkShade());
  let tipY = 0.035;
  for (let side of [1, -1]) {
    let tine = extrudeOutline([[0.777, tipY], [1.45, tipY], [1.7, tipY + 6e-3], [1.7, tipY + 0.016], [0.87, tipY + 0.046], [0.826, tipY + 0.075], [0.822, tipY + 0.62], [0.777, tipY + 0.62]], 0.1, { soft: 0.45 });
    kit.add("steel_worn", tine, { p: [0, 0, side * 0.26] }, (px, py, pz) => {
      let ratio = clampBetween((px - 0.8) / 0.9, 0, 1), noise = valueNoise3(px * 14, pz * 30 + side);
      return (0.5 + 0.5 * ratio) * (0.8 + 0.2 * noise);
    }), kit.add(DARK, chamferBoxGeometry(0.075, 0.05, 0.112, 6e-3), { p: [0.772, carriageY + 0.575, side * 0.26] }, 0.55), kit.add(DARK, chamferBoxGeometry(0.03, 0.04, 0.112, 6e-3), { p: [0.79, carriageY + 0.07, side * 0.26] }, 0.55);
  }
  kit.pop();
  let topHeight = Math.max(2.2, 0.06 + mastRise + 1.36, 2.04 + halfRise);
  return kit.finish({ size: [3.4, topHeight, 1.25], colliders: [{ min: [-1.7, 0, -0.6], max: [0.58, 1.24, 0.6], surface: "metal" }, { min: [-1.56, 1.24, -0.4], max: [-1.22, 1.6, 0.4], surface: "metal" }, { min: [-0.88, 1.24, -0.24], max: [-0.7, 1.66, 0.24], surface: "rubber" }, { min: [0.56, 0, -0.42], max: [0.78, 2.04 + halfRise, 0.42], surface: "metal" }, { min: [0.72, mastRise, -0.53], max: [0.8, mastRise + 1.42, 0.53], surface: "metal" }, { min: [0.8, mastRise, -0.33], max: [1.7, mastRise + 0.1, 0.33], surface: "metal" }, { min: [-1.02, 2, -0.5], max: [0.32, 2.1, 0.5], surface: "metal" }, ...posts] });
}
function buildGenerator(context, options) {
  let kit = new PropKit(context, "generator", options.seed || 0), random = kit.rng, [paint, paintTint] = pickPaint(options.color, "yellow"), shade = (amount = 1) => typeof paintTint == "number" ? paintTint * amount : paintTint.map((channel) => channel * amount), DARK = "steel_dark", halfD = 0.46, endX = 1.03, bottomY = 0.3, topY = 1.16, midY = (bottomY + topY) / 2;
  for (let side of [1, -1]) {
    kit.add(DARK, chamferBoxGeometry(2.2, 0.14, 0.1, 0.012), { p: [0, 0.07, side * 0.4] }, 0.6);
    for (let x of [-0.45, 0.45]) kit.add(DARK, boxGeometry(0.22, 0.075, 4e-3), { p: [x, 0.075, side * 0.451] }, 0.12);
  }
  for (let side of [-0.85, 0, 0.85]) kit.add(DARK, boxGeometry(0.1, 0.1, 0.72), { p: [side, 0.07, 0] }, 0.55);
  kit.add(DARK, chamferBoxGeometry(2.1, 0.17, 0.94, 0.012), { p: [0, 0.215, 0] }, 0.8), kit.add(paint, chamferBoxGeometry(2.06, topY - bottomY, halfD * 2, 0.025), { p: [0, midY, 0] }, shade()), kit.add(paint, chamferBoxGeometry(2.13, 0.045, 0.99, 0.014), { p: [0, topY + 0.02, 0] }, shade(0.9));
  for (let side of [-0.52, 0.52]) kit.add(paint, boxGeometry(0.04, 0.012, 0.95), { p: [side, topY + 0.046, 0] }, shade(0.85));
  for (let side of [1, -1]) {
    let turn = side > 0 ? 0 : PI_D;
    [-0.66, 0, 0.66].forEach((x, index) => {
      kit.add(paint, chamferBoxGeometry(0.62, 0.72, 0.012, 6e-3), { p: [x, midY + 0.01, side * (halfD + 4e-3)] }, shade(random.range(0.9, 1))), kit.add(DARK, boxGeometry(0.03, 0.11, 0.016), { p: [x + 0.27, midY, side * (halfD + 0.012)] }, 0.6), kit.add("steel_galv", boxGeometry(0.012, 0.03, 6e-3), { p: [x + 0.27, midY + 0.03, side * (halfD + 0.022)] }, 0.8);
      for (let offset of [-0.25, 0.25]) kit.add("steel_galv", cylinderGeometry(9e-3, 9e-3, 0.06, 5, true), { p: [x - 0.305, midY + offset, side * (halfD + 0.012)] }, 0.7);
      if (index > 0) {
        let count = index === 2 ? 8 : 5, width = 0.42, y = index === 2 ? midY + 0.14 : midY - 0.16;
        kit.add(DARK, boxGeometry(width, count * 0.05, 4e-3), { p: [x - 0.03, y, side * (halfD + 0.0105)] }, 0.12);
        for (let index = 0; index < count; index++) kit.add(paint, boxGeometry(width, 0.04, 5e-3), { p: [x - 0.03, y + (index - (count - 1) / 2) * 0.05, side * (halfD + 0.018)], r: [side * 0.6, 0, 0] }, shade(0.82));
        index === 2 && kit.decal(context.mats.decal("rust_run"), 0.3, { p: [x - 0.03, y - 0.36, side * (halfD + 0.011)], r: [0, turn, 0] });
      }
    }), kit.label(options.label || "GEN-0" + (1 + kit.seed % 2), { color: "black", font: "stencil", distress: 0.35 }, 0.5, 0.13, { p: [-0.66 * side, midY + 0.17, side * (halfD + 0.0108)], r: [0, turn, 0] }), kit.decal(context.mats.decal("hazard_voltage"), 0.15, { p: [-0.66 * side - side * 0.18, midY - 0.17, side * (halfD + 0.0108)], r: [0, turn, 0] });
  }
  kit.add(DARK, boxGeometry(4e-3, 0.66, 0.74), { p: [endX + 1e-3, midY, 0] }, 0.1);
  for (let louver = 0; louver < 11; louver++) kit.add(paint, boxGeometry(6e-3, 0.046, 0.74), { p: [endX + 0.012, midY - 0.3 + louver * 0.06, 0], r: [0, 0, -0.6] }, shade(0.8));
  for (let louver of [1, -1]) kit.add(paint, boxGeometry(0.03, 0.72, 0.03), { p: [endX + 0.012, midY, louver * 0.385] }, shade(0.9)), kit.add(paint, boxGeometry(0.03, 0.03, 0.8), { p: [endX + 0.012, midY + louver * 0.345, 0] }, shade(0.9));
  let panelX = -endX - 4e-3, panelZ = 0.14;
  kit.add(DARK, chamferBoxGeometry(0.01, 0.44, 0.52, 4e-3), { p: [panelX, 0.87, panelZ] }, 0.45), kit.add(paint, chamferBoxGeometry(0.075, 0.014, 0.56, 4e-3), { p: [panelX - 0.03, 1.1, panelZ], r: [0, 0, 0.12] }, shade(0.9));
  for (let side of [1, -1]) kit.add(paint, boxGeometry(0.06, 0.44, 0.012), { p: [panelX - 0.025, 0.87, panelZ + side * 0.268] }, shade(0.9));
  let faceX = panelX - 55e-4, faceTurn = [0, -HALF_PI, 0];
  kit.add(context.mats.emissive(8840104, 0.32), flatPlane(0.13, 0.07), { p: [faceX - 1e-3, 0.99, panelZ - 0.12], r: faceTurn }, 1, { raw: true, cast: false }), kit.add(DARK, chamferBoxGeometry(8e-3, 0.09, 0.15, 3e-3), { p: [faceX + 3e-3, 0.99, panelZ - 0.12] }, 0.3), kit.add("steel_galv", cylinderGeometry(0.02, 0.02, 0.012, 10), { p: [faceX - 4e-3, 1, panelZ + 0.19], r: [0, 0, HALF_PI] }, 0.7), kit.add(context.mats.emissive(4063082, 3.2), cylinderGeometry(0.013, 0.013, 0.014, 10), { p: [faceX - 9e-3, 1, panelZ + 0.19], r: [0, 0, HALF_PI] }, 1, { raw: true }), kit.add(paint, cylinderGeometry(0.042, 0.042, 6e-3, 12), { p: [faceX - 3e-3, 0.8, panelZ + 0.17], r: [0, 0, HALF_PI] }, 1), kit.add("plastic_red", latheProfile([[0, 0], [0.018, 0], [0.018, 0.018], [0.03, 0.02], [0.03, 0.034], [0.02, 0.042], [0, 0.044]], 10), { p: [faceX - 4e-3, 0.8, panelZ + 0.17], r: [0, 0, HALF_PI] }, 0.95);
  for (let index = 0; index < 3; index++) {
    let z = panelZ - 0.2 + index * 0.105;
    kit.add("aluminium", cylinderGeometry(0.04, 0.042, 0.012, 10), { p: [faceX - 4e-3, 0.86, z], r: [0, 0, HALF_PI] }, 0.8), kit.add("aluminium", cylinderGeometry(0.034, 0.034, 2e-3, 10), { p: [faceX - 0.0105, 0.86, z], r: [0, 0, HALF_PI] }, 1), kit.add(DARK, boxGeometry(2e-3, 0.028, 4e-3), { p: [faceX - 0.0125, 0.868, z + 5e-3], r: [random.range(-1, 1), 0, 0] }, 0.3);
  }
  for (let index = 0; index < 5; index++) kit.add(index === 0 ? "plastic_red" : DARK, boxGeometry(0.014, 0.04, 0.022), { p: [faceX - 6e-3, 0.74, panelZ - 0.2 + index * 0.03], r: [0, 0, random() < 0.5 ? 0.25 : -0.25] }, 0.8);
  kit.decal(context.mats.decal("hazard_voltage"), 0.13, { p: [-endX - 2e-3, 0.95, -0.28], r: faceTurn }), kit.label("DANGER", { color: "red", font: "stencil", distress: 0.3 }, 0.22, 0.05, { p: [-endX - 2e-3, 0.82, -0.28], r: faceTurn });
  let caps = [["plastic_red", 0.02], ["plastic_blue", 0.2], ["plastic_blue", -0.25]];
  for (let [look, z] of caps) kit.add(DARK, chamferBoxGeometry(0.02, 0.12, 0.1, 6e-3), { p: [-endX - 8e-3, 0.5, z] }, 0.4), kit.add(look, strutGeometry([-endX - 0.01, 0.5, z], [-endX - 0.06, 0.47, z], 0.036, 10, true), null, 0.9);
  kit.add("plastic_blue", strutGeometry([-endX - 0.06, 0.47, 0.2], [-endX - 0.068, 0.39, 0.2], 0.03, 8, true, 0.02), null, 0.85), kit.add("rubber", tubeGeometry([[-endX - 0.066, 0.4, 0.2], [-endX - 0.064, 0.25, 0.21], [-endX - 0.05, 0.06, 0.26], [-endX + 0.05, 0.016, 0.4], [-endX + 0.3, 0.016, 0.478], [-0.35, 0.016, 0.486]], 0.014, 5, false, 0.5), null, 1);
  let roofY = topY + 0.0425;
  kit.add(DARK, chamferBoxGeometry(0.2, 0.012, 0.14, 4e-3), { p: [0, roofY + 4e-3, 0] }, 0.6), kit.add("steel_galv", torusGeometry(0.045, 0.014, 5, 10), { p: [0, roofY + 0.058, 0] }, 0.7);
  let stack = [0.72, roofY, 0.24];
  return kit.add("steel_rust", cylinderGeometry(0.062, 0.066, 0.025, 12), { p: [stack[0], roofY + 0.012, stack[2]] }, 0.6), kit.add("steel_rust", cylinderGeometry(0.04, 0.04, 0.17, 12, true), { p: [stack[0], roofY + 0.085, stack[2]] }, (px, py) => 0.45 + 0.55 * clampBetween((roofY + 0.17 - py) / 0.17, 0, 1)), kit.add("steel_rust", cylinderGeometry(0.034, 0.034, 2e-3, 10), { p: [stack[0], roofY + 0.15, stack[2]] }, 0.08), kit.add("steel_rust", cylinderGeometry(0.046, 0.046, 5e-3, 12), { p: [stack[0] - 0.012, roofY + 0.186, stack[2]], r: [0, 0, 0.5] }, 0.6), kit.decal(context.mats.decal("scorch"), 0.3, { p: [stack[0], roofY + 1e-3, stack[2]], r: [-HALF_PI, 0, 0] }), kit.add(DARK, strutGeometry([-0.72, 0.25, 0.46], [-0.72, 0.32, 0.5], 0.03, 8, true), null, 0.6), kit.add("plastic_red", strutGeometry([-0.72, 0.32, 0.5], [-0.72, 0.338, 0.51], 0.037, 10, true), null, 0.9), kit.decal(context.mats.decal("hazard_flammable"), 0.11, { p: [-0.52, 0.215, 0.4712] }), kit.label("DIESEL", { color: "white", font: "stencil", distress: 0.4 }, 0.2, 0.05, { p: [-0.34, 0.215, 0.4712] }), kit.finish({ colliders: [{ min: [-1.1, 0, -0.5], max: [1.1, 1.21, 0.5], surface: "metal" }] });
}
function buildDumpster(context, options) {
  let kit = new PropKit(context, "dumpster", options.seed || 0), random = kit.rng, [paint, paintTint] = pickPaint(options.color, "green"), shade = (amount = 1) => typeof paintTint == "number" ? paintTint * amount : paintTint.map((channel) => channel * amount), halfW = 0.89, bottomY = 0.2, topY = 1.12, frontBottom = 0.3, frontTop = 0.5, rearBottom = -0.44, rearTop = -0.5, wall = 0.022, outline = [[-frontTop, topY], [-frontBottom, bottomY], [-rearBottom, bottomY], [-rearTop, topY], [-rearTop - wall, topY], [-rearBottom - wall * 0.8, bottomY + wall], [-frontBottom + wall * 0.8, bottomY + wall], [-frontTop + wall, topY]], offset = kit.seed * 2.3;
  kit.add(paint, extrudeOutline(outline, halfW * 2, { soft: 0 }), { r: [0, HALF_PI, 0] }, (px, py, pz) => {
    let unused = Math.abs(pz) < 0.4 && py > bottomY + 0.01 && py < topY - 0.01 && Math.abs(px) < halfW - 0.01;
    return shade(0.9 + 0.1 * valueNoise3(px * 3 + offset, py * 3));
  });
  for (let side of [1, -1]) {
    kit.add(paint, extrudeOutline([[-frontTop, topY], [-frontBottom, bottomY], [-rearBottom, bottomY], [-rearTop, topY]], wall, { soft: 0 }), { p: [side * (halfW - wall / 2), 0, 0], r: [0, HALF_PI, 0] }, shade(0.95)), kit.add(paint, chamferBoxGeometry(0.05, 0.045, frontTop - rearTop + 0.04, 8e-3), { p: [side * halfW, topY, 0] }, shade(0.9));
    for (let z of [-0.22, 0.14]) kit.add(paint, chamferBoxGeometry(0.03, 0.84, 0.05, 6e-3), { p: [side * (halfW + 0.012), 0.66, z] }, shade(0.9));
    kit.add(paint, chamferBoxGeometry(0.035, 0.1, 0.84, 8e-3), { p: [side * (halfW + 0.014), 0.93, 0] }, shade(0.85)), kit.add("steel_worn", strutGeometry([side * (halfW + 0.01), 0.93, 0.3], [side * (halfW + 0.065), 0.93, 0.3], 0.03, 10, true), null, 0.7), kit.add("steel_worn", cylinderGeometry(0.042, 0.042, 8e-3, 10), { p: [side * (halfW + 0.064), 0.93, 0.3], r: [0, 0, HALF_PI] }, 0.6);
  }
  kit.add(paint, chamferBoxGeometry(halfW * 2 + 0.04, 0.045, 0.05, 8e-3), { p: [0, topY, frontTop] }, shade(0.9)), kit.add(paint, chamferBoxGeometry(halfW * 2 + 0.04, 0.045, 0.05, 8e-3), { p: [0, topY, rearTop] }, shade(0.9));
  let frontSlope = Math.atan2(frontTop - frontBottom, topY - bottomY), rearSlope = Math.atan2(rearTop - rearBottom, topY - bottomY);
  for (let x of [-0.6, -0.2, 0.2, 0.6]) kit.add(paint, beamGeometry([x, bottomY + 0.03, frontBottom + 0.022], [x, topY - 0.04, frontTop + 0.012], 0.055, 0.03, 6e-3), null, shade(0.9)), kit.add(paint, beamGeometry([x, bottomY + 0.03, rearBottom - 0.016], [x, topY - 0.04, rearTop - 0.012], 0.055, 0.03, 6e-3), null, shade(0.9));
  kit.add(paint, beamGeometry([-halfW, bottomY + 0.5, frontBottom + 0.022 + 0.5 * (frontTop - frontBottom) / (topY - bottomY)], [halfW, bottomY + 0.5, frontBottom + 0.022 + 0.5 * (frontTop - frontBottom) / (topY - bottomY)], 0.03, 0.06, 6e-3), { r: [0, 0, 0] }, shade(0.88));
  let frontAt = (y) => frontBottom + (y - bottomY) * (frontTop - frontBottom) / (topY - bottomY) + 3e-3;
  kit.label(options.label || "B4 WASTE " + (11 + kit.seed % 2), { color: "white", font: "stencil", distress: 0.5 }, 0.36, 0.09, { p: [-0.4, 0.93, frontAt(0.93)], r: [-frontSlope, 0, 0] }), kit.decal(context.mats.decal("grime_streak"), 0.36, { p: [0.4, 0.82, frontAt(0.82)], r: [-frontSlope, 0, 0] }), kit.decal(context.mats.decal("rust_run"), 0.3, { p: [0, 0.5, frontAt(0.5)], r: [-frontSlope, 0, 0] }), kit.decal(context.mats.decal("logo_c"), 0.26, { p: [0.4, 0.42, frontAt(0.42)], r: [-frontSlope, 0, 0] }), kit.decal(context.mats.decal("leak_stain"), 0.34, { p: [-0.4, 0.45, frontAt(0.45)], r: [-frontSlope, 0, 0] });
  let lidY = topY + 0.045, hingeZ = rearTop - 0.02;
  kit.add("steel_galv", strutGeometry([-halfW - 0.02, lidY, hingeZ], [halfW + 0.02, lidY, hingeZ], 0.013, 6, true), null, 0.7);
  let addLid = (x, angle) => {
    kit.push({ p: [x, lidY, hingeZ], r: [angle, 0, 0] });
    let depth = 1.07, lid = roundedBoxGeometry(0.885, 0.04, depth, 0.016, 3, 3, 4);
    deformVertices(lid, (side) => {
      side.y > 0 && (side.y += 0.018 * Math.cos(side.z / depth * PI_D) * Math.cos(side.x / 0.885 * PI_D));
    }), lid.computeVertexNormals();
    let shade = random.range(0.75, 0.95);
    kit.add("plastic_grey", lid, { p: [0, 5e-3, depth / 2] }, shade);
    for (let side of [-0.26, 0.26]) kit.add("plastic_grey", chamferBoxGeometry(0.07, 0.016, depth - 0.16, 6e-3), { p: [side, 0.036, depth / 2] }, shade * 0.9);
    kit.add("plastic_grey", chamferBoxGeometry(0.3, 0.035, 0.05, 0.01), { p: [0, 0.02, depth + 0.01] }, shade * 0.8);
    for (let side of [-0.3, 0.3]) kit.add("plastic_grey", chamferBoxGeometry(0.08, 0.03, 0.09, 8e-3), { p: [side, 5e-3, 0.03] }, shade * 0.8);
    kit.pop();
  };
  addLid(-0.45, 0), addLid(0.45, HALF_PI + 0.07 + random.range(0, 0.05));
  for (let [x, y, z, scale] of [[0.45, 0.93, 0.05, 1], [0.66, 0.9, -0.24, 0.8], [0.22, 0.86, -0.2, 0.85]]) {
    let bag = roundedBoxGeometry(0.46 * scale, 0.4 * scale, 0.42 * scale, 0.17 * scale, 3, 3, 3), offset = random() * 20;
    deformVertices(bag, (point) => {
      let noise = valueNoise3(point.x * 9 + offset, point.y * 9, point.z * 9) - 0.5;
      point.x += noise * 0.06, point.z += noise * 0.06, point.y += noise * 0.04;
    }), kit.add("polymer_black", smoothNormals(bag), { p: [x, y, z], r: [random() * 0.5, random() * 6, 0] }, 0.8);
  }
  kit.add("cardboard", ribbonGeometry([[0.2, 0.9, 0.2], [0.24, 1.14, 0.26], [0.3, 1.2, 0.33]], [0.16, 0, -0.05]), null, 0.7);
  for (let x of [-0.7, 0.7]) for (let z of [-0.3, 0.17]) {
    kit.push({ p: [x, 0, z], r: [0, random() * 6, 0] }), kit.add("steel_galv", chamferBoxGeometry(0.13, 0.012, 0.11, 3e-3), { p: [0, 0.194, 0] }, 0.7);
    for (let side of [1, -1]) kit.add("steel_galv", beamGeometry([0, 0.19, side * 0.034], [0.035, 0.08, side * 0.034], 0.05, 6e-3, 0, true), null, 0.65);
    kit.add("rubber", cylinderGeometry(0.08, 0.08, 0.045, 14), { p: [0.035, 0.08, 0], r: [HALF_PI, 0, 0] }, 0.9), kit.add("steel_galv", cylinderGeometry(0.035, 0.035, 0.05, 8), { p: [0.035, 0.08, 0], r: [HALF_PI, 0, 0] }, 0.6), kit.pop();
  }
  return kit.finish({ colliders: [{ min: [-0.95, 0.05, -0.56], max: [0.95, 1.2, 0.55], surface: "metal" }] });
}
function buildToolboxCart(context, options) {
  let kit = new PropKit(context, "toolbox_cart", options.seed || 0), random = kit.rng, [paint, paintTint] = pickPaint(options.color, "red"), shade = (y = 1) => typeof paintTint == "number" ? paintTint * y : paintTint.map((channel) => channel * y), centerX = 0.04, width = 0.74, bottomY = 0.125, topY = 0.785, halfD = 0.23;
  kit.add(paint, chamferBoxGeometry(width, topY - bottomY, halfD * 2, 0.012), { p: [centerX, (bottomY + topY) / 2, 0] }, shade()), kit.add("steel_dark", chamferBoxGeometry(width + 0.01, 0.02, halfD * 2 + 0.01, 6e-3), { p: [centerX, bottomY + 4e-3, 0] }, 0.5);
  let drawers = [0.075, 0.075, 0.1, 0.13, 0.19], openDrawer = 1 + kit.seed % 3, drawerTop = topY - 0.03;
  drawers.forEach((height, index) => {
    let pull = index === openDrawer ? 0.05 : random() < 0.3 ? 4e-3 : 0, y = drawerTop - height / 2;
    if (kit.add(paint, chamferBoxGeometry(width - 0.05, height - 0.01, 0.014, 4e-3), { p: [centerX, y, halfD + 5e-3 + pull] }, shade(random.range(0.9, 1))), kit.add("aluminium", chamferBoxGeometry(width - 0.09, 0.016, 0.016, 4e-3), { p: [centerX, y + height / 2 - 0.02, halfD + 0.019 + pull] }, 0.85), pull > 0.01) {
      kit.add("steel_dark", boxGeometry(width - 0.07, height - 0.02, pull), { p: [centerX, y, halfD + pull / 2] }, 0.4), kit.add("polymer_black", boxGeometry(width - 0.08, 4e-3, pull), { p: [centerX, y + height / 2 - 0.012, halfD + pull / 2] }, 0.3);
      for (let slot = 0; slot < 4; slot++) kit.add("steel_bare", strutGeometry([centerX - 0.25 + slot * 0.15, y + height / 2 - 0.016, halfD + 8e-3], [centerX - 0.23 + slot * 0.15, y + height / 2 - 0.014, halfD + pull - 0.012], 7e-3, 5, true), null, 0.8);
    }
    drawerTop -= height;
  }), kit.add("steel_bare", cylinderGeometry(0.011, 0.011, 8e-3, 8), { p: [centerX + width / 2 - 0.06, topY - 0.016, halfD + 4e-3], r: [HALF_PI, 0, 0] }, 0.8), kit.add("rubber", boxGeometry(width - 0.04, 6e-3, halfD * 2 - 0.04), { p: [centerX, topY + 3e-3, 0] }, 0.9), kit.add(paint, chamferBoxGeometry(width, 0.03, 0.014, 4e-3), { p: [centerX, topY + 0.013, -halfD + 7e-3] }, shade(0.95));
  for (let side of [1, -1]) kit.add(paint, chamferBoxGeometry(0.014, 0.03, halfD * 2, 4e-3), { p: [centerX + side * (width / 2 - 7e-3), topY + 0.013, 0] }, shade(0.95));
  kit.add("aluminium", tubeGeometry([[centerX - width / 2, 0.56, -0.17], [-0.41, 0.6, -0.17], [-0.435, 0.73, -0.17], [-0.435, 0.73, 0.17], [-0.41, 0.6, 0.17], [centerX - width / 2, 0.56, 0.17]], 0.012, 6, false, 0.2), null, 0.85);
  for (let sideX of [1, -1]) for (let sideZ of [1, -1]) {
    kit.push({ p: [centerX + sideX * (width / 2 - 0.07), 0, sideZ * (halfD - 0.06)], r: [0, sideX > 0 ? random() * 6 : 0, 0] }), kit.add("steel_galv", chamferBoxGeometry(0.08, 8e-3, 0.07, 2e-3), { p: [0, 0.119, 0] }, 0.7);
    for (let fork of [1, -1]) kit.add("steel_galv", beamGeometry([0, 0.117, fork * 0.022], [0.02, 0.05, fork * 0.022], 0.035, 4e-3, 0, true), null, 0.65);
    kit.add("rubber", cylinderGeometry(0.05, 0.05, 0.03, 12), { p: [0.02, 0.05, 0], r: [HALF_PI, 0, 0] }, 0.9), kit.add("steel_galv", cylinderGeometry(0.02, 0.02, 0.034, 6), { p: [0.02, 0.05, 0], r: [HALF_PI, 0, 0] }, 0.6), kit.pop();
  }
  kit.label(options.label || "MAINT " + (1 + kit.seed % 2), { color: "white", font: "stencil", distress: 0.4 }, 0.3, 0.07, { p: [centerX + width / 2 + 2e-3, 0.6, 0], r: [0, HALF_PI, 0] }), kit.decal(context.mats.decal("logo_d"), 0.2, { p: [centerX + width / 2 + 2e-3, 0.42, 0], r: [0, HALF_PI, 0] }), kit.decal(context.mats.decal("grime_streak"), 0.3, { p: [centerX, 0.45, -halfD - 2e-3], r: [0, PI_D, 0] });
  let trayY = topY + 6e-3;
  kit.push({ p: [centerX - 0.18, trayY, 0.08], r: [0, 0.5, 0] }), kit.add("steel_bare", chamferBoxGeometry(0.2, 6e-3, 0.02, 2e-3), { p: [0, 4e-3, 0] }, 0.9), kit.add("steel_bare", torusGeometry(0.016, 6e-3, 4, 10), { p: [0.11, 5e-3, 0], r: [HALF_PI, 0, 0] }, 0.9), kit.add("steel_bare", torusGeometry(0.017, 6e-3, 4, 7, PI_D * 1.4), { p: [-0.112, 5e-3, 0], r: [HALF_PI, 0, 2.2] }, 0.9), kit.pop(), kit.push({ p: [centerX + 0.02, trayY, -0.1], r: [0, -0.3, 0] }), kit.add("wood_pallet", strutGeometry([-0.14, 0.014, 0], [0.12, 0.016, 0], 0.012, 6, true, 0.01), null, 0.9), kit.add("steel_dark", chamferBoxGeometry(0.032, 0.03, 0.1, 6e-3), { p: [0.125, 0.017, 5e-3] }, 0.8), kit.pop(), kit.push({ p: [centerX + 0.2, trayY, 0.1], r: [0, 0.12, 0] }), kit.add("polymer_black", chamferBoxGeometry(0.22, 0.014, 0.05, 4e-3), { p: [0, 7e-3, 0] }, 0.6);
  for (let index = 0; index < 6; index++) kit.add("steel_bare", cylinderGeometry(8e-3 + index * 14e-4, 8e-3 + index * 14e-4, 0.03, 8), { p: [-0.085 + index * 0.034, 0.029, 0] }, 0.9);
  kit.pop(), kit.add("plastic_blue", cylinderGeometry(0.032, 0.032, 0.13, 12), { p: [centerX + 0.28, trayY + 0.065, -0.12] }, 0.9), kit.add("steel_bare", latheProfile([[0.032, 0], [0.028, 0.012], [0.014, 0.018], [0.014, 0.018], [0.014, 0.03], [0, 0.03]], 10), { p: [centerX + 0.28, trayY + 0.13, -0.12] }, 0.9), kit.add("plastic_red", cylinderGeometry(0.012, 0.012, 0.014, 8), { p: [centerX + 0.28, trayY + 0.165, -0.12] }, 0.95), kit.add("paint_yellow", strutGeometry([centerX - 0.3, trayY + 0.012, -0.13], [centerX - 0.2, trayY + 0.012, -0.16], 0.014, 7, true), null, 0.9), kit.add("steel_bare", strutGeometry([centerX - 0.2, trayY + 0.012, -0.16], [centerX - 0.08, trayY + 0.01, -0.196], 4e-3, 5, true), null, 0.9);
  let rag = roundedBoxGeometry(0.2, 0.02, 0.15, 9e-3, 4, 3, 4), offset = random() * 9;
  return deformVertices(rag, (point) => {
    point.y += 0.012 * valueNoise3(point.x * 30 + offset, point.z * 30) * (point.y > 0 ? 1 : 0), point.x += 0.012 * (valueNoise3(point.z * 20, offset) - 0.5);
  }), kit.add(kit.mat("glove_fabric", { color: 8203044 }), smoothNormals(rag), { p: [centerX - 0.26, trayY + 0.01, 0.12], r: [0, 0.8, 0] }, 0.9), kit.finish();
}
function registerMachineProps(register) {
  register("forklift", (context, options = {}) => buildForklift(context, options)), register("generator", (context, options = {}) => buildGenerator(context, options)), register("dumpster", (context, options = {}) => buildDumpster(context, options)), register("toolbox_cart", (context, options = {}) => buildToolboxCart(context, options));
}
var roundingScratch = new THREE.Vector3();
function softBoxGeometry(width, height, depth, radius = 0.02, anchor = "center") {
  radius = Math.min(radius, width / 2 - 1e-4, height / 2 - 1e-4, depth / 2 - 1e-4);
  let geometry = new THREE.BoxGeometry(width, height, depth, 3, 3, 3), positions = geometry.attributes.position, normals = geometry.attributes.normal, uvs = geometry.attributes.uv, halfW = width / 2, halfH = height / 2, halfD = depth / 2, snap = (value, half) => {
    let size = Math.abs(value), sign = Math.sign(value);
    return size > half - 1e-5 ? sign * half : sign * (half - radius);
  };
  for (let index = 0; index < positions.count; index++) {
    let px = snap(positions.getX(index), halfW), py = snap(positions.getY(index), halfH), pz = snap(positions.getZ(index), halfD), coreX = Math.max(-(halfW - radius), Math.min(halfW - radius, px)), coreY = Math.max(-(halfH - radius), Math.min(halfH - radius, py)), coreZ = Math.max(-(halfD - radius), Math.min(halfD - radius, pz));
    if (roundingScratch.set(px - coreX, py - coreY, pz - coreZ), roundingScratch.lengthSq() > 1e-10) {
      roundingScratch.normalize();
      let nx = normals.getX(index), ny = normals.getY(index), nz = normals.getZ(index);
      (Math.abs(px) > halfW - 1e-5 ? 1 : 0) + (Math.abs(py) > halfH - 1e-5 ? 1 : 0) + (Math.abs(pz) > halfD - 1e-5 ? 1 : 0) >= 2 ? (px = coreX + roundingScratch.x * radius, py = coreY + roundingScratch.y * radius, pz = coreZ + roundingScratch.z * radius, normals.setXYZ(index, roundingScratch.x, roundingScratch.y, roundingScratch.z)) : normals.setXYZ(index, nx, ny, nz);
    }
    positions.setXYZ(index, px, py, pz);
    let ax = Math.abs(normals.getX(index)), ay = Math.abs(normals.getY(index)), az = Math.abs(normals.getZ(index));
    ax >= ay && ax >= az ? uvs.setXY(index, pz, py) : ay >= ax && ay >= az ? uvs.setXY(index, px, pz) : uvs.setXY(index, px, py);
  }
  return anchor === "bottom" && geometry.translate(0, height / 2, 0), geometry;
}
var vec3 = (value, vy, vz) => new THREE.Vector3(value, vy, vz), toVector3 = (value) => value.isVector3 ? value : new THREE.Vector3(value[0], value[1], value[2]), UP = new THREE.Vector3(0, 1, 0), ONE_SCALE = new THREE.Vector3(1, 1, 1), betweenQuat = new THREE.Quaternion(), frameMatrix = new THREE.Matrix4();
function hashCell(x, y, z) {
  let hashed = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177);
  return hashed = Math.imul(hashed ^ hashed >>> 13, 1274126177), ((hashed ^ hashed >>> 16) >>> 0) / 4294967295;
}
function smoothNoise3(x, y, z) {
  let cellX = Math.floor(x), cellY = Math.floor(y), cellZ = Math.floor(z), fx = x - cellX, fy = y - cellY, fz = z - cellZ;
  fx = fx * fx * (3 - 2 * fx), fy = fy * fy * (3 - 2 * fy), fz = fz * fz * (3 - 2 * fz);
  let mix = (from, to, amount) => from + (to - from) * amount;
  return mix(mix(mix(hashCell(cellX, cellY, cellZ), hashCell(cellX + 1, cellY, cellZ), fx), mix(hashCell(cellX, cellY + 1, cellZ), hashCell(cellX + 1, cellY + 1, cellZ), fx), fy), mix(mix(hashCell(cellX, cellY, cellZ + 1), hashCell(cellX + 1, cellY, cellZ + 1), fx), mix(hashCell(cellX, cellY + 1, cellZ + 1), hashCell(cellX + 1, cellY + 1, cellZ + 1), fx), fy), fz);
}
function lcgRandom(seed) {
  let state = seed >>> 0;
  return () => (state = Math.imul(state, 1664525) + 1013904223 >>> 0, state / 4294967296);
}
var tintScratch = [1, 1, 1], WHITE_TINT = [1, 1, 1];
function weatherTint(x, y, z, base = WHITE_TINT, amount = 1) {
  let broad = smoothNoise3(x * 0.31 + 11.3, y * 0.23 + 5.1, z * 0.31 + 3.7), rustNoise = smoothNoise3(x * 1.7 + 40.2, 9.5, z * 1.7 + 17.9), shade = 1 - amount * (0.3 - 0.36 * broad), red = base[0] * shade, green = base[1] * shade, blue = base[2] * shade;
  if (rustNoise > 0.68) {
    let rust = Math.min(1, (rustNoise - 0.68) / 0.3) * 0.6 * amount * (0.35 + 0.65 * smoothNoise3(x * 0.9, y * 0.45, z * 0.9));
    red *= 1 + 0.45 * rust, green *= 1 - 0.3 * rust, blue *= 1 - 0.6 * rust;
  }
  return tintScratch[0] = red, tintScratch[1] = green, tintScratch[2] = blue, tintScratch;
}
var tintedMaterials = /* @__PURE__ */ new WeakSet();
function vertexColorMaterial(context, name, options = {}) {
  let material = context.mats.get(name, { vertexColors: true, ...options });
  return tintedMaterials.add(material), material;
}
var PartBatcher = class {
  constructor() {
    this.b = /* @__PURE__ */ new Map(), this.tris = 0, this.remap = null, this.dz = 0, this.minSize = 0;
  }
  add(material, geometry, tint) {
    if (!geometry) return;
    if (Array.isArray(geometry)) {
      for (let part of geometry) this.add(material, part, tint);
      return;
    }
    if (this.remap) {
      let mapped = this.remap(material, tint);
      if (!mapped) return;
      if (this.minSize) {
        geometry.computeBoundingBox();
        let bounds = geometry.boundingBox;
        if (Math.max(bounds.max.x - bounds.min.x, bounds.max.y - bounds.min.y, bounds.max.z - bounds.min.z) < this.minSize) return;
      }
      material = mapped[0], tint = mapped[1], this.dz && geometry.translate(0, 0, this.dz);
    }
    tintedMaterials.has(material) && !geometry.attributes.color && paintVertices(geometry, (px, py, pz) => weatherTint(px, py, pz, tint || WHITE_TINT));
    let bucket = this.b.get(material.uuid);
    bucket || (bucket = { mat: material, geos: [] }, this.b.set(material.uuid, bucket)), bucket.geos.push(geometry), this.tris += (geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3;
  }
  build({ cast: cast = true, recv: receive = true } = {}) {
    let group = new THREE.Group();
    for (let bucket of this.b.values()) {
      let geometry = mergeParts(bucket.geos), mesh = new THREE.Mesh(geometry, bucket.mat), unlit = bucket.mat.isMeshBasicMaterial || bucket.mat.transparent;
      mesh.castShadow = cast && !unlit, mesh.receiveShadow = receive && !unlit, group.add(mesh);
    }
    return this.b.clear(), group;
  }
};
function boxBetween(x0, y0, z0, x1, y1, z1, radius = 0) {
  let width = Math.abs(x1 - x0), height = Math.abs(y1 - y0), depth = Math.abs(z1 - z0), geometry = radius > 0 ? softBoxGeometry(width, height, depth, radius) : boxGeometry(width, height, depth);
  return geometry.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), geometry;
}
function axisCylinder(radiusTop, radiusBottom, length, axis, x, y, z, segments = 12, openEnded = false) {
  let geometry = cylinderGeometry(radiusTop, radiusBottom, length, segments, openEnded);
  return axis === "x" ? geometry.rotateZ(Math.PI / 2) : axis === "z" && geometry.rotateX(Math.PI / 2), geometry.translate(x, y, z), geometry;
}
function strutBetween(from, to, radius = 0.03, segments = 5, capped = false) {
  from = toVector3(from), to = toVector3(to);
  let direction = new THREE.Vector3().subVectors(to, from), length = direction.length();
  if (length < 1e-5) return null;
  let geometry = cylinderGeometry(radius, radius, length, segments, !capped);
  return betweenQuat.setFromUnitVectors(UP, direction.multiplyScalar(1 / length)), frameMatrix.compose(new THREE.Vector3().addVectors(from, to).multiplyScalar(0.5), betweenQuat, ONE_SCALE), geometry.applyMatrix4(frameMatrix), geometry;
}
function beamBetween(from, to, width = 0.3, depth = 0.3, radius = 0) {
  from = toVector3(from), to = toVector3(to);
  let direction = new THREE.Vector3().subVectors(to, from), length = direction.length();
  direction.multiplyScalar(1 / length);
  let side = new THREE.Vector3().crossVectors(direction, UP);
  side.lengthSq() < 1e-6 ? side.set(1, 0, 0) : side.normalize();
  let normal = new THREE.Vector3().crossVectors(side, direction), geometry = radius > 0 ? softBoxGeometry(width, length, depth, radius) : boxGeometry(width, length, depth);
  return frameMatrix.makeBasis(side, direction, normal).setPosition((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2), geometry.applyMatrix4(frameMatrix), geometry;
}
function polylineStruts(points, radius = 0.03, segments = 5) {
  let parts = [];
  for (let index = 0; index < points.length - 1; index++) {
    let part = strutBetween(points[index], points[index + 1], radius, segments);
    part && parts.push(part);
  }
  return parts;
}
function sagPoints(from, to, sag = 1, segments = 10) {
  from = toVector3(from), to = toVector3(to);
  let points = [];
  for (let index = 0; index <= segments; index++) {
    let ratio = index / segments, point = new THREE.Vector3().lerpVectors(from, to, ratio);
    point.y -= sag * 4 * ratio * (1 - ratio), points.push(point);
  }
  return points;
}
function placedPlane(width, height, x, y, z, yaw = 0, pitch = 0) {
  let geometry = new THREE.PlaneGeometry(width, height);
  return pitch && geometry.rotateX(pitch), yaw && geometry.rotateY(yaw), geometry.translate(x, y, z), geometry;
}
function addRailing(batch, material, points, { h: height = 1.1, post: spacing = 2.2, r: radius = 0.022, tint: tint, mid: midRail = true } = {}) {
  points = points.map(toVector3);
  for (let segment = 0; segment < points.length - 1; segment++) {
    let from = points[segment], to = points[segment + 1], length = from.distanceTo(to), count = Math.max(1, Math.round(length / spacing));
    for (let index = segment === 0 ? 0 : 1; index <= count; index++) {
      let point = new THREE.Vector3().lerpVectors(from, to, index / count);
      batch.add(material, strutBetween(point, vec3(point.x, point.y + height, point.z), radius, 4), tint);
    }
    batch.add(material, strutBetween(vec3(from.x, from.y + height, from.z), vec3(to.x, to.y + height, to.z), radius * 1.15, 5), tint), midRail && batch.add(material, strutBetween(vec3(from.x, from.y + height * 0.5, from.z), vec3(to.x, to.y + height * 0.5, to.z), radius * 0.9, 4), tint);
  }
}
var glowGem = (x, y, z, radius = 0.12) => {
  let geometry = new THREE.OctahedronGeometry(radius, 0);
  return geometry.translate(x, y, z), geometry;
};
var LEG_X_LAND = 18.5, LEG_X_SEA = 28.5, LEG_Z = 5.4, GIRDER_BOTTOM = 21.2, GIRDER_TOP = 22.8, GIRDER_Z = 1.8, BOOM_START_X = 12, BOOM_END_X = 62, SPREADER_X = 41, BLUE_STEEL_TINT = [0.82, 0.95, 1.12], DARK_TINT = [0.6, 0.72, 0.86], WARM_TINT = [1, 0.95, 0.85], COOL_WHITE = [0.95, 0.96, 0.97];
function buildCrane(context, sink, options = {}) {
  let appending = !!options.into, offsetZ = options.dz || 0, batch = options.into || new PartBatcher(), target = appending ? { add(geometry, material, tint, extra, rest) {
    geometry.translate(0, 0, offsetZ), sink.add(geometry, material, tint, extra, rest);
  } } : sink, grey = vertexColorMaterial(context, "paint_grey"), yellow = vertexColorMaterial(context, "paint_yellow"), white = vertexColorMaterial(context, "paint_white"), red = vertexColorMaterial(context, "paint_red"), galvanized = context.mats.get("steel_galv"), darkSteel = context.mats.get("steel_dark"), hazard = context.mats.get("hazard_stripes"), glass = context.mats.get("glass"), lampGlow = context.mats.emissive(16769716, 6), add = (key, geometry, tint) => batch.add(key, geometry, tint), colliders = [];
  if (appending) {
    let palette = /* @__PURE__ */ new Map([[grey.uuid, [0.2, 0.25, 0.31]], [yellow.uuid, [0.72, 0.52, 0.12]], [white.uuid, [0.78, 0.78, 0.76]], [red.uuid, [0.5, 0.14, 0.1]], [galvanized.uuid, [0.5, 0.52, 0.54]], [darkSteel.uuid, [0.1, 0.1, 0.11]], [hazard.uuid, [0.7, 0.5, 0.1]]]), atlas = options.mat;
    batch.remap = (material, tint) => {
      let color = palette.get(material.uuid);
      return color ? [atlas, tint ? [color[0] * tint[0], color[1] * tint[1], color[2] * tint[2]] : color] : null;
    }, batch.dz = offsetZ, batch.minSize = 2.6;
  }
  function addBogies(x, z) {
    let inward = x < 23.5 ? 1 : -1;
    for (let offset of [-1.12, 1.12]) {
      let axleZ = z + offset;
      add(yellow, boxBetween(x - 0.3, 0.36, axleZ - 0.98, x + 0.3, 0.84, axleZ + 0.98, 0.04), WARM_TINT);
      for (let wheel of [-0.56, 0.56]) add(darkSteel, axisCylinder(0.33, 0.33, 0.14, "x", x, 0.33, axleZ + wheel, 16)), add(darkSteel, axisCylinder(0.37, 0.37, 0.025, "x", x - 0.085, 0.33, axleZ + wheel, 16)), add(darkSteel, axisCylinder(0.37, 0.37, 0.025, "x", x + 0.085, 0.33, axleZ + wheel, 16)), add(galvanized, axisCylinder(0.11, 0.11, 0.7, "x", x, 0.33, axleZ + wheel, 8));
      add(darkSteel, axisCylinder(0.16, 0.16, 0.5, "z", x + inward * 0.5, 0.6, axleZ, 10)), add(yellow, boxBetween(x + inward * 0.3, 0.42, axleZ - 0.56 - 0.16, x + inward * 0.62, 0.8, axleZ - 0.3, 0.03), WARM_TINT);
    }
    add(darkSteel, boxBetween(x - 0.2, 0.1, z - 0.22, x + 0.2, 0.9, z + 0.22, 0.03)), add(grey, boxBetween(x - 0.34, 0.9, z - 1.8, x + 0.34, 1.42, z + 1.8, 0.05), BLUE_STEEL_TINT);
    for (let offset of [-1.12, 0, 1.12]) add(galvanized, axisCylinder(0.14, 0.14, 0.8, "x", x, offset ? 1.08 : 1.22, z + offset, 10));
    add(grey, boxBetween(x - 0.54, 1.42, z - 0.54, x + 0.54, 1.6, z + 0.54, 0.03), DARK_TINT);
    for (let offset of [-1, 1]) {
      let axleZ = z + offset * 2.1;
      add(yellow, boxBetween(x - 0.16, 0.44, axleZ - 0.12, x + 0.16, 0.8, axleZ + 0.12, 0.02), WARM_TINT), add(galvanized, axisCylinder(0.08, 0.08, 0.34, "z", x, 0.62, axleZ + offset * 0.28, 8)), add(darkSteel, axisCylinder(0.17, 0.15, 0.12, "z", x, 0.62, axleZ + offset * 0.5, 12)), add(hazard, boxBetween(x - 0.28, 0.04, axleZ + offset * 0.13, x + 0.28, 0.4, axleZ + offset * 0.16));
    }
    colliders.push({ min: [x - 0.5, 0, z - 2.7], max: [x + 0.5, 1.5, z + 2.7] }), colliders.push({ min: [x - 0.62, 0, z - 0.62], max: [x + 0.62, 24, z + 0.62] });
  }
  let levels = [3.6, 7.6, 11.2, 12.5, 13.5, 17.2, 20.6, 23.8];
  for (let x of [LEG_X_LAND, LEG_X_SEA]) for (let z of [-LEG_Z, LEG_Z]) {
    addBogies(x, z), add(hazard, boxBetween(x - 0.6, 1.6, z - 0.6, x + 0.6, 3.6, z + 0.6, 0.04));
    for (let index = 0; index < levels.length - 1; index++) add(grey, boxBetween(x - 0.6, levels[index], z - 0.6, x + 0.6, levels[index + 1], z + 0.6, 0.05), BLUE_STEEL_TINT), (index === 0 || index === 1 || index === 5) && add(grey, boxBetween(x - 0.64, levels[index] - 0.05, z - 0.64, x + 0.64, levels[index] + 0.05, z + 0.64), DARK_TINT);
  }
  let voltage = context.mats.decal("hazard_voltage");
  for (let z of [-LEG_Z, LEG_Z]) {
    let faceX = LEG_X_LAND - 0.6;
    add(white, boxBetween(faceX - 0.035, 1.72, z - 0.36, faceX, 3.48, z + 0.36, 0.012), [0.62, 0.66, 0.7]), add(darkSteel, boxBetween(faceX - 0.05, 1.66, z - 0.42, faceX - 5e-3, 1.72, z + 0.42)), add(darkSteel, boxBetween(faceX - 0.05, 3.48, z - 0.42, faceX - 5e-3, 3.54, z + 0.42)), add(darkSteel, boxBetween(faceX - 0.05, 1.66, z - 0.42, faceX - 5e-3, 3.54, z - 0.36)), add(darkSteel, boxBetween(faceX - 0.05, 1.66, z + 0.36, faceX - 5e-3, 3.54, z + 0.42)), add(galvanized, strutBetween([faceX - 0.08, 2.45, z + 0.26], [faceX - 0.08, 2.75, z + 0.26], 0.014, 5));
    for (let hingeY of [2, 3.2]) add(darkSteel, boxBetween(faceX - 0.06, hingeY - 0.07, z - 0.37, faceX - 0.03, hingeY + 0.07, z - 0.33));
    add(galvanized, boxBetween(faceX - 0.3, 1.5, z - 0.4, faceX, 1.56, z + 0.4)), add(galvanized, boxBetween(faceX - 0.3, 1, z - 0.4, faceX - 0.02, 1.05, z + 0.4)), add(voltage.material, placedPlane(0.3, 0.3, faceX - 0.04, 3.1, z, -Math.PI / 2));
  }
  for (let x of [LEG_X_LAND, LEG_X_SEA]) {
    add(grey, boxBetween(x - 0.45, 3.6, -LEG_Z + 0.6, x + 0.45, 4.6, LEG_Z - 0.6, 0.05), BLUE_STEEL_TINT);
    for (let z of [-2.4, 0, 2.4]) add(grey, boxBetween(x - 0.48, 3.58, z - 0.03, x + 0.48, 4.62, z + 0.03), DARK_TINT);
  }
  add(yellow, axisCylinder(1.15, 1.15, 0.06, "x", LEG_X_LAND - 0.62, 5.85, -2.2, 24), WARM_TINT), add(yellow, axisCylinder(1.15, 1.15, 0.06, "x", LEG_X_LAND - 1.02, 5.85, -2.2, 24), WARM_TINT), add(darkSteel, axisCylinder(0.7, 0.7, 0.36, "x", LEG_X_LAND - 0.82, 5.85, -2.2, 20)), add(galvanized, axisCylinder(0.12, 0.12, 0.9, "x", LEG_X_LAND - 0.6, 5.85, -2.2, 8)), add(grey, boxBetween(LEG_X_LAND - 0.5, 4.6, -2.5, LEG_X_LAND + 0.3, 5.9, -1.9, 0.03), DARK_TINT), add(darkSteel, strutBetween([LEG_X_LAND - 0.82, 4.75, -2.2 + 1], [LEG_X_LAND - 0.82, 0.02, -1.2 + 0.3], 0.035, 6)), add(galvanized, boxBetween(LEG_X_LAND - 1, 0, -1.15, LEG_X_LAND - 0.64, 0.5, -0.65, 0.02)), colliders.push({ min: [LEG_X_LAND - 1, 0, -1.15], max: [LEG_X_LAND - 0.64, 0.5, -0.65] }), add(white, boxBetween(LEG_X_LAND - 0.42, 4.6, 1, LEG_X_LAND + 0.42, 6.3, 3.6, 0.03), COOL_WHITE);
  for (let rib of [1.65, 2.3, 2.95]) add(darkSteel, boxBetween(LEG_X_LAND - 0.44, 4.7, rib - 0.01, LEG_X_LAND - 0.42, 6.2, rib + 0.01));
  add(galvanized, boxBetween(LEG_X_LAND - 0.47, 5.6, 1.2, LEG_X_LAND - 0.42, 6.1, 1.55));
  for (let side of [-LEG_Z, LEG_Z]) {
    add(grey, boxBetween(LEG_X_LAND + 0.6, 12.5, side - 0.45, LEG_X_SEA - 0.6, 13.5, side + 0.45, 0.05), BLUE_STEEL_TINT);
    for (let joint of [21, 23.5, 26]) add(grey, boxBetween(joint - 0.03, 12.48, side - 0.48, joint + 0.03, 13.52, side + 0.48), DARK_TINT);
    let sign = Math.sign(side);
    add(grey, beamBetween([LEG_X_LAND + 0.5, 9.6, side], [LEG_X_LAND + 3.4, 12.6, side], 0.4, 0.4, 0.03), BLUE_STEEL_TINT), add(grey, beamBetween([LEG_X_SEA - 0.5, 9.6, side], [LEG_X_SEA - 3.4, 12.6, side], 0.4, 0.4, 0.03), BLUE_STEEL_TINT);
    for (let joint of [LEG_X_LAND, LEG_X_SEA]) add(grey, beamBetween([joint, 9.6, side - sign * 0.5], [joint, 12.6, side - sign * 3.4], 0.4, 0.4, 0.03), BLUE_STEEL_TINT);
    add(grey, strutBetween([LEG_X_SEA - 0.4, 13.7, side], [LEG_X_LAND + 0.4, 22.7, side], 0.2, 10), BLUE_STEEL_TINT), add(grey, strutBetween([LEG_X_LAND + 0.4, 13.7, side], [LEG_X_SEA - 0.4, 22.7, side], 0.2, 10), BLUE_STEEL_TINT), add(grey, boxBetween(23.5 - 0.5, 17.7, side - 0.24, 23.5 + 0.5, 18.7, side + 0.24, 0.03), DARK_TINT), add(grey, boxBetween(LEG_X_LAND + 0.6, 22.95, side - 0.35, LEG_X_SEA - 0.6, 23.7, side + 0.35, 0.04), BLUE_STEEL_TINT);
  }
  for (let x of [LEG_X_LAND, LEG_X_SEA]) {
    add(grey, boxBetween(x - 0.45, 12.5, -LEG_Z + 0.6, x + 0.45, 13.5, LEG_Z - 0.6, 0.05), BLUE_STEEL_TINT), add(grey, boxBetween(x - 0.45, 22.8, -LEG_Z + 0.6, x + 0.45, 23.8, LEG_Z - 0.6, 0.05), BLUE_STEEL_TINT);
    for (let side of [-1, 1]) add(grey, beamBetween([x, 20.2, side * (LEG_Z - 0.5)], [x, 22.8, side * (GIRDER_Z + 1.2)], 0.36, 0.36, 0.03), BLUE_STEEL_TINT);
  }
  add(galvanized, boxBetween(LEG_X_LAND + 0.9, 13.5, 4.05, LEG_X_SEA - 0.9, 13.55, 4.95)), addRailing(batch, yellow, [[LEG_X_LAND + 0.9, 13.55, 4.08], [LEG_X_SEA - 0.9, 13.55, 4.08]], { tint: WARM_TINT }), add(galvanized, boxBetween(LEG_X_LAND + 0.45, 13.45, -4.6, LEG_X_LAND + 1.25, 13.5, 4.05)), addRailing(batch, yellow, [[LEG_X_LAND + 1.22, 13.5, -4.6], [LEG_X_LAND + 1.22, 13.5, 4.05]], { tint: WARM_TINT });
  let trolleyX = LEG_X_SEA + 1.3;
  for (let side of [-1, 1]) {
    let girderZ = side * GIRDER_Z, seams = [BOOM_START_X, 15.4, LEG_X_LAND, 22, 25.2, LEG_X_SEA, trolleyX - 0.15, trolleyX + 0.15, 34.6, 39.2, 43.8, 48.4, 53, 57.6, BOOM_END_X];
    for (let index = 0; index < seams.length - 1; index++) index !== 6 && (add(grey, boxBetween(seams[index], GIRDER_BOTTOM, girderZ - 0.45, seams[index + 1], GIRDER_TOP, girderZ + 0.45, 0.05), BLUE_STEEL_TINT), index > 0 && index !== 7 && add(grey, boxBetween(seams[index] - 0.035, GIRDER_BOTTOM - 0.05, girderZ - 0.5, seams[index] + 0.035, GIRDER_TOP + 0.05, girderZ + 0.5), DARK_TINT));
    add(grey, boxBetween(trolleyX - 0.7, GIRDER_TOP - 0.1, girderZ - 0.52, trolleyX + 0.7, GIRDER_TOP + 0.55, girderZ - 0.4, 0.03), DARK_TINT), add(grey, boxBetween(trolleyX - 0.7, GIRDER_TOP - 0.1, girderZ + 0.4, trolleyX + 0.7, GIRDER_TOP + 0.55, girderZ + 0.52, 0.03), DARK_TINT), add(galvanized, axisCylinder(0.16, 0.16, 1.2, "z", trolleyX, GIRDER_TOP + 0.22, girderZ, 12)), add(darkSteel, boxBetween(BOOM_START_X + 0.3, GIRDER_TOP, girderZ - side * 0.32 - 0.05, BOOM_END_X - 0.3, GIRDER_TOP + 0.09, girderZ - side * 0.32 + 0.05));
    let walkInner = girderZ + side * 0.45, walkOuter = girderZ + side * 1.35;
    add(galvanized, boxBetween(BOOM_START_X + 0.2, 21.86, Math.min(walkInner, walkOuter), BOOM_END_X - 0.2, 21.9, Math.max(walkInner, walkOuter)));
    for (let index = BOOM_START_X + 0.6; index < BOOM_END_X; index += 2.45) add(grey, beamBetween([index, 21.84, walkInner], [index, 21.3, walkInner], 0.07, 0.07), DARK_TINT), add(grey, beamBetween([index, 21.82, walkOuter], [index, 21.36, walkInner], 0.06, 0.08), DARK_TINT);
    addRailing(batch, yellow, [[BOOM_START_X + 0.2, 21.9, walkOuter - side * 0.03], [BOOM_END_X - 0.2, 21.9, walkOuter - side * 0.03]], { post: 2.45, tint: WARM_TINT }), add(yellow, boxBetween(BOOM_START_X + 0.2, 21.9, walkOuter - side * 0.03 - 8e-3, BOOM_END_X - 0.2, 22.02, walkOuter - side * 0.03 + 8e-3), WARM_TINT);
    for (let index of [44, 58]) add(grey, boxBetween(index - 0.18, GIRDER_TOP, girderZ - 0.2, index + 0.18, GIRDER_TOP + 1.5, girderZ + 0.2, 0.03), BLUE_STEEL_TINT);
  }
  for (let x of [44, 58]) add(grey, boxBetween(x - 0.2, GIRDER_TOP + 1.2, -GIRDER_Z - 0.3, x + 0.2, GIRDER_TOP + 1.6, GIRDER_Z + 0.3, 0.04), BLUE_STEEL_TINT);
  for (let x of [BOOM_START_X + 0.25, BOOM_END_X - 0.25]) {
    add(grey, boxBetween(x - 0.25, GIRDER_BOTTOM + 0.1, -GIRDER_Z + 0.45, x + 0.25, GIRDER_TOP - 0.1, GIRDER_Z - 0.45, 0.05), BLUE_STEEL_TINT);
    let facing = x < 30 ? 1 : -1;
    for (let wheel of [-0.8, 0.8]) add(darkSteel, axisCylinder(0.14, 0.14, 0.4, "x", x + facing * 0.45, 22, wheel, 10));
  }
  add(galvanized, boxBetween(BOOM_END_X - 0.1, 21.86, -GIRDER_Z - 1.35, BOOM_END_X + 0.9, 21.9, GIRDER_Z + 1.35)), addRailing(batch, yellow, [[BOOM_END_X - 0.1, 21.9, -GIRDER_Z - 1.32], [BOOM_END_X + 0.87, 21.9, -GIRDER_Z - 1.32], [BOOM_END_X + 0.87, 21.9, GIRDER_Z + 1.32], [BOOM_END_X - 0.1, 21.9, GIRDER_Z + 1.32]], { post: 1.4, tint: WARM_TINT }), add(galvanized, strutBetween([BOOM_END_X + 0.6, 21.9, 0], [BOOM_END_X + 0.6, 25.2, 0], 0.035, 6)), add(galvanized, strutBetween([BOOM_END_X + 0.6, 24.8, -0.45], [BOOM_END_X + 0.6, 24.8, 0.45], 0.015, 4)), target.add(glowGem(BOOM_END_X + 0.6, 25.32, 0, 0.13), [9, 0.5, 0.25], 2.6, 0.5, 0.45), add(darkSteel, axisCylinder(0.1, 0.12, 0.1, "y", BOOM_END_X + 0.6, 25.2, 0, 8));
  let apexX = 27.6, apexY = 30, apexZ = 1.5;
  for (let side of [-1, 1]) {
    add(grey, beamBetween([LEG_X_SEA, 23.8, side * LEG_Z], [apexX, apexY, side * apexZ], 0.55, 0.55, 0.04), BLUE_STEEL_TINT), add(grey, beamBetween([LEG_X_LAND, 23.8, side * LEG_Z], [apexX, apexY, side * apexZ], 0.5, 0.5, 0.04), BLUE_STEEL_TINT);
    for (let [anchorX, radius] of [[44, 0.1], [58, 0.1]]) {
      let from = vec3(apexX + 0.3, apexY, side * apexZ), to = vec3(anchorX, GIRDER_TOP + 1.45, side * GIRDER_Z);
      add(grey, strutBetween(from, to, radius, 8), BLUE_STEEL_TINT);
      let middle = from.clone().lerp(to, 0.5);
      add(grey, boxBetween(middle.x - 0.3, middle.y - 0.16, middle.z - 0.14, middle.x + 0.3, middle.y + 0.16, middle.z + 0.14, 0.03), DARK_TINT);
    }
    add(darkSteel, strutBetween([apexX + 0.2, apexY + 0.35, side * 0.9], [50, GIRDER_TOP + 0.2, side * 1], 0.022, 5)), add(darkSteel, axisCylinder(0.5, 0.5, 0.18, "z", apexX, apexY + 0.25, side * 0.9, 16));
  }
  add(grey, boxBetween(apexX - 0.45, apexY - 0.35, -apexZ - 0.5, apexX + 0.45, apexY + 0.3, apexZ + 0.5, 0.05), BLUE_STEEL_TINT);
  {
    let seaLeg = (ratio, side) => vec3(LEG_X_SEA + (apexX - LEG_X_SEA) * ratio, 23.8 + (apexY - 23.8) * ratio, side * (LEG_Z + (apexZ - LEG_Z) * ratio)), landLeg = (ratio, side) => vec3(LEG_X_LAND + (apexX - LEG_X_LAND) * ratio, 23.8 + (apexY - 23.8) * ratio, side * (LEG_Z + (apexZ - LEG_Z) * ratio));
    add(grey, beamBetween(seaLeg(0.5, -1), seaLeg(0.5, 1), 0.3, 0.3, 0.02), BLUE_STEEL_TINT), add(grey, beamBetween(landLeg(0.55, -1), landLeg(0.55, 1), 0.3, 0.3, 0.02), BLUE_STEEL_TINT), add(grey, strutBetween(landLeg(0.55, -1), seaLeg(0.5, -1), 0.09, 6), BLUE_STEEL_TINT), add(grey, strutBetween(landLeg(0.55, 1), seaLeg(0.5, 1), 0.09, 6), BLUE_STEEL_TINT);
    let bottom = seaLeg(0.02, 1), top = seaLeg(0.97, 1);
    for (let rung of [-0.22, 0.22]) add(galvanized, strutBetween([bottom.x - 0.42, bottom.y, bottom.z + rung], [top.x - 0.42, top.y, top.z + rung], 0.02, 4));
    for (let rung = 0.03; rung < 1; rung += 0.045) {
      let point = bottom.clone().lerp(top, rung);
      add(galvanized, strutBetween([point.x - 0.42, point.y, point.z - 0.22], [point.x - 0.42, point.y, point.z + 0.22], 0.012, 4));
    }
  }
  add(grey, boxBetween(BOOM_START_X + 0.05, GIRDER_TOP, -3.6, BOOM_START_X + 0.55, GIRDER_TOP + 0.4, 3.6, 0.04), BLUE_STEEL_TINT);
  for (let side of [-1, 1]) add(grey, boxBetween(BOOM_START_X + 0.08, GIRDER_TOP + 0.4, side * 3.3 - 0.2, BOOM_START_X + 0.52, GIRDER_TOP + 1, side * 3.3 + 0.2, 0.03), DARK_TINT), add(grey, strutBetween([apexX - 0.3, apexY, side * apexZ], [BOOM_START_X + 0.3, GIRDER_TOP + 0.8, side * 3.3], 0.1, 8), BLUE_STEEL_TINT), add(galvanized, axisCylinder(0.12, 0.12, 0.6, "z", BOOM_START_X + 0.3, GIRDER_TOP + 0.8, side * 3.3, 10));
  add(galvanized, boxBetween(apexX - 1, apexY + 0.3, -apexZ - 0.6, apexX + 1, apexY + 0.34, apexZ + 0.6)), addRailing(batch, yellow, [[apexX - 0.98, apexY + 0.34, -apexZ - 0.58], [apexX + 0.98, apexY + 0.34, -apexZ - 0.58], [apexX + 0.98, apexY + 0.34, apexZ + 0.58], [apexX - 0.98, apexY + 0.34, apexZ + 0.58], [apexX - 0.98, apexY + 0.34, -apexZ - 0.58]], { post: 1.2, tint: WARM_TINT }), add(galvanized, strutBetween([apexX, apexY + 0.34, 0], [apexX, apexY + 2, 0], 0.045, 6)), add(galvanized, strutBetween([apexX, apexY + 2, 0], [apexX, apexY + 3.6, 0], 0.016, 4)), add(galvanized, strutBetween([apexX - 0.5, apexY + 1.5, 0], [apexX + 0.5, apexY + 1.5, 0], 0.018, 4));
  for (let offset of [-0.5, 0.5]) add(darkSteel, axisCylinder(0.1, 0.12, 0.1, "y", apexX + offset, apexY + 1.56, 0, 8)), target.add(glowGem(apexX + offset, apexY + 1.72, 0, 0.15), [10, 0.5, 0.25], 2.6, 0, 0.45);
  let houseX = 20.4, houseEndX = 27.9, houseY = GIRDER_TOP, houseTop = 26, houseZ = 2.9;
  add(white, boxBetween(houseX, houseY, -houseZ, houseEndX, houseTop, houseZ, 0.06), COOL_WHITE), add(grey, boxBetween(houseX - 0.15, houseY - 0.12, -houseZ - 0.15, houseEndX + 0.15, houseY + 0.1, houseZ + 0.15, 0.03), DARK_TINT), add(galvanized, boxBetween(houseX - 0.2, houseTop, -houseZ - 0.2, houseEndX + 0.2, houseTop + 0.12, houseZ + 0.2, 0.03));
  for (let x = houseX + 1.3; x < houseEndX; x += 1.3) for (let side of [-1, 1]) add(white, boxBetween(x - 0.02, houseY + 0.1, side * houseZ - 0.015, x + 0.02, houseTop, side * houseZ + 0.015), [0.7, 0.72, 0.74]);
  function addLouvre(x, y, z, width, height, yaw) {
    let parts = [boxBetween(-width / 2, -height / 2, 0, width / 2, height / 2, 0.02)], slats = Math.round(height / 0.12);
    for (let index = 0; index < slats; index++) {
      let slat = boxBetween(-width / 2 + 0.03, -0.012, 0, width / 2 - 0.03, 0.012, 0.11);
      slat.rotateX(0.7), slat.translate(0, -height / 2 + (index + 0.5) * (height / slats), 0.03), parts.push(slat);
    }
    for (let part of parts) part.rotateY(yaw), part.translate(x, y, z);
    add(darkSteel, parts.shift()), add(galvanized, parts);
  }
  for (let side of [-1, 1]) for (let x of [houseX + 1.4, houseX + 3.9, houseX + 6.1]) addLouvre(x, 24.5, side * (houseZ + 5e-3), 1.5, 1.3, side > 0 ? 0 : Math.PI);
  addLouvre(houseX - 5e-3, 23.75, -1.9, 1.4, 1.1, -Math.PI / 2), add(white, boxBetween(houseX - 0.03, houseY + 0.15, 0.8, houseX, houseY + 2.15, 1.7, 0.01), [0.6, 0.64, 0.68]), add(galvanized, strutBetween([houseX - 0.06, houseY + 1, 1.55], [houseX - 0.06, houseY + 1.3, 1.55], 0.014, 5)), add(galvanized, boxBetween(houseX - 0.9, houseY + 0.05, 0.3, houseX, houseY + 0.1, 2.2)), addRailing(batch, yellow, [[houseX, houseY + 0.1, 0.32], [houseX - 0.88, houseY + 0.1, 0.32], [houseX - 0.88, houseY + 0.1, 2.18], [houseX, houseY + 0.1, 2.18]], { post: 1, tint: WARM_TINT });
  let logo = context.mats.decal("logo_a");
  add(logo.material, placedPlane(1.1 * Math.min(3, logo.aspect || 1), 1.1, houseX - 0.012, 25.2, 0, -Math.PI / 2)), addRailing(batch, yellow, [[houseX, houseTop + 0.12, -houseZ], [houseEndX, houseTop + 0.12, -houseZ], [houseEndX, houseTop + 0.12, houseZ], [houseX, houseTop + 0.12, houseZ], [houseX, houseTop + 0.12, -houseZ]], { post: 1.95, tint: WARM_TINT });
  for (let x of [houseX + 1.9, houseX + 5.6]) add(galvanized, axisCylinder(0.28, 0.28, 0.5, "y", x, houseTop + 0.37, -1.2, 10)), add(galvanized, axisCylinder(0.1, 0.5, 0.22, "y", x, houseTop + 0.72, -1.2, 10));
  add(darkSteel, axisCylinder(0.13, 0.13, 1.6, "y", houseX + 3.7, houseTop + 0.9, 1.9, 8)), add(darkSteel, axisCylinder(0.2, 0.14, 0.2, "y", houseX + 3.7, houseTop + 1.75, 1.9, 8)), add(white, boxBetween(houseX + 5.4, houseTop + 0.12, 0.4, houseX + 6.7, houseTop + 0.85, 1.8, 0.03), [0.7, 0.72, 0.75]), add(galvanized, strutBetween([houseX + 0.3, houseTop + 0.12, 2.5], [houseX + 0.3, houseTop + 1.9, 2.5], 0.03, 5)), target.add(glowGem(houseX + 0.3, houseTop + 2.02, 2.5, 0.13), [9, 0.5, 0.25], 2.6, 0.25, 0.45);
  let stairInner = 6.15, stairMid = 6.97, stairOuter = 7.8, landX = [19.4, 20.6], seaX = [26.4, 27.6];
  function addFlight(x, y, endX, endY, inner, outer) {
    let rise = endY - y, steps = Math.max(2, Math.round(rise / 0.21));
    for (let railZ of [inner + 0.03, outer - 0.03]) {
      add(galvanized, beamBetween([x, y - 0.12, railZ], [endX, endY - 0.12, railZ], 0.05, 0.24)), add(yellow, strutBetween([x, y + 1, railZ], [endX, endY + 1, railZ], 0.024, 5), WARM_TINT), add(yellow, strutBetween([x, y + 0.5, railZ], [endX, endY + 0.5, railZ], 0.018, 4), WARM_TINT);
      for (let index = 0; index <= 4; index++) {
        let ratio = index / 4, px = x + (endX - x) * ratio, py = y + rise * ratio;
        add(yellow, strutBetween([px, py - 0.05, railZ], [px, py + 1, railZ], 0.02, 4), WARM_TINT);
      }
    }
    for (let step = 1; step <= steps; step++) {
      let ratio = (step - 0.5) / steps, px = x + (endX - x) * ratio, py = y + rise * (step / steps);
      add(galvanized, boxBetween(px - 0.13, py - 0.03, inner + 0.06, px + 0.13, py, outer - 0.06));
    }
  }
  function addLanding(left, right, y, facing) {
    add(galvanized, boxBetween(left, y - 0.05, stairInner, right, y, stairOuter)), add(galvanized, boxBetween(left, y - 0.2, stairInner, right, y - 0.05, stairInner + 0.06)), add(galvanized, boxBetween(left, y - 0.2, stairOuter - 0.06, right, y - 0.05, stairOuter));
    let outerX = facing > 0 ? right - 0.03 : left + 0.03, innerX = facing > 0 ? left : right;
    addRailing(batch, yellow, [[innerX, y, stairOuter - 0.03], [outerX, y, stairOuter - 0.03], [outerX, y, stairInner + 0.03]], { post: 0.9, tint: WARM_TINT });
  }
  let landingYs = [3.6, 6.9, 10.2, 13.5, 16.8, 20.1];
  for (let flight = 0; flight < 5; flight++) flight % 2 === 0 ? (addLanding(landX[0], landX[1], landingYs[flight], -1), addFlight(landX[1], landingYs[flight], seaX[0], landingYs[flight + 1], stairInner, stairMid)) : (addLanding(seaX[0], seaX[1], landingYs[flight], 1), addFlight(seaX[0], landingYs[flight], landX[1], landingYs[flight + 1], stairMid, stairOuter));
  addLanding(seaX[0], seaX[1], landingYs[5], 1), addFlight(seaX[0], landingYs[5], 23.4, 21.9, stairMid, stairOuter), add(galvanized, boxBetween(22.5, 21.85, GIRDER_Z + 1.35, 23.4, 21.9, stairOuter)), addRailing(batch, yellow, [[22.53, 21.9, GIRDER_Z + 1.4], [22.53, 21.9, stairOuter - 0.03], [23.37, 21.9, stairOuter - 0.03]], { post: 1.3, tint: WARM_TINT }), addRailing(batch, yellow, [[23.37, 21.9, GIRDER_Z + 1.4], [23.37, 21.9, stairMid]], { post: 1.3, tint: WARM_TINT }), add(galvanized, boxBetween(seaX[0], 13.45, 4.95, seaX[1], 13.5, stairInner));
  for (let x of [landX[0], seaX[1]]) for (let z of [stairInner - 0.05, stairOuter + 0.05]) add(grey, boxBetween(x - 0.07, 3.3, z - 0.07, x + 0.07, 21.4, z + 0.07), BLUE_STEEL_TINT);
  for (let level = 0; level < landingYs.length; level++) {
    let y = landingYs[level] - 0.25;
    add(grey, boxBetween(landX[0], y - 0.06, stairOuter + 0, seaX[1], y + 0.06, stairOuter + 0.1), DARK_TINT);
    for (let x of [landX[0], seaX[1]]) add(grey, boxBetween(x - 0.05, y - 0.06, 5.9, x + 0.05, y + 0.06, stairOuter + 0.1), DARK_TINT);
    if (level < landingYs.length - 1) {
      let nextY = landingYs[level + 1] - 0.25;
      add(grey, strutBetween([landX[0], y, stairOuter + 0.05], [seaX[1], nextY, stairOuter + 0.05], 0.03, 5), BLUE_STEEL_TINT), add(grey, strutBetween([seaX[1], y, stairOuter + 0.05], [landX[0], nextY, stairOuter + 0.05], 0.03, 5), BLUE_STEEL_TINT);
    }
  }
  {
    let ladderX = landX[0] - 0.05, ladderZ = 7.35;
    for (let side of [-0.22, 0.22]) add(galvanized, strutBetween([ladderX, 0.05, ladderZ + side], [ladderX, 4.75, ladderZ + side], 0.022, 5));
    for (let rung = 0.3; rung < 4.7; rung += 0.3) add(galvanized, strutBetween([ladderX, rung, ladderZ - 0.22], [ladderX, rung, ladderZ + 0.22], 0.012, 4));
    let hoop = (y) => {
      let points = [];
      for (let index = 0; index <= 8; index++) {
        let angle = Math.PI * index / 8;
        points.push(vec3(ladderX - Math.sin(angle) * 0.7, y, ladderZ - Math.cos(angle) * 0.36));
      }
      return points;
    };
    for (let y = 2.3; y <= 4.75; y += 0.6) add(galvanized, polylineStruts(hoop(y), 0.012, 4));
    for (let index = 1; index < 8; index += 1.5) {
      let angle = Math.PI * index / 8;
      add(galvanized, strutBetween([ladderX - Math.sin(angle) * 0.7, 2.3, ladderZ - Math.cos(angle) * 0.36], [ladderX - Math.sin(angle) * 0.7, 4.75, ladderZ - Math.cos(angle) * 0.36], 0.01, 4));
    }
    colliders.push({ min: [ladderX - 0.72, 0, ladderZ - 0.4], max: [ladderX + 0.05, 4.7, ladderZ + 0.4], bulletOnly: false });
  }
  add(darkSteel, boxBetween(13, 21.02, -GIRDER_Z - 0.95, SPREADER_X - 1.2, 21.12, -GIRDER_Z - 0.85));
  for (let x = 13.5; x < SPREADER_X - 1.2; x += 3.3) add(darkSteel, boxBetween(x - 0.03, 21.1, -GIRDER_Z - 0.93, x + 0.03, 21.86, -GIRDER_Z - 0.87));
  {
    let spacing = (SPREADER_X - 1.6 - 13.6) / 15;
    for (let index = 0; index < 15; index++) {
      let x = 13.6 + index * spacing, sag = 1.1 + 0.25 * Math.sin(index * 2.1);
      add(darkSteel, boxBetween(x - 0.1, 20.9, -GIRDER_Z - 0.98, x + 0.1, 21.02, -GIRDER_Z - 0.82));
      for (let side of [-0.05, 0.05]) {
        let points = [];
        for (let step = 0; step <= 7; step++) {
          let ratio = step / 7;
          points.push(vec3(x + spacing * ratio, 20.92 - sag * (1 - (2 * ratio - 1) ** 2), -GIRDER_Z - 0.9 + side));
        }
        add(darkSteel, polylineStruts(points, 0.03, 4));
      }
    }
  }
  function addFloodBank(x, y, z, count, axis = "z") {
    let span = count * 0.46;
    axis === "z" ? add(darkSteel, boxBetween(x - 0.03, y, z - span / 2, x + 0.03, y + 0.06, z + span / 2)) : add(darkSteel, boxBetween(x - span / 2, y, z - 0.03, x + span / 2, y + 0.06, z + 0.03));
    for (let index = 0; index < count; index++) {
      let offset = (index - (count - 1) / 2) * 0.46, lampX = axis === "z" ? x : x + offset, lampZ = axis === "z" ? z + offset : z;
      add(darkSteel, boxBetween(lampX - 0.17, y - 0.2, lampZ - 0.17, lampX + 0.17, y, lampZ + 0.17, 0.02)), add(lampGlow, boxBetween(lampX - 0.14, y - 0.215, lampZ - 0.14, lampX + 0.14, y - 0.2, lampZ + 0.14));
    }
  }
  for (let x of [33, 47.5, 59.5]) for (let side of [-1, 1]) addFloodBank(x, 21.3, side * (GIRDER_Z + 1.3), 3, "x");
  for (let side of [-1, 1]) addFloodBank(23.5, 12.28, side * (LEG_Z - 0.2), 4, "x"), addFloodBank(15, 21.3, side * (GIRDER_Z + 1.3), 2, "x");
  addFloodBank(LEG_X_SEA + 0.1, 12.28, 0, 3, "z"), addFloodBank(LEG_X_LAND - 0.1, 12.28, 0, 3, "z"), addFloodBank(apexX + 0.6, apexY - 0.55, 0, 3, "z"), add(yellow, boxBetween(SPREADER_X - 2.3, 21.35, -1.25, SPREADER_X + 2.3, 22.2, 1.25, 0.06), WARM_TINT), add(yellow, boxBetween(SPREADER_X - 1.6, 20.7, -1.1, SPREADER_X + 1.6, 21.35, 1.1, 0.05), WARM_TINT);
  for (let offset of [-1.8, 1.8]) for (let side of [-1, 1]) add(darkSteel, axisCylinder(0.24, 0.24, 0.16, "z", SPREADER_X + offset, 22.42, side * 1.3, 12)), add(yellow, boxBetween(SPREADER_X + offset - 0.35, 22.1, side * 1.3 - 0.14, SPREADER_X + offset + 0.35, 22.5, side * 1.3 + 0.14, 0.03), WARM_TINT);
  add(darkSteel, axisCylinder(0.42, 0.42, 1.5, "z", SPREADER_X - 0.9, 22.35, 0, 14)), add(darkSteel, axisCylinder(0.42, 0.42, 1.5, "z", SPREADER_X + 0.9, 22.35, 0, 14));
  let cabX = SPREADER_X + 0.25, cabEndX = SPREADER_X + 2.65, cabZ = 2.35, cabEndZ = 4.4, cabY = 18.3, cabTop = 20.7;
  for (let x of [cabX + 0.12, cabEndX - 0.3]) {
    add(yellow, boxBetween(x - 0.12, 20.88, -1, x + 0.12, 21.16, cabEndZ, 0.03), WARM_TINT);
    for (let z of [cabZ + 0.1, cabEndZ - 0.1]) add(yellow, boxBetween(x - 0.06, cabTop, z - 0.06, x + 0.06, 20.9, z + 0.06), WARM_TINT);
  }
  add(white, boxBetween(cabX, cabY, cabZ, cabEndX, cabY + 0.14, cabEndZ, 0.03), COOL_WHITE), add(white, boxBetween(cabX - 0.08, cabTop - 0.02, cabZ - 0.08, cabEndX + 0.12, cabTop + 0.12, cabEndZ + 0.08, 0.03), COOL_WHITE), add(white, boxBetween(cabX, cabY + 0.14, cabZ, cabX + 0.08, cabTop, cabEndZ), COOL_WHITE);
  for (let z of [cabZ, cabEndZ - 0.06]) add(white, boxBetween(cabX, cabY + 0.14, z, cabEndX - 0.5, cabY + 0.95, z + 0.06), COOL_WHITE), add(glass, boxBetween(cabX + 0.08, cabY + 0.95, z + 0.02, cabEndX - 0.06, cabTop, z + 0.04)), add(glass, boxBetween(cabEndX - 0.5, cabY + 0.14, z + 0.02, cabEndX - 0.06, cabY + 0.95, z + 0.04));
  for (let x of [cabEndX - 0.06]) for (let z of [cabZ, cabEndZ - 0.06, (cabZ + cabEndZ) / 2 - 0.03]) add(white, boxBetween(x, cabY + 0.14, z, x + 0.06, cabTop, z + 0.06), COOL_WHITE);
  add(glass, boxBetween(cabEndX - 0.04, cabY + 0.14, cabZ + 0.06, cabEndX - 0.02, cabTop, cabEndZ - 0.06)), add(glass, boxBetween(cabEndX - 0.9, cabY + 0.02, cabZ + 0.3, cabEndX - 0.1, cabY + 0.04, cabEndZ - 0.3)), add(darkSteel, boxBetween(cabX + 0.9, cabY + 0.14, 3.1, cabX + 1.45, cabY + 0.6, 3.65, 0.04)), add(darkSteel, boxBetween(cabX + 0.82, cabY + 0.6, 3.1, cabX + 0.96, cabY + 1.35, 3.65, 0.04));
  for (let x of [2.75, 4]) add(darkSteel, boxBetween(cabX + 1.2, cabY + 0.14, x - 0.16, cabX + 1.75, cabY + 0.85, x + 0.16, 0.03)), target.add(boxBetween(cabX + 1.3, cabY + 0.855, x - 0.1, cabX + 1.6, cabY + 0.865, x + 0.1), [0.75, 0.5, 0.26], 0);
  target.add(boxBetween(cabX + 0.5, cabTop - 0.045, 3, cabX + 1.5, cabTop - 0.03, 3.2), [0.75, 0.5, 0.26], 0), addFloodBank(cabEndX + 0.15, cabY + 0.1, 3.37, 2, "z"), add(galvanized, boxBetween(cabX - 0.9, cabY + 0.1, cabZ, cabX, cabY + 0.14, cabEndZ)), addRailing(batch, yellow, [[cabX, cabY + 0.14, cabZ + 0.03], [cabX - 0.87, cabY + 0.14, cabZ + 0.03], [cabX - 0.87, cabY + 0.14, cabEndZ - 0.03], [cabX, cabY + 0.14, cabEndZ - 0.03]], { post: 1, tint: WARM_TINT });
  let shipName = context.mats.label("HALCYON 04", { color: "white", font: "stencil", distress: 0.35 }), nameAspect = Math.max(1, shipName.aspect || 6);
  {
    let size = Math.min(1.15, 8.6 / nameAspect);
    for (let side of [-1, 1]) add(shipName.material, placedPlane(size * nameAspect, size, 36.9, 22, side * (GIRDER_Z + 0.453), side > 0 ? 0 : Math.PI));
  }
  {
    let size = Math.min(0.86, 9.4 / nameAspect);
    add(shipName.material, placedPlane(size * nameAspect, size, LEG_X_LAND - 0.453, 13, 0, -Math.PI / 2));
  }
  if (appending) return batch.remap = null, batch.dz = 0, batch.minSize = 0, null;
  let group = batch.build({ cast: true, recv: true });
  group.name = "crane";
  let spreaderBatch = new PartBatcher(), addSpreader = (x, z, tint) => spreaderBatch.add(x, z, tint), drop = 8.3;
  for (let x of [-0.9, 0.9]) for (let z of [-0.8, 0.8]) addSpreader(darkSteel, strutBetween([x, 0, z], [x * 0.8, -drop, z * 0.7], 0.022, 5));
  addSpreader(yellow, boxBetween(-0.95, -drop - 0.55, -0.75, 0.95, -drop, 0.75, 0.05), WARM_TINT);
  for (let offset of [-0.45, 0.45]) addSpreader(darkSteel, axisCylinder(0.3, 0.3, 0.12, "z", 0, -drop + 0.12, offset, 12));
  let spreaderTop = -drop - 0.55, spreaderBottom = spreaderTop - 0.34;
  for (let offset of [-0.6, 0.6]) addSpreader(yellow, boxBetween(offset - 0.16, spreaderBottom, -6.02, offset + 0.16, spreaderTop, 6.02, 0.03), WARM_TINT);
  for (let offset of [-5.92, 5.92]) addSpreader(yellow, boxBetween(-1.22, spreaderBottom, offset - 0.14, 1.22, spreaderTop, offset + 0.14, 0.03), WARM_TINT);
  addSpreader(yellow, boxBetween(-0.9, spreaderBottom - 0.02, -1.3, 0.9, spreaderTop + 0.1, 1.3, 0.04), WARM_TINT);
  for (let offset of [-1.2, 1.2]) for (let end of [-6, 6]) addSpreader(darkSteel, boxBetween(offset - 0.1, spreaderBottom - 0.1, end - 0.1, offset + 0.1, spreaderBottom + 0.05, end + 0.1)), addSpreader(yellow, beamBetween([offset * 1.02, spreaderBottom, end * 1.01], [offset * 1.22, spreaderBottom - 0.55, end * 1.04], 0.28, 0.03), WARM_TINT);
  let boxTop = spreaderBottom - 0.08, boxBottom = boxTop - 2.59, boxTint = [0.9, 0.82, 0.8];
  addSpreader(red, boxBetween(-1.2, boxBottom, -6.08, 1.2, boxTop, 6.08, 0.03), boxTint);
  for (let side of [-1.22, 1.22]) for (let rib = -5.7; rib <= 5.71; rib += 0.57) addSpreader(red, boxBetween(side - 0.02, boxBottom + 0.16, rib - 0.1, side + 0.02, boxTop - 0.12, rib + 0.1), boxTint);
  for (let end of [-6.095, 6.095]) for (let side of [-1.22, 1.22]) addSpreader(red, boxBetween(side - 0.08, boxBottom, end - 0.08, side + 0.08, boxTop, end + 0.08), [0.7, 0.62, 0.6]);
  for (let end of [-0.8, -0.3, 0.3, 0.8]) addSpreader(darkSteel, strutBetween([end, boxBottom + 0.08, 6.1], [end, boxTop - 0.08, 6.1], 0.02, 5));
  let spreader = spreaderBatch.build({ cast: true, recv: true });
  return spreader.position.set(SPREADER_X, 20.7, 0), spreader.userData.noMerge = true, spreader.name = "crane-spreader", group.add(spreader), { root: group, spreader: spreader, colliders: colliders, tris: batch.tris + spreaderBatch.tris };
}
var SHIP_X = 41, SHIP_HALF_BEAM = 8, SHIP_STERN_Z = -9, SHIP_LENGTH = 63, SHIP_KEEL_Y = -4.4, DECK_Y = 13, WATERLINE_Y = -1.6, smoothStepShip = (edge0, edge1, x) => {
  let ratio = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return ratio * ratio * (3 - 2 * ratio);
}, sheerRise = (along) => 1.7 * Math.pow(Math.max(0, 1 - along / 20), 2) + 0.5 * Math.pow(Math.max(0, (along - (SHIP_LENGTH - 12)) / 12), 2), deckHeight = (along) => DECK_Y + sheerRise(along), bulwarkHeight = (along) => 1.15 * (1 - smoothStepShip(14.5, 18, along) + smoothStepShip(SHIP_LENGTH - 10.5, SHIP_LENGTH - 8, along)), railHeight = (along) => deckHeight(along) + bulwarkHeight(along), STERN_RAIL_Y = railHeight(0);
function hullPoint(along, y, side) {
  let flare = (STERN_RAIL_Y - y) * 0.22, bow = Math.max(0, 1 - along / 22), z = SHIP_STERN_Z - along - flare * bow, height = Math.min(1, Math.max(0, (y - WATERLINE_Y) / (DECK_Y - WATERLINE_Y))), entry = 17 - 8.5 * Math.pow(height, 1.3), ratio = along / entry, shape = ratio >= 1 ? 1 : Math.pow(Math.sin(ratio * Math.PI / 2), 0.72), halfWidth = 0.2 + (SHIP_HALF_BEAM - 0.2) * shape, stern = (along - (SHIP_LENGTH - 10)) / 10;
  return stern > 0 && (halfWidth *= 1 - 0.24 * stern * stern * (1 - 0.6 * height)), new THREE.Vector3(SHIP_X + side * halfWidth, y, z);
}
function hullNormal(along, y, side) {
  let alongTangent = hullPoint(along + 0.05, y, side).sub(hullPoint(Math.max(0, along - 0.05), y, side)), upTangent = hullPoint(along, y + 0.05, side).sub(hullPoint(along, y - 0.05, side)), normal = alongTangent.cross(upTangent).normalize();
  return normal.x * side + normal.z * 0.25 < 0 && normal.negate(), normal;
}
function hullPatch(along0, along1, y0, y1, side, lift = 0.012, columns = 6, rows = 1) {
  let positions = [], uvs = [], normals = [], indices = [];
  for (let row = 0; row <= rows; row++) for (let column = 0; column <= columns; column++) {
    let along = along0 + (along1 - along0) * column / columns, y = y0 + (y1 - y0) * row / rows, normal = hullNormal(along, y, side), point = hullPoint(along, y, side).addScaledVector(normal, lift);
    positions.push(point.x, point.y, point.z), normals.push(normal.x, normal.y, normal.z), uvs.push(side < 0 ? 1 - column / columns : column / columns, row / rows);
  }
  let stride = columns + 1;
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    let along = row * stride + column, next = along + 1, above = along + stride + 1, up = along + stride;
    side > 0 ? indices.push(along, next, above, along, above, up) : indices.push(along, above, next, along, up, above);
  }
  let geometry = new THREE.BufferGeometry();
  return geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3)), geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3)), geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2)), geometry.setIndex(indices), geometry;
}
var MeshWriter = class {
  constructor() {
    this.p = [], this.n = [], this.u = [], this.c = [];
  }
  v(position, normal, u, v, color) {
    this.p.push(position.x, position.y, position.z), this.n.push(normal.x, normal.y, normal.z), this.u.push(u, v), this.c.push(color[0], color[1], color[2]);
  }
  quad(positions, normals, uvs, colors) {
    let edgeA = positions[1].clone().sub(positions[0]), edgeB = positions[3].clone().sub(positions[0]), order = edgeA.cross(edgeB).dot(normals[0]) >= 0 ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
    for (let index of order) this.v(positions[index], normals[index], uvs[index][0], uvs[index][1], colors[index]);
  }
  geo() {
    let geometry = new THREE.BufferGeometry();
    return geometry.setAttribute("position", new THREE.Float32BufferAttribute(this.p, 3)), geometry.setAttribute("normal", new THREE.Float32BufferAttribute(this.n, 3)), geometry.setAttribute("uv", new THREE.Float32BufferAttribute(this.u, 2)), geometry.setAttribute("color", new THREE.Float32BufferAttribute(this.c, 3)), geometry;
  }
}, hashPair = (a, b) => {
  let value = Math.imul(a + 31, 374761393) ^ Math.imul(b + 17, 668265263);
  return value = Math.imul(value ^ value >>> 13, 1274126177), ((value ^ value >>> 16) >>> 0) / 4294967295;
};
function buildShip(context, beacons) {
  let batch = new PartBatcher(), hull = vertexColorMaterial(context, "hull_paint"), hullRed = vertexColorMaterial(context, "hull_red"), white = vertexColorMaterial(context, "paint_white"), darkSteel = context.mats.get("steel_dark"), galvanized = context.mats.get("steel_galv"), rope = context.mats.get("rope"), rubber = context.mats.get("rubber"), GLOW = [2.6, 1.75, 0.95], addGlow = (rgbGeo) => beacons.add(rgbGeo, GLOW, 0), add = (geometry, material, tint) => batch.add(geometry, material, tint), STATIONS = [0, 0.35, 0.9, 1.8, 3, 4.5, 6, 8, 10, 12, 14.5, 17, 20];
  for (let $ = 23; $ < SHIP_LENGTH - 0.5; $ += 3) STATIONS.push($);
  STATIONS.push(SHIP_LENGTH);
  let sheer = [0, 0.17, 0.34, 0.5, 0.66, 0.83, 1], profileAt = (along) => {
    let height = deckHeight(along), levels = [SHIP_KEEL_Y, -2.3, -0.4, 1];
    for (let index = 1; index < sheer.length; index++) levels.push(1 + (height - 1) * sheer[index]);
    return levels.push(railHeight(along)), levels;
  }, segments = 10, waterSeg = 3, lower = new MeshWriter(), upper = new MeshWriter(), shade = (point, segment, upperEdge, tone) => {
    let base = weatherTint(point.x * 0.6, point.y, point.z * 0.6, void 0, 0.8), color = [base[0] * tone, base[1] * tone, base[2] * tone];
    return segment < waterSeg ? point.y < -0.2 ? (color[0] *= 0.55, color[1] *= 0.72, color[2] *= 0.55) : upperEdge && (color[0] *= 1.12, color[1] *= 1, color[2] *= 0.92) : point.y < 1.1 && (color[0] *= 1.7, color[1] *= 1.62, color[2] *= 1.45), color;
  };
  for (let side of [-1, 1]) for (let station = 0; station < STATIONS.length - 1; station++) {
    let from = STATIONS[station], to = STATIONS[station + 1], profileA = profileAt(from), profileB = profileAt(to);
    for (let segment = 0; segment < segments; segment++) {
      if (segment === segments - 1 && bulwarkHeight(from) < 0.02 && bulwarkHeight(to) < 0.02) continue;
      let tone = (segment < waterSeg ? 0.8 : 0.58) + 0.36 * hashPair(station * 7 + (side > 0 ? 100 : 0), segment), corners = [hullPoint(from, profileA[segment], side), hullPoint(to, profileB[segment], side), hullPoint(to, profileB[segment + 1], side), hullPoint(from, profileA[segment + 1], side)], normals = [hullNormal(from, profileA[segment], side), hullNormal(to, profileB[segment], side), hullNormal(to, profileB[segment + 1], side), hullNormal(from, profileA[segment + 1], side)], uvPairs = [[from, profileA[segment]], [to, profileB[segment]], [to, profileB[segment + 1]], [from, profileA[segment + 1]]], colors = [shade(corners[0], segment, false, tone), shade(corners[1], segment, false, tone), shade(corners[2], segment, true, tone), shade(corners[3], segment, true, tone)];
      if (from > 1.5 && segment >= 2 && segment < segments - 1) {
        let center = corners[0].clone().add(corners[1]).add(corners[2]).add(corners[3]).multiplyScalar(0.25);
        for (let corner = 0; corner < 4; corner++) normals[corner].addScaledVector(center.clone().sub(corners[corner]).normalize(), 0.075).normalize();
      }
      (segment < waterSeg ? lower : upper).quad(corners, normals, uvPairs, colors);
    }
  }
  {
    let sternLevels = profileAt(0), bowLevels = profileAt(SHIP_LENGTH), backNormal = vec3(0, 0.2, 1).normalize(), frontNormal = vec3(0, 0, -1), upNormal = vec3(0, 1, 0);
    for (let index = 0; index < segments; index++) {
      let color = index < waterSeg ? [0.8, 0.8, 0.8] : [0.9, 0.9, 0.9];
      (index < waterSeg ? lower : upper).quad([hullPoint(0, sternLevels[index], -1), hullPoint(0, sternLevels[index], 1), hullPoint(0, sternLevels[index + 1], 1), hullPoint(0, sternLevels[index + 1], -1)], [backNormal, backNormal, backNormal, backNormal], [[0, sternLevels[index]], [0.4, sternLevels[index]], [0.4, sternLevels[index + 1]], [0, sternLevels[index + 1]]], [color, color, color, color]), (index < waterSeg ? lower : upper).quad([hullPoint(SHIP_LENGTH, bowLevels[index], -1), hullPoint(SHIP_LENGTH, bowLevels[index], 1), hullPoint(SHIP_LENGTH, bowLevels[index + 1], 1), hullPoint(SHIP_LENGTH, bowLevels[index + 1], -1)], [frontNormal, frontNormal, frontNormal, frontNormal], [[0, bowLevels[index]], [14, bowLevels[index]], [14, bowLevels[index + 1]], [0, bowLevels[index + 1]]], [color, color, color, color]);
    }
    for (let index = 0; index < STATIONS.length - 1; index++) {
      let color = hullPoint(STATIONS[index], deckHeight(STATIONS[index]), -1), cornerB = hullPoint(STATIONS[index], deckHeight(STATIONS[index]), 1), cornerC = hullPoint(STATIONS[index + 1], deckHeight(STATIONS[index + 1]), 1), cornerD = hullPoint(STATIONS[index + 1], deckHeight(STATIONS[index + 1]), -1), deckColor = [0.75, 0.72, 0.7];
      lower.quad([color, cornerB, cornerC, cornerD], [upNormal, upNormal, upNormal, upNormal], [[color.x, color.z], [cornerB.x, cornerB.z], [cornerC.x, cornerC.z], [cornerD.x, cornerD.z]], [deckColor, deckColor, deckColor, deckColor]);
    }
  }
  add(hullRed, lower.geo()), add(hull, upper.geo());
  {
    let offsetPoint = (station, here) => hullPoint(station, here, -1).addScaledVector(hullNormal(station, here, -1), 0.012), tint = [1.05, 0.92, 0.8];
    for (let station = 2; station < STATIONS.length - 1; station++) {
      let here = profileAt(STATIONS[station]), next = profileAt(STATIONS[station + 1]);
      for (let level = 4; level <= 9; level++) add(hull, beamBetween(offsetPoint(STATIONS[station], here[level]), offsetPoint(STATIONS[station + 1], next[level]), 0.03, 0.045), tint);
      for (let level = 3; level < 9; level++) (station + level) % 2 === 0 && add(hull, beamBetween(offsetPoint(STATIONS[station], here[level]), offsetPoint(STATIONS[station], here[level + 1]), 0.035, 0.03), tint);
    }
  }
  for (let side of [-1, 1]) {
    for (let station = 3; station < STATIONS.length - 1; station++) {
      let railPoint = (along, height) => hullPoint(along, height, side).addScaledVector(hullNormal(along, height, side), 0.07);
      add(hull, beamBetween(railPoint(STATIONS[station], 9.6), railPoint(STATIONS[station + 1], 9.6), 0.16, 0.3), [0.55, 0.55, 0.55]), bulwarkHeight(STATIONS[station]) > 0.6 && bulwarkHeight(STATIONS[station + 1]) > 0.6 && add(darkSteel, strutBetween(hullPoint(STATIONS[station], railHeight(STATIONS[station]), side), hullPoint(STATIONS[station + 1], railHeight(STATIONS[station + 1]), side), 0.07, 6));
    }
    for (let station = 0; station < 3; station++) add(darkSteel, strutBetween(hullPoint(STATIONS[station], railHeight(STATIONS[station]), side), hullPoint(STATIONS[station + 1], railHeight(STATIONS[station + 1]), side), 0.07, 6));
    let railPath = [];
    for (let station = 18; station <= SHIP_LENGTH - 10.4; station += 3) railPath.push(hullPoint(station, deckHeight(station), side).add(vec3(-side * 0.12, 0, 0)));
    addRailing(batch, darkSteel, railPath, { h: 1.05, post: 1.5, r: 0.028 });
    let anchorAlong = 4.6, anchorHeight = deckHeight(anchorAlong) - 2.3, anchorPos = hullPoint(anchorAlong, anchorHeight, side), anchorNormal = hullNormal(anchorAlong, anchorHeight, side);
    add(darkSteel, strutBetween(anchorPos.clone().addScaledVector(anchorNormal, -0.3), anchorPos.clone().addScaledVector(anchorNormal, 0.22), 0.5, 12, true));
    let onHull = (station, railPoint, along) => hullPoint(station, railPoint, side).addScaledVector(hullNormal(station, railPoint, side), along);
    add(darkSteel, beamBetween(onHull(anchorAlong, anchorHeight - 0.1, 0.34), onHull(anchorAlong, anchorHeight - 2.3, 0.3), 0.22, 0.22, 0.03)), add(darkSteel, beamBetween(onHull(anchorAlong - 0.95, anchorHeight - 2.45, 0.34), onHull(anchorAlong + 0.95, anchorHeight - 2.45, 0.34), 0.42, 0.42, 0.05));
    for (let station of [-0.8, 0.8]) add(darkSteel, beamBetween(onHull(anchorAlong + station, anchorHeight - 2.4, 0.3), onHull(anchorAlong + station * 1.1, anchorHeight - 1.1, 0.34), 0.5, 0.12, 0.02));
  }
  let nameLabel = context.mats.label("KITTIWAKE", { color: "white", font: "sans", distress: 0.3 });
  {
    let nameWidth = Math.min(12, 1.7 * Math.max(2, nameLabel.aspect || 6));
    add(nameLabel.material, hullPatch(7.6, 7.6 + nameWidth, 10.25, 10.25 + 1.7, -1, 0.014, 10, 1)), add(nameLabel.material, hullPatch(7.6, 7.6 + nameWidth, 10.25, 10.25 + 1.7, 1, 0.014, 10, 1));
  }
  let rustDecal = context.mats.decal("rust_run");
  add(rustDecal.material, hullPatch(4.6 - 0.8, 4.6 + 0.8, deckHeight(4.6) - 9.5, deckHeight(4.6) - 2.6, -1, 0.012, 2, 3));
  for (let along = 21.5; along < SHIP_LENGTH - 11; along += 5.5) {
    let point = hullPoint(along, DECK_Y - 0.45, -1);
    add(darkSteel, boxBetween(point.x - 0.04, point.y - 0.09, point.z - 0.3, point.x + 0.01, point.y + 0.09, point.z + 0.3));
    let length = 2.6 + 3.2 * hashPair(Math.round(along * 10), 5);
    add(rustDecal.material, hullPatch(along - 0.45, along + 0.45, DECK_Y - 0.5 - length, DECK_Y - 0.5, -1, 0.012, 1, 1));
  }
  for (let along of [6.4, SHIP_LENGTH - 7]) for (let index = 0; index < 9; index++) {
    let height = 1.6 + index * 0.62;
    add(white, hullPatch(along, along + (index % 2 ? 0.28 : 0.5), height, height + 0.13, -1, 0.01, 1, 1), [1.1, 1.1, 1.05]);
  }
  add(white, hullPatch(33, 33.9, 3.2, 3.3, -1, 0.01, 1, 1), [1.1, 1.1, 1.05]), add(white, hullPatch(33.4, 33.5, 2.4, 4.1, -1, 0.01, 1, 1), [1.1, 1.1, 1.05]);
  let foreDeckY = deckHeight(7);
  for (let side of [-1, 1]) {
    add(darkSteel, axisCylinder(0.55, 0.55, 0.9, "x", SHIP_X + side * 1.5, foreDeckY + 0.75, SHIP_STERN_Z - 6.2, 12)), add(darkSteel, boxBetween(SHIP_X + side * 0.5, foreDeckY, SHIP_STERN_Z - 6.9, SHIP_X + side * 2.6, foreDeckY + 0.5, SHIP_STERN_Z - 5.5, 0.04));
    for (let offset of [0, 0.7]) add(darkSteel, axisCylinder(0.16, 0.16, 0.7, "y", SHIP_X + side * 4.2, foreDeckY + 0.35, SHIP_STERN_Z - 8.5 - offset, 8));
  }
  let mastZ = SHIP_STERN_Z - 10.5, mastTop = foreDeckY + 15;
  add(white, axisCylinder(0.26, 0.42, 15, "y", SHIP_X, foreDeckY + 7.5, mastZ, 10), [0.85, 0.8, 0.7]), add(white, boxBetween(SHIP_X - 2.6, foreDeckY + 10, mastZ - 0.12, SHIP_X + 2.6, foreDeckY + 10.24, mastZ + 0.12), [0.85, 0.8, 0.7]), add(darkSteel, strutBetween([SHIP_X, mastTop, mastZ], [SHIP_X, mastTop + 2.4, mastZ], 0.03, 5));
  for (let side of [-1, 1]) add(darkSteel, strutBetween([SHIP_X + side * 2.5, foreDeckY + 10.2, mastZ], [SHIP_X + side * 5.6, foreDeckY + 0.6, mastZ - 1.2], 0.022, 4)), add(darkSteel, strutBetween([SHIP_X + side * 2.5, foreDeckY + 10.2, mastZ], [SHIP_X, mastTop, mastZ], 0.02, 4));
  add(darkSteel, strutBetween([SHIP_X, mastTop, mastZ], [SHIP_X, railHeight(0) + 0.3, SHIP_STERN_Z - 0.4], 0.022, 4)), add(darkSteel, strutBetween([SHIP_X, railHeight(0), SHIP_STERN_Z - 0.3], [SHIP_X, railHeight(0) + 2.6, SHIP_STERN_Z - 0.15], 0.03, 5));
  let boomFoot = vec3(SHIP_X, foreDeckY + 2.2, mastZ - 0.5), boomTip = vec3(SHIP_X + 1.2, foreDeckY + 9.5, mastZ - 11.5);
  add(white, strutBetween(boomFoot, boomTip, 0.2, 8, true), [0.85, 0.8, 0.7]), add(darkSteel, strutBetween(boomTip, [SHIP_X, mastTop - 0.4, mastZ], 0.022, 4)), add(darkSteel, strutBetween(boomTip, [boomTip.x, DECK_Y + 4, boomTip.z], 0.018, 4)), add(darkSteel, boxBetween(boomTip.x - 0.18, DECK_Y + 3.4, boomTip.z - 0.18, boomTip.x + 0.18, DECK_Y + 4, boomTip.z + 0.18, 0.04)), beacons.add(glowGem(SHIP_X, mastTop - 0.6, mastZ + 0.5, 0.14), [5, 4.6, 3.8], 0);
  let CARGO_COLORS = [[0.62, 0.17, 0.13], [0.17, 0.29, 0.5], [0.2, 0.42, 0.3], [0.78, 0.36, 0.12], [0.8, 0.62, 0.16], [0.82, 0.83, 0.8], [0.4, 0.43, 0.47], [0.16, 0.42, 0.45]];
  [[-45.6, 12.19], [-32.7, 12.19], [-22.8, 6.06]].forEach(([z, length], bay) => {
    add(hullRed, boxBetween(SHIP_X - 7.7, DECK_Y, z - length / 2 - 0.2, SHIP_X + 7.7, DECK_Y + 0.42, z + length / 2 + 0.2, 0.04), [0.6, 0.6, 0.62]);
    for (let column = 0; column < 6; column++) {
      let x = SHIP_X + (column - 2.5) * 2.52, tiers = bay === 2 ? 2 : 2 + (hashPair(column * 3 + bay, 9) > 0.4 ? 1 : 0);
      for (let tier = 0; tier < tiers; tier++) {
        let y = DECK_Y + 0.44 + tier * 2.61, color = CARGO_COLORS[Math.floor(hashPair(column * 5 + tier * 13 + bay * 29, 2) * CARGO_COLORS.length)];
        if (add(white, boxBetween(x - 1.22, y, z - length / 2, x + 1.22, y + 2.59, z + length / 2, 0.035), color), column === 0) for (let ribZ = z - length / 2 + 0.5; ribZ < z + length / 2 - 0.3; ribZ += 0.58) add(white, boxBetween(x - 1.24, y + 0.15, ribZ - 0.1, x - 1.21, y + 2.45, ribZ + 0.1), color);
      }
    }
    for (let column of [z - length / 2 - 0.45, z + length / 2 + 0.45]) {
      for (let x = 0; x <= 6; x++) add(darkSteel, boxBetween(SHIP_X + (x - 3) * 2.52 - 0.05, DECK_Y, column - 0.05, SHIP_X + (x - 3) * 2.52 + 0.05, DECK_Y + 5.6, column + 0.05));
      for (let x of [DECK_Y + 2.9, DECK_Y + 5.6]) add(darkSteel, boxBetween(SHIP_X - 7.6, x - 0.05, column - 0.12, SHIP_X + 7.6, x + 0.05, column + 0.12));
    }
  });
  let q = [0.92, 0.93, 0.92], houseFront = -53, houseBack = -66.5;
  [[7.2, 13, 15.9, 0], [6.7, 15.9, 18.7, 0.5], [6.3, 18.7, 21.5, 1], [6.5, 21.5, 24.4, 1.5]].forEach(([halfWidth, y0, y1, inset], deck) => {
    add(white, boxBetween(SHIP_X - halfWidth, y0, houseBack + inset * 0.4, SHIP_X + halfWidth, y1, houseFront - inset, 0.08), q), add(white, boxBetween(SHIP_X - halfWidth - 0.7, y1 - 0.06, houseBack + inset * 0.4 - 0.3, SHIP_X + halfWidth + 0.7, y1 + 0.06, houseFront - inset + 1), [0.7, 0.72, 0.72]);
    let railY = y1 + 0.06, railLeft = SHIP_X - halfWidth - 0.67, railRight = SHIP_X + halfWidth + 0.67, railFront = houseFront - inset + 0.97, railBack = houseBack + inset * 0.4 - 0.27;
    if (addRailing(batch, galvanized, [[railLeft, railY, railBack], [railLeft, railY, railFront], [railRight, railY, railFront], [railRight, railY, railBack]], { h: 1.05, post: 1.6, r: 0.026 }), deck < 3) for (let along = houseFront - inset - 1.2, index = 0; along > houseBack + 1.5; along -= 1.45, index++) {
      let lit = hashPair(index * 3 + deck * 11, 4) > 0.8;
      for (let side of [-1, 1]) {
        let window = boxBetween(SHIP_X + side * (halfWidth + 0.012) - 0.012, y0 + 1.25, along - 0.33, SHIP_X + side * (halfWidth + 0.012) + 0.012, y0 + 1.85, along + 0.33);
        lit && side < 0 ? addGlow(window) : add(darkSteel, window);
      }
    }
    if (deck < 3) for (let along = SHIP_X - halfWidth + 1, index = 0; along < SHIP_X + halfWidth - 0.6; along += 1.5, index++) {
      let lit = boxBetween(along - 0.33, y0 + 1.25, houseFront - inset - 0.01, along + 0.33, y0 + 1.85, houseFront - inset + 0.014);
      hashPair(index + deck * 7, 8) > 0.84 ? addGlow(lit) : add(darkSteel, lit);
    }
  });
  let bridgeY = 21.5, bridgeZ = houseFront - 1.5, bridgeHalf = 6.5;
  add(darkSteel, boxBetween(SHIP_X - bridgeHalf + 0.2, bridgeY + 1.3, bridgeZ - 0.01, SHIP_X + bridgeHalf - 0.2, bridgeY + 2.25, bridgeZ + 0.02));
  for (let side = SHIP_X - bridgeHalf + 0.75, index = 0; side < SHIP_X + bridgeHalf - 0.4; side += 1.05, index++) hashPair(index, 21) > 0.62 && addGlow(boxBetween(side - 0.44, bridgeY + 1.36, bridgeZ + 0.02, side + 0.44, bridgeY + 2.19, bridgeZ + 0.03)), add(white, boxBetween(side + 0.48, bridgeY + 1.3, bridgeZ, side + 0.57, bridgeY + 2.25, bridgeZ + 0.04), q);
  for (let side of [-1, 1]) add(darkSteel, boxBetween(SHIP_X + side * bridgeHalf - 0.02, bridgeY + 1.3, bridgeZ - 5, SHIP_X + side * bridgeHalf + 0.02, bridgeY + 2.25, bridgeZ - 0.2)), add(white, boxBetween(SHIP_X + side * 6.4, bridgeY - 0.12, bridgeZ - 3.4, SHIP_X + side * 8.3, bridgeY + 0.02, bridgeZ + 0.9, 0.03), q), add(white, boxBetween(SHIP_X + side * 8.22, bridgeY, bridgeZ - 3.4, SHIP_X + side * 8.3, bridgeY + 1.1, bridgeZ + 0.9), q), add(white, boxBetween(SHIP_X + side * 6.5, bridgeY, bridgeZ + 0.82, SHIP_X + side * 8.3, bridgeY + 1.1, bridgeZ + 0.9), q), add(darkSteel, beamBetween([SHIP_X + side * 6.6, bridgeY - 2.6, bridgeZ - 1.2], [SHIP_X + side * 8.1, bridgeY - 0.1, bridgeZ - 1.2], 0.12, 0.12)), beacons.add(glowGem(SHIP_X + side * 8.25, bridgeY + 1.35, bridgeZ - 0.4, 0.13), side < 0 ? [0.3, 5, 1.6] : [6, 0.4, 0.3], 0);
  addGlow(boxBetween(SHIP_X - 2.2, 24.42, bridgeZ + 0.6, SHIP_X - 1.6, 24.52, bridgeZ + 0.9)), addGlow(boxBetween(SHIP_X + 1.6, 24.42, bridgeZ + 0.6, SHIP_X + 2.2, 24.52, bridgeZ + 0.9));
  let mastBase = vec3(SHIP_X, 24.46, -57.5);
  add(white, axisCylinder(0.16, 0.28, 8.5, "y", mastBase.x, mastBase.y + 4.25, mastBase.z, 8), q), add(white, boxBetween(mastBase.x - 2.4, mastBase.y + 5.2, mastBase.z - 0.08, mastBase.x + 2.4, mastBase.y + 5.36, mastBase.z + 0.08), q), add(white, boxBetween(mastBase.x - 1.3, mastBase.y + 7.3, mastBase.z - 0.06, mastBase.x + 1.3, mastBase.y + 7.42, mastBase.z + 0.06), q), add(white, boxBetween(mastBase.x - 0.5, mastBase.y + 3.2, mastBase.z, mastBase.x + 0.5, mastBase.y + 3.3, mastBase.z + 1.2), q);
  for (let side of [-2.3, -1.2, 1.2, 2.3]) add(darkSteel, strutBetween([mastBase.x + side, mastBase.y + 5.36, mastBase.z], [mastBase.x + side, mastBase.y + 5.36 + (Math.abs(side) > 2 ? 3.2 : 1.2), mastBase.z], 0.012, 4));
  add(darkSteel, strutBetween([mastBase.x, mastBase.y + 8.5, mastBase.z], [mastBase.x, mastBase.y + 10.8, mastBase.z], 0.015, 4));
  for (let side of [-1, 1]) add(darkSteel, strutBetween([mastBase.x + side * 2.3, mastBase.y + 5.3, mastBase.z], [SHIP_X + side * 6, 24.5, houseBack + 2], 0.014, 4));
  beacons.add(glowGem(mastBase.x, mastBase.y + 8.7, mastBase.z + 0.3, 0.14), [5, 4.6, 3.8], 0), beacons.add(glowGem(mastBase.x, mastBase.y + 7.6, mastBase.z, 0.12), [8, 0.4, 0.25], 3.4, 0.6, 0.4);
  let funnelZ = -62.6;
  add(white, boxBetween(SHIP_X - 1.7, 24.4, funnelZ - 2.3, SHIP_X + 1.7, 29.3, funnelZ + 2.1, 0.25), [0.2, 0.34, 0.5]), add(white, boxBetween(SHIP_X - 1.72, 27.2, funnelZ - 2.32, SHIP_X + 1.72, 28.1, funnelZ + 2.12, 0.1), [0.9, 0.88, 0.8]), add(white, boxBetween(SHIP_X - 1.75, 29.3, funnelZ - 2.35, SHIP_X + 1.75, 30.3, funnelZ + 2.15, 0.2), [0.07, 0.07, 0.08]);
  for (let $ of [-0.9, 0.5]) add(darkSteel, axisCylinder(0.28, 0.28, 1.1, "y", SHIP_X, 30.7, funnelZ + $, 10));
  let logo = context.mats.decal("logo_b");
  add(logo.material, placedPlane(2.6, 2.6 / Math.max(1, logo.aspect || 1), SHIP_X - 1.705, 26.1, funnelZ - 0.1, -Math.PI / 2));
  {
    let x = SHIP_X - 7.9, y = 17.5, z = -61, BOAT_COLOR = [1.25, 0.42, 0.1], hull = new THREE.CapsuleGeometry(1.15, 3.6, 4, 12);
    hull.rotateX(Math.PI / 2), hull.scale(0.95, 0.82, 1), hull.translate(x, y, z), add(white, hull, BOAT_COLOR), add(white, boxBetween(x - 0.6, y + 0.7, z - 1.2, x + 0.6, y + 1.25, z + 0.9, 0.12), BOAT_COLOR);
    for (let offset of [-2.1, 2.1]) add(darkSteel, beamBetween([SHIP_X - 6.9, 15.9, z + offset], [x - 0.2, y + 2.3, z + offset], 0.16, 0.22)), add(darkSteel, strutBetween([x - 0.2, y + 2.2, z + offset], [x, y + 0.9, z + offset * 0.8], 0.02, 4));
  }
  add(darkSteel, strutBetween([SHIP_X, railHeight(SHIP_LENGTH), SHIP_STERN_Z - SHIP_LENGTH + 0.4], [SHIP_X, railHeight(SHIP_LENGTH) + 3.4, SHIP_STERN_Z - SHIP_LENGTH - 0.3], 0.03, 5)), beacons.add(glowGem(SHIP_X, railHeight(SHIP_LENGTH) + 0.6, SHIP_STERN_Z - SHIP_LENGTH - 0.1, 0.1), [4, 3.7, 3], 0);
  let group = batch.build({ cast: true, recv: true });
  group.name = "ship";
  let radarBatch = new PartBatcher();
  radarBatch.add(white, boxBetween(-1.25, -0.07, -0.1, 1.25, 0.07, 0.1, 0.02), q), radarBatch.add(white, axisCylinder(0.1, 0.12, 0.25, "y", 0, -0.18, 0, 8), q);
  let radar = radarBatch.build({ cast: false });
  radar.position.set(mastBase.x, mastBase.y + 3.62, mastBase.z + 0.8), radar.userData.noMerge = true, group.add(radar);
  let colliders = [{ min: [33, -5, SHIP_STERN_Z - SHIP_LENGTH], max: [49, 15, -17.5] }, { min: [34.9, -5, -17.5], max: [47.1, 15.5, -13] }, { min: [37.7, -5, -13], max: [44.3, 16, -9.3] }, { min: [SHIP_X - 7.2, 13, houseBack], max: [SHIP_X + 7.2, 24.4, houseFront] }];
  return { root: group, radar: radar, colliders: colliders, tris: batch.tris, name: "KITTIWAKE" };
}
function buildBoat(context, beacons) {
  let batch = new PartBatcher(), grey = vertexColorMaterial(context, "plastic_grey"), orange = vertexColorMaterial(context, "paint_orange"), black = context.mats.get("polymer_black"), galvanized = context.mats.get("steel_galv"), glass = context.mats.get("glass"), add = (point, dim, z) => batch.add(point, dim, z), tubeTint = [2, 2.02, 2.08], seamTint = [0.5, 0.5, 0.52], ropeTint = [1.9, 1.7, 1.2], outline = [[-3.35, 0.5, 1.03], [-1.6, 0.5, 1.06], [0.5, 0.52, 1.05], [1.8, 0.58, 0.93], [2.75, 0.68, 0.6], [3.3, 0.78, 0.22]], path = [...outline.map((point) => vec3(point[0], point[1], point[2])), vec3(3.43, 0.8, 0), ...outline.slice().reverse().map((point) => vec3(point[0], point[1], -point[2]))], curve = new THREE.CatmullRomCurve3(path, false, "centripetal"), tube = new THREE.TubeGeometry(curve, 60, 0.27, 12, false);
  {
    let uvs = tube.attributes.uv, length = curve.getLength();
    for (let index = 0; index < uvs.count; index++) uvs.setXY(index, uvs.getX(index) * length, uvs.getY(index) * 1.7);
  }
  add(grey, tube, tubeTint);
  for (let side of [-1, 1]) add(grey, axisCylinder(0.07, 0.27, 0.42, "x", -3.56, 0.5, side * 1.03, 12), tubeTint);
  let seamCount = 11, ropePoints = [];
  for (let index = 0; index < seamCount; index++) {
    let ratio = 0.04 + 0.92 * index / (seamCount - 1), point = curve.getPointAt(ratio), tangent = curve.getTangentAt(ratio), ring = new THREE.TorusGeometry(0.276, 0.016, 5, 14);
    ring.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(vec3(0, 0, 1), tangent)), ring.translate(point.x, point.y, point.z), add(grey, ring, seamTint);
    let outward = vec3(point.x, 0, point.z).sub(vec3(Math.min(point.x, 2.2), 0, 0)).normalize();
    ropePoints.push(point.clone().addScaledVector(outward, 0.2).add(vec3(0, 0.2, 0)));
  }
  for (let index = 0; index < seamCount - 1; index++) add(grey, polylineStruts(sagPoints(ropePoints[index], ropePoints[index + 1], 0.1, 4), 0.012, 4), ropeTint);
  let stationXs = [-3.4, -2, -0.5, 1, 2, 2.8, 3.3], beams = [0.9, 0.93, 0.93, 0.85, 0.62, 0.34, 0.08], chines = [0.22, 0.22, 0.24, 0.3, 0.42, 0.56, 0.7], keels = [-0.3, -0.32, -0.33, -0.3, -0.15, 0.15, 0.62], positions = [], addTri = (a, b, c) => {
    let normal = b.clone().sub(a).cross(c.clone().sub(a)), centroid = a.clone().add(b).add(c).multiplyScalar(1 / 3), out = vec3(0, centroid.y - 0.45, centroid.z);
    Math.abs(centroid.x) > 3.39 && out.set(centroid.x, 0, 0), normal.dot(out) < 0 ? positions.push(a.x, a.y, a.z, c.x, c.y, c.z, b.x, b.y, b.z) : positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  };
  for (let side of [-1, 1]) {
    for (let index = 0; index < stationXs.length - 1; index++) {
      let keelA = vec3(stationXs[index], keels[index], 0), keelB = vec3(stationXs[index + 1], keels[index + 1], 0), chineA = vec3(stationXs[index], chines[index], side * beams[index]), chineB = vec3(stationXs[index + 1], chines[index + 1], side * beams[index + 1]), edgeA = vec3(stationXs[index], 0.5 + Math.max(0, chines[index] - 0.22) * 0.6, side * (beams[index] + 0.1)), edgeB = vec3(stationXs[index + 1], 0.5 + Math.max(0, chines[index + 1] - 0.22) * 0.6, side * (beams[index + 1] + 0.1));
      addTri(keelA, keelB, chineB), addTri(keelA, chineB, chineA), addTri(chineA, chineB, edgeB), addTri(chineA, edgeB, edgeA);
    }
    addTri(vec3(-3.4, keels[0], 0), vec3(-3.4, chines[0], side * beams[0]), vec3(-3.4, 0.78, side * (beams[0] + 0.1))), addTri(vec3(-3.4, keels[0], 0), vec3(-3.4, 0.78, side * (beams[0] + 0.1)), vec3(-3.4, 0.78, 0));
  }
  let hullGeometry = new THREE.BufferGeometry();
  hullGeometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3)), hullGeometry.computeVertexNormals(), add(black, hullGeometry), add(grey, boxBetween(-3.38, 0.2, -0.86, 2.1, 0.26, 0.86), seamTint), add(grey, boxBetween(2, 0.26, -0.62, 2.85, 0.56, 0.62, 0.05), seamTint), add(black, boxBetween(-3.46, 0.1, -0.92, -3.34, 0.8, 0.92, 0.02)), add(galvanized, strutBetween([3.2, 0.95, -0.12], [3.2, 0.95, 0.12], 0.02, 5)), add(galvanized, strutBetween([3.2, 0.8, 0], [3.2, 0.95, 0], 0.018, 5)), add(orange, boxBetween(0.3, 0.26, -0.4, 1, 1.12, 0.4, 0.05), [1, 0.9, 0.85]), add(black, beamBetween([0.28, 1.14, 0], [0.86, 1.3, 0], 0.76, 0.05));
  let screen = boxBetween(-0.012, 0, -0.42, 0.012, 0.5, 0.42);
  screen.rotateZ(0.42), screen.translate(0.95, 1.2, 0), add(glass, screen);
  for (let side of [-0.43, 0.43]) add(galvanized, strutBetween([0.95, 1.2, side], [0.95 - Math.sin(0.42) * 0.52, 1.2 + Math.cos(0.42) * 0.52, side], 0.016, 5));
  add(galvanized, strutBetween([0.95 - Math.sin(0.42) * 0.52, 1.2 + Math.cos(0.42) * 0.52, -0.43], [0.95 - Math.sin(0.42) * 0.52, 1.2 + Math.cos(0.42) * 0.52, 0.43], 0.016, 5));
  let wheel = new THREE.TorusGeometry(0.18, 0.017, 6, 18);
  wheel.rotateY(Math.PI / 2), wheel.rotateZ(-0.5), wheel.translate(0.2, 1.12, -0.12), add(black, wheel), add(galvanized, strutBetween([0.2, 1.12, -0.12], [0.36, 1.03, -0.12], 0.02, 5));
  for (let angle of [0, 2.1, 4.2]) add(galvanized, strutBetween([0.2, 1.12, -0.12], [0.2 + Math.sin(-0.5) * Math.cos(angle) * -0.17, 1.12 + Math.cos(-0.5) * Math.cos(angle) * 0.17, -0.12 + Math.sin(angle) * 0.17], 0.01, 4));
  add(black, boxBetween(0.34, 1.16, 0.16, 0.5, 1.34, 0.3, 0.02)), add(galvanized, strutBetween([0.42, 1.34, 0.23], [0.36, 1.48, 0.23], 0.012, 4)), add(galvanized, strutBetween([0.35, 0.3, -0.46], [0.35, 1, -0.46], 0.02, 5)), add(galvanized, strutBetween([0.35, 1, -0.46], [0.95, 1, -0.46], 0.02, 5)), add(galvanized, strutBetween([0.35, 0.3, 0.46], [0.35, 1, 0.46], 0.02, 5)), add(galvanized, strutBetween([0.35, 1, 0.46], [0.95, 1, 0.46], 0.02, 5));
  for (let x of [-0.75, -1.75]) add(orange, boxBetween(x - 0.28, 0.26, -0.2, x + 0.28, 0.82, 0.2, 0.05), [1, 0.9, 0.85]), add(black, boxBetween(x - 0.3, 0.82, -0.22, x + 0.3, 0.93, 0.22, 0.04)), add(black, boxBetween(x - 0.34, 0.93, -0.2, x - 0.26, 1.2, 0.2, 0.03)), add(galvanized, strutBetween([x + 0.3, 0.6, -0.22], [x + 0.3, 1.02, 0], 0.014, 4)), add(galvanized, strutBetween([x + 0.3, 0.6, 0.22], [x + 0.3, 1.02, 0], 0.014, 4));
  add(orange, boxBetween(-2.9, 0.26, -0.3, -2.45, 0.58, 0.3, 0.04), [1.1, 0.5, 0.4]);
  for (let side of [-1, 1]) add(galvanized, strutBetween([-2.95, 0.55, side * 0.9], [-2.75, 2, side * 0.55], 0.03, 6)), add(galvanized, strutBetween([-2.3, 0.55, side * 0.9], [-2.75, 1.3, side * 0.7], 0.022, 5));
  add(galvanized, strutBetween([-2.75, 2, -0.55], [-2.75, 2, 0.55], 0.03, 6)), add(galvanized, boxBetween(-2.88, 2, -0.2, -2.62, 2.04, 0.2)), add(black, axisCylinder(0.05, 0.06, 0.1, "y", -2.75, 2.09, 0, 8)), add(black, strutBetween([-2.75, 2, 0.42], [-2.9, 3.7, 0.46], 0.011, 5)), add(black, axisCylinder(0.16, 0.16, 0.07, "y", -2.75, 2.1, -0.36, 10));
  for (let z of [-0.36, 0.36]) add(galvanized, boxBetween(-3.6, 0.42, z - 0.16, -3.44, 0.78, z + 0.16, 0.02)), add(black, boxBetween(-4.1, 0.78, z - 0.23, -3.48, 1.4, z + 0.23, 0.09)), add(grey, boxBetween(-4.11, 1, z - 0.235, -3.47, 1.05, z + 0.235), [1.4, 1.4, 1.4]), add(black, boxBetween(-3.92, -0.05, z - 0.085, -3.62, 0.8, z + 0.085, 0.03)), add(black, boxBetween(-4.02, -0.52, z - 0.04, -3.6, -0.05, z + 0.04, 0.015)), add(black, axisCylinder(0.07, 0.03, 0.42, "x", -3.9, -0.3, z, 8));
  for (let x of [-1.8, 0.4, 1.7]) add(orange, axisCylinder(0.11, 0.11, 0.42, "y", x, 0.42, 1.36, 10), [1.2, 0.8, 0.7]), add(grey, strutBetween([x, 0.63, 1.36], [x, 0.78, 1.12], 0.01, 4), ropeTint);
  let buoyRing = new THREE.TorusGeometry(0.26, 0.07, 6, 16);
  buoyRing.rotateY(Math.PI / 2), buoyRing.translate(1.02, 0.72, 0), add(orange, buoyRing, [1.3, 0.6, 0.45]);
  let hull = batch.build({ cast: true, recv: true });
  beacons.add(glowGem(-2.75, 2.2, 0, 0.075), [1.2, 11, 3.2], 1.5, 0, 0.1), beacons.add(glowGem(-2.75, 2.2, 0, 0.074), [1.2, 11, 3.2], 1.5, 0.2, 0.08);
  let glows = beacons.build();
  glows && (glows.frustumCulled = false, hull.add(glows));
  let boat = new THREE.Group();
  return boat.name = "boat", boat.add(hull), boat.userData.noMerge = true, { root: boat, hullGrp: hull, tris: batch.tris };
}
function makeBeaconCollector(ctx) {
  const buckets = /* @__PURE__ */ new Map();
  const tmpColor = new THREE.Color();
  return {
    add(geo, hdrRgb = [4, 3.6, 3]) {
      if (!geo) return;
      const maxC = Math.max(hdrRgb[0] || 0, hdrRgb[1] || 0, hdrRgb[2] || 0, 0.1);
      tmpColor.setRGB((hdrRgb[0] || 0) / maxC, (hdrRgb[1] || 0) / maxC, (hdrRgb[2] || 0) / maxC);
      const hex = tmpColor.getHex();
      const intensity = Math.round(maxC * 10) / 10;
      const key = hex + "|" + intensity;
      let b = buckets.get(key);
      if (!b) {
        b = { mat: ctx.mats.emissive(hex, intensity), geos: [] };
        buckets.set(key, b);
      }
      b.geos.push(geo);
    },
    build() {
      if (!buckets.size) return null;
      const grp = new THREE.Group();
      grp.name = "beacons";
      for (const b of buckets.values()) {
        const g = mergeParts(b.geos);
        const m = new THREE.Mesh(g, b.mat);
        m.castShadow = false;
        m.receiveShadow = false;
        grp.add(m);
      }
      buckets.clear();
      return grp;
    }
  };
}
function shiftDirectGeometries(group, dx, dy, dz) {
  for (const child of group.children) {
    if (child.isMesh && child.geometry) {
      child.geometry.translate(dx, dy, dz);
    } else if (child.isGroup && child.name === "beacons") {
      shiftDirectGeometries(child, dx, dy, dz);
    }
  }
}
function buildPortCraneProp(ctx) {
  const beacons = makeBeaconCollector(ctx);
  const res = buildCrane(ctx, beacons);
  const lampGrp = beacons.build();
  if (lampGrp) res.root.add(lampGrp);
  const dx = -23.5;
  shiftDirectGeometries(res.root, dx, 0, 0);
  if (res.spreader) res.spreader.position.x += dx;
  const colliders = res.colliders.map((c) => ({
    min: [c.min[0] + dx, c.min[1], c.min[2]],
    max: [c.max[0] + dx, c.max[1], c.max[2]],
    surface: "metal"
  }));
  return finishProp(res.root, "port_crane", PROP_SPECS.port_crane.slice(0, 3), colliders);
}
function buildRtgCraneProp(ctx, opts = {}) {
  const seed = Math.abs(opts.seed | 0);
  const rng = lcgRandom(90417 + seed * 7919);
  const builder = new PartBatcher();
  const beacons = makeBeaconCollector(ctx);
  const matGrey = vertexColorMaterial(ctx, "paint_grey");
  const matYellow = vertexColorMaterial(ctx, "paint_yellow");
  const matWhite = vertexColorMaterial(ctx, "paint_white");
  const matDark = ctx.mats.get("steel_dark");
  const matGalv = ctx.mats.get("steel_galv");
  const matGlass = ctx.mats.get("glass");
  const trolleyZ = (rng() - 0.5) * 8;
  const drop = 4.5 + rng() * 4.5;
  const bodyTint = [0.88, 0.9, 0.94];
  const darkTint = [0.62, 0.65, 0.7];
  const yelTint = [1, 0.95, 0.85];
  for (const sz of [-1, 1]) {
    const rz = sz * 9.5;
    for (const sx of [-1, 1]) {
      const lx = sx * 7.5;
      builder.add(matDark, boxBetween(lx - 1.5, 0, rz - 0.32, lx + 1.5, 0.8, rz + 0.32));
      for (const wx of [-0.95, 0.95]) {
        builder.add(matDark, axisCylinder(0.42, 0.42, 0.36, "z", lx + wx, 0.42, rz, 14));
      }
      builder.add(matGrey, boxBetween(lx - 0.36, 0.8, rz - 0.36, lx + 0.36, 19.1, rz + 0.36, 0.03), bodyTint);
      builder.add(matGrey, boxBetween(lx - 0.4, 6.9, rz - 0.4, lx + 0.4, 7, rz + 0.4), darkTint);
      builder.add(matGrey, boxBetween(lx - 0.4, 13, rz - 0.4, lx + 0.4, 13.1, rz + 0.4), darkTint);
      builder.add(matGrey, beamBetween([lx, 14.6, rz], [lx - sx * 3.2, 19.1, rz], 0.3, 0.3, 0.02), bodyTint);
    }
    builder.add(matGrey, boxBetween(-9.3, 0.8, rz - 0.4, 9.3, 1.7, rz + 0.4, 0.03), bodyTint);
    builder.add(matGrey, boxBetween(-8, 19.1, rz - 0.45, 8, 20.2, rz + 0.45, 0.03), bodyTint);
    builder.add(matWhite, boxBetween(-2.4, 1.7, rz - 0.5, 0.8, 3.9, rz + 0.5, 0.03), [0.86, 0.88, 0.9]);
  }
  for (const sx of [-1, 1]) {
    const gx = sx * 3.3;
    const z0 = -15.1;
    const z12 = 15.1;
    builder.add(matGrey, boxBetween(gx - 0.45, 20.2, z0, gx + 0.45, 21.9, z12, 0.04), bodyTint);
    for (let mz = z0 + 4.4; mz < z12; mz += 4.4) {
      builder.add(matGrey, boxBetween(gx - 0.48, 20.15, mz - 0.03, gx + 0.48, 21.95, mz + 0.03), darkTint);
    }
    builder.add(matGalv, boxBetween(gx + sx * 0.45, 21, z0, gx + sx * 1.3, 21.05, z12));
    addRailing(builder, matYellow, [[gx + sx * 1.27, 21.05, z0], [gx + sx * 1.27, 21.05, z12]], { post: 3.3, r: 0.03, mid: true, tint: yelTint });
    builder.add(matDark, strutBetween([gx, 20.2, -9], [gx, 20.2, 9], 0.05, 5));
  }
  for (const ez of [-14.9, 14.9]) {
    builder.add(matGrey, boxBetween(-3.3, 20.4, ez - 0.25, 3.3, 21.7, ez + 0.25, 0.03), bodyTint);
  }
  builder.add(matYellow, boxBetween(-4, 21.9, trolleyZ - 2.3, 4, 22.5, trolleyZ + 2.3, 0.03), yelTint);
  builder.add(matWhite, boxBetween(-2.6, 22.5, trolleyZ - 1.7, 1.4, 24.5, trolleyZ + 1.7, 0.03), [0.88, 0.9, 0.9]);
  builder.add(matDark, boxBetween(1.8, 22.5, trolleyZ - 0.9, 3.4, 23.3, trolleyZ + 0.9, 0.02));
  builder.add(matWhite, boxBetween(4.3, 17.2, trolleyZ - 1, 6.1, 19.5, trolleyZ + 1, 0.03), [0.9, 0.9, 0.92]);
  builder.add(matGlass, boxBetween(4.4, 18.2, trolleyZ - 1.02, 6.12, 19.2, trolleyZ + 1.02));
  for (const cz of [-0.9, 0.9]) {
    builder.add(matYellow, boxBetween(4.9, 19.5, trolleyZ + cz - 0.06, 5.05, 21.9, trolleyZ + cz + 0.06), yelTint);
  }
  const spY = 21.9 - drop;
  for (const cx of [-2.2, 2.2]) {
    for (const cz of [-0.8, 0.8]) {
      builder.add(matDark, strutBetween([cx, 21.9, trolleyZ + cz], [cx, spY, trolleyZ + cz], 0.03, 5));
    }
  }
  builder.add(matYellow, boxBetween(-6.1, spY - 0.4, trolleyZ - 1.22, 6.1, spY, trolleyZ + 1.22, 0.03), yelTint);
  builder.add(matYellow, boxBetween(-2.4, spY, trolleyZ - 0.9, 2.4, spY + 0.5, trolleyZ + 0.9, 0.03), yelTint);
  const stX = -8;
  const stZ = -9.5;
  let stY = 1.7;
  for (let s = 0; s < 6; s++) {
    const zA2 = stZ + (s % 2 ? 1.9 : -1.9);
    const zB = stZ + (s % 2 ? -1.9 : 1.9);
    const yNext = Math.min(20.2, stY + 3.1);
    builder.add(matGalv, beamBetween([stX, stY, zA2], [stX, yNext, zB], 0.6, 0.07));
    builder.add(matYellow, strutBetween([stX - 0.3, stY + 1, zA2], [stX - 0.3, yNext + 1, zB], 0.03, 4), yelTint);
    builder.add(matGalv, boxBetween(stX - 0.35, yNext - 0.04, zB - 0.5, stX + 0.35, yNext, zB + 0.5));
    stY = yNext;
  }
  builder.add(matYellow, axisCylinder(1.25, 1.25, 0.5, "z", 8.5, 3.3, 10.4, 12), yelTint);
  builder.add(matDark, axisCylinder(0.5, 0.5, 0.6, "z", 8.5, 3.3, 10.4, 8));
  beacons.add(glowGem(0, 24.9, trolleyZ, 0.22), [8, 0.45, 0.25]);
  beacons.add(glowGem(-3.3, 20, -4, 0.2), [5.5, 4.3, 2.9]);
  beacons.add(glowGem(3.3, 20, 4, 0.2), [5.5, 4.3, 2.9]);
  const root = builder.build({ cast: true, recv: true });
  root.name = "rtg_crane";
  const lampGrp = beacons.build();
  if (lampGrp) root.add(lampGrp);
  const colliders = [
    { min: [-9.3, 0, -10], max: [9.3, 20.2, -9], surface: "metal" },
    { min: [-9.3, 0, 9], max: [9.3, 20.2, 10], surface: "metal" },
    { min: [-4.6, 20.2, -15.1], max: [4.6, 25.2, 15.1], surface: "metal" }
  ];
  return finishProp(root, "rtg_crane", PROP_SPECS.rtg_crane.slice(0, 3), colliders);
}
function buildCargoShipProp(ctx) {
  const beacons = makeBeaconCollector(ctx);
  const res = buildShip(ctx, beacons);
  const lampGrp = beacons.build();
  if (lampGrp) res.root.add(lampGrp);
  const dx = -41;
  const dy = 4.4;
  const dz = 40.5;
  shiftDirectGeometries(res.root, dx, dy, dz);
  if (res.radar) {
    res.radar.position.x += dx;
    res.radar.position.y += dy;
    res.radar.position.z += dz;
  }
  const colliders = res.colliders.map((c) => ({
    min: [c.min[0] + dx, Math.max(0, c.min[1] + dy), c.min[2] + dz],
    max: [c.max[0] + dx, c.max[1] + dy, c.max[2] + dz],
    surface: "metal"
  }));
  return finishProp(res.root, "cargo_ship", PROP_SPECS.cargo_ship.slice(0, 3), colliders);
}
function buildRigidBoatProp(ctx) {
  const beacons = makeBeaconCollector(ctx);
  const res = buildBoat(ctx, beacons);
  const dy = 0.52;
  shiftDirectGeometries(res.hullGrp, 0, dy, 0);
  return finishProp(res.root, "rigid_boat", PROP_SPECS.rigid_boat.slice(0, 3), [
    { min: [-4.1, 0, -1.4], max: [3.5, 4.22, 1.4], surface: "rubber" }
  ]);
}
function buildCommsTowerProp(ctx, opts = {}) {
  const seed = Math.abs(opts.seed | 0);
  const builder = new PartBatcher();
  const beacons = makeBeaconCollector(ctx);
  const matWhite = vertexColorMaterial(ctx, "paint_white");
  const matRed = vertexColorMaterial(ctx, "paint_red");
  const matGalv = ctx.mats.get("steel_galv");
  const matDark = ctx.mats.get("steel_dark");
  const matConc = vertexColorMaterial(ctx, "concrete");
  const matAlum = ctx.mats.get("aluminium");
  const H = 31.5;
  const legs = [[-1.35, -0.78], [1.35, -0.78], [0, 1.56]];
  for (const [lx, lz] of legs) {
    builder.add(matConc, boxBetween(lx - 0.45, 0, lz - 0.45, lx + 0.45, 0.35, lz + 0.45, 0.03), [0.85, 0.85, 0.82]);
    builder.add(matGalv, boxBetween(lx - 0.22, 0.35, lz - 0.22, lx + 0.22, 0.42, lz + 0.22));
  }
  const tiers = 9;
  const tierH = (H - 0.4) / tiers;
  for (let t = 0; t < tiers; t++) {
    const y0 = 0.4 + t * tierH;
    const y12 = y0 + tierH;
    const s0 = 1 - 0.68 * ((y0 - 0.4) / H);
    const s1 = 1 - 0.68 * ((y12 - 0.4) / H);
    const bandMat = t % 2 === 0 ? matRed : matWhite;
    const bandTint = t % 2 === 0 ? [0.95, 0.9, 0.88] : [0.95, 0.96, 0.97];
    for (let k = 0; k < 3; k++) {
      const a = legs[k];
      const b = legs[(k + 1) % 3];
      const p0 = [a[0] * s0, y0, a[1] * s0];
      const p12 = [a[0] * s1, y12, a[1] * s1];
      const q0 = [b[0] * s0, y0, b[1] * s0];
      const q1 = [b[0] * s1, y12, b[1] * s1];
      builder.add(bandMat, strutBetween(p0, p12, 0.065, 6), bandTint);
      builder.add(matGalv, strutBetween(p12, q1, 0.036, 5));
      builder.add(bandMat, strutBetween(p0, q1, 0.032, 4), bandTint);
      builder.add(bandMat, strutBetween(q0, p12, 0.032, 4), bandTint);
    }
  }
  builder.add(matGalv, axisCylinder(0.95, 0.95, 0.08, "y", 0, H, 0, 12));
  addRailing(builder, matGalv, [[-0.75, H + 0.04, -0.75], [0.75, H + 0.04, -0.75], [0.75, H + 0.04, 0.75], [-0.75, H + 0.04, 0.75], [-0.75, H + 0.04, -0.75]], { h: 0.95, post: 0.8, r: 0.02 });
  builder.add(matWhite, boxBetween(-0.7, H * 0.74, -0.35, 0.7, H * 0.74 + 1.5, 0.35, 0.03), [0.88, 0.9, 0.92]);
  builder.add(matDark, strutBetween([0.18, 0.4, 0.12], [0.12, H, 0.08], 0.035, 5));
  const dishAng = seed % 8 * (Math.PI / 4);
  const dishGeo = latheGeometry([[0, 0], [0.18, 0.02], [0.38, 0.09], [0.56, 0.2], [0.68, 0.3], [0.7, 0.3], [0.58, 0.18], [0.38, 0.07], [0.18, 0], [0, -0.02]], 18);
  dishGeo.computeVertexNormals();
  dishGeo.rotateX(Math.PI / 2);
  dishGeo.rotateY(dishAng);
  dishGeo.translate(Math.sin(dishAng) * 0.65, H * 0.84, Math.cos(dishAng) * 0.65);
  builder.add(matAlum, dishGeo);
  builder.add(matDark, axisCylinder(0.28, 0.28, 0.85, "y", -0.35, H + 0.5, 0, 10));
  builder.add(matGalv, strutBetween([0, H, 0], [0, H + 4.6, 0], 0.032, 6));
  beacons.add(glowGem(0, H + 4.78, 0, 0.18), [9, 0.45, 0.22]);
  beacons.add(glowGem(0, H * 0.55, 0, 0.15), [8, 0.4, 0.2]);
  const root = builder.build({ cast: true, recv: true });
  root.name = "comms_tower";
  const lampGrp = beacons.build();
  if (lampGrp) root.add(lampGrp);
  return finishProp(root, "comms_tower", PROP_SPECS.comms_tower.slice(0, 3), [
    { min: [-1.8, 0, -1.25], max: [1.8, 1.2, 2.05], surface: "concrete" },
    { min: [-1.2, 1.2, -1], max: [1.2, H + 4.9, 1.4], surface: "metal" }
  ]);
}
Object.assign(PROP_SPECS, {
  port_crane: [51, 33.6, 15.6, "paint_grey", "metal"],
  rtg_crane: [18.6, 25.2, 30.2, "paint_grey", "metal"],
  cargo_ship: [16.6, 39.7, 63.5, "hull_paint", "metal"],
  rigid_boat: [7.6, 4.22, 2.8, "plastic_grey", "rubber"],
  comms_tower: [4.2, 36.4, 4.2, "paint_white", "metal"]
});
for (const cName of ["container20", "container40", "container40hc"]) {
  registerProp(cName, (ctx, opts) => buildContainer(ctx, cName, opts));
}
registerProp("jersey_barrier", buildJerseyBarrier);
registerProp("light_mast", buildLightMast);
registerProp("fence_panel", buildFencePanel);
registerProp("guard_booth", buildGuardBooth);
registerProp("gate_arm", buildGateArm);
registerProp("bollard_mooring", buildMooringBollard);
registerProp("bollard_post", buildBollardPost);
registerProp("sign_post", buildSignPost);
registerProp("floodlight_stand", buildFloodStand);
registerProp("stairs_metal", buildStairs);
registerProp("catwalk", buildCatwalk);
registerProp("shelf_rack", buildShelfRack);
registerProp("reefer_unit", buildReeferUnit);
registerProp("relay_node", buildRelayNode);
registerCargoProps(registerProp);
registerSoftProps(registerProp);
registerMachineProps(registerProp);
registerProp("port_crane", (ctx) => buildPortCraneProp(ctx));
registerProp("rtg_crane", (ctx, opts) => buildRtgCraneProp(ctx, opts));
registerProp("cargo_ship", (ctx) => buildCargoShipProp(ctx));
registerProp("rigid_boat", (ctx) => buildRigidBoatProp(ctx));
registerProp("comms_tower", (ctx, opts) => buildCommsTowerProp(ctx, opts));
function disposePropEngineCaches(mats) {
  if (!mats) return;
  const contMap = containerCache.get(mats);
  if (contMap) {
    for (const entry of contMap.values()) {
      for (const part of entry.parts) {
        if (part.geo) part.geo.dispose();
      }
    }
    contMap.clear();
    containerCache.delete(mats);
  }
  const protoMap = prototypeCache.get(mats);
  if (protoMap) {
    for (const grp of protoMap.values()) {
      grp.traverse((obj) => {
        if (obj.isMesh && obj.geometry) obj.geometry.dispose();
      });
    }
    protoMap.clear();
    prototypeCache.delete(mats);
  }
  markingCache.delete(mats);
}
export {
  PROP_SPECS as ENGINE_PROP_SIZES,
  createPropFactory as createPropEngine,
  disposePropEngineCaches
};
