/**
 * Zero-dependency Web Audio API SFX + Web Speech API voice announcer.
 * Produces energetic game-show countdown ticks, realistic camera shutter,
 * high-score fanfare, hit buzzers, and spoken "3, 2, 1, GO!" voiceovers.
 */

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.voiceEnabled = true;
    this.lang = 'en'; // 'en' or 'fa'
    this.voices = [];

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const loadVoices = () => {
        this.voices = window.speechSynthesis.getVoices() || [];
      };
      loadVoices();
      window.speechSynthesis.onvoiceschanged = loadVoices;
    }
  }

  unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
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

  setLang(lang) {
    this.lang = lang;
  }

  speak(text, { rate = 1.15, pitch = 1.12 } = {}) {
    if (this.muted || !this.voiceEnabled || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.rate = rate;
      utter.pitch = pitch;
      utter.volume = 0.95;

      const targetLang = this.lang === 'fa' ? 'fa' : 'en';
      const preferred =
        this.voices.find((v) => v.lang.toLowerCase().startsWith(targetLang) && /female|samantha|google|aria|zira|natural/i.test(v.name)) ||
        this.voices.find((v) => v.lang.toLowerCase().startsWith(targetLang));

      if (preferred) {
        utter.voice = preferred;
        utter.lang = preferred.lang;
      } else {
        utter.lang = targetLang === 'fa' ? 'fa-IR' : 'en-US';
      }
      window.speechSynthesis.speak(utter);
    } catch (_) {
      // Ignore speech synthesis errors on unsupported systems
    }
  }

  playTone(freq, duration, { type = 'triangle', gain = 0.25, slideTo = null, delay = 0 } = {}) {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) {
      osc.frequency.exponentialRampToValueAtTime(slideTo, now + duration);
    }
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(gain, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(g);
    g.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playNoiseBurst(duration, { gain = 0.3, filterFreq = 2200, filterType = 'bandpass', delay = 0 } = {}) {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime + delay;
    const sampleRate = this.ctx.sampleRate;
    const length = Math.max(1, Math.floor(sampleRate * duration));
    const buffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (length * 0.35));
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(filterFreq, now);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + duration);

    src.connect(filter);
    filter.connect(g);
    g.connect(this.ctx.destination);
    src.start(now);
  }

  playCountdown(num) {
    this.unlock();
    const freqs = { 3: 440, 2: 523.25, 1: 659.25 };
    const f = freqs[num] || 520;
    // Punchy pop + sub-bass
    this.playTone(f, 0.16, { type: 'triangle', gain: 0.28, slideTo: f * 1.06 });
    this.playTone(f * 0.5, 0.14, { type: 'sine', gain: 0.18 });

    const wordsEn = { 3: 'Three', 2: 'Two', 1: 'One' };
    const wordsFa = { 3: 'سه', 2: 'دو', 1: 'یک' };
    const word = this.lang === 'fa' ? wordsFa[num] : wordsEn[num];
    if (word) this.speak(word, { rate: 1.25, pitch: 1.15 });
  }

  playGo() {
    this.unlock();
    this.playTone(587.33, 0.12, { type: 'triangle', gain: 0.28, delay: 0 });
    this.playTone(880, 0.30, { type: 'triangle', gain: 0.32, delay: 0.08, slideTo: 932 });
    this.playTone(1174.66, 0.25, { type: 'sine', gain: 0.18, delay: 0.10 });
    this.speak(this.lang === 'fa' ? 'شروع!' : 'Go!', { rate: 1.25, pitch: 1.25 });
  }

  playShutter() {
    this.unlock();
    // Classic 2-click mechanical camera shutter + bright flash whoosh
    this.playNoiseBurst(0.045, { gain: 0.45, filterFreq: 3200, filterType: 'highpass', delay: 0 });
    this.playTone(1400, 0.03, { type: 'square', gain: 0.12, slideTo: 420, delay: 0 });
    this.playNoiseBurst(0.06, { gain: 0.35, filterFreq: 1900, filterType: 'bandpass', delay: 0.055 });
    this.playTone(900, 0.04, { type: 'triangle', gain: 0.14, slideTo: 280, delay: 0.055 });
  }

  playScoreReveal(bestScore, worstScore) {
    this.unlock();
    if (bestScore >= 95) {
      // Sparkling perfect chord!
      [523.25, 659.25, 783.99, 1046.5].forEach((f, idx) => {
        this.playTone(f, 0.28, { type: 'triangle', gain: 0.2, delay: idx * 0.055 });
      });
    } else if (bestScore >= 60) {
      // Nice chime
      this.playTone(523.25, 0.18, { type: 'triangle', gain: 0.2, delay: 0 });
      this.playTone(659.25, 0.24, { type: 'triangle', gain: 0.22, delay: 0.09 });
    } else {
      // Comical miss boing
      this.playTone(260, 0.22, { type: 'sawtooth', gain: 0.14, slideTo: 130, delay: 0 });
      this.playTone(185, 0.26, { type: 'triangle', gain: 0.18, slideTo: 110, delay: 0.12 });
    }

    if (worstScore === 0 && bestScore > 0) {
      // Funny little descending whistle for the player who got 0!
      this.playTone(320, 0.18, { type: 'sine', gain: 0.14, slideTo: 150, delay: 0.26 });
    }
  }

  playVictory() {
    this.unlock();
    const notes = [523.25, 659.25, 783.99, 659.25, 1046.5];
    const times = [0, 0.11, 0.22, 0.34, 0.45];
    notes.forEach((f, i) => {
      this.playTone(f, i === notes.length - 1 ? 0.55 : 0.16, {
        type: 'triangle',
        gain: 0.26,
        delay: times[i]
      });
    });
  }

  playClick() {
    this.unlock();
    this.playTone(680, 0.06, { type: 'sine', gain: 0.16, slideTo: 860 });
  }
}
