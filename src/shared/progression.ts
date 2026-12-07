/**
 * progression.ts: shared rules for stars, campaign gating and personal-world unlocks.
 * Pure functions: the server enforces them, the client displays them.
 */
import type { IslandType, PuzzleDef, SimResult } from './engine/types';

// ── Stars ───────────────────────────────────────────────────────────────────
/** 1 = restored, 2 = at or under par, 3 = at par with every bonus objective. */
export function starsFor(puzzle: PuzzleDef & { par: number }, sim: SimResult, moves: number): 0 | 1 | 2 | 3 {
  if (!sim.solved) return 0;
  if (moves > puzzle.par) return 1;
  const bonus = puzzle.optional.every((o, i) => o.kind === 'par' || sim.objectives.optional[i]);
  return bonus ? 3 : 2;
}

/** Architect: share of the best known prosperity. */
export function architectStars(value: number, best: number): 0 | 1 | 2 | 3 {
  if (value <= 0 || best <= 0) return 0;
  if (value >= best) return 3;
  if (value >= Math.ceil(best * 0.8)) return 2;
  return value >= Math.ceil(best * 0.5) ? 1 : 0;
}

// ── Campaign gating ─────────────────────────────────────────────────────────
/** Level ids look like "c3-7". A level opens when the previous one is done; a chapter opens after 7 of the previous. */
export function levelUnlocked(id: string, done: ReadonlySet<string>): boolean {
  const m = /^c(\d)-(\d+)$/.exec(id);
  if (!m) return false;
  const c = Number(m[1]);
  const l = Number(m[2]);
  if (l > 1) return done.has(`c${c}-${l - 1}`);
  if (c === 1) return true;
  let n = 0;
  for (let k = 1; k <= 10; k++) if (done.has(`c${c - 1}-${k}`)) n++;
  return n >= 7;
}

/**
 * Parallel Realities: "r3-2". Open from the start (the expansion's first proof is r1-1). A level opens when the
 * previous one is done; a chapter opens after 3 of the previous chapter's 4.
 */
export function realityUnlocked(id: string, done: ReadonlySet<string>): boolean {
  if (/^rs-\d+$/.test(id)) return true; // the signature challenge is open to everyone
  const m = /^r(\d)-(\d+)$/.exec(id);
  if (!m) return /^rd-\d+$/.test(id);
  const c = Number(m[1]);
  const l = Number(m[2]);
  if (l > 1) return done.has(`r${c}-${l - 1}`);
  if (c === 1) return true;
  let n = 0;
  for (let k = 1; k <= 4; k++) if (done.has(`r${c - 1}-${k}`)) n++;
  return n >= 3;
}

// ── Personal world unlocks ──────────────────────────────────────────────────
export const STARTER_FRAGMENTS: IslandType[] = ['waterfall', 'forest', 'farmland'];
/** One more fragment for every 2 campaign levels restored. */
export const CAMPAIGN_FRAGMENTS: IslandType[] = [
  'desert', 'farmland', 'watermill', 'village', 'forest', 'volcano', 'frozen', 'farmland', 'watermill', 'crystal',
  'village', 'waterfall', 'desert', 'forest', 'crystal', 'volcano', 'frozen', 'village', 'farmland', 'watermill',
  'forest', 'waterfall', 'crystal', 'desert', 'village', 'forest', 'farmland', 'watermill', 'frozen', 'crystal',
];
/** Daily restorations add a fragment every 3 worlds, cycling through the classics. */
const DAILY_FRAGMENTS: IslandType[] = ['forest', 'desert', 'farmland', 'watermill', 'waterfall', 'village'];

export function unlockedFragments(campaignDone: number, dailyTotal: number): IslandType[] {
  const out = [...STARTER_FRAGMENTS, ...CAMPAIGN_FRAGMENTS.slice(0, Math.floor(campaignDone / 2))];
  for (let k = 0; k < Math.min(30, Math.floor(dailyTotal / 3)); k++) out.push(DAILY_FRAGMENTS[k % DAILY_FRAGMENTS.length]!);
  return out;
}

export type Variant = 'classic' | 'autumn' | 'moonlit' | 'golden' | 'aurora' | 'ember';
export const VARIANTS: { id: Variant; name: string; tint: string; rule: string }[] = [
  { id: 'classic', name: 'Classic', tint: '#ffffff', rule: 'Always available' },
  { id: 'autumn', name: 'Autumn', tint: '#ffc48a', rule: 'Restore 3 daily worlds' },
  { id: 'moonlit', name: 'Moonlit', tint: '#9fb6ff', rule: 'Restore 7 daily worlds' },
  { id: 'golden', name: 'Golden', tint: '#ffe08a', rule: 'Reach a 5-day streak' },
  { id: 'ember', name: 'Ember', tint: '#ff9a7a', rule: 'Finish chapter 3: Fire and Frost' },
  { id: 'aurora', name: 'Aurora', tint: '#a6ffd9', rule: 'Earn 60 campaign stars' },
];

export type ProgressStats = { dailyTotal: number; bestStreak: number; campaignDone: ReadonlySet<string>; campaignStars: number };
export function unlockedVariants(s: ProgressStats): Variant[] {
  const ch3 = Array.from({ length: 10 }, (_, k) => `c3-${k + 1}`).every((id) => s.campaignDone.has(id));
  return VARIANTS.filter((v) => {
    switch (v.id) {
      case 'classic':
        return true;
      case 'autumn':
        return s.dailyTotal >= 3;
      case 'moonlit':
        return s.dailyTotal >= 7;
      case 'golden':
        return s.bestStreak >= 5;
      case 'ember':
        return ch3;
      case 'aurora':
        return s.campaignStars >= 60;
    }
  }).map((v) => v.id);
}

// ── Personal world board ────────────────────────────────────────────────────
/** 6x4 ground plus a raised terrace of three slots behind the back row (visible and tappable). */
export const WORLD_SLOTS = (() => {
  const s: { id: number; x: number; z: number; level: number }[] = [];
  for (let z = 1; z < 5; z++) for (let x = 0; x < 6; x++) s.push({ id: s.length, x, z, level: 0 });
  for (let x = 1; x < 4; x++) s.push({ id: s.length, x, z: 0, level: 1 });
  return s;
})();
export type WorldPiece = { type: IslandType; slot: number; rot: number; variant: Variant };
export const WORLD_MAX = 30;
