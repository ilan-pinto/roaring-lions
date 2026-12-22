// GH-1407 / GH-1378 Q8, Q6: the Steam store page copy (data/store/<lang>.md) keeps the lead's rules, and the numbers it states are the
// repository's own, DERIVED here from the data so the guard cannot pin a literal that drifts. Since GH-2044 it also holds the premium ruling:
// the game is sold once, so no locale claims it is free or sells anything inside it. The copy is a DRAFT held for the lead; this guard
// exists so an edit cannot quietly break a ruling or drift from the build.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');
const STORE = join(ROOT, 'data', 'store');
const LANGS = ['en', 'de', 'fr', 'es-ES'] as const;
type Lang = (typeof LANGS)[number];
const text = (l: string): string => readFileSync(join(STORE, `${l}.md`), 'utf8');
/** The visible copy: the file without its leading HTML comment. */
const copy = (l: string): string => text(l).replace(/^<!--[\s\S]*?-->\s*/, '');
const section = (l: string, name: string): string => new RegExp(`## ${name}\\n([\\s\\S]*?)(?=\\n## |$)`).exec(copy(l))?.[1] ?? '';
/** Lower-case, accents stripped: "Israël", "israélien" and "Israel" are one thing to the ban list. */
const plain = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** The lead's ruling (GH-1378 Q8): this line, in each language. */
const MIDDLE_EAST: Record<Lang, string> = {
  en: 'inspired by modern Middle East conflicts',
  de: 'inspiriert von modernen Konflikten im Nahen Osten',
  fr: 'inspiré des conflits modernes au Moyen-Orient',
  'es-ES': 'inspirada en los conflictos modernos de Oriente Medio',
};
const NEVER_SOLD: Record<Lang, string> = {
  en: 'earned and never sold',
  de: 'verdient und nie verkauft',
  fr: 'se gagnent et ne se vendent jamais',
  'es-ES': 'se ganan y nunca se venden',
};
/** What coins buy, said truthfully (the lead's rule, 18 Nov 2026: coins buy new units; the Stores also sell upgrade tiers for coins, `stores.lede`). */
const COINS_BUY_UNITS: Record<Lang, string> = {
  en: 'buy new units and upgrade tiers',
  de: 'kaufen neue Einheiten und Aufrüstungsstufen',
  fr: 'achètent de nouvelles unités et des niveaux d\'amélioration',
  'es-ES': 'compran unidades nuevas y niveles de mejora',
};
/** The old promise, in each language: coins buy cosmetics only. It is no longer true and must not come back. */
const COSMETICS_PROMISE = /cosmeti[cq]|kosmet|cosm[ée]ti[cq]/i;
/** "Buy it once" (the lead's premium ruling, 4 Dec 2026, GH-2044), said the same way everywhere in a language: the short description, the bold
 *  heading and the key-features bullet. It replaces "free to play" (below), which no locale may say. */
const BUY_ONCE: Record<Lang, string> = {
  en: 'Buy it once',
  de: 'Einmal kaufen',
  fr: 'Un achat unique',
  'es-ES': 'Compra única',
};

/** The free-to-play and in-app-purchase claims, per language, as `plain()`-form regular expressions (accents stripped, lower case). The game is
 *  sold once, so no locale may claim it is free or sells anything inside it. Each list is the universal set (the terms Steam pages carry
 *  untranslated) plus that language's own words. `ru` has no page yet: its list is here so a Russian page cannot arrive with the old claim,
 *  and the "every page has a list" test below fails for a locale added without one. */
const UNIVERSAL_BANNED = ['free[- ]?to[- ]?play', '\\bf2p\\b', 'free2play', 'freemium', '\\bin[- ]apps?\\b', 'microtransaction', 'mikrotransaktion', 'microtransacci'];
const OWN_BANNED: Record<string, string[]> = {
  en: ['(100%|completely|totally) free', 'free (download|game|forever)', 'buy (roar )?coins', 'coin packs? (are|is) (on sale|available)'],
  de: ['kostenlos', 'gratis', 'umsonst'],
  fr: ['gratuit', 'achats? integr', 'achats? in[- ]app'],
  'es-ES': ['gratis', 'gratuit', 'compras? integrad', 'compras? dentro de la aplicacion'],
  ru: ['бесплатн', 'free to play', 'встроенн\\p{L}* покупк', 'внутриигров\\p{L}* покупк', 'донат'],
};
/** Every banned phrase a page (comment included) carries, as `lang: phrase` strings. `lists` is the per-language table, so a constructed table can
 *  show the check go red. A page whose language has no list is itself a failure: the scan would otherwise read nothing and pass. */
export function paidModelHits(pages: readonly { lang: string; text: string }[], lists: Record<string, string[]> = OWN_BANNED): string[] {
  const hits: string[] = [];
  for (const { lang, text } of pages) {
    const own = lists[lang];
    if (own === undefined) {
      hits.push(`${lang}: no phrase list for this language`);
      continue;
    }
    const p = plain(text);
    for (const w of [...UNIVERSAL_BANNED, ...own]) if (new RegExp(w, 'u').test(p)) hits.push(`${lang}: ${w}`);
  }
  return hits.sort();
}
/** The mission count in words, per language, for 30 to 49, and the noun after it. A count outside the table fails with a message to add the word,
 *  so a new batch of missions moves the copy and this guard together (49 files today). */
const MISSION_WORDS: Record<Lang, { noun: string; words: Record<number, string> }> = {
  en: { noun: 'missions', words: { 30: 'Thirty', 31: 'Thirty-one', 32: 'Thirty-two', 33: 'Thirty-three', 34: 'Thirty-four', 35: 'Thirty-five', 36: 'Thirty-six', 37: 'Thirty-seven', 38: 'Thirty-eight', 39: 'Thirty-nine', 40: 'Forty', 41: 'Forty-one', 42: 'Forty-two', 43: 'Forty-three', 44: 'Forty-four', 45: 'Forty-five', 46: 'Forty-six', 47: 'Forty-seven', 48: 'Forty-eight', 49: 'Forty-nine' } },
  de: { noun: 'Einsätze', words: { 30: 'Dreißig', 31: 'Einunddreißig', 32: 'Zweiunddreißig', 33: 'Dreiunddreißig', 34: 'Vierunddreißig', 35: 'Fünfunddreißig', 36: 'Sechsunddreißig', 37: 'Siebenunddreißig', 38: 'Achtunddreißig', 39: 'Neununddreißig', 40: 'Vierzig', 41: 'Einundvierzig', 42: 'Zweiundvierzig', 43: 'Dreiundvierzig', 44: 'Vierundvierzig', 45: 'Fünfundvierzig', 46: 'Sechsundvierzig', 47: 'Siebenundvierzig', 48: 'Achtundvierzig', 49: 'Neunundvierzig' } },
  fr: { noun: 'missions', words: { 30: 'Trente', 31: 'Trente et une', 32: 'Trente-deux', 33: 'Trente-trois', 34: 'Trente-quatre', 35: 'Trente-cinq', 36: 'Trente-six', 37: 'Trente-sept', 38: 'Trente-huit', 39: 'Trente-neuf', 40: 'Quarante', 41: 'Quarante et une', 42: 'Quarante-deux', 43: 'Quarante-trois', 44: 'Quarante-quatre', 45: 'Quarante-cinq', 46: 'Quarante-six', 47: 'Quarante-sept', 48: 'Quarante-huit', 49: 'Quarante-neuf' } },
  'es-ES': { noun: 'misiones', words: { 30: 'Treinta', 31: 'Treinta y una', 32: 'Treinta y dos', 33: 'Treinta y tres', 34: 'Treinta y cuatro', 35: 'Treinta y cinco', 36: 'Treinta y seis', 37: 'Treinta y siete', 38: 'Treinta y ocho', 39: 'Treinta y nueve', 40: 'Cuarenta', 41: 'Cuarenta y una', 42: 'Cuarenta y dos', 43: 'Cuarenta y tres', 44: 'Cuarenta y cuatro', 45: 'Cuarenta y cinco', 46: 'Cuarenta y seis', 47: 'Cuarenta y siete', 48: 'Cuarenta y ocho', 49: 'Cuarenta y nueve' } },
};

/** What the repository says. */
const jsonFiles = (dir: string): string[] => readdirSync(join(ROOT, dir)).filter((f) => f.endsWith('.json'));
const missionFiles = jsonFiles('data/missions');

/** The Kedem towns and regions, read from the data so the list cannot go stale: the town part of each mission name and each region name. */
const NOT_PLACES = new Set(['Working Up', 'Tutorial Ground', 'Tile Study']);
function kedemNames(): string[] {
  const names = new Set<string>();
  const world = JSON.parse(readFileSync(join(ROOT, 'data/campaign/world.json'), 'utf8')) as { regions: { name: string }[] };
  for (const r of world.regions) {
    names.add(r.name);
    names.add(r.name.replace(/^The /, '').replace(/ Strip$/, ''));
  }
  for (const f of missionFiles) {
    const name = (JSON.parse(readFileSync(join(ROOT, 'data/missions', f), 'utf8')) as { name?: string }).name ?? '';
    const town = (name.split(/\s+[—–-]\s+/)[0] ?? '').replace(/\s+[IVX]+$/, '').trim();
    if (town !== '' && !NOT_PLACES.has(town)) names.add(town);
  }
  return [...names];
}

/** Real-world words the copy must not carry, matched from the START of a word (so "israeli" and "arabic" are caught), accents ignored: places,
 *  peoples, faiths, persons and operations. The lead's one line ("Middle East") is the only real-world name allowed. */
const BANNED_STEMS = [
  'israel', 'gaza', 'palestin', 'hamas', 'hezbol', 'hisbol', 'jerusal', 'lebanon', 'libanon', 'liban', 'syria', 'syrien', 'syrie', 'siria',
  'iraq', 'irak', 'iran', 'afghan', 'jordan', 'egypt', 'agypt', 'egipt', 'turk', 'turc', 'turqu', 'saudi', 'yemen', 'kurd', 'persia', 'persian', 'persisch', 'persan',
  'arab', 'hebre', 'hebra', 'jewish', 'juif', 'judio', 'juedisch', 'judisch', 'muslim', 'islam', 'christ', 'cristian', 'chretien', 'allah', 'sunni', 'shia', 'schii',
  'netanyahu', 'nasrallah', 'assad', 'saddam', 'bin laden', 'arafat', 'erdogan', 'putin', 'trump', 'biden', 'obama',
  'protective edge', 'cast lead', 'iron swords', 'desert storm', 'enduring freedom', 'yom kippur', 'six-day', 'gulf war',
];
/** Whole words only (short, or inside common words). */
const BANNED_WORDS = ['idf', 'jew', 'jude', 'juden', 'perse', 'persa'];
/** The words for a skirmish, in the four store languages. The lead: "no skirmish unless it exists". */
const SKIRMISH = ['skirmish', 'scharmutzel', 'escarmouche', 'escaramuza'];
/** The menu's Skirmish entry (GH-2058, PR 2087; on main since 6 Dec 2026). */
const SKIRMISH_ENTRY = "add(t('menu.nav.skirmish'), routes.skirmish()";
/** Is the skirmish word a claim the build backs? Only while the main menu offers the screen. It reads the menu source given,
 *  so the rule is testable on literals; the copy check below passes it the real menu. */
const skirmishShips = (menuSrc: string): boolean => menuSrc.includes(SKIRMISH_ENTRY);
/** Claims the build cannot back today (lead: no co-op, no skirmish unless it exists). */
const unbacked = (menuSrc: string): string[] => [
  'co-op', 'coop', 'co-operative', 'cooperative', 'kooperativ', 'cooperatif', 'cooperativo',
  ...(skirmishShips(menuSrc) ? [] : SKIRMISH),
  // GH-2746: free play left the main menu (GH-2751; a DEV build only), so the copy cannot offer it in any language.
  'free play', 'free-play', 'freies spiel', 'freien spiel', 'partie libre', 'parties libres', 'partida libre', 'partidas libres',
  'ranked', 'leaderboard', 'achievement', 'steam deck', 'controller', 'gamepad', 'ray tracing', 'pay to win', 'pay-to-win', 'loot box', 'webgpu',
];
const MENU_SRC = readFileSync(join(ROOT, 'packages/app/src/ui/menu.ts'), 'utf8');
const UNBACKED = unbacked(MENU_SRC);
const hits = (haystack: string, term: string, wholeWord: boolean): boolean =>
  new RegExp(`(^|[^a-z])${term.replace(/[-.]/g, '\\$&')}${wholeWord ? '([^a-z]|$)' : ''}`).test(haystack);

describe('the skirmish word follows the menu (GH-2748)', () => {
  it('is a backed claim while the menu has the Skirmish entry, and banned again the moment it does not', () => {
    expect(skirmishShips(`  add(t('menu.nav.skirmish'), routes.skirmish(), 'secondary', false);`)).toBe(true);
    expect(skirmishShips(`  add(t('menu.nav.campaign'), routes.campaign(), 'secondary', false);`)).toBe(false);
    expect(unbacked('')).toEqual(expect.arrayContaining(['skirmish', 'scharmutzel', 'escarmouche', 'escaramuza']));
    const backed = unbacked(`add(t('menu.nav.skirmish'), routes.skirmish()`);
    for (const w of ['skirmish', 'scharmutzel', 'escarmouche', 'escaramuza']) expect(backed, w).not.toContain(w);
  });
  it('the build ships it today: the menu has the entry and its English label is "Skirmish"', () => {
    expect(skirmishShips(MENU_SRC)).toBe(true);
    expect(UNBACKED).not.toContain('skirmish');
    expect(JSON.parse(readFileSync(join(ROOT, 'packages/app/src/i18n/en.json'), 'utf8'))['menu.nav.skirmish']).toBe('Skirmish');
  });
});

describe('the store page copy (data/store)', () => {
  it('has exactly the four files, the English source and three AI translations', () => {
    expect(readdirSync(STORE).filter((f) => f.endsWith('.md') && f !== 'README.md').sort()).toEqual([...LANGS].map((l) => `${l}.md`).sort());
  });
  for (const l of LANGS) {
    describe(l, () => {
      it('has the five sections, the short description within Steam\'s 300 characters, and no placeholder passed off as copy', () => {
        const c = copy(l);
        expect([...c.matchAll(/^## (.+)$/gm)].map((m) => m[1])).toEqual(['Short description', 'About this game', 'Key features', 'Languages', 'System requirements']);
        expect([...section(l, 'Short description').trim()].length).toBeLessThanOrEqual(300);
        expect(section(l, 'System requirements')).toMatch(/\[(PLACEHOLDER|PLATZHALTER|MARCADOR)/);
      });
      it('keeps the lead\'s line ("inspired by modern Middle East conflicts") in the short description and the long one', () => {
        expect(section(l, 'Short description')).toContain(MIDDLE_EAST[l]);
        expect(section(l, 'About this game')).toContain(MIDDLE_EAST[l]);
      });
      it('claims nothing the build cannot back, and names no real war, place, people, person, operation or faith', () => {
        const p = plain(copy(l));
        for (const w of UNBACKED) expect(hits(p, plain(w), true), `"${w}" in ${l}.md`).toBe(false);
        for (const w of BANNED_STEMS) expect(hits(p, plain(w), false), `"${w}" in ${l}.md`).toBe(false);
        for (const w of BANNED_WORDS) expect(hits(p, w, true), `"${w}" in ${l}.md`).toBe(false);
      });
      it('names no Kedem town or region (read from the data), so a place is never pinned to the fiction', () => {
        const c = copy(l);
        const names = kedemNames();
        expect(names.length, 'the name list is not empty').toBeGreaterThan(10);
        for (const n of names) expect(new RegExp(`(^|[^\\p{L}])${n.replace(/[-.]/g, '\\$&')}([^\\p{L}]|$)`, 'u').test(c), `"${n}" in ${l}.md`).toBe(false);
      });
      it('says credits are earned and never sold, and that coins buy new units and upgrade tiers (GH-1378 Q6, as reversed by the lead on 18 Nov 2026)', () => {
        const about = section(l, 'About this game');
        expect(about).toContain(NEVER_SOLD[l]);
        expect(about).toContain(COINS_BUY_UNITS[l]);
      });
      it('makes no cosmetics-only promise anywhere in the copy (the rule was reversed)', () => {
        expect(copy(l)).not.toMatch(COSMETICS_PROMISE);
      });
      it('claims neither "no pay-to-win" nor that coins never apply against a person (the 29 Sep rule was retired on 18 Nov 2026)', () => {
        expect(copy(l)).not.toMatch(/pay[- ]to[- ]win/i);
        expect(copy(l)).not.toMatch(/against (another|a) (person|player)|contra (otra |una )?persona|contre (un autre|une) (joueur|personne)|gegen (eine|einen) (andere|anderen) (Person|Spieler)/i);
      });
      it('says nothing about which units a room fields (the standard kit fields nothing from either brigade; the copy does not claim the rooms)', () => {
        expect(copy(l)).not.toMatch(/matched[- ]kit|standard kit|bring your brigade|fields? only what you earn|work everywhere/i);
      });
      it('says "buy it once" one way: in the short description, as a bold heading, and in a key-features bullet (GH-2044)', () => {
        expect(section(l, 'Short description')).toContain(`${BUY_ONCE[l]}.`);
        expect(section(l, 'About this game')).toContain(`**${BUY_ONCE[l]}.**`);
        expect(section(l, 'Key features')).toMatch(new RegExp(`^- ${BUY_ONCE[l]}, `, 'm'));
      });
      it('states the repository\'s own numbers: the missions and the unit types (the Free Play map count went with free play, GH-2746)', () => {
        const about = section(l, 'About this game');
        const { noun, words } = MISSION_WORDS[l];
        const word = words[missionFiles.length];
        expect(word, `add the word for ${missionFiles.length} missions to MISSION_WORDS (${l}), and move the copy and README E4 with it`).toBeDefined();
        expect(about).toContain(`${word} ${noun}`);
        expect(section(l, 'Key features')).toMatch(/\b40\b/);
      });
      // Only while the menu offers it: if the entry goes, the word is banned above, and this pin steps aside rather than contradict it.
      it.runIf(skirmishShips(MENU_SRC))('names the computer matches by the menu\'s own word, "Skirmish", in the long description and a key-features bullet (the lead, 19 Dec, GH-2746)', () => {
        // The build ships in English, so the menu reads "Skirmish" in every language, and the page uses that word, not a translation.
        expect(section(l, 'About this game')).toMatch(/[^\p{L}]Skirmish[^\p{L}]/u);
        expect(section(l, 'Key features')).toMatch(/^- .*[^\p{L}]Skirmish [^\n]*(computer|Computer|ordinateur|ordenador)/mu);
      });
      it('has the same shape as the English: the same bullets, bold headings and list items', () => {
        const count = (lang: string, re: RegExp): number => (copy(lang).match(re) ?? []).length;
        expect(count(l, /^- /gm)).toBe(count('en', /^- /gm));
        expect(count(l, /^\*\*/gm)).toBe(count('en', /^\*\*/gm));
      });
    });
  }
  it('the unit-type claim ("more than 40") is true: the unit files minus civilians and the wounded', () => {
    const files = readdirSync(join(ROOT, 'data', 'units'), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.json'));
    const ids = files.map((f) => (JSON.parse(readFileSync(join(ROOT, 'data', 'units', f), 'utf8')) as { id?: string }).id).filter((x): x is string => typeof x === 'string');
    const real = ids.filter((id) => id !== 'civilians' && !id.startsWith('wounded_'));
    expect(real.length).toBeGreaterThan(40);
  });
});

describe('the game is sold once: no free-to-play or in-app-purchase claim in any locale (GH-2044, the lead\'s premium ruling of 4 Dec 2026)', () => {
  // Every page on disk, whatever its language, so a new locale is covered the day it lands. The comment at the top of a page is read too.
  const pages = readdirSync(STORE)
    .filter((f) => f.endsWith('.md') && f !== 'README.md')
    .map((f) => ({ lang: f.replace(/\.md$/, ''), text: readFileSync(join(STORE, f), 'utf8') }));

  it('reads the pages (a scan over nothing passes forever)', () => {
    expect(pages.map((p) => p.lang).sort()).toEqual(expect.arrayContaining(['de', 'en', 'es-ES', 'fr']));
    for (const p of pages) expect(p.text.length, p.lang).toBeGreaterThan(1500);
  });
  it('has a phrase list for every page it reads', () => {
    expect(pages.filter((p) => OWN_BANNED[p.lang] === undefined).map((p) => p.lang)).toEqual([]);
  });
  it('finds no free-to-play, "gratis", "kostenlos", "gratuit", "бесплатн" or in-app-purchase phrase in any page, comment included', () => {
    expect(paidModelHits(pages)).toEqual([]);
  });
  it('reads every locale\'s own words: the check goes red on a constructed old claim in each language, and on a locale with no list', () => {
    const old: Record<string, string> = {
      en: 'Free to play.',
      de: 'Kostenlos spielbar.',
      fr: 'Jouable gratuitement.',
      'es-ES': 'Gratis para jugar.',
      ru: 'Играйте бесплатно.',
    };
    for (const [lang, text] of Object.entries(old)) expect(paidModelHits([{ lang, text }]), lang).not.toEqual([]);
    expect(paidModelHits([{ lang: 'en', text: 'The game has in-app purchases.' }])).toEqual(['en: \\bin[- ]apps?\\b']);
    expect(paidModelHits([{ lang: 'it', text: 'Gratis' }])).toEqual(['it: no phrase list for this language']);
    // and it stays quiet on the premium wording in every language, so a pass is not a check that fires on everything
    for (const l of LANGS) expect(paidModelHits([{ lang: l, text: copy(l) }]), l).toEqual([]);
    expect(paidModelHits([{ lang: 'en', text: 'Buy it once.' }])).toEqual([]);
  });
});

describe('the store README does not repeat the false matched-kit claim (the standard kit stays equal; GH-2045)', () => {
  const readme = readFileSync(join(__dirname, '..', '..', 'data', 'store', 'README.md'), 'utf8');
  it('never says a matched-kit room fields what you earn, and says the Bring-your-brigade room is gone (GH-2045)', () => {
    expect(readme).not.toMatch(/fields only what you earn/i);
    expect(readme).toContain('GH-2045 removed the "Bring your brigade" room');
    expect(readme).toContain('standard kit for both sides');
    expect(readme).not.toContain('only through a "Bring your brigade" room');
  });
});
