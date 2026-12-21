/**
 * Fixed-timestep clock for the deterministic combat sim.
 *
 * The renderer runs at whatever rate the display gives us; the sim always advances
 * in exact `tickMs` steps so results are identical on every machine (needed for
 * replays, tests and, later, rollback netcode).
 */

export const SIM_HZ = 60;
export const TICK_MS = 1000 / SIM_HZ;

export interface FixedStepOptions {
  /** Duration of one sim tick in ms. Defaults to 1000 / 60. */
  readonly tickMs?: number;
  /**
   * Max ticks to run for a single frame. Prevents the "spiral of death" after a long
   * stall (tab in background, debugger pause): extra time is dropped, not simulated.
   */
  readonly maxTicksPerFrame?: number;
}

export interface FixedStepResult {
  /** Number of sim ticks to run this frame. */
  readonly ticks: number;
  /** 0..1 fraction of the next tick already elapsed; use to interpolate rendering. */
  readonly alpha: number;
  /** Time dropped this frame because of the catch-up cap, in ms. */
  readonly droppedMs: number;
}

export class FixedStep {
  readonly tickMs: number;
  readonly maxTicksPerFrame: number;
  private accumulator = 0;

  constructor(options: FixedStepOptions = {}) {
    this.tickMs = options.tickMs ?? TICK_MS;
    this.maxTicksPerFrame = options.maxTicksPerFrame ?? 5;
    if (!(this.tickMs > 0)) throw new RangeError('tickMs must be > 0');
    if (!Number.isInteger(this.maxTicksPerFrame) || this.maxTicksPerFrame < 1) {
      throw new RangeError('maxTicksPerFrame must be a positive integer');
    }
  }

  /** Feed the real elapsed frame time; returns how many fixed ticks to run. */
  advance(frameDeltaMs: number): FixedStepResult {
    if (!Number.isFinite(frameDeltaMs) || frameDeltaMs < 0) {
      throw new RangeError(`invalid frame delta: ${frameDeltaMs}`);
    }
    this.accumulator += frameDeltaMs;

    let ticks = Math.floor(this.accumulator / this.tickMs);
    let droppedMs = 0;
    if (ticks > this.maxTicksPerFrame) {
      droppedMs = (ticks - this.maxTicksPerFrame) * this.tickMs;
      ticks = this.maxTicksPerFrame;
    }
    this.accumulator -= ticks * this.tickMs + droppedMs;

    return { ticks, alpha: this.accumulator / this.tickMs, droppedMs };
  }

  reset(): void {
    this.accumulator = 0;
  }
}
