// @vitest-environment jsdom
// GH-3314, GH-3474: `main.ts`'s own handler for a lost graphics context, RUN. `bootBattlefield` cannot be booted by a unit test, so the
// handler's statements are taken out of `main.ts` by the parser and executed with everything they name handed in. The event, the card,
// the save flow and the slot are the real ones; reading and sealing the mission are stood in for here, and run on a real world in
// `tools/src/context_loss_save.test.ts`. A name the handler starts to use and this file does not give throws by name.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SIM_EPOCH, SNAPSHOT_FORMAT } from '@lions/sim';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveAfterLoss } from './context-loss-save';
import EN from './i18n/en.json';
import { MISSION_SAVE_VERSION, digestOf, serializeSuspended, type SuspendedMission } from './mission-save';
import { SUSPEND_KEY, openSuspendStore } from './mission-save-store';
import { errorStopCovers } from './mission-stop';
import { routes } from './shell/links';
import { mountInterrupted, mountLostMission, watchContextLoss } from './ui/boot-failure';

/** The statements of the handler, in the order `main.ts` declares them. */
const HANDLER = ['canSave', 'saveInput', 'contextCard', 'saveLostMission', 'unwatchContext'];

function handlerSource(): string {
  const main = ts.createSourceFile('main.ts', readFileSync(join(__dirname, 'main.ts'), 'utf8'), ts.ScriptTarget.ES2022, true);
  const found = new Map<string, string[]>();
  const visit = (node: ts.Node): void => {
    if (ts.isVariableStatement(node)) {
      for (const d of node.declarationList.declarations) {
        const name = d.name.getText(main);
        if (HANDLER.includes(name)) found.set(name, [...(found.get(name) ?? []), node.getText(main)]);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(main);
  return HANDLER.map((name) => {
    const statements = found.get(name) ?? [];
    if (statements.length !== 1) throw new Error(`main.ts declares "${name}" ${statements.length} times, expected once`);
    return statements[0];
  }).join('\n');
}

const JS = ts.transpileModule(handlerSource(), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;

const MINE = 'tel_marum_2_foothold';
const OTHER = 'khan_rafid_3_clearance';
const NAMES: Record<string, { name: string }> = { [MINE]: { name: 'Tel Marum II' }, [OTHER]: { name: 'Khan Rafid III' } };

const record = (missionId: string, simTick: number): SuspendedMission => ({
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

/** A battlefield at `tick` of mission `MINE`, its handler armed. The content digest, the save's first wait, answers only when told to. */
function battlefield(o: { saved?: SuspendedMission; tick?: number; scope?: Record<string, unknown> } = {}) {
  let text: string | null = o.saved === undefined ? null : serializeSuspended(o.saved);
  const storage = {
    getItem: (k: string): string | null => (k === SUSPEND_KEY ? text : null),
    setItem: (_k: string, v: string): void => {
      text = v;
    },
    removeItem: (): void => {
      text = null;
    },
  };
  let answer: (digest: number) => void = () => undefined;
  let fail: (err: Error) => void = () => undefined;
  const digest = new Promise<number>((resolve, reject) => {
    answer = resolve;
    fail = reject;
  });
  const kit = {
    loadContentDigest: vi.fn(() => digest),
    cutMission: vi.fn((input: { sim: { tickCount: number }; missionId: string }) => ({ ok: true, cut: input })),
    sealMission: async (cut: { sim: { tickCount: number }; missionId: string }) => ({ ok: true, record: record(cut.missionId, cut.sim.tickCount) }),
    captureShell: (x: unknown) => x,
    shellJson: (x: unknown) => x,
    openSuspendStore,
    saveAfterLoss,
  };
  const assign = vi.fn();
  const canvas = new EventTarget();
  const scope: Record<string, unknown> = {
    runtime: { result: 'ongoing' },
    startInputs: {},
    resolvedMission: { id: MINE },
    isTutorialMission: false,
    netSeat: null,
    watching: false,
    netEnd: null,
    sim: { tickCount: o.tick ?? 500 },
    SIM_SEED: 1,
    __APP_BUILD__: 'b',
    __APP_COMMIT__: 'c',
    runAmendments: [],
    missionLog: [],
    deductions: [],
    lostThisMission: 0,
    narratedRoeReasons: new Set(),
    evacuatedSoFar: 0,
    deadlinesWarned: new Set(),
    limitWarned: false,
    sk: kit,
    errorStopCovers,
    transport: { local: true },
    versusRoom: false,
    paused: false,
    closeOpenDialog: vi.fn(),
    pauseHandle: { close: vi.fn() },
    audio: { setPaused: vi.fn() },
    hud: { paintSpeed: vi.fn() },
    disposed: false,
    missionError: { stopped: false },
    gameSpeed: 1,
    mountInterrupted,
    mountLostMission,
    watchContextLoss,
    routes,
    missionManifest: NAMES,
    canvas,
    document,
    window: { localStorage: storage, location: { assign } },
    console: { error: vi.fn() },
    ...o.scope,
  };
  const pauseHandle = scope.pauseHandle as { close: () => void };
  // `with` (a sloppy-mode function body) lets every name the handler reads or assigns resolve to `scope`.
  new Function('scope', `with (scope) {\n${JS}\n}`)(scope);

  const buttons = (): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>('.rl-boot-error__actions button')];
  const button = (label: string): HTMLButtonElement => {
    const b = buttons().find((x) => x.textContent === label);
    if (!b) throw new Error(`no button "${label}" among: ${buttons().map((x) => x.textContent).join(', ')}`);
    return b;
  };
  return {
    scope,
    kit,
    assign,
    pauseHandle,
    lose: (): void => {
      canvas.dispatchEvent(new Event('webglcontextlost'));
    },
    /** The digest answers (or fails), and everything waiting on it runs. */
    load: async (): Promise<void> => {
      answer(1);
      await new Promise((r) => setTimeout(r, 0));
    },
    loadFails: async (): Promise<void> => {
      fail(new Error('chunk'));
      await new Promise((r) => setTimeout(r, 0));
    },
    stored: (): string | null => text,
    next: (): string => document.querySelector('.rl-boot-error__next')?.textContent ?? '',
    cards: (): number => document.querySelectorAll('.rl-boot-scrim').length,
    labels: (): (string | null)[] => buttons().map((b) => b.textContent),
    button,
    press: (label: string): void => button(label).click(),
  };
}

afterEach(() => document.body.replaceChildren());

const RELOAD = EN['boot.failed.reload'];
const REPLACE = EN['boot.failed.interrupted.replace'];

describe('main.ts, a lost graphics context: Reload waits for the save (GH-3474)', () => {
  it('Reload is off while the mission is being saved, and resumes it once it is', async () => {
    const b = battlefield();
    b.lose();
    expect(b.button(RELOAD).disabled).toBe(true);
    b.press(RELOAD);
    expect(b.assign).not.toHaveBeenCalled();
    expect(b.stored()).toBeNull();
    // Nothing is claimed lost while it is still being saved.
    expect(b.next()).toBe('');

    await b.load();
    expect(b.stored()).toBe(serializeSuspended(record(MINE, 500)));
    expect(b.next()).toBe(EN['boot.failed.interrupted.saved']);
    expect(b.button(RELOAD).disabled).toBe(false);
    expect(b.cards()).toBe(1);
    b.press(RELOAD);
    expect(b.assign).toHaveBeenCalledWith(routes.mission(MINE, { resume: true }));
  });

  it('a save that cannot be made gives back the plain card, with Reload', async () => {
    const b = battlefield();
    b.lose();
    await b.loadFails();
    expect(b.next()).toBe(EN['boot.failed.interrupted.next']);
    expect(b.button(RELOAD).disabled).toBe(false);
    expect(b.stored()).toBeNull();
  });
});

describe('main.ts, a lost graphics context: a better save of the same mission is kept (GH-3474)', () => {
  it('asks before an earlier point replaces a later one, and writes only on the yes', async () => {
    const later = record(MINE, 2000);
    const b = battlefield({ saved: later, tick: 500 });
    b.lose();
    await b.load();
    expect(b.stored()).toBe(serializeSuspended(later));
    expect(b.next()).toBe(EN['boot.failed.interrupted.ask'].replace('{name}', 'Tel Marum II'));
    expect(b.assign).not.toHaveBeenCalled();
    b.press(REPLACE);
    expect(b.stored()).toBe(serializeSuspended(record(MINE, 500)));
    expect(b.next()).toBe(EN['boot.failed.interrupted.saved']);
  });

  it('replaces an earlier save of this mission without asking', async () => {
    const b = battlefield({ saved: record(MINE, 20), tick: 500 });
    b.lose();
    await b.load();
    expect(b.stored()).toBe(serializeSuspended(record(MINE, 500)));
    expect(b.labels()).not.toContain(REPLACE);
  });

  it("asks before another mission's save is replaced (GH-3314)", async () => {
    const other = record(OTHER, 20);
    const b = battlefield({ saved: other });
    b.lose();
    await b.load();
    expect(b.stored()).toBe(serializeSuspended(other));
    expect(b.next()).toBe(EN['boot.failed.interrupted.ask'].replace('{name}', 'Khan Rafid III'));
  });
});

describe('main.ts, a lost graphics context: what is held, and what is never saved (GH-3314)', () => {
  it('holds the mission with no menu before anything has loaded', () => {
    const b = battlefield();
    b.lose();
    expect(b.scope.paused).toBe(true);
    expect(b.scope.gameSpeed).toBe(0);
    expect(b.scope.closeOpenDialog).toHaveBeenCalled();
    expect(b.pauseHandle.close).toHaveBeenCalled();
    expect(b.scope.pauseHandle).toBeNull();
    expect((b.scope.audio as { setPaused: unknown }).setPaused).toHaveBeenCalledWith(true);
  });

  it('a battlefield left while the save loads is not read, not saved, and gets no further card', async () => {
    const b = battlefield();
    b.lose();
    // What the mission's disposer does: the flag, and the card with it.
    b.scope.disposed = true;
    document.body.replaceChildren();
    await b.load();
    expect(b.kit.cutMission).not.toHaveBeenCalled();
    expect(b.stored()).toBeNull();
    expect(b.cards()).toBe(0);
  });

  it.each([
    ['the tutorial', { isTutorialMission: true }],
    ['a sandbox (no runtime)', { runtime: null }],
    ['a finished mission', { runtime: { result: 'victory' } }],
    ['a match seat', { netSeat: 0 }],
    ['a watched game', { watching: true }],
    ['a versus room', { versusRoom: true }],
    ['an online room', { transport: { local: false } }],
    ['a page whose save code did not load', { sk: null }],
  ])("%s writes nothing and keeps today's card, Reload on", async (_name, scope) => {
    const b = battlefield({ scope });
    b.lose();
    await b.load();
    expect(b.kit.loadContentDigest).not.toHaveBeenCalled();
    expect(b.stored()).toBeNull();
    expect(b.next()).toBe(EN['boot.failed.interrupted.next']);
    expect(b.button(RELOAD).disabled).toBe(false);
  });

  it('a mission already stopped by an error gets no card from this', () => {
    const b = battlefield({ scope: { missionError: { stopped: true } } });
    b.lose();
    expect(b.cards()).toBe(0);
  });
});
