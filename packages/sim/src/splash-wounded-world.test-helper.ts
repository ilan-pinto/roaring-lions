// GH-2973: the golden world where a round's splash lands on men who can be wounded. No other replay in `determinism.test.ts`
// reaches it: the main golden world registers no wound type, `WOUNDED_WORLD_PIN`'s shooters have no splash, the formation world
// splashes through `debugSplash` only, and the civilian-fire world fires rifles. GH-2935 (a device) and GH-2946 (a direct hit, a
// kamikaze and a submunition burst) change which entities such a splash reaches; this world is the pin that sees them.
//
// Test-only types, every number written here (the sim imports nothing). Side 0: two four-man squads whose every fallen man lies
// down wounded (wound chance 1, a long bleed), so each round that drops a man leaves a body at the squad's feet, and a fifth man
// already lying wounded beside the second squad before any round lands. Side 1, each seeing far enough to need no help: an RPG
// team (180 damage, a 1.8-tile splash), a cluster gun (twelve bomblets a round) and a loitering munition.
import { fx } from './fixed';
import { Sim, type SimEvent, type UnitTypeJson } from './sim';

// The first seed from 0x2973 whose run reaches all three kinds of round (scanned 22 Dec). If a sim change leaves one kind
// unreached, re-scan: run seeds upward from 0x2973 and take the first whose `sameTickSplash` names all three weapons.
export const SPLASH_WOUNDED_SEED = 0x2976;
export const SPLASH_WOUNDED_TICKS = 1200;

const SQUAD: UnitTypeJson = {
  id: 'sw_squad',
  role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 }, figures: 4, wounds: { wound_chance: 1, bleed_s: 120, type: 'sw_wounded' } },
  mobility: { speed_tiles_s: 0.9 },
  sensors: { optics: 1, sight_tiles: 8, signature: 0.6 },
  weapons: [],
};
const WOUNDED: UnitTypeJson = {
  id: 'sw_wounded',
  role: 'wounded',
  hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, can_embark: true },
  mobility: { speed_tiles_s: 0.12 },
  sensors: { optics: 0.5, sight_tiles: 0, signature: 0.3 },
};
const RPG: UnitTypeJson = {
  id: 'sw_rpg',
  role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.5 },
  sensors: { optics: 1, sight_tiles: 24, signature: 0.6 },
  weapons: [{ id: 'sw_rocket', type: 'rpg', range_tiles: 18, effective_range_tiles: 14, accuracy: 1, penetration: 30, damage: 180, splash_tiles: 1.8, suppression: 10, rof_per_min: 4 }],
};
const CLUSTER: UnitTypeJson = {
  id: 'sw_cluster',
  role: 'at_team',
  hull: { hp: 30000, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.6 },
  sensors: { optics: 1, sight_tiles: 30, signature: 0.5 },
  weapons: [
    {
      id: 'sw_dpicm', type: 'mortar', range_tiles: 24, effective_range_tiles: 24, accuracy: 1, penetration: 20, damage: 120,
      splash_tiles: 1.2, suppression: 160, rof_per_min: 2, min_range_tiles: 6, collateral_risk: 0.95,
      submunitions: { count: 12, scatter_tiles: 2.5, damage: 90, splash_tiles: 0.8, suppression: 60 },
    },
  ],
};
const DRONE: UnitTypeJson = {
  id: 'sw_drone',
  role: 'drone',
  hull: { hp: 70, armor: { front: 0, side: 0, rear: 0 } },
  mobility: { speed_tiles_s: 3.1, domain: 'air' },
  sensors: { optics: 1.3, sight_tiles: 13, signature: 0.25 },
  abilities: ['kamikaze'],
  weapons: [
    {
      id: 'sw_warhead', type: 'heat', range_tiles: 1.2, effective_range_tiles: 1.2, accuracy: 0.9, penetration: 380, damage: 520,
      splash_tiles: 1.3, suppression: 70, rof_per_min: 60, can_target: ['ground', 'structure'], collateral_risk: 0.4,
    },
  ],
};

export interface SplashWoundedRun {
  readonly hash: number;
  /** Men who went down wounded, by the id of what dropped them (-1 for none). */
  readonly downBy: Record<string, number>;
  /** Bodies destroyed on the very tick they went down by the splash of the SAME shooter that dropped them, by weapon: the path GH-2946 changes. */
  readonly sameTickSplash: Record<string, number>;
  /** Bodies destroyed by a splash on a LATER tick than the one they went down on. */
  readonly laterSplash: number;
  /** Bodies destroyed by a splash on the tick they went down, but by ANOTHER shooter's round (kept apart from `sameTickSplash`). */
  readonly otherShooterSplash: number;
  /** The tick of the last man down, by the id of what dropped him: how much room the run leaves past each kind of round. */
  readonly lastDown: Record<string, number>;
  /** How the body placed before any round ended: `alive`, or its cause and weapon. */
  readonly earlierBody: string;
}

/** Ids, in spawn order: 0 and 1 the squads, 2 the body already down, 3 the RPG team, 4 the cluster gun, 5 the drone. */
export const SW_IDS = { squadA: 0, squadB: 1, earlier: 2, rpg: 3, cluster: 4, drone: 5 } as const;

/** Runs the world for `SPLASH_WOUNDED_TICKS` and reads back its hash and what the splashes did. */
export function splashWoundedWorld(seed = SPLASH_WOUNDED_SEED): SplashWoundedRun {
  const sim = new Sim({ seed, width: 40, height: 16, capacity: 96 });
  const sq = sim.addUnitType(SQUAD);
  const wounded = sim.addUnitType(WOUNDED);
  const rpg = sim.addUnitType(RPG);
  const cluster = sim.addUnitType(CLUSTER);
  const drone = sim.addUnitType(DRONE);
  sim.spawn(sq, 0, fx.from(24.5), fx.from(5.5));
  sim.spawn(sq, 0, fx.from(24.5), fx.from(10.5));
  sim.spawn(wounded, 0, fx.from(24.5), fx.from(10.5));
  sim.spawn(rpg, 1, fx.from(34.5), fx.from(5.5));
  sim.spawn(cluster, 1, fx.from(4.5), fx.from(10.5));
  sim.spawn(drone, 1, fx.from(36.5), fx.from(12.5));
  const born = new Map<number, { tick: number; by: number }>();
  const downBy: Record<string, number> = {};
  const sameTickSplash: Record<string, number> = {};
  let laterSplash = 0;
  let otherShooterSplash = 0;
  const lastDown: Record<string, number> = {};
  let earlierBody = 'alive';
  const events: SimEvent[] = [];
  for (let t = 0; t < SPLASH_WOUNDED_TICKS; t++) {
    events.length = 0;
    for (const e of sim.tick()) events.push(e);
    for (const e of events) {
      if (e.kind !== 'woundedDown') continue;
      born.set(e.entity, { tick: e.tick, by: e.by });
      downBy[String(e.by)] = (downBy[String(e.by)] ?? 0) + 1;
      lastDown[String(e.by)] = e.tick;
    }
    for (const e of events) {
      if (e.kind !== 'destroyed') continue;
      if (e.entity === SW_IDS.earlier) earlierBody = `${e.cause ?? 'none'} ${e.weaponId ?? ''}`.trim();
      const b = born.get(e.entity);
      if (b === undefined || e.cause !== 'splash') continue;
      if (b.tick === e.tick && b.by === e.by) sameTickSplash[e.weaponId ?? ''] = (sameTickSplash[e.weaponId ?? ''] ?? 0) + 1;
      else if (b.tick < e.tick) laterSplash++;
      else otherShooterSplash++;
    }
  }
  return { hash: sim.hash(), downBy, sameTickSplash, laterSplash, otherShooterSplash, lastDown, earlierBody };
}
