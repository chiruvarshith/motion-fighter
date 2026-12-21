/**
 * Action channel animations (plan §5, layer L1): authored poses for attacks, block and
 * walking, timed from the sim's frame data so the hit lands exactly when the pose does.
 * Each clip returns target angles plus a weight per bone; FighterView blends them over the
 * mirrored pose (layer L2).
 */
import { GUARD_POSE, type Bone, type SidePose } from '@/input/mirror';
import type { FighterState } from '@/core/combat/training';
import type { MoveId } from '@/core/combat/moves';

export interface ClipOutput {
  readonly pose: Partial<SidePose>;
  readonly weight: Partial<Record<Bone, number>>;
}

/** Peak poses at the moment of impact. */
const IMPACT: Record<MoveId, Partial<SidePose>> = {
  'punch-left': { upperArmL: 0.06, forearmL: 0.03, torso: 1.4 },
  'punch-right': { upperArmR: 0.08, forearmR: 0.04, torso: 1.36 },
  'kick-low-left': { thighL: -0.5, shinL: -0.7, torso: 1.72 },
  'kick-low-right': { thighR: -0.5, shinR: -0.7, torso: 1.72 },
  'kick-high-left': { thighL: 0.25, shinL: 0.38, torso: 1.9, upperArmL: -0.6 },
  'kick-high-right': { thighR: 0.25, shinR: 0.38, torso: 1.9, upperArmR: -0.6 },
};

const BLOCK: Partial<SidePose> = {
  upperArmL: -0.3,
  forearmL: 1.5,
  upperArmR: -0.42,
  forearmR: 1.55,
  torso: 1.55,
};

const easeOut = (t: number): number => 1 - (1 - t) * (1 - t);
const easeInOut = (t: number): number => (t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t));

function lerpPose(a: Partial<SidePose>, b: Partial<SidePose>, k: number): Partial<SidePose> {
  const out: Partial<SidePose> = {};
  for (const key of Object.keys(b) as Bone[]) {
    const from = a[key] ?? GUARD_POSE[key];
    out[key] = from + ((b[key] ?? from) - from) * k;
  }
  return out;
}

const weights = (pose: Partial<SidePose>, w: number): Partial<Record<Bone, number>> =>
  Object.fromEntries(Object.keys(pose).map((k) => [k, w]));

export function actionClip(f: FighterState): ClipOutput | null {
  const a = f.action;
  if (a) {
    const { startup, active, recovery } = a.move;
    const impact = IMPACT[a.move.id];
    const frame = a.frame;
    let k: number;
    let w: number;
    if (frame < startup) {
      k = easeOut((frame + 1) / startup);
      w = Math.min(1, (frame + 1) / 2);
    } else if (frame < startup + active) {
      k = 1;
      w = 1;
    } else {
      const r = (frame - startup - active) / recovery;
      k = 1 - easeInOut(r);
      w = 1 - r * r; // hand control back to the mirror gradually
    }
    const pose = lerpPose(GUARD_POSE, impact, k);
    return { pose, weight: weights(pose, w) };
  }
  if (f.blocking) return { pose: BLOCK, weight: weights(BLOCK, 1) };
  if (f.walk !== 0) {
    const p = f.walkPhase * 0.16;
    const swing = 0.38;
    const pose: Partial<SidePose> = {
      thighL: -Math.PI / 2 + swing * Math.sin(p),
      shinL: -Math.PI / 2 + swing * Math.sin(p) - 0.35 * Math.max(0, Math.sin(p + 1.6)),
      thighR: -Math.PI / 2 - swing * Math.sin(p),
      shinR: -Math.PI / 2 - swing * Math.sin(p) - 0.35 * Math.max(0, -Math.sin(p + 1.6)),
    };
    return { pose, weight: weights(pose, 0.85) };
  }
  return null;
}
