// Cross-sections of the elevator interchange and local service machinery.
// Keep individual polygons so Blender can weld the returns before beveling.
import { writeFileSync, mkdirSync } from 'node:fs';
import { Fabricator, P } from './fabrication.js';
import { spindle } from './spine.js';
import { apron, heavyApron, leaf, latch } from './apron.js';
import { A01, B01 } from '../../../src/station/port.js';

const dir = 'assets-src/station/build';
mkdirSync(dir, {recursive:true});
writeFileSync(dir+'/palette.json',JSON.stringify({P,A01,B01}));
for (const [name,build] of Object.entries({Spindle:spindle,A01:apron,B01:heavyApron,LeafL:leaf,LeafR:leaf,LeafLockL:latch,LeafLockR:latch})) {
  for (const detail of name.startsWith('Leaf') ? [true] : [false,true]) {
    const id=name+(detail ? '_Trim' : '_Shell');
    const f=new Fabricator(id,detail);
    build(f);
    // Small fasteners and drawn tubing have their final profiles already.
    writeFileSync(dir+'/'+id+'.formed',String(f.formedCorners ?? f.pos.length/3));
    const attrs = new Float32Array(f.pos.length/3*9);
    for (let i=0;i<attrs.length/9;i++) {
      attrs.set(f.pos.slice(i*3,i*3+3),i*9);
      attrs.set(f.coats.slice(i*4,i*4+4),i*9+3);
      attrs.set(f.uv.slice(i*2,i*2+2),i*9+7);
    }
    writeFileSync(dir+'/'+id+'.raw',new Uint8Array(attrs.buffer));
    writeFileSync(dir+'/'+id+'.sizes',new Uint16Array(f.sizes));
  }
}
