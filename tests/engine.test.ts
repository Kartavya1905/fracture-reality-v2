import { describe, expect, it } from 'vitest';
import { ISLANDS, opposite, portSignature, rotateSide, rotatedPorts } from '../src/shared/engine/islands';
import {
  applyMove,
  canonicalKey,
  decodeState,
  encodeState,
  parseMoves,
  replay,
  validateMove,
} from '../src/shared/engine/moves';
import { computeScore, dayNumber, nextStreak } from '../src/shared/engine/score';
import { initialState, simulate } from '../src/shared/engine/sim';
import { solve } from '../src/shared/engine/solver';
import type { BoardState, PuzzleDef } from '../src/shared/engine/types';
import { buildPuzzle, type Template } from '../src/shared/puzzles/templates';

const mk = (t: Partial<Template> & Pick<Template, 'slots' | 'islands'>): PuzzleDef =>
  buildPuzzle({ id: 't', title: 't', story: '', difficulty: 1, required: [], optional: [], ...t });

describe('ports', () => {
  it('rotates sides clockwise and keeps vertical ports', () => {
    expect(rotateSide(0, 1)).toBe(1);
    expect(rotateSide(3, 1)).toBe(0);
    expect(rotateSide(2, 3)).toBe(1);
    expect(rotateSide('D', 2)).toBe('D');
    expect(opposite(1)).toBe(3);
  });
  it('rotates every port of an island', () => {
    const r1 = rotatedPorts('watermill', 1);
    expect(r1.find((p) => p.dir === 'in')?.side).toBe(1);
    expect(r1.find((p) => p.res === 'electricity')?.side).toBe(2);
  });
  it('treats symmetric rotations as identical', () => {
    expect(portSignature('volcano', 0)).toBe(portSignature('volcano', 2));
    expect(portSignature('volcano', 0)).not.toBe(portSignature('volcano', 1));
  });
});

describe('simulation', () => {
  const chain = mk({
    slots: ['0,0', '1,0', '2,0'],
    islands: ['waterfall 0,0 3', 'forest 1,0 0', 'desert 2,0 0'],
    required: [{ kind: 'activate', type: 'desert' }],
  });

  it('propagates water along matching horizontal ports', () => {
    const r = simulate(chain, initialState(chain));
    expect(r.islands.forest1?.active).toBe(true);
    expect(r.islands.desert1?.active).toBe(true);
    expect(r.solved).toBe(true);
    expect(r.links.map((l) => `${l.from}>${l.to}:${l.res}`)).toEqual(['waterfall1>forest1:water', 'forest1>desert1:water']);
  });

  it('rejects ports that do not face each other', () => {
    const s: BoardState = { slot: [0, 1, 2], rot: [3, 1, 0] };
    const r = simulate(chain, s);
    expect(r.islands.forest1?.active).toBe(false);
    expect(r.islands.forest1?.missing).toEqual(['water']);
    expect(r.islands.desert1?.active).toBe(false);
  });

  it('requires matching resource types', () => {
    const p = mk({ slots: ['0,0', '1,0'], islands: ['volcano 0,0 0', 'forest 1,0 0'] });
    expect(simulate(p, initialState(p)).islands.forest1?.active).toBe(false);
  });

  it('converts heat into water through the glacier', () => {
    const p = mk({ slots: ['0,0', '1,0', '2,0'], islands: ['volcano 0,0 0', 'frozen 1,0 0', 'desert 2,0 0'] });
    const r = simulate(p, initialState(p));
    expect(r.islands.frozen1?.active).toBe(true);
    expect(r.islands.desert1?.active).toBe(true);
  });

  it('converts water into electricity at the mill', () => {
    const p = mk({ slots: ['0,0', '0,1', '1,1'], islands: ['waterfall 0,0 0', 'watermill 0,1 0', 'crystal 1,1 1'] });
    const r = simulate(p, initialState(p));
    expect(r.islands.watermill1?.active).toBe(true);
    expect(r.links.some((l) => l.res === 'electricity' && l.to === 'crystal1')).toBe(true);
    expect(r.islands.crystal1?.active).toBe(true);
  });

  it('feeds islands directly below via vertical cascade', () => {
    const p = mk({ slots: ['0,0', '0,0,1'], islands: ['forest 0,0 2', 'waterfall 0,0,1 0'] });
    const r = simulate(p, initialState(p));
    expect(r.islands.forest1?.active).toBe(true);
    expect(r.links[0]?.kind).toBe('cascade');
  });

  it('lets water fall to a lower neighbour but never climb', () => {
    const down = mk({ slots: ['0,0,1', '0,1'], islands: ['waterfall 0,0,1 0', 'farmland 0,1 0'] });
    expect(simulate(down, initialState(down)).islands.farmland1?.active).toBe(true);
    const up = mk({ slots: ['0,0', '0,1,1'], islands: ['waterfall 0,0 0', 'farmland 0,1,1 0'] });
    expect(simulate(up, initialState(up)).islands.farmland1?.active).toBe(false);
  });

  it('needs every required village input', () => {
    const p = mk({ slots: ['0,1', '1,1', '1,0', '2,0'], islands: ['waterfall 0,1 3', 'village 1,1 0', 'watermill 1,0 1', 'waterfall 2,0 1'] });
    const r = simulate(p, initialState(p));
    expect(r.islands.village1?.active).toBe(false);
    expect(r.islands.village1?.missing).toEqual(['food']);
  });

  it('crystal bridges only when powered, within range', () => {
    const base = {
      slots: ['0,3', '1,3', '0,2', '1,2', '1,0'],
      islands: ['waterfall 0,3 3', 'watermill 1,3 3', 'waterfall 0,2 3', 'crystal 1,2 0', 'desert 1,0 0'],
    };
    const powered = mk(base);
    const r = simulate(powered, initialState(powered));
    expect(r.islands.crystal1?.active).toBe(true);
    expect(r.links.find((l) => l.kind === 'bridge')?.to).toBe('desert1');
    expect(r.islands.desert1?.active).toBe(true);

    const unpowered = mk({ ...base, islands: base.islands.map((s) => (s.startsWith('watermill') ? 'watermill 1,3 0' : s)) });
    const u = simulate(unpowered, initialState(unpowered));
    expect(u.islands.crystal1?.active).toBe(false);
    expect(u.islands.desert1?.active).toBe(false);

    const far = mk({ ...base, slots: ['0,9', '1,9', '0,8', '1,8', '1,0'], islands: ['waterfall 0,9 3', 'watermill 1,9 3', 'waterfall 0,8 3', 'crystal 1,8 0', 'desert 1,0 0'] });
    expect(simulate(far, initialState(far)).islands.desert1?.active).toBe(false);
  });

  it('never self-powers a sourceless cycle', () => {
    const p = mk({
      slots: ['0,0', '1,0', '0,1', '1,1'],
      islands: ['forest 0,0 0', 'farmland 1,0 1', 'farmland 0,1 3', 'forest 1,1 2'],
    });
    const r = simulate(p, initialState(p));
    expect(Object.values(r.islands).every((s) => !s.active)).toBe(true);
    expect(r.links).toHaveLength(0);
  });

  it('does not duplicate a single output into two inputs', () => {
    const p = mk({ slots: ['0,0', '0,1', '1,0'], islands: ['waterfall 0,0 0', 'forest 0,1 1', 'desert 1,0 0'] });
    const r = simulate(p, initialState(p));
    expect(r.links.filter((l) => l.from === 'waterfall1')).toHaveLength(1);
    expect(r.islands.desert1?.active).toBe(false);
  });

  it('handles disconnected islands', () => {
    const p = mk({ slots: ['0,0', '5,5'], islands: ['waterfall 0,0 0', 'forest 5,5 0'] });
    expect(simulate(p, initialState(p)).islands.forest1?.active).toBe(false);
  });

  it('scorches vegetation on vented sides only on hazard puzzles', () => {
    const t = { slots: ['0,0', '1,0', '2,0'], islands: ['waterfall 0,0 3', 'forest 1,0 0', 'volcano 2,0 0'] };
    const calm = mk(t);
    expect(simulate(calm, initialState(calm)).islands.forest1?.active).toBe(true);
    const hot = mk({ ...t, hazards: true, required: [{ kind: 'noScorch' }] });
    const r = simulate(hot, initialState(hot));
    expect(r.islands.forest1?.scorched).toBe(true);
    expect(r.islands.forest1?.active).toBe(false);
    expect(r.solved).toBe(false);
  });

  it('is deterministic', () => {
    const a = JSON.stringify(simulate(chain, initialState(chain)));
    const b = JSON.stringify(simulate(chain, initialState(chain)));
    expect(a).toBe(b);
  });

  it('tracks delivered optional resources', () => {
    const p = mk({
      slots: ['2,2', '1,2', '1,1'],
      islands: ['waterfall 2,2 1', 'forest 1,2 2', 'village 1,1 0'],
      optional: [{ kind: 'deliver', res: 'timber', to: 'village' }],
    });
    const r = simulate(p, initialState(p));
    expect(r.islands.village1?.supplied).toContain('timber');
    expect(r.objectives.optional[0]).toBe(false);
  });
});

describe('moves', () => {
  const p = mk({ slots: ['0,0', '1,0', '2,0'], islands: ['waterfall 0,0 3 F', 'forest 1,0 0'] });
  const s0 = initialState(p);

  it('rotates and swaps, counting each as one move', () => {
    const s1 = applyMove(p, s0, { t: 'rot', s: 1 });
    expect(s1.rot[1]).toBe(1);
    const s2 = applyMove(p, s1, { t: 'swap', a: 1, b: 2 });
    expect(s2.slot[1]).toBe(2);
    expect(replay(p, s0, [{ t: 'rot', s: 1 }, { t: 'swap', a: 1, b: 2 }])).toEqual(s2);
  });

  it('rejects illegal moves', () => {
    expect(validateMove(p, s0, { t: 'rot', s: 0 })).toBe('fixed');
    expect(validateMove(p, s0, { t: 'rot', s: 2 })).toBe('empty');
    expect(validateMove(p, s0, { t: 'swap', a: 1, b: 0 })).toBe('fixed');
    expect(validateMove(p, s0, { t: 'swap', a: 1, b: 1 })).toBe('same');
    expect(validateMove(p, s0, { t: 'rot', s: 9 })).toBe('bad-slot');
    expect(() => replay(p, s0, [{ t: 'rot', s: 0 }])).toThrow();
  });

  it('parses only well-formed move lists', () => {
    expect(parseMoves([{ t: 'rot', s: 1 }])).toEqual([{ t: 'rot', s: 1 }]);
    expect(parseMoves([{ t: 'fly' }])).toBeNull();
    expect(parseMoves('x')).toBeNull();
    expect(parseMoves(new Array(201).fill({ t: 'rot', s: 1 }))).toBeNull();
  });

  it('undo/redo is replay of a shorter or longer prefix', () => {
    const hist = [{ t: 'rot', s: 1 } as const, { t: 'rot', s: 1 } as const];
    expect(replay(p, s0, hist.slice(0, 1)).rot[1]).toBe(1);
    expect(replay(p, s0, hist).rot[1]).toBe(2);
  });

  it('canonicalises equivalent configurations', () => {
    const v = mk({ slots: ['0,0', '1,0'], islands: ['volcano 0,0 0', 'volcano 1,0 1'] });
    const a = canonicalKey(v, { slot: [0, 1], rot: [0, 1] });
    expect(canonicalKey(v, { slot: [0, 1], rot: [2, 3] })).toBe(a);
    expect(canonicalKey(v, { slot: [1, 0], rot: [1, 0] })).toBe(a);
    expect(canonicalKey(v, { slot: [0, 1], rot: [1, 1] })).not.toBe(a);
  });

  it('encodes and decodes archive configurations', () => {
    const s = { slot: [0, 2], rot: [3, 1] };
    expect(decodeState(p, encodeState(s))).toEqual(s);
    expect(decodeState(p, '0.0 0.1')).toBeNull();
    expect(decodeState(p, 'garbage')).toBeNull();
  });
});

describe('solver', () => {
  it('finds the exact minimum and a replayable path', () => {
    const p = mk({
      slots: ['0,0', '1,0', '2,0', '0,1', '1,1', '2,1'],
      islands: ['waterfall 0,0 3 F', 'desert 1,1 2', 'forest 2,1 1'],
      required: [{ kind: 'activate', type: 'desert' }],
    });
    const r = solve(p, initialState(p));
    expect(r.par).toBe(3);
    expect(simulate(p, replay(p, initialState(p), r.path)).solved).toBe(true);
  });
});

describe('scoring and streaks', () => {
  it('scores deterministically', () => {
    expect(computeScore({ solved: true, optionalMet: 1, moves: 5, par: 5, hints: 0 })).toMatchObject({ total: 1250, perfect: true });
    expect(computeScore({ solved: true, optionalMet: 0, moves: 8, par: 5, hints: 1 }).total).toBe(1000 - 120 - 150);
    expect(computeScore({ solved: true, optionalMet: 0, moves: 80, par: 5, hints: 9 }).total).toBe(100);
    expect(computeScore({ solved: false, optionalMet: 2, moves: 1, par: 5, hints: 0 }).total).toBe(0);
  });
  it('extends streaks only on consecutive days', () => {
    expect(nextStreak(null, 0, '2026-12-06')).toBe(1);
    expect(nextStreak('2026-12-05', 4, '2026-12-06')).toBe(5);
    expect(nextStreak('2026-12-06', 5, '2026-12-06')).toBe(5);
    expect(nextStreak('2026-12-03', 5, '2026-12-06')).toBe(1);
    expect(nextStreak('2026-12-31', 2, '2027-01-01')).toBe(3);
    expect(dayNumber('2026-12-02') - dayNumber('2026-12-01')).toBe(1);
  });
});
