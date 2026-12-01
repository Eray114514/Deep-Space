// CPU-published RGBA lookup tables used with textureLoad at mip zero.
// The weather stream changes the same three DataTexture from bytes to floats
// at first publication. Texture identity alone cannot identify its GPU view.
export class TexelData {
  constructor(device) {
    this.device = device;
    this.entries = new WeakMap();
  }

  resolve(texture) {
    let entry = this.entries.get(texture);
    if (entry && entry.version === texture.version) return entry.gpu;
    const { data, width, height } = texture.image;
    const format = data instanceof Float32Array ? 'rgba32float' : 'rgba8unorm';
    if (!(data instanceof Float32Array || data instanceof Uint8Array) || data.length !== width * height * 4) {
      throw new TypeError('texelData requires a tightly packed RGBA8 or RGBA32F DataTexture');
    }
    if (!entry) {
      entry = {};
      this.entries.set(texture, entry);
      const dispose = () => {
        entry.gpu.destroy();
        this.entries.delete(texture);
        texture.removeEventListener('dispose', dispose);
      };
      texture.addEventListener('dispose', dispose);
    }
    if (entry.gpu?.format !== format || entry.gpu.width !== width || entry.gpu.height !== height) {
      entry.gpu?.destroy();
      entry.gpu = this.device.createTexture({
        label: texture.name || 'wgsl-world.texelData',
        size: [width, height], format, usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
    }
    this.device.queue.writeTexture({ texture: entry.gpu }, data,
      { bytesPerRow: width * 4 * data.BYTES_PER_ELEMENT }, [width, height]);
    entry.version = texture.version;
    return entry.gpu;
  }
}
