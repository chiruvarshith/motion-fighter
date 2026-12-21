/**
 * Mirroring channel (plan §1, §5): the player's 3D pose seen from the side.
 *
 * The player faces the camera; the fighter faces sideways. Projecting MediaPipe's world
 * landmarks onto the side plane makes "toward the camera" the fighter's forward and "up"
 * stay up, so a punch at the camera becomes a punch forward on screen. Purely visual:
 * never used for gameplay decisions.
 */
import { POSE } from '@/tracking/landmarks';
import type { Point, PoseData } from '@/tracking/types';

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

/** Fighting-stance guard pose, used when tracking can't see a bone well. */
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

const BONE_POINTS: Record<Bone, readonly [number, number] | 'torso' | 'head'> = {
  torso: 'torso',
  head: 'head',
  upperArmL: [POSE.leftShoulder, POSE.leftElbow],
  forearmL: [POSE.leftElbow, POSE.leftWrist],
  upperArmR: [POSE.rightShoulder, POSE.rightElbow],
  forearmR: [POSE.rightElbow, POSE.rightWrist],
  thighL: [POSE.leftHip, POSE.leftKnee],
  shinL: [POSE.leftKnee, POSE.leftAnkle],
  thighR: [POSE.rightHip, POSE.rightKnee],
  shinR: [POSE.rightKnee, POSE.rightAnkle],
};

export interface MirrorResult {
  readonly pose: SidePose;
  /** 0..1 per bone: how much of the bone lies in the side plane and is visible. */
  readonly confidence: Record<Bone, number>;
}

const mid = (a: Point, b: Point): Point => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
  z: (a.z + b.z) / 2,
  v: Math.min(a.v, b.v),
});

const smoothstep = (lo: number, hi: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};

/** Blend two angles along the shortest way round (k = 0 → a, 1 → b). */
export function lerpAngle(a: number, b: number, k: number): number {
  let d = b - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return a + d * k;
}

/**
 * World landmarks: metres, y down, smaller z = closer to the camera. In the side view,
 * forward = toward the camera (−z) and up = −y.
 */
function sideAngle(a: Point, b: Point): { angle: number; inPlane: number } {
  const fwd = -(b.z - a.z);
  const up = -(b.y - a.y);
  const len3d = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  const len2d = Math.hypot(fwd, up);
  return { angle: Math.atan2(up, fwd), inPlane: len3d > 1e-6 ? len2d / len3d : 0 };
}

export function mirrorPose(
  pose: PoseData,
  fallback: Readonly<SidePose> = GUARD_POSE,
): MirrorResult {
  const w = pose.world;
  const at = (i: number): Point | undefined => w[i];
  const out = { ...fallback };
  const confidence = {} as Record<Bone, number>;

  for (const bone of BONES) {
    const spec = BONE_POINTS[bone];
    let a: Point | undefined;
    let b: Point | undefined;
    if (spec === 'torso' || spec === 'head') {
      const ls = at(POSE.leftShoulder);
      const rs = at(POSE.rightShoulder);
      const lh = at(POSE.leftHip);
      const rh = at(POSE.rightHip);
      if (ls && rs && lh && rh) {
        const shoulders = mid(ls, rs);
        if (spec === 'torso') {
          a = mid(lh, rh);
          b = shoulders;
        } else {
          a = shoulders;
          b = at(POSE.nose);
        }
      }
    } else {
      a = at(spec[0]);
      b = at(spec[1]);
    }
    if (!a || !b) {
      confidence[bone] = 0;
      continue;
    }
    const { angle, inPlane } = sideAngle(a, b);
    // A bone pointing mostly sideways (along x) has no reliable side-view angle.
    const c = smoothstep(0.25, 0.6, inPlane) * smoothstep(0.3, 0.7, Math.min(a.v, b.v));
    confidence[bone] = c;
    out[bone] = lerpAngle(fallback[bone], angle, c);
  }
  return { pose: out, confidence };
}
