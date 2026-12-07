/**
 * builder.ts: free-placement boards for My World, Sandbox and the community editor.
 * A board is a list of pieces on fixed slots; it is turned into an ordinary PuzzleDef (no goals) so
 * the same engine simulates it and the same Controller handles swaps and rotations.
 */
import { ISLAND_TYPES } from '../../shared/engine/islands';
import { replay } from '../../shared/engine/moves';
import { initialState, simulate } from '../../shared/engine/sim';
import { solve } from '../../shared/engine/solver';
import type { BoardState, Env, GeneratedPuzzle, IslandType, Move, Objective, Slot } from '../../shared/engine/types';
import { validateCommunityPuzzle, type CommunityResult } from '../../shared/community';
import { WORLD_SLOTS, type Variant, type WorldPiece } from '../../shared/progression';

export type BoardKind = 'world' | 'sandbox' | 'editor';

/**
 * Sandbox and editor: 6x5 ground and a raised 4-slot terrace along the back (34 slots, under the
 * community limit of 40). The terrace sits behind the ground rather than over it, so every slot
 * stays visible and tappable, and water can cascade down from it.
 */
export const OPEN_SLOTS: Slot[] = (() => {
  const s: Slot[] = [];
  for (let z = 1; z < 6; z++) for (let x = 0; x < 6; x++) s.push({ id: s.length, x, z, level: 0 });
  for (let x = 1; x < 5; x++) s.push({ id: s.length, x, z: 0, level: 1 });
  return s;
})();

export const BOARD_MAX: Record<BoardKind, number> = { world: 30, sandbox: 24, editor: 18 };

export class Board {
  pieces: WorldPiece[];
  readonly slots: Slot[];
  env: Env = 'calm';
  hazards = false;

  constructor(
    readonly kind: BoardKind,
    pieces: WorldPiece[] = []
  ) {
    this.slots = kind === 'world' ? WORLD_SLOTS : OPEN_SLOTS;
    this.pieces = pieces.filter((p) => p.slot >= 0 && p.slot < this.slots.length).map((p) => ({ ...p }));
  }

  /** The board as a goal-less puzzle (ids are stable per piece order). */
  puzzle(): GeneratedPuzzle {
    const counts: Record<string, number> = {};
    return {
      id: `board-${this.kind}`,
      title: this.kind === 'world' ? 'My World' : this.kind === 'sandbox' ? 'Sandbox' : 'Puzzle editor',
      story: '',
      difficulty: 1,
      hazards: this.hazards,
      slots: this.slots,
      islands: this.pieces.map((p) => ({ id: `${p.type}${(counts[p.type] = (counts[p.type] ?? 0) + 1)}`, type: p.type, slot: p.slot, rot: p.rot })),
      required: [],
      optional: [],
      par: 0,
      solutionCount: -1,
      stateCount: 0,
      ...(this.env !== 'calm' ? { env: this.env } : {}),
    };
  }

  /** Copies a played state back into the pieces (after swaps and rotations). */
  absorb(state: BoardState) {
    this.pieces.forEach((p, i) => {
      p.slot = state.slot[i]!;
      p.rot = state.rot[i]!;
    });
  }

  freeSlot(prefer: number | null): number | null {
    const used = new Set(this.pieces.map((p) => p.slot));
    if (prefer !== null && !used.has(prefer)) return prefer;
    // Ground first, then terrace.
    const s = this.slots.filter((x) => !used.has(x.id)).sort((a, b) => a.level - b.level || a.z - b.z || a.x - b.x)[0];
    return s ? s.id : null;
  }

  add(type: IslandType, prefer: number | null, variant: Variant = 'classic'): number | null {
    if (this.pieces.length >= BOARD_MAX[this.kind]) return null;
    const slot = this.freeSlot(prefer);
    if (slot === null) return null;
    this.pieces.push({ type, slot, rot: 0, variant });
    return slot;
  }

  remove(slot: number): WorldPiece | null {
    const i = this.pieces.findIndex((p) => p.slot === slot);
    if (i < 0) return null;
    return this.pieces.splice(i, 1)[0]!;
  }

  pieceAt(slot: number): WorldPiece | undefined {
    return this.pieces.find((p) => p.slot === slot);
  }

  prosperity(): number {
    return simulate(this.puzzle(), initialState(this.puzzle())).prosperity;
  }
}

/** Remaining tray counts: unlocked fragments minus those already placed. */
export function trayCounts(unlocked: readonly string[], placed: readonly WorldPiece[]): Map<IslandType, number> {
  const m = new Map<IslandType, number>();
  for (const t of unlocked) if (ISLAND_TYPES.includes(t as IslandType)) m.set(t as IslandType, (m.get(t as IslandType) ?? 0) + 1);
  for (const p of placed) m.set(p.type, (m.get(p.type) ?? 0) - 1);
  return m;
}

/** Goals a creator can choose, read from the solved world they built. */
export function suggestGoals(p: GeneratedPuzzle): { o: Objective; label: string }[] {
  const sim = simulate(p, initialState(p));
  const out: { o: Objective; label: string }[] = [];
  const types = [...new Set(p.islands.map((i) => i.type))].filter((t) => t !== 'waterfall' && t !== 'volcano');
  for (const t of types) if (p.islands.filter((i) => i.type === t).every((i) => sim.islands[i.id]!.active)) out.push({ o: { kind: 'activate', type: t }, label: t });
  if (Object.values(sim.islands).every((s) => s.active)) out.push({ o: { kind: 'harmony' }, label: 'harmony' });
  if (p.islands.some((i) => i.type === 'volcano') && (p.hazards || p.env === 'heatwave') && !Object.values(sim.islands).some((s) => s.scorched))
    out.push({ o: { kind: 'noScorch' }, label: 'noScorch' });
  const villages = p.islands.filter((i) => i.type === 'village');
  if (villages.length && villages.every((i) => sim.islands[i.id]!.thriving)) out.push({ o: { kind: 'thrive' }, label: 'thrive' });
  return out;
}

/**
 * Turns a solved board into a puzzle: anchors the sources, scrambles with moves whose inverse is a
 * known solution, then looks for the shortest solution by breadth-first search. The result is run
 * through the same validator the server uses.
 */
export function scrambleBoard(
  board: Board,
  meta: { title: string; story: string; required: Objective[]; optional: Objective[] },
  steps: number,
  seed: number
): CommunityResult & { exact?: boolean } {
  const solvedPuzzle = board.puzzle();
  const solved = initialState(solvedPuzzle);
  let a = seed >>> 0 || 1;
  const rand = () => {
    a ^= a << 13;
    a ^= a >>> 17;
    a ^= a << 5;
    return (a >>> 0) / 4294967296;
  };
  const fixed = board.pieces.map((p) => p.type === 'waterfall' || p.type === 'volcano');
  const movable = board.pieces.map((_, i) => i).filter((i) => !fixed[i]);
  if (!movable.length) return { ok: false, error: 'Add at least one island that can move.' };
  for (let attempt = 0; attempt < 30; attempt++) {
    const s: BoardState = { slot: [...solved.slot], rot: [...solved.rot] };
    const inverse: Move[] = [];
    for (let k = 0; k < steps; k++) {
      const i = movable[Math.floor(rand() * movable.length)]!;
      const from = s.slot[i]!;
      if (rand() < 0.45) {
        s.rot[i] = (s.rot[i]! + 3) % 4;
        inverse.push({ t: 'rot', s: from });
      } else {
        const cands = board.slots.map((x) => x.id).filter((id) => id !== from && !fixed[s.slot.indexOf(id)]);
        const to = cands[Math.floor(rand() * cands.length)]!;
        const j = s.slot.indexOf(to);
        s.slot[i] = to;
        if (j >= 0) s.slot[j] = from;
        inverse.push({ t: 'swap', a: to, b: from });
      }
    }
    const raw = {
      title: meta.title,
      story: meta.story,
      slots: board.slots,
      islands: board.pieces.map((p, i) => ({ type: p.type, slot: s.slot[i], rot: s.rot[i], fixed: fixed[i] })),
      required: meta.required,
      optional: meta.optional,
      env: board.env,
      hazards: board.hazards,
    };
    const known = inverse.reverse();
    const pre = validateCommunityPuzzle(raw, known);
    if (!pre.ok) {
      if (/already restored/.test(pre.error)) continue;
      return pre;
    }
    const bfs = solve(pre.puzzle, initialState(pre.puzzle), { maxNodes: 120_000 });
    const best = bfs.par > 0 && bfs.par <= known.length ? bfs.path : known;
    const res = validateCommunityPuzzle(raw, best);
    if (res.ok) return { ...res, exact: bfs.par > 0 };
    return res;
  }
  return { ok: false, error: 'Scrambling kept leaving the goals met. Pick stricter goals or add islands.' };
}

/** Replays a solution to confirm it is still valid (used before publishing a tested puzzle). */
export function stillSolves(p: GeneratedPuzzle, moves: Move[]): boolean {
  try {
    return simulate(p, replay(p, initialState(p), moves), moves.length).solved;
  } catch {
    return false;
  }
}
