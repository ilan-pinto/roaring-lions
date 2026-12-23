import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import { VERSUS_HELD_UNITS, versusRoster, withoutTend } from './versus-roster';

const DOCTRINES = new URL('../../../../data/doctrines/', import.meta.url);

/** Every id on any shipped versus menu (`data/doctrines/*.json`). */
function menuIds(): Set<string> {
  const out = new Set<string>();
  const files = readdirSync(DOCTRINES).filter((f) => f.endsWith('.json'));
  // Not vacuous: there are doctrines to read.
  expect(files.length).toBeGreaterThan(0);
  for (const f of files) {
    const d = JSON.parse(readFileSync(new URL(f, DOCTRINES), 'utf8')) as { menu?: string[] };
    for (const id of d.menu ?? []) out.add(id);
  }
  return out;
}

describe('VERSUS_HELD_UNITS (GH-698)', () => {
  it('names only real shipped unit ids', () => {
    const shipped = new Set(Object.keys(units));
    expect(VERSUS_HELD_UNITS.size).toBeGreaterThan(0);
    for (const id of VERSUS_HELD_UNITS) expect(shipped.has(id), id).toBe(true);
  });

  it('holds out nothing a versus menu offers', () => {
    const menu = menuIds();
    expect(menu.size).toBeGreaterThan(0);
    for (const id of VERSUS_HELD_UNITS) expect(menu.has(id), id).toBe(false);
  });

  it('versusRoster is the shipped roster, in order, minus the held ids', () => {
    const want = Object.values(units).filter((u) => !VERSUS_HELD_UNITS.has(u.id)).map((u) => u.id);
    expect(versusRoster().map((u) => u.id)).toEqual(want);
    for (const id of VERSUS_HELD_UNITS) expect(versusRoster().some((u) => u.id === id)).toBe(false);
  });
});

// GH-298 (officers S9b). A LITERAL list: the test above recomputes the filter from the held set, so it cannot see an id missing from it.
it('versusRoster() holds none of the four officers, which are single-player', () => {
  const ids = versusRoster().map((u) => u.id as string);
  expect(ids).toContain('inf_squad');
  for (const id of ['officer_infantry', 'officer_fires', 'officer_armour', 'officer_engineer']) {
    expect(Object.keys(units), id).toContain(id);
    expect(ids, id).not.toContain(id);
  }
});

describe('wounds are on in versus (the lead, 23 Oct 2026); rescue is on for the medic team only (3 Nov 2026)', () => {
  it('a room registers the infantry with hull.wounds and both wounded types, and the medic team but neither rescue vehicle', () => {
    const roster = versusRoster();
    const ids = new Set(roster.map((u) => u.id));
    const squad = roster.find((u) => u.id === 'inf_squad');
    expect(squad).toBeDefined();
    expect((squad?.hull as { figures?: number }).figures).toBe(3);
    expect('wounds' in (squad?.hull ?? {})).toBe(true);
    // Every wound a room's types can inflict names a type the room registers:
    // otherwise the sim kills a man who should fall wounded.
    const woundTypes = new Set<string>();
    for (const u of roster) {
      const w = (u.hull as { wounds?: { type: string } }).wounds;
      if (w !== undefined) woundTypes.add(w.type);
    }
    expect([...woundTypes].sort()).toEqual(['civilians', 'wounded_kdf', 'wounded_sarim']); // civilians go down in place
    for (const t of woundTypes) expect(ids.has(t), t).toBe(true);
    expect(ids.has('inf_medic_squad')).toBe(true);
    for (const id of ['veh_ambulance', 'air_medevac_heli']) expect(ids.has(id), id).toBe(false);
  });

  it('a man down takes no population', () => {
    for (const id of ['wounded_kdf', 'wounded_sarim'] as const) {
      expect((units[id].cost as { population?: number }).population, id).toBe(0);
    }
  });
});

// GH-1946 (D11): a versus room registers no tend job, whatever the shipped data says.
describe('withoutTend: the medic design D11 (TEND is closed in versus rooms)', () => {
  const medic = { id: 'm', rescue: { radius_tiles: 8, treat_s: 6, drag_speed_mult: 0.5, carry_speed_mult: 0.75, tend_radius_tiles: 8 } } as never;
  it('strips tend_radius_tiles and nothing else, as a copy; a unit without it is the same object', () => {
    const out = withoutTend(medic) as unknown as { rescue: Record<string, number> };
    expect(out.rescue).toEqual({ radius_tiles: 8, treat_s: 6, drag_speed_mult: 0.5, carry_speed_mult: 0.75 });
    expect(out).not.toBe(medic);
    const plain = { id: 'p' } as never;
    expect(withoutTend(plain)).toBe(plain);
    const noTend = { id: 'q', rescue: { radius_tiles: 8, treat_s: 6, drag_speed_mult: 0.5, carry_speed_mult: 0.75 } } as never;
    expect(withoutTend(noTend)).toBe(noTend);
  });
});
