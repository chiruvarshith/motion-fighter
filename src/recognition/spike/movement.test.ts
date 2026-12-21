import { describe, expect, it } from 'vitest';
import type { FeatureFrame } from './features';
import { MovementDetector } from './movement';

const FRAME = 1000 / 30;
const SW = 0.1; // shoulder width in image units

/** Feature frames with only the fields movement uses. */
function frame(i: number, hipX: number): FeatureFrame {
  return { t: i * FRAME, hipX, hipsVisible: true, shoulderWidth: SW } as unknown as FeatureFrame;
}

function run(xs: number[], facing: 'right' | 'left' = 'right'): string[] {
  const m = new MovementDetector();
  m.facing = facing;
  return xs.flatMap((x, i) => {
    const d = m.update(frame(i, x));
    return d ? [d.type] : [];
  });
}

const hold = (n: number, x: number): number[] => Array.from({ length: n }, () => x);

describe('MovementDetector', () => {
  // The raw image is not mirrored: the player stepping to their right = smaller image x.
  const center = 0.5;
  const stepRight = center - 0.08; // 0.8 shoulder widths
  const stepLeft = center + 0.08;

  it('walks forward when the player steps toward the opponent, and stops at centre', () => {
    expect(run([...hold(30, center), ...hold(10, stepRight), ...hold(10, center)])).toEqual([
      'walk-forward-start',
      'walk-stop',
    ]);
  });

  it('walks back when stepping away', () => {
    expect(run([...hold(30, center), ...hold(10, stepLeft), ...hold(10, center)])).toEqual([
      'walk-back-start',
      'walk-stop',
    ]);
  });

  it('flips direction when the fighter faces left', () => {
    expect(run([...hold(30, center), ...hold(10, stepRight)], 'left')).toEqual(['walk-back-start']);
  });

  it('ignores small weight shifts and brief sways', () => {
    const small = center - 0.03; // 0.3 shoulder widths
    const brief = [...hold(2, stepRight), ...hold(10, center)];
    expect(run([...hold(30, center), ...hold(20, small), ...hold(10, center), ...brief])).toEqual(
      [],
    );
  });

  it('waits for the player to stand still before setting the standing spot', () => {
    // Walking into view (hips moving), then standing still at `stepRight`.
    const walkingIn = Array.from({ length: 30 }, (_, i) => 0.8 - i * 0.012);
    const settled = hold(30, stepRight);
    // Stepping left from there by 0.8 shoulder widths = walking back, so the spot was stepRight.
    expect(run([...walkingIn, ...settled, ...hold(10, center)])).toEqual(['walk-back-start']);
  });

  it('does not flicker at the edge of the walk zone', () => {
    const edge = [0.44, 0.45, 0.44, 0.45, 0.44, 0.45]; // 0.5–0.6 SW, between zones
    expect(run([...hold(30, center), ...hold(10, stepRight), ...edge, ...edge])).toEqual([
      'walk-forward-start',
    ]);
  });
});
