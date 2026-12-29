import {
  BufferGeometry, BufferAttribute, InstancedMesh, DynamicDrawUsage, DoubleSide,
  ShaderMaterial, Vector4, Vector3, Sphere,
} from 'three';
import { download } from '../binary-asset.js';
import { plumageShader } from './plumage-wgsl.js';

const assets = new Map(), waiting = new Map();
let worker;
function loadMesh(key) {
  if (assets.has(key)) return assets.get(key);
  const promise = download('/assets/life/' + key + '.bin', {
    format: 'blob', show: view => view.altitude < 500,
  }).then(blob => decodeMesh(key, blob));
  assets.set(key, promise);
  return promise;
}

function decodeMesh(key, blob) {
  if (!worker) {
    worker = new Worker(new URL('./feather-loader.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data: { key, mesh, error } }) => {
      const { resolve, reject } = waiting.get(key);
      waiting.delete(key);
      if (error) reject(new Error(key+' '+error));
      else {
        const g = new BufferGeometry();
        g.setIndex(new BufferAttribute(mesh.index, 1));
        for (const a of Object.keys(mesh)) {
          if (a==='index') continue;
          g.setAttribute(a,new BufferAttribute(mesh[a], a==='surface' ? 4 : 3));
        }
        g.boundingSphere = new Sphere(new Vector3(), 2);
        resolve(g);
      }
    };
    worker.onerror = e => {
      for (const job of waiting.values()) job.reject(new Error(e.message));
      waiting.clear();
      worker.terminate();
      worker = null;
    };
  }
  const promise = new Promise((resolve,reject) => waiting.set(key,{ resolve,reject }));
  worker.postMessage({ key, blob });
  return promise;
}

// All pose inputs live in the temporal renderer's double-buffered instance
// matrix. A persistent slot keeps the previous pose attached to the same bird.
export class FeatherDraw {
  constructor(parent, name='goose', max=40, code=plumageShader) {
    this.code = code;
    this.parent = parent;
    this.name = name;
    this.max = max;
    this.levels = [];
    this.loading = [];
    this.frame = 0;
  }
  load(lod) {
    return this.loading[lod] ??= loadMesh(this.name+'-'+lod).then(g => {
      const material = new ShaderMaterial({
        side: DoubleSide, uniforms: { up: { value: new Vector4() } },
      });
      material.name = this.name+'-feathers-'+lod;
      material.userData.wgslWorld = {
        uniforms: material.uniforms, code: this.code, attributes: Object.keys(g.attributes).map(k=>[k]),
        layout: [['up','vec4f']], textures: [], phase: 'opaque', castShadow: true,
        state: { depthWrite: true, depthTest: true, cullMode: 'none', blend: 'none' },
      };
      const mesh = new InstancedMesh(g,material,this.max);
      mesh.name = this.name+'-'+lod;
      mesh.frustumCulled = mesh.visible = false;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.instanceMatrix.array.fill(0);
      mesh.boundingSphere = new Sphere(new Vector3(), 0);
      mesh.count = 0;
      this.parent.add(mesh);
      this.levels[lod] = { mesh, slots: new Map(), ids: [], seen: new Int32Array(this.max).fill(-1) };
    });
  }
  request(lod) {
    if (typeof Worker==='undefined') return;
    if (!this.loading[lod]) this.load(lod).catch(e=>console.warn('Bird asset', e));
  }
  put(lod,id,p,size,dir,bank,phase,beat,alpha=1,fade=0,aim=0,pitch=0,fold=0,legs=0) {
    const layer = this.levels[lod];
    if (!layer) return;
    const { mesh, slots, ids, seen } = layer;
    let i = slots.get(id);
    if (i===undefined) {
      i = ids.indexOf(null);
      if (i<0) i = ids.length;
      if (i>=this.max) return;
      ids[i] = id;
      slots.set(id,i);
    }
    seen[i] = this.frame;
    const a = mesh.instanceMatrix.array, j = 16*i;
    a[j] = p.x;
    a[j+1] = p.y;
    a[j+2] = p.z;
    a[j+3] = size;
    a[j+4] = dir.x;
    a[j+5] = dir.y;
    a[j+6] = dir.z;
    a[j+7] = bank;
    a[j+8] = phase;
    a[j+9] = beat;
    a[j+10] = alpha;
    a[j+11] = fade;
    a[j+12] = aim;
    a[j+13] = pitch;
    a[j+14] = fold;
    a[j+15] = legs;
    mesh.boundingSphere.radius = Math.max(mesh.boundingSphere.radius,p.length()+2*size);
  }
  finish(up, snow=0) {
    for (const layer of this.levels) {
      if (!layer) continue;
      const { mesh, ids, seen, slots } = layer;
      let count = 0;
      for (let i=0; i<ids.length; i++) {
        if (seen[i]===this.frame) count = i+1;
        else if (ids[i]!==null) {
          slots.delete(ids[i]);
          ids[i] = null;
          mesh.instanceMatrix.array[i*16+3] = 0;
        }
      }
      ids.length = mesh.count = count;
      mesh.visible = count>0;
      if (mesh.visible) {
        mesh.material.uniforms.up.value.set(up.x,up.y,up.z,snow);
        mesh.instanceMatrix.needsUpdate = true;
      } else mesh.boundingSphere.radius = 0;
    }
    this.frame++;
  }
}
