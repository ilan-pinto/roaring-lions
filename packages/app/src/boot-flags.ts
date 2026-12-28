/**
 * What a battlefield boot reads off its URL before anything is built (GH-1381): the side it commands and the sandbox
 * extras it takes. Out of `main.ts`, which no unit test can boot, so the pipeline the boot runs is the one
 * `boot-flags.test.ts` runs -- a side lost between the parse and the flag filter would otherwise let a Sarim Free play
 * open the KDF's field-works dock and dig the KDF's tunnel with every spec still green.
 *
 * Three readers, in this order, each saying what it dropped through `warn` (the boot prints each line with
 * `console.warn`):
 *   1. `sandboxSideOf`: `&side=`, for Free play only (a mission or a room plays the KDF, and says the value was ignored);
 *   2. `sideFlags`: the KDF-only extras off on the Sarim side;
 *   3. `roomFlags`: every extra off in a room, which always plays the KDF side, so step 2 changes nothing there.
 * Then, for a Free play only (no mission, no room), `freePlayDefaults` turns on what Free play has without being asked:
 * field works on the KDF side (the lead's ask of 18 Nov 2026), unless the URL opts out with `&works=0` (`=off`,
 * `=false`; the lead's ruling of 18 Nov: the visual captures pass it, so their frames do not move). Last, so neither
 * filter above warns about a default the URL never asked for, and so a mission or a room cannot take one.
 */
import { roomFlags } from './net/room-flags';
import { freePlayDefaults, readFlags, sandboxCapacityOf, sandboxDoctrineOf, sandboxLayoutOf, sandboxSideOf, sideFlags, type SandboxFlagName, type SandboxLayout, type SandboxSide } from './sandbox-help';

export interface BootFlags {
  side: SandboxSide;
  /** GH-1360 S4: `&layout=`, Free play only (a mission or a room reads `assembly` and says the value was ignored). */
  layout: SandboxLayout;
  /** GH-2064: `&cap=`, the sim's unit capacity. Free play only (a mission or a room reads `SIM_CAPACITY_DEFAULT` and says the value was ignored). */
  capacity: number;
  /** GH-3305: `&doctrine=`, KDF Free play only and only while `DOCTRINES_OPEN`; null everywhere else. */
  doctrine: string | null;
  flags: Record<SandboxFlagName, boolean>;
}

export function bootFlags(
  params: URLSearchParams,
  /** `doctrinesOpen` (GH-3305) is for tests; the app leaves it to `DOCTRINES_OPEN`. */
  boot: { readonly missionId: string | null; readonly inRoom: boolean; readonly doctrinesOpen?: boolean },
  warn: (line: string) => void,
): BootFlags {
  const freePlay = boot.missionId === null && !boot.inRoom;
  const choice = sandboxSideOf(params, freePlay);
  if (choice.warning !== undefined) warn(`[lions] ${choice.warning}`);
  const side = choice.value;
  const layoutChoice = sandboxLayoutOf(params, freePlay);
  if (layoutChoice.warning !== undefined) warn(`[lions] ${layoutChoice.warning}`);
  const capacityChoice = sandboxCapacityOf(params, freePlay);
  if (capacityChoice.warning !== undefined) warn(`[lions] ${capacityChoice.warning}`);
  const doctrineChoice = sandboxDoctrineOf(params, freePlay, side, boot.doctrinesOpen);
  if (doctrineChoice.warning !== undefined) warn(`[lions] ${doctrineChoice.warning}`);
  const asked = roomFlags(
    sideFlags(readFlags(params), side, (k) => warn(`[lions] sandbox flag &${k} is ignored on the Sarim side: it adds KDF kit or Sarim opposition`)),
    boot.inRoom,
    (k) => warn(`[net] sandbox flag &${k} is ignored in a room`),
  );
  return { side, layout: layoutChoice.value, capacity: capacityChoice.value, doctrine: doctrineChoice.value, flags: freePlay ? freePlayDefaults(asked, side, params) : asked };
}
