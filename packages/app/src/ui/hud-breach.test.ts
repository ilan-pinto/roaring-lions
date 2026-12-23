// @vitest-environment jsdom
//
// GH-3031 slice 4: the Breach button, in the DOM and over a real `Sim`. The lead approved its word and its hover word
// for word (23 Dec 2026). It shows only where the boot offers the breach AND somebody selected can breach; no shipped
// mission and no room offers it, so a HUD built without the `breach` dep (every mission today) never shows it.
import { afterEach, describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import { Hud, type HudCommanderInfo, type HudDeps } from './hud';
import { breachButton } from './selection-model';
import { closeTip } from './tooltip';
import { pseudo } from '../i18n/pseudo';
import { setCatalogue } from '../i18n/t';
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
});

function rig(pick: 'team' | 'squad' | 'both' | 'none', breach?: HudDeps['breach']) {
  const sim = new Sim({ seed: 3031, width: 16, height: 16, capacity: 16 });
  const team = sim.spawn(sim.addUnitType(units.demo_squad as unknown as UnitTypeJson), 0, fx.from(2.5), fx.from(2.5));
  const squad = sim.spawn(sim.addUnitType(units.inf_squad as unknown as UnitTypeJson), 0, fx.from(3.5), fx.from(2.5));
  const sel = { team: [team], squad: [squad], both: [squad, team], none: [] }[pick];
  const host = document.createElement('div');
  document.body.appendChild(host);
  const hud = new Hud(host, {
    sim,
    getSelection: () => sel,
    getMission: () => null,
    hoverStructure: () => -1,
    hoverEntity: () => -1,
    gameVersion: '0.1',
    commander: COMMANDER,
    portrait: () => null,
    ...(breach !== undefined ? { breach } : {}),
  });
  made.push(hud);
  const paint = (): void => {
    for (let i = 0; i < 5; i++) hud.onTick();
  };
  paint();
  const btn = (): HTMLButtonElement => {
    const b = host.querySelector<HTMLButtonElement>('[data-order="breach"]');
    if (b === null) throw new Error('no Breach button');
    return b;
  };
  return { sim, team, host, paint, btn, shown: () => btn().style.display !== 'none' };
}

const offered = (over: Partial<NonNullable<HudDeps['breach']>> = {}): NonNullable<HudDeps['breach']> => ({
  offered: () => true,
  open: () => true,
  armed: () => false,
  press: () => undefined,
  ...over,
});

describe('the Breach button: when it shows (the rule)', () => {
  // Mutations: `offered` not asked (the button in every mission); `breachers === 0` not asked (on a rifle squad).
  it('needs the boot to offer the breach and a selected unit that can breach', () => {
    expect(breachButton({ offered: false, open: true, breachers: 2, armed: false })).toBeNull();
    expect(breachButton({ offered: true, open: true, breachers: 0, armed: false })).toBeNull();
    expect(breachButton({ offered: true, open: true, breachers: 1, armed: false })).toEqual({ armed: false, inert: false });
    expect(breachButton({ offered: true, open: true, breachers: 1, armed: true })).toEqual({ armed: true, inert: false });
  });

  // Mutation: the room gate not asked: a closed room shows a live, armable button.
  it('in a room closed to the breach it is inert, never armed, and carries the line that says so', () => {
    expect(breachButton({ offered: true, open: false, breachers: 1, armed: true })).toEqual({ armed: false, inert: true, inertReason: 'intent.breach.closed' });
  });
});

describe('the Breach button: in the HUD', () => {
  // Mutation: the HUD showing the button without the dep (a mission's HUD is built without it).
  it('a HUD that is not offered the breach never shows it, whoever is selected', () => {
    for (const pick of ['team', 'both', 'squad', 'none'] as const) expect(rig(pick).shown(), pick).toBe(false);
    expect(rig('team', offered({ offered: () => false })).shown()).toBe(false);
  });

  // Mutations: the count taken from every selected unit, not the breachers; the label a literal.
  it('offered, it shows for a selection with a team that can breach, as the approved word, and not for a rifle squad alone', () => {
    const r = rig('team', offered());
    expect(r.shown()).toBe(true);
    expect(r.btn().textContent).toBe('Breach');
    expect(r.btn().dataset.armed).toBe('0');
    expect(r.btn().dataset.inert).toBe('0');
    expect(rig('both', offered()).shown()).toBe(true);
    expect(rig('squad', offered()).shown()).toBe(false);
    expect(rig('none', offered()).shown()).toBe(false);
  });

  // Mutation: the count never repainted: a team that has just been lost keeps the button up beside the squad's orders.
  it('goes away when the last team that can breach is gone, and the rest of the row stays', () => {
    const r = rig('both', offered());
    expect(r.shown()).toBe(true);
    r.sim.debugKill(r.team);
    r.sim.tick();
    r.paint();
    expect(r.shown()).toBe(false);
    expect(r.host.querySelector<HTMLElement>('.rl-orders:not(.rl-orders--formation)')?.style.display).toBe('');
    expect(r.host.querySelector<HTMLElement>('[data-order="move"]')?.style.display).toBe('');
  });

  // Mutations: the click not reaching `press`; the armed state not painted.
  it('a click presses it, and the armed state is painted from the dep', () => {
    let armed = false;
    let presses = 0;
    const r = rig('team', offered({ armed: () => armed, press: () => { presses++; armed = !armed; } }));
    r.btn().click();
    expect(presses).toBe(1);
    r.paint();
    expect(r.btn().dataset.armed).toBe('1');
    r.btn().click();
    r.paint();
    expect(r.btn().dataset.armed).toBe('0');
  });

  // Mutation: the hover's key swapped for another order's tip.
  it('its hover is the approved line, and in a closed room it adds the line that says so', () => {
    const open = rig('team', offered());
    open.btn().dispatchEvent(new Event('mouseenter'));
    const tip = open.host.querySelector<HTMLElement>('.rl-tip');
    expect(tip?.hidden).toBe(false);
    expect(tip?.textContent).toBe('BreachBlow a way into a held building. The enemy inside is thrown out; the building stands.');
    closeTip();
    const closed = rig('team', offered({ open: () => false }));
    expect(closed.btn().dataset.inert).toBe('1');
    closed.btn().dispatchEvent(new Event('mouseenter'));
    expect(closed.host.querySelector<HTMLElement>('.rl-tip')?.textContent).toBe(
      'BreachBlow a way into a held building. The enemy inside is thrown out; the building stands.Breach is not open in versus matches yet'
    );
  });

  // A word that reaches the screen without `t()` stays unbracketed in a pseudo catalogue.
  it('every word of it goes through the catalogue', () => {
    setCatalogue('en', Object.fromEntries(Object.entries(en).map(([k, v]) => [k, pseudo(v)])));
    const r = rig('team', offered({ open: () => false }));
    expect(r.btn().textContent).toBe(pseudo('Breach'));
    r.btn().dispatchEvent(new Event('mouseenter'));
    const text = r.host.querySelector<HTMLElement>('.rl-tip')?.textContent ?? '';
    expect(text).toBe(pseudo('Breach') + pseudo(en['hud.order.tip.breach']) + pseudo(en['intent.breach.closed']));
  });
});
