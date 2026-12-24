# The Spike AT Team figure and tier kit: plan and numbers for the lead (GH-2955, part of GH-826)

**Status: APPROVED, the lead, 22 Dec 2026 (owner comment on GH-2955).** The rulings, which win over anything below
that differs:

1. **Firing:** the Spike fires from its tripod, the gunner kneeling behind the sight (the CLU). The legs fold for the
   march and spread as he kneels. Looks only: range, damage and timing do not change.
2. **Numbers:** two men, 1.80 m and 1.76 m, on the Rifle Squad's body (route P, §3.2); about 11,000 triangles a man;
   the Spike, its sight and stand at most 2,000; upgrade gear at most 7,200 a man; **the gunner carries the spare
   missiles** (the 30 Oct ruling stands); a forward fall. **0 Meshy credits, cap 0.** About 5 to 7 days.
3. **First step:** the half-day from-blend proof (§3.1). Two failures stop the work, and it comes back to the lead
   before any spending.
4. The lead sees pictures before it merges.

The manager's defaults, not rulings: the atlas is 2048 x 2048 (21.33 MiB, under the 32 MiB cap), and sensors tier 3
draws branch 1 (the thermal sight) until branched upgrades open.

**Firing on the move (`moveFire`).** A tripod cannot be used walking, and no source shows the Spike fired from the
shoulder. So `moveFire` is the march carry, not a firing pose: the canister stays on the gunner's right shoulder with
the tripod legs folded along it, no aim and no recoil key, and the walk is `move`'s. It exists only because every armed
walker ships one (`mesh_gait.test.ts`), and the renderer plays it when a unit is moving AND has fired in the last
latch window (`resolveMeshMotionClip`, `mesh-anim.ts`). The team kneels to fire (`fireKneels`), so a shot normally
shows the tripod pose; if the sim ever fires while the unit still moves, that frame shows the carry, never a
shouldered launch.

**Originally written as a plan only.** Nothing here is built yet: no Meshy call, no render, no browser, no GLB,
`.blend`, code or data change. Written 22 Dec 2026 against `origin/dev` `f7444efd1`. It
follows the shape of the Breach plan (GH-2931, parked behind this one), the `militia_cell` (20 Dec) and `sarim_rifles`
(17 Dec) plans, and the `demo_squad` (12 Nov) and `yahalom_squad` (15 Nov) approvals on GH-826.

**Why this team now.** The lead's ruling of 22 Dec on GH-2931: `at_team` goes before Breach, because it is fielded in
37 missions against Breach's 5. That changes the 30 Oct order (Demolition, Breach, Yahalom, Anti-tank) [S].

Tags: **[M]** measured here (headless reads of the shipped GLBs and the tracked `.blend` files, scratch scripts only,
nothing written to `art/` or `assets/`), **[S]** sourced (a file, a page or a ruling named), **[E]** estimate. Domain
skills opened: `rts-art-direction`, `infantry-movement`, `explosion-physics` (for the back-blast; it has no back-blast
entry).

---

## 0. The first question, and the plan's defaults

**The first question for the lead: should the Spike fire from its tripod?** Today the gunner kneels and fires the
1.2 m Spike from his shoulder, like an RPG. Every firing photo found (§1, photos 1, 2 and 4) shows the Spike MR/LR on
its tripod, with the gunner kneeling or sitting behind the command-and-launch unit (CLU). The published system weights
include a 2.8 kg tripod [S]. No source was found for firing the MR/LR from the shoulder. So the plan recommends the
tripod: its legs fold along the tube on the march, and spread in `kneelIn`, `kneel` and `fire`. The alternative keeps
today's shoulder fire. Either way the lead's 30 Nov ruling ("the soldier should kneel when shooting") holds.

**Defaults** (each can be changed):

1. **Fire:** from the tripod, the gunner kneeling behind the CLU (§6.2).
2. **Body:** the Rifle Squad's skinned Meshy body (the GH-746 pilot f1, already used by `mortar_team`), at
   **0 Meshy credits**. It is taken from the tracked `art/src/units/inf_squad.blend`, because the Meshy `model.glb` is
   on no machine we can reach (§3).
3. **Men:** `at_fire` (the gunner) 1.80 m, girth +6 %; `at_spot` (the observer and team leader) 1.76 m, girth -2 % (§4).
4. **The Spike:** rebuilt in code at its sourced size (1.20 m long, 130 mm missile) on its own bone, with the CLU, two
   grips, the carry handle and the tripod. It is coloured from the recovered Spike bake, at 0 credits (§5.1).
5. **Kit:** the v7 tier kit, fitted once on the final figure, at most 7,200 kit triangles a man. It adds the 30 Oct
   specialist rule (a spare Spike round at T2 and two at T3), and a part for each side of the sensors T3 branch (§5.2).
6. **`work`:** none. Clips: today's ten plus a forward `fall` (§6.1).
7. **Reviews:** at most 4 Opus high-effort rounds. **Metal:** one check for the figure, one for the kit (§7).
8. **Meshy:** **0 planned, hard cap 0.** Route A, a new body, is priced at 40 planned, cap 60 (§3).

---

## 1. Reference photos (links only)

All of these are on Wikimedia Commons, under the licences named on each page. Nothing is downloaded into the repo.
Each page's caption and description were read on 22 Dec 2026, and each image was viewed (as a thumbnail, in
scratch). **DVIDS could not be searched from this station:** its search answered HTTP 202 with an empty body. Single
DVIDS pages load, but no DVIDS Spike or Javelin page id could be verified, so none is listed.

| # | View wanted | Page | Caption on the page | What the image shows (viewed) | Cover |
|---|---|---|---|---|---|
| 1 | **Firing; the loader; the back-blast** | [Italian Army, 8th Bersaglieri, Capo Teulada, 18 Nov 2022](https://commons.wikimedia.org/wiki/File:Italian_Army_-_8th_Bersaglieri_Regiment_-_Spike_ATGM_launch_during_an_exercise_at_Capo_Teulada_November_2022.jpg) (CC BY 2.5) | "Spike ATGM launch during an exercise" | The gunner kneels low behind the CLU on its tripod. A flash and a dust cloud a few metres across come out of the tube's rear. A second man stands to the left with binoculars. A third kneels to the right, hands at his ears, beside a **spare canister lying on the ground**. Nobody is behind the tube. | YES |
| 2 | **Readying to fire on the tripod** | [Defensie (NL), Bergen-Hohne, 24 Nov 2016](https://commons.wikimedia.org/wiki/File:Spike_LR_2016_Dutch_army.jpg) (CC BY-SA 4.0) | "Een Gill raket wordt klaargezet om afgevuurd te worden" ("a Gill missile is being made ready to fire") | The gunner sits low behind the CLU on its tripod, with the canister above it. A second man kneels beside him and points. | YES |
| 3 | **Carrying** | [Defensie (NL), 21 Jan 2019, "Spike LR Nederlands 2"](https://commons.wikimedia.org/wiki/File:Spike_LR_Nederlands_2.jpg) (CC BY-SA 4.0) | the title only | A soldier walks with the long tube on his right shoulder, its front end raised behind his head at about 45 degrees. A rifleman with a pack walks beside him. | PARTIAL: the caption says nothing, and it is not certain the CLU is on the tube |
| 4 | **Launcher size, with a person; an Israeli soldier** | ["Spike LR 3", 2008](https://commons.wikimedia.org/wiki/File:Spike_LR_3.jpg) (CC BY-SA 3.0) | "Spike LR ATGM" | An IDF soldier kneels at a tripod-mounted Spike LR, her eye at the CLU's eyepiece. The canister reaches from beside her head well past her shoulder. | PARTIAL: an exhibition stand, not the field |
| 5 | **The system: CLU, canister and tripod** | [Defensie (NL), 21 Jan 2019, "Spike LR Nederlands"](https://commons.wikimedia.org/wiki/File:Spike_LR_Nederlands.jpg) (CC BY-SA 4.0) | "Fotoreportage mijn uitrusting ... Spikeschutter, Oirschot" | A studio shot: the canister, the CLU with its top handle, day and thermal lenses and side grip, and the tripod with a carry strap on one leg | YES (shape; no scale) |
| 6 | **The CLU's rear: eyepiece, grips, handle** | ["Spike missile launcher 3"](https://commons.wikimedia.org/wiki/File:Spike_missile_launcher_3.jpg) (CC BY-SA 3.0) | "Wyrzutnia pocisków p.panc Spike." ("Spike anti-tank launcher") | The eyepiece with its rubber cup, the carry handle over the top, two side grips, and the tripod head | YES (shape; no scale) |
| 7 | **A thermal sight at the gunner's face** (the `launcher_optic` branch) | [Defensie (NL), 21 Jan 2019, "Spike LR Nederlands 3"](https://commons.wikimedia.org/wiki/File:Spike_LR_Nederlands_3.jpg) (CC BY-SA 4.0) | "Fotoreportage mijn uitrusting ... Spikeschutter, Oirschot" | The gunner's face at the CLU, with the large thermal lens beside the day lens, and his gloved hand on the grip | YES |
| 8 | **A newer launch unit** (iCLU, Spike LR2) | [Italian Army Alpini, 2024](https://commons.wikimedia.org/wiki/File:Spike_LR_with_Alpini_of_the_Italian_Army,_iCLU_launcher.png) (CC BY 2.5) | "Spike LR with Alpini of the Italian Army, iCLU launcher" | A kneeling man at the iCLU, and a rifleman beside him | PARTIAL: a different launch unit |

**The numbers** come from Wikipedia's [Spike (missile)](https://en.wikipedia.org/wiki/Spike_(missile)) infobox, which
cites EuroSpike (an archived page). It is a secondary source, flagged as such [S]. For the MR/LR:

- length 1,200 mm and diameter 130 mm;
- weights: the missile round 14 kg, the CLU 5 kg, the tripod 2.8 kg, the battery 1 kg and the thermal sight 4 kg
  (26.8 kg for the whole system);
- "ready to launch 30 s, time to reload 15 s";
- a **soft launch**: "the motor firing after the missile has left the launcher", so it can be fired from confined
  spaces.

**Gaps, said plainly:**

- No photo shows a reload, or spare rounds carried on a man (on the back or anywhere else). Photo 1's spare canister
  lies on the ground.
- No public source gives the Spike's back-blast danger area.
- The only Israeli soldier in the set is at an exhibition (photo 4). No IDF field photo was found.
- No source was found for firing the MR/LR from the shoulder.
- No published dimensions were found for the CLU or the tripod. Every size for them in this plan is an estimate from
  the photos.

---

## 2. Today's `at_team` (measured)

`art/meshes/at_team.glb` is 2,108,624 bytes and `assets/meshes/at_team.glb` (Draco) is 1,332,488 bytes. Both were last
written by `970bc8826` (GH-1847, 30 Nov). The `art/` copy has git blob `084b5c41d3e9`.

| Fact | Today | Tag |
|---|---|---|
| Men | 2: `at_fire` (the gunner, with the Spike) and `at_spot` (the spotter, with binoculars and a slung carbine). `hull.figures` 2, crew 3 | [M], [S] `data/units/kdf/at_team.json` |
| Height (helmet top) | **1.780 m on both men**: one Meshy body, cut twice, the same girth | [M] |
| Triangles | **8,162 in the file**. Living: **3,013** (`at_fire`) and **3,099** (`at_spot`). Each man also has a **1,025-triangle corpse twin** on `death_root` | [M] |
| Meshes and skin | `boot`, `face`, `uniform`, `weapon`; 1 skin, **40 joints**. Gear bones: `at_spot_binos` (68 triangles), `at_spot_strap` (24) and `at_spot_sling` (the carbine, 380) | [M] |
| Binding | rigid: **0 of 15,744 vertices have a second influence** | [M] |
| Hands | "open claws, half size (0.086 m)" | [S] `mesh_hand_census.test.ts:42` |
| Spike | **1.199 m** long (PCA), 386 triangles (the 350-triangle Meshy Spike recovered from bytes, plus two 12-triangle grip boxes). Rigid on `at_fire_weapon`. At rest it lies on the right shoulder at y 1.443 to 1.865 m: the rear 0.19 m behind his centre, the muzzle 1.01 m ahead, the bore 6.6 degrees nose-down. The length matches the sourced 1,200 mm | [M], [S] |
| Spotter's carbine | **0.853 m**, slung on `at_spot_sling` | [M] |
| Atlas | **one JPEG, 3072 x 1024**, 404,495 bytes, **16.00 MiB** on the GPU with mips. It is in thirds: the figure, the Spike, the carbine. That is the infantry width limit (3072 px), under the 32 MiB ceiling | [M], [S] `mesh_spike_atlas.test.ts` |
| Clips (10) | `down 0.042 s`, `fire 1.333`, `idle 1.333`, `move 0.667`, `moveFire 0.667`, `wreck 0.042`, `kneel 1.333`, `kneelIn 0.2`, `kneelOut 0.2`, `pinned 1.333`. **No `fall`** | [M] |
| Gait | `rl_gait` stride 1.541 m, cycle 0.667 s; the speed is 0.7 tiles/s | [M], [S] unit JSON |
| On the ground | the living men are 0.8 to 3.0 mm above the ground in every clip. The Spike's lowest point is 1,032 mm up in `fire` and `kneel`. The spotter's carbine comes down to **10.3 mm** in `fire`/`kneel` and 100.7 mm in `pinned` | [M] |
| Death | `down` and `wreck` hide the living man and show the corpse twin, 0.1 mm above the ground. **Neither the Spike nor the carbine is drawn in death** | [M] |
| Firing | `fire` is the finished kneel, both men down (the lead, 30 Nov). The spotter raises his glasses in `fire`, `moveFire` and `kneel` (`teams.ts`). The renderer throws `rpg_backblast` at magnitude 0.4, a quarter tile behind the unit's CENTRE, not the tube's rear (`ThreeRenderer.ts` about 7717 and 11316) | [M] code |
| Kit | **none**: `INFANTRY_KIT_TEAMS` is `inf_squad`, `demo_squad`, `yahalom_squad` (`kit-contract.ts:77`). The unit sells 3 tracks of 3 tiers, and sensors T3 is **branched** (`launcher_optic` or `forward_spotter`). So today a bought tier changes nothing on the figure | [M], [S] |
| Source | `art/src/units/at_team.blend` is tracked. The importer is `tools/units/import_meshy_kdf_team.py`. The body's Meshy remesh `01a0f2fd` **is on this Mac** (main checkout, gitignored, 10,973,180 B). The Spike's remesh `01a10c61` is gone: GH-1847 recovers it from the bytes at revision `65526e65d` | [M], [S] |
| Where fielded | **38 placements in 37 shipped missions** (two in `beit_sahwan_breach`). Also framed by the gated `kitted`, `vehicle`, `graded` and `fogged` baselines (all blessed for the Spike in GH-1847) and by the report-only `combat` scenario | [M] grep, [S] commit `970bc8826` |

**Rows that name the file** (re-read in the build, none silenced) [M, grep]:

- `mesh_gait.test.ts`: the facing list (217), `ACTIVE_BOOT_VERTICES` 514 for `move` and `moveFire` (858, 908), the
  rig lists (1205, 1517), the `down` census (1601), the weapon axis with `AIM_SPIKE_DEG` -6.59 (1874), the
  `SPIKE_CARRY_DEG` 1.41 idle elevation (2093), the facing and grounded sets (2192, 2616), `GROUNDED_DRAWN` (3006), and
  `GEAR_BONES` (3599).
- The hand tests: `mesh_hand_census.test.ts:42` and `mesh_hand_holds.test.ts:121`.
- Tests on this team's figure: `mesh_fragments.test.ts:129` (at_team's claw as a constructed input),
  `mesh_armed.test.ts:127` (a constructed input), `mesh_hinge.test.ts`, `mesh_at_team_shoulders.test.ts`,
  `mesh_spotter.test.ts` and `mesh_spike_atlas.test.ts`.
- Tests on the launcher: `launcher_clearance.test.ts:44`, `launcher_arms.test.ts:41` and `mesh_hold.test.ts`.
- Mesh ownership: `mesh_ownership.test.ts:241` and `rig.py` `TEAM_MESH_OWNER` (`:236`).
- Tools: `binoculars-graft.ts` (pins the pre-graft revision), `validate_mesh_assets.py:329` (the textured-infantry
  set), and `teams.ts:175` (the `spotter`, `fireKneels` and `pinnedFold` rows).

`at_team` is **not** in `ELBOW_FIGURES`: GH-1847 rebuilt it with the corrected `rig.py`.

### 2.1 The three figures a reviewer re-reads from the shipped bytes

The acceptance asks a reviewer to re-read at least three measured figures, and a figure that does not reproduce
blocks the plan. Three are read by one command, a fourth (the clip list) with them:

| Figure | Expected |
|---|---|
| Triangles in the file | **8162** |
| Vertices with a second skin influence (weight > 0.01) | **0 of 15744** |
| Atlas | **3072 x 1024** |
| Clips | **10**: `down fire idle kneel kneelIn kneelOut move moveFire pinned wreck` |

Run from the repo root (it needs numpy):

```bash
python3 -I - art/meshes/at_team.glb <<'EOF'
import json, struct, sys
import numpy as np
b = open(sys.argv[1], 'rb').read()
jl = struct.unpack_from('<I', b, 12)[0]; j = json.loads(b[20:20 + jl]); off = 20 + jl + 8
CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}
def acc(i):
    a = j['accessors'][i]; v = j['bufferViews'][a['bufferView']]; dt = np.dtype(CT[a['componentType']]); n = NC[a['type']]
    start = off + v.get('byteOffset', 0) + a.get('byteOffset', 0); stride = v.get('byteStride', dt.itemsize * n)
    rows = np.frombuffer(b, np.uint8, count=stride * (a['count'] - 1) + dt.itemsize * n, offset=start)
    out = np.lib.stride_tricks.as_strided(rows, (a['count'], dt.itemsize * n), (stride, 1)).copy().view(dt).reshape(a['count'], n)
    return out.astype(np.float64) / (255.0 if a['componentType'] == 5121 and a.get('normalized') else 65535.0 if a['componentType'] == 5123 and a.get('normalized') else 1.0)
tris = sum(j['accessors'][p['indices']]['count'] // 3 for m in j['meshes'] for p in m['primitives'])
verts = second = 0
for m in j['meshes']:
    for p in m['primitives']:
        w = acc(p['attributes']['WEIGHTS_0']); verts += len(w); second += int(((w > 0.01).sum(1) > 1).sum())
im = j['bufferViews'][j['images'][0]['bufferView']]; jp = b[off + im.get('byteOffset', 0): off + im.get('byteOffset', 0) + im['byteLength']]
k = 2
while not (jp[k] == 0xFF and 0xC0 <= jp[k + 1] <= 0xC2): k += 2 + struct.unpack_from('>H', jp, k + 2)[0] if jp[k] == 0xFF else 1
h, wd = struct.unpack_from('>HH', jp, k + 5)
print('triangles', tris, '| vertices with a 2nd influence', second, 'of', verts, '| atlas', wd, 'x', h, '| clips', len(j['animations']), sorted(a['name'] for a in j['animations']))
EOF
```

Output on `f7444efd1`: `triangles 8162 | vertices with a 2nd influence 0 of 15744 | atlas 3072 x 1024 | clips 10 [...]`.

**The command can fail.** On `art/meshes/demo_squad.glb` the same command reads `36013`, `25693 of 79507`,
`2048 x 2048` and 12 clips, so it does not read zero for every input.

---

## 3. The body route, and its Meshy cost

### 3.1 What is established at 0 credits (measured 22 Dec)

| Source | On this Mac? | What it holds | Tag |
|---|---|---|---|
| The pilot body's Meshy `model.glb` (`01a197a3`, the Rifle Squad f1) | **No.** `art/meshy/inf-squad-f1-*/` holds only `task.json` and thumbnails; the file is not in `roaring-lions-art-backup` (which holds only the militia body) or anywhere else on the disk | | [M] find |
| The demo body's Meshy `model.glb` (`01a1d151`) | **No**, as the manager said: only `task.json` and a thumbnail, in the main checkout and 10 scratch worktrees | | [M] find |
| `art/src/units/inf_squad.blend` (tracked) | yes | **f1 unscaled, at 1.78 m**, smooth-skinned (2,288 of 4,434 `uniform` vertices carry two or more weights), next to f0 (1.84 m) and f2 (1.72 m). **0 vertices weighted to two men**, so each man can be cut out by his vertex groups. `rl_hands` is in the scene | [M] Blender, headless |
| `art/src/units/mortar_team.blend` (tracked) | yes | the same body three times; `mtr_no3` is at scale 1.0 but with his shoulders widened 7 % | [M] |
| `art/src/units/demo_squad.blend`, `yahalom_squad.blend` (tracked) | yes | the demo body **only scaled** (1.84 / 1.74 m; 1.76 / 1.86 m), with no unscaled man. 0 cross-man vertices | [M] |
| `at_team`'s own rigid body source (`01a0f2fd/model.glb`) | **yes** | the 2,051-triangle remesh that today's figure was cut from | [M] |

**What is NOT established.** The skinned importer (`import_meshy_skinned_team.py`, `build_team`) starts from the
Meshy `model.glb`. For each man it warps the source, runs Blender's bone-heat weights, fixes the weights, shrinks the
fists and cuts the seams. A man saved in a `.blend` has been through all of that already. Every 0-credit precedent
on a saved `.blend` (`inf_squad_forward_fall.py`, `yahalom_forward_fall.py`, `demo_squad_reel.py`) re-exports the
SAME team with new clips or gear. **No new team has yet been built from a man taken out of a `.blend`.** GH-1847
recovered a rigid Spike from GLB bytes, which is not the same problem. So step 1 of the build is a proof at 0
credits, about half a day [E]:

> Write the "from-blend" source path: cut f1 out of `inf_squad.blend` by his vertex groups, and apply f0's
> scaling (1.84/1.78, 0.98; **no head-width step**, because `inf_squad` was built without one: it has no
> `head_keeps_width`, so f0's head scaled with the rest. An earlier draft of this step said "the head keeping its width",
> which was wrong about f0). Then compare the result with the `.blend`'s own f0: at
> least 99 % of the vertices within 2 mm of f0's surface, and every joint within 2 mm [E thresholds]. Only after
> that, build `at_team` from it.

If the proof fails twice, that is the **two-failure stop**. The work goes back to the lead with a sheet, and no
Meshy spend follows without a new ruling.

**Result, 22 Dec (step 1 run; 0 credits; nothing written to `art/`, `assets/` or `data/`): stopped, and sent back to the lead, who ruled (below).**

- Attempt 1, f1 → f0 in `inf_squad.blend`: **FAIL**, 98.288 % within 2 mm. It counted 1,062 f1 vertices that sit on no
  face.
- Attempt 2, the same pair, counting drawn vertices only: 99.349 % of 9,221 (p50 0, p99 0.791, max 13.183 mm), all 18
  joints 0.000 mm. The measure was changed AFTER attempt 1's result, so it was not accepted as the pass on its own.
- Confirmation, pre-registered before any comparison (pair, recipe and bar fixed in writing, script hash fixed, one
  run): `mortar_team.blend` `mtr_no3` → `mtr_crew0`, shoulder widen inverted, head-width step applied. **FAIL:** 98.887 %
  of 9,167 drawn vertices within 2 mm (p99 2.199, max 24.670 mm). The joints pass (worst 0.050 mm), as do face and
  boots (100 %); the uniform reads 98.683 %, the weapon 97.104 % and the hands 98.841 %.
- So the skeleton, head and boots reproduce from a saved `.blend`; the hands, weapon and torso area do not meet the
  bar. The script is `tools/units/from_blend_proof.py`. Pictures (f0 or the target in grey, the rebuild in green,
  misses in red) went to the lead through the manager.

**The lead's ruling, 22 Dec (owner comment on GH-2955, 14:17Z):** build `at_team` from the saved Blender men,
accepting the measured 98.887 % rebuild (joints within 0.05 mm). The hands and the weapon are refitted in the build.
0 Meshy credits. Pictures go to the lead before the merge. The earlier approved numbers stand (tripod fire, 1.80 /
1.76 m, the spare missiles on the gunner).

**So the misses get their own check in the build, not a waiver.** The proof's misses were the hands, the weapon and
the chest rig around them. The build must therefore prove, on the shipped bytes, with a falsified gate:
- each firing fist sits **0.0 mm** off its object station (the CLU grips, the tripod, the carry handle) in every clip
  (§7, the per-man hold station);
- no part of the Spike, the CLU or the tripod lies inside either man's hand or forearm, and no part of either man's
  carbine lies inside his own torso: zero interpenetrating vertices, measured as in the G4 weapon-inside check;
- the chest-rig and forearm surface near the refitted hands has no torn seam: every hand-to-forearm seam vertex is
  welded within 0.1 mm.

These checks stand in for the 1.1 % the rebuild missed; the 99 % surface bar is not re-run on the final figure.

### 3.2 The routes

| Route | Credits | For | Against |
|---|---|---|---|
| **P (recommended): the pilot body, from `inf_squad.blend` f1** | **0** | The man exists unscaled, so one scaling step makes each man. This body already holds a tube in station tables: `mortar_team` places the fists by `object frame . F^-1 . handRest` and refuses wrist stretch over 30 mm. Its fused carbine is cut free and hangs in front (`mesh-units.md`, Mortar Team section). The v7 kit was first fitted to this body, and that fit is the accepted reference (12 Nov). The pilot body would then carry three teams (`inf_squad`, `mortar_team`, `at_team`) and the demo body three (with Breach) | A gunner would read as a Rifle Squad man carrying a Spike. The Spike and the tripod are the tell against `inf_squad` and `mortar_team`; the IoU gate (limit 0.88) checks it. The from-blend path is unproven (§3.1) |
| D: the demo body, from `demo_squad.blend` | 0 | the demo body's fists and fall are proven | No unscaled man exists, so `_figure_shell`'s warp has to be undone first, including the blended head-width step: a harder proof than P's. Breach is planned on this body |
| R: keep today's rigid body (its `model.glb` is on this Mac) | 0 | the source exists; it re-imports through `import_meshy_kdf_team.py` | Open claws at half size. The v7 kit was never fitted to a rigid cut body (PR 906 was parked: belt 6 to 16 cm off the body, the groin a flat plank). The lead called Yahalom's rigid figures "terrible, disproportionate" (15 Nov) |
| A: a new Meshy body | **40 planned, cap 60**: preview 20, refine 15, remesh 5; two previews at most | a figure of its own | The posed-body prompts failed the pose gate on Yahalom (twice), `sarim_rifles` (twice) and `militia_cell` (the import failed). A body posed with its fists on a CLU's grips is a harder prompt than a carbine at the low ready [E] |

**This week's Meshy spend** comes from `art/meshy/ledger.jsonl` on `dev` (the repo's ledger). Since Sunday 20 Dec it
shows **61 credits**: the second `sarim_rifles` preview (20) and the militia body (i2i 6, image-to-3D 30, remesh 5).
That is 81 since 14 Dec. No row is dated 22 Dec in the ledger of any worktree on this Mac [M]. So against the standing
500 a week, **at most 439 remain**. Other stations' spend is not visible here, so 439 is an upper bound.

- Route P: **0 planned, hard cap 0.**
- Route A, if chosen: 40 planned, **hard cap 60**, which fits. Every call is announced in the ledger with its credits
  first, the prompt text and the dry run are shown to the lead first, and every download is backed up the same day
  (to `roaring-lions-art-backup`, where the militia body's models are kept).

**No Meshy part is planned** for the Spike, the CLU or the tripod: they are built in code from the photos (§5.1), as
`mortar_team`'s tube, baseplate and socket were rebuilt in code (20 Nov).

---

## 4. The men

| Man | Role | Today | Proposed | Why |
|---|---|---|---|---|
| `at_fire` | gunner; carries the Spike, kneels at the CLU | 1.78 m, 0 % | **1.80 m, +6 %** | He carries the 26.8 kg system [S]. Not one of the pilot's existing builds (1.84/-2, 1.78/0, 1.72/+8, 1.75/+8, 1.83/-2) |
| `at_spot` | observer and team leader; binoculars, carbine | 1.78 m, 0 % | **1.76 m, -2 %** | 8 girth points and 4 cm apart. Reads as a second man, not a clone |

The statures are proposals, with no source. The head does not widen with girth (13 Nov ruling). The pilot's gloves and
retints stay as shipped on `inf_squad`. Textured infantry carry no team colour in the world: the team reads on the
ring and the icon. Value against the ground: the pilot bake, already accepted on `inf_squad`. Nothing here changes it.

**Load.** `infantry-movement` gives 2 to 11 degrees of extra forward trunk lean under load [S]. The gunner gets **+4
degrees** in `move`, authored in code and never hand-posed [E], and the gait pass re-measures his stride. The speed
(0.7 tiles/s) is data and does not change.

---

## 5. The Spike, the tripod and the tier kit

### 5.1 Base gear (always on)

| Item | Today | Proposed | Tag |
|---|---|---|---|
| Canister | Meshy, 350 triangles, recovered from bytes; 1.199 m | **rebuilt in code on its measured axis**: 1.20 m long, a 130 mm missile inside a canister about 150 mm across, end caps and a band, about 600 triangles. Coloured by barycentric UV from the recovered Spike's faces, as the mortar tube was | [S] length and missile diameter; [E] canister |
| CLU | a box beside the eye, 2 x 12-triangle grip boxes | the body, the day lens, the eyepiece and its cup, the top carry handle, two side grips; about 0.30 x 0.25 x 0.20 m (from photos 5, 6 and 9), about 700 triangles | [S] 5 kg and the shape; [E] size |
| Tripod | none | three legs about 0.75 m with feet, a head with a pan joint, about 300 triangles. **Each leg on its own bone** under the weapon bone: folded along the canister on the march, spread on the ground in `kneelIn`, `kneel` and `fire` | [S] 2.8 kg and the shape; [E] size |
| Spotter's binoculars | 68 + 24 triangles on their own bones (GH-1706) | kept at their real size, re-seated on the new chest | [S] GH-1706 |
| Carbines | the spotter's, slung | **both men**: the pilot body's carbine (0.818 m on f1 [M]; scaled by girth, about 0.80 to 0.87 m, inside the 0.72 to 0.98 m band) is cut free and **hangs in front**, as on `mortar_team`. It must stay: removing it opens a 0.35 x 0.43 m hole in the chest shell | [M], [S] `mesh-units.md` |

**As built (22 Dec, build round 2), every size below an ESTIMATE [E] unless marked:**

- **CLU: 0.30 m long, 0.20 m across, 0.22 m tall**, not the row's 0.30 x 0.25 x 0.20. No published dimension exists (the
  gaps in section 1); the numbers come from the proportions in photos 4 and 6 and from two fits on this body: it is 5 cm
  narrower so that the kneeling gunner's helmet (0.11 m to the side of his eye) clears the canister's end cap with the
  eyepiece 0.215 m from the bore, and 2 cm taller so that the lens and the eyepiece stand one above the other. Source:
  `tools/units/at_team_gear.py`, `CLU_SIZE`.
- **Side grips** hang at the CLU's lower edge, 0.12 m under the eyepiece's axis and 0.26 m ahead of the eye point (photo 4:
  her hands low on the grips, under the sight line, elbows under her shoulders; photos 6 and 7).
- **Tripod: three fixed 0.75 m legs** (this row), one piece each. Round 1 drew a lower tube out of each leg to reach the
  ground under an upright kneel; that was unsourced and is removed. The gunner sits back on his rear heel instead (photos
  1 and 2: the gunner low behind the sight) and the legs are spread until their feet are on the ground: 19.6 to 19.7
  degrees each as built, the gunner's eye 1.01 m up (photos 2 and 4 show a wider spread, about 35 degrees).
- **Pan head column: 0.17 m** from the CLU's lower face to the hub [E]: photo 4 shows the eyepiece about 0.3 m over the
  tripod's head. With it the hub is 0.30 m under the eye point.
- **Carry (section 6.2):** photo 3 shows the bare canister on the shoulder, held by its lower end, with no CLU or tripod
  on it. This plan carries the whole system assembled, and the CLU (left of the bore and under it, where his face is when
  he sights) then has to stay ahead of his chest: the canister cannot slide back past about 1.07 m of its 1.20 m ahead
  of his shoulder joint. Carrying the canister alone would need the lead's ruling.

The whole Spike system is at most **2,000 triangles** [E], on the `weapon` role. Its colours come from the recovered
Spike bake (the middle third of today's atlas, mean sRGB 58.3, 50.2, 27.1) [S].

### 5.2 The tier kit, fitted once on the final figure

`tools/units/inf_kit_parts.py` gets an `at_team` row with the pilot flags (`inf_squad`'s row): `v7`, `baked_mount`,
`helmet_front_trim` 60, `torso_ring_cap`, drop `nvg_mount`, `deltoid`, `sleeve` and `eud`. It also gets
`own_parts` for the team's items, and the team joins `INFANTRY_KIT_TEAMS`. The order: figure, motion and gait frozen,
then `export_infantry_kit.py` from the SHIPPED GLB, then `pnpm kit:meshes -- --teams`, then encode.

**Leader:** `at_spot`. Colours come from the new atlas's own texels, within dE 6. Corpses keep the base gear. The
lead's 26 Oct rule puts firepower kit on `weapons[0]` only, which here is the Spike. So the carbines get no optics,
light, laser or suppressor.

| Track / tier | `at_fire` (gunner) | `at_spot` (leader) | Tag |
|---|---|---|---|
| armour 1 | plate carrier, helmet cover | the same | [S] v7 |
| armour 2 | throat, **wrapped** groin | the same | [S] v7 |
| armour 3 | yoke | the same | [S] v7 |
| sensors 1 | headset, IR strobe | the same | [S] v7 |
| sensors 2 | monocular and counterweight; radio pouch | monocular and counterweight; radio panel and short whip | [S] v7 |
| sensors 3, **branch 1 `launcher_optic`** | binocular NVG; **the CLU's thermal sight** (the big lens of photos 5 and 7, about 250 triangles, on the weapon bone) | binocular NVG; radio pack and long whip | [S] thermal sight 4 kg; [E] size |
| sensors 3, **branch 2 `forward_spotter`** | binocular NVG | binocular NVG; radio pack and long whip; **a laser-rangefinding thermal binocular in his day glasses' slot** (about 250 triangles) | [E] item and size |
| firepower 1 | battle belt, magazine pouches | the same | [S] v7 |
| firepower 2 | **one spare Spike round** in its canister, on his back (about 160 triangles) | none | [S] the lead, 30 Oct |
| firepower 3 | **two spare rounds**; grenade pouches | grenade pouches | [S] the lead, 30 Oct |

**The branch.** The renderer's kit choice (`infantry-kit.ts`, `keptPartIds`) reads tiers and slots, not branches, and
`BRANCHES_OPEN` is `false`. While it is false, a branched tier plays as its envelope, and the legacy owner takes
branch 1 (`packages/data/src/branches-open.ts`, `economy/src/wallet.ts:20`) [S]. `inf_squad`'s branched firepower T3
draws one set today. So the kit file carries both branches' parts tagged with their branch, and the exporter **emits
branch 1 only**, until a separate render slice (R2) teaches `keptPartIds` the pick. That slice is not part of this
art build.

**Budgets.** At most **7,200 kit triangles a man** and 23,200 a file (`INFANTRY_KIT_FIGURE_TRIS` and
`INFANTRY_KIT_FILE_TRIS`) [S]. At_team's additions (spare rounds about 320, thermal sight about 250, binocular about
250) are fewer than the rifle optics it does not take (red dot, LPVO, laser, light, suppressor, foregrip: about
1,100) [E].

**Clearances, each read by a check that is watched red first:**

- the Spike against the yoke and carrier straps on the gunner's right shoulder: at least 10 mm in every living clip
  [E];
- the Spike's rear against the spare rounds on his back, in the carry: at least 10 mm [E]. If they cannot clear, the
  spare rounds move to his left hip, and that goes back to the lead;
- PR 906's three faults, read by `tools/inf_kit_standoff.py`: belt median at most 35 mm, groin median at most 105 mm,
  optics base at most 5 mm.

Readability floors at zoom 1 are printed, never grown (28 Oct).

---

## 6. Death clips; carry, kneel and fire

### 6.1 The death clip: forward fall, back gear, the dropped weapon

- **Today nothing can bury, because nothing is drawn:** `down` and `wreck` hide the man, the Spike and the carbine,
  and show the corpse twin [M].
- **The new figure falls on its own body.** It carries back gear: the carrier's back plate (armour 1), the spotter's
  radio panel, pack and whips (sensors 2 and 3), and the gunner's spare rounds (firepower 2 and 3). So it **dies
  forward only**, as GH-2800 (Yahalom) and GH-2883 (the Rifle Squad, on this same body) do. `fall` and `wreck` come
  from the forward fall; there is no `fallAlt`/`wreckAlt`. **Build after GH-2883 merges**, and take its retarget for
  this body.
- **GH-1572 / GH-2658 (back gear):** a forward fall buries no back gear. The carrier's front plate is expected 8 to 9 mm
  under mid-fall (the `demo_squad` rows) [S]. Each line is recorded as `BACK_GEAR_UNDER` debt, or cleared.
- **GH-2680 (the weapon under the ground) and GH-2961 (the rest pass):** the Spike is 1.2 m long and rigid on the
  weapon bone, so in a fall it can stand in the ground. The build **measures** where it lies (angle, top and bottom),
  records each line as `WEAPON_UNDER` debt, and shows an in-game corpse crop before the lead judges it. It does NOT
  invent a rest pose: GH-2961 (the lead, 22 Dec) settles how dropped weapons lie ("along the body like a dropped
  weapon"), in one pass for every team, after the ragdoll fix. `at_team` joins that pass with the Spike and both
  carbines. Do not assume the weapon hides under the body: on the Rifle Squad the rifle ended standing muzzle-down,
  about 400 mm proud (GH-2883) [S].
- **As built (22 Dec, build round 2), the launcher's debt by name.** The launcher rides gear bones of its own, so its lines
  are in `BONE_GEAR_UNDER['at_team.glb']` (`tools/src/mesh_gait.test.ts`), not in `WEAPON_UNDER` (which holds the two
  carbines'). In `fall` and in `wreck`, millimetres under the ground, lowest vertex: `at_fire_spike` 773.9 (fall and wreck), `at_fire_leg_a` 837.4, `at_fire_leg_b` 778.8, `at_fire_leg_c` 814.0,
  `at_fire_grip_l` 110.9, `at_fire_grip_r` 271.6 (fall) and 240.6 (wreck); each key is `at_fire_root joint:<bone>`. It is
  not posed: the props ride the falling body where he carried them, and the canister ends muzzle-down beside him. The
  rows that hold it are `at_team.glb fall: gear on its own bone at or above the ground, or at its recorded depth` and
  the same for `wreck`: each line is a two-sided pin, so a row fails with "out of the ground now; delete its line" the
  day GH-2961's rest pass lays the launcher down, and fails the other way if it sinks deeper.
- **Open, not this leg's (GH-3007).** Blender 5.3.0 embeds an APP2 ICC profile in the JPEG it exports, and `at_team.glb`'s
  base colour carries one (scanned on the round-2 bytes). It is left for `encode:meshes`' fix; nothing strips it by hand.
- **Ragdolls:** `ragdoll-rig.ts` builds its shapes from rigid, one-part-per-bone figures. Whether a skinned team is
  ragdolled is not established here.

### 6.2 Carry, kneel and fire, against the realism bar

The lead's bar (`infantry-movement`): right-shoulder grip with recoil, halt and kneel to fire, every figure armed,
varied bodies. "RPG on the shoulder with backblast" is the RPG's rule, not the Spike's.

**The tripod in the carry (as built, round 8).** It is carried in one piece: each leg's root stays on its socket on
the hub in every clip, and in `idle`, `move`, `moveFire` and `pinned` the three legs are closed together (3.7 degrees
between any two, feet 52 mm apart across) and swung on their hinges to point forward under the canister, 2.4
degrees off the bore, at the hub's depth. **[E]** The forward stop is an estimate: no source gives the Spike
head's leg stops. The fallback, legs hanging straight down from the CLU, was not needed (no sample of a leg in
either man at 0 degrees of pitch).

| Phase | Real | Today | Proposed | Verdict |
|---|---|---|---|---|
| Carry | the canister on the shoulder, front raised (photo 3); the whole system weighs 26.8 kg [S] | Spike level on the right shoulder (`SPIKE_CARRY_DEG` 1.41), upright walk | the same shouldered carry with the tripod legs folded along the canister; **+4 degrees of load lean**; the carbine hangs in front | more real; the carry angle stays (lead-accepted 6 Oct) |
| Kneel (0.2 s, the sim's `KNEEL_DROP_TICKS`) | readying takes up to 30 s [S] | he kneels with the tube still on his shoulder | in 0.2 s he kneels and the tripod's legs spread to the ground ahead of him; the tripod head stays at his kneeling eye height | compressed to the sim's window, as every kneel is; the clip must finish inside it (pitfall in `infantry-movement`) |
| Fire | from the tripod, the gunner kneeling or sitting behind the CLU, eye at the eyepiece, both hands on the side grips (photos 1, 2, 4, 6) | fired from the shoulder, kneeling | **from the tripod**: fists on the CLU grips (object stations), eye within 30 mm of the eyepiece [E], a small recoil key | **more real; ruled 22 Dec** |
| Fire on the move (`moveFire`) | not done: a tripod cannot be used walking, and no source shows the Spike fired from the shoulder | `moveFire` 0.667 s | the march carry: canister on the right shoulder, tripod folded, no aim, no recoil (see the status block) | real; the clip exists only because every armed walker ships one |
| Observer | standing or kneeling to the side with binoculars (photo 1) | the spotter kneels beside him, glasses raised | the same; his kneel slot **outside a 30-degree cone behind the tube's rear** [E] | more real (in photo 1, nobody stands behind the tube) |
| Loader / reload | a third man and a spare canister on the ground (photo 1); "reload 15 s" [S] | none | none: a reload clip needs a sim event, and crew 3 is drawn as 2 figures | GAP, kept |
| Back-blast | a soft launch [S], but photo 1 still shows a rear flash and dust a few metres across; no danger-area number found | `rpg_backblast` at 0.4, a quarter tile behind the unit's centre | magnitude unchanged. **Follow-up (R2, render):** move its origin to the tube's rear through `extras.rl_fire.backblast`, as `atgm_cell`'s Kornet does, so it leaves the canister and not the middle of the team | the size is unsourced; the origin is a real fix |

Readability: the tripod is a new tell against `rpg_team` and `inf_squad`, and the back-blast is over in about 650 ms
(the emitter's smoke life), so it does not hide the fight after its peak.

---

## 7. Reviews, Metal checks, the hold, fixture, exemptions and effort

**Reviews.** At most **4** Opus high-effort rounds: the figure and the Spike hold; the clips, the tripod and the
death; the kit fit; the kit in the game. Every approval render has the garage close-up at four turntable angles
(15 Nov). `tech-artist` reviews realism, readability and cost; the builder does not judge its own work.

**The stretch gate** (`at_team_refit.test.ts` (d), build round 2) counts skin triangles with an edge over 0.10 m and
over 3 times its rest length whose centre is outside the man's own head, neck and torso, for both men in all 11
clips. Its bound on the arms and trunk is 0. Two things about it must not be assumed:

- **Its blind spot.** The 0.10 m floor means a vertex bound to the wrong bone near its joint (a shoulder vertex left on
  the spine) never moves far enough to be read. The gate finds sheets and wedges; it does not check the binding.
- **Round 3, as built (23 Dec).** The men stand at 11,215 and 11,201 triangles. Four changes to the body's cut, all in
  `tools/units/import_meshy_skinned_team.py`: (1) the four loose islands of the saved man's uniform (9, 14, 17 and 22
  faces; f1 has them in `inf_squad.glb` too) are dropped; (2) the 82 cloth-coloured faces Meshy fused to the carbine,
  and the 3 scraps the cut leaves, come off it: they were the ribbons at both men's chests and the gunner's hip,
  unseen on a rifleman because his carbine lies on his chest; (3) the cut faces over each shoulder stay as the
  trunk's own copy, which closes the mouth that showed through on top of the observer's right shoulder (a hole, not
  a texture gap); (4) the trunk's lid under the arm is 40 mm deep. Leaving the shoulder's top uncut was tried and
  failed the stretch gate (7 faces a side, to 0.22 m). In the motion pass each fist hold picks its elbow stand-off
  (0, 30 or 60 mm) and the observer's held carbine its swing by the gate's own arm count; the observer's fists hold
  the glasses 20 mm ahead of their middle. Gate (f) is new: no vertex of the gunner's carbine inside his launcher,
  nor the reverse, in any held clip (round 2's `pinned` had 666). Gate (e): the export carries four role meshes and
  no other mesh node.
- **Round 4, as built (23 Dec).** Gate (f) reads every clip, the deaths included: `fall` had 98 of the carbine's
  vertices in the launcher and `down` 123. The gunner's carbine is shifted (50, 100, 0) mm in his spine's frame in
  `fall`, `down` and `wreck`, one shift for the three. In `pinned` the wider carbine search holds the barrel within
  55 degrees of straight down. A cap face of the shoulder cut keeps its neighbour's texel only within 10 L* of its
  cap's median (a black strap texel drew a patch on the observer's left shoulder). The needles of both men's fists
  and the observer's glove cuffs (12 faces reaching 75 mm back from the hand's centre) are dropped: the cuffs were
  the spikes at the far end of his glasses. The gunner keeps his cuffs: the same cut takes a vertex of his right
  wrist's seam, which gate (c) counts.
- **Round 5, as built (23 Dec).** Gate (b) reads each carbine against its own man's torso in every clip, 13
  samples a clip: on round 4's bytes `down` had 51 samples of the observer's carbine in his own torso, and the
  gunner's passed through his chest mid-way through `kneelIn` and `kneelOut` (7 each). Each man's carbine now
  takes one shift for the three death clips (gunner (50, 100, 0) mm, observer (50, 50, -50) mm, in the spine's
  frame), and the gunner's stands 10 mm off along his forward mid-transition. The last needle at the glasses was on
  the fingers' side of the observer's near fist: its faces reaching past 90 mm from the hand's centre are dropped
  (8), with the wrist untouched.
- **Round 5, the launcher's colour (23 Dec).** Through round 4 the launcher drew black: the gear's uv left the
  join as a second uv set (`TEXCOORD_1`) and its `TEXCOORD_0` was one corner of the atlas, texel sRGB (8, 5, 0). The
  gear's uv layer now takes the carbine's layer name, the importer refuses two layers after the join, and
  `mesh_spike_atlas.test.ts` reads what the launcher's faces draw. The tripod's tubes take the Spike bake's light
  olive panels (collars and feet stay dark). Drawn, linear luminance by area: whole launcher 0.087 (L* 35.4), tube
  and CLU 0.091, tripod 0.084, against the old Meshy launcher's 0.074 (L* 32.8) and the band for olive drab paint,
  0.11 +- 0.03 (`rts-art-direction`, `references/materials-and-lighting.md` section 2). The glasses' texel block
  reads 0.008 (L* 6.8) now that it is drawn: not changed here.
- **Round 6, `down` and the swatches (23 Dec).** `down` is the Rifle Squad's kneel with the hands to the head. The
  launcher no longer rides the gunner's spine there: it stands on its tripod as the kneel has it, 550 mm forward of
  the kneel's place, the least that keeps it out of both men and off the gunner's carbine. Each carbine takes its
  shift per clip, not one for the three death clips: in `down` the gunner's is 7 mm from the Rifle Squad's
  placement and the observer's 14 mm (the least that leaves none of it in his own head or torso). The glasses, the
  strap and the CLU grips are texel blocks lifted to linear luminance 0.03 (they read 0.006 to 0.009; the floor is
  0.02, charcoal, `rts-art-direction`), and `mesh_spike_atlas.test.ts` holds the floor.
- **Rounds 7 and 8, the tripod in the carry (23 Dec).** Hinged on the hub the legs stood 27.8 degrees off the tube
  in the carry clips. Round 7 (80753ab4e) laid them along the canister off the hub, which made a tripod that comes
  apart; round 8 undoes that. The legs stay on their sockets, closed, pointing forward under the canister (section
  6.2, [E]). Gate (g) in `at_team_refit.test.ts` reads the socket distance in every clip (10 mm) and, in the carry,
  the angle between legs (5 degrees), the angle to the bore (10 degrees), the feet across the closed tripod (0.06 m)
  and a winding check of the legs against both men's whole bodies.
- **Round 9, the gunner sits to fire (23 Dec, the lead's ruling on GH-2955).** Wherever this plan says the gunner
  kneels behind the CLU to fire, read "sits": buttocks on the ground, knees up, feet flat ahead, as in photo 2. The
  observer still kneels beside him with the glasses up. `kneel` and `fire` hold the sit; `kneelIn` and `kneelOut`
  are re-keyed in code for him to sit and rise, in the same 0.2 s (the sim's `KNEEL_DROP_TICKS`, 4 ticks): no new
  clip and no new slot. `moveFire` is `move` key for key and is unchanged. As built **[E]**: torso 10 degrees
  forward, each ankle 0.70 m ahead of its hip, the left foot 0.22 m outboard (outside the tripod's left leg) and the
  right straight ahead (inside its right leg); the tripod's head 0.571 m up, its fixed 0.75 m legs spread 42.2
  degrees to the ground, the bore 1.031 m up, his eye 0.871 m up and on the eyepiece. The knees are as high as two
  readings allow: gate (d)'s hip-crease ratchet (12; the sit reads 4, where 0.62 m ahead read 13 and 0.52 m read 31)
  and the tripod's right leg over his right shin. Both legs are solved from the standing rest, because a leg solved
  from the kneel's grounded knee kept a roll that stretched the hip skin (11 triangles against 2). Gate (h) in
  `at_team_refit.test.ts` reads the hips (0 to 10 mm up), the boots (0 to 10 mm), the tripod's feet (0 to 2 mm), the
  eye to the eyepiece (20 mm) and a winding check of the tripod's legs against both men. The file carries no
  `rl_fire`, so the round still starts at the renderer's generic point, not at the tube's mouth (1.17 m ahead of the
  team's origin, 0.50 m to its left, 1.03 m up in `fire`); that is unchanged by the sit and is open.
- **Leg 2, the pipeline (23 Dec).** `rl_fire` is on the file (muzzle 1.171, 1.032, 0.499; backblast -0.024, 1.026,
  0.497; gate (i)), and the renderer already reads `rl_fire.muzzle` for any type that declares it. The gait pass
  declares `move` and `moveFire` (stride 1.5547 m, cycle 0.625 s); `encode:meshes` (GH-3007, merged from dev) takes
  the colour profile out. The importer now names each joined mesh's data for its role: they came out `uniform.002`,
  `weapon.002`, which hid the file from every reader that goes by the mesh's name. Named properly, the death-clip
  weapon gates read it for the first time, and four rows are **red and open**: in `fall` and `wreck` the gunner's
  launcher rides his spine as he falls and its tripod leg ends 837 mm under the ground; each carbine is 365 mm under
  at its lowest and stands 416 mm up at rest (the Rifle Squad's own recorded faults are -402 and 388 to 427). No
  debt line was written for them: that is the lead's, with GH-2961.
- **Round 10, the launcher in the death clips (23 Dec, the manager's ruling (c)).** This supersedes the "red and open"
  death rows of leg 2. `fall` and `wreck` are the team hit at the sight: the launcher stands exactly where `fire`
  has it (the bone keyed 343 times against the gunner's fall, so it is still in the world; drift under 2 mm and
  0.2 degrees at every 1/60 s and at 0.20 s), and the gunner falls 316 mm aside of the Rifle Squad's place ((-100,
  0, -300) mm, the least on a 0.1 m grid that leaves none of the launcher in him). `fallAlt` and `wreckAlt` are new,
  the team hit carrying it: the same fall, the tube dropped off his shoulder to lie level on its end rings a metre to
  his right, rolled 78 degrees until its sight and closed tripod touch the ground (its line 82 mm up; the whole
  launcher stands 378 mm at its highest, the sight, so "nothing over one tube diameter" holds for the tube's line and
  not for the sight on it). Scene extras: `rl_death_by_posture = { deployed: [fall, wreck], carried: [fallAlt,
  wreckAlt], standing: [at_fire_spike] }` (every launcher bone is at_fire_spike or its child), read by GH-3095; until
  then the renderer picks the pair by the entity's hash. `rl_fire.standing` (muzzle 1.204, 1.544, 0.469; backblast
  0.010, 1.509, 0.540) is the carried tube's caps at `idle`'s first frame, for a team drawn standing. The rifle rows
  (GH-2680, GH-3014) read each carbine apart from the launcher (`WEAPON_MESH_NOT_RIFLE`); both carbines carry debt
  lines (GH-2961). The observer's carbine loses the 163 faces painted with the saved man's gloves (his copy only).
  The lead's ruling of 23 Dec (as relayed): the gunner's arm (57 in idle and fire) and the dark gloves (L* 21.99 to
  22.47) are accepted, pinned at the readings.
- **Round 11, the deployed death is a seated slump (23 Dec, the round-10 review).** The renderer crossfades into
  `fall` in 0.15 s, and the Rifle Squad's captured fall starts standing: the seated gunner rose 0.73 m and slid
  0.27 m in that crossfade before he fell. `fall` and `wreck` are now authored in code from `fire`'s last key (91
  keys, 1.5 s): the gunner goes over backwards, away from the tripod, by a 105-degree turn at his spine with his
  pelvis where it sat and his feet planted (his pelvis 20 mm over its `fire` height at most; turned at the pelvis
  the seat of the mesh lifted him 30 to 60 mm); the observer keels over sideways from his kneel, away from the
  gunner, 85 degrees about the ground under his hips, the leg he falls over folding (held stiff it propped him up
  79 mm). Arms drop along the body and stay out of the ground; the glasses fall back on their strap; each carbine
  leaves his spine and lies on its side on the ground beside him (117 and 103 mm at its highest), so the slump
  pair carries NO carbine debt line; the launcher stays world-still. The round-10 offset (-100, 0, -300) is gone.
  Gate (l): `fall`'s first key within 5 mm and 1 degree of `fire`'s last on every bone, neither pelvis more than 30
  mm over its `fire` height. The carried pair is unchanged.
- **Round 12 (24 Dec 2026): the slump's spine and the gunner's carbine.** Round 11 put all 105 degrees at one spine
  joint (95 against the pelvis from rest) and threw the gunner's carbine 0.99 m across the gap (3.9 m/s). Now the
  gunner's pelvis takes 65% of a 100-degree turn (`SLUMP_PELVIS_SHARE`), leaving 35 at the spine (25 from rest:
  `fire` leans him 10 forward). Rolled back onto his seat and the pouches behind his hips, the hip joint rises
  151.5 mm, not the 30 to 60 measured at a 0.3 share, so gate (l)'s rise limit is 170 mm (still red on round 10's
  419 and 752). His legs ease to their solve in 0.15 s (slower, a thigh grazed a tripod leg at 0.125 s). His carbine
  stays slung: it goes over with him in his chest's own frame and settles ON him, on its side along his body (1.2
  s, 1.24 m/s at most against his chest; 420 to 534 mm up, he on his back), so the GH-3014 rifle rows carry a top
  and a float line for it in `fall` and `wreck`, flagged for the manager's ruling. Every place on the ground against
  his side was reached through his torso or too fast. The observer's still lies where it hung (0.7 s, 1.34 m/s).
  New rows in gate (l): spine against pelvis from rest, 40 degrees for the gunner and 49 for the observer (his 48.8
  is `fire`'s own hunch, which the slump keeps); each carbine 1.5 m/s at most against his chest or firing hand, in
  neither man, over the ground, the gunner's within 0.3 m of his hand or against his torso, the observer's within
  0.3 m of the point under where it hung. `RL_AT_TEAM_SLUMP_ONLY` is removed: a full run of the pass is the only path.
- **Fix B (24 Dec 2026): the launcher is its own role.** The garage plate shot on 62557a483 drew the Spike's tube as a
  white rod. The bake was not the cause (the canister's texels read L* 18 at the median): the tube was part of the
  `weapon` node, which the renderer shades as gunmetal and gives the sun-glint lobe (gain 2 on the sun, 4 to 5
  scene-linear), and 1.2 m of straight tube held it along its whole length. The canister, sight, tripod and grips are
  now one node of role `launcher` (surface class `gear`, 0.8 / 0, no glint); every vertex is on the bone it was on and
  the carbines, the glasses and their strap stay `weapon`. The motion pass reads what it read (its log is the round-12
  log line for line), the team is still one draw (`team_merged`, 1 before and 1 after), and three gates hold it:
  `mesh_launcher_role.test.ts` (only at_team carries the role; every infantry file's role set is a literal),
  `at-team-launcher-glint.shipped.test.ts` (`rlGlint` 0 on every launcher vertex, 1 on the carbines) and
  `at_team_plate_glint.test.ts` (no pixel of the plate with every channel at 225 or over: red on the 62557a483 plate,
  220 pixels, until the plate is shot again). The runtime ramp for the role is olive (steps 1 to 3); it is moot while
  the one carrier is textured and draws its bake.
- **The gunner's carbine stays against him (24 Dec 2026, a separate commit so it can be dropped).** builder-j's death
  sheet showed it in the air above him at 0.4 s of the deployed `fall`: round 12 swung it 200 mm out from his chest to
  clear his torso (180 mm from him at 0.6 s, by the gate's reading). The lie at rest is unchanged; the way is now the
  straight one in his chest's frame, moved at each key by the least that leaves none of it in his torso or the launcher
  and smoothed over 2 keys each side: 50 mm from his torso at most (0.85 s), 10 mm at 0.4 s, there in 1.4 s at
  1.48 m/s against his chest. Two costs, both stated: the pace is 0.02 under the gate's 1.5 m/s (at 1.35 no way stayed
  within 50 mm; the next slower, 1.31 m/s, is 60 mm off him), and at most 246 of its 3,642 samples pass through a
  falling arm at 0.2 s (62 before). Gate: `at_team_refit.test.ts`, 50 mm at every 0.05 s of `fall`.
- **Open at the end of round 3, for the lead.** `validate:meshes` is red on the four gloves alone (L* 22.0 to 22.5
  against 30 to 48): they are the Rifle Squad's gloves from the Rifle Squad's retint, and that team passes through
  its named `GLOVE_BAKED_TONE` row, which `at_team` does not have. The gunner's arm rows read 57 (idle) and 53
  (fire) against 40; his `move` and `moveFire` read 39 and every row of the observer is under its limit.
- **The hip-crease ratchet of 12** (triangles a thigh, shin or foot carries 10 % or more of) is only half inherited. f1
  reads 6 in `kneel` on the Rifle Squad's own file; the gunner reads 12 because round 2 sat him back on his rear heel,
  which folds the hip further. The number stays for the lead to rule on together with the seat.

**Metal checks** (own port, never 5177, music off, one browser; a second run is asked of the manager first; long
headless runs go to RL Old Mac):

1. **The figure:** one sandbox capture with `at_team` beside `inf_squad` and `mortar_team` (the same body) and
   `rpg_team` (the other tube), at min, default and max zoom, in `fire` and `move`.
2. **The kit:** one `pnpm inf-kit:capture -- --unit=at_team`, in the game and in the garage. It needs a `TEAM_CHECKS`
   row in `inf-kit-capture-check.ts`.

Portraits are re-rendered, and the garage plate and kit plate re-shot, after the manager's go (the art-freshness rows
`plate:at_team`, `portrait:at_team`, `closeup:at_team_armour`, `kit-plate:at_team`).

**The per-man hold station (GH-1573) applies, and cannot be deferred.** The two men hold different things: the CLU's
grips and the tripod, against the glasses and the carbine. They also differ by 8 girth points: on this pattern the
second man's fist sat 17.8 to 21.4 mm off its grip on the sister teams [S]. So each man gets his own station, for
this team only, and no other team's bytes move. Done when each man's firing fist reads **0.0 mm** off its station in
every clip. GH-1573 stays open for `demo_squad` and `yahalom_squad`.

**Work pose: none** (`garrison` needs none). The clips are `idle move fire moveFire kneel kneelIn kneelOut pinned
fall wreck down`. The kneel set stays (`fireKneels`). Every armed walker ships `moveFire`. A clamp doing real work in
the gait pass is a defect to report.

**Fixture: mandatory.** Freeze today's file as `tools/src/fixtures/at_team_rigid_970bc8826.glb`. Three tests use
today's rigid bytes as a CONSTRUCTED input: `mesh_armed.test.ts:127` (rebinding the sling), `mesh_fragments.test.ts:129`
(rebinding the claw) and `mesh_hinge.test.ts` (the rigid arms). Those move to the fixture. The tests that guard the
shipped figure are rewritten for the new one and watched red first: `mesh_at_team_shoulders`, `mesh_spotter`,
`mesh_spike_atlas`, `launcher_clearance`, `launcher_arms` and the `mesh_gait` rows of §2. `binoculars-graft.ts` and
the `at_team` row of `import_meshy_kdf_team.py` are retired, with the revision pins kept in their history.

**Exemptions.**

- These rows demote: the two "open claws" rows (`mesh_hand_census`, `mesh_hand_holds`) and the `mesh_fragments` claw.
- These rows move to the skinned importer: `rig.py` `TEAM_MESH_OWNER["at_team"]` and `mesh_ownership.test.ts`.
- `GEAR_BONES` lists the tripod legs and the spare rounds.
- Expected named items, each a ratchet: the pilot's firing-fist and contact floors; the gunner's fists on the CLU
  (G3 object holds); the `WEAPON_UNDER` and `BACK_GEAR_UNDER` lines of §6.1.
- **Anything else goes back to the lead.** `IOU_LIMIT`, the fill minimum and the texture budget do not move. The
  textured-infantry exempt set already names the type.

**The gun band:** the global band is 0.72 to 0.98 m. The pilot carbine reads 0.818 m [M], about 0.80 to 0.87 m after
girth [E], so no team band is needed. The Spike is not a gun under that test; its length is pinned at 1.20 m (± 10 mm)
by a new row.

**The golden baselines:** `kitted`, `vehicle`, `graded` and `fogged` frame the Spike [S], so they are re-blessed from CI
numbers after merge, by the `visual-baseline-bless` workflow. Look at the picture. Never bless from the branch.

**Effort: about 5 to 7 days** [E]. Yahalom took 3 to 4 days [S, the 15 Nov approval]. Add about 1 day for the
from-blend proof, and 1 to 2 days for the tripod, the code-built Spike and the object stations.

**Build order.**

1. The from-blend proof (§3.1).
2. The `at_team` row in the skinned importer, from f1 (two scalings, the code Spike and tripod on their bones), with
   a tracked `art/src/units/at_team.blend`.
3. `pnpm motion:meshes`: the tripod deploy, the per-man stations, the load lean, the forward fall.
4. `pnpm gait:meshes` (no `elbow:meshes`; no hands pass, because the importer writes `rl_hands`).
5. `export_infantry_kit.py`, then `pnpm kit:meshes -- --teams`, then `pnpm encode:meshes`.
6. `pnpm validate:meshes` and `npx vitest run tools/src/mesh_roster.test.ts tools/src/mesh_gait.test.ts`.

Set `RL_BLEND_SOURCE_ROOT` and never use `mathutils.noise`. Disclose the AI-generated base body in the PR,
`art/ATTRIBUTION.md` and `docs/ASSET_PROVENANCE.md`.

---

## 8. Triangles, atlas and cost

| | Today | Proposed |
|---|---|---|
| Body, per man | 3,013 / 3,099 living + 1,025 corpse [M] | about 11,000 (the pilot's f1 reads 10,970 with its carbine [M]) |
| Spike, CLU and tripod | 386 [M] | at most 2,000 [E] |
| File, base | 8,162 [M] | about 24,000 [E] |
| Kit, per man at max | 0 [M] | **at most 7,200** [S] |
| File, max kit | 8,162 | at most about 38,000; kit nodes at most 14,400 against the 23,200 file cap [E] |
| Atlas | 3072 x 1024, 16.00 MiB [M] | **2048 x 2048, 21.33 MiB**, laid out as `mortar_team`'s: the body in 2048 x 1536, the Spike, tripod and spare rounds in the 2048 x 512 strip [S] layout. That is 10.67 MiB and 1,024 px under the 32 MiB / 3072 px ceiling, +5.33 MiB where fielded |
| Shipped bytes | 1,332,488 [M] | about 1.9 MB (`mortar_team` 1,815,736, `inf_squad` 2,058,852) [M]/[E] |
| Draw calls | one baked material | +0: one material, and the kit joins its hosts [E]. CI's `pnpm perf:census` gates it |

**Mission cost:** 38 placements in 37 missions, usually one team each: about +16k skinned triangles a team at base,
and up to about +30k at max kit [E]. Memory is gated by `pnpm perf:memory`. Nothing here raises a ratchet.

---

## 9. Numbers for the lead

| Number | Today | Proposed | Why |
|---|---|---|---|
| How the Spike fires | from the shoulder, kneeling | **from its tripod**, kneeling behind the CLU | every firing photo; 2.8 kg tripod [S] |
| Body | rigid Meshy B0b, open claws 0.086 m | the Rifle Squad's skinned body, from `inf_squad.blend` | modelled fists, a proven tube hold, the reference v7 fit |
| Meshy credits | - | **0, hard cap 0** (Route A: 40, cap 60) | 61 spent since 20 Dec; at most 439 of 500 left |
| Gunner | 1.78 m, 0 % | 1.80 m, +6 %, +4 degree load lean | he carries 26.8 kg [S] |
| Observer / leader | 1.78 m, 0 % | 1.76 m, -2 % | a second man, not a clone |
| Spike | Meshy 1.199 m, 386 triangles, a box CLU | code: 1.20 m, a 130 mm missile, CLU, handle, grips, tripod; at most 2,000 triangles | real size, real shape |
| Body triangles a man | about 3,050 + 1,025 corpse | about 11,000 | the shipped body |
| Kit triangles a man | 0 (no kit today) | at most 7,200 | contract cap |
| Atlas | 3072 x 1024, 16.00 MiB | 2048 x 2048, 21.33 MiB | under 32 MiB |
| Spare rounds | - | one at firepower 2, two at firepower 3, on the gunner's back | the lead, 30 Oct |
| Sensors T3 branch | - | branch 1: thermal sight on the CLU; branch 2: the observer's thermal LRF binocular; branch 1 drawn until the branches open | `BRANCHES_OPEN` false |
| Death | corpse twin, nothing drawn | forward fall only | GH-1572 |
| Dropped Spike | not drawn | measured and recorded; rest pose in GH-2961's pass | the lead, 22 Dec |
| Back-blast | 0.4, at the unit's centre | unchanged; origin to the tube's rear later (R2) | the size is unsourced |
| Reviews / Metal | - | at most 4 / one figure, one kit | |
| Effort | - | **about 5 to 7 days** [E] | |

**Questions for the lead:**

1. **Tripod or shoulder?** Fire from the tripod (recommended), or keep today's shoulder fire?
2. **Body:** the Rifle Squad's body at 0 credits (recommended), the demo body at 0, or a new Meshy body at up to 60?
3. **Spare rounds:** on the gunner's back, as ruled on 30 Oct, or on the observer? In photo 1 the third man keeps the
   spare canister on the ground; the loader's carry is not sourced.
4. **Heights:** 1.80 m / +6 % and 1.76 m / -2 %?
5. **The branch:** draw branch 1 (the launcher's thermal sight) for sensors T3 until the branches open?

## Not established here

- Whether a new team can be built from a man taken out of a saved `.blend`. That is the §3.1 proof.
- Whether the pilot fist, sculpted round a carbine, closes on the CLU's side grips inside the 30 mm wrist-stretch
  limit.
- Whether the tripod's spread, and the eye at the eyepiece, fit the sim's 0.2 s kneel.
- IoU, the G4 count, every death-clip depth and the Spike's rest in `fall`/`wreck` on the new figure (nothing was
  built or rendered).
- Whether a skinned `at_team` death is ragdolled on `high`/`medium`.
- The CLU, tripod, canister and thermal-sight sizes, which are estimated from photos. The back-blast danger area,
  which has no source.
- Other stations' Meshy spend this week. Whether RL Old Mac holds either lost Meshy `model.glb` (not checked from
  here).
- The effort: the 3 to 4 days are the Yahalom approval's [S]; the rest is a guess.
