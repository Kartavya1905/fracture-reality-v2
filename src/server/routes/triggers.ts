import { Hono } from 'hono';
import type { TriggerResponse } from '@devvit/web/shared';
import type { TaskResponse } from '@devvit/web/server';
import { ensureDailyPost } from '../core/post';
import { store } from './api';

export const triggers = new Hono();
export const scheduler = new Hono();

triggers.post('/on-app-install', async (c) => {
  try {
    const { postId, created } = await ensureDailyPost(store);
    return c.json<TriggerResponse>({ status: 'success', message: `${created ? 'created' : 'found'} ${postId}` }, 200);
  } catch (error) {
    console.error(`[fracture] install post failed: ${error}`);
    return c.json<TriggerResponse>({ status: 'error', message: 'Failed to create post' }, 400);
  }
});

/** Cron: a fresh world every day at 00:05 UTC. Idempotent, so retries never double-post. */
scheduler.post('/daily-post', async (c) => {
  try {
    const { postId, created } = await ensureDailyPost(store);
    console.log(`[fracture] daily post ${created ? 'created' : 'exists'}: ${postId}`);
    return c.json<TaskResponse>({ status: 'ok' }, 200);
  } catch (error) {
    console.error(`[fracture] daily post failed: ${error}`);
    return c.json<TaskResponse>({ status: 'ok' }, 200);
  }
});
