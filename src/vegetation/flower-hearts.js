// The heart of a scanned flower is a picture on one flat square, and its petals, which
// rise as they go out, hide half of that. Made a shallow bowl it stands clear of them:
// the middle of it a low dome, the stamens about that held up and outward.
import * as THREE from 'three';

const SIDES = 8, RINGS = [[0.36, 0.0012], [1.08, 0.0105]], DOME = 0.0042;   // (how far out, of half the square, and metres over it)

/**
 * Turns the normals of the stalks, whose picture lies within `[u0, v0, u1, v1]`, outward. The scan came
 * with all of them turned upward, those of a whole stalk to one and the same side of it: with the sun on
 * the other it was black from top to bottom. (Its triangles all wind inward.)
 */
export function roundStalks(geometry, [u0, v0, u1, v1]) {
  const { position, normal, uv } = geometry.attributes, index = geometry.index, inside = (i) => uv.getX(i) >= u0 && uv.getX(i) <= u1 && uv.getY(i) >= v0 && uv.getY(i) <= v1;
  const out = new Map(), key = (i) => `${position.getX(i).toFixed(5)} ${position.getY(i).toFixed(5)} ${position.getZ(i).toFixed(5)}`, stalk = new Set();
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let t = 0; t < index.count; t += 3) {
    const three = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
    if (!three.every(inside)) continue;
    [a, b, c].forEach((v, k) => v.fromBufferAttribute(position, three[k])); b.sub(a); c.sub(a); c.cross(b).normalize();
    for (const i of three) { const k = key(i); if (!out.has(k)) out.set(k, new THREE.Vector3()); out.get(k).add(c); stalk.add(i); }
  }
  // (and well upward too: light comes round so thin a stalk, and through it)
  for (const i of stalk) { a.copy(out.get(key(i))).normalize(); a.y += 1.1; a.normalize(); normal.setXYZ(i, a.x, a.y, a.z); }
  return geometry;
}

/** `geometry` with each square of its picture that lies within `[u0, v0, u1, v1]` made a bowl. */
export function standHearts(geometry, [u0, v0, u1, v1]) {
  const { position, normal, uv } = geometry.attributes, index = geometry.index, inside = (i) => uv.getX(i) >= u0 && uv.getX(i) <= u1 && uv.getY(i) >= v0 && uv.getY(i) <= v1;
  const names = Object.keys(geometry.attributes), values = Object.fromEntries(names.map((name) => {
    const a = geometry.attributes[name], list = [];
    for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) list.push(a.getComponent(i, k));
    return [name, list];
  }));
  const kept = [], squares = [];
  for (let t = 0; t < index.count; t += 3) {
    const three = [index.getX(t), index.getX(t + 1), index.getX(t + 2)];
    if (!three.every(inside)) kept.push(...three);
    else { const other = squares.find((s) => three.filter((i) => s.includes(i)).length === 2); if (other) other.push(...three.filter((i) => !other.includes(i))); else squares.push(three); }
  }
  let count = position.count;
  for (const square of squares) {
    if (square.length !== 4) { console.warn('a flower without a square heart'); return geometry; }
    const at = (a, i, v = new THREE.Vector3()) => v.fromBufferAttribute(a, i), mid = new THREE.Vector3(), up = new THREE.Vector3();
    for (const i of square) { mid.addScaledVector(at(position, i), 0.25); up.addScaledVector(at(normal, i), 0.25); }
    up.normalize();
    const us = square.map((i) => uv.getX(i)), vs = square.map((i) => uv.getY(i)), U = [Math.min(...us), Math.max(...us)], V = [Math.min(...vs), Math.max(...vs)];
    const along = (list, [low]) => square.reduce((sum, i, k) => sum.addScaledVector(at(position, i), list[k] - low < 1e-4 ? -0.25 : 0.25), new THREE.Vector3()), side = along(us, U), rise = along(vs, V);
    const put = (x, y, high, out) => {
      const p = mid.clone().addScaledVector(side, x).addScaledVector(rise, y).addScaledVector(up, high), n = up.clone().addScaledVector(side.clone().normalize(), -out * x).addScaledVector(rise.clone().normalize(), -out * y).normalize();
      for (const name of names) {
        const a = geometry.attributes[name];
        if (name === 'position') values[name].push(p.x, p.y, p.z);
        else if (name === 'normal') values[name].push(n.x, n.y, n.z);
        else if (name === 'uv') values[name].push((U[0] + U[1]) / 2 + x * (U[1] - U[0]) / 2, (V[0] + V[1]) / 2 + y * (V[1] - V[0]) / 2);
        else for (let k = 0; k < a.itemSize; k++) values[name].push(a.getComponent(square[0], k));
      }
      return count++;
    };
    const top = put(0, 0, DOME, 0), rings = RINGS.map(([r, high], ring) => Array.from({ length: SIDES }, (_, k) => { const a = (k + 0.5) / SIDES * 2 * Math.PI; return put(r * Math.cos(a), r * Math.sin(a), high, ring ? 0.35 : -0.8); }));
    for (let k = 0; k < SIDES; k++) { const n = (k + 1) % SIDES, [a, b] = rings; kept.push(top, a[k], a[n], a[k], b[k], b[n], a[k], b[n], a[n]); }
    // (the feet of the petals leave gaps between them, that the middle of the square goes on hiding)
    const [a, b, c, d] = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => put(0.52 * x, 0.52 * y, 0, 0)); kept.push(a, b, c, a, c, d);
  }
  const made = new THREE.BufferGeometry();
  for (const name of names) made.setAttribute(name, new THREE.Float32BufferAttribute(values[name], geometry.attributes[name].itemSize));
  made.setIndex(kept); made.userData = geometry.userData; made.name = geometry.name;
  made.computeBoundingSphere(); if (geometry.boundingBox) made.computeBoundingBox();
  return made;
}
