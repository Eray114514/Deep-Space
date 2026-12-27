// The port's exterior, packed from what build.py left in assets-src/station/build.
//   node tools/blender/tianque/pack.mjs [package ...] [fittings]
import { readFileSync, mkdirSync } from 'node:fs';
import { packFittings, packStation } from '../station-pack.mjs';

const dir='assets-src/station/build/';
const manifest=JSON.parse(readFileSync(dir+'manifest.json','utf8'));
// Split the orbit silhouette from the service decks and berth facades.
// None of the per-part files requires an external texture URL.
mkdirSync('assets/station',{recursive:true});
const packages = {
  crown:['Spindle_Shell','Equator_Shell'],
  orbital:['Works_Shell','Residence_Shell','Passenger_Shell','Capital_Shell','Freight_Shell','A01_Shell','B01_Shell'],
  interchange:['Spindle_Trim'],
  commercial:['Equator_Trim'],
  residential:['Residence_Trim'],
  industrial:['Works_Trim'],
  terminals:['Passenger_Trim','Capital_Trim','Freight_Trim','Train_Trim'],
  a01:['A01_Trim','LeafL_Trim','LeafR_Trim','LeafLockL_Trim','LeafLockR_Trim'],
  b01:['B01_Trim'],
  districts:Object.keys(manifest).filter(key=>/^District\d+[BMF]$/.test(key)),
  kit:Object.keys(manifest).filter(key=>key.startsWith('Kit') && manifest[key][1]),
};
const only=process.argv.slice(2);
for (const [label,entries] of Object.entries(packages)) {
  if (only.length && !only.includes(label)) continue;
  await packStation('assets/station/'+label+'.glb','Tianque',dir,manifest,entries,{
    // The locks and the catalogue are met at arm's length.
    grain:name=>/^([AB]01|Leaf|District|Kit)/.test(name) ? [1024,2048,1024] : [256,16,1024],
    // Fitted armour is cut into real sheets and takes no drawn seals.
    seals:name=>!/^([AB]01|Kit)/.test(name),
  });
}
// The terminals and the two locks. The rest of the port wears plating from
// the catalogue.
if (!only.length || only.includes('fittings')) {
  packFittings('assets/station/kit.bin',['Passenger','Capital','Freight','A01','B01'].map(name=>[dir+name+'.kit',0]));
}
