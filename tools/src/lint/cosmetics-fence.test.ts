// GH-1416 C2 (guards C2's lint half and C9): a cosmetic is a look on the member's own screens and nothing else, so the sim, the net package (where
// `cleanCommand` lives), the renderer, the room's seat builder (packages/app/src/net), the mission start and the worker's match room may not import the
// cosmetics catalogue or the shelf, by name or by path. Linted through the REAL eslint config, the way tools/src/lint/webgpu-ratchet.test.ts does,
// so a block added later that replaces the fence's options (flat config keeps one `no-restricted-imports` object per file) turns this red.
// The C9 half below it scans the renderer's own text for any cosmetic id, because the lint fence cannot see a string.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const eslint = new ESLint({ cwd: ROOT });

async function fenceMessages(code: string, file: string): Promise<string[]> {
  const [res] = await eslint.lintText(code, { filePath: path.join(ROOT, file) });
  return (res?.messages ?? []).filter((m) => m.ruleId === 'no-restricted-imports' && m.message.includes('GH-1416')).map((m) => m.message.slice(0, 60));
}

const BY_NAME = "import { cosmetics } from '@lions/data';\nexport const x = cosmetics;\n";
const BY_SHELF = "import { storeShelf } from '@lions/data';\nexport const x = storeShelf;\n";
const BY_PATH_COSMETIC = "import c from '../../../data/cosmetics/frame_rope.json';\nexport const x = c;\n";
const BY_PATH_SHELF = "import s from '../../../data/store/shelf.json';\nexport const x = s;\n";
const BY_PATH_LOCK = "import s from '../../../data/store/shipped.lock';\nexport const x = s;\n";
const FIXTURES: readonly [string, string][] = [
  ['the `cosmetics` export of @lions/data', BY_NAME],
  ['the `storeShelf` export of @lions/data', BY_SHELF],
  ['a data/cosmetics file by path', BY_PATH_COSMETIC],
  ['data/store/shelf.json by path', BY_PATH_SHELF],
  ['data/store/shipped.lock by path', BY_PATH_LOCK],
];

// Where a cosmetic may not be imported, one file in each fenced zone (the files need not exist: lintText takes the path as the config's key).
const FENCED: readonly string[] = [
  'packages/sim/src/zz-cosmetics-fixture.ts',
  'packages/net/src/zz-cosmetics-fixture.ts',
  'packages/net/src/protocol.ts',
  'packages/render/src/zz-cosmetics-fixture.ts',
  'packages/render/src/three/zz-cosmetics-fixture.ts',
  'packages/render/src/three/units/zz-cosmetics-fixture.ts',
  'packages/app/src/net/zz-cosmetics-fixture.ts',
  'packages/app/src/mission-start.ts',
  'packages/worker/src/match/zz-cosmetics-fixture.ts',
];

describe('the cosmetics fence (GH-1416 C2, C9)', () => {
  for (const file of FENCED) {
    for (const [what, code] of FIXTURES) {
      it(`${file} cannot import ${what}`, async () => {
        const hit = await fenceMessages(code, file);
        expect(hit.length).toBeGreaterThan(0);
      }, 60_000);
    }
  }

  it('is not wider than it says: the app UI may import the cosmetics (the shelf, the avatar ladder and the badge surfaces live there)', async () => {
    expect(await fenceMessages(BY_NAME, 'packages/app/src/ui/zz-cosmetics-fixture.ts')).toEqual([]);
    expect(await fenceMessages(BY_SHELF, 'packages/app/src/zz-cosmetics-fixture.ts')).toEqual([]);
  }, 60_000);

  it('does not touch the names around it: the mission start may still import `formations` from @lions/data', async () => {
    expect(await fenceMessages("import { formations } from '@lions/data';\nexport const x = formations;\n", 'packages/app/src/mission-start.ts')).toEqual([]);
  }, 60_000);
});

describe('guard C9: nothing on the shelf is drawn in the world', () => {
  // The lint fence cannot see a string, so the renderer's own text is scanned for every cosmetic id and every art id of the shipped catalogue (the
  // oracle is the data, not the renderer: a renamed id is still caught). The lead's kit-mark ruling (27 Sep): no mark in the world, so the renderer
  // has no business knowing a badge, a crest or a banner by name.
  const cosmetics = readdirSync(path.join(ROOT, 'data', 'cosmetics'))
    .filter((f) => f.endsWith('.json'))
    .map((f) => JSON.parse(readFileSync(path.join(ROOT, 'data', 'cosmetics', f), 'utf8')) as { id: string; art: string[] });
  const NEEDLES = [...new Set(cosmetics.flatMap((c) => [c.id, ...c.art]))].sort();

  // An id with a separator (crest_ariim_tab, front-sur, menu_dawn_parade) is matched as a whole token; a one-word art id (steel, rope, wreath) is
  // matched only as an exact string literal, because as a substring it is half the English in the renderer ("property" holds "rope").
  const esc = (v: string): string => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const mentions = (text: string, needle: string): boolean =>
    /[-_]/.test(needle)
      ? new RegExp(`(?<![A-Za-z0-9_-])${esc(needle)}(?![A-Za-z0-9_-])`).test(text)
      : new RegExp(`(['"\`])${esc(needle)}\\1`).test(text);

  const sources = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) return sources(p);
      return /\.(ts|tsx|mjs|js|glsl|wgsl)$/.test(e.name) && !/\.test\.ts$/.test(e.name) ? [p] : [];
    });

  it('scans a real set of files for a real set of ids', () => {
    expect(NEEDLES.length).toBeGreaterThanOrEqual(30);
    expect(sources(path.join(ROOT, 'packages', 'render', 'src')).length).toBeGreaterThan(100);
  });

  it('finds no cosmetic or art id, and no `cosmetic` import, in packages/render/src', () => {
    const hits: string[] = [];
    for (const file of sources(path.join(ROOT, 'packages', 'render', 'src'))) {
      const text = readFileSync(file, 'utf8');
      for (const needle of NEEDLES) if (mentions(text, needle)) hits.push(`${path.relative(ROOT, file)}: ${needle}`);
      if (/from\s+['"][^'"]*(cosmetics?|store\/shelf)[^'"]*['"]/.test(text)) hits.push(`${path.relative(ROOT, file)}: imports a cosmetics module`);
    }
    expect(hits).toEqual([]);
  });
});
