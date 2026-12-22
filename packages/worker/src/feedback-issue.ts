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
 *  not take. Without it the engine tried every position of a long run with no address, each to the run's end (quadratic:
 *  8.65 ms for the worst whole link). A match that started inside a run would have started at the run's start anyway (every
 *  character before it is an `E` character), so nothing the pattern took before is lost. Nor right after a `[redacted]`,
 *  whose `]` is not an `E` character but which `E` takes whole: a run of them (a value typed over and over, or the addresses
 *  of `a%40a.a%40a.`) was otherwise started after each one and read to its end, quadratic in both patterns (60 KB: 0.16 to
 *  0.43 s, now 2 to 6 ms). */
const START = String.raw`(?<![^\s@<>()[\]])(?<!\[redacted\])`;
/** GH-2592: every spelling of an at sign but `@` itself: with a space either side, fullwidth or small, percent-encoded once or
 *  twice, an HTML entity, or bracketed (`(at)`, `[at]`, `{at}`, `<at>`). `addresses` reads each as one `@`. */
const AT_SPELLED = /[ \t]?(?:[@\uFF20\uFE6B]|%(?:25)?40|&#0*64;|&#x0*40;|&commat;|[([{<][ \t]*at[ \t]*[)\]}>])[ \t]?/gi;
const EMAIL = new RegExp(`${START}${E}@${E}\\.${E}`, 'g');

/** Every e-mail address in `s` replaced, its at sign spelled any way `AT_SPELLED` knows (GH-2592). The address pattern runs on
 *  a copy with each spelling made one `@`, and its matches are mapped back to `s`. The pattern is dev's, with `@` alone: run
 *  on the spellings themselves, whose characters (`%`, `4`, `&`, `{`) are address characters, it rescanned a run once per
 *  spelling, quadratic (20 KB of `a%40` took 212 ms). On the copy each run is read a bounded number of times: linear. */
function addresses(s: string): string {
  let n = '';
  /** `from[i]`: where the copy's character i starts in `s`; `from[n.length]` is `s.length`. */
  const from: number[] = [];
  let last = 0;
  const copy = (to: number): void => {
    for (let i = last; i < to; i++) from.push(i);
    n += s.slice(last, to);
  };
  for (const m of s.matchAll(AT_SPELLED)) {
    copy(m.index);
    n += '@';
    from.push(m.index);
    last = m.index + m[0].length;
  }
  copy(s.length);
  from.push(s.length);
  let out = '';
  let kept = 0;
  for (const m of n.matchAll(EMAIL)) {
    out += s.slice(kept, from[m.index]) + REDACTED;
    kept = from[m.index + m[0].length] as number;
  }
  return out + s.slice(kept);
}

/** GH-2592: an address with its at sign dropped or written as the word `at`, recognised by a common mail provider's domain
 *  under a closed list of endings (`danacohen gmail.com`, `dana.cohen at outlook.co.il`, `kimgmail.com`). Both lists are
 *  closed, so an ordinary domain stays, and so does a provider's name in a sentence (`outlook.Overall`). It takes the word
 *  before the domain whatever it is (`from gmail.com` reads `[redacted]`), which a privacy boundary accepts. */
const PROVIDERS = 'gmail|googlemail|yahoo|ymail|hotmail|outlook|msn|icloud|aol|protonmail|proton|gmx|yandex|walla|zoho|fastmail|tutanota|bezeqint|netvision';
const ENDINGS = String.raw`co\.il|net\.il|org\.il|co\.uk|com\.au|com|net|org|il|uk|de|fr|ru|ca|au|me`;
const DROPPED_AT = new RegExp(`${START}${E}[ \\t]*(?:at[ \\t]+)?(?:${PROVIDERS})\\.(?:${ENDINGS})(?![a-z0-9])`, 'gi');

const FOLD_CACHE = new Map<string, string | null>();
/** GH-2592: how one code point reads when a private value is looked for: its compatibility decomposition, lower case, its
 *  letters and digits alone (`É` reads `e`, a fullwidth `Ａ` reads `a`, `ﬁ` reads `fi`); null when it has none (a space,
 *  punctuation, a combining or spacing accent, a zero-width or format character), which separates words. */
function foldPoint(cp: string): string | null {
  const hit = FOLD_CACHE.get(cp);
  if (hit !== undefined) return hit;
  const f = cp.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '') || null;
  if (FOLD_CACHE.size < 4096) FOLD_CACHE.set(cp, f);
  return f;
}

/** A text's letters and digits, folded (`fold`'s `s`, with no index). */
function folded(text: string): string {
  let s = '';
  for (const cp of text) s += foldPoint(cp) ?? '';
  return s;
}

/** A text's letters and digits, folded, with each folded unit's code-unit range in the text and whether a word starts there
 *  (`edge[k]`: a separator, or the text's start, before unit k; `edge[s.length]` is the end). */
interface Folded { s: string; from: number[]; to: number[]; edge: boolean[] }
function fold(text: string): Folded {
  const units: string[] = [];
  const from: number[] = [];
  const to: number[] = [];
  const edge: boolean[] = [];
  let at = 0;
  let gap = true;
  for (const cp of text) {
    const f = foldPoint(cp);
    if (f === null) gap = true;
    else {
      for (let j = 0; j < f.length; j++) {
        units.push(f[j] as string);
        from.push(at);
        to.push(at + cp.length);
        edge.push(j === 0 && gap);
      }
      gap = false;
    }
    at += cp.length;
  }
  edge.push(true);
  return { s: units.join(''), from, to, edge };
}

/** Every start of `p` in `t` (Knuth-Morris-Pratt: linear in both, whatever they hold). */
function starts(t: string, p: string): number[] {
  const fail = new Array<number>(p.length).fill(0);
  for (let i = 1, k = 0; i < p.length; i++) {
    while (k > 0 && p[i] !== p[k]) k = fail[k - 1] as number;
    if (p[i] === p[k]) k++;
    fail[i] = k;
  }
  const out: number[] = [];
  for (let i = 0, k = 0; i < t.length; i++) {
    while (k > 0 && t[i] !== p[k]) k = fail[k - 1] as number;
    if (t[i] === p[k]) k++;
    if (k === p.length) {
      out.push(i - p.length + 1);
      k = fail[k - 1] as number;
    }
  }
  return out;
}

/** GH-2592: a private value found by its letters and digits alone, whatever separates or decorates them (`dana#7` as `dana_7`,
 *  `dana 7` or `DANA7`; `José Peña` as `Jose Pena` or decomposed; `dana_k` with a zero-width space inside), where the match
 *  is a whole word or words of the text: `dana_k` does not take `dana kept`, nor `is-it` the middle of `visiting`. What lies
 *  between its letters is not checked, so `Dan Ak` is taken for `dana_k` too; a privacy boundary accepts that. A value
 *  with under three letters and digits is left to the literal match. No pattern is built from the value, and the search is
 *  linear, so a long value cannot make the page throw or stall. */
function redactFolded(text: string, value: string): string {
  const want = folded(value);
  // The index (`fold`) is built only when the value is there at all, which it almost never is.
  if (want.length < 3 || !folded(text).includes(want)) return text;
  const t = fold(text);
  let out = '';
  let kept = 0;
  let free = 0;
  for (const c of starts(t.s, want)) {
    const end = c + want.length;
    if (c < free || t.edge[c] !== true || t.edge[end] !== true) continue;
    out += text.slice(kept, t.from[c]) + REDACTED;
    kept = t.to[end - 1] as number;
    free = end;
  }
  return kept === 0 ? text : out + text.slice(kept);
}

/** Removes the private values (and e-mail addresses) from free text. Values
 *  under three characters are not matched -- they would shred ordinary words
 *  -- and are protected by never being written instead. The private values go
 *  FIRST (GH-2615): the e-mail pattern takes in `,` and `.`, so run first it ate
 *  the first word of a private value written right after an address and left the
 *  rest standing (`dana@x.io,Dana Cohen` kept `Cohen`). An address that holds a
 *  private value is still taken whole, because the pattern reads `[redacted]` as
 *  part of an address (`dana_k@mail.org` for the tester `dana_k`). Each value is
 *  matched as written (any case, anywhere), then by its letters and digits
 *  (GH-2592, `redactFolded`). What is not redacted is written as it came. */
export function redact(s: string, secrets: (string | null)[]): string {
  let out = s;
  for (const v of secrets) {
    if (v === null || v.trim().length < 3) continue;
    out = redactFolded(out.replace(new RegExp(escapeRe(v.trim()), 'gi'), REDACTED), v.trim());
  }
  return addresses(out).replace(DROPPED_AT, REDACTED);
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
    .replace(/(?<![A-Za-z0-9])www\./gi, 'www .')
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
