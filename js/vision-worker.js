/**
 * Dedicated Classic Web Worker for MediaPipe PoseLandmarker (CPU-XNNPACK).
 * Runs ALL neural pose detection, per-person segmentation mask extraction,
 * persistent 2-player tracking, hands-on-head gesture detection, AND fast
 * RGBA silhouette contour generation completely OFF the main UI thread!
 *
 * Result: Main thread stays locked at a silky-smooth 60 FPS with ZERO stutter.
 */

/* global importScripts, Vision, OffscreenCanvas */

importScripts('../vendor/mediapipe/vision_bundle.js');
importScripts('../vendor/mediapipe/model-loader.js');

const PLAYER_COLORS = [
  { id: 0, name: 'P1', hex: '#FF7849', rgb: [255, 120, 73] },
  { id: 1, name: 'P2', hex: '#14C9F0', rgb: [20, 201, 240] }
];

const MASK_THRESHOLD = 0.45;
const LIMB_PAIRS = [
  [11, 12], [11, 23], [12, 24], [23, 24],
  [11, 13], [13, 15], [12, 14], [14, 16],
  [23, 25], [25, 27], [24, 26], [26, 28]
];

let landmarker = null;
let ready = false;
let playerCount = 2;
let lastVideoTs = 0;

let offscreen = null;
let offCtx = null;
let fallbackCanvas = null;
let fallbackCtx = null;

let trackers = [
  { id: 0, cx: 0.30, cy: 0.58, lastSeen: 0, locked: false },
  { id: 1, cx: 0.70, cy: 0.58, lastSeen: 0, locked: false }
];

let exitHoldMs = 0;
let exitGraceMs = 0;
let lastGestureTs = 0;
let anklesVisibleSamples = 0;
let totalFramingSamples = 0;

function ensureOffscreen(w, h) {
  if (!offscreen || offscreen.width !== w || offscreen.height !== h) {
    offscreen = new OffscreenCanvas(w, h);
    offCtx = offscreen.getContext('2d', { willReadFrequently: true });
  }
}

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
    for (const lm of landmarks) { sx += lm.x; sy += lm.y; }
    return { x: sx / landmarks.length, y: sy / landmarks.length };
  }
  return { x: sx / wSum, y: sy / wSum };
}

function isHandsOnHead(landmarks) {
  const nose = landmarks[0];
  const lSh = landmarks[11];
  const rSh = landmarks[12];
  const lWr = landmarks[15];
  const rWr = landmarks[16];
  if (!nose || !lSh || !rSh || !lWr || !rWr) return false;
  if ((lWr.visibility ?? 1) < 0.35 || (rWr.visibility ?? 1) < 0.35) return false;

  const shMidY = (lSh.y + rSh.y) * 0.5;
  const shW = Math.max(0.06, Math.hypot(lSh.x - rSh.x, lSh.y - rSh.y));
  const headH = Math.max(0.05, shMidY - nose.y);

  const lAbove = lWr.y < shMidY - headH * 0.15 && lWr.y < nose.y + headH * 0.45 && lWr.y > nose.y - headH * 2.2;
  const rAbove = rWr.y < shMidY - headH * 0.15 && rWr.y < nose.y + headH * 0.45 && rWr.y > nose.y - headH * 2.2;
  return lAbove && rAbove && Math.abs(lWr.x - nose.x) < shW * 0.95 && Math.abs(rWr.x - nose.x) < shW * 0.95;
}

function rasterizeFallbackMask(landmarks, w, h) {
  if (!fallbackCanvas || fallbackCanvas.width !== w || fallbackCanvas.height !== h) {
    fallbackCanvas = new OffscreenCanvas(w, h);
    fallbackCtx = fallbackCanvas.getContext('2d', { willReadFrequently: true });
  }
  const ctx = fallbackCtx;
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = '#ffffff';
  ctx.fillStyle = '#ffffff';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const lSh = landmarks[11];
  const rSh = landmarks[12];
  const shPx = lSh && rSh ? Math.hypot((lSh.x - rSh.x) * w, (lSh.y - rSh.y) * h) : w * 0.12;
  const limbW = Math.max(6, shPx * 0.38);

  if (landmarks[11] && landmarks[12] && landmarks[24] && landmarks[23]) {
    ctx.beginPath();
    ctx.moveTo(landmarks[11].x * w, landmarks[11].y * h);
    ctx.lineTo(landmarks[12].x * w, landmarks[12].y * h);
    ctx.lineTo(landmarks[24].x * w, landmarks[24].y * h);
    ctx.lineTo(landmarks[23].x * w, landmarks[23].y * h);
    ctx.closePath();
    ctx.fill();
  }
  if (landmarks[0]) {
    ctx.beginPath();
    ctx.arc(landmarks[0].x * w, landmarks[0].y * h, Math.max(7, shPx * 0.34), 0, Math.PI * 2);
    ctx.fill();
  }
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

/**
 * Super-fast 4-neighbor contour RGBA builder inside the Worker!
 * Zero main-thread CPU cost!
 */
function buildLiveOutlineRGBA(players, mw, mh) {
  const rgba = new Uint8ClampedArray(mw * mh * 4);
  const w1 = mw - 1;
  const h1 = mh - 1;

  for (const p of players) {
    if (!p || !p.present || !p.mask) continue;
    const mask = p.mask;
    const [r, g, b] = p.color.rgb;

    for (let y = 1; y < h1; y++) {
      const row = y * mw;
      for (let x = 1; x < w1; x++) {
        const idx = row + x;
        if (!mask[idx]) continue;
        // Fast 4-neighbor (distance 2) boundary check for crisp 2px outline
        const isEdge =
          !mask[idx - 1] || !mask[idx + 1] || !mask[idx - mw] || !mask[idx + mw] ||
          (x > 1 && !mask[idx - 2]) || (x < w1 - 1 && !mask[idx + 2]) ||
          (y > 1 && !mask[idx - mw * 2]) || (y < h1 - 1 && !mask[idx + mw * 2]);
        if (isEdge) {
          const p4 = idx * 4;
          rgba[p4] = r;
          rgba[p4 + 1] = g;
          rgba[p4 + 2] = b;
          rgba[p4 + 3] = 245;
        }
      }
    }
  }
  return rgba;
}

function resetTracking() {
  trackers = [
    { id: 0, cx: playerCount === 1 ? 0.5 : 0.30, cy: 0.58, lastSeen: 0, locked: false },
    { id: 1, cx: 0.70, cy: 0.58, lastSeen: 0, locked: false }
  ];
  exitHoldMs = 0;
  exitGraceMs = 0;
  anklesVisibleSamples = 0;
  totalFramingSamples = 0;
}

function processBitmap(bitmap, ts, opts) {
  const { extractMasks, allowExitGesture, buildOutline, isSnapshot } = opts;
  const w = bitmap.width;
  const h = bitmap.height;
  ensureOffscreen(w, h);
  offCtx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  const safeTs = Math.max(Math.floor(ts), lastVideoTs + 1);
  lastVideoTs = safeTs;

  let rawLandmarks = [];
  let rawMasks = [];
  const t0 = performance.now();

  try {
    landmarker.detectForVideo(offscreen, safeTs, (result) => {
      if (!result || !result.landmarks) return;
      rawLandmarks = result.landmarks;
      if (extractMasks && result.segmentationMasks && result.segmentationMasks.length > 0) {
        for (let i = 0; i < result.segmentationMasks.length; i++) {
          const m = result.segmentationMasks[i];
          if (!m) continue;
          if (m.hasFloat32Array()) {
            rawMasks.push({ data: new Float32Array(m.getAsFloat32Array()), width: m.width, height: m.height, isFloat: true });
          } else if (m.hasUint8Array()) {
            rawMasks.push({ data: new Uint8Array(m.getAsUint8Array()), width: m.width, height: m.height, isFloat: false });
          } else {
            rawMasks.push({ data: new Float32Array(m.getAsFloat32Array()), width: m.width, height: m.height, isFloat: true });
          }
        }
      }
    });
  } catch (err) {
    return { error: String(err) };
  }

  const inferenceMs = +(performance.now() - t0).toFixed(1);

  const dets = [];
  for (let i = 0; i < Math.min(rawLandmarks.length, playerCount); i++) {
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

    const la = lm[27], ra = lm[28];
    totalFramingSamples++;
    if ((la && (la.visibility ?? 0) > 0.5 && la.y < 0.96) || (ra && (ra.visibility ?? 0) > 0.5 && ra.y < 0.96)) {
      anklesVisibleSamples++;
    }
  }

  // Assign detections to Player slots (0 = Orange, 1 = Blue)
  const assigned = new Array(playerCount).fill(null);
  if (playerCount === 1) {
    if (dets.length > 0) assigned[0] = dets[0];
  } else if (dets.length === 2) {
    const tA = trackers[0], tB = trackers[1];
    if (!tA.locked && !tB.locked) {
      if (dets[0].cx <= dets[1].cx) { assigned[0] = dets[0]; assigned[1] = dets[1]; }
      else { assigned[0] = dets[1]; assigned[1] = dets[0]; }
    } else {
      const costKeep = Math.hypot(dets[0].cx - tA.cx, dets[0].cy - tA.cy) + Math.hypot(dets[1].cx - tB.cx, dets[1].cy - tB.cy);
      const costSwap = Math.hypot(dets[1].cx - tA.cx, dets[1].cy - tA.cy) + Math.hypot(dets[0].cx - tB.cx, dets[0].cy - tB.cy);
      if (costKeep <= costSwap) { assigned[0] = dets[0]; assigned[1] = dets[1]; }
      else { assigned[0] = dets[1]; assigned[1] = dets[0]; }
    }
  } else if (dets.length === 1) {
    const d = dets[0];
    const d0 = Math.hypot(d.cx - trackers[0].cx, d.cy - trackers[0].cy);
    const d1 = Math.hypot(d.cx - trackers[1].cx, d.cy - trackers[1].cy);
    if (d0 <= d1) assigned[0] = d;
    else assigned[1] = d;
  }

  for (let slot = 0; slot < playerCount; slot++) {
    const det = assigned[slot];
    if (det) {
      const tr = trackers[slot];
      tr.cx = tr.cx * 0.30 + det.cx * 0.70;
      tr.cy = tr.cy * 0.30 + det.cy * 0.70;
      tr.lastSeen = safeTs;
    }
  }

  let maskW = w;
  let maskH = h;
  for (let slot = 0; slot < playerCount; slot++) {
    if (assigned[slot]?.rawMask) {
      maskW = assigned[slot].rawMask.width;
      maskH = assigned[slot].rawMask.height;
      break;
    }
  }

  const totalPx = maskW * maskH;
  const binMasks = new Array(playerCount).fill(null);

  if (extractMasks) {
    if (playerCount === 2 && assigned[0]?.rawMask && assigned[1]?.rawMask &&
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
        if (p0 >= MASK_THRESHOLD && p0 >= p1) { b0[i] = 1; c0++; }
        else if (p1 >= MASK_THRESHOLD) { b1[i] = 1; c1++; }
      }
      binMasks[0] = c0 >= 30 ? b0 : rasterizeFallbackMask(assigned[0].landmarks, maskW, maskH);
      binMasks[1] = c1 >= 30 ? b1 : rasterizeFallbackMask(assigned[1].landmarks, maskW, maskH);
    } else {
      for (let slot = 0; slot < playerCount; slot++) {
        const det = assigned[slot];
        if (!det) continue;
        if (det.rawMask && det.rawMask.width === maskW && det.rawMask.height === maskH) {
          const b = new Uint8Array(totalPx);
          const norm = det.rawMask.isFloat ? 1 : 255;
          let count = 0;
          for (let i = 0; i < totalPx; i++) {
            if (det.rawMask.data[i] / norm >= MASK_THRESHOLD) { b[i] = 1; count++; }
          }
          binMasks[slot] = count >= 30 ? b : rasterizeFallbackMask(det.landmarks, maskW, maskH);
        } else {
          binMasks[slot] = rasterizeFallbackMask(det.landmarks, maskW, maskH);
        }
      }
    }
  }

  const players = [];
  for (let slot = 0; slot < playerCount; slot++) {
    const det = assigned[slot];
    players.push({
      slot,
      color: PLAYER_COLORS[slot],
      present: Boolean(det),
      cx: det ? det.cx : trackers[slot].cx,
      cy: det ? det.cy : trackers[slot].cy,
      mask: isSnapshot ? binMasks[slot] : null,
      maskWidth: maskW,
      maskHeight: maskH
    });
  }

  // Build lightweight RGBA outline for live display right inside the Worker!
  let outlineRGBA = null;
  if (buildOutline && extractMasks) {
    const tempPlayers = players.map((p, idx) => ({ ...p, mask: binMasks[idx] }));
    outlineRGBA = buildLiveOutlineRGBA(tempPlayers, maskW, maskH);
  }

  // Exit gesture hold progress
  const anyHandsOnHead = allowExitGesture && dets.some((d) => d.handsOnHead);
  const dt = lastGestureTs ? Math.min(180, Math.max(0, safeTs - lastGestureTs)) : 33;
  lastGestureTs = safeTs;

  if (anyHandsOnHead) {
    exitHoldMs += dt;
    exitGraceMs = 260;
  } else if (exitGraceMs > 0) {
    exitGraceMs -= dt;
  } else {
    exitHoldMs = Math.max(0, exitHoldMs - dt * 2.2);
  }

  const isFullBody = totalFramingSamples >= 5 && (anklesVisibleSamples / totalFramingSamples) >= 0.45;

  return {
    players,
    maskWidth: maskW,
    maskHeight: maskH,
    outlineRGBA,
    exitProgress: Math.min(1, exitHoldMs / 1500),
    detectedCount: dets.length,
    isFullBody,
    inferenceMs
  };
}

self.onmessage = async (ev) => {
  const msg = ev.data;
  if (!msg) return;

  if (msg.type === 'init') {
    try {
      self.postMessage({ type: 'progress', pct: 8, text: 'در حال بارگذاری موتور WebAssembly...' });
      const vision = await Vision.FilesetResolver.forVisionTasks('../vendor/mediapipe/wasm');
      const { buffer, modelName } = await self.loadCachedModelBuffer('../models/', (p) => {
        self.postMessage({ type: 'progress', pct: p.pct, text: p.text });
      });

      self.postMessage({ type: 'progress', pct: 96, text: 'در حال فعال‌سازی مدل جداسازی بدن...' });
      landmarker = await Vision.PoseLandmarker.createFromOptions(vision, {
        baseOptions: {
          modelAssetBuffer: buffer,
          delegate: 'CPU'
        },
        runningMode: 'VIDEO',
        numPoses: 2,
        minPoseDetectionConfidence: 0.30,
        minPosePresenceConfidence: 0.30,
        minTrackingConfidence: 0.30,
        outputSegmentationMasks: true
      });
      ready = true;
      self.postMessage({ type: 'progress', pct: 100, text: 'آماده شد!' });
      self.postMessage({ type: 'ready', delegate: 'Worker-XNNPACK', model: modelName });
    } catch (err) {
      self.postMessage({ type: 'init-error', error: err?.message || String(err) });
    }
    return;
  }

  if (msg.type === 'config') {
    if (typeof msg.playerCount === 'number') {
      playerCount = msg.playerCount === 1 ? 1 : 2;
      resetTracking();
    }
    if (msg.reset) resetTracking();
    if (msg.resetExit) { exitHoldMs = 0; exitGraceMs = 0; }
    if (msg.lockPositions) {
      trackers[0].locked = true;
      trackers[1].locked = true;
    }
    return;
  }

  if (msg.type === 'frame' || msg.type === 'snapshot') {
    if (!ready || !landmarker) {
      if (msg.bitmap) msg.bitmap.close();
      self.postMessage({ type: msg.type === 'snapshot' ? 'snapshot-result' : 'frame-result', requestId: msg.requestId, skipped: true });
      return;
    }

    const isSnapshot = msg.type === 'snapshot';
    const res = processBitmap(msg.bitmap, msg.ts, {
      extractMasks: isSnapshot || Boolean(msg.extractMasks),
      allowExitGesture: Boolean(msg.allowExitGesture),
      buildOutline: !isSnapshot && Boolean(msg.extractMasks),
      isSnapshot
    });

    const transfer = [];
    if (res.outlineRGBA) transfer.push(res.outlineRGBA.buffer);
    if (isSnapshot && res.players) {
      for (const p of res.players) {
        if (p.mask) transfer.push(p.mask.buffer);
      }
    }

    self.postMessage(
      { type: isSnapshot ? 'snapshot-result' : 'frame-result', requestId: msg.requestId, result: res },
      transfer
    );
  }
};
