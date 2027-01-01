// What goes with an account, and where each of it is kept in this browser. Settings belong to the computer,
// and pictures are too large: neither is sent.
import { GALAXY_LAYOUT_VERSION } from '../galaxy-layout.js';
import { ACTIVE_GALAXY_ID, getGalaxyConfig } from '../world-config.js';

export const KEPT = {
  survey: 'deepspace.survey.v1', places: 'deepspace.places.v1', races: 'deepspace.races.v1', farshore: 'deepspace.farshore.v1',
  visited: `deep-space:${ACTIVE_GALAXY_ID}:catalog-v${GALAXY_LAYOUT_VERSION}:${getGalaxyConfig().seed}:visited-systems`,
};
export const ACCOUNT_KEYS = Object.keys(KEPT);
