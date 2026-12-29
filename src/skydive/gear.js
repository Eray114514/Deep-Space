import * as THREE from 'three';
import { webgpuPort } from '../webgpu/registry.js';

// The made things of the jump rig: loops, rings, links, the bag and the
// container it comes out of, the pilot chute, the altimeter.

const V = THREE.Vector3, { lerp, smoothstep } = THREE.MathUtils;

/** What all of the rig is lit by: uniforms its materials have between them. */
export function rigLight() {
  return {
    sun: { value: new V(.4, .8, .3).normalize() }, vertical: { value: new V(0, 1, 0) },
    uKeyDir: { value: new V(.4, .8, .3).normalize() }, uKeyRadiance: { value: new THREE.Color(2.4, 2.2, 1.9) },
    uSkyZenith: { value: new THREE.Color(.22, .42, .82) }, uSkyHorizon: { value: new THREE.Color(.58, .74, .94) }, uSkyHorizonSun: { value: new THREE.Color(.86, .88, .96) },
    uGroundBounce: { value: new THREE.Color(.14, .16, .12) }, uNight: { value: 0 }, cloud: { value: 0 }, clock: { value: 0 },
  };
}

export function rigMaterial(light, { color = 0xffffff, map = null, defines = {}, metalness = 0, roughness = .78, sheen = .25, side = THREE.FrontSide, vertexColors = false, uniforms = {}, port = {} } = {}) {
  const material = new THREE.ShaderMaterial({
    uniforms: { ...light, ...uniforms, ink: { value: new THREE.Color(color) }, cloth: { value: map }, uMatParams: { value: new V(metalness, roughness, sheen) } },
    defines, vertexColors, side, transparent: !!defines.LINES, depthWrite: !defines.LINES,
  });
  webgpuPort('skydive-rig')?.(material, port);
  return material;
}

/** A steering loop: a band of tape, its flat side to the palm. Its eye is .099 above the bar the hand holds. uv: metres over and along the tape. */
export function loopGeometry() {
  const profile = [[-.059, .003], [-.036, 0], [.036, 0], [.059, .003], [.063, .021],
    [.055, .057], [.030, .090], [0, .099], [-.030, .090], [-.055, .057], [-.063, .021]];
  const path = new THREE.CatmullRomCurve3(profile.map(([x, y]) => new V(x, y, 0)), true);
  // round the band: over its width, and through it
  const cross = [[-1, 0, .8], [-.94, 1, .92], [-.72, 1, 1.05], [-.60, .8, .86], [.60, .8, .86], [.72, 1, 1.05], [.94, 1, .92],
    [1, 0, .8], [.94, -1, .92], [.72, -1, 1.05], [.60, -.8, .86], [-.60, -.8, .86], [-.72, -1, 1.05], [-.94, -1, .92]];
  const pos = [], colors = [], idx = [], uv = [], length = path.getLength(), long = new V(), n = new V();
  for (let i = 0; i < 80; i++) {
    const p = path.getPointAt(i / 80), tangent = path.getTangentAt(i / 80, long); n.set(-tangent.y, tangent.x, 0);
    // twice as thick where the hand has it, and drawn together at the eye
    const thick = lerp(.0017, .0034, 1 - smoothstep(p.y, .002, .022)), wide = lerp(.0105, .0065, smoothstep(p.y, .055, .095));
    for (let j = 0; j < cross.length; j++) {
      const [u, out, shade] = cross[j];
      pos.push(p.x + n.x * out * thick, p.y + n.y * out * thick, u * wide); uv.push(u * wide, i / 80 * length);
      const tack = p.y < .014 && Math.abs(p.x) > .034 && Math.abs(p.x) < .052 && Math.cos(p.x * 4500) > -.15 ? .55 : 1;
      colors.push(shade * tack, shade * tack, shade * tack);
      const a = i * cross.length + j, b = i * cross.length + (j + 1) % cross.length;
      const c = ((i + 1) % 80) * cross.length + j, d = ((i + 1) % 80) * cross.length + (j + 1) % cross.length;
      idx.push(a, c, b, b, c, d);
    }
  }
  const g = solid(pos, idx, colors); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  return g;
}

function solid(pos, idx, colors = null) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (colors) g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

/** A stuffed box: `soft` is how round its corners are, `swell` how far its faces stand out. */
export function stuffed(w, h, d, { soft = .3, swell = .12, n = 10 } = {}) {
  const box = new THREE.BoxGeometry(1, 1, 1, n, n, n), p = box.attributes.position, m = box.attributes.normal, v = new V();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).multiplyScalar(2);
    const e = 2 / soft, r = Math.pow(Math.abs(v.x) ** e + Math.abs(v.y) ** e + Math.abs(v.z) ** e, 1 / e), k = 1 / r;
    v.multiplyScalar(k);
    const out = 1 + swell * (1 - v.x * v.x) * (1 - v.y * v.y) * Math.abs(v.z);
    p.setXYZ(i, v.x * w / 2, v.y * h / 2, v.z * d / 2 * out);
    // (from its own equation: the faces share no corners to be smoothed over)
    const face = (x, size) => Math.sign(x) * Math.abs(x) ** (e - 1) / size;
    v.set(face(v.x, w), face(v.y, h), face(v.z, d)).normalize(); m.setXYZ(i, v.x, v.y, v.z);
  }
  return box;
}

/** A sheet of stiffened cloth with thickness, bent over the curve of what it covers; hinged on its lower edge. */
function flapGeometry(w, h, { bend = .02, taper = .1, thick = .0045 } = {}) {
  const nx = 10, ny = 8, pos = [], idx = [];
  for (const face of [1, -1]) {
    const base = pos.length / 3;
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
      const u = i / nx * 2 - 1, v = j / ny, edge = 1 - Math.max(Math.abs(u) ** 8, (v * 2 - 1) ** 10);
      pos.push(u * w / 2 * (1 - taper * v), v * h, bend * (1 - u * u) + face * thick * (.25 + .75 * edge));
      if (i === nx || j === ny) continue;
      const a = base + j * (nx + 1) + i, b = a + 1, c = a + nx + 1, e = c + 1;
      if (face > 0) idx.push(a, b, c, b, e, c); else idx.push(a, c, b, b, c, e);
    }
  }
  const one = (nx + 1) * (ny + 1), rim = [];
  for (let i = 0; i <= nx; i++) rim.push(i);
  for (let j = 1; j <= ny; j++) rim.push(j * (nx + 1) + nx);
  for (let i = nx - 1; i >= 0; i--) rim.push(ny * (nx + 1) + i);
  for (let j = ny - 1; j > 0; j--) rim.push(j * (nx + 1));
  rim.forEach((a, k) => { const b = rim[(k + 1) % rim.length]; idx.push(a, a + one, b, b, a + one, b + one); });
  return solid(pos, idx);
}

/**
 * The container, worn in the small of the back under the life support: a tray
 * with four flaps that a pin holds shut, and the pilot chute's sleeve along its
 * lower edge. Origin at the hips, z behind.
 */
export function container(light) {
  const root = new THREE.Group(); root.name = 'jump-container';
  const cloth = rigMaterial(light, { color: 0x262c2f, defines: { WEBBING: 1 }, roughness: .84, sheen: .22 }), panel = rigMaterial(light, { color: 0x10323a, roughness: .62, sheen: .2, side: THREE.DoubleSide });
  const steel = rigMaterial(light, { color: 0xa8ada8, metalness: .88, roughness: .28, sheen: 0 }), orange = rigMaterial(light, { color: 0xd35a1e, defines: { WEBBING: 1 }, roughness: .8, sheen: .3 });
  const tray = new THREE.Mesh(stuffed(.37, .225, .115, { soft: .34, swell: .10 }), cloth); tray.position.set(0, .005, .205); root.add(tray);
  const sleeve = new THREE.Mesh(stuffed(.30, .062, .070, { soft: .7, swell: 0 }), cloth); sleeve.position.set(.02, -.118, .200); root.add(sleeve);
  const flaps = [[0, -.108, .264, 0, .30, .150, .0], [0, .118, .266, Math.PI, .30, .150, .004], [-.176, .005, .262, -Math.PI / 2, .19, .165, .008], [.176, .005, .262, Math.PI / 2, .19, .165, .012]].map(([x, y, z, turn, w, h, lift]) => {
    const hinge = new THREE.Group(); hinge.position.set(x, y, z + lift); hinge.rotation.z = turn;
    const mesh = new THREE.Mesh(flapGeometry(w, h, { bend: .010 }), panel); mesh.rotation.x = .04;
    hinge.add(mesh); root.add(hinge);
    return { hinge, mesh };
  });
  const pin = new THREE.Mesh(new THREE.CylinderGeometry(.0024, .0024, .05, 8).rotateZ(Math.PI / 2), steel); pin.position.set(0, .012, .296); root.add(pin);
  const cover = new THREE.Mesh(flapGeometry(.085, .11, { bend: .006, taper: .25 }), panel); const lid = new THREE.Group(); lid.position.set(0, .062, .288); lid.rotation.z = Math.PI; lid.add(cover); root.add(lid);
  const handle = new THREE.Mesh(stuffed(.026, .026, .085, { soft: .9, swell: 0 }).rotateY(Math.PI / 2), orange); handle.position.set(.190, -.112, .205); root.add(handle);
  // the straps it hangs by, round the hips
  for (const side of [-1, 1]) { const strap = new THREE.Mesh(stuffed(.012, .045, .17, { soft: .5, swell: 0, n: 4 }), cloth); strap.position.set(side * .182, .03, .115); root.add(strap); }
  return {
    root,
    /** `open` 0 to 1; `held`: the pilot chute's handle is out of its sleeve. */
    set(open, time, held) {
      flaps.forEach(({ mesh }, i) => { mesh.rotation.x = .04 - open * (1.9 + .25 * i % .4) - open * .10 * Math.sin(time * 23 + i * 1.9); });
      cover.rotation.x = -open * 2.3; pin.visible = open < .02; handle.visible = !held;
    },
  };
}

/** The bag the wing is packed in: it stays on the bridle. */
export function bagMesh(light) {
  const group = new THREE.Group(), cloth = rigMaterial(light, { color: 0x2b3033, defines: { WEBBING: 1 }, roughness: .82, sheen: .2 });
  group.add(new THREE.Mesh(stuffed(.36, .23, .115, { soft: .42, swell: .12 }), cloth));
  const band = rigMaterial(light, { color: 0x8f9088, roughness: .8 });
  for (const x of [-.12, -.045, .045, .12]) { const m = new THREE.Mesh(stuffed(.010, .02, .125, { soft: .6, swell: 0, n: 3 }), band); m.position.set(x, -.108, 0); group.add(m); }
  group.name = 'jump-bag';
  return group;
}

/** The pilot chute: eight gores over a mesh cone, full with its mouth down the bridle (-y). */
export function pilotChute(light) {
  const pos = [], idx = [], colors = [], seg = 64, rows = 16;
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= seg; i++) {
    const a = i / seg * Math.PI * 2, t = j / rows, dome = t < .62;
    const f = dome ? t / .62 : (t - .62) / .38, gore = Math.abs(Math.sin(a * 4));
    const r = dome ? Math.sin(f * Math.PI / 2) * (.93 + .07 * gore) : (1 - f) * (.93 + .07 * gore * (1 - f)) + .02 * f, y = dome ? .62 * Math.cos(f * Math.PI / 2) : -f * .85;
    pos.push(Math.cos(a) * r, y, Math.sin(a) * r);
    const tape = Math.abs(((a * 4 / Math.PI) % 1 + 1) % 1 - .0) < .07 ? .55 : 1, c = dome ? [1, .92, .8] : [.20, .24, .26];
    colors.push(...c.map((v) => v * tape));
    if (i === seg || j === rows) continue;
    const p = j * (seg + 1) + i; idx.push(p, p + 1, p + seg + 1, p + 1, p + seg + 2, p + seg + 1);
  }
  const g = solid(pos, idx, colors); g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
  const mesh = new THREE.Mesh(g, rigMaterial(light, { color: 0xe0692a, roughness: .55, sheen: .4, side: THREE.DoubleSide, vertexColors: true }));
  mesh.name = 'jump-pilot-chute';
  return mesh;
}

export function wristAltimeter(light) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 384;
  const g = canvas.getContext('2d');
  g.translate(192, 192);
  g.fillStyle = '#242b2b';
  g.fillRect(-192, -192, 384, 384);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (let tick = 0; tick < 60; tick++) {
    const angle = tick / 60 * Math.PI * 2, major = tick % 5 === 0;
    g.save();
    g.rotate(angle);
    g.fillStyle = tick < 5 ? '#ec854f' : '#eee8cc';
    g.fillRect(major ? -3 : -2, -171, major ? 6 : 4, major ? 26 : 12);
    g.restore();
    if (major) {
      g.fillStyle = '#eee8cc';
      g.font = 'bold 36px Arial';
      g.fillText(String(tick / 5), Math.sin(angle) * 117, -Math.cos(angle) * 117);
    }
  }
  g.fillStyle = '#c1c8bd';
  g.font = 'bold 19px Arial';
  g.fillText('km AGL', 0, 57);
  const dial = new THREE.CanvasTexture(canvas);
  dial.colorSpace = THREE.SRGBColorSpace;
  dial.anisotropy = 4;
  // On the back of the hand, where the fall leaves it in front of the eyes. Hand axes: -z to the fingers, y off its back.
  const root = new THREE.Group(); root.name = 'jump-altimeter';
  const caseMat = rigMaterial(light, { color: 0x343d42, metalness: .72, roughness: .34, sheen: 0 }), strapMat = rigMaterial(light, { color: 0x22282b, roughness: .8 });
  const mount = new THREE.Group(); mount.position.set(0, .021, -.050); mount.rotation.x = .10; root.add(mount);
  const pad = new THREE.Mesh(stuffed(.064, .012, .064, { soft: .5, swell: 0, n: 6 }), strapMat); mount.add(pad);
  const housing = new THREE.Mesh(new THREE.CylinderGeometry(.0265, .0295, .013, 40), caseMat); housing.position.y = .011; mount.add(housing);
  const bezel = new THREE.Mesh(new THREE.TorusGeometry(.0258, .0018, 8, 48).rotateX(Math.PI / 2), caseMat); bezel.position.y = .0178; mount.add(bezel);
  const face = new THREE.Mesh(new THREE.CircleGeometry(.0245, 48), rigMaterial(light, { map: dial, defines: { DIAL: 1 } }));
  face.rotation.x = -Math.PI / 2; face.position.y = .0177; mount.add(face);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-.0022, -.0042, 0, .0022, -.0042, 0, .0004, .0203, 0], 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(6), 2));
  geo.computeVertexNormals();
  const needle = new THREE.Mesh(geo, rigMaterial(light, { color: 0xfaa158 })); needle.position.z = .0006; face.add(needle);
  return { root, needle, dial };
}
