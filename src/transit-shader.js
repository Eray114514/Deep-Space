import * as THREE from 'three';

// Optical distortion of the lit world, before the foreground ship and
// the 3D warp medium. Mirrored by webgpu/post/transit/transit-wgsl.js.
export const TransitShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uAspect: { value: 1 },
    uCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uBlur: { value: 0 },
    uFold: { value: 0 },
    uShockR: { value: 0 },
    uShockAmp: { value: 0 },
    uFlash: { value: 0 },
    uEcho: { value: new THREE.Vector2() },
    uColorA: { value: new THREE.Color(1, 0.92, 0.82) },
    uColorB: { value: new THREE.Color(0.75, 0.85, 1) },
    uColorMix: { value: 0 },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uAspect;
    uniform vec2 uCenter;
    uniform float uBlur;
    uniform float uFold;
    uniform float uShockR;
    uniform float uShockAmp;
    uniform float uFlash;
    uniform vec2 uEcho;
    uniform vec3 uColorA;
    uniform vec3 uColorB;
    uniform float uColorMix;
    varying vec2 vUv;

    float hash13(vec3 p) {
      p = fract(p * .1031);
      p += dot(p, p.zyx + 31.32);
      return fract((p.x + p.y) * p.z);
    }
    float noise3(vec3 p) {
      vec3 i = floor(p), f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      float n000 = hash13(i), n100 = hash13(i + vec3(1, 0, 0));
      float n010 = hash13(i + vec3(0, 1, 0)), n110 = hash13(i + vec3(1, 1, 0));
      float n001 = hash13(i + vec3(0, 0, 1)), n101 = hash13(i + vec3(1, 0, 1));
      float n011 = hash13(i + vec3(0, 1, 1)), n111 = hash13(i + vec3(1, 1, 1));
      return mix(mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
        mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y), f.z);
    }
    vec3 sceneSample(vec2 uv) { return texture2D(tDiffuse, clamp(uv, vec2(.001), vec2(.999))).rgb; }

    void main() {
      vec2 p = (vUv - uCenter) * vec2(uAspect, 1.0);
      float r = length(p);
      vec2 dir = p / max(r, 1e-4);

      // A thin, uneven refractive front. Both sides come from the scene;
      // the lensed horizon and cloud edges carry the apparent displacement.
      vec2 invAspect = vec2(1.0 / uAspect, 1.0);
      float guard = smoothstep(.0, .075, min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y)));
      float fold = uFold * .46 * exp(-r * r * 6.5);
      float ripple = 0.0;
      float crest = 0.0;
      float veil = 0.0;
      // Both fronts remain continuous when the next charge overtakes an echo.
      for (int wave = 0; wave < 2; wave++) {
        vec2 front = wave == 0 ? vec2(uShockR, uShockAmp) : uEcho;
        float width = .023 + .041 * front.x;
        float distanceFromFront = (r - front.x) / width;
        if (front.y <= .001 || abs(distanceFromFront) > 7.0) { continue; }
        vec2 arc = dir * (1.0 + front.x);
        float billow = noise3(vec3(arc * 3.8, uTime * .95)) - .5;
        float lace = noise3(vec3(arc * 15.0, uTime * 1.65)) - .5;
        float g = distanceFromFront + .66 * billow + .22 * lace;
        float amp = front.y * (.74 + .64 * billow + .46 * lace) * smoothstep(.015, .10, r);
        ripple += amp * (.067 * g * exp(-g * g) - .009 * exp(-g * g * .14));
        // The thin leading lip breaks up into a second, slipping caustic.
        float lit = smoothstep(-.23, .36, billow + .78 * lace);
        float wake = g + 1.3 + .86 * billow - .42 * lace;
        float lip = exp(-abs(g) * 7.0) + .23 * exp(-g * g * 1.8);
        crest += amp * ((.18 + 1.48 * lit) * lip + .58 * exp(-abs(wake) * 6.0) * (1.0 - lit));
        veil += amp * (.48 + .45 * lit) * exp(-g * g * .16);
        ripple += .013 * amp * wake * exp(-wake * wake);
      }
      vec2 axis = dir * invAspect;
      vec2 baseUv = vUv + axis * (r * fold + ripple) * guard;
      float split = guard * (.17 * abs(ripple) + .0013 * uFold * r + .0016 * crest);
      vec2 cd = axis * split;
      vec3 scene = vec3(sceneSample(baseUv + cd).r, sceneSample(baseUv).g, sceneSample(baseUv - cd).b);

      // Stratified shutter, accumulating in linear light. Bias the three
      // channels slightly along the exposure instead of tripling the fetches.
      if (uBlur > .002) {
        float reach = .26 * uBlur * smoothstep(.025, .48, r);
        float jitter = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(.06711056, .00583715))));
        vec3 acc = vec3(.0);
        vec3 total = vec3(.0);
        for (int i = 0; i < 18; i++) {
          float t = (float(i) + jitter) / 18.0;
          vec3 weight = (1.0 - .78 * t) * (vec3(1.0) + vec3(-.25, .0, .25) * (2.0 * t - 1.0));
          acc += weight * sceneSample(mix(baseUv, uCenter, reach * t));
          total += weight;
        }
        scene = mix(scene, acc / total, .81 * smoothstep(.0, .60, uBlur));
      }

      // A deep blue penumbra makes the breaking wave legible in bright air.
      // Let the illuminated lip and the narrow anamorphic flare catch bloom.
      float falloff = exp(-r * r * 8.0);
      float iris = smoothstep(.08, .68, r) * min(1.0, uFold);
      scene *= exp(-vec3(1.06, .62, .32) * (iris + .78 * veil));
      scene *= 1.0 + uFlash * 1.4 * falloff;
      scene += vec3(.14, .63, 1.17) * (.8 * crest + .115 * veil);
      vec3 star = mix(uColorA, uColorB, uColorMix);
      float glare = .082 * falloff + 1.65 * exp(-r * 38.0)
        + .47 * exp(-abs(p.y) * 114.0 - abs(p.x) * 4.0);
      scene += mix(star, vec3(.27, .64, 1.0), .83) * uFlash * glare;

      gl_FragColor = vec4(scene, 1.0);
    }
  `,
};
