// @vitest-environment jsdom
//
// The sandbox picker.
//
// What this screen exists to stop is a defect the project has now shipped
// twice: a capability the code has and the UI cannot reach. `&mesh` was
// opt-in for a whole phase and `ui/menu.ts` never appended it to a single
// link, so no player reached through the menu ever saw a mesh. The menu's one
// sandbox entry was the same shape -- `?sandbox=1`, one destination, out of
// five shipped maps and four flags. (The screen builds `/free-play/<map>` now;
// `?sandbox=` still redirects onto it.)
//
// So the assertions worth having here are not "it renders". They are that
// NEITHER list is written down in the UI: the maps must be the real
// enumeration and the flags must be SANDBOX_FLAGS, or the screen can drift
// away from what actually loads and be wrong in exactly the silent way the
// sandbox banner was built to prevent.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { SANDBOX_FLAGS, readFlags, unknownParams } from '../sandbox-help';
import { matchPath, stripBase } from '../shell/router';
import { UNLISTED_MAP_IDS, showMenu, showSandbox } from './menu';
import { parseWorld } from '../campaign';
import worldJson from '../../../../data/campaign/world.json';
import en from '../i18n/en.json';

// The shipped maps the picker lists. The Ein Qasab town's maps were held out until
// their own trees landed (GH-871, GH-912); Ein Qasab itself is a card since GH-3059, and the other two
// follow one at a time, each after its own readings. Rujm Sawda was held out until the lead opened it and L8 did (GH-913), so it
// is a card now. LITERALS, so these specs do not read the answer off the code under test. Delete
// them here with the entries in menu.ts's UNLISTED_MAP_IDS.
// Wadi Tarfan (large) was held out too, unopened (GH-920 B3), and left this list when B7 opened it. Milh Flats (large) is held out, unopened (GH-920 B3).
// Milh Flats (large) was held out too, unopened (GH-920 B3), and left this list when B7 opened it.
const HELD_OUT: readonly string[] = ['ein_qasab_3', 'jebel_matar'];
const listedIds = (): string[] => Object.keys(maps).filter((id) => !HELD_OUT.includes(id));

const render = (): HTMLElement => {
  const stage = document.createElement('div');
  showSandbox(stage, maps as Record<string, MapJson>);
  return stage;
};

const mapLinks = (stage: HTMLElement): HTMLAnchorElement[] =>
  Array.from(stage.querySelectorAll<HTMLAnchorElement>('a[data-map]'));

const hrefOf = (stage: HTMLElement, id: string): string =>
  // getAttribute, not `.href`: jsdom resolves the property against the
  // document base and would compare "http://localhost:3000/free-play/x"
  // against the base-relative URL the app actually navigates with.
  stage.querySelector(`a[data-map="${id}"]`)?.getAttribute('href') ?? '';

const toggle = (stage: HTMLElement, flag: string): void => {
  const box = stage.querySelector<HTMLInputElement>(`input[data-flag="${flag}"]`);
  if (!box) throw new Error(`no checkbox for &${flag}`);
  box.checked = !box.checked;
  box.dispatchEvent(new Event('change'));
};

describe('the heading', () => {
  it('reads "Free play", not the internal "sandbox" name', () => {
    expect(render().querySelector('.rl-menu__theatre')?.textContent).toBe('Free play');
  });
});

describe('the map list', () => {
  it('offers every map @lions/data enumerates, bar the held-out one', () => {
    // The guard against a hand-written list. It cannot fail while the screen
    // iterates `maps`, and goes red the moment anyone types the ids out.
    expect(mapLinks(render()).map((a) => a.dataset.map).sort()).toEqual(listedIds().sort());
  });

  it("holds the other two Ein Qasab town maps out of the picker until each has its own readings (GH-871, GH-912, GH-3059)", () => {
    // 59 maps ship (GH-2003: The Long Crest; was 58 before Khan Rafid IV's map, the two Jurf Nadi maps and the four Mina Sahil maps; Was 51 before Khan Rafid IV's map, the two Jurf Nadi maps and the four Mina Sahil maps; 46 before the five Bir Tarsha maps; 41: the five Qasr Liwan maps; 40 before Milh Flats (large), GH-920 B3); the picker lists 57 (GH-3059: Ein Qasab; was 56 with The Long Crest, 55 before it, 48 before Khan Rafid IV's, the two Jurf Nadi and the four Mina Sahil maps; 43 before Bir Tarsha listed its five; 38 before Qasr Liwan listed its five) (Was 37 before B7 opened Milh Flats (large)). Literals, not read off the code.
    expect(Object.keys(maps)).toHaveLength(59);
    for (const id of HELD_OUT) expect(Object.keys(maps)).toContain(id);
    const stage = render();
    const links = mapLinks(stage);
    expect(links).toHaveLength(57); // GH-3059: Ein Qasab is the 57th card (was 56, with The Long Crest, GH-2003)
    for (const id of HELD_OUT) {
      expect(links.map((a) => a.dataset.map)).not.toContain(id);
      // Nothing on the screen links to it either, by any spelling of the route.
      expect(stage.innerHTML).not.toContain(id);
      expect(stage.querySelector(`a[href*="${id}"]`)).toBeNull();
    }
  });

  it('pins the unlisted set to exactly the two Ein Qasab town maps still to be listed', () => {
    // Delete the pin with the last entry. Ein Qasab left the set in GH-3059 (its own trees landed). Rujm Sawda left the set when the lead opened it (GH-913 L8), and
    // Wadi Tarfan (large) and Milh Flats (large) did when their B7s opened them (GH-920): it was
    // ['ein_qasab', 'ein_qasab_3', 'jebel_matar', 'milh_flats_l'] before this one.
    expect([...UNLISTED_MAP_IDS]).toEqual(['ein_qasab_3', 'jebel_matar']);
  });

  it('lists Ein Qasab (GH-3059), the first rain map: a card with its name and its marsh line, linking to its free-play route', () => {
    const stage = render();
    const card = stage.querySelector('a[data-map="ein_qasab"]');
    expect(card).not.toBeNull();
    expect(card?.querySelector('.rl-mapcard__name')?.textContent).toBe('Ein Qasab'); // the name is DATA, read the same in every locale
    expect(card?.querySelector('.rl-mapcard__desc')?.textContent).toMatch(/\breed marsh\b/);
    expect(card?.getAttribute('href')).toBe('/free-play/ein_qasab');
  });

  it('lists The Long Crest (GH-2003): a card with its name and an honest "large 96 by 96" line, linking to its free-play route', () => {
    const stage = render();
    const card = stage.querySelector('a[data-map="long_crest"]');
    expect(card).not.toBeNull();
    expect(card?.querySelector('.rl-mapcard__name')?.textContent).toBe(maps.long_crest.name);
    expect(card?.querySelector('.rl-mapcard__name')?.textContent).toBe('The Long Crest'); // the name is DATA, read the same in every locale
    expect(card?.querySelector('.rl-mapcard__desc')?.textContent).toMatch(/\bA large 96 by 96 map\b/);
    expect(hrefOf(stage, 'long_crest')).toContain('long_crest');
    expect(card?.getAttribute('href')).toBe('/free-play/long_crest');
  });

  it('lists Milh Flats (large) (GH-920 B7): a card with its name and an honest "large 96 by 96" line, linking to its free-play route', () => {
    const stage = render();
    const card = stage.querySelector('a[data-map="milh_flats_l"]');
    expect(card).not.toBeNull();
    expect(card?.querySelector('.rl-mapcard__name')?.textContent).toBe(maps.milh_flats_l.name);
    expect(card?.querySelector('.rl-mapcard__name')?.textContent).toBe('Milh Flats (large) — Bir Milh'); // the name is DATA, read the same in every locale
    expect(card?.querySelector('.rl-mapcard__desc')?.textContent).toMatch(/\bA large 96 by 96 map\b/);
    expect(hrefOf(stage, 'milh_flats_l')).toContain('milh_flats_l');
    expect(card?.getAttribute('href')).toBe('/free-play/milh_flats_l');
  });

  it('lists Wadi Tarfan (large) (GH-920 B7): a card with its name and an honest "large 96 by 96" line, linking to its free-play route', () => {
    const stage = render();
    const card = stage.querySelector('a[data-map="wadi_tarfan_l"]');
    expect(card).not.toBeNull();
    expect(card?.querySelector('.rl-mapcard__name')?.textContent).toBe(maps.wadi_tarfan_l.name);
    expect(card?.querySelector('.rl-mapcard__name')?.textContent).toBe('Wadi Tarfan (large) — The Three Fords'); // the name is DATA, read the same in every locale
    expect(card?.querySelector('.rl-mapcard__desc')?.textContent).toMatch(/\bA large 96 by 96 map\b/);
    expect(hrefOf(stage, 'wadi_tarfan_l')).toContain('wadi_tarfan_l');
    expect(card?.getAttribute('href')).toBe('/free-play/wadi_tarfan_l');
  });

  it('lists Rujm Sawda (GH-913 L8): a card with its name and an honest "large" line, linking to its free-play route', () => {
    const stage = render();
    const card = stage.querySelector('a[data-map="rujm_sawda"]');
    expect(card).not.toBeNull();
    expect(card?.querySelector('.rl-mapcard__name')?.textContent).toBe(maps.rujm_sawda.name);
    expect(card?.querySelector('.rl-mapcard__desc')?.textContent).toMatch(/\blarge\b/i);
    expect(hrefOf(stage, 'rujm_sawda')).toContain('rujm_sawda');
  });

  it('every unlisted id names a shipped map, so the set cannot go stale silently', () => {
    // A stale entry (a renamed or deleted map) would hide nothing and say nothing.
    expect(UNLISTED_MAP_IDS.size).toBeGreaterThan(0);
    for (const id of UNLISTED_MAP_IDS) {
      expect(Object.hasOwn(maps, id), `UNLISTED_MAP_IDS names "${id}", which is not a shipped map`).toBe(true);
    }
  });

  it('offers every map shipped in data/maps/ bar the held-out one, so a new one needs no edit here', () => {
    // The stronger form of the same rule, and the one that answers the
    // actual requirement: a map added to data/maps/ must reach this screen.
    // Read off disk rather than through the bundle, so it also catches a map
    // file that never made it into @lions/data's registry -- which would be
    // a map that ships, validates, and is unreachable from the UI.
    // Walked up from the cwd rather than derived from `import.meta.url`:
    // under `@vitest-environment jsdom` that URL is an http one and
    // `fileURLToPath` throws "The URL must be of scheme file".
    let root = process.cwd();
    for (let i = 0; i < 6 && !existsSync(join(root, 'data', 'maps')); i++) {
      root = dirname(root);
    }
    const dir = join(root, 'data', 'maps');
    expect(existsSync(dir), `no data/maps above ${process.cwd()}`).toBe(true);
    const onDisk = readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => {
        const json: unknown = JSON.parse(readFileSync(join(dir, f), 'utf8'));
        return (json as { id: string }).id;
      });
    expect(onDisk.length).toBeGreaterThan(0);
    expect(mapLinks(render()).map((a) => a.dataset.map).sort()).toEqual(onDisk.filter((id) => !HELD_OUT.includes(id)).sort());
  });

  it('shows each map by its human name, never its id -- the id is what the URL takes, not what the player reads', () => {
    const stage = render();
    const tel = stage.querySelector('a[data-map="tel_marum"]');
    const name = tel?.querySelector('.rl-mapcard__name');
    expect(name?.textContent).toBe(maps.tel_marum.name);
    expect(tel?.textContent).not.toContain('tel_marum');
    // No shipped map name carries an underscore -- the tell of an id
    // standing in for a name -- so this also catches a name regressing to one.
    expect(tel?.textContent).not.toContain('_');
  });
});

// PA-25: the picker is a set of map CARDS -- name, one line of what the ground
// is, and a picture of it -- not a list of button labels. The line is a
// catalogue string keyed by the map's own id, so a shipped map with no
// sentence is a red spec here and not a bare name on the screen.
describe('the map cards (PA-25)', () => {
  const cat = en as Record<string, string>;

  it('every listed map has a one-line description in the catalogue', () => {
    for (const id of listedIds()) {
      const line = cat[`freePlay.map.${id}`];
      expect(line, `freePlay.map.${id}`).toBeTruthy();
      // One line: a sentence that ends and does not run on.
      expect(line!.length, id).toBeLessThanOrEqual(90);
      expect(line, id).not.toContain('\n');
    }
  });

  it('GH-920 B7: a large map\'s line says it is large and gives its real size, held or listed (the number is read off the map, not typed here)', () => {
    // Rujm Sawda is 80 by 80, Wadi Tarfan (large) and Milh Flats (large) 96 by 96. The line is written by hand, so a map resized
    // without it (or a line copied from the other) is red here whether or not the card is on the picker yet. The 90-character
    // bound is the one line of the card: Milh's first line ran to 113 and only this loop would have said so once it was listed.
    for (const id of ['rujm_sawda', 'wadi_tarfan_l', 'milh_flats_l']) {
      const m = (maps as Record<string, MapJson>)[id];
      const line = cat[`freePlay.map.${id}`];
      expect(line, id).toMatch(/^A large \d+ by \d+ map/);
      expect(line, id).toContain(`${m.width} by ${m.height}`);
      expect(m.width, id).toBeGreaterThan(48);
      expect(line!.length, id).toBeLessThanOrEqual(90);
    }
  });

  it('each card carries its description beside its name', () => {
    const stage = render();
    for (const id of listedIds()) {
      const card = stage.querySelector(`a[data-map="${id}"]`);
      const want = cat[`freePlay.map.${id}`];
      // Not vacuous: an absent key must not let `undefined` equal `undefined`.
      expect(want, id).toBeTruthy();
      expect(card?.querySelector('.rl-mapcard__desc')?.textContent, id).toBe(want);
    }
  });

  describe('the preview', () => {
    const realGetContext = HTMLCanvasElement.prototype.getContext;
    afterEach(() => {
      HTMLCanvasElement.prototype.getContext = realGetContext;
    });

    it('is the map painted one pixel a tile, on every card, where a canvas exists', () => {
      // jsdom has no canvas backend; the recording stub is map-preview.test's.
      const ctx = { fillStyle: '', fillRect() {} };
      HTMLCanvasElement.prototype.getContext = (() => ctx) as unknown as HTMLCanvasElement['getContext'];
      const stage = render();
      for (const [id, m] of Object.entries(maps as Record<string, MapJson>).filter(([k]) => !HELD_OUT.includes(k))) {
        const c = stage.querySelector<HTMLCanvasElement>(`a[data-map="${id}"] canvas.rl-mapcard__preview`);
        expect(c, id).not.toBeNull();
        expect([c?.width, c?.height], id).toEqual([m.width, m.height]);
      }
    });

    it("is absent for a map the shell could not load (B6-6), and every card still reads and launches", () => {
      const ctx = { fillStyle: '', fillRect() {} };
      HTMLCanvasElement.prototype.getContext = (() => ctx) as unknown as HTMLCanvasElement['getContext'];
      const stage = document.createElement('div');
      showSandbox(stage);
      expect(mapLinks(stage).map((a) => a.dataset.map)).toEqual(listedIds());
      expect(stage.querySelectorAll('canvas').length).toBe(0);
      const card = stage.querySelector('a[data-map="tel_marum"]');
      expect(card?.querySelector('.rl-mapcard__name')?.textContent).toBe(maps.tel_marum.name);
      expect(card?.getAttribute('href')).toBe('/free-play/tel_marum');
      // One loaded map paints its card and only its card.
      const one = document.createElement('div');
      showSandbox(one, { tel_marum: maps.tel_marum as MapJson });
      expect(one.querySelectorAll('canvas').length).toBe(1);
      expect(one.querySelector('a[data-map="tel_marum"] canvas')).not.toBeNull();
    });

    it('is simply absent, and the card still reads and launches, where there is no canvas', () => {
      HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext'];
      const stage = render();
      const card = stage.querySelector('a[data-map="tel_marum"]');
      expect(card?.querySelector('canvas')).toBeNull();
      expect(card?.querySelector('.rl-mapcard__name')?.textContent).toBe(maps.tel_marum.name);
      expect(card?.getAttribute('href')).toBe('/free-play/tel_marum');
    });
  });
});

describe('the flag list', () => {
  it('offers every flag SANDBOX_FLAGS declares, and only those', () => {
    const boxes = Array.from(
      render().querySelectorAll<HTMLInputElement>('input[data-flag]')
    );
    expect(boxes.map((b) => b.dataset.flag)).toEqual(SANDBOX_FLAGS.filter((f) => f.freePlayDefault !== true).map((f) => f.name));
  });

  // The lead, 18 Nov 2026: field works are on in every KDF Free play, so the picker states them under the
  // side pick, in the table's own sentence, and offers no box that could only ever be ticked.
  it('states each Free play default under the side pick, in its catalogue sentence, never as a box', () => {
    const stage = render();
    const defaults = SANDBOX_FLAGS.filter((f) => f.freePlayDefault === true);
    expect(defaults.map((f) => f.name)).toEqual(['works']);
    for (const f of defaults) {
      expect(stage.querySelector(`input[data-flag="${f.name}"]`), f.name).toBeNull();
      const line = stage.querySelector<HTMLElement>(`.rl-sandbox__default[data-default-flag="${f.name}"]`);
      expect(line?.textContent, f.name).toBe((en as Record<string, string>)[f.labelKey]);
      expect(line?.closest('fieldset')?.classList.contains('rl-sandbox__sides'), f.name).toBe(true);
      expect(line?.hidden, f.name).toBe(false);
    }
  });

  // WP-P2 (PA-01, PA-25): the table's own blurbs are console text for a
  // developer ("a synthesised 4×4", "the kit sign ... to walk"). Each flag
  // carries its player-facing label as a catalogue key IN THE TABLE
  // (`labelKey`), so the table stays the single source -- and a new flag
  // without a sentence is a missing key, not a dev blurb on the screen.
  it('labels every flag with the catalogue sentence the table names, never the dev blurb', () => {
    const stage = render();
    const text = stage.textContent ?? '';
    for (const f of SANDBOX_FLAGS) {
      const label = (en as Record<string, string>)[f.labelKey];
      expect(label, `${f.name}.labelKey = ${String(f.labelKey)}`).toBeTruthy();
      expect(text).toContain(label);
      expect(text).not.toContain(f.blurb);
    }
  });

  it('builds each checkbox label from the flag table: a flag added there is offered with its own label', () => {
    // The strongest form of "single source": extend the table and the picker
    // follows with no edit here. The entry is removed again in `finally`.
    const added = { name: 'zz_probe' as never, blurb: 'dev text', labelKey: 'freePlay.option.kit' };
    (SANDBOX_FLAGS as unknown as unknown[]).push(added);
    try {
      const box = render().querySelector<HTMLInputElement>('input[data-flag="zz_probe"]');
      expect(box).not.toBeNull();
      expect(box?.closest('label')?.textContent).toBe((en as Record<string, string>)['freePlay.option.kit']);
    } finally {
      (SANDBOX_FLAGS as unknown as unknown[]).pop();
    }
  });

  it('keeps the flags behind a closed "Options" disclosure', () => {
    const stage = render();
    const dev = stage.querySelector<HTMLDetailsElement>('details.rl-sandbox__dev');
    expect(dev).not.toBeNull();
    expect(dev?.open).toBe(false);
    expect(dev?.querySelector('summary')?.textContent).toBe('Options');
    for (const box of stage.querySelectorAll('input[data-flag]')) expect(dev?.contains(box)).toBe(true);
  });

  it('keeps the closed Options line above the cards, where it can be found', () => {
    // Below thirty-odd map cards it would be a control nobody scrolls to.
    const stage = render();
    const firstCard = stage.querySelector('a[data-map]')!;
    const dev = stage.querySelector('details.rl-sandbox__dev')!;
    expect(dev.compareDocumentPosition(firstCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('the launch URL', () => {
  it('is the bare map when nothing is ticked', () => {
    expect(hrefOf(render(), 'tel_marum')).toBe('/free-play/tel_marum');
  });

  it('carries a ticked flag onto every map link, not just the one below it', () => {
    const stage = render();
    toggle(stage, 'sur');
    for (const a of mapLinks(stage)) {
      expect(a.getAttribute('href')).toBe(`/free-play/${a.dataset.map}?sur`);
    }
  });

  it('combines flags, and drops one that is unticked again', () => {
    const stage = render();
    toggle(stage, 'tunnel');
    toggle(stage, 'sur');
    expect(hrefOf(stage, 'tel_marum')).toBe('/free-play/tel_marum?tunnel&sur');
    toggle(stage, 'tunnel');
    expect(hrefOf(stage, 'tel_marum')).toBe('/free-play/tel_marum?sur');
  });

  it('produces a URL the shell reads back as the same pick', () => {
    // The round trip is the assertion that matters: a URL this screen builds
    // and the router/`readFlags`/`unknownParams` disagree about is a picker
    // that looks like it works and silently launches something else. The map
    // is a PATH segment now, so the router's own matcher is what has to find
    // it -- pulling it back out with a second regex here would be an oracle
    // that agrees with itself.
    const stage = render();
    toggle(stage, 'roe');
    toggle(stage, 'kit');
    const url = new URL(hrefOf(stage, 'wadi_halam_basin'), 'http://localhost:3000');
    expect(matchPath('/free-play/:map', stripBase('/', url.pathname))).toEqual({
      map: 'wadi_halam_basin',
    });
    const params = url.searchParams;
    expect(readFlags(params)).toEqual({
      roe: true,
      tunnel: false,
      sur: false,
      civ: false,
      ditch: false,
      decals: false,
      rubble: false,
      ragdoll: false,
      kit: true,
      works: false,
      soft: false,
      gate: false,
    });
    expect(unknownParams(params)).toEqual([]);
  });

  // The URL used to be spelled out on screen (`?sandbox=MAP_ID&tunnel`) as a
  // dev readout. It is gone: a player reading this screen should see maps and
  // extras, never the query string those clicks build -- the same defect
  // class as a raw gate expression or a raw mission id reaching the DOM.
  it('never prints the URL it will navigate with, on the page or in a flag label', () => {
    const stage = render();
    toggle(stage, 'tunnel');
    expect(stage.querySelector('.rl-sandbox__url')).toBeNull();
    const text = stage.textContent ?? '';
    expect(text).not.toContain('/free-play/');
    expect(text).not.toContain('?sandbox=');
    expect(text).not.toContain('MAP_ID');
    // The flag's own name moved to the label's `title` (hover text, not
    // rendered text), so `&roe` and friends must not appear in the visible
    // text content either.
    for (const f of SANDBOX_FLAGS) expect(text).not.toContain(`&${f.name}`);
  });
});

describe('reaching it', () => {
  it('is where the menu’s sandbox entry points', () => {
    // The half of this feature that lives in the OTHER screen. A picker
    // nothing links to is the `&mesh` defect again, one level up.
    // GH-2751: the menu offers Free Play in a DEV build only (free-play-menu.test.ts holds the production half), so say so.
    vi.stubEnv('DEV', true);
    const stage = document.createElement('div');
    showMenu(stage, {
      base: '/',
      version: '0.0.0-test',
      world: parseWorld(worldJson),
      tutorial: { id: 'beit_sahwan_0_tutorial', name: 'Tutorial', done: true },
    });
    const hrefs = Array.from(stage.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(hrefs).toContain('/free-play');
    vi.unstubAllEnvs();
  });

  it('offers a way back to the main menu', () => {
    const back = Array.from(render().querySelectorAll('a')).filter(
      (a) => a.dataset.kind === 'back'
    );
    expect(back.map((a) => a.getAttribute('href'))).toEqual(['/']);
    // GH-261: the supporting-attack arrow, drawn -- the catalogue string is words only.
    expect(back[0].querySelector('svg')?.getAttribute('data-symbol')).toBe('back');
    expect(back[0].textContent?.trim()).toBe('Main menu');
  });

  // GH-498: the map list runs past a 720-high window, so the way back is a
  // sticky footer row, the column's own last child, not a link after the
  // last card. Falsified by hand: dropping `{ sticky: true }` in
  // `showSandbox` turns this red.
  it('keeps the way back in a sticky footer row at the column foot', () => {
    const stage = render();
    const col = stage.querySelector('.rl-menu')!;
    const foot = col.lastElementChild;
    expect(foot?.classList.contains('rl-foot')).toBe(true);
    expect(foot?.classList.contains('rl-foot--sticky')).toBe(true);
    expect(foot?.querySelector('.rl-foot__start > [data-kind="back"]')).not.toBeNull();
  });
});

describe('GH-1381: the side pick', () => {
  const pick = (stage: HTMLElement, side: string): void => {
    const radio = stage.querySelector<HTMLInputElement>(`input.rl-versus__side-radio[value="${side}"]`);
    if (!radio) throw new Error(`no radio for ${side}`);
    radio.checked = true;
    radio.dispatchEvent(new Event('change'));
  };
  const box = (stage: HTMLElement, flag: string): HTMLInputElement => {
    const b = stage.querySelector<HTMLInputElement>(`input[data-flag="${flag}"]`);
    if (!b) throw new Error(`no checkbox for &${flag}`);
    return b;
  };

  it('is one radio group, KDF then Sarim, under the versus lobby legend, KDF picked', () => {
    const stage = render();
    const radios = Array.from(stage.querySelectorAll<HTMLInputElement>('input.rl-versus__side-radio'));
    expect(radios.map((r) => [r.value, r.checked])).toEqual([['kdf', true], ['sarim', false]]);
    expect(new Set(radios.map((r) => r.name)).size).toBe(1);
    const group = radios[0].closest('fieldset');
    expect(group?.querySelector('legend')?.textContent).toBe('Pick your side');
    expect(radios.map((r) => r.closest('label')?.textContent)).toEqual(['KDF', 'Sarim']);
    expect(group?.querySelector('.rl-sandbox__side-blurb')?.textContent).toBe(en['versus.lobby.faction.kdf.blurb']);
  });

  it('leaves every card link the KDF link it always was until Sarim is picked', () => {
    const stage = render();
    expect(hrefOf(stage, 'tel_marum')).toBe('/free-play/tel_marum');
    toggle(stage, 'tunnel');
    expect(hrefOf(stage, 'tel_marum')).toBe('/free-play/tel_marum?tunnel');
  });

  it('a Sarim pick puts side=sarim on every card, greys the KDF-only boxes and drops them from the link', () => {
    const stage = render();
    toggle(stage, 'tunnel');
    toggle(stage, 'civ');
    pick(stage, 'sarim');
    for (const a of mapLinks(stage)) expect(a.getAttribute('href'), a.dataset.map).toMatch(/[?&]side=sarim$/);
    expect(hrefOf(stage, 'tel_marum')).toBe('/free-play/tel_marum?civ&side=sarim');
    for (const f of ['tunnel', 'sur', 'kit']) {
      expect(box(stage, f).disabled, f).toBe(true);
      expect(box(stage, f).getAttribute('aria-describedby'), f).toBe('rl-free-play-kdf-only');
    }
    // A Sarim Free play has no field works (`freePlayDefaults`), so the line saying they are on goes.
    expect(stage.querySelector<HTMLElement>('.rl-sandbox__default[data-default-flag="works"]')?.hidden).toBe(true);
    for (const f of ['roe', 'civ', 'ditch']) expect(box(stage, f).disabled, f).toBe(false);
    const note = stage.querySelector<HTMLElement>('#rl-free-play-kdf-only');
    expect(note?.hidden).toBe(false);
    expect(note?.textContent).toBe(en['freePlay.side.kdfOnly']);
    expect(stage.querySelector('.rl-sandbox__side-blurb')?.textContent).toBe(en['versus.lobby.faction.sarim.blurb']);
  });

  it('back to the KDF: the boxes open again, still ticked, and the link is the KDF one', () => {
    const stage = render();
    toggle(stage, 'tunnel');
    pick(stage, 'sarim');
    pick(stage, 'kdf');
    expect(box(stage, 'tunnel').disabled).toBe(false);
    expect(box(stage, 'tunnel').hasAttribute('aria-describedby')).toBe(false);
    expect(stage.querySelector<HTMLElement>('#rl-free-play-kdf-only')?.hidden).toBe(true);
    expect(stage.querySelector<HTMLElement>('.rl-sandbox__default[data-default-flag="works"]')?.hidden).toBe(false);
    expect(hrefOf(stage, 'tel_marum')).toBe('/free-play/tel_marum?tunnel');
  });
});
