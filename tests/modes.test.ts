import { describe, expect, it } from 'vitest';
import { MemoryStore } from '../src/server/core/memoryStore';
import {
  architectLeaders,
  communitySolutions,
  completeCommunity,
  completeLevel,
  getCommunity,
  getProfile,
  listCommunity,
  publishPuzzle,
  saveWorld,
} from '../src/server/core/modes';
import { validateCommunityPuzzle } from '../src/shared/community';
import { initialState, simulate } from '../src/shared/engine/sim';
import { solve } from '../src/shared/engine/solver';
import { architectStars, levelUnlocked, starsFor, unlockedFragments } from '../src/shared/progression';
import { ARCHITECT, CAMPAIGN, SURVIVAL } from '../src/shared/puzzles/daily';
import { Board, scrambleBoard } from '../src/client/game/builder';

const U = 't2_tester';

describe('progression rules', () => {
  it('gates levels and chapters', () => {
    expect(levelUnlocked('c1-1', new Set())).toBe(true);
    expect(levelUnlocked('c1-2', new Set())).toBe(false);
    expect(levelUnlocked('c1-2', new Set(['c1-1']))).toBe(true);
    const six = new Set(Array.from({ length: 6 }, (_, i) => `c1-${i + 1}`));
    expect(levelUnlocked('c2-1', six)).toBe(false);
    six.add('c1-7');
    expect(levelUnlocked('c2-1', six)).toBe(true);
  });

  it('stars and fragments', () => {
    const l = CAMPAIGN[0]!;
    const end = simulate(l, initialState(l));
    expect(starsFor(l, end, 0)).toBe(0);
    expect(architectStars(10, 10)).toBe(3);
    expect(architectStars(8, 10)).toBe(2);
    expect(architectStars(5, 10)).toBe(1);
    expect(architectStars(4, 10)).toBe(0);
    expect(unlockedFragments(0, 0)).toEqual(['waterfall', 'forest', 'farmland']);
    expect(unlockedFragments(4, 3).length).toBe(3 + 2 + 1);
  });
});

describe('campaign completion', () => {
  it('verifies, stores best, unlocks the next level and grants fragments', async () => {
    const store = new MemoryStore();
    const l1 = CAMPAIGN[0]!;
    await expect(completeLevel(store, U, 'tester', 'campaign', 'c1-2', CAMPAIGN[1]!.solution)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(completeLevel(store, U, 'tester', 'campaign', 'c1-1', [])).rejects.toMatchObject({ code: 'unsolved' });
    const r = await completeLevel(store, U, 'tester', 'campaign', 'c1-1', l1.solution);
    expect(r.stars).toBeGreaterThanOrEqual(2);
    const r2 = await completeLevel(store, U, 'tester', 'campaign', 'c1-2', CAMPAIGN[1]!.solution);
    expect(r2.newFragments.length).toBe(1);
    const p = await getProfile(store, U);
    expect(Object.keys(p.levels).sort()).toEqual(['c1-1', 'c1-2']);
    expect(p.fragments.length).toBe(4);
    // A worse replay keeps the earlier best.
    const worse = [...l1.solution, { t: 'rot' as const, s: 999 }];
    await expect(completeLevel(store, U, 'tester', 'campaign', 'c1-1', worse)).rejects.toBeTruthy();
  });

  it('survival and architect are scored on the server', async () => {
    const store = new MemoryStore();
    const s = SURVIVAL[0]!;
    const rs = await completeLevel(store, U, 'tester', 'survival', s.id, s.solution);
    expect(rs.stars).toBeGreaterThanOrEqual(1);
    const a = ARCHITECT[0]!;
    const ra = await completeLevel(store, U, 'tester', 'architect', a.id, a.solution);
    expect(ra.value).toBe(a.best);
    expect(ra.stars).toBe(3);
    expect(ra.rank).toBe(1);
    expect(await architectLeaders(store, a.id)).toEqual([{ name: 'tester', value: a.best }]);
    // Over budget is illegal.
    const over = [...a.solution, ...Array.from({ length: a.budget! + 1 }, () => ({ t: 'rot' as const, s: a.islands.find((i) => !i.fixed)!.slot }))];
    await expect(completeLevel(store, U, 'tester', 'architect', a.id, over)).rejects.toBeTruthy();
  });
});

describe('personal world', () => {
  it('accepts only unlocked fragments and styles', async () => {
    const store = new MemoryStore();
    const ok = await saveWorld(store, U, [
      { type: 'waterfall', slot: 0, rot: 1, variant: 'classic' },
      { type: 'forest', slot: 1, rot: 0, variant: 'classic' },
    ]);
    expect(ok).toHaveLength(2);
    expect((await getProfile(store, U)).world).toHaveLength(2);
    await expect(saveWorld(store, U, [{ type: 'crystal', slot: 0, rot: 0, variant: 'classic' }])).rejects.toMatchObject({ code: 'forbidden' });
    await expect(saveWorld(store, U, [{ type: 'forest', slot: 0, rot: 0, variant: 'aurora' }])).rejects.toMatchObject({ code: 'forbidden' });
    await expect(
      saveWorld(store, U, [
        { type: 'forest', slot: 2, rot: 0, variant: 'classic' },
        { type: 'farmland', slot: 2, rot: 0, variant: 'classic' },
      ])
    ).rejects.toMatchObject({ code: 'bad-request' });
  });
});

describe('community puzzles', () => {
  function draft() {
    const b = new Board('editor');
    b.add('waterfall', 0);
    b.add('forest', 1);
    b.add('desert', 2);
    // waterfall pours south by default: turn it east, then forest passes water east to the desert.
    b.pieces[0]!.rot = 3;
    const sim = simulate(b.puzzle(), initialState(b.puzzle()));
    expect(sim.islands['desert1']!.active).toBe(true);
    const res = scrambleBoard(b, { title: 'Test world', story: '', required: [{ kind: 'activate', type: 'desert' }], optional: [] }, 4, 7);
    if (!res.ok) throw new Error(res.error);
    return res;
  }

  it('the editor produces a puzzle the shared validator accepts, with a BFS-checked solution', () => {
    const d = draft();
    expect(d.puzzle.par).toBe(d.solution.length);
    expect(solve(d.puzzle, initialState(d.puzzle), { maxNodes: 200_000 }).par).toBeLessThanOrEqual(d.puzzle.par);
  });

  it('rejects unsolvable or trivial puzzles', () => {
    const d = draft();
    expect(validateCommunityPuzzle(d.puzzle, []).ok).toBe(false);
    expect(validateCommunityPuzzle(d.puzzle, [{ t: 'rot', s: 0 }]).ok).toBe(false);
    expect(validateCommunityPuzzle({ ...d.puzzle, islands: d.puzzle.islands.filter((i) => i.type !== 'waterfall') }, d.solution).ok).toBe(false);
    expect(validateCommunityPuzzle({ ...d.puzzle, required: [] }, d.solution).ok).toBe(false);
  });

  it('publish, play, complete, explore; quota of 5 a day not spent by rejects', async () => {
    const store = new MemoryStore();
    const d = draft();
    await expect(publishPuzzle(store, U, 'maker', '2026-12-06', d.puzzle, [])).rejects.toMatchObject({ code: 'bad-request' });
    const meta = await publishPuzzle(store, U, 'maker', '2026-12-06', d.puzzle, d.solution);
    expect(meta.par).toBe(d.solution.length);
    expect((await listCommunity(store)).map((m) => m.id)).toEqual([meta.id]);
    const e = await getCommunity(store, meta.id, 't2_p', true);
    expect(e.meta.plays).toBe(1);
    await expect(communitySolutions(store, meta.id, 't2_p')).rejects.toMatchObject({ code: 'forbidden' });
    const c = await completeCommunity(store, meta.id, 't2_p', 'player', d.solution);
    expect(c.first).toBe(true);
    expect(c.discovery.first).toBe(true);
    expect(await communitySolutions(store, meta.id, 't2_p')).toHaveLength(1);
    expect((await getCommunity(store, meta.id, null)).meta.solves).toBe(1);
    for (let i = 0; i < 4; i++) await publishPuzzle(store, U, 'maker', '2026-12-06', d.puzzle, d.solution);
    await expect(publishPuzzle(store, U, 'maker', '2026-12-06', d.puzzle, d.solution)).rejects.toMatchObject({ code: 'rate-limited' });
  });
});
