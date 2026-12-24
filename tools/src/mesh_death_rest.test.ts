/**
 * The dropped rifle, on the shipped bytes (GH-2961). `mesh_gait.test.ts` ("how the dead rest", GH-3014) already holds the
 * rifle's height, the body's float and what sinks; these are the questions it does not ask: does the rifle leave his hand and
 * then lie still, does it cross anybody on the way, and does it stay beside the man it belonged to?
 *
 * When he lets go is MEASURED here, from the rifle moving in his hand, never read from the pass's own marker.
 */
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Document } from '@gltf-transform/core';
import { REST_IO } from './meshes/death-rest-pass';
import { apply, invert, compose, len, sub, type V3 } from './meshes/motion/math';
import { handVerts, openFromAbove } from './meshes/motion/death-rest';
import { crossings, PosedMesh } from './meshes/motion/posed-mesh';
import { clipRange, denseTimes, Rig, tracksOf } from './meshes/motion/rig';

const MESHES = fileURLToPath(new URL('../../art/meshes/', import.meta.url));

const ENGINEERS: readonly string[] = ['yahalom_squad.glb', 'demo_squad.glb'];
/** What the kit wears in front, and the bone each hangs on. */
const KIT_FRONTS_ON = [['frontvest_L', 'spine'], ['frontvest_R', 'spine'], ['frontbelt_L', 'pelvis'], ['frontbelt_R', 'pelvis']];
/** Literals, never the pass's table: the men, the bone of the hand on the trigger, each fall and its corpse, and how many of
 *  them let go in the air (the others with an end of the rifle at the ground, within a 48th of a second). */
const DEAD = [
  { file: 'inf_squad.glb', men: ['f0', 'f1', 'f2'], hand: 'hand_L', support: 'hand_R', room: 0.13, cloth: false, laid: [] as string[], prone: ['wreck'], fronts: [['frontscrap', 'spine'], ...KIT_FRONTS_ON], falls: [['fall', 'wreck', 2]] },
  { file: 'yahalom_squad.glb', men: ['yah_a', 'yah_b'], hand: 'hand_L', support: 'hand_R', room: 0.13, cloth: false, laid: [] as string[], prone: ['wreck'], fronts: KIT_FRONTS_ON, falls: [['fall', 'wreck', 2]] },
  { file: 'demo_squad.glb', men: ['demo_a', 'demo_b'], hand: 'hand_L', support: 'hand_R', room: 0.13, cloth: false, laid: [] as string[], prone: ['wreck'], fronts: KIT_FRONTS_ON, falls: [['fall', 'wreck', 2]] },
  { file: 'inf_grenadier.glb', men: ['gre0', 'gre1', 'gre2'], hand: 'forearm_R', support: 'forearm_L', room: 0.08, cloth: false, laid: [] as string[], prone: ['wreck'], fronts: [], falls: [['fall', 'wreck', 3]] },
  { file: 'mortar_team.glb', men: ['mtr_crew0', 'mtr_crew1', 'mtr_no3'], hand: 'hand_L', support: 'hand_R', room: 0.08, cloth: false, laid: [] as string[], prone: ['wreck'], fronts: [], falls: [['fall', 'wreck', 3]] },
  { file: 'sarim_rifles.glb', men: ['sar0', 'sar1', 'sar2'], hand: 'forearm_R', support: 'forearm_L', room: 0.08, cloth: true, laid: ['wreck'], prone: ['wreckAlt'], fronts: [], falls: [['fall', 'wreck', 3], ['fallAlt', 'wreckAlt', 3]] },
  // Killed as they carry the launcher. Killed at it, one keeps his carbine and the other's is on the ground already: read apart, below.
  { file: 'at_team.glb', men: ['at_fire', 'at_spot'], hand: 'hand_L', support: 'hand_R', room: 0.08, cloth: false, laid: [] as string[], prone: ['wreckAlt'], fronts: [], falls: [['fallAlt', 'wreckAlt', 2]] },
  // GH-2803: one man on his back and one on his face in the same fall, so both are laid down whole (`prone`, by man).
  { file: 'observer_team.glb', men: ['obs_spot', 'obs_radio'], hand: 'forearm_R', support: 'forearm_L', room: 0.08, cloth: false, laid: [] as string[], prone: ['wreck'], fronts: [], falls: [['fall', 'wreck', 2]] },
] as const;

/** Where the lead approved each rifle to lie (23 Dec 2026, the sheet of GH-2961): three points of its bone, m.
 *  The Observer Team's are where its GH-2803 sheet shows them (24 Dec 2026), not yet the lead's. */
const APPROVED: Readonly<Record<string, readonly (readonly [number, number, number])[]>> = {
  'wreck/obs_spot': [[0.2918, 0.0528, -1.5746], [0.4752, 0.1169, -1.346], [0.0552, 0.079, -1.3922]],
  'wreck/obs_radio': [[-0.3032, 0.0195, -0.114], [-0.5839, -0.0563, -0.188], [-0.379, 0.0166, 0.1763]],
  'wreck/f0': [[0.4373, 0.0654, 0.8453], [0.5096, 0.3542, 0.8088], [0.1632, 0.1202, 0.7364]],
  'wreck/f1': [[1.3057, 0.0666, -0.2846], [1.3883, 0.3549, -0.278], [1.1231, 0.1242, -0.5156]],
  'wreck/f2': [[1.1507, 0.0602, -1.7034], [1.092, 0.3466, -1.6361], [1.4371, 0.1002, -1.6235]],
  // GH-1572, the engineers: as on the sheet made for the lead, who has said yes to the fix and not yet seen the places.
  'wreck/yah_a': [[1.0927, 0.0399, -0.9301], [1.2567, 0.2561, -1.0581], [0.8765, 0.0836, -1.1335]],
  'wreck/yah_b': [[0.7022, 0.0371, 0.1785], [0.9073, 0.2536, 0.1459], [0.6168, 0.0752, -0.1066]],
  'wreck/demo_a': [[1.1877, 0.0371, 0.0607], [1.3242, 0.2535, -0.0959], [0.9391, 0.0756, -0.1027]],
  'wreck/demo_b': [[0.4327, 0.0406, -0.8197], [0.639, 0.2567, -0.8476], [0.3472, 0.0856, -1.1037]],
  // The Grenadiers, the same: two launchers and the leader's carbine.
  'wreck/gre0': [[-1.2958, 0.1298, 0.3865], [-1.4661, 0.0343, 0.6142], [-1.0511, 0.0276, 0.5266]],
  'wreck/gre1': [[0.0346, 0.0141, -0.7708], [-0.1982, -0.053, -0.5939], [0.2154, 0.018, -0.5314]],
  'wreck/gre2': [[-1.4172, 0.1297, -1.4153], [-1.7012, 0.0341, -1.3994], [-1.3673, 0.0274, -1.1377]],
  // The Mortar Team's three carbines, the same.
  'wreck/mtr_crew0': [[-0.8168, 0.0602, 0.2442], [-0.9055, 0.3468, 0.2430], [-0.6935, 0.0996, 0.5149]],
  'wreck/mtr_crew1': [[0.2267, 0.0728, 1.7577], [0.1720, 0.3593, 1.6878], [0.2233, 0.1433, 2.0493]],
  'wreck/mtr_no3': [[-1.4585, 0.0735, 1.7061], [-1.5487, 0.3596, 1.7015], [-1.2375, 0.1463, 1.8955]],
  'wreck/sar0': [[-0.7303, 0.0528, 0.6419], [-0.4528, 0.1169, 0.5478], [-0.6398, 0.079, 0.9267]],
  'wreck/sar1': [[0.2184, 0.0528, -0.7691], [0.4915, 0.1169, -0.6628], [0.1046, 0.079, -0.4928]],
  'wreck/sar2': [[-0.9378, 0.0528, -1.6429], [-0.6448, 0.1169, -1.6364], [-0.9501, 0.079, -1.3443]],
  'wreckAlt/sar0': [[-0.7889, 0.0528, 0.5006], [-0.4992, 0.1169, 0.4562], [-0.7492, 0.079, 0.7968]],
  'wreckAlt/sar1': [[-0.0068, 0.0528, -0.3362], [0.2218, 0.1169, -0.5196], [0.1757, 0.079, -0.0995]],
  // The Anti-Tank Team's two (GH-3116), the same.
  'wreckAlt/at_fire': [[1.1564, 0.0784, -0.0959], [1.25, 0.3633, -0.0886], [0.9364, 0.1555, -0.2848]],
  'wreckAlt/at_spot': [[-0.757, 0.0784, 0.1796], [-0.8382, 0.3624, 0.2319], [-0.4686, 0.1608, 0.1799]],
  'wreckAlt/sar2': [[-0.727, 0.0195, -2.0803], [-0.6033, -0.0563, -1.8177], [-0.4559, 0.0166, -2.2088]],
};

/** The men as the lead approved them lying: these joints (m) stay where that file had them. */
const APPROVED_BODY: Readonly<Record<string, Readonly<Record<string, readonly [number, number, number]>>>> = {
  'wreck/sar0': { neck: [-0.9046, 0.18, 0.9937], forearm_L: [-0.7081, 0.2582, 1.3026], forearm_R: [-0.5505, 0.1566, 0.8553], pelvis: [-0.2639, 0.2119, 1.1608] },
  'wreck/sar1': { neck: [-0.1046, 0.18, -0.1063], forearm_L: [0.0919, 0.2582, 0.2027], forearm_R: [0.2496, 0.1566, -0.2447], pelvis: [0.5361, 0.2119, 0.0608] },
  'wreck/sar2': { neck: [-1.2046, 0.1801, -1.1063], forearm_L: [-1.0081, 0.2583, -0.7973], forearm_R: [-0.8505, 0.1567, -1.2447], pelvis: [-0.5639, 0.212, -0.9392] },
};
/** THE ONE CHANGE to that pose: his legs and his head are laid down (boots from 63 and 114 mm, his head from 48). Knees, ankles
 *  and head where they lie since. */
const LAID: Readonly<Record<string, Readonly<Record<string, readonly [number, number, number]>>>> = {
  'wreck/sar0': { head: [-0.9667, 0.1544, 0.9826], shin_L: [-0.0191, 0.1321, 1.2561], foot_L: [0.371, 0.0734, 1.2569], shin_R: [0.0463, 0.1397, 1.0165], foot_R: [0.4323, 0.1022, 1.0881] },
  'wreck/sar1': { head: [-0.1667, 0.1544, -0.1174], shin_L: [0.7809, 0.1321, 0.1561], foot_L: [1.171, 0.0734, 0.1569], shin_R: [0.8463, 0.1397, -0.0835], foot_R: [1.2324, 0.1022, -0.0119] },
  'wreck/sar2': { head: [-1.2666, 0.1545, -1.1174], shin_L: [-0.3191, 0.1322, -0.8439], foot_L: [0.071, 0.0734, -0.8431], shin_R: [-0.2537, 0.1397, -1.0835], foot_R: [0.1324, 0.1022, -1.0119] },
};
/** A man on his face, as approved from above, and laid down whole. The Sarim man hung 14 to 20 cm up on one arm; the Rifle Squad's
 *  man lay on his helmet and one hand, chest and hips 12 to 16 cm up. Along the ground no joint of him leaves this place by more
 *  than `OUTLINE_MAX_M`. */
const PRONE_OUTLINE: Readonly<Record<string, Readonly<Record<string, readonly [number, number, number]>>>> = {
  'wreck/obs_spot': { pelvis: [0.3861, 0.2019, -0.5392], head: [-0.3168, 0.153, -0.7204], forearm_L: [-0.0194, 0.1298, -0.3706], forearm_R: [0.0905, 0.0804, -0.8475], shin_L: [0.6322, 0.1228, -0.4487], foot_L: [1.0239, 0.0756, -0.45], shin_R: [0.697, 0.1438, -0.6849], foot_R: [1.0824, 0.1028, -0.6118] },
  'wreck/obs_radio': { pelvis: [-0.4616, 0.0871, 0.6374], head: [-0.004, 0.181, 0.1155], forearm_L: [0.0216, 0.1468, 0.5276], forearm_R: [-0.2834, 0.0717, 0.1662], shin_L: [-0.6304, 0.0891, 0.8908], foot_L: [-0.9402, 0.1009, 1.1348], shin_R: [-0.8201, 0.0746, 0.4037], foot_R: [-1.0897, -0.0026, 0.681] },
  'wreck/f0': { pelvis: [-0.4963, 0.3123, 1.0718], head: [-0.1198, 0.2681, 0.5648], forearm_L: [0.1266, 0.2867, 1.045], hand_L: [0.2621, 0.1452, 0.8553], forearm_R: [-0.5212, 0.3809, 0.5791], hand_R: [-0.4715, 0.2629, 0.338], shin_L: [-0.6825, 0.2139, 1.3549], foot_L: [-1.0073, 0.2467, 1.6415], shin_R: [-0.8996, 0.2871, 0.8524], foot_R: [-1.1729, 0.1647, 1.1641] },
  'wreck/f1': { pelvis: [0.4034, 0.2893, 0.02], head: [0.7668, 0.2438, -0.4729], forearm_L: [1.0167, 0.2624, 0.0021], hand_L: [1.1549, 0.118, -0.1914], forearm_R: [0.3705, 0.3611, -0.4627], hand_R: [0.4201, 0.2434, -0.7032], shin_L: [0.2289, 0.1922, 0.2981], foot_L: [-0.0831, 0.2238, 0.5735], shin_R: [0.0104, 0.2672, -0.1985], foot_R: [-0.2522, 0.1497, 0.1009] },
  'wreck/f2': { pelvis: [-0.4989, 0.3126, -1.0331], head: [-0.151, 0.2625, -1.5134], forearm_L: [0.1157, 0.2816, -1.0313], hand_L: [0.2648, 0.1259, -1.2401], forearm_R: [-0.5519, 0.3936, -1.5115], hand_R: [-0.5006, 0.2718, -1.7604], shin_L: [-0.6568, 0.2144, -0.7538], foot_L: [-0.956, 0.2447, -0.4898], shin_R: [-0.8867, 0.296, -1.2567], foot_R: [-1.1385, 0.1832, -0.9696] },
  // The engineers as they fell before, on the same three points; `ENGINEER_MOVED` is asked for on top.
  'wreck/yah_a': { pelvis: [0.3197, 0.3063, -0.2835], head: [0.7146, 0.3299, -0.7897], forearm_L: [0.8981, 0.2589, -0.3576], hand_L: [1.0495, 0.1492, -0.5796], forearm_R: [0.2823, 0.4189, -0.7878], hand_R: [0.3965, 0.3376, -1.0584], shin_L: [0.1049, 0.2099, 0.0199], foot_L: [-0.2053, 0.225, 0.29], shin_R: [-0.1121, 0.2856, -0.4753], foot_R: [-0.3982, 0.17, -0.2056] },
  'wreck/yah_b': { pelvis: [-0.3732, 0.2866, 0.4713], head: [0.0461, 0.3102, -0.0587], forearm_L: [0.2151, 0.244, 0.3746], hand_L: [0.3552, 0.1425, 0.1693], forearm_R: [-0.3881, 0.3862, -0.0441], hand_R: [-0.2824, 0.3109, -0.2946], shin_L: [-0.6122, 0.1918, 0.7821], foot_L: [-0.9439, 0.208, 1.0709], shin_R: [-0.822, 0.257, 0.2818], foot_R: [-1.128, 0.1334, 0.5702] },
  'wreck/demo_a': { pelvis: [0.3164, 0.2863, 0.1808], head: [0.7313, 0.3098, -0.3441], forearm_L: [0.9004, 0.2436, 0.0863], hand_L: [1.0404, 0.1421, -0.119], forearm_R: [0.3001, 0.3863, -0.3306], hand_R: [0.4058, 0.3111, -0.5811], shin_L: [0.0811, 0.192, 0.4888], foot_L: [-0.2463, 0.208, 0.7739], shin_R: [-0.1279, 0.2576, -0.0078], foot_R: [-0.4299, 0.1356, 0.2768] },
  'wreck/demo_b': { pelvis: [-0.392, 0.3113, -0.2645], head: [-0.0021, 0.3349, -0.7661], forearm_L: [0.1851, 0.2627, -0.3336], hand_L: [0.3393, 0.151, -0.5597], forearm_R: [-0.4347, 0.427, -0.7672], hand_R: [-0.3184, 0.3442, -1.0427], shin_L: [-0.6017, 0.2144, 0.0377], foot_L: [-0.9076, 0.2293, 0.304], shin_R: [-0.8206, 0.2926, -0.4571], foot_R: [-1.1028, 0.1786, -0.1912] },
  // The Grenadiers, on their backs: legs 14 to 22 cm up, heads 10 to 12.
  'wreck/gre0': { pelvis: [-0.5724, 0.2032, 1.0022], head: [-1.3128, 0.2927, 1.0364], forearm_L: [-0.8914, 0.1941, 1.436], forearm_R: [-1.0362, 0.1881, 0.6267], shin_L: [-0.2917, 0.2229, 1.0534], foot_L: [0.1071, 0.2472, 0.9331], shin_R: [-0.4177, 0.2238, 0.6328], foot_R: [-0.1596, 0.2537, 0.3062] },
  'wreck/gre1': { pelvis: [0.5265, 0.1891, 0.0023], head: [-0.2491, 0.2828, 0.0373], forearm_L: [0.1827, 0.1868, 0.4195], forearm_R: [0.0381, 0.1803, -0.3573], shin_L: [0.8223, 0.2011, 0.0393], foot_L: [1.2456, 0.2269, -0.0883], shin_R: [0.6935, 0.2102, -0.3681], foot_R: [0.9675, 0.242, -0.7149] },
  'wreck/gre2': { pelvis: [-0.5717, 0.2147, -0.9979], head: [-1.2912, 0.3019, -0.964], forearm_L: [-0.8661, 0.1983, -0.5288], forearm_R: [-1.0326, 0.1912, -1.4125], shin_L: [-0.3005, 0.2334, -0.9441], foot_L: [0.0837, 0.2567, -1.06], shin_R: [-0.4235, 0.2346, -1.36], foot_R: [-0.1749, 0.2635, -1.6746] },
  // The Mortar Team, on their backs over their packs.
  'wreck/mtr_crew0': { pelvis: [0.0905, 0.2449, -0.4404], head: [-0.4955, 0.3635, -0.4268], forearm_L: [-0.3449, 0.2096, 0.0772], hand_L: [-0.2913, 0.1492, 0.3663], forearm_R: [-0.5694, 0.2682, -0.9127], hand_R: [-0.8478, 0.2181, -0.9331], shin_L: [0.4029, 0.2701, -0.384], foot_L: [0.7936, 0.2938, -0.5019], shin_R: [0.2642, 0.2787, -0.85], foot_R: [0.5157, 0.3079, -1.1683] },
  'wreck/mtr_crew1': { pelvis: [0.2628, 0.222, 0.4818], head: [-0.3496, 0.3353, 0.4979], forearm_L: [-0.1928, 0.1958, 0.9853], hand_L: [-0.1441, 0.1409, 1.2479], forearm_R: [-0.422, 0.248, 0.027], hand_R: [-0.6894, 0.1998, 0.0075], shin_L: [0.5896, 0.2499, 0.5203], foot_L: [1.0021, 0.275, 0.3959], shin_R: [0.449, 0.2557, 0.0734], foot_R: [0.7145, 0.2865, -0.2627] },
  'wreck/mtr_no3': { pelvis: [-0.2772, 0.2266, 0.9014], head: [-0.8736, 0.3401, 0.9165], forearm_L: [-0.7208, 0.1975, 1.4173], hand_L: [-0.6694, 0.1396, 1.6942], forearm_R: [-0.9463, 0.2515, 0.4308], hand_R: [-1.2183, 0.2025, 0.4109], shin_L: [0.04, 0.2533, 0.9452], foot_L: [0.4388, 0.2775, 0.8249], shin_R: [-0.0982, 0.2599, 0.4979], foot_R: [0.1586, 0.2897, 0.1729] },
  // The Anti-Tank Team: the gunner as he fell before, the spotter in the fall he was lent, before either went aside.
  'wreckAlt/at_fire': { pelvis: [0.1913, 0.2527, 0.3192], head: [0.5563, 0.2039, -0.1802], forearm_L: [0.8198, 0.2232, 0.31], hand_L: [0.9662, 0.0703, 0.105], forearm_R: [0.1479, 0.3301, -0.1733], hand_R: [0.1995, 0.2077, -0.4235], shin_L: [0.0184, 0.1525, 0.6057], foot_L: [-0.2979, 0.1845, 0.8848], shin_R: [-0.2107, 0.2322, 0.0936], foot_R: [-0.4769, 0.1131, 0.3972] },
  'wreckAlt/at_spot': { pelvis: [-0.3657, 0.1894, -0.32], head: [-0.8024, 0.263, 0.0598], forearm_L: [-0.3972, 0.081, 0.3364], hand_L: [-0.1957, 0.057, 0.5185], forearm_R: [-1.1345, 0.081, -0.2087], hand_R: [-1.3223, 0.0653, -0.0183], shin_L: [-0.1196, 0.1692, -0.5103], foot_L: [0.0708, 0.0991, -0.8685], shin_R: [-0.5075, 0.1431, -0.7304], foot_R: [-0.5391, 0.0971, -1.1361] },
  'wreckAlt/sar0': { pelvis: [-0.3116, 0.2859, 1.1874], head: [0.1312, 0.3217, 0.6137], forearm_L: [0.2038, 0.253, 1.0774], forearm_R: [-0.2615, 0.4071, 0.7671], shin_L: [-0.4557, 0.2629, 1.432], foot_L: [-0.7507, 0.2927, 1.6923], shin_R: [-0.6583, 0.3589, 0.9922], foot_R: [-0.9077, 0.2472, 1.2766] },
  'wreckAlt/sar1': { pelvis: [0.4884, 0.2859, 0.0874], head: [0.9312, 0.3217, -0.4863], forearm_L: [1.0038, 0.253, -0.0226], forearm_R: [0.5385, 0.4071, -0.3329], shin_L: [0.3443, 0.2629, 0.332], foot_L: [0.0493, 0.2927, 0.5923], shin_R: [0.1417, 0.3589, -0.1078], foot_R: [-0.1077, 0.2472, 0.1766] },
  'wreckAlt/sar2': { pelvis: [-0.6116, 0.286, -0.9126], head: [-0.1688, 0.3218, -1.4863], forearm_L: [-0.0962, 0.253, -1.0226], forearm_R: [-0.5615, 0.4071, -1.3329], shin_L: [-0.7557, 0.2629, -0.668], foot_L: [-1.0507, 0.2927, -0.4077], shin_R: [-0.9583, 0.359, -1.1078], foot_R: [-1.2077, 0.2473, -0.8234] },
};
/** Along the ground, m. The Sarim man: the most is an ankle, 40 mm. The Rifle Squad: 95 (an ankle), and the hand
 *  he flung out 177, since the arm that stood on it now lies along the ground. The engineers: 93 (an ankle, and a right hand).
 *  The Grenadiers: 68 (an elbow). */
const outlineMax = (man: string, joint: string): number => (man.startsWith('sar') ? 0.045 : man.startsWith('gre') ? 0.075 : joint === 'hand_R' ? 0.18 : 0.1);
/** What of him lies on the ground, WITHOUT the upgrade kit he may not wear: each of these within so much of it (m). The Sarim man
 *  read 0.142 (chest), 0.202 (hips), 0.174 and 0.238 (thighs), 0.188 (head), 0.069 and 0.234 (boots). The Rifle Squad's read 0.115
 *  to 0.142 (chest), 0.135 to 0.163 (hips), 0.068 to 0.186 (thighs) and 0.189 to 0.214 (right hand). His helmet lies on the kit's
 *  counterweight, so without it it is 24 mm up at most, and the stout man's hips are 17. The rest of him bridges between two that
 *  lie. The engineers read 0.148 to 0.156 (chest), 0.184 to 0.205 (hips), 0.089 to 0.222 (thighs) and 0.244 to 0.280 (right hand); their
 *  kit's goggles stand out further, so a bare helmet is 34 to 46 mm up. The Grenadiers, on their backs, read 0.101 to
 *  0.118 (head), 0.139 to 0.218 (boots) and 0.085 to 0.116 (forearms). The plate on their backs is a hump: they lie on it, on head, arms
 *  and heels, and what is between bridges, the seat 23 to 48 mm up and the stout man's head 38. The Mortar Team, on their backs too, read 0.186
 *  to 0.217 (head), 0.203 to 0.216 (boots) and 0.052 to 0.154 (hands). What they lie over is a pack, thicker than the plate: the seat stays 57 to 72 mm
 *  up (it read 45 to 57), the left thigh 61 to 79 (64 to 72) and the right 16 to 25 (91 to 101). The Anti-Tank Team's gunner read 0.066 (chest), 0.088
 *  (hips), 0.154 (right thigh) and 0.171 (right forearm); its spotter lies as the Mortar Team does, whose fall he has. */
const LIES_ON: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  // The radio man's hips read 46 mm over his chest rig, the observer's thighs 36 and 68. Neither man's upper arms are named.
  'observer_team.glb': { spine: 0.01, pelvis: 0.05, head: 0.01, thigh_L: 0.04, thigh_R: 0.075, shin_L: 0.01, shin_R: 0.01, foot_L: 0.01, foot_R: 0.01, forearm_L: 0.01, forearm_R: 0.01 },
  'sarim_rifles.glb': { spine: 0.01, pelvis: 0.01, head: 0.01, thigh_L: 0.01, thigh_R: 0.01, foot_L: 0.01, foot_R: 0.01, upperarm_L: 0.01, forearm_L: 0.01, forearm_R: 0.01 },
  'inf_squad.glb': { spine: 0.01, pelvis: 0.02, head: 0.025, thigh_L: 0.01, thigh_R: 0.01, shin_R: 0.01, foot_L: 0.01, foot_R: 0.01, forearm_R: 0.01, hand_L: 0.01, hand_R: 0.01 },
  'inf_grenadier.glb': { spine: 0.01, pelvis: 0.05, head: 0.04, foot_L: 0.01, foot_R: 0.01, forearm_L: 0.01, forearm_R: 0.01 },
  'mortar_team.glb': { spine: 0.01, pelvis: 0.075, head: 0.01, thigh_L: 0.082, thigh_R: 0.028, shin_R: 0.01, foot_L: 0.01, foot_R: 0.01, hand_L: 0.01, hand_R: 0.01 },
  'at_team.glb at_fire': { spine: 0.01, pelvis: 0.035, head: 0.01, thigh_L: 0.01, thigh_R: 0.025, shin_L: 0.03, shin_R: 0.01, foot_L: 0.01, foot_R: 0.01, forearm_L: 0.015, forearm_R: 0.01, hand_L: 0.01, hand_R: 0.01 },
  'at_team.glb at_spot': { spine: 0.01, pelvis: 0.06, head: 0.01, thigh_L: 0.075, thigh_R: 0.028, shin_L: 0.02, shin_R: 0.01, foot_L: 0.01, foot_R: 0.016, forearm_R: 0.015, hand_L: 0.01, hand_R: 0.01 },
  'demo_squad.glb': { spine: 0.012, pelvis: 0.02, head: 0.048, thigh_L: 0.01, thigh_R: 0.01, shin_L: 0.015, shin_R: 0.01, foot_L: 0.01, foot_R: 0.01, forearm_R: 0.01, hand_L: 0.01, hand_R: 0.01 },
  'yahalom_squad.glb': { spine: 0.01, pelvis: 0.02, head: 0.045, thigh_L: 0.01, thigh_R: 0.015, shin_L: 0.015, shin_R: 0.01, foot_L: 0.01, foot_R: 0.01, forearm_R: 0.01, hand_L: 0.01, hand_R: 0.01 },
};
/** The Sarim man's rifles went with him, along the ground (m), just clear of an arm that has come down: 85, 35 and 120 mm. The Rifle
 *  Squad's lie where the lead put them. */
const RIFLE_MOVED: Readonly<Record<string, readonly [number, number]>> = {
  'wreckAlt/sar0': [-0.0425, 0.0736],
  'wreckAlt/sar1': [-0.0303, -0.0175],
  'wreckAlt/sar2': [-0.12, 0],
};

/** One man of each pair that lay through each other comes to rest farther on, the way he falls (GH-2961): along the ground, m, he and his
 *  rifle alike. The man behind had his head in this man's shin and boot. */
const MAN_MOVED: Readonly<Record<string, readonly [number, number]>> = {
  'wreck/f1': [0.278, -0.034],
  'wreckAlt/sar1': [0.2725, -0.0992],
};
/** The engineers lay through each other for longer, and one alone would have had to go 0.47 m: both go on and part to the sides. Of the
 *  Combat Engineers one goes aside: demo_b's rifle stood through him, and flat the two would cross. Their
 *  rifles' places above have it in them already. */
const ENGINEER_MOVED: Readonly<Record<string, readonly [number, number]>> = {
  'wreck/yah_a': [-0.1, -0.38],
  'wreck/yah_b': [0.28, 0.18],
  'wreck/demo_a': [0, 0.18],
  // The first Grenadier's boot lay in the second's helmet.
  'wreck/gre0': [0, 0.14],
  // The Mortar Team fell through each other and into the tube standing between them: 1.8 m of outstretched arms a man, three men and a mortar.
  'wreck/mtr_crew0': [-0.32, -0.18],
  'wreck/mtr_crew1': [0.575, 0.35],
  'wreck/mtr_no3': [-0.61, 0.05],
  // The gunner's leg lay in the launcher he had dropped; the spotter fell into the gunner.
  'wreckAlt/at_fire': [0, -0.03],
  'wreckAlt/at_spot': [-0.38, -0.4],
};
/** On the way down the same two pairs still graze, for up to a third of a second with their legs in the air: the first man's triangles that
 *  touch the second, at the worst instant. It read 330 and 120. To clear that as well the Rifle Squad's man would have to go 0.40 m,
 *  and no way up to 0.40 m clears the Sarim man. Every other pair: none. */
const GRAZE_ON_THE_WAY: Readonly<Record<string, number>> = { 'fall f0 f1': 24, 'fallAlt sar0 sar1': 27 };
/** The Mortar Team starts on its feet, shoulder to shoulder at the tube, limbs through each other before anyone falls, and that start is not
 *  the rest's to change (`KEEP_S`): it is read from here (s), and from here to the end nobody touches anybody. It read 387, and stayed. */
const READ_FROM_S: Readonly<Record<string, number>> = { 'mortar_team.glb': 0.3 };
/** The mortar stands on between them; from here on (s) nobody goes through it. */
const MORTAR_FROM_S = 1;
/** So little that this much less is not enough (m): he would lie through another, or go through him more on the way down. */
const MOVED_TO_SPARE_M = 0.03;
/** How fast a dying man may be carried along the ground (m/s): a slow walk. Two of the Mortar Team went 0.6 m at 10 m/s. */
const STUMBLE_MAX_MS = 1;

/** A boot at rest: its lowest point off the ground at most this (m). It read 0.050 to 0.090. And nothing of a leg under it. */
const BOOT_OFF_GROUND_MAX_M = 0.01;
/** His head the same: it read 0.048 on his back. */
const HEAD_OFF_GROUND_MAX_M = 0.01;
const UNDER_GROUND_MAX_M = 0.001;

/** The hem of a headcloth: what hangs more than this below the head joint in the man's rest (m). */
const HEM_M = 0.15;
/** While his back is within this of upright (degrees), the hem hangs within this of straight down. On the head bone it read 63
 *  in `fall` and 80 in `fallAlt`, a board; standing idle it reads 22, held off by his chest. */
const UPRIGHT_DEG = 40;
const HEM_OFF_MAX_DEG: Readonly<Record<string, number>> = { fall: 40, fallAlt: 65 };
/** The fastest it swings (degrees a second). A head bone's board read 400 and 683; a jump of the solver, 4,700 to 8,600. */
const HEM_SPEED_MAX = 800;

/** The camera looks down at 30 degrees from one of four corners. In its picture a dropped rifle keeps `room` (`DEAD`) from every
 *  hand of another man, and no such hand lies ahead of the muzzle, within the rifle's own length and this far to either side
 *  (degrees): either way it read as a bar held out to the next man. */
const POINTS_AT_DEG = 40;
const CORNERS_DEG = [45, 135, 225, 315];

/** The ragdoll takes its start from the clip at 0.20 s: nothing may be let go before this. */
const EARLIEST_LET_GO_S = 0.3;
/** Out of his hands for this long, the rifle crosses nobody. */
const CLEAR_AFTER_S = 0.21;
/** The Anti-Tank Team's carbines hang where their chests go (GH-2955) and slide 7 to 281 mm in the hand all the way down, so for these two men the hand is on
 *  the rifle while it is this near to it (m): the most it is off before he lets go. */
const IN_HAND_M: Readonly<Record<string, number>> = { at_fire: 0.085, at_spot: 0.035 };
/** From here on (s) his rifle goes through no other man, still in his hand or not. Asked of the Anti-Tank Team, where it is what sends the spotter
 *  as far aside as he goes. */
const RIFLE_CLEAR_FROM_S: Readonly<Record<string, number>> = { 'at_team.glb': 0.5 };
/** From the firing hand to the nearest point of the rifle, the corpse at rest: well inside an arm's length. */
const HAND_GAP_MAX_M = 0.3;
/** Loose and in the air, the rifle is a falling body: its height bends by gravity and nothing else, its speed along the
 *  ground does not change (m/s^2; the reader's own second difference at 48 Hz is good to about 1). */
const GRAVITY = 9.81;
const GRAVITY_OFF_MAX = 1.5;
const DRIFT_MAX = 1.5;
/** So low the rifle is on the ground (m). The engineers' and the Grenadiers' come down 36 to 45 mm from one reading to the next, and
 *  while one stands on its muzzle the straight line between two keys lifts it 4.5 to 7 mm. */
const touchM = (file: string): number => ([...ENGINEERS, 'inf_grenadier.glb'].includes(file) ? 0.008 : 0.004);
/** The least a rifle measures from end to end as it lies (m): the engineers' carbine reads 0.67 to 0.72, without its kit. */
const rifleM = (file: string): number => (ENGINEERS.includes(file) ? 0.6 : 0.7);
/** What a rifle with an end on the ground may gain downward beyond gravity (m/s^2): the reader's error and nothing for the
 *  pass. An even turn with its height made to follow the ground read 35 to 78 here, 4.6 to 9.0 g. */
const PULL_ON_GROUND_MAX = 1.5;
/** Of its spin, what may change between two 96ths of a second in the air (degrees a second). */
const SPIN_OFF_MAX = 20;
/** The way it may still go once it lies flat (m). It read 0.14 to 0.21. */
const SLIDE_FLAT_MAX_M = 0.03;
/** A hand going slack changes the rifle's speed by at most this (m/s). A clip that threw it read 4.4 to 4.6. */
const JOLT_MAX_MS = 2.5;
/** Of the lying rifle seen from above, how much may be the inside of an open sculpt. */
const OPEN_MAX = 0.3;
/** Between the last frame of the fall and the corpse. */
const SAME_M = 0.0001;

/** The rifle without the scraps of cloth a sculpt left on it: what lies within 6 cm of its long line (the line its own
 *  vertices spread along most, by power iteration). */
function steel(points: readonly V3[]): V3[] {
  const c = [0, 1, 2].map((k) => points.reduce((a, p) => a + p[k], 0) / points.length) as V3;
  let d: V3 = [1, 0.1, 0.7];
  for (let i = 0; i < 100; i++) {
    const n: V3 = [0, 0, 0];
    for (const p of points) {
      const q = sub(p, c);
      const along = q[0] * d[0] + q[1] * d[1] + q[2] * d[2];
      for (let k = 0; k < 3; k++) n[k] += along * q[k];
    }
    const l = len(n);
    d = [n[0] / l, n[1] / l, n[2] / l];
  }
  return points.filter((p) => { const q = sub(p, c); const u = q[0] * d[0] + q[1] * d[1] + q[2] * d[2]; return len(sub(q, [d[0] * u, d[1] * u, d[2] * u])) < 0.06; });
}

/** What stands on the ground and is nobody's: the mortar's faces, by the bone they ride, or the Anti-Tank Team's launcher, which hangs on
 *  its gunner's bones. Empty for a team without one. */
function standing(rig: Rig, mesh: PosedMesh): Uint32Array {
  const faces: number[] = [];
  let base = 0;
  for (const n of rig.skinNode) for (const p of n.getMesh()?.listPrimitives() ?? []) {
    const index = p.getIndices()!.getArray()!;
    for (let i = 0; i < index.length; i += 3) if (n.getName() === 'launcher' || mesh.dominant[base + index[i]].getName() === 'prop') faces.push(base + index[i], base + index[i + 1], base + index[i + 2]);
    base += p.getAttribute('POSITION')!.getCount();
  }
  return Uint32Array.from(faces);
}

const mergedTris = (mesh: PosedMesh, keep: (p: PosedMesh['pieces'][number]) => boolean): Uint32Array => Uint32Array.from(mesh.pieces.filter(keep).flatMap((p) => Array.from(p.tris)));

for (const team of DEAD) {
  describe(`${team.file}: a dead man's rifle (GH-2961)`, () => {
    let doc: Document;
    let rig: Rig;
    let mesh: PosedMesh;
    beforeAll(async () => {
      doc = await REST_IO().read(`${MESHES}${team.file}`);
      rig = new Rig(doc);
      mesh = new PosedMesh(rig, team.men);
    });
    const tracks = (clip: string): ReturnType<typeof tracksOf> => tracksOf(doc.getRoot().listAnimations().find((a) => a.getName() === clip)!);

    /** The vertices drawn in a pose: what hangs on a bone shrunk to nothing is a point in the air. */
    const drawn = (pose: ReturnType<Rig['sample']>, vs: readonly number[]): number[] => {
      const shown = new Map(Array.from(new Set(vs.map((v) => mesh.dominant[v])), (bone) => [bone, rig.worldOf(bone, pose).s > 1e-3]));
      return vs.filter((v) => shown.get(mesh.dominant[v]));
    };

    /** The last key at which the rifle is in his hand to 30 mm. The LAST: for one frame of the impact the Mortar Team's fist, as it shipped, is 50 mm
     *  off the grip and back. */
    const inHand = (tr: ReturnType<typeof tracksOf>, man: string, t: number): V3[] => {
      const w = rig.worlds(rig.sample(tr, t));
      const rel = compose(invert(w(`${man}_${team.hand}`)), w(`${man}_weapon`));
      return [apply(rel, [0, 0, 0]), apply(rel, [0.3, 0, 0]), apply(rel, [0, 0.3, 0])];
    };
    const handGap = (tr: ReturnType<typeof tracksOf>, man: string, t: number): number => {
      const pos = mesh.positions(rig.sample(tr, t));
      const gun = Array.from(new Set(mesh.pieces.filter((p) => p.man === man && p.weapon).flatMap((p) => Array.from(p.verts))));
      return handVerts(rig, mesh, man, team.hand).reduce((m, h) => gun.reduce((n, g) => Math.min(n, Math.hypot(pos[h * 3] - pos[g * 3], pos[h * 3 + 1] - pos[g * 3 + 1], pos[h * 3 + 2] - pos[g * 3 + 2])), m), Infinity);
    };
    const letGo = (clip: string, man: string): number => {
      const tr = tracks(clip);
      const at = (t: number): V3[] => inHand(tr, man, t);
      const times = denseTimes(tr, 48);
      const held = at(times[0]);
      const near = IN_HAND_M[man];
      const i = times.map((t) => (near === undefined ? at(t).every((p, k) => len(sub(p, held[k])) <= 0.03) : handGap(tr, man, t) <= near)).lastIndexOf(true);
      return i === times.length - 1 ? Infinity : times[i];
    };

    for (const [fall, corpse, air] of team.falls) {
      it(`${fall}: he lets go, after the ragdoll's start and before the end`, () => {
        const declared = (doc.getRoot().listScenes()[0].getExtras().rl_rest as { letGoS: Record<string, number> }).letGoS;
        for (const man of team.men) {
          const t = letGo(fall, man);
          expect.soft(t, `${man}: never lets go`).toBeLessThan(clipRange(tracks(fall))[1] - 0.5);
          expect.soft(t, `${man}: lets go at ${t.toFixed(2)} s`).toBeGreaterThan(EARLIEST_LET_GO_S);
          // `mesh_hold_station.test.ts` stops asking for his fist on the grip at the moment the FILE names, so the file must
          // name the moment the clip shows (the 30 mm of `letGo` take a loose rifle up to two 48ths of a second).
          const named = declared[`${fall}/${man}`];
          expect.soft(t - named, `${man}: lets go at ${t.toFixed(3)} s, the file says ${named}`).toBeGreaterThan(-1 / 48);
          expect.soft(t - named, `${man}: lets go at ${t.toFixed(3)} s, the file says ${named}`).toBeLessThan(3 / 48);
        }
      }, 60_000);

      it(`${fall}: once out of his hands the rifle crosses nobody`, () => {
        const tr = tracks(fall);
        const men = mergedTris(mesh, (p) => !p.weapon);
        const loose = team.men.map((man) => ({ man, from: letGo(fall, man) + CLEAR_AFTER_S, tris: mergedTris(mesh, (p) => p.weapon && p.man === man) }));
        let read = 0;
        for (const t of denseTimes(tr, 48)) {
          if (!loose.some((l) => t >= l.from)) continue;
          const pos = mesh.positions(rig.sample(tr, t));
          for (const l of loose) {
            if (t < l.from) continue;
            read++;
            expect.soft(crossings(pos, l.tris, pos, men), `${l.man}'s rifle at ${t.toFixed(3)} s: triangles through a man`).toBe(0);
          }
        }
        expect(read, 'instants read').toBeGreaterThan(team.men.length * 20);
      }, 120_000);

      it(`${fall}: the rifle leaves a slack hand, and nothing but its weight ever pulls it down`, () => {
        const tr = tracks(fall);
        const declared = (doc.getRoot().listScenes()[0].getExtras().rl_rest as { letGoS: Record<string, number> }).letGoS;
        let inAir = 0;
        for (const man of team.men) {
          const gun = Array.from(new Set(mesh.pieces.filter((p) => p.man === man && p.weapon && p.mesh === 'weapon').flatMap((p) => Array.from(p.verts))));
          // What touches the ground first may be a part of his kit on the rifle.
          const carried = Array.from(new Set(mesh.pieces.filter((p) => p.man === man && p.weapon).flatMap((p) => Array.from(p.verts))));
          // The moment the file names; the test above holds it to the moment the clip shows.
          const go = declared[`${fall}/${man}`];
          const bone = rig.node(`${man}_weapon`);
          // From a 24th of a second before he lets go to the end, by 96ths: the eighth is the moment itself.
          const at = Array.from({ length: Math.round((clipRange(tr)[1] - go) * 96) + 5 }, (_, i) => {
            const t = Math.min(clipRange(tr)[1], go + (i - 4) / 96);
            const pose = rig.sample(tr, t);
            const pos = mesh.positions(pose);
            const c: V3 = [0, 1, 2].map((k) => gun.reduce((a, v) => a + pos[v * 3 + k], 0) / gun.length) as V3;
            return { t, c, q: rig.worldOf(bone, pose).r, low: Math.min(...carried.map((v) => pos[v * 3 + 1])) };
          });
          const GO = 4;
          const speed = (i: number, j: number): V3 => sub(at[j].c, at[i].c).map((d) => (d * 96) / (j - i)) as V3;
          // Its speed in the last 24th of a second in his hand against the first 48th out of it. The ground may stop it at once, and
          // that is no fault of the hand's: up and down only a rifle still in the air is asked.
          const jolt = sub(speed(GO, GO + 2), speed(0, GO));
          const free = at[GO + 2].low > 0.004;
          if (free) inAir++;
          expect.soft(free ? len(jolt) : Math.hypot(jolt[0], jolt[2]), `${man}: the jolt as he lets go, m/s`).toBeLessThan(JOLT_MAX_MS);
          const touched = at.findIndex((x, i) => i > GO && x.low < touchM(team.file));
          expect(touched, `${man}: the rifle never reaches the ground`).toBeGreaterThan(0);
          let read = 0;
          for (let i = GO + 2; i + 2 < at.length; i++) {
            const a = [0, 1, 2].map((k) => (at[i + 2].c[k] - 2 * at[i].c[k] + at[i - 2].c[k]) * 48 * 48) as V3;
            read++;
            // The ground pushes; it never pulls. So down it gains at most what falling gives it, touching or not.
            expect.soft(-a[1], `${man} at ${at[i].t.toFixed(3)} s: pulled down, m/s^2`).toBeLessThan(GRAVITY + (i + 2 < touched ? GRAVITY_OFF_MAX : PULL_ON_GROUND_MAX));
            if (i + 2 >= touched) continue;
            expect.soft(-a[1], `${man} at ${at[i].t.toFixed(3)} s: held up with nothing under it, m/s^2`).toBeGreaterThan(GRAVITY - GRAVITY_OFF_MAX);
            expect.soft(Math.hypot(a[0], a[2]), `${man} at ${at[i].t.toFixed(3)} s: pushed along with nothing touching it, m/s^2`).toBeLessThan(DRIFT_MAX);
          }
          expect(read, `${man}: instants read`).toBeGreaterThan(30);
          // In the air its spin does not change either.
          const turn = (i: number): number => { const [p, q] = [at[i].q, at[i + 1].q]; return ((2 * Math.acos(Math.min(1, Math.abs(p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3])))) * 180 * 96) / Math.PI; };
          for (let i = GO + 1; i + 1 < touched - 1; i++) expect.soft(Math.abs(turn(i) - turn(GO)), `${man} at ${at[i].t.toFixed(3)} s: its spin changes in the air, degrees a second`).toBeLessThan(SPIN_OFF_MAX);
          // Flat on the ground it has spent its speed: it does not slide on as if on ice.
          const last = at[at.length - 1];
          const flat = at.findIndex((x, i) => i > GO && 2 * Math.acos(Math.min(1, Math.abs(x.q[0] * last.q[0] + x.q[1] * last.q[1] + x.q[2] * last.q[2] + x.q[3] * last.q[3]))) < 0.02);
          expect.soft(Math.hypot(last.c[0] - at[flat].c[0], last.c[2] - at[flat].c[2]), `${man}: slides on once it lies flat, m`).toBeLessThan(SLIDE_FLAT_MAX_M);
          expect.soft(at[flat].t, `${man}: lies flat only at ${at[flat].t.toFixed(2)} s`).toBeLessThan(last.t - 0.1);
        }
        expect(inAir, 'men whose rifle leaves the hand in the air').toBe(air);
      });

      it(`${corpse}: no man lies through another, nor through another's rifle`, () => {
        // Every triangle of a man, with every part of the upgrade kit on him and his rifle: more than he ever wears at once.
        const pos = mesh.positions(rig.sample(tracks(corpse), clipRange(tracks(corpse))[0]));
        const of = (man: string): Uint32Array => mergedTris(mesh, (p) => p.man === man);
        for (const [i, a] of team.men.entries()) {
          expect(of(a).length, `${a}: triangles`).toBeGreaterThan(3000);
          for (const b of team.men.slice(i + 1)) expect.soft(crossings(pos, of(a), pos, of(b)), `triangles of ${a} through ${b}`).toBe(0);
        }
      });

      it(`${fall}: on the way down no man goes through another, but for the grazes named above, and none goes on farther than that takes`, () => {
        const tr = tracks(fall);
        const times = denseTimes(tr, 48).filter((t) => t >= (READ_FROM_S[team.file] ?? 0));
        const poses = times.map((t) => rig.sample(tr, t));
        const at = poses.map((p) => mesh.positions(p));
        const of = team.men.map((man) => mergedTris(mesh, (p) => !p.weapon && p.man === man));
        const pairs = team.men.flatMap((_, i) => team.men.slice(i + 1).map((__, k) => [i, i + 1 + k] as const));
        const worstOf = (all: readonly Float32Array[], [i, j]: readonly [number, number]): number => all.reduce((m, pos) => Math.max(m, crossings(pos, of[i], pos, of[j])), 0);
        const worst = new Map(pairs.map((pair) => [pair, worstOf(at, pair)]));
        expect(worst.size, 'pairs read').toBe((team.men.length * (team.men.length - 1)) / 2);
        for (const [[i, j], n] of worst) {
          const pair = `${fall} ${team.men[i]} ${team.men[j]}`;
          expect.soft(n, `${pair}: triangles of the first through the second, at the worst instant`).toBe(GRAZE_ON_THE_WAY[pair] ?? 0);
        }
        // Of the rifles as well, where that is asked: the instants at which a man's goes through somebody else.
        const guns = team.men.map((man) => mergedTris(mesh, (p) => p.weapon && p.man === man));
        const clearFrom = times.findIndex((t) => t >= (RIFLE_CLEAR_FROM_S[team.file] ?? Infinity));
        const rifleHits = (all: readonly Float32Array[], k: number): number => (clearFrom < 0 ? 0 : all.slice(clearFrom).filter((pos) => team.men.some((_, j) => j !== k && crossings(pos, guns[k], pos, of[j]) > 0)).length);
        for (const [k, man] of team.men.entries()) expect.soft(rifleHits(at, k), `${man}'s rifle: instants at which it goes through another man`).toBe(0);
        // One who falls beside the mortar stays out of it too, from the collapse on.
        const prop = standing(rig, mesh);
        const falls = times.findIndex((t) => t >= MORTAR_FROM_S);
        for (const [k, man] of team.men.entries()) {
          const by = MAN_MOVED[`${corpse}/${man}`] ?? ENGINEER_MOVED[`${corpse}/${man}`];
          if (!by) continue;
          // Back along his own way, by that share of it at every instant.
          const root = poses.map((p) => rig.worldOf(rig.node(`${man}_root`), p).t);
          const share = MOVED_TO_SPARE_M / Math.hypot(by[0], by[1]);
          const his = new Set(mergedTris(mesh, (p) => p.man === man && p.mesh !== 'launcher'));
          const body = mergedTris(mesh, (p) => !p.weapon && p.man === man && p.mesh !== 'launcher');
          const less = at.map((pos, i) => {
            const out = new Float32Array(pos);
            for (const v of his) { out[v * 3] -= (root[i][0] - root[0][0]) * share; out[v * 3 + 2] -= (root[i][2] - root[0][2]) * share; }
            return out;
          });
          const end = less[less.length - 1];
          const lies = crossings(end, mergedTris(mesh, (p) => p.man === man), end, mergedTris(mesh, (p) => p.man !== man));
          // A pair that grazes anyway may graze a triangle more or less wherever he stops, and says nothing: only one that is clear does.
          const more = rifleHits(less, k) > 0 || pairs.filter((pair) => pair.includes(k)).some((pair) => worst.get(pair) === 0 && worstOf(less, pair) > 0) || (prop.length > 0 && less.slice(falls).some((pos) => crossings(pos, body, pos, prop) > 0));
          expect.soft(lies > 0 || more, `${man} could stop ${MOVED_TO_SPARE_M} m short: he lies through nobody (${lies}) and touches nobody new`).toBe(true);
        }
      }, 120_000);

      it(`${fall}: nobody is carried off faster than a man stumbles`, () => {
        // The falls are baked with the hips over one spot, so all of the root's way along the ground is the pass's own.
        const tr = tracks(fall);
        const [t0, t1] = clipRange(tr);
        const n = Math.round((t1 - t0) * 96);
        expect(n, 'steps read').toBeGreaterThan(100);
        for (const man of team.men) {
          const at = Array.from({ length: n + 1 }, (_, i) => rig.worldOf(rig.node(`${man}_root`), rig.sample(tr, t0 + ((t1 - t0) * i) / n)).t);
          const top = at.slice(1).reduce((m, p, i) => Math.max(m, (Math.hypot(p[0] - at[i][0], p[2] - at[i][2]) * n) / (t1 - t0)), 0);
          expect.soft(top, `${man}: his fastest along the ground, m/s`).toBeLessThan(STUMBLE_MAX_MS);
        }
      });

      it(`${corpse}: every rifle lies where its sheet shows it, but for the moves named above`, () => {
        // Three points of the rifle's bone: its place and its turn. Read off the file of the approved pictures.
        const w = rig.worlds(rig.sample(tracks(corpse), clipRange(tracks(corpse))[0]));
        for (const man of team.men) {
          const at = w(`${man}_weapon`);
          const [rx, rz] = RIFLE_MOVED[`${corpse}/${man}`] ?? [0, 0];
          const [mx, mz] = MAN_MOVED[`${corpse}/${man}`] ?? [0, 0];
          const [dx, dz] = [rx + mx, rz + mz];
          const was = APPROVED[`${corpse}/${man}`].map(([x, y, z]) => [x + dx, y, z + dz]);
          ([[0, 0, 0], [0.3, 0, 0], [0, 0.3, 0]] as const).forEach((p, i) => {
            const now = apply(at, p as unknown as V3);
            expect.soft(len(sub(now, was[i] as unknown as V3)), `${man}'s rifle, point ${i}: ${now.map((x) => x.toFixed(4)).join(', ')}`).toBeLessThan(0.0005);
          });
        }
      });

      it.runIf((team.laid as readonly string[]).includes(corpse))(`${corpse}: his boots and his head lie on the ground, and nothing else moved for it`, () => {
        const pose = rig.sample(tracks(corpse), clipRange(tracks(corpse))[0]);
        const w = rig.worlds(pose);
        const pos = mesh.positions(pose);
        for (const man of team.men) {
          for (const [joint, was] of [...Object.entries(APPROVED_BODY[`${corpse}/${man}`]), ...Object.entries(LAID[`${corpse}/${man}`])]) {
            const now = w(`${man}_${joint}`).t;
            expect.soft(len(sub(now, was as unknown as V3)), `${man}_${joint}: ${now.map((x) => x.toFixed(4)).join(', ')}`).toBeLessThan(0.0005);
          }
          const low = (bones: readonly string[]): number => {
              const mine = new Set(bones.map((b) => `${man}_${b}`));
              const vs = mesh.pieces.filter((p) => p.man === man && !p.weapon).flatMap((p) => Array.from(p.verts).filter((v) => mine.has(mesh.dominant[v].getName())));
              expect(vs.length, `${man}: vertices of ${bones.join()}`).toBeGreaterThan(50);
              return Math.min(...vs.map((v) => pos[v * 3 + 1]));
          };
          expect.soft(Math.abs(low(['head'])), `${man}: his head off the ground, m`).toBeLessThan(HEAD_OFF_GROUND_MAX_M);
          for (const side of ['L', 'R']) {
            expect.soft(low([`foot_${side}`]), `${man}: his ${side} boot off the ground, m`).toBeLessThan(BOOT_OFF_GROUND_MAX_M);
            expect.soft(low([`thigh_${side}`, `shin_${side}`, `foot_${side}`]), `${man}: his ${side} leg under the ground, m`).toBeGreaterThan(-UNDER_GROUND_MAX_M);
          }
        }
      });

      it.runIf((team.prone as readonly string[]).includes(corpse))(`${corpse}: a man on his face lies on the ground, in the outline that was approved`, () => {
        const pose = rig.sample(tracks(corpse), clipRange(tracks(corpse))[0]);
        const w = rig.worlds(pose);
        const pos = mesh.positions(pose);
        for (const man of team.men) {
          const [dx, dz] = MAN_MOVED[`${corpse}/${man}`] ?? ENGINEER_MOVED[`${corpse}/${man}`] ?? [0, 0];
          for (const [joint, was] of Object.entries(PRONE_OUTLINE[`${corpse}/${man}`])) {
            const now = w(`${man}_${joint}`).t;
            expect.soft(Math.hypot(now[0] - was[0] - dx, now[2] - was[2] - dz), `${man}_${joint} along the ground, m`).toBeLessThan(outlineMax(man, joint));
          }
          const mine = Array.from(new Set(mesh.pieces.filter((p) => p.man === man && !p.weapon).flatMap((p) => Array.from(p.verts))));
          const body = Array.from(new Set(mesh.pieces.filter((p) => p.man === man && !p.weapon && !p.mesh.startsWith('kit_')).flatMap((p) => Array.from(p.verts))));
          for (const [bone, most] of Object.entries(LIES_ON[`${team.file} ${man}`] ?? LIES_ON[team.file])) {
            const vs = body.filter((v) => mesh.dominant[v].getName() === `${man}_${bone}`);
            expect(vs.length, `${man}: vertices of ${bone}`).toBeGreaterThan(50);
            expect.soft(Math.min(...vs.map((v) => pos[v * 3 + 1])), `${man}: his ${bone} off the ground, m`).toBeLessThan(most);
          }
          expect.soft(Math.min(...drawn(pose, mine).map((v) => pos[v * 3 + 1])), `${man}: under the ground, m`).toBeGreaterThan(-UNDER_GROUND_MAX_M);
        }
      });

      it.runIf((team.laid as readonly string[]).includes(corpse))(`${fall}: his legs and head never go under the ground from the collapse on`, () => {
        const tr = tracks(fall);
        const limbs = Array.from(new Set(mesh.pieces.filter((p) => !p.weapon).flatMap((p) => Array.from(p.verts).filter((v) => /_((thigh|shin|foot)_[LR]|head)$/.test(mesh.dominant[v].getName())))));
        const [, end] = clipRange(tr);
        for (const t of denseTimes(tr, 96).filter((x) => x > end - 1)) {
          const pos = mesh.positions(rig.sample(tr, t));
          expect.soft(Math.min(...limbs.map((v) => pos[v * 3 + 1])), `at ${t.toFixed(3)} s: a leg or his head under the ground, m`).toBeGreaterThan(-0.002);
        }
      });

      it.runIf((team.prone as readonly string[]).includes(corpse))(`${fall}: nothing of him, or of what he wears, goes under the ground from the collapse on`, () => {
        const tr = tracks(fall);
        const all = Array.from(new Set(mesh.pieces.filter((p) => !p.weapon).flatMap((p) => Array.from(p.verts))));
        const [, end] = clipRange(tr);
        for (const t of denseTimes(tr, 96).filter((x) => x > end - 1)) {
          const pose = rig.sample(tr, t);
          const pos = mesh.positions(pose);
          expect.soft(drawn(pose, all).reduce((m, v) => Math.min(m, pos[v * 3 + 1]), Infinity), `at ${t.toFixed(3)} s: under the ground, m`).toBeGreaterThan(-0.002);
        }
      });

      it.runIf(team.cloth)(`${fall}: his headcloth hangs, and comes to lie on him`, () => {
        const tr = tracks(fall);
        const bind = mesh.positions(new Map(rig.rest));
        for (const man of team.men) {
          const y = rig.restWorld.get(rig.node(`${man}_head`))!.t[1];
          // By where it hangs in the rest, never by the bone that carries it: so a file whose cloth is on the head bone is read too.
          const cloth = Array.from(new Set(mesh.pieces.filter((p) => p.man === man && p.mesh === 'keffiyeh').flatMap((p) => Array.from(p.verts))));
          const hem = cloth.filter((v) => bind[v * 3 + 1] < y - HEM_M);
          expect(hem.length, `${man}: vertices of the hem`).toBeGreaterThan(20);
          const spineRest = rig.restWorld.get(rig.node(`${man}_spine`))!;
          const upInSpine = apply({ ...invert(spineRest), t: [0, 0, 0] }, [0, 1, 0]);
          let read = 0;
          let was: V3 | null = null;
          for (const t of denseTimes(tr, 96)) {
            const w = rig.worlds(rig.sample(tr, t));
            const pos = mesh.positions(rig.sample(tr, t));
            const head = w(`${man}_head`).t;
            const d = sub([0, 1, 2].map((k) => hem.reduce((a, v) => a + pos[v * 3 + k], 0) / hem.length) as V3, head);
            const dir = d.map((x) => x / len(d)) as V3;
            const deg = (c: number): number => (Math.acos(Math.max(-1, Math.min(1, c))) * 180) / Math.PI;
            if (deg(apply({ ...w(`${man}_spine`), t: [0, 0, 0] }, upInSpine)[1]) < UPRIGHT_DEG) {
              read++;
              expect.soft(deg(-dir[1]), `${man} at ${t.toFixed(3)} s: the hem, degrees from hanging`).toBeLessThan(HEM_OFF_MAX_DEG[fall]);
            }
            if (was) expect.soft(deg(dir[0] * was[0] + dir[1] * was[1] + dir[2] * was[2]) * 96, `${man} at ${t.toFixed(3)} s: the hem's swing, degrees a second`).toBeLessThan(HEM_SPEED_MAX);
            was = dir;
            expect.soft(Math.min(...cloth.map((v) => pos[v * 3 + 1])), `${man} at ${t.toFixed(3)} s: his headcloth under the ground, m`).toBeGreaterThan(-UNDER_GROUND_MAX_M);
          }
          expect(read, `${man}: instants read with his back upright`).toBeGreaterThan(80);
        }
      }, 120_000);

      it(`${corpse}: the rifle lies beside his firing hand, and the fall ends exactly there`, () => {
        const end = mesh.positions(rig.sample(tracks(fall), clipRange(tracks(fall))[1]));
        const rest = mesh.positions(rig.sample(tracks(corpse), clipRange(tracks(corpse))[0]));
        let worst = 0;
        for (let i = 0; i < end.length; i++) worst = Math.max(worst, Math.abs(end[i] - rest[i]));
        expect.soft(worst, `${fall}'s last frame against ${corpse}, m`).toBeLessThan(SAME_M);
        const at = (v: number): V3 => [rest[v * 3], rest[v * 3 + 1], rest[v * 3 + 2]];
        for (const man of team.men) {
          const weapon = mesh.pieces.filter((p) => p.man === man && p.weapon && p.mesh === 'weapon');
          const gun = steel(Array.from(new Set(weapon.flatMap((p) => Array.from(p.verts)))).map(at));
          expect(handVerts(rig, mesh, man, team.support).length, `${man}: support hand vertices`).toBeGreaterThan(20);
          expect(gun.length, `${man}: rifle vertices`).toBeGreaterThan(100);
          const to = (other: string, hand: string): number => {
            let gap = Infinity;
            for (const h of handVerts(rig, mesh, other, hand).map(at)) for (const g of gun) gap = Math.min(gap, len(sub(h, g)));
            return gap;
          };
          const gap = to(man, team.hand);
          // Either hand of another man: on the first build a rifle lay at the next man's support hand.
          for (const other of team.men) {
            if (other === man) continue;
            for (const hand of [team.hand, team.support]) expect.soft(to(other, hand), `${man}'s rifle lies nearer ${other}'s ${hand} (his own: ${gap.toFixed(3)} m)`).toBeGreaterThan(gap);
          }
          // The rifle's line on the ground, and its two ends: the muzzle is the end he holds out from his grip when he fires.
          const firing = mesh.positions(rig.sample(tracks('fire'), 0));
          const from = (v: number): V3 => [firing[v * 3], firing[v * 3 + 1], firing[v * 3 + 2]];
          const grip = handVerts(rig, mesh, man, team.hand).map(from).reduce((a, h, _, l) => [a[0] + h[0] / l.length, a[1] + h[1] / l.length, a[2] + h[2] / l.length] as V3, [0, 0, 0] as V3);
          const tip = at(Array.from(new Set(weapon.flatMap((p) => Array.from(p.verts)))).reduce((a, v) => (len(sub(from(v), grip)) > len(sub(from(a), grip)) ? v : a)));
          const mid = gun.reduce((a, g) => [a[0] + g[0] / gun.length, a[1] + g[1] / gun.length, a[2] + g[2] / gun.length] as V3, [0, 0, 0] as V3);
          const [xx, xz, zz] = gun.reduce(([a, b, c], g) => { const x = g[0] - mid[0], z = g[2] - mid[2]; return [a + x * x, b + x * z, c + z * z]; }, [0, 0, 0]);
          const heading = Math.atan2(2 * xz, xx - zz) / 2;
          const along = gun.map((g) => (g[0] - mid[0]) * Math.cos(heading) + (g[2] - mid[2]) * Math.sin(heading));
          const [lo, hi] = [Math.min(...along), Math.max(...along)];
          const [muzzleAt, points] = (tip[0] - mid[0]) * Math.cos(heading) + (tip[2] - mid[2]) * Math.sin(heading) > 0 ? [hi, heading] : [lo, heading + Math.PI];
          const muzzle = [mid[0] + muzzleAt * Math.cos(heading), mid[2] + muzzleAt * Math.sin(heading)];
          expect(hi - lo, `${man}: his rifle's length, m`).toBeGreaterThan(rifleM(team.file));
          for (const other of team.men) {
            if (other === man) continue;
            for (const side of [team.hand, team.support]) {
              const hand = handVerts(rig, mesh, other, side).map(at);
              for (const deg of CORNERS_DEG) {
                const c = (deg * Math.PI) / 180;
                const seen = (p: V3): readonly [number, number] => [p[2] * Math.cos(c) - p[0] * Math.sin(c), p[1] * Math.cos(Math.PI / 6) - (p[0] * Math.cos(c) + p[2] * Math.sin(c)) * Math.sin(Math.PI / 6)];
                const flat = hand.map(seen);
                const room = Math.min(...gun.map(seen).map(([x, y]) => Math.min(...flat.map((h) => Math.hypot(h[0] - x, h[1] - y)))));
                expect.soft(room, `${man}'s rifle to ${other}'s ${side} in the picture from ${deg} degrees, m`).toBeGreaterThan(team.room);
              }
              const off = Math.min(...hand.filter((h) => Math.hypot(h[0] - muzzle[0], h[2] - muzzle[1]) < hi - lo).map((h) => {
                const turn = Math.atan2(h[2] - muzzle[1], h[0] - muzzle[0]) - points;
                return (Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) * 180) / Math.PI;
              }));
              expect.soft(off, `${man}'s rifle points at ${other}'s ${side}, degrees off`).toBeGreaterThan(POINTS_AT_DEG);
            }
          }
          expect.soft(openFromAbove(weapon.flatMap((p) => Array.from(p.tris, at))), `${man}: his rifle lies open side up`).toBeLessThan(OPEN_MAX);
          expect.soft(gap, `${man}: his hand to the rifle, m`).toBeLessThan(HAND_GAP_MAX_M);
          // And not still in it: a rifle that never left his hand reads 0 here.
          expect.soft(gap, `${man}: the rifle is still in his hand`).toBeGreaterThan(0.02);
        }
      }, 120_000);
    }

    it('his weapon has no bone below it: the ragdoll drops what the trunk carries only while it is a leaf', () => {
      for (const man of team.men) expect.soft(rig.node(`${man}_weapon`).listChildren().map((n) => n.getName()), `${man}_weapon`).toEqual([]);
    });

    it.runIf(team.fronts.length > 0)('what he wears in front gives way in his death clips only, on bones the ragdoll takes for no body', () => {
      const dead = new Set<string>(team.falls.flatMap(([fall, corpse]) => [fall, corpse]));
      for (const man of team.men) {
        for (const [name, on] of team.fronts) {
          const bone = rig.node(`${man}_${name}`);
          expect.soft(bone.listChildren(), `${man}_${name}: children`).toHaveLength(0);
          expect.soft(bone.getParentNode()?.getName()).toBe(`${man}_${on}`);
          for (const anim of doc.getRoot().listAnimations()) {
            const moves = anim.listChannels().some((c) => c.getTargetNode() === bone);
            expect.soft(moves, `${anim.getName()} moves ${man}_${name}`).toBe(dead.has(anim.getName()));
          }
        }
      }
    });

    it.runIf(team.cloth)('a living man\'s headcloth moves with his head, as it did before it had a bone', () => {
      const dead = new Set<string>(team.falls.flatMap(([fall, corpse]) => [fall, corpse]));
      const living = doc.getRoot().listAnimations().map((a) => a.getName()).filter((c) => !dead.has(c));
      expect(living.length, 'living clips').toBeGreaterThan(8);
      for (const clip of living) {
        const tr = tracks(clip);
        for (const man of team.men) {
          for (const path of ['translation', 'rotation', 'scale']) {
            const [head, cloth] = [tr.get(`${man}_head.${path}`)!, tr.get(`${man}_cloth.${path}`)!];
            expect.soft([...cloth.times], `${clip} ${man} ${path}: times`).toEqual([...head.times]);
            expect.soft([...cloth.values], `${clip} ${man} ${path}: values`).toEqual([...head.values]);
          }
        }
      }
      // And it is no parent: a bone with a child is a body of the ragdoll's, and a bone under the head would make the head one.
      for (const man of team.men) {
        expect.soft(rig.node(`${man}_cloth`).listChildren()).toHaveLength(0);
        expect.soft(rig.node(`${man}_cloth`).getParentNode()?.getName()).toBe(`${man}_neck`);
        expect.soft(rig.node(`${man}_head`).listChildren()).toHaveLength(0);
      }
    });
  });
}

/** The bag slips off No.3's back while he is still falling: down beside him by this moment (s). It lay 256 mm under the ground (GH-2695).
 *  0.19 s later than it was, as he is (GH-3115). */
const BAG_DOWN_S = 1.49;
/** Beside him: from the nearest of him, m. And flat: standing it is 0.45 m high. */
const BAG_BESIDE_M = 0.6;
const BAG_HIGH_M = 0.25;

/** Killed at the launcher (s): the gunner's hands are off it, and the spotter's carbine is off his chest. */
const HANDS_OFF_S = 0.13;
const CARBINE_OFF_S = 0.52;
const KNEE_OUT_S = 0.4;
/** Killed as he carries it (s): it has slid off his shoulder past his arm. */
const DROPPED_S = 0.53;
/** Two poses: the joints of the one this far from the other's, on average (m). */
const TWO_POSES_M = 0.2;

describe('mortar_team.glb: the mortar, the bag and the scraps (GH-1572)', () => {
  const men = ['mtr_crew0', 'mtr_crew1', 'mtr_no3'];
  let doc: Document;
  let rig: Rig;
  let mesh: PosedMesh;
  let prop: Uint32Array;
  beforeAll(async () => {
    doc = await REST_IO().read(`${MESHES}mortar_team.glb`);
    rig = new Rig(doc);
    mesh = new PosedMesh(rig, men);
    prop = standing(rig, mesh);
  });
  const clip = (name: string): ReturnType<typeof tracksOf> => tracksOf(doc.getRoot().listAnimations().find((a) => a.getName() === name)!);
  const on = (bone: RegExp, inside = true): Uint32Array => {
    const all = mergedTris(mesh, () => true);
    return all.filter((_, i) => bone.test(mesh.dominant[all[i - (i % 3)]].getName()) === inside);
  };
  /** Gear drawn in no death clip. */
  const GONE = /_(tube|plate|round|shreds)$/;

  it('the mortar stands, and once they are down nobody, and nobody\'s carbine, lies in it', () => {
    expect(prop.length / 3, 'triangles of the mortar').toBeGreaterThan(500);
    const tr = clip('fall');
    const them = on(GONE, false);
    let read = 0;
    for (const t of denseTimes(tr, 48).filter((x) => x >= MORTAR_FROM_S)) {
      const pos = mesh.positions(rig.sample(tr, t));
      read++;
      expect.soft(crossings(pos, them, pos, prop), `at ${t.toFixed(3)} s: triangles through the mortar`).toBe(0);
    }
    expect(read, 'instants read').toBeGreaterThan(80);
  }, 60_000);

  it('the bag lies flat on the ground beside him, through nobody, from the moment it is down', () => {
    const bag = on(/^mtr_no3_bag$/);
    const rest = on(new RegExp(`${GONE.source}|_bag$`), false);
    expect(bag.length / 3, 'triangles of the bag').toBeGreaterThan(50);
    const tr = clip('fall');
    const his = Array.from(new Set(mesh.pieces.filter((p) => p.man === 'mtr_no3' && !p.weapon).flatMap((p) => Array.from(p.verts)))).filter((v) => /_(spine|pelvis|forearm_[LR])$/.test(mesh.dominant[v].getName()));
    const first = mesh.positions(rig.sample(tr, clipRange(tr)[1]));
    let read = 0;
    for (const t of denseTimes(tr, 48).filter((x) => x >= BAG_DOWN_S)) {
      const pos = mesh.positions(rig.sample(tr, t));
      read++;
      expect.soft(crossings(pos, bag, pos, rest), `at ${t.toFixed(3)} s: triangles of the bag through a man, a carbine or the mortar`).toBe(0);
      const ys = Array.from(bag, (v) => pos[v * 3 + 1]);
      expect.soft(Math.min(...ys), `at ${t.toFixed(3)} s: the bag under the ground, m`).toBeGreaterThan(-UNDER_GROUND_MAX_M);
      expect.soft(Math.min(...ys), `at ${t.toFixed(3)} s: the bag off the ground, m`).toBeLessThan(0.002);
      expect.soft(Math.max(...ys), `at ${t.toFixed(3)} s: the bag stands, m`).toBeLessThan(BAG_HIGH_M);
      expect.soft(Math.max(...Array.from(bag, (v) => Math.hypot(pos[v * 3] - first[v * 3], pos[v * 3 + 2] - first[v * 3 + 2]))), `at ${t.toFixed(3)} s: the bag still slides, m`).toBeLessThan(0.002);
    }
    expect(read, 'instants read').toBeGreaterThan(60);
    const gap = Array.from(bag).reduce((m, b) => his.reduce((n, v) => Math.min(n, Math.hypot(first[b * 3] - first[v * 3], first[b * 3 + 2] - first[v * 3 + 2])), m), Infinity);
    expect(gap, 'from the bag to the nearest of him, m').toBeLessThan(BAG_BESIDE_M);
  }, 60_000);

  it('the scraps of cloth on their carbines are drawn on a living man, and not drawn at any moment of his death', () => {
    const count = men.map((man) => on(new RegExp(`^${man}_shreds$`)).length / 3);
    expect(count, 'faces, by man').toEqual([74, 15, 76]);
    for (const anim of doc.getRoot().listAnimations()) {
      const tr = tracksOf(anim);
      const dead = ['fall', 'wreck'].includes(anim.getName());
      for (const man of men) {
        const [bone, gun] = [rig.node(`${man}_shreds`), rig.node(`${man}_weapon`)];
        const [t0, t1] = clipRange(tr);
        for (const t of [t0, t0 + (t1 - t0) * 0.37, t1]) {
          const pose = rig.sample(tr, t);
          const [w, g] = [rig.worldOf(bone, pose), rig.worldOf(gun, pose)];
          expect.soft(w.s, `${anim.getName()} ${man}: the size of his scraps`).toBeCloseTo(dead ? 0 : g.s, 5);
          expect.soft(len(sub(w.t, g.t)), `${anim.getName()} ${man}: his scraps off his carbine, m`).toBeLessThan(1e-5);
        }
      }
    }
  });
});

describe('at_team.glb: killed at the launcher, and two men in two poses (GH-3116)', () => {
  const men = ['at_fire', 'at_spot'];
  let doc: Document;
  let rig: Rig;
  let mesh: PosedMesh;
  beforeAll(async () => {
    doc = await REST_IO().read(`${MESHES}at_team.glb`);
    rig = new Rig(doc);
    mesh = new PosedMesh(rig, men);
  });
  const clip = (name: string): ReturnType<typeof tracksOf> => tracksOf(doc.getRoot().listAnimations().find((a) => a.getName() === name)!);
  const bodyOf = (man: string): Uint32Array => mergedTris(mesh, (p) => p.man === man && !p.weapon && p.mesh !== 'launcher');

  it('wreck: the spotter lies on the ground, and is not propped up on an elbow', () => {
    // It read 0.061 (chest), 0.161 (hips), 0.210 (head), 0.258 (left thigh), 0.286 (left boot) and 0.314 (left forearm).
    const most = { spine: 0.01, pelvis: 0.065, head: 0.01, thigh_L: 0.01, thigh_R: 0.01, shin_L: 0.03, shin_R: 0.03, foot_L: 0.01, foot_R: 0.01, forearm_L: 0.015, forearm_R: 0.015, hand_L: 0.01, hand_R: 0.01 };
    const pos = mesh.positions(rig.sample(clip('wreck'), 0));
    const his = Array.from(new Set(bodyOf('at_spot')));
    for (const [bone, m] of Object.entries(most)) {
      const vs = his.filter((v) => mesh.dominant[v].getName() === `at_spot_${bone}`);
      expect(vs.length, `vertices of his ${bone}`).toBeGreaterThan(50);
      expect.soft(Math.min(...vs.map((v) => pos[v * 3 + 1])), `his ${bone} off the ground, m`).toBeLessThan(m);
    }
    expect.soft(Math.min(...his.map((v) => pos[v * 3 + 1])), 'under the ground, m').toBeGreaterThan(-UNDER_GROUND_MAX_M);
  });

  it('fall: nobody goes through anybody, or through the launcher, or under the ground', () => {
    const tr = clip('fall');
    const [gunner, spotter] = men.map(bodyOf);
    const launcher = standing(rig, mesh);
    expect(launcher.length / 3, 'triangles of the launcher').toBeGreaterThan(500);
    const gun = mergedTris(mesh, (p) => p.weapon && p.man === 'at_spot');
    const chestGun = mergedTris(mesh, (p) => p.weapon && p.man === 'at_fire');
    const his = Array.from(new Set(spotter));
    let read = 0;
    for (const t of denseTimes(tr, 60)) {
      const pos = mesh.positions(rig.sample(tr, t));
      const at = `at ${t.toFixed(3)} s`;
      read++;
      expect.soft(crossings(pos, spotter, pos, gunner), `${at}: triangles of the spotter through the gunner`).toBe(0);
      expect.soft(crossings(pos, spotter, pos, launcher), `${at}: triangles of the spotter through the launcher`).toBe(0);
      expect.soft(crossings(pos, gun, pos, gunner), `${at}: triangles of the spotter's carbine through the gunner`).toBe(0);
      expect.soft(crossings(pos, chestGun, pos, spotter), `${at}: triangles of the gunner's carbine through the spotter`).toBe(0);
      // The gunner starts with his hands on the launcher.
      if (t >= HANDS_OFF_S) expect.soft(crossings(pos, gunner, pos, launcher), `${at}: triangles of the gunner through the launcher`).toBe(0);
      // It comes off his chest by here, and he goes on over away from it.
      if (t >= CARBINE_OFF_S) expect.soft(crossings(pos, gun, pos, spotter), `${at}: triangles of the spotter through his carbine`).toBe(0);
      // (its first 0.3 s are the ragdoll's to take over from, and not the rest's to change: a knee is up to 21 mm under there, and comes out by here)
      if (t >= KNEE_OUT_S) expect.soft(his.reduce((m, v) => Math.min(m, pos[v * 3 + 1]), Infinity), `${at}: the spotter under the ground, m`).toBeGreaterThan(-0.002);
    }
    expect(read, 'instants read').toBeGreaterThan(80);
  }, 120_000);

  it('fallAlt: once he has dropped the launcher the gunner goes through it no more, and does not lie in it', () => {
    const tr = clip('fallAlt');
    const [body, launcher] = [bodyOf('at_fire'), standing(rig, mesh)];
    let read = 0;
    for (const t of denseTimes(tr, 48).filter((x) => x >= DROPPED_S)) {
      const pos = mesh.positions(rig.sample(tr, t));
      read++;
      expect.soft(crossings(pos, body, pos, launcher), `at ${t.toFixed(3)} s: triangles of him through it`).toBe(0);
    }
    expect(read, 'instants read').toBeGreaterThan(80);
  }, 60_000);

  it('fall: the spotter is not carried off faster than a man stumbles, and ends as wreck has him', () => {
    const tr = clip('fall');
    const [t0, t1] = clipRange(tr);
    const n = Math.round((t1 - t0) * 120);
    const at = Array.from({ length: n + 1 }, (_, i) => rig.worldOf(rig.node('at_spot_root'), rig.sample(tr, t0 + ((t1 - t0) * i) / n)).t);
    expect(at.length, 'steps read').toBeGreaterThan(150);
    expect.soft(at.slice(1).reduce((m, p, i) => Math.max(m, (Math.hypot(p[0] - at[i][0], p[2] - at[i][2]) * n) / (t1 - t0)), 0), 'm/s').toBeLessThan(STUMBLE_MAX_MS);
    const [end, rest] = [mesh.positions(rig.sample(tr, t1)), mesh.positions(rig.sample(clip('wreck'), 0))];
    expect.soft(end.reduce((m, x, i) => Math.max(m, Math.abs(x - rest[i])), 0), "fall's last frame against wreck, m").toBeLessThan(SAME_M);
  });

  /** How far his joints are, on average (m), from the other man's, each seen from his own hips with his own back along one line: a man who is only
   *  moved, or turned about on the ground, lies in the same pose still. */
  const apart = (corpse: string): number => {
    const w = rig.worlds(rig.sample(clip(corpse), 0));
    const joints = ['neck', 'head', 'forearm_L', 'hand_L', 'forearm_R', 'hand_R', 'shin_L', 'foot_L', 'shin_R', 'foot_R'];
    const [a, b] = men.map((man) => {
      const hips = w(`${man}_pelvis`).t;
      const back = sub(w(`${man}_neck`).t, hips);
      const yaw = Math.atan2(back[2], back[0]);
      return joints.map((j): V3 => { const d = sub(w(`${man}_${j}`).t, hips); return [d[0] * Math.cos(yaw) + d[2] * Math.sin(yaw), d[1], d[2] * Math.cos(yaw) - d[0] * Math.sin(yaw)]; });
    });
    return a.reduce((m, p, i) => m + len(sub(p, b[i])), 0) / joints.length;
  };
  it('the two of them never lie in one pose', () => {
    // In `wreckAlt` it read 0.01: one man, drawn twice.
    for (const corpse of ['wreckAlt', 'wreck']) expect.soft(apart(corpse), `${corpse}: their joints apart, m`).toBeGreaterThan(TWO_POSES_M);
  });
});

describe('crossings, on triangles written by hand', () => {
  const flat = Float32Array.from([0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const tri = Uint32Array.from([0, 1, 2]);
  it('counts a triangle that passes through, and not one that stands clear or lies above', () => {
    expect(crossings(Float32Array.from([0.2, -0.5, 0.2, 0.3, 0.5, 0.2, 0.2, 0.5, 0.3]), tri, flat, tri)).toBe(1);
    expect(crossings(Float32Array.from([0.9, -0.5, 0.9, 0.9, 0.5, 0.9, 1.0, 0.5, 0.9]), tri, flat, tri)).toBe(0);
    expect(crossings(Float32Array.from([0.2, 0.01, 0.2, 0.3, 0.5, 0.2, 0.2, 0.5, 0.3]), tri, flat, tri)).toBe(0);
  });
});
