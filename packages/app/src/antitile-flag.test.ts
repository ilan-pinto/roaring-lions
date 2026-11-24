/**
 * SPIKE (`&antitile`, 22 Nov 2026): the sandbox flag that asks the renderer for the hex-tiled ground (`antitile-flag.ts`).
 * Each spec names its one-line falsification, run by hand and listed in the commit message.
 */
import { describe, expect, it } from 'vitest';
import type { RendererOptions } from '@lions/render';
import { withAntiTile } from './antitile-flag';
import { KNOWN_PARAMS, SANDBOX_FLAGS, sandboxHelp, unknownParams } from './sandbox-help';

const opts = (): RendererOptions => ({ timeOfDay: 'day' }) as RendererOptions;
const P = (s: string): URLSearchParams => new URLSearchParams(s);

describe('&antitile (SPIKE)', () => {
  it('absent, or =0 / off / false, hands back the SAME options object: antiTile is never set', () => {
    // Falsify: return `{ options: { ...options } }` on the absent path: the identity check goes red.
    for (const q of ['?sandbox=qarn_hadid', '?antitile=0', '?antitile=off', '?antitile=false']) {
      const o = opts();
      const r = withAntiTile(o, P(q), true);
      expect(r.options).toBe(o);
      expect('antiTile' in r.options).toBe(false);
      expect(r.warning).toBeUndefined();
    }
  });
  it('bare or =1 in a sandbox turns RendererOptions.antiTile on and keeps everything else', () => {
    for (const q of ['?antitile', '?antitile=1']) {
      const r = withAntiTile(opts(), P(q), true);
      expect(r.options).toEqual({ ...opts(), antiTile: true });
    }
  });
  it('is refused outside a sandbox, with a warning, and changes nothing', () => {
    // Falsify: drop the `inSandbox` check.
    const o = opts();
    const r = withAntiTile(o, P('?antitile'), false);
    expect(r.options).toBe(o);
    expect(r.warning).toMatch(/sandbox-only/);
  });
  it('is a known parameter (no typo warning) and in the help text, but not a Free play picker box', () => {
    // Falsify: delete the KNOWN_PARAMS entry: unknownParams reports it.
    expect(KNOWN_PARAMS.some((p) => p.name === 'antitile')).toBe(true);
    expect(unknownParams(P('?sandbox=x&antitile'))).toEqual([]);
    expect(sandboxHelp({ mapId: 'm', mapIds: ['m'], on: [] })).toContain('antitile');
    expect(SANDBOX_FLAGS.some((f) => (f.name as string) === 'antitile')).toBe(false);
  });
});
