/**
 * daily.ts: the shipped, pre-validated content (scripts/validation/generate-content.ts) and the
 * deterministic daily rotation. Same UTC date -> same world for every player.
 */
import data from './content.json';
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
/** Back-compat: every daily world. */
export const PUZZLES: readonly GeneratedPuzzle[] = C.daily;

/** First daily world. World numbers count from here. */
export const EPOCH = '2026-12-01';

export function worldNumber(day: string): number {
  return dayNumber(day) - dayNumber(EPOCH) + 1;
}

/** Same day -> same puzzle for every player. The set covers DAILY.length days (60), then repeats. */
export function dailyPuzzle(day: string): GeneratedPuzzle {
  const n = DAILY.length;
  const idx = (((worldNumber(day) - 1) % n) + n) % n;
  return DAILY[idx]!;
}

const ALL = new Map<string, Level>([C.tutorial, ...C.campaign, ...C.daily, ...C.architect, ...C.survival].map((p) => [p.id, p]));
export function puzzleById(id: string): Level | undefined {
  return ALL.get(id);
}
