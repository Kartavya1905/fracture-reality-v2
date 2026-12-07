/**
 * fix-stars.ts: makes 3 stars reachable on every star-rated level (campaign, survival, tutorial) without
 * regenerating layouts.
 *
 *   node --import tsx scripts/validation/fix-stars.ts [--dry]
 *
 * Stars: 1 = restored, 2 = within par, 3 = within par with every bonus. Par used to be the fewest moves
 * to *restore* a world, so a level whose bonus needs a longer route could never give 3 stars. Here:
 * - par becomes the fewest moves to the 3-star world (restored + every bonus), with that path stored as
 *   the solution, when that search completes;
 * - a bonus that an exhaustive search proves impossible is removed, then par is recomputed.
 * Daily worlds are scored, not starred, and keep their par.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyMove, canonicalKey, replay } from '../../src/shared/engine/moves';
import { initialState, simulate } from '../../src/shared/engine/sim';
import { hintMove, solve } from '../../src/shared/engine/solver';
import type { Move, Objective, PuzzleDef } from '../../src/shared/engine/types';
import { starsFor } from '../../src/shared/progression';

type L = PuzzleDef & { id: string; par: number; exact?: boolean; solution: Move[]; stateCount: number };
const FILE = join(import.meta.dirname, '..', '..', 'src', 'shared', 'puzzles', 'content.json');
const C = JSON.parse(readFileSync(FILE, 'utf8')) as { tutorial: L; campaign: L[]; daily: L[]; architect: L[]; survival: L[] };
const dry = process.argv.includes('--dry');
const t0 = Date.now();
const log = (m: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`);
let changed = 0;
let unresolved = 0;
const show = (o: Objective) => o.kind + ('type' in o ? `:${o.type}` : '');

/**
 * Cuts loops out of a stored solution: when the route meets an equivalent board twice (identical islands
 * swapped, or a symmetric turn), the moves in between are wasted. Timed (survival) levels are left alone,
 * because there a wasted move can still matter for the crumbling schedule.
 */
function untangle(l: L, start: ReturnType<typeof initialState>): Move[] {
  if (l.events?.length) return l.solution;
  const keys = [canonicalKey(l, start)];
  let st = start;
  l.solution.forEach((m, i) => {
    st = applyMove(l, st, m, i);
    keys.push(canonicalKey(l, st));
  });
  const out: Move[] = [];
  for (let i = 0; i < l.solution.length; ) {
    const j = keys.lastIndexOf(keys[i]!);
    if (j > i) {
      i = j;
      continue;
    }
    out.push(l.solution[i]!);
    i++;
  }
  return out;
}

function fix(l: L, maxNodes: number) {
  const start = initialState(l);
  const short = untangle(l, start);
  if (short.length < l.solution.length) {
    const end = replay(l, start, short);
    if (starsFor(l, simulate(l, end, short.length, short.length), short.length) === 3) {
      changed++;
      const before = l.par;
      l.solution = short;
      l.par = short.length;
      return `${l.id} par ${before}→${l.par} · wasted moves cut from the stored solution`;
    }
  }
  // A stored solution that already earns 3 stars in par moves proves par is the 3-star minimum
  // (par ≤ fewest moves to 3 stars ≤ this solution's length = par), so no search is needed.
  const now = starsFor(l, simulate(l, replay(l, start, l.solution), l.solution.length, l.par), l.solution.length);
  if (now === 3 && l.solution.length === l.par) return `${l.id} par ${l.par} ok`;
  let p = solve(l, start, { goal: 'perfect', maxNodes });
  const notes: string[] = [];
  // Drop bonuses proven impossible, one at a time (each alone first, so a feasible one is never dropped).
  while (p.par < 0 && p.exhausted) {
    const bonus = l.optional.filter((o) => o.kind !== 'par');
    const dead = bonus.find((o) => solve({ ...l, optional: [o] }, start, { goal: 'perfect', maxNodes }).par < 0) ?? bonus[bonus.length - 1];
    if (!dead) break;
    l.optional = l.optional.filter((o) => o !== dead);
    notes.push(`bonus ${show(dead)} removed (impossible)`);
    p = solve(l, start, { goal: 'perfect', maxNodes });
  }
  if (p.par < 0) {
    unresolved++;
    return `${l.id}: 3★ not found within ${p.explored} states, left unchanged`;
  }
  if (p.par !== l.par) notes.push(`par ${l.par}→${p.par}`);
  if (p.par !== l.par || notes.length) {
    changed++;
    l.par = p.par;
    l.exact = true;
    l.solution = p.path;
    l.stateCount = p.explored;
  }
  const end = replay(l, start, l.solution);
  const stars = starsFor(l, simulate(l, end, l.solution.length, l.par), l.solution.length);
  if (stars !== 3 || l.solution.length !== l.par) throw new Error(`${l.id}: stored solution gives ${stars}★ in ${l.solution.length}`);
  return `${l.id} par ${l.par}${notes.length ? ' · ' + notes.join(' · ') : ''}`;
}

/**
 * Plays the level by following the hints. If that 3-star route is shorter than par, par was only an upper
 * bound (a known solution, not a completed search): the hint route becomes the stored solution and par.
 */
function tighten(l: L) {
  let st = initialState(l);
  const path: Move[] = [];
  while (path.length < l.par && !simulate(l, st, path.length, l.par).solved) {
    const m = hintMove(l, st, 120_000, path.length);
    if (!m) return null;
    st = applyMove(l, st, m, path.length);
    path.push(m);
  }
  if (path.length >= l.par || starsFor(l, simulate(l, st, path.length, path.length), path.length) !== 3) return null;
  const before = l.par;
  l.par = path.length;
  l.solution = path;
  changed++;
  return `${l.id} par ${before}→${l.par} · the hint route is shorter`;
}

log(fix(C.tutorial, 50_000));
for (const l of C.campaign) log(fix(l, 600_000));
for (const l of C.survival) log(fix(l, 600_000));
for (const l of [...C.campaign, ...C.survival]) {
  const t = tighten(l);
  if (t) log(t);
}
// Pars that are not proven minimal: a breadth-first search for the 3-star world, where it completes.
for (const l of [...C.campaign, ...C.survival].filter((x) => !x.exact)) {
  const p = solve(l, initialState(l), { goal: 'perfect', maxNodes: 300_000 });
  if (p.par < 0) continue;
  l.exact = true;
  l.stateCount = p.explored;
  if (p.par < l.par) {
    log(`${l.id} par ${l.par}→${p.par} · exact search`);
    l.par = p.par;
    l.solution = p.path;
    changed++;
  }
}
if (!dry) {
  writeFileSync(FILE, JSON.stringify(C));
  const CC = join(import.meta.dirname, '.campaign-cache.json');
  if (existsSync(CC)) writeFileSync(CC, JSON.stringify(C.campaign));
}
log(`done: ${changed} levels changed, ${unresolved} unresolved${dry ? ' (dry run, nothing written)' : ''}`);
process.exitCode = unresolved ? 1 : 0;
