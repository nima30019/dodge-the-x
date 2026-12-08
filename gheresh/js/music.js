/**
 * Music, Rhythm & SFX Engine for «قِرِش بده! | GHERESH BEDE»
 *  - 3 built-in copyright-free procedural Iranian party grooves (Bandari 6/8, Shad 6/8, Neon Turbo 4/4)
 *    with exact beat maps and dynamic song energy curves.
 *  - Full Custom MP3/WAV/OGG local file loader with Offline BPM, Beat Map & Energy Curve Analyzer!
 *  - Real-time Web Audio AnalyserNode for beat-reactive AR equalizer waves.
 *  - Dedicated collectible, combo, overtake, and Persian voiceover SFX.
 */

import { GAME_CONFIG } from './config.js';

// Midi note to Hz helper
function m2f(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Fast Offline BPM + Energy Curve Analyzer for user-uploaded MP3/WAV songs!
 * Runs locally in browser in ~200-350ms, never uploads audio anywhere.
 */
function analyzeAudioBufferOffline(audioBuffer) {
  const sr = audioBuffer.sampleRate;
  const ch0 = audioBuffer.getChannelData(0);
  const duration = audioBuffer.duration;
  const frameLen = Math.floor(sr * 0.025); // 25ms frames (40 Hz)
  const numFrames = Math.floor(ch0.length / frameLen);

  const rms = new Float32Array(numFrames);
  let maxRms = 1e-5;
  for (let f = 0; f < numFrames; f++) {
    let sum = 0;
    const off = f * frameLen;
    // Stride 4 for blazing speed on 3-5 min songs
    for (let i = 0; i < frameLen; i += 4) {
      const s = ch0[off + i];
      sum += s * s;
    }
    const val = Math.sqrt(sum / (frameLen / 4));
    rms[f] = val;
    if (val > maxRms) maxRms = val;
  }

  // Normalize RMS + compute positive onset flux
  const onset = new Float32Array(numFrames);
  for (let f = 0; f < numFrames; f++) {
    rms[f] /= maxRms;
    onset[f] = f > 0 ? Math.max(0, rms[f] - rms[f - 1]) : 0;
  }

  // Smooth 1-second energy curve (0.2 .. 1.0)
  const secs = Math.max(1, Math.ceil(duration));
  const energyBySec = new Float32Array(secs);
  const framesPerSec = 40;
  for (let s = 0; s < secs; s++) {
    let sum = 0, cnt = 0;
    const start = s * framesPerSec;
    const end = Math.min(numFrames, start + framesPerSec);
    for (let f = start; f < end; f++) { sum += rms[f]; cnt++; }
    const avg = cnt > 0 ? sum / cnt : 0.5;
    energyBySec[s] = Math.max(0.25, Math.min(1.0, avg * 1.35));
  }

  // Autocorrelation on onset envelope across 95..160 BPM to detect tempo!
  const minLag = Math.floor((60 / 160) * framesPerSec); // ~15 frames
  const maxLag = Math.ceil((60 / 95) * framesPerSec);   // ~25 frames
  let bestLag = 19; // ~126 BPM default
  let bestScore = -1;
  const maxAnalyze = Math.min(numFrames, framesPerSec * 45);

  for (let lag = minLag; lag <= maxLag; lag++) {
    let score = 0;
    for (let i = lag; i < maxAnalyze; i++) {
      score += onset[i] * onset[i - lag];
    }
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }

  const bpm = Math.round((60 * framesPerSec) / bestLag);
  const beatPeriod = 60 / bpm;

  // Find best downbeat phase offset
  let bestPhase = 0;
  let bestPhaseScore = -1;
  for (let p = 0; p < bestLag; p++) {
    let sc = 0;
    for (let f = p; f < maxAnalyze; f += bestLag) sc += onset[f];
    if (sc > bestPhaseScore) {
      bestPhaseScore = sc;
      bestPhase = p;
    }
  }

  const phaseSec = bestPhase / framesPerSec;
  const beats = [];
  for (let t = phaseSec; t < duration; t += beatPeriod) {
    beats.push(t);
  }

  return { bpm, duration, beats, energyBySec };
}

export class MusicEngine {
  constructor() {
    this.ctx = null;
    this.musicGain = null;
    this.sfxGain = null;
    this.analyser = null;
    this.freqBins = new Uint8Array(32);

    this.musicVolume = 0.75;
    this.sfxVolume = 0.85;
    this.muted = false;
    this.voiceEnabled = true;
    this.voices = [];

    // Active song state
    this.selectedTrackId = GAME_CONFIG.tracks[0].id;
    this.customTrack = null; // { id:'custom', title, bpm, durationSec, buffer, beats, energyBySec }
    this.playing = false;
    this.songStartCtxTime = 0;
    this.songDuration = 65;
    this.currentBpm = 128;
    this.currentStyle = 'bandari';

    // Procedural sequencer state
    this.seqTimer = null;
    this.nextStepTime = 0;
    this.currentStep = 0;
    this.customSource = null;

    // Beat tracking for gameplay sync
    this.beatTimes = [];
    this.nextBeatIndex = 0;
    this.lastBeatTime = -1;
    this.beatPulse = 0; // decays 1 -> 0 visually on each beat!
    this.currentEnergy = 0.6;

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const load = () => { this.voices = window.speechSynthesis.getVoices() || []; };
      load();
      window.speechSynthesis.onvoiceschanged = load;
    }
  }

  unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this.musicGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 64;
      this.analyser.smoothingTimeConstant = 0.78;
      this.freqBins = new Uint8Array(this.analyser.frequencyBinCount);

      this.musicGain.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
      this.sfxGain.connect(this.ctx.destination);
      this._applyVolumes();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  _applyVolumes() {
    if (!this.musicGain || !this.sfxGain) return;
    this.musicGain.gain.value = this.muted ? 0 : this.musicVolume;
    this.sfxGain.gain.value = this.muted ? 0 : this.sfxVolume;
  }

  setMusicVolume(v) {
    this.musicVolume = Math.max(0, Math.min(1, v));
    this._applyVolumes();
  }

  setSfxVolume(v) {
    this.sfxVolume = Math.max(0, Math.min(1, v));
    this._applyVolumes();
  }

  setMuted(m) {
    this.muted = m;
    this._applyVolumes();
    if (m && 'speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch (_) {}
    }
  }

  selectTrack(trackId) {
    this.selectedTrackId = trackId;
  }

  getActiveTrackInfo() {
    if (this.selectedTrackId === 'custom' && this.customTrack) {
      return this.customTrack;
    }
    return GAME_CONFIG.tracks.find((t) => t.id === this.selectedTrackId) || GAME_CONFIG.tracks[0];
  }

  /**
   * Loads & offline-analyzes any local MP3 / WAV / OGG chosen by the user!
   */
  async loadCustomAudioFile(file) {
    this.unlock();
    const arr = await file.arrayBuffer();
    const audioBuffer = await this.ctx.decodeAudioData(arr);
    const analysis = analyzeAudioBufferOffline(audioBuffer);
    const cleanName = file.name.replace(/\.[^.]+$/, '');
    this.customTrack = {
      id: 'custom',
      title: `🎵 ${cleanName}`,
      subtitle: `آهنگ شخصی • ${analysis.bpm} BPM • تحلیل ریتم انجام شد ✓`,
      bpm: analysis.bpm,
      durationSec: Math.round(analysis.duration),
      style: 'custom',
      buffer: audioBuffer,
      beats: analysis.beats,
      energyBySec: analysis.energyBySec
    };
    this.selectedTrackId = 'custom';
    return this.customTrack;
  }

  /**
   * Starts music playback (built-in Bandari/Shad synth OR user's custom MP3) for roundDurationSec.
   */
  startTrack(roundDurationSec) {
    this.unlock();
    this.stopTrack();

    const track = this.getActiveTrackInfo();
    this.currentBpm = track.bpm || 128;
    this.currentStyle = track.style || 'bandari';
    this.songDuration = track.style === 'custom'
      ? Math.min(roundDurationSec || track.durationSec, track.durationSec)
      : (roundDurationSec || track.durationSec);

    this.playing = true;
    this.songStartCtxTime = this.ctx ? this.ctx.currentTime + 0.05 : performance.now() / 1000;
    this.nextBeatIndex = 0;
    this.lastBeatTime = -1;
    this.beatPulse = 0;

    if (track.style === 'custom' && track.buffer && this.ctx) {
      this.beatTimes = track.beats;
      const src = this.ctx.createBufferSource();
      src.buffer = track.buffer;
      src.connect(this.musicGain);
      src.start(this.songStartCtxTime);
      this.customSource = src;
    } else {
      // Build exact deterministic beat map for procedural groove
      const beatDur = 60 / this.currentBpm;
      this.beatTimes = [];
      for (let t = 0; t <= this.songDuration + 1; t += beatDur) {
        this.beatTimes.push(t);
      }
      if (this.ctx) {
        this.currentStep = 0;
        this.nextStepTime = this.songStartCtxTime;
        this.seqTimer = setInterval(() => this._scheduleProceduralSteps(), 25);
      }
    }
  }

  stopTrack() {
    this.playing = false;
    if (this.seqTimer) {
      clearInterval(this.seqTimer);
      this.seqTimer = null;
    }
    if (this.customSource) {
      try { this.customSource.stop(); } catch (_) {}
      this.customSource.disconnect();
      this.customSource = null;
    }
  }

  getElapsedSec() {
    if (!this.playing) return 0;
    if (this.ctx) return Math.max(0, this.ctx.currentTime - this.songStartCtxTime);
    return 0;
  }

  getEnergyAt(sec) {
    const track = this.getActiveTrackInfo();
    if (track.style === 'custom' && track.energyBySec) {
      const idx = Math.min(track.energyBySec.length - 1, Math.max(0, Math.floor(sec)));
      return track.energyBySec[idx];
    }
    // Dynamic structured party energy curve for built-in tracks (Intro -> Chorus -> Break -> Drop -> Finale!)
    const barDur = (60 / this.currentBpm) * (this.currentStyle === 'turbo' ? 4 : 3);
    const bar = Math.floor(sec / barDur);
    if (bar < 2) return 0.45;
    if (bar < 10) return 0.85;
    if (bar < 14) return 0.55;
    if (bar < 24) return 1.0;
    if (bar < 28) return 0.65;
    return 1.0;
  }

  /**
   * Called every animation frame: detects beat crossings, updates visual equalizer pulse & energy!
   * Returns { elapsed, remaining, energy, beatFired, beatIndex, distToBeatMs, eqBins }
   */
  tick(dt) {
    this.beatPulse = Math.max(0, this.beatPulse - dt * 4.2);

    if (this.analyser) {
      this.analyser.getByteFrequencyData(this.freqBins);
    }

    if (!this.playing) {
      return {
        elapsed: 0,
        remaining: this.songDuration,
        energy: 0.4,
        beatFired: false,
        beatIndex: 0,
        distToBeatMs: 999,
        eqBins: this.freqBins
      };
    }

    const elapsed = this.getElapsedSec();
    const remaining = Math.max(0, this.songDuration - elapsed);
    this.currentEnergy = this.getEnergyAt(elapsed);

    let beatFired = false;
    let beatIndex = this.nextBeatIndex;
    while (this.nextBeatIndex < this.beatTimes.length && elapsed >= this.beatTimes[this.nextBeatIndex]) {
      beatFired = true;
      beatIndex = this.nextBeatIndex;
      this.lastBeatTime = this.beatTimes[this.nextBeatIndex];
      this.beatPulse = 1.0;
      this.nextBeatIndex++;
    }

    // Distance to nearest beat (past or upcoming) for On-Beat Rhythm Bonus!
    const distPrev = this.lastBeatTime >= 0 ? Math.abs(elapsed - this.lastBeatTime) : 9;
    const distNext = this.nextBeatIndex < this.beatTimes.length
      ? Math.abs(this.beatTimes[this.nextBeatIndex] - elapsed)
      : 9;
    const distToBeatMs = Math.min(distPrev, distNext) * 1000;

    return {
      elapsed,
      remaining,
      energy: this.currentEnergy,
      beatFired,
      beatIndex,
      distToBeatMs,
      eqBins: this.freqBins
    };
  }

  // =====================================================================
  // PROCEDURAL IRANIAN BANDARI / SHAD PARTY SEQUENCER
  // =====================================================================
  _scheduleProceduralSteps() {
    if (!this.playing || !this.ctx) return;
    const lookAhead = 0.12;
    const stepDur = (60 / this.currentBpm) / 2; // 8th-note steps

    while (this.nextStepTime < this.ctx.currentTime + lookAhead) {
      const elapsed = Math.max(0, this.nextStepTime - this.songStartCtxTime);
      if (elapsed > this.songDuration) {
        this.stopTrack();
        return;
      }
      const energy = this.getEnergyAt(elapsed);
      this._triggerStep(this.currentStep, this.nextStepTime, stepDur, energy);
      this.nextStepTime += stepDur;
      this.currentStep++;
    }
  }

  _triggerStep(step, t, stepDur, energy) {
    if (this.currentStyle === 'bandari') {
      // Authentic 6/8 Southern Iranian Bandari groove (6 eighth-notes per bar!)
      const s6 = step % 6;
      const bar = Math.floor(step / 6);

      // Tombak / Dammam Dum-tak-tak-Dum-_-tak!
      if (s6 === 0 || s6 === 3) {
        this._drumKick(t, s6 === 0 ? 115 : 98, s6 === 0 ? 0.55 : 0.42);
      }
      if (s6 === 1 || s6 === 2 || s6 === 5) {
        this._drumRim(t, s6 === 5 ? 0.24 : 0.14);
      }
      // Party handclaps on energetic sections!
      if (energy >= 0.6 && (s6 === 3 || (energy > 0.9 && s6 === 5))) {
        this._clap(t, energy > 0.9 ? 0.28 : 0.20);
      }
      // Bouncy Bandari bassline (D Hijaz: D, Eb, F#, G, A, Bb)
      const bassRoot = [50, 50, 51, 50, 48, 48, 50, 50][bar % 8];
      if (s6 === 0 || s6 === 3 || (s6 === 5 && energy > 0.7)) {
        const note = s6 === 3 ? bassRoot + 7 : bassRoot;
        this._synthBass(t, m2f(note - 12), stepDur * 1.4, 0.26);
      }
      // Catchy Ney-Anban / Brass Bandari Melody!
      if (energy >= 0.75) {
        const phraseA = [62, 66, 67, 69, 67, 66, 63, 62, 63, 66, 62, 0];
        const phraseB = [69, 70, 69, 67, 66, 63, 66, 67, 66, 63, 62, 0];
        const phrase = Math.floor(bar / 2) % 2 === 0 ? phraseA : phraseB;
        const mNote = phrase[step % 12];
        if (mNote > 0) {
          const oct = energy >= 0.98 ? 12 : 0;
          this._synthLead(t, m2f(mNote + oct), stepDur * 0.88, 0.15, 'sawtooth');
        }
      }
    } else if (this.currentStyle === 'shad') {
      // Cheerful 6/8 Persian Shad Pop!
      const s6 = step % 6;
      const bar = Math.floor(step / 6);
      if (s6 === 0 || s6 === 3) this._drumKick(t, 108, 0.50);
      if (s6 === 2 || s6 === 5) this._drumRim(t, 0.18);
      if (s6 === 3 && energy >= 0.55) this._clap(t, 0.26);

      const chords = [52, 55, 57, 59]; // Em - G - Am - B
      const root = chords[bar % 4];
      if (s6 === 0 || s6 === 3) {
        this._synthBass(t, m2f(root - 12), stepDur * 1.6, 0.24);
      }
      if (energy >= 0.7) {
        const arp = [root + 12, root + 15, root + 19, root + 24, root + 19, root + 15];
        this._synthLead(t, m2f(arp[s6]), stepDur * 0.8, 0.13, 'triangle');
      }
    } else {
      // 4/4 High-Energy Neon Turbo Dance!
      const s8 = step % 8;
      const bar = Math.floor(step / 8);
      if (s8 % 2 === 0) this._drumKick(t, 125, 0.56);
      if (s8 === 2 || s8 === 6) this._clap(t, 0.30);
      if (s8 % 2 === 1) this._drumRim(t, 0.15);

      const roots = [48, 53, 55, 51]; // C - F - G - Eb
      const root = roots[bar % 4];
      this._synthBass(t, m2f(s8 % 2 === 0 ? root - 12 : root), stepDur * 0.75, 0.24);
      if (energy >= 0.7) {
        const mel = [root + 12, 0, root + 15, root + 19, root + 24, 0, root + 19, root + 15];
        if (mel[s8] > 0) this._synthLead(t, m2f(mel[s8]), stepDur * 0.85, 0.14, 'square');
      }
    }
  }

  _drumKick(t, startFreq, vol) {
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startFreq, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.11);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
    osc.connect(g);
    g.connect(this.musicGain);
    osc.start(t);
    osc.stop(t + 0.15);
  }

  _drumRim(t, vol) {
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(760, t);
    osc.frequency.exponentialRampToValueAtTime(320, t + 0.04);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
    osc.connect(g);
    g.connect(this.musicGain);
    osc.start(t);
    osc.stop(t + 0.05);
  }

  _clap(t, vol) {
    const len = Math.floor(this.ctx.sampleRate * 0.075);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.28));
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const f = this.ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(1650, t);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.075);
    src.connect(f);
    f.connect(g);
    g.connect(this.musicGain);
    src.start(t);
  }

  _synthBass(t, freq, dur, vol) {
    const osc = this.ctx.createOscillator();
    const f = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, t);
    f.type = 'lowpass';
    f.frequency.setValueAtTime(420, t);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(f);
    f.connect(g);
    g.connect(this.musicGain);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  _synthLead(t, freq, dur, vol, type) {
    const osc = this.ctx.createOscillator();
    const f = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    f.type = 'lowpass';
    f.frequency.setValueAtTime(2200, t);
    g.gain.setValueAtTime(0.001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(f);
    f.connect(g);
    g.connect(this.musicGain);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  // =====================================================================
  // COLLECTIBLE, COMBO, OVERTAKE & VOICEOVER SFX
  // =====================================================================
  _sfxTone(freq, dur, { type = 'triangle', gain = 0.25, slideTo = null, delay = 0 } = {}) {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, now + dur);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(gain, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  speakFa(text, { rate = 1.15, pitch = 1.15 } = {}) {
    if (this.muted || !this.voiceEnabled || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.rate = rate;
      u.pitch = pitch;
      u.volume = 0.9;
      const fa = this.voices.find((v) => v.lang.toLowerCase().startsWith('fa'));
      if (fa) { u.voice = fa; u.lang = fa.lang; }
      else u.lang = 'fa-IR';
      window.speechSynthesis.speak(u);
    } catch (_) {}
  }

  playCollect(itemType, comboStreak = 1) {
    this.unlock();
    const pitchBoost = Math.min(1.45, 1 + (comboStreak - 1) * 0.045);
    if (itemType === 'coin') {
      this._sfxTone(880 * pitchBoost, 0.09, { type: 'sine', gain: 0.24 });
      this._sfxTone(1320 * pitchBoost, 0.14, { type: 'triangle', gain: 0.20, delay: 0.04 });
    } else if (itemType === 'diamond') {
      this._sfxTone(784 * pitchBoost, 0.10, { type: 'triangle', gain: 0.22 });
      this._sfxTone(1046 * pitchBoost, 0.12, { type: 'triangle', gain: 0.22, delay: 0.045 });
      this._sfxTone(1568 * pitchBoost, 0.18, { type: 'sine', gain: 0.20, delay: 0.09 });
    } else if (itemType === 'crystal' || itemType === 'star') {
      [587, 880, 1175, 1760].forEach((f, idx) => {
        this._sfxTone(f * pitchBoost, 0.20, { type: 'triangle', gain: 0.20, delay: idx * 0.04 });
      });
    } else if (itemType === 'multiplier') {
      this._sfxTone(440, 0.28, { type: 'sawtooth', gain: 0.16, slideTo: 1320 });
      this._sfxTone(880, 0.24, { type: 'triangle', gain: 0.22, delay: 0.08, slideTo: 1760 });
    }
  }

  playOvertake() {
    this.unlock();
    this._sfxTone(523.25, 0.10, { type: 'triangle', gain: 0.24 });
    this._sfxTone(783.99, 0.12, { type: 'triangle', gain: 0.24, delay: 0.07 });
    this._sfxTone(1046.5, 0.22, { type: 'triangle', gain: 0.26, delay: 0.14 });
  }

  playCountdown(num) {
    this.unlock();
    const freqs = { 3: 440, 2: 523.25, 1: 659.25 };
    this._sfxTone(freqs[num] || 520, 0.15, { type: 'triangle', gain: 0.26 });
    const w = { 3: 'سه', 2: 'دو', 1: 'یک' };
    if (w[num]) this.speakFa(w[num], { rate: 1.25, pitch: 1.15 });
  }

  playGo() {
    this.unlock();
    this._sfxTone(587.33, 0.12, { type: 'triangle', gain: 0.26 });
    this._sfxTone(880, 0.26, { type: 'triangle', gain: 0.30, delay: 0.08 });
    this._sfxTone(1174.66, 0.28, { type: 'sine', gain: 0.20, delay: 0.12 });
    this.speakFa('قرش بده!', { rate: 1.15, pitch: 1.2 });
  }

  playVictory() {
    this.unlock();
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98];
    notes.forEach((f, i) => {
      this._sfxTone(f, i === notes.length - 1 ? 0.6 : 0.15, { type: 'triangle', gain: 0.24, delay: i * 0.095 });
    });
  }

  playClick() {
    this.unlock();
    this._sfxTone(700, 0.055, { type: 'sine', gain: 0.16, slideTo: 900 });
  }
}
