/**
 * capacity.test.ts: engine v2 mechanics (amounts, shortages, flooding, loops, conditions,
 * survival crumbling, architect budgets and optimisation).
 */
import { describe, expect, it } from 'vitest';
import { applyMove, replay, validateMove } from '../src/shared/engine/moves';
import { initialState, simulate } from '../src/shared/engine/sim';
import { optimize, solve } from '../src/shared/engine/solver';
import type { PuzzleDef } from '../src/shared/engine/types';
import { buildPuzzle, type Template } from '../src/shared/puzzles/templates';

const mk = (t: Partial<Template> & Pick<Template, 'slots' | 'islands'>): PuzzleDef =>
  buildPuzzle({ id: 't', title: 't', story: '', difficulty: 1, required: [], optional: [], ...t });
const sim = (p: PuzzleDef) => simulate(p, initialState(p));
// Waterfall rot 3: spillway faces east. Forest/farmland/desert/village inputs face west at rot 0.

describe('capacity flow', () => {
  it('passes water on minus what each island drinks', () => {
    const p = mk({ slots: ['0,0', '1,0', '2,0', '3,0'], islands: ['waterfall 0,0 3', 'forest 1,0 0', 'forest 2,0 0', 'forest 3,0 0'] });
    const r = sim(p);
    const amounts = r.links.filter((l) => l.res === 'water').map((l) => l.amount);
    expect(amounts).toEqual([3, 2, 1]);
    expect(['forest1', 'forest2', 'forest3'].every((id) => r.islands[id]!.active)).toBe(true);
  });

  it('reports a shortage when a desert gets less than 2 water', () => {
    // 3 -> forest (2 left) -> forest (1 left) -> desert needs 2
    const p = mk({ slots: ['0,0', '1,0', '2,0', '3,0'], islands: ['waterfall 0,0 3', 'forest 1,0 0', 'forest 2,0 0', 'desert 3,0 0'] });
    const d = sim(p).islands.desert1!;
    expect(d.active).toBe(false);
    expect(d.inputs).toContainEqual({ res: 'water', have: 1, need: 2 });
  });

  it('a watermill makes 1 power per 2 water and passes all of it on', () => {
    // waterfall S -> mill (N in) -> farmland below it
    const p = mk({ slots: ['0,0', '0,1', '0,2'], islands: ['waterfall 0,0 0', 'watermill 0,1 0', 'farmland 0,2 0'] });
    const r = sim(p);
    expect(r.islands.watermill1!.outputs).toContainEqual({ res: 'electricity', amount: 1 });
    expect(r.links.find((l) => l.from === 'watermill1' && l.res === 'water')!.amount).toBe(3);
    expect(r.islands.farmland1!.active).toBe(true);
  });

  it('monsoon pours too much water: a merge of spillway and pour floods the farm', () => {
    // upper waterfall pours down (2) onto a farmland that also gets 3 from a neighbouring fall -> 5 > 4
    const p = mk({
      slots: ['0,0', '1,0', '1,0,1'],
      islands: ['waterfall 0,0 3', 'farmland 1,0 1', 'waterfall 1,0,1 0'],
    });
    // farmland rot 1: water input faces east... use rot 3 so input faces west toward the fall
    const q = mk({ slots: ['0,0', '1,0', '1,0,1'], islands: ['waterfall 0,0 3', 'farmland 1,0 3', 'waterfall 1,0,1 0'] });
    const f = sim(q).islands.farmland1!;
    expect(f.inputs[0]!.have).toBe(5);
    expect(f.flooded).toBe(true);
    expect(f.active).toBe(false);
    expect(sim(p).islands.farmland1!.flooded).toBe(false); // only the pour (2) arrives
  });

  it('drought weakens and monsoon strengthens waterfalls', () => {
    const base = { slots: ['0,0', '1,0'], islands: ['waterfall 0,0 3', 'desert 1,0 0'] };
    expect(sim(mk({ ...base, env: 'drought' })).islands.desert1!.active).toBe(true); // 2 water
    const three = { slots: ['0,0', '1,0', '2,0'], islands: ['waterfall 0,0 3', 'forest 1,0 0', 'desert 2,0 0'] };
    expect(sim(mk({ ...three, env: 'drought' })).islands.desert1!.active).toBe(false); // 2 -> 1
    expect(sim(mk({ ...three, env: 'monsoon' })).islands.desert1!.active).toBe(true); // 4 -> 3
  });

  it('a volcano melts ice (heat) and, on hazard worlds, scorches villages it faces', () => {
    const p = mk({ slots: ['0,0', '1,0', '2,0'], islands: ['volcano 0,0 0', 'frozen 1,0 0', 'forest 2,0 0'] });
    const r = sim(p);
    expect(r.islands.frozen1!.active).toBe(true);
    expect(r.islands.forest1!.inputs[0]!.have).toBe(2);
    const h = mk({ slots: ['0,0', '1,0'], islands: ['volcano 0,0 0', 'village 1,0 0'], env: 'heatwave' });
    expect(sim(h).islands.village1!.scorched).toBe(true);
  });

  it('nothing flows without a source, whatever the arrangement (no self-powering loops)', () => {
    const types = ['forest', 'watermill', 'farmland', 'frozen', 'crystal', 'village'];
    for (let seed = 0; seed < 200; seed++) {
      const isl = [0, 1, 2, 3].map((k) => `${types[(seed * 7 + k * 3) % types.length]} ${k % 2},${k >> 1} ${(seed + k * 5) % 4}`);
      const r = sim(mk({ slots: ['0,0', '1,0', '0,1', '1,1'], islands: isl }));
      expect(r.links.every((l) => l.amount === 0)).toBe(true);
      expect(Object.values(r.islands).some((s) => s.active)).toBe(false);
    }
  });

  it('conservation: total water leaving the falls is never exceeded downstream', () => {
    const p = mk({ slots: ['0,0', '0,1', '0,2', '0,3'], islands: ['waterfall 0,0 0', 'watermill 0,1 0', 'farmland 0,2 0', 'farmland 0,3 0'] });
    const r = sim(p);
    const into = (id: string) => r.links.filter((l) => l.to === id && l.res === 'water').reduce((a, l) => a + l.amount, 0);
    expect(into('watermill1')).toBe(3);
    expect(into('farmland1')).toBe(3);
    expect(into('farmland2')).toBe(2);
  });

  it('a thriving village needs 2 water, 2 power, food and timber', () => {
    const r = sim(mk({ slots: ['0,0', '1,0'], islands: ['waterfall 0,0 3', 'village 1,0 0'] }));
    expect(r.islands.village1!.active).toBe(false);
    expect(r.islands.village1!.missing.sort()).toEqual(['electricity', 'food']);
  });
});

describe('survival and architect', () => {
  // The forest starts on a doomed slot (0,1); it must reach (1,1) under the fall, turned north, in 2 moves.
  const surv = mk({
    slots: ['0,0', '1,0', '2,0', '0,1', '1,1'],
    islands: ['waterfall 1,0 0 F', 'forest 0,1 0'],
    required: [{ kind: 'survive' }, { kind: 'activate', type: 'forest' }],
    events: ['2:0,1'],
    mode: 'survival',
  });

  it('crumbles a slot after the scheduled move and the island on it falls', () => {
    let s = initialState(surv);
    s = applyMove(surv, s, { t: 'wait' }, 0);
    s = applyMove(surv, s, { t: 'wait' }, 1);
    expect(s.slot[1]).toBe(-1);
    expect(simulate(surv, s, 2).islands.forest1!.lost).toBe(true);
    expect(validateMove(surv, s, { t: 'swap', a: 4, b: 3 }, 2)).toBe('bad-slot');
    expect(validateMove(surv, s, { t: 'wait' }, 2)).toBe('no-wait');
  });

  it('the solver finds a survival plan that evacuates the island in time', () => {
    const r = solve(surv, initialState(surv));
    expect(r.par).toBe(2);
    const end = replay(surv, initialState(surv), r.path);
    expect(simulate(surv, end, r.path.length).solved).toBe(true);
    expect(end.slot[1]).toBe(4);
  });

  it('architect budgets cap moves and optimise prosperity', () => {
    const a = mk({
      slots: ['0,0', '1,0', '2,0', '0,1', '1,1'],
      islands: ['waterfall 0,0 3 F', 'desert 1,0 2', 'forest 2,0 0', 'farmland 1,1 0'],
      required: [],
      mode: 'architect',
      budget: 2,
    });
    const s = initialState(a);
    expect(validateMove(a, s, { t: 'rot', s: 1 }, 2)).toBe('budget');
    const o = optimize(a, s);
    expect(o.exhausted).toBe(true);
    expect(o.path.length).toBeLessThanOrEqual(2);
    expect(simulate(a, replay(a, s, o.path), o.path.length).prosperity).toBe(o.best);
    expect(o.best).toBeGreaterThan(sim(a).prosperity);
  });
});
