import type { ArchiveResponse, CompleteResponse, ErrorResponse, HintResponse, InitResponse } from '../../shared/api';
import type { Move } from '../../shared/engine/types';

export class ApiError extends Error {
  constructor(
    message: string,
    public code?: string,
    public status = 0
  ) {
    super(message);
  }
}

async function call<T>(path: string, init?: RequestInit, timeoutMs = 15_000): Promise<T> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(path, {
      ...init,
      signal: ctl.signal,
      headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
    });
    const data = (await res.json().catch(() => null)) as (T & Partial<ErrorResponse>) | null;
    if (!res.ok || !data || data.status === 'error') {
      throw new ApiError(data?.message ?? `Request failed (${res.status})`, data?.code, res.status);
    }
    return data;
  } catch (e) {
    if (e instanceof ApiError) throw e;
    throw new ApiError(ctl.signal.aborted ? 'The server took too long to answer.' : 'Network unavailable.');
  } finally {
    clearTimeout(timer);
  }
}

const post = <T>(path: string, body: unknown) => call<T>(path, { method: 'POST', body: JSON.stringify(body) });

export const api = {
  init: () => call<InitResponse>('/api/init'),
  hint: (moves: Move[]) => post<HintResponse>('/api/hint', { moves }),
  progress: (moves: Move[]) => post<{ saved: number }>('/api/progress', { moves }),
  complete: (moves: Move[]) => post<CompleteResponse>('/api/complete', { moves }),
  archive: (spoilers = false) => call<ArchiveResponse>(`/api/archive${spoilers ? '?spoilers=1' : ''}`),
  comment: (text: string) => post<{ ok: boolean }>('/api/comment', { text }),
  subscribe: () => post<{ ok: boolean }>('/api/subscribe', {}),
};
