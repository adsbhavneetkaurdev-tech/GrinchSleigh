/* Grump Sleigh sound: background music and effects, all synthesised with the Web Audio API
   (no audio files, nothing to license, works offline).
   Browsers only allow sound after someone presses a key or clicks, so call unlock() on the
   first interaction. Optional: set audio.musicFile / audio.finaleMusicFile in the config to
   play your own MP3s instead of the built-in tunes. */
(function (global) {
  'use strict';

  let ctx = null, master = null, musicBus = null, sfxBus = null, reverb = null, noiseBuf = null;
  let unlocked = false;
  let opts = { enabled: true, music: true, musicVolume: 0.35, sfxVolume: 0.8, musicFile: '', finaleMusicFile: '' };
  let wantMode = 'off', playingMode = 'off';
  let song = null, songTimer = 0, fileAudio = null;
  const lastSfx = {};

  const MUTE_KEY = 'grumpMuted';
  let muted = (() => { try { return localStorage.getItem(MUTE_KEY) === '1'; } catch (_) { return false; } })();

  const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
  const NOTE = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
  const n = (s) => { const m = /^([A-G][#b]?)(\d)$/.exec(s); return 12 * (Number(m[2]) + 1) + NOTE[m[1]]; };
  const rnd = (a, b) => a + Math.random() * (b - a);

  // ---------------- setup ----------------
  function ensure() {
    if (ctx) return ctx;
    const AC = global.AudioContext || global.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4;
    master = ctx.createGain(); master.gain.value = muted ? 0 : 1;
    master.connect(comp); comp.connect(ctx.destination);
    musicBus = ctx.createGain(); musicBus.gain.value = opts.musicVolume; musicBus.connect(master);
    sfxBus = ctx.createGain(); sfxBus.gain.value = opts.sfxVolume; sfxBus.connect(master);
    // Small room reverb from a generated impulse.
    reverb = ctx.createConvolver();
    const len = Math.floor(ctx.sampleRate * 1.8);
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    }
    reverb.buffer = ir;
    const wet = ctx.createGain(); wet.gain.value = 0.28;
    reverb.connect(wet); wet.connect(master);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const nd = noiseBuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    return ctx;
  }

  function configure(o) {
    opts = { ...opts, ...(o || {}) };
    if (musicBus) musicBus.gain.value = opts.musicVolume;
    if (sfxBus) sfxBus.gain.value = opts.sfxVolume;
  }

  function unlock() {
    if (opts.enabled === false) return;
    if (!ensure()) return;
    if (ctx.state === 'suspended') ctx.resume();
    if (!unlocked) { unlocked = true; applyMusic(); }
  }

  const ready = () => ctx && unlocked && opts.enabled !== false;

  function setMuted(v) {
    muted = !!v;
    try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch (_) { /* private mode */ }
    if (master) master.gain.setTargetAtTime(muted ? 0 : 1, ctx.currentTime, 0.05);
    if (fileAudio) fileAudio.muted = muted;
    return muted;
  }
  const toggleMute = () => setMuted(!muted);

  // ---------------- building blocks ----------------
  function env(g, t, peak, attack, decay) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }
  function noise(t, dur, dest, { type = 'bandpass', freq = 2000, q = 1, peak = 0.3, attack = 0.005, freqTo = null } = {}) {
    const src = ctx.createBufferSource(); src.buffer = noiseBuf;
    src.playbackRate.value = rnd(0.9, 1.1);
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
    if (freqTo) f.frequency.exponentialRampToValueAtTime(freqTo, t + dur);
    const g = ctx.createGain(); env(g, t, peak, attack, Math.max(0.01, dur - attack));
    src.connect(f); f.connect(g); g.connect(dest);
    src.start(t, Math.random()); src.stop(t + dur + 0.05);
  }
  function tone(t, freq, dur, dest, { type = 'sine', peak = 0.3, attack = 0.005, freqTo = null } = {}) {
    const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(freq, t);
    if (freqTo) o.frequency.exponentialRampToValueAtTime(freqTo, t + dur);
    const g = ctx.createGain(); env(g, t, peak, attack, Math.max(0.01, dur - attack));
    o.connect(g); g.connect(dest);
    o.start(t); o.stop(t + dur + 0.05);
  }

  // ---------------- instruments (music) ----------------
  const INST = {
    // Celesta-like bell: the main Christmas colour.
    celesta(m, t, dur, vol, dest) {
      const f = mtof(m);
      for (const [mult, amp, dec] of [[1, 1, 1.3], [2, 0.28, 0.6], [3.01, 0.08, 0.3], [4.2, 0.04, 0.18]]) {
        const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f * mult;
        const g = ctx.createGain(); env(g, t, vol * amp, 0.004, dec);
        o.connect(g); g.connect(dest); g.connect(reverb);
        o.start(t); o.stop(t + dec + 0.1);
      }
    },
    // Plucked, tiptoeing bass.
    pizz(m, t, dur, vol, dest) {
      const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = mtof(m);
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(1100, t); f.frequency.exponentialRampToValueAtTime(260, t + 0.25);
      const g = ctx.createGain(); env(g, t, vol, 0.004, 0.32);
      o.connect(f); f.connect(g); g.connect(dest);
      o.start(t); o.stop(t + 0.4);
    },
    // Soft held chord.
    pad(chord, t, dur, vol, dest) {
      const notes = Array.isArray(chord) ? chord : [chord];
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1400;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(vol / notes.length, t + 0.5);
      g.gain.setValueAtTime(vol / notes.length, t + Math.max(0.5, dur - 0.2));
      g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.8);
      f.connect(g); g.connect(dest); g.connect(reverb);
      for (const m of notes) for (const det of [-7, 7]) {
        const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = mtof(m); o.detune.value = det;
        o.connect(f); o.start(t); o.stop(t + dur + 0.9);
      }
    },
    // Sleigh bells.
    bells(_, t, dur, vol, dest) {
      for (let k = 0; k < 5; k++) {
        const tt = t + k * rnd(0.02, 0.04);
        noise(tt, 0.09, dest, { type: 'bandpass', freq: rnd(6500, 9000), q: 9, peak: vol * 0.9 });
        tone(tt, rnd(2500, 2800), 0.07, dest, { peak: vol * 0.15 });
        tone(tt, rnd(3600, 3900), 0.05, dest, { peak: vol * 0.1 });
      }
    },
    // Brushed tiptoe tick.
    tick(_, t, dur, vol, dest) { noise(t, 0.05, dest, { type: 'highpass', freq: 5000, peak: vol }); }
  };

  // ---------------- songs (original tunes) ----------------
  // Events are [note | null | [chord], length in eighth notes].
  const N = (s) => (s === null ? null : Array.isArray(s) ? s.map(n) : n(s));
  const seq = (arr) => arr.map(([s, l]) => [N(s), l]);
  const bassBar = (root) => { const r = n(root); return [[r, 2], [r + 7, 2], [r, 2], [r + 7, 2]]; };

  const SONGS = {
    // Sneaky, grumpy tiptoe in D minor while grudges pile up.
    sneaky: {
      bpm: 112,
      tracks: [
        { inst: 'celesta', vol: 0.16, events: seq([
          ['D5', 1], [null, 1], ['A4', 1], [null, 1], ['D5', 1], ['E5', 1], ['F5', 2],
          ['E5', 1], ['D5', 1], ['C#5', 1], ['D5', 1], ['A4', 4],
          ['Bb4', 1], [null, 1], ['F5', 1], [null, 1], ['E5', 1], ['D5', 1], ['C#5', 2],
          ['D5', 1], ['E5', 1], ['F5', 1], ['G5', 1], ['A5', 4],
          ['G5', 1], ['F5', 1], ['E5', 1], ['D5', 1], ['C#5', 1], ['E5', 1], ['A4', 2],
          ['Bb4', 1], ['C#5', 1], ['E5', 1], ['G5', 1], ['F5', 2], ['E5', 2],
          ['D5', 1], ['F5', 1], ['A4', 1], ['D5', 1], ['C#5', 1], ['E5', 1], ['G5', 2],
          ['F5', 1], ['E5', 1], ['D5', 2], [null, 4]
        ]) },
        { inst: 'pizz', vol: 0.3, events: [].concat(...['D2', 'A1', 'Bb1', 'D2', 'A1', 'G1', 'A1', 'D2'].map(bassBar)) },
        { inst: 'tick', vol: 0.05, events: [].concat(...Array(8).fill([[null, 2], [1, 2], [null, 2], [1, 2]])) },
        { inst: 'bells', vol: 0.05, events: [[1, 32], [1, 32]] }
      ]
    },
    // Warm, glowing lullaby in D major for the grudge-free finale.
    warm: {
      bpm: 84,
      tracks: (() => {
        const chords = [['D4', 'F#4', 'A4'], ['B3', 'D4', 'F#4'], ['G3', 'B3', 'D4'], ['A3', 'C#4', 'E4'],
          ['D4', 'F#4', 'A4'], ['G3', 'B3', 'D4'], ['A3', 'C#4', 'E4'], ['D4', 'F#4', 'A4']];
        const arp = [];
        for (const c of chords) {
          const [r, t3, f5] = c.map(n).map((x) => x + 12);
          arp.push([r, 1], [t3, 1], [f5, 1], [r + 12, 1], [f5, 1], [t3, 1]);
        }
        return [
          { inst: 'celesta', vol: 0.13, events: arp },
          { inst: 'pad', vol: 0.14, events: chords.map((c) => [c.map(n), 6]) },
          { inst: 'pizz', vol: 0.22, events: chords.map((c) => [n(c[0]) - 12, 6]) },
          { inst: 'bells', vol: 0.04, events: [[1, 12], [1, 12], [1, 12], [1, 12]] }
        ];
      })()
    }
  };

  function startSong(name) {
    const def = SONGS[name];
    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, ctx.currentTime);
    out.gain.linearRampToValueAtTime(1, ctx.currentTime + 1.2);
    out.connect(musicBus);
    const spe = 60 / def.bpm / 2; // seconds per eighth note
    const t0 = ctx.currentTime + 0.1;
    song = { out, spe, tracks: def.tracks.map((tr) => ({ tr, i: 0, t: t0 })) };
    const tick = () => {
      const ahead = ctx.currentTime + 0.3;
      for (const ts of song.tracks) {
        while (ts.t < ahead) {
          const [note, len] = ts.tr.events[ts.i];
          if (note !== null) INST[ts.tr.inst](note, ts.t, len * spe, ts.tr.vol, song.out);
          ts.t += len * spe;
          ts.i = (ts.i + 1) % ts.tr.events.length;
        }
      }
    };
    tick();
    songTimer = setInterval(tick, 40);
  }

  function stopSong() {
    clearInterval(songTimer);
    if (song) {
      const out = song.out;
      out.gain.cancelScheduledValues(ctx.currentTime);
      out.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.3);
      setTimeout(() => out.disconnect(), 2000);
      song = null;
    }
    if (fileAudio) { fileAudio.pause(); fileAudio = null; }
  }

  function applyMusic() {
    if (!ready()) return;
    const mode = opts.music === false ? 'off' : wantMode;
    if (mode === playingMode) return;
    stopSong();
    playingMode = mode;
    if (mode === 'off') return;
    const file = mode === 'warm' ? opts.finaleMusicFile : opts.musicFile;
    if (file) {
      fileAudio = new Audio(file);
      fileAudio.loop = true;
      fileAudio.volume = Math.min(1, opts.musicVolume * 1.6);
      fileAudio.muted = muted;
      fileAudio.play().catch(() => { fileAudio = null; startSong(mode); });
    } else {
      startSong(mode);
    }
  }

  // 'sneaky' while collecting, 'warm' after the finale, 'off' during the flight.
  function music(mode) { wantMode = mode; applyMusic(); }

  // ---------------- voices: grunts for speech bubbles ----------------
  // A sawtooth "voice" through two formant filters, plus breath noise. Not words, just attitude.
  const VOICES = {
    hmph: { pulses: [[0, 0.34]], f0: [150, 100], formants: [[320, 5], [800, 6]], breathEnd: true, lowpass: 650, peak: 0.5 },
    huh:  { pulses: [[0, 0.3]], f0: [120, 165, 120], formants: [[650, 6], [1150, 8]], breathStart: true, peak: 0.45 },
    heh:  { pulses: [[0, 0.1], [0.15, 0.1], [0.3, 0.12]], f0: [190, 175], formants: [[560, 6], [1750, 9]], breathStart: true, peak: 0.4 },
    oof:  { pulses: [[0, 0.42]], f0: [175, 90], formants: [[420, 6], [800, 7]], breathStart: true, peak: 0.5 },
    hyah: { pulses: [[0, 0.16], [0.18, 0.36]], f0: [140, 230], formants: [[750, 6], [1300, 8]], breathStart: true, peak: 0.5 },
    meh:  { pulses: [[0, 0.55]], f0: [340, 300], vibrato: [8, 28], formants: [[620, 7], [1900, 10]], peak: 0.32 },
    grr:  { pulses: [[0, 0.5]], f0: [95, 85], tremolo: 32, formants: [[420, 5], [900, 6]], peak: 0.45 }
  };

  function voice(kind) {
    if (!ready()) return;
    const v = VOICES[kind] || VOICES.huh;
    const t0 = ctx.currentTime + 0.02;
    const pitch = rnd(0.9, 1.1);
    for (const [off, dur] of v.pulses) {
      const t = t0 + off;
      const o = ctx.createOscillator(); o.type = 'sawtooth';
      o.frequency.setValueAtTime(v.f0[0] * pitch, t);
      const step = dur / (v.f0.length - 1);
      v.f0.slice(1).forEach((f, i) => o.frequency.linearRampToValueAtTime(f * pitch, t + step * (i + 1)));
      if (v.vibrato) {
        const lfo = ctx.createOscillator(); lfo.frequency.value = v.vibrato[0];
        const lg = ctx.createGain(); lg.gain.value = v.vibrato[1];
        lfo.connect(lg); lg.connect(o.frequency); lfo.start(t); lfo.stop(t + dur + 0.05);
      }
      const sum = ctx.createGain(); sum.gain.value = 1;
      for (const [freq, q] of v.formants) {
        const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq * rnd(0.95, 1.05); f.Q.value = q;
        o.connect(f); f.connect(sum);
      }
      let tail = sum;
      if (v.lowpass) { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = v.lowpass; sum.connect(lp); tail = lp; }
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(v.peak * 3, t + 0.03);
      g.gain.setValueAtTime(v.peak * 3, t + dur * 0.6);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      if (v.tremolo) {
        const lfo = ctx.createOscillator(); lfo.frequency.value = v.tremolo;
        const lg = ctx.createGain(); lg.gain.value = 0.5;
        const trem = ctx.createGain(); trem.gain.value = 0.6;
        lfo.connect(lg); lg.connect(trem.gain); tail.connect(trem); tail = trem;
        lfo.start(t); lfo.stop(t + dur + 0.05);
      }
      tail.connect(g); g.connect(sfxBus);
      o.start(t); o.stop(t + dur + 0.05);
      if (v.breathStart) noise(t - 0.01, 0.08, sfxBus, { freq: 1600, q: 0.8, peak: 0.12 });
    }
    if (v.breathEnd) {
      const last = v.pulses[v.pulses.length - 1];
      noise(t0 + last[0] + last[1] - 0.04, 0.14, sfxBus, { freq: 1100, q: 0.7, peak: 0.16 });
    }
  }

  // ---------------- sound effects ----------------
  const SFX = {
    pop(t) { tone(t, 520, 0.08, sfxBus, { freqTo: 880, peak: 0.12 }); noise(t, 0.12, sfxBus, { freq: 3500, q: 1.5, peak: 0.08 }); },
    crumple(t) {
      for (let i = 0; i < 14; i++) noise(t + rnd(0, 0.38), rnd(0.015, 0.05), sfxBus, { freq: rnd(1800, 6500), q: rnd(1, 4), peak: rnd(0.12, 0.3) });
    },
    whoosh(t) { noise(t, 0.55, sfxBus, { freq: 350, freqTo: 2600, q: 1.4, peak: 0.22, attack: 0.2 }); },
    thump(t) {
      tone(t, 120, 0.22, sfxBus, { freqTo: 45, peak: 0.6 });
      noise(t, 0.1, sfxBus, { type: 'lowpass', freq: 500, peak: 0.25 });
    },
    clunk(t) {
      tone(t, 95, 0.2, sfxBus, { freqTo: 40, peak: 0.6 });
      tone(t, 1300, 0.04, sfxBus, { type: 'square', peak: 0.08 });
      tone(t + 0.12, 80, 0.12, sfxBus, { freqTo: 40, peak: 0.25 });
    },
    tie(t) {
      for (let i = 0; i < 3; i++) noise(t + i * 0.12, 0.1, sfxBus, { freq: rnd(700, 1100), q: 6, peak: 0.18 });
      tone(t + 0.36, 300, 0.12, sfxBus, { type: 'triangle', freqTo: 180, peak: 0.12 });
    },
    lurch(t) {
      SFX.thump(t);
      tone(t, 70, 0.35, sfxBus, { type: 'sawtooth', freqTo: 55, peak: 0.08 });
      noise(t + 0.05, 0.3, sfxBus, { type: 'lowpass', freq: 900, peak: 0.12 });
    },
    chime(t) {
      ['D5', 'F#5', 'A5', 'D6', 'F#6', 'A6'].forEach((s, i) => INST.celesta(n(s), t + i * 0.09, 1, 0.22, sfxBus));
      INST.bells(1, t + 0.5, 0.3, 0.12, sfxBus);
    }
  };

  function sfx(name) {
    if (!ready() || !SFX[name]) return;
    const now = ctx.currentTime;
    if (lastSfx[name] && now - lastSfx[name] < 0.05) return; // avoid pile-ups
    lastSfx[name] = now;
    SFX[name](now + 0.01);
  }

  // Sleigh bells for `seconds` (the flight, the return trip).
  function jingle(seconds) {
    if (!ready()) return;
    const t0 = ctx.currentTime + 0.01;
    for (let t = 0; t < seconds; t += rnd(0.11, 0.16)) INST.bells(1, t0 + t, 0.1, 0.2 * (1 - (t / seconds) * 0.6), sfxBus);
  }

  global.GrumpAudio = {
    configure, unlock, music, sfx, voice, jingle, toggleMute, setMuted,
    isMuted: () => muted, isUnlocked: () => unlocked
  };
})(window);
