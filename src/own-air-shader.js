// Air of the worlds no atmosphere pass draws, in closed form: how much light
// gets through a round, exponential atmosphere, and what that air adds in front
// of the body for an eye outside it. One source for the WGSL world pass and the
// WebGL fallback, for ground, sea and cloud decks alike. The loose constants
// are fitted to the pass, so a world keeps its look when the pass takes it over.

// From the height of an airliner up to the edge of space the eye discounts the even
// blue veil over the land, down to these shares of it. Where the air is too deep
// to see through the veil is the view and stays whole; and so it does on worlds
// under much more air than ours, or their snow turns yellow and their seas violet.
// From orbit it is what the open sea shines with, and stays whole as well: without
// it the seas were all but black. overhead: green depth of the gas straight up;
// height: of the eye, in metres.
const VEIL = [0.7, 0.57, 0.45], CLEAR = [0.35, 0.75], MUCH = [0.08, 0.17];
export const veilShare = (through, overhead, height, vec3) => `mix(${vec3}(1.0), ${vec3}(${VEIL.join(', ')}), smoothstep(${CLEAR.join(', ')}, ${through}) * (1.0 - smoothstep(${MUCH.join(', ')}, ${overhead}))
  * smoothstep(2000.0, 14000.0, ${height}) * (1.0 - smoothstep(50000.0, 320000.0, ${height})))`;

export function ownAirShader(wgsl) {
  const f = wgsl ? 'let' : 'float', v = wgsl ? 'let' : 'vec3';
  const f32 = wgsl ? 'f32' : 'float', v3 = wgsl ? 'vec3f' : 'vec3', v4 = wgsl ? 'vec4f' : 'vec4';
  const member = (type, name) => wgsl ? `${name}: ${type},` : `${type} ${name};`;
  const fn = (type, name, ...args) => wgsl
    ? `fn ${name}(${args.map(([t, n]) => `${n}: ${t}`).join(', ')}) -> ${type}`
    : `${type} ${name}(${args.map(([t, n]) => `${t} ${n}`).join(', ')})`;
  return /* glsl */`
    // Coefficients already carry the density of this air. ground: mean colour
    // of the land and sea below. shape: ground radius, scale heights of gas and
    // of dust, half width of the ozone layer. level: see airLevel.
    struct Air {
      ${member(v3, 'gas')} ${member(v3, 'dust')} ${member(v3, 'dustLoss')} ${member(v3, 'ozone')} ${member(v3, 'ground')}
      ${member(v4, 'shape')} ${member(f32, 'forward')} ${member(f32, 'level')}
    }${wgsl ? '' : ';'}
    // Air along a ray that climbs away, in scale heights; one straight up.
    ${fn(f32, 'airChapman', [f32, 'x'], [f32, 'mu'])} {
      ${f} c = sqrt(1.5707963267948966 * max(x, 1.0));
      return c / ((c - 1.0) * max(mu, 0.0) + 1.0);
    }
    ${fn(f32, 'airColumn', [f32, 'altitude'], [f32, 'mu'], [f32, 'groundR'], [f32, 'scaleHeight'])} {
      ${f} r = groundR + altitude;
      if (mu >= 0.0) { return exp(-altitude / scaleHeight) * airChapman(r / scaleHeight, mu); }
      // Below the horizontal: down to the lowest point of the ray and out again.
      ${f} tangentR = max(r * sqrt(max(0.0, 1.0 - mu * mu)), groundR);
      ${f} tangentH = tangentR - groundR;
      ${f} back = exp(-max(0.0, altitude - tangentH) / scaleHeight) * airChapman(r / scaleHeight, -mu);
      return exp(-tangentH / scaleHeight)
        * max(0.0, 2.0 * sqrt(1.5707963267948966 * tangentR / scaleHeight) - back);
    }
    // The absorbing layer rides three scale heights up, over all the rest: its
    // whole depth along a ray that climbs away, in half widths.
    ${fn(f32, 'airLayer', [f32, 'x'], [f32, 'mu'])} {
      ${f} low = x / (x + 3.13);
      ${f} up = max(mu, 0.0);
      return 1.0 / sqrt(1.0 - low * low * (1.0 - up * up));
    }
    // levelAir() of atmosphere-physics.js for a whole ray: one that grazes the
    // ground crosses "level" times its air, a steep one hardly more than its own.
    ${fn(f32, 'airLevel', ['Air', 'air'], [f32, 'mu'])} {
      ${f} up = max(mu, 0.0);
      return 1.0 + (air.level - 1.0) / (1.0 + 25.0 * (up * up + air.shape.y / air.shape.x));
    }
    // Optical depth from a point to space: gas and dust, then with the layer.
    ${fn(v3, 'airHaze', ['Air', 'air'], [f32, 'altitude'], [f32, 'mu'])} {
      return (air.gas * (airColumn(altitude, mu, air.shape.x, air.shape.y) * air.shape.y)
        + air.dustLoss * (airColumn(altitude, mu, air.shape.x, air.shape.z) * air.shape.z)) * airLevel(air, mu);
    }
    ${fn(v3, 'airOzone', ['Air', 'air'], [f32, 'mu'])} {
      return air.ozone * (air.shape.w * airLayer(air.shape.x / air.shape.y, mu) * airLevel(air, mu));
    }
    ${fn(v3, 'airDepth', ['Air', 'air'], [f32, 'altitude'], [f32, 'mu'])} {
      return airHaze(air, altitude, mu) + airOzone(air, mu);
    }
    // Light that has bounced around, off the ground and off the air itself, as a
    // share of the star's. It reaches past the terminator. shade: how much of the
    // way in it has come through, more down on the ground than seen from outside.
    ${fn(v3, 'airGlow', ['Air', 'air'], [f32, 'sunMu'], [f32, 'shade'])} {
      ${v} bounce = air.ground * exp(-airDepth(air, 0.0, 1.0));
      ${v} scatter = air.gas * air.shape.y + air.dust * air.shape.z;
      return (bounce * (0.159 * max(sunMu, 0.0)) + scatter * (0.127 * smoothstep(-0.156, 0.0, sunMu)))
        * exp(-airHaze(air, 0.0, max(sunMu, 0.0)) * shade - airOzone(air, sunMu)) / (${v3}(1.0) - bounce * 0.65);
    }
    // Light of one star that the air over a point sends to the eye. mu and sunMu
    // are the heights of eye and star over that point.
    ${fn(v3, 'airVeil', ['Air', 'air'], [f32, 'altitude'], [f32, 'mu'], [f32, 'sunMu'], [f32, 'cosTheta'])} {
      // It is scattered some way out toward the eye, where the sun stands at
      // another height.
      ${f} level = airLevel(air, mu);
      ${f} path = airColumn(altitude, mu, air.shape.x, air.shape.y) * air.shape.y * level;
      ${f} r = air.shape.x + altitude;
      ${f} reach = 1.9 * path;
      ${f} lit = (r * sunMu - reach * cosTheta) / sqrt(r * r + reach * (reach + 2.0 * r * mu));
      // Past the terminator only the air above the planet's shadow is lit, by
      // light that has grazed the ground on its way.
      ${f} dip = min(lit, 0.0);
      ${f} rise = 0.5 * r * dip * dip;
      ${f} left = exp(-rise / air.shape.y);
      ${v} side = airHaze(air, altitude, abs(lit));
      ${wgsl ? 'var' : 'vec3'} way = side;
      if (lit < 0.0) { way = airHaze(air, altitude, 0.0) * 2.0 - side * left; }
      ${v} gas = air.gas * (path * left);
      ${v} dust = air.dust * (airColumn(altitude, mu, air.shape.x, air.shape.z) * air.shape.z * level * exp(-rise / air.shape.z));
      ${f} g = air.forward;
      ${f} gasPhase = 0.0596831 * (1.0 + cosTheta * cosTheta);
      ${f} dustPhase = 0.0795775 * (1.0 - g * g) / pow(max(0.02, 1.0 + g * g - 2.0 * g * cosTheta), 1.5);
      ${v} seen = max(airHaze(air, altitude, mu), ${v3}(1e-5));
      ${v} both = max(seen * left + way, ${v3}(1e-5));
      ${v} once = (gas * gasPhase + dust * dustPhase) * (${v3}(1.0) - exp(-both)) / both * exp(-airOzone(air, lit));
      ${v} often = (gas + dust) * airGlow(air, lit, 0.35) * (${v3}(1.0) - exp(-seen)) / seen;
      return (once + often) * exp(-airOzone(air, mu));
    }
    // Dust on an airless world sends light back the way it came. A full disc
    // stays bright right to its edge and a phase only darkens toward the
    // terminator (McEwen's lunar-Lambert mix). Relative to Lambert.
    ${fn(f32, 'dustGain', [f32, 'weight'], [v3, 'normal'], [v3, 'light'], [v3, 'view'])} {
      if (weight <= 0.0) { return 1.0; }
      ${f} phase = degrees(acos(clamp(dot(light, view), -1.0, 1.0)));
      ${f} lunar = clamp(1.0 - phase * (0.019 - phase * (0.000242 - phase * 1.46e-6)), 0.0, 1.0);
      ${f} mu = max(dot(normal, light), 0.0) + max(dot(normal, view), 0.0);
      return mix(1.0, 2.0 * lunar / max(mu, 0.12) + 1.0 - lunar, weight);
    }
  `;
}
