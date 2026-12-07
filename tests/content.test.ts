/**
 * Every shipped level is re-validated from content.json: the stored solution must replay to a
 * solved world from an unsolved start, par must not exceed it, and levels must be distinct. Star-rated
 * levels must also be 3-starrable: the stored solution earns 3 stars in exactly par moves.
 */
import { describe, expect, it } from 'vitest';
import { replay } from '../src/shared/engine/moves';
import { initialState, lastEvent, simulate } from '../src/shared/engine/sim';
import { applyMove } from '../src/shared/engine/moves';
import { hintMove, optimize, solve } from '../src/shared/engine/solver';
import { starsFor } from '../src/shared/progression';
import type { PuzzleDef } from '../src/shared/engine/types';
import { ARCHITECT, CAMPAIGN, CHAPTERS, DAILY, SURVIVAL, TUTORIAL_PUZZLE, type Level } from '../src/shared/puzzles/daily';

const sig = (p: PuzzleDef) => [p.islands.map((i) => i.type).sort().join(','), p.slots.map((s) => `${s.x},${s.z},${s.level}`).join(';'), JSON.stringify(p.required)].join('|');

function solvable(l: Level) {
  const start = initialState(l);
  expect(simulate(l, start).solved, `${l.id} starts solved`).toBe(false);
  const end = replay(l, start, l.solution);
  expect(simulate(l, end, l.solution.length).solved, `${l.id} solution`).toBe(true);
  expect(l.solution.length, `${l.id} par`).toBe(l.par);
}

/** Stars earned by the stored solution, scored exactly as the server does. */
function storedStars(l: Level) {
  const end = replay(l, initialState(l), l.solution);
  return starsFor(l, simulate(l, end, l.solution.length, l.par), l.solution.length);
}

/** Plays a level by pressing Hint and doing what it says, like a player would. */
function followHints(l: Level) {
  let s = initialState(l);
  let n = 0;
  while (!simulate(l, s, n, l.par).solved && n < l.par + 6) {
    const m = hintMove(l, s, 120_000, n);
    if (!m) break;
    s = applyMove(l, s, m, n++);
  }
  return { stars: starsFor(l, simulate(l, s, n, l.par), n), moves: n };
}

describe('campaign', () => {
  it('has 6 named chapters of 10 levels, 3 to 18 islands, growing with the chapter', () => {
    expect(CHAPTERS).toEqual(['The Awakening', 'The Lost Kingdom', 'Fire and Frost', 'Mechanical Revolution', 'The Quantum Realm', 'The Final Fracture']);
    expect(CAMPAIGN).toHaveLength(60);
    for (let c = 1; c <= 6; c++) expect(CAMPAIGN.filter((l) => l.chapter === c)).toHaveLength(10);
    const sizes = CAMPAIGN.map((l) => l.islands.length);
    expect(Math.min(...sizes)).toBe(3);
    expect(Math.max(...sizes)).toBe(18);
    const avg = (c: number) => CAMPAIGN.filter((l) => l.chapter === c).reduce((a, l) => a + l.islands.length, 0) / 10;
    for (let c = 2; c <= 6; c++) expect(avg(c)).toBeGreaterThan(avg(c - 1) - 0.01);
  });

  it('every level replays its stored solution to a solved world', () => {
    for (const l of CAMPAIGN) solvable(l);
  });

  it('introduces mechanics gradually', () => {
    const first = (t: string) => CAMPAIGN.findIndex((l) => l.islands.some((i) => i.type === t));
    expect(first('watermill')).toBeGreaterThanOrEqual(10);
    expect(first('volcano')).toBeGreaterThanOrEqual(20);
    expect(first('crystal')).toBeGreaterThanOrEqual(40);
    // Chapter 2 is about villages: most of its levels light one.
    const lit = CAMPAIGN.filter((l) => l.chapter === 2).filter((l) => {
      const end = replay(l, initialState(l), l.solution);
      const sim = simulate(l, end);
      return l.islands.some((i) => i.type === 'village' && sim.islands[i.id]!.active);
    });
    expect(lit.length).toBeGreaterThanOrEqual(5);
  });

  it('every level can be 3-starred: the stored solution earns 3 stars in exactly par moves', () => {
    for (const l of [...CAMPAIGN, ...SURVIVAL, TUTORIAL_PUZZLE as Level]) expect(storedStars(l), l.id).toBe(3);
  });

  it('par is the fewest moves to 3 stars, confirmed by a fresh search on the early chapters', () => {
    for (const l of CAMPAIGN.filter((x) => x.exact && x.chapter! <= 2)) expect(solve(l, initialState(l), { maxNodes: 300_000, goal: 'perfect' }).par, l.id).toBe(l.par);
  });

  it('following the hints earns 3 stars within par (chapters 1-2 and c2-8, which used to stop at 2)', () => {
    for (const l of CAMPAIGN.filter((x) => x.chapter! <= 2)) expect(followHints(l), l.id).toEqual({ stars: 3, moves: l.par });
  }, 120_000);
});

describe('daily, challenges and uniqueness', () => {
  it('60 daily worlds, each replay-verified; most with exact par and a full solution count', () => {
    expect(DAILY.length).toBeGreaterThanOrEqual(60);
    for (const d of DAILY) solvable(d);
    expect(DAILY.filter((d) => d.exact).length).toBeGreaterThanOrEqual(DAILY.length / 2);
    for (const d of DAILY) expect(d.solutionCount === -1 || d.solutionCount > 0, d.id).toBe(true); // -1: too many to count
  });

  it('architect blueprints: the stored optimum is reachable within budget', () => {
    expect(ARCHITECT).toHaveLength(10);
    for (const a of ARCHITECT) {
      expect(a.mode).toBe('architect');
      expect(a.solution.length).toBeLessThanOrEqual(a.budget!);
      const end = replay(a, initialState(a), a.solution);
      expect(simulate(a, end).prosperity, a.id).toBe(a.best);
      expect(a.best!).toBeGreaterThan(simulate(a, initialState(a)).prosperity);
    }
    const o = optimize(ARCHITECT[0]!, initialState(ARCHITECT[0]!), 500_000);
    expect(o.best).toBe(ARCHITECT[0]!.best);
  });

  it('survival: following the hints earns 3 stars within par', () => {
    for (const s of SURVIVAL) expect(followHints(s), s.id).toEqual({ stars: 3, moves: s.par });
  }, 120_000);

  it('survival levels crumble ground and are solvable before the end', () => {
    expect(SURVIVAL).toHaveLength(8);
    for (const s of SURVIVAL) {
      expect(s.events!.length).toBeGreaterThanOrEqual(1);
      expect(lastEvent(s)).toBeGreaterThan(0);
      solvable(s);
    }
  });

  it('no two shipped levels share island mix, layout and goals', () => {
    const all = [...CAMPAIGN, ...DAILY];
    expect(new Set(all.map(sig)).size).toBe(all.length);
    expect(new Set([...all, ...ARCHITECT, ...SURVIVAL].map((l) => l.id)).size).toBe(all.length + ARCHITECT.length + SURVIVAL.length);
  });

  it('tutorial is solvable', () => {
    expect(solve(TUTORIAL_PUZZLE, initialState(TUTORIAL_PUZZLE)).par).toBe(TUTORIAL_PUZZLE.par);
  });
});
