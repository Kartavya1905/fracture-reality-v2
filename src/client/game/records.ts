/**
 * Level records that survive a failed save.
 *
 * The server is the source of truth for logged-in players, but a completed level must never be lost
 * because one request failed (network drop, rate limit, server hiccup). Every result is mirrored on the
 * device, unconfirmed results wait in a queue that is replayed to the server, and the profile the game
 * shows is the best of both. Pure functions only: main.ts owns storage and network.
 */
import type { LevelKind, LevelRecord, Profile } from '../../shared/api';
import type { Move } from '../../shared/engine/types';
import { levelUnlocked, realityUnlocked, unlockedFragments, unlockedVariants } from '../../shared/progression';

/** A completed level the server has not confirmed yet. */
export interface PendingLevel {
  kind: LevelKind;
  id: string;
  moves: Move[];
  stars: number;
}

/** True when `b` beats `a` the way the server ranks records. */
export function better(a: LevelRecord | undefined, b: LevelRecord, kind: LevelKind): boolean {
  if (!a) return true;
  if (b.stars !== a.stars) return b.stars > a.stars;
  return kind === 'architect' ? (b.value ?? 0) > (a.value ?? 0) : b.moves < a.moves;
}

const kindOf = (id: string): LevelKind => (id.startsWith('a') ? 'architect' : id.startsWith('s') ? 'survival' : id.startsWith('r') ? 'realities' : 'campaign');

/** Best record per level from two sources. */
export function mergeLevels(a: Record<string, LevelRecord>, b: Record<string, LevelRecord>): Record<string, LevelRecord> {
  const out: Record<string, LevelRecord> = { ...a };
  for (const [id, r] of Object.entries(b)) {
    const cur = out[id];
    if (!cur) out[id] = r;
    else
      out[id] = {
        stars: Math.max(cur.stars, r.stars),
        moves: Math.min(cur.moves, r.moves),
        ...(cur.value !== undefined || r.value !== undefined ? { value: Math.max(cur.value ?? 0, r.value ?? 0) } : {}),
      };
  }
  return out;
}

/** Records one result into a level map; returns whether it improved the stored best. */
export function record(all: Record<string, LevelRecord>, id: string, rec: LevelRecord): boolean {
  const prev = all[id];
  const improved = better(prev, rec, kindOf(id));
  all[id] = prev ? mergeLevels({ [id]: prev }, { [id]: rec })[id]! : rec;
  return improved;
}

export const campaignDone = (levels: Record<string, LevelRecord>) => new Set(Object.keys(levels).filter((id) => id.startsWith('c') && levels[id]!.stars > 0));

/** The server profile with any results only this device knows about folded in. */
export function mergeProfile(server: Profile, local: Record<string, LevelRecord>): Profile {
  const levels = mergeLevels(server.levels, local);
  const done = campaignDone(levels);
  const campaignStars = Object.entries(levels).reduce((a, [id, r]) => a + (id.startsWith('c') ? r.stars : 0), 0);
  const frags = unlockedFragments(done.size, server.daily.total);
  const variants = new Set([...server.variants, ...unlockedVariants({ dailyTotal: server.daily.total, bestStreak: server.daily.bestStreak, campaignDone: done, campaignStars })]);
  return {
    ...server,
    levels,
    campaignStars,
    fragments: frags.length > server.fragments.length ? frags : server.fragments,
    variants: [...variants],
  };
}

/** Queues a result for the server, keeping only the best attempt per level. */
export function enqueue(queue: PendingLevel[], item: PendingLevel): PendingLevel[] {
  const i = queue.findIndex((q) => q.id === item.id);
  if (i < 0) return [...queue, item];
  const q = queue[i]!;
  const keep = item.stars > q.stars || (item.stars === q.stars && item.moves.length < q.moves.length) ? item : q;
  return queue.map((x, k) => (k === i ? keep : x));
}

/**
 * Whether a failed save is worth retrying. Errors the server reached a verdict on (bad moves, unsolved,
 * unknown level, still locked: the queue is replayed in order, so nothing earlier can unlock it) never succeed later; network failures, timeouts, rate limits and server errors may.
 */
export function retryable(err: { code?: string | undefined; status?: number | undefined }): boolean {
  if (err.code === 'bad-request' || err.code === 'unsolved' || err.code === 'not-found' || err.code === 'forbidden') return false;
  return true;
}

/** The level after `l` in `list`, and whether finishing `l` opens it. */
export function nextLevel<T extends { id: string }>(list: readonly T[], l: T, levels: Record<string, LevelRecord>): { next?: T; open: boolean } {
  const next = list[list.indexOf(l) + 1];
  if (!next) return { open: false };
  const reality = next.id.startsWith('r');
  const done = reality ? new Set(Object.keys(levels).filter((id) => id.startsWith('r') && levels[id]!.stars > 0)) : campaignDone(levels);
  done.add(l.id);
  return { next, open: (reality ? realityUnlocked : levelUnlocked)(next.id, done) };
}
