import { lightingShader, lightingOutput } from './lighting-surface.js';

// Generate a second evaluation of the authored vertex entry, including calls to
// wind, billboard, skin and morph helpers. Only its clip position is consumed.
const attributes = /@\w+\([^)]*\)\s*/g;
const names = (params) => [...params.replace(attributes, '').matchAll(/\b(\w+)\s*:/g)].map(m => m[1]);

function functions(source) {
  const result = new Map();
  for (const match of source.matchAll(/\bfn\s+(\w+)\s*\((.*?)\)\s*(?:->\s*([^{]+))?\s*\{/gs)) {
    let end = match.index + match[0].length, depth = 1;
    while (depth && end < source.length) {
      const c = source[end++];
      if (c === '{') depth++;
      if (c === '}') depth--;
    }
    result.set(match[1], { params: match[2], type: match[3]?.trim(),
      body: source.slice(match.index + match[0].length - 1, end) });
  }
  return result;
}

export const temporalFormats = ['rg16float', 'r8unorm', 'r8unorm', 'r32float'];

// A volume can cover an entire pixel despite being in the transparent
// pass. Its motion and history masks follow the same coverage as colour.
export function hasVolumeMotion(source) {
  return source.includes('/* @motion');
}

export function temporalShader(source, vertex, transparent, streams = 0, attributesList = [], points = false, water = false, lighting = false, resolve = null) {
  // Comments sometimes contain example signatures or unmatched braces.
  if (lighting) source = lightingShader(source, water);
  // A ray-integrated material can supply the previous clip position,
  // current device depth and rejection masks of the visible medium.
  // Only the temporal variant has access to the previous transforms.
  const ray = hasVolumeMotion(source);
  if (ray) source = 'var<private> motionClip: vec4f; var<private> motionSurface: vec3f;\n'
    + source.replace(/\/\* @motion\b([\s\S]*?)\*\//g, '$1');
  let code = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '');
  const funcs = functions(code), vs = funcs.get(vertex), fs = funcs.get('fs');
  const replacements = new Map();
  for (const [variable, pair] of [['frame', 'CameraPair'], ['object', 'ObjectPair'], ['U', 'MaterialPair']]) {
    const pattern = new RegExp('var<uniform>\\s+' + variable + '\\s*:\\s*(\\w+);');
    const type = pattern.exec(code)?.[1];
    if (!type) continue;
    code = code.replace(pattern, 'var<uniform> ' + pair + 'Data: ' + pair + ';')
      .replace(new RegExp('\\b' + variable + '\\.', 'g'), pair + 'Data.current.');
    code += '\nstruct ' + pair + ' { current: ' + type + ', @align(16) previous: ' + type
      + (variable === 'frame' ? ', jitter: vec4f' : '') + ', }\n';
    replacements.set(variable, pair + 'Data.previous');
  }
  const cloned = new Set(), extra = [];
  if (code.includes('var<storage, read> deform:')) {
    extra.push('@group(3) @binding(3) var<storage, read> previousPose: DeformInputs;');
    replacements.set('deform', 'previousPose');
  }
  if (code.includes('var<storage, read> bones:')) {
    extra.push('@group(3) @binding(4) var<storage, read> previousBones: array<mat4x4f>;');
    replacements.set('bones', 'previousBones');
  }
  // (what goes with the eye has no earlier place: fooNow() reads this frame's
  // uniforms in the earlier pose too, and says where it stands now)
  function clone(name) {
    if (cloned.has(name)) return;
    cloned.add(name);
    const f = funcs.get(name);
    const body = f.body.replace(/\b(\w+)\b/g, (word, _, index, text) => {
      if (funcs.has(word) && /^\s*\(/.test(text.slice(index + word.length))) {
        if (word.endsWith('Now')) return word;
        clone(word);
        return 'prior_' + word;
      }
      return replacements.get(word) ?? word;
    });
    extra.push('fn prior_' + name + '(' + f.params.replace(attributes, '') + ')'
      + (f.type ? ' -> ' + f.type.replace(attributes, '') : '') + ' ' + body);
  }
  clone(vertex);
  const oldType = vs.type.replace(attributes, ''), scalar = oldType === 'vec4f';
  const fields = scalar ? '@builtin(position) position: vec4f,' : new RegExp('struct\\s+' + oldType + '\\s*\\{([^}]*)\\}').exec(code)[1];
  const pos = /@builtin\(position\)\s*(\w+)/.exec(fields)[1];
  const location = 1 + Math.max(-1, ...Array.from(fields.matchAll(/@location\((\d+)\)/g), m => +m[1]));
  const currentArgs = names(vs.params);
  const oldArgs = [...currentArgs];
  const moreInputs = [];
  function index(builtin) {
    const found = new RegExp('@builtin\\(' + builtin + '\\)\\s*(\\w+)').exec(vs.params);
    if (found) return found[1];
    const declaration = '@builtin(' + builtin + ') prior_' + builtin + ': u32';
    if (!moreInputs.includes(declaration)) moreInputs.push(declaration);
    return 'prior_' + builtin;
  }
  function replaceInput(location, value) {
    const match = new RegExp('@location\\(' + location + '\\)\\s*(\\w+)').exec(vs.params);
    if (match) oldArgs[currentArgs.indexOf(match[1])] = value;
  }
  if (streams & 1) {
    const id = index(points ? 'instance_index' : 'vertex_index');
    extra.push('@group(1) @binding(1) var<storage,read> priorPositions: array<f32>;');
    replaceInput(attributesList.findIndex(([a])=>a==='position'), 'vec3f(' +
      [0,1,2].map(n=>'priorPositions[3u*'+id+'+'+n+'u]').join(',') + ')');
  }
  if (streams & 2) {
    const id = index('instance_index');
    extra.push('@group(1) @binding(2) var<storage,read> priorInstances: array<mat4x4f>;');
    for (let i=0;i<4;i++) replaceInput(attributesList.length+i,'priorInstances['+id+']['+i+']');
  }
  if (streams & 4) {
    extra.push('@group(1) @binding(3) var<storage,read> priorMorphs: array<f32>;');
    replaceInput(attributesList.findIndex(([a])=>a==='aLodMorph'), 'priorMorphs['+index('vertex_index')+']');
  }
  const args = currentArgs.join(', ');
  const wrapperInputs = [vs.params.trim().replace(/,$/,''),...moreInputs].filter(Boolean).join(', ');
  const current = funcs.get(vertex).body.replace(/\b(frame|object|U)\./g, (s, v) => replacements.get(v)?.replace('previous', 'current') + '.');
  extra.push('fn fsrCurrent(' + vs.params.replace(attributes, '') + ') -> ' + oldType + ' ' + current);
  extra.push('struct TemporalVertex { ' + fields.trim().replace(/,?$/, ',') + ' @location(' + location + ') prior: vec4f, }');
  const varyings = scalar ? 'c' : names(fields).map(n => 'c.' + n).join(', ');
  extra.push('@vertex fn temporalVertex(' + wrapperInputs + ') -> TemporalVertex { let c = fsrCurrent(' + args
    + '); return TemporalVertex(' + varyings + ', prior_' + vertex + '(' + oldArgs.join(', ') + ')' + (scalar ? '' : '.' + pos) + '); }');
  const customDepth = fs.type.includes('WindowDepthColor');
  const params = fs.params.trim(), argNames = names(params);
  const fragPos = scalar ? 'pixel' : argNames[0] + '.' + pos;
  const color = customDepth ? 'shaded.color' : 'shaded';
  const shade = fs.body.replace(/\b(frame|object|U)\./g, (s, v) => replacements.get(v)?.replace('previous', 'current') + '.');
  extra.push('@diagnostic(off, derivative_uniformity) fn fsrShade(' + fs.params.replace(attributes, '')
    + ') -> ' + fs.type.replace(attributes, '') + ' ' + shade);
  const maskType = ray ? 'vec4f' : 'f32';
  extra.push('struct TemporalPixel { @location(0) color: vec4f, @location(1) motion: vec4f,'
    + ' @location(2) reactive: ' + maskType + ', @location(3) composition: ' + maskType + ', @location(4) surfaceDepth: f32,'
    + (lighting ? lightingOutput : '')
    + (customDepth ? '@builtin(frag_depth) depth: f32,' : '') + '}');
  // Waves already supply velocity and depth. Keep history over opaque ocean
  // while increasing rejection where the bottom and surface mix.
  let masks = transparent ? 'clamp(c.a*0.85, 0.0, 0.95), clamp(c.a, 0.0, 1.0)' : '0.0, 0.0';
  if (water) masks = 'clamp(c.a*(0.2+1.6*(1.0-c.a)),0.0,1.0), clamp(c.a*(0.12+2.0*(1.0-c.a)),0.0,1.0)';
  if (ray) masks = 'vec4f(motionSurface.y,0.0,0.0,c.a), vec4f(motionSurface.z,0.0,0.0,c.a)';
  const previous = ray ? 'motionClip' : 'prior';
  const sampleDepth = ray ? 'motionSurface.x' : customDepth ? 'shaded.depth' : fragPos + '.z';
  const motion = 'let uv = (' + fragPos + '.xy - CameraPairData.jitter.xy) / CameraPairData.current.viewport.zw;'
    + 'let motion = select(vec2f(0), ' + previous + '.xy / max(' + previous + '.w, 1e-8) * vec2f(0.5,-0.5) + 0.5 - uv, ' + previous + '.w > 0.0);';
  const output = 'return TemporalPixel(c, vec4f(clamp(motion,vec2f(-2),vec2f(2)),0.0,clamp(c.a,0.0,1.0)), '
    + masks
    + ', ' + sampleDepth
    + (lighting ? ', coveredMaterial(' + (water ? '0.0' : 'c.a') + '), lightingEnvironment' : '')
    + (customDepth ? ', shaded.depth' : '') + ');';
  extra.push('@diagnostic(off, derivative_uniformity) @fragment fn ' + (lighting ? 'lightingFragment' : 'temporalFragment') + '(' + (params ? params.replace(/,\s*$/, '') + ', ' : '')
    + (scalar ? '@builtin(position) pixel: vec4f, ' : '') + '@location(' + location + ') prior: vec4f) -> TemporalPixel {'
    + 'let shaded = fsrShade(' + argNames.join(',') + '); let c = ' + color + ';'
    + motion + output + ' }');
  if (resolve) extra.push(resolve(location, motion, output));
  return code + '\n' + extra.join('\n');
}
