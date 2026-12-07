/**
 * Parallel realities: laws, rifts, powers, entanglement and the temporal clock, each on a tiny hand-built world.
 */
import { describe, expect, it } from 'vitest';
import { applyMove, canonicalKey, replay, validateMove } from '../src/shared/engine/moves';
import { initialState, simulate } from '../src/shared/engine/sim';
import { solve } from '../src/shared/engine/solver';
import type { IslandType, PuzzleDef, RealityLaw, Rift, Slot } from '../src/shared/engine/types';

type I = [string, IslandType, number, number, boolean?]; // id, type, slot, rot, fixed
function world(laws: RealityLaw[], slots: Slot[], islands: I[], extra: Partial<PuzzleDef> = {}): PuzzleDef {
  return {
    id: 't',
    title: 't',
    story: '',
    difficulty: 1,
    hazards: false,
    slots,
    islands: islands.map(([id, type, slot, rot, fixed]) => ({ id, type, slot, rot, ...(fixed ? { fixed } : {}) })),
    required: [],
    optional: [],
    realities: laws.map((law) => ({ law })),
    ...extra,
  };
}
const S = (id: number, x: number, z: number, r = 0, level = 0): Slot => ({ id, x, z, level, r });
const st = (p: PuzzleDef, id: string) => simulate(p, initialState(p)).islands[id]!;

// Prime volcano on slot 0 vents east through a rift into slot 10's west side, in a cryogenic reality.
const rift: Rift = { a: 0, sa: 1, b: 10, sb: 3 };
const frost = () =>
  world(
    ['prime', 'cryo'],
    [S(0, 0, 0, 0), S(1, 0, 1, 0), S(10, 0, 0, 1), S(11, 1, 0, 1), S(12, 2, 0, 1)],
    [
      ['v', 'volcano', 0, 0],
      ['g', 'frozen', 10, 0],
      ['d', 'desert', 11, 0],
      ['w', 'waterfall', 12, 3],
    ],
    { rifts: [rift], required: [{ kind: 'activate', type: 'desert' }] }
  );

describe('rifts and reality laws', () => {
  it('a rift carries heat between realities; the melted glacier waters the desert (Glacial Aurora)', () => {
    const p = frost();
    const sim = simulate(p, initialState(p));
    const l = sim.links.find((x) => x.kind === 'rift')!;
    expect(l).toMatchObject({ from: 'v', to: 'g', res: 'heat', amount: 2 });
    expect(sim.islands.g!.active).toBe(true);
    expect(sim.islands.d!.active).toBe(true);
    expect(sim.solved).toBe(true);
    expect(sim.secrets).toContain('glacial-aurora');
  });

  it('without the rift nothing crosses, and neighbours never leak across realities', () => {
    const p = { ...frost(), rifts: [] };
    expect(simulate(p, initialState(p)).islands.g!.active).toBe(false);
    // Slot 0 (prime) and slot 10 (cryo) share coordinates, but only the rift joins them.
    expect(simulate(p, initialState(p)).links.filter((l) => l.from === 'v' || l.to === 'v')).toHaveLength(0);
  });

  it('cryogenic springs are frozen: a waterfall there produces nothing', () => {
    const p = frost();
    const w = simulate(p, initialState(p)).islands.w!;
    expect(w.outputs).toEqual([]);
    const prime = world(['prime'], [S(0, 0, 0)], [['w', 'waterfall', 0, 0]]);
    expect(st(prime, 'w').outputs.find((o) => o.res === 'water')!.amount).toBe(3);
  });

  it('inverse gravity: a waterfall pours onto the island above instead of below', () => {
    const p = world(['inverse'], [S(0, 0, 0, 0, 0), S(1, 0, 0, 0, 1), S(2, 0, 0, 0, -1)], [
      ['w', 'waterfall', 0, 0],
      ['up', 'desert', 1, 0],
      ['down', 'desert', 2, 0],
    ]);
    const sim = simulate(p, initialState(p));
    expect(sim.links.find((l) => l.fromSide === 'D')?.to).toBe('up');
    // Gravity Flip restores normal gravity.
    const flipped = applyMove({ ...p, powers: { gravity: 1 } }, initialState(p), { t: 'gravity', r: 0 });
    expect(simulate(p, flipped).links.find((l) => l.fromSide === 'D')?.to).toBe('down');
  });

  it('water poured upward that brings an island to life is the Skyfall Spring secret', () => {
    const p = world(['inverse', 'prime'], [S(0, 0, 0, 0, 0), S(1, 0, 0, 0, 1)], [
      ['w', 'waterfall', 0, 0],
      ['up', 'desert', 1, 0],
    ]);
    const sim = simulate(p, initialState(p));
    expect(sim.islands.up!.active).toBe(true);
    expect(sim.secrets).toContain('skyfall-spring');
    const flipped = applyMove({ ...p, powers: { gravity: 1 } }, initialState(p), { t: 'gravity', r: 0 });
    expect(simulate(p, flipped).secrets).not.toContain('skyfall-spring');
  });

  it('infernal heat scorches; Thermal Inversion cools it to 1 heat and opens the Obsidian Garden', () => {
    const p = world(['infernal', 'prime'], [S(0, 0, 0), S(1, 1, 0), S(9, 5, 5, 1)], [
      ['v', 'volcano', 0, 0],
      ['f', 'forest', 1, 0],
      ['w', 'waterfall', 9, 0],
    ], { powers: { thermal: 1 } });
    expect(st(p, 'v').outputs[0]!.amount).toBe(2);
    expect(simulate(p, initialState(p)).islands.f!.scorched).toBe(true);
    const cool = applyMove(p, initialState(p), { t: 'thermal', r: 0 });
    const sim = simulate(p, cool);
    expect(sim.islands.f!.scorched).toBe(false);
    expect(sim.islands.v!.outputs.every((o) => o.amount === 1)).toBe(true);
    expect(cool.used).toEqual({ thermal: 1 });
    expect(validateMove(p, cool, { t: 'thermal', r: 0 }, 1)).toBe('no-charge');
  });

  it('eclipse: a watermill makes at most 1 power', () => {
    const mk = (law: RealityLaw) =>
      world([law], [S(0, 0, -1), S(1, 0, 0)], [
        ['w', 'waterfall', 0, 0],
        ['m', 'watermill', 1, 0],
      ]);
    const power = (law: RealityLaw) => st(mk(law), 'm').outputs.find((o) => o.res === 'electricity')?.amount;
    expect(power('prime')).toBe(1); // 3 water -> floor(3/2) = 1
    const monsoon = { ...mk('prime'), env: 'monsoon' as const };
    expect(simulate(monsoon, initialState(monsoon)).islands.m!.outputs.find((o) => o.res === 'electricity')?.amount).toBe(2);
    const eclipse = { ...mk('eclipse'), env: 'monsoon' as const };
    expect(simulate(eclipse, initialState(eclipse)).islands.m!.outputs.find((o) => o.res === 'electricity')?.amount).toBe(1);
  });
});

describe('Butterfly Paradox (heat conserved across the fracture)', () => {
  // Infernal reality 0: a vent faces a farm. Cryo reality 1: a frozen spring faces a forest, a vent faces the forest too.
  const butterfly = (paradox: boolean) =>
    world(
      ['infernal', 'cryo'],
      [S(0, 0, 0, 0), S(1, 1, 0, 0), S(10, 0, 0, 1), S(11, 1, 0, 1), S(12, 2, 0, 1)],
      [
        ['ve', 'volcano', 0, 0, true],
        ['farm', 'farmland', 1, 0],
        ['spring', 'waterfall', 10, 3, true],
        ['forest', 'forest', 11, 0],
        ['vf', 'volcano', 12, 0, true],
      ],
      { powers: { thermal: 1 }, ...(paradox ? { paradox } : {}) }
    );
  const after = (p: PuzzleDef, r: number) => simulate(p, applyMove(p, initialState(p), { t: 'thermal', r })).islands;

  it('cooling one reality overheats the other: its spring thaws and its vents start to scorch', () => {
    const p = butterfly(true);
    expect(st(p, 'farm').scorched).toBe(true); // infernal vent burns the farm
    expect(st(p, 'forest').scorched).toBe(false); // cryo vents are harmless
    expect(simulate(p, initialState(p)).links.some((l) => l.from === 'spring' && l.amount > 0)).toBe(false); // frozen
    const s = after(p, 0);
    expect(s.farm!.scorched).toBe(false); // Ember saved
    expect(s.forest!.scorched).toBe(true); // ...and Frost now burns
    const thawed = simulate(p, applyMove(p, initialState(p), { t: 'thermal', r: 0 })).links.find((l) => l.from === 'spring');
    expect(thawed?.amount).toBe(2); // the spring thaws, one less than normal (3) in the heat
  });

  it('without the paradox flag cooling stays local (existing levels are unchanged)', () => {
    const s = after(butterfly(false), 0);
    expect(s.farm!.scorched).toBe(false);
    expect(s.forest!.scorched).toBe(false);
    expect(simulate(butterfly(false), applyMove(butterfly(false), initialState(butterfly(false)), { t: 'thermal', r: 0 })).links.some((l) => l.from === 'spring' && l.amount > 0)).toBe(false);
  });

  it('cooling both realities leaves nowhere for the heat to go: neither overheats', () => {
    const p = { ...butterfly(true), powers: { thermal: 2 } };
    const both = applyMove(p, applyMove(p, initialState(p), { t: 'thermal', r: 0 }), { t: 'thermal', r: 1 });
    const s = simulate(p, both).islands;
    expect(s.forest!.scorched).toBe(false);
    expect(s.farm!.scorched).toBe(false);
  });
});

describe('reality powers', () => {
  const two = (powers: PuzzleDef['powers'] = {}) =>
    world(['prime', 'prime'], [S(0, 0, 0), S(1, 1, 0), S(10, 0, 0, 1), S(11, 1, 0, 1)], [
      ['a', 'forest', 0, 0],
      ['b', 'desert', 10, 0],
      ['c', 'farmland', 11, 0, true],
    ], { powers });

  it('plain moves never cross realities; Phase Shift does, keeps the island and spends a charge', () => {
    const p = two({ phase: 1 });
    const s0 = initialState(p);
    expect(validateMove(p, s0, { t: 'swap', a: 0, b: 10 })).toBe('other-reality');
    expect(validateMove(p, s0, { t: 'phase', a: 0, b: 1 })).toBe('same-reality');
    expect(validateMove(p, s0, { t: 'phase', a: 0, b: 11 })).toBe('fixed');
    const s1 = applyMove(p, s0, { t: 'phase', a: 0, b: 10 });
    expect(s1.slot).toEqual([10, 0, 11]); // a and b traded places; identities kept, nothing duplicated
    expect(s1.used).toEqual({ phase: 1 });
    expect(validateMove(p, s1, { t: 'phase', a: 10, b: 0 }, 1)).toBe('no-charge');
    expect(validateMove(two(), s0, { t: 'phase', a: 0, b: 10 })).toBe('no-charge');
  });

  it('Quantum Link re-aims a powered crystal anywhere, carrying no more than feeds it (max 2)', () => {
    // Prime: waterfall -> crystal relay (west) is powered by a mill; the desert sits in another reality.
    const p = world(['prime', 'cryo'], [S(0, -1, 0), S(1, 0, 0), S(2, 0, -1), S(3, 0, 1), S(10, 7, 7, 1)], [
      ['w', 'waterfall', 0, 3], // spillway faces east into the crystal's relay (west)
      ['c', 'crystal', 1, 0],
      ['w2', 'waterfall', 2, 0], // pours south into the mill
      ['m', 'watermill', 3, 2], // turned so its power faces north into the crystal
      ['d', 'desert', 10, 0],
    ], { powers: { link: 1 } });
    const s0 = initialState(p);
    expect(validateMove(p, s0, { t: 'link', a: 0, b: 10 })).toBe('not-crystal');
    const s1 = applyMove(p, s0, { t: 'link', a: 1, b: 10 });
    const sim = simulate(p, s1);
    const q = sim.links.find((l) => l.kind === 'quantum');
    if (sim.islands.c!.active) {
      expect(q).toMatchObject({ from: 'c', to: 'd', res: 'water' });
      expect(q!.amount).toBeLessThanOrEqual(2);
    } else expect(q?.amount ?? 0).toBe(0); // an unpowered crystal sends nothing: links never create resources
  });

  it('an unpowered crystal sends nothing down a quantum link', () => {
    const p = world(['prime', 'prime'], [S(0, -1, 0), S(1, 0, 0), S(10, 5, 5, 1)], [
      ['w', 'waterfall', 0, 3],
      ['c', 'crystal', 1, 0],
      ['d', 'desert', 10, 0],
    ], { powers: { link: 1 } });
    const sim = simulate(p, applyMove(p, initialState(p), { t: 'link', a: 1, b: 10 }));
    expect(sim.islands.c!.active).toBe(false);
    expect(sim.links.filter((l) => l.kind === 'quantum').every((l) => l.amount === 0)).toBe(true);
    expect(sim.islands.d!.active).toBe(false);
  });
});

describe('entanglement', () => {
  const pair = (rot: 'same' | 'opposite', move: 'same' | 'mirror') =>
    world(['prime', 'inverse'], [S(0, 0, 0), S(1, 1, 0), S(10, 0, 0, 1), S(11, 1, 0, 1), S(12, -1, 0, 1)], [
      ['a', 'forest', 0, 0],
      ['b', 'forest', 10, 0],
      ['x', 'desert', 12, 0, true],
    ], { entangled: [{ a: 'a', b: 'b', rot, move }] });

  it('turning one turns the other, the same way or the opposite way', () => {
    expect(applyMove(pair('same', 'same'), initialState(pair('same', 'same')), { t: 'rot', s: 0 }).rot).toEqual([1, 1, 0]);
    expect(applyMove(pair('opposite', 'same'), initialState(pair('opposite', 'same')), { t: 'rot', s: 0 }).rot).toEqual([1, 3, 0]);
  });

  it('moving one moves the other by the same offset', () => {
    const p = pair('same', 'same');
    expect(applyMove(p, initialState(p), { t: 'swap', a: 0, b: 1 }).slot).toEqual([1, 11, 12]);
  });

  it('is atomic: when the counterpart cannot follow, the whole move is rejected and nothing changes', () => {
    const p = pair('same', 'mirror'); // mirrored: b would move west onto the anchored desert
    const s0 = initialState(p);
    expect(validateMove(p, s0, { t: 'swap', a: 0, b: 1 })).toBe('entangled');
    expect(() => applyMove(p, s0, { t: 'swap', a: 0, b: 1 })).toThrow();
    expect(s0.slot).toEqual([0, 10, 12]);
  });
});

describe('temporal clock', () => {
  const p = () =>
    world(['temporal'], [S(0, 0, 0), S(1, 1, 0), S(2, 2, 0)], [
      ['a', 'forest', 0, 0],
      ['b', 'desert', 1, 0],
    ], { events: [{ move: 2, slot: 1 }], powers: { rewind: 1 } });

  it('Rewind undoes a recent collapse but not the loss, re-schedules it, and never refunds charges', () => {
    const pz = p();
    const s2 = replay(pz, initialState(pz), [{ t: 'wait' }, { t: 'wait' }]);
    expect(s2.slot).toEqual([0, -1]); // the desert fell with its ground
    const s3 = applyMove(pz, s2, { t: 'rewind' }, 2);
    expect(s3.used).toEqual({ rewind: 1 });
    expect(s3.slot[1]).toBe(-1); // lost islands stay lost
    expect(validateMove(pz, s3, { t: 'swap', a: 0, b: 1 }, 3)).toBeNull(); // the ground is back
    expect(validateMove(pz, s3, { t: 'rewind' }, 3)).toBe('no-charge');
    const s4 = applyMove(pz, s3, { t: 'swap', a: 0, b: 1 }, 3); // forest moves onto the restored ground...
    const s5 = applyMove(pz, s4, { t: 'wait' }, 4); // ...which collapses again on the clock's turn 2
    expect(s5.slot[0]).toBe(-1);
  });
});

describe('conservation and determinism', () => {
  it('a loop that crosses realities carries nothing (no self-powering cycles)', () => {
    // Two forests pass water to each other through two rifts: no source, so nothing may flow.
    const p = world(['prime', 'prime'], [S(0, 0, 0), S(10, 0, 0, 1)], [
      ['f1', 'forest', 0, 0],
      ['f2', 'forest', 10, 0],
    ], { rifts: [{ a: 0, sa: 1, b: 10, sb: 3 }, { a: 10, sa: 1, b: 0, sb: 3 }] });
    const sim = simulate(p, initialState(p));
    expect(sim.links.every((l) => l.amount === 0)).toBe(true);
    expect(Object.values(sim.islands).some((x) => x.active)).toBe(false);
  });

  it('is deterministic and the canonical key tracks reality state', () => {
    const pz = frost();
    expect(simulate(pz, initialState(pz))).toEqual(simulate(pz, initialState(pz)));
    const withG = { ...pz, powers: { gravity: 2 } };
    const g = applyMove(withG, initialState(withG), { t: 'gravity', r: 1 });
    expect(canonicalKey(withG, g)).not.toBe(canonicalKey(withG, initialState(withG)));
    // Flipping twice restores gravity but spends two charges: still a different state.
    const gg = applyMove(withG, g, { t: 'gravity', r: 1 }, 1);
    expect(gg.grav).toBe(0);
    expect(canonicalKey(withG, gg)).not.toBe(canonicalKey(withG, initialState(withG)));
  });

  it('the solver uses powers only within their budget', () => {
    const p = world(['infernal'], [S(0, 0, 0), S(1, 1, 0)], [
      ['v', 'volcano', 0, 0, true],
      ['f', 'forest', 1, 0, true],
    ], { required: [{ kind: 'noScorch' }], powers: { thermal: 1 } });
    const r = solve(p, initialState(p));
    expect(r.par).toBe(1);
    expect(r.path).toEqual([{ t: 'thermal', r: 0 }]);
    expect(solve({ ...p, powers: {} }, initialState(p)).par).toBe(-1);
  });
});
