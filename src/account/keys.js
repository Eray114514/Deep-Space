// What goes with an account, and where each of it is kept in this browser. Settings belong to the computer,
// and pictures are too large: neither is sent.
import { GALAXY_LAYOUT_VERSION } from '../galaxy-layout.js';
import { ACTIVE_GALAXY_ID, getGalaxyConfig } from '../world-config.js';

export const KEPT = {
  survey: 'deepspace.survey.v1', places: 'deepspace.places.v1', races: 'deepspace.races.v1', farshore: 'deepspace.farshore.v1',
  visited: `deep-space:${ACTIVE_GALAXY_ID}:catalog-v${GALAXY_LAYOUT_VERSION}:${getGalaxyConfig().seed}:visited-systems`,
};
export const ACCOUNT_KEYS = Object.keys(KEPT);
/** What else belongs to one game and not to the computer, but is not sent. */
export const ALONE = ['deepspace.wall.v1'];

const read = (store, key) => { try { return JSON.parse(store?.getItem(key)) ?? null; } catch { return null; } };
/** What there is to say of a game that is kept: { name, hours (of the sky), standing, worlds, medals }; null where nobody has played yet. */
export function outline(store) {
  const { farshore: who, survey, races, places } = Object.fromEntries(Object.entries(KEPT).map(([name, key]) => [name, read(store, key)]));
  const been = Object.values(places?.worlds ?? {}).filter((w) => w.been).length, medals = Object.values(races?.courses ?? {}).filter((c) => c.medal).length, hours = who?.hours ?? 0, standing = survey?.standing ?? 0;
  return hours > .02 || standing || survey?.shots || been || medals ? { name: who?.name && who.name !== '2291' ? who.name : '', hours, standing, worlds: been, medals } : null;
}
