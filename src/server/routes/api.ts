import { Hono, type Context as HonoContext } from 'hono';
import { context, reddit, redis } from '@devvit/web/server';
import type { ErrorResponse, InitResponse } from '../../shared/api';
import { isDay, utcDay } from '../../shared/engine/score';
import { TUTORIAL_PUZZLE, dailyPuzzle, worldNumber } from '../../shared/puzzles/daily';
import {
  GameError,
  community,
  completePuzzle,
  getArchive,
  getProgress,
  rateLimit,
  requestHint,
  saveProgress,
  type Store,
} from '../core/game';
import { postDay, shareComment } from '../core/post';

export const store = redis as unknown as Store;
export const api = new Hono();

const fail = (c: HonoContext, e: unknown) => {
  if (e instanceof GameError) {
    const status = e.code === 'rate-limited' ? 429 : e.code === 'forbidden' ? 403 : e.code === 'not-found' ? 404 : 400;
    return c.json<ErrorResponse>({ status: 'error', message: e.message, code: e.code }, status);
  }
  console.error('[fracture] api error', e);
  return c.json<ErrorResponse>({ status: 'error', message: 'Something went wrong. Try again.' }, 500);
};

/** The day this post plays. Never trusts a client-supplied day and never serves the future. */
async function resolveDay(): Promise<string> {
  const today = utcDay();
  const d = await postDay(context.postId);
  return d && isDay(d) && d <= today ? d : today;
}

async function body(c: HonoContext): Promise<Record<string, unknown>> {
  try {
    const b = await c.req.json<unknown>();
    return typeof b === 'object' && b !== null ? (b as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function requireUser(): Promise<{ id: string; name: string }> {
  const id = context.userId;
  if (!id) throw new GameError('forbidden', 'Log in to save your restoration.');
  const name = (await reddit.getCurrentUsername()) ?? 'anonymous';
  return { id, name };
}

api.get('/init', async (c) => {
  try {
    const day = await resolveDay();
    const puzzle = dailyPuzzle(day);
    const userId = context.userId ?? null;
    const [progress, comm, username] = await Promise.all([
      getProgress(store, day, userId),
      community(store, day, puzzle),
      userId ? reddit.getCurrentUsername() : Promise.resolve(undefined),
    ]);
    return c.json<InitResponse>({
      type: 'init',
      day,
      today: utcDay(),
      world: worldNumber(day),
      puzzle,
      tutorial: TUTORIAL_PUZZLE,
      username: username ?? null,
      progress,
      community: comm,
      subreddit: context.subredditName ?? null,
    });
  } catch (e) {
    return fail(c, e);
  }
});

api.post('/progress', async (c) => {
  try {
    const user = context.userId;
    if (!user) return c.json({ type: 'progress', saved: 0 });
    await rateLimit(store, user);
    const b = await body(c);
    const saved = await saveProgress(store, await resolveDay(), user, b.moves);
    return c.json({ type: 'progress', saved });
  } catch (e) {
    return fail(c, e);
  }
});

api.post('/hint', async (c) => {
  try {
    const user = context.userId ?? null;
    if (user) await rateLimit(store, user);
    const b = await body(c);
    return c.json(await requestHint(store, await resolveDay(), user, b.moves));
  } catch (e) {
    return fail(c, e);
  }
});

api.post('/complete', async (c) => {
  try {
    const user = await requireUser();
    await rateLimit(store, user.id);
    const b = await body(c);
    return c.json(await completePuzzle(store, await resolveDay(), user.id, user.name, b.moves));
  } catch (e) {
    return fail(c, e);
  }
});

api.get('/archive', async (c) => {
  try {
    const user = context.userId ?? null;
    if (user) await rateLimit(store, user);
    return c.json(await getArchive(store, await resolveDay(), user, c.req.query('spoilers') === '1'));
  } catch (e) {
    return fail(c, e);
  }
});

/** User-triggered only: replies to the pinned prompt with a spoiler-free result, as the player. */
api.post('/comment', async (c) => {
  try {
    const user = await requireUser();
    await rateLimit(store, user.id);
    const b = await body(c);
    const text = typeof b.text === 'string' ? b.text.slice(0, 600) : '';
    const day = await resolveDay();
    await shareComment(store, day, user.id, text);
    return c.json({ type: 'comment', ok: true });
  } catch (e) {
    return fail(c, e);
  }
});

api.post('/subscribe', async (c) => {
  try {
    const user = await requireUser();
    await rateLimit(store, user.id);
    await reddit.subscribeToCurrentSubreddit();
    return c.json({ type: 'subscribe', ok: true });
  } catch (e) {
    return fail(c, e);
  }
});
