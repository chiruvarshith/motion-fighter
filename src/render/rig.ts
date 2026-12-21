/**
 * Placeholder side-view fighter rig: a bone hierarchy posed by absolute side-plane angles
 * (see SidePose). Forward kinematics only; drawing happens in FighterView. The real
 * cutout-sprite rig (M6) keeps the same bones and pose format.
 */
import type { Bone, SidePose } from '@/input/mirror';

/** Bone lengths in arena units (~metres). */
export const RIG = {
  torso: 0.55,
  neck: 0.1,
  headRadius: 0.12,
  upperArm: 0.3,
  forearm: 0.28,
  thigh: 0.46,
  shin: 0.46,
  /** Hips sit this far apart front-to-back in the side view (stance depth). */
  hipOffset: 0.04,
  shoulderOffset: 0.03,
} as const;

export interface Vec2 {
  readonly x: number;
  readonly y: number;
}

export interface RigJoints {
  readonly hips: Vec2;
  readonly chest: Vec2;
  readonly head: Vec2;
  readonly shoulderL: Vec2;
  readonly elbowL: Vec2;
  readonly fistL: Vec2;
  readonly shoulderR: Vec2;
  readonly elbowR: Vec2;
  readonly fistR: Vec2;
  readonly hipL: Vec2;
  readonly kneeL: Vec2;
  readonly footL: Vec2;
  readonly hipR: Vec2;
  readonly kneeR: Vec2;
  readonly footR: Vec2;
}

const step = (p: Vec2, angle: number, len: number, facing: 1 | -1): Vec2 => ({
  x: p.x + Math.cos(angle) * len * facing,
  y: p.y + Math.sin(angle) * len,
});

/**
 * Joint positions with the hips at `root` (arena units, y up). `facing` mirrors the
 * forward direction.
 */
export function solveRig(pose: SidePose, root: Vec2, facing: 1 | -1): RigJoints {
  const chest = step(root, pose.torso, RIG.torso, facing);
  const head = step(chest, pose.head, RIG.neck + RIG.headRadius, facing);
  const shoulderL = { x: chest.x + RIG.shoulderOffset * facing, y: chest.y };
  const shoulderR = { x: chest.x - RIG.shoulderOffset * facing, y: chest.y };
  const elbowL = step(shoulderL, pose.upperArmL, RIG.upperArm, facing);
  const elbowR = step(shoulderR, pose.upperArmR, RIG.upperArm, facing);
  const hipL = { x: root.x + RIG.hipOffset * facing, y: root.y };
  const hipR = { x: root.x - RIG.hipOffset * facing, y: root.y };
  const kneeL = step(hipL, pose.thighL, RIG.thigh, facing);
  const kneeR = step(hipR, pose.thighR, RIG.thigh, facing);
  return {
    hips: root,
    chest,
    head,
    shoulderL,
    elbowL,
    fistL: step(elbowL, pose.forearmL, RIG.forearm, facing),
    shoulderR,
    elbowR,
    fistR: step(elbowR, pose.forearmR, RIG.forearm, facing),
    hipL,
    kneeL,
    footL: step(kneeL, pose.shinL, RIG.shin, facing),
    hipR,
    kneeR,
    footR: step(kneeR, pose.shinR, RIG.shin, facing),
  };
}

/** Standing hip height with straight legs. */
export const STANDING_HIP = RIG.thigh + RIG.shin;

/**
 * Hip height that keeps the lower foot on the floor (y = 0), so bending the knees
 * crouches the fighter instead of lifting its feet. Never higher than straight legs.
 */
export function groundedHipHeight(pose: SidePose): number {
  const j = solveRig(pose, { x: 0, y: 0 }, 1);
  const lowest = Math.min(j.footL.y, j.footR.y);
  return Math.min(STANDING_HIP, -lowest);
}

export type { Bone };
