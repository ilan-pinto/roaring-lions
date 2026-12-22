// The hero-moment "before" subjects (docs/art/hero-moments.md, "Capture requests" C1, C3, C4) and the options that
// photograph them. The oracles are literals and the shipped JSON read straight off disk, never this file's imports.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applyTerrain, parseMap, units, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { fx } from '../../../packages/sim/src/fixed';
import { Sim, type UnitTypeJson } from '../../../packages/sim/src/sim';
import { sandboxAnchors } from '../../../packages/app/src/sandbox-anchors';
import { sandboxSpawns } from '../../../packages/app/src/sandbox-spawn';
import {
  BLAST_SUBJECTS,
  HERO_SUBJECTS,
  LAVI_LADDER_MS,
  SAMPLE_MS,
  TRIGGER_TICK_CAP,
  parseCrop,
  parsePinFlag,
  pinsGroup,
  selectSubjects,
  toggleRungFor,
  volleyShooterTiles,
  warmTypesFor,
  type BlastSubject,
} from './blast-captures';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
interface UnitJson {
  sensors: { sight_tiles: number };
  weapons: { id: string; range_tiles: number; min_range_tiles?: number }[];
}
const json = (rel: string): { rows: string[]; terrain?: string } => JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
const unitJson = (id: string): UnitJson => {
  for (const dir of ['kdf', 'enemy']) {
    const f = path.join(ROOT, 'data/units', dir, `${id}.json`);
    if (fs.existsSync(f)) return JSON.parse(fs.readFileSync(f, 'utf8'));
  }
  throw new Error(`no unit ${id}`);
};

describe('the default run is today', () => {
  it('selects exactly BLAST_SUBJECTS, in order, with no hero subject in it', () => {
    expect(selectSubjects('')).toEqual([...BLAST_SUBJECTS]);
    for (const s of BLAST_SUBJECTS) expect(s.hero, s.id).toBeUndefined();
  });

  it('a pre-existing --only still selects only what it names', () => {
    expect(selectSubjects('mbt_lavi,mortar_team').map((s) => s.id)).toEqual(['mbt_lavi', 'mortar_team']);
  });

  it('no hero id collides with a pre-existing one', () => {
    const old = new Set(BLAST_SUBJECTS.map((s) => s.id));
    for (const s of HERO_SUBJECTS) expect(old.has(s.id), s.id).toBe(false);
  });
});

describe('the hero set', () => {
  it('--only=hero is the twelve, and an unknown name is refused', () => {
    expect(selectSubjects('hero').map((s) => s.id)).toEqual([
      'c4_155_limestone_z1',
      'c4_155_limestone_z2.5',
      'c4_155_basalt_z1',
      'c4_155_basalt_z2.5',
      'c4_155_harra_z1',
      'c4_155_harra_z2.5',
      'c3_brewup_rear',
      'c3_brewup_front',
      'c1_ragdoll_155_z1',
      'c1_ragdoll_rpg_z1',
      'c1_ragdoll_155_z2.5',
      'c1_ragdoll_rpg_z2.5',
    ]);
    expect(() => selectSubjects('hero,nope')).toThrow(/--only=nope/);
  });

  it('carries the brief\'s rungs, as literals', () => {
    const ladder = (hero: string) => [...new Set(HERO_SUBJECTS.filter((s) => s.hero === hero).map((s) => JSON.stringify(s.ladderMs)))];
    expect(ladder('C4')).toEqual([JSON.stringify([100, 260, 520, 1000, 3000, 8000])]);
    expect(ladder('C3')).toEqual([JSON.stringify([0, 500, 1500, 4000, 10000])]);
    expect(ladder('C1')).toEqual([JSON.stringify([0, 250, 1000, 5000])]);
  });

  it('C4 and C1 are at zoom 1 and 2.5; C4 is on a limestone, a basalt and the harra map', () => {
    for (const hero of ['C4', 'C1']) {
      expect([...new Set(HERO_SUBJECTS.filter((s) => s.hero === hero).map((s) => s.ladderZoom))].sort()).toEqual([1, 2.5]);
    }
    expect([...new Set(HERO_SUBJECTS.filter((s) => s.hero === 'C4').map((s) => s.map))]).toEqual(['tel_marum', 'jebel_matar', 'rujm_sawda']);
    // The basalt pick is the theme that draws basalt boulders (levant-terrain: wetland), not a name.
    expect(json('data/maps/jebel_matar.json').terrain).toBe('wetland');
    expect(json('data/maps/tel_marum.json').terrain).toBe('highland');
  });

  it('only pictures: no hero subject votes on a layer, and each has a page and a clear patch of its own', () => {
    for (const s of HERO_SUBJECTS) {
      expect(s.toggles, s.id).toBe(false);
      expect(s.isolate, s.id).toBe(true);
      expect(s.clearTiles ?? 0, s.id).toBeGreaterThanOrEqual(10);
    }
  });

  it('every 155 tube stands outside the howitzer minimum and inside its own sight (read off the unit JSON)', () => {
    const spg = unitJson('spg_long_range');
    const gun = spg.weapons.find((w) => w.id === 'howitzer_155');
    expect(gun?.min_range_tiles).toBe(6);
    const tubes = HERO_SUBJECTS.filter((x) => x.typeId === 'spg_long_range' || x.shooterId === 'spg_long_range');
    expect(tubes.length).toBe(8);
    for (const s of tubes) {
      expect(s.standoffTiles ?? 0, s.id).toBeGreaterThan(gun?.min_range_tiles ?? Infinity);
      expect(s.standoffTiles ?? 0, s.id).toBeLessThanOrEqual(spg.sensors.sight_tiles);
    }
  });

  it("the RPG is inside its weapon's range and C3's two subjects stand on the arcs they claim", () => {
    const rpg = unitJson('rpg_team').weapons[0];
    const shot = HERO_SUBJECTS.filter((s) => s.shooterId === 'rpg_team');
    expect(shot.length).toBe(2);
    for (const s of shot) expect(s.standoffTiles ?? 0, s.id).toBeLessThanOrEqual(rpg.range_tiles);
    const c3 = HERO_SUBJECTS.filter((s) => s.hero === 'C3');
    expect(c3.map((s) => [s.wantArc, s.shooterFrom, s.until, s.standoffTiles])).toEqual([
      ['rear', 'west', 'destroyed', 3],
      ['front', 'east', 'destroyed', 3],
    ]);
  });

  it('every tube, shooter and target tile is ground a body can stand on, on its own map', () => {
    for (const s of HERO_SUBJECTS) {
      const rows = json(`data/maps/${s.map ?? 'beit_sahwan_outskirts'}.json`).rows;
      const sign = s.shooterFrom === 'east' ? 1 : -1;
      const tiles: [number, number][] = [
        [s.x, s.y],
        [s.x + sign * (s.standoffTiles ?? 6), s.y],
        ...(s.mode === 'volley' ? volleyShooterTiles(s) : []),
      ];
      for (const [x, y] of tiles) {
        const ch = rows[Math.floor(y)][Math.floor(x)];
        expect('#^b'.includes(ch), `${s.id} at [${x}, ${y}] is "${ch}"`).toBe(false);
      }
    }
  });
});

describe('C1: a body goes down (the rifle section dies, so a ragdoll is offered)', () => {
  it('both C1 subjects target the disarmed rifle section and photograph the round that KILLS it', () => {
    const c1 = HERO_SUBJECTS.filter((s) => s.hero === 'C1');
    expect(c1.map((s) => [s.id, s.typeId, s.shooterId, s.shooters ?? 1, s.standoffTiles, s.mode, s.until])).toEqual([
      ['c1_ragdoll_155_z1', 'inf_squad', 'spg_long_range', 1, 6.5, 'volley', 'killed'],
      ['c1_ragdoll_rpg_z1', 'inf_squad', 'rpg_team', 3, 2, 'volley', 'killed'],
      ['c1_ragdoll_155_z2.5', 'inf_squad', 'spg_long_range', 1, 6.5, 'volley', 'killed'],
      ['c1_ragdoll_rpg_z2.5', 'inf_squad', 'rpg_team', 3, 2, 'volley', 'killed'],
    ]);
    // Literals, not re-derived: three launchers a tile apart, centred on the target's row, 2 tiles west.
    expect(volleyShooterTiles(c1[1])).toEqual([[20, 29], [20, 30], [20, 31]]);
    expect(volleyShooterTiles(c1[0])).toEqual([[15.5, 30]]);
  });

  /** The capture's staging, headless: the disarmed spotter, the shooter(s) at `volleyShooterTiles`, then the target
   *  spawned on side 1 and disarmed (`triggerVolley`), and ticks until its own `destroyed`. */
  function killTick(s: BlastSubject, seed: number): number {
    const map = parseMap(maps[s.map as keyof typeof maps] as MapJson);
    const sim = new Sim({ seed, width: map.width, height: map.height, capacity: 64 });
    applyTerrain(map, sim);
    const idx = new Map<string, number>();
    for (const u of Object.values(units) as UnitTypeJson[]) idx.set(u.id, sim.addUnitType(u));
    const type = (id: string | undefined): number => {
      const i = idx.get(String(id));
      if (i === undefined) throw new Error(`no unit ${String(id)}`);
      return i;
    };
    if (s.spotter !== undefined) {
      const eye = sim.spawn(type(s.spotter.typeId), 0, fx.from(s.x + s.spotter.at[0]), fx.from(s.y + s.spotter.at[1]));
      sim.debugDisableFirepower(eye);
    }
    for (const [x, y] of volleyShooterTiles(s)) sim.spawn(type(s.shooterId), 0, fx.from(x), fx.from(y));
    const target = sim.spawn(type(s.typeId), 1, fx.from(s.x), fx.from(s.y));
    sim.debugDisableFirepower(target);
    for (let k = 1; k <= TRIGGER_TICK_CAP; k++) {
      const events = sim.tick() as { kind: string; entity?: number }[];
      if (events.some((e) => e.kind === 'destroyed' && e.entity === target)) return k;
    }
    return -1;
  }

  // One geometry per weapon (the z1 and z2.5 subjects differ in zoom alone), twelve seeds each.
  for (const id of ['c1_ragdoll_155_z1', 'c1_ragdoll_rpg_z1']) {
    it(`${id}: the section is destroyed inside the trigger's ${TRIGGER_TICK_CAP}-tick cap on every one of 12 seeds`, () => {
      const s = HERO_SUBJECTS.find((x) => x.id === id);
      if (s === undefined) throw new Error(id);
      const ticks = Array.from({ length: 12 }, (_, i) => killTick(s, i + 1));
      expect(ticks.filter((t) => t < 0), `kill ticks by seed: ${ticks.join(' ')}`).toEqual([]);
    }, 60_000);
  }
});

describe("on the real sandbox, only the subject's own shooters fire until its target is destroyed", () => {
  const PIN = 400; // `HERO_PIN_TICK`, and the app's `SIM_SEED`: the world a capture is staged in.
  const SEED = 20260727;

  /** The capture's staging over the sandbox's own force (`spawnSubjects`, then `triggerVolley` or `triggerKill`). */
  function stage(s: BlastSubject): { killed: number; own: number; strangers: string[] } {
    const map = parseMap(maps[s.map as keyof typeof maps] as MapJson);
    const sim = new Sim({ seed: SEED, width: map.width, height: map.height, capacity: 512 });
    applyTerrain(map, sim);
    const idx = new Map<string, number>();
    for (const u of Object.values(units) as UnitTypeJson[]) idx.set(u.id, sim.addUnitType(u));
    sandboxSpawns(sim, idx, sandboxAnchors(map), { tunnel: false, sur: false, civ: false, works: false });
    for (let k = 0; k < PIN; k++) sim.tick();
    const st = sim.state;
    const sandboxBodies = sim.entityCount;
    for (let e = 0; e < sandboxBodies; e++) {
      const far = Math.hypot(st.posX[e] / 65536 - s.x, st.posY[e] / 65536 - s.y) > (s.clearTiles ?? 0);
      if (st.alive[e] === 1 && (st.side[e] === 1 || !far)) sim.removeFromPlay(e);
    }
    const put = (id: string | undefined, side: 0 | 1, x: number, y: number): number => {
      const i = idx.get(String(id));
      if (i === undefined) throw new Error(`no unit ${String(id)}`);
      return sim.spawn(i, side, fx.from(x), fx.from(y));
    };
    if (s.spotter !== undefined) sim.debugDisableFirepower(put(s.spotter.typeId, 0, s.x + s.spotter.at[0], s.y + s.spotter.at[1]));
    const guns = s.mode === 'volley'
      ? volleyShooterTiles(s).map(([x, y]) => put(s.shooterId, 0, x, y))
      : [put(s.typeId, 0, s.x - (s.standoffTiles ?? 6), s.y)];
    const target = put(s.mode === 'volley' ? s.typeId : s.baitId, 1, s.x, s.y);
    sim.debugDisableFirepower(target);
    let own = 0;
    const strangers: string[] = [];
    for (let k = 1; k <= TRIGGER_TICK_CAP; k++) {
      const events = sim.tick() as { kind: string; entity?: number; shooter?: number; weaponId?: string }[];
      for (const e of events) {
        if (e.kind !== 'fire' || e.shooter === undefined) continue;
        if (guns.includes(e.shooter)) own++;
        else strangers.push(`${String(e.weaponId)} at tick ${k}`);
      }
      if (events.some((e) => e.kind === 'destroyed' && e.entity === target)) return { killed: k, own, strangers };
    }
    return { killed: -1, own, strangers };
  }

  // One zoom of each geometry: a z1 and a z2.5 subject differ in the camera alone.
  const geometries = HERO_SUBJECTS.filter((s) => !s.id.endsWith('_z2.5'));
  it('covers the seven geometries', () => {
    expect(geometries.length).toBe(7);
  });
  it.each(geometries.map((s) => [s.id, s] as const))('%s', (_id, s) => {
    const r = stage(s);
    expect(r.strangers).toEqual([]);
    expect(r.own).toBeGreaterThan(0);
    expect(r.killed).toBeGreaterThan(0);
  }, 60_000);
});

describe('--pin (GH-1785): opt-in, and a default run is untouched without it', () => {
  it('without --pin no group of today\'s subjects is pinned or warmed, one subject or all of them', () => {
    expect(pinsGroup(BLAST_SUBJECTS, false)).toBe(false);
    expect(warmTypesFor(BLAST_SUBJECTS, false)).toEqual([]);
    for (const s of BLAST_SUBJECTS) {
      expect(pinsGroup([s], false), s.id).toBe(false);
      expect(warmTypesFor([s], false), s.id).toEqual([]);
    }
  });

  it('with --pin the mbt_lavi group is pinned and warms its own type (literals)', () => {
    const lavi = selectSubjects('mbt_lavi');
    expect(pinsGroup(lavi, true)).toBe(true);
    expect(warmTypesFor(lavi, true)).toEqual(['mbt_lavi']);
  });

  it('--pin takes no value: bare is on, absent is off, and any --pin=<value> is refused rather than run unpinned', () => {
    expect(parsePinFlag(['--label=before', '--pin'])).toBe(true);
    expect(parsePinFlag(['--label=before'])).toBe(false);
    for (const v of ['1', 'true', 'false', '']) expect(() => parsePinFlag([`--pin=${v}`]), v).toThrow(/takes no value/);
  });

  it('a hero group is pinned either way, and warms the same types with or without --pin', () => {
    for (const s of HERO_SUBJECTS) {
      expect(pinsGroup([s], false), s.id).toBe(true);
      expect(warmTypesFor([s], true), s.id).toEqual(warmTypesFor([s], false));
    }
    const rpg = HERO_SUBJECTS.find((s) => s.id === 'c1_ragdoll_rpg_z1');
    expect(rpg && warmTypesFor([rpg], false)).toEqual(['inf_squad', 'rpg_team', 'recon_zikit']);
  });
});

describe("GH-1785: mbt_lavi's bloom is read at 100 ms, where its core exists; nothing else moved", () => {
  const lavi = BLAST_SUBJECTS.find((s) => s.id === 'mbt_lavi');
  const ladder = lavi?.ladderMs ?? SAMPLE_MS;
  it('the bloom rung is 100 ms, and the floor-carrying layers keep their rungs (literals)', () => {
    expect(toggleRungFor('bloom', ladder, lavi)).toBe(100);
    expect(toggleRungFor('blast-light', ladder, lavi)).toBe(200);
    expect(toggleRungFor('flipbook', ladder, lavi)).toBe(600);
    expect(toggleRungFor('decals', ladder, lavi)).toBe(2000);
  });
  it("its ladder is today's 51 rungs plus 100 ms, and no other subject's ladder changed", () => {
    expect(LAVI_LADDER_MS.length).toBe(52);
    expect(LAVI_LADDER_MS.filter((m) => !SAMPLE_MS.includes(m))).toEqual([100]);
    expect(LAVI_LADDER_MS.slice(0, 4)).toEqual([0, 100, 200, 400]);
    expect(BLAST_SUBJECTS.filter((s) => s.ladderMs === LAVI_LADDER_MS).map((s) => s.id)).toEqual(['mbt_lavi']);
  });
});

describe('--crop', () => {
  const vp = { width: 1440, height: 900 };
  it('absent is the 600x400 close crop; full is the viewport; WxH is itself', () => {
    expect(parseCrop('', vp)).toEqual({ width: 600, height: 400 });
    expect(parseCrop('full', vp)).toEqual({ width: 1440, height: 900 });
    expect(parseCrop('800x500', vp)).toEqual({ width: 800, height: 500 });
  });
  it('refuses a crop larger than the viewport or a malformed one', () => {
    expect(() => parseCrop('1600x900', vp)).toThrow(/larger than/);
    expect(() => parseCrop('wide', vp)).toThrow(/--crop=wide/);
  });
});
