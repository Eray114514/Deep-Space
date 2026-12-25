import * as THREE from 'three';

const SIZE = 512;

function roster(entries) {
  // Retain the actual differences between species and growth stages. Normalise
  // against the planet's own foliage so tint doesn't set the exposure.
  const greens = entries.map(e => e.crown?.color?.[1] ?? 0.1);
  const mean = greens.reduce((a,b) => a+b,0)/entries.length;
  return entries.map(({kind,stages,variants,width,height},i) => ({
    kind, stages, variants, width, height,
    tone: THREE.MathUtils.clamp(0.5+(greens[i]/Math.max(mean,0.001)-1)*0.6,0,1),
  }));
}

export class CanopyAtlas {
  constructor(spawn = url => new Worker(url,{type:'module'})) {
    this.spawn = spawn;
    this.u = new THREE.Vector4();
    this.v = new THREE.Vector4();
    this.range = new THREE.Vector4(0,0,0,0);
    this.standing = 0;
    this.beyond = 0;   // how far off the trees stand that the card has sown (GpuFarFlora)
    this.fails = this.rest = 0;
  }

  clear() {
    this.worker?.terminate();
    this.worker = this.pending = null;
    if (this.desc?.stands === this) this.desc.stands = null;
    this.desc = this.centre = this.basis = null;
    this.map?.dispose();
    this.map = null;
    this.range.set(0,0,0,0);
    this.next = this.standing = this.beyond = 0;
  }

  update(f,density,now = performance.now()) {
    const p = f.planet, desc = p?.terrainMaterial?.userData.wgslWorld;
    const entries = p?.flora?.trees?.entries;
    if (this.desc && this.desc !== desc) this.clear();
    if (!desc || !entries?.length || (p.type !== 'lush' && p.type !== 'ocean') || this.failed) return;
    if (this.centre && this.centre.distanceToSquared(f.ground) > (f.radius*1.6)**2) this.clear();
    this.range.x = this.map ? Math.min(1,(now-this.started)/600) : 0;
    // Ground is the floor of a wood only where its trees stand by now, and its
    // canopy elsewhere: on a fast way down it would lie black and bare till then.
    desc.woods = this;
    this.standing = Math.min(f.standing,this.standing+4*Math.min(100,now-(this.seen ?? now)));
    this.seen = now;
    if (this.pending || now < this.rest || f.initial || !f.cells.length || !f.publishedAnchor || this.next > now) return;
    if (f.publishedAnchor.distanceToSquared(f.ground) > (f.radius*0.55)**2) return;
    if (this.centre && this.centre.distanceToSquared(f.publishedAnchor) < 510**2 &&
        this.camp === f.camp && this.site === f.site && density === this.density) return;
    if (!this.worker) {
      this.desc = desc;
      // A thread that broke down is let go, and another tried after a while: the woods
      // of every other place are not to stay without their canopy for it.
      const fail = (event) => {
        event?.preventDefault?.();
        if (!this.fails) console.warn('canopy: begun again after', event?.message ?? 'a failure');
        this.rest = this.seen + 1000 * 2 ** Math.min(6,++this.fails);
        this.clear();
      };
      try {
        const url = new URL('./canopy-worker.js',import.meta.url);
        url.search = new URL(import.meta.url).search;
        const worker = this.worker = this.spawn(url);
        worker.onmessage = ({ data }) => {
          if (worker === this.worker) this.publish(data);
        };
        worker.onerror = worker.onmessageerror = fail;
      } catch { this.clear(); this.failed = true; return; }
    }
    const centre = f.publishedAnchor.clone();
    const pitch = Math.ceil(2*(f.radius+560)/SIZE);
    // Keep axes and texel centres fixed across cell publications. Rounding a
    // new camera-relative chart each frame makes stationary groves crawl.
    if (!this.basis || this.basis.centre.distanceToSquared(centre) > 16000**2) {
      const up = centre.clone().normalize();
      const east = new THREE.Vector3(0,1,0);
      if (Math.abs(up.y) > 0.95) east.set(1,0,0);
      east.cross(up).normalize().divideScalar(pitch);
      this.basis = { centre, east, north: new THREE.Vector3().crossVectors(up,east) };
    }
    function axis(dir) {
      const shift = SIZE/2 - Math.round(dir.dot(centre));
      return {
        uv: new THREE.Vector4(dir.x,dir.y,dir.z,shift).divideScalar(SIZE),
        grid: [dir.x,dir.y,dir.z,dir.dot(f.origin)+shift],
      };
    }
    const u = axis(this.basis.east), v = axis(this.basis.north);
    this.pending = { centre,u,v,pitch,reach:f.radius,camp:f.camp,site:f.site,density,field:f };
    this.next = now + (f.velocity.lengthSq() > 350**2 ? 1100 : 550);
    // Copy raw words, including NaN bit patterns in the two grove masks.
    const cells = new Float32Array(f.data.buffer.slice(f.data.byteOffset,f.data.byteOffset+f.data.byteLength));
    this.worker.postMessage({ cells, entries:roster(entries), density, size:SIZE, pitch,
      u:u.grid, v:v.grid, boxes:f.boxData, count:f.boxCount },[cells.buffer]);
  }

  publish({ pixels, planted, stray }) {
    this.fails = 0;
    if (stray && !this.stray) console.warn('canopy: a tree that is on no list', JSON.stringify(this.stray = stray));
    const { centre,u,v,pitch,reach,camp,site,density,field } = this.pending;
    this.pending = null;
    if (centre.distanceToSquared(field.ground) > reach**2 || field.camp !== camp || field.site !== site) {
      this.next = 0;
      return;
    }
    if (!this.map) {
      this.map = new THREE.DataTexture(pixels,SIZE,SIZE);
      this.map.minFilter = this.map.magFilter = THREE.LinearFilter;
      this.map.name = 'forest stand moments';
      this.started = performance.now();
    } else this.map.image.data = pixels;
    this.map.needsUpdate = true;
    this.u.copy(u.uv);
    this.v.copy(v.uv);
    this.range.set(this.range.x,reach,1/(pitch*SIZE),pitch);
    Object.assign(this,{ centre,camp,site,density,planted });
    this.desc.stands = this;
  }
}
