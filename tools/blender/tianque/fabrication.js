// Coordinates are metres. A shop batches flat panels by moving assembly, not
// by paint. Each face has metric UVs, so bolts and windows keep their scale.
import * as THREE from 'three';
import { makeRng } from '../../../src/rng.js';

function finish(hex, type = 0) {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b, type];
}

// 0 = plating, 1 = curtain wall, 2 = radiator, negative = luminaire.
export const P = Object.freeze({
  porcelain: finish(0xdedcd3), ivory: finish(0xc0c1ba), pearl: finish(0x98a4a8),
  slate: finish(0x585f62), blue: finish(0x384950), steel: finish(0x41494b),
  basalt: finish(0x2d3233), seam: finish(0x171b1f), alloy: finish(0x787c79),
  copper: finish(0x947b63), amber: finish(0xd5974a), red: finish(0xa34b2b),
  glass: finish(0x25394a, 1), atrium: finish(0x76513b, 1), cells: finish(0x152339, 2),
  ice: finish(0x94dfff, -3.2), gold: finish(0xffad59, -3.6), hot: finish(0xff4020, -6),
  running: finish(0x72ffd9, -4.5), white: finish(0xe4f6ff, -3.7), strobe: finish(0xff3d19, -10),
  office: finish(0x10212e, 1), hotel: finish(0x654028, 1),
  stripe: finish(0xffbc41, 3),
});

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const v1 = V(), v2 = V(), v3 = V();
const tau = Math.PI * 2;

function octagon(x, y, w, h, cut) {
  const a = x - w / 2, b = x + w / 2, c = y - h / 2, d = y + h / 2;
  const r = Math.min(cut, w * 0.47, h * 0.47);
  if (!r) return [[a,c], [b,c], [b,d], [a,d]];
  return [[a+r,c], [b-r,c], [b,c+r], [b,d-r], [b-r,d], [a+r,d], [a,d-r], [a,c+r]];
}

export class Fabricator {
  constructor(name, detail) {
    this.name = name;
    this.detail = detail;
    this.rng = makeRng('tianque:district:' + name);
    this.placement = new THREE.Matrix4();
    this.pos = [];
    this.normals = [];
    this.sizes = [];
    this.uv = [];
    this.coats = [];
  }

  at(x, y, z, angle, job) {
    const saved = this.placement;
    this.placement = saved.clone().multiply(new THREE.Matrix4().makeRotationY(angle).setPosition(x, y, z));
    job();
    this.placement = saved;
  }

  point(x, y, z) {
    return V(x, y, z).applyMatrix4(this.placement);
  }

  // Polygons wound counter-clockwise from outside.
  face(points, coat, decal = false) {
    this.sizes.push(points.length);
    const [a, b] = points, d = points[points.length - 1];
    const u = v1.subVectors(b, a).normalize();
    const n = v2.crossVectors(u, v3.subVectors(d, a)).normalize();
    // Glazing wraps from a horizontal window band to vertical lift cores.
    // Always run the courses along the station's horizon on both.
    if (coat[3] === 1 && Math.abs(n.y)<.96) u.set(n.z,0,-n.x).normalize();
    const v = v3.crossVectors(n, u);
    const start = (a.x * 0.31 + a.z * 0.79) % 512;
    const tint = coat[3] === 0 ? 0.94 + 0.06 * Math.sin(start * 1.271) : 1;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      this.pos.push(p.x, p.y, p.z);
      this.normals.push(n.x, n.y, n.z);
      this.coats.push(coat[0] * tint, coat[1] * tint, coat[2] * tint, coat[3]);
      if (decal) this.uv.push(Number(i === 1 || i === 2), Number(i > 1));
      else if (coat[3]===1) this.uv.push(p.dot(u),p.y);
      else this.uv.push(p.dot(u) - a.dot(u) + start, p.dot(v) - a.dot(v));
    }
  }

  join(a, b, coat) {
    for (let i = 0; i < a.length; i++) {
      const j = (i + 1) % a.length;
      this.face([a[i], a[j], b[j], b[i]], Array.isArray(coat[0]) ? coat[i] : coat);
    }
  }

  loft(sections, coat, cap = coat) {
    this.face(sections[0].slice().reverse(), cap);
    for (let i = 1; i < sections.length; i++) this.join(sections[i - 1], sections[i], coat);
    this.face(sections[sections.length - 1], cap);
  }

  // Transverse profiles [station, offset-x, offset-y, width, height, bevel].
  hull(sections, coat, cap = coat, vertical = false) {
    this.loft(sections.map(([z,x,y,w,h,r]) => octagon(x, y, w, h, r)
      .map(([a,b]) => vertical ? this.point(a,z,-b) : this.point(a,b,z))), coat, cap);
  }

  // Axial spindle, tapered collars, and the turned pressure vessels attached
  // to the docks. Separate cap disks also work for a multi-step concave neck.
  lathe(x,z,rows,coat,steps=24) {
    const loops = rows.map(([y,r])=>Array.from({length:steps},(_,i)=>
      this.point(x+Math.sin(i*tau/steps)*r,y,z+Math.cos(i*tau/steps)*r)));
    this.face(loops[0].slice().reverse(),coat);
    for (let i=1;i<loops.length;i++) this.join(loops[i-1],loops[i],rows[i][2] || coat);
    this.face(loops.at(-1),coat);
  }

  // A ribbon extruded along a meridian. The coating transitions happen at
  // actual rebates in the shell, so edge highlights move with the sun.
  rail(rows, coat, vertical=false) {
    const rings=rows.map(([z,x,y,w,h,r])=>octagon(x,y,w,h,r)
      .map(([a,b])=>vertical ? this.point(a,z,-b) : this.point(a,b,z)));
    this.face(rings[0].slice().reverse(),coat);
    for (let i=1;i<rings.length;i++) this.join(rings[i-1],rings[i],rows[i][6] || coat);
    this.face(rings.at(-1),coat);
  }

  box(x, y, z, w, h, depth, coat, cut = 0) {
    this.hull([[z-depth/2,x,y,w,h,cut], [z+depth/2,x,y,w,h,cut]], coat);
  }

  beam(a, b, width, coat, depth = width, sides = 4) {
    const lo = this.point(...a), hi = this.point(...b), axis = hi.clone().sub(lo).normalize();
    const side = V().crossVectors(axis, Math.abs(axis.y) < 0.98 ? V(0,1,0) : V(0,0,1)).normalize();
    const up = V().crossVectors(axis, side);
    const edge = (p) => Array.from({ length: sides }, (_, i) => {
      const t = (i + 0.5) * tau / sides, k = sides === 4 ? Math.SQRT1_2 : 0.5;
      return p.clone().addScaledVector(side, width*k*Math.cos(t)).addScaledVector(up, depth*k*Math.sin(t));
    });
    this.loft([edge(lo), edge(hi)], coat);
  }

  // Closed radial section in the (radius, elevation) plane. Decreasing
  // longitude keeps the cross section right handed. No coplanar caps on loops.
  revolve(profile, coat, start = 0, end = tau, steps = 64) {
    const slice = (a) => profile.map(([r,y]) => this.point(r*Math.sin(a), y, r*Math.cos(a)));
    let last = slice(end);
    const closed = Math.abs(end - start - tau) < 1e-5;
    const cap = Array.isArray(coat[0]) ? coat[0] : coat;
    if (!closed) this.face(last.slice().reverse(), cap);
    for (let i = 1; i <= steps; i++) {
      const next = slice(end + (start - end) * i / steps);
      this.join(last, next, coat);
      last = next;
    }
    if (!closed) this.face(last, cap);
  }

  ring(r, y, w, h, coat, cut = 0, start, end, steps) {
    this.revolve(octagon(r, y, w, h, cut), coat, start, end, steps);
  }

  label(x, y, z, w, h, row) {
    this.face([[-1,-1],[1,-1],[1,1],[-1,1]].map(([i,j]) =>
      this.point(x + i*w/2, y + j*h/2, z)), [1,1,1,4+row], true);
  }
}
