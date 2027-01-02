// Frames of the ship under power in open space, on a clock of our own: every frame is 1/fps however
// long it took to draw, so what is seen is what a pilot sees at that moment.
//
//   node tools/boost-shots.js --out dir [--only burst,cockpit,main,turn,fast,ring,air,cruise,voyage] [--size 1280x720]
//     burst    right button from rest, held, then let go          cockpit  the same from the seat
//     main     W from rest                                        turn     a hard turn at speed
//     fast     a second burn from 500 m/s up to the top speed     air      a burn low over the home planet
//     gun      the rock gun at a rock in a ring, from behind; gunseat from the seat; gungreat at a great rock;
//              gunair over the ground (a ring wants --system, such as MW-0002)
//     cruise   the G drive                                        voyage   on the way to another planet
//   One jpg per scene, its frames side by side and labelled; --full keeps every frame as a png too.
//   --eval <js> runs in the page before the first scene.
import { mkdir } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import sharp from 'sharp';
import { startServer } from './server.js';
import { launchWebGPUHardwareBrowser } from './browser.js';
import { openTestGame } from './test-renderer.js';

const { values: a } = parseArgs({ options: {
  out: { type: 'string', default: 'test-results/boost' }, only: { type: 'string', default: 'burst,cockpit,main,turn' },
  size: { type: 'string', default: '1280x720' }, fps: { type: 'string', default: '60' }, full: { type: 'boolean' },
  eval: { type: 'string' }, tile: { type: 'string', default: '640' }, sun: { type: 'string', default: '1.1' }, system: { type: 'string' },
} });
const [width, height] = a.size.split('x').map(Number), STEP = 1 / Number(a.fps);

// what: seconds -> what the pilot does from then on. at: the moments kept.
const SCENES = {
  burst: { keys: [[0, 'ShiftLeft'], [5, '']], at: [0, .1, .2, .3, .45, .7, 1, 1.6, 3, 4.9, 5.1, 5.5] },
  cockpit: { view: 'cockpit', keys: [[0, 'ShiftLeft'], [3, '']], at: [0, .1, .2, .35, .7, 1.5, 2.9, 3.2, 3.6] },
  main: { keys: [[0, 'KeyW'], [3, '']], at: [0, .1, .25, .5, 1.2, 2.9, 3.3] },
  turn: { speed: 900, keys: [[0, 'ShiftLeft']], steer: [[.2, .9, .05], [1.5, 0, 0]], at: [0, .3, .5, .8, 1.2, 1.6, 2, 2.6, 3.2] },
  fast: { speed: 500, keys: [[0, 'ShiftLeft']], at: [0, .2, .4, 1, 3, 6, 9, 10] },
  ring: { ring: true, speed: 120, keys: [[1, 'ShiftLeft']], at: [.5, 1.3, 2, 4] },
  air: { air: true, speed: 250, keys: [[.5, 'ShiftLeft'], [5, '']], at: [.4, .7, .9, 1.4, 3, 4.9, 5.3, 6] },
  cruise: { speed: 300, keys: [], tap: 'KeyG', at: [0, 1, 2.5, 2.9, 3.5, 5, 7, 9, 11] },
  gun: { ring: true, rock: [4, 8, 150], speed: 25, fire: [[.3, 1], [3.2, 0]], keys: [], at: [.32, .35, .4, .5, .6, .75, .95, 1.2, 1.5, 1.9, 2.4, 3, 3.6, 4.5, 6] },
  gunseat: { ring: true, view: 'cockpit', rock: [4, 8, 150], speed: 25, fire: [[.3, 1], [3.2, 0]], keys: [], at: [.32, .35, .4, .5, .6, .75, .95, 1.2, 1.5, 1.9, 2.4, 3, 3.6, 4.5, 6] },
  gungreat: { ring: true, rock: [14, 30, 260], speed: 20, fire: [[.3, 1], [9, 0]], keys: [], at: [.35, .6, .9, 1.5, 2.5, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16] },
  gunair: { air: true, dive: -.7, speed: 120, fire: [[.3, 1], [2.5, 0]], keys: [], at: [.32, .5, .8, 1.4, 1.8, 2.2, 2.6, 3, 4] },
  voyage: { voyage: true, keys: [], at: [1, 3, 4, 4.5, 5, 6, 7.5, 9] },
};

await mkdir(a.out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
const page = await browser.newPage({ viewport: { width, height } });
let errors = 0;
page.on('pageerror', e => { errors++; console.error('PAGEERROR', String(e.stack || e).split('\n').slice(0, 4).join(' | ')); });
page.on('console', m => {
  if (m.type() === 'error' || /validation|parsing WGSL/i.test(m.text())) { errors++; console.error('CONSOLE', m.text().slice(0, 900)); }
});
await page.addInitScript(() => {
  const real = performance.now.bind(performance), raf = window.requestAnimationFrame.bind(window);
  const film = window.__film = { on: false, now: 0, step0: 0, size: 16, queue: [],
    start() { if (!film.on) { film.now = film.step0 = real(); film.on = true; } },
    clock() { return film.now + film.size * (1 - Math.exp((film.step0 - real()) / film.size)); },
    async step(ms) {
      film.now += ms; film.size = ms; film.step0 = real();
      for (const f of film.queue.splice(0)) f(film.now);
      const deadline = real() + 20000;
      while (!film.queue.length && real() < deadline) await new Promise(r => setTimeout(r, 0));
      await Promise.race([new Promise(raf), new Promise(r => setTimeout(r, 3000))]);
    } };
  performance.now = () => film.on ? film.clock() : real();
  window.requestAnimationFrame = f => film.on ? film.queue.push(f) : raf(f);
});

try {
  const began = Date.now();
  const told = setInterval(() => page.evaluate(() => { const g = window.NMS?.startupGates?.(); return g && `frame ${g.frameNo}, ${g.pendingChunks} chunks to come, ship ${g.shipPipelinesWarmed}`; })
    .then(text => console.log(((Date.now() - began) / 1000).toFixed(0), 's', text), () => {}), 45000);
  await openTestGame(page, `http://127.0.0.1:${port}/?nolock=1&nohero=1&time=0`)
    .catch(() => page.waitForFunction(() => window.NMS?.booted, null, { timeout: 420000 }))      // (with its pipelines still to compile, and others at work, it takes minutes)
    .catch(async error => {
      console.log('never booted:', JSON.stringify(await page.evaluate(() => ({ gates: window.NMS?.startupGates?.(), state: window.NMS?.state, hidden: document.hidden,
        text: document.body.innerText.slice(0, 300) })).catch(e => String(e))));
      throw error;
    });
  const spent = () => ((Date.now() - began) / 1000).toFixed(0) + ' s';
  clearInterval(told);
  console.log('booted after', spent());
  await page.waitForFunction(() => { const g = NMS.startupGates(); return g.systemBuilt && g.loadingCleared && g.shipPipelinesWarmed; }, null, { timeout: 12000 })
    .catch(() => {});
  console.log('ready after', spent(), JSON.stringify(await page.evaluate(() => NMS.startupGates())));
  await page.addStyleTag({ content: 'body > *:not(#app) { visibility: hidden !important; }' });
  if (a.system) {
    await page.evaluate(id => {
      const { universe, nav } = NMS._internals, star = universe.nearStarsList.find(s => s.id === id);
      nav.pos.copy(star.pos).add(new NMS._THREE.Vector3(0, 0, 3e11));
      universe.setSystem(star, false, { fadeInPlanets: false });
    }, a.system);
  }
  if (a.eval) console.log(await page.evaluate(a.eval));
  for (const name of a.only.split(',')) {
    const s = SCENES[name], tiles = [];
    if (!s) throw new Error('No scene ' + name);
    // Out over the lit side of the home planet, its limb low in the frame, or low over the ground.
    const placed = await page.evaluate(([view, speed, air, ring, sunward, dive]) => {
      const { nav, spaceCtl, universe } = NMS._internals, T = NMS._THREE;
      const planets = universe.system.planets;
      let p = planets[0];
      if (ring) {                 // (worlds that far out are not built until somebody goes there)
        const spec = universe.system.spec.bodies.find(b => b.ringSystem?.present);
        if (!spec) throw new Error('No ring in this system: move to one that has a ring with --eval first');
        universe.system.buildBody(spec.bodyId);
        p = planets.find(q => q.bodyId === spec.bodyId);
      }
      spaceCtl.voyage = null; spaceCtl.cruise = false; spaceCtl.resetDrive?.();
      NMS.teleport(planets.indexOf(p), 2.2, { horizon: true, pitch: -.1 });
      NMS.shipViewDebug.setViewMode(view);
      const sun = p.sunDirWorld.clone().normalize(), side = new T.Vector3(0, 1, 0).cross(sun).normalize();
      const up = sun.clone().multiplyScalar(Math.cos(sunward)).addScaledVector(side, Math.sin(sunward)).normalize();
      const ahead = side.clone().addScaledVector(up, -side.dot(up)).normalize();
      if (ring && p.ringSpec?.present) {
        const n = p.localOffsetToWorld?.(p.ringNormalLocal.clone(), new T.Vector3()).normalize() ?? p.ringNormalLocal.clone();
        const out = sun.clone().addScaledVector(n, -sun.dot(n)).normalize(), along = n.clone().cross(out);
        nav.pos.copy(p.posUniv).addScaledVector(out, (p.ringSpec.innerR * .4 + p.ringSpec.outerR * .6)).addScaledVector(n, 900);
        nav.quat.setFromRotationMatrix(new T.Matrix4().lookAt(new T.Vector3(), along.clone().addScaledVector(n, -.08), n));
        nav.vel.copy(along).multiplyScalar(speed || 0);
      } else {
        nav.pos.copy(p.posUniv).addScaledVector(up, dive != null ? p.surfaceRadius(up.clone().applyQuaternion(p._invFrame).normalize()) + 380 : p.R + (air ? 2600 + p.R * .002 : p.R * .075));
        const nose = ahead.clone().addScaledVector(up, dive ?? (air ? .02 : -.02));
        nav.quat.setFromRotationMatrix(new T.Matrix4().lookAt(new T.Vector3(), nose, up));
        nav.vel.copy(nose.normalize()).multiplyScalar(speed || 0);
      }
      spaceCtl.clearTransientInput(true);
      return { planet: p.name, R: p.R, ring: !!(ring && p.ringSpec?.present), state: NMS.state };
    }, [s.view || 'chase', s.speed || 0, !!s.air, !!s.ring, Number(a.sun), s.dive ?? null]);
    await page.waitForTimeout(s.air ? 9000 : 2500);
    await page.evaluate(([speed]) => { __film.start(); const { nav } = NMS._internals, T = NMS._THREE; nav.vel.set(0, 0, -speed).applyQuaternion(nav.quat); }, [s.speed || 0]);
    for (let i = 0; i < 30; i++) await page.evaluate(ms => __film.step(ms), STEP * 1000);
    if (s.rock) console.log('aimed at', JSON.stringify(await page.evaluate(async ([least, most, far]) => {
      // in front of a rock of that size, sunlit, and looking at it
      const { nav, ringEncounter } = NMS._internals, T = NMS._THREE, h = ringEncounter.here;
      if (!h) return null;
      const turn = (h.place.angle / (2 * Math.PI) + 1) % 1, near = h.strikes.rocks.near(h.r, h.place.y, turn, 4000, [], 0, 0, least).filter(r => r.radius > least && r.radius < most);
      if (!near.length) return { rocks: 0, y: h.place.y };
      const rock = near.find(r => Math.abs(r.y) < 200) ?? near[0];
      const world = (x, y, z) => h.body.localOffsetToWorld(new T.Vector3(x * h.cos - z * h.sin, y, x * h.sin + z * h.cos).applyQuaternion(h.field.axis), new T.Vector3());
      const at = world(rock.x, rock.y - h.place.y, rock.z).add(nav.pos).add(NMS._internals.ship.group.position), sun = h.body.sunDirWorld.clone().normalize(), pole = world(0, 1, 0);
      const side = sun.clone().cross(pole).normalize(), from = sun.multiplyScalar(.5).addScaledVector(side, .8).addScaledVector(pole, .25).normalize();
      // (both are kept in the planet's own frame: it goes on turning, and takes the ship along)
      const spot = h.body.worldPositionToLocal(at, new T.Vector3()), off = h.body.worldOffsetToLocal(from, new T.Vector3()), up = h.body.worldOffsetToLocal(pole, new T.Vector3()), d = new T.Vector3();
      const stand = () => {
        h.body.localOffsetToWorld(off, d).normalize();
        h.body.localPositionToWorld(spot, nav.pos).addScaledVector(d, far);
        nav.quat.setFromRotationMatrix(new T.Matrix4().lookAt(d, new T.Vector3(), h.body.localOffsetToWorld(up, new T.Vector3()))); nav.vel.set(0, 0, -20).applyQuaternion(nav.quat);
      };
      const miss = [];
      for (let k = 0; k < 3; k++) {
        stand(); for (let i = 0; i < 17; i++) await __film.step(16.7);
        // the same rock from close by: where it stands exactly
        const n = ringEncounter.here, t = (n.place.angle / (2 * Math.PI) + 1) % 1, it = n.strikes.rocks.near(n.r, n.place.y, t, 700, [], 0, 0, least).find(r => Math.abs(r.radius - rock.radius) < 1e-9);
        if (!it) { miss.push(null); continue; }
        const x = it.x, y = it.y - n.place.y, z = it.z, now = n.body.localOffsetToWorld(new T.Vector3(x * n.cos - z * n.sin, y, x * n.sin + z * n.cos).applyQuaternion(n.field.axis), new T.Vector3()).add(nav.pos).add(NMS._internals.ship.group.position);
        const was = spot.clone(); n.body.worldPositionToLocal(now, spot); miss.push(+was.distanceTo(spot).toFixed(2));
      }
      stand(); await __film.step(16.7);
      h.body.localPositionToWorld(spot, d).sub(nav.pos);
      return { radius: rock.radius, range: d.length(), rocks: near.length, miss };
    }, s.rock)));
    if (s.tap) await page.keyboard.press(s.tap);
    if (s.voyage) console.log('voyage', await page.evaluate(() => NMS.flyTo(1, null)));
    let held = '', keys = [...s.keys], fire = [...(s.fire || [])], steer = [...(s.steer || [])], hand = [0, 0], shot = 0;
    for (let i = 0; shot < s.at.length; i++) {
      const t = i * STEP;
      while (keys.length && t >= keys[0][0] - 1e-6) {
        if (held) await page.keyboard.up(held);
        held = keys.shift()[1];
        if (held) await page.keyboard.down(held);
      }
      while (fire.length && t >= fire[0][0] - 1e-6) { const on = fire.shift()[1]; await page.evaluate(on => { NMS._internals.spaceCtl.firing = !!on; }, on); }
      while (steer.length && t >= steer[0][0] - 1e-6) hand = steer.shift().slice(1);
      const info = await page.evaluate(async ([ms, hand]) => {
        const { spaceCtl, camera, nav, ship } = NMS._internals;
        if (hand[0] || hand[1]) { spaceCtl.steerInput.x = hand[0]; spaceCtl.steerInput.y = hand[1]; }
        await __film.step(ms);
        const d = ship.group.position.distanceTo(camera.position);
        return { v: nav.vel.length() + (spaceCtl.fieldSpeed || 0), fov: camera.fov, d, push: spaceCtl.push, slugs: NMS._internals.cannon.flying };
      }, [STEP * 1000, hand]);
      if (errors > 5) throw new Error('The page keeps failing');
      if (t >= s.at[shot] - 1e-6) {
        const png = await page.screenshot({ type: 'png' }), w = Number(a.tile), h = Math.round(w * height / width);
        if (a.full) await sharp(png).toFile(`${a.out}/${name}-${t.toFixed(2).padStart(5, '0')}.png`);
        const text = `${t.toFixed(2)} s   ${info.v.toFixed(0)} m/s   fov ${info.fov.toFixed(1)}   ship ${info.d.toFixed(1)} m   push ${info.push.toFixed(0)}`;
        const label = Buffer.from(`<svg width="${w}" height="24"><text x="8" y="17" font-family="sans-serif" font-size="14" fill="#fff" stroke="#000" stroke-width=".4">${text}</text></svg>`);
        tiles.push(await sharp(png).resize(w, h).composite([{ input: label, left: 0, top: 0 }]).png().toBuffer());
        console.log(name, text);
        shot++;
      }
    }
    if (held) await page.keyboard.up(held);
    const w = Number(a.tile), h = Math.round(w * height / width), n = 3;
    await sharp({ create: { width: w * n, height: h * Math.ceil(tiles.length / n), channels: 3, background: '#000' } })
      .composite(tiles.map((input, i) => ({ input, left: (i % n) * w, top: Math.floor(i / n) * h }))).jpeg({ quality: 90 }).toFile(`${a.out}/${name}.jpg`);
    console.log('drew', `${a.out}/${name}.jpg`, JSON.stringify(placed), await page.evaluate(() => JSON.stringify(Object.fromEntries(['uLight', 'uSun', 'uSeen'].map(k => [k, NMS._internals.ship.motes?.uniforms[k].value.toArray().map(x => +x.toFixed(2))])))));
  }
} finally {
  await Promise.race([browser.close(), new Promise(r => setTimeout(r, 4000))]);   // (a closing browser may hang)
  server.close();
}
if (errors) console.error(errors + ' errors');
process.exit(errors ? 1 : 0);
