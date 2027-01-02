import { MOTES_LAYOUT, motesSource } from '../../../space-motes.js';

const code = /* wgsl */`
struct MotesUniforms { ${MOTES_LAYOUT.map(([field, type]) => `${field}: ${type}`).join(', ')} }
@group(2) @binding(0) var<uniform> U: MotesUniforms;
${motesSource}`;

export function portSpaceMotes(material) {
  material.userData.wgslWorld = {
    code, layout: MOTES_LAYOUT, uniforms: material.uniforms, attributes: [['position']], phase: 'transparent',
    state: {
      depthTest: true, depthWrite: false, cullMode: 'none',
      blend: {
        color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
        alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
      },
    },
    castShadow: false,
  };
}
