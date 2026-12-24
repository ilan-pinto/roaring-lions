/**
 * GH-3108: the guard is a net, not a way to die. The system counts what it did with every death it was offered
 * (`RagdollSystem.tally`, handed out as `Renderer.ragdollTally`), and says a guard's ending ONCE per unit type.
 *
 * - The census: the 23 shipped rigs of men who stand or walk, 16 deaths each by the strongest push, through the SYSTEM (claim,
 *   handoff, steps, freeze) on the real Rapier. Every one is handed and every one freezes; the guard ends none, and nothing
 *   is said. (The two wounded men's rigs pass the fit test and are never ragdolls: a wounded man's death starts already
 *   down, which the renderer does not offer.)
 * - The failing input: the four civilian files as shipped (1.5 mm bodies, GH-3106), let past the claim's fit test. Every
 *   death is ended and counted, by type and by cause, and each type is said once however often it dies.
 * - The claim's own refusals (a rig that cannot carry a ragdoll at all) are counted apart, and said never: those units die
 *   by their clip by design.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { instantiateMeshUnit, type MeshUnitEntity } from '../units/mesh-unit';
import { applyMeshClip } from '../units/mesh-clip';
import { MS_PER_TICK } from '../decal-maths';
import { loadRapier, type Rapier } from './rapier';
import type { RagdollTally as ApiTally } from '../../api';
import { HANDOFF_MS, drawnFigureRoots, rigFault } from './ragdoll-rig';
import { RagdollSystem, type RagdollTally } from './ragdoll-system';
import { GUARD_CAUSES, type GuardCause, type RagdollIncident } from './ragdoll-world';
import { skinnedFiles, type SkinnedFile } from './ragdoll-throw-lib';

const OUT = process.env.RAGDOLL_TALLY;
const AT = { x: 10.5, y: 0, z: 12.5, yaw: 0.7 };
const DEATH_TICK = 40;
const ENV = { groundAt: (): number => 0, boxesNear: () => [] };

// Read as a file: `render` does not depend on `@lions/data`.
const munitions = JSON.parse(readFileSync(new URL('../../../../../data/vfx/munitions.json', import.meta.url), 'utf8')) as {
  classes: Record<string, { ragdoll_push?: { horizontal_m_s: number; up_m_s: number } }>;
};
const STRONGEST = Object.values(munitions.classes)
  .flatMap((c) => (c.ragdoll_push ? [c.ragdoll_push] : []))
  .reduce((a, b) => (b.horizontal_m_s > a.horizontal_m_s ? b : a));
const PUSH = { horizontalMS: STRONGEST.horizontal_m_s, upMS: STRONGEST.up_m_s };

let R: Rapier;
let files: SkinnedFile[];
beforeAll(async () => {
  R = await loadRapier();
  files = (await skinnedFiles()).files;
}, 120_000);
afterEach(() => vi.restoreAllMocks());

const typeOf = (f: SkinnedFile): string => f.file.replace(/^.*\//, '').replace(/\.glb$/, '');
const fit = (f: SkinnedFile): boolean => rigFault(instantiateMeshUnit(f.template, f.file).root) === null;

// The system's count and the one `api.ts` hands out are declared apart (the physics folder reads nothing the sim's types
// reach). They are the same shape, both ways: a field or a cause added to either alone does not compile.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const SAME_SHAPE: Same<RagdollTally, ApiTally> = true;

async function system(letAllIn: boolean, cap = 16): Promise<RagdollSystem<null>> {
  const sys = letAllIn ? new RagdollSystem<null>(cap, ENV, () => Promise.resolve(R), () => null) : new RagdollSystem<null>(cap, ENV, () => Promise.resolve(R));
  await Promise.resolve();
  await Promise.resolve();
  expect(sys.ready).toBe(true);
  return sys;
}

type Living = 'idle' | 'move';
/** The clips a man of `f` stands or walks in. (The pose a ragdoll starts from is the rig's own sample of one of them,
 *  `buildFigures`; what the clip at the claim decides is which figures are drawn.) */
const clipsOf = (f: SkinnedFile): readonly Living[] => f.clips;
const standing = (f: SkinnedFile): boolean => f.clips.length > 0;

/** One death of `f` offered to `sys`; true when it was taken. */
function offer(sys: RagdollSystem<null>, f: SkinnedFile, k = 0): boolean {
  const clips = clipsOf(f);
  const bearing = (k * Math.PI) / 4 + 0.2;
  return sys.claim({
    entityId: 3 + k, deathTick: DEATH_TICK, entity: living(f, clips[k % clips.length] ?? 'idle'), template: f.template, at: AT,
    away: [Math.cos(bearing), Math.sin(bearing)], push: PUSH, handle: null,
  });
}
const T0 = DEATH_TICK * MS_PER_TICK + HANDOFF_MS;

/** A living unit of `f`, `clip` a fifth of a second in, at the sim's place. */
function living(f: SkinnedFile, clip: Living): MeshUnitEntity {
  const e = instantiateMeshUnit(f.template, typeOf(f));
  e.root.position.set(AT.x, AT.y, AT.z);
  e.root.rotation.y = AT.yaw;
  applyMeshClip(e, clip, { cut: true });
  e.mixer.update(0.2);
  e.root.updateMatrixWorld(true);
  return e;
}

/** `deaths` deaths of `f` through `sys`, one after another, each run until the system holds nothing of it. Returns how many it took. */
function die(sys: RagdollSystem<null>, f: SkinnedFile, deaths: number): number {
  let claimed = 0;
  for (let k = 0; k < deaths; k++) {
    if (!offer(sys, f, k)) continue;
    claimed++;
    for (let ms = T0; sys.incidents > 0 && ms <= T0 + 6_000; ms += 50) sys.update(ms);
    expect(sys.incidents, `${f.file} death ${k} never ended`).toBe(0);
  }
  return claimed;
}

const NONE: RagdollTally = {
  handed: 0, settled: 0, settledAtLimit: 0, ended: 0, endedByType: {}, endedBy: { place: 0, spin: 0, speed: 0, ground: 0, joint: 0 }, unfitByType: {},
};

describe('GH-3108: the guard never ends a ragdoll of a shipped rig of men who stand or walk', () => {
  it('the census: 23 rigs, 16 deaths each by the strongest push, through the system: all handed, all frozen, none ended, nothing said', async () => {
    expect(SAME_SHAPE).toBe(true);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sys = await system(false);
    // The rigs left out are the two wounded men's, by name: a walk that dropped a rig would pass every line below.
    expect(files.filter(fit).filter((f) => !standing(f)).map(typeOf)).toEqual(['wounded_kdf', 'wounded_sarim']);
    const sound = files.filter(fit).filter(standing);
    // 23 today. An exact count on purpose: a new rig is one more to run through here before this passes again.
    expect(sound.length).toBe(23);
    let deaths = 0;
    const short: Record<string, number> = {};
    for (const f of sound) {
      const took = die(sys, f, 16);
      deaths += took;
      if (took !== 16) short[typeOf(f)] = took;
    }
    const tally = sys.tally();
    if (OUT) writeFileSync(OUT, `${JSON.stringify({ files: sound.length, deaths, short, tally })}\n`);
    // A Sniper Team standing idle draws no figure (the pair lies prone, hidden), so there is nothing to take: 8 of its 16.
    expect(short).toEqual({ sniper_team: 8 });
    expect(deaths).toBe(23 * 16 - 8);
    expect(tally).toEqual({ ...NONE, handed: deaths, settled: deaths, settledAtLimit: tally.settledAtLimit });
    // Most of them freeze because the 4 s run out, not because every body is at rest (read 24 Dec: 352 of 360); some rest.
    expect(tally.settledAtLimit).toBeGreaterThan(deaths / 2);
    expect(tally.settledAtLimit).toBeLessThan(deaths);
    expect(warn).not.toHaveBeenCalled();
  }, 600_000);

  it('handed is counted at the handoff, not at the claim', async () => {
    const sys = await system(false);
    expect(offer(sys, files.filter(fit).filter(standing)[0])).toBe(true);
    sys.update(T0 - 1);
    expect(sys.tally()).toEqual(NONE);
    sys.update(T0);
    expect(sys.tally().handed).toBe(1);
  }, 60_000);
});

describe('GH-3108: a ragdoll the guard ends is counted, and said once per type', () => {
  it('the four civilian files as shipped, let past the fit test, 6 deaths each: 24 ended, by type and by cause, in four lines', async () => {
    const said: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation((line: unknown) => void said.push(String(line)));
    const sys = await system(true);
    const civilians = files.filter((f) => f.file.startsWith('civilians/'));
    expect(civilians).toHaveLength(4);
    for (const f of civilians) expect(die(sys, f, 6)).toBe(6);
    const tally = sys.tally();
    if (OUT) writeFileSync(`${OUT}.civilians`, `${JSON.stringify({ tally, said })}\n`);
    expect(tally.handed).toBe(24);
    expect(tally.ended).toBe(24);
    expect(tally.settled).toBe(0);
    expect(tally.endedByType).toEqual({ civilian_child: 6, civilian_woman: 6, farm_worker: 6, office_worker: 6 });
    // Every ending has a cause, and they are the guard's five and no other. (Which five-way split a flying rig gives is
    // chaos, and not pinned: the next spec holds that each cause lands in its own count.)
    expect(Object.keys(tally.endedBy).sort()).toEqual([...GUARD_CAUSES].sort());
    expect(Object.values(tally.endedBy).reduce((a, b) => a + b, 0)).toBe(24);
    expect(tally.unfitByType).toEqual({});
    // Once per type, not per death: 4 lines for 24 endings, each naming its type, the cause and where to read the rest.
    expect(said).toHaveLength(4);
    for (const type of ['civilian_child', 'civilian_woman', 'farm_worker', 'office_worker']) {
      const line = said.filter((s) => s.includes(`a ${type} ragdoll`));
      expect(line, type).toHaveLength(1);
      expect(line[0]).toMatch(/^ragdolls: the guard ended a \w+ ragdoll \((place|spin|speed|ground|joint), physics step \d+\)/);
      expect(line[0]).toContain('Renderer.ragdollTally()');
    }
  }, 120_000);
});

describe('GH-3108: each of the guard\'s questions has its own count', () => {
  it('five deaths of one soldier\'s rig, each ended for a different cause: one in each count, and the type said once', async () => {
    const said: string[] = [];
    vi.spyOn(console, 'warn').mockImplementation((line: unknown) => void said.push(String(line)));
    const sys = await system(false);
    const f = files.filter(fit).filter(standing)[0];
    const seen: Record<GuardCause, number> = { place: 0, spin: 0, speed: 0, ground: 0, joint: 0 };
    GUARD_CAUSES.forEach((cause, k) => {
      expect(offer(sys, f, k)).toBe(true);
      sys.update(T0);
      // The rig is sound, so its guard is told what to say: no, and why.
      const inc = (sys as unknown as { active: { inc: RagdollIncident }[] }).active[0].inc;
      (inc as unknown as { sound: () => boolean }).sound = () => {
        inc.brokeBy = cause;
        return false;
      };
      sys.update(T0 + 100);
      expect(sys.incidents).toBe(0);
      seen[cause]++;
      expect(sys.tally().endedBy, cause).toEqual(seen);
    });
    expect(sys.tally()).toEqual({ ...NONE, handed: 5, ended: 5, endedByType: { [typeOf(f)]: 5 }, endedBy: { place: 1, spin: 1, speed: 1, ground: 1, joint: 1 } });
    expect(said).toHaveLength(1);
    expect(said[0]).toContain(`a ${typeOf(f)} ragdoll (${GUARD_CAUSES[0]},`);
  }, 60_000);
});

describe('GH-3108: a rig the claim refuses is counted apart, and never said', () => {
  it('the civilians, the dog and the bike with the fit test in place: none handed, each counted by type, nothing said', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sys = await system(false);
    const unfit = files.filter((f) => !fit(f));
    expect(unfit.map(typeOf).sort()).toEqual(['civilian_child', 'civilian_woman', 'farm_worker', 'moto_rpg', 'office_worker', 'ugv_recon_dog']);
    for (const f of unfit) expect(die(sys, f, 3)).toBe(0);
    expect(sys.tally()).toEqual({
      ...NONE,
      unfitByType: { civilian_child: 3, civilian_woman: 3, farm_worker: 3, moto_rpg: 3, office_worker: 3, ugv_recon_dog: 3 },
    });
    expect(warn).not.toHaveBeenCalled();
  }, 60_000);

  it('and counted whether or not the ragdolls have room: with the cap full of one team, a dog offered is still counted', async () => {
    const all = files.filter(fit).filter(standing);
    const team = all.find((f) => drawnFigureRoots(living(f, 'idle').root).length >= 2) ?? all[0];
    const figures = drawnFigureRoots(living(team, 'idle').root).length;
    const sys = await system(false, figures);
    expect(offer(sys, team)).toBe(true);
    expect(sys.figuresInUse).toBe(sys.cap);
    // A second team has no room, and is counted nowhere.
    expect(offer(sys, team, 1)).toBe(false);
    const dog = files.find((f) => typeOf(f) === 'ugv_recon_dog');
    expect(dog).toBeDefined();
    expect(offer(sys, dog!)).toBe(false);
    expect(sys.tally()).toEqual({ ...NONE, unfitByType: { ugv_recon_dog: 1 } });
  }, 60_000);
});
