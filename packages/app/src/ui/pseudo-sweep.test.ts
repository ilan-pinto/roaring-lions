// @vitest-environment jsdom
/**
 * GH-1406: "a complete pseudo-locale loads with no unbracketed chrome string". `validate:ui`'s i18n regex cannot see a string that reaches a
 * DOM sink through a VARIABLE (`const label = 'Foo'; el.textContent = label`), and the pseudo capture that would catch it needs a browser,
 * which CI runs only as a report. This is the part of that check a jsdom mount can do: each shell screen is mounted under the pseudo-locale
 * (`en` through `pseudo`, which brackets every string that goes through `t()` in ⟦ ⟧), and every letter on a text node or an accessible-name
 * attribute that lies OUTSIDE those brackets did NOT go through `t()`: a bracket elsewhere in the same string excuses nothing, so
 * `t('x') + ' raw English'` is caught.
 *
 * What may stay unbracketed is named below, one exact string per entry with its reason, and the list must be exact in BOTH directions: a string
 * outside the brackets that is no entry fails (a new chrome string that bypassed `t()`), and an entry that no swept screen still shows
 * unbracketed fails (an entry that has become false is deleted, so the list cannot go stale). Swept: Settings, the menu, Free play, Saves and (GH-1406 S3)
 * the Brigade (with one unit's bay open), the Stores (each shelf), the credits, the campaign board and the profile (signed out and signed in). Screens
 * that need a running world (the HUD, the debrief, the versus lobby) are not mountable here: the report-only `ui:shots --pseudo` capture remains the
 * check for them.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { mapManifest, units as unitCatalogue } from '@lions/data';
import worldJson from '../../../../data/campaign/world.json';
import countriesJson from '../../../../data/campaign/countries.json';
import { DEFAULT_SETTINGS, type Settings } from '../settings';
import { LOCALES } from '../i18n/locales';
import { setCatalogue } from '../i18n/t';
import en from '../i18n/en.json';
import { pseudo } from '../i18n/pseudo';
import { memoryLedgerStore } from '../ledger-store';
import { showSettings } from './settings-panel';
import { freePlayMapIds, showMenu, showSandbox } from './menu';
import { SANDBOX_FLAGS } from '../sandbox-help';
import { showSaves } from './saves';
import { showBrigade, type BrigadeUnit } from './brigade';
import { CREDITS } from '../credits-data';
import { showCredits } from './credits';
import { showProfile } from './profile';
import { showStores } from './stores';
import { showCampaign } from './menu';
import { parseCountries, parseWorld } from '../campaign';
import { unusedA2Client } from '../account/fixtures';
import type { AccountClient, MeResult } from '../account/client';

type Hit = string;

/** Every LETTER, in any script: outside a pseudo span there should be none, an accented one included (the transform only writes those inside). */
const LETTER = /\p{L}/u;
/** One whole pseudo span with no span inside it (`pseudo()` writes `⟦…⟧`; a `t()` string passed as another's parameter nests one). */
const SPAN = /⟦[^⟦⟧]*⟧/g;
/** Joins a screen's text nodes, so a span that a tag splits across nodes (`innerHTML` around translated text) still pairs up; never in copy. */
const NODE_BREAK = '\uE000';

/**
 * The pieces of `s` that lie outside every pseudo span, trimmed, that carry a letter: a string `t()` never saw. Spans are removed innermost
 * first until none is left, so a nested span goes too; a bracket with no partner is itself reported, as the piece it starts or ends.
 * `t('x') + ' raw English'` yields `raw English`: a bracket anywhere in the string no longer excuses the rest of it.
 */
export function outsideSpans(s: string): Hit[] {
  let rest = s;
  for (let prev = ''; prev !== rest; ) {
    prev = rest;
    rest = rest.replace(SPAN, NODE_BREAK);
  }
  return rest.split(NODE_BREAK).map((piece) => piece.trim()).filter((piece) => LETTER.test(piece));
}

/** Every text node (read together, in document order) and accessible-name attribute under `root`, reduced to what lies outside the pseudo spans. */
export function unbracketed(root: HTMLElement): Hit[] {
  const texts: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n !== null; n = walker.nextNode()) texts.push(n.textContent ?? '');
  const out = outsideSpans(texts.join(NODE_BREAK));
  for (const el of root.querySelectorAll('[aria-label],[title],[placeholder],[alt]')) {
    for (const a of ['aria-label', 'title', 'placeholder', 'alt']) {
      const v = el.getAttribute(a);
      if (v !== null) out.push(...outsideSpans(v));
    }
  }
  return out;
}

/** The fixture's menu version, printed on the lockup's version line. */
const FIXTURE_VERSION = '0.0.0';
/** The campaign world's own name in this test's fixture (`showMenu`'s `world`), data like a map name. */
const FIXTURE_WORLD = 'The Sahar Basin';

/** The campaign world, parsed as the shell parses it. */
const WORLD = parseWorld(worldJson);
/** The one unit the Brigade sweep opens (its bay shows the unit's blurb). */
const OPENED_UNIT = 'recon_drone';
const blurbOf = (id: string): string => (unitCatalogue as Record<string, { blurb?: string }>)[id]?.blurb ?? '';

/**
 * What may stay unbracketed: each ENTRY is one exact string with its reason, never a pattern, and the list is exact in both directions. A string
 * outside the spans that is no entry fails (a chrome string that bypassed `t()`), and an entry that no swept screen shows fails (it has become
 * false, so it is deleted). The derived entries are expanded one per string for the same reason: every endonym is on the settings screen and
 * every Free play map card's name is on the picker, so a single map name moved under `t()` turns its own entry red.
 */
const ALLOWED: ReadonlyMap<string, string> = new Map<string, string>([
  // The brand lockup (`mark.ts`: "401st Ari'im Brigade" and the game's name): a proper name, not chrome. "st" is the ordinal's own <span>.
  ['Roaring Lions', 'brand'],
  ['st', 'brand'],
  ["Ari'im Brigade", 'brand'],
  // The lockup's version line under the menu's mark: the unit's name, a middle dot and "V" with the build (`mark.ts`, not a catalogue string).
  [`Ari'im Brigade · V ${FIXTURE_VERSION}`, 'version line'],
  [FIXTURE_WORLD, 'world name'],
  // A language is shown in its own language (`LOCALES[].name`), by design: "English" must read "English" under every locale.
  ...LOCALES.map((l): [string, string] => [l.name, 'endonym']),
  // The names of the maps on the Free play cards (`freePlayMapIds()`, `mapManifest[id].name`), as the data has them. THERE IS NO MAP-NAME
  // OVERLAY YET, so these are English under every locale: a gap of GH-1406, listed until a map overlay exists.
  ...freePlayMapIds().map((id): [string, string] => [mapManifest[id as keyof typeof mapManifest].name, 'map name']),
  // The developer flags of the Free play options (`&roe`, `&tunnel`, ...), on each box's title: sandbox-only tools, shown as their URL
  // parameter. A flag Free play has by default gets no box (`freePlayDefault`), so no title either.
  ...SANDBOX_FLAGS.filter((f) => f.freePlayDefault !== true).map((f): [string, string] => [`&${f.name}`, 'dev flag']),

  // GH-1406 S3. Brigade and the Stores show the roster's own text: a unit's name, and the blurb of the one unit the Brigade sweep opens
  // (`OPENED_UNIT`). It is DATA like a map name -- it has a locale overlay (`unit-text.ts`) that this jsdom mount does not install -- so it is
  // English here and is not pseudo-transformed anywhere. Only these units are shown, so a unit renamed or dropped turns its entry red.
  ...kdfRoster().map((u): [string, string] => [u.name, 'unit name']),
  [blurbOf(OPENED_UNIT), 'unit blurb'],
  // The credits: a proper name, a library's name and version, a licence's own name and two licence and source links, as the credits data
  // spells them (`credits-data.ts`). Credits are attributions, not chrome: a translation would misname the licensor.
  ...CREDITS.people.map((p): [string, string] => [p, 'credits: a person']),
  ...CREDITS.libraries.flatMap((l): [string, string][] => [[`${l.name} ${l.version}`, 'credits: a library'], [`— ${l.licence}`, 'credits: a licence name']]),
  ...CREDITS.assets.flatMap((a): [string, string][] => [[a.sourceUrl, 'credits: a source link'], [a.licenceUrl, 'credits: a licence link']]),
  // The campaign board. A town's pin reads `<name> <done>/<of>` (a place name, as the menu's world line, and two numerals); a region's card reads
  // its name, and its faction and doctrine joined by a middle dot. Place names have an overlay (`place-text.ts`) this mount does not install;
  // THE FACTION AND DOCTRINE HAVE NONE, so they are English under every locale: a gap of GH-1406 (S4), listed until it is closed.
  ...WORLD.regions.flatMap((r): [string, string][] => [
    [r.name, 'region name'],
    [`${r.faction} · ${r.doctrine}`, 'region faction and doctrine (no overlay yet, GH-1406 S4)'],
    ...r.towns.map((tw): [string, string] => [`${tw.name} 0/${tw.missions.length}`, 'town pin: name and progress']),
  ]),
]);

/** The real KDF roster as `main.ts` builds it for the garage and the Stores (the unit text is data, so it is the catalogue's own). */
function kdfRoster(): BrigadeUnit[] {
  return Object.values(unitCatalogue)
    .filter((u) => u.faction === 'kdf')
    .map((u) => {
      const raw = 'unlock' in u ? (u.unlock as { roe_rating_min?: number; stars_min?: number; after_mission?: string; price?: number }) : undefined;
      return {
        id: u.id,
        name: u.name,
        role: u.role,
        unlock: raw && { roeMin: raw.roe_rating_min, starsMin: raw.stars_min, afterMission: raw.after_mission, price: raw.price, bought: false },
        isKamikaze: false,
        transportSlots: 0,
        isSoft: false,
        canCarry: null,
        canEmbark: false,
        upgrades: 'upgrades' in u ? u.upgrades : undefined,
      };
    });
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

/** An account client that answers every call with the quietest honest reply; `me` is the one the screen under test reads. */
function accountStub(me: MeResult): AccountClient {
  return {
    enabled: true,
    open: async () => true,
    me: async () => me,
    steamStart: async () => ({ url: 'https://steam.example/login' }),
    providers: async () => ['steam', 'google'],
    googleStart: async () => ({ url: 'https://google.example/login' }),
    logout: async () => 'ok',
    logoutAll: async () => 'ok',
    patchProfile: async () => 'ok',
    deleteIdentity: async () => 'ok',
    exportData: async () => new Blob(['{}']),
    deleteAccount: async () => 'ok',
    gone: async () => 'unknown',
    ...unusedA2Client,
    matches: async () => ({ ok: true, status: 200, body: { matches: [], next: null, record: { won: 0, lost: 0, drawn: 0 } } }),
    coins: async () => ({ ok: true, status: 200, body: { rows: [], next: null } }),
  } as AccountClient;
}

const memStore = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

const SIGNED_IN: MeResult = {
  kind: 'signedIn',
  publicId: 'ABCD2345',
  displayName: 'Ilan',
  showRecord: false,
  avatar: { kind: 'preset', id: 'crest-chevrons', chosen: false },
  createdDay: 0,
  fresh: true,
  identities: [{ id: 'ident-1', provider: 'steam', label: null, createdAt: 1, lastUsedDay: null, steamId: '76561197960287930' }],
} as MeResult;

async function mountEverything(): Promise<Record<string, HTMLElement>> {
  setCatalogue('pseudo', en as Record<string, string>, pseudo);
  let settings: Settings = structuredClone(DEFAULT_SETTINGS);
  const settingsDeps = {
    get: () => settings,
    set: vi.fn((next: Settings) => { settings = next; }),
    fullscreen: null,
    audio: { setGains: vi.fn() },
    locales: LOCALES,
    keymap: null,
    build: '0.68.0',
    commit: '0123456789abcdef0123456789abcdef01234567',
    onChange: () => () => {},
    back: '/',
  };
  const screens: Record<string, HTMLElement> = {};
  const mount = (name: string, show: (stage: HTMLElement) => unknown): HTMLElement => {
    const stage = document.createElement('div');
    document.body.appendChild(stage);
    show(stage);
    screens[name] = stage;
    return stage;
  };
  mount('settings', (s) => showSettings(s, settingsDeps));
  mount('menu', (s) => showMenu(s, { base: '/', version: FIXTURE_VERSION, world: { name: FIXTURE_WORLD } as never, tutorial: { id: 'beit_sahwan_0_tutorial', name: 'Tutorial', done: true } }));
  mount('free play', (s) => showSandbox(s, {}));
  mount('saves', (s) => showSaves(s, { store: memoryLedgerStore(), build: '0.68.0', now: () => 1_700_000_000_000, back: '/', download: () => {}, pickFile: async () => null, onChanged: () => {} }));

  // GH-1406 S3: the screens that need a roster, a world or an account. Each is mounted on real data and driven one step so a second view of it
  // (a selected unit's bay, a shelf, a signed-in profile) is swept too.
  const roster = kdfRoster();
  const brigade = mount('brigade', (s) => showBrigade(s, { units: roster, ledger: {}, missionName: () => undefined, baseOf: (id: string) => (unitCatalogue as Record<string, Record<string, unknown>>)[id] ?? { id }, possibleStars: 78 } as never));
  brigade.querySelector<HTMLButtonElement>(`.rl-garage__card[data-unit="${OPENED_UNIT}"]`)?.click();
  const stores = (shelf: 'early' | 'cosmetics' | 'receipts'): void => {
    mount(`stores (${shelf})`, (s) => showStores(s, { units: roster, ledger: {}, credits: 0, owned: {}, coinSrc: (size: number) => `/ui/roar_coin/roar_coin_${size}.png`, missionName: () => undefined, shelf } as never));
  };
  stores('early');
  stores('cosmetics');
  stores('receipts');
  mount('credits', (s) => showCredits(s, { base: '/', build: '0.68.0', back: '/', fetchText: async () => 'licence body text' }));
  mount('campaign', (s) => showCampaign(s, { base: '/', world: parseWorld(worldJson), countries: parseCountries(countriesJson), ledger: {} }));
  for (const [name, me] of [['profile (signed out)', { kind: 'signedOut' } as MeResult], ['profile (signed in)', SIGNED_IN]] as const) {
    mount(name, (s) => showProfile(s, { client: accountStub(me), store: memStore(), query: new URLSearchParams(), telemetryPlayer: () => 'tel-player', rotateTelemetry: () => undefined, pauseTelemetry: () => () => undefined, navigate: () => undefined, reload: () => undefined }));
  }
  await flush();
  return screens;
}

describe('the pseudo-locale brackets every string on the shell screens that mount in jsdom (GH-1406)', () => {
  let screens: Record<string, HTMLElement> = {};
  beforeAll(async () => {
    screens = await mountEverything();
  });

  it('mounts real screens (so an empty scan cannot pass)', () => {
    for (const [name, stage] of Object.entries(screens)) {
      expect((stage.textContent ?? '').length, name).toBeGreaterThan(50);
      // at least one string DID go through t(): the pseudo transform is live
      expect(stage.textContent, name).toMatch(/⟦/);
    }
  });

  // GH-1406 S3: a screen that mounted only its loading state, or one whose second view never opened, would sweep clean and prove nothing. Each
  // screen must show the pseudo form of one string only its FINISHED view carries (`pseudo(en[key])`, the form `t()` writes).
  it('each screen reached the view it is swept for (the signed-in profile, a shelf, the opened bay), not only its first paint', () => {
    const marks: Record<string, string> = {
      brigade: 'garage.title',
      'stores (early)': 'stores.shelf.early',
      'stores (receipts)': 'stores.shelf.receipts',
      credits: 'credits.madeBy',
      campaign: 'nav.backToMenu',
      'profile (signed out)': 'profile.title',
      'profile (signed in)': 'profile.avatar.change',
    };
    const missing = Object.entries(marks).filter(([name, key]) => !(screens[name]?.textContent ?? '').includes(pseudo((en as Record<string, string>)[key]))).map(([name, key]) => `${name}: ${key}`);
    expect(missing).toEqual([]);
    // and the signed-in profile shows what the signed-out one does not
    expect(screens['profile (signed out)']?.textContent).not.toContain(pseudo((en as Record<string, string>)['profile.avatar.change']));
  });

  it('every string with letters is inside a pseudo span or is an entry on the named list', () => {
    const offenders = Object.entries(screens).flatMap(([name, stage]) => unbracketed(stage).filter((h) => !ALLOWED.has(h)).map((h) => `${name}: ${h}`));
    expect(offenders).toEqual([]);
  });

  it('each entry on the list is still true: an entry no swept screen shows unbracketed is deleted', () => {
    const seen = new Set(Object.values(screens).flatMap((stage) => unbracketed(stage)));
    const stale = [...ALLOWED].filter(([entry]) => !seen.has(entry)).map(([entry, why]) => `${why}: ${entry}`);
    expect(stale).toEqual([]);
  });

  it('the scanner can fail: a string that bypassed t() is found, in a text node and in an accessible name', () => {
    const stage = document.createElement('div');
    stage.innerHTML = '<p>⟦Ŝáṽé⟧</p><p>Save game</p><button aria-label="Close panel">x</button><span title="⟦Ŝáṽé⟧">y</span>';
    expect(unbracketed(stage)).toEqual(['Save game', 'x', 'y', 'Close panel']);
  });

  it('a bracket no longer excuses the rest of its string: raw text beside a span, a nested span, a span split by a tag, a lone bracket', () => {
    expect(outsideSpans('⟦Ŝáṽéš⟧ and your old games')).toEqual(['and your old games']);
    expect(outsideSpans('Load ⟦Ŝáṽéš⟧')).toEqual(['Load']);
    expect(outsideSpans('⟦Ļöáð ⟦Ŝļöţ⟧ ñöŵ⟧')).toEqual([]);
    expect(outsideSpans('⟦ á · 4 ⟧ ⟦ƀ⟧ 12')).toEqual([]);
    expect(outsideSpans('Close ⟧')).toEqual(['Close ⟧']);
    expect(outsideSpans('⟦Ŝáṽé')).toEqual(['⟦Ŝáṽé']);
    // A span a tag splits across text nodes still pairs up. The known limit: a node placed INSIDE a translated span is read as part of it
    // ("the" below), which only DOM surgery on a `t()` string could produce; a parameter is accented by the transform itself.
    const split = document.createElement('div');
    split.innerHTML = '<p>⟦Ŝéé <b>ţĥé</b> ɱáþ⟧</p><p>⟦Ŝéé <b>the</b> ɱáþ⟧ raw</p>';
    expect(unbracketed(split)).toEqual(['raw']);
  });
});
