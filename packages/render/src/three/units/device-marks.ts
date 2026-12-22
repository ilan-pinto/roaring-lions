/**
 * GH-7 S5: how an explosive device reads on the map (the EOD design, GH-2791 §10). Pure: no `three` import.
 *
 * What the side knows decides what is drawn, never where the device is (`Sim.deviceContactLevel`):
 *  - not suspected (level 0): nothing at all -- a mark would be the device's position, x-ray;
 *  - suspected (1): the HUD's own suspicion mark, the hollow diamond every suspected contact wears (`contact-marks.ts`);
 *  - identified (2): a filled diamond, and the ring the trigger reaches, at the trigger radius `data/devices.json` gives the
 *    sim (`trigger_radius_tiles`), so the drawn ring and the sim's trigger are one number.
 *
 * The blast is the device type's munition class (`munition`, `demolition` for the roadside charge): its ring is drawn at the
 * type's own `splash_tiles`, the radius the sim deals the splash over (explosion-physics rule 1). Nothing here is authored art:
 * the marks are triangles in the existing overlay batch, and the blast is the class's existing emitter.
 */
import catalogue from '../../../../../data/devices.json';
import type { Munition, MunitionClassId } from '../munitions';
import { MUNITIONS } from '../munitions';
import type { ContactTri } from './contact-marks';

interface DeviceRow {
  readonly trigger_radius_tiles: number;
  readonly splash_tiles: number;
  readonly munition: string;
}

const TYPES = (catalogue as unknown as { types: Readonly<Record<string, DeviceRow>> }).types;

/** What one device's mark says. `ringTiles` is the trigger radius in tiles, drawn only once identified. */
export type DeviceMark = { readonly shape: 'suspected' } | { readonly shape: 'identified'; readonly ringTiles: number };

/** The mark for a device of `typeId` the viewer's side holds at contact `level` (0, 1 or 2). */
export function deviceMarkOf(typeId: string, level: number): DeviceMark | null {
  if (level <= 0) return null;
  if (level === 1) return { shape: 'suspected' };
  const row = TYPES[typeId];
  return { shape: 'identified', ringTiles: row === undefined ? 0 : row.trigger_radius_tiles };
}

/** The munition a device of `typeId` goes off as: its class, sized by its own splash. Null for a type the catalogue lacks or a
 *  class the munitions table lacks (validate:data refuses both, `validate_devices.mjs` T2), so a blast never throws. */
export function deviceMunition(typeId: string): Munition | null {
  const row = TYPES[typeId];
  if (row === undefined || !(row.munition in MUNITIONS.classes)) return null;
  return { cls: row.munition as MunitionClassId, splash: row.splash_tiles };
}

type Pt = readonly [number, number];

/** How far above the device its diamond is drawn, overlay px: not at all. The mark lies on the road where the device is, so a
 *  click on it is a click on the device's own tile, which is how the game picks one (`knownDeviceAt`, app). A unit's contact
 *  mark floats over a body (`CONTACT_MARK.liftPx`); a device has none. */
export const DEVICE_MARK_LIFT_PX = 0;

/** The identified mark: a filled diamond of half-diagonal `h` overlay px, centred on the anchor (two triangles). */
export function identifiedDeviceTriangles(h: number): ContactTri[] {
  const n: Pt = [0, -h];
  const e: Pt = [h, 0];
  const s: Pt = [0, h];
  const w: Pt = [-h, 0];
  return [
    [n, e, s],
    [n, s, w],
  ];
}
