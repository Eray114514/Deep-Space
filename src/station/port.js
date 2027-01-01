// Berth records and the contract every orbital port implements. Dimensions
// in m. A berth's own frame has its origin at the centre of the portal, on
// the outer door plane: +Z outbound, +Y up, right-handed. The portal plane,
// floor and approach axis are shared by the exterior, hangar and flight
// sequence.

/**
 * One rectangle of deck a walker may stand on, in berth x/z. Rectangles that
 * touch or overlap are connected. `surface` selects the footstep material
 * ('hangar' for the open flight deck, 'deck' for enclosed composite floors).
 * @typedef {{min:[number,number], max:[number,number], surface:string}} WalkZone
 */

/**
 * @typedef {object} Bay
 * @property {string} id          Shown in prompts, the berth marker and the dossier.
 * @property {[number,number]} aperture  Clear width and height of the portal.
 * @property {number} sill        Height of the threshold and the hangar floor.
 * @property {{min:number[], max:number[]}} hangar  Volume kept clear of structure.
 * @property {{min:number[], max:number[]}} [reserve]  Room the interior may grow into.
 * @property {{min:number[], max:number[]}} [freight]  Tianque's cargo hall behind the deck.
 * @property {number} stand       Z of the pad centre. The pad lies on the portal
 *   axis at floor height. A parked ship faces +Z.
 * @property {number} collar      Depth of the exterior reveal past the portal
 *   plane. Release clears both the collar and any projecting apron.
 * @property {number} [apron]     Z of the outer edge of the landing shelf.
 * @property {{range:number, near:number, far:number, radius:number, cone:number, speed:number, turn:[number,number]}} approach
 *   Capture volume outside the portal, see `funnel`.
 * @property {{pos:number[], aim?:number[], up?:number[], seconds?:number}[]} fairway
 *   Waypoints in berth metres, from outside the station's reach to the
 *   handoff in the capture cone. Aim defaults to the centre of the gate.
 * @property {number[][]} [exits]  Headings in berth axes that clear the whole
 *   station in a straight line from anywhere off the gate, for a voyage that
 *   starts there. For berths whose own axis runs into something further out.
 * @property {{x:number, z:number, yaw:number, pitch:number}} [spawn]  Available
 *   with the hall. Where a walker starts on arrival. Yaw 0 looks along +Z.
 * @property {{zones:WalkZone[], blocks:{min:[number,number], max:[number,number]}[], guide:number}} [walk]
 *   `zones` is the walkable deck, `blocks` are solid footprints inside it and
 *   the boarding prompt is shown while the walker is inboard of z = `guide`.
 *   The parked ship is handled by Departure and needs no block.
 * @property {?{x:number, y:number, z:number, reach:number, marker:{min:[number,number], max:[number,number]}}} dispatch
 *   Face of the dispatch desk display, or null for a berth without one. The
 *   waypoint is shown while the walker stands inside `marker`.
 * @property {{key:number[], fill:number[], ambient:number[]}} [wash]  Hangar
 *   lighting on the hull: [x,y,z,power,r,g,b] relative to the ship in the
 *   berth frame, ambient [r,g,b,intensity]. Defaults to the A01 floodlights.
 * @property {number} [yaw]       Tianque keeps the pose of its portals in the
 *   station frame in `yaw`, `x`, `y` and `z`. Other code must ask the port:
 *   `port.gatePose(bay.id)`.
 * @property {number} [x]
 * @property {number} [y]
 * @property {number} [z]
 */

/**
 * The public face of an orbital port. main.js, Departure, StationArrival,
 * contact.js and sun.js only use what is listed here. HomePort in tianque.js
 * is the reference implementation.
 *
 * Identity and frame
 * @typedef {object} Port
 * @property {{id:string, name:string, type:string, bodyId:string, altitude:number, anchor:string, systemId:string, callsign?:string}} site
 * @property {Bay} bay            The berth the player uses.
 * @property {object} planet      Body the port orbits.
 * @property {THREE.Vector3} posUniv  Station origin in universe space. Updated by update().
 * @property {THREE.Group} group  Root of everything drawn. Its quaternion is
 *   the station frame; place() sets its camera-relative position. The system
 *   owns `group.visible` (publication, rift previews): never write it.
 * @property {{position:THREE.Vector3, radius:number}[]} blockers  Eclipse casters.
 * @property {number} [reach]     Radius around posUniv that encloses every
 *   solid part, with a guard band. Flight and pulse queries outside it are
 *   skipped. Default 54000.
 * @property {[number,number]} [framing]  Range over which the chase camera
 *   gives up its station composition. Default [85000,175000].
 * @property {number} [shadowExtent]  Half-width of the far PortSun cascade. Default 47000.
 *
 * Berth state, written by Departure and by main.js while the door closes
 * @property {number} aperture    0 sealed .. 1 open. The port animates its own doors from it.
 * @property {?number} padZ       Z of the pad carriage in the berth frame, null once released.
 * @property {number} lift        Height of the hull above its parked position.
 * @property {number} warning     0..1 beacon level while the door moves.
 * @property {boolean} departed   Set on release. main.js then closes the door over 6 s.
 * @property {number} closeTime   Seconds since release.
 *
 * Loaded content
 * @property {?object} hall       Truthy once the hangar interior can be shown.
 *   Docking is refused ("正在准备泊位") until then.
 * @property {boolean} [retryBerth] The last request failed. The pilot can retry.
 * @property {?{root:THREE.Object3D, rotor?:THREE.Object3D, shuttle?:THREE.Object3D}} structure
 *   Exterior shell. Every child of `root` is a collision mesh.
 * @property {?{root:THREE.Object3D, rotor?:THREE.Object3D, shuttle?:THREE.Object3D, gates:THREE.Object3D[]}} services
 *   Second exterior layer, same rules. contact.js needs both layers before it
 *   sweeps triangles and falls back to the `reach` sphere until then.
 *   `gates[0]` focuses the near PortSun cascade.
 * @property {?object} districts  Optional instanced detail with along() / contacts() / batches.
 * @property {?object} fittings  Same contract, for parts that repeat all over the hull.
 * @property {?THREE.Material} material  Shared surface. PortSun reads the
 *   uniforms sun, up, lightView, farSun/nearSun/midSun and farTile/nearTile/midTile.
 * @property {boolean} inBay      The camera is inside the hangar.
 * @property {number} seconds     Station clock, s. The opening shot advances it.
 * @property {number} elapsed     Step of that clock this frame.
 * @property {number} [spinRate]  rad/s of `rotor` meshes. Default 0.
 * @property {number} [railRate]  rad/s of `shuttle` meshes. Default 0.
 * @property {boolean} [disposed] Set by the system when it is torn down.
 *
 * Methods
 * @property {(hours:number)=>void} update  Follow the planet. Called for every port on every celestial tick.
 * @property {(camPos:THREE.Vector3, stars:object[], magnification?:number, camera?:THREE.Camera, now?:number)=>void} place
 *   Called for every port on every frame. Must return early and cheaply when far away.
 * @property {(renderer:object, camera:THREE.Camera, world?:object)=>void} drawShadows  Same cadence as place().
 * @property {(position:THREE.Vector3)=>number} clearance  Flight proximity estimate, Infinity when far.
 * @property {(previous:THREE.Vector3, nav:object, cockpit:boolean)=>boolean} guardFlight  Resolve hull contact.
 * @property {(id:string)=>?{position:THREE.Vector3, quaternion:THREE.Quaternion}} gatePose
 *   Constant pose of a berth frame in the station frame. Must answer `bay.id`.
 * @property {(position:THREE.Vector3, out:THREE.Vector3)=>THREE.Vector3} localPoint  Universe to station frame.
 * @property {()=>Promise<void>} prepare  Load exterior and hangar. Resolves when `hall` is set or loading failed.
 * @property {()=>Promise<void>} prepareExterior
 */

// Both ports stream in three stages. place() may ask for the next stage on
// every frame; keep even failed requests latched until the pilot tries again.
export class OrbitalPort {
  downloads = new AbortController();

  // An approach may prime both decks long before their doors can be seen.
  assets(range) {
    return { signal: this.downloads.signal, show: () => this.group.visible && this.pictureRange < range };
  }

  prepareStructure() {
    this.foundation ??= this.load(false).catch(error => { if (!this.disposed) console.error(this.site.name, error); });
    return this.foundation;
  }

  prepareExterior() {
    this.exterior ??= Promise.all([
      this.prepareStructure(),
      this.services || this.load(true).catch(error => { if (!this.disposed) console.error(this.site.name, 'exterior', error); }),
    ]).then(() => undefined);
    return this.exterior;
  }

  prepare() {
    if (this.retryBerth) {
      this.retryBerth = false;
      this.ready = null;
      if (!this.structure) this.foundation = null;
      if (!this.structure || !this.services) this.exterior = null;
      if (!this.structure && !this.services) this.surfaceImage = null;
    }
    this.ready ??= this.loadHall().catch(error => {
      if (!this.disposed) console.error(this.site.name, 'berth', error);
      // Tianque fetches its interior concurrently. If that fails first,
      // wait for both exterior layers before deciding what needs a retry.
      return this.exterior;
    }).then(() => { this.retryBerth = !this.hall && !this.disposed; });
    return this.ready;
  }
}

// Where a returning ship may ask for the berth. A cone of `cone` m per m of
// range, capped at `radius`, between `near` and `far` in front of the portal.
// The carriage takes over between turn[0] and turn[1] m out.
const funnel = Object.freeze({ range: 2300, near: 100, far: 1500, radius: 380, cone: .58, speed: 120, turn: [142, 360] });

// What stands on the floor of the stores, as it measures in interior.glb (freight.py, stands.py):
// the rails between the stands on both sides, then the loads. x0, x1, z0, z1.
const ROOM = .3;                         // from the middle of a walker to his side
const STORES = [
  ...[-213.98, -207.7, -201.43, -195.15].flatMap(z => [[-13.65,-6.9,z-.17,z+.17], [6.9,13.65,z-.17,z+.17]]),
  [-12.6,-10.6,-193.7,-190.3], [-9.9,-7.95,-194.35,-192.6], [-9.9,-7.95,-192.2,-189.8],
  [-9.95,-8,-200.35,-198.6], [-9,-8.05,-197.85,-196.1], [-9.95,-8.1,-206.55,-203],
  [7.9,9.6,-193.4,-191.65], [9.9,11.9,-193.35,-189.85], [8.15,9.95,-200.25,-196.7],
  [8,9.95,-206.8,-204.35], [8,9.95,-204.05,-202.3], [8.1,9.9,-212.9,-208.95],
].map(([x0,x1,z0,z1]) => ({ min: [x0-ROOM,z0-ROOM], max: [x1+ROOM,z1+ROOM] }));

export const A01 = Object.freeze({
  id: 'A01', yaw: 0, x: 0, y: 180, z: 43500, aperture: [96, 44], sill: -22,
  // Local to the portal. Keep these volumes clear of exterior structure.
  hangar: { min: [-67,-26,-185], max: [67,36,-1] },
  freight: { min: [-128,-47,-332], max: [128,42,-186] },
  stand: -94,
  collar: 29,
  approach: funnel,
  fairway: [{ pos: [0, 0, 78000] }, { pos: [0, 0, 8400], seconds: 3.2 }, { pos: [0, 0, 620] }],
  spawn: { x: 0, z: -205, yaw: 0, pitch: .025 },
  walk: {
    guide: -178,
    zones: [
      // Stores, the short passage to the dispatch desk and the cargo airlock.
      { min: [-6.35,-218.3], max: [6.35,-188], surface: 'deck' },
      // between the stands on either side, up to the racks
      { min: [-13.35,-217.75], max: [-6.35,-189.35], surface: 'deck' },
      { min: [6.35,-217.75], max: [13.35,-187.65], surface: 'deck' },
      { min: [-10.45,-188.36], max: [6.35,-188], surface: 'deck' },
      // and to the lifts: up to the door of L1, and through it when it is open
      { min: [7.6,-188.3], max: [13.7,-184.85], surface: 'deck' },
      { min: [9.13,-184.9], max: [9.97,-184.4], surface: 'deck', lift: true },
      { min: [-4.47,-188], max: [4.47,-184], surface: 'deck' },
      { min: [-4.47,-184], max: [4.47,-175.6], surface: 'hangar' },
      // up to the workshops along both walls
      { min: [-57.6,-175.6], max: [57.6,-12], surface: 'hangar' },
    ],
    // Gear on the deck: PLACES in tools/blender/tianque/hangar/apron.py.
    blocks: [
      ...STORES,
      { min: [30.3,-130.6], max: [33,-116.6] },
      { min: [-34.4,-107.2], max: [-29.6,-96.4] },
      { min: [38.2,-52.4], max: [43.8,-42.6] },
    ],
  },
  // Inward display of the dispatch desk.
  dispatch: { x: -9.17, y: -22 + 1.99, z: -186.797, reach: 4.75,
    marker: { min: [-10.45,-217], max: [6.35,-188] } },
});

export const DISPATCH = A01.dispatch;

// On its own radial approach, 120° from A. All clearances are in the local
// frame at the centre of the shutter. A ship can turn inside the reserve.
export const B01 = Object.freeze({
  id: 'B01', yaw: 2*Math.PI/3, x: 0, y: 165, z: 43660, aperture: [360,160], sill: -80,
  hangar: { min: [-240,-90,-481], max: [240,120,-1] },
});

// Zhenhai yard. Upper and lower leaves part by 16.3 m each. The port places
// this frame itself (gatePose). The built deck plan supplies spawn and walk
// together with the interior, before the berth can accept a ship.
export const D04 = Object.freeze({
  id: 'D04', aperture: [100, 32], sill: -16,
  hangar: { min: [-62,-16,-214], max: [62,30,-1.2] },
  // Room the interior may grow into.
  reserve: { min: [-110,-40,-300], max: [110,52,-1.2] },
  stand: -104,
  collar: 29,
  apron: 210,
  // Keep the entire turn, including the initial coast, clear of the shelf.
  approach: { ...funnel, near: 300, turn: [310, 420] },
  // Enter from below the harbour, between the two side arms. Turn in
  // well before the tie beam at station z=44000; keep clear of the rail.
  fairway: [
    { pos: [77000, -88000, -20000], aim: [-9000, 0, 26400], up: [1, .6, .18] },
    { pos: [12000, -55000, 28500], aim: [-5800, 4000, 16400], up: [1, .6, .74], seconds: 4.1 },
    { pos: [0, -10800, 17500], aim: [0, 0, 2200], seconds: 3.4 },
    { pos: [0, 0, 8600], seconds: 2.5 },
    { pos: [0, 0, 620] },
  ],
  // Past the tie beam 41 km ahead.
  exits: [[.121, .102, .987], [-.152, .106, .983]],
  wash: {
    key: [-21, 38, -14, 3.25, .78, .91, 1],
    fill: [35, 18, -33, 1.48, 1, .72, .46],
    ambient: [.62, .78, 1, .76],
  },
  dispatch: null,
});
