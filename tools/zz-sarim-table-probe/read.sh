#!/bin/sh
# MEASUREMENT ONLY. Read one Sarim starting table on one map with the versus probe. Run from the repository root.
#   tools/zz-sarim-table-probe/read.sh <map> <table|none> <placed|econ|camp|tunnels> <seedFrom> <seeds> [outdir]
# <table> is a file name in tables/ without .json; "none" plays the shipped table (use it for dev's own reading too).
D=tools/zz-sarim-table-probe; O=${6:-$D/results}; mkdir -p "$O"
if [ "$2" != none ]; then RL_SARIM_TABLE="$(cat $D/tables/$2.json)"; export RL_SARIM_TABLE; fi
case $3 in
  placed) A="--arr=kdf/sarim,sarim/kdf";;
  econ) A="--economy";;
  camp) A="--mode=camp --arr=kdf/sarim,sarim/kdf";;
  tunnels) A="--tunnels";;
esac
pnpm --filter @lions/tools versus:probe -- $A --maps=$1 --seed-from=$4 --seeds=$5 > "$O/$1-$2-$3-$4.txt" 2>&1
