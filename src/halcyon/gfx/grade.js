// Grade pass — ported 1:1 from 3aaa-spaceship-flight-prototype/src/game/gfx/grade.ts
// (types stripped only; logic, constants and comments unchanged).
// Adaptation: ShaderPass imported from this project's vendored jsm copy.
import { ShaderPass } from '../../../vendor/jsm/postprocessing/ShaderPass.js';

/* ------------------------------------------------------------------ *
 *  GRADE PASS  —  lens and film character, ported from
 *  high-fidelity-spaceship-cockpit/src/game/Game.ts
 *
 *  This is the cheapest large step toward "looks photographed rather
 *  than rendered", and it is a single full-screen pass:
 *
 *    chromatic aberration   scaled by r^2, so the centre stays sharp and
 *                           only the corners fringe, the way a real lens
 *                           behaves.  Sampled per channel with the green
 *                           channel left alone.
 *    vignette               a soft corner falloff; without it a rendered
 *                           frame reads as uniformly, unnaturally lit.
 *    grain                  a per-frame hash.  Its real job is to break
 *                           up the banding that a dark nebula gradient
 *                           shows after tonemapping, which is why it is
 *                           applied after the tonemap in OutputPass.
 *
 *  Runs LAST, after OutputPass, because all three are display-referred
 *  effects: they belong to the camera, not to the scene's radiance.
 * ------------------------------------------------------------------ */
export function gradePass({ realistic = false } = {}) {
  return new ShaderPass({
    name: 'GradeShader',
    uniforms: {
      tDiffuse: { value: null },
      uTime: { value: 0 },
      // Cinema AgX finishing: clean optical lens character, subtle vibrance and
      // contrast depth, velvet-black preservation in deep space, and fine grain
      // to dither dark sky/nebula gradients without dirtying pure black space.
      uAberration: { value: realistic ? 0.0005 : 0.0016 },
      uVignette: { value: realistic ? 0.22 : 0.62 },
      uGrain: { value: realistic ? 0.008 : 0.025 },
      uContrast: { value: realistic ? 0.075 : 0.0 },
      uVibrance: { value: realistic ? 0.10 : 0.0 },
      uPhotoTemperature: { value: 0.0 },
      uPhotoTint: { value: 0.0 },
      uPhotoSaturation: { value: 0.0 },
      uPhotoMono: { value: 0.0 },
      uPhotoFade: { value: 0.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse;
      uniform float uTime;
      uniform float uAberration;
      uniform float uVignette;
      uniform float uGrain;
      uniform float uContrast;
      uniform float uVibrance;
      uniform float uPhotoTemperature;
      uniform float uPhotoTint;
      uniform float uPhotoSaturation;
      uniform float uPhotoMono;
      uniform float uPhotoFade;
      varying vec2 vUv;

      float hash(vec2 p){
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      void main(){
        vec2 c = vUv - 0.5;
        float r2 = dot(c, c);

        /* radial CA: displacement grows with r^2 so the centre is clean;
           skip the extra two fetches inside the sub-quarter-pixel core */
        vec3 col;
        if (r2 < 0.09 || uAberration < 0.0001) {
          col = texture2D(tDiffuse, vUv).rgb;
        } else {
          vec2 d = c * r2 * uAberration * 4.0;
          col = vec3(
            texture2D(tDiffuse, clamp(vUv + d, 0.0, 1.0)).r,
            texture2D(tDiffuse, vUv).g,
            texture2D(tDiffuse, clamp(vUv - d, 0.0, 1.0)).b
          );
        }

        // Gentle cinema S-curve micro-contrast in display luminance (preserves black point & highlights)
        float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
        if (uContrast > 0.0001 && luma > 0.001) {
          float sCurve = luma * luma * (3.0 - 2.0 * luma);
          float targetLuma = mix(luma, sCurve, uContrast);
          col *= targetLuma / max(luma, 1e-4);
          luma = targetLuma;
        }

        // Restrained vibrance: restores AgX midtone chroma without oversaturating
        // already vivid sunsets or deep blue skies
        if (uVibrance > 0.0001) {
          float maxC = max(col.r, max(col.g, col.b));
          float minC = min(col.r, min(col.g, col.b));
          float sat = maxC > 1e-4 ? (maxC - minC) / maxC : 0.0;
          float vibWeight = (1.0 - sat) * smoothstep(0.015, 0.14, luma) * (1.0 - smoothstep(0.75, 0.98, luma));
          col = mix(vec3(luma), col, 1.0 + uVibrance * vibWeight);
        }

        if (abs(uPhotoTemperature) + abs(uPhotoTint) + abs(uPhotoSaturation) + uPhotoMono + uPhotoFade > 0.0001) {
          vec3 wb = vec3(
            1.0 + 0.14 * uPhotoTemperature + 0.05 * uPhotoTint,
            1.0 + 0.02 * uPhotoTemperature - 0.10 * uPhotoTint,
            1.0 - 0.16 * uPhotoTemperature + 0.05 * uPhotoTint
          );
          col *= wb / dot(wb, vec3(0.2126, 0.7152, 0.0722));
          float pl = dot(col, vec3(0.2126, 0.7152, 0.0722));
          col = max(mix(vec3(pl), col, 1.0 + uPhotoSaturation), 0.0);
          col = mix(col, vec3(pl), clamp(uPhotoMono, 0.0, 1.0));
          col = mix(col, col * 0.84 + 0.07, clamp(uPhotoFade, 0.0, 1.0));
          luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
        }

        float vig = smoothstep(1.12, 0.26, r2 * 2.15);
        col *= mix(1.0, vig, uVignette);

        // Luminance-gated film grain: breaks gradient banding in dim sky/nebula while
        // keeping velvet-black deep space spotless (zero dark-pixel noise lift).
        float grainMask = smoothstep(0.004, 0.045, luma);
        col += (hash(gl_FragCoord.xy + mod(uTime, 64.0) * 19.37) - 0.5) * uGrain * grainMask;

        gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
      }`,
  });
}
