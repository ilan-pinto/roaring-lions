**DRAFT for the lead and his lawyer. Not legal advice.**

# Legal pack (GH-1417)

Everything in this folder was written by an AI coding assistant from the contents of this repository. No lawyer has read it. None of it is in force. Nothing here is wired into the game, the Worker or a store page. The lead decides what goes to the lawyer. The lawyer decides what is true in law.

**Third version: 18 Dec 2026, from `dev` as it stood on 18 Dec 2026.** Every citation in the four files was re-checked against that tree. Each changed clause, row or question is marked **[changed 18 Dec]** in its file, and the list below names every one and why, so the lead's promotion-time legal read can cover only the change. (The deploy step that carried that read, `gh1417-legal-read`, was retired as done at the v0.135.0 deploy, PR 1760; a new step is needed if the lead wants this read on the checklist.) Nothing else in the pack moved.

**Update of 22 Dec 2026 (GH-2938):** reporting, Block and the queue lock merged to `dev` after the third version. The parts they touch were re-checked against `dev` `48f12dd4b` and are marked **[changed 22 Dec]**; see "What changed on 22 Dec" below. Other citations were not re-read.

**Update of 30 Dec 2026 (GH-3396):** every answer in the age-rating draft was checked again against `dev` `6f887fff4`. Changed rows are marked **[changed 30 Dec]**; see "What changed on 30 Dec" below. The terms draft, the privacy paragraph and the naming review were not re-read and did not change. It is still a draft for the lead and his lawyer; nothing was sent to a rating body or a store.

Second version: 18 Nov 2026, from `origin/dev` `e1845a77e`. The first was PR 1475 (15 Nov). This version catches up with what has landed or opened since: the chat safety work (PRs 1476, 1479, 1484, 1488, 1490 merged; 1492 and 1502 open), the private privacy form (PR 1481, open) and the coins-for-cosmetics switch (PR 1565, closed unmerged on 18 Nov, when the lead ruled that coins buy units; the coin clauses follow that ruling and the same day's ruling that coin-bought units work everywhere, PvP included).

| File | What it is |
|---|---|
| `terms-of-use-draft.md` | Terms for the hosted web game: the free game, the optional Google account, Roar coins, versus and chat, conduct, feedback, the code and art licences, "as is", ending, changes, contact. Each clause names the file it rests on. 21 open questions at the end. |
| `age-rating-questionnaire-draft.md` | IARC-style answers prepared from the game's actual content, as question/answer tables with a "source in repo" column and a certainty mark. Every uncertain answer is listed again in its section 10. |
| `privacy-contact-paragraph.md` | The privacy and security contact wording, copied from PR 1481 (and, for chat reports, from GH-2249 as it landed), the exact names and routes, the lead's rulings C1 to C5 and the later ones, and 7 open questions. It replaces `privacy-contact-proposal.md`. |
| `naming-review.md` | The neutral-register naming review, ruled and applied by the lead on 18 Nov 2026 (four display-text renames). Kept as the record; its census is as of `74f9a0ff3`. |

## What changed in the third version, and why

The big change is the lead's **premium ruling of 4 Dec 2026**: the game is sold once, nothing in it is sold for money, there are no paid coin packs and no store (`docs/superpowers/plans/2026-12-04-commercial-readiness-plan.md`). The rest follows from what merged since 18 Nov.

**Terms of use** (`terms-of-use-draft.md`)

1. **Header**: third-draft line.
2. **Section 1**: since 29 Nov versus rooms run in a second Worker, `roaring-lions-relay` (added by PR 1550, bound by PR 1784).
3. **Section 3** "The game is free": still true of the web build today (`WEB_DEMO_OPEN = false`). A bracket and a new question (Q21) now flag the ruling that the game is to be sold, with a free demo in the browser.
4. **Section 5**: the admin can now correct a brigade-credit balance as well as a coin balance (GH-1680).
5. **Section 6** rewritten.
   - Gone: "paid purchases are switched off", the coin-pack plan, and the "Bring your brigade" bullet.
   - Now: nothing is sold (GH-2043 removed `PURCHASES_OPEN` and the paid side); coins are earned only (GH-2046 ruling 1); every versus room uses the standard kit for both players (GH-2045, PR 2093).
   - The basis no longer cites `docs/HANDOVER.md` rows G7 and G7-R, which are gone from that file.
6. **Section 7**: "no matchmaking" is no longer true.
   - New bullet on "Find an opponent" (GH-687, PR 2233 on `main`; the `/versus/public` entry, PR 2267, on `dev` only). It is dark on the hosted game until its deploy steps run, then testers only.
   - The chat-safety design's "no matchmaking" finding is marked historical, beside the 14 Dec "A + B" ruling.
   - The block-and-report bullet follows PR 1502's current text.
   - The word filter is merged (PR 1492). Block and report are still open (PR 1502, GH-2249).
7. **Section 9**: the privacy form is merged (PR 1481). `RETENTION_MS` moved to `retention.ts` and is still 180 days.
8. **Section 10**: desktop crash reports, behind the `crash` flag (GH-1414); the desktop build sends no usage reports, but does send crash reports unless the usage switch is off.
9. **Section 11**:
   - The word lists landed, and `data/LICENSE.md` now carves them out.
   - The CC0 count is now 59, of which 56 are the project's own and 3 are Freesound recordings (PR 1906).
   - The theme and beds are flagged "licence unconfirmed" and left out of a commercial build (PR 2196). Their generator is known; its terms are not.
10. **Section 12**: D12 no longer follows a real attack (ruling 6, GH-2076), but The Long Ground arc takes its shape from a real war, named in a design dossier.
11. **Section 13**: the form is merged and live.
12. **Section 14**: the flag rows `credits`, `casual`, `crash` and `records` are added. `records` was missed on 18 Nov.
13. **Questions**:
    - Q6 is moot.
    - Q11 is built.
    - Q3, Q4, Q7, Q8, Q12, Q14 and Q18 are updated.
    - Q20 is moot as to money; only its part (c) stays.
    - Q21 is new: the sale of the game and the demo.

**Age-rating answers** (`age-rating-questionnaire-draft.md`)

1. **0**: the currency is earned only and nothing is sold. The desktop build is PLAN, and section 8 must be answered again for it.
2. **1.1**: civilians in 35 of 49 mission files.
3. **1.3**: the "prisoners" sentence is removed. Surrender is design only, not built.
4. **1.6**: two more ground marks, ejecta and wear.
5. **1.9**: ragdolls are **on** for `high` and `medium` (PR 1566, `RAGDOLL_PRESETS_LIVE`). Bodies stay on the ground.
6. **1.11**: Charge Squad is in 15 mission files.
7. **1.12**: the campaign tally of people the enemy holds.
8. **1.13**: The Long Ground arc's real-war source.
9. **3.1 and 6.1**: word counts re-run.
10. **4.3, 7.1 and 7.2**: matchmaking with strangers, and its rooms have quick chat only.
11. **6.2**: cites the premium ruling, not the retired store rule T7.
12. **7.3 and 7.4**: the filter and the form are merged. Block and report rest on open PR 1502.
13. **8.2**: the credits link LDNOOBW.
14. **8.3**: credits and versus results are among the data kept.
15. **9.1 to 9.4**: nothing is sold and no owned kit reaches PvP.
16. **Section 10**: re-listed. 1.9, 9.1, 9.4 and 1.3 are off it; 7.2 and the desktop build are on it.
17. **Section 11**: updated.

**Privacy contact** (`privacy-contact-paragraph.md`)

1. **Section 1** is rewritten. The form shipped on 24 Nov (PR 1760), C4 is spent, and migration 0007 and the wording read were done at that deploy.
2. **`PRIVACY_UPDATED`** was never re-bumped and still reads 16 Nov, so the page's "Last updated" line is stale. This is for the lead.
3. **Section 4**: PR 1502's paragraph has been re-copied. It changed after the lead's 17 Nov approval, so the new text is unread.
4. **Reader names**: there are now four names for the reader.
5. **Section 5**: retention is two steps since PR 1864: contact and ids at 180 days, the text cut down within just under 182.
6. **Section 6**: the rulings of 23 Nov (twice) and 27 Nov are added.
7. **Questions 1, 4, 5 and 7** are updated. None of the seven has an answer yet.

**Naming review** (`naming-review.md`): it was ruled and applied, and is kept as the record.
- A third-draft note.
- The `dock-model.ts` path is corrected.
- ru is now applied (PR 1542).
- `intel.strike.civilians` is now a plural form.

The three drafts keep their DRAFT, not-legal-advice header (the naming review never had one: it is a ruled record, not a draft). Nothing was published, served or wired anywhere, and no bracket was filled.

## The terms and privacy drafts, 30 Dec

Checked against `main` `5a628ce8b`, not only `dev`: every "Not released yet" mark, and the one-day account age.

- **Terms, sections 7, 9, 14 and 15:** reporting, Block and the public-match lock are on `main`, so their marks are gone.
- **Terms, section 7, "Find an opponent":** the released queue can admit every eligible member; the one-day account age is gone (GH-3241); the six-a-day limit is released. No terms wording was written: two sentences are struck through and a third needs a verb.
- **Terms, citations:** sections 7, 8, 9 and 15 and Q8 now cite `main`; section 8 adds the reserve of places for a first report of the day.
- **Privacy contact:** the merge state of Block and Report, `PRIVACY_UPDATED` (27 Dec) and the reserve for a first privacy request. The quoted `/privacy` bullets match `main` word for word.

**For the lawyer**

1. **New words for section 7.** Who can use "Find an opponent" at publication, and a full sentence for the six-a-day limit.
2. **No waiting period before a stranger.** A new account can be paired at once. The minimum age (16) is stated and not checked (terms Q5 and Q8).
3. **Live before any terms are.** Report, Block and the lock are released; no terms are served and no acceptance is recorded. A locked player gets no reason, end date or appeal (Q8).
4. **A reported member's data.** A report holds their Player ID and may hold their messages for up to 180 days. It is kept in the feedback database, and no report is part of "Download my data" (`packages/worker/src/account/tables.ts`).
5. **A lock outlives the account** (a keyed hash of the sign-in identity, up to 365 days), and the data download leaves locks out (Q19).
6. **Section 3 and Q21.** The lead ruled on 24 Dec that the whole game is free when the web game opens (GH-3128). The draft does not say so yet.
7. **Section 12** says "without blood or gore". That stops being true when GH-3103 lands.

## What changed on 22 Dec, and why

PR 1502 closed unmerged. Its work landed as Report player (GH-2911), the server's report path and queue lock (GH-2877), and chat Block and Report (GH-2249, PRs 2928 and 2930). All of it is on `dev` and none is on `main`. The queue itself is now on `main`.

1. **Terms, section 7**: new "Report a player" and "Public-match lock" items in place of the PR 1502 bullet; Block added to "Your controls"; the chat switch (GH-2718, on `main`) added; typed chat is for rooms opened with a code only; "Find an opponent" now says the released game has the queue.
2. **Terms, sections 8, 9, 14 and 15**: the report limits as built; a report's own retention; the chat switch and player reports among the switches; the lock as the one lockout tool.
3. **Terms, Q8 and Q19**: Q8 narrowed to what tools exist now, and asks whether a room opened with a code should offer Report. Q19 adds that a lock is journalled but not in the member's data download. Neither is decided.
4. **Age-rating answers**: rows 7.2, 7.3, 7.4 and 8.3, and section 10 items 5 and 6.
5. **Privacy contact**: the two `/privacy` chat bullets are approved (22 Dec); `PRIVACY_UPDATED` is current; the reader now has three names, not four.

## What changed on 30 Dec, and why

Only `age-rating-questionnaire-draft.md` changed. The game had moved in three ways since the last full check (surrender and prisoners, hidden explosive devices and the Breach order landed; reporting, Block and the queue lock were released; the one-day account age was removed), and reading it again found answers that had been incomplete.

**Answers that became stronger** (the game shows or keeps more than the draft said). These can be read alone:

| Row | Was | Is now |
|---|---|---|
| 1.2 | Civilians are hurt only as collateral. | Also: a fire-support strike can be aimed where civilians stand. It is not refused; it costs Conduct. |
| 1.3 | No surrender or prisoner code was found. | Enemies give up and are taken. The player can order a prisoner shot, at a cost of 5 Conduct. |
| 1.12 | Told, not shown. | Two missions play an abduction on screen. |
| 1.14 (new) | No row. | Hidden explosive devices, in 1 mission; a team that defuses them. |
| 1.15 (new) | No row. | Buildings are demolished; the enemy cuts a wall in 1 mission. The player's Breach order is built and not offered. |
| 7.2 | Released game admits testers only; account a day old. | The released game can admit every eligible member (the setting cannot be read here); no account age. |
| 7.3, 7.4 | Block and report on `dev`, not released. | Released. |
| 8.1 | No IP address is stored. | None as such; a daily keyed hash of it is kept for two days. |
| 8.3 | Report and lock data not released. | Released; the public queue's records are added. |

**Other changes**

1. **0**: rewritten to agree with section 1, with the two pieces of open work and the sentence each brings.
2. **1.6, 1.7**: unchanged for `dev`; marked with what they become when GH-3103 (blood) lands.
3. **1.9**: the fall starts from the pose and the rifle drops (GH-2960). The note about stale code comments is gone: they were corrected.
4. **1.12**: also marked with GH-3202 (the story film) and GH-3103.
5. **1.13** (weaker): no Arabic voice take ships, so only Hebrew is heard today.
6. **2.2**: lists prisoners and devices.
7. **3.1**: word count re-run; still no hits.
8. **10**: only what is still uncertain. Block and report left it; prisoners, what is drawn, and devices joined it.
9. **11**: updated.

**Recounted and unchanged:** civilians in 35 of 49 mission files (1.1), the Charge Squad in 15 (1.11), hostages in 7 (1.12). Those rows keep their old marks.

**Not changed here, but seen:** `terms-of-use-draft.md` still marks Block, Report and the lock "Not released yet". They are on `main`. It needs its own pass.

### How the mission counts were made

Run from the repository root. "Issued" means the mission gives the player the unit: in its starting force (or as that unit's `upgrades_to`) or as a reinforcement. Units a player builds or owns are not counted.

```python
import json, glob
missions = [json.load(open(p)) for p in glob.glob('data/missions/*.json')]
units = [json.load(open(p)) for p in glob.glob('data/units/**/*.json', recursive=True)]

def issued(m):
    out = set()
    for p in m.get('starting_force', []):
        out |= {p['unit'], p.get('upgrades_to')}
    for t in m.get('triggers', []):
        if t['do']['kind'] == 'reinforce':
            out |= {p['unit'] for p in t['do'].get('units', [])}
    return out

def can(ability):
    return {u['id'] for u in units if ability in u.get('abilities', [])}

print(len(missions))
print(sum('"civilians"' in json.dumps(m) for m in missions))
print(sum('"charge_squad"' in json.dumps(m) for m in missions))
print(sum('"hostages_place"' in json.dumps(m) for m in missions))
print(sum(bool(m.get('devices')) for m in missions))
print(sum(bool(issued(m) & can('defuse')) for m in missions))
print(sum(bool(issued(m) & can('demolish')) for m in missions))
print(sum('breach_team' in issued(m) for m in missions))
print(sum(any(p.get('stance', {}).get('kind') == 'breach' for p in m['enemy'].get('garrison', [])) for m in missions))
print(sum(any(t['do']['kind'] == 'abduct' for t in m.get('triggers', [])) for m in missions))
```

It printed, on 30 Dec: 49, 35, 15, 7, 1, 11, 20, 5, 1, 2.

## How to read the citations

- A path, or a path and a symbol, is the file an answer comes from, on `dev` as of 18 Dec 2026 (the third version). A row not marked **[changed 18 Dec]** was re-checked and still holds. A part marked **[changed 22 Dec]** was read on `dev` of 22 Dec. In the age-rating draft, every row was read again on 30 Dec; a part marked **[changed 30 Dec]** differs.
- **Open PR n** means the fact is true only once that pull request merges. Re-check it then.
- **Open work GH-NNN** (age-rating draft) marks an answer that changes when work on that issue lands.
- **(not verified)**, **CHECKED** or **UNCERTAIN** means I looked and could not settle it. That is weaker than a proof.
- **PLAN** (age-rating draft) marks an answer that rests on a lead ruling not yet built, such as the desktop build of the bought game; it is true of the game only once it ships.
- Word searches read `packages/app/src/i18n/en.json` and `data/locales/en/*.json`.

## What is deliberately blank

Brackets `[LIKE THIS]` belong to the lead or the lawyer: the operator's legal name and address, the game address at launch, governing law, the age floor per market, liability, a general contact. No placeholder may ever be committed into the Worker's privacy page: `packages/worker/src/privacy-page.ts` answers 503 unless the contact and the age are real, and it refuses text containing `TBD`, `TODO`, `<lead>` or `example`.

## Re-check this pack when

- the terms draft is next opened: reporting, Block and the queue lock are on `main`, so its "Not released yet" marks are due to go (the age-rating draft was brought up to date on 30 Dec);
- blood lands (GH-3103) or the story film lands (GH-3202): change the answer and drop the "Open work" mark;
- a shipped mission or a room offers the Breach order, another mission gets explosive devices, or Arabic voice takes ship;
- the lead rules on a Report in rooms opened with a code;
- "Find an opponent" opens beyond its tester list (the `casual` flag set to `open`), or that flag's meaning changes;
- the web demo cut is switched on (`WEB_DEMO_OPEN`), the desktop build ships, or a store build (Steam, GH-200) exists, which brings its own content survey and the sale's terms (terms Q3, Q21);
- the lead rules on the legacy `paid` zeros (GH-2046, option A or B), or anything is ever sold in the game;
- open PR 2304 (GH-2248, branched upgrade tiers, part of GH-1384) merges: no clause rests on it, but the Stores grow;
- avatar uploads are served;
- the audio licences of item 3 are settled (`docs/ASSET_PROVENANCE.md`).
