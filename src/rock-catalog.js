// Scanned rocks the rock field places on the ground (src/rock-field.js).
//
// All are Quixel Megascans from Fab. They are not in this repository: Megascans
// may not be redistributed on their own. tools/import-megascans-rock.mjs turns
// each download (assets-src/megascans/rocks/) into the game's own package in
// assets/fab/rock/, tools/publish-megascans.mjs uploads those to the asset
// site. The independent procedural rock library also works offline.
//
// `role` is what kind of thing the scan is. Which rocks a world has, and how
// large each is laid, is the rock field's business:
//   stone    a single stone, lies in the grass and among boulders
//   boulder  stands alone or in a field of its kind
//   ledge    a low shelf of bedrock breaking the surface
//   outcrop  a crag
//   wall     a rock face five to fifty metres across, open at the back: many
//            of them, laid over one another, clad a steep hillside
//            (src/cliff-field.js)
//   snow     rock under snow, with the snow about its foot
//   scatter  a patch of pebbles or rubble lying on the ground, walked over
// A wood has its dead wood on the ground too, and it goes the same way
// (`dir` is where under assets-src/megascans/ a scan was put, `rocks` unless said):
//   log      a fallen trunk or a length of one
//   stump    what is left of a tree where it stood
//   snag     a dead trunk still standing
//   stick    a fallen branch, walked over
// `texture` is the edge of its colour and normal maps in the package.
export const ROCKS = [
  { id: 'mossy_forest_boulder', role: 'boulder', texture: 1024, source: 'mossy_forest_boulder_wfstchwaw',
    name: 'Mossy Forest Boulder', url: 'https://www.fab.com/listings/9fe77d07-75a8-43eb-afed-058b157fdcf9' },
  { id: 'tundra_boulder', role: 'boulder', texture: 1024, source: 'tundra_boulder_weiqaahfa_mid.glb',
    name: 'Tundra Boulder', url: 'https://www.fab.com/listings/2a8bf42b-9a3d-420c-8677-e5e5079407fc' },
  { id: 'icelandic_boulder', role: 'boulder', texture: 1024, source: 'icelandic_boulder_tblxe_mid.glb',
    name: 'Icelandic Boulder', url: 'https://www.fab.com/listings/9feea5ee-39bc-4f6f-b670-243793934b24' },
  { id: 'nordic_beach_boulder', role: 'boulder', texture: 1024, source: 'nordic_beach_boulder_venjcjyqx_mid.glb',
    name: 'Nordic Beach Boulder', url: 'https://www.fab.com/listings/b3bad983-4670-4738-b2b4-05c687b346e8' },
  { id: 'lichened_forest_boulder', role: 'stone', texture: 1024, source: 'lichened_forest_boulder_wgqsccp_mid.glb',
    name: 'Lichened Forest Boulder', url: 'https://www.fab.com/listings/710d5a75-8ae9-4ef8-8b4d-43618452ca0f' },
  { id: 'canyon_sandstone_boulder', role: 'stone', texture: 1024, source: 'canyon_sandstone_boulder_ulmtabz_mid.glb',
    name: 'Canyon Sandstone Boulder', url: 'https://www.fab.com/listings/366026f1-13b7-42e8-b0e1-6d64f6363440' },
  { id: 'forest_cluster_rock', role: 'stone', texture: 1024, source: 'nordic_forest_cluster_rock_small_xjijdiz_mid.glb',
    name: 'Nordic Forest Cluster Rock Small', url: 'https://www.fab.com/listings/f186c225-178a-482b-a122-5508a318a4f0' },
  { id: 'volcanic_rock_ledge', role: 'ledge', texture: 2048, source: 'tundra_icelandic_rock_ledge_volcanic_large_11_yicqdew_mid.glb',
    name: 'Tundra Icelandic Rock Ledge Volcanic Large 11', url: 'https://www.fab.com/listings/4865797e-cf21-4b56-b366-4cc969765237' },
  { id: 'coastal_crag', role: 'outcrop', texture: 2048, source: 'huge_nordic_coastal_cliff_venrdcgga',
    name: 'Huge Nordic Coastal Cliff', url: 'https://www.fab.com/listings/b8f36286-30a9-4ed9-a770-bf27023505c1' },
  { id: 'coastal_wall', role: 'wall', texture: 2048, source: 'massive_nordic_coastal_cliff_veqnci0db_mid.glb',
    name: 'Massive Nordic Coastal Cliff', url: 'https://www.fab.com/listings/fea6c4dd-7005-4ca1-89b3-6fff4e35c5e8' },
  { id: 'sandstone_wall', role: 'wall', texture: 2048, source: 'massive_sandstone_cliff_vmilfhj_mid.glb',
    name: 'Massive Sandstone Cliff', url: 'https://www.fab.com/listings/e56b6217-4706-4efd-9956-df8bb4645b11' },
  { id: 'granite_wall', role: 'wall', texture: 2048, source: 'granite_cliff_rivav_mid.glb',
    name: 'Granite Cliff', url: 'https://www.fab.com/listings/9253e224-5522-4052-82e2-2447e62ff80f' },
  { id: 'sharp_wall', role: 'wall', texture: 2048, source: 'sharp_cliff_rcygn_mid.glb',
    name: 'Sharp Cliff', url: 'https://www.fab.com/listings/975dd55b-a53f-4ce7-84f6-94a096250631' },
  { id: 'layered_wall', role: 'wall', texture: 2048, source: 'quarry_cliff_uchoab3fa_mid.glb',
    name: 'Quarry Cliff', url: 'https://www.fab.com/listings/b12a0295-8ce4-49fd-8d91-09cfc155a4f7' },
  // pale granite and beach stone
  { id: 'granite_rock', role: 'stone', texture: 1024, source: 'granite_rock_pkeem_mid.glb',
    name: 'Granite Rock', url: 'https://www.fab.com/listings/d1777536-668e-47c7-8506-e600d0900eed' },
  { id: 'sharp_granite', role: 'stone', texture: 1024, source: 'sharp_granite_phxwv_mid.glb',
    name: 'Sharp Granite', url: 'https://www.fab.com/listings/48dfb507-a1bf-43b1-9efd-84aa277608d9' },
  { id: 'beach_rock', role: 'stone', texture: 1024, source: 'beach_rock_we1ladj_mid.glb',
    name: 'Beach Rock', url: 'https://www.fab.com/listings/67d6a87f-8f4f-4db6-891e-546117ebd3be' },
  { id: 'beach_shelf', role: 'ledge', texture: 1024, source: 'beach_rock_formation_wgggfcb_mid.glb',
    name: 'Beach Rock Formation', url: 'https://www.fab.com/listings/96864a1c-ee1c-4408-99cc-eb96b9fb263a' },
  { id: 'beach_crag', role: 'outcrop', texture: 2048, source: 'nordic_beach_rock_formation_vflrejtfa_mid.glb',
    name: 'Nordic Beach Rock Formation', url: 'https://www.fab.com/listings/26f8fb5c-aa8e-4911-9db8-82805cee35f9' },
  // sandstone
  { id: 'sandstone_boulder_a', role: 'boulder', texture: 1024, source: 'sandstone_boulder_vmjcfdv_mid.glb',
    name: 'Sandstone Boulder', url: 'https://www.fab.com/listings/995432f1-a4e4-4244-9e9e-96a0a85f0f83' },
  { id: 'sandstone_boulder_b', role: 'boulder', texture: 1024, source: 'sandstone_boulder_vmkefai_mid.glb',
    name: 'Sandstone Boulder', url: 'https://www.fab.com/listings/832e1a04-d86e-468b-be95-a683f3170985' },
  { id: 'sandstone_boulder_c', role: 'boulder', texture: 1024, source: 'sandstone_boulder_vmkicct_mid.glb',
    name: 'Sandstone Boulder', url: 'https://www.fab.com/listings/5cffab4f-0e7b-4bc8-b4eb-5dac01facd96' },
  { id: 'desert_ledge', role: 'ledge', texture: 1024, source: 'desert_western_ledge_rock_small_07_uk5ebcp_mid.glb',
    name: 'Desert Western Ledge Rock Small 07', url: 'https://www.fab.com/listings/9643956b-9e34-46d9-9ae3-00c22405ee16' },
  { id: 'quarry_shelf', role: 'ledge', texture: 1024, source: 'quarry_outcrop_ub4bdhwda_mid.glb',
    name: 'Quarry Outcrop', url: 'https://www.fab.com/listings/923599d7-76d2-4392-b7f8-380bd663ae83' },
  { id: 'quarry_wall', role: 'outcrop', texture: 2048, source: 'quarry_cliff_uchoab3fa_mid.glb',
    name: 'Quarry Cliff', url: 'https://www.fab.com/listings/b12a0295-8ce4-49fd-8d91-09cfc155a4f7' },
  { id: 'sandstone_butte', role: 'outcrop', texture: 2048, source: 'desert_western_cliff_layered_xl_14_vjrmfb1ab_mid.glb',
    name: 'Desert Western Cliff Layered XL 14', url: 'https://www.fab.com/listings/23639c4c-ca70-49f1-b462-afaa454252b2' },
  // volcanic
  { id: 'dolerite_rock_a', role: 'stone', texture: 1024, source: 'volcanic_dolerite_rocks_qjfdg_mid.glb',
    name: 'Volcanic Dolerite Rocks', url: 'https://www.fab.com/listings/d02d3da0-e8f8-472a-beb8-9a0846211b1b' },
  { id: 'dolerite_rock_b', role: 'stone', texture: 1024, source: 'volcanic_dolerite_rocks_qjmvt_mid.glb',
    name: 'Volcanic Dolerite Rocks', url: 'https://www.fab.com/listings/cf620093-32aa-490d-93b1-0854081ad17f' },
  { id: 'porous_lava_rock', role: 'stone', texture: 1024, source: 'icelandic_porous_rocks_skxqf_mid.glb',
    name: 'Icelandic Porous Rocks', url: 'https://www.fab.com/listings/559ccca3-e4ac-4fbc-8612-4c8ad977cad7' },
  { id: 'volcanic_slab', role: 'ledge', texture: 1024, source: 'tundra_icelandic_rock_cluster_volcanic_large_03_yh4kdib_mid.glb',
    name: 'Tundra Icelandic Rock Cluster Volcanic Large 03', url: 'https://www.fab.com/listings/b60979ad-2f59-4f87-879f-0b405469e9f4' },
  // under snow
  { id: 'snowy_rocks', role: 'snow', texture: 1024, source: 'snowy_rocks_pile_vcykbjsva_mid.glb',
    name: 'Snowy Rocks Pile', url: 'https://www.fab.com/listings/04274b83-2102-4255-9fca-37117e6a2045' },
  { id: 'rocky_snow_pile', role: 'snow', texture: 1024, source: 'rocky_snow_pile_xfroec0qx_mid.glb',
    name: 'Rocky Snow Pile', url: 'https://www.fab.com/listings/f9c3914d-931f-4d44-beaa-a85e2ad7437f' },
  // pebbles and rubble
  { id: 'coast_pebbles', role: 'scatter', texture: 1024, source: 'coast_african_cluster_rock_s_12_xk5mbhe_mid.glb',
    name: 'Coast African Cluster Rock S 12', url: 'https://www.fab.com/listings/f025161e-b9f8-495c-89bd-b7d83864cee6' },
  { id: 'limestone_rubble', role: 'scatter', texture: 1024, source: 'limestone_rubble_ubxbejwda_mid.glb',
    name: 'Limestone Rubble', url: 'https://www.fab.com/listings/6a6bfa70-8307-4b76-b55f-7fad9cbfcdea' },
  // dead wood
  { id: 'mossy_log', role: 'log', texture: 1024, dir: 'debris', source: 'mossy_wooden_log_rhfdj_mid.glb',
    name: 'Mossy Wooden Log', url: 'https://www.fab.com/listings/427b13b8-d9ae-43c6-a963-91cd05e13b1b' },
  { id: 'fallen_trunk', role: 'log', texture: 1024, dir: 'debris', source: 'fallen_pine_tree_rfixh_mid.glb',
    name: 'Fallen Pine Tree', url: 'https://www.fab.com/listings/39ae2493-34bc-4430-8b21-96ea79325a34' },
  { id: 'uprooted_tree', role: 'log', texture: 2048, dir: 'debris', source: 'nordic_forest_tree_uprooted_medium_xiciaat_mid.glb',
    name: 'Nordic Forest Tree Uprooted Medium', url: 'https://www.fab.com/listings/7bb8c160-19ad-48a1-ae21-8205f1cf412c' },
  { id: 'mossy_stump', role: 'stump', texture: 1024, dir: 'debris', source: 'mossy_tree_stump_qdyf7_mid.glb',
    name: 'Mossy Tree Stump', url: 'https://www.fab.com/listings/6c32e10b-e715-4910-93a1-6d8d2fb5323c' },
  { id: 'birch_snag', role: 'snag', texture: 1024, dir: 'debris', source: 'nordic_forest_tree_stump_birch_medium_th5hcjjfa_mid.glb',
    name: 'Nordic Forest Tree Stump Birch Medium', url: 'https://www.fab.com/listings/140c2265-c446-4080-8f03-dd58299c3f8c' },
  { id: 'dead_branch', role: 'stick', texture: 512, dir: 'debris', source: 'dead_tree_branch_wguaaat_mid.glb',
    name: 'Dead Tree Branch', url: 'https://www.fab.com/listings/d709947a-18f8-44cd-aa24-43170e694722' },
];

export const ROCKS_PUBLISHED = 'https://dp-assets.eray.top/rock/';
export const ROCKS_LOCAL = '/assets/fab/rock/';
