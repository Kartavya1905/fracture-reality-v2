/**
 * repar.ts: re-solves every shipped level after a change to the move set (e.g. counter-clockwise
 * rotation) without regenerating the layouts.
 *
 *   node --import tsx scripts/validation/repar.ts
 *
 * Exact par (breadth-first search) replaces the stored par wherever the search completes; otherwise
 * the stored solution, which stays legal, is kept. Architect optima are recomputed. The daily cache
 * used by `REUSE=1 npm run content` is updated too, so later runs do not bring stale pars back.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { replay } from '../../src/shared/engine/moves';
import { initialState, simulate } from '../../src/shared/engine/sim';
import { optimize, solve } from '../../src/shared/engine/solver';
import type { Move, PuzzleDef } from '../../src/shared/engine/types';

type L = PuzzleDef & { par: number; exact?: boolean; solution: Move[]; solutionCount: number; stateCount: number; best?: number; bestExact?: boolean };
const FILE = join(import.meta.dirname, '..', '..', 'src', 'shared', 'puzzles', 'content.json');
const C = JSON.parse(readFileSync(FILE, 'utf8')) as { tutorial: L; campaign: L[]; daily: L[]; architect: L[]; survival: L[] };
const t0 = Date.now();
const log = (m: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`);
let changed = 0;

function repar(l: L, maxNodes: number, enumerate = false) {
  const start = initialState(l);
  const r = solve(l, start, { maxNodes, enumerate });
  const before = l.par;
  if (r.par > 0) {
    l.par = r.par;
    l.exact = true;
    l.solution = r.path;
    l.stateCount = r.explored;
    if (enumerate) l.solutionCount = r.exhausted ? r.solutions.size : -1;
  } else {
    l.exact = false;
    if (enumerate) l.solutionCount = -1;
  }
  if (!simulate(l, replay(l, start, l.solution), l.solution.length).solved || l.solution.length !== l.par) throw new Error(`${l.id}: solution check failed`);
  if (l.par !== before) changed++;
  return `${l.id} ${before}→${l.par}${l.exact ? '' : ' (known)'}`;
}

log(repar(C.tutorial, 10_000));
for (const l of C.campaign) log(repar(l, l.islands.length <= 8 ? 250_000 : 60_000));
for (const l of C.daily) log(repar(l, 400_000, true));
for (const l of C.survival) log(repar(l, 300_000));
for (const a of C.architect) {
  const o = optimize(a, initialState(a), 500_000);
  if (o.best !== a.best) changed++;
  log(`${a.id} best ${a.best}→${o.best}`);
  a.best = o.best;
  a.bestExact = o.exhausted;
  a.solution = o.path;
}
writeFileSync(FILE, JSON.stringify(C));
const DC = join(import.meta.dirname, '.daily-cache.json');
if (existsSync(DC)) {
  const byId = new Map(C.daily.map((d) => [d.id, d]));
  const cache = (JSON.parse(readFileSync(DC, 'utf8')) as L[]).map((d) => byId.get(d.id) ?? d);
  writeFileSync(DC, JSON.stringify(cache));
}
const CC = join(import.meta.dirname, '.campaign-cache.json');
if (existsSync(CC)) writeFileSync(CC, JSON.stringify(C.campaign));
log(`done: ${changed} values changed`);
