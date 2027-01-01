#!/usr/bin/env python3
"""python3 ranges.py <run.json>: the change in KDF's share with its 95% range, and the medic's own numbers.

The same seed is played with and without the medic, so the range is a paired one. It is a bootstrap over SEEDS:
a seed is drawn with all its games (every map and goal), so games that share a seed are never counted as independent.
The plain paired formula is printed beside it as a cross-check.
"""
import json, sys
import numpy as np

d = json.load(open(sys.argv[1]))
runs, base, S = d["runs"], d["base"], d["seeds"]
by = {(r["map"], r["matchup"], r["winMode"] or "annihilation", r["arm"], r["seed"]): r for r in runs}
cells = sorted({k[:3] for k in by})
rng = np.random.default_rng(3508)
PICK = rng.integers(0, S, size=(10000, S))


def arrays(cell, arm):
    rs = [by[cell + (arm, base + n)] for n in range(S)]
    return (np.array([r["winner"] == "kdf" for r in rs], float), np.array([r["winner"] != "draw" for r in rs], float), rs)


def reading(group, arm):
    kw = np.zeros(S); dw = np.zeros(S); km = np.zeros(S); dm = np.zeros(S)
    gained = lost = draws = 0
    meds = []
    for c in group:
        a, ad, _ = arrays(c, "without")
        b, bd, rs = arrays(c, arm)
        kw += a; dw += ad; km += b; dm += bd
        gained += int(((b == 1) & (a == 0)).sum()); lost += int(((b == 0) & (a == 1)).sum())
        draws += int((1 - ad).sum() + (1 - bd).sum())
        meds += rs
    n = S * len(group)
    diff = 100 * (km.sum() / dm.sum() - kw.sum() / dw.sum())
    boot = 100 * (km[PICK].sum(1) / dm[PICK].sum(1) - kw[PICK].sum(1) / dw[PICK].sum(1))
    lo, hi = np.percentile(boot, [2.5, 97.5])
    se = 100 * np.sqrt((gained + lost) - (gained - lost) ** 2 / n) / n
    return dict(n=n, a=100 * kw.sum() / dw.sum(), b=100 * km.sum() / dm.sum(), diff=diff, lo=lo, hi=hi, half=1.96 * se,
                gained=gained, lost=lost, draws=draws, treated=sum(r["treated"] for r in meds), rejoined=sum(r["rejoined"] for r in meds),
                some=sum(r["treated"] > 0 for r in meds), alive=sum(r["alive"] for r in meds), secs=np.mean([r["ticks"] for r in meds]) / 20)


def line(label, group, arm):
    r = reading(group, arm)
    verdict = "no" if r["lo"] <= 0 <= r["hi"] else ("yes, up" if r["diff"] > 0 else "yes, down")
    print(f"| {label} | {r['n']} | {r['a']:.1f}% | {r['b']:.1f}% | {r['diff']:+.1f} | {r['lo']:+.1f} to {r['hi']:+.1f} | ±{r['half']:.1f} | +{r['gained']} / -{r['lost']} | {verdict} |")
    return label, r


NAME = {"kdf": "player's KDF", "sarim": "computer's KDF"}
for arm in ("held", "marched"):
    use = [c for c in cells if arm == "held" or c[1] == "kdf"]
    print(f"### {arm}\n")
    print("| | games an arm | KDF share without | with the medic | change, points | 95% range | plain formula | seeds turned to / from KDF | more than the noise? |\n|---|---|---|---|---|---|---|---|---|")
    got = []
    for m in sorted({c[0] for c in use}):
        got.append(line(m, [c for c in use if c[0] == m], arm))
    for w in sorted({c[1] for c in use}):
        for m in sorted({c[0] for c in use}):
            if arm == "held":
                got.append(line(f"{m}, {NAME[w]}", [c for c in use if c[0] == m and c[1] == w], arm))
        got.append(line(f"ALL, {NAME[w]}", [c for c in use if c[1] == w], arm))
    got.append(line("ALL", use, arm))
    for c in use:
        got.append(line(f"{c[0]}, {NAME[c[1]]}, {c[2]}", [c], arm))
    print("\n| | men treated | games with at least one | men back in their squads | medic alive at the end | mean match, minutes |\n|---|---|---|---|---|---|")
    for label, r in got:
        print(f"| {label} | {r['treated']} ({r['treated']/r['n']:.2f} a game) | {r['some']} ({100*r['some']/r['n']:.0f}%) | {r['rejoined']} ({r['rejoined']/r['n']:.2f}) | {r['alive']} of {r['n']} ({100*r['alive']/r['n']:.0f}%) | {r['secs']/60:.1f} |")
    print()
print("draws in all games:", sum(r["winner"] == "draw" for r in runs))
