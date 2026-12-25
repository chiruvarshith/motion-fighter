import { describe, expect, it } from 'vitest';
import { pickBest, SPEED_SETUPS, type SpeedResult } from './setups';
import type { SegmentSummary } from './stats';

function result(i: number, fps: number, latency: number, coverage: number): SpeedResult {
  const summary = {
    frames: 100,
    fps,
    latencyMs: { p50: latency, p95: latency },
    hands: { coverage },
  } as unknown as SegmentSummary;
  const setup = SPEED_SETUPS[i];
  if (!setup) throw new Error('no setup');
  return { setup, summary };
}

describe('pickBest', () => {
  it('picks the fastest setup', () => {
    expect(pickBest([result(0, 15, 50, 0.9), result(1, 27, 55, 0.9)])?.setup.id).toBe('overlap');
  });

  it('skips a faster setup with too much delay or clearly worse hand tracking', () => {
    const r = pickBest([
      result(1, 24, 55, 0.92),
      result(2, 29, 90, 0.92), // too slow to answer
      result(3, 30, 50, 0.8), // loses hands
    ]);
    expect(r?.setup.id).toBe('overlap');
  });

  it('falls back to the fastest if none meets every rule, and null for nothing', () => {
    expect(pickBest([result(0, 10, 90, 0.5), result(1, 12, 95, 0.5)])?.setup.id).toBe('overlap');
    expect(pickBest([])).toBeNull();
  });
});
