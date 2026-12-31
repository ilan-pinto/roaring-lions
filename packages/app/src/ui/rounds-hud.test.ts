// @vitest-environment jsdom
//
// GH-3264: the rounds left in a weapon that can run out, on the unit card and on the group's chip, in the DOM and over a real `Sim`. The Hud
// is the real class. Most units here are constructed, with shipped weapon ids so the names are the catalogue's own. Oracles are literal lines and literal counts; the count on the card is checked against the shots the sim reports, never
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

  /** The three missile teams that can run out (GH-3285). */
  const STOCKED = ['at_nlos_team', 'at_team', 'atgm_cell'];

  it('reads all 50 shipped units, and exactly the three missile teams have a magazine', () => {
    expect(ROSTER.length).toBe(50);
    expect(ROSTER.filter(([, json]) => (json.weapons ?? []).some((x) => x.magazine !== undefined)).map(([id]) => id).sort()).toEqual(STOCKED);
  });

  it.each(ROSTER.filter(([id]) => !STOCKED.includes(id)))('%s: no rounds line on its card, its chip or an enemy\'s card', (_id, json) => {
    const got = draw(json);
    expect(got.marks).toBe(0);
    expect(got.text).not.toMatch(/rounds|none left|\d of \d|empty/i);
  });

  it.each(ROSTER.filter(([id]) => STOCKED.includes(id)))('%s: four of four on its own card, and nothing on an enemy\'s', (_id, json) => {
    const got = draw(json);
    expect(got.marks).toBe(1);
    expect(got.text).toContain('Rounds 4 of 4');
  });
});

// GH-3284: the restock line, on the card, over the sim's own clock. The team keeps its last two; the carrier hands out a round every
// 5 s after 10 quiet seconds. No oracle here is worked out: the seconds are literals, and the counts are checked against the events.
describe('a team that restocks says so on its card (GH-3284)', () => {
  const TEAM: UnitTypeJson = { ...BODY, id: 'rl_team', weapons: [{ ...MISSILE, magazine: 4, hold_last: 2 }] };
  const CARRIER: UnitTypeJson = {
    id: 'rl_carrier', role: 'apc', hull: { hp: 3000, armor: { front: 200, side: 200, rear: 200 }, transport_slots: 4 }, mobility: { speed_tiles_s: 1 },
    sensors: { optics: 1, sight_tiles: 4, signature: 1 }, aura: { area: [{ radius: 2, affects: 'foot', stationary: true, restock_s: 5 }] },
  };
  const at = (n: number): number => fx.from(n + 0.5);
  /** A team beside a standing carrier, another far from it, and an enemy team beside a carrier of its own. */
  function depot(): Screen & { team: number; far: number; carrier: number; foe: number; foeCarrier: number; line(id: number): string[] } {
    const sim = new Sim({ seed: 0x3284, width: 48, height: 24, capacity: 16 });
    const teamT = sim.addUnitType(TEAM);
    const carrierT = sim.addUnitType(CARRIER);
    const team = sim.spawn(teamT, 0, at(4), at(4));
    const carrier = sim.spawn(carrierT, 0, at(5), at(4));
    const far = sim.spawn(teamT, 0, at(4), at(16));
    const foe = sim.spawn(teamT, 1, at(44), at(20));
    const foeCarrier = sim.spawn(carrierT, 1, at(45), at(20));
    const w = screen(sim);
    const line = (id: number): string[] => [...w.show([id]).querySelectorAll('.rl-card__cond [data-restock]')].map((el) => el.textContent ?? '');
    return { ...w, team, far, carrier, foe, foeCarrier, line };
  }
  const run = (sim: Sim, ticks: number): void => {
    for (let i = 0; i < ticks; i++) sim.tick();
  };

  it('a full team says nothing about it, beside a carrier or away from one', () => {
    const w = depot();
    run(w.sim, 20);
    expect(w.cond(w.team)).toBe('Rounds 4 of 4');
    expect(w.cond(w.far)).toBe('Rounds 4 of 4');
  });

  it('low is amber and says what the rounds are kept for; the count line itself is the approved one', () => {
    const w = depot();
    w.sim.state.storesLeft[w.far * 2] = 2;
    expect(w.rounds(w.far)).toEqual([{ text: 'Rounds 2 of 4', state: 'low', cls: 'rl-warn' }]);
    expect(w.cond(w.far)).toBe('Rounds 2 of 4 · last 2 kept for vehicles and aircraft');
    w.sim.state.storesLeft[w.far * 2] = 3;
    expect(w.rounds(w.far)).toEqual([{ text: 'Rounds 3 of 4', state: 'stocked', cls: 'rl-info' }]);
    expect(w.cond(w.far)).toBe('Rounds 3 of 4');
  });

  it('counts down to the next round, takes it, starts again, and stops when full', () => {
    const w = depot();
    w.sim.state.storesLeft[w.team * 2] = 2;
    const seen: string[] = [];
    const got: number[] = [];
    for (let i = 0; i < 600; i++) {
      for (const e of w.sim.tick()) if (e.kind === 'restocked') got.push(e.left);
      const now = w.line(w.team)[0] ?? '';
      if (seen[seen.length - 1] !== now) seen.push(now);
    }
    expect(got).toEqual([3, 4]);
    const count = ['next round in 5\u00a0s', 'next round in 4\u00a0s', 'next round in 3\u00a0s', 'next round in 2\u00a0s', 'next round in 1\u00a0s'];
    // Until the sim is 200 ticks old its "never fired" and "never hit" ages are already past the quiet time, so the clock runs at once.
    expect(seen.filter((x) => x.startsWith('next'))).toEqual([...count, ...count]);
    expect(seen[seen.length - 1]).toBe('');
    expect(w.cond(w.team)).toBe('Rounds 4 of 4');
  });

  it('the seconds and their "s" are one word to the line breaker, so a full line never leaves a lone "s" under it', () => {
    const w = depot();
    run(w.sim, 20);
    w.sim.state.storesLeft[w.team * 2] = 2;
    run(w.sim, 1);
    const words = w.cond(w.team).split(' '); // the ordinary space, where a browser may break the line
    expect(words.slice(-4)).toEqual(['next', 'round', 'in', '5\u00a0s']);
  });

  it('says why it waits: just fired, under fire, moving', () => {
    const w = depot();
    const hulk = w.sim.spawn(w.sim.addUnitType(HULK), 1, at(12), at(4));
    let fired = 0;
    for (let i = 0; i < 400 && fired === 0; i++) fired += w.sim.tick().filter((e) => e.kind === 'fire' && e.shooter === w.team).length;
    expect(fired).toBe(1);
    expect(w.line(w.team)).toEqual(['restock waiting: just fired']);
    w.sim.debugKill(hulk);
    run(w.sim, 240);
    expect(w.line(w.team)[0]).toMatch(/^next round in \d\u00a0s$/);
    // The team walks a step without leaving the carrier's reach.
    w.sim.queueCommand({ kind: 'move', ids: [w.team], x: at(6), y: at(5) });
    run(w.sim, 3);
    expect(w.line(w.team)).toEqual(['restock waiting: moving']);
  });

  it('halted by an enemy on its way: the sim counts it as standing, so the card does not say "moving" beside the clock', () => {
    const w = depot();
    w.sim.spawn(w.sim.addUnitType(HULK), 1, at(9), at(4)); // inside effective range from the start
    w.sim.state.storesLeft[w.team * 2] = 0; // it will not shoot, so it does not walk on either
    run(w.sim, 20);
    w.sim.queueCommand({ kind: 'attackMove', ids: [w.team], x: at(12), y: at(4) });
    run(w.sim, 5);
    expect(w.sim.state.moving[w.team]).toBe(1); // still under its order
    const x = w.sim.state.posX[w.team];
    run(w.sim, 20);
    expect(w.sim.state.posX[w.team]).toBe(x); // and going nowhere
    expect(w.cond(w.team)).toMatch(/^No rounds left \(0 of 4\) · next round in \d\u00a0s$/);
    // A plain move does walk, and says so.
    w.sim.queueCommand({ kind: 'move', ids: [w.team], x: at(4), y: at(6) });
    run(w.sim, 5);
    expect(w.cond(w.team)).toBe('moving · No rounds left (0 of 4) · restock waiting: moving');
  });

  it('under fire: an enemy that hits it holds the clock, and the card says so', () => {
    const w = depot();
    w.sim.state.storesLeft[w.team * 2] = 2; // keeps its last two, so it does not answer men on foot and `just fired` cannot be the reason
    const riflesT = w.sim.addUnitType({ ...RIFLES, id: 'rl_rifles_foe' });
    w.sim.spawn(riflesT, 1, at(9), at(4));
    const hp = w.sim.state.hp[w.team];
    for (let i = 0; i < 200 && w.sim.state.hp[w.team] === hp; i++) w.sim.tick();
    expect(w.sim.state.hp[w.team]).toBeLessThan(hp);
    expect(w.sim.state.storesLeft[w.team * 2]).toBe(2); // it fired nothing back
    expect(w.line(w.team)).toEqual(['restock waiting: under fire']);
  });

  it('empty and away from every supply point: how to restock; not while it still has a round', () => {
    const w = depot();
    run(w.sim, 20);
    w.sim.state.storesLeft[w.far * 2] = 1;
    expect(w.line(w.far)).toEqual([]);
    w.sim.state.storesLeft[w.far * 2] = 0;
    expect(w.cond(w.far)).toBe('No rounds left (0 of 4) · restocks beside a parked Namer, Eitan or Kipod, or at the camp or workshop');
  });

  it('an empty team in a house beside a parked carrier: the house is the reason, and outside the clock runs', () => {
    const w = depot();
    const inside = w.sim.addUnitType({ ...TEAM, id: 'rl_inside', abilities: ['garrison'] });
    const house = w.sim.addStructureType({ id: 'rl_house', name: 'House', hp_per_tile: 3000, garrison_slots: 2, rubble_cover: 1 });
    const s = w.sim.addStructure(house, [5 * 48 + 5]);
    const id = w.sim.spawn(inside, 0, at(4), at(5));
    w.sim.state.storesLeft[id * 2] = 0;
    run(w.sim, 20);
    expect(w.line(id)[0]).toMatch(/^next round in \d\u00a0s$/);
    w.sim.queueCommand({ kind: 'garrison', ids: [id], structure: s });
    for (let i = 0; i < 200 && w.sim.state.garrisonedIn[id] < 0; i++) w.sim.tick();
    expect(w.sim.state.garrisonedIn[id]).toBe(s);
    run(w.sim, 5);
    w.sim.state.storesLeft[id * 2] = 0;
    expect(w.line(id)).toEqual(["can't restock inside a building"]);
  });

  it('an empty team in a world with no supply point at all is not told to go to one', () => {
    const w = field();
    w.sim.state.storesLeft[w.crew * 2] = 0;
    expect(w.cond(w.crew)).toBe('No rounds left (0 of 3)');
  });

  it('a carrier that restocks says so on its own line, and still reads as holding position; the enemy\'s says nothing', () => {
    const w = depot();
    const carry = (id: number): string => w.show([id]).querySelector('.rl-card__carry')?.textContent ?? '';
    expect(carry(w.carrier)).toContain('restocks missile teams when parked');
    expect(w.cond(w.carrier)).toBe('holding position');
    expect(carry(w.foeCarrier)).not.toMatch(/restock/);
    // And a carrier with no such effect, which is every shipped one but the Namer, the Eitan and the Kipod.
    const plain = w.sim.spawn(w.sim.addUnitType({ ...CARRIER, id: 'rl_plain', aura: undefined }), 0, at(20), at(4));
    expect(carry(plain)).not.toMatch(/restock/);
  });

  it('an enemy team\'s restock is not shown', () => {
    const w = depot();
    w.sim.state.storesLeft[w.foe * 2] = 0;
    run(w.sim, 20);
    expect(w.line(w.foe)).toEqual([]);
    expect(w.cond(w.foe)).toBe('holding position');
  });

  it('no unbracketed word under the pseudo-locale', () => {
    const w = depot();
    run(w.sim, 20);
    w.sim.state.storesLeft[w.team * 2] = 2;
    w.sim.state.storesLeft[w.far * 2] = 0;
    setCatalogue('pseudo', en, pseudo);
    const texts = [w.cond(w.team), w.cond(w.far), w.show([w.carrier]).querySelector('.rl-card__carry')?.textContent ?? ''];
    for (const text of texts) expect(text.replace(/⟦[^⟧]*⟧/g, '').replace(/[^A-Za-z]+/g, ' ').trim(), text).toBe('');
  });
});
