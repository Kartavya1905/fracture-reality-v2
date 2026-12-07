import { describe, expect, it } from 'vitest';
import type { Profile } from '../src/shared/api';
import { CAMPAIGN } from '../src/shared/puzzles/daily';
import { better, enqueue, mergeLevels, mergeProfile, nextLevel, record, retryable } from '../src/client/game/records';

const server: Profile = {
  levels: { 'c1-1': { stars: 2, moves: 4 } },
  campaignStars: 2,
  fragments: ['waterfall', 'forest', 'farmland'],
  variants: ['classic'],
  world: [],
  daily: { total: 0, streak: 0, bestStreak: 0 },
};

describe('level records survive failed saves', () => {
  it('ranks records like the server', () => {
    expect(better(undefined, { stars: 1, moves: 9 }, 'campaign')).toBe(true);
    expect(better({ stars: 2, moves: 4 }, { stars: 3, moves: 9 }, 'campaign')).toBe(true);
    expect(better({ stars: 2, moves: 4 }, { stars: 2, moves: 3 }, 'campaign')).toBe(true);
    expect(better({ stars: 2, moves: 4 }, { stars: 1, moves: 1 }, 'campaign')).toBe(false);
    expect(better({ stars: 2, moves: 4, value: 10 }, { stars: 2, moves: 9, value: 12 }, 'architect')).toBe(true);
  });

  it('keeps the best of every field when merging', () => {
    const m = mergeLevels({ a: { stars: 3, moves: 9 } }, { a: { stars: 1, moves: 2 }, b: { stars: 1, moves: 5 } });
    expect(m).toEqual({ a: { stars: 3, moves: 2 }, b: { stars: 1, moves: 5 } });
    const all = { a: { stars: 3, moves: 9 } };
    expect(record(all, 'a', { stars: 1, moves: 20 })).toBe(false);
    expect(all.a).toEqual({ stars: 3, moves: 9 });
  });

  it('folds device-only results into the server profile', () => {
    const p = mergeProfile(server, { 'c1-2': { stars: 3, moves: 3 }, 'c1-3': { stars: 1, moves: 8 }, 'c1-4': { stars: 1, moves: 8 } });
    expect(Object.keys(p.levels).sort()).toEqual(['c1-1', 'c1-2', 'c1-3', 'c1-4']);
    expect(p.campaignStars).toBe(7);
    expect(p.fragments.length).toBe(5); // one fragment per two campaign levels
    expect(mergeProfile(server, {})).toEqual(server);
  });

  it('queues one best attempt per level, in completion order', () => {
    let q = enqueue([], { kind: 'campaign', id: 'c1-1', moves: [{ t: 'wait' }, { t: 'wait' }], stars: 1 });
    q = enqueue(q, { kind: 'campaign', id: 'c1-2', moves: [], stars: 1 });
    q = enqueue(q, { kind: 'campaign', id: 'c1-1', moves: [{ t: 'wait' }], stars: 1 });
    q = enqueue(q, { kind: 'campaign', id: 'c1-1', moves: [], stars: 0 });
    expect(q.map((x) => [x.id, x.moves.length])).toEqual([
      ['c1-1', 1],
      ['c1-2', 0],
    ]);
  });

  it('retries transient failures and drops settled verdicts', () => {
    expect(retryable({})).toBe(true); // network or timeout
    expect(retryable({ status: 404 })).toBe(true);
    expect(retryable({ code: 'rate-limited', status: 429 })).toBe(true);
    for (const code of ['bad-request', 'unsolved', 'not-found', 'forbidden']) expect(retryable({ code, status: 400 })).toBe(false);
  });

  it('opens the next level from the result just earned, not a stale profile', () => {
    const first = CAMPAIGN[0]!;
    expect(nextLevel(CAMPAIGN, first, {})).toEqual({ next: CAMPAIGN[1], open: true });
    const last = CAMPAIGN.find((l) => l.id === 'c1-10')!;
    const six = Object.fromEntries(Array.from({ length: 6 }, (_, k) => [`c1-${k + 1}`, { stars: 1, moves: 1 }]));
    expect(nextLevel(CAMPAIGN, last, six)).toEqual({ next: CAMPAIGN.find((l) => l.id === 'c2-1'), open: true }); // 6 + this one = 7
    expect(nextLevel(CAMPAIGN, last, {}).open).toBe(false);
    expect(nextLevel(CAMPAIGN, CAMPAIGN[CAMPAIGN.length - 1]!, {})).toEqual({ open: false });
  });
});
