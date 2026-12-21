/**
 * Report a player (GH-2911): the modal a PUBLIC match's pause menu and end panel open (the chat-safety design's §3.4, "the match pause
 * and end menus"). A reason from the server's fixed list, an optional note under the server's cap, and Send. What is sent is
 * `feedback/report.ts`'s, which names the other seat by its public id and the reporter by nothing; this module never sees an id.
 *
 * A `.rl-confirm`-family modal on `feedback-dialog.ts`'s skeleton: the scrim, `role=dialog` + `aria-modal`, opener focus captured and
 * restored, the focus trap, Escape and a scrim click to close, and a capture-phase guard that stops every key but Escape/Enter/Tab,
 * with a focused text field owning every key but Escape and Tab (D18). It registers with `closeOpenDialog()` (`trackOpenDialog`), so
 * `Router.unmount()` and `bootBattlefield`'s teardown take it down. Over the pause menu it is a `.rl-confirm`, so the menu's own Escape
 * stands aside while it is open. `close` is idempotent; a send that answers after it is ignored, and closing aborts it.
 *
 * Every string is `t()`; the other seat's name is player text and reaches the DOM through `textContent` only. No label table is
 * resolved at load: the reasons' words are read through `reportReasonLabel` at mount.
 */
import { t } from '../i18n/t';
import { isTextEntry } from '../input/keymap';
import type { SendResult } from '../feedback/client';
import { REPORT_NOTE_MAX, REPORT_REASONS, isReportReason, type ReportReason } from '../feedback/report';
import type { Disposer } from '../shell/router';
import { trackOpenDialog } from './confirm';
import { focusTrap } from './focus-trap';
import { panel } from './panel';

export interface ReportDialogDeps {
  /** The other seat's name as the match shows it (player text). */
  name: string;
  /** Sends the report (`FeedbackSession.report`, bound to the other seat's public id by the caller). */
  send(reason: ReportReason, note: string, signal: AbortSignal): Promise<SendResult>;
}

/** A reason's words, read when asked (never at module load). */
export const reportReasonLabel = (r: ReportReason): string => t(`report.reason.${r}`);

/** The one line a send's answer is shown as; null for an aborted send (the dialog is gone). */
export function reportResultLine(r: SendResult): string | null {
  switch (r.kind) {
    case 'sent': return t('report.sent');
    case 'dry-run': return t('report.dryRun');
    case 'closed': return t('report.closed');
    case 'busy': return t('report.busy');
    case 'failed': return t('report.failed');
    case 'aborted': return null;
  }
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

export function reportDialog(host: HTMLElement, deps: ReportDialogDeps): { close: Disposer } {
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const scrim = el('div', 'rl-confirm rl-report-dialog');
  scrim.setAttribute('role', 'dialog');
  scrim.setAttribute('aria-modal', 'true');
  const p = panel({ rank: 'inspect', title: t('report.title') });
  p.el.classList.add('rl-confirm__panel', 'rl-report-dialog__panel');
  const disposeTrap = focusTrap(p.el);
  const uid = Math.random().toString(36).slice(2, 8);

  p.body.appendChild(el('p', 'rl-confirm__body rl-report-dialog__lead', t('report.lead', { name: deps.name })));

  const reasons = el('fieldset', 'rl-report-dialog__reasons');
  reasons.appendChild(el('legend', 'rl-feedback__label', t('report.reason.label')));
  const radios = REPORT_REASONS.map((r) => {
    const row = el('label', 'rl-feedback__check');
    const box = el('input', '');
    box.type = 'radio';
    box.name = `rl-report-reason-${uid}`;
    box.value = r;
    row.append(box, document.createTextNode(` ${reportReasonLabel(r)}`));
    reasons.appendChild(row);
    return box;
  });
  p.body.appendChild(reasons);

  const noteRow = el('p', 'rl-feedback__label');
  const noteLabel = el('label', '', t('report.note.label'));
  const note = el('textarea', 'rl-feedback__text rl-report-dialog__note');
  note.id = `rl-report-note-${uid}`;
  noteLabel.htmlFor = note.id;
  // The server's cap is in code points and `maxLength` counts UTF-16 units, so this never lets through more than the cap;
  // `buildReport` clips by code point as well.
  note.maxLength = REPORT_NOTE_MAX;
  note.rows = 4;
  noteRow.appendChild(noteLabel);
  p.body.append(noteRow, note);

  p.body.appendChild(el('p', 'rl-settings__hint rl-report-dialog__who', t('report.who')));

  const status = el('p', 'rl-report-dialog__status');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  p.body.appendChild(status);

  const row = el('div', 'rl-confirm__row');
  const cancel = el('button', 'rl-btn rl-confirm__no', t('confirm.cancel'));
  cancel.type = 'button';
  const send = el('button', 'rl-btn rl-confirm__yes rl-report-dialog__send', t('report.send'));
  send.type = 'button';
  send.disabled = true;
  row.append(cancel, send);
  p.body.appendChild(row);

  const chosen = (): ReportReason | null => {
    const v = radios.find((b) => b.checked)?.value;
    return isReportReason(v) ? v : null;
  };
  let sending = false;
  let sent = false;
  const paintSend = (): void => {
    send.disabled = sending || sent || chosen() === null;
  };
  for (const b of radios) b.addEventListener('change', paintSend);

  let closed = false;
  let inflight: AbortController | null = null;
  const close = (): void => {
    if (closed) return;
    closed = true;
    release();
    inflight?.abort();
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('keydown', onCaptureKey, true);
    disposeTrap();
    scrim.remove();
    opener?.focus();
  };
  const release = trackOpenDialog(close);

  send.addEventListener('click', () => {
    const reason = chosen();
    if (reason === null || sending || sent) return;
    sending = true;
    paintSend();
    status.textContent = t('report.sending');
    const ctl = new AbortController();
    inflight = ctl;
    void deps.send(reason, note.value, ctl.signal).then(
      (r) => {
        if (closed) return;
        inflight = null;
        sending = false;
        const line = reportResultLine(r);
        if (line !== null) status.textContent = line;
        if (r.kind === 'sent' || r.kind === 'dry-run') {
          // Done: the form stands down and Cancel becomes Close.
          sent = true;
          for (const b of radios) b.disabled = true;
          note.disabled = true;
          cancel.textContent = t('report.close');
          cancel.focus();
        }
        paintSend();
      },
      () => {
        if (closed) return;
        inflight = null;
        sending = false;
        status.textContent = t('report.failed');
        paintSend();
      },
    );
  });
  cancel.addEventListener('click', () => close());

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') close();
  };
  const onCaptureKey = (e: KeyboardEvent): void => {
    if (isTextEntry(e.target) && e.key !== 'Escape' && e.key !== 'Tab') {
      e.stopPropagation();
      return;
    }
    if (e.key === 'Escape' || e.key === 'Enter' || e.key === 'Tab') return;
    e.stopPropagation();
  };
  scrim.addEventListener('click', (e) => {
    if (e.target === scrim) close();
  });
  window.addEventListener('keydown', onKey);
  window.addEventListener('keydown', onCaptureKey, true);

  scrim.appendChild(p.el);
  host.appendChild(scrim);
  radios[0]?.focus();
  return { close };
}
