// HALCYON's moving assemblies and the first-person route, exercised in the renderer.
import { launchTestBrowser, openTestGame, testRenderer } from './test-renderer.js';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { startServer } from './server.js';
import { CHASE_MOUNT_Y, CHASE_MOUNT_Z, VACUUM_SWEEP_DEG } from '../src/halcyon/ship/ships/halcyon.js';
import { CHEVRON, EXHAUST_SHAPE } from '../src/halcyon/ship/exhaust-shape.js';
import { launchHardwareBrowser, resolveSystemChromePath } from './browser.js';

const review = process.env.SHIP_REVIEW === '1';
const out = review ? 'test-results/halcyon-flight-review' : 'test-results/halcyon-flight';
await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = process.env.SHIP_GPU
  && !testRenderer ? await launchHardwareBrowser({ executablePath: resolveSystemChromePath() })
  : await launchTestBrowser();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', e => { errors.push(String(e)); console.error(e); });
page.on('console', m => { if (m.type() === 'error') { errors.push(m.text()); console.error(m.text().slice(0,600)); } });
const shot = async name => {
  await page.waitForTimeout(550);
  // Give temporal AA a full sequence after changing rooms, even at low FPS.
  if (review) await page.evaluate(async () => {
    for (let i = 0; i < 16; i++) await new Promise(resolve => requestAnimationFrame(resolve));
  });
  await page.screenshot({ path: `${out}/${name}.jpg`, quality: review ? 97 : 92 });
  console.log(name);
};
const wait = (fn, timeout = 90000) => page.waitForFunction(fn, null, { timeout });
// Probe the shipped triangles in both operating positions. A separate shaft
// rotating on the right axis can still hang clear of the actual bearing.
const checkMount = async () => {
  const result = await page.evaluate(() => {
    const { group, cassette } = NMS._internals.ship.int.cockpit;
    const fixed = group.children.find(child => child.name === 'cockpit');
    group.updateWorldMatrix(true, true);
    const hitSpan = (node, side, y, z, min, max) => {
      const origin = group.localToWorld(new NMS._THREE.Vector3(side*.92,y,z));
      const dir = new NMS._THREE.Vector3(-side,0,0).transformDirection(group.matrixWorld);
      const ray = new NMS._THREE.Raycaster(origin,dir,0,.45);
      ray.layers.enableAll();
      return ray.intersectObject(node,true).some(hit => {
        const x = side * group.worldToLocal(hit.point.clone()).x;
        return x >= min && x <= max;
      });
    };
    return [-1,1].map(s => ({
      side: s, bearing: hitSpan(fixed,s,1.833,-8.948,.62,.80),
      lug: hitSpan(cassette,s,1.833,-8.948,.55,.64),
      cheek: hitSpan(fixed,s,1.50,-9.02,.61,.77),
      foot: hitSpan(fixed,s,1.108,-9.02,.74,.84),
    }));
  });
  assert.ok(result.every(r => r.bearing && r.lug && r.cheek && r.foot),
    'panel trunnion contacts ' + JSON.stringify(result));
};
const stance = (x,z,yaw,pitch) => page.evaluate(([x,z,yaw,pitch]) => {
  const v = NMS._internals.shipView;
  v.walkPos.set(x,0,z);
  v.walkYaw=yaw;
  v.walkPitch=pitch;
}, [x,z,yaw,pitch]);
try {
  // SHIP_ASSETS=test-results/x/ runs the route against another ship build (halcyon.glb + probes).
  const shipAssets = process.env.SHIP_ASSETS
    ? `&shipassets=/${process.env.SHIP_ASSETS.replace(/^\/+|\/+$/g, '')}/` : '';
  const quality = review ? '&quality=ultra' : '';
  await openTestGame(page, `http://127.0.0.1:${port}/?renderer=webgl&nohero=1&nolock=1&farflora=0&buildms=25${shipAssets}${quality}`);
  if (review) await page.evaluate(() => NMS.setAdaptiveQualityLocked());
  await shot('01-chase');
  // Sample the centre of each injector through the assembled GLB. The volume
  // and its light can agree with one another yet be offset from the windows.
  const injectors = await page.evaluate(({ shape, facets }) => {
    const { ext } = NMS._internals.ship, T = NMS._THREE;
    ext.group.updateWorldMatrix(true, true);
    const windows = [];
    ext.hull.traverse(o => { if (o.isMesh && o.material.name === 'drive-slit') windows.push(o); });
    const ray = new T.Raycaster();
    ray.layers.enableAll();
    const direction = new T.Vector3(0, 0, -1).transformDirection(ext.group.matrixWorld);
    const hits = [];
    for (const plume of ext.exhaust.meshes) {
      const side = Math.sign(plume.position.x);
      for (const x of [-0.81, -0.43, 0.06, 0.63]) {
        const z = Math.min(...facets.map(([b, m, u]) => b + m * (x - u)));
        const drop = shape.inboardDrop * Math.max(0, -x - 0.68) + shape.outboardDrop * Math.max(0, x - 0.31);
        for (const h of [-shape.rowPitch, 0, shape.rowPitch]) {
          const eye = new T.Vector3(side * x, h - drop, z + h * shape.rowRake + 1).add(plume.position);
          ray.set(ext.group.localToWorld(eye), direction);
          hits.push(ray.intersectObjects(windows, false)[0]?.distance ?? null);
        }
      }
    }
    return { hits, lamps: ext.boardingLights.map(light => light.intensity) };
  }, { shape: EXHAUST_SHAPE, facets: CHEVRON });
  assert.ok(injectors.hits.length === 24 && injectors.hits.every(d => d !== null && Math.abs(1 - d) < 0.01),
    'exhaust sheets meet all 24 injector windows ' + JSON.stringify(injectors.hits));
  assert.ok(injectors.lamps.length >= 2 && injectors.lamps.every(v => v === 0), 'boarding lights are dark in flight');
  // An all-white default vertex colour makes every tile a fully masked groove.
  // Check the packed asset, and ray-test the actual doors against the hull.
  const underside = await page.evaluate(() => {
    const { ext } = NMS._internals.ship, T = NMS._THREE;
    ext.group.updateWorldMatrix(true, true);
    let exposed = 0, tiles = 0;
    ext.hull.traverse(o => {
      if (!o.isMesh || o.material.name !== 'hot-ceramic') return;
      const paint = o.geometry.getAttribute('aPaint');
      for (let i = 0; i < paint.count; i++) {
        tiles++;
        if (paint.getY(i) < .1) exposed++;
      }
    });
    const up = new T.Vector3(0, 1, 0).transformDirection(ext.group.matrixWorld);
    const fromBelow = (x, z, parts) => {
      const eye = ext.group.localToWorld(new T.Vector3(x, -3, z));
      const ray = new T.Raycaster(eye, up, 0, 3);
      ray.layers.enableAll();
      const first = ray.intersectObjects([ext.hull, ...parts], true)[0]?.object;
      return parts.some(p => first && p.getObjectById(first.id));
    };
    const gear = ext.gear.flatMap(leg => leg.userData.doors.map(door =>
      fromBelow(door.position.x - door.userData.side * .4, door.position.z, [door])));
    const lifts = ext.lifts.flatMap(lift => lift.userData.covers.map(door =>
      fromBelow(door.position.x, door.position.z, [door])));
    const gap = Math.min(...ext.gear.slice(1).map(leg => leg.userData.doors[0].position.z - 1.425))
      - Math.max(...ext.lifts.map(lift => lift.position.z + .92));
    return { tiles, exposed, gear, lifts, gap };
  });
  assert.ok(underside.exposed > .95 * underside.tiles, 'ceramic plate faces use a neutral groove mask');
  assert.ok(underside.gear.length === 6 && underside.gear.every(Boolean)
    && underside.lifts.length === 8 && underside.lifts.every(Boolean) && underside.gap > .5,
  'retracted landing and lift doors remain visible and separate ' + JSON.stringify(underside));
  await page.keyboard.press('KeyV');
  await wait(() => NMS.shipViewState().viewMode==='cockpit' && NMS.shipViewState().viewBlend>=.999);
  await page.evaluate(() => NMS.teleport(0, .13, { horizon: true, pitch: -.64 }));
  await shot('02-flight-deck');
  assert.ok(await page.evaluate(() => {
    const box = selector => document.querySelector(selector).getBoundingClientRect();
    const speed = box('#speed-value'), altitude = box('#ship-hud-altitude');
    const center = innerWidth / 2;
    return speed.width > 0 && altitude.width > 0 && speed.right < center && altitude.left > center
      && Math.max(speed.bottom, altitude.bottom) < innerHeight * .6
      && Math.max(box('#ship-hud-power').bottom, box('#ship-hud-integrity').bottom) < innerHeight * .6;
  }), 'cockpit readings leave the physical displays unobstructed');
  assert.ok(await page.evaluate(() => {
    const mode = NMS._internals.ship.exteriorMode;
    return ['vacuum', 'atmosphere', 'boost'].includes(mode);
  }), 'flight exteriorMode active in cockpit flight');
  await checkMount();
  const recordClip = !!process.env.SHIP_GPU && await page.evaluate(() => {
    const canvas = document.querySelector('#app canvas') || document.querySelector('canvas');
    if (!canvas?.captureStream || !window.MediaRecorder?.isTypeSupported('video/webm;codecs=vp8')) return false;
    const stream = canvas.captureStream(30);
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8', videoBitsPerSecond: 5500000 });
    const chunks = [];
    recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
    recorder.onstop = () => {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob(chunks,{ type: 'video/webm' }));
      link.download = 'seat-cycle.webm';
      link.click();
      stream.getTracks().forEach(track => track.stop());
    };
    window.finishSeatRecording = () => recorder.stop();
    recorder.start();
    return true;
  });
  const version = await page.evaluate(() => NMS._internals.ship.mats.screens[0].map.version);
  await page.waitForFunction(v => NMS._internals.ship.mats.screens[0].map.version>v,version);
  await page.keyboard.press('KeyF');
  await wait(() => NMS.shipViewState().shipwalk && NMS.shipViewState().seatT>=.999);
  await checkMount();
  assert.ok(await page.evaluate(() => {
    const { seat,cassette }=NMS._internals.ship.int.cockpit;
    return seat.position.z-seat.userData.drivingZ>.46 && Math.abs(cassette.rotation.x)>.42;
  }));
  if (recordClip) {
    await page.evaluate(() => new Promise(resolve => {
      const view = NMS._internals.shipView;
      const start = performance.now();
      const turn = now => {
        const u = Math.min(1,(now-start)/1600);
        view.walkYaw = Math.PI * (1-u*u*(3-2*u));
        if (u<1) requestAnimationFrame(turn); else resolve();
      };
      requestAnimationFrame(turn);
    }));
    await page.keyboard.press('KeyF');
    await wait(() => !NMS.shipViewState().shipwalk && NMS.shipViewState().seatT >= .999);
    await page.waitForTimeout(450);
    const downloading = page.waitForEvent('download');
    await page.evaluate(() => window.finishSeatRecording());
    await (await downloading).saveAs(out+'/seat-cycle.webm');
    await page.keyboard.press('KeyF');
    await wait(() => NMS.shipViewState().shipwalk && NMS.shipViewState().seatT>=.999);
  }
  await stance(.55,-5.08,.19,-.21);
  await shot('03-station');
  await stance(1.62,-7.75,.66,-.46);
  await shot('03b-instrument-mount');
  await stance(.26,-7.15,1.28,-.22);
  await shot('03c-port-console');
  await stance(.08,-7.45,.04,-.72);
  await shot('03d-pedals');
  await stance(0.0,-5.35,Math.PI,-.16);
  await shot('04f-stairs-aft');
  await stance(.66,2.32,.82,-.16);
  await shot('04-berth');
  assert.ok(await page.evaluate(() => {
    const ship = NMS._internals.ship;
    const cloth = ship.int.group.getObjectByName('berth-curtain').geometry;
    const light = cloth.getAttribute('aCabinIrradiance');
    const initial = light.array.slice();
    ship.berthCurtain.set(true);
    const changed = initial.some((v, i) => Math.abs(v - light.array[i]) > 1e-6);
    ship.berthCurtain.set(false);
    return changed && initial.every((v, i) => Number.isFinite(v) && v === light.array[i]);
  }), 'drawing and gathering the curtain preserves its original lighting');
  await stance(-1.32,.82,1.04,-.07);
  await shot('04b-berth-detail');
  await stance(-.35,2.20,-.84,-.18);
  await shot('04e-desk');
  assert.ok(await page.evaluate(() => {
    const cabin=NMS._internals.ship.int.group;
    let printed=false;
    cabin.traverse(obj => {
      if (obj.material?.name !== 'survey-print' || !obj.material.map) return;
      const uv=obj.geometry.getAttribute(obj.material.map.channel ? 'uv'+obj.material.map.channel : 'uv');
      printed ||= uv && Math.abs(uv.getX(0)-uv.getX(1))>.95;
    });
    return printed;
  }), 'field atlas uses the printed UV coordinates');
  await stance(.35,1.83,-2.13,-.05);
  await shot('04c-galley');
  await stance(1.48,2.37,-2.10,-.42);
  await shot('04d-wash-station');
  const basinDepth = await page.evaluate(() => {
    const cabin = NMS._internals.ship.int.group;
    cabin.updateWorldMatrix(true, true);
    const down = new NMS._THREE.Vector3(0,-1,0).transformDirection(cabin.matrixWorld);
    const heightAt = (x,z) => {
      const from = cabin.localToWorld(new NMS._THREE.Vector3(x,1.085,z));
      const ray = new NMS._THREE.Raycaster(from,down,0,.38);
      ray.layers.enableAll();
      const hit = ray.intersectObject(cabin,true)[0];
      return hit && cabin.worldToLocal(hit.point.clone()).y;
    };
    return heightAt(2.21,2.83) - heightAt(2.71,2.87);
  });
  assert.ok(basinDepth > .16 && basinDepth < .21, 'clear sink well down to the drain');
  await stance(.2,12.8,0,-.06);
  await shot('05-field-bay');
  await stance(.67,8.98,-.68,-.22);
  await shot('05b-scanner');
  // Stand comfortably in the aisle facing the starboard locker so both doors remain in full view.
  await stance(-.20,7.40,-1.55,-.38);
  assert.ok(await page.evaluate(() => NMS._internals.shipView.interactPrompt(false).includes('样本柜')),
    'locker prompt activates from comfortable viewing distance when facing it');
  await page.keyboard.press('KeyF');
  await wait(() => NMS._internals.ship.int.lockers.find(l => l.userData.side > 0).userData.openT > .95);
  await shot('05c-locker-open');
  await page.keyboard.press('KeyF');
  await wait(() => NMS._internals.ship.int.lockers.find(l => l.userData.side > 0).userData.openT < .05);
  // The ramp is the pressure door: inspect its closed seal from inside the hold and assert zero open-space slit rays.
  await stance(-1.25, 13.45, 2.74, 0.04);
  await shot('05d-ramp-seal');
  const rampLeaks = await page.evaluate(() => {
    const T = NMS._THREE, ship = NMS._internals.ship;
    ship.group.updateWorldMatrix(true, true);
    const meshes = [];
    ship.group.traverseVisible(o => { if (o.isMesh && !o.material.transparent) meshes.push(o); });
    const ray = new T.Raycaster();
    ray.layers.enableAll();
    const leaks = [];
    // Sweep from multiple eye positions inside the aft hold across the closed
    // ramp-bay portal and the single-piece belly-aft ramp behind it (width ±2.18..±2.38, top y=2.22).
    const origins = [
      new T.Vector3(0, 1.4, 13.0),
      new T.Vector3(-1.25, 1.7, 13.45),
      new T.Vector3(1.25, 1.7, 13.45),
    ].map(v => v.applyMatrix4(ship.group.matrixWorld));
    const targets = [];
    for (const sx of [-1, 1]) {
      for (const [tx, ty] of [
        [2.05, 0.20], [2.05, 0.65], [2.05, 1.15], [2.05, 1.65], [2.05, 2.05],
        [1.45, 2.12], [0.75, 2.15], [0.0, 2.15], [1.20, 0.20], [0.0, 0.20],
      ]) targets.push([sx * tx, ty]);
    }
    for (const origin of origins) {
      for (const [tx, ty] of targets) {
        const target = new T.Vector3(tx, ty, 15.20).applyMatrix4(ship.group.matrixWorld);
        const dir = target.sub(origin).normalize();
        ray.set(origin, dir);
        const hits = ray.intersectObjects(meshes, false);
        if (!hits.length || hits[0].distance > 6.5) leaks.push([tx, ty]);
      }
    }
    return leaks;
  });
  assert.equal(rampLeaks.length, 0, `closed cargo ramp perimeter must be hermetically sealed (leaks: ${JSON.stringify(rampLeaks)})`);
  await stance(-1.50,-1.29,1.43,0);
  await page.keyboard.press('KeyF');
  await wait(() => NMS._internals.ship.bunkLampsOn);
  await page.evaluate(() => NMS.shipViewDebug.teleportNearSeat());
  await page.keyboard.press('KeyF');
  await wait(() => !NMS.shipViewState().shipwalk && NMS.shipViewState().seatT>=.999);
  await page.evaluate(() => {NMS.land(0,0,'meadow'); NMS.setLocalSunAltitude(0,32);});
  await wait(() => NMS._internals.ship.parkAmt>.98);
  // Ultra review locks adaptive quality. Allow extra streaming time on
  // landing, but require the same full-resolution ground and finished morph.
  await wait(() => {
    const { ship } = NMS._internals;
    const p = ship.parkedPlanet;
    if (!p?.lod || p.lod.groundLodDeficit > 0) return false;
    const dir = ship.parkedLocal.clone().normalize();
    let best = null, bestD = Infinity;
    const walk = (n) => {
      if (n.mesh?.visible) {
        const d = n.centerDir.distanceTo(dir);
        if (d < bestD) { bestD = d; best = n; }
      }
      if (n.children) for (const c of n.children) walk(c);
    };
    for (const r of p.lod.roots) walk(r);
    return Boolean(best && best.level >= p.maxLevel && best.morph < 0.01);
  }, review ? 600000 : 90000);
  await page.evaluate(() => NMS.faceShip?.());
  await shot('06-parked');
  await page.evaluate(() => {
    const {walkCtl, ship}=NMS._internals;
    const dir = new NMS._THREE.Vector3(-2.2,0,22.3).applyQuaternion(ship.parkedLocalQuat).add(ship.parkedLocal).normalize();
    walkCtl.posLocal.copy(dir).multiplyScalar(walkCtl.planet.surfaceRadius(dir)+walkCtl.eyeHeight);
    NMS.faceShip();
  });
  await shot('06a-pressure-hatch');
  await wait(() => {
    const ship = NMS._internals.ship;
    const ext = ship.ext;
    return ship.exteriorMode === 'parked'
      && ext.wings?.length === 2
      && ext.louvers?.length > 0
      && ext.lifts?.length === 4
      && !!ext.rampLiner && ext.rampStruts?.length === 2
      && !ship.group.getObjectByName('pressure-plug')
      && ext.plumes.every(p => !p.visible);
  });
  assert.ok(await page.evaluate(() => {
    const {walkCtl, ship}=NMS._internals;
    return walkCtl.posLocal.distanceTo(ship.parkedLocal)<60;
  }), 'parked within boarding distance');
  // Closed: the ramp's inner face lies on the ramp and each actuator is at its short length.
  const rampDoor = () => page.evaluate(() => {
    const { ext } = NMS._internals.ship;
    const pivot = ext.rampPivot, angle = pivot.rotation.x;
    return {
      angle, liner: ext.rampLiner.rotation.x,
      lamps: ext.boardingLights.map(light => light.intensity),
      struts: ext.rampStruts.map(({ body, rod }) => {
        const foot = rod.userData.closedFoot;
        const dy = rod.position.y - body.position.y, dz = rod.position.z - body.position.z;
        // where the closed strut axis points after the body's own rotation
        const cy = pivot.position.y + foot.y - body.position.y, cz = pivot.position.z + foot.z - body.position.z;
        const c = Math.cos(body.rotation.x), s = Math.sin(body.rotation.x);
        const ay = cy * c - cz * s, az = cy * s + cz * c;
        const ry = rod.position.y - pivot.position.y, rz = rod.position.z - pivot.position.z;
        return {
          reach: Math.hypot(dy, dz),
          // sine of the angle between the body's axis and the line to the rod eye
          offAxis: Math.abs(ay * dz - az * dy) / (Math.hypot(ay, az) * Math.hypot(dy, dz)),
          rodTurn: Math.abs(rod.rotation.x - body.rotation.x),
          // the rod eye stays on its ramp fitting: same radius about the hinge, turned by the ramp's angle
          radius: Math.abs(Math.hypot(ry, rz) - Math.hypot(foot.y, foot.z)),
          swept: Math.atan2(rz, ry) - Math.atan2(foot.z, foot.y),
        };
      }),
    };
  });
  const doorClosed = await rampDoor();
  assert.equal(doorClosed.angle, 0, 'ramp starts closed');
  assert.ok(doorClosed.struts.length === 2 && doorClosed.struts.every(s => s.reach > 1.2 && s.reach < 1.8),
    `closed ramp actuators at their short length: ${JSON.stringify(doorClosed.struts.map(s => s.reach))}`);
  await page.keyboard.press('KeyF');
  await wait(() => {
    const { ship, shipView: v } = NMS._internals;
    return NMS.shipViewState().rampWalkable && v.rampT >= v.rampMax - 0.002
      && ship.ext.rampPivot.rotation.x > 0.6;
  });
  await shot('06a-ramp-open');
  // One motion: the inner face turns with the ramp, and each actuator stays pinned at both ends.
  const doorOpen = await rampDoor();
  assert.ok(doorClosed.lamps.every((value, i) => value > 0 && value < doorOpen.lamps[i]),
    'the parked entry lights brighten when the ramp opens');
  assert.equal(doorOpen.liner, doorOpen.angle, 'ramp inner face turns with the ramp');
  for (const [i, strut] of doorOpen.struts.entries()) {
    assert.ok(strut.radius < 1e-6 && Math.abs(strut.swept - doorOpen.angle) < 1e-6,
      `actuator ${i} rod eye rides its ramp fitting: ${JSON.stringify(strut)}`);
    assert.ok(strut.offAxis < 1e-6 && strut.rodTurn < 1e-9, `actuator ${i} body and rod share one axis: ${JSON.stringify(strut)}`);
    // body 1.36 m + rod 1.33 m: it must have extended, and the rod must still be inside the body
    assert.ok(strut.reach > doorClosed.struts[i].reach + 0.4 && strut.reach < 2.55,
      `actuator ${i} extended within its stroke: ${strut.reach}`);
  }
  // Verify the open cargo ramp rests flush on both analytic and rendered terrain without burying or hovering.
  const rampContact = await page.evaluate(() => {
    const T = NMS._THREE;
    const { ship, shipView } = NMS._internals;
    const p = ship.parkedPlanet;
    ship.group.updateWorldMatrix(true, true);
    p.group.updateWorldMatrix(true, true);
    const invShip = ship.group.matrixWorld.clone().invert();
    const invLocalQ = ship.parkedLocalQuat.clone().invert();
    // Test the same terrain triangles the vertex shader draws. A material
    // type query includes props and misses terrain with a different shader.
    // Evaluate the LOD displacement on private positions, never the live mesh.
    const terrainMeshes = [];
    const terrain = new T.MeshBasicMaterial({ side: T.DoubleSide });
    const visit = node => {
      if (node.children) node.children.forEach(visit);
      if (!node.mesh?.visible) return;
      const source = node.mesh.geometry;
      const bound = source.boundingSphere;
      if (bound && bound.center.clone().add(node.mesh.position).distanceTo(ship.parkedLocal) > bound.radius + 40) return;
      const pos = source.getAttribute('position').clone();
      const delta = source.getAttribute('aPositionDelta'), weight = source.getAttribute('aLodMorph');
      if (delta && weight) for (let i = 0; i < pos.count; i++) {
        const w = weight.getX(i);
        pos.setXYZ(i, pos.getX(i) + delta.getX(i)*w, pos.getY(i) + delta.getY(i)*w, pos.getZ(i) + delta.getZ(i)*w);
      }
      const geo = new T.BufferGeometry().setAttribute('position', pos).setIndex(source.index);
      const mesh = new T.Mesh(geo, terrain);
      mesh.position.copy(node.mesh.position);
      mesh.updateMatrixWorld();
      terrainMeshes.push(mesh);
    };
    p.lod.roots.forEach(visit);
    const ray = new T.Raycaster();
    const down = new T.Vector3(0, -1, 0).applyQuaternion(ship.parkedLocalQuat);

    const bins = new Map();
    const v = new T.Vector3();
    ship.ext.rampPivot.traverse(o => {
      if (!o.isMesh || !o.visible) return;
      const pos = o.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).applyMatrix4(invShip);
        const key = `${Math.round(v.x * 4)},${Math.round(v.z * 4)}`;
        const cur = bins.get(key);
        if (!cur || v.y < cur.y) bins.set(key, { x: v.x, y: v.y, z: v.z });
      }
    });

    let worstPenAnalytic = 0, worstPenMesh = 0, minGapMesh = Infinity, maxLodErr = 0;
    for (const pt of bins.values()) {
      const localP = new T.Vector3(pt.x, 0, pt.z).applyQuaternion(ship.parkedLocalQuat).add(ship.parkedLocal);
      const dir = localP.clone().normalize();
      const surfR = p.surfaceRadius(dir);
      const analyticY = dir.clone().multiplyScalar(surfR).sub(ship.parkedLocal).applyQuaternion(invLocalQ).y;
      const lodR = p.lod.renderedRadiusAt(dir);
      // renderedRadiusAt is radial, whereas the ship can sit on a slope.
      ray.set(dir.clone().multiplyScalar(localP.length() + 25), dir.clone().negate());
      const hit = ray.intersectObjects(terrainMeshes, false)[0];
      if (!hit || !Number.isFinite(lodR)) throw new Error('No visible ground triangle under ramp');
      maxLodErr = Math.max(maxLodErr, Math.abs(lodR - hit.point.length()));
      // Physical contact still needs the point directly below the ramp in ship space.
      ray.set(localP.clone().addScaledVector(down, -25), down);
      const vertical = ray.intersectObjects(terrainMeshes, false)[0];
      if (!vertical) throw new Error('No vertical ramp contact sample');
      const meshY = 25 - vertical.distance;
      worstPenAnalytic = Math.max(worstPenAnalytic, analyticY - pt.y);
      worstPenMesh = Math.max(worstPenMesh, meshY - pt.y);
      minGapMesh = Math.min(minGapMesh, pt.y - Math.max(analyticY, meshY));
    }
    terrainMeshes.forEach(mesh => mesh.geometry.dispose());
    terrain.dispose();
    return {
      rampMax: +shipView.rampMax.toFixed(4),
      worstPenAnalytic: +worstPenAnalytic.toFixed(4),
      worstPenMesh: +worstPenMesh.toFixed(4),
      minGapMesh: +minGapMesh.toFixed(4),
      maxLodErr: +maxLodErr.toFixed(4),
    };
  });
  console.log('ramp contact (metres)', JSON.stringify(rampContact));
  assert.ok(rampContact.maxLodErr < 0.005, `renderedRadiusAt matches GPU terrain mesh (${JSON.stringify(rampContact)})`);
  assert.ok(rampContact.worstPenAnalytic <= 0.015 && rampContact.worstPenMesh <= 0.015,
    `open cargo ramp must not sink below analytic or rendered ground (${JSON.stringify(rampContact)})`);
  assert.ok(rampContact.minGapMesh <= 0.08,
    `open cargo ramp tip must rest flush on the ground without hovering (${JSON.stringify(rampContact)})`);
  // Ground-level side-profile view beside the open ramp to visually verify flush ground contact.
  await page.evaluate(() => {
    const {walkCtl, ship}=NMS._internals;
    const p=walkCtl.planet;
    const pt = new NMS._THREE.Vector3(6.5,0,18.2).applyQuaternion(ship.parkedLocalQuat).add(ship.parkedLocal);
    const dir = pt.normalize();
    walkCtl.posLocal.copy(dir).multiplyScalar(p.surfaceRadius(dir)+0.85);
    const target = new NMS._THREE.Vector3(0,-0.75,17.6).applyQuaternion(ship.parkedLocalQuat).add(ship.parkedLocal);
    const d = target.sub(walkCtl.posLocal);
    const up = dir.clone();
    const east = Math.abs(up.y)<0.93 ? new NMS._THREE.Vector3(up.z,0,-up.x).normalize() : new NMS._THREE.Vector3(0,-up.z,up.y).normalize();
    const north = new NMS._THREE.Vector3().crossVectors(up, east);
    walkCtl.yaw = Math.atan2(d.dot(east), d.dot(north));
    walkCtl.pitch = Math.asin(Math.max(-0.99, Math.min(0.99, d.dot(up)/d.length())));
  });
  await shot('06e-ramp-side');
  // See the fitted ramp and engine shoulders from player eye height before approaching.
  await page.evaluate(() => {
    const {walkCtl, ship}=NMS._internals;
    const p=walkCtl.planet;
    const point = new NMS._THREE.Vector3(-14,0,27).applyQuaternion(ship.parkedLocalQuat).add(ship.parkedLocal);
    const dir=point.normalize();
    walkCtl.posLocal.copy(dir).multiplyScalar(p.surfaceRadius(dir)+walkCtl.eyeHeight);
    NMS.faceShip();
  });
  await shot('06b-quarter');
  await page.evaluate(() => {
    const {walkCtl, ship}=NMS._internals;
    const p=walkCtl.planet;
    const dir = new NMS._THREE.Vector3(-18,0,-26).applyQuaternion(ship.parkedLocalQuat).add(ship.parkedLocal).normalize();
    walkCtl.posLocal.copy(dir).multiplyScalar(p.surfaceRadius(dir)+walkCtl.eyeHeight);
    NMS.faceShip();
  });
  await shot('06c-nose');
  await page.evaluate(() => {
    const {walkCtl, ship}=NMS._internals;
    const p=walkCtl.planet;
    const dir = new NMS._THREE.Vector3(-6.2,0,-12.5).applyQuaternion(ship.parkedLocalQuat).add(ship.parkedLocal).normalize();
    walkCtl.posLocal.copy(dir).multiplyScalar(p.surfaceRadius(dir)+walkCtl.eyeHeight);
    NMS.faceShip();
  });
  await shot('06d-nose-gear');
  assert.ok(await page.evaluate(vacuumSweep => {
    const ship = NMS._internals.ship;
    const ext = ship.ext;
    return ship.exteriorMode === 'parked'
      && ext.wings?.length === 2 && ext.wings.every(w => w.visible && Math.abs(Math.abs(w.rotation.y) - (ship.airDensity > .025 ? 0 : vacuumSweep) * Math.PI / 180) < .02)
      && ext.louvers?.length > 0
      && ext.lifts?.length === 4
      && ext.gear.length === 3 && ext.gear.every(g => g.visible && g.userData.doors.length === 2
        && g.userData.doors.every(d => d.rotation.z * d.userData.side > 1.5));
  }, VACUUM_SWEEP_DEG), 'parked wings, louvers, lifts and 3 trailing landing gear with doors swung outwards');
  assert.equal(await page.evaluate(() => NMS.board()),true);
  await wait(() => NMS.shipViewState().shipwalk && NMS.shipViewState().rampWalkable);
  await shot('07-boarding');
  assert.ok(await page.evaluate(() => {
    const { ship, shipView: v } = NMS._internals;
    return ship.ext.rampPivot.rotation.x > 0.6
      && ship.ext.rampLiner.rotation.x === ship.ext.rampPivot.rotation.x
      && v.rampFloorY(v.def.dims.seatZ) === 1.04;
  }), 'ramp and its inner face swing open together for boarding');
  // Walk the whole route up the six steps through the automatic pressure door.
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('KeyW');
  await wait(() => NMS._internals.shipView.walkPos.z < -5.6);
  await page.keyboard.up('KeyW');
  await page.keyboard.up('ShiftLeft');
  await page.keyboard.press('KeyF');
  await wait(() => NMS.state === 'landed' && NMS.shipViewState().seatT >= .999);
  // The daylight horizon exposes disconnected fittings hidden against dark space.
  await page.setViewportSize({ width: 1920, height: 1008 });
  await shot('08-ground-flight-deck');
  // Check visible components from the actual pilot eye, including the centre
  // cassette and coaming. Transparent glazing and FX do not occlude terrain.
  const sightlines = await page.evaluate(() => {
    const { ship } = NMS._internals, T = NMS._THREE;
    ship.group.updateWorldMatrix(true, true);
    const eye = ship.group.localToWorld(new T.Vector3(0, ship.def.dims.eyeY, ship.def.dims.eyeZ));
    const solids = [];
    for (const root of [ship.ext.hull, ship.int.cockpit.group]) {
      root.traverseVisible(o => { if (o.isMesh && !o.material.transparent) solids.push(o); });
    }
    const ray = new T.Raycaster();
    ray.layers.enableAll();
    return [[0, 10], [-30, 18], [30, 18]].map(([yaw, pitch]) => {
      const a = yaw * Math.PI / 180, b = pitch * Math.PI / 180;
      const dir = new T.Vector3(Math.sin(a) * Math.cos(b), -Math.sin(b), -Math.cos(a) * Math.cos(b));
      ray.set(eye, dir.transformDirection(ship.group.matrixWorld));
      ray.far = 30;
      return ray.intersectObjects(solids, false).map(hit => hit.object.name);
    });
  });
  assert.deepEqual(sightlines, [[], [], []], 'landing sightlines clear the short canopy, nose and flight instruments');
  // The aft camera formerly saw terrain through both corners below the hinge.
  const closedHeel = await page.evaluate(([y, z]) => {
    const { ship } = NMS._internals, T = NMS._THREE;
    ship.group.updateWorldMatrix(true, true);
    const origin = ship.group.localToWorld(new T.Vector3(0, y, z));
    const ray = new T.Raycaster();
    ray.layers.enableAll();
    ray.far = 29;
    return [-2.7, 2.7].every(x => {
      const heel = ship.group.localToWorld(new T.Vector3(x, -0.44, 15.1));
      ray.set(origin, heel.sub(origin).normalize());
      return ray.intersectObject(ship.ext.hull, true).length > 0;
    });
  }, [CHASE_MOUNT_Y, CHASE_MOUNT_Z]);
  assert.ok(closedHeel, 'both lower transom corners cover the background from the chase camera');
  assert.deepEqual(errors,[]);
  console.log('PASS: printed atlas, live displays, seat, cassette, lockers, lamps, wings, louvers, lifts, ramp door, trailing gear and boarding route');
} finally {
  await browser.close();
  server.close();
}
