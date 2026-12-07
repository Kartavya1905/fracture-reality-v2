/**
 * modes.ts: server logic for campaign, architect, survival, the personal world and the community
 * library. Everything is verified by replaying moves on the shared engine; nothing the client
 * reports about the outcome is trusted.
 */
import { validateCommunityPuzzle } from '../../shared/community';
import { canonicalKey, encodeState, parseMoves, replay, shortHash } from '../../shared/engine/moves';
import { initialState, simulate } from '../../shared/engine/sim';
import type { GeneratedPuzzle } from '../../shared/engine/types';
import { ISLAND_TYPES } from '../../shared/engine/islands';
import {
  WORLD_MAX,
  WORLD_SLOTS,
  VARIANTS,
  architectStars,
  levelUnlocked,
  realityUnlocked,
  starsFor,
  unlockedFragments,
  unlockedVariants,
  type Variant,
  type WorldPiece,
} from '../../shared/progression';
import { ARCHITECT, CAMPAIGN, REALITIES, SIGNATURE, SURVIVAL, dailyPuzzle, type Level } from '../../shared/puzzles/daily';
import { GameError, SCHEMA, type Store } from './game';
import type { CommunityEntry, CommunityMeta, Discovery, LevelKind, LevelRecord, LevelResult, Profile } from '../../shared/api';
export type { LevelKind } from '../../shared/api';

const k = {
  user: (u: string) => `${SCHEMA}:user:${u}`,
  levels: (u: string) => `${SCHEMA}:lv:${u}`,
  world: (u: string) => `${SCHEMA}:world:${u}`,
  archLb: (id: string) => `${SCHEMA}:alb:${id}`,
  cpIndex: () => `${SCHEMA}:cp:index`,
  cp: (id: string) => `${SCHEMA}:cp:${id}`,
  cpStats: (id: string) => `${SCHEMA}:cp:${id}:stats`,
  cpDone: (id: string) => `${SCHEMA}:cp:${id}:done`,
  cpLb: (id: string) => `${SCHEMA}:cp:${id}:lb`,
  cpDisc: (id: string) => `${SCHEMA}:cp:${id}:disc`,
  cpQuota: (u: string, day: string) => `${SCHEMA}:cpq:${u}:${day}`,
  cpSeq: () => `${SCHEMA}:cp:seq`,
  /** Secrets a player has found (field = discovery id). */
  secrets: (u: string) => `${SCHEMA}:sec:${u}`,
  /** First discoverer of each secret in the whole community (hSetNX: exactly one winner). */
  secretFirst: () => `${SCHEMA}:sec:first`,
};
export const MODE_KEYS = k;
export const COMMUNITY_DAILY_QUOTA = 5;

const SETS: Record<LevelKind, readonly Level[]> = { campaign: CAMPAIGN, architect: ARCHITECT, survival: SURVIVAL, realities: [SIGNATURE, ...REALITIES] };
const prefix: Record<LevelKind, string> = { campaign: 'c', architect: 'a', survival: 's', realities: 'r' };

async function records(store: Store, userId: string): Promise<Record<string, LevelRecord>> {
  const raw = await store.hGetAll(k.levels(userId));
  const out: Record<string, LevelRecord> = {};
  for (const [id, v] of Object.entries(raw)) {
    try {
      out[id] = JSON.parse(v) as LevelRecord;
    } catch {
      /* ignore corrupt entries */
    }
  }
  return out;
}

// ── Profile ─────────────────────────────────────────────────────────────────

export async function getProfile(store: Store, userId: string | null): Promise<Profile> {
  if (!userId) return { levels: {}, campaignStars: 0, fragments: unlockedFragments(0, 0), variants: ['classic'], world: [], daily: { total: 0, streak: 0, bestStreak: 0 } };
  const [levels, user, worldRaw, secrets, finders] = await Promise.all([records(store, userId), store.hGetAll(k.user(userId)), store.get(k.world(userId)), store.hGetAll(k.secrets(userId)), store.hGetAll(k.secretFirst())]);
  const done = new Set(Object.keys(levels).filter((id) => id.startsWith('c') && levels[id]!.stars > 0));
  const campaignStars = Object.entries(levels).reduce((a, [id, r]) => a + (id.startsWith('c') ? r.stars : 0), 0);
  const daily = { total: Number(user.total ?? 0) || 0, streak: Number(user.streak ?? 0) || 0, bestStreak: Number(user.bestStreak ?? 0) || 0 };
  let world: WorldPiece[];
  try {
    world = worldRaw ? (JSON.parse(worldRaw) as WorldPiece[]) : [];
  } catch {
    world = [];
  }
  return {
    levels,
    campaignStars,
    fragments: unlockedFragments(done.size, daily.total),
    variants: unlockedVariants({ dailyTotal: daily.total, bestStreak: daily.bestStreak, campaignDone: done, campaignStars }),
    world,
    daily,
    secrets: Object.keys(secrets).sort(),
    firstFinders: finders,
  };
}

// ── Campaign / survival / architect completion ──────────────────────────────

export async function completeLevel(store: Store, userId: string, name: string, kind: LevelKind, id: string, rawMoves: unknown): Promise<LevelResult> {
  const level = SETS[kind]?.find((l) => l.id === id);
  if (!level || !id.startsWith(prefix[kind])) throw new GameError('not-found', 'Unknown level.');
  const moves = parseMoves(rawMoves);
  if (!moves) throw new GameError('bad-request', 'Malformed moves.');
  const before = await getProfile(store, userId);
  if (kind === 'campaign') {
    const done = new Set(Object.keys(before.levels).filter((x) => before.levels[x]!.stars > 0));
    if (!levelUnlocked(id, done)) throw new GameError('forbidden', 'That level is still locked.');
  }
  if (kind === 'realities') {
    const done = new Set(Object.keys(before.levels).filter((x) => before.levels[x]!.stars > 0));
    if (!realityUnlocked(id, done)) throw new GameError('forbidden', 'That level is still locked.');
  }
  let end;
  try {
    end = replay(level, initialState(level), moves);
  } catch {
    throw new GameError('bad-request', 'Illegal move sequence.');
  }
  const sim = simulate(level, end, moves.length, level.par);
  if (!sim.solved) throw new GameError('unsolved', 'That world is not restored yet.');

  let stars: number;
  let value: number | undefined;
  if (kind === 'architect') {
    value = sim.prosperity;
    stars = architectStars(value, level.best ?? value);
  } else stars = starsFor(level, sim, moves.length);

  const prev = before.levels[id];
  const better =
    !prev ||
    stars > prev.stars ||
    (kind === 'architect' ? (value ?? 0) > (prev.value ?? 0) : stars === prev.stars && moves.length < prev.moves);
  const rec: LevelRecord = better ? { stars, moves: moves.length, ...(value !== undefined ? { value } : {}) } : prev!;
  if (better) await store.hSet(k.levels(userId), { [id]: JSON.stringify({ ...rec, stars: Math.max(stars, prev?.stars ?? 0) }) });

  let rank: number | undefined;
  if (kind === 'architect' && value !== undefined) {
    const cur = await store.zRange(k.archLb(id), 0, -1, { by: 'rank' });
    const mine = cur.find((m) => m.member === `${userId}|${name}`);
    if (!mine || mine.score < value) await store.zAdd(k.archLb(id), { member: `${userId}|${name}`, score: value });
    const r = await store.zRank(k.archLb(id), `${userId}|${name}`);
    const total = await store.zCard(k.archLb(id));
    rank = r === null || r === undefined ? undefined : total - r;
  }
  const discoveries = await recordSecrets(store, userId, name, sim.secrets ?? []);
  const after = await getProfile(store, userId);
  const newFragments = diff(after.fragments, before.fragments);
  return { kind, id, stars, best: after.levels[id] ?? rec, improved: better, ...(value !== undefined ? { value } : {}), ...(rank ? { rank } : {}), newFragments, ...(discoveries.length ? { discoveries } : {}) };
}

/**
 * Secret discoveries come only from the server's own simulation of a verified, solved replay. A player's
 * first sighting is recorded with hSetNX, and so is the community's first finder: concurrent completions
 * race on one Redis field and exactly one wins.
 */
export async function recordSecrets(store: Store, userId: string, name: string, secrets: readonly string[]): Promise<Discovery[]> {
  const out: Discovery[] = [];
  for (const id of secrets) {
    const mine = (await store.hSetNX(k.secrets(userId), id, String(Date.now()))) === 1;
    if (!mine) continue;
    const first = (await store.hSetNX(k.secretFirst(), id, name)) === 1;
    const finder = first ? name : ((await store.hGet(k.secretFirst(), id)) ?? undefined);
    out.push({ id, first, ...(finder ? { finder } : {}) });
  }
  return out;
}

function diff(a: string[], b: string[]): string[] {
  const left = [...b];
  const out: string[] = [];
  for (const x of a) {
    const i = left.indexOf(x);
    if (i >= 0) left.splice(i, 1);
    else out.push(x);
  }
  return out;
}

export async function architectLeaders(store: Store, id: string, n = 10): Promise<{ name: string; value: number }[]> {
  const rows = await store.zRange(k.archLb(id), 0, n - 1, { by: 'rank', reverse: true });
  return rows.map((r) => ({ name: r.member.split('|')[1] ?? 'someone', value: r.score }));
}

// ── Personal world ──────────────────────────────────────────────────────────
/** Validates a layout against the player's unlocked fragments and variants, then stores it. */
export async function saveWorld(store: Store, userId: string, raw: unknown): Promise<WorldPiece[]> {
  if (!Array.isArray(raw) || raw.length > WORLD_MAX) throw new GameError('bad-request', 'Malformed world.');
  const prof = await getProfile(store, userId);
  const pool = [...prof.fragments];
  const usedSlots = new Set<number>();
  const pieces: WorldPiece[] = [];
  for (const p of raw) {
    const o = p as Record<string, unknown>;
    const type = o.type as WorldPiece['type'];
    const slot = Number(o.slot);
    const rot = Number(o.rot);
    const variant = (VARIANTS.some((v) => v.id === o.variant) ? o.variant : 'classic') as Variant;
    if (!ISLAND_TYPES.includes(type) || !Number.isInteger(rot) || rot < 0 || rot > 3) throw new GameError('bad-request', 'Bad piece.');
    if (!Number.isInteger(slot) || slot < -1 || slot >= WORLD_SLOTS.length || (slot >= 0 && usedSlots.has(slot))) throw new GameError('bad-request', 'Bad slot.');
    const i = pool.indexOf(type);
    if (i < 0) throw new GameError('forbidden', `No ${type} fragment unlocked for that.`);
    if (!prof.variants.includes(variant)) throw new GameError('forbidden', 'That style is still locked.');
    pool.splice(i, 1);
    if (slot >= 0) usedSlots.add(slot);
    pieces.push({ type, slot, rot, variant });
  }
  await store.set(k.world(userId), JSON.stringify(pieces));
  return pieces;
}

// ── Community library ───────────────────────────────────────────────────────

export async function publishPuzzle(store: Store, userId: string, name: string, day: string, raw: unknown, rawSolution: unknown, now = Date.now()): Promise<CommunityMeta> {
  // Validate first so a rejected draft does not use up the daily quota.
  const v = validateCommunityPuzzle(raw, rawSolution, 'pending');
  if (!v.ok) throw new GameError('bad-request', v.error);
  const quota = await store.incrBy(k.cpQuota(userId, day), 1);
  if (quota === 1) await store.expire(k.cpQuota(userId, day), 60 * 60 * 26);
  if (quota > COMMUNITY_DAILY_QUOTA) throw new GameError('rate-limited', `You can publish ${COMMUNITY_DAILY_QUOTA} puzzles a day.`);
  const seq = await store.incrBy(k.cpSeq(), 1);
  const id = `p${seq.toString(36)}`;
  v.puzzle.id = id;
  const meta: CommunityMeta = { id, title: v.puzzle.title, author: name, par: v.puzzle.par, islands: v.puzzle.islands.length, plays: 0, solves: 0, created: now, difficulty: v.puzzle.difficulty };
  await store.set(k.cp(id), JSON.stringify({ puzzle: v.puzzle, meta: { ...meta, authorId: userId } }));
  await store.zAdd(k.cpIndex(), { member: id, score: now });
  return meta;
}

async function loadCommunity(store: Store, id: string): Promise<{ puzzle: GeneratedPuzzle; meta: CommunityMeta & { authorId: string } } | null> {
  if (!/^p[0-9a-z]{1,10}$/.test(id)) return null;
  const raw = await store.get(k.cp(id));
  return raw ? (JSON.parse(raw) as { puzzle: GeneratedPuzzle; meta: CommunityMeta & { authorId: string } }) : null;
}

async function withStats(store: Store, meta: CommunityMeta): Promise<CommunityMeta> {
  const st = await store.hGetAll(k.cpStats(meta.id));
  return { ...meta, plays: Number(st.plays ?? 0) || 0, solves: Number(st.solves ?? 0) || 0 };
}

export async function listCommunity(store: Store, offset = 0, n = 20): Promise<CommunityMeta[]> {
  const ids = await store.zRange(k.cpIndex(), offset, offset + n - 1, { by: 'rank', reverse: true });
  const out: CommunityMeta[] = [];
  for (const { member } of ids) {
    const c = await loadCommunity(store, member);
    if (c) {
      const { authorId: _a, ...meta } = c.meta;
      out.push(await withStats(store, meta));
    }
  }
  return out;
}

export async function getCommunity(store: Store, id: string, userId: string | null, countPlay = false): Promise<CommunityEntry> {
  const c = await loadCommunity(store, id);
  if (!c) throw new GameError('not-found', 'That puzzle no longer exists.');
  if (countPlay && userId) {
    const first = await store.hSetNX(k.cpStats(id), `p:${userId}`, '1');
    if (first === 1) await store.hIncrBy(k.cpStats(id), 'plays', 1);
  }
  const { authorId: _a, ...meta } = c.meta;
  const lb = await store.zRange(k.cpLb(id), 0, 9, { by: 'rank' });
  const mine = userId ? await store.hGet(k.cpDone(id), userId) : null;
  const disc = await store.hGetAll(k.cpDisc(id));
  return {
    puzzle: c.puzzle,
    meta: await withStats(store, meta),
    solutions: Object.keys(disc).length,
    leaders: lb.map((r) => ({ name: r.member.split('|')[1] ?? 'someone', moves: Math.floor(r.score / 1e10) })),
    me: mine ? { moves: Number(mine) } : null,
  };
}

export async function completeCommunity(store: Store, id: string, userId: string, name: string, rawMoves: unknown, now = Date.now()): Promise<{ moves: number; par: number; first: boolean; solutions: number; discovery: { index: number; first: boolean } }> {
  const c = await loadCommunity(store, id);
  if (!c) throw new GameError('not-found', 'That puzzle no longer exists.');
  const moves = parseMoves(rawMoves);
  if (!moves) throw new GameError('bad-request', 'Malformed moves.');
  let end;
  try {
    end = replay(c.puzzle, initialState(c.puzzle), moves);
  } catch {
    throw new GameError('bad-request', 'Illegal move sequence.');
  }
  if (!simulate(c.puzzle, end, moves.length).solved) throw new GameError('unsolved', 'That world is not restored yet.');
  const first = (await store.hSetNX(k.cpDone(id), userId, String(moves.length))) === 1;
  if (first) {
    await store.hIncrBy(k.cpStats(id), 'solves', 1);
    await store.zAdd(k.cpLb(id), { member: `${userId}|${name}`, score: moves.length * 1e10 + (now % 1e10) });
  }
  const key = shortHash(canonicalKey(c.puzzle, end));
  const claimed = (await store.hSetNX(k.cpDisc(id), key, JSON.stringify({ by: name, code: encodeState(end) }))) === 1;
  const all = await store.hGetAll(k.cpDisc(id));
  const index = Object.keys(all).sort().indexOf(key) + 1;
  return { moves: moves.length, par: c.puzzle.par, first, solutions: Object.keys(all).length, discovery: { index, first: claimed } };
}

/** Distinct community solutions of a puzzle (only after solving it yourself). */
export async function communitySolutions(store: Store, id: string, userId: string | null): Promise<{ code: string; by: string }[]> {
  if (!userId || !(await store.hGet(k.cpDone(id), userId))) throw new GameError('forbidden', 'Solve it first to see how others did.');
  const all = await store.hGetAll(k.cpDisc(id));
  return Object.values(all).map((v) => JSON.parse(v) as { code: string; by: string });
}

/** Daily worlds can be two-reality puzzles too: secrets come from replaying the verified moves on the server. */
export async function dailySecrets(store: Store, userId: string, name: string, day: string, rawMoves: unknown): Promise<Discovery[]> {
  const p = dailyPuzzle(day);
  if (!p.realities || p.realities.length < 2) return [];
  const moves = parseMoves(rawMoves);
  if (!moves) return [];
  try {
    const sim = simulate(p, replay(p, initialState(p), moves), moves.length);
    return sim.solved ? await recordSecrets(store, userId, name, sim.secrets ?? []) : [];
  } catch {
    return [];
  }
}
