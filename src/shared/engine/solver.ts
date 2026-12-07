import { applyMove, canonicalKey, replay, timeOf, validateMove } from './moves';
import { chargesLeft, realityCount, realityOf } from './realities';
import { initialState, lastEvent, occupancy, simulate } from './sim';
import type { BoardState, Move, Power, PuzzleDef, SimResult } from './types';

/**
 * What a search aims for. `solved`: every required objective (1 star, and par is the fewest moves to it).
 * `perfect`: solved with every bonus objective too, the 3-star world (par itself is judged by move count).
 */
export type Goal = 'solved' | 'perfect';
export const meetsGoal = (puzzle: PuzzleDef, sim: SimResult, goal: Goal) =>
  sim.solved && (goal === 'solved' || puzzle.optional.every((o, i) => o.kind === 'par' || sim.objectives.optional[i]));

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
  const reality = new Map(puzzle.slots.map((s) => [s.id, realityOf(s)]));
  for (const s of ids)
    if (movable(s)) {
      out.push({ t: 'rot', s });
      out.push({ t: 'rot', s, ccw: true });
    }
  // Reality powers, only while charges remain.
  const charge = (p: Power) => chargesLeft(puzzle, state, p) > 0;
  const R = realityCount(puzzle);
  for (let r = 0; r < R; r++) {
    if (charge('gravity')) out.push({ t: 'gravity', r });
    if (charge('thermal')) out.push({ t: 'thermal', r });
  }
  if (charge('rewind')) out.push({ t: 'rewind' });
  if (charge('link'))
    for (const a of ids) {
      const i = occ.get(a);
      if (i === undefined || puzzle.islands[i]!.type !== 'crystal') continue;
      for (const b of ids) if (b !== a && occ.has(b) && state.ql?.[i] !== occ.get(b)) out.push({ t: 'link', a, b });
    }
  const pairs: Move[] = [];
  for (let x = 0; x < ids.length; x++) {
    for (let y = x + 1; y < ids.length; y++) {
      const a = ids[x]!;
      const b = ids[y]!;
      const ma = movable(a);
      const mb = movable(b);
      if (ma === false || mb === false) continue;
      if (ma === null && mb === null) continue;
      const cross = reality.get(a) !== reality.get(b);
      if (cross && !charge('phase')) continue;
      const t = cross ? 'phase' : 'swap';
      if (ma) pairs.push({ t, a, b });
      else pairs.push({ t, a: b, b: a });
    }
  }
  // Timed, entangled and multi-reality puzzles have extra rules: keep only legal moves.
  const strict = !!(puzzle.events?.length || puzzle.entangled?.length || R > 1);
  if (puzzle.events?.length) return out.filter((m) => validateMove(puzzle, state, m, made) === null).concat(swaps(made));
  return strict ? out.concat(pairs).filter((m) => validateMove(puzzle, state, m, made) === null) : out.concat(pairs);

  function swaps(m: number): Move[] {
    const res: Move[] = [];
    for (let x = 0; x < ids.length; x++)
      for (let y = x + 1; y < ids.length; y++)
        for (const t of ['swap', 'phase'] as const)
          for (const mv of [{ t, a: ids[x]!, b: ids[y]! } as Move, { t, a: ids[y]!, b: ids[x]! } as Move])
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
  opts: { maxNodes?: number; enumerate?: boolean; made?: number; goal?: Goal; accept?: (s: BoardState, made: number) => boolean } = {}
): SolveResult {
  const maxNodes = opts.maxNodes ?? 250_000;
  const seen = new Map<string, { prev: string | null; move: Move | null }>();
  const startKey = (puzzle.events?.length ? `${Math.min(timeOf(start, opts.made ?? 0), lastEvent(puzzle))}#` : '') + canonicalKey(puzzle, start);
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
  const keyOf = (s: BoardState, d: number) => (timed ? `${Math.min(timeOf(s, d), end)}#` : '') + canonicalKey(puzzle, s);
  const goal = opts.goal ?? 'solved';
  const isSolved = (s: BoardState, d = 0) => !!opts.accept?.(s, d) || meetsGoal(puzzle, simulate(puzzle, s, d), goal);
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

/** The level's verified solution as a route: board layouts along it, keyed for lookup. */
type Guide = { moves: Move[]; at: Map<string, number>; perfect: boolean };
const guides = new WeakMap<object, Guide | null>();
function guideOf(puzzle: PuzzleDef & { solution?: Move[] }): Guide | null {
  if (guides.has(puzzle)) return guides.get(puzzle)!;
  let g: Guide | null = null;
  const moves = puzzle.solution;
  if (moves?.length) {
    try {
      let st = initialState(puzzle);
      const at = new Map<string, number>([[canonicalKey(puzzle, st), 0]]);
      moves.forEach((m, i) => {
        st = applyMove(puzzle, st, m, i);
        at.set(canonicalKey(puzzle, st), i + 1); // a board met twice continues from its later visit
      });
      const end = simulate(puzzle, replay(puzzle, initialState(puzzle), moves), moves.length);
      if (end.solved) g = { moves, at, perfect: meetsGoal(puzzle, end, 'perfect') };
    } catch {
      g = null;
    }
  }
  guides.set(puzzle, g);
  return g;
}

/**
 * Next move for a hint. Hints aim for 3 stars: a world that is restored *and* meets every bonus objective,
 * within par (plus `slack` moves, for daily scoring where a bonus outweighs a few moves over par).
 *
 * Every shipped level carries a verified solution, so the hint first follows that route: instantly when the
 * board is on it, otherwise by searching for the nearest way onto it (or straight to a goal). That keeps
 * hints working on large levels where a search from scratch would run out of budget. Only when the bonus
 * world is out of reach does the hint settle for the shortest path to a restored world.
 */
export function hintMove(puzzle: PuzzleDef & { par?: number; solution?: Move[] }, state: BoardState, maxNodes = 120_000, made = 0, slack = 0): Move | null {
  const limit = puzzle.par === undefined ? Infinity : puzzle.par + slack;
  const timed = !!puzzle.events?.length;
  const g = guideOf(puzzle);
  // Index of a board on the route; timed levels must also be at the same moment of the crumbling schedule.
  const onRoute = (s: BoardState, d: number) => {
    const j = g?.at.get(canonicalKey(puzzle, s));
    return j === undefined || j >= g!.moves.length || (timed && j !== d) ? -1 : j;
  };
  const bonus = puzzle.optional.some((o) => o.kind !== 'par');
  const here = onRoute(state, made);
  if (g && here >= 0 && (g.perfect || !bonus) && made + g.moves.length - here <= limit) return g.moves[here]!;

  const reach = (goal: Goal, viaRoute: boolean) => {
    const r = solve(puzzle, state, { maxNodes, made, goal, ...(viaRoute ? { accept: (s: BoardState, d: number) => onRoute(s, d) >= 0 } : {}) });
    if (r.par < 0) return null;
    if (r.par === 0) return here >= 0 ? { move: g!.moves[here]!, total: made + g!.moves.length - here } : null;
    const end = replay(puzzle, state, r.path);
    const j = viaRoute ? onRoute(end, made + r.par) : -1;
    return { move: r.path[0]!, total: made + r.par + (j >= 0 ? g!.moves.length - j : 0) };
  };
  if (bonus) {
    const p = reach('perfect', !!g?.perfect);
    if (p && p.total <= limit) return p.move;
  }
  const r = reach('solved', !!g);
  return r?.move ?? null;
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
