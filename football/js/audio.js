/**
 * Crisp Arcade Air-Hockey / Football Sound Engine (Web Audio API + Persian Voiceover).
 * Zero external audio files needed!
 */

export class FootballAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.voiceEnabled = true;
    this.voices = [];
    this.lastHitSfxTs = 0;

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const load = () => { this.voices = window.speechSynthesis.getVoices() || []; };
      load();
      window.speechSynthesis.onvoiceschanged = load;
    }
  }

  unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (muted && 'speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch (_) {}
    }
  }

  speakFa(text, { rate = 1.15, pitch = 1.1 } = {}) {
    if (this.muted || !this.voiceEnabled || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.rate = rate;
      u.pitch = pitch;
      u.volume = 0.9;
      const faVoice = this.voices.find((v) => v.lang.toLowerCase().startsWith('fa'));
      if (faVoice) {
        u.voice = faVoice;
        u.lang = faVoice.lang;
      } else {
        u.lang = 'fa-IR';
      }
      window.speechSynthesis.speak(u);
    } catch (_) {}
  }

  _tone(freq, dur, { type = 'triangle', gain = 0.24, slideTo = null, delay = 0 } = {}) {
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
    g.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  _noise(dur, { gain = 0.25, freq = 1800, type = 'bandpass', delay = 0 } = {}) {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime + delay;
    const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.3));
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, now);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.ctx.destination);
    src.start(now);
  }

  playPaddleHit(speed = 900) {
    const now = performance.now();
    if (now - this.lastHitSfxTs < 55) return;
    this.lastHitSfxTs = now;
    this.unlock();
    const intensity = Math.max(0.35, Math.min(1, speed / 1600));
    // Punchy air-hockey puck smack!
    this._tone(240 + intensity * 260, 0.09, { type: 'triangle', gain: 0.28 * intensity, slideTo: 110 });
    this._noise(0.045, { gain: 0.24 * intensity, freq: 1800 + intensity * 1400 });
  }

  playWallBounce(speed = 600) {
    const now = performance.now();
    if (now - this.lastHitSfxTs < 45) return;
    this.lastHitSfxTs = now;
    this.unlock();
    const intensity = Math.max(0.2, Math.min(0.85, speed / 1300));
    this._tone(420 + intensity * 140, 0.055, { type: 'sine', gain: 0.18 * intensity, slideTo: 240 });
  }

  playPostPing() {
    this.unlock();
    this._tone(1180, 0.22, { type: 'sine', gain: 0.24, slideTo: 980 });
    this._tone(1760, 0.14, { type: 'triangle', gain: 0.14 });
  }

  playGoal(isPlayer1) {
    this.unlock();
    // Stadium airhorn + cheerful chord!
    const root = isPlayer1 ? 523.25 : 440;
    [root, root * 1.25, root * 1.5, root * 2].forEach((f, i) => {
      this._tone(f, 0.28, { type: 'triangle', gain: 0.22, delay: i * 0.055 });
    });
    this._noise(0.32, { gain: 0.22, freq: 1100, type: 'bandpass', delay: 0.04 });
    this.speakFa('گل!', { rate: 1.1, pitch: 1.25 });
  }

  playCountdown(num) {
    this.unlock();
    const freqs = { 3: 440, 2: 523.25, 1: 659.25 };
    this._tone(freqs[num] || 520, 0.15, { type: 'triangle', gain: 0.25 });
    const words = { 3: 'سه', 2: 'دو', 1: 'یک' };
    if (words[num]) this.speakFa(words[num], { rate: 1.25, pitch: 1.15 });
  }

  playWhistleGo() {
    this.unlock();
    // Referee whistle trill!
    this._tone(2350, 0.14, { type: 'sine', gain: 0.20, slideTo: 2650, delay: 0 });
    this._tone(2550, 0.24, { type: 'sine', gain: 0.22, slideTo: 2400, delay: 0.12 });
    this.speakFa('شروع!', { rate: 1.2, pitch: 1.2 });
  }

  playVictory() {
    this.unlock();
    const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
    notes.forEach((f, i) => {
      this._tone(f, i === notes.length - 1 ? 0.55 : 0.15, { type: 'triangle', gain: 0.24, delay: i * 0.10 });
    });
  }

  playClick() {
    this.unlock();
    this._tone(680, 0.06, { type: 'sine', gain: 0.16, slideTo: 860 });
  }
}
