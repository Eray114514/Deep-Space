import { download } from './binary-asset.js';

// A browser asks for the script of a thread, and for all that the script imports, each time one is started. When
// the line drops just then the thread never runs, and says so with an event that has nothing to tell. A script that
// did come and failed tells what with, and would fail again.
export const scriptLost = (event) => event?.type === 'error' && !event.message && !event.error;

// Settles once the script can be had again, and later each time in a row that it is lost. The queue of downloads
// asks for it until it comes, and tells the player where the trouble lies.
export async function scriptBack(url, losses = 0, ask = download) {
  await ask(String(url), { priority: 'high' });
  await new Promise((done) => { setTimeout(done, Math.min(15000, 250 * 2 ** Math.min(6, losses))); });
}
