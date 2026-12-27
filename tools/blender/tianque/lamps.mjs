// Where the lamps of the great assemblies stand: assets/station/lamps.bin, for
// src/station/far-lamps.js. Run after pack.mjs, whose files it reads.
import { farLit } from '../../../src/station/far-lamps.js';
import { packLamps } from '../station-pack.mjs';

await packLamps('assets/station/lamps.bin',['interchange','commercial','residential','industrial','terminals'].map(file=>`assets/station/${file}.glb`),name=>{
  if (!farLit.test(name)) throw new Error('unknown assembly '+name);
  return name.startsWith('Residence') ? 1 : name.startsWith('Train') ? 2 : 0;
});
