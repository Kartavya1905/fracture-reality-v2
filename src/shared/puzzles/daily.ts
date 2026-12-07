import data from './generated.json';
import { dayNumber } from '../engine/score';
import type { GeneratedPuzzle } from '../engine/types';

const { tutorial, puzzles } = data as unknown as { tutorial: GeneratedPuzzle; puzzles: GeneratedPuzzle[] };

export const TUTORIAL_PUZZLE: GeneratedPuzzle = tutorial;
export const PUZZLES: readonly GeneratedPuzzle[] = puzzles;

/** First daily world. World numbers count from here. */
export const EPOCH = '2026-12-01';

/** Rotation interleaves difficulty so the week ramps without long runs of hard days. */
const ORDER = [
  'thaw',
  'canal',
  'brightvillage',
  'millrun',
  'powerline',
  'steamvalley',
  'oasis',
  'cascade',
  'bridge',
  'frostchain',
  'highland',
  'festival',
  'frostfire',
  'glaciermill',
  'lavafields',
  'crossing',
];

const byId = new Map(PUZZLES.map((p) => [p.id, p]));
const ROTATION: GeneratedPuzzle[] = [
  ...ORDER.map((id) => byId.get(id)).filter((p): p is GeneratedPuzzle => !!p),
  ...PUZZLES.filter((p) => !ORDER.includes(p.id)),
];

export function worldNumber(day: string): number {
  return dayNumber(day) - dayNumber(EPOCH) + 1;
}

/** Same day -> same puzzle for every player. */
export function dailyPuzzle(day: string): GeneratedPuzzle {
  const n = ROTATION.length;
  const idx = (((worldNumber(day) - 1) % n) + n) % n;
  return ROTATION[idx]!;
}

export function puzzleById(id: string): GeneratedPuzzle | undefined {
  return id === TUTORIAL_PUZZLE.id ? TUTORIAL_PUZZLE : byId.get(id);
}
