# Every sound in the game

Written by `python3 tools/sound_review.py` from `data/audio.json` and the files. Do not edit by hand.

**89 sounds on disk** (each also ships as `.m4a`, except the theme): 32 synthesised, 21 AI-generated, 36 real recordings.

**Heard often and still synthesised (9, marked ⚠):** Button click, Order refused, Small alert, Important alert, Standing tank engine (B), Driving tank engine (A), Tank tracks (A), Standing wheeled engine (A), Driving wheeled engine (A).

- **Takes** is how many versions the game picks from; one take means it repeats exactly.
- **Heard** is the loudness in the game at the centre of the camera at default sliders, in LUFS (closer to 0 is louder).
- **How often** counts events in eight missions played by a script, before the camera's reach and the limit of 6 sounds a tick. Use it as a ranking.

| Sound | Made how | Licence | Takes | Length | Heard | How often |
|---|---|---|---|---|---|---|
| **Weapons** | | | | | | |
| Rifles | real recording | CC0 | 3 | 1.2 s | -34 | 181 a minute |
| Heavy machine gun | real recording | CC0 | 3 | 0.5 to 0.8 s | -30 | 154 a minute |
| Autocannon | real recording | CC0 | 3 | 0.4 to 0.8 s | -29 | 45 a minute |
| Tank gun | real recording | CC0 | 2 | 1.4 to 1.9 s | -18 | 2.9 a minute |
| Missile or RPG launch | real recording | CC0 | 3 | 1.2 to 1.9 s | -25 | 2.2 a minute |
| Mortar or rocket launch | real recording | CC0 | 2 | 0.7 to 1.5 s | -20 | 1.6 a minute |
| Near miss | real recording | CC0 | 3 | 0.2 to 0.4 s | -36 | 302 a minute |
| Hit that goes through | real recording | CC0 | 3 | 0.6 to 0.8 s | -23 | 0.1 a minute |
| Hit that bounces | synthesised | CC0 | 3 | 0.6 s | -27 | 2 a minute |
| Active protection | real recording | CC0 | 4 | 0.5 to 0.9 s | -26 | 0.03 a minute |
| Incoming whistle | AI-generated | the lead's own, paid ElevenLabs plan | 2 | 3.4 to 3.9 s | -22 |  |
| **Explosions** | | | | | | |
| Unit destroyed | real recording | CC0 | 3 | 1.3 to 2.1 s | -15 | 5.5 a minute |
| Mortar barrage lands | AI-generated | the lead's own, paid ElevenLabs plan | 3 | 2.5 s | -17 |  |
| Air strike bomb | AI-generated | the lead's own, paid ElevenLabs plan | 3 | 5.0 s | -12 |  |
| **Engines and aircraft** | | | | | | |
| Jet pass | AI-generated | the lead's own, paid ElevenLabs plan | 4 | 5.0 s | -15 |  |
| Standing tank engine (A) (spare version, not played) | synthesised | CC0 | 1 | 8.0 s | -44 |  |
| ⚠ Standing tank engine (B) | synthesised | CC0 | 1 | 8.0 s | -44 | often |
| ⚠ Driving tank engine (A) | synthesised | CC0 | 1 | 8.0 s | -38 | often |
| Driving tank engine (B) (spare version, not played) | synthesised | CC0 | 1 | 8.0 s | -38 |  |
| ⚠ Tank tracks (A) | synthesised | CC0 | 1 | 8.0 s | -41 | often |
| Tank tracks (B) (spare version, not played) | synthesised | CC0 | 1 | 8.0 s | -41 |  |
| ⚠ Standing wheeled engine (A) | synthesised | CC0 | 1 | 8.0 s | -44 | often |
| Standing wheeled engine (B) (spare version, not played) | synthesised | CC0 | 1 | 8.0 s | -44 |  |
| ⚠ Driving wheeled engine (A) | synthesised | CC0 | 1 | 8.0 s | -38 | often |
| Driving wheeled engine (B) (spare version, not played) | synthesised | CC0 | 1 | 8.0 s | -38 |  |
| Helicopter (A) | synthesised | CC0 | 1 | 8.0 s | -38 |  |
| Helicopter (B) (spare version, not played) | synthesised | CC0 | 1 | 8.0 s | -38 |  |
| Barrage helicopter | AI-generated | the lead's own, paid ElevenLabs plan | 1 | 5.8 s | -31 |  |
| **Interface** | | | | | | |
| ⚠ Button click | synthesised | CC0 | 1 | 0.1 s | -43 | often |
| ⚠ Order refused | synthesised | CC0 | 1 | 0.2 s | -29 | often |
| ⚠ Small alert | synthesised | CC0 | 1 | 0.1 s | -40 | often |
| ⚠ Important alert | synthesised | CC0 | 1 | 0.5 s | -23 | often |
| Major alert | synthesised | CC0 | 1 | 0.9 s | -24 |  |
| New objective | synthesised | CC0 | 1 | 0.5 s | -28 |  |
| Objective complete | synthesised | CC0 | 1 | 0.8 s | -25 |  |
| Objective failed | synthesised | CC0 | 1 | 0.8 s | -24 |  |
| Mission start | synthesised | CC0 | 1 | 1.4 s | -24 |  |
| Victory | synthesised | CC0 | 1 | 2.5 s | -21 |  |
| Defeat | synthesised | CC0 | 1 | 2.5 s | -22 |  |
| Garage: buy | synthesised | CC0 | 1 | 0.2 s | -28 |  |
| Garage: upgrade | synthesised | CC0 | 1 | 0.2 s | -28 |  |
| Garage: kit fitted | synthesised | CC0 | 1 | 0.2 s | -35 |  |
| **Ambience** | | | | | | |
| Open ground (switched off) | synthesised | CC0 | 1 | 40 s | -34 |  |
| Town (switched off) | synthesised | CC0 | 1 | 40 s | -34 |  |
| Mountain ridge (switched off) | synthesised | CC0 | 1 | 40 s | -34 |  |
| **Music** | | | | | | |
| Main theme | AI-generated | CC-BY 4.0, unconfirmed | 1 | 161 s | -24 | often |
| Calm mission music | AI-generated | CC-BY 4.0, unconfirmed | 1 | 18 s | -30 | often |
| Battle music | AI-generated | CC-BY 4.0, unconfirmed | 1 | 42 s | -28 | often |
| **Voices** | | | | | | |
| Understood | AI-generated | the lead's own, unconfirmed | 1 | 1.0 s | -20 |  |
| Announcer: defeat | real recording | the lead's own | 1 | 0.8 s | -21 |  |
| Announcer: medic | real recording | the lead's own | 1 | 1.0 s | -20 |  |
| Announcer: mission start | real recording | the lead's own | 1 | 1.7 s | -18 |  |
| Announcer: objective active | real recording | the lead's own | 1 | 0.9 s | -21 |  |
| Announcer: objective complete | real recording | the lead's own | 1 | 2.4 s | -21 |  |
| Announcer: reinforcements | real recording | the lead's own | 1 | 1.9 s | -19 |  |
| Infantry attack 1 | AI-generated | the lead's own, unconfirmed | 1 | 1.6 s | -19 | often |
| Infantry attack 2 | real recording | the lead's own | 1 | 1.6 s | -20 | often |
| Infantry death 1 | AI-generated | the lead's own, unconfirmed | 1 | 1.5 s | -18 | often |
| Infantry death 2 | AI-generated | the lead's own, unconfirmed | 1 | 1.1 s | -18 | often |
| Infantry move | AI-generated | the lead's own, unconfirmed | 1 | 0.7 s | -20 | often |

## No sound at all

| What happens | Event |
|---|---|
| A building or wall is hit, or falls down | `structureHit, structureDestroyed` |
| A demolition charge goes off | `chargeDetonated` |
| A tunnel collapses | `tunnelCollapsed` |
| Smoke is laid | `smokeLaid` |
| The Remetz laser fires | `beam` |
| A man goes down wounded | woundedDown (the medic call answers it, as a voice) |
| Drones and drone swarms fly | no engine family |

## Voice lines with no recording

- **Unit lines: 42 of 46 are missing.** Hebrew 19 of 23, Arabic 23 of 23. A missing line is silent.
  - Hebrew: air.attack, air.death, air.move, common.broken, common.charge, common.dismount, common.garrison, common.gunout, common.halt, common.immobilised, common.mount, common.pinned, common.smoke, crew.attack, crew.death, crew.move, engineer.death, engineer.move, engineer.task.
  - Arabic: air.attack, air.death, air.move, common.ack, common.broken, common.charge, common.dismount, common.garrison, common.gunout, common.halt, common.immobilised, common.mount, common.pinned, common.smoke, crew.attack, crew.death, crew.move, engineer.death, engineer.move, engineer.task, infantry.attack, infantry.death, infantry.move.
- **Announcer lines: 13 of 19 are caption only:** objective failed, deadline, wave, unit lost, roe, sweep ready, strike ready, sweep inbound, strike inbound, screen ready, barrage ready, screen inbound, barrage inbound. There is no victory line.
- **English unit lines: none exist** (GH-2074). Briefings and mission radio lines are text only (GH-1404).

## Notes on the numbers

- Peak above -1 dB, so they may distort once compressed: none.
- Until a file has loaded, the game plays a short beep or burst of noise in its place. Radio lines also get a click and static made in code.
