// Who comes along: the ones from the forum that race (src/farshore/people.js), four of them to a hill,
// always the same four on the same one. Whoever wrote that their time hangs there does ride there.
import { PEOPLE, RACERS } from '../../farshore/people.js';
import { isChinese } from '../../i18n/index.js';
import { makeRng } from '../../rng.js';

const WAYS = { snowline: 'ace', bantang: 'wild', yuanlu: 'steady', lowfly: 'showy', coriander: 'fluent', tidal: 'steady', cat: 'fluent' };

/** [{ id, name, kind }] for a course: the first of the racers, and three of the others, no two alike if it can be helped. */
export function regulars(course) {
  const [first, ...others] = RACERS.filter((id) => PEOPLE[id]), rng = makeRng(`race-regulars:${course.id}`), line = others.map((id) => ({ id, at: rng() })).sort((a, b) => a.at - b.at).map(({ id }) => id), some = [];
  for (const alike of [false, true]) for (const id of line) if (some.length < 3 && !some.includes(id) && (alike || !some.some((o) => WAYS[o] === WAYS[id]))) some.push(id);
  return [first, ...some].map((id) => ({ id, name: PEOPLE[id].name[isChinese() ? 0 : 1], kind: WAYS[id] ?? 'fluent' }));
}
