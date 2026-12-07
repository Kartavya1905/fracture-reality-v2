/**
 * generate-content.ts: builds and validates every shipped level.
 *
 *   npm run content            (writes src/shared/puzzles/content.json, ~10-20 min)
 *
 * 1. Topology + island mix per chapter spec (mechanics unlock chapter by chapter).
 * 2. A "designer" anneals placements/rotations toward a rich solved world (long chains,
 *    villages, beams, no scorch/flood).
 * 3. Objectives are read off that solved world, then it is scrambled with moves whose inverse is
 *    a known solution (so every level is solvable by construction; the inverse is replayed).
 * 4. Par: exact breadth-first search where it completes, otherwise the known solution length.
 * 5. Rejects duplicates (same island mix + topology + objectives) and trivially solved starts.
 * Campaign (60), daily (60 days, resumable), architect (10) and survival (8) sets are produced.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ISLANDS } from '../../src/shared/engine/islands';
import { applyMove, canonicalKey, replay } from '../../src/shared/engine/moves';
import { initialState, lastEvent, simulate } from '../../src/shared/engine/sim';
import { optimize, solve } from '../../src/shared/engine/solver';
import type { BoardState, Env, GeneratedPuzzle, IslandPlacement, IslandType, Move, Objective, PuzzleDef, Slot } from '../../src/shared/engine/types';
import { TUTORIAL, buildPuzzle } from '../../src/shared/puzzles/templates';

// ── RNG ─────────────────────────────────────────────────────────────────────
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

// ── 1. Specs ────────────────────────────────────────────────────────────────
type Topo = 'row' | 'rect' | 'holes' | 'L' | 'tiers' | 'gap';
type Spec = {
  recipes: Recipe[];
  count: [number, number];
  topo: Topo[];
  env: Env[];
  hazards: number; // probability
  scramble: [number, number];
  fixedExtra: number; // extra non-source anchors
  difficulty: 1 | 2 | 3 | 4;
};
type Recipe = IslandType[];
const WATER: Recipe[] = [['forest'], ['farmland'], ['desert'], ['forest', 'desert'], ['farmland', 'forest']];
const MILL: Recipe = ['watermill', 'farmland'];
const VILLAGE: Recipe = ['village', 'watermill', 'farmland'];
const THAW: Recipe = ['volcano', 'frozen', 'forest'];
const BEAM: Recipe = ['crystal', 'watermill', 'farmland'];

const CHAPTERS: { name: string; spec: Spec }[] = [
  { name: 'The Awakening', spec: { recipes: WATER, count: [3, 5], topo: ['row', 'rect', 'holes'], env: ['calm'], hazards: 0, scramble: [2, 4], fixedExtra: 0, difficulty: 1 } },
  { name: 'The Lost Kingdom', spec: { recipes: [...WATER, MILL, VILLAGE, VILLAGE], count: [4, 8], topo: ['rect', 'holes', 'L'], env: ['calm', 'calm', 'monsoon'], hazards: 0, scramble: [3, 5], fixedExtra: 0, difficulty: 2 } },
  { name: 'Fire and Frost', spec: { recipes: [...WATER, THAW, THAW, MILL, VILLAGE], count: [5, 9], topo: ['rect', 'holes', 'L'], env: ['calm', 'heatwave'], hazards: 0.5, scramble: [3, 6], fixedExtra: 1, difficulty: 2 } },
  { name: 'Mechanical Revolution', spec: { recipes: [...WATER, MILL, MILL, VILLAGE, VILLAGE, THAW], count: [7, 12], topo: ['tiers', 'rect', 'tiers'], env: ['calm', 'monsoon', 'drought'], hazards: 0.3, scramble: [4, 7], fixedExtra: 1, difficulty: 3 } },
  { name: 'The Quantum Realm', spec: { recipes: [...WATER, BEAM, BEAM, VILLAGE, MILL, THAW], count: [8, 14], topo: ['gap', 'gap', 'tiers'], env: ['calm', 'drought'], hazards: 0.3, scramble: [4, 8], fixedExtra: 2, difficulty: 3 } },
  { name: 'The Final Fracture', spec: { recipes: [...WATER, BEAM, VILLAGE, VILLAGE, THAW, MILL], count: [10, 18], topo: ['gap', 'tiers', 'holes', 'L'], env: ['drought', 'heatwave', 'monsoon', 'calm'], hazards: 0.5, scramble: [5, 9], fixedExtra: 3, difficulty: 4 } },
];

const TITLES = [
  ['First Light', 'Twin Streams', 'The Thirsty Dunes', 'Green Corridor', 'Dry Season', 'Fields of Dawn', 'Long Shadows', 'Oasis Road', 'Rain Debt', 'Waking Valley'],
  ['Crown of Mills', 'The Silent Square', 'Market Day', 'Flooded Fields', 'Lantern Street', 'River Court', 'Old Aqueduct', 'Harvest Bell', 'Kingdom Gate', 'The Returning King'],
  ['Ember Gate', 'Thaw Line', 'Ash and Ice', 'Glacier Steps', 'Steam Hollow', 'The Burning Edge', 'Cold Fire', 'Meltwater Run', 'Cinder Fields', 'Frost Crown'],
  ['Gearworks', 'Hanging Falls', 'Iron Terraces', 'Twin Wheels', 'The Upper Mill', 'Pressure Drop', 'Clockwork Town', 'Cascade Engine', 'Brass Valley', 'The Great Turbine'],
  ['First Beam', 'Across the Void', 'Prism Ferry', 'Split Horizon', 'Echo Spire', 'Lightbridge', 'The Far Shore', 'Quantum Harvest', 'Shard Lanes', 'Silent Signal'],
  ['Shatterpoint', 'Last Rivers', 'The Broken Crown', 'Faultline', 'Pale Sun', 'Long Night', 'Ember Exodus', 'World Seam', 'Final Flow', 'Reality Restored'],
];
const TEACH: Record<string, string> = {
  '1-1': 'Every island drinks: a forest takes 1 water and passes the rest on.',
  '1-3': 'The oasis needs 2 water. Count what is left after each island drinks.',
  '1-5': 'Farms grow food and pass the remaining water on.',
  '2-1': 'Water flowing through a watermill makes 1 power for every 2 water.',
  '2-3': 'Villages need water, power and food together.',
  '2-4': 'Monsoon: waterfalls run high. More than 4 water floods farms and villages.',
  '3-1': 'Volcanic heat melts a glacier, which releases 2 water.',
  '3-3': 'Heatwave: a volcano vent facing a forest, farm or village scorches it.',
  '4-1': 'Upper tiers pour water straight down and spill onto lower neighbours.',
  '4-4': 'Drought: every waterfall gives one unit less.',
  '5-1': 'A powered crystal beams what enters its relay terminal across gaps (max 2 units).',
  '6-1': 'Everything you have learned, all at once.',
};

// ── 2. Topology ─────────────────────────────────────────────────────────────
function topology(r: R, topo: Topo, n: number, block = false): Slot[] {
  const want = Math.ceil(n * (1.35 + r.next() * 0.3));
  const cells: [number, number, number][] = [];
  const w = Math.max(block && topo === 'gap' ? 6 : 3, Math.min(6, Math.round(Math.sqrt(want * 1.4))));
  const h = Math.max(block ? 3 : 1, Math.ceil(want / w));
  if (topo === 'row') for (let x = 0; x < Math.max(n + 1, 3); x++) cells.push([x, 0, 0]);
  else if (topo === 'gap') {
    const lw = Math.max(2, Math.floor(w / 2));
    const gap = r.int(1, 2);
    for (let z = 0; z < h; z++) for (let x = 0; x < lw; x++) cells.push([x, z, 0]);
    for (let z = 0; z < h; z++) for (let x = 0; x < lw; x++) cells.push([lw + gap + x, z, 0]);
  } else {
    for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) cells.push([x, z, 0]);
    if (topo === 'holes') for (let k = r.int(1, 2); k > 0 && cells.length > n + 2; k--) cells.splice(r.int(0, cells.length - 1), 1);
    if (topo === 'L') for (let z = Math.ceil(h / 2); z < h; z++) for (let x = Math.ceil(w / 2); x < w; x++) {
      const i = cells.findIndex((c) => c[0] === x && c[1] === z);
      if (i >= 0 && cells.length > n + 2) cells.splice(i, 1);
    }
    if (topo === 'tiers') {
      const tz = r.int(0, Math.max(0, h - 1));
      const len = Math.min(w, r.int(2, 3));
      for (let x = 0; x < len; x++) cells.push([x, tz, 1]);
    }
  }
  while (cells.length < n + 1) cells.push([cells.length, h, 0]);
  return cells.map(([x, z, level], id) => ({ id, x, z, level }));
}

// ── 3. Designer (simulated annealing over placements) ───────────────────────
const WEIGHT: Record<IslandType, number> = { waterfall: 0, volcano: 0, forest: 2, farmland: 3, desert: 4, frozen: 3, watermill: 4, village: 10, crystal: 7 };
function quality(p: PuzzleDef, s: BoardState): number {
  const r = simulate(p, s);
  let q = 0;
  for (const [i, isl] of p.islands.entries()) {
    const st = r.islands[isl.id]!;
    if (st.active) q += WEIGHT[isl.type] + (st.thriving ? 6 : 0);
    if (st.scorched || st.flooded) q -= 4;
    const met = st.inputs.filter((f) => f.need > 0 && f.have >= f.need).length;
    q += st.inputs.reduce((a, f) => a + Math.min(f.have, f.need) * 0.3, 0) + (isl.type === 'village' || isl.type === 'crystal' ? met * 2.5 : 0);
    void i;
  }
  q += r.links.filter((l) => l.amount > 0).length * 0.5;
  return q;
}

/**
 * A village draws water (W), power (N) and food (E) from three sides, and islands only pass water
 * straight through, so it needs three separate water lines. This verified 3x3 kernel lights one:
 * [dx, dz, type, rot] relative to the block's corner (see tests/content.test.ts).
 */
const VILLAGE_KERNEL: [number, number, IslandType, number][] = [
  [2, 2, 'waterfall', 2], [2, 0, 'waterfall', 1], [0, 1, 'waterfall', 3], [1, 0, 'watermill', 1], [2, 1, 'farmland', 2], [1, 1, 'village', 0],
];
function kernelSeed(r: R, p: PuzzleDef): BoardState | null {
  if (!p.islands.some((i) => i.type === 'village')) return null;
  const at = new Map(p.slots.map((s) => [`${s.x},${s.z},${s.level}`, s.id]));
  const corners = p.slots.filter((c) => VILLAGE_KERNEL.every(([dx, dz]) => at.has(`${c.x + dx},${c.z + dz},${c.level}`)));
  if (!corners.length) return null;
  const c = r.pick(corners);
  const slot = p.islands.map(() => -1);
  const rot = p.islands.map(() => r.int(0, 3));
  for (const [dx, dz, type, k] of VILLAGE_KERNEL) {
    const i = p.islands.findIndex((isl, idx) => isl.type === type && slot[idx] === -1);
    if (i < 0) return null;
    slot[i] = at.get(`${c.x + dx},${c.z + dz},${c.level}`)!;
    rot[i] = k;
  }
  const free = p.slots.map((s) => s.id).filter((id) => !slot.includes(id));
  slot.forEach((v, i) => {
    if (v === -1) slot[i] = free.splice(r.int(0, free.length - 1), 1)[0]!;
  });
  return { slot, rot };
}

function design(r: R, p: PuzzleDef, iters: number): BoardState {
  let best: BoardState = initialState(p);
  let bestQ = -Infinity;
  const seed = kernelSeed(r, p);
  for (let restart = 0; restart < 5; restart++) {
    const slots = p.slots.map((s) => s.id);
    for (let i = slots.length - 1; i > 0; i--) {
      const j = r.int(0, i);
      [slots[i], slots[j]] = [slots[j]!, slots[i]!];
    }
    let cur: BoardState = seed && restart < 3 ? { slot: [...seed.slot], rot: [...seed.rot] } : { slot: p.islands.map((_, i) => slots[i]!), rot: p.islands.map(() => r.int(0, 3)) };
    if (restart === 0 && seed) {
      best = { slot: [...seed.slot], rot: [...seed.rot] };
      bestQ = quality(p, best);
    }
    let curQ = quality(p, cur);
    for (let t = 0; t < iters; t++) {
      const temp = 2.5 * (1 - t / iters) + 0.05;
      const nx: BoardState = { slot: [...cur.slot], rot: [...cur.rot] };
      const i = r.int(0, p.islands.length - 1);
      if (r.next() < 0.5) nx.rot[i] = (nx.rot[i]! + r.int(1, 3)) % 4;
      else {
        const target = r.pick(p.slots).id;
        const j = nx.slot.indexOf(target);
        if (j >= 0) nx.slot[j] = nx.slot[i]!;
        nx.slot[i] = target;
      }
      const q = quality(p, nx);
      if (q >= curQ || r.next() < Math.exp((q - curQ) / temp)) {
        cur = nx;
        curQ = q;
        if (q > bestQ) {
          bestQ = q;
          best = { slot: [...nx.slot], rot: [...nx.rot] };
        }
      }
    }
  }
  return best;
}

// ── 4. Objectives from the solved world ─────────────────────────────────────
const PRIORITY: IslandType[] = ['village', 'crystal', 'desert', 'watermill', 'frozen', 'farmland', 'forest'];
function objectives(p: PuzzleDef, s: BoardState, r: R): { required: Objective[]; optional: Objective[] } | null {
  const res = simulate(p, s);
  const types = PRIORITY.filter((t) => p.islands.some((i) => i.type === t));
  const fully = types.filter((t) => p.islands.every((i) => i.type !== t || res.islands[i.id]!.active));
  if (!fully.length) return null;
  const allActive = Object.values(res.islands).every((i) => i.active);
  const nReq = Math.min(fully.length, p.islands.length >= 9 ? 4 : p.islands.length >= 6 ? 3 : 2);
  let required: Objective[] = fully.slice(0, nReq).map((type) => ({ kind: 'activate', type }));
  const optional: Objective[] = [];
  if (allActive && (p.islands.length >= 8 || r.next() < 0.35)) required = [{ kind: 'harmony' }];
  else if (allActive) optional.push({ kind: 'harmony' });
  else {
    const extra = fully.slice(nReq)[0];
    if (extra) optional.push({ kind: 'activate', type: extra });
  }
  if (p.islands.some((i) => i.type === 'village') && Object.values(res.islands).some((i) => i.thriving)) {
    if (p.islands.filter((i) => i.type === 'village').every((i) => res.islands[i.id]!.thriving)) optional.push({ kind: 'thrive' });
  }
  if ((p.hazards || p.env === 'heatwave') && p.islands.some((i) => i.type === 'volcano') && !Object.values(res.islands).some((i) => i.scorched)) required.push({ kind: 'noScorch' });
  if (p.env === 'monsoon' && !Object.values(res.islands).some((i) => i.flooded)) optional.push({ kind: 'noFlood' });
  if (optional.length < 2) {
    const prod = (['food', 'timber', 'minerals', 'electricity'] as const).find((x) => (res.produced[x] ?? 0) >= 2);
    if (prod) optional.push({ kind: 'produce', res: prod, n: res.produced[prod]! });
  }
  optional.push({ kind: 'par' });
  void r;
  return { required, optional };
}

// ── 5. Scramble with a known inverse ────────────────────────────────────────
function scramble(r: R, p: PuzzleDef, solved: BoardState, k: number): { start: BoardState; solution: Move[] } | null {
  let s: BoardState = { slot: [...solved.slot], rot: [...solved.rot] };
  const inverse: Move[] = [];
  const movable = p.islands.map((i, idx) => (i.fixed ? -1 : idx)).filter((i) => i >= 0);
  if (!movable.length) return null;
  for (let step = 0; step < k; step++) {
    const i = r.pick(movable);
    const from = s.slot[i]!;
    if (r.next() < 0.45) {
      s.rot[i] = (s.rot[i]! + 3) % 4; // counter-clockwise: undone by one clockwise rotation
      inverse.push({ t: 'rot', s: from });
    } else {
      const cands = p.slots.map((x) => x.id).filter((id) => id !== from && !p.islands[s.slot.indexOf(id)]?.fixed);
      if (!cands.length) continue;
      const to = r.pick(cands);
      const j = s.slot.indexOf(to);
      s = { slot: [...s.slot], rot: [...s.rot] };
      s.slot[i] = to;
      if (j >= 0) s.slot[j] = from;
      inverse.push({ t: 'swap', a: to, b: from });
    }
  }
  return { start: s, solution: inverse.reverse() };
}

// ── 6. Build one level ──────────────────────────────────────────────────────
type Built = GeneratedPuzzle & { exact: boolean; solution: Move[] };
function mixFor(r: R, spec: Spec, n: number, must: IslandType[]): IslandType[] {
  const out: IslandType[] = [...must];
  while (out.length < n) for (const t of r.pick(spec.recipes)) if (out.length < n) out.push(t);
  const consumers = out.filter((t) => t !== 'volcano' && t !== 'waterfall').length;
  // Villages draw water, power and food from three sides, so they need a second water source.
  const falls = Math.max(out.includes('village') ? 3 : 1, Math.round(consumers / 4));
  const all = [...Array(falls).fill('waterfall'), ...out];
  // Keep every must type even if that means a slightly larger world.
  return all.slice(0, Math.max(n, falls + must.length, falls + 2));
}

function build(id: string, title: string, seed: number, spec: Spec, n: number, must: IslandType[], opts: { maxNodes: number; enumerate?: boolean; chapter?: number; teach?: string; minPar?: number }): Built | null {
  const r = rng(seed);
  for (let attempt = 0; attempt < 16; attempt++) {
    const env = r.pick(spec.env);
    const hazards = r.next() < spec.hazards;
    const types = mixFor(r, spec, n, must);
    const slots = topology(r, r.pick(spec.topo.filter((t) => !types.includes('village') || t !== 'row')), types.length, types.includes('village'));
    const counts: Record<string, number> = {};
    const islands: IslandPlacement[] = types.map((type, i) => ({ id: `${type}${(counts[type] = (counts[type] ?? 0) + 1)}`, type, slot: i, rot: 0 }));
    const p: PuzzleDef = { id, title, story: '', difficulty: spec.difficulty, hazards, slots, islands, required: [], optional: [], ...(env !== 'calm' ? { env } : {}) };
    const solved = design(r, p, 900 + types.length * 160);
    const solvedSim = simulate(p, solved);
    if (must.some((t) => !p.islands.some((isl, i) => isl.type === t && solvedSim.islands[isl.id]!.active && i >= 0))) continue;
    const obj = objectives(p, solved, r);
    if (!obj) continue;
    p.required = obj.required;
    p.optional = obj.optional;
    // Anchor sources (and a few more in later chapters) where the designer put them.
    let extra = spec.fixedExtra;
    p.islands.forEach((isl, i) => {
      isl.slot = solved.slot[i]!;
      isl.rot = solved.rot[i]!;
      if (ISLANDS[isl.type].source) isl.fixed = true;
      else if (extra > 0 && r.next() < 0.3) {
        isl.fixed = true;
        extra--;
      }
    });
    if (!simulate(p, solved).solved) continue;
    const sc = scramble(r, p, solved, r.int(...spec.scramble));
    if (!sc) continue;
    if (simulate(p, sc.start).solved) continue;
    p.islands.forEach((isl, i) => {
      isl.slot = sc.start.slot[i]!;
      isl.rot = sc.start.rot[i]!;
    });
    // Verify the known solution by replay. Its length bounds par from above, so skip the search if it is already too short.
    if (!simulate(p, replay(p, sc.start, sc.solution)).solved) continue;
    if (sc.solution.length < (opts.minPar ?? 1)) continue;
    const bfs = solve(p, sc.start, { maxNodes: opts.maxNodes, enumerate: !!opts.enumerate });
    const exact = bfs.par > 0;
    const par = exact ? bfs.par : sc.solution.length;
    if (par < (opts.minPar ?? 1)) continue;
    p.story = storyFor(p);
    return {
      ...p,
      ...(opts.chapter !== undefined ? { chapter: opts.chapter } : {}),
      ...(opts.teach ? { teach: opts.teach } : {}),
      par,
      solutionCount: opts.enumerate && bfs.exhausted ? bfs.solutions.size : -1,
      stateCount: bfs.explored,
      exact,
      solution: exact ? bfs.path : sc.solution,
    };
  }
  return null;
}

const PHRASE: Partial<Record<IslandType, string>> = {
  village: 'light the village',
  crystal: 'wake the crystal spire',
  desert: 'bring the oasis back',
  watermill: 'turn the mill',
  frozen: 'thaw the glacier',
  farmland: 'green the fields',
  forest: 'regrow the forest',
};
function storyFor(p: PuzzleDef): string {
  const goals = p.required.flatMap((o) => (o.kind === 'activate' && PHRASE[o.type] ? [PHRASE[o.type]!] : []));
  const env = p.env === 'drought' ? 'Drought: the falls run thin. ' : p.env === 'monsoon' ? 'Monsoon: the falls run high, so watch for floods. ' : p.env === 'heatwave' ? 'Heatwave: vents scorch what they face. ' : '';
  const s = goals.length > 1 ? `${goals.slice(0, -1).join(', ')} and ${goals.at(-1)}` : (goals[0] ?? 'restore the world');
  return `${env}${s[0]!.toUpperCase()}${s.slice(1)}.`;
}

// ── 7. Sets ─────────────────────────────────────────────────────────────────
const sig = (p: PuzzleDef) =>
  [p.islands.map((i) => i.type).sort().join(','), p.slots.map((s) => `${s.x},${s.z},${s.level}`).join(';'), JSON.stringify(p.required)].join('|');
const strip = ({ solution, exact, ...rest }: Built) => ({ ...rest, exact, solution }); // keep solution for tests
const t0 = Date.now();
const seen = new Set<string>();
const log = (m: string) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${m}`);

const MUST: IslandType[][] = [[], ['watermill'], ['volcano', 'frozen'], [], ['crystal'], ['crystal', 'volcano']];
const CACHE = join(import.meta.dirname, '.campaign-cache.json');
const campaign: ReturnType<typeof strip>[] = process.env.REUSE === '1' && existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, 'utf8')) : [];
for (const l of campaign) seen.add(sig(l));
if (campaign.length) log(`campaign: reused ${campaign.length} cached levels`);
CHAPTERS.forEach((ch, c) => {
  if (campaign.length >= 60) return;
  for (let l = 0; l < 10; l++) {
    const [lo, hi] = ch.spec.count;
    const n = Math.round(lo + ((hi - lo) * l) / 9);
    const must = [...MUST[c]!];
    if (c === 1 && l >= 2) must.push('village');
    if (c === 3 && l >= 3) must.push('village', 'watermill');
    const teach = TEACH[`${c + 1}-${l + 1}`];
    // Teaching levels force their condition.
    const spec: Spec = { ...ch.spec, env: c === 1 && l === 3 ? ['monsoon'] : c === 2 && l === 2 ? ['heatwave'] : c === 3 && l === 3 ? ['drought'] : ch.spec.env, topo: c === 3 && l === 0 ? ['tiers'] : ch.spec.topo };
    let made: Built | null = null;
    const minPar = [1, 2, 3, 3, 4, 4][c]! + (l >= 5 ? 1 : 0) + (l === 0 ? -1 : 0);
    for (let k = 0; k < 12 && !made; k++) {
      // Fallbacks: one more island after 4 tries, drop the last chapter-specific must after 8.
      const kn = n + (k >= 4 ? 1 : 0);
      const km = k >= 8 && must.length > MUST[c]!.length ? must.slice(0, -1) : must;
      const b = build(`c${c + 1}-${l + 1}`, TITLES[c]![l]!, 1000 * (c + 1) + l * 37 + k * 7919, spec, kn, km, { maxNodes: kn <= 8 ? 250_000 : 60_000, chapter: c + 1, minPar: Math.max(1, minPar - (k >= 6 ? 1 : 0)), ...(teach ? { teach } : {}) });
      if (b && !seen.has(sig(b))) made = b;
    }
    if (!made) throw new Error(`could not build c${c + 1}-${l + 1}`);
    seen.add(sig(made));
    campaign.push(strip(made));
    log(`campaign ${made.id} ${made.title}: ${made.islands.length} islands, par ${made.par}${made.exact ? '' : ' (known solution)'}, ${made.required.map((o) => o.kind + ('type' in o ? ':' + o.type : '')).join(' ')}`);
  }
});

writeFileSync(CACHE, JSON.stringify(campaign));
const DAILY_DAYS = Number(process.env.DAYS ?? 60); // resumable: REUSE=1 DAYS=120 extends the set
const DCACHE = join(import.meta.dirname, '.daily-cache.json');
const daily: ReturnType<typeof strip>[] = process.env.REUSE === '1' && existsSync(DCACHE) ? (JSON.parse(readFileSync(DCACHE, 'utf8')) as ReturnType<typeof strip>[]).slice(0, DAILY_DAYS) : [];
for (const l of daily) seen.add(sig(l));
if (daily.length) log(`daily: reused ${daily.length} cached days`);
const ADJ = ['Amber', 'Silent', 'Hollow', 'Gilded', 'Drowned', 'Ashen', 'Verdant', 'Shattered', 'Frozen', 'Hidden', 'Crimson', 'Sunken', 'Whispering', 'Iron', 'Lantern', 'Mirror', 'Wandering', 'Broken', 'Golden', 'Starlit'];
const NOUN = ['Delta', 'Terraces', 'Crossing', 'Basin', 'Spires', 'Hollow', 'Gardens', 'Causeway', 'Reach', 'Steppes', 'Archipelago', 'Valley', 'Cradle', 'Rift', 'Harbor', 'Highlands', 'Weir', 'Orchard', 'Plateau', 'Meridian'];
for (let d = daily.length; d < DAILY_DAYS; d++) {
  const r = rng(77_000 + d * 131);
  const weekday = [2, 1, 2, 2, 3, 3, 4][d % 7]! as 1 | 2 | 3 | 4; // EPOCH 2026-12-01 is a Tuesday
  const ch = weekday === 1 ? r.int(0, 1) : weekday === 2 ? r.int(1, 2) : weekday === 3 ? r.int(2, 4) : r.int(3, 5);
  const base = CHAPTERS[ch]!.spec;
  const spec: Spec = { ...base, count: [Math.min(base.count[0], 6), Math.min(base.count[1], 8)], scramble: [Math.min(base.scramble[0], 5), Math.min(base.scramble[1], 7)], difficulty: weekday, fixedExtra: Math.min(base.fixedExtra, 1) };
  const n = r.int(...spec.count);
  let made: Built | null = null;
  for (let k = 0; k < 8 && !made; k++) {
    // Exact par (and a full solution count) is preferred; after 3 tries a replay-verified known solution is accepted.
    const b = build(`d${d + 1}`, `The ${r.pick(ADJ)} ${r.pick(NOUN)}`, 500_000 + d * 977 + k * 31, spec, k < 3 ? n : Math.min(n, 6), MUST[ch]!.slice(0, 1), { maxNodes: 120_000, enumerate: true, minPar: k < 6 ? weekday + 1 : 2 });
    if (b && (b.exact || k >= 3) && !seen.has(sig(b))) made = b;
  }
  if (!made) throw new Error(`could not build daily ${d + 1}`);
  seen.add(sig(made));
  daily.push(strip(made));
  writeFileSync(DCACHE, JSON.stringify(daily));
  log(`daily ${d + 1}: ${made.title} (${made.islands.length} islands, par ${made.par}, ${made.solutionCount} solutions)`);
}

// Architect: small rich worlds, a move budget, optimal prosperity by exhaustive search.
const architect: (ReturnType<typeof strip> & { best: number; bestExact: boolean })[] = [];
const ARCH_TITLES = ['Garden Plan', 'Mill Town', 'River Ledger', 'The Oasis Ring', 'Ember Works', 'Three Wheels', 'Prism Market', 'High Water', 'Cold Forge', 'Grand Design'];
for (let a = 0; a < 10; a++) {
  const ch = Math.min(5, Math.floor(a / 2) + 1);
  const base = CHAPTERS[ch]!.spec;
  const spec: Spec = { ...base, count: [5, 7], scramble: [4, 6], fixedExtra: 0 };
  let made: (Built & { best: number; bestExact: boolean }) | null = null;
  for (let k = 0; k < 10 && !made; k++) {
    const b = build(`a${a + 1}`, ARCH_TITLES[a]!, 900_000 + a * 613 + k * 17, spec, 5 + (a % 3), MUST[ch]!.slice(0, 1), { maxNodes: 20_000 });
    if (!b) continue;
    const p: PuzzleDef = { ...b, mode: 'architect', budget: a < 5 ? 3 : 4, required: b.required.filter((o) => o.kind === 'noScorch'), optional: [] };
    const o = optimize(p, initialState(p), 500_000);
    if (o.best <= simulate(p, initialState(p)).prosperity + 3) continue;
    made = { ...b, ...p, story: `Build the most prosperous world you can in ${p.budget} moves.`, best: o.best, bestExact: o.exhausted, solution: o.path, par: p.budget! };
  }
  if (!made) throw new Error(`could not build architect ${a + 1}`);
  architect.push({ ...strip(made), best: made.best, bestExact: made.bestExact });
  log(`architect ${made.id}: budget ${made.budget}, best prosperity ${made.best}${made.bestExact ? '' : ' (best found)'}`);
}

// Survival: islands stand on slots that will crumble; evacuate and still restore the world.
const survival: ReturnType<typeof strip>[] = [];
const SURV_TITLES = ['Crumbling Shore', 'The Falling Mill', 'Sinking Fields', 'Last Village', 'Ember Collapse', 'Riftwalk', 'Hold the Line', 'Edge of Nothing'];
for (let v = 0; v < 8; v++) {
  const ch = Math.min(5, Math.floor(v / 2) + 1);
  const r = rng(1_300_000 + v * 71);
  const base = CHAPTERS[ch]!.spec;
  let made: Built | null = null;
  for (let k = 0; k < 30 && !made; k++) {
    const b = build(`s${v + 1}`, SURV_TITLES[v]!, 1_200_000 + v * 401 + k * 23, { ...base, count: [4, 6], scramble: [1, 2], fixedExtra: 0, topo: ['rect', 'holes'] }, 4 + (v % 3), MUST[ch]!.slice(0, 1), { maxNodes: 5_000 });
    if (!b) continue;
    // The solved positions of every island must survive; doom 2-4 other slots, some under islands now.
    const solvedState = replay(b, initialState(b), b.solution);
    const keep = new Set(solvedState.slot);
    const doomable = b.slots.map((s) => s.id).filter((id) => !keep.has(id));
    if (doomable.length < 2) continue;
    const doomed = doomable.sort(() => r.next() - 0.5).slice(0, Math.min(4, doomable.length));
    // Put movable islands onto doomed slots in the start state.
    const start = initialState(b);
    let placed = 0;
    for (const sl of doomed) {
      const i = start.slot.findIndex((s, idx) => !b.islands[idx]!.fixed && !doomed.includes(s) && r.next() < 0.7);
      if (i < 0) continue;
      const occ = start.slot.indexOf(sl);
      if (occ >= 0) continue;
      start.slot[i] = sl;
      placed++;
    }
    if (!placed) continue;
    const events = doomed.map((slot, idx) => ({ move: 2 + idx * 2, slot }));
    const p: PuzzleDef = {
      ...b,
      islands: b.islands.map((isl, i) => ({ ...isl, slot: start.slot[i]!, rot: start.rot[i]! })),
      mode: 'survival',
      events,
      required: [...b.required, { kind: 'survive' }],
      optional: [{ kind: 'harmony' }, { kind: 'par' }],
      story: `The edges are crumbling. ${b.story} Get every island off the cracked ground first.`,
    };
    if (simulate(p, initialState(p), lastEvent(p)).solved) continue;
    const s = solve(p, initialState(p), { maxNodes: 300_000 });
    if (s.par < 0) continue;
    made = { ...b, ...p, par: s.par, exact: true, solution: s.path, stateCount: s.explored };
  }
  if (!made) throw new Error(`could not build survival ${v + 1}`);
  survival.push(strip(made));
  log(`survival ${made.id}: ${made.events!.length} crumbles, par ${made.par}`);
}

const tutorial = (() => {
  const p = buildPuzzle(TUTORIAL);
  const sv = solve(p, initialState(p));
  if (sv.par < 1) throw new Error('tutorial unsolvable');
  return { ...p, par: sv.par, solutionCount: 1, stateCount: sv.explored, exact: true, solution: sv.path };
})();

const out = { version: 2, tutorial, chapters: CHAPTERS.map((c) => c.name), campaign, daily, architect, survival };
writeFileSync(join(import.meta.dirname, '..', '..', 'src', 'shared', 'puzzles', 'content.json'), JSON.stringify(out));
log(`wrote content.json: ${campaign.length} campaign, ${daily.length} daily, ${architect.length} architect, ${survival.length} survival`);
void canonicalKey;
void applyMove;
