// The selection cluster's arithmetic.
//
// The distinction this file exists to protect is the one the ticket calls out
// and the one a naive implementation loses: an order the selection CANNOT give
// is absent from the row, and an order it can give that would do nothing right
// now is present at 45%. Collapse those two and a player asking "why is Unload
// missing?" gets no answer, because the answer — "your transport is empty" —
// was never on screen.

import { describe, expect, it } from 'vitest';
import {
  ORDERS,
  chipStatus,
  groupChips,
  hpTone,
  orderRow,
  stepFocus,
  type SelectionFacts,
  type UnitFacts,
} from './selection-model';

/** A lone rifleman: nothing aboard, nothing carried, standing still. */
/** A transport here is an ordinary one (a Namer, a Yanshuf) unless a test says otherwise: the mount
 *  counts follow the transport counts when the test leaves them out (GH-2201). */
function facts(over: Partial<SelectionFacts> = {}): SelectionFacts {
  const base = { count: 1, underway: 0, smokers: 0, carriers: 0, slots: 0, aboard: 0, riders: 0, ...over };
  return {
    ...base,
    mountCarriers: over.mountCarriers ?? base.carriers,
    mountSlots: over.mountSlots ?? base.slots,
    mountAboard: over.mountAboard ?? base.aboard,
  };
}

function ids(f: SelectionFacts): string[] {
  return orderRow(f, null).map((r) => r.id);
}

function row(f: SelectionFacts, id: string) {
  return orderRow(f, null).find((r) => r.id === id);
}

describe('order row — which orders are offered at all', () => {
  it('offers nothing for an empty selection', () => {
    expect(orderRow(facts({ count: 0 }), null)).toEqual([]);
  });

  it('offers attack-move, move, patrol and halt to anything alive', () => {
    expect(ids(facts())).toEqual(['attackMove', 'move', 'patrol', 'halt']);
  });

  it('omits smoke unless something in the selection carries it', () => {
    expect(ids(facts())).not.toContain('smoke');
    expect(ids(facts({ smokers: 1 }))).toContain('smoke');
  });

  it('omits load and unload unless a transport is selected', () => {
    // The infantry case: they can BOARD one, but with no carrier in hand
    // neither verb has a subject, so neither is offered.
    expect(ids(facts({ riders: 4 }))).toEqual(['attackMove', 'move', 'patrol', 'halt']);
    expect(ids(facts({ carriers: 1, slots: 8 }))).toContain('load');
    expect(ids(facts({ carriers: 1, slots: 8 }))).toContain('unload');
  });

  it('omits load for a carrier that takes only the wounded, keeps its unload, and counts only mount seats (GH-2201)', () => {
    // A medevac (4 seats, wounded only) with two rifle squads: the `g` key answers "needs a transport".
    const medevac = facts({ carriers: 1, slots: 4, riders: 2, mountCarriers: 0, mountSlots: 0, mountAboard: 0 });
    expect(ids(medevac)).not.toContain('load');
    expect(ids(medevac)).toContain('unload');
    // With a Namer beside it, Load counts the Namer's 5 seats, not 9.
    const both = orderRow(facts({ carriers: 2, slots: 9, aboard: 1, riders: 2, mountCarriers: 1, mountSlots: 5, mountAboard: 0 }), null);
    expect(both.find((o) => o.id === 'load')?.capacity).toBe('0/5');
  });

  it('keeps the spec order regardless of which orders survive', () => {
    const all = ids(facts({ smokers: 1, carriers: 1, slots: 8 }));
    expect(all).toEqual(['attackMove', 'move', 'patrol', 'halt', 'smoke', 'load', 'unload']);
    expect(ORDERS.map((o) => o.id)).toEqual(all);
  });
});

describe('order row — capable, but it would do nothing right now', () => {
  it('dims unload for a transport carrying nobody, and does NOT hide it', () => {
    // This is the whole distinction. A rifle squad gets no Unload button at
    // all; an empty Namer gets one at 45%.
    const empty = row(facts({ carriers: 1, slots: 8, aboard: 0 }), 'unload');
    expect(empty).toBeDefined();
    expect(empty?.inert).toBe(true);
    const loaded = row(facts({ carriers: 1, slots: 8, aboard: 3 }), 'unload');
    expect(loaded?.inert).toBe(false);
  });

  it('dims load when no infantry is selected to put in the transport', () => {
    expect(row(facts({ carriers: 1, slots: 8 }), 'load')?.inert).toBe(true);
    expect(row(facts({ carriers: 1, slots: 8, riders: 2 }), 'load')?.inert).toBe(false);
  });

  it('dims halt when nothing is moving and nothing has a waypoint', () => {
    expect(row(facts(), 'halt')?.inert).toBe(true);
    expect(row(facts({ underway: 1 }), 'halt')?.inert).toBe(false);
  });

  it('names WHY each dimmed verb is dim, from the same counts, and only while it is dim (K-09)', () => {
    expect(row(facts({ carriers: 1, slots: 8, aboard: 0 }), 'unload')?.inertReason).toBe('hud.order.inert.unload');
    expect(row(facts({ carriers: 1, slots: 8, riders: 0 }), 'load')?.inertReason).toBe('hud.order.inert.load');
    expect(row(facts(), 'halt')?.inertReason).toBe('hud.order.inert.halt');
    // Not inert: no reason key at all, so a stale one can never ride along.
    expect(row(facts({ carriers: 1, slots: 8, aboard: 3 }), 'unload')).not.toHaveProperty('inertReason');
    expect(row(facts({ carriers: 1, slots: 8, riders: 2 }), 'load')).not.toHaveProperty('inertReason');
    expect(row(facts({ underway: 1 }), 'halt')).not.toHaveProperty('inertReason');
    expect(row(facts(), 'attackMove')).not.toHaveProperty('inertReason');
    expect(row(facts({ smokers: 1 }), 'smoke')).not.toHaveProperty('inertReason');
  });

  it('never dims attack-move — a living unit can always be sent somewhere', () => {
    expect(row(facts(), 'attackMove')?.inert).toBe(false);
    // The plain move is never inert either, and arms like attack-move does.
    expect(row(facts({ underway: 0 }), 'move')?.inert).toBe(false);
    expect(orderRow(facts(), 'move').filter((o) => o.armed).map((o) => o.id)).toEqual(['move']);
    expect(row(facts({ count: 40, underway: 40 }), 'attackMove')?.inert).toBe(false);
  });

  it('never dims smoke: if it is offered, the smokers that offered it can lay it', () => {
    // Mirrors resolveKeyVerb, which returns an intent whenever a smoker is in
    // the selection. Anything finer would be the row promising something the
    // `f` key does not deliver.
    expect(row(facts({ smokers: 1 }), 'smoke')?.inert).toBe(false);
  });
});

describe('order row — capacity and arming', () => {
  it('states seats taken over seats carried, beside Load only', () => {
    const r = orderRow(facts({ carriers: 2, slots: 13, aboard: 5 }), null);
    expect(r.find((o) => o.id === 'load')?.capacity).toBe('5/13');
    expect(r.find((o) => o.id === 'unload')?.capacity).toBeUndefined();
    expect(r.find((o) => o.id === 'halt')?.capacity).toBeUndefined();
  });

  it('marks exactly the armed order, and nothing when nothing is armed', () => {
    const armed = orderRow(facts({ smokers: 1 }), 'attackMove');
    expect(armed.filter((o) => o.armed).map((o) => o.id)).toEqual(['attackMove']);
    expect(orderRow(facts({ smokers: 1 }), null).some((o) => o.armed)).toBe(false);
  });
});

// --- chips ---------------------------------------------------------------

function unit(over: Partial<UnitFacts> = {}): UnitFacts {
  return {
    typeId: 'inf_squad',
    name: 'Rifle Squad',
    bucket: 'soft',
    hp: 100,
    hpMax: 100,
    routed: false,
    pinned: false,
    moving: false,
    aboard: false,
    onLoan: false,
    ...over,
  };
}

describe('chips — on loan (F3 Task 8)', () => {
  it('counts the lent members of a chip against its size: 2 of 3 reads 2/3', () => {
    const [chip] = groupChips([unit({ onLoan: true }), unit(), unit({ onLoan: true })]);
    expect(chip.loaned).toBe(2);
    expect(chip.total).toBe(3);
  });

  it('reads 0 lent for a chip none of whose members are, and never splits the chip', () => {
    const chips = groupChips([unit(), unit(), unit({ typeId: 'mbt_lavi', name: 'Lavi', bucket: 'armour', onLoan: true })]);
    expect(chips.map((c) => [c.typeId, c.loaned, c.total])).toEqual([
      ['inf_squad', 0, 2],
      ['mbt_lavi', 1, 1],
    ]);
  });

  it('does not touch the status line: a lent, pinned chip still says PINNED', () => {
    const [plain] = groupChips([unit({ pinned: true })]);
    const [lent] = groupChips([unit({ pinned: true, onLoan: true })]);
    expect(lent.status).toBe(plain.status);
    expect(lent.mark).toBe(plain.mark);
    expect(lent.statusTone).toBe(plain.statusTone);
  });
});

describe('chips — grouping', () => {
  it('makes one chip per unit type and counts the members', () => {
    const chips = groupChips([
      unit(),
      unit({ typeId: 'at_team', name: 'Spike AT', bucket: 'soft' }),
      unit(),
    ]);
    expect(chips.map((c) => [c.typeId, c.count])).toEqual([
      ['inf_squad', 2],
      ['at_team', 1],
    ]);
  });

  it('orders chips by first appearance, not by size', () => {
    // A chip that moves while the player is reaching for it is worse than a
    // chip in an unhelpful order, and casualties change the sizes constantly.
    const chips = groupChips([
      unit({ typeId: 'mbt_lavi', name: 'Lavi', bucket: 'armour' }),
      unit(),
      unit(),
      unit(),
    ]);
    expect(chips.map((c) => c.typeId)).toEqual(['mbt_lavi', 'inf_squad']);
  });

  it('reports the health of the whole sub-group, not of its first member', () => {
    const chips = groupChips([unit({ hp: 100 }), unit({ hp: 0 }), unit({ hp: 50 })]);
    expect(chips[0].hpPct).toBeCloseTo(150 / 300, 5);
    expect(chips[0].hpTone).toBe('warn');
  });

  it('bands a hostile health track at a half and a quarter', () => {
    expect(hpTone(1, false)).toBe('good');
    expect(hpTone(0.51, false)).toBe('good');
    expect(hpTone(0.5, false)).toBe('warn');
    expect(hpTone(0.26, false)).toBe('warn');
    expect(hpTone(0.25, false)).toBe('bad');
    expect(hpTone(0, false)).toBe('bad');
  });

  it("VR-03: the player's own track is never the enemy red, however low", () => {
    expect(hpTone(1, true)).toBe('good');
    expect(hpTone(0.5, true)).toBe('warn');
    for (let k = 0; k <= 100; k++) expect(hpTone(k / 100, true)).not.toBe('bad');
    expect(hpTone(0, true)).toBe('warn');
  });

  it('VR-03: a chip of own units at a tenth of its health reads warn; a hostile one reads bad', () => {
    const mine = groupChips([unit({ hp: 10, own: true })]);
    const theirs = groupChips([unit({ hp: 10, own: false })]);
    expect(mine[0].hpTone).toBe('warn');
    expect(theirs[0].hpTone).toBe('bad');
  });
});

describe('chips — the one status line', () => {
  const s = (over: Parameters<typeof chipStatus>[0]) => chipStatus(over);

  it('reports the worst thing true of the group, broken first', () => {
    expect(s({ count: 3, routed: 1, pinned: 2, aboard: 0, moving: 3 })).toEqual({
      status: '1 BROKEN',
      statusTone: 'bad',
      mark: 'broken',
      detail: '2 PINNED',
    });
  });

  it('reports pinned over anything recoverable, in the warmer ink', () => {
    expect(s({ count: 3, routed: 0, pinned: 1, aboard: 1, moving: 2 })).toEqual({
      status: '1 PINNED',
      statusTone: 'hot',
      mark: 'pinned',
      detail: null,
    });
  });

  it('prefers APS to moving — a Namer under way still reports its rounds', () => {
    // The spec's own reading: its Namer chip says `APS 3/4` while the card
    // beside it says the same unit is moving.
    expect(s({ count: 1, routed: 0, pinned: 0, aboard: 0, moving: 1, aps: { ammo: 3, magazine: 4 } })
    ).toEqual({ status: 'APS 3/4', statusTone: null, mark: null, detail: null });
  });

  // Pass C2/C4 (D5, PA-33): a gunless Lavi read "APS 3/3". Break: drop the
  // gunOut row from COMBAT_STATES and this goes red.
  it('puts the vehicle damage under pinned and over everything recoverable, with its mark', () => {
    expect(s({ count: 1, routed: 0, pinned: 0, gunOut: 1, aboard: 0, moving: 0, aps: { ammo: 3, magazine: 3 } })).toEqual({
      status: '1 GUN OUT',
      statusTone: 'bad',
      mark: 'gunOut',
      detail: null,
    });
    expect(s({ count: 1, routed: 0, pinned: 0, outOfAction: 1, aboard: 0, moving: 0 }).mark).toBe('gunOut');
    expect(s({ count: 1, routed: 0, pinned: 0, immobilised: 1, aboard: 0, moving: 0 }).mark).toBe('immobilised');
    expect(s({ count: 2, routed: 0, pinned: 1, immobilised: 1, aboard: 0, moving: 0 })).toMatchObject({ status: '1 PINNED', detail: '1 IMMOBILISED' });
  });

  // GH-706: slowed ranks below immobilised (D5) and over everything recoverable,
  // with its own mark (the immobilised glyph at half ink).
  it('puts slowed under immobilised and over suppression, with its mark', () => {
    expect(s({ count: 1, routed: 0, pinned: 0, slowed: 1, aboard: 0, moving: 1 })).toEqual({
      status: '1 SLOWED',
      statusTone: 'hot',
      mark: 'slowed',
      detail: null,
    });
    expect(s({ count: 2, routed: 0, pinned: 0, immobilised: 1, slowed: 1, aboard: 0, moving: 0 })).toMatchObject({
      status: '1 IMMOBILISED',
      detail: '1 SLOWED',
    });
    expect(s({ count: 2, routed: 0, pinned: 0, slowed: 1, suppressed: 1, aboard: 0, moving: 0 })).toMatchObject({
      status: '1 SLOWED',
      detail: '1 suppressed',
    });
  });

  it('counts a slowed unit from its facts, and a stuck one as immobilised only', () => {
    const chips = groupChips([
      unit({ typeId: 'apc_eitan', bucket: 'transport', slowed: true }),
      unit({ typeId: 'apc_eitan', bucket: 'transport', slowed: true, mobilityKilled: true }),
    ]);
    expect(chips[0]).toMatchObject({ status: '1 IMMOBILISED', detail: '1 SLOWED', mark: 'immobilised' });
  });

  it('names suppression and shaken under the damage, with no mark', () => {
    expect(s({ count: 3, routed: 0, pinned: 0, suppressed: 1, shaken: 2, aboard: 0, moving: 3 })).toEqual({
      status: '1 suppressed',
      statusTone: 'hot',
      mark: null,
      detail: '2 shaken',
    });
  });

  it('falls through moving to holding', () => {
    expect(s({ count: 2, routed: 0, pinned: 0, aboard: 0, moving: 2 }).status).toBe('2 moving');
    expect(s({ count: 2, routed: 0, pinned: 0, aboard: 0, moving: 0 }).status).toBe('holding');
  });

  it('says who is aboard a transport before it says anything calmer', () => {
    expect(s({ count: 4, routed: 0, pinned: 0, aboard: 4, moving: 4 }).status).toBe('4 aboard');
  });

  it('sums APS across the sub-group rather than showing one unit’s magazine', () => {
    const chips = groupChips([
      unit({ typeId: 'mbt_lavi', bucket: 'armour', aps: { ammo: 3, magazine: 3 } }),
      unit({ typeId: 'mbt_lavi', bucket: 'armour', aps: { ammo: 1, magazine: 3 } }),
    ]);
    expect(chips[0].status).toBe('APS 4/6');
  });

  it('GH-884: a type with a reserve names it, summed across the sub-group; one without keeps the plain form', () => {
    const chips = groupChips([
      unit({ typeId: 'mbt_lavi', bucket: 'armour', aps: { ammo: 3, magazine: 3, reserve: 9 } }),
      unit({ typeId: 'mbt_lavi', bucket: 'armour', aps: { ammo: 1, magazine: 3, reserve: 2 } }),
    ]);
    expect(chips[0].status).toBe('APS 4/6 +11');
    expect(s({ count: 1, routed: 0, pinned: 0, aboard: 0, moving: 0, aps: { ammo: 0, magazine: 3, reserve: 0 } }).status).toBe('APS 0/3 +0');
  });
});

describe('chips — the pinned mark (GH-262)', () => {
  it('flags a chip pinned only when pinned is its worst condition', () => {
    expect(groupChips([unit({ pinned: true })])[0].pinned).toBe(true);
    // broken outranks pinned, exactly as the status line's precedence does
    expect(groupChips([unit({ pinned: true }), unit({ routed: true, pinned: true })])[0].pinned).toBe(false);
    expect(groupChips([unit({})])[0].pinned).toBe(false);
  });
});

describe('chip focus', () => {
  it('wraps, so the last chip has a way back to the first', () => {
    expect(stepFocus(0, 3)).toBe(1);
    expect(stepFocus(2, 3)).toBe(0);
  });

  it('survives an empty row rather than dividing by zero', () => {
    expect(stepFocus(0, 0)).toBe(0);
  });
});

describe('a chip’s own-side reading (the kit sign, plan 2b)', () => {
  it('is own only when every unit in it is the player’s', () => {
    const chips = groupChips([
      unit({ typeId: 'inf_squad', own: true }),
      unit({ typeId: 'inf_squad', own: true }),
      unit({ typeId: 'ifv_namer', name: 'Namer', bucket: 'armour', own: true }),
      unit({ typeId: 'ifv_namer', name: 'Namer', bucket: 'armour', own: false }),
      unit({ typeId: 'mbt_lavi', name: 'Lavi', bucket: 'armour' }),
    ]);
    expect(chips.map((c) => [c.typeId, c.own])).toEqual([
      ['inf_squad', true],
      ['ifv_namer', false],
      ['mbt_lavi', false],
    ]);
  });
});

describe('ORDERS', () => {
  // S3e: the row draws each order from the G1 sheet (`symbol.ts`), keyed by
  // the order's own id. A Unicode `glyph` field beside it would be a second
  // answer to "what does this order look like", and the row once rendered it.
  it('carries no Unicode glyph field', () => {
    for (const o of ORDERS) expect('glyph' in o).toBe(false);
  });
});
