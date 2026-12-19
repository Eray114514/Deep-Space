import { startServer } from './server.js';
import { launchTestBrowser } from './test-renderer.js';
import { writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const { server, port } = await startServer(0);
const browser = await launchTestBrowser();
try {
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:' + port + '/src/audio.js');
  const { wav, played, left, gains } = await page.evaluate(async () => {
    const { FlightAudio } = await import('/src/audio.js');
    const { ProceduralSfx } = await import('/src/audio/sfx.js');
    const ctx = new OfflineAudioContext(2, 22050 * 9, 22050);
    const fx = new ProceduralSfx();
    fx.attach(ctx, ctx.destination, 0.9);
    fx.prewarm(['wind', 'rain', 'thunder', 'rifle_shot']);
    const first = fx.buffer('wind', 0);
    const start = performance.now();
    while (fx.worker) {
      if (performance.now() - start > 10000) throw Error('Audio prewarm stalled');
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    if (fx.buffer('wind', 0) !== first) throw Error('Worker replaced a live buffer');
    const { synthesizeSound } = await import('/src/audio/sfx.js');
    for (const name of ['rain', 'thunder', 'rifle_shot']) {
      const pcm = synthesizeSound(name, 0), buffer = fx.buffers.get(name + '#0');
      if (!buffer || buffer.sampleRate !== pcm.sr || buffer.numberOfChannels !== pcm.ch.length
          || pcm.ch.some((samples, i) => {
            const cached = buffer.getChannelData(i);
            return cached.length !== samples.length || cached.some((v, k) => Math.abs(v - samples[k]) > 1e-6);
          })) throw Error('SFX worker mismatch for ' + name);
    }
    const flight = Object.assign(Object.create(FlightAudio.prototype),
      { ready: true, ctx, master: ctx.destination, sfx: fx });
    const body = {};
    const gains = [];
    const loop = fx.loop.bind(fx);
    fx.loop = (name, gain, tau) => {
      if (name === 'wind') gains.push(gain);
      return loop(name, gain, tau);
    };
    let before = 0;
    for (let frame = 0; frame < 88; frame++) {
      const t = frame * 0.10;
      ctx.suspend(t).then(() => {
        flight.weather({ dt: 0.1, body: t < 8 ? body : null,
          cabin: t < 4 ? 0 : 0.85, seated: t >= 4, covered: t >= 4 ? 1 : 0,
          wind: t < 2 ? 0 : 16, squall: t < 2 ? 0 : 0.94,
          turbulence: t >= 4 && t < 5 ? 0.67 : 0, pan: -0.74, rain: 0.81,
          lightning: frame === 40 ? 0.8 : 0, distance: 620 });
        if (t <= 5.5) before += fx.played.thunder || 0;
        ctx.resume();
      });
    }
    const audio = await ctx.startRendering();
    const pcm = new Int16Array(audio.length * 2);
    for (let c = 0; c < 2; c++) audio.getChannelData(c).forEach((v,i) => {
      pcm[2*i+c] = Math.round(Math.max(-1,Math.min(1,v))*32767);
    });
    let b = '';
    const bytes = new Uint8Array(pcm.buffer);
    for (let i = 0; i < bytes.length; i += 8192) b += String.fromCharCode(...bytes.slice(i,i+8192));
    return { wav: btoa(b), played: fx.played, left: flight.echoes.length + before, gains };
  });
  assert.equal(played.thunder, 2);
  assert.equal(left, 0);
  assert.equal(gains[10], 0);
  assert.ok(gains[30] > 0.3 && gains[50] > 0 && gains[50] < gains[30] * 0.4);
  assert.equal(gains.at(-1), 0);
  if (process.argv[2]) writeFileSync(process.argv[2], Buffer.from(wav, 'base64'));
  console.log('Still rain, squall, sheltered canopy, delayed thunder and vacuum passed');
} finally {
  await browser.close();
  server.close();
}
