// One of those a race shows, on skis: they judge the hill as those on a board do (../race/dummy.js).
import { Dummy } from '../race/dummy.js';
import { SkiRide } from './ride.js';

export const skiDummy = (course, options) => new Dummy(course, { ...options, on: SkiRide });
