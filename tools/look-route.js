// Fly a fixed route frame by frame and report where the picture jumps.
//
// Used by tools/planet-look.js (`route` in a live job). Every frame moves the
// eye by the same small step, so what changes between two frames changes evenly
// as well; a block of the picture that suddenly changes far more than it did in
// the frames around it is something being swapped: a level of detail, a cloud
// model, an atmosphere, a texture arriving.
//
// Writes into <out>/<name>/: slits.png (three columns of the picture against
// time: a jump is a vertical break), sheet.jpg (the route at a glance),
// jump-*.jpg (the frames before and after the worst ones) and report.json; and
// pop-*.jpg, full size, where something stood that was not there a frame before
// (look-pops.js), with how much of the far country stands up from the ground.
import { mkdir, writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { byDistance, findPops, installPops } from './look-pops.js';

const W = 160, H = 90, BLOCKS_X = 16, BLOCKS_Y = 9;

/** Installs LOOK.route in the page; needs LOOK from planet-look.js. */
export async function installRoute(page) {
  await installPops(page);
  await page.evaluate(({ W, H }) => {
    const L = window.LOOK, V = L.V;
    // keys: [{ at, body?, dir, alt, pitch, heading }] with `at` from 0 to 1.
    // alt is metres above the ground (or the sea), taken in log; heading is
    // degrees from the way the route runs; pitch is radians above the horizon.
    // Or `to`: straight from body `body` to body `to`, from `alt[0]` metres
    // over the one to `alt[1]` over the other, looking ahead or, `back`, behind;
    // `aside` sets out that many degrees round the first body.
    // `speed`: metres a second along the ground by the clock, not by the frame,
    // so that what has to load has the time a player gives it.
    // `clock`: the sun and the clouds move on as they do in the game.
    L.route = async ({ body = 0, to = null, alt: ends = [2000, 2e6], back = false, aside = 0, keys = null, frames = 900, sun = null, settle = 90, speed = 0, clock = false }) => {
      const { nav, renderer } = NMS._internals, p = L.planets()[body];
      const small = new OffscreenCanvas(W, H), sc = small.getContext('2d', { willReadFrequently: true });
      const mid = new OffscreenCanvas(640, 360), mc = mid.getContext('2d');
      sc.globalCompositeOperation = mc.globalCompositeOperation = 'copy';   // (an empty picture replaces the last one, and is seen to be empty)
      const dirs = (keys || []).map((k) => new V(...k.dir).normalize());
      const ease = (t) => t * t * (3 - 2 * t), mix = (a, b, t) => a + (b - a) * t;
      const where = (s) => {
        let i = 0; while (i < keys.length - 2 && s > keys[i + 1].at) i++;
        const a = keys[i], b = keys[i + 1], t = Math.min(1, Math.max(0, (s - a.at) / (b.at - a.at)));
        const angle = dirs[i].angleTo(dirs[i + 1]), d = angle < 1e-9 ? dirs[i].clone()
          : dirs[i].clone().multiplyScalar(Math.sin((1 - t) * angle)).addScaledVector(dirs[i + 1], Math.sin(t * angle)).normalize();
        return { d, alt: Math.exp(mix(Math.log(a.alt), Math.log(b.alt), t)), pitch: mix(a.pitch, b.pitch, ease(t)), heading: mix(a.heading || 0, b.heading || 0, ease(t)), ahead: dirs[i + 1], from: dirs[i] };
      };
      let base = null;
      const place = (s) => {
        const w = where(s), up = w.d, top = L.top(p, up); base = base == null ? top : base + (top - base) * Math.min(1, 0.02 + 40 / w.alt);
        const run = w.ahead.clone().sub(w.from); if (run.lengthSq() < 1e-16) run.set(-up.z, 0.001, up.x);
        const along = run.addScaledVector(up, -run.dot(up)).normalize().applyAxisAngle(up, w.heading * Math.PI / 180);
        const f = along.multiplyScalar(Math.cos(w.pitch)).addScaledVector(up, Math.sin(w.pitch)).normalize();
        const height = p.R + Math.max(base, top - w.alt * 0.6) + w.alt, q = (v) => p.localOffsetToWorld(v, new V());
        const eye = q(up.clone().multiplyScalar(height)), fw = q(f).normalize(), upw = q(up.clone()).normalize();
        const x = fw.clone().cross(upw).normalize(), y = x.clone().cross(fw), m = new NMS._THREE.Matrix4().makeBasis(x, y, fw.clone().negate());
        nav.pos.copy(p.posUniv).add(eye); nav.vel.set(0, 0, 0); nav.quat.setFromRotationMatrix(m);
        return w.alt;
      };
      const between = to == null ? null : (() => {
        const q = L.planets()[to], line = q.posUniv.clone().sub(p.posUniv), span = line.length(), dir = line.clone().divideScalar(span), side = new V(0, 1, 0).cross(dir).normalize();
        const a = aside * Math.PI / 180, out = dir.clone().multiplyScalar(Math.cos(a)).addScaledVector(side, Math.sin(a)).normalize(), gap = span - p.R - q.R, half = Math.log(gap / 2);
        const from = p.posUniv.clone().addScaledVector(out, p.R + L.top(p, L.local(p, out)));
        return (s) => {
          const u = s < .5 ? Math.exp(mix(Math.log(ends[0]), half, s * 2)) : gap - Math.exp(mix(half, Math.log(ends[1]), s * 2 - 1)), t = u / gap;
          const goal = q.posUniv.clone().addScaledVector(dir, -q.R); nav.pos.copy(from).addScaledVector(out, ends[0] * (1 - t)).lerp(goal, t);
          const look = (back ? p : q).posUniv.clone().sub(nav.pos).normalize(), x = look.clone().cross(new V(0, 1, 0)).normalize(), y = x.clone().cross(look);
          nav.vel.set(0, 0, 0); nav.quat.setFromRotationMatrix(new NMS._THREE.Matrix4().makeBasis(x, y, look.negate())); return s < .5 ? u : gap - u;
        };
      })();
      const step = between || place, first = between ? null : where(0);
      if (between) { step(0); const { x, y, z } = nav.pos, q = L.planets()[to].posUniv; NMS.setPosition(x, y, z, q.x, q.y, q.z); } else NMS.teleport(body, (first.alt + L.top(p, first.d)) / p.R, { dir: first.d.toArray(), horizon: true, pitch: first.pitch });
      if (sun != null) NMS.setLocalSunAltitude(body, sun);
      NMS.setTimeFrozen(!clock); NMS.shipVisible(false);
      let shown = { eye: nav.pos.clone(), quat: nav.quat.clone(), up: new V(0, 1, 0) };
      const own = window.requestAnimationFrame, raf = own.bind(window), thumbs = [], alts = [], times = [], shots = [];
      let n = -settle, last = performance.now(), took = 0, end, s = 0, over = false; const long = speed && keys ? dirs.slice(1).reduce((sum, d, i) => sum + d.angleTo(dirs[i]) * p.R, 0) : 0; L.watch.begin(); const done = new Promise((r) => { end = r; });
      // the game asks for its next frame through this, so its picture is still on the canvas when `after` runs
      const after = () => {
        if (over) return;
        if (n >= 0 && n < frames) {
          // (one copy for all that is made of it: a second look at the canvas may find it empty)
          const shot = new OffscreenCanvas(renderer.domElement.width, renderer.domElement.height); shot.getContext('2d').drawImage(renderer.domElement, 0, 0);
          mc.drawImage(shot, 0, 0, 640, 360); sc.drawImage(mid, 0, 0, W, H);
          const seen = sc.getImageData(0, 0, W, H).data; if (!seen.some((v, i) => (i & 3) < 3 && v > 0)) return;   // no picture was handed over this time
          thumbs.push(seen); 
          const now = performance.now(); took = now - last; times.push(+took.toFixed(1)); last = now;
          L.watch.frame(shot, shown.eye, shown.quat, shown.up); shots.push(shot.convertToBlob({ type: 'image/jpeg', quality: .86 }));
        }
        n++;
        if (n >= frames || s > 1) { over = true; end(); return; }
        const alt = step(long ? Math.min(1, s) : Math.max(0, n) / (frames - 1)); if (n >= 0) { alts.push(alt); if (long) s += speed * Math.min(0.1, took / 1000) / long; } else last = performance.now();
        const up = nav.pos.clone().sub((between && s >= .5 ? L.planets()[to] : p).posUniv).normalize(); shown = { eye: nav.pos.clone(), quat: nav.quat.clone(), up };
      };
      let mark = 0;
      window.requestAnimationFrame = (cb) => raf((t) => { cb(t); if (NMS.frame() !== mark) { mark = NMS.frame(); after(); } });
      await done; window.requestAnimationFrame = own;
      const text = async (blob) => { const b = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
      L.taken = await Promise.all(shots.map(async (s) => text(await s)));
      const all = new Uint8Array(thumbs.length * W * H * 3), pops = await L.watch.end();
      L.pops = await text(new Blob(pops.frames)); L.popSize = [pops.w, pops.h, pops.frames.length];
      thumbs.forEach((t, k) => { for (let i = 0, o = k * W * H * 3; i < W * H; i++) { all[o++] = t[i * 4]; all[o++] = t[i * 4 + 1]; all[o++] = t[i * 4 + 2]; } });
      L.thumbs = await text(new Blob([all]));
      return { alts: alts.slice(0, thumbs.length), times };
    };
  }, { W, H });
}

/** Blocks of the picture that changed far more in one frame than around it. */
export function findJumps(data, frames, { factor = 3, least = 4 } = {}) {
  const size = W * H * 3, bw = W / BLOCKS_X, bh = H / BLOCKS_Y, blocks = BLOCKS_X * BLOCKS_Y, change = Array.from({ length: frames }, () => new Float32Array(blocks));
  for (let k = 1; k < frames; k++) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 3, a = k * size + o, b = a - size;
    change[k][Math.floor(y / bh) * BLOCKS_X + Math.floor(x / bw)] += (Math.abs(data[a] - data[b]) + Math.abs(data[a + 1] - data[b + 1]) + Math.abs(data[a + 2] - data[b + 2])) / (3 * bw * bh);
  }
  const jumps = [];
  for (let k = 2; k < frames - 1; k++) {
    let weight = 0, worst = { over: 0 };
    for (let b = 0; b < blocks; b++) {
      const near = []; for (let j = Math.max(1, k - 6); j <= Math.min(frames - 1, k + 6); j++) if (j !== k) near.push(change[j][b]);
      near.sort((p, q) => p - q); const usual = near[near.length >> 1], over = change[k][b] - usual;
      if (over > least && over > factor * (usual + 1.2)) { weight += over; if (over > worst.over) worst = { over: +over.toFixed(1), x: b % BLOCKS_X, y: Math.floor(b / BLOCKS_X) }; }
    }
    if (weight) jumps.push({ frame: k, weight: +weight.toFixed(1), worst });
  }
  return jumps.sort((a, b) => b.weight - a.weight);
}

/** Flies `route` and writes what it finds to `<out>/<name>`. */
export async function flyRoute(page, name, route, out) {
  const dir = `${out}/${name}`; await mkdir(dir, { recursive: true });
  const { alts, times } = await page.evaluate((r) => window.LOOK.route(r), route), frames = times.length;
  const data = Buffer.from(await page.evaluate(() => window.LOOK.thumbs), 'base64'), size = W * H * 3;
  const shots = []; for (let i = 0; i < frames; i += 60) shots.push(...await page.evaluate(([a, b]) => window.LOOK.taken.slice(a, b), [i, i + 60]));
  const [pw, ph, pn] = await page.evaluate(() => window.LOOK.popSize), raw = Buffer.from(await page.evaluate(() => window.LOOK.pops), 'base64'), words = new Uint32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length)), per = words.length / pn;
  const watched = Array.from({ length: pn }, (_, k) => words.subarray(k * per, (k + 1) * per)), pops = findPops(watched, pw, ph), far = byDistance(watched);
  await page.evaluate(() => { window.LOOK.taken = window.LOOK.thumbs = window.LOOK.pops = null; });
  const jumps = findJumps(data, frames), label = (k) => { const a = alts[k]; return `${k}  ${a > 1e4 ? (a / 1000).toFixed(0) + ' km' : a.toFixed(0) + ' m'}`; };
  // three columns of the picture, one pixel wide each, side by side in time
  const slits = Buffer.alloc(frames * H * 3 * 3);
  for (let s = 0; s < 3; s++) for (let k = 0; k < frames; k++) for (let y = 0; y < H; y++) {
    const from = k * size + (y * W + Math.round(W * (.25 + .25 * s))) * 3, to = ((s * H + y) * frames + k) * 3; data.copy(slits, to, from, from + 3);
  }
  // `keep: [first, last]` of a route: those frames as they were shown
  if (route.keep) await Promise.all(shots.slice(route.keep[0], route.keep[1] + 1).map((shot, i) => writeFile(`${dir}/frame-${String(route.keep[0] + i).padStart(3, '0')}.jpg`, Buffer.from(shot, 'base64'))));
  await sharp(slits, { raw: { width: frames, height: H * 3, channels: 3 } }).resize(Math.min(2000, frames * 2), H * 9, { kernel: 'nearest', fit: 'fill' }).png().toFile(`${dir}/slits.png`);
  const text = (t, w) => Buffer.from(`<svg width="${w}" height="22"><rect width="${w}" height="22" fill="black" opacity=".6"/><text x="6" y="16" font-size="14" font-family="monospace" fill="white">${t}</text></svg>`);
  const tile = async (list, cols, w, h, file) => {
    const parts = await Promise.all(list.map(async (k, i) => ({ input: await sharp(Buffer.from(shots[k], 'base64')).resize(w, h).composite([{ input: text(label(k), 170), left: 0, top: 0 }]).toBuffer(), left: (i % cols) * (w + 3), top: Math.floor(i / cols) * (h + 3) })));
    await sharp({ create: { width: cols * (w + 3) - 3, height: Math.ceil(list.length / cols) * (h + 3) - 3, channels: 3, background: '#000' } }).composite(parts).jpeg({ quality: 88 }).toFile(`${dir}/${file}`);
  };
  await tile(Array.from({ length: 24 }, (_, i) => Math.round(i * (frames - 1) / 23)), 6, 400, 225, 'sheet.jpg');
  const apart = []; for (const j of jumps) if (apart.length < 10 && !apart.some((a) => Math.abs(a.frame - j.frame) < 4)) apart.push(j);
  await Promise.all(apart.map((j, i) => tile([j.frame - 2, j.frame - 1, j.frame, Math.min(frames - 1, j.frame + 1)], 2, 640, 360, `jump-${String(i + 1).padStart(2, '0')}.jpg`)));
  const worst = []; for (const q of pops) if (worst.length < 8 && !worst.some((a) => Math.abs(a.frame - q.frame) < 6)) worst.push(q);
  await Promise.all(worst.map(async (q, i) => {
    const cw = 480, ch = 300, left = Math.round(Math.min(pw - cw, Math.max(0, q.worst.x - cw / 2))), top = Math.round(Math.min(ph - ch, Math.max(0, q.worst.y - ch / 2)));
    const cut = await Promise.all([q.frame - 1, q.frame].map((k) => sharp(Buffer.from(shots[k], 'base64')).extract({ left, top, width: cw, height: ch }).resize(cw * 2, ch * 2, { kernel: 'nearest' }).composite([{ input: text(label(k), 170), left: 0, top: 0 }]).toBuffer()));
    await sharp({ create: { width: cw * 4 + 4, height: ch * 2, channels: 3, background: '#000' } }).composite([{ input: cut[0], left: 0, top: 0 }, { input: cut[1], left: cw * 2 + 4, top: 0 }]).jpeg({ quality: 90 }).toFile(`${dir}/pop-${String(i + 1).padStart(2, '0')}.jpg`);
  }));
  const slow = times.filter((t) => t > 100).length, mean = times.reduce((a, b) => a + b, 0) / frames;
  await writeFile(`${dir}/report.json`, JSON.stringify({ route, far, pops: pops.slice(0, 80).map((q) => ({ ...q, alt: Math.round(alts[q.frame]) })), jumps: jumps.slice(0, 60).map((j) => ({ ...j, alt: Math.round(alts[j.frame]) })), times, alts: alts.map((a) => Math.round(a)) }));
  console.log('route', name, frames, 'frames', mean.toFixed(0), 'ms each,', slow, 'over 100 ms,', jumps.length, 'jumps:', apart.map((j) => `${label(j.frame)} (${j.weight})`).join(', '));
  console.log('  appeared:', pops.reduce((a, q) => a + q.pixels, 0), 'pixels in', pops.length, 'frames:', worst.slice(0, 6).map((q) => `${label(q.frame)} (${q.pixels})`).join(', '));
  console.log('  by distance:', far.filter((b) => b.share > 0.05).map((b) => `${b.from / 1000}km+ ${b.share}% of the picture, relief ${b.relief}%, fresh ${b.fresh}e-4`).join(' | '));
}
