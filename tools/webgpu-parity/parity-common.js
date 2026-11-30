// Shared browser + Node utilities for WebGPU parity capture/replay.

export function flipRows(arr, width, height, channels) {
  const rowLen = width * channels;
  const out = new arr.constructor(arr.length);
  for (let y = 0; y < height; y++) {
    const srcOff = y * rowLen;
    const dstOff = (height - 1 - y) * rowLen;
    out.set(arr.subarray(srcOff, srcOff + rowLen), dstOff);
  }
  return out;
}

export function serializeUniformValue(val) {
  if (val === null || val === undefined) return { __t: 'null', v: null };
  if (typeof val === 'number' || typeof val === 'boolean') return { __t: 'prim', v: val };
  if (val.isVector2) return { __t: 'v2', v: [val.x, val.y] };
  if (val.isVector3) return { __t: 'v3', v: [val.x, val.y, val.z] };
  if (val.isVector4) return { __t: 'v4', v: [val.x, val.y, val.z, val.w] };
  if (val.isColor) return { __t: 'color', v: [val.r, val.g, val.b] };
  if (val.isMatrix3) return { __t: 'm3', v: [...val.elements] };
  if (val.isMatrix4) return { __t: 'm4', v: [...val.elements] };
  if (ArrayBuffer.isView(val)) return { __t: 'typed', ctor: val.constructor.name, v: [...val] };
  if (Array.isArray(val)) return { __t: 'arr', v: val.map((item) => serializeUniformValue(item)) };
  if (typeof val.x === 'number' && typeof val.y === 'number') {
    if (typeof val.w === 'number') return { __t: 'v4', v: [val.x, val.y, val.z, val.w] };
    if (typeof val.z === 'number') return { __t: 'v3', v: [val.x, val.y, val.z] };
    return { __t: 'v2', v: [val.x, val.y] };
  }
  if (typeof val.r === 'number' && typeof val.g === 'number' && typeof val.b === 'number') {
    return { __t: 'color', v: [val.r, val.g, val.b] };
  }
  return { __t: 'raw', v: val };
}

export function deserializeUniformValue(obj, THREE) {
  if (!obj || obj.__t === 'null') return null;
  switch (obj.__t) {
    case 'prim':
    case 'raw':
      return obj.v;
    case 'v2':
      return new THREE.Vector2(obj.v[0], obj.v[1]);
    case 'v3':
      return new THREE.Vector3(obj.v[0], obj.v[1], obj.v[2]);
    case 'v4':
      return new THREE.Vector4(obj.v[0], obj.v[1], obj.v[2], obj.v[3]);
    case 'color':
      return new THREE.Color(obj.v[0], obj.v[1], obj.v[2]);
    case 'm3': {
      const m = new THREE.Matrix3();
      m.elements.set(obj.v);
      return m;
    }
    case 'm4': {
      const m = new THREE.Matrix4();
      m.elements.set(obj.v);
      return m;
    }
    case 'typed': {
      const Ctor = globalThis[obj.ctor] || Float32Array;
      return new Ctor(obj.v);
    }
    case 'arr':
      return obj.v.map((item) => deserializeUniformValue(item, THREE));
    default:
      return obj.v;
  }
}

export function computeChannelStats(refFloat, testFloat, width, height, channelNames = ['r', 'g', 'b', 'a']) {
  const pixelCount = width * height;
  const channels = channelNames.length;
  const stride = Math.round(refFloat.length / pixelCount);
  return channelNames.map((name, c) => {
    let maxAbs = 0;
    let maxIdx = 0;
    let sumAbs = 0;
    let over1e3 = 0;
    let over1e2 = 0;
    let nonFinite = 0;
    let minVal = Infinity;
    let maxVal = -Infinity;

    for (let p = 0; p < pixelCount; p++) {
      const i = p * stride + c;
      const a = refFloat[i];
      const b = testFloat[i];
      if (!Number.isFinite(a) || !Number.isFinite(b)) {
        nonFinite++;
        continue;
      }
      if (a < minVal) minVal = a;
      if (a > maxVal) maxVal = a;
      const d = Math.abs(a - b);
      if (d > maxAbs) {
        maxAbs = d;
        maxIdx = p;
      }
      sumAbs += d;
      if (d > 1e-3) over1e3++;
      if (d > 1e-2) over1e2++;
    }

    const valid = Math.max(1, pixelCount - nonFinite);
    const meanAbs = sumAbs / valid;
    const span = Number.isFinite(minVal) ? Math.max(maxVal - minVal, Math.abs(maxVal), Math.abs(minVal)) : 0;
    // Floor effective range at 1.0 when the scene channel is near-zero (e.g. night/black space),
    // while using actual HDR range when > 1.0.
    const valueRange = Math.max(span, 1.0);
    const pctOver1e3 = (over1e3 / pixelCount) * 100;
    const pctOver1e2 = (over1e2 / pixelCount) * 100;
    const maxX = maxIdx % width;
    const maxY = Math.floor(maxIdx / width);
    const pass = nonFinite === 0 && meanAbs < 1e-4 * valueRange && pctOver1e2 < 0.1;

    return {
      name,
      maxAbs,
      meanAbs,
      valueRange,
      meanRelRange: meanAbs / valueRange,
      pctOver1e3,
      pctOver1e2,
      nonFinite,
      maxAt: `${maxX},${maxY}`,
      pass,
    };
  });
}

export function allChannelsPass(stats) {
  return stats.length > 0 && stats.every((s) => s.pass);
}
