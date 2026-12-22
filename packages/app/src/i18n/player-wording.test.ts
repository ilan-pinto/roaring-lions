// WP-P2 (PA-01): developer language must not reach a player.
//
// Every value in `en.json` is chrome a player can be shown, so every value is
// read here as a PLAYER would read it: ICU placeholders and plural/select
// syntax stripped, the branch text kept, HTML tags dropped. What is left must
// not carry a developer word ("debug", "ledger", "mesh", "sandbox", "flag",
// "manifest", "sheet", "console", "sprite", "synthesised", "id", "authored",
// "asset", "tick" and a few more), a raw
// snake_case token, or a placeholder that hands the player a data id
// (`{id}`, `{ids}`).
//
// Genuine uses go in `ALLOWED` by KEY, each with its reason, and an entry
// that no longer matches anything fails -- an exemption outlives its reason
// silently otherwise.
//
// What this cannot see is text that never goes through the catalogue: a
// data field (a unit name, a mission line) or a literal assigned through a
// variable (`validate_i18n.mjs`' own blind spots, named in its header). The
// pseudo-locale checks beside the HUD card and `weapon-name.test.ts` are the
// instrument for the first; this is the one for everything that IS here.
import { describe, expect, it } from 'vitest';
import en from './en.json';
import { playerText } from './player-text';

const DENY_WORDS =
  /\b(debug(ging)?|ledger|mesh(es)?|sandbox(es)?|flags?|manifests?|sheets?|console|sprites?|synthesi[sz]ed|ids?|authored|assets?|pipeline|placeholder|ticks?|null|undefined|todo|json)\b/i;
const SNAKE = /\b[A-Za-z0-9]+_[A-Za-z0-9_]+\b/;
const ID_ARGS = new Set(['id', 'ids']);

/** A key whose value genuinely needs a denied word, and why. */
const ALLOWED: Readonly<Record<string, string>> = {
  // Every hit the WP-P2 sweep found was reworded rather than exempted; the one entry below is the operator strip's.
  // Add `key: 'reason'` here for a use a player genuinely needs.
  'arena.strip.clock': 'GH-954 W1: the arena watch strip is an operator view, dev-only (the route does not exist in a production build); it names the room clock\'s tick beside the match time because a run is compared by tick',
  'arena.setup.pace': 'GH-954 W2: the arena setup screen is an operator view, dev-only (the route does not exist in a production build); the round length is the sim\'s own unit, the tick, which the CLI (--pace) and the results name',
  'arena.setup.cap': 'GH-954 W2: the same operator view; the cap is a tick count (--cap-ticks), compared by tick like the watch strip\'s clock',
  'arena.results.digest.agree': 'GH-954 W3: the arena results and replay screens are operator views, dev-only (the routes do not exist in a production build); a replay is compared with the referee by tick',
  'arena.results.digest.differ': 'GH-954 W3: the arena results and replay screens are operator views, dev-only (the routes do not exist in a production build); a replay is compared with the referee by tick',
  'arena.replay.progress': 'GH-954 W3: the arena results and replay screens are operator views, dev-only (the routes do not exist in a production build); a replay is compared with the referee by tick',
  'arena.replay.digest.same': 'GH-954 W3: the arena results and replay screens are operator views, dev-only (the routes do not exist in a production build); a replay is compared with the referee by tick',
  'arena.replay.digest.differs': 'GH-954 W3: the arena results and replay screens are operator views, dev-only (the routes do not exist in a production build); a replay is compared with the referee by tick',
  'arena.results.terms': 'GH-954 P1: the arena results screen is an operator view, dev-only (the route does not exist in a production build); a run\'s pace and cap are tick counts (--pace, --cap-ticks), the terms two records are compared by',
  'profile.publicId': 'GH-1075 A1: the player\'s own public account id, shown on their profile so they can quote it when they ask for help; the copy is the spec\'s',
  'versus.public.setup.seen': 'GH-2250 (casual queue design §5.1): Set up says a stranger will see the member\'s public account id, named "Player ID" as on the profile (`profile.publicId`)',
  'versus.public.setup.id': 'GH-2250 (casual queue design §5.1): the label beside the member\'s public account id on Set up, the profile\'s own words (`profile.publicId`)',
  'report.who': 'GH-2911: the Report dialog says what names whom: the other player by their "Player ID", the reporter by nothing; the profile\'s own words (`profile.publicId`)',
  'profile.identity.steam': 'GH-1075 A1: the linked Steam account is named by its SteamID on the profile, the number a player knows from Steam; the copy is the spec\'s',
  'versus.win.flag': 'GH-976 P3: "flag" here is the game mode\'s own name, Capture the flag, a banner a player carries off, not a setting',
  'versus.win.flag.hint': 'GH-976 P3: "flag" here is the game mode\'s own name, Capture the flag, a banner a player carries off, not a setting',
  'versus.room.win.value': 'GH-976 P3: "flag" here is the game mode\'s own name, Capture the flag, a banner a player carries off, not a setting',
  'versus.end.objective.won': 'GH-976 P3: "flag" here is the game mode\'s own name, Capture the flag, a banner a player carries off, not a setting',
  'versus.end.objective.lost': 'GH-976 P3: "flag" here is the game mode\'s own name, Capture the flag, a banner a player carries off, not a setting',
  'versus.end.mutual.mode': 'GH-976 P3: "flag" here is the game mode\'s own name, Capture the flag, a banner a player carries off, not a setting',
  'versus.flag.label': 'GH-976 P3: "flag" here is the game mode\'s own name, Capture the flag, a banner a player carries off, not a setting',
  'versus.flag.title': 'GH-976 P3: "flag" here is the game mode\'s own name, Capture the flag, a banner a player carries off, not a setting',
  'versus.flag.theirs': 'GH-976 P3: "flag" here is the game mode\'s own name, Capture the flag, a banner a player carries off, not a setting',
  'versus.flag.mine': 'GH-976 P3: "flag" here is the game mode\'s own name, Capture the flag, a banner a player carries off, not a setting',
  'hud.strip.versus': 'GH-976 P3: "flag" here is the game mode\'s own name, Capture the flag, a banner a player carries off, not a setting',
};

/** Every reason a value would read as developer language, or [] if none. */
export function wordingProblems(msg: string): string[] {
  const { text, args } = playerText(msg);
  const out: string[] = [];
  const word = DENY_WORDS.exec(text);
  if (word) out.push(`developer word "${word[0]}"`);
  const snake = SNAKE.exec(text);
  if (snake) out.push(`raw snake_case "${snake[0]}"`);
  for (const a of args) if (ID_ARGS.has(a)) out.push(`hands the player a data id ({${a}})`);
  return out;
}

const catalogue = en as Record<string, string>;

describe('player-facing wording (PA-01)', () => {
  it('reads plural and select branches as text, and drops the syntax', () => {
    // The extractor is the instrument, so it is pinned first: a stripper that
    // dropped whole `{...}` spans would never see "sheet" inside a plural.
    expect(playerText('{n} / {m} {m, plural, one {sheet} other {sheets}}').text).toBe('/ sheet sheets');
    expect(playerText('<b>debug</b> {x, select, a {on} other {off}}').text).toBe('debug on off');
    expect(playerText('Build {build}').args).toEqual(['build']);
  });

  it('catches each defect class it names (falsification inputs, run every time)', () => {
    expect(wordingProblems('meshes only')).toEqual(['developer word "meshes"']);
    expect(wordingProblems('<b>campaign ledger updated</b>')).toEqual(['developer word "ledger"']);
    expect(wordingProblems('Toggle the debug overlay')).toEqual(['developer word "debug"']);
    expect(wordingProblems('{loaded} / {expected} {expected, plural, one {sheet} other {sheets}}')).toEqual([
      'developer word "sheet"',
    ]);
    expect(wordingProblems('flagged no-fire ground (a synthesised 4×4)')[0]).toMatch(/developer word/);
    expect(wordingProblems('{id} — {effective}/{range} tiles')).toEqual(['hands the player a data id ({id})']);
    expect(wordingProblems('fired gun_120')).toEqual(['raw snake_case "gun_120"']);
    expect(wordingProblems('sheets (NAMER_HULL)')).toEqual(['developer word "sheets"', 'raw snake_case "NAMER_HULL"']);
    // ...and leaves ordinary prose alone.
    expect(wordingProblems('Pinned — suppressed past the limit, holding fire')).toEqual([]);
    expect(wordingProblems('{n, plural, one {# unit} other {# units}} inbound')).toEqual([]);
  });

  it('every en.json value reads as a player would expect, bar named exemptions', () => {
    const offenders = Object.entries(catalogue)
      .filter(([key]) => ALLOWED[key] === undefined)
      .flatMap(([key, value]) => wordingProblems(value).map((p) => `${key}: ${p} -- ${JSON.stringify(value)}`));
    expect(offenders).toEqual([]);
  });

  it('every exemption still exempts something', () => {
    const stale = Object.keys(ALLOWED).filter(
      (key) => catalogue[key] === undefined || wordingProblems(catalogue[key]).length === 0
    );
    expect(stale).toEqual([]);
  });

  it('checks the whole catalogue (vacuity guard)', () => {
    expect(Object.keys(catalogue).length).toBeGreaterThan(500);
  });

  // GH-540, Ruling (lead, 2026-10-13): running out of time is "Out of time", never "withdrawn" --
  // `withdrawn` is the internal defeat-reason id only. (`aar.well.*` "withdrew" is the ENEMY's.)
  it('no string tells the player he was withdrawn', () => {
    const hits = Object.entries(en as Record<string, string>)
      .filter(([, v]) => /\bwithdrawn\b|\bwithdrawal\b/i.test(playerText(v).text))
      .map(([k]) => k);
    expect(hits).toEqual([]);
  });
});
