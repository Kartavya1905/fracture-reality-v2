/**
 * Builds src/shared/puzzles/generated.json from the handcrafted templates.
 * For each template: verify the solved layout, scramble it with a seeded random walk,
 * compute the exact par by breadth-first search, and enumerate every distinct solution.
 * Run: npm run puzzles
 */
import { writeFileSync } from 'node:fs';
import { applyMove } from '../../src/shared/engine/moves';
import { initialState, simulate } from '../../src/shared/engine/sim';
import { legalMoves, solve } from '../../src/shared/engine/solver';
import type { GeneratedPuzzle, PuzzleDef } from '../../src/shared/engine/types';
import { TEMPLATES, TUTORIAL, buildPuzzle } from '../../src/shared/puzzles/templates';

const PAR_RANGE: Record<number, [number, number]> = { 1: [2, 3], 2: [3, 5], 3: [4, 7], 4: [5, 8] };

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function checkSolvedLayout(p: PuzzleDef): string[] {
  const r = simulate(p, initialState(p), 0, 0);
  const errs: string[] = [];
  r.objectives.required.forEach((ok, i) => !ok && errs.push(`required ${JSON.stringify(p.required[i])} not met`));
  r.objectives.optional.forEach((ok, i) => !ok && errs.push(`optional ${JSON.stringify(p.optional[i])} not met`));
  return errs;
}

function generate(p: PuzzleDef, seed: number): GeneratedPuzzle {
  const [lo, hi] = PAR_RANGE[p.difficulty]!;
  const solved = initialState(p);
  for (let attempt = 0; attempt < 400; attempt++) {
    const rand = rng(seed * 7919 + attempt);
    let s = solved;
    const steps = 10 + Math.floor(rand() * 14);
    for (let k = 0; k < steps; k++) {
      const ms = legalMoves(p, s);
      s = applyMove(p, s, ms[Math.floor(rand() * ms.length)]!);
    }
    if (simulate(p, s).solved) continue;
    const r = solve(p, s, { maxNodes: 400_000 });
    if (r.par < lo || r.par > hi) continue;
    const full = solve(p, s, { enumerate: true, maxNodes: 2_000_000 });
    const islands = p.islands.map((isl, i) => ({ ...isl, slot: s.slot[i]!, rot: s.rot[i]! }));
    return {
      ...p,
      islands,
      par: r.par,
      solutionCount: full.exhausted ? full.solutions.size : -1,
      stateCount: full.explored,
    };
  }
  throw new Error(`${p.id}: no scramble with par in [${lo}, ${hi}]`);
}

const out: GeneratedPuzzle[] = [];
let failed = false;
for (const [i, t] of TEMPLATES.entries()) {
  const p = buildPuzzle(t);
  const errs = checkSolvedLayout(p);
  if (errs.length) {
    failed = true;
    console.error(`✗ ${t.id}: ${errs.join('; ')}`);
    continue;
  }
  try {
    const g = generate(p, i + 1);
    out.push(g);
    console.log(
      `✓ ${g.id.padEnd(14)} d${g.difficulty} par ${g.par}  solutions ${g.solutionCount}  states ${g.stateCount}`
    );
  } catch (e) {
    failed = true;
    console.error(`✗ ${t.id}: ${(e as Error).message}`);
  }
}

const tut = buildPuzzle(TUTORIAL);
const tutErr = checkSolvedLayout(tut);
if (tutErr.length) {
  failed = true;
  console.error(`✗ tutorial: ${tutErr.join('; ')}`);
}
const tutStart = { ...tut, islands: tut.islands.map((x) => (x.type === 'forest' ? { ...x, rot: 3 } : x)) };
const tutSolve = solve(tutStart, initialState(tutStart), { enumerate: true });
const tutorial: GeneratedPuzzle = { ...tutStart, par: tutSolve.par, solutionCount: tutSolve.solutions.size, stateCount: tutSolve.explored };

if (failed) process.exit(1);
writeFileSync(
  new URL('../../src/shared/puzzles/generated.json', import.meta.url),
  JSON.stringify({ tutorial, puzzles: out }, null, 1) + '\n'
);
console.log(`wrote ${out.length} puzzles + tutorial (par ${tutorial.par})`);
