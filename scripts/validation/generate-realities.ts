/**
 * generate-realities.ts: builds and validates the Parallel Realities expansion (V2).
 *
 *   node --import tsx scripts/validation/generate-realities.ts   (writes src/shared/puzzles/realities.json)
 *
 * 1. Two small realities per level, each with its own law, joined by one or two rifts.
 * 2. A designer anneals a rich solved world using real moves (so entangled pairs stay consistent) and the
 *    chapter's powers.
 * 3. Objectives are read off the solved world; the board is scrambled with legal moves and every power is reset.
 * 4. Breadth-first search gives the exact 3-star par and the stored witness solution.
 * 5. Validation: the world is interconnected (no solution once rifts, phase and links are removed), the
 *    chapter's featured power is necessary (no solution without it), the start is unsolved, par is in range.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ISLANDS } from '../../src/shared/engine/islands';
import { applyMove, replay } from '../../src/shared/engine/moves';
import { realityOf } from '../../src/shared/engine/realities';
import { simulate } from '../../src/shared/engine/sim';
import { legalMoves, solve } from '../../src/shared/engine/solver';
import type { BoardState, CrumbleEvent, DiscoveryId, Entanglement, GeneratedPuzzle, IslandPlacement, IslandType, Move, Objective, Power, PuzzleDef, RealityLaw, Rift, Side, Slot } from '../../src/shared/engine/types';

function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)), pick: <T>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)]! };
}
type R = ReturnType<typeof rng>;

// ── Chapter specs ───────────────────────────────────────────────────────────
type Feature = Power | 'rift' | 'entangle';
type Spec = {
  laws: [RealityLaw, RealityLaw][];
  /** Island mixes per reality; one is picked per attempt. */
  mixes: [IslandType[], IslandType[]][];
  grids: [[number, number], [number, number]][];
  /** Extra level-1 slots in reality 1 (gravity puzzles); 'both' adds them to reality 0 too. */
  tiers?: boolean | 'both';
  /** Only accept a level whose witness reaches this secret. */
  want?: DiscoveryId;
  powers: Partial<Record<Power, number>>;
  feature: Feature;
  entangle?: boolean;
  events?: boolean;
  scramble: [number, number];
  par: [number, number];
  difficulty: 1 | 2 | 3 | 4;
};
const CHAPTERS: { name: string; teach: string; spec: Spec }[] = [
  {
    name: 'Two Skies',
    teach: 'Two realities, two sets of laws. A glowing rift joins them: whatever flows out of one side of a rift arrives on the other. Tap a reality chip to look across.',
    spec: {
      laws: [['prime', 'cryo']],
      mixes: [
        [['volcano', 'forest'], ['frozen', 'desert']],
        [['volcano', 'waterfall', 'farmland'], ['frozen', 'forest']],
        [['volcano', 'farmland'], ['frozen', 'desert', 'forest']],
      ],
      grids: [[[2, 2], [3, 1]], [[3, 1], [2, 2]]],
      powers: {},
      feature: 'rift',
      scramble: [2, 4],
      par: [2, 5],
      difficulty: 1,
    },
  },
  {
    name: 'Crossing Currents',
    teach: 'Infernal vents scorch what they face, and Eclipse mills make only 1 power. Thermal Inversion (T) cools the reality you are viewing; some levels also grant Phase Shift (P), which sends an island into the other reality.',
    spec: {
      laws: [['prime', 'infernal'], ['eclipse', 'infernal']],
      mixes: [
        [['waterfall', 'watermill', 'farmland'], ['volcano', 'frozen', 'forest']],
        [['waterfall', 'forest', 'farmland'], ['volcano', 'frozen', 'desert']],
        [['waterfall', 'watermill'], ['volcano', 'frozen', 'farmland', 'forest']],
      ],
      grids: [[[2, 2], [2, 2]], [[3, 1], [2, 2]]],
      powers: { thermal: 1, phase: 1 },
      feature: 'thermal',
      scramble: [2, 4],
      par: [3, 6],
      difficulty: 2,
    },
  },
  {
    name: 'Upside Down',
    teach: 'In the Inverse reality water pours and cascades upward. Gravity Flip (G) turns gravity over in the reality you are viewing.',
    spec: {
      laws: [['prime', 'inverse']],
      mixes: [
        [['waterfall', 'forest'], ['waterfall', 'farmland', 'desert']],
        [['volcano', 'forest'], ['waterfall', 'frozen', 'farmland']],
        [['waterfall', 'farmland'], ['waterfall', 'desert', 'forest']],
      ],
      grids: [[[2, 1], [2, 2]], [[3, 1], [2, 1]]],
      tiers: true,
      powers: { gravity: 1 },
      feature: 'gravity',
      scramble: [2, 4],
      par: [3, 6],
      difficulty: 2,
    },
  },
  {
    name: 'Bound Pairs',
    teach: 'Entangled islands (linked by a violet thread) share one fate: turn or move one and its twin does the same in the other reality.',
    spec: {
      laws: [['prime', 'quantum'], ['cryo', 'quantum']],
      mixes: [
        [['waterfall', 'forest', 'farmland'], ['waterfall', 'farmland', 'desert']],
        [['volcano', 'forest', 'farmland'], ['frozen', 'farmland', 'waterfall']],
        [['waterfall', 'forest', 'desert'], ['waterfall', 'forest', 'farmland']],
      ],
      grids: [[[2, 2], [2, 2]], [[3, 1], [3, 1]]],
      powers: {},
      feature: 'entangle',
      entangle: true,
      scramble: [2, 5],
      par: [3, 7],
      difficulty: 3,
    },
  },
  {
    name: 'Borrowed Time',
    teach: 'Temporal ground collapses on schedule (the number shows the turn). Temporal Rewind (B) turns the clock back two turns: the collapse waits, though lost islands stay lost.',
    spec: {
      laws: [['prime', 'temporal']],
      mixes: [
        [['waterfall', 'forest'], ['farmland', 'desert', 'forest']],
        [['volcano', 'farmland'], ['frozen', 'forest', 'farmland']],
        [['waterfall', 'farmland'], ['forest', 'desert', 'farmland']],
      ],
      grids: [[[2, 1], [3, 2]], [[2, 2], [3, 2]]],
      powers: { rewind: 1 },
      feature: 'rewind',
      events: true,
      scramble: [2, 4],
      par: [3, 7],
      difficulty: 3,
    },
  },
  {
    name: 'The Multiverse',
    teach: 'Quantum Link (L) aims a crystal at any island in any reality. Combine every power you have learned.',
    spec: {
      laws: [['quantum', 'cryo'], ['quantum', 'eclipse'], ['quantum', 'infernal']],
      mixes: [
        [['crystal', 'waterfall', 'farmland'], ['volcano', 'frozen', 'desert']],
        [['crystal', 'waterfall', 'forest'], ['waterfall', 'farmland', 'desert']],
        [['crystal', 'waterfall', 'farmland'], ['frozen', 'forest', 'desert']],
      ],
      grids: [[[2, 2], [2, 2]], [[3, 1], [3, 1]]],
      powers: { link: 1, gravity: 1 },
      feature: 'link',
      scramble: [2, 4],
      par: [3, 7],
      difficulty: 4,
    },
  },
];

const TITLES = [
  ['Twin Skies', 'First Light Across', 'The Thawing Rift', 'Ember and Frost'],
  ['Crossing Currents', 'Cold Embers', 'The Shifting Mill', 'Ashfall Ford'],
  ['Falling Up', 'The Upturned Spring', 'Sky Cascade', 'Mirror Falls'],
  ['Bound Pairs', 'Twin Orchards', 'The Mirrored Grove', 'Shared Fate'],
  ['Borrowed Time', 'The Crumbling Hour', 'Second Chance', 'Last Turn'],
  ['The Multiverse', 'Prism of Worlds', 'Every Law at Once', 'World Harmony'],
];
const DAILY_TITLES = ['Rift Dawn', 'Frostfire Gate', 'Inverted Delta', 'Twin Tides', 'The Long Clock', 'Prism Crossing', 'Starfall Weir', 'Ember Locks', 'Glass Meridian', 'Moonwell Drift', 'Ashen Twins', 'Clockwork Thaw', 'Violet Fault', 'Mirrored Mire'];

// ── World geometry ──────────────────────────────────────────────────────────
function grid(r: number, w: number, h: number, tiers: boolean, rr: R): Slot[] {
  const out: Slot[] = [];
  for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) out.push({ id: r * 20 + out.length, x, z, level: 0, r });
  if (tiers) {
    const n = rr.int(1, Math.min(2, w));
    for (let x = 0; x < n; x++) out.push({ id: r * 20 + out.length, x, z: 0, level: 1, r });
  }
  return out;
}
const SIDES: Side[] = [0, 1, 2, 3];
const VEC: Record<Side, [number, number]> = { 0: [0, -1], 1: [1, 0], 2: [0, 1], 3: [-1, 0] };
/** Sides of a slot that face off its reality's ground (a rift there never shadows a neighbour). */
function outward(slots: Slot[], s: Slot): Side[] {
  return SIDES.filter((d) => !slots.some((o) => o.r === s.r && o.level === s.level && o.x === s.x + VEC[d][0] && o.z === s.z + VEC[d][1]));
}
function rifts(rr: R, a: Slot[], b: Slot[], n: number): Rift[] {
  const out: Rift[] = [];
  const used = new Set<string>();
  for (let tries = 0; out.length < n && tries < 40; tries++) {
    const sa = rr.pick(a.filter((s) => s.level === 0));
    const sb = rr.pick(b.filter((s) => s.level === 0));
    const da = outward(a, sa).filter((d) => !used.has(`${sa.id}:${d}`));
    const db = outward(b, sb).filter((d) => !used.has(`${sb.id}:${d}`));
    if (!da.length || !db.length) continue;
    const rift = { a: sa.id, sa: rr.pick(da), b: sb.id, sb: rr.pick(db) };
    used.add(`${rift.a}:${rift.sa}`).add(`${rift.b}:${rift.sb}`);
    out.push(rift);
  }
  return out;
}

// ── Designer ────────────────────────────────────────────────────────────────
const WANT = process.env.WANT as DiscoveryId | undefined;
const WEIGHT: Record<IslandType, number> = { waterfall: 0, volcano: 0, forest: 3, farmland: 3, desert: 4, frozen: 4, watermill: 4, village: 10, crystal: 7 };
function quality(p: PuzzleDef, s: BoardState): number {
  const sim = simulate(p, s);
  let q = 0;
  for (const isl of p.islands) {
    const st = sim.islands[isl.id]!;
    if (st.active) q += WEIGHT[isl.type];
    if (st.scorched || st.flooded) q -= 5;
    q += st.inputs.reduce((a, f) => a + Math.min(f.have, f.need) * 0.3, 0);
  }
  const active = (id: string) => sim.islands[id]?.active;
  q += sim.links.filter((l) => l.amount > 0 && (l.kind === 'rift' || l.kind === 'quantum') && active(l.to)).length * 4;
  q += (sim.secrets?.length ?? 0) * 2 + (WANT && sim.secrets?.includes(WANT) ? 12 : 0);
  return q;
}
/** Random moves as the designer sees them: every power is free, rewind and wait are not design tools. */
function randomMove(rr: R, p: PuzzleDef, s: BoardState): Move | null {
  const ms = legalMoves(p, s).filter((m) => m.t !== 'wait' && m.t !== 'rewind');
  return ms.length ? rr.pick(ms) : null;
}
function design(rr: R, p: PuzzleDef, iters: number): BoardState {
  const free: PuzzleDef = { ...p, powers: Object.fromEntries(Object.keys(p.powers ?? {}).filter((k) => k !== 'rewind').map((k) => [k, 99])) };
  let best: BoardState = { slot: p.islands.map((i) => i.slot), rot: p.islands.map((i) => i.rot) };
  let bestQ = quality(p, best);
  for (let restart = 0; restart < 3; restart++) {
    let cur = { slot: [...best.slot], rot: [...best.rot] } as BoardState;
    // Shake from the original layout on later restarts.
    if (restart > 0) for (let k = 0; k < 6; k++) {
      const m = randomMove(rr, free, cur);
      if (m) cur = applyMove(free, cur, m);
    }
    let curQ = quality(p, cur);
    for (let t = 0; t < iters; t++) {
      const temp = 2.5 * (1 - t / iters) + 0.05;
      const m = randomMove(rr, free, cur);
      if (!m) break;
      const nx = applyMove(free, cur, m);
      const q = quality(p, nx);
      if (q >= curQ || rr.next() < Math.exp((q - curQ) / temp)) {
        cur = nx;
        curQ = q;
        if (q > bestQ) {
          bestQ = q;
          best = nx;
        }
      }
    }
  }
  return best;
}

// ── Objectives ──────────────────────────────────────────────────────────────
const PRIORITY: IslandType[] = ['village', 'crystal', 'desert', 'watermill', 'frozen', 'farmland', 'forest'];
function objectives(p: PuzzleDef, s: BoardState): { required: Objective[]; optional: Objective[] } | null {
  const sim = simulate(p, s);
  const slotR = (i: number) => realityOf(p.slots.find((x) => x.id === s.slot[i])!);
  const fully = PRIORITY.filter((t) => p.islands.some((i) => i.type === t) && p.islands.every((i) => i.type !== t || sim.islands[i.id]!.active));
  if (!fully.length) return null;
  // Types living in the second reality first: those are the ones fed across the rift.
  const inB = (t: IslandType) => p.islands.some((isl, i) => isl.type === t && slotR(i) === 1);
  fully.sort((a, b) => Number(inB(b)) - Number(inB(a)));
  const all = p.islands.every((i) => sim.islands[i.id]!.active);
  const required: Objective[] = fully.slice(0, Math.min(3, fully.length)).map((type) => ({ kind: 'activate', type }));
  const optional: Objective[] = [];
  if (all) optional.push({ kind: 'harmony' });
  else if (fully[3]) optional.push({ kind: 'activate', type: fully[3] });
  const hot = p.islands.some((i) => i.type === 'volcano') && (p.hazards || p.realities?.some((r) => r.law === 'infernal'));
  if (hot && !Object.values(sim.islands).some((i) => i.scorched)) required.push({ kind: 'noScorch' });
  optional.push({ kind: 'par' });
  return { required, optional };
}
const PHRASE: Partial<Record<IslandType, string>> = { crystal: 'wake the crystal spire', desert: 'bring the oasis back', watermill: 'turn the mill', frozen: 'thaw the glacier', farmland: 'green the fields', forest: 'regrow the forest', village: 'light the village' };
function storyFor(p: PuzzleDef): string {
  const goals = p.required.flatMap((o) => (o.kind === 'activate' && PHRASE[o.type] ? [PHRASE[o.type]!] : []));
  const s = goals.length > 1 ? `${goals.slice(0, -1).join(', ')} and ${goals.at(-1)}` : (goals[0] ?? 'restore both worlds');
  return `Across two realities: ${s}.`;
}

// ── Build one level ─────────────────────────────────────────────────────────
type Built = GeneratedPuzzle & { exact: true; solution: Move[] };
const MAX_NODES = 160_000;
const unsolvable = (p: PuzzleDef, start: BoardState) => solve(p, start, { maxNodes: MAX_NODES }).par < 0;

function build(id: string, title: string, seed: number, spec: Spec, chapter: number | undefined, teach: string | undefined, log: (m: string) => void): Built | null {
  const rr = rng(seed);
  for (let attempt = 0; attempt < 40; attempt++) {
    const laws = rr.pick(spec.laws);
    const [mixA, mixB] = rr.pick(spec.mixes);
    const [[wa, ha], [wb, hb]] = rr.pick(spec.grids);
    const A = grid(0, wa, ha, spec.tiers === 'both', rr);
    const B = grid(1, wb, hb, !!spec.tiers, rr);
    if (A.length < mixA.length || B.length < mixB.length) continue;
    const slots = [...A, ...B];
    const counts: Record<string, number> = {};
    const mk = (type: IslandType, slot: number): IslandPlacement => ({ id: `${type}${(counts[type] = (counts[type] ?? 0) + 1)}`, type, slot, rot: rr.int(0, 3) });
    const shuffle = <T>(xs: T[]) => xs.map((x) => [rr.next(), x] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    const sa = shuffle(A.filter((s) => s.level === 0));
    const sb = shuffle(B);
    const islands = [...mixA.map((t, k) => mk(t, sa[k]!.id)), ...mixB.map((t, k) => mk(t, sb[k]!.id))];
    let entangled: Entanglement[] | undefined;
    if (spec.entangle) {
      const ca = islands.filter((i) => !ISLANDS[i.type].source && A.some((s) => s.id === i.slot));
      const cb = islands.filter((i) => !ISLANDS[i.type].source && B.some((s) => s.id === i.slot));
      if (!ca.length || !cb.length) continue;
      entangled = [{ a: rr.pick(ca).id, b: rr.pick(cb).id, rot: rr.next() < 0.5 ? 'same' : 'opposite', move: rr.next() < 0.5 ? 'same' : 'mirror' }];
    }
    const p: PuzzleDef = {
      id,
      title,
      story: '',
      difficulty: spec.difficulty,
      hazards: false,
      slots,
      islands,
      required: [],
      optional: [],
      realities: laws.map((law) => ({ law })),
      rifts: rifts(rr, A, B, rr.int(1, 2)),
      powers: { ...spec.powers },
      ...(entangled ? { entangled } : {}),
    };
    // Sources stay where they start; the designer arranges everything else.
    for (const isl of p.islands) if (ISLANDS[isl.type].source) isl.fixed = true;
    const solved = design(rr, p, 700);
    const sim = simulate(p, solved);
    if (!sim.links.some((l) => l.amount > 0 && (l.kind === 'rift' || l.kind === 'quantum') && sim.islands[l.to]?.active)) continue;
    const obj = objectives(p, solved);
    if (!obj) continue;
    p.required = obj.required;
    p.optional = obj.optional;
    const solvedSim = simulate(p, solved);
    if (!solvedSim.solved) continue;
    // Powers the solved world relies on become the budget; the start resets them all.
    const bits = (x = 0) => x.toString(2).split('1').length - 1;
    const need: Partial<Record<Power, number>> = {};
    if (spec.powers.gravity && bits(solved.grav)) need.gravity = bits(solved.grav);
    if (spec.powers.thermal && bits(solved.cool)) need.thermal = bits(solved.cool);
    if (spec.powers.link && Object.keys(solved.ql ?? {}).length) need.link = Object.keys(solved.ql ?? {}).length;
    // Scramble with ordinary moves; one cross-reality move when phase is on offer.
    let start: BoardState = { slot: [...solved.slot], rot: [...solved.rot] };
    const plain: PuzzleDef = { ...p, powers: {} };
    const k = rr.int(...spec.scramble);
    for (let step = 0; step < k; step++) {
      const ms = legalMoves(plain, start).filter((m) => m.t === 'swap' || m.t === 'rot');
      if (!ms.length) break;
      const m = rr.pick(ms);
      start = applyMove(plain, start, m.t === 'rot' ? { ...m, ccw: true } : m);
    }
    if (spec.powers.phase && rr.next() < 0.6) {
      const ms = legalMoves({ ...p, powers: { phase: 1 } }, start).filter((m) => m.t === 'phase');
      if (ms.length) {
        start = applyMove({ ...p, powers: { phase: 1 } }, start, rr.pick(ms));
        start = { slot: start.slot, rot: start.rot };
        need.phase = 1;
      }
    }
    if (spec.powers.rewind) need.rewind = spec.powers.rewind;
    p.powers = need;
    p.islands.forEach((isl, i) => {
      isl.slot = start.slot[i]!;
      isl.rot = start.rot[i]!;
    });
    const s0: BoardState = { slot: [...start.slot], rot: [...start.rot] };
    if (simulate(p, s0).solved) continue;
    // Temporal: collapse ground the start stands on, early enough that only a rewind saves everything.
    if (spec.events) {
      const temporal = B.filter((s) => s.r === 1).map((s) => s.id);
      const held = temporal.filter((id) => s0.slot.includes(id) && !p.islands[s0.slot.indexOf(id)]!.fixed);
      if (!held.length) continue;
      let ok = false;
      for (let t = 0; t < 12 && !ok; t++) {
        const evs: CrumbleEvent[] = [];
        const pickN = rr.int(1, Math.min(2, held.length));
        const shuffled = shuffle(held).slice(0, pickN);
        for (const slot of shuffled) evs.push({ move: rr.int(1, 3), slot });
        // Plus one empty temporal slot that collapses later, so the clock is visible.
        const empty = temporal.filter((id) => !s0.slot.includes(id) && !evs.some((e) => e.slot === id));
        if (empty.length && rr.next() < 0.5) evs.push({ move: rr.int(2, 4), slot: rr.pick(empty) });
        p.events = evs.sort((a, b) => a.move - b.move);
        if (solve(p, s0, { maxNodes: MAX_NODES, goal: 'perfect' }).par < 0) continue;
        if (!unsolvable({ ...p, powers: {} }, s0)) continue;
        ok = true;
      }
      if (!ok) continue;
    }
    const best = solve(p, s0, { maxNodes: MAX_NODES * 2, goal: 'perfect' });
    if (best.par < 0) continue;
    if (best.par < spec.par[0] || best.par > spec.par[1]) continue;
    // Interconnected: no rifts, no phase, no links => no solution.
    const cut: PuzzleDef = { ...p, rifts: [], powers: Object.fromEntries(Object.entries(p.powers ?? {}).filter(([k2]) => k2 !== 'phase' && k2 !== 'link')) };
    if (!unsolvable(cut, s0)) continue;
    // The featured power is necessary.
    const f = spec.feature;
    if (f !== 'rift' && f !== 'entangle') {
      if (!p.powers?.[f]) continue;
      if (!unsolvable({ ...p, powers: { ...p.powers, [f]: 0 } }, s0)) continue;
    }
    if (f === 'entangle') {
      const ids = new Set(entangled!.flatMap((e) => [e.a, e.b]));
      // The entangled pair must move in the witness: replay and compare.
      const end = replay(p, s0, best.path);
      const moved = p.islands.some((isl, i) => ids.has(isl.id) && (end.slot[i] !== s0.slot[i] || end.rot[i] !== s0.rot[i]));
      if (!moved) continue;
    }
    // The witness replays to three stars.
    const end = replay(p, s0, best.path);
    const endSim = simulate(p, end, best.path.length);
    if (!endSim.solved || !p.optional.every((o, i) => o.kind === 'par' || endSim.objectives.optional[i])) continue;
    if (spec.want && !(endSim.secrets ?? []).includes(spec.want)) continue;
    p.secrets = simulate(p, solved).secrets ?? [];
    p.story = storyFor(p);
    log(`  ${id} ${laws.join('+')} par ${best.par} nodes ${best.explored} powers ${JSON.stringify(p.powers)} (attempt ${attempt})`);
    return { ...p, ...(chapter ? { chapter } : {}), ...(teach ? { teach } : {}), par: best.par, solutionCount: -1, stateCount: best.explored, exact: true, solution: best.path };
  }
  return null;
}

// ── Sets ────────────────────────────────────────────────────────────────────
const t0 = Date.now();
const log = (m: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`);
const sig = (p: PuzzleDef) => [p.islands.map((i) => `${i.type}@${i.slot}`).sort().join(','), JSON.stringify(p.rifts), JSON.stringify(p.required)].join('|');
const seen = new Set<string>();
const only = process.env.ONLY ? process.env.ONLY.split(',').map(Number) : null;
const levels: Built[] = [];
const merge = process.env.MERGE === '1';
for (const [ci, ch] of CHAPTERS.entries()) {
  if (merge || process.env.DAILY_ONLY) break;
  if (only && !only.includes(ci + 1)) continue;
  log(`chapter ${ci + 1}: ${ch.name}`);
  const lvOnly = process.env.LEVEL_ONLY ? process.env.LEVEL_ONLY.split(',').map((x) => Number(x) - 1) : null;
  for (let li = 0; li < 4; li++) {
    if (lvOnly && !lvOnly.includes(li)) continue;
    let made: Built | null = null;
    for (let s = Number(process.env.SEED_FROM ?? 0); s < 30 + Number(process.env.SEED_FROM ?? 0) && !made; s++) {
      log(`  r${ci + 1}-${li + 1} seed ${s}`);
      const b = build(`r${ci + 1}-${li + 1}`, TITLES[ci]![li]!, 7919 * (ci + 1) + 131 * li + 100_003 * s, { ...ch.spec, par: [process.env.PAR_MIN ? Number(process.env.PAR_MIN) : ch.spec.par[0] + (li >= 2 ? 1 : 0), ch.spec.par[1]], ...(WANT ? { want: WANT, tiers: 'both' as const } : {}) }, ci + 1, li === 0 ? ch.teach : undefined, log);
      if (b && !seen.has(sig(b))) made = b;
    }
    if (!made) throw new Error(`could not build r${ci + 1}-${li + 1}`);
    seen.add(sig(made));
    levels.push(made);
  }
}
// Advanced puzzles for the daily rotation: harder settings from the later chapters.
const daily: Built[] = [];
if (merge) {
  for (const f of readdirSync(import.meta.dirname).filter((x) => /^\.realities-.*\.json$/.test(x))) {
    const j = JSON.parse(readFileSync(join(import.meta.dirname, f), 'utf8')) as { levels: Built[]; daily: Built[] };
    levels.push(...j.levels);
    daily.push(...j.daily);
  }
  // Parallel searchers may find the same level: keep one per id.
  const uniq = <T extends { id: string }>(xs: T[]) => xs.filter((x, i) => xs.findIndex((y) => y.id === x.id) === i);
  levels.splice(0, levels.length, ...uniq(levels));
  daily.splice(0, daily.length, ...uniq(daily));
  const order = (id: string) => id.split(/[-d]/).filter(Boolean).map((x) => x.padStart(3, '0')).join('');
  levels.sort((a, b) => order(a.id).localeCompare(order(b.id)));
  daily.sort((a, b) => Number(a.id.slice(3)) - Number(b.id.slice(3)));
  // Advertised secrets are the ones the stored witness reaches (re-derived, so engine changes stay in sync).
  for (const l of [...levels, ...daily]) l.secrets = simulate(l, replay(l, { slot: l.islands.map((i) => i.slot), rot: l.islands.map((i) => i.rot) }, l.solution), l.solution.length).secrets ?? [];
} else if (!only) {
  log('daily realities');
  const days = process.env.DAYS_LIST ? process.env.DAYS_LIST.split(',').map(Number) : DAILY_TITLES.map((_, i) => i);
  for (const d of days) {
    const ch = CHAPTERS[[1, 2, 3, 4, 5, 2, 5, 1, 3, 4, 2, 5, 3, 4][d]!]!;
    const spec: Spec = { ...ch.spec, scramble: [ch.spec.scramble[0] + 1, ch.spec.scramble[1] + 1], par: [Math.max(4, ch.spec.par[0]), ch.spec.par[1] + 1], difficulty: 4 };
    let made: Built | null = null;
    for (let s = Number(process.env.SEED_FROM ?? 0); s < 30 + Number(process.env.SEED_FROM ?? 0) && !made; s++) {
      log(`  rd-${d + 1} seed ${s}`);
      const b = build(`rd-${d + 1}`, DAILY_TITLES[d]!, 424_242 + 977 * d + 100_003 * s, spec, undefined, undefined, log);
      if (b && !seen.has(sig(b))) made = b;
    }
    if (!made) throw new Error(`could not build rd-${d + 1}`);
    seen.add(sig(made));
    daily.push(made);
  }
}
const out = { version: 1, chapters: CHAPTERS.map((c) => c.name), levels, daily };
const file = join(import.meta.dirname, '../../src/shared/puzzles/realities.json');
// Partial runs (ONLY=2 or ONLY=d) write a part file next to this script; MERGE=1 joins every part.
if (only || process.env.DAILY_ONLY) writeFileSync(join(import.meta.dirname, `.realities-${process.env.DAILY_ONLY ? `d${process.env.DAYS_LIST ?? ''}` : only!.join('')}${process.env.PART ?? ''}.json`), JSON.stringify(out));
else writeFileSync(file, JSON.stringify(out));
log(`wrote ${levels.length} levels + ${daily.length} daily`);
