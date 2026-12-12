import * as THREE from 'three';

// HALCYON survey suit. All dimensions below are metres in the rig's bind pose.
// The low-profile oxygen manifold fits between the seat's lateral bolsters.
export const surveySuit = {
  camoA: 0x646869, camoB: 0x52636c, camoC: 0x5d6b73, camoD: 0x54636e,
  shirt: 0x2a3033, gaiter: 0x242c32, mask: 0x141d23, dust: 0x8c8274,
  gear: 0x404c53, gearLt: 0x829092, gearDk: 0x202830, web: 0x343d43,
  hard: 0x212933, metal: 0x788084, pad: 0x65706e, boot: 0x38454d, sole: 0x171f26,
  glow: 0xd55c21, glowK: 0.14,
};

// Use the original rig's cloth normal map. Its colour map slot is free for
// printed details on this suit. Keep the markings in the same skinned draw.
// The top half of the atlas is for labels. In the lower half U follows
// the azimuth of the crown, V the sweep from brow to top. Concentrate chips
// near exposed edges. Keep this in the existing suit texture and draw call.
function paintCrown(ctx) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 512);
  ctx.fillStyle = '#edece4';
  ctx.fillRect(0, 0, 1024, 512);
  const trace = (points, width, colour) => {
    ctx.beginPath();
    for (const [x, y] of points) ctx.lineTo(x, y);
    ctx.strokeStyle = colour;
    ctx.lineWidth = width;
    ctx.stroke();
  };
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(512, 0);
    ctx.scale(side, 1);
    const seam = [[77, 12], [140, 138], [184, 164], [327, 164], [382, 225], [440, 247]];
    trace(seam, 9, '#c6c7bc');
    trace(seam, 3, '#4b5150');
    trace([[221, 175], [321, 175], [375, 234], [404, 246]], 6, '#ad4d23');
    trace([[350, 131], [412, 203], [448, 215]], 13, '#444a49');
    trace([[345, 83], [367, 83], [404, 124]], 4, '#616865');
    const rail = [[189, 181], [200, 202], [200, 396]];
    trace(rail, 5, '#aaada3');
    trace(rail, 1.6, '#333b3d');
    for (let j = 0; j < 5; j++) trace([[228 + j * 9, 204], [232 + j * 9, 217]], 4, '#3c484b');
    for (const [x, y] of [[167, 130], [338, 206], [423, 230]]) {
      for (const [radius, colour] of [[8, '#787b76'], [6, '#dbdcd1'], [3.7, '#3d4441']]) {
        ctx.fillStyle = colour;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }
  ctx.fillStyle = '#3a4445';
  ctx.font = 'bold 19px monospace';
  ctx.fillText('HX   /   07', 712, 148);
  ctx.fillRect(720, 155, 108, 2);
  let seed = 1208;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  for (let i = 0; i < 4400; i++) {
    const x = rand() * 1024, y = 15 + rand() ** 3 * 497;
    const edge = Math.min(x, 1024 - x, y, Math.abs(y - 164));
    ctx.globalAlpha = (.18 + .72 * Math.exp(-edge * .045)) * rand();
    ctx.fillStyle = rand() > .33 ? '#424344' : '#ffffff';
    ctx.fillRect(x, y, 1 + 6 * rand() ** 4, .45 + rand() * 2);
  }
  ctx.restore();
}

function crownUV(geometry) {
  const uv = geometry.uv;
  for (let i = 0; i < uv.length; i += 2) {
    uv[i] = 1 - uv[i];
    uv[i + 1] = .51 + .48 * uv[i + 1];
  }
  return geometry;
}

// The outer carrier and each of its inlays are formed against the same
// last. Depth is measured perpendicular to the frontal plane. A few mm of
// return under the lip keep the back of a plate closed at grazing angles.
function formedPanel(outline, surface, height, bevel, depth) {
  const shape = new THREE.Shape();
  for (const [j, [x, y]] of outline.entries()) {
    if (j === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  const raw = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3,
  });
  const result = { p: [], n: [], idx: [], uv: [] };
  const { position, normal } = raw.attributes;
  const n = new THREE.Vector3();
  // Share the projected vertices within a face. Keep the two normals at
  // each bevel break separate so the rim still catches light.
  function project({ x, y, z }) {
    const dx = (surface(x + .0005, y) - surface(x - .0005, y)) * 1000;
    const dy = (surface(x, y + .0005) - surface(x, y - .0005)) * 1000;
    const nx = n.x - dx * n.z, ny = n.y - dy * n.z;
    const len = Math.hypot(nx, ny, n.z) || 1;
    const index = result.p.length / 3;
    result.p.push(x, y, -surface(x, y) - height + depth + bevel - z);
    result.n.push(nx / len, ny / len, -n.z / len);
    result.uv.push(x, y);
    return index;
  }
  // Subdivide long cap triangles *before* projecting, otherwise the front
  // is a chord that disappears inside its curved backing at the centre.
  function triangle(edges, indices) {
    const lengths = edges.map((v, k) => v.distanceToSquared(edges[(k + 1) % 3]));
    const k = lengths.indexOf(Math.max(...lengths));
    if (lengths[k] > .026 ** 2) {
      const start = edges[k], end = edges[(k + 1) % 3], opposite = edges[(k + 2) % 3];
      const mid = start.clone().lerp(end, .5);
      const m = project(mid), last = indices[(k + 2) % 3];
      triangle([start, mid, opposite], [indices[k], m, last]);
      triangle([mid, end, opposite], [m, indices[(k + 1) % 3], last]);
      return;
    }
    result.idx.push(indices[0], indices[2], indices[1]);
  }
  for (let j = 0; j < position.count; j += 3) {
    n.fromBufferAttribute(normal, j);
    const vertices = [0, 1, 2].map(k => new THREE.Vector3().fromBufferAttribute(position, j + k));
    triangle(vertices, vertices.map(project));
  }
  raw.dispose();
  return result;
}

// The gussets and reinforcing tapes are cuts in the same stretch fabric.
// Mesh columns follow the binding as it widens towards the carrier. This
// keeps its stitched edges on the body while the spine flexes in the seat.
function addGirdle(add, bones) {
  const mesh = { p: [], n: [], uv: [], idx: [] };
  const shades = [];
  const step = THREE.MathUtils.smoothstep;
  const rows = 50;
  const cuts = [0, .08, .16, .24, .32, .40, .48, .54, .58, .598, .61, .626,
    .64, .70, .76, .779, .793, .807, .82, .88, .96, 1.04, 1.12, 1.2, 1.28, 1.36,
    1.44, 1.52, 1.60, 1.7, 1.8, 1.9, 2, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7,
    2.8, 2.9, 3, 3.08, Math.PI];
  const angles = [...cuts.slice(1).reverse().map(v => -v), ...cuts];
  const stride = angles.length;
  const dye = new THREE.Color();
  for (let j = 0; j <= rows; j++) {
    const t = j / rows;
    const rise = step(t, .14, 1);
    for (const [k, angle] of angles.entries()) {
      const u = Math.abs(angle);
      const a = angle * (1 + (.34 * rise - .12) * (1 - step(u, .8, 1.55)));
      const s = Math.sin(a), c = Math.cos(a);
      const side = step(u, .60, .82);
      const y = 1.062 + .266 * t + .037 * Math.sin(Math.PI * t) * Math.pow(Math.abs(s), 1.5);
      const bias = .42 * Math.sin(a * 3 + t * 7) + .21 * Math.sin(4 * a - 13 * t);
      const pleat = .5 - .5 * Math.cos(12 * Math.PI * t + bias);
      const gather = Math.sin(47 * t - 3 * s + 1.7 * Math.sin(a * 5 + t * 9));
      const tape = step(u, .598, .626) * (1 - step(u, .779, .807));
      const piping = u === .626 || u === .779;
      const seam = u === .61 || u === .793;
      const pull = .007 * Math.sin(Math.PI * t);
      const fold = (.006 * pleat ** .62 * (1 - side) + .0034 * gather * side) * (1 - tape)
        + .006 * tape + (piping ? .002 : 0) - (seam ? .002 : 0);
      const width = .162 + .026 * t - pull + fold;
      const depth = .117 + .029 * t - pull * .69 + fold;
      const i = mesh.p.length / 3;
      mesh.p.push(width * s * (1.14 - .14 * s * s), y, -depth * c * (1.15 - .15 * c * c));
      mesh.uv.push((angle + Math.PI) * .63, y * 4);
      const shade = seam ? .23 : piping ? .98 : tape ? .67 : .65 + .33 * pleat;
      shades.push(dye.setHex(tape ? 0x52626a : side > .5 ? 0x424e56 : 0x364046)
        .multiplyScalar(shade).getHex());
      if (j && k) mesh.idx.push(i - stride - 1, i - 1, i, i - stride - 1, i, i - stride);
    }
  }
  const along = new THREE.Vector3(), across = new THREE.Vector3(), point = new THREE.Vector3();
  for (let i = 0; i < shades.length; i++) {
    const k = i % stride;
    along.fromArray(mesh.p, (i + stride < shades.length ? i + stride : i) * 3)
      .sub(point.fromArray(mesh.p, (i >= stride ? i - stride : i) * 3));
    across.fromArray(mesh.p, (k === stride - 1 ? i - stride + 2 : i + 1) * 3)
      .sub(point.fromArray(mesh.p, (k ? i - 1 : i + stride - 2) * 3));
    along.cross(across).normalize().toArray(mesh.n, i * 3);
  }
  add(mesh, (x, y, z, k) => shades[k], {
    fp: 0, rough: .87, nrm: .94, surf: 0, mottle: .13,
    weights(x, y, z, out) {
      const upper = y > 1.18;
      out[0] = bones.spine;
      out[2] = upper ? bones.chest : bones.pelvis;
      out[3] = upper ? step(y, 1.18, 1.284) : 1 - step(y, 1.088, 1.18);
      out[1] = 1 - out[3];
    },
  });
}

function instrumentPrint(ctx) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 256);
  ctx.fillStyle = '#0c181d';
  ctx.fillRect(0, 0, 1024, 256);
  ctx.fillStyle = '#8ea8aa';
  ctx.font = 'bold 36px monospace';
  ctx.fillText('SUIT   /   07', 38, 64);
  ctx.fillText('LIFE SUPPORT', 423, 64);
  ctx.strokeStyle = '#a1e1dc';
  ctx.lineWidth = 12;
  ctx.beginPath();
  for (let j = 0; j <= 100; j++) {
    const x = j / 100;
    ctx.lineTo(422 + x * 522, 133 + 37 * Math.sin(x * 12) * Math.sin(x * Math.PI));
  }
  ctx.stroke();
  ctx.fillStyle = '#68aaa9';
  for (let j = 0; j < 17; j++) ctx.fillRect(422 + j * 30, 190, 24, 21);
  ctx.fillStyle = '#e87835';
  ctx.fillRect(36, 90, 14, 122);
  ctx.fillStyle = '#b7cccb';
  ctx.font = 'bold 42px monospace';
  ctx.fillText('EVA', 73, 132);
  ctx.fillText('HX-07', 73, 198);
  ctx.restore();
}

function addCarrier({ add, tube, cylinder, transform, bones, white, seal, graphite, edge, alloy, orange }) {
  // Local pattern coordinates in millimetres, relative to the sternum.
  const contour = points => points.map(([x, y]) => [x * .001, 1.36 + y * .001]);
  const chest = (x, y) => .157 - .93 * x * x - 16 * x ** 4 - 1.35 * (y - 1.348) ** 2;
  const plate = (points, color, height, bevel = 1, depth = 2, options = {}) =>
    add(formedPanel(contour(points), chest, height / 1000, bevel / 1000, depth / 1000), color, options);
  const line = (points, color, h, radius = .001) =>
    add(tube(contour(points).map(([x,y]) => [x, y, -chest(x, y) - h * .001]), radius, 6), color);
  const mirror = points => [...points, ...points.slice().reverse().map(([x, y]) => [-x, y])];
  const shield = mirror([[56, 141], [134, 119], [177, 82], [171, 13],
    [143, -30], [103, -64], [76, -81]]);
  plate(shield, seal, 1, 5, 48, { rough: .76 });
  plate(shield, graphite, 5, 3, 5);
  const yoke = mirror([[56, 136], [130, 113], [153, 94], [134, 66],
    [95, 31], [62, 24]]);
  plate(yoke, white, 10, 2.8, 6);
  // Clipped corners let the angled rails capture the instrument cassette.
  const bezel = mirror([[69, 16], [94, 9], [94, -42], [67, -69]]);
  plate(bezel, seal, 12, 3, 9);
  plate(bezel, edge, 15, 1.5, 3);
  plate(mirror([[68, 13], [90, 6], [90, -39], [65, -65]]), graphite, 16.8, 1, 2);
  plate(mirror([[59, 3], [68, -3], [68, -35], [60, -43]]), seal, 18, 1.5, 2);
  function print(w, low, high, h, top, bottom, screen = false) {
    const mesh = { p: [], n: [], idx: [], uv: [] };
    for (let i = 0; i <= 16; i++) {
      const x = w * (i / 8 - 1);
      for (const y of [low, high]) {
        mesh.p.push(x, y, -chest(x, y) - h);
        mesh.n.push(1.86 * x, 2.7 * (y - 1.348), -1);
        mesh.uv.push(1 - i / 16, y === low ? bottom : top);
      }
      const k = i * 2;
      if (k) mesh.idx.push(k - 2, k - 1, k, k, k - 1, k + 1);
    }
    add(mesh, 0xffffff, { camo: -1, rough: screen ? .18 : .58, nrm: 0, mottle: 0 });
  }
  print(.059, 1.325, 1.355, .0188, .252, .498, true);
  plate(mirror([[60, 84], [61, 58], [50, 50]]), graphite, 11.4, 1, 1.6);
  print(.051, 1.416, 1.441, .0123, .001, .061);
  for (const sign of [-1, 1]) {
    const side = points => points.map(([x,y]) => [x * sign, y]);
    plate(side([[170, 72], [164, 14], [136, -26], [101, -54],
      [101, 14], [140, 57], [157, 85]]), 0x566468, 9, 2, 4);
    line(side([[138, 106], [115, 77], [86, 51], [69, 49]]), graphite, 10, .0011);
    line(side([[153, 53], [123, 16], [116, -10]]), seal, 9, .0028);
    line(side([[153, 52], [130, 24]]), orange, 10, .0018);
    for (let k = 0; k < 4; k++) line(side([[105, -24 + k * 6], [112, -21 + k * 6]]), seal, 9);
    for (const [u, v, h] of [[81, -6, .017], [76, -39, .017], [118, 101, .01], [142, 6, .009]]) {
      const x = sign * u * .001, y = 1.36 + v * .001;
      for (const [r, z, c] of [[.0045, h, seal], [.0034, h + .0008, alloy], [.0018, h + .0013, graphite]]) {
        add(transform(cylinder(r, r, .0016, 12), x, y, -chest(x, y) - z, Math.PI / 2, -2.35 * x), c);
      }
    }
  }
  for (let j = -5; j <= 5; j++) {
    line([[j * 8, -58], [j * 8 + 2, -49]], seal, 17, .0016);
  }
}

export function suitPrints() {
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const ctx = c.getContext('2d');
  ctx.scale(2, .5);
  const labels = [
    ['HALCYON', 'VII     /     SURVEY DIV.'],
    ['EVA  07', 'PRESSURE   //   CHECK'],
    ['O₂    01', 'LIFE SUPPORT    +'],
    ['RELEASE', 'PULL    ▸    ROTATE'],
  ];
  for (const [k, [title, sub]] of labels.entries()) {
    const y = k * 128;
    ctx.fillStyle = '#202b32';
    ctx.fillRect(0, y, 512, 128);
    ctx.fillStyle = '#eb6a29';
    ctx.fillRect(16, y + 15, 13, 98);
    ctx.fillStyle = '#f3f2e6';
    ctx.font = 'bold 73px Arial';
    ctx.fillText(title, 47, y + 74, 406);
    ctx.font = 'bold 24px monospace';
    ctx.fillText(sub, 52, y + 108);
    for (let j = 0; j < 5; j++) ctx.fillRect(470, y + 17 + 20 * j, 26, 9);
  }
  paintCrown(ctx);
  instrumentPrint(ctx);
  const pixels = ctx.getImageData(0, 0, c.width, c.height).data;
  // Keep the labels in RGB. Alpha holds independent, tileable wear, then
  // picks up the same scanned weave used in the HALCYON interior.
  ctx.resetTransform();
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, c.width, c.height);
  let seed = 7243;
  const random = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
  for (let j = 0; j < 1400; j++) {
    const x = random() * c.width, y = random() * c.height, length = 2 + 54 * random() ** 3;
    const a = 2 * Math.PI * random();
    ctx.strokeStyle = random() < .75 ? '#242424' : '#f2f2f2';
    ctx.lineWidth = .4 + random() * 1.25;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(a) * length, y + Math.sin(a) * length);
    ctx.stroke();
  }
  const wear = ctx.getImageData(0, 0, c.width, c.height).data;
  for (let i = 0; i < pixels.length; i += 4) pixels[i + 3] = wear[i];
  const map = new THREE.DataTexture(new Uint8Array(pixels.buffer), c.width, c.height);
  map.colorSpace = THREE.SRGBColorSpace;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.anisotropy = 4;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.needsUpdate = true;
  const weave = new Image();
  weave.onload = () => {
    ctx.drawImage(weave, 0, 0, c.width, c.height);
    const data = ctx.getImageData(0, 0, c.width, c.height).data;
    for (let i = 0; i < pixels.length; i += 4) pixels[i + 3] = wear[i] + (data[i] - 231) * 2;
    map.needsUpdate = true;
  };
  weave.src = '/assets/halcyon/surfacing/linen-weave-detail.jpg';
  return map;
}

// Pattern pieces in bind space. Each entry describes a dart or a crease
// in metres: height, starting angle around the limb, arc, rake, width,
// signed height. Pairs diverge from the same pinched point at a strap.
const sleeveFolds = [
  [.089, -.33, .85, -.043, .016, .0032],
  [.152, .72, .68, .027, .011, .0038],
  [.213, -.12, .94, -.034, .012, .0043],
  [.217, .88, .8, .038, .009, .0048],
  [.252, 1.18, 1.36, -.031, .012, .0064],
  [.263, 1.78, 1.19, -.012, .007, .0042],
  [.29, 1.46, 1.65, .021, .011, .0074],
  [.317, 1.66, 1.37, .007, .009, .0057],
  [.344, .86, 1.16, -.039, .01, .0051],
  [.367, 1.88, 1, .023, .008, .0036],
  [.42, 1.24, 1.28, .054, .015, .0028],
  [.49, -.45, 1.38, -.026, .009, .0033],
  [.506, 1.96, 1.42, .022, .01, .0038],
];
const trouserFolds = [
  [.044, 2.45, .96, .049, .013, .0055],
  [.064, 2.13, 1.18, .067, .016, .0053],
  [.089, -1.32, 1.27, .046, .016, .0044],
  [.119, -1.79, 1.01, -.022, .013, .0047],
  [.169, -1.61, 1.25, -.066, .018, .0034],
  [.10, 2.36, .86, .06, .016, .0043],
  [.153, 1.23, .95, -.066, .015, .0038],
  [.18, 1.26, 1.28, -.037, .008, .0041],
  [.254, 1.08, .85, .041, .009, .0048],
  [.278, .23, .96, -.041, .014, .0044],
  [.323, 1.42, 1.35, -.029, .009, .0046],
  [.377, -.63, 1.21, .061, .016, .0052],
  [.397, -1.65, 1.5, -.029, .01, .0051],
  [.424, -1.23, 1.38, .018, .0085, .0063],
  [.455, -1.71, 1.6, -.015, .011, .0072],
  [.481, -1.42, 1.13, .022, .008, .0047],
  [.521, -.75, 1.13, -.061, .014, .0045],
  [.623, -1.82, 1.21, .073, .021, .0029],
  [.683, 1.82, 1.12, -.04, .013, .0034],
  [.751, -.29, 1.68, -.018, .009, .0044],
  [.77, 2.11, 1.33, .019, .008, .0041],
];

function panelLine(arm, z) {
  return arm ? .93 - .26 * Math.cos(13 * z - .48) : .93 + .23 * Math.cos(11 * z + .34);
}

// Sew each leg to half of the waistband. The remaining vertices in its
// first ring trace the same centre seam from the fly to the back rise.
// Both sides are pelvis-weighted there, even when only one knee lifts.
export function cutTrousers(grid, section, stations, segments, side, hip, disp) {
  const panel = Math.round(segments * .34);
  const coords = [], offsets = [], weights = [];
  const step = THREE.MathUtils.smoothstep;
  const mesh = grid(stations.length - 1, segments, (j, k, out) => {
    const column = k - segments / 2;
    const angle = k * 2 * Math.PI / segments + (side > 0 ? Math.PI : 0);
    const outer = Math.min(1, Math.abs(column) / panel);
    const a = outer * Math.PI / 2;
    const rise = Math.max(0, Math.abs(column) - panel) / (segments / 2 - panel);
    const seam = Math.PI / 2 * rise;
    const top = -.085 + .168 * Math.sin(seam);
    const axis = stations[j];
    const t = step(axis, -.085, .172);
    const z = axis + (top + .085) * (1 - THREE.MathUtils.clamp((axis + .085) / .257, 0, 1));
    const spread = step(axis, -.085, .015);
    const height = disp(z, angle) * spread;
    section(z, angle, side, height, out);
    if (t < 1) {
      const width = .166 + .018 * step(z, -.085, .035);
      const depth = .117 + .013 * step(z, -.085, .005);
      const seat = .012 * Math.max(0, -Math.sin(angle));
      const x = side * (width * Math.cos(a) - hip);
      const front = Math.sign(column * side);
      const forward = front * (depth + seat) * Math.sin(a) * Math.cos(seam);
      out[0] = THREE.MathUtils.lerp(x, out[0], t);
      out[2] = THREE.MathUtils.lerp(forward, out[2], t);
    }
    const index = j * (segments + 1) + k;
    coords[index] = z;
    offsets[index] = height;
    weights[index] = axis + (z - axis) * t;
  }, { wrapJ: true });
  for (let j = 0; j < stations.length; j++) {
    const start = j * (segments + 1);
    for (const array of [coords, offsets, weights]) array[start + segments] = array[start];
  }
  mesh.s = coords;
  mesh.d = offsets;
  mesh.blend = weights;
  return mesh;
}

export function pressureFabric(arm, side, base) {
  const pattern = arm ? sleeveFolds : trouserFolds;
  return (z, angle) => {
    const a = Math.atan2(Math.sin(angle), side * Math.cos(angle));
    let offset = 0;
    for (const [at, start, span, rake, width, height] of pattern) {
      if (Math.abs(z - at) > Math.abs(rake) + width * 4) continue;
      const delta = Math.abs(a - start);
      const u = (delta > Math.PI ? a - start - Math.sign(a - start) * 2 * Math.PI : a - start) / span;
      if (Math.abs(u) >= 1) continue;
      const bias = .004 * Math.sin(start * 4 + side * 71 * at + u * 3);
      const d = (z - at - rake * u - bias - .013 * u * u) / (width * (1 + .26 * u));
      const crest = Math.exp(-d * d);
      const pinch = Math.exp(-(((d - 1.15) / .64) ** 2));
      offset += height * (1 - u * u) ** 1.5 * (crest - .82 * pinch);
    }
    const join = Math.abs(a) - panelLine(arm, z);
    const welt = .0021 * Math.exp(-((join / .074) ** 2)) - .0013 * Math.exp(-(((join - .095) / .06) ** 2));
    const cuff = arm ? .004 * THREE.MathUtils.smoothstep(z, .51, .545) : 0;
    return offset + welt + .26 * base(z, angle) - cuff;
  };
}

// Read the pattern angle from the cut itself. The centre of a thigh section
// shifts with height, so atan2 of the final vertex would make the seam drift.
export function panelDye(arm, side, stations, segments, fallback) {
  const dye = new THREE.Color(), tone = new THREE.Color();
  const stretch = new THREE.Color(0xb2c5d3);
  return (x, y, z, k) => {
    const axis = stations[k];
    const a = Math.PI - (k % (segments + 1)) * 2 * Math.PI / segments;
    const join = Math.abs(a) - panelLine(arm, axis);
    const welt = Math.exp(-(((join - .075) / .09) ** 2));
    const flex = THREE.MathUtils.smoothstep((arm ? -side : side) * Math.sin(a), .28, .86);
    const inner = THREE.MathUtils.smoothstep(Math.abs(a), 1.98, 2.39);
    const reinforcement = Math.max(.74 * inner, 1 - THREE.MathUtils.smoothstep(join, -.1, .04));
    const strength = (1 - .48 * welt) * (1 - .27 * flex);
    dye.setHex(fallback(x, y, z, k));
    tone.copy(dye).multiply(stretch);
    return dye.lerp(tone, reinforcement).multiplyScalar(strength * (1 - .18 * reinforcement)).getHex();
  };
}

export function finishSurveySuit(mesh) {
  const { aux, aux2, color, uv } = mesh.attributes;
  const textile = new THREE.Color(surveySuit.camoA);
  for (let i = 0; i < aux2.count; i++) {
    const coverage = aux2.getY(i);
    if (coverage === 0) continue;
    if (coverage < 0) {
      aux2.setY(i, 1);
      continue;
    }
    color.setXYZ(i, color.getX(i) * textile.r, color.getY(i) * textile.g, color.getZ(i) * textile.b);
    uv.setXY(i, uv.getX(i) * 3.1, uv.getY(i) * 3.1);
    aux.setY(i, .78);
    aux2.setX(i, 1.3);
    aux2.setY(i, -1);
  }
}

// Wrap a shaped section around the vertical axis. Forward is -Z. A cropped
// section lets the glazing follow the same curvature as its pressure seal.
function shell(rows, arc = Math.PI, power = 1, segments = 48) {
  const p = [], n = [], idx = [], uv = [];
  const shape = x => Math.sign(x) * Math.pow(Math.abs(x), power);
  for (let j = 0; j < rows.length; j++) {
    const [y, w, depth, z = 0, sweep = 0, taper = 0] = rows[j];
    for (let k = 0; k <= segments; k++) {
      const a = (2 * k / segments - 1) * (arc - taper);
      const s = shape(Math.sin(a)), c = shape(Math.cos(a));
      const i = p.length / 3;
      p.push(s * w, y + sweep * s * s, z - c * depth);
      uv.push(k / segments, j / (rows.length - 1));
      const before = rows[Math.max(j - 1, 0)], after = rows[Math.min(j + 1, rows.length - 1)];
      const nx = shape(Math.sin(a)) / w, nz = -shape(Math.cos(a)) / depth;
      const dy = after[0] - before[0] + s * s * ((after[4] || 0) - (before[4] || 0));
      const dz = (after[3] || 0) - (before[3] || 0) - c * (after[2] - before[2]);
      const ny = -(nx * s * (after[1] - before[1]) + nz * dz) / Math.max(.0001, dy);
      const l = Math.hypot(nx, ny, nz);
      n.push(nx / l, ny / l, nz / l);
      if (j && k) idx.push(i - segments - 2, i - 1, i, i - segments - 2, i, i - segments - 1);
    }
  }
  return { p, n, idx, uv };
}

// Subdivide the meridians of the curved window. Take both tangents from
// the swept surface so a highlight can cross the cheek return continuously.
function glazing(rows) {
  const width = 73, height = (rows.length - 1) * 4 + 1;
  const cage = shell(rows, 1.32, .87, width - 1);
  const p = [], n = [], idx = [], uv = [];
  for (let x = 0; x < width; x++) {
    const control = rows.map((_, y) => new THREE.Vector3().fromArray(cage.p, 3 * (y * width + x)));
    const curve = new THREE.CatmullRomCurve3(control);
    for (let y = 0; y < height; y++) {
      const i = y * width + x;
      curve.getPoint(y / (height - 1)).toArray(p, 3 * i);
      uv[2 * i] = x / (width - 1);
      uv[2 * i + 1] = y / (height - 1);
      if (x && y) idx.push(i - width - 1, i - 1, i, i - width - 1, i, i - width);
    }
  }
  const a = new THREE.Vector3(), b = new THREE.Vector3(), temp = new THREE.Vector3();
  for (let i = 0; i < width * height; i++) {
    const x = i % width;
    a.fromArray(p, (i + (x < width - 1 ? 1 : 0)) * 3).sub(temp.fromArray(p, (i - (x ? 1 : 0)) * 3));
    b.fromArray(p, (i + width < width * height ? i + width : i) * 3)
      .sub(temp.fromArray(p, (i >= width ? i - width : i) * 3));
    b.cross(a).normalize().toArray(n, i * 3);
  }
  const point = (x, y) => p.slice(3 * (y * width + x), 3 * (y * width + x + 1));
  const rim = Array.from({ length: width }, (_, x) => point(x, 1));
  for (let y = 2; y < height; y++) {
    rim.unshift(point(0, y));
    rim.push(point(width - 1, y));
  }
  return { lens: { p, n, idx, uv }, rim };
}

// A sealed overboot, with the same skin weights as the sole beneath it.
// The front half flexes over the toe joint and the lock travels with the shin.
export function addPressureBoot(builder, x, weights, box, transform) {
  const dark = 0x202830, trim = 0x8e9997, rubber = 0x303940;
  const side = Math.sign(x);
  const add = (geometry, color, dx = 0, y = 0, z = 0, pitch = 0) => {
    builder.add(transform(geometry, x + dx * side, y, z, pitch), {
      weights, color, nrm: .27, rough: color === trim ? .39 : .67,
      metal: color === trim ? .35 : .04, mottle: .06,
    });
  };
  add(shell([
    [.023, .044, .053, -.161], [.026, .049, .061, -.161],
    [.038, .054, .063, -.161], [.044, .054, .063, -.161],
    [.047, .052, .061, -.161], [.059, .05, .057, -.16],
    [.07, .047, .053, -.153], [.076, .039, .043, -.144],
    [.078, .03, .03, -.137], [.079, .003, .003, -.137],
  ], Math.PI, .76, 36), (u, h) => h < .046 ? dark : rubber);
  add(shell([
    [.152, .045, .051, .011], [.158, .052, .058, .011],
    [.19, .053, .059, .011], [.195, .049, .053, .011],
  ], Math.PI, .86, 24), dark);
  add(shell([
    [.168, .053, .059, .011], [.17, .054, .06, .011],
    [.18, .054, .06, .011], [.182, .053, .059, .011],
  ], Math.PI, .86, 24), trim);
  add(box(.019, .042, .059, .005), dark, .051, .175, .007);
  add(box(.014, .02, .041, .004), trim, .057, .176, .007);
  add(box(.017, .014, .019, .003), surveySuit.glow, .058, .176, -.006);
  // The gaiter overlaps across the ankle crease. Elastic ribs compress
  // there when the pilot draws their feet underneath the chair.
  const vamp = [];
  for (let j = 0; j <= 40; j++) {
    const t = j / 40;
    const z = -.145 + t * .119;
    const arch = .036 + .062 * t ** 1.7;
    const rib = Math.sin(Math.PI * t) * (.009 - .004 * Math.cos(10 * Math.PI * t));
    vamp.push([z, .053 - .005 * t, arch + rib, -.046]);
  }
  add(shell(vamp, 1.99, .81, 32), (u, h, z) => Math.abs(u) > .035 ? dark : rubber,
    0, 0, 0, Math.PI / 2);
  add(box(.069, .077, .02, .009), rubber, 0, .16, -.046, .28);
  add(box(.054, .025, .014, .005), dark, 0, .174, -.053, .28);
  add(box(.034, .006, .006, .002), trim, 0, .174, -.061, .28);
}

export function addFlightSuit(builder, bones, { box, cylinder, transform, tube }) {
  const white = 0xa2a9a7, edge = 0x788385, orange = 0xcf5820, seal = 0x11161a;
  const graphite = 0x303a40, alloy = 0x99a3a2, glass = 0x18272f;
  const lamp = { glow: 1.65, rough: 0.24 };
  const add = (geometry, color, extra = {}) => builder.add(geometry, {
    bone: bones.chest, color, metal: color === alloy ? 0.72 : 0.09,
    rough: color === white ? .275 : color === alloy ? .30 : color === seal ? .77 : .49,
    nrm: color === white ? .24 : .34, mottle: .072, fp: 1, ...extra,
  });
  const panel = (size, pos, color, options, angles = []) =>
    add(transform(box(...size), ...pos, ...angles), color, options);
  const head = { bone: bones.head };
  const label = (id, w, x, y, z, options, rotation = 0) => {
    const a = w / 2, b = w / 8;
    const v = (id + .01) / 16;
    const plate = {
      p: [a,b,0, -a,b,0, -a,-b,0, a,-b,0],
      n: [0,0,-1, 0,0,-1, 0,0,-1, 0,0,-1],
      uv: [0,v, 1,v, 1,v+.061, 0,v+.061],
      idx: [0,2,1, 0,3,2],
    };
    add(transform(plate, x, y, z, 0, rotation), 0xffffff, { ...options, camo: -1, nrm: 0 });
  };
  const pin = (x, y, z, radius, options = {}) => {
    add(transform(cylinder(radius, radius, .003, 10), x, y, z, Math.PI / 2), alloy, options);
    add(transform(cylinder(radius * .47, radius * .47, .001, 6), x, y, z - .0016, Math.PI / 2), seal, options);
  };
  const ring = (y, w, d, h, color, opts) => add(shell([
    [y - h / 2, w * 0.92, d * 0.92], [y - h * 0.32, w, d],
    [y + h * 0.32, w, d], [y + h / 2, w * 0.92, d * 0.92],
  ], Math.PI, 0.84), color, opts);

  // Helmet, double gasket, curved polarised face shield and sun brow.
  add(shell([
    [1.552, 0.074, 0.084], [1.561, 0.097, 0.116, -0.01], [1.593, 0.113, 0.137, -0.004],
    [1.655, 0.123, 0.145], [1.718, 0.128, 0.147], [1.77, 0.12, 0.138],
    [1.803, 0.096, 0.113], [1.825, 0.06, 0.077], [1.835, 0.028, 0.038], [1.837, 0.0001, 0.0001],
  ], Math.PI, 0.88), white, head);
  add(shell([
    [1.576, 0.106, 0.139, -0.001, 0.053, 0.31], [1.594, 0.12, 0.157, 0, 0.045, 0.1],
    [1.668, 0.133, 0.164], [1.739, 0.134, 0.16, 0, -0.021],
    [1.77, 0.125, 0.154, 0, -0.025, 0.08], [1.775, 0.12, 0.133, 0, -0.025, 0.11],
  ], 1.42, 0.84), seal, head);
  const { lens, rim } = glazing([
    [1.602, 0.119, 0.154, 0, 0.043, 0.22], [1.607, 0.126, 0.166, 0, 0.044, 0.14],
    [1.638, 0.132, 0.174, 0, 0.025, 0.04], [1.689, 0.136, 0.178],
    [1.731, 0.135, 0.171, 0, -0.014], [1.755, 0.131, 0.163, 0, -0.017, 0.07],
    [1.761, 0.125, 0.152, 0, -0.021, 0.1],
  ]);
  add(lens, glass, { ...head, metal: .84, rough: .063, nrm: 0, surf: 2, mottle: 0 });
  // A return flange follows the actual visor surface. Fade out at the
  // hinges instead of finishing the rim with flat, exposed ends.
  const rebate = rim.map(([x, y, z]) => [x * 1.008, y + .003, z * 1.006]);
  add(tube(rebate, t => .0018 * Math.min(1, t * 7, (1 - t) * 7) + .0002, 8), alloy, head);
  add(tube(rim, .004, 8), seal, head);
  // The bonnet projects over the gasket. Its central brow and split side
  // guides wrap around the dome, so the profile also reads from behind.
  add(shell([[1.744, .136, .17, 0, -.018], [1.753, .14, .18, 0, -.02],
    [1.769, .138, .168, 0, -.022], [1.791, .115, .129, 0, -.014]], 1.49, .85), seal, head);
  const bonnet = shell([[1.758, .138, .176, 0, -.023], [1.766, .14, .178, 0, -.022],
    [1.782, .131, .16, 0, -.012], [1.797, .118, .14, 0, -.005],
    [1.813, .102, .116], [1.827, .079, .091], [1.837, .052, .063], [1.842, .028, .037],
    [1.843, .001, .001]], 1.42, .83);
  add(crownUV(bonnet), white, { ...head, camo: -1 });
  // Project the stepped sunshade past the glazing. The centre has a
  // shallow notch for the transponder, the ends sweep down to the pivots.
  const peak = (dy, depth, width, colour) => {
    const rows = [
      [1.731 + dy, .134, .168 + depth, 0, -.021],
      [1.737 + dy, .141, .183 + depth, 0, -.022],
      [1.742 + dy, .141, .184 + depth, 0, -.021],
      [1.766 + dy, .138, .173 + depth, 0, -.021],
    ];
    const lip = shell(rows, width, .81, 72);
    for (let j = 0; j < lip.p.length; j += 3) {
      const x = Math.abs(lip.p[j]);
      lip.p[j + 1] += .008 * (1 - THREE.MathUtils.smoothstep(x, .045, .087));
    }
    if (colour === white) {
      // The forward sealing lip has its own narrow return stripe.
      for (let j = 0; j < lip.uv.length; j += 2) {
        lip.uv[j] = 1 - lip.uv[j];
        lip.uv[j + 1] = .51 + .039 * lip.uv[j + 1];
      }
    }
    add(lip, colour, colour === white ? { ...head, camo: -1 } : head);
  };
  peak(-.005, -.001, 1.45, seal);
  peak(0, 0, 1.426, graphite);
  peak(.005, .0006, 1.37, white);
  add(shell([[1.605,.123,.179,0,.041,.105], [1.613,.129,.181,0,.041,.08],
    [1.623,.129,.179,0,.043,.08], [1.629,.125,.169,0,.042,.08]], 1.36, .86), seal, head);
  add(shell([[1.599,.122,.179,0,.04,.13], [1.607,.13,.184,0,.041,.09],
    [1.616,.128,.182,0,.041,.09]], 1.34, .82), graphite, head);
  add(shell([[1.768, .142, .179, 0, -.022], [1.773, .139, .173, 0, -.021]],
    .31, .83), graphite, head);
  // One continuous moulding rolls from the front grille under the chin
  // and back to the neck seal. Offset the front without ballooning the rear.
  add(shell([
    [1.539, .076, .081], [1.546, .092, .109, -.004],
    [1.555, .104, .124, -.016, .008], [1.568, .113, .143, -.021, .016],
    [1.58, .12, .153, -.023, .024], [1.592, .123, .159, -.024, .031],
    [1.599, .125, .159, -.025, .04], [1.613, .12, .148, -.02, .041],
  ], Math.PI, .83, 72), graphite, head);
  panel([.078, .041, .023, .009], [0, 1.597, -.177], graphite, head, [.3]);
  panel([.063, .031, .016, .006], [0, 1.596, -.187], edge, head, [.3]);
  panel([.058, .026, .006, .003], [0, 1.596, -.195], seal, head, [.3]);
  for (let j = -4; j <= 4; j++) {
    panel([.0021, .021, .004, .0007], [j * .006, 1.596, -.198], alloy, head, [.3, 0, -.21]);
  }
  // The inner cuff closes the collar as the head tilts away from the torso.
  const cuff = [[1.521, .136, .139], [1.552, .135, .138], [1.564, .13, .133]];
  for (let j = 0; j < 6; j++) {
    const y = 1.567 + .009 * j;
    const w = .123 - j * .0045;
    cuff.push([y, w, w + .003], [y + .004, w + .002, w + .005], [y + .007, w - .004, w - .001]);
  }
  add(shell(cuff, Math.PI, .84), 0x232b30, { bone: bones.neck, rough: .77 });
  ring(1.548, .133, .137, .037, seal);
  ring(1.556, .134, .138, .011, alloy);
  ring(1.542, .135, .14, .008, orange);
  ring(1.527, .146, .149, .022, graphite);
  ring(1.516, .149, .153, .007, edge);
  for (const sign of [-1, 1]) {
    // Narrow bonded edge along the outside of the bonnet, inset at both ends.
    const guide = Array.from({ length: 8 }, (_, j) => {
      const start = (j * 49 + 24 + sign * 21) * 3;
      return bonnet.p.slice(start, start + 3);
    });
    add(tube(guide, .0016, 8), graphite, head);
    const trim = Array.from({ length: 9 }, (_, j) => {
      const start = (j * 49 + 24 + sign * 24) * 3;
      return bonnet.p.slice(start, start + 3);
    });
    add(tube(trim, .0032, 8), seal, head);
    // Close the edge of the moulding down onto the inner helmet shell.
    const flange = { p: [], n: [], idx: [], uv: [] };
    for (const [j, [x, y, z]] of trim.entries()) {
      const k = j * 2;
      flange.p.push(x, y, z, .84 * x, y - .018, z + .004);
      flange.n.push(0, 0, 1, 0, 0, 1);
      flange.uv.push(j / 8, 0, j / 8, 1);
      if (j) flange.idx.push(...(sign > 0
        ? [k - 2, k, k + 1, k - 2, k + 1, k - 1]
        : [k - 2, k + 1, k, k - 2, k - 1, k + 1]));
    }
    add(flange, graphite, head);
    for (const [x, r, h, color] of [[.12, .058, .026, seal], [.133, .05, .014, alloy],
      [.141, .045, .009, graphite], [.146, .032, .005, white], [.15, .024, .003, seal]]) {
      add(transform(cylinder(r, r, h, 32), sign * x, 1.679, .006, 0, 0, Math.PI / 2), color, head);
    }
    panel([.021, .04, .072, .008], [sign * .143, 1.681, .024], white, head, [-.23]);
    panel([.004, .011, .04, .002], [sign * .154, 1.688, .027], orange, head, [-.23]);
    const cheek = [[.136, 1.669, -.004], [.134, 1.646, -.038], [.12, 1.623, -.087],
      [.102, 1.609, -.123], [.079, 1.594, -.15], [.053, 1.59, -.166], [.027, 1.59, -.174]];
    add(tube(cheek.map(([x, y, z]) => [x * sign, y, z]), .008, 12), graphite, head);
    const latch = [0, -sign * .73, sign * .29];
    panel([.075, .029, .016, .006], [sign * .094, 1.61, -.142], white, head, latch);
    panel([.054, .009, .008, .002], [sign * .096, 1.609, -.15], seal, head, latch);
    panel([.019, .004, .009, .001], [sign * .089, 1.608, -.157], orange, head, latch);
    for (const a of [-.8, .18, 1.12, 2.25, 3.09, 4.12]) {
      const y = 1.679 + .039 * Math.cos(a), z = .006 + .039 * Math.sin(a);
      add(transform(cylinder(.0037, .0037, .003, 8), sign * .146, y, z, 0, 0, Math.PI / 2), alloy, head);
    }
    panel([.024,.016,.045,.004], [sign * .134,1.732,-.033], graphite, head, [-.23, .24 * sign]);
    panel([.007,.008,.027,.002], [sign * .146,1.733,-.033], edge, head, [-.23, .24 * sign]);
    panel([.013, .029, .028, .004], [.05 * sign, 1.591, -.17], alloy, head, [0, -.45 * sign]);
    panel([.034, .036, .081, .009], [sign * .124, 1.626, -.062], white, head, [-.46, sign * .3]);
    panel([.008, .015, .048, .003], [sign * .141, 1.628, -.066], graphite, head, [-.46, sign * .3]);
    panel([.006, .004, .031, .001], [sign * .145, 1.628, -.066], 0x89dcda, { ...head, ...lamp }, [-.46, sign * .3]);
    pin(sign * .048, 1.596, -.173, .004, head);
    panel([.028, .019, .025, .004], [sign * .081, 1.535, -.118], white, {}, [0, -sign * .59]);
  }
  panel([.105, .027, .019, .006], [0, 1.777, -.171], graphite, head, [-.44]);
  panel([.086, .018, .013, .003], [0, 1.776, -.178], seal, head, [-.44]);
  for (const sign of [-1, 1]) pin(.046 * sign, 1.776, -.181, .003, head);
  // A small recessed transponder is flush with the sloping brow.
  for (let j = -2; j <= 2; j++) {
    panel([.011, .004, .004, .001], [j * .014, 1.775, -.185], j === -2 ? orange : alloy, head);
  }
  panel([.136, .078, .026, .012], [0, 1.685, .14], graphite, head);
  panel([.122, .06, .02, .008], [0, 1.686, .151], edge, head);
  for (let j = 0; j < 4; j++) panel([.078, .005, .006], [0, 1.669 + .01 * j, .161], seal, head);
  panel([.046, .003, .005], [0, 1.708, .161], 0x73cdd4, { ...head, ...lamp });

  // Ribbed pressure bladder, ceramic yoke and recessed instrument bay.
  add(shell([[1.219, .114, .098], [1.262, .157, .12], [1.295, .174, .136],
    [1.405, .199, .14], [1.475, .209, .123], [1.512, .158, .099],
    [1.529, .108, .092]], Math.PI, .8), graphite, { nrm: .45, rough: .72 });
  addGirdle(add, bones);
  addCarrier({ add, tube, cylinder, transform, bones, white, seal, graphite, edge, alloy, orange });
  panel([.254, .302, .087, .035], [0, 1.35, .141], seal);
  panel([.225, .274, .065, .027], [0, 1.35, .172], white);
  panel([.141, .223, .021, .01], [0, 1.349, .202], graphite);
  panel([.11, .127, .011, .005], [0, 1.361, .212], seal);
  for (let j = 0; j < 12; j++) panel([.099, .004, .012, .001], [0, 1.306 + j * .01, .218],
    edge, {}, [-.36]);
  for (const sign of [-1, 1]) {
    const x = .089 * sign;
    panel([.028, .219, .017, .006], [x, 1.353, .197], graphite);
    panel([.018, .168, .008, .003], [x, 1.359, .205], edge);
    for (const y of [1.26, 1.447]) {
      add(transform(cylinder(.006, .006, .006, 10), x, y, .207, Math.PI / 2), alloy);
      add(transform(cylinder(.003, .003, .003, 6), x, y, .210, Math.PI / 2), seal);
    }
  }
  label(2, .11, 0, 1.273, .214, {}, Math.PI);
  panel([.091, .006, .012], [0, 1.435, .213], 0x6bbfcc, lamp);
  // Tie the rear carrier into the belt so the diaphragm stays covered on flexion.
  panel([.158, .18, .046, .016], [0, 1.184, .127], seal, { bone: bones.spine });
  panel([.123, .143, .028, .009], [0, 1.175, .155], graphite, { bone: bones.spine });
  for (let j = 0; j < 4; j++) {
    panel([.083, .009, .01, .003], [0, 1.132 + j * .022, .17], edge, { bone: bones.spine });
  }
  for (const sign of [-1, 1]) {
    const x = sign * .136;
    // Closed shoulder sockets under the moving sleeves, with a ceramic cap.
    const socket = { bone: bones.shH + (sign > 0 ? 7 : 0) };
    const shoulder = [
      [1.409, .057, .059], [1.457, .088, .09], [1.496, .091, .093],
      [1.524, .073, .08], [1.54, .048, .052], [1.548, .028, .03], [1.55, .0001, .0001],
    ];
    add(transform(shell(shoulder, Math.PI, .92), sign * .19, 0, 0), graphite, socket);
    const dome = shell([
      [1.469, .091, .094, 0, .02], [1.475, .096, .097, 0, .021],
      [1.514, .092, .096, 0, .008], [1.548, .076, .081, 0, .006],
      [1.569, .051, .059], [1.575, .0001, .0001],
    ], Math.PI, .71);
    // The upper hard shell carries a recessed rail over the segmented
    // arm seal. Match the cap to the shoulder instead of a round ball.
    for (let j = 0; j < dome.p.length; j += 3) {
      const t = THREE.MathUtils.smoothstep(dome.p[j + 1], 1.48, 1.575);
      dome.p[j + 1] -= t * (.014 + .16 * sign * dome.p[j]);
    }
    // Same enamel, mirrored on the two caps. Map the side of the
    // pressure shell around the forward quarter of each shoulder.
    for (let j = 0; j < dome.uv.length; j += 2) {
      const u = dome.uv[j];
      dome.uv[j] = .5 + (u - .5) * .96;
      dome.uv[j + 1] = .516 + .405 * dome.uv[j + 1];
    }
    add(transform(dome, sign * .19, 0, 0), white, { ...socket, camo: -1 });
    add(transform(shell([[1.463,.089,.092,0,.019],[1.468,.095,.096,0,.02],
      [1.476,.096,.097,0,.021]], Math.PI, .71), sign * .19, 0, 0), graphite, socket);
    panel([.073, .035, .023, .007], [sign * .194, 1.501, -.091], seal, socket);
    panel([.06, .016, .012, .003], [sign * .194, 1.501, -.103], edge, socket);
    panel([.046, .007, .005, .002], [sign * .194, 1.501, -.11], 0xafe8e9, { ...socket, ...lamp });
    const side = -sign * Math.PI / 2;
    panel([.11, .047, .026, .009], [sign * .267, 1.505, 0], seal, socket, [0, side]);
    panel([.076, .032, .012, .006], [sign * .28, 1.505, 0], graphite, socket, [0, side]);
    label(1, .069, sign * .2865, 1.505, 0, socket, side);
    for (const z of [-.047, .047]) {
      add(transform(cylinder(.004, .004, .006, 10), sign * .278, 1.505, z, 0, 0, Math.PI / 2), alloy, socket);
    }
    // Rear carrier rails terminate in the shoulder harness.
    panel([.042, .193, .058, .015], [x, 1.352, .134], edge);
    panel([.047, .223, .031, .012], [x, 1.35, .162], graphite);
    panel([.033, .117, .018, .006], [x, 1.355, .18], edge);
    panel([.029, .025, .014, .004], [x, 1.274, .176], orange);
    const hose = [[.128,1.462,.155],[.144,1.474,.126],[.15,1.474,.064],
      [.15,1.474,0],[.148,1.46,-.064],[.135,1.451,-.095]];
    add(tube(hose.map(([a,b,c]) => [a * sign,b,c]), .011, 12), seal);
  }
  // Quick-release belt and two soft instrument cases.
  const waist = { bone: bones.pelvis, fp: 0 };
  ring(1.055, .177, .133, .08, seal, waist);
  ring(1.055, .183, .14, .048, graphite, waist);
  panel([.102, .057, .023, .006], [0, 1.055, -.142], alloy, waist);
  panel([.079, .044, .014], [0, 1.055, -.155], seal, waist);
  label(3, .069, 0, 1.055, -.163, waist);
  for (const sign of [-1, 1]) {
    panel([.065, .124, .103, .017], [sign * .177, 1.039, .003], graphite, waist);
    panel([.068, .04, .109, .01], [sign * .178, 1.075, .003], edge, waist);
    panel([.012, .061, .026], [sign * .21, 1.061, .003], seal, waist);
  }
}
