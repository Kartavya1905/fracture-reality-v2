/**
 * sim.ts: deterministic capacity-based resource simulation.
 *
 * 1. Geometry: every output terminal is matched to the input it feeds (adjacent opposite side,
 *    a cascade onto a lower neighbour, a pour straight down, or a crystal beam).
 * 2. Loops: links inside a strongly connected group of islands stall (carry nothing), so the
 *    remaining graph is acyclic and resources can never circulate or duplicate.
 * 3. Flow: islands are evaluated in topological order. Each one sums the units arriving per input,
 *    decides whether it is active / flooded / scorched, consumes what it needs and emits outputs.
 * 4. Scoring: objectives, total production and prosperity (the architect score).
 */
import { FLOOD_LIMIT, HEAT_VULNERABLE, ISLANDS, SIDE_VEC, opposite, rotatedPorts } from './islands';
import type {
  BoardState,
  Flow,
  IslandStatus,
  IslandType,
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
/** Hard cap on any single flow, a guard against runaway values. */
const MAX_FLOW = 12;

type Ctx = { puzzle: PuzzleDef; slotAt: Map<string, number>; byId: Map<number, Slot> };
const key = (x: number, z: number, level: number) => `${x},${z},${level}`;
const ctxCache = new WeakMap<PuzzleDef, Ctx>();
function getCtx(puzzle: PuzzleDef): Ctx {
  let c = ctxCache.get(puzzle);
  if (!c) {
    const slotAt = new Map<string, number>();
    const byId = new Map<number, Slot>();
    for (const s of puzzle.slots) {
      slotAt.set(key(s.x, s.z, s.level), s.id);
      byId.set(s.id, s);
    }
    c = { puzzle, slotAt, byId };
    ctxCache.set(puzzle, c);
  }
  return c;
}

export function initialState(puzzle: PuzzleDef): BoardState {
  return { slot: puzzle.islands.map((i) => i.slot), rot: puzzle.islands.map((i) => ((i.rot % 4) + 4) % 4) };
}

export function slotById(puzzle: PuzzleDef, id: number): Slot {
  const s = getCtx(puzzle).byId.get(id);
  if (!s) throw new Error(`unknown slot ${id}`);
  return s;
}

/** Which island index occupies each slot id (fallen islands are skipped). */
export function occupancy(state: BoardState): Map<number, number> {
  const m = new Map<number, number>();
  state.slot.forEach((s, i) => {
    if (s >= 0) m.set(s, i);
  });
  return m;
}

/** Slots destroyed by survival events after `moves` moves. */
export function crumbledSlots(puzzle: PuzzleDef, moves: number): Set<number> {
  return new Set((puzzle.events ?? []).filter((e) => e.move <= moves).map((e) => e.slot));
}

/** Waterfall output adjusted by the world's condition. */
function envAmount(puzzle: PuzzleDef, type: IslandType, base: number): number {
  if (type !== 'waterfall') return base;
  if (puzzle.env === 'drought') return Math.max(1, base - 1);
  if (puzzle.env === 'monsoon') return base + 1;
  return base;
}
const hazardous = (p: PuzzleDef) => p.hazards || p.env === 'heatwave';

type Edge = { from: number; out: number; to: number; inp: number; res: Resource; side: Link['fromSide']; kind: Link['kind'] };

export function simulate(puzzle: PuzzleDef, state: BoardState, moves = 0, par = Infinity): SimResult {
  const ctx = getCtx(puzzle);
  const n = puzzle.islands.length;
  const occ = occupancy(state);
  const lost = state.slot.map((s) => s < 0);
  const ports: PortDef[][] = puzzle.islands.map((isl, i) => (lost[i] ? [] : rotatedPorts(isl.type, state.rot[i] ?? 0)));
  const slotOf = (i: number) => ctx.byId.get(state.slot[i] ?? -1);
  const at = (x: number, z: number, level: number) => {
    const sid = ctx.slotAt.get(key(x, z, level));
    return sid === undefined ? undefined : occ.get(sid);
  };
  /** First input on island j accepting res (optionally only on one side). */
  const inputOf = (j: number, res: Resource, side?: Side): number => {
    const ps = ports[j] ?? [];
    for (let k = 0; k < ps.length; k++) {
      const p = ps[k]!;
      if (p.dir !== 'in') continue;
      if (side !== undefined && p.side !== side) continue;
      if (p.res === res || (p.res === 'relay' && side !== undefined)) return k;
    }
    return -1;
  };

  // ── 1. Geometry ──────────────────────────────────────────────────────────
  const edges: Edge[] = [];
  const scorched = new Array<boolean>(n).fill(false);
  for (let i = 0; i < n; i++) {
    const s = slotOf(i);
    if (!s) continue;
    const type = puzzle.islands[i]!.type;
    (ports[i] ?? []).forEach((p, k) => {
      if (p.dir !== 'out' || p.res === 'crystal') return;
      const res = p.res as Resource;
      if (p.side === 'D') {
        const j = at(s.x, s.z, s.level - 1);
        const m = j === undefined ? -1 : inputOf(j, res);
        if (j !== undefined && m >= 0) edges.push({ from: i, out: k, to: j, inp: m, res, side: 'D', kind: 'cascade' });
        return;
      }
      const [dx, dz] = SIDE_VEC[p.side];
      let j = at(s.x + dx, s.z + dz, s.level);
      let kind: Link['kind'] = 'adjacent';
      if (j === undefined && res === 'water') {
        j = at(s.x + dx, s.z + dz, s.level - 1);
        kind = 'cascade';
      }
      if (j === undefined) return;
      const m = inputOf(j, res, opposite(p.side));
      if (m >= 0) edges.push({ from: i, out: k, to: j, inp: m, res, side: p.side, kind });
      else if (type === 'volcano' && kind === 'adjacent' && hazardous(puzzle) && HEAT_VULNERABLE.includes(puzzle.islands[j]!.type)) {
        scorched[j] = true;
      }
    });
    if (type === 'crystal') {
      const beam = (ports[i] ?? []).findIndex((p) => p.res === 'crystal');
      const relay = (ports[i] ?? []).findIndex((p) => p.res === 'relay');
      const bp = ports[i]?.[beam];
      if (bp && bp.side !== 'D' && relay >= 0) {
        // The beam carries whatever feeds the relay terminal; resolve that resource now.
        const feeder = edgesInto(i, relay);
        const j = bridgeTarget(ctx, occ, s, bp.side);
        if (feeder && j !== undefined) {
          const m = inputOf(j, feeder.res);
          if (m >= 0) edges.push({ from: i, out: beam, to: j, inp: m, res: feeder.res, side: bp.side, kind: 'bridge' });
        }
      }
    }
  }
  function edgesInto(j: number, inp: number): { res: Resource } | null {
    // Relay feeders: the neighbour whose output faces this relay input.
    const s = slotOf(j);
    const p = ports[j]?.[inp];
    if (!s || !p || p.side === 'D') return null;
    const [dx, dz] = SIDE_VEC[p.side];
    const f = at(s.x + dx, s.z + dz, s.level);
    if (f === undefined) return null;
    const out = (ports[f] ?? []).find((q) => q.dir === 'out' && q.side === opposite(p.side as Side) && q.res !== 'crystal');
    return out ? { res: out.res as Resource } : null;
  }

  // ── 2. Loops stall (Tarjan SCC over islands) ─────────────────────────────
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (const e of edges) adj[e.from]!.push(e.to);
  const comp = scc(n, adj);
  const stalled = edges.map((e) => comp[e.from] === comp[e.to]);

  // ── 3. Flow in topological order ─────────────────────────────────────────
  const indeg = new Array<number>(n).fill(0);
  edges.forEach((e, x) => {
    if (!stalled[x]) indeg[e.to]!++;
  });
  const order: number[] = [];
  const ready: number[] = [];
  for (let i = 0; i < n; i++) if (indeg[i] === 0) ready.push(i);
  while (ready.length) {
    ready.sort((a, b) => a - b);
    const i = ready.shift()!;
    order.push(i);
    edges.forEach((e, x) => {
      if (!stalled[x] && e.from === i && --indeg[e.to]! === 0) ready.push(e.to);
    });
  }
  const inAmt: number[][] = ports.map((ps) => ps.map(() => 0));
  const outAmt: number[][] = ports.map((ps) => ps.map(() => 0));
  const active = new Array<boolean>(n).fill(false);
  const flooded = new Array<boolean>(n).fill(false);
  const thriving = new Array<boolean>(n).fill(false);

  for (const i of order) {
    // Gather.
    edges.forEach((e, x) => {
      if (e.to === i && !stalled[x]) inAmt[i]![e.inp]! += edgeAmount(e);
    });
    const isl = puzzle.islands[i]!;
    const def = ISLANDS[isl.type];
    const ps = ports[i] ?? [];
    if (lost[i]) continue;
    const water = ps.reduce((a, p, k) => a + (p.dir === 'in' && p.res === 'water' ? inAmt[i]![k]! : 0), 0);
    const limit = FLOOD_LIMIT[isl.type];
    if (limit !== undefined && water > limit) flooded[i] = true;
    const needsMet = ps.every((p, k) => p.dir !== 'in' || p.optional || inAmt[i]![k]! >= (p.amount ?? 1));
    active[i] = !scorched[i] && !flooded[i] && (def.source || needsMet);

    // Emit.
    ps.forEach((p, k) => {
      if (p.dir !== 'out') return;
      let v: number;
      if (def.source) v = envAmount(puzzle, isl.type, p.amount ?? 0);
      else if (isl.type === 'watermill' && p.res === 'water') v = scorched[i] ? 0 : water; // the channel passes everything
      else if (!active[i]) v = 0;
      else if (p.amount === 0) v = Math.max(0, water - consumed(ps, 'water')); // pass-through minus what it drinks
      else if (isl.type === 'watermill' && p.res === 'electricity') v = Math.min(2, Math.floor(water / 2));
      else if (p.res === 'crystal') {
        const relay = ps.findIndex((q) => q.res === 'relay');
        v = relay >= 0 ? Math.min(p.amount ?? 2, inAmt[i]![relay]!) : 0;
      } else v = p.amount ?? 1;
      outAmt[i]![k] = Math.min(MAX_FLOW, v);
    });
    if (isl.type === 'village' && active[i]) {
      const get = (res: Resource) => ps.reduce((a, p, k) => a + (p.dir === 'in' && p.res === res ? inAmt[i]![k]! : 0), 0);
      thriving[i] = get('water') >= 2 && get('electricity') >= 2 && get('food') >= 1 && get('timber') >= 1;
    }
  }
  function edgeAmount(e: Edge): number {
    return active[e.from] || ISLANDS[puzzle.islands[e.from]!.type].source || puzzle.islands[e.from]!.type === 'watermill'
      ? (outAmt[e.from]?.[e.out] ?? 0)
      : 0;
  }

  // ── 4. Results ───────────────────────────────────────────────────────────
  const links: Link[] = edges.map((e, x) => ({
    from: puzzle.islands[e.from]!.id,
    to: puzzle.islands[e.to]!.id,
    res: e.res,
    fromSide: e.side,
    kind: e.kind,
    amount: stalled[x] ? 0 : edgeAmount(e),
    ...(stalled[x] ? { stalled: true } : {}),
  }));
  const islands: Record<string, IslandStatus> = {};
  const delivered: { res: Resource; to: string }[] = [];
  const produced: Partial<Record<Resource, number>> = {};
  let prosperity = 0;
  for (let i = 0; i < n; i++) {
    const isl = puzzle.islands[i]!;
    const ps = ports[i] ?? [];
    const inputs: Flow[] = [];
    const supplied: Resource[] = [];
    const missing: Resource[] = [];
    ps.forEach((p, k) => {
      if (p.dir !== 'in') return;
      const have = inAmt[i]![k]!;
      const res = (p.res === 'relay' ? (edges.find((e) => e.to === i && e.inp === k)?.res ?? 'crystal') : p.res) as Resource;
      if (p.res !== 'relay' || have > 0) inputs.push({ res, have, need: p.optional ? 0 : (p.amount ?? 1) });
      if (have > 0) {
        supplied.push(res);
        if (active[i]) delivered.push({ res, to: isl.type });
      } else if (!p.optional && p.res !== 'relay') missing.push(res);
    });
    const outputs = ps.flatMap((p, k) =>
      p.dir === 'out' && outAmt[i]![k]! > 0 ? [{ res: (p.res === 'crystal' ? 'crystal' : p.res) as Resource, amount: outAmt[i]![k]! }] : []
    );
    if (active[i] && !ISLANDS[isl.type].source) {
      for (const o of outputs) if (o.res !== 'water' || isl.type === 'frozen') produced[o.res] = (produced[o.res] ?? 0) + o.amount;
      prosperity += PROSPERITY[isl.type] + (thriving[i] ? 3 : 0);
    }
    islands[isl.id] = {
      id: isl.id,
      active: !!active[i],
      scorched: !!scorched[i],
      flooded: !!flooded[i],
      lost: !!lost[i],
      thriving: !!thriving[i],
      supplied,
      missing,
      inputs,
      outputs,
    };
  }

  const check = (o: Objective): boolean => {
    switch (o.kind) {
      case 'activate':
        return puzzle.islands.some((isl) => isl.type === o.type) && puzzle.islands.every((isl) => isl.type !== o.type || islands[isl.id]?.active);
      case 'deliver':
        return delivered.some((d) => d.res === o.res && d.to === o.to);
      case 'harmony':
        return puzzle.islands.every((isl) => islands[isl.id]?.active);
      case 'par':
        return moves <= par;
      case 'noScorch':
        return !scorched.some(Boolean);
      case 'noFlood':
        return !flooded.some(Boolean);
      case 'produce':
        return (produced[o.res] ?? 0) >= o.n;
      case 'thrive':
        return puzzle.islands.some((isl) => isl.type === 'village') && puzzle.islands.every((isl, i) => isl.type !== 'village' || thriving[i]);
      case 'prosper':
        return prosperity >= o.n;
      case 'survive':
        return moves >= lastEvent(puzzle);
    }
  };
  const required = puzzle.required.map(check);
  const optional = puzzle.optional.map(check);
  return { islands, links, delivered, objectives: { required, optional }, solved: required.every(Boolean), prosperity, produced };
}

/** Prosperity per active island (architect score); thriving villages add 3. */
export const PROSPERITY: Record<IslandType, number> = {
  waterfall: 0,
  volcano: 0,
  frozen: 1,
  watermill: 2,
  forest: 1,
  farmland: 1,
  desert: 2,
  village: 4,
  crystal: 2,
};

export function lastEvent(puzzle: PuzzleDef): number {
  return (puzzle.events ?? []).reduce((a, e) => Math.max(a, e.move), 0);
}

/** Units an island drinks from its water input before passing the rest on. */
function consumed(ps: PortDef[], res: Resource): number {
  return ps.reduce((a, p) => a + (p.dir === 'in' && p.res === res ? (p.amount ?? 1) : 0), 0);
}

function bridgeTarget(ctx: Ctx, occ: Map<number, number>, s: Slot, side: Side): number | undefined {
  const [dx, dz] = SIDE_VEC[side];
  for (let step = 1; step <= BRIDGE_RANGE; step++) {
    for (const level of [s.level, s.level - 1, s.level + 1]) {
      const slot = ctx.slotAt.get(key(s.x + dx * step, s.z + dz * step, level));
      if (slot === undefined) continue;
      const j = occ.get(slot);
      if (j !== undefined) return j;
    }
  }
  return undefined;
}

/** Tarjan's strongly connected components; returns a component id per node (singletons included). */
function scc(n: number, adj: number[][]): number[] {
  const index = new Array<number>(n).fill(-1);
  const low = new Array<number>(n).fill(0);
  const onStack = new Array<boolean>(n).fill(false);
  const comp = new Array<number>(n).fill(-1);
  const stack: number[] = [];
  let idx = 0;
  let c = 0;
  const visit = (v: number) => {
    index[v] = low[v] = idx++;
    stack.push(v);
    onStack[v] = true;
    for (const w of adj[v]!) {
      if (index[w] === -1) {
        visit(w);
        low[v] = Math.min(low[v]!, low[w]!);
      } else if (onStack[w]) low[v] = Math.min(low[v]!, index[w]!);
    }
    if (low[v] === index[v]) {
      let w: number;
      do {
        w = stack.pop()!;
        onStack[w] = false;
        comp[w] = c;
      } while (w !== v);
      c++;
    }
  };
  for (let v = 0; v < n; v++) if (index[v] === -1) visit(v);
  return comp;
}
