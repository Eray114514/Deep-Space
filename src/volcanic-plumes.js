// Hotspot columns use the terrain's vent coordinates and age. Only nearby
// exposed, active calderas allocate particles. A cool top is carried downwind
// while the warmer core is still buoyant. All positions are body-local.
import * as THREE from 'three';
import { clamp, smoothstep, Simplex } from './noise.js';
import { makeRng } from './rng.js';
import { webgpuPort } from './webgpu/registry.js';

const layers = 16;
function ashMap() {
  const size = 128, pixels = new Uint8Array(size*size*4);
  const noise = new Simplex(makeRng('volcano:ash:1'));
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const x = (2*i+1)/size-1, y = (2*j+1)/size-1, k = (j*size+i)*4;
      const n = noise.fbm(x, y, .43, 2.3, 5, .61, 2.07);
      const cloud = 1 - smoothstep(.085, .94, x*x+y*y+.39*n);
      const shade = Math.round(174+80*clamp(1.7*n,-1,1));
      pixels[k] = pixels[k+1] = pixels[k+2] = shade;
      pixels[k+3] = 255*clamp(cloud*(.65-.55*n), 0, 1);
    }
  }
  const map = new THREE.DataTexture(pixels, size, size);
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  return map;
}

export class VolcanicPlumes {
  constructor(planet) {
    this.planet = planet;
    this.time = 0;
    this.pool = [];
    this.columns = [];
    for (const vent of planet.crust.vents) {
      if (vent.age !== 0) continue;
      const up = new THREE.Vector3(vent.x, vent.y, vent.z);
      const east = new THREE.Vector3(up.z, 0, -up.x).normalize();
      const height = clamp(vent.peak*1.6, 3400, 10400);
      this.columns.push({ up, east, north: up.clone().cross(east), height, base: null });
    }
  }

  particle(i) {
    if (!this.pool[i]) {
      this.map ??= ashMap();
      const material = new THREE.SpriteMaterial({ map: this.map, transparent: true, depthWrite: false });
      webgpuPort('sprite-material')?.(material);
      const puff = new THREE.Sprite(material);
      puff.renderOrder = 2;
      puff.name = 'Caldera ash';
      this.planet.group.add(puff);
      this.pool.push(puff);
    }
    return this.pool[i];
  }

  update(eye, dt) {
    this.time = (this.time + dt) % 320;
    const p = this.planet;
    let used = 0;
    for (const col of this.columns) {
      const { up, east, north, height } = col;
      const distance = Math.sqrt(Math.max(0, eye.lengthSq()+p.R*p.R-2*p.R*eye.dot(up)));
      const strength = 1 - smoothstep(128000, 285000, distance);
      if (!strength) continue;
      if (col.base === null) col.base = p.height(up, p.fullMaxFreq);
      if (col.base < p.seaLevel || !p.activeMelt(up, col.base)) continue;
      const day = smoothstep(-.095, .48, up.dot(p.sunDirLocal));
      const drift = p.formation?.climate?.wind ?? 1;
      for (let i = 0; i < layers; i++) {
        const puff = this.particle(used++);
        const t = (i / layers + this.time / 320) % 1;
        const bend = t*t, phase = i*2.4 + t*4.2;
        const crown = smoothstep(.45, .87, t);
        const size = height * (.17 + .195*t + .19*crown + .046*Math.sin(phase));
        puff.position.copy(up).multiplyScalar(p.R + col.base + height*t)
          .addScaledVector(east, height*(bend*drift*.68+.091*t*Math.sin(phase)))
          .addScaledVector(north, height*.11*t*Math.cos(phase));
        const outside = smoothstep(.08, .74, eye.distanceTo(puff.position)/size);
        const density = smoothstep(0,.065,t) * (1-smoothstep(.66,1,t));
        const glow = (1-smoothstep(.01,.39,t))**2;
        puff.material.opacity = .76 * density * outside * strength;
        puff.visible = puff.material.opacity > .002;
        puff.material.rotation = phase;
        const light = .0015 + day * (.025 + .21*crown) * (1 + .27*Math.sin(phase));
        puff.material.color.setRGB(light*1.3 + glow*1.25, light + glow*.18, light*.86 + glow*.015);
        puff.scale.set(size*(1 + bend*.67), size, 1);
      }
    }
    for (let i = used; i < this.pool.length; i++) this.pool[i].visible = false;
  }

  dispose() {
    for (const puff of this.pool) {
      puff.removeFromParent();
      puff.material.dispose();
    }
    this.pool.length = 0;
    this.map?.dispose();
  }
}
