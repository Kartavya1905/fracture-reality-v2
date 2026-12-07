import { ISLANDS, SIDE_VEC, opposite, rotatedPorts } from './islands';
import type {
  BoardState,
  IslandStatus,
  Link,
  Objective,
  PortDef,
  PuzzleDef,
  Resource,
  SimResult,
  Side,
  Slot,
} from './types';

export const BRIDGE_RANGE = 4;

type Ctx = {
  puzzle: PuzzleDef;
  slotAt: Map<string, number>;
  slots: Slot[];
};

const key = (x: number, z: number, level: number) => `${x},${z},${level}`;

const ctxCache = new WeakMap<PuzzleDef, Ctx>();
function getCtx(puzzle: PuzzleDef): Ctx {
  let c = ctxCache.get(puzzle);
  if (!c) {
    const slotAt = new Map<string, number>();
    for (const s of puzzle.slots) slotAt.set(key(s.x, s.z, s.level), s.id);
    c = { puzzle, slotAt, slots: puzzle.slots };
    ctxCache.set(puzzle, c);
  }
  return c;
}

export function initialState(puzzle: PuzzleDef): BoardState {
  return { slot: puzzle.islands.map((i) => i.slot), rot: puzzle.islands.map((i) => ((i.rot % 4) + 4) % 4) };
}

export function slotById(puzzle: PuzzleDef, id: number): Slot {
  const s = puzzle.slots.find((x) => x.id === id);
  if (!s) throw new Error(`unknown slot ${id}`);
  return s;
}

/** Which island index occupies each slot id. */
export function occupancy(state: BoardState): Map<number, number> {
  const m = new Map<number, number>();
  state.slot.forEach((s, i) => m.set(s, i));
  return m;
}

/**
 * Deterministic least-fixed-point resource propagation.
 * Islands start inactive; sources activate; an island activates once every required input is supplied
 * by an already-active neighbour. Activation is monotone, so cycles without a source never power themselves
 * and the loop terminates within (islands + 1) passes.
 */
export function simulate(puzzle: PuzzleDef, state: BoardState, moves = 0, par = Infinity): SimResult {
  const ctx = getCtx(puzzle);
  const n = puzzle.islands.length;
  const occ = occupancy(state);
  const ports: PortDef[][] = puzzle.islands.map((isl, i) => rotatedPorts(isl.type, state.rot[i] ?? 0));
  const supplied: (Resource | null)[][] = ports.map((ps) => ps.map(() => null));
  const active = new Array<boolean>(n).fill(false);
  const scorched = new Array<boolean>(n).fill(false);
  const slotOf = (i: number) => slotById(puzzle, state.slot[i] ?? -1);

  const neighbour = (i: number, side: Side): number | undefined => {
    const s = slotOf(i);
    const [dx, dz] = SIDE_VEC[side];
    const sameLevel = ctx.slotAt.get(key(s.x + dx, s.z + dz, s.level));
    if (sameLevel !== undefined) return occ.get(sameLevel);
    return undefined;
  };
  const lowerNeighbour = (i: number, side: Side): number | undefined => {
    const s = slotOf(i);
    const [dx, dz] = SIDE_VEC[side];
    const lower = ctx.slotAt.get(key(s.x + dx, s.z + dz, s.level - 1));
    return lower === undefined ? undefined : occ.get(lower);
  };

  if (puzzle.hazards) {
    for (let i = 0; i < n; i++) {
      if (puzzle.islands[i]?.type !== 'volcano') continue;
      for (const p of ports[i] ?? []) {
        if (p.dir !== 'out' || p.side === 'D') continue;
        const j = neighbour(i, p.side);
        const t = j === undefined ? undefined : puzzle.islands[j]?.type;
        if (j !== undefined && (t === 'forest' || t === 'farmland')) scorched[j] = true;
      }
    }
  }

  const requiredMet = (i: number) =>
    (ports[i] ?? []).every((p, k) => p.dir !== 'in' || p.optional || supplied[i]?.[k] !== null);

  const links: Link[] = [];
  const linkKeys = new Set<string>();
  const addLink = (l: Link) => {
    const k = `${l.from}>${l.to}>${l.res}>${l.fromSide}`;
    if (!linkKeys.has(k)) {
      linkKeys.add(k);
      links.push(l);
    }
  };

  /** Fill the first open input on island j accepting res, optionally restricted to one side. */
  const deliver = (j: number, res: Resource, side?: Side): boolean => {
    const ps = ports[j] ?? [];
    for (let k = 0; k < ps.length; k++) {
      const p = ps[k];
      if (!p || p.dir !== 'in') continue;
      if (side !== undefined && p.side !== side) continue;
      if (p.res !== res && p.res !== 'relay') continue;
      if (p.res === 'relay' && side === undefined) continue;
      const row = supplied[j];
      if (!row) continue;
      if (row[k] === res) return true;
      if (row[k] !== null) continue;
      row[k] = res;
      return true;
    }
    return false;
  };

  for (let pass = 0; pass <= n + 1; pass++) {
    let changed = false;
    for (let i = 0; i < n; i++) {
      const def = ISLANDS[puzzle.islands[i]!.type];
      if (!active[i] && !scorched[i] && (def.source || requiredMet(i))) {
        active[i] = true;
        changed = true;
      }
    }
    for (let i = 0; i < n; i++) {
      if (!active[i]) continue;
      const isl = puzzle.islands[i]!;
      for (const p of ports[i] ?? []) {
        if (p.dir !== 'out') continue;
        if (p.res === 'crystal') continue;
        const res = p.res as Resource;
        if (p.side === 'D') {
          const s = slotOf(i);
          const below = ctx.slotAt.get(key(s.x, s.z, s.level - 1));
          const j = below === undefined ? undefined : occ.get(below);
          if (j !== undefined && deliver(j, res)) {
            addLink({ from: isl.id, to: puzzle.islands[j]!.id, res, fromSide: 'D', kind: 'cascade' });
            changed = true;
          }
          continue;
        }
        let j = neighbour(i, p.side);
        let kind: Link['kind'] = 'adjacent';
        if (j === undefined && res === 'water') {
          j = lowerNeighbour(i, p.side);
          kind = 'cascade';
        }
        if (j !== undefined && deliver(j, res, opposite(p.side))) {
          addLink({ from: isl.id, to: puzzle.islands[j]!.id, res, fromSide: p.side, kind });
          changed = true;
        }
      }
      if (isl.type === 'crystal') {
        const ps = ports[i] ?? [];
        const relayIdx = ps.findIndex((p) => p.res === 'relay');
        const beamPort = ps.find((p) => p.res === 'crystal');
        const carried = relayIdx >= 0 ? supplied[i]?.[relayIdx] : null;
        if (carried && beamPort && beamPort.side !== 'D') {
          const target = bridgeTarget(ctx, state, occ, i, beamPort.side);
          if (target !== undefined && deliver(target, carried)) {
            addLink({ from: isl.id, to: puzzle.islands[target]!.id, res: carried, fromSide: beamPort.side, kind: 'bridge' });
            changed = true;
          }
        }
      }
    }
    if (!changed) break;
  }

  const islands: Record<string, IslandStatus> = {};
  const delivered: { res: Resource; to: string }[] = [];
  for (let i = 0; i < n; i++) {
    const isl = puzzle.islands[i]!;
    const ps = ports[i] ?? [];
    const sup: Resource[] = [];
    const missing: Resource[] = [];
    ps.forEach((p, k) => {
      if (p.dir !== 'in') return;
      const v = supplied[i]?.[k] ?? null;
      if (v) {
        sup.push(v);
        if (active[i]) delivered.push({ res: v, to: isl.type });
      } else if (!p.optional && p.res !== 'relay') missing.push(p.res as Resource);
    });
    islands[isl.id] = { id: isl.id, active: !!active[i], scorched: !!scorched[i], supplied: sup, missing };
  }

  const check = (o: Objective): boolean => {
    switch (o.kind) {
      case 'activate':
        return puzzle.islands.every((isl) => isl.type !== o.type || islands[isl.id]?.active);
      case 'deliver':
        return delivered.some((d) => d.res === o.res && d.to === o.to);
      case 'harmony':
        return puzzle.islands.every((isl) => islands[isl.id]?.active);
      case 'par':
        return moves <= par;
      case 'noScorch':
        return !scorched.some(Boolean);
    }
  };
  const required = puzzle.required.map(check);
  const optional = puzzle.optional.map(check);
  return { islands, links, delivered, objectives: { required, optional }, solved: required.every(Boolean) };
}

function bridgeTarget(
  ctx: Ctx,
  state: BoardState,
  occ: Map<number, number>,
  i: number,
  side: Side
): number | undefined {
  const s = slotById(ctx.puzzle, state.slot[i] ?? -1);
  const [dx, dz] = SIDE_VEC[side];
  for (let step = 1; step <= BRIDGE_RANGE; step++) {
    const x = s.x + dx * step;
    const z = s.z + dz * step;
    for (const level of [s.level, s.level - 1, s.level + 1]) {
      const slot = ctx.slotAt.get(key(x, z, level));
      if (slot === undefined) continue;
      const j = occ.get(slot);
      if (j !== undefined) return j;
    }
  }
  return undefined;
}
