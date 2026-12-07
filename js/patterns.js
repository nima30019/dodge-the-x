/**
 * Hazard Box Patterns for Dodge the X!
 * Coordinates are normalized [0..1] in 16:9 canonical stage space.
 * Each box: { x, y, w, h, rot? } where (x, y) is top-left corner.
 * On a 16:9 stage, a visually square box has h = w * (16 / 9).
 */

const ASPECT = 16 / 9;

function sq(cx, cy, sizeW, rot = 0) {
  const w = sizeW;
  const h = sizeW * ASPECT;
  return {
    x: cx - w / 2,
    y: cy - h / 2,
    w,
    h,
    rot
  };
}

function tileRow(yCenter, count, tileW, startX = 0.03, endX = 0.97) {
  const boxes = [];
  const span = endX - startX;
  const step = span / count;
  const w = Math.min(tileW, step * 0.96);
  const h = w * ASPECT;
  for (let i = 0; i < count; i++) {
    const cx = startX + step * (i + 0.5);
    boxes.push({
      x: cx - w / 2,
      y: yCenter - h / 2,
      w,
      h,
      rot: 0
    });
  }
  return boxes;
}

function tileCol(xCenter, count, tileW, startY = 0.14, endY = 0.94) {
  const boxes = [];
  const span = endY - startY;
  const step = span / count;
  const h = Math.min(tileW * ASPECT, step * 0.94);
  const w = h / ASPECT;
  for (let i = 0; i < count; i++) {
    const cy = startY + step * (i + 0.5);
    boxes.push({
      x: xCenter - w / 2,
      y: cy - h / 2,
      w,
      h,
      rot: 0
    });
  }
  return boxes;
}

/**
 * Hand-crafted signature patterns inspired directly by the viral Dodge the X video
 * plus extra hilarious active-play formations.
 */
export const PATTERN_CATALOG = [
  {
    id: 'classic-trio',
    nameEn: 'Classic Trio',
    nameFa: 'سه‌تایی کلاسیک',
    tier: 1,
    build: () => [
      sq(0.32, 0.56, 0.145),
      sq(0.54, 0.52, 0.145),
      sq(0.76, 0.60, 0.145)
    ]
  },
  {
    id: 'diagonal-climb',
    nameEn: 'Diagonal Climb',
    nameFa: 'پلهٔ مورب',
    tier: 1,
    build: (flip) => {
      const xs = flip ? [0.76, 0.53, 0.30] : [0.24, 0.47, 0.70];
      return [
        sq(xs[0], 0.76, 0.12),
        sq(xs[1], 0.56, 0.13),
        sq(xs[2], 0.36, 0.14)
      ];
    }
  },
  {
    id: 'twin-gates',
    nameEn: 'Twin Gates',
    nameFa: 'دو دروازه',
    tier: 1,
    build: () => [
      sq(0.27, 0.44, 0.14),
      sq(0.27, 0.72, 0.14),
      sq(0.73, 0.44, 0.14),
      sq(0.73, 0.72, 0.14)
    ]
  },
  {
    id: 'floor-is-lava',
    nameEn: 'Floor is Lava!',
    nameFa: 'زمین گدازه است!',
    tier: 2,
    build: () => tileRow(0.84, 11, 0.082, 0.02, 0.98)
  },
  {
    id: 'scattered-four',
    nameEn: 'Minefield',
    nameFa: 'میدان مین',
    tier: 2,
    build: (flip) => {
      const m = (x) => (flip ? 1 - x : x);
      return [
        sq(m(0.26), 0.52, 0.125),
        sq(m(0.49), 0.72, 0.12),
        sq(m(0.64), 0.44, 0.125),
        sq(m(0.80), 0.68, 0.12)
      ];
    }
  },
  {
    id: 'center-wall',
    nameEn: 'Center Pillar',
    nameFa: 'ستون وسط',
    tier: 1,
    build: () => [
      ...tileCol(0.50, 4, 0.115, 0.22, 0.92),
      sq(0.20, 0.36, 0.11),
      sq(0.80, 0.36, 0.11)
    ]
  },
  {
    id: 'ceiling-crush',
    nameEn: 'Duck Low!',
    nameFa: 'بشین پایین!',
    tier: 2,
    build: () => [
      ...tileRow(0.38, 7, 0.12, 0.06, 0.94),
      sq(0.50, 0.62, 0.115)
    ]
  },
  {
    id: 'squeeze-cave',
    nameEn: 'Center Squeeze',
    nameFa: 'غار وسط',
    tier: 2,
    build: () => [
      ...tileCol(0.18, 4, 0.12, 0.24, 0.92),
      ...tileCol(0.82, 4, 0.12, 0.24, 0.92),
      sq(0.50, 0.30, 0.13)
    ]
  },
  {
    id: 'zigzag-trap',
    nameEn: 'Zig-Zag Trap',
    nameFa: 'تلهٔ زیگزاگ',
    tier: 2,
    build: (flip) => {
      const m = (x) => (flip ? 1 - x : x);
      return [
        sq(m(0.20), 0.66, 0.12),
        sq(m(0.38), 0.40, 0.125),
        sq(m(0.58), 0.68, 0.125),
        sq(m(0.78), 0.42, 0.12)
      ];
    }
  },
  {
    id: 'double-deck',
    nameEn: 'High & Low',
    nameFa: 'بالا و پایین',
    tier: 2,
    build: (flip) => {
      const m = (x) => (flip ? 1 - x : x);
      return [
        sq(m(0.22), 0.42, 0.13),
        sq(m(0.37), 0.42, 0.13),
        sq(m(0.63), 0.74, 0.13),
        sq(m(0.78), 0.74, 0.13)
      ];
    }
  },
  {
    id: 'x-formation',
    nameEn: 'Big X!',
    nameFa: 'ایکس بزرگ!',
    tier: 3,
    build: () => [
      sq(0.50, 0.56, 0.11),
      sq(0.34, 0.38, 0.105),
      sq(0.66, 0.38, 0.105),
      sq(0.34, 0.74, 0.105),
      sq(0.66, 0.74, 0.105)
    ]
  },
  {
    id: 'spotlight-pockets',
    nameEn: 'Safe Pockets',
    nameFa: 'حفره‌های امن',
    tier: 3,
    build: (flip) => {
      const m = (x) => (flip ? 1 - x : x);
      return [
        sq(m(0.16), 0.56, 0.115),
        sq(m(0.45), 0.44, 0.12),
        sq(m(0.56), 0.72, 0.12),
        sq(m(0.84), 0.52, 0.115),
        sq(m(0.30), 0.80, 0.105)
      ];
    }
  },
  {
    id: 'lava-bridge',
    nameEn: 'Lava Bridge',
    nameFa: 'پل گدازه',
    tier: 3,
    build: () => [
      ...tileRow(0.84, 5, 0.085, 0.03, 0.44),
      ...tileRow(0.84, 5, 0.085, 0.56, 0.97),
      sq(0.50, 0.42, 0.135)
    ]
  },
  {
    id: 'chaos-cluster',
    nameEn: 'Chaos Boxes',
    nameFa: 'آشوب جعبه‌ها',
    tier: 3,
    build: () => {
      // Procedural guaranteed-safe-gap scatter
      const boxes = [];
      const cols = [0.20, 0.38, 0.56, 0.74, 0.86];
      const pick = cols.sort(() => Math.random() - 0.5).slice(0, 4);
      const ys = [0.36, 0.54, 0.72, 0.48];
      pick.forEach((cx, idx) => {
        const jx = (Math.random() - 0.5) * 0.05;
        const jy = (Math.random() - 0.5) * 0.08;
        boxes.push(sq(
          Math.max(0.14, Math.min(0.86, cx + jx)),
          Math.max(0.30, Math.min(0.78, ys[idx] + jy)),
          0.11 + Math.random() * 0.02
        ));
      });
      return boxes;
    }
  }
];

/**
 * Generates an ordered, non-repeating deck of patterns that escalates in fun & difficulty.
 */
export function buildRoundDeck(roundCount) {
  const deck = [];
  const usedIds = new Set();

  const pickFrom = (predicate) => {
    let pool = PATTERN_CATALOG.filter((p) => predicate(p) && !usedIds.has(p.id));
    if (pool.length === 0) {
      usedIds.clear();
      pool = PATTERN_CATALOG.filter(predicate);
    }
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    usedIds.add(chosen.id);
    return chosen;
  };

  const count = Math.max(roundCount, 12);
  for (let i = 0; i < count; i++) {
    let pattern;
    if (i === 0) {
      // Always kick off with an iconic, super readable pattern!
      pattern = PATTERN_CATALOG[0];
      usedIds.add(pattern.id);
    } else if (i === 1) {
      pattern = PATTERN_CATALOG[1];
      usedIds.add(pattern.id);
    } else if (i === 3) {
      // Iconic Floor-is-Lava moment on Round 4 just like the video!
      pattern = PATTERN_CATALOG.find((p) => p.id === 'floor-is-lava') || pickFrom((p) => p.tier === 2);
      usedIds.add(pattern.id);
    } else if (i < 3) {
      pattern = pickFrom((p) => p.tier <= 2);
    } else {
      pattern = pickFrom((p) => p.tier >= 2 || Math.random() < 0.35);
    }

    const flip = Math.random() < 0.5;
    deck.push({
      id: pattern.id,
      nameEn: pattern.nameEn,
      nameFa: pattern.nameFa,
      boxes: pattern.build(flip)
    });
  }
  return deck;
}
