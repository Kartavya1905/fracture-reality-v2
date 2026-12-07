import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context } from '@devvit/web/server';
import { ensureDailyPost } from '../core/post';
import { store } from './api';

export const menu = new Hono();

menu.post('/post-create', async (c) => {
  try {
    const { postId, created } = await ensureDailyPost(store);
    return c.json<UiResponse>(
      {
        showToast: created ? 'Today’s world is live.' : 'Today’s world already exists. Opening it.',
        navigateTo: `https://reddit.com/r/${context.subredditName}/comments/${postId.replace('t3_', '')}`,
      },
      200
    );
  } catch (error) {
    console.error(`[fracture] post-create failed: ${error}`);
    return c.json<UiResponse>({ showToast: 'Could not create today’s world.' }, 400);
  }
});
