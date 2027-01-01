// All that a race on IBEX is made of, in one place, for whoever runs races (../race/): who rides
// against one, where it goes, what flights are worth, and how those made of light are drawn.
import { LAND, findCourse, planCourse, planned, revive } from './race-course.js';
import { BikeDummy, MISSED } from './race-dummy.js';
import { BikeGhost, bikeForms } from './race-ghost.js';
import { PACE, charge, points } from './race-points.js';
import { trickWords } from './run.js';

export const bikeRace = {
  // (sport: what race.sport is to be, so that its times and levels are kept apart from the board's)
  id: 'bike', sport: 'bike', LAND, PACE, MISSED, tank: 'charge', none: 'race.noWay', near: 'race.noWay',
  /** options: { risk, flair, lane, steady, sure, seed, slot, name, id }, as the board's Dummy takes them. */
  makeRival: (course, options) => new BikeDummy(course, options),
  findCourse, planCourse, planned, revive,
  /** A worker that is asked as ../race/planner-worker.js is. */
  worker: () => new URL('./race-worker.js', import.meta.url),
  // (every tree is in its way, not only those in the snow)
  anyTree: true,
  points, charge, trickWords,
  /** form(): a promise of what a Ghost is made with; Ghost: in place of the one in ../race/show.js. */
  form: bikeForms, Ghost: BikeGhost,
};
