import assert from 'node:assert/strict';
import { Color, DataUtils, HemisphereLight, Vector3 } from 'three';
import { approachExposure, exposureBias, FILM_METER, highlightBias, HOLD, measureRadiance, METER, printBias, sunUp } from '../src/webgpu/post/glare/exposure-meter.js';
import {
  cloudedSky, DAYLIGHT_FILL, orientSkyLight, outdoorChroma, outdoorExposureGain, shapeDaylightFill,
} from '../src/webgpu/world/daylight-fill.js';
import { openSky } from '../src/atmosphere-sky-light.js';

const h = DataUtils.toHalfFloat;
const data = new Uint16Array(64).fill(0x7e00);
// Two rows of three RGBA16F texels padded for copyTextureToBuffer.
for (const row of [0, 32]) {
  for (const dx of [0, 4, 8]) data.set([h(1), h(1), h(1), h(0.125)], row + dx);
}
const sample = () => measureRadiance(data, 3, 2, 32);
assert.equal(sample().stellar, 1);
assert.ok(Math.abs(sample().scene - 0.125) < 1e-12);
data[7] = h(0.5);
const centre = sample();
data[7] = h(0.125);
data[3] = h(0.5);
assert.ok(centre.scene > sample().scene);
assert.equal(centre.stellar, sample().stellar);
data[3] = 0x7e00;
assert.ok(Math.abs(sample().scene - 0.125) < 1e-12);
// The highlights are what an eighth of the frame is brighter than; space about a small bright world counts as frame.
{
  const frame = (lights) => { const d = new Uint16Array(4 * 400); lights.forEach((l, i) => { d[4 * i + 3] = h(l); }); return measureRadiance(d, 20, 20, 80); };
  const field = (share, top, rest) => Array.from({ length: 400 }, (_, i) => (i % 20 < share * 20 ? top : rest));
  assert.ok(Math.abs(Math.log2(frame(field(0.5, 1.5, 0.1)).bright / 1.5)) < 0.13);
  assert.ok(Math.abs(Math.log2(frame(field(1, 0.3, 0)).bright / 0.3)) < 0.13);
  assert.ok(frame(field(0.05, 1.5, 0.1)).bright < 0.12);
  assert.equal(frame(field(0.05, 1.5, 0)).bright, 0);
  // They are held under white, a deck of cloud by a stop or so, and what is not bright is left alone.
  assert.equal(highlightBias(0.4, 1), 0);
  assert.equal(highlightBias(0, 1), 0);
  assert.equal(highlightBias(50, 1), -HOLD.most);
  assert.ok(highlightBias(1.3, 1) < -0.8 && highlightBias(1.3, 1) > -HOLD.most);
  const noon = (scene, bright) => printBias(scene, 1, 1, 1, 1, bright);
  assert.ok(noon(0.5, 1.3) < noon(0.5) - 0.2);
  assert.equal(noon(0.18, 0.5), noon(0.18));
  assert.equal(noon(0.03, 1.3), noon(0.03), 'the sky over a dark wood may be white');
  assert.equal(printBias(0.5, 1, 1, 0, 1, 1.3), exposureBias(0.5, 1, 1));
  assert.ok(Math.abs(noon(0.2, 1) - noon(0.21, 1)) < 0.1 && noon(0.5, 1.3) < 0 && noon(4, 4) >= -HOLD.most);
}
assert.equal(exposureBias(0.18, 1, 1), 0);
assert.equal(exposureBias(0, 1, 1), 0);
assert.equal(exposureBias(0.01, 1, 0), 0);
// It opens for a dark frame, less under a low sun, whose own exposure is open already, and never all the way.
assert.equal(exposureBias(0.01, 1, 1), METER.openMost);
assert.ok(exposureBias(0.01, 1, 0.6) < METER.openMost && exposureBias(0.01, 1, 0.6) > METER.duskMost);
assert.ok(exposureBias(0.01, 1, 0.02) < exposureBias(0.01, 1, 0.2));
assert.equal(exposureBias(4, 1, 1), -0.42);
assert.equal(exposureBias(0.09, 2, 1), 0);
// For the film (post/film) the middle of a dark frame comes up to grey or close to it, and what is bright stays so.
for (const under of [1, 2, 3]) {
  const left = under + FILM_METER.aim - exposureBias(0.18 * 2 ** -under, 1, 1, FILM_METER);
  assert.ok(left >= 0 && left < 0.3 && left < under + METER.aim - exposureBias(0.18 * 2 ** -under, 1, 1));
}
assert.equal(exposureBias(4, 1, 1, FILM_METER), exposureBias(4, 1, 1));
assert.equal(exposureBias(0.01, 1, 0, FILM_METER), 0);
// Noon in thin air is no dusk to it: it goes by the sun. What is not printed on the film has the old meter.
assert.ok(Math.abs(printBias(0.02, 1, 0.5, 1, 1) - exposureBias(0.02, 1, 1, FILM_METER)) < 1e-12);
assert.ok(printBias(0.02, 1, 0.5, 1, 1) > 1.5 * printBias(0.02, 1, 0.5, 1, 0.5));
assert.equal(printBias(0.02, 1, 0.5, 0, 1), exposureBias(0.02, 1, 0.5));
assert.equal(printBias(0.02, 1, 0, 1, 0), 0);
// Land under a dusk sky comes up a little, as the film is the steeper of the two.
assert.ok(printBias(0.18, 1, 0.3, 1, 0.3) > 0.2 && printBias(0.18, 1, 0.3, 1, 0.3) < 0.8);
{
  const at = (degrees, planetEclipse = 0) => sunUp({ worldUp: new Vector3(0, 1, 0), planetEclipse,
    sunDirectionWorld: new Vector3(Math.cos(degrees * Math.PI / 180), Math.sin(degrees * Math.PI / 180), 0) });
  assert.equal(at(40), 1);
  assert.ok(at(4) > 0.4 && at(4) < 0.8 && at(-15) === 0 && at(40, 1) < 0.05);
  assert.equal(sunUp(null), undefined);
}
for (const target of [0.38, -0.42]) {
  const settle = fps => Array.from({ length: fps }).reduce(v => approachExposure(v, target, 1 / fps), 0);
  assert.ok(Math.abs(settle(120) - settle(20)) < 1e-10);
  assert.ok(Math.abs(settle(60)) < Math.abs(target));
  assert.equal(approachExposure(0, target, 10), approachExposure(0, target, 0.1));
}
const hemi = new HemisphereLight();
for (const up of [new Vector3(0, -1, 0), new Vector3(1, 0, 0), new Vector3(-1, 2, -3).normalize()]) {
  const frame = {
    day: 1, night: 0, atmosphere: 1, worldUp: up.clone().multiplyScalar(0.99),
    openSky: { level: [0.2, 0.3, 0.5], facing: [0.5, 0.4, 0.4], away: [0.1, 0.2, 0.3] },
    sunDirectionWorld: new Vector3(1, 0, 0),
  };
  orientSkyLight(hemi, frame);
  shapeDaylightFill(hemi, frame);
  assert.ok(hemi.position.distanceTo(up) < 1e-12);
  assert.ok(Math.abs(hemi.skyMoments.axis.dot(up)) < 1e-12);
  assert.ok(hemi.skyMoments.horizon.r > 0 && hemi.skyMoments.solar.r > 0);
  if (up.x === 1) assert.equal(hemi.skyMoments.axis.length(), 0);
}
// Clouds light the shade as they gather and take the blue out of it; rain dims it, and above them they are not there.
{
  const level = (more) => cloudedSky({ level: [0.12, 0.22, 0.42], facing: [0.2, 0.28, 0.4], away: [0.08, 0.15, 0.32], sunMu: 0.75, altitude: 100, ...more.open },
    { sunIntensity: 1.6, sunColor: new Color(1, 0.95, 0.9), ...more }).level, sum = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const clear = level({}), some = level({ deckCover: 0.4, overcast: 0.17 }), closed = level({ deckCover: 1, overcast: 0.42 }), rain = level({ deckCover: 1, overcast: 0.78 });
  assert.ok(sum(some) > 1.4 * sum(clear) && sum(closed) > sum(some) && sum(rain) < 0.6 * sum(closed));
  assert.ok(clear[2] / clear[0] > 3 && some[2] / some[0] < 2 && closed[2] / closed[0] < 1.1);
  const side = (deckCover, overcast) => { const { facing, away } = cloudedSky({ level: [0.12, 0.22, 0.42], facing: [0.2, 0.28, 0.4], away: [0.08, 0.15, 0.32], sunMu: 0.75, altitude: 100 },
    { sunIntensity: 1.6, sunColor: new Color(1, 0.95, 0.9), deckCover, overcast }); return sum(facing) / sum(away); };
  assert.ok(side(0.4, 0.17) > 1.6 && side(1, 0.42) < 1.5 && side(1, 0.42) > 1.2, 'broken clouds keep a light side');
  assert.deepEqual(level({ deckCover: 1, overcast: 0.42, open: { altitude: 4000 } }), clear);
  assert.deepEqual(level({ deckCover: 1, overcast: 0.42, open: { sunMu: -0.1 } }), clear);
}
orientSkyLight(hemi, null);
assert.deepEqual(hemi.position.toArray(), [0, 1, 0]);
assert.equal(hemi.skyMoments.active, false);

// A world like the home planet from noon into night: the sky it shows only ever
// gets darker, however far the exposure opens, and the night keeps its own.
const world = {
  bodyId: 'test', seed: 1, type: 'lush', R: 2.5e6, hAmp: 8600, equilibriumK: 281,
  atmosphere: { pressureBar: 0.49, greenhouseK: 21.7 }, stellarLightField: { radianceScale: 4.9, sources: [] },
};
const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const seen = (degrees, gaze = null) => {
  const a = degrees * Math.PI / 180, up = new Vector3(0, 1, 0);
  world.stellarLightField.sources = [{
    localDirection: new Vector3(Math.cos(a), Math.sin(a), 0), colorValue: new Color(1, 0.95, 0.92), irradianceFraction: 1,
  }];
  const sky = openSky(world, up.multiplyScalar(world.R + 60), undefined, gaze);
  const frame = { openSky: sky, proximity: 1, atmosphere: 1, moonIntensity: 0.2 * (degrees < -12 ? 1 : 0) };
  return { sky, gain: outdoorExposureGain(frame, 'planet'), chroma: outdoorChroma(frame) };
};
const dusk = [60, 38, 12, 4, 0, -2, -4, -6, -8, -14].map((degrees) => seen(degrees));
for (let i = 1; i < dusk.length; i++) {
  assert.ok(dusk[i].sky.glow * dusk[i].gain < dusk[i - 1].sky.glow * dusk[i - 1].gain, 'the sky darkens');
}
assert.ok(Math.abs(dusk[1].gain - DAYLIGHT_FILL.dayExposure) < 0.05 && dusk[3].gain < 3 && dusk[6].gain > 8 && dusk[9].gain < 2.6);
assert.ok(dusk[1].chroma === 1 && dusk[4].chroma > 1.3 && dusk[9].chroma === 1);
assert.ok(dusk[1].sky.level[2] > 2 * dusk[1].sky.level[0], 'the noon sky is blue');
assert.ok(dusk[3].sky.facing[0] > 1.5 * dusk[3].sky.facing[2], 'a low sun warms the wall that faces it');
// The sky opposite a low sun is darker: turning there opens the exposure, but
// not so far that both sides look alike. At noon the way of the view is no matter.
for (const [degrees, least] of [[38, 0], [-3, 1.5]]) {
  const [towards, up, away] = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(-1, 0, 0)].map((gaze) => seen(degrees, gaze));
  assert.ok(Math.abs(up.gain - seen(degrees).gain) < 1e-9);
  assert.ok(away.gain >= up.gain && up.gain >= towards.gain && away.gain > least * towards.gain);
  assert.ok(away.gain / towards.gain < (degrees > 0 ? 1.04 : luminance(away.sky.facing) / luminance(away.sky.away)));
}
assert.equal(outdoorExposureGain({ proximity: 1, atmosphere: 1 }, 'planet'), 1);
console.log('Exposure response, frame-rate invariance, planetary sky direction and dusk passed');
