# GH-3268: choosing a doctrine in the match lobby (mock, part of GH-1383)

**Status, 28 Dec 2026: the lead picked layout A, the cards,** and approved the words with three changes; the rulings are on
GH-3268. The pictures and the word list below are the first drafts, kept as they were shown. Nothing here ships. No app code changed and the feature stays switched off.

The choice appears only in a KDF against Sarim match with a camp, and every player must pick one (the lead, 22 Dec).

## The two layouts

- **A, cards.** One card for each doctrine: what you give up, what you get, the price changes, the unit limit.
- **B, comparison table.** One column for each doctrine and one row for each unit that changes.

| | A, cards | B, table |
|---|---|---|
| Seen at 1080p without scrolling | For all three: what you give up and what you get. Prices and limit are below. | The three names, the "you give up" sentences and the first five unit rows. |
| Page height at 1080p (not picked) | 1,724 px | 2,028 px |
| Page height at 600 px (not picked) | 3,004 px | 2,402 px |
| Comparing two doctrines | Read across the cards. | Read along one row. |

**The builder's recommendation is A,** because at 1080p the whole trade is on screen. B is better if comparing units matters
more than that.

In both layouts, at 600 px the choice starts at the bottom edge of the window: the two faction cards stack above it, so
the player scrolls to reach any of it. The build may want smaller faction cards in these rooms.

## Pictures

The dashed line marks the bottom edge of the window. All six doctrines appear: the KDF three in the first two states, the
Sarim three in the third.

### 1080p (1920 x 1080)

| State | A, cards | B, table |
|---|---|---|
| You have not picked, your friend has not. Keyboard order is numbered. | [picture](cards-1080p-1-not-picked.jpg) | [picture](table-1080p-1-not-picked.jpg) |
| You have picked, your friend has not | [picture](cards-1080p-2-picked.jpg) | [picture](table-1080p-2-picked.jpg) |
| You play Sarim against a computer player, and have picked | [picture](cards-1080p-3-computer.jpg) | [picture](table-1080p-3-computer.jpg) |

### Smallest supported width (600 x 960)

600 px is the smallest short side the game accepts; below it the app shows its "small screen" card
(`packages/app/src/ui/small-screen.ts`).

| State | A, cards | B, table |
|---|---|---|
| Not picked, keyboard order numbered | [picture](cards-600-1-not-picked.jpg) | [picture](table-600-1-not-picked.jpg) |
| Picked | [picture](cards-600-2-picked.jpg) | [picture](table-600-2-picked.jpg) |
| Against a computer player | [picture](cards-600-3-computer.jpg) | [picture](table-600-3-computer.jpg) |

## How it behaves (proposed)

- **Keyboard.** The three doctrines are one stop in the Tab order. Arrow keys move between them and Space picks. Ready stays
  in the Tab order while nothing is picked, reads as unavailable, and says why under it.
- **Without colour.** Removed units carry a cross, a line through the name and, in B, the word "out". Added units carry a
  plus sign. Prices and limits show an arrow and the old number. The picked doctrine has a thick frame, a filled circle and
  the word "Picked".
- **Signature formation.** "not yet" for all six: each opens on its own after its own fairness read.

## Words

New in this mock, as first drafted (the approved words are on GH-3268):

- "Your doctrine"
- "Pick one before you get ready. It changes what your camp can build."
- "You give up", "You get", "Prices", "cheaper", "dearer"
- "Unit limit", "same", "more", "fewer", "was"
- "Signature formation", "not yet"
- "Picked"
- "{name}'s doctrine", "Still choosing…"
- "Computer's doctrine", "The room picks it when the match starts."
- "Pick a doctrine to get ready."
- B only: "out", "new", "– means not on that menu. Units not listed are the same in all three."

Already in the text catalogue (`en.json`, added with the data in slice 1) and since approved as they stand: each doctrine's name, its one-line
description and its "gives up" sentence.

## Two things this mock assumes

The design leaves these open (`docs/superpowers/specs/2026-11-17-doctrines-design.md`, section 6):

- **Question 8, your friend's pick.** Only "Still choosing…" is drawn. The design proposes showing the pick once it is made.
- **Question 9, the computer player's pick.** The mock says the room picks when the match starts. If the room picks earlier,
  the lobby could show which.

## How the pictures were made

The real versus room screen (Tel Marum) at dev `1676c8bc8`, with a faked two-seat lobby and the choice drawn into it by a
capture script kept outside the repository. Unit names, prices and limits are read from `data/`; icons are the game's unit
portraits; colours are the game's theme tokens. Headless Chromium with its default renderer, device scale 1, music off.
This is a 2D screen, so the graphics backend does not change it.
