// GH-1751: `pnpm desktop:package --smoke` and `pnpm desktop:package -- --smoke` both parse; literal fixtures.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { USAGE, parseDesktopFlags } from '../desktop/flags.mjs';

describe('parseDesktopFlags', () => {
  it('takes the documented form, with no `--`', () => {
    expect(parseDesktopFlags(['--smoke'])).toEqual({ ok: true, flags: new Set(['--smoke']) });
    expect(parseDesktopFlags(['--skip-build', '--smoke', '--smoke-crash'])).toEqual({ ok: true, flags: new Set(['--skip-build', '--smoke', '--smoke-crash']) });
    expect(parseDesktopFlags([])).toEqual({ ok: true, flags: new Set() });
  });

  it('ignores a leading bare `--`, which pnpm 11 passes through', () => {
    expect(parseDesktopFlags(['--', '--smoke'])).toEqual({ ok: true, flags: new Set(['--smoke']) });
    expect(parseDesktopFlags(['--', '--skip-build', '--smoke'])).toEqual({ ok: true, flags: new Set(['--skip-build', '--smoke']) });
    expect(parseDesktopFlags(['--'])).toEqual({ ok: true, flags: new Set() });
  });

  it('still refuses a `--` that is not first, and any unknown flag', () => {
    expect(parseDesktopFlags(['--smoke', '--'])).toEqual({ ok: false, unknown: '--' });
    expect(parseDesktopFlags(['--', '--', '--smoke'])).toEqual({ ok: false, unknown: '--' });
    expect(parseDesktopFlags(['--smok'])).toEqual({ ok: false, unknown: '--smok' });
    expect(parseDesktopFlags(['--', '--sign'])).toEqual({ ok: false, unknown: '--sign' });
  });

  it('the usage line shows the form without `--`', () => {
    expect(USAGE).toContain('pnpm desktop:package --smoke;');
    expect(USAGE).not.toContain('desktop:package -- ');
  });

  it('build-local.mjs parses its argv through it', () => {
    const src = readFileSync(new URL('../desktop/build-local.mjs', import.meta.url), 'utf8');
    expect(src).toContain('const parsed = parseDesktopFlags(process.argv.slice(2));');
    expect(src).toContain('const args = parsed.flags;');
    expect(src).not.toMatch(/new Set\(process\.argv/);
  });
});
