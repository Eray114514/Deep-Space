// Physics always uses the pilot's eye, even when the camera is down in the hold.
export function copyFlightPose(to, from) {
  to.pos.copy(from.pos);
  to.quat.copy(from.quat);
  to.vel.copy(from.vel);
}

export function followBody(pose, body, previous, displacement, previousFrame, encounter, rotation) {
  displacement.copy(body.posUniv).sub(previous);
  pose.pos.add(displacement);
  if (!previousFrame) return null;
  const low = pose.pos.distanceTo(body.posUniv) - body.R < Math.max(body.atmoHeight * 1.5, body.R * 1.05);
  if (!low && !encounter) return null;
  rotation.copy(body.frameOrientation).multiply(previousFrame.invert());
  pose.pos.sub(body.posUniv).applyQuaternion(rotation).add(body.posUniv);
  pose.quat.premultiply(rotation);
  pose.vel.applyQuaternion(rotation);
  return rotation;
}
