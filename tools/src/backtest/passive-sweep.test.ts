// GH-3429: the one passive control allowed a named win, and the rule that the name goes red once the seed stops winning.
import { describe, expect, it } from 'vitest';
import { CONTROL_KNOWN_WINS, controlMisses, expectedEnd } from './passive-sweep';

const LABEL = 'beit_sahwan_2_foothold (line only)';
const held = (o: string | undefined): boolean => o === 'withdrawn';
const got = (over: Record<number, string> = {}): Map<number, string> => new Map([7, 8, 9].map((s) => [s, over[s] ?? 'withdrawn']));

describe('passive controls: known wins', () => {
  it('names Beit Sahwan II line only, seed 8, and nothing else', () => {
    expect(CONTROL_KNOWN_WINS).toEqual({ [LABEL]: { seeds: [8], issue: 'GH-3429' } });
  });
  it('the named win does not fail the control', () => {
    expect(controlMisses(LABEL, [7, 8, 9], got({ 8: 'victory' }), held)).toEqual({ missed: [], known: [8], stale: [] });
  });
  it('a win on any other seed still does, beside the named one', () => {
    expect(controlMisses(LABEL, [7, 8, 9], got({ 8: 'victory', 9: 'victory' }), held)).toEqual({ missed: [9], known: [8], stale: [] });
  });
  it('a named seed that loses is stale', () => {
    expect(controlMisses(LABEL, [7, 8, 9], got(), held)).toEqual({ missed: [], known: [], stale: [8] });
  });
  it('a named seed that ends any other way is a miss, and stale: only the win is known', () => {
    expect(controlMisses(LABEL, [7, 8, 9], got({ 8: 'ongoing' }), held)).toEqual({ missed: [8], known: [], stale: [8] });
  });
  it('the named seed is run expecting its win, and every other seed the control\'s own end', () => {
    expect([7, 8, 9].map((s) => expectedEnd(LABEL, s, 'withdrawn'))).toEqual(['withdrawn', 'victory', 'withdrawn']);
    expect(expectedEnd('ein_qasab_2_foothold (line only)', 8, 'defeat')).toBe('defeat');
  });
  it('the same seed in another control is a miss', () => {
    expect(controlMisses('ein_qasab_2_foothold (line only)', [7, 8, 9], got({ 8: 'victory' }), held)).toEqual({ missed: [8], known: [], stale: [] });
  });
});
