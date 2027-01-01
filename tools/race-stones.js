// The stones of a world as the game has them for planning a race, without drawing any. They take the sizes of the
// scans where those are at hand (assets/fab is not in the repository), and of the stones made here where they are not.
// A hill that is fine while it is bare may have no way down it between its stones.
import { existsSync, readFileSync } from 'node:fs';
import { RockField } from '../src/rock-field.js';

const SCANS = new URL('../assets/fab/rock/manifest.json', import.meta.url);
/** Both sorts there may be: { made, scans (null where they are not at hand) }, each for a Planner or for stonesOf(). */
export async function raceStones(planet) {
  const lay = async (library) => {
    const field = new RockField({ reach: 1 }); field.startWorker = () => {}; field.setPlanet(planet); field.token++;
    field.blocks = { enqueue() {}, close() {} }; await field.beginScans(library, async () => null, Object.keys(library.rocks).length ? [] : field.startBlocks()); return field;
  };
  return { made: await lay({ rocks: {} }), scans: existsSync(SCANS) ? await lay(JSON.parse(readFileSync(SCANS, 'utf8'))) : null };
}
