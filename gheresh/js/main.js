/**
 * Main GameManager & UIManager for «قِرِش بده! | GHERESH BEDE»
 * States: LOADING -> LOBBY -> INTRO -> PLAYING -> VICTORY
 */

import { GAME_CONFIG } from './config.js';
import { GhereshVision, testBodyItemCollision } from './vision.js';
import { MusicEngine } from './music.js';
import { ItemSpawner } from './spawner.js';
import { DanceScoringManager } from './scoring.js';
import { GhereshRenderer } from './renderer.js';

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

class GhereshBedeApp {
  constructor() {
    this.video = document.getElementById('webcam');
    this.canvas = document.getElementById('game-canvas');

    this.vision = new GhereshVision();
    this.music = new MusicEngine();
    this.spawner = new ItemSpawner();
    this.scoring = new DanceScoringManager();
    this.renderer = new GhereshRenderer(this.canvas);

    // Compact 256x144 offscreen canvas fed to off-thread Worker
    this.visionCanvas = document.createElement('canvas');
    this.visionCanvas.width = 256;
    this.visionCanvas.height = 144;
    this.visionCtx = this.visionCanvas.getContext('2d');
    this.lastVideoTime = -1;

    // Settings
    const params = new URLSearchParams(window.location.search);
    this.mode = '2p'; // '2p' | '1p'
    this.difficulty = 'normal'; // 'easy' | 'normal' | 'hard'
    this.roundDurationSec = 65;
    this.hitScaleSetting = 1.05;
    this.mirrorCamera = true;
    this.demoMode = params.get('demo') === '1';
    this.initVisionInDemo = params.get('initvision') === '1';
    this.cameraStream = null;
    this.selectedDeviceId = '';

    // Runtime state
    this.phase = 'LOADING'; // LOADING | LOBBY | INTRO | PLAYING | VICTORY
    this.phaseElapsed = 0;
    this.lastSpokenStep = -1;
    this.lastFinalSecSpoken = -1;
    this.lastLoopTs = 0;
    this.cameraReady = false;
    this.displayedScores = [0, 0];

    this._bindDOM();
    this._renderTrackList();
  }

  _bindDOM() {
    this.el = {
      hud: document.getElementById('game-hud'),
      exitBtn: document.getElementById('exit-gesture-btn'),
      exitRing: document.getElementById('exit-ring-progress'),
      p1Badge: document.getElementById('p1-score-badge'),
      p2Badge: document.getElementById('p2-score-badge'),
      p2HudCol: document.getElementById('p2-hud-col'),
      p1Val: document.getElementById('p1-score-val'),
      p2Val: document.getElementById('p2-score-val'),
      p1Combo: document.getElementById('p1-combo-pill'),
      p2Combo: document.getElementById('p2-combo-pill'),
      diffPill: document.getElementById('diff-pill'),
      songFooter: document.getElementById('song-footer'),
      hudSongName: document.getElementById('hud-song-name'),
      songProgressFill: document.getElementById('song-progress-fill'),
      hudTimeLeft: document.getElementById('hud-time-left'),
      loadingOverlay: document.getElementById('loading-overlay'),
      loadingStatus: document.getElementById('loading-status'),
      errOverlay: document.getElementById('camera-error-overlay'),
      lobbyOverlay: document.getElementById('lobby-overlay'),
      lobbyTrackLabel: document.getElementById('lobby-track-label'),
      dotP1: document.getElementById('dot-p1'),
      dotP2: document.getElementById('dot-p2'),
      detectText: document.getElementById('cv-detect-text'),
      songsModal: document.getElementById('songs-modal'),
      trackList: document.getElementById('track-list'),
      customAudioInput: document.getElementById('input-custom-audio'),
      customAudioStatus: document.getElementById('custom-audio-status'),
      guideModal: document.getElementById('guide-modal'),
      settingsModal: document.getElementById('settings-modal'),
      selectCamera: document.getElementById('select-camera'),
      chkMirror: document.getElementById('chk-mirror'),
      rngMusic: document.getElementById('rng-music'),
      rngSfx: document.getElementById('rng-sfx'),
      selectDensity: document.getElementById('select-density'),
      selectHitScale: document.getElementById('select-hitscale'),
      selectVfx: document.getElementById('select-vfx'),
      chkVoice: document.getElementById('chk-voice'),
      chkDebug: document.getElementById('chk-debug'),
      chkDemo: document.getElementById('chk-demo'),
      engineMeta: document.getElementById('engine-meta'),
      btnMuteHud: document.getElementById('btn-mute-hud'),
      victoryBar: document.getElementById('victory-bar'),
      victoryTitle: document.getElementById('victory-title'),
      victorySub: document.getElementById('victory-sub'),
      vP1Score: document.getElementById('v-p1-score'),
      vP2Score: document.getElementById('v-p2-score'),
      vP1Meta: document.getElementById('v-p1-meta'),
      vP2Meta: document.getElementById('v-p2-meta'),
      vP2Box: document.getElementById('v-p2-box')
    };

    // Segmented selectors
    this._bindSeg('seg-mode', (val) => {
      this.mode = val;
      this.vision.setMode(val);
      this.el.dotP2.classList.toggle('hidden', val === '1p');
      this.music.playClick();
    });
    this._bindSeg('seg-diff', (val) => {
      this.difficulty = val;
      this.music.playClick();
    });
    this._bindSeg('seg-dur', (val) => {
      this.roundDurationSec = Number(val);
      this.music.playClick();
    });

    document.getElementById('btn-play').addEventListener('click', () => {
      this.music.unlock();
      this.music.playClick();
      this.startMatch();
    });

    // Modals
    document.getElementById('btn-songs').addEventListener('click', () => {
      this.music.playClick();
      this.el.songsModal.classList.remove('hidden');
    });
    document.getElementById('btn-victory-songs').addEventListener('click', () => {
      this.music.playClick();
      this.el.songsModal.classList.remove('hidden');
    });
    document.getElementById('btn-close-songs').addEventListener('click', () => {
      this.music.playClick();
      this.el.songsModal.classList.add('hidden');
    });

    document.getElementById('btn-guide').addEventListener('click', () => {
      this.music.playClick();
      this.el.guideModal.classList.remove('hidden');
    });
    document.getElementById('btn-close-guide').addEventListener('click', () => {
      this.music.playClick();
      this.el.guideModal.classList.add('hidden');
    });

    document.getElementById('btn-settings').addEventListener('click', () => {
      this.music.playClick();
      this.el.settingsModal.classList.remove('hidden');
    });
    document.getElementById('btn-close-settings').addEventListener('click', () => {
      this.music.playClick();
      this.el.settingsModal.classList.add('hidden');
    });

    // Custom MP3 / WAV local file upload + Offline BPM & Energy analysis!
    this.el.customAudioInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      this.el.customAudioStatus.textContent = 'در حال تحلیل ریتم، BPM و انرژی آهنگ (محلی)...';
      try {
        const track = await this.music.loadCustomAudioFile(file);
        this.el.customAudioStatus.textContent = `آماده شد! سرعت تشخیص داده‌شده: ${toFa(track.bpm)} BPM • مدت: ${formatClockFa(track.durationSec)}`;
        this._renderTrackList();
        this.music.playClick();
      } catch (err) {
        this.el.customAudioStatus.textContent = 'خطا در خواندن فایل صوتی؛ لطفاً فایل MP3 یا WAV سالم انتخاب کنید.';
        console.warn('Custom audio decode failed:', err);
      }
    });

    // Controls
    this.el.exitBtn.addEventListener('click', () => {
      this.music.playClick();
      this.showLobby();
    });
    this.el.btnMuteHud.addEventListener('click', () => {
      const next = !this.music.muted;
      this.music.setMuted(next);
      this.el.btnMuteHud.textContent = next ? '🔇' : '🔊';
    });

    const toggleFs = () => {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
      else document.exitFullscreen?.().catch(() => {});
    };
    document.getElementById('btn-fs-hud').addEventListener('click', toggleFs);
    document.getElementById('btn-fs-lobby').addEventListener('click', toggleFs);

    document.getElementById('btn-retry-cam').addEventListener('click', async () => {
      this.el.errOverlay.classList.add('hidden');
      this.el.loadingOverlay.classList.remove('hidden');
      await this._startCameraFlow();
    });
    document.getElementById('btn-start-demo').addEventListener('click', () => {
      this.music.unlock();
      this.enableDemoMode(true);
    });
    document.getElementById('btn-play-again').addEventListener('click', () => {
      this.music.playClick();
      this.startMatch();
    });
    document.getElementById('btn-back-lobby').addEventListener('click', () => {
      this.music.playClick();
      this.showLobby();
    });

    // Settings bindings
    this.el.chkMirror.addEventListener('change', (e) => {
      this.mirrorCamera = e.target.checked;
      this.video.classList.toggle('mirrored', this.mirrorCamera);
    });
    this.el.rngMusic.addEventListener('input', (e) => this.music.setMusicVolume(Number(e.target.value) / 100));
    this.el.rngSfx.addEventListener('input', (e) => this.music.setSfxVolume(Number(e.target.value) / 100));
    this.el.selectDensity.addEventListener('change', (e) => this.spawner.setDensityScale(Number(e.target.value)));
    this.el.selectHitScale.addEventListener('change', (e) => { this.hitScaleSetting = Number(e.target.value); });
    this.el.selectVfx.addEventListener('change', (e) => this.renderer.setVfxIntensity(Number(e.target.value)));
    this.el.chkVoice.addEventListener('change', (e) => { this.music.voiceEnabled = e.target.checked; });
    this.el.chkDebug.addEventListener('change', (e) => this.renderer.setShowDebug(e.target.checked));
    this.el.chkDemo.addEventListener('change', async (e) => {
      if (e.target.checked) {
        this.enableDemoMode(true);
      } else {
        this.demoMode = false;
        this.visionCanvas.width = 256;
        this.visionCanvas.height = 144;
        this.video.classList.remove('hidden');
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

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!this.el.songsModal.classList.contains('hidden')) this.el.songsModal.classList.add('hidden');
        else if (!this.el.guideModal.classList.contains('hidden')) this.el.guideModal.classList.add('hidden');
        else if (!this.el.settingsModal.classList.contains('hidden')) this.el.settingsModal.classList.add('hidden');
        else if (this.phase !== 'LOBBY' && this.phase !== 'LOADING') this.showLobby();
      } else if (e.key === ' ' && this.phase === 'LOBBY') {
        e.preventDefault();
        this.music.unlock();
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

  _renderTrackList() {
    const allTracks = [...GAME_CONFIG.tracks];
    if (this.music.customTrack) allTracks.unshift(this.music.customTrack);

    const active = this.music.getActiveTrackInfo();
    this.el.lobbyTrackLabel.textContent = active.title;
    this.el.trackList.innerHTML = '';

    for (const tr of allTracks) {
      const div = document.createElement('div');
      div.className = `track-item ${tr.id === active.id ? 'active' : ''}`;
      div.innerHTML = `
        <div>
          <div class="track-title">${tr.title}</div>
          <div class="track-sub">${tr.subtitle}</div>
        </div>
        <span class="track-bpm">${toFa(tr.bpm)} BPM</span>
      `;
      div.addEventListener('click', () => {
        this.music.selectTrack(tr.id);
        this.music.playClick();
        this._renderTrackList();
      });
      this.el.trackList.appendChild(div);
    }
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
      this.el.loadingStatus.textContent = 'در حال دسترسی به دوربین...';
      await this._initWebcam(this.selectedDeviceId);
      await this._populateCameras();

      this.el.loadingStatus.textContent = 'در حال راه‌اندازی ردیاب کامل بدن در پس‌زمینه...';
      const fillEl = document.getElementById('load-bar-fill');
      await this.vision.init((m, pct) => {
        if (m) this.el.loadingStatus.textContent = m;
        if (fillEl && typeof pct === 'number') fillEl.style.width = `${pct}%`;
      });
      this.el.engineMeta.textContent = `MediaPipe ${this.vision.delegate} (${this.vision.modelName}) • 13-Point Body Tracking`;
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
      this.el.engineMeta.textContent = 'Verifying Gheresh Pose Worker...';
      await this.vision.init();
      this.el.engineMeta.textContent = `MediaPipe ${this.vision.delegate} (${this.vision.modelName}) • Verified OK`;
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
    this.el.chkDemo.checked = true;
    this.vision.setDemoMode(true);
    this.el.selectCamera.innerHTML = '';
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'شبیه‌ساز دمو (بدون دوربین)';
    this.el.selectCamera.appendChild(opt);
    this.el.engineMeta.textContent = 'Demo Dancer Mode • Symmetric Beat Engine';
    this.el.errOverlay.classList.add('hidden');
    this.el.loadingOverlay.classList.add('hidden');
    this.showLobby();
    if (fromBtn) this.music.playClick();
  }

  showLobby() {
    this.phase = 'LOBBY';
    this.music.stopTrack();
    this.spawner.reset();
    this.renderer.clearEffects();
    this.el.loadingOverlay.classList.add('hidden');
    this.el.errOverlay.classList.add('hidden');
    this.el.victoryBar.classList.add('hidden');
    this.el.hud.classList.add('hidden');
    this.el.songFooter.classList.add('hidden');
    this.el.lobbyOverlay.classList.remove('hidden');
  }

  startMatch() {
    this.music.stopTrack();
    this.spawner.reset();
    this.scoring.reset();
    this.renderer.clearEffects();
    this.vision.setMode(this.mode);
    this.vision.resetExitGesture();

    this.displayedScores = [0, 0];
    this.el.p1Val.textContent = toFa(0);
    this.el.p2Val.textContent = toFa(0);
    this.el.p1Combo.classList.add('hidden');
    this.el.p2Combo.classList.add('hidden');

    const is1p = this.mode === '1p';
    this.el.p2HudCol.classList.toggle('hidden', is1p);
    this.el.diffPill.classList.toggle('hidden', is1p);
    this.el.diffPill.textContent = 'مساوی!';

    const tr = this.music.getActiveTrackInfo();
    this.el.hudSongName.textContent = tr.title;
    this.el.hudTimeLeft.textContent = formatClockFa(this.roundDurationSec);
    this.el.songProgressFill.style.width = '0%';

    this.el.lobbyOverlay.classList.add('hidden');
    this.el.victoryBar.classList.add('hidden');
    this.el.songsModal.classList.add('hidden');
    this.el.settingsModal.classList.add('hidden');
    this.el.guideModal.classList.add('hidden');
    this.el.hud.classList.remove('hidden');
    this.el.songFooter.classList.remove('hidden');

    this.phase = 'INTRO';
    this.phaseElapsed = 0;
    this.lastSpokenStep = -1;
    this.lastFinalSecSpoken = -1;
  }

  _updateHudScores() {
    const s0 = this.scoring.stats[0];
    const s1 = this.scoring.stats[1];

    if (this.displayedScores[0] !== s0.score) {
      this.displayedScores[0] = s0.score;
      this.el.p1Val.textContent = toFa(s0.score);
      this._bumpBadge(this.el.p1Badge);
    }
    if (this.mode === '2p' && this.displayedScores[1] !== s1.score) {
      this.displayedScores[1] = s1.score;
      this.el.p2Val.textContent = toFa(s1.score);
      this._bumpBadge(this.el.p2Badge);
    }

    // Combo & 2x Orb indicators
    const updateComboPill = (el, st) => {
      const parts = [];
      if (st.comboMult > 1) parts.push(`کمبو ${toFa(st.comboMult)}×`);
      if (st.orbMultTimer > 0) parts.push(`🔥 ۲× (${toFa(Math.ceil(st.orbMultTimer))})`);
      if (parts.length > 0) {
        el.textContent = parts.join(' • ');
        el.classList.remove('hidden');
      } else {
        el.classList.add('hidden');
      }
    };
    updateComboPill(this.el.p1Combo, s0);
    if (this.mode === '2p') updateComboPill(this.el.p2Combo, s1);

    // Center difference pill (compact so HUD never overflows!)
    if (this.mode === '2p') {
      const diff = s0.score - s1.score;
      if (diff === 0) this.el.diffPill.textContent = 'مساوی! 🔥';
      else if (diff > 0) this.el.diffPill.textContent = `◀ +${toFa(diff)}`;
      else this.el.diffPill.textContent = `+${toFa(-diff)} ▶`;
    }
  }

  _bumpBadge(el) {
    el.classList.remove('bump');
    void el.offsetWidth;
    el.classList.add('bump');
    setTimeout(() => el.classList.remove('bump'), 220);
  }

  _finishMatch() {
    this.phase = 'VICTORY';
    this.phaseElapsed = 0;
    this.music.stopTrack();
    this.spawner.reset();
    this.el.songFooter.classList.add('hidden');

    const s0 = this.scoring.stats[0];
    const s1 = this.scoring.stats[1];

    this.el.vP1Score.textContent = toFa(s0.score);
    this.el.vP1Meta.textContent = `${toFa(s0.itemsCollected)} آیتم • بیشترین کمبو: ${toFa(s0.maxStreak)} • روی ریتم: ${toFa(s0.rhythmHits)}`;

    if (this.mode === '1p') {
      this.el.vP2Box.classList.add('hidden');
      this.el.victoryTitle.textContent = 'پادشاه قِر! 👑';
      this.el.victorySub.textContent = `عالی رقصیدی! امتیاز کل: ${toFa(s0.score)}`;
    } else {
      this.el.vP2Box.classList.remove('hidden');
      this.el.vP2Score.textContent = toFa(s1.score);
      this.el.vP2Meta.textContent = `${toFa(s1.itemsCollected)} آیتم • بیشترین کمبو: ${toFa(s1.maxStreak)} • روی ریتم: ${toFa(s1.rhythmHits)}`;

      if (s0.score > s1.score) {
        this.el.victoryTitle.textContent = `بازیکن ۱ — ${GAME_CONFIG.players[0].titleWin}`;
        this.el.victorySub.textContent = `با اختلاف ${toFa(s0.score - s1.score)} امتیاز برنده شد!`;
      } else if (s1.score > s0.score) {
        this.el.victoryTitle.textContent = `بازیکن ۲ — ${GAME_CONFIG.players[1].titleWin}`;
        this.el.victorySub.textContent = `با اختلاف ${toFa(s1.score - s0.score)} امتیاز برنده شد!`;
      } else {
        this.el.victoryTitle.textContent = 'پادشاه و ملکه قِر! 👑';
        this.el.victorySub.textContent = 'تساوی هیجان‌انگیز! هر دو عالی رقصیدید!';
      }
    }

    this.el.victoryBar.classList.remove('hidden');
    this.music.playVictory();
    this.renderer.spawnConfetti(GAME_CONFIG.worldWidth * 0.28, GAME_CONFIG.worldHeight * 0.35, 70);
    this.renderer.spawnConfetti(GAME_CONFIG.worldWidth * 0.72, GAME_CONFIG.worldHeight * 0.35, 70);
  }

  _drawToVisionCanvas() {
    const sw = this.video.videoWidth;
    const sh = this.video.videoHeight;
    if (!sw || !sh) return;
    const vw = this.visionCanvas.width;
    const vh = this.visionCanvas.height;

    const targetAspect = vw / vh;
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
      ctx.translate(vw, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(this.video, sx, sy, cropW, cropH, 0, 0, vw, vh);
    ctx.restore();
  }

  _loop(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastLoopTs) / 1000));
    this.lastLoopTs = now;

    // 1. Music & Beat Tick
    const beatInfo = this.music.tick(dt);

    // 2. Off-Thread Pose Tracking (deduplicated by video.currentTime -> zero duplicate work!)
    const inActive = this.phase === 'INTRO' || this.phase === 'PLAYING';
    if (this.cameraReady) {
      if (this.demoMode) {
        this.vision.updateDemo(this.visionCanvas, dt, this.spawner.pool, this.music.beatPulse);
      } else {
        const vt = this.video.currentTime;
        if (vt !== this.lastVideoTime && this.video.readyState >= 2 && !this.vision.workerBusy) {
          this.lastVideoTime = vt;
          this._drawToVisionCanvas();
          this.vision.submitFrame(this.visionCanvas, now, inActive);
        }
      }

      // Lobby player presence dots
      if (this.phase === 'LOBBY') {
        const players = this.vision.state.players;
        const p1 = Boolean(players[0]?.present);
        const p2 = Boolean(players[1]?.present);
        this.el.dotP1.classList.toggle('active', p1);
        this.el.dotP2.classList.toggle('active', p2);
        if (this.demoMode) {
          this.el.detectText.textContent = this.mode === '1p' ? 'حالت دمو تک‌نفره آماده است' : 'حالت دمو دونفره آماده است';
        } else if (this.mode === '1p') {
          this.el.detectText.textContent = p1 ? 'بدن شما شناسایی شد — آمادهٔ رقص! ✓' : 'جلوی دوربین بایستید...';
        } else {
          const n = this.vision.state.detectedCount;
          this.el.detectText.textContent = n >= 2
            ? 'هر دو بازیکن در کادر هستند — آماده! ✓'
            : (n === 1 ? '۱ از ۲ بازیکن شناسایی شد (نفر دوم وارد کادر شود)' : 'دو بازیکن در سمت چپ و راست کادر بایستند...');
        }
      }

      // Hands-on-head exit progress ring
      if (inActive) {
        const prog = this.vision.state.exitProgress || 0;
        this.el.exitRing.style.strokeDashoffset = String(119.38 * (1 - prog));
        if (prog >= 1) {
          this.vision.resetExitGesture();
          this.showLobby();
        }
      }
    }

    // 3. Game State Machine & Full-Body Collectible Collision
    this.phaseElapsed += dt;
    let banner = null;

    if (this.phase === 'INTRO') {
      const stepLen = 0.68;
      const stepIdx = Math.floor(this.phaseElapsed / stepLen);
      const stepProg = (this.phaseElapsed % stepLen) / stepLen;
      if (stepIdx <= 2) {
        const num = 3 - stepIdx;
        if (this.lastSpokenStep !== stepIdx) {
          this.lastSpokenStep = stepIdx;
          this.music.playCountdown(num);
        }
        banner = { text: toFa(num), progress: stepProg, accent: 'white' };
      } else if (stepIdx === 3) {
        if (this.lastSpokenStep !== 3) {
          this.lastSpokenStep = 3;
          this.vision.lockIdentities();
          this.music.playGo();
          this.music.startTrack(this.roundDurationSec);
        }
        banner = { text: 'قِرِش بده!', progress: stepProg, accent: 'gold' };
      } else {
        this.phase = 'PLAYING';
        this.phaseElapsed = 0;
      }
    } else if (this.phase === 'PLAYING') {
      // Beat-synced symmetric spawning!
      if (beatInfo.beatFired) {
        this.spawner.onBeat(beatInfo.beatIndex, beatInfo.energy, {
          mode: this.mode,
          difficulty: this.difficulty,
          players: this.vision.state.players
        });
      }

      this.spawner.update(dt, this.mode);
      this.scoring.update(dt, this.vision.state.players);

      // Test full-body hitboxes against active items!
      const diffCfg = GAME_CONFIG.difficulties[this.difficulty] || GAME_CONFIG.difficulties.normal;
      const effectiveHitScale = diffCfg.hitScale * this.hitScaleSetting;

      for (const it of this.spawner.pool) {
        if (!it.active) continue;
        const slot = it.slot;
        const player = this.vision.state.players[slot];
        const hitboxes = this.vision.state.hitboxes[slot];
        if (!player || !player.present || !hitboxes || hitboxes.length === 0) continue;

        const col = testBodyItemCollision(hitboxes, it.x, it.y, it.radius, effectiveHitScale);
        if (col.hit) {
          const res = this.scoring.tryCollect(slot, it, col.zone, {
            moveEnergy: player.moveEnergy,
            distToBeatMs: beatInfo.distToBeatMs,
            mode: this.mode
          });
          if (res.collected) {
            it.active = false;
            this.music.playCollect(it.type, res.streak);
            if (res.overtake) this.music.playOvertake();
            this.renderer.spawnCollectVfx(it.x, it.y, it.type, res, GAME_CONFIG.players[slot].color);
          }
        }
      }

      this._updateHudScores();

      // Update Song Timeline & End-of-Song Countdown
      const pct = Math.min(100, (beatInfo.elapsed / Math.max(1, this.music.songDuration)) * 100);
      this.el.songProgressFill.style.width = `${pct.toFixed(1)}%`;
      this.el.hudTimeLeft.textContent = formatClockFa(beatInfo.remaining);

      if (beatInfo.remaining <= 3.0 && beatInfo.remaining > 0) {
        const secCeil = Math.ceil(beatInfo.remaining);
        const secProg = 1 - (beatInfo.remaining - Math.floor(beatInfo.remaining));
        if (this.lastFinalSecSpoken !== secCeil) {
          this.lastFinalSecSpoken = secCeil;
          this.music.playCountdown(secCeil);
        }
        banner = { text: toFa(secCeil), progress: secProg, accent: 'gold' };
      }

      if (beatInfo.remaining <= 0.05 && beatInfo.elapsed > 1) {
        this._finishMatch();
      }
    }

    // 4. Live Floating AR Crown on Leader (during PLAYING) & Winner(s) (during VICTORY)!
    let crowns = null;
    const players = this.vision.state.players;
    if (this.phase === 'PLAYING' && this.mode === '2p') {
      const leader = this.scoring.getLeaderSlot();
      if (leader !== -1 && players[leader]?.crown) {
        crowns = [players[leader].crown];
      }
    } else if (this.phase === 'VICTORY') {
      crowns = [];
      if (this.mode === '1p') {
        if (players[0]?.crown) crowns.push(players[0].crown);
      } else {
        const s0 = this.scoring.stats[0].score;
        const s1 = this.scoring.stats[1].score;
        if (s0 >= s1 && players[0]?.crown) crowns.push(players[0].crown);
        if (s1 >= s0 && players[1]?.crown) crowns.push(players[1].crown);
      }
    }

    // 5. Render 60-144 FPS Frame!
    this.renderer.render({
      demoMode: this.demoMode,
      demoCanvas: this.visionCanvas,
      mode: this.mode,
      phase: this.phase,
      visionState: this.vision.state,
      items: this.spawner.pool,
      beatPulse: this.music.beatPulse,
      eqBins: beatInfo.eqBins,
      crowns,
      banner
    }, dt);

    requestAnimationFrame((ts) => this._loop(ts));
  }
}

window.addEventListener('DOMContentLoaded', () => {
  const app = new GhereshBedeApp();
  window.__GHERESH_APP__ = app;
  app.boot();
});
