/**
 * Turns the reliable posture signals (crouch, hop, lean, hand height) into a side-view
 * pose. Everything else comes from authored animation, so the fighter moves smoothly
 * instead of copying noisy depth estimates.
 */
import type { Posture } from '@/input/posture';
import { GUARD_POSE, type SidePose } from './sidePose';

/** Arm angles (upper arm, forearm) by hand height: 0 = hip, 1 = shoulder, 1.35 = chin. */
const ARM_KEYS: readonly (readonly [h: number, upper: number, fore: number])[] = [
  [0, -1.5, -1.35],
  [0.7, -1.35, 0.15],
  [1.35, GUARD_POSE.upperArmL, GUARD_POSE.forearmL],
  [2.0, 0.85, 1.45],
];

function armFor(h: number): [number, number] {
  const first = ARM_KEYS[0]!;
  const last = ARM_KEYS[ARM_KEYS.length - 1]!;
  if (h <= first[0]) return [first[1], first[2]];
  if (h >= last[0]) return [last[1], last[2]];
  for (let i = 1; i < ARM_KEYS.length; i++) {
    const a = ARM_KEYS[i - 1]!;
    const b = ARM_KEYS[i]!;
    if (h <= b[0]) {
      const k = (h - a[0]) / (b[0] - a[0]);
      const s = k * k * (3 - 2 * k);
      return [a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s];
    }
  }
  return [last[1], last[2]];
}

const lerp = (a: number, b: number, k: number): number => a + (b - a) * k;
const smooth = (lo: number, hi: number, v: number): number => {
  const t = Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};

/**
 * Straightens the arm toward the fist's height as reach grows (0.6 → bent, 0.92 → straight).
 * Below chest height reach is ignored: a hanging arm also has a long reach.
 */
function reachArm(bent: [number, number], h: number, reach: number): [number, number] {
  const k = smooth(0.6, 0.92, reach) * smooth(0.6, 0.9, h);
  const aim = Math.min(1.1, Math.max(-0.9, (h - 1.15) * 1.1));
  return [lerp(bent[0], aim, k), lerp(bent[1], aim, k)];
}

/** Knee comes up and the shin swings forward as the foot lifts (0 → floor, ~1.1 → hip height). */
function liftLeg(thigh: number, shin: number, lift: number): [number, number] {
  const k = smooth(0.05, 1.1, lift);
  return [lerp(thigh, 0.1, k), lerp(shin, -0.25, k)];
}

export interface PostureLook {
  readonly pose: SidePose;
  /** Extra hip height for hops, arena units. */
  readonly lift: number;
}

export function posturePose(p: Posture, torsoLength: number): PostureLook {
  const pose: SidePose = { ...GUARD_POSE };
  // Far arm keeps its slightly different guard angles.
  const farDu = GUARD_POSE.upperArmR - GUARD_POSE.upperArmL;
  const farDf = GUARD_POSE.forearmR - GUARD_POSE.forearmL;
  if (p.armsSeen.left)
    [pose.upperArmL, pose.forearmL] = reachArm(armFor(p.handL), p.handL, p.reachL);
  if (p.armsSeen.right) {
    const [u, f] = reachArm(armFor(p.handR), p.handR, p.reachR);
    pose.upperArmR = u + farDu;
    pose.forearmR = f + farDf;
  }

  const c = p.crouch;
  pose.thighL = lerp(GUARD_POSE.thighL, -0.55, c);
  pose.shinL = lerp(GUARD_POSE.shinL, -2.15, c);
  pose.thighR = lerp(GUARD_POSE.thighR, -1.15, c);
  pose.shinR = lerp(GUARD_POSE.shinR, -2.45, c);
  pose.torso = GUARD_POSE.torso - 0.2 * c - 0.35 * p.lean;
  pose.head = GUARD_POSE.head - 0.12 * p.lean;

  [pose.thighL, pose.shinL] = liftLeg(pose.thighL, pose.shinL, p.liftL);
  [pose.thighR, pose.shinR] = liftLeg(pose.thighR, pose.shinR, p.liftR);

  // Hop: tuck the legs a little, lift the hips.
  const tuck = Math.min(1, p.hop * 2);
  pose.shinL -= 0.4 * tuck;
  pose.shinR -= 0.4 * tuck;
  return { pose, lift: p.hop * torsoLength };
}
