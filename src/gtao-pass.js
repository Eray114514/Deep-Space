import * as THREE from 'three';
import { Pass, FullScreenQuad } from '../vendor/jsm/postprocessing/Pass.js';

const fullscreenVertex = /* glsl */`
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }`;

// Half-resolution Horizon-Based Ground-Truth Ambient Occlusion (GTAO) +
// short-range screen-space micro contact shadows from Three.js logarithmic depth.
const gtaoFragment = /* glsl */`
  precision highp float;
  uniform sampler2D tDepth;
  uniform mat4 uInvProjection;
  uniform mat4 uProjection;
  uniform vec2 uTexelSize;
  uniform vec2 uResolution;
  uniform float uCameraFar;
  uniform float uProjScale;
  uniform vec3 uKeyDirView;
  uniform float uContactStrength;
  varying vec2 vUv;

  const float PI = 3.14159265359;

  float linearDepth(float d) {
    return pow(uCameraFar + 1.0, d) - 1.0;
  }

  vec3 viewPosAt(vec2 uv, float d) {
    float linZ = linearDepth(d);
    vec4 ray = uInvProjection * vec4(uv * 2.0 - 1.0, 1.0, 1.0);
    vec3 dir = ray.xyz / max(abs(ray.w), 1e-6);
    return dir * (linZ / max(-dir.z, 1e-5));
  }

  // Interleaved gradient noise (Jimenez 2014): low-discrepancy screen-space rotation
  float ign(vec2 p) {
    return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
  }

  // Edge-preserving view-space normal reconstruction using minimum-depth-delta neighbors
  vec3 reconstructNormal(vec2 uv, vec3 P, float z0) {
    vec2 dx = vec2(uTexelSize.x, 0.0);
    vec2 dy = vec2(0.0, uTexelSize.y);
    float dL = texture2D(tDepth, uv - dx).x;
    float dR = texture2D(tDepth, uv + dx).x;
    float dD = texture2D(tDepth, uv - dy).x;
    float dU = texture2D(tDepth, uv + dy).x;
    float zL = dL < 0.999999 ? linearDepth(dL) : 1e9;
    float zR = dR < 0.999999 ? linearDepth(dR) : 1e9;
    float zD = dD < 0.999999 ? linearDepth(dD) : 1e9;
    float zU = dU < 0.999999 ? linearDepth(dU) : 1e9;

    vec3 px = abs(zR - z0) < abs(z0 - zL)
      ? (viewPosAt(uv + dx, dR) - P)
      : (P - viewPosAt(uv - dx, dL));
    vec3 py = abs(zU - z0) < abs(z0 - zD)
      ? (viewPosAt(uv + dy, dU) - P)
      : (P - viewPosAt(uv - dy, dD));
    vec3 n = cross(px, py);
    float len2 = dot(n, n);
    return len2 > 1e-12 ? n * inversesqrt(len2) : vec3(0.0, 0.0, 1.0);
  }

  void main() {
    float d0 = texture2D(tDepth, vUv).x;
    if (d0 >= 0.999999) {
      gl_FragColor = vec4(1.0, 1.0, 1.0, 1.0);
      return;
    }
    float z0 = linearDepth(d0);
    if (z0 > 340.0 || z0 < 0.05) {
      gl_FragColor = vec4(1.0, 1.0, clamp(z0 / 340.0, 0.0, 1.0), 1.0);
      return;
    }

    vec3 P = viewPosAt(vUv, d0);
    vec3 V = normalize(-P);
    vec3 N = reconstructNormal(vUv, P, z0);
    if (dot(N, V) < 0.0) N = -N;

    // Adaptive world-space AO radius: starts at 0.55 m so razor-thin grass blades
    // do not self-occlude into black noise while trunks, rocks, and landing gear
    // receive crisp broad contact pools up to 2.8 m.
    float worldRadius = clamp(0.55 + z0 * 0.042, 0.55, 2.8);
    float screenRadius = clamp((worldRadius * uProjScale) / max(z0, 0.25), 3.0, 42.0);
    float noise = ign(gl_FragCoord.xy);
    float jitter = ign(gl_FragCoord.xy + vec2(17.3, 31.7));

    float visibility = 0.0;
    const int SLICES = 3;
    const int STEPS = 3;

    for (int s = 0; s < SLICES; s++) {
      float angle = (float(s) + noise) * (PI / float(SLICES));
      vec2 dir2D = vec2(cos(angle), sin(angle));
      vec2 stepUv = dir2D * (screenRadius / float(STEPS)) * uTexelSize;

      // Project normal onto the slice plane for analytic cosine-weighted horizon integration
      vec3 sliceDir = vec3(dir2D, 0.0);
      vec3 orthoDir = sliceDir - V * dot(sliceDir, V);
      vec3 axis = normalize(cross(sliceDir, V));
      vec3 projN = N - axis * dot(N, axis);
      float projNLen = max(length(projN), 1e-4);
      float cosN = clamp(dot(projN / projNLen, V), -1.0, 1.0);
      float nSign = sign(dot(projN, orthoDir));
      float nAngle = nSign * acos(cosN);

      float maxH0 = -1.0;
      float maxH1 = -1.0;

      for (int i = 1; i <= STEPS; i++) {
        float frac = (float(i) - 0.55 + jitter * 0.45) / float(STEPS);
        vec2 off = dir2D * (screenRadius * frac) * uTexelSize;

        // Positive side
        vec2 uv1 = vUv + off;
        if (uv1.x > 0.0 && uv1.x < 1.0 && uv1.y > 0.0 && uv1.y < 1.0) {
          float ds = texture2D(tDepth, uv1).x;
          if (ds < 0.999999) {
            vec3 diff = viewPosAt(uv1, ds) - P;
            float dist = length(diff);
            if (dist > 0.075 && dist < worldRadius * 1.45) {
              float falloff = 1.0 - smoothstep(worldRadius * 0.32, worldRadius * 1.45, dist);
              float h = dot(diff / dist, V);
              maxH0 = max(maxH0, mix(-1.0, h, falloff));
            }
          }
        }

        // Negative side
        vec2 uv2 = vUv - off;
        if (uv2.x > 0.0 && uv2.x < 1.0 && uv2.y > 0.0 && uv2.y < 1.0) {
          float ds = texture2D(tDepth, uv2).x;
          if (ds < 0.999999) {
            vec3 diff = viewPosAt(uv2, ds) - P;
            float dist = length(diff);
            if (dist > 0.075 && dist < worldRadius * 1.45) {
              float falloff = 1.0 - smoothstep(worldRadius * 0.32, worldRadius * 1.45, dist);
              float h = dot(diff / dist, V);
              maxH1 = max(maxH1, mix(-1.0, h, falloff));
            }
          }
        }
      }

      // Exact GTAO hemisphere integral with clamped horizons [n - pi/2, n + pi/2]
      float a0 = clamp(acos(clamp(maxH0, -1.0, 1.0)), 0.0, PI);
      float a1 = clamp(-acos(clamp(maxH1, -1.0, 1.0)), -PI, 0.0);
      float h0 = nAngle + clamp(a0 - nAngle, -PI * 0.5, PI * 0.5);
      float h1 = nAngle + clamp(a1 - nAngle, -PI * 0.5, PI * 0.5);

      float i0 = 0.25 * (-cos(2.0 * h0 - nAngle) + cosN + 2.0 * h0 * sin(nAngle));
      float i1 = 0.25 * (-cos(2.0 * h1 - nAngle) + cosN + 2.0 * h1 * sin(nAngle));
      visibility += projNLen * max(i0 + i1, 0.0);
    }

    float ao = clamp(visibility / float(SLICES), 0.0, 1.0);
    // Gentle artistic contrast curve keeping highlights clean while deepening true crevices
    ao = pow(ao, 1.18);

    // Short-range Screen-Space Contact Shadows (grounds trunks, boots, gear, rocks
    // while bias rejects razor-thin grass blades so meadows stay lush and clean)
    float contact = 1.0;
    float ndl = dot(N, uKeyDirView);
    if (uContactStrength > 0.01 && z0 < 58.0 && ndl > 0.05) {
      float rayLen = clamp(0.32 + z0 * 0.022, 0.32, 1.30);
      float bias = max(0.055, z0 * 0.0075);
      float thickness = max(0.22, rayLen * 0.45);
      float occ = 0.0;
      const int CSTEPS = 6;
      for (int c = 1; c <= CSTEPS; c++) {
        float t = (float(c) - 0.35 + jitter * 0.5) / float(CSTEPS);
        vec3 sampleP = P + uKeyDirView * (rayLen * t);
        vec4 clip = uProjection * vec4(sampleP, 1.0);
        if (clip.w <= 0.0) break;
        vec2 suv = clip.xy / clip.w * 0.5 + 0.5;
        if (suv.x <= 0.002 || suv.x >= 0.998 || suv.y <= 0.002 || suv.y >= 0.998) break;
        float sd = texture2D(tDepth, suv).x;
        if (sd >= 0.999999) continue;
        float sz = linearDepth(sd);
        float rayZ = -sampleP.z;
        float delta = rayZ - sz;
        if (delta > bias && delta < thickness) {
          float fade = (1.0 - t * t) * (1.0 - smoothstep(thickness * 0.65, thickness, delta));
          occ = max(occ, fade);
        }
      }
      float distFade = 1.0 - smoothstep(32.0, 62.0, z0);
      contact = 1.0 - occ * uContactStrength * distFade * smoothstep(0.04, 0.22, ndl);
    }

    gl_FragColor = vec4(ao, contact, clamp(z0 / 340.0, 0.0, 1.0), 1.0);
  }`;

// Depth-preserving separable bilateral filter removes all interleaved noise while
// keeping silhouettes (tree trunks, blades, ship hull) razor crisp.
const bilateralBlurFragment = /* glsl */`
  precision highp float;
  uniform sampler2D tInput;
  uniform vec2 uStep;
  varying vec2 vUv;

  void main() {
    vec4 center = texture2D(tInput, vUv);
    float z0 = center.b;
    if (z0 >= 0.995) {
      gl_FragColor = center;
      return;
    }
    // Depth sensitivity scales proportionally with view distance (relative depth jump)
    float invSigmaZ = 1.0 / max(0.0022, z0 * 0.032);
    vec2 sum = center.rg * 0.28;
    float wSum = 0.28;

    const float weights[3] = float[3](0.22, 0.10, 0.04);
    for (int i = 1; i <= 3; i++) {
      float wSpatial = weights[i - 1];
      vec2 off = uStep * float(i);

      vec4 s1 = texture2D(tInput, clamp(vUv + off, vec2(0.0), vec2(1.0)));
      float w1 = wSpatial * exp(-abs(s1.b - z0) * invSigmaZ);
      sum += s1.rg * w1;
      wSum += w1;

      vec4 s2 = texture2D(tInput, clamp(vUv - off, vec2(0.0), vec2(1.0)));
      float w2 = wSpatial * exp(-abs(s2.b - z0) * invSigmaZ);
      sum += s2.rg * w2;
      wSum += w2;
    }

    gl_FragColor = vec4(sum / max(wSum, 1e-5), z0, 1.0);
  }`;

// Full-resolution multi-bounce colored AO + contact shadow composite.
// Preserves scene logarithmic depth into writeBuffer for downstream AtmospherePass.
const compositeFragment = /* glsl */`
  precision highp float;
  uniform sampler2D tBase;
  uniform sampler2D tSceneDepth;
  uniform sampler2D tAo;
  uniform float uCameraFar;
  uniform float uAoStrength;
  uniform vec3 uShadowTint;
  varying vec2 vUv;

  // Jimenez et al. (2016) Multi-Bounce Ambient Occlusion: preserves chromatic
  // richness inside foliage, soil, and crevices instead of turning shadows grey.
  vec3 gtaoMultiBounce(float visibility, vec3 albedo) {
    vec3 a = 2.0404 * albedo - 0.3324;
    vec3 b = -4.7951 * albedo + 0.6417;
    vec3 c = 2.7552 * albedo + 0.6903;
    return max(vec3(visibility), ((visibility * a + b) * visibility + c) * visibility);
  }

  void main() {
    vec4 base = texture2D(tBase, vUv);
    float d = texture2D(tSceneDepth, vUv).x;
    gl_FragDepth = d;

    if (d >= 0.999999 || uAoStrength <= 0.001) {
      gl_FragColor = base;
      return;
    }

    float z = pow(uCameraFar + 1.0, d) - 1.0;
    float distFade = 1.0 - smoothstep(140.0, 320.0, z);
    if (distFade <= 0.001) {
      gl_FragColor = base;
      return;
    }

    vec4 aoSample = texture2D(tAo, vUv);
    float ao = mix(1.0, aoSample.r, uAoStrength * distFade);
    float contact = mix(1.0, aoSample.g, distFade);

    // Protect bright emissive elements (engine bells, lamps, lava, specular glints)
    vec3 rgb = max(base.rgb, vec3(0.0));
    float luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
    float emissiveProtect = 1.0 - smoothstep(0.85, 2.1, luma);
    float effAo = mix(1.0, ao, emissiveProtect);
    float effContact = mix(1.0, contact, emissiveProtect);

    // Approximate normalized chromaticity for Jimenez multi-bounce colored crevices
    vec3 approxAlbedo = clamp(rgb / max(luma * 1.15 + 0.14, 0.14) * 0.56, vec3(0.08), vec3(0.80));
    float safeAo = mix(0.42, 1.0, effAo);
    vec3 mbAo = gtaoMultiBounce(safeAo, approxAlbedo);

    // Subtle cool sky-shadow hue shift inside deep crevices & contact shadows
    float occAmt = clamp(1.0 - safeAo * effContact, 0.0, 1.0);
    vec3 tintNorm = uShadowTint / max(max(uShadowTint.r, max(uShadowTint.g, uShadowTint.b)), 0.08);
    vec3 coloredOcc = mbAo * mix(vec3(1.0), mix(vec3(1.0), tintNorm, 0.26), occAmt);
    float contactFactor = mix(0.58, 1.0, effContact);

    gl_FragColor = vec4(rgb * coloredOcc * contactFactor, base.a);
  }`;

const _keyWorld = new THREE.Vector3(0, 1, 0);
const _keyView = new THREE.Vector3(0, 1, 0);
const _normalMat = new THREE.Matrix3();

export class GTAOPass extends Pass {
  constructor(camera, { scale = 0.5, strength = 0.62, contactStrength = 0.42 } = {}) {
    super();
    this.camera = camera;
    this.scale = scale;
    this.strength = strength;
    this.contactStrength = contactStrength;
    this.needsSwap = true;
    this.enabled = true;

    this.aoTarget = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType, depthBuffer: false,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    });
    this.aoTarget.texture.name = 'gtao.raw';

    this.blurTargetH = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType, depthBuffer: false,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    });
    this.blurTargetH.texture.name = 'gtao.blur-h';

    this.blurTargetV = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType, depthBuffer: false,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    });
    this.blurTargetV.texture.name = 'gtao.blur-v';

    this.aoMaterial = new THREE.ShaderMaterial({
      name: 'GTAO Horizon Occlusion',
      depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      uniforms: {
        tDepth: { value: null },
        uInvProjection: { value: new THREE.Matrix4() },
        uProjection: { value: new THREE.Matrix4() },
        uTexelSize: { value: new THREE.Vector2(1, 1) },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uCameraFar: { value: camera.far },
        uProjScale: { value: 500 },
        uKeyDirView: { value: new THREE.Vector3(0, 1, 0) },
        uContactStrength: { value: contactStrength },
      },
      vertexShader: fullscreenVertex,
      fragmentShader: gtaoFragment,
    });

    this.blurMaterial = new THREE.ShaderMaterial({
      name: 'GTAO Bilateral Blur',
      depthTest: false, depthWrite: false, blending: THREE.NoBlending,
      uniforms: {
        tInput: { value: null },
        uStep: { value: new THREE.Vector2(1, 0) },
      },
      vertexShader: fullscreenVertex,
      fragmentShader: bilateralBlurFragment,
    });

    this.compositeMaterial = new THREE.ShaderMaterial({
      name: 'GTAO Multi-Bounce Composite',
      depthTest: true,
      depthFunc: THREE.AlwaysDepth,
      depthWrite: true,
      blending: THREE.NoBlending,
      uniforms: {
        tBase: { value: null },
        tSceneDepth: { value: null },
        tAo: { value: this.blurTargetV.texture },
        uCameraFar: { value: camera.far },
        uAoStrength: { value: strength },
        uShadowTint: { value: new THREE.Color(0.32, 0.48, 0.82) },
      },
      vertexShader: fullscreenVertex,
      fragmentShader: compositeFragment,
    });

    this.aoQuad = new FullScreenQuad(this.aoMaterial);
    this.blurQuad = new FullScreenQuad(this.blurMaterial);
    this.compositeQuad = new FullScreenQuad(this.compositeMaterial);
    this._width = 1;
    this._height = 1;
  }

  setLightingFrame(lightingFrame) {
    if (!lightingFrame) return;
    _keyWorld.copy(lightingFrame.keyDirectionWorld).normalize();
    const keyStrength = THREE.MathUtils.clamp(lightingFrame.keyIntensity / 1.4, 0, 1);
    this.aoMaterial.uniforms.uContactStrength.value = this.contactStrength * (0.28 + 0.72 * keyStrength);
    this.compositeMaterial.uniforms.uShadowTint.value.copy(lightingFrame.shadowTint);
  }

  setSize(width, height) {
    const w = Math.max(1, Math.round(width * this.scale));
    const h = Math.max(1, Math.round(height * this.scale));
    if (w === this._width && h === this._height) return;
    this._width = w;
    this._height = h;
    this.aoTarget.setSize(w, h);
    this.blurTargetH.setSize(w, h);
    this.blurTargetV.setSize(w, h);
    this.aoMaterial.uniforms.uTexelSize.value.set(1 / w, 1 / h);
    this.aoMaterial.uniforms.uResolution.value.set(w, h);
  }

  releaseTargets() {
    this.aoTarget.dispose();
    this.blurTargetH.dispose();
    this.blurTargetV.dispose();
  }

  render(renderer, writeBuffer, readBuffer) {
    const depthTex = readBuffer.depthTexture || null;
    if (!depthTex) {
      // Pass through cleanly if no depth buffer is bound
      this.compositeMaterial.uniforms.tBase.value = readBuffer.texture;
      this.compositeMaterial.uniforms.tSceneDepth.value = null;
      this.compositeMaterial.uniforms.uAoStrength.value = 0;
      renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
      this.compositeQuad.render(renderer);
      return;
    }

    // Sync half-res targets to current readBuffer dimensions
    const targetW = Math.max(1, Math.round(readBuffer.width * this.scale));
    const targetH = Math.max(1, Math.round(readBuffer.height * this.scale));
    if (targetW !== this._width || targetH !== this._height) {
      this.setSize(readBuffer.width, readBuffer.height);
    }

    this.camera.updateMatrixWorld(true);
    const aoU = this.aoMaterial.uniforms;
    aoU.tDepth.value = depthTex;
    aoU.uInvProjection.value.copy(this.camera.projectionMatrixInverse);
    aoU.uProjection.value.copy(this.camera.projectionMatrix);
    aoU.uCameraFar.value = this.camera.far;
    aoU.uProjScale.value = this._height * 0.5 * Math.abs(this.camera.projectionMatrix.elements[5] || 1);

    _normalMat.getNormalMatrix(this.camera.matrixWorldInverse);
    _keyView.copy(_keyWorld).applyMatrix3(_normalMat).normalize();
    aoU.uKeyDirView.value.copy(_keyView);

    // 1. Half-res GTAO + micro contact shadows
    renderer.setRenderTarget(this.aoTarget);
    this.aoQuad.render(renderer);

    // 2. Separable depth-preserving bilateral blur (H then V)
    const blurU = this.blurMaterial.uniforms;
    blurU.tInput.value = this.aoTarget.texture;
    blurU.uStep.value.set(1 / this._width, 0);
    renderer.setRenderTarget(this.blurTargetH);
    this.blurQuad.render(renderer);

    blurU.tInput.value = this.blurTargetH.texture;
    blurU.uStep.value.set(0, 1 / this._height);
    renderer.setRenderTarget(this.blurTargetV);
    this.blurQuad.render(renderer);

    // 3. Full-res multi-bounce colored composite preserving logarithmic scene depth
    const compU = this.compositeMaterial.uniforms;
    compU.tBase.value = readBuffer.texture;
    compU.tSceneDepth.value = depthTex;
    compU.tAo.value = this.blurTargetV.texture;
    compU.uCameraFar.value = this.camera.far;
    compU.uAoStrength.value = this.strength;

    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    if (this.clear) renderer.clear();
    this.compositeQuad.render(renderer);
  }

  dispose() {
    this.releaseTargets();
    this.aoMaterial.dispose();
    this.blurMaterial.dispose();
    this.compositeMaterial.dispose();
    this.aoQuad.dispose();
    this.blurQuad.dispose();
    this.compositeQuad.dispose();
  }
}
