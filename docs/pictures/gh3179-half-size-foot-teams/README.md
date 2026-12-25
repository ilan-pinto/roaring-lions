# Half-size pictures for foot teams on a 2x screen (GH-3179)

**Not for merge. Pictures only.** Today against half size, device pixel ratio 2, at the mission's zoom (1) and at zoom 2.5, the closest the game allows (it also caps the pixel ratio at 2, so this is the largest a figure is ever drawn). `mina_sahil_1`, the mission's own light, interface hidden, one frozen frame, standing on empty ground, Metal. Art: a throwaway local join of GH-3179 and the open infantry art branches. Crops are the screen's own pixels, not resized, except the labelled 8x ones: **on a 2x screen view them at 50% for true size**.

| Sheet | What is on it |
|---|---|
| 1 | Recon Team, Recon dog, Rifle Squad, Sniper, Sarim rifles |
| 2 | the four civilians, both wounded, two fallen teams |
| 3 | today, half size, and a 1/32-size control: what "too small" looks like |
| 4 | Medic, Charge squad, Digger crew (the other 1024² files) |
| 5, 6, 7 | every other foot type the game loads |
| 8 | the one real difference found, enlarged |
| 9 | MANPAD and Yahalom again, after they had settled (a passing spark sits beside Yahalom's ring in the half-size frame) |

## The pixels first

Pixels that differ from today's frame by more than 24 of 255, per crop. **Half size moves 0 to 6 pixels on every figure but one** (the mortar crew, below), while the 1/32 control moves 80 to 1,917 on every figure but the recon dog, so the capture could have seen a change.

| Figure (zoom 2.5 unless said) | same build twice | **half** | quarter | 1/8 | 1/32 | play: same | play: **half** |
|---|---|---|---|---|---|---|---|
| recon_zikit | 0 | **1** | 6 | 20 | 174 | 0 | **0** |
| ugv_recon_dog | 0 | **0** | 3 | 3 | 0 | 0 | **0** |
| inf_squad | 0 | **0** | 0 | 6 | 113 | 0 | **0** |
| sniper_team | 0 | **0** | 0 | 7 | 787 | 0 | **1** |
| sarim_rifles | 265 | **4** | 36 | 201 | 1917 | 31 | **4** |
| civilian_0 | 341 | **1** | 0 | 124 | 1483 | 58 | **2** |
| civilian_1 | 322 | **3** | 3 | 21 | 927 | 52 | **1** |
| civilian_2 | 307 | **0** | 15 | 89 | 918 | 56 | **0** |
| civilian_3 | 218 | **1** | 4 | 6 | 687 | 40 | **0** |
| wounded_kdf | 0 | **0** | 0 | 3 | 320 | 4 | **0** |
| wounded_sarim | 0 | **0** | 19 | 78 | 705 | 0 | **0** |
| fallen_inf_squad | 0 | **1** | 7 | 14 | 495 | 0 | **0** |
| fallen_sarim_rifles | 0 | **6** | 48 | 234 | 1227 | 0 | **1** |
| inf_medic_squad | 0 | **1** | | | 452 | 0 | **0** |
| charge_squad | 0 | **2** | | | 1118 | 0 | **0** |
| digger_crew | 0 | **1** | | | 721 | 0 | **0** |
| at_nlos_team | 0 | **2** | | | 740 | 0 | **0** |
| at_team | 0 | **2** | | | 854 | 0 | **1** |
| breach_team | 0 | **0** | | | 451 | 0 | **0** |
| demo_squad | 0 | **1** | | | 80 | 0 | **0** |
| inf_grenadier | 0 | **0** | | | 820 | 0 | **0** |
| mortar_team | 0 | **3** | | | 287 | 0 | **0** |
| atgm_cell | 0 | **0** | | | 892 | 0 | **0** |
| militia_cell | 0 | **2** | | | 1078 | 0 | **2** |
| mortar_crew | 0 | **168** | | | 921 | 0 | **21** |
| moto_rpg | 0 | **1** | | | 840 | 0 | **1** |
| recoilless_team | 0 | **0** | | | 914 | 0 | **0** |
| rpg_team | 0 | **0** | | | 497 | 0 | **1** |
| manpad_team | 0 | **1** | | | 988 | 0 | **1** |
| yahalom_squad (spark left out) | 129 | **0** | | | 367 | 21 | **6** |

Reading the odd rows: for Sarim rifles and the civilians "same build twice" reads 218 to 341 while half reads 0 to 4. The second run of today's build landed on a different animation frame, so that column is movement, not a floor for half size. The recon dog does not change even at 1/32: its picture does not show at these sizes at all.

## What I saw

- **No type loses a face or markings. I would name no exception.**
- Every other figure in the table looks the same to me, today against half.
- **The one real difference, the Sarim mortar crew:** a panel of each head wrap reads a shade lighter (168 pixels at zoom 2.5, 21 at play zoom, none between identical runs). I see it at 8x and not at true size. Their faces are covered either way.
- On the soldiers even the 1/32 control is hard to see by eye (the civilians show it plainly), so the pixel table is the stronger evidence, and my eye the weaker.

**Not tried:** moving or firing poses; **any team wearing a bought upgrade kit** (kit parts are merged into the team's mesh at load and were not worn here); night or rain; the picture in motion on a real screen. The three officer files are not loaded by the game yet. The Garage keeps full pictures under this rule, and unit cards are separate renders.

## Wounded and fallen

- **Fallen** are drawn from the team's own file and picture, so they follow the team's rule. Keeping them full would mean holding both pictures, which saves nothing.
- **Wounded** are two files of their own. Half like the rest, or full: full costs **8.1 MiB** in the measured cell. I see no reason to keep them full.

## What the rule is worth

- `mina_sahil_1`, vehicles and infantry ordered together: 1,049.1 → **829.0 MiB** (220.1 saved; 186 under the 1,015 limit). The cell loads 20 foot types. With the wounded kept full it would be about 837.1 (computed).
- Civilians are not in that cell. A mission loading all four saves about 16 MiB more (computed).
- Cost: under the vehicle mechanism each foot file gets a half-size copy of the whole file, about 30 MB more in the repository and the deploy. No source art changes.

