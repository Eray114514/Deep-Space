// A 128 m window on the same planet-fixed tangent grid as ScrubContact.
// Four R8 quadrants: displaced turf, moss, wear, and canopy optical depth.
// The places grow independently of the current sun, camera and draw LOD.
import * as THREE from 'three';
import { hollow } from './woodland-pattern.js';
import { vegetationDisturbance } from './disturbance.js';
import { UPROOT } from './tree-strikes.js';
import { isConifer } from './tree-country.js';

export const SIDE = 256, WIDTH = SIDE * 2, START = WIDTH * WIDTH * 2;
export const forestFields = new WeakMap();
const step = 0.5, area = SIDE * SIDE;
const clamp = x => Math.max(0, Math.min(1, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const temp = new THREE.Vector3(), right = new THREE.Vector3();
const point = new THREE.Vector3(), radial = new THREE.Vector3();

export function groveAt(planet) {
  return planet?.terrainMaterial?.userData?.wgslWorld?.scrub?.grove;
}

// Scans and their contact shadows share the same plant height.
const bed = new Float32Array(4);
export function undergrowth(grove, p, id) {
  if (!grove) return 1;
  const [mat, moss, wear, shade] = grove.sample(p, bed);
  const fern = id.endsWith('_fern') || id === 'xanadu';
  const bloom = id === 'field_poppy' || id === 'white_windflower' || id === 'hill_lupin' || id === 'rosebay';
  const shelter = fern ? 0.56*moss + 0.16*shade : bloom ? 0.18 - 0.56*shade : -0.22*shade;
  const sparse = 1 - 0.78*mat + shelter;
  return Math.max(.03, sparse * (1 - smooth(.15,.91,wear)));
}

// Stand-sized openings in the leaf mat. A whole stand can retain the
// original grass cover. Disturbance, stones and occupied soil still win.
export function grassStand(x,y,z,seed) {
  const phase = seed & 255;
  return smooth(-.18,.34,
    .56*Math.sin(.033*x+.017*y-.015*z+phase) +
    .38*Math.sin(.008*x-.043*y+.029*z+phase*1.73) +
    .22*Math.sin(.069*y-.027*z+.033*x+phase*.57));
}

// Intersect the actual trunk columns with the local ground plane. Use
// the same handed basis as plantTransform, including its yaw convention.
function rootContacts(t, planet) {
  const rings = t.entry.collar;
  if (!rings?.length) return [];
  const up = t.up, hit = { normal:up.clone() };
  const radius = planet.lod?.renderedRadiusAt(radial.copy(t.root).normalize(),hit);
  const base = radius != null ? radial.multiplyScalar(radius) : t.root.clone().addScaledVector(up,.25);
  const normal = hit.normal.dot(up) > .5 ? hit.normal : up;
  const axis = new THREE.Vector3(Math.abs(up.y) > .93 ? 1 : 0,Math.abs(up.y) > .93 ? 0 : 1,0);
  axis.cross(up).normalize().applyAxisAngle(up,-t.yaw);
  const side = new THREE.Vector3().crossVectors(axis,up);
  const contacts = [], last = new THREE.Vector3(), q = new THREE.Vector3();
  const span = Math.min(.32,.11+t.radius*.27);
  for (let i=0; i<rings[0].length; i++) {
    let prev = 0;
    for (const ring of rings) {
      const [x,y,z] = ring[i];
      q.copy(t.root).addScaledVector(axis,x*t.width).addScaledVector(up,y*t.height).addScaledVector(side,z*t.width);
      const h = temp.copy(q).sub(base).dot(normal)/normal.dot(up);
      if (h >= 0 && prev < 0) {
        const p = last.clone().lerp(q,-prev/(h-prev));
        contacts.push({ p,up,span,height:0,column:i });
      }
      if (h > .015 && h < .65 && (x*x+z*z)*t.width*t.width > (t.radius*1.1)**2) {
        contacts.push({ p:q.clone().addScaledVector(up,-h),up,span,height:Math.min(.46,h) });
      }
      if (h >= .65) break;
      last.copy(q);
      prev = h;
    }
  }
  return contacts;
}

export class Grove {
  constructor() {
    this.planes = Array.from({ length: 6 }, () => new Float32Array(area));
    this.trees = [];
    this.original = [];
    this.boxes = [];
    this.prints = [];
    this.u = new THREE.Vector3();
    this.v = new THREE.Vector3();
    this.version = 0;
    this.tiles = new Map();
    this.samples = new Map();
  }

  // u/v are local pixels per metre. Integer lattice centres are half a pixel in.
  x(p) { return p.dot(this.u) - this.left; }
  y(p) { return p.dot(this.v) - this.top; }

  sample(p, out) {
    const x = this.x(p), y = this.y(p);
    if (!(x >= 0 && y >= 0 && x < 255 && y < 255)) return out.fill(0);
    const i = (x | 0) + (y | 0) * SIDE, a = x % 1, b = y % 1;
    const edge = smooth(0, 27, Math.min(x, y, 255 - x, 255 - y));
    for (let k = 0; k < 4; k++) {
      const f = this.planes[k];
      out[k] = ((f[i] * (1-a) + f[i+1] * a) * (1-b) + (f[i+SIDE] * (1-a) + f[i+SIDE+1] * a) * b) * edge;
    }
    return out;
  }

  occupied(p) {
    for (const b of this.boxes) {
      temp.copy(p).sub(b.centre);
      if (Math.abs(temp.dot(b.x)) < b.hw+.4 && Math.abs(temp.dot(b.z)) < b.hd+.4) return true;
    }
    return false;
  }

  intersectsTrunk(rock) {
    const size = rock.asset.about.size;
    const axis = size[0] > size[2] ? 0 : 2;
    const half = .46 * size[axis] * rock.scale;
    const width = Math.min(.51,.32 * size[2-axis] * rock.scale);
    right.set(0,0,0).setComponent(axis,1).applyQuaternion(rock.quaternion);
    for (const t of this.original) {
      if (t.root.distanceToSquared(rock.root) > (half+2)**2) continue;
      temp.copy(t.root).sub(rock.root);
      temp.addScaledVector(right,-Math.min(half,Math.max(-half,temp.dot(right))));
      temp.addScaledVector(t.up,-temp.dot(t.up));
      if (temp.lengthSq() < (width + t.radius)**2) return true;
    }
    return false;
  }

  conifer(p) {
    const x = Math.round(this.x(p)), y = Math.round(this.y(p));
    return this.planes[5][x+y*SIDE] || 0;
  }

  stamp(layer, x, y, radius, value, add = false) {
    const a = this.planes[layer], r = radius / step, w = 1 / (r * r);
    const lo = Math.max(0, Math.ceil(x-r)), hi = Math.min(255, x+r);
    for (let j = Math.max(0, Math.ceil(y-r)); j <= Math.min(255, y+r); j++) {
      const v = 1 - (y-j)*(y-j)*w;
      for (let i = lo; i <= hi; i++) {
        const d = v - (x-i)*(x-i)*w;
        if (d <= 0) continue;
        const k = i + j * SIDE, f = value * d * d;
        a[k] = add ? a[k] + f : Math.max(a[k], f);
      }
    }
  }

  // Follow the walls in their own frame. Traffic thins the threshold and
  // scuffs the approaches. Leave the sheltered backs to moss and leaf drift.
  yards(boxes) {
    const entries = [];
    for (const box of boxes) {
      const x = this.x(box.centre), y = this.y(box.centre);
      const r = (box.hw + box.hd + 4) / step;
      if (x + r < 0 || y + r < 0 || x-r > 255 || y-r > 255) continue;
      const ex = box.x.dot(this.u) * step, ey = box.x.dot(this.v) * step;
      const nx = box.z.dot(this.u) * step, ny = box.z.dot(this.v) * step;
      const span = Math.min(1.7, box.hw * 0.65);
      // The service apron fans out to the sides at the walkable lip.
      for (let side=-1; side<=1; side+=2) {
        for (let t=-box.hd; t<=box.hd; t+=.5) {
          this.stamp(1,x+(side*ex*box.hw+nx*t)/step,y+(side*ey*box.hw+ny*t)/step,1.22,.7);
        }
      }
      for (let v = -box.hw; v <= box.hw; v += 0.42) {
        this.stamp(1, x + (v * ex - box.hd * nx) / step, y + (v * ey - box.hd * ny) / step, 1.65, 0.91);
        this.stamp(2, x + (v * ex + box.hd * nx) / step, y + (v * ey + box.hd * ny) / step, 1.1, 0.6);
      }
      if (span < 0.38) continue;
      const px = x + nx * box.hd / step, py = y + ny * box.hd / step;
      for (let s = 0; s < 3.2; s += step) {
        this.stamp(2, px + nx*s/step, py + ny*s/step, span + 0.83, 1.2 - s * 0.14);
      }
      entries.push([px + nx*4, py + ny*4]);
    }
    // Link neighbouring aprons only when nothing crosses the segment.
    for (let i = 0; i < entries.length; i++) {
      const [x, y] = entries[i];
      let best = 46, to;
      for (let j = 0; j < i; j++) {
        const d = Math.hypot(entries[j][0]-x, entries[j][1]-y);
        if (d < best && d > 5) { best = d; to = entries[j]; }
      }
      if (!to) continue;
      const dx = (to[0]-x)/best, dy = (to[1]-y)/best;
      if (boxes.some(b => {
        const a = this.x(b.centre)-x, c = this.y(b.centre)-y, t = dx*a + dy*c;
        return t > 0 && t < best && Math.abs(a*dy - c*dx) < 2*Math.hypot(b.hw, b.hd);
      })) continue;
      for (let t = 0; t <= best; t++) {
        const bow = Math.sin(t / best * Math.PI) * 2;
        this.stamp(2, x + dx*t - dy*bow, y + dy*t + dx*bow, 1.42, 0.82);
      }
    }
  }

  // Only the planet-fixed terms can be prepared ahead. Trees, rocks,
  // trails and damage still come from the live scene at publication.
  prefetch(chart, planet, camera, deadline) {
    const left = Math.round(camera.dot(chart.u)*128)*16 - 127.5;
    const top = Math.round(camera.dot(chart.v)*128)*16 - 127.5;
    if (left === this.left && top === this.top && this.prepared) return;
    this.u.copy(chart.u).multiplyScalar(2048);
    this.v.copy(chart.v).multiplyScalar(2048);
    this.left = left;
    this.top = top;
    // Bound unfinished work even when flying sideways across many windows.
    if (this.samples.size > 2*17*17) this.samples.clear();
    if (this.tiles.size > 2*16*16) this.tiles.clear();
    this.prepared = this.prepareTiles(planet, camera, deadline);
  }

  prepareTiles(planet, camera, deadline = Infinity) {
    // Sample terrain on a 4 m grid. Interpolate wet hollows and ridges,
    // don't ask the full height field for every blade. The finer waves live
    // in planet space so returning from orbit recovers the same patches.
    // Cache the climate and five noise bands in 4 m tiles. The chart
    // moves in integer tiles, so a walk usually computes just one new strip.
    if (this.readyPlanet === planet && this.readyX === this.left && this.readyY === this.top) return true;
    this.readyPlanet = null;
    const grid = 17, climate = this.climate ??= new Float32Array(grid*grid*3);
    const samples = new Map();
    const n = radial.crossVectors(this.v, this.u).normalize();
    if (n.dot(camera) < 0) n.negate();
    const u = this.u, v = this.v, x0 = this.left * 0.25, y0 = this.top * 0.25;
    const origin = temp.copy(n).multiplyScalar(planet.R).addScaledVector(u,x0).addScaledVector(v,y0);
    for (let j = 0; j < grid; j++) for (let i = 0; i < grid; i++) {
      const key = (this.top+j*16)*65536+this.left+i*16;
      let sample = this.samples.get(key);
      if (!sample) {
        const q = point.copy(origin).addScaledVector(u,i*4).addScaledVector(v,j*4).normalize();
        const h = planet.height(q, planet.fullMaxFreq), m = planet.landMoisture(q);
        sample = [
          planet.woodlandCover(q,planet.landT(h),m,planet.fullMaxFreq),
          Math.max(smooth(0.1,0.64,m),1-smooth(1,6,h-planet.seaLevel)),
          h,
        ];
        if (deadline !== Infinity) {
          this.samples.set(key, sample);
          if (performance.now() >= deadline) return false;
        }
      }
      samples.set(key,sample);
      climate.set(sample,3*(j*grid+i));
    }
    this.samples = samples;
    const salt = planet.intSeed & 255;
    const kept = new Map();
    for (let y = 0; y < SIDE; y += 16) for (let x = 0; x < SIDE; x += 16) {
      const key = (this.top+y)*65536+this.left+x;
      let tile = this.tiles.get(key);
      if (!tile) {
        tile = new Float32Array(16*16*9);
        for (let j=y; j<y+16; j++) for (let i=x; i<x+16; i++) {
          const a = i%16/16, b = j%16/16, z = 3*((j>>4)*grid+(i>>4)), next = z+3*grid;
          const wood = (climate[z]*(1-a)+climate[z+3]*a)*(1-b)+(climate[next]*(1-a)+climate[next+3]*a)*b;
          const dx = (climate[z+5]-climate[z+2])*(1-b)+(climate[next+5]-climate[next+2])*b;
          const dy = (climate[next+2]-climate[z+2])*(1-a)+(climate[next+5]-climate[z+5])*a;
          const wet = clamp((climate[z+1]*(1-a)+climate[z+4]*a)*(1-b)+(climate[next+1]*(1-a)+climate[next+4]*a)*b - dy*0.08);
          const X = origin.x+(u.x*i+v.x*j)*0.25, Y = origin.y+(u.y*i+v.y*j)*0.25, Z = origin.z+(u.z*i+v.z*j)*0.25;
          const broad = Math.sin(X*.19 - Y*.34 + Z*.27 + salt);
          const narrow = Math.sin(X*.69 + Y*.37 - Z*.4 + 0.84*broad);
          const fine = Math.sin(Z*1.52 - X*.72 + Y*1.41);
          const breaks = Math.sin(Y*.092 + Z*.082 - X*.12);
          const patch = clamp(0.50 + broad*.24 + narrow*.21 + fine*.09 + breaks*.19);
          const base = 9*((j-y)*16+(i-x));
          tile[base] = wood;
          tile[base+1] = wet;
          tile[base+2] = patch;
          tile[base+3] = broad;
          tile[base+4] = fine;
          tile[base+5] = breaks;
          tile[base+6] = hollow(X,Y,Z,salt, broad, narrow);
          tile[base+7] = Math.abs(dx)+Math.abs(dy);
          tile[base+8] = grassStand(X,Y,Z,salt);
        }
        if (deadline !== Infinity) {
          this.tiles.set(key, tile);
          if (performance.now() >= deadline) return false;
        }
      }
      kept.set(key,tile);
    }
    this.tiles = kept;
    this.readyX = this.left;
    this.readyY = this.top;
    this.readyPlanet = planet;
    return true;
  }

  paint(chart, field, forest, stones, camera) {
    const start = performance.now();
    const planet = field.planet;
    this.u.copy(chart.u).multiplyScalar(2048);
    this.v.copy(chart.v).multiplyScalar(2048);
    this.left = chart.x * 2048 - 127.5;
    this.top = chart.y * 2048 - 127.5;
    this.planet = planet;
    const [bare, moss, trail, roof, gap] = this.planes;
    for (const plane of this.planes) plane.fill(0);
    const entries = planet.flora?.trees?.entries;
    const trees = forest?.planet === planet && entries && forest.field?.cells.length
      ? forest.field.nearby(camera, 106, 1, forest.density) : [];
    this.trees = [];
    // Natural logs predate fresh landings. An uprooted tree should not
    // cause an old log to emerge abruptly where its trunk used to be.
    this.original = trees;
    for (const t of trees) {
      const sp = entries[t.species];
      if (!sp) continue;
      const h = sp.height * t.height, r = sp.trunkRadius * t.width;
      t.radius = r;
      const x = this.x(t.root), y = this.y(t.root);
      if (vegetationDisturbance.trees.poseOf(t.id)?.kind === UPROOT) {
        // where its plate of roots came up the ground is raw earth
        this.stamp(0, x, y, 0.9 + r * 4.6, 1.7);
        continue;
      }
      t.entry = sp;
      this.trees.push(t);
      const evergreen = isConifer(sp.kind);
      const reach = Math.min(11.5, sp.width * t.width * 0.54);
      const k = smooth(2, 19, h);
      this.stamp(3, x, y, reach + 2.5, 0.35 + k*0.68, true);
      const grass = grassStand(t.root.x,t.root.y,t.root.z,planet.intSeed);
      this.stamp(0, x, y, .78+r*2.83-grass*(.35+.73*r), 1.48);
      t.contacts = r > .105 && t.root.distanceToSquared(camera) < 30**2 ? rootContacts(t,planet) : null;
      for (const c of t.contacts || []) if (!c.height) {
        this.stamp(0, this.x(c.p), this.y(c.p), .38+c.span, 1.21);
        this.stamp(1, this.x(c.p), this.y(c.p), .53+c.span, .5);
      }
      if (evergreen) {
        this.stamp(1,x,y,.68+r*2.15,.88);
        this.stamp(1, x, y, reach+1, 0.9*(1-grass));
        this.stamp(5, x, y, reach+2, 1);
      }
      this.stamp(1, x + Math.cos(t.yaw)*1.4, y + Math.sin(t.yaw)*1.4, 1.4+r, 0.48*(1-grass));
    }
    this.stones = [];
    this.logs = [];
    for (const rock of stones || []) {
      const role = rock.asset?.role;
      const x = this.x(rock.root), y = this.y(rock.root);
      if (x < -32 || x > 288 || y < -32 || y > 288) continue;
      if (role === 'log' || role === 'snag' || role === 'stump') {
        this.logs.push(rock);
        const size = rock.asset.about.size;
        const along = size[0] > size[2] ? 0 : 2;
        right.set(0,0,0).setComponent(along,1).applyQuaternion(rock.quaternion);
        const half = size[along] * rock.scale * 0.47;
        const a = right.dot(this.u), b = right.dot(this.v);
        if (role === 'log') this.stamp(4, x+a*half, y+b*half, 3.8+half, 0.74);
        for (let i = -half; i <= half; i += 0.36) {
          this.stamp(0, x+a*i, y+b*i, 1.05, 1.38);
          this.stamp(1, x+a*i+0.7, y+b*i, 1.65, 0.6);
        }
      } else {
        this.stones.push(rock);
        this.stamp(0, x, y, Math.min(12,rock.contactRadius)*1.2+0.64, 1.34);
        this.stamp(1, x, y, Math.min(15,rock.contactRadius)*1.4+1.3, 0.84);
      }
    }
    this.boxes = [...(field.camp || []), ...(field.site || [])].filter(b =>
      b.centre.distanceToSquared(camera) < (116+b.hw+b.hd)**2);
    this.yards(this.boxes);
    // Human sole marks belong to the walkable pavilion threshold only.
    // The eroded natural trails elsewhere never get boot prints.
    this.prints = [];
    for (const b of field.camp || []) {
      if (!b.entrance || !this.boxes.includes(b)) continue;
      // The open face of the pavilion points toward the landing pad.
      // Follow the gap in the barriers. Lose the tread progressively
      // beyond the gate and stop at any intervening trunk or equipment.
      for (let d=1.5; d<14; d+=.36) {
        const bow = (.45*Math.sin(d*.45) - .17*Math.sin(d*1.14))*smooth(2,7,d);
        const p = b.centre.clone().addScaledVector(b.z,b.hd+d).addScaledVector(b.x,bow);
        if (this.occupied(p) || this.trees.some(t => t.root.distanceToSquared(p) < (t.radius+.68)**2)
            || this.stones.some(s => s.root.distanceToSquared(p) < (s.contactRadius+.38)**2)) break;
        const weight = 1-smooth(5.3,14,d);
        this.stamp(2,this.x(p),this.y(p),1.25+.32*Math.cos(d*.8),weight*(1.17+.12*Math.sin(d*2.7)));
      }
      for (let i=0; i<6; i++) {
        const side = i%2 ? 1 : -1;
        const p = b.centre.clone().addScaledVector(b.z,b.hd+.49+i*.627)
          .addScaledVector(b.x,side*.126 + Math.sin(i*1.52)*.079);
        if (!this.occupied(p)) this.prints.push({p,
          axis:b.z.clone().addScaledVector(b.x,side*.117).normalize(),strength:1-i*.11});
      }
    }
    this.prepareTiles(planet, camera);
    const data = chart.map.image.data;
    for (let y = 0; y < SIDE; y += 16) for (let x = 0; x < SIDE; x += 16) {
      const tile = this.tiles.get((this.top+y)*65536+this.left+x);
      // A new tree or rock usually changes only a few of these pixels.
      // Compare all five live inputs exactly, even when the chart shifts.
      const warm = !!tile.paint;
      const paint = tile.paint ??= new Float32Array(16 * 16 * 10);
      for (let j=y; j<y+16; j++) for (let i=x; i<x+16; i++) {
        const k = j*SIDE+i, row = j*WIDTH+i+START;
        const at = (j-y)*16+(i-x), base = 9*at, p = 10*at;
        if (warm && paint[p] === bare[k] && paint[p+1] === moss[k] && paint[p+2] === trail[k]
            && paint[p+3] === roof[k] && paint[p+4] === gap[k]) {
          bare[k] = paint[p+5]; moss[k] = paint[p+6]; trail[k] = paint[p+7]; roof[k] = paint[p+8];
          data[row] = Math.round(bare[k]*255);
          data[row+SIDE] = Math.round(moss[k]*255);
          data[row+WIDTH*SIDE] = paint[p+9] & 255;
          data[row+WIDTH*SIDE+SIDE] = paint[p+9] >> 8;
          continue;
        }
        paint[p] = bare[k]; paint[p+1] = moss[k]; paint[p+2] = trail[k];
        paint[p+3] = roof[k]; paint[p+4] = gap[k];
        const wood = tile[base], wet = tile[base+1], patch = tile[base+2];
        const broad = tile[base+3], fine = tile[base+4], breaks = tile[base+5];
        const contour = tile[base+6], grade = tile[base+7];
        const foot = clamp(bare[k]);
        const shade = clamp((roof[k]*0.89 + wood*0.22) * (1-gap[k]));
        const grass = tile[base+8];
        const mat = (1-grass)*smooth(.39,.94,shade*.37 + patch*.75 + wood*.13 - .18);
        // A broken contour bends away from roots and boulders and fades
        // before steep ground. No built paths outside actual site footprints.
        const way = (1-smooth(0.018,0.135,Math.abs(contour+foot*.29))) * smooth(.18,.67,wood)
          * smooth(-.24,.42,breaks) * (1-smooth(.9,3.8,grade)) * (1-foot);
        // Converging branch at a hollow. A trail disappears across dry spurs.
        const fork = (1-smooth(.012,.095,Math.abs(contour + .46*breaks - .11 + .16*broad)))
          * smooth(.53,.87,wet)*smooth(-.24,.47,breaks)*smooth(.31,.67,wood)
          * (1-smooth(.89,3.8,grade))*(1-foot);
        const wear = clamp(Math.max(Math.max(way,fork*.81)*(1-grass),trail[k])*(1+0.16*fine));
        trail[k] = wear;
        moss[k] = clamp(Math.max(moss[k], mat*smooth(.42,.89,wet*.53+shade*.24+.24-.25*broad)))*(1-wear);
        bare[k] = Math.max(foot,mat,wear);
        roof[k] = shade;
        data[row] = Math.round(bare[k]*255);
        data[row+SIDE] = Math.round(moss[k]*255);
        data[row+WIDTH*SIDE] = Math.round(wear*255);
        data[row+WIDTH*SIDE+SIDE] = Math.round(shade*255);
        paint[p+5] = bare[k]; paint[p+6] = moss[k]; paint[p+7] = trail[k]; paint[p+8] = roof[k];
        // These two bytes were rounded before storing the float32 planes.
        paint[p+9] = data[row+WIDTH*SIDE] | (data[row+WIDTH*SIDE+SIDE] << 8);
      }
    }
    this.version++;
    this.elapsed = performance.now() - start;
  }
}
