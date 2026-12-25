# GH-3179: half-size vehicle pictures, the types not on the first sheet

The pictures behind the pull request. Every PNG is at its own screen pixels; view at 100%. Left is today, then half size, then (where there is a
third column) the difference multiplied by 8. "2x-pairs" are zoom 2.5 on a 2x screen, cut to the vehicle.

**What I see: no pair I can tell apart at 1:1**, at zoom 1 or 2.5, on a normal or a 2x screen, parked, moving, damaged or wrecked.

## Coverage

- 21 types here; the Namer, Eitan, long-range SPG and medevac helicopter are on the first sheet (`../sheet.png`). `officer_armour` has a half copy but
  no unit loads it, so it is not pictured. The drone swarm and the loitering drone carry no pictures: their copies are the same bytes.
- Damaged (40% of health) and wrecked: KDF Lavi, Kipod, Shachaf or D9; enemy gun truck, technical, rocket battery.
- Moving: Shachaf, Kipod, cluster SPG, technical, eight frames each.
- In the `1x-ground`, `1x-damaged` and `1x-wrecks` pictures the jeep, rocket battery and Lavi stand half behind a house. `1x-reshoot` and the 2x pairs
  have them in the open.

## Numbers

- 140 still pairs (full against half, 21 types, zoom 1 and 2.5, 1x and 2x): the same full page loaded twice differs by **0 pixels** in all of them.
  Half against full, the worst pair by pixels more than 32 of 255 apart has 10 of 574,600; the worst by pixels more than 8 apart has 0.13%.
- Moving: the vehicle's frame-to-frame change is the same for full and half to 0.01 of 255, so nothing shimmers more. Zoom 1: at most 161 of 36,400
  pixels differ by more than 8. Zoom 2.5 has dust puffs that differ between any two pages: full against half is no larger than full against full.

## Conditions

Production build of `claude/gh3179-half-size-vehicles` (71a504e2e), ANGLE/Metal on an M3 Pro, headless Chromium 159.0.8154.6, 1400 x 900, preset `high`,
music off, pages compared at the same sim tick. Stills on `beit_sahwan_3_clearance`, moving on `beit_sahwan_1_recon`, both daylight. "Full" is the same
build with the full files answered in place of the half ones. The WebGL renderer only, on Metal only.
