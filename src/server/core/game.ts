import type { ArchiveResponse, CompleteResponse, Community, HintResponse, Progress } from '../../shared/api';
import { canonicalKey, encodeState, parseMoves, replay, shortHash } from '../../shared/engine/moves';
import { BONUS_SLACK, computeScore, nextStreak } from '../../shared/engine/score';
import { initialState, simulate } from '../../shared/engine/sim';
import { hintMove } from '../../shared/engine/solver';
import type { GeneratedPuzzle } from '../../shared/engine/types';
import { dailyPuzzle } from '../../shared/puzzles/daily';

/** The subset of Devvit Redis this game uses; injected so the logic is testable without Reddit. */
export type Store = {
  get(key: string): Promise<string | undefined | null>;
  set(key: string, value: string): Promise<unknown>;
  incrBy(key: string, n: number): Promise<number>;
  expire(key: string, seconds: number): Promise<unknown>;
  hGet(key: string, field: string): Promise<string | undefined | null>;
  hGetAll(key: string): Promise<Record<string, string>>;
  hSet(key: string, values: Record<string, string>): Promise<unknown>;
  hSetNX(key: string, field: string, value: string): Promise<number>;
  hDel(key: string, fields: string[]): Promise<number>;
  hIncrBy(key: string, field: string, n: number): Promise<number>;
  zAdd(key: string, ...members: { member: string; score: number }[]): Promise<unknown>;
  zRange(
    key: string,
    start: number,
    stop: number,
    opts?: { by: 'rank'; reverse?: boolean }
  ): Promise<{ member: string; score: number }[]>;
  zRank(key: string, member: string): Promise<number | undefined | null>;
  zCard(key: string): Promise<number>;
};

/** V2 keys never share a prefix with V1 (each Devvit app also has its own Redis). */
export const SCHEMA = 'f:v2';
const DAY_TTL = 60 * 60 * 24 * 45;
export const RATE_LIMIT_PER_MIN = 90;

const k = {
  user: (u: string) => `${SCHEMA}:user:${u}`,
  done: (d: string) => `${SCHEMA}:day:${d}:done`,
  lb: (d: string) => `${SCHEMA}:day:${d}:lb`,
  disc: (d: string) => `${SCHEMA}:day:${d}:disc`,
  discN: (d: string) => `${SCHEMA}:day:${d}:discn`,
  stats: (d: string) => `${SCHEMA}:day:${d}:stats`,
  hints: (d: string) => `${SCHEMA}:day:${d}:hints`,
  prog: (d: string) => `${SCHEMA}:day:${d}:prog`,
  posts: () => `${SCHEMA}:posts`,
  pins: () => `${SCHEMA}:pins`,
  rate: (u: string, minute: number) => `${SCHEMA}:rl:${u}:${minute}`,
};
export const KEYS = k;

export class GameError extends Error {
  constructor(
    public code: 'bad-request' | 'unsolved' | 'rate-limited' | 'forbidden' | 'not-found',
    message: string
  ) {
    super(message);
  }
}

type DoneRecord = {
  score: number;
  moves: number;
  hints: number;
  optionalMet: number;
  disc: string;
  name: string;
  at: number;
  breakdown: CompleteResponse['score'];
};

const num = (v: string | undefined | null, d = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
};

export async function rateLimit(store: Store, userKey: string, now = Date.now()): Promise<void> {
  const minute = Math.floor(now / 60_000);
  const key = k.rate(userKey, minute);
  const n = await store.incrBy(key, 1);
  if (n === 1) await store.expire(key, 120);
  if (n > RATE_LIMIT_PER_MIN) throw new GameError('rate-limited', 'Too many requests, slow down a little.');
}

export async function community(store: Store, day: string, puzzle: GeneratedPuzzle): Promise<Community> {
  const s = await store.hGetAll(k.stats(day));
  return { players: num(s.players), discoveries: num(s.discoveries), possible: puzzle.solutionCount };
}

export async function getProgress(store: Store, day: string, userId: string | null): Promise<Progress> {
  const empty: Progress = { completed: false, score: 0, moves: 0, hints: 0, streak: 0, bestStreak: 0, total: 0, best: 0, saved: [] };
  if (!userId) return empty;
  const [u, done, hints, prog] = await Promise.all([
    store.hGetAll(k.user(userId)),
    store.hGet(k.done(day), userId),
    store.hGet(k.hints(day), userId),
    store.hGet(k.prog(day), userId),
  ]);
  const rec = done ? (JSON.parse(done) as DoneRecord) : null;
  let saved = prog ? parseMoves(safeJson(prog)) ?? [] : [];
  const puzzle = dailyPuzzle(day);
  try {
    replay(puzzle, initialState(puzzle), saved);
  } catch {
    saved = [];
  }
  return {
    completed: !!rec,
    score: rec?.score ?? 0,
    moves: rec?.moves ?? 0,
    hints: num(hints),
    streak: num(u.streak),
    bestStreak: num(u.bestStreak),
    total: num(u.total),
    best: num(u.best),
    saved,
  };
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

export async function saveProgress(store: Store, day: string, userId: string, rawMoves: unknown): Promise<number> {
  const puzzle = dailyPuzzle(day);
  const moves = parseMoves(rawMoves);
  if (!moves) throw new GameError('bad-request', 'Malformed moves.');
  try {
    replay(puzzle, initialState(puzzle), moves);
  } catch {
    throw new GameError('bad-request', 'Illegal move sequence.');
  }
  await store.hSet(k.prog(day), { [userId]: JSON.stringify(moves) });
  await store.expire(k.prog(day), DAY_TTL);
  return moves.length;
}

export async function requestHint(store: Store, day: string, userId: string | null, rawMoves: unknown): Promise<HintResponse> {
  const puzzle = dailyPuzzle(day);
  const moves = parseMoves(rawMoves);
  if (!moves) throw new GameError('bad-request', 'Malformed moves.');
  let state;
  try {
    state = replay(puzzle, initialState(puzzle), moves);
  } catch {
    throw new GameError('bad-request', 'Illegal move sequence.');
  }
  let hints = 0;
  if (userId) {
    const done = await store.hGet(k.done(day), userId);
    hints = done ? num(await store.hGet(k.hints(day), userId)) : await store.hIncrBy(k.hints(day), userId, 1);
    await store.expire(k.hints(day), DAY_TTL);
  }
  return { type: 'hint', move: hintMove(puzzle, state, 120_000, moves.length, BONUS_SLACK), hints };
}

/**
 * Server-authoritative completion: replays the submitted moves from the official start, checks the
 * objectives, scores with the server-recorded hint count, and records everything exactly once.
 */
export async function completePuzzle(
  store: Store,
  day: string,
  userId: string,
  username: string,
  rawMoves: unknown,
  now = Date.now()
): Promise<CompleteResponse> {
  const puzzle = dailyPuzzle(day);
  const moves = parseMoves(rawMoves);
  if (!moves) throw new GameError('bad-request', 'Malformed moves.');
  let state;
  try {
    state = replay(puzzle, initialState(puzzle), moves);
  } catch {
    throw new GameError('bad-request', 'Illegal move sequence.');
  }
  const sim = simulate(puzzle, state, moves.length, puzzle.par);
  if (!sim.solved) throw new GameError('unsolved', 'That world is not restored yet.');

  const discKey = canonicalKey(puzzle, state);
  const discId = shortHash(discKey);
  const hints = num(await store.hGet(k.hints(day), userId));
  const optionalMet = sim.objectives.optional.filter(Boolean).length;
  const breakdown = computeScore({ solved: true, optionalMet, moves: moves.length, par: puzzle.par, hints });

  const record: DoneRecord = {
    score: breakdown.total,
    moves: moves.length,
    hints,
    optionalMet,
    disc: discId,
    name: username,
    at: now,
    breakdown,
  };
  const claimed = (await store.hSetNX(k.done(day), userId, JSON.stringify(record))) === 1;
  const existing = claimed ? record : (JSON.parse((await store.hGet(k.done(day), userId)) ?? 'null') as DoneRecord | null);
  if (!existing) throw new GameError('not-found', 'Completion record missing.');

  let first = false;
  if (claimed) {
    // Leaderboard score: points first, earlier finish breaks ties.
    const secondOfDay = Math.floor((now % 86_400_000) / 1000);
    await store.zAdd(k.lb(day), { member: userId, score: record.score * 100_000 + (86_400 - secondOfDay) });
    await store.hIncrBy(k.stats(day), 'players', 1);

    const discRecord = JSON.stringify({ code: encodeState(state), by: username, at: now });
    first = (await store.hSetNX(k.disc(day), discId, discRecord)) === 1;
    if (first) await store.hIncrBy(k.stats(day), 'discoveries', 1);
    await store.hIncrBy(k.discN(day), discId, 1);

    const u = await store.hGetAll(k.user(userId));
    // Completing an older world never rewrites a newer streak.
    const isLatest = !u.lastDay || u.lastDay <= day;
    const streak = isLatest ? nextStreak(u.lastDay ?? null, num(u.streak), day) : num(u.streak);
    await store.hSet(k.user(userId), {
      name: username,
      lastDay: isLatest ? day : u.lastDay!,
      streak: String(streak),
      bestStreak: String(Math.max(num(u.bestStreak), streak)),
      total: String(num(u.total) + 1),
      best: String(Math.max(num(u.best), record.score)),
    });
    for (const key of [k.lb(day), k.disc(day), k.discN(day), k.stats(day), k.done(day)]) await store.expire(key, DAY_TTL);
  }

  const [u, rank, disc, finders, discAll] = await Promise.all([
    store.hGetAll(k.user(userId)),
    store.zRank(k.lb(day), userId),
    store.hGet(k.disc(day), existing.disc),
    store.hGet(k.discN(day), existing.disc),
    store.hGetAll(k.disc(day)),
  ]);
  const total = await store.zCard(k.lb(day));
  const firstBy = disc ? (JSON.parse(disc) as { by: string }).by : null;
  const ordered = Object.entries(discAll)
    .map(([id, v]) => ({ id, at: (JSON.parse(v) as { at: number }).at }))
    .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));

  return {
    type: 'complete',
    repeat: !claimed,
    score: existing.breakdown,
    moves: existing.moves,
    par: puzzle.par,
    optionalMet: existing.optionalMet,
    streak: num(u.streak),
    bestStreak: num(u.bestStreak),
    total: num(u.total),
    rank: rank === null || rank === undefined ? 0 : total - rank,
    discovery: {
      id: existing.disc,
      index: ordered.findIndex((d) => d.id === existing.disc) + 1,
      first: claimed && first,
      finders: num(finders),
      firstBy,
    },
    community: await community(store, day, puzzle),
  };
}

export async function getArchive(store: Store, day: string, userId: string | null, spoilers: boolean): Promise<ArchiveResponse> {
  const puzzle = dailyPuzzle(day);
  const done = userId ? await store.hGet(k.done(day), userId) : null;
  if (!done && !spoilers) throw new GameError('forbidden', 'Finish today’s world first, or choose to reveal spoilers.');
  const [disc, counts, top] = await Promise.all([
    store.hGetAll(k.disc(day)),
    store.hGetAll(k.discN(day)),
    store.zRange(k.lb(day), 0, 9, { by: 'rank', reverse: true }),
  ]);
  const entries = Object.entries(disc)
    .map(([id, v]) => {
      const d = JSON.parse(v) as { code: string; by: string; at: number };
      return { id, code: d.code, by: d.by, at: d.at, finders: num(counts[id]) };
    })
    .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
    .slice(0, 60)
    .map((e, i) => ({ id: e.id, code: e.code, by: e.by, finders: e.finders, index: i + 1 }));
  const doneAll = top.length ? await store.hGetAll(k.done(day)) : {};
  const leaders = top.map((t) => {
    const r = doneAll[t.member] ? (JSON.parse(doneAll[t.member]!) as DoneRecord) : null;
    return { name: r?.name ?? 'anonymous', score: r?.score ?? Math.floor(t.score / 100_000), moves: r?.moves ?? 0 };
  });
  let me: ArchiveResponse['me'] = null;
  if (userId && done) {
    const rank = await store.zRank(k.lb(day), userId);
    const total = await store.zCard(k.lb(day));
    me = { rank: rank === null || rank === undefined ? 0 : total - rank, score: (JSON.parse(done) as DoneRecord).score };
  }
  return { type: 'archive', day, entries, leaders, me, community: await community(store, day, puzzle) };
}

/** Idempotent daily post registration: returns true only for the first caller for that day. */
export async function claimDailyPost(store: Store, day: string, marker: string): Promise<boolean> {
  return (await store.hSetNX(k.posts(), day, marker)) === 1;
}

export async function setDailyPost(store: Store, day: string, postId: string): Promise<void> {
  await store.hSet(k.posts(), { [day]: postId });
}

export async function dailyPostId(store: Store, day: string): Promise<string | null> {
  const v = await store.hGet(k.posts(), day);
  return v && v.startsWith('t3_') ? v : null;
}
