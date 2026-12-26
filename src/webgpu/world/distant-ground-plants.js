// The ferns, weeds and tufts of the ground from where the CPU's meshes of them end
// (plant-field.js) to where the last is a few pixels tall. From a ship they
// are what a clearing or the floor of a wood is seen to be covered with.
import * as THREE from 'three';
import { DistantPlants } from './distant-plants.js';
import { HOLD, KINDS, PARTS, SHOW_PASS, SOW_PASSES, THIN, TILE, WORK } from './distant-ground-plants-wgsl.js';
import { CELL } from '../../plant-placement.js';
import { CARD_HEAD, CARD_KINDS, CARD_MODELS, CARD_ROW, CARD_SPLIT, CARD_TIERS, cardTexels } from '../../plant-cards.js';
import { fieldFootprints } from '../../vegetation/plant-footprints.js';

const RECIPE = {
  name: 'distant ground plants', passes: SOW_PASSES, show: SHOW_PASS, kinds: KINDS, parts: PARTS, work: WORK,
  cell: CELL, tile: TILE, hold: HOLD, ...THIN, fade: 0.62, near: 1.8, share: 0.34, lead: 60, whole: 26, thin: 44, crowns: 2, rush: [24, 8],
  fulls: CARD_KINDS.map(({ full }) => full), ends: CARD_KINDS.map(({ end }) => end),
  tell(planet, page, F, o) {
    const t0 = planet.palU ? planet.palU.t0 : planet.hasLiquid ? planet.seaLevel : -planet.contAmp * 0.85, { snow, snowLine, capLat } = planet.pal, whole = new Int32Array(F.buffer, F.byteOffset);
    F[o] = planet.seaLevel; F[o + 1] = t0; F[o + 2] = planet.hAmp * 1.15 - t0; F[o + 3] = planet.landTCurve;
    [page.ux, page.uy, page.uz].forEach((d, k) => { const metres = d * planet.R; whole[o + 4 + k] = Math.floor(metres); F[o + 8 + k] = metres - Math.floor(metres); });
    F[o + 12] = snowLine; F[o + 13] = planet.hAmp * 0.1; F[o + 14] = capLat; F[o + 15] = snow && snowLine < 1e8 ? 1 : 0;
  },
};

export class DistantGroundPlants extends DistantPlants {
  constructor(planet, { scale = 1 } = {}) {
    super(planet, RECIPE, { scale }); this.scale = scale; this.end = RECIPE.end * scale; this.meshes = [];
    this.field = { planet, radius: this.end, origin: new THREE.Vector3(), revision: 0, contactReach: 0, data: new Float32Array(16), contact: new Float32Array(16) };
  }

  /**
   * @param cards   { models, corners }: plant-cards.js's table as the tool wrote it
   * @param looks   by the name of a kind: what its colour is times the picture's, how it sways, and the band from its mesh to its cards
   */
  publish(cards, looks) {
    const { models, corners } = cards, height = Math.ceil(cardTexels(corners.length / 32) / CARD_ROW), data = new Float32Array(4 * CARD_ROW * height); data.set(corners, 4 * CARD_MODELS * CARD_HEAD);
    const table = this.table ??= new THREE.DataTexture(data, CARD_ROW, height, THREE.RGBAFormat, THREE.FloatType); let nearest = Infinity;
    models.forEach((model, k) => {
      const kind = CARD_KINDS.find(({ id }) => id === model.id), number = kind.first + model.variant * CARD_TIERS.length + model.tier, look = looks[model.id], o = 4 * CARD_HEAD * number, near = look.band;
      if (number !== k) throw new Error('the cards are out of order'); nearest = Math.min(nearest, near[0]);
      table.image.data.set([model.first, model.cards, look.sway, 0, ...(model.tier ? CARD_SPLIT : near), ...(model.tier ? [0, 0] : CARD_SPLIT), ...model.tint.map((v, i) => v * (look.tone[i] ?? look.tone)), 0], o);
    });
    table.needsUpdate = true;
    // (each plant's own band is ragged by a quarter of its width either way)
    const wide = 0.26 * (CARD_SPLIT[1] - CARD_SPLIT[0]); this.ranges = [[Math.max(0, nearest - 3), CARD_SPLIT[1] + wide], [CARD_SPLIT[0] - wide, this.end]];
    return table;
  }

  grow(material) {
    this.meshes = CARD_TIERS.map(({ cards }, tier) => {
      const at = new Float32Array(cards * 12), index = new Uint16Array(cards * 6);
      for (let c = 0; c < cards; c++) for (let k = 0; k < 4; k++) { at[c * 12 + k * 3] = c; at[c * 12 + k * 3 + 1] = k; index.set([0, 1, 2, 0, 2, 3].map((v) => c * 4 + v), c * 6); }
      const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(at, 3)).setIndex(new THREE.BufferAttribute(index, 1));
      geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 0.4); const mesh = new THREE.InstancedMesh(geometry, material, 1);
      mesh.name = 'ground plants:' + tier; mesh.visible = mesh.frustumCulled = mesh.castShadow = false; mesh.receiveShadow = true;
      Object.assign(mesh.userData, { vegetationKind: 'understory', distant: this, treePick: 0, stageScale: [tier, ...this.ranges[tier], this.scale] }); this.planet.group.add(mesh); return mesh;
    });
  }

  show(ground, eye, alt, origin) {
    const wanted = alt < this.end && this.meshes.length > 0;
    if (wanted) { this.floor = eye.length() - alt; this.update(ground, eye); this.field.origin.copy(origin); fieldFootprints(this.field); }
    for (const mesh of this.meshes) { mesh.position.copy(origin); mesh.count = 1; mesh.visible = wanted && Boolean(this.device); }
  }

  // all kinds in one go, which are drawn alike
  gather(...asked) {
    const spans = super.gather(...asked); this.all ??= [{ first: 0, runs: 0, trees: 0 }]; const [all] = this.all; all.runs = all.trees = 0;
    for (const { runs, trees } of spans) { all.runs += runs; all.trees += trees; } return this.all;
  }

  dispose() {
    super.dispose(); for (const mesh of this.meshes) { mesh.parent?.remove(mesh); mesh.geometry.dispose(); mesh.dispose(); } this.meshes = []; this.table?.dispose(); this.table = null;
  }
}
