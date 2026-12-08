/**
 * Off-Thread Full-Body Pose Tracking Web Worker for «قِرِش بده! | GHERESH BEDE»
 * Runs MediaPipe PoseLandmarker on CPU-XNNPACK (keeping GPU 100% free for 60-144 FPS video & neon VFX!)
 * Extracts all 13+ required body points per player (head, shoulders, elbows, hands, hips, knees, ankles),
 * maintains persistent 2-player identity (left/right + centroid continuity), computes real whole-body
 * dance movement energy (anti-cheese!), and tracks hands-on-head exit gesture.
 */

/* global importScripts, Vision, OffscreenCanvas */

importScripts('../../vendor/mediapipe/vision_bundle.js');
importScripts('../../vendor/mediapipe/model-loader.js');

let landmarker = null;
let ready = false;
let mode = '2p'; // '2p' | '1p'
let lastVideoTs = 0;

let offscreen = null;
let offCtx = null;

// Persistent identity & movement trackers for P1 (Left) and P2 (Right)
let trackers = [
  createTracker(0, 0.25),
  createTracker(1, 0.75)
];

let exitHoldMs = 0;
let exitGraceMs = 0;
let lastGestureTs = 0;

function createTracker(slot, homeX) {
  return {
    slot,
    cx: homeX,
    cy: 0.52,
    prevTorso: null,
    prevHands: null,
    moveEnergy: 0, // smoothed whole-body dance energy [0..1]
    lastSeenTs: 0,
    locked: false
  };
}

function resetTrackers() {
  trackers = [
    createTracker(0, mode === '1p' ? 0.5 : 0.25),
    createTracker(1, 0.75)
  ];
  exitHoldMs = 0;
  exitGraceMs = 0;
}

function ensureOffscreen(w, h) {
  if (!offscreen || offscreen.width !== w || offscreen.height !== h) {
    offscreen = new OffscreenCanvas(w, h);
    offCtx = offscreen.getContext('2d');
  }
}

function pt(lm, idx, minVis = 0.28) {
  const p = lm[idx];
  if (!p) return null;
  const v = p.visibility ?? 0.8;
  if (v < minVis) return null;
  return { x: p.x, y: p.y, v };
}

function avgPt(a, b) {
  if (a && b) return { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5, v: Math.min(a.v, b.v) };
  return a || b || null;
}

function isHandsOnHead(lm) {
  const nose = lm[0], lSh = lm[11], rSh = lm[12], lWr = lm[15], rWr = lm[16];
  if (!nose || !lSh || !rSh || !lWr || !rWr) return false;
  if ((lWr.visibility ?? 1) < 0.35 || (rWr.visibility ?? 1) < 0.35) return false;

  const shMidY = (lSh.y + rSh.y) * 0.5;
  const shW = Math.max(0.06, Math.hypot(lSh.x - rSh.x, lSh.y - rSh.y));
  const headH = Math.max(0.05, shMidY - nose.y);

  const lUp = lWr.y < shMidY - headH * 0.15 && lWr.y < nose.y + headH * 0.45 && lWr.y > nose.y - headH * 2.2;
  const rUp = rWr.y < shMidY - headH * 0.15 && rWr.y < nose.y + headH * 0.45 && rWr.y > nose.y - headH * 2.2;
  return lUp && rUp && Math.abs(lWr.x - nose.x) < shW * 0.95 && Math.abs(rWr.x - nose.x) < shW * 0.95;
}

function extractSkeleton(lm) {
  const nose = pt(lm, 0, 0.25);
  const lShoulder = pt(lm, 11, 0.28);
  const rShoulder = pt(lm, 12, 0.28);
  const lElbow = pt(lm, 13, 0.25);
  const rElbow = pt(lm, 14, 0.25);
  const lWrist = pt(lm, 15, 0.25);
  const rWrist = pt(lm, 16, 0.25);
  const lIndex = pt(lm, 19, 0.20);
  const rIndex = pt(lm, 20, 0.20);
  const lHip = pt(lm, 23, 0.25);
  const rHip = pt(lm, 24, 0.25);
  const lKnee = pt(lm, 25, 0.25);
  const rKnee = pt(lm, 26, 0.25);
  const lAnkle = pt(lm, 27, 0.25);
  const rAnkle = pt(lm, 28, 0.25);

  const lHand = lWrist && lIndex
    ? { x: lWrist.x * 0.4 + lIndex.x * 0.6, y: lWrist.y * 0.4 + lIndex.y * 0.6, v: lWrist.v }
    : lWrist;
  const rHand = rWrist && rIndex
    ? { x: rWrist.x * 0.4 + rIndex.x * 0.6, y: rWrist.y * 0.4 + rIndex.y * 0.6, v: rWrist.v }
    : rWrist;

  const shMid = avgPt(lShoulder, rShoulder);
  const hipMid = avgPt(lHip, rHip);
  const torsoCenter = avgPt(shMid, hipMid) || shMid || nose || { x: 0.5, y: 0.5, v: 0.5 };
  const shWidth = lShoulder && rShoulder
    ? Math.max(0.06, Math.hypot(lShoulder.x - rShoulder.x, lShoulder.y - rShoulder.y))
    : 0.14;

  // Head crown anchor slightly above forehead
  const headH = nose && shMid ? Math.max(0.05, Math.min(0.22, shMid.y - nose.y)) : 0.10;
  const crown = nose ? { x: nose.x, y: Math.max(0.04, nose.y - headH * 0.92), size: headH * 1.35 } : null;

  return {
    cx: torsoCenter.x,
    cy: torsoCenter.y,
    shWidth,
    headH,
    crown,
    handsOnHead: isHandsOnHead(lm),
    points: {
      nose,
      lShoulder, rShoulder,
      lElbow, rElbow,
      lHand, rHand,
      lHip, rHip,
      lKnee, rKnee,
      lAnkle, rAnkle,
      torsoCenter
    }
  };
}

function updateMoveEnergy(tr, skel, dtSec) {
  const safeDt = Math.max(0.016, Math.min(0.25, dtSec));
  let bodyVel = 0;
  let limbVel = 0;

  // Whole-body torso + shoulder motion (core dancing, swaying, bouncing!)
  const p = skel.points;
  const curTorso = p.torsoCenter;
  if (tr.prevTorso && curTorso) {
    const dist = Math.hypot(curTorso.x - tr.prevTorso.x, curTorso.y - tr.prevTorso.y);
    // Filter tiny webcam landmark jitter (< 0.004)
    bodyVel = Math.max(0, dist - 0.004) / safeDt;
  }
  tr.prevTorso = curTorso ? { x: curTorso.x, y: curTorso.y } : null;

  // Limb velocity (weighted lower than torso so jittering one wrist alone can't farm infinite energy!)
  const curHands = {
    lh: p.lHand ? { x: p.lHand.x, y: p.lHand.y } : null,
    rh: p.rHand ? { x: p.rHand.x, y: p.rHand.y } : null,
    lk: p.lKnee ? { x: p.lKnee.x, y: p.lKnee.y } : null,
    rk: p.rKnee ? { x: p.rKnee.x, y: p.rKnee.y } : null
  };
  if (tr.prevHands) {
    let sum = 0, cnt = 0;
    for (const k of ['lh', 'rh', 'lk', 'rk']) {
      if (curHands[k] && tr.prevHands[k]) {
        const d = Math.hypot(curHands[k].x - tr.prevHands[k].x, curHands[k].y - tr.prevHands[k].y);
        // Cap single-limb shake contribution so frantic wrist shaking doesn't cheat!
        sum += Math.min(0.85, Math.max(0, d - 0.006) / safeDt);
        cnt++;
      }
    }
    if (cnt > 0) limbVel = sum / cnt;
  }
  tr.prevHands = curHands;

  // Combined dance energy [0..1]
  const instantEnergy = Math.min(1, bodyVel * 1.45 + limbVel * 0.55);
  // Rise briskly on movement, decay smoothly over ~0.6s so active dancing stays charged!
  if (instantEnergy > tr.moveEnergy) {
    tr.moveEnergy = tr.moveEnergy * 0.45 + instantEnergy * 0.55;
  } else {
    tr.moveEnergy = Math.max(0, tr.moveEnergy * Math.exp(-2.4 * safeDt));
  }
}

function processBitmap(bitmap, ts, allowExitGesture) {
  const w = bitmap.width;
  const h = bitmap.height;
  ensureOffscreen(w, h);
  offCtx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  const safeTs = Math.max(Math.floor(ts), lastVideoTs + 1);
  const dtSec = lastVideoTs ? (safeTs - lastVideoTs) / 1000 : 0.033;
  lastVideoTs = safeTs;

  const t0 = performance.now();
  let rawLandmarks = [];
  try {
    landmarker.detectForVideo(offscreen, safeTs, (result) => {
      if (result && result.landmarks) rawLandmarks = result.landmarks;
    });
  } catch (err) {
    return { error: String(err) };
  }
  const inferenceMs = +(performance.now() - t0).toFixed(1);

  const maxPlayers = mode === '1p' ? 1 : 2;
  const dets = [];
  for (let i = 0; i < Math.min(rawLandmarks.length, maxPlayers); i++) {
    if (rawLandmarks[i] && rawLandmarks[i].length >= 25) {
      dets.push(extractSkeleton(rawLandmarks[i]));
    }
  }

  // Assign detections to Player 1 (Left Half) and Player 2 (Right Half)
  const assigned = [null, null];
  if (mode === '1p') {
    if (dets.length > 0) assigned[0] = dets[0];
  } else if (dets.length === 2) {
    const t0r = trackers[0], t1r = trackers[1];
    if (!t0r.locked && !t1r.locked) {
      if (dets[0].cx <= dets[1].cx) { assigned[0] = dets[0]; assigned[1] = dets[1]; }
      else { assigned[0] = dets[1]; assigned[1] = dets[0]; }
    } else {
      // Combine temporal centroid continuity + slight half-screen affinity to prevent identity swaps
      const costKeep =
        Math.hypot(dets[0].cx - t0r.cx, dets[0].cy - t0r.cy) +
        Math.hypot(dets[1].cx - t1r.cx, dets[1].cy - t1r.cy) +
        (dets[0].cx > 0.56 ? 0.18 : 0) + (dets[1].cx < 0.44 ? 0.18 : 0);
      const costSwap =
        Math.hypot(dets[1].cx - t0r.cx, dets[1].cy - t0r.cy) +
        Math.hypot(dets[0].cx - t1r.cx, dets[0].cy - t1r.cy) +
        (dets[1].cx > 0.56 ? 0.18 : 0) + (dets[0].cx < 0.44 ? 0.18 : 0);
      if (costKeep <= costSwap) { assigned[0] = dets[0]; assigned[1] = dets[1]; }
      else { assigned[0] = dets[1]; assigned[1] = dets[0]; }
    }
  } else if (dets.length === 1) {
    const d = dets[0];
    // Respect half-screen territory cleanly in 2P mode!
    if (d.cx < 0.5) assigned[0] = d;
    else assigned[1] = d;
  }

  const players = [];
  for (let slot = 0; slot < maxPlayers; slot++) {
    const skel = assigned[slot];
    const tr = trackers[slot];
    if (skel) {
      tr.cx = tr.cx * 0.35 + skel.cx * 0.65;
      tr.cy = tr.cy * 0.35 + skel.cy * 0.65;
      tr.lastSeenTs = safeTs;
      updateMoveEnergy(tr, skel, dtSec);
      players.push({
        slot,
        present: true,
        cx: skel.cx,
        cy: skel.cy,
        shWidth: skel.shWidth,
        headH: skel.headH,
        crown: skel.crown,
        moveEnergy: tr.moveEnergy,
        points: skel.points
      });
    } else {
      tr.moveEnergy = Math.max(0, tr.moveEnergy * Math.exp(-3.0 * dtSec));
      players.push({
        slot,
        present: false,
        cx: tr.cx,
        cy: tr.cy,
        shWidth: 0.14,
        headH: 0.10,
        crown: null,
        moveEnergy: tr.moveEnergy,
        points: null
      });
    }
  }

  // Exit gesture progress
  const anyExit = allowExitGesture && dets.some((d) => d.handsOnHead);
  const dtMs = lastGestureTs ? Math.min(180, Math.max(0, safeTs - lastGestureTs)) : 33;
  lastGestureTs = safeTs;
  if (anyExit) {
    exitHoldMs += dtMs;
    exitGraceMs = 260;
  } else if (exitGraceMs > 0) {
    exitGraceMs -= dtMs;
  } else {
    exitHoldMs = Math.max(0, exitHoldMs - dtMs * 2.4);
  }

  return {
    players,
    detectedCount: dets.length,
    exitProgress: Math.min(1, exitHoldMs / 1500),
    inferenceMs
  };
}

self.onmessage = async (ev) => {
  const msg = ev.data;
  if (!msg) return;

  if (msg.type === 'init') {
    try {
      self.postMessage({ type: 'progress', pct: 8, text: 'در حال بارگذاری موتور WebAssembly...' });
      const vision = await Vision.FilesetResolver.forVisionTasks('../../vendor/mediapipe/wasm');

      const { buffer, modelName } = await self.loadCachedModelBuffer('../../models/', (p) => {
        self.postMessage({ type: 'progress', pct: p.pct, text: p.text });
      });

      self.postMessage({ type: 'progress', pct: 96, text: 'در حال فعال‌سازی ردیاب بدن...' });
      let usedDelegate = 'Worker-XNNPACK';
      let lastErr = null;

      for (const delegate of ['CPU', 'GPU']) {
        try {
          landmarker = await Vision.PoseLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetBuffer: buffer,
              delegate
            },
            runningMode: 'VIDEO',
            numPoses: 2,
            minPoseDetectionConfidence: 0.30,
            minPosePresenceConfidence: 0.30,
            minTrackingConfidence: 0.30,
            outputSegmentationMasks: false
          });
          usedDelegate = delegate === 'CPU' ? 'Worker-XNNPACK' : 'Worker-GPU';
          lastErr = null;
          break;
        } catch (e) {
          lastErr = e;
        }
      }
      if (lastErr) throw lastErr;
      ready = true;
      self.postMessage({ type: 'progress', pct: 100, text: 'آماده شد!' });
      self.postMessage({ type: 'ready', delegate: usedDelegate, model: modelName });
    } catch (err) {
      self.postMessage({ type: 'init-error', error: err?.message || String(err) });
    }
    return;
  }

  if (msg.type === 'config') {
    if (msg.mode) {
      mode = msg.mode === '1p' ? '1p' : '2p';
      resetTrackers();
    }
    if (msg.reset) resetTrackers();
    if (msg.resetExit) { exitHoldMs = 0; exitGraceMs = 0; }
    if (msg.lock) { trackers[0].locked = true; trackers[1].locked = true; }
    return;
  }

  if (msg.type === 'frame') {
    if (!ready || !landmarker) {
      if (msg.bitmap) msg.bitmap.close();
      self.postMessage({ type: 'frame-result', skipped: true });
      return;
    }
    const res = processBitmap(msg.bitmap, msg.ts, Boolean(msg.allowExitGesture));
    self.postMessage({ type: 'frame-result', result: res });
  }
};
