/**
 * Main Game Controller for فوتبال هوایی! (Football / Puck Duel)
 * 100% Persian UI & Voice • Single-Player vs 3-Level Smart Bot & 2-Player Local Versus
 * States: LOADING -> LOBBY -> INTRO -> PLAYING -> GOAL_PAUSE -> VICTORY
 */

import { FootballVision } from './vision.js';
import { FastMotionTracker } from './fast-tracker.js';
import { FootballPhysics, WORLD_W, WORLD_H } from './physics.js';
import { FootballRenderer } from './renderer.js';
import { FootballAudio } from './audio.js';

const FA_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
function toFa(n) {
  return String(n).replace(/\d/g, (d) => FA_DIGITS[Number(d)]);
}

function formatClockFa(sec) {
  const s = Math.max(0, Math.ceil(sec));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return toFa(`${mm}:${ss}`);
}

class FootballDuelApp {
  constructor() {
    this.video = document.getElementById('webcam');
    this.arenaCanvas = document.getElementById('arena-canvas');
    this.canvas = document.getElementById('game-canvas');
    this.vision = new FootballVision();
    this.fastTracker = new FastMotionTracker();
    this.physics = new FootballPhysics();
    this.renderer = new FootballRenderer(this.canvas, this.arenaCanvas);
    this.audio = new FootballAudio();

    // Sharp 480x270 offscreen canvas for MediaPipe PoseLandmarker Stage-2 ROI wrist/knuckle crop (still <0.3ms copy!)
    this.visionCanvas = document.createElement('canvas');
    this.visionCanvas.width = 480;
    this.visionCanvas.height = 270;
    this.visionCtx = this.visionCanvas.getContext('2d');
    this.lastVideoTime = -1;

    // Settings
    const params = new URLSearchParams(window.location.search);
    this.mode = 'bot'; // 'bot' | '2p'
    this.botDifficulty = 'normal'; // 'easy' | 'normal' | 'pro'
    this.ruleType = 'time'; // 'time' | 'goals'
    this.ruleLimit = 60; // seconds or goals
    this.ballStyle = 'football'; // 'football' | 'puck'
    this.mirrorCamera = true;
    // DEFAULT: High-precision 48 FPS GPU MediaPipe PoseLandmarker (cached in Browser Cache API!)
    // Optional 0KB Fast Motion mode available in Settings (?fast=1)
    this.useAiMode = params.get('fast') !== '1';
    this.demoMode = params.get('demo') === '1';
    this.initVisionInDemo = params.get('initvision') === '1';
    this.cameraStream = null;
    this.selectedDeviceId = '';

    // Runtime state
    this.phase = 'LOADING'; // LOADING | LOBBY | INTRO | PLAYING | GOAL_PAUSE | VICTORY
    this.scores = [0, 0];
    this.timeLeft = 60;
    this.phaseElapsed = 0;
    this.lastSpokenStep = -1;
    this.lastFinalSecSpoken = -1;
    this.lastGoalScorer = -1;
    this.lastVisionTs = 0;
    this.lastLoopTs = 0;
    this.cameraReady = false;

    this._bindDOM();
  }

  _bindDOM() {
    this.el = {
      hud: document.getElementById('game-hud'),
      exitBtn: document.getElementById('exit-gesture-btn'),
      exitRing: document.getElementById('exit-ring-progress'),
      p1Badge: document.getElementById('p1-score-badge'),
      p2Badge: document.getElementById('p2-score-badge'),
      p1Tag: document.getElementById('p1-tag'),
      p2Tag: document.getElementById('p2-tag'),
      p1Val: document.getElementById('p1-score-val'),
      p2Val: document.getElementById('p2-score-val'),
      timerPill: document.getElementById('timer-pill'),
      loadingOverlay: document.getElementById('loading-overlay'),
      loadingStatus: document.getElementById('loading-status'),
      errOverlay: document.getElementById('camera-error-overlay'),
      lobbyOverlay: document.getElementById('lobby-overlay'),
      groupDiff: document.getElementById('group-difficulty'),
      dotP1: document.getElementById('dot-p1'),
      dotP2: document.getElementById('dot-p2'),
      detectText: document.getElementById('cv-detect-text'),
      settingsModal: document.getElementById('settings-modal'),
      selectCamera: document.getElementById('select-camera'),
      chkMirror: document.getElementById('chk-mirror'),
      chkVoice: document.getElementById('chk-voice'),
      chkAi: document.getElementById('chk-ai'),
      chkDemo: document.getElementById('chk-demo'),
      exitLabelText: document.getElementById('exit-label-text'),
      loadBarWrap: document.getElementById('load-bar-wrap'),
      loadHint: document.getElementById('load-hint'),
      engineMeta: document.getElementById('engine-meta'),
      btnMuteHud: document.getElementById('btn-mute-hud'),
      victoryBar: document.getElementById('victory-bar'),
      victoryTitle: document.getElementById('victory-title'),
      vP1Name: document.getElementById('v-p1-name'),
      vP2Name: document.getElementById('v-p2-name'),
      vP1Num: document.getElementById('v-p1-num'),
      vP2Num: document.getElementById('v-p2-num')
    };

    // Segmented selectors
    this._bindSeg('seg-mode', (val) => {
      this.mode = val;
      this.vision.setMode(val);
      this.el.groupDiff.style.opacity = val === 'bot' ? '1' : '0.35';
      this.el.groupDiff.style.pointerEvents = val === 'bot' ? 'auto' : 'none';
      this.el.dotP2.classList.toggle('hidden', val === 'bot');
      this.audio.playClick();
    });

    this._bindSeg('seg-diff', (val) => {
      this.botDifficulty = val;
      this.physics.setBotDifficulty(val);
      this.audio.playClick();
    });

    this._bindSeg('seg-rule', (val) => {
      const [type, limit] = val.split(':');
      this.ruleType = type;
      this.ruleLimit = Number(limit);
      this.audio.playClick();
    });

    this._bindSeg('seg-ball', (val) => {
      this.ballStyle = val;
      this.renderer.setBallStyle(val);
      this.audio.playClick();
    });

    // Initial dot visibility for default bot mode
    this.el.dotP2.classList.add('hidden');

    document.getElementById('btn-play').addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.startMatch();
    });

    document.getElementById('btn-settings').addEventListener('click', () => {
      this.audio.playClick();
      this.el.settingsModal.classList.remove('hidden');
    });

    document.getElementById('btn-close-settings').addEventListener('click', () => {
      this.audio.playClick();
      this.el.settingsModal.classList.add('hidden');
    });

    this.el.exitBtn.addEventListener('click', () => {
      this.audio.playClick();
      this.showLobby();
    });

    this.el.btnMuteHud.addEventListener('click', () => {
      const next = !this.audio.muted;
      this.audio.setMuted(next);
      this.el.btnMuteHud.textContent = next ? '🔇' : '🔊';
    });

    const toggleFs = () => {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      } else {
        document.exitFullscreen?.().catch(() => {});
      }
    };
    document.getElementById('btn-fs-hud').addEventListener('click', toggleFs);
    document.getElementById('btn-fs-lobby').addEventListener('click', toggleFs);

    document.getElementById('btn-retry-cam').addEventListener('click', async () => {
      this.el.errOverlay.classList.add('hidden');
      this.el.loadingOverlay.classList.remove('hidden');
      await this._startCameraFlow();
    });

    document.getElementById('btn-start-demo').addEventListener('click', () => {
      this.audio.unlock();
      this.enableDemoMode(true);
    });

    document.getElementById('btn-play-again').addEventListener('click', () => {
      this.audio.playClick();
      this.startMatch();
    });

    document.getElementById('btn-back-lobby').addEventListener('click', () => {
      this.audio.playClick();
      this.showLobby();
    });

    // Settings toggles
    this.el.chkMirror.addEventListener('change', (e) => {
      this.mirrorCamera = e.target.checked;
      this.video.classList.toggle('mirrored', this.mirrorCamera);
    });
    this.el.chkVoice.addEventListener('change', (e) => { this.audio.voiceEnabled = e.target.checked; });
    this.el.chkAi.checked = this.useAiMode;
    this.el.chkAi.addEventListener('change', async (e) => {
      this.useAiMode = e.target.checked;
      this.el.exitLabelText.textContent = this.useAiMode ? 'دست‌ها روی سر برای خروج' : 'خروج به منو';
      if (this.useAiMode && !this.demoMode && !this.vision.ready) {
        this.el.settingsModal.classList.add('hidden');
        this.el.loadingOverlay.classList.remove('hidden');
        this.el.loadBarWrap.classList.remove('hidden');
        this.el.loadHint.classList.remove('hidden');
        const fillEl = document.getElementById('load-bar-fill');
        try {
          await this.vision.init((m, pct) => {
            if (m) this.el.loadingStatus.textContent = m;
            if (fillEl && typeof pct === 'number') fillEl.style.width = `${pct}%`;
          });
          const msTxt = this.vision.lastInferenceMs ? ` • ${this.vision.lastInferenceMs}ms` : '';
          this.el.engineMeta.textContent = `MediaPipe ${this.vision.delegate} (${this.vision.modelName}${msTxt})`;
        } catch (err) {
          console.warn('AI init failed, reverting to Fast CV:', err);
          this.useAiMode = false;
          this.el.chkAi.checked = false;
        }
        this.showLobby();
      } else if (!this.useAiMode && !this.demoMode) {
        this.fastTracker.reset();
        this.el.engineMeta.textContent = 'Fast 60FPS Motion Tracker (0 KB • Instant)';
      }
    });
    this.el.chkDemo.addEventListener('change', async (e) => {
      if (e.target.checked) {
        this.enableDemoMode(true);
      } else {
        this.demoMode = false;
        this.visionCanvas.width = 480;
        this.visionCanvas.height = 270;
        this.video.classList.remove('hidden');
        this.arenaCanvas.classList.remove('hidden');
        this.vision.setDemoMode(false);
        this.el.settingsModal.classList.add('hidden');
        this.el.loadingOverlay.classList.remove('hidden');
        await this._startCameraFlow();
      }
    });
    this.el.selectCamera.addEventListener('change', async (e) => {
      this.selectedDeviceId = e.target.value;
      if (!this.demoMode) await this._initWebcam(this.selectedDeviceId);
    });

    // Mouse / Touch support in Demo Mode so anyone can test without a camera!
    const updatePointer = (clientX, clientY) => {
      if (!this.demoMode) return;
      const rect = this.canvas.getBoundingClientRect();
      const nx = (clientX - rect.left) / rect.width;
      const ny = (clientY - rect.top) / rect.height;
      this.vision.setPointerTarget(nx, ny);
    };
    this.canvas.addEventListener('pointermove', (e) => updatePointer(e.clientX, e.clientY));
    this.canvas.addEventListener('pointerleave', () => this.vision.setPointerTarget(null, null));

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!this.el.settingsModal.classList.contains('hidden')) {
          this.el.settingsModal.classList.add('hidden');
        } else if (this.phase !== 'LOBBY' && this.phase !== 'LOADING') {
          this.showLobby();
        }
      } else if (e.key === ' ' && this.phase === 'LOBBY') {
        e.preventDefault();
        this.audio.unlock();
        this.startMatch();
      } else if (e.key.toLowerCase() === 'f') {
        toggleFs();
      } else if (e.key.toLowerCase() === 'm') {
        this.el.btnMuteHud.click();
      }
    });
  }

  _bindSeg(id, onChange) {
    const grp = document.getElementById(id);
    if (!grp) return;
    grp.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        grp.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        onChange(btn.dataset.val);
      });
    });
  }

  async boot() {
    if (this.demoMode) {
      this.enableDemoMode(false);
      if (this.initVisionInDemo) this._verifyWorker();
    } else {
      await this._startCameraFlow();
    }

    this.lastLoopTs = performance.now();
    requestAnimationFrame((ts) => this._loop(ts));
  }

  async _startCameraFlow() {
    try {
      this.el.loadingStatus.textContent = 'در حال روشن کردن دوربین...';
      await this._initWebcam(this.selectedDeviceId);
      await this._populateCameras();

      if (this.useAiMode) {
        this.el.loadBarWrap.classList.remove('hidden');
        this.el.loadHint.classList.remove('hidden');
        this.el.loadingStatus.textContent = 'در حال راه‌اندازی ردیاب هوش مصنوعی...';
        const fillEl = document.getElementById('load-bar-fill');
        await this.vision.init((m, pct) => {
          if (m) this.el.loadingStatus.textContent = m;
          if (fillEl && typeof pct === 'number') fillEl.style.width = `${pct}%`;
        });
        const msTxt = this.vision.lastInferenceMs ? ` • ${this.vision.lastInferenceMs}ms` : '';
        this.el.engineMeta.textContent = `MediaPipe ${this.vision.delegate} (${this.vision.modelName}${msTxt})`;
        this.el.exitLabelText.textContent = 'دست‌ها روی سر برای خروج';
      } else {
        // ZERO-DOWNLOAD, INSTANT 0-SECOND STARTUP! (<0.4ms 60 FPS Motion Tracker!)
        this.fastTracker.reset();
        this.el.engineMeta.textContent = 'Fast 60FPS Motion Tracker (0 KB • Instant)';
        this.el.exitLabelText.textContent = 'خروج به منو';
      }
      this.cameraReady = true;
      this.showLobby();
    } catch (err) {
      console.warn('Camera / Vision init failed:', err);
      this.el.loadingOverlay.classList.add('hidden');
      this.el.errOverlay.classList.remove('hidden');
    }
  }

  async _verifyWorker() {
    try {
      this.el.engineMeta.textContent = 'Verifying Football Pose Worker...';
      await this.vision.init();
      const msTxt = this.vision.lastInferenceMs ? ` • ${this.vision.lastInferenceMs}ms` : '';
      this.el.engineMeta.textContent = `MediaPipe ${this.vision.delegate} (${this.vision.modelName}${msTxt}) • Verified OK`;
    } catch (err) {
      this.el.engineMeta.textContent = `Worker Verify Error: ${err?.message || err}`;
    }
  }

  async _initWebcam(deviceId) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('getUserMedia not supported');
    }
    if (this.cameraStream) {
      this.cameraStream.getTracks().forEach((t) => t.stop());
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        width: { ideal: 960 },
        height: { ideal: 540 },
        frameRate: { ideal: 60, min: 30 },
        facingMode: deviceId ? undefined : 'user',
        deviceId: deviceId ? { exact: deviceId } : undefined
      },
      audio: false
    });
    this.video.classList.remove('hidden');
    this.video.classList.toggle('mirrored', this.mirrorCamera);
    this.arenaCanvas.classList.remove('hidden');
    this.cameraStream = stream;
    this.video.srcObject = stream;
    await new Promise((resolve) => {
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        this.video.play().then(resolve).catch(resolve);
      };
      if (this.video.readyState >= 2) done();
      else {
        this.video.onloadeddata = done;
        setTimeout(done, 2500);
      }
    });
  }

  async _populateCameras() {
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      const cams = devs.filter((d) => d.kind === 'videoinput');
      this.el.selectCamera.innerHTML = '';
      if (cams.length === 0) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = 'دوربینی یافت نشد';
        this.el.selectCamera.appendChild(opt);
        return;
      }
      cams.forEach((c, idx) => {
        const opt = document.createElement('option');
        opt.value = c.deviceId;
        opt.textContent = c.label || `دوربین ${toFa(idx + 1)}`;
        if (c.deviceId === this.selectedDeviceId) opt.selected = true;
        this.el.selectCamera.appendChild(opt);
      });
    } catch (_) {}
  }

  enableDemoMode(fromBtn) {
    this.demoMode = true;
    this.cameraReady = true;
    this.visionCanvas.width = 640;
    this.visionCanvas.height = 360;
    this.video.classList.add('hidden');
    this.arenaCanvas.classList.add('hidden');
    this.el.chkDemo.checked = true;
    this.vision.setDemoMode(true);
    this.el.selectCamera.innerHTML = '';
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'شبیه‌ساز دمو (کنترل با موس یا خودکار)';
    this.el.selectCamera.appendChild(opt);
    this.el.engineMeta.textContent = 'Demo Simulator Mode • 240Hz Physics Engine';
    this.el.errOverlay.classList.add('hidden');
    this.el.loadingOverlay.classList.add('hidden');
    this.showLobby();
    if (fromBtn) this.audio.playClick();
  }

  showLobby() {
    this.phase = 'LOBBY';
    this.physics.freezePuck();
    this.physics.resetPositions();
    this.vision.resetTracking();
    this.renderer.clearEffects();
    this.el.loadingOverlay.classList.add('hidden');
    this.el.errOverlay.classList.add('hidden');
    this.el.victoryBar.classList.add('hidden');
    this.el.hud.classList.add('hidden');
    this.el.lobbyOverlay.classList.remove('hidden');
  }

  startMatch() {
    this.scores = [0, 0];
    this.timeLeft = this.ruleType === 'time' ? this.ruleLimit : 0;
    this.lastGoalScorer = -1;
    this.lastFinalSecSpoken = -1;

    this.physics.setBotDifficulty(this.botDifficulty);
    this.physics.resetPositions();
    this.physics.freezePuck();
    this.renderer.clearEffects();
    this.renderer.setBallStyle(this.ballStyle);
    this.vision.setMode(this.mode);
    this.vision.resetExitGesture();

    // Update Persian score labels
    const diffNames = { easy: 'بات آسان', normal: 'بات متوسط', pro: 'بات حرفه‌ای' };
    this.el.p1Tag.textContent = this.mode === 'bot' ? 'شما' : 'قرمز';
    this.el.p2Tag.textContent = this.mode === 'bot' ? diffNames[this.botDifficulty] : 'آبی';
    this.el.p1Val.textContent = toFa(0);
    this.el.p2Val.textContent = toFa(0);

    this.el.timerPill.classList.remove('urgent');
    this.el.timerPill.textContent = this.ruleType === 'time'
      ? formatClockFa(this.timeLeft)
      : `تا ${toFa(this.ruleLimit)} گل`;

    this.el.lobbyOverlay.classList.add('hidden');
    this.el.victoryBar.classList.add('hidden');
    this.el.settingsModal.classList.add('hidden');
    this.el.hud.classList.remove('hidden');

    this.phase = 'INTRO';
    this.phaseElapsed = 0;
    this.lastSpokenStep = -1;
  }

  _onGoal(scorerSlot, gx, gy) {
    this.scores[scorerSlot]++;
    this.lastGoalScorer = scorerSlot;

    const badge = scorerSlot === 0 ? this.el.p1Badge : this.el.p2Badge;
    const valEl = scorerSlot === 0 ? this.el.p1Val : this.el.p2Val;
    valEl.textContent = toFa(this.scores[scorerSlot]);
    badge.classList.remove('bump');
    void badge.offsetWidth;
    badge.classList.add('bump');
    setTimeout(() => badge.classList.remove('bump'), 300);

    this.audio.playGoal(scorerSlot === 0);
    this.renderer.triggerGoalExplosion(gx, gy, scorerSlot);

    // Check Goal-Limit victory!
    if (this.ruleType === 'goals' && this.scores[scorerSlot] >= this.ruleLimit) {
      this._finishMatch();
      return;
    }

    this.phase = 'GOAL_PAUSE';
    this.phaseElapsed = 0;
  }

  _finishMatch() {
    this.phase = 'VICTORY';
    this.phaseElapsed = 0;
    this.physics.freezePuck();
    this.el.timerPill.classList.remove('urgent');

    const p1Name = this.mode === 'bot' ? 'شما' : 'بازیکن قرمز';
    const p2Name = this.mode === 'bot' ? 'بات' : 'بازیکن آبی';

    let headline = 'مساوی شد! 🤝';
    if (this.scores[0] > this.scores[1]) {
      headline = this.mode === 'bot' ? 'شما برنده شدید! 🏆' : 'بازیکن قرمز برنده شد! 🏆';
    } else if (this.scores[1] > this.scores[0]) {
      headline = this.mode === 'bot' ? 'بات برنده شد! 🤖' : 'بازیکن آبی برنده شد! 🏆';
    }

    this.el.victoryTitle.textContent = headline;
    this.el.vP1Name.textContent = p1Name;
    this.el.vP2Name.textContent = p2Name;
    this.el.vP1Num.textContent = toFa(this.scores[0]);
    this.el.vP2Num.textContent = toFa(this.scores[1]);
    this.el.victoryBar.classList.remove('hidden');

    this.audio.playVictory();
    this.renderer.spawnConfetti(WORLD_W * 0.3, WORLD_H * 0.35, 65);
    this.renderer.spawnConfetti(WORLD_W * 0.7, WORLD_H * 0.35, 65);
  }

  _drawToVisionCanvas() {
    const sw = this.video.videoWidth;
    const sh = this.video.videoHeight;
    if (!sw || !sh) return;
    const W = this.visionCanvas.width;
    const H = this.visionCanvas.height;

    const targetAspect = W / H;
    const srcAspect = sw / sh;
    let sx = 0, sy = 0, cropW = sw, cropH = sh;
    if (srcAspect > targetAspect) {
      cropW = sh * targetAspect;
      sx = (sw - cropW) / 2;
    } else {
      cropH = sw / targetAspect;
      sy = (sh - cropH) / 2;
    }

    const ctx = this.visionCtx;
    ctx.save();
    if (this.mirrorCamera) {
      ctx.translate(W, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(this.video, sx, sy, cropW, cropH, 0, 0, W, H);
    ctx.restore();
  }

  _loop(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastLoopTs) / 1000));
    this.lastLoopTs = now;

    // 1. Update background Web Worker hand & head tracker (0ms main-thread freeze!)
    const inMatch = this.phase === 'INTRO' || this.phase === 'PLAYING' || this.phase === 'GOAL_PAUSE';
    const puckNorm = this.physics.puck.active
      ? { x: this.physics.puck.x / WORLD_W, y: this.physics.puck.y / WORLD_H }
      : null;

    if (this.cameraReady) {
      if (this.demoMode) {
        this.vision.update(this.visionCanvas, now, {
          allowExitGesture: inMatch,
          puckPos: puckNorm,
          dt
        });
      } else if (!this.useAiMode) {
        // ULTRA-FAST 0KB 60FPS CLASSICAL CV TRACKER (<0.4ms per new webcam frame!)
        const vidTime = this.video.currentTime;
        if (vidTime !== this.lastVideoTime && this.video.readyState >= 2) {
          this.lastVideoTime = vidTime;
          this.fastTracker.processVideo(this.video, this.mirrorCamera, this.mode, now);
        }
        const t0 = this.fastTracker.getTarget(0);
        const t1 = this.mode === '2p' ? this.fastTracker.getTarget(1) : null;
        const a0 = this.fastTracker.isRecentlyActive(0, now);
        const a1 = this.mode === '2p' && this.fastTracker.isRecentlyActive(1, now);
        this.vision.state.targets = [t0, t1];
        this.vision.state.present = [a0, a1];
        this.vision.state.detectedCount = (a0 ? 1 : 0) + (a1 ? 1 : 0);
        this.vision.state.exitProgress = 0;
        this.vision.state.heads = [null, null];
      } else {
        // Optional MediaPipe AI Worker mode
        const vidTime = this.video.currentTime;
        const hasNewVideoFrame = vidTime !== this.lastVideoTime && this.video.readyState >= 2;
        if (hasNewVideoFrame && !this.vision.workerBusy) {
          this.lastVideoTime = vidTime;
          this._drawToVisionCanvas();
          this.vision.update(this.visionCanvas, now, {
            allowExitGesture: inMatch,
            puckPos: puckNorm,
            dt
          });
        } else {
          this.vision.refreshFromLatest(puckNorm);
        }
      }

      // Lobby presence indicators
      if (this.phase === 'LOBBY') {
        const st = this.vision.state;
        this.el.dotP1.classList.toggle('active', st.present[0]);
        this.el.dotP2.classList.toggle('active', st.present[1]);
        if (this.demoMode) {
          this.el.detectText.textContent = this.mode === 'bot'
            ? 'حالت دمو آماده است (کنترل با موس یا خودکار)'
            : 'حالت دمو دونفره فعال است';
        } else if (this.mode === 'bot') {
          this.el.detectText.textContent = st.present[0]
            ? 'دست شما شناسایی شد — آمادهٔ مسابقه! ✓'
            : 'جلوی دوربین بایستید و دست خود را بالا بیاورید...';
        } else {
          const n = st.detectedCount;
          this.el.detectText.textContent = n >= 2
            ? 'هر دو بازیکن آماده هستند! ✓'
            : (n === 1 ? '۱ از ۲ بازیکن شناسایی شد...' : 'دو بازیکن در سمت چپ و راست کادر بایستند...');
        }
      }

      // Hands-on-head exit ring
      if (inMatch) {
        const prog = this.vision.state.exitProgress || 0;
        this.el.exitRing.style.strokeDashoffset = String(119.38 * (1 - prog));
        if (prog >= 1) {
          this.vision.resetExitGesture();
          this.showLobby();
        }
      }
    }

    // 2. Step Physics & Game State Machine
    this.phaseElapsed += dt;
    let bannerDisplay = null;

    // Paddles stay responsive even during Lobby preview, Intro, Goal Pause, and Victory!
    const events = this.physics.step(dt, {
      mode: this.mode,
      humanTargets: this.vision.state.targets
    });

    // Trigger SFX & visual sparks for physics events
    for (const ev of events) {
      if (ev.type === 'paddle') {
        this.audio.playPaddleHit(ev.speed);
        const col = ev.slot === 0 ? '#FF6B5C' : '#38BDF8';
        this.renderer.spawnImpact(ev.x, ev.y, col, ev.speed > 1150 ? 14 : 7, ev.speed / 1200);
      } else if (ev.type === 'wall') {
        this.audio.playWallBounce(ev.speed);
        this.renderer.spawnImpact(ev.x, ev.y, '#FFFFFF', 5, 0.7);
      } else if (ev.type === 'post') {
        this.audio.playPostPing();
        this.renderer.spawnImpact(ev.x, ev.y, '#FDE047', 12, 1.1);
      } else if (ev.type === 'goal' && this.phase === 'PLAYING') {
        this._onGoal(ev.scorer, ev.x, ev.y);
      }
    }

    if (this.phase === 'INTRO') {
      const stepLen = 0.68;
      const stepIdx = Math.floor(this.phaseElapsed / stepLen);
      const stepProg = (this.phaseElapsed % stepLen) / stepLen;
      if (stepIdx <= 2) {
        const num = 3 - stepIdx;
        if (this.lastSpokenStep !== stepIdx) {
          this.lastSpokenStep = stepIdx;
          this.audio.playCountdown(num);
        }
        bannerDisplay = { text: toFa(num), progress: stepProg, accent: 'white' };
      } else if (stepIdx === 3) {
        if (this.lastSpokenStep !== 3) {
          this.lastSpokenStep = 3;
          this.audio.playWhistleGo();
          this.physics.spawnPuck(null);
        }
        bannerDisplay = { text: 'شروع!', progress: stepProg, accent: 'gold' };
      } else {
        this.phase = 'PLAYING';
        this.phaseElapsed = 0;
      }
    } else if (this.phase === 'PLAYING') {
      if (this.ruleType === 'time') {
        this.timeLeft -= dt;
        this.el.timerPill.textContent = formatClockFa(this.timeLeft);
        if (this.timeLeft <= 5.0 && this.timeLeft > 0) {
          this.el.timerPill.classList.add('urgent');
        }
        // Iconic final 3-2-1 countdown right on screen just like 0:38 in the video!
        if (this.timeLeft <= 3.0 && this.timeLeft > 0) {
          const secCeil = Math.ceil(this.timeLeft);
          const secProg = 1 - (this.timeLeft - Math.floor(this.timeLeft));
          if (this.lastFinalSecSpoken !== secCeil) {
            this.lastFinalSecSpoken = secCeil;
            this.audio.playCountdown(secCeil);
          }
          bannerDisplay = { text: toFa(secCeil), progress: secProg, accent: 'gold' };
        }
        if (this.timeLeft <= 0) {
          this.timeLeft = 0;
          this.el.timerPill.textContent = formatClockFa(0);
          this._finishMatch();
        }
      }
    } else if (this.phase === 'GOAL_PAUSE') {
      const accent = this.lastGoalScorer === 0 ? 'red' : 'blue';
      bannerDisplay = { text: 'گل!', progress: Math.min(1, this.phaseElapsed / 1.05), accent };
      if (this.phaseElapsed >= 1.15) {
        // Serve toward the player who just conceded!
        const serveTo = this.lastGoalScorer === 0 ? 1 : 0;
        this.physics.spawnPuck(serveTo);
        this.phase = 'PLAYING';
        this.phaseElapsed = 0;
      }
    }

    // Determine Live AR Winner Crown positions on Victory (head in AI mode, or winning mallet in 0KB Fast mode!)
    let crowns = null;
    if (this.phase === 'VICTORY') {
      const heads = this.vision.state.heads;
      crowns = [];
      if (this.scores[0] >= this.scores[1]) {
        crowns.push(heads[0] || {
          x: this.physics.paddles[0].x / WORLD_W,
          y: Math.max(0.14, (this.physics.paddles[0].y - 95) / WORLD_H),
          size: 0.14
        });
      }
      if (this.scores[1] >= this.scores[0]) {
        crowns.push((this.mode === '2p' && heads[1]) || {
          x: this.physics.paddles[1].x / WORLD_W,
          y: Math.max(0.14, (this.physics.paddles[1].y - 95) / WORLD_H),
          size: 0.14
        });
      }
    }

    // 3. Render 60-144 FPS Frame!
    this.renderer.render({
      videoSource: this.demoMode ? this.visionCanvas : (this.cameraReady ? this.video : null),
      demoMode: this.demoMode,
      mirrorCamera: this.mirrorCamera,
      phase: this.phase,
      mode: this.mode,
      paddles: this.physics.paddles,
      puck: this.physics.puck,
      screenShake: this.physics.screenShake,
      bannerDisplay,
      crowns
    }, dt);

    requestAnimationFrame((ts) => this._loop(ts));
  }
}

window.addEventListener('DOMContentLoaded', () => {
  const app = new FootballDuelApp();
  window.__FOOTBALL_APP__ = app;
  app.boot();
});
