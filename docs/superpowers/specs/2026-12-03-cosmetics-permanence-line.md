# The cosmetics permanence line (GH-1999, D-C4): three candidates for the lead

**Date:** 2026-12-03 · **Status:** HOLD FOR LEAD: copy. Docs and frames only: nothing in `en.json` or `packages/` changes (the string lands
with C6, through `t()`), `PURCHASES_OPEN` stays closed, and no price is shown or proposed.
**Decision asked:** D-C4 of `2026-11-15-cosmetics-shelf-design.md` §7: the wording of the line every shelf card carries, and where it sits.
The design's guard C7 only requires that the line exist on every card.

## 1. The recommendation

> **Yours to keep. It never expires and stays on your account.** (candidate A, 58 characters)

Under the item's own line (`.rl-stores__path`), above the state, on every card, in the card's secondary-text size and the muted ink, as the
frames show. Two lines on the real card at 1x and 2x, in all four item kinds.

Why A and not the design's placeholder (B): B says "Permanent" and "for good", and the game does not hold an account for good. The privacy
page (`packages/worker/src/privacy-page.ts`) says the account "stays while you use it, and is deleted after 36 months with no sign-in"
(`MEMBER_IDLE_DAYS` 1095, `account/sweep.ts`), and "Delete my account" is on the profile screen and cannot be undone. The wallet row, which
holds the owned cosmetics (`wallet.cosmetics`, C3b), is one of the member tables the delete clears (`account/tables.ts`). So "for good" is
a promise the privacy page contradicts. A says only what the code does: the item has no expiry, and it lives on the account.

## 2. The candidates, measured on the card

Real Stores card DOM (`ui/stores.ts` `unitCard`) and the real `theme.css` and palette, from current dev, rendered by
`docs/mocks/gh1999-permanence/src/frames.mjs`. Lines are counted from the browser's own line boxes. `tightest` is the grid's minimum card
(`22rem`, body 198 px); `C0 page` is the 1180 px page of the GH-1416 C0 mock (three cards a row, body 207 px). 1x and 2x read the same
at every width: wrapping does not depend on pixel density.

| | Candidate | Chars | Tightest, 1x and 2x | C0 page, 1x and 2x | ×1.4 length stress, tightest |
|---|---|---|---|---|---|
| A | **Yours to keep. It never expires and stays on your account.** (recommended) | 58 | 2 lines | 2 lines | **3 lines** |
| B | Permanent: yours for good, and kept on your account. (the design's placeholder) | 52 | 2 lines | 2 lines | **3 lines** |
| C | Kept on your account. Never expires. (shortest) | 36 | 2 lines | 2 lines | 2 lines |

All three fit the card in two lines in English. The ×1.4 column is a margin, not a requirement: it appends 40% more words to each line to
stand in for a longer language (the locales are `de`, `es-ES`, `fr`, `ru`). **A and B would wrap to three lines in a language that runs 40%
longer than English; C would not.** If a translation overflows, C is the fallback wording for that locale, and the line's box should be
allowed a third line rather than clipped. No translation was written or measured here.

Frames, recommended line in place, one per item kind, each at 1x and 2x: `docs/mocks/gh1999-permanence/frames/` (`1-crest`, `2-frame`,
`3-badge`, `4-banner`). The art is what has shipped dark (`assets/ui/avatars/shelf/`, `assets/ui/badges/`, the rope frame rule in
`theme.css`); the banner picture is the C0 sketch of the mood (today's plate re-graded), not a render of the staged scene. **No price and no
Buy button are drawn**, so each card is shorter than the finished one; wrapping depends on the body's width, which is exact. The look of the
line (`--t-band`, italic, `--ink-mute`) is the C0 mock's, not a decided class: C6 picks it.

## 3. True to the rulings, and not a hint that it helps a player win

| Test | A | B | C |
|---|---|---|---|
| D-C1, paid coins only: says nothing about how the item is paid for, and nothing that implies earning or unlocking it | pass | pass | pass |
| Free-to-play: no "premium", "full experience" or "exclusive"; nothing implies play needs the item | pass | pass | pass |
| No suggestion the item helps win: no "unlock", "boost", "edge", "power", "upgrade", "reward" or "perk" | pass | pass | pass |
| No scarcity or pressure ("limited", "rare", "last chance") | pass | pass | pass |
| True of the code: no expiry exists (`cosmetic.schema.json` is closed and has no such key); the id never leaves the catalogue (`data/store/shipped.lock`, ST8 S11) | pass | pass | pass |
| True of the account: does not promise more than the account lasts | pass | **overclaims** ("Permanent", "for good") | pass |

The wording screen is a word list run over each line. It reads 0 on A, B and C and 1 on a constructed failing line ("Unlocks an edge: yours
for good."), so it can go red. It is a screen, not a judgement: the lead's read of the wording is the check.

## 4. Where it sits

Inside the card body, below the item's own one-line description and above the state line (and, when C6 draws them, the price and Buy), on
every card, so a player meets "yours to keep" before the price and the button. One element per card, whose text is the `shelf.permanent`
string C7 already names. The same line, not a per-kind variant: the four kinds share one promise.

## 5. What is still open for C6 (nothing here decides it)

- **The coin price of each band** (Micro, Small, Standard in the design's §4). This note shows no price and proposes none: the numbers in
  the design are placeholders and ST7 fixes them. The cards will carry a price line and a Buy button, so the finished card is taller than
  these frames.
- **The line's class and token** (the frames borrow the C0 mock's look), and whether the first word is set apart as a label.
- **Whether the privacy copy or the Receipts tab should say, in a line of its own, that deleting an account removes what it holds, cosmetics
  included.** That is where the exception belongs; the card line is not the place for it. The lead's call, and the reason B is not
  recommended.
- **Long-language wrapping** (§2): whether a translated line gets a third line or falls back to C's wording.
- **Whether the lede's "Cosmetics are bought with paid Roar coins only"** (C0's placeholder, from the lead's D-C1) is its own line on the
  shelf; it is not part of the permanence line.

## 6. How this was checked, and what would turn it red

- The frames and the counts come from one script; run it again and the same numbers come out (`measure.json` is its record).
- **The line counter was shown to read both ends before its readings were trusted:** a two-letter line reads 1 line and a 160-character one
  reads 7 at the tightest card width, and the script throws if it cannot tell them apart. The ×1.4 stress is the same instrument showing
  that A and B do wrap past two lines when the text is longer, so "2 lines" is not a reading that cannot change.
- The wording screen reads 1 on a constructed bad line (§3).
- No guard, schema, string or code changed; there is nothing for CI to gate beyond the docs.

Release-notes: none (docs).
