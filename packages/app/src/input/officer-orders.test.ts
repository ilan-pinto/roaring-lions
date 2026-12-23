import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import { Sim, fx, unitTypeFromJson, type Command, type UnitTypeJson } from '@lions/sim';
import { AFFECTS_FOOT, AFFECTS_VEHICLE, PLAIN_SUPP_DECAY, commandRings, officerChipFacts, officerCovers, officerFacts, officerInfoFrom, officerSpots, officerTipParams, officersOf, shownOfficer } from '../ui/officer-facts';
import { SMOKE_COOLDOWN_TICKS, SMOKE_REACH_SQ_TILES, createOfficerOrders, createOfficerWatch, createSmokeClock, smokeLine, type PriorityDesk } from './officer-orders';

// GH-2845: the SHIPPED officers in a real sim. Expected values are literals.
const src = (f: string): string => readFileSync(fileURLToPath(new URL(`../../../sim/src/${f}`, import.meta.url)), 'utf8');
const INFO = officerInfoFrom(units);

function field(...placed: [keyof typeof units, number, number][]) {
  const sim = new Sim({ seed: 2845, width: 48, height: 48, capacity: 64 });
  const types = new Map<string, number>();
  const ids = placed.map(([type, x, y]) => {
    if (!types.has(type)) types.set(type, sim.addUnitType(units[type] as unknown as UnitTypeJson));
    return sim.spawn(types.get(type) ?? 0, 0, fx.from(x), fx.from(y));
  });
  sim.tick();
  return { sim, ids };
}

function rig(sim: Sim, over: { desk?: PriorityDesk | null; selected?: number[]; ready?: (i: number) => boolean; ground?: 'blocked' | 'offmap' } = {}) {
  const sent: Command[] = [];
  const notes: string[] = [];
  const refused: string[] = [];
  const called: [number, number][] = [];
  const o = createOfficerOrders({
    sim,
    officer: () => shownOfficer(sim, officersOf(sim, 0), over.selected ?? []),
    info: (i) => INFO.get(sim.unitTypes[sim.state.typeIdx[i]].id) ?? null,
    desk: () => over.desk ?? null,
    selected: () => over.selected ?? [],
    sink: { queueCommand: (c) => { sent.push(c); sim.queueCommand(c); } },
    smokeReady: over.ready ?? (() => true),
    note: (x) => notes.push(x),
    retire: (x) => { const at = notes.lastIndexOf(x); if (at >= 0) notes.splice(at, 1); },
    refused: (id) => refused.push(id),
    ground: () => over.ground ?? 'open',
    marker: () => {},
    called: (x, y) => called.push([x, y]),
    onArmed: () => {},
  });
  return { o, sent, notes, refused, called };
}

describe('the copied sim constants', () => {
  it('are the sim\'s own', () => {
    expect(src('tuning.ts')).toMatch(new RegExp(`export const SMOKE_COOLDOWN = ${SMOKE_COOLDOWN_TICKS};`));
    expect(src('tuning.ts')).toMatch(new RegExp(`export const SMOKE_RANGE_SQ = ${SMOKE_REACH_SQ_TILES * 65536};`));
    expect(src('tuning.ts')).toMatch(new RegExp(`export const SUPP_DECAY = ${PLAIN_SUPP_DECAY};`));
    expect(src('structures.ts')).toMatch(new RegExp(`export const AFFECTS_FOOT = ${AFFECTS_FOOT};`));
    expect(src('structures.ts')).toMatch(new RegExp(`export const AFFECTS_VEHICLE = ${AFFECTS_VEHICLE};`));
  });
});

describe('who an officer covers', () => {
  it('agrees with what the sim wrote to every unit, near and far, on foot and in a vehicle', () => {
    // Maya reaches 5 tiles on foot, Ronen 6 to vehicles: each has one inside, one outside and one of the wrong kind.
    const { sim, ids } = field(['officer_infantry', 10, 10], ['inf_squad', 14, 10], ['inf_squad', 16, 10], ['ifv_namer', 12, 10], ['officer_armour', 30, 30], ['mbt_lavi', 35, 30], ['mbt_lavi', 37, 30], ['inf_squad', 31, 30]);
    const [maya, near, far, namer, ronen, lavi, farLavi, foot] = ids;
    const covered = (o: number): number[] => ids.filter((i) => officerCovers(sim, o, i));
    expect(covered(maya)).toEqual([near]);
    expect(covered(ronen)).toEqual([lavi]);
    // The oracle: `stepUnitAuras` leaves a faster decay (a smaller number) on whom it reached, and nobody else.
    expect(ids.filter((i) => sim.state.auraSuppDecay[i] < 65046)).toEqual([near, lavi]);
    expect([far, namer, farLavi, foot].some((i) => officerCovers(sim, maya, i) || officerCovers(sim, ronen, i))).toBe(false);
  });
  it('covers nobody while pinned, as the sim has it', () => {
    const { sim, ids: [maya, squad] } = field(['officer_infantry', 10, 10], ['inf_squad', 12, 10]);
    expect(officerCovers(sim, maya, squad)).toBe(true);
    // She resists 0.6 of it, so one full dose stops just under the line.
    // The presence is written on a beat, not every tick, so she is held down for a second.
    for (let k = 0; k < 20; k++) {
      sim.debugSuppress(maya, 131072);
      sim.tick();
    }
    expect(sim.state.pinned[maya]).toBe(1);
    expect(officerCovers(sim, maya, squad)).toBe(false);
    expect(sim.state.auraSuppDecay[squad]).toBe(65046);
  });
});

describe('whose fire the observer corrects', () => {
  it('a mortar\'s, but not a guided missile\'s, not a gun knocked out, and not a tube riding in a carrier', () => {
    const { sim, ids: [sagi, tube, broken, aboard, zaron, carrier] } = field(['officer_fires', 10, 10], ['mortar_team', 9, 10], ['mortar_team', 9, 12], ['mortar_team', 9, 14], ['at_nlos_team', 9, 8], ['ifv_namer', 12, 14]);
    const foe = sim.spawn(sim.addUnitType(units.militia_cell as unknown as UnitTypeJson), 1, fx.from(14), fx.from(10));
    for (const i of [tube, broken, aboard, zaron]) sim.state.curTarget[i] = foe;
    sim.state.firepowerKilled[broken] = 1;
    sim.state.carriedBy[aboard] = carrier;
    // `fireAt` narrows the scatter for the mortar and rocket classes alone; the missile team is `indirect` and gains nothing.
    expect([tube, broken, aboard, zaron].filter((i) => officerSpots(sim, sagi, i))).toEqual([tube]);
  });
});

describe('the facts and chips off the shipped data', () => {
  it('a fresh Maya: two rallies, one assault, one squad under command', () => {
    const { sim, ids: [maya, squad] } = field(['officer_infantry', 10, 10], ['inf_squad', 12, 10]);
    const info = INFO.get('officer_infantry');
    if (info === undefined) throw new Error('no Maya');
    const f = officerFacts(sim, maya, info, null, () => true);
    expect([f.name, f.branch, f.helped]).toEqual(['Maya', 'infantry', 1]);
    expect(f.orders.map((x) => [x.id, x.uses])).toEqual([['rally', { left: 2, max: 2 }], ['assault_order', { left: 1, max: 1 }]]);
    const chips = () => officerChipFacts(sim, squad, [maya], () => 'Maya');
    expect(chips()).toMatchObject({ under: 'Maya', recovering: false });
    sim.debugSuppress(squad, 20000);
    expect(chips()).toMatchObject({ under: 'Maya', recovering: true });
    expect(officerChipFacts(sim, squad, [], () => '')).toBeNull();
  });
  it('a crew that lays tunnel charges works faster beside Dalia too, as the sim has it', () => {
    const { sim, ids: [dalia, yahalom, rifles] } = field(['officer_engineer', 10, 10], ['yahalom_squad', 11, 10], ['inf_squad', 10, 11]);
    const working = (i: number) => officerChipFacts(sim, i, [dalia], () => 'Dalia')?.working;
    expect([working(yahalom), working(rifles)]).toEqual([true, false]);
    expect(sim.state.auraWorkRate[yahalom]).toBeGreaterThan(65536);
  });
  it('the tooltips\' numbers', () => {
    const { sim, ids } = field(['officer_infantry', 5, 5], ['officer_armour', 20, 20], ['officer_engineer', 40, 40]);
    const tip = (k: number, id: Parameters<typeof officerTipParams>[2]) => {
      const info = INFO.get(sim.unitTypes[sim.state.typeIdx[ids[k]]].id);
      if (info === undefined) throw new Error('no officer');
      const { r, s, n } = officerTipParams(sim, ids[k], id, info);
      return [r, s, n];
    };
    expect(tip(0, 'rally')).toEqual([4, 0, 0]);
    expect(tip(0, 'assault_order')).toEqual([6, 20, 0]);
    expect(tip(1, 'smoke_and_bound')).toEqual([0, 0, 4]);
    expect(tip(2, 'dig_in')).toEqual([3, 20, 0]);
  });
});

describe('the orders the sim runs', () => {
  it('J rallies a pinned squad, spends one use and says so; a second J is refused with its wait', () => {
    const { sim, ids: [maya, squad] } = field(['officer_infantry', 10, 10], ['inf_squad', 12, 10]);
    const w = createOfficerWatch(sim, () => INFO.get('officer_infantry') ?? null);
    const { o, sent } = rig(sim);
    w.afterTick([maya], []);
    sim.debugSuppress(squad, 65536);
    sim.tick();
    expect(sim.state.pinned[squad]).toBe(1);
    o.press(0);
    expect(sent).toEqual([{ kind: 'rally', officer: maya }]);
    expect(w.afterTick([maya], sim.tick()).map((n) => n.text)).toEqual(['<b>Rally</b> · Maya']);
    o.press(0);
    expect(w.afterTick([maya], sim.tick()).map((n) => [n.text, n.refused])).toEqual([['<b>Rally refused:</b> ready in 30 s', 'rally']]);
  });
  it('K gives the assault to the selection, never to herself, and a selection of nobody is refused', () => {
    const { sim, ids: [maya, squad] } = field(['officer_infantry', 10, 10], ['inf_squad', 12, 10]);
    const w = createOfficerWatch(sim, () => INFO.get('officer_infantry') ?? null);
    w.afterTick([maya], []);
    rig(sim, { selected: [maya] }).o.press(1);
    expect(w.afterTick([maya], sim.tick()).map((n) => n.text)).toEqual(['<b>Assault on my mark refused:</b> select infantry near Maya first']);
    const { o, sent } = rig(sim, { selected: [maya, squad] });
    o.press(1);
    expect(sent).toEqual([{ kind: 'assaultOrder', officer: maya, squads: [squad] }]);
    expect(w.afterTick([maya], sim.tick()).map((n) => n.text)).toEqual(['<b>Assault on my mark</b> · Maya']);
  });
  it('a key with no order behind it sends nothing and says nothing', () => {
    const { sim } = field(['officer_engineer', 10, 10]);
    const r = rig(sim);
    r.o.press(1);
    expect([r.sent, r.notes, r.refused]).toEqual([[], [], []]);
    const empty = rig(field(['inf_squad', 5, 5]).sim);
    empty.o.press(0);
    expect([empty.sent, empty.notes]).toEqual([[], []]);
  });
  it('a fallen officer says his orders are off once, and his keys go quiet', () => {
    const { sim, ids: [maya] } = field(['officer_infantry', 10, 10], ['inf_squad', 12, 10]);
    const w = createOfficerWatch(sim, () => INFO.get('officer_infantry') ?? null);
    w.afterTick([maya], []);
    sim.debugKill(maya);
    expect(w.afterTick([maya], sim.tick()).map((n) => n.text)).toEqual(['<b>Maya is down.</b> Orders are off.']);
    expect(w.afterTick([maya], sim.tick())).toEqual([]);
    const r = rig(sim);
    r.o.press(0);
    expect(r.sent).toEqual([]);
  });
});

describe('the priority call', () => {
  const desk = (over: Partial<PriorityDesk> = {}): PriorityDesk => ({ intel: 0, priorityCallCost: 0, priorityCallCooldown: 0, canPriorityCall: () => true, ...over });
  it('arms, waits for the click, and sends one call', () => {
    const { sim } = field(['officer_fires', 10, 10]);
    const r = rig(sim, { desk: desk() });
    r.o.press(0);
    expect(r.sent).toEqual([]);
    expect(r.notes).toEqual(['priority call — click a point Sagi can see (Esc cancels)']);
    expect(r.o.spend(12, 10)).toBe(true);
    expect(r.sent).toEqual([{ kind: 'priorityCall', side: 0, x: 12 * 65536, y: 10 * 65536 }]);
    expect([r.o.armed(), r.notes]).toEqual([null, []]);
    expect(r.o.spend(12, 10)).toBe(false);
    // One aircraft for the one call (GH-2846).
    expect(r.called).toEqual([[12, 10]]);
  });
  it('a point he cannot see is refused and leaves it armed; the pointer said so first', () => {
    const { sim } = field(['officer_fires', 10, 10]);
    const r = rig(sim, { desk: desk({ canPriorityCall: () => false }) });
    r.o.press(0);
    expect(r.o.aim(12, 10)).toBeNull();
    expect(r.o.aim(45, 45)).toEqual({ text: 'No sight from Sagi', refused: true, noSight: true });
    r.o.spend(45, 45);
    expect(r.sent).toEqual([]);
    expect(r.notes).toContain('<b>Priority call refused:</b> Sagi cannot see that point');
    expect(r.o.armed()).toEqual({ order: 'call_strike' });
    expect(r.called).toEqual([]);
  });
  it('a point he sees and still no call (the battle has ended): put down, and never "cannot see"', () => {
    const { sim } = field(['officer_fires', 10, 10]);
    const r = rig(sim, { desk: desk({ canPriorityCall: () => false }) });
    r.o.press(0);
    r.o.spend(12, 10);
    expect([r.sent, r.notes, r.refused, r.o.armed()]).toEqual([[], [], ['call_strike'], null]);
  });
  it('is refused before it arms while it cools or costs too much', () => {
    const { sim } = field(['officer_fires', 10, 10]);
    const cooling = rig(sim, { desk: desk({ priorityCallCooldown: 740 }) });
    cooling.o.press(0);
    expect(cooling.notes).toEqual(['<b>Priority call refused:</b> ready in 37 s']);
    const poor = rig(sim, { desk: desk({ priorityCallCost: 250, intel: 249 }) });
    poor.o.press(0);
    expect(poor.notes).toEqual(['<b>Priority call refused:</b> not enough intel']);
    expect([cooling.o.armed(), poor.o.armed()]).toEqual([null, null]);
  });
});

describe('smoke and bound', () => {
  const MAP = { width: 48, height: 48 };
  const SPEC = { spacing_tiles: 6, max_screens: 4 };
  it('two hulls lay two screens 6 tiles apart, square to the way he is looking, each to the nearer point', () => {
    // Ronen looks east: the line runs north to south through the click, at 20 -+ 3.
    expect(smokeLine({ x: 10, y: 20 }, [{ id: 7, x: 10, y: 22 }, { id: 3, x: 10, y: 18 }], SPEC, { x: 16, y: 20 }, MAP)).toEqual([{ id: 3, x: 16, y: 17 }, { id: 7, x: 16, y: 23 }]);
  });
  it('never more than four, none off the map, none past a hull\'s reach', () => {
    const six = Array.from({ length: 6 }, (_, k) => ({ id: k, x: 10, y: 12 + k * 3 }));
    expect(smokeLine({ x: 10, y: 20 }, six, SPEC, { x: 14, y: 20 }, MAP).map((s) => s.y)).toEqual([11, 17, 23, 29]);
    expect(smokeLine({ x: 10, y: 2 }, six.slice(0, 2).map((h) => ({ ...h, y: 2 })), SPEC, { x: 14, y: 2 }, MAP).map((s) => s.y)).toEqual([5]);
    expect(smokeLine({ x: 10, y: 20 }, [{ id: 1, x: 10, y: 20 }], SPEC, { x: 30, y: 20 }, MAP)).toEqual([]);
  });
  it('two clicks: one smoke a hull and one move, queued together, and the sim lays every screen', () => {
    const { sim, ids: [ronen, lavi] } = field(['officer_armour', 10, 20], ['mbt_lavi', 10, 24], ['inf_squad', 9, 22]);
    const clock = createSmokeClock();
    const r = rig(sim, { ready: (i) => clock.ready(i, sim.tickCount) });
    r.o.press(0);
    expect(r.notes).toEqual(['smoke and bound — click where to lay smoke (Esc cancels)']);
    expect(r.o.aim(16, 21)).toEqual({ text: '2 vehicles will lay smoke', refused: false });
    r.o.spend(16, 21);
    expect(r.sent).toEqual([]);
    expect(r.notes).toEqual(['smoke and bound — click where to drive (Esc cancels)']);
    r.o.spend(22, 21);
    expect(r.sent.map((c) => c.kind)).toEqual(['smoke', 'smoke', 'move']);
    expect(r.sent[2]).toEqual({ kind: 'move', ids: [ronen, lavi], x: 22 * 65536, y: 21 * 65536 });
    const events = sim.tick();
    expect(events.filter((e) => e.kind === 'smokeLaid').map((e) => (e.kind === 'smokeLaid' ? e.by : -1)).sort()).toEqual([ronen, lavi]);
    expect([sim.state.moving[ronen], sim.state.moving[lavi]]).toEqual([1, 1]);
    // And now neither has smoke, until 45 s have gone by.
    clock.observe(events);
    r.o.press(0);
    expect(r.notes).toEqual(['<b>Smoke and bound refused:</b> no vehicle near Ronen has smoke ready']);
    const laid = events.find((e) => e.kind === 'smokeLaid')?.tick ?? 0;
    expect([clock.ready(lavi, laid + 899), clock.ready(lavi, laid + 900)]).toEqual([false, true]);
  });
  it('ground no hull can stand on is refused in the plain Move\'s words, before the click and after, and the order stays armed', () => {
    const { sim } = field(['officer_armour', 10, 20]);
    const r = rig(sim, { ground: 'blocked' });
    r.o.press(0);
    r.o.spend(16, 20);
    const said = r.o.aim(22, 20);
    expect(said?.refused).toBe(true);
    r.o.spend(22, 20);
    expect(r.sent).toEqual([]);
    expect(r.notes.at(-1)).toBe(said?.text);
    expect(r.o.armed()).toEqual({ order: 'smoke_and_bound', smokeAt: { x: 16, y: 20 } });
  });
  it('promises nothing beside the pointer once he has fallen', () => {
    const { sim, ids: [ronen] } = field(['officer_armour', 10, 20]);
    const r = rig(sim);
    r.o.press(0);
    expect(r.o.aim(16, 20)).not.toBeNull();
    sim.debugKill(ronen);
    expect(r.o.aim(16, 20)).toBeNull();
    r.o.spend(16, 20);
    expect([r.sent, r.o.armed()]).toEqual([[], null]);
  });
  it('four vehicles go at most, he among them, as the button says', () => {
    const { sim, ids: [ronen, a, b, c, d] } = field(['officer_armour', 20, 20], ['mbt_lavi', 23, 20], ['mbt_lavi', 17, 20], ['mbt_lavi', 20, 24], ['mbt_lavi', 20, 15]);
    const r = rig(sim, { ready: (i) => i !== a });
    r.o.press(0);
    r.o.spend(26, 20);
    r.o.spend(30, 20);
    const move = r.sent.find((x) => x.kind === 'move');
    expect(move?.kind === 'move' ? [...move.ids].sort((x, y) => x - y) : []).toEqual([ronen, b, c, d]);
  });
});

it('the sim type of every shipped officer parses', () => {
  expect([...INFO.keys()].sort()).toEqual(['officer_armour', 'officer_engineer', 'officer_fires', 'officer_infantry']);
  for (const id of INFO.keys()) expect(unitTypeFromJson(units[id as keyof typeof units] as unknown as UnitTypeJson).isOfficer).toBe(true);
});

describe('whose rings stand out (GH-2846)', () => {
  const rings = (m: ReadonlyMap<number, string> | null): [number, string][] | null => (m === null ? null : [...m].sort((a, b) => a[0] - b[0]));
  it('whom an officer covers, never himself, never another officer, and nobody when none is asked about', () => {
    // Maya reaches 5 tiles on foot: a squad inside, one outside, Dalia inside.
    const { sim, ids: [maya, near, , dalia] } = field(['officer_infantry', 10, 10], ['inf_squad', 14, 10], ['inf_squad', 16, 10], ['officer_engineer', 11, 11]);
    expect(officerCovers(sim, maya, dalia)).toBe(true);
    expect(rings(commandRings(sim, [maya]))).toEqual([[near, 'lifted']]);
    expect(commandRings(sim, [])).toBeNull();
    sim.state.alive[maya] = 0;
    expect(commandRings(sim, [maya])).toBeNull();
  });
  it('a gun is lifted where the observer sees its target, amber where he does not, and plain with no target', () => {
    const { sim, ids: [sagi, sees, blind, idle, foot] } = field(['officer_fires', 10, 10], ['mortar_team', 9, 10], ['mortar_team', 9, 12], ['mortar_team', 9, 14], ['inf_squad', 11, 10]);
    const foe = sim.addUnitType(units.militia_cell as unknown as UnitTypeJson);
    const by = sim.spawn(foe, 1, fx.from(14), fx.from(10));
    const far = sim.spawn(foe, 1, fx.from(44), fx.from(44));
    sim.state.curTarget[sees] = by;
    sim.state.curTarget[blind] = far;
    sim.state.curTarget[idle] = -1;
    sim.state.curTarget[foot] = by;
    expect(rings(commandRings(sim, [sagi]))).toEqual([[sees, 'lifted'], [blind, 'noSight']]);
  });
  it('with smoke and bound armed, only the hulls that will lay smoke', () => {
    const { sim, ids: [ronen, a, b] } = field(['officer_armour', 20, 20], ['mbt_lavi', 22, 20], ['mbt_lavi', 24, 20]);
    const r = rig(sim, { ready: (i) => i !== b });
    expect(r.o.lifting()).toEqual({ officer: -1, smoking: null });
    expect(rings(commandRings(sim, [ronen]))).toEqual([[a, 'lifted'], [b, 'lifted']]);
    r.o.activate('smoke_and_bound');
    const lift = r.o.lifting();
    expect(lift).toEqual({ officer: ronen, smoking: [ronen, a] });
    expect(rings(commandRings(sim, [ronen], lift.officer, lift.smoking ?? []))).toEqual([[a, 'lifted']]);
    r.o.disarm();
    expect(r.o.lifting()).toEqual({ officer: -1, smoking: null });
  });
  it('the armed call\'s tip is marked as his limit, so the HUD draws it amber', () => {
    const { sim } = field(['officer_fires', 10, 10]);
    const r = rig(sim, { desk: { intel: 750, priorityCallCost: 0, priorityCallCooldown: 0, canPriorityCall: () => false } });
    r.o.activate('call_strike');
    expect(r.o.aim(44, 44)).toMatchObject({ refused: true, noSight: true });
    expect(r.o.aim(12, 10)).toBeNull();
  });
});
