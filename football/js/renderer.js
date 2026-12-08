/**
 * Locked 60-144 FPS Pre-Cached Sprite Renderer for Football / Puck Duel!
 * Pre-renders the entire court overlay, glossy mallets, spinning football & purple puck,
 * Persian countdown sprites, spiky comic-book GOAL explosion, and live AR Golden Crown!
 */

import { WORLD_W, WORLD_H, ARENA, PADDLE_RADIUS, PUCK_RADIUS } from './physics.js';

export class FootballRenderer {
  constructor(canvas, arenaCanvas = null) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: true });
    this.arenaCanvas = arenaCanvas;
    this.ballStyle = 'football'; // 'football' | 'puck'

    this.sparks = [];
    this.confetti = [];
    this.rings = [];
    this.goalBurst = null; // { x, y, color, elapsed }

    // Pre-render all static/repeated elements ONCE -> ultra-low <0.3ms draw time!
    this.arenaOverlay = this._buildArenaOverlay();
    if (this.arenaCanvas) {
      const actx = this.arenaCanvas.getContext('2d');
      actx.clearRect(0, 0, this.arenaCanvas.width, this.arenaCanvas.height);
      actx.fillStyle = 'rgba(10, 18, 35, 0.14)';
      actx.fillRect(0, 0, this.arenaCanvas.width, this.arenaCanvas.height);
      actx.drawImage(this.arenaOverlay, 0, 0, this.arenaCanvas.width, this.arenaCanvas.height);
    }
    this.redPaddleSprite = this._buildPaddleSprite('#FF4436', '#C81E1E', '#FF8E85', false);
    this.bluePaddleSprite = this._buildPaddleSprite('#14A8F8', '#0268B5', '#7CE0FF', false);
    this.botPaddleSprite = this._buildPaddleSprite('#14A8F8', '#0268B5', '#7CE0FF', true);
    this.footballSprite = this._buildFootballSprite();
    this.puckSprite = this._buildClassicPuckSprite();
    this.crownSprite = this._buildCrownSprite();
    this.countdownSprites = {};
  }

  setBallStyle(style) {
    this.ballStyle = style === 'puck' ? 'puck' : 'football';
  }

  /**
   * Pre-renders the entire Air-Hockey / Football court frame with Red & Blue goals.
   */
  _buildArenaOverlay() {
    const c = document.createElement('canvas');
    c.width = WORLD_W;
    c.height = WORLD_H;
    const ctx = c.getContext('2d');

    const r = ARENA.rail;
    const L = ARENA.left;
    const R = ARENA.right;
    const T = ARENA.top;
    const B = ARENA.bottom;
    const GT = ARENA.goalTop;
    const GB = ARENA.goalBottom;

    // Subtle field lines over the live webcam
    ctx.save();
    // Center dashed divider line
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
    ctx.lineWidth = 5;
    ctx.setLineDash([18, 16]);
    ctx.beginPath();
    ctx.moveTo(ARENA.midX, T + 8);
    ctx.lineTo(ARENA.midX, B - 8);
    ctx.stroke();
    ctx.setLineDash([]);

    // Center kickoff circle
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(ARENA.midX, ARENA.midY, 108, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.beginPath();
    ctx.arc(ARENA.midX, ARENA.midY, 10, 0, Math.PI * 2);
    ctx.fill();

    // Left & Right penalty arcs around goal mouths
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(255, 76, 62, 0.38)';
    ctx.beginPath();
    ctx.arc(L, ARENA.midY, (GB - GT) * 0.54, -Math.PI / 2, Math.PI / 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(20, 168, 248, 0.38)';
    ctx.beginPath();
    ctx.arc(R, ARENA.midY, (GB - GT) * 0.54, Math.PI / 2, Math.PI * 1.5);
    ctx.stroke();

    // Soft glowing net tint inside each goal mouth
    const leftNet = ctx.createLinearGradient(0, 0, L + 55, 0);
    leftNet.addColorStop(0, 'rgba(239, 68, 68, 0.58)');
    leftNet.addColorStop(1, 'rgba(239, 68, 68, 0)');
    ctx.fillStyle = leftNet;
    ctx.fillRect(0, GT, L + 55, GB - GT);

    const rightNet = ctx.createLinearGradient(WORLD_W, 0, R - 55, 0);
    rightNet.addColorStop(0, 'rgba(20, 168, 248, 0.58)');
    rightNet.addColorStop(1, 'rgba(20, 168, 248, 0)');
    ctx.fillStyle = rightNet;
    ctx.fillRect(R - 55, GT, WORLD_W - (R - 55), GB - GT);

    // Subtle chevron arrows pointing into each goal (matching the video!)
    ctx.font = '900 44px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255, 130, 120, 0.52)';
    ctx.fillText('‹‹', L + 46, ARENA.midY);
    ctx.fillStyle = 'rgba(110, 210, 255, 0.52)';
    ctx.fillText('››', R - 46, ARENA.midY);

    // Chunky Cream/White Arena Outer Rails (leaving goal openings open!)
    const railGrad = ctx.createLinearGradient(0, 0, 0, WORLD_H);
    railGrad.addColorStop(0, '#F8FAFC');
    railGrad.addColorStop(0.5, '#E2E8F0');
    railGrad.addColorStop(1, '#CBD5E1');
    ctx.fillStyle = railGrad;

    // Top & Bottom full rails
    ctx.fillRect(0, 0, WORLD_W, r);
    ctx.fillRect(0, WORLD_H - r, WORLD_W, r);

    // Left rail segments (above & below Red Goal)
    ctx.fillRect(0, 0, r, GT);
    ctx.fillRect(0, GB, r, WORLD_H - GB);

    // Right rail segments (above & below Blue Goal)
    ctx.fillRect(WORLD_W - r, 0, r, GT);
    ctx.fillRect(WORLD_W - r, GB, r, WORLD_H - GB);

    // Colored corner trim & goal bars (Red on left half, Blue on right half!)
    ctx.fillStyle = '#FF4436';
    ctx.fillRect(0, GT, 14, GB - GT); // Red goal back bar
    ctx.fillRect(r - 7, r, 7, GT - r);
    ctx.fillRect(r - 7, GB, 7, B - GB);
    ctx.fillRect(r, r - 6, ARENA.midX - r, 6);
    ctx.fillRect(r, B, ARENA.midX - r, 6);

    ctx.fillStyle = '#14A8F8';
    ctx.fillRect(WORLD_W - 14, GT, 14, GB - GT); // Blue goal back bar
    ctx.fillRect(R, r, 7, GT - r);
    ctx.fillRect(R, GB, 7, B - GB);
    ctx.fillRect(ARENA.midX, r - 6, R - ARENA.midX, 6);
    ctx.fillRect(ARENA.midX, B, R - ARENA.midX, 6);

    // Metallic rounded goalposts
    const posts = [
      { x: L, y: GT, col: '#FF4436' },
      { x: L, y: GB, col: '#FF4436' },
      { x: R, y: GT, col: '#14A8F8' },
      { x: R, y: GB, col: '#14A8F8' }
    ];
    for (const pt of posts) {
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, ARENA.postRadius + 2, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, ARENA.postRadius - 3, 0, Math.PI * 2);
      ctx.fillStyle = pt.col;
      ctx.fill();
    }

    ctx.restore();
    return c;
  }

  _buildPaddleSprite(mainHex, darkHex, hiHex, isBot) {
    const pad = 22;
    const rad = PADDLE_RADIUS;
    const size = (rad + pad) * 2;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    const cx = size / 2;
    const cy = size / 2;

    // Baked shadow
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 5;

    // Outer white rim
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.restore();

    // Main glossy body
    const bodyGrad = ctx.createRadialGradient(cx - rad * 0.25, cy - rad * 0.25, 6, cx, cy, rad);
    bodyGrad.addColorStop(0, hiHex);
    bodyGrad.addColorStop(0.55, mainHex);
    bodyGrad.addColorStop(1, darkHex);
    ctx.beginPath();
    ctx.arc(cx, cy, rad - 5, 0, Math.PI * 2);
    ctx.fillStyle = bodyGrad;
    ctx.fill();

    // Recessed inner trench (classic air-hockey mallet look!)
    ctx.beginPath();
    ctx.arc(cx, cy, rad * 0.56, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.22)';
    ctx.lineWidth = 6;
    ctx.stroke();

    // Center raised grip knob
    const knobGrad = ctx.createRadialGradient(cx - 8, cy - 8, 3, cx, cy, rad * 0.42);
    knobGrad.addColorStop(0, '#FFFFFF');
    knobGrad.addColorStop(0.35, hiHex);
    knobGrad.addColorStop(1, mainHex);
    ctx.beginPath();
    ctx.arc(cx, cy, rad * 0.36, 0, Math.PI * 2);
    ctx.fillStyle = knobGrad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Subtle cute bot visor mark on Bot mallet
    if (isBot) {
      ctx.fillStyle = '#0F172A';
      ctx.beginPath();
      ctx.roundRect(cx - 17, cy - 9, 34, 18, 8);
      ctx.fill();
      ctx.fillStyle = '#38BDF8';
      ctx.beginPath();
      ctx.arc(cx - 7, cy, 4, 0, Math.PI * 2);
      ctx.arc(cx + 7, cy, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    return { canvas: c, half: size / 2 };
  }

  _buildFootballSprite() {
    const pad = 18;
    const rad = PUCK_RADIUS;
    const size = (rad + pad) * 2;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    const cx = size / 2;
    const cy = size / 2;

    // Outer neon glow rim so the ball pops on EVERY webcam background!
    ctx.save();
    ctx.shadowColor = 'rgba(139, 92, 246, 0.75)';
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.restore();

    // Crisp soccer ball sphere gradient
    const g = ctx.createRadialGradient(cx - rad * 0.3, cy - rad * 0.3, 4, cx, cy, rad);
    g.addColorStop(0, '#FFFFFF');
    g.addColorStop(0.75, '#E2E8F0');
    g.addColorStop(1, '#94A3B8');
    ctx.beginPath();
    ctx.arc(cx, cy, rad - 3, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();

    // Classic soccer pentagons clipped inside ball
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, rad - 3, 0, Math.PI * 2);
    ctx.clip();

    const drawPentagon = (px, py, pr, rot = 0) => {
      ctx.beginPath();
      for (let i = 0; i < 5; i++) {
        const a = rot + (i * Math.PI * 2) / 5 - Math.PI / 2;
        const vx = px + Math.cos(a) * pr;
        const vy = py + Math.sin(a) * pr;
        if (i === 0) ctx.moveTo(vx, vy);
        else ctx.lineTo(vx, vy);
      }
      ctx.closePath();
      ctx.fillStyle = '#1E1B4B';
      ctx.fill();
    };

    // Center pentagon + 5 surrounding seam pentagons
    drawPentagon(cx, cy, rad * 0.34, 0);
    ctx.strokeStyle = 'rgba(30, 27, 75, 0.5)';
    ctx.lineWidth = 2.5;
    for (let i = 0; i < 5; i++) {
      const a = (i * Math.PI * 2) / 5 - Math.PI / 2;
      const sx = cx + Math.cos(a) * rad * 0.34;
      const sy = cy + Math.sin(a) * rad * 0.34;
      const ex = cx + Math.cos(a) * rad * 0.85;
      const ey = cy + Math.sin(a) * rad * 0.85;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      drawPentagon(cx + Math.cos(a) * rad * 0.98, cy + Math.sin(a) * rad * 0.98, rad * 0.32, a);
    }
    ctx.restore();

    // Crisp purple-gold arcade outer ring
    ctx.beginPath();
    ctx.arc(cx, cy, rad - 2, 0, Math.PI * 2);
    ctx.strokeStyle = '#7C3AED';
    ctx.lineWidth = 4.5;
    ctx.stroke();

    return { canvas: c, half: size / 2 };
  }

  _buildClassicPuckSprite() {
    const pad = 18;
    const rad = PUCK_RADIUS;
    const size = (rad + pad) * 2;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    const cx = size / 2;
    const cy = size / 2;

    ctx.save();
    ctx.shadowColor = 'rgba(109, 40, 217, 0.7)';
    ctx.shadowBlur = 16;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.restore();

    const g = ctx.createRadialGradient(cx - 12, cy - 12, 4, cx, cy, rad);
    g.addColorStop(0, '#A78BFA');
    g.addColorStop(0.45, '#6D28D9');
    g.addColorStop(1, '#3B0764');
    ctx.beginPath();
    ctx.arc(cx, cy, rad - 4, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, rad * 0.62, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.38)';
    ctx.lineWidth = 4;
    ctx.stroke();

    return { canvas: c, half: size / 2 };
  }

  /**
   * Shiny Royal Golden Crown sprite for the live AR Winner celebration!
   */
  _buildCrownSprite() {
    const c = document.createElement('canvas');
    c.width = 220;
    c.height = 160;
    const ctx = c.getContext('2d');

    ctx.save();
    ctx.shadowColor = 'rgba(250, 204, 21, 0.75)';
    ctx.shadowBlur = 18;

    const g = ctx.createLinearGradient(0, 20, 0, 140);
    g.addColorStop(0, '#FEF08A');
    g.addColorStop(0.5, '#FACC15');
    g.addColorStop(1, '#CA8A04');
    ctx.fillStyle = g;
    ctx.strokeStyle = '#92400E';
    ctx.lineWidth = 6;
    ctx.lineJoin = 'round';

    ctx.beginPath();
    ctx.moveTo(30, 132);
    ctx.lineTo(18, 48);
    ctx.lineTo(68, 84);
    ctx.lineTo(110, 24);
    ctx.lineTo(152, 84);
    ctx.lineTo(202, 48);
    ctx.lineTo(190, 132);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Crown jewels
    const gems = [
      { x: 110, y: 98, col: '#EF4444', r: 12 },
      { x: 64, y: 106, col: '#0EA5E9', r: 9 },
      { x: 156, y: 106, col: '#0EA5E9', r: 9 }
    ];
    for (const gm of gems) {
      ctx.beginPath();
      ctx.arc(gm.x, gm.y, gm.r, 0, Math.PI * 2);
      ctx.fillStyle = gm.col;
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    // Tip pearls
    for (const [px, py] of [[18, 44], [110, 20], [202, 44]]) {
      ctx.beginPath();
      ctx.arc(px, py, 9, 0, Math.PI * 2);
      ctx.fillStyle = '#FEF9C3';
      ctx.fill();
      ctx.strokeStyle = '#B45309';
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    return c;
  }

  _getCountdownSprite(text, accent) {
    const key = `${text}_${accent}`;
    if (this.countdownSprites[key]) return this.countdownSprites[key];

    const isWord = text.length > 2;
    const fontSize = isWord ? 185 : 250;
    const w = isWord ? 660 : 340;
    const h = 340;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d');

    ctx.direction = 'rtl';
    ctx.translate(w / 2, h / 2);
    ctx.font = `900 ${fontSize}px "Vazirmatn", "Segoe UI", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';

    ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 8;
    ctx.lineWidth = 22;
    ctx.strokeStyle = accent === 'gold' ? '#FFFFFF' : '#0F172A';
    ctx.strokeText(text, 0, 0);

    ctx.shadowColor = 'transparent';
    const grad = ctx.createLinearGradient(0, -fontSize / 2, 0, fontSize / 2);
    if (accent === 'gold') {
      grad.addColorStop(0, '#FDE047');
      grad.addColorStop(1, '#F97316');
    } else if (accent === 'red') {
      grad.addColorStop(0, '#FF9B85');
      grad.addColorStop(1, '#EF4444');
    } else if (accent === 'blue') {
      grad.addColorStop(0, '#7DD3FC');
      grad.addColorStop(1, '#0284C7');
    } else {
      grad.addColorStop(0, '#FFFFFF');
      grad.addColorStop(1, '#CFEFFF');
    }
    ctx.fillStyle = grad;
    ctx.fillText(text, 0, 0);

    this.countdownSprites[key] = c;
    return c;
  }

  spawnImpact(x, y, color, count = 12, speedScale = 1) {
    this.rings.push({ x, y, r: 22, maxR: 95 + speedScale * 45, color, life: 1 });
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = (140 + Math.random() * 340) * speedScale;
      this.sparks.push({
        x, y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        size: 5 + Math.random() * 7,
        color,
        life: 1,
        decay: 2.2 + Math.random() * 1.4
      });
    }
  }

  triggerGoalExplosion(x, y, scorerSlot) {
    const color = scorerSlot === 0 ? '#FF4436' : '#14A8F8';
    this.goalBurst = { x, y, color, scorerSlot, elapsed: 0 };
    this.spawnImpact(x, y, color, 28, 1.5);
    this.spawnConfetti(WORLD_W / 2, WORLD_H * 0.38, 55);
  }

  spawnConfetti(cx, cy, count = 55) {
    const colors = ['#FFE01B', '#FF4436', '#14A8F8', '#FFFFFF', '#A855F7', '#4ADE80'];
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 200 + Math.random() * 580;
      this.confetti.push({
        x: cx + (Math.random() - 0.5) * 320,
        y: cy + (Math.random() - 0.5) * 180,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 200,
        size: 8 + Math.random() * 11,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 14,
        color: colors[Math.floor(Math.random() * colors.length)],
        life: 1,
        decay: 0.42 + Math.random() * 0.42
      });
    }
  }

  clearEffects() {
    this.sparks = [];
    this.confetti = [];
    this.rings = [];
    this.goalBurst = null;
  }

  /**
   * Main 60-144 FPS render function.
   */
  render(state, dt) {
    const ctx = this.ctx;
    const W = this.canvas.width;
    const H = this.canvas.height;
    const sx = W / WORLD_W;
    const sy = H / WORLD_H;

    // 1. In real webcam mode, <video> & <canvas id="arena-canvas"> are hardware-composited
    //    underneath this transparent canvas -> ZERO video copy & ZERO arena redraw per frame!
    ctx.clearRect(0, 0, W, H);

    ctx.save();
    // Apply punchy micro screen-shake on rocket shots & goals!
    if (state.screenShake > 0.2) {
      const mag = state.screenShake * sx;
      ctx.translate((Math.random() - 0.5) * mag, (Math.random() - 0.5) * mag);
    }

    if (state.demoMode && state.videoSource) {
      // Demo simulator draws its stylized room background onto the canvas
      this._drawCoverVideo(ctx, state.videoSource, W, H, false);
      if (!this.arenaCanvas) {
        ctx.drawImage(this.arenaOverlay, 0, 0, W, H);
      } else {
        // Put demo court lines cleanly over demo backdrop
        ctx.drawImage(this.arenaOverlay, 0, 0, W, H);
      }
    } else if (!this.arenaCanvas) {
      if (state.videoSource) {
        this._drawCoverVideo(ctx, state.videoSource, W, H, state.mirrorCamera);
      }
      ctx.drawImage(this.arenaOverlay, 0, 0, W, H);
    }

    // Work in crisp 1600x900 world coordinates for all game objects
    ctx.save();
    ctx.scale(sx, sy);

    // 3. Expanding impact rings
    if (this.rings.length > 0) {
      const nextRings = [];
      for (const rg of this.rings) {
        rg.life -= dt * 3.4;
        if (rg.life <= 0) continue;
        const rad = rg.r + (rg.maxR - rg.r) * (1 - rg.life);
        ctx.save();
        ctx.globalAlpha = rg.life * 0.75;
        ctx.strokeStyle = rg.color;
        ctx.lineWidth = 6 * rg.life;
        ctx.beginPath();
        ctx.arc(rg.x, rg.y, rad, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        nextRings.push(rg);
      }
      this.rings = nextRings;
    }

    // 4. Puck speed ribbon trail + spinning football/puck sprite
    const puck = state.puck;
    if (puck && puck.active) {
      if (puck.trail.length > 2) {
        for (let i = 1; i < puck.trail.length; i++) {
          const pt = puck.trail[i];
          const ratio = i / puck.trail.length;
          const spdAlpha = Math.min(0.45, Math.max(0, (pt.speed - 550) / 1500) * 0.45);
          if (spdAlpha <= 0.02) continue;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, PUCK_RADIUS * ratio * 0.88, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(139, 92, 246, ${(spdAlpha * ratio).toFixed(3)})`;
          ctx.fill();
        }
      }

      const bSprite = this.ballStyle === 'puck' ? this.puckSprite : this.footballSprite;
      ctx.save();
      ctx.translate(puck.x, puck.y);
      if (this.ballStyle === 'football') ctx.rotate(puck.angle);
      ctx.drawImage(bSprite.canvas, -bSprite.half, -bSprite.half);
      ctx.restore();
    }

    // 5. Left (Red) & Right (Blue / Bot) Paddles
    const pads = state.paddles;
    if (pads && state.phase !== 'LOADING') {
      const pSprites = [
        this.redPaddleSprite,
        state.mode === 'bot' ? this.botPaddleSprite : this.bluePaddleSprite
      ];
      for (let i = 0; i < 2; i++) {
        const pad = pads[i];
        const sp = pSprites[i];
        const hitScale = 1 + pad.hitGlow * 0.14;
        ctx.save();
        ctx.translate(pad.x, pad.y);
        ctx.scale(hitScale, hitScale);
        ctx.drawImage(sp.canvas, -sp.half, -sp.half);
        ctx.restore();
      }
    }

    // 6. Spiky Comic-Book GOAL Burst (matches the exact video explosion effect!)
    if (this.goalBurst) {
      this.goalBurst.elapsed += dt;
      const t = this.goalBurst.elapsed;
      if (t > 1.05) {
        this.goalBurst = null;
      } else {
        const pop = Math.min(1, t / 0.14);
        const fade = t > 0.72 ? Math.max(0, 1 - (t - 0.72) / 0.33) : 1;
        const scale = (0.35 + pop * 0.85) * (1 + Math.sin(t * 28) * 0.04);
        this._drawComicStarburst(ctx, this.goalBurst.x, this.goalBurst.y, 138 * scale, this.goalBurst.color, fade);
      }
    }

    // 7. Live AR Golden Crown on Winner's Real Head (just like 0:41 in the video!)
    if (state.crowns && state.crowns.length > 0) {
      const bob = Math.sin(performance.now() * 0.006) * 10;
      for (const cr of state.crowns) {
        if (!cr) continue;
        const cw = Math.max(125, Math.min(230, cr.size * WORLD_H * 1.15));
        const ch = cw * (this.crownSprite.height / this.crownSprite.width);
        ctx.drawImage(
          this.crownSprite,
          cr.x * WORLD_W - cw / 2,
          cr.y * WORLD_H - ch * 0.75 + bob,
          cw,
          ch
        );
      }
    }

    // 8. Impact Sparks
    if (this.sparks.length > 0) {
      const next = [];
      for (const sp of this.sparks) {
        sp.x += sp.vx * dt;
        sp.y += sp.vy * dt;
        sp.vx *= 0.94;
        sp.vy *= 0.94;
        sp.life -= sp.decay * dt;
        if (sp.life <= 0) continue;
        ctx.globalAlpha = sp.life;
        ctx.fillStyle = sp.color;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, sp.size * sp.life, 0, Math.PI * 2);
        ctx.fill();
        next.push(sp);
      }
      ctx.globalAlpha = 1;
      this.sparks = next;
    }

    // 9. Confetti
    if (this.confetti.length > 0) {
      const next = [];
      for (const p of this.confetti) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 760 * dt;
        p.vx *= 0.985;
        p.rot += p.vrot * dt;
        p.life -= p.decay * dt;
        if (p.life <= 0) continue;
        ctx.save();
        ctx.globalAlpha = Math.min(1, p.life * 1.4);
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size * 0.34, p.size, p.size * 0.68);
        ctx.restore();
        next.push(p);
      }
      this.confetti = next;
    }

    // 10. Giant Cached Persian Overlay Text (Countdown ۳-۲-۱-شروع! or گل!)
    if (state.bannerDisplay) {
      const { text, progress, accent = 'white' } = state.bannerDisplay;
      const sp = this._getCountdownSprite(text, accent);
      const t = Math.min(1, progress * 3.4);
      const scale = t < 0.55 ? 0.38 + (t / 0.55) * 0.84 : 1.22 - ((t - 0.55) / 0.45) * 0.22;
      const alpha = progress > 0.84 ? Math.max(0, 1 - (progress - 0.84) / 0.16) : 1;
      const dw = sp.width * 1.05 * scale;
      const dh = sp.height * 1.05 * scale;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.drawImage(sp, ARENA.midX - dw / 2, ARENA.midY - dh / 2, dw, dh);
      ctx.restore();
    }

    ctx.restore();
    ctx.restore();
  }

  _drawComicStarburst(ctx, cx, cy, outerR, strokeColor, alpha) {
    const spikes = 13;
    const innerR = outerR * 0.54;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(cx, cy);
    ctx.beginPath();
    for (let i = 0; i < spikes * 2; i++) {
      const r = i % 2 === 0 ? outerR : innerR;
      const a = (i * Math.PI) / spikes;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.lineWidth = 14;
    ctx.strokeStyle = strokeColor;
    ctx.lineJoin = 'miter';
    ctx.stroke();
    ctx.restore();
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
}
