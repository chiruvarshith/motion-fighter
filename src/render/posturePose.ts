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
  if (p.armsSeen.left) [pose.upperArmL, pose.forearmL] = armFor(p.handL);
  if (p.armsSeen.right) {
    const [u, f] = armFor(p.handR);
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

  // Hop: tuck the legs a little, lift the hips.
  const tuck = Math.min(1, p.hop * 2);
  pose.shinL -= 0.4 * tuck;
  pose.shinR -= 0.4 * tuck;
  return { pose, lift: p.hop * torsoLength };
}
