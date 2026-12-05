// Ship effects that are shader, not geometry: the cargo-ramp containment field.
// The drive exhaust lives in exhaust.js.
import * as THREE from 'three';
import { webgpuPort } from '../../webgpu/registry.js';

/* ------------------------------------------------------------------ *
 *  CONTAINMENT FIELD
 *
 *  The previous version was a faint hex grid plus a scan line at alpha
 *  0.28, and it read as a sheet of graph paper taped over the doorway.
 *  Four things are wrong with that and all four are fixed here:
 *
 *  1  NO VIEW DEPENDENCE.  A real field is a volume you look THROUGH, so it
 *     brightens at grazing incidence — the same reason a soap film shows its
 *     colours at the edges.  Without it the field looks equally thin from
 *     every angle, which is what makes it read as a decal.  vN/vV give a
 *     Fresnel-ish term here.
 *  2  ONE FREQUENCY.  A single hex lattice at one scale is a texture.  Two
 *     lattices at 3.2x with the fine one modulated by the coarse one reads
 *     as structure inside a volume.
 *  3  NO EVENT.  A static pattern is dead.  There is a travelling pulse up
 *     the rake, a slow lattice drift, and a per-cell flicker, so the field
 *     is never twice the same.
 *  4  NO BOUNDARY.  It bled to nothing at the frame.  A real field is
 *     BRIGHTEST where it meets its emitters, so the rim is a hard bright
 *     band that ties it to the rail geometry around the aperture.
 *
 *  Everything stays additive and clamped: an unbounded additive surface
 *  that the walk camera can straddle is exactly how the plume blacked out
 *  whole frames, and the clamp on vUv is the same guard for the same reason.
 * ------------------------------------------------------------------ */
export function barrierMaterial() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uOpen: { value: 0 } },
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      void main(){
        vUv = uv;
        vN = normalize(mat3(modelMatrix) * normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vV = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: `
      #include <logdepthbuf_pars_fragment>
      uniform float uTime; uniform float uOpen;
      varying vec2 vUv; varying vec3 vN; varying vec3 vV;

      /* signed distance to the nearest hex cell edge, in cell units */
      float hexEdge(vec2 p){
        p.x *= 1.1547;
        p.y += mod(floor(p.x), 2.0) * 0.5;
        vec2 f = fract(p) - 0.5;
        return 0.5 - max(abs(f.x) * 1.2, abs(f.y));
      }
      float hexId(vec2 p){
        p.x *= 1.1547;
        p.y += mod(floor(p.x), 2.0) * 0.5;
        vec2 i = floor(p);
        return fract(sin(i.x * 12.9898 + i.y * 78.233) * 43758.5453);
      }

      void main(){
        #include <logdepthbuf_fragment>
        /* clamp before use: the walk camera can straddle this plane at the
           ramp threshold, and a near-plane-crossing triangle interpolates
           varyings to +/-Inf, which bloom would smear over the whole frame.
           See the note on plumeMaterial() in ship/exterior.js. */
        vec2 uv = clamp(vUv, 0.0, 1.0);
        float t = mod(uTime, 64.0);

        /* two lattices, the fine one gated by the coarse one */
        vec2 pc = uv * vec2(5.0, 6.0) + vec2(0.0, t * 0.03);
        vec2 pf = uv * vec2(16.0, 19.0) - vec2(0.0, t * 0.11);
        float ec = smoothstep(0.10, 0.0, hexEdge(pc));
        float ef = smoothstep(0.06, 0.0, hexEdge(pf));
        float cellC = hexId(pc);
        float cellF = hexId(pf);
        /* per-cell flicker: a few cells are always brighter than the rest */
        float flick = 0.55 + 0.45 * sin(t * (1.7 + cellF * 3.1) + cellF * 31.0);
        float lattice = ec * 0.85 + ef * (0.30 + 0.45 * step(0.72, cellC)) * flick;

        /* a pulse travelling up the rake, plus the slow interference wash
           that keeps the interior of each cell from being flat */
        float pulse = exp(-pow((fract(uv.y - t * 0.22) - 0.5) / 0.10, 2.0));
        float wash = 0.5 + 0.5 * sin(uv.y * 22.0 + uv.x * 7.0 - t * 2.1);

        /* The boundary.  Now that the field stands IN the doorway its edges
           land on the jamb coils, the sill and the lintel, so a bright rim is
           reading as the hardware energising rather than as a bar hanging in
           the walkway — which is what it was when the sheet lay across the
           ramp at 45 degrees.  Kept modest all the same, and the vertical
           edges get more of it than the horizontal ones, so the eye is led
           down the jambs instead of across the path. */
        float bx = min(uv.x, 1.0 - uv.x);
        float by = min(uv.y, 1.0 - uv.y);
        float rim = smoothstep(0.085, 0.0, bx) * 0.85 + smoothstep(0.05, 0.0, by) * 0.4;
        float inner = smoothstep(0.0, 0.10, bx) * smoothstep(0.0, 0.06, by);

        /* Fresnel: a volume seen edge-on is thicker, so it brightens.
           Squared by multiplication — pow() on a possibly-negative base is
           undefined in GLSL and returns NaN, which is how the nebula grew
           pale shards (see environment.ts). */
        float f = 1.0 - clamp(abs(dot(normalize(vN), normalize(vV))), 0.0, 1.0);
        float fres = 0.28 + 0.72 * (f * f);

        float a = (lattice * 0.20 + pulse * 0.30 + wash * 0.035 + 0.022) * inner * fres
                + rim * 0.20;
        a *= uOpen;

        /* hot cyan core toward the rim, deeper blue through the body, so the
           field has a temperature gradient rather than one flat hue */
        vec3 col = mix(vec3(0.20, 0.55, 1.0), vec3(0.62, 0.92, 1.0), clamp(rim + pulse * 0.7, 0.0, 1.0));
        gl_FragColor = clamp(vec4(col * a * 2.6, a * 0.9), 0.0, 32.0);
      }`,
  });
  webgpuPort('ship-barrier')?.(mat);
  return mat;
}
