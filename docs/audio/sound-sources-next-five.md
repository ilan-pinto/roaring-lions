# Recordings for the next five battle sounds (GH-1904)

Missile launch, mortar launch, hit that goes through, hit that bounces, active protection. Searched 24 December 2026. The 12 previews were downloaded on 25 December 2026 with the lead's yes; they are not committed. 12 takes cut from them replace the missile, mortar, hit that goes through and active protection clips (`sound-answers.md`). Every licence was read on its own Freesound page that day, and each of the 12 pages says Creative Commons 0.

| For | Recording | By | Length | What it is |
|---|---|---|---|---|
| Missile or RPG launch | [Launching Anti-Tank Missiles](https://freesound.org/people/qubodup/sounds/184274/) | qubodup | 23 s | soldiers firing anti-tank weapons on a training range, from a US government video |
| | [TOW missile launch](https://freesound.org/people/qubodup/sounds/67541/) | qubodup | 3 s | from US military video; 22 kHz, so less high end |
| Mortar or rocket launch | [Mortar](https://freesound.org/people/Mozfoo/sounds/529239/) | Mozfoo | 4.7 s | a real mortar on a training exercise, with echo added; the source video is not named |
| | [M-327 Mortar Shots](https://freesound.org/people/qubodup/sounds/187542/) | qubodup | 4 s | a mortar in training, from a US government video |
| Hit that bounces | Metal Plate Hit [4](https://freesound.org/people/loganzsound/sounds/784155/), [5](https://freesound.org/people/loganzsound/sounds/784156/), [6](https://freesound.org/people/loganzsound/sounds/784157/) | loganzsound | 0.6 to 0.8 s | a steel plate about an inch thick, struck with a small hammer |
| Active protection | Sharp Explosion [3](https://freesound.org/people/Rudmer_Rotteveel/sounds/336004/), [4](https://freesound.org/people/Rudmer_Rotteveel/sounds/336011/), [5](https://freesound.org/people/Rudmer_Rotteveel/sounds/336010/) | Rudmer_Rotteveel | 1.0 to 1.4 s | single sharp firework blasts |
| Hit that goes through | Sharp Explosion [1](https://freesound.org/people/Rudmer_Rotteveel/sounds/336006/), [2](https://freesound.org/people/Rudmer_Rotteveel/sounds/336005/), mixed with the plate hits | both | 0.7 to 1.0 s | no recording of a shell going through armour was found, so this one is built from two real sounds |

- **Size:** the 12 public preview MP3s came to 0.87 MB in all.
- **Reach:** qubodup, Mozfoo, loganzsound and Rudmer_Rotteveel show an uploader number, so the previews can be fetched the way the earlier ones were.
- **Credit:** CC0 asks for none; every uploader is named in `data/audio.json` anyway. The qubodup pages also point to the profile for "CC BY attribution requirements"; naming qubodup meets that too.
- **Weakest:** the bounce. A small hammer rings higher than a shell on a tank, so the takes are slowed to between 0.42 and 0.6 of their speed, and the hammer's tick is turned down 8 to 10 dB so the ring can be heard.
- **Found on measuring:** the TOW file has no launch bang, only a steady roar, so it is used only under another shot. The M-327 file has a second noise 0.4 s after each shot, so its takes stop before it. Sharp Explosion 5 is three cracks, not one.

The takes are cut by `python3 tools/prepare_recorded_sounds.py dist/sound-sources dist/next-five --only=atgm_launch,mortar_thump,impact_pen,impact_bounce,aps_intercept`: 19 takes at the loudness of the sounds they would replace, except one active protection take set 3 dB lower.

## Spares and rejected

- [.38 targetside with ricochet](https://freesound.org/people/cedarstudios/sounds/148833/) and [.22 ricochet](https://freesound.org/people/cedarstudios/sounds/148827/): CC0, real bullets recorded outdoors, the first at the point of impact. Better for the bounce than a hammer, but they need a Freesound login.
- [mortar line](https://freesound.org/people/greenbastardd/sounds/240567/): CC0, five 81 mm mortars on exercise. Needs a login, and orders are heard over the radio.
- [120 mm mortar and "FIRE!"](https://freesound.org/people/qubodup/sounds/162263/): CC0, but it has voices and was filmed on a deployment in Afghanistan.
- [Metal Impact](https://freesound.org/people/RyanKingArt/sounds/620077/): CC0, but its page does not say how it was made.
- [Metal Impact 1](https://freesound.org/people/Yoyodaman234/sounds/334680/): CC0, a kick on a metal shed wall. Needs a login.
- [Rocket Launch](https://freesound.org/people/qubodup/sounds/840511/): CC0, a small fireworks rocket on a phone. A spare for the missile.
