/**
 * Scoring & Collision Evaluation Engine for Dodge the X!
 * Evaluates each player's pixel segmentation mask against:
 *   1. All Red X hazard boxes (with small grace margin so near-misses feel awesome)
 *   2. Screen borders (Anti-cheat! Leaving or hugging the frame edge lights that edge RED)
 * Produces 0..100 scores in multiples of 5, matching the original game feel.
 */

const EDGE_MARGIN_X = 0.024;
const EDGE_MARGIN_BOTTOM = 0.022;
const EDGE_MARGIN_TOP = 0.020;

/**
 * Evaluates a snapshot frame for all active players.
 * @param {object} visionFrame - Output from VisionEngine.processFrame()
 * @param {Array} boxes - Normalized hazard boxes [{x, y, w, h}]
 * @param {object} options - { checkBottomEdge: boolean, playerCount: number }
 */
export function evaluateSnapshot(visionFrame, boxes, options = {}) {
  const { checkBottomEdge = false, playerCount = 2 } = options;
  const mw = visionFrame.maskWidth;
  const mh = visionFrame.maskHeight;
  const totalPx = mw * mh;

  // Precompute a fast lookup mask of all hazard boxes in mask space
  // Slightly inset each box by ~4% so hair-thin scrapes feel fair and rewarding
  const boxGrid = new Uint8Array(totalPx);
  for (const b of boxes) {
    const insetX = b.w * 0.04;
    const insetY = b.h * 0.04;
    const x0 = Math.max(0, Math.floor((b.x + insetX) * mw));
    const x1 = Math.min(mw - 1, Math.ceil((b.x + b.w - insetX) * mw));
    const y0 = Math.max(0, Math.floor((b.y + insetY) * mh));
    const y1 = Math.min(mh - 1, Math.ceil((b.y + b.h - insetY) * mh));
    for (let y = y0; y <= y1; y++) {
      const row = y * mw;
      for (let x = x0; x <= x1; x++) {
        boxGrid[row + x] = 1;
      }
    }
  }

  const leftPxLimit = Math.max(2, Math.floor(mw * EDGE_MARGIN_X));
  const rightPxLimit = Math.min(mw - 3, Math.ceil(mw * (1 - EDGE_MARGIN_X)));
  const topPxLimit = Math.max(2, Math.floor(mh * EDGE_MARGIN_TOP));
  const bottomPxLimit = Math.min(mh - 3, Math.ceil(mh * (1 - EDGE_MARGIN_BOTTOM)));

  const combinedHitMask = new Uint8Array(totalPx);
  const globalEdgesHit = { left: false, right: false, top: false, bottom: false };
  const playerResults = [];

  for (let slot = 0; slot < playerCount; slot++) {
    const p = visionFrame.players[slot];

    if (!p || !p.present || !p.mask) {
      // Player completely ran out of frame (just like Round 4 in the video -> 0 points!)
      const guessEdge = (p?.cx ?? (slot === 0 ? 0.2 : 0.8)) < 0.5 ? 'left' : 'right';
      globalEdgesHit[guessEdge] = true;
      playerResults.push({
        slot,
        color: p ? p.color : { hex: slot === 0 ? '#FF7849' : '#14C9F0', rgb: slot === 0 ? [255, 120, 73] : [20, 201, 240] },
        present: false,
        score: 0,
        boxPenalty: 0,
        edgePenalty: 100,
        overlapRatio: 0,
        edgesHit: { left: guessEdge === 'left', right: guessEdge === 'right', top: false, bottom: false },
        anchorX: Math.max(0.14, Math.min(0.86, p?.cx ?? (slot === 0 ? 0.25 : 0.75))),
        mask: null,
        maskWidth: mw,
        maskHeight: mh
      });
      continue;
    }

    const mask = p.mask;
    let bodyPx = 0;
    let hitPx = 0;
    let leftEdgePx = 0;
    let rightEdgePx = 0;
    let topEdgePx = 0;
    let bottomEdgePx = 0;
    let sumX = 0;

    for (let y = 0; y < mh; y++) {
      const row = y * mw;
      for (let x = 0; x < mw; x++) {
        const idx = row + x;
        if (!mask[idx]) continue;
        bodyPx++;
        sumX += x;

        if (boxGrid[idx]) {
          hitPx++;
          combinedHitMask[idx] = 1;
        }
        if (x < leftPxLimit) leftEdgePx++;
        if (x > rightPxLimit) rightEdgePx++;
        if (y < topPxLimit) topEdgePx++;
        if (y > bottomPxLimit) bottomEdgePx++;
      }
    }

    // If almost no body pixels visible (tiny sliver on edge), treat as off-screen
    if (bodyPx < totalPx * 0.004) {
      const guessEdge = (p.cx ?? 0.5) < 0.5 ? 'left' : 'right';
      globalEdgesHit[guessEdge] = true;
      playerResults.push({
        slot,
        color: p.color,
        present: false,
        score: 0,
        boxPenalty: 0,
        edgePenalty: 100,
        overlapRatio: 0,
        edgesHit: { left: guessEdge === 'left', right: guessEdge === 'right', top: false, bottom: false },
        anchorX: Math.max(0.14, Math.min(0.86, p.cx)),
        mask,
        maskWidth: mw,
        maskHeight: mh
      });
      continue;
    }

    const overlapRatio = hitPx / bodyPx;

    // Box penalty curve:
    //  - Tiny noise (< 0.8%) -> 0 penalty (feels crisp & fair)
    //  - Small graze (1%..5%) -> 10..25 points off
    //  - Moderate hit (5%..18%) -> 25..65 points off
    //  - Direct hit (> 28%) -> 85..100 points off
    let boxPenalty = 0;
    if (overlapRatio >= 0.008) {
      boxPenalty = Math.min(100, Math.round((10 + Math.pow(overlapRatio, 0.78) * 230) / 5) * 5);
    }

    // Anti-cheat edge detection:
    // Penalize hugging/exiting left/right frame borders (and bottom if full-body view enabled)
    const edgesHit = {
      left: (leftEdgePx / bodyPx) > 0.025,
      right: (rightEdgePx / bodyPx) > 0.025,
      top: (topEdgePx / bodyPx) > 0.035,
      bottom: checkBottomEdge && (bottomEdgePx / bodyPx) > 0.030
    };

    let edgePenalty = 0;
    if (edgesHit.left) {
      globalEdgesHit.left = true;
      edgePenalty += Math.min(35, 15 + Math.round(((leftEdgePx / bodyPx) * 180) / 5) * 5);
    }
    if (edgesHit.right) {
      globalEdgesHit.right = true;
      edgePenalty += Math.min(35, 15 + Math.round(((rightEdgePx / bodyPx) * 180) / 5) * 5);
    }
    if (edgesHit.top) {
      globalEdgesHit.top = true;
      edgePenalty += 15;
    }
    if (edgesHit.bottom) {
      globalEdgesHit.bottom = true;
      edgePenalty += 20;
    }

    // Clamp & round to crisp multiples of 5 (exact style of 100, 90, 75, 70, 65, 55, 0)
    const rawScore = Math.max(0, 100 - boxPenalty - edgePenalty);
    const finalScore = Math.round(rawScore / 5) * 5;
    const centroidX = (sumX / bodyPx) / mw;

    playerResults.push({
      slot,
      color: p.color,
      present: true,
      score: finalScore,
      boxPenalty,
      edgePenalty,
      overlapRatio,
      edgesHit,
      anchorX: Math.max(0.14, Math.min(0.86, centroidX)),
      mask,
      maskWidth: mw,
      maskHeight: mh
    });
  }

  // Keep 2-player bottom score labels from overlapping each other if players stood close together
  if (playerResults.length === 2) {
    const a = playerResults[0];
    const b = playerResults[1];
    if (Math.abs(a.anchorX - b.anchorX) < 0.16) {
      const mid = (a.anchorX + b.anchorX) * 0.5;
      if (a.anchorX <= b.anchorX) {
        a.anchorX = Math.max(0.12, mid - 0.09);
        b.anchorX = Math.min(0.88, mid + 0.09);
      } else {
        b.anchorX = Math.max(0.12, mid - 0.09);
        a.anchorX = Math.min(0.88, mid + 0.09);
      }
    }
  }

  return {
    playerResults,
    hitMask: combinedHitMask,
    maskWidth: mw,
    maskHeight: mh,
    globalEdgesHit
  };
}
