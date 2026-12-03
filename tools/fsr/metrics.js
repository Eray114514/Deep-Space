import { width, height, objectX } from './scenes.js';

export function measure(image, reference, previous, previousReference, scene, frame) {
  let squaredError = 0, temporal = 0, edge = 0, edgeRows = 0;
  let trailLength = 0, trailEnergy = 0, trailPixels = 0;
  const moving = scene === 'disocclusion' || scene === 'fast';
  const left = objectX(frame, scene === 'fast');
  for (let y = 2; y < height - 2; y++) {
    let edgePeak = 0;
    for (let x = 2; x < width - 2; x++) {
      const p = (y * width + x) * 3;
      for (let c = 0; c < 3; c++) {
        const err = image[p + c] - reference[p + c];
        squaredError += err * err;
        if (previous) temporal += Math.abs(err - (previous[p + c] - previousReference[p + c]));
      }
      if (scene === 'edge' && Math.abs(x + 0.2 * (y + 0.5) - 102.3) < 4) {
        edgePeak = Math.max(edgePeak, Math.abs(image[p + 1] - image[p - 2]));
      }
      // Only fully uncovered background, up to 24 pixels behind the moving
      // trailing edge. Fractional coverage of the edge itself is excluded.
      const distance = left - (x + 0.5);
      if (moving && frame > 9 && left < width - 3 && y >= 33 && y <= 87 && distance > 0.5 && distance <= 24) {
        const residual = Math.max(0, image[p + 1] - reference[p + 1]);
        trailEnergy += residual;
        trailPixels++;
        if (residual > 0.02) trailLength = Math.max(trailLength, distance);
      }
    }
    if (scene === 'edge') { edge += edgePeak; edgeRows++; }
  }
  const count = (width - 4) * (height - 4) * 3;
  return { rmse: Math.sqrt(squaredError / count), temporal: temporal / count,
    edge: edgeRows ? edge / (0.8 * edgeRows) : null, trailLength, trailEnergy, trailPixels };
}

export function paint(ctx, image, left, top) {
  const data = ctx.createImageData(width, height);
  for (let i = 0; i < width * height; i++) {
    for (let c = 0; c < 3; c++) {
      const v = image[i * 3 + c];
      data.data[i * 4 + c] = Math.round(255 * (Math.max(0, v) / (1 + Math.max(0, v))) ** (1 / 2.2));
    }
    data.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(data, left, top);
}

