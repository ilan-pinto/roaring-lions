// The right-click decision, as a pure function.
//
// This tree lived inline in main.ts's contextmenu handler and had no tests at
// all. It is lifted here so slice 2's cursor can ask "what would this click
// do" and get the same answer the click gives -- two code paths would drift,
// and the failure mode is a cursor that promises what the click will not do.
import { describe, expect, it } from 'vitest';
import { t } from '../i18n/t';
import { haltNote, resolvePointer, resolveKeyVerb, type IntentWorld } from './intents';

/** A world where nothing exists unless a test says it does. */
function emptyWorld(over: Partial<IntentWorld> = {}): IntentWorld {
  return {
    structureAt: () => -1,
    tunnelAt: () => -1,
    isProtected: () => false,
    structureRoePenalty: () => 0,
    garrisonFree: () => 0,
    canDemolish: () => false,
    canGarrison: () => false,
    canTunnelCharge: () => false,
    inFlaggedZone: () => false,
    groundAt: () => 'open',
    flies: () => false,
    canFocus: () => false,
    focusHurts: () => false,
    canRescue: () => false,
    canTend: () => false,
    garrisoned: () => false,
    ...over,
  };
}

describe('right-clicking open ground', () => {
  it('is one attack-move for the whole selection', () => {
    const r = resolvePointer(emptyWorld(), {
      ids: [1, 2], x: 4.5, y: 6.5, append: false, armed: null, confirm: false,
    });
    expect(r.intents).toEqual([
      { kind: 'order', verb: 'attackMove', ids: [1, 2], x: 4.5, y: 6.5, append: false },
    ]);
    expect(r.marker).toBe(true);
    expect(r.roe).toBe('free');
  });

  it('passes Shift through as append — the waypoint rule', () => {
    const r = resolvePointer(emptyWorld(), {
      ids: [1], x: 1.5, y: 1.5, append: true, armed: null, confirm: false,
    });
    expect(r.intents[0]).toMatchObject({ kind: 'order', append: true });
  });

  it('does nothing at all with an empty selection', () => {
    const r = resolvePointer(emptyWorld(), {
      ids: [], x: 1.5, y: 1.5, append: false, armed: null, confirm: false,
    });
    expect(r.intents).toEqual([]);
    expect(r.marker).toBe(false);
  });
});

describe('right-clicking a building', () => {
  const world = (over: Partial<IntentWorld> = {}): IntentWorld =>
    emptyWorld({ structureAt: () => 7, garrisonFree: () => 2, ...over });

  it('splits a mixed selection three ways, in order', () => {
    const r = resolvePointer(
      world({ canDemolish: (i) => i === 1, canGarrison: (i) => i === 2 }),
      { ids: [1, 2, 3], x: 3.5, y: 3.5, append: false, armed: null, confirm: false }
    );
    expect(r.intents).toEqual([
      { kind: 'demolish', ids: [1], structure: 7 },
      { kind: 'garrison', ids: [2], structure: 7 },
      { kind: 'order', verb: 'attackMove', ids: [3], x: 3.5, y: 3.5, append: false },
    ]);
    expect(r.marker).toBe(true);
  });

  it('omits an empty group rather than dispatching it', () => {
    const r = resolvePointer(world({ canGarrison: () => true }), {
      ids: [2],
      x: 3.5,
      y: 3.5,
      append: false,
      armed: null,
      confirm: false,
    });
    expect(r.intents).toEqual([{ kind: 'garrison', ids: [2], structure: 7 }]);
  });

  it('ignores Shift for the rest-group order — append is always false here', () => {
    // main.ts hardcodes append: false in the structure branch and only passes
    // ev.shiftKey on the final fall-through. ctx.append: true must not leak
    // into the rest-group order.
    const r = resolvePointer(
      world({ canDemolish: (i) => i === 1 }),
      { ids: [1, 2], x: 3.5, y: 3.5, append: true, armed: null, confirm: false }
    );
    expect(r.intents).toEqual([
      { kind: 'demolish', ids: [1], structure: 7 },
      { kind: 'order', verb: 'attackMove', ids: [2], x: 3.5, y: 3.5, append: false },
    ]);
  });

  it('levels a protected site only for a selection that is all demolishers', () => {
    const pure = resolvePointer(
      world({ isProtected: () => true, structureRoePenalty: () => 30, canDemolish: () => true }),
      { ids: [1, 2], x: 3.5, y: 3.5, append: false, armed: null, confirm: false }
    );
    expect(pure.intents).toEqual([{ kind: 'demolish', ids: [1, 2], structure: 7 }]);
    expect(pure.roe).toBe('protected');
  });

  it('and turns the same click into a move when anything else is selected', () => {
    // The hall bug: an ambiguous click past a protected site used to give
    // the D9 a 30-point demolish order while everything else attack-moved.
    // confirm: true here on purpose -- this test is about sortStructureOrder's
    // selection-purity rule, not the Alt gate, and it is deliberately proven
    // orthogonal: even with the modifier held, a non-pure selection still
    // degrades to a uniform move rather than a partial demolish.
    const mixed = resolvePointer(
      world({ isProtected: () => true, structureRoePenalty: () => 30, canDemolish: (i) => i === 1 }),
      { ids: [1, 2], x: 3.5, y: 3.5, append: false, armed: null, confirm: true }
    );
    expect(mixed.intents).toEqual([
      { kind: 'order', verb: 'attackMove', ids: [1, 2], x: 3.5, y: 3.5, append: false },
    ]);
  });
});

describe('right-clicking an identified tunnel', () => {
  const tunnelWorld = (over: Partial<IntentWorld> = {}): IntentWorld =>
    emptyWorld({ tunnelAt: () => 3, ...over });

  it('sends charge teams and attack-moves everyone else', () => {
    const r = resolvePointer(tunnelWorld({ canTunnelCharge: (i) => i === 9 }), {
      ids: [9, 4],
      x: 8.5,
      y: 2.5,
      append: false,
      armed: null,
      confirm: false,
    });
    expect(r.intents).toEqual([
      { kind: 'chargeTunnel', ids: [9], tunnel: 3 },
      { kind: 'order', verb: 'attackMove', ids: [4], x: 8.5, y: 2.5, append: false },
    ]);
    expect(r.note?.tone).toBe('info');
    expect(r.note?.text).toBe('<b>tunnel charge</b> — team moving to the route');
    expect(r.marker).toBe(true);
  });

  it('ignores Shift for the rest-group order here too — append is always false', () => {
    // Mirrors the structure-branch case above: the tunnel branch has the same
    // hardcoded append: false for the non-charger rest group, and it needs
    // its own pin — the two branches are separate code paths that happen to
    // agree, not one shared one.
    const r = resolvePointer(
      tunnelWorld({ canTunnelCharge: (i) => i === 9 }),
      { ids: [9, 4], x: 8.5, y: 2.5, append: true, armed: null, confirm: false }
    );
    expect(r.intents).toEqual([
      { kind: 'chargeTunnel', ids: [9], tunnel: 3 },
      { kind: 'order', verb: 'attackMove', ids: [4], x: 8.5, y: 2.5, append: false },
    ]);
  });

  it('falls through to an ordinary order when nobody can charge', () => {
    const r = resolvePointer(tunnelWorld(), {
      ids: [4], x: 8.5, y: 2.5, append: false, armed: null, confirm: false,
    });
    expect(r.intents).toEqual([
      { kind: 'order', verb: 'attackMove', ids: [4], x: 8.5, y: 2.5, append: false },
    ]);
    expect(r.note).toBeUndefined();
  });

  it('prefers the building when a structure and a tunnel share a tile', () => {
    // main.ts returns inside the structure branch, so the tunnel is never
    // reached. Pinned because it is invisible in the source.
    const r = resolvePointer(
      tunnelWorld({ structureAt: () => 7, canTunnelCharge: () => true, canGarrison: () => true }),
      { ids: [9], x: 8.5, y: 2.5, append: false, armed: null, confirm: false }
    );
    expect(r.intents[0]?.kind).toBe('garrison');
  });
});

describe('the ROE tier', () => {
  it('is free over open ground and over a zero-penalty structure', () => {
    expect(
      resolvePointer(emptyWorld(), {
        ids: [1], x: 1.5, y: 1.5, append: false, armed: null, confirm: false,
      }).roe
    ).toBe('free');
    expect(
      resolvePointer(emptyWorld({ structureAt: () => 7, structureRoePenalty: () => 0 }), {
        ids: [1], x: 1.5, y: 1.5, append: false, armed: null, confirm: false,
      }).roe
    ).toBe('free');
  });

  it('is costly for a penalty below the protected threshold', () => {
    const r = resolvePointer(
      emptyWorld({ structureAt: () => 7, structureRoePenalty: () => 14 }),
      { ids: [1], x: 1.5, y: 1.5, append: false, armed: null, confirm: false }
    );
    expect(r.roe).toBe('costly');
  });

  it('is protected inside a flagged zone even on open ground', () => {
    const r = resolvePointer(emptyWorld({ inFlaggedZone: () => true }), {
      ids: [1], x: 1.5, y: 1.5, append: false, armed: null, confirm: false,
    });
    expect(r.roe).toBe('protected');
  });
});

describe('an armed support call', () => {
  // A building on the tile, and a non-empty selection that would otherwise
  // split into a demolish/garrison/order group -- so a resolution of
  // { intents: [], armed: 'drone_sweep' } proves the arm branch pre-empts the
  // structure branch rather than merely agreeing with it on empty ground.
  const buildingWorld = (over: Partial<IntentWorld> = {}): IntentWorld =>
    emptyWorld({ structureAt: () => 7, canGarrison: () => true, ...over });

  it('reports the call and issues no order, even over a building', () => {
    const r = resolvePointer(buildingWorld(), {
      ids: [1, 2],
      x: 3.5,
      y: 3.5,
      append: false,
      armed: 'drone_sweep',
      confirm: false,
    });
    expect(r.intents).toEqual([]);
    expect(r.marker).toBe(false);
    expect(r.armed).toBe('drone_sweep');
  });

  it('outranks the empty-selection return too — pointerup\'s real call shape', () => {
    // pointerup always passes ids: [] alongside armed, since an armed call
    // does not require a selection. If the armed check ever moved below the
    // empty-selection early return, armed support would stop working
    // entirely and nothing above would notice: every other armed case here
    // uses a non-empty selection.
    const r = resolvePointer(emptyWorld(), {
      ids: [],
      x: 3.5,
      y: 3.5,
      append: false,
      armed: 'air_strike',
      confirm: false,
    });
    expect(r.armed).toBe('air_strike');
  });

  it('the same building, unarmed, still gives the ordinary structure split', () => {
    const r = resolvePointer(buildingWorld(), {
      ids: [1, 2],
      x: 3.5,
      y: 3.5,
      append: false,
      armed: null,
      confirm: false,
    });
    expect(r.intents).toEqual([{ kind: 'garrison', ids: [1, 2], structure: 7 }]);
    expect(r.armed).toBeUndefined();
  });
});

describe('the keyboard verbs, resolved the same way', () => {
  const world = (over: Partial<IntentWorld> = {}): IntentWorld =>
    emptyWorld({ ...over }) as IntentWorld;

  it('mounts riders into the one carrier', () => {
    const r = resolveKeyVerb(world(), 'mount', {
      ids: [1, 2, 3],
      x: 0, y: 0,
      isCarrier: (i) => i === 1,
      canEmbark: (i) => i !== 1,
      canSmoke: () => false,
      passengerCount: () => 0,
    });
    expect(r.intents).toEqual([{ kind: 'mount', riders: [2, 3], carrier: 1 }]);
    expect(r.note?.tone).toBe('info');
    expect(r.note?.text).toBe('<b>mount up</b> — infantry boarding');
  });

  it('GH-972: with two or more carriers selected the mount names all of them, and with one it does not', () => {
    const ctx = (ids: number[]) => ({
      ids, x: 0, y: 0,
      isCarrier: (i: number) => i <= 2, canEmbark: (i: number) => i > 2,
      canSmoke: () => false, passengerCount: () => 0,
    });
    expect(resolveKeyVerb(world(), 'mount', ctx([1, 2, 3, 4])).intents).toEqual([
      { kind: 'mount', riders: [3, 4], carrier: 1, carriers: [1, 2] },
    ]);
    expect(resolveKeyVerb(world(), 'mount', ctx([1, 3, 4])).intents).toEqual([{ kind: 'mount', riders: [3, 4], carrier: 1 }]);
  });

  it('explains itself when there is no carrier', () => {
    const r = resolveKeyVerb(world(), 'mount', {
      ids: [2, 3], x: 0, y: 0,
      isCarrier: () => false, canEmbark: () => true,
      canSmoke: () => false, passengerCount: () => 0,
    });
    expect(r.intents).toEqual([]);
    expect(r.note?.tone).toBe('mute');
    expect(r.note?.text).toBe('select a transport and the infantry to load');
  });

  it('dismounts only carriers that hold somebody', () => {
    const r = resolveKeyVerb(world(), 'dismount', {
      ids: [1, 2], x: 0, y: 0,
      isCarrier: () => true, canEmbark: () => false,
      canSmoke: () => false, passengerCount: (i) => (i === 1 ? 2 : 0),
    });
    expect(r.intents).toEqual([{ kind: 'dismount', carriers: [1] }]);
    expect(r.note?.tone).toBe('info');
    expect(r.note?.text).toBe('<b>dismount</b> — infantry debussing');
  });

  it('says so when nothing selected is carrying troops (pass K)', () => {
    const r = resolveKeyVerb(world(), 'dismount', {
      ids: [1], x: 0, y: 0,
      isCarrier: () => true, canEmbark: () => false,
      canSmoke: () => false, passengerCount: () => 0,
    });
    expect(r.intents).toEqual([]);
    expect(r.note?.tone).toBe('mute');
    expect(r.note?.text).toBe('nothing selected is carrying troops — select a loaded transport to unload');
  });

  // GH-698: an air carrier lands to load and lands to unload; the note says so, the intent is the same.
  it('says an air carrier lands to take riders aboard', () => {
    const r = resolveKeyVerb(world(), 'mount', {
      ids: [1, 2], x: 0, y: 0,
      isCarrier: (i) => i === 1, canEmbark: (i) => i !== 1,
      canSmoke: () => false, passengerCount: () => 0,
      isAirCarrier: (i) => i === 1,
    });
    expect(r.intents).toEqual([{ kind: 'mount', riders: [2], carrier: 1 }]);
    expect(r.note?.text).toBe('<b>mount up</b> — landing to take them aboard');
  });

  it('says an air carrier lands to unload, but not when a ground carrier unloads with it', () => {
    const base = {
      x: 0, y: 0,
      isCarrier: () => true, canEmbark: () => false,
      canSmoke: () => false, passengerCount: () => 2,
      isAirCarrier: (i: number) => i === 1,
    };
    const air = resolveKeyVerb(world(), 'dismount', { ...base, ids: [1] });
    expect(air.intents).toEqual([{ kind: 'dismount', carriers: [1] }]);
    expect(air.note?.text).toBe('<b>dismount</b> — landing to unload');
    const mixed = resolveKeyVerb(world(), 'dismount', { ...base, ids: [1, 2] });
    expect(mixed.intents).toEqual([{ kind: 'dismount', carriers: [1, 2] }]);
    expect(mixed.note?.text).toBe('<b>dismount</b> — infantry debussing');
  });

  // GH-698 unload-at-point: the armed Unload's click.
  it('at a point: the air carriers carry it, a ground carrier beside them unloads where it stands', () => {
    const base = {
      x: 12.5, y: 7.25, atPoint: true,
      isCarrier: () => true, canEmbark: () => false,
      canSmoke: () => false, passengerCount: () => 2,
      isAirCarrier: (i: number) => i === 1 || i === 3,
    };
    const air = resolveKeyVerb(world(), 'dismount', { ...base, ids: [1, 3] });
    expect(air.intents).toEqual([{ kind: 'dismount', carriers: [1, 3], x: 12.5, y: 7.25 }]);
    expect(air.marker).toBe(true);
    expect(air.note?.text).toBe('<b>dismount</b> — flying there to land and unload');
    const mixed = resolveKeyVerb(world(), 'dismount', { ...base, ids: [1, 2] });
    expect(mixed.intents).toEqual([{ kind: 'dismount', carriers: [1], x: 12.5, y: 7.25 }, { kind: 'dismount', carriers: [2] }]);
    // No air carrier: the point means nothing, today's dismount.
    const ground = resolveKeyVerb(world(), 'dismount', { ...base, ids: [2] });
    expect(ground.intents).toEqual([{ kind: 'dismount', carriers: [2] }]);
    expect(ground.marker).toBe(false);
  });

  it('at a point off the map: refused, as smoke is', () => {
    const r = resolveKeyVerb(world({ groundAt: () => 'offmap' }), 'dismount', {
      ids: [1], x: -2, y: 3, atPoint: true,
      isCarrier: () => true, canEmbark: () => false,
      canSmoke: () => false, passengerCount: () => 2,
      isAirCarrier: () => true,
    });
    expect(r.intents).toEqual([]);
    expect(r.groundRefused).toBe('offmap');
  });

  it('halt with nothing of ours selected says what it wants; with units, says nothing (pass K)', () => {
    expect(haltNote(0)).toEqual({ text: 'nothing of yours selected to halt — select units first', tone: 'mute' });
    expect(haltNote(3)).toBeNull();
  });

  it('lays smoke at the point, from whoever carries it', () => {
    const r = resolveKeyVerb(world(), 'smoke', {
      ids: [4, 5], x: 9.5, y: 2.5,
      isCarrier: () => false, canEmbark: () => false,
      canSmoke: (i) => i === 4, passengerCount: () => 0,
    });
    expect(r.intents).toEqual([{ kind: 'smoke', ids: [4], x: 9.5, y: 2.5 }]);
    expect(r.marker).toBe(true);
  });

  it('refuses smoke aimed past the map edge: no command, no marker, the off-map note', () => {
    const r = resolveKeyVerb(world({ groundAt: () => 'offmap' }), 'smoke', {
      ids: [4], x: -2, y: 2.5,
      isCarrier: () => false, canEmbark: () => false,
      canSmoke: () => true, passengerCount: () => 0,
    });
    expect(r.intents).toEqual([]);
    expect(r.marker).toBe(false);
    expect(r.groundRefused).toBe('offmap');
    expect(r.note?.text).toBe(t('intent.ground.offmap'));
  });

  it('says so when nothing selected carries smoke', () => {
    const r = resolveKeyVerb(world(), 'smoke', {
      ids: [5], x: 9.5, y: 2.5,
      isCarrier: () => false, canEmbark: () => false,
      canSmoke: () => false, passengerCount: () => 0,
    });
    expect(r.intents).toEqual([]);
    expect(r.marker).toBe(false);
    expect(r.note?.tone).toBe('mute');
    expect(r.note?.text).toBe('nothing selected that carries smoke');
  });
});

describe('attacking a protected structure needs a deliberate confirm', () => {
  const hall = (over: Partial<IntentWorld> = {}): IntentWorld =>
    emptyWorld({
      structureAt: () => 7,
      isProtected: () => true,
      structureRoePenalty: () => 30,
      garrisonFree: () => 2,
      ...over,
    });

  it('drops the attack-move and says why, without the modifier', () => {
    const r = resolvePointer(hall(), {
      ids: [1, 2], x: 3.5, y: 3.5, append: false, armed: null, confirm: false,
    });
    expect(r.intents).toEqual([]);
    expect(r.roe).toBe('protected');
    expect(r.note?.tone).toBe('mute');
    expect(r.marker).toBe(false);
    // The cursor's protected rung reads this flag, not empty intents -- see
    // cursor.ts. Without it, a refused click and "nothing selected" are the
    // same shape and the X cannot tell them apart.
    expect(r.refused).toBe(true);
  });

  it('issues exactly the same order with it', () => {
    const r = resolvePointer(hall(), {
      ids: [1, 2], x: 3.5, y: 3.5, append: false, armed: null, confirm: true,
    });
    expect(r.intents).toEqual([
      { kind: 'order', verb: 'attackMove', ids: [1, 2], x: 3.5, y: 3.5, append: false },
    ]);
    expect(r.marker).toBe(true);
    // Alt lifted the gate -- nothing was refused.
    expect(r.refused).toBeUndefined();
  });

  it('never gates demolition — selection purity already governs that', () => {
    // sortStructureOrder lets a pure demolisher selection level a protected
    // site with no modifier, because isolating the engineers IS the act of
    // taking responsibility. That rule fixed a real bug and is not this
    // slice's to revisit.
    const r = resolvePointer(hall({ canDemolish: () => true }), {
      ids: [1, 2], x: 3.5, y: 3.5, append: false, armed: null, confirm: false,
    });
    expect(r.intents).toEqual([{ kind: 'demolish', ids: [1, 2], structure: 7 }]);
  });

  it('never gates garrisoning', () => {
    const r = resolvePointer(hall({ canGarrison: () => true }), {
      ids: [2], x: 3.5, y: 3.5, append: false, armed: null, confirm: false,
    });
    expect(r.intents).toEqual([{ kind: 'garrison', ids: [2], structure: 7 }]);
  });

  it('does not gate movement into a flagged zone — a clinic is not a wall', () => {
    // The zone raises the tier, so the cursor still warns. It does not refuse
    // the order: walking into a zone is not an attack, and stepRoe already
    // charges the player for firing there.
    const r = resolvePointer(emptyWorld({ inFlaggedZone: () => true }), {
      ids: [1], x: 9.5, y: 9.5, append: false, armed: null, confirm: false,
    });
    expect(r.roe).toBe('protected');
    expect(r.intents).toEqual([
      { kind: 'order', verb: 'attackMove', ids: [1], x: 9.5, y: 9.5, append: false },
    ]);
    // Nothing was refused -- movement into a flagged zone is allowed, so the
    // cursor's refused rung must not fire here.
    expect(r.refused).toBeUndefined();
  });

  it('still notes the drop when a garrisoner survives it — the note follows the drop, not the empty result', () => {
    // A demolisher and a garrisoner over a protected site, no confirm: the
    // demolisher isn't a pure demolisher selection (sortStructureOrder), so
    // it falls into rest and its attack-move is gated away, while the
    // garrisoner's order is untouched. The garrison surviving must not
    // swallow the note that explains why the rest of the click did nothing.
    const r = resolvePointer(
      hall({ canDemolish: (i) => i === 1, canGarrison: (i) => i === 2 }),
      { ids: [1, 2], x: 3.5, y: 3.5, append: false, armed: null, confirm: false }
    );
    expect(r.intents).toEqual([{ kind: 'garrison', ids: [2], structure: 7 }]);
    expect(r.note?.tone).toBe('mute');
    expect(r.refused).toBe(true);
  });
});
