// Black all round the rooms and the car. Between plates and in coves there are open joints that
// lead to nothing: what is behind them is dark, and not the sky or the station outside.
import * as THREE from 'three';
import { FINISH } from './finish-wgsl.js';
import { MODULE } from './ride.js';

const HOLE = .012;                       // the holes for the windows are this much larger than their glass
const rounded = ([x0, y0, x1, y1], r, by = 0) => { const p = new THREE.Path(), a = x0 - by, b = y0 - by, c = x1 + by, d = y1 + by, q = r + by; p.moveTo(a + q, b); p.lineTo(c - q, b); p.absarc(c - q, b + q, q, -Math.PI / 2, 0); p.lineTo(c, d - q); p.absarc(c - q, d - q, q, 0, Math.PI / 2); p.lineTo(a + q, d); p.absarc(a + q, d - q, q, Math.PI / 2, Math.PI); p.lineTo(a, b + q); p.absarc(a + q, b + q, q, Math.PI, Math.PI * 1.5); return p; };
const square = (x0, y0, x1, y1) => { const p = new THREE.Path(); p.moveTo(x0, y0); p.lineTo(x1, y0); p.lineTo(x1, y1); p.lineTo(x0, y1); p.closePath(); return p; };

function shell(groups) {
  const position = [], index = [];
  const add = (points, faces) => { const o = position.length / 3; for (const p of points) position.push(...p); for (const f of faces) index.push(...f.map((i) => o + i)); };
  return {
    /** A sheet at z with holes in it. */
    sheet([x0, y0, x1, y1], z, holes = []) { const s = new THREE.Shape(square(x0, y0, x1, y1).getPoints()); s.holes = holes; const g = new THREE.ShapeGeometry(s, 8), p = g.attributes.position, i = g.index.array, faces = []; for (let k = 0; k < i.length; k += 3) faces.push([i[k], i[k + 1], i[k + 2]]); add(Array.from({ length: p.count }, (_, k) => [p.getX(k), p.getY(k), z]), faces); g.dispose(); },
    /** The four sides between two such sheets. */
    sides([x0, y0, x1, y1], z0, z1) { const ring = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]; ring.forEach(([ax, ay], i) => { const [bx, by] = ring[(i + 1) % 4]; add([[ax, ay, z0], [bx, by, z0], [bx, by, z1], [ax, ay, z1]], [[0, 1, 2], [0, 2, 3]]); }); },
    /** A level one. */
    lid([x0, z0, x1, z1], y) { add([[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], [[0, 1, 2], [0, 2, 3]]); },
    geometry() {
      const n = position.length / 3, g = new THREE.BufferGeometry(), bytes = (four) => new THREE.BufferAttribute(new Uint8Array(Array.from({ length: n * 4 }, (_, i) => four[i % 4])), 4, true);
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(position), 3)); g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(Array.from({ length: n * 3 }, (_, i) => +(i % 3 === 2))), 3)); g.setAttribute('aBase', bytes([0, 0, 0, 255])); g.setAttribute('aInfo', bytes([FINISH.void, 0, 0, 255])); g.setAttribute('aSheet', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
      for (let i = 0; i < groups; i++) g.setAttribute('aLight' + i, bytes([0, 0, 0, 0])); g.setIndex(index); g.computeBoundingSphere(); return g;
    },
  };
}

const REVEAL = [-.684, -.59, .684, 2.234];       // behind the casting of the landing door, past the edges of its leaves
const BENDS = [-2.72, 8.72], FRONT = .18, BEYOND = .64;      // the corridor's ends turn away to the front, past where the middle is closed off

/** window: habplan's cabin and look, each with its radius last. -> { rooms, car, blind }: geometries in the frame of the plan;
    { top, foot }: what ends the shaft, in that of its first module and its last. */
export function jackets(window, groups) {
  const rooms = shell(groups), all = [-9.6, -.75, 15.6, 3.8], car = shell(groups), box = [-1.34, -.06, 1.34, 2.52], pane = (w) => rounded(w.slice(0, 4), w[4], HOLE);
  rooms.sheet(all, -6.80, [pane(window.cabin), pane(window.look)]); rooms.sides(all, -6.80, BEYOND);
  const [x0, y0, x1, y1] = all, [left, right] = BENDS; rooms.sheet([left, y0, right, y1], FRONT, [square(-.72, -.70, .72, 2.26)]); rooms.sheet([x0, y0, left, y1], BEYOND); rooms.sheet([right, y0, x1, y1], BEYOND); rooms.sides([left, y0, right, y1], FRONT, BEYOND);
  rooms.sides(REVEAL, .0975, FRONT);
  car.sides(box, .185, 2.80); car.sheet(box, .185, [square(-.68, -.05, .68, 2.24)]);
  const blind = shell(groups), top = shell(groups), foot = shell(groups), trunk = [-4.3, 2.5, 4.3, 11.9]; blind.sheet(box, 2.80); top.lid(trunk, MODULE); foot.lid(trunk, 0);
  return { rooms: rooms.geometry(), car: car.geometry(), blind: blind.geometry(), top: top.geometry(), foot: foot.geometry() };
}
