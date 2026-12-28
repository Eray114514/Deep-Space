// Where the driver of ARGALI sits, and where the yoke is that they hold: what
// the explorer's body (src/surface/explorer) has to know to sit there.
import * as THREE from 'three';
import { handTurn } from '../surface/explorer/posture.js';

export const EYE = new THREE.Vector3(.477, 2.159, -.652);
const SEAT = { pivot: [.477, .862, -.665], floorY: .983 };
// Each grip in the plane of the yoke: how far out it stands and how high it is held.
// A fist lies round it with the wrist behind it and a little outside, and slants up
// from the forearm, that comes from an elbow lower than the grip.
// `roll` turns it round the grip, `curl` is how far it closes: there is a grip in it.
export const GRIP = { out: .182, up: .004, behind: .084, beside: .034, slant: .46, roll: -.36, curl: .70 };

const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _fingers = new THREE.Vector3(), _back = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);

/** A function that says how they sit just now; the same object each time. */
export function seatedIn(car) {
  const grips = [0, 1].map(() => ({ p: new THREE.Vector3(), q: new THREE.Quaternion(), hold: 1 })), wheel = new THREE.Quaternion();
  const info = {
    root: car.root, place: [EYE.x, SEAT.floorY, SEAT.pivot[2]],
    seatPose: { ...SEAT, yaw: 0, slide: 0, turn: 0, rudder: 0, stick: null, blend: 1, grips, curl: GRIP.curl },
  };
  return () => {
    // hands on the yoke, wherever it is turned
    const { yoke } = car.hands, node = yoke.parent;
    _m.compose(node.position, node.quaternion, node.scale).multiply(_m2.compose(yoke.position, yoke.quaternion, yoke.scale));
    wheel.setFromRotationMatrix(_m);
    grips.forEach(({ p, q }, i) => {
      const s = i ? 1 : -1;
      _fingers.set(0, Math.sin(GRIP.slant), -Math.cos(GRIP.slant)).applyAxisAngle(_up, s * GRIP.roll); _back.set(s, 0, 0).applyAxisAngle(_up, s * GRIP.roll);
      p.set(s * GRIP.out, GRIP.up, 0).addScaledVector(_back, GRIP.beside).addScaledVector(_fingers, -GRIP.behind).applyMatrix4(_m);
      handTurn(q, _fingers.applyQuaternion(wheel), _back.applyQuaternion(wheel));
    });
    return info;
  };
}
