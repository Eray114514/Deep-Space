// Compare the projected area after bilinear filtering, not the number of
// opaque texel centres. A tree can be seen from any of its directions.
import assert from 'node:assert/strict';
import { Color } from 'three';
import { buildTreeSpecies, disposeTreeSpecies } from '../src/vegetation/tree-species.js';
import { treeImpostors } from '../src/vegetation/tree-impostor.js';
import { IMPOSTOR_FRAME, IMPOSTOR_GRID } from '../src/vegetation/tree-picture.js';

const trees = buildTreeSpecies({ seed: 'LOD-CHECK-lush', intSeed: 42421, type: 'lush' }, {
  canopy: new Color(.18,.34,.14), canopy2: new Color(.14,.28,.16), trunk: new Color(.24,.16,.11),
});
const atlas = treeImpostors(trees);
function area(tile, x, y, level) {
  const { data, width } = atlas.color.mipmaps[level];
  const n = IMPOSTOR_FRAME >> level;
  const start = ((tile.y0 >> level) + y*n)*width + (tile.x0 >> level) + x*n;
  const alpha = (i,j) => i<0 || j<0 || i>=n || j>=n ? 0 : data[(start+j*width+i)*4+3];
  let hits = 0;
  const samples = level ? 4 : 2;
  for (let j=-1;j<n;j++) for (let i=-1;i<n;i++) {
    const a=alpha(i,j), b=alpha(i+1,j), c=alpha(i,j+1), d=alpha(i+1,j+1);
    if (Math.max(a,b,c,d)<128) continue;
    for (let v=.5/samples;v<1;v+=1/samples) for (let u=.5/samples;u<1;u+=1/samples) {
      if (((1-u)*a+u*b)*(1-v)+((1-u)*c+u*d)*v >= 127.5) hits++;
    }
  }
  return hits / (n*samples)**2;
}
const ratios = [[],[],[],[]];
for (const tile of atlas.sets) {
  assert.ok(Number.isFinite(tile.crownOffset) && Math.abs(tile.crownOffset) < tile.ball[1]);
  for (let j=0;j<IMPOSTOR_GRID;j++) for (let i=0;i<IMPOSTOR_GRID;i++) {
    const ref = area(tile,i,j,0);
    assert.ok(ref>0);
    for (let l=1;l<4;l++) ratios[l].push(area(tile,i,j,l)/ref);
  }
}
for (let l=1;l<4;l++) {
  const r = ratios[l].sort((a,b)=>a-b);
  const err = r.reduce((s,n)=>s+Math.abs(n-1),0)/r.length;
  assert.ok(err < [0,.015,.015,.032][l], `Filtered canopy area drift at mip ${l}: ${err}`);
  console.log('Tree mip',l,r.length,'views, mean abs error',err,'p05/median/p95',
    [.05,.5,.95].map(q=>r[Math.floor(q*r.length)]));
}
disposeTreeSpecies(trees);
