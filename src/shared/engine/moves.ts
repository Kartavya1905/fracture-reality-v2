import { portSignature } from './islands';
import { chargesLeft, realityCount, realityOf } from './realities';
import { crumbledSlots, lastEvent, occupancy, slotById } from './sim';
import type { BoardState, Entanglement, Move, Power, PuzzleDef } from './types';
import { POWER_OF } from './types';

export const MAX_MOVES = 200;

export function cloneState(s: BoardState): BoardState {
  const c: BoardState = { slot: [...s.slot], rot: [...s.rot] };
  if (s.grav !== undefined) c.grav = s.grav;
  if (s.cool !== undefined) c.cool = s.cool;
  if (s.ql) c.ql = { ...s.ql };
  if (s.used) c.used = { ...s.used };
  if (s.clock !== undefined) c.clock = s.clock;
  return c;
}

export type MoveError =
  | 'bad-slot'
  | 'empty'
  | 'fixed'
  | 'same'
  | 'malformed'
  | 'crumbled'
  | 'budget'
  | 'no-wait'
  /** A plain move cannot cross realities: that takes a Phase Shift. */
  | 'other-reality'
  /** Phase Shift must change reality. */
  | 'same-reality'
  | 'no-charge'
  /** The entangled counterpart cannot follow, so the whole action is rejected. */
  | 'entangled'
  | 'not-crystal';

/** Turns elapsed on the temporal clock (moves made minus turns rewound). */
export const timeOf = (state: BoardState, made: number) => made - (state.clock ?? 0);

const pairCache = new WeakMap<PuzzleDef, Map<number, { j: number; e: Entanglement }>>();
/** The island entangled with island i, if any. */
export function partnerOf(puzzle: PuzzleDef, i: number): { j: number; e: Entanglement } | undefined {
  let m = pairCache.get(puzzle);
  if (!m) {
    m = new Map();
    const idx = (id: string) => puzzle.islands.findIndex((x) => x.id === id);
    for (const e of puzzle.entangled ?? []) {
      const a = idx(e.a);
      const b = idx(e.b);
      if (a < 0 || b < 0 || a === b) continue;
      m.set(a, { j: b, e });
      m.set(b, { j: a, e });
    }
    pairCache.set(puzzle, m);
  }
  return m.get(i);
}

type Plan = { slot: [number, number][]; rot: [number, number][]; power?: Power | undefined; grav?: number; cool?: number; ql?: [number, number]; rewind?: boolean };

/**
 * Works out everything a move changes, or why it is illegal. Entangled actions are planned whole: if the
 * counterpart cannot follow, nothing happens.
 */
function plan(puzzle: PuzzleDef, state: BoardState, m: Move, made: number): Plan | MoveError {
  if (puzzle.budget !== undefined && made >= puzzle.budget) return 'budget';
  const t = timeOf(state, made);
  if (m.t === 'wait') return puzzle.events?.length && t < lastEvent(puzzle) ? { slot: [], rot: [] } : 'no-wait';
  const power = POWER_OF[m.t];
  if (power && chargesLeft(puzzle, state, power) <= 0) return 'no-charge';
  const gone = crumbledSlots(puzzle, t);
  const has = (id: number) => Number.isInteger(id) && puzzle.slots.some((s) => s.id === id) && !gone.has(id);
  const occ = occupancy(state);
  const fixed = (i: number | undefined) => i !== undefined && !!puzzle.islands[i]?.fixed;
  const R = realityCount(puzzle);
  const realityIdx = (r: number) => Number.isInteger(r) && r >= 0 && r < R;

  if (m.t === 'gravity' || m.t === 'thermal') {
    if (!realityIdx(m.r)) return 'malformed';
    const bit = 1 << m.r;
    return m.t === 'gravity' ? { slot: [], rot: [], power, grav: (state.grav ?? 0) ^ bit } : { slot: [], rot: [], power, cool: (state.cool ?? 0) ^ bit };
  }
  if (m.t === 'rewind') return puzzle.events?.length ? { slot: [], rot: [], power, rewind: true } : 'malformed';
  if (m.t === 'link') {
    if (!has(m.a) || !has(m.b)) return 'bad-slot';
    if (m.a === m.b) return 'same';
    const ia = occ.get(m.a);
    const ib = occ.get(m.b);
    if (ia === undefined || ib === undefined) return 'empty';
    if (puzzle.islands[ia]!.type !== 'crystal') return 'not-crystal';
    return { slot: [], rot: [], power, ql: [ia, ib] };
  }
  if (m.t === 'rot') {
    if (!has(m.s)) return 'bad-slot';
    const i = occ.get(m.s);
    if (i === undefined) return 'empty';
    if (fixed(i)) return 'fixed';
    const turn = m.ccw ? 3 : 1;
    const rot: [number, number][] = [[i, turn]];
    const p = partnerOf(puzzle, i);
    if (p) {
      if ((state.slot[p.j] ?? -1) < 0 || fixed(p.j)) return 'entangled';
      rot.push([p.j, p.e.rot === 'same' ? turn : 4 - turn]);
    }
    return { slot: [], rot };
  }
  if (m.t === 'swap' || m.t === 'phase') {
    if (!has(m.a) || !has(m.b)) return 'bad-slot';
    if (m.a === m.b) return 'same';
    const ia = occ.get(m.a);
    const ib = occ.get(m.b);
    if (ia === undefined) return 'empty';
    if (fixed(ia) || fixed(ib)) return 'fixed';
    const sa = slotById(puzzle, m.a);
    const sb = slotById(puzzle, m.b);
    const cross = realityOf(sa) !== realityOf(sb);
    if (m.t === 'swap' && cross) return 'other-reality';
    if (m.t === 'phase' && !cross) return 'same-reality';
    const slot: [number, number][] = [[ia, m.b]];
    if (ib !== undefined) slot.push([ib, m.a]);
    const pa = partnerOf(puzzle, ia);
    const pb = ib === undefined ? undefined : partnerOf(puzzle, ib);
    if (m.t === 'phase') {
      // Entangled islands are bound to their reality pair: they cannot phase.
      if (pa || pb) return 'entangled';
      return { slot, rot: [], power };
    }
    if (pb) return 'entangled'; // only one entangled island may lead a move
    if (pa) {
      const sc = slotById(puzzle, state.slot[pa.j] ?? -1);
      if (!sc || fixed(pa.j)) return 'entangled';
      const dx = (sb.x - sa.x) * (pa.e.move === 'mirror' ? -1 : 1);
      const dest = puzzle.slots.find((x) => realityOf(x) === realityOf(sc) && x.x === sc.x + dx && x.z === sc.z + (sb.z - sa.z) && x.level === sc.level + (sb.level - sa.level));
      if (!dest || gone.has(dest.id) || dest.id === m.a || dest.id === m.b) return 'entangled';
      const d = occ.get(dest.id);
      if (d !== undefined && (fixed(d) || d === ia || d === ib || partnerOf(puzzle, d))) return 'entangled';
      slot.push([pa.j, dest.id]);
      if (d !== undefined) slot.push([d, sc.id]);
    }
    return { slot, rot: [] };
  }
  return 'malformed';
}

/** `made` = moves already played (survival events and architect budgets depend on it). */
export function validateMove(puzzle: PuzzleDef, state: BoardState, m: Move, made = 0): MoveError | null {
  const p = plan(puzzle, state, m, made);
  return typeof p === 'string' ? p : null;
}

/** Returns a new state, or throws on an illegal move. Collapse events for the next clock turn apply afterwards. */
export function applyMove(puzzle: PuzzleDef, state: BoardState, m: Move, made = 0): BoardState {
  const p = plan(puzzle, state, m, made);
  if (typeof p === 'string') throw new Error(`illegal move: ${p}`);
  const next = cloneState(state);
  for (const [i, slot] of p.slot) next.slot[i] = slot;
  for (const [i, turn] of p.rot) next.rot[i] = ((next.rot[i] ?? 0) + turn) % 4;
  if (p.grav !== undefined) next.grav = p.grav;
  if (p.cool !== undefined) next.cool = p.cool;
  if (p.ql) next.ql = { ...(next.ql ?? {}), [p.ql[0]]: p.ql[1] };
  if (p.power) next.used = { ...(next.used ?? {}), [p.power]: (next.used?.[p.power] ?? 0) + 1 };
  const before = timeOf(state, made);
  if (p.rewind) {
    // The move itself takes a turn; the clock ends two turns earlier than it was (never before 0).
    next.clock = made + 1 - Math.max(0, before - 2);
  }
  const now = timeOf(next, made + 1);
  if (now > before) {
    for (const e of puzzle.events ?? []) {
      if (e.move !== now) continue;
      const i = next.slot.indexOf(e.slot);
      if (i >= 0) next.slot[i] = -1; // the island falls into the void
    }
  }
  return next;
}

export function replay(puzzle: PuzzleDef, start: BoardState, moves: readonly Move[]): BoardState {
  if (moves.length > MAX_MOVES) throw new Error('too many moves');
  return moves.reduce((s, m, k) => applyMove(puzzle, s, m, k), start);
}

const int = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
/** Parses untrusted JSON into moves, or null when malformed. */
export function parseMoves(input: unknown): Move[] | null {
  if (!Array.isArray(input) || input.length > MAX_MOVES) return null;
  const out: Move[] = [];
  for (const raw of input) {
    if (typeof raw !== 'object' || raw === null) return null;
    const r = raw as Record<string, unknown>;
    if (r.t === 'wait') out.push({ t: 'wait' });
    else if (r.t === 'rewind') out.push({ t: 'rewind' });
    else if (r.t === 'rot' && int(r.s)) out.push(r.ccw === true ? { t: 'rot', s: r.s, ccw: true } : { t: 'rot', s: r.s });
    else if ((r.t === 'swap' || r.t === 'phase' || r.t === 'link') && int(r.a) && int(r.b)) out.push({ t: r.t, a: r.a, b: r.b });
    else if ((r.t === 'gravity' || r.t === 'thermal') && int(r.r)) out.push({ t: r.t, r: r.r });
    else return null;
  }
  return out;
}

/**
 * Canonical key of a configuration. Identical island types are interchangeable and rotations that give
 * the same port layout (e.g. a volcano turned 180 degrees) are equivalent. Reality state (gravity, cooling,
 * quantum links by slot, charges spent, the temporal clock) is part of the key when present.
 */
export function canonicalKey(puzzle: PuzzleDef, state: BoardState): string {
  const parts: string[] = [];
  puzzle.islands.forEach((isl, i) => {
    const slot = state.slot[i] ?? -1;
    parts.push(slot < 0 ? `x:${isl.type}` : `${slot}:${isl.type}:${portSignature(isl.type, state.rot[i] ?? 0)}`);
  });
  let k = parts.sort().join('|');
  if (state.grav) k += `|g${state.grav}`;
  if (state.cool) k += `|c${state.cool}`;
  if (state.ql) {
    const q = Object.entries(state.ql)
      .map(([c, t]) => `${state.slot[Number(c)]}>${state.slot[t]}`)
      .sort()
      .join(',');
    if (q) k += `|q${q}`;
  }
  if (state.used) {
    const u = Object.entries(state.used)
      .filter(([, v]) => v)
      .map(([p, v]) => `${p}${v}`)
      .sort()
      .join(',');
    if (u) k += `|u${u}`;
  }
  if (state.clock) k += `|t${state.clock}`;
  return k;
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
