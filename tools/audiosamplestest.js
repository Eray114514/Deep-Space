// Exercise the real Web Audio graph without starting the renderer or loading a world.
import assert from 'node:assert/strict';
import { readdirSync, writeFileSync } from 'node:fs';
import { startServer } from './server.js';
import { launchTestBrowser } from './test-renderer.js';

const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
try {
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:' + port + '/src/audio.js');
  const result = await page.evaluate(async (capture) => {
    const { FlightAudio } = await import('/src/audio.js');
    const { ShipAudio } = await import('/src/halcyon/ship/ship-audio.js');
    const { FallSound } = await import('/src/waterfalls/sound.js');
    const { pulseChargeFromHold } = await import('/src/transit.js');
    const ctx = new OfflineAudioContext(2, 48000 * 12, 48000);
    window.AudioContext = function () { return ctx; };
    const f = new FlightAudio();
    f.build();
    f.ready = true;
    const h = new ShipAudio(f), falls = new FallSound();
    await f.samples.ready;
    const buffers = f.samples.buffers;
    const check = (v, what) => { if (!v) throw Error(what); };
    const flight = { state: 'space', speed: 250, atmosphere: 0, warp: 0 };
    const scheduled = [];
    function at(t, fn) {
      scheduled.push(ctx.suspend(t).then(() => { fn(); return ctx.resume(); }));
    }
    at(0, () => {
      f.pulseCharge(0);
      check(!f.charging, 'tap charged');
      f.cue('pulse', { charge: 0, delay: .08 });
      check(f.pulseThrust && !f.pulseGrains, 'tap failed');
    });
    let charge;
    at(1.4, () => {
      f.pulseCharge(pulseChargeFromHold(.19));
      charge = f.charging;
      check(charge.src.loop && charge.src.loopStart === 1.6 && charge.src.buffer.duration === 4, 'loop points');
    });
    at(5.8, () => {
      f.pulseCharge(1);
      check(f.charging === charge, 'restarted the loop');
      f.pulseCharge(-1);
      f.cue('pulse', { charge: 1, delay: .01 });
      check(!f.charging && f.pulseGrains, 'charged release failed');
    });
    at(7.1, () => {
      f.pulseCharge(.4);
      f.setPaused(true);
      check(!f.charging, 'stuck after pause');
      f.setPaused(false);
    });
    at(7.5, () => {
      f.update({ ...flight, boosting: true, heat: .5 });
      f.callIn = 0;
      f.weather({ body: {}, dt: .05, forest: .8, rain: .5, cabin: .85 });
      check(f.forestCall.src.buffer === buffers.get('forest-call') && f.callIn >= 21, 'forest spacing');
      h.update({ aboard: true, events: [{ type: 'ramp-open' }] });
      check(h.ramp.src.buffer === buffers.get('ramp-open'), 'open');
      falls.hear(f, .38, 10, .2, .1);
      for (const id of ['drive', 'boost', 'entry', 'forest', 'rain', 'cabin', 'falls']) {
        check(f.samples.beds.has(id), 'missing ' + id);
      }
    });
    at(8, () => {
      h.update({ aboard: true, events: [{ type: 'ramp-close' }] });
      check(h.ramp.src.buffer === buffers.get('ramp-close'), 'close');
      f.cue('voyage-charge');
      check(f.voyageLayer.src.buffer === buffers.get('voyage-charge'), 'voyage');
      f.cue('voyage-enter');
      check(f.voyageLayer.src.buffer === buffers.get('voyage-enter'), 'entry');
      f.cue('voyage-exit');
      check(!f.voyageLayer, 'voyage exit');
      f.cue('chute-open');
      check(f.canopyOpen.src.buffer === buffers.get('chute'), 'chute');
      f.cue('chute-load');
      for (const [sound, take] of Object.entries({
        tree_crack: 'crack', tree_thud: 'thud', kr7_shot: 'kr7', rover_gravel: 'rover',
        step_snow: 'snow-1', swim_stroke: 'stroke-1',
      })) check(f.sfx.buffer(sound, 0) === buffers.get(take), sound);
      f.playFootstep({ surface: 'snow' });
      f.weaponEvent('weapon:fire', { weaponId: 'KR7' });
      check(f.sfx.played.kr7_shot === 1 && !f.sfx.played.rifle_tail_out, 'doubled shot');
      f.cue('water-splash');
      f.cue('touchdown');
      f.update({ ...flight, state: 'walk' });
      f.weather({ body: null });
      check(!f.forestCall, 'forest call outlived its planet');
      h.update({ aboard: false });
      falls.hear(f, 0, 1000, 0, 0);
    });
    at(11.9, () => {
      f.update({ ...flight, state: 'walk' });
      check(!f.samples.beds.has('boost'), 'boost kept playing');
      buffers.delete('kr7');
      check(f.sfx.buffer('kr7_shot', 0)?.length, 'fallback');
    });
    const files = Array.from(buffers.keys()).sort();
    const [sound] = await Promise.all([ctx.startRendering(), ...scheduled]);
    const data = sound.getChannelData(0);
    const peak = (a, b) => data.subarray(a * 48000, b * 48000).reduce((p, x) => Math.max(p, Math.abs(x)), 0);
    const peaks = [[0,.07],[.08,.7],[1.6,2.4],[5.41,5.75],[5.82,6.6],[7.16,7.45],[7.5,12]].map(times => peak(...times));
    if (!capture) return { files, peaks };
    const pcm = Int16Array.from(data, x => x * 32767);
    let raw = '';
    const bytes = new Uint8Array(pcm.buffer);
    for (let i = 0; i < bytes.length; i += 8192) raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return { files, peaks, raw: btoa(raw) };
  }, Boolean(process.argv[2]));
  // What a voyage leaves on the audio thread is paid for until the page is closed.
  const voyage = await page.evaluate(async () => {
    const { FlightAudio } = await import('/src/audio.js');
    const rate = 24000, ctx = new OfflineAudioContext(2, rate * 14, rate), seen = {};
    window.AudioContext = function () { return ctx; };
    const f = new FlightAudio();
    f.build();
    f.ready = true;
    await f.samples.ready;
    const flight = { state: 'space', speed: 250, atmosphere: 0, warp: 0 };
    const run = { glow: 1, rush: 1, pace: 1 };
    const at = (t, fn) => ctx.suspend(t).then(() => { fn(); return ctx.resume(); });
    const steps = [
      at(.1, () => { f.update({ ...flight, voyage: run }); f.cue('voyage-enter'); }),
      at(.6, () => { f.update({ ...flight, voyage: run }); f.cue('voyage-exit'); f.update(flight); seen.first = f.voyageBed; }),
      at(9, () => { f.update(flight); seen.held = f.voyageBed === seen.first; }),
      at(11, () => { f.update(flight); seen.gone = f.voyageBed === null; }),
      at(12.5, () => { f.update({ ...flight, voyage: run }); f.cue('voyage-enter'); seen.again = f.voyageBed !== null && f.voyageBed.spray === seen.first.spray; }),
    ];
    const [sound] = await Promise.all([ctx.startRendering(), ...steps]), data = sound.getChannelData(0);
    const peak = (a, b) => data.subarray(a * rate, b * rate).reduce((p, x) => Math.max(p, Math.abs(x)), 0);
    return { held: seen.held, gone: seen.gone, again: seen.again, peaks: [peak(.2, 2), peak(10, 10.7), peak(10.7, 12), peak(12.6, 14)] };
  });
  assert.deepEqual([voyage.held, voyage.gone, voyage.again], [true, true, true], 'a voyage is heard out, let go and heard again');
  const [loud, tail, quiet, second] = voyage.peaks;
  assert.ok(loud > .05 && second > .05 && Math.abs(tail - quiet) < .01, 'letting go cannot be heard: ' + voyage.peaks);
  // A card at a high rate, and one that has stopped.
  const card = await page.evaluate(async () => {
    const { FlightAudio } = await import('/src/audio.js');
    const made = [];
    window.AudioContext = class extends OfflineAudioContext {
      constructor({ sampleRate = 192000 } = {}) { super(2, sampleRate, sampleRate); this.asked = 0; made.push(this); }
      close() { this.shut = true; }
      resume() { this.asked++; return Promise.resolve(); }
    };
    const f = new FlightAudio(), flight = { state: 'space', speed: 250, atmosphere: 0, warp: 0 };
    f.build();
    f.ready = f.started = true;
    for (let i = 0; i < 3; i++) f.update(flight);
    const once = f.ctx.asked;
    f.wokenAt -= 2000;
    f.update(flight);
    return { rate: f.ctx.sampleRate, shut: made[0].shut, once, twice: f.ctx.asked };
  });
  assert.deepEqual(card, { rate: 48000, shut: true, once: 1, twice: 2 });
  assert.deepEqual(result.files, readdirSync(new URL('../assets/audio/sfx/', import.meta.url))
    .filter(n => /\.(ogg|flac)$/.test(n)).map(n => n.split('.')[0]).sort());
  const [before, tap, rise, held, full, cancelled, mix] = result.peaks;
  assert.ok(before === 0 && tap > .001 && rise > .001 && held > .001 && full > .001);
  assert.ok(cancelled < .001 && mix > .001 && result.peaks.every(p => p < 1));
  if (process.argv[2]) writeFileSync(process.argv[2], Buffer.from(result.raw, 'base64'));
  console.log('Audio samples, pulse timing, sustained beds, spatial cues and fallback passed', result.peaks);
} finally {
  await browser.close();
  server.close();
}
