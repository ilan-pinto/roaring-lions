// GH-3002: the one rule data/structure-looks.json's schema cannot say: every id it names is a structure.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { structureLookFailures } from '../validate_structure_looks.mjs';

const ROOT = join(__dirname, '..', '..');
const json = (path: string) => JSON.parse(readFileSync(join(ROOT, path), 'utf8')) as { types: Record<string, unknown> };

describe('GH-3002: structure looks name real structures', () => {
  it('the shipped file passes', () => {
    expect(structureLookFailures(json('data/structures.json'), json('data/structure-looks.json'))).toEqual([]);
  });

  it('a misspelt id is named, and a real one beside it is not', () => {
    const failures = structureLookFailures({ types: { concertina_wire: {} } }, { types: { concertina_wire: {}, concertina: {} } });
    expect(failures).toEqual(['data/structure-looks.json: "concertina" is not a structure type in data/structures.json']);
  });

  it('an inherited object key is not a structure', () => {
    expect(structureLookFailures({ types: {} }, { types: { constructor: {} } })).toHaveLength(1);
  });
});
