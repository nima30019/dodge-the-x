/**
 * 240Hz Sub-Stepped Air-Hockey / Football Duel Physics Engine + 3-Level Smart AI Bot!
 * Canonical 16:9 world coordinates: 1600 x 900.
 */

export const WORLD_W = 1600;
export const WORLD_H = 900;

export const ARENA = {
  rail: 34,
  left: 34,
  right: WORLD_W - 34,
  top: 34,
  bottom: WORLD_H - 34,
  midX: WORLD_W / 2,
  midY: WORLD_H / 2,
  goalTop: 265,
  goalBottom: 635,
  postRadius: 13
};

export const PADDLE_RADIUS = 64;
export const PUCK_RADIUS = 46;

const MAX_PUCK_SPEED = 1950;
const MIN_HIT_SPEED = 700;
const MAX_PADDLE_SPEED = 2400;

const BOT_PROFILES = {
  easy: {
    maxSpeed: 640,
    accel: 3400,
    reactDelay: 0.14,
    aimJitter: 145,
    attackChance: 0.55,
    defendX: 1365
  },
  normal: {
    maxSpeed: 1020,
    accel: 6200,
    reactDelay: 0.06,
    aimJitter: 68,
    attackChance: 0.85,
    defendX: 1335
  },
  pro: {
    maxSpeed: 1460,
    accel: 9600,
    reactDelay: 0.015,
    aimJitter: 22,
    attackChance: 0.98,
    defendX: 1300
  }
};

export class FootballPhysics {
  constructor() {
    this.paddles = [
      { id: 0, x: 280, y: ARENA.midY, vx: 0, vy: 0, hitGlow: 0 },
      { id: 1, x: WORLD_W - 280, y: ARENA.midY, vx: 0, vy: 0, hitGlow: 0 }
    ];

    this.puck = {
      x: ARENA.midX,
      y: ARENA.midY,
      vx: 0,
      vy: 0,
      spin: 0,
      angle: 0,
      active: false,
      trail: []
    };

    this.botDifficulty = 'normal';
    this.botTimer = 0;
    this.botAimOffset = 0;
    this.botStrikeState = 'defend';
    this.stallTimer = 0;
    this.lastHitSlot = -1;
    this.screenShake = 0;
  }

  setBotDifficulty(level) {
    this.botDifficulty = BOT_PROFILES[level] ? level : 'normal';
  }

  resetPositions() {
    this.paddles[0].x = 280;
    this.paddles[0].y = ARENA.midY;
    this.paddles[0].vx = 0;
    this.paddles[0].vy = 0;
    this.paddles[0].hitGlow = 0;

    this.paddles[1].x = WORLD_W - 280;
    this.paddles[1].y = ARENA.midY;
    this.paddles[1].vx = 0;
    this.paddles[1].vy = 0;
    this.paddles[1].hitGlow = 0;
  }

  spawnPuck(serveTowardSlot = null) {
    this.puck.x = ARENA.midX;
    this.puck.y = ARENA.midY;
    this.puck.trail = [];
    this.puck.spin = 0;
    this.puck.active = true;
    this.stallTimer = 0;
    this.lastHitSlot = -1;

    // Give a gentle initial serve nudge toward the conceding side (or random)
    const dir = serveTowardSlot === 0 ? -1 : (serveTowardSlot === 1 ? 1 : (Math.random() < 0.5 ? -1 : 1));
    const angle = (Math.random() - 0.5) * 0.7;
    const speed = 360;
    this.puck.vx = Math.cos(angle) * speed * dir;
    this.puck.vy = Math.sin(angle) * speed;
  }

  freezePuck() {
    this.puck.active = false;
    this.puck.vx = 0;
    this.puck.vy = 0;
  }

  /**
   * Predicts where the puck will cross targetX, accounting for top/bottom rail bounces.
   */
  _predictPuckY(targetX) {
    const p = this.puck;
    if (p.vx <= 40) return p.y;
    const t = (targetX - p.x) / p.vx;
    if (t < 0 || t > 1.8) return p.y;

    const minY = ARENA.top + PUCK_RADIUS;
    const maxY = ARENA.bottom - PUCK_RADIUS;
    const span = maxY - minY;

    let raw = p.y + p.vy * t - minY;
    // Reflect cleanly within [0, span]
    const period = span * 2;
    raw = ((raw % period) + period) % period;
    if (raw > span) raw = period - raw;
    return minY + raw;
  }

  _updateBot(dt) {
    const prof = BOT_PROFILES[this.botDifficulty] || BOT_PROFILES.normal;
    const bot = this.paddles[1];
    const p1 = this.paddles[0];
    const puck = this.puck;

    this.botTimer -= dt;
    if (this.botTimer <= 0) {
      this.botTimer = prof.reactDelay + Math.random() * 0.05;
      this.botAimOffset = (Math.random() - 0.5) * 2 * prof.aimJitter;
    }

    let goalX = prof.defendX;
    let goalY = ARENA.midY;

    if (!puck.active) {
      goalX = prof.defendX;
      goalY = ARENA.midY + Math.sin(performance.now() * 0.003) * 45;
    } else if (puck.x > ARENA.midX - 40) {
      // Puck is in or entering Bot's half!
      if (puck.x > bot.x + 12) {
        // Puck got behind the bot! Sidestep carefully so we NEVER own-goal!
        goalX = Math.min(ARENA.right - PADDLE_RADIUS - 18, puck.x + 75);
        goalY = puck.y < ARENA.midY ? Math.min(ARENA.bottom - 110, puck.y + 135) : Math.max(ARENA.top + 110, puck.y - 135);
      } else if (puck.vx < 380 && Math.random() < prof.attackChance) {
        // Attack! Aim a shot toward the open corner of Player 1's Left Goal!
        const targetGoalY = p1.y < ARENA.midY
          ? ARENA.goalBottom - 70 + this.botAimOffset * 0.4
          : ARENA.goalTop + 70 + this.botAimOffset * 0.4;
        const dx = ARENA.left - puck.x;
        const dy = targetGoalY - puck.y;
        const len = Math.hypot(dx, dy) || 1;
        // Strike from slightly behind the puck along the shot vector
        goalX = puck.x - (dx / len) * (PADDLE_RADIUS * 0.65);
        goalY = puck.y - (dy / len) * (PADDLE_RADIUS * 0.65);
      } else {
        // Intercept incoming fast shot cleanly
        goalX = Math.max(ARENA.midX + PADDLE_RADIUS + 40, Math.min(prof.defendX + 40, puck.x + 35));
        goalY = this._predictPuckY(bot.x) + this.botAimOffset * 0.5;
      }
    } else {
      // Puck is in Player 1's half -> patrol goal mouth smoothly!
      const predY = puck.vx > 60 ? this._predictPuckY(prof.defendX) : puck.y;
      goalX = prof.defendX;
      goalY = Math.max(ARENA.goalTop + 20, Math.min(ARENA.goalBottom - 20, predY + this.botAimOffset * 0.45));
    }

    // Clamp bot target inside right half
    goalX = Math.max(ARENA.midX + PADDLE_RADIUS + 14, Math.min(ARENA.right - PADDLE_RADIUS - 10, goalX));
    goalY = Math.max(ARENA.top + PADDLE_RADIUS + 8, Math.min(ARENA.bottom - PADDLE_RADIUS - 8, goalY));

    // Realistic acceleration + speed limit (feels alive, never teleports!)
    const dx = goalX - bot.x;
    const dy = goalY - bot.y;
    const dist = Math.hypot(dx, dy);

    if (dist > 2) {
      const desiredSpeed = Math.min(prof.maxSpeed, dist * 11.5);
      const dvx = (dx / dist) * desiredSpeed - bot.vx;
      const dvy = (dy / dist) * desiredSpeed - bot.vy;
      const maxDv = prof.accel * dt;
      const dvLen = Math.hypot(dvx, dvy);
      if (dvLen > maxDv) {
        bot.vx += (dvx / dvLen) * maxDv;
        bot.vy += (dvy / dvLen) * maxDv;
      } else {
        bot.vx += dvx;
        bot.vy += dvy;
      }
    } else {
      bot.vx *= 0.8;
      bot.vy *= 0.8;
    }

    bot.x += bot.vx * dt;
    bot.y += bot.vy * dt;
    this._clampPaddle(bot, 1);
  }

  _updateHumanPaddle(slot, targetNorm, dt) {
    const pad = this.paddles[slot];
    if (!targetNorm) {
      pad.vx *= Math.exp(-10 * dt);
      pad.vy *= Math.exp(-10 * dt);
      return;
    }

    const tx = targetNorm.x * WORLD_W;
    const ty = targetNorm.y * WORLD_H;

    const prevX = pad.x;
    const prevY = pad.y;

    // Ultra-snappy tracking so the paddle stays glued directly on your fist with zero trailing lag!
    const alpha = 1 - Math.exp(-54 * dt);
    pad.x += (tx - pad.x) * alpha;
    pad.y += (ty - pad.y) * alpha;
    this._clampPaddle(pad, slot);

    const safeDt = Math.max(0.004, dt);
    let vx = (pad.x - prevX) / safeDt;
    let vy = (pad.y - prevY) / safeDt;
    const spd = Math.hypot(vx, vy);
    if (spd > MAX_PADDLE_SPEED) {
      vx = (vx / spd) * MAX_PADDLE_SPEED;
      vy = (vy / spd) * MAX_PADDLE_SPEED;
    }
    // Smooth velocity slightly so hits feel consistent and powerful
    pad.vx = pad.vx * 0.32 + vx * 0.68;
    pad.vy = pad.vy * 0.32 + vy * 0.68;
  }

  _clampPaddle(pad, slot) {
    const minX = slot === 0 ? ARENA.left + PADDLE_RADIUS + 4 : ARENA.midX + PADDLE_RADIUS + 4;
    const maxX = slot === 0 ? ARENA.midX - PADDLE_RADIUS - 4 : ARENA.right - PADDLE_RADIUS - 4;
    const minY = ARENA.top + PADDLE_RADIUS + 2;
    const maxY = ARENA.bottom - PADDLE_RADIUS - 2;
    if (pad.x < minX) pad.x = minX;
    if (pad.x > maxX) pad.x = maxX;
    if (pad.y < minY) pad.y = minY;
    if (pad.y > maxY) pad.y = maxY;
  }

  /**
   * Advances paddles, AI bot, and 4x sub-stepped puck physics.
   * Returns events array: [{ type: 'paddle'|'wall'|'post'|'goal', ... }]
   */
  step(dt, { mode = 'bot', humanTargets = [null, null] } = {}) {
    const events = [];

    // Decay visual hit glows & micro screen shake
    for (const pad of this.paddles) {
      if (pad.hitGlow > 0) pad.hitGlow = Math.max(0, pad.hitGlow - dt * 4.5);
    }
    if (this.screenShake > 0) this.screenShake = Math.max(0, this.screenShake - dt * 28);

    // Update P1 (human) & P2 (human or bot)
    this._updateHumanPaddle(0, humanTargets[0], dt);
    if (mode === 'bot') {
      this._updateBot(dt);
    } else {
      this._updateHumanPaddle(1, humanTargets[1], dt);
    }

    if (!this.puck.active) return events;

    const p = this.puck;
    const SUBSTEPS = 4;
    const subDt = dt / SUBSTEPS;

    const posts = [
      { x: ARENA.left, y: ARENA.goalTop },
      { x: ARENA.left, y: ARENA.goalBottom },
      { x: ARENA.right, y: ARENA.goalTop },
      { x: ARENA.right, y: ARENA.goalBottom }
    ];

    let goalEvent = null;

    for (let s = 0; s < SUBSTEPS; s++) {
      // Integrate puck
      p.x += p.vx * subDt;
      p.y += p.vy * subDt;
      p.angle += p.spin * subDt;

      // Gentle air-hockey table glide friction
      const drag = Math.pow(0.9965, subDt * 240);
      p.vx *= drag;
      p.vy *= drag;
      p.spin *= drag;

      // 1. Top & Bottom rail bounce
      if (p.y - PUCK_RADIUS < ARENA.top) {
        p.y = ARENA.top + PUCK_RADIUS;
        if (p.vy < 0) {
          p.vy = -p.vy * 0.94;
          events.push({ type: 'wall', x: p.x, y: ARENA.top, speed: Math.abs(p.vy) });
        }
      } else if (p.y + PUCK_RADIUS > ARENA.bottom) {
        p.y = ARENA.bottom - PUCK_RADIUS;
        if (p.vy > 0) {
          p.vy = -p.vy * 0.94;
          events.push({ type: 'wall', x: p.x, y: ARENA.bottom, speed: Math.abs(p.vy) });
        }
      }

      // 2. Left & Right wall vs GOAL check!
      const insideGoalY = p.y > ARENA.goalTop + PUCK_RADIUS * 0.35 && p.y < ARENA.goalBottom - PUCK_RADIUS * 0.35;

      if (p.x - PUCK_RADIUS < ARENA.left) {
        if (insideGoalY) {
          if (p.x < ARENA.left - PUCK_RADIUS * 0.35) {
            // GOAL in Left Red Goal -> Blue (slot 1) scores!
            goalEvent = { type: 'goal', scorer: 1, x: ARENA.left + 12, y: p.y };
            break;
          }
        } else {
          p.x = ARENA.left + PUCK_RADIUS;
          if (p.vx < 0) {
            p.vx = -p.vx * 0.94;
            events.push({ type: 'wall', x: ARENA.left, y: p.y, speed: Math.abs(p.vx) });
          }
        }
      } else if (p.x + PUCK_RADIUS > ARENA.right) {
        if (insideGoalY) {
          if (p.x > ARENA.right + PUCK_RADIUS * 0.35) {
            // GOAL in Right Blue Goal -> Red (slot 0) scores!
            goalEvent = { type: 'goal', scorer: 0, x: ARENA.right - 12, y: p.y };
            break;
          }
        } else {
          p.x = ARENA.right - PUCK_RADIUS;
          if (p.vx > 0) {
            p.vx = -p.vx * 0.94;
            events.push({ type: 'wall', x: ARENA.right, y: p.y, speed: Math.abs(p.vx) });
          }
        }
      }

      // 3. Rounded goalposts ricochet!
      const minPostDist = PUCK_RADIUS + ARENA.postRadius;
      for (const post of posts) {
        const dx = p.x - post.x;
        const dy = p.y - post.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < minPostDist * minPostDist && d2 > 0.001) {
          const d = Math.sqrt(d2);
          const nx = dx / d;
          const ny = dy / d;
          p.x = post.x + nx * minPostDist;
          p.y = post.y + ny * minPostDist;
          const vn = p.vx * nx + p.vy * ny;
          if (vn < 0) {
            p.vx -= 1.92 * vn * nx;
            p.vy -= 1.92 * vn * ny;
            events.push({ type: 'post', x: post.x + nx * ARENA.postRadius, y: post.y + ny * ARENA.postRadius, speed: Math.abs(vn) });
          }
        }
      }

      // 4. Paddle-Puck elastic collisions with real velocity impulse!
      const minPadDist = PUCK_RADIUS + PADDLE_RADIUS;
      for (const pad of this.paddles) {
        const dx = p.x - pad.x;
        const dy = p.y - pad.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < minPadDist * minPadDist && d2 > 0.001) {
          const d = Math.sqrt(d2);
          const nx = dx / d;
          const ny = dy / d;

          // Push puck cleanly outside paddle
          p.x = pad.x + nx * (minPadDist + 1.5);
          p.y = pad.y + ny * (minPadDist + 1.5);

          // Anti-pinning safety if squeezed against top/bottom rail
          if (p.y < ARENA.top + PUCK_RADIUS) p.y = ARENA.top + PUCK_RADIUS + 4;
          if (p.y > ARENA.bottom - PUCK_RADIUS) p.y = ARENA.bottom - PUCK_RADIUS - 4;

          const relVx = p.vx - pad.vx;
          const relVy = p.vy - pad.vy;
          const relVn = relVx * nx + relVy * ny;

          if (relVn < 0) {
            // Crisp arcade impulse + transfer paddle strike velocity!
            const restitution = 0.92;
            p.vx -= (1 + restitution) * relVn * nx;
            p.vy -= (1 + restitution) * relVn * ny;

            // Extra punch from fast paddle swings
            p.vx += pad.vx * 0.28;
            p.vy += pad.vy * 0.28;

            // Add realistic spin from tangential swipe!
            const tang = -relVx * ny + relVy * nx;
            p.spin = Math.max(-18, Math.min(18, p.spin + tang * 0.008));

            let spd = Math.hypot(p.vx, p.vy);
            if (spd < MIN_HIT_SPEED) {
              const boost = MIN_HIT_SPEED / (spd || 1);
              p.vx *= boost;
              p.vy *= boost;
              spd = MIN_HIT_SPEED;
            } else if (spd > MAX_PUCK_SPEED) {
              const cap = MAX_PUCK_SPEED / spd;
              p.vx *= cap;
              p.vy *= cap;
              spd = MAX_PUCK_SPEED;
            }

            pad.hitGlow = 1.0;
            this.lastHitSlot = pad.id;
            this.stallTimer = 0;
            if (spd > 1250) this.screenShake = Math.min(10, (spd - 1100) * 0.012);

            events.push({
              type: 'paddle',
              slot: pad.id,
              x: pad.x + nx * PADDLE_RADIUS,
              y: pad.y + ny * PADDLE_RADIUS,
              speed: spd
            });
          }
        }
      }
    }

    if (goalEvent) {
      this.freezePuck();
      this.screenShake = 14;
      events.push(goalEvent);
      return events;
    }

    // Anti-stall gentle nudge if puck nearly stops in a dead spot
    const curSpd = Math.hypot(p.vx, p.vy);
    if (curSpd < 130) {
      this.stallTimer += dt;
      if (this.stallTimer > 1.6) {
        const toMidX = ARENA.midX - p.x;
        const toMidY = ARENA.midY - p.y;
        const len = Math.hypot(toMidX, toMidY) || 1;
        p.vx += (toMidX / len) * 280;
        p.vy += (toMidY / len) * 280;
        this.stallTimer = 0;
      }
    } else {
      this.stallTimer = 0;
    }

    // Record smooth ribbon trail for high-speed shots
    p.trail.push({ x: p.x, y: p.y, speed: curSpd });
    if (p.trail.length > 14) p.trail.shift();

    return events;
  }
}
