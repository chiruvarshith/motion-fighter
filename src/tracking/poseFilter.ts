import { OneEuroFilter, type OneEuroParams } from './oneEuro';
import type { Point, PoseData } from './types';

export interface PoseFilterParams {
  /** For image landmarks (0..1 of the frame). */
  readonly image: OneEuroParams;
  /** For world landmarks (metres). */
  readonly world: OneEuroParams;
  /** A gap longer than this (no pose) restarts the filters instead of smoothing across it. */
  readonly resetAfterMs: number;
}

export const DEFAULT_POSE_FILTER: PoseFilterParams = {
  image: { minCutoff: 1.2, beta: 6, dCutoff: 1 },
  world: { minCutoff: 1.2, beta: 4, dCutoff: 1 },
  resetAfterMs: 300,
};

/** One-Euro filters every coordinate of every landmark (image and world). */
export class PoseFilter {
  private image: OneEuroFilter[] = [];
  private world: OneEuroFilter[] = [];
  private lastT = -Infinity;

  constructor(public params: PoseFilterParams = DEFAULT_POSE_FILTER) {}

  reset(): void {
    this.image = [];
    this.world = [];
    this.lastT = -Infinity;
  }

  apply(tMs: number, pose: PoseData): PoseData {
    if (tMs - this.lastT > this.params.resetAfterMs) this.reset();
    this.lastT = tMs;
    return {
      image: this.run(this.image, this.params.image, pose.image, tMs),
      world: this.run(this.world, this.params.world, pose.world, tMs),
    };
  }

  private run(
    bank: OneEuroFilter[],
    params: OneEuroParams,
    points: readonly Point[],
    tMs: number,
  ): Point[] {
    return points.map((p, i) => {
      const base = i * 3;
      for (let k = 0; k < 3; k++) bank[base + k] ??= new OneEuroFilter(params);
      const f = (k: number, v: number): number => {
        const filt = bank[base + k];
        if (!filt) return v;
        filt.params = params;
        return filt.filter(v, tMs);
      };
      return { x: f(0, p.x), y: f(1, p.y), z: f(2, p.z), v: p.v };
    });
  }
}
