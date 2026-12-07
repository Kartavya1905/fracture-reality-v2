import { describe, expect, it } from 'vitest';
import {
  GameError,
  RATE_LIMIT_PER_MIN,
  claimDailyPost,
  completePuzzle,
  getArchive,
  getProgress,
  rateLimit,
  requestHint,
  saveProgress,
} from '../src/server/core/game';
import { MemoryStore } from '../src/server/core/memoryStore';
import { replay } from '../src/shared/engine/moves';
import { initialState, simulate } from '../src/shared/engine/sim';
import { solve } from '../src/shared/engine/solver';
import type { Move } from '../src/shared/engine/types';
import { PUZZLES, dailyPuzzle, worldNumber } from '../src/shared/puzzles/daily';

const DAY = '2026-12-06';
const puzzle = dailyPuzzle(DAY);
const solution: Move[] = solve(puzzle, initialState(puzzle)).path;

describe('daily puzzles', () => {
  it('serves the same puzzle to everyone on a day and changes daily', () => {
    expect(dailyPuzzle(DAY).id).toBe(dailyPuzzle(DAY).id);
    expect(dailyPuzzle('2026-12-07').id).not.toBe(dailyPuzzle(DAY).id);
    expect(worldNumber('2026-12-01')).toBe(1);
  });

  it('ships 60 distinct daily worlds; the first two weeks re-verify par by fresh search', () => {
    expect(PUZZLES.length).toBeGreaterThanOrEqual(60);
    expect(new Set(PUZZLES.map((p) => p.id)).size).toBe(PUZZLES.length);
    for (const p of PUZZLES.slice(0, 14)) {
      const start = initialState(p);
      expect(simulate(p, start).solved, p.id).toBe(false);
      const r = solve(p, start, { maxNodes: 500_000 });
      expect(r.par, p.id).toBe(p.par);
      expect(simulate(p, replay(p, start, r.path)).solved, p.id).toBe(true);
    }
  });
});

describe('completion', () => {
  it('accepts a valid solution and scores it server-side', async () => {
    const store = new MemoryStore();
    const r = await completePuzzle(store, DAY, 't2_a', 'alice', solution);
    expect(r.repeat).toBe(false);
    expect(r.moves).toBe(puzzle.par);
    expect(r.score.total).toBeGreaterThanOrEqual(1000);
    expect(r.score.perfect).toBe(true);
    expect(r.rank).toBe(1);
    expect(r.streak).toBe(1);
    expect(r.discovery.first).toBe(true);
    expect(r.discovery.index).toBe(1);
    expect(r.community.players).toBe(1);
  });

  it('rejects unsolved and malformed submissions', async () => {
    const store = new MemoryStore();
    await expect(completePuzzle(store, DAY, 'u', 'u', [])).rejects.toMatchObject({ code: 'unsolved' });
    await expect(completePuzzle(store, DAY, 'u', 'u', 'nope')).rejects.toMatchObject({ code: 'bad-request' });
    await expect(completePuzzle(store, DAY, 'u', 'u', [{ t: 'rot', s: 999 }])).rejects.toBeInstanceOf(GameError);
  });

  it('is idempotent: repeat submissions never inflate stats', async () => {
    const store = new MemoryStore();
    await completePuzzle(store, DAY, 'u1', 'bob', solution);
    const again = await completePuzzle(store, DAY, 'u1', 'bob', [...solution, solution[0]!, solution[0]!, solution[0]!, solution[0]!].slice(0, solution.length));
    expect(again.repeat).toBe(true);
    expect(again.total).toBe(1);
    expect(again.community.players).toBe(1);
    expect(again.discovery.finders).toBe(1);
  });

  it('applies hint penalties from the server count, not the client', async () => {
    const store = new MemoryStore();
    const h = await requestHint(store, DAY, 'u2', []);
    expect(h.hints).toBe(1);
    expect(h.move).toEqual(solution[0]);
    const r = await completePuzzle(store, DAY, 'u2', 'cara', solution);
    expect(r.score.hintPenalty).toBe(150);
    expect(r.score.perfect).toBe(false);
  });

  it('ranks the leaderboard by score', async () => {
    const store = new MemoryStore();
    await requestHint(store, DAY, 'slow', []);
    await completePuzzle(store, DAY, 'slow', 'slow', solution);
    const fast = await completePuzzle(store, DAY, 'fast', 'fast', solution);
    expect(fast.rank).toBe(1);
    const a = await getArchive(store, DAY, 'fast', false);
    expect(a.leaders.map((l) => l.name)).toEqual(['fast', 'slow']);
    expect(a.me?.rank).toBe(1);
  });

  it('awards first discovery to exactly one of many concurrent claims', async () => {
    const store = new MemoryStore();
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) => completePuzzle(store, DAY, `c${i}`, `c${i}`, solution))
    );
    expect(results.filter((r) => r.discovery.first)).toHaveLength(1);
    const archive = await getArchive(store, DAY, 'c0', false);
    expect(archive.entries).toHaveLength(1);
    expect(archive.entries[0]?.finders).toBe(12);
    expect(archive.community.players).toBe(12);
    expect(archive.community.discoveries).toBe(1);
  });

  it('extends streaks across consecutive days', async () => {
    const store = new MemoryStore();
    const solveDay = (d: string) => {
      const p = dailyPuzzle(d);
      return completePuzzle(store, d, 'st', 'st', solve(p, initialState(p)).path);
    };
    expect((await solveDay('2026-12-04')).streak).toBe(1);
    expect((await solveDay('2026-12-05')).streak).toBe(2);
    expect((await solveDay('2026-12-07')).streak).toBe(1);
    const back = await solveDay('2026-12-06');
    expect(back.streak).toBe(1);
    expect(back.total).toBe(4);
  });
});

describe('progress and archive', () => {
  it('persists and resumes in-progress moves', async () => {
    const store = new MemoryStore();
    await saveProgress(store, DAY, 'p', solution.slice(0, 1));
    const prog = await getProgress(store, DAY, 'p');
    expect(prog.saved).toEqual(solution.slice(0, 1));
    expect(prog.completed).toBe(false);
    await expect(saveProgress(store, DAY, 'p', [{ t: 'rot', s: -4 }])).rejects.toMatchObject({ code: 'bad-request' });
  });

  it('keeps the archive spoiler-protected until completion', async () => {
    const store = new MemoryStore();
    await completePuzzle(store, DAY, 'x', 'x', solution);
    await expect(getArchive(store, DAY, 'y', false)).rejects.toMatchObject({ code: 'forbidden' });
    const peek = await getArchive(store, DAY, 'y', true);
    expect(peek.entries).toHaveLength(1);
    expect(peek.me).toBeNull();
  });
});

describe('platform safety', () => {
  it('claims each daily post exactly once', async () => {
    const store = new MemoryStore();
    const claims = await Promise.all([1, 2, 3].map(() => claimDailyPost(store, DAY, 'pending')));
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(await claimDailyPost(store, '2026-12-07', 'pending')).toBe(true);
  });

  it('rate limits bursts per user', async () => {
    const store = new MemoryStore();
    for (let i = 0; i < RATE_LIMIT_PER_MIN; i++) await rateLimit(store, 'r', 0);
    await expect(rateLimit(store, 'r', 0)).rejects.toMatchObject({ code: 'rate-limited' });
    await expect(rateLimit(store, 'r', 60_000)).resolves.toBeUndefined();
  });
});
