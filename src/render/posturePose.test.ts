import { describe, expect, it } from 'vitest';
import { NEUTRAL_POSTURE } from '@/input/posture';
import { groundedHipHeight, solveRig } from './rig';
import { posturePose } from './posturePose';
import { GUARD_POSE, lerpAngle } from './sidePose';

const seen = { left: true, right: true };

describe('posturePose', () => {
  it('is the guard pose for a neutral posture', () => {
    expect(posturePose(NEUTRAL_POSTURE, 0.55).pose).toEqual(GUARD_POSE);
  });

  it('raises the fist with the hand height', () => {
    const fist = (h: number): number => {
      const { pose } = posturePose({ ...NEUTRAL_POSTURE, armsSeen: seen, handL: h }, 0.55);
      return solveRig(pose, { x: 0, y: 1 }, 1).fistL.y;
    };
    expect(fist(0)).toBeLessThan(fist(0.7));
    expect(fist(0.7)).toBeLessThan(fist(1.35));
    expect(fist(1.35)).toBeLessThan(fist(2));
  });

  it('crouches lower as crouch grows, and leans the torso forward', () => {
    const low = posturePose({ ...NEUTRAL_POSTURE, crouch: 1 }, 0.55).pose;
    expect(groundedHipHeight(low)).toBeLessThan(groundedHipHeight(GUARD_POSE) * 0.85);
    const lean = posturePose({ ...NEUTRAL_POSTURE, lean: 1 }, 0.55).pose;
    expect(lean.torso).toBeLessThan(GUARD_POSE.torso);
  });

  it('extends the arm as reach grows, at the fist height', () => {
    const fistX = (reach: number): number => {
      const p = { ...NEUTRAL_POSTURE, armsSeen: seen, handR: 1.15, reachR: reach };
      return solveRig(posturePose(p, 0.55).pose, { x: 0, y: 1 }, 1).fistR.x;
    };
    expect(fistX(1)).toBeGreaterThan(fistX(0.5) + 0.2);
    // A hanging arm (hand at the hip) is long too, but must not read as a punch.
    const low = { ...NEUTRAL_POSTURE, armsSeen: seen, handL: 0, reachL: 1 };
    expect(posturePose(low, 0.55).pose.upperArmL).toBeLessThan(-1.3);
  });

  it('raises the knee as the foot lifts', () => {
    const foot = (lift: number): number => {
      const pose = posturePose({ ...NEUTRAL_POSTURE, liftR: lift }, 0.55).pose;
      return solveRig(pose, { x: 0, y: 1 }, 1).footR.y;
    };
    expect(foot(0.8)).toBeGreaterThan(foot(0) + 0.3);
  });

  it('lifts the hips on a hop', () => {
    expect(posturePose({ ...NEUTRAL_POSTURE, hop: 0.4 }, 0.55).lift).toBeCloseTo(0.22);
  });
});

describe('lerpAngle', () => {
  it('takes the short way round', () => {
    expect(lerpAngle(3, -3, 0.5)).toBeCloseTo(Math.PI, 1);
    expect(lerpAngle(0, 1, 0.25)).toBeCloseTo(0.25);
  });
});
