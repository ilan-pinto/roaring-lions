import { fx } from './fixed';
import { Sim, type UnitTypeJson } from './sim';

// GH-298 (officers, build plan GH-2796 S3): the officer world. `determinism.test.ts` replays it for
// `OFFICER_WORLD_PIN`, the one replay that sees the officer block of hash(): no other world fields an officer, so
// `officerLive` is off in all of them. The file name is not matched by vitest's `*.test.ts` glob on purpose, as
// `civ-fire-world.test-helper.ts`: it holds no spec.
//
// The shape, a 40 x 24 field with one shack: three officers of side 0, each with something to command.
// - Maya (Presence: foot within 5 recover x1.5, rout x1.5) behind two KDF rifle squads, six tiles from three enemy
//   rifle cells: a firefight from the first ticks, so suppression decays at the covered rate.
// - Ronen (crew drill x1.5 and fire distribution for vehicles within 6) beside an unarmed tank.
// - Dalia (work site 10/7 and build 4/3 for foot within 4; prove-the-route x2 on ambushers within 3) beside a sapper
//   who levels the shack (5 s alone, 70 ticks under her), with an enemy cell lying in ambush 2.8 tiles from her
//   (a one-tile trigger radius, so it never springs on her).

export const OFFICER_WORLD_SEED = 0x2980;
export const OFFICER_WORLD_TICKS = 600;
/** The shack's tile. */
export const OFFICER_WORLD_SHACK: readonly [number, number] = [12, 4];

const RIFLES = {
  id: 'rifles',
  type: 'small_arms',
  range_tiles: 7,
  effective_range_tiles: 5.5,
  accuracy: 0.6,
  penetration: 8,
  damage: 25,
  suppression: 40,
  rof_per_min: 300,
};

const SQUAD: UnitTypeJson = {
  id: 'ow_squad',
  role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1.6 },
  sensors: { optics: 1, sight_tiles: 10, signature: 0.6 },
  weapons: [RIFLES],
};
const CELL: UnitTypeJson = { ...SQUAD, id: 'ow_cell', mobility: { speed_tiles_s: 1 } };
const TANK: UnitTypeJson = {
  id: 'ow_tank',
  role: 'mbt',
  hull: { hp: 3000, armor: { front: 700, side: 300, rear: 150 } },
  mobility: { speed_tiles_s: 1.1 },
  sensors: { optics: 1, sight_tiles: 12, signature: 1 },
  weapons: [],
};
const SAPPER: UnitTypeJson = { ...SQUAD, id: 'ow_sapper', role: 'engineer', abilities: ['demolish'], weapons: [] };
const MAYA: UnitTypeJson = {
  ...SQUAD,
  id: 'ow_maya',
  officer: { branch: 'infantry' },
  aura: { area: [{ radius: 5, affects: 'foot', supp_recovery_mult: 1.5, rout_delay_mult: 1.5 }] },
};
const RONEN: UnitTypeJson = {
  ...TANK,
  id: 'ow_ronen',
  officer: { branch: 'armour' },
  aura: { area: [{ radius: 6, affects: 'vehicle', supp_recovery_mult: 1.5, fire_distribution: true }] },
};
const DALIA: UnitTypeJson = {
  ...SQUAD,
  id: 'ow_dalia',
  role: 'engineer',
  weapons: [],
  officer: { branch: 'engineer' },
  aura: {
    area: [{ radius: 4, affects: 'foot', work_rate_mult: [10, 7], build_rate_mult: [4, 3] }],
    hostile_area: [{ radius: 3, stance: 'ambush', signature_mult: 2 }],
  },
};

export interface OfficerWorld {
  readonly sim: Sim;
  readonly maya: number;
  readonly squads: readonly number[];
  readonly ronen: number;
  readonly tank: number;
  readonly dalia: number;
  readonly sapper: number;
  readonly ambusher: number;
}

export function officerWorld(): OfficerWorld {
  const sim = new Sim({ seed: OFFICER_WORLD_SEED, width: 40, height: 24, capacity: 32 });
  const t = {
    squad: sim.addUnitType(SQUAD),
    cell: sim.addUnitType(CELL),
    tank: sim.addUnitType(TANK),
    sapper: sim.addUnitType(SAPPER),
    maya: sim.addUnitType(MAYA),
    ronen: sim.addUnitType(RONEN),
    dalia: sim.addUnitType(DALIA),
  };
  const shack = sim.addStructureType({ id: 'ow_shack', hp_per_tile: 100 });
  sim.addStructure(shack, [OFFICER_WORLD_SHACK[1] * 40 + OFFICER_WORLD_SHACK[0]]);
  const at = (n: number) => fx.from(n);
  const maya = sim.spawn(t.maya, 0, at(8.5), at(12.5));
  const squads = [sim.spawn(t.squad, 0, at(10.5), at(11.5)), sim.spawn(t.squad, 0, at(10.5), at(13.5))];
  for (const y of [11.5, 12.5, 13.5]) sim.spawn(t.cell, 1, at(16.5), at(y));
  const ronen = sim.spawn(t.ronen, 0, at(6.5), at(19.5));
  const tank = sim.spawn(t.tank, 0, at(9.5), at(19.5));
  const dalia = sim.spawn(t.dalia, 0, at(8.5), at(4.5));
  const sapper = sim.spawn(t.sapper, 0, at(11.5), at(4.5));
  const ambusher = sim.spawn(t.cell, 1, at(10.5), at(6.5));
  sim.setAmbush(ambusher, at(1));
  return { sim, maya, squads, ronen, tank, dalia, sapper, ambusher };
}

export interface OfficerWorldRun {
  readonly hash: number;
  /** The tick the shack fell (70 ticks of work under Dalia, from tick 0), -1 if it stood. */
  readonly shackFellAt: number;
  /** At tick 0, after the first aura pass: what the covered units read. */
  readonly squadDecay0: number;
  readonly squadRout0: number;
  readonly tankDistribute0: number;
  readonly ambusherSig0: number;
  /** The most suppression any covered KDF squad reached, so the covered decay ran on something. */
  readonly squadPeakSupp: number;
}

export function officerWorldRun(): OfficerWorldRun {
  const w = officerWorld();
  const { sim } = w;
  let shackFellAt = -1;
  let squadPeakSupp = 0;
  sim.tick();
  const squadDecay0 = sim.state.auraSuppDecay[w.squads[0]];
  const squadRout0 = sim.state.auraRoutTicks[w.squads[0]];
  const tankDistribute0 = sim.state.auraDistribute[w.tank];
  const ambusherSig0 = sim.state.auraSigMult[w.ambusher];
  for (let t = 1; t < OFFICER_WORLD_TICKS; t++) {
    sim.tick();
    for (const s of w.squads) if (sim.state.suppression[s] > squadPeakSupp) squadPeakSupp = sim.state.suppression[s];
    if (shackFellAt < 0 && sim.structureAt(OFFICER_WORLD_SHACK[0], OFFICER_WORLD_SHACK[1]) < 0) shackFellAt = t;
  }
  return { hash: sim.hash(), shackFellAt, squadDecay0, squadRout0, tankDistribute0, ambusherSig0, squadPeakSupp };
}
