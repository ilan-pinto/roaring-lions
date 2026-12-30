/**
 * GH-2527: canonical-json.ts is the text content-digest.ts and mission-save.ts hash (save and resume, replay and content digests), and
 * until now it was reached only through other tests. Every expected value here is a LITERAL string, never JSON.stringify of the same
 * input: a recomputed right-hand side would move with the function and could not fail.
 */
import { describe, expect, it } from 'vitest';
import { canonicalJson } from './canonical-json';

describe('canonicalJson: keys sorted in UTF-16 code-unit order, at every depth', () => {
  it('sorts upper case before lower case, digit keys as text (not as numbers), and non-ASCII after ASCII', () => {
    // Insertion order is deliberately scrambled; Object.keys would put the integer-like keys first in NUMERIC order ("1", "9", "10").
    const v = { b: 1, B: 2, '10': 3, '9': 4, a: 5, '1': 6, é: 7 };
    expect(canonicalJson(v)).toBe('{"1":6,"10":3,"9":4,"B":2,"a":5,"b":1,"é":7}');
  });

  it('UTF-16 code-unit order, not code-point order: an astral key (a surrogate pair, 0xD83D...) sorts before U+FF61', () => {
    expect(canonicalJson({ '\uff61': 1, '\u{1F600}': 2 })).toBe('{"\u{1F600}":2,"\uff61":1}');
  });

  it('sorts nested objects too, inside objects and inside arrays', () => {
    const v = { z: { y: 1, x: { d: 1, c: 2 } }, a: [{ n: 1, m: 2 }, { B: 1, A: 2 }] };
    expect(canonicalJson(v)).toBe('{"a":[{"m":2,"n":1},{"A":2,"B":1}],"z":{"x":{"c":2,"d":1},"y":1}}');
  });

  it('keeps arrays in their own order, and writes the empty containers', () => {
    expect(canonicalJson([3, 1, 2, 'b', 'a'])).toBe('[3,1,2,"b","a"]');
    expect(canonicalJson({ e: [], o: {} })).toBe('{"e":[],"o":{}}');
  });

  it('writes null and the booleans', () => {
    expect(canonicalJson({ t: true, f: false, n: null })).toBe('{"f":false,"n":null,"t":true}');
  });
});

describe('canonicalJson: numbers as ECMAScript writes them', () => {
  it.each([
    [1e21, '1e+21'],
    [1e20, '100000000000000000000'],
    [0.1, '0.1'],
    [-0, '0'],
    [5e-7, '5e-7'],
    [0.000001, '0.000001'],
    [-1.5, '-1.5'],
    [0.1 + 0.2, '0.30000000000000004'],
    [Number.MAX_SAFE_INTEGER, '9007199254740991'],
  ])('%s is written as %s', (n, text) => {
    expect(canonicalJson(n)).toBe(text);
    expect(canonicalJson([n])).toBe(`[${text}]`);
  });
});

describe('canonicalJson: strings escaped as JSON escapes them', () => {
  it('a quote, a backslash, a newline, a tab and a control character are escaped; U+2028 and é pass through', () => {
    expect(canonicalJson('q"b\\n\nt\t\u0001\u2028é')).toBe('"q\\"b\\\\n\\nt\\t\\u0001\u2028é"');
  });

  it('a lone surrogate is written as its escape, so the text stays well-formed', () => {
    expect(canonicalJson('\ud800')).toBe('"\\ud800"');
  });

  it('a key is escaped exactly as a value is', () => {
    expect(canonicalJson({ 'a"b': 'c\nd' })).toBe('{"a\\"b":"c\\nd"}');
  });
});

describe('canonicalJson: refuses what JSON content cannot hold, at the top level and nested', () => {
  const refusals: [string, unknown][] = [
    ['NaN', NaN],
    ['Infinity', Infinity],
    ['-Infinity', -Infinity],
    ['undefined', undefined],
    ['a function', () => 1],
  ];
  it.each(refusals)('%s at the top level throws', (_name, v) => {
    expect(() => canonicalJson(v)).toThrow(/^canonicalJson: /);
  });
  it.each(refusals)('%s inside an object throws', (_name, v) => {
    expect(() => canonicalJson({ ok: 1, deep: { bad: v } })).toThrow(/^canonicalJson: /);
  });
  it.each(refusals)('%s inside an array throws', (_name, v) => {
    expect(() => canonicalJson([1, [2, v]])).toThrow(/^canonicalJson: /);
  });

  it('the messages name what was refused', () => {
    expect(() => canonicalJson(NaN)).toThrow('canonicalJson: NaN is not a JSON number');
    expect(() => canonicalJson(undefined)).toThrow('canonicalJson: a undefined is not JSON content');
    expect(() => canonicalJson(() => 1)).toThrow('canonicalJson: a function is not JSON content');
  });

  // GH-2527 found a disagreement with the header ("throws on anything JSON content cannot hold"): an array HOLE is skipped by
  // Array.prototype.map and written as nothing, so [1, , 2] becomes the INVALID text "[1,,2]" instead of a throw. Reported, not
  // fixed (the issue forbids a source change). This pins today's output exactly, so ANY change to it goes red here: when the
  // function is made to throw, as its header promises, replace this case with a refusal.
  it('KNOWN DISAGREEMENT, pinned as it is today: a sparse array is written as the invalid text "[1,,2]", not refused', () => {
    // eslint-disable-next-line no-sparse-arrays
    expect(canonicalJson([1, , 2])).toBe('[1,,2]');
  });
});
