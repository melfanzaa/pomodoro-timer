/* Lofi: background music generated live with Web Audio. No audio files, no
 * streams, nothing to license: every station is a chord loop played on a
 * soft electric-piano voice, a round bass, a dusty swung drum kit, the odd
 * melody note through a tape delay, vinyl crackle and (on one station) rain,
 * all through a warm low-pass and a slow tape wobble.
 *
 * Lofi.play(id) / Lofi.stop() / Lofi.setVolume(0..1) / Lofi.playing
 * Lofi.STATIONS: { id: { name, bpm, ... } }
 */
const Lofi = (() => {
  /* Each station: tempo, swing, tone, a 4-chord loop ([bass, ...voicing] as
   * MIDI notes), how loud the drums are and which pattern they play
   * ('boom' = boom-bap, 'half' = half-time, 'brush' = soft hats and rim only),
   * how busy the melody is, vinyl crackle, and an optional texture
   * ('rain' | 'wind' | 'fire'). */
  const STATIONS = {
    'late-night': {
      name: 'Late night', bpm: 72, swing: 0.2, cutoff: 2600,
      chords: [[38, 53, 57, 60, 64], [31, 53, 57, 59, 64], [36, 52, 55, 59, 62], [33, 55, 59, 61, 65]], // Dm9 G13 Cmaj9 A7(b13)
      drums: 1, groove: 'boom', crackle: 0.7, melody: 0.5,
    },
    'rainy-window': {
      name: 'Rainy window', bpm: 64, swing: 0.16, cutoff: 2000,
      chords: [[41, 57, 60, 64, 67], [40, 55, 59, 62, 67], [38, 53, 57, 60, 64], [36, 52, 55, 59, 64]], // Fmaj9 Em7 Dm9 Cmaj7
      drums: 0.65, groove: 'boom', crackle: 0.4, melody: 0.35, texture: 'rain',
    },
    'coffee-shop': {
      name: 'Coffee shop', bpm: 84, swing: 0.24, cutoff: 3400,
      chords: [[39, 55, 58, 62, 65], [36, 51, 55, 58, 62], [41, 56, 60, 63, 67], [34, 56, 60, 62, 67]], // Ebmaj9 Cm9 Fm9 Bb13
      drums: 1, groove: 'boom', crackle: 0.5, melody: 0.65,
    },
    'sunday-morning': {
      name: 'Sunday morning', bpm: 78, swing: 0.18, cutoff: 3800,
      chords: [[36, 52, 55, 59, 62], [33, 52, 55, 60, 64], [38, 53, 57, 60, 64], [31, 53, 57, 59, 64]], // Cmaj9 Am9 Dm9 G13
      drums: 0.85, groove: 'boom', crackle: 0.3, melody: 0.8,
    },
    'night-drive': {
      name: 'Night drive', bpm: 90, swing: 0.1, cutoff: 3000,
      chords: [[33, 55, 60, 64, 71], [29, 52, 57, 60, 64], [38, 53, 57, 60, 65], [40, 56, 59, 62, 67]], // Am9 Fmaj7 Dm9 E7(#9)
      drums: 1, groove: 'boom', crackle: 0.35, melody: 0.55,
    },
    'snowfall': {
      name: 'Snowfall', bpm: 58, swing: 0.12, cutoff: 1700,
      chords: [[40, 55, 59, 62, 66], [36, 52, 55, 59, 62], [43, 54, 57, 59, 62], [38, 54, 57, 60, 64]], // Em9 Cmaj9 G6/9 D9
      drums: 0.45, groove: 'half', crackle: 0.45, melody: 0.7, texture: 'wind',
    },
    'campfire': {
      name: 'Campfire', bpm: 70, swing: 0.22, cutoff: 2200,
      chords: [[31, 55, 59, 62, 64], [40, 55, 59, 62, 66], [36, 52, 55, 59, 64], [38, 54, 57, 60, 64]], // G6 Em9 Cmaj7 D9
      drums: 0.6, groove: 'brush', crackle: 0.2, melody: 0.45, texture: 'fire',
    },
    'tokyo-rooftop': {
      name: 'Tokyo rooftop', bpm: 86, swing: 0.2, cutoff: 3200,
      chords: [[41, 57, 60, 64, 67], [40, 56, 59, 62, 67], [33, 55, 60, 64, 71], [31, 53, 58, 62, 65]], // Fmaj9 E7(b13) Am9 Gm7/C
      drums: 1, groove: 'half', crackle: 0.55, melody: 0.75, scale: [0, 3, 5, 7, 10],
    },
    'library': {
      name: 'Library', bpm: 60, swing: 0.1, cutoff: 1500,
      chords: [[38, 53, 57, 60, 64], [34, 53, 57, 60, 62], [41, 52, 57, 60, 64], [36, 52, 55, 58, 62]], // Dm9 Bbmaj9 F/A C9
      drums: 0, groove: 'boom', crackle: 0.25, melody: 0.4,
    },
  };

  const hz = (m) => 440 * 2 ** ((m - 69) / 12);
  const rnd = (a, b) => a + Math.random() * (b - a);

  let ctx = null, out = null, master = null, tone = null, keysBus, drumBus, bassBus, sendDelay, wowGain;
  let noiseBuf = null, crackleSrc = null, rainSrc = null, crackleGain, rainGain, windGain, fireGain;
  let station = null, timer = 0, step = 0, nextTime = 0, volume = 0.6, playing = false;

  function noise(seconds, fill) {
    const b = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
    fill(b.getChannelData(0));
    return b;
  }

  function build() {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    // master (volume) -> warm low-pass -> gentle compressor -> out
    master = ctx.createGain(); master.gain.value = 0;
    tone = ctx.createBiquadFilter(); tone.type = 'lowpass'; tone.Q.value = 0.4;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18; comp.ratio.value = 3; comp.attack.value = 0.01; comp.release.value = 0.3;
    out = ctx.createGain(); out.gain.value = 0.9;
    master.connect(tone).connect(comp).connect(out).connect(ctx.destination);

    // Keys bus with a soft tremolo; drums dulled; bass kept round.
    keysBus = ctx.createGain(); keysBus.gain.value = 0.32;
    const keysLP = ctx.createBiquadFilter(); keysLP.type = 'lowpass'; keysLP.frequency.value = 1900;
    keysBus.connect(keysLP).connect(master);
    const trem = ctx.createOscillator(), tremDepth = ctx.createGain();
    trem.frequency.value = 4.2; tremDepth.gain.value = 0.05;
    trem.connect(tremDepth).connect(keysBus.gain); trem.start();

    drumBus = ctx.createGain(); drumBus.gain.value = 0.55;
    const drumLP = ctx.createBiquadFilter(); drumLP.type = 'lowpass'; drumLP.frequency.value = 5200;
    drumBus.connect(drumLP).connect(master);

    bassBus = ctx.createGain(); bassBus.gain.value = 0.5;
    const bassLP = ctx.createBiquadFilter(); bassLP.type = 'lowpass'; bassLP.frequency.value = 420;
    bassBus.connect(bassLP).connect(master);

    // Tape delay for the melody: dark, a few repeats.
    sendDelay = ctx.createGain(); sendDelay.gain.value = 1;
    const delay = ctx.createDelay(2), fb = ctx.createGain(), dLP = ctx.createBiquadFilter();
    fb.gain.value = 0.35; dLP.type = 'lowpass'; dLP.frequency.value = 1500;
    sendDelay.connect(delay); delay.connect(dLP).connect(fb).connect(delay); dLP.connect(master);
    sendDelay.delayNode = delay;

    // Tape wobble: one slow LFO bends the pitch of every tonal voice a little.
    const wow = ctx.createOscillator(); wow.frequency.value = 0.45;
    wowGain = ctx.createGain(); wowGain.gain.value = 7; // cents
    wow.connect(wowGain); wow.start();

    noiseBuf = noise(1, (d) => { for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; });

    // Vinyl: faint hiss plus sparse clicks and pops.
    const vinyl = noise(4, (d) => {
      for (let i = 0; i < d.length; i++) {
        d[i] = (Math.random() * 2 - 1) * 0.015;
        if (Math.random() < 0.00025) { const a = rnd(0.2, 0.7) * (Math.random() < 0.5 ? -1 : 1); for (let k = 0; k < 40 && i + k < d.length; k++) d[i + k] += a * Math.exp(-k / 6); }
      }
    });
    crackleSrc = ctx.createBufferSource(); crackleSrc.buffer = vinyl; crackleSrc.loop = true;
    const vHP = ctx.createBiquadFilter(); vHP.type = 'highpass'; vHP.frequency.value = 900;
    crackleGain = ctx.createGain(); crackleGain.gain.value = 0;
    crackleSrc.connect(vHP).connect(crackleGain).connect(master); crackleSrc.start();

    // Rain: brown noise, band-limited, with a slow swell.
    const rain = noise(6, (d) => { let last = 0; for (let i = 0; i < d.length; i++) { last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 3.5 + (Math.random() * 2 - 1) * 0.04; } });
    rainSrc = ctx.createBufferSource(); rainSrc.buffer = rain; rainSrc.loop = true;
    const rLP = ctx.createBiquadFilter(); rLP.type = 'lowpass'; rLP.frequency.value = 2600;
    const rHP = ctx.createBiquadFilter(); rHP.type = 'highpass'; rHP.frequency.value = 250;
    rainGain = ctx.createGain(); rainGain.gain.value = 0;
    rainSrc.connect(rHP).connect(rLP).connect(rainGain).connect(master); rainSrc.start();

    // Wind: the same brown noise through a narrow band that slowly sweeps.
    const windSrc = ctx.createBufferSource(); windSrc.buffer = rain; windSrc.loop = true; windSrc.playbackRate.value = 0.6;
    const wBP = ctx.createBiquadFilter(); wBP.type = 'bandpass'; wBP.frequency.value = 500; wBP.Q.value = 1.4;
    const sweep = ctx.createOscillator(), sweepAmt = ctx.createGain();
    sweep.frequency.value = 0.07; sweepAmt.gain.value = 280; sweep.connect(sweepAmt).connect(wBP.frequency); sweep.start();
    windGain = ctx.createGain(); windGain.gain.value = 0;
    windSrc.connect(wBP).connect(windGain).connect(master); windSrc.start();

    // Fire: a low rumble plus irregular snaps and pops.
    const fire = noise(5, (d) => {
      let last = 0;
      for (let i = 0; i < d.length; i++) {
        last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = last * 2;
        if (Math.random() < 0.0006) { const a = rnd(0.3, 0.9); const len = Math.floor(rnd(30, 200)); for (let k = 0; k < len && i + k < d.length; k++) d[i + k] += a * (Math.random() * 2 - 1) * Math.exp(-k / (len / 4)); }
      }
    });
    const fireSrc = ctx.createBufferSource(); fireSrc.buffer = fire; fireSrc.loop = true;
    const fLP = ctx.createBiquadFilter(); fLP.type = 'lowpass'; fLP.frequency.value = 3800;
    fireGain = ctx.createGain(); fireGain.gain.value = 0;
    fireSrc.connect(fLP).connect(fireGain).connect(master); fireSrc.start();
  }

  /* ---------- Voices ---------- */
  function epiano(m, t, len, vel) {
    const f = hz(m), g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel, t + 0.012);
    g.gain.exponentialRampToValueAtTime(vel * 0.35, t + 1.4);
    g.gain.setTargetAtTime(0.0001, t + len, 0.25);
    g.connect(keysBus);
    // body (sine), a touch of tine (2x, fast decay), a detuned triangle for width
    const parts = [['sine', 1, 1], ['sine', 2, 0.18], ['triangle', 1.003, 0.12]];
    for (const [type, mul, amp] of parts) {
      const o = ctx.createOscillator(), a = ctx.createGain();
      o.type = type; o.frequency.value = f * mul;
      wowGain.connect(o.detune);
      a.gain.value = amp;
      if (mul === 2) { a.gain.setValueAtTime(amp, t); a.gain.exponentialRampToValueAtTime(0.0001, t + 0.35); }
      o.connect(a).connect(g);
      o.start(t); o.stop(t + len + 1.5);
    }
  }
  function bass(m, t, len) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'triangle'; o.frequency.value = hz(m);
    wowGain.connect(o.detune);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.9, t + 0.02);
    g.gain.setTargetAtTime(0.5, t + 0.05, 0.3);
    g.gain.setTargetAtTime(0.0001, t + len, 0.08);
    o.connect(g).connect(bassBus); o.start(t); o.stop(t + len + 0.6);
  }
  function bell(m, t, vel) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine'; o.frequency.value = hz(m);
    wowGain.connect(o.detune);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
    o.connect(g); g.connect(keysBus); g.connect(sendDelay);
    o.start(t); o.stop(t + 1.7);
  }
  function kick(t, vel) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.setValueAtTime(115, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    g.gain.setValueAtTime(vel, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.38);
    o.connect(g).connect(drumBus); o.start(t); o.stop(t + 0.4);
  }
  function snare(t, vel) {
    const n = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
    n.buffer = noiseBuf; bp.type = 'bandpass'; bp.frequency.value = 1700; bp.Q.value = 0.7;
    g.gain.setValueAtTime(vel * 0.55, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    n.connect(bp).connect(g).connect(drumBus); n.start(t); n.stop(t + 0.22);
    const o = ctx.createOscillator(), og = ctx.createGain();
    o.type = 'triangle'; o.frequency.value = 185;
    og.gain.setValueAtTime(vel * 0.3, t); og.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
    o.connect(og).connect(drumBus); o.start(t); o.stop(t + 0.1);
  }
  function hat(t, vel) {
    const n = ctx.createBufferSource(), hp = ctx.createBiquadFilter(), g = ctx.createGain();
    n.buffer = noiseBuf; n.playbackRate.value = rnd(0.9, 1.1);
    hp.type = 'highpass'; hp.frequency.value = 6500;
    g.gain.setValueAtTime(vel * 0.16, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
    n.connect(hp).connect(g).connect(drumBus); n.start(t); n.stop(t + 0.06);
  }

  /* ---------- Sequencer: 16th-note grid, swung, humanised ---------- */
  function schedule(i, t) {
    const S = station, s16 = 60 / S.bpm / 4, pos = i % 16, bar = Math.floor(i / 16);
    const chord = S.chords[bar % S.chords.length];
    const breather = bar % 8 === 7; // every 8th bar the drums sit out
    if (pos === 0) {
      // Chord, strummed a little, held for the bar.
      chord.slice(1).forEach((m, k) => epiano(m, t + k * rnd(0.008, 0.022), s16 * 15.5, rnd(0.16, 0.22)));
      bass(chord[0], t, s16 * 5.5);
    }
    if (pos === 10) bass(chord[0] + (Math.random() < 0.3 ? 7 : 0), t, s16 * 3);
    if (pos === 14 && Math.random() < 0.4) bass(chord[0] + 12, t, s16 * 1.5);
    if (S.drums && !breather) {
      const d = S.drums;
      if (S.groove === 'half') {
        // Half-time: kick on 1 (and a late push), snare on 3, open 8th hats.
        if (pos === 0 || (pos === 11 && Math.random() < 0.6)) kick(t, rnd(0.75, 0.9) * d);
        if (pos === 8) snare(t + rnd(0, 0.015), rnd(0.8, 0.95) * d);
        if (pos % 2 === 0) hat(t, (pos % 4 === 0 ? 0.9 : rnd(0.5, 0.7)) * d);
      } else if (S.groove === 'brush') {
        // Brushes: a soft kick on 1, a rim tap on 2 and 4, steady quiet hats.
        if (pos === 0 || (pos === 10 && Math.random() < 0.4)) kick(t, rnd(0.45, 0.6) * d);
        if (pos === 4 || pos === 12) snare(t + rnd(0, 0.02), rnd(0.35, 0.45) * d);
        hat(t, (pos % 4 === 0 ? 0.6 : rnd(0.25, 0.45)) * d);
      } else {
        if (pos === 0 || pos === 10 || (pos === 7 && Math.random() < 0.35)) kick(t, rnd(0.7, 0.9) * d);
        if (pos === 4 || pos === 12) snare(t + rnd(0, 0.012), rnd(0.75, 0.95) * d);
        if (pos % 2 === 0) hat(t, (pos % 4 === 0 ? 1 : rnd(0.55, 0.75)) * d);
        else if (Math.random() < 0.18) hat(t, rnd(0.25, 0.4) * d);
      }
    }
    // Melody: now and then a note from the chord, an octave up, through the delay.
    if ([2, 6, 9, 14].includes(pos) && Math.random() < S.melody * 0.3) {
      const tones = S.scale ? S.scale.map(iv => chord[0] + 36 + iv) : chord.slice(1).map(m => m + 12);
      bell(tones[Math.floor(Math.random() * tones.length)], t + rnd(0, 0.02), rnd(0.06, 0.1));
    }
  }

  function tick() {
    const s16 = 60 / station.bpm / 4;
    // Hidden tabs only wake about once a second: plan further ahead then.
    const ahead = document.hidden ? 1.6 : 0.2;
    while (nextTime < ctx.currentTime + ahead) {
      const swung = step % 2 ? nextTime + s16 * station.swing : nextTime;
      schedule(step, swung);
      nextTime += s16; step++;
    }
    timer = setTimeout(tick, document.hidden ? 500 : 40);
  }

  function play(id) {
    if (!STATIONS[id]) return stop();
    if (!ctx) build();
    ctx.resume();
    const now = ctx.currentTime;
    const S = STATIONS[id];
    const switching = playing && station !== S;
    station = S;
    sendDelay.delayNode.delayTime.value = (60 / S.bpm / 4) * 3;
    tone.frequency.setTargetAtTime(S.cutoff, now, 0.3);
    crackleGain.gain.setTargetAtTime(S.crackle * 0.5, now, 0.5);
    rainGain.gain.setTargetAtTime(S.texture === 'rain' ? 0.22 : 0, now, 1);
    windGain.gain.setTargetAtTime(S.texture === 'wind' ? 0.5 : 0, now, 1);
    fireGain.gain.setTargetAtTime(S.texture === 'fire' ? 0.28 : 0, now, 1);
    master.gain.cancelScheduledValues(now);
    master.gain.setTargetAtTime(volume, now, switching ? 0.4 : 0.9); // fade in
    if (!playing) {
      playing = true;
      step = 0; nextTime = now + 0.1;
      clearTimeout(timer); tick();
    } else {
      step = Math.ceil(step / 16) * 16; // new station starts on a bar
    }
  }

  function stop() {
    if (!ctx || !playing) return;
    playing = false;
    clearTimeout(timer);
    const now = ctx.currentTime;
    master.gain.cancelScheduledValues(now);
    master.gain.setTargetAtTime(0, now, 0.25); // fade out
    setTimeout(() => { if (!playing) ctx.suspend(); }, 1500);
  }

  function setVolume(v) {
    volume = Math.max(0, Math.min(1, v));
    if (ctx && playing) master.gain.setTargetAtTime(volume, ctx.currentTime, 0.1);
  }

  return { STATIONS, play, stop, setVolume, get playing() { return playing; } };
})();
