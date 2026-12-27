# Title

app(GH-3059): Ein Qasab is listed in Free Play, timed in a fight against a dry map

# Body

## Summary

Ein Qasab, the first of the three rain maps, gets its card in the Free Play picker now that it draws its own trees. Ein Qasab III and
Jebel Matar stay off the list. **Cut from the trees PR's branch (`claude/gh3059-rain-trees`): merge that one first.**

- One entry leaves `UNLISTED_MAP_IDS`; the tests that pin the list and the README's map count follow (56 to 57). The card's sentence, in
  all five languages, and its map picture were already there and are unchanged.
- The wetland comment in `terrain-themes.ts` no longer says the trees are stand-ins, or that the maps are Free Play only.
- Since 18 Dec (GH-2751) Free Play is on the menu in a development build only, so players see no change and there is no release line.

**A fight costs about what it costs on a dry map of the same size** (`wadi_halam_basin`, 48x48, the same forces; M3 Pro, Metal, 1440x900
at DPR 2, 30 s of battle, three runs). Median frame, rain minus dry:

| Quality | Play zoom | Close (2.2) |
|---|---|---|
| High | 21.1 against 21.6 ms (-0.5) | 20.5 against 20.3 (+0.2) |
| Medium | 17.3 against 17.6 (-0.3) | 17.0 against 16.7 (+0.3) |
| Low | 14.6 against 14.3 (+0.3) | 14.1 against 13.3 (+0.8) |

The dry battle was the hotter one (517 shots against 306 at play zoom), so this says "about the same", not "cheaper". The times include
a readback and are for comparing, not frame rates.

**How troops stand out** (share of the figure that differs clearly from the ground, play zoom, without the side ring and marker):

| Figure | Wet road | Marsh | Wet grass | Dry road | Dry grass |
|---|---|---|---|---|---|
| KDF rifle squad | 71% | 64% | 58% | 75% | 70% |
| Sarim riflemen | 25% | 15% | 58% | 63% | 71% |
| Militia cell | 35% | 17% | 63% | 52% | 65% |
| Civilians | 68% | 59% | 88% | 62% | 79% |

Enemy infantry is the weak spot on wet road and in the marsh. Nothing is called passed: the lead names the bar. The full tables and the
method are in `docs/notes/gh3059-ein-qasab-free-play/README.md`.

Part of GH-3059.
Closes: none (two rain maps stay off the list)

**Risk class:** R1 app

## Gates run locally

`pnpm factory:verify -- --base=60184cd41` (this PR's own commit; the trees PR's head passed the full run, `validate:meshes` included) at
`d83d4337c`, all passed in 76 s:

- validate:ui, lint, tests:colocated, tests:readers, typecheck, release-notes, falsification: pass
- also the whole of `packages/app/src/ui` and `i18n`, the sandbox boot of every map, `terrain-defaults` and `store_copy`: 4,644 tests, pass

## Domain skills consulted

None: the art files come from the trees PR, which names its own.

## Falsification

With `ein_qasab` put back into `UNLISTED_MAP_IDS`, `sandbox-menu.test.ts` and `readme_claims.test.ts` are red:

```
Tests  9 failed | 52 passed (61)
× lists Ein Qasab (GH-3059), the first rain map: a card with its name and its marsh line, linking to its free-play route
× "57 listed maps" (GH-3059: Ein Qasab; ...) is the maps on disk minus the picker's unlisted ids
```

## Release notes

Release-notes: none (tooling)

## Art and AI disclosure

None in this PR.

## Test plan

- [ ] CI
- Not measured: the other two rain maps in a fight, vehicles against wet ground.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
