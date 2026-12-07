/**
 * High-FPS Canvas Renderer for Dodge the X!
 * Renders:
 *  - Mirrored 16:9 live camera feed
 *  - Subtle live player silhouette outlines
 *  - Yellow/black hazard-striped Red X boxes (faithful to Wooshi's Dodge the X!)
 *  - Giant bouncy 3-2-1-GO countdown numbers
 *  - Camera shutter white flash + tilted Polaroid snapshot card with red anti-cheat edge bars,
 *    player silhouette contours, overlap hit glow, round score strip, and confetti bursts
 *  - Exportable standalone Polaroid PNG cards for the post-game memory gallery
 */

const STRIPE_TILE_SIZE = 32;

function createHazardStripePattern(ctx) {
  const tile = document.createElement('canvas');
  tile.width = STRIPE_TILE_SIZE;
  tile.height = STRIPE_TILE_SIZE;
  const tctx = tile.getContext('2d');

  tctx.fillStyle = '#FFE01B';
  tctx.fillRect(0, 0, STRIPE_TILE_SIZE, STRIPE_TILE_SIZE);

  tctx.strokeStyle = '#181A20';
  tctx.lineWidth = 10;
  tctx.beginPath();
  for (let i = -STRIPE_TILE_SIZE; i <= STRIPE_TILE_SIZE * 2; i += 20) {
    tctx.moveTo(i, STRIPE_TILE_SIZE + 6);
    tctx.lineTo(i + STRIPE_TILE_SIZE + 6, -6);
  }
  tctx.stroke();

  return ctx.createPattern(tile, 'repeat');
}

/**
 * Generates an offscreen canvas containing crisp colored outlines for each player mask
 * plus optional bright fiery hit-overlap pixels.
 */
export function buildSilhouetteOverlay(players, hitMask, mw, mh, { showFill = true, outlineRadius = 2 } = {}) {
  const c = document.createElement('canvas');
  c.width = mw;
  c.height = mh;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(mw, mh);
  const d = img.data;

  for (const p of players) {
    if (!p || !p.present || !p.mask) continue;
    const mask = p.mask;
    const [r, g, b] = p.color.rgb;

    for (let y = 0; y < mh; y++) {
      const row = y * mw;
      for (let x = 0; x < mw; x++) {
        const idx = row + x;
        if (!mask[idx]) continue;

        // Check if on silhouette boundary within outlineRadius
        let isEdge = false;
        for (let dy = -outlineRadius; dy <= outlineRadius && !isEdge; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= mh) {
            isEdge = true;
            break;
          }
          const nrow = ny * mw;
          for (let dx = -outlineRadius; dx <= outlineRadius; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= mw || !mask[nrow + nx]) {
              isEdge = true;
              break;
            }
          }
        }

        const p4 = idx * 4;
        if (hitMask && hitMask[idx]) {
          // Bright red/white flash where body touched a hazard box!
          d[p4] = 255;
          d[p4 + 1] = isEdge ? 255 : 48;
          d[p4 + 2] = isEdge ? 255 : 48;
          d[p4 + 3] = 235;
        } else if (isEdge) {
          d[p4] = r;
          d[p4 + 1] = g;
          d[p4 + 2] = b;
          d[p4 + 3] = 255;
        } else if (showFill) {
          d[p4] = r;
          d[p4 + 1] = g;
          d[p4 + 2] = b;
          d[p4 + 3] = 38;
        }
      }
    }
  }

  ctx.putImageData(img, 0, 0);
  return c;
}

export class GameRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.stripePattern = createHazardStripePattern(this.ctx);
    this.confetti = [];
    this.lastMaskOverlay = null;
    this.lastMaskUpdateTs = 0;
  }

  resize(width, height) {
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
      this.stripePattern = createHazardStripePattern(this.ctx);
    }
  }

  spawnConfetti(cx, cy, count = 48) {
    const palette = ['#FFE01B', '#FF7849', '#14C9F0', '#FFFFFF', '#FF4D6D', '#4ADE80'];
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 180 + Math.random() * 520;
      this.confetti.push({
        x: cx + (Math.random() - 0.5) * 280,
        y: cy + (Math.random() - 0.5) * 180,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 180,
        size: 6 + Math.random() * 10,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 12,
        color: palette[Math.floor(Math.random() * palette.length)],
        life: 1.0,
        decay: 0.45 + Math.random() * 0.45
      });
    }
  }

  clearConfetti() {
    this.confetti = [];
  }

  /**
   * Draws a single yellow-black hazard-striped Red X box onto targetCtx.
   */
  drawHazardBox(ctx, box, W, H, { scale = 1, pulse = 0, isSnapshot = false } = {}) {
    const bx = box.x * W;
    const by = box.y * H;
    const bw = box.w * W;
    const bh = box.h * H;
    const cx = bx + bw / 2;
    const cy = by + bh / 2;

    const s = scale * (1 + pulse * 0.045);
    const border = Math.max(5, Math.min(bw, bh) * 0.125);
    const radius = Math.max(4, Math.min(bw, bh) * 0.07);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(s, s);
    if (box.rot) ctx.rotate(box.rot);

    const x = -bw / 2;
    const y = -bh / 2;

    // Outer shadow
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = isSnapshot ? 8 : 14;
    ctx.shadowOffsetY = 4;

    // Yellow-black hazard striped HOLLOW frame (evenodd cutout so inner window stays crystal clear!)
    const ix = x + border;
    const iy = y + border;
    const iw = Math.max(4, bw - border * 2);
    const ih = Math.max(4, bh - border * 2);
    const innerRadius = Math.max(2, radius * 0.5);

    ctx.fillStyle = this.stripePattern || '#FFE01B';
    ctx.beginPath();
    ctx.roundRect(x, y, bw, bh, radius);
    ctx.roundRect(ix, iy, iw, ih, innerRadius);
    ctx.fill('evenodd');

    ctx.shadowColor = 'transparent';

    // Crisp outer dark hairline
    ctx.strokeStyle = 'rgba(15, 18, 25, 0.88)';
    ctx.lineWidth = Math.max(1.5, border * 0.16);
    ctx.beginPath();
    ctx.roundRect(x, y, bw, bh, radius);
    ctx.stroke();

    // Inner dark translucent window (cleanly shows players behind the box!)
    ctx.fillStyle = isSnapshot ? 'rgba(215, 32, 32, 0.38)' : 'rgba(24, 30, 42, 0.42)';
    ctx.beginPath();
    ctx.roundRect(ix, iy, iw, ih, innerRadius);
    ctx.fill();

    // Inner dark border
    ctx.strokeStyle = 'rgba(20, 20, 25, 0.78)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Bold Red X inside!
    const pad = Math.min(iw, ih) * 0.2;
    const x1 = ix + pad;
    const y1 = iy + pad;
    const x2 = ix + iw - pad;
    const y2 = iy + ih - pad;
    const strokeW = Math.max(5, Math.min(iw, ih) * 0.24);

    // Dark outline behind X for punchy contrast
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(110, 0, 0, 0.75)';
    ctx.lineWidth = strokeW + 4;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.moveTo(x2, y1);
    ctx.lineTo(x1, y2);
    ctx.stroke();

    // Bright red X
    ctx.strokeStyle = '#FF2A2A';
    ctx.lineWidth = strokeW;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.moveTo(x2, y1);
    ctx.lineTo(x1, y2);
    ctx.stroke();

    // Subtle specular highlight on X
    ctx.strokeStyle = 'rgba(255, 170, 170, 0.45)';
    ctx.lineWidth = Math.max(2, strokeW * 0.24);
    ctx.beginPath();
    ctx.moveTo(x1 + 2, y1 - 1);
    ctx.lineTo(x2 - 2, y2 - 1);
    ctx.stroke();

    ctx.restore();
  }

  /**
   * Draws giant playful bouncy countdown text ("3", "2", "1", "GO!").
   */
  drawCountdownText(ctx, text, W, H, progress, isGo = false, isRoundActive = false) {
    // Spring overshoot scale on entrance
    const t = Math.min(1, progress * 3.5);
    let scale;
    if (t < 0.55) {
      scale = 0.4 + (t / 0.55) * 0.82; // 0.4 -> 1.22
    } else {
      scale = 1.22 - ((t - 0.55) / 0.45) * 0.22; // 1.22 -> 1.0
    }
    const baseAlpha = isRoundActive ? 0.88 : 1.0;
    const alpha = (progress > 0.85 ? Math.max(0, 1 - (progress - 0.85) / 0.15) : 1) * baseAlpha;

    ctx.save();
    ctx.globalAlpha = alpha;
    // Place slightly higher during active rounds so center Red X boxes stay crystal clear
    ctx.translate(W / 2, H * (isRoundActive ? 0.34 : 0.48));
    ctx.scale(scale, scale);

    const fontSize = Math.round(H * (isGo ? 0.30 : (isRoundActive ? 0.28 : 0.34)));
    ctx.font = `900 ${fontSize}px "Fredoka", "Nunito", "Segoe UI", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';

    // Thick outline shadow
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 8;

    ctx.lineWidth = Math.max(12, fontSize * 0.09);
    ctx.strokeStyle = isGo ? '#FFFFFF' : '#1E293B';
    ctx.strokeText(text, 0, 0);

    ctx.shadowColor = 'transparent';

    if (isGo) {
      const grad = ctx.createLinearGradient(0, -fontSize / 2, 0, fontSize / 2);
      grad.addColorStop(0, '#FF9B6A');
      grad.addColorStop(1, '#FF5C35');
      ctx.fillStyle = grad;
    } else {
      const grad = ctx.createLinearGradient(0, -fontSize / 2, 0, fontSize / 2);
      grad.addColorStop(0, '#FFFFFF');
      grad.addColorStop(1, '#CFEFFF');
      ctx.fillStyle = grad;
    }
    ctx.fillText(text, 0, 0);

    ctx.restore();
  }

  /**
   * Builds a standalone high-resolution Polaroid image canvas for a completed round.
   * Used both for live Polaroid display and for the end-of-game downloadable gallery!
   */
  createPolaroidCard(snapshotCanvas, evaluation, boxes, roundNumber, lang = 'en') {
    const pw = 960;
    const ph = 640; // photo area (540) + white Polaroid bottom strip
    const padSide = 26;
    const padTop = 24;
    const photoW = pw - padSide * 2;
    const photoH = Math.round(photoW * (9 / 16)); // exact 16:9 photo window = 511px

    const card = document.createElement('canvas');
    card.width = pw;
    card.height = ph;
    const ctx = card.getContext('2d');

    // Classic glossy Polaroid white paper
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(0, 0, pw, ph);

    // Subtle paper edge gradient
    const paperGrad = ctx.createLinearGradient(0, 0, pw, ph);
    paperGrad.addColorStop(0, 'rgba(255,255,255,0.6)');
    paperGrad.addColorStop(1, 'rgba(215,224,238,0.45)');
    ctx.fillStyle = paperGrad;
    ctx.fillRect(0, 0, pw, ph);

    // Draw the frozen camera snapshot inside the photo frame
    ctx.save();
    ctx.beginPath();
    ctx.rect(padSide, padTop, photoW, photoH);
    ctx.clip();

    ctx.drawImage(snapshotCanvas, padSide, padTop, photoW, photoH);

    // Draw colored player silhouette outlines + fiery hit-overlap pixels
    const sil = buildSilhouetteOverlay(
      evaluation.playerResults,
      evaluation.hitMask,
      evaluation.maskWidth,
      evaluation.maskHeight,
      { showFill: true, outlineRadius: evaluation.maskWidth >= 240 ? 1 : 2 }
    );
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(sil, padSide, padTop, photoW, photoH);

    // Draw hazard boxes inside the Polaroid photo
    ctx.save();
    ctx.translate(padSide, padTop);
    const localStripe = createHazardStripePattern(ctx);
    const prevStripe = this.stripePattern;
    this.stripePattern = localStripe;
    for (const b of boxes) {
      this.drawHazardBox(ctx, b, photoW, photoH, { scale: 1, pulse: 0, isSnapshot: true });
    }
    this.stripePattern = prevStripe;
    ctx.restore();

    // Draw Anti-Cheat RED EDGE BARS on violated borders (signature visual from the video!)
    const barThickness = 15;
    const edges = evaluation.globalEdgesHit;
    ctx.fillStyle = '#EF233C';
    ctx.shadowColor = 'rgba(239, 35, 60, 0.85)';
    ctx.shadowBlur = 14;
    if (edges.left) ctx.fillRect(padSide, padTop, barThickness, photoH);
    if (edges.right) ctx.fillRect(padSide + photoW - barThickness, padTop, barThickness, photoH);
    if (edges.top) ctx.fillRect(padSide, padTop, photoW, barThickness);
    if (edges.bottom) ctx.fillRect(padSide, padTop + photoH - barThickness, photoW, barThickness);
    ctx.shadowColor = 'transparent';

    // Subtle inner photo bevel border
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.25)';
    ctx.lineWidth = 3;
    ctx.strokeRect(padSide, padTop, photoW, photoH);
    ctx.restore();

    // Round watermark in bottom-left of white strip (small & subtle)
    ctx.save();
    ctx.direction = lang === 'fa' ? 'rtl' : 'ltr';
    ctx.fillStyle = '#94A3B8';
    ctx.font = '700 20px "Vazirmatn", "Fredoka", "Segoe UI", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const stripMidY = padTop + photoH + (ph - (padTop + photoH)) * 0.52;
    ctx.fillText(lang === 'fa' ? `راند ${roundNumber}` : `R${roundNumber}`, padSide + 4, stripMidY);

    // Draw per-player round scores on the white Polaroid bottom strip!
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const pr of evaluation.playerResults) {
      const sx = padSide + pr.anchorX * photoW;
      ctx.direction = 'ltr';
      ctx.font = '900 66px "Fredoka", "Nunito", "Segoe UI", sans-serif';
      ctx.fillStyle = pr.color.hex;
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.14)';
      ctx.strokeText(String(pr.score), sx, stripMidY + 2);
      ctx.fillText(String(pr.score), sx, stripMidY + 2);

      // Tiny status pill if PERFECT (100) or OUT (0)
      if (pr.score === 100 || !pr.present) {
        ctx.direction = lang === 'fa' ? 'rtl' : 'ltr';
        const tag = pr.score === 100
          ? (lang === 'fa' ? 'عالی!' : 'PERFECT!')
          : (lang === 'fa' ? 'خروج!' : 'OUT!');
        ctx.font = '800 18px "Vazirmatn", "Fredoka", "Segoe UI", sans-serif';
        ctx.fillStyle = pr.score === 100 ? '#16A34A' : '#DC2626';
        ctx.fillText(tag, sx, stripMidY - 38);
      }
    }
    ctx.restore();

    return card;
  }

  /**
   * Main frame render loop (called at 60fps).
   */
  render(state, dt) {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    ctx.clearRect(0, 0, W, H);

    // 1. Draw full-stage mirrored live camera (or demo background)
    if (state.videoSource) {
      this._drawCoverVideo(ctx, state.videoSource, W, H, state.mirrorCamera && !state.demoMode);
    } else {
      const bg = ctx.createLinearGradient(0, 0, W, H);
      bg.addColorStop(0, '#0F172A');
      bg.addColorStop(1, '#1E1B4B');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);
    }

    // 2. Optional subtle live colored body silhouettes during lobby & active dodge rounds
    if (state.showLiveOutlines && state.visionFrame && state.phase !== 'SNAPSHOT') {
      const now = performance.now();
      if (!this.lastMaskOverlay || now - this.lastMaskUpdateTs > 50) {
        this.lastMaskOverlay = buildSilhouetteOverlay(
          state.visionFrame.players,
          null,
          state.visionFrame.maskWidth,
          state.visionFrame.maskHeight,
          { showFill: false, outlineRadius: 1 }
        );
        this.lastMaskUpdateTs = now;
      }
      if (this.lastMaskOverlay) {
        ctx.save();
        ctx.globalAlpha = state.phase === 'LOBBY' ? 0.85 : 0.65;
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(this.lastMaskOverlay, 0, 0, W, H);
        ctx.restore();
      }
    }

    // 3. Draw active hazard boxes during ROUND_ACTIVE
    if (state.phase === 'ROUND_ACTIVE' && state.currentBoxes) {
      const elapsed = state.roundElapsed;
      const enterT = Math.min(1, elapsed / 0.28);
      // Elastic ease-out scale
      const enterScale = enterT < 1
        ? 1 - Math.pow(1 - enterT, 3) * Math.cos(enterT * Math.PI * 1.4)
        : 1;
      const urgentPulse = state.roundRemaining < 1.05
        ? Math.sin(elapsed * 22) * 0.5 + 0.5
        : Math.sin(elapsed * 5) * 0.15;

      for (const b of state.currentBoxes) {
        this.drawHazardBox(ctx, b, W, H, { scale: enterScale, pulse: urgentPulse, isSnapshot: false });
      }
    }

    // 4. Giant Countdown overlay ("3", "2", "1", "GO!")
    if (state.countdownDisplay) {
      this.drawCountdownText(
        ctx,
        state.countdownDisplay.text,
        W,
        H,
        state.countdownDisplay.progress,
        state.countdownDisplay.isGo,
        state.phase === 'ROUND_ACTIVE'
      );
    }

    // 5. Tilted Polaroid Snapshot Card during SNAPSHOT phase
    if (state.phase === 'SNAPSHOT' && state.activePolaroid) {
      // Dim live video behind the floating Polaroid
      ctx.fillStyle = 'rgba(8, 12, 24, 0.34)';
      ctx.fillRect(0, 0, W, H);

      const elapsed = state.snapshotElapsed;
      // Snappy pop-in animation
      const popT = Math.min(1, elapsed / 0.24);
      const scale = popT < 0.7
        ? 0.76 + (popT / 0.7) * 0.29
        : 1.05 - ((popT - 0.7) / 0.3) * 0.05;

      const card = state.activePolaroid.canvas;
      const targetH = H * 0.78;
      const targetW = targetH * (card.width / card.height);

      ctx.save();
      ctx.translate(W / 2, H * 0.54);
      ctx.rotate(state.activePolaroid.tiltRad);
      ctx.scale(scale, scale);

      ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
      ctx.shadowBlur = 38;
      ctx.shadowOffsetY = 16;

      ctx.drawImage(card, -targetW / 2, -targetH / 2, targetW, targetH);
      ctx.restore();
    }

    // 6. Camera Shutter White Flash!
    if (state.flashAlpha > 0.01) {
      ctx.fillStyle = `rgba(255, 255, 255, ${state.flashAlpha.toFixed(3)})`;
      ctx.fillRect(0, 0, W, H);
    }

    // 7. Confetti particle burst
    if (this.confetti.length > 0) {
      this._updateAndDrawConfetti(ctx, dt);
    }
  }

  _drawCoverVideo(ctx, source, W, H, mirror) {
    const sw = source.videoWidth || source.width;
    const sh = source.videoHeight || source.height;
    if (!sw || !sh) return;

    const targetAspect = W / H;
    const srcAspect = sw / sh;
    let sx = 0, sy = 0, cropW = sw, cropH = sh;

    if (srcAspect > targetAspect) {
      cropW = sh * targetAspect;
      sx = (sw - cropW) / 2;
    } else {
      cropH = sw / targetAspect;
      sy = (sh - cropH) / 2;
    }

    ctx.save();
    if (mirror) {
      ctx.translate(W, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(source, sx, sy, cropW, cropH, 0, 0, W, H);
    ctx.restore();
  }

  _updateAndDrawConfetti(ctx, dt) {
    const next = [];
    for (const p of this.confetti) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 680 * dt; // gravity
      p.vx *= 0.985;
      p.rot += p.vrot * dt;
      p.life -= p.decay * dt;
      if (p.life <= 0) continue;

      ctx.save();
      ctx.globalAlpha = Math.min(1, p.life * 1.4);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size * 0.32, p.size, p.size * 0.64);
      ctx.restore();

      next.push(p);
    }
    this.confetti = next;
  }
}
