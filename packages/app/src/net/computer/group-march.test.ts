/**
 * GH-1626 (option B): at Easy and Medium the computer's march advances at its slowest unit's pace. The fastest unit of the force (the Sarim gun truck,
 * 2.0 tiles/s, against the Kornet team's 0.7) used to arrive alone and take a camp in seconds; now it is walked out in short legs, never further along
 * the line than the slowest could have come by the next decision, so the force stays together. A room with no level marches as it always did.
 * Every check here was seen red under the one-line mutations listed in the commit.
 */
import { describe, expect, it } from 'vitest';
import type { Command } from '@lions/sim';
import { createCommander, marchPointOf, type CommanderContext } from './commander';
import { commanderOptionsOf } from './level-behaviour';
import { DEFEND_TILES } from './commander';
import { rush } from './policy';
import type { SideView, UnitLine, ContactLine } from './view';

const CAMP: [number, number] = [10, 10];
/** 40 tiles of straight line from the camp: the truck needs 20 s, the Kornet team 57.1 s. */
const ENEMY_CAMP: [number, number] = [10, 50];
const unit = (id: number, type: string, tile: [number, number] = [10, 10], flags: string[] = ['idle']): UnitLine => ({ id, type, tile, hp: 100, flags, stance: 'free' });
const contact = (id: number, tile: [number, number], type = 'rpg_team'): ContactLine => ({ id, type, tile, hp: 100, inSight: true, seenTick: 0 });
const view = (o: Partial<SideView> = {}): SideView => ({
  tick: 100, clock: '0:05', side: 1, faction: 'rif', map: 'wadi_tarfan_l', size: [96, 96], camp: CAMP, enemyCamp: ENEMY_CAMP,
  units: [], contacts: [], casualties: { mine: [], theirs: [] }, held: [], stances: [], score: { mine: {}, theirs: {} } as never,
  mode: 'camp', win: '', result: null, by: null, ...o,
} as SideView);
const ctx: CommanderContext = { zones: [] };
const sent = (cs: readonly Command[]): number[] => cs.filter((c) => c.kind === 'attackMove').flatMap((c) => ('ids' in c ? [...c.ids] : [])).sort((a, b) => a - b);

const TRUCK = 1;
const KORNET = 2;
const force = [unit(TRUCK, 'gun_truck'), unit(KORNET, 'atgm_cell')];
const plain = { scout: false, retreat: false, target: 'camp' as const };
const attack = (cs: readonly Command[]) => cs.filter((c): c is Extract<Command, { kind: 'attackMove' }> => c.kind === 'attackMove');
const legOf = (cs: readonly Command[], id: number) => attack(cs).find((c) => c.ids.includes(id));
const tileOf = (c: Extract<Command, { kind: 'attackMove' }>): [number, number] => [Math.floor(c.x / 65536), Math.floor(c.y / 65536)];

describe('the group march (GH-1626 option B)', () => {
  it('off, the fast unit leaves with the slow one, to the camp, as it always did', () => {
    const out = createCommander({ ...plain })(view({ units: force }), ctx);
    expect(sent(out.commands)).toEqual([TRUCK, KORNET]);
    expect(tileOf(legOf(out.commands, TRUCK)!)).toEqual(ENEMY_CAMP);
  });

  it('on, the slowest goes to the camp and the gun truck is walked out one short leg: 5 s at the Kornet team\'s 0.7 tiles/s, 3.5 tiles of the 40', () => {
    const out = createCommander({ ...plain, group: true })(view({ units: force }), ctx);
    expect(tileOf(legOf(out.commands, KORNET)!)).toEqual(ENEMY_CAMP);
    const leg = legOf(out.commands, TRUCK)!;
    expect(tileOf(leg)).toEqual([10, 14]);
    expect(leg.sweep).toBeUndefined(); // a leg is a leg: it hunts nothing after arriving
    expect(out.keep.has(TRUCK)).toBe(true); // kept from the straggler sweep, which would send it at the camp
    expect(out.keep.has(KORNET)).toBe(false);
  });

  it('each decision moves the truck on by what the slowest has covered since: 7 tiles at tick 200, 10.5 at tick 300', () => {
    const c = createCommander({ ...plain, group: true });
    c(view({ units: force }), ctx);
    const at = (tick: number, y: number) => legOf(c(view({ tick, units: [unit(TRUCK, 'gun_truck', [10, y]), unit(KORNET, 'atgm_cell', [10, 12], ['moving'])] }), ctx).commands, TRUCK)!;
    expect(tileOf(at(200, 14))).toEqual([10, 17]);
    expect(tileOf(at(300, 17))).toEqual([10, 21]);
  });

  it('a truck under way or fighting is not re-ordered, and is still kept from the sweep', () => {
    const c = createCommander({ ...plain, group: true });
    c(view({ units: force }), ctx);
    const out = c(view({ tick: 200, units: [unit(TRUCK, 'gun_truck', [10, 12], ['moving'])] }), ctx);
    expect(legOf(out.commands, TRUCK)).toBeUndefined();
    expect(out.keep.has(TRUCK)).toBe(true);
  });

  it('a truck still on the tile it was ordered from at two decisions in a row is stuck, and is let go to the sweep', () => {
    const c = createCommander({ ...plain, group: true });
    c(view({ units: force }), ctx);
    const still = [unit(TRUCK, 'gun_truck')];
    expect(c(view({ tick: 200, units: still }), ctx).keep.has(TRUCK)).toBe(true); // one decision: the desk may not have delivered the order yet
    expect(c(view({ tick: 300, units: still }), ctx).keep.has(TRUCK)).toBe(false); // two decisions in a row with no tile gained
  });

  it('a truck whose order is still waiting at the desk is not stuck, however long it stands (GH-3156)', () => {
    const c = createCommander({ ...plain, group: true });
    c(view({ units: force }), ctx);
    const still = [unit(TRUCK, 'gun_truck')];
    const waiting: CommanderContext = { zones: [], unsent: new Set([TRUCK]) };
    for (const tick of [200, 300, 400]) expect(c(view({ tick, units: still }), waiting).keep.has(TRUCK), String(tick)).toBe(true);
  });

  it('paced units whose legs end close together share one order (GH-3156)', () => {
    const trucks = [unit(TRUCK, 'gun_truck', [10, 10]), unit(3, 'gun_truck', [12, 10]), unit(4, 'gun_truck', [30, 10])];
    const out = createCommander({ ...plain, group: true })(view({ units: [...trucks, unit(KORNET, 'atgm_cell')] }), ctx);
    expect(legOf(out.commands, TRUCK)).toBe(legOf(out.commands, 3));
    expect(legOf(out.commands, TRUCK)).not.toBe(legOf(out.commands, 4));
  });

  it('at the target\'s door the truck is let go: 40 tiles at 0.7 tiles/s is 57 s, so at tick 1300', () => {
    const c = createCommander({ ...plain, group: true });
    c(view({ units: force }), ctx);
    const near = [unit(TRUCK, 'gun_truck', [10, 45], ['moving'])];
    expect(c(view({ tick: 1100, units: near }), ctx).keep.has(TRUCK)).toBe(true);
    expect(c(view({ tick: 1300, units: near }), ctx).keep.has(TRUCK)).toBe(false);
  });

  it('a force of one speed has nothing to pace: everything goes at once', () => {
    const out = createCommander({ ...plain, group: true })(view({ units: [unit(2, 'atgm_cell'), unit(3, 'atgm_cell')] }), ctx);
    expect(attack(out.commands)).toHaveLength(1);
    expect(sent(out.commands)).toEqual([2, 3]);
    expect(out.keep.size).toBe(0);
  });

  it('a unit that first appears after the first decision (built, reinforced) is not paced', () => {
    const c = createCommander({ ...plain, group: true });
    c(view({ units: force }), ctx);
    const out = c(view({ tick: 200, units: [unit(TRUCK, 'gun_truck', [10, 12], ['moving']), unit(3, 'gun_truck')] }), ctx);
    expect(tileOf(legOf(out.commands, 3)!)).toEqual(ENEMY_CAMP);
  });

  it('a contact at the camp is still met by the units out on a leg only if they are home: the hold never recalls anyone, and the defence takes whoever stands idle at home', () => {
    const c = createCommander({ ...plain, group: true });
    const near = contact(90, [CAMP[0] + DEFEND_TILES - 2, CAMP[1]]);
    const out = c(view({ units: force, contacts: [near] }), ctx);
    // At the first decision the defence has both: neither is paced.
    expect(sent(out.commands)).toEqual([TRUCK, KORNET]);
    expect(out.keep.has(TRUCK)).toBe(false);
  });

  it('a unit that cannot march does not set the pace: a disabled rocket battery (0.5 tiles/s) would have cut the leg from 3.5 tiles to 2.5', () => {
    const c = createCommander({ ...plain, group: true });
    const crippled = unit(4, 'rocket_battery', [10, 10], ['idle', 'immobile']);
    const out = c(view({ units: [...force, crippled] }), ctx);
    expect(tileOf(legOf(out.commands, TRUCK)!)).toEqual([10, 14]);
  });

  it('the pace is set for the point the march really goes to: the contacts\' centroid, as rush computes it', () => {
    const cs = [contact(90, [30, 40]), contact(91, [34, 47])];
    const ours = rush(view({ units: [unit(5, 'atgm_cell')], contacts: cs })) as Command[];
    const [x, y] = marchPointOf(view({ contacts: cs }), cs);
    const first = ours[0] as Extract<Command, { kind: 'attackMove' }>;
    expect([Math.floor(first.x / 65536), Math.floor(first.y / 65536)]).toEqual([x, y]);
    expect(marchPointOf(view(), [])).toEqual(ENEMY_CAMP);
  });
});

describe('levels', () => {
  it('every level marches as a group; no level does not', () => {
    for (const level of ['easy', 'medium', 'hard'] as const) expect(commanderOptionsOf(level).group, level).toBe(true);
    expect(commanderOptionsOf(undefined)).toEqual({});
  });

  it('the looser a level, the further its fast units may lead: slack 1 (easy), 1.15 (medium), 1.5 (hard); only hard retreats, and only from a foe worth three times it', () => {
    expect(['easy', 'medium', 'hard'].map((l) => commanderOptionsOf(l as 'easy').groupSlack)).toEqual([1, 1.15, 1.5]);
    expect(['easy', 'medium', 'hard'].map((l) => commanderOptionsOf(l as 'easy').retreat)).toEqual([false, false, true]);
    expect(commanderOptionsOf('hard').retreatRatio).toBe(3);
  });

  it('the slack lengthens the leg: 5 s at 0.7 tiles/s is 3.5 tiles, at slack 2 it is 7', () => {
    const at = (slack: number) => tileOf(legOf(createCommander({ ...plain, group: true, groupSlack: slack })(view({ units: force }), ctx).commands, TRUCK)!);
    expect(at(1)).toEqual([10, 14]);
    expect(at(2)).toEqual([10, 17]);
  });

  it('every level walks the truck out in a leg at the first decision, and sends the Kornet team on', () => {
    for (const level of ['easy', 'medium', 'hard'] as const) {
      const out = createCommander({ ...commanderOptionsOf(level), scout: false })(view({ units: force }), ctx);
      const leg = tileOf(legOf(out.commands, TRUCK)!);
      expect(leg[1], level).toBeGreaterThan(10);
      expect(leg[1], level).toBeLessThan(20);
      expect(tileOf(legOf(out.commands, KORNET)!), level).toEqual(ENEMY_CAMP);
    }
  });
});
