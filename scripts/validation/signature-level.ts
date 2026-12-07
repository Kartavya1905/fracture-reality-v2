/**
 * Signature challenge "The Divided Kingdom" (Butterfly Paradox), hand-designed and proved by the solver.
 *
 * Ember (infernal) has fire but no water: its vent scorches the only spot where water can arrive.
 * Frost (cryogenic) has a spring, frozen solid. One rift joins them.
 * Thermal Inversion conserves heat (`paradox: true`): cooling Ember saves its farm and sends the heat across the
 * fracture into Frost. There the spring thaws (2 water in the heat): the forest drinks 1 and passes 1 through the rift
 * to Ember's farm. But the heat also wakes Frost's vent, which burns whatever it faces.
 *
 * Every design claim is checked (the script exits non-zero if any fails) and the level is written to
 * src/shared/puzzles/signature.json with its exact par and witness:
 *  1. not solved at the start; solvable; exact par 4-7 (accessible);
 *  2. Thermal Inversion is required (no charge: unsolvable);
 *  3. the rift is required (no rift: unsolvable);
 *  4. the displaced heat is required (paradox off: unsolvable): Frost's spring must thaw;
 *  5. the displaced heat also costs moves: without Frost's vent par is lower (restoring Ember alone breaks Frost);
 *  6. cooling the wrong reality (Frost) is a dead end within par + 2;
 *  7. the water is limited: the thawed spring gives exactly what the forest and the farm drink together.
 * Usage: node --import tsx scripts/validation/signature-level.ts
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyMove, replay } from '../../src/shared/engine/moves';
import { initialState, simulate } from '../../src/shared/engine/sim';
import { solve } from '../../src/shared/engine/solver';
import type { PuzzleDef } from '../../src/shared/engine/types';

const level: PuzzleDef = {
  id: 'rs-1',
  title: 'The Divided Kingdom',
  story: 'One kingdom, fractured in two. Ember burns without water; Frost holds water it cannot use.',
  difficulty: 2,
  hazards: false,
  slots: [
    { id: 0, x: 0, z: 0, level: 0, r: 0 },
    { id: 1, x: 1, z: 0, level: 0, r: 0 },
    { id: 2, x: 0, z: 1, level: 0, r: 0 },
    { id: 3, x: 1, z: 1, level: 0, r: 0 },
    { id: 20, x: 0, z: 0, level: 0, r: 1 },
    { id: 21, x: 1, z: 0, level: 0, r: 1 },
    { id: 22, x: 0, z: 1, level: 0, r: 1 },
    { id: 23, x: 1, z: 1, level: 0, r: 1 },
  ],
  islands: [
    // Ember: a fixed vent facing the rift's landing spot (slot 0); the farm waits elsewhere.
    { id: 'ember-vent', type: 'volcano', slot: 1, rot: 0, fixed: true },
    { id: 'ember-farm', type: 'farmland', slot: 3, rot: 1 },
    // Frost: a fixed frozen spring pouring south, a forest out of line, and a dormant vent aimed at the spring's path.
    { id: 'frost-spring', type: 'waterfall', slot: 20, rot: 0, fixed: true },
    { id: 'frost-forest', type: 'forest', slot: 21, rot: 0 },
    { id: 'frost-vent', type: 'volcano', slot: 23, rot: 2 },
  ],
  required: [{ kind: 'harmony' }, { kind: 'noScorch' }],
  optional: [{ kind: 'par' }],
  realities: [{ law: 'infernal' }, { law: 'cryo' }],
  // Frost slot 22's south side opens onto Ember slot 0's north side.
  rifts: [{ a: 22, sa: 2, b: 0, sb: 0 }],
  powers: { thermal: 1 },
  paradox: true,
  chapter: 0,
  teach: 'Heat cannot be destroyed, only moved. Cool one world (T) and the heat lands in the other: its frozen springs thaw, but its vents wake.',
};

const NODES = 200_000;
const fail: string[] = [];
const claim = (ok: boolean, text: string) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${text}`);
  if (!ok) fail.push(text);
};
const start = initialState(level);
const proved = (p: PuzzleDef, from = start, made = 0) => solve(p, from, { maxNodes: NODES, made });

const s0 = simulate(level, start);
claim(!s0.solved, 'not solved at the start');
claim(!s0.islands['ember-farm']!.active, 'Ember starts dead (no water reaches it)');
const r = proved(level);
claim(r.par >= 4 && r.par <= 7 && r.exact, `solvable with an exact par of ${r.par} (4-7), ${r.explored} states`);
const noT = proved({ ...level, powers: {} });
claim(noT.par < 0 && noT.exhausted, 'Thermal Inversion is required');
const noRift = proved({ ...level, rifts: [] });
claim(noRift.par < 0 && noRift.exhausted, 'the rift is required');
const noParadox = proved({ ...level, paradox: false });
claim(noParadox.par < 0 && noParadox.exhausted, 'the displaced heat is required (Frost must thaw)');
// Without Frost's vent (the only thing the displaced heat can turn harmful) the same kingdom takes fewer moves.
const harmless = proved({ ...level, islands: level.islands.filter((i) => i.id !== 'frost-vent') });
claim(harmless.par >= 0 && harmless.par < r.par, `the heat's harm costs moves (without Frost's vent par would be ${harmless.par})`);
const wrong = proved(level, applyMove(level, start, { t: 'thermal', r: 1 }), 1);
claim(wrong.par < 0 || wrong.par + 1 > r.par + 2, `cooling Frost instead is a dead end (${wrong.par < 0 ? 'unsolvable' : `par ${wrong.par + 1}`})`);
const end = simulate(level, replay(level, start, r.path));
const spring = end.links.find((l) => l.from === 'frost-spring');
const toEmber = end.links.find((l) => l.kind === 'rift');
claim(spring?.amount === 2 && toEmber?.amount === 1, `the water is exactly enough: spring ${spring?.amount}, across the rift ${toEmber?.amount}`);
console.log('witness', JSON.stringify(r.path));

if (fail.length) {
  console.error(`${fail.length} claim(s) failed`);
  process.exit(1);
}
// Advertised secrets are exactly the ones the stored witness reaches.
const secrets = simulate(level, replay(level, start, r.path), r.path.length).secrets ?? [];
const out = { ...level, secrets, par: r.par, exact: true, solution: r.path, solutionCount: -1, stateCount: r.explored };
writeFileSync(join(process.cwd(), 'src', 'shared', 'puzzles', 'signature.json'), `${JSON.stringify(out, null, 1)}\n`);
console.log('wrote src/shared/puzzles/signature.json');
