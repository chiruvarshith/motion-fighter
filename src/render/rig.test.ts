import { describe, expect, it } from 'vitest';
import { GUARD_POSE } from '@/input/mirror';
import { groundedHipHeight, RIG, solveRig, STANDING_HIP } from './rig';

describe('rig', () => {
  it('puts a straight-forward arm at full reach in front of the shoulder', () => {
    const j = solveRig({ ...GUARD_POSE, upperArmL: 0, forearmL: 0 }, { x: 0, y: 1 }, 1);
    expect(j.fistL.x - j.shoulderL.x).toBeCloseTo(RIG.upperArm + RIG.forearm);
    expect(j.fistL.y).toBeCloseTo(j.shoulderL.y);
  });

  it('mirrors forward when facing left', () => {
    const j = solveRig({ ...GUARD_POSE, upperArmL: 0, forearmL: 0 }, { x: 0, y: 1 }, -1);
    expect(j.fistL.x).toBeLessThan(j.shoulderL.x);
  });

  it('keeps feet on the floor: straight legs stand tall, bent knees crouch', () => {
    const straight = {
      ...GUARD_POSE,
      thighL: -Math.PI / 2,
      shinL: -Math.PI / 2,
      thighR: -Math.PI / 2,
      shinR: -Math.PI / 2,
    };
    expect(groundedHipHeight(straight)).toBeCloseTo(STANDING_HIP);
    const crouch = { ...straight, thighL: -0.6, thighR: -0.6, shinL: -2.4, shinR: -2.4 };
    expect(groundedHipHeight(crouch)).toBeLessThan(STANDING_HIP * 0.8);
  });
});
