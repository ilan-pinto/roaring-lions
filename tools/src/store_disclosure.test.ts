// GH-2082 (commercial plan D0): the store page says plainly what was generated and what was authored in code, and never claims
// human-made or human-finished art. The disclosure is HOLD FOR LEAD copy (data/store/README.md, "Disclosure").
//
// Two things are checked, over EVERY `data/store/<lang>.md` found on disk (not a fixed list, so a new locale cannot arrive unchecked):
//   1. no file claims human-made art, in its own language (the header comment included, so a claim cannot hide there);
//   2. each file carries the disclosure paragraph, and it names every generative tool the provenance record names.
// The phrase lists are literals on purpose: they are the oracle, and they import nothing from the copy they judge.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..', '..');
const STORE = join(ROOT, 'data', 'store');

/** Latin-script languages fold accents (so "à la main" and "a la main" are one thing); the others are only lower-cased, since stripping
 *  combining marks would turn the Russian "й" into "и". */
const FOLDS_ACCENTS = new Set(['en', 'de', 'fr', 'es-ES']);
const fold = (lang: string, s: string): string => (FOLDS_ACCENTS.has(lang) ? s.normalize('NFD').replace(/\p{M}/gu, '') : s).toLowerCase();

/** What a "human-made" or "human-finished" claim looks like, per language. A claim is refused even when negated ("not hand-drawn"): the
 *  disclosure never needs these words, and a negation is one edit from a claim. Patterns match the folded text. */
const HUMAN_MADE: Record<string, RegExp[]> = {
  en: [
    /\bhand[- ]?(made|crafted|drawn|painted|built|finished|modell?ed|sculpted|authored|written|tuned|polished|picked|animated)\b/,
    /\bby hand\b/,
    /\bhuman[- ]?(made|crafted|authored|drawn|finished|created|written|touch|artists?)\b/,
    /\b(crafted|drawn|painted|made|created|built|designed|finished|polished|animated) by (our |the |a |real )?(artists?|humans?|people|hand|designers?|animators?)\b/,
    /\b(our|the) (art team|artists|animators)\b/,
    /\bartisan(al)?\b/,
    /\blovingly (crafted|made|built|created|designed)\b/,
  ],
  de: [
    /\bhand(gemacht|gefertigt|gezeichnet|gemalt|gebaut|modelliert|veredelt|animiert)\b/,
    /\bvon hand\b/,
    /\bhandarbeit\b/,
    /\bmenschengemacht\b/,
    /\bvon (menschen|menschenhand|unseren kunstlern|unseren kunstlerinnen|kunstlern)\s+(gemacht|geschaffen|gefertigt|gezeichnet|gestaltet|erstellt)\b/,
    /\bliebevoll (gestaltet|gemacht|gebaut|entwickelt|gefertigt|gezeichnet)\b/,
  ],
  fr: [
    /\ba la main\b/,
    /\bfait(e|s|es)? main\b/,
    /\bartisanal(e|es|aux)?\b/,
    /\b(fait|faite|faits|faites|cree|creee|crees|creees|dessine|dessinee|dessines|dessinees|realise|realisee|realises|realisees) par (des |nos |les |de vrais )?(artistes|humains|hommes|personnes|infographistes|animateurs)\b/,
    /\bavec amour\b/,
  ],
  'es-ES': [
    /\b(a mano)\b/,
    /\bartesanal(es)?\b/,
    /\b(hecho|hechos|hecha|hechas|creado|creados|creada|creadas|dibujado|dibujados|dibujada|dibujadas|disenado|disenados|disenada|disenadas) por (humanos|seres humanos|personas|artistas|nuestros artistas|animadores)\b/,
    /\bobra de (artistas|nuestros artistas)\b/,
    /\bcon mimo\b/,
  ],
  ru: [/вручную/, /ручной работы/, /рукотворн/, /(создан|нарисован|сделан)\S* (людьми|художниками|человеком)/, /наши художники/],
  'zh-Hans': [/手工/, /手绘/, /手作/, /人工制作/, /纯手/, /人类(艺术家|美术)/, /我们的(美术|艺术家|画师)/],
};

/** A claim of human-made art in `text`, or null. A language with no list is itself a failure, reported by the caller. */
function humanMadeClaim(lang: string, text: string): string | null {
  const patterns = HUMAN_MADE[lang];
  if (patterns === undefined) return null;
  const folded = fold(lang, text);
  for (const re of patterns) {
    const m = re.exec(folded);
    if (m) return m[0];
  }
  return null;
}

/** The bold lead-in of the disclosure paragraph, per language. */
const DISCLOSURE_LEAD: Record<string, string> = {
  en: '**How it was made.**',
  de: '**So ist es entstanden.**',
  fr: '**Comment il a été fait.**',
  'es-ES': '**Cómo se hizo.**',
};
/** The word for "AI" in each language's disclosure. */
const AI_WORD: Record<string, RegExp> = { en: /\bAI\b/, de: /\bKI\b/, fr: /\bIA\b/, 'es-ES': /\bIA\b/ };
/** Every generative tool `docs/ASSET_PROVENANCE.md` records as having made a shipped asset (its register, the credits paragraphs and the Meshy
 *  terms section). The page must name each, and may name no tool the record does not hold. Blender is the tool the generated models are reworked in. */
const GENERATIVE_TOOLS = ['Meshy', 'ElevenLabs', 'Google'];
const OTHER_TOOLS_NAMED = ['Blender'];

const files = readdirSync(STORE).filter((f) => f.endsWith('.md') && f !== 'README.md').sort();
const langs = files.map((f) => f.replace(/\.md$/, ''));
const raw = (l: string): string => readFileSync(join(STORE, `${l}.md`), 'utf8');
/** The visible copy: the file without its leading HTML comment. */
const copy = (l: string): string => raw(l).replace(/^<!--[\s\S]*?-->\s*/, '');
const disclosure = (l: string): string => {
  const lead = DISCLOSURE_LEAD[l];
  if (lead === undefined) return '';
  const start = copy(l).indexOf(lead);
  if (start < 0) return '';
  const rest = copy(l).slice(start);
  const end = rest.search(/\n\n/);
  return end < 0 ? rest : rest.slice(0, end);
};

describe('the store page never claims human-made art, and says what was generated (GH-2082)', () => {
  it('finds the store pages it is meant to check', () => {
    expect(langs.length).toBeGreaterThanOrEqual(4);
    expect(langs).toContain('en');
  });
  for (const l of langs) {
    describe(l, () => {
      it('has a human-made phrase list for its language (a new locale cannot arrive unchecked)', () => {
        expect(HUMAN_MADE[l], `add a HUMAN_MADE list for "${l}" in tools/src/store_disclosure.test.ts`).toBeDefined();
        expect(DISCLOSURE_LEAD[l], `add a disclosure lead-in for "${l}" and write the paragraph`).toBeDefined();
      });
      it('claims no human-made or human-finished art anywhere in the file, header comment included', () => {
        expect(humanMadeClaim(l, raw(l)), `a human-made claim in ${l}.md`).toBeNull();
      });
      it('carries the disclosure paragraph in the visible copy, naming each generative tool and saying AI', () => {
        const d = disclosure(l);
        expect(d, `the disclosure paragraph (${DISCLOSURE_LEAD[l]}) in ${l}.md`).not.toBe('');
        for (const t of [...GENERATIVE_TOOLS, ...OTHER_TOOLS_NAMED]) expect(d, `${t} in the ${l} disclosure`).toContain(t);
        expect(d).toMatch(AI_WORD[l] ?? /$^/);
      });
    });
  }
  it('names only tools the provenance record holds (the page cannot name a generator the record has never seen)', () => {
    const record = readFileSync(join(ROOT, 'docs', 'ASSET_PROVENANCE.md'), 'utf8');
    // Google is named for the main theme because the theme file's OWN record (its embedded C2PA manifest) names it, not because the register does yet.
    for (const t of [...GENERATIVE_TOOLS.filter((x) => x !== 'Google'), ...OTHER_TOOLS_NAMED]) expect(record, `${t} in docs/ASSET_PROVENANCE.md`).toContain(t);
  });
  it('names Google only while the main theme file itself carries a record that says Google (GH-2082)', () => {
    const theme = readFileSync(join(ROOT, 'assets', 'audio', 'music', 'holding_the_perimeter.mp3')).toString('latin1');
    expect(theme, 'the theme mp3 no longer carries its C2PA record: the page may not name Google').toContain('Google');
    expect(theme).toContain('c2pa');
  });
  // PR 2135 (GH-2073) removed the five generated voice takes: the page says nothing about radio lines, and says the story was drafted with the AI assistant.
  const NO_RADIO: Record<string, RegExp> = { en: /radio lines?/, de: /funkspruch|funkspruche/, fr: /transmissions? radio|repliques? radio/, 'es-ES': /transmisiones? de radio|lineas? de radio/ };
  const STORY_DRAFTED: Record<string, RegExp> = {
    en: /story, briefings and in-game text were drafted with the same ai assistant/,
    de: /geschichte, die einsatzbesprechungen und die texte im spiel wurden mit demselben ki-assistenten entworfen/,
    fr: /histoire, les briefings et les textes du jeu ont ete rediges avec le meme assistant ia/,
    'es-ES': /historia, los briefings y los textos del juego se redactaron con el mismo asistente de ia/,
  };
  for (const l of langs) {
    it(`${l}: says nothing about radio lines and says the story text was AI-drafted`, () => {
      expect(NO_RADIO[l], `a radio pattern for ${l}`).toBeDefined();
      expect(fold(l, disclosure(l))).not.toMatch(NO_RADIO[l]);
      expect(fold(l, disclosure(l))).toMatch(STORY_DRAFTED[l]);
    });
  }
});

describe('the human-made check itself can fail (each language, constructed claims; the controls pass)', () => {
  const CLAIMS: Record<string, string[]> = {
    en: ['Every model is hand-crafted.', 'Hand drawn portraits', 'All art made by our artists', 'human-made art', 'Lovingly crafted worlds', 'Painted by hand', 'Human touch in every frame', 'Our art team built it', 'Not hand-finished'],
    de: ['Alle Modelle sind handgemacht.', 'Von Hand gezeichnet', 'Handarbeit in jedem Bild', 'Von Menschen gestaltet', 'Liebevoll gestaltet'],
    fr: ['Tout est fait à la main.', 'Un jeu artisanal', 'Dessiné par nos artistes', 'Fait main', 'Créé par des humains'],
    'es-ES': ['Todo está hecho a mano.', 'Un juego artesanal', 'Dibujado por nuestros artistas', 'Creado por humanos', 'Hecho por personas'],
    ru: ['Всё сделано вручную.', 'Работа ручной работы', 'Нарисовано художниками', 'Созданы людьми'],
    'zh-Hans': ['全部手工制作', '手绘美术', '人工制作的画面', '我们的美术团队'],
  };
  for (const [l, claims] of Object.entries(CLAIMS)) {
    it(`${l}: every constructed claim is refused`, () => {
      for (const c of claims) expect(humanMadeClaim(l, c), `"${c}" should be refused in ${l}`).not.toBeNull();
    });
  }
  it('controls: the shipped disclosure of every language passes, and so do ordinary words that sit near the banned ones', () => {
    for (const l of langs) expect(humanMadeClaim(l, disclosure(l))).toBeNull();
    expect(humanMadeClaim('en', 'The handle on the gate. A handful of units. Made in Blender with a script.')).toBeNull();
    expect(humanMadeClaim('de', 'Handel und Wandel. Die Hand am Abzug.')).toBeNull();
    expect(humanMadeClaim('fr', 'Une carte à la une. La main courante.')).toBeNull();
    expect(humanMadeClaim('es-ES', 'Un hombre armado junto a la mano de obra civil.')).toBeNull();
    expect(humanMadeClaim('es-ES', 'Los mapas están escritos en código y datos.')).toBeNull();
  });
  it('a language with no list is refused by the per-file check above, so the claim test cannot pass vacuously', () => {
    expect(HUMAN_MADE.it).toBeUndefined();
    expect(Object.keys(HUMAN_MADE).sort()).toEqual(['de', 'en', 'es-ES', 'fr', 'ru', 'zh-Hans']);
  });
});

// -- the disclosure is TOTAL where the provenance record is total (steward review of GH-2082) --------------------------------------------------
// docs/ASSET_PROVENANCE.md item 7 covers EVERY image fed to Meshy for a building, vehicle or civilian, all eight ground tiles (each is its own source
// image) and all five character concepts; item 5 is the lion emblem. A sentence that says "a few" or "some" in front of those understates the record,
// and a sentence that says the game rendered the portraits is wrong (the unit portrait masters are Blender renders, tools/render_unit_portraits.py).
// The lists are literals: the oracle takes nothing from the copy it judges. Patterns match the folded text.
const MINIMISED_SOURCE_IMAGES: Record<string, RegExp> = {
  en: /\b(a few|some|several|a handful of|certain|a number of)\b[^.;]{0,60}\b(source images|source pictures|images|pictures|textures|concepts)\b/,
  de: /\b(einige|manche|ein paar|wenige|bestimmte)\b[^.;]{0,60}\b(quellbilder|bilder|bodentexturen|figurenentwurfe)\b/,
  fr: /\b(quelques|certaines?|certains|plusieurs)\b[^.;]{0,60}\b(images sources|images|textures de sol|esquisses)\b/,
  'es-ES': /\b(algunas?|algunos|ciertas?|unas pocas|unos pocos)\b[^.;]{0,60}\b(imagenes de origen|imagenes|texturas de suelo|bocetos)\b/,
};
const LION_EMBLEM: Record<string, RegExp> = { en: /lion emblem/, de: /lowenemblem/, fr: /embleme du lion/, 'es-ES': /emblema del leon/ };
const ALL_FIVE_EIGHT: Record<string, RegExp[]> = {
  en: [/\ball five\b/, /\ball eight\b/],
  de: [/\balle funf\b/, /\balle acht\b/],
  fr: [/\bles cinq\b/, /\bles huit\b/],
  'es-ES': [/\blos cinco\b/, /\blas ocho\b/],
};
const PORTRAIT_WORD: Record<string, RegExp> = { en: /portraits/, de: /portrats/, fr: /portraits/, 'es-ES': /retratos/ };

/** The sentence of `text` (split at ". ") that holds `word`, or ''. */
const sentenceWith = (text: string, word: RegExp): string => text.split(/(?<=\.)\s+/).find((s) => word.test(s)) ?? '';

describe('the disclosure says the record\'s full scope (GH-2082)', () => {
  for (const l of langs) {
    describe(l, () => {
      const d = (): string => fold(l, disclosure(l));
      it('does not shrink the source images to "a few" or "some"', () => {
        expect(MINIMISED_SOURCE_IMAGES[l], `a minimiser pattern for ${l}`).toBeDefined();
        const m = MINIMISED_SOURCE_IMAGES[l].exec(d());
        expect(m?.[0] ?? null, `"${m?.[0]}" understates provenance item 7`).toBeNull();
      });
      it('says "all" of the ground tiles and of the character concepts', () => {
        for (const re of ALL_FIVE_EIGHT[l]) expect(d(), `${re} in the ${l} disclosure`).toMatch(re);
      });
      it('names the lion emblem as having the look of generative output, tool unrecorded (item 5)', () => {
        expect(d()).toMatch(LION_EMBLEM[l]);
      });
      it('says the portraits come from Blender as well as from the game (the masters are Blender renders)', () => {
        const s = sentenceWith(d(), PORTRAIT_WORD[l]);
        expect(s, `a sentence about portraits in ${l}`).not.toBe('');
        expect(s).toContain('blender');
      });
    });
  }
  it('the checks can fail: the first-pass English and its three understatements are each refused; the corrected shapes pass', () => {
    const first = fold('en', 'The portraits and garage pictures are rendered from those models by the game itself. A few source images (some ground textures and character concepts) have no recorded origin.');
    expect(MINIMISED_SOURCE_IMAGES.en.exec(first)).not.toBeNull();
    expect(sentenceWith(first, PORTRAIT_WORD.en)).not.toContain('blender');
    expect(first).not.toMatch(LION_EMBLEM.en);
    expect(first).not.toMatch(ALL_FIVE_EIGHT.en[0]);
    const fixed = fold('en', 'The portraits are rendered from those models, in Blender or in the game. All eight ground textures and all five character concepts have no recorded origin.');
    expect(MINIMISED_SOURCE_IMAGES.en.exec(fixed)).toBeNull();
    expect(sentenceWith(fixed, PORTRAIT_WORD.en)).toContain('blender');
    expect(fixed).toMatch(ALL_FIVE_EIGHT.en[0]);
    // the other languages' minimisers fire on a constructed "some"
    expect(MINIMISED_SOURCE_IMAGES.de.exec(fold('de', 'Einige Quellbilder haben keinen Ursprung.'))).not.toBeNull();
    expect(MINIMISED_SOURCE_IMAGES.fr.exec(fold('fr', 'Quelques images sources n\'ont pas d\'origine.'))).not.toBeNull();
    expect(MINIMISED_SOURCE_IMAGES['es-ES'].exec(fold('es-ES', 'Algunas imágenes de origen no tienen origen.'))).not.toBeNull();
  });
});
