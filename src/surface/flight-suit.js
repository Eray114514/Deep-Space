import * as THREE from 'three';

// HALCYON survey suit. All dimensions below are metres in the rig's bind pose.
// The low-profile oxygen manifold fits between the seat's lateral bolsters.
export const surveySuit = {
  camoA: 0x586771, camoB: 0x52636c, camoC: 0x5d6b73, camoD: 0x54636e,
  shirt: 0x35414c, gaiter: 0x242c32, mask: 0x141d23, dust: 0x8c8274,
  gear: 0x404c53, gearLt: 0x829092, gearDk: 0x202830, web: 0x343d43,
  hard: 0x212933, metal: 0x788084, pad: 0x788485, boot: 0x38454d, sole: 0x171f26,
  glow: 0xd55c21, glowK: 0.14,
};

// Use the original rig's cloth normal map. Its colour map slot is free for
// printed details on this suit. Keep the markings in the same skinned draw.
export function suitPrints() {
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const ctx = c.getContext('2d');
  ctx.scale(2, 2);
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

export function finishSurveySuit(mesh) {
  const { aux2, color, uv } = mesh.attributes;
  const textile = new THREE.Color(surveySuit.camoA);
  for (let i = 0; i < aux2.count; i++) {
    const coverage = aux2.getY(i);
    if (coverage === 0) continue;
    if (coverage < 0) {
      aux2.setY(i, 1);
      continue;
    }
    color.setXYZ(i, color.getX(i) * textile.r, color.getY(i) * textile.g, color.getZ(i) * textile.b);
    uv.setXY(i, uv.getX(i) * 2.8, uv.getY(i) * 2.8);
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
      const ny = -(nx * s * (after[1] - before[1]) - nz * c * (after[2] - before[2]))
        / Math.max(0.0001, after[0] - before[0]);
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
    [.026, .045, .05, -.158], [.037, .051, .059, -.158],
    [.056, .049, .055, -.156], [.072, .043, .048, -.142],
    [.078, .033, .031, -.134], [.076, .012, .012, -.134],
  ], Math.PI, .76, 24), rubber);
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
  for (let j = 0; j < 5; j++) {
    add(box(.077, .026, .029, .007), j % 2 ? dark : rubber,
      0, .081 + .011 * j, -.117 + .017 * j, -.54);
  }
  add(box(.069, .077, .02, .009), rubber, 0, .16, -.046, .28);
  add(box(.054, .025, .014, .005), dark, 0, .174, -.053, .28);
  add(box(.034, .006, .006, .002), trim, 0, .174, -.061, .28);
}

export function addFlightSuit(builder, bones, { box, cylinder, transform, tube }) {
  const white = 0xc9cbc2, edge = 0x879291, orange = 0xdc6224, seal = 0x151d22;
  const graphite = 0x36434c, alloy = 0x889395, glass = 0x22414a;
  const lamp = { glow: 1.65, rough: 0.24 };
  const add = (geometry, color, extra = {}) => builder.add(geometry, {
    bone: bones.chest, color, metal: color === alloy ? 0.72 : 0.09,
    rough: color === white ? .34 : color === alloy ? .27 : .5,
    nrm: 0.12, mottle: 0.04, fp: 1, ...extra,
  });
  const panel = (size, pos, color, options, angles = []) =>
    add(transform(box(...size), ...pos, ...angles), color, options);
  const head = { bone: bones.head };
  const label = (id, w, x, y, z, options, rotation = 0) => {
    const a = w / 2, b = w / 8;
    const v = id / 4;
    const plate = {
      p: [a,b,0, -a,b,0, -a,-b,0, a,-b,0],
      n: [0,0,-1, 0,0,-1, 0,0,-1, 0,0,-1],
      uv: [0,v, 1,v, 1,v+.248, 0,v+.248],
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
  add(lens, glass, { ...head, metal: .68, rough: .085, nrm: 0, surf: 2, mottle: 0 });
  add(tube(rim, .004, 8), seal, head);
  // The bonnet projects over the gasket. Its central brow and split side
  // guides wrap around the dome, so the profile also reads from behind.
  add(shell([[1.744, .136, .17, 0, -.018], [1.753, .14, .18, 0, -.02],
    [1.769, .138, .168, 0, -.022], [1.791, .115, .129, 0, -.014]], 1.49, .85), seal, head);
  const bonnet = shell([[1.758, .138, .176, 0, -.023], [1.766, .14, .178, 0, -.022],
    [1.782, .131, .16, 0, -.012], [1.797, .118, .14, 0, -.005],
    [1.813, .102, .116], [1.827, .079, .091], [1.837, .052, .063], [1.842, .028, .037],
    [1.843, .001, .001]], 1.42, .83);
  add(bonnet, white, head);
  add(shell([[1.768, .142, .179, 0, -.022], [1.773, .139, .173, 0, -.021]],
    .31, .83), graphite, head);
  // The jaw carries the air return. There is a second, recessed shell
  // underneath the slotted fairing and a flexible bellows at the neck.
  add(shell([[1.551, .087, .122], [1.568, .104, .164, 0, .023],
    [1.59, .119, .178, 0, .042], [1.616, .124, .169, 0, .042, .12]],
  1.43, .81), seal, head);
  add(shell([[1.562, .094, .145], [1.575, .106, .167, 0, .025],
    [1.596, .121, .183, 0, .037], [1.606, .123, .177, 0, .039, .1]],
  1.39, .8), white, head);
  panel([.078, .041, .023, .009], [0, 1.597, -.177], graphite, head, [.3]);
  panel([.063, .031, .016, .006], [0, 1.596, -.187], edge, head, [.3]);
  for (let j = -3; j <= 3; j++) {
    panel([.0045, .017, .005, .001], [j * .008, 1.597, -.195], seal, head, [.3, 0, -.22]);
  }
  for (let j = 0; j < 5; j++) ring(1.544 + .011 * j, .102, .109, .012, graphite, { bone: bones.neck });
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
    add(tube(cheek.map(([x, y, z]) => [x * sign, y, z]), .01, 12), graphite, head);
    panel([.013, .029, .028, .004], [.05 * sign, 1.591, -.17], alloy, head, [0, -.45 * sign]);
    panel([.034, .036, .081, .009], [sign * .124, 1.626, -.062], white, head, [-.46, sign * .3]);
    panel([.031, .02, .014, .004], [sign * .117, 1.612, -.1], seal, head, [-.46, sign * .3]);
    panel([.022, .007, .01, .003], [sign * .115, 1.61, -.107], 0x89dcda, { ...head, ...lamp }, [-.46, sign * .3]);
    pin(sign * .048, 1.596, -.173, .004, head);
    panel([.028, .019, .025, .004], [sign * .081, 1.535, -.118], white, {}, [0, -sign * .59]);
  }
  panel([.089, .023, .017, .004], [0, 1.781, -.16], seal, head, [-.44]);
  // A small recessed transponder is flush with the sloping brow.
  for (let j = -2; j <= 2; j++) {
    panel([.011, .004, .004, .001], [j * .014, 1.778, -.171], j === -2 ? orange : alloy, head);
  }
  panel([.136, .078, .026, .012], [0, 1.685, .14], graphite, head);
  panel([.122, .06, .02, .008], [0, 1.686, .151], edge, head);
  for (let j = 0; j < 4; j++) panel([.078, .005, .006], [0, 1.669 + .01 * j, .161], seal, head);
  panel([.046, .003, .005], [0, 1.708, .161], 0x73cdd4, { ...head, ...lamp });

  // Ribbed pressure bladder, ceramic yoke and recessed instrument bay.
  add(shell([[1.219, .114, .098], [1.262, .157, .12], [1.295, .174, .136],
    [1.405, .199, .14], [1.475, .209, .123], [1.512, .158, .099],
    [1.529, .108, .092]], Math.PI, .8), graphite, { nrm: .45, rough: .72 });
  for (let i = 0; i < 7; i++) ring(1.106 + i * .025, .159 + i * .002, .123 + i * .003,
    .026, i % 2 ? graphite : seal, { bone: bones.spine, fp: 0 });
  add(shell([[1.337, .193, .146, 0, .057], [1.353, .2, .154, 0, .055],
    [1.438, .209, .144, 0, .011], [1.487, .216, .12], [1.517, .164, .106],
    [1.531, .119, .103]], Math.PI, .77), white);
  panel([.204, .132, .049, .016], [0, 1.343, -.143], seal);
  panel([.19, .12, .036, .01], [0, 1.344, -.162], edge);
  panel([.172, .099, .018, .008], [0, 1.346, -.176], graphite);
  panel([.098, .048, .008, .004], [-.024, 1.355, -.186], glass);
  panel([.063, .004, .003], [-.033, 1.366, -.191], 0x71c8cf, lamp);
  for (let j = 0; j < 5; j++) {
    panel([.009, .01 + j * .002, .003], [-.059 + j * .014, 1.346, -.191], 0x91c9c4, lamp);
    panel([.025, .004, .004], [.054, 1.329 + j * .009, -.186], seal);
  }
  panel([.123, .014, .009], [0, 1.31, -.183], orange);
  panel([.123, .037, .025, .005], [0, 1.447, -.139], seal);
  label(0, .113, 0, 1.447, -.152);
  for (const sign of [-1, 1]) {
    pin(sign * .075, 1.383, -.186, .004);
    pin(sign * .075, 1.31, -.186, .004);
    // Load-bearing webbing runs diagonally down the torso, with stitched
    // borders. It follows the spine instead of the rigid chest module.
    const strap = { bone: bones.spine, rough: .85, nrm: .8, fp: 0 };
    panel([.052, .21, .026, .009], [sign * .109, 1.192, -.112], seal, strap, [0, -sign * .53, -sign * .32]);
    panel([.033, .191, .019, .007], [sign * .114, 1.192, -.121], edge, strap, [0, -sign * .53, -sign * .32]);
    panel([.044, .049, .029, .006], [sign * .103, 1.157, -.127], graphite, strap, [0, -sign * .53, -sign * .32]);
    panel([.022, .018, .013, .004], [sign * .11, 1.157, -.14], alloy, strap, [0, -sign * .53, -sign * .32]);
  }
  panel([.254, .302, .087, .035], [0, 1.35, .141], seal);
  panel([.225, .274, .065, .027], [0, 1.35, .172], white);
  panel([.141, .223, .021, .01], [0, 1.349, .202], graphite);
  for (let j = 0; j < 9; j++) panel([.102, .006, .01], [0, 1.31 + j * .013, .213], seal);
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
      [1.532, .078, .08], [1.55, .058, .06], [1.569, .028, .03], [1.57, .0001, .0001],
    ];
    add(transform(shell(shoulder, Math.PI, .92), sign * .19, 0, 0), graphite, socket);
    const dome = shell([
      [1.469, .091, .094, 0, .02], [1.475, .096, .097, 0, .021],
      [1.514, .092, .096, 0, .008], [1.548, .076, .081, 0, .006],
      [1.569, .051, .059], [1.575, .0001, .0001],
    ], Math.PI, .71);
    add(transform(dome, sign * .19, 0, 0), white, socket);
    add(transform(shell([[1.463,.089,.092,0,.019],[1.468,.095,.096,0,.02],
      [1.476,.096,.097,0,.021]], Math.PI, .71), sign * .19, 0, 0), graphite, socket);
    panel([.073, .035, .023, .007], [sign * .194, 1.501, -.091], seal, socket);
    panel([.06, .016, .012, .003], [sign * .194, 1.501, -.103], edge, socket);
    panel([.046, .007, .005, .002], [sign * .194, 1.501, -.11], 0xafe8e9, { ...socket, ...lamp });
    const side = -sign * Math.PI / 2;
    panel([.076, .046, .019, .008], [sign * .278, 1.521, 0], graphite, socket, [0, side]);
    label(1, .069, sign * .288, 1.522, 0, socket, side);
    for (const z of [-.047, .047]) {
      add(transform(cylinder(.006, .006, .012, 10), sign * .276, 1.516, z, 0, 0, Math.PI / 2), alloy, socket);
    }
    panel([.046, .264, .021], [x, 1.351, -.11], seal, {}, [0, -sign * .4, -sign * .11]);
    panel([.031, .151, .015], [x + sign * .008, 1.418, -.124], orange, {}, [0, -sign * .4, -sign * .11]);
    panel([.047, .057, .025], [x, 1.371, -.131], alloy, {}, [0, -sign * .4, 0]);
    panel([.025, .029, .017], [x, 1.371, -.144], seal, {}, [0, -sign * .4, 0]);
    panel([.042, .193, .058, .015], [x, 1.352, .134], edge);
    panel([.047, .223, .031, .012], [x, 1.35, .162], graphite);
    panel([.033, .117, .018, .006], [x, 1.355, .18], edge);
    panel([.029, .025, .014, .004], [x, 1.274, .176], orange);
    const hose = [[.128,1.462,.155],[.152,1.481,.127],[.166,1.492,.064],
      [.162,1.492,0],[.154,1.484,-.074],[.131,1.458,-.121],[.091,1.423,-.15]];
    add(tube(hose.map(([a,b,c]) => [a * sign,b,c]), .013, 12), seal);
    panel([.039, .04, .044, .007], [sign * .089, 1.418, -.136], graphite);
    pin(sign * .088, 1.42, -.16, .009);
  }
  // Quick-release belt and two soft instrument cases.
  const waist = { bone: bones.pelvis, fp: 0 };
  ring(1.055, .177, .133, .08, seal, waist);
  ring(1.055, .183, .14, .048, graphite, waist);
  panel([.102, .057, .023], [0, 1.055, -.142], alloy, waist);
  panel([.079, .044, .014], [0, 1.055, -.155], seal, waist);
  label(3, .069, 0, 1.055, -.163, waist);
  for (const sign of [-1, 1]) {
    panel([.065, .124, .103, .017], [sign * .177, 1.039, .003], graphite, waist);
    panel([.068, .04, .109, .01], [sign * .178, 1.075, .003], edge, waist);
    panel([.012, .061, .026], [sign * .21, 1.061, .003], seal, waist);
  }
}
