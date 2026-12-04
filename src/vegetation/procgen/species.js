// Plant species as short text descriptions, one setting per line.
//
// Method and most of the built-in numbers are ported from Solstice
// (https://github.com/SamG-Coder/solstice, crates/solstice-procgen/src/foliage/
// species.rs and species/*.species), MIT License, Copyright (c) Sam G.
// The format is Solstice's; `leaves` is changed for this engine: the last
// level of shoots carries alpha-cut sprig cards (a twig with its leaves painted
// in the atlas) instead of one mesh per leaf, so its keys describe cards.
//
//   height 11                                  trunk length, metres
//   trunk radius=0.24 flare=0.6 gnarl=0.05     base radius, root buttress, wander
//   crown round | cone | even | profile a b c  length of the trunk's branches by height
//   bark oak                                   bark style painted in the atlas
//   level per_metre= span=a..b angle=a..b length= taper= radius= upturn= droop= gnarl= whorl= reach=
//   leaves card=broadleaf size=0.5 width=0.8 fold=0.45 cover=0.75 normals=0.5 lean=0.5 on=1 variants=a,b,c,d
//                                              on=2: the level before the sprigs carries cards too
//
// A level's shoots spiral round their parent at the golden angle (or grow in
// whorls); `angle` runs from the start of the span to its end; `reach` makes a
// level hang down to that height above the ground. The last level is never
// meshed as wood: its shoots are the sprigs that carry the cards.

const DEFAULT_LEVEL = {
  perMetre: 4, span: [0, 1], angle: [45, 45], length: 0.5, taper: 0.5, radius: 0.6,
  upturn: 0, droop: 0, gnarl: 0.3, whorl: 0, reach: 0,
};
const DEFAULT_LEAVES = {
  card: 'broadleaf', size: 0.5, width: 0.8, fold: 0.45, cover: 0.75, normals: 0.5, lean: 0.5, on: 1,
  variants: [0.4, 0.3, 0.2, 0.1],
};

function num(text, line) {
  const v = Number(text);
  if (!Number.isFinite(v)) throw new Error(`line ${line}: ${JSON.stringify(text)} is not a number`);
  return v;
}
function range(text, line) {
  const [a, b] = text.split('..');
  return b === undefined ? [num(a, line), num(a, line)] : [num(a, line), num(b, line)];
}

export function parseSpecies(text) {
  const s = {
    height: 10, trunkRadius: 0.2, flare: 0.4, trunkGnarl: 0.05, crown: { kind: 'round' },
    bark: 'oak', levels: [], leaves: { ...DEFAULT_LEAVES }, twigs: null,
  };
  text.split('\n').forEach((raw, index) => {
    const line = index + 1;
    const words = raw.split('#')[0].trim().split(/\s+/).filter(Boolean);
    if (!words.length) return;
    const [key, ...rest] = words;
    const pairs = () => rest.map((w) => {
      const at = w.indexOf('=');
      if (at < 0) throw new Error(`line ${line}: expected key=value, found ${w}`);
      return [w.slice(0, at), w.slice(at + 1)];
    });
    switch (key) {
      case 'height': s.height = num(rest[0], line); break;
      case 'trunk':
        for (const [k, v] of pairs()) {
          if (k === 'radius') s.trunkRadius = num(v, line);
          else if (k === 'flare') s.flare = num(v, line);
          else if (k === 'gnarl') s.trunkGnarl = num(v, line);
          else throw new Error(`line ${line}: unknown trunk setting ${k}`);
        }
        break;
      case 'crown':
        s.crown = rest[0] === 'profile'
          ? { kind: 'profile', points: rest.slice(1).map((v) => num(v, line)) }
          : { kind: rest[0] };
        break;
      case 'bark': s.bark = rest[0]; break;
      case 'level': {
        const l = { ...DEFAULT_LEVEL };
        for (const [k, v] of pairs()) {
          if (k === 'per_metre') l.perMetre = num(v, line);
          else if (k === 'span') l.span = range(v, line);
          else if (k === 'angle') l.angle = range(v, line);
          else if (k in l) l[k] = num(v, line);
          else throw new Error(`line ${line}: unknown level setting ${k}`);
        }
        s.levels.push(l);
        break;
      }
      case 'leaves':
        for (const [k, v] of pairs()) {
          if (k === 'card') s.leaves.card = v;
          else if (k === 'variants') s.leaves.variants = v.split(',').map((x) => num(x, line));
          else if (k in s.leaves) s.leaves[k] = num(v, line);
          else throw new Error(`line ${line}: unknown leaves setting ${k}`);
        }
        break;
      case 'twigs':
        for (const [k, v] of pairs()) {
          if (k === 'color') s.twigs = v.split(',').map((x) => num(x, line));
        }
        break;
      default: throw new Error(`line ${line}: unknown setting ${key}`);
    }
  });
  if (!s.levels.length) throw new Error('a species needs at least one level of shoots');
  return s;
}

// Branch length at x (0 bottom of the crown, 1 top) as a fraction of the longest.
export function crownEnvelope(crown, x) {
  x = Math.min(1, Math.max(0, x));
  switch (crown.kind) {
    case 'round': return Math.pow(Math.sin(Math.PI * (x * 0.85 + 0.12)), 0.7);
    case 'cone': return 1 - x * 0.85;
    case 'even': return 1 - x * 0.3;
    case 'profile': {
      const p = crown.points, n = p.length;
      if (!n) return 1;
      if (n === 1) return p[0];
      const f = x * (n - 1), i = Math.min(n - 2, Math.floor(f));
      return p[i] + (p[i + 1] - p[i]) * (f - i);
    }
    default: return 1;
  }
}

// Built-in species. Woody levels follow Solstice's files (oak, birch, fir,
// bush, willow) with fewer, longer shoots in the last levels so the sprig
// cards stay inside a game budget; ash and the frond palm are new.
export const SPECIES_TEXT = {
  // A young oak grown in the open: short flared trunk, broad round crown of crooked limbs.
  oak: `
height 10.5
trunk radius=0.26 flare=0.6 gnarl=0.05
crown round
bark oak
level per_metre=3.6 span=0.3..0.97 angle=72..44 length=0.5 radius=0.55 upturn=0.12 droop=0.05 gnarl=0.28
level per_metre=2.2 span=0.15..0.95 angle=44 length=0.44 radius=0.6 upturn=0.25 droop=0.1 gnarl=0.45
level per_metre=8 span=0.2..1 angle=50 length=0.36 taper=0.35 radius=0.6 upturn=0.3 droop=0.2 gnarl=0.6
leaves card=broadleaf size=0.56 width=0.86 fold=0.5 cover=0.8 normals=0.5 lean=0.45 variants=0.4,0.3,0.2,0.1
`,
  // An ash: taller and straighter than the oak, limbs climbing, crown higher and lighter.
  ash: `
height 13.5
trunk radius=0.25 flare=0.45 gnarl=0.035
crown profile 0.7 1 0.92 0.72 0.42
bark oak
level per_metre=3.0 span=0.38..0.97 angle=58..30 length=0.42 radius=0.55 upturn=0.2 droop=0.06 gnarl=0.22
level per_metre=2.0 span=0.18..0.95 angle=40 length=0.42 radius=0.6 upturn=0.3 droop=0.18 gnarl=0.38
level per_metre=8 span=0.25..1 angle=46 length=0.38 taper=0.3 radius=0.6 upturn=0.15 droop=0.3 gnarl=0.5
leaves card=broadleaf size=0.6 width=0.8 fold=0.45 cover=0.8 normals=0.5 lean=0.55 variants=0.35,0.35,0.22,0.08
`,
  // Aspen on Solstice's silver birch: tall slender pale trunk, steep limbs, fine hanging twigs.
  aspen: `
height 14
trunk radius=0.17 flare=0.3 gnarl=0.06
crown round
bark birch
level per_metre=3.2 span=0.35..0.98 angle=56..28 length=0.36 radius=0.5 upturn=0.22 droop=0.05 gnarl=0.3
level per_metre=2.6 span=0.2..0.95 angle=45 length=0.5 radius=0.5 droop=0.45 gnarl=0.4
level per_metre=7 span=0.2..1 angle=32 length=0.42 taper=0.3 radius=0.6 droop=0.6 gnarl=0.5
leaves card=round size=0.46 width=0.8 fold=0.4 cover=0.85 normals=0.5 lean=0.7 variants=0.35,0.35,0.22,0.08
`,
  // A fir after Solstice's: a straight leader with whorls of level branches drooping at their
  // ends, flattened side shoots, in a narrow cone.
  pine: `
height 17
trunk radius=0.24 flare=0.45 gnarl=0.015
crown cone
bark pine
level per_metre=6 span=0.12..0.99 angle=96..70 length=0.2 radius=0.4 upturn=0.12 droop=0.16 gnarl=0.12 whorl=5
level per_metre=8 span=0.05..0.97 angle=62 length=0.36 taper=0.4 radius=0.55 upturn=0.04 droop=0.12 gnarl=0.25
leaves card=needle size=0.6 width=0.95 fold=0.6 cover=0.95 normals=0.45 lean=0.7 on=2 variants=0.35,0.3,0.25,0.1
`,
  // A weeping willow after Solstice's: limbs that rise and arch over, letting down curtains
  // of withes that stop short of the grass.
  willow: `
height 6.2
trunk radius=0.44 flare=0.65 gnarl=0.11
crown profile 0.85 1 0.95 0.8 0.6
bark willow
level per_metre=1.8 span=0.36..0.98 angle=68..26 length=1.12 radius=0.6 upturn=0.3 droop=0.13 gnarl=0.24
level per_metre=1.5 span=0.22..0.98 angle=58..40 length=0.5 taper=0.3 radius=0.5 upturn=0.08 droop=0.3 gnarl=0.3
level per_metre=1.8 span=0.15..1 angle=62 length=2.9 taper=0.15 radius=0.42 droop=3 gnarl=0.05 reach=0.8
leaves card=frond size=0.62 width=0.55 fold=0.3 cover=0.9 normals=0.4 lean=1.6 variants=0.3,0.35,0.27,0.08
twigs color=0.2,0.175,0.055
`,
  // An alien palm: a slim ringed stem and a crown of long arching fronds.
  frond: `
height 7.5
trunk radius=0.19 flare=0.35 gnarl=0.09
crown even
bark ringed
level per_metre=24 span=0.93..1 angle=105..18 length=0.46 taper=0 radius=0.3 upturn=0.15 droop=1.1 gnarl=0.05
leaves card=frond size=0.95 width=1.05 fold=0.55 cover=0.97 normals=0.4 lean=1 variants=0.35,0.3,0.25,0.1
`,
  // A dense bush of many stems from the ground, after Solstice's.
  bush: `
height 0.25
trunk radius=0.05 flare=0.2 gnarl=0.1
crown even
bark beech
level per_metre=56 span=0..1 angle=72..14 length=4.0 radius=0.55 upturn=0.3 droop=0.3 gnarl=0.6
level per_metre=5.5 span=0.15..1 angle=46 length=0.42 radius=0.6 upturn=0.35 droop=0.15 gnarl=0.7
level per_metre=8 span=0.2..1 angle=44 length=0.5 taper=0.3 radius=0.6 upturn=0.4 droop=0.2 gnarl=0.8
leaves card=round size=0.4 width=1 fold=0.4 cover=0.95 normals=0.7 lean=0.4 variants=0.3,0.4,0.25,0.05
`,
};

const cache = new Map();
export function speciesByName(name) {
  if (!cache.has(name)) cache.set(name, parseSpecies(SPECIES_TEXT[name]));
  return structuredClone(cache.get(name));
}
