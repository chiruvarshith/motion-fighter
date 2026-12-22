/**
 * Mirroring channel v2: the few things about your posture that a front camera sees
 * reliably, read from the *image* landmarks (not depth, which is the noisiest axis):
 *   crouch · hop · sideways lean · how high each hand is held.
 * The side-view fighter uses these to look alive and follow you; they never trigger actions.
 * No calibration: the standing reference is learned on the fly.
 */
import { POSE } from '@/tracking/landmarks';
import type { Point, PoseData } from '@/tracking/types';

export interface Posture {
  /** 0 = standing tall, 1 = deep crouch. */
  readonly crouch: number;
  /** Feet off the floor, in torso lengths (0 when grounded). */
  readonly hop: number;
  /** Upper body over the hips, toward the opponent = positive, in torso lengths (−1..1). */
  readonly lean: number;
  /** Hand height: 0 = hip, 1 = shoulder, ~1.4 = chin, 2 = above head. */
  readonly handL: number;
  readonly handR: number;
  /** Whether hands/legs were seen well enough to use (else the fighter uses its default). */
  readonly armsSeen: { readonly left: boolean; readonly right: boolean };
  /**
   * How far each fist is out from the shoulder, as a fraction of arm length (guard ≈ 0.5,
   * full punch ≈ 1). The same number the punch detector uses, so the fighter's arm shows
   * what the detector sees. Filled in from the 3D features by MotionInput.
   */
  readonly reachL: number;
  readonly reachR: number;
  /** How high each foot is lifted, in torso lengths (0 = on the floor). From the 3D features. */
  readonly liftL: number;
  readonly liftR: number;
  /** Hips in view. Without them, only the arms are read (no crouch, lean or hop). */
  readonly hipsSeen: boolean;
  readonly legsSeen: boolean;
}

export const NEUTRAL_POSTURE: Posture = {
  crouch: 0,
  hop: 0,
  lean: 0,
  handL: 1.35,
  handR: 1.35,
  reachL: 0.5,
  reachR: 0.5,
  liftL: 0,
  liftR: 0,
  armsSeen: { left: false, right: false },
  hipsSeen: false,
  legsSeen: false,
};

const VIS = 0.5;
/** Wrists near the face often get lower confidence, but are still usable for hand height. */
const ARM_VIS = 0.3;
/** Typical torso height (shoulders → hips) in shoulder widths, when the hips are out of view. */
const TORSO_PER_SHOULDER_WIDTH = 1.45;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

export class PostureReader {
  /** Hip-to-ankle height over torso length when standing (learned, slowly decaying max). */
  private standingLeg: number | null = null;
  /** Lowest ankle position seen recently (image y grows down) = floor. */
  private floorY: number | null = null;
  /** Which way the fighter faces; lean toward the opponent is positive. */
  facing: 'right' | 'left' = 'right';

  /** @param aspect camera width / height, so x and y distances compare fairly. */
  constructor(public aspect = 16 / 9) {}

  reset(): void {
    this.standingLeg = null;
    this.floorY = null;
  }

  read(pose: PoseData, dtMs: number): Posture {
    const p = pose.image;
    const at = (i: number): Point | undefined => p[i];
    const ls = at(POSE.leftShoulder);
    const rs = at(POSE.rightShoulder);
    const lh = at(POSE.leftHip);
    const rh = at(POSE.rightHip);
    if (!ls || !rs || Math.min(ls.v, rs.v) < VIS) return NEUTRAL_POSTURE;

    const sy = (ls.y + rs.y) / 2;
    const sx = (ls.x + rs.x) / 2;
    // Close to the camera or sitting, the hips are out of view: estimate where they'd be
    // from the shoulder width, so the arms still follow you.
    const hipsSeen = !!lh && !!rh && Math.min(lh.v, rh.v) >= VIS;
    const shoulderWidth = Math.hypot((ls.x - rs.x) * this.aspect, ls.y - rs.y);
    const hy = hipsSeen ? (lh.y + rh.y) / 2 : sy + shoulderWidth * TORSO_PER_SHOULDER_WIDTH;
    const hx = hipsSeen ? (lh.x + rh.x) / 2 : sx;
    const torso = Math.hypot((sx - hx) * this.aspect, sy - hy);
    if (torso < 1e-3) return NEUTRAL_POSTURE;

    // Hands: height between hip (0) and shoulder (1), per side.
    const hand = (wristIdx: number, shoulderY: number): number | null => {
      const w = at(wristIdx);
      if (!w || w.v < ARM_VIS) return null;
      return clamp((hy - w.y) / (hy - shoulderY || torso), -0.5, 2.5);
    };
    const handL = hand(POSE.leftWrist, ls.y);
    const handR = hand(POSE.rightWrist, rs.y);

    // Lean: image x of shoulders vs hips; the screen shows a mirror image, so flip x.
    const leanScreen = -((sx - hx) * this.aspect) / torso;
    const lean = hipsSeen ? clamp(this.facing === 'right' ? leanScreen : -leanScreen, -1, 1) : 0;

    // Legs: crouch from how much the hip-to-ankle height shrinks; hop from ankles leaving the floor.
    const la = at(POSE.leftAnkle);
    const ra = at(POSE.rightAnkle);
    let crouch = 0;
    let hop = 0;
    const legsSeen = hipsSeen && !!la && !!ra && Math.min(la.v, ra.v) >= VIS;
    if (legsSeen) {
      const ankleY = Math.max(la.y, ra.y); // lower foot
      const decay = Math.exp(-dtMs / 20000); // forget an old standing height over ~20 s
      this.floorY =
        this.floorY === null ? ankleY : Math.max(ankleY, this.floorY - (1 - decay) * 0.05);
      const bothUp = (this.floorY - ankleY) / torso;
      hop = bothUp > 0.12 ? bothUp : 0;

      const leg = (ankleY - hy) / torso;
      if (hop === 0) {
        this.standingLeg =
          this.standingLeg === null
            ? leg
            : Math.max(leg, this.standingLeg * decay + leg * (1 - decay));
      }
      const ratio = this.standingLeg ? leg / this.standingLeg : 1;
      crouch = hop > 0 ? 0 : clamp((0.97 - ratio) / 0.3, 0, 1);
    }

    return {
      crouch,
      hop,
      lean,
      handL: handL ?? NEUTRAL_POSTURE.handL,
      handR: handR ?? NEUTRAL_POSTURE.handR,
      reachL: NEUTRAL_POSTURE.reachL,
      reachR: NEUTRAL_POSTURE.reachR,
      liftL: 0,
      liftR: 0,
      armsSeen: { left: handL !== null, right: handR !== null },
      hipsSeen,
      legsSeen,
    };
  }
}
