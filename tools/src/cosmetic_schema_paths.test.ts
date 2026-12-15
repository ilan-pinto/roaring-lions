// GH-2343: every repository path that data/schemas/cosmetic.schema.json's text names exists. The schema's descriptions are the first
// thing an author reads about a cosmetic, and they had drifted: they named the retired shelf (data/store/shelf.json), its lock
// (data/store/shipped.lock) and a guard test that never existed. This holds the schema's text to the tree; it changes no constraint.
//
// What counts as a path: a run starting with one of the repository's top-level folders (`docs/`, `data/`, `tools/`, `assets/`,
// `packages/`, `art/`) anywhere in a `title` or `description`, at any depth of the schema. A trailing slash or full stop is not part of it.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(__dirname, '..', '..');
const SCHEMA = 'data/schemas/cosmetic.schema.json';

const PATH = /\b(?:docs|data|tools|assets|packages|art)\/[A-Za-z0-9_./-]*[A-Za-z0-9_]/g;

/** Every `title` and `description` string in a schema, at any depth. */
function texts(node: unknown, out: string[] = []): string[] {
  if (Array.isArray(node)) for (const v of node) texts(v, out);
  else if (node !== null && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if ((k === 'description' || k === 'title') && typeof v === 'string') out.push(v);
      else texts(v, out);
    }
  }
  return out;
}

function pathsIn(text: string): string[] {
  return [...text.matchAll(PATH)].map((m) => m[0]);
}

const schema: unknown = JSON.parse(readFileSync(resolve(ROOT, SCHEMA), 'utf8'));
const named = [...new Set(texts(schema).flatMap(pathsIn))].sort();

describe('cosmetic.schema.json names only paths that exist (GH-2343)', () => {
  it('reads the paths a text names (literal oracle)', () => {
    expect(pathsIn('a lock (data/store/shipped.lock), `tools/src/x.test.ts`; a crest in assets/ui/avatars/shelf/.')).toEqual([
      'data/store/shipped.lock',
      'tools/src/x.test.ts',
      'assets/ui/avatars/shelf',
    ]);
    expect(texts({ description: 'a', properties: { x: { description: 'b', items: [{ title: 'c' }] } } })).toEqual(['a', 'b', 'c']);
  });

  it('finds the guards the schema names (not vacuous)', () => {
    // The schema names its guards; an extractor that found nothing would pass the existence check below vacuously.
    expect(named).toContain('tools/validate_cosmetics.mjs');
    expect(named).toContain('tools/src/validate_cosmetics.test.ts');
    expect(named).toContain('tools/src/no_paid_surface.test.ts');
  });

  it.each(named)('%s exists', (p) => {
    expect(existsSync(resolve(ROOT, p)), `${SCHEMA} names ${p}, which is not in the tree`).toBe(true);
  });
});
