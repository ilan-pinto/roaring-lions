// GH-2598: validate:ui refuses every CSS colour function written as a literal in UI source, not only rgb(). The file's
// header promises no colour literal anywhere in UI source, with no allowlist; colour comes from the palette's tokens.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { colourLiteralFailures } from '../validate_ui_palette.mjs';

const REPO = fileURLToPath(new URL('../..', import.meta.url));

describe('colourLiteralFailures (GH-2598)', () => {
  // One literal source line per colour function, as it would be written in a .ts or a .css file.
  const literals: [string, string][] = [
    ['rgb', ".a { color: rgb(200 100 50); }"],
    ['rgba', "el.style.color = 'rgba(0, 0, 0, 0.5)';"],
    ['hsl', '.b { color: hsl(30 50% 50%); }'],
    ['hsla', "el.style.background = 'hsla(30, 50%, 50%, 0.4)';"],
    ['hwb', '.c { color: hwb(120 10% 20%); }'],
    ['lab', '.d { color: lab(52% 40 59); }'],
    ['lch', '.e { color: lch(52% 72 56); }'],
    ['oklab', '.f { color: oklab(0.6 0.1 0.1); }'],
    ['oklch', "el.style.color = 'oklch(70% 0.1 50)';"],
  ];
  for (const [fn, line] of literals) {
    it(`refuses a ${fn}() literal, with its file and line`, () => {
      const src = `// line one\n${line}\n`;
      expect(colourLiteralFailures('packages/app/src/ui/x.ts', src)).toEqual([
        `packages/app/src/ui/x.ts:2  ${fn}() literal — use color-mix(in srgb, var(--token) N%, transparent)`,
      ]);
    });
  }

  it('refuses a literal whose first number has a leading dot or a sign, or whose name is upper case', () => {
    expect(colourLiteralFailures('a.css', '.a { color: rgb(.5 .2 .1); }')).toHaveLength(1);
    expect(colourLiteralFailures('a.css', '.a { color: hsl(-30 50% 50%); }')).toHaveLength(1);
    expect(colourLiteralFailures('a.css', '.a { color: OKLCH(70% 0.1 50); }')).toHaveLength(1);
  });

  it('refuses each literal on a line, not just the first', () => {
    expect(colourLiteralFailures('a.css', '.a { color: hsl(30 50% 50%); background: lab(52% 40 59); }')).toHaveLength(2);
  });

  it('passes color-mix() over tokens, in srgb and in oklch, and a function over a token', () => {
    const src = [
      '.a { color: color-mix(in srgb, var(--ink) 40%, transparent); }',
      '.b { color: color-mix(in oklch, var(--ink), transparent); }',
      '.c { color: oklch(from var(--ink) l c h); }',
      '// prose naming lab results and the hsl colour space passes',
    ].join('\n');
    expect(colourLiteralFailures('a.css', src)).toEqual([]);
  });

  it('still refuses a hex literal, and not an id or a fragment link', () => {
    expect(colourLiteralFailures('a.css', '.a { color: #c0ffee; }\n<a href="#stage">')).toEqual([
      'a.css:1  colour literal #c0ffee — use a semantic class or token',
    ]);
  });
});

describe('validate:ui itself refuses an oklch() literal in UI source (GH-2598)', () => {
  it('passes a minimal clean tree, then fails it, naming the file, once a .ts in it sets an oklch() colour', () => {
    // A copy of the gate and the few files it reads, so the gate's own main() is what is tested, not just the helper.
    // The list follows main()'s reads (ROOTS, EXTRA, THEME, PALETTE, BRAND_DIR, I18N_DIR): when the gate reads a new
    // file, add it here, or the clean run below fails first.
    const dir = mkdtempSync(join(tmpdir(), 'rl-gh2598-'));
    try {
      const copy = (rel: string): void => {
        mkdirSync(dirname(join(dir, rel)), { recursive: true });
        copyFileSync(join(REPO, rel), join(dir, rel));
      };
      for (const rel of ['tools/validate_ui_palette.mjs', 'tools/is-main.mjs', 'data/palette.json',
        'packages/app/src/ui/theme.css', 'packages/app/index.html', 'packages/render/src/overlay.ts', 'assets/brand/google-g.svg']) copy(rel);
      mkdirSync(join(dir, 'assets/campaign'), { recursive: true });
      mkdirSync(join(dir, 'packages/app/src/i18n'), { recursive: true });
      const gate = (): ReturnType<typeof spawnSync> =>
        spawnSync(process.execPath, [join(dir, 'tools/validate_ui_palette.mjs')], { encoding: 'utf8' });

      const clean = gate();
      expect(`${clean.stdout}${clean.stderr}`).toMatch(/UI palette gate: \d+ file\(s\) clean/);
      expect(clean.status).toBe(0);

      writeFileSync(join(dir, 'packages/app/src/ui/tint.ts'), "export const tint = (el: HTMLElement): void => { el.style.color = 'oklch(70% 0.1 50)'; };\n");
      const dirty = gate();
      expect(dirty.stderr).toContain('packages/app/src/ui/tint.ts:1  oklch() literal');
      expect(dirty.status).toBe(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
