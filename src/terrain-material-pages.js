// Equal-angle cube chart in the same orientation as the mesh. A coarse
// texel integrates the exact 4x4 footprint of the next mip. The border is
// generated from global sample indices, not extrapolated from the page.
import { cubeFaces } from './terrain-grid.js';
import { channelAt } from './terrain-drainage.js';
import { clamp, smoothstep } from './noise.js';

export const PAGE = 40;
export const SIDE = PAGE + 2;
export const RATIO = 4;
export const PLANES = 3;
// Two 21x21 RGBA horizon grids fit beside a coarse page. The shared
// outer row and column are evaluated on the very same lattice as the
// neighbour, including when tiles are processed in the opposite order.
export const LIGHT_SIDE = PAGE / 2 + 1;
export const ROW = SIDE * PLANES + LIGHT_SIDE;
export const pageCount = radius => Math.max(4, Math.ceil(radius * Math.PI / (2 * PAGE * 20 * RATIO))) * RATIO;

function direction(face, x, y, size, dir) {
  cubeFaces[face](Math.tan((x / size - 0.5) * Math.PI / 2),
    Math.tan((y / size - 0.5) * Math.PI / 2), dir);
  return dir;
}

const stride = 8; // heights every ~160 m; the actual mesh supplies the large normal
const byte = value => Math.max(0, Math.min(255, Math.round(value * 255)));
const mix = (a, b, t) => a + (b - a) * t;
function blend(a, b, c, d, u, v) {
  return mix(mix(a, b, u), mix(c, d, u), v);
}

const directions = [[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]];
const steps = [1,2,4,7,12,20,32,48];

// The maximum elevation in each azimuth, stored as a sine. Using actual
// chord lengths accounts for the distortion of the cubemap near corners.
export function bakeHorizon(read, i, j, radius, out, offset, planeStride) {
  const origin = read(i,j);
  for (let k = 0; k < directions.length; k++) {
    const [u,v] = directions[k];
    let slope = 0;
    for (const step of steps) {
      const q = read(i+u*step,j+v*step);
      const dx = q.x-origin.x, dy = q.y-origin.y, dz = q.z-origin.z;
      const d2 = (dx*dx + dy*dy + dz*dz) * radius*radius;
      const rise = q.h - origin.h - 7 - d2 / (2*radius);
      if (rise > 0) slope = Math.max(slope, rise / Math.sqrt(d2));
    }
    out[offset + (k >= 4 ? planeStride : 0) + (k & 3)] = byte(slope / Math.sqrt(1+slope*slope));
  }
}

// Evict a batch at a time. Repeatedly restarting a Map iterator on a long
// flight scans the same increasing prefix of deleted buckets.
function remember(map, limit, key, value) {
  if (map.size >= limit) {
    const cursor = map.keys();
    for (let i = 0; i < limit / 8; i++) map.delete(cursor.next().value);
  }
  map.set(key, value);
  return value;
}

export class MaterialBaker {
  constructor(field) {
    this.field = field;
    this.size = pageCount(field.R) * PAGE;
    this.spacing = field.R * Math.PI / (2 * this.size);
    this.grid = new Map();
    this.relief = new Map();
    this.dir = { set(x, y, z) {
      const r = 1 / Math.sqrt(x*x + y*y + z*z);
      this.x = x*r; this.y = y*r; this.z = z*r;
    } };
  }

  elevation(face, i, j) {
    const key = (face * 1e7 + i) * 1e7 + j;
    const cached = this.relief.get(key);
    if (cached) return cached;
    const field = this.field;
    const n = direction(face, i * stride, j * stride, this.size, this.dir);
    const h = field.height(n, Math.min(field.fullMaxFreq, field.R / (this.spacing * stride * 2)));
    return remember(this.relief, 65536, key, { x: n.x, y: n.y, z: n.z, h });
  }

  sample(face, i, j) {
    const key = (face * 1e7 + i) * 1e7 + j;
    let point = this.grid.get(key);
    if (point) return point;
    const field = this.field;
    const n = this.elevation(face, i, j);
    const h = n.h;
    const water = field.landform ? field.valleyAt(n) : field.drainage && field.hasLiquid ? channelAt(field, n) : null;
    const moisture = field.landMoisture(n);
    const cover = field.pal.forest
      ? field.treeCoverAt(n, h, field.landT(h), moisture, field.snowWeightAt(n, h), field.fullMaxFreq) : 0;
    const k = field.R / 2900;
    point = { h, moisture, cover, valley: water?.valley ?? 0, fan: water?.fan ?? 0,
      fold: field.nD.noise(n.x*k + 15, n.y*k - 6, n.z*k) };
    return remember(this.grid, 32768, key, point);
  }

  node(face, i, j) {
    const p = this.sample(face, i, j);
    if (p.dx !== undefined) return p;
    const west = this.sample(face, i-1, j).h, east = this.sample(face, i+1, j).h;
    const south = this.sample(face, i, j-1).h, north = this.sample(face, i, j+1).h;
    const unit = 1 / (stride * this.spacing);
    p.dx = (east - west) * 0.5 * unit;
    p.dy = (north - south) * 0.5 * unit;
    p.hollow = clamp((west + east + north + south - 4*p.h) * unit, -1, 1);
    return p;
  }

  bake({ face, x, y, mip }) {
    const field = this.field;
    const scale = mip ? RATIO : 1;
    const sum = new Float64Array(12);
    const data = new Uint8Array(ROW * SIDE * 4);
    const offsetX = x * PAGE * scale, offsetY = y * PAGE * scale;
    const span = PAGE * scale / stride + 3;
    const nodes = [];
    for (let j = -1; j < span-1; j++) for (let i = -1; i < span-1; i++) {
      nodes.push(this.node(face, offsetX / stride + i, offsetY / stride + j));
    }
    const living = field.type === 'lush' || field.type === 'ocean';
    const wet = field.hasLiquid && field.liquid !== 'lava';
    const weight = 1 / (scale * scale);
    for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) {
      sum.fill(0);
      for (let sy = 0; sy < scale; sy++) for (let sx = 0; sx < scale; sx++) {
        const px = (i-1)*scale + sx + 0.5, py = (j-1)*scale + sy + 0.5;
        const gx = Math.floor(px/stride), gy = Math.floor(py/stride);
        const u = px/stride - gx, v = py/stride - gy;
        const k = (gy+1)*span + gx+1;
        const a = nodes[k], b = nodes[k+1], c = nodes[k+span], d = nodes[k+span+1];
        const h = blend(a.h,b.h,c.h,d.h,u,v);
        const dx = blend(a.dx,b.dx,c.dx,d.dx,u,v);
        const dy = blend(a.dy,b.dy,c.dy,d.dy,u,v);
        const hollow = blend(a.hollow,b.hollow,c.hollow,d.hollow,u,v);
        const moist = blend(a.moisture,b.moisture,c.moisture,d.moisture,u,v);
        const trees = blend(a.cover,b.cover,c.cover,d.cover,u,v);
        const valley = blend(a.valley,b.valley,c.valley,d.valley,u,v);
        const fan = blend(a.fan,b.fan,c.fan,d.fan,u,v);
        const fold = blend(a.fold,b.fold,c.fold,d.fold,u,v);
        const n = direction(face, offsetX+px, offsetY+py, this.size, this.dir);
        const X = n.x*field.R, Y = n.y*field.R, Z = n.z*field.R;
        const grade = Math.sqrt(dx*dx + dy*dy);
        const steep = smoothstep(0.10, 0.48, grade - 0.25*hollow);
        // Tilted beds follow the geological province. Erosion opens clefts
        // through a bed instead of tinting every contour at the same height.
        const layer = h + X*0.095 - Y*0.068 + Z*0.051 + fold*210;
        const shear = field.nC.noise(X/350 + fold, Z/390, Y/270);
        const rib = field.nD.noise((X-Z)/430, layer/92 + 0.34*shear, (Y+Z)/510);
        const chips = field.nB.noise(X/64, Y/64, Z/64);
        const split = 1 - smoothstep(0.015, 0.22, Math.abs(shear + 0.18*chips));
        const cut = split * steep * (0.55 + 0.45*smoothstep(-0.2,0.2,hollow));
        const rock = smoothstep(0.09,0.44,grade - 0.3*hollow + 0.12*rib + 0.04*chips);
        const talus = smoothstep(0.015,0.30,hollow + 0.08*shear) * (1 - 0.64*steep);
        const silt = clamp(talus + 0.52*fan + 0.18*valley, 0, 1);
        const damp = wet ? smoothstep(-0.34,0.60,moist + 0.32*valley + 0.45*hollow + 0.12*dy) : 0;
        const grass = living ? (1-rock)*(1-trees)*damp : 0;
        const dry = (0.50 - damp + 0.46*shear + 0.22*chips) * (1-rock);
        const vein = rock*(0.39*rib + 0.15*chips + 0.15*fold - 0.24*cut);
        const albedo = 1 + vein + 0.11*shear + 0.07*chips + 0.08*silt - 0.07*valley;
        const tint = 0.13*fold*rock + (living ? 0.28 : 0.09)*dry + 0.11*silt;
        const relief = (0.08*rib - 0.16*cut + 0.044*chips) * steep / Math.max(grade, 0.08);
        const nx = dx*relief + chips*0.017, ny = dy*relief + shear*0.017;
        // Linear colour relative to the planet palette, rock fraction;
        // two first moments, raw second moment and roughness; independent
        // occlusion, sediment, grass and moisture fractions. Average before
        // quantising so all levels and bilinear filtering conserve energy.
        sum[0] += (albedo + tint) * 0.5;
        sum[1] += (albedo + 0.30*tint) * 0.5;
        sum[2] += (albedo - 0.51*tint) * 0.5;
        sum[3] += rock;
        sum[4] += 0.5 + nx*2;
        sum[5] += 0.5 + ny*2;
        sum[6] += (nx*nx + ny*ny + 0.0025*talus + 0.0016*rock)*16;
        sum[7] += 0.89 - 0.19*rock + 0.07*grass - 0.12*damp + 0.06*silt;
        sum[8] += 1 - 0.16*cut - 0.07*talus - 0.055*trees;
        sum[9] += silt;
        sum[10] += grass;
        sum[11] += damp;
      }
      for (let plane = 0; plane < PLANES; plane++) {
        const dst = (j*ROW + plane*SIDE + i)*4;
        for (let channel = 0; channel < 4; channel++) data[dst+channel] = byte(sum[plane*4+channel]*weight);
      }
    }
    if (mip) {
      const read = (u,v) => this.elevation(face,u,v);
      for (let j = 0; j < LIGHT_SIDE; j++) for (let i = 0; i < LIGHT_SIDE; i++) {
        bakeHorizon(read, offsetX/stride+i, offsetY/stride+j, field.R, data,
          (j*ROW+SIDE*PLANES+i)*4, LIGHT_SIDE*ROW*4);
      }
    }
    return data;
  }
}
