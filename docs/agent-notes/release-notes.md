# Release notes: drafting `next.json` (GH-1622)

Each release on `main` publishes player-facing notes in two places: the in-game panel and the GitHub release. They are
drafted on `dev` in `data/release-notes/next.json` before each promotion. **The lead approves the wording inside the
promotion PR** (its diff shows the file, and its body has a "Release notes" line with the counts). An agent drafts it
and never approves it.

## The file

```json
{
  "version": "next",
  "units": ["The Namer carrier joins the KDF camp menu."],
  "rules": ["Smoke now blocks sight for 30 seconds after it lands."],
  "fixes": ["Tanks no longer spin on the spot before reversing."]
}
```

- `units`: new units a player can field or meet. Shown under **New units**.
- `rules`: new or changed rules, features, screens and options. Shown under **Rules and features**.
- `fixes`: bugs a player would have noticed. Shown under **Fixes**.
- Each entry is one line of 1 to 160 characters with no leading or trailing space. Any section may be empty, and no
  other key is allowed (`data/schemas/release_notes.schema.json`). If all three are empty, the release says "No
  player-facing changes".
- You only ever edit `next.json`. The release step on `main` renames it to `v<X.Y.Z>.json`, rewrites its `"version"`,
  writes a fresh empty `next.json` in the same bump commit, and publishes the GitHub release from it
  (`tools/ci/release-notes-md.mjs`). Never hand-edit a released `v<X.Y.Z>.json`.
- If `gh release create` fails after the tag push, a re-run of the job skips the release: main's tip is now the bump
  commit, so the job's "release only from main's tip" step stands aside. The release is then made by hand with the same command:
  `gh release create v<X.Y.Z> --verify-tag --title v<X.Y.Z> --notes-file <the rendered file>`, where the file comes
  from `node tools/ci/release-notes-md.mjs render --version=<X.Y.Z> --out=<file>`.

## How to draft it

1. **Do not draft until `main` has been merged back into `dev` after the last release.** This back-merge is
   REQUIRED after every release, and it must come before any drafting. The release step empties `next.json` on
   `main` only, and the promotion's merge base stays at the last promoted `dev` tip. So ANY edit to `dev`'s
   `next.json` made before the back-merge collides with `main`'s emptied file at the next promotion. Dropping the
   shipped entries by hand does not help: the conflict is on the file, not on the entries. **The route: after each
   release, the steward opens a main to dev PR and merges it with a merge commit (`merge_method: merge`), never a
   squash**, because a squash would not move the merge base, so the conflict would remain. The alternative: the lead
   fast-forwards `dev`, which works when `dev` has not moved since the promotion. It is their step, not yours. If it has not happened, stop and say so. The promotion PR's line
   reports both failures: an entry that is word for word one from a released file on `main` ("N of them already
   shipped"), and `next.json` conflicting between `main` and `dev` (a read-only `git merge-tree` check).
2. **List what is going out:** `git log --first-parent --format='%h %s' origin/main..origin/dev`. That is one line per
   merged PR, the same range the promotion PR's changelog reads.
3. **Keep only what a player can see or feel:** a new unit, a new or changed rule, a screen or an option, a balance
   change that shows in play, or a bug a player would have hit. Drop docs, specs, tests, CI and tooling, refactors,
   build and hosting work, translations still staged, and anything shipped OFF behind a flag. For a fix, check the PR
   body to see whether it was ever live for players. A regression that never reached `main` is not a fix to them.
4. **Write each entry in plain player English:**
   - say what changed for the player, in game words they already know ("the camp menu", "smoke", "the Garage"), not
     how it was built;
   - one fact per entry, present tense, a full sentence with a full stop;
   - use the unit's display name ("Namer"), never its file id;
   - numbers are fine; write a long one with separators ("1,500,000").
5. **Run `pnpm validate:data`.** Its filter gate (`tools/validate_release_notes.mjs`) names the file, the section, the
   index and the offending word.
6. **Commit `next.json` on its own branch and open a PR to `dev`.** Put "HOLD FOR LEAD: copy" in its title, like any
   other player-facing copy. The lead can reword it there or in the promotion PR.

## Fragments (Q8, 24 Nov 2026)

`next.json` is a hot file, so a PR may write its OWN note instead: `data/release-notes/next.d/GH-<issue>.json`.

```json
{ "units": [], "rules": ["Smoke now blocks sight for 30 seconds after it lands."], "fixes": [] }
```

- The same three sections and the same wording rules and filter gate as `next.json`. No `"version"` key (or
  `"version": "next"`); an optional `"$comment"` string is allowed and never published. The file name must match
  `GH-<digits>.json`: `pnpm validate:data` names a bad one, and runs the schema and the filter gate over every fragment.
- **`next.json` still works, unchanged.** Use it, a fragment, or both. `factory:verify` accepts either as the release note.
- **The fold** (`tools/ci/release-notes-fold.mjs`, pure): `next.json`'s entries first, then the fragments by issue
  number ascending, numerically (GH-9 before GH-10), each section on its own. An entry word for word equal to an earlier
  one in the same section is dropped (the first stays) and reported; text is never changed.
- **Who reads the fold:** the cut (`release-notes-md.mjs cut` writes `v<X>.json` as the fold, deletes every fragment and keeps
  `next.d/.gitkeep`; the `version` job stages that deletion with a path-scoped `git add -A data/release-notes/next.d`), the
  version decision (`tools/decide_version.mjs`), the promotion PR's "Release notes" line (counts the fold and says how many
  entries came from fragments) and `release:align` (a fragment left on `main` after the release is a false line).
- The back-merge above still applies to `next.json`. A fragment is a new file with a unique name, so it cannot collide.
- Never add a fragment by hand to a promotion; the first real fold is supervised by the lead.

## Never in an entry

- **Ids, refs or hashes:** no PR or issue number ("PR 1547", "GH-1622", a hash sign and digits), no git hash, no
  snake_case id (`mbt_lavi`, `time_limit_s`, anything with an underscore), no file path, no @handle.
- **Administration, legal, telemetry or sensitive data:** nothing about accounts' storage, analytics, stats pages,
  admin tools, privacy, licences, contributor agreements, passwords, tokens or secrets. This holds even when a change
  touches them: if a player-visible part remains ("You can now delete your account from Profile"), say only that.
- **How the game is built or run:** hosting, the Worker, databases, migrations, CI, workflows, deploys, the people and
  agents who make it.

### The filter gate, and its word-boundary decision

The gate refuses these words, case-insensitive: worker, telemetry, D1, privacy, legal, licence, license, CLA, secret,
password, token, stats, CI, workflow, deploy, wrangler, Cloudflare, migration, admin, steward, agent.

They match **whole words, plus a simple plural** ("-s" or "-es"). A word is a run of letters and digits, so:

- "agents", "workers", "tokens" and "admins" are refused, and so are "agent's" and "CI-only", because an apostrophe
  or a hyphen ends a word;
- "civilians" (CI), "illegal" (legal), "status" (stats), "agency" and "secretly" pass, because the denied word is only
  part of a longer word;
- other inflections are **not** caught: "deployed", "deploying", "licensed", "administration". The gate is a net, not
  the review. Do not write them either.

Some denied words have a game sense. Rephrase rather than fight the gate: "deploy your mortars" becomes "set up your
mortars", "unit stats" becomes "unit figures" or "the unit card", and a "secret objective" becomes a "hidden objective".

It also refuses "PR" or "GH" followed by digits, a hash sign followed by digits, a run of 7 to 40 hex characters with
at least one digit in it (a git hash; "defaced" is hex but has no digit and passes, while "1500000" is refused, so
write "1,500,000"), any underscore, any "@", a URL (`http://` or `https://`), and a path-like token (a slash between
letters or digits: `data/units/x.json`, but also "CI/CD", "and/or" and "24/7": reword them).

Before it matches, the gate folds the entry to NFKC and removes format characters, so fullwidth "ＣＩ" and "D１" read as
"CI" and "D1". A zero-width space or a soft hyphen hidden inside a word ("C<zero-width space>loudflare") is refused for
itself, and the word it hid is refused too. A look-alike letter from another script (a Cyrillic "С" in place of a
Latin "C") is not folded, so the gate refuses any word that holds both a Latin letter and a Cyrillic or Greek letter
(GH-2374): "Сloudflare" is refused for the mix, with its own reason. A word wholly in Cyrillic or Greek is not refused
by that rule, and NFKC turns a micro sign into a Greek mu, so write "microseconds", never "5µs". A combining mark,
visible or not, counts as part of the word, so it cannot split a mixed word in two. Every other code point a renderer
draws as nothing (Unicode's default-ignorable set: the combining grapheme joiner U+034F, all the variation selectors,
the Mongolian ones included, the Khmer inherent vowels and the Hangul fillers) is removed by the fold (GH-2427), so
"C<U+034F>loudflare" is read, and refused, as "Cloudflare". They are not refused for themselves: an emoji's variation
selector is ordinary text. **Known gap:** a look-alike from any other
script (Armenian, Cherokee and the like), or a word written wholly in look-alikes, is not caught. The lead's review is
the net for that.

## Good and bad

| Bad | Why | Good |
|---|---|---|
| `app: the lobby seats the computer on 25 of the 31 versus cells, either faction (GH-1390) (PR 1595)` | a commit subject: its prefix, its refs, and "cells" is our word, not the player's | "You can now play the computer on most versus maps, as either side." |
| "Fixed `mbt_lavi` turret slew regression from f9b59a582." | id, hash, and builder's words ("slew", "regression") | "The Lavi's turret turns smoothly again." |
| "Telemetry events now go to D1 through the Worker, and the stats page has an admin login." | telemetry, D1, Worker, stats, admin: nothing a player sees | (nothing: leave it out) |
| "The relay split moves match rooms onto a second worker; agents ran a staging migration." | hosting work, worker, agents, migration | (nothing: leave it out) |
| "Beit Sahwan IV: civilians moved clear of the force, grown to fifteen, with musters." | a design note, with "musters" as jargon | "Beit Sahwan IV: fifteen civilians now gather away from your troops at the start." |

## The version it cuts

The `version` job decides the release from two signals and takes the stronger (lead, 19 Nov 2026; the rule is
`tools/next_version.mjs`, read by `tools/decide_version.mjs`):

| Signal | Minor | Patch | Nothing |
|---|---|---|---|
| **The notes**: `next.json` at the commit being released | any `units` or `rules` entry | only `fixes` entries | all three empty, no file, or not JSON |
| **The commits** since the last `v*` tag (`BUMP_BY_TYPE`) | any `feat:` | any other player-facing type (`app:`, `data:`, `fix:`, `sim:` ...) | only `docs:`, `ci:`, `tools:`, `chore:` ... |

- **Why the notes.** Our squash titles are `app:`, `data:`, `ci:` and the like, almost never `feat:`, so the commit
  rule alone gave a patch to 87 commits whose notes carried 16 rules and 2 fixes: main's merge 599d38012 was cut as
  v0.134.1, not v0.135.0. The notes are the lead's own account of what a player gets, so a `units` or `rules` entry is a
  minor. That is one more reason to sort each entry into the right section: a fix drafted under `rules` cuts a minor.
- **When the notes say nothing** the commit rule decides exactly as before: a docs-only push still cuts nothing, a
  hotfix straight to `main` a patch. Since the stronger wins, a `feat:` commit still cuts a minor whatever the notes say.
- **Nothing cuts a major.** A breaking marker (`feat!:`) is read as its type, as before.
- **Read at HEAD, before the rename.** `decide` runs before "Write, commit and tag" moves `next.json` to
  `v<X.Y.Z>.json`, and reads it from the pushed promotion merge with `git show HEAD:data/release-notes/next.json`, never
  from the working tree. The run log's `boundary:` line counts the notes' sections and names their bump.
- **Pinned** in `tools/src/next_version.test.ts` (the rule) and `tools/src/decide_version.test.ts` (scratch promotions,
  the 599d38012 notes among them as `tools/src/fixtures/release-notes-599d38012.json`, and the step order in `ci.yml`).

## The cut tag

Every promotion also tags the `dev` commit it promoted (lead, 19 Nov 2026), so "what went out in vX" is one ref:
`cut/vX.Y.Z`, annotated, on the promotion merge commit's SECOND parent (main is the first parent, the promoted `dev`
tip the second). The first was made by hand: `cut/v0.134.1` on 7a5434987, for v0.134.1, the release cut from main's
merge 599d38012 (PR 1634). The automation starts with the next release.

- **The release step makes it.** After the `version` job has pushed `vX.Y.Z` and published the GitHub release, its
  last step runs `node tools/ci/cut-tag.mjs --release=vX.Y.Z --merge=$GITHUB_SHA --dev=origin/dev --remote=origin`.
  `$GITHUB_SHA` is the pushed merge commit, named explicitly: by then `HEAD` is the bump commit, which has one parent.
  No release cut (a docs-only promotion), no cut tag.
- **It skips, with a log line and a `::warning::` annotation, never a failure,** when the pushed commit has no second
  parent, when that parent is not on `origin/dev`, or when `cut/vX.Y.Z` already exists here or on origin. An existing
  cut tag is never moved, deleted or forced, so a hand-made one wins; when it sits on another commit than the promoted
  one the warning says so (`cut/vX exists on <sha>, not on the promoted <sha>; left alone`). The step is
  `continue-on-error`: a failure costs the cut tag and nothing else.
- **The name never matches `v*`.** `tools/decide_version.mjs` finds the last release with
  `git describe --tags --match 'v*'`. A cut tag can be the nearest tag to main's tip before vX exists (the hand-made
  `cut/v0.134.1` sits one commit below the merge 599d38012): read as a release, it would have made the range
  the merge commit alone, which `--no-merges` empties, and v0.134.1 would never have been cut. Never rename it into
  `v*` (`v-cut/...` included), and never make a `v*` tag from this step.
- **Pinned** in `tools/src/ci/cut-tag.test.ts`: the name, decide_version's real `lastTag` against a scratch repository
  holding `v0.1.0` and a newer `cut/v0.2.0` (it must answer `v0.1.0`), and the create and skip paths against a scratch
  repository with a bare `origin`.
- **By hand**, if the step failed: `git tag -a cut/vX.Y.Z -m "Branch cut for vX.Y.Z" <merge>^2` and
  `git push origin refs/tags/cut/vX.Y.Z`. What a release took from `dev`: `git log --first-parent cut/vA..cut/vB`.

## Where it is checked

- Schema: `data/schemas/release_notes.schema.json`. Filter gate and filename rule: `tools/validate_release_notes.mjs`,
  tested in `tools/src/validate_release_notes.test.ts`. Both run in `pnpm validate:data`.
- The promotion PR line: `notesLine` in `tools/ci/promotion-pr.mjs`, which only counts entries and never quotes them.
- The release step: the `version` job in `.github/workflows/ci.yml`, with `tools/ci/release-notes-md.mjs` (tested in
  `tools/src/ci/release-notes-md.test.ts`).
- The cut tag: `tools/ci/cut-tag.mjs`, the `version` job's last step, tested in `tools/src/ci/cut-tag.test.ts`.
- The version a release cuts: `tools/next_version.mjs` (`notesBump`, `BUMP_BY_TYPE`) and `tools/decide_version.mjs`,
  tested in `tools/src/next_version.test.ts` and `tools/src/decide_version.test.ts`.
