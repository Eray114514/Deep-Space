import assert from 'node:assert/strict';
import { Color, Quaternion, Vector3 } from 'three';
import { restoreFilm, updateWeatherFilm, weatherFilm } from '../src/weather/precipitation.js';

const planet = { R: 500000, worldOffsetToLocal: (point,out) => out.copy(point) };
const ship = { group: { quaternion: new Quaternion() } };
const velocity = new Vector3(), wind = new Vector3(3,0,0), sky = new Color(0.7,0.8,0.9);
const site = new Vector3(0,1,0), dry = new Vector3(0,0,1);
const sample = (dt,up,rain,body = planet) => {
  updateWeatherFilm(dt,body,ship,velocity,up,wind,{},rain,0,0,sky);
  return [weatherFilm.uFilm.value.x,weatherFilm.uGlassWet.value.x];
};
for (let i = 0; i < 200; i++) sample(0.05,site,0.8);
const [ground,glass] = sample(0,site,0);
assert.ok(ground > 0.7 && glass > 0.7);
assert.deepEqual(sample(0,site,0),[ground,glass], 'pause keeps the same wet surfaces');
const [elsewhere,aboard] = sample(0.5,dry,0);
assert.equal(elsewhere,0,'a dry valley stays dry when a wet ship arrives');
assert.ok(aboard > 0.6 && aboard < glass,'water on the glass travels with the ship');
const [previous] = sample(2,site,0);
assert.ok(previous > 0.65 && previous < ground,'the first valley dries while out of sight');
assert.deepEqual(sample(0,site,0, { ...planet }),[0,0]);
restoreFilm(planet,[0.42,0.49,0.25,4.2]);
assert.deepEqual(sample(0,site,0),[0.42,0.49]);
assert.deepEqual(sample(300,site,0),[0,0]);
console.log('PASS: planet-local rain history, glass, pause, independent drying and scenic restoration');
