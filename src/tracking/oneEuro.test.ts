import { describe, expect, it } from 'vitest';
import { OneEuroFilter } from './oneEuro';

const FRAME = 1000 / 30;

/** Deterministic pseudo-noise in [-1, 1]. */
const noise = (i: number): number => Math.sin(i * 12.9898) * 0.5 + Math.sin(i * 78.233) * 0.5;

describe('OneEuroFilter', () => {
  it('passes the first value through', () => {
    expect(new OneEuroFilter({ minCutoff: 1, beta: 0, dCutoff: 1 }).filter(5, 0)).toBe(5);
  });

  it('strongly reduces jitter on a still signal', () => {
    const f = new OneEuroFilter({ minCutoff: 1.2, beta: 4, dCutoff: 1 });
    let rawJump = 0;
    let filtJump = 0;
    let prevRaw = 0;
    let prevFilt = 0;
    for (let i = 0; i < 120; i++) {
      const raw = 0.03 * noise(i); // ±3 cm jitter
      const out = f.filter(raw, i * FRAME);
      if (i > 30) {
        rawJump += Math.abs(raw - prevRaw);
        filtJump += Math.abs(out - prevFilt);
      }
      prevRaw = raw;
      prevFilt = out;
    }
    expect(filtJump).toBeLessThan(rawJump * 0.35);
  });

  it('follows a fast move with little lag', () => {
    const f = new OneEuroFilter({ minCutoff: 1.2, beta: 4, dCutoff: 1 });
    for (let i = 0; i < 30; i++) f.filter(0, i * FRAME);
    // 0.5 m in 5 frames (3 m/s), like a punch.
    let out = 0;
    for (let i = 1; i <= 5; i++) out = f.filter(0.1 * i, (29 + i) * FRAME);
    for (let i = 6; i <= 8; i++) out = f.filter(0.5, (29 + i) * FRAME);
    expect(out).toBeGreaterThan(0.45);
  });

  it('ignores non-increasing timestamps', () => {
    const f = new OneEuroFilter({ minCutoff: 1, beta: 0, dCutoff: 1 });
    f.filter(1, 0);
    expect(f.filter(100, 0)).toBe(1);
  });
});
