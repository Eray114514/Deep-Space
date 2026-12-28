// Bay vertices already carry baked light. Outside, a single sun and the
// planet fill light the cladding. Keep the signs and the window atlas legible.
export function compactPortFinish(lampOffset) {
  return /* wgsl */`
@fragment fn fs(i: Out) -> @location(0) vec4f {
  let n = normalize(i.norm);
  let v = normalize(i.eye);
  let kind = i.kind + select(0.0,${lampOffset}.0,i.kind < -${lampOffset}.0 + 0.1);
  let grain = textureSample(finishTex,finishSampler,i.uv*0.36).rgb;
  let interior = kind < -10.5 && kind > -21.5;
  var base = i.coat.rgb * (0.92+0.16*grain.g);
  let sun = max(dot(n,U.sun),0.0);
  let sky = 0.09+0.18*U.bounce*(0.5+0.5*dot(n,U.up));
  var color = base*(vec3f(sky)+U.flux*sun);
  let grazing = pow(1.0-clamp(dot(v,n),0.0,1.0),4.0);
  color += vec3f(0.035,0.047,0.065)*grazing;
  let dx = dpdx(i.uv);
  let dy = dpdy(i.uv);
  if (interior) {
    color = base + vec3f(0.022,0.03,0.041)*grazing;
    if (kind > -14.5 && kind < -13.5) { color = base*2.0; }
    if (kind > -17.5 && kind < -16.5) { color = base*(0.09+U.warning*2.5); }
  } else if (kind >= 3.5) {
    let rows = 1.0+step(11.5,kind)-step(15.5,kind);
    let st = vec2f(i.uv.x,1.0-(max(0.0,round(kind)-4.0)+rows*(1.0-i.uv.y))/16.0);
    let ink = textureSampleGrad(signs,signsSampler,st,dx*vec2f(1.0,rows/16.0),dy*vec2f(1.0,rows/16.0)).rgb;
    color = ink*ink*(0.65+0.35*sun);
  } else if (kind >= 0.5 && kind < 1.5) {
    let window = textureSampleGrad(hull,hullSampler,i.uv/64.0,dx/64.0,dy/64.0).rgba;
    color = vec3f(0.016,0.029,0.045)*(1.0+sun) + mix(vec3f(0.52,0.77,1.0),vec3f(1.3,0.74,0.42),window.r)*window.a;
  } else if (kind < -21.5) {
    color += base*vec3f(0.34,0.25,0.16);
  }
  return vec4f(color,clamp(i.coverage,0.0,1.0));
}
`;
}
