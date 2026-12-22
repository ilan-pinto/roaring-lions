// GH-2190: a building type's wreck now loads at the first hit on the type, so the capture waits for every wreck before it
// settles. `WRECKS_READY_SCRIPT` is a string for `page.evaluate`; it names only `window`, `setTimeout` and `clearTimeout`, so it
// runs here against a mock window with the real bytes (the `insignia-ready.test.ts` technique), and the refusal is the gate's own.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WRECKS_READY_SCRIPT, WRECKS_READY_TIMEOUT_MS, wrecksReadyRefusal } from './capture-protocol';

function run(wrecksReady: () => Promise<boolean>): Promise<{ ready: boolean | null }> {
  const fn = new Function('window', `return ${WRECKS_READY_SCRIPT};`) as (w: unknown) => Promise<string>;
  return fn({ __lions: { wrecksReady } }).then((raw) => JSON.parse(raw) as { ready: boolean | null });
}

afterEach(() => vi.useRealTimers());

describe('the building wreck readiness wait', () => {
  it('proceeds when the readback resolves true', async () => {
    const r = await run(() => Promise.resolve(true));
    expect(r.ready).toBe(true);
    expect(wrecksReadyRefusal(r.ready)).toBeNull();
  });

  it('refuses, naming the wrecks, when the readback never resolves', async () => {
    vi.useFakeTimers();
    const pending = run(() => new Promise<boolean>(() => undefined));
    await vi.advanceTimersByTimeAsync(WRECKS_READY_TIMEOUT_MS + 1);
    const r = await pending;
    expect(r.ready).toBeNull();
    expect(wrecksReadyRefusal(r.ready)).toMatch(/wreck/i);
  });

  it('refuses, naming the wrecks, when a load failed (the readback resolves false)', async () => {
    const r = await run(() => Promise.resolve(false));
    expect(r.ready).toBe(false);
    expect(wrecksReadyRefusal(r.ready)).toMatch(/wreck mesh failed/i);
  });

  it('does not resolve early while the readback is still pending', async () => {
    vi.useFakeTimers();
    let release: (v: boolean) => void = () => undefined;
    let settled = false;
    const pending = run(() => new Promise<boolean>((res) => (release = res))).then((r) => ((settled = true), r));
    await vi.advanceTimersByTimeAsync(WRECKS_READY_TIMEOUT_MS - 1000);
    expect(settled).toBe(false);
    release(true);
    expect((await pending).ready).toBe(true);
  });

  it('capture() awaits it, throws on a refusal, and does both BEFORE the settle', () => {
    const src = readFileSync(new URL('./browser.ts', import.meta.url), 'utf8');
    const wait = src.indexOf('page.evaluate(WRECKS_READY_SCRIPT)');
    const refuse = src.indexOf('throw new Error(wrecksRefusal)');
    const settle = src.indexOf('page.evaluate(BOOT_SETTLE_SCRIPT)');
    expect(wait).toBeGreaterThan(-1);
    expect(refuse).toBeGreaterThan(wait);
    expect(settle).toBeGreaterThan(refuse);
  });

  it('the battlefield console offers the readback the script calls', () => {
    const src = readFileSync(new URL('../../../packages/app/src/main.ts', import.meta.url), 'utf8');
    expect(src).toMatch(/wrecksReady: \(\) => renderer\.wrecksReady\(\)/);
  });
});
