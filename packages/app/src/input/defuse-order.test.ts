/**
 * GH-7 S5: the defuse order as the player gives it -- the right-click's device rung (`resolvePointer`), the pointer's pick
 * (`knownDeviceAt`) and the cursor (`cursorAt`) -- on a real `Sim`, from the click to the device cleared. And S3's note 3: a
 * device the player's side has not found must read exactly as empty ground, so nothing the pointer does can find it.
 */
import { describe, expect, it } from 'vitest';
import { Sim, fx, type SimEvent, type UnitTypeJson } from '@lions/sim';
import { applyIntent, resolvePointer, type IntentWorld } from './intents';
import { CURSOR_ALIAS, ANIMATED_CURSORS, winningVerb } from './cursor';
import { cursorAt, knownDeviceAt, simIntentWorld, type PointerPoint } from './pointer';
import { t } from '../i18n/t';

const RIFLE: UnitTypeJson = {
  id: 'do_rifle',
  role: 'infantry',
  hull: { hp: 20000, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.85 },
  sensors: { optics: 1.0, sight_tiles: 8, signature: 0.6 },
  weapons: [],
};
const EOD: UnitTypeJson = { ...RIFLE, id: 'do_eod', abilities: ['defuse'], defuse_time_s: 1 };
const CHARGE = {
  id: 'roadside_charge', trigger_radius_tiles: 0.75, splash_tiles: 1.6, damage: 420, penetration: 120, suppression: 90, signature: 0.15,
};

/** A team and a rifle squad of ours at (3.5, 5.5); with `device`, a charge of side 1's on tile (12, 5). */
function world(device: boolean) {
  const sim = new Sim({ seed: 5, width: 24, height: 12, capacity: 16 });
  sim.addDeviceType(CHARGE);
  const eod = sim.spawn(sim.addUnitType(EOD), 0, fx.from(3.5), fx.from(5.5));
  const rifle = sim.spawn(sim.addUnitType(RIFLE), 0, fx.from(3.5), fx.from(6.5));
  const d = device ? sim.addDevice('roadside_charge', 12, 5, 1) : -1;
  return { sim, eod, rifle, d };
}

const at = (x: number, y: number): PointerPoint => ({
  ground: { x, y },
  x,
  y,
  hostile: -1,
  hostileAt: null,
  wounded: -1,
  woundedAt: null,
  damaged: -1,
  damagedAt: null,
  facade: -1,
});
const click = (sim: Sim, ids: number[], x: number, y: number, append = false) =>
  resolvePointer(simIntentWorld(sim, () => false, 0), { ids, x, y, append, armed: null, confirm: false });
const cursor = (sim: Sim, ids: number[], x: number, y: number): string =>
  cursorAt(sim, simIntentWorld(sim, () => false, 0), at(x, y), { ids, armed: null, confirm: false, armedSmoke: false }).key;

describe('a device the side has not found is empty ground to the pointer (S3 note 3)', () => {
  it('the pick finds nothing, and the click and the cursor are those of the same tile with no device', () => {
    const live = world(true);
    const none = world(false);
    expect(knownDeviceAt(live.sim, 0, 12, 5)).toBeNull();
    const ids = [live.eod, live.rifle];
    expect(click(live.sim, ids, 12.5, 5.5)).toEqual(click(none.sim, ids, 12.5, 5.5));
    expect(cursor(live.sim, ids, 12.5, 5.5)).toBe(cursor(none.sim, ids, 12.5, 5.5));
    expect(click(live.sim, ids, 12.5, 5.5).intents.map((i) => i.kind)).toEqual(['order']);
  });

  it('a device the eyes of the side only suspect is picked as suspected, never as found', () => {
    const { sim, rifle, d } = world(true);
    // The rifle squad (no search) walks to two tiles short of the charge (inside the eyes' 3 tiles); its eyes accrue on it.
    for (const i of click(sim, [rifle], 10.5, 5.5).intents) applyIntent(sim, i, sim);
    let suspectedAt = -1;
    for (let k = 0; k < 2000 && suspectedAt < 0; k++) {
      sim.tick();
      if (sim.deviceContactLevel(0, d) === 1) suspectedAt = k;
    }
    expect(suspectedAt).toBeGreaterThanOrEqual(0);
    expect(knownDeviceAt(sim, 0, 12, 5)).toEqual({ device: d, identified: false });
  });

  it('the owner knows its own device; the pick is per side', () => {
    const { sim, d } = world(true);
    expect(knownDeviceAt(sim, 1, 12, 5)).toEqual({ device: d, identified: true });
    expect(knownDeviceAt(sim, 0, 12, 5)).toBeNull();
  });
});

describe('a found device and a defuse team: the defuse order (GH-7 S5)', () => {
  it('the team gets the defuse, nobody else is sent, and the cursor reads defuse', () => {
    const { sim, eod, rifle, d } = world(true);
    sim.revealDevice(d, 0);
    expect(knownDeviceAt(sim, 0, 12, 5)).toEqual({ device: d, identified: true });
    const res = click(sim, [eod, rifle], 12.5, 5.5);
    expect(res.intents).toEqual([{ kind: 'defuse', ids: [eod], device: d }]);
    expect(res.marker).toBe(true);
    expect(res.note).toEqual({ text: t('intent.defuse'), tone: 'info' });
    // Anywhere on the tile is the device; the next tile is not.
    expect(click(sim, [eod], 12.05, 5.95).intents.map((i) => i.kind)).toEqual(['defuse']);
    expect(click(sim, [eod], 13.05, 5.5).intents.map((i) => i.kind)).toEqual(['order']);
    expect(cursor(sim, [eod, rifle], 12.5, 5.5)).toBe('defuse-soft');
  });

  it('what the cursor promised happens: the team walks to the device and clears it with no blast', () => {
    const { sim, eod, d } = world(true);
    sim.revealDevice(d, 0);
    for (const i of click(sim, [eod], 12.5, 5.5).intents) applyIntent(sim, i, sim);
    const seen: SimEvent['kind'][] = [];
    for (let k = 0; k < 600 && sim.deviceAlive(d); k++) for (const e of sim.tick()) seen.push(e.kind);
    expect(sim.deviceAlive(d)).toBe(false);
    expect(seen).toContain('deviceDefused');
    expect(seen).not.toContain('deviceDetonated');
  });

  it('no defuse team selected: the ordinary click, no note', () => {
    const { sim, rifle, d } = world(true);
    sim.revealDevice(d, 0);
    const res = click(sim, [rifle], 12.5, 5.5);
    expect(res.intents.map((i) => i.kind)).toEqual(['order']);
    expect(res.note).toBeUndefined();
  });

  it('a Shift-click appends a leg, never a defuse', () => {
    const { sim, eod, d } = world(true);
    sim.revealDevice(d, 0);
    expect(click(sim, [eod], 12.5, 5.5, true).intents.map((i) => i.kind)).toEqual(['order']);
  });
});

describe('a suspected device: no defuse, find it first (GH-7 S5)', () => {
  /** A world that answers "suspected" on tile (12, 5) -- the sim reaches level 1 only through its eyes over time. */
  const suspected = (canDefuse: (id: number) => boolean): IntentWorld => ({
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
    knownDeviceAt: (x, y) => (Math.floor(x) === 12 && Math.floor(y) === 5 ? { device: 0, identified: false } : null),
    canDefuse,
  });
  const ctx = { ids: [1, 2], x: 12.5, y: 5.5, append: false, armed: null, confirm: false };

  it('with a defuse team: the ordinary move goes (the team searches as it closes) and the refusal line says why', () => {
    const res = resolvePointer(suspected((i) => i === 1), ctx);
    expect(res.intents).toEqual([{ kind: 'order', verb: 'attackMove', ids: [1, 2], x: 12.5, y: 5.5, append: false }]);
    expect(res.note).toEqual({ text: t('intent.defuse.refused'), tone: 'mute' });
  });

  it('with no defuse team: no line, the click is the click', () => {
    const res = resolvePointer(suspected(() => false), ctx);
    expect(res.intents.map((i) => i.kind)).toEqual(['order']);
    expect(res.note).toBeUndefined();
  });
});

describe('the defuse cursor is the charge art (the lead: reuse, not draw)', () => {
  it('aliases charge, runs its cycle, and outranks a plain order', () => {
    expect(CURSOR_ALIAS.defuse).toBe('charge');
    expect(ANIMATED_CURSORS.defuse).toEqual(ANIMATED_CURSORS.charge);
    expect(
      winningVerb({ intents: [{ kind: 'defuse', ids: [1], device: 0 }], roe: 'free', marker: true }, { hostile: false, blocked: false })
    ).toBe('defuse');
  });
});
