// @vitest-environment jsdom
//
// GH-2061 (B5): an injected desync ends in a REPORT through the feedback path. The whole chain, with only the network faked: the room's
// `desync` message reaches a real `WsTransport`, the status line shows "Desync at ... The match is void." with its Report button, the
// button's handler writes the draft and opens the pause menu's Feedback form, Send builds the note through the real feedback session, and
// the note leaves as POST /api/feedback in the Worker's own multipart shape -- validated here against `feedback.schema.json`, the file the
// Worker's `feedback-meta.ts` is pinned to. The report is anonymous: no contact, no ids, none of the match's usage figures.
//
// The form is anonymous in what it SHOWS as well as in what it sends: no contact field, no "Sent as tester" line (`desyncFeedback`), and the
// player's saved draft contact is neither carried nor erased. Each of those is paired with the ordinary form, which still shows and sends them.
// Falsified (commit message): `desyncReporter` doing nothing, `desyncNote` sending the ordinary note, `desyncFeedback` keeping the tester `who`
// or the contact field, and a draft that blanks the saved contact each turn one of these tests red. A `desyncNote` that re-sends a contact is
// NOT caught here while the field stays hidden (nothing is typed to send): `desync-report.test.ts` calls `desyncNote` with a contact directly.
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
import { desyncFeedback, desyncNote, desyncReporter } from './desync-report';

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

/** `body`: EVERY part of the multipart request as text, so "never on the wire" is asked of the whole body and not of `meta` alone. */
interface Sent { url: string; meta: Record<string, unknown>; parts: string[]; body: string }

const SAVED_CONTACT = 'dana@example.org';

/** The session a note is sent through; `tester` makes the player a labelled tester, otherwise they are anyone (a session id alone). */
function sessionFor(tester: boolean, fetch: (url: string, init: RequestInit) => Promise<Response>): ReturnType<typeof createFeedbackSession> {
  return createFeedbackSession({
    env: { prod: true, hostname: 'play.example.org', query: new URLSearchParams(tester ? 'tester=dana' : ''), storage: null },
    optedOut: false, build: '0.122.0', commit: '293ef4b1', url: 'https://play.example.org/api/feedback',
    fetch, ids: () => ({ player: PLAYER, session: SESSION, ...(tester ? { tester: 'dana' } : {}) }), now: () => 1_700_000_000_000,
  });
}
const where = () => ({ context: collectContext(input), map: 'tel_marum', tick: 39 });
/** The ordinary pause menu on its Feedback tab: what `main.ts` offers outside a desync, its send being the ordinary note's. */
function openMenu(feedback: NonNullable<Parameters<typeof pauseMenu>[1]['feedback']>): void {
  pauseMenu(document.body, {
    objectives: () => [], paysCredits: false, onResume: () => {}, onRestart: () => {}, onQuit: () => {},
    settings: { get: () => DEFAULT_SETTINGS, set: () => {}, fullscreen: null, audio: null, locales: LOCALES, keymap: null, build: '0.122.0', commit: '', onChange: () => () => {} },
    build: '0.122.0', isPanKey: () => false, openOn: 'feedback', feedback,
  });
}
/** A fetch that records the request, whole. */
function recorder(): { fetch: (url: string, init: RequestInit) => Promise<Response>; sent: Promise<Sent> } {
  let resolveSent: (s: Sent) => void = () => {};
  const sent = new Promise<Sent>((r) => { resolveSent = r; });
  const fetch = vi.fn(async (url: string, init: RequestInit) => {
    const form = init.body as FormData;
    const texts: string[] = [];
    for (const [k, v] of form.entries()) texts.push(`${k}=${typeof v === 'string' ? v : await v.text()}`);
    resolveSent({ url, meta: JSON.parse(await (form.get('meta') as Blob).text()) as Record<string, unknown>, parts: [...form.keys()], body: texts.join('\n') });
    return new Response(JSON.stringify({ ref: 'FB-1' }), { status: 201 });
  });
  return { fetch, sent };
}
/** The ordinary form's feedback deps, as `main.ts` builds them: `who` from the session, and the contact the player typed sent with the note. */
const ordinaryDeps = (session: ReturnType<typeof createFeedbackSession>): NonNullable<Parameters<typeof pauseMenu>[1]['feedback']> => ({
  who: session.who, build: session.build, storage: null,
  send: (sub, signal) => session.send({ source: 'pause', category: sub.kind, text: sub.text, ...(sub.contact === undefined ? {} : { contact: sub.contact }), where: where(), shot: sub.shot, replay: sub.replay }, { signal }),
});

/** The room: a transport that has just been told of a desync at tick 39, and the machinery `main.ts` wires around it. */
async function injectDesync(opts: { tester?: boolean } = {}): Promise<{ sent: Promise<Sent>; line: NetStatusLine; transport: WsTransport }> {
  const sock = fakeSocket();
  const transport = new WsTransport(() => sock, 'tkt', 'b', { onStart: () => {} });
  sock.onopen?.({});
  sock.recv({ t: 'start', config: CONFIG });
  const { fetch, sent } = recorder();
  // A tester by default, so a note that is NOT anonymous would carry the tester label, the player id and the session id.
  const session = sessionFor(opts.tester ?? true, fetch);
  const openReport = (): void => openMenu(desyncFeedback(ordinaryDeps(session), (sub, signal) => session.send(desyncNote(sub, where()), { signal })) ?? ordinaryDeps(session));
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
    holdDraft({ kind: 'idea', text: '', contact: SAVED_CONTACT });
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

  // GH-2061 review F1/F2: a non-tester with a contact saved from an earlier note.
  it('a non-tester\'s desync form has no contact field, and the contact saved in their draft is on no part of the request', async () => {
    holdDraft({ kind: 'idea', text: '', contact: SAVED_CONTACT });
    const { sent } = await injectDesync({ tester: false });
    document.querySelector<HTMLButtonElement>('.rl-net-status [data-act="report"]')?.click();
    expect(document.querySelector('.rl-feedback')).not.toBeNull();
    expect(document.querySelector('.rl-feedback__contact')).toBeNull();
    expect(document.querySelector('.rl-feedback')?.textContent).not.toMatch(/reach you|E-mail or Discord/);
    document.querySelector<HTMLButtonElement>('.rl-feedback__send')?.click();
    const note = await sent;
    expect(note.meta).not.toHaveProperty('contact');
    expect(note.body).not.toContain(SAVED_CONTACT);
    expect(note.body).not.toMatch(/dana/);
    // Anyone, not a tester: the session id alone is the ordinary note's, and the report sends none.
    expect(note.meta).not.toHaveProperty('session');
  });

  it('the control: the ORDINARY form for the same non-tester shows the contact field, takes what they type, and sends it', async () => {
    const { fetch, sent } = recorder();
    openMenu(ordinaryDeps(sessionFor(false, fetch)));
    const field = document.querySelector<HTMLInputElement>('.rl-feedback__contact');
    expect(field).not.toBeNull();
    field!.value = SAVED_CONTACT;
    field!.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector<HTMLButtonElement>('.rl-feedback__kind[data-kind="bug"]')?.click();
    const text = document.querySelector<HTMLTextAreaElement>('.rl-feedback textarea')!;
    text.value = 'The squad walked to the far wall.';
    text.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector<HTMLButtonElement>('.rl-feedback__send')?.click();
    expect((await sent).meta).toMatchObject({ contact: SAVED_CONTACT });
  });

  it('a tester\'s desync form says "Sent anonymously", never "Sent as tester", and its "what else is sent" is the desync\'s own', async () => {
    await injectDesync({ tester: true });
    document.querySelector<HTMLButtonElement>('.rl-net-status [data-act="report"]')?.click();
    const who = document.querySelector('.rl-feedback__who')?.textContent ?? '';
    expect(who).toContain('Sent anonymously');
    expect(who).not.toMatch(/Sent as tester|dana/);
    const details = document.querySelector('.rl-feedback__details p')?.textContent ?? '';
    expect(details).toContain('the room code');
    expect(details).not.toMatch(/objectives|Conduct|feed/);
  });

  it('the control: the ORDINARY form for a tester says "Sent as tester"', () => {
    openMenu(ordinaryDeps(sessionFor(true, recorder().fetch)));
    expect(document.querySelector('.rl-feedback__who')?.textContent).toContain('Sent as tester');
    expect(document.querySelector('.rl-feedback__details p')?.textContent).toMatch(/objectives/);
  });

  // The saved draft contact is the player's, for their NEXT ordinary note.
  it('Report leaves the saved draft contact intact, before and after the report is sent', async () => {
    holdDraft({ kind: 'idea', text: '', contact: SAVED_CONTACT });
    const { sent } = await injectDesync({ tester: false });
    document.querySelector<HTMLButtonElement>('.rl-net-status [data-act="report"]')?.click();
    expect(readDraft(null).contact).toBe(SAVED_CONTACT);
    document.querySelector<HTMLButtonElement>('.rl-feedback__send')?.click();
    await sent;
    await vi.waitFor(() => expect(document.querySelector('.rl-feedback__result')?.hasAttribute('hidden')).toBe(false));
    expect(readDraft(null).contact).toBe(SAVED_CONTACT);
    expect(readDraft(null).text).toBe('');   // the report itself is spent
  });
});
