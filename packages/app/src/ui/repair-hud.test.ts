// @vitest-environment jsdom
//
// GH-10 S4 (the repair design, §3): the repair on the unit cards, in the DOM and over a real `Sim` with the shipped engineer and Lavi. The
// Hud is the real class; oracles are literal words and clocks. The repairer's card says what it repairs and the step's time left, or why
// it waits; the hull's card counts its steps at the job's rate, cues a reset for a hit on either, and wears the "Engineer: repairing"
// chip. Nothing is drawn in the world (the lead's standing rule), so the card is the whole of it.
import { afterEach, describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import { Hud, type HudCommanderInfo } from './hud';
import { closeTip } from './tooltip';
import { setCatalogue } from '../i18n/t';
import { pseudo } from '../i18n/pseudo';
import en from '../i18n/en.json';
import type { CursorName } from '../input/cursor';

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

const RIFLES: UnitTypeJson = {
  id: 'rh_rifles', role: 'infantry', hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1.2 }, sensors: { optics: 1, sight_tiles: 8, signature: 1 },
  weapons: [{ id: 'rh_rifle', type: 'small_arms', range_tiles: 5, accuracy: 0.9, damage: 1, suppression: 0, rof_per_min: 120, penetration: 5 }],
};

interface World {
  sim: Sim;
  hull: number;
  eng: number;
  eng2: number;
  foe: number;
  /** The card's condition text for `id` selected, after the Hud's own paint. */
  card(id: number): string;
  /** GH-2951: the hover panel's text with `sel` selected and the pointer over `hover`, the cursor drawn being `cursor`. */
  panel(sel: number[], hover: number, cursor: CursorName): string;
  run(n: number): void;
}

function world(hpOnly = false, second = false): World {
  const sim = new Sim({ seed: 0x2822, width: 40, height: 24, capacity: 16 });
  const lavi = sim.addUnitType(units.mbt_lavi as unknown as UnitTypeJson);
  const engT = sim.addUnitType(units.demo_squad as unknown as UnitTypeJson);
  const rif = sim.addUnitType(RIFLES);
  const hull = sim.spawn(lavi, 0, fx.from(20.5), fx.from(12.5), 0);
  const eng = sim.spawn(engT, 0, fx.from(20.5), fx.from(16.5));
  // A second engineer (12 tiles west) only when asked, spawned before the enemy so ids stay in step with the literals below.
  const eng2 = second ? sim.spawn(engT, 0, fx.from(8.5), fx.from(12.5)) : -1;
  const foe = sim.spawn(rif, 1, fx.from(38.5), fx.from(22.5));
  // As a combat_ineffective roll leaves a hull, at 30%: stuck and gun-out.
  if (!hpOnly) {
    sim.state.mobilityKilled[hull] = 1;
    sim.debugDisableFirepower(hull);
  }
  sim.state.hp[hull] = fx.mul(fx.fromInt(sim.unitTypes[lavi].hp), fx.from(0.3));
  let sel: number[] = [];
  let hover = -1;
  let cursor: CursorName = 'default';
  const host = document.createElement('div');
  document.body.appendChild(host);
  const hud = new Hud(host, {
    sim,
    getSelection: () => sel,
    getMission: () => null,
    hoverStructure: () => -1,
    hoverEntity: () => hover,
    hoverCursor: () => cursor,
    gameVersion: '0.1',
    commander: COMMANDER,
    keyFor: (a) => a,
    portrait: () => null,
  });
  made.push(hud);
  return {
    sim,
    hull,
    eng,
    eng2,
    foe,
    card(id) {
      sel = [id];
      for (let i = 0; i < 5; i++) hud.onTick();
      return host.querySelector('.rl-card__cond')?.textContent ?? '';
    },
    panel(s2, h, c) {
      sel = s2;
      hover = h;
      cursor = c;
      for (let i = 0; i < 5; i++) hud.onTick();
      const text = (host.querySelector('.rl-fire') as HTMLElement | null)?.textContent ?? '';
      hover = -1;
      return text;
    },
    run(n) {
      for (let i = 0; i < n; i++) sim.tick();
    },
  };
}

/** Ticks until `pred` holds, at most `max`; the tick count it took. */
function until(w: World, pred: () => boolean, max: number): number {
  for (let i = 0; i < max; i++) {
    if (pred()) return i;
    w.sim.tick();
  }
  throw new Error('never');
}

describe('the repair on the cards (GH-10 S4)', () => {
  it('before the order: no repair line on either card, the crew\'s own clock at 1 a tick', () => {
    const w = world();
    w.run(1);
    expect(w.card(w.eng)).not.toMatch(/repair|Waiting/i);
    const hull = w.card(w.hull);
    expect(hull).toContain('Repairing 1:30'); // the crew alone: 1800 ticks at 1
    expect(hull).not.toContain('Engineer: repairing');
  });

  it('on its way, then in place: the worker names the hull and the step; the hull counts at the job\'s rate and wears the chip', () => {
    const w = world();
    w.sim.queueCommand({ kind: 'repair', ids: [w.eng], target: w.hull });
    w.run(1);
    expect(w.card(w.eng)).toContain('Going to repair Lavi MBT');
    // 176 since GH-3293 (was 156): the team's body meets the hull's sooner, so the work begins ten ticks earlier.
    w.run(99); // tick 100: the crew's clock at 176 of 1800, counting 3 a tick: 542 ticks, 0:28
    expect(w.sim.repairJobOf(w.hull)).toEqual({ step: 1, ticks: 176, need: 1800, rate: 3, by: w.eng });
    expect(w.card(w.eng)).toContain('Repairing Lavi MBT 0:28');
    const hull = w.card(w.hull);
    expect(hull).toContain('Repairing 0:28');
    expect(hull).toContain('Engineer: repairing');
  });

  it('two ordered onto one hull: the worker shows the clock, the other is on its way and then stands by, never with a clock', () => {
    const w = world(false, true);
    w.sim.queueCommand({ kind: 'repair', ids: [w.eng, w.eng2], target: w.hull });
    w.run(100);
    expect(w.sim.repairJobOf(w.hull)?.by).toBe(w.eng);
    expect(w.card(w.eng)).toContain('Repairing Lavi MBT 0:28');
    expect(w.sim.state.moving[w.eng2]).toBe(1);
    let other = w.card(w.eng2);
    expect(other).toContain('Going to repair Lavi MBT');
    expect(other).not.toMatch(/Repairing Lavi MBT|0:\d\d/);
    w.run(200); // tick 300: the stand-by has arrived; 756 of 1800 at 3: 348 ticks, 0:18
    expect(w.sim.state.moving[w.eng2]).toBe(0);
    expect(w.card(w.eng)).toContain('Repairing Lavi MBT 0:18');
    other = w.card(w.eng2);
    expect(other).toContain('Standing by: Lavi MBT');
    expect(other).not.toMatch(/0:\d\d/);
    // The worker is halted: the stand-by takes the hull over in the same tick, and the two cards swap on the next paint.
    w.sim.queueCommand({ kind: 'halt', ids: [w.eng] });
    w.run(1);
    expect(w.sim.repairJobOf(w.hull)?.by).toBe(w.eng2);
    expect(w.card(w.eng2)).toMatch(/Repairing Lavi MBT 0:\d\d/);
    expect(w.card(w.eng)).not.toMatch(/Repairing|Waiting|Going to repair|Standing by/);
  });

  it('the running gear, then the gun, each counted down on the hull\'s card; the engineer\'s line follows', () => {
    const w = world();
    w.sim.queueCommand({ kind: 'repair', ids: [w.eng], target: w.hull });
    until(w, () => w.sim.state.mobilityKilled[w.hull] === 0, 2000);
    w.run(19); // the step's first tick ran with the fix; 20 ticks in: 580 left, 29 s
    expect(w.sim.repairJobOf(w.hull)).toMatchObject({ step: 2, ticks: 20, need: 600, rate: 1 });
    let hull = w.card(w.hull);
    expect(hull).toContain('Running gear 0:29');
    expect(hull).not.toContain('Repairing 0:'); // the stuck countdown is done
    expect(w.card(w.eng)).toContain('Repairing Lavi MBT 0:29');
    until(w, () => w.sim.state.mobilityDamaged[w.hull] === 0, 700);
    w.run(100); // 100 ticks into the gun: 500 left, 25 s
    hull = w.card(w.hull);
    expect(hull).toContain('Gun 0:25');
    expect(hull).not.toContain('Running gear');
  });

  it('a hull with only hp to restore: the engineer names it with no clock (the sim gives none), the hull wears the chip', () => {
    const w = world(true);
    w.sim.queueCommand({ kind: 'repair', ids: [w.eng], target: w.hull });
    until(w, () => w.sim.repairJobOf(w.hull) !== null, 400);
    expect(w.sim.repairJobOf(w.hull)?.step).toBe(4);
    const eng = w.card(w.eng);
    expect(eng).toContain('Repairing Lavi MBT');
    expect(eng).not.toMatch(/Repairing Lavi MBT \d/);
    const hull = w.card(w.hull);
    expect(hull).toContain('Engineer: repairing');
    expect(hull).not.toMatch(/Running gear|Gun \d|Repairing \d/);
  });

  it('a hit on the ENGINEER says "under fire" on its card and cues the reset on the hull\'s', () => {
    const w = world();
    w.sim.queueCommand({ kind: 'repair', ids: [w.eng], target: w.hull });
    until(w, () => w.sim.repairJobOf(w.hull) !== null, 400);
    w.sim.queueCommand({ kind: 'attackMove', ids: [w.foe], x: fx.from(22.5), y: fx.from(16.5) });
    until(w, () => w.sim.ticksSinceDamaged(w.eng) === 1, 1200);
    expect(w.sim.ticksSinceDamaged(w.hull)).toBeGreaterThan(40); // only the engineer was hit
    expect(w.card(w.eng)).toContain('Waiting: under fire');
    expect(w.card(w.hull)).toContain('repair reset — under fire');
  });

  // GH-2939: the two reads the card was missing. A hit, written as the sim's own `applyDamage` (a test-only cast, as the sim's tests do).
  const hitUnit = (w: World, id: number): void =>
    (w.sim as unknown as { applyDamage(t: number, d: number, by: number): void }).applyDamage(id, fx.fromInt(1), -1);

  it('the hp step after a hit on the engineer: "under fire" for the whole regen hold (10 s), long past the 2 s cue, then repairing again', () => {
    const w = world(true);
    w.sim.queueCommand({ kind: 'repair', ids: [w.eng], target: w.hull });
    until(w, () => w.sim.repairJobOf(w.hull) !== null, 400);
    hitUnit(w, w.eng);
    w.run(100); // 5 s: past the cue's 40 ticks, inside the 200-tick hold
    expect(w.sim.repairJobOf(w.hull)?.rate).toBe(0);
    expect(w.card(w.eng)).toContain('Waiting: under fire');
    expect(w.card(w.eng)).not.toContain('Repairing Lavi MBT');
    w.run(100); // the hold ends this tick
    expect(w.sim.repairJobOf(w.hull)?.rate).toBe(1);
    expect(w.card(w.eng)).toContain('Repairing Lavi MBT');
  });

  it('a hit on the engineer STANDING BY beside the hull cues the reset on the hull and says "under fire" on the worker\'s card', () => {
    const w = world(false, true);
    w.sim.queueCommand({ kind: 'repair', ids: [w.eng, w.eng2], target: w.hull });
    w.run(300); // the stand-by has arrived (the two-engineer test above)
    expect(w.sim.repairJobOf(w.hull)?.by).toBe(w.eng);
    expect(w.card(w.eng2)).toContain('Standing by: Lavi MBT');
    expect(w.card(w.hull)).not.toContain('repair reset — under fire');
    hitUnit(w, w.eng2);
    w.run(1);
    expect(w.sim.ticksSinceDamaged(w.eng)).toBeGreaterThan(40); // only the stand-by was hit
    expect(w.sim.ticksSinceDamaged(w.hull)).toBeGreaterThan(40);
    expect(w.card(w.hull)).toContain('repair reset — under fire');
    expect(w.card(w.eng)).toContain('Waiting: under fire');
  });

  it('a hull that moves is waited for, on the worker\'s card and the stand-by\'s, until the work resumes at its new place', () => {
    const w = world(false, true);
    w.sim.queueCommand({ kind: 'repair', ids: [w.eng, w.eng2], target: w.hull });
    w.run(1100); // tick 1100: in the gear step
    expect(w.sim.repairJobOf(w.hull)?.step).toBe(2);
    w.sim.queueCommand({ kind: 'move', ids: [w.hull], x: fx.from(26.5), y: fx.from(12.5) });
    w.run(20); // tick 1120: the hull moves, the clock is held at rate 0
    expect(w.sim.repairJobOf(w.hull)).toMatchObject({ step: 2, ticks: 0, rate: 0 });
    expect(w.card(w.eng)).toContain('Waiting: hull moving');
    w.run(30); // tick 1150: the repairers follow, out of place: no job to read at all, still waiting, never "going"
    expect(w.sim.repairJobOf(w.hull)).toBeNull();
    expect(w.sim.state.moving[w.hull]).toBe(1);
    expect(w.card(w.eng)).toContain('Waiting: hull moving');
    expect(w.card(w.eng2)).toContain('Waiting: hull moving');
    w.run(180); // tick 1330: stopped, the worker back in place, 10 ticks into a new gear clock: 590 left, 0:30
    expect(w.sim.repairJobOf(w.hull)).toEqual({ step: 2, ticks: 10, need: 600, rate: 1, by: w.eng });
    expect(w.card(w.eng)).toContain('Repairing Lavi MBT 0:30');
    expect(w.card(w.hull)).toContain('Running gear 0:30');
  });

  it('shows no unbracketed word under the pseudo-locale: the engineer\'s line, the hull\'s countdown and its chip', () => {
    const w = world();
    w.sim.queueCommand({ kind: 'repair', ids: [w.eng], target: w.hull });
    until(w, () => w.sim.repairJobOf(w.hull) !== null, 400);
    setCatalogue('pseudo', en, pseudo);
    const words = (text: string): string => text.replace(/⟦[^⟧]*⟧/g, '').replace(/[^A-Za-z]+/g, ' ').trim();
    for (const id of [w.eng, w.hull]) {
      const text = w.card(id);
      expect(text).toContain('⟦');
      expect(words(text), String(id)).toBe('');
    }
    expect(w.card(w.eng)).not.toContain('Going to repair');
  });

  it('a job ended shows nothing; nor does an enemy\'s damaged hull, whatever is selected', () => {
    const w = world();
    w.sim.queueCommand({ kind: 'repair', ids: [w.eng], target: w.hull });
    until(w, () => w.sim.repairJobOf(w.hull) !== null, 400);
    w.sim.queueCommand({ kind: 'halt', ids: [w.eng] });
    w.run(2);
    expect(w.card(w.eng)).not.toMatch(/Repairing|Waiting|Going to repair|Standing by/);
    expect(w.card(w.hull)).not.toContain('Engineer: repairing');
    // An enemy Lavi, stuck and gun-out: its card carries none of our repair lines (own units only).
    const foeHull = w.sim.spawn(w.sim.state.typeIdx[w.hull], 1, fx.from(30.5), fx.from(4.5), 0);
    w.sim.state.mobilityKilled[foeHull] = 1;
    w.run(1);
    expect(w.card(foeHull)).not.toMatch(/Repairing|Running gear|Engineer: repairing/);
  });
});

describe('GH-2951: a refused repair says why, on the hover panel', () => {
  it('walled in on every side the engineer could work from: "Can\'t repair Lavi MBT: no clear spot beside it"', () => {
    const w = world();
    // Rows 11 and 13 walled from x 10 to 30, and row 12 too but for the hull's own tile (20, 12): no flank and no end is open.
    for (let x = 10; x <= 30; x++) {
      w.sim.setBlocked(x, 11, true);
      w.sim.setBlocked(x, 13, true);
      if (x !== 20) w.sim.setBlocked(x, 12, true);
    }
    expect(w.sim.canRepairHull(w.eng, w.hull)).toBe(false);
    expect(w.panel([w.eng], w.hull, 'move')).toContain("Can't repair Lavi MBT: no clear spot beside it");
  });

  it('on open ground the repair cursor is drawn and no refusal is said; nor for a selection with no repairer', () => {
    const w = world();
    expect(w.sim.canRepairHull(w.eng, w.hull)).toBe(true);
    expect(w.panel([w.eng], w.hull, 'repair')).not.toContain("Can't repair");
    // Even were the cursor something else, the sim says this engineer has a spot: no refusal.
    expect(w.panel([w.eng], w.hull, 'move')).not.toContain("Can't repair");
    expect(w.panel([w.foe], w.hull, 'move')).not.toContain("Can't repair");
  });
});
