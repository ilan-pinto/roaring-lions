# PR texts for the blood stack and the enemy in the rain, 28 Dec 2026

Order: GH-3179 first, then 1, 2, 3. Number 4 stands apart; the lead approved its look and line, and it waits only for the release. All are on dev 1676c8bc8 (v0.142.0).
1, 2 and 3 are stacked: each branch holds the ones before it, so open the next PR once the one before is in dev.

---

## 1. `claude/gh3103-blood`

**Title:** render(GH-3103): blood on fallen and wounded soldiers, with a switch in the settings

### Summary

Fallen and wounded soldiers of both sides now show blood: a stain on the uniform, a pool under the body once he is down, and a few drops
when he is hit. It dries and darkens. Civilians never bleed, and nobody loses a limb. A "Blood" switch in Settings (Video), on for new
players, turns all of it off from the next mission on. Strength, look, help text and both release lines are the lead's (GH-3103).

- One gate decides who may bleed (`units/blood-gate.ts`), and refuses by default. A test walks the whole unit catalogue.
- A pool is drawn only where the player can see at that moment, so it never gives away an enemy who died out of sight.
- A rescued man's pool dries faster and is gone a minute later. A dead man's stays.
- `low` throws no drops. The pool and the stain stay.
- No sim change. Both renderers draw it.

**New since the last review:** a dead man's pool is given up if his body has not come to rest in ten seconds. Those seconds were real
time, but a physics fall stops while the game is paused, so a pause of over ten seconds, or a hidden tab, lost the pool. The wait now
takes the smaller of the game's time and the frame's. A reader who had not seen the code before found it.

**Cost:** with 60 men on the field and 22 bodies down, the median frame is 8.4 ms with blood and 8.2 on dev on High, and 6.1 against 5.8 on
Low; Medium was too noisy to tell (6.7 against 7.8). 23 Dec, commit f7fe7a759, Apple M3 Pro, Metal, three runs each.

**For the merge**
- **The gated `aftermath` picture may move.** Blood adds a kind of ground mark and three colours to the one shader that draws every ground
  mark, and `aftermath` is a picture of ground marks. No soldier is in that frame and every other kind of mark keeps its own colour, so any
  change should be rounding, not blood. If red or a pool shows there, that is a fault: do not bless it. `ragdoll` should not show blood
  either (its bodies are drawn for show and never pass the blood code). `combat` has real deaths and will show blood; it is report-only.
  Read from the code: no scene was captured on this branch. Bless from CI, after looking.
- `docs/legal/terms-of-use-draft.md`, line 147, still says "without blood or gore". That stops being true when this ships.
- Whichever of this stack and `claude/gh3136-photo-no-fx` lands second adds the drops to that branch's list of things the minimap picture
  hides: `...(this.bloodSpatter === null ? [] : [this.bloodSpatter.mesh]),`. The rings' line next to it stays.

Closes GH-3103

**Risk class:** R2 render

### Gates run locally

`pnpm factory:verify`:

- validate:ui: pass (1s)
- validate:data: pass (2s)
- lint: pass (61s)
- tests:colocated: pass (9s)
- tests:readers: pass (77s)
- typecheck: pass (74s)
- release-notes: pass
- falsification: pass
- result: all passed; 225s; HEAD 1b14239e40d6a8be871cf198a679859632ccc8f5

Twin check with `--base=origin/dev`: pass. `npx vitest run packages/render`: files 500 passed | 1 skipped (501); tests 8131 passed | 8 skipped (8139).

Those runs were on the head before the last commit, which changes only `docs/legal/age-rating-questionnaire-draft.md`.

### Domain skills consulted

None: the look was picked by the lead from pictures of a trial build.

### Falsification

Each check was seen red. The newest: `ThreeRenderer.blood-pool-frames.test.ts` runs real frames on the shipped models. Its pause and
hidden-tab cases were red before the fix, and five one-line breaks turn it red. `blood_gate.test.ts` goes red when the gate always says
yes, when the civilians' side is forgotten, and when a civilian is entered as a soldier. `blood-marks.test.ts` goes red on six breaks.

### Release notes

`data/release-notes/next.d/GH-3103.json`, both lines approved by the lead on 28 Dec.

### Art and AI disclosure

None: no pictures or models, only shader rules and three palette colours.

### Test plan

- [ ] CI
- [ ] The lead or the manager looks at any gated scene that moves before it is blessed

---

## 2. `claude/gh3117-blood-warmup`

**Title:** render(GH-3117): soldiers are warmed while a mission loads (WebGPU renderer)

### Summary

On the WebGPU renderer (`&gpu=webgpu`, sandbox only) the first fallen man of a mission cost a 48 ms frame and the first wounded man 119,
because their shaders were built in that frame. The first frame of a mission, behind the loading screen, now draws every loaded soldier
type once, far off the map. The first fall is now 11 to 13 ms and builds nothing. Loading takes 0.35 to 0.55 s longer on that renderer.
The normal renderer does not change.

One fix with it: on WebGPU a wounded man had lost his brightness floor and drew darker than on the normal renderer.

The timings are from 24 Dec and were not repeated on this head. They and the method are in `docs/notes/gh3117-node-warmup/README.md`.

Closes GH-3117

**Risk class:** R2 render

### Gates run locally

`pnpm factory:verify`:

- validate:ui: pass (1s)
- validate:data: pass (2s)
- lint: pass (40s)
- tests:colocated: pass (7s)
- tests:readers: pass (58s)
- typecheck: pass (48s)
- release-notes: pass
- falsification: pass
- result: all passed; 156s; HEAD 569181abab9cb370beef75bf9afc0fe0be8e1055

Twin check with `--base=origin/dev`: pass. `npx vitest run packages/render`: files 501 passed | 1 skipped (502); tests 8141 passed | 8 skipped (8149).

Those runs were on the head before the last commit, which changes only `docs/legal/age-rating-questionnaire-draft.md`.

### Domain skills consulted

None: no art, terrain or effect change; this is when a shader is built.

### Falsification

`ThreeRenderer.blood-warm.test.ts` goes red on 25 one-line breaks, listed in its header. `tools/blood-programs.mjs` with the warm-up off
exits 1 and names the 3 pipelines the first fall built.

### Release notes

Release-notes: none (flagged-off)

### Art and AI disclosure

None.

### Test plan

- [ ] CI

---

## 3. `claude/gh3167-vehicle-warmup`

**Title:** render(GH-3167): the first frame of a mission draws one of every vehicle type it has loaded

### Summary

The first time a kind of vehicle came into view, its pictures were uploaded and its shaders built inside one frame: a freeze of 51 to 117 ms.
The first frame of a mission now draws one of each vehicle type it has loaded, far off the map. A wave's vehicle then arrives, drives and
dies in frames of 8 to 18 ms. On the sandbox-only WebGPU renderer it was 61 to 112 and is now 10 to 19. The first vehicle death of a page
still costs 35 to 45 ms: that is the smoke and fire picture's own first draw.

**Graphics memory:** it is taken at the start instead of during play, and never past the limit of 1015 MiB: the first frame counts what the
mission holds and stops in time. All 48 missions that load a vehicle warm every type. With everything seen, the heaviest mission reads
1013 MiB, one more than without this.

**Loading:** the first frame after the Deploy click was 0.07 to 0.25 s longer on the three missions measured (24 Dec).

Timings and memory were read on 28 Dec on dev 554cb0a15, before Tel Marum's new land, and not again on this head. Method and tables:
`docs/notes/gh3167-vehicle-warmup/README.md`. Vehicles that load only when they are ordered are not covered, so GH-3167 stays open.

Closes: none (case 1 of 2). Part of GH-3167

**Risk class:** R2 render

### Gates run locally

`pnpm factory:verify`:

- validate:ui: pass (1s)
- validate:data: pass (1s)
- lint: pass (39s)
- tests:colocated: pass (9s)
- tests:readers: pass (65s)
- typecheck: pass (64s)
- release-notes: pass
- falsification: pass
- result: all passed; 178s; HEAD 8e89d3a8368d5682a7f58c5caa65472e33510249

Twin check with `--base=origin/dev`: pass. `npx vitest run packages/render`: files 504 passed | 1 skipped (505); tests 8163 passed | 8 skipped (8171).

Those runs were on the head before the last commit, which changes only `docs/legal/age-rating-questionnaire-draft.md`.

### Domain skills consulted

None: no art, terrain or effect change; this is when a picture goes to the GPU.

### Falsification

`ThreeRenderer.vehicle-warm.test.ts` goes red on 18 one-line breaks, `ThreeRenderer.vehicle-warm-node.test.ts` on 11, and the memory limit's
tests on 19. The list is in the note's PR text.

### Release notes

`data/release-notes/next.d/GH-3167.json`, approved by the lead on 28 Dec.

### Art and AI disclosure

None.

### Test plan

- [ ] CI

---

## 4. `claude/gh3059-enemy-rain-read` (look and line approved by the lead, 28 Dec)

**Title:** render(GH-3059): enemy soldiers are easier to see in the rain.

### Summary

In the rain only our own soldiers were brightened. Enemies on the wet road and in the marsh were hard to tell from the ground: 12 to 25% of a
figure stood out clearly, against 54 to 63% on a dry road. Enemy soldiers now get the same treatment with numbers of their own (2.5 times
brighter, against 6 for ours), which reads 56 to 66% there. Ours, civilians, vehicles and every dry map are unchanged. The lead approved the look on 28 Dec (GH-3059).

Two types still read below that: the ATGM cell on a wet road, and the RPG motorcycle.

**Pictures:** `docs/review/GH-3059-enemy-rain-sheet.jpg` on `claude/gh3059-pr-text` (132de9d18), before beside after.

**WebGPU:** each side's cloth keeps its own numbers there too. The twin check asked, a test now shows it, and one comment that gave an
outdated reason is corrected. No picture was taken on WebGPU.

Closes: none (one part of the rain maps' list). Part of GH-3059

**Risk class:** R2 render

### Gates run locally

`pnpm factory:verify`:

- validate:data: pass (1s)
- lint: pass (31s)
- tests:colocated: pass (2s)
- tests:readers: pass (12s)
- typecheck: pass (39s)
- release-notes: pass
- falsification: pass
- result: all passed; 86s; HEAD dbffcf4eb446cc7834103bc8c590b4707e878f3b

Twin check with `--base=origin/dev`: pass. `npx vitest run packages/render`: files 495 passed | 1 skipped (496); tests 8069 passed | 8 skipped (8077).

### Domain skills consulted

rts-art-direction: a unit has to stand out from the ground it is on. The ring and marker colours are not touched.

### Falsification

Eight one-line breaks, each seen red: seven are listed in the first commit, and the eighth makes the WebGPU renderer read the default
numbers for everyone. The new WebGPU test also catches two of the seven.

### Release notes

`data/release-notes/next.d/GH-3059.json`, approved by the lead on 28 Dec: "Enemy soldiers are easier to see in the rain, most of all on wet
roads and in the marsh."

### Art and AI disclosure

None.

### Test plan

- [ ] CI
