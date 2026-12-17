// GH-2684: the gate on `ui:shots`' coverage of the shell, on every PR. `visual-shots` (the CI job that runs the walk and publishes
// the 1400x900 captures) stays off pull requests and dev pushes (GH-2546), so a screen the walk stops capturing, or a screen the
// router gains that the walk never visits, must fail HERE, where it costs no browser.
//
// Three sources, read as text so that nothing boots: the router's route names (`packages/app/src/main.ts`, the one `new Router`),
// the names `tools/src/ui-review/shoot.ts` captures (every `shot(page, dir, '<name>')`, and the `[name, ids]` loop of the pinned
// card), and `tools/ci/ui-shot-screens.json`, which says which screen each capture shows or why a screen is not captured. The same
// JSON is what `tools/ci/ui-shots-index.mjs --screens=` counts a run's PNGs against, as a report in the run summary.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (rel: string): string => readFileSync(path.join(ROOT, rel), 'utf8');

interface ScreenList {
  resolution: string;
  screens: Record<string, string[]>;
  notShot: Record<string, string>;
}

/** Every route name in `main.ts`: each route there is an object literal with `name: '<id>'` and a `pattern:`. */
function routeNames(mainTs: string): string[] {
  return [...mainTs.matchAll(/\bname: '([a-z][a-z0-9-]*)'/g)].map((m) => m[1] ?? '').sort();
}

/** Every `pattern:` key, however its value is written: one per route, so a route whose name the reader cannot see still counts here. */
const patternKeys = (mainTs: string): number => [...mainTs.matchAll(/\bpattern:/g)].length;

/** `src` with its comments blanked: a `/* ... *\/` block, and a `//` line comment that starts a line, so a commented-out shot is not taken. */
function withoutComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/^\s*\/\/.*$/gm, '');
}

/** Every capture `shoot.ts` takes: a literal `shot(<page>, dir, '<name>')`, or a `['NN-name', [...]]` row of a loop that shoots `name`. */
function shotNames(shootTs: string): string[] {
  const code = withoutComments(shootTs);
  const literal = [...code.matchAll(/\bshot\(\s*[A-Za-z]+\s*,\s*dir\s*,\s*'([^']+)'/g)].map((m) => m[1] ?? '');
  const looped = [...code.matchAll(/\[\s*'(\d{2}[a-z]?-[^']+)'\s*,\s*\[/g)].map((m) => m[1] ?? '');
  return [...new Set([...literal, ...looped])].sort();
}

const LIST = JSON.parse(read('tools/ci/ui-shot-screens.json')) as ScreenList;
const MAIN = read('packages/app/src/main.ts');
const ROUTES = routeNames(MAIN);
const SHOTS = shotNames(read('tools/src/ui-review/shoot.ts'));
const LISTED = Object.values(LIST.screens).flat();

describe('the readers, on literal snippets', () => {
  it('reads route names and shot names, and nothing else', () => {
    expect(routeNames(`{ name: 'menu', pattern: '/' }, { name: 'versus-room', pattern: '/versus/:code' }`)).toEqual(['menu', 'versus-room']);
    expect(shotNames(`await shot(page, dir, '01-menu');\nawait shot(\n  winPage,\n  dir,\n  '24-outcome-victory'\n);\nshot(page, other, 'x');`)).toEqual([
      '01-menu',
      '24-outcome-victory',
    ]);
    expect(shotNames(`for (const [name, ids] of [\n  ['28-pinned-card', [a]],\n  ['28-pinned-chips', [a, b]],\n]) await shot(page, dir, name);`)).toEqual([
      '28-pinned-card',
      '28-pinned-chips',
    ]);
    expect(shotNames(`// await shot(page, dir, '14-saves');\n/* shot(page, dir, '13-credits') */\nawait shot(page, dir, '12-settings');`)).toEqual(['12-settings']);
    expect(patternKeys(`{ name: "menu", pattern: '/' }, { name: 'saves', pattern: '/saves' }`)).toBe(2);
  });
});

describe('ui:shots covers every shell screen (GH-2684)', () => {
  it('reads the real tree: the router has its screens and the walk its captures', () => {
    expect(ROUTES.length).toBeGreaterThanOrEqual(15);
    expect(ROUTES.length, 'a route whose name is not a single-quoted literal: the reader cannot see it').toBe(patternKeys(MAIN));
    for (const r of ['menu', 'campaign', 'mission', 'versus-room']) expect(ROUTES).toContain(r);
    expect(SHOTS.length).toBeGreaterThanOrEqual(30);
    expect(LIST.resolution).toBe('1400x900');
  });

  it('every route is a captured screen or a named exception, and the list names no route that is not there', () => {
    const covered = [...Object.keys(LIST.screens), ...Object.keys(LIST.notShot)];
    expect(ROUTES.filter((r) => !covered.includes(r)), 'a route with no screen entry: add its captures, or a reason under notShot').toEqual([]);
    expect(covered.filter((r) => !ROUTES.includes(r)), 'an entry for a route that does not exist').toEqual([]);
    expect(Object.keys(LIST.screens).filter((r) => r in LIST.notShot), 'a route both captured and excused').toEqual([]);
  });

  it('every captured screen has at least one capture, and every exception a reason', () => {
    expect(Object.entries(LIST.screens).filter(([, shots]) => shots.length === 0).map(([r]) => r)).toEqual([]);
    expect(Object.entries(LIST.notShot).filter(([, why]) => why.trim().length < 12).map(([r]) => r)).toEqual([]);
  });

  it('the captures listed are exactly the ones shoot.ts takes, each under one screen', () => {
    expect(LISTED.filter((s) => !SHOTS.includes(s)), 'listed, but shoot.ts no longer takes it').toEqual([]);
    expect(SHOTS.filter((s) => !LISTED.includes(s)), 'taken by shoot.ts, but under no screen').toEqual([]);
    expect(LISTED.length, 'a capture listed under two screens').toBe(new Set(LISTED).size);
  });
});
