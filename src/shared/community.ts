/**
 * community.ts: validation of player-made puzzles. Runs on the client (editor feedback) and on the
 * server (authoritative). A puzzle is accepted only with a solution that replays to a solved world
 * from a start that is not already solved, so nothing unsolvable reaches the library.
 */
import { ISLAND_TYPES } from './engine/islands';
import { parseMoves, replay } from './engine/moves';
import { initialState, simulate } from './engine/sim';
import type { Env, GeneratedPuzzle, IslandType, Move, Objective, PuzzleDef, Resource } from './engine/types';

export const COMMUNITY_LIMITS = { islands: [2, 18], slots: [3, 40], coord: 9, level: 2, solution: 40, title: 40 } as const;
const ENVS: Env[] = ['calm', 'drought', 'monsoon', 'heatwave'];
const PRODUCE: Resource[] = ['food', 'timber', 'minerals', 'electricity'];

export type CommunityResult = { ok: true; puzzle: GeneratedPuzzle; solution: Move[] } | { ok: false; error: string };

const clean = (s: unknown, max: number) =>
  typeof s === 'string' ? [...s].filter((ch) => ch.charCodeAt(0) >= 32 && ch !== '<' && ch !== '>').join('').replace(/\s+/g, ' ').trim().slice(0, max) : '';

function objective(o: unknown): Objective | null {
  if (typeof o !== 'object' || o === null) return null;
  const r = o as Record<string, unknown>;
  switch (r.kind) {
    case 'activate':
      return ISLAND_TYPES.includes(r.type as IslandType) ? { kind: 'activate', type: r.type as IslandType } : null;
    case 'harmony':
    case 'noScorch':
    case 'noFlood':
    case 'thrive':
    case 'par':
      return { kind: r.kind };
    case 'produce':
      return PRODUCE.includes(r.res as Resource) && Number.isInteger(r.n) && (r.n as number) >= 1 && (r.n as number) <= 10
        ? { kind: 'produce', res: r.res as Resource, n: r.n as number }
        : null;
    default:
      return null;
  }
}

export function validateCommunityPuzzle(raw: unknown, rawSolution: unknown, id = 'community'): CommunityResult {
  if (typeof raw !== 'object' || raw === null) return { ok: false, error: 'Malformed puzzle.' };
  const r = raw as Record<string, unknown>;
  const title = clean(r.title, COMMUNITY_LIMITS.title);
  if (title.length < 3) return { ok: false, error: 'Give the puzzle a title (3+ characters).' };
  const story = clean(r.story, 140);

  const slotsIn = Array.isArray(r.slots) ? r.slots : [];
  if (slotsIn.length < COMMUNITY_LIMITS.slots[0] || slotsIn.length > COMMUNITY_LIMITS.slots[1]) return { ok: false, error: 'Use between 3 and 40 slots.' };
  const pos = new Set<string>();
  const slots = [];
  for (const [i, s] of slotsIn.entries()) {
    const o = s as Record<string, unknown>;
    const x = Number(o.x);
    const z = Number(o.z);
    const level = Number(o.level ?? 0);
    if (![x, z, level].every(Number.isInteger) || x < 0 || z < 0 || x > COMMUNITY_LIMITS.coord || z > COMMUNITY_LIMITS.coord || level < 0 || level > COMMUNITY_LIMITS.level)
      return { ok: false, error: 'Slot out of bounds.' };
    const key = `${x},${z},${level}`;
    if (pos.has(key)) return { ok: false, error: 'Two slots share a position.' };
    pos.add(key);
    slots.push({ id: i, x, z, level });
  }

  const islandsIn = Array.isArray(r.islands) ? r.islands : [];
  if (islandsIn.length < COMMUNITY_LIMITS.islands[0] || islandsIn.length > COMMUNITY_LIMITS.islands[1]) return { ok: false, error: 'Use between 2 and 18 islands.' };
  const used = new Set<number>();
  const counts: Record<string, number> = {};
  const islands = [];
  for (const isl of islandsIn) {
    const o = isl as Record<string, unknown>;
    const type = o.type as IslandType;
    const slot = Number(o.slot);
    const rot = Number(o.rot);
    if (!ISLAND_TYPES.includes(type)) return { ok: false, error: 'Unknown island type.' };
    if (!Number.isInteger(slot) || slot < 0 || slot >= slots.length || used.has(slot)) return { ok: false, error: 'Each island needs its own slot.' };
    if (!Number.isInteger(rot) || rot < 0 || rot > 3) return { ok: false, error: 'Bad rotation.' };
    used.add(slot);
    islands.push({ id: `${type}${(counts[type] = (counts[type] ?? 0) + 1)}`, type, slot, rot, ...(o.fixed === true ? { fixed: true } : {}) });
  }
  if (!islands.some((i) => i.type === 'waterfall' || i.type === 'volcano')) return { ok: false, error: 'A world needs a waterfall or volcano as a source.' };

  const required = (Array.isArray(r.required) ? r.required : []).map(objective).filter((o): o is Objective => !!o && o.kind !== 'par');
  if (!required.length || required.length > 4) return { ok: false, error: 'Pick 1 to 4 goals.' };
  const optional = (Array.isArray(r.optional) ? r.optional : []).map(objective).filter((o): o is Objective => !!o).slice(0, 4);
  if (!optional.some((o) => o.kind === 'par')) optional.push({ kind: 'par' });
  const env = ENVS.includes(r.env as Env) ? (r.env as Env) : 'calm';

  const puzzle: PuzzleDef = {
    id,
    title,
    story: story || 'A world built by the community.',
    difficulty: islands.length >= 12 ? 4 : islands.length >= 8 ? 3 : islands.length >= 5 ? 2 : 1,
    hazards: r.hazards === true,
    slots,
    islands,
    required,
    optional,
    ...(env !== 'calm' ? { env } : {}),
  };

  const solution = parseMoves(rawSolution);
  if (!solution || !solution.length || solution.length > COMMUNITY_LIMITS.solution || solution.some((m) => m.t === 'wait'))
    return { ok: false, error: 'A solution of 1 to 40 moves is required.' };
  const start = initialState(puzzle);
  if (simulate(puzzle, start).solved) return { ok: false, error: 'The starting world is already restored. Scramble it first.' };
  let end;
  try {
    end = replay(puzzle, start, solution);
  } catch {
    return { ok: false, error: 'The solution contains an illegal move.' };
  }
  if (!simulate(puzzle, end, solution.length).solved) return { ok: false, error: 'The solution does not restore the world.' };
  return { ok: true, puzzle: { ...puzzle, par: solution.length, solutionCount: -1, stateCount: 0 }, solution };
}
