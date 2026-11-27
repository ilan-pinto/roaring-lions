/**
 * GH-1874: a failed Rapier load is not cached for the page's life. The WASM is a fetch since GH-1874, so one transient
 * failure must cost that mission's ragdolls only: the next caller (the next mission's `RagdollSystem`) tries again.
 * A fresh module per test (`vi.resetModules`), so the shared promise starts empty.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Rapier } from './rapier';

async function fresh(): Promise<typeof import('./rapier')> {
  vi.resetModules();
  return import('./rapier');
}

describe('loadRapier', () => {
  beforeEach(() => vi.resetModules());

  it('a rejected load is dropped, and the next call loads again', async () => {
    const { loadRapier, rapierRequests } = await fresh();
    const fake = { init: vi.fn(async () => undefined) } as unknown as Rapier;
    await expect(loadRapier(() => Promise.reject(new Error('fetch failed')))).rejects.toThrow('fetch failed');
    const R = await loadRapier(() => Promise.resolve(fake));
    expect(R).toBe(fake);
    expect(rapierRequests()).toBe(2);
  });

  it('a successful load is shared: one request, one init, the same object', async () => {
    const { loadRapier, rapierRequests } = await fresh();
    const fake = { init: vi.fn(async () => undefined) } as unknown as Rapier;
    const a = await loadRapier(() => Promise.resolve(fake));
    const b = await loadRapier(() => Promise.reject(new Error('never asked')));
    expect(a).toBe(b);
    expect(rapierRequests()).toBe(1);
    expect((fake.init as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(1);
  });

  it('with a ragdoll cap above 0: one mission\'s failed load leaves it on the animated fall, and the next mission gets ragdolls', async () => {
    vi.resetModules();
    const { loadRapier } = await import('./rapier');
    const { RagdollSystem } = await import('./ragdoll-system');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const ENV = { groundAt: (): number => 0, boxesNear: () => [] };
    const fake = { init: vi.fn(async () => undefined) } as unknown as Rapier;
    const flush = async (): Promise<void> => {
      for (let i = 0; i < 5; i++) await Promise.resolve();
    };
    const first = new RagdollSystem<number>(16, ENV, () => loadRapier(() => Promise.reject(new Error('fetch failed'))));
    await flush();
    expect(first.ready).toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    const next = new RagdollSystem<number>(16, ENV, () => loadRapier(() => Promise.resolve(fake)));
    await flush();
    expect(next.ready).toBe(true);
    warn.mockRestore();
  });
});
