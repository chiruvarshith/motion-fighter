import { describe, expect, it } from 'vitest';
import { POSE } from '@/tracking/landmarks';
import type { Point, PoseData } from '@/tracking/types';
import { syntheticPose } from '@/recognition/spike/syntheticPose';
import { PostureReader } from './posture';

/** Moves image landmarks: (index) => dx, dy. */
function edit(pose: PoseData, f: (i: number, p: Point) => Partial<Point>): PoseData {
  return { ...pose, image: pose.image.map((p, i) => ({ ...p, ...f(i, p) })) };
}
const upper = new Set<number>([0, 11, 12, 13, 14, 15, 16]);
const legsOnly = new Set<number>([25, 26, 27, 28]);

describe('PostureReader', () => {
  const standing = syntheticPose({});

  it('reads hand height from the image: guard near the chin, hands down at the hips', () => {
    const r = new PostureReader(1);
    const guard = r.read(syntheticPose({ guard: true }), 33);
    expect(guard.handL).toBeGreaterThan(1.2);
    const down = r.read(
      edit(standing, (i, p) =>
        i === POSE.leftWrist || i === POSE.rightWrist ? { y: p.y + 0.15 } : {},
      ),
      33,
    );
    expect(down.handL).toBeLessThan(0.6);
  });

  it('reads a crouch when the hips drop toward the feet', () => {
    const r = new PostureReader(1);
    for (let i = 0; i < 30; i++) r.read(standing, 33); // learn standing height
    expect(r.read(standing, 33).crouch).toBe(0);
    // Everything above the knees moves down by 40 % of the leg height.
    const dy = 0.85 * 0.3 * 0.4;
    const crouched = edit(standing, (i, p) => (legsOnly.has(i) && i >= 27 ? {} : { y: p.y + dy }));
    expect(r.read(crouched, 33).crouch).toBeGreaterThan(0.8);
  });

  it('reads a hop when both feet leave the floor, without calling it a crouch', () => {
    const r = new PostureReader(1);
    for (let i = 0; i < 30; i++) r.read(standing, 33);
    const hop = edit(standing, (_i, p) => ({ y: p.y - 0.05 }));
    const out = r.read(hop, 33);
    expect(out.hop).toBeGreaterThan(0.2);
    expect(out.crouch).toBe(0);
  });

  it('reads leaning toward the opponent as positive (facing right, mirrored screen)', () => {
    const r = new PostureReader(1);
    // Upper body moves to the camera's left (= the player's right = screen right in the mirror).
    const leanRight = edit(standing, (i, p) => (upper.has(i) ? { x: p.x - 0.04 } : {}));
    expect(r.read(leanRight, 33).lean).toBeGreaterThan(0.2);
    r.facing = 'left';
    expect(r.read(leanRight, 33).lean).toBeLessThan(-0.2);
  });

  it('marks hands as unseen when their visibility is low', () => {
    const r = new PostureReader(1);
    const out = r.read(
      edit(standing, (i) => (i === POSE.rightWrist ? { v: 0.1 } : {})),
      33,
    );
    expect(out.armsSeen).toEqual({ left: true, right: false });
  });

  it('still reads the hands when the hips are out of view (close to the camera / sitting)', () => {
    const r = new PostureReader(1);
    const close = edit(syntheticPose({ guard: true }), (i) =>
      i >= 23 ? { v: 0.1 } : i === POSE.leftWrist || i === POSE.rightWrist ? { v: 0.4 } : {},
    );
    const out = r.read(close, 33);
    expect(out.hipsSeen).toBe(false);
    expect(out.armsSeen).toEqual({ left: true, right: true });
    expect(out.handL).toBeGreaterThan(1.1);
    expect(out.crouch).toBe(0);
    expect(out.lean).toBe(0);
  });
});
