/**
 * Centralized Tunable Game Configuration for «قِرِش بده! | GHERESH BEDE»
 * All gameplay parameters live here (zero scattered magic constants!).
 */

export const GAME_CONFIG = {
  worldWidth: 1600,
  worldHeight: 900,

  players: [
    {
      slot: 0,
      name: 'بازیکن ۱',
      color: '#FF4F7B',
      darkColor: '#C81D4E',
      glow: 'rgba(255, 79, 123, 0.85)',
      titleWin: 'پادشاه قِر! 👑'
    },
    {
      slot: 1,
      name: 'بازیکن ۲',
      color: '#00D2FF',
      darkColor: '#0077B6',
      glow: 'rgba(0, 210, 255, 0.85)',
      titleWin: 'ملکه قِر! 👑'
    }
  ],

  items: {
    coin: {
      id: 'coin',
      label: 'سکه طلایی',
      points: 10,
      radius: 44,
      color: '#FFD700',
      weightBase: 55
    },
    diamond: {
      id: 'diamond',
      label: 'الماس',
      points: 25,
      radius: 46,
      color: '#38BDF8',
      weightBase: 26
    },
    crystal: {
      id: 'crystal',
      label: 'کریستال انرژی',
      points: 50,
      radius: 50,
      color: '#C084FC',
      weightBase: 11
    },
    star: {
      id: 'star',
      label: 'ستاره ویژه',
      points: 75,
      radius: 54,
      color: '#FACC15',
      weightBase: 5
    },
    multiplier: {
      id: 'multiplier',
      label: 'ضریب ۲×',
      points: 20,
      radius: 50,
      color: '#FB923C',
      durationSec: 8,
      weightBase: 3
    }
  },

  combos: {
    timeoutSec: 3.4,
    tiers: [
      { minStreak: 8, mult: 4, label: 'کمبو ۴× 🔥' },
      { minStreak: 5, mult: 3, label: 'کمبو ۳× ⚡' },
      { minStreak: 3, mult: 2, label: 'کمبو ۲× ✨' }
    ]
  },

  // Anti-cheese movement & rhythm validation
  antiCheese: {
    // Player must show real body motion (not standing still) to collect items
    minMoveEnergyToCollect: 0.045,
    // Minimum displacement away from current body before spawning an item
    minSpawnClearancePx: 125,
    // On-beat rhythm window (±ms from beat timestamp)
    rhythmWindowMs: 190,
    rhythmBonusPoints: 5,
    // Variety bonus when hitting with a different body zone than the previous item
    varietyBonusPoints: 5
  },

  difficulties: {
    easy: {
      id: 'easy',
      label: 'آسان',
      spawnBeatInterval: 2, // every 2 beats
      maxActivePerPlayer: 4,
      itemLifetimeSec: 4.8,
      hitScale: 1.18,
      zoneRangeY: [0.22, 0.76]
    },
    normal: {
      id: 'normal',
      label: 'متوسط',
      spawnBeatInterval: 2,
      maxActivePerPlayer: 5,
      itemLifetimeSec: 3.7,
      hitScale: 1.0,
      zoneRangeY: [0.16, 0.84]
    },
    hard: {
      id: 'hard',
      label: 'حرفه‌ای',
      spawnBeatInterval: 1, // spawns on energetic beats!
      maxActivePerPlayer: 6,
      itemLifetimeSec: 2.75,
      hitScale: 0.90,
      zoneRangeY: [0.13, 0.88]
    }
  },

  tracks: [
    {
      id: 'bandari-south',
      title: 'بندری جنوبی 🥁',
      subtitle: 'ریتم شاد ۶/۸ بندری • پرانرژی برای رقص',
      bpm: 128,
      durationSec: 65,
      style: 'bandari'
    },
    {
      id: 'shad-party',
      title: 'شادی مجلسی 🎉',
      subtitle: 'ریتم شاد ایرانی • مناسب رقابت دونفره',
      bpm: 124,
      durationSec: 65,
      style: 'shad'
    },
    {
      id: 'neon-turbo',
      title: 'پارتی نئونی توربو ⚡',
      subtitle: 'ریتم تند آرکید • سرعت و هیجان بالا',
      bpm: 138,
      durationSec: 60,
      style: 'turbo'
    }
  ]
};
