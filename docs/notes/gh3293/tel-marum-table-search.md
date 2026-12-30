# Tel Marum: a longer search for Sarim's table (GH-3293), for RL Old Mac 3

Branch `claude/gh3293-foot-footprints`, pushed at f3958602b, no PR. Later local commits touch plans only, so they do not move these readings.
Goal: KDF's share of decided games inside 40-60% in all four cells (placed and economy, KDF west and Sarim west), 288 games a cell, on both fresh blocks.
Only the table `VERSUS_SARIM_TEL_MARUM` in `packages/app/src/net/versus-force.ts` may change. No tuning, no map, no unit data, no band.

## Set up
```bash
git fetch origin claude/gh3293-foot-footprints && git switch --detach origin/claude/gh3293-foot-footprints && pnpm install
```
Save the driver at the end of this note as `tools/src/backtest/zz-tm-search.ts` (do not commit it), then work in `tools/`.
Check it first: this must print KDF west 147/288 = 51.0% and Sarim west 173/288 = 60.1%.
```bash
FROM=97000 COUNT=288 JOBS=8 npx tsx src/backtest/zz-tm-search.ts
```

## One candidate table, on the tuning blocks (0, 2000, 3000, 4000)
MOVES adds to the shipped table: `first-last:dx:dy`, comma separated. This example puts the trucks and MANPADS one tile back.
```bash
MOVES="16-23:-1:0" FROM=2000 COUNT=192 JOBS=8 npx tsx src/backtest/zz-tm-search.ts
```
```bash
MOVES="16-23:-1:0" FROM=2000 COUNT=192 ECON=1 JOBS=8 npx tsx src/backtest/zz-tm-search.ts
```

## The chosen table, once, on the two fresh blocks (99000 and 100000)
97000 and 98000 have been read several times on this branch, so they no longer count as fresh. I have not used 99000 or 100000.
```bash
for b in 99000 100000; do for e in 0 1; do MOVES="<the chosen moves>" FROM=$b COUNT=288 ECON=$e JOBS=8 npx tsx src/backtest/zz-tm-search.ts; done; done
```
Read these once, for the decision. If the table fails there, it fails: do not tune on them.

## Known so far
- 288 placed games in each of two cells took 53 s here with 8 processes.
- Shipped table: placed 51.0 / 60.07 on 97000, 57.3 / 60.07 on 98000; economy 51.0 / 54.2 on 97000 (KDF west / Sarim west).
- Screened on seedOf(0..191), placed. The shipped table reads 50.0 / 58.9.

| Moves | KDF west | Sarim west |
|---|---|---|
| 16-23:1:0 | 50.0 | 74.5 |
| 24-25:1:0 | 50.0 | 74.5 |
| 16-25:1:0 | 45.3 | 74.5 |
| 16-23:-1:0 | 50.5 | 58.9 |
| 24-25:-1:0 | 56.8 | 58.9 |
| 9-15:-1:0 | 50.0 | 58.9 |
| 9-15:1:0 | 60.4 | 55.7 |
| 0-25:0:-1 | 65.6 | 58.9 |

- Many moves leave a cell exactly as it was. The start layout seats the units again, so different tables can start the same game. Read 24 games first
  and drop a candidate that repeats the shipped table's counts in the cell you want to move.
- Entries by index: 0-1 rifles, 2-8 first missile line, 9-15 second line, 16-23 trucks and MANPADS, 24-25 rockets.
- A candidate must also pass `tools/src/start_layout_s4.test.ts` (a table was once refused for units overlapping at tick 0) and
  `tools/src/tel_marum_heldout.test.ts`, whose HELD_OUT_FROM moves to 99000 with the new table.

## The driver
```ts
// GH-3293: read one candidate of Sarim's Tel Marum table. Env: MOVES, e.g. "16-23:1:0,24-25:-1:0" (entries from-to : dx : dy, added to the
// shipped table; empty = the shipped table), FROM and COUNT (indices into seedOf), ECON=1, JOBS (processes, default 6).
import { spawn } from 'node:child_process';
import { VERSUS_SARIM_TEL_MARUM } from '../../../packages/app/src/net/versus-force';
import { play, seedOf } from './versus-probe';
const env = process.env, moves = env.MOVES ?? '', from = Number(env.FROM ?? '0'), count = Number(env.COUNT ?? '192'), economy = env.ECON === '1';
const T = VERSUS_SARIM_TEL_MARUM as unknown as [string, number, number][];
for (const m of moves.split(',').filter(Boolean)) {
  const g = /^(\d+)-(\d+):(-?[\d.]+):(-?[\d.]+)$/.exec(m);
  if (g === null || Number(g[2]) >= T.length) throw new Error(`bad move "${m}" (the table has ${T.length} entries)`);
  for (let i = Number(g[1]); i <= Number(g[2]); i++) T[i] = [T[i][0], T[i][1] + Number(g[3]), T[i][2] + Number(g[4])];
}
if (env.PART !== undefined) {
  const [k, n] = env.PART.split('/').map(Number), out = [0, 0, 0, 0];
  ([['kdf', 'sarim'], ['sarim', 'kdf']] as const).forEach((a, c) => {
    for (let s = from + k; s < from + count; s += n) {
      const g = play('tel_marum', a as never, seedOf(s), economy ? { economy: true } : {});
      if (g.winner !== null) { out[c * 2 + 1]++; if (a[g.winner] === 'kdf') out[c * 2]++; }
    }
  });
  console.log('PART ' + JSON.stringify(out));
} else {
  const n = Number(env.JOBS ?? '6'), sum = [0, 0, 0, 0]; let left = n;
  if (from === 0) T.forEach((e, i) => console.error(i, ...e));
  for (let k = 0; k < n; k++) {
    let text = '';
    const c = spawn('npx', ['tsx', process.argv[1]], { env: { ...env, PART: `${k}/${n}` }, stdio: ['ignore', 'pipe', 'inherit'] });
    c.stdout.on('data', (d) => (text += d));
    c.on('close', (code) => {
      const line = text.split('\n').find((l) => l.startsWith('PART '));
      if (code !== 0 || line === undefined) { console.error(`part ${k} failed`); process.exit(1); }
      (JSON.parse(line.slice(5)) as number[]).forEach((v, i) => (sum[i] += v));
      if (--left === 0) console.log(`${economy ? 'economy' : 'placed'} [${moves || 'shipped'}] seedOf(${from}..${from + count - 1}) KDF share: KDF west ${sum[0]}/${sum[1]} = ${((100 * sum[0]) / sum[1]).toFixed(1)}%   Sarim west ${sum[2]}/${sum[3]} = ${((100 * sum[2]) / sum[3]).toFixed(1)}%`);
    });
  }
}
```
