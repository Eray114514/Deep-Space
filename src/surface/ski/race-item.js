// What a race on skis is made of, for whoever runs races (../race/race.js): the hills, the gates and what
// a flight is worth are those of the board; who rides against one, and how long it takes, are its own.
import { LAND, findCourse, planned, revive } from '../race/course.js';
import { MISSED } from '../race/dummy.js';
import { PACE, charge, points } from '../race/tricks.js';
import { trickWords } from '../board/run.js';
import { skiGear } from './gear.js';
import { skiDummy } from './race-dummy.js';
import { SkiGhost, skiForms } from './race-ghost.js';

export const skiRace = {
  // (sport: its times and levels are kept apart from the board's)
  id: 'ski', sport: 'ski', LAND, PACE, MISSED, points, charge, tank: 'fuel', none: 'race.nowhere', near: 'race.nearest',
  makeRival: skiDummy,
  findCourse: (field, dir, about) => findCourse(field, dir, { ...about, make: skiDummy }), planned, revive,
  worker: () => new URL('./race-worker.js', import.meta.url),
  trickWords: (t, e) => trickWords((key, vars) => t(skiGear.words[key] ?? key, vars), e, skiGear.shows),
  form: skiForms, Ghost: SkiGhost,
};
