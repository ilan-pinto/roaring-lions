// Mission-declared explosive devices (GH-7, slice S1 of the EOD and IED design, GH-2791).
//
// A device is a hidden hazard a mission places on a tile. It is NOT a unit: a unit-shaped device would need
// a carve-out in every system that walks units (targeting, kamikaze cueing, annihilation, Conduct, alerts,
// formations, wounds). It gets its own struct-of-arrays table, the way a tunnel does, and its own per-device
// random stream (a salted column, `Sim.dvRng`), so a device draw never touches a unit's stream.
//
// This module is the game mechanic only: a trigger radius, a blast and a roll. It names no real-world method.

import { fx, type Fx } from './fixed';

/** A device type as the sim receives it (`data/devices.json` in slice S4; a test until then). `@lions/sim`
 *  imports nothing, so the shape is stated here. Every number is converted to Q16.16 at registration. */
export interface DeviceTypeJson {
  id: string;
  /** A unit of the opposing side whose centroid comes this close sets it off, in tiles. */
  trigger_radius_tiles: number;
  /** The blast radius for the in-place splash, in tiles: also the ring the renderer draws. */
  splash_tiles: number;
  /** Damage to a soft target at the centre (the trigger takes it whole; the splash falls off linearly). */
  damage: number;
  /** Rolled against the triggering hull's lowest armour arc. */
  penetration: number;
  /** Suppression dealt in the splash, and to a hull it bounces off. */
  suppression: number;
  /** How easily eyes find it, 0-1 (read by the contact ladder, slice S2). */
  signature: number;
}

export interface DeviceType {
  readonly id: string;
  /** Trigger radius squared, Q16.16 tile². */
  readonly triggerSq: Fx;
  readonly splash: Fx;
  readonly damage: Fx;
  readonly penetration: Fx;
  readonly suppression: Fx;
  readonly signature: Fx;
}

/** How many devices one world may hold: the table's fixed size (a mission's cap, `MAX_TUNNELS`' size). */
export const MAX_DEVICES = 16;

/** XORed into the world seed before the device streams are seeded. Load-bearing: `seedStreams` seeds slot `i`
 *  from the seed and `i` alone, so without it device stream `k` would replay unit stream `k`. */
export const DEVICE_RNG_SALT = 0x44564347; // 'DVCG'

/** Marker word folded ahead of the device block in `hash()`. */
export const DEVICE_HASH_MARK = 0x44560007; // 'DV' GH-7

export function deviceTypeFromJson(json: DeviceTypeJson): DeviceType {
  const r = json.trigger_radius_tiles;
  if (!(r > 0 && r <= 2)) throw new Error(`device ${json.id}: trigger_radius_tiles must be in (0, 2]`);
  if (!(json.splash_tiles > 0)) throw new Error(`device ${json.id}: splash_tiles must be > 0`);
  if (!(json.damage >= 0) || !(json.penetration >= 0) || !(json.suppression >= 0)) {
    throw new Error(`device ${json.id}: damage, penetration and suppression must be >= 0`);
  }
  if (!(json.signature >= 0 && json.signature <= 1)) throw new Error(`device ${json.id}: signature must be in [0, 1]`);
  const radius = fx.from(r);
  return {
    id: json.id,
    triggerSq: fx.mul(radius, radius),
    splash: fx.from(json.splash_tiles),
    damage: fx.from(json.damage),
    penetration: fx.from(json.penetration),
    suppression: fx.from(json.suppression),
    signature: fx.from(json.signature),
  };
}
