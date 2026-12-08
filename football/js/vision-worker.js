/**
 * Ultra-fast dedicated Web Worker for Football / Puck Duel!
 * Runs MediaPipe PoseLandmarker with outputSegmentationMasks: false -> ~2x-3x faster!
 * Extracts per-player palm centers (left & right hands), head position (for live AR Crown!),
 * and "Hands on head to exit" gesture completely off the main UI thread.
 */

/* global importScripts, Vision, OffscreenCanvas */

importScripts('../../vendor/mediapipe/vision_bundle.js');
importScripts('../../vendor/mediapipe/model-loader.js');

let landmarker = null;
let ready = false;
let mode = 'bot'; // 'bot' (1 human) | '2p' (2 humans)
let lastVideoTs = 0;

let offscreen = null;
let offCtx = null;

let exitHoldMs = 0;
let exitGraceMs = 0;
let lastGestureTs = 0;

function ensureOffscreen(w, h) {
  if (!offscreen || offscreen.width !== w || offscreen.height !== h) {
    offscreen = new OffscreenCanvas(w, h);
    offCtx = offscreen.getContext('2d');
  }
}

function getPalm(lm, wristIdx, indexIdx, pinkyIdx, thumbIdx) {
  const w = lm[wristIdx];
  const idx = lm[indexIdx];
  const pnk = lm[pinkyIdx];
  const thm = lm[thumbIdx];
  if (!w) return null;
  const vis = w.visibility ?? 0.8;
  if (vis < 0.22) return null;

  // Center directly on the closed fist / palm center (knuckles + thumb weighted over wrist!)
  let sx = w.x * 0.16;
  let sy = w.y * 0.16;
  let wSum = 0.16;

  if (idx && (idx.visibility ?? 0) > 0.18) { sx += idx.x * 0.38; sy += idx.y * 0.38; wSum += 0.38; }
  if (pnk && (pnk.visibility ?? 0) > 0.18) { sx += pnk.x * 0.31; sy += pnk.y * 0.31; wSum += 0.31; }
  if (thm && (thm.visibility ?? 0) > 0.18) { sx += thm.x * 0.15; sy += thm.y * 0.15; wSum += 0.15; }

  return { x: sx / wSum, y: sy / wSum, vis };
}

function getHeadTop(lm) {
  const nose = lm[0];
  const lEye = lm[2];
  const rEye = lm[5];
  const lSh = lm[11];
  const rSh = lm[12];
  if (!nose) return null;
  const shMidY = lSh && rSh ? (lSh.y + rSh.y) * 0.5 : nose.y + 0.12;
  const headH = Math.max(0.05, Math.min(0.22, shMidY - nose.y));
  const cx = lEye && rEye ? (lEye.x + rEye.x) * 0.5 : nose.x;
  return {
    x: cx,
    y: Math.max(0.04, nose.y - headH * 0.88),
    size: headH * 1.45
  };
}

function getTorsoX(lm) {
  const lSh = lm[11], rSh = lm[12], nose = lm[0];
  if (lSh && rSh) return (lSh.x + rSh.x) * 0.5;
  return nose ? nose.x : 0.5;
}

function isHandsOnHead(lm) {
  const nose = lm[0];
  const lSh = lm[11], rSh = lm[12];
  const lWr = lm[15], rWr = lm[16];
  if (!nose || !lSh || !rSh || !lWr || !rWr) return false;
  if ((lWr.visibility ?? 1) < 0.35 || (rWr.visibility ?? 1) < 0.35) return false;

  const shMidY = (lSh.y + rSh.y) * 0.5;
  const shW = Math.max(0.06, Math.hypot(lSh.x - rSh.x, lSh.y - rSh.y));
  const headH = Math.max(0.05, shMidY - nose.y);

  const lAbove = lWr.y < shMidY - headH * 0.15 && lWr.y < nose.y + headH * 0.45 && lWr.y > nose.y - headH * 2.2;
  const rAbove = rWr.y < shMidY - headH * 0.15 && rWr.y < nose.y + headH * 0.45 && rWr.y > nose.y - headH * 2.2;
  return lAbove && rAbove && Math.abs(lWr.x - nose.x) < shW * 0.95 && Math.abs(rWr.x - nose.x) < shW * 0.95;
}

function extractPerson(lm) {
  const leftHand = getPalm(lm, 15, 19, 17, 21);
  const rightHand = getPalm(lm, 16, 20, 18, 22);
  const lHip = lm[23], rHip = lm[24];
  const hipY = lHip && rHip && (lHip.visibility ?? 0) > 0.35 ? (lHip.y + rHip.y) * 0.5 : 0.96;
  return {
    torsoX: getTorsoX(lm),
    hipY,
    leftHand,
    rightHand,
    head: getHeadTop(lm),
    handsOnHead: isHandsOnHead(lm)
  };
}

function processBitmap(bitmap, ts, allowExitGesture) {
  const w = bitmap.width;
  const h = bitmap.height;
  ensureOffscreen(w, h);
  offCtx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  const safeTs = Math.max(Math.floor(ts), lastVideoTs + 1);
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

  const people = [];
  const maxPeople = mode === '2p' ? 2 : 1;
  for (let i = 0; i < Math.min(rawLandmarks.length, maxPeople); i++) {
    if (rawLandmarks[i] && rawLandmarks[i].length >= 21) {
      people.push(extractPerson(rawLandmarks[i]));
    }
  }

  // Assign left person -> slot 0 (Red), right person -> slot 1 (Blue)
  const slots = [null, null];
  if (mode === 'bot') {
    if (people.length >= 1) slots[0] = people[0];
  } else {
    if (people.length === 2) {
      if (people[0].torsoX <= people[1].torsoX) {
        slots[0] = people[0];
        slots[1] = people[1];
      } else {
        slots[0] = people[1];
        slots[1] = people[0];
      }
    } else if (people.length === 1) {
      if (people[0].torsoX < 0.5) slots[0] = people[0];
      else slots[1] = people[0];
    }
  }

  // Hands-on-head exit gesture timer
  const anyExit = allowExitGesture && people.some((p) => p.handsOnHead);
  const dt = lastGestureTs ? Math.min(180, Math.max(0, safeTs - lastGestureTs)) : 25;
  lastGestureTs = safeTs;
  if (anyExit) {
    exitHoldMs += dt;
    exitGraceMs = 260;
  } else if (exitGraceMs > 0) {
    exitGraceMs -= dt;
  } else {
    exitHoldMs = Math.max(0, exitHoldMs - dt * 2.4);
  }

  return {
    slots,
    detectedCount: people.length,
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

      self.postMessage({ type: 'progress', pct: 96, text: 'در حال فعال‌سازی ردیاب دست...' });

      // Run PoseLandmarker on CPU-XNNPACK inside this background Worker so the GPU
      // stays 100% free for buttery-smooth hardware video playback & 60-144 FPS canvas compositing!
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
    if (msg.mode) mode = msg.mode === '2p' ? '2p' : 'bot';
    if (msg.resetExit) { exitHoldMs = 0; exitGraceMs = 0; }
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
