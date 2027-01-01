// Fills maps, a few rows at a time so that a more pressing question can overtake another.
import { TerrainHeightField } from '../terrain-height-field.js';
import { fillFace, fillSheet } from './chart-tiles.js';
import { FALLS, fallAbout, fallAt, sitesAbout } from './falls.js';
import { notable, survey } from './notable.js';
import { runNear } from './slopes.js';
import { ahead, around } from './around.js';

const pump = new MessageChannel(), waiting = [], worlds = new Map();
let resume = null, busy = false, sheet = 0;
pump.port1.onmessage = () => { const go = resume; resume = null; go?.(); };
const breath = () => new Promise((done) => { resume = done; pump.port2.postMessage(0); });
const SMALL = 64;
const rank = ({ kind, sizes }) => kind === 'sheet' || kind === 'here' ? 0 : kind === 'faces' && sizes[0] <= SMALL ? 1 : kind === 'faces' ? 2 : 3;

// What presses more than the work in hand is done first, then that goes on.
async function pause(than) {
  await breath();
  for (;;) {
    let i = -1; waiting.forEach((job, k) => { if (rank(job) < than && (i < 0 || rank(job) < rank(waiting[i]))) i = k; });
    if (i < 0) return;
    await run(waiting.splice(i, 1)[0]);
  }
}

// The highest fall one could have come upon here.
function highest(field, dir) { let best = null; for (const site of sitesAbout(field, dir, FALLS.met)) if (!(best?.high >= site.high)) best = site; return best; }

async function run(job) {
  try { await fulfil(job); } catch (e) { self.postMessage({ kind: 'failed', key: job.key, what: job.kind, why: String(e.stack || e) }); }
}

async function fulfil(job) {
  const { key, field, look } = job; if (!field) return;
  if (job.kind === 'faces') {
    for (const n of job.sizes) {
      for (const side of job.sides) {
        // (between rows, or one side of the finer map would keep a sheet waiting for a second)
        const face = await fillFace(field, look, side, n, () => pause(n <= SMALL ? 1 : 2)); self.postMessage({ kind: 'faces', key, n, side, face }, [face.height.buffer, face.colour.buffer]);
      }
    }
  } else if (job.kind === 'sheet') {
    for (const n of job.sizes) {
      if (job.serial !== sheet) return;
      const made = await fillSheet(field, look, job.centre, job.span, n, async () => { await breath(); return job.serial === sheet; }, job);
      if (made) self.postMessage({ kind: 'sheet', key, serial: job.serial, ...made }, [made.height.buffer, made.colour.buffer]);
    }
  } else if (job.kind === 'here') {
    self.postMessage({ kind: 'here', key, falls: highest(field, job.dir), place: notable(field, job.dir), run: job.run ? runNear(field, job.dir) : null });
  } else if (job.kind === 'around' || job.kind === 'ahead') {
    const walk = job.kind === 'around' ? around(field, job.dir, job) : ahead(field, job.dir, job.way, job); let step;
    while (!(step = walk.next()).done) await pause(3);
    self.postMessage({ kind: job.kind, key, found: step.value });
  } else if (job.kind === 'mend') {
    // Marks that say there is a fall: the one that is meant, or what there is instead
    const found = []; for (const dir of job.marks) { const site = fallAt(field, dir); await pause(3); found.push({ site, other: site ? null : fallAbout(field, dir) }); await pause(3); }
    self.postMessage({ kind: 'mend', key, found });
  } else if (job.kind === 'survey') {
    const walk = survey(field, job); let step;
    while (!(step = walk.next()).done) await pause(3);
    self.postMessage({ kind: 'survey', key, found: step.value });
  }
}

self.onmessage = async ({ data }) => {
  if (data.kind === 'world') { worlds.set(data.key, { field: TerrainHeightField.fromSnapshot(data.snapshot), look: data.look }); return; }
  if (data.kind === 'forget') { worlds.delete(data.key); return; }
  if (data.kind === 'sheet') { sheet = data.serial; for (let i = waiting.length; i--;) if (waiting[i].kind === 'sheet') waiting.splice(i, 1); }
  waiting.push(Object.assign(data, worlds.get(data.key)));
  if (busy) return;
  busy = true;
  while (waiting.length) { waiting.sort((a, b) => rank(a) - rank(b)); await run(waiting.shift()); }
  busy = false;
};
