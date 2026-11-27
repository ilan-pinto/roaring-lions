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
});
