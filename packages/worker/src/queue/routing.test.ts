// GH-687 slice 1: what the internet can and cannot reach. `/api/queue/ws` is the one public queue path; the object's `/room-event` and
// the room's `/create-public` are internal paths, reachable only through their bindings.
import { describe, expect, it } from 'vitest';
import worker from '../index';
import { handleMatch } from '../match/routes';
import type { Env } from '../d1';
import { TEST_ORIGIN } from '../account/test-kit';
import { CREATE_PUBLIC_PATH } from './contract';

/** The internal path the first draft had the room POST to (§3.5 retired it); pinned so it never comes back reachable. */
const ROOM_EVENT_PATH = '/room-event';

const calls: string[] = [];
const spy = { idFromName: (n: string) => n, get: (id: unknown) => ({ async fetch(r: Request): Promise<Response> { calls.push(`${String(id)} ${r.url}`); return new Response('x'); } }) };
const env = { ASSETS: { fetch: async (r: Request): Promise<Response> => new Response(`asset ${new URL(r.url).pathname}`) }, ROOMS: spy, QUEUE: spy, ACCOUNTS: undefined, TICKET_SECRET: 's' } as unknown as Env;
const get = (path: string): Request => new Request(`${TEST_ORIGIN}${path}`, { headers: { origin: TEST_ORIGIN } });

describe('routing', () => {
  it('the queue socket is wired in the Worker: unbound ACCOUNTS answers 503, never throws', async () => {
    const r = await worker.fetch(get('/api/queue/ws'), env);
    expect(r.status).toBe(503);
  });
  it('the object\'s room-event path is not reachable from the internet: it is the game\'s static files, and the object is never called', async () => {
    calls.length = 0;
    const r = await worker.fetch(new Request(`${TEST_ORIGIN}/api/queue${ROOM_EVENT_PATH}`, { method: 'POST', headers: { origin: TEST_ORIGIN }, body: '{}' }), env);
    expect(await r.text()).toBe('asset /api/queue/room-event');
    expect(calls).toEqual([]);
  });
  it('create-public is refused from outside: handleMatch never forwards it to a room', async () => {
    calls.length = 0;
    for (const p of [`/api/match/ABCDEF${CREATE_PUBLIC_PATH}`, `/api/match${CREATE_PUBLIC_PATH}`]) {
      for (const method of ['GET', 'POST']) {
        const r = await handleMatch(new Request(`${TEST_ORIGIN}${p}`, { method, headers: { origin: TEST_ORIGIN }, ...(method === 'POST' ? { body: '{}' } : {}) }), env, 1);
        expect(r.status, `${method} ${p}`).toBe(404);
      }
    }
    expect(calls).toEqual([]);
  });
});
