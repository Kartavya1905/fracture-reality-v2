import { portSignature } from './islands';
import { crumbledSlots, lastEvent, occupancy } from './sim';
import type { BoardState, Move, PuzzleDef } from './types';

export const MAX_MOVES = 200;

export function cloneState(s: BoardState): BoardState {
  return { slot: [...s.slot], rot: [...s.rot] };
}

export type MoveError = 'bad-slot' | 'empty' | 'fixed' | 'same' | 'malformed' | 'crumbled' | 'budget' | 'no-wait';

/** `made` = moves already played (survival events and architect budgets depend on it). */
export function validateMove(puzzle: PuzzleDef, state: BoardState, m: Move, made = 0): MoveError | null {
  if (puzzle.budget !== undefined && made >= puzzle.budget) return 'budget';
  if (m.t === 'wait') return puzzle.events?.length && made < lastEvent(puzzle) ? null : 'no-wait';
  const gone = crumbledSlots(puzzle, made);
  const has = (id: number) => puzzle.slots.some((s) => s.id === id) && !gone.has(id);
  const occ = occupancy(state);
  if (m.t === 'rot') {
    if (!Number.isInteger(m.s) || !has(m.s)) return 'bad-slot';
    const i = occ.get(m.s);
    if (i === undefined) return 'empty';
    if (puzzle.islands[i]?.fixed) return 'fixed';
    return null;
  }
  if (m.t === 'swap') {
    if (!Number.isInteger(m.a) || !Number.isInteger(m.b) || !has(m.a) || !has(m.b)) return 'bad-slot';
    if (m.a === m.b) return 'same';
    const ia = occ.get(m.a);
    const ib = occ.get(m.b);
    if (ia === undefined) return 'empty';
    if (puzzle.islands[ia]?.fixed) return 'fixed';
    if (ib !== undefined && puzzle.islands[ib]?.fixed) return 'fixed';
    return null;
  }
  return 'malformed';
}

/** Returns a new state, or throws on an illegal move. Crumbling events for move `made + 1` apply afterwards. */
export function applyMove(puzzle: PuzzleDef, state: BoardState, m: Move, made = 0): BoardState {
  const err = validateMove(puzzle, state, m, made);
  if (err) throw new Error(`illegal move: ${err}`);
  const next = cloneState(state);
  const occ = occupancy(state);
  if (m.t === 'wait') {
    // time passes
  } else if (m.t === 'rot') {
    const i = occ.get(m.s)!;
    next.rot[i] = ((next.rot[i] ?? 0) + (m.ccw ? 3 : 1)) % 4;
  } else {
    const ia = occ.get(m.a)!;
    const ib = occ.get(m.b);
    next.slot[ia] = m.b;
    if (ib !== undefined) next.slot[ib] = m.a;
  }
  for (const e of puzzle.events ?? []) {
    if (e.move !== made + 1) continue;
    const i = next.slot.indexOf(e.slot);
    if (i >= 0) next.slot[i] = -1; // the island falls into the void
  }
  return next;
}

export function replay(puzzle: PuzzleDef, start: BoardState, moves: readonly Move[]): BoardState {
  if (moves.length > MAX_MOVES) throw new Error('too many moves');
  return moves.reduce((s, m, k) => applyMove(puzzle, s, m, k), start);
}

/** Parses untrusted JSON into moves, or null when malformed. */
export function parseMoves(input: unknown): Move[] | null {
  if (!Array.isArray(input) || input.length > MAX_MOVES) return null;
  const out: Move[] = [];
  for (const raw of input) {
    if (typeof raw !== 'object' || raw === null) return null;
    const r = raw as Record<string, unknown>;
    if (r.t === 'wait') out.push({ t: 'wait' });
    else if (r.t === 'rot' && typeof r.s === 'number') out.push(r.ccw === true ? { t: 'rot', s: r.s, ccw: true } : { t: 'rot', s: r.s });
    else if (r.t === 'swap' && typeof r.a === 'number' && typeof r.b === 'number') out.push({ t: 'swap', a: r.a, b: r.b });
    else return null;
  }
  return out;
}

/**
 * Canonical key of a configuration. Identical island types are interchangeable and rotations that give
 * the same port layout (e.g. a volcano turned 180 degrees) are equivalent.
 */
export function canonicalKey(puzzle: PuzzleDef, state: BoardState): string {
  const parts: string[] = [];
  puzzle.islands.forEach((isl, i) => {
    const slot = state.slot[i] ?? -1;
    parts.push(slot < 0 ? `x:${isl.type}` : `${slot}:${isl.type}:${portSignature(isl.type, state.rot[i] ?? 0)}`);
  });
  return parts.sort().join('|');
}

/** Short stable hash (FNV-1a 32-bit, base36) for display and Redis fields. */
export function shortHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36).padStart(7, '0');
}

/** Compact config encoding stored in the archive: "slot.rot" per island in puzzle order. */
export function encodeState(state: BoardState): string {
  return state.slot.map((s, i) => `${s}.${state.rot[i]}`).join(' ');
}

export function decodeState(puzzle: PuzzleDef, code: string): BoardState | null {
  const parts = code.trim().split(/\s+/);
  if (parts.length !== puzzle.islands.length) return null;
  const slot: number[] = [];
  const rot: number[] = [];
  for (const p of parts) {
    const [a, b] = p.split('.').map(Number);
    if (!Number.isInteger(a) || !Number.isInteger(b) || (a !== -1 && !puzzle.slots.some((s) => s.id === a))) return null;
    slot.push(a!);
    rot.push(((b! % 4) + 4) % 4);
  }
  const placed = slot.filter((x) => x >= 0);
  if (new Set(placed).size !== placed.length) return null;
  return { slot, rot };
}
