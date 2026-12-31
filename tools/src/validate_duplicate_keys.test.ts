// GH-2994: a key written twice in a locale file. JSON.parse keeps the last and says nothing, so the check reads the text.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { duplicateKeyFailures, duplicateKeys } from '../validate_duplicate_keys.mjs';

const ROOT = join(import.meta.dirname, '..', '..');

describe('duplicateKeys', () => {
  it('names a key written twice, with both lines, whether or not the values agree', () => {
    expect(duplicateKeys('{\n  "a": "x",\n  "b": "y",\n  "a": "x"\n}')).toEqual([{ path: ['a'], first: 2, line: 4 }]);
    expect(duplicateKeys('{\n  "a": "x",\n  "a": "z"\n}')).toEqual([{ path: ['a'], first: 2, line: 3 }]);
  });

  it('names every repeat of a key written three times', () => {
    expect(duplicateKeys('{\n"a": 1,\n"a": 2,\n"a": 3}')).toEqual([
      { path: ['a'], first: 2, line: 3 },
      { path: ['a'], first: 2, line: 4 },
    ]);
  });

  it('looks inside nested objects and arrays, and gives the whole path', () => {
    expect(duplicateKeys('{"m": {"list": [{"t": 1}, {"t": 1, "t": 2}]}}')).toEqual([{ path: ['m', 'list', 1, 't'], first: 1, line: 1 }]);
    // The outer object goes on after an inner one closes.
    expect(duplicateKeys('{"a": {"b": 1},\n"c": [1, 2],\n"a": 3}')).toEqual([{ path: ['a'], first: 1, line: 3 }]);
  });

  it('the same key in two different objects is no duplicate', () => {
    expect(duplicateKeys('{"a": {"name": "x"}, "b": {"name": "x"}, "c": [{"name": 1}, {"name": 1}], "name": 1}')).toEqual([]);
  });

  it('is not fooled by text: a value that looks like a key, braces, quotes and backslashes in strings', () => {
    expect(duplicateKeys('{"a": "b", "b": "a", "c": "\\"a\\": {", "d": "{n, plural, one {#} other {#}}", "e": "x\\\\"}')).toEqual([]);
  });

  it('compares keys decoded: an escaped spelling is the same key', () => {
    expect(duplicateKeys('{"a": 1, "\\u0061": 2}')).toEqual([{ path: ['a'], first: 1, line: 1 }]);
  });
});

describe('duplicateKeyFailures', () => {
  it('names the file, the line of the repeat, the key and the first line', () => {
    expect(duplicateKeyFailures('en.json', '{\n  "bot.model.scripted": "Scripted",\n  "bot.model.scripted": "Scripted"\n}')).toEqual([
      'en.json:3: key "bot.model.scripted" is written twice (first on line 2); only the last one is read',
    ]);
  });

  it('says nothing of a file that does not parse: the schema gate names it', () => {
    expect(duplicateKeyFailures('en.json', '{"a": 1, "a": 2')).toEqual([]);
  });
});

describe('the shipped locale files', () => {
  it('write no key twice, the English chrome catalogue and the nested mission text among them', () => {
    const dirs = ['packages/app/src/i18n', 'data/locales'];
    const files = dirs.flatMap((d) => readdirSync(join(ROOT, d), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.json')).map((f) => `${d}/${f}`));
    expect(files).toEqual(expect.arrayContaining(['packages/app/src/i18n/en.json', 'packages/app/src/i18n/ru.json', 'data/locales/de/missions.json', 'data/locales/en/units.json']));
    expect(files.flatMap((f) => duplicateKeyFailures(f, readFileSync(join(ROOT, f), 'utf8')))).toEqual([]);
  });
});
