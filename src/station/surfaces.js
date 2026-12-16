import * as THREE from 'three';
import { makeRng } from '../rng.js';

// A secondary metric chart for assemblies spanning many hull sheets.
// Each texel covers 12 m. Store reflectance, two signed edge slopes and
// the occupied fraction of a whole gallery. Filter in linear space.
export function districtTexture() {
  const width = 1024, height = 512;
  const data = new Uint8ClampedArray(width*height*4);
  const rand = makeRng('tianque:service-decks');
  for (let y = 0; y < height;) {
    const h = Math.min(height-y, 14+Math.floor(rand()*30));
    const pitch = 23+Math.floor(rand()*38);
    for (let x = 0; x < width;) {
      const w = Math.min(width-x, Math.round(pitch*(.64+rand()*.78)));
      const tone = 137+rand()*65;
      const inset = rand() < .29;
      const deep = inset && rand()<.42;
      const edge = rand() < .5 ? 2 : h-6;
      const occupied = rand() < .32 ? .06 : .42+rand()*.58;
      const step = 5+Math.floor(rand()*8);
      for (let j = 0; j < h; j++) {
        const row = ((y+j)*width+x)*4;
        const office = occupied*(rand()<.22 ? .40 : .68+.32*rand());
        for (let i = 0; i < w; i++) {
          const k = row+i*4;
          const duct = inset && j>=edge && j<edge+4 && i>2 && i<w-3;
          const rib = (i-3)%step===0;
          const base = duct ? (rib ? 136 : deep ? 37 : 68) : tone;
          data[k] = !i || !j ? 60 : (i===1 || j===1 ? 1.16 : 1)*base;
          data[k+1] = i===1 ? 42 : i===w-1 ? 207 : 128;
          data[k+2] = j===1 ? 60 : j===h-1 ? 193 :
            duct && !rib ? (j===edge ? 208 : j===edge+3 ? 48 : 128) : 128;
          data[k+3] = i && j && !rib ? office*(172+rand()*52) : 0;
        }
      }
      x += w;
    }
    y += h;
  }
  const tex = new THREE.DataTexture(new Uint8Array(data.buffer),width,height);
  tex.name = 'Tianque / district relief';
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// Linear tile. R = coating value including cavity occlusion, GB = joint
// slopes. Alpha is an independent, mip-filtered array of inhabited decks.
// Generate on typed arrays, so this also runs in the geometry tests.
export function hullTexture() {
  const size = 1024, mask = size - 1;
  const rand = makeRng('tianque:cladding');
  const data = new Uint8Array(size*size*4);
  const height = new Float32Array(size*size);
  function rect(x,y,w,h,tone,z) {
    for (let j=y;j<y+h;j++) {
      const row = (j & mask)*size;
      for (let i=x;i<x+w;i++) {
        const key = row+(i & mask);
        data[key*4] = tone;
        height[key] = z;
      }
    }
  }
  rect(0,0,size,size,98,0);
  // Long formed sheets with a folded return on the short edge. Keep these
  // scale-neutral. Vents and access covers belong to the mesh.
  function sheets(x,y,w,h,depth) {
    const vertical = w*(.45+rand())>h;
    const span = vertical ? w : h;
    if (depth && span>80 && (depth>4 || rand()<.78)) {
      const split=Math.round(span*(.23+rand()*.54));
      if (vertical) {
        sheets(x,y,split,h,depth-1);
        sheets(x+split,y,w-split,h,depth-1);
      } else {
        sheets(x,y,w,split,depth-1);
        sheets(x,y+split,w,h-split,depth-1);
      }
      return;
    }
    const tone=203+rand()*19, level=.73+rand()*.12;
    rect(x+1,y+1,w-1,h-1,tone,level);
    if (w>h) {
      rect(x+1,y+1,1,h-1,tone*.83,level*.7);
      rect(x+w-2,y+1,2,h-1,tone*1.03,level*1.09);
    } else {
      rect(x+1,y+1,w-1,1,tone*.83,level*.7);
      rect(x+1,y+h-2,w-1,2,tone*1.03,level*1.09);
    }
    if (h>53 && w>53 && rand()<.32) {
      const gap=8+Math.floor(rand()*12);
      rect(x+1,y+gap,w-1,1,tone*.82,level*.72);
      rect(x+1,y+gap+1,w-1,1,tone*1.02,level*1.05);
    }
  }
  sheets(0,0,size,size,9);
  // Fine, low-contrast streaks in the rolled coating.
  for (let i=0;i<970;i++) {
    const x=Math.floor(rand()*size), y=Math.floor(rand()*size);
    const length=3+Math.floor(rand()**4*109), w=1+Math.floor(rand()**5*17);
    const strength=rand()**3*.14;
    for (let a=0;a<length;a++) for (let b=0;b<w;b++) {
      const k=((x+b)&mask)+((y+a)&mask)*size;
      data[k*4] *= 1-strength*(.65+.35*rand())*Math.sin(Math.PI*(b+.5)/w)*(1-a/length);
    }
  }
  // A floor has shared illumination. Group adjacent rooms into suites
  // with common blinds, dark service bays and sometimes a lit ceiling.
  for (let y=0;y<size;y+=16) {
    let light=0, sill=0, bulkhead=0;
    const corridor = rand()<.17;
    const luminance = corridor ? .61+rand()*.28 : .09+rand()**2*.55;
    for (let x=0;x<size;x+=16) {
      const start = x===0 || rand()<.21;
      if (start) {
        light = rand()<(corridor ? .14 : .41) ? .017 : .56+rand()*.44;
        sill = corridor ? 5 : 2+Math.floor(rand()*6);
        bulkhead = rand()<.19 ? 4 : 0;
      }
      const gain = luminance*light*(.63+rand()*.37);
      const screen = rand()<.23 ? 1+Math.floor(rand()*5) : 0;
      for (let j=0;j<16;j++) for (let i=0;i<16;i++) {
        const key = (y+j)*size+x+i;
        const gx = height[(y+j)*size+((x+i-1)&mask)] - height[(y+j)*size+((x+i+1)&mask)];
        const gy = height[((y+j-1)&mask)*size+x+i] - height[((y+j+1)&mask)*size+x+i];
        data[key*4] += Math.floor(7*rand()-3);
        data[key*4+1] = 128+gx*65;
        data[key*4+2] = 128+gy*65;
        const bay = i>=(start ? 3 : 1) && i<15-bulkhead && j>=sill && j<13;
        const ceiling = j===11 && i>2 && i<13;
        const shade = j<sill+screen || (i===7 && !corridor) ? .23 : 1;
        const value = (ceiling ? 1.31 : .34+.042*j)*shade;
        data[key*4+3] = bay ? Math.min(255,gain*value*255) : 0;
      }
    }
  }
  const tex = new THREE.DataTexture(data,size,size);
  tex.name = 'Tianque / etched aluminium';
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
export function signs(plan) {
  const c=document.createElement('canvas');
  c.width=1024;
  c.height=4096;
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
    // Abrasion at sheet seams removes ink, including parts of the lettering.
    g.save();
    g.translate(0,i*256);
    for (let j=0;j<4;j++) {
      line(0,j*64,1024,1,'rgba(8,12,16,0.22)');
      line(j*256,0,1.8,256,'rgba(8,12,16,0.25)');
    }
    for (let j=0;j<1300;j++) {
      const px=rand()*1024, py=rand()*256;
      line(px,py,rand()**3*16+1,.4+rand()**3,'rgba(24,18,14,'+rand()*.21+')');
    }
    g.restore();
  }
  // The screens in the stores are staff displays. The two views use the
  // same surrounding frames, but different instrumentation and layout.
  const blue='#74b9c9', white='#c6e4e6', dim='#497782', grid='#233b47';
  for (let i=0;i<2;i++) {
    g.save();
    g.translate(0,2048+i*512);
    line(0,0,1024,512,'#0e1e28');
    line(26,26,6,40,amber);
    text(i?'STORES   /   08':'A01   /   FLIGHT  DECK',51,58,32,white);
    text(i?'MANIFEST    04':'RHEA    /    TQ',782,54,22,blue);
    line(24,88,976,2,dim);
    if (!i) {
      for (let k=0;k<14;k++) line(40+44*k,113,1,355,grid);
      for (let k=0;k<9;k++) line(41,114+44*k,572,1,grid);
      g.lineWidth=3;
      g.strokeStyle=dim;
      g.strokeRect(93,143,454,292);
      line(150,152,341,3,blue);
      line(150,426,341,3,blue);
      for (let k=0;k<10;k++) {
        line(135,168+k*26,18,8,k<2?amber:dim);
        line(487,168+k*26,18,8,k<2?amber:dim);
      }
      // Orthographic survey of the same mesh that casts the parked shadow.
      g.drawImage(plan,122,98,396,396);
      g.lineWidth=1.5;
      for (const [x,y,side,dy,label] of [[307,237,-1,-31,'CAB'],[339,369,1,29,'AFT'],[377,313,1,-57,'STBD']]) {
        const end=320+side*141;
        g.strokeStyle=white;
        g.strokeRect(x-4,y-4,8,8);
        g.beginPath();
        g.moveTo(x+4*side,y);
        g.lineTo(x+side*(4+Math.abs(dy)),y+dy);
        g.lineTo(end,y+dy);
        g.stroke();
        text(label,end-(side>0?36:0),y+dy-5,13,blue);
      }
      for (let k=0;k<51;k++) line(193+k*5,450,1,k%5===0?10:4,dim);
      line(318,446,2,18,white);
      text('01',96,131,15,blue);
      text('PLAN   /   A',465,131,15,blue);
      line(640,117,1,349,dim);
      text('HALCYON  VII',681,158,37,white);
      text('BERTH    /    01',682,198,21,blue);
      for (const [j,key] of ['GEAR LOCK','AFT RAMP','OUTER GATE'].entries()) {
        const y=275+59*j;
        text(key,685,y,20,blue);
        text(['SET','OPEN','SEALED'][j],882,y,22,j===1?'#e7a169':white);
        line(683,y+18,294,1,dim);
      }
      text('SHIP   /   INSPECT',685,465,23,white);
    } else {
      const freight=['GENERAL','COOLANT','LIFT  02','REELS','PALLETS','LIFT  01','TOOLS','GENERAL'];
      for (let j=0;j<8;j++) {
        const x=35+496*(j>>2),y=112+93*(j%4);
        line(x,y,458,80,'#142d39');
        line(x,y,5,80,j===2||j===5?amber:dim);
        text((j<4?'L':'R')+'0'+(j%4+1),x+27,y+50,28,blue);
        text(freight[j],x+152,y+50,26,white);
        for (let k=0;k<6;k++) line(x+355+k*13,y+28,7,24,k<=j%4+1?blue:grid);
      }
    }
    for (let j=0;j<512;j+=4) line(0,j,1024,1,'rgba(3,11,15,.20)');
    g.restore();
  }
  // Rows 12–15 are non-emissive inserts, on the same pass as the screens.
  // The upper two are stretched back to the dimensions of the paper sleeve.
  for (let i=0;i<4;i++) {
    g.save();
    g.translate(0,3072+256*i);
    g.beginPath();
    g.rect(0,0,1024,256);
    g.clip();
    const ink='#1d282b',stock='#ddd9c6',oxide='#b5592b';
    line(0,0,1024,256,stock);
    if (i<2) {
      g.scale(2.4,1);
      line(0,0,427,56,i?ink:oxide);
      text(i?'SERVICE    /    TQ':'RHEA    CARGO',18,39,29,stock);
      text(i?'04':'A01',344,39,29,stock);
      text(i?'INSPECTED':'ORBITAL',18,107,39,ink);
      text(i?'STORES   /   GROUP  B':'TRANSFER  /  LIFT  03',19,137,19,ink);
      line(18,150,389,3,ink);
      text(i?'TQ  4-18':'TQ  1-06',303,97,23,ink);
      text(i?'PASS':'INBOUND',307,132,19,oxide);
      for (let x=19;x<299;) {
        const w=1+Math.floor(rand()*5);
        line(x,167,w,59,ink);
        x+=w+2+Math.floor(rand()*4);
      }
      for (let t=0;t<2;t++) {
        const x=339+t*42;
        fill([[x-15,190],[x,169],[x+15,190],[x+5,190],[x+5,219],[x-5,219],[x-5,190]],ink);
      }
      line(319,221,81,5,ink);
    } else if (i===2) {
      line(0,0,1024,256,ink);
      for (let x=-40;x<1100;x+=114) {
        fill([[x,16],[x+59,16],[x+22,240],[x-37,240]],'#d59b49');
      }
      for (let j=0;j<4;j++) line(j*256,0,4,256,ink);
    } else {
      line(0,0,1024,256,ink);
      for (const [j,number] of ['04','07','12','22'].entries()) {
        g.save();
        g.translate((j%2)*512,Math.floor(j/2)*128);
        g.scale(.5,.5);
        line(18,18,249,220,oxide);
        text(number,37,194,182,stock);
        text('T I A N Q U E',301,115,91,stock);
        line(306,140,670,4,stock);
        text('CARGO    /    LIFT      3 500 kg',307,210,47,stock);
        g.restore();
      }
    }
    for(let n=0;n<1500;n++) {
      line(rand()*1024,rand()*256,1+rand()**5*19,rand()*2,'rgba(49,38,21,.19)');
    }
    g.restore();
  }
  const tex=new THREE.CanvasTexture(c);
  tex.name='Tianque / apron signage';
  tex.anisotropy=4;
  return tex;
}
