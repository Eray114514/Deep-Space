// The moss within a few strides of the eye, each shoot of it drawn as a thing: on the
// feet of trees, on stones and on logs that have lain long enough. Where there is
// moss is the business of whatever it grows on (moss-shoots-wgsl.js asks the same rule
// as its colour goes by). Here is only what there is to grow on, and which patches
// of that one can see.
import * as THREE from 'three';
import { fieldFootprints } from '../../vegetation/plant-footprints.js';
import { BED_RUN, BED_WORDS, barkLight, mossShown, treeMoss } from '../../vegetation/moss-beds.js';
import { askSkin } from '../../vegetation/skin.js';
import { groveAt } from '../../vegetation/grove.js';
import { vegetationDisturbance } from '../../vegetation/disturbance.js';
import { TREE_LOD } from '../../vegetation/tree-lod.js';
import { rockCountry } from '../../rock-cover.js';
import { unpackGround } from '../../rock-lanes.js';
import { weatherFilm } from '../../weather/precipitation.js';
import { skinCube } from './materials/bark-skin-wgsl.js';
import { mossShootMaterial, shootMesh } from './materials/moss-shoot-wgsl.js';
import { CUBE_WORDS, MOSS_CHART, MOSS_HOST, MOSS_HOSTS, MOSS_SHOWN, mossShare } from './moss-shoots-wgsl.js';

const PLACES = 10000;                        // to a square metre of skin
const REACH = 8, AHEAD = 13, REBASE = 60;    // metres: how far they are drawn, how early their beds are strewn
// (a tree grew a quarter of a metre into the soil: of its bark only what is over that)
const TRUNK = 4.2, MOST = 320000, MOST_TREE = 560000;   // metres up a tree; places in one bed
const POOL = 40 << 20, LATER = 240;          // bytes, for the beds of all worlds; frames until one that had no room is tried again
// The meshes from near to far: strips, rows of each, how much wider for being fewer, leaves cut into them; to how many metres
export const SHOOTS = [[19, 7, 1, true, 0.6], [15, 3, 1.5, false, 1.3], [9, 2, 2.4, false, 2.8], [5, 1, 4.2, false, REACH * 1.2]];

const kits = new WeakMap();
function kitOf(device) {
  let kit = kits.get(device); if (kit) return kit;
  kits.set(device, kit = { device, beds: new Map(), later: new Map(), free: [[CUBE_WORDS, POOL / 4 - CUBE_WORDS]], stamp: 0 }); const module = device.createShaderModule({ label: 'moss shown', code: MOSS_SHOWN });
  module.getCompilationInfo().then((info) => { for (const m of info.messages) if (m.type === 'error') console.error(`moss shown ${m.lineNum}:${m.linePos} ${m.message}`); });
  device.createComputePipelineAsync({ label: 'moss shown', layout: 'auto', compute: { module, entryPoint: 'main' } }).then((pipeline) => { kit.show = pipeline; }, (error) => console.error('moss shown:', error.message));
  kit.pool = device.createBuffer({ label: 'beds of moss', size: POOL, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  device.queue.writeBuffer(kit.pool, 0, skinCube().image.data); return kit;
}

// So many words in a row of the pool, the first that are free
function claim(kit, words) {
  const { free } = kit, k = free.findIndex(([, n]) => n >= words); if (k < 0) return -1;
  const [at, n] = free[k]; if (n === words) free.splice(k, 1); else free[k] = [at + words, n - words]; return at;
}
function release(kit, at, words) {
  const { free } = kit; let k = free.findIndex(([a]) => a > at); if (k < 0) k = free.length; free.splice(k, 0, [at, words]);
  if (free[k + 1] && at + words === free[k + 1][0]) { free[k][1] += free[k + 1][1]; free.splice(k + 1, 1); }
  if (k && free[k - 1][0] + free[k - 1][1] === at) { free[k - 1][1] += free[k][1]; free.splice(k, 1); }
}

// A bed into the pool, for what stands so far away. The one that was looked at longest ago gives
// way to it, then what stands further off. Nothing if there is no room: it is asked for again later.
function layBed(kit, { words, patches }, device, away) {
  const bed = { patches, used: kit.stamp, away, at: 0, size: words.length + 3 * patches.length }; if (!bed.size) return bed; const { beds } = kit;
  let at; while ((at = claim(kit, bed.size)) < 0) {
    let old = null; for (const [k, b] of beds) if (b.used < kit.stamp && b.size && (!old || b.used < old[1].used)) old = [k, b];
    if (!old) for (const [k, b] of beds) if (b.size && b.away > Math.max(away + 1, old?.[1].away ?? 0)) old = [k, b];
    if (!old) return null; beds.delete(old[0]); kit.later.set(old[0], kit.stamp + LATER); release(kit, old[1].at, old[1].size);
  }
  bed.at = at; const middles = new Float32Array(3 * patches.length); patches.forEach((p, k) => middles.set([p.x, p.y, p.z], 3 * k));
  device.queue.writeBuffer(kit.pool, 4 * at, words); device.queue.writeBuffer(kit.pool, 4 * (at + words.length), middles); bed.middles = at + words.length; return bed;
}

const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _at = new THREE.Vector3(), _q = new THREE.Quaternion(), _moss = new THREE.Vector4();
const _n = new THREE.Vector3(), CLIMB = [0, 0]; const step = (scale) => 2 ** (Math.round(Math.log2(scale) * 2) / 2);

export class MossShoots {
  static suits(planet) { return Boolean(planet?.flora && planet.floraPal && !planet.airless); }

  /** amount: how many of its places have a shoot, 0 to 1 */
  constructor(planet, amount = 1) {
    this.planet = planet; this.hosts = []; this.extra = []; this.origin = null; this.amount = amount;
    this.places = new Float32Array(4 * (MOSS_CHART + MOSS_HOSTS * MOSS_HOST)); this.runs = new Uint32Array(4 * 1024);
    // what vegetation-visibility.js asks of one who shows plants
    this.cut = 0; this.full = 0.95; this.power = 1.6; this.fade = 0.6 * REACH; this.end = REACH; this.spans = SHOOTS.map(() => ({ first: 0, runs: 0, trees: 0 }));
    this.field = { planet, radius: REACH, origin: new THREE.Vector3(), revision: 0, contactReach: 0 };
    this.chart = { uOrigin: { value: new THREE.Vector3() }, uCamL: { value: new THREE.Vector3() }, uBarkSky: { value: new THREE.Vector4() }, uBarkGround: { value: new THREE.Vector3() } }; const material = this.material = mossShootMaterial(this.chart);
    this.meshes = SHOOTS.map(([strips, rows, wide, teeth, to], tier) => {
      const mesh = new THREE.InstancedMesh(shootMesh(strips, rows, wide, teeth), material, 1); mesh.name = 'moss:' + tier; mesh.visible = mesh.frustumCulled = mesh.castShadow = false; mesh.receiveShadow = true;
      Object.assign(mesh.userData, { vegetationKind: 'stone', distant: this, treePick: tier, stageScale: [tier ? SHOOTS[tier - 1][4] : -1, to, 0, 0] }); planet.group.add(mesh); return mesh;
    });
  }

  open() {
    if (this.device) return Boolean(this.kit.show);
    const { device } = this.planet.terrainMaterial?.userData.wgslWorld?.ground ?? this; if (!device && !this.lent) return false;
    this.device = device ?? this.lent; this.kit = kitOf(this.device); this.pool = this.kit.pool;
    this.placed = this.device.createBuffer({ label: 'what moss grows on', size: this.places.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    return false;
  }

  hide() { mossShown.value = 0; for (const mesh of this.meshes) mesh.visible = false; }

  /** eye: from the middle of the planet; rocks: those near by (rock-field.js) */
  update(eye, alt, rocks) {
    if (alt > 20 || !(this.amount > 0) || !this.open()) { this.hide(); return; }
    if (!this.origin || this.origin.distanceTo(eye) > REBASE) { this.origin = eye.clone(); this.field.revision++; this.field.origin.copy(eye); }
    this.chart.uOrigin.value.copy(this.origin); this.chart.uCamL.value.copy(eye).sub(this.origin);
    this.chart.uBarkSky.value.set(...barkLight.sky, barkLight.share); this.chart.uBarkGround.value.set(...barkLight.ground);
    this.look(eye, rocks); this.strew(); this.write();
    fieldFootprints(this.field); let some = false; for (const host of this.hosts) some ||= Boolean(host.bed?.patches);
    for (const mesh of this.meshes) { mesh.position.copy(this.origin); mesh.count = 1; mesh.visible = some; }
    mossShown.value = some ? Math.min(0.4 + 0.6 * this.amount, mossShown.value + 0.05) : 0;
  }

  // What there is about the eye that moss can hold on to, the nearest first
  look(eye, rocks) {
    const { hosts, planet } = this, found = []; const grove = groveAt(planet);
    for (const t of grove?.trees ?? []) {
      const geometry = t.entry?.geometries?.near; if (!geometry || !(t.radius > 0.05) || t.entry.canes) continue;     // (nothing takes hold on a waxed cane)
      const away = t.root.distanceTo(eye) - 3 * t.radius - 0.5; if (away < AHEAD + 2) found.push({ away, tree: t, geometry });
    }
    for (const rock of rocks) { if (rock.asset.flat) continue; const geometry = rock.asset.geometries?.[0], away = rock.root.distanceTo(eye) - rock.reach; if (geometry && away < AHEAD) found.push({ away, rock, geometry }); }
    for (const own of this.extra) found.push({ away: own.root.distanceTo(eye) - 1, ...own });
    found.sort((a, b) => a.away - b.away); hosts.length = 0;
    for (const host of found) { if (hosts.length === MOSS_HOSTS) break; if (this.stand(host, eye)) hosts.push(host); }
  }

  // Where one of them stands: its three axes, metres to a unit of its mesh, and its root
  stand(host) {
    const { tree: t, rock: r } = host;
    if (t) {
      const { up } = t; _x.set(Math.abs(up.y) > 0.93 ? 1 : 0, Math.abs(up.y) > 0.93 ? 0 : 1, 0).cross(up).normalize().applyAxisAngle(up, -t.yaw); _z.crossVectors(_x, up); _y.copy(up); _at.copy(t.root); host.scale = [t.width, t.height, t.width];
      host.climb = CLIMB; if (t.slope) {
        const [[a, b], [c, d], [e, f]] = t.slope, n = _n.set(c * f - e * d, e * b - a * f, a * d - c * b), level = n.dot(up), most = (v) => Math.min(TREE_LOD.climb, Math.max(-TREE_LOD.climb, v)); host.climb = [most(-n.dot(_x) / level), most(-n.dot(_z) / level)];
      }
      // (one that was struck goes with its stem)
      const pose = t.id && vegetationDisturbance.trees.poseOf(t.id); if (pose?.a) {
        const { q, p0, origin } = pose.a; _q.fromArray(q); _at.add(_moss.set(...p0, 0)); const o = new THREE.Vector3(...origin).applyQuaternion(_q); _at.sub(o); for (const v of [_x, _y, _z]) v.applyQuaternion(_q); host.climb = CLIMB;
      }
      host.damp = 1; host.wood = true; host.size = (t.entry?.trunkRadius ?? 0.3) * t.width;
    } else {
      const bare = (1 - Math.floor(r.cover / 4096) / 63) * rockCountry.uLife.value, moss = Math.floor(r.cover / 64) % 64 / 63 * bare; host.scanned = r.asset.moss ? bare : 0; if (moss < 0.12 && host.scanned < 0.3) return false;
      const s = r.renderScale ?? 1; _x.set(1, 0, 0).applyQuaternion(r.quaternion); _y.set(0, 1, 0).applyQuaternion(r.quaternion); _z.set(0, 0, 1).applyQuaternion(r.quaternion);
      _at.copy(r.root).addScaledVector(r.up, r.renderLift ?? 0); host.scale = [r.scale * s, r.tall * s, r.scale * s]; host.damp = moss; host.wood = false;
    }
    host.axes = [_x.toArray(), _y.toArray(), _z.toArray()]; host.root = _at.clone();
    const baked = host.baked = host.scale.map(step); host.key = `${host.geometry.uuid}/${baked}`; host.long = host.scale.map((v, k) => v / baked[k]); return true;
  }

  // The beds that are wanted and not there yet, two at a time
  strew() {
    const { kit, hosts } = this, { beds } = kit, jobs = kit.jobs ??= new Set(); kit.stamp++;
    for (const host of hosts) { const bed = beds.get(host.key); host.bed = bed; if (bed) { bed.away = bed.used === kit.stamp ? Math.min(bed.away, host.away) : host.away; bed.used = kit.stamp; } }
    this.job = jobs.size > 0; if (jobs.size > 1) return; const host = hosts.find(({ bed, key }) => !bed && !jobs.has(key) && !(kit.later.get(key) > kit.stamp)); if (!host) return;
    const { key, geometry, wood, baked, rock, away } = host; jobs.add(key); this.job = true;
    askSkin(geometry, 'bed', { scale: baked, per: PLACES, most: wood ? MOST_TREE : MOST, from: wood ? 0.18 : -0.4, to: wood ? TRUNK + 0.25 : 3.6, wood, picture: rock?.asset.moss ?? null, mean: rock?.asset.mean?.toArray() }).then((bed) => { jobs.delete(key); const laid = layBed(kit, bed, kit.device, away); if (laid) { beds.set(key, laid); kit.later.delete(key); } else kit.later.set(key, kit.stamp + LATER); });
  }

  write() {
    const { places, origin, planet } = this, moss = treeMoss(planet, _moss), rock = rockCountry.uMoss.value, own = 0.2126 * moss.x + 0.7152 * moss.y + 0.0722 * moss.z;
    // (olive, as barkSkin has it)
    const olive = [moss.x * 0.4 + 0.6 * own * 0.92, moss.y * 0.4 + 0.6 * own * 1.08, moss.z * 0.4 + 0.6 * own * 0.38];
    places.set([0, Math.sign(origin.y) || 1, 0, weatherFilm.uFilm.value.x, 0, 0, 0, moss.w], 0);
    this.hosts.forEach((host, k) => {
      const o = 4 * (MOSS_CHART + k * MOSS_HOST), { axes: [x, y, z], long, root, tree: t, rock: r } = host; for (let i = 0; i < 3; i++) { places[o + i] = x[i] * long[0]; places[o + 4 + i] = y[i] * long[1]; places[o + 8 + i] = z[i] * long[2]; }
      places[o + 3] = t ? 0 : 1; places[o + 7] = 0.25; places[o + 11] = t ? t.variation : 0; places[o + 12] = root.x - origin.x; places[o + 13] = root.y - origin.y; places[o + 14] = root.z - origin.z; places[o + 15] = 1;
      const tone = t ? olive : [rock.r, rock.g, rock.b]; places.set([...tone, host.damp], o + 16);
      if (t) places.set([...host.climb, t.entry?.foot ?? 0, 0], o + 20);
      else { const [depth, sx, sz] = unpackGround(r.bed), tall = r.asset.about.size[1] * host.scale[1], { soil } = r, share = (v) => (v / 255) ** 2; const { tint, shade } = r, { color } = r.asset.material; places.set([tint.r * shade * color.r, tint.g * shade * color.g, tint.b * shade * color.b, host.scanned], o + 28);
        places.set([share(Math.floor(soil / 65536)), share(Math.floor(soil / 256) % 256), share(soil % 256), tall, depth * tall, sx, sz, 0], o + 20); }
    });
    this.device.queue.writeBuffer(this.placed, 0, places, 0, 4 * (MOSS_CHART + this.hosts.length * MOSS_HOST));
  }

  // The runs of places of each mesh that a camera may see
  gather(clip, wide, origin, eye) {
    const { spans, hosts } = this, lists = this.lists ??= spans.map(() => []); let count = 0; for (const list of lists) list.length = 0; spans.forEach((span) => { span.trees = 0; });
    const rule = { full: this.full, power: this.power, fade: this.fade, end: this.end };
    for (let h = 0; h < hosts.length; h++) {
      const { bed, axes: [X, Y, Z], long, root } = hosts[h]; if (!bed?.patches.length || hosts[h].away > REACH) continue; const s = Math.max(...long), rx = root.x - origin[0], ry = root.y - origin[1], rz = root.z - origin[2];
      for (let k = 0; k < bed.patches.length; k++) {
        const p = bed.patches[k], a = p.x * long[0], b = p.y * long[1], c = p.z * long[2], x = rx + X[0] * a + Y[0] * b + Z[0] * c, y = ry + X[1] * a + Y[1] * b + Z[1] * c, z = rz + X[2] * a + Y[2] * b + Z[2] * c, r = p.r * s + 0.1;
        const dx = eye[0] - x, dy = eye[1] - y, dz = eye[2] - z, away = Math.hypot(dx, dy, dz), near = Math.max(0, away - r); if (near >= REACH) continue;
        const cw = clip[3] * x + clip[7] * y + clip[11] * z + clip[15] + wide[3] * r; if (Math.abs(clip[0] * x + clip[4] * y + clip[8] * z + clip[12]) > cw + wide[0] * r || Math.abs(clip[1] * x + clip[5] * y + clip[9] * z + clip[13]) > cw + wide[1] * r) continue;
        // (a patch that is turned away, all of it)
        if (p.wide > 0.3 && away > 2 * r) { const f = ((X[0] * p.nx + Y[0] * p.ny + Z[0] * p.nz) * dx + (X[1] * p.nx + Y[1] * p.ny + Z[1] * p.nz) * dy + (X[2] * p.nx + Y[2] * p.ny + Z[2] * p.nz) * dz) / away; if (f < -Math.sqrt(1 - p.wide * p.wide) - 0.30) continue; }
        const many = Math.min(p.count, Math.ceil(p.count * mossShare(near, rule) * this.amount)); if (!many) continue;
        for (let tier = 0; tier < spans.length; tier++) {
          if (near >= 1.1 * SHOOTS[tier][4] || (tier && away + r < 0.9 * SHOOTS[tier - 1][4])) continue; spans[tier].trees += many;
          for (let at = 0, chunk = 0; at < many; at += BED_RUN, chunk++) lists[tier].push(bed.at + BED_WORDS * (p.first + at), (Math.min(BED_RUN, many - at) | (chunk << 9) | (Math.min(65535, Math.round(p.count / this.amount)) << 16)) >>> 0, h, bed.middles + 3 * k);
        }
      }
    }
    for (let tier = 0; tier < spans.length; tier++) {
      const span = spans[tier], list = lists[tier]; span.first = count; span.runs = list.length / 4;
      if (4 * count + list.length > this.runs.length) { const more = new Uint32Array(2 * (4 * count + list.length)); more.set(this.runs); this.runs = more; }
      this.runs.set(list, 4 * count); count += span.runs;
    }
    if (count) {
      if (!this.listed || this.listed.size < this.runs.byteLength) { this.listed?.destroy(); this.listed = this.device.createBuffer({ label: 'moss in view', size: this.runs.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST }); }
      this.device.queue.writeBuffer(this.listed, 0, this.runs, 0, 4 * count);
    }
    return spans;
  }

  dispose() {
    mossShown.value = 0;
    for (const mesh of this.meshes) { mesh.removeFromParent(); mesh.geometry.dispose(); mesh.dispose(); }
    this.material.dispose(); this.placed?.destroy(); this.listed?.destroy(); this.placed = this.listed = this.device = this.job = null; this.hosts.length = 0;
  }
}
