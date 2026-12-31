// GH-1438 E8 pacing, the PM ruling of 19 Nov 2026 (option b): the escort's pacing word `abductPace` is a `when: 'abduct'`
// runtime row, so it exists in the snapshot only for a mission with an `abduct` trigger. Exactly two shipped missions author
// one, Jurf Nadi I (the design's north-pen taking) and Khan Rafid IV (22 Nov 2026). Every runtime without it digests to
// 65675699, and the two abducting missions' to the gated 1626469548.
//
// GH-18 B2 (GH-2814): every campaign mission now starts with surrender on (`MissionContext.surrender`, set by the campaign start
// and by the harness), so its runtime also carries the `when: 'surrender'` row `aimedAtPrisoner`, and every shipped mission's
// digest, read where the SAVE PATH writes it (the snapshot header `cutMission` seals), moves: 65675699 -> 3001543675, and the two
// abducting missions' 1626469548 -> 171936596. Epoch 10 (B1) already refuses every save an earlier promotion made, so no save a
// player holds is newly refused; B1's own pair, which never shipped, was retired and re-made at B2.
//
// GH-3374 (epoch 12) added the unconditional row `tunnelsSeen`, so all four numbers moved once more: 65675699 -> 2496806230,
// 1626469548 -> 1134174467, 3001543675 -> 3801795198, 171936596 -> 2718336747.
//
// The second half checks that a mission save made before the next change still loads, against the saves in
// `fixtures/old-mission-saves/` (its README says which build made them and keeps the history). The sim half for the abduct row
// (the section, the refusal, the poison) is `packages/sim/src/abduct-snapshot-row.test.ts`.

import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { missions } from '@lions/data/content';
import { cutMission, parseSuspended, prepareResume, restoreMission, type SuspendedMission } from '../../packages/app/src/mission-save';
import { shippedContentDigest } from '../../packages/app/src/net/content-digest';
import { abductWorld } from '../../packages/sim/src/runtime-abduct-world.test-helper';
import { surrenderWorld } from '../../packages/sim/src/runtime-surrender-world.test-helper';
import { SNAPSHOT_FIXED_HEADER_BYTES } from '../../packages/sim/src/snapshot';
import { HARNESS_SEED, missionWorld } from './mission-harness';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');

/** The runtime schema digest of every runtime but a works-only one before E8 (the table at 93448908f; versus-works.test.ts). */
const DIGEST_BEFORE_E8 = 2496806230;
/** An abduct runtime's (`abduct-snapshot-row.test.ts` pins the same number). */
const DIGEST_ABDUCT = 1134174467;
/** A surrender runtime's, every campaign mission's since GH-18 B2 (read from this test's red run, then held here as a literal). */
const DIGEST_SURRENDER = 3801795198;
/** A runtime with both: Jurf Nadi I and Khan Rafid IV since GH-18 B2. */
const DIGEST_ABDUCT_SURRENDER = 2718336747;

const headerDigest = (raw: Uint8Array): number => new DataView(raw.buffer, raw.byteOffset, raw.byteLength).getUint32(SNAPSHOT_FIXED_HEADER_BYTES - 4, true);

/** The runtime schema digest the save path writes for `world` (the header of the snapshot `cutMission` encodes). */
function savedDigest(world: Pick<ReturnType<typeof missionWorld>, 'sim' | 'runtime'>, missionId: string): number {
  const c = cutMission({ sim: world.sim, runtime: world.runtime, missionId, seed: HARNESS_SEED, build: 'test', savedAt: 0, campaign: {}, contentDigest: 0 });
  if (!c.ok) throw new Error(`${missionId}: the cut was refused: ${c.detail}`);
  return headerDigest(c.cut.raw);
}

const SHIPPED = Object.keys(missions).sort();
/** The shipped missions that author an `abduct` trigger: their runtime carries the gated row. */
const ABDUCTS = SHIPPED.filter((id) => ((missions as unknown as Record<string, { triggers?: { do: { kind: string } }[] }>)[id].triggers ?? []).some((t) => t.do.kind === 'abduct'));

describe('every shipped mission carries the surrender runtime digest, gated again for an abduct mission (GH-18 B2)', () => {
  it('the catalogue is the directory, and not empty', () => {
    const files = readdirSync(join(ROOT, 'data', 'missions')).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).sort();
    expect(SHIPPED.length).toBeGreaterThan(0);
    expect(SHIPPED).toEqual(files);
  });

  it('exactly two shipped missions author an abduct: Jurf Nadi I and Khan Rafid IV', () => {
    expect(ABDUCTS).toEqual(['jurf_nadi_1_recon', 'khan_rafid_4_clearance']);
  });

  it.each(SHIPPED)('%s: 3801795198 in the saved header, 2718336747 for an abduct mission', (id) => {
    expect(savedDigest(missionWorld(id, {}), id)).toBe(ABDUCTS.includes(id) ? DIGEST_ABDUCT_SURRENDER : DIGEST_SURRENDER);
  });

  it('an abduct mission (the sim\'s abduct world) gets the gated digest instead', () => {
    const w = abductWorld();
    expect(savedDigest({ sim: w.sim, runtime: w.rt }, 'abduct_world')).toBe(DIGEST_ABDUCT);
    expect(DIGEST_ABDUCT).not.toBe(DIGEST_BEFORE_E8);
  });

  it('a surrender runtime (the sim\'s surrender world) gets the surrender digest; the four kinds are four numbers', () => {
    const w = surrenderWorld();
    expect(savedDigest({ sim: w.sim, runtime: w.rt }, 'surrender_world')).toBe(DIGEST_SURRENDER);
    expect(new Set([DIGEST_BEFORE_E8, DIGEST_ABDUCT, DIGEST_SURRENDER, DIGEST_ABDUCT_SURRENDER]).size).toBe(4);
  });
});

interface OldSave {
  readonly record: SuspendedMission;
  /** The uninterrupted run on the build that saved it, `ticks` past the save. */
  readonly after: { readonly ticks: number; readonly sim: number; readonly runtime: number };
}

const OLD_DIR = join(HERE, 'fixtures', 'old-mission-saves');
const OLD = readdirSync(OLD_DIR).filter((f) => f.endsWith('.json')).sort();

describe('a mission save an earlier build made still loads, and plays on as that build played it', () => {
  it('there are old saves to read', () => {
    expect(OLD.length).toBeGreaterThan(0);
  });

  it.each(OLD)('%s', async (file) => {
    const old = JSON.parse(readFileSync(join(OLD_DIR, file), 'utf8')) as OldSave;
    const parsed = parseSuspended(JSON.stringify(old.record));
    if (!parsed.ok) throw new Error(`${file}: refused at parse: ${parsed.reason}`);
    const prepared = await prepareResume(parsed.record, { contentDigest: shippedContentDigest() });
    if (!prepared.ok) throw new Error(`${file}: refused at prepare: ${prepared.reason}`);
    expect(headerDigest(prepared.raw)).toBe(DIGEST_SURRENDER);
    const world = missionWorld(parsed.record.missionId, {}, parsed.record.seed);
    expect(restoreMission(prepared, world)).toEqual({ ok: true });
    for (let t = 0; t < old.after.ticks; t++) world.runtime.step(world.sim.tick());
    expect({ sim: world.sim.hash() >>> 0, runtime: world.runtime.digest() >>> 0 }).toEqual({ sim: old.after.sim, runtime: old.after.runtime });
  });
});
