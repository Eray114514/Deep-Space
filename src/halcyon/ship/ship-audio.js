// HALCYON VII ship sounds, placed relative to the listener.
//
// Two layers on the flight audio context:
//   bed     the cabin itself: life-support hum, air through the vents (louder
//           near a fan), a faint electrical whine from the avionics.  It only
//           plays while the listener is aboard (walking or in the seat), and it
//           drops when night watch turns the cabin down.
//   events  the things that move: sliding doors, lockers, switches, the pilot seat,
//           the cargo ramp and the landing gear.  Each event is placed in ship
//           space, so it is quieter with distance and panned by where the
//           walker is facing.
//
// Ship queues events (Ship.emit); ShipAudio drains the queue every frame.


/* fan positions (ship-local x, y, z) for the vent layer */
const FANS = [[-.74, 2.17, -10.95], [.74, 2.17, -10.95], [-2.70, 2.43, 9.3]];

export class ShipAudio {
  constructor(flight) {
    this.flight = flight;
    this.bus = null;
  }

  ensure() {
    const f = this.flight;
    if (this.bus || !f?.ready || !f.ctx || !f.master || !f.noiseBuffer) return !!this.bus;
    const ctx = this.ctx = f.ctx;
    this.bus = ctx.createGain();
    this.bus.gain.value = 0.9;
    this.bus.connect(f.master);

    // life-support hum: 60 Hz fundamental, a soft second harmonic, rumble
    this.bed = ctx.createGain();
    this.bed.gain.value = 0;
    this.bed.connect(this.bus);
    const hum = ctx.createOscillator();
    hum.type = 'sine';
    hum.frequency.value = 58;
    const humGain = ctx.createGain();
    humGain.gain.value = 0.55;
    hum.connect(humGain).connect(this.bed);
    const hum2 = ctx.createOscillator();
    hum2.type = 'triangle';
    hum2.frequency.value = 116.4;
    const hum2Gain = ctx.createGain();
    hum2Gain.gain.value = 0.10;
    hum2.connect(hum2Gain).connect(this.bed);
    const rumble = ctx.createBufferSource();
    rumble.buffer = f.noiseBuffer;
    rumble.loop = true;
    const rumbleFilter = ctx.createBiquadFilter();
    rumbleFilter.type = 'lowpass';
    rumbleFilter.frequency.value = 160;
    const rumbleGain = ctx.createGain();
    rumbleGain.gain.value = 0.9;
    rumble.connect(rumbleFilter).connect(rumbleGain).connect(this.bed);
    // air through the vents
    const air = ctx.createBufferSource();
    air.buffer = f.noiseBuffer;
    air.loop = true;
    air.playbackRate.value = 0.83;
    const airFilter = ctx.createBiquadFilter();
    airFilter.type = 'bandpass';
    airFilter.frequency.value = 1100;
    airFilter.Q.value = 0.6;
    this.vent = ctx.createGain();
    this.vent.gain.value = 0;
    air.connect(airFilter).connect(this.vent).connect(this.bus);
    // avionics whine, only in the seat
    const whine = ctx.createOscillator();
    whine.type = 'sine';
    whine.frequency.value = 7350;
    this.whine = ctx.createGain();
    this.whine.gain.value = 0;
    whine.connect(this.whine).connect(this.bus);
    this.sources = [hum, hum2, rumble, air, whine];
    for (const node of this.sources) node.start();
    return true;
  }

  /**
   * @param {object} s  aboard (0 at the ramp foot to 1 inside), seated, listener {x, z, yaw} in ship space,
   *                    night (0..1 cabin dimming), paused, events (array)
   */
  update(s) {
    if (!this.ensure()) {
      if (s.events) s.events.length = 0;
      return;
    }
    const now = this.ctx.currentTime;
    const set = (param, value, tau = 0.25) => param.setTargetAtTime(value, now, tau);
    const live = s.paused ? 0 : 1;
    const aboard = Number(s.aboard ?? 0);
    const level = 0.45 + 0.55 * (s.cabin ?? 1);
    const cabin = this.flight.samples?.bed('cabin', live * aboard * .15 * level, .6, 1, this.bus);
    set(this.bed.gain, live * aboard * (cabin ? .009 : .045) * level, .6);
    let nearFan = 0;
    if (s.listener) {
      for (const [x, , z] of FANS) {
        nearFan = Math.max(nearFan, 1 / (1 + ((s.listener.x - x) ** 2 + (s.listener.z - z) ** 2) / 2.5));
      }
    }
    set(this.vent.gain, live * aboard * (0.010 + 0.05 * nearFan) * level, 0.4);
    set(this.whine.gain, live * (s.seated ? 0.0016 : 0), 0.5);
    for (const event of s.events || []) this.play(event, s);
    if (s.events) s.events.length = 0;
  }

  /** gain and pan for a ship-local source, heard from the listener */
  place(pos, s) {
    const level = 0.35 + 0.65 * Number(s.aboard ?? 0);
    if (!pos || !s.listener) return { gain: level, pan: 0 };
    const dx = pos[0] - s.listener.x, dz = pos[2] - s.listener.z;
    const d = Math.hypot(dx, dz);
    const yaw = s.listener.yaw;
    const right = dx * Math.cos(yaw) - dz * Math.sin(yaw);
    const gain = level / (1 + (d / 3.2) ** 2);
    return { gain, pan: d > 0.05 ? Math.max(-1, Math.min(1, right / d)) * 0.75 : 0 };
  }

  play(event, s) {
    if (s.paused) return;
    const { gain, pan } = this.place(event.pos, s);
    if (gain < 0.01) return;
    const out = this.ctx.createStereoPanner();
    out.pan.value = pan;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    out.connect(g).connect(this.bus);
    const t = this.ctx.currentTime;
    const n = (o) => this.noise({ ...o, out, t });
    const tone = (o) => this.tone({ ...o, out, t });
    switch (event.type) {
      case 'door-open':
      case 'door-close': {
        // Cabin pressure door. Kept quiet: a breath from the seal, the leaf
        // running on its track, a padded stop.
        const open = event.type === 'door-open';
        if (open) {
          n({ from: 3400, to: 2600, duration: 0.035, gain: 0.035, q: 2.2 });                       // latch
          n({ from: 7200, to: 3600, duration: 0.42, gain: 0.040, q: 0.5, delay: 0.02 });           // seal lets go
          tone({ from: 132, to: 158, duration: 1.05, gain: 0.020, type: 'sine', lowpass: 420, delay: 0.16, sustain: 0.8 });
          n({ from: 1100, to: 760, duration: 1.0, gain: 0.014, q: 1.0, delay: 0.17, sustain: 0.75 });
          tone({ from: 88, to: 52, duration: 0.16, gain: 0.07, lowpass: 240, delay: 1.20 });         // stop
        } else {
          tone({ from: 158, to: 126, duration: 1.45, gain: 0.018, type: 'sine', lowpass: 400, sustain: 0.85 });
          n({ from: 820, to: 1050, duration: 1.4, gain: 0.013, q: 1.0, sustain: 0.8 });
          tone({ from: 84, to: 46, duration: 0.20, gain: 0.10, lowpass: 230, delay: 1.46 });         // leaves meet
          n({ from: 2800, to: 5600, duration: 0.34, gain: 0.030, q: 0.6, delay: 1.52 });             // seal takes up
          n({ from: 3200, to: 2400, duration: 0.035, gain: 0.030, q: 2.2, delay: 1.84 });            // latch
        }
        break;
      }
      case 'locker-open':
      case 'locker-close': {
        const open = event.type === 'locker-open';
        n({ from: 3800, to: 2600, duration: 0.05, gain: 0.07, q: 2.0 });          // latch
        tone({ from: 1450, to: 1300, duration: 0.05, gain: 0.03, lowpass: 4000 });
        n({ from: 520, to: open ? 380 : 700, duration: 0.42, gain: 0.04, q: 1.4, delay: 0.04 });
        if (!open) tone({ from: 160, to: 80, duration: 0.12, gain: 0.12, delay: 0.38, lowpass: 600 });
        break;
      }
      case 'switch':
        n({ from: 4200, to: 3000, duration: 0.03, gain: 0.08, q: 2.2 });
        tone({ from: 2100, to: 1800, duration: 0.03, gain: 0.025, lowpass: 6000 });
        tone({ from: 140, to: 90, duration: 0.08, gain: 0.05, delay: 0.02, lowpass: 400 });
        break;
      case 'lights-down':
        tone({ from: 240, to: 70, duration: 1.4, gain: 0.05, type: 'sawtooth', lowpass: 600, delay: 0.05 });
        break;
      case 'lights-up':
        tone({ from: 70, to: 240, duration: 1.1, gain: 0.04, type: 'sawtooth', lowpass: 700, delay: 0.05 });
        tone({ from: 880, to: 880, duration: 0.12, gain: 0.02, delay: 1.0, lowpass: 3000 });
        break;
      case 'seat-drive':
        tone({ from: 115, to: 148, duration: .55, gain: .035, type: 'triangle', lowpass: 480 });
        n({ from: 440, to: 320, duration: .53, gain: .022, q: 1.1 });
        break;
      case 'seat-latch':
        n({ from: 2100, to: 580, duration: .045, gain: .043, q: 1.4 });
        tone({ from: 120, to: 70, duration: .075, gain: .055, lowpass: 300 });
        break;
      case 'ramp-open':
      case 'ramp-close': {
        const ramp = this.flight.samples?.play(event.type, .66, { out });
        if (ramp) {
          this.ramp?.stop(.07);
          this.ramp = ramp;
          break;
        }
        // The ramp is the aft pressure door: magnetic locks, an electric
        // drive, and in vacuum the containment field that holds the air.
        // Timed to ship-view.js: RAMP_TRAVEL_SECONDS (5.2 s) with the swing
        // held shut for the first 0.68 s (RAMP_SEAL_DWELL) while the locks
        // let go. All of it is sine and filtered noise, and all of it quiet.
        const lock = (delay, level = 1) => {                       // one pair of electromagnets
          tone({ from: 150, to: 84, duration: 0.085, gain: 0.050 * level, type: 'sine', lowpass: 460, delay });
          n({ from: 2300, to: 1500, duration: 0.022, gain: 0.020 * level, q: 2.4, delay });
        };
        const field = (delay, duration, rise) => {                 // containment field: a low body, a faint glassy top
          tone({ from: 55, to: 55, duration, gain: 0.030, type: 'sine', lowpass: 220, delay, sustain: 0.88 });
          tone({ from: 110.6, to: 110.6, duration, gain: 0.008, type: 'sine', lowpass: 400, delay, sustain: 0.88 });
          tone({ from: 3520, to: 3520, duration: duration * 0.8, gain: 0.0020, type: 'sine', lowpass: 6000, delay, sustain: 0.5 });
          tone({ from: 3527, to: 3527, duration: duration * 0.8, gain: 0.0016, type: 'sine', lowpass: 6000, delay, sustain: 0.5 });
          if (rise) n({ from: 420, to: 1900, duration: 0.55, gain: 0.010, q: 0.8, delay });               // it comes up
        };
        if (event.type === 'ramp-open') {
          tone({ from: 880, to: 880, duration: 0.05, gain: 0.007, type: 'sine', lowpass: 4000 });          // command accepted
          tone({ from: 170, to: 238, duration: 0.56, gain: 0.010, type: 'sine', lowpass: 600, delay: 0.10, sustain: 0.6 }); // drive wakes
          lock(0.14);
          tone({ from: 430, to: 250, duration: 0.14, gain: 0.005, type: 'sine', lowpass: 1500, delay: 0.15 });  // coils let go
          lock(0.36, 0.9);
          tone({ from: 410, to: 240, duration: 0.14, gain: 0.005, type: 'sine', lowpass: 1500, delay: 0.37 });
          if (event.field) field(0.46, 5.3, true);
          tone({ from: 92, to: 118, duration: 4.46, gain: 0.038, type: 'sine', lowpass: 320, delay: 0.68, sustain: 0.9 });      // drive
          tone({ from: 184, to: 236, duration: 4.46, gain: 0.008, type: 'triangle', lowpass: 560, delay: 0.68, sustain: 0.9 });
          n({ from: 700, to: 520, duration: 4.40, gain: 0.009, q: 1.2, delay: 0.70, sustain: 0.85 });                           // gear train
          tone({ from: 64, to: 34, duration: 0.40, gain: 0.12, type: 'sine', lowpass: 180, delay: 5.10 });                      // down on its stops
          n({ from: 240, to: 110, duration: 0.18, gain: 0.030, q: 1.2, delay: 5.12 });
          n({ from: 2200, to: 1500, duration: 0.025, gain: 0.014, q: 2.2, delay: 5.34 });                                       // brake sets
        } else {
          tone({ from: 880, to: 880, duration: 0.05, gain: 0.007, type: 'sine', lowpass: 4000 });
          if (event.field) {
            field(0, 4.9, false);
            tone({ from: 300, to: 120, duration: 0.40, gain: 0.007, type: 'sine', lowpass: 900, delay: 4.75 });                 // field stands down
          }
          tone({ from: 118, to: 90, duration: 4.44, gain: 0.038, type: 'sine', lowpass: 320, delay: 0.06, sustain: 0.9 });
          tone({ from: 236, to: 180, duration: 4.44, gain: 0.008, type: 'triangle', lowpass: 560, delay: 0.06, sustain: 0.9 });
          n({ from: 520, to: 700, duration: 4.38, gain: 0.009, q: 1.2, delay: 0.08, sustain: 0.85 });
          tone({ from: 66, to: 36, duration: 0.38, gain: 0.12, type: 'sine', lowpass: 190, delay: 4.50 });                      // home on the seal
          n({ from: 260, to: 120, duration: 0.18, gain: 0.030, q: 1.2, delay: 4.52 });
          tone({ from: 240, to: 420, duration: 0.14, gain: 0.005, type: 'sine', lowpass: 1500, delay: 4.60 });                  // coils take up
          lock(4.68, 1.2);
          tone({ from: 250, to: 430, duration: 0.14, gain: 0.005, type: 'sine', lowpass: 1500, delay: 4.80 });
          lock(4.88, 1.1);
          tone({ from: 660, to: 660, duration: 0.06, gain: 0.006, type: 'sine', lowpass: 4000, delay: 5.22 });                  // locked
          tone({ from: 880, to: 880, duration: 0.08, gain: 0.006, type: 'sine', lowpass: 4000, delay: 5.31 });
        }
        break;
      }
      case 'gear-down':
      case 'gear-up': {
        const down = event.type === 'gear-down';
        tone({ from: 60, to: 40, duration: 0.25, gain: 0.12, lowpass: 240 });          // doors unlock
        tone({ from: down ? 170 : 210, to: down ? 230 : 160, duration: 2.4, gain: 0.06, type: 'sawtooth', lowpass: 700, delay: 0.2 });
        n({ from: 900, to: 600, duration: 2.2, gain: 0.03, q: 1.1, delay: 0.2 });
        tone({ from: 85, to: 42, duration: 0.35, gain: 0.2, delay: 2.4, lowpass: 260 }); // down-and-locked
        n({ from: 260, to: 110, duration: 0.18, gain: 0.08, q: 1.3, delay: 2.42 });
        break;
      }
      default:
        break;
    }
    // let the nodes go once the longest cue has rung out
    setTimeout(() => { try { out.disconnect(); g.disconnect(); } catch { /* gone */ } }, 9000);
  }

  tone({ from, to, duration, gain, type = 'triangle', lowpass = 1800, delay = 0, sustain = 0, out, t }) {
    const ctx = this.ctx;
    const at = t + delay;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(1, from), at);
    osc.frequency.exponentialRampToValueAtTime(Math.max(1, to), at + duration);
    filter.type = 'lowpass';
    filter.frequency.value = lowpass;
    amp.gain.setValueAtTime(0.0001, at);
    const attack = sustain ? Math.min(0.22, duration * 0.12) : Math.min(0.04, duration * 0.2);
    amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), at + attack);
    if (sustain) amp.gain.setValueAtTime(Math.max(0.0002, gain), at + Math.max(attack, duration * sustain));
    amp.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    osc.connect(filter).connect(amp).connect(out);
    osc.start(at);
    osc.stop(at + duration + 0.05);
  }

  noise({ from, to, duration, gain, q = 0.8, delay = 0, sustain = 0, out, t }) {
    const ctx = this.ctx;
    const at = t + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.flight.noiseBuffer;
    src.loop = true;
    src.playbackRate.value = 0.9 + ((from * 7) % 23) / 100;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = q;
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(Math.max(20, to), at + duration);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, at);
    const attack = sustain ? Math.min(0.18, duration * 0.12) : Math.min(0.03, duration * 0.2);
    amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), at + attack);
    if (sustain) amp.gain.setValueAtTime(Math.max(0.0002, gain), at + Math.max(attack, duration * sustain));
    amp.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    src.connect(filter).connect(amp).connect(out);
    src.start(at, ((from * 13) % 100) / 100);
    src.stop(at + duration + 0.05);
  }

  dispose() {
    for (const node of this.sources || []) {
      try { node.stop(); } catch { /* already stopped */ }
    }
    this.bus?.disconnect();
    this.bus = null;
  }
}

