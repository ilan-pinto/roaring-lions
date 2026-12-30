// @vitest-environment jsdom
//
// GH-2058: the main menu reaches a skirmish against the computer on every versus map, as either faction. The ORACLE is a literal list of the
// eight grounds and the three that pair KDF with Sarim (never read back from `VERSUS_FAIR_MAPS`, or removing a map there would change both sides).
// GH-2749: the screen is a setup (the ground, the side, the level, one Start), so every start here is "choose, then Start".

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { MapJson } from '@lions/data';
import { showMenu } from './menu';
import { gridColumns, showSkirmish, skirmishPick, type SkirmishDeps } from './skirmish';
import { versusMaps } from './versus-maps';
import { routes } from '../shell/links';
import type { ParsedWorld } from '../campaign';
import { t } from '../i18n/t';

const GROUNDS = ['beit_sahwan_outskirts', 'tel_marum', 'wadi_tarfan', 'milh_flats', 'rujm_sawda', 'wadi_tarfan_l', 'milh_flats_l', 'long_crest'];
const FACTION_GROUNDS = ['tel_marum', 'wadi_tarfan', 'wadi_tarfan_l'];
// The grounds the commander probe has not read: shown, closed. Empty since GH-2356 read The Long Crest (closed from GH-2003 until then).
const UNREAD: string[] = [];

const world = { name: 'The Sahar Basin' } as unknown as ParsedWorld;
const tutorial = { id: 'beit_sahwan_0_tutorial', name: 'Tutorial', done: true };

function mount(extra: Partial<SkirmishDeps> = {}) {
  const stage = document.createElement('div');
  document.body.appendChild(stage);
  const playComputer = vi.fn(async () => 'armed-token');
  const navigate = vi.fn();
  const dispose = showSkirmish(stage, { maps: versusMaps(), playComputer, callsign: () => '', navigate, back: '/', ...extra });
  return { stage, playComputer, navigate, dispose };
}

/** What a click on a card does: its radio is checked and says so. */
function choose(input: HTMLInputElement | null): void {
  if (input === null) throw new Error('no such choice');
  input.checked = true;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}
const mapRadio = (stage: HTMLElement, id: string) => stage.querySelector<HTMLInputElement>(`[data-map="${id}"] input[name="rl-skirmish-map"]`);
const sideRadio = (stage: HTMLElement, m: string) => stage.querySelector<HTMLInputElement>(`[data-matchup="${m}"] input[name="rl-skirmish-side"]`);
const startBtn = (stage: HTMLElement) => stage.querySelector<HTMLButtonElement>('.rl-skirmish__start')!;
const sidesOffered = (stage: HTMLElement) => [...stage.querySelectorAll<HTMLElement>('.rl-skirmish__sides [data-matchup]')].map((el) => el.dataset.matchup);
const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));

describe('the main menu offers a skirmish', () => {
  it('links to /skirmish', () => {
    const stage = document.createElement('div');
    showMenu(stage, { base: '/', version: '0.0.0', world, tutorial });
    const hrefs = [...stage.querySelectorAll<HTMLAnchorElement>('a.rl-menu__item')].map((a) => a.getAttribute('href'));
    expect(hrefs).toContain(routes.skirmish());
  });
});

describe('the skirmish screen walks every versus map and both factions', () => {
  it('lists each versus map once, as one card in one radio group', () => {
    const { stage } = mount();
    const ids = [...stage.querySelectorAll<HTMLElement>('[data-map]')].map((el) => el.dataset.map);
    expect([...ids].sort()).toEqual([...GROUNDS].sort());
    expect(stage.querySelectorAll('input[name="rl-skirmish-map"]')).toHaveLength(GROUNDS.length);
  });

  it.each(GROUNDS)('%s offers the pairings it plays, and Start starts EVERY open one', async (id) => {
    const expected = FACTION_GROUNDS.includes(id) ? ['kdf', 'sarim', 'mirror'] : ['mirror'];
    const first = mount();
    choose(mapRadio(first.stage, id));
    expect(sidesOffered(first.stage)).toEqual(expected);
    first.dispose();
    // One fresh screen per pairing: the screen locks while arming and unlocks only on a failure.
    for (const matchup of expected) {
      const { stage, playComputer, navigate, dispose } = mount();
      choose(mapRadio(stage, id));
      const side = sideRadio(stage, matchup);
      expect(side, `${id} ${matchup}`).not.toBeNull();
      if (UNREAD.includes(id)) {
        expect(side?.disabled).toBe(true);
        expect(startBtn(stage).disabled).toBe(true);
        startBtn(stage).click();
        expect(playComputer).not.toHaveBeenCalled();
        dispose();
        continue;
      }
      expect(side?.disabled).toBe(false);
      choose(side);
      expect(startBtn(stage).disabled).toBe(false);
      startBtn(stage).click();
      await vi.waitFor(() => expect(navigate).toHaveBeenCalled());
      expect(playComputer).toHaveBeenCalledTimes(1);
      expect(playComputer).toHaveBeenLastCalledWith(expect.objectContaining({ map: id, matchup }));
      expect(navigate).toHaveBeenLastCalledWith(`${routes.sandbox(id)}?net=armed-token`);
      dispose();
    }
  });

  it('both factions start from a faction ground', async () => {
    for (const side of ['kdf', 'sarim'] as const) {
      const { stage, playComputer, navigate, dispose } = mount();
      choose(mapRadio(stage, 'wadi_tarfan'));
      choose(sideRadio(stage, side));
      startBtn(stage).click();
      await vi.waitFor(() => expect(navigate).toHaveBeenCalled());
      expect(playComputer).toHaveBeenCalledWith(expect.objectContaining({ map: 'wadi_tarfan', matchup: side }));
      dispose();
    }
  });
});

// GH-2749: a closed choice is greyed AND says why, in words, on a line of its own.
describe('a closed choice says why', () => {
  it('The Long Crest\'s mirror is disabled, the reason line names it, and Start is off', () => {
    const { stage, dispose } = mount();
    choose(mapRadio(stage, 'long_crest'));
    const why = stage.querySelector<HTMLElement>('.rl-skirmish__why')!;
    expect(why.hidden).toBe(false);
    expect(why.textContent).toBe('Mirror: the computer commander has not been checked on this ground yet.');
    expect(sideRadio(stage, 'mirror')?.getAttribute('aria-describedby')).toBe(why.id);
    expect(startBtn(stage).disabled).toBe(true);
    dispose();
  });
  it('a ground with nothing closed shows no reason line', () => {
    const { stage, dispose } = mount();
    choose(mapRadio(stage, 'wadi_tarfan'));
    expect(stage.querySelector<HTMLElement>('.rl-skirmish__why')!.hidden).toBe(true);
    dispose();
  });
});

// GH-2749: mock B's banner in A's panel (the lead's pick): your side against the computer's, following the side picked.
describe('the face-off names both sides', () => {
  const seats = (stage: HTMLElement) => [...stage.querySelectorAll('.rl-skirmish__seatcap')].map((el) => el.textContent);
  it.each([
    ['kdf', ['You: KDF', 'Computer: Sarim']],
    ['sarim', ['You: Sarim', 'Computer: KDF']],
    ['mirror', ['You: KDF', 'Computer: KDF']],
  ] as const)('%s', (side, expected) => {
    const { stage, dispose } = mount();
    choose(mapRadio(stage, 'tel_marum'));
    choose(sideRadio(stage, side));
    expect(seats(stage)).toEqual(expected);
    dispose();
  });
});

describe('a card shows its ground', () => {
  it('a map with its JSON shows its size, in the card and in the panel; one without still plays', () => {
    const json = JSON.parse(readFileSync(resolve(__dirname, '../../../../data/maps/wadi_tarfan.json'), 'utf8')) as MapJson;
    const { stage, dispose } = mount({ previews: { wadi_tarfan: json } });
    expect(stage.querySelector('[data-map="wadi_tarfan"]')?.textContent).toContain('48 by 48 tiles');
    expect(stage.querySelector('[data-map="tel_marum"]')?.textContent).not.toContain('tiles');
    choose(mapRadio(stage, 'wadi_tarfan'));
    expect(stage.querySelector('.rl-skirmish__herofacts')?.textContent).toBe('48 by 48 tiles · Won by Annihilation');
    dispose();
  });
});

describe('a new ground keeps your side where it can', () => {
  it('Sarim on Wadi Tarfan, then Tel Marum: still Sarim; then a mirror-only ground: its mirror', () => {
    const { stage, dispose } = mount();
    choose(mapRadio(stage, 'wadi_tarfan'));
    choose(sideRadio(stage, 'sarim'));
    choose(mapRadio(stage, 'tel_marum'));
    expect(sideRadio(stage, 'sarim')?.checked).toBe(true);
    choose(mapRadio(stage, 'milh_flats'));
    expect(sideRadio(stage, 'mirror')?.checked).toBe(true);
    dispose();
  });
  it('a detour through a mirror-only ground does not forget Sarim, nor a move between faction grounds the mirror', () => {
    const { stage, dispose } = mount();
    choose(mapRadio(stage, 'wadi_tarfan'));
    choose(sideRadio(stage, 'sarim'));
    choose(mapRadio(stage, 'long_crest'));
    choose(mapRadio(stage, 'wadi_tarfan'));
    expect(sideRadio(stage, 'sarim')?.checked).toBe(true);
    choose(sideRadio(stage, 'mirror'));
    choose(mapRadio(stage, 'tel_marum'));
    expect(sideRadio(stage, 'mirror')?.checked).toBe(true);
    dispose();
  });
});

describe('while a match arms', () => {
  it('nothing can be changed, and a failure gives the choices back', async () => {
    let fail: (e: Error) => void = () => undefined;
    const playComputer = vi.fn(() => new Promise<string>((_ok, no) => { fail = no; }));
    const { stage, dispose } = mount({ playComputer });
    choose(mapRadio(stage, 'wadi_tarfan'));
    startBtn(stage).click();
    expect(mapRadio(stage, 'tel_marum')?.matches(':disabled')).toBe(true);
    expect(sideRadio(stage, 'sarim')?.matches(':disabled')).toBe(true);
    expect(stage.querySelector<HTMLInputElement>('input[data-level="hard"]')?.matches(':disabled')).toBe(true);
    expect(startBtn(stage).disabled).toBe(true);
    fail(new Error('no'));
    await vi.waitFor(() => expect(stage.querySelector('.rl-skirmish__msg')?.textContent).toBe(t('skirmish.failed')));
    expect(mapRadio(stage, 'tel_marum')?.matches(':disabled')).toBe(false);
    expect(startBtn(stage).disabled).toBe(false);
    dispose();
  });
});

// GH-2749: arrows walk the grid, and Enter starts.
describe('the keyboard', () => {
  const order = (stage: HTMLElement) => [...stage.querySelectorAll<HTMLInputElement>('input[name="rl-skirmish-map"]')];
  const checkedMap = (stage: HTMLElement) => order(stage).find((i) => i.checked)?.value;
  it('Down moves a row (four cards, the grid\'s width), Up comes back, and Up on the top row stays', () => {
    const { stage, dispose } = mount();
    const maps = order(stage);
    maps[0].focus();
    key(maps[0], 'ArrowDown');
    expect(checkedMap(stage)).toBe(maps[4].value);
    expect(document.activeElement).toBe(maps[4]);
    expect(stage.querySelector('.rl-skirmish__heroname')?.textContent).toBe(maps[4].closest('label')?.querySelector('.rl-skirmish__mapname')?.textContent);
    key(maps[4], 'ArrowUp');
    expect(checkedMap(stage)).toBe(maps[0].value);
    key(maps[0], 'ArrowUp');
    expect(checkedMap(stage)).toBe(maps[0].value);
    dispose();
  });
  it('the column count is the computed track list\'s, else four', () => {
    expect(gridColumns('160px 160px 160px')).toBe(3);
    expect(gridColumns(' 200px 200px ')).toBe(2);
    expect(gridColumns('')).toBe(4);
    expect(gridColumns('none')).toBe(4);
  });
  it('Enter on a choice starts the match chosen', async () => {
    const { stage, playComputer, navigate, dispose } = mount();
    choose(mapRadio(stage, 'wadi_tarfan'));
    const sarim = sideRadio(stage, 'sarim')!;
    choose(sarim);
    key(sarim, 'Enter');
    await vi.waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(playComputer).toHaveBeenCalledWith(expect.objectContaining({ map: 'wadi_tarfan', matchup: 'sarim', level: 'medium' }));
    dispose();
  });
  it('Enter on a closed ground starts nothing', () => {
    const { stage, playComputer, dispose } = mount();
    const crest = mapRadio(stage, 'long_crest')!;
    choose(crest);
    key(crest, 'Enter');
    expect(playComputer).not.toHaveBeenCalled();
    dispose();
  });
});

// GH-2202 (Multiplayer B2b): the computer's level. Every oracle is a literal.
describe('the skirmish setup offers the computer level', () => {
  const LEVELS = [
    ['easy', 'Easy'],
    ['medium', 'Medium'],
    ['hard', 'Hard'],
  ] as const;

  it('shows Easy, Medium and Hard, from the existing catalogue labels, Medium picked first', () => {
    const { stage, dispose } = mount();
    const radios = [...stage.querySelectorAll<HTMLInputElement>('input[name="rl-skirmish-level"]')];
    expect(radios.map((r) => r.value)).toEqual(['easy', 'medium', 'hard']);
    expect(radios.map((r) => r.closest('label')?.textContent)).toEqual(['Easy', 'Medium', 'Hard']);
    expect(radios.filter((r) => r.checked).map((r) => r.value)).toEqual(['medium']);
    expect(stage.querySelector('.rl-skirmish__levels legend')?.lastChild?.textContent).toBe('Computer level');
    dispose();
  });

  it('the first start, with no pick, asks for Medium', async () => {
    const { stage, playComputer, navigate, dispose } = mount();
    choose(mapRadio(stage, 'tel_marum'));
    choose(sideRadio(stage, 'mirror'));
    startBtn(stage).click();
    await vi.waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(playComputer).toHaveBeenCalledWith(expect.objectContaining({ level: 'medium' }));
    dispose();
  });

  it.each(LEVELS)('picking %s reaches the request, and its blurb is the one on the screen', async (id, label) => {
    const { stage, playComputer, navigate, dispose } = mount();
    const radio = stage.querySelector<HTMLInputElement>(`input[data-level="${id}"]`)!;
    choose(radio);
    expect(radio.closest('label')?.textContent).toBe(label);
    expect(stage.querySelector('.rl-skirmish__level-blurb')?.textContent).toBe(t(`versus.cpu.level.${id}.blurb`));
    choose(mapRadio(stage, 'wadi_tarfan'));
    choose(sideRadio(stage, 'kdf'));
    startBtn(stage).click();
    await vi.waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(playComputer).toHaveBeenLastCalledWith(expect.objectContaining({ map: 'wadi_tarfan', matchup: 'kdf', level: id }));
    dispose();
  });
});

// GH-2521: on the router's stale path the stage already holds the winner's screen when this disposer runs. It used to
// only set `disposed`, so its list stayed in the stage beside the live screen. It now removes its own root and nothing else.
describe('the skirmish disposer removes only its own nodes (GH-2521)', () => {
  it('the winner beside it stays, its own screen goes', () => {
    const stage = document.createElement('div');
    const winner = document.createElement('section');
    stage.appendChild(winner);
    const dispose = showSkirmish(stage, { maps: versusMaps(), playComputer: vi.fn(async () => 'armed-token'), callsign: () => '', navigate: vi.fn(), back: '/' });
    const after = document.createElement('section');
    stage.appendChild(after); // a node put after it, so "remove the last child" is not mistaken for "remove its own"
    expect(stage.querySelector('.rl-menu--skirmish')).not.toBeNull();
    dispose();
    expect([...stage.children]).toEqual([winner, after]);
  });
});

describe('GH-2250: a preselected map and side (Find an opponent\'s "Play the computer")', () => {
  it('reads ?map=&side= back, refusing a map off the list or any other side', () => {
    const maps = versusMaps();
    expect(skirmishPick(new URLSearchParams('map=tel_marum&side=sarim'), maps)).toEqual({ map: 'tel_marum', side: 'sarim' });
    expect(skirmishPick(new URLSearchParams('map=tel_marum&side=mirror'), maps)).toBeNull();
    expect(skirmishPick(new URLSearchParams('map=qarn_hadid&side=kdf'), maps)).toBeNull();
    expect(skirmishPick(new URLSearchParams('side=kdf'), maps)).toBeNull();
  });
  it('Sarim on Tel Marum: that map and Sarim are chosen, and the keyboard lands on Start', () => {
    const { stage, dispose } = mount({ pick: { map: 'tel_marum', side: 'sarim' } });
    expect(mapRadio(stage, 'tel_marum')?.checked).toBe(true);
    expect(sideRadio(stage, 'sarim')?.checked).toBe(true);
    expect(document.activeElement).toBe(startBtn(stage));
    dispose();
  });
  it('Sarim on a mirror-only ground lands on the mirror, which nobody asked for, so the keyboard is NOT put on Start', () => {
    const { stage, dispose } = mount({ pick: { map: 'milh_flats', side: 'sarim' } });
    expect(sideRadio(stage, 'mirror')?.checked).toBe(true);
    expect(document.activeElement).not.toBe(startBtn(stage));
    dispose();
  });
  it('KDF on a mirror-only ground lands on its mirror (KDF against KDF)', () => {
    const { stage, dispose } = mount({ pick: { map: 'milh_flats', side: 'kdf' } });
    expect(mapRadio(stage, 'milh_flats')?.checked).toBe(true);
    expect(sideRadio(stage, 'mirror')?.checked).toBe(true);
    dispose();
  });
  it('no pick: the first ground is chosen, and the keyboard is not moved to Start', () => {
    const { stage, dispose } = mount({ pick: null });
    expect(mapRadio(stage, versusMaps()[0].id)?.checked).toBe(true);
    expect(document.activeElement).not.toBe(startBtn(stage));
    dispose();
  });
});

describe('GH-2362: the skirmish screen says where owned Store specials go', () => {
  it('one line, from the catalogue, beside the lead', () => {
    const { stage } = mount();
    const line = stage.querySelectorAll<HTMLElement>('.rl-skirmish__specials');
    expect(line).toHaveLength(1);
    expect(line[0].textContent).toBe(t('skirmish.specials'));
    expect(line[0].textContent).toMatch(/Stores/);
  });
});
