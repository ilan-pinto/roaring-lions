# GH-3437: ambient occlusion on High, today against new

Never merge this branch. It holds pictures only.

Captured on Metal (Apple M3 Pro), 1440x900 at device pixel ratio 2, High, sandbox
maps tel_marum and beit_sahwan_outskirts, tick 239. "today" is the same build with
the change switched off at run time (plain upsample, front faces only in the AO
depth pass). "AO off" is the same frame without ambient occlusion.

- `full-*.jpg`: whole frames, today left, new right, at zoom 1, 2.5 and 6.
- `crop-*.png`: enlarged crops, nearest-neighbour.
- `option-deck-spot-zoom2.5.png`: the small dark spot left on a tank deck, and what
  flat normals in the depth pass would make of it (not in the branch).
