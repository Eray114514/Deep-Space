import { loadImage } from '../binary-asset.js';
import * as THREE from 'three';

// One linear texture for both views of the suit. RG is the woven backing,
// BA the fine grain on the coated panels. Keep a flat normal in either
// channel pair until its scan has arrived. Shared like the body materials.
let packed;
export function suitTextiles() {
  if (packed) return packed;
  const size = 1024;
  const pixels = new Uint8Array(size * size * 4).fill(128);
  packed = new THREE.DataTexture(pixels, size, size);
  packed.name = 'HALCYON woven and leather normals';
  packed.wrapS = packed.wrapT = THREE.RepeatWrapping;
  packed.generateMipmaps = true;
  packed.minFilter = THREE.LinearMipmapLinearFilter;
  packed.magFilter = THREE.LinearFilter;
  packed.anisotropy = 4;
  packed.needsUpdate = true;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  for (const [file, channel] of [['linen-weave', 0], ['leather-pad', 2]]) {
    loadImage('/assets/halcyon/surfacing/' + file + '-normal.jpg', { show: view => view.onFoot }).then(scan => {
      ctx.drawImage(scan, 0, 0, size, size);
      const { data } = ctx.getImageData(0, 0, size, size);
      for (let i = 0; i < pixels.length; i += 4) {
        pixels[i + channel] = data[i];
        pixels[i + channel + 1] = data[i + 1];
      }
      packed.needsUpdate = true;
    }, () => {});
  }
  return packed;
}
