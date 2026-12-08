/**
 * Dance Scoring, Anti-Cheese Validator, Combo & Overtake Manager for «قِرِش بده!»
 * Combines:
 *  - Core collectible points
 *  - Real body movement gate (stationary players cannot farm items!)
 *  - Rhythm On-Beat bonus (+5)
 *  - Body-Zone Variety bonus (+5 when alternating head / hands / torso / legs)
 *  - Streak Combo ladder (x2 at 3, x3 at 5, x4 at 8) + temporary 2x Orb multiplier
 *  - Live Leader & Overtake event detection!
 */

import { GAME_CONFIG } from './config.js';

function createPlayerStats(slot) {
  return {
    slot,
    score: 0,
    itemsCollected: 0,
    streak: 0,
    maxStreak: 0,
    comboMult: 1,
    comboTimer: 0,
    orbMultTimer: 0,
    lastZone: null,
    rhythmHits: 0,
    energySum: 0,
    energySamples: 0
  };
}

export class DanceScoringManager {
  constructor() {
    this.stats = [createPlayerStats(0), createPlayerStats(1)];
    this.currentLeader = -1; // -1 = tie, 0 = P1, 1 = P2
    this.overtakeCooldown = 0;
  }

  reset() {
    this.stats = [createPlayerStats(0), createPlayerStats(1)];
    this.currentLeader = -1;
    this.overtakeCooldown = 0;
  }

  update(dt, players = []) {
    if (this.overtakeCooldown > 0) this.overtakeCooldown = Math.max(0, this.overtakeCooldown - dt);
    for (let i = 0; i < 2; i++) {
      const st = this.stats[i];
      if (st.comboTimer > 0) {
        st.comboTimer -= dt;
        if (st.comboTimer <= 0) {
          st.comboTimer = 0;
          st.streak = 0;
          st.comboMult = 1;
        }
      }
      if (st.orbMultTimer > 0) {
        st.orbMultTimer = Math.max(0, st.orbMultTimer - dt);
      }
      if (players[i] && players[i].present) {
        st.energySum += players[i].moveEnergy || 0;
        st.energySamples++;
      }
    }
  }

  getComboMultiplier(streak) {
    for (const tier of GAME_CONFIG.combos.tiers) {
      if (streak >= tier.minStreak) return tier.mult;
    }
    return 1;
  }

  getComboLabel(streak) {
    for (const tier of GAME_CONFIG.combos.tiers) {
      if (streak >= tier.minStreak) return tier.label;
    }
    return '';
  }

  /**
   * Validates & scores a body-item collision!
   * Returns { collected: boolean, reason?, points?, onBeat?, variety?, comboMult?, orbActive?, overtake?, streak? }
   */
  tryCollect(slot, item, hitZone, { moveEnergy = 0, distToBeatMs = 999, mode = '2p' } = {}) {
    const anti = GAME_CONFIG.antiCheese;

    // GOLDEN RULE: Cannot collect items while standing completely still!
    if (moveEnergy < anti.minMoveEnergyToCollect) {
      item.requiresMoveHint = 0.7;
      return { collected: false, reason: 'move-required' };
    }

    const st = this.stats[slot];
    const itemDef = GAME_CONFIG.items[item.type] || GAME_CONFIG.items.coin;

    // Advance combo streak
    st.streak++;
    if (st.streak > st.maxStreak) st.maxStreak = st.streak;
    st.comboTimer = GAME_CONFIG.combos.timeoutSec;
    st.comboMult = this.getComboMultiplier(st.streak);
    st.itemsCollected++;

    // Special 2x Multiplier Orb activates 8-second global double points!
    if (item.type === 'multiplier') {
      st.orbMultTimer = itemDef.durationSec || 8;
    }

    const onBeat = distToBeatMs <= anti.rhythmWindowMs;
    if (onBeat) st.rhythmHits++;

    const variety = Boolean(st.lastZone && hitZone && st.lastZone !== hitZone);
    st.lastZone = hitZone;

    const basePts = itemDef.points + (onBeat ? anti.rhythmBonusPoints : 0) + (variety ? anti.varietyBonusPoints : 0);
    const orbMult = st.orbMultTimer > 0 ? 2 : 1;
    const totalPoints = basePts * st.comboMult * orbMult;

    st.score += totalPoints;

    // Detect dramatic overtake in 2-player competitive mode (with 3.5s anti-spam cooldown!)
    let overtake = false;
    if (mode === '2p') {
      const prevLeader = this.currentLeader;
      const newLeader = this.stats[0].score > this.stats[1].score
        ? 0
        : (this.stats[1].score > this.stats[0].score ? 1 : -1);
      if (newLeader !== -1 && prevLeader !== -1 && newLeader !== prevLeader && newLeader === slot && this.overtakeCooldown <= 0) {
        overtake = true;
        this.overtakeCooldown = 3.5;
      }
      this.currentLeader = newLeader;
    }

    return {
      collected: true,
      points: totalPoints,
      onBeat,
      variety,
      comboMult: st.comboMult,
      comboLabel: this.getComboLabel(st.streak),
      orbActive: st.orbMultTimer > 0,
      streak: st.streak,
      overtake
    };
  }

  getLeaderSlot() {
    if (this.stats[0].score > this.stats[1].score) return 0;
    if (this.stats[1].score > this.stats[0].score) return 1;
    return -1; // tie
  }
}
