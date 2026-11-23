// GH-1741: the capture waits for the insignia's distance field before it settles. `INSIGNIA_READY_SCRIPT` is a string for
// `page.evaluate`; it names only `window`, `setTimeout` and `clearTimeout`, so it runs here against a mock window with the
// real bytes (the `boot-freeze.test.ts` technique), and the refusal is the gate's own function.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { INSIGNIA_READY_SCRIPT, INSIGNIA_READY_TIMEOUT_MS, insigniaReadyRefusal } from './capture-protocol';

function run(insigniaReady: () => Promise<boolean>): Promise<{ ready: boolean | null }> {
  const fn = new Function('window', `return ${INSIGNIA_READY_SCRIPT};`) as (w: unknown) => Promise<string>;
  return fn({ __lions: { insigniaReady } }).then((raw) => JSON.parse(raw) as { ready: boolean | null });
}

afterEach(() => vi.useRealTimers());

describe('the insignia readiness wait', () => {
  it('proceeds when the readback resolves true', async () => {
    const r = await run(() => Promise.resolve(true));
    expect(r.ready).toBe(true);
    expect(insigniaReadyRefusal(r.ready)).toBeNull();
  });

  it('refuses, naming the insignia, when the readback never resolves', async () => {
    vi.useFakeTimers();
    const pending = run(() => new Promise<boolean>(() => undefined));
    await vi.advanceTimersByTimeAsync(INSIGNIA_READY_TIMEOUT_MS + 1);
    const r = await pending;
    expect(r.ready).toBeNull();
    expect(insigniaReadyRefusal(r.ready)).toMatch(/insignia/i);
  });

  it('refuses, naming the insignia, when the load failed (the readback resolves false)', async () => {
    const r = await run(() => Promise.resolve(false));
    expect(r.ready).toBe(false);
    expect(insigniaReadyRefusal(r.ready)).toMatch(/insignia.*failed to load/i);
  });

  it('does not resolve early while the readback is still pending', async () => {
    vi.useFakeTimers();
    let release: (v: boolean) => void = () => undefined;
    let settled = false;
    const pending = run(() => new Promise<boolean>((res) => (release = res))).then((r) => ((settled = true), r));
    await vi.advanceTimersByTimeAsync(INSIGNIA_READY_TIMEOUT_MS - 1000);
    expect(settled).toBe(false);
    release(true);
    expect((await pending).ready).toBe(true);
  });

  it('capture() awaits it, throws on a refusal, and does both BEFORE the settle', () => {
    const src = readFileSync(new URL('./browser.ts', import.meta.url), 'utf8');
    const wait = src.indexOf('page.evaluate(INSIGNIA_READY_SCRIPT)');
    const refuse = src.indexOf('throw new Error(insigniaRefusal)');
    const settle = src.indexOf('page.evaluate(BOOT_SETTLE_SCRIPT)');
    expect(wait).toBeGreaterThan(-1);
    expect(refuse).toBeGreaterThan(wait);
    expect(settle).toBeGreaterThan(refuse);
  });
});
