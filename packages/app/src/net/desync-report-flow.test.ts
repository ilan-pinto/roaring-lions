// @vitest-environment jsdom
//
// GH-2061 (B5): an injected desync ends in a REPORT through the feedback path. The whole chain, with only the network faked: the room's
// `desync` message reaches a real `WsTransport`, the status line shows "Desync at ... The match is void." with its Report button, the
// button's handler writes the draft and opens the pause menu's Feedback form, Send builds the note through the real feedback session, and
// the note leaves as POST /api/feedback in the Worker's own multipart shape -- validated here against `feedback.schema.json`, the file the
// Worker's `feedback-meta.ts` is pinned to. The report is anonymous: no contact, no ids, none of the match's usage figures.
//
// Falsified (commit message): with `desyncReporter` doing nothing the Report button opens nothing and the first test fails at the form;
// with `desyncNote` sending the ordinary note the ids and the usage figures reach the wire and the second test fails.
import { readFileSync } from 'node:fs';
import { fileURLToPath, URL as NodeUrl } from 'node:url';   // jsdom's own URL refuses a file URL
import AjvModule from 'ajv/dist/2020.js';
import { WsTransport, type MatchConfig, type SocketLike } from '@lions/net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { collectContext, type ContextInput } from '../feedback/context';
import { forgetDraftForTest, readDraft, holdDraft } from '../feedback/draft';
import { resetClosedForTest } from '../feedback/gate';
import { createFeedbackSession } from '../feedback/session';
import { DEFAULT_SETTINGS } from '../settings';
import { LOCALES } from '../i18n/locales';
import { NetStatusLine } from '../ui/net-status';
import { pauseMenu } from '../ui/pause';
import { desyncNote, desyncReporter } from './desync-report';

const Ajv2020 = (AjvModule as unknown as { default?: typeof AjvModule }).default ?? AjvModule;
const validate = new Ajv2020({ allErrors: true }).compile(JSON.parse(readFileSync(fileURLToPath(new NodeUrl('../../../../data/schemas/feedback.schema.json', import.meta.url)), 'utf8')));

const PLAYER = '0b0b0b0b-1111-4222-8333-444444444444';
const SESSION = '0c0c0c0c-1111-4222-8333-444444444444';
const CODE = 'TESTAB';
const CONFIG: MatchConfig = {
  matchId: 'm', code: CODE, seed: 1, map: 'tel_marum', mode: 'versus',
  seats: [
    { seat: 0, side: 0, faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: 'a', callsign: 'A', kind: 'human' },
    { seat: 1, side: 1, faction: 'kdf', kit: 'matched', tiers: {}, unlocks: [], player: 'b', callsign: 'B', kind: 'human' },
  ],
  pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: 'b', dataDigest: 0,
};

type Fake = SocketLike & { recv(msg: unknown): void };
function fakeSocket(): Fake {
  const s: Fake = { onopen: null, onmessage: null, onclose: null, send: () => {}, close: () => {}, recv: (msg) => { s.onmessage?.({ data: JSON.stringify(msg) }); } };
  return s;
}

/** What the battlefield knows while it plays: the usage figures a report must not carry. */
const input: ContextInput = {
  renderer: 'three', quality: 'high', viewport: [1920, 1080], dpr: 2, locale: 'en', ua: 'Mozilla/5.0', route: '/free-play/tel_marum', paused: true,
  objectives: [{ id: 'hold_west', status: 'active', primary: true }], conduct: 100, floor: 70,
  force: { alive: 9, lost: 2, fielded: ['inf_squad'], selected: ['inf_squad'] }, camera: { x: 4, y: 23, zoom: 1 },
  feed: ['Guest destroyed your squad'], settings: { uiScale: 'auto', textSize: 1, motion: 'system', colorVision: 'default' }, errors: [],
};

interface Sent { url: string; meta: Record<string, unknown>; parts: string[] }

/** The room: a transport that has just been told of a desync at tick 39, and the machinery `main.ts` wires around it. */
async function injectDesync(): Promise<{ sent: Promise<Sent>; line: NetStatusLine; transport: WsTransport }> {
  const sock = fakeSocket();
  const transport = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} });
  sock.onopen?.({});
  sock.recv({ t: 'start', config: CONFIG });
  let resolveSent: (s: Sent) => void = () => {};
  const sent = new Promise<Sent>((r) => { resolveSent = r; });
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const form = init.body as FormData;
    const metaPart = form.get('meta');
    resolveSent({ url, meta: JSON.parse(await (metaPart as Blob).text()) as Record<string, unknown>, parts: [...form.keys()] });
    return new Response(JSON.stringify({ ref: 'FB-1' }), { status: 201 });
  });
  const session = createFeedbackSession({
    // A tester, so a note that is NOT anonymous would carry the tester label, the player id and the session id.
    env: { prod: true, hostname: 'play.example.org', query: new URLSearchParams('tester=dana'), storage: null },
    optedOut: false, build: '0.122.0', commit: '293ef4b1', url: 'https://play.example.org/api/feedback',
    fetch, ids: () => ({ player: PLAYER, session: SESSION, tester: 'dana' }), now: () => 1_700_000_000_000,
  });
  const where = () => ({ context: collectContext(input), map: 'tel_marum', tick: 39 });
  const openReport = (): void => {
    pauseMenu(document.body, {
      objectives: () => [], paysCredits: false, onResume: () => {}, onRestart: () => {}, onQuit: () => {},
      settings: { get: () => DEFAULT_SETTINGS, set: () => {}, fullscreen: null, audio: null, locales: LOCALES, keymap: null, build: '0.122.0', commit: '', onChange: () => () => {} },
      build: '0.122.0', isPanKey: () => false, openOn: 'feedback',
      feedback: { who: session.who, build: session.build, storage: null, send: (sub, signal) => session.send(desyncNote(sub, where()), { signal }) },
    });
  };
  const report = desyncReporter({ code: CODE, seat: 1, readDraft: () => readDraft(null), holdDraft, openReport });
  const line = new NetStatusLine(document.body, () => 'B', { code: CODE, onReport: report });
  sock.recv({ t: 'desync', tick: 39, hashes: [1, 2] });
  line.paint(transport.status());
  return { sent, line, transport };
}

afterEach(() => {
  document.body.replaceChildren();
  forgetDraftForTest();
  resetClosedForTest();
});

describe('an injected desync ends in a report through the feedback path (GH-2061)', () => {
  it('the room says desync, the line names the void and offers Report, and Report -> Send is a POST /api/feedback the Worker\'s schema accepts', async () => {
    const { sent, transport } = await injectDesync();
    expect(transport.status()).toEqual({ kind: 'desync', tick: 39 });
    expect(document.querySelector('.rl-net-status__text')?.textContent).toBe(`Desync at 0:02 in room ${CODE}. The match is void.`);
    const report = document.querySelector<HTMLButtonElement>('.rl-net-status [data-act="report"]');
    expect(report?.hidden).toBe(false);
    report?.click();
    // The Feedback form is up, a bug, already naming the room, the match time and the seat.
    expect(document.querySelector('.rl-feedback')).not.toBeNull();
    expect(document.querySelector<HTMLTextAreaElement>('.rl-feedback textarea')?.value).toBe(`Desync in room ${CODE} at 0:02 (seat 1)`);
    document.querySelector<HTMLButtonElement>('.rl-feedback__send')?.click();
    const note = await sent;
    expect(note.url).toBe('https://play.example.org/api/feedback');
    expect(note.parts).toEqual(['meta']);   // no replay, no picture
    expect(note.meta).toMatchObject({ v: 1, source: 'pause', category: 'bug', text: `Desync in room ${CODE} at 0:02 (seat 1)`, build: '0.122.0', map: 'tel_marum', tick: 39 });
    expect(validate(note.meta) ? [] : validate.errors).toEqual([]);
  });

  it('the report is anonymous: no contact, no tester, player or session id, and none of the match\'s usage figures', async () => {
    // A contact left in the draft by an earlier note must not ride along.
    holdDraft({ kind: 'idea', text: '', contact: 'dana@example.org' });
    const { sent } = await injectDesync();
    document.querySelector<HTMLButtonElement>('.rl-net-status [data-act="report"]')?.click();
    document.querySelector<HTMLButtonElement>('.rl-feedback__send')?.click();
    const { meta } = await sent;
    for (const k of ['contact', 'tester', 'player', 'session', 'mission']) expect(meta).not.toHaveProperty(k);
    const ctx = meta.context as Record<string, unknown>;
    for (const k of ['feed', 'force', 'camera', 'objectives', 'conduct', 'floor']) expect(ctx).not.toHaveProperty(k);
    expect(JSON.stringify(meta)).not.toMatch(/dana|Guest|inf_squad|0b0b0b0b|0c0c0c0c/);
    // What a desync needs is still there.
    expect(ctx).toMatchObject({ renderer: 'three', quality: 'high', route: '/free-play/tel_marum' });
  });

  it('the same session sends an ordinary note WITH its ids and figures, so the anonymity above is the handler\'s doing', async () => {
    let seen: Record<string, unknown> | null = null;
    const session = createFeedbackSession({
      env: { prod: true, hostname: 'play.example.org', query: new URLSearchParams('tester=dana'), storage: null },
      optedOut: false, build: '0.122.0', url: 'https://x.test/api/feedback',
      fetch: async (_u, init) => { seen = JSON.parse(await ((init.body as FormData).get('meta') as Blob).text()) as Record<string, unknown>; return new Response('{"ref":"r"}', { status: 201 }); },
      ids: () => ({ player: PLAYER, session: SESSION, tester: 'dana' }), now: () => 1,
    });
    await session.send({ source: 'pause', category: 'bug', text: 'x', where: { context: collectContext(input) } });
    expect(seen).toMatchObject({ tester: 'dana', player: PLAYER, session: SESSION });
    expect(seen).toHaveProperty('context.force');
  });
});
