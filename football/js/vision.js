/**
 * Async Hand & Head Tracker for Football / Puck Duel!
 * Maps human palm positions smoothly onto Left (Red) & Right (Blue) paddles,
 * tracks player head tops for live AR Winner Crown, and includes an ergonomic
 * 1-Player Full-Frame-to-Left-Half mapping + Demo/Mouse practice fallback!
 */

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

    // Last chosen active hand per slot (for hysteresis so it never flickers between left/right hand)
    this.activeHandSide = ['right', 'left'];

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

        if (msg.type === 'ready') {
          this.ready = true;
          this.delegate = msg.delegate || 'Worker';
          this.modelName = msg.model || '';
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
    if (this.worker && this.ready) {
      this.worker.postMessage({ type: 'config', mode: this.mode });
    }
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
   * Picks the best active palm for a player slot (smartly follows whichever hand is raised
   * or closer to the puck, with hysteresis so switching hands feels completely natural!).
   */
  _pickPaddleTarget(person, slot, puckPos) {
    if (!person) return null;
    const lh = person.leftHand;
    const rh = person.rightHand;
    if (!lh && !rh) return null;

    // Ergonomic mapping for 1P vs Bot: map comfortable central camera zone [0.16..0.84]
    // smoothly across the player's entire Left Half [0.06..0.46] so sitting centered feels awesome!
    const mapPoint = (h) => {
      if (this.mode === 'bot' && slot === 0) {
        const normX = Math.max(0, Math.min(1, (h.x - 0.16) / 0.68));
        const normY = Math.max(0, Math.min(1, (h.y - 0.12) / 0.76));
        return {
          x: 0.065 + normX * 0.405,
          y: 0.09 + normY * 0.82
        };
      }
      // 2P mode: direct 1:1 mirror mapping!
      const minX = slot === 0 ? 0.065 : 0.53;
      const maxX = slot === 0 ? 0.47 : 0.935;
      return {
        x: Math.max(minX, Math.min(maxX, h.x)),
        y: Math.max(0.09, Math.min(0.91, h.y))
      };
    };

    const lRaised = lh && lh.y < person.hipY + 0.08;
    const rRaised = rh && rh.y < person.hipY + 0.08;

    let chosen = null;
    if (lRaised && !rRaised) {
      this.activeHandSide[slot] = 'left';
      chosen = lh;
    } else if (rRaised && !lRaised) {
      this.activeHandSide[slot] = 'right';
      chosen = rh;
    } else if (lh && rh) {
      const lm = mapPoint(lh);
      const rm = mapPoint(rh);
      if (puckPos) {
        const dl = Math.hypot(lm.x - puckPos.x, lm.y - puckPos.y);
        const dr = Math.hypot(rm.x - puckPos.x, rm.y - puckPos.y);
        const cur = this.activeHandSide[slot];
        // Hysteresis margin (0.09) prevents jitter when both hands are equidistant
        if (cur === 'left' && dr + 0.09 < dl) this.activeHandSide[slot] = 'right';
        else if (cur === 'right' && dl + 0.09 < dr) this.activeHandSide[slot] = 'left';
        chosen = this.activeHandSide[slot] === 'left' ? lh : rh;
      } else {
        // Default to higher raised hand
        chosen = lh.y < rh.y ? lh : rh;
      }
    } else {
      chosen = lh || rh;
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

    const res = this._lastWorkerResult;
    if (res) {
      this.state.detectedCount = res.detectedCount || 0;
      this.state.exitProgress = res.exitProgress || 0;

      for (let slot = 0; slot < 2; slot++) {
        const person = res.slots?.[slot] || null;
        this.state.present[slot] = Boolean(person);
        this.state.heads[slot] = person ? person.head : null;
        const target = this._pickPaddleTarget(person, slot, puckPos);
        if (target) this.state.targets[slot] = target;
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
