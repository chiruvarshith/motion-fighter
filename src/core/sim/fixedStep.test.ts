import { describe, expect, it } from 'vitest';
import { FixedStep, TICK_MS } from './fixedStep';

describe('FixedStep', () => {
  it('runs one tick per 60 Hz frame', () => {
    const clock = new FixedStep();
    expect(clock.advance(TICK_MS).ticks).toBe(1);
    expect(clock.advance(TICK_MS).ticks).toBe(1);
  });

  it('accumulates partial frames and reports interpolation alpha', () => {
    const clock = new FixedStep({ tickMs: 10 });
    const first = clock.advance(4);
    expect(first.ticks).toBe(0);
    expect(first.alpha).toBeCloseTo(0.4);
    const second = clock.advance(7);
    expect(second.ticks).toBe(1);
    expect(second.alpha).toBeCloseTo(0.1);
  });

  it('runs several ticks on a slow frame (e.g. 30 Hz display)', () => {
    const clock = new FixedStep({ tickMs: 10 });
    expect(clock.advance(20).ticks).toBe(2);
  });

  it('caps catch-up after a long stall and drops the rest', () => {
    const clock = new FixedStep({ tickMs: 10, maxTicksPerFrame: 3 });
    const result = clock.advance(1000);
    expect(result.ticks).toBe(3);
    expect(result.droppedMs).toBe(970);
    expect(clock.advance(0).ticks).toBe(0);
  });

  it('is deterministic for the same sequence of frame times', () => {
    const frames = [16.4, 17.1, 15.9, 33.4, 8.2, 16.7, 50, 1];
    const run = () => {
      const clock = new FixedStep();
      return frames.map((dt) => clock.advance(dt).ticks);
    };
    expect(run()).toEqual(run());
  });

  it('rejects invalid input', () => {
    expect(() => new FixedStep({ tickMs: 0 })).toThrow(RangeError);
    expect(() => new FixedStep({ maxTicksPerFrame: 0 })).toThrow(RangeError);
    expect(() => new FixedStep().advance(-1)).toThrow(RangeError);
    expect(() => new FixedStep().advance(Number.NaN)).toThrow(RangeError);
  });
});
