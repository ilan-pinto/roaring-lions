// @vitest-environment jsdom
// Report a player (GH-2911): the dialog's reason list, its note cap, the lines its answers become, and its teardown under the
// disposer contract (`closeOpenDialog()`, Escape, Cancel: the scrim and every window listener go).
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SendResult } from '../feedback/client';
import { closeOpenDialog, isDialogOpen } from './confirm';
import { reportDialog, reportResultLine } from './report-dialog';
import { t } from '../i18n/t';

afterEach(() => {
  closeOpenDialog();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const sender = (r: SendResult = { kind: 'sent', ref: 'FB-0001' }) => vi.fn<(reason: string, note: string, signal: AbortSignal) => Promise<SendResult>>(async () => r);
const radios = (): HTMLInputElement[] => [...document.querySelectorAll<HTMLInputElement>('.rl-report-dialog input[type="radio"]')];
const sendBtn = (): HTMLButtonElement => document.querySelector<HTMLButtonElement>('.rl-report-dialog__send')!;
const note = (): HTMLTextAreaElement => document.querySelector<HTMLTextAreaElement>('.rl-report-dialog__note')!;
const status = (): string => document.querySelector('.rl-report-dialog__status')?.textContent ?? '';
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const pick = (value: string): void => {
  const b = radios().find((x) => x.value === value)!;
  b.checked = true;
  b.dispatchEvent(new Event('change'));
};

describe('reportDialog (GH-2911)', () => {
  it('is a modal naming the other player as text, with the three reasons and nothing chosen', () => {
    reportDialog(document.body, { name: '<b>Bo</b> · K7Q2M4XA', send: sender() });
    const dlg = document.querySelector('.rl-report-dialog');
    expect(dlg?.getAttribute('role')).toBe('dialog');
    expect(isDialogOpen()).toBe(true);
    expect(dlg?.querySelector('.rl-report-dialog__lead')?.textContent).toBe('Report <b>Bo</b> · K7Q2M4XA to the Roaring Lions team.');
    expect(dlg?.querySelector('b')).toBeNull();
    expect(radios().map((r) => [r.value, r.parentElement?.textContent?.trim()])).toEqual([
      ['cheating', 'Cheating'], ['abuse', 'Abuse or harassment'], ['other', 'Something else'],
    ]);
    expect(radios().some((r) => r.checked)).toBe(false);
  });

  it('(c) Send waits for a reason, then sends the chosen reason and the note; the note field holds the server\'s cap', async () => {
    const send = sender();
    reportDialog(document.body, { name: 'Bo', send });
    expect(note().maxLength).toBe(2000);
    expect(sendBtn().disabled).toBe(true);
    sendBtn().click();
    expect(send).not.toHaveBeenCalled();
    pick('abuse');
    expect(sendBtn().disabled).toBe(false);
    note().value = 'called me names in quick chat';
    sendBtn().click();
    expect(status()).toBe('Sending…');
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0].slice(0, 2)).toEqual(['abuse', 'called me names in quick chat']);
    expect(status()).toBe('Report sent. Thank you: the team reads every one.');
    // Sent: the form stands down and Cancel reads Close.
    expect(sendBtn().disabled).toBe(true);
    expect(document.querySelector('.rl-confirm__no')?.textContent).toBe('Close');
  });

  it('(c) a reason value that is not on the list is never sent', async () => {
    const send = sender();
    reportDialog(document.body, { name: 'Bo', send });
    const b = radios()[0];
    b.value = 'spam';
    b.checked = true;
    b.dispatchEvent(new Event('change'));
    expect(sendBtn().disabled).toBe(true);
    sendBtn().click();
    await flush();
    expect(send).not.toHaveBeenCalled();
  });

  it('every refusal is one plain line, and the form stays to try again', async () => {
    expect(reportResultLine({ kind: 'busy', retryAfter: 60 })).toBe('Too many reports in a short while. Try again later.');
    expect(reportResultLine({ kind: 'closed' })).toBe('Reports are closed right now. Try again later.');
    expect(reportResultLine({ kind: 'failed', status: null })).toBe('The report could not be sent. Check your connection and try again.');
    // Review N3: an answer the server gave (an origin 403, a 400 or 413, a 503) is a neutral line, never "check your connection".
    for (const status of [400, 403, 413, 503]) expect([status, reportResultLine({ kind: 'failed', status })]).toEqual([status, 'The report could not be sent.']);
    expect(reportResultLine({ kind: 'dry-run' })).toBe('This build does not send reports, so nothing left this machine.');
    expect(reportResultLine({ kind: 'aborted' })).toBeNull();
    reportDialog(document.body, { name: 'Bo', send: sender({ kind: 'busy', retryAfter: 60 }) });
    pick('cheating');
    sendBtn().click();
    await flush();
    expect(status()).toBe('Too many reports in a short while. Try again later.');
    expect(sendBtn().disabled).toBe(false);
  });

  it('(d) closeOpenDialog takes it down, listeners and all, and is idempotent with close', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const { close } = reportDialog(document.body, { name: 'Bo', send: sender() });
    const keyAdds = add.mock.calls.filter((c) => c[0] === 'keydown');
    expect(keyAdds.length).toBe(3); // Escape, the capture guard, the focus trap
    closeOpenDialog();
    expect(document.querySelector('.rl-report-dialog')).toBeNull();
    expect(isDialogOpen()).toBe(false);
    const keyRemoves = remove.mock.calls.filter((c) => c[0] === 'keydown');
    for (const [, fn] of keyAdds) expect(keyRemoves.some(([, g]) => g === fn)).toBe(true);
    close();
    expect(remove.mock.calls.filter((c) => c[0] === 'keydown').length).toBe(keyRemoves.length);
  });

  it('(d) Escape and Cancel close it; a send still out when it closes still lands (review N2) and its answer is ignored', async () => {
    reportDialog(document.body, { name: 'Bo', send: sender() });
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(document.querySelector('.rl-report-dialog')).toBeNull();

    reportDialog(document.body, { name: 'Bo', send: sender() });
    document.querySelector<HTMLButtonElement>('.rl-confirm__no')!.click();
    expect(document.querySelector('.rl-report-dialog')).toBeNull();

    let answer: (r: SendResult) => void = () => {};
    let seen: AbortSignal | null = null;
    const host = document.createElement('div');
    document.body.appendChild(host);
    const screen = new AbortController();
    reportDialog(host, { name: 'Bo', signal: screen.signal, send: (_r, _n, signal) => { seen = signal; return new Promise((res) => { answer = res; }); } });
    pick('other');
    sendBtn().click();
    // The match's end closes every dialog: the report on its way is NOT aborted.
    closeOpenDialog();
    expect(host.childElementCount).toBe(0);
    expect((seen as AbortSignal | null)?.aborted).toBe(false);
    answer({ kind: 'sent', ref: 'FB-1' });
    await flush();
    expect(host.childElementCount).toBe(0);
  });

  it('(d) the screen\'s signal (its unmount) aborts a send still out, whether or not the dialog is still open', async () => {
    let seen: AbortSignal | null = null;
    const screen = new AbortController();
    reportDialog(document.body, { name: 'Bo', signal: screen.signal, send: (_r, _n, signal) => { seen = signal; return new Promise(() => {}); } });
    pick('abuse');
    sendBtn().click();
    expect((seen as AbortSignal | null)?.aborted).toBe(false);
    screen.abort();
    expect((seen as AbortSignal | null)?.aborted).toBe(true);
    closeOpenDialog();
    // And a dialog closed first is still aborted by the unmount that follows it.
    const later = new AbortController();
    reportDialog(document.body, { name: 'Bo', signal: later.signal, send: (_r, _n, signal) => { seen = signal; return new Promise(() => {}); } });
    pick('other');
    sendBtn().click();
    closeOpenDialog();
    later.abort();
    expect((seen as AbortSignal | null)?.aborted).toBe(true);
  });

  it('(d) a key typed in the note reaches the note and nothing else; any other key is held from the game', () => {
    const game = vi.fn();
    window.addEventListener('keydown', game);
    try {
      reportDialog(document.body, { name: 'Bo', send: sender() });
      note().dispatchEvent(new KeyboardEvent('keydown', { key: 'w', bubbles: true }));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', bubbles: true }));
      expect(game).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('keydown', game);
    }
  });
});

// GH-2249: the chat's Report opens this one dialog with the lines it carries; a stored report mutes the reported seat.
describe('reportDialog with chat lines (GH-2249)', () => {
  const sends = (): HTMLDetailsElement | null => document.querySelector<HTMLDetailsElement>('.rl-report-dialog__sends');
  const items = (): string[] => [...document.querySelectorAll('.rl-report-dialog__lines li')].map((li) => li.textContent ?? '');

  it('with no lines (the pause menu, the end panel) there is no "What is sent" at all', () => {
    reportDialog(document.body, { name: 'Bo', send: sender() });
    expect(sends()).toBeNull();
    reportDialog(document.body, { name: 'Bo', send: sender(), lines: { preview: [], dropped: 0 } });
    expect(sends()).toBeNull();
  });

  it('lists the lines as player text, whose each is, a hidden one as hidden, and says how many older ones were left out', () => {
    reportDialog(document.body, {
      name: '<i>Bo</i>',
      ownName: 'Me',
      lines: { preview: [{ by: 'reported', shown: '<b>rude</b>' }, { by: 'reporter', shown: 'stop' }, { by: 'reported', shown: null }], dropped: 2 },
      send: sender(),
    });
    expect(sends()?.open).toBe(false);
    expect(sends()?.querySelector('summary')?.textContent).toBe(t('report.sends.summary', { n: 3 }));
    expect(items()).toEqual([
      t('net.chat.line', { name: '<i>Bo</i>', text: '<b>rude</b>' }),
      t('net.chat.line', { name: 'Me', text: 'stop' }),
      t('report.line.hidden', { name: '<i>Bo</i>' }),
    ]);
    expect(document.querySelector('.rl-report-dialog__lines b, .rl-report-dialog__lines i')).toBeNull();
    expect(sends()?.textContent).toContain(t('report.sends.trimmed', { n: 2 }));
    expect(sends()?.textContent).toContain(t('report.sends.body'));
  });

  it('in the shipped words: the summary counts the lines, a hidden one says so, and the trim names how many', () => {
    reportDialog(document.body, { name: 'Bo', ownName: 'Me', lines: { preview: [{ by: 'reported', shown: 'hi' }, { by: 'reported', shown: null }], dropped: 1 }, send: sender() });
    expect(sends()?.querySelector('summary')?.textContent).toBe('What is sent (2 messages)');
    expect(items()).toEqual(['Bo: hi', 'Bo: [hidden by your word filter; still sent]']);
    expect(sends()?.textContent).toContain('The oldest message is left out so the report fits.');    // One report per match (GH-2920 part 2): every entry's sent state, in the shipped words.
    expect(t('report.done')).toBe('Report sent');
  });

  it('says nothing of trimming when nothing was left out', () => {
    reportDialog(document.body, { name: 'Bo', lines: { preview: [{ by: 'reported', shown: 'x' }], dropped: 0 }, send: sender() });
    expect(sends()?.textContent).not.toContain(t('report.sends.trimmed', { n: 0 }));
    expect(sends()?.querySelectorAll('p').length).toBe(1);
  });

  it('a report the server stored mutes once (onSent); a dry run, a closed switch, a refusal and a failure do not', async () => {
    for (const r of [{ kind: 'dry-run' }, { kind: 'closed' }, { kind: 'busy' }, { kind: 'failed', status: 400 }, { kind: 'failed', status: null }] as SendResult[]) {
      const onSent = vi.fn();
      reportDialog(document.body, { name: 'Bo', send: sender(r), onSent });
      pick('abuse');
      sendBtn().click();
      await flush();
      expect(onSent, r.kind).not.toHaveBeenCalled();
      closeOpenDialog();
    }
    const onSent = vi.fn();
    reportDialog(document.body, { name: 'Bo', send: sender(), onSent });
    pick('abuse');
    sendBtn().click();
    await flush();
    expect(onSent).toHaveBeenCalledTimes(1);
  });

  it('focus returns to the opener, or, when a stored report has disabled it, to the first control beside it that can take it', () => {
    const row = document.createElement('div');
    const other = document.createElement('button');
    const opener = document.createElement('button');
    row.append(other, opener);
    document.body.appendChild(row);
    opener.focus();
    let d = reportDialog(document.body, { name: 'Bo', send: sender() });
    d.close();
    expect(document.activeElement).toBe(opener);
    opener.focus();
    d = reportDialog(document.body, { name: 'Bo', send: sender() });
    opener.disabled = true;
    d.close();
    expect(document.activeElement).toBe(other);
  });

  it('the mute holds when the dialog was closed before the answer came (the match ended over it)', async () => {
    let answer: (r: SendResult) => void = () => undefined;
    const onSent = vi.fn();
    reportDialog(document.body, { name: 'Bo', send: () => new Promise<SendResult>((res) => { answer = res; }), onSent });
    pick('abuse');
    sendBtn().click();
    closeOpenDialog();
    answer({ kind: 'sent', ref: 'FB-0002' });
    await flush();
    expect(onSent).toHaveBeenCalledTimes(1);
  });
});
