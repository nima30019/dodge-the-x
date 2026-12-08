/**
 * Beat-Synced Symmetric Item Spawner with Pre-Allocated Object Pool for «قِرِش بده!»
 * Guarantees fair mirrored collectible opportunities for both players,
 * scales item rarity with real music energy, and prevents spawning directly on stationary bodies.
 */

import { GAME_CONFIG } from './config.js';

const W = GAME_CONFIG.worldWidth;
const H = GAME_CONFIG.worldHeight;
const POOL_SIZE = 32;

// Diverse full-body dance zones (relative normalized offsets around each player's territory!)
const SPAWN_ZONES = [
  { id: 'overhead', relX: 0.50, yRange: [0.14, 0.26] },
  { id: 'leftHigh', relX: 0.18, yRange: [0.22, 0.42] },
  { id: 'rightHigh', relX: 0.82, yRange: [0.22, 0.42] },
  { id: 'leftMid', relX: 0.15, yRange: [0.44, 0.64] },
  { id: 'rightMid', relX: 0.85, yRange: [0.44, 0.64] },
  { id: 'waist', relX: 0.50, yRange: [0.48, 0.62] },
  { id: 'lowLeft', relX: 0.24, yRange: [0.68, 0.84] },
  { id: 'lowRight', relX: 0.76, yRange: [0.68, 0.84] }
];

export class ItemSpawner {
  constructor() {
    // Pre-allocated Object Pool (zero GC churn at 60-144 FPS!)
    this.pool = [];
    for (let i = 0; i < POOL_SIZE; i++) {
      this.pool.push({
        id: i + 1,
        active: false,
        slot: 0,
        type: 'coin',
        x: 0,
        y: 0,
        radius: 44,
        age: 0,
        lifetime: 3.7,
        bobPhase: 0,
        spin: 0,
        requiresMoveHint: 0
      });
    }
    this.lastZoneIdx = -1;
    this.lastMultiplierBeat = -20;
    this.densityScale = 1.0; // tunable via Settings
  }

  reset() {
    for (const it of this.pool) {
      it.active = false;
      it.requiresMoveHint = 0;
    }
    this.lastZoneIdx = -1;
    this.lastMultiplierBeat = -20;
  }

  setDensityScale(scale) {
    this.densityScale = Math.max(0.6, Math.min(1.6, scale));
  }

  _acquireSlot() {
    for (const it of this.pool) {
      if (!it.active) return it;
    }
    return null;
  }

  _countActive(slot) {
    let n = 0;
    for (const it of this.pool) {
      if (it.active && it.slot === slot) n++;
    }
    return n;
  }

  _chooseItemType(energy, beatIndex) {
    // Calm sections -> mostly Coins & occasional Diamonds
    // Energetic Drops (energy >= 0.85) -> Diamonds, Energy Crystals, Special Stars, & 2x Multipliers!
    const items = GAME_CONFIG.items;
    const allowMult = (beatIndex - this.lastMultiplierBeat) >= 24 && energy >= 0.75;

    const weights = [
      { type: 'coin', w: energy >= 0.85 ? 36 : 64 },
      { type: 'diamond', w: energy >= 0.75 ? 34 : 24 },
      { type: 'crystal', w: energy >= 0.80 ? 18 : 8 },
      { type: 'star', w: energy >= 0.90 ? 10 : 2 },
      { type: 'multiplier', w: allowMult ? 8 : 0 }
    ];
    let total = 0;
    for (const entry of weights) total += entry.w;
    let r = Math.random() * total;
    for (const entry of weights) {
      r -= entry.w;
      if (r <= 0) {
        if (entry.type === 'multiplier') this.lastMultiplierBeat = beatIndex;
        return items[entry.type];
      }
    }
    return items.coin;
  }

  /**
   * Called on every music beat. Spawns fair mirrored collectibles synchronized with rhythm & song energy!
   */
  onBeat(beatIndex, energy, { mode = '2p', difficulty = 'normal', players = [] } = {}) {
    const diff = GAME_CONFIG.difficulties[difficulty] || GAME_CONFIG.difficulties.normal;
    // Dynamically tighten beat interval on high-energy drops!
    let beatStep = diff.spawnBeatInterval;
    if (energy >= 0.92 && beatStep > 1) beatStep = Math.max(1, beatStep - 1);
    if (this.densityScale >= 1.3 && beatStep > 1) beatStep = 1;
    if (this.densityScale <= 0.75) beatStep += 1;

    if (beatIndex % beatStep !== 0) return;

    const maxPerPlayer = Math.max(2, Math.round(diff.maxActivePerPlayer * this.densityScale));
    const itemDef = this._chooseItemType(energy, beatIndex);

    // Pick a zone different from the previous beat to encourage dynamic full-body dancing!
    let zIdx = Math.floor(Math.random() * SPAWN_ZONES.length);
    if (zIdx === this.lastZoneIdx) zIdx = (zIdx + 2) % SPAWN_ZONES.length;
    this.lastZoneIdx = zIdx;
    const zone = SPAWN_ZONES[zIdx];

    const [minY, maxY] = diff.zoneRangeY;
    const rawY = zone.yRange[0] + Math.random() * (zone.yRange[1] - zone.yRange[0]);
    const clampedY = Math.max(minY, Math.min(maxY, rawY)) * H;

    const jitterRelX = (Math.random() - 0.5) * 0.10;
    const relX = Math.max(0.10, Math.min(0.90, zone.relX + jitterRelX));

    if (mode === '1p') {
      if (this._countActive(0) >= maxPerPlayer + 1) return;
      const x = (0.10 + relX * 0.80) * W;
      this._placeItem(0, itemDef, x, clampedY, diff.itemLifetimeSec, players[0]);
      return;
    }

    // 2P FAIR SYMMETRIC SPAWN:
    // Both Player 1 (Left Half) and Player 2 (Right Half) get the EXACT SAME item type at mirrored coordinates!
    const halfMargin = 65;
    const halfSpan = (W / 2) - halfMargin * 2;
    const xLeft = halfMargin + relX * halfSpan;
    const xRight = (W / 2) + halfMargin + (1 - relX) * halfSpan;

    if (this._countActive(0) < maxPerPlayer) {
      this._placeItem(0, itemDef, xLeft, clampedY, diff.itemLifetimeSec, players[0]);
    }
    if (this._countActive(1) < maxPerPlayer) {
      this._placeItem(1, itemDef, xRight, clampedY, diff.itemLifetimeSec, players[1]);
    }
  }

  _placeItem(slot, itemDef, x, y, lifetime, player) {
    // Anti-overlap & anti-camp nudge (never spawn directly on top of a stationary body or existing item!)
    let px = x;
    let py = y;
    const minClear = GAME_CONFIG.antiCheese.minSpawnClearancePx;

    if (player && player.present) {
      const torsoX = player.cx * W;
      const torsoY = player.cy * H;
      const d = Math.hypot(px - torsoX, py - torsoY);
      if (d < minClear) {
        const ang = d > 1 ? Math.atan2(py - torsoY, px - torsoX) : -Math.PI / 2;
        px = torsoX + Math.cos(ang) * (minClear + 20);
        py = torsoY + Math.sin(ang) * (minClear + 20);
      }
    }

    // Keep strictly inside this player's screen half!
    const minX = slot === 0 ? 74 : W / 2 + 74;
    const maxX = slot === 0 ? (this._isSoloBound ? W - 74 : W / 2 - 74) : W - 74;
    px = Math.max(minX, Math.min(maxX, px));
    py = Math.max(125, Math.min(H - 115, py));

    // Avoid overlapping another active item for the same player
    for (const existing of this.pool) {
      if (!existing.active || existing.slot !== slot) continue;
      if (Math.hypot(existing.x - px, existing.y - py) < 105) {
        py = py > H * 0.5 ? py - 125 : py + 125;
        py = Math.max(125, Math.min(H - 115, py));
        break;
      }
    }

    const obj = this._acquireSlot();
    if (!obj) return;
    obj.active = true;
    obj.slot = slot;
    obj.type = itemDef.id;
    obj.x = px;
    obj.y = py;
    obj.radius = itemDef.radius;
    obj.age = 0;
    obj.lifetime = lifetime;
    obj.bobPhase = Math.random() * Math.PI * 2;
    obj.spin = 0;
    obj.requiresMoveHint = 0;
  }

  update(dt, mode = '2p') {
    this._isSoloBound = mode === '1p';
    for (const it of this.pool) {
      if (!it.active) continue;
      it.age += dt;
      it.bobPhase += dt * 4.2;
      it.spin += dt * 2.4;
      if (it.requiresMoveHint > 0) it.requiresMoveHint = Math.max(0, it.requiresMoveHint - dt);
      if (it.age >= it.lifetime) {
        it.active = false;
      }
    }
  }
}
