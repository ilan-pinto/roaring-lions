// GH-2349: `parseSlot`'s refusals and defaults, and `completedOf`. Oracles are literals: the refusal key is spelled
// out, never read back from `SAVE_ERROR_NOT_A_SAVE`, and the version is the number 1, never `SAVE_VERSION`.
import { describe, expect, it } from 'vitest';
import { completedOf, parseSlot } from './slot';

const NOT_A_SAVE = 'saves.error.notASave';

/** A slot every refusal case starts from, so each case breaks exactly one field. */
const base = (): Record<string, unknown> => ({
  version: 1,
  id: 'slot-1',
  name: 'First save',
  savedAt: 1234,
  build: 'b-77',
  ledger: { 'campaign.completed_missions': ['m_alpha'] },
  account: {},
  tutorialDone: true,
});
const json = (over: Record<string, unknown>, drop: readonly string[] = []): string => {
  const o = { ...base(), ...over };
  for (const k of drop) delete o[k];
  return JSON.stringify(o);
};

describe('parseSlot: refusals', () => {
  it('accepts the base slot, so every refusal below is the one field it breaks', () => {
    expect(() => parseSlot(json({}))).not.toThrow();
  });
  it('refuses text that is not JSON', () => {
    expect(() => parseSlot('{"version": 1,')).toThrow(NOT_A_SAVE);
  });
  it('refuses an array', () => {
    expect(() => parseSlot(JSON.stringify([base()]))).toThrow(NOT_A_SAVE);
  });
  // An array has no `version`, so the version check refuses it too: the array clause of the object check is guarded by
  // the non-object ledger case below. `null` is the case only the object check refuses with the key (without it,
  // reading `null.version` throws a TypeError instead).
  it('refuses JSON null', () => {
    expect(() => parseSlot('null')).toThrow(NOT_A_SAVE);
  });
  it('refuses a wrong version', () => {
    expect(() => parseSlot(json({ version: 2 }))).toThrow(NOT_A_SAVE);
  });
  it('refuses a missing id', () => {
    expect(() => parseSlot(json({}, ['id']))).toThrow(NOT_A_SAVE);
  });
  it('refuses a non-string id', () => {
    expect(() => parseSlot(json({ id: 7 }))).toThrow(NOT_A_SAVE);
  });
  it('refuses a missing name', () => {
    expect(() => parseSlot(json({}, ['name']))).toThrow(NOT_A_SAVE);
  });
  it('refuses a non-string name', () => {
    expect(() => parseSlot(json({ name: ['First save'] }))).toThrow(NOT_A_SAVE);
  });
  it('refuses a non-object ledger', () => {
    expect(() => parseSlot(json({ ledger: ['m_alpha'] }))).toThrow(NOT_A_SAVE);
  });
  it('refuses a non-object account', () => {
    expect(() => parseSlot(json({ account: 'brigade' }))).toThrow(NOT_A_SAVE);
  });
});

describe('parseSlot: defaults', () => {
  it('keeps savedAt, build and tutorialDone when they are well typed', () => {
    const s = parseSlot(json({}));
    expect(s.version).toBe(1);
    expect(s.id).toBe('slot-1');
    expect(s.name).toBe('First save');
    expect(s.savedAt).toBe(1234);
    expect(s.build).toBe('b-77');
    expect(s.tutorialDone).toBe(true);
  });
  it('defaults savedAt to 0, build to the empty string and tutorialDone to false when absent', () => {
    const s = parseSlot(json({}, ['savedAt', 'build', 'tutorialDone']));
    expect(s.savedAt).toBe(0);
    expect(s.build).toBe('');
    expect(s.tutorialDone).toBe(false);
  });
  it('defaults the same three when mistyped', () => {
    const s = parseSlot(json({ savedAt: '1234', build: 77, tutorialDone: 'true' }));
    expect(s.savedAt).toBe(0);
    expect(s.build).toBe('');
    expect(s.tutorialDone).toBe(false);
  });
  it('carries the sanitised ledger: an element sanitiseLedger drops is absent from the slot', () => {
    const s = parseSlot(
      json({
        ledger: {
          'campaign.completed_missions': ['m_alpha', 7, 'm_beta'],
          'roster.surviving_units': [{ type: 'inf_squad', veterancy: 1 }, { type: 5, veterancy: 1 }],
          'mission.own_key': 'kept as stored',
        },
      })
    );
    expect(s.ledger).toStrictEqual({
      'campaign.completed_missions': ['m_alpha', 'm_beta'],
      'roster.surviving_units': [{ type: 'inf_squad', veterancy: 1 }],
      'mission.own_key': 'kept as stored',
    });
  });
});

describe('completedOf', () => {
  it('keeps only the string entries of campaign.completed_missions', () => {
    const done = completedOf({ 'campaign.completed_missions': ['m_alpha', 3, null, { id: 'x' }, 'm_beta'] });
    expect([...done].sort()).toStrictEqual(['m_alpha', 'm_beta']);
  });
  it('is empty for a non-object ledger', () => {
    // The last is an array that CARRIES the key, so only the record check's array clause can refuse it.
    const keyedArray = Object.assign(['m_alpha'], { 'campaign.completed_missions': ['m_alpha'] });
    for (const ledger of [null, undefined, 'm_alpha', 5, keyedArray]) expect(completedOf(ledger).size).toBe(0);
  });
  it('is empty for a missing key, and for a key that is not an array', () => {
    expect(completedOf({ 'roster.reserve': [] }).size).toBe(0);
    expect(completedOf({ 'campaign.completed_missions': 'm_alpha' }).size).toBe(0);
  });
});
