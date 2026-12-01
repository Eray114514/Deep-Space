// Line-for-line WGSL translation of three r185 SMAAShader.js (SMAA 1x, colour
// edge detection), as SMAAPass compiles it. GLSL names, constants, evaluation
// order and comments are kept; `// WebGL port note` lines are three's own.
//
// Conventions vs the GLSL:
// - All texcoord maths runs in three's GL convention (uv origin bottom-left,
//   +y up the screen), so every "top/bottom" offset and sign below is the
//   GLSL one. The fullscreen triangle is three's FullScreenQuad and vUv is
//   its `uv` attribute; offsets are computed per vertex and interpolated as
//   the GLSL varyings are.
// - The post chain's colour targets (SMAA input and output) are stored top
//   row first, so colour reads mirror v (screenSample topDown): the exact GL
//   texel footprint, bilinear weights included. The edges and weights passes
//   instead draw with clip y negated, as ANGLE draws into a framebuffer
//   object, so those two private targets hold GL row order and are read with
//   the GLSL coordinates as they are. That also rasterises (and interpolates
//   vOffset / vPixcoord) in WebGL's orientation: the blend-weight searches
//   compare against those varyings, and drawing them mirrored was the
//   largest parity error (fractional-size fixture: weights 0.38 -> 7e-4).
// - The area and search lookup textures are uploaded like SMAAPass does
//   (flipY = false: PNG row 0 at v = 0 on both APIs), so they are sampled
//   with the GLSL coordinates unchanged.
// - GLSL `texture2D(t, uv, 0.0)` is a LOD *bias*; every texture here has one
//   level, so it is textureSampleLevel(..., 0.0), which is also legal in the
//   non-uniform search loops.
// - SMAASampleLevelZeroOffset keeps three's `float( offset )`: a GLSL scalar
//   constructor from ivec2 takes offset.x, so ivec2(1, 0) adds `resolution`
//   on both axes and ivec2(0, 1) adds nothing. WebGL compiles exactly that.
// - The #defines SMAAPass.js lets callers set (SMAA_THRESHOLD,
//   SMAA_MAX_SEARCH_STEPS) are template parameters, given as the same strings.

export const smaaUniformLayout = [
  ['resolution', 'vec2f'],
];

export const smaaEdgesTextures = {
  1: { uniform: 'tDiffuse', kind: '2d', sampler: { magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'nearest' } },
};

export const smaaWeightsTextures = {
  1: { uniform: 'tDiffuse', kind: '2d', sampler: { magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'nearest' } },
  // SMAAPass._areaTexture: minFilter LinearFilter (mag default linear), clamp.
  3: { uniform: 'tArea', kind: '2d', sampler: { magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'nearest' } },
  // SMAAPass._searchTexture: Nearest/Nearest, clamp.
  5: { uniform: 'tSearch', kind: '2d', sampler: { magFilter: 'nearest', minFilter: 'nearest', mipmapFilter: 'nearest' } },
};

export const smaaBlendTextures = {
  1: { uniform: 'tDiffuse', kind: '2d', sampler: { magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'nearest' } },
  3: { uniform: 'tColor', kind: '2d', sampler: { magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'nearest' } },
};

const common = /* wgsl */`
struct SMAAUniforms {
  resolution: vec2f,
}

@group(0) @binding(0) var<uniform> U: SMAAUniforms;

// three's FullScreenQuad triangle in its vertex order: position (-1,3)
// (-1,-1) (3,-1), uv = (position + 1) / 2.
fn fullscreenUv(i: u32) -> vec2f {
  var uv = array<vec2f, 3>(vec2f(0.0, 2.0), vec2f(0.0, 0.0), vec2f(2.0, 0.0));
  return uv[i];
}
`;

// Top-down (post chain) targets mirror v; the GL-row-order SMAA targets
// (see header) take the GL coordinates as they are.
const screenSample = (name, tex, smp, topDown) => /* wgsl */`
fn ${name}(texcoord: vec2f) -> vec4f {
  return textureSampleLevel(${tex}, ${smp}, ${topDown ? 'vec2f(texcoord.x, 1.0 - texcoord.y)' : 'texcoord'}, 0.0);
}
`;

/* ------------------------------------------------------------ edges (pass 1) */

export function smaaEdgesWGSL({ SMAA_THRESHOLD = '0.04' } = {}) {
  return /* wgsl */`
const SMAA_THRESHOLD: f32 = ${SMAA_THRESHOLD};
${common}
@group(0) @binding(1) var tDiffuse: texture_2d<f32>;
@group(0) @binding(2) var sDiffuse: sampler;
${screenSample('colorTex', 'tDiffuse', 'sDiffuse', true)}
struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) vUv: vec2f,
  @location(1) vOffset0: vec4f,
  @location(2) vOffset1: vec4f,
  @location(3) vOffset2: vec4f,
}

fn SMAAEdgeDetectionVS(texcoord: vec2f, o: ptr<function, VsOut>) {
  let resolution = U.resolution;
  (*o).vOffset0 = texcoord.xyxy + resolution.xyxy * vec4f( -1.0, 0.0, 0.0,  1.0 ); // WebGL port note: Changed sign in W component
  (*o).vOffset1 = texcoord.xyxy + resolution.xyxy * vec4f(  1.0, 0.0, 0.0, -1.0 ); // WebGL port note: Changed sign in W component
  (*o).vOffset2 = texcoord.xyxy + resolution.xyxy * vec4f( -2.0, 0.0, 0.0,  2.0 ); // WebGL port note: Changed sign in W component
}

@vertex fn vs(@builtin(vertex_index) i: u32) -> VsOut {
  var o: VsOut;
  let uv = fullscreenUv(i);
  o.pos = vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0); // GL row order
  o.vUv = uv;
  SMAAEdgeDetectionVS(o.vUv, &o);
  return o;
}

fn SMAAColorEdgeDetectionPS(texcoord: vec2f, offset: array<vec4f, 3>) -> vec4f {
  let threshold = vec2f( SMAA_THRESHOLD, SMAA_THRESHOLD );

  // Calculate color deltas:
  var delta: vec4f;
  let C = colorTex( texcoord ).rgb;

  let Cleft = colorTex( offset[0].xy ).rgb;
  var t = abs( C - Cleft );
  delta.x = max( max( t.r, t.g ), t.b );

  let Ctop = colorTex( offset[0].zw ).rgb;
  t = abs( C - Ctop );
  delta.y = max( max( t.r, t.g ), t.b );

  // We do the usual threshold:
  var edges = step( threshold, delta.xy );

  // Then discard if there is no edge:
  if ( dot( edges, vec2f( 1.0, 1.0 ) ) == 0.0 ) {
    discard;
  }

  // Calculate right and bottom deltas:
  let Cright = colorTex( offset[1].xy ).rgb;
  t = abs( C - Cright );
  delta.z = max( max( t.r, t.g ), t.b );

  let Cbottom = colorTex( offset[1].zw ).rgb;
  t = abs( C - Cbottom );
  delta.w = max( max( t.r, t.g ), t.b );

  // Calculate the maximum delta in the direct neighborhood:
  var maxDelta = max( max( max( delta.x, delta.y ), delta.z ), delta.w );

  // Calculate left-left and top-top deltas:
  let Cleftleft = colorTex( offset[2].xy ).rgb;
  t = abs( C - Cleftleft );
  delta.z = max( max( t.r, t.g ), t.b );

  let Ctoptop = colorTex( offset[2].zw ).rgb;
  t = abs( C - Ctoptop );
  delta.w = max( max( t.r, t.g ), t.b );

  // Calculate the final maximum delta:
  maxDelta = max( max( maxDelta, delta.z ), delta.w );

  // Local contrast adaptation in action:
  edges *= step( vec2f( 0.5 * maxDelta ), delta.xy );

  return vec4f( edges, 0.0, 0.0 );
}

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  return SMAAColorEdgeDetectionPS( in.vUv, array<vec4f, 3>( in.vOffset0, in.vOffset1, in.vOffset2 ) );
}
`;
}

/* ---------------------------------------------------------- weights (pass 2) */

export function smaaWeightsWGSL({ SMAA_MAX_SEARCH_STEPS = '32' } = {}) {
  return /* wgsl */`
const SMAA_MAX_SEARCH_STEPS: i32 = ${SMAA_MAX_SEARCH_STEPS};
const SMAA_AREATEX_MAX_DISTANCE: i32 = 16;
const SMAA_AREATEX_PIXEL_SIZE: vec2f = ( 1.0 / vec2f( 160.0, 560.0 ) );
const SMAA_AREATEX_SUBTEX_SIZE: f32 = ( 1.0 / 7.0 );
${common}
@group(0) @binding(1) var tDiffuse: texture_2d<f32>;
@group(0) @binding(2) var sDiffuse: sampler;
@group(0) @binding(3) var tArea: texture_2d<f32>;
@group(0) @binding(4) var sArea: sampler;
@group(0) @binding(5) var tSearch: texture_2d<f32>;
@group(0) @binding(6) var sSearch: sampler;
${screenSample('edgesTex', 'tDiffuse', 'sDiffuse', false)}
struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) vUv: vec2f,
  @location(1) vOffset0: vec4f,
  @location(2) vOffset1: vec4f,
  @location(3) vOffset2: vec4f,
  @location(4) vPixcoord: vec2f,
}

fn SMAABlendingWeightCalculationVS(texcoord: vec2f, o: ptr<function, VsOut>) {
  let resolution = U.resolution;
  (*o).vPixcoord = texcoord / resolution;

  // We will use these offsets for the searches later on (see @PSEUDO_GATHER4):
  (*o).vOffset0 = texcoord.xyxy + resolution.xyxy * vec4f( -0.25, 0.125, 1.25, 0.125 ); // WebGL port note: Changed sign in Y and W components
  (*o).vOffset1 = texcoord.xyxy + resolution.xyxy * vec4f( -0.125, 0.25, -0.125, -1.25 ); // WebGL port note: Changed sign in Y and W components

  // And these for the searches, they indicate the ends of the loops:
  (*o).vOffset2 = vec4f( (*o).vOffset0.xz, (*o).vOffset1.yw ) + vec4f( -2.0, 2.0, -2.0, 2.0 ) * resolution.xxyy * f32( SMAA_MAX_SEARCH_STEPS );
}

@vertex fn vs(@builtin(vertex_index) i: u32) -> VsOut {
  var o: VsOut;
  let uv = fullscreenUv(i);
  o.pos = vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0); // GL row order
  o.vUv = uv;
  SMAABlendingWeightCalculationVS(o.vUv, &o);
  return o;
}

// #define SMAASampleLevelZeroOffset( tex, coord, offset ) texture2D( tex, coord + float( offset ) * resolution, 0.0 )
// float( ivec2 ) is offset.x in GLSL (see header).
fn SMAASampleLevelZeroOffset(coord: vec2f, offset: vec2i) -> vec4f {
  return edgesTex( coord + f32( offset.x ) * U.resolution );
}

fn SMAASearchLength(e_in: vec2f, bias: f32, scale: f32) -> f32 {
  // Not required if searchTex accesses are set to point:
  // float2 SEARCH_TEX_PIXEL_SIZE = 1.0 / float2(66.0, 33.0);
  // e = float2(bias, 0.0) + 0.5 * SEARCH_TEX_PIXEL_SIZE +
  //     e * float2(scale, 1.0) * float2(64.0, 32.0) * SEARCH_TEX_PIXEL_SIZE;
  var e = e_in;
  e.r = bias + e.r * scale;
  return 255.0 * textureSampleLevel( tSearch, sSearch, e, 0.0 ).r;
}

fn SMAASearchXLeft(texcoord_in: vec2f, end: f32) -> f32 {
  let resolution = U.resolution;
  var texcoord = texcoord_in;
  /**
    * @PSEUDO_GATHER4
    * This texcoord has been offset by (-0.25, -0.125) in the vertex shader to
    * sample between edge, thus fetching four edges in a row.
    * Sampling with different offsets in each direction allows to disambiguate
    * which edges are active from the four fetched ones.
    */
  var e = vec2f( 0.0, 1.0 );

  for ( var i = 0; i < SMAA_MAX_SEARCH_STEPS; i ++ ) { // WebGL port note: Changed while to for
    e = edgesTex( texcoord ).rg;
    texcoord -= vec2f( 2.0, 0.0 ) * resolution;
    if ( ! ( texcoord.x > end && e.g > 0.8281 && e.r == 0.0 ) ) { break; }
  }

  // We correct the previous (-0.25, -0.125) offset we applied:
  texcoord.x += 0.25 * resolution.x;

  // The searches are bias by 1, so adjust the coords accordingly:
  texcoord.x += resolution.x;

  // Disambiguate the length added by the last step:
  texcoord.x += 2.0 * resolution.x; // Undo last step
  texcoord.x -= resolution.x * SMAASearchLength( e, 0.0, 0.5 );

  return texcoord.x;
}

fn SMAASearchXRight(texcoord_in: vec2f, end: f32) -> f32 {
  let resolution = U.resolution;
  var texcoord = texcoord_in;
  var e = vec2f( 0.0, 1.0 );

  for ( var i = 0; i < SMAA_MAX_SEARCH_STEPS; i ++ ) { // WebGL port note: Changed while to for
    e = edgesTex( texcoord ).rg;
    texcoord += vec2f( 2.0, 0.0 ) * resolution;
    if ( ! ( texcoord.x < end && e.g > 0.8281 && e.r == 0.0 ) ) { break; }
  }

  texcoord.x -= 0.25 * resolution.x;
  texcoord.x -= resolution.x;
  texcoord.x -= 2.0 * resolution.x;
  texcoord.x += resolution.x * SMAASearchLength( e, 0.5, 0.5 );

  return texcoord.x;
}

fn SMAASearchYUp(texcoord_in: vec2f, end: f32) -> f32 {
  let resolution = U.resolution;
  var texcoord = texcoord_in;
  var e = vec2f( 1.0, 0.0 );

  for ( var i = 0; i < SMAA_MAX_SEARCH_STEPS; i ++ ) { // WebGL port note: Changed while to for
    e = edgesTex( texcoord ).rg;
    texcoord += vec2f( 0.0, 2.0 ) * resolution; // WebGL port note: Changed sign
    if ( ! ( texcoord.y > end && e.r > 0.8281 && e.g == 0.0 ) ) { break; }
  }

  texcoord.y -= 0.25 * resolution.y; // WebGL port note: Changed sign
  texcoord.y -= resolution.y; // WebGL port note: Changed sign
  texcoord.y -= 2.0 * resolution.y; // WebGL port note: Changed sign
  texcoord.y += resolution.y * SMAASearchLength( e.gr, 0.0, 0.5 ); // WebGL port note: Changed sign

  return texcoord.y;
}

fn SMAASearchYDown(texcoord_in: vec2f, end: f32) -> f32 {
  let resolution = U.resolution;
  var texcoord = texcoord_in;
  var e = vec2f( 1.0, 0.0 );

  for ( var i = 0; i < SMAA_MAX_SEARCH_STEPS; i ++ ) { // WebGL port note: Changed while to for
    e = edgesTex( texcoord ).rg;
    texcoord -= vec2f( 0.0, 2.0 ) * resolution; // WebGL port note: Changed sign
    if ( ! ( texcoord.y < end && e.r > 0.8281 && e.g == 0.0 ) ) { break; }
  }

  texcoord.y += 0.25 * resolution.y; // WebGL port note: Changed sign
  texcoord.y += resolution.y; // WebGL port note: Changed sign
  texcoord.y += 2.0 * resolution.y; // WebGL port note: Changed sign
  texcoord.y -= resolution.y * SMAASearchLength( e.gr, 0.5, 0.5 ); // WebGL port note: Changed sign

  return texcoord.y;
}

fn SMAAArea(dist: vec2f, e1: f32, e2: f32, offset: f32) -> vec2f {
  // Rounding prevents precision errors of bilinear filtering:
  var texcoord = f32( SMAA_AREATEX_MAX_DISTANCE ) * round( 4.0 * vec2f( e1, e2 ) ) + dist;

  // We do a scale and bias for mapping to texel space:
  texcoord = SMAA_AREATEX_PIXEL_SIZE * texcoord + ( 0.5 * SMAA_AREATEX_PIXEL_SIZE );

  // Move to proper place, according to the subpixel offset:
  texcoord.y += SMAA_AREATEX_SUBTEX_SIZE * offset;

  return textureSampleLevel( tArea, sArea, texcoord, 0.0 ).rg;
}

fn SMAABlendingWeightCalculationPS(texcoord: vec2f, pixcoord: vec2f, offset: array<vec4f, 3>, subsampleIndices: vec4i) -> vec4f {
  let resolution = U.resolution;
  var weights = vec4f( 0.0, 0.0, 0.0, 0.0 );

  let e = edgesTex( texcoord ).rg;

  if ( e.g > 0.0 ) { // Edge at north
    var d: vec2f;

    // Find the distance to the left:
    var coords: vec2f;
    coords.x = SMAASearchXLeft( offset[ 0 ].xy, offset[ 2 ].x );
    coords.y = offset[ 1 ].y; // offset[1].y = texcoord.y - 0.25 * resolution.y (@CROSSING_OFFSET)
    d.x = coords.x;

    // Now fetch the left crossing edges, two at a time using bilinear
    // filtering. Sampling at -0.25 (see @CROSSING_OFFSET) enables to
    // discern what value each edge has:
    let e1 = edgesTex( coords ).r;

    // Find the distance to the right:
    coords.x = SMAASearchXRight( offset[ 0 ].zw, offset[ 2 ].y );
    d.y = coords.x;

    // We want the distances to be in pixel units (doing this here allow to
    // better interleave arithmetic and memory accesses):
    d = d / resolution.x - pixcoord.x;

    // SMAAArea below needs a sqrt, as the areas texture is compressed
    // quadratically:
    let sqrt_d = sqrt( abs( d ) );

    // Fetch the right crossing edges:
    coords.y -= 1.0 * resolution.y; // WebGL port note: Added
    let e2 = SMAASampleLevelZeroOffset( coords, vec2i( 1, 0 ) ).r;

    // Ok, we know how this pattern looks like, now it is time for getting
    // the actual area:
    let area = SMAAArea( sqrt_d, e1, e2, f32( subsampleIndices.y ) );
    weights.r = area.r;
    weights.g = area.g;
  }

  if ( e.r > 0.0 ) { // Edge at west
    var d: vec2f;

    // Find the distance to the top:
    var coords: vec2f;

    coords.y = SMAASearchYUp( offset[ 1 ].xy, offset[ 2 ].z );
    coords.x = offset[ 0 ].x; // offset[1].x = texcoord.x - 0.25 * resolution.x;
    d.x = coords.y;

    // Fetch the top crossing edges:
    let e1 = edgesTex( coords ).g;

    // Find the distance to the bottom:
    coords.y = SMAASearchYDown( offset[ 1 ].zw, offset[ 2 ].w );
    d.y = coords.y;

    // We want the distances to be in pixel units:
    d = d / resolution.y - pixcoord.y;

    // SMAAArea below needs a sqrt, as the areas texture is compressed
    // quadratically:
    let sqrt_d = sqrt( abs( d ) );

    // Fetch the bottom crossing edges:
    coords.y -= 1.0 * resolution.y; // WebGL port note: Added
    let e2 = SMAASampleLevelZeroOffset( coords, vec2i( 0, 1 ) ).g;

    // Get the area for this direction:
    let area = SMAAArea( sqrt_d, e1, e2, f32( subsampleIndices.x ) );
    weights.b = area.r;
    weights.a = area.g;
  }

  return weights;
}

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  return SMAABlendingWeightCalculationPS( in.vUv, in.vPixcoord, array<vec4f, 3>( in.vOffset0, in.vOffset1, in.vOffset2 ), vec4i( 0 ) );
}
`;
}

/* ------------------------------------------------------------ blend (pass 3) */

export function smaaBlendWGSL() {
  return /* wgsl */`
${common}
@group(0) @binding(1) var tDiffuse: texture_2d<f32>;
@group(0) @binding(2) var sDiffuse: sampler;
@group(0) @binding(3) var tColor: texture_2d<f32>;
@group(0) @binding(4) var sColor: sampler;
${screenSample('blendTex', 'tDiffuse', 'sDiffuse', false)}
${screenSample('colorTex', 'tColor', 'sColor', true)}
struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) vUv: vec2f,
  @location(1) vOffset0: vec4f,
  @location(2) vOffset1: vec4f,
}

fn SMAANeighborhoodBlendingVS(texcoord: vec2f, o: ptr<function, VsOut>) {
  let resolution = U.resolution;
  (*o).vOffset0 = texcoord.xyxy + resolution.xyxy * vec4f( -1.0, 0.0, 0.0, 1.0 ); // WebGL port note: Changed sign in W component
  (*o).vOffset1 = texcoord.xyxy + resolution.xyxy * vec4f( 1.0, 0.0, 0.0, -1.0 ); // WebGL port note: Changed sign in W component
}

@vertex fn vs(@builtin(vertex_index) i: u32) -> VsOut {
  var o: VsOut;
  let uv = fullscreenUv(i);
  o.pos = vec4f(uv * 2.0 - 1.0, 0.0, 1.0);
  o.vUv = uv;
  SMAANeighborhoodBlendingVS(o.vUv, &o);
  return o;
}

fn SMAANeighborhoodBlendingPS(texcoord_in: vec2f, offset: array<vec4f, 2>) -> vec4f {
  let resolution = U.resolution;
  var texcoord = texcoord_in;
  // Fetch the blending weights for current pixel:
  var a: vec4f;
  let axz = blendTex( texcoord ).xz;
  a.x = axz.x;
  a.z = axz.y;
  a.y = blendTex( offset[ 1 ].zw ).g;
  a.w = blendTex( offset[ 1 ].xy ).a;

  // Is there any blending weight with a value greater than 0.0?
  if ( dot( a, vec4f( 1.0, 1.0, 1.0, 1.0 ) ) < 1e-5 ) {
    return colorTex( texcoord );
  } else {
    // Up to 4 lines can be crossing a pixel (one through each edge). We
    // favor blending by choosing the line with the maximum weight for each
    // direction:
    var offset2: vec2f;
    offset2.x = select( -a.b, a.a, a.a > a.b ); // left vs. right
    offset2.y = select( a.r, -a.g, a.g > a.r ); // top vs. bottom // WebGL port note: Changed signs

    // Then we go in the direction that has the maximum weight:
    if ( abs( offset2.x ) > abs( offset2.y ) ) { // horizontal vs. vertical
      offset2.y = 0.0;
    } else {
      offset2.x = 0.0;
    }

    // Fetch the opposite color and lerp by hand:
    var C = colorTex( texcoord );
    texcoord += sign( offset2 ) * resolution;
    var Cop = colorTex( texcoord );
    let s = select( abs( offset2.y ), abs( offset2.x ), abs( offset2.x ) > abs( offset2.y ) );

    // WebGL port note: Added gamma correction
    C = vec4f( pow( C.xyz, vec3f( 2.2 ) ), C.w );
    Cop = vec4f( pow( Cop.xyz, vec3f( 2.2 ) ), Cop.w );
    var mixed = mix( C, Cop, s );
    mixed = vec4f( pow( mixed.xyz, vec3f( 1.0 / 2.2 ) ), mixed.w );

    return mixed;
  }
}

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  return SMAANeighborhoodBlendingPS( in.vUv, array<vec4f, 2>( in.vOffset0, in.vOffset1 ) );
}
`;
}
