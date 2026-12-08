/**
 * High-FPS Asynchronous Computer Vision Engine for Dodge the X!
 * Runs MediaPipe PoseLandmarker inside a dedicated Web Worker (vision-worker.js)
 * using zero-copy ImageBitmap transfers so the main UI thread stays locked at 60 FPS!
 * Includes automatic Demo Simulator mode for camera-free testing.
 */

export const PLAYER_COLORS = [
  { id: 0, name: 'P1', hex: '#FF7849', rgb: [255, 120, 73], glow: 'rgba(255, 120, 73, 0.9)' },
  { id: 1, name: 'P2', hex: '#14C9F0', rgb: [20, 201, 240], glow: 'rgba(20, 201, 240, 0.9)' }
];

const SIM_W = 320;
const SIM_H = 180;

export class VisionEngine {
  constructor() {
    this.worker = null;
    this.ready = false;
    this.delegate = 'Worker-XNNPACK';
    this.modelName = 'pose_landmarker_lite.task';
    this.playerCount = 2;
    this.demoMode = false;

    this.workerBusy = false;
    this.reqSeq = 1;
    this.pendingSnapshots = new Map();
    this.lastInferenceMs = 0;

    // Reusable pre-allocated canvas for live player outline (0.2ms drawImage on main thread!)
    this.outlineCanvas = document.createElement('canvas');
    this.outlineCanvas.width = 320;
    this.outlineCanvas.height = 180;
    this.outlineCtx = this.outlineCanvas.getContext('2d');
    this.hasOutline = false;

    this.fullBodyFramed = false;
    this.lastFrame = {
      players: [],
      maskWidth: 320,
      maskHeight: 180,
      exitProgress: 0,
      detectedCount: 0,
      outlineCanvas: null
    };

    // Simulator state for demo mode
    this.simTime = 0;
    this._lastSimTs = 0;
    this.simPlayers = [
      { x: 0.32, y: 0.64, crouch: 0, jump: 0 },
      { x: 0.68, y: 0.64, crouch: 0, jump: 0 }
    ];
    this._simMaskCanvas = document.createElement('canvas');
    this._simMaskCanvas.width = SIM_W;
    this._simMaskCanvas.height = SIM_H;
    this._simMaskCtx = this._simMaskCanvas.getContext('2d', { willReadFrequently: true });
  }

  async init(onProgress) {
    if (this.ready) return;
    onProgress?.('Starting background Vision Worker (60 FPS mode)...');

    return new Promise((resolve, reject) => {
      const worker = new Worker('./js/vision-worker.js');
      this.worker = worker;

      const onMsg = (ev) => {
        const msg = ev.data;
        if (!msg) return;

        if (msg.type === 'progress') {
          onProgress?.(msg.text, msg.pct);
          return;
        }
        if (msg.type === 'ready') {
          this.ready = true;
          this.delegate = msg.delegate || 'Worker-XNNPACK';
          this.modelName = msg.model || this.modelName;
          worker.postMessage({ type: 'config', playerCount: this.playerCount });
          resolve();
          return;
        }

        if (msg.type === 'init-error') {
          reject(new Error(msg.error || 'Vision worker initialization failed'));
          return;
        }

        if (msg.type === 'frame-result') {
          this.workerBusy = false;
          if (!msg.skipped && msg.result && !msg.result.error) {
            this._applyWorkerResult(msg.result);
          }
          return;
        }

        if (msg.type === 'snapshot-result') {
          const resolver = this.pendingSnapshots.get(msg.requestId);
          if (resolver) {
            this.pendingSnapshots.delete(msg.requestId);
            if (msg.result && !msg.result.error) {
              this.lastInferenceMs = msg.result.inferenceMs || this.lastInferenceMs;
              this.fullBodyFramed = Boolean(msg.result.isFullBody);
              resolver(msg.result);
            } else {
              resolver(this.lastFrame);
            }
          }
        }
      };

      worker.onmessage = onMsg;
      worker.onerror = (err) => {
        if (!this.ready) reject(err);
        else console.warn('Vision worker error:', err);
      };

      worker.postMessage({ type: 'init', model: this.modelName });
    });
  }

  _applyWorkerResult(res) {
    this.lastInferenceMs = res.inferenceMs || this.lastInferenceMs;
    this.fullBodyFramed = Boolean(res.isFullBody);

    if (res.outlineRGBA && res.maskWidth && res.maskHeight) {
      if (this.outlineCanvas.width !== res.maskWidth || this.outlineCanvas.height !== res.maskHeight) {
        this.outlineCanvas.width = res.maskWidth;
        this.outlineCanvas.height = res.maskHeight;
      }
      const imgData = new ImageData(res.outlineRGBA, res.maskWidth, res.maskHeight);
      this.outlineCtx.putImageData(imgData, 0, 0);
      this.hasOutline = true;
    } else if (!res.detectedCount) {
      this.outlineCtx.clearRect(0, 0, this.outlineCanvas.width, this.outlineCanvas.height);
      this.hasOutline = false;
    }

    this.lastFrame = {
      players: res.players || [],
      maskWidth: res.maskWidth || 320,
      maskHeight: res.maskHeight || 180,
      exitProgress: res.exitProgress || 0,
      detectedCount: res.detectedCount || 0,
      outlineCanvas: this.hasOutline ? this.outlineCanvas : null
    };
  }

  setPlayerCount(count) {
    this.playerCount = count === 1 ? 1 : 2;
    if (this.worker && this.ready) {
      this.worker.postMessage({ type: 'config', playerCount: this.playerCount });
    }
  }

  setDemoMode(enabled) {
    this.demoMode = enabled;
    this.resetTracking();
  }

  resetTracking() {
    this.hasOutline = false;
    this.outlineCtx.clearRect(0, 0, this.outlineCanvas.width, this.outlineCanvas.height);
    if (this.worker && this.ready) {
      this.worker.postMessage({ type: 'config', reset: true });
    }
  }

  resetExitGesture() {
    this.lastFrame.exitProgress = 0;
    if (this.worker && this.ready) {
      this.worker.postMessage({ type: 'config', resetExit: true });
    }
  }

  lockInitialPositions() {
    if (this.worker && this.ready) {
      this.worker.postMessage({ type: 'config', lockPositions: true });
    }
  }

  isFullBodyFramed() {
    return this.fullBodyFramed;
  }

  /**
   * Non-blocking live frame submission.
   * Never stalls the main thread: skips if the background worker is still busy on the prior frame.
   */
  submitLiveFrame(inputCanvas, timestampMs, opts = {}) {
    const { extractMasks = true, allowExitGesture = false, currentBoxes = [] } = opts;

    if (this.demoMode) {
      this._processDemoFrame(inputCanvas, timestampMs, currentBoxes, extractMasks);
      return;
    }

    if (!this.ready || !this.worker || this.workerBusy) return;
    this.workerBusy = true;

    const reqId = this.reqSeq++;
    createImageBitmap(inputCanvas)
      .then((bitmap) => {
        if (!this.worker) {
          bitmap.close();
          this.workerBusy = false;
          return;
        }
        this.worker.postMessage(
          {
            type: 'frame',
            requestId: reqId,
            bitmap,
            ts: timestampMs,
            extractMasks,
            allowExitGesture
          },
          [bitmap]
        );
      })
      .catch(() => {
        this.workerBusy = false;
      });
  }

  /**
   * High-priority async snapshot analysis (runs in Worker while the 260ms camera flash plays!).
   */
  async captureSnapshotAnalysis(inputCanvas, timestampMs, currentBoxes = []) {
    if (this.demoMode) {
      return this._processDemoFrame(inputCanvas, timestampMs, currentBoxes, true);
    }

    if (!this.ready || !this.worker) {
      return this.lastFrame;
    }

    const bitmap = await createImageBitmap(inputCanvas);
    const reqId = this.reqSeq++;

    return new Promise((resolve) => {
      // Safety timeout so gameplay never stalls even on slow hardware
      const timer = setTimeout(() => {
        if (this.pendingSnapshots.has(reqId)) {
          this.pendingSnapshots.delete(reqId);
          resolve(this.lastFrame);
        }
      }, 1800);

      this.pendingSnapshots.set(reqId, (res) => {
        clearTimeout(timer);
        resolve(res);
      });

      this.worker.postMessage(
        {
          type: 'snapshot',
          requestId: reqId,
          bitmap,
          ts: timestampMs,
          extractMasks: true,
          allowExitGesture: false
        },
        [bitmap]
      );
    });
  }

  /**
   * Camera-free Demo Simulator (60 FPS smooth).
   */
  _processDemoFrame(inputCanvas, timestampMs, currentBoxes, buildOutline) {
    const dt = Math.min(0.05, Math.max(0.001, (timestampMs - (this._lastSimTs || timestampMs)) / 1000));
    this._lastSimTs = timestampMs;
    this.simTime += dt;

    const ctx = inputCanvas.getContext('2d');
    const W = inputCanvas.width;
    const H = inputCanvas.height;

    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#1e293b');
    grad.addColorStop(0.55, '#334155');
    grad.addColorStop(0.56, '#1f2937');
    grad.addColorStop(1, '#111827');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    for (let i = 0; i < 6; i++) {
      ctx.fillRect(i * (W / 5.5), 0, 14, H * 0.28);
    }
    ctx.fillStyle = 'rgba(15,23,42,0.75)';
    ctx.beginPath();
    ctx.roundRect(W * 0.08, H * 0.56, W * 0.84, H * 0.28, 18);
    ctx.fill();

    const lamp = ctx.createRadialGradient(W * 0.92, H * 0.78, 8, W * 0.92, H * 0.78, W * 0.25);
    lamp.addColorStop(0, 'rgba(255, 140, 50, 0.35)');
    lamp.addColorStop(1, 'rgba(255, 140, 50, 0)');
    ctx.fillStyle = lamp;
    ctx.fillRect(0, 0, W, H);

    const mw = SIM_W;
    const mh = SIM_H;
    const mctx = this._simMaskCtx;
    const players = [];

    for (let slot = 0; slot < this.playerCount; slot++) {
      const sp = this.simPlayers[slot];
      const baseHomeX = this.playerCount === 1 ? 0.5 : (slot === 0 ? 0.28 : 0.72);
      let bestX = baseHomeX;
      let wantCrouch = 0;
      let wantJump = 0;

      if (currentBoxes && currentBoxes.length > 0) {
        const lowBoxes = currentBoxes.filter((b) => b.y > 0.65);
        if (lowBoxes.length >= 6) {
          wantJump = 1;
          bestX = slot === 0 ? 0.30 : 0.72;
        } else {
          let bestPenalty = Infinity;
          const minX = slot === 0 ? 0.06 : 0.42;
          const maxX = slot === 0 ? 0.58 : 0.94;
          for (let cx = minX; cx <= maxX; cx += 0.04) {
            for (const crouchOpt of [0, 1]) {
              const bodyTop = crouchOpt ? 0.54 : 0.24;
              const bodyBot = 0.90;
              let pen = Math.abs(cx - baseHomeX) * 0.2;
              for (const b of currentBoxes) {
                const ix = Math.max(0, Math.min(cx + 0.07, b.x + b.w) - Math.max(cx - 0.07, b.x));
                const iy = Math.max(0, Math.min(bodyBot, b.y + b.h) - Math.max(bodyTop, b.y));
                pen += ix * iy * 120;
              }
              if (pen < bestPenalty) {
                bestPenalty = pen;
                bestX = cx;
                wantCrouch = crouchOpt;
              }
            }
          }
        }
      } else {
        bestX = baseHomeX + Math.sin(this.simTime * 1.4 + slot * 2) * 0.05;
      }

      sp.x += (bestX - sp.x) * Math.min(1, dt * 3.8);
      sp.crouch += (wantCrouch - sp.crouch) * Math.min(1, dt * 5.5);
      sp.jump += (wantJump - sp.jump) * Math.min(1, dt * 5.5);

      const jumpOffset = sp.jump * (0.24 + Math.abs(Math.sin(this.simTime * 6 + slot)) * 0.06);
      const feetY = 0.92 - jumpOffset;
      const bodyH = (0.56 - sp.crouch * 0.22);
      const headY = feetY - bodyH;
      const wobble = Math.sin(this.simTime * 5 + slot * 1.7) * 0.012;

      const drawFigure = (targetCtx, tw, th, fillStyle, strokeStyle) => {
        const px = (sp.x + wobble) * tw;
        const pyHead = headY * th;
        const pyShoulder = (headY + bodyH * 0.22) * th;
        const pyHip = (headY + bodyH * 0.58) * th;
        const pyFeet = feetY * th;
        const scale = tw / 640;

        targetCtx.save();
        targetCtx.fillStyle = fillStyle;
        targetCtx.strokeStyle = strokeStyle;
        targetCtx.lineCap = 'round';
        targetCtx.lineJoin = 'round';

        targetCtx.lineWidth = 22 * scale;
        targetCtx.beginPath();
        targetCtx.moveTo(px - 14 * scale, pyHip);
        targetCtx.lineTo(px - (22 + sp.crouch * 12) * scale, pyFeet);
        targetCtx.moveTo(px + 14 * scale, pyHip);
        targetCtx.lineTo(px + (22 + sp.crouch * 12) * scale, pyFeet);
        targetCtx.stroke();

        targetCtx.beginPath();
        targetCtx.roundRect(px - 28 * scale, pyShoulder - 6 * scale, 56 * scale, (pyHip - pyShoulder) + 14 * scale, 16 * scale);
        targetCtx.fill();

        targetCtx.lineWidth = 17 * scale;
        const armWave = Math.sin(this.simTime * 4 + slot) * 14 * scale;
        targetCtx.beginPath();
        targetCtx.moveTo(px - 24 * scale, pyShoulder + 6 * scale);
        targetCtx.lineTo(px - 44 * scale, pyShoulder + 38 * scale + armWave);
        targetCtx.moveTo(px + 24 * scale, pyShoulder + 6 * scale);
        targetCtx.lineTo(px + 44 * scale, pyShoulder + 38 * scale - armWave);
        targetCtx.stroke();

        targetCtx.beginPath();
        targetCtx.arc(px, pyHead, 21 * scale, 0, Math.PI * 2);
        targetCtx.fill();
        targetCtx.restore();
      };

      const bodyColor = slot === 0 ? '#e2e8f0' : '#c084fc';
      drawFigure(ctx, W, H, bodyColor, bodyColor);

      mctx.clearRect(0, 0, mw, mh);
      drawFigure(mctx, mw, mh, '#ffffff', '#ffffff');
      const imgData = mctx.getImageData(0, 0, mw, mh).data;
      const bin = new Uint8Array(mw * mh);
      for (let i = 0; i < mw * mh; i++) bin[i] = imgData[i * 4 + 3] > 60 ? 1 : 0;

      players.push({
        slot,
        color: PLAYER_COLORS[slot],
        present: true,
        cx: sp.x,
        cy: (headY + feetY) * 0.5,
        mask: bin,
        maskWidth: mw,
        maskHeight: mh
      });
    }

    if (buildOutline) {
      if (this.outlineCanvas.width !== mw || this.outlineCanvas.height !== mh) {
        this.outlineCanvas.width = mw;
        this.outlineCanvas.height = mh;
      }
      const rgba = new Uint8ClampedArray(mw * mh * 4);
      for (const p of players) {
        const mask = p.mask;
        const [r, g, b] = p.color.rgb;
        for (let y = 1; y < mh - 1; y++) {
          const row = y * mw;
          for (let x = 1; x < mw - 1; x++) {
            const idx = row + x;
            if (!mask[idx]) continue;
            if (!mask[idx - 1] || !mask[idx + 1] || !mask[idx - mw] || !mask[idx + mw]) {
              const p4 = idx * 4;
              rgba[p4] = r; rgba[p4 + 1] = g; rgba[p4 + 2] = b; rgba[p4 + 3] = 240;
            }
          }
        }
      }
      this.outlineCtx.putImageData(new ImageData(rgba, mw, mh), 0, 0);
      this.hasOutline = true;
    }

    this.fullBodyFramed = true;
    this.lastFrame = {
      players,
      maskWidth: mw,
      maskHeight: mh,
      exitProgress: 0,
      detectedCount: this.playerCount,
      outlineCanvas: this.hasOutline ? this.outlineCanvas : null
    };
    return this.lastFrame;
  }
}
