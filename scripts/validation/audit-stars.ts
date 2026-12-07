/**
 * Audit: for every level, can 3 stars be earned within par, and does following the hints earn them?
 *   node --import tsx scripts/validation/audit-stars.ts
 * Prints one line per level with a problem and a summary; exits 1 if any level cannot be 3-starred
 * or the hint path falls short of the best result.
 */
import content from '../../src/shared/puzzles/content.json' with { type: 'json' };
import { applyMove, replay } from '../../src/shared/engine/moves';
import { initialState, simulate } from '../../src/shared/engine/sim';
import { hintMove, solve } from '../../src/shared/engine/solver';
import type { GeneratedPuzzle, Move } from '../../src/shared/engine/types';
import { starsFor } from '../../src/shared/progression';
import { BONUS_SLACK } from '../../src/shared/engine/score';

type L = GeneratedPuzzle & { id?: string; solution: Move[] };
const sets: [string, L[]][] = [
  ['campaign', (content as unknown as { campaign: L[] }).campaign],
  ['survival', (content as unknown as { survival: L[] }).survival],
  ['daily', (content as unknown as { daily: L[] }).daily],
];

let bad = 0;
let n = 0;
const only = process.env.SET;
for (const [name, list] of sets) {
  if (only && only !== name) continue;
  const ch = process.env.CH;
  for (const [k, l] of list.entries()) {
    if (ch && !(l.id ?? '').startsWith(`c${ch}-`)) continue;
    n++;
    const id = l.id ?? `${name}-${k + 1}`;
    const start = initialState(l);
    const stored = starsFor(l, simulate(l, replay(l, start, l.solution), l.solution.length, l.par), l.solution.length);
    // A stored solution earning 3 stars in par moves proves 3★ is reachable within par; search only otherwise.
    const storedEnd = simulate(l, replay(l, start, l.solution), l.solution.length, l.par);
    const storedPerfect = storedEnd.solved && l.optional.every((o, i) => o.kind === 'par' || storedEnd.objectives.optional[i]);
    const perfect = storedPerfect && l.solution.length === l.par ? { par: l.par, explored: 0, exhausted: false } : solve(l, start, { goal: 'perfect', maxNodes: 300_000 });
    // Follow the hints exactly as a player would (daily hints may spend a few moves over par on a bonus).
    const slack = name === 'daily' ? BONUS_SLACK : 0;
    let s = start;
    const path: Move[] = [];
    for (let i = 0; i < l.par + 6 && !simulate(l, s, path.length, l.par).solved; i++) {
      const m = hintMove(l, s, 120_000, path.length, slack);
      if (!m) break;
      s = applyMove(l, s, m, path.length);
      path.push(m);
    }
    const hinted = starsFor(l, simulate(l, s, path.length, l.par), path.length);
    const best = perfect.par >= 0 && perfect.par <= l.par ? 3 : 2;
    const endSim = simulate(l, s, path.length, l.par);
    const bonusAll = l.optional.every((o, i) => o.kind === 'par' || endSim.objectives.optional[i]);
    const problems: string[] = [];
    if (!endSim.solved) problems.push('hints do not finish the level');
    if (name === 'daily') {
      if (perfect.par >= 0 && perfect.par <= l.par + slack && !bonusAll) problems.push('hints miss a reachable bonus');
    } else if (perfect.par < 0) problems.push(`3★ not found (searched ${perfect.explored}${perfect.exhausted ? ', exhaustive' : ''})`);
    else if (perfect.par > l.par) problems.push(`3★ needs ${perfect.par} moves > par ${l.par}`);
    if (name !== 'daily' && hinted < best) problems.push(`hints give ${hinted}★ in ${path.length} moves`);
    if (name !== 'daily' && stored < best) problems.push(`stored solution ${stored}★`);
    if (problems.length) bad++;
    console.log(`${problems.length ? '✗' : '✓'} ${id.padEnd(12)} par ${String(l.par).padStart(2)} · 3★ in ${perfect.par} · hints ${hinted}★/${path.length}${problems.length ? ' · ' + problems.join(' · ') : ''}`);
  }
}
console.log(`\n${n} levels audited, ${bad} with problems`);
process.exitCode = bad ? 1 : 0;
