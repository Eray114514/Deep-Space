// README media: the animated hero and the gallery stills, on the real
// renderer and the system GPU. Re-run before a release so the front page
// never shows an older game than the one on dp.eray.top.
//
//   node tools/readme-media.js hero                  .github/readme/hero.{avif,webp,jpg}
//   node tools/readme-media.js gallery [name ...]    .github/readme/<name>.webp
//   node tools/readme-media.js candidates [name ...] test-results/readme-candidates/*.png
//
// `candidates` shoots every pose in POSES for review (name@yaw tries another
// heading); GALLERY names the ones that go on the page. The hero is one
// descent from orbit to the gallery's meadow: each output frame is one step of
// the continuous-flight fixture, so playback is smooth however slowly the
// frames were rendered. Needs the dev server's fixtures and a hardware GPU.
import { mkdir, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';
import { startServer } from './server.js';
import { resolveSystemChromePath } from './browser.js';

const [mode = 'candidates', ...only] = process.argv.slice(2);
if (!['hero', 'gallery', 'candidates'].includes(mode)) throw Error('Unknown mode: ' + mode);
const MEDIA = '.github/readme';
const CANDIDATES = 'test-results/readme-candidates';
const GALLERY = ['high', 'clouds', 'meadow', 'forest', 'ship', 'cockpit'];
// The hero's light: sun height in degrees and the final heading off the light.
const HERO = { fps: 24, sun: 7, yaw: 240 };

// Page-side helpers shared by the poses below.
function installHelpers() {
  const T = NMS._THREE;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  window.__rm = {
    site() {
      const ref = NMS.referenceState(), l = Math.hypot(...ref.playerLocal);
      return { dir: ref.playerLocal.map(v => v / l) };
    },
    // Land on the homeworld meadow, settle, set the sun, return the site.
    async home(sun, opts) {
      // Start every pose from the same place, so 'meadow' resolves the same.
      NMS.teleport(0, 2.5);
      await wait(500);
      NMS.land(0, 0, 'meadow');
      for (let t = 0; NMS.state !== 'walk' && t < 60; t++) await wait(250);
      await wait(1000);
      // Setting the sun moves the planet on the next frames: let it land
      // before anything is placed relative to it.
      if (sun != null) { NMS.setSunAltitude(0, sun, opts); await wait(800); }
      return this.site();
    },
    // Heading across the light, swung by yaw degrees (body-local).
    heading(dir, yaw = 0) {
      const up = new T.Vector3(...dir);
      return new T.Vector3().crossVectors(up, NMS._planet(0).sunDirLocal).normalize()
        .applyAxisAngle(up, yaw * Math.PI / 180).toArray();
    },
    // Place the ship above a site, then pin it there every frame the way the
    // hero's flight does: a fresh sun setting keeps moving the planet for a
    // while, and a single teleport would be left behind in space.
    async fly(site, metres, pitch, yaw = 0, forward = this.heading(site.dir, yaw)) {
      const p = NMS._planet(0), ground = p.surfaceRadius(new T.Vector3(...site.dir));
      NMS.teleport(0, (ground - p.R + metres) / p.R, { dir: site.dir, horizon: true, pitch, forward });
      this.pinned = { dir: site.dir, forward, clearance: metres, pitch };
      if (!this.pinning) {
        this.pinning = true;
        const pin = () => {
          if (this.pinned) NMS.setContinuousAtmosphereAltitude(0, 0, this.pinned);
          requestAnimationFrame(pin);
        };
        pin();
      }
      await wait(1500);
      return true;
    },
    // First-person shots are about the place, not the gun.
    async holster() {
      await wait(1200);
      const weapons = NMS._internals.surfaceWeapons, vm = weapons.ensureModel(weapons.index).viewmodel;
      if (!vm.isHolstered() && !vm.isHolstering()) weapons.toggleHolster();
      for (let t = 0; (!vm.isHolstered() || weapons.rig.visible) && t < 40; t++) await wait(250);
      return !weapons.rig.visible;
    },
    // A walkable point inside closed woodland on the homeworld.
    async forest() {
      await this.home();
      const p = NMS._planet(0);
      const up = new T.Vector3().fromArray(NMS.referenceState().playerLocal).normalize();
      const east = new T.Vector3(-up.z, 0, up.x).normalize(), north = new T.Vector3().crossVectors(up, east);
      const at = (x, y) => up.clone().addScaledVector(east, x / p.R).addScaledVector(north, y / p.R).normalize();
      const wooded = d => p.biomeAt(d, p.height(d, p.fullMaxFreq)) === 'forest';
      for (let ring = 1; ring < 400; ring++) for (let k = 0; k < 12; k++) {
        const a = k * Math.PI / 6 + ring * 0.7, x = ring * 1500 * Math.cos(a), y = ring * 1500 * Math.sin(a);
        if ([[0, 0], [400, 0], [-400, 0], [0, 400], [0, -400]].every(([i, j]) => wooded(at(x + i, y + j)))) {
          NMS.setWalkDirection(at(x, y).toArray());
          await wait(1500);
          return true;
        }
      }
      return false;
    },
    // Fly low over the woodland, the ship in frame (or the cockpit around us).
    async overForest(metres, pitch, sun, opts, view, yaw = 0) {
      if (!await this.forest()) return false;
      // Heading from the woodland's own light, before the sun is moved.
      const site = this.site(), forward = this.heading(site.dir, yaw);
      NMS.setLocalSunAltitude(0, sun, opts);
      await wait(800);
      if (!await this.fly(site, metres, pitch, yaw, forward)) return false;
      NMS.shipViewDebug.setViewMode(view);
      return true;
    },
  };
}

// Each pose runs in the page and may await. `hud` keeps the interface
// (cockpit, chart); `ship` keeps the ship in frame; `sky` means the top
// corner must show daylight sky, not space.
const POSES = {
  orbit: { wait: 5000, run: async () => {
    await __rm.home(38);
    const s = NMS._planet(0).sunDirLocal;
    return NMS.teleport(0, 1.4, { dir: [s.x + 0.6, s.y + 0.25, s.z - 0.3] });
  } },
  terminator: { wait: 5000, run: async () => {
    await __rm.home(38);
    const s = NMS._planet(0).sunDirLocal, t = new s.constructor(s.z, 0.2, -s.x).normalize();
    return NMS.teleport(0, 0.8, { dir: t.toArray() });
  } },
  clouds: { wait: 6000, sky: true, run: async yaw => __rm.fly(await __rm.home(5, { faceSun: true }), 6000, -0.12, yaw ?? 180) },
  high: { wait: 6000, sky: true, run: async () => __rm.fly(await __rm.home(20), 30000, -0.4) },
  golden: { wait: 6000, sky: true, run: async () => __rm.fly(await __rm.home(4, { faceSun: true }), 1500, -0.12) },
  meadow: { wait: 6000, run: async () => { await __rm.home(7); NMS.lookYaw(270); return __rm.holster(); } },
  forest: { wait: 7000, run: async () => {
    if (!await __rm.forest()) return false;
    NMS.setLocalSunAltitude(0, 22); NMS.lookPitch(6);
    return __rm.holster();
  } },
  ship: { wait: 7000, ship: true, sky: true, run: yaw => __rm.overForest(95, -0.2, 10, {}, 'chase', yaw ?? 90) },
  cockpit: { wait: 6000, hud: true, ship: true, sky: true, run: () => __rm.overForest(140, -0.12, 12, { faceSun: true }, 'cockpit') },
  starmap: { wait: 4000, hud: true, run: () => { NMS.teleport(0, 6); return NMS.openStarMap(); } },
};

const { server, port } = await startServer(0);
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || resolveSystemChromePath(), headless: true,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl', '--enable-webgpu'],
});
const errors = [];
async function open(width, height) {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on('pageerror', e => errors.push(String(e).split('\n')[0]));
  page.on('console', m => {
    if (/GPUValidationError|Error while parsing WGSL|shader error/i.test(m.text())) errors.push(m.text().slice(0, 400));
  });
  const query = new URLSearchParams({ nohero: '1', renderer: 'webgpu', quality: 'ultra', fsr: 'native', time: '0', freeze: '1' });
  await page.goto(`http://127.0.0.1:${port}/?${query}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction('window.NMS?.booted', null, { timeout: 240000 });
  const backend = await page.evaluate(() => NMS.stats().rendererBackend);
  if (backend !== 'webgpu') throw Error('README media needs hardware WebGPU, booted ' + backend);
  await page.evaluate(() => { NMS.setAdaptiveQualityLocked(true); NMS.resetAdaptiveQuality(); NMS.setTimeFrozen(true); });
  await page.evaluate(installHelpers);
  await page.addStyleTag({ content: 'body.rm-nohud > *:not(#app) { visibility: hidden !important; }' });
  return page;
}
const ffmpeg = (args, input) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...args],
  { windowsHide: true, input, maxBuffer: 1 << 30 });
// Brightest channel of the top-left corner's average colour, 0-255.
const cornerLevel = png => Math.max(...execFileSync('ffmpeg', ['-loglevel', 'error', '-i', png,
  '-vf', 'crop=iw/4:ih/4:0:0,scale=1:1:flags=area', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { windowsHide: true }));

// Every pose boots its own page: the meadow landing and the sun both depend
// on where the previous pose left the planet, so shared pages drift.
async function stills(names, dir) {
  await mkdir(dir, { recursive: true });
  for (const name of names) {
    // name@yaw shoots a pose on another heading, for review.
    const [base, yaw] = name.split('@');
    const pose = POSES[base];
    if (!pose) throw Error('Unknown pose: ' + name);
    // Placement over a planet whose sun was just set still occasionally
    // loses the planet; a black sky corner gives it away, so shoot again.
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (await still(name, pose, yaw, dir)) break;
      console.warn(attempt < 3 ? 'retry' : 'failed', name);
    }
  }
}

// One pose on a fresh page. False when a sky pose came out in space.
async function still(name, pose, yaw, dir) {
  const page = await open(1600, 900);
  try {
    await page.evaluate(hud => document.body.classList.toggle('rm-nohud', !hud), !!pose.hud);
    const ok = await page.evaluate(pose.run, yaw == null ? null : Number(yaw));
    if (ok === false) { console.warn('skip', name); return true; }
    await page.evaluate(ship => NMS.shipVisible(ship), !!pose.ship);
    await page.waitForFunction('NMS.idle()', null, { timeout: 90000 }).catch(() => console.warn('settle timeout', name));
    await page.waitForTimeout(pose.wait);
    const png = `${dir}/${name}.png`;
    await page.screenshot({ path: png });
    if (pose.sky && cornerLevel(png) < 40) return false;
    if (mode === 'gallery') {
      ffmpeg(['-i', png, '-vf', 'scale=1280:-1:flags=lanczos', '-c:v', 'libwebp', '-quality', '86', `${dir}/${name}.webp`]);
      await rm(png);
    }
    const { state, alt } = await page.evaluate(() => NMS.stats());
    console.log('shot', name, state, Math.round(alt || 0));
    return true;
  } finally {
    await page.close();
  }
}

// One continuous descent onto the meadow site of the gallery, finishing
// into the low sun. Stops are [metres short of the site, clearance,
// pitch]; Catmull-Rom between them, clearance in log space.
async function hero() {
  const { fps } = HERO;
  const page = await open(1280, 720);
  await page.evaluate(() => document.body.classList.add('rm-nohud'));
  const frames = await page.evaluate(async ({ fps, sun, yaw }) => {
    const T = NMS._THREE, planet = NMS._planet(0);
    const site = await __rm.home(sun, { faceSun: true });
    NMS.shipVisible(false);
    const target = new T.Vector3(...site.dir);
    // Swing the heading off the light so the last leg flies into the low sun.
    const heading = new T.Vector3().crossVectors(target, planet.sunDirLocal).normalize()
      .applyAxisAngle(target, yaw * Math.PI / 180);
    const pose = ([back, clearance, pitch]) => {
      const dir = target.clone().addScaledVector(heading, -back / planet.R).normalize();
      const forward = heading.clone().projectOnPlane(dir).normalize();
      return { dir: dir.toArray(), forward: forward.toArray(), clearance, pitch };
    };
    const stops = [
      [170000, 150000, -1.0],
      [95000, 60000, -0.72],
      [32000, 11000, -0.32],
      [9000, 2600, -0.18],
      [2400, 380, -0.1],
      [0, 50, -0.04],
    ];
    const seconds = [3, 3.5, 3, 3, 3];
    const key = stops.map(s => s.map((v, k) => k === 1 ? Math.log(v) : v));
    const cr = (a, b, c, d, t) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
    const at = u => {
      const i = Math.min(Math.floor(u), key.length - 2), t = u - i;
      const k = j => key[Math.max(0, Math.min(key.length - 1, j))];
      return key[0].map((_, c) => {
        const v = cr(k(i - 1)[c], k(i)[c], k(i + 1)[c], k(i + 2)[c], t);
        return c === 1 ? Math.exp(v) : v;
      });
    };
    NMS.teleport(0, stops[0][1] / planet.R, { ...pose(stops[0]), horizon: true });
    NMS.setBuildBudget(60);
    const step = params => NMS.setContinuousAtmosphereAltitude(0, 0, pose(params));
    for (let i = 0; i < 90; i++) { step(stops[0]); await new Promise(requestAnimationFrame); }
    const canvas = document.createElement('canvas');
    canvas.width = 1280; canvas.height = 720;
    const ctx = canvas.getContext('2d', { alpha: false });
    const out = [], total = seconds.reduce((a, b) => a + b, 0), count = Math.round(total * fps);
    const ease = x => x * x * (3 - 2 * x);
    for (let f = 0; f < count; f++) {
      // Eased time onto stop index, segment by segment.
      let t = ease(f / (count - 1)) * total, u = 0;
      for (let s = 0; s < seconds.length; s++) {
        if (t <= seconds[s] || s === seconds.length - 1) { u = s + Math.min(1, t / seconds[s]); break; }
        t -= seconds[s];
      }
      step(at(u));
      // A few frames per output frame give terrain and vegetation time to stream.
      for (let k = 0; k < 4; k++) await new Promise(requestAnimationFrame);
      ctx.drawImage(NMS._internals.renderer.domElement, 0, 0, canvas.width, canvas.height);
      out.push(canvas.toDataURL('image/jpeg', 0.95).split(',')[1]);
    }
    NMS.setBuildBudget(0);
    return out;
  }, HERO);
  await page.close();
  await mkdir(MEDIA, { recursive: true });
  await mkdir(CANDIDATES, { recursive: true });
  const input = Buffer.concat(frames.map(f => Buffer.from(f, 'base64')));
  const src = ['-f', 'image2pipe', '-framerate', String(fps), '-vcodec', 'mjpeg', '-i', '-'];
  const fade = `fade=in:0:${fps / 2},fade=out:${frames.length - fps}:${fps}`;
  ffmpeg([...src, '-vf', fade, '-c:v', 'libx264', '-crf', '16', '-pix_fmt', 'yuv420p', `${CANDIDATES}/hero.mp4`], input);
  ffmpeg([...src, '-vf', `${fade},scale=960:-2:flags=lanczos`, '-c:v', 'libsvtav1', '-crf', '36', '-preset', '4',
    '-pix_fmt', 'yuv420p10le', '-loop', '0', `${MEDIA}/hero.avif`], input);
  ffmpeg([...src, '-vf', `${fade},scale=800:-2:flags=lanczos`, '-c:v', 'libwebp_anim', '-quality', '62',
    '-compression_level', '6', '-loop', '0', `${MEDIA}/hero.webp`], input);
  // Still for readers who ask for reduced motion.
  const still = frames[Math.round((frames.length - 1) * Number(process.env.HERO_STILL || 0.67))];
  ffmpeg(['-f', 'mjpeg', '-i', '-', '-vf', 'scale=1280:-2', '-q:v', '3', `${MEDIA}/hero.jpg`], Buffer.from(still, 'base64'));
  console.log('hero frames', frames.length);
}

try {
  if (mode === 'hero') await hero();
  else if (mode === 'gallery') await stills(only.length ? only : GALLERY, MEDIA);
  else await stills(only.length ? only : Object.keys(POSES), CANDIDATES);
  if (errors.length) console.warn('page errors:\n' + errors.join('\n'));
} finally {
  await browser.close();
  server.close();
}
