import world from '../../../data/campaign/world.json';

const TUTORIAL = 'beit_sahwan_0_tutorial';

/** The funnel's order: the tutorial, then every town's missions as world.json lists them. */
export const CAMPAIGN_ORDER: readonly string[] = [
  TUTORIAL,
  ...(world as { regions: { towns: { missions: string[] }[] }[] }).regions.flatMap((r) => r.towns.flatMap((t) => t.missions)),
];

/** Each mission's authored `target_minutes`. Hand-kept so the Worker bundle does
 *  not carry every mission file; campaign-order.test.ts pins it to data/missions/. */
export const MISSION_TARGET_MINUTES: Readonly<Record<string, number>> = {
  beit_sahwan_0_tutorial: 12,
  beit_sahwan_1_recon: 7,
  beit_sahwan_2_foothold: 7,
  beit_sahwan_3_clearance: 7,
  beit_sahwan_4_subterranean: 6,
  beit_sahwan_breach: 5,
  deir_amun_1_recon: 6,
  deir_amun_2_foothold: 7,
  deir_amun_3_subterranean: 7,
  bir_tarsha_1_recon: 6,
  bir_tarsha_2_foothold: 7,
  bir_tarsha_3_clearance: 6,
  bir_tarsha_4_clearance: 7,
  bir_tarsha_5_subterranean: 7,
  jurf_nadi_1_recon: 6,
  jurf_nadi_2_foothold: 7,
  jurf_nadi_3_clearance: 7,
  jurf_nadi_4_subterranean: 7,
  ein_qasab_1_recon: 6,
  ein_qasab_2_foothold: 7,
  ein_qasab_3_buildup: 7,
  mina_sahil_1_buildup: 7,
  mina_sahil_2_clearance: 7,
  mina_sahil_3_clearance: 7,
  mina_sahil_4_clearance: 6,
  khan_rafid_1_recon: 6,
  khan_rafid_2_foothold: 7,
  khan_rafid_3_clearance: 7,
  khan_rafid_4_clearance: 6,
  qarn_hadid_1_recon: 6,
  qarn_hadid_2_foothold: 7,
  qarn_hadid_3_clearance: 7,
  qasr_liwan_1_recon: 6,
  qasr_liwan_2_foothold: 7,
  qasr_liwan_3_buildup: 7,
  qasr_liwan_4_clearance: 7,
  qasr_liwan_5_subterranean: 7,
  tel_marum_1_recon: 7,
  tel_marum_2_foothold: 6,
  tel_marum_3_clearance: 7,
  umm_zeitoun_1_recon: 6,
  umm_zeitoun_2_buildup: 7,
  umm_zeitoun_3_clearance: 7,
  umm_zeitoun_4_clearance: 7,
  wadi_halam_1_fords: 6,
  wadi_halam_2_laager: 7,
  wadi_halam_3_counterraid: 6,
  wadi_halam_4_village: 7,
  wadi_halam_5_depot: 7,
};
