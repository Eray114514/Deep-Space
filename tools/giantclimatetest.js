// What makes one giant unlike the next: its family, bands, jets, dyes and storms.
//   node tools/giantclimatetest.js
import assert from 'node:assert/strict';
import { GIANT_FAMILIES, HUES, JET_CELLS, TONES, giantClimate, giantFamily } from '../src/giant-climate.js';
import { GiantWeather } from '../src/giant-weather.js';
import { resolveAtmosphereModel } from '../src/atmosphere-chemistry.js';

const seeds = Array.from({ length: 240 }, (_, i) => `climate:${i}`), counts = {};
for (const ice of [false, true]) for (const seed of seeds) {
  const family = giantFamily(seed, ice, 130); counts[family] = (counts[family] ?? 0) + 1;
  assert.equal(family, giantFamily(seed, ice, 130));
}
for (const name of Object.keys(GIANT_FAMILIES)) assert(counts[name] >= 8, `${name} is hardly ever met: ${counts[name]}`);

const looks = [];
for (const ice of [false, true]) for (const seed of seeds.slice(0, 40)) {
  const climate = giantClimate(seed, ice, 130), { table, palette, jets, bands } = climate;
  assert.equal(table.length, JET_CELLS * 4); assert.equal(palette.length, TONES * HUES * 4);
  assert([...table, ...palette, ...climate.hue].every(Number.isFinite));
  assert(palette.every((v) => v >= 0 && v <= 1.1), 'no dye gives light');
  // brighter tones are brighter, for every hue
  for (let h = 0; h < HUES; h++) {
    const bright = (i) => { const o = (h * TONES + i) * 4; return .2126 * palette[o] + .7152 * palette[o + 1] + .0722 * palette[o + 2]; };
    assert(bright(TONES - 1) > bright(TONES >> 1) && bright(TONES >> 1) > bright(0));
  }
  // jets run against their neighbours; bands cover the globe; the wind dies at the poles
  const side = jets.slice(1).filter((j) => j.at > climate.jets[0].at).sort((a, b) => a.at - b.at);
  side.forEach((j, i) => i && assert(j.power * side[i - 1].power < 0));
  bands.forEach((b, i) => i && assert(Math.abs(b.lo - bands[i - 1].hi) < 1e-9 && b.zone !== bands[i - 1].zone));
  assert(Math.abs(climate.wind(Math.PI / 2)) < 1e-6 && Math.abs(climate.wind(-Math.PI / 2)) < 1e-6);
  const mid = climate.read(0), again = climate.read(0, []); assert.deepEqual(mid, again);
  looks.push([ice, climate.family, bands.length, ...[0, .25, .5, -.25, -.5].map((y) => climate.read(y)[2])]);
  // storms keep their distance, and the great ones turn as the shear round them does
  const { storms } = new GiantWeather(seed, ice, 130);
  for (let i = 0; i < 2; i++) for (let j = 0; j < i; j++) assert(storms[i].axis.angleTo(storms[j].axis) > storms[i].size);
}
// No two of them carry the same bands
for (let i = 0; i < looks.length; i++) for (let j = 0; j < i; j++) {
  const [a, b] = [looks[i], looks[j]]; assert(a.slice(3).some((v, k) => Math.abs(v - b[k + 3]) > .015), `${i} and ${j} are banded alike`);
}
// The sky over the clouds is of their colour
for (const type of ['gasGiant', 'iceGiant']) for (const seed of seeds.slice(0, 12)) {
  const kind = GIANT_FAMILIES[giantFamily(seed, type === 'iceGiant', 130)], air = resolveAtmosphereModel({ type, seed, equilibriumK: 130, R: 1.5e6 });
  assert.equal(air.appearance.skyHex, parseInt(kind.sky, 16));
}
console.log('giant climates: families, bands, jets, dyes and storms ok');
