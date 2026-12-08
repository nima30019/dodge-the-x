/**
 * Async Pose Tracking & Full-Body Multi-Zone Collision Manager for «قِرِش بده!»
 * Converts normalized Pose landmarks from the Web Worker into geometric world-space
 * body hitboxes (Head, Hands/Forearms, Shoulders, Torso/Hips, Legs) for accurate full-body collection!
 */

import { GAME_CONFIG } from './config.js';

const W = GAME_CONFIG.worldWidth;
const H = GAME_CONFIG.worldHeight;

function distToSegmentSq(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1e-4) return wx * wx + wy * wy;
  const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / lenSq));
  const cx = ax + vx * t;
  const cy = ay + vy * t;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy;
}

/**
 * Builds structured geometric collision shapes (circles & capsules) in 1600x900 world space.
 */
export function buildBodyHitboxes(player) {
  if (!player || !player.present || !player.points) return [];
  const p = player.points;
  const toW = (pt) => (pt ? { x: pt.x * W, y: pt.y * H } : null);

  const nose = toW(p.nose);
  const lSh = toW(p.lShoulder);
  const rSh = toW(p.rShoulder);
  const lEl = toW(p.lElbow);
  const rEl = toW(p.rElbow);
  const lHd = toW(p.lHand);
  const rHd = toW(p.rHand);
  const lHp = toW(p.lHip);
  const rHp = toW(p.rHip);
  const lKn = toW(p.lKnee);
  const rKn = toW(p.rKnee);
  const lAn = toW(p.lAnkle);
  const rAn = toW(p.rAnkle);

  const shPx = Math.max(85, (player.shWidth || 0.14) * W);
  const shapes = [];

  // 1. Head circle
  if (nose) {
    shapes.push({ kind: 'circle', zone: 'head', x: nose.x, y: nose.y, r: Math.max(46, shPx * 0.34) });
  }

  // 2. Left & Right Hands + Forearms
  if (lHd) {
    if (lEl) shapes.push({ kind: 'capsule', zone: 'leftHand', ax: lEl.x, ay: lEl.y, bx: lHd.x, by: lHd.y, r: Math.max(36, shPx * 0.24) });
    else shapes.push({ kind: 'circle', zone: 'leftHand', x: lHd.x, y: lHd.y, r: Math.max(42, shPx * 0.28) });
  }
  if (rHd) {
    if (rEl) shapes.push({ kind: 'capsule', zone: 'rightHand', ax: rEl.x, ay: rEl.y, bx: rHd.x, by: rHd.y, r: Math.max(36, shPx * 0.24) });
    else shapes.push({ kind: 'circle', zone: 'rightHand', x: rHd.x, y: rHd.y, r: Math.max(42, shPx * 0.28) });
  }

  // 3. Shoulders
  if (lSh) shapes.push({ kind: 'circle', zone: 'shoulders', x: lSh.x, y: lSh.y, r: Math.max(40, shPx * 0.26) });
  if (rSh) shapes.push({ kind: 'circle', zone: 'shoulders', x: rSh.x, y: rSh.y, r: Math.max(40, shPx * 0.26) });

  // 4. Torso & Hips capsule (for waist swaying / hip dancing!)
  const shMid = lSh && rSh ? { x: (lSh.x + rSh.x) * 0.5, y: (lSh.y + rSh.y) * 0.5 } : (lSh || rSh);
  const hpMid = lHp && rHp ? { x: (lHp.x + rHp.x) * 0.5, y: (lHp.y + rHp.y) * 0.5 } : (lHp || rHp);
  if (shMid && hpMid) {
    shapes.push({ kind: 'capsule', zone: 'torso', ax: shMid.x, ay: shMid.y, bx: hpMid.x, by: hpMid.y, r: Math.max(58, shPx * 0.44) });
  } else if (shMid) {
    shapes.push({ kind: 'circle', zone: 'torso', x: shMid.x, y: shMid.y + 80, r: Math.max(64, shPx * 0.46) });
  }

  // 5. Legs (Knees & Feet)
  if (lHp && lKn) shapes.push({ kind: 'capsule', zone: 'legs', ax: lHp.x, ay: lHp.y, bx: lKn.x, by: lKn.y, r: Math.max(36, shPx * 0.24) });
  if (rHp && rKn) shapes.push({ kind: 'capsule', zone: 'legs', ax: rHp.x, ay: rHp.y, bx: rKn.x, by: rKn.y, r: Math.max(36, shPx * 0.24) });
  if (lKn && lAn) shapes.push({ kind: 'capsule', zone: 'legs', ax: lKn.x, ay: lKn.y, bx: lAn.x, by: lAn.y, r: Math.max(34, shPx * 0.22) });
  if (rKn && rAn) shapes.push({ kind: 'capsule', zone: 'legs', ax: rKn.x, ay: rKn.y, bx: rAn.x, by: rAn.y, r: Math.max(34, shPx * 0.22) });

  return shapes;
}

/**
 * Tests whether any body hitbox intersects an item circle (ix, iy, ir).
 */
export function testBodyItemCollision(hitboxes, ix, iy, ir, hitScale = 1.0) {
  for (const s of hitboxes) {
    const combinedR = (s.r + ir) * hitScale;
    const rSq = combinedR * combinedR;
    if (s.kind === 'circle') {
      const dx = ix - s.x;
      const dy = iy - s.y;
      if (dx * dx + dy * dy <= rSq) return { hit: true, zone: s.zone };
    } else {
      if (distToSegmentSq(ix, iy, s.ax, s.ay, s.bx, s.by) <= rSq) {
        return { hit: true, zone: s.zone };
      }
    }
  }
  return { hit: false, zone: null };
}

export class GhereshVision {
  constructor() {
    this.worker = null;
    this.ready = false;
    this.delegate = 'Worker-XNNPACK';
    this.modelName = '';
    this.mode = '2p'; // '2p' | '1p'
    this.demoMode = false;

    this.workerBusy = false;
    this.lastInferenceMs = 0;
    this.simTime = 0;

    this.state = {
      players: [],
      hitboxes: [[], []],
      detectedCount: 0,
      exitProgress: 0
    };
  }

  async init(onProgress) {
    if (this.ready) return;
    onProgress?.('در حال راه‌اندازی ردیاب کامل بدن (وب‌ورکر ۶۰ فریم)...');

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
          this.delegate = msg.delegate || 'Worker-XNNPACK';
          this.modelName = msg.model || '';
          worker.postMessage({ type: 'config', mode: this.mode });
          resolve();
          return;
        }
        if (msg.type === 'init-error') {
          reject(new Error(msg.error || 'Worker init failed'));
          return;
        }
        if (msg.type === 'frame-result') {
          this.workerBusy = false;
          if (!msg.skipped && msg.result && !msg.result.error) {
            this.lastInferenceMs = msg.result.inferenceMs || this.lastInferenceMs;
            this._applyResult(msg.result);
          }
        }
      };

      worker.onerror = (err) => {
        if (!this.ready) reject(err);
        else console.warn('Gheresh vision worker error:', err);
      };

      worker.postMessage({ type: 'init' });
    });
  }

  _applyResult(res) {
    const players = res.players || [];
    const hitboxes = [[], []];
    for (let i = 0; i < players.length; i++) {
      hitboxes[i] = buildBodyHitboxes(players[i]);
    }
    this.state = {
      players,
      hitboxes,
      detectedCount: res.detectedCount || 0,
      exitProgress: res.exitProgress || 0
    };
  }

  setMode(mode) {
    this.mode = mode === '1p' ? '1p' : '2p';
    if (this.worker && this.ready) {
      this.worker.postMessage({ type: 'config', mode: this.mode });
    }
  }

  setDemoMode(enabled) {
    this.demoMode = enabled;
  }

  lockIdentities() {
    if (this.worker && this.ready) {
      this.worker.postMessage({ type: 'config', lock: true });
    }
  }

  resetExitGesture() {
    this.state.exitProgress = 0;
    if (this.worker && this.ready) {
      this.worker.postMessage({ type: 'config', resetExit: true });
    }
  }

  submitFrame(inputCanvas, ts, allowExitGesture) {
    if (!this.ready || !this.worker || this.workerBusy) return;
    this.workerBusy = true;
    createImageBitmap(inputCanvas)
      .then((bitmap) => {
        if (!this.worker) { bitmap.close(); this.workerBusy = false; return; }
        this.worker.postMessage({ type: 'frame', bitmap, ts, allowExitGesture }, [bitmap]);
      })
      .catch(() => { this.workerBusy = false; });
  }

  /**
   * Energetic Demo Dancer Simulator for camera-free testing (?demo=1)!
   * Animates 1 or 2 dancers grooving to the beat and reaching toward nearby collectibles!
   */
  updateDemo(inputCanvas, dt, activeItems = [], beatPulse = 0) {
    this.simTime += dt;
    const ctx = inputCanvas.getContext('2d');
    const cw = inputCanvas.width;
    const ch = inputCanvas.height;

    // Southern Iranian Neon Party stage backdrop
    const grad = ctx.createLinearGradient(0, 0, 0, ch);
    grad.addColorStop(0, '#140c2e');
    grad.addColorStop(0.55, '#1e1b4b');
    grad.addColorStop(1, '#0c1222');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, cw, ch);

    // Beat-reactive party spotlights
    const drawBeam = (cx, col) => {
      const r = cw * (0.28 + beatPulse * 0.08);
      const g = ctx.createRadialGradient(cx, 0, 10, cx, ch * 0.45, r);
      g.addColorStop(0, col);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, cw, ch);
    };
    drawBeam(cw * 0.25, 'rgba(255, 79, 123, 0.28)');
    drawBeam(cw * 0.75, 'rgba(0, 210, 255, 0.28)');

    const count = this.mode === '1p' ? 1 : 2;
    const players = [];
    const hitboxes = [[], []];

    for (let slot = 0; slot < count; slot++) {
      const homeX = count === 1 ? 0.50 : (slot === 0 ? 0.25 : 0.75);
      // Seek nearest item in this player's zone!
      let targetItem = null;
      let bestDist = Infinity;
      for (const it of activeItems) {
        if (!it.active || it.slot !== slot) continue;
        const d = Math.hypot(it.x / W - homeX, it.y / H - 0.52);
        if (d < bestDist) { bestDist = d; targetItem = it; }
      }

      const sway = Math.sin(this.simTime * 4.4 + slot * 2.1) * 0.055;
      const bounce = Math.abs(Math.sin(this.simTime * 6.5 + slot)) * 0.032;
      const goalX = targetItem ? homeX * 0.45 + (targetItem.x / W) * 0.55 : homeX + sway;
      const cx = Math.max(slot === 0 ? 0.10 : 0.56, Math.min(count === 1 ? 0.90 : (slot === 0 ? 0.44 : 0.90), goalX + sway * 0.35));
      const cy = 0.54 - bounce;

      const reachX = targetItem ? targetItem.x / W : cx + Math.sin(this.simTime * 5 + slot) * 0.12;
      const reachY = targetItem ? targetItem.y / H : 0.40 + Math.cos(this.simTime * 5 + slot) * 0.14;

      const pts = {
        nose: { x: cx, y: cy - 0.22, v: 1 },
        lShoulder: { x: cx - 0.055, y: cy - 0.12, v: 1 },
        rShoulder: { x: cx + 0.055, y: cy - 0.12, v: 1 },
        lElbow: { x: cx - 0.095, y: cy - 0.04, v: 1 },
        rElbow: { x: cx + 0.095, y: cy - 0.04, v: 1 },
        lHand: { x: reachX < cx ? reachX : cx - 0.12, y: reachX < cx ? reachY : cy - 0.14 - Math.sin(this.simTime * 6) * 0.06, v: 1 },
        rHand: { x: reachX >= cx ? reachX : cx + 0.12, y: reachX >= cx ? reachY : cy - 0.14 + Math.sin(this.simTime * 6) * 0.06, v: 1 },
        lHip: { x: cx - 0.042, y: cy + 0.06, v: 1 },
        rHip: { x: cx + 0.042, y: cy + 0.06, v: 1 },
        lKnee: { x: cx - 0.058, y: cy + 0.20, v: 1 },
        rKnee: { x: cx + 0.058, y: cy + 0.20, v: 1 },
        lAnkle: { x: cx - 0.065, y: cy + 0.34, v: 1 },
        rAnkle: { x: cx + 0.065, y: cy + 0.34, v: 1 },
        torsoCenter: { x: cx, y: cy, v: 1 }
      };

      // Draw stylized glowing dancer on demo canvas
      const col = slot === 0 ? 'rgba(255, 165, 190, 0.72)' : 'rgba(140, 232, 255, 0.72)';
      ctx.save();
      ctx.strokeStyle = col;
      ctx.fillStyle = col;
      ctx.lineCap = 'round';
      ctx.lineWidth = ch * 0.048;
      const line = (a, b) => { ctx.beginPath(); ctx.moveTo(a.x * cw, a.y * ch); ctx.lineTo(b.x * cw, b.y * ch); ctx.stroke(); };
      line(pts.lShoulder, pts.lElbow); line(pts.lElbow, pts.lHand);
      line(pts.rShoulder, pts.rElbow); line(pts.rElbow, pts.rHand);
      line(pts.lHip, pts.lKnee); line(pts.lKnee, pts.lAnkle);
      line(pts.rHip, pts.rKnee); line(pts.rKnee, pts.rAnkle);
      // Torso
      ctx.beginPath();
      ctx.roundRect((cx - 0.058) * cw, (cy - 0.13) * ch, 0.116 * cw, 0.22 * ch, 14);
      ctx.fill();
      // Head
      ctx.beginPath();
      ctx.arc(pts.nose.x * cw, pts.nose.y * ch, ch * 0.062, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      const pObj = {
        slot,
        present: true,
        cx,
        cy,
        shWidth: 0.11,
        headH: 0.10,
        crown: { x: cx, y: cy - 0.30, size: 0.14 },
        moveEnergy: 0.55 + beatPulse * 0.25,
        points: pts
      };
      players.push(pObj);
      hitboxes[slot] = buildBodyHitboxes(pObj);
    }

    this.state = {
      players,
      hitboxes,
      detectedCount: count,
      exitProgress: 0
    };
    return this.state;
  }
}
