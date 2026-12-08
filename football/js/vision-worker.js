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
let frameSeq = 0;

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

function getPalm(lm, elbowIdx, wristIdx, indexIdx, pinkyIdx, thumbIdx) {
  const el = lm[elbowIdx];
  const w = lm[wristIdx];
  const idx = lm[indexIdx];
  const pnk = lm[pinkyIdx];
  const thm = lm[thumbIdx];
  if (!w) return null;
  const inBounds = w.x >= -0.08 && w.x <= 1.08 && w.y >= -0.08 && w.y <= 1.08;
  const vis = w.visibility ?? 0.8;
  if (!inBounds || vis < 0.08) return null;

  // Center directly on the closed fist / palm center!
  // Uses visible knuckles + thumb, or extends slightly past wrist along forearm vector if fingers are blurred
  let sx = w.x * 0.22;
  let sy = w.y * 0.22;
  let wSum = 0.22;
  let hasKnuckles = false;

  if (idx && (idx.visibility ?? 0) > 0.14) { sx += idx.x * 0.35; sy += idx.y * 0.35; wSum += 0.35; hasKnuckles = true; }
  if (pnk && (pnk.visibility ?? 0) > 0.14) { sx += pnk.x * 0.28; sy += pnk.y * 0.28; wSum += 0.28; hasKnuckles = true; }
  if (thm && (thm.visibility ?? 0) > 0.14) { sx += thm.x * 0.15; sy += thm.y * 0.15; wSum += 0.15; hasKnuckles = true; }

  let px = sx / wSum;
  let py = sy / wSum;

  // If moving super fast and knuckle landmarks temporarily blur out, project 18% past wrist from elbow onto fist!
  if (!hasKnuckles && el && (el.visibility ?? 0) > 0.16) {
    px = w.x + (w.x - el.x) * 0.18;
    py = w.y + (w.y - el.y) * 0.18;
  }

  return { x: px, y: py, vis };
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
  const leftHand = getPalm(lm, 13, 15, 19, 17, 21);
  const rightHand = getPalm(lm, 14, 16, 20, 18, 22);
  const lSh = lm[11], rSh = lm[12];
  const lHip = lm[23], rHip = lm[24];
  const shoulderW = lSh && rSh ? Math.hypot(lSh.x - rSh.x, lSh.y - rSh.y) : 0.18;
  const shoulderY = lSh && rSh ? (lSh.y + rSh.y) * 0.5 : 0.45;
  const hipY = lHip && rHip && (lHip.visibility ?? 0) > 0.30 ? (lHip.y + rHip.y) * 0.5 : Math.min(0.95, shoulderY + shoulderW * 1.45);
  return {
    torsoX: getTorsoX(lm),
    shoulderY,
    hipY,
    scale: shoulderW,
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
  for (let i = 0; i < Math.min(rawLandmarks.length, 2); i++) {
    if (rawLandmarks[i] && rawLandmarks[i].length >= 21) {
      people.push(extractPerson(rawLandmarks[i]));
    }
  }

  // Assign left person -> slot 0 (Red), right person -> slot 1 (Blue)
  const slots = [null, null];
  if (mode === 'bot') {
    if (people.length === 1) {
      slots[0] = people[0];
    } else if (people.length >= 2) {
      // If a bystander walks behind in 1P mode, lock onto the foreground / left-court player!
      const scoreP = (p) => p.scale * 2.4 + (p.torsoX < 0.62 ? 0.35 : 0);
      slots[0] = scoreP(people[0]) >= scoreP(people[1]) ? people[0] : people[1];
    }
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

  frameSeq++;
  return {
    seq: frameSeq,
    ts: safeTs,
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

      self.postMessage({ type: 'progress', pct: 96, text: 'در حال فعال‌سازی ردیاب پرسرعت GPU...' });

      // Benchmarked on Windows Chrome: GPU PoseLandmarker (no masks) runs in ONLY ~21ms (~48 FPS!!),
      // while native <video> + static arena canvas + deduplicated frames keep UI at locked 60-144 FPS!
      let usedDelegate = 'Worker-GPU';
      let warmupMs = 0;
      let lastErr = null;
      ensureOffscreen(480, 270);
      offCtx.fillStyle = '#111827';
      offCtx.fillRect(0, 0, 480, 270);

      for (const delegate of ['GPU', 'CPU']) {
        let candidate = null;
        try {
          candidate = await Vision.PoseLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetBuffer: buffer.slice(),
              delegate
            },
            runningMode: 'VIDEO',
            numPoses: 2,
            minPoseDetectionConfidence: 0.25,
            minPosePresenceConfidence: 0.25,
            minTrackingConfidence: 0.25,
            outputSegmentationMasks: false
          });
          // Warmup & verify detectForVideo on 480x270 OffscreenCanvas!
          // Catches any GPU WebGL2 worker failure upfront and compiles shaders before Lobby opens!
          candidate.detectForVideo(offscreen, 1, () => {});
          const t0 = performance.now();
          candidate.detectForVideo(offscreen, 2, () => {});
          warmupMs = +(performance.now() - t0).toFixed(1);
          lastVideoTs = 2;
          landmarker = candidate;
          usedDelegate = delegate === 'GPU' ? 'Worker-GPU' : 'Worker-XNNPACK';
          lastErr = null;
          break;
        } catch (e) {
          if (candidate && typeof candidate.close === 'function') {
            try { candidate.close(); } catch (_) {}
          }
          lastErr = e;
        }
      }
      if (lastErr) throw lastErr;
      ready = true;
      self.postMessage({ type: 'progress', pct: 100, text: 'آماده شد!' });
      self.postMessage({ type: 'ready', delegate: usedDelegate, model: modelName, warmupMs });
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
