// Emit the exact game batch for freight.py. Run with Node from the repo root.
import { writeFileSync, mkdirSync } from 'node:fs';
import { createOutpostProps } from '../../../src/surface/props.js';
import { fitCargo } from '../../../src/station/hangar.js';

const dir='assets-src/station/build/';
mkdirSync(dir,{recursive:true});
const mesh=fitCargo(null,createOutpostProps({palette:'halcyon'}));
const {position, normal}=mesh.geometry.attributes;
for (const [name,data] of [['xyz',position.array],['norm',normal.array],['faces',mesh.geometry.index.array]]) {
  writeFileSync(dir+'freight.'+name,data);
}
console.log(position.count,'points');
