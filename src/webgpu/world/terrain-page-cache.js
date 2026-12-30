import { scriptBack, scriptLost } from '../../worker-loss.js';
import { DataTexture, LinearFilter, RGBAFormat, Vector4 } from 'three';
import { pageCount, RATIO, ROW, SIDE, PAGE, LIGHT_SIDE } from '../../terrain-material-pages.js';

// Table and physical pages share one allocation and one binding. Each
// (face,mip) gets a 16x16 torus. Absolute coordinates are tagged so an old
// page can never reappear after a warp. A second texel stores corner weights.
const columns = 16, capacity = columns * 10, header = 12;
const width = ROW * columns, height = header + capacity / columns * SIDE;
const indexOf = (face, mip, x, y) => (face * 2 + mip) * width + ((y & 15) * 16 + (x & 15)) * 2;
// The torus address already represents the low four bits of each axis.
// Pack the remaining two twelve-bit tags and physical slot into one load.
export function writePageTag(pixels, k, x, y, slot) {
  pixels[k] = x >> 4;
  pixels[k+1] = y >> 4;
  pixels[k+2] = (x >> 12) | ((y >> 8) & 240);
  pixels[k+3] = slot + 1;
}
const keyOf = (face, mip, x, y) => ((face * 2 + mip) * 65536 + y) * 65536 + x;
const project = [
  (x,y,z) => [x,-z,y], (x,y,z) => [-x,z,y],
  (x,y,z) => [y,x,-z], (x,y,z) => [-y,x,z],
  (x,y,z) => [z,x,y], (x,y,z) => [-z,-x,y],
];

export function requestedPages(eye, count, fine, lead) {
  const pages = [];
  for (let mip = 1; mip >= (fine ? 0 : 1); mip--) {
    const n = mip ? count / RATIO : count;
    const ring = [];
    for (let face = 0; face < 6; face++) {
      const [d, a, b] = project[face](eye.x, eye.y, eye.z);
      if (d <= 0) continue;
      const u = (0.5 + Math.atan(a/d) * 2/Math.PI) * n;
      const v = (0.5 + Math.atan(b/d) * 2/Math.PI) * n;
      // Keep exactly the current footprint. Within each mip, heat pages
      // along the projected track first, including across cube seams.
      let du = 0, dv = 0;
      if (lead) {
        const [l, s, t] = project[face](lead.x, lead.y, lead.z);
        if (l > 0) {
          du = (0.5 + Math.atan(s/l) * 2/Math.PI) * n - u;
          dv = (0.5 + Math.atan(t/l) * 2/Math.PI) * n - v;
          const weight = Math.min(1, 2 / Math.max(1, Math.hypot(du, dv)));
          du *= weight;
          dv *= weight;
        }
      }
      for (let y = Math.max(0, Math.floor(v)-5); y < Math.min(n, v+5); y++) {
        for (let x = Math.max(0, Math.floor(u)-5); x < Math.min(n, u+5); x++) {
          const dist = (x+.5-u)**2 + (y+.5-v)**2;
          if (dist > 23) continue;
          const ahead = (x+.5-u-du)**2 + (y+.5-v-dv)**2;
          ring.push({ face, mip, x, y, n, key: keyOf(face,mip,x,y), dist,
            priority: dist < 2 ? dist : Math.max(2, 0.3*dist + 0.7*Math.min(dist, ahead)) });
        }
      }
    }
    ring.sort((a,b) => a.dist - b.dist);
    const visible = ring.slice(0, 68);
    if (lead) visible.sort((a,b) => a.priority - b.priority);
    pages.push(...visible);
  }
  return pages;
}

export class TerrainPageCache {
  constructor(planet) {
    this.planet = planet;
    this.params = new Vector4();
    this.count = pageCount(planet.R);
    this.entries = new Map();
    this.queue = [];
    this.ready = [];
    this.anchor = null;
    this.uploads = 0;
    this.losses = 0;
  }

  start() {
    const url = new URL('../../terrain-material-worker.js', import.meta.url);
    url.search = new URL(import.meta.url).search;
    this.worker = new Worker(url, { type: 'module' });
    this.worker.onerror = e => {
      e.preventDefault();
      if (this.heard || !scriptLost(e)) return this.stop(true);
      this.stop();
      this.away = true;
      scriptBack(url, this.losses++).then(() => { this.away = false; }, () => { this.failed = true; });
    };
    this.worker.onmessageerror = () => this.stop(true);
    this.worker.onmessage = ({ data }) => {
      this.heard = true;
      if (!(data instanceof Uint8Array) || data.length !== ROW*SIDE*4) return this.stop(true);
      this.ready.push({ page: this.busy, data });
      this.busy = null;
      this.pump();
    };
    this.snapshot = this.planet.createGridSnapshot();
    this.map = new DataTexture(new Uint8Array(width*height*4), width, height, RGBAFormat);
    this.map.name = 'terrain.materialPages';
    this.map.magFilter = this.map.minFilter = LinearFilter;
    this.map.needsUpdate = true;
    this.params.set(this.count, this.planet.R*Math.PI/(2*this.count), 1/width, 1/height);
  }

  pump() {
    if (this.busy || this.ready.length >= 5 || !this.queue.length) return;
    this.busy = this.queue.shift();
    this.worker.postMessage({ page: this.busy, snapshot: this.snapshot });
    this.snapshot = null;
  }

  stop(failed = false) {
    this.failed ||= failed;
    this.worker?.terminate();
    this.worker = this.busy = this.anchor = this.snapshot = null;
    this.map?.dispose();
    this.map = null;
    this.entries.clear();
    this.ready.length = this.queue.length = 0;
    this.wanted = null;
    this.params.set(0,0,0,0);
  }

  update(eye, motion) {
    if (this.failed || this.away || typeof Worker === 'undefined') return;
    const alt = eye ? eye.length() - this.planet.R : Infinity;
    if (alt > this.planet.hAmp + 14800) {
      if (this.worker) this.stop();
      return;
    }
    if (!this.worker) {
      try { this.start(); } catch { this.stop(true); return; }
    }
    const fine = alt < this.planet.hAmp + 3000;
    if (!this.anchor || fine !== this.fine || eye.distanceToSquared(this.anchor) > (this.params.y * 0.21)**2) {
      this.anchor = eye.clone();
      this.fine = fine;
      const pages = requestedPages(eye, this.count, fine, motion?.speed > 12 ? motion.lead : null);
      this.wanted = new Set(pages.map(page => page.key));
      this.queue = pages.filter(p => !this.entries.has(p.key) && this.busy?.key !== p.key
        && !this.ready.some(entry => entry.page.key === p.key));
    }
    const now = performance.now(), rects = [];
    for (let i = 0; i < 3 && this.ready.length; i++) {
      const { page, data } = this.ready.shift();
      if (!this.wanted.has(page.key)) continue;
      let slot = this.entries.size;
      if (slot === capacity) {
        for (const [key, entry] of this.entries) if (!this.wanted.has(key)) {
          slot = entry.slot;
          this.entries.delete(key);
          break;
        }
      }
      const x = slot % columns * ROW, y = header + Math.floor(slot / columns) * SIDE;
      const dst = this.map.image.data;
      for (let j = 0; j < SIDE; j++) {
        dst.set(data.subarray(j*ROW*4,(j+1)*ROW*4), ((y+j)*width+x)*4);
      }
      rects.push({ x, y, width: ROW, height: SIDE });
      this.entries.set(page.key, { page, slot, born: now });
      this.uploads++;
    }
    this.pump();
    if (rects.length) this.fadeUntil = now + 380;
    if (!rects.length && !this.fadeUntil && this.lastWanted === this.wanted) return;
    if (now >= this.fadeUntil) this.fadeUntil = 0;
    const changed = this.lastWanted !== this.wanted || rects.length !== 0;
    this.lastWanted = this.wanted;
    const pixels = this.map.image.data;
    if (changed) pixels.fill(0, 0, width*header*4);
    // Shared corners interpolate confidence across page boundaries. A
    // missing neighbour falls back continuously to its resident parent.
    for (const key of this.wanted) {
      const entry = this.entries.get(key);
      if (!entry) continue;
      const { face, mip, x, y, n } = entry.page;
      const k = indexOf(face, mip, x, y)*4;
      if (changed) writePageTag(pixels,k,x,y,entry.slot);
      const corners = entry.corners ??= new Float64Array(4);
      for (let corner = 0; corner < 4; corner++) {
        if (changed) {
          const a = x + (corner & 1), b = y + (corner >> 1);
          let born = entry.born;
          for (let v = Math.max(0,b-1); v <= Math.min(n-1,b); v++) {
            for (let u = Math.max(0,a-1); u <= Math.min(n-1,a); u++) {
              const id = keyOf(face,mip,u,v);
              const neighbour = this.wanted.has(id) && this.entries.get(id);
              born = neighbour ? Math.max(born,neighbour.born) : Infinity;
            }
          }
          corners[corner] = born;
        }
        const age = Math.max(0,Math.min(1,(now-corners[corner])/360));
        pixels[k+4+corner] = Math.round(255*age*age*(3-2*age));
      }
    }
    rects.push({ x: 0, y: 0, width: 512, height: header });
    this.map.needsUpdate = true;
    this.map.userData.uploadRegions = { version: this.map.version, rects };
  }
}

export const PAGE_WGSL = /* wgsl */`
struct BedSample {
  pigment: vec4f,
  moment: vec4f,
  cover: vec4f,
  weight: f32,
  variance: f32,
  light: vec3f,
}

// Transform the sun with the Jacobian of the angular chart. Interpolate
// the horizon and the opposite lit wall between neighbouring octants.
fn ridgeLight(ray: vec2f, l: vec4f, r: vec4f) -> vec3f {
  let u = abs(ray);
  let ew = select(vec2f(r.x,l.x),vec2f(l.x,r.x),ray.x>0.0);
  let ns = select(vec2f(r.z,l.z),vec2f(l.z,r.z),ray.y>0.0);
  let ne = select(vec2f(r.y,l.y),vec2f(l.y,r.y),ray.y>0.0);
  let nw = select(vec2f(r.w,l.w),vec2f(l.w,r.w),ray.y>0.0);
  let h = mix(select(ew,ns,u.y>u.x), select(nw,ne,ray.x*ray.y>0.0),
    min(u.x,u.y)/max(0.00001,max(u.x,u.y)));
  return vec3f(h,0.125*(dot(l,l)+dot(r,r)));
}

fn sampleBed(chart: vec2f, face: i32, mip: i32, ray: vec2f) -> BedSample {
  var bed: BedSample;
  let n = U.uBed.x / select(1.0, ${RATIO}.0, mip == 1);
  let page = clamp(chart*n, vec2f(0.0), vec2f(n-0.0001));
  let cell = min(vec2i(page), vec2i(i32(n)-1));
  let frac = page - vec2f(cell);
  let addr = vec2i(2*((cell.x & 15) + 16*(cell.y & 15)), face*2 + mip);
  let tag = vec4i(round(textureLoad(uBeds, addr, 0)*255.0));
  let slot = tag.w - 1;
  if (slot < 0 || any(cell / 16 != tag.xy + vec2i(tag.z & 15, tag.z / 16)*256)) { return bed; }
  let coverage = textureLoad(uBeds, addr+vec2i(1,0), 0);
  let ramp = mix(coverage.xy, coverage.zw, frac.y);
  bed.weight = mix(ramp.x, ramp.y, frac.x);
  let start = vec2f(f32(slot % ${columns})*${ROW}.0, ${header}.0 + f32(slot / ${columns})*${SIDE}.0);
  if (mip == 1) {
    let light = start + vec2f(${3*SIDE}.5,0.5) + frac * ${LIGHT_SIDE-1}.0;
    let l = textureSampleLevel(uBeds,uBedsSampler,light*U.uBed.zw,0.0);
    let r = textureSampleLevel(uBeds,uBedsSampler,(light+vec2f(0,${LIGHT_SIDE}.0))*U.uBed.zw,0.0);
    bed.light = ridgeLight(ray,l,r);
  }
  let pos = start + 1.0 + frac * ${PAGE}.0;
  bed.pigment = textureSampleLevel(uBeds,uBedsSampler,pos*U.uBed.zw,0.0);
  bed.moment = textureSampleLevel(uBeds,uBedsSampler,(pos+vec2f(${SIDE}.0,0))*U.uBed.zw,0.0);
  bed.cover = textureSampleLevel(uBeds,uBedsSampler,(pos+vec2f(${2*SIDE}.0,0))*U.uBed.zw,0.0);
  return bed;
}

fn terrainBed(n: vec3f, distance: f32, footprint: f32) -> BedSample {
  let a = abs(n);
  var face = 0;
  var uv: vec2f;
  var d: vec3f;
  let sun = U.uCanopySun;
  if (a.x >= max(a.y,a.z)) {
    face = select(1,0,n.x >= 0.0);
    uv = vec2f(-sign(n.x)*n.z,n.y)/a.x;
    d = sun.zyx * vec3f(-sign(n.x),1,sign(n.x));
  } else if (a.y >= a.z) {
    face = select(3,2,n.y >= 0.0);
    uv = vec2f(n.x,-sign(n.y)*n.z)/a.y;
    d = sun.xzy * vec3f(1,-sign(n.y),sign(n.y));
  } else {
    face = select(5,4,n.z >= 0.0);
    uv = vec2f(sign(n.z)*n.x,n.y)/a.z;
    d = sun * vec3f(sign(n.z),1,sign(n.z));
  }
  let chart = atan(uv) * 0.63661977237 + 0.5;
  var bed = sampleBed(chart, face, 1, (d.xy-d.z*uv)/(1.0+uv*uv));
  let fineK = 1.0 - smoothstep(0.95, 2.85, max(distance,footprint*80.0)/U.uBed.y);
  if (fineK > 0.001) {
    let fine = sampleBed(chart, face, 0, vec2f(0.0));
    let alpha = fine.weight * fineK;
    bed.pigment = mix(bed.pigment,fine.pigment,alpha);
    bed.moment = mix(bed.moment,fine.moment,alpha);
    bed.cover = mix(bed.cover,fine.cover,alpha);
  }
  // Orient the two gradient components in the selected cube chart.
  let t = (bed.moment.rg - 0.5)*0.5;
  bed.variance = max(0.0,bed.moment.b/16.0 - dot(t,t));
  var g = vec3f(t,0.0);
  if (face < 2) { g = vec3f(0,t.y,-sign(n.x)*t.x); }
  else if (face < 4) { g = vec3f(t.x,0,-sign(n.y)*t.y); }
  else { g.x *= sign(n.z); }
  bed.moment = vec4f(g - n*dot(g,n), bed.moment.a);
  return bed;
}
`;
