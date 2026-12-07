import type { GeneratedPuzzle, Move } from './engine/types';
import type { ScoreBreakdown } from './engine/score';
import type { Variant, WorldPiece } from './progression';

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
  discoveries?: Discovery[];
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

// ── Modes ───────────────────────────────────────────────────────────────────
export type LevelKind = 'campaign' | 'architect' | 'survival' | 'realities';
/** A secret transformation seen for the first time by this player; `first`: first in the whole community. */
export type Discovery = { id: string; first: boolean; finder?: string };
export type LevelRecord = { stars: number; moves: number; value?: number };
export type Profile = {
  levels: Record<string, LevelRecord>;
  campaignStars: number;
  fragments: string[];
  variants: Variant[];
  world: WorldPiece[];
  daily: { total: number; streak: number; bestStreak: number };
  /** Secret discoveries this player has found (Parallel Realities). */
  secrets?: string[];
  /** Community archive: secret id → the first player to find it (real server records only). */
  firstFinders?: Record<string, string>;
};
export type LevelResult = { kind: LevelKind; id: string; stars: number; best: LevelRecord; improved: boolean; value?: number; rank?: number; newFragments: string[]; discoveries?: Discovery[] };
export type CommunityMeta = { id: string; title: string; author: string; par: number; islands: number; plays: number; solves: number; created: number; difficulty: number };
export type CommunityEntry = { puzzle: GeneratedPuzzle; meta: CommunityMeta; solutions: number; leaders: { name: string; moves: number }[]; me: { moves: number } | null };
export type CommunityComplete = { moves: number; par: number; first: boolean; solutions: number; discovery: { index: number; first: boolean } };
