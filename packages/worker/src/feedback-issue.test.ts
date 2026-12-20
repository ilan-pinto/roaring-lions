import { describe, it, expect } from 'vitest';
import { buildIssueLink, redact, type IssueInput } from './feedback-issue';

// Literals, not imports: a drifted constant must go red here.
const ISSUE_NEW_URL = 'https://github.com/ilan-pinto/roaring-lions/issues/new';
const ISSUE_URL_MAX = 7000;

const ORIGIN = 'https://roaring-lions.pint12.workers.dev';
const BASE: IssueInput = {
  id: 42,
  category: 'bug',
  rating: null,
  text: 'I ordered the rifle squad into the house by the well and it walked to the far wall.',
  mission: 'beit_sahwan_2_foothold',
  tick: 467,
  build: '0.122.0',
  commit: '41bc520b',
  context: { renderer: 'three', quality: 'high', gpu: 'ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro)', viewport: [1920, 1080], dpr: 2, locale: 'en' },
  hasReplay: true,
  tester: 'dana_k',
  contact: 'dana@example.com',
  player: '0f8fad5b-d9cb-469f-a165-70867728950e',
  session: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
};

/** Everything a reader of the opened GitHub page would see: the decoded URL. */
const decoded = (url: string): string => {
  const u = new URL(url);
  return [...u.searchParams.values()].join('\n');
};

describe('buildIssueLink', () => {
  it('opens issues/new with the title, body and labels, linking back to the private detail page', () => {
    const l = buildIssueLink(BASE, ORIGIN);
    const u = new URL(l.url);
    expect(`${u.origin}${u.pathname}`).toBe(ISSUE_NEW_URL);
    expect(u.searchParams.get('title')).toBe('Feedback FB-0042: I ordered the rifle squad into the house by the well and it…');
    expect(u.searchParams.get('labels')).toBe('feedback,bug');
    expect(l.body).toContain(`${ORIGIN}/stats/feedback/42`);
    expect(l.body).toContain('| Mission | beit_sahwan_2_foothold, 0:23 on the clock (tick 467) |');
    expect(l.body).toContain('| Build | 0.122.0 (41bc520b) |');
    expect(l.body).toContain('| Screen | 1920x1080, DPR 2, en |');
    expect(l.body).toContain('`pnpm replay:feedback -- --id=42`');
    expect(l.truncated).toBe(false);
  });

  it('never contains the tester label, contact, player id or session id', () => {
    const text = decoded(buildIssueLink(BASE, ORIGIN).url).toLowerCase();
    for (const secret of [BASE.tester, BASE.contact, BASE.player, BASE.session]) expect(text).not.toContain(String(secret).toLowerCase());
  });

  it('...even when the player typed them into the note or a context field', () => {
    const typed: IssueInput = {
      ...BASE,
      text: `I am DANA_K, write to dana@example.com or other@mail.org. My id is ${BASE.player} in ${BASE.session}`,
      context: { ...BASE.context, gpu: `dana_k ${BASE.contact}`, locale: BASE.session },
    };
    const text = decoded(buildIssueLink(typed, ORIGIN).url).toLowerCase();
    for (const secret of [BASE.tester, BASE.contact, BASE.player, BASE.session, 'other@mail.org']) expect(text).not.toContain(String(secret).toLowerCase());
    // GH-2615: not only the address as written, but its parts: an @ turned into a space must not leave them standing.
    for (const part of ['dana', 'example.com', 'other', 'mail.org']) expect(text).not.toContain(part);
    expect(text).toContain('[redacted]');
  });

  // GH-2615: a context value is redacted BEFORE it is reduced to plain characters. The other way round, plain turned the
  // @ into a space first, so the e-mail pattern could never match and both halves of the address reached the issue.
  // plain then strips the brackets of [redacted], so the row reads the bare word `redacted` where the address was.
  it('an e-mail typed into a context field is redacted whole, the user part and the domain both', () => {
    const typed: IssueInput = { ...BASE, contact: null, tester: null, context: { ...BASE.context, gpu: 'mail other@mail.org', locale: 'dana.k+test@example.com' } };
    const l = buildIssueLink(typed, ORIGIN);
    const text = decoded(l.url).toLowerCase();
    for (const part of ['other', 'mail.org', 'dana.k', 'example.com']) expect(text).not.toContain(part);
    expect(l.body).toContain('| Renderer | three, high, mail redacted |');
    expect(l.body).toContain('| Screen | 1920x1080, DPR 2, redacted |');
  });

  it('a private value holding a character plain removes is redacted in a context field', () => {
    const typed: IssueInput = { ...BASE, tester: 'dana#7', contact: null, context: { ...BASE.context, gpu: 'by DANA#7 today' } };
    const l = buildIssueLink(typed, ORIGIN);
    expect(decoded(l.url).toLowerCase()).not.toContain('dana');
    expect(l.body).toContain('| Renderer | three, high, by redacted today |');
  });

  it('a private value typed with another separator is still redacted in a context field (as before GH-2615)', () => {
    const typed: IssueInput = { ...BASE, contact: 'Dana Cohen', context: { ...BASE.context, gpu: 'by Dana  Cohen', locale: 'Dana\tCohen', quality: 'Dana<Cohen' } };
    const l = buildIssueLink(typed, ORIGIN);
    expect(decoded(l.url).toLowerCase()).not.toContain('cohen');
    expect(l.body).toContain('| Renderer | three, redacted, by redacted |');
    expect(l.body).toContain('| Screen | 1920x1080, DPR 2, redacted |');
  });

  it('a context value over 512 characters is not written at all, so no secret can hide behind padding past a cut', () => {
    const typed: IssueInput = { ...BASE, contact: 'Dana Cohen', context: { ...BASE.context, gpu: `${' '.repeat(504)}Dana Cohen`, locale: `${'<'.repeat(504)}Dana Cohen` } };
    const l = buildIssueLink(typed, ORIGIN);
    expect(decoded(l.url).toLowerCase()).not.toContain('dana');
    expect(l.body).toContain('| Renderer | three, high, (too long) |');
    expect(l.body).toContain('| Screen | 1920x1080, DPR 2, (too long) |');
  });

  it('a context value of exactly 512 characters is still written, cut to its row', () => {
    const l = buildIssueLink({ ...BASE, context: { ...BASE.context, gpu: 'a'.repeat(512), quality: 'b'.repeat(513) } }, ORIGIN);
    expect(l.body).toContain(`| Renderer | three, (too long), ${'a'.repeat(160)} |`);
  });

  // The probes from 2629's review: an e-mail pattern run BEFORE the secrets eats a comma or a dot and the first word of a
  // private value with it, so the private value's second word stood alone and was written.
  it('a private value right after an e-mail is redacted whole, in a context field and in the note', () => {
    for (const probe of ['dana@x.io,Dana Cohen', 'x@y.Dana Cohen']) {
      const typed: IssueInput = { ...BASE, contact: 'Dana Cohen', text: `see ${probe} here`, context: { ...BASE.context, gpu: probe } };
      const text = decoded(buildIssueLink(typed, ORIGIN).url).toLowerCase();
      expect(text, probe).not.toContain('cohen');
      expect(text, probe).not.toContain('x.io');
    }
  });

  it('an e-mail whose user part or domain is itself a private value is redacted whole', () => {
    for (const probe of ['dana_k@mail.org', 'dana@dana_k.org']) {
      const typed: IssueInput = { ...BASE, text: `see ${probe} here`, context: { ...BASE.context, gpu: probe } };
      const text = decoded(buildIssueLink(typed, ORIGIN).url).toLowerCase();
      expect(text, probe).not.toContain('mail.org');
      expect(text, probe).not.toContain('dana@');
      expect(text, probe).not.toMatch(/\bdana\b/);
    }
  });

  it('the plain text is redacted again in full, before the row is cut (a separator variant past 150 characters)', () => {
    const typed: IssueInput = { ...BASE, contact: 'Dana Cohen', context: { ...BASE.context, gpu: `${'x'.repeat(150)} Dana  Cohen` } };
    const l = buildIssueLink(typed, ORIGIN);
    expect(decoded(l.url).toLowerCase()).not.toContain('dana');
    expect(l.body).toContain(`| Renderer | three, high, ${'x'.repeat(150)} redacted |`);
  });

  it('each row keeps its own length cap', () => {
    const l = buildIssueLink(
      { ...BASE, mission: 'm'.repeat(100), build: 'b'.repeat(100), commit: 'c'.repeat(100), context: { ...BASE.context, renderer: 'r'.repeat(100), quality: 'q'.repeat(100), gpu: 'g'.repeat(200), locale: 'l'.repeat(100) } },
      ORIGIN,
    );
    expect(l.body).toContain(`| Mission | ${'m'.repeat(64)}, 0:23 on the clock (tick 467) |`);
    expect(l.body).toContain(`| Build | ${'b'.repeat(20)} (${'c'.repeat(40)}) |`);
    expect(l.body).toContain(`| Renderer | ${'r'.repeat(16)}, ${'q'.repeat(16)}, ${'g'.repeat(160)} |`);
    expect(l.body).toContain(`| Screen | 1920x1080, DPR 2, ${'l'.repeat(16)} |`);
  });

  it('a number in a context field still reads as itself, and a non-finite one as nothing', () => {
    const l = buildIssueLink({ ...BASE, context: { ...BASE.context, dpr: Number.NaN, viewport: [1280, Number.POSITIVE_INFINITY] } }, ORIGIN);
    expect(l.body).toContain('| Screen | 1280x, DPR , en |');
  });

  it('puts the note in a fence it cannot close, so it cannot mention, link or embed', () => {
    const hostile = 'ok\n```\n@ilan-pinto look ![x](https://evil.example/p.png)\n````\nmore';
    const l = buildIssueLink({ ...BASE, text: hostile }, ORIGIN);
    // The fence is longer than the longest backtick run inside (4), and the
    // note sits between an opening and closing fence of that same length.
    expect(l.body).toContain('`````text\n' + hostile + '\n`````');
    // Outside the fence, nothing the player wrote appears.
    const outside = l.body.replace(/`````text\n[\s\S]*?\n`````/, '');
    expect(outside).not.toContain('@');
    expect(outside).not.toContain('evil.example');
  });

  it('reduces client strings outside the fence to plain characters', () => {
    const l = buildIssueLink({ ...BASE, context: { ...BASE.context, gpu: '@ilan <img src=x> ![a](http://e.x/i.png) | `x`' } }, ORIGIN);
    const renderer = l.body.split('\n').find((s) => s.startsWith('| Renderer |')) ?? '';
    expect(renderer).not.toMatch(/[@<>![\]`]/);
    expect(renderer.split('|')).toHaveLength(4); // no injected table cells
  });

  it('keeps the whole URL under the cap for the worst note (2000 multibyte characters), cutting the note and saying so', () => {
    for (const ch of ['א', '😀', '%', 'x']) {
      const l = buildIssueLink({ ...BASE, text: ch.repeat(2000) }, ORIGIN);
      expect(l.url.length).toBeLessThanOrEqual(ISSUE_URL_MAX);
      // Either the whole note, or a cut note plus the pointer: never a silent cut.
      if (l.truncated) expect(l.body).toContain('The full note is on the private detail page above.');
      else expect(l.body).toContain(ch.repeat(2000));
      if (ch === 'א' || ch === '😀') expect(l.truncated).toBe(true); // 9-12 URL characters each
      expect(l.body).toContain(`${ORIGIN}/stats/feedback/42`);
    }
  });

  it('a short note is not cut', () => {
    const l = buildIssueLink({ ...BASE, text: 'x'.repeat(400) }, ORIGIN);
    expect(l.truncated).toBe(false);
    expect(l.body).toContain('x'.repeat(400));
  });

  it('a rating with no line, from the menu-less debrief, reads as a rating', () => {
    const l = buildIssueLink({ ...BASE, category: 'rating', rating: 2, text: '', hasReplay: false }, ORIGIN);
    expect(l.title).toBe('Feedback FB-0042: rated 2/5 on beit_sahwan_2_foothold');
    expect(l.body).toContain('_No note: a rating only._');
    expect(l.body).toContain('| Replay | none |');
  });

  it('a note sent from the main menu has no mission and says so', () => {
    const l = buildIssueLink({ ...BASE, mission: null, tick: null, category: 'idea', text: 'Let me rename squads.' }, ORIGIN);
    expect(l.body).toContain('| Mission | (menu) |');
  });
});

describe('redact', () => {
  it('replaces each private value case-insensitively and e-mail addresses, but leaves values under three characters alone', () => {
    expect(redact('Hi DANA, mail a@b.co', ['dana'])).toBe('Hi [redacted], mail [redacted]');
    expect(redact('a bat', ['a'])).toBe('a bat');
    expect(redact('regex (x.y) chars', ['(x.y)'])).toBe('regex [redacted] chars');
  });
});

// GH-2592: the six follow-ups from the PR 2629 reads (feedback redaction). Each was on dev before PR 2629 and is not made worse by it.
describe('redaction follow-ups (GH-2592, the PR 2629 reads)', () => {
  const text = (i: IssueInput): string => decoded(buildIssueLink(i, ORIGIN).url).toLowerCase();

  it('a private value holding a mark is redacted when typed with a different mark, or with none', () => {
    const typed: IssueInput = { ...BASE, tester: 'dana#7', contact: null, text: 'I am dana_7, or dana 7, or DANA7.', context: { ...BASE.context, gpu: 'by dana-7', locale: 'dana.7' } };
    expect(text(typed)).not.toContain('dana');
  });

  it('a private value with an accent is redacted typed without it, and typed decomposed (NFD)', () => {
    const typed: IssueInput = {
      ...BASE, tester: null, contact: 'José Peña',
      text: 'from Jose Pena, also Jose\u0301 Pen\u0303a, and JOSÉ PEÑA',
      context: { ...BASE.context, gpu: 'Jose\u0301 Pen\u0303a', locale: 'jose pena' },
    };
    // Folded, so a `josé` left standing reads as `jose` here and fails.
    const t = text(typed).normalize('NFD').replace(/\p{M}/gu, '');
    for (const part of ['jose', 'pena']) expect(t).not.toContain(part);
  });

  it('a percent-encoded, a bracketed and a fullwidth at sign still make an address', () => {
    const typed: IssueInput = {
      ...BASE, tester: null, contact: null,
      text: 'write dana%40example.com or kimber(at)mail.org or leeor [at] site.net or ronny\uFF20host.io',
      context: { ...BASE.context, gpu: 'dana%40example.com' },
    };
    const t = text(typed);
    for (const part of ['dana', 'example.com', 'kimber', 'mail.org', 'leeor', 'site.net', 'ronny', 'host.io']) expect(t).not.toContain(part);
  });

  it('an address with its at sign dropped, or written as the word at, is redacted by its mail provider', () => {
    const typed: IssueInput = {
      ...BASE, tester: null, contact: null,
      text: 'write danacohen gmail.com or dana.cohen at outlook.co.il or kimgmail.com',
      context: { ...BASE.context, gpu: 'reach me danacohen gmail.com' },
    };
    const t = text(typed);
    for (const part of ['danacohen', 'dana.cohen', 'gmail', 'outlook', 'kimgmail']) expect(t).not.toContain(part);
    // An ordinary domain is not a mail provider, so it stays.
    expect(redact('see three.js and example.org', [])).toBe('see three.js and example.org');
  });

  // Linear: 40,000 to 80,000 characters of each shape take a few milliseconds. The pattern was quadratic (every position of a
  // run with no address was tried to the run's end): seconds for each of these, 8.65 ms for the worst whole link on the note path.
  it('redact is linear: 40,000 to 80,000 characters with no address in each shape take under 100 ms', () => {
    const shapes = ['a'.repeat(40_000), 'a.'.repeat(20_000), 'a@a'.repeat(13_000), 'a%4'.repeat(13_000), 'a('.repeat(20_000), 'dana '.repeat(8_000), 'x gmail'.repeat(6_000), '\uFF20'.repeat(800), '\uFE6Ba'.repeat(400),
      // Spelled at signs are made of address characters: the pattern ran on them rescanned a run once per sign (80 KB: 1.1 s).
      'a%40'.repeat(20_000), 'a%2540'.repeat(13_300), 'a&#64;'.repeat(13_300), 'a{at}'.repeat(16_000),
      // A run of `[redacted]` (a value typed over and over, or the addresses of `a%40a.`) may not be started inside: 0.16-0.43 s.
      'a%40a.'.repeat(10_000), '[redacted]'.repeat(6_000), 'dana_k'.repeat(10_000), 'x[redacted].'.repeat(5_000)];
    for (const s of shapes) {
      const t0 = performance.now();
      redact(s, ['dana_k', 'dana@example.com', 'José Peña']);
      expect(performance.now() - t0, s.slice(0, 6)).toBeLessThan(100);
    }
  });

  it('an address right after any character an address cannot hold is still taken (where the linear pattern may start)', () => {
    for (const lead of [' ', '(', ')', '<', '>', '[', ']', '@', '\uFF20', '\uFE6B', '\n', '\t']) {
      expect(redact(`x${lead}kim@mail.org y`, []), JSON.stringify(lead)).toBe(`x${lead}[redacted] y`);
    }
    expect(redact('kim@mail.org', [])).toBe('[redacted]');
    // No match starts right after `[redacted]` (the linear guard); the one from the run's start takes the address with it.
    expect(redact('x[redacted]kim@mail.org y', [])).toBe('[redacted] y');
  });

  // From the security read of this change (GH-2592): what is not redacted is written as it came, a word that merely holds a
  // value's letters is not taken, an ordinary sentence that names a provider stays, and a long value cannot stall the link.
  it('what is not redacted is written as it came: no decomposition reaches the note', () => {
    for (const s of ['1½ min, x², 10³', 'café ﬁne', 'ㅋㅋㅠㅠ', 'mail dana@exa´mple.org now']) {
      expect(redact(s, ['dana_k'])).toBe(s.startsWith('mail') ? 'mail [redacted] now' : s);
    }
    // Addresses holding a character the decomposition would turn into a separator are still taken whole, as on dev.
    for (const a of ['dana@exa＜mple.org', 'dana⑴@example.org']) expect(redact(`x ${a} y`, [])).toBe('x [redacted] y');
  });

  it('a value is taken only as a whole word or words: no part of another word', () => {
    expect(redact('visiting is it', ['is-it'])).toBe('visiting [redacted]');
    expect(redact('Liam diamond, i am', ['i-am'])).toBe('Liam diamond, [redacted]');
    expect(redact('dana kept dana k', ['dana_k'])).toBe('dana kept [redacted]');
    expect(redact('a a ab', ['a-ab'])).toBe('a [redacted]'); // a match that starts inside a longer partial one
    expect(redact('ab ab ab', ['ab-ab'])).toBe('[redacted] ab'); // matches do not overlap
    expect(redact('dk is d k', ['d-k'])).toBe('dk is d k'); // under three letters and digits: the literal match only
    expect(redact('from \uFF44\uFF41\uFF4E\uFF41\uFF3F\uFF4B ok', ['dana_k'])).toBe('from [redacted] ok'); // fullwidth
  });

  it('a zero-width space, a soft hyphen or a spacing accent inside a value does not hide it', () => {
    for (const s of ['da​na_k', 'da­na-k', 'Dana´Cohen', 'Dana﻿Cohen']) {
      expect(redact(`from ${s} ok`, ['dana_k', 'Dana Cohen'])).toBe('from [redacted] ok');
    }
  });

  it('more spellings of an at sign: spaced, doubly percent-encoded, an HTML entity', () => {
    for (const a of ['dana @ example.org', 'dana@ gmail.com', 'dana%2540example.org', 'dana&#64;example.org', 'dana&#x40;example.org', 'dana&commat;example.org', 'dana﹫example.org']) {
      expect(redact(`x ${a} y`, []), a).toBe('x [redacted] y');
    }
    // Braces, any case, zero padding (the steward's read of the linear rewrite: each was unpinned).
    for (const a of ['dana{at}example.org', 'dana { at } example.org', 'dana(AT)example.org', 'dana [At] example.org', 'dana&#X40;example.org', 'dana&COMMAT;example.org', 'dana&#0064;example.org', 'dana&#x040;example.org']) {
      expect(redact(`x ${a} y`, []), a).toBe('x [redacted] y');
    }
    // An address followed at once by a spelling is cut where the address ends; the spelling and what follows it stay.
    expect(redact('a@b.c%40x', [])).toBe('[redacted]%40x');
    expect(redact('x dana@example.org&#64;y z', [])).toBe('x [redacted]&#64;y z');
    // A spelling elsewhere in the text moves the copy the pattern runs on; the address is still cut at its own place.
    expect(redact('50%40 off, &commat; or (at), then mail dana@example.org now', [])).toBe('50%40 off, &commat; or (at), then mail [redacted] now');
  });

  // GH-2715 (F2 of the PR 2697 read): a provider address is taken in any case, and a context value is redacted TWICE, the
  // second time on its plain text: a no-break space around `at` hides the dropped-at address from the first pass, and `plain`
  // turns it into the space the second pass reads.
  it('a provider address in capitals is taken; a context value hidden by no-break spaces is taken by the second pass', () => {
    expect(redact('mail DANA.COHEN AT GMAIL.COM now', [])).toBe('mail [redacted] now');
    expect(redact('mail Dana.Cohen Outlook.Co.IL now', [])).toBe('mail [redacted] now');
    const hidden = 'dana.cohen\u00A0at\u00A0gmail.com';
    expect(redact(hidden, []), 'the first pass alone leaves it').toBe(hidden);
    const typed: IssueInput = { ...BASE, contact: null, context: { ...BASE.context, gpu: `reach ${hidden} soon` } };
    const t = text(typed);
    for (const part of ['dana', 'cohen', 'gmail']) expect(t).not.toContain(part);
  });

  it('a sentence that names a mail provider is not an address', () => {
    for (const s of ['it went live.Then', 'My outlook.Overall', 'olive.com and relive.app', 'the live.js build', 'see gmail.Then']) expect(redact(s, [])).toBe(s);
  });

  // The steward's backend read (GH-2592): the whole link for the worst 2,000-character note of each shape, with a 120-character
  // contact and every context value at its 512 cap, stays inside the Workers Free plan's 10 ms of CPU. Measured on a loaded
  // machine: 0.6 to 2.5 ms (median). The least of five runs, so a CI pause is not read as the cost.
  // The same shapes at 80 KB through the whole link (the link has no length cap of its own) take under 250 ms, the least of
  // three: 7 to 22 ms here, where the quadratic head took over a second for each spelled shape, though at 2,000 characters it
  // too stayed under 10 ms.
  it('the worst 2,000-character link of each shape takes under 10 ms, and its 80 KB link under 250 ms', () => {
    const zw = (x: string): string => [...x].join('\u200B');
    const contact = 'Dana Cohen, 052-555-0199, dana.cohen@example.com, Herzl 12 Tel Aviv, ask for Dana or Kim at the front'.padEnd(120, '.');
    const shapes: [string, string][] = [
      ['a%40'.repeat(500), 'a%40'.repeat(128)], ['a%2540'.repeat(333), 'a%2540'.repeat(85)], ['a&#64;'.repeat(333), 'a&#64;'.repeat(85)],
      ['a{at}'.repeat(400), 'a{at}'.repeat(102)], ['a%40a.'.repeat(333), 'a%40a.'.repeat(85)], ['\uFF20'.repeat(2000), '\uFF20'.repeat(512)], [zw('dana cohen ').repeat(91), zw('dana cohen ').repeat(23)],
    ];
    for (const [text, c] of shapes) {
      const typed: IssueInput = { ...BASE, contact, text, context: { ...BASE.context, renderer: c, quality: c, gpu: c, locale: c } };
      buildIssueLink(typed, ORIGIN);
      let least = Infinity;
      for (let i = 0; i < 5; i++) {
        const t0 = performance.now();
        buildIssueLink(typed, ORIGIN);
        least = Math.min(least, performance.now() - t0);
      }
      expect(least, text.slice(0, 8)).toBeLessThan(10);
      let longest = Infinity;
      for (let i = 0; i < 3; i++) {
        const t0 = performance.now();
        buildIssueLink({ ...typed, text: text.repeat(40) }, ORIGIN);
        longest = Math.min(longest, performance.now() - t0);
      }
      expect(longest, `${text.slice(0, 8)} x40`).toBeLessThan(250);
    }
  });

  it('a long value cannot make the link throw or stall (an 18-letter compatibility character, 120 of them)', () => {
    const typed: IssueInput = { ...BASE, contact: `${'ﷺ'.repeat(119)}x`, text: 'ﷺ'.repeat(2000), context: { ...BASE.context, gpu: 'ﷺ'.repeat(500) } };
    const t0 = performance.now();
    buildIssueLink(typed, ORIGIN);
    expect(performance.now() - t0).toBeLessThan(250);
  });

  it('a URL in a context field cannot autolink: the scheme and a leading www are broken', () => {
    const typed: IssueInput = { ...BASE, context: { ...BASE.context, gpu: 'see https://evil.example/x and www.evil.example', locale: 'ftp://x.y' } };
    const body = buildIssueLink(typed, ORIGIN).body;
    const rows = body.split('\n').filter((s) => s.startsWith('| Renderer |') || s.startsWith('| Screen |')).join('\n');
    expect(rows).not.toMatch(/[a-z]:\/\//i);
    expect(rows).not.toMatch(/(^|[\s|(])www\./i);
    expect(rows).toContain('https: //evil.example/x');
    const under = buildIssueLink({ ...BASE, context: { ...BASE.context, gpu: '_www.evil.example' } }, ORIGIN).body;
    expect(under).toContain('_www .evil.example');
  });
});

// GH-2764 (GH-2699, the delta read of PR 2697): edges of the address pattern, pinned AS DEV BEHAVES TODAY. This is dev's
// behaviour pinned, not endorsed: each leaves part of an address standing, and closing any of them is the lead's call. A change
// to the pattern that moves any of these outputs turns this red, so the change is made on purpose and this block updated with it.
//   - White space inside an address's local part (a newline, a tab, a carriage return): the pattern's characters exclude white
//     space, so only the part holding the at sign is an address. `dana\ncohen@example.com` keeps `dana`.
//   - Two addresses chained by a character the pattern takes (a comma, a semicolon: every character but white space and
//     `@<>()[]`), with no space: the first match runs from `kim` to `dana`, and the second address's at sign starts no match.
//     `kim@mail.org,dana@example.com` keeps `@example.com`, the second address's WHOLE DOMAIN. The chains alternate: three are
//     taken whole, four keep the last domain. A comma and a space is two matches.
//   - A newline between a name and a dropped-at provider domain (`dana\ngmail.com`): the note, redacted once, keeps both
//     lines; a context row is caught by the SECOND `plain(redact(...))` pass, after `plain` has made the newline a space. The
//     issue TITLE is the redacted note on one line and is not redacted again, so it reads `dana gmail.com` in full.
describe('GH-2764: the white-space and chained-address edges, as dev behaves today (pinned, not endorsed)', () => {
  const NONE: IssueInput = { ...BASE, id: 7, tester: null, contact: null, player: null, session: null };
  const link = (s: string): { title: string; note: string; renderer: string } => {
    const l = buildIssueLink({ ...NONE, text: s, context: { gpu: s } }, ORIGIN);
    const lines = l.body.split('\n');
    const open = lines.indexOf('```text');
    const close = lines.indexOf('```', open + 1);
    return { title: l.title, note: lines.slice(open + 1, close).join('\n'), renderer: lines.find((x) => x.startsWith('| Renderer |')) ?? '' };
  };

  it('white space inside the local part: only the part holding the at sign is redacted, so `dana` stays', () => {
    expect(redact('mail dana\ncohen@example.com now', [])).toBe('mail dana\n[redacted] now');
    expect(redact('dana\tcohen@example.com', [])).toBe('dana\t[redacted]');
    expect(redact('dana\rcohen@example.com', [])).toBe('dana\r[redacted]');
    expect(link('dana\ncohen@example.com')).toEqual({ title: 'Feedback FB-0007: dana [redacted]', note: 'dana\n[redacted]', renderer: '| Renderer | dana redacted |' });
  });

  it('chained addresses: the second domain stays (by a comma or a semicolon); three are taken whole, four keep the last; a comma and a space is two', () => {
    expect(redact('kim@mail.org,dana@example.com', [])).toBe('[redacted]@example.com');
    expect(redact('kim@mail.org;dana@example.com', [])).toBe('[redacted]@example.com');
    expect(link('kim@mail.org,dana@example.com')).toEqual({ title: 'Feedback FB-0007: [redacted]@example.com', note: '[redacted]@example.com', renderer: '| Renderer | redacted example.com |' });
    expect(redact('kim@mail.org,dana@example.com,lee@site.net', [])).toBe('[redacted]@[redacted]');
    expect(redact('a@x.io,b@y.io,c@z.io,d@w.io', [])).toBe('[redacted]@[redacted]@w.io');
    expect(redact('kim@mail.org, dana@example.com', [])).toBe('[redacted] [redacted]');
  });

  it('a newline before a dropped-at provider domain: the note and the TITLE keep it, a context row is caught by the second pass, in any case', () => {
    expect(link('dana\ngmail.com')).toEqual({ title: 'Feedback FB-0007: dana gmail.com', note: 'dana\ngmail.com', renderer: '| Renderer | redacted |' });
    expect(link('Dana\nGMAIL.com')).toEqual({ title: 'Feedback FB-0007: Dana GMAIL.com', note: 'Dana\nGMAIL.com', renderer: '| Renderer | redacted |' });
  });

  it('the pattern reads only a lower-case `[redacted]` as its own mark: an address typed with `[REDACTED]` as its local part stands', () => {
    expect(redact('[REDACTED]@x.io', [])).toBe('[REDACTED]@x.io');
  });
});
