// @vitest-environment jsdom
// The DEV-only /arena/watch screen (GH-954 W1): leaving it mid-boot, a poll that hangs, and a shared host (GH-2524).
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Disposer } from '../shell/router';
import { showArenaWatch, type ArenaWatchDeps, type SpectateRequest } from './arena-watch';

const RUNNING = {
  state: 'running', game: { n: 1, of: 4, seed: 1000, map: 'tel_marum', matchup: 'mirror' }, wsUrl: 'ws://127.0.0.1:9/api/match/ABCDEF/ws',
  code: 'ABCDEF', ticket: 'the-spectator-ticket', build: 'build-x', labels: ['rush', 'passive'], capTicks: 400, roundTicks: 40, run: 'rush vs passive', last: null,
};

interface Booted { stage: HTMLElement; signal: AbortSignal; spectate: SpectateRequest; land(d: Disposer): void }

function rig(fetch: typeof globalThis.fetch) {
  const boots: Booted[] = [];
  const opened: string[] = [];
  const deps: ArenaWatchDeps = {
    key: 'the-run-key-1234',
    fetch,
    openSocket: (url) => { opened.push(url); throw new Error('no socket in this spec'); },
    boot: (stage, signal, spectate) => new Promise<Disposer>((land) => { boots.push({ stage, signal, spectate, land }); }),
    leave: () => {},
    note: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
  };
  return { deps, boots, opened };
}
const answering = (async () => Response.json(RUNNING)) as unknown as typeof fetch;

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe('showArenaWatch (GH-2524)', () => {
  it('leaving while a game boots aborts that boot: its spectator socket is never opened, and its disposer runs when it lands', async () => {
    vi.useFakeTimers();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const r = rig(answering);
    const leave = showArenaWatch(host, r.deps);
    await vi.advanceTimersByTimeAsync(0);
    expect(r.boots).toHaveLength(1);
    const b = r.boots[0];
    expect(b.signal.aborted).toBe(false);
    leave();
    expect(b.signal.aborted).toBe(true);
    // What the battlefield does next with the signal it was handed: connect, which must not open a socket.
    const connected = await b.spectate.connect(b.signal).then(() => 'connected', (e: unknown) => (e as DOMException).name);
    expect(connected).toBe('AbortError');
    expect(r.opened).toEqual([]);
    let disposed = 0;
    b.land(() => { disposed++; });
    await vi.advanceTimersByTimeAsync(0);
    expect(disposed).toBe(1);
  });

  it('a poll that never answers is given up at 5 s, and the next poll follows one poll interval later', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const hanging = ((_url: string, init?: RequestInit) => {
      calls++;
      return new Promise((_, reject) => { init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))); });
    }) as unknown as typeof fetch;
    const host = document.createElement('div');
    document.body.appendChild(host);
    const leave = showArenaWatch(host, rig(hanging).deps);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(5_999);
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toBe(2);
    leave();
  });

  it('leaving removes only what this screen put in the host: a sibling node stays', async () => {
    vi.useFakeTimers();
    const host = document.createElement('div');
    const sibling = document.createElement('p');
    host.appendChild(sibling);
    document.body.appendChild(host);
    const r = rig(answering);
    const leave = showArenaWatch(host, r.deps);
    await vi.advanceTimersByTimeAsync(0);
    expect(r.boots).toHaveLength(1);
    r.boots[0].land(() => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(host.querySelectorAll('.rl-arena-stage')).toHaveLength(1);
    leave();
    expect(host.querySelectorAll('.rl-arena-stage')).toHaveLength(0);
    expect([...host.childNodes]).toEqual([sibling]);
  });

  it('leaving while a game boots removes its stage at once, and still keeps the sibling', async () => {
    vi.useFakeTimers();
    const host = document.createElement('div');
    const sibling = document.createElement('p');
    host.appendChild(sibling);
    document.body.appendChild(host);
    const r = rig(answering);
    const leave = showArenaWatch(host, r.deps);
    await vi.advanceTimersByTimeAsync(0);
    expect(host.querySelectorAll('.rl-arena-stage')).toHaveLength(1);
    leave();
    expect([...host.childNodes]).toEqual([sibling]);
  });
});
