import { materialBudget } from './material-budget.js';
// How far away what stands behind the sea is. Water hides a thing by as much water as
// lies before it, which for a wheel or a leg is far less than down to the bed.
const all = new WeakMap();

class WaterBehind {
  constructor(device) {
    this.isCloudVolume = true;         // (a texture of its own, not one of three's)
    this.device = device; this.texture = null;
    this.asked = 0;                    // frames that somebody will still look
    this.ready = false;
  }

  /** Keeps the depth of what is drawn, before the water goes over it. */
  take(depth) {
    this.ready = false;
    if (materialBudget.compactWater) { this.asked = 0; return; }
    if (this.asked <= 0 || !depth || depth.sampleCount !== 1 || depth.format !== 'depth32float') return;
    this.asked--;
    const { width, height, format } = depth;
    if (this.texture?.width !== width || this.texture.height !== height) {
      this.texture?.destroy();
      this.texture = this.device.createTexture({ label: 'behind the water', size: [width, height], format,
        usage: GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING });
    }
    const encoder = this.device.createCommandEncoder({ label: 'wgsl-world:behind-water' });
    encoder.copyTextureToTexture({ texture: depth }, { texture: this.texture }, [width, height]);
    this.device.queue.submit([encoder.finish()]);
    this.ready = true;
  }

  // Another view has other things behind its water
  done() { this.ready = false; }
}

/** The one of a device. */
export function waterBehind(device) {
  let it = all.get(device);
  if (!it) all.set(device, it = new WaterBehind(device));
  return it;
}

// needs `frame`; ahead: how far off along the look the water is. How far beyond it the
// next thing is, in metres along the look
export const WATER_BEHIND_WGSL = /* wgsl */`
fn waterBefore(pixel: vec2i, ahead: f32) -> f32 {
  let z = textureLoad(uBehindDepth, pixel, 0).x; return frame.projectionMatrix[3].z / max(z + frame.projectionMatrix[2].z, 1e-9) - ahead;
}
`;
// A device that takes no more pictures at a time than it must goes without
export function fitBehind(desc, device) {
  if (device.limits.maxSampledTexturesPerShaderStage > 18) return;
  desc.textures = desc.textures.filter(({ uniform }) => uniform !== 'uBehindDepth');
  desc.code = desc.code.replace(WATER_BEHIND_WGSL, '\nfn waterBefore(pixel: vec2i, ahead: f32) -> f32 { return 1e9; }\n').replace(/@group\(2\) @binding\(\d+\) var uBehindDepth: [^\n]*\n?/, '');
}
