/**
 * Real-time Computer Vision Engine for Dodge the X!
 * Powered by local MediaPipe Tasks Vision (PoseLandmarker with multi-pose + per-person segmentation masks).
 * Includes persistent 2-player ID tracking, "Hands on Head to Exit" gesture detector,
 * full-body vs desk framing auto-detection, and an optional camera-free Demo Simulator.
 */

import { FilesetResolver, PoseLandmarker } from '../vendor/mediapipe/vision_bundle.mjs';

export const PLAYER_COLORS = [
  { id: 0, name: 'P1', hex: '#FF7849', rgb: [255, 120, 73], glow: 'rgba(255, 120, 73, 0.9)' },
  { id: 1, name: 'P2', hex: '#14C9F0', rgb: [20, 201, 240], glow: 'rgba(20, 201, 240, 0.9)' }
];

const MASK_THRESHOLD = 0.45;
const FALLBACK_W = 320;
const FALLBACK_H = 180;

// Skeleton connections used only if a pose lacks a segmentation mask
const LIMB_PAIRS = [
  [11, 12], [11, 23], [12, 24], [23, 24], // torso
  [11, 13], [13, 15], [12, 14], [14, 16], // arms
  [23, 25], [25, 27], [24, 26], [26, 28]  // legs
];

function computeTorsoCenter(landmarks) {
  const keyIds = [11, 12, 23, 24, 0];
  let sx = 0, sy = 0, wSum = 0;
  for (const id of keyIds) {
    const lm = landmarks[id];
    if (!lm) continue;
    const vis = lm.visibility ?? 0.8;
    if (vis > 0.25) {
      const weight = id === 0 ? 0.5 : 1.0;
      sx += lm.x * weight;
      sy += lm.y * weight;
      wSum += weight;
    }
  }
  if (wSum === 0) {
    // Fallback to average of all landmarks
    for (const lm of landmarks) {
      sx += lm.x;
      sy += lm.y;
    }
    return { x: sx / landmarks.length, y: sy / landmarks.length };
  }
  return { x: sx / wSum, y: sy / wSum };
}

function isHandsOnHead(landmarks) {
  const nose = landmarks[0];
  const lShoulder = landmarks[11];
  const rShoulder = landmarks[12];
  const lWrist = landmarks[15];
  const rWrist = landmarks[16];
  if (!nose || !lShoulder || !rShoulder || !lWrist || !rWrist) return false;

  if ((lWrist.visibility ?? 1) < 0.35 || (rWrist.visibility ?? 1) < 0.35) return false;

  const shoulderMidY = (lShoulder.y + rShoulder.y) * 0.5;
  const shoulderW = Math.max(0.06, Math.hypot(lShoulder.x - rShoulder.x, lShoulder.y - rShoulder.y));
  const headHeight = Math.max(0.05, shoulderMidY - nose.y);

  // Both wrists raised above shoulders & close to the head top/sides
  const lAbove = lWrist.y < shoulderMidY - headHeight * 0.15 && lWrist.y < nose.y + headHeight * 0.45 && lWrist.y > nose.y - headHeight * 2.2;
  const rAbove = rWrist.y < shoulderMidY - headHeight * 0.15 && rWrist.y < nose.y + headHeight * 0.45 && rWrist.y > nose.y - headHeight * 2.2;
  const lCloseX = Math.abs(lWrist.x - nose.x) < shoulderW * 0.95;
  const rCloseX = Math.abs(rWrist.x - nose.x) < shoulderW * 0.95;

  return lAbove && rAbove && lCloseX && rCloseX;
}

function rasterizeFallbackMask(landmarks, w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = '#ffffff';
  ctx.fillStyle = '#ffffff';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const lSh = landmarks[11];
  const rSh = landmarks[12];
  const shoulderPx = lSh && rSh ? Math.hypot((lSh.x - rSh.x) * w, (lSh.y - rSh.y) * h) : w * 0.12;
  const limbW = Math.max(6, shoulderPx * 0.38);

  // Torso polygon
  if (landmarks[11] && landmarks[12] && landmarks[24] && landmarks[23]) {
    ctx.beginPath();
    ctx.moveTo(landmarks[11].x * w, landmarks[11].y * h);
    ctx.lineTo(landmarks[12].x * w, landmarks[12].y * h);
    ctx.lineTo(landmarks[24].x * w, landmarks[24].y * h);
    ctx.lineTo(landmarks[23].x * w, landmarks[23].y * h);
    ctx.closePath();
    ctx.fill();
  }

  // Head circle
  if (landmarks[0]) {
    ctx.beginPath();
    ctx.arc(landmarks[0].x * w, landmarks[0].y * h, Math.max(7, shoulderPx * 0.34), 0, Math.PI * 2);
    ctx.fill();
  }

  // Limbs
  ctx.lineWidth = limbW;
  for (const [a, b] of LIMB_PAIRS) {
    const la = landmarks[a];
    const lb = landmarks[b];
    if (!la || !lb) continue;
    if ((la.visibility ?? 1) < 0.25 || (lb.visibility ?? 1) < 0.25) continue;
    ctx.beginPath();
    ctx.moveTo(la.x * w, la.y * h);
    ctx.lineTo(lb.x * w, lb.y * h);
    ctx.stroke();
  }

  const data = ctx.getImageData(0, 0, w, h).data;
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    out[i] = data[i * 4 + 3] > 80 ? 1 : 0;
  }
  return out;
}

export class VisionEngine {
  constructor() {
    this.landmarker = null;
    this.ready = false;
    this.delegate = 'GPU';
    this.playerCount = 2;
    this.demoMode = false;

    // Persistent tracker state for up to 2 players
    this.trackers = [
      { id: 0, cx: 0.32, cy: 0.58, vx: 0, lastSeen: 0, locked: false },
      { id: 1, cx: 0.68, cy: 0.58, vx: 0, lastSeen: 0, locked: false }
    ];

    // Hands-on-head exit gesture hold timer
    this.exitHoldMs = 0;
    this.exitGraceMs = 0;
    this.lastGestureTs = 0;

    // Full-body framing calibration
    this.anklesVisibleSamples = 0;
    this.totalFramingSamples = 0;

    // Last processed output
    this.lastVideoTimestampMs = 0;
    this.lastFrame = {
      players: [], // array indexed by slot [0..playerCount-1]
      maskWidth: FALLBACK_W,
      maskHeight: FALLBACK_H,
      exitProgress: 0,
      detectedCount: 0
    };

    // Simulator state for demo mode
    this.simTime = 0;
    this.simPlayers = [
      { x: 0.32, y: 0.64, targetX: 0.32, targetY: 0.64, crouch: 0, jump: 0, armsUp: 0 },
      { x: 0.68, y: 0.64, targetX: 0.68, targetY: 0.64, crouch: 0, jump: 0, armsUp: 0 }
    ];
  }

  async init(onProgress) {
    if (this.ready) return;
    onProgress?.('Loading Vision WASM...');
    const vision = await FilesetResolver.forVisionTasks('./vendor/mediapipe/wasm');

    // Use CPU (TFLite XNNPACK SIMD) delegate:
    // On Windows/ANGLE WebGL, GPU PoseLandmarker returns WebGLTexture masks whose
    // getAsFloat32Array() readback can yield all zeros. CPU XNNPACK produces true
    // pixel-accurate Float32Array segmentation masks reliably across all browsers.
    onProgress?.('Initializing Neural Pose & Segmentation (XNNPACK)...');
    this.landmarker = await PoseLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: './models/pose_landmarker_full.task',
        delegate: 'CPU'
      },
      runningMode: 'VIDEO',
      numPoses: 2,
      minPoseDetectionConfidence: 0.30,
      minPosePresenceConfidence: 0.30,
      minTrackingConfidence: 0.30,
      outputSegmentationMasks: true
    });
    this.delegate = 'CPU-XNNPACK';
    this.ready = true;
  }

  setPlayerCount(count) {
    this.playerCount = count === 1 ? 1 : 2;
    this.resetTracking();
  }

  setDemoMode(enabled) {
    this.demoMode = enabled;
    this.resetTracking();
  }

  resetTracking() {
    this.trackers = [
      { id: 0, cx: this.playerCount === 1 ? 0.5 : 0.30, cy: 0.58, vx: 0, lastSeen: 0, locked: false },
      { id: 1, cx: 0.70, cy: 0.58, vx: 0, lastSeen: 0, locked: false }
    ];
    this.exitHoldMs = 0;
    this.exitGraceMs = 0;
    this.anklesVisibleSamples = 0;
    this.totalFramingSamples = 0;
  }

  lockInitialPositions() {
    // Sort currently visible players left-to-right so P1=left(orange), P2=right(blue)
    const active = this.lastFrame.players.filter((p) => p && p.present);
    if (this.playerCount === 2 && active.length === 2) {
      active.sort((a, b) => a.cx - b.cx);
      this.trackers[0].cx = active[0].cx;
      this.trackers[0].cy = active[0].cy;
      this.trackers[0].locked = true;
      this.trackers[1].cx = active[1].cx;
      this.trackers[1].cy = active[1].cy;
      this.trackers[1].locked = true;
    } else if (active.length >= 1) {
      this.trackers[0].cx = active[0].cx;
      this.trackers[0].cy = active[0].cy;
      this.trackers[0].locked = true;
    }
  }

  isFullBodyFramed() {
    if (this.totalFramingSamples < 5) return false;
    return (this.anklesVisibleSamples / this.totalFramingSamples) >= 0.45;
  }

  /**
   * Process one mirrored 16:9 frame.
   * @param {HTMLCanvasElement} inputCanvas - 640x360 mirrored-cropped video frame
   * @param {number} timestampMs - monotonic ms timestamp
   * @param {object} opts - { extractMasks: boolean, allowExitGesture: boolean, currentBoxes: array }
   */
  processFrame(inputCanvas, timestampMs, opts = {}) {
    const { extractMasks = true, allowExitGesture = false, currentBoxes = [] } = opts;

    if (this.demoMode) {
      return this._processDemoFrame(inputCanvas, timestampMs, currentBoxes, allowExitGesture);
    }

    if (!this.ready || !this.landmarker) {
      return this.lastFrame;
    }

    let rawLandmarks = [];
    let rawMasks = []; // array of { data: Float32Array, width, height }

    // MediaPipe VIDEO mode requires strictly monotonically increasing integer timestamps!
    const safeTs = Math.max(Math.floor(timestampMs), this.lastVideoTimestampMs + 1);
    this.lastVideoTimestampMs = safeTs;

    try {
      this.landmarker.detectForVideo(inputCanvas, safeTs, (result) => {
        if (!result || !result.landmarks) return;
        rawLandmarks = result.landmarks;

        if (extractMasks && result.segmentationMasks && result.segmentationMasks.length > 0) {
          for (let i = 0; i < result.segmentationMasks.length; i++) {
            const m = result.segmentationMasks[i];
            if (!m) continue;
            const mw = m.width;
            const mh = m.height;
            // Copy mask data before callback exits (MediaPipe frees MPMask after callback)
            if (m.hasFloat32Array()) {
              rawMasks.push({ data: new Float32Array(m.getAsFloat32Array()), width: mw, height: mh, isFloat: true });
            } else if (m.hasUint8Array()) {
              rawMasks.push({ data: new Uint8Array(m.getAsUint8Array()), width: mw, height: mh, isFloat: false });
            } else {
              // Convert WebGLTexture -> Float32Array
              rawMasks.push({ data: new Float32Array(m.getAsFloat32Array()), width: mw, height: mh, isFloat: true });
            }
          }
        }
      });
    } catch (err) {
      console.warn('MediaPipe detectForVideo error:', err);
      return this.lastFrame;
    }

    // Limit to active playerCount
    const dets = [];
    for (let i = 0; i < Math.min(rawLandmarks.length, this.playerCount); i++) {
      const lm = rawLandmarks[i];
      if (!lm || lm.length < 25) continue;
      const center = computeTorsoCenter(lm);
      dets.push({
        landmarks: lm,
        cx: center.x,
        cy: center.y,
        rawMask: rawMasks[i] || null,
        handsOnHead: isHandsOnHead(lm)
      });

      // Track whether ankles are visible for full-body auto-calibration
      const la = lm[27], ra = lm[28];
      this.totalFramingSamples++;
      if ((la && (la.visibility ?? 0) > 0.5 && la.y < 0.96) || (ra && (ra.visibility ?? 0) > 0.5 && ra.y < 0.96)) {
        this.anklesVisibleSamples++;
      }
    }

    // Assign detections to Player slots (0 = Orange, 1 = Blue)
    const assigned = new Array(this.playerCount).fill(null);

    if (this.playerCount === 1) {
      if (dets.length > 0) {
        assigned[0] = dets[0];
      }
    } else if (dets.length === 2) {
      const t0 = this.trackers[0];
      const t1 = this.trackers[1];
      if (!t0.locked && !t1.locked) {
        // Before lock: simply left = P1, right = P2
        if (dets[0].cx <= dets[1].cx) {
          assigned[0] = dets[0];
          assigned[1] = dets[1];
        } else {
          assigned[0] = dets[1];
          assigned[1] = dets[0];
        }
      } else {
        // Optimal 2x2 nearest-centroid matching
        const costKeep =
          Math.hypot(dets[0].cx - t0.cx, dets[0].cy - t0.cy) +
          Math.hypot(dets[1].cx - t1.cx, dets[1].cy - t1.cy);
        const costSwap =
          Math.hypot(dets[1].cx - t0.cx, dets[1].cy - t0.cy) +
          Math.hypot(dets[0].cx - t1.cx, dets[0].cy - t1.cy);
        if (costKeep <= costSwap) {
          assigned[0] = dets[0];
          assigned[1] = dets[1];
        } else {
          assigned[0] = dets[1];
          assigned[1] = dets[0];
        }
      }
    } else if (dets.length === 1) {
      const d = dets[0];
      const d0 = Math.hypot(d.cx - this.trackers[0].cx, d.cy - this.trackers[0].cy);
      const d1 = Math.hypot(d.cx - this.trackers[1].cx, d.cy - this.trackers[1].cy);
      if (d0 <= d1) {
        assigned[0] = d;
      } else {
        assigned[1] = d;
      }
    }

    // Update trackers smoothly
    for (let slot = 0; slot < this.playerCount; slot++) {
      const det = assigned[slot];
      if (det) {
        const t = this.trackers[slot];
        t.vx = det.cx - t.cx;
        t.cx = t.cx * 0.35 + det.cx * 0.65;
        t.cy = t.cy * 0.35 + det.cy * 0.65;
        t.lastSeen = timestampMs;
      }
    }

    // Build clean mutually-exclusive binary masks (winner-takes-all if 2 masks overlap)
    let maskW = FALLBACK_W;
    let maskH = FALLBACK_H;
    for (let slot = 0; slot < this.playerCount; slot++) {
      if (assigned[slot]?.rawMask) {
        maskW = assigned[slot].rawMask.width;
        maskH = assigned[slot].rawMask.height;
        break;
      }
    }

    const players = [];
    if (extractMasks) {
      const totalPx = maskW * maskH;
      const binMasks = new Array(this.playerCount).fill(null);

      // Prepare per-slot binary masks with automatic skeleton fallback if any mask is empty
      if (this.playerCount === 2 && assigned[0]?.rawMask && assigned[1]?.rawMask &&
          assigned[0].rawMask.width === assigned[1].rawMask.width &&
          assigned[0].rawMask.height === assigned[1].rawMask.height) {
        const m0 = assigned[0].rawMask;
        const m1 = assigned[1].rawMask;
        const b0 = new Uint8Array(totalPx);
        const b1 = new Uint8Array(totalPx);
        const norm0 = m0.isFloat ? 1 : 255;
        const norm1 = m1.isFloat ? 1 : 255;
        let c0 = 0, c1 = 0;
        for (let i = 0; i < totalPx; i++) {
          const p0 = m0.data[i] / norm0;
          const p1 = m1.data[i] / norm1;
          if (p0 >= MASK_THRESHOLD && p0 >= p1) {
            b0[i] = 1;
            c0++;
          } else if (p1 >= MASK_THRESHOLD) {
            b1[i] = 1;
            c1++;
          }
        }
        binMasks[0] = c0 >= 40 ? b0 : rasterizeFallbackMask(assigned[0].landmarks, maskW, maskH);
        binMasks[1] = c1 >= 40 ? b1 : rasterizeFallbackMask(assigned[1].landmarks, maskW, maskH);
      } else {
        for (let slot = 0; slot < this.playerCount; slot++) {
          const det = assigned[slot];
          if (!det) continue;
          if (det.rawMask && det.rawMask.width === maskW && det.rawMask.height === maskH) {
            const b = new Uint8Array(totalPx);
            const norm = det.rawMask.isFloat ? 1 : 255;
            let count = 0;
            for (let i = 0; i < totalPx; i++) {
              if (det.rawMask.data[i] / norm >= MASK_THRESHOLD) {
                b[i] = 1;
                count++;
              }
            }
            binMasks[slot] = count >= 40 ? b : rasterizeFallbackMask(det.landmarks, maskW, maskH);
          } else {
            binMasks[slot] = rasterizeFallbackMask(det.landmarks, maskW, maskH);
          }
        }
      }

      for (let slot = 0; slot < this.playerCount; slot++) {
        const det = assigned[slot];
        players.push({
          slot,
          color: PLAYER_COLORS[slot],
          present: Boolean(det),
          cx: det ? det.cx : this.trackers[slot].cx,
          cy: det ? det.cy : this.trackers[slot].cy,
          landmarks: det ? det.landmarks : null,
          mask: binMasks[slot],
          maskWidth: maskW,
          maskHeight: maskH
        });
      }
    } else {
      for (let slot = 0; slot < this.playerCount; slot++) {
        const det = assigned[slot];
        const prev = this.lastFrame.players[slot];
        players.push({
          slot,
          color: PLAYER_COLORS[slot],
          present: Boolean(det),
          cx: det ? det.cx : this.trackers[slot].cx,
          cy: det ? det.cy : this.trackers[slot].cy,
          landmarks: det ? det.landmarks : null,
          mask: prev ? prev.mask : null,
          maskWidth: prev ? prev.maskWidth : maskW,
          maskHeight: prev ? prev.maskHeight : maskH
        });
      }
    }

    // Update "Hands on head to exit" gesture progress
    const anyHandsOnHead = allowExitGesture && dets.some((d) => d.handsOnHead);
    const dt = this.lastGestureTs ? Math.min(120, Math.max(0, timestampMs - this.lastGestureTs)) : 16;
    this.lastGestureTs = timestampMs;

    if (anyHandsOnHead) {
      this.exitHoldMs += dt;
      this.exitGraceMs = 220;
    } else if (this.exitGraceMs > 0) {
      this.exitGraceMs -= dt;
    } else {
      this.exitHoldMs = Math.max(0, this.exitHoldMs - dt * 2.2);
    }

    const exitProgress = Math.min(1, this.exitHoldMs / 1500);

    this.lastFrame = {
      players,
      maskWidth: maskW,
      maskHeight: maskH,
      exitProgress,
      detectedCount: dets.length
    };
    return this.lastFrame;
  }

  /**
   * Camera-free Demo Simulator: renders animated stylized players onto inputCanvas
   * and produces real pixel-accurate segmentation masks so the entire game, scoring,
   * red edge bars, outlines, and Polaroid gallery run 100% faithfully without a webcam.
   */
  _processDemoFrame(inputCanvas, timestampMs, currentBoxes, allowExitGesture) {
    const dt = Math.min(0.05, (timestampMs - (this._lastSimTs || timestampMs)) / 1000);
    this._lastSimTs = timestampMs;
    this.simTime += dt;

    const ctx = inputCanvas.getContext('2d');
    const W = inputCanvas.width;
    const H = inputCanvas.height;

    // Draw stylized living room studio backdrop
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#1e293b');
    grad.addColorStop(0.55, '#334155');
    grad.addColorStop(0.56, '#1f2937');
    grad.addColorStop(1, '#111827');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Subtle ceiling beams & sofa silhouette to resemble a cozy living room
    ctx.fillStyle = 'rgba(255,255,255,0.04)';
    for (let i = 0; i < 6; i++) {
      ctx.fillRect(i * (W / 5.5), 0, 14, H * 0.28);
    }
    ctx.fillStyle = 'rgba(15,23,42,0.75)';
    ctx.beginPath();
    ctx.roundRect(W * 0.08, H * 0.56, W * 0.84, H * 0.28, 18);
    ctx.fill();

    // Warm floor glow
    const lamp = ctx.createRadialGradient(W * 0.92, H * 0.78, 8, W * 0.92, H * 0.78, W * 0.25);
    lamp.addColorStop(0, 'rgba(255, 140, 50, 0.35)');
    lamp.addColorStop(1, 'rgba(255, 140, 50, 0)');
    ctx.fillStyle = lamp;
    ctx.fillRect(0, 0, W, H);

    // Choose smart target spots avoiding boxes (with occasional funny graze!)
    const mw = FALLBACK_W;
    const mh = FALLBACK_H;
    const players = [];

    for (let slot = 0; slot < this.playerCount; slot++) {
      const sp = this.simPlayers[slot];
      const baseHomeX = this.playerCount === 1 ? 0.5 : (slot === 0 ? 0.28 : 0.72);
      let bestX = baseHomeX;
      let wantCrouch = 0;
      let wantJump = 0;

      if (currentBoxes && currentBoxes.length > 0) {
        // Detect if floor-is-lava
        const lowBoxes = currentBoxes.filter((b) => b.y > 0.65);
        if (lowBoxes.length >= 6) {
          wantJump = 1;
          bestX = slot === 0 ? 0.30 : 0.72;
        } else {
          // Sample candidate X spots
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

      const speed = 3.6;
      sp.x += (bestX - sp.x) * Math.min(1, dt * speed);
      sp.crouch += (wantCrouch - sp.crouch) * Math.min(1, dt * 5);
      sp.jump += (wantJump - sp.jump) * Math.min(1, dt * 5);

      const jumpOffset = sp.jump * (0.24 + Math.abs(Math.sin(this.simTime * 6 + slot)) * 0.06);
      const feetY = 0.92 - jumpOffset;
      const bodyH = (0.56 - sp.crouch * 0.22);
      const headY = feetY - bodyH;
      const wobble = Math.sin(this.simTime * 5 + slot * 1.7) * 0.012;

      // Draw stylized human on inputCanvas AND rasterize matching binary mask
      const maskCanvas = document.createElement('canvas');
      maskCanvas.width = mw;
      maskCanvas.height = mh;
      const mctx = maskCanvas.getContext('2d');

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

        // Legs
        targetCtx.lineWidth = 22 * scale;
        targetCtx.beginPath();
        targetCtx.moveTo(px - 14 * scale, pyHip);
        targetCtx.lineTo(px - (22 + sp.crouch * 12) * scale, pyFeet);
        targetCtx.moveTo(px + 14 * scale, pyHip);
        targetCtx.lineTo(px + (22 + sp.crouch * 12) * scale, pyFeet);
        targetCtx.stroke();

        // Torso hoodie
        targetCtx.beginPath();
        targetCtx.roundRect(px - 28 * scale, pyShoulder - 6 * scale, 56 * scale, (pyHip - pyShoulder) + 14 * scale, 16 * scale);
        targetCtx.fill();

        // Arms
        targetCtx.lineWidth = 17 * scale;
        const armWave = Math.sin(this.simTime * 4 + slot) * 14 * scale;
        targetCtx.beginPath();
        targetCtx.moveTo(px - 24 * scale, pyShoulder + 6 * scale);
        targetCtx.lineTo(px - 44 * scale, pyShoulder + 38 * scale + armWave);
        targetCtx.moveTo(px + 24 * scale, pyShoulder + 6 * scale);
        targetCtx.lineTo(px + 44 * scale, pyShoulder + 38 * scale - armWave);
        targetCtx.stroke();

        // Head
        targetCtx.beginPath();
        targetCtx.arc(px, pyHead, 21 * scale, 0, Math.PI * 2);
        targetCtx.fill();
        targetCtx.restore();
      };

      const bodyColor = slot === 0 ? '#e2e8f0' : '#c084fc';
      drawFigure(ctx, W, H, bodyColor, bodyColor);
      drawFigure(mctx, mw, mh, '#ffffff', '#ffffff');

      const imgData = mctx.getImageData(0, 0, mw, mh).data;
      const bin = new Uint8Array(mw * mh);
      for (let i = 0; i < mw * mh; i++) {
        bin[i] = imgData[i * 4 + 3] > 60 ? 1 : 0;
      }

      players.push({
        slot,
        color: PLAYER_COLORS[slot],
        present: true,
        cx: sp.x,
        cy: (headY + feetY) * 0.5,
        landmarks: null,
        mask: bin,
        maskWidth: mw,
        maskHeight: mh
      });
    }

    this.lastFrame = {
      players,
      maskWidth: mw,
      maskHeight: mh,
      exitProgress: 0,
      detectedCount: this.playerCount
    };
    return this.lastFrame;
  }
}
