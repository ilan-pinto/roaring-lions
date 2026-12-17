/**
 * "File as GitHub issue" (GH-464, spec §5.4, D11): a prefilled
 * `issues/new?title=…&body=…&labels=…` URL the lead opens, reads, edits and
 * submits. No token exists anywhere; nothing is posted by the Worker.
 *
 * The repository is public, so this function is the privacy boundary and is
 * kept pure so every rule below is a unit test:
 * - the tester label, contact, player id and session id are never written,
 *   and if a player typed any of them into a field that IS written (the note,
 *   a context string), the occurrence is replaced by `[redacted]`; e-mail
 *   addresses are replaced too;
 * - the note sits in a fenced `text` block whose fence is longer than any
 *   backtick run inside it, so it cannot @-mention, auto-link, close the fence
 *   or load a remote image when GitHub renders it;
 * - every other client-supplied value outside the fence is reduced to a plain
 *   character set (no `@`, `<`, `[`, `!`, `|`, backtick), so it cannot either;
 * - the whole URL stays under ISSUE_URL_MAX characters: the note is cut, with
 *   a pointer to the private /stats detail page, never the URL.
 */
import { feedbackRef } from './feedback-meta';

export const ISSUE_NEW_URL = 'https://github.com/ilan-pinto/roaring-lions/issues/new';
/** GitHub answers 414 somewhere past 8 KB of URL; stay well inside it. */
export const ISSUE_URL_MAX = 7000;
const TITLE_SNIPPET = 60;
const TICKS_PER_SECOND = 20;
/** The longest raw client value that is redacted and written: over three times the longest row (160). A longer one reads
 *  TOO_LONG, never cut (GH-2615: a cut can leave a secret's prefix). The patterns are linear since GH-2592; the cap stays. */
const CLEAN_RAW_MAX = 512;
const TOO_LONG = '(too long)';

export interface IssueInput {
  id: number;
  category: string;
  rating: number | null;
  text: string;
  mission: string | null;
  tick: number | null;
  build: string;
  commit: string | null;
  context: Record<string, unknown>;
  hasReplay: boolean;
  /** Never written. Passed in only so a copy typed into the note can be redacted. */
  tester: string | null;
  contact: string | null;
  player: string | null;
  session: string | null;
}

export interface IssueLink {
  url: string;
  title: string;
  body: string;
  /** True when the note was cut to fit the URL. */
  truncated: boolean;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const REDACTED = '[redacted]';
/** One e-mail character, or a whole `[redacted]` (the secrets are replaced first, so an address may already hold one). */
const E = String.raw`(?:\[redacted\]|[^\s@<>()[\]])+`;
/** GH-2592: a match starts only where a run of e-mail characters starts: at the text's start or after a character `E` does
 *  not take. Without it the engine tried every position of a long run with no address, each to the run's end: quadratic,
 *  8.65 ms for the worst whole link. A match that started inside a run would have started at the run's start anyway (every
 *  character before it is an `E` character), so nothing the pattern took before is lost. */
const START = String.raw`(?<![^\s@<>()[\]])`;
/** The at sign as written, percent-encoded, or spelled out in brackets: `(at)`, `[at]`, `{at}`, `<at>` (GH-2592). A
 *  fullwidth or small at sign is folded to `@` by the decomposition before this runs. */
const AT = String.raw`(?:@|%40|\s*[([{<]\s*at\s*[)\]}>]\s*)`;
const EMAIL = new RegExp(`${START}${E}${AT}${E}\\.${E}`, 'gi');
/** GH-2592: an address with its at sign dropped or written as the word `at`, recognised by a common mail provider's domain
 *  (`danacohen gmail.com`, `dana.cohen at outlook.co.il`, `kimgmail.com`). A closed list, so an ordinary domain in a note
 *  stays. It takes the word before the domain whatever it is: `from gmail.com` reads `[redacted]`, which a privacy
 *  boundary accepts. */
const PROVIDERS = 'gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|aol|protonmail|proton|gmx|yandex|walla|zoho|fastmail|tutanota';
const DROPPED_AT = new RegExp(`${START}${E}\\s*(?:at\\s+)?(?:${PROVIDERS})\\.[a-z]{2,}(?:\\.[a-z]{2,})?(?![a-z])`, 'gi');

/** Compatibility decomposition: an accent becomes its letter plus a combining mark, and a fullwidth letter or at sign its
 *  plain form. */
const decompose = (s: string): string => s.normalize('NFKD');

/** A private value as a pattern over decomposed text (GH-2592): its letters and digits in order, any case, each followed by
 *  any combining marks (`José` matches `Jose`, and `José` typed decomposed), with any run of other characters, or none,
 *  between its letter-and-digit runs (`dana#7` matches `dana_7` and `dana7`; `Dana Cohen` matches `Dana<Cohen`; a mark in
 *  the value splits a run, which only widens what it matches). The
 *  separator takes no letter, digit or mark, so no two parts of the pattern compete for one character and a failed try
 *  costs no more than the characters it read. A value with under three letters and digits is matched as written. */
function secretPattern(value: string): RegExp | null {
  const v = value.trim();
  if (v.length < 3) return null;
  const tokens = decompose(v).split(/[^\p{L}\p{N}]+/u).filter((t) => t !== '');
  if (tokens.join('').length < 3) return new RegExp(escapeRe(decompose(v)), 'giu');
  const token = (t: string): string => [...t].map((ch) => `${escapeRe(ch)}\\p{M}*`).join('');
  return new RegExp(tokens.map(token).join(String.raw`[^\p{L}\p{N}\p{M}]*`), 'giu');
}

/** Removes the private values (and e-mail addresses) from free text. Values
 *  under three characters are not matched -- they would shred ordinary words
 *  -- and are protected by never being written instead. The private values go
 *  FIRST (GH-2615): the e-mail pattern takes in `,` and `.`, so run first it ate
 *  the first word of a private value written right after an address and left the
 *  rest standing (`dana@x.io,Dana Cohen` kept `Cohen`). An address that holds a
 *  private value is still taken whole, because the pattern reads `[redacted]` as
 *  part of an address (`dana_k@mail.org` for the tester `dana_k`). GH-2592: the
 *  text is matched decomposed and returned composed (NFC), so a compatibility
 *  character (a fullwidth letter, a ligature) is written in its plain form. */
export function redact(s: string, secrets: (string | null)[]): string {
  let out = decompose(s);
  for (const v of secrets) {
    const re = v === null ? null : secretPattern(v);
    if (re !== null) out = out.replace(re, REDACTED);
  }
  return out.replace(EMAIL, REDACTED).replace(DROPPED_AT, REDACTED).normalize('NFC');
}

/** A client value as text: a string as it is, a finite number as its digits, anything else as nothing. */
const asText = (x: unknown): string => (typeof x === 'string' ? x : typeof x === 'number' && Number.isFinite(x) ? String(x) : '');

/** A context value reduced to characters with no meaning in GitHub markdown. */
function plain(s: string, max = 160): string {
  const cleaned = s
    .replace(/[^A-Za-z0-9 _.,:;()/+=-]/g, ' ')
    .replace(/\s+/g, ' ')
    // GH-2592: GitHub autolinks `scheme://` and a leading `www.` outside the fence; a space in each stops it.
    .replace(/:\/\//g, ': //')
    .replace(/\bwww\./gi, 'www .')
    .trim();
  return [...cleaned].slice(0, max).join('');
}

const clock = (tick: number): string => {
  const s = Math.floor(tick / TICKS_PER_SECOND);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function fence(note: string): string {
  const longest = Math.max(0, ...[...note.matchAll(/`+/g)].map((m) => m[0].length));
  const f = '`'.repeat(Math.max(3, longest + 1));
  return `${f}text\n${note}\n${f}`;
}

function title(id: number, note: string, category: string, rating: number | null, mission: string): string {
  // eslint-disable-next-line no-control-regex -- stripping control characters is the point
  const line = note.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();
  if (line === '') return `Feedback ${feedbackRef(id)}: rated ${rating ?? '?'}/5 on ${mission}`;
  const cps = [...line];
  const snippet = cps.length > TITLE_SNIPPET ? `${cps.slice(0, TITLE_SNIPPET).join('').trimEnd()}…` : line;
  return `Feedback ${feedbackRef(id)}: ${category === 'rating' ? `rated ${rating ?? '?'}/5, ` : ''}${snippet}`;
}

/** Builds the prefilled issue. `origin` is the deployed site's own origin,
 *  for the link back to the private detail page. */
export function buildIssueLink(r: IssueInput, origin: string): IssueLink {
  const secrets = [r.tester, r.contact, r.player, r.session];
  // Redact FIRST (GH-2615): plain turns `@` and every other mark into a space, after which no e-mail, and no private value
  // holding such a mark, can be matched any more. Then redact AGAIN on the plain text, which catches a private value
  // typed with another separator (`Dana  Cohen`, `Dana<Cohen` for `Dana Cohen`), as the old order did; the last plain
  // strips the brackets of [redacted]. A raw value over CLEAN_RAW_MAX is not written at all (the context may hold 8 KB); it
  // is never CUT, because a cut can leave a secret's prefix that plain then pulls to the front of the row from behind
  // padding it collapses.
  const clean = (x: unknown, max?: number): string => {
    const raw = asText(x);
    if (raw.length > CLEAN_RAW_MAX) return TOO_LONG;
    return plain(redact(plain(redact(raw, secrets), Number.POSITIVE_INFINITY), secrets), max);
  };
  const ref = feedbackRef(r.id);
  const detail = `${origin.replace(/\/+$/, '')}/stats/feedback/${r.id}`;
  const mission = r.mission === null ? '(menu)' : clean(r.mission, 64);
  const kind = r.category === 'rating' ? `rating ${r.rating ?? '?'}/5` : clean(r.category, 16);
  const c = r.context;
  const viewport = Array.isArray(c.viewport) ? c.viewport.slice(0, 2).map((n) => clean(n, 6)).join('x') : '';
  const rows: [string, string][] = [
    ['Kind', kind],
    ['Mission', r.mission === null ? mission : r.tick === null ? mission : `${mission}, ${clock(r.tick)} on the clock (tick ${r.tick})`],
    ['Build', `${clean(r.build, 20)}${r.commit ? ` (${clean(r.commit, 40)})` : ''}`],
    ['Renderer', [clean(c.renderer, 16), clean(c.quality, 16), clean(c.gpu)].filter(Boolean).join(', ') || 'not sent'],
    ['Screen', [viewport, c.dpr !== undefined ? `DPR ${clean(c.dpr, 6)}` : '', clean(c.locale, 16)].filter(Boolean).join(', ') || 'not sent'],
    ['Replay', r.hasReplay ? `attached - \`pnpm replay:feedback -- --id=${r.id}\`` : 'none'],
  ];
  const table = ['| | |', '|---|---|', ...rows.map(([k, v]) => `| ${k} | ${v} |`)].join('\n');
  const head = `**From in-game feedback** ${ref} (${kind}). Private detail: ${detail}`;
  const note = redact(r.text, secrets).replace(/\r\n?/g, '\n');
  const issueTitle = title(r.id, note, r.category, r.rating, mission);

  const assemble = (n: string, cut: boolean): string => {
    const quoted = n === '' ? '_No note: a rating only._' : fence(n);
    const tail = cut ? `\n\n_The note is cut here to fit a link. The full note is on the private detail page above._` : '';
    return `${head}\n\n${quoted}${tail}\n\n${table}\n`;
  };
  const urlFor = (body: string): string => {
    const q = new URLSearchParams({ title: issueTitle, body, labels: `feedback,${r.category}` });
    return `${ISSUE_NEW_URL}?${q.toString()}`;
  };

  let body = assemble(note, false);
  let url = urlFor(body);
  let truncated = false;
  if (url.length > ISSUE_URL_MAX) {
    // Largest prefix of the note (in code points) that fits, by bisection.
    const cps = [...note];
    let lo = 0;
    let hi = cps.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (urlFor(assemble(`${cps.slice(0, mid).join('')}…`, true)).length <= ISSUE_URL_MAX) lo = mid;
      else hi = mid - 1;
    }
    body = assemble(`${cps.slice(0, lo).join('')}…`, true);
    url = urlFor(body);
    truncated = true;
  }
  return { url, title: issueTitle, body, truncated };
}
