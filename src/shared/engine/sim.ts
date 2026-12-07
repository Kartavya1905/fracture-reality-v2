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
import { COOLED, effectiveLaw, isMulti, realityCount, realityOf } from './realities';
import type {
  BoardState,
  DiscoveryId,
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

type Ctx = { puzzle: PuzzleDef; slotAt: Map<string, number>; byId: Map<number, Slot>; rifts: Map<string, { slot: number; side: Side }> };
const key = (x: number, z: number, level: number, r = 0) => `${x},${z},${level},${r}`;
const ctxCache = new WeakMap<PuzzleDef, Ctx>();
function getCtx(puzzle: PuzzleDef): Ctx {
  let c = ctxCache.get(puzzle);
  if (!c) {
    const slotAt = new Map<string, number>();
    const byId = new Map<number, Slot>();
    for (const s of puzzle.slots) {
      slotAt.set(key(s.x, s.z, s.level, realityOf(s)), s.id);
      byId.set(s.id, s);
    }
    // Rifts work both ways: each end's side leads to the other end's side.
    const rifts = new Map<string, { slot: number; side: Side }>();
    for (const r of puzzle.rifts ?? []) {
      rifts.set(`${r.a}:${r.sa}`, { slot: r.b, side: r.sb });
      rifts.set(`${r.b}:${r.sb}`, { slot: r.a, side: r.sa });
    }
    c = { puzzle, slotAt, byId, rifts };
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

type Law = ReturnType<typeof effectiveLaw>;
/** Source output adjusted by the world's condition and the reality's law. */
function envAmount(puzzle: PuzzleDef, law: Law, type: IslandType, base: number): number {
  if (type === 'volcano') return law.cooled ? Math.min(base, COOLED.volcanoHeat) : base;
  if (type !== 'waterfall') return base;
  if (law.frozenSprings) return 0;
  const delta = (puzzle.env === 'drought' ? -1 : puzzle.env === 'monsoon' ? 1 : 0) + law.waterfall;
  return delta < 0 ? Math.max(1, base + delta) : base + delta;
}
const hazardous = (p: PuzzleDef, law: Law) => !law.cooled && (p.hazards || p.env === 'heatwave' || law.hazards);
/** Hazards the reality would have without the player's thermal inversion (for the Obsidian Garden). */
const hazardousUncooled = (p: PuzzleDef, law: Law) => p.hazards || p.env === 'heatwave' || law.baseHazards;

type Edge = { from: number; out: number; to: number; inp: number; res: Resource; side: Link['fromSide']; kind: Link['kind'] };

export function simulate(puzzle: PuzzleDef, state: BoardState, moves = 0, par = Infinity): SimResult {
  const ctx = getCtx(puzzle);
  const n = puzzle.islands.length;
  const occ = occupancy(state);
  const lost = state.slot.map((s) => s < 0);
  const ports: PortDef[][] = puzzle.islands.map((isl, i) => (lost[i] ? [] : rotatedPorts(isl.type, state.rot[i] ?? 0)));
  const slotOf = (i: number) => ctx.byId.get(state.slot[i] ?? -1);
  const laws = Array.from({ length: realityCount(puzzle) }, (_, r) => effectiveLaw(puzzle, state, r));
  const lawOfSlot = (s: Slot) => laws[realityOf(s)] ?? laws[0]!;
  const at = (x: number, z: number, level: number, r = 0) => {
    const sid = ctx.slotAt.get(key(x, z, level, r));
    return sid === undefined ? undefined : occ.get(sid);
  };
  /** What lies across `side` of slot s: a rift leads to its other end, otherwise the neighbour on the same level. */
  const across = (s: Slot, side: Side): { j: number | undefined; enter: Side; rift: boolean } => {
    const rift = ctx.rifts.get(`${s.id}:${side}`);
    if (rift) return { j: occ.get(rift.slot), enter: rift.side, rift: true };
    const [dx, dz] = SIDE_VEC[side];
    return { j: at(s.x + dx, s.z + dz, s.level, realityOf(s)), enter: opposite(side), rift: false };
  };
  const wouldScorch = new Array<boolean>(n).fill(false);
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
    const law = lawOfSlot(s);
    const r = realityOf(s);
    (ports[i] ?? []).forEach((p, k) => {
      if (p.dir !== 'out' || p.res === 'crystal') return;
      const res = p.res as Resource;
      if (p.side === 'D') {
        // Pours follow the reality's gravity: down a level, or up one when gravity is reversed.
        const j = at(s.x, s.z, s.level - law.gravity, r);
        const m = j === undefined ? -1 : inputOf(j, res);
        if (j !== undefined && m >= 0) edges.push({ from: i, out: k, to: j, inp: m, res, side: 'D', kind: 'cascade' });
        return;
      }
      const nb = across(s, p.side);
      let j = nb.j;
      let kind: Link['kind'] = nb.rift ? 'rift' : 'adjacent';
      if (j === undefined && res === 'water' && !nb.rift) {
        const [dx, dz] = SIDE_VEC[p.side];
        j = at(s.x + dx, s.z + dz, s.level - law.gravity, r);
        kind = 'cascade';
      }
      if (j === undefined) return;
      const m = inputOf(j, res, nb.enter);
      if (m >= 0) edges.push({ from: i, out: k, to: j, inp: m, res, side: p.side, kind });
      else if (type === 'volcano' && kind === 'adjacent' && HEAT_VULNERABLE.includes(puzzle.islands[j]!.type)) {
        if (hazardous(puzzle, law)) scorched[j] = true;
        else if (law.cooled && hazardousUncooled(puzzle, law)) wouldScorch[j] = true;
      }
    });
    if (type === 'crystal') {
      const beam = (ports[i] ?? []).findIndex((p) => p.res === 'crystal');
      const relay = (ports[i] ?? []).findIndex((p) => p.res === 'relay');
      const bp = ports[i]?.[beam];
      if (bp && bp.side !== 'D' && relay >= 0) {
        // The beam carries whatever feeds the relay terminal; resolve that resource now. A quantum link
        // re-aims it at any island in any reality; otherwise it runs straight to the first island in line.
        const feeder = edgesInto(i, relay);
        const linked = state.ql?.[i];
        const quantum = linked !== undefined && !lost[linked] && linked !== i;
        const j = quantum ? linked : bridgeTarget(ctx, occ, s, bp.side, law.beamRange);
        if (feeder && j !== undefined) {
          const m = inputOf(j, feeder.res);
          if (m >= 0) edges.push({ from: i, out: beam, to: j, inp: m, res: feeder.res, side: bp.side, kind: quantum ? 'quantum' : 'bridge' });
        }
      }
    }
  }
  function edgesInto(j: number, inp: number): { res: Resource } | null {
    // Relay feeders: the neighbour whose output faces this relay input.
    const s = slotOf(j);
    const p = ports[j]?.[inp];
    if (!s || !p || p.side === 'D') return null;
    const nb = across(s, p.side);
    const f = nb.j;
    if (f === undefined) return null;
    const out = (ports[f] ?? []).find((q) => q.dir === 'out' && q.side === nb.enter && q.res !== 'crystal');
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
    const law = lawOfSlot(slotOf(i)!);
    const water = ps.reduce((a, p, k) => a + (p.dir === 'in' && p.res === 'water' ? inAmt[i]![k]! : 0), 0);
    const limit = FLOOD_LIMIT[isl.type];
    if (limit !== undefined && water > limit) flooded[i] = true;
    // Quantum law: crystals beam without electricity.
    const free = (p: PortDef) => law.freeBeams && isl.type === 'crystal' && p.res === 'electricity';
    const needsMet = ps.every((p, k) => p.dir !== 'in' || p.optional || free(p) || inAmt[i]![k]! >= (p.amount ?? 1));
    active[i] = !scorched[i] && !flooded[i] && (def.source || needsMet);

    // Emit.
    ps.forEach((p, k) => {
      if (p.dir !== 'out') return;
      let v: number;
      if (def.source) v = envAmount(puzzle, law, isl.type, p.amount ?? 0);
      else if (isl.type === 'watermill' && p.res === 'water') v = scorched[i] ? 0 : water; // the channel passes everything
      else if (!active[i]) v = 0;
      else if (p.amount === 0) v = Math.max(0, water - consumed(ps, 'water')); // pass-through minus what it drinks
      else if (isl.type === 'watermill' && p.res === 'electricity') v = Math.min(law.powerCap, Math.floor(water / 2));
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
  const result: SimResult = { islands, links, delivered, objectives: { required, optional }, solved: required.every(Boolean), prosperity, produced };
  if (isMulti(puzzle)) {
    const levelOf = (id: string) => ctx.byId.get(state.slot[puzzle.islands.findIndex((x) => x.id === id)] ?? -1)?.level ?? 0;
    result.secrets = secretsOf(puzzle, result, levelOf, wouldScorch, active);
  }
  return result;
}

/**
 * Secret discoveries: deterministic transformations read off the finished flow (never from visuals).
 * - Amethyst Oasis: an active desert whose water arrives on a crystal beam or quantum link.
 * - Enchanted Forest: an active forest whose water arrives on a crystal beam or quantum link.
 * - Glacial Aurora: an active glacier melted by heat that crossed a rift from another reality.
 * - Skyfall Spring: water poured upward (reversed gravity) onto an island above brings it to life.
 * - Obsidian Garden: thermal inversion lets a forest, farm or village live against a volcano vent that would burn it.
 * - World Harmony: every island in every reality is alive.
 */
function secretsOf(puzzle: PuzzleDef, sim: SimResult, levelOf: (id: string) => number, wouldScorch: boolean[], active: boolean[]): DiscoveryId[] {
  const type = (id: string) => puzzle.islands.find((x) => x.id === id)?.type;
  const into = (to: IslandType, res: Resource, kinds: Link['kind'][]) =>
    sim.links.some((l) => l.amount > 0 && l.res === res && kinds.includes(l.kind) && type(l.to) === to && sim.islands[l.to]?.active);
  const out: DiscoveryId[] = [];
  if (into('desert', 'water', ['bridge', 'quantum'])) out.push('amethyst-oasis');
  if (into('frozen', 'heat', ['rift'])) out.push('glacial-aurora');
  if (into('forest', 'water', ['bridge', 'quantum'])) out.push('enchanted-forest');
  if (wouldScorch.some((w, i) => w && active[i])) out.push('obsidian-garden');
  if (sim.links.some((l) => l.amount > 0 && l.res === 'water' && l.fromSide === 'D' && levelOf(l.to) > levelOf(l.from) && sim.islands[l.to]?.active)) out.push('skyfall-spring');
  if (puzzle.islands.every((isl) => sim.islands[isl.id]?.active)) out.push('world-harmony');
  return out;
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

function bridgeTarget(ctx: Ctx, occ: Map<number, number>, s: Slot, side: Side, range = BRIDGE_RANGE): number | undefined {
  const [dx, dz] = SIDE_VEC[side];
  for (let step = 1; step <= range; step++) {
    for (const level of [s.level, s.level - 1, s.level + 1]) {
      const slot = ctx.slotAt.get(key(s.x + dx * step, s.z + dz * step, level, realityOf(s)));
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
