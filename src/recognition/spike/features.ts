/**
 * M1 spike feature extraction: turns raw landmarks into the few body measurements the
 * rough detectors need. Deliberately simple (no filtering); M2 replaces this with the
 * proper pipeline (One-Euro filter, calibration, ring buffer).
 */
import { POSE } from '@/tracking/landmarks';
import type { PoseData, Point } from '@/tracking/types';
import { angleDeg, dist, dist2d, mid } from './geometry';

export type Side = 'left' | 'right';
export const SIDES: readonly Side[] = ['left', 'right'];

export interface ArmFeatures {
  /** 3D elbow angle from world landmarks (degrees, 180 = straight). Robust to facing the camera. */
  readonly elbowAngle3d: number;
  /** 2D elbow angle from image landmarks. Foreshortens when punching toward the camera. */
  readonly elbowAngle2d: number;
  /** Wrist speed in world space, metres per second. */
  readonly wristSpeed3d: number;
  /** Shoulder-to-wrist distance in the image, in shoulder widths. */
  readonly reach2d: number;
  /** Wrist speed in the image, shoulder widths per second. */
  readonly wristSpeed2d: number;
  /** Wrist is above hip height in the image. */
  readonly wristAboveHip: boolean;
  readonly visible: boolean;
}

export interface LegFeatures {
  /** How far this ankle is raised above the other ankle, in torso lengths (image). */
  readonly lift: number;
  /** Upward speed of this ankle, torso lengths per second (positive = rising). */
  readonly riseSpeed: number;
  /** Ankle is at or above hip height. */
  readonly aboveHip: boolean;
  readonly visible: boolean;
}

export interface FeatureFrame {
  readonly t: number;
  readonly arms: Readonly<Record<Side, ArmFeatures>>;
  readonly legs: Readonly<Record<Side, LegFeatures>>;
  /** Block pose: fists together in front of the face, forearms upright. */
  readonly guardPose: boolean;
  readonly shoulderWidth: number;
  readonly torsoLength: number;
}

const VIS = 0.5;

function lm(points: readonly Point[], i: number): Point {
  const p = points[i];
  if (!p) throw new Error(`missing landmark ${i}`);
  return p;
}

const ARM = {
  left: { shoulder: POSE.leftShoulder, elbow: POSE.leftElbow, wrist: POSE.leftWrist },
  right: { shoulder: POSE.rightShoulder, elbow: POSE.rightElbow, wrist: POSE.rightWrist },
} as const;

const LEG = {
  left: { ankle: POSE.leftAnkle, other: POSE.rightAnkle },
  right: { ankle: POSE.rightAnkle, other: POSE.leftAnkle },
} as const;

export class FeatureExtractor {
  private prev: { t: number; pose: PoseData; sw: number; torso: number } | null = null;

  reset(): void {
    this.prev = null;
  }

  update(t: number, pose: PoseData): FeatureFrame | null {
    const img = pose.image;
    const world = pose.world;
    const ls = lm(img, POSE.leftShoulder);
    const rs = lm(img, POSE.rightShoulder);
    const lh = lm(img, POSE.leftHip);
    const rh = lm(img, POSE.rightHip);
    const sw = dist2d(ls, rs);
    const hipMid = mid(lh, rh);
    const torso = dist2d(mid(ls, rs), hipMid);
    if (sw < 1e-3 || torso < 1e-3) return null;

    const prev = this.prev && t > this.prev.t ? this.prev : null;
    const dt = prev ? (t - prev.t) / 1000 : 0;

    const arms = {} as Record<Side, ArmFeatures>;
    const legs = {} as Record<Side, LegFeatures>;

    for (const side of SIDES) {
      const a = ARM[side];
      const s = lm(img, a.shoulder);
      const e = lm(img, a.elbow);
      const w = lm(img, a.wrist);
      const ws = lm(world, a.shoulder);
      const we = lm(world, a.elbow);
      const ww = lm(world, a.wrist);
      let wristSpeed3d = 0;
      let wristSpeed2d = 0;
      if (prev && dt > 0) {
        wristSpeed3d = dist(ww, lm(prev.pose.world, a.wrist)) / dt;
        wristSpeed2d = dist2d(w, lm(prev.pose.image, a.wrist)) / prev.sw / dt;
      }
      arms[side] = {
        elbowAngle3d: angleDeg(ws, we, ww),
        elbowAngle2d: angleDeg({ ...s, z: 0 }, { ...e, z: 0 }, { ...w, z: 0 }),
        wristSpeed3d,
        reach2d: dist2d(s, w) / sw,
        wristSpeed2d,
        wristAboveHip: w.y < hipMid.y,
        visible: s.v > VIS && e.v > VIS && w.v > VIS,
      };

      const l = LEG[side];
      const ankle = lm(img, l.ankle);
      const other = lm(img, l.other);
      let riseSpeed = 0;
      if (prev && dt > 0) {
        // Image y grows downward, so rising means y decreasing.
        riseSpeed = (lm(prev.pose.image, l.ankle).y - ankle.y) / prev.torso / dt;
      }
      legs[side] = {
        lift: (other.y - ankle.y) / torso,
        riseSpeed,
        aboveHip: ankle.y <= hipMid.y + 0.1 * torso,
        visible: ankle.v > VIS && other.v > VIS,
      };
    }

    // Block pose must be clearly different from the normal fight stance (fists up by the
    // chin): fists close together and covering the face, forearms upright.
    const nose = lm(img, POSE.nose);
    const guardSide = (side: Side): boolean => {
      const w = lm(img, ARM[side].wrist);
      const e = lm(img, ARM[side].elbow);
      return dist2d(w, nose) < 0.6 * sw && e.y > w.y && w.v > VIS && e.v > VIS;
    };
    const fistsTogether = dist2d(lm(img, POSE.leftWrist), lm(img, POSE.rightWrist)) < 0.8 * sw;

    this.prev = { t, pose, sw, torso };
    return {
      t,
      arms,
      legs,
      guardPose: fistsTogether && guardSide('left') && guardSide('right'),
      shoulderWidth: sw,
      torsoLength: torso,
    };
  }
}
