// GH-3314: what is written, and what the card is told, once the picture is lost. The mission round trip on a real world is
// `tools/src/context_loss_save.test.ts`; `main.ts`'s own edit points are pinned in `mission-resume-wiring.test.ts`.
import { describe, expect, it } from 'vitest';
import { SIM_EPOCH, SNAPSHOT_FORMAT } from '@lions/sim';
import { saveAfterLoss, type LossSaveDeps, type LossView } from './context-loss-save';
import { MISSION_SAVE_VERSION, digestOf, serializeSuspended, type SuspendedMission } from './mission-save';
import { SUSPEND_KEY, type KeyStore } from './mission-save-store';

const MINE = 'tel_marum_2_foothold';
const OTHER = 'khan_rafid_3_clearance';
const THIRD = 'beit_sahwan_4_subterranean';

const record = (missionId: string, simTick = 100): SuspendedMission => ({
  version: MISSION_SAVE_VERSION,
  simEpoch: SIM_EPOCH,
  snapshotFormat: SNAPSHOT_FORMAT,
  build: 'test',
  missionId,
  seed: 1,
  savedAt: 1,
  simTick,
  contentDigest: 1,
  campaign: {},
  campaignDigest: digestOf({}),
  shell: null,
  shellDigest: digestOf(null),
  hashAtSave: { sim: 1, runtime: 1 },
  rawBytes: 1,
  snapshot: 'AA==',
});

function setup(o: { saved?: SuspendedMission; refuseWrite?: boolean; record?: () => Promise<SuspendedMission | null>; disposed?: () => boolean } = {}) {
  let text: string | null = o.saved === undefined ? null : serializeSuspended(o.saved);
  const store: KeyStore = {
    getItem: (k) => (k === SUSPEND_KEY ? text : null),
    setItem: (_k, v) => {
      if (o.refuseWrite) throw new Error('quota');
      text = v;
    },
    removeItem: () => {
      text = null;
    },
  };
  const views: LossView[] = [];
  const deps: LossSaveDeps = {
    missionId: MINE,
    record: o.record ?? (() => Promise.resolve(record(MINE, 500))),
    store: () => store,
    disposed: o.disposed ?? (() => false),
    show: (v) => views.push(v),
  };
  return {
    deps,
    views,
    stored: (): string | null => text,
    put: (r: SuspendedMission): void => {
      text = serializeSuspended(r);
    },
  };
}

const ask = (v: LossView | undefined): Extract<LossView, { kind: 'ask' }> => {
  if (v?.kind !== 'ask') throw new Error(`not asked: ${v?.kind}`);
  return v;
};

describe('saveAfterLoss', () => {
  it('writes the mission into an empty slot and says so', async () => {
    const s = setup();
    await saveAfterLoss(s.deps);
    expect(s.stored()).toBe(serializeSuspended(record(MINE, 500)));
    expect(s.views.map((v) => v.kind)).toEqual(['saved']);
  });

  it("replaces this mission's own earlier save without asking", async () => {
    const s = setup({ saved: record(MINE, 20) });
    await saveAfterLoss(s.deps);
    expect(s.stored()).toBe(serializeSuspended(record(MINE, 500)));
    expect(s.views.map((v) => v.kind)).toEqual(['saved']);
  });

  it("writes nothing over another mission's save until the yes", async () => {
    const s = setup({ saved: record(OTHER) });
    await saveAfterLoss(s.deps);
    expect(s.stored()).toBe(serializeSuspended(record(OTHER)));
    expect(ask(s.views[0]).other).toBe(OTHER);
    expect(s.views).toHaveLength(1);
    ask(s.views[0]).replace();
    expect(s.stored()).toBe(serializeSuspended(record(MINE, 500)));
    expect(s.views.map((v) => v.kind)).toEqual(['ask', 'saved']);
  });

  it('asks again when the slot holds a different mission by the time of the yes (another tab)', async () => {
    const s = setup({ saved: record(OTHER) });
    await saveAfterLoss(s.deps);
    s.put(record(THIRD));
    ask(s.views[0]).replace();
    expect(s.stored()).toBe(serializeSuspended(record(THIRD)));
    expect(ask(s.views[1]).other).toBe(THIRD);
  });

  it('a refused write is told as unsaved, and leaves the slot as it was', async () => {
    const s = setup({ saved: record(MINE, 20), refuseWrite: true });
    await saveAfterLoss(s.deps);
    expect(s.stored()).toBe(serializeSuspended(record(MINE, 20)));
    expect(s.views.map((v) => v.kind)).toEqual(['unsaved']);
  });

  it('a mission that cannot be read changes nothing and leaves the card that is up', async () => {
    for (const read of [() => Promise.resolve(null), () => Promise.reject(new Error('chunk'))]) {
      const s = setup({ record: read });
      await saveAfterLoss(s.deps);
      expect(s.stored()).toBeNull();
      expect(s.views).toEqual([]);
    }
  });

  it('a battlefield left meanwhile is not saved, and a late yes does nothing', async () => {
    const gone = setup({ disposed: () => true });
    await saveAfterLoss(gone.deps);
    expect(gone.stored()).toBeNull();
    expect(gone.views).toEqual([]);

    let left = false;
    const s = setup({ saved: record(OTHER), disposed: () => left });
    await saveAfterLoss(s.deps);
    left = true;
    ask(s.views[0]).replace();
    expect(s.stored()).toBe(serializeSuspended(record(OTHER)));
  });
});
