// Line-for-line WGSL translation of holoMat in src/halcyon/ship/cockpit/holo.js.
// Source: the program WebGL compiled, preprocessed
// (test-results/webgpu-world/programs/ship-holo-386.active.*). Logarithmic
// depth lines are dropped (reversed depth, see ../wgsl-mesh.js).
//
// Translation notes:
// - GLSL `mod(uTime, 64.0)` becomes `glslMod(U.uTime, 64.0) = x - y * floor(x / y)`.
// - GLSL `clamp(vec4(...), 0.0, 32.0)` expands scalar bounds to `vec4f`.
// - Each `holoMat()` instance gets its own `uniforms` reference while sharing
//   this single port.

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

const HOLO_LAYOUT = [
  ['uColor', 'vec3f'],
  ['uTime', 'f32'],
  ['uPower', 'f32'],
  ['uScanH', 'f32'],
];

export const shipHoloWGSL = /* wgsl */`
${struct('ShipHoloUniforms', HOLO_LAYOUT)}
@group(2) @binding(0) var<uniform> U: ShipHoloUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vLocal: vec3f,
}

@vertex fn vs(@location(0) position: vec3f) -> VOut {
  var out: VOut;
  out.vLocal = position;
  out.position = frame.projectionMatrix * object.modelViewMatrix * vec4f(position, 1.0);
  return out;
}

fn glslMod(x: f32, y: f32) -> f32 {
  return x - y * floor(x / y);
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let t = glslMod(U.uTime, 64.0);
  let bo = (in.vLocal.y - fract(t * 0.11) * U.uScanH * 2.0 + U.uScanH * 0.5)
           / (U.uScanH * 0.10);
  let band = exp(-bo * bo);
  let slice = 0.55 + 0.45 * sin(in.vLocal.y * 260.0);
  let a = U.uPower * (0.26 + band * 0.85) * slice;
  return clamp(vec4f(U.uColor * a, a), vec4f(0.0), vec4f(32.0));
}
`;

// three's AdditiveBlending without premultiplied alpha (WebGLState):
// blendFuncSeparate(SRC_ALPHA, ONE, ONE, ONE).
const ADDITIVE = {
  color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
};

/** Diegetic holographic instrument material: DoubleSide, AdditiveBlending, depth-tested, no depth write. */
export function portShipHolo(material) {
  material.userData.wgslWorld = {
    code: shipHoloWGSL,
    layout: HOLO_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position']],
    phase: 'transparent',
    state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: ADDITIVE },
    castShadow: false,
  };
}
