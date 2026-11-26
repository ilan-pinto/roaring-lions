// applyAmendmentLocale and applyChallengeLocale: the challenge text overlay (GH-1406). See challenge-locale.ts's header.
import { describe, expect, it } from 'vitest';
import { amendments, missionChallenges, type AmendmentJson, type MissionChallengeJson } from './challenges';
import { applyAmendmentLocale, applyChallengeLocale, type ChallengeLocaleOverlay } from './challenge-locale';

const amendment: AmendmentJson = { id: 'light_order', label: 'Light order', blurb: 'One rifle squad fewer.', ops: [{ op: 'remove_starting', unit: 'inf_squad', count: 1 }] as never };
const mission: MissionChallengeJson = {
  mission: 'm',
  offers: ['light_order', 'own_one'],
  own: [{ id: 'own_one', label: 'Own one', blurb: 'Its own.', ops: [] }],
  challenge: { id: 'c_one', label: 'Challenge one', blurb: 'Win it.', amendments: ['light_order'], win: { lost_at_most: 2 } },
};

describe('applyAmendmentLocale', () => {
  it('replaces the label and the blurb, and nothing else (the ops are the run, never text)', () => {
    const out = applyAmendmentLocale(amendment, { amendments: { light_order: { label: 'Ordre léger', blurb: 'Un fusil de moins.' } } });
    expect(out).toEqual({ ...amendment, label: 'Ordre léger', blurb: 'Un fusil de moins.' });
    expect(out.ops).toBe(amendment.ops);
  });
  it('falls back to English per field', () => {
    expect(applyAmendmentLocale(amendment, { amendments: { light_order: { label: 'Ordre léger' } } })).toEqual({ ...amendment, label: 'Ordre léger' });
    expect(applyAmendmentLocale(amendment, { amendments: { light_order: { blurb: 'Un fusil de moins.' } } })).toEqual({ ...amendment, blurb: 'Un fusil de moins.' });
  });
  it('returns the amendment BY REFERENCE for a null overlay, an absent id, an empty entry, an empty text and a src-only entry', () => {
    expect(applyAmendmentLocale(amendment, null)).toBe(amendment);
    expect(applyAmendmentLocale(amendment, {})).toBe(amendment);
    expect(applyAmendmentLocale(amendment, { amendments: { other: { label: 'X' } } })).toBe(amendment);
    expect(applyAmendmentLocale(amendment, { amendments: { light_order: {} } })).toBe(amendment);
    expect(applyAmendmentLocale(amendment, { amendments: { light_order: { label: '', blurb: '' } } })).toBe(amendment);
    expect(applyAmendmentLocale(amendment, { src: { 'amendments.light_order.label': 'ab12cd34' } })).toBe(amendment);
  });
  it('reads the challenge table not at all', () => {
    expect(applyAmendmentLocale(amendment, { challenges: { light_order: { label: 'X' } } })).toBe(amendment);
  });
  // `label` and `blurb` are not members of any built-in, so an id like `constructor` reaches nothing today; the guard is for the day one is. Made
  // so here, on the one prototype the lookup would reach, and restored.
  it('never reaches the prototype: an inherited member of the table is not an entry', () => {
    const odd = { ...amendment, id: 'constructor' };
    const proto = Function.prototype as unknown as Record<string, unknown>;
    proto.label = 'INHERITED';
    try {
      expect(applyAmendmentLocale(odd, { amendments: {} })).toBe(odd);
    } finally {
      delete proto.label;
    }
  });
});

describe('applyChallengeLocale', () => {
  it('replaces the named challenge text, from the CHALLENGES table by challenge id', () => {
    const out = applyChallengeLocale(mission, { challenges: { c_one: { label: 'Défi un', blurb: 'Gagnez.' } } });
    expect(out.challenge).toEqual({ ...mission.challenge, label: 'Défi un', blurb: 'Gagnez.' });
    expect(out.own).toBe(mission.own); // no own amendment is renamed, so the array is the source's
    expect(out.offers).toBe(mission.offers);
  });
  it('replaces the mission\'s own amendments, from the AMENDMENTS table by amendment id, and leaves the others', () => {
    const out = applyChallengeLocale(mission, { amendments: { own_one: { label: 'Le sien' } } });
    expect(out.own?.[0]).toEqual({ id: 'own_one', label: 'Le sien', blurb: 'Its own.', ops: [] });
    expect(out.challenge).toBe(mission.challenge);
  });
  it('never touches an id, an offer, an amendment list or a win term', () => {
    const out = applyChallengeLocale(mission, { challenges: { c_one: { label: 'Défi' } }, amendments: { own_one: { label: 'Le sien' } } });
    expect(out.mission).toBe('m');
    expect(out.offers).toEqual(['light_order', 'own_one']);
    expect(out.challenge.id).toBe('c_one');
    expect(out.challenge.amendments).toBe(mission.challenge.amendments);
    expect(out.challenge.win).toBe(mission.challenge.win);
  });
  it('returns the challenge BY REFERENCE when nothing is replaced', () => {
    expect(applyChallengeLocale(mission, null)).toBe(mission);
    expect(applyChallengeLocale(mission, {})).toBe(mission);
    expect(applyChallengeLocale(mission, { challenges: { other: { label: 'X' } }, amendments: { other: { label: 'X' } } })).toBe(mission);
  });
  it('does not touch the shipped catalogue', () => {
    const before = JSON.stringify([amendments, missionChallenges]);
    const first = missionChallenges[0];
    const overlay: ChallengeLocaleOverlay = { challenges: { [first.challenge.id]: { label: 'Changed', blurb: 'Changed' } }, amendments: Object.fromEntries([...amendments.amendments, ...(first.own ?? [])].map((a) => [a.id, { label: 'Changed', blurb: 'Changed' }])) };
    const out = applyChallengeLocale(first, overlay);
    applyAmendmentLocale(amendments.amendments[0], overlay);
    expect(out).not.toBe(first);
    expect(out.challenge.label).toBe('Changed');
    expect(JSON.stringify([amendments, missionChallenges])).toBe(before);
  });
});
