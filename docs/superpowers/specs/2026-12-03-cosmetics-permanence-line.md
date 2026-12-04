# The cosmetics permanence line (GH-1999, D-C4)

**Date:** 2026-12-03 · **Status:** DECIDED by the lead, 4 Dec 2026. The string is in `en.json` as `shelf.permanent`; nothing renders it yet (C6 does,
through `t()`). `PURCHASES_OPEN` stays closed, and no price is shown or proposed.
**Decision:** D-C4 of `2026-11-15-cosmetics-shelf-design.md` §7: the wording of the line every shelf card carries, and where it sits. The
design's guard C7 only requires that the line exist on every card.

## 1. The line

> **Yours to keep. It never expires and stays on your account.** (`shelf.permanent`, 58 characters)

Under the item's own line (`.rl-stores__path`), above the state, on every card, in the card's secondary-text size and the muted ink, as the
frames show. It is one element per card, the same line for all four item kinds (crest, frame, badge, banner): they share one promise.

It says only what the code does: the item has no expiry (`cosmetic.schema.json` is closed and has no such key), its id never leaves the
catalogue (`data/store/shipped.lock`, ST8 S11), and it lives on the account. It does not say "for good" or "permanent", because the game does not
hold an account for good: the privacy page (`packages/worker/src/privacy-page.ts`) says the account "stays while you use it, and is deleted after
36 months with no sign-in" (`MEMBER_IDLE_DAYS` 1095, `account/sweep.ts`), and "Delete my account" is on the profile screen and cannot be undone.
The wallet row, which holds the owned cosmetics (`wallet.cosmetics`, C3b), is one of the member tables the delete clears (`account/tables.ts`).
A line that said "for good" would be a promise the privacy page contradicts.

## 2. Measured on the card

Real Stores card DOM (`ui/stores.ts` `unitCard`) and the real `theme.css` and palette, from current dev, rendered by
`docs/mocks/gh1999-permanence/src/frames.mjs`, which reads the line from `en.json` so the frames cannot show a different string from the
catalogue's. Lines are counted from the browser's own line boxes. `tightest` is the grid's minimum card (`22rem`, body 198 px); `C0 page` is the
1180 px page of the GH-1416 C0 mock (three cards a row, body 207 px). 1x and 2x read the same at every width: wrapping does not depend on pixel
density.

| Case | Tightest, 1x and 2x | C0 page, 1x and 2x |
|---|---|---|
| English, 58 characters | 2 lines | 2 lines |
| ×1.4 length stress, 82 characters | **3 lines** | **3 lines** |

The line fits the card in two lines in English, in all four item kinds. The ×1.4 row is a margin, not a requirement: it appends 40% more words to
stand in for a longer language (the locales are `de`, `es-ES`, `fr`, `ru`), and **it wraps to three lines**. No translation was written or
measured here: when C6 lands, a translation that overflows should be given a third line, not clipped. The box is not clipped in the frames.

Frames, the line in place, one per item kind, each at 1x and 2x: `docs/mocks/gh1999-permanence/frames/` (`1-crest`, `2-frame`, `3-badge`,
`4-banner`). The art is what has shipped dark (`assets/ui/avatars/shelf/`, `assets/ui/badges/`, the rope frame rule in `theme.css`); the banner
picture is the C0 sketch of the mood (today's plate re-graded), not a render of the staged scene. **No price and no Buy button are drawn**, so each
card is shorter than the finished one; wrapping depends on the body's width, which is exact. The look of the line (`--t-band`, italic,
`--ink-mute`) is the C0 mock's, not a decided class: C6 picks it.

## 3. True to the rulings, and not a hint that it helps a player win

- D-C1, paid coins only: the line says nothing about how the item is paid for, and nothing that implies earning or unlocking it.
- Free-to-play: no "premium", "full experience" or "exclusive"; nothing implies play needs the item.
- No suggestion the item helps win: no "unlock", "boost", "edge", "power", "upgrade", "reward" or "perk". No scarcity or pressure ("limited",
  "rare", "last chance").

`tools/src/cosmetics_permanence_line.test.ts` runs that word list over `shelf.permanent`, and over a constructed failing line ("Unlocks an
edge: yours for good.") to show the screen can go red. It is a screen, not a judgement: the lead's read of the wording is the check.

## 4. Where it sits

Inside the card body, below the item's own one-line description and above the state line (and, when C6 draws them, the price and Buy), on every
card, so a player meets "yours to keep" before the price and the button. One element per card, whose text is the `shelf.permanent` string C7
names.

## 5. What is still open for C6 (nothing here decides it)

- **The coin price of each band** (Micro, Small, Standard in the design's §4). No price is shown or proposed here: the numbers in the design are
  placeholders and ST7 fixes them. The cards will carry a price line and a Buy button, so the finished card is taller than these frames.
- **The line's class and token** (the frames borrow the C0 mock's look), and whether the first word is set apart as a label.
- **Whether the privacy copy or the Receipts tab should say, in a line of its own, that deleting an account removes what it holds, cosmetics
  included.** That is where the exception belongs; the card line is not the place for it. The lead's call.
- **Long-language wrapping** (§2): the translated line gets a third line.
- **Whether the lede's "Cosmetics are bought with paid Roar coins only"** (C0's placeholder, from the lead's D-C1) is its own line on the
  shelf; it is not part of the permanence line.
- **The translations of `shelf.permanent`** into `de`, `es-ES`, `fr` and `ru`: the translators' worklist (`tools/locales_pending.mjs`) will
  list it.

## 6. How this was checked, and what would turn it red

- The frames and the counts come from one script; run it again and the same numbers come out (`measure.json` is its record).
- **The line counter was shown to read both ends before its readings were trusted:** a two-letter line reads 1 line and a 160-character one
  reads 7 at the tightest card width, and the script throws if it cannot tell them apart. The ×1.4 stress is the same instrument showing that
  the line does wrap past two lines when the text is longer, so "2 lines" is not a reading that cannot change.
- `tools/src/cosmetics_permanence_line.test.ts` pins `measure.json`'s line to `en.json`'s `shelf.permanent` (change the catalogue and not the
  frames, and it fails), requires the recorded English readings to be two lines at both widths and both densities, and runs the wording screen.
- No code or schema changed; the only string is the catalogue key, which nothing reads until C6.

Release-notes: none (no player-facing surface yet).
