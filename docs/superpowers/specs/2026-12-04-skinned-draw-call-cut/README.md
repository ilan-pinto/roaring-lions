# GH-2065 prototype patch (not for merge)

`prototype.patch` is the measurement harness for the C2a design note: three small edits, switched by the Vite env
variable `VITE_PROTO`, that change only what the draw loop submits, so `pnpm perf:census` can count it.

- `VITE_PROTO=merge`: `buildMeshUnitTemplate` merges a team's skinned role meshes into one `SkinnedMesh` (it keeps the first
  role's material, so the picture is wrong on purpose; only the call count is a result).
- `VITE_PROTO=inst`, `inst,sil`, `inst,rigid`, `merge,inst`: `protoInstance` draws every (geometry, material) set as one
  `InstancedMesh` in its bind pose. A draw is a draw whatever its vertex shader does, so the count is what an instanced draw
  would submit.

Apply with `git apply prototype.patch`, then
`VITE_PROTO=<value> pnpm --filter @lions/tools exec tsx src/perf/backend-curve-gate.ts --only=census --gate --gpu=swiftshader --repeat=1 --port=<n>`.
The gate reports FAIL on every prototype (the count is outside the band: that is the point); read the per-unit line.
