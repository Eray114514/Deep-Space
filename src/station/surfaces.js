import * as THREE from 'three';
import { makeRng } from '../rng.js';

// Glazing only. RG hold department temperature and occupancy, A integrates
// the actual lit area of each room. Nothing from this chart affects paint.
export function windowTexture() {
  const size = 1024;
  const rand = makeRng('tianque:windows');
  const data = new Uint8Array(size*size*4);
  // A floor has shared illumination. Group adjacent rooms into suites
  // with common blinds, dark service bays and sometimes a lit ceiling.
  for (let y=0;y<size;y+=16) {
    let light=0, sill=0, bulkhead=0, warmth=0;
    const corridor = rand()<.17;
    const luminance = corridor ? .61+rand()*.28 : .09+rand()**2*.55;
    for (let x=0;x<size;x+=16) {
      const start = x===0 || rand()<.21;
      if (start) {
        warmth = 184+rand()*46;
        light = rand()<(corridor ? .14 : .41) ? .017 : .56+rand()*.44;
        sill = corridor ? 5 : 2+Math.floor(rand()*6);
        bulkhead = rand()<.19 ? 4 : 0;
      }
      const gain = luminance*light*(.63+rand()*.37);
      const screen = rand()<.23 ? 1+Math.floor(rand()*5) : 0;
      for (let j=0;j<16;j++) for (let i=0;i<16;i++) {
        const key = (y+j)*size+x+i;
        data[key*4] = warmth;
        data[key*4+1] = light*137;
        const bay = i>=(start ? 3 : 1) && i<15-bulkhead && j>=sill && j<13;
        const ceiling = j===11 && i>2 && i<13;
        const shade = j<sill+screen || (i===7 && !corridor) ? .23 : 1;
        const value = (ceiling ? 1.31 : .34+.042*j)*shade;
        data[key*4+3] = bay ? Math.min(255,gain*value*255) : 0;
      }
    }
  }
  const tex = new THREE.DataTexture(data,size,size);
  tex.name = 'Tianque / glazing';
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// Legends use the same material pass as the gate. The large identification
// marks are drawn as slotted stencils to keep typographic weight constant.
export function signs() {
  const c=document.createElement('canvas');
  c.width=1024;
  c.height=2048;
  const g=c.getContext('2d');
  const bone='#c2bfb4', amber='#ba7d4a', dark='#343938';
  const rand=makeRng('tianque:stencil');
  function text(s,x,y,size,color=bone) {
    g.fillStyle=color;
    g.font='600 '+size+'px Arial, sans-serif';
    g.textAlign='left';
    g.fillText(s,x,y);
  }
  function line(x,y,w,h,color=bone) {
    g.fillStyle=color;
    g.fillRect(x,y,w,h);
  }
  function fill(pts,color=bone) {
    g.beginPath();
    for (const [x,y] of pts) g.lineTo(x,y);
    g.closePath();
    g.fillStyle=color;
    g.fill();
  }
  function number(x,y) {
    g.save();
    g.translate(x,y);
    fill([[0,61],[61,0],[339,0],[400,61],[400,463],[339,524],[61,524],[0,463]]);
    fill([[70,96],[98,68],[302,68],[330,96],[330,428],[302,456],[98,456],[70,428]],'#475456');
    fill([[436,125],[554,0],[650,0],[650,524],[569,524],[569,94],[503,167],[436,167]]);
    fill([[27,401],[319,22],[358,58],[67,450]]);
    for (const x of [193,606]) line(x,0,9,524,'#475456');
    g.restore();
  }
  for (let i=0;i<8;i++) {
    g.save();
    g.translate(0,i*256);
    line(0,0,1024,256,dark);
    if (i===0 || i===7) {
      g.scale(1,.25);
      line(0,0,1024,1024,'#475456');
      line(76,110,171,97,amber);
      text(i===0 ? ' A ' : ' B ',110,188,82,dark);
      text(i===0 ? 'BERTH' : 'XL  BERTH',304,185,69);
      number(77,263);
      for (let j=0;j<20;j++) line(852,259+j*27,j%5===0 ? 87 : 37,5);
      line(73,850,860,6);
      text(i===0 ? '096    ×    044      /     TQ    1A' : '360    ×    160      /     TQ    1B',78,925,43);
    } else if (i===1) {
      g.scale(1,.25);
      line(0,0,1024,1024,'#8e4a2e');
      fill([[172,143],[280,143],[522,401],[762,143],[861,143],[861,251],[523,615],[172,251]]);
      text('SERVICE',154,836,157);
    } else if (i<5) {
      text('ABC'[i-2],57,214,222,amber);
      line(255,32,5,190);
      text('T I A N Q U E',319,122,84);
      text('R H E A     /     O R B I T A L',326,194,41);
    } else if (i===5) {
      fill([[62,83],[133,195],[206,83]],amber);
      text('KEEP   CLEAR',247,173,110);
    } else {
      line(35,51,14,145,amber);
      text('TIANQUE',86,177,150);
      line(797,54,104,10);
      text('TQ',794,143,69);
      text('RHEA',799,191,34);
    }
    g.restore();
    // Occasional missing ink, independent of the dimensions of the sign.
    g.save();
    g.translate(0,i*256);
    for (let j=0;j<1300;j++) {
      const px=rand()*1024, py=rand()*256;
      line(px,py,rand()**3*16+1,.4+rand()**3,'rgba(24,18,14,'+rand()*.21+')');
    }
    g.restore();
  }
  const tex=new THREE.CanvasTexture(c);
  tex.name='Tianque / apron signage';
  tex.anisotropy=4;
  return tex;
}
