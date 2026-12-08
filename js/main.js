/**
 * Main Game Controller & State Machine for DODGE THE X!
 * States: LOADING -> LOBBY -> INTRO_COUNTDOWN -> ROUND_ACTIVE -> SNAPSHOT -> VICTORY
 */

import { VisionEngine } from './vision.js';
import { buildRoundDeck } from './patterns.js';
import { evaluateSnapshot } from './scoring.js';
import { GameRenderer } from './renderer.js';
import { SoundEngine } from './audio.js';

const I18N = {
  fa: {
    dir: 'rtl',
    loadingCam: 'در حال دسترسی به دوربین و بارگذاری مدل بینایی ماشین...',
    loadingModel: 'در حال آماده‌سازی شبکه عصبی تشخیص بدن (MediaPipe)...',
    exitHud: 'دست‌ها روی سر برای خروج',
    subtitle: 'از جعبه‌های X قرمز فرار کن و داخل کادر بمان!',
    players: 'تعداد بازیکن',
    p1Opt: '۱ نفره',
    p2Opt: '۲ نفره',
    rounds: 'تعداد راند',
    speed: 'سرعت هر راند',
    slow: 'آرام',
    normal: 'عادی',
    fast: 'سریع',
    play: 'شروع بازی',
    tips: [
      '🟡 قبل از تمام شدن ۳-۲-۱ از جعبه‌های X قرمز دور شوید',
      '🔴 خروج از لبه‌های کادر امتیاز کم می‌کند!',
      '🙌 برای خروج در وسط بازی هر دو دست را روی سر بگذارید'
    ],
    detected: (n, target) => n === 0
      ? 'در انتظار ورود بازیکن به کادر دوربین...'
      : (n >= target ? `${n} بازیکن آماده است! ✓` : `${n} از ${target} بازیکن شناسایی شد`),
    demoDetected: (target) => `حالت شبیه‌ساز دمو (${target} بازیکن فعال)`,
    settingsTitle: 'تنظیمات بازی و دوربین',
    setCamera: 'دوربین ورودی',
    setMirror: 'آینه‌ای کردن تصویر دوربین',
    setOutlines: 'نمایش خط دور بدن در حالت زنده',
    setVoice: 'شمارش معکوس صوتی (گوینده)',
    setBottom: 'جریمه لبه پایین کادر',
    setDemo: 'حالت شبیه‌ساز دمو (بدون دوربین)',
    p1Win: 'بازیکن ۱ (نارنجی) برنده شد!',
    p2Win: 'بازیکن ۲ (آبی) برنده شد!',
    tie: 'مساوی شد! چه رقابت جذابی!',
    soloDone: (score) => `پایان بازی! امتیاز کل: ${score}`,
    galleryTitle: 'آلبوم پولاروید بازی (برای دانلود هر عکس رویش کلیک کنید)',
    downloadCollage: '⬇ دانلود کلاژ همه راندها',
    playAgain: '🔄 بازی مجدد',
    backLobby: '🏠 منوی اصلی',
    errTitle: 'دسترسی به دوربین برقرار نشد',
    errDesc: 'برای بازی واقعی، اجازهٔ دسترسی به وب‌کم را بدهید یا از حالت شبیه‌ساز (دمو) برای تست بازی استفاده کنید.',
    retryCam: 'تلاش مجدد دوربین',
    startDemo: 'اجرا در حالت دمو (بدون دوربین)',
    goWord: 'GO!'
  },
  en: {
    dir: 'ltr',
    loadingCam: 'Starting camera & loading local Computer Vision model...',
    loadingModel: 'Initializing Neural Pose & Segmentation (MediaPipe)...',
    exitHud: 'Hands on head to exit',
    subtitle: 'Dodge every red X box & stay inside the frame!',
    players: 'Players',
    p1Opt: '1 Player',
    p2Opt: '2 Players',
    rounds: 'Rounds',
    speed: 'Round Speed',
    slow: 'Chill',
    normal: 'Normal',
    fast: 'Turbo',
    play: 'PLAY NOW',
    tips: [
      '🟡 Dodge all Red X boxes before 3-2-1 hits zero!',
      '🔴 Don\'t cheat! Touching frame edges deducts points.',
      '🙌 Hold both hands on your head to exit anytime.'
    ],
    detected: (n, target) => n === 0
      ? 'Step into the camera view...'
      : (n >= target ? `${n} Player${n > 1 ? 's' : ''} Ready! ✓` : `${n} / ${target} Player detected`),
    demoDetected: (target) => `Demo Simulator Active (${target}P)`,
    settingsTitle: 'Game & Camera Settings',
    setCamera: 'Camera Source',
    setMirror: 'Mirror Camera Feed',
    setOutlines: 'Live Silhouette Outlines',
    setVoice: 'Voice Countdown Announcer',
    setBottom: 'Bottom Border Anti-Cheat',
    setDemo: 'Demo Simulator (No Camera)',
    p1Win: 'Player 1 (Orange) Wins!',
    p2Win: 'Player 2 (Blue) Wins!',
    tie: 'It\'s a Tie! Awesome Match!',
    soloDone: (score) => `Match Complete! Total Score: ${score}`,
    galleryTitle: 'Match Polaroid Album (Click any photo to download)',
    downloadCollage: '⬇ Download Full Collage',
    playAgain: '🔄 Play Again',
    backLobby: '🏠 Main Menu',
    errTitle: 'Camera Unavailable',
    errDesc: 'Allow webcam access to play with real body tracking, or try Demo Simulator mode to test the full game without a camera.',
    retryCam: 'Retry Camera',
    startDemo: 'Launch Demo Mode',
    goWord: 'GO!'
  }
};

class DodgeTheXApp {
  constructor() {
    this.video = document.getElementById('webcam');
    this.canvas = document.getElementById('game-canvas');
    this.renderer = new GameRenderer(this.canvas);
    this.vision = new VisionEngine();
    this.audio = new SoundEngine();

    // Offscreen 16:9 canvas fed to background Web Worker (320x180 -> 3x faster inference!)
    this.visionCanvas = document.createElement('canvas');
    this.visionCanvas.width = 320;
    this.visionCanvas.height = 180;
    this.visionCtx = this.visionCanvas.getContext('2d', { willReadFrequently: true });

    // High-res snapshot capture canvas for crisp Polaroid photos
    this.snapCanvas = document.createElement('canvas');
    this.snapCanvas.width = 960;
    this.snapCanvas.height = 540;
    this.snapCtx = this.snapCanvas.getContext('2d');

    // Settings
    const urlParams = new URLSearchParams(window.location.search);
    this.lang = urlParams.get('lang') === 'en' ? 'en' : 'fa';
    this.playerCount = 2;
    this.totalRounds = 8; // 0 = endless
    this.roundDuration = 3.0;
    this.mirrorCamera = true;
    this.showLiveOutlines = true;
    this.bottomEdgeMode = 'auto'; // 'auto' | 'on' | 'off'
    this.demoMode = urlParams.get('demo') === '1';
    this.initVisionInDemo = urlParams.get('initvision') === '1';
    this.cameraStream = null;
    this.selectedDeviceId = '';

    // Game runtime state
    this.phase = 'LOADING'; // LOADING | LOBBY | INTRO | ROUND_ACTIVE | SNAPSHOT | VICTORY
    this.scores = [0, 0];
    this.currentRound = 0;
    this.deck = [];
    this.currentPattern = null;
    this.phaseElapsed = 0;
    this.lastSpokenStep = -1;
    this.flashAlpha = 0;
    this.activePolaroid = null;
    this.polaroidHistory = [];
    this.lastVisionTs = 0;
    this.lastLoopTs = 0;
    this.cameraReady = false;

    this._bindDOM();
    this._applyLanguage();
  }

  _bindDOM() {
    this.el = {
      hud: document.getElementById('game-hud'),
      exitBtn: document.getElementById('exit-gesture-btn'),
      exitRing: document.getElementById('exit-ring-progress'),
      hudExitLabel: document.getElementById('hud-exit-label'),
      p1Badge: document.getElementById('p1-score-badge'),
      p2Badge: document.getElementById('p2-score-badge'),
      p1Val: document.getElementById('p1-score-val'),
      p2Val: document.getElementById('p2-score-val'),
      roundPill: document.getElementById('round-pill'),
      patternToast: document.getElementById('pattern-toast'),
      loadingOverlay: document.getElementById('loading-overlay'),
      loadingStatus: document.getElementById('loading-status'),
      errOverlay: document.getElementById('camera-error-overlay'),
      lobbyOverlay: document.getElementById('lobby-overlay'),
      dotP1: document.getElementById('dot-p1'),
      dotP2: document.getElementById('dot-p2'),
      detectText: document.getElementById('cv-detect-text'),
      settingsModal: document.getElementById('settings-modal'),
      victoryOverlay: document.getElementById('victory-overlay'),
      victoryTitle: document.getElementById('victory-title'),
      finalP1Card: document.getElementById('final-p1-card'),
      finalP2Card: document.getElementById('final-p2-card'),
      finalP1Num: document.getElementById('final-p1-num'),
      finalP2Num: document.getElementById('final-p2-num'),
      polaroidGallery: document.getElementById('polaroid-gallery'),
      selectCamera: document.getElementById('select-camera'),
      chkMirror: document.getElementById('chk-mirror'),
      chkOutlines: document.getElementById('chk-outlines'),
      chkVoice: document.getElementById('chk-voice'),
      selectBottomEdge: document.getElementById('select-bottom-edge'),
      chkDemo: document.getElementById('chk-demo'),
      engineMeta: document.getElementById('engine-meta'),
      btnMuteHud: document.getElementById('btn-mute-hud')
    };

    // Segmented selectors
    this._bindSegmented('seg-players', (v) => {
      this.playerCount = Number(v);
      this.vision.setPlayerCount(this.playerCount);
      this.el.dotP2.classList.toggle('hidden', this.playerCount === 1);
      this.audio.playClick();
    });
    this._bindSegmented('seg-rounds', (v) => {
      this.totalRounds = Number(v);
      this.audio.playClick();
    });
    this._bindSegmented('seg-speed', (v) => {
      this.roundDuration = Number(v);
      this.audio.playClick();
    });

    document.getElementById('btn-play').addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playClick();
      this.startMatch();
    });

    document.getElementById('btn-lang').addEventListener('click', () => {
      this.lang = this.lang === 'fa' ? 'en' : 'fa';
      this.audio.setLang(this.lang);
      this.audio.playClick();
      this._applyLanguage();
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
      this.exitToLobbyOrVictory();
    });

    this.el.btnMuteHud.addEventListener('click', () => {
      const nextMuted = !this.audio.muted;
      this.audio.setMuted(nextMuted);
      this.el.btnMuteHud.textContent = nextMuted ? '🔇' : '🔊';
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

    document.getElementById('btn-download-collage').addEventListener('click', () => {
      this.audio.playClick();
      this.downloadCollage();
    });

    // Settings controls
    this.el.chkMirror.addEventListener('change', (e) => {
      this.mirrorCamera = e.target.checked;
      this.video.classList.toggle('mirrored', this.mirrorCamera);
    });
    this.el.chkOutlines.addEventListener('change', (e) => {
      this.showLiveOutlines = e.target.checked;
    });
    this.el.chkVoice.addEventListener('change', (e) => {
      this.audio.voiceEnabled = e.target.checked;
    });
    this.el.selectBottomEdge.addEventListener('change', (e) => {
      this.bottomEdgeMode = e.target.value;
    });
    this.el.chkDemo.addEventListener('change', async (e) => {
      if (e.target.checked) {
        this.enableDemoMode(true);
      } else {
        this.demoMode = false;
        this.visionCanvas.width = 320;
        this.visionCanvas.height = 180;
        this.vision.setDemoMode(false);
        this.el.settingsModal.classList.add('hidden');
        this.el.loadingOverlay.classList.remove('hidden');
        await this._startCameraFlow();
      }
    });
    this.el.selectCamera.addEventListener('change', async (e) => {
      this.selectedDeviceId = e.target.value;
      if (!this.demoMode) {
        await this._initWebcam(this.selectedDeviceId);
      }
    });

    // Keyboard shortcuts
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!this.el.settingsModal.classList.contains('hidden')) {
          this.el.settingsModal.classList.add('hidden');
        } else if (this.phase === 'INTRO' || this.phase === 'ROUND_ACTIVE' || this.phase === 'SNAPSHOT') {
          this.exitToLobbyOrVictory();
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

  _bindSegmented(id, onChange) {
    const group = document.getElementById(id);
    if (!group) return;
    group.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        group.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        onChange(btn.dataset.val);
      });
    });
  }

  _applyLanguage() {
    const t = I18N[this.lang];
    document.documentElement.lang = this.lang;
    document.documentElement.dir = t.dir;
    this.audio.setLang(this.lang);

    this.el.hudExitLabel.textContent = t.exitHud;
    document.getElementById('lobby-subtitle').textContent = t.subtitle;
    document.getElementById('lbl-players').textContent = t.players;
    document.getElementById('lbl-rounds').textContent = t.rounds;
    document.getElementById('lbl-speed').textContent = t.speed;
    document.getElementById('lbl-play').textContent = t.play;

    const pBtns = document.querySelectorAll('#seg-players .seg-btn');
    pBtns[0].textContent = t.p1Opt;
    pBtns[1].textContent = t.p2Opt;

    const sBtns = document.querySelectorAll('#seg-speed .seg-btn');
    sBtns[0].textContent = t.slow;
    sBtns[1].textContent = t.normal;
    sBtns[2].textContent = t.fast;

    const tipsEl = document.getElementById('lobby-tips');
    tipsEl.innerHTML = t.tips.map((tip) => `<span>${tip}</span>`).join('');

    document.getElementById('lbl-settings-title').textContent = t.settingsTitle;
    document.getElementById('lbl-set-camera').textContent = t.setCamera;
    document.getElementById('lbl-set-mirror').textContent = t.setMirror;
    document.getElementById('lbl-set-outlines').textContent = t.setOutlines;
    document.getElementById('lbl-set-voice').textContent = t.setVoice;
    document.getElementById('lbl-set-bottom').textContent = t.setBottom;
    document.getElementById('lbl-set-demo').textContent = t.setDemo;

    document.getElementById('err-title').textContent = t.errTitle;
    document.getElementById('err-desc').textContent = t.errDesc;
    document.getElementById('btn-retry-cam').textContent = t.retryCam;
    document.getElementById('btn-start-demo').textContent = t.startDemo;

    document.getElementById('lbl-gallery-title').textContent = t.galleryTitle;
    document.getElementById('btn-download-collage').textContent = t.downloadCollage;
    document.getElementById('btn-play-again').textContent = t.playAgain;
    document.getElementById('btn-back-lobby').textContent = t.backLobby;
  }

  async boot() {
    this.el.loadingStatus.textContent = I18N[this.lang].loadingCam;

    if (this.demoMode) {
      this.enableDemoMode(false);
      if (this.initVisionInDemo) {
        this._verifyLocalMediaPipe();
      }
    } else {
      await this._startCameraFlow();
    }

    this.lastLoopTs = performance.now();
    requestAnimationFrame((ts) => this._loop(ts));
  }

  async _startCameraFlow() {
    try {
      this.el.loadingStatus.textContent = I18N[this.lang].loadingCam;
      await this._initWebcam(this.selectedDeviceId);
      await this._populateCameras();

      this.el.loadingStatus.textContent = I18N[this.lang].loadingModel;
      await this.vision.init((msg) => {
        this.el.loadingStatus.textContent = msg;
      });
      this.el.engineMeta.textContent = `MediaPipe PoseLandmarker (${this.vision.delegate}) • Local Offline`;
      this.cameraReady = true;
      this.showLobby();
    } catch (err) {
      console.warn('Camera or Vision init failed:', err);
      this.el.loadingOverlay.classList.add('hidden');
      this.el.errOverlay.classList.remove('hidden');
    }
  }

  async _initWebcam(deviceId) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('getUserMedia not supported');
    }
    if (this.cameraStream) {
      this.cameraStream.getTracks().forEach((t) => t.stop());
    }
    const videoConstraints = {
      width: { ideal: 960 },
      height: { ideal: 540 },
      frameRate: { ideal: 60, min: 30 },
      facingMode: deviceId ? undefined : 'user',
      deviceId: deviceId ? { exact: deviceId } : undefined
    };
    const stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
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
      if (this.video.readyState >= 2) {
        done();
      } else {
        this.video.onloadeddata = done;
        setTimeout(done, 2500);
      }
    });
  }

  async _populateCameras() {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const cams = devices.filter((d) => d.kind === 'videoinput');
      this.el.selectCamera.innerHTML = '';
      if (cams.length === 0) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = this.lang === 'fa' ? 'دوربینی یافت نشد' : 'No camera detected';
        this.el.selectCamera.appendChild(opt);
        return;
      }
      cams.forEach((cam, idx) => {
        const opt = document.createElement('option');
        opt.value = cam.deviceId;
        opt.textContent = cam.label || `Camera ${idx + 1}`;
        if (cam.deviceId === this.selectedDeviceId) opt.selected = true;
        this.el.selectCamera.appendChild(opt);
      });
    } catch (_) {}
  }

  async _verifyLocalMediaPipe() {
    try {
      this.el.engineMeta.textContent = 'Verifying local MediaPipe Web Worker...';
      await this.vision.init();
      const wasDemo = this.vision.demoMode;
      this.vision.demoMode = false;
      const res = await this.vision.captureSnapshotAnalysis(this.visionCanvas, performance.now(), []);
      this.vision.demoMode = wasDemo;
      const ms = res?.inferenceMs ?? this.vision.lastInferenceMs;
      this.el.engineMeta.textContent = `MediaPipe ${this.vision.delegate} (${this.vision.modelName}) • Verified OK (${ms}ms)`;
    } catch (err) {
      this.el.engineMeta.textContent = `MediaPipe Verify Error: ${err?.message || err}`;
      console.error('MediaPipe verify failed:', err);
    }
  }

  enableDemoMode(fromButton) {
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
    opt.textContent = this.lang === 'fa' ? 'شبیه‌ساز دمو (بدون دوربین)' : 'Demo Simulator (No Camera)';
    this.el.selectCamera.appendChild(opt);
    this.el.engineMeta.textContent = 'Demo Simulator Mode • Pixel Mask Collision Engine';
    this.el.errOverlay.classList.add('hidden');
    this.el.loadingOverlay.classList.add('hidden');
    this.showLobby();
    if (fromButton) this.audio.playClick();
  }

  showLobby() {
    this.phase = 'LOBBY';
    this.currentPattern = null;
    this.activePolaroid = null;
    this.renderer.clearConfetti();
    this.el.loadingOverlay.classList.add('hidden');
    this.el.errOverlay.classList.add('hidden');
    this.el.victoryOverlay.classList.add('hidden');
    this.el.hud.classList.add('hidden');
    this.el.patternToast.classList.add('hidden');
    this.el.lobbyOverlay.classList.remove('hidden');
  }

  startMatch() {
    this.scores = [0, 0];
    this.currentRound = 0;
    this.polaroidHistory = [];
    this.activePolaroid = null;
    this.deck = buildRoundDeck(this.totalRounds || 20);
    this.vision.setPlayerCount(this.playerCount);
    this.vision.lockInitialPositions();

    this.el.p1Val.textContent = '0';
    this.el.p2Val.textContent = '0';
    this.el.p2Badge.classList.toggle('hidden', this.playerCount === 1);
    this._updateRoundPill();

    this.el.lobbyOverlay.classList.add('hidden');
    this.el.victoryOverlay.classList.add('hidden');
    this.el.settingsModal.classList.add('hidden');
    this.el.hud.classList.remove('hidden');

    this.phase = 'INTRO';
    this.phaseElapsed = 0;
    this.lastSpokenStep = -1;
  }

  _updateRoundPill() {
    const r = Math.max(1, this.currentRound);
    this.el.roundPill.textContent = this.totalRounds > 0 ? `${r} / ${this.totalRounds}` : `#${r}`;
  }

  _startNextRound() {
    this.currentRound++;
    if (this.totalRounds > 0 && this.currentRound > this.totalRounds) {
      this._finishMatch();
      return;
    }

    // Extend deck dynamically in Endless mode
    if (this.currentRound > this.deck.length) {
      this.deck.push(...buildRoundDeck(12));
    }

    this.currentPattern = this.deck[this.currentRound - 1];
    this._updateRoundPill();

    this.phase = 'ROUND_ACTIVE';
    this.phaseElapsed = 0;
    this.lastSpokenStep = -1;
    this.activePolaroid = null;

    // Show subtle pattern name toast
    const name = this.lang === 'fa' ? this.currentPattern.nameFa : this.currentPattern.nameEn;
    this.el.patternToast.textContent = name;
    this.el.patternToast.classList.remove('hidden');
  }

  _captureAndScoreRound(now) {
    this.el.patternToast.classList.add('hidden');
    this.audio.playShutter();
    this.flashAlpha = 1.0;

    // 1. Freeze crisp high-res snapshot & vision frame immediately (0ms delay!)
    this._drawToCanvas(this.snapCtx, this.snapCanvas.width, this.snapCanvas.height);
    if (!this.demoMode) {
      this._drawToCanvas(this.visionCtx, this.visionCanvas.width, this.visionCanvas.height);
    }

    const roundNum = this.currentRound;
    const boxes = this.currentPattern.boxes;

    this.activePolaroid = null;
    this.phase = 'SNAPSHOT';
    this.phaseElapsed = 0;

    // 2. Run full-accuracy mask extraction asynchronously inside the background Web Worker
    //    while the 260ms white camera flash is fading -> ZERO stutter on the main thread!
    this.vision.captureSnapshotAnalysis(this.visionCanvas, now, boxes).then((exactVision) => {
      if (this.phase !== 'SNAPSHOT' || this.currentRound !== roundNum) return;

      const checkBottomEdge =
        this.bottomEdgeMode === 'on' ||
        (this.bottomEdgeMode === 'auto' && (this.demoMode || this.vision.isFullBodyFramed()));

      const evaluation = evaluateSnapshot(exactVision, boxes, {
        checkBottomEdge,
        playerCount: this.playerCount
      });

      const cardCanvas = this.renderer.createPolaroidCard(
        this.snapCanvas,
        evaluation,
        boxes,
        roundNum,
        this.lang
      );

      const tiltRad = (roundNum % 2 === 1 ? -1 : 1) * (2.1 * Math.PI / 180);
      this.activePolaroid = {
        canvas: cardCanvas,
        tiltRad,
        evaluation,
        scoresApplied: false
      };

      this.polaroidHistory.push({
        round: roundNum,
        dataUrl: cardCanvas.toDataURL('image/png'),
        evaluation
      });
    });
  }

  _applySnapshotScores() {
    if (!this.activePolaroid || this.activePolaroid.scoresApplied) return;
    this.activePolaroid.scoresApplied = true;

    const results = this.activePolaroid.evaluation.playerResults;
    const prevScores = [...this.scores];
    let best = 0;
    let worst = 100;

    results.forEach((pr, idx) => {
      this.scores[idx] += pr.score;
      best = Math.max(best, pr.score);
      worst = Math.min(worst, pr.score);
    });

    this._bumpScore(this.el.p1Badge, this.el.p1Val, prevScores[0], this.scores[0]);
    if (this.playerCount === 2) {
      this._bumpScore(this.el.p2Badge, this.el.p2Val, prevScores[1], this.scores[1]);
    }

    this.audio.playScoreReveal(best, worst);

    if (best >= 70) {
      const count = best === 100 ? 70 : 32;
      this.renderer.spawnConfetti(this.canvas.width / 2, this.canvas.height * 0.52, count);
    }
  }

  _bumpScore(badgeEl, valEl, fromVal, toVal) {
    badgeEl.classList.remove('bump');
    void badgeEl.offsetWidth;
    badgeEl.classList.add('bump');
    setTimeout(() => badgeEl.classList.remove('bump'), 300);

    if (fromVal === toVal) {
      valEl.textContent = String(toVal);
      return;
    }
    const start = performance.now();
    const dur = 320;
    const step = (ts) => {
      const t = Math.min(1, (ts - start) / dur);
      const eased = 1 - Math.pow(1 - t, 3);
      valEl.textContent = String(Math.round(fromVal + (toVal - fromVal) * eased));
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  exitToLobbyOrVictory() {
    if (this.polaroidHistory.length > 0 && this.totalRounds === 0) {
      this._finishMatch();
    } else {
      this.showLobby();
    }
  }

  _finishMatch() {
    this.phase = 'VICTORY';
    this.el.hud.classList.add('hidden');
    this.el.patternToast.classList.add('hidden');
    this.el.victoryOverlay.classList.remove('hidden');

    const t = I18N[this.lang];
    this.el.finalP1Num.textContent = String(this.scores[0]);
    this.el.finalP2Num.textContent = String(this.scores[1]);
    this.el.finalP2Card.classList.toggle('hidden', this.playerCount === 1);

    if (this.playerCount === 1) {
      this.el.victoryTitle.textContent = t.soloDone(this.scores[0]);
    } else if (this.scores[0] > this.scores[1]) {
      this.el.victoryTitle.textContent = t.p1Win;
    } else if (this.scores[1] > this.scores[0]) {
      this.el.victoryTitle.textContent = t.p2Win;
    } else {
      this.el.victoryTitle.textContent = t.tie;
    }

    // Populate downloadable Polaroid gallery
    this.el.polaroidGallery.innerHTML = '';
    this.polaroidHistory.forEach((item) => {
      const wrap = document.createElement('div');
      wrap.className = 'gallery-item';
      wrap.title = this.lang === 'fa' ? 'کلیک برای دانلود عکس' : 'Click to download PNG';
      const img = document.createElement('img');
      img.src = item.dataUrl;
      img.alt = `Round ${item.round}`;
      wrap.appendChild(img);
      wrap.addEventListener('click', () => {
        const a = document.createElement('a');
        a.href = item.dataUrl;
        a.download = `dodge-the-x-round-${item.round}.png`;
        a.click();
      });
      this.el.polaroidGallery.appendChild(wrap);
    });

    this.audio.playVictory();
    this.renderer.spawnConfetti(this.canvas.width * 0.3, this.canvas.height * 0.4, 55);
    this.renderer.spawnConfetti(this.canvas.width * 0.7, this.canvas.height * 0.4, 55);
  }

  downloadCollage() {
    if (this.polaroidHistory.length === 0) return;
    const cols = Math.min(2, this.polaroidHistory.length);
    const rows = Math.ceil(this.polaroidHistory.length / cols);
    const cardW = 600;
    const cardH = 400;
    const gap = 28;
    const headerH = 92;

    const c = document.createElement('canvas');
    c.width = cols * cardW + (cols + 1) * gap;
    c.height = headerH + rows * cardH + (rows + 1) * gap;
    const ctx = c.getContext('2d');

    ctx.fillStyle = '#0F172A';
    ctx.fillRect(0, 0, c.width, c.height);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '900 40px "Fredoka", "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const scoreStr = this.playerCount === 2
      ? `DODGE THE X!   •   ${this.scores[0]}  vs  ${this.scores[1]}`
      : `DODGE THE X!   •   SCORE: ${this.scores[0]}`;
    ctx.fillText(scoreStr, c.width / 2, headerH / 2 + 6);

    let loaded = 0;
    this.polaroidHistory.forEach((item, idx) => {
      const img = new Image();
      img.onload = () => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const x = gap + col * (cardW + gap);
        const y = headerH + gap + row * (cardH + gap);
        ctx.drawImage(img, x, y, cardW, cardH);
        loaded++;
        if (loaded === this.polaroidHistory.length) {
          const a = document.createElement('a');
          a.href = c.toDataURL('image/png');
          a.download = `dodge-the-x-collage.png`;
          a.click();
        }
      };
      img.src = item.dataUrl;
    });
  }

  _drawToCanvas(targetCtx, W, H) {
    if (this.demoMode) {
      // Demo simulator renders directly onto visionCanvas; copy if drawing to snapCanvas
      if (targetCtx !== this.visionCtx) {
        targetCtx.drawImage(this.visionCanvas, 0, 0, W, H);
      }
      return;
    }

    const sw = this.video.videoWidth;
    const sh = this.video.videoHeight;
    if (!sw || !sh) return;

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

    targetCtx.save();
    if (this.mirrorCamera) {
      targetCtx.translate(W, 0);
      targetCtx.scale(-1, 1);
    }
    targetCtx.drawImage(this.video, sx, sy, cropW, cropH, 0, 0, W, H);
    targetCtx.restore();
  }

  _loop(now) {
    const dt = Math.min(0.08, Math.max(0.001, (now - this.lastLoopTs) / 1000));
    this.lastLoopTs = now;

    // 1. Submit frames asynchronously to background Web Worker (ZERO main-thread blocking -> locked 60 FPS!)
    const inActiveGame = this.phase === 'INTRO' || this.phase === 'ROUND_ACTIVE' || this.phase === 'SNAPSHOT';
    if (this.cameraReady) {
      if (this.demoMode) {
        const needMasks = this.showLiveOutlines && this.phase !== 'SNAPSHOT';
        this.vision.submitLiveFrame(this.visionCanvas, now, {
          extractMasks: needMasks,
          allowExitGesture: inActiveGame,
          currentBoxes: this.phase === 'ROUND_ACTIVE' && this.currentPattern ? this.currentPattern.boxes : []
        });
      } else if (
        !this.vision.workerBusy &&
        this.video.readyState >= 2 &&
        this.video.currentTime !== this._lastVidTime &&
        (now - this.lastVisionTs >= (this.phase === 'SNAPSHOT' ? 180 : 55))
      ) {
        this._lastVidTime = this.video.currentTime;
        this.lastVisionTs = now;
        this._drawToCanvas(this.visionCtx, this.visionCanvas.width, this.visionCanvas.height);
        const needMasks = this.showLiveOutlines && this.phase !== 'SNAPSHOT';
        this.vision.submitLiveFrame(this.visionCanvas, now, {
          extractMasks: needMasks,
          allowExitGesture: inActiveGame
        });
      }

      // Update Lobby detection indicators
      if (this.phase === 'LOBBY') {
        const players = this.vision.lastFrame.players;
        const p1On = Boolean(players[0]?.present);
        const p2On = Boolean(players[1]?.present);
        this.el.dotP1.classList.toggle('active', p1On);
        this.el.dotP2.classList.toggle('active', p2On);
        const t = I18N[this.lang];
        this.el.detectText.textContent = this.demoMode
          ? t.demoDetected(this.playerCount)
          : t.detected(this.vision.lastFrame.detectedCount, this.playerCount);
      }

      // Update Hands-on-Head exit ring progress
      if (inActiveGame) {
        const prog = this.vision.lastFrame.exitProgress || 0;
        const circ = 119.38;
        this.el.exitRing.style.strokeDashoffset = String(circ * (1 - prog));
        if (prog >= 1) {
          this.vision.resetExitGesture();
          this.exitToLobbyOrVictory();
        }
      }
    }

    // 2. Advance Game State Machine
    this.phaseElapsed += dt;
    if (this.flashAlpha > 0) {
      this.flashAlpha = Math.max(0, this.flashAlpha - dt * 3.8);
    }

    let countdownDisplay = null;

    if (this.phase === 'INTRO') {
      // 3 -> 2 -> 1 -> GO! (0.72s each)
      const stepLen = 0.72;
      const stepIdx = Math.floor(this.phaseElapsed / stepLen);
      const stepProg = (this.phaseElapsed % stepLen) / stepLen;

      if (stepIdx <= 2) {
        const num = 3 - stepIdx;
        if (this.lastSpokenStep !== stepIdx) {
          this.lastSpokenStep = stepIdx;
          this.audio.playCountdown(num);
        }
        countdownDisplay = { text: String(num), progress: stepProg, isGo: false };
      } else if (stepIdx === 3) {
        if (this.lastSpokenStep !== 3) {
          this.lastSpokenStep = 3;
          this.vision.lockInitialPositions();
          this.audio.playGo();
        }
        countdownDisplay = { text: I18N[this.lang].goWord, progress: stepProg, isGo: true };
      } else {
        this._startNextRound();
      }
    } else if (this.phase === 'ROUND_ACTIVE') {
      const remaining = this.roundDuration - this.phaseElapsed;
      if (remaining <= 0) {
        this._captureAndScoreRound(now);
      } else {
        const stepLen = this.roundDuration / 3;
        const stepIdx = Math.min(2, Math.floor(this.phaseElapsed / stepLen));
        const stepProg = (this.phaseElapsed - stepIdx * stepLen) / stepLen;
        const num = 3 - stepIdx;
        if (this.lastSpokenStep !== stepIdx) {
          this.lastSpokenStep = stepIdx;
          this.audio.playCountdown(num);
        }
        countdownDisplay = { text: String(num), progress: stepProg, isGo: false };
      }
    } else if (this.phase === 'SNAPSHOT') {
      if (this.phaseElapsed >= 0.34 && this.activePolaroid && !this.activePolaroid.scoresApplied) {
        this._applySnapshotScores();
      }
      if (this.phaseElapsed >= 2.25 && this.activePolaroid) {
        this._startNextRound();
      }
    }

    // 3. Render Canvas Frame (60fps)
    this.renderer.render({
      videoSource: this.demoMode ? this.visionCanvas : (this.cameraReady ? this.video : null),
      demoMode: this.demoMode,
      mirrorCamera: this.mirrorCamera,
      showLiveOutlines: this.showLiveOutlines,
      visionFrame: this.vision.lastFrame,
      phase: this.phase,
      currentBoxes: this.currentPattern ? this.currentPattern.boxes : null,
      roundElapsed: this.phaseElapsed,
      roundRemaining: this.roundDuration - this.phaseElapsed,
      countdownDisplay,
      activePolaroid: this.activePolaroid,
      snapshotElapsed: this.phaseElapsed,
      flashAlpha: this.flashAlpha
    }, dt);

    requestAnimationFrame((ts) => this._loop(ts));
  }
}

window.addEventListener('DOMContentLoaded', () => {
  const app = new DodgeTheXApp();
  window.__DODGE_APP__ = app;
  app.boot();
});
