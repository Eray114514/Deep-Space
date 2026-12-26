// What ARGALI and STORK are made of. The models carry a finish number per
// vertex and nothing else about colour (tools/blender/rover/export.py), so a
// paint is changed here and the models stay as they are.
//
//   [sRGB, metalness, roughness, { grain, relief, wear, bare, dust, lamp }]
//
// relief  what a hand would feel: [kind, pitch in metres, height in millimetres]
// wear    how readily proud edges lose their finish; bare: what is under it
// dust    how much of the ground it takes on
// lamp    which of the lamp levels lights it (LAMPS)
export const RELIEF = { none: 0, grain: 1, brushed: 2, weave: 3, hide: 4, pitted: 5 };
export const LAMPS = ['none', 'head', 'work', 'tail', 'amber', 'cabin', 'legend', 'plume'];

const peel = ['grain', .010, .05];
const cast = ['grain', .0042, .11];
const moulded = ['grain', .0026, .10];
const pitted = ['pitted', .0012, .045];
const hide = ['hide', .0021, .11];
const softened = ['hide', .0017, .06];              // the skin of a foam pad, embossed finer than hide

const FINISHES = {
  // outside
  shell: ['777264', 0, .36, { relief: peel, wear: .62, bare: 'primer', dust: 1 }],
  tank: ['8d8a81', 0, .42, { relief: peel, wear: .55, bare: 'primer', dust: .8 }],
  graphite: ['34373a', .15, .47, { relief: cast, wear: .55, bare: 'alloy', dust: .95 }],
  deck: ['3b3e41', .2, .60, { relief: moulded, wear: .8, bare: 'alloy', dust: 1.1 }],
  'dark steel': ['4b4d50', .85, .42, { relief: ['brushed', .0016, .03], wear: .7, bare: 'alloy', dust: .9 }],
  steel: ['96989a', .95, .32, { relief: ['brushed', .0012, .03], wear: .2, bare: 'alloy', dust: .7 }],
  'hot steel': ['62564c', .95, .36, { relief: ['brushed', .0016, .04], wear: .4, bare: 'alloy', dust: .2 }],
  burnt: ['221e1c', .55, .62, { relief: cast, wear: .3, bare: 'alloy', dust: .2 }],
  rod: ['a9adb1', 1, .17, { dust: .25 }],
  cable: ['4a4b4d', .75, .46, { relief: ['brushed', .003, .3], dust: .4 }],
  ochre: ['b06a20', 0, .36, { relief: peel, wear: .75, bare: 'primer', dust: .85 }],
  seal: ['0d0e0f', 0, .78, { relief: moulded, dust: .8 }],
  frit: ['0a0b0c', 0, .24, { dust: .5 }],
  rubber: ['191a1a', 0, .72, { relief: moulded, dust: .9 }],
  web: ['232527', 0, .52, { relief: cast, wear: .3, bare: 'pale', dust: .85 }],
  tread: ['1f2020', 0, .80, { relief: cast, wear: .5, bare: 'pale', dust: 1.15 }],
  rim: ['5a5d60', .72, .40, { relief: cast, wear: .55, bare: 'alloy', dust: .62 }],
  rope: ['6d6a60', 0, .88, { relief: ['weave', .004, .5], dust: .8 }],
  olive: ['54554a', 0, .84, { relief: ['weave', .0032, .25], dust: .9 }],
  webbing: ['a4642a', 0, .84, { relief: ['weave', .0036, .3], dust: .5 }],
  belt: ['a4642a', 0, .80, { relief: ['weave', .0030, .25], dust: .1 }],
  print: ['d2cfc6', 0, .60, { dust: .8 }],
  stencil: ['26282b', 0, .62, { dust: .8 }],
  lens: ['10161a', .2, .08, { dust: .35 }],
  // inside
  panel: ['5b5c5a', 0, .56, { relief: pitted, wear: .35, bare: 'pale', dust: .08 }],
  trim: ['303132', 0, .70, { relief: softened, dust: .08 }],
  liner: ['85817a', 0, .84, { relief: ['weave', .0024, .16], dust: .05 }],
  cage: ['3a3d40', .15, .46, { relief: peel, wear: .18, bare: 'alloy', dust: .06 }],
  leather: ['37322e', 0, .60, { relief: hide, wear: .12, bare: 'pale', dust: .05 }],
  suede: ['474846', 0, .92, { relief: ['weave', .0021, .14], dust: .05 }],
  weave: ['363a3c', 0, .88, { relief: ['weave', .0030, .3], dust: .05 }],
  stitch: ['9c7f58', 0, .74, {}],
  // lamps
  lamp: ['eaf2ff', 0, .3, { lamp: 'head' }],
  'lamp warm': ['ffd9a0', 0, .3, { lamp: 'work' }],
  'lamp red': ['ff2412', 0, .3, { lamp: 'tail' }],
  'lamp amber': ['ff8a1c', 0, .3, { lamp: 'amber' }],
  'lamp green': ['3cff7a', 0, .3, { lamp: 'amber' }],
  'lamp back': ['eaf2ff', 0, .3, { lamp: 'plume' }],   // (the car burns nothing: its last level is for going backwards)
  strip: ['ffe9cf', 0, .4, { lamp: 'cabin' }],
  plume: ['3c474f', 0, .7, { lamp: 'plume' }],      // the injector: dark when it is out
};

// Instruments and controls: small machined, moulded and printed parts.
const METAL = { relief: ['brushed', .0012, .02], wear: .15, bare: 'alloy', dust: .03 };
const SOFT = { relief: moulded, dust: .04 };
const LIT = { lamp: 'legend' };
const small = (more, list) => { for (const [name, hex, metal, rough, relief] of list) FINISHES[name] = [hex, metal, rough, relief ? { ...more, relief } : more]; };
small(METAL, [
  ['magnesium', '565a5c', .62, .40, cast], ['case', '2a2d2f', 0, .44, pitted], ['plate', '6b7479', .83, .32], ['machined', 'b4b8b9', .91, .28], ['brightcut', 'd8d9d4', .94, .2],
  ['copper', 'b37542', .82, .32], ['crown', '3a4044', .7, .34], ['press', '3a3d3e', 0, .50, pitted], ['iron', '3c444a', .5, .42], ['nickel', '636667', .86, .32],
  ['alloy', 'a0a5a3', .88, .3], ['edge', 'cdd2d0', .95, .24], ['piston', 'd8dcde', 1, .16], ['brass', 'b98044', .79, .32], ['ink', '23292e', .3, .44], ['onyx', '15191c', .2, .46],
]);
small(SOFT, [
  ['face', '15181a', 0, .56], ['charcoal', '0d1012', 0, .46], ['knob', '2b2c2c', 0, .60, pitted], ['potting', '101317', 0, .66], ['wheel', '2a2a2a', 0, .58, softened], ['void', '060708', 0, .6],
  ['enamel', 'b9762a', 0, .42], ['sun', 'b9762a', 0, .45], ['clay', 'b9762a', 0, .45], ['fibre', '1c2022', .1, .42], ['mold', '2b2c2c', 0, .6],
  ['filter', '081218', 0, .16], ['oled', '081317', 0, .16], ['quartz', '10161a', 0, .1], ['red', '8a1a14', 0, .34], ['salt', '8f8b81', 0, .5], ['chalk', 'c9c6ba', 0, .5], ['dove', '7d827f', 0, .5], ['lug', '1f2021', 0, .7],
]);
small(LIT, [
  ['frost', 'dae6ea', 0, .5], ['lit marker', 'b5d8e2', 0, .5], ['inked', 'cfd3ce', 0, .5], ['beam', 'b7eeff', 0, .5], ['aqua', '5dcadb', 0, .5], ['muted', '7eabb7', 0, .5], ['scale', '577883', 0, .5],
  ['safe', 'c4e6d3', 0, .5], ['vermilion', 'fe5a1e', 0, .5], ['caution', 'ffa15a', 0, .5], ['indicator', 'ffad62', 0, .5], ['speed', 'eef3e9', 0, .5], ['redline', 'dc421b', 0, .5], ['pips', '98f5fa', 0, .5],
  ['lowlight', '32505f', 0, .5], ['LCD dark', '0d1417', 0, .3], ['backlit', '18424a', 0, .4], ['white', 'dcf0f6', 0, .4], ['day', 'c2dcec', 0, .4], ['amber', 'ff7a1c', 0, .4], ['stop', 'ff2a14', 0, .4],
  ['ice', '83d9f2', 0, .4], ['warn', 'ffb732', 0, .4],
]);
// Panes and displays have materials of their own; these only fill their place in the table.
for (const name of ['glass', 'clear', 'canopy', 'screen']) FINISHES[name] = ['10161a', 0, .1, {}];

const linear = (hex) => [0, 2, 4].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; });
const BARE = { none: 0, alloy: 1, primer: 2, pale: 3 };

/** Three rows of four numbers for every finish the file names, in its order. */
export function finishTable(names) {
  const rows = [];
  for (const name of names) {
    const [hex, metal, rough, more = {}] = FINISHES[name] || (() => { throw new Error('ROVER: no finish called ' + name); })();
    const { relief = ['none', 1, 0], wear = 0, bare = 'none', dust = 0, lamp = 'none' } = more;
    rows.push([...linear(hex), metal], [rough, relief[1], relief[2] / 1000, wear], [dust, LAMPS.indexOf(lamp), BARE[bare], RELIEF[relief[0]]]);
  }
  return rows;
}
