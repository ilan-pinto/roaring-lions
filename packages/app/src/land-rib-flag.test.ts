/**
 * GH-3187, the rib picture trial (`&rib=a|b`, `land-rib-flag.ts`). Each spec names its one-line falsification, run by hand
 * and listed in the commit message.
 */
import { describe, expect, it } from 'vitest';
import type { RendererOptions } from '@lions/render';
import { withLandRib } from './land-rib-flag';
import { KNOWN_PARAMS, SANDBOX_FLAGS, unknownParams } from './sandbox-help';

const cut = (): RendererOptions => ({ timeOfDay: 'day', terrainTones: { cliffs: true } }) as unknown as RendererOptions;
const uncut = (): RendererOptions => ({ timeOfDay: 'day', terrainTones: {} }) as unknown as RendererOptions;
const P = (s: string): URLSearchParams => new URLSearchParams(s);

describe('&rib (GH-3187, a picture trial)', () => {
  it('absent, or =0 / off / false, hands back the SAME options object: the rib is drawn as shipped', () => {
    // Falsify: return `{ options: { ...options } }` on the absent path.
    for (const q of ['?sandbox=tel_marum_2', '?rib=0', '?rib=off', '?rib=false']) {
      const o = cut();
      const r = withLandRib(o, P(q), true);
      expect(r.options).toBe(o);
      expect(r.warning).toBeUndefined();
    }
  });
  it('=a asks for the bedded rib and =b for the smooth summit, and keeps everything else', () => {
    // Falsify: swap the two values in RIB_WAYS.
    expect(withLandRib(cut(), P('?rib=a'), true).options).toEqual({ timeOfDay: 'day', terrainTones: { cliffs: true, ribs: 'beds' } });
    expect(withLandRib(cut(), P('?rib=b'), true).options).toEqual({ timeOfDay: 'day', terrainTones: { cliffs: true, ribs: 'smooth' } });
    expect(withLandRib(cut(), P('?rib=A'), true).options).toEqual({ timeOfDay: 'day', terrainTones: { cliffs: true, ribs: 'beds' } });
  });
  it('is refused outside a sandbox, with a warning, and changes nothing', () => {
    // Falsify: drop the `inSandbox` check.
    const o = cut();
    const r = withLandRib(o, P('?rib=a'), false);
    expect(r.options).toBe(o);
    expect(r.warning).toMatch(/sandbox-only/);
  });
  it('changes nothing on a map that does not cut its cliffs, or for a value it does not know, and says so', () => {
    // Falsify: drop the `cliffs !== true` check; or let an unknown value through as 'beds'.
    const o = uncut();
    const r = withLandRib(o, P('?rib=a'), true);
    expect(r.options).toBe(o);
    expect(r.warning).toMatch(/cuts its cliffs/);
    const c = cut();
    const u = withLandRib(c, P('?rib=c'), true);
    expect(u.options).toBe(c);
    expect(u.warning).toMatch(/not a way to draw a rib/);
    // A bare `&rib` names no way.
    expect(withLandRib(c, P('?rib'), true).options).toBe(c);
  });
  it('is a known parameter (no typo warning), and not a Free play picker box', () => {
    // Falsify: delete the KNOWN_PARAMS entry: unknownParams reports it.
    expect(KNOWN_PARAMS.some((p) => p.name === 'rib')).toBe(true);
    expect(unknownParams(P('?sandbox=tel_marum_2&rib=a'))).toEqual([]);
    expect(SANDBOX_FLAGS.map((f) => f.name as string)).not.toContain('rib');
  });
});
