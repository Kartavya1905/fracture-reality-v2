import type { GeneratedPuzzle, Move } from './engine/types';
import type { ScoreBreakdown } from './engine/score';

export type Progress = {
  completed: boolean;
  score: number;
  moves: number;
  hints: number;
  streak: number;
  bestStreak: number;
  total: number;
  best: number;
  saved: Move[];
};

export type Community = {
  players: number;
  discoveries: number;
  possible: number;
};

export type InitResponse = {
  type: 'init';
  day: string;
  today: string;
  world: number;
  puzzle: GeneratedPuzzle;
  tutorial: GeneratedPuzzle;
  username: string | null;
  progress: Progress;
  community: Community;
  subreddit: string | null;
};

export type HintResponse = { type: 'hint'; move: Move | null; hints: number };

export type CompleteResponse = {
  type: 'complete';
  repeat: boolean;
  score: ScoreBreakdown;
  moves: number;
  par: number;
  optionalMet: number;
  streak: number;
  bestStreak: number;
  total: number;
  rank: number;
  discovery: { id: string; index: number; first: boolean; finders: number; firstBy: string | null };
  community: Community;
};

export type ArchiveEntry = { id: string; code: string; by: string; finders: number; index: number };
export type LeaderRow = { name: string; score: number; moves: number };

export type ArchiveResponse = {
  type: 'archive';
  day: string;
  entries: ArchiveEntry[];
  leaders: LeaderRow[];
  me: { rank: number; score: number } | null;
  community: Community;
};

export type ErrorResponse = { status: 'error'; message: string; code?: string };
