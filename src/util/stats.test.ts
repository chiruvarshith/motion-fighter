import { describe, expect, it } from 'vitest';
import { percentile, RollingStat } from './stats';

describe('percentile', () => {
  it('uses nearest rank', () => {
    const v = [5, 1, 4, 2, 3];
    expect(percentile(v, 50)).toBe(3);
    expect(percentile(v, 95)).toBe(5);
    expect(percentile(v, 0)).toBe(1);
    expect(percentile([], 50)).toBeNaN();
  });
});

describe('RollingStat', () => {
  it('computes rate, mean and drops old samples', () => {
    const s = new RollingStat(1000);
    for (let i = 0; i <= 30; i++) s.add(i * (1000 / 30), 10);
    expect(s.rate(1000)).toBeCloseTo(30, 0);
    expect(s.mean()).toBe(10);
    s.add(3000, 20);
    expect(s.count).toBe(1);
    expect(s.mean()).toBe(20);
  });
});
