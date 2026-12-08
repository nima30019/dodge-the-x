/**
 * Async Hand & Head Tracker for Football / Puck Duel!
 * Maps human palm positions smoothly onto Left (Red) & Right (Blue) paddles,
 * tracks player head tops for live AR Winner Crown, and includes an ergonomic
 * 1-Player Full-Frame-to-Left-Half mapping + Demo/Mouse practice fallback!
 */

/**
 * Adaptive 1-Euro Filter (Apple Vision / XR industry standard):
 *  - When hand is still -> ultra-smooth, zero jitter!
 *  - When hand slaps fast -> zero lag, instant 1:1 tracking!
 */
class OneEuro2D {
  constructor(minCutoff = 2.2, beta = 14.0, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.x = null;
    this.y = null;
    this.dx = 0;
    this.dy = 0;
    this.lastTs = 0;
  }

  _alpha(dt, cutoff) {
    const tau = 1 / (2 * Math.PI * cutoff);
    return 1 / (1 + tau / dt);
  }

  reset() {
    this.x = null;
    this.y = null;
    this.dx = 0;
    this.dy = 0;
    this.lastTs = 0;
  }

  filter(nx, ny, tsMs) {
    if (this.x === null) {
      this.x = nx;
      this.y = ny;
      this.lastTs = tsMs;
      return { x: nx, y: ny };
    }
    const dt = Math.max(0.004, Math.min(0.12, (tsMs - this.lastTs) / 1000));
    this.lastTs = tsMs;

    const rawDx = (nx - this.x) / dt;
    const rawDy = (ny - this.y) / dt;
    const aD = this._alpha(dt, this.dCutoff);
    this.dx = this.dx + aD * (rawDx - this.dx);
    this.dy = this.dy + aD * (rawDy - this.dy);

    const speed = Math.hypot(this.dx, this.dy);
    const cutoff = this.minCutoff + this.beta * speed;
    const a = this._alpha(dt, cutoff);

    this.x = this.x + a * (nx - this.x);
    this.y = this.y + a * (ny - this.y);
    return { x: this.x, y: this.y };
  }
}

export class FootballVision {
  constructor() {
    this.worker = null;
    this.ready = false;
    this.delegate = 'Worker-GPU';
    this.modelName = '';
    this.mode = 'bot'; // 'bot' | '2p'
    this.demoMode = false;

    this.workerBusy = false;
    this.lastInferenceMs = 0;

    // Last chosen active hand per slot + adaptive One-Euro filters (zero jitter + zero lag!)
    this.activeHandSide = ['right', 'left'];
    this.filters = [new OneEuro2D(2.6, 22.0), new OneEuro2D(2.6, 22.0)];
    this._lastProcessedSeq = -1;
    this._prevHands = [{ left: null, right: null }, { left: null, right: null }];
    this._handEnergy = [{ left: 0, right: 0 }, { left: 0, right: 0 }];
    this._lastSeenMs = [0, 0];

    // Output snapshot for main thread
    this.state = {
      detectedCount: 0,
      exitProgress: 0,
      // Raw normalized target paddle positions (or null if hand not seen)
      targets: [null, null],
      // Head positions for AR Crown on victory!
      heads: [null, null],
      present: [false, false]
    };

    // Demo simulator state
    this.simTime = 0;
    this.pointerTarget = null; // In demo mode, mouse/touch can also control P1 paddle!
  }

  async init(onProgress) {
    if (this.ready) return;
    onProgress?.('در حال راه‌اندازی موتور ردیابی دست در پس‌زمینه...');

    return new Promise((resolve, reject) => {
      const worker = new Worker('./js/vision-worker.js');
      this.worker = worker;

      worker.onmessage = (ev) => {
        const msg = ev.data;
        if (!msg) return;

        if (msg.type === 'progress') {
          onProgress?.(msg.text, msg.pct);
          return;
        }
        if (msg.type === 'ready') {
          this.ready = true;
          this.delegate = msg.delegate || 'Worker';
          this.modelName = msg.model || '';
          this.lastInferenceMs = msg.warmupMs || 0;
          worker.postMessage({ type: 'config', mode: this.mode });
          resolve();
          return;
        }
        if (msg.type === 'init-error') {
          reject(new Error(msg.error || 'Vision worker init failed'));
          return;
        }
        if (msg.type === 'frame-result') {
          this.workerBusy = false;
          if (!msg.skipped && msg.result && !msg.result.error) {
            this._lastWorkerResult = msg.result;
            this.lastInferenceMs = msg.result.inferenceMs || this.lastInferenceMs;
          }
        }
      };

      worker.onerror = (err) => {
        if (!this.ready) reject(err);
        else console.warn('Football vision worker error:', err);
      };

      worker.postMessage({ type: 'init' });
    });
  }

  setMode(mode) {
    this.mode = mode === '2p' ? '2p' : 'bot';
    this.resetTracking();
    if (this.worker && this.ready) {
      this.worker.postMessage({ type: 'config', mode: this.mode });
    }
  }

  resetTracking() {
    this.filters[0].reset();
    this.filters[1].reset();
    this._prevHands = [{ left: null, right: null }, { left: null, right: null }];
    this._handEnergy = [{ left: 0, right: 0 }, { left: 0, right: 0 }];
    this._lastSeenMs = [0, 0];
  }

  setDemoMode(enabled) {
    this.demoMode = enabled;
  }

  resetExitGesture() {
    this.state.exitProgress = 0;
    if (this.worker && this.ready) {
      this.worker.postMessage({ type: 'config', resetExit: true });
    }
  }

  setPointerTarget(nx, ny) {
    this.pointerTarget = nx === null ? null : { x: nx, y: ny };
  }

  /**
   * Picks the best active fist/palm for a player slot using 1:1 DIRECT screen coordinates
   * so the paddle locks pixel-for-pixel directly on top of your real fist!
   * Tracks elevation + recent hand motion energy so a raised active arm NEVER snaps down
   * to a passively hanging hand at the hip!
   */
  _pickPaddleTarget(person, slot, puckPos) {
    if (!person) return null;
    const lh = person.leftHand;
    const rh = person.rightHand;
    if (!lh && !rh) return null;

    // Update smoothed motion energy for each hand (distinguishes active playing arm vs hanging arm)
    const prev = this._prevHands[slot];
    const energy = this._handEnergy[slot];
    for (const [side, h] of [['left', lh], ['right', rh]]) {
      if (h && prev[side]) {
        const step = Math.hypot(h.x - prev[side].x, h.y - prev[side].y);
        energy[side] = energy[side] * 0.72 + Math.min(0.18, step) * 0.28;
      } else {
        energy[side] *= 0.75;
      }
      prev[side] = h ? { x: h.x, y: h.y } : null;
    }

    // 1:1 direct screen mapping (clamped cleanly to each player's half of the court!)
    const minX = slot === 0 ? 0.062 : 0.542;
    const maxX = slot === 0 ? 0.458 : 0.938;
    const mapPoint = (h) => ({
      x: Math.max(minX, Math.min(maxX, h.x)),
      y: Math.max(0.09, Math.min(0.91, h.y))
    });

    const hipY = person.hipY ?? 0.90;
    const shY = person.shoulderY ?? 0.45;
    const isBotSlot = slot === 0 && this.mode === 'bot';

    // Generous court-half reach check (especially in 1P bot mode so reaching near center never drops your active arm!)
    const inReach = (h) => {
      if (!h || h.y > 0.96) return false;
      if (isBotSlot) return h.x <= 0.74;
      return slot === 0 ? h.x <= 0.58 : h.x >= 0.42;
    };

    const scoreHand = (h, side) => {
      if (!h) return -999;
      let score = 0;
      const raised = h.y < hipY - 0.04;
      const chestHigh = h.y < shY + 0.24;
      if (inReach(h)) score += 1.4;
      if (raised) score += 1.5;
      if (chestHigh) score += 0.55;
      // Reward higher hand slightly & strongly reward actively moving hand
      score += (1 - Math.max(0, Math.min(1, h.y))) * 0.65;
      score += energy[side] * 26.0;
      // Confidence bonus so a clear visible wrist beats a low-confidence occluded guess
      score += (h.vis ?? 0.5) * 0.45;
      // Sticky hysteresis to prevent rapid hand flipping
      if (this.activeHandSide[slot] === side) score += 0.42;
      // Only break ties by puck proximity when the hand is actually raised/active!
      if (puckPos && raised) {
        const mp = mapPoint(h);
        const d = Math.hypot(mp.x - puckPos.x, mp.y - puckPos.y);
        score += Math.max(0, 0.55 - d) * 0.7;
      }
      return score;
    };

    let chosen = null;
    if (lh && rh) {
      const sl = scoreHand(lh, 'left');
      const sr = scoreHand(rh, 'right');
      if (sl >= sr) {
        this.activeHandSide[slot] = 'left';
        chosen = lh;
      } else {
        this.activeHandSide[slot] = 'right';
        chosen = rh;
      }
    } else if (lh) {
      this.activeHandSide[slot] = 'left';
      chosen = lh;
    } else {
      this.activeHandSide[slot] = 'right';
      chosen = rh;
    }

    return chosen ? mapPoint(chosen) : null;
  }

  /**
   * Submits live video frame to Worker & refreshes target positions (0ms main-thread block!).
   */
  update(inputCanvas, ts, { allowExitGesture = false, puckPos = null, dt = 0.016 } = {}) {
    if (this.demoMode) {
      this._updateDemo(inputCanvas, dt, puckPos);
      return this.state;
    }

    if (this.ready && this.worker && !this.workerBusy) {
      this.workerBusy = true;
      createImageBitmap(inputCanvas)
        .then((bitmap) => {
          if (!this.worker) {
            bitmap.close();
            this.workerBusy = false;
            return;
          }
          this.worker.postMessage({ type: 'frame', bitmap, ts, allowExitGesture }, [bitmap]);
        })
        .catch(() => {
          this.workerBusy = false;
        });
    }

    this.refreshFromLatest(puckPos);
    return this.state;
  }

  refreshFromLatest(puckPos = null) {
    const res = this._lastWorkerResult;
    if (!res) return this.state;

    // Run One-Euro filter EXACTLY ONCE per real worker inference result (never 5x on duplicate frames!)
    if (res.seq === this._lastProcessedSeq) {
      return this.state;
    }
    this._lastProcessedSeq = res.seq;

    const sampleTs = res.ts || performance.now();
    this.state.detectedCount = res.detectedCount || 0;
    this.state.exitProgress = res.exitProgress || 0;

    for (let slot = 0; slot < 2; slot++) {
      const person = res.slots?.[slot] || null;
      this.state.present[slot] = Boolean(person);
      this.state.heads[slot] = person ? person.head : null;
      const rawTarget = this._pickPaddleTarget(person, slot, puckPos);
      if (rawTarget) {
        // If hand was lost for >450ms, reset filter so paddle snaps cleanly without stale velocity
        if (this._lastSeenMs[slot] && (sampleTs - this._lastSeenMs[slot]) > 450) {
          this.filters[slot].reset();
        }
        this._lastSeenMs[slot] = sampleTs;
        this.state.targets[slot] = this.filters[slot].filter(rawTarget.x, rawTarget.y, sampleTs);
      } else if (this._lastSeenMs[slot] && (sampleTs - this._lastSeenMs[slot]) > 350) {
        this.state.targets[slot] = null;
      }
    }
    return this.state;
  }

  /**
   * Camera-free Demo mode (supports mouse/touch control for P1 OR auto-play AI!)
   */
  _updateDemo(inputCanvas, dt, puckPos) {
    this.simTime += dt;
    const ctx = inputCanvas.getContext('2d');
    const W = inputCanvas.width;
    const H = inputCanvas.height;

    // Stylized cozy living-room studio backdrop
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#17253d');
    grad.addColorStop(0.65, '#1e293b');
    grad.addColorStop(1, '#0f172a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Subtle stadium spotlights
    const drawSpot = (cx, color) => {
      const g = ctx.createRadialGradient(cx, 0, 10, cx, H * 0.5, W * 0.45);
      g.addColorStop(0, color);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    };
    drawSpot(W * 0.25, 'rgba(255, 87, 51, 0.16)');
    drawSpot(W * 0.75, 'rgba(20, 184, 240, 0.16)');

    // Draw stylized human silhouette(s)
    const p1x = this.pointerTarget
      ? Math.max(0.08, Math.min(0.46, this.pointerTarget.x))
      : (puckPos && puckPos.x < 0.54 ? Math.max(0.11, Math.min(0.42, puckPos.x - 0.03)) : 0.20 + Math.sin(this.simTime * 2.1) * 0.05);
    const p1y = this.pointerTarget
      ? Math.max(0.10, Math.min(0.90, this.pointerTarget.y))
      : (puckPos ? Math.max(0.18, Math.min(0.82, puckPos.y + Math.sin(this.simTime * 3.2) * 0.04)) : 0.5);

    const drawSimPlayer = (cx, handX, handY, shirtColor) => {
      ctx.save();
      ctx.fillStyle = shirtColor;
      ctx.strokeStyle = shirtColor;
      ctx.lineCap = 'round';
      // Head
      ctx.beginPath();
      ctx.arc(cx * W, H * 0.36, H * 0.085, 0, Math.PI * 2);
      ctx.fill();
      // Torso
      ctx.beginPath();
      ctx.roundRect((cx - 0.065) * W, H * 0.46, 0.13 * W, H * 0.44, 16);
      ctx.fill();
      // Active arm reaching to paddle
      ctx.lineWidth = H * 0.055;
      ctx.beginPath();
      ctx.moveTo(cx * W, H * 0.52);
      ctx.lineTo(handX * W, handY * H);
      ctx.stroke();
      ctx.restore();
    };

    drawSimPlayer(0.24, p1x, p1y, 'rgba(241, 245, 249, 0.55)');

    let p2Target = null;
    if (this.mode === '2p') {
      const p2x = puckPos && puckPos.x > 0.46 ? Math.max(0.58, Math.min(0.89, puckPos.x + 0.03)) : 0.78 + Math.cos(this.simTime * 1.9) * 0.05;
      const p2y = puckPos ? Math.max(0.18, Math.min(0.82, puckPos.y + Math.cos(this.simTime * 2.7) * 0.06)) : 0.5;
      drawSimPlayer(0.76, p2x, p2y, 'rgba(186, 230, 253, 0.55)');
      p2Target = { x: p2x, y: p2y };
    }

    this.state.detectedCount = this.mode === '2p' ? 2 : 1;
    this.state.exitProgress = 0;
    this.state.present = [true, this.mode === '2p'];
    this.state.targets = [{ x: p1x, y: p1y }, p2Target];
    this.state.heads = [
      { x: 0.24, y: 0.22, size: 0.16 },
      this.mode === '2p' ? { x: 0.76, y: 0.22, size: 0.16 } : null
    ];
  }
}
