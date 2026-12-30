// @vitest-environment jsdom
//
// GH-3264: the rounds left in a weapon that can run out, on the unit card and on the group's chip, in the DOM and over a real `Sim`. The Hud
// is the real class. No shipped unit has a magazine yet, so the units here are constructed, with shipped weapon ids so the names are the
// catalogue's own. Oracles are literal lines and literal counts; the count on the card is checked against the shots the sim reports, never
// against a count kept here.
import { afterEach, describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import { Hud, type HudCommanderInfo } from './hud';
import { closeTip } from './tooltip';
import { setCatalogue } from '../i18n/t';
import { pseudo } from '../i18n/pseudo';
import en from '../i18n/en.json';

const COMMANDER: HudCommanderInfo = {
  shai: { name: 'Shai Hammai', plate: 'Hammai', rank: 'Captain', stars: 2 },
  idit: { name: 'Idit Zohar', plate: 'Zohar' },
};
const made: Hud[] = [];
afterEach(() => {
  closeTip();
  for (const h of made.splice(0)) h.destroy();
  setCatalogue('en', en);
  document.body.innerHTML = '';
});

const SOFT = { front: 10, side: 10, rear: 10 };
const BODY = { role: 'infantry', hull: { hp: 300, armor: SOFT }, mobility: { speed_tiles_s: 1 }, sensors: { optics: 2, sight_tiles: 12, signature: 1 } } as const;
const MISSILE = { id: 'spike_atgm', type: 'he', range_tiles: 10, accuracy: 0.8, penetration: 60, damage: 40, rof_per_min: 40 } as const;
const CANNON = { id: 'cannon_30', type: 'autocannon', range_tiles: 10, accuracy: 0.9, penetration: 60, damage: 20, rof_per_min: 60 } as const;
const MG = { id: 'pintle_mg', type: 'hmg', range_tiles: 10, accuracy: 0.6, penetration: 20, damage: 4, rof_per_min: 120 } as const;
/** One weapon, three rounds. */
const CREW: UnitTypeJson = { ...BODY, id: 'rl_crew', weapons: [{ ...MISSILE, magazine: 3 }] };
/** Two weapons, and only the first can run out. */
const TRUCK: UnitTypeJson = { ...BODY, id: 'rl_truck', weapons: [{ ...CANNON, magazine: 4 }, MG] };
/** Two weapons, both of which can run out. */
const STRIKE: UnitTypeJson = { ...BODY, id: 'rl_strike', weapons: [{ ...CANNON, magazine: 4 }, { ...MISSILE, magazine: 2 }] };
/** No magazine at all. */
const RIFLES: UnitTypeJson = { ...BODY, id: 'rl_rifles', weapons: [{ id: 'rifles', type: 'small_arms', range_tiles: 10, accuracy: 0.5, damage: 4, rof_per_min: 60 }] };
/** Unarmed, and too much of it for anything here to end. */
const HULK: UnitTypeJson = { id: 'rl_hulk', role: 'mbt', hull: { hp: 30000, armor: { front: 200, side: 200, rear: 200 } }, mobility: { speed_tiles_s: 1 }, sensors: { optics: 1, sight_tiles: 4, signature: 1 } };

interface Screen {
  sim: Sim;
  /** The cluster with `ids` selected, after the Hud's own paint. */
  show(ids: number[]): HTMLElement;
  /** The card's condition line for `id` selected. */
  cond(id: number): string;
  /** Every rounds line on the card of `id`: its words, its state and its ink. */
  rounds(id: number): { text: string; state: string | null; cls: string }[];
  /** Each chip's status line with `ids` selected. */
  chips(ids: number[]): { type: string | null; text: string; cls: string }[];
}

function screen(sim: Sim): Screen {
  let sel: number[] = [];
  const host = document.createElement('div');
  document.body.appendChild(host);
  const hud = new Hud(host, {
    sim,
    getSelection: () => sel,
    getMission: () => null,
    hoverStructure: () => -1,
    hoverEntity: () => -1,
    hoverCursor: () => 'default',
    gameVersion: '0.1',
    commander: COMMANDER,
    keyFor: (a) => a,
    portrait: () => null,
  });
  made.push(hud);
  const show = (ids: number[]): HTMLElement => {
    sel = ids;
    for (let i = 0; i < 5; i++) hud.onTick();
    return host;
  };
  return {
    sim,
    show,
    cond: (id) => show([id]).querySelector('.rl-card__cond')?.textContent ?? '',
    rounds: (id) => [...show([id]).querySelectorAll('.rl-card__cond [data-rounds]')].map((el) => ({ text: el.textContent ?? '', state: el.getAttribute('data-rounds'), cls: el.className })),
    chips: (ids) => [...show(ids).querySelectorAll('.rl-chip')].map((el) => ({ type: el.getAttribute('data-type'), text: el.querySelector('.rl-chip__status')?.textContent ?? '', cls: el.querySelector('.rl-chip__status')?.className ?? '' })),
  };
}

/** A field with one of each constructed unit on side 0, far from an enemy crew that nothing here can see. */
function field(): Screen & { crew: number; crew2: number; truck: number; strike: number; rifles: number; foe: number } {
  const sim = new Sim({ seed: 0x3264, width: 48, height: 24, capacity: 16 });
  const crewT = sim.addUnitType(CREW);
  const crew = sim.spawn(crewT, 0, fx.from(4.5), fx.from(4.5));
  const crew2 = sim.spawn(crewT, 0, fx.from(4.5), fx.from(8.5));
  const truck = sim.spawn(sim.addUnitType(TRUCK), 0, fx.from(8.5), fx.from(4.5));
  const strike = sim.spawn(sim.addUnitType(STRIKE), 0, fx.from(8.5), fx.from(8.5));
  const rifles = sim.spawn(sim.addUnitType(RIFLES), 0, fx.from(4.5), fx.from(12.5));
  const foe = sim.spawn(crewT, 1, fx.from(44.5), fx.from(20.5));
  return { ...screen(sim), crew, crew2, truck, strike, rifles, foe };
}

describe('the rounds left, on the unit card (GH-3264)', () => {
  it('full: a unit with one weapon reads "Rounds 3 of 3", in the calm ink', () => {
    const w = field();
    expect(w.rounds(w.crew)).toEqual([{ text: 'Rounds 3 of 3', state: 'stocked', cls: 'rl-info' }]);
    expect(w.cond(w.crew)).toBe('Rounds 3 of 3');
  });

  it('the count is the sim\'s: it falls by one for each shot the sim reports, through one left, to empty', () => {
    const sim = new Sim({ seed: 0x3264, width: 24, height: 20, capacity: 8 });
    const crew = sim.spawn(sim.addUnitType(CREW), 0, fx.from(4.5), fx.from(10.5));
    sim.spawn(sim.addUnitType(HULK), 1, fx.from(11.5), fx.from(10.5));
    const w = screen(sim);
    const seen: string[] = [w.cond(crew)];
    let shots = 0;
    for (let tick = 0; tick < 600 && shots < 3; tick++) {
      const fired = sim.tick().filter((e) => e.kind === 'fire' && e.weaponId === 'spike_atgm').length;
      if (fired === 0) continue;
      shots += fired;
      seen.push(w.cond(crew));
    }
    expect(shots).toBe(3);
    expect(seen).toEqual(['Rounds 3 of 3', 'Rounds 2 of 3', 'Rounds 1 of 3', 'No rounds left (0 of 3)']);
    // And it stays there: the weapon is silent, so 200 more ticks add no shot and change no word.
    let more = 0;
    for (let tick = 0; tick < 200; tick++) more += sim.tick().filter((e) => e.kind === 'fire').length;
    expect(more).toBe(0);
    expect(w.cond(crew)).toBe('No rounds left (0 of 3)');
  });

  it('empty is said in words and marked on the line, not by its ink alone', () => {
    const w = field();
    w.sim.state.storesLeft[w.crew * 2] = 0;
    expect(w.rounds(w.crew)).toEqual([{ text: 'No rounds left (0 of 3)', state: 'empty', cls: 'rl-warn' }]);
  });

  it('two weapons, one of which can run out: the line names it, and the other weapon gets no line', () => {
    const w = field();
    expect(w.rounds(w.truck)).toEqual([{ text: '30 mm cannon: 4 of 4', state: 'stocked', cls: 'rl-info' }]);
    w.sim.state.storesLeft[w.truck * 2] = 1;
    expect(w.rounds(w.truck).map((r) => r.text)).toEqual(['30 mm cannon: 1 of 4']);
  });

  it('two weapons that can both run out: a line each, each from its own slot', () => {
    const w = field();
    expect(w.rounds(w.strike).map((r) => r.text)).toEqual(['30 mm cannon: 4 of 4', 'Spike anti-tank missile: 2 of 2']);
    w.sim.state.storesLeft[w.strike * 2 + 1] = 0;
    expect(w.rounds(w.strike)).toEqual([
      { text: '30 mm cannon: 4 of 4', state: 'stocked', cls: 'rl-info' },
      { text: 'Spike anti-tank missile: none left (0 of 2)', state: 'empty', cls: 'rl-warn' },
    ]);
    w.sim.state.storesLeft[w.strike * 2] = 3;
    expect(w.cond(w.strike)).toBe('30 mm cannon: 3 of 4 · Spike anti-tank missile: none left (0 of 2)');
  });

  it('a unit with no magazine has no rounds line, and an enemy\'s count is not shown', () => {
    const w = field();
    expect(w.rounds(w.rifles)).toEqual([]);
    expect(w.cond(w.rifles)).toBe('holding position');
    expect(w.rounds(w.foe)).toEqual([]);
    expect(w.cond(w.foe)).toBe('holding position');
    // The control: the same type on our own side does show it.
    expect(w.rounds(w.crew)).toHaveLength(1);
  });

  it('shows no unbracketed word under the pseudo-locale, on the card or on the chip', () => {
    const w = field();
    w.sim.state.storesLeft[w.strike * 2 + 1] = 0;
    w.sim.state.storesLeft[w.crew * 2] = 0;
    setCatalogue('pseudo', en, pseudo);
    const words = (text: string): string => text.replace(/⟦[^⟧]*⟧/g, '').replace(/[^A-Za-z]+/g, ' ').trim();
    for (const text of [w.cond(w.crew), w.cond(w.crew2), w.cond(w.strike), ...w.chips([w.crew, w.crew2, w.strike]).map((c) => c.text)]) {
      expect(text).toContain('⟦');
      expect(words(text), text).toBe('');
    }
  });
});

describe('the rounds left, on a group\'s chip (GH-3264)', () => {
  it('sums the sub-group, as the active protection count does', () => {
    const w = field();
    w.sim.state.storesLeft[w.crew2 * 2] = 1;
    expect(w.chips([w.crew, w.crew2])).toEqual([{ type: 'rl_crew', text: 'Rounds 4 of 6', cls: 'rl-chip__status rl-dim' }]);
  });

  it('counts an empty unit in words beside the sum, in the warm ink', () => {
    const w = field();
    w.sim.state.storesLeft[w.crew2 * 2] = 0;
    expect(w.chips([w.crew, w.crew2])).toEqual([{ type: 'rl_crew', text: 'Rounds 3 of 6 · 1 empty', cls: 'rl-chip__status rl-hot' }]);
  });

  it('a chip of one unit says "Rounds 0 of 3" and no more; the same unit beside another of its type is counted', () => {
    const w = field();
    w.sim.state.storesLeft[w.crew * 2] = 0;
    w.sim.state.storesLeft[w.strike * 2 + 1] = 0;
    expect(w.chips([w.crew, w.strike])).toEqual([
      { type: 'rl_crew', text: 'Rounds 0 of 3', cls: 'rl-chip__status rl-hot' },
      { type: 'rl_strike', text: 'Rounds 4 of 4 · 0 of 2', cls: 'rl-chip__status rl-hot' },
    ]);
    expect(w.chips([w.crew, w.crew2, w.strike]).map((c) => c.text)).toEqual(['Rounds 3 of 6 · 1 empty', 'Rounds 4 of 4 · 0 of 2']);
  });

  it('a mixed group: each type its own chip, two magazines as two sums, and the type with none says what it said', () => {
    const w = field();
    expect(w.chips([w.crew, w.rifles, w.strike, w.crew2, w.truck]).map((c) => [c.type, c.text])).toEqual([
      ['rl_crew', 'Rounds 6 of 6'],
      ['rl_rifles', 'holding'],
      ['rl_strike', 'Rounds 4 of 4 · 2 of 2'],
      ['rl_truck', 'Rounds 4 of 4'],
    ]);
  });

  // The small card (GH-3347) reads calm lines out and draws the rest. Neither the ink nor the words say which is which.
  it('on the small card the rounds line and its count of empty units are drawn, and "holding" is only read out', () => {
    const w = field();
    w.sim.state.storesLeft[w.crew2 * 2] = 1;
    const drawn = (): [string | null, string, boolean][] =>
      w.chips([w.crew, w.crew2, w.rifles]).map((c) => [c.type, c.text, !c.cls.split(' ').includes('rl-sr-only')]);
    expect(drawn()).toEqual([['rl_crew', 'Rounds 4 of 6', true], ['rl_rifles', 'holding', false]]);
    // "Shaken" has no ink either, and it is a combat state.
    w.sim.state.suppression[w.rifles] = fx.from(0.2);
    expect(drawn()[1]).toEqual(['rl_rifles', '1 shaken', true]);
    w.sim.state.suppression[w.rifles] = 0;
    const second = (): Element => w.show([w.crew, w.crew2]).querySelector('.rl-chip__status span')!;
    w.sim.state.storesLeft[w.crew2 * 2] = 0;
    expect(second().textContent).toBe('· 1 empty');
    expect(second().classList.contains('rl-sr-only')).toBe(false);
    // A second combat state is drawn under the first, dimmed.
    w.sim.state.pinned[w.crew] = 1;
    w.sim.state.suppression[w.crew2] = fx.from(1);
    expect(second().textContent).toBe('· 1 suppressed');
    expect(second().classList.contains('rl-sr-only')).toBe(false);
    expect(second().classList.contains('rl-dim')).toBe(true);
  });

  it('an enemy\'s chip shows no count', () => {
    const w = field();
    expect(w.chips([w.foe, w.rifles]).map((c) => [c.type, c.text])).toEqual([['rl_crew', 'holding'], ['rl_rifles', 'holding']]);
  });
});

describe('a unit without a magazine keeps today\'s card: the whole shipped roster (GH-3264)', () => {
  const ROSTER = Object.entries(units) as unknown as [string, UnitTypeJson][];
  /** One shipped type on a field of its own: its card, its chip row and an enemy's card, as text and as rounds marks. */
  const draw = (json: UnitTypeJson): { marks: number; text: string } => {
    const sim = new Sim({ seed: 0x3264, width: 40, height: 24, capacity: 8 });
    const ty = sim.addUnitType(json);
    const a = sim.spawn(ty, 0, fx.from(10.5), fx.from(10.5));
    const b = sim.spawn(ty, 0, fx.from(14.5), fx.from(10.5));
    const c = sim.spawn(ty, 1, fx.from(30.5), fx.from(20.5));
    const w = screen(sim);
    let marks = 0;
    let text = '';
    for (const ids of [[a], [a, b], [c]]) {
      const host = w.show(ids);
      marks += host.querySelectorAll('[data-rounds]').length;
      text += `${host.querySelector('.rl-card__cond')?.textContent ?? ''}|${[...host.querySelectorAll('.rl-chip__status')].map((el) => el.textContent).join('|')}|`;
    }
    return { marks, text };
  };

  it('reads all 50 shipped units, and none of them has a magazine', () => {
    expect(ROSTER.length).toBe(50);
    expect(ROSTER.filter(([, json]) => (json.weapons ?? []).some((x) => x.magazine !== undefined)).map(([id]) => id)).toEqual([]);
  });

  it.each(ROSTER)('%s: no rounds line on its card, its chip or an enemy\'s card', (_id, json) => {
    const got = draw(json);
    expect(got.marks).toBe(0);
    expect(got.text).not.toMatch(/rounds|none left|\d of \d|empty/i);
  });

  it('the control: the Spike team given four rounds does get the line, so the check above can see one', () => {
    const spike = units.at_team as unknown as UnitTypeJson;
    const got = draw({ ...spike, weapons: (spike.weapons ?? []).map((x, i) => (i === 0 ? { ...x, magazine: 4 } : x)) });
    expect(got.marks).toBe(1);
    expect(got.text).toContain('Rounds 4 of 4');
    expect(got.text).toContain('Rounds 8 of 8');
  });
});
