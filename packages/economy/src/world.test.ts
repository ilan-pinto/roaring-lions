import { describe, expect, it } from 'vitest';
import { missionOpen, parseWorld } from './world';

// GH-1385 F6: `parseWorld`'s authoring-to-runtime mapping was read only through the shipped world.json, whose towns
// have x equal to nothing special and whose regions all carry a blurb.

const region = (over: object = {}) => ({
  id: 'r1',
  name: 'R1',
  faction: 'sarim',
  doctrine: 'static',
  towns: [{ id: 't1', name: 'T1', at: [7, 3], missions: ['m1', 'm2'] }],
  ...over,
});
const world = (regions: object[]) => ({ id: 'w', name: 'W', art: 'campaign/w.svg', regions });

describe('parseWorld', () => {
  it('reads a town position as x then y', () => {
    expect(parseWorld(world([region()])).regions[0]?.towns[0]?.at).toEqual([7, 3]);
  });

  it('carries a blurb when the region has one and no blurb key when it has none', () => {
    const p = parseWorld(world([region({ blurb: 'about r1' }), region({ id: 'r2' })]));
    expect(p.regions[0]?.blurb).toBe('about r1');
    expect(p.regions[1]).not.toHaveProperty('blurb');
  });

  it('maps the authored gate names, and leaves an empty gate off', () => {
    const p = parseWorld(
      world([
        region({
          unlock: { after_mission: 'm0', roe_rating_min: 70 },
          towns: [
            { id: 't1', name: 'T1', at: [1, 1], missions: [], unlock: { roe_rating_min: 80 } },
            { id: 't2', name: 'T2', at: [1, 1], missions: [] },
          ],
        }),
      ])
    );
    expect(p.regions[0]?.unlock).toEqual({ afterMission: 'm0', roeMin: 70 });
    expect(p.regions[0]?.towns[0]?.unlock).toEqual({ roeMin: 80 });
    expect(p.regions[0]?.towns[1]).not.toHaveProperty('unlock');
  });

  it('refuses anything that is not an object with a regions array', () => {
    expect(() => parseWorld(null)).toThrow();
    expect(() => parseWorld({})).toThrow('world: expected an object with a regions array');
    expect(() => parseWorld({ regions: 'x' })).toThrow('world: expected an object with a regions array');
  });
});

// GH-1680 C3 (the steward's review of C2): `missionOpen` moved here from the app, and the Worker's `mission/start` stores the
// scope it decides. Tested directly over a fixture world, not the shipped one, so a change to world.json cannot hide a
// change to the rule (the app's campaign-pay.test.ts reads the shipped world).
describe('missionOpen', () => {
  const w = parseWorld(
    world([
      region({ towns: [{ id: 't1', name: 'T1', at: [0, 0], missions: ['a1', 'a2', 'a3'] }, { id: 't2', name: 'T2', at: [1, 0], missions: ['b1', 'b2'], unlock: { after_mission: 'a1' } }] }),
      region({ id: 'r2', unlock: { after_mission: 'a3' }, towns: [{ id: 't3', name: 'T3', at: [2, 0], missions: ['c1'] }] }),
    ])
  );
  const done = (...ids: string[]) => ({ 'campaign.completed_missions': ids });

  it("opens a town's first mission on a fresh (or absent) ledger, and nothing after it", () => {
    expect(missionOpen(w, 'a1', {})).toBe(true);
    expect(missionOpen(w, 'a1', undefined)).toBe(true);
    expect(missionOpen(w, 'a2', {})).toBe(false);
    expect(missionOpen(w, 'a3', {})).toBe(false);
  });

  it("opens the town's next mission once the one before is done, and keeps a done mission open", () => {
    expect(missionOpen(w, 'a2', done('a1'))).toBe(true);
    expect(missionOpen(w, 'a1', done('a1'))).toBe(true);
    expect(missionOpen(w, 'a3', done('a1'))).toBe(false);
  });

  it("reads a town's own gate: closed until its mission is done", () => {
    expect(missionOpen(w, 'b1', {})).toBe(false);
    expect(missionOpen(w, 'b1', done('a1'))).toBe(true);
  });

  it("closes every mission of a locked region, even its town's opener, until the region's gate is met", () => {
    expect(missionOpen(w, 'c1', done('a1', 'a2'))).toBe(false);
    expect(missionOpen(w, 'c1', done('a1', 'a2', 'a3'))).toBe(true);
  });

  it('is false for an id the world does not name, even one the ledger calls done', () => {
    expect(missionOpen(w, 'tutorial', {})).toBe(false);
    expect(missionOpen(w, 'zz', done('zz'))).toBe(false);
  });
});
