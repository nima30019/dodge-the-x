/**
 * Locked 60-144 FPS Pre-Cached Neon Party Renderer for «قِرِش بده! | GHERESH BEDE»
 * Renders on a transparent canvas layered over hardware-composited native <video>:
 *  - 5 pre-rendered 3D-styled glowing collectible sprites (zero runtime shadowBlur!)
 *  - Beat-reactive center split divider & bottom audio equalizer wave
 *  - Live AR Floating Crown above the leading player's head
 *  - Explosion bursts, floating score/combo/rhythm popups, confetti, & optional Debug Skeleton
 */

import { GAME_CONFIG } from './config.js';

const W = GAME_CONFIG.worldWidth;
const H = GAME_CONFIG.worldHeight;

const FA_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
function toFa(n) {
  return String(n).replace(/\d/g, (d) => FA_DIGITS[Number(d)]);
}

const SKELETON_EDGES = [
  ['lShoulder', 'rShoulder'], ['lShoulder', 'lHip'], ['rShoulder', 'rHip'], ['lHip', 'rHip'],
  ['lShoulder', 'lElbow'], ['lElbow', 'lHand'], ['rShoulder', 'rElbow'], ['rElbow', 'rHand'],
  ['lHip', 'lKnee'], ['lKnee', 'lAnkle'], ['rHip', 'rKnee'], ['rKnee', 'rAnkle']
];

export class GhereshRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: true });

    this.vfxIntensity = 1.0; // tunable in Settings
    this.showDebug = false;

    this.particles = [];
    this.popups = [];
    this.rings = [];
    this.confetti = [];
    this.bannerSprites = {};

    // Pre-render all collectible sprites + crown ONCE!
    this.itemSprites = {
      coin: this._buildCoinSprite(),
      diamond: this._buildDiamondSprite(),
      crystal: this._buildCrystalSprite(),
      star: this._buildStarSprite(),
      multiplier: this._buildMultiplierSprite()
    };
    this.crownSprite = this._buildCrownSprite();
  }

  setVfxIntensity(val) {
    this.vfxIntensity = Math.max(0.25, Math.min(1.5, val));
  }

  setShowDebug(enabled) {
    this.showDebug = Boolean(enabled);
  }

  clearEffects() {
    this.particles = [];
    this.popups = [];
    this.rings = [];
    this.confetti = [];
  }

  // =====================================================================
  // PRE-RENDERED 3D-STYLE NEON COLLECTIBLE SPRITES (ZERO RUNTIME BLUR!)
  // =====================================================================
  _buildCoinSprite() {
    const size = 148;
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const ctx = c.getContext('2d');
    const cx = size / 2, cy = size / 2, r = 46;

    ctx.save();
    ctx.shadowColor = 'rgba(255, 215, 0, 0.85)';
    ctx.shadowBlur = 22;
    const rim = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    rim.addColorStop(0, '#FFF7B2');
    rim.addColorStop(0.5, '#FACC15');
    rim.addColorStop(1, '#B45309');
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = rim;
    ctx.fill();
    ctx.restore();

    // Inner recessed metallic disc
    const inner = ctx.createRadialGradient(cx - 12, cy - 12, 4, cx, cy, r * 0.78);
    inner.addColorStop(0, '#FEF08A');
    inner.addColorStop(0.65, '#F59E0B');
    inner.addColorStop(1, '#D97706');
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.78, 0, Math.PI * 2);
    ctx.fillStyle = inner;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.65)';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Star emblem inside coin
    this._drawStarPath(ctx, cx, cy, 5, 20, 9);
    ctx.fillStyle = '#FFFBEB';
    ctx.fill();

    return { canvas: c, half: size / 2 };
  }

  _buildDiamondSprite() {
    const size = 152;
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const ctx = c.getContext('2d');
    const cx = size / 2, cy = size / 2;

    ctx.save();
    ctx.shadowColor = 'rgba(56, 189, 248, 0.9)';
    ctx.shadowBlur = 24;

    const g = ctx.createLinearGradient(cx - 46, cy - 42, cx + 46, cy + 48);
    g.addColorStop(0, '#E0F2FE');
    g.addColorStop(0.4, '#38BDF8');
    g.addColorStop(1, '#1D4ED8');

    ctx.beginPath();
    ctx.moveTo(cx - 26, cy - 38);
    ctx.lineTo(cx + 26, cy - 38);
    ctx.lineTo(cx + 48, cy - 10);
    ctx.lineTo(cx, cy + 48);
    ctx.lineTo(cx - 48, cy - 10);
    ctx.closePath();
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = '#FFFFFF';
    ctx.stroke();
    ctx.restore();

    // Facet highlight lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(cx - 48, cy - 10); ctx.lineTo(cx + 48, cy - 10);
    ctx.moveTo(cx - 26, cy - 38); ctx.lineTo(cx - 14, cy - 10); ctx.lineTo(cx, cy + 48);
    ctx.moveTo(cx + 26, cy - 38); ctx.lineTo(cx + 14, cy - 10); ctx.lineTo(cx, cy + 48);
    ctx.stroke();

    return { canvas: c, half: size / 2 };
  }

  _buildCrystalSprite() {
    const size = 160;
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const ctx = c.getContext('2d');
    const cx = size / 2, cy = size / 2;

    ctx.save();
    ctx.shadowColor = 'rgba(192, 132, 252, 0.95)';
    ctx.shadowBlur = 26;
    const g = ctx.createLinearGradient(cx, cy - 52, cx, cy + 52);
    g.addColorStop(0, '#F5D0FE');
    g.addColorStop(0.45, '#C084FC');
    g.addColorStop(1, '#6D28D9');

    ctx.beginPath();
    ctx.moveTo(cx, cy - 54);
    ctx.lineTo(cx + 38, cy - 16);
    ctx.lineTo(cx + 30, cy + 34);
    ctx.lineTo(cx, cy + 54);
    ctx.lineTo(cx - 30, cy + 34);
    ctx.lineTo(cx - 38, cy - 16);
    ctx.closePath();
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#FFFFFF';
    ctx.stroke();
    ctx.restore();

    // Glowing lightning bolt core
    ctx.fillStyle = '#FEF08A';
    ctx.beginPath();
    ctx.moveTo(cx + 6, cy - 26);
    ctx.lineTo(cx - 14, cy + 3);
    ctx.lineTo(cx - 1, cy + 3);
    ctx.lineTo(cx - 8, cy + 28);
    ctx.lineTo(cx + 15, cy - 3);
    ctx.lineTo(cx + 2, cy - 3);
    ctx.closePath();
    ctx.fill();

    return { canvas: c, half: size / 2 };
  }

  _buildStarSprite() {
    const size = 168;
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const ctx = c.getContext('2d');
    const cx = size / 2, cy = size / 2;

    ctx.save();
    ctx.shadowColor = 'rgba(250, 204, 21, 0.95)';
    ctx.shadowBlur = 28;
    this._drawStarPath(ctx, cx, cy, 5, 56, 26);
    const g = ctx.createRadialGradient(cx, cy - 10, 6, cx, cy, 56);
    g.addColorStop(0, '#FFFFFF');
    g.addColorStop(0.4, '#FDE047');
    g.addColorStop(1, '#F97316');
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#FFFFFF';
    ctx.stroke();
    ctx.restore();

    return { canvas: c, half: size / 2 };
  }

  _buildMultiplierSprite() {
    const size = 164;
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const ctx = c.getContext('2d');
    const cx = size / 2, cy = size / 2, r = 50;

    ctx.save();
    ctx.shadowColor = 'rgba(251, 146, 60, 0.95)';
    ctx.shadowBlur = 26;
    const g = ctx.createRadialGradient(cx - 10, cy - 12, 6, cx, cy, r);
    g.addColorStop(0, '#FEF08A');
    g.addColorStop(0.5, '#F97316');
    g.addColorStop(1, '#DC2626');
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = '#FFFFFF';
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '900 44px "Vazirmatn", "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('۲×', cx, cy + 3);

    return { canvas: c, half: size / 2 };
  }

  _drawStarPath(ctx, cx, cy, spikes, outerR, innerR) {
    ctx.beginPath();
    for (let i = 0; i < spikes * 2; i++) {
      const r = i % 2 === 0 ? outerR : innerR;
      const a = (i * Math.PI) / spikes - Math.PI / 2;
      const x = cx + Math.cos(a) * r;
      const y = cy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }

  _buildCrownSprite() {
    const c = document.createElement('canvas');
    c.width = 210; c.height = 150;
    const ctx = c.getContext('2d');
    ctx.save();
    ctx.shadowColor = 'rgba(250, 204, 21, 0.85)';
    ctx.shadowBlur = 18;
    const g = ctx.createLinearGradient(0, 18, 0, 134);
    g.addColorStop(0, '#FEF08A');
    g.addColorStop(0.55, '#FACC15');
    g.addColorStop(1, '#CA8A04');
    ctx.fillStyle = g;
    ctx.strokeStyle = '#92400E';
    ctx.lineWidth = 6;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(28, 126); ctx.lineTo(16, 44); ctx.lineTo(66, 80);
    ctx.lineTo(105, 22); ctx.lineTo(144, 80); ctx.lineTo(194, 44);
    ctx.lineTo(182, 126); ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    for (const [gx, gy, col, gr] of [[105, 92, '#FF4F7B', 11], [62, 100, '#00D2FF', 8.5], [148, 100, '#00D2FF', 8.5]]) {
      ctx.beginPath();
      ctx.arc(gx, gy, gr, 0, Math.PI * 2);
      ctx.fillStyle = col;
      ctx.fill();
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
    return c;
  }

  _getBannerSprite(text, accent) {
    const key = `${text}_${accent}`;
    if (this.bannerSprites[key]) return this.bannerSprites[key];
    const isWord = text.length > 2;
    const fontSize = isWord ? 150 : 250;
    const w = isWord ? 820 : 340;
    const h = 340;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.direction = 'rtl';
    ctx.translate(w / 2, h / 2);
    ctx.font = `900 ${fontSize}px "Vazirmatn", "Segoe UI", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';

    ctx.shadowColor = 'rgba(0, 0, 0, 0.52)';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 8;
    ctx.lineWidth = 20;
    ctx.strokeStyle = accent === 'gold' ? '#FFFFFF' : '#0F172A';
    ctx.strokeText(text, 0, 0);
    ctx.shadowColor = 'transparent';

    const g = ctx.createLinearGradient(0, -fontSize / 2, 0, fontSize / 2);
    if (accent === 'gold') { g.addColorStop(0, '#FEF08A'); g.addColorStop(1, '#FF4F7B'); }
    else { g.addColorStop(0, '#FFFFFF'); g.addColorStop(1, '#A5F3FC'); }
    ctx.fillStyle = g;
    ctx.fillText(text, 0, 0);

    this.bannerSprites[key] = c;
    return c;
  }

  spawnCollectVfx(x, y, itemType, result, playerColor) {
    const def = GAME_CONFIG.items[itemType] || GAME_CONFIG.items.coin;
    const n = Math.round((itemType === 'star' || itemType === 'crystal' ? 24 : 14) * this.vfxIntensity);
    this.rings.push({ x, y, r: 22, maxR: 135, color: def.color, life: 1 });

    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 160 + Math.random() * 440;
      this.particles.push({
        x, y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 60,
        size: 6 + Math.random() * 9,
        color: i % 3 === 0 ? '#FFFFFF' : (i % 2 === 0 ? def.color : playerColor),
        life: 1,
        decay: 1.8 + Math.random() * 1.2
      });
    }

    // Floating crisp Persian score popup!
    let sub = '';
    if (result.comboLabel) sub = result.comboLabel;
    else if (result.onBeat) sub = 'روی ریتم! 🎵';
    else if (result.variety) sub = 'تنوع حرکت! ✨';

    this.popups.push({
      x,
      y: y - 18,
      text: `+${toFa(result.points)}`,
      subText: sub,
      color: def.color,
      life: 1.0,
      vy: -135
    });

    if (result.overtake) {
      this.popups.push({
        x: W * 0.5,
        y: H * 0.50,
        text: x < W / 2 ? 'بازیکن ۱ سبقت گرفت! 🔥' : 'بازیکن ۲ سبقت گرفت! 🔥',
        subText: '',
        color: '#FDE047',
        life: 1.35,
        vy: -55,
        big: true
      });
    }
  }

  spawnConfetti(cx, cy, count = 60) {
    const palette = ['#FFE01B', '#FF4F7B', '#00D2FF', '#FFFFFF', '#C084FC', '#4ADE80'];
    const total = Math.round(count * this.vfxIntensity);
    for (let i = 0; i < total; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 220 + Math.random() * 620;
      this.confetti.push({
        x: cx + (Math.random() - 0.5) * 340,
        y: cy + (Math.random() - 0.5) * 180,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 220,
        size: 8 + Math.random() * 11,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 14,
        color: palette[Math.floor(Math.random() * palette.length)],
        life: 1,
        decay: 0.4 + Math.random() * 0.4
      });
    }
  }

  render(state, dt) {
    const ctx = this.ctx;
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    const sx = cw / W;
    const sy = ch / H;

    ctx.clearRect(0, 0, cw, ch);

    // Demo mode draws stylized party background onto canvas (real webcam uses native <video> behind!)
    if (state.demoMode && state.demoCanvas) {
      ctx.drawImage(state.demoCanvas, 0, 0, cw, ch);
    }

    ctx.save();
    ctx.scale(sx, sy);

    const pulse = state.beatPulse || 0;

    // 1. Beat-Reactive Split-Screen Party Divider (2P mode) & Player Neon Side Frames
    if (state.mode === '2p') {
      // Glowing center divider pulsing on every Bandari beat!
      const lineW = 5 + pulse * 6;
      const divGrad = ctx.createLinearGradient(0, 0, 0, H);
      divGrad.addColorStop(0, 'rgba(255, 79, 123, 0.85)');
      divGrad.addColorStop(0.5, 'rgba(255, 255, 255, 0.95)');
      divGrad.addColorStop(1, 'rgba(0, 210, 255, 0.85)');
      ctx.fillStyle = divGrad;
      ctx.fillRect(W / 2 - lineW / 2, 0, lineW, H);

      // Subtle neon side accents (left = Pink/Red, right = Cyan/Blue)
      ctx.fillStyle = `rgba(255, 79, 123, ${(0.45 + pulse * 0.35).toFixed(2)})`;
      ctx.fillRect(0, 0, 10, H);
      ctx.fillStyle = `rgba(0, 210, 255, ${(0.45 + pulse * 0.35).toFixed(2)})`;
      ctx.fillRect(W - 10, 0, 10, H);
    } else {
      // 1P full-stage subtle neon border pulsing with music
      ctx.strokeStyle = `rgba(255, 79, 123, ${(0.5 + pulse * 0.4).toFixed(2)})`;
      ctx.lineWidth = 12;
      ctx.strokeRect(6, 6, W - 12, H - 12);
    }

    // 2. Subtle Bottom Beat Equalizer Wave (never covers dancers!)
    if (state.eqBins && (state.phase === 'PLAYING' || state.phase === 'VICTORY')) {
      const bins = state.eqBins;
      const barCount = 24;
      const barW = W / barCount;
      for (let i = 0; i < barCount; i++) {
        const val = (bins[i % bins.length] || 0) / 255;
        const bh = Math.max(6, (val * 68 + pulse * 22) * this.vfxIntensity);
        const isLeft = i < barCount / 2;
        ctx.fillStyle = isLeft ? 'rgba(255, 79, 123, 0.42)' : 'rgba(0, 210, 255, 0.42)';
        ctx.fillRect(i * barW + 4, H - bh, barW - 8, bh);
      }
    }

    // 3. Optional Debug Skeleton & Body Hitbox Overlay (Toggle in Settings!)
    if (this.showDebug && state.visionState) {
      this._drawDebugOverlay(ctx, state.visionState);
    }

    // 4. Subtle Dance Energy Aura Rings under players' hands when actively grooving
    if (state.visionState && state.phase === 'PLAYING') {
      for (const p of state.visionState.players) {
        if (!p || !p.present || !p.points) continue;
        const pCol = GAME_CONFIG.players[p.slot].color;
        const energy = p.moveEnergy || 0;
        if (energy > 0.1) {
          ctx.save();
          ctx.globalAlpha = Math.min(0.45, energy * 0.55);
          ctx.strokeStyle = pCol;
          ctx.lineWidth = 4;
          for (const key of ['lHand', 'rHand']) {
            const pt = p.points[key];
            if (!pt) continue;
            ctx.beginPath();
            ctx.arc(pt.x * W, pt.y * H, 26 + pulse * 10, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.restore();
        }
      }
    }

    // 5. Render Active Collectibles from Object Pool!
    if (state.items && state.phase === 'PLAYING') {
      for (const it of state.items) {
        if (!it.active) continue;
        const sp = this.itemSprites[it.type] || this.itemSprites.coin;
        const enterT = Math.min(1, it.age / 0.24);
        const enterScale = enterT < 0.7 ? (enterT / 0.7) * 1.15 : 1.15 - ((enterT - 0.7) / 0.3) * 0.15;
        const remainFrac = Math.max(0, 1 - it.age / it.lifetime);
        const fadeOut = remainFrac < 0.18 ? remainFrac / 0.18 : 1;
        const bobY = Math.sin(it.bobPhase) * 10;
        const beatScale = 1 + pulse * 0.09;
        const sxCoin = it.type === 'coin' ? 0.82 + Math.abs(Math.cos(it.spin)) * 0.20 : 1;

        ctx.save();
        ctx.globalAlpha = fadeOut;
        ctx.translate(it.x, it.y + bobY);

        // Lifetime countdown arc around collectible
        ctx.beginPath();
        ctx.arc(0, 0, it.radius + 11, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * remainFrac);
        ctx.strokeStyle = remainFrac < 0.28 ? '#FF4436' : 'rgba(255, 255, 255, 0.55)';
        ctx.lineWidth = 4;
        ctx.stroke();

        ctx.scale(enterScale * beatScale * sxCoin, enterScale * beatScale);
        ctx.drawImage(sp.canvas, -sp.half, -sp.half);
        ctx.restore();

        // Anti-cheese hint if player stood motionless touching an item!
        if (it.requiresMoveHint > 0) {
          ctx.save();
          ctx.direction = 'rtl';
          ctx.globalAlpha = Math.min(1, it.requiresMoveHint * 2);
          ctx.font = '800 22px "Vazirmatn", "Segoe UI", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = '#FDE047';
          ctx.strokeStyle = '#0F172A';
          ctx.lineWidth = 5;
          ctx.strokeText('تکون بخور! 💃', it.x, it.y - it.radius - 18);
          ctx.fillText('تکون بخور! 💃', it.x, it.y - it.radius - 18);
          ctx.restore();
        }
      }
    }

    // 6. Live Floating Leader / Winner AR Crown 👑 above Real Head!
    if (state.crowns && state.crowns.length > 0) {
      const bob = Math.sin(performance.now() * 0.0065) * 9;
      for (const cr of state.crowns) {
        if (!cr) continue;
        const cwCrown = Math.max(110, Math.min(200, cr.size * H * 1.1));
        const chCrown = cwCrown * (this.crownSprite.height / this.crownSprite.width);
        ctx.drawImage(
          this.crownSprite,
          cr.x * W - cwCrown / 2,
          cr.y * H - chCrown * 0.78 + bob,
          cwCrown,
          chCrown
        );
      }
    }

    // 7. Expanding Rings, Sparks, Popups & Confetti
    this._drawVfx(ctx, dt);

    // 8. Giant Countdown Banner (۳ - ۲ - ۱ - قِرِش بده!)
    if (state.banner) {
      const sp = this._getBannerSprite(state.banner.text, state.banner.accent || 'white');
      const t = Math.min(1, state.banner.progress * 3.4);
      const sc = t < 0.55 ? 0.4 + (t / 0.55) * 0.82 : 1.22 - ((t - 0.55) / 0.45) * 0.22;
      const al = state.banner.progress > 0.85 ? Math.max(0, 1 - (state.banner.progress - 0.85) / 0.15) : 1;
      ctx.save();
      ctx.globalAlpha = al;
      ctx.drawImage(sp, W / 2 - (sp.width * sc) / 2, H * 0.47 - (sp.height * sc) / 2, sp.width * sc, sp.height * sc);
      ctx.restore();
    }

    ctx.restore();
  }

  _drawVfx(ctx, dt) {
    if (this.rings.length > 0) {
      const next = [];
      for (const r of this.rings) {
        r.life -= dt * 3.2;
        if (r.life <= 0) continue;
        const rad = r.r + (r.maxR - r.r) * (1 - r.life);
        ctx.save();
        ctx.globalAlpha = r.life * 0.8;
        ctx.strokeStyle = r.color;
        ctx.lineWidth = 7 * r.life;
        ctx.beginPath();
        ctx.arc(r.x, r.y, rad, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        next.push(r);
      }
      this.rings = next;
    }

    if (this.particles.length > 0) {
      const next = [];
      for (const p of this.particles) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 420 * dt;
        p.vx *= 0.95;
        p.life -= p.decay * dt;
        if (p.life <= 0) continue;
        ctx.globalAlpha = p.life;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * p.life, 0, Math.PI * 2);
        ctx.fill();
        next.push(p);
      }
      ctx.globalAlpha = 1;
      this.particles = next;
    }

    if (this.popups.length > 0) {
      const next = [];
      ctx.save();
      ctx.direction = 'rtl';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const pop of this.popups) {
        pop.y += pop.vy * dt;
        pop.life -= dt * 1.15;
        if (pop.life <= 0) continue;
        ctx.globalAlpha = Math.min(1, pop.life * 1.6);
        const fs = pop.big ? 58 : 44;
        ctx.font = `900 ${fs}px "Vazirmatn", "Segoe UI", sans-serif`;
        ctx.lineWidth = 8;
        ctx.strokeStyle = '#0F172A';
        ctx.strokeText(pop.text, pop.x, pop.y);
        ctx.fillStyle = pop.color;
        ctx.fillText(pop.text, pop.x, pop.y);
        if (pop.subText) {
          ctx.font = '800 24px "Vazirmatn", "Segoe UI", sans-serif';
          ctx.lineWidth = 5;
          ctx.strokeText(pop.subText, pop.x, pop.y + 38);
          ctx.fillStyle = '#FFFFFF';
          ctx.fillText(pop.subText, pop.x, pop.y + 38);
        }
        next.push(pop);
      }
      ctx.restore();
      this.popups = next;
    }

    if (this.confetti.length > 0) {
      const next = [];
      for (const p of this.confetti) {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 740 * dt;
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
  }

  _drawDebugOverlay(ctx, visionState) {
    for (let slot = 0; slot < visionState.players.length; slot++) {
      const p = visionState.players[slot];
      const boxes = visionState.hitboxes[slot] || [];
      if (!p || !p.present || !p.points) continue;
      const col = GAME_CONFIG.players[slot].color;

      // Draw hitbox zones
      ctx.save();
      ctx.strokeStyle = col;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 3;
      for (const s of boxes) {
        if (s.kind === 'circle') {
          ctx.beginPath();
          ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.moveTo(s.ax, s.ay);
          ctx.lineTo(s.bx, s.by);
          ctx.lineWidth = s.r * 2;
          ctx.lineCap = 'round';
          ctx.globalAlpha = 0.16;
          ctx.stroke();
          ctx.globalAlpha = 0.45;
          ctx.lineWidth = 3;
        }
      }

      // Draw 13+ skeleton joints
      ctx.globalAlpha = 0.92;
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 4;
      for (const [a, b] of SKELETON_EDGES) {
        const pa = p.points[a], pb = p.points[b];
        if (!pa || !pb) continue;
        ctx.beginPath();
        ctx.moveTo(pa.x * W, pa.y * H);
        ctx.lineTo(pb.x * W, pb.y * H);
        ctx.stroke();
      }
      ctx.fillStyle = '#FDE047';
      for (const key of Object.keys(p.points)) {
        const pt = p.points[key];
        if (!pt) continue;
        ctx.beginPath();
        ctx.arc(pt.x * W, pt.y * H, 7, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }
}
