/**
 * Local harness: serves dist/client and the game API backed by the in-memory store, using the same
 * server core as the Devvit app. For development and Playwright only; Reddit playtest is the real target.
 *   npm run build && npx tsx scripts/dev/local-server.ts   (PORT=5317, USER=local_tester, LOGGED_OUT=1)
 */
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { TUTORIAL_PUZZLE, dailyPuzzle, worldNumber } from '../../src/shared/puzzles/daily';
import { utcDay } from '../../src/shared/engine/score';
import {
  GameError,
  community,
  completePuzzle,
  getArchive,
  getProgress,
  requestHint,
  saveProgress,
} from '../../src/server/core/game';
import { MemoryStore } from '../../src/server/core/memoryStore';
import {
  architectLeaders,
  communitySolutions,
  completeCommunity,
  completeLevel,
  getCommunity,
  getProfile,
  listCommunity,
  publishPuzzle,
  saveWorld,
  type LevelKind,
} from '../../src/server/core/modes';

const store = new MemoryStore();
const port = Number(process.env.PORT ?? 5317);
const day = process.env.DAY ?? utcDay();
const loggedOut = process.env.LOGGED_OUT === '1';
const userFrom = (c: { req: { header(n: string): string | undefined } }) =>
  loggedOut ? null : (c.req.header('x-test-user') ?? process.env.USER_NAME ?? 'local_tester');

const app = new Hono();
const fail = (e: unknown) => {
  const code = e instanceof GameError ? e.code : 'error';
  const status = code === 'forbidden' ? 403 : code === 'rate-limited' ? 429 : 400;
  return new Response(JSON.stringify({ status: 'error', message: (e as Error).message, code }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
};

app.get('/api/init', async (c) => {
  const u = userFrom(c);
  const puzzle = dailyPuzzle(day);
  return c.json({
    type: 'init',
    day,
    today: day,
    world: worldNumber(day),
    puzzle,
    tutorial: TUTORIAL_PUZZLE,
    username: u,
    progress: await getProgress(store, day, u && `t2_${u}`),
    community: await community(store, day, puzzle),
    subreddit: 'fracture_dev',
  });
});
app.post('/api/progress', async (c) => {
  const u = userFrom(c);
  try {
    return c.json({ saved: u ? await saveProgress(store, day, `t2_${u}`, (await c.req.json()).moves) : 0 });
  } catch (e) {
    return fail(e);
  }
});
app.post('/api/hint', async (c) => {
  const u = userFrom(c);
  try {
    return c.json(await requestHint(store, day, u && `t2_${u}`, (await c.req.json()).moves));
  } catch (e) {
    return fail(e);
  }
});
app.post('/api/complete', async (c) => {
  const u = userFrom(c);
  if (!u) return fail(new GameError('forbidden', 'Log in to save your restoration.'));
  try {
    return c.json(await completePuzzle(store, day, `t2_${u}`, u, (await c.req.json()).moves));
  } catch (e) {
    return fail(e);
  }
});
app.get('/api/archive', async (c) => {
  const u = userFrom(c);
  try {
    return c.json(await getArchive(store, day, u && `t2_${u}`, c.req.query('spoilers') === '1'));
  } catch (e) {
    return fail(e);
  }
});
app.post('/api/comment', (c) => c.json({ ok: true }));
const uid = (c: Parameters<typeof userFrom>[0]) => {
  const u = userFrom(c);
  return u ? { id: `t2_${u}`, name: u } : null;
};
const need = (c: Parameters<typeof userFrom>[0]) => {
  const u = uid(c);
  if (!u) throw new GameError('forbidden', 'Log in to Reddit first.');
  return u;
};
const wrap = (fn: (c: Parameters<Parameters<typeof app.get>[1]>[0]) => Promise<unknown>) => async (c: Parameters<Parameters<typeof app.get>[1]>[0]) => {
  try {
    return c.json((await fn(c)) as object);
  } catch (e) {
    return fail(e);
  }
};
app.get('/api/profile', wrap(async (c) => getProfile(store, uid(c)?.id ?? null)));
app.post('/api/level', wrap(async (c) => {
  const u = need(c);
  const b = await c.req.json();
  return completeLevel(store, u.id, u.name, b.kind as LevelKind, b.id, b.moves);
}));
app.get('/api/architect/:id', wrap(async (c) => ({ leaders: await architectLeaders(store, c.req.param('id')) })));
app.post('/api/world', wrap(async (c) => ({ world: await saveWorld(store, need(c).id, (await c.req.json()).world) })));
app.get('/api/community', wrap(async (c) => ({ puzzles: await listCommunity(store, Number(c.req.query('offset') ?? 0) || 0) })));
app.get('/api/community/:id', wrap(async (c) => getCommunity(store, c.req.param('id'), uid(c)?.id ?? null, c.req.query('play') === '1')));
app.get('/api/community/:id/solutions', wrap(async (c) => ({ solutions: await communitySolutions(store, c.req.param('id'), uid(c)?.id ?? null) })));
app.post('/api/community', wrap(async (c) => {
  const u = need(c);
  const b = await c.req.json();
  return publishPuzzle(store, u.id, u.name, day, b.puzzle, b.solution);
}));
app.post('/api/community/:id/complete', wrap(async (c) => {
  const u = need(c);
  return completeCommunity(store, c.req.param('id'), u.id, u.name, (await c.req.json()).moves);
}));
app.post('/api/community/:id/comment', wrap(async (c) => (need(c), { ok: true })));
app.post('/api/subscribe', (c) => c.json({ ok: true }));
app.get('/', (c) => c.redirect('/game.html'));
app.use('/*', serveStatic({ root: './dist/client' }));

serve({ fetch: app.fetch, port });
console.log(`[fracture] local harness on http://localhost:${port} (day ${day}, ${loggedOut ? 'logged out' : 'logged in'})`);
