import * as THREE from 'three';
import { webgpuPort } from '../../webgpu/registry.js';
import { suitTextiles } from '../suit-textiles.js';
import { glovePictures } from './glove.js';
import { DEVICE, deviceRest } from './rig.js';

// What the pieces are made of, in the order tools/blender/explorer/palette.py
// numbers them: linear colour, roughness, metalness, then how much of the
// woven and of the grained scan it wears, and whether paint can chip off it.
export const STUFF = [
  ['pearl', .56, .55, .515, .36, 0, 0, .10, 1],
  ['petrol', .025, .059, .070, .32, 0, 0, .10, 1],
  ['graphite', .034, .038, .042, .50, 0, 0, .45, .35],
  ['rubber', .013, .015, .016, .70, 0, 0, .70, 0],
  ['titanium', .27, .275, .27, .40, 1, 0, .06, 0],
  ['visor', .26, .17, .10, .05, 1, 0, 0, 0],
  ['orange', .66, .150, .024, .42, 0, 0, .10, .8],
  ['lamp', .80, .90, 1, .25, 0, 0, 0, 0],
  ['weave', .046, .053, .061, .84, 0, 1.0, 0, 0],
  ['canvas', .205, .200, .182, .88, 0, .85, 0, 0],
  ['leather', .030, .033, .036, .58, 0, 0, 1.0, 0],
  ['webbing', .036, .041, .045, .80, 0, 1.25, 0, 0],
  ['screen', .010, .018, .020, .10, 0, 0, 0, 0],
  ['sand', .32, .315, .285, .42, 0, 0, .12, 1],
  ['lens', .004, .005, .007, .045, 0, 0, 0, 0],
  ['pane', .008, .012, .014, .09, 0, 0, 0, 0],
  ['signal', .34, .37, .38, .34, 0, 0, 0, 0],
  ['anodised', .020, .022, .025, .44, 0, 0, 0, 0],
  ['machined', .30, .285, .265, .36, 1, 0, 0, 0],
  ['nozzle', .20, .180, .160, .38, 1, 0, 0, 0],
];
export const KIND = Object.fromEntries(STUFF.map(([name], i) => [name, i]));

// Print. One page holds the paint in red and what glows in green, and in blue
// what glows on the projector while it is at rest; each entry
// is thrown on to the suit from a point in the bind pose along a direction.
const PAGE = [1024, 1024];
const S = Math.SQRT1_2;
const front = [[-1, 0, 0], [0, 1, 0]], rear = [[1, 0, 0], [0, 1, 0]];
const DARK = [.035, .042, .046], PALE = [.52, .51, .47], SIGNAL = [.62, .13, .02];
// (on the projector in its own axes, metres)
const device = deviceRest(), way = (k) => new THREE.Vector3().setFromMatrixColumn(device, k).toArray();
const onDevice = (x, y, z) => new THREE.Vector3(x, y, z).applyMatrix4(device).toArray();
export const PRINT = [
  // centre, [u, v], width, height, [x, y, w, h] on the page, paint, what it goes on
  { at: [.072, 1.300, -.15], axes: front, size: [.074, .0185], on: 'pearl', box: [0, 0, 512, 128], paint: DARK },
  { at: [0, 1.292, .235], axes: rear, size: [.046, .0115], on: 'pearl', box: [512, 0, 512, 128], paint: DARK },
  { at: [-.270, 1.535, 0], axes: [[0, 0, 1], [.62, .78, 0]], size: [.046, .046], on: 'pearl', box: [0, 128, 256, 256], paint: DARK },
  { at: [.270, 1.540, 0], axes: [[0, 0, -1], [-.62, .78, 0]], size: [.046, .0345], on: 'pearl', box: [256, 128, 256, 192], paint: DARK },
  { at: [.155, 1.315, .115], axes: [[-S * .6, 0, -.8], [0, 1, 0]], size: [.050, .050], on: 'sand', box: [512, 128, 256, 256], paint: DARK },
  { at: [-.155, 1.315, .115], axes: [[-S * .6, 0, .8], [0, 1, 0]], size: [.050, .050], on: 'sand', box: [768, 128, 256, 256], paint: DARK },
  { at: [0, 1.122, .235], axes: rear, size: [.044, .022], on: 'sand', box: [0, 384, 512, 256], paint: SIGNAL },
  { at: [-.118, 1.626, .000], axes: [[0, 0, 1], [0, 1, 0]], size: [.046, .0115], on: 'petrol', box: [512, 384, 512, 128], paint: PALE },
  { at: [.118, 1.626, .000], axes: [[0, 0, -1], [0, 1, 0]], size: [.046, .0115], on: 'petrol', box: [512, 384, 512, 128], paint: PALE },
  { at: [.0785, 1.3885, -.15], axes: front, size: [.078, .0098], on: 'pearl', box: [512, 512, 512, 64], paint: DARK },
  { at: [-.0687, 1.3672, -.15], axes: front, size: [.0670, .0577], on: 'screen', box: [0, 640, 440, 380] },
  { at: onDevice(-.0205, .0059, .0716), axes: [way(0), way(1)], size: [.0416, .0394], on: 'pane', box: [512, 640, 401, 380] },
  { at: onDevice(-.0205, -.0222, .0731), axes: [way(0), way(1)], size: [.0420, .0085], on: 'rubber', box: [512, 580, 256, 52], paint: PALE },
  { at: onDevice(.0275, -.0084, .0894), axes: [way(0), DEVICE.aim.clone().transformDirection(device).toArray()], size: [.0190, .0031], on: 'machined', box: [772, 584, 248, 40], paint: DARK },
];

let page;
function printPage() {
  if (page) return page;
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = PAGE;
  page = new THREE.CanvasTexture(canvas);
  page.name = 'explorer print';
  page.flipY = false;
  page.anisotropy = 8;
  page.generateMipmaps = true;
  page.minFilter = THREE.LinearMipmapLinearFilter;
  const draw = () => { drawPage(canvas.getContext('2d')); page.needsUpdate = true; };
  draw();
  // The interface's own face, once it is there.
  document.fonts?.load?.('600 40px "Barlow Semi Condensed"').then(draw, () => {});
  return page;
}

function drawPage(c) {
  const face = (size, weight = 600) => { c.font = `${weight} ${size}px "Barlow Semi Condensed", "Arial Narrow", sans-serif`; };
  const text = (s, x, y, size, { align = 'left', weight = 600, space = 0 } = {}) => {
    face(size, weight); c.textAlign = align; c.textBaseline = 'middle'; c.letterSpacing = `${space}px`; c.fillText(s, x, y);
  };
  c.globalCompositeOperation = 'source-over';
  c.fillStyle = '#000'; c.fillRect(0, 0, ...PAGE);
  c.fillStyle = c.strokeStyle = '#f00';
  // name
  text('HALCYON', 14, 50, 84, { weight: 700, space: 10 });
  c.fillRect(16, 100, 128, 7);
  text('SURVEY  VII', 160, 104, 30, { space: 6 });
  text('EVA 07 · 4.2 kPa', 768, 64, 60, { align: 'center', space: 4 });
  // mission mark: a halcyon's wing over a horizon
  c.save(); c.translate(128, 256);
  c.lineWidth = 7; c.beginPath(); c.arc(0, 0, 112, 0, 7); c.stroke();
  c.lineWidth = 2.5; c.beginPath(); c.arc(0, 0, 98, 0, 7); c.stroke();
  c.beginPath(); c.arc(0, 0, 92, .32, Math.PI - .32); c.closePath(); c.fill();
  c.beginPath(); c.moveTo(-70, 4); c.quadraticCurveTo(-18, -6, 6, -62); c.quadraticCurveTo(18, -22, 72, -46);
  c.quadraticCurveTo(38, 0, -8, 12); c.quadraticCurveTo(-38, 18, -70, 4); c.fill();
  c.restore();
  // number
  text('07', 384, 206, 150, { align: 'center', weight: 700, space: 4 });
  c.fillRect(284, 292, 200, 8);
  // bottles
  for (const [x, gas, more] of [[512, 'O₂', '99.5 %'], [768, 'N₂', 'BACKUP']]) {
    text(gas, x + 20, 196, 104, { weight: 700 });
    c.fillRect(x + 20, 262, 216, 5);
    text(more, x + 20, 296, 42);
    text('300 BAR', x + 20, 344, 42);
  }
  // service hatch
  c.lineWidth = 11; c.lineJoin = 'round';
  c.beginPath(); c.moveTo(92, 424); c.lineTo(156, 536); c.lineTo(28, 536); c.closePath(); c.stroke();
  c.fillRect(86, 458, 12, 40); c.fillRect(86, 508, 12, 12);
  text('VENT BEFORE', 186, 448, 52, { space: 2 }); text('OPENING', 186, 504, 52, { space: 2 });
  text('SEE CARD 12', 186, 552, 30, { space: 3 });
  // helmet latch
  c.beginPath(); c.moveTo(536, 448); c.lineTo(574, 422); c.lineTo(574, 474); c.closePath(); c.fill();
  text('OPEN', 592, 450, 58, { space: 5 }); c.fillRect(752, 420, 6, 58); text('LOCK', 780, 450, 58, { space: 5 });
  c.beginPath(); c.moveTo(966, 448); c.lineTo(928, 422); c.lineTo(928, 474); c.closePath(); c.fill();
  // couplings
  text('H₂O', 610, 545, 44, { align: 'center', space: 3 }); text('O₂', 900, 545, 44, { align: 'center', space: 3 });
  // screens
  c.fillStyle = c.strokeStyle = '#0f0';
  const dim = (a) => { c.globalAlpha = a; };
  c.save(); c.translate(0, 640);
  text('SUIT', 24, 34, 34, { space: 4 }); text('07:42', 416, 34, 34, { align: 'right' });
  dim(.45); c.fillRect(24, 60, 392, 3); dim(1);
  const rows = [['O₂', .82, '82'], ['PWR', .67, '67'], ['CO₂', .18, '.18'], ['TEMP', .52, '21°']];
  rows.forEach(([name, v, s], i) => {
    const y = 104 + i * 54;
    dim(.8); text(name, 24, y, 34); dim(.22); c.fillRect(120, y - 11, 210, 20); dim(1); c.fillRect(120, y - 11, 210 * v, 20);
    text(s, 416, y, 40, { align: 'right', weight: 700 });
  });
  c.lineWidth = 4; c.beginPath();
  for (let x = 24; x <= 416; x += 2) { const t = (x - 24) % 98; const y = 336 - (t > 36 && t < 44 ? 34 : t >= 44 && t < 52 ? -16 : t > 64 && t < 80 ? 7 * Math.sin((t - 64) / 16 * Math.PI) : 0); x === 24 ? c.moveTo(x, y) : c.lineTo(x, y); }
  c.stroke(); c.restore();
  // the projector's: what it is throwing, or that it is at rest
  c.save(); c.translate(512, 640);
  dim(1); text('PROJECTOR', 20, 32, 38, { space: 3 }); c.beginPath(); c.arc(374, 31, 10, 0, 7); c.fill();
  dim(.4); c.fillRect(20, 60, 361, 3);
  const at = [118, 192], R = 88;
  c.lineWidth = 4; dim(1); c.beginPath(); c.arc(...at, R, 0, 7); c.stroke();
  c.lineWidth = 2.5; dim(.55);
  for (const k of [.36, .76]) { c.beginPath(); c.ellipse(...at, R * k, R, .38, 0, 7); c.stroke(); }
  for (const k of [-.56, 0, .56]) { const w = R * Math.sqrt(1 - k * k); c.beginPath(); c.ellipse(at[0] - Math.sin(.38) * k * R, at[1] + Math.cos(.38) * k * R, w, w * .22, .38, 0, Math.PI); c.stroke(); }
  dim(1); c.beginPath(); c.arc(at[0] + 34, at[1] - 30, 8, 0, 7); c.fill();
  text('0.47', 381, 126, 66, { align: 'right', weight: 700 }); dim(.7); text('FOCUS  M', 381, 172, 27, { align: 'right', space: 1 });
  dim(1); text('92', 381, 236, 66, { align: 'right', weight: 700 }); dim(.7); text('BEAM  %', 381, 282, 27, { align: 'right', space: 1 });
  for (let i = 0; i < 24; i++) { dim(i < 22 ? .9 : .2); c.fillRect(20 + i * 15.2, 330, 9, 30); }
  c.globalCompositeOperation = 'lighter'; c.fillStyle = c.strokeStyle = '#00f';
  dim(1); c.lineWidth = 7; c.lineCap = 'round';
  c.beginPath(); c.arc(200, 168, 44, -Math.PI / 2 + .62, Math.PI * 1.5 - .62); c.moveTo(200, 108); c.lineTo(200, 160); c.stroke();
  text('STANDBY', 203, 268, 40, { align: 'center', space: 6 });
  c.restore();
  // its keys, and what is cut into the head
  c.save(); c.translate(512, 0); c.fillStyle = c.strokeStyle = '#f00'; c.lineWidth = 5; c.lineJoin = 'round';
  c.beginPath(); c.moveTo(52, 591); c.lineTo(30, 606); c.lineTo(52, 621); c.closePath(); c.stroke();
  c.beginPath(); c.arc(128, 606, 15, 0, 7); c.stroke();
  for (const y of [595, 606, 617]) c.fillRect(196, y - 2, 34, 5);
  c.translate(-512, 0);
  text('HALCYON  PJ-4', 896, 604, 33, { align: 'center', space: 1 });
  c.restore(); c.globalAlpha = 1;
}

/** The suit's one material. Its light is set by the body that wears it. */
export function explorerSuitMaterial() {
  const light = { fill: { value: new THREE.Vector3() }, rim: { value: new THREE.Vector3() }, sky: { value: new THREE.Vector3() }, gnd: { value: new THREE.Vector3() }, sun: { value: 1 }, room: { value: 0 }, cloud: { value: 0 }, wet: { value: new THREE.Vector4() }, land: { value: new THREE.Color(0, 0, 0) }, share: { value: new THREE.Color(1, 1, 1) },
    bent: { value: new THREE.Vector4() }, heat: { value: new THREE.Vector4() }, lit: { value: 0 }, tint: { value: new THREE.Color(1, 1, 1) }, beam: { value: new THREE.Vector4() } };
  const material = new THREE.MeshStandardMaterial({ roughness: .6, metalness: 0 });
  material.name = 'explorer suit';
  material.userData.light = light;
  const port = webgpuPort('explorer-suit');
  if (port) {
    material.normalMap = suitTextiles();
    material.userData.print = printPage();
    port(material);
  } else {
    // The WebGL renderer has the plain colours, laid on by paintForWebGL.
    material.vertexColors = true;
  }
  return material;
}

/** The gloves are lit as the suit is, and have pictures of their own. */
export function explorerGloveMaterial(suit) {
  const material = new THREE.MeshStandardMaterial({ roughness: .6, metalness: 0 });
  material.name = 'explorer glove';
  material.userData.light = suit.userData.light;
  const port = webgpuPort('explorer-suit');
  if (port) {
    material.normalMap = suitTextiles();
    material.userData.print = suit.userData.print;
    material.userData.glove = glovePictures();
    port(material);
  } else material.vertexColors = true;
  return material;
}

/** Flat colours for the renderer that has no port of the suit. */
export function paintForWebGL(geometry) {
  const kind = geometry.getAttribute('kind'), color = new Float32Array(kind.count * 3);
  for (let i = 0; i < kind.count; i++) {
    const s = STUFF[Math.round(kind.getX(i) * 255)], open = .35 + .65 * kind.getW(i);
    for (let k = 0; k < 3; k++) color[i * 3 + k] = s[k + 1] * open;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 3));
}
