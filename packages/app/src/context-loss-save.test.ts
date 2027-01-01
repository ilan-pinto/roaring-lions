// @vitest-environment jsdom
// GH-3314: what is written, and what the card is told, once the picture is lost. The mission round trip on a real world is
// `tools/src/context_loss_save.test.ts`; `main.ts`'s own edit points are pinned in `mission-resume-wiring.test.ts`.
import { afterEach, describe, expect, it } from 'vitest';
import { SIM_EPOCH, SNAPSHOT_FORMAT } from '@lions/sim';
import { saveAfterLoss, type LossSaveDeps, type LossView } from './context-loss-save';
import { MISSION_SAVE_VERSION, digestOf, serializeSuspended, type SuspendedMission } from './mission-save';
import { SUSPEND_KEY, type KeyStore } from './mission-save-store';
import { mountLostMission } from './ui/boot-failure';
import EN from './i18n/en.json';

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
    expect(s.views.map((v) => v.kind)).toEqual(['saving', 'saved']);
  });

  it("replaces this mission's own earlier save without asking", async () => {
    const s = setup({ saved: record(MINE, 20) });
    await saveAfterLoss(s.deps);
    expect(s.stored()).toBe(serializeSuspended(record(MINE, 500)));
    expect(s.views.map((v) => v.kind)).toEqual(['saving', 'saved']);
  });

  it("keeps this mission's own later save until the yes (GH-3474)", async () => {
    const s = setup({ saved: record(MINE, 501) });
    await saveAfterLoss(s.deps);
    expect(s.stored()).toBe(serializeSuspended(record(MINE, 501)));
    expect(ask(s.views[1]).mission).toBe(MINE);
    ask(s.views[1]).replace();
    expect(s.stored()).toBe(serializeSuspended(record(MINE, 500)));
    expect(s.views.map((v) => v.kind)).toEqual(['saving', 'ask', 'saved']);
  });

  it('does not ask over a save from the same point of this mission', async () => {
    const s = setup({ saved: { ...record(MINE, 500), savedAt: 0 } });
    await saveAfterLoss(s.deps);
    expect(s.views.map((v) => v.kind)).toEqual(['saving', 'saved']);
  });

  it("writes nothing over another mission's save until the yes", async () => {
    const s = setup({ saved: record(OTHER) });
    await saveAfterLoss(s.deps);
    expect(s.stored()).toBe(serializeSuspended(record(OTHER)));
    expect(ask(s.views[1]).mission).toBe(OTHER);
    expect(s.views).toHaveLength(2);
    ask(s.views[1]).replace();
    expect(s.stored()).toBe(serializeSuspended(record(MINE, 500)));
    expect(s.views.map((v) => v.kind)).toEqual(['saving', 'ask', 'saved']);
  });

  it('asks again when the slot holds a different mission by the time of the yes (another tab)', async () => {
    const s = setup({ saved: record(OTHER) });
    await saveAfterLoss(s.deps);
    s.put(record(THIRD));
    ask(s.views[1]).replace();
    expect(s.stored()).toBe(serializeSuspended(record(THIRD)));
    expect(ask(s.views[2]).mission).toBe(THIRD);
  });

  it('a refused write is told as unsaved, and leaves the slot as it was', async () => {
    const s = setup({ saved: record(MINE, 20), refuseWrite: true });
    await saveAfterLoss(s.deps);
    expect(s.stored()).toBe(serializeSuspended(record(MINE, 20)));
    expect(s.views.map((v) => v.kind)).toEqual(['saving', 'unsaved']);
  });

  it('a mission that cannot be read changes nothing and gives back the plain card', async () => {
    for (const read of [() => Promise.resolve(null), () => Promise.reject(new Error('chunk'))]) {
      const s = setup({ record: read });
      await saveAfterLoss(s.deps);
      expect(s.stored()).toBeNull();
      expect(s.views.map((v) => v.kind)).toEqual(['saving', 'unsaved']);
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
    ask(s.views[1]).replace();
    expect(s.stored()).toBe(serializeSuspended(record(OTHER)));
  });
});

describe('the card the player meets (GH-3314)', () => {
  afterEach(() => document.body.replaceChildren());

  /** The mission's own wiring: every view replaces the card that is up. */
  async function lose(o: Parameters<typeof setup>[0] = {}) {
    const world = setup(o);
    let resumed = 0;
    let card: HTMLElement | null = null;
    await saveAfterLoss({
      ...world.deps,
      show: (view) => {
        card?.remove();
        card = mountLostMission(document.body, view, {
          home: '/',
          missionName: (id) => ({ [OTHER]: 'Khan Rafid III', [MINE]: 'Tel Marum II' })[id],
          resume: () => (resumed += 1),
        });
      },
    });
    const next = (): string => document.querySelector('.rl-boot-error__next')?.textContent ?? '';
    const buttons = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.rl-boot-error__actions button')];
    const press = (label: string): void => {
      const b = buttons().find((x) => x.textContent === label);
      if (!b) throw new Error(`no button "${label}" among ${buttons().map((x) => x.textContent).join(', ')}`);
      b.click();
    };
    return { ...world, next, press, labels: () => buttons().map((b) => b.textContent), cards: () => document.querySelectorAll('.rl-boot-scrim').length, resumed: () => resumed };
  }
  const SAVED = 'Your mission is saved on this device. Reload to resume it now, or resume it later from the campaign map.';

  it('saved: says so, offers no replace, and Reload resumes the mission', async () => {
    const c = await lose();
    expect(c.next()).toBe(SAVED);
    expect(c.labels()).not.toContain('Save and replace');
    c.press('Reload');
    expect(c.resumed()).toBe(1);
  });

  it('about to replace a save: names it, writes nothing and resumes nothing until Save and replace', async () => {
    const c = await lose({ saved: record(OTHER) });
    const before = c.stored();
    expect(c.next()).toBe('Khan Rafid III is saved now. Saving this mission replaces it. Without saving, this attempt is lost.');
    expect(c.stored()).toBe(before);
    c.press('Reload');
    expect(c.resumed()).toBe(0);
    c.press('Save and replace');
    expect(c.next()).toBe(SAVED);
    expect(c.cards()).toBe(1);
    expect(c.stored()).not.toBe(before);
  });

  it('about to replace a later save of this mission: says it is further on, not that another is saved (GH-3474)', async () => {
    const c = await lose({ saved: record(MINE, 2000) });
    const before = c.stored();
    expect(c.next()).toBe('You have a save from further on in Tel Marum II. Saving now replaces it. Without saving, this attempt is lost.');
    expect(c.stored()).toBe(before);
    c.press('Save and replace');
    expect(c.next()).toBe(SAVED);
    expect(c.stored()).not.toBe(before);
  });

  it('could not save: the plain interrupted card, with no promise of a save and a plain Reload', async () => {
    const c = await lose({ refuseWrite: true });
    expect(c.next()).not.toContain('saved on this device');
    expect(c.next()).toBe(EN['boot.failed.interrupted.next']);
    expect(c.labels()).not.toContain('Save and replace');
    c.press('Reload');
    expect(c.resumed()).toBe(0);
  });
});
