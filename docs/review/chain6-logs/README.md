# Chain 6 (GH-3295): the long runs

Two runs on `chain/6-gh3295` at `e8f1cdaea00263b844a85967e9ca7269a374e6b8`, in a clean checkout, one after the other,
1 January 2027. M3 Pro, 12 cores, macOS 27.3, Node v25.9.0, Python 3.10.14, numpy 1.26.4. CI runs on Node 22.

| Run | Command | Exit | Log |
|---|---|---|---|
| The nightly's campaign replay | `PT_POSTURE_SEEDS=30 pnpm playtest` | 0 | `chain6-playtest-30.log` |
| Balance | `pnpm balance` | 0 | `chain6-balance.log` |

## Campaign replay

- Credits: 11,115 over 48 missions, campaigns 1 and 2 alike; a replay inside campaign 1 pays 0.
- Standard: all 48 missions won on 30 of 30 seeds. Easier: the same.
- Harder: 44 of 48 missions won on 30 of 30 seeds. The other four are the accepted ones, on the recorded seeds:

| Mission | Won | Lost seeds |
|---|---|---|
| Wadi Halam I | 29 of 30 | 18 |
| Jurf Nadi III | 28 of 30 | 5, 17 |
| Jurf Nadi IV | 29 of 30 | 24 |
| Khan Rafid IV | 29 of 30 | 16 |

Seed 8 of Jurf Nadi IV on Harder, lost at `e0d07ef3e` (the GH-3294 runs), is won here.

## Balance

Every target is met at base and at max tier (30 rows, 30 pass).
