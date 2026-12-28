# Limestone hills past the map edge: Umm Zeitoun IV, before and after (GH-3308, step 1)

Before is dev `1676c8bc8`, after is `claude/gh3308-limestone-valley`. Same cameras, same frozen start of the map, High quality,
1600x900, one Apple M3 Pro (ANGLE Metal). Fog of war on, as a player sees it.

1. `1-umm-zeitoun-4-zoomed-out.jpg`: the whole map, zoomed out.
2. `2-umm-zeitoun-4-edges.jpg`: the four edges at play zoom.

## Against the mock the lead chose (GH-3273, second mock)

The same hills, trees and houses in the same places, with these differences:

- The mock still had thin green stripes on some terraces and paths. They are earth and stone now, because the colours are in the
  picture file and not laid over it.
- Which houses have a flat roof, and their sizes, fell differently. Most still have one.
- All the front slopes are 0.93 of full height. In the mock one was 0.955.

## Where it departs from the photographs cited in the GH-3273 page

- The houses are plain blocks with no windows or doors, and stand alone where a real village is dense.
- There are no stone terrace walls and no dark oaks yet.
- The terraces by the front edges are painted on, not stepped.

# Step 2: Qarn Hadid I to III and Umm Zeitoun I to III

After is `55f42d758`. The commit after it (`c40212a86`, which makes the hills cheaper to draw) changes at most 16 pixels of 5.2 million,
each by 1 level of 255, so these pictures stand for it too. Same setup as above. `step2/0-all-six-zoomed-out.jpg` shows the six together; `step2/1-` to `6-` are one
map each, today beside the hills: zoomed out, then the west, north, east and south edges.

- Each map has its own order of hill heights. The pieces are the same five, so the six skylines are relatives, not strangers.
- On all six, one or more front slopes stand 0.25 to 2.25 tiles back from the edge, because a ridge of the map ends there and the
  slope would cover playable ground. The valley floor fills the gap. On Umm Zeitoun and Umm Zeitoun III it shows a faint green
  tint there, seen best with the fog off.
- Rock ridges that reach the front edge used to show a dark cut side. The hills now meet them at the top.
