/**
 * One-Euro filter (Casiez et al., 2012): smooths jitter when still, follows fast motion
 * with little lag. Cutoff rises with speed, so a punch stays sharp while a hand resting by
 * the face stops "shaking".
 */
export interface OneEuroParams {
  /** Hz. Lower = smoother when still. */
  readonly minCutoff: number;
  /** How quickly the cutoff rises with speed (units depend on the signal's units). */
  readonly beta: number;
  /** Hz, cutoff for the speed estimate itself. */
  readonly dCutoff: number;
}

const alpha = (cutoff: number, dtS: number): number => {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dtS);
};

export class OneEuroFilter {
  private x: number | null = null;
  private dx = 0;
  private t = 0;

  constructor(public params: OneEuroParams) {}

  reset(): void {
    this.x = null;
    this.dx = 0;
  }

  /** `tMs` must increase; a non-increasing time returns the previous value. */
  filter(value: number, tMs: number): number {
    if (this.x === null) {
      this.x = value;
      this.t = tMs;
      return value;
    }
    const dt = (tMs - this.t) / 1000;
    if (dt <= 0) return this.x;
    this.t = tMs;
    const rawDx = (value - this.x) / dt;
    this.dx += alpha(this.params.dCutoff, dt) * (rawDx - this.dx);
    const cutoff = this.params.minCutoff + this.params.beta * Math.abs(this.dx);
    this.x += alpha(cutoff, dt) * (value - this.x);
    return this.x;
  }
}
