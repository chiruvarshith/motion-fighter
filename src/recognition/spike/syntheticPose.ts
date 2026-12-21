/**
 * Builds simple synthetic poses for unit tests. Not anatomically perfect; just consistent
 * enough that the spike features behave like a real person standing facing the camera.
 */
import { POSE, POSE_LANDMARK_COUNT } from '@/tracking/landmarks';
import type { Point, PoseData } from '@/tracking/types';
import type { Side } from './features';

export interface SyntheticPoseOptions {
  /** Elbow angle in degrees (180 = straight) for each arm. The arm points at the camera. */
  readonly elbow?: Partial<Record<Side, number>>;
  /** Ankle lift in metres for each leg. */
  readonly ankleLift?: Partial<Record<Side, number>>;
  /** Put both fists by the face (guard / block). */
  readonly guard?: boolean;
  /** Exact world positions (metres) for an arm's elbow and wrist; overrides `elbow`. */
  readonly arms?: Partial<Record<Side, ArmOverride>>;
}

export interface P3 {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

export interface ArmOverride {
  readonly elbow: P3;
  readonly wrist: P3;
}

/** Linear blend between two arm positions (0 = a, 1 = b). */
export function lerpArm(a: ArmOverride, b: ArmOverride, k: number): ArmOverride {
  const l = (p: P3, q: P3): P3 => ({
    x: p.x + (q.x - p.x) * k,
    y: p.y + (q.y - p.y) * k,
    z: p.z + (q.z - p.z) * k,
  });
  return { elbow: l(a.elbow, b.elbow), wrist: l(a.wrist, b.wrist) };
}

const UPPER_ARM = 0.28;
const FOREARM = 0.26;

/** World (metres, hip-centred, y down, z toward camera negative) to image (0..1). */
function project(p: P3): Point {
  return { x: 0.5 + p.x * 0.3, y: 0.45 + p.y * 0.3, z: p.z, v: 0.99 };
}

export function syntheticPose(opts: SyntheticPoseOptions = {}): PoseData {
  const world: { x: number; y: number; z: number }[] = Array.from(
    { length: POSE_LANDMARK_COUNT },
    () => ({ x: 0, y: 0, z: 0 }),
  );
  const set = (i: number, p: P3): void => {
    world[i] = { ...p };
  };

  set(POSE.nose, { x: 0, y: -0.72, z: -0.05 });
  set(POSE.leftShoulder, { x: 0.18, y: -0.5, z: 0 });
  set(POSE.rightShoulder, { x: -0.18, y: -0.5, z: 0 });
  set(POSE.leftHip, { x: 0.1, y: 0, z: 0 });
  set(POSE.rightHip, { x: -0.1, y: 0, z: 0 });
  set(POSE.leftKnee, { x: 0.1, y: 0.42, z: 0 });
  set(POSE.rightKnee, { x: -0.1, y: 0.42, z: 0 });

  for (const side of ['left', 'right'] as const) {
    const sx = side === 'left' ? 0.18 : -0.18;
    const shoulder = { x: sx, y: -0.5, z: 0 };
    const elbowIdx = side === 'left' ? POSE.leftElbow : POSE.rightElbow;
    const wristIdx = side === 'left' ? POSE.leftWrist : POSE.rightWrist;
    const override = opts.arms?.[side];
    if (override) {
      set(elbowIdx, override.elbow);
      set(wristIdx, override.wrist);
    } else if (opts.guard) {
      set(elbowIdx, { x: sx * 0.8, y: -0.4, z: -0.15 });
      set(wristIdx, { x: sx * 0.35, y: -0.68, z: -0.2 });
    } else {
      // Upper arm points straight at the camera; forearm bends upward by (180 - angle).
      const angle = opts.elbow?.[side] ?? 60;
      const bend = ((180 - angle) * Math.PI) / 180;
      const elbow = { x: sx, y: shoulder.y, z: -UPPER_ARM };
      set(elbowIdx, elbow);
      set(wristIdx, {
        x: sx,
        y: elbow.y - FOREARM * Math.sin(bend),
        z: elbow.z - FOREARM * Math.cos(bend),
      });
    }

    const ankleIdx = side === 'left' ? POSE.leftAnkle : POSE.rightAnkle;
    const lift = opts.ankleLift?.[side] ?? 0;
    set(ankleIdx, { x: side === 'left' ? 0.1 : -0.1, y: 0.85 - lift, z: lift > 0 ? -lift : 0 });
  }

  return {
    world: world.map((p) => ({ ...p, v: 0.99 })),
    image: world.map(project),
  };
}
