import { describe, expect, it } from 'vitest';
import { EMPTY_DRAFT } from '../feedback/draft';
import { TEXT_MAX } from '../feedback/meta';
import { t } from '../i18n/t';
import { desyncNote, desyncReportDraft } from './desync-report';

const LINE = 'Desync in room TESTAB at 0:02 (seat 1)';

// N1b task 11 (R-B13, R-B16): a desync's Report prefills the pause menu's
// feedback form through the existing draft, as a bug, with no replay -- the
// room has already written the evidence to D1 (`match_desync`).
describe('desyncReportDraft', () => {
  it('the catalogue line names the room, the match time and the seat, in player wording (no tick)', () => {
    expect(t('net.desync.draft', { code: 'TESTAB', time: '0:02', seat: 1 })).toBe(LINE);
  });
  it('an empty draft becomes a bug report that names the room', () => {
    expect(desyncReportDraft(EMPTY_DRAFT, LINE)).toEqual({ kind: 'bug', text: LINE, contact: '' });
  });
  it('keeps what the player had already written, below the line, and leaves the saved contact in the draft for their next ordinary note (GH-2061)', () => {
    const d = desyncReportDraft({ kind: 'idea', text: 'More maps please', contact: 'dana@example.org' }, LINE);
    expect(d).toEqual({ kind: 'bug', text: `${LINE}\n\nMore maps please`, contact: 'dana@example.org' });
  });
  it('a second Report does not write the line twice', () => {
    const once = desyncReportDraft(EMPTY_DRAFT, LINE);
    expect(desyncReportDraft({ ...once, text: `${once.text}\nunits jumped` }, LINE).text).toBe(`${LINE}\nunits jumped`);
  });
  it('stays inside the form cap', () => {
    const d = desyncReportDraft({ kind: null, text: 'x'.repeat(TEXT_MAX), contact: '' }, LINE);
    expect([...d.text].length).toBe(TEXT_MAX);
    expect(d.text.startsWith(LINE)).toBe(true);
  });
});

describe('desyncNote', () => {
  const where = { context: { build: 'b', feed: [{ t: 1, line: 'x' }] } } as unknown as Parameters<typeof desyncNote>[1];
  it('never carries a contact, even when the submission it is handed has one (GH-2061 review)', () => {
    // A typed contact is not part of the submission type: this is what a form that wrongly offered the field would hand over.
    const typed = { kind: 'bug' as const, text: 'units jumped', shot: null, contact: 'dana@example.org' };
    const note = desyncNote(typed, where);
    expect(note).not.toHaveProperty('contact');
    expect(JSON.stringify(note)).not.toContain('dana@example.org');
    expect(note).toMatchObject({ source: 'pause', category: 'bug', text: 'units jumped', anonymous: true, replay: null });
  });
});
