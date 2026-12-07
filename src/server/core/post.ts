import { context, reddit } from '@devvit/web/server';
import { utcDay } from '../../shared/engine/score';
import { dailyPuzzle, worldNumber } from '../../shared/puzzles/daily';
import { GameError, KEYS, claimDailyPost, dailyPostId, setDailyPost, type Store } from './game';

const PROMPT =
  'Restored today’s world? Reply here with your result. Please keep solutions out of replies: ' +
  'use the World Archive inside the game to compare configurations.';

export async function postDay(_postId: string | undefined): Promise<string | null> {
  const d = context.postData?.day;
  return typeof d === 'string' ? d : null;
}

/**
 * Creates the post for `day` at most once. The hSetNX claim makes concurrent scheduler runs,
 * install triggers and moderator clicks safe; a failed submit releases the claim for a retry.
 */
export async function ensureDailyPost(store: Store, day = utcDay()): Promise<{ postId: string; created: boolean }> {
  const existing = await dailyPostId(store, day);
  if (existing) return { postId: existing, created: false };
  if (!(await claimDailyPost(store, day, `pending:${Date.now()}`))) {
    const id = await dailyPostId(store, day);
    if (id) return { postId: id, created: false };
    throw new GameError('not-found', 'Daily post is being created.');
  }
  const puzzle = dailyPuzzle(day);
  try {
    const post = await reddit.submitCustomPost({
      title: `FRACTURE · World #${worldNumber(day)} · ${puzzle.title}`,
      entry: 'default',
      postData: { day, world: worldNumber(day), puzzle: puzzle.id },
      textFallback: { text: `FRACTURE daily world #${worldNumber(day)}: ${puzzle.story}` },
    });
    await setDailyPost(store, day, post.id);
    try {
      const pin = await reddit.submitComment({ id: post.id, text: PROMPT, runAs: 'APP' });
      await pin.distinguish(true);
      await store.hSet(KEYS.pins(), { [post.id]: pin.id });
    } catch (e) {
      console.error('[fracture] could not pin prompt comment', e);
    }
    return { postId: post.id, created: true };
  } catch (e) {
    await store.hDel(KEYS.posts(), [day]);
    throw e;
  }
}

/** Player-chosen, spoiler-free reply to the pinned prompt (score-only comments must be replies). */
export async function shareComment(store: Store, day: string, userId: string, note: string): Promise<void> {
  const postId = context.postId;
  if (!postId) throw new GameError('bad-request', 'No post in context.');
  const done = await store.hGet(KEYS.done(day), userId);
  if (!done) throw new GameError('forbidden', 'Finish the world before sharing a result.');
  const r = JSON.parse(done) as { score: number; moves: number; hints: number; breakdown: { perfect: boolean } };
  const pin = await store.hGet(KEYS.pins(), postId);
  const summary = `World #${worldNumber(day)} restored · ${r.score} pts · ${r.moves} moves${r.breakdown.perfect ? ' · flawless' : ''}${r.hints ? ` · ${r.hints} hint${r.hints > 1 ? 's' : ''}` : ''}`;
  const text = note.trim() ? `${note.trim()}\n\n${summary}` : summary;
  // A blank note is score-only and must reply to the pinned prompt; a personal note may be top level.
  const parent = note.trim() || !pin ? postId : pin;
  await reddit.submitComment({ id: parent as `t1_${string}` | `t3_${string}`, text, runAs: 'USER' });
}

/** Player-chosen invitation to a community puzzle (top level: it carries the player's own words). */
export async function shareCommunityComment(meta: { id: string; title: string; par: number; islands: number; author: string }, note: string): Promise<void> {
  const postId = context.postId;
  if (!postId) throw new GameError('bad-request', 'No post in context.');
  const line = `Community puzzle "${meta.title}" by u/${meta.author}: ${meta.islands} islands, par ${meta.par}. Play it in FRACTURE → Community (code ${meta.id}).`;
  const text = note.trim() ? `${note.trim()}

${line}` : line;
  await reddit.submitComment({ id: postId as `t3_${string}`, text, runAs: 'USER' });
}
