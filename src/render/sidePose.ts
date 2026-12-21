/** Side-view pose format shared by the rig, action clips and posture mapping. */

export const BONES = [
  'torso',
  'head',
  'upperArmL',
  'forearmL',
  'upperArmR',
  'forearmR',
  'thighL',
  'shinL',
  'thighR',
  'shinR',
] as const;
export type Bone = (typeof BONES)[number];

/** Absolute bone angles in the side plane, radians: 0 = forward, +π/2 = up, −π/2 = down. */
export type SidePose = Record<Bone, number>;

/** Fighting-stance guard pose. L = near side (the player's left), R = far side. */
export const GUARD_POSE: Readonly<SidePose> = {
  torso: 1.49,
  head: 1.57,
  upperArmL: -1.0,
  forearmL: 1.15,
  upperArmR: -1.15,
  forearmR: 1.3,
  thighL: -1.35,
  shinL: -1.62,
  thighR: -1.85,
  shinR: -1.7,
};

/** Blend two angles along the shortest way round (k = 0 → a, 1 → b). */
export function lerpAngle(a: number, b: number, k: number): number {
  let d = b - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return a + d * k;
}
