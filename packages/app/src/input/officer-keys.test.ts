import { describe, expect, it } from 'vitest';
import { OFFICERS_OPEN } from '@lions/data';
import { ACTIONS, OFFICER_ACTIONS, anyArmed, bindingsFrom, officerDevKey, rebind, resolveKey } from './keymap';
import { SANDBOX_FLAGS, officersFlag } from '../sandbox-help';

const press = (key: string, ctrlKey = false) => ({ key, ctrlKey, metaKey: false });

// GH-2845, the lead's D11: E, J, K. While officers are closed the table must not hold them, not even hidden: a player who has
// put an order on one of the three would lose that binding the day this shipped.
describe('the officer keys', () => {
  it('are out of the table while officers are closed, and their letters are free to rebind onto', () => {
    expect(OFFICERS_OPEN).toBe(false);
    expect(ACTIONS.filter((a) => a.id.startsWith('officer'))).toEqual([]);
    for (const k of ['e', 'j', 'k']) {
      expect(resolveKey(bindingsFrom({}), press(k)), k).toBeNull();
      expect(rebind(bindingsFrom({}), 'halt', k), k).toMatchObject({ ok: true });
    }
  });
  it('clash with no action on the table, and are listed and rebindable when they join it', () => {
    expect(OFFICER_ACTIONS.map((a) => [a.id, a.key, a.rebindable, a.hidden])).toEqual([['officerSelect', 'e', true, undefined], ['officerOrder1', 'j', true, undefined], ['officerOrder2', 'k', true, undefined]]);
    expect(ACTIONS.filter((a) => ['e', 'j', 'k'].includes(a.key))).toEqual([]);
  });
  it('the dev sandbox reads them straight off the keyboard', () => {
    expect(['e', 'J', 'k', 'q'].map((k) => officerDevKey(press(k)))).toEqual(['officerSelect', 'officerOrder1', 'officerOrder2', null]);
    expect(officerDevKey(press('e', true))).toBeNull();
  });
  it('Escape puts an armed officer order down', () => {
    expect(anyArmed(null, null, null, null, null, null)).toBe(false);
    expect(anyArmed(null, null, null, null, null, 'call_strike')).toBe(true);
  });
  it('&officers works in a development build alone, and the Free play picker never offers it', () => {
    const on = new URLSearchParams('sandbox=beit_sahwan_outskirts&officers');
    expect([officersFlag(on, true), officersFlag(on, false), officersFlag(new URLSearchParams(), true)]).toEqual([true, false, false]);
    expect(SANDBOX_FLAGS.some((f) => (f.name as string) === 'officers')).toBe(false);
  });
});
