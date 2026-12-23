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
function world(missionId: string, officer: MissionOfficer | null, slots: number | undefined = 1, over: Partial<MissionJson> = {}): { sim: Sim; runtime: MissionRuntime } {
  const { mission, sim, context } = missionStage(missionId);
  const own = new Map(['officer_infantry', 'officer_armour'].map((id) => [id, sim.addUnitType(staged(id))]));
  const ctx = context({});
  const runtime = new MissionRuntime(sim, { ...mission, ...(slots === undefined ? {} : { officer_slots: slots }), ...over }, { ...ctx, typeIdOf: (id) => own.get(id) ?? ctx.typeIdOf(id), officer });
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

describe('officers S7: an officer from the slot, his orders and an explosive device in one mission (GH-7)', () => {
  it('the device changes neither his id nor his place, and a save made with both live goes on exactly as the original', async () => {
    const id = 'beit_sahwan_4_subterranean';
    const armed = { devices: [{ type: 'roadside_charge', at: [30, 24], tag: 'dv' }] };
    const [a, plain] = [world(id, MAYA, 1, armed), world(id, MAYA, 1, { devices: [] })];
    const maya = a.sim.entityCount - 1;
    expect(a.sim.unitTypes[a.sim.state.typeIdx[maya]].id).toBe('officer_infantry');
    expect([a.sim.deviceCount, plain.sim.deviceCount]).toEqual([1, 0]);
    expect([plain.sim.entityCount - 1, plain.sim.state.posX[maya], plain.sim.state.posY[maya]]).toEqual([maya, a.sim.state.posX[maya], a.sim.state.posY[maya]]);
    // Her one assault order reaches the squads near her and is spent; the second is refused. The save is made while the first still runs.
    const squads = [...Array(maya).keys()];
    a.sim.queueCommand({ kind: 'assaultOrder', officer: maya, squads });
    run(a, 10);
    a.sim.queueCommand({ kind: 'assaultOrder', officer: maya, squads });
    const refused = a.sim.tick();
    a.runtime.step(refused);
    expect(refused.filter((e) => e.kind === 'orderRefused')).toMatchObject([{ entity: maya, ability: 'assault_order', reason: 'no_charges' }]);
    const r = await resumeOnto(await saved(a, id, MAYA), (o) => world(id, o, 1, armed));
    expect(r.result).toEqual({ ok: true });
    for (const w of [a, r.w]) {
      w.sim.queueCommand({ kind: 'assaultOrder', officer: maya, squads });
      const events = w.sim.tick();
      w.runtime.step(events);
      expect(events.find((e) => e.kind === 'orderRefused')).toMatchObject({ entity: maya, ability: 'assault_order', reason: 'no_charges' });
    }
    run(a, 80);
    run(r.w, 80);
    expect(r.w.sim.hash()).toBe(a.sim.hash());
    expect(r.w.runtime.digest()).toBe(a.runtime.digest());
  }, 60_000);
});

describe('officers S7: a save made with one officer, put back into a world built with another', () => {
  it('Maya\'s save is refused by a world built with Ronen in place of a tank: the runtime has the same shape, and he has another entity id', async () => {
    const id = 'beit_sahwan_3_clearance';
    const a = world(id, MAYA);
    run(a, 20);
    const r = await resumeOnto(await saved(a, id, MAYA), () => world(id, { unit: 'officer_armour', replaces: 'mbt_lavi' }));
    expect(r.result.ok).toBe(false);
  }, 60_000);
});

/** The devices within rule 3's 4 tiles of entity `me`, as `start()` left them: what tools/validate_devices.mjs cannot read, because an
 *  officer with no `officer_at` is walked to the nearest clear ground, up to 5 tiles from the first placement. */
const devicesNear = (sim: Sim, me: number): number[] =>
  [...Array(sim.deviceCount).keys()].filter((d) => {
    const dv = sim.deviceInfo(d);
    return Math.hypot(dv.x - sim.state.posX[me], dv.y - sim.state.posY[me]) / 65536 <= 4;
  });

describe('officers S7: he stands clear of the force on every shipped mission that could offer a slot', () => {
  it('no ground body of either side is within a tile of him, whoever goes', () => {
    const shipped = missions as unknown as Record<string, MissionJson & { phase: string }>;
    const ids = Object.values(shipped).filter((m) => !['breach', 'recon'].includes(m.phase) && (m.starting_force ?? []).length > 0).map((m) => m.id);
    expect(ids.length).toBeGreaterThan(20);
    let mined = 0;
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
        // The devices the mission authors are in the world, or the next line reads an empty field and passes on any of them.
        const authored = shipped[id].devices?.length ?? 0;
        expect(sim.deviceCount, `${id} ${unit}: the devices it authors`).toBe(authored);
        if (authored > 0) mined++;
        expect(devicesNear(sim, me[0]), `${id} ${unit}: a device near his start`).toEqual([]);
      }
    }
    // Beit Sahwan IV was the first (PR 2907), read with each officer. With no mined mission in the list the device check reads nothing.
    expect(mined, 'worlds with a device in them').toBeGreaterThanOrEqual(2);
  }, 60_000);

  it('a device under Ronen is seen where he was walked to, which no authored position gives', () => {
    // Ein Qasab II, tile (23, 39): the case the merge review found, passed by the authored reading of rule 3.
    const { sim } = world('ein_qasab_2_foothold', { unit: 'officer_armour' }, 1, { devices: [{ type: 'roadside_charge', at: [23, 39] }] });
    expect(devicesNear(sim, sim.entityCount - 1)).toEqual([0]);
  });
});

describe('officers S7: a slot nobody fills, on a shipped mission', () => {
  it('keeps the runtime schema digest and the digest of the mission with no slot, so its saves still load', () => {
    const [none, offered] = [world(MISSION, null, undefined), world(MISSION, null)];
    expect(runtimeSchemaDigestOf(offered.runtime)).toBe(3001543675); // REHEARSAL: was 65675699 until GH-18 (the surrender stack) added the `when: 'surrender'` row and a fourth digest bit; every shipped mission's runtime now carries it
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
