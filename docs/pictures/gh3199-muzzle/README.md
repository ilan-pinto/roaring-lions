# GH-3199: the newborn flash, before and after

**My recommendation is to take the first commit and leave this one.**

- On a tank shot, a player does not see it at zoom 1 (my judgement from still frames, not from watching it move). It
  alters one frame, 16 ms after the shot, on a sprite about ten pixels across beside a much larger white wash. If anything
  that frame reads paler, where the first fix showed an orange flame. At zoom 2.5 the white star is there, for one frame.
- On large explosions it does show, and they are **dimmer for a moment**, which was not the aim (see "Large blasts"
  below). If the commit is wanted, that needs fixing first.

Start with `player-day-z1.jpg`: a real tank shot with its dust, flash light and mesh flash, at the player's own pixels,
nothing enlarged. Rows: `dev`, the fireball fix (ff4791523), this change on top of it.

| File | What it shows |
|---|---|
| `player-<day or dusk>-z<1 or 2.5>.jpg` | a real tank shot, 0 to 170 ms, as a player sees it |
| `shot-day-z2.5.jpg`, `shot-dusk-z2.5.jpg`, `shot-day-z1.jpg` | a real tank shot at 0, 16, 33 and 50 ms, cropped to the muzzle |
| `blasts-day-z2.5.jpg`, `blasts-dusk-z1.jpg` | every blast with a flame sprite, at 0, 16, 33 and 50 ms: ff4791523 left, this change right. The kill row has no flame sprite yet at these times |
| `kill-later-day-z2.5.jpg`, `kill-later-dusk-z1.jpg` | the vehicle kill at 66 to 166 ms, when its flame sprites are young: ff4791523 above, this change below |
| `webgpu-blasts-day-z2.5.jpg` | kill, shell and gun flash on the WebGPU renderer, 0 to 1000 ms: ff4791523 above, this change below |
| `webgpu-shot-day-z2.5.jpg` | a real tank shot on WebGPU with this change |

**What changes.**

- A gun's second frame (16 ms) is a white star-shaped heart in a pale fire rim. It was one flat pale orange.
- At 33 ms the heart is faintly there in the enlarged crop; in the whole shot it is within the capture noise.
- On a tank shot, from 50 ms on it looks as it did.
- A large explosion turns from white to yellow-orange about a frame or two sooner (clearest at 33 ms in the blast grids,
  and at 66 to 166 ms on the vehicle kill).

**What does not.**

- The first frame still reads as a white pop. The rim is drawn hard enough to give the same light as the white did, and the
  game's bloom turns that nearly white. Dimming it would change how bright a shot is.
- On the large blasts the first two frames look almost as before, for the same reason.
- What fills most of a real shot is not this sprite: a wide white wash on the ground (by inference the flash light), and tan
  discs over the turret (the dust particles). The modelled muzzle flash is small and appears late. None were touched.
- A photographed tank flash is over in two or three frames. Ours lives 140 ms and still does; length and size are unchanged.

**Light added to the frame**, this change against ff4791523 (sum of brightening over the frame before the shot):
day 100% at 0 ms and 105% at 16 ms; dusk 98 to 106% at 0 ms and 104 to 106% at 16 ms; 100% at 33 ms. Before bloom the
sprite itself puts out more than it did at 8 and 16 ms (its heart stays white), by up to 74%.

**Large blasts.** The numbers above are for the gun. A long-lived fire loses its white sooner and is dimmer while it
does. Mean brightness of the crop, this change as a share of ff4791523, flame sprites without particles, decals or blast
light (a real explosion has those on top, so the difference in play should be smaller; not measured):

| Blast | day, zoom 2.5, at 33 ms | dusk, zoom 1, at 33 ms |
|---|---|---|
| shell | 93% | 83% |
| missile | 96% | 86% |
| air strike | 97% | 85% |
| barrage | 96% | 87% |
| cluster airburst | 98% | 91% |
| vehicle kill, 66 to 166 ms | 97 to 99% | 94 to 97% |

**How much of it is real.** Two captures of the same build differ too (dust particles are random), so this counts the
pixels of a shot's crop that differ by more than 12 of 255 in any channel, this change against ff4791523, beside the same
build against itself:

| Shot | 0 ms | 16 ms | 33 ms | 100 ms (the change cannot reach it) |
|---|---|---|---|---|
| day, zoom 1 | 69 / 119 | 1081 / 246 | 403 / 384 | 1647 / 1359 |
| day, zoom 2.5 | 1137 / 606 | 7107 / 1022 | 1410 / 2169 | 5147 / 7386 |
| dusk, zoom 1 | 705 / 269 | 2038 / 319 | 314 / 528 | 1188 / 1761 |
| dusk, zoom 2.5 | 5379 / 2309 | 10104 / 2077 | 3287 / 2783 | 11500 / 9304 |

Only the 16 ms frame stands clearly above that noise (and 0 ms at dusk, by less).

**Frame time.** Six burning wrecks and one smoke screen, mean ms a frame over 180 frames, three runs each, builds taking
turns with the first one rotating. M3 Pro, Metal, WebGL2, 1280 x 800 at device pixel ratio 2, mains power, load 2.1 to 4.7,
00:15 to 00:28, the machine otherwise quiet.

| Preset, zoom | `dev` | first fix | both commits | flame and smoke sprites hidden |
|---|---|---|---|---|
| High, 1 | 14.85 | 15.05 | 14.93 | 14.04 |
| High, 2.5 | 17.15 | 17.45 | 17.53 | 13.47 |
| Medium, 1 | 11.88 | 12.16 | 12.01 | 11.19 |
| Medium, 2.5 | 14.69 | 14.85 | 14.81 | 11.04 |

At High, zoom 2.5, the fix costs about 0.3 to 0.4 ms a frame (2%), more than the runs differ among themselves (0.2 at
most). Elsewhere the difference is 0.1 to 0.3 ms, about the size of the spread between runs or below it (Medium, zoom 2.5:
spread 0.5). The second commit adds nothing measurable over the first. The last column is the control: the measure does see
these sprites (0.7 to 3.7 ms). Not measured: WebGPU, other machines, GPU time on its own.

**Reference photos** (links only):

- <https://commons.wikimedia.org/wiki/File:Merkava_Muzzle_Flash.jpg>: radial streaks, yellow-white core, ragged orange rim
- <https://commons.wikimedia.org/wiki/File:M1A1_firing_(48910313236).jpg>: a lumpy yellow-white ball with orange clumps
- <https://commons.wikimedia.org/wiki/File:M48-night-firing.jpg>: white core, lit haze on the ground at night
- <https://commons.wikimedia.org/wiki/File:3ABCT,_Shots_fired_170116-A-XH946-896.jpg>: the aftermath spray, no fireball left

**How they were taken.** Built game, `?sandbox=beit_sahwan_outskirts&tod=day` or `dusk`, Metal on an Apple M-series Mac,
1280 x 800 at device pixel ratio 1, frame loop frozen and pumped by hand. The shot is a real Lavi's fire event. The blast
grids spawn each emitter's sprite recipe on open ground, without its particles, decals or light. WebGL2 (what a mission
draws with) except where the name says WebGPU; there the page reported `node-webgpu`.
