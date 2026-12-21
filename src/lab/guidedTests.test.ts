import { describe, expect, it } from 'vitest';
import type { Detection } from '@/recognition/spike/detectors';
import { GUIDED_TESTS, scoreTest } from './guidedTests';

const def = (id: string) => {
  const d = GUIDED_TESTS.find((t) => t.id === id);
  if (!d) throw new Error(id);
  return d;
};

const det = (type: Detection['type'], side: Detection['side'], t = 100): Detection => ({
  type,
  side,
  t,
  onsetT: t - 80,
});

describe('scoreTest', () => {
  it('computes recall per punch variant and flags wrong-side punches', () => {
    const ds = [
      ...Array.from({ length: 9 }, () => det('punch-3d', 'right')),
      ...Array.from({ length: 4 }, () => det('punch-2d', 'right')),
      det('punch-3d', 'left'),
    ];
    const s = scoreTest(def('punch-right-facing'), ds, 10, 20);
    expect(s.recall['punch-3d']).toBeCloseTo(0.9);
    expect(s.recall['punch-2d']).toBeCloseTo(0.4);
    expect(s.falsePositives['punch-3d']).toBe(1);
    expect(s.onsetToDetectMs['punch-3d']).toHaveLength(9);
    expect(s.onsetToDetectMs['punch-3d']?.[0]).toBe(80);
  });

  it('caps recall at 1 and counts extra detections as false positives', () => {
    const ds = Array.from({ length: 12 }, () => det('punch-3d', 'right'));
    const s = scoreTest(def('punch-right-facing'), ds, 10, 20);
    expect(s.recall['punch-3d']).toBe(1);
    expect(s.falsePositives['punch-3d:extra']).toBe(2);
  });

  it('treats every detection in the idle test as a false positive (except block ends)', () => {
    const ds = [
      det('punch-3d', 'left'),
      det('kick-low', 'right'),
      det('block-start', 'both'),
      det('block-end', 'both'),
    ];
    const s = scoreTest(def('idle'), ds, 0, 30);
    expect(s.falsePositives).toEqual({ 'punch-3d': 1, kick: 1, block: 1 });
    expect(s.falsePositivesPerMin['punch-3d']).toBeCloseTo(2);
  });
});
