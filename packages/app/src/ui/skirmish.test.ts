// @vitest-environment jsdom
//
// GH-2058: the main menu reaches a skirmish against the computer on every versus map, as either faction. The ORACLE is a literal list of the
// eight grounds and the three that pair KDF with Sarim (never read back from `VERSUS_FAIR_MAPS`, or removing a map there would change both sides).

import { describe, expect, it, vi } from 'vitest';
import { showMenu } from './menu';
import { showSkirmish, skirmishPick } from './skirmish';
import { versusMaps } from './versus-maps';
import { routes } from '../shell/links';
import type { ParsedWorld } from '../campaign';

const GROUNDS = ['beit_sahwan_outskirts', 'tel_marum', 'wadi_tarfan', 'milh_flats', 'rujm_sawda', 'wadi_tarfan_l', 'milh_flats_l', 'long_crest'];
const FACTION_GROUNDS = ['tel_marum', 'wadi_tarfan', 'wadi_tarfan_l'];
// The one ground the commander probe has not read (GH-2003): shown, closed.
const UNREAD = ['long_crest'];

const world = { name: 'The Sahar Basin' } as unknown as ParsedWorld;
const tutorial = { id: 'beit_sahwan_0_tutorial', name: 'Tutorial', done: true };

function mount(maps = versusMaps()) {
  const stage = document.createElement('div');
  const playComputer = vi.fn(async () => 'armed-token');
  const navigate = vi.fn();
  showSkirmish(stage, { maps, playComputer, callsign: () => '', navigate, back: '/' });
  return { stage, playComputer, navigate };
}

describe('the main menu offers a skirmish', () => {
  it('links to /skirmish', () => {
    const stage = document.createElement('div');
    showMenu(stage, { base: '/', version: '0.0.0', world, tutorial });
    const hrefs = [...stage.querySelectorAll<HTMLAnchorElement>('a.rl-menu__item')].map((a) => a.getAttribute('href'));
    expect(hrefs).toContain(routes.skirmish());
  });
});

describe('the skirmish screen walks every versus map and both factions', () => {
  it('lists each versus map once', () => {
    const { stage } = mount();
    const ids = [...stage.querySelectorAll<HTMLElement>('[data-map]')].map((el) => el.dataset.map);
    expect([...ids].sort()).toEqual([...GROUNDS].sort());
  });

  it.each(GROUNDS)('%s offers the pairings it plays, and starts EVERY open one', async (id) => {
    const expected = FACTION_GROUNDS.includes(id) ? ['kdf', 'sarim', 'mirror'] : ['mirror'];
    const first = mount();
    const offered = [...first.stage.querySelectorAll<HTMLButtonElement>(`[data-map="${id}"] button[data-matchup]`)].map((b) => b.dataset.matchup);
    expect(offered).toEqual(expected);
    // One fresh screen per pairing: the screen locks while arming and unlocks only on a failure.
    for (const matchup of expected) {
      const { stage, playComputer, navigate } = mount();
      const b = stage.querySelector<HTMLButtonElement>(`[data-map="${id}"] button[data-matchup="${matchup}"]`);
      expect(b, `${id} ${matchup}`).not.toBeNull();
      if (UNREAD.includes(id)) {
        expect(b?.disabled).toBe(true);
        continue;
      }
      expect(b?.disabled).toBe(false);
      b?.click();
      await vi.waitFor(() => expect(navigate).toHaveBeenCalled());
      expect(playComputer).toHaveBeenCalledTimes(1);
      expect(playComputer).toHaveBeenLastCalledWith(expect.objectContaining({ map: id, matchup }));
      expect(navigate).toHaveBeenLastCalledWith(`${routes.sandbox(id)}?net=armed-token`);
    }
  });

  it('both factions start from a faction ground', async () => {
    for (const side of ['kdf', 'sarim'] as const) {
      const { stage, playComputer, navigate } = mount();
      stage.querySelector<HTMLButtonElement>(`[data-map="wadi_tarfan"] button[data-matchup="${side}"]`)!.click();
      await vi.waitFor(() => expect(navigate).toHaveBeenCalled());
      expect(playComputer).toHaveBeenCalledWith(expect.objectContaining({ map: 'wadi_tarfan', matchup: side }));
    }
  });
});

// GH-2202 (Multiplayer B2b): the computer's level. Every oracle is a literal.
describe('the skirmish setup offers the computer level', () => {
  const LEVELS = [
    ['easy', 'Easy'],
    ['medium', 'Medium'],
    ['hard', 'Hard'],
  ] as const;
  /** GH-2732: what each level says, one line per side the computer can play, KDF first. */
  const TAIL = ' and fights with the rest of its force. It sees only what its own units see and gets nothing extra.';
  const HARD = 'The computer fields its whole force, the same as yours. It sees only what its own units see and gets nothing extra.';
  const LINES: Record<string, [string, string]> = {
    easy: [`If the computer plays KDF: The computer leaves both of its Lavi tanks at home${TAIL}`, `If the computer plays Sarim: The computer leaves eight of its fourteen anti-tank missile teams at home${TAIL}`],
    medium: [`If the computer plays KDF: The computer leaves one of its two Lavi tanks at home${TAIL}`, `If the computer plays Sarim: The computer leaves four of its fourteen anti-tank missile teams at home${TAIL}`],
    hard: [`If the computer plays KDF: ${HARD}`, `If the computer plays Sarim: ${HARD}`],
  };

  it('shows Easy, Medium and Hard, from the existing catalogue labels, Medium picked first', () => {
    const { stage } = mount();
    const radios = [...stage.querySelectorAll<HTMLInputElement>('input[name="rl-skirmish-level"]')];
    expect(radios.map((r) => r.value)).toEqual(['easy', 'medium', 'hard']);
    expect(radios.map((r) => r.closest('label')?.textContent)).toEqual(['Easy', 'Medium', 'Hard']);
    expect(radios.filter((r) => r.checked).map((r) => r.value)).toEqual(['medium']);
    expect(stage.querySelector('legend')?.textContent).toBe('Computer level');
  });

  it('the first start, with no pick, asks for Medium', async () => {
    const { stage, playComputer, navigate } = mount();
    stage.querySelector<HTMLButtonElement>('[data-map="tel_marum"] button[data-matchup="mirror"]')!.click();
    await vi.waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(playComputer).toHaveBeenCalledWith(expect.objectContaining({ level: 'medium' }));
  });

  it.each(LEVELS)('picking %s reaches the request, and its blurb is the one on the screen', async (id, label) => {
    const { stage, playComputer, navigate } = mount();
    const radio = stage.querySelector<HTMLInputElement>(`input[data-level="${id}"]`)!;
    radio.checked = true;
    radio.dispatchEvent(new Event('change', { bubbles: true }));
    expect(radio.closest('label')?.textContent).toBe(label);
    const lines = [...stage.querySelectorAll<HTMLElement>('.rl-skirmish__level-blurb p')];
    expect(lines.map((p) => p.dataset.side)).toEqual(['kdf', 'sarim']);
    expect(lines.map((p) => p.textContent)).toEqual(LINES[id]);
    stage.querySelector<HTMLButtonElement>('[data-map="wadi_tarfan"] button[data-matchup="kdf"]')!.click();
    await vi.waitFor(() => expect(navigate).toHaveBeenCalled());
    expect(playComputer).toHaveBeenLastCalledWith(expect.objectContaining({ map: 'wadi_tarfan', matchup: 'kdf', level: id }));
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
  const at = (pick: { map: string; side: 'kdf' | 'sarim' } | null) => {
    const stage = document.createElement('div');
    document.body.appendChild(stage);
    showSkirmish(stage, { maps: versusMaps(), playComputer: vi.fn(async () => 'x'), callsign: () => '', navigate: vi.fn(), back: '/', pick });
    return stage;
  };
  it('reads ?map=&side= back, refusing a map off the list or any other side', () => {
    const maps = versusMaps();
    expect(skirmishPick(new URLSearchParams('map=tel_marum&side=sarim'), maps)).toEqual({ map: 'tel_marum', side: 'sarim' });
    expect(skirmishPick(new URLSearchParams('map=tel_marum&side=mirror'), maps)).toBeNull();
    expect(skirmishPick(new URLSearchParams('map=qarn_hadid&side=kdf'), maps)).toBeNull();
    expect(skirmishPick(new URLSearchParams('side=kdf'), maps)).toBeNull();
  });
  it('Sarim on Tel Marum lands on that map\'s Sarim button', () => {
    const stage = at({ map: 'tel_marum', side: 'sarim' });
    const picked = stage.querySelectorAll<HTMLButtonElement>('button[data-picked="1"]');
    expect(picked).toHaveLength(1);
    expect(picked[0]!.closest<HTMLElement>('[data-map]')?.dataset.map).toBe('tel_marum');
    expect(picked[0]!.dataset.matchup).toBe('sarim');
    expect(document.activeElement).toBe(picked[0]);
  });
  it('KDF on a mirror-only ground lands on its mirror (KDF against KDF)', () => {
    const stage = at({ map: 'milh_flats', side: 'kdf' });
    const picked = stage.querySelector<HTMLButtonElement>('button[data-picked="1"]');
    expect(picked?.closest<HTMLElement>('[data-map]')?.dataset.map).toBe('milh_flats');
    expect(picked?.dataset.matchup).toBe('mirror');
  });
  it('no pick, nothing preselected', () => {
    expect(at(null).querySelector('[data-picked]')).toBeNull();
  });
});
