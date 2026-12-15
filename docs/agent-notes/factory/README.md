# Factory playbooks

How each station of the code factory learns for next time (design: `docs/superpowers/specs/2026-11-24-code-factory-design.md`,
section 8.5, ruling Q16). The repository is public: nothing here may carry a usage figure, a token count, a link to a private
page, or a page or session identifier (`tools/src/factory/playbooks.test.ts` refuses them).

## The loop

1. **An escape gets a post-mortem**, written by the station's agent as an ISSUE COMMENT, freely and without review. It is
   blameless and factual. Use the template below.
2. **The fix goes where the next run reads it.** A mechanical check beats a playbook line: a gate-matrix row, a verify rule,
   a test, a reviewer checklist line. Only when no check can catch it does it become one playbook line.
3. **A playbook line is added ONLY by a reviewed PR** into the station's file here. Each station file holds at most 20
   entries. Over 20, the PM prunes in review (the `factory-auditor`, deferred for now, will do it later): a line goes when a
   mechanical check covers it, or when it has not repeated in 60 days.
4. Each station's agent reads its own file at start, as agents read `falsification-casebook.md`.

## Post-mortem template

Post this as a comment on the issue or PR that escaped:

```
Post-mortem: <one-line title>
- What the check missed: <the escape, and which check should have caught it>
- Why: <the shape of the gap: unable to fail, wrong scope, never run, stale, and so on>
- Smallest fix: <the one change that would have caught it; say whether it is a mechanical check or a playbook line>
```

## Entry format

Every entry in a station file is one line:

`- <YYYY-MM-DD> · <escape ref: GH-NNN or PR NNNN> · <lesson>`

The separator is the middle dot. Write issue refs as GH-NNN and PR refs as PR NNNN, never with a hash sign.

## Stations

`s1-intake.md`, `s2-design.md`, `s4-build.md`, `s5-verify.md`, `s6-review.md`, `s7-train.md`, `s8-bless.md`, `s9-release.md`.
(S0 is control, S3 is the lead's ruling: neither has a playbook.)
