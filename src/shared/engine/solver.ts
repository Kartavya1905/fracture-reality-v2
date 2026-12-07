import { applyMove, canonicalKey } from './moves';
import { occupancy, simulate } from './sim';
import type { BoardState, Move, PuzzleDef } from './types';

export function legalMoves(puzzle: PuzzleDef, state: BoardState): Move[] {
  const occ = occupancy(state);
  const out: Move[] = [];
  const movable = (slot: number) => {
    const i = occ.get(slot);
    return i === undefined ? null : !puzzle.islands[i]?.fixed;
  };
  const ids = puzzle.slots.map((s) => s.id).sort((a, b) => a - b);
  for (const s of ids) if (movable(s)) out.push({ t: 'rot', s });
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
  opts: { maxNodes?: number; enumerate?: boolean } = {}
): SolveResult {
  const maxNodes = opts.maxNodes ?? 250_000;
  const seen = new Map<string, { prev: string | null; move: Move | null }>();
  const startKey = canonicalKey(puzzle, start);
  seen.set(startKey, { prev: null, move: null });
  let frontier: { key: string; state: BoardState }[] = [{ key: startKey, state: start }];
  let depth = 0;
  let par = -1;
  let goalKey: string | null = null;
  const solutions = new Set<string>();

  const isSolved = (s: BoardState) => simulate(puzzle, s).solved;
  if (isSolved(start)) {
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
      for (const m of legalMoves(puzzle, state)) {
        const ns = applyMove(puzzle, state, m);
        const nk = canonicalKey(puzzle, ns);
        if (seen.has(nk)) continue;
        seen.set(nk, { prev: key, move: m });
        if (isSolved(ns)) {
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
export function hintMove(puzzle: PuzzleDef, state: BoardState, maxNodes = 120_000): Move | null {
  const r = solve(puzzle, state, { maxNodes });
  return r.path[0] ?? null;
}
