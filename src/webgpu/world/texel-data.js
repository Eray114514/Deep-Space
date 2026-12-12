import { RedFormat } from 'three';
import { ResourceOwners } from './resource-owners.js';

// CPU-published lookup tables used at mip zero.
// Reuse the GPU allocation while its format and dimensions match the source.
export class TexelData {
  constructor(device) {
    this.device = device;
    this.entries = new WeakMap();
    this.owners = new ResourceOwners(texture => {
      this.entries.get(texture)?.gpu?.destroy();
      this.entries.delete(texture);
    });
  }

  resolve(texture) {
    let entry = this.entries.get(texture);
    if (entry && entry.version === texture.version) return entry.gpu;
    const { data, width, height } = texture.image;
    const single = texture.format === RedFormat && data instanceof Uint8Array;
    const format = single ? 'r8unorm' : data instanceof Float32Array ? 'rgba32float' : 'rgba8unorm';
    const bytes = single ? 1 : 4 * data.BYTES_PER_ELEMENT;
    if (!(data instanceof Float32Array || data instanceof Uint8Array) || data.byteLength !== width * height * bytes) {
      throw new TypeError('texelData requires a tightly packed R8, RGBA8 or RGBA32F DataTexture');
    }
    if (!entry) {
      entry = {};
      this.entries.set(texture, entry);
      this.owners.watch(texture);
    }
    if (entry.gpu?.format !== format || entry.gpu.width !== width || entry.gpu.height !== height) {
      entry.gpu?.destroy();
      entry.version = undefined;
      entry.gpu = this.device.createTexture({
        label: texture.name || 'wgsl-world.texelData',
        size: [width, height], format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
    }
    // Regions describe one transition. A new allocation or a missed
    // version must initialise from the entire CPU mirror.
    const regions = texture.userData?.uploadRegions;
    if (regions?.version === texture.version && entry.version === texture.version - 1 && regions.rects.length) {
      for (const rect of regions.rects) {
        this.device.queue.writeTexture({ texture: entry.gpu, origin: [rect.x, rect.y, 0] }, data,
          { offset: (rect.y * width + rect.x) * bytes, bytesPerRow: width * bytes }, [rect.width, rect.height]);
      }
    } else {
      this.device.queue.writeTexture({ texture: entry.gpu }, data, { bytesPerRow: width * bytes }, [width, height]);
    }
    entry.version = texture.version;
    return entry.gpu;
  }
}
