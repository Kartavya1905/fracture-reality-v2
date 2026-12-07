import { applyMove, canonicalKey, validateMove } from './moves';
import { lastEvent, occupancy, simulate } from './sim';
import type { BoardState, Move, PuzzleDef } from './types';

export function legalMoves(puzzle: PuzzleDef, state: BoardState, made = 0): Move[] {
  const occ = occupancy(state);
  const out: Move[] = [];
  if (validateMove(puzzle, state, { t: 'wait' }, made) === null) out.push({ t: 'wait' });
  if (puzzle.budget !== undefined && made >= puzzle.budget) return out;
  const movable = (slot: number) => {
    const i = occ.get(slot);
    return i === undefined ? null : !puzzle.islands[i]?.fixed;
  };
  const ids = puzzle.slots.map((s) => s.id).sort((a, b) => a - b);
  for (const s of ids)
    if (movable(s)) {
      out.push({ t: 'rot', s });
      out.push({ t: 'rot', s, ccw: true });
    }
  if (puzzle.events?.length) return out.filter((m) => validateMove(puzzle, state, m, made) === null).concat(swaps(made));
  for (let x = 0; x < ids.length; x++) {
    for (let y = x + 1; y < ids.length; y++) {
      const a = ids[x]!;
      const b = ids[y]!;
      const ma = movable(a);
      const mb = movable(b);
      if (ma === false || mb === false) continue;
      if (ma === null && mb === null) continue;
      if (ma) out.push({ t: 'swap', a, b });
      else out.push({ t: 'swap', a: b, b: a });
    }
  }
  return out;

  function swaps(m: number): Move[] {
    const res: Move[] = [];
    for (let x = 0; x < ids.length; x++)
      for (let y = x + 1; y < ids.length; y++)
        for (const mv of [{ t: 'swap', a: ids[x]!, b: ids[y]! } as Move, { t: 'swap', a: ids[y]!, b: ids[x]! } as Move])
          if (validateMove(puzzle, state, mv, m) === null) {
            res.push(mv);
            break;
          }
    return res;
  }
}

export type SolveResult = {
  /** Fewest moves to a solved state, or -1 if none found within the limits. */
  par: number;
  path: Move[];
  /** True when the search proved par minimal (breadth-first reached it). */
  exact: boolean;
  explored: number;
  exhausted: boolean;
  solutions: Set<string>;
};

/**
 * Breadth-first search over canonical configurations. Stops at the first solved layer unless
 * `enumerate` is set, in which case it walks the whole reachable space (bounded by maxNodes)
 * and collects every distinct solved configuration.
 */
export function solve(
  puzzle: PuzzleDef,
  start: BoardState,
  opts: { maxNodes?: number; enumerate?: boolean; made?: number } = {}
): SolveResult {
  const maxNodes = opts.maxNodes ?? 250_000;
  const seen = new Map<string, { prev: string | null; move: Move | null }>();
  const startKey = (puzzle.events?.length ? `${Math.min(opts.made ?? 0, lastEvent(puzzle))}#` : '') + canonicalKey(puzzle, start);
  seen.set(startKey, { prev: null, move: null });
  let frontier: { key: string; state: BoardState }[] = [{ key: startKey, state: start }];
  let depth = 0;
  let par = -1;
  let goalKey: string | null = null;
  const solutions = new Set<string>();

  const base = opts.made ?? 0;
  const timed = !!puzzle.events?.length;
  const end = lastEvent(puzzle);
  // Time only matters until the last crumbling event.
  const keyOf = (s: BoardState, d: number) => (timed ? `${Math.min(d, end)}#` : '') + canonicalKey(puzzle, s);
  const isSolved = (s: BoardState, d = 0) => simulate(puzzle, s, d).solved;
  if (isSolved(start, base)) {
    par = 0;
    goalKey = startKey;
    solutions.add(startKey);
    if (!opts.enumerate) return { par, path: [], exact: true, explored: 1, exhausted: false, solutions };
  }

  let exhausted = true;
  while (frontier.length) {
    const next: { key: string; state: BoardState }[] = [];
    depth++;
    for (const { key, state } of frontier) {
      for (const m of legalMoves(puzzle, state, base + depth - 1)) {
        const ns = applyMove(puzzle, state, m, base + depth - 1);
        const nk = keyOf(ns, base + depth);
        if (seen.has(nk)) continue;
        seen.set(nk, { prev: key, move: m });
        if (isSolved(ns, base + depth)) {
          solutions.add(nk);
          if (par < 0) {
            par = depth;
            goalKey = nk;
            if (!opts.enumerate) {
              return { par, path: pathTo(seen, nk), exact: true, explored: seen.size, exhausted: false, solutions };
            }
          }
        }
        next.push({ key: nk, state: ns });
        if (seen.size >= maxNodes) {
          exhausted = false;
          break;
        }
      }
      if (seen.size >= maxNodes) break;
    }
    if (seen.size >= maxNodes) {
      exhausted = false;
      break;
    }
    frontier = next;
  }
  return {
    par,
    path: goalKey ? pathTo(seen, goalKey) : [],
    exact: par >= 0,
    explored: seen.size,
    exhausted,
    solutions,
  };
}

function pathTo(seen: Map<string, { prev: string | null; move: Move | null }>, key: string): Move[] {
  const path: Move[] = [];
  let k: string | null = key;
  while (k) {
    const e = seen.get(k);
    if (!e || !e.move) break;
    path.push(e.move);
    k = e.prev;
  }
  return path.reverse();
}

/** Next move along a shortest path from `state`, for hints. */
export function hintMove(puzzle: PuzzleDef, state: BoardState, maxNodes = 120_000, made = 0): Move | null {
  const r = solve(puzzle, state, { maxNodes, made });
  return r.path[0] ?? null;
}

export type OptimizeResult = { best: number; path: Move[]; explored: number; exhausted: boolean };

/**
 * Architect: highest prosperity reachable within the move budget among states meeting the
 * required objectives (breadth-first, so each state is reached at its fewest moves).
 */
export function optimize(puzzle: PuzzleDef, start: BoardState, maxNodes = 400_000): OptimizeResult {
  const budget = puzzle.budget ?? 0;
  const seen = new Map<string, { prev: string | null; move: Move | null }>();
  const k0 = canonicalKey(puzzle, start);
  seen.set(k0, { prev: null, move: null });
  const score = (s: BoardState, d: number) => {
    const r = simulate(puzzle, s, d);
    return r.solved ? r.prosperity : -1;
  };
  let best = score(start, 0);
  let bestKey = k0;
  let frontier: { key: string; state: BoardState }[] = [{ key: k0, state: start }];
  let exhausted = true;
  for (let d = 1; d <= budget && frontier.length; d++) {
    const next: { key: string; state: BoardState }[] = [];
    for (const { key, state } of frontier) {
      for (const m of legalMoves(puzzle, state, d - 1)) {
        const ns = applyMove(puzzle, state, m, d - 1);
        const nk = canonicalKey(puzzle, ns);
        if (seen.has(nk)) continue;
        seen.set(nk, { prev: key, move: m });
        const v = score(ns, d);
        if (v > best) {
          best = v;
          bestKey = nk;
        }
        next.push({ key: nk, state: ns });
        if (seen.size >= maxNodes) break;
      }
      if (seen.size >= maxNodes) break;
    }
    if (seen.size >= maxNodes) {
      exhausted = false;
      break;
    }
    frontier = next;
  }
  return { best, path: pathTo(seen, bestKey), explored: seen.size, exhausted };
}
