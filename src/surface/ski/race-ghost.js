// Those who ride along on skis, made of light: as ../race/show.js has them on a board, with the
// two skis and the two poles each a bone of its own.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { POSES } from '../explorer/glove.js';
import { HANDS, formsOf } from '../race/forms.js';
import { Ghost } from '../race/show.js';
import { Skier } from './stance.js';

const ONE = new Vector3(1, 1, 1), FIRST = HANDS + 2;
let forms = null;
/** { near, far }, fetched once. */
export function skiForms() {
  forms ||= formsOf(() => ['ski', 'ski', 'pole', 'pole'].map((name, k) => ({ name, place: new Matrix4(), bone: FIRST + k })), POSES.stick); forms.catch(() => { forms = null; }); return forms;
}
const SKIER = { Rider: Skier, across: new Quaternion(), extra: 6, lays({ skis, poles }, bones) { [...skis, ...poles].forEach(({ at, turn }, k) => { const b = bones[2 + k]; b.matrix.compose(at, turn, ONE); b.matrixWorldNeedsUpdate = true; }); } };
export class SkiGhost extends Ghost { constructor(show, made) { super(show, made, SKIER); } }
