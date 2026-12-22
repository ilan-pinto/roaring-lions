// GH-298 (officers S7): the officer sent into a mission is a START INPUT, so a mission save carries him and the resume builds the
// runtime with him. Judged on shipped missions with the STAGED officers (docs/campaign/heroes/staged: no officer is in data/units
// before plan slice S9), given a slot here, since no shipped mission offers one yet. The sim half (the row, the refusals on a
// small world) is packages/sim/src/officer-slot.test.ts; main.ts's own wiring is packages/app/src/mission-resume-wiring.test.ts.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { missions } from '@lions/data/content';
import { MissionRuntime, type MissionJson, type MissionOfficer, type Sim, type UnitTypeJson } from '@lions/sim';
import { parseStartInputs, startInputsJson } from '../../packages/app/src/mission-resume';
import { parseSuspended, prepareResume, restoreMission, suspendMission } from '../../packages/app/src/mission-save';
import { runtimeSchemaDigestOf } from '../../packages/sim/src/runtime-snapshot';
import { HARNESS_SEED, missionStage } from './mission-harness';

const STAGED = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'docs', 'campaign', 'heroes', 'staged');
const staged = (id: string): UnitTypeJson => JSON.parse(readFileSync(join(STAGED, `${id}.json`), 'utf8')) as UnitTypeJson;

/** A shipped mission with a slot, started; the officer types are registered whoever is sent in, as the app will register them. */
function world(missionId: string, officer: MissionOfficer | null, slots: number | undefined = 1): { sim: Sim; runtime: MissionRuntime } {
  const { mission, sim, context } = missionStage(missionId);
  const own = new Map(['officer_infantry', 'officer_armour'].map((id) => [id, sim.addUnitType(staged(id))]));
  const ctx = context({});
  const runtime = new MissionRuntime(sim, { ...mission, ...(slots === undefined ? {} : { officer_slots: slots }) }, { ...ctx, typeIdOf: (id) => own.get(id) ?? ctx.typeIdOf(id), officer });
  runtime.start();
  return { sim, runtime };
}
const run = (w: { sim: Sim; runtime: MissionRuntime }, ticks: number): void => {
  for (let t = 0; t < ticks; t++) w.runtime.step(w.sim.tick());
};
const count = (w: { sim: Sim }, id: string): number => {
  let n = 0;
  for (let e = 0; e < w.sim.entityCount; e++) if (w.sim.unitTypes[w.sim.state.typeIdx[e]].id === id) n++;
  return n;
};

const MISSION = 'beit_sahwan_2_foothold';
const MAYA: MissionOfficer = { unit: 'officer_infantry' };

async function saved(w: { sim: Sim; runtime: MissionRuntime }, missionId: string, officer: MissionOfficer | null): Promise<string> {
  const campaign = startInputsJson({ ledger: {}, tiers: {}, picks: {}, unlocks: [], deploy: null, officer });
  const r = await suspendMission({ sim: w.sim, runtime: w.runtime, missionId, seed: HARNESS_SEED, build: 'test', savedAt: 0, campaign, contentDigest: 0 });
  if (!r.ok) throw new Error(`suspend refused: ${r.reason} ${r.detail}`);
  return JSON.stringify(r.record);
}
async function resumeOnto(text: string, build: (officer: MissionOfficer | null) => { sim: Sim; runtime: MissionRuntime }) {
  const parsed = parseSuspended(text);
  if (!parsed.ok) throw new Error(`parse refused: ${parsed.reason}`);
  const inputs = parseStartInputs(parsed.record.campaign);
  if (inputs === null) throw new Error('the start inputs were refused');
  const prepared = await prepareResume(parsed.record, { contentDigest: 0 });
  if (!prepared.ok) throw new Error(`prepare refused: ${prepared.reason}`);
  const w = build(inputs.officer ?? null);
  return { w, inputs, result: restoreMission(prepared, w) };
}

describe('officers S7: a mission saved with an officer resumes with him', () => {
  it('the save carries him, the world is rebuilt with him, and it goes on exactly as the original', async () => {
    const a = world(MISSION, MAYA);
    expect(count(a, 'officer_infantry')).toBe(1);
    run(a, 100);
    const r = await resumeOnto(await saved(a, MISSION, MAYA), (o) => world(MISSION, o));
    expect(r.inputs.officer).toEqual(MAYA);
    expect(r.result).toEqual({ ok: true });
    run(a, 100);
    run(r.w, 100);
    expect(r.w.sim.hash()).toBe(a.sim.hash());
    expect(r.w.runtime.digest()).toBe(a.runtime.digest());
    expect(r.w.runtime.officerOutcome()).toEqual({ fielded: true, alive: true });
  }, 60_000);

  it('a world built without him refuses the save, never half-restores it', async () => {
    const a = world(MISSION, MAYA);
    run(a, 20);
    const r = await resumeOnto(await saved(a, MISSION, MAYA), () => world(MISSION, null));
    expect(r.result).toEqual({ ok: false, reason: 'older_version' });
  }, 60_000);
});

describe('officers S7: a save is only ever put back with the officer it was made with', () => {
  it('Maya\'s save is refused by a world built with Ronen, whose runtime has the same shape', async () => {
    const id = 'beit_sahwan_3_clearance';
    const a = world(id, MAYA);
    run(a, 20);
    const r = await resumeOnto(await saved(a, id, MAYA), () => world(id, { unit: 'officer_armour', replaces: 'mbt_lavi' }));
    expect(r.result.ok).toBe(false);
  }, 60_000);
});

describe('officers S7: he stands clear of the force on every shipped mission that could offer a slot', () => {
  it('no ground body of either side is within a tile of him, whoever goes', () => {
    const ids = Object.values(missions as unknown as Record<string, MissionJson & { phase: string }>).filter((m) => !['breach', 'recon'].includes(m.phase) && (m.starting_force ?? []).length > 0).map((m) => m.id);
    expect(ids.length).toBeGreaterThan(20);
    for (const id of ids) {
      for (const unit of ['officer_infantry', 'officer_armour']) {
        const { sim, runtime } = world(id, { unit });
        const me = [...Array(sim.entityCount).keys()].filter((e) => sim.unitTypes[sim.state.typeIdx[e]].id === unit);
        expect(me, `${id} ${unit}`).toHaveLength(1);
        expect(runtime.officerOutcome()).toEqual({ fielded: true, alive: true });
        const st = sim.state;
        const gaps = [...Array(sim.entityCount).keys()]
          .filter((e) => e !== me[0] && !sim.unitTypes[st.typeIdx[e]].isAir && st.carriedBy[e] < 0 && st.garrisonedIn[e] < 0 && st.tunnelIn[e] < 0)
          .map((e) => Math.hypot(st.posX[e] - st.posX[me[0]], st.posY[e] - st.posY[me[0]]) / 65536);
        expect(Math.min(...gaps), `${id} ${unit}`).toBeGreaterThanOrEqual(0.99);
      }
    }
  }, 60_000);
});

describe('officers S7: a slot nobody fills, on a shipped mission', () => {
  it('keeps the runtime schema digest and the digest of the mission with no slot, so its saves still load', () => {
    const [none, offered] = [world(MISSION, null, undefined), world(MISSION, null)];
    expect(runtimeSchemaDigestOf(offered.runtime)).toBe(65675699);
    expect(offered.runtime.digest()).toBe(none.runtime.digest());
    expect(offered.sim.hash()).toBe(none.sim.hash());
  });
});

describe('officers S7: Ronen on a shipped mission (N-2)', () => {
  it('his command tank comes in place of one Lavi, and never on top of it', () => {
    const id = 'beit_sahwan_3_clearance';
    const lavis = count(world(id, null), 'mbt_lavi');
    expect(lavis).toBeGreaterThan(0);
    const w = world(id, { unit: 'officer_armour', replaces: 'mbt_lavi' });
    expect([count(w, 'mbt_lavi'), count(w, 'officer_armour')]).toEqual([lavis - 1, 1]);
  });
});
