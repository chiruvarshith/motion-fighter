import { describe, expect, it } from 'vitest';
import { angleDeg, dist, dist2d, mid } from './geometry';

describe('geometry', () => {
  it('computes angles in degrees', () => {
    const o = { x: 0, y: 0, z: 0 };
    expect(angleDeg({ x: 1, y: 0, z: 0 }, o, { x: 0, y: 1, z: 0 })).toBeCloseTo(90);
    expect(angleDeg({ x: 1, y: 0, z: 0 }, o, { x: -1, y: 0, z: 0 })).toBeCloseTo(180);
    expect(angleDeg({ x: 1, y: 0, z: 0 }, o, { x: 0, y: 0, z: 1 })).toBeCloseTo(90);
    expect(angleDeg(o, o, { x: 1, y: 0, z: 0 })).toBeNaN();
  });

  it('computes distances and midpoints', () => {
    expect(dist({ x: 0, y: 0, z: 0 }, { x: 1, y: 2, z: 2 })).toBeCloseTo(3);
    expect(dist2d({ x: 0, y: 0, z: 0 }, { x: 3, y: 4, z: 99 })).toBeCloseTo(5);
    expect(mid({ x: 0, y: 2, z: 4 }, { x: 2, y: 4, z: 6 })).toEqual({ x: 1, y: 3, z: 5 });
  });
});
