/**
 * GH-1406: challenge and amendment labels and blurbs resolve through a locale overlay. Each assertion below was watched to fail against a
 * one-line mutation of `challenge-text.ts`, of `challenge.ts`'s three readers or of `main.ts`'s install (named in the commit message).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { amendments, challengeOf, missionChallenges } from '@lions/data';
import type { LedgerData } from '@lions/sim';
import { missions } from '@lions/data/content';
import { challengeRung, amendmentOffer, offeredAmendments } from './challenge';
import { loadChallengeOverlay, localizedAmendment, localizedChallenge, setChallengeOverlay } from './challenge-text';

const BREACH = 'beit_sahwan_breach';
const library = amendments.amendments;
const beaten = { roe: 95, ticks: 8000, lost: 0, carriesAll: true, objectivesDone: [] as string[] };
/** Beit Sahwan II is open once First Light and Recon are won. */
const opened: LedgerData = { 'campaign.completed_missions': [BREACH, 'beit_sahwan_1_recon'] };

afterEach(() => {
  setChallengeOverlay(null);
  vi.restoreAllMocks();
});

describe('challenge-text', () => {
  it('shows English with no overlay, by reference', () => {
    expect(localizedAmendment(library[0])).toBe(library[0]);
    expect(localizedChallenge(missionChallenges[0])).toBe(missionChallenges[0]);
  });

  it('shows the overlay text for the id it names, and English for every other', () => {
    setChallengeOverlay({ amendments: { [library[0].id]: { label: 'Libellé' } }, challenges: { [missionChallenges[0].challenge.id]: { blurb: 'Texte' } } });
    expect(localizedAmendment(library[0]).label).toBe('Libellé');
    expect(localizedAmendment(library[0]).blurb).toBe(library[0].blurb);
    expect(localizedAmendment(library[1])).toBe(library[1]);
    expect(localizedChallenge(missionChallenges[0]).challenge.blurb).toBe('Texte');
    expect(localizedChallenge(missionChallenges[0]).challenge.label).toBe(missionChallenges[0].challenge.label);
    expect(localizedChallenge(missionChallenges[1])).toBe(missionChallenges[1]);
  });

  it('asks at CALL time: an overlay installed after import, and then cleared, changes what the next read says', () => {
    const before = localizedAmendment(library[0]).label;
    setChallengeOverlay({ amendments: { [library[0].id]: { label: 'Plus tard' } } });
    expect(localizedAmendment(library[0]).label).toBe('Plus tard');
    setChallengeOverlay(null);
    expect(localizedAmendment(library[0]).label).toBe(before);
  });

  it('never writes into the shared catalogue', () => {
    const before = JSON.stringify([amendments, missionChallenges]);
    setChallengeOverlay({ amendments: { [library[0].id]: { label: 'X', blurb: 'X' } }, challenges: { [missionChallenges[0].challenge.id]: { label: 'X', blurb: 'X' } } });
    localizedAmendment(library[0]);
    localizedChallenge(missionChallenges[0]);
    expect(JSON.stringify([amendments, missionChallenges])).toBe(before);
  });
});

describe('the readers a player sees go through it (challenge.ts)', () => {
  const foothold = missions.beit_sahwan_2_foothold as unknown as Parameters<typeof amendmentOffer>[0];

  it('amendmentOffer: the challenge name and blurb on the deploy panel, with the same ids and win terms', () => {
    const english = amendmentOffer(foothold, opened);
    expect(english).not.toBeNull();
    setChallengeOverlay({ challenges: { quiet_souk: { label: 'Souk calme', blurb: 'Le souk reste calme.' } } });
    const offer = amendmentOffer(foothold, opened);
    expect(offer?.challenge.label).toBe('Souk calme');
    expect(offer?.challenge.blurb).toBe('Le souk reste calme.');
    expect(offer?.challenge.id).toBe('quiet_souk');
    expect(offer?.challenge.win).toEqual(english?.challenge.win);
    expect(offer?.offers).toEqual(english?.offers);
  });

  it('offeredAmendments: the library AND a mission\'s own amendment, in the mission\'s offer order', () => {
    const c = challengeOf(BREACH);
    if (c === undefined) throw new Error('no challenge for the breach mission');
    const english = offeredAmendments(c);
    setChallengeOverlay({ amendments: { light_order: { label: 'Ordre léger' }, breach_no_jeep: { label: 'Pas de roues rapides', blurb: 'La jeep reste.' } } });
    const out = offeredAmendments(c);
    expect(out.map((a) => a.id)).toEqual(english.map((a) => a.id));
    expect(out.find((a) => a.id === 'light_order')?.label).toBe('Ordre léger');
    expect(out.find((a) => a.id === 'breach_no_jeep')).toMatchObject({ label: 'Pas de roues rapides', blurb: 'La jeep reste.' });
    expect(out.find((a) => a.id === 'no_medic')).toEqual(english.find((a) => a.id === 'no_medic'));
  });

  it('challengeRung: the debrief line names the challenge, and the amendments it needs, in the overlay\'s words', () => {
    setChallengeOverlay({ challenges: { thin_wire: { label: 'Fil mince' } }, amendments: { light_order: { label: 'Ordre léger' }, no_medic: { label: 'Sans médecin' } } });
    const unarmed = challengeRung(BREACH, ['breach_no_jeep'], null, beaten, 6);
    expect(unarmed?.text).toContain('Fil mince');
    expect(unarmed?.text).toContain('Ordre léger');
    expect(unarmed?.text).toContain('Sans médecin');
    const armed = challengeRung(BREACH, ['light_order', 'no_medic'], null, beaten, 6);
    expect(armed?.text).toContain('Fil mince');
  });

  it('reads English with no overlay (the same line as before)', () => {
    const rung = challengeRung(BREACH, ['breach_no_jeep'], null, beaten, 6);
    expect(rung?.text).toContain('Thin Wire');
    expect(rung?.text).toContain('Light order');
  });
});

describe('loadChallengeOverlay', () => {
  it('never fetches for en, and asks for `<base>locales/<lang>/challenges.json` otherwise', async () => {
    const fetched: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      fetched.push(url);
      return { ok: true, status: 200, json: async () => ({ challenges: { thin_wire: { label: 'Fil mince' } } }) } as unknown as Response;
    });
    expect(await loadChallengeOverlay('en', '/')).toBeNull();
    expect(fetched).toEqual([]);
    expect(await loadChallengeOverlay('fr', '/game/')).toEqual({ challenges: { thin_wire: { label: 'Fil mince' } } });
    expect(fetched).toEqual(['/game/locales/fr/challenges.json']);
    vi.unstubAllGlobals();
  });
});

/** Non-test source files under packages/app/src, as [path relative to it, code with comment lines blanked]. */
function appSources(): [string, string][] {
  const root = __dirname;
  const out: [string, string][] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.ts$/.test(name) && !/\.test\.ts$|\.test-helper\.ts$/.test(name)) {
        const code = readFileSync(p, 'utf8')
          .split('\n')
          .map((l) => (/^\s*(\/\/|\/\*|\*)/.test(l) ? '' : l))
          .join('\n');
        out.push([relative(root, p), code]);
      }
    }
  };
  walk(root);
  return out;
}

describe('the wiring (source guards; main.ts cannot be mounted in a unit test)', () => {
  const sources = appSources();
  const main = sources.find(([f]) => f === 'main.ts')?.[1] ?? '';

  it('main.ts installs the overlay beside the structure overlay, from the locale chosen at boot', () => {
    expect(main).toMatch(/setStructureOverlay\(await loadStructureOverlay\(lang, BASE\)\);\s*(?:\/\/[^\n]*\n\s*)*setChallengeOverlay\(await loadChallengeOverlay\(lang, BASE\)\);/);
  });

  it('no screen reads an amendment or a challenge text straight off the catalogue', () => {
    const readers = sources.filter(([f, code]) => !/^challenge(-text)?\.ts$/.test(f) && /\bamendments\b[^;\n]*from '@lions\/data'|\bmissionChallenges\b/.test(code)).map(([f]) => f);
    expect(readers).toEqual([]);
  });
});
