import { rainLayout, rainWGSL } from '../../../weather/rain-shader.js';

export const rainDropsWGSL = rainWGSL(false);
export const rainSplashesWGSL = rainWGSL(true);
const textures = ['uRoof','uRocks'].map((uniform,i) =>
  ({ binding: i+1, uniform, kind: '2d', sampleType: 'unfilterable-float', texelData: true }));

const ADDITIVE = {
  color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
};

const STATE = { depthTest: true, depthWrite: false, cullMode: 'none', blend: ADDITIVE };

/** Rain streaks material (src/weather/rain.js): DoubleSide, AdditiveBlending, no depth write. */
export function portRainDrops(material) {
  if (material.userData.wgslWorld) return;
  material.userData.wgslWorld = {
    code: rainDropsWGSL,
    layout: rainLayout, textures,
    uniforms: material.uniforms,
    attributes: [['position'], ['aSeed']],
    phase: 'transparent',
    state: STATE,
    castShadow: false,
  };
}

/** Rain ground-splash material (src/weather/rain.js): DoubleSide, AdditiveBlending, no depth write. */
export function portRainSplashes(material) {
  if (material.userData.wgslWorld) return;
  material.userData.wgslWorld = {
    code: rainSplashesWGSL,
    layout: rainLayout, textures,
    uniforms: material.uniforms,
    attributes: [['position'], ['aSeed']],
    phase: 'transparent',
    state: STATE,
    castShadow: false,
  };
}
