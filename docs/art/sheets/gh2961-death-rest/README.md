# A dead man lets go of his rifle (GH-2961)

Rifle Squad and Sarim Rifles only. Pictures for the lead; the models are not on this branch.

Blender stills from the game's camera angle, daylight, not the game's own renderer. Small pictures are at the game's size on a
2x screen: zoom 2.5 and zoom 1. Each model at its unupgraded look, except the row that names the kit.

## 23 December, night: two men no longer lie through each other (newest)

`men-apart.jpg`, one question: may these two men come to rest a little further on? "Before" is 2f27c683d, "now" is 0a6bc91eb.

- One man of the Rifle Squad lies 28 cm further on, one Sarim man (face down) 29 cm, each with his rifle. How they lie has not changed.
- Triangles of one man through the other at rest, kit and rifle counted: 273 and 109 before, 0 now.
- **Known:** on the way down the same two still graze for up to a third of a second, legs in the air: 24 and 27 triangles at the
  worst instant, 330 and 120 before.
- A no takes out that one commit and nothing else.

## 23 December, evening: one sheet, three questions

`rest-all-questions.jpg` replaces the four `rest-` pictures below. `fall-rifle-squad-flat.jpg` is one Rifle Squad man's fall into the
new pose. "Before" is 3f0d5c2dc, "boots only" is a468f29dc, "flat" is 0a9198655. Each question stands alone: a no takes out one commit.

1. **Rifle Squad flat?** Chest 115 to 142 mm up before, now 5 to 6; hips 135 to 163, now 4 to 17. The rifles did not move.
2. **Sarim man on his back?** Boots and head came down 48 to 114 mm.
3. **Sarim man face down?** Chest, hips and thighs came down 142 to 238 mm. His rifles moved 85, 35 and 120 mm.

- **The Rifle Squad's outline from above is close, not the same:** hips 0, heads 8 cm, ankles up to 9.5 cm, the right hand 15 to 18 cm.
- **Known, stays:** the helmet is 12 to 24 mm off the ground on a squad without the upgrade kit; it cannot be seen at play zoom.
- **Known, stays:** from ground level one sees through two small gaps at the front edge of the Rifle Squad's vest, and the Sarim
  man's seams at neck and armhole. A small turn of his head and arms does not close them. Neither shows from the play camera.

## 23 December, afternoon: boots, headcloth and lying flat

"Before" is 3f0d5c2dc, the models behind the pictures the lead saw. "After" is a468f29dc.

| Picture | What it shows | Decided? |
|---|---|---|
| `rest-rifle-squad.jpg` | The three Rifle Squad men from the side. The boots now touch the ground. | The boots, yes |
| `rest-sarim-back.jpg` | The Sarim man on his back. Boots and head now touch the ground. | No |
| `rest-sarim-face-down.jpg` | The Sarim man face down. He now lies on chest, hips and thighs. | No |
| `rest-play-angle.jpg` | The same men from the game's camera angle | |
| `fall-after.jpg` | One man of each fall after the change; the headcloth hangs and lags | The headcloth, yes |

- **The Rifle Squad men's chests and hips are still in the air.** The boots came down as ruled, but the side view shows the
  uniform 115 to 142 mm up at the chest and 135 to 163 mm at the hips. Apart from the boots, only the head, the left hand and
  one hanging pouch come near the ground. It was so before as well. The ruling keeps the body where it is, so nothing was changed.
- **The face-down Sarim man's rifle moved** 85, 35 and 120 mm (man 1, 2, 3), just clear of his right arm.
- **His seams open wider at the neck and the vest's armhole,** because the figure is made of rigid parts and he bends more. It is
  plain from the side up close and hardly shows from the game's angle.
- No photo was found of a headcloth on a falling man, so the swing during the fall is judged by eye. Prone figure used:
  <https://en.wikipedia.org/wiki/Prone_position>.

## Earlier rounds

| Picture | What it shows |
|---|---|
| `corpses.jpg` | At rest, before and after |
| `corners.jpg` | The Rifle Squad at rest, after, from the four corners of the camera |
| `strip-rifle-squad.jpg` | The Rifle Squad's fall, before above after |
| `strip-sarim-backward.jpg`, `strip-sarim-forward.jpg` | The two Sarim falls |
| `scraps.jpg` | The Rifle Squad's rifle with and without 168 faces of sleeve, dropped and firing |
| `fall-from-the-side.jpg` | The FINAL fall, one man of each team from the side, from the hit to lying flat (made from e8328c9c7) |
| `tripod-before-after.jpg` | GH-298: the Fires officer's team when pinned, before and after 8021f99f1 |

## Look at these

- **The fall changed after the first pictures, the lying positions did not.** The three `strip-` pictures show the fall of
  b67788d2b. Since e8328c9c7 a rifle tips over under its own weight and stops where it slaps down; every rifle and man still
  comes to rest on the approved spot.
- **The left man's rifle in the Rifle Squad was turned after the first round.** It looked like a bar to the next man's hand. It
  now lies 148 mm from his own hand and 468 mm from the next man's, and `corners.jpg` shows it from all four corners.
- **From the quarter-turn corner only,** the upper right man's body hides most of the rear man's rifle, so it can pass for the
  wrong man's. On the ground the two are 397 mm apart. This was so in the first round too.
- **The end of the Rifle Squad's stock is ragged.** It is the bought model's own open edge, seen now that the rifle is out of his
  shoulder. It stays as it is.
- **The rifle goes up over his head before it drops.** That swing is in the captured fall and is not changed here.
- The rifle stops dead where a real one would rattle once.

## Reference

A dropped rifle flat on its side: AK-47s on the ground after a patrol tactics class, 13 March 2012, U.S. Army photo by Bill
Putnam, public domain, known from its caption:
<https://commons.wikimedia.org/wiki/File:Afghan_Border_Police_class_at_Lashkar_Gah_Training_Center_120313-A-YI377-092.jpg>.
No photo of a rifle beside a fallen soldier was found, so where it lies against the body follows from the fall, not from a photo.
