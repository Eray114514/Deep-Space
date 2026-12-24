import { geometry } from './field.js';

// Units are half spans. The two outboard intervals of x mark the moving
// wing and its separate primaries. Keep the keel, neck and bill rigid.
export function birdShape() {
  const vertices = [], indices = [];
  const point = (x, y, z) => vertices.push(x, y, z) / 3 - 1;
  const strip = (a, b, c, d) => indices.push(a, b, c, c, b, d);
  let start;
  for (const [z, y, w, h] of [
    [-0.31, 0.02, 0.024, 0.02], [-0.16, 0.003, 0.071, 0.062],
    [0.02, -0.01, 0.095, 0.098], [0.15, 0, 0.082, 0.078],
    [0.226, 0.031, 0.054, 0.054], [0.285, 0.046, 0.059, 0.062],
    [0.34, 0.045, 0.044, 0.043], [0.355, 0.042, 0.026, 0.023], [0.44, 0.027, 0.004, 0.005],
  ]) {
    const next = vertices.length / 3;
    for (let j = 0; j < 8; j++) {
      const t = j * Math.PI / 4;
      point(w * Math.cos(t), y + h * Math.sin(t), z);
      const k = (j + 1) % 8;
      if (start !== undefined) strip(start + j, next + j, start + k, next + k);
    }
    start = next;
  }
  for (let j = -5; j <= 5; j++) {
    const n = point(j * 0.009, 0.015, -0.16);
    point(j * 0.024, 0.045, -0.425 + 0.0014 * j * j);
    if (j > -5) strip(n - 2, n - 1, n, n + 1);
  }
  for (const side of [-1, 1]) {
    let last;
    for (const [x, lead, back] of [[0.055, 0.104, -0.195], [0.21, 0.09, -0.197],
      [0.37, 0.126, -0.16], [0.48, 0.158, -0.12], [0.63, 0.102, -0.125],
      [0.77, 0.003, -0.15], [0.88, -0.088, -0.161], [0.992, -0.196, -0.2]]) {
      const n = point(side * (2 + x), 0.015, lead);
      point(side * (2 + x), 0.042, 0.62 * lead + 0.38 * back);
      point(side * (2 + x), -0.004, back);
      if (last !== undefined) {
        strip(last, n, last + 1, n + 1);
        strip(last + 1, n + 1, last + 2, n + 2);
      }
      last = n;
    }
    for (let j = 0; j < 6; j++) {
      const z = 0.084 - j * 0.055;
      const n = point(side * 4.7, 0, z + 0.041);
      point(side * 4.71, 0, z - 0.035);
      point(side * (5.025 - 0.009 * (j - 2) ** 2), 0.01, z * 1.48 - 0.039);
      indices.push(n, n + 1, n + 2);
    }
  }
  return geometry(vertices, indices);
}

export const plumage = /* wgsl */`
@vertex fn vs(i: In) -> Out {
  let phase = i.gait.x;
  let beat = i.gait.y;
  let kind = i.gait.z;
  let fan = i.gait.w;
  let eagle = kind == 2.0;
  let gull = kind == 0.0;
  var p = i.p;
  var plumage = i.color.rgb;
  if (abs(p.x) > 1.0) {
    let fingers = abs(p.x) > 3.5;
    let u = abs(p.x) - select(2.0, 4.0, fingers);
    let arm = min(0.43, u - 0.055);
    let hand = max(0.0, u - 0.485);
    // Elbows lead the wrists. On recovery the carpal joint closes,
    // the primaries trail and twist, and only then extend into the stroke.
    let recovery = beat * smoothstep(-0.45,0.93,cos(phase));
    let shoulder = mix(select(0.10,0.26,gull), 0.18 + 0.87 * sin(phase), beat);
    let wrist = mix(select(-0.04,-0.23,gull), 1.1 * sin(phase - 0.73) - 0.67 * recovery, beat);
    let sweep = 0.84 * recovery + 0.18 * fan;
    let broad = smoothstep(0.43,0.96,u);
    if (eagle && !fingers) { p.z = p.z * (1.3 + broad * 0.35) + 0.24 * broad; }
    let rest = 1.0 - fan;
    let tip = hand * cos(wrist);
    let x = 0.055 + arm * cos(shoulder) + tip * cos(sweep);
    let twist = (p.z - 0.04) * beat * (0.32 * cos(phase - u) - recovery * u);
    let y = p.y + arm * sin(shoulder) + hand * sin(wrist) + twist + 0.09 * hand * hand * sin(phase-1.42) * beat;
    let z = p.z - hand * sin(sweep) - arm * recovery * 0.26;
    p = vec3f(sign(p.x) * mix(0.078 + 0.012*u, x, fan), mix(0.026 + 0.04 * z,y,fan), mix(0.04-0.39*u,z,fan));
    if (fingers && !eagle) { p = vec3f(0.0); }
    if (gull) { plumage *= mix(vec3f(0.68,0.74,0.8),vec3f(0.042),smoothstep(0.72,0.91,u)); }
    if (eagle || fingers) { plumage *= 1.0 - 0.56 * broad; }
    plumage *= 1.0 - rest * 0.24;
  } else {
    if (p.z > 0.346) { plumage = select(vec3f(0.08,0.047,0.025), vec3f(0.77,0.38,0.063), gull); }
    if (p.z < -0.32) {
      p.x *= select(1.0,1.52,eagle) + 0.26 * abs(i.f.w);
      p.y += 0.016 * beat * sin(phase - 0.6);
    }
    if (kind == 3.0) { p.z *= 1.2; p.y += smoothstep(0.12,0.28,p.z)*0.06; }
  }
  p.y -= beat * 0.036 * sin(phase - 0.5);
  let right = i.r.xyz;
  let up = cross(i.f.xyz,right);
  let wing = right*cos(i.f.w) + up*sin(i.f.w);
  let at = i.pos.xyz + i.pos.w * (wing*p.x + cross(i.f.xyz,wing)*p.y + i.f.xyz*p.z);
  return placed(at,plumage,i.r.w,0.0,0.035,0.0,vec2f(0.0));
}
`;
