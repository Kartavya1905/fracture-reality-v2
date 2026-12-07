/**
 * Parallel Realities content and server rules: every shipped two-reality level is re-verified from its stored
 * witness, the interconnection and power-necessity claims are re-checked by search, and the server's completion,
 * gating and first-discoverer rules are exercised on the in-memory store.
 */
import { describe, expect, it } from 'vitest';
import { MemoryStore } from '../src/server/core/memoryStore';
import { completeLevel, dailySecrets, getProfile, recordSecrets } from '../src/server/core/modes';
import { replay } from '../src/shared/engine/moves';
import { initialState, simulate } from '../src/shared/engine/sim';
import { solve } from '../src/shared/engine/solver';
import type { PuzzleDef } from '../src/shared/engine/types';
import { realityUnlocked, starsFor } from '../src/shared/progression';
import { REALITIES, REALITY_CHAPTERS, REALITY_DAILY, REALITY_EVERY, REALITY_FROM, SIGNATURE, dailyPuzzle, worldNumber, type Level } from '../src/shared/puzzles/daily';

const all: Level[] = [...REALITIES, ...REALITY_DAILY, SIGNATURE];
const FEATURE: Record<number, string> = { 2: 'thermal', 3: 'gravity', 5: 'rewind', 6: 'link' };

describe('parallel realities content', () => {
  it('ships 24 levels in 6 chapters plus advanced dailies', () => {
    expect(REALITY_CHAPTERS).toHaveLength(6);
    expect(REALITIES).toHaveLength(24);
    for (let c = 1; c <= 6; c++) expect(REALITIES.filter((l) => l.chapter === c)).toHaveLength(4);
    expect(REALITY_DAILY.length).toBeGreaterThanOrEqual(5);
    expect(new Set(all.map((l) => l.id)).size).toBe(all.length);
  });

  it.each(all.map((l) => [l.id, l] as const))('%s: two realities, rifts, unsolved start, witness gives 3 stars in exactly par', (_, l) => {
    expect(l.realities!.length).toBe(2);
    expect(l.rifts!.length).toBeGreaterThan(0);
    expect(l.slots.every((s) => s.r === 0 || s.r === 1)).toBe(true);
    const start = initialState(l);
    expect(simulate(l, start).solved).toBe(false);
    expect(l.solution).toHaveLength(l.par);
    const end = replay(l, start, l.solution);
    expect(starsFor(l, simulate(l, end, l.par), l.par)).toBe(3);
  });

  it.each(all.map((l) => [l.id, l] as const))('%s: interconnected (no solution without rifts, phase or links)', (_, l) => {
    const cut: PuzzleDef = { ...l, rifts: [], powers: Object.fromEntries(Object.entries(l.powers ?? {}).filter(([k]) => k !== 'phase' && k !== 'link')) };
    expect(solve(cut, initialState(cut), { maxNodes: 160_000 }).par).toBe(-1);
  });

  it.each(REALITIES.filter((l) => FEATURE[l.chapter!]).map((l) => [l.id, l] as const))('%s: the chapter power is necessary', (_, l) => {
    const f = FEATURE[l.chapter!]!;
    expect(l.powers?.[f as 'gravity']).toBeGreaterThan(0);
    const without: PuzzleDef = { ...l, powers: { ...l.powers, [f]: 0 } };
    expect(solve(without, initialState(without), { maxNodes: 160_000 }).par).toBe(-1);
  });

  it('every secret discovery is reached by some shipped witness, and each level lists exactly what its witness shows', () => {
    const seen = new Set<string>();
    for (const l of all) {
      const shown = simulate(l, replay(l, initialState(l), l.solution), l.par).secrets ?? [];
      expect([...shown].sort()).toEqual([...(l.secrets ?? [])].sort());
      for (const x of shown) seen.add(x);
    }
    expect([...seen].sort()).toEqual(['amethyst-oasis', 'enchanted-forest', 'glacial-aurora', 'obsidian-garden', 'skyfall-spring', 'world-harmony']);
  });

  it('entanglement chapter: every level binds a pair across realities', () => {
    for (const l of REALITIES.filter((x) => x.chapter === 4)) {
      const e = l.entangled![0]!;
      const r = (id: string) => l.slots.find((s) => s.id === l.islands.find((i) => i.id === id)!.slot)!.r;
      expect(r(e.a)).not.toBe(r(e.b));
    }
  });

  it('before REALITY_FROM every REALITY_EVERY-th world was two-reality; from then on realities lead every day', () => {
    expect(dailyPuzzle('2026-12-04').realities?.length).toBe(2); // world 4
    expect(dailyPuzzle('2026-12-07').realities).toBeUndefined(); // world 7, classic (history unchanged)
    expect(worldNumber('2026-12-08')).toBe(REALITY_FROM);
    expect(REALITY_EVERY).toBe(4);
    expect(REALITY_DAILY.length).toBeGreaterThanOrEqual(14);
    // Fourteen consecutive worlds from world 8: all two-reality, all different (no repeats inside the cycle).
    const ids = Array.from({ length: 14 }, (_, k) => dailyPuzzle(new Date(Date.UTC(2026, 11, 8 + k)).toISOString().slice(0, 10)));
    expect(ids.every((p) => p.realities?.length === 2)).toBe(true);
    expect(new Set(ids.map((p) => p.id)).size).toBe(14);
    // Deterministic: the same day gives the same world.
    expect(dailyPuzzle('2026-12-20').id).toBe(dailyPuzzle('2026-12-20').id);
  });

  it('the signature challenge proves the Butterfly Paradox (solver)', () => {
    const start = initialState(SIGNATURE);
    expect(SIGNATURE.paradox).toBe(true);
    const end = simulate(SIGNATURE, replay(SIGNATURE, start, SIGNATURE.solution), SIGNATURE.solution.length, SIGNATURE.par);
    expect(end.solved && end.objectives.optional.every(Boolean)).toBe(true); // 3 stars at par
    expect(solve(SIGNATURE, start).par).toBe(SIGNATURE.par);
    const none = (p: Level) => {
      const r = solve(p, start, { maxNodes: 200_000 });
      return r.par < 0 && r.exhausted;
    };
    expect(none({ ...SIGNATURE, powers: {} })).toBe(true); // Thermal Inversion required
    expect(none({ ...SIGNATURE, rifts: [] })).toBe(true); // the cross-reality transfer is required
    expect(none({ ...SIGNATURE, paradox: false })).toBe(true); // the displaced heat is required
    const harmless = { ...SIGNATURE, islands: SIGNATURE.islands.filter((i) => i.id !== 'frost-vent') };
    expect(solve(harmless, initialState(harmless)).par).toBeLessThan(SIGNATURE.par); // and its harm costs a move
  }, 60_000);
});

describe('parallel realities server rules', () => {
  it('the signature challenge is open to a brand-new player and saved by the server', async () => {
    expect(realityUnlocked(SIGNATURE.id, new Set())).toBe(true);
    const store = new MemoryStore();
    const res = await completeLevel(store, 'new', 'newcomer', 'realities', SIGNATURE.id, SIGNATURE.solution);
    expect(res.stars).toBe(3);
    expect((await getProfile(store, 'new')).levels[SIGNATURE.id]?.stars).toBe(3);
  });

  it('gates chapters: 3 of 4 opens the next', () => {
    expect(realityUnlocked('r1-1', new Set())).toBe(true);
    expect(realityUnlocked('r1-2', new Set())).toBe(false);
    expect(realityUnlocked('r2-1', new Set(['r1-1', 'r1-2']))).toBe(false);
    expect(realityUnlocked('r2-1', new Set(['r1-1', 'r1-2', 'r1-3']))).toBe(true);
    expect(realityUnlocked('c1-1', new Set())).toBe(false);
  });

  it('verifies completions by replay, records stars and refuses locked or unsolved runs', async () => {
    const store = new MemoryStore();
    const l = REALITIES[0]!;
    await expect(completeLevel(store, 'u1', 'alice', 'realities', 'r1-2', REALITIES[1]!.solution)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(completeLevel(store, 'u1', 'alice', 'realities', l.id, [])).rejects.toMatchObject({ code: 'unsolved' });
    const res = await completeLevel(store, 'u1', 'alice', 'realities', l.id, l.solution);
    expect(res.stars).toBe(3);
    expect((await getProfile(store, 'u1')).levels[l.id]?.stars).toBe(3);
    // A reality level cannot be submitted as a campaign level.
    await expect(completeLevel(store, 'u1', 'alice', 'campaign', l.id, l.solution)).rejects.toMatchObject({ code: 'not-found' });
  });

  it('secret discoveries come from the server replay; exactly one first discoverer under concurrency', async () => {
    const store = new MemoryStore();
    const withSecret = REALITIES.find((l) => (simulate(l, replay(l, initialState(l), l.solution)).secrets ?? []).length > 0)!;
    expect(withSecret).toBeDefined();
    const results = await Promise.all(['a', 'b', 'c', 'd'].map((u) => recordSecrets(store, u, `user_${u}`, ['glacial-aurora'])));
    expect(results.flat().filter((d) => d.first)).toHaveLength(1);
    const winner = results.flat().find((d) => d.first)!.finder;
    for (const d of results.flat().filter((x) => !x.first)) expect(d.finder).toBe(winner);
    // Seeing it again is not a new discovery.
    expect(await recordSecrets(store, 'a', 'user_a', ['glacial-aurora'])).toHaveLength(0);
    expect((await getProfile(store, 'a')).secrets).toEqual(['glacial-aurora']);
  });

  it('daily discoveries need a solved replay of that day’s puzzle', async () => {
    const store = new MemoryStore();
    const day = '2026-12-08';
    const p = dailyPuzzle(day) as Level;
    expect(await dailySecrets(store, 'u', 'n', day, [])).toEqual([]);
    expect(await dailySecrets(store, 'u', 'n', day, 'junk')).toEqual([]);
    const got = await dailySecrets(store, 'u', 'n', day, p.solution);
    const expected = simulate(p, replay(p, initialState(p), p.solution)).secrets ?? [];
    expect(got.map((d) => d.id).sort()).toEqual([...expected].sort());
  });
});
