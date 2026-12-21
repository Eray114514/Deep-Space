// Controlled hillshade diagnostic, independent of colour, clouds and vegetation.
// node tools/planet-landmarks.js out routes.json [answer string of twelve A/B/C]
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { Vector3 } from 'three';
import { PNG } from 'pngjs';
import { Planet } from '../src/planet.js';
import { makeRng } from '../src/rng.js';
import { census, hash } from './planet-census.js';

const [out, path, guess] = process.argv.slice(2);
if (guess) {
  const cases = JSON.parse(await readFile(out + '/key.json'));
  assert.match(guess, /^[ABC]{12}$/);
  const errors = cases.flatMap(({ answer, key }, i) => guess[i] === answer ? [] : [{ row: i+1, key, answer }]);
  console.log({ correct: 12-errors.length, errors });
  await writeFile(out + '/score.json', JSON.stringify({ guess, errors }));
} else {
  await mkdir(out, { recursive: true });
  const { rows } = census();
  const routes = JSON.parse(await readFile(path));
  const open = ({ body, tuning }) => new Planet({ ...body, tuning, posUniv: new Vector3(),
    streamWeather: true, deferRoots: true });
  const series = process.env.LANDMARK_SERIES || '1';
  const rng = makeRng('landmark-choices:' + series);
  const cases = [];
  for (const holdout of [false, true]) {
    for (const type of ['ice', 'ice', 'barren', 'desert', 'lush', 'lush']) {
      const row = rows.filter(r => r.holdout === holdout && r.body.type === type && !cases.some(c => c.key === r.key))
        .map(r => ({ key: r.key, rank: hash(['landmark:' + series, r.key]) })).sort((a,b) => a.rank.localeCompare(b.rank))[0];
      // Distractors are from the very same body. Use the first three
      // well-separated highlands encountered in a seeded traversal.
      const r = rows.find(r => r.key === row.key), p = open(r);
      const points = [];
      for (let i = 0; i < 128; i++) {
        const d = new Vector3().setFromSphericalCoords(1, Math.acos(rng()*2-1), rng()*Math.PI*2);
        points.push({ d, h: p.height(d, 150) });
      }
      points.sort((a,b) => b.h-a.h);
      const views = [];
      for (const { d } of points) {
        if (views.some(v => d.dot(new Vector3(...v)) > .67)) continue;
        views.push(d.toArray());
        if (views.length === 3) break;
      }
      const answer = 'ABC'[Math.floor(3*rng())];
      cases.push({ series, holdout, key: r.key, views, answer, fieldM: Math.min(p.R*.63, 330000) });
      p.reliefLight?.dispose();
    }
  }
  await writeFile(out + '/key.json', JSON.stringify(cases, null, 2));
  for (let group = 0; group < 3; group++) {
    const n = 212, stride = n + 4;
    const sheet = new PNG({ width: 4*stride, height: 4*stride });
    for (let j = 0; j < 4; j++) {
      const { key, views, answer, fieldM } = cases[group*4+j];
      const p = open(rows.find(r => r.key === key));
      [views['ABC'.indexOf(answer)], ...views].forEach((axis, i) => {
        render(p, sheet, i*stride, j*stride, n, n, axis, null, fieldM*(i ? .51 : 1));
      });
      p.reliefLight?.dispose();
    }
    await writeFile(out + '/set' + group + '.png', PNG.sync.write(sheet));
  }
  for (const { key, axis, forward, id } of routes) {
    const p = open(rows.find(r => r.key === key)), a = new Vector3(...axis), b = new Vector3(...forward);
    const turn = a.clone().cross(b).normalize(), sheet = new PNG({ width: 620, height: 276 });
    const angle = 48000/p.R;
    render(p, sheet, 0, 0, 620, 276, a.applyAxisAngle(turn, angle).toArray(),
      b.applyAxisAngle(turn, angle).toArray(), 108000);
    await writeFile(out + '/' + id + '.png', PNG.sync.write(sheet));
    p.reliefLight?.dispose();
  }
}

function render(p, sheet, left, top, w, h, axis, forward, span) {
  const z = new Vector3(...axis), x = forward ? new Vector3(...forward) : new Vector3(0,1,0).cross(z).normalize();
  const y = z.clone().cross(x), d = new Vector3();
  const u = w+2, cell = span/w, cutoff = Math.min(p.fullMaxFreq, .44*p.R/cell);
  const heights = new Float64Array(u*(h+2));
  for (let j = -1; j <= h; j++) {
    for (let i = -1; i <= w; i++) {
      d.copy(z).multiplyScalar(p.R).addScaledVector(x, (i-w*.5)*cell).addScaledVector(y, (h*.5-j)*cell).normalize();
      const altitude = p.height(d, cutoff);
      heights[(j+1)*u+i+1] = p.hasLiquid ? Math.max(p.seaLevel, altitude) : altitude;
    }
  }
  for (let j=0; j<h; j++) {
    for (let i=0; i<w; i++) {
      const k = (j+1)*u+i+1;
      const a = (heights[k+1]-heights[k-1])/(2*cell), b = (heights[k+u]-heights[k-u])/(2*cell);
      const light = (.44+4.4*(.8*a+.41*b))/Math.sqrt(1+19.36*(a*a+b*b));
      const colour = p.hasLiquid && heights[k] === p.seaLevel ? 35 : Math.round(41+205*Math.max(0, Math.min(1,light)));
      const m = ((j+top)*sheet.width+left+i)*4;
      sheet.data[m] = sheet.data[m+1] = sheet.data[m+2] = colour;
      sheet.data[m+3] = 255;
    }
  }
}
