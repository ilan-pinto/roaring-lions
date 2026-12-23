# Sarim starting-table probe: MEASUREMENT ONLY, never merge

This branch is the joint branch (claude/gh2962-gh2990-one) plus one hook and this folder. It exists so that a
candidate Sarim starting table can be read on a versus map without changing any table. It has no PR and must not get
one.

- The hook: `packages/app/src/net/versus-force.ts` reads the environment variable `RL_SARIM_TABLE` (a JSON list of
  `[unit, dx, dy]`) and, when it is set, fields that table as Sarim's on every map the process plays. Unset, the
  branch behaves exactly as the joint branch.
- `tables/`: the thirteen tables read so far. `generic` is the shipped table. `m_<type>` has the last unit of that
  type left out, `p_<type>` has one appended, `back1` and `fwd1` move the whole force one tile.
- `read.sh`: one table, one map, one arm of the versus probe. `tab.py`: the KDF's share per cell from the outputs.
- `RESULTS.md`: what has been read and what it says. `results/`: the probe's own output for each read.

## Commands (from the repository root, after `pnpm install --frozen-lockfile --prefer-offline`)

    tools/zz-sarim-table-probe/read.sh <map> <table|none> <placed|econ|camp|tunnels> <seedFrom> <seeds> [outdir]
    python3 tools/zz-sarim-table-probe/tab.py <map> <seedFrom> <table> [<table> ...]

`none` plays the shipped table with no hook; use it on this branch for the joint head's own reading, and on a checkout
of the base (claude/gh2990-rest-causes, which has dev's sim) for dev's reading: copy this folder there, no hook needed.
The probe prints the same table for the same command, so a read can be checked against `results/`.

## Done

Seeds are the probe's `--seed-from` index, 192 games a cell.
- Block 240 (240 to 431): dev and joint, economy on tel_marum, wadi_tarfan, wadi_tarfan_l; dev and joint, camp mode
  (KDF against Sarim, and the mirror) on the two wadi_tarfan maps; six candidate tables a map on economy, camp and
  placed.
- Block 12000 (12000 to 12191), a block nothing was chosen on: dev, joint, and three finalist tables a map, on
  economy, camp and placed, for the two wadi_tarfan maps.

## Not done

Items 1 to 3 have been read since: see section 5 of `RESULTS.md`. Item 4 has not.

## `pnpm factory:verify` is red here

`tools/src/sim_epoch.test.ts` fails on the joint head itself (53e2f549f, without any commit of this folder's later
results): the pins hash to 992441368 and `SIM_EPOCH_RECORD` says epoch 11 / 255267487. The fingerprint is to be
recorded once, at the end, for all the sim branches together. The gates after it did not run here, so do not read
this branch's results commits as gated.

1. tel_marum economy on block 12000, dev and joint:
   `read.sh tel_marum none econ 12000 192`
2. A third block that nothing has been read on, for the finalists only (suggested: 13000, 384 games):
   wadi_tarfan: `none`, `m_rocket`; wadi_tarfan_l: `none`, `p_atgm`, `p_rocket`; arms `econ` and `camp`; and dev's
   own reading with `none` on the base.
3. The tunnel arm on both maps, dev, joint and the two best tables: `read.sh <map> <table> tunnels 240 192`
   (not tried with the hook; `tab.py` does not parse its output).
4. The win modes other than camp on the joint head against dev: `pnpm --filter @lions/tools versus:probe --
   --mode=all --maps=<map> --seed-from=240 --seeds=192`.
