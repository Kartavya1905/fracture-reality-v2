/**
 * daily.ts: the shipped, pre-validated content (scripts/validation/generate-content.ts) and the
 * deterministic daily rotation. Same UTC date -> same world for every player.
 */
import data from './content.json';
import realities from './realities.json';
import signature from './signature.json';
import { dayNumber } from '../engine/score';
import type { GeneratedPuzzle, Move } from '../engine/types';

export type Level = GeneratedPuzzle & { exact: boolean; solution: Move[]; best?: number; bestExact?: boolean };
type Content = { tutorial: Level; chapters: string[]; campaign: Level[]; daily: Level[]; architect: Level[]; survival: Level[] };
const C = data as unknown as Content;

export const TUTORIAL_PUZZLE: GeneratedPuzzle = C.tutorial;
export const CHAPTERS: readonly string[] = C.chapters;
export const CAMPAIGN: readonly Level[] = C.campaign;
export const ARCHITECT: readonly Level[] = C.architect;
export const SURVIVAL: readonly Level[] = C.survival;
export const DAILY: readonly Level[] = C.daily;
/** Parallel Realities expansion (scripts/validation/generate-realities.ts): 6 chapters x 4 levels, plus advanced dailies. */
type RealityContent = { chapters: string[]; levels: Level[]; daily: Level[] };
const RC = realities as unknown as RealityContent;
export const REALITY_CHAPTERS: readonly string[] = RC.chapters;
export const REALITIES: readonly Level[] = RC.levels;
export const REALITY_DAILY: readonly Level[] = RC.daily;
/**
 * The signature challenge (scripts/validation/signature-level.ts): the Butterfly Paradox in one solver-proved level,
 * open to everyone from the start, independent of any progression.
 */
export const SIGNATURE: Level = signature as unknown as Level;
/** Until REALITY_FROM, every REALITY_EVERY-th daily world was a two-reality puzzle (the archive keeps that history). */
export const REALITY_EVERY = 4;
/** From this world on, parallel realities lead the daily: every world while there are at least 14 to rotate, else every other. */
export const REALITY_FROM = 8;
/** Back-compat: every daily world. */
export const PUZZLES: readonly GeneratedPuzzle[] = C.daily;

/** First daily world. World numbers count from here. */
export const EPOCH = '2026-12-01';

export function worldNumber(day: string): number {
  return dayNumber(day) - dayNumber(EPOCH) + 1;
}

/** Same day -> same puzzle for every player. The set covers DAILY.length days (60), then repeats. */
export function dailyPuzzle(day: string): GeneratedPuzzle {
  const w = worldNumber(day);
  const nr = REALITY_DAILY.length;
  if (nr && w >= REALITY_FROM) {
    const step = nr >= 14 ? 1 : 2;
    if ((w - REALITY_FROM) % step === 0) return REALITY_DAILY[(Math.floor((w - REALITY_FROM) / step) + 1) % nr]!;
  } else if (nr && w > 0 && w % REALITY_EVERY === 0) return REALITY_DAILY[(w / REALITY_EVERY - 1) % nr]!;
  const n = DAILY.length;
  const idx = (((w - 1) % n) + n) % n;
  return DAILY[idx]!;
}

const ALL = new Map<string, Level>([C.tutorial, ...C.campaign, ...C.daily, ...C.architect, ...C.survival, ...RC.levels, ...RC.daily, SIGNATURE].map((p) => [p.id, p]));
export function puzzleById(id: string): Level | undefined {
  return ALL.get(id);
}
