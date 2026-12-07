export const SCORE = {
  base: 1000,
  optional: 250,
  overParPenalty: 40,
  hintPenalty: 150,
  floor: 100,
} as const;

/** Moves over par a daily bonus objective is still worth (one bonus outweighs this many penalties). */
export const BONUS_SLACK = Math.floor(SCORE.optional / SCORE.overParPenalty);

export type ScoreInput = {
  solved: boolean;
  optionalMet: number;
  moves: number;
  par: number;
  hints: number;
};

export type ScoreBreakdown = {
  total: number;
  base: number;
  bonus: number;
  movePenalty: number;
  hintPenalty: number;
  perfect: boolean;
};

export function computeScore(i: ScoreInput): ScoreBreakdown {
  if (!i.solved) return { total: 0, base: 0, bonus: 0, movePenalty: 0, hintPenalty: 0, perfect: false };
  const bonus = i.optionalMet * SCORE.optional;
  const movePenalty = Math.max(0, i.moves - i.par) * SCORE.overParPenalty;
  const hintPenalty = i.hints * SCORE.hintPenalty;
  const total = Math.max(SCORE.floor, SCORE.base + bonus - movePenalty - hintPenalty);
  return { total, base: SCORE.base, bonus, movePenalty, hintPenalty, perfect: i.moves <= i.par && i.hints === 0 };
}

/** Streak after completing `day`, given the previously recorded last completion day (both YYYY-MM-DD). */
export function nextStreak(prevDay: string | null, prevStreak: number, day: string): number {
  if (!prevDay) return 1;
  if (prevDay === day) return prevStreak;
  return dayNumber(prevDay) === dayNumber(day) - 1 ? prevStreak + 1 : 1;
}

export function dayNumber(day: string): number {
  const t = Date.parse(`${day}T00:00:00Z`);
  if (Number.isNaN(t)) throw new Error(`bad day ${day}`);
  return Math.floor(t / 86_400_000);
}

export function utcDay(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function isDay(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
}
