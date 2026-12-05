// Scanned rocks the rock field places on the ground (src/rock-field.js).
//
// All are Quixel Megascans from Fab. They are not in this repository: Megascans
// may not be redistributed on their own. tools/import-megascans-rock.mjs turns
// each download (assets-src/megascans/rocks/) into the game's own package in
// assets/fab/rock/, tools/publish-megascans.mjs uploads those to the asset
// site, and a game that cannot fetch them simply has no rocks.
//
// `role` is the part a rock plays, which is what placement asks for:
//   stone    under 1.2 m, lies in the grass and among boulders
//   boulder  2 to 5 m, stands alone or in a field of its kind
//   ledge    a low shelf of bedrock breaking the surface
//   outcrop  a crag some 10 m high
//   cliff    a rock face tens of metres across, set into a hillside
// `texture` is the edge of its maps in the package.
export const ROCKS = [
  { id: 'mossy_forest_boulder', role: 'boulder', texture: 1024, source: 'mossy_forest_boulder_wfstchwaw',
    name: 'Mossy Forest Boulder', url: 'https://www.fab.com/listings/9fe77d07-75a8-43eb-afed-058b157fdcf9' },
  { id: 'tundra_boulder', role: 'boulder', texture: 1024, source: 'tundra_boulder_weiqaahfa_mid.glb',
    name: 'Tundra Boulder', url: 'https://www.fab.com/listings/2a8bf42b-9a3d-420c-8677-e5e5079407fc' },
  { id: 'icelandic_boulder', role: 'boulder', texture: 1024, source: 'icelandic_boulder_tblxe_mid.glb',
    name: 'Icelandic Boulder', url: 'https://www.fab.com/listings/9feea5ee-39bc-4f6f-b670-243793934b24' },
  { id: 'nordic_beach_boulder', role: 'boulder', texture: 2048, source: 'nordic_beach_boulder_venjcjyqx_mid.glb',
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
  { id: 'coastal_cliff', role: 'cliff', texture: 2048, source: 'massive_nordic_coastal_cliff_veqnci0db_mid.glb',
    name: 'Massive Nordic Coastal Cliff', url: 'https://www.fab.com/listings/fea6c4dd-7005-4ca1-89b3-6fff4e35c5e8' },
  { id: 'sandstone_cliff', role: 'cliff', texture: 2048, source: 'massive_sandstone_cliff_vmilfhj_mid.glb',
    name: 'Massive Sandstone Cliff', url: 'https://www.fab.com/listings/e56b6217-4706-4efd-9956-df8bb4645b11' },
];

export const ROCKS_PUBLISHED = 'https://dp-assets.eray.top/rock/';
export const ROCKS_LOCAL = '/assets/fab/rock/';
