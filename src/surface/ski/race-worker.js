// Looks for the races of a pair of skis beside the game: asked and answering as ../race/planner-worker.js.
import { TerrainHeightField } from '../../terrain-height-field.js';
import { findCourse, planned } from '../race/course.js';
import { skiDummy } from './race-dummy.js';

const worlds = new Map();
self.onmessage = ({ data }) => {
  if (data.world) { const { key, snapshot, more } = data.world, field = Object.assign(TerrainHeightField.fromSnapshot(snapshot), { gravity: more.gravity, landTCurve: more.landTCurve ?? undefined }); field.pal = { ...field.pal, ...more.pal }; worlds.clear(); worlds.set(key, field); return; }
  const { serial, key, dir, rocks, trees, ridden, known, exact, reach } = data, field = worlds.get(key);
  try { const { course, far } = findCourse(field, dir, { rocks, trees, ridden, known, exact, reach, make: skiDummy }); self.postMessage({ serial, key, course: course && planned(course), far }); } catch (error) { self.postMessage({ serial, key, failed: String(error?.stack || error) }); }
};
