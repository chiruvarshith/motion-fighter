import { describe, expect, it } from 'vitest';
import { syntheticPose } from '@/recognition/spike/syntheticPose';
import { GUARD_POSE, lerpAngle, mirrorPose } from './mirror';

const deg = (r: number): number => (r * 180) / Math.PI;

describe('mirrorPose', () => {
  it('turns a punch at the camera into a forward punch in the side view', () => {
    const { pose, confidence } = mirrorPose(syntheticPose({ elbow: { right: 178 } }));
    expect(deg(pose.upperArmR)).toBeCloseTo(0, 0); // straight forward
    expect(Math.abs(deg(pose.forearmR))).toBeLessThan(5);
    expect(confidence.upperArmR).toBeGreaterThan(0.9);
  });

  it('shows a guard arm as upper arm forward, forearm up and back', () => {
    // syntheticPose default: upper arm at the camera, elbow bent to 60°.
    const { pose } = mirrorPose(syntheticPose({}));
    expect(deg(pose.upperArmL)).toBeCloseTo(0, 0);
    expect(deg(pose.forearmL)).toBeCloseTo(120, 0);
  });

  it('keeps the torso upright and legs pointing down when standing', () => {
    const { pose } = mirrorPose(syntheticPose({}));
    expect(deg(pose.torso)).toBeCloseTo(90, 0);
    expect(deg(pose.thighL)).toBeCloseTo(-90, 0);
    expect(deg(pose.shinR)).toBeCloseTo(-90, 0);
  });

  it('shows a leg raised toward the camera as a forward kick', () => {
    const { pose } = mirrorPose(syntheticPose({ ankleLift: { left: 0.6 } }));
    // Ankle moved up and toward the camera: the shin tilts forward.
    expect(deg(pose.shinL)).toBeGreaterThan(-90);
  });

  it('falls back to the guard pose for bones pointing sideways', () => {
    const p = syntheticPose({});
    const world = p.world.map((pt, i) =>
      // Right arm straight out to the side (along x only).
      i === 14
        ? { ...pt, x: -0.46, y: -0.5, z: 0 }
        : i === 16
          ? { ...pt, x: -0.72, y: -0.5, z: 0 }
          : pt,
    );
    const { pose, confidence } = mirrorPose({ ...p, world });
    expect(confidence.upperArmR).toBe(0);
    expect(pose.upperArmR).toBe(GUARD_POSE.upperArmR);
  });
});

describe('lerpAngle', () => {
  it('takes the short way round', () => {
    expect(lerpAngle(3, -3, 0.5)).toBeCloseTo(Math.PI, 1);
    expect(lerpAngle(0, 1, 0.25)).toBeCloseTo(0.25);
  });
});
