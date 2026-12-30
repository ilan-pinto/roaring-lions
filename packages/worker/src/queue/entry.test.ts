/**
 * GH-2715 (the R5 read of PR 2244): `decodeHead` rebuilds the object's entry head field by field; its `netPrev` check (the
 * address key for the day before, GH-2234) had no test. A head without it decodes without it, a string one round-trips, and an
 * empty or non-string one refuses the WHOLE head (the object then refuses the join), never a head with a bad key in it.
 */
import { describe, expect, it } from 'vitest';
import { decodeHead, encodeHead, type QueueHead } from './entry';

const HEAD: QueueHead = {
  memberId: 'member-1', netKey: 'net-today', band: 2, newcomer: false,
  member: { memberId: 'member-1', publicId: 'PUB00001', name: 'Name 1', showRecord: true, record: { won: 1, lost: 0, drawn: 0 } },
};
/** The head as the Worker would send it, but with `netPrev` set to anything (`encodeHead` is typed, so the raw form is built here). */
const raw = (netPrev: unknown): string => {
  const bytes = new TextEncoder().encode(JSON.stringify({ ...HEAD, netPrev }));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

describe('decodeHead: netPrev (GH-2715)', () => {
  it('a head with no netPrev decodes with none; a string one round-trips', () => {
    expect(decodeHead(encodeHead(HEAD))).toEqual(HEAD);
    expect('netPrev' in (decodeHead(encodeHead(HEAD)) ?? {})).toBe(false);
    expect(decodeHead(encodeHead({ ...HEAD, netPrev: 'net-yesterday' }))).toEqual({ ...HEAD, netPrev: 'net-yesterday' });
  });

  it('an empty, numeric, null or object netPrev refuses the whole head', () => {
    for (const bad of ['', 5, null, { k: 'v' }, ['net']]) expect(decodeHead(raw(bad)), JSON.stringify(bad)).toBeNull();
    // Control: the same raw builder with a good value decodes, so the refusals above are the field's, not the builder's.
    expect(decodeHead(raw('net-yesterday'))).toEqual({ ...HEAD, netPrev: 'net-yesterday' });
  });
});
